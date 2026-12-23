import type { WorkloadLine } from "@/lib/domain/types";
import { roundUsdToCents } from "@/lib/cost-engine/decimal";
import type { ExactDecimalPrice } from "@/lib/cost-engine/types";
import {
  allocateC4BatchEligibleRequests,
  allocateC4RepeatedPrefixAllowance,
  constructC4RouteSegments,
  validateC4CacheForecast,
  validateC4JointBatchCacheCrossTabs,
} from "@/lib/cost-engine/c4/allocation";
import { resolveC4RoutePricing } from "@/lib/cost-engine/c4/pricing-resolution";
import { C4CalculationInputSchema } from "@/lib/cost-engine/c4/schemas";
import type {
  C4AlternativeCostResult,
  C4AlternativeType,
  C4CacheClass,
  C4CacheClassAssumption,
  C4CalculatedSegmentCost,
  C4ChargeClass,
  C4CostAllocation,
  C4DisabledSegmentCost,
  C4PhaseBCalculationResult,
  C4SegmentAlternativeCost,
  C4SegmentPricingResolution,
  C4Warning,
  C4WorkloadAlternativeCost,
  C4CalculationInput,
  C4ChargeResolution,
  C4JointCacheClass,
} from "@/lib/cost-engine/c4/types";

const ZERO = BigInt(0);

interface WorkloadContext {
  workload: WorkloadLine;
  routes: readonly import("@/lib/cost-engine/c4/types").C4RouteSegment[];
  pricing: ReadonlyMap<string, C4SegmentPricingResolution>;
  batch: ReturnType<typeof allocateC4BatchEligibleRequests>;
  cache: ReturnType<typeof validateC4CacheForecast>;
  joint: ReturnType<typeof validateC4JointBatchCacheCrossTabs>;
  c1CostCents: bigint;
  c3CostCents: bigint;
}

function segmentKey(workloadId: string, segmentId: string): string {
  return `${workloadId}\u0000${segmentId}`;
}

function validRate(rate: ExactDecimalPrice | undefined): rate is ExactDecimalPrice {
  return rate !== undefined && typeof rate.numerator === "bigint" && rate.numerator >= ZERO &&
    typeof rate.denominator === "bigint" && rate.denominator > ZERO &&
    Number.isSafeInteger(rate.decimalPlaces) && rate.decimalPlaces >= 0 && rate.decimalPlaces <= 4 &&
    rate.denominator === BigInt(10) ** BigInt(rate.decimalPlaces);
}

function addRates(left: ExactDecimalPrice, right: ExactDecimalPrice): ExactDecimalPrice {
  const places = Math.max(left.decimalPlaces, right.decimalPlaces);
  const denominator = BigInt(10) ** BigInt(places);
  const leftScale = denominator / left.denominator;
  const rightScale = denominator / right.denominator;
  return {
    numerator: left.numerator * leftScale + right.numerator * rightScale,
    denominator,
    decimalPlaces: places,
  };
}

function uniqueIds(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function warning(code: C4Warning["code"], message: string, providerId?: C4Warning["providerId"], modelId?: string, workloadId?: string): C4Warning {
  return { code, message, ...(providerId ? { providerId } : {}), ...(modelId ? { modelId } : {}), ...(workloadId ? { workloadId } : {}) };
}

function disabledSegment(route: WorkloadContext["routes"][number], reason: string, warnings: readonly C4Warning[], pricing?: C4SegmentPricingResolution): C4SegmentAlternativeCost {
  return {
    workloadId: route.workloadId,
    segmentId: route.segmentId,
    providerId: route.providerId,
    modelId: route.modelId,
    ...(pricing ? { pricingVariantIdentity: pricing.pricingVariantIdentity } : {}),
    requestCount: route.requestCount,
    status: "disabled",
    reason,
    c3CostCents: route.c3CostCents,
    warnings,
  };
}

function skippedSegment(route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution): C4CalculatedSegmentCost {
  return {
    workloadId: route.workloadId,
    segmentId: route.segmentId,
    providerId: route.providerId,
    modelId: route.modelId,
    pricingVariantIdentity: pricing.pricingVariantIdentity,
    requestCount: ZERO,
    status: "skipped",
    reason: "zero_volume",
    batchEligibleRequestCount: ZERO,
    standardRequestCount: ZERO,
    allocations: [],
    inputCostCents: ZERO,
    outputCostCents: ZERO,
    storageCostCents: ZERO,
    reconciliationAdjustmentCents: ZERO,
    totalCostCents: ZERO,
    c3CostCents: route.c3CostCents,
    standardEvidence: pricing.standardEvidence,
    evidenceIds: [],
    warnings: [],
  };
}

function standardRates(pricing: C4SegmentPricingResolution): { input: ExactDecimalPrice; output: ExactDecimalPrice } | undefined {
  if (!validRate(pricing.ordinaryInput) || !validRate(pricing.output)) return undefined;
  return { input: pricing.ordinaryInput, output: pricing.output };
}

function standardSegmentCost(route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution, workload: WorkloadLine): bigint | undefined {
  const rates = standardRates(pricing);
  if (!rates) return undefined;
  const requests = route.requestCount;
  return roundUsdToCents(requests * BigInt(workload.averageInputTokensPerRequest), rates.input) +
    roundUsdToCents(requests * BigInt(workload.averageOutputTokensPerRequest), rates.output);
}

function baseRows(route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution, workload: WorkloadLine, rows: C4CostAllocation[], eligibleRequests: bigint, storageWarning = false): C4CalculatedSegmentCost | C4DisabledSegmentCost {
  const rates = standardRates(pricing);
  if (!rates) return disabledSegment(route, "Exact C1 ordinary input/output pricing is missing or malformed.", [warning("c4_evidence_invalid", "C1 ordinary input/output pricing is unavailable or unsupported.", route.providerId, route.modelId, workload.id)], pricing);
  const standardCost = standardSegmentCost(route, pricing, workload);
  if (standardCost === undefined || standardCost !== route.c3CostCents) {
    return disabledSegment(route, "Ordinary C1 segment pricing does not reconcile exactly with the routed C3 cost.", [warning("c4_evidence_invalid", "C1/C3 segment reconciliation failed before C4 alternative pricing.", route.providerId, route.modelId, workload.id)], pricing);
  }
  const inputCostCents = rows.reduce((sum, row) => sum + row.inputCostCents, ZERO);
  const outputCostCents = rows.reduce((sum, row) => sum + row.outputCostCents, ZERO);
  const storageCostCents = ZERO;
  const totalCostCents = inputCostCents + outputCostCents + storageCostCents;
  const evidenceIds = uniqueIds(rows.flatMap((row) => [...row.evidenceIds]));
  return {
    workloadId: route.workloadId,
    segmentId: route.segmentId,
    providerId: route.providerId,
    modelId: route.modelId,
    pricingVariantIdentity: pricing.pricingVariantIdentity,
    requestCount: route.requestCount,
    status: "calculated",
    batchEligibleRequestCount: eligibleRequests,
    standardRequestCount: route.requestCount - eligibleRequests,
    allocations: rows,
    inputCostCents,
    outputCostCents,
    storageCostCents,
    reconciliationAdjustmentCents: ZERO,
    totalCostCents,
    c3CostCents: route.c3CostCents,
    standardEvidence: pricing.standardEvidence,
    evidenceIds,
    warnings: storageWarning ? [warning("c4_charge_semantics_missing", "Storage cost is omitted because C4.1 has no token-hour or retention-duration usage assumption.", route.providerId, route.modelId, workload.id)] : [],
  };
}

function row(input: Omit<C4CostAllocation, "inputCostCents" | "outputCostCents">): C4CostAllocation {
  if ((input.inputTokenCount > ZERO && !validRate(input.inputRate)) || (input.outputTokenCount > ZERO && !validRate(input.outputRate))) throw new Error("Validated C4 charge has an invalid exact rate.");
  return {
    ...input,
    inputCostCents: input.inputTokenCount > ZERO ? roundUsdToCents(input.inputTokenCount, input.inputRate!) : ZERO,
    outputCostCents: input.outputTokenCount > ZERO ? roundUsdToCents(input.outputTokenCount, input.outputRate!) : ZERO,
  };
}

function enabledRate(charge: C4ChargeResolution): ExactDecimalPrice | undefined {
  if (charge.status !== "enabled" || charge.charge.semantics.basis !== "absolute_rate") return undefined;
  return validRate(charge.charge.semantics.rate) ? charge.charge.semantics.rate : undefined;
}

function batchSegmentCost(context: WorkloadContext, route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution): C4SegmentAlternativeCost {
  if (route.requestCount === ZERO) return skippedSegment(route, pricing);
  const allocation = context.batch.status === "allocated" ? context.batch.allocation.segmentAllocations.find((item) => item.segmentId === route.segmentId) : undefined;
  if (!allocation) return disabledSegment(route, "Canonical batch allocation is unavailable.", [warning("c4_evidence_invalid", "Canonical Hamilton batch allocation failed.", route.providerId, route.modelId, route.workloadId)], pricing);
  const rates = standardRates(pricing);
  if (!rates) return disabledSegment(route, "Exact C1 ordinary input/output pricing is missing or malformed.", [warning("c4_evidence_invalid", "C1 ordinary input/output pricing is unavailable or unsupported.", route.providerId, route.modelId, route.workloadId)], pricing);
  const batchInput = enabledRate(pricing.batch);
  const batchOutput = enabledRate(pricing.batchOutput);
  if (allocation.eligibleRequestCount > ZERO && (!batchInput || !batchOutput)) {
    const failure = pricing.batch.status === "disabled" ? pricing.batch : pricing.batchOutput;
    return disabledSegment(route, failure.status === "disabled" ? failure.message : "Batch rates are malformed.", [warning(failure.status === "disabled" ? failure.reason : "c4_evidence_invalid", failure.status === "disabled" ? failure.message : "Batch rates are malformed.", route.providerId, route.modelId, route.workloadId)], pricing);
  }
  const standardRequests = route.requestCount - allocation.eligibleRequestCount;
  const inPerRequest = BigInt(context.workload.averageInputTokensPerRequest);
  const outPerRequest = BigInt(context.workload.averageOutputTokensPerRequest);
  const rows: C4CostAllocation[] = [];
  if (standardRequests > ZERO) rows.push(row({ chargeClass: "ordinary", batchEligible: false, requestCount: standardRequests, inputTokenCount: standardRequests * inPerRequest, outputTokenCount: ZERO, inputRate: rates.input, evidenceIds: [] }));
  if (allocation.eligibleRequestCount > ZERO) rows.push(row({ chargeClass: "ordinary", batchEligible: true, requestCount: allocation.eligibleRequestCount, inputTokenCount: allocation.eligibleRequestCount * inPerRequest, outputTokenCount: ZERO, inputRate: batchInput, evidenceIds: pricing.batch.status === "enabled" ? pricing.batch.charge.evidenceIds : [] }));
  if (standardRequests > ZERO) rows.push(row({ chargeClass: "output", batchEligible: false, requestCount: standardRequests, inputTokenCount: ZERO, outputTokenCount: standardRequests * outPerRequest, outputRate: rates.output, evidenceIds: [] }));
  if (allocation.eligibleRequestCount > ZERO) rows.push(row({ chargeClass: "output", batchEligible: true, requestCount: allocation.eligibleRequestCount, inputTokenCount: ZERO, outputTokenCount: allocation.eligibleRequestCount * outPerRequest, outputRate: batchOutput, evidenceIds: pricing.batchOutput.status === "enabled" ? pricing.batchOutput.charge.evidenceIds : [] }));
  const result = baseRows(route, pricing, context.workload, rows, allocation.eligibleRequestCount);
  if (result.status === "calculated" && (rows.filter((item) => item.chargeClass === "ordinary").reduce((sum, item) => sum + item.requestCount, ZERO) !== route.requestCount || rows.filter((item) => item.chargeClass === "output").reduce((sum, item) => sum + item.outputTokenCount, ZERO) !== route.requestCount * outPerRequest)) {
    return disabledSegment(route, "Batch request or output-token allocations do not reconcile.", [warning("c4_evidence_invalid", "Batch segment class reconciliation failed.", route.providerId, route.modelId, route.workloadId)], pricing);
  }
  return result;
}

function cacheClassCharge(pricing: C4SegmentPricingResolution, cacheClass: C4CacheClass): C4ChargeResolution {
  return cacheClass === "hit" ? pricing.cacheRead : cacheClass === "creation" ? pricing.cacheCreation : pricing.cacheRefresh;
}

function effectiveInputRate(pricing: C4SegmentPricingResolution, chargeClass: C4CacheClass, visiting = new Set<C4CacheClass>()): ExactDecimalPrice | undefined {
  const charge = cacheClassCharge(pricing, chargeClass);
  const ordinary = standardRates(pricing)?.input;
  if (!ordinary || charge.status !== "enabled") return undefined;
  const semantics = charge.charge.semantics;
  if (semantics.basis !== "same_as") {
    if (semantics.basis === "absolute_rate") return validRate(semantics.rate) ? semantics.rate : undefined;
    return validRate(semantics.rate) ? addRates(ordinary, semantics.rate) : undefined;
  }
  if (visiting.has(chargeClass) || semantics.sameAs === "output") return undefined;
  if (semantics.sameAs === "ordinary_input") return ordinary;
  const referenced: C4CacheClass = semantics.sameAs === "cache_read" ? "hit" : semantics.sameAs === "cache_creation" ? "creation" : "refresh";
  return effectiveInputRate(pricing, referenced, new Set([...visiting, chargeClass]));
}

function durationMatches(charge: C4ChargeResolution, assumption: C4CacheClassAssumption): boolean {
  if (assumption.class === "hit") return assumption.writeDuration === undefined;
  if (charge.status !== "enabled") return false;
  const required = charge.charge.semantics.duration;
  return required === undefined ? assumption.writeDuration === undefined : assumption.writeDuration === required;
}

function cacheSegmentCost(context: WorkloadContext, route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution): C4SegmentAlternativeCost {
  if (route.requestCount === ZERO) return skippedSegment(route, pricing);
  if (context.cache.status !== "valid") return disabledSegment(route, context.cache.error.message, [warning("c4_evidence_invalid", context.cache.error.message, route.providerId, route.modelId, route.workloadId)]);
  const forecastSegment = context.cache.segments.find((entry) => entry.segmentId === route.segmentId);
  if (!forecastSegment) return disabledSegment(route, "Validated cache forecast is missing this route segment.", [warning("c4_evidence_invalid", "Cache forecast route identities do not reconcile.", route.providerId, route.modelId, route.workloadId)]);
  const rates = standardRates(pricing);
  if (!rates) return disabledSegment(route, "Exact C1 ordinary input/output pricing is missing or malformed.", [warning("c4_evidence_invalid", "C1 ordinary input/output pricing is unavailable or unsupported.", route.providerId, route.modelId, route.workloadId)]);
  const requestTotal = forecastSegment.classes.reduce((sum, item) => sum + BigInt(item.requestCount), ZERO);
  const prefixTotal = forecastSegment.classes.reduce((sum, item) => sum + BigInt(item.prefixTokenCount), ZERO);
  const totalInput = route.requestCount * BigInt(context.workload.averageInputTokensPerRequest);
  if (requestTotal > route.requestCount || prefixTotal > totalInput) return disabledSegment(route, "Validated cache classes exceed segment capacity.", [warning("c4_evidence_invalid", "Cache request/token capacity reconciliation failed.", route.providerId, route.modelId, route.workloadId)]);
  const rows: C4CostAllocation[] = [];
  const ordinaryRequests = route.requestCount - requestTotal;
  if (ordinaryRequests > ZERO || totalInput > prefixTotal) rows.push(row({ chargeClass: "ordinary", batchEligible: false, requestCount: ordinaryRequests, inputTokenCount: totalInput - prefixTotal, outputTokenCount: ZERO, inputRate: rates.input, evidenceIds: [] }));
  for (const assumption of forecastSegment.classes) {
    const charge = cacheClassCharge(pricing, assumption.class);
    if (assumption.requestCount > 0 && charge.status !== "enabled") {
      const message = charge.status === "disabled" ? charge.message : "Cache charge is unavailable.";
      return disabledSegment(route, message, [warning(charge.status === "disabled" ? charge.reason : "c4_charge_semantics_missing", message, route.providerId, route.modelId, route.workloadId)]);
    }
    if (!durationMatches(charge, assumption)) return disabledSegment(route, "Cache write duration/TTL does not match trusted charge evidence.", [warning("c4_charge_duration_unsupported", "The forecast duration does not exactly match the resolved cache charge evidence.", route.providerId, route.modelId, route.workloadId)]);
    const rate = assumption.requestCount > 0 ? effectiveInputRate(pricing, assumption.class) : undefined;
    if (assumption.requestCount > 0 && !rate) return disabledSegment(route, "Cache charge reference is invalid, cyclic, or unsupported.", [warning("c4_charge_semantics_missing", "Cache class does not resolve to an exact permitted input charge.", route.providerId, route.modelId, route.workloadId)]);
    const tokens = BigInt(assumption.prefixTokenCount);
    if (tokens > ZERO) rows.push(row({ chargeClass: assumption.class, batchEligible: false, requestCount: BigInt(assumption.requestCount), inputTokenCount: tokens, outputTokenCount: ZERO, inputRate: rate, evidenceIds: charge.status === "enabled" ? charge.charge.evidenceIds : [] }));
  }
  const outputTokens = route.requestCount * BigInt(context.workload.averageOutputTokensPerRequest);
  if (outputTokens > ZERO) rows.push(row({ chargeClass: "output", batchEligible: false, requestCount: route.requestCount, inputTokenCount: ZERO, outputTokenCount: outputTokens, outputRate: rates.output, evidenceIds: [] }));
  const output = baseRows(route, pricing, context.workload, rows, ZERO, true);
  if (output.status === "calculated" && rows.filter((item) => item.chargeClass !== "output").reduce((sum, item) => sum + item.inputTokenCount, ZERO) !== totalInput) return disabledSegment(route, "Cache input-token classes do not reconcile to the original input volume.", [warning("c4_evidence_invalid", "Cache class token reconciliation failed.", route.providerId, route.modelId, route.workloadId)]);
  return output;
}

function interactionRate(pricing: C4SegmentPricingResolution, chargeClass: C4ChargeClass): { rate?: ExactDecimalPrice; ids: readonly string[]; reason?: string } {
  const interaction = pricing.interactionEvidence;
  if (!interaction) return { ids: [], reason: "Verified combined interaction evidence is unavailable." };
  const applicability = interaction.applicableClasses[chargeClass];
  if (applicability === "not_applicable") return { ids: [], reason: `Verified interaction evidence does not cover ${chargeClass}.` };
  if (applicability === "batch_rate") {
    const charge = chargeClass === "output" ? pricing.batchOutput : pricing.batch;
    const rate = enabledRate(charge);
    return rate ? { rate, ids: charge.status === "enabled" ? charge.charge.evidenceIds : [] } : { ids: [], reason: `Verified batch rate for ${chargeClass} is unavailable.` };
  }
  const rate = interaction.rates[chargeClass];
  return rate?.basis === "absolute_rate" && validRate(rate.rate)
    ? { rate: rate.rate, ids: pricing.batchCache.status === "enabled" ? pricing.batchCache.charge.evidenceIds : [] }
    : { ids: [], reason: `Verified direct interaction rate for ${chargeClass} is unavailable.` };
}

function combinedSegmentCost(context: WorkloadContext, route: WorkloadContext["routes"][number], pricing: C4SegmentPricingResolution): C4SegmentAlternativeCost {
  if (route.requestCount === ZERO) return skippedSegment(route, pricing);
  if (context.cache.status !== "valid") {
    const message = context.cache.error.message;
    return disabledSegment(route, message, [warning("c4_interaction_incomplete", message, route.providerId, route.modelId, route.workloadId)]);
  }
  if (context.joint.status !== "valid") {
    const message = context.joint.error.message;
    return disabledSegment(route, message, [warning("c4_interaction_incomplete", message, route.providerId, route.modelId, route.workloadId)]);
  }
  const cacheSegment = context.cache.segments.find((item) => item.segmentId === route.segmentId);
  const jointSegment = context.joint.segments.find((item) => item.segmentId === route.segmentId);
  if (!cacheSegment || !jointSegment) return disabledSegment(route, "Validated joint/cache allocation is missing this route segment.", [warning("c4_interaction_incomplete", "Combined route segment allocation is incomplete.", route.providerId, route.modelId, route.workloadId)]);
  const rates = standardRates(pricing);
  if (!rates) return disabledSegment(route, "Exact C1 ordinary input/output pricing is missing or malformed.", [warning("c4_evidence_invalid", "C1 ordinary input/output pricing is unavailable or unsupported.", route.providerId, route.modelId, route.workloadId)]);
  const assumptions = new Map<C4JointCacheClass, C4CacheClassAssumption | undefined>([
    ["hit", cacheSegment.classes.find((item) => item.class === "hit")],
    ["creation", cacheSegment.classes.find((item) => item.class === "creation")],
    ["refresh", cacheSegment.classes.find((item) => item.class === "refresh")],
  ]);
  const ordinaryInputRate = (batchEligible: boolean): { rate?: ExactDecimalPrice; ids: readonly string[]; reason?: string } => batchEligible ? interactionRate(pricing, "ordinary_input") : { rate: rates.input, ids: [] };
  const rows: C4CostAllocation[] = [];
  let batchEligibleRequests = ZERO;
  let standardRequests = ZERO;
  let outputBatchTokens = ZERO;
  let outputStandardTokens = ZERO;
  const outputPerRequest = BigInt(context.workload.averageOutputTokensPerRequest);
  const inputPerRequest = BigInt(context.workload.averageInputTokensPerRequest);
  for (const cell of jointSegment.cells) {
    const requests = BigInt(cell.requestCount);
    const prefixTokens = BigInt(cell.prefixTokenCount);
    if (cell.batchEligible) {
      batchEligibleRequests += requests;
      outputBatchTokens += requests * outputPerRequest;
    } else {
      standardRequests += requests;
      outputStandardTokens += requests * outputPerRequest;
    }
    if (requests === ZERO) continue;
    const allInputTokens = requests * inputPerRequest;
    const isOrdinary = cell.class === "ordinary";
    const cacheClass: C4CacheClass | undefined = cell.class === "ordinary" ? undefined : cell.class;
    const residualOrdinaryTokens = isOrdinary ? allInputTokens : allInputTokens - prefixTokens;
    if (residualOrdinaryTokens > ZERO) {
      const ordinary = ordinaryInputRate(cell.batchEligible);
      if (!ordinary.rate) return disabledSegment(route, ordinary.reason ?? "Ordinary input charge is unavailable.", [warning("c4_interaction_incomplete", ordinary.reason ?? "Ordinary input charge is unavailable.", route.providerId, route.modelId, route.workloadId)]);
      rows.push(row({ chargeClass: isOrdinary ? "ordinary" : cacheClass!, batchEligible: cell.batchEligible, requestCount: requests, inputTokenCount: residualOrdinaryTokens, outputTokenCount: ZERO, inputRate: ordinary.rate, evidenceIds: ordinary.ids }));
    }
    if (!cacheClass || prefixTokens === ZERO) continue;
    const assumption = assumptions.get(cacheClass);
    if (!assumption || assumption.requestCount <= 0) return disabledSegment(route, "Joint cache cells have no matching cache forecast class.", [warning("c4_interaction_incomplete", "Joint cache class does not match the explicit cache forecast.", route.providerId, route.modelId, route.workloadId)]);
    const cacheCharge = cacheClassCharge(pricing, cacheClass);
    if (!durationMatches(cacheCharge, assumption)) return disabledSegment(route, "Cache write duration/TTL does not match trusted charge evidence.", [warning("c4_charge_duration_unsupported", "The forecast duration does not exactly match the resolved cache charge evidence.", route.providerId, route.modelId, route.workloadId)]);
    let classRate: ExactDecimalPrice | undefined;
    let classIds: readonly string[] = [];
    if (cell.batchEligible) {
      const direct = interactionRate(pricing, cacheClass === "hit" ? "cache_read" : cacheClass === "creation" ? "cache_creation" : "cache_refresh");
      if (!direct.rate) return disabledSegment(route, direct.reason ?? "Combined cache charge is unavailable.", [warning("c4_interaction_incomplete", direct.reason ?? "Combined cache charge is unavailable.", route.providerId, route.modelId, route.workloadId)]);
      classRate = direct.rate;
      classIds = direct.ids;
    } else {
      classRate = effectiveInputRate(pricing, cacheClass);
      classIds = cacheCharge.status === "enabled" ? cacheCharge.charge.evidenceIds : [];
      if (!classRate) return disabledSegment(route, "Cache charge reference is invalid, cyclic, or unsupported.", [warning("c4_charge_semantics_missing", "Cache class does not resolve to an exact permitted input charge.", route.providerId, route.modelId, route.workloadId)]);
    }
    rows.push(row({ chargeClass: cacheClass, batchEligible: cell.batchEligible, requestCount: requests, inputTokenCount: prefixTokens, outputTokenCount: ZERO, inputRate: classRate, evidenceIds: classIds }));
  }
  if (batchEligibleRequests > ZERO) {
    const output = interactionRate(pricing, "output");
    if (!output.rate) return disabledSegment(route, output.reason ?? "Combined output charge is unavailable.", [warning("c4_interaction_incomplete", output.reason ?? "Combined output charge is unavailable.", route.providerId, route.modelId, route.workloadId)]);
    if (outputBatchTokens > ZERO) rows.push(row({ chargeClass: "output", batchEligible: true, requestCount: batchEligibleRequests, inputTokenCount: ZERO, outputTokenCount: outputBatchTokens, outputRate: output.rate, evidenceIds: output.ids }));
  }
  if (outputStandardTokens > ZERO) rows.push(row({ chargeClass: "output", batchEligible: false, requestCount: standardRequests, inputTokenCount: ZERO, outputTokenCount: outputStandardTokens, outputRate: rates.output, evidenceIds: [] }));
  const result = baseRows(route, pricing, context.workload, rows, batchEligibleRequests, true);
  const inputTotal = rows.reduce((sum, item) => sum + item.inputTokenCount, ZERO);
  if (result.status === "calculated" && (inputTotal !== route.requestCount * inputPerRequest || outputBatchTokens + outputStandardTokens !== route.requestCount * outputPerRequest || batchEligibleRequests + standardRequests !== route.requestCount)) {
    return disabledSegment(route, "Joint class request/token allocations do not reconcile to the route segment.", [warning("c4_interaction_incomplete", "Combined charge classes do not reconcile to C4.1 joint allocation.", route.providerId, route.modelId, route.workloadId)]);
  }
  return result;
}

function calculateWorkload(context: WorkloadContext, alternative: C4AlternativeType): C4WorkloadAlternativeCost {
  const warnings: C4Warning[] = [];
  const segments: C4SegmentAlternativeCost[] = [];
  for (const route of context.routes) {
    const pricing = context.pricing.get(segmentKey(context.workload.id, route.segmentId));
    if (!pricing) {
      segments.push(disabledSegment(route, "Resolved C4 pricing identity is missing.", [warning("c4_pricing_variant_mismatch", "No exact route pricing identity was resolved.", route.providerId, route.modelId, route.workloadId)]));
      continue;
    }
    const result = alternative === "batch_only" ? batchSegmentCost(context, route, pricing) : alternative === "cache_only" ? cacheSegmentCost(context, route, pricing) : combinedSegmentCost(context, route, pricing);
    segments.push(result);
    warnings.push(...result.warnings);
  }
  const calculatedSegments = segments.filter((segment): segment is C4CalculatedSegmentCost => segment.status !== "disabled");
  if (calculatedSegments.length !== segments.length) return { workloadId: context.workload.id, status: "disabled", c1BaselineCostCents: context.c1CostCents, c3RoutedCostCents: context.c3CostCents, segments, warnings };
  const alternativeCostCents = calculatedSegments.reduce((sum, segment) => sum + segment.totalCostCents, ZERO);
  if (segments.reduce((sum, segment) => sum + segment.c3CostCents, ZERO) !== context.c3CostCents) {
    const issue = warning("c4_evidence_invalid", "Segment C3 cost attribution does not reconcile to the workload C3 route cost.", undefined, undefined, context.workload.id);
    return { workloadId: context.workload.id, status: "disabled", c1BaselineCostCents: context.c1CostCents, c3RoutedCostCents: context.c3CostCents, segments, warnings: [...warnings, issue] };
  }
  return { workloadId: context.workload.id, status: "calculated", c1BaselineCostCents: context.c1CostCents, c3RoutedCostCents: context.c3CostCents, alternativeCostCents, incrementalSavingsCents: context.c3CostCents - alternativeCostCents, totalSavingsCents: context.c1CostCents - alternativeCostCents, segments, warnings };
}

function calculateAlternative(contexts: readonly WorkloadContext[], alternative: C4AlternativeType): C4AlternativeCostResult {
  const workloadResults = contexts.map((context) => calculateWorkload(context, alternative));
  const c1BaselineCostCents = workloadResults.reduce((sum, result) => sum + result.c1BaselineCostCents, ZERO);
  const c3RoutedCostCents = workloadResults.reduce((sum, result) => sum + result.c3RoutedCostCents, ZERO);
  const warnings = workloadResults.flatMap((result) => result.warnings);
  if (workloadResults.some((result) => result.status === "disabled")) return { alternative, status: "disabled", c1BaselineCostCents, c3RoutedCostCents, workloadResults, warnings };
  const alternativeCostCents = workloadResults.reduce((sum, result) => sum + result.alternativeCostCents!, ZERO);
  return { alternative, status: "calculated", c1BaselineCostCents, c3RoutedCostCents, alternativeCostCents, incrementalSavingsCents: c3RoutedCostCents - alternativeCostCents, totalSavingsCents: c1BaselineCostCents - alternativeCostCents, workloadResults, warnings };
}

/** Calculates batch-only, cache-only, and verified combined alternatives. It never selects a plan. */
export function calculateC4PhaseB(input: C4CalculationInput): C4PhaseBCalculationResult {
  let parsed: ReturnType<typeof C4CalculationInputSchema.safeParse>;
  try {
    if (input === null || typeof input !== "object") return { status: "disabled", reason: "C4 calculation input is malformed.", warnings: [] };
    parsed = C4CalculationInputSchema.safeParse(structuredClone(input));
  } catch {
    return { status: "disabled", reason: "C4 calculation input could not be safely snapshotted.", warnings: [] };
  }
  if (!parsed.success) return { status: "disabled", reason: "C4 calculation input is malformed or inconsistent.", warnings: [] };
  const snapshot = parsed.data as unknown as C4CalculationInput;
  const routeBuild = constructC4RouteSegments({ baselineInput: snapshot.baselineInput, baseline: snapshot.baseline, routing: snapshot.routing });
  if (routeBuild.status !== "success") return { status: "disabled", reason: routeBuild.message, warnings: [] };
  const priceResolution = resolveC4RoutePricing({
    baselineInput: snapshot.baselineInput,
    baseline: snapshot.baseline,
    routing: snapshot.routing,
    asOfDate: snapshot.asOfDate,
    freshnessPolicy: snapshot.freshnessPolicy,
  });
  if (priceResolution.status !== "resolved") return { status: "disabled", reason: priceResolution.reason, warnings: [...priceResolution.warnings] };
  const c1ByWorkload = new Map(snapshot.baseline.lineResults.map((line) => [line.workloadId, line.monthlyCostCents]));
  const c3ByWorkload = new Map(snapshot.routing.workloadResults.map((line) => [line.workloadId, line.routedCostCents]));
  const pricingBySegment = new Map(priceResolution.segments.map((item) => [segmentKey(item.workloadId, item.segmentId), item]));
  const contexts: WorkloadContext[] = [];
  for (const workloadRoutes of routeBuild.workloads) {
    const workload = snapshot.baselineInput.workloads.find((item) => item.id === workloadRoutes.workloadId)!;
    const segments = workloadRoutes.segments;
    const batch = allocateC4BatchEligibleRequests(workload, segments);
    const prefix = allocateC4RepeatedPrefixAllowance(workload, segments);
    let cache: ReturnType<typeof validateC4CacheForecast>;
    if (prefix.status !== "allocated") {
      cache = { status: "disabled", error: prefix.error };
    } else {
      const forecast = snapshot.cacheForecasts?.find((item) => item.workloadId === workload.id);
      cache = validateC4CacheForecast({ workload, segments, prefixAllowance: prefix.allowance, forecast });
    }
    let joint: ReturnType<typeof validateC4JointBatchCacheCrossTabs>;
    if (batch.status !== "allocated") {
      joint = { status: "disabled", error: batch.error };
    } else if (prefix.status !== "allocated") {
      joint = { status: "disabled", error: prefix.error };
    } else {
      const crossTabs = snapshot.jointCrossTabs?.filter((item) => item.workloadId === workload.id);
      joint = validateC4JointBatchCacheCrossTabs({ workload, segments, batchAllocation: batch.allocation, prefixAllowance: prefix.allowance, cacheForecast: cache, crossTabs });
    }
    contexts.push({ workload, routes: segments, pricing: pricingBySegment, batch, cache, joint, c1CostCents: c1ByWorkload.get(workload.id)!, c3CostCents: c3ByWorkload.get(workload.id)! });
  }
  const alternatives = ( ["batch_only", "cache_only", "batch_cache"] as const).map((item) => calculateAlternative(contexts, item));
  const warnings = [...priceResolution.warnings, ...alternatives.flatMap((item) => item.warnings)];
  return { status: "calculated", c1BaselineCostCents: snapshot.baseline.monthlyCostCents, c3RoutedCostCents: snapshot.routing.routedAggregateCostCents, alternatives, warnings };
}
