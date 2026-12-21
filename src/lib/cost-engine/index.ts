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
