import { describe, expect, it } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import type { BaselineAggregateResult, BaselineCalculationInput, BillingVariantSelection } from "@/lib/cost-engine/types";
import type { C3AggregateRoutingResult, C3WorkloadRoutingResult } from "@/lib/cost-engine/c3/types";
import {
  allocateC4BatchEligibleRequests,
  allocateC4RepeatedPrefixAllowance,
  constructC4RouteSegments,
  validateC4CacheForecast,
  validateC4JointBatchCacheCrossTabs,
} from "@/lib/cost-engine/c4/allocation";
import type { C4BatchAllocation, C4CacheForecastProfile, C4JointBatchCacheCrossTab, C4RouteSegment } from "@/lib/cost-engine/c4/types";
import * as c4PublicApi from "@/lib/cost-engine/c4";

function workload(overrides: Partial<WorkloadLine> = {}): WorkloadLine {
  return {
    id: "w1", name: "Workload", providerId: "openai", modelId: "gpt-4.1-mini",
    monthlyRequestVolume: 11, averageInputTokensPerRequest: 10, averageOutputTokensPerRequest: 2,
    taskType: "chat", qualityRequirement: "good_enough", repeatedInputPrefixSharePercent: 51,
    batchEligibleSharePercent: 50, canWaitUpTo24hSharePercent: 0, ...overrides,
  };
}

function baselineFor(item: WorkloadLine, cost = BigInt(1000)): BaselineAggregateResult {
  return {
    monthlyCostCents: cost,
    lineResults: [{ workloadId: item.id, providerId: item.providerId, modelId: item.modelId, monthlyCostCents: cost } as BaselineAggregateResult["lineResults"][number]],
  } as unknown as BaselineAggregateResult;
}

function c3Line(item: WorkloadLine, options: {
  easy?: bigint; hard?: bigint; candidate?: C3WorkloadRoutingResult["selectedCandidate"];
  easyCost?: bigint; hardCost?: bigint; routedCost?: bigint;
} = {}): C3WorkloadRoutingResult {
  const easy = options.easy ?? BigInt(4);
  const hard = options.hard ?? BigInt(item.monthlyRequestVolume) - easy;
  const easyCost = options.easyCost ?? BigInt(300);
  const hardCost = options.hardCost ?? BigInt(700);
  const routedCost = options.routedCost ?? easyCost + hardCost;
  return {
    workloadId: item.id, workloadName: item.name, currentProviderId: item.providerId, currentModelId: item.modelId,
    easyRequestSharePercent: 40, easyRequestVolume: easy, hardRequestVolume: hard,
    originalCostCents: BigInt(1000), splitBaselineCostCents: BigInt(1000), splitRoundingAdjustmentCents: BigInt(0),
    easyCandidateCostCents: easyCost, hardBaselineCostCents: hardCost, routedCostCents: routedCost,
    reportedSavingsCents: BigInt(1000) - routedCost,
    ...(options.candidate ? { selectedCandidate: options.candidate } : {}),
    candidateEvaluations: [], warnings: [],
  };
}

function route(item = workload(), options: Parameters<typeof c3Line>[1] = {}) {
  const line = c3Line(item, options);
  const routedCost = line.routedCostCents;
  const baseline = baselineFor(item);
  const routing = {
    status: "success" as const, originalAggregateCostCents: BigInt(1000), splitBaselineAggregateCostCents: BigInt(1000),
    splitRoundingAdjustmentAggregateCents: BigInt(0), routedAggregateCostCents: routedCost,
    reportedAggregateSavingsCents: BigInt(1000) - routedCost, workloadResults: [line], warnings: [],
  } as C3AggregateRoutingResult;
  const baselineInput: BaselineCalculationInput = { workloads: [item] };
  return { baselineInput, baseline, routing };
}

function candidate(item: WorkloadLine, selection?: BillingVariantSelection) {
  return {
    candidateIdentity: "openai:gpt-4.1-nano", providerId: "openai" as const, modelId: "gpt-4.1-nano",
    ...(selection ? { billingVariantSelection: selection } : {}), fullCandidateCostCents: BigInt(600),
    easyCandidateCostCents: BigInt(200), hardBaselineCostCents: BigInt(700), routedCostCents: BigInt(900),
    splitBaselineCostCents: BigInt(1000), splitRoundingAdjustmentCents: BigInt(0),
    candidateSplitSavingsCents: BigInt(100), candidateRawSavingsCents: BigInt(100),
  };
}

describe("C4.1 route construction", () => {
  it("constructs candidate and hard-baseline segments with C3/C1 identities and reconciles volume", () => {
    const item = workload();
    const selection: BillingVariantSelection = { providerId: "openai", modelId: "gpt-4.1-nano", label: "Standard" };
    const originalSelection: BillingVariantSelection = { providerId: "openai", modelId: item.modelId, label: "Standard" };
    const inputs = route(item, { candidate: candidate(item, selection), easyCost: BigInt(200), hardCost: BigInt(700), routedCost: BigInt(900) });
    inputs.baselineInput.billingVariantSelections = [originalSelection];
    const result = constructC4RouteSegments(inputs);
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloads[0].segments.map(({ segmentId, requestCount, providerId, modelId }) => ({ segmentId, requestCount, providerId, modelId }))).toEqual([
      { segmentId: "easy_candidate", requestCount: BigInt(4), providerId: "openai", modelId: "gpt-4.1-nano" },
      { segmentId: "hard_baseline", requestCount: BigInt(7), providerId: "openai", modelId: item.modelId },
    ]);
    expect(result.workloads[0].segments.reduce((sum, segment) => sum + segment.requestCount, BigInt(0))).toBe(BigInt(11));
    expect(result.workloads[0].segments[0].billingVariantSelection).toEqual(selection);
    expect(result.workloads[0].segments[1].billingVariantSelection).toEqual(originalSelection);
  });

  it("uses only original without a selected candidate and ignores diagnostic easy/hard split", () => {
    const item = workload();
    const result = constructC4RouteSegments(route(item, { easy: BigInt(3), hard: BigInt(7), routedCost: BigInt(1000), easyCost: BigInt(400), hardCost: BigInt(600) }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloads[0].segments).toHaveLength(1);
    expect(result.workloads[0].segments[0]).toMatchObject({ segmentId: "original", requestCount: BigInt(11), modelId: item.modelId });
  });

  it("retains zero-volume segments as metadata and rejects route-volume mismatch", () => {
    const item = workload();
    const selected = { ...candidate(item), easyCandidateCostCents: BigInt(0), hardBaselineCostCents: BigInt(700), routedCostCents: BigInt(700) };
    const built = constructC4RouteSegments(route(item, { easy: BigInt(0), hard: BigInt(11), candidate: selected, easyCost: BigInt(0), hardCost: BigInt(700), routedCost: BigInt(700) }));
    expect(built.status).toBe("success");
    if (built.status === "success") expect(built.workloads[0].segments.map((segment) => segment.requestCount)).toEqual([BigInt(0), BigInt(11)]);
    const invalid = constructC4RouteSegments(route(item, { easy: BigInt(3), hard: BigInt(7), candidate: candidate(item), routedCost: BigInt(900) }));
    expect(invalid).toMatchObject({ status: "error", code: "c4_route_reconciliation_failed" });
  });

  it("rejects duplicate workloads and missing C1 or C3 workload lines", () => {
    const item = workload();
    const base = route(item);
    expect(constructC4RouteSegments({ ...base, baselineInput: { workloads: [item, item] } })).toMatchObject({ status: "error", code: "c4_route_input_invalid" });
    expect(constructC4RouteSegments({ ...base, baseline: { ...base.baseline, lineResults: [] } as BaselineAggregateResult })).toMatchObject({ status: "error" });
    expect(constructC4RouteSegments({ ...base, routing: { ...base.routing, workloadResults: [] } as C3AggregateRoutingResult })).toMatchObject({ status: "error" });
  });

  it("returns a controlled route error for fractional and unsafe request volumes", () => {
    const base = route();
    for (const monthlyRequestVolume of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, Number.POSITIVE_INFINITY, Number.NaN]) {
      const invalidWorkload = workload({ monthlyRequestVolume });
      expect(() => constructC4RouteSegments({ ...base, baselineInput: { workloads: [invalidWorkload] } })).not.toThrow();
      expect(constructC4RouteSegments({ ...base, baselineInput: { workloads: [invalidWorkload] } }).status).toBe("error");
    }
  });
});

describe("C4.1 deterministic request and prefix allocation", () => {
  const item = workload();
  const segments: C4RouteSegment[] = [
    { workloadId: item.id, segmentId: "easy_candidate", requestCount: BigInt(4), providerId: "openai", modelId: "gpt-4.1-nano", c3CostCents: BigInt(200) },
    { workloadId: item.id, segmentId: "hard_baseline", requestCount: BigInt(7), providerId: "openai", modelId: item.modelId, c3CostCents: BigInt(700) },
  ];

  it("applies 0%, 100%, and intermediate batch floors with Hamilton allocation", () => {
    const zero = allocateC4BatchEligibleRequests(workload({ batchEligibleSharePercent: 0 }), segments);
    expect(zero.status === "allocated" && zero.allocation.eligibleRequestCount).toBe(BigInt(0));
    const all = allocateC4BatchEligibleRequests(workload({ batchEligibleSharePercent: 100 }), segments);
    expect(all.status === "allocated" && all.allocation.segmentAllocations.map((entry) => entry.eligibleRequestCount)).toEqual([BigInt(4), BigInt(7)]);
    const middle = allocateC4BatchEligibleRequests(item, segments);
    expect(middle.status === "allocated" && middle.allocation.eligibleRequestCount).toBe(BigInt(5));
    expect(middle.status === "allocated" && middle.allocation.segmentAllocations.map((entry) => entry.eligibleRequestCount)).toEqual([BigInt(2), BigInt(3)]);
  });

  it("uses canonical segment ID for Hamilton remainder ties and remains deterministic", () => {
    const equalSegments = [
      { ...segments[0], requestCount: BigInt(1) },
      { ...segments[1], requestCount: BigInt(1) },
    ];
    const tieWorkload = workload({ monthlyRequestVolume: 2, batchEligibleSharePercent: 50 });
    const first = allocateC4BatchEligibleRequests(tieWorkload, equalSegments);
    const second = allocateC4BatchEligibleRequests(tieWorkload, equalSegments.slice().reverse());
    expect(first).toEqual(second);
    expect(first.status === "allocated" && first.allocation.segmentAllocations.map((entry) => [entry.segmentId, entry.eligibleRequestCount])).toEqual([["easy_candidate", BigInt(1)], ["hard_baseline", BigInt(0)]]);
  });

  it("allocates repeated-prefix allowance at floor boundaries and respects unequal capacities", () => {
    const allowance = allocateC4RepeatedPrefixAllowance(item, segments);
    expect(allowance.status).toBe("allocated");
    if (allowance.status !== "allocated") return;
    expect(allowance.allowance.totalInputTokenCapacity).toBe(BigInt(110));
    expect(allowance.allowance.repeatedPrefixTokenAllowance).toBe(BigInt(56));
    expect(allowance.allowance.segmentAllowances.map((entry) => entry.repeatedPrefixTokenCap)).toEqual([BigInt(20), BigInt(36)]);
    const zero = allocateC4RepeatedPrefixAllowance(workload({ repeatedInputPrefixSharePercent: 0 }), segments);
    expect(zero.status === "allocated" && zero.allowance.repeatedPrefixTokenAllowance).toBe(BigInt(0));
    const full = allocateC4RepeatedPrefixAllowance(workload({ repeatedInputPrefixSharePercent: 100 }), segments);
    expect(full.status === "allocated" && full.allowance.segmentAllowances.map((entry) => entry.repeatedPrefixTokenCap)).toEqual([BigInt(40), BigInt(70)]);
  });

  it("rejects invalid request and token capacities and zero-volume percent allocations remain valid", () => {
    expect(allocateC4BatchEligibleRequests(workload({ monthlyRequestVolume: 12 }), segments).status).toBe("disabled");
    expect(allocateC4RepeatedPrefixAllowance(workload({ averageInputTokensPerRequest: -1 }), segments).status).toBe("disabled");
    const zeroWorkload = workload({ monthlyRequestVolume: 0, batchEligibleSharePercent: 100, repeatedInputPrefixSharePercent: 100 });
    const zeroSegment = [{ ...segments[0], segmentId: "original" as const, modelId: zeroWorkload.modelId, requestCount: BigInt(0) }];
    expect(allocateC4BatchEligibleRequests(zeroWorkload, zeroSegment)).toMatchObject({ status: "allocated", allocation: { eligibleRequestCount: BigInt(0) } });
    expect(allocateC4RepeatedPrefixAllowance(zeroWorkload, zeroSegment)).toMatchObject({ status: "allocated", allowance: { repeatedPrefixTokenAllowance: BigInt(0) } });
  });

  it("handles a one-request workload and large safe-integer volume exactly", () => {
    const one = workload({ monthlyRequestVolume: 1, batchEligibleSharePercent: 50, repeatedInputPrefixSharePercent: 50, averageInputTokensPerRequest: 1 });
    const oneSegment = [{ ...segments[0], requestCount: BigInt(1) }];
    expect(allocateC4BatchEligibleRequests(one, oneSegment)).toMatchObject({ status: "allocated", allocation: { eligibleRequestCount: BigInt(0) } });
    expect(allocateC4BatchEligibleRequests({ ...one, batchEligibleSharePercent: 100 }, oneSegment)).toMatchObject({ status: "allocated", allocation: { eligibleRequestCount: BigInt(1) } });
    expect(allocateC4RepeatedPrefixAllowance(one, oneSegment)).toMatchObject({ status: "allocated", allowance: { repeatedPrefixTokenAllowance: BigInt(0) } });

    const largeVolume = Number.MAX_SAFE_INTEGER;
    const large = workload({ monthlyRequestVolume: largeVolume, batchEligibleSharePercent: 100, repeatedInputPrefixSharePercent: 100, averageInputTokensPerRequest: 1 });
    const largeSegment = [{ ...segments[0], requestCount: BigInt(largeVolume) }];
    expect(allocateC4BatchEligibleRequests(large, largeSegment)).toMatchObject({ status: "allocated", allocation: { eligibleRequestCount: BigInt(largeVolume) } });
    expect(allocateC4RepeatedPrefixAllowance(large, largeSegment)).toMatchObject({ status: "allocated", allowance: { repeatedPrefixTokenAllowance: BigInt(largeVolume) } });
  });

  it("allocates batch requests deterministically when one positive-volume route segment has zero capacity", () => {
    const zeroSegmentRoute: C4RouteSegment[] = [
      { ...segments[0], requestCount: BigInt(0) },
      { ...segments[1], requestCount: BigInt(11) },
    ];
    const first = allocateC4BatchEligibleRequests(item, zeroSegmentRoute);
    const second = allocateC4BatchEligibleRequests(item, zeroSegmentRoute.slice().reverse());
    expect(first).toEqual(second);
    expect(first).toMatchObject({ status: "allocated", allocation: { eligibleRequestCount: BigInt(5) } });
    if (first.status === "allocated") expect(first.allocation.segmentAllocations.map((entry) => entry.eligibleRequestCount)).toEqual([BigInt(0), BigInt(5)]);
  });

  it("rejects unsafe, fractional, negative, and non-finite request volumes without throwing", () => {
    for (const monthlyRequestVolume of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, Number.POSITIVE_INFINITY, Number.NaN]) {
      const invalidWorkload = workload({ monthlyRequestVolume });
      expect(() => allocateC4BatchEligibleRequests(invalidWorkload, segments)).not.toThrow();
      expect(allocateC4BatchEligibleRequests(invalidWorkload, segments).status).toBe("disabled");
      expect(() => allocateC4RepeatedPrefixAllowance(invalidWorkload, segments)).not.toThrow();
      expect(allocateC4RepeatedPrefixAllowance(invalidWorkload, segments).status).toBe("disabled");
    }
  });
});

describe("C4.1 explicit cache forecasts and joint cross-tabs", () => {
  const item = workload();
  const segments: C4RouteSegment[] = [
    { workloadId: item.id, segmentId: "easy_candidate", requestCount: BigInt(4), providerId: "openai", modelId: "gpt-4.1-nano", c3CostCents: BigInt(200) },
    { workloadId: item.id, segmentId: "hard_baseline", requestCount: BigInt(7), providerId: "openai", modelId: item.modelId, c3CostCents: BigInt(700) },
  ];
  const prefix = allocateC4RepeatedPrefixAllowance(item, segments);
  if (prefix.status !== "allocated") throw new Error("fixture allocation failed");
  const cacheProfile: C4CacheForecastProfile = {
    workloadId: item.id, source: "user_assumption", segments: [
      { segmentId: "easy_candidate", classes: [
        { class: "hit", requestCount: 2, prefixTokenCount: "7" },
        { class: "creation", requestCount: 1, prefixTokenCount: "3" },
        { class: "refresh", requestCount: 0, prefixTokenCount: "0" },
      ] },
      { segmentId: "hard_baseline", classes: [
        { class: "hit", requestCount: 1, prefixTokenCount: "8" },
        { class: "creation", requestCount: 0, prefixTokenCount: "0" },
        { class: "refresh", requestCount: 1, prefixTokenCount: "5" },
      ] },
    ],
  };

  it("accepts explicit zero classes and rejects missing, duplicate, excess request, and excess token classes", () => {
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: cacheProfile }).status).toBe("valid");
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance }).status).toBe("disabled");
    const missing = structuredClone(cacheProfile);
    missing.segments[0].classes = missing.segments[0].classes.slice(0, 2);
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: missing }).status).toBe("disabled");
    const duplicate = structuredClone(cacheProfile);
    duplicate.segments[0].classes[1].class = "hit";
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: duplicate }).status).toBe("disabled");
    const excess = structuredClone(cacheProfile);
    excess.segments[0].classes[0].requestCount = 5;
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: excess }).status).toBe("disabled");
    const tokenExcess = structuredClone(cacheProfile);
    tokenExcess.segments[0].classes[0].prefixTokenCount = "41";
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: tokenExcess }).status).toBe("disabled");
    const forgedAllowance = structuredClone(prefix.allowance);
    forgedAllowance.segmentAllowances[0].repeatedPrefixTokenCap = BigInt(40);
    expect(validateC4CacheForecast({ workload: item, segments, prefixAllowance: forgedAllowance, forecast: cacheProfile }).status).toBe("disabled");
  });

  it("does not expose a single-segment validator that could bypass whole-set Hamilton checks", () => {
    expect("validateC4JointBatchCacheCrossTab" in c4PublicApi).toBe(false);
  });

  it("requires and reconciles a complete joint table for every route segment", () => {
    const zeroCache: C4CacheForecastProfile = { workloadId: item.id, source: "user_assumption", segments: segments.map((segment) => ({ segmentId: segment.segmentId, classes: [
      { class: "hit", requestCount: 0, prefixTokenCount: "0" },
      { class: "creation", requestCount: 0, prefixTokenCount: "0" },
      { class: "refresh", requestCount: 0, prefixTokenCount: "0" },
    ] })) };
    const cacheValidation = validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: zeroCache });
    const batch = allocateC4BatchEligibleRequests(item, segments);
    expect(batch.status).toBe("allocated");
    if (batch.status !== "allocated") return;
    const tabs: C4JointBatchCacheCrossTab[] = batch.allocation.segmentAllocations.map((allocation) => ({
      workloadId: item.id,
      segmentId: allocation.segmentId,
      cells: [
        { class: "ordinary", batchEligible: false, requestCount: Number(allocation.requestCount - allocation.eligibleRequestCount), prefixTokenCount: "0" },
        { class: "ordinary", batchEligible: true, requestCount: Number(allocation.eligibleRequestCount), prefixTokenCount: "0" },
        ...(["hit", "creation", "refresh"] as const).flatMap((cacheClass) => [false, true].map((batchEligible) => ({ class: cacheClass, batchEligible, requestCount: 0, prefixTokenCount: "0" }))),
      ],
    }));
    const valid = validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: batch.allocation, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: tabs });
    expect(valid.status).toBe("valid");
    expect(validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: batch.allocation, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: tabs.slice(0, 1) })).toMatchObject({ status: "disabled", error: { code: "c4_joint_cross_tab_missing" } });
    const badVolume = structuredClone(tabs);
    badVolume[0].cells[0].requestCount = 1;
    expect(validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: batch.allocation, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: badVolume }).status).toBe("disabled");
    const badTokenCapacity = structuredClone(tabs);
    badTokenCapacity[0].cells[2].prefixTokenCount = "1";
    expect(validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: batch.allocation, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: badTokenCapacity }).status).toBe("disabled");
  });

  it("rejects a non-Hamilton 0/5 batch split even when its cross-tabs reconcile internally", () => {
    const zeroCache: C4CacheForecastProfile = { workloadId: item.id, source: "user_assumption", segments: segments.map((segment) => ({ segmentId: segment.segmentId, classes: [
      { class: "hit", requestCount: 0, prefixTokenCount: "0" },
      { class: "creation", requestCount: 0, prefixTokenCount: "0" },
      { class: "refresh", requestCount: 0, prefixTokenCount: "0" },
    ] })) };
    const cacheValidation = validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: zeroCache });
    const canonical = allocateC4BatchEligibleRequests(item, segments);
    expect(canonical.status).toBe("allocated");
    if (canonical.status !== "allocated") return;
    expect(canonical.allocation.segmentAllocations.map((entry) => entry.eligibleRequestCount)).toEqual([BigInt(2), BigInt(3)]);

    const makeOrdinaryTabs = (allocation: C4BatchAllocation): C4JointBatchCacheCrossTab[] => allocation.segmentAllocations.map((entry) => ({
      workloadId: item.id,
      segmentId: entry.segmentId,
      cells: [
        { class: "ordinary", batchEligible: false, requestCount: Number(entry.requestCount - entry.eligibleRequestCount), prefixTokenCount: "0" },
        { class: "ordinary", batchEligible: true, requestCount: Number(entry.eligibleRequestCount), prefixTokenCount: "0" },
        ...(["hit", "creation", "refresh"] as const).flatMap((cacheClass) => [false, true].map((batchEligible) => ({ class: cacheClass, batchEligible, requestCount: 0, prefixTokenCount: "0" }))),
      ],
    }));
    expect(validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: canonical.allocation, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: makeOrdinaryTabs(canonical.allocation) }).status).toBe("valid");

    const nonHamilton: C4BatchAllocation = {
      eligibleRequestCount: BigInt(5),
      segmentAllocations: [
        { workloadId: item.id, segmentId: "easy_candidate", requestCount: BigInt(4), eligibleRequestCount: BigInt(0) },
        { workloadId: item.id, segmentId: "hard_baseline", requestCount: BigInt(7), eligibleRequestCount: BigInt(5) },
      ],
    };
    const consistentTabs = [
      { workloadId: item.id, segmentId: "easy_candidate" as const, cells: [
        { class: "ordinary" as const, batchEligible: false, requestCount: 4, prefixTokenCount: "0" },
        { class: "ordinary" as const, batchEligible: true, requestCount: 0, prefixTokenCount: "0" },
        ...(["hit", "creation", "refresh"] as const).flatMap((cacheClass) => [false, true].map((batchEligible) => ({ class: cacheClass, batchEligible, requestCount: 0, prefixTokenCount: "0" }))),
      ] },
      { workloadId: item.id, segmentId: "hard_baseline" as const, cells: [
        { class: "ordinary" as const, batchEligible: false, requestCount: 2, prefixTokenCount: "0" },
        { class: "ordinary" as const, batchEligible: true, requestCount: 5, prefixTokenCount: "0" },
        ...(["hit", "creation", "refresh"] as const).flatMap((cacheClass) => [false, true].map((batchEligible) => ({ class: cacheClass, batchEligible, requestCount: 0, prefixTokenCount: "0" }))),
      ] },
    ];
    const rejected = validateC4JointBatchCacheCrossTabs({ workload: item, segments, batchAllocation: nonHamilton, prefixAllowance: prefix.allowance, cacheForecast: cacheValidation, crossTabs: consistentTabs });
    expect(rejected).toMatchObject({ status: "disabled", error: { code: "c4_joint_reconciliation_failed" } });
  });

  it("fails closed for throwing getters and proxies across exported runtime helpers", () => {
    const throwingForecast = Object.defineProperty({ source: "user_assumption", segments: [] }, "workloadId", { get() { throw new Error("getter failure"); } }) as unknown as C4CacheForecastProfile;
    const throwingProxy = new Proxy({}, { ownKeys() { throw new Error("proxy failure"); } });
    const result = validateC4CacheForecast({ workload: item, segments, prefixAllowance: prefix.allowance, forecast: throwingForecast });
    expect(result.status).toBe("disabled");
    expect("validateC4JointBatchCacheCrossTab" in c4PublicApi).toBe(false);
    expect(() => validateC4JointBatchCacheCrossTabs(throwingProxy as never)).not.toThrow();
    expect(() => constructC4RouteSegments(throwingProxy as never)).not.toThrow();
    expect(() => allocateC4BatchEligibleRequests(throwingProxy as never, segments)).not.toThrow();
    expect(() => allocateC4RepeatedPrefixAllowance(throwingProxy as never, segments)).not.toThrow();
  });
});
