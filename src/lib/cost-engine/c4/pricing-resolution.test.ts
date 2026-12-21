import { describe, expect, it } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";
import type { C3AggregateRoutingResult, C3SelectedRoutingCandidate, C3WorkloadRoutingResult } from "@/lib/cost-engine/c3/types";
import { resolveC4RoutePricing } from "@/lib/cost-engine/c4/pricing-resolution";
import { C4ChargeSemanticsSchema, C4InteractionEvidenceSchema } from "@/lib/cost-engine/c4/schemas";
import { canonicalC4PricingVariantIdentity } from "@/lib/cost-engine/c4/evidence";
import { MODEL_REGISTRY } from "@/lib/pricing/pricing-registry";
import type { C4CalculationInput } from "@/lib/cost-engine/c4/types";
import type { BillingVariantSelection } from "@/lib/cost-engine/types";

const policy = { verificationMaxAgeDays: 30 };

function workload(overrides: Partial<WorkloadLine> = {}): WorkloadLine {
  return { id: "pricing-test", name: "Pricing test", providerId: "anthropic", modelId: "claude-fable-5-2", monthlyRequestVolume: 11, averageInputTokensPerRequest: 1000, averageOutputTokensPerRequest: 100, taskType: "chat", qualityRequirement: "good_enough", repeatedInputPrefixSharePercent: 50, batchEligibleSharePercent: 50, canWaitUpTo24hSharePercent: 0, ...overrides };
}

function inputFor(item = workload(), selectedCandidate?: C3SelectedRoutingCandidate, billingVariantSelections?: readonly BillingVariantSelection[], easyVolume = 4): C4CalculationInput {
  const baselineResult = calculateBaselineCost({ workloads: [item], billingVariantSelections });
  if (baselineResult.status !== "success") throw new Error("Test baseline must resolve.");
  const baseline = baselineResult.data;
  const originalCost = baseline.monthlyCostCents;
  const easy = selectedCandidate ? BigInt(easyVolume) : BigInt(0);
  const hard = selectedCandidate ? BigInt(item.monthlyRequestVolume) - easy : BigInt(0);
  const routedCost = selectedCandidate ? selectedCandidate.routedCostCents : originalCost;
  const line: C3WorkloadRoutingResult = {
    workloadId: item.id, workloadName: item.name, currentProviderId: item.providerId, currentModelId: item.modelId,
    easyRequestSharePercent: selectedCandidate ? 40 : 0, easyRequestVolume: easy, hardRequestVolume: hard,
    originalCostCents: originalCost, splitBaselineCostCents: originalCost, splitRoundingAdjustmentCents: BigInt(0),
    easyCandidateCostCents: selectedCandidate?.easyCandidateCostCents ?? BigInt(0), hardBaselineCostCents: selectedCandidate?.hardBaselineCostCents ?? BigInt(0),
    routedCostCents: routedCost, reportedSavingsCents: originalCost - routedCost,
    ...(selectedCandidate ? { selectedCandidate } : {}), candidateEvaluations: [], warnings: [],
  };
  const routing: C3AggregateRoutingResult = {
    status: "success", originalAggregateCostCents: originalCost, splitBaselineAggregateCostCents: originalCost,
    splitRoundingAdjustmentAggregateCents: BigInt(0), routedAggregateCostCents: routedCost,
    reportedAggregateSavingsCents: originalCost - routedCost, workloadResults: [line], warnings: [],
  };
  return { baselineInput: { workloads: [item], billingVariantSelections }, baseline, routing, asOfDate: "2026-12-19", freshnessPolicy: policy };
}

function resolved(input: C4CalculationInput) {
  const result = resolveC4RoutePricing(input);
  if (result.status !== "resolved") throw new Error(result.reason);
  expect(result.status).toBe("resolved");
  return result;
}

describe("C4.2 trusted feature pricing resolution", () => {
  it("returns disabled results for malformed top-level route pricing inputs", () => {
    const getter = Object.defineProperty({}, "baselineInput", { get: () => { throw new Error("route getter"); } });
    const proxy = new Proxy({}, { get: () => { throw new Error("route proxy"); } });
    const malformed = [null, undefined, 4, "wrong", getter, proxy];
    for (const value of malformed) {
      expect(() => resolveC4RoutePricing(value as Parameters<typeof resolveC4RoutePricing>[0])).not.toThrow();
      expect(resolveC4RoutePricing(value as Parameters<typeof resolveC4RoutePricing>[0])).toMatchObject({ status: "disabled" });
    }
    expect(resolveC4RoutePricing(inputFor()).status).toBe("resolved");
  });

  it("resolves original route identity from C1 and keeps untyped cache writes disabled", () => {
    const result = resolved(inputFor());
    expect(result.segments).toHaveLength(1);
    const segment = result.segments[0];
    expect(segment).toMatchObject({ segmentId: "original", providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base" });
    expect(segment.standardEvidence).toMatchObject({ providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", sourceUrl: expect.stringMatching(/^https:\/\//), lastVerifiedAt: expect.any(String) });
    expect(segment.ordinaryInput).toMatchObject({ numerator: BigInt(8), denominator: BigInt(1) });
    expect(segment.batch).toMatchObject({ status: "enabled", charge: { semantics: { basis: "absolute_rate", rate: { numerator: BigInt(4) } } } });
    expect(segment.batchTurnaroundHours).toBe(24);
    expect(segment.batchOutput).toMatchObject({ status: "enabled", charge: { semantics: { basis: "absolute_rate", rate: { numerator: BigInt(20) } } } });
    expect(segment.cacheRead).toMatchObject({ status: "enabled", charge: { semantics: { basis: "absolute_rate", rate: { numerator: BigInt(2), denominator: BigInt(10) } } } });
    expect(segment.cacheRefresh).toMatchObject({ status: "enabled", charge: { semantics: { basis: "same_as", sameAs: "cache_read" } } });
    expect(segment.cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
    expect(segment.batchCache).toMatchObject({ status: "disabled", reason: "c4_interaction_incomplete" });
  });

  it("uses Carbon direct combined rates with exact batch/cache/interaction identities", () => {
    const result = resolved(inputFor(workload({ providerId: "google-gemini", modelId: "gemini-4-carbon" })));
    const segment = result.segments[0];
    expect(segment.batchCache).toMatchObject({ status: "enabled", charge: { chargeClass: "cache_read", semantics: { basis: "absolute_rate", rate: { numerator: BigInt(1), denominator: BigInt(10), decimalPlaces: 1 } }, evidenceIds: ["google-carbon-batch-base-20261219", "google-carbon-cache-base-20261219", "google-carbon-batch-cache-base-20261219"] } });
    if (segment.batchCache.status === "enabled") {
      expect(segment.batchCache.charge.evidence.map((item) => item.evidenceId)).toEqual(segment.batchCache.charge.evidenceIds);
      expect(segment.batchCache.charge.evidence.map((item) => item.pricingVariantIdentity)).toEqual(["base", "base", "base"]);
    }
    expect(segment.interactionEvidence).toMatchObject({
      evidenceId: "google-carbon-batch-cache-base-20261219",
      batchEvidenceId: "google-carbon-batch-base-20261219",
      cacheEvidenceId: "google-carbon-cache-base-20261219",
      effectiveThrough: "2027-01-11",
      applicableClasses: { ordinary_input: "direct_rate", cache_read: "direct_rate", cache_creation: "not_applicable", cache_refresh: "not_applicable", output: "direct_rate", storage: "not_applicable" },
      storageTreatment: "not_billed",
      rates: { ordinary_input: { basis: "absolute_rate", rate: { numerator: BigInt(2) } }, cache_read: { basis: "absolute_rate", rate: { numerator: BigInt(1), denominator: BigInt(10) } }, output: { basis: "absolute_rate", rate: { numerator: BigInt(10) } } },
    });
    if (segment.interactionEvidence) {
      expect(C4InteractionEvidenceSchema.safeParse({ ...segment.interactionEvidence, rates: { ordinary_input: segment.interactionEvidence.rates.ordinary_input, output: segment.interactionEvidence.rates.output } }).success).toBe(false);
    }
  });

  it.each(["claude-fable-5-2", "claude-sonnet-5-5"])("keeps Anthropic %s batch/cache independent and combined pricing disabled", (modelId) => {
    const result = resolved(inputFor(workload({ modelId })));
    expect(result.segments[0].batch).toMatchObject({ status: "enabled" });
    expect(result.segments[0].cacheRead).toMatchObject({ status: "enabled" });
    expect(result.segments[0].cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
    expect(result.segments[0].batchCache).toMatchObject({ status: "disabled", reason: "c4_interaction_incomplete" });
  });

  it("does not treat a zero cache write rate as a free absolute write", () => {
    const result = resolved(inputFor(workload({ providerId: "google-gemini", modelId: "gemini-4-neon" })));
    expect(result.segments[0].cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
  });

  it("keeps zero absolute rates distinct from zero surcharges in the typed contract", () => {
    const rationalZero = { numerator: BigInt(0), denominator: BigInt(1), decimalPlaces: 0 };
    const absolute = C4ChargeSemanticsSchema.parse({ basis: "absolute_rate", rate: rationalZero, duration: "5m" });
    const surcharge = C4ChargeSemanticsSchema.parse({ basis: "surcharge_over_ordinary_input", rate: rationalZero, duration: "5m" });
    expect(absolute).toMatchObject({ basis: "absolute_rate", rate: rationalZero });
    expect(surcharge).toMatchObject({ basis: "surcharge_over_ordinary_input", rate: rationalZero });
    expect(C4ChargeSemanticsSchema.safeParse({ basis: "absolute_rate", rate: rationalZero, sameAs: "cache_read" }).success).toBe(false);
  });

  it("resolves Flash-Lite storage with its explicit token-hour unit without enabling cache", () => {
    const result = resolved(inputFor(workload({ providerId: "google-gemini", modelId: "gemini-3.5-flash-lite" })));
    expect(result.segments[0].storage).toMatchObject({ status: "enabled", charge: { chargeClass: "storage", semantics: { basis: "absolute_rate", rate: { numerator: BigInt(1) } } } });
    expect(result.segments[0].cacheRead).toMatchObject({ status: "disabled" });
    expect(result.segments[0].cacheCreation).toMatchObject({ status: "disabled" });
  });

  it("resolves easy and hard segments independently and keeps non-base feature variants unsupported", () => {
    const item = workload();
    const selected: C3SelectedRoutingCandidate = {
      candidateIdentity: "google-gemini:gemini-3.5-flash-lite", providerId: "google-gemini", modelId: "gemini-3.5-flash-lite",
      fullCandidateCostCents: BigInt(100), easyCandidateCostCents: BigInt(40), hardBaselineCostCents: BigInt(60), routedCostCents: BigInt(100),
      splitBaselineCostCents: BigInt(200), splitRoundingAdjustmentCents: BigInt(0), candidateSplitSavingsCents: BigInt(100), candidateRawSavingsCents: BigInt(100),
    };
    const routed = inputFor(item, selected);
    const result = resolved(routed);
    expect(result.segments.map((segment) => [segment.segmentId, segment.modelId])).toEqual([["easy_candidate", "gemini-3.5-flash-lite"], ["hard_baseline", "claude-fable-5-2"]]);
    expect(result.segments[0].batch).toMatchObject({ status: "enabled" });
    expect(result.segments[1].cacheRead).toMatchObject({ status: "enabled" });
    expect(result.segments[0].cacheRead).toMatchObject({ status: "disabled", reason: "c4_evidence_unsupported" });
  });

  it("does not reuse base evidence for an exact non-base C1 billing variant", () => {
    const item = workload({ providerId: "deepseek", modelId: "deepseek-flash" });
    const selection: BillingVariantSelection = { providerId: "deepseek", modelId: "deepseek-flash", label: "Off-peak cache miss", peakOrOffPeak: "off-peak" };
    const result = resolved(inputFor(item, undefined, [selection]));
    expect(result.segments[0].pricingVariantIdentity).not.toBe("base");
    expect(result.segments[0].batch).toMatchObject({ status: "disabled", reason: "c4_evidence_unsupported" });
    expect(result.segments[0].cacheRead).toMatchObject({ status: "disabled", reason: "c4_evidence_unsupported" });
  });

  it("preserves a non-base original identity for a zero-volume hard-baseline segment without pricing it", () => {
    const item = workload({ providerId: "deepseek", modelId: "deepseek-flash" });
    const originalSelection: BillingVariantSelection = { providerId: "deepseek", modelId: "deepseek-flash", label: "Off-peak cache miss", peakOrOffPeak: "off-peak" };
    const selected: C3SelectedRoutingCandidate = {
      candidateIdentity: "google-gemini:gemini-3.5-flash-lite", providerId: "google-gemini", modelId: "gemini-3.5-flash-lite",
      fullCandidateCostCents: BigInt(100), easyCandidateCostCents: BigInt(100), hardBaselineCostCents: BigInt(0), routedCostCents: BigInt(100),
      splitBaselineCostCents: BigInt(200), splitRoundingAdjustmentCents: BigInt(0), candidateSplitSavingsCents: BigInt(100), candidateRawSavingsCents: BigInt(100),
    };
    const result = resolved(inputFor(item, selected, [originalSelection], item.monthlyRequestVolume));
    const hard = result.segments.find((segment) => segment.segmentId === "hard_baseline");
    const originalVariant = MODEL_REGISTRY.find((model) => model.providerId === "deepseek" && model.id === "deepseek-flash")?.pricing.billingVariants?.find((variant) => variant.label === originalSelection.label);
    expect(originalVariant).toBeDefined();
    expect(hard).toMatchObject({ status: "skipped", reason: "zero_volume", providerId: "deepseek", modelId: "deepseek-flash", pricingVariantIdentity: canonicalC4PricingVariantIdentity(originalVariant) });
    expect(hard?.ordinaryInput).toBeUndefined();
    expect(hard?.output).toBeUndefined();
    expect(hard?.standardEvidence).toBeUndefined();
    expect(hard?.batch).toMatchObject({ status: "disabled" });
    expect(hard?.cacheRead).toMatchObject({ status: "disabled" });
  });

  it("rejects stale, future-dated, and invalid date evidence through the evidence resolver", () => {
    const stale = resolveC4RoutePricing({ ...inputFor(), asOfDate: "2027-02-01" });
    expect(stale.status).toBe("resolved");
    if (stale.status === "resolved") expect(stale.segments[0].batch).toMatchObject({ status: "disabled", reason: "c4_evidence_stale" });
    const future = resolveC4RoutePricing({ ...inputFor(), asOfDate: "2026-12-18" });
    expect(future.status).toBe("resolved");
    if (future.status === "resolved") expect(future.segments[0].batch).toMatchObject({ status: "disabled", reason: "c4_evidence_invalid" });
    const malformed = resolveC4RoutePricing({ ...inputFor(), asOfDate: "2027-02-30" });
    expect(malformed).toMatchObject({ status: "disabled" });
  });
});
