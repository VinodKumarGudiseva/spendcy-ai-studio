import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";
import type { C3AggregateRoutingResult, C3WorkloadRoutingResult } from "@/lib/cost-engine/c3/types";
import type { C4CalculationInput, C4FeatureBillingSemantics } from "@/lib/cost-engine/c4/types";

const fixture = vi.hoisted(() => ({ cacheSemantics: null as Record<string, unknown> | null }));

vi.mock("@/lib/cost-engine/c4/evidence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/cost-engine/c4/evidence")>();
  return {
    ...actual,
    resolveC4FeatureEvidence: (input: Parameters<typeof actual.resolveC4FeatureEvidence>[0]) => {
      const result = actual.resolveC4FeatureEvidence(input);
      if (result.status !== "enabled" || input.feature !== "cache" || fixture.cacheSemantics === null) return result;
      return { ...result, record: { ...result.record, semantics: { ...result.record.semantics, ...fixture.cacheSemantics } as C4FeatureBillingSemantics } };
    },
  };
});

import { C4_FEATURE_EVIDENCE } from "@/lib/cost-engine/c4/evidence";
import { resolveC4RoutePricing } from "@/lib/cost-engine/c4/pricing-resolution";

afterEach(() => { fixture.cacheSemantics = null; });

function pricingInput(): C4CalculationInput {
  const workload: WorkloadLine = {
    id: "cache-write-fixture", name: "Cache write fixture", providerId: "anthropic", modelId: "claude-fable-5-2",
    monthlyRequestVolume: 10, averageInputTokensPerRequest: 1000, averageOutputTokensPerRequest: 100,
    taskType: "chat", qualityRequirement: "good_enough", repeatedInputPrefixSharePercent: 40, batchEligibleSharePercent: 20, canWaitUpTo24hSharePercent: 0,
  };
  const baselineResult = calculateBaselineCost({ workloads: [workload] });
  if (baselineResult.status !== "success") throw new Error("Fixture C1 baseline did not resolve.");
  const baseline = baselineResult.data;
  const cost = baseline.monthlyCostCents;
  const line: C3WorkloadRoutingResult = {
    workloadId: workload.id, workloadName: workload.name, currentProviderId: workload.providerId, currentModelId: workload.modelId,
    easyRequestSharePercent: 0, easyRequestVolume: BigInt(0), hardRequestVolume: BigInt(0), originalCostCents: cost,
    splitBaselineCostCents: cost, splitRoundingAdjustmentCents: BigInt(0), easyCandidateCostCents: BigInt(0), hardBaselineCostCents: BigInt(0),
    routedCostCents: cost, reportedSavingsCents: BigInt(0), candidateEvaluations: [], warnings: [],
  };
  const routing: C3AggregateRoutingResult = {
    status: "success", originalAggregateCostCents: cost, splitBaselineAggregateCostCents: cost,
    splitRoundingAdjustmentAggregateCents: BigInt(0), routedAggregateCostCents: cost,
    reportedAggregateSavingsCents: BigInt(0), workloadResults: [line], warnings: [],
  };
  return { baselineInput: { workloads: [workload] }, baseline, routing, asOfDate: "2026-12-19", freshnessPolicy: { verificationMaxAgeDays: 30 } };
}

function resolveSegment() {
  const result = resolveC4RoutePricing(pricingInput());
  if (result.status !== "resolved") throw new Error(result.reason);
  return result.segments[0];
}

const exact = (value: bigint, decimalPlaces = 0) => ({ numerator: value, denominator: BigInt(10) ** BigInt(decimalPlaces), decimalPlaces });

describe("C4.2 cache charge test-only evidence fixtures", () => {
  it("resolves an explicitly absolute creation rate only at its checked duration", () => {
    fixture.cacheSemantics = { cacheChargeSemantics: { cache_creation: { basis: "absolute_rate", rate: exact(BigInt(10)), duration: "5m" } } };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "enabled", charge: { semantics: { basis: "absolute_rate", rate: exact(BigInt(10)), duration: "5m" } } });

    fixture.cacheSemantics = { cacheChargeSemantics: { cache_creation: { basis: "absolute_rate", rate: exact(BigInt(10)), duration: "10m" } } };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
  });

  it("preserves surcharge-over-ordinary-input semantics without reclassifying the rate", () => {
    fixture.cacheSemantics = {
      cacheWriteRates: undefined,
      cacheWriteRatePerMillion: undefined,
      cacheChargeSemantics: { cache_creation: { basis: "surcharge_over_ordinary_input", rate: exact(BigInt(15), 1), duration: "5m" } },
    };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "enabled", charge: { semantics: { basis: "surcharge_over_ordinary_input", rate: exact(BigInt(15), 1), duration: "5m" } } });
  });

  it("resolves same-as only to a permitted available cache-read reference", () => {
    fixture.cacheSemantics = { cacheWriteRates: undefined, cacheWriteRatePerMillion: undefined, cacheChargeSemantics: { cache_creation: { basis: "same_as", sameAs: "cache_read" } } };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "enabled", charge: { semantics: { basis: "same_as", sameAs: "cache_read" } } });

    fixture.cacheSemantics = { cacheChargeSemantics: { cache_creation: { basis: "same_as", sameAs: "cache_creation" } } };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
    fixture.cacheSemantics = { cacheChargeSemantics: { cache_refresh: { basis: "same_as", sameAs: "cache_creation" } } };
    expect(resolveSegment().cacheRefresh).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
  });

  it("rejects ambiguous same-as shapes and leaves checked-in trusted records untouched", () => {
    fixture.cacheSemantics = { cacheChargeSemantics: { cache_creation: { basis: "same_as", sameAs: ["cache_read", "output"] } } };
    expect(resolveSegment().cacheCreation).toMatchObject({ status: "disabled", reason: "c4_charge_semantics_missing" });
    const trusted = C4_FEATURE_EVIDENCE.find((record) => record.evidenceId === "anthropic-fable-5-2-cache-base-20261219");
    expect(trusted?.semantics.cacheChargeSemantics).toBeUndefined();
    expect(Object.isFrozen(trusted?.semantics)).toBe(true);
  });
});
