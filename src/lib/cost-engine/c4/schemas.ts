import { z } from "zod";
import { BillingVariantSelectionSchema } from "@/lib/cost-engine/types";
import { isC4CalendarDate } from "@/lib/cost-engine/c4/dates";
import { WorkloadLineSchema } from "@/lib/validation/workloads";

const calendarDate = z.string().refine(isC4CalendarDate, "Expected a real ISO calendar date.");

const rate = z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d+)?$/);
const exactDecimalPrice = z.object({ numerator: z.bigint().nonnegative(), denominator: z.bigint().positive(), decimalPlaces: z.number().int().nonnegative().max(18).safe() }).strict().superRefine((value, context) => {
  if (value.denominator !== BigInt(10) ** BigInt(value.decimalPlaces)) context.addIssue({ code: "custom", message: "Exact decimal denominator must match decimalPlaces.", path: ["denominator"] });
});

export const C4CanonicalVariantIdentityInputSchema = z.object({
  label: z.string().trim().min(1),
  serviceTier: z.string().trim().min(1).optional(),
  region: z.string().trim().min(1).optional(),
  peakOrOffPeak: z.enum(["peak", "off-peak"]).optional(),
  condition: z.string().trim().min(1).optional(),
  contextLengthMinTokens: z.number().int().nonnegative().safe().optional(),
  contextLengthMaxTokens: z.number().int().positive().safe().optional(),
}).strict().superRefine((variant, context) => {
  if (variant.contextLengthMinTokens !== undefined && variant.contextLengthMaxTokens !== undefined && variant.contextLengthMinTokens > variant.contextLengthMaxTokens) {
    context.addIssue({ code: "custom", message: "Context pricing range is inverted.", path: ["contextLengthMaxTokens"] });
  }
});

export const C4ChargeSemanticsSchema = z.discriminatedUnion("basis", [
  z.object({ basis: z.literal("absolute_rate"), rate: exactDecimalPrice, duration: z.string().trim().min(1).optional() }).strict(),
  z.object({ basis: z.literal("surcharge_over_ordinary_input"), rate: exactDecimalPrice, duration: z.string().trim().min(1).optional() }).strict(),
  z.object({ basis: z.literal("same_as"), sameAs: z.enum(["ordinary_input", "cache_read", "cache_creation", "cache_refresh", "output"]), duration: z.string().trim().min(1).optional() }).strict(),
]);

export const C4FeatureEvidenceSchema = z.object({
  evidenceId: z.string().trim().min(1),
  providerId: z.enum([
    "openai", "anthropic", "google-gemini", "mistral", "deepseek", "groq", "together",
  ]),
  modelId: z.string().trim().min(1),
  pricingVariantIdentity: z.string().trim().min(1),
  feature: z.enum(["batch", "cache", "storage", "batch_cache"]),
  status: z.enum(["verified", "provisional", "unverified"]),
  sourceUrl: z.string().url(),
  verificationDate: calendarDate,
  semantics: z.object({
    effectiveFrom: calendarDate.optional(),
    effectiveThrough: calendarDate.optional(),
    cacheMode: z.enum(["explicit", "implicit"]).optional(),
    storageBilling: z.enum(["none", "separately_billed"]).optional(),
    batchTurnaroundHours: z.number().positive().optional(),
    inputRatePerMillion: rate.optional(),
    outputRatePerMillion: rate.optional(),
    cacheReadRatePerMillion: rate.optional(),
    batchCacheReadRatePerMillion: rate.optional(),
    cacheWriteRatePerMillion: rate.optional(),
    cacheWriteRates: z.array(z.object({ duration: z.string().trim().min(1), ratePerMillionTokens: rate }).strict()).optional(),
    cacheRefreshRatePerMillion: rate.optional(),
    storageRatePerMillionTokenHours: rate.optional(),
    storageUnit: z.literal("USD_PER_MILLION_TOKENS_PER_HOUR").optional(),
    refreshBilling: z.enum(["same_as_read", "same_as_write", "separate_rate"]).optional(),
    cacheChargeSemantics: z.partialRecord(z.enum(["cache_read", "cache_creation", "cache_refresh"]), C4ChargeSemanticsSchema).optional(),
    billingRule: z.enum(["direct_rates", "documented_modifiers_stack"]).optional(),
    notes: z.string().trim().min(1),
  }).strict(),
}).strict();

export const C4ContextProfileSchema = z.object({
  source: z.enum(["observed", "user_assumption"]),
  monthlyRequestVolume: z.number().int().nonnegative().safe(),
  buckets: z.array(z.object({
    requestCount: z.number().int().nonnegative().safe(),
    inputContextTokensPerRequest: z.number().int().nonnegative().safe(),
  }).strict()).min(1),
}).strict();

export const C4EvidenceFreshnessPolicySchema = z.object({
  verificationMaxAgeDays: z.number().int().nonnegative().safe(),
}).strict();

export const C4EvidenceResolutionContextSchema = z.object({
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  pricingVariantIdentity: z.string().trim().min(1),
  asOfDate: calendarDate,
  freshnessPolicy: C4EvidenceFreshnessPolicySchema,
}).strict();

export const C4FeatureResolutionInputSchema = C4EvidenceResolutionContextSchema.extend({ feature: z.enum(["batch", "cache", "storage", "batch_cache"]) }).strict();

export const C4ContextBucketResolutionInputSchema = z.object({
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  inputContextTokensPerRequest: z.number().int().nonnegative().safe(),
  asOfDate: calendarDate,
  freshnessPolicy: C4EvidenceFreshnessPolicySchema,
});

export const C4ContextPricingWorkloadSchema = z.object({
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  monthlyRequestVolume: z.number().int().nonnegative().safe(),
}).strict();

export const C4ContextPricingResolutionInputSchema = z.object({
  workload: C4ContextPricingWorkloadSchema,
  asOfDate: calendarDate,
  freshnessPolicy: C4EvidenceFreshnessPolicySchema,
  profile: C4ContextProfileSchema.optional(),
}).strict();

export const C4InteractionEvidenceSchema = z.object({
  evidenceId: z.string().trim().min(1),
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  pricingVariantIdentity: z.string().trim().min(1),
  batchEvidenceId: z.string().trim().min(1),
  cacheEvidenceId: z.string().trim().min(1),
  sourceUrl: z.string().url(),
  verificationDate: calendarDate,
  effectiveFrom: calendarDate.optional(),
  effectiveThrough: calendarDate.optional(),
  applicableClasses: z.object({ ordinary_input: z.enum(["direct_rate", "batch_rate", "not_applicable"]), cache_read: z.enum(["direct_rate", "batch_rate", "not_applicable"]), cache_creation: z.enum(["direct_rate", "batch_rate", "not_applicable"]), cache_refresh: z.enum(["direct_rate", "batch_rate", "not_applicable"]), output: z.enum(["direct_rate", "batch_rate", "not_applicable"]), storage: z.enum(["direct_rate", "batch_rate", "not_applicable"]) }).strict(),
  rates: z.partialRecord(z.enum(["ordinary_input", "cache_read", "cache_creation", "cache_refresh", "output", "storage"]), C4ChargeSemanticsSchema),
  storageTreatment: z.enum(["not_billed", "not_discounted", "unsupported"]),
}).strict().superRefine((record, context) => {
  for (const chargeClass of ["ordinary_input", "cache_read", "cache_creation", "cache_refresh", "output", "storage"] as const) {
    const applicability = record.applicableClasses[chargeClass];
    const rate = record.rates[chargeClass];
    if ((applicability === "direct_rate" || applicability === "batch_rate") && (!rate || rate.basis !== "absolute_rate")) {
      context.addIssue({ code: "custom", message: "An applicable interaction charge class requires its exact direct absolute rate.", path: ["rates", chargeClass] });
    }
    if (applicability === "not_applicable" && rate !== undefined) {
      context.addIssue({ code: "custom", message: "A not-applicable interaction charge class cannot carry a rate.", path: ["rates", chargeClass] });
    }
  }
  if (record.storageTreatment === "not_billed" && record.applicableClasses.storage !== "not_applicable") {
    context.addIssue({ code: "custom", message: "Storage documented as not billed cannot be a discounted interaction charge.", path: ["applicableClasses", "storage"] });
  }
  if (record.storageTreatment === "not_discounted" && record.applicableClasses.storage !== "direct_rate") {
    context.addIssue({ code: "custom", message: "Storage retained at its direct rate must be explicitly represented.", path: ["applicableClasses", "storage"] });
  }
});

export const C4EvidenceReferenceSchema = z.object({
  evidenceId: z.string().trim().min(1),
  feature: z.enum(["batch", "cache", "storage", "batch_cache"]),
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  pricingVariantIdentity: z.string().trim().min(1),
  sourceUrl: z.string().url(),
  verificationDate: calendarDate,
  effectiveFrom: calendarDate.optional(),
  effectiveThrough: calendarDate.optional(),
}).strict();

export const C4RouteSegmentIdSchema = z.enum(["original", "easy_candidate", "hard_baseline"]);
const nonnegativeSafeInteger = z.number().int().nonnegative().safe();
const tokenCountString = z.string().regex(/^(0|[1-9]\d*)$/, "Token count must be a canonical nonnegative integer string.");

export const C4RouteSegmentSchema = z.object({
  workloadId: z.string().trim().min(1),
  segmentId: C4RouteSegmentIdSchema,
  requestCount: z.bigint().nonnegative(),
  providerId: BillingVariantSelectionSchema.shape.providerId,
  modelId: z.string().trim().min(1),
  billingVariantSelection: BillingVariantSelectionSchema.optional(),
  c3CostCents: z.bigint().nonnegative(),
}).strict().superRefine((segment, context) => {
  if (segment.billingVariantSelection && (segment.billingVariantSelection.providerId !== segment.providerId || segment.billingVariantSelection.modelId !== segment.modelId)) {
    context.addIssue({ code: "custom", message: "Billing selection identity must match the route segment.", path: ["billingVariantSelection"] });
  }
});

/** Allocation helpers allow zero-volume workloads for deterministic boundary handling, while the UI workload schema requires positive volume. */
export const C4AllocationWorkloadSchema = WorkloadLineSchema.extend({
  monthlyRequestVolume: nonnegativeSafeInteger,
  averageInputTokensPerRequest: nonnegativeSafeInteger,
});

export const C4RouteSegmentsSchema = z.array(C4RouteSegmentSchema).min(1);

export const C4SegmentPrefixAllowanceSchema = z.object({
  workloadId: z.string().trim().min(1),
  segmentId: C4RouteSegmentIdSchema,
  inputTokenCapacity: z.bigint().nonnegative(),
  repeatedPrefixTokenCap: z.bigint().nonnegative(),
}).strict();

export const C4RepeatedPrefixAllowanceSchema = z.object({
  totalInputTokenCapacity: z.bigint().nonnegative(),
  repeatedPrefixTokenAllowance: z.bigint().nonnegative(),
  segmentAllowances: z.array(C4SegmentPrefixAllowanceSchema),
}).strict();

export const C4SegmentBatchAllocationSchema = z.object({
  workloadId: z.string().trim().min(1),
  segmentId: C4RouteSegmentIdSchema,
  requestCount: z.bigint().nonnegative(),
  eligibleRequestCount: z.bigint().nonnegative(),
}).strict().superRefine((allocation, context) => {
  if (allocation.eligibleRequestCount > allocation.requestCount) context.addIssue({ code: "custom", message: "Eligible requests cannot exceed segment requests.", path: ["eligibleRequestCount"] });
});

export const C4BatchAllocationSchema = z.object({
  eligibleRequestCount: z.bigint().nonnegative(),
  segmentAllocations: z.array(C4SegmentBatchAllocationSchema),
}).strict();

export const C4CacheClassAssumptionSchema = z.object({
  class: z.enum(["hit", "creation", "refresh"]),
  requestCount: nonnegativeSafeInteger,
  prefixTokenCount: tokenCountString,
  writeDuration: z.string().trim().min(1).optional(),
}).strict();

export const C4CacheSegmentForecastSchema = z.object({
  segmentId: C4RouteSegmentIdSchema,
  classes: z.array(C4CacheClassAssumptionSchema).length(3),
}).strict().superRefine((segment, context) => {
  const counts = new Map<string, number>();
  segment.classes.forEach((item, index) => {
    counts.set(item.class, (counts.get(item.class) ?? 0) + 1);
    if (counts.get(item.class)! > 1) context.addIssue({ code: "custom", message: "Cache classes must be unique per route segment.", path: ["classes", index, "class"] });
  });
  for (const requiredClass of ["hit", "creation", "refresh"] as const) {
    if (!counts.has(requiredClass)) context.addIssue({ code: "custom", message: `Cache forecast must explicitly include ${requiredClass}, including zero values.`, path: ["classes"] });
  }
});

export const C4CacheForecastProfileSchema = z.object({
  workloadId: z.string().trim().min(1),
  source: z.enum(["observed", "user_assumption"]),
  segments: z.array(C4CacheSegmentForecastSchema).min(1),
}).strict().superRefine((profile, context) => {
  const seen = new Set<string>();
  profile.segments.forEach((segment, index) => {
    if (seen.has(segment.segmentId)) context.addIssue({ code: "custom", message: "Cache forecast route segment IDs must be unique.", path: ["segments", index, "segmentId"] });
    seen.add(segment.segmentId);
  });
});

const C4JointCacheClassSchema = z.enum(["ordinary", "hit", "creation", "refresh"]);
export const C4JointBatchCacheCellSchema = z.object({
  class: C4JointCacheClassSchema,
  batchEligible: z.boolean(),
  requestCount: nonnegativeSafeInteger,
  prefixTokenCount: tokenCountString,
}).strict();

export const C4JointBatchCacheCrossTabSchema = z.object({
  workloadId: z.string().trim().min(1),
  segmentId: C4RouteSegmentIdSchema,
  cells: z.array(C4JointBatchCacheCellSchema).length(8),
}).strict().superRefine((crossTab, context) => {
  const seen = new Set<string>();
  crossTab.cells.forEach((cell, index) => {
    const key = `${cell.class}:${cell.batchEligible ? "eligible" : "ineligible"}`;
    if (seen.has(key)) context.addIssue({ code: "custom", message: "Joint cross-tab cells must have unique class/eligibility identities.", path: ["cells", index] });
    seen.add(key);
  });
  for (const cacheClass of ["ordinary", "hit", "creation", "refresh"] as const) {
    for (const batchEligible of [false, true]) {
      const key = `${cacheClass}:${batchEligible ? "eligible" : "ineligible"}`;
      if (!seen.has(key)) context.addIssue({ code: "custom", message: "Joint cross-tab must explicitly include all eight class/eligibility cells, including zero values.", path: ["cells"] });
    }
  }
});

const C4BaselineProjectionSchema = z.object({
  monthlyCostCents: z.bigint(),
  lineResults: z.array(z.object({ workloadId: z.string(), providerId: z.string(), modelId: z.string(), monthlyCostCents: z.bigint() }).passthrough()),
}).passthrough();

const C4SelectedCandidateProjectionSchema = z.object({
  candidateIdentity: z.string(), providerId: z.string(), modelId: z.string(),
  billingVariantSelection: BillingVariantSelectionSchema.optional(),
  easyCandidateCostCents: z.bigint(), hardBaselineCostCents: z.bigint(), routedCostCents: z.bigint(),
}).passthrough();

const C4RoutingLineProjectionSchema = z.object({
  workloadId: z.string(), currentProviderId: z.string(), currentModelId: z.string(),
  easyRequestVolume: z.bigint().nonnegative(), hardRequestVolume: z.bigint().nonnegative(),
  originalCostCents: z.bigint(), easyCandidateCostCents: z.bigint(), hardBaselineCostCents: z.bigint(),
  routedCostCents: z.bigint(), reportedSavingsCents: z.bigint(),
  selectedCandidate: C4SelectedCandidateProjectionSchema.optional(),
}).passthrough();

const C4RoutingProjectionSchema = z.object({
  status: z.literal("success"), originalAggregateCostCents: z.bigint(), routedAggregateCostCents: z.bigint(),
  reportedAggregateSavingsCents: z.bigint(), workloadResults: z.array(C4RoutingLineProjectionSchema),
}).passthrough();

export const C4RouteConstructionInputSchema = z.object({
  baselineInput: z.object({
    workloads: z.array(C4AllocationWorkloadSchema).min(1),
    billingVariantSelections: z.array(BillingVariantSelectionSchema).optional(),
  }).strict(),
  baseline: C4BaselineProjectionSchema,
  routing: C4RoutingProjectionSchema,
}).strict();

export const C4BatchAllocationInputSchema = z.object({
  workload: C4AllocationWorkloadSchema,
  segments: C4RouteSegmentsSchema,
}).strict();

export const C4RepeatedPrefixAllocationInputSchema = C4BatchAllocationInputSchema;

export const C4CacheForecastValidationInputSchema = z.object({
  workload: C4AllocationWorkloadSchema,
  segments: C4RouteSegmentsSchema,
  prefixAllowance: C4RepeatedPrefixAllowanceSchema,
  forecast: C4CacheForecastProfileSchema.optional(),
}).strict();

export const C4AllocationErrorSchema = z.object({
  code: z.enum([
    "c4_allocation_input_invalid", "c4_route_input_invalid", "c4_route_reconciliation_failed",
    "c4_route_segment_duplicate", "c4_route_segment_mismatch", "c4_route_volume_mismatch",
    "c4_cache_forecast_missing", "c4_cache_class_missing", "c4_cache_class_duplicate",
    "c4_cache_capacity_exceeded", "c4_cache_token_allowance_exceeded", "c4_joint_cross_tab_missing",
    "c4_joint_cell_duplicate", "c4_joint_reconciliation_failed",
  ]),
  message: z.string().min(1),
  workloadId: z.string().optional(),
  segmentId: C4RouteSegmentIdSchema.optional(),
}).strict();

export const C4CacheForecastValidationResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("valid"),
    workloadId: z.string().trim().min(1),
    segments: z.array(C4CacheSegmentForecastSchema),
  }).strict(),
  z.object({ status: z.literal("disabled"), error: C4AllocationErrorSchema }).strict(),
]);

export const C4JointBatchCacheCrossTabValidationInputSchema = z.object({
  workload: C4AllocationWorkloadSchema,
  segment: C4RouteSegmentSchema,
  segments: C4RouteSegmentsSchema,
  batchEligibleRequestCount: z.bigint().nonnegative(),
  prefixAllowance: C4RepeatedPrefixAllowanceSchema,
  cacheSegment: C4CacheSegmentForecastSchema,
  crossTab: C4JointBatchCacheCrossTabSchema.optional(),
}).strict();

export const C4JointBatchCacheCrossTabsValidationInputSchema = z.object({
  workload: C4AllocationWorkloadSchema,
  segments: C4RouteSegmentsSchema,
  batchAllocation: C4BatchAllocationSchema,
  prefixAllowance: C4RepeatedPrefixAllowanceSchema,
  cacheForecast: C4CacheForecastValidationResultSchema,
  crossTabs: z.array(C4JointBatchCacheCrossTabSchema).optional(),
}).strict();

export const C4CalculationInputSchema = z.object({
  baselineInput: z.object({
    workloads: z.array(WorkloadLineSchema).min(1),
    billingVariantSelections: z.array(BillingVariantSelectionSchema).optional(),
  }).strict(),
  baseline: C4BaselineProjectionSchema,
  routing: C4RoutingProjectionSchema,
  cacheForecasts: z.array(C4CacheForecastProfileSchema).optional(),
  jointCrossTabs: z.array(C4JointBatchCacheCrossTabSchema).optional(),
  asOfDate: z.string().refine(isC4CalendarDate, "asOfDate must be a real calendar date."),
  freshnessPolicy: C4EvidenceFreshnessPolicySchema,
}).strict().superRefine((input, context) => {
  const seenForecasts = new Set<string>();
  input.cacheForecasts?.forEach((forecast, index) => {
    if (seenForecasts.has(forecast.workloadId)) context.addIssue({ code: "custom", message: "Cache forecast workload IDs must be unique.", path: ["cacheForecasts", index, "workloadId"] });
    seenForecasts.add(forecast.workloadId);
  });
  const seenCrossTabs = new Set<string>();
  input.jointCrossTabs?.forEach((crossTab, index) => {
    const key = `${crossTab.workloadId}:${crossTab.segmentId}`;
    if (seenCrossTabs.has(key)) context.addIssue({ code: "custom", message: "Joint cross-tab workload/segment identities must be unique.", path: ["jointCrossTabs", index] });
    seenCrossTabs.add(key);
  });
});

export const C4RoutePricingInputSchema = z.object({
  baselineInput: z.object({ workloads: z.array(WorkloadLineSchema).min(1), billingVariantSelections: z.array(BillingVariantSelectionSchema).optional() }).strict(),
  baseline: C4BaselineProjectionSchema,
  routing: C4RoutingProjectionSchema,
  asOfDate: calendarDate,
  freshnessPolicy: C4EvidenceFreshnessPolicySchema,
}).strict();

export const C4WarningCodeSchema = z.enum([
  "c4_model_not_found", "c4_pricing_variant_mismatch", "c4_evidence_missing", "c4_evidence_stale",
  "c4_evidence_unverified", "c4_evidence_unsupported", "c4_evidence_invalid", "c4_evidence_ambiguous",
  "c4_interaction_missing", "c4_interaction_ambiguous", "c4_context_profile_required", "c4_context_profile_invalid",
  "c4_context_variant_missing", "c4_context_variant_ambiguous", "c4_charge_semantics_missing",
  "c4_charge_duration_unsupported", "c4_interaction_incomplete",
]);

export const C4WarningSchema = z.object({
  code: C4WarningCodeSchema,
  message: z.string().trim().min(1),
  providerId: BillingVariantSelectionSchema.shape.providerId.optional(),
  modelId: z.string().trim().min(1).optional(),
  workloadId: z.string().trim().min(1).optional(),
  segmentId: C4RouteSegmentIdSchema.optional(),
  feature: z.enum(["batch", "cache", "storage", "batch_cache"]).optional(),
}).strict();

export const C4WorkloadCalculationResultSchema = z.object({
  workloadId: z.string().trim().min(1),
  c1BaselineCostCents: z.bigint().nonnegative(),
  c3RoutedCostCents: z.bigint().nonnegative(),
  c4CostCents: z.bigint().nonnegative(),
  incrementalSavingsCents: z.bigint(),
  totalSavingsCents: z.bigint(),
  segments: z.array(C4RouteSegmentSchema),
}).strict().superRefine((result, context) => {
  if (result.incrementalSavingsCents !== result.c3RoutedCostCents - result.c4CostCents) context.addIssue({ code: "custom", message: "Workload incremental savings must equal C3 cost minus C4 cost.", path: ["incrementalSavingsCents"] });
  if (result.totalSavingsCents !== result.c1BaselineCostCents - result.c4CostCents) context.addIssue({ code: "custom", message: "Workload total savings must equal C1 baseline cost minus C4 cost.", path: ["totalSavingsCents"] });
  const segmentCostTotal = result.segments.reduce((sum, segment) => sum + segment.c3CostCents, BigInt(0));
  if (segmentCostTotal !== result.c3RoutedCostCents) context.addIssue({ code: "custom", message: "C3 route segment costs must reconcile to the workload route cost.", path: ["segments"] });
  if (new Set(result.segments.map((segment) => segment.segmentId)).size !== result.segments.length) context.addIssue({ code: "custom", message: "Workload route segment IDs must be unique.", path: ["segments"] });
});

/** Output contract only; C4.1 does not yet calculate or emit this result. */
export const C4CalculationResultSchema = z.object({
  status: z.literal("success"),
  selectedPlan: z.enum(["c3", "c4"]),
  c1BaselineCostCents: z.bigint().nonnegative(),
  c3RoutedCostCents: z.bigint().nonnegative(),
  selectedCostCents: z.bigint().nonnegative(),
  incrementalSavingsCents: z.bigint(),
  totalSavingsCents: z.bigint(),
  workloadResults: z.array(C4WorkloadCalculationResultSchema),
  warnings: z.array(C4WarningSchema),
}).strict().superRefine((result, context) => {
  if (result.selectedPlan === "c3" && result.selectedCostCents !== result.c3RoutedCostCents) context.addIssue({ code: "custom", message: "A retained C3 plan must preserve the exact C3 routed cost.", path: ["selectedCostCents"] });
  if (result.selectedPlan === "c4" && result.selectedCostCents >= result.c3RoutedCostCents) context.addIssue({ code: "custom", message: "C4 may be selected only when strictly cheaper than the C3 routed plan.", path: ["selectedCostCents"] });
  if (result.incrementalSavingsCents !== result.c3RoutedCostCents - result.selectedCostCents) context.addIssue({ code: "custom", message: "Aggregate incremental savings must equal C3 routed cost minus selected cost.", path: ["incrementalSavingsCents"] });
  if (result.totalSavingsCents !== result.c1BaselineCostCents - result.selectedCostCents) context.addIssue({ code: "custom", message: "Aggregate total savings must equal C1 baseline cost minus selected cost.", path: ["totalSavingsCents"] });
  if (result.workloadResults.reduce((sum, line) => sum + line.c1BaselineCostCents, BigInt(0)) !== result.c1BaselineCostCents || result.workloadResults.reduce((sum, line) => sum + line.c3RoutedCostCents, BigInt(0)) !== result.c3RoutedCostCents || result.workloadResults.reduce((sum, line) => sum + line.c4CostCents, BigInt(0)) !== result.selectedCostCents) {
    context.addIssue({ code: "custom", message: "C1, C3, and selected aggregate costs must reconcile to workload results.", path: ["workloadResults"] });
  }
  if (new Set(result.workloadResults.map((line) => line.workloadId)).size !== result.workloadResults.length) context.addIssue({ code: "custom", message: "Workload result IDs must be unique.", path: ["workloadResults"] });
});
