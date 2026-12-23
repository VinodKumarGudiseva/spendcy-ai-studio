export {
  calculateBaselineCost,
  calculateBaselineLine,
} from "@/lib/cost-engine/baseline";
export {
  resolveBaselineModel,
  resolveStandardBillingVariant,
} from "@/lib/cost-engine/billing-resolution";
export {
  formatUsdFromCents,
  parseSupportedCataloguePrice,
  roundUsdToCents,
  validateZeroPricingEvidence,
} from "@/lib/cost-engine/decimal";
export {
  BillingVariantSelectionSchema,
  type BaselineCalculationInput,
  type BaselineCalculationResult,
  type BaselineLineResult,
  type BaselineAggregateResult,
  type BillingVariantSelection,
  type BaselineError,
  type BaselineWarning,
} from "@/lib/cost-engine/types";
export {
  METERLINE_DISCOUNT_PERCENT,
  calculateMeterlineDiscountCents,
  optimizeWorkloads,
  type MeterlineCommittedCapacityConfig,
  type OptimizationAggregateResult,
  type OptimizationC2Context,
  type OptimizationC4Config,
  type OptimizationCandidateSpec,
  type OptimizationContextProfileEntry,
  type OptimizationDowngradePlan,
  type OptimizationError,
  type OptimizationErrorCode,
  type OptimizationLever,
  type OptimizationPipelineInput,
  type OptimizationPipelineResult,
  type OptimizationRejection,
  type OptimizationSavingsBreakdown,
  type OptimizationWarning,
  type OptimizationWarningCode,
  type WorkloadModelConfiguration,
  type WorkloadOptimizationResult,
  type WorkloadPhaseOutcomes,
  type WorkloadRecommendedConfiguration,
} from "@/lib/cost-engine/optimization";
