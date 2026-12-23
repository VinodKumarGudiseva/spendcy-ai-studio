import { z } from "zod";

export const AIProviderIdSchema = z.enum([
  "openai",
  "anthropic",
  "google-gemini",
  "mistral",
  "deepseek",
  "groq",
  "together",
]);

export const TaskTypeSchema = z.enum([
  "chat",
  "classification_extraction",
  "summarization",
  "code_generation",
  "rag_qa",
  "agentic_multi_step",
]);

export const QualityRequirementSchema = z.enum([
  "must_stay_frontier",
  "good_enough",
  "cheapest_that_works",
]);

export const ModelTierSchema = z.enum([
  "flagship",
  "mid-tier",
  "economical",
]);

export const ModelCapabilitySupportSchema = z.enum([
  "supported",
  "unsupported",
  "unverified",
]);

export const ModelCapabilitiesSchema = z.object({
  promptCaching: ModelCapabilitySupportSchema,
  batchProcessing: ModelCapabilitySupportSchema,
});

export const ModelVerificationStatusSchema = z.enum([
  "verified",
  "provisional",
  "unverified",
]);

export const ModelLifecycleStatusSchema = z.enum([
  "active",
  "preview",
  "deprecated",
]);

export const TierEvidenceStatusSchema = z.enum([
  "verified",
  "provisional",
  "unverified",
]);

export const CacheWritePricingSchema = z.object({
  ratePerMillionTokens: z
    .number()
    .finite("Cache-write price must be finite.")
    .positive("Cache-write price must be greater than zero."),
  duration: z.string().trim().min(1).optional(),
  condition: z.string().trim().min(1).optional(),
});

export const ZeroPricingFieldSchema = z.enum([
  "inputPerMillionTokens",
  "outputPerMillionTokens",
  "cachedInputPerMillionTokens",
  "batchInputPerMillionTokens",
  "batchOutputPerMillionTokens",
  "cacheWriteInput",
]);

function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

export const DocumentedZeroPricingEvidenceSchema = z
  .object({
    providerId: AIProviderIdSchema,
    appliesTo: z.array(ZeroPricingFieldSchema).min(1),
    sourceUrl: z
      .string()
      .trim()
      .url("Zero-pricing source URL must be valid.")
      .refine(
        (value) => {
          try {
            return new URL(value).protocol === "https:";
          } catch {
            return false;
          }
        },
        "Zero-pricing source URL must use HTTPS.",
      ),
    effectiveAt: z
      .string()
      .trim()
      .refine(
        (value) =>
          value === "unavailable" ||
          isValidIsoCalendarDate(value),
        "Zero-pricing effective date must be ISO-formatted or unavailable.",
      ),
    lastVerifiedAt: z
      .string()
      .trim()
      .refine(
        isValidIsoCalendarDate,
        "Zero-pricing verification date must be a valid ISO 8601 calendar date.",
      ),
    description: z
      .string()
      .trim()
      .min(1, "Zero-pricing evidence description is required."),
  })
  .superRefine((evidence, context) => {
    const officialHosts: Record<z.infer<typeof AIProviderIdSchema>, readonly string[]> =
      {
        openai: ["developers.openai.com", "platform.openai.com"],
        anthropic: ["platform.claude.com", "claude.com"],
        "google-gemini": ["ai.google.dev", "aistudio.google.com"],
        mistral: ["docs.mistral.ai", "mistral.ai"],
        deepseek: ["api-docs.deepseek.com"],
        groq: ["console.groq.com", "groq.com"],
        together: ["docs.together.ai", "www.together.ai", "together.ai"],
      };

    let hostname = "";
    try {
      hostname = new URL(evidence.sourceUrl).hostname.toLowerCase();
    } catch {
      context.addIssue({
        code: "custom",
        message: "Zero-pricing source URL is malformed.",
        path: ["sourceUrl"],
      });
      return;
    }

    if (!officialHosts[evidence.providerId].includes(hostname)) {
      context.addIssue({
        code: "custom",
        message:
          "Zero-pricing evidence must come from the relevant provider's official documentation domain.",
        path: ["sourceUrl"],
      });
    }
  });

export const ModelPricingVariantSchema = z.object({
  label: z.string().trim().min(1),
  serviceTier: z.string().trim().min(1).optional(),
  contextLengthMinTokens: z.number().int().nonnegative().optional(),
  contextLengthMaxTokens: z.number().int().positive().optional(),
  region: z.string().trim().min(1).optional(),
  peakOrOffPeak: z.enum(["peak", "off-peak"]).optional(),
  inputPerMillionTokens: z.number().finite().nonnegative().optional(),
  outputPerMillionTokens: z.number().finite().nonnegative().optional(),
  cachedInputPerMillionTokens: z.number().finite().nonnegative().optional(),
  cacheWriteInputPricing: z
    .array(CacheWritePricingSchema)
    .readonly()
    .optional(),
  batchInputPerMillionTokens: z.number().finite().nonnegative().optional(),
  batchOutputPerMillionTokens: z.number().finite().nonnegative().optional(),
  condition: z.string().trim().min(1).optional(),
  effectiveAt: z
    .string()
    .trim()
    .refine(
      (value) =>
        value === "unavailable" ||
        isValidIsoCalendarDate(value),
      "Effective date must be ISO-formatted or unavailable.",
    ),
  priceCheckedAt: z
    .string()
    .trim()
    .refine(
      isValidIsoCalendarDate,
      "Price checked date must be a valid ISO 8601 calendar date.",
    )
    .optional(),
  providerEffectiveAt: z
    .string()
    .trim()
    .refine(
      (value) =>
        value === "unavailable" ||
        isValidIsoCalendarDate(value),
      "Provider effective date must be ISO-formatted or unavailable.",
    )
    .optional(),
  sourceUrl: z.string().trim().url(),
  lastVerifiedAt: z
    .string()
    .trim()
    .refine(
      isValidIsoCalendarDate,
      "Variant last verified date must be a valid ISO 8601 calendar date.",
    ),
  documentedZeroPricingEvidence: z
    .array(DocumentedZeroPricingEvidenceSchema)
    .readonly()
    .optional(),
}).superRefine((pricing, context) => {
  const zeroFields: Array<{
    field: ZeroPricingField;
    value: number | undefined;
  }> = [
    { field: "inputPerMillionTokens", value: pricing.inputPerMillionTokens },
    { field: "outputPerMillionTokens", value: pricing.outputPerMillionTokens },
    { field: "cachedInputPerMillionTokens", value: pricing.cachedInputPerMillionTokens },
    { field: "batchInputPerMillionTokens", value: pricing.batchInputPerMillionTokens },
    { field: "batchOutputPerMillionTokens", value: pricing.batchOutputPerMillionTokens },
  ];

  for (const { field, value } of zeroFields) {
    if (value !== 0) continue;
    const evidence = pricing.documentedZeroPricingEvidence?.some((item) =>
      item.appliesTo.includes(field),
    );
    if (!evidence) {
      context.addIssue({
        code: "custom",
        message: `Zero value for ${field} requires documented zero-pricing evidence.`,
        path: [field],
      });
    }
  }
});

export const ModelPricingSchema = z.object({
  currency: z.literal("USD"),
  unit: z.literal("USD_PER_MILLION_TOKENS"),
  inputPerMillionTokens: z
    .number()
    .finite("Input price must be finite.")
    .nonnegative("Input price cannot be negative."),
  outputPerMillionTokens: z
    .number()
    .finite("Output price must be finite.")
    .nonnegative("Output price cannot be negative."),
  cachedInputPerMillionTokens: z
    .number()
    .finite("Cached input price must be finite.")
    .nonnegative("Cached input price cannot be negative.")
    .optional(),
  cacheWriteInputPricing: z
    .array(CacheWritePricingSchema)
    .readonly()
    .optional(),
  batchInputPerMillionTokens: z
    .number()
    .finite("Batch input price must be finite.")
    .nonnegative("Batch input price cannot be negative.")
    .optional(),
  batchOutputPerMillionTokens: z
    .number()
    .finite("Batch output price must be finite.")
    .nonnegative("Batch output price cannot be negative.")
    .optional(),
  billingVariants: z.array(ModelPricingVariantSchema).readonly().optional(),
  effectiveAt: z
    .string()
    .trim()
    .refine(
      (value) =>
        value === "unavailable" ||
        isValidIsoCalendarDate(value),
      "Effective date must be ISO-formatted or unavailable.",
    ),
  priceCheckedAt: z
    .string()
    .trim()
    .refine(
      isValidIsoCalendarDate,
      "Price checked date must be a valid ISO 8601 calendar date.",
    ),
  providerEffectiveAt: z
    .string()
    .trim()
    .refine(
      (value) =>
        value === "unavailable" ||
        isValidIsoCalendarDate(value),
      "Provider effective date must be ISO-formatted or unavailable.",
    ),
  sourceUrl: z
    .string()
    .trim()
    .url("Official pricing source URL must be valid."),
  lastVerifiedAt: z
    .string()
    .trim()
    .refine(
      isValidIsoCalendarDate,
      "Last verified date must be a valid ISO 8601 calendar date.",
    ),
  documentedZeroPricingEvidence: z
    .array(DocumentedZeroPricingEvidenceSchema)
    .readonly()
    .optional(),
}).superRefine((pricing, context) => {
  const zeroFields: Array<{
    field: ZeroPricingField;
    value: number | undefined;
  }> = [
    { field: "inputPerMillionTokens", value: pricing.inputPerMillionTokens },
    { field: "outputPerMillionTokens", value: pricing.outputPerMillionTokens },
    { field: "cachedInputPerMillionTokens", value: pricing.cachedInputPerMillionTokens },
    { field: "batchInputPerMillionTokens", value: pricing.batchInputPerMillionTokens },
    { field: "batchOutputPerMillionTokens", value: pricing.batchOutputPerMillionTokens },
  ];

  for (const { field, value } of zeroFields) {
    if (value !== 0) continue;
    const evidence = pricing.documentedZeroPricingEvidence?.some((item) =>
      item.appliesTo.includes(field),
    );
    if (!evidence) {
      context.addIssue({
        code: "custom",
        message: `Zero value for ${field} requires documented zero-pricing evidence.`,
        path: [field],
      });
    }
  }
});

export const AIModelSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Model ID is required.")
    .max(150, "Model ID cannot exceed 150 characters."),
  providerId: AIProviderIdSchema,
  upstreamCreator: z.string().trim().min(1).optional(),
  name: z
    .string()
    .trim()
    .min(1, "Model name is required.")
    .max(200, "Model name cannot exceed 200 characters."),
  tier: ModelTierSchema,
  capabilities: ModelCapabilitiesSchema,
  contextWindowTokens: z
    .number()
    .int("Context window must be a safe integer.")
    .safe("Context window must be a safe integer.")
    .positive("Context window must be greater than 0.")
    .optional(),
  pricing: ModelPricingSchema,
  supportsPromptCaching: z.boolean().optional(),
  supportsBatchProcessing: z.boolean().optional(),
  lifecycleStatus: ModelLifecycleStatusSchema,
  verificationStatus: ModelVerificationStatusSchema,
  tierEvidenceStatus: TierEvidenceStatusSchema.default("unverified"),
  verificationNotes: z.string().trim().min(1).optional(),
  deprecatedAt: z.string().trim().min(1).optional(),
});

const percentageSchema = z
  .number()
  .int("Percentage must be an integer.")
  .min(0, "Percentage cannot be less than 0.")
  .max(100, "Percentage cannot exceed 100.");

export const WorkloadLineSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Workload ID is required.")
    .max(128, "Workload ID cannot exceed 128 characters."),
  name: z
    .string()
    .trim()
    .min(1, "Workload name is required.")
    .max(120, "Workload name cannot exceed 120 characters."),
  providerId: AIProviderIdSchema,
  modelId: z
    .string()
    .trim()
    .min(1, "Model identifier is required.")
    .max(150, "Model identifier cannot exceed 150 characters."),
  monthlyRequestVolume: z
    .number()
    .int("Monthly request volume must be a safe integer.")
    .safe("Monthly request volume must be a safe integer.")
    .positive("Monthly request volume must be greater than 0.")
    // Application validation limit; not a provider or model constraint.
    .max(1_000_000_000, "Monthly request volume cannot exceed 1 billion."),
  averageInputTokensPerRequest: z
    .number()
    .int("Average input tokens must be a safe integer.")
    .safe("Average input tokens must be a safe integer.")
    .positive("Average input tokens must be greater than 0.")
    // Application validation limit; not a provider or model context constraint.
    .max(10_000_000, "Average input tokens cannot exceed 10 million."),
  averageOutputTokensPerRequest: z
    .number()
    .int("Average output tokens must be a safe integer.")
    .safe("Average output tokens must be a safe integer.")
    .nonnegative("Average output tokens cannot be less than 0.")
    // Application validation limit; not a provider or model context constraint.
    .max(10_000_000, "Average output tokens cannot exceed 10 million."),
  taskType: TaskTypeSchema,
  qualityRequirement: QualityRequirementSchema,
  repeatedInputPrefixSharePercent: percentageSchema,
  batchEligibleSharePercent: percentageSchema,
  canWaitUpTo24hSharePercent: percentageSchema.default(0),
});

export const WorkloadCollectionSchema = z
  .array(WorkloadLineSchema)
  // Application validation limits; not provider or model constraints.
  .min(1, "At least one workload line is required.")
  .max(1000, "A workload collection cannot contain more than 1000 lines.")
  .superRefine((workloads, context) => {
    const seenIds = new Map<string, number>();

    workloads.forEach((workload, index) => {
      const normalizedId = workload.id.toLowerCase();

      if (seenIds.has(normalizedId)) {
        context.addIssue({
          code: "custom",
          message: "Workload IDs must be unique.",
          path: [index, "id"],
        });
      } else {
        seenIds.set(normalizedId, index);
      }
    });
  });

export const WorkloadInputSchema = z.object({
  workloads: WorkloadCollectionSchema,
});
const draftPercentageSchema = z
  .number()
  .int()
  .min(0)
  .max(100)
  .nullable()
  .optional();

export const WorkloadDraftRowSchema = z.object({
  id: z.string().max(128).optional(),
  name: z.string().max(120).optional(),
  providerId: z.union([AIProviderIdSchema, z.literal("")]).optional(),
  modelId: z.string().max(150).optional(),

  monthlyRequestVolume: z
    .number()
    .int()
    .safe()
    .positive()
    .max(1_000_000_000)
    .nullable()
    .optional(),

  averageInputTokensPerRequest: z
    .number()
    .int()
    .safe()
    .positive()
    .max(10_000_000)
    .nullable()
    .optional(),

  averageOutputTokensPerRequest: z
    .number()
    .int()
    .safe()
    .nonnegative()
    .max(10_000_000)
    .nullable()
    .optional(),

  taskType: TaskTypeSchema.optional(),
  qualityRequirement: QualityRequirementSchema.optional(),

  repeatedInputPrefixSharePercent: draftPercentageSchema,
  batchEligibleSharePercent: draftPercentageSchema,
  canWaitUpTo24hSharePercent: draftPercentageSchema,
});

export const WorkloadDraftInputSchema = z.object({
  workloads: z.array(WorkloadDraftRowSchema).max(1000),
});
export type TaskType = z.infer<typeof TaskTypeSchema>;
export type QualityRequirement = z.infer<typeof QualityRequirementSchema>;
export type AIProviderId = z.infer<typeof AIProviderIdSchema>;
export type ModelTier = z.infer<typeof ModelTierSchema>;
export type ModelCapabilitySupport = z.infer<
  typeof ModelCapabilitySupportSchema
>;
export type ModelVerificationStatus = z.infer<
  typeof ModelVerificationStatusSchema
>;
export type ModelCapabilities = z.infer<typeof ModelCapabilitiesSchema>;
export type CacheWritePricing = z.infer<typeof CacheWritePricingSchema>;
export type ZeroPricingField = z.infer<typeof ZeroPricingFieldSchema>;
export type DocumentedZeroPricingEvidence = z.infer<
  typeof DocumentedZeroPricingEvidenceSchema
>;
export type ModelPricingVariant = z.infer<
  typeof ModelPricingVariantSchema
>;
export type ModelPricing = z.infer<typeof ModelPricingSchema>;
export type AIModel = z.infer<typeof AIModelSchema>;
export type WorkloadLineInput = z.infer<typeof WorkloadLineSchema>;
export type WorkloadCollectionInput = z.infer<
  typeof WorkloadCollectionSchema
>;
export type WorkloadInput = z.infer<typeof WorkloadInputSchema>;
