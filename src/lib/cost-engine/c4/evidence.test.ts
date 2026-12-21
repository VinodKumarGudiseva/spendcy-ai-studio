import { describe, expect, it } from "vitest";
import { canonicalC4PricingVariantIdentity, C4_EVIDENCE_REGISTRY, C4_FEATURE_EVIDENCE, resolveC4FeatureEvidence, resolveC4Interaction } from "@/lib/cost-engine/c4/evidence";
import type { C4EvidenceRegistry, C4FeatureEvidenceRecord } from "@/lib/cost-engine/c4/types";
import { isC4DateWithinEffectivePeriod } from "@/lib/cost-engine/c4/dates";
import { MODEL_REGISTRY } from "@/lib/pricing/pricing-registry";

const policy = { verificationMaxAgeDays: 30 };
const resolve = (overrides: Partial<Parameters<typeof resolveC4FeatureEvidence>[0]> = {}) => resolveC4FeatureEvidence({
  providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", feature: "batch", asOfDate: "2026-12-19", freshnessPolicy: policy, ...overrides,
});
const registryFor = (records: readonly C4FeatureEvidenceRecord[]): C4EvidenceRegistry => ({
  getFeatureEvidence: (providerId, modelId, variantId, feature) => records.filter((item) => item.providerId === providerId && item.modelId === modelId && item.pricingVariantIdentity === variantId && item.feature === feature),
});

describe("C4 feature evidence foundation", () => {
  it("matches exact model and canonical pricing variant", () => {
    expect(resolve().status).toBe("enabled");
    expect(resolve({ pricingVariantIdentity: "other" })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-4-neon", feature: "batch" })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });
    const variantIdentity = canonicalC4PricingVariantIdentity({ label: "Prompts over 100,000 tokens", contextLengthMinTokens: 100001 });
    expect(variantIdentity).not.toBe("base");
    expect(canonicalC4PricingVariantIdentity({ label: "Prompts over 100,000 tokens", contextLengthMinTokens: 100001 })).toBe(variantIdentity);
    expect(canonicalC4PricingVariantIdentity(null as never)).toBe("invalid");
    expect(canonicalC4PricingVariantIdentity(new Proxy({ label: "proxy" }, { get: () => { throw new Error("variant getter"); } }) as never)).toBe("invalid");
  });

  it("rejects malformed top-level evidence inputs without throwing", () => {
    const throwingGetter = Object.defineProperty({}, "providerId", { get: () => { throw new Error("input getter"); } });
    const throwingProxy = new Proxy({}, { get: () => { throw new Error("input proxy"); } });
    const malformed = [null, undefined, 7, "wrong", throwingGetter, throwingProxy];
    for (const value of malformed) {
      expect(() => resolveC4FeatureEvidence(value as Parameters<typeof resolveC4FeatureEvidence>[0])).not.toThrow();
      expect(resolveC4FeatureEvidence(value as Parameters<typeof resolveC4FeatureEvidence>[0])).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
      expect(() => resolveC4Interaction(value as Parameters<typeof resolveC4Interaction>[0])).not.toThrow();
      expect(resolveC4Interaction(value as Parameters<typeof resolveC4Interaction>[0])).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_missing" } });
    }
    expect(resolveC4FeatureEvidence({ providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", feature: "batch", asOfDate: "2026-12-19", freshnessPolicy: policy }).status).toBe("enabled");
  });

  it.each([
    ["missing", [], "c4_evidence_missing"],
    ["stale", [{ ...C4_FEATURE_EVIDENCE[0], verificationDate: "2020-01-01" }], "c4_evidence_stale"],
    ["provisional", [{ ...C4_FEATURE_EVIDENCE[0], status: "provisional" as const }], "c4_evidence_unverified"],
    ["unsupported", [{ ...C4_FEATURE_EVIDENCE[0], status: "unverified" as const }], "c4_evidence_unsupported"],
  ])("fails safe for %s evidence", (_name, records, code) => {
    const evidence = records as C4FeatureEvidenceRecord[];
    const result = resolve({ registry: registryFor(evidence) });
    expect(result).toMatchObject({ status: "disabled", warning: { code } });
  });

  it("rejects malformed injected registry entries without throwing", () => {
    const candidates = [null, undefined, "record", {}, { ...C4_FEATURE_EVIDENCE[0], sourceUrl: null }, { ...C4_FEATURE_EVIDENCE[0], sourceUrl: 7 }];
    for (const candidate of candidates) {
      const registry: C4EvidenceRegistry = { getFeatureEvidence: () => [candidate] as unknown as C4FeatureEvidenceRecord[] };
      expect(() => resolve({ registry })).not.toThrow();
      expect(resolve({ registry })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
    }
  });

  it("fails deterministically for throwing registry, array, record, and nested getters", () => {
    const trusted = C4_FEATURE_EVIDENCE[0];
    const throwingArrayLength = new Proxy([] as C4FeatureEvidenceRecord[], { get: (_target, key) => { if (key === "length") throw new Error("length trap"); return undefined; } });
    const throwingArrayIndex = new Proxy([trusted], { get: (target, key, receiver) => { if (key === "0") throw new Error("index trap"); return Reflect.get(target, key, receiver); } });
    const throwingRecord = Object.defineProperty({ ...trusted }, "sourceUrl", { get: () => { throw new Error("source trap"); } });
    const throwingNestedSource = Object.defineProperty({ ...trusted }, "semantics", { get: () => { throw new Error("semantics trap"); } });
    const candidates: C4EvidenceRegistry[] = [
      { getFeatureEvidence: () => { throw new Error("registry trap"); } },
      { getFeatureEvidence: () => throwingArrayLength },
      { getFeatureEvidence: () => throwingArrayIndex },
      { getFeatureEvidence: () => [throwingRecord] },
      { getFeatureEvidence: () => [throwingNestedSource] },
      { getFeatureEvidence: () => [new Proxy({ ...trusted, semantics: { ...trusted.semantics } }, { get: (target, key, receiver) => { if (key === "semantics") throw new Error("nested pricing trap"); return Reflect.get(target, key, receiver); } })] },
    ];
    for (const registry of candidates) {
      expect(() => resolve({ registry })).not.toThrow();
      const first = resolve({ registry });
      expect(first).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
      expect(resolve({ registry })).toEqual(first);
    }
  });

  it("returns typed rejection for hostile injected evidence but exposes unexpected trusted resolver errors", () => {
    const hostileRecord = Object.defineProperty({ ...C4_FEATURE_EVIDENCE[0] }, "sourceUrl", { get: () => { throw new Error("hostile source getter"); } });
    const hostileRegistry: C4EvidenceRegistry = { getFeatureEvidence: () => [hostileRecord] };
    expect(() => resolve({ registry: hostileRegistry })).not.toThrow();
    expect(resolve({ registry: hostileRegistry })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });

    const modelIndex = MODEL_REGISTRY.findIndex((model) => model.providerId === "anthropic" && model.id === "claude-fable-5-2");
    const originalModel = MODEL_REGISTRY[modelIndex];
    const brokenTrustedModel = new Proxy(originalModel, {
      get: (target, key, receiver) => {
        if (key === "pricing") throw new Error("unexpected trusted catalogue resolver failure");
        return Reflect.get(target, key, receiver);
      },
    });
    try {
      expect(Reflect.set(MODEL_REGISTRY, modelIndex, brokenTrustedModel)).toBe(true);
      expect(() => resolve()).toThrow("unexpected trusted catalogue resolver failure");
    } finally {
      Reflect.set(MODEL_REGISTRY, modelIndex, originalModel);
    }
  });

  it("rejects unsafe freshness overrides and enforces the maximum age boundary", () => {
    for (const age of [-1, 31, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(resolve({ freshnessPolicy: { verificationMaxAgeDays: age } })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
    }
    expect(resolve({ asOfDate: "2027-01-18", freshnessPolicy: { verificationMaxAgeDays: 30 } })).toMatchObject({ status: "enabled" });
    expect(resolve({ asOfDate: "2027-01-19", freshnessPolicy: { verificationMaxAgeDays: 30 } })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_stale" } });
  });

  it("snapshots feature freshness age once for changing getter and proxy policies", () => {
    for (const makePolicy of [
      () => { let reads = 0; return { policy: Object.defineProperty({}, "verificationMaxAgeDays", { get: () => (++reads <= 3 ? 30 : 300) }), count: () => reads }; },
      () => { let reads = 0; return { policy: new Proxy({}, { get: (_target, key) => key === "verificationMaxAgeDays" ? (++reads <= 3 ? 30 : 300) : undefined }), count: () => reads }; },
    ]) {
      const candidate = makePolicy();
      expect(resolve({ asOfDate: "2027-01-19", freshnessPolicy: candidate.policy as typeof policy })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_stale" } });
      expect(candidate.count()).toBe(1);
    }
  });

  it("rejects untrusted domains, spoofed hosts, unrelated official paths, malformed rates, future dates, and catalogue mismatches", () => {
    const source = C4_FEATURE_EVIDENCE[0];
    for (const bad of [
      { ...source, sourceUrl: "https://example.com/pricing" },
      { ...source, sourceUrl: "https://platform.claude.com.attacker.invalid/docs/en/about-claude/pricing" },
      { ...source, sourceUrl: "https://platform.claude.com/docs/en/about-claude/models" },
      { ...source, verificationDate: "2027-01-01" },
      { ...source, semantics: { ...source.semantics, inputRatePerMillion: "999" } },
    ]) expect(resolve({ registry: registryFor([bad]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
  });

  it("rejects impossible verification and effective dates", () => {
    const source = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "google-carbon-cache-base-20261219")!;
    for (const bad of [
      { ...source, verificationDate: "2027-02-30" },
      { ...source, semantics: { ...source.semantics, effectiveFrom: "2027-02-30" } },
      { ...source, semantics: { ...source.semantics, effectiveThrough: "2027-02-30" } },
    ]) expect(resolve({ providerId: "google-gemini", modelId: "gemini-4-carbon", feature: "cache", registry: registryFor([bad]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
  });

  it("does not enable a cache record without an explicit write cost or documented zero", () => {
    const cacheRecord = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "anthropic-sonnet-5-5-cache-base-20261219")!;
    const incomplete = { ...cacheRecord, semantics: { ...cacheRecord.semantics, cacheWriteRates: undefined, cacheWriteRatePerMillion: undefined } };
    expect(resolve({ providerId: "anthropic", modelId: "claude-sonnet-5-5", feature: "cache", registry: registryFor([incomplete]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
  });

  it("rejects injected ordinary features absent from the checked-in whitelist", () => {
    const allowedBatch = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "anthropic-sonnet-5-5-batch-base-20261219")!;
    const unlistedBatch = { ...allowedBatch, evidenceId: "injected-haiku-batch", modelId: "claude-haiku-5-5" };
    expect(resolve({ modelId: "claude-haiku-5-5", registry: registryFor([unlistedBatch]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });

    const storage = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "google-flash-lite-storage-base-20261219")!;
    const injectedFlashLiteCache: C4FeatureEvidenceRecord = {
      ...storage,
      evidenceId: "injected-flash-lite-cache",
      feature: "cache",
      semantics: {
        cacheMode: "explicit", storageBilling: "separately_billed", cacheReadRatePerMillion: "0.03",
        cacheWriteRatePerMillion: "0.3", storageRatePerMillionTokenHours: "1",
        storageUnit: "USD_PER_MILLION_TOKENS_PER_HOUR", refreshBilling: "same_as_read",
        notes: "Caller-supplied cache record using the approved model source.",
      },
    };
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-3.5-flash-lite", feature: "cache", registry: registryFor([injectedFlashLiteCache]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });

    const modifiedStorage = { ...storage, semantics: { ...storage.semantics, storageRatePerMillionTokenHours: "2" } };
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-3.5-flash-lite", feature: "storage", registry: registryFor([modifiedStorage]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
  });

  it("resolves evidence deterministically regardless of registry order", () => {
    const result = resolve({ providerId: "anthropic", modelId: "claude-sonnet-5-5", feature: "cache" });
    const shuffled = resolve({ providerId: "anthropic", modelId: "claude-sonnet-5-5", feature: "cache", registry: registryFor([...C4_FEATURE_EVIDENCE].reverse()) });
    expect(shuffled).toEqual(result);
  });

  it("requires an independently valid interaction record and rejects missing or ambiguous rules", () => {
    expect(resolveC4Interaction({ providerId: "google-gemini", modelId: "gemini-4-neon", pricingVariantIdentity: "base", asOfDate: "2026-12-19", freshnessPolicy: policy })).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_missing" } });
    const combined = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "google-carbon-batch-cache-base-20261219")!;
    expect(resolveC4Interaction({ providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", asOfDate: "2026-12-19", freshnessPolicy: policy })).toMatchObject({ status: "enabled", record: combined });
    expect(resolveC4Interaction({ providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", asOfDate: "2026-12-20", freshnessPolicy: policy, registry: registryFor([...C4_FEATURE_EVIDENCE, combined]) })).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_ambiguous" } });
  });

  it("requires the trusted interaction when valid batch and cache records are supplied", () => {
    const ordinaryRecords = C4_FEATURE_EVIDENCE.filter((record) => record.providerId === "google-gemini" && record.modelId === "gemini-4-carbon" && (record.feature === "batch" || record.feature === "cache"));
    expect(resolveC4Interaction({ providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", asOfDate: "2026-12-20", freshnessPolicy: policy, registry: registryFor(ordinaryRecords) })).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_missing" } });
  });

  it("rejects mutated injected Carbon direct rates and Anthropic stacking records", () => {
    const carbon = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "google-carbon-batch-cache-base-20261219")!;
    const carbonMutation = { ...carbon, semantics: { ...carbon.semantics, batchCacheReadRatePerMillion: "999" } };
    const carbonRecords = C4_FEATURE_EVIDENCE.filter((record) => record.evidenceId !== carbon.evidenceId);
    expect(resolveC4Interaction({ providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", asOfDate: "2026-12-19", freshnessPolicy: policy, registry: registryFor([...carbonRecords, carbonMutation]) })).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_missing" } });

    const anthropic = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "anthropic-fable-5-2-batch-cache-base-20261219")!;
    const anthropicMutation = { ...anthropic, semantics: { ...anthropic.semantics, billingRule: "direct_rates" as const, notes: "Caller supplied a different interaction rule." } };
    const anthropicRecords = C4_FEATURE_EVIDENCE.filter((record) => record.evidenceId !== anthropic.evidenceId);
    expect(resolveC4Interaction({ providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", asOfDate: "2026-12-19", freshnessPolicy: policy, registry: registryFor([...anthropicRecords, anthropicMutation]) })).toMatchObject({ status: "disabled", warning: { code: "c4_interaction_missing" } });
  });

  it("rejects substituted model, variant, source, and replacement interaction records", () => {
    const trusted = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "google-carbon-batch-cache-base-20261219")!;
    const recordsWithoutInteraction = C4_FEATURE_EVIDENCE.filter((record) => record.evidenceId !== trusted.evidenceId);
    const input = { providerId: "google-gemini" as const, modelId: "gemini-4-carbon", pricingVariantIdentity: "base", asOfDate: "2026-12-20", freshnessPolicy: policy };
    const substitutions: C4FeatureEvidenceRecord[] = [
      { ...trusted, modelId: "gemini-4-neon" },
      { ...trusted, pricingVariantIdentity: "context-high" },
      { ...trusted, sourceUrl: "https://aistudio.google.com/docs/caching" },
      { ...trusted, evidenceId: "replacement-interaction-record" },
    ];
    for (const substitution of substitutions) {
      expect(resolveC4Interaction({ ...input, registry: registryFor([...recordsWithoutInteraction, substitution]) })).toMatchObject({ status: "disabled" });
    }
  });

  it("keeps the exported default registry and trusted records immutable at runtime", () => {
    const method = C4_EVIDENCE_REGISTRY.getFeatureEvidence;
    expect(Object.isFrozen(C4_EVIDENCE_REGISTRY)).toBe(true);
    expect(Reflect.set(C4_EVIDENCE_REGISTRY, "getFeatureEvidence", () => [])).toBe(false);
    expect(C4_EVIDENCE_REGISTRY.getFeatureEvidence).toBe(method);
    expect(Object.isFrozen(C4_FEATURE_EVIDENCE)).toBe(true);
    expect(Object.isFrozen(C4_FEATURE_EVIDENCE[0])).toBe(true);
    expect(Object.isFrozen(C4_FEATURE_EVIDENCE[0].semantics)).toBe(true);
  });

  it("does not enable excluded models or features by catalogue capabilities alone", () => {
    expect(resolve({ providerId: "openai", modelId: "gpt-6.3-astra", feature: "cache" })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-4-neon", feature: "batch" })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_unsupported" } });
  });

  it("accepts the documented Flash-Lite storage unit and rejects unit mutation", () => {
    const record = C4_FEATURE_EVIDENCE.find((item) => item.evidenceId === "google-flash-lite-storage-base-20261219")!;
    const input = { providerId: "google-gemini" as const, modelId: "gemini-3.5-flash-lite", pricingVariantIdentity: "base", feature: "storage" as const, asOfDate: "2026-12-19", freshnessPolicy: policy };
    expect(resolveC4FeatureEvidence(input)).toMatchObject({ status: "enabled", record });
    expect(resolveC4FeatureEvidence({ ...input, registry: registryFor([{ ...record, semantics: { ...record.semantics, storageUnit: undefined } }]) })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_invalid" } });
  });

  it("expires Gemini 4 caching evidence at the documented pricing change date", () => {
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-4-carbon", feature: "cache", asOfDate: "2027-01-11" })).toMatchObject({ status: "enabled" });
    expect(resolve({ providerId: "google-gemini", modelId: "gemini-4-carbon", feature: "cache", asOfDate: "2027-01-12" })).toMatchObject({ status: "disabled", warning: { code: "c4_evidence_stale" } });
  });

  it("accepts effectiveFrom inclusively and rejects earlier dates", () => {
    expect(isC4DateWithinEffectivePeriod("2026-12-19", "2026-12-19")).toBe(true);
    expect(isC4DateWithinEffectivePeriod("2026-12-18", "2026-12-19")).toBe(false);
    expect(isC4DateWithinEffectivePeriod("2027-02-30", "2026-12-19")).toBe(false);
  });
});
