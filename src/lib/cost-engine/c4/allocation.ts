import type { WorkloadLine } from "@/lib/domain/types";
import type { BaselineCalculationInput, BillingVariantSelection } from "@/lib/cost-engine/types";
import {
  C4BatchAllocationInputSchema,
  C4CacheForecastProfileSchema,
  C4CacheForecastValidationInputSchema,
  C4CacheSegmentForecastSchema,
  C4JointBatchCacheCrossTabSchema,
  C4JointBatchCacheCrossTabValidationInputSchema,
  C4JointBatchCacheCrossTabsValidationInputSchema,
  C4RepeatedPrefixAllocationInputSchema,
  C4RouteConstructionInputSchema,
  C4RouteSegmentSchema,
} from "@/lib/cost-engine/c4/schemas";
import type {
  C4AllocationError,
  C4BatchAllocationResult,
  C4CacheClass,
  C4CacheClassAssumption,
  C4CacheSegmentForecast,
  C4CacheForecastProfile,
  C4CacheForecastValidationResult,
  C4BatchAllocation,
  C4CalculationInput,
  C4JointBatchCacheCrossTab,
  C4JointBatchCacheCell,
  C4JointCacheClass,
  C4JointCrossTabValidationResult,
  C4JointCrossTabSetValidationResult,
  C4RepeatedPrefixAllowance,
  C4RepeatedPrefixAllowanceResult,
  C4RouteSegment,
  C4RouteSegmentBuildResult,
  C4RouteSegmentId,
} from "@/lib/cost-engine/c4/types";

const CACHE_CLASS_ORDER: readonly C4CacheClass[] = ["hit", "creation", "refresh"];
const ROUTE_SEGMENT_ORDER: readonly C4RouteSegmentId[] = ["easy_candidate", "hard_baseline", "original"];

interface SafeParser<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false };
}

/** Snapshot and parse only untrusted public input. Trusted allocation logic runs outside this catch. */
function parsePublicInput<T>(schema: SafeParser<T>, value: unknown): T | undefined {
  if (value === null || typeof value !== "object") return undefined;
  try {
    const snapshot = structuredClone(value);
    const parsed = schema.safeParse(snapshot);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function error(code: C4AllocationError["code"], message: string, workloadId?: string, segmentId?: C4RouteSegmentId): C4AllocationError {
  return { code, message, ...(workloadId ? { workloadId } : {}), ...(segmentId ? { segmentId } : {}) };
}

function compareSegmentIds(left: C4RouteSegmentId, right: C4RouteSegmentId): number {
  const leftIndex = ROUTE_SEGMENT_ORDER.indexOf(left);
  const rightIndex = ROUTE_SEGMENT_ORDER.indexOf(right);
  return leftIndex - rightIndex;
}

function selectionForOriginal(input: BaselineCalculationInput, workload: WorkloadLine): BillingVariantSelection | undefined {
  const matches = input.billingVariantSelections?.filter((selection) => selection.providerId === workload.providerId && selection.modelId === workload.modelId) ?? [];
  return matches.length === 1 ? { ...matches[0] } : undefined;
}

function hasAtMostOneSelection(input: BaselineCalculationInput, workload: WorkloadLine): boolean {
  return (input.billingVariantSelections?.filter((selection) => selection.providerId === workload.providerId && selection.modelId === workload.modelId).length ?? 0) <= 1;
}

function validateSegmentSet(workload: WorkloadLine, segments: readonly C4RouteSegment[]): C4AllocationError | undefined {
  if (!Array.isArray(segments) || segments.length === 0) return error("c4_route_volume_mismatch", "At least one canonical route segment is required.", workload.id);
  const seen = new Set<C4RouteSegmentId>();
  let volume = BigInt(0);
  for (const segment of segments) {
    if (!C4RouteSegmentSchema.safeParse(segment).success) return error("c4_allocation_input_invalid", "Route segment fields or billing identity are invalid.", workload.id);
    if (segment.workloadId !== workload.id || seen.has(segment.segmentId)) return error("c4_route_segment_duplicate", "Route segment identities must be unique and belong to the workload.", workload.id, segment.segmentId);
    if (segment.requestCount < BigInt(0)) return error("c4_route_input_invalid", "Route segment request counts cannot be negative.", workload.id, segment.segmentId);
    seen.add(segment.segmentId);
    volume += segment.requestCount;
  }
  if (volume !== BigInt(workload.monthlyRequestVolume)) return error("c4_route_volume_mismatch", "Route segment request counts must sum exactly to the original workload volume.", workload.id);
  return undefined;
}

/** Builds segments from C1/C3 identities only; forecasts cannot supply model or billing identity. */
export function constructC4RouteSegments(input: Pick<C4CalculationInput, "baselineInput" | "baseline" | "routing">): C4RouteSegmentBuildResult {
  const parsedInput = parsePublicInput(C4RouteConstructionInputSchema, input);
  if (!parsedInput) return { status: "error", code: "c4_route_input_invalid", message: "C1/C3 route input is malformed or could not be safely inspected." };
  input = parsedInput as unknown as Pick<C4CalculationInput, "baselineInput" | "baseline" | "routing">;
  const workloads = input.baselineInput.workloads;
  const baselineLines = new Map(input.baseline.lineResults.map((line) => [line.workloadId, line]));
  const routingLines = new Map(input.routing.workloadResults.map((line) => [line.workloadId, line]));
  const workloadIds = new Set<string>();
  if (baselineLines.size !== input.baseline.lineResults.length || routingLines.size !== input.routing.workloadResults.length) {
    return { status: "error", code: "c4_route_input_invalid", message: "C1 and C3 line result IDs must be unique." };
  }
  const baselineTotal = input.baseline.lineResults.reduce((sum, line) => sum + line.monthlyCostCents, BigInt(0));
  const routedTotal = input.routing.workloadResults.reduce((sum, line) => sum + line.routedCostCents, BigInt(0));
  if (baselineTotal !== input.baseline.monthlyCostCents || input.routing.originalAggregateCostCents !== input.baseline.monthlyCostCents || routedTotal !== input.routing.routedAggregateCostCents) {
    return { status: "error", code: "c4_route_reconciliation_failed", message: "C1 and C3 aggregate costs do not reconcile to their line results." };
  }

  const result: { workloadId: string; segments: C4RouteSegment[] }[] = [];
  for (const workload of workloads) {
    if (workloadIds.has(workload.id)) return { status: "error", code: "c4_route_input_invalid", message: "Original workload IDs must be unique.", workloadId: workload.id };
    workloadIds.add(workload.id);
    const baselineLine = baselineLines.get(workload.id);
    const c3Line = routingLines.get(workload.id);
    if (!baselineLine || !c3Line || baselineLine.providerId !== workload.providerId || baselineLine.modelId !== workload.modelId || c3Line.currentProviderId !== workload.providerId || c3Line.currentModelId !== workload.modelId || baselineLine.monthlyCostCents !== c3Line.originalCostCents || c3Line.reportedSavingsCents !== c3Line.originalCostCents - c3Line.routedCostCents) {
      return { status: "error", code: "c4_route_reconciliation_failed", message: "C1/C3 line identity or original cost does not match its workload.", workloadId: workload.id };
    }
    if (!hasAtMostOneSelection(input.baselineInput, workload)) return { status: "error", code: "c4_route_input_invalid", message: "Original C1 billing selection is ambiguous for this workload.", workloadId: workload.id };
    const originalSelection = selectionForOriginal(input.baselineInput, workload);
    const volume = BigInt(workload.monthlyRequestVolume);
    let segments: C4RouteSegment[];
    if (!c3Line.selectedCandidate) {
      if (c3Line.routedCostCents !== c3Line.originalCostCents || c3Line.reportedSavingsCents !== BigInt(0)) {
        return { status: "error", code: "c4_route_reconciliation_failed", message: "A no-candidate C3 route must retain the original line cost.", workloadId: workload.id };
      }
      segments = [{ workloadId: workload.id, segmentId: "original", requestCount: volume, providerId: workload.providerId, modelId: workload.modelId, ...(originalSelection ? { billingVariantSelection: originalSelection } : {}), c3CostCents: c3Line.routedCostCents }];
    } else {
      const candidate = c3Line.selectedCandidate;
      if (c3Line.easyRequestVolume < BigInt(0) || c3Line.hardRequestVolume < BigInt(0) || c3Line.easyRequestVolume + c3Line.hardRequestVolume !== volume) {
        return { status: "error", code: "c4_route_reconciliation_failed", message: "Selected C3 candidate easy and hard request volumes do not reconcile to the original workload.", workloadId: workload.id };
      }
      if (candidate.easyCandidateCostCents !== c3Line.easyCandidateCostCents || candidate.hardBaselineCostCents !== c3Line.hardBaselineCostCents || candidate.routedCostCents !== c3Line.routedCostCents || candidate.routedCostCents !== candidate.easyCandidateCostCents + candidate.hardBaselineCostCents) {
        return { status: "error", code: "c4_route_reconciliation_failed", message: "Selected C3 candidate identity or segment costs do not reconcile.", workloadId: workload.id };
      }
      if (candidate.billingVariantSelection && (candidate.billingVariantSelection.providerId !== candidate.providerId || candidate.billingVariantSelection.modelId !== candidate.modelId)) {
        return { status: "error", code: "c4_route_input_invalid", message: "C3 candidate billing selection does not match its candidate identity.", workloadId: workload.id };
      }
      segments = [
        { workloadId: workload.id, segmentId: "easy_candidate", requestCount: c3Line.easyRequestVolume, providerId: candidate.providerId, modelId: candidate.modelId, ...(candidate.billingVariantSelection ? { billingVariantSelection: { ...candidate.billingVariantSelection } } : {}), c3CostCents: c3Line.easyCandidateCostCents },
        { workloadId: workload.id, segmentId: "hard_baseline", requestCount: c3Line.hardRequestVolume, providerId: workload.providerId, modelId: workload.modelId, ...(originalSelection ? { billingVariantSelection: originalSelection } : {}), c3CostCents: c3Line.hardBaselineCostCents },
      ];
    }
    const reconciliationError = validateSegmentSet(workload, segments);
    if (reconciliationError) return { status: "error", code: "c4_route_reconciliation_failed", message: reconciliationError.message, workloadId: workload.id };
    result.push({ workloadId: workload.id, segments });
  }
  if (routingLines.size !== workloads.length || baselineLines.size !== workloads.length || [...routingLines.keys()].some((id) => !workloadIds.has(id))) {
    return { status: "error", code: "c4_route_input_invalid", message: "C1/C3 line identities must exactly match the original workloads." };
  }
  if (input.routing.reportedAggregateSavingsCents !== input.baseline.monthlyCostCents - input.routing.routedAggregateCostCents) {
    return { status: "error", code: "c4_route_reconciliation_failed", message: "C3 aggregate savings do not reconcile." };
  }
  return { status: "success", workloads: result };
}

function validateWorkloadPercent(workload: WorkloadLine, percent: number): boolean {
  return Number.isSafeInteger(workload.monthlyRequestVolume) && workload.monthlyRequestVolume >= 0 && Number.isSafeInteger(percent) && percent >= 0 && percent <= 100;
}

function validateSegmentsForWorkload(workload: WorkloadLine, segments: readonly C4RouteSegment[]): C4AllocationError | undefined {
  const segmentError = validateSegmentSet(workload, segments);
  if (segmentError) return segmentError;
  if (segments.length === 0) return error("c4_route_volume_mismatch", "At least one canonical route segment is required.", workload.id);
  return undefined;
}

function allocateHamilton(total: bigint, weights: readonly { id: C4RouteSegmentId; weight: bigint }[]): Map<C4RouteSegmentId, bigint> | undefined {
  const capacity = weights.reduce((sum, entry) => sum + entry.weight, BigInt(0));
  if (total < BigInt(0) || total > capacity) return undefined;
  if (capacity === BigInt(0)) return total === BigInt(0) ? new Map(weights.map((entry) => [entry.id, BigInt(0)])) : undefined;
  const allocations = new Map<C4RouteSegmentId, bigint>();
  const remainders: { id: C4RouteSegmentId; remainder: bigint }[] = [];
  let assigned = BigInt(0);
  for (const entry of weights) {
    const numerator = total * entry.weight;
    const amount = numerator / capacity;
    allocations.set(entry.id, amount);
    assigned += amount;
    remainders.push({ id: entry.id, remainder: numerator % capacity });
  }
  let remaining = total - assigned;
  remainders.sort((left, right) => left.remainder === right.remainder ? compareSegmentIds(left.id, right.id) : left.remainder > right.remainder ? -1 : 1);
  for (const entry of remainders) {
    if (remaining === BigInt(0)) break;
    allocations.set(entry.id, (allocations.get(entry.id) ?? BigInt(0)) + BigInt(1));
    remaining -= BigInt(1);
  }
  return remaining === BigInt(0) ? allocations : undefined;
}

export function allocateC4BatchEligibleRequests(workload: WorkloadLine, segments: readonly C4RouteSegment[]): C4BatchAllocationResult {
  const parsedInput = parsePublicInput(C4BatchAllocationInputSchema, { workload, segments });
  if (!parsedInput) return { status: "disabled", error: error("c4_allocation_input_invalid", "Batch allocation input is malformed or could not be safely inspected.") };
  workload = parsedInput.workload;
  segments = parsedInput.segments;
  if (!validateWorkloadPercent(workload, workload.batchEligibleSharePercent)) return { status: "disabled", error: error("c4_allocation_input_invalid", "Batch percentage and workload request volume must be safe integers in their valid ranges.", workload.id) };
  const segmentError = validateSegmentsForWorkload(workload, segments);
  if (segmentError) return { status: "disabled", error: segmentError };
  const volume = BigInt(workload.monthlyRequestVolume);
  const eligibleRequestCount = volume * BigInt(workload.batchEligibleSharePercent) / BigInt(100);
  const allocation = allocateHamilton(eligibleRequestCount, segments.map((segment) => ({ id: segment.segmentId, weight: segment.requestCount })));
  if (!allocation) return { status: "disabled", error: error("c4_allocation_input_invalid", "Batch eligible requests cannot be apportioned to the route segments.", workload.id) };
  const segmentAllocations = segments.slice().sort((a, b) => compareSegmentIds(a.segmentId, b.segmentId)).map((segment) => ({ workloadId: workload.id, segmentId: segment.segmentId, requestCount: segment.requestCount, eligibleRequestCount: allocation.get(segment.segmentId) ?? BigInt(0) }));
  if (segmentAllocations.reduce((sum, entry) => sum + entry.eligibleRequestCount, BigInt(0)) !== eligibleRequestCount || segmentAllocations.some((entry) => entry.eligibleRequestCount > entry.requestCount)) {
    return { status: "disabled", error: error("c4_route_reconciliation_failed", "Batch allocation failed exact segment reconciliation.", workload.id) };
  }
  return { status: "allocated", allocation: { eligibleRequestCount, segmentAllocations } };
}

export function allocateC4RepeatedPrefixAllowance(workload: WorkloadLine, segments: readonly C4RouteSegment[]): C4RepeatedPrefixAllowanceResult {
  const parsedInput = parsePublicInput(C4RepeatedPrefixAllocationInputSchema, { workload, segments });
  if (!parsedInput) return { status: "disabled", error: error("c4_allocation_input_invalid", "Prefix allocation input is malformed or could not be safely inspected.") };
  workload = parsedInput.workload;
  segments = parsedInput.segments;
  if (!validateWorkloadPercent(workload, workload.repeatedInputPrefixSharePercent) || !Number.isSafeInteger(workload.averageInputTokensPerRequest) || workload.averageInputTokensPerRequest < 0) {
    return { status: "disabled", error: error("c4_allocation_input_invalid", "Repeated-prefix percentage, request volume, and average input tokens must be safe nonnegative integers.", workload.id) };
  }
  const segmentError = validateSegmentsForWorkload(workload, segments);
  if (segmentError) return { status: "disabled", error: segmentError };
  const totalInputTokenCapacity = BigInt(workload.monthlyRequestVolume) * BigInt(workload.averageInputTokensPerRequest);
  const repeatedPrefixTokenAllowance = totalInputTokenCapacity * BigInt(workload.repeatedInputPrefixSharePercent) / BigInt(100);
  const segmentCaps = allocateHamilton(repeatedPrefixTokenAllowance, segments.map((segment) => ({ id: segment.segmentId, weight: segment.requestCount * BigInt(workload.averageInputTokensPerRequest) })));
  if (!segmentCaps) return { status: "disabled", error: error("c4_allocation_input_invalid", "Repeated-prefix token allowance cannot be apportioned to route segments.", workload.id) };
  const segmentAllowances = segments.slice().sort((a, b) => compareSegmentIds(a.segmentId, b.segmentId)).map((segment) => ({ workloadId: workload.id, segmentId: segment.segmentId, inputTokenCapacity: segment.requestCount * BigInt(workload.averageInputTokensPerRequest), repeatedPrefixTokenCap: segmentCaps.get(segment.segmentId) ?? BigInt(0) }));
  if (segmentAllowances.reduce((sum, item) => sum + item.repeatedPrefixTokenCap, BigInt(0)) !== repeatedPrefixTokenAllowance || segmentAllowances.some((item) => item.repeatedPrefixTokenCap > item.inputTokenCapacity)) {
    return { status: "disabled", error: error("c4_route_reconciliation_failed", "Repeated-prefix segment caps do not reconcile to the workload allowance.", workload.id) };
  }
  return { status: "allocated", allowance: { totalInputTokenCapacity, repeatedPrefixTokenAllowance, segmentAllowances } };
}

function parseTokenCount(value: string): bigint | undefined {
  if (!/^(0|[1-9]\d*)$/.test(value)) return undefined;
  try { return BigInt(value); } catch { return undefined; }
}

function hasCanonicalPrefixAllowance(workload: WorkloadLine, segments: readonly C4RouteSegment[], allowance: C4RepeatedPrefixAllowance): boolean {
  const expected = allocateC4RepeatedPrefixAllowance(workload, segments);
  if (expected.status !== "allocated" || allowance.totalInputTokenCapacity !== expected.allowance.totalInputTokenCapacity || allowance.repeatedPrefixTokenAllowance !== expected.allowance.repeatedPrefixTokenAllowance || allowance.segmentAllowances.length !== expected.allowance.segmentAllowances.length) return false;
  const receivedBySegment = new Map(allowance.segmentAllowances.map((entry) => [entry.segmentId, entry]));
  if (receivedBySegment.size !== expected.allowance.segmentAllowances.length) return false;
  return expected.allowance.segmentAllowances.every((entry) => {
    const received = receivedBySegment.get(entry.segmentId);
    return received?.workloadId === workload.id && received.inputTokenCapacity === entry.inputTokenCapacity && received.repeatedPrefixTokenCap === entry.repeatedPrefixTokenCap;
  });
}

export function validateC4CacheForecast(input: {
  workload: WorkloadLine;
  segments: readonly C4RouteSegment[];
  prefixAllowance: C4RepeatedPrefixAllowance;
  forecast?: C4CacheForecastProfile;
}): C4CacheForecastValidationResult {
  const parsedInput = parsePublicInput(C4CacheForecastValidationInputSchema, input);
  if (!parsedInput) return { status: "disabled", error: error("c4_allocation_input_invalid", "Cache forecast input is malformed or could not be safely inspected.") };
  const { workload, segments, forecast } = parsedInput;
  if (!Number.isSafeInteger(workload.monthlyRequestVolume) || workload.monthlyRequestVolume < 0 || !Number.isSafeInteger(workload.averageInputTokensPerRequest) || workload.averageInputTokensPerRequest < 0 || !Number.isSafeInteger(workload.repeatedInputPrefixSharePercent) || workload.repeatedInputPrefixSharePercent < 0 || workload.repeatedInputPrefixSharePercent > 100) return { status: "disabled", error: error("c4_allocation_input_invalid", "Cache forecast workload volume, input tokens, and repeated-prefix percentage must be safe nonnegative integers.", workload.id) };
  if (!forecast) return { status: "disabled", error: error("c4_cache_forecast_missing", "Cache optimization requires explicit hit, creation, and refresh assumptions, including explicit zeros.", workload.id) };
  const parsed = C4CacheForecastProfileSchema.safeParse(forecast);
  if (!parsed.success || parsed.data.workloadId !== workload.id) return { status: "disabled", error: error("c4_allocation_input_invalid", "Cache forecast does not match a valid workload profile.", workload.id) };
  const allowanceSegments = input.prefixAllowance.segmentAllowances;
  if (!hasCanonicalPrefixAllowance(workload, segments, input.prefixAllowance)) {
    return { status: "disabled", error: error("c4_allocation_input_invalid", "Repeated-prefix allowance does not reconcile to this workload and route.", workload.id) };
  }
  const segmentSetError = validateSegmentsForWorkload(workload, segments);
  if (segmentSetError) return { status: "disabled", error: segmentSetError };
  const expected = new Map(segments.map((segment) => [segment.segmentId, segment]));
  if (parsed.data.segments.length !== expected.size || parsed.data.segments.some((segment) => !expected.has(segment.segmentId))) return { status: "disabled", error: error("c4_route_segment_mismatch", "Cache forecasts must identify every canonical workload route segment exactly once.", workload.id) };
  const caps = new Map(allowanceSegments.map((entry) => [entry.segmentId, entry]));
  const normalized: { segmentId: C4RouteSegmentId; classes: C4CacheClassAssumption[] }[] = [];
  for (const forecastSegment of parsed.data.segments) {
    const segment = expected.get(forecastSegment.segmentId)!;
    const cap = caps.get(forecastSegment.segmentId);
    if (!cap) return { status: "disabled", error: error("c4_allocation_input_invalid", "Missing repeated-prefix segment cap.", workload.id, forecastSegment.segmentId) };
    const requestTotal = forecastSegment.classes.reduce((sum, item) => sum + BigInt(item.requestCount), BigInt(0));
    let tokenTotal = BigInt(0);
    for (const cacheClass of forecastSegment.classes) {
      const tokens = parseTokenCount(cacheClass.prefixTokenCount);
      if (tokens === undefined || BigInt(cacheClass.requestCount) > segment.requestCount || (cacheClass.requestCount === 0 && tokens > BigInt(0)) || tokens > BigInt(cacheClass.requestCount) * BigInt(workload.averageInputTokensPerRequest)) {
        return { status: "disabled", error: error("c4_cache_capacity_exceeded", "Cache class request or prefix-token volume exceeds its route/input-token capacity.", workload.id, segment.segmentId) };
      }
      tokenTotal += tokens;
    }
    if (requestTotal > segment.requestCount) return { status: "disabled", error: error("c4_cache_capacity_exceeded", "Mutually exclusive cache classes exceed the route segment request volume.", workload.id, segment.segmentId) };
    if (tokenTotal > cap.repeatedPrefixTokenCap) return { status: "disabled", error: error("c4_cache_token_allowance_exceeded", "Cache class prefix tokens exceed the segment repeated-prefix allowance.", workload.id, segment.segmentId) };
    normalized.push({ segmentId: segment.segmentId, classes: forecastSegment.classes.slice().sort((a, b) => CACHE_CLASS_ORDER.indexOf(a.class) - CACHE_CLASS_ORDER.indexOf(b.class)) });
  }
  normalized.sort((a, b) => compareSegmentIds(a.segmentId, b.segmentId));
  return { status: "valid", workloadId: workload.id, segments: normalized };
}

function validateC4JointBatchCacheCrossTab(input: {
  workload: WorkloadLine;
  segment: C4RouteSegment;
  segments: readonly C4RouteSegment[];
  batchEligibleRequestCount: bigint;
  prefixAllowance: C4RepeatedPrefixAllowance;
  cacheSegment: C4CacheSegmentForecast;
  crossTab?: C4JointBatchCacheCrossTab;
}): C4JointCrossTabValidationResult {
  const parsedInput = parsePublicInput(C4JointBatchCacheCrossTabValidationInputSchema, input);
  if (!parsedInput) return { status: "disabled", error: error("c4_allocation_input_invalid", "Joint cross-tab input is malformed or could not be safely inspected.") };
  input = parsedInput as typeof input;
  const { workload, segment, cacheSegment, crossTab } = input;
  if (!Number.isSafeInteger(workload.averageInputTokensPerRequest) || workload.averageInputTokensPerRequest < 0 || !Number.isSafeInteger(workload.monthlyRequestVolume) || workload.monthlyRequestVolume < 0 || !Number.isSafeInteger(workload.batchEligibleSharePercent) || workload.batchEligibleSharePercent < 0 || workload.batchEligibleSharePercent > 100) return { status: "disabled", error: error("c4_allocation_input_invalid", "Joint allocation workload values are invalid.", workload.id, segment.segmentId) };
  if (!crossTab) return { status: "disabled", error: error("c4_joint_cross_tab_missing", "Combined batch/cache plans require an explicit full joint request cross-tab.", workload.id, segment.segmentId) };
  const parsed = C4JointBatchCacheCrossTabSchema.safeParse(crossTab);
  const cacheParsed = C4CacheSegmentForecastSchema.safeParse(cacheSegment);
  if (!parsed.success || parsed.data.workloadId !== workload.id || parsed.data.segmentId !== segment.segmentId || !cacheParsed.success || cacheParsed.data.segmentId !== segment.segmentId) return { status: "disabled", error: error("c4_allocation_input_invalid", "Joint cross-tab or cache forecast identity/schema is invalid.", workload.id, segment.segmentId) };
  if (segment.workloadId !== workload.id || !input.segments.some((entry) => entry.segmentId === segment.segmentId && entry.workloadId === workload.id && entry.requestCount === segment.requestCount) || !hasCanonicalPrefixAllowance(workload, input.segments, input.prefixAllowance) || input.batchEligibleRequestCount < BigInt(0) || input.batchEligibleRequestCount > segment.requestCount) return { status: "disabled", error: error("c4_allocation_input_invalid", "Prefix allowance or batch count does not match the canonical route allocation.", workload.id, segment.segmentId) };
  const segmentAllowance = input.prefixAllowance.segmentAllowances.find((entry) => entry.workloadId === workload.id && entry.segmentId === segment.segmentId);
  if (!segmentAllowance) return { status: "disabled", error: error("c4_allocation_input_invalid", "Missing canonical prefix allowance for route segment.", workload.id, segment.segmentId) };
  const normalizedTab = parsed.data;
  const normalizedCacheSegment = cacheParsed.data as C4CacheSegmentForecast;
  const expectedClasses = new Map<C4JointCacheClass, { requests: bigint; tokens: bigint }>();
  for (const cacheClass of normalizedCacheSegment.classes) expectedClasses.set(cacheClass.class, { requests: BigInt(cacheClass.requestCount), tokens: BigInt(cacheClass.prefixTokenCount) });
  const cachedRequestCount = normalizedCacheSegment.classes.reduce((sum, item) => sum + BigInt(item.requestCount), BigInt(0));
  const cachedTokenCount = normalizedCacheSegment.classes.reduce((sum, item) => sum + BigInt(item.prefixTokenCount), BigInt(0));
  if (cachedRequestCount > segment.requestCount || cachedTokenCount > segmentAllowance.repeatedPrefixTokenCap || normalizedCacheSegment.classes.some((item) => BigInt(item.prefixTokenCount) > BigInt(item.requestCount) * BigInt(workload.averageInputTokensPerRequest))) return { status: "disabled", error: error("c4_cache_capacity_exceeded", "Cache class forecast exceeds the route segment capacity or prefix allowance.", workload.id, segment.segmentId) };
  expectedClasses.set("ordinary", { requests: segment.requestCount - cachedRequestCount, tokens: BigInt(0) });
  let requestTotal = BigInt(0);
  let eligibleTotal = BigInt(0);
  let prefixTotal = BigInt(0);
  for (const cacheClass of ["ordinary", "hit", "creation", "refresh"] as const) {
    const classCells = normalizedTab.cells.filter((cell) => cell.class === cacheClass);
    const classRequests = classCells.reduce((sum, cell) => sum + BigInt(cell.requestCount), BigInt(0));
    const classTokens = classCells.reduce((sum, cell) => sum + BigInt(cell.prefixTokenCount), BigInt(0));
    const expectedClass = expectedClasses.get(cacheClass);
    if (!expectedClass || classRequests !== expectedClass.requests || classTokens !== expectedClass.tokens) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Joint cache-class cells do not reconcile to the explicit cache forecast.", workload.id, segment.segmentId) };
  }
  for (const cell of normalizedTab.cells) {
    const requests = BigInt(cell.requestCount);
    const tokens = BigInt(cell.prefixTokenCount);
    if (cell.class === "ordinary" && tokens !== BigInt(0)) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Ordinary joint cells cannot claim repeated-prefix tokens.", workload.id, segment.segmentId) };
    if (tokens > requests * BigInt(workload.averageInputTokensPerRequest) || (requests === BigInt(0) && tokens > BigInt(0))) return { status: "disabled", error: error("c4_cache_capacity_exceeded", "Joint cell prefix tokens exceed its request/input capacity.", workload.id, segment.segmentId) };
    requestTotal += requests;
    prefixTotal += tokens;
    if (cell.batchEligible) eligibleTotal += requests;
  }
  if (requestTotal !== segment.requestCount || eligibleTotal !== input.batchEligibleRequestCount) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Joint request cells do not reconcile to route and batch-eligible request counts.", workload.id, segment.segmentId) };
  if (prefixTotal > segmentAllowance.repeatedPrefixTokenCap) return { status: "disabled", error: error("c4_cache_token_allowance_exceeded", "Joint prefix tokens exceed the segment repeated-prefix allowance.", workload.id, segment.segmentId) };
  return { status: "valid", workloadId: workload.id, segmentId: segment.segmentId, cells: normalizedTab.cells.slice().sort((a, b) => a.class === b.class ? Number(a.batchEligible) - Number(b.batchEligible) : ["ordinary", "hit", "creation", "refresh"].indexOf(a.class) - ["ordinary", "hit", "creation", "refresh"].indexOf(b.class)) };
}

/** Requires one complete joint cross-tab for every C3 route segment before any combined plan can proceed. */
export function validateC4JointBatchCacheCrossTabs(input: {
  workload: WorkloadLine;
  segments: readonly C4RouteSegment[];
  batchAllocation: C4BatchAllocation;
  prefixAllowance: C4RepeatedPrefixAllowance;
  cacheForecast: C4CacheForecastValidationResult;
  crossTabs?: readonly C4JointBatchCacheCrossTab[];
}): C4JointCrossTabSetValidationResult {
  const parsedInput = parsePublicInput(C4JointBatchCacheCrossTabsValidationInputSchema, input);
  if (!parsedInput) return { status: "disabled", error: error("c4_allocation_input_invalid", "Combined allocation input is malformed or could not be safely inspected.") };
  input = parsedInput as typeof input;
  const { workload, segments, batchAllocation, prefixAllowance, cacheForecast, crossTabs } = input;
  if (!crossTabs) return { status: "disabled", error: error("c4_joint_cross_tab_missing", "Combined batch/cache plans require a joint table for every route segment.", workload.id) };
  if (!Number.isSafeInteger(workload.monthlyRequestVolume) || workload.monthlyRequestVolume < 0 || !Number.isSafeInteger(workload.averageInputTokensPerRequest) || workload.averageInputTokensPerRequest < 0 || !Number.isSafeInteger(workload.batchEligibleSharePercent) || workload.batchEligibleSharePercent < 0 || workload.batchEligibleSharePercent > 100) return { status: "disabled", error: error("c4_allocation_input_invalid", "Joint allocation workload values are invalid.", workload.id) };
  if (cacheForecast.status !== "valid" || cacheForecast.workloadId !== workload.id) return { status: "disabled", error: error("c4_allocation_input_invalid", "Combined allocation requires a valid cache forecast for this workload.", workload.id) };
  const segmentError = validateSegmentsForWorkload(workload, segments);
  if (segmentError) return { status: "disabled", error: segmentError };
  const canonicalBatch = allocateC4BatchEligibleRequests(workload, segments);
  if (canonicalBatch.status !== "allocated") return { status: "disabled", error: canonicalBatch.error };
  const canonicalBatchBySegment = new Map(canonicalBatch.allocation.segmentAllocations.map((entry) => [entry.segmentId, entry]));
  const suppliedBatchBySegment = new Map(batchAllocation.segmentAllocations.map((entry) => [entry.segmentId, entry]));
  if (canonicalBatch.allocation.eligibleRequestCount !== batchAllocation.eligibleRequestCount || suppliedBatchBySegment.size !== canonicalBatchBySegment.size || [...canonicalBatchBySegment].some(([segmentId, expected]) => {
    const supplied = suppliedBatchBySegment.get(segmentId);
    return !supplied || supplied.workloadId !== workload.id || supplied.requestCount !== expected.requestCount || supplied.eligibleRequestCount !== expected.eligibleRequestCount;
  })) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Per-segment batch counts must exactly match the canonical Hamilton allocation.", workload.id) };
  if (batchAllocation.segmentAllocations.length !== segments.length || batchAllocation.segmentAllocations.reduce((sum, allocation) => sum + allocation.eligibleRequestCount, BigInt(0)) !== batchAllocation.eligibleRequestCount) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Batch allocations do not reconcile across the workload route.", workload.id) };
  if (crossTabs.length !== segments.length) return { status: "disabled", error: error("c4_joint_cross_tab_missing", "Combined batch/cache plans require exactly one joint table for every route segment.", workload.id) };
  const tabsBySegment = new Map(crossTabs.map((tab) => [tab.segmentId, tab]));
  const batchesBySegment = new Map(batchAllocation.segmentAllocations.map((entry) => [entry.segmentId, entry]));
  const allowancesBySegment = new Map(prefixAllowance.segmentAllowances.map((entry) => [entry.segmentId, entry]));
  const cacheBySegment = new Map(cacheForecast.segments.map((entry) => [entry.segmentId, entry]));
  if (tabsBySegment.size !== segments.length || batchesBySegment.size !== segments.length || allowancesBySegment.size !== segments.length || cacheBySegment.size !== segments.length || prefixAllowance.totalInputTokenCapacity !== BigInt(workload.monthlyRequestVolume) * BigInt(workload.averageInputTokensPerRequest) || prefixAllowance.repeatedPrefixTokenAllowance !== prefixAllowance.segmentAllowances.reduce((sum, entry) => sum + entry.repeatedPrefixTokenCap, BigInt(0))) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Batch, cache, and prefix allocations must each cover the canonical route exactly once and reconcile.", workload.id) };
  const validated: { segmentId: C4RouteSegmentId; cells: readonly C4JointBatchCacheCell[] }[] = [];
  for (const segment of segments.slice().sort((left, right) => compareSegmentIds(left.segmentId, right.segmentId))) {
    const batch = batchesBySegment.get(segment.segmentId);
    const allowance = allowancesBySegment.get(segment.segmentId);
    const cache = cacheBySegment.get(segment.segmentId);
    const crossTab = tabsBySegment.get(segment.segmentId);
    if (!batch || batch.workloadId !== workload.id || batch.requestCount !== segment.requestCount || !allowance || allowance.workloadId !== workload.id || !cache || !crossTab) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "A route segment is missing a matching batch, cache, allowance, or joint allocation record.", workload.id, segment.segmentId) };
    const result = validateC4JointBatchCacheCrossTab({ workload, segment, segments, batchEligibleRequestCount: batch.eligibleRequestCount, prefixAllowance, cacheSegment: cache, crossTab });
    if (result.status !== "valid") return result;
    validated.push({ segmentId: segment.segmentId, cells: result.cells });
  }
  if (batchAllocation.eligibleRequestCount !== BigInt(workload.monthlyRequestVolume) * BigInt(workload.batchEligibleSharePercent) / BigInt(100)) return { status: "disabled", error: error("c4_joint_reconciliation_failed", "Batch-eligible total does not match the workload percentage floor.", workload.id) };
  return { status: "valid", workloadId: workload.id, segments: validated };
}
