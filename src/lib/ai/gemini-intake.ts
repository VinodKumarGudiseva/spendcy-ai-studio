import "server-only";
import { GoogleGenAI, type Interactions } from "@google/genai";
import {
  WorkloadInputSchema,
  WorkloadLineSchema,
  type AIProviderId,
} from "@/lib/validation/workloads";
import {
  generateUniqueWorkloadId,
  getModelByProviderAndId,
  getProviderById,
} from "@/lib/workloads/catalog";
import {
  INTAKE_LIMITS,
  buildPreflightBudgetEstimate,
  calculateActualCostMicroUsd,
  formatMicroUsdAsUsd,
  type GeminiIntakeConfig,
  type PreflightBudgetEstimate,
} from "@/lib/ai/intake-config";
import {
  buildIntakeSystemInstruction,
  buildIntakeUserInput,
} from "@/lib/ai/intake-prompt";
import {
  EXTRACTABLE_WORKLOAD_FIELDS,
  EXTRACTION_RESPONSE_JSON_SCHEMA,
  ExtractedEnvelopeSchema,
  type ExtractableWorkloadField,
  type ExtractedEnvelope,
  type FieldSource,
  type IntakeFieldNotice,
  type IntakeNullableWorkload,
  type IntakeReviewWarning,
  type IntakeSuccessResponse,
  type IntakeUsageStatus,
  type IntakeWorkloadReviewItem,
} from "@/lib/ai/intake-schema";

export interface RawGeminiUsage {
  total_input_tokens?: number;
  total_output_tokens?: number;
  total_thought_tokens?: number;
  total_tokens?: number;
  total_cached_tokens?: number;
  total_tool_use_tokens?: number;
}

export interface GeminiClientLike {
  interactions: {
    create(
      params: Interactions.InteractionCreateParams.CreateModelInteractionParamsNonStreaming & {
        automatic_continuation?: boolean;
      },
      options?: {
        maxRetries?: number;
        timeout_ms?: number;
        retries?: { strategy: "none" };
      },
    ): Promise<{
      output_text?: string;
      usage?: RawGeminiUsage;
    }>;
  };
}

export type ExtractionFailureCode =
  | "provider_config_error"
  | "provider_rate_limited"
  | "provider_timeout"
  | "provider_error"
  | "malformed_model_output"
  | "unsupported_provider_or_model"
  | "invalid_extracted_output";

export interface ExtractionUsageReport {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly thoughtTokens: number | null;
  readonly totalTokens: number | null;
  readonly unaccountedTokens: number;
  readonly usageStatus: IntakeUsageStatus;
  readonly actualMicroUsd: number | null;
  /**
   * True when the failure is guaranteed to have occurred before billing (400/403/404/429).
   * False on uncertain timeouts/network failures/5xx or incomplete/inconsistent usage
   * so the conservative reservation stays held.
   */
  readonly releaseReservationIfNoUsage: boolean;
}

export type ExtractWorkloadsResult =
  | {
      readonly ok: true;
      readonly data: IntakeSuccessResponse;
      readonly usage: ExtractionUsageReport;
    }
  | {
      readonly ok: false;
      readonly code: ExtractionFailureCode;
      readonly status: number;
      readonly message: string;
      readonly details?: ReadonlyArray<string>;
      readonly usage: ExtractionUsageReport;
    };

export function createGeminiIntakeClient(config: GeminiIntakeConfig): GeminiClientLike {
  return new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: {
      headers: { "User-Agent": "aistudio-build" },
      timeout: INTAKE_LIMITS.requestTimeoutMs,
      retryOptions: { attempts: 1 },
    },
  }) as unknown as GeminiClientLike;
}

export function estimateExtractionPreflight(
  config: GeminiIntakeConfig,
  description: string,
  dailyBudgetMicroUsd: number = INTAKE_LIMITS.dailyBudgetMicroUsd,
): PreflightBudgetEstimate {
  return buildPreflightBudgetEstimate({
    pricing: config.pricing,
    systemPrompt: buildIntakeSystemInstruction(),
    responseSchemaJson: JSON.stringify(EXTRACTION_RESPONSE_JSON_SCHEMA),
    userDescription: buildIntakeUserInput(description),
    maxOutputTokens: INTAKE_LIMITS.maxOutputTokens,
    dailyBudgetMicroUsd,
  });
}

export function estimateExtractionReservationMicroUsd(
  config: GeminiIntakeConfig,
  description: string,
): number {
  return estimateExtractionPreflight(config, description).reservedMicroUsd;
}

function classifyProviderError(error: unknown): {
  code: ExtractionFailureCode;
  status: number;
  message: string;
  releaseReservationIfNoUsage: boolean;
} {
  const statusCandidate =
    typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status?: unknown }).status)
      : typeof error === "object" && error !== null && "statusCode" in error
        ? Number((error as { statusCode?: unknown }).statusCode)
        : NaN;

  const rawName =
    error instanceof Error ? error.name.toLowerCase() : "";
  const rawMessage =
    error instanceof Error ? error.message.toLowerCase() : "";

  if (
    rawName.includes("abort") ||
    rawName.includes("timeout") ||
    rawMessage.includes("timeout") ||
    rawMessage.includes("timed out") ||
    statusCandidate === 408 ||
    statusCandidate === 504
  ) {
    return {
      code: "provider_timeout",
      status: 504,
      message: "The extraction request timed out. Please try again or use manual entry.",
      releaseReservationIfNoUsage: false,
    };
  }

  if (statusCandidate === 429 || rawMessage.includes("resource_exhausted")) {
    return {
      code: "provider_rate_limited",
      status: 429,
      message:
        "The extraction provider is temporarily rate-limiting requests. Please retry later.",
      releaseReservationIfNoUsage: true,
    };
  }

  if (
    statusCandidate === 400 ||
    statusCandidate === 401 ||
    statusCandidate === 403 ||
    statusCandidate === 404 ||
    rawMessage.includes("api_key_invalid") ||
    rawMessage.includes("permission_denied")
  ) {
    return {
      code: "provider_config_error",
      status: 503,
      message:
        "The extraction provider rejected the server configuration. Please try manual entry.",
      releaseReservationIfNoUsage: true,
    };
  }

  return {
    code: "provider_error",
    status: 502,
    message:
      "The extraction service encountered an upstream error. Please try again or use manual entry.",
    releaseReservationIfNoUsage: false,
  };
}

function parseValidTokenCount(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return null;
  }
  return value;
}

/**
 * Interprets Gemini Interactions API usage metadata conservatively.
 *
 * Rules:
 * - Never assumes an omitted/undefined `total_thought_tokens` means 0.
 * - Requires `total_input_tokens`, `total_output_tokens`, AND `total_thought_tokens`
 *   to all be present, finite, non-negative safe integers before reporting `actualMicroUsd`.
 * - If `total_tokens` is present and smaller than `input + output + thought`, treats usage
 *   as inconsistent (avoids guessing or double-counting) and retains the reservation.
 * - If `total_tokens` is present and larger than `input + output + thought`, bills the
 *   positive residual (`unaccountedTokens`) conservatively at the output token rate.
 * - Does not add `total_cached_tokens` on top of `total_input_tokens` (cached tokens are
 *   already part of the prompt input count).
 * - If unexpected `total_tool_use_tokens > 0` appears without `total_tokens`, treats usage
 *   as inconsistent and retains the reservation rather than guessing overlap.
 */
function buildUsageReport(
  config: GeminiIntakeConfig,
  rawUsage: RawGeminiUsage | undefined,
  releaseReservationIfNoUsage: boolean,
): ExtractionUsageReport {
  if (!rawUsage || typeof rawUsage !== "object") {
    return {
      inputTokens: null,
      outputTokens: null,
      thoughtTokens: null,
      totalTokens: null,
      unaccountedTokens: 0,
      usageStatus: "missing",
      actualMicroUsd: null,
      releaseReservationIfNoUsage,
    };
  }

  const inputTokens = parseValidTokenCount(rawUsage.total_input_tokens);
  const outputTokens = parseValidTokenCount(rawUsage.total_output_tokens);
  const thoughtTokens = parseValidTokenCount(rawUsage.total_thought_tokens);
  const hasTotalTokens = rawUsage.total_tokens !== undefined;
  const totalTokens = hasTotalTokens
    ? parseValidTokenCount(rawUsage.total_tokens)
    : null;
  const hasToolUseTokens = rawUsage.total_tool_use_tokens !== undefined;
  const toolUseTokens = hasToolUseTokens
    ? parseValidTokenCount(rawUsage.total_tool_use_tokens)
    : 0;

  // Reject malformed/negative/non-integer values present on any known counter.
  const hasInvalidProvidedField =
    (rawUsage.total_input_tokens !== undefined && inputTokens === null) ||
    (rawUsage.total_output_tokens !== undefined && outputTokens === null) ||
    (rawUsage.total_thought_tokens !== undefined && thoughtTokens === null) ||
    (hasTotalTokens && totalTokens === null) ||
    (hasToolUseTokens && toolUseTokens === null);

  if (hasInvalidProvidedField) {
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      unaccountedTokens: 0,
      usageStatus: "inconsistent",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  // All three billable counters must be explicitly reported.
  if (inputTokens === null || outputTokens === null || thoughtTokens === null) {
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      unaccountedTokens: 0,
      usageStatus: "incomplete",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  const itemizedSum = inputTokens + outputTokens + thoughtTokens;
  if (!Number.isSafeInteger(itemizedSum)) {
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      unaccountedTokens: 0,
      usageStatus: "inconsistent",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  if (totalTokens !== null && totalTokens < itemizedSum) {
    // Counters overlap or are corrupted (for example if thought tokens were folded into output).
    // Do not guess or double-count — retain the conservative reservation.
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      unaccountedTokens: 0,
      usageStatus: "inconsistent",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  if (totalTokens === null && (toolUseTokens ?? 0) > 0) {
    // Unexpected tool-use tokens with no total_tokens check; retain reservation.
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens: null,
      unaccountedTokens: 0,
      usageStatus: "inconsistent",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  const unaccountedTokens =
    totalTokens !== null ? totalTokens - itemizedSum : 0;

  let actualMicroUsd: number;
  try {
    actualMicroUsd = calculateActualCostMicroUsd({
      pricing: config.pricing,
      inputTokens,
      outputTokens,
      thoughtTokens,
      unaccountedTokens,
    });
  } catch {
    return {
      inputTokens,
      outputTokens,
      thoughtTokens,
      totalTokens,
      unaccountedTokens,
      usageStatus: "inconsistent",
      actualMicroUsd: null,
      releaseReservationIfNoUsage: false,
    };
  }

  return {
    inputTokens,
    outputTokens,
    thoughtTokens,
    totalTokens,
    unaccountedTokens,
    usageStatus: "complete",
    actualMicroUsd,
    releaseReservationIfNoUsage: false,
  };
}

/**
 * Validates extracted drafts against Spendcy's real pricing catalogue and existing Zod schema.
 * Exported directly so catalogue/schema reconciliation rules can also be tested independently.
 */
export function normalizeAndValidateExtractedEnvelope(
  envelope: ExtractedEnvelope,
  model: string,
  usage: ExtractionUsageReport,
  estimatedCostMicroUsd: number,
  reconciled: boolean,
):
  | { readonly ok: true; readonly data: IntakeSuccessResponse }
  | {
      readonly ok: false;
      readonly code: ExtractionFailureCode;
      readonly status: number;
      readonly message: string;
      readonly details: ReadonlyArray<string>;
    } {
  const unsupportedDetails: string[] = [];

  for (let index = 0; index < envelope.workloads.length; index += 1) {
    const raw = envelope.workloads[index];
    const provider = getProviderById(raw.providerId);
    if (!provider) {
      unsupportedDetails.push(
        `Workload ${index + 1} ("${raw.name}"): unsupported providerId "${raw.providerId}".`,
      );
      continue;
    }
    const catalogueModel = getModelByProviderAndId(provider.id, raw.modelId);
    if (!catalogueModel) {
      unsupportedDetails.push(
        `Workload ${index + 1} ("${raw.name}"): modelId "${raw.modelId}" is not in Spendcy's catalogue for provider "${provider.id}".`,
      );
    }
  }

  if (unsupportedDetails.length > 0) {
    return {
      ok: false,
      code: "unsupported_provider_or_model",
      status: 422,
      message:
        "Extraction returned an unsupported provider or model ID not found in Spendcy's catalogue.",
      details: unsupportedDetails,
    };
  }

  const assignedIds: string[] = [];
  const reviewWarnings: IntakeReviewWarning[] = [];
  const reviewItems: IntakeWorkloadReviewItem[] = [];
  const completeWorkloads: Array<ReturnType<typeof WorkloadLineSchema.parse>> = [];

  if (envelope.workloads.length === 0) {
    reviewWarnings.push({
      code: "no_workloads_found",
      message:
        "No AI workloads could be extracted from the description. Please add more detail or enter workloads manually.",
    });
  }

  for (const raw of envelope.workloads) {
    const workloadId = generateUniqueWorkloadId(assignedIds);
    assignedIds.push(workloadId);

    const provenanceMap = new Map(
      raw.fieldProvenance.map((item) => [item.field, item]),
    );

    const inferredFields: IntakeFieldNotice[] = [];
    const missingFields: IntakeFieldNotice[] = [];
    const normalizedProvenance = {} as Record<
      ExtractableWorkloadField,
      { source: FieldSource; note: string }
    >;

    const recordProvenance = (
      field: ExtractableWorkloadField,
      fallbackSource: FieldSource,
      fallbackNote: string,
    ) => {
      const entry = provenanceMap.get(field);
      const source = entry?.source ?? fallbackSource;
      const note = entry?.note?.trim() || fallbackNote;
      normalizedProvenance[field] = { source, note };
      if (source === "inferred") {
        inferredFields.push({ field, reason: note });
      } else if (source === "missing") {
        missingFields.push({ field, reason: note });
      }
    };

    // Core identity fields
    recordProvenance("name", "inferred", "Label synthesized from the workload description.");
    recordProvenance("providerId", "user_provided", "Matched against Spendcy provider catalogue.");
    recordProvenance("modelId", "user_provided", "Matched against Spendcy model catalogue.");

    // Essential numeric fields — NEVER fabricated!
    const essentialFields: Array<{
      field:
        | "monthlyRequestVolume"
        | "averageInputTokensPerRequest"
        | "averageOutputTokensPerRequest";
      value: number | null;
      label: string;
    }> = [
      {
        field: "monthlyRequestVolume",
        value: raw.monthlyRequestVolume,
        label: "monthly request volume",
      },
      {
        field: "averageInputTokensPerRequest",
        value: raw.averageInputTokensPerRequest,
        label: "average input tokens per request",
      },
      {
        field: "averageOutputTokensPerRequest",
        value: raw.averageOutputTokensPerRequest,
        label: "average output tokens per request",
      },
    ];

    for (const item of essentialFields) {
      if (item.value === null) {
        const note =
          provenanceMap.get(item.field)?.note?.trim() ||
          `Missing ${item.label}; please enter it before running cost analysis.`;
        normalizedProvenance[item.field] = { source: "missing", note };
        missingFields.push({ field: item.field, reason: note });
        reviewWarnings.push({
          code: "missing_essential_field",
          workloadId,
          field: item.field,
          message: `"${raw.name}" is missing ${item.label} and requires review.`,
        });
      } else {
        recordProvenance(
          item.field,
          "user_provided",
          `Extracted ${item.label} from user description.`,
        );
      }
    }

    // Non-essential categorical fields — explicit inferred default if null
    const taskType = raw.taskType ?? "chat";
    if (raw.taskType === null) {
      const reason =
        provenanceMap.get("taskType")?.note?.trim() ||
        'Task type was not specified; defaulted to "chat" for review.';
      normalizedProvenance.taskType = { source: "inferred", note: reason };
      inferredFields.push({ field: "taskType", reason });
    } else {
      recordProvenance("taskType", "inferred", "Task type classified from description.");
    }

    const qualityRequirement = raw.qualityRequirement ?? "good_enough";
    if (raw.qualityRequirement === null) {
      const reason =
        provenanceMap.get("qualityRequirement")?.note?.trim() ||
        'Quality target was not specified; defaulted to "good_enough" for review.';
      normalizedProvenance.qualityRequirement = { source: "inferred", note: reason };
      inferredFields.push({ field: "qualityRequirement", reason });
    } else {
      recordProvenance(
        "qualityRequirement",
        "inferred",
        "Quality requirement interpreted from description.",
      );
    }

    // Independent percentage fields — NEVER coupled or derived from one another
    const percentageDefaults: Array<{
      field:
        | "repeatedInputPrefixSharePercent"
        | "batchEligibleSharePercent"
        | "canWaitUpTo24hSharePercent";
      rawValue: number | null;
      label: string;
    }> = [
      {
        field: "repeatedInputPrefixSharePercent",
        rawValue: raw.repeatedInputPrefixSharePercent,
        label: "repeated input-prefix share",
      },
      {
        field: "batchEligibleSharePercent",
        rawValue: raw.batchEligibleSharePercent,
        label: "batch-eligible share",
      },
      {
        field: "canWaitUpTo24hSharePercent",
        rawValue: raw.canWaitUpTo24hSharePercent,
        label: "24-hour wait tolerance share",
      },
    ];

    for (const item of percentageDefaults) {
      if (item.rawValue === null) {
        const reason =
          provenanceMap.get(item.field)?.note?.trim() ||
          `Not stated in description; defaulted ${item.label} to 0% for review.`;
        normalizedProvenance[item.field] = { source: "inferred", note: reason };
        inferredFields.push({ field: item.field, reason });
      } else {
        recordProvenance(
          item.field,
          "user_provided",
          `Extracted ${item.label} from user description.`,
        );
      }
    }

    // Ensure every field key exists in normalizedProvenance
    for (const field of EXTRACTABLE_WORKLOAD_FIELDS) {
      if (!normalizedProvenance[field]) {
        normalizedProvenance[field] = {
          source: "inferred",
          note: "Defaulted during extraction normalization.",
        };
      }
    }

    const workload: IntakeNullableWorkload = {
      id: workloadId,
      name: raw.name,
      providerId: raw.providerId as AIProviderId,
      modelId: raw.modelId,
      monthlyRequestVolume: raw.monthlyRequestVolume,
      averageInputTokensPerRequest: raw.averageInputTokensPerRequest,
      averageOutputTokensPerRequest: raw.averageOutputTokensPerRequest,
      taskType,
      qualityRequirement,
      repeatedInputPrefixSharePercent: raw.repeatedInputPrefixSharePercent ?? 0,
      batchEligibleSharePercent: raw.batchEligibleSharePercent ?? 0,
      canWaitUpTo24hSharePercent: raw.canWaitUpTo24hSharePercent ?? 0,
    };

    const lineValidation = WorkloadLineSchema.safeParse(workload);
    const validationErrors = lineValidation.success
      ? []
      : lineValidation.error.issues.map((issue) => ({
          field: issue.path.join(".") || "workload",
          message: issue.message,
        }));

    if (lineValidation.success) {
      completeWorkloads.push(lineValidation.data);
    } else if (missingFields.length === 0) {
      reviewWarnings.push({
        code: "schema_validation_warning",
        workloadId,
        message: `"${raw.name}" did not pass final schema validation and requires manual edits.`,
      });
    }

    if (inferredFields.length > 0) {
      reviewWarnings.push({
        code: "inferred_field_applied",
        workloadId,
        message: `"${raw.name}" includes ${inferredFields.length} inferred or defaulted ${inferredFields.length === 1 ? "field" : "fields"} for review.`,
      });
    }

    reviewItems.push({
      id: workloadId,
      workload,
      schemaValid: lineValidation.success,
      validationErrors,
      fieldProvenance: normalizedProvenance,
      inferredFields,
      missingFields,
    });
  }

  for (const modelWarning of envelope.warnings) {
    reviewWarnings.push({
      code: "model_warning",
      message: modelWarning,
    });
  }

  let validatedWorkloadInput = null;
  if (
    reviewItems.length > 0 &&
    completeWorkloads.length === reviewItems.length
  ) {
    const collectionValidation = WorkloadInputSchema.safeParse({
      workloads: completeWorkloads,
    });
    if (collectionValidation.success) {
      validatedWorkloadInput = collectionValidation.data;
    }
  }

  return {
    ok: true,
    data: {
      status: "ok",
      workloads: reviewItems,
      validatedWorkloadInput,
      reviewWarnings,
      usage: {
        model,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        thoughtTokens: usage.thoughtTokens,
        totalTokens: usage.totalTokens,
        unaccountedTokens: usage.unaccountedTokens,
        usageStatus: usage.usageStatus,
        estimatedCostUsd: formatMicroUsdAsUsd(estimatedCostMicroUsd),
        reconciled,
        hardCapGuaranteed: false,
        budgetGuarantee: "conservative_byte_bound_not_hard_guaranteed",
      },
      metadata: {
        maxWorkloads: INTAKE_LIMITS.maxWorkloadLines,
        extractedCount: reviewItems.length,
        completeCount: completeWorkloads.length,
        requiresUserReview:
          reviewItems.length === 0 ||
          validatedWorkloadInput === null ||
          reviewItems.some(
            (item) =>
              item.inferredFields.length > 0 || item.missingFields.length > 0,
          ) ||
          envelope.warnings.length > 0,
      },
    },
  };
}

export async function extractWorkloadsWithGemini(params: {
  description: string;
  config: GeminiIntakeConfig;
  reservedMicroUsd: number;
  clientFactory?: (config: GeminiIntakeConfig) => GeminiClientLike;
}): Promise<ExtractWorkloadsResult> {
  const clientFactory = params.clientFactory ?? createGeminiIntakeClient;
  const ai = clientFactory(params.config);

  let interaction: {
    output_text?: string;
    usage?: RawGeminiUsage;
  };

  try {
    interaction = await ai.interactions.create(
      {
        model: params.config.model,
        system_instruction: buildIntakeSystemInstruction(),
        input: buildIntakeUserInput(params.description),
        store: false,
        automatic_continuation: false,
        generation_config: {
          max_output_tokens: INTAKE_LIMITS.maxOutputTokens,
          thinking_level: params.config.pricing.thinkingLevel,
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: EXTRACTION_RESPONSE_JSON_SCHEMA,
        },
      },
      {
        maxRetries: 0,
        timeout_ms: INTAKE_LIMITS.requestTimeoutMs,
        retries: { strategy: "none" },
      },
    );
  } catch (error) {
    const classified = classifyProviderError(error);
    return {
      ok: false,
      code: classified.code,
      status: classified.status,
      message: classified.message,
      usage: buildUsageReport(
        params.config,
        undefined,
        classified.releaseReservationIfNoUsage,
      ),
    };
  }

  const usage = buildUsageReport(params.config, interaction.usage, false);
  const rawText = interaction.output_text?.trim() ?? "";

  if (!rawText) {
    return {
      ok: false,
      code: "malformed_model_output",
      status: 502,
      message: "The extraction model returned an empty response.",
      usage,
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      code: "malformed_model_output",
      status: 502,
      message: "The extraction model returned malformed JSON.",
      usage,
    };
  }

  const envelopeValidation = ExtractedEnvelopeSchema.safeParse(parsedJson);
  if (!envelopeValidation.success) {
    return {
      ok: false,
      code: "invalid_extracted_output",
      status: 422,
      message:
        "The extraction model output did not conform to the required schema.",
      details: envelopeValidation.error.issues.map(
        (issue) => `${issue.path.join(".") || "root"}: ${issue.message}`,
      ),
      usage,
    };
  }

  const normalized = normalizeAndValidateExtractedEnvelope(
    envelopeValidation.data,
    params.config.model,
    usage,
    usage.actualMicroUsd ?? params.reservedMicroUsd,
    usage.actualMicroUsd !== null,
  );

  if (!normalized.ok) {
    return {
      ok: false,
      code: normalized.code,
      status: normalized.status,
      message: normalized.message,
      details: normalized.details,
      usage,
    };
  }

  return {
    ok: true,
    data: normalized.data,
    usage,
  };
}
