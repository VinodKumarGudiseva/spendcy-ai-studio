import type { AIProviderId, ModelPricingVariant } from "@/lib/domain/types";
import type {
  BaselineAggregateResult,
  BaselineCalculationInput,
  BillingVariantSelection,
} from "@/lib/cost-engine/types";
import type { C3AggregateRoutingResult } from "@/lib/cost-engine/c3/types";

export type C4Feature = "batch" | "cache" | "storage" | "batch_cache";
export type C4EvidenceStatus = "verified" | "provisional" | "unverified";
export type C4CacheMode = "explicit" | "implicit";

export type C4ChargeBasis = "absolute_rate" | "surcharge_over_ordinary_input" | "same_as";
export type C4ChargeClass = "ordinary_input" | "cache_read" | "cache_creation" | "cache_refresh" | "output" | "storage";

/** Typed rate meaning. `sameAs` is required only for the `same_as` basis. */
export type C4ChargeSemantics =
  | { basis: "absolute_rate" | "surcharge_over_ordinary_input"; rate: import("@/lib/cost-engine/types").ExactDecimalPrice; duration?: string }
  | { basis: "same_as"; sameAs: Exclude<C4ChargeClass, "storage">; duration?: string };

export interface C4ResolvedCharge {
  chargeClass: C4ChargeClass;
  semantics: C4ChargeSemantics;
  evidenceIds: readonly string[];
  evidence: readonly C4EvidenceReference[];
}

export interface C4EvidenceReference {
  evidenceId: string;
  feature: C4Feature;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  sourceUrl: string;
  verificationDate: string;
  effectiveFrom?: string;
  effectiveThrough?: string;
}

export type C4ChargeResolution =
  | { status: "enabled"; charge: C4ResolvedCharge }
  | { status: "disabled"; reason: C4WarningCode; message: string };

export interface C4InteractionEvidenceRecord {
  evidenceId: string;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  batchEvidenceId: string;
  cacheEvidenceId: string;
  sourceUrl: string;
  verificationDate: string;
  effectiveFrom?: string;
  effectiveThrough?: string;
  applicableClasses: Readonly<Record<C4ChargeClass, "direct_rate" | "batch_rate" | "not_applicable">>;
  rates: Readonly<Partial<Record<C4ChargeClass, C4ChargeSemantics>>>;
  storageTreatment: "not_billed" | "not_discounted" | "unsupported";
}

export interface C4SegmentPricingResolution {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  requestCount: bigint;
  status: "resolved" | "disabled" | "skipped";
  reason?: string;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  standardEvidence?: C4StandardPricingReference;
  batchTurnaroundHours?: number;
  ordinaryInput?: import("@/lib/cost-engine/types").ExactDecimalPrice;
  output?: import("@/lib/cost-engine/types").ExactDecimalPrice;
  batch: C4ChargeResolution;
  batchOutput: C4ChargeResolution;
  cacheRead: C4ChargeResolution;
  cacheCreation: C4ChargeResolution;
  cacheRefresh: C4ChargeResolution;
  storage: C4ChargeResolution;
  batchCache: C4ChargeResolution;
  interactionEvidence?: C4InteractionEvidenceRecord;
}

export interface C4StandardPricingReference {
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  sourceUrl: string;
  effectiveAt: string | "unavailable";
  lastVerifiedAt: string;
  variantLabel?: string;
}

export type C4RoutePricingResolution =
  | { status: "resolved"; segments: readonly C4SegmentPricingResolution[]; warnings: readonly C4Warning[] }
  | { status: "disabled"; reason: string; warnings: readonly C4Warning[] };

export interface C4FeatureBillingSemantics {
  effectiveFrom?: string;
  effectiveThrough?: string;
  cacheMode?: C4CacheMode;
  storageBilling?: "none" | "separately_billed";
  batchTurnaroundHours?: number;
  inputRatePerMillion?: string;
  outputRatePerMillion?: string;
  cacheReadRatePerMillion?: string;
  batchCacheReadRatePerMillion?: string;
  cacheWriteRatePerMillion?: string;
  cacheWriteRates?: readonly { duration: string; ratePerMillionTokens: string }[];
  cacheRefreshRatePerMillion?: string;
  storageRatePerMillionTokenHours?: string;
  storageUnit?: "USD_PER_MILLION_TOKENS_PER_HOUR";
  refreshBilling?: "same_as_read" | "same_as_write" | "separate_rate";
  /** Must be populated by checked-in evidence before creation/write rates are usable. */
  cacheChargeSemantics?: Readonly<Partial<Record<"cache_read" | "cache_creation" | "cache_refresh", C4ChargeSemantics>>>;
  billingRule?: "direct_rates" | "documented_modifiers_stack";
  notes: string;
}

export interface C4FeatureEvidenceRecord {
  evidenceId: string;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  feature: C4Feature;
  status: C4EvidenceStatus;
  sourceUrl: string;
  verificationDate: string;
  semantics: C4FeatureBillingSemantics;
}

export interface C4EvidenceRegistry {
  getFeatureEvidence(
    providerId: AIProviderId,
    modelId: string,
    pricingVariantIdentity: string,
    feature: C4Feature,
  ): readonly C4FeatureEvidenceRecord[];
}

export interface C4EvidenceFreshnessPolicy {
  verificationMaxAgeDays: number;
}

export type C4WarningCode =
  | "c4_model_not_found"
  | "c4_pricing_variant_mismatch"
  | "c4_evidence_missing"
  | "c4_evidence_stale"
  | "c4_evidence_unverified"
  | "c4_evidence_unsupported"
  | "c4_evidence_invalid"
  | "c4_evidence_ambiguous"
  | "c4_interaction_missing"
  | "c4_interaction_ambiguous"
  | "c4_context_profile_required"
  | "c4_context_profile_invalid"
  | "c4_context_variant_missing"
  | "c4_context_variant_ambiguous"
  | "c4_charge_semantics_missing"
  | "c4_charge_duration_unsupported"
  | "c4_interaction_incomplete";

export interface C4Warning {
  code: C4WarningCode;
  message: string;
  providerId?: AIProviderId;
  modelId?: string;
  workloadId?: string;
  segmentId?: C4RouteSegmentId;
  feature?: C4Feature;
}

export type C4EvidenceResolution =
  | { status: "enabled"; record: C4FeatureEvidenceRecord }
  | { status: "disabled"; warning: C4Warning };

/** Exact request counts with an observed or user-supplied context size per bucket. */
export interface C4ContextProfile {
  source: "observed" | "user_assumption";
  monthlyRequestVolume: number;
  buckets: readonly {
    requestCount: number;
    inputContextTokensPerRequest: number;
  }[];
}

export interface C4BaseContextCoverageEvidence {
  evidenceId: string;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: "base";
  minimumContextTokens: number;
  maximumContextTokens: number;
  sourceUrl: string;
  verificationDate: string;
  status: "verified" | "provisional" | "unverified";
  effectiveFrom?: string;
  effectiveThrough?: string;
}

export interface C4ContextAllocation {
  pricingVariantIdentity: string;
  requestCount: bigint;
  variant: ModelPricingVariant | null;
}

export type C4ContextResolution =
  | { status: "resolved"; allocations: readonly C4ContextAllocation[] }
  | { status: "warning"; warning: C4Warning };

export type C4RouteSegmentId = "original" | "easy_candidate" | "hard_baseline";

export interface C4RouteSegment {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  requestCount: bigint;
  providerId: AIProviderId;
  modelId: string;
  billingVariantSelection?: BillingVariantSelection;
  c3CostCents: bigint;
}

export interface C4CalculationInput {
  baselineInput: BaselineCalculationInput;
  baseline: BaselineAggregateResult;
  routing: C3AggregateRoutingResult;
  cacheForecasts?: readonly C4CacheForecastProfile[];
  jointCrossTabs?: readonly C4JointBatchCacheCrossTab[];
  asOfDate: string;
  freshnessPolicy: C4EvidenceFreshnessPolicy;
}

export interface C4WorkloadRouteSegments {
  workloadId: string;
  segments: readonly C4RouteSegment[];
}

export type C4RouteSegmentBuildResult =
  | { status: "success"; workloads: readonly C4WorkloadRouteSegments[] }
  | { status: "error"; code: "c4_route_input_invalid" | "c4_route_reconciliation_failed"; message: string; workloadId?: string };

export interface C4SegmentBatchAllocation {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  requestCount: bigint;
  eligibleRequestCount: bigint;
}

export interface C4BatchAllocation {
  eligibleRequestCount: bigint;
  segmentAllocations: readonly C4SegmentBatchAllocation[];
}

export type C4BatchAllocationResult =
  | { status: "allocated"; allocation: C4BatchAllocation }
  | { status: "disabled"; error: C4AllocationError };

export interface C4SegmentPrefixAllowance {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  inputTokenCapacity: bigint;
  repeatedPrefixTokenCap: bigint;
}

export interface C4RepeatedPrefixAllowance {
  totalInputTokenCapacity: bigint;
  repeatedPrefixTokenAllowance: bigint;
  segmentAllowances: readonly C4SegmentPrefixAllowance[];
}

export type C4RepeatedPrefixAllowanceResult =
  | { status: "allocated"; allowance: C4RepeatedPrefixAllowance }
  | { status: "disabled"; error: C4AllocationError };

export type C4CacheClass = "hit" | "creation" | "refresh";
export type C4JointCacheClass = "ordinary" | C4CacheClass;

export interface C4CacheClassAssumption {
  class: C4CacheClass;
  requestCount: number;
  prefixTokenCount: string;
  writeDuration?: string;
}

export interface C4CacheSegmentForecast {
  segmentId: C4RouteSegmentId;
  classes: readonly C4CacheClassAssumption[];
}

export interface C4CacheForecastProfile {
  workloadId: string;
  source: "observed" | "user_assumption";
  segments: readonly C4CacheSegmentForecast[];
}

export interface C4JointBatchCacheCell {
  class: C4JointCacheClass;
  batchEligible: boolean;
  requestCount: number;
  prefixTokenCount: string;
}

export interface C4JointBatchCacheCrossTab {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  cells: readonly C4JointBatchCacheCell[];
}

export type C4AllocationErrorCode =
  | "c4_allocation_input_invalid"
  | "c4_route_input_invalid"
  | "c4_route_reconciliation_failed"
  | "c4_route_segment_duplicate"
  | "c4_route_segment_mismatch"
  | "c4_route_volume_mismatch"
  | "c4_cache_forecast_missing"
  | "c4_cache_class_missing"
  | "c4_cache_class_duplicate"
  | "c4_cache_capacity_exceeded"
  | "c4_cache_token_allowance_exceeded"
  | "c4_joint_cross_tab_missing"
  | "c4_joint_cell_duplicate"
  | "c4_joint_reconciliation_failed";

export interface C4AllocationError {
  code: C4AllocationErrorCode;
  message: string;
  workloadId?: string;
  segmentId?: C4RouteSegmentId;
}

export type C4CacheForecastValidationResult =
  | { status: "valid"; workloadId: string; segments: readonly { segmentId: C4RouteSegmentId; classes: readonly C4CacheClassAssumption[] }[] }
  | { status: "disabled"; error: C4AllocationError };

export type C4JointCrossTabValidationResult =
  | { status: "valid"; workloadId: string; segmentId: C4RouteSegmentId; cells: readonly C4JointBatchCacheCell[] }
  | { status: "disabled"; error: C4AllocationError };

export type C4JointCrossTabSetValidationResult =
  | { status: "valid"; workloadId: string; segments: readonly { segmentId: C4RouteSegmentId; cells: readonly C4JointBatchCacheCell[] }[] }
  | { status: "disabled"; error: C4AllocationError };

export interface C4WorkloadCalculationResult {
  workloadId: string;
  c1BaselineCostCents: bigint;
  c3RoutedCostCents: bigint;
  c4CostCents: bigint;
  incrementalSavingsCents: bigint;
  totalSavingsCents: bigint;
  segments: readonly C4RouteSegment[];
}

/** Public future result contract; C4.1 does not calculate prices or produce this result yet. */
export interface C4CalculationResult {
  status: "success";
  selectedPlan: "c3" | "c4";
  c1BaselineCostCents: bigint;
  c3RoutedCostCents: bigint;
  selectedCostCents: bigint;
  incrementalSavingsCents: bigint;
  totalSavingsCents: bigint;
  workloadResults: readonly C4WorkloadCalculationResult[];
  warnings: readonly C4Warning[];
}

export type C4AlternativeType = "batch_only" | "cache_only" | "batch_cache";
export type C4CostClass = C4JointCacheClass | "output";

export interface C4CostAllocation {
  chargeClass: C4CostClass;
  batchEligible: boolean;
  requestCount: bigint;
  inputTokenCount: bigint;
  outputTokenCount: bigint;
  inputRate?: import("@/lib/cost-engine/types").ExactDecimalPrice;
  outputRate?: import("@/lib/cost-engine/types").ExactDecimalPrice;
  inputCostCents: bigint;
  outputCostCents: bigint;
  evidenceIds: readonly string[];
}

export interface C4CalculatedSegmentCost {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  requestCount: bigint;
  status: "calculated" | "skipped";
  reason?: string;
  batchEligibleRequestCount: bigint;
  standardRequestCount: bigint;
  allocations: readonly C4CostAllocation[];
  inputCostCents: bigint;
  outputCostCents: bigint;
  storageCostCents: bigint;
  reconciliationAdjustmentCents: bigint;
  totalCostCents: bigint;
  c3CostCents: bigint;
  standardEvidence?: C4StandardPricingReference;
  evidenceIds: readonly string[];
  warnings: readonly C4Warning[];
}

export interface C4DisabledSegmentCost {
  workloadId: string;
  segmentId: C4RouteSegmentId;
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity?: string;
  requestCount: bigint;
  status: "disabled";
  reason: string;
  c3CostCents: bigint;
  warnings: readonly C4Warning[];
}

export type C4SegmentAlternativeCost = C4CalculatedSegmentCost | C4DisabledSegmentCost;

export interface C4WorkloadAlternativeCost {
  workloadId: string;
  status: "calculated" | "disabled";
  c1BaselineCostCents: bigint;
  c3RoutedCostCents: bigint;
  alternativeCostCents?: bigint;
  incrementalSavingsCents?: bigint;
  totalSavingsCents?: bigint;
  segments: readonly C4SegmentAlternativeCost[];
  warnings: readonly C4Warning[];
}

export interface C4AlternativeCostResult {
  alternative: C4AlternativeType;
  status: "calculated" | "disabled";
  c1BaselineCostCents: bigint;
  c3RoutedCostCents: bigint;
  alternativeCostCents?: bigint;
  incrementalSavingsCents?: bigint;
  totalSavingsCents?: bigint;
  workloadResults: readonly C4WorkloadAlternativeCost[];
  warnings: readonly C4Warning[];
}

export type C4PhaseBCalculationResult =
  | {
      status: "calculated";
      c1BaselineCostCents: bigint;
      c3RoutedCostCents: bigint;
      alternatives: readonly C4AlternativeCostResult[];
      warnings: readonly C4Warning[];
    }
  | { status: "disabled"; reason: string; warnings: readonly C4Warning[] };
