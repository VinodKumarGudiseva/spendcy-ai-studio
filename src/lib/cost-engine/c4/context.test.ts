import { describe, expect, it, vi } from "vitest";
import { C4_BASE_CONTEXT_COVERAGE, resolveC4ContextBucket, resolveC4ContextProfile } from "@/lib/cost-engine/c4/context";
import { MODEL_REGISTRY } from "@/lib/pricing/pricing-registry";
import { matchC4ContextVariant } from "@/lib/cost-engine/c4/context-catalogue";
import type { ModelPricingVariant } from "@/lib/domain/types";
import type { C4ContextProfile } from "@/lib/cost-engine/c4/types";

const workload = (monthlyRequestVolume: number) => ({ providerId: "anthropic" as const, modelId: "claude-haiku-5-5", monthlyRequestVolume });
const profile = (monthlyRequestVolume: number, buckets: C4ContextProfile["buckets"]): C4ContextProfile => ({ source: "observed", monthlyRequestVolume, buckets });
const datePolicy = { asOfDate: "2026-12-20", freshnessPolicy: { verificationMaxAgeDays: 30 } };
const resolveProfile = (target: ReturnType<typeof workload>, contextProfile?: C4ContextProfile, overrides: Partial<typeof datePolicy> = {}) => resolveC4ContextProfile({ workload: target, ...datePolicy, ...overrides, ...(contextProfile ? { profile: contextProfile } : {}) });

describe("C4 context profile resolution", () => {
  it("returns typed failures for malformed top-level bucket and profile inputs", () => {
    const getter = Object.defineProperty({}, "freshnessPolicy", { get: () => { throw new Error("policy getter"); } });
    const proxy = new Proxy({}, { get: () => { throw new Error("input proxy"); } });
    const malformed = [null, undefined, 12, "wrong", getter, proxy];
    for (const value of malformed) {
      expect(() => resolveC4ContextBucket(value as Parameters<typeof resolveC4ContextBucket>[0])).not.toThrow();
      expect(resolveC4ContextBucket(value as Parameters<typeof resolveC4ContextBucket>[0])).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
      expect(() => resolveC4ContextProfile(value as Parameters<typeof resolveC4ContextProfile>[0])).not.toThrow();
      expect(resolveC4ContextProfile(value as Parameters<typeof resolveC4ContextProfile>[0])).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
    }
    expect(resolveC4ContextBucket({ providerId: "anthropic", modelId: "claude-haiku-5-5", inputContextTokensPerRequest: 90_000, asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy }).status).toBe("resolved");
  });

  it("returns typed warnings for revoked array and object proxies", () => {
    const revokedArray = Proxy.revocable([], {});
    revokedArray.revoke();
    const revokedObject = Proxy.revocable({}, {});
    revokedObject.revoke();

    for (const proxy of [revokedArray.proxy, revokedObject.proxy]) {
      expect(() => resolveC4ContextBucket(proxy as Parameters<typeof resolveC4ContextBucket>[0])).not.toThrow();
      expect(resolveC4ContextBucket(proxy as Parameters<typeof resolveC4ContextBucket>[0])).toMatchObject({
        status: "warning",
        warning: { code: "c4_context_profile_invalid" },
      });
      expect(() => resolveC4ContextProfile(proxy as Parameters<typeof resolveC4ContextProfile>[0])).not.toThrow();
      expect(resolveC4ContextProfile(proxy as Parameters<typeof resolveC4ContextProfile>[0])).toMatchObject({
        status: "warning",
        warning: { code: "c4_context_profile_invalid" },
      });
    }
  });

  it("rejects a context-tiered model when no distribution is supplied", () => {
    expect(resolveProfile(workload(5))).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_required" } });
  });

  it("reconciles profile counts against the original workload volume", () => {
    expect(resolveProfile(workload(4), profile(3, [
      { requestCount: 3, inputContextTokensPerRequest: 100_000 },
    ]) )).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
  });

  it("uses explicitly verified base-tier coverage and preserves the inclusive threshold boundary", () => {
    const result = resolveProfile(workload(3), profile(3, [
      { requestCount: 1, inputContextTokensPerRequest: 100_000 },
      { requestCount: 1, inputContextTokensPerRequest: 100_001 },
      { requestCount: 1, inputContextTokensPerRequest: 150_000 },
    ]));
    expect(result.status).toBe("resolved");
    if (result.status === "resolved") {
      expect(result.allocations.reduce((sum, allocation) => sum + allocation.requestCount, BigInt(0))).toBe(BigInt(3));
      expect(result.allocations.map((allocation) => allocation.requestCount).sort()).toEqual([BigInt(1), BigInt(2)]);
      expect(result.allocations.find((allocation) => allocation.variant === null)?.requestCount).toBe(BigInt(1));
    }
  });

  it("rejects a bucket outside every explicitly documented base or variant range", () => {
    const result = resolveC4ContextBucket({
      providerId: "anthropic",
      modelId: "claude-fable-5-2",
      inputContextTokensPerRequest: 250_000,
      asOfDate: datePolicy.asOfDate,
      freshnessPolicy: datePolicy.freshnessPolicy,
    });
    expect(result).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
  });

  it("ignores invented, modified, and other-model variants supplied by callers", () => {
    const model = MODEL_REGISTRY.find((item) => item.id === "claude-haiku-5-5")!;
    const trusted = model.pricing.billingVariants![0];
    const otherModelVariant = MODEL_REGISTRY.find((item) => item.id === "claude-fable-5-2")!.pricing.billingVariants?.[0];
    const fable = { providerId: "anthropic" as const, modelId: "claude-fable-5-2", inputContextTokensPerRequest: 250_000, asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy };
    const invented = { ...fable, variants: [{ label: "invented", contextLengthMinTokens: 200_000, contextLengthMaxTokens: 300_000 }], baseCoverageEvidence: [] };
    const base = { providerId: model.providerId, modelId: model.id, inputContextTokensPerRequest: 250_000, asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy };
    const modified = { ...base, inputContextTokensPerRequest: 100_001, variants: [{ ...trusted, inputPerMillionTokens: 999_999 }], baseCoverageEvidence: [] };
    const foreign = { ...fable, variants: otherModelVariant ? [otherModelVariant] : [], baseCoverageEvidence: C4_BASE_CONTEXT_COVERAGE };
    expect(resolveC4ContextBucket(invented)).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
    const resolved = resolveC4ContextBucket(modified);
    expect(resolved.status).toBe("resolved");
    if (resolved.status === "resolved") expect(resolved.allocation.variant).toEqual(trusted);
    expect(resolveC4ContextBucket(foreign)).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
  });

  it("rejects missing, fractional, zero-volume, and non-reconciling profiles", () => {
    expect(resolveProfile(workload(2))).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_required" } });
    for (const candidate of [
      profile(2, []),
      profile(2, [{ requestCount: 1.5, inputContextTokensPerRequest: 10 }]),
      profile(2, [{ requestCount: 1, inputContextTokensPerRequest: 10 }]),
    ]) expect(resolveProfile(workload(candidate.monthlyRequestVolume), candidate)).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
  });

  it("returns the full original request volume for a non-tiered model", () => {
    const result = resolveProfile({ providerId: "anthropic", modelId: "claude-fable-5-2", monthlyRequestVolume: 7 });
    expect(result).toMatchObject({ status: "resolved", allocations: [{ pricingVariantIdentity: "base", requestCount: BigInt(7) }] });
  });

  it("accepts zero requests only with an exactly reconciling empty-volume profile", () => {
    expect(resolveProfile(workload(0), profile(0, [{ requestCount: 0, inputContextTokensPerRequest: 0 }]))).toMatchObject({ status: "resolved", allocations: [] });
    expect(resolveProfile(workload(0), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 0 }]))).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
  });

  it("ignores caller-supplied extra overlapping variants", () => {
    const model = MODEL_REGISTRY.find((item) => item.id === "claude-haiku-5-5")!;
    const variant = model.pricing.billingVariants![0];
    const attempt = {
      providerId: model.providerId, modelId: model.id, inputContextTokensPerRequest: 100_001,
      asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy,
      variants: [variant, { ...variant, label: `${variant.label} duplicate` }],
    };
    const result = resolveC4ContextBucket(attempt);
    expect(result).toMatchObject({ status: "resolved", allocation: { variant } });
  });

  it("rejects an actually ambiguous trusted-snapshot fixture instead of choosing its first variant", () => {
    const model = MODEL_REGISTRY.find((item) => item.id === "claude-haiku-5-5")!;
    const original = model.pricing.billingVariants![0];
    const trustedFixture = Object.freeze([
      Object.freeze({ ...original, contextLengthMinTokens: 100_001, contextLengthMaxTokens: 200_000 }),
      Object.freeze({ ...original, label: `${original.label} overlapping`, contextLengthMinTokens: 150_000, contextLengthMaxTokens: 250_000 }),
    ]);
    expect(matchC4ContextVariant(trustedFixture, 175_000)).toEqual({ status: "ambiguous" });
  });

  it("rejects ambiguity through the production bucket resolver using a trusted snapshot fixture", async () => {
    const trusted = MODEL_REGISTRY.find((item) => item.id === "claude-haiku-5-5")!.pricing.billingVariants![0];
    const fixtureVariants = Object.freeze([
      Object.freeze({ ...trusted, contextLengthMinTokens: 100_001, contextLengthMaxTokens: 200_000 }),
      Object.freeze({ ...trusted, label: `${trusted.label} second`, contextLengthMinTokens: 150_000, contextLengthMaxTokens: 250_000 }),
    ]);
    const modulePath = "@/lib/cost-engine/c4/context-catalogue";
    vi.resetModules();
    vi.doMock(modulePath, async () => {
      const actual = await vi.importActual<typeof import("@/lib/cost-engine/c4/context-catalogue")>(modulePath);
      return {
        ...actual,
        C4_TRUSTED_CONTEXT_MODELS: Object.freeze([
          Object.freeze({ providerId: "anthropic", modelId: "claude-haiku-5-5", variants: fixtureVariants }),
        ]),
      };
    });
    try {
      const { resolveC4ContextBucket: resolveWithFixture } = await import("@/lib/cost-engine/c4/context");
      const result = resolveWithFixture({ providerId: "anthropic", modelId: "claude-haiku-5-5", inputContextTokensPerRequest: 175_000, asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy });
      expect(result).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_ambiguous" } });
      expect(result).not.toHaveProperty("allocation");
    } finally {
      vi.doUnmock(modulePath);
      vi.resetModules();
    }
  });

  it("keeps C4 bound to its immutable snapshot after catalogue mutation and protects returned variants", () => {
    const catalogueModel = MODEL_REGISTRY.find((item) => item.id === "claude-haiku-5-5")!;
    const catalogueVariants = catalogueModel.pricing.billingVariants as ModelPricingVariant[];
    const trustedCatalogueVariant = catalogueVariants[0];
    const oldRate = trustedCatalogueVariant.inputPerMillionTokens;
    const oldBaseRate = catalogueModel.pricing.inputPerMillionTokens;
    const oldLength = catalogueVariants.length;
    try {
      trustedCatalogueVariant.inputPerMillionTokens = 999_999;
      catalogueModel.pricing.inputPerMillionTokens = 888_888;
      catalogueVariants.push({ label: "injected", contextLengthMinTokens: 200_000, contextLengthMaxTokens: 300_000, inputPerMillionTokens: 777_777, effectiveAt: "unavailable", sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing", lastVerifiedAt: "2026-12-18" });
      const input = { providerId: "anthropic" as const, modelId: "claude-haiku-5-5", inputContextTokensPerRequest: 250_000, asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy };
      const first = resolveC4ContextBucket(input);
      expect(first.status).toBe("resolved");
      if (first.status === "resolved") {
        expect(first.allocation.variant?.inputPerMillionTokens).toBe(0.5);
        expect(Object.isFrozen(first.allocation.variant)).toBe(true);
        expect(Reflect.set(first.allocation.variant!, "inputPerMillionTokens", 123_456)).toBe(false);
      }
      const second = resolveC4ContextBucket(input);
      expect(second).toMatchObject({ status: "resolved", allocation: { variant: { inputPerMillionTokens: 0.5 } } });
    } finally {
      trustedCatalogueVariant.inputPerMillionTokens = oldRate;
      catalogueModel.pricing.inputPerMillionTokens = oldBaseRate;
      catalogueVariants.splice(oldLength);
    }
  });

  it("snapshots freshness age once when a getter or proxy changes its later value", () => {
    for (const makePolicy of [
      () => { let reads = 0; return { policy: Object.defineProperty({}, "verificationMaxAgeDays", { get: () => (++reads <= 3 ? 30 : 300) }), count: () => reads }; },
      () => { let reads = 0; return { policy: new Proxy({}, { get: (_target, key) => key === "verificationMaxAgeDays" ? (++reads <= 3 ? 30 : 300) : undefined }), count: () => reads }; },
    ]) {
      const candidate = makePolicy();
      const result = resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), { asOfDate: "2027-01-19", freshnessPolicy: candidate.policy as typeof datePolicy.freshnessPolicy });
      expect(result).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
      expect(candidate.count()).toBe(1);
    }
  });

  it("does not authorize Haiku base coverage for another model", () => {
    const result = resolveC4ContextBucket({
      providerId: "anthropic", modelId: "claude-fable-5-2", inputContextTokensPerRequest: 100_000,
      asOfDate: datePolicy.asOfDate, freshnessPolicy: datePolicy.freshnessPolicy,
    });
    expect(result).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
  });

  it("rejects stale Haiku base-coverage evidence", () => {
    expect(resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), {
      asOfDate: "2027-01-20",
      freshnessPolicy: { verificationMaxAgeDays: 30 },
    })).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
  });

  it("rejects invalid as-of dates and freshness policies before resolving context", () => {
    expect(resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), { asOfDate: "2027-02-30" })).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
    for (const age of [-1, 31, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), { freshnessPolicy: { verificationMaxAgeDays: age } })).toMatchObject({ status: "warning", warning: { code: "c4_context_profile_invalid" } });
    }
    expect(resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), { asOfDate: "2027-01-18" })).toMatchObject({ status: "resolved" });
    expect(resolveProfile(workload(1), profile(1, [{ requestCount: 1, inputContextTokensPerRequest: 100_000 }]), { asOfDate: "2027-01-19" })).toMatchObject({ status: "warning", warning: { code: "c4_context_variant_missing" } });
  });

  it("exposes the frozen official base coverage evidence for the below-threshold tier", () => {
    expect(C4_BASE_CONTEXT_COVERAGE).toMatchObject([{
      providerId: "anthropic", modelId: "claude-haiku-5-5", minimumContextTokens: 0, maximumContextTokens: 100_000, status: "verified",
    }]);
  });
});
