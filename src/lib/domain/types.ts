export type AIProviderId =
  | "openai"
  | "anthropic"
  | "google-gemini"
  | "mistral"
  | "deepseek"
  | "groq"
  | "together";

export interface AIProvider {
  id: AIProviderId;
  name: string;
  officialDocumentationUrl?: string;
}

export type ModelTier = "flagship" | "mid-tier" | "economical";

export type ModelVerificationStatus =
  | "verified"
  | "provisional"
  | "unverified";

export type ModelLifecycleStatus = "active" | "preview" | "deprecated";

export type TierEvidenceStatus =
  | "verified"
  | "provisional"
  | "unverified";

export type ModelCapabilitySupport =
  | "supported"
  | "unsupported"
  | "unverified";

export interface ModelCapabilities {
  promptCaching: ModelCapabilitySupport;
  batchProcessing: ModelCapabilitySupport;
}

export interface CacheWritePricing {
  ratePerMillionTokens: number;
  duration?: string;
  condition?: string;
}

export type ZeroPricingField =
  | "inputPerMillionTokens"
  | "outputPerMillionTokens"
  | "cachedInputPerMillionTokens"
  | "batchInputPerMillionTokens"
  | "batchOutputPerMillionTokens"
  | "cacheWriteInput";

export interface DocumentedZeroPricingEvidence {
  providerId: AIProviderId;
  appliesTo: ReadonlyArray<ZeroPricingField>;
  sourceUrl: string;
  effectiveAt: string | "unavailable";
  lastVerifiedAt: string;
  description: string;
}

export interface ModelPricingVariant {
  label: string;
  serviceTier?: string;
  contextLengthMinTokens?: number;
  contextLengthMaxTokens?: number;
  region?: string;
  peakOrOffPeak?: "peak" | "off-peak";
  inputPerMillionTokens?: number;
  outputPerMillionTokens?: number;
  cachedInputPerMillionTokens?: number;
  cacheWriteInputPricing?: ReadonlyArray<CacheWritePricing>;
  batchInputPerMillionTokens?: number;
  batchOutputPerMillionTokens?: number;
  condition?: string;
  effectiveAt: string | "unavailable";
  priceCheckedAt?: string;
  providerEffectiveAt?: string | "unavailable";
  sourceUrl: string;
  lastVerifiedAt: string;
  documentedZeroPricingEvidence?: ReadonlyArray<DocumentedZeroPricingEvidence>;
}

export interface ModelPricing {
  /** All platform prices are represented in US dollars. */
  currency: "USD";
  /** Input and output prices, including optional cached/batch prices, are USD per million tokens. */
  unit: "USD_PER_MILLION_TOKENS";
  inputPerMillionTokens: number;
  outputPerMillionTokens: number;
  cachedInputPerMillionTokens?: number;
  cacheWriteInputPricing?: ReadonlyArray<CacheWritePricing>;
  batchInputPerMillionTokens?: number;
  batchOutputPerMillionTokens?: number;
  billingVariants?: ReadonlyArray<ModelPricingVariant>;
  effectiveAt: string | "unavailable";
  /** Date Spendcy checked the provider source, in ISO 8601 format. */
  priceCheckedAt?: string;
  /** Provider-documented effective date, or unavailable when the provider does not publish one. */
  providerEffectiveAt?: string | "unavailable";
  sourceUrl: string;
  lastVerifiedAt: string;
  documentedZeroPricingEvidence?: ReadonlyArray<DocumentedZeroPricingEvidence>;
}

export interface AIModel {
  id: string;
  providerId: AIProviderId;
  upstreamCreator?: string;
  name: string;
  tier: ModelTier;
  capabilities: ModelCapabilities;
  contextWindowTokens?: number;
  pricing: ModelPricing;
  supportsPromptCaching?: boolean;
  supportsBatchProcessing?: boolean;
  lifecycleStatus: ModelLifecycleStatus;
  verificationStatus: ModelVerificationStatus;
  tierEvidenceStatus?: TierEvidenceStatus;
  verificationNotes?: string;
  deprecatedAt?: string;
}

export type TaskType =
  | "chat"
  | "classification_extraction"
  | "summarization"
  | "code_generation"
  | "rag_qa"
  | "agentic_multi_step";

export type QualityRequirement =
  | "must_stay_frontier"
  | "good_enough"
  | "cheapest_that_works";

export interface WorkloadLine {
  id: string;
  name: string;
  providerId: AIProviderId;
  modelId: string;
  monthlyRequestVolume: number;
  averageInputTokensPerRequest: number;
  averageOutputTokensPerRequest: number;
  taskType: TaskType;
  qualityRequirement: QualityRequirement;
  repeatedInputPrefixSharePercent: number;
  batchEligibleSharePercent: number;
  /**
   * Percentage of monthly requests (0–100 integer) that can wait up to 24 hours.
   * Distinct from `batchEligibleSharePercent`; defaults to 0 when omitted in WorkloadLineSchema.
   */
  canWaitUpTo24hSharePercent?: number;
}

export type OptimizationStrategy =
  | "model_downgrade"
  | "prompt_caching"
  | "batch_processing"
  | "model_routing"
  | "prompt_compression"
  | "none";

export interface CostBreakdown {
  inputCost: number;
  outputCost: number;
  cachedInputCost: number;
  batchDiscountCost: number;
  totalCost: number;
  currency: "USD";
}

export interface CostCalculationResult {
  workloadId: string;
  modelId: string;
  calculationVersion: string;
  monthlyRequestVolume: number;
  monthlyInputTokens: number;
  monthlyOutputTokens: number;
  cost: CostBreakdown;
  assumptions: ReadonlyArray<{
    key: string;
    value: string | number | boolean;
  }>;
}

export interface ModelRecommendation {
  workloadId: string;
  recommendedModelId: string;
  baselineModelId: string;
  estimatedMonthlyCost: number;
  estimatedMonthlySavings: number;
  savingsPercent: number;
  currency: "USD";
  qualityRequirement: QualityRequirement;
  strategies: ReadonlyArray<OptimizationStrategy>;
  rationale: string;
  confidence: "low" | "medium" | "high";
}

export type PublicReportStatus = "draft" | "published" | "expired";

export interface PublicReport {
  id: string;
  slug: string;
  title: string;
  status: PublicReportStatus;
  workloadIds: ReadonlyArray<string>;
  calculationResults: ReadonlyArray<CostCalculationResult>;
  recommendations: ReadonlyArray<ModelRecommendation>;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string;
  sharePasswordProtected: boolean;
}

export interface Lead {
  id: string;
  name?: string;
  email: string;
  company?: string;
  reportId?: string;
  source: "public_report" | "landing_page" | "direct";
  consentGiven: boolean;
  createdAt: string;
}
