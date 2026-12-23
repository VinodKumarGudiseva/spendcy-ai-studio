import { z } from "zod";
import {
  AIProviderIdSchema,
  QualityRequirementSchema,
  TaskTypeSchema,
  type WorkloadInput,
  type WorkloadLineInput,
} from "@/lib/validation/workloads";
import { INTAKE_LIMITS } from "@/lib/ai/intake-config";

export const EXTRACTABLE_WORKLOAD_FIELDS = [
  "name",
  "providerId",
  "modelId",
  "monthlyRequestVolume",
  "averageInputTokensPerRequest",
  "averageOutputTokensPerRequest",
  "taskType",
  "qualityRequirement",
  "repeatedInputPrefixSharePercent",
  "batchEligibleSharePercent",
  "canWaitUpTo24hSharePercent",
] as const;

export type ExtractableWorkloadField =
  (typeof EXTRACTABLE_WORKLOAD_FIELDS)[number];

export const FieldSourceSchema = z.enum([
  "user_provided",
  "inferred",
  "missing",
]);

export type FieldSource = z.infer<typeof FieldSourceSchema>;

export const FieldProvenanceItemSchema = z
  .object({
    field: z.enum(EXTRACTABLE_WORKLOAD_FIELDS),
    source: FieldSourceSchema,
    note: z.string().trim().min(1).max(240),
  })
  .strict();

export type FieldProvenanceItem = z.infer<typeof FieldProvenanceItemSchema>;

export const IntakeRequestSchema = z
  .object({
    description: z
      .string({ message: "Description must be a string." })
      .trim()
      .min(1, "Please provide a plain-English description of your AI workloads.")
      .max(
        INTAKE_LIMITS.maxDescriptionChars,
        `Description cannot exceed ${INTAKE_LIMITS.maxDescriptionChars.toLocaleString("en-US")} characters.`,
      ),
  })
  .strict();

export type IntakeRequest = z.infer<typeof IntakeRequestSchema>;

const NullableIntSchema = z.number().int().safe().nullable();
const NullablePercentSchema = z.number().int().min(0).max(100).nullable();

/**
 * Raw structured output schema validated immediately after JSON.parse() of Gemini output.
 * Intentionally forbids extra fields (no prices, no savings, no IDs, no recommendations).
 * Essential numeric fields (monthlyRequestVolume, averageInputTokensPerRequest,
 * averageOutputTokensPerRequest) may be null so the model never fabricates missing data.
 */
export const ExtractedWorkloadDraftSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    providerId: z.string().trim().min(1).max(64),
    modelId: z.string().trim().min(1).max(150),
    monthlyRequestVolume: NullableIntSchema,
    averageInputTokensPerRequest: NullableIntSchema,
    averageOutputTokensPerRequest: NullableIntSchema,
    taskType: TaskTypeSchema.nullable(),
    qualityRequirement: QualityRequirementSchema.nullable(),
    repeatedInputPrefixSharePercent: NullablePercentSchema,
    batchEligibleSharePercent: NullablePercentSchema,
    canWaitUpTo24hSharePercent: NullablePercentSchema,
    fieldProvenance: z.array(FieldProvenanceItemSchema).max(20),
  })
  .strict();

export const ExtractedEnvelopeSchema = z
  .object({
    workloads: z
      .array(ExtractedWorkloadDraftSchema)
      .max(
        INTAKE_LIMITS.maxWorkloadLines,
        `Extraction is limited to ${INTAKE_LIMITS.maxWorkloadLines} workload lines per request.`,
      ),
    warnings: z.array(z.string().trim().min(1).max(300)).max(25),
  })
  .strict();

export type ExtractedWorkloadDraft = z.infer<typeof ExtractedWorkloadDraftSchema>;
export type ExtractedEnvelope = z.infer<typeof ExtractedEnvelopeSchema>;

/**
 * Standard lowercase JSON Schema passed to `@google/genai` `response_format`
 * inside `ai.interactions.create()`. Mirrors `ExtractedEnvelopeSchema` exactly.
 */
export const EXTRACTION_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    workloads: {
      type: "array",
      description:
        "Extracted workload definitions (maximum 20 items). Never invent volumes or token counts; emit null when not stated.",
      items: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "Concise human label for the workload (1-120 chars).",
          },
          providerId: {
            type: "string",
            description:
              "Exact providerId from the allowed Spendcy catalogue list.",
            enum: [...AIProviderIdSchema.options],
          },
          modelId: {
            type: "string",
            description:
              "Exact modelId belonging to providerId from the allowed Spendcy catalogue list.",
          },
          monthlyRequestVolume: {
            type: ["integer", "null"],
            description:
              "Monthly request count stated by the user, or null if missing. Do not guess.",
          },
          averageInputTokensPerRequest: {
            type: ["integer", "null"],
            description:
              "Average input tokens per request stated by the user, or null if missing. Do not guess.",
          },
          averageOutputTokensPerRequest: {
            type: ["integer", "null"],
            description:
              "Average output tokens per request stated by the user, or null if missing. Do not guess.",
          },
          taskType: {
            type: ["string", "null"],
            enum: [...TaskTypeSchema.options, null],
            description: "Closest matching taskType, or null if unclear.",
          },
          qualityRequirement: {
            type: ["string", "null"],
            enum: [...QualityRequirementSchema.options, null],
            description: "Quality sensitivity stated or clearly implied, or null if unclear.",
          },
          repeatedInputPrefixSharePercent: {
            type: ["integer", "null"],
            description:
              "Integer 0-100 share of input tokens that repeat across requests, or null if unstated.",
          },
          batchEligibleSharePercent: {
            type: ["integer", "null"],
            description:
              "Integer 0-100 share of requests compatible with async batch APIs, or null if unstated. Never derive from canWaitUpTo24hSharePercent.",
          },
          canWaitUpTo24hSharePercent: {
            type: ["integer", "null"],
            description:
              "Integer 0-100 share of requests that can tolerate up to a 24-hour delay, or null if unstated. Never derive from batchEligibleSharePercent.",
          },
          fieldProvenance: {
            type: "array",
            description:
              "One entry per field indicating whether the value was user_provided, inferred, or missing, with a brief explanation.",
            items: {
              type: "object",
              properties: {
                field: {
                  type: "string",
                  enum: [...EXTRACTABLE_WORKLOAD_FIELDS],
                },
                source: {
                  type: "string",
                  enum: ["user_provided", "inferred", "missing"],
                },
                note: {
                  type: "string",
                  description: "Short plain-English explanation (max 240 chars).",
                },
              },
              required: ["field", "source", "note"],
            },
          },
        },
        required: [
          "name",
          "providerId",
          "modelId",
          "monthlyRequestVolume",
          "averageInputTokensPerRequest",
          "averageOutputTokensPerRequest",
          "taskType",
          "qualityRequirement",
          "repeatedInputPrefixSharePercent",
          "batchEligibleSharePercent",
          "canWaitUpTo24hSharePercent",
          "fieldProvenance",
        ],
      },
    },
    warnings: {
      type: "array",
      description:
        "Plain-English review warnings for ambiguities, missing essential numbers, or unmapped details.",
      items: { type: "string" },
    },
  },
  required: ["workloads", "warnings"],
} as const;

export interface IntakeFieldNotice {
  readonly field: ExtractableWorkloadField;
  readonly reason: string;
}

export interface IntakeReviewWarning {
  readonly code:
    | "missing_essential_field"
    | "inferred_field_applied"
    | "no_workloads_found"
    | "model_warning"
    | "schema_validation_warning";
  readonly workloadId?: string;
  readonly field?: ExtractableWorkloadField;
  readonly message: string;
}

export interface IntakeNullableWorkload {
  readonly id: string;
  readonly name: string;
  readonly providerId: WorkloadLineInput["providerId"];
  readonly modelId: string;
  readonly monthlyRequestVolume: number | null;
  readonly averageInputTokensPerRequest: number | null;
  readonly averageOutputTokensPerRequest: number | null;
  readonly taskType: WorkloadLineInput["taskType"];
  readonly qualityRequirement: WorkloadLineInput["qualityRequirement"];
  readonly repeatedInputPrefixSharePercent: number;
  readonly batchEligibleSharePercent: number;
  readonly canWaitUpTo24hSharePercent: number;
}

export interface IntakeWorkloadReviewItem {
  readonly id: string;
  readonly workload: IntakeNullableWorkload;
  readonly schemaValid: boolean;
  readonly validationErrors: ReadonlyArray<{
    readonly field: string;
    readonly message: string;
  }>;
  readonly fieldProvenance: Readonly<
    Record<
      ExtractableWorkloadField,
      { readonly source: FieldSource; readonly note: string }
    >
  >;
  readonly inferredFields: ReadonlyArray<IntakeFieldNotice>;
  readonly missingFields: ReadonlyArray<IntakeFieldNotice>;
}

export type IntakeUsageStatus =
  | "complete"
  | "incomplete"
  | "inconsistent"
  | "missing";

export interface IntakeUsageSummary {
  readonly model: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly thoughtTokens: number | null;
  readonly totalTokens?: number | null;
  readonly unaccountedTokens?: number;
  readonly usageStatus?: IntakeUsageStatus;
  readonly estimatedCostUsd: string;
  readonly reservedCostUsd?: string;
  readonly reconciled: boolean;
  readonly reservationOverrun?: boolean;
  readonly dailyLimitExceeded?: boolean;
  readonly hardCapGuaranteed?: false;
  readonly budgetGuarantee?: "conservative_byte_bound_not_hard_guaranteed";
}

export interface IntakeSuccessResponse {
  readonly status: "ok";
  readonly workloads: ReadonlyArray<IntakeWorkloadReviewItem>;
  readonly validatedWorkloadInput: WorkloadInput | null;
  readonly reviewWarnings: ReadonlyArray<IntakeReviewWarning>;
  readonly usage: IntakeUsageSummary;
  readonly metadata: {
    readonly maxWorkloads: number;
    readonly extractedCount: number;
    readonly completeCount: number;
    readonly requiresUserReview: boolean;
  };
}
