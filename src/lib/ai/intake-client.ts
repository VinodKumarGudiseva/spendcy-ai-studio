import { z } from "zod";
import {
  QualityRequirementSchema,
  TaskTypeSchema,
  WorkloadLineSchema,
  type AIProviderId,
  type QualityRequirement,
  type TaskType,
  type WorkloadLineInput,
} from "@/lib/validation/workloads";
import {
  generateUniqueWorkloadId,
  getModelByProviderAndId,
  getProviderById,
} from "@/lib/workloads/catalog";

export const AI_INTAKE_MAX_DESCRIPTION_CHARS = 8_000;
export const AI_INTAKE_MAX_WORKLOADS = 20;
export const WORKLOAD_BUILDER_MAX_ROWS = 1_000;

export const AI_INTAKE_ENDPOINT = "/api/ai/intake";

export const CLIENT_EXTRACTABLE_FIELDS = [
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

export type ClientExtractableField = (typeof CLIENT_EXTRACTABLE_FIELDS)[number];

export const ClientFieldSourceSchema = z.enum([
  "user_provided",
  "inferred",
  "missing",
]);
export type ClientFieldSource = z.infer<typeof ClientFieldSourceSchema>;

export const ClientUsageStatusSchema = z.enum([
  "complete",
  "incomplete",
  "inconsistent",
  "missing",
]);
export type ClientUsageStatus = z.infer<typeof ClientUsageStatusSchema>;

const ClientProvenanceEntrySchema = z.object({
  source: ClientFieldSourceSchema,
  note: z.string(),
});

const ClientFieldNoticeSchema = z.object({
  field: z.enum(CLIENT_EXTRACTABLE_FIELDS),
  reason: z.string(),
});

const ClientReviewWarningSchema = z.object({
  code: z.enum([
    "missing_essential_field",
    "inferred_field_applied",
    "no_workloads_found",
    "model_warning",
    "schema_validation_warning",
  ]),
  workloadId: z.string().optional(),
  field: z.enum(CLIENT_EXTRACTABLE_FIELDS).optional(),
  message: z.string(),
});

const ClientValidationErrorSchema = z.object({
  field: z.string(),
  message: z.string(),
});

const ClientNullableWorkloadSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  providerId: z.string(),
  modelId: z.string(),
  monthlyRequestVolume: z.number().nullable(),
  averageInputTokensPerRequest: z.number().nullable(),
  averageOutputTokensPerRequest: z.number().nullable(),
  taskType: TaskTypeSchema.nullable(),
  qualityRequirement: QualityRequirementSchema.nullable(),
  repeatedInputPrefixSharePercent: z.number().nullable(),
  batchEligibleSharePercent: z.number().nullable(),
  canWaitUpTo24hSharePercent: z.number().nullable(),
});

export const ClientWorkloadReviewItemSchema = z.object({
  id: z.string().min(1),
  workload: ClientNullableWorkloadSchema,
  schemaValid: z.boolean(),
  validationErrors: z.array(ClientValidationErrorSchema),
  fieldProvenance: z.record(z.string(), ClientProvenanceEntrySchema),
  inferredFields: z.array(ClientFieldNoticeSchema),
  missingFields: z.array(ClientFieldNoticeSchema),
});

export type ClientWorkloadReviewItem = z.infer<
  typeof ClientWorkloadReviewItemSchema
>;

export const ClientIntakeUsageSchema = z.object({
  model: z.string().min(1),
  inputTokens: z.number().nullable(),
  outputTokens: z.number().nullable(),
  thoughtTokens: z.number().nullable(),
  totalTokens: z.number().nullable().optional(),
  unaccountedTokens: z.number().optional(),
  usageStatus: ClientUsageStatusSchema.optional(),
  estimatedCostUsd: z.string().min(1),
  reservedCostUsd: z.string().optional(),
  reconciled: z.boolean(),
  reservationOverrun: z.boolean().optional(),
  dailyLimitExceeded: z.boolean().optional(),
  hardCapGuaranteed: z.boolean().optional(),
  budgetGuarantee: z.string().optional(),
});

export type ClientIntakeUsage = z.infer<typeof ClientIntakeUsageSchema>;

export const ClientIntakeSuccessResponseSchema = z.object({
  status: z.literal("ok"),
  workloads: z.array(ClientWorkloadReviewItemSchema).max(AI_INTAKE_MAX_WORKLOADS),
  validatedWorkloadInput: z.unknown().nullable(),
  reviewWarnings: z.array(ClientReviewWarningSchema),
  usage: ClientIntakeUsageSchema,
  metadata: z.object({
    maxWorkloads: z.number(),
    extractedCount: z.number(),
    completeCount: z.number(),
    requiresUserReview: z.boolean(),
  }),
});

export type ClientIntakeSuccessResponse = z.infer<
  typeof ClientIntakeSuccessResponseSchema
>;

export const ClientIntakeErrorResponseSchema = z.object({
  status: z.literal("error"),
  code: z.string().min(1),
  message: z.string().min(1),
  details: z.array(z.string()).optional(),
  usage: ClientIntakeUsageSchema.optional(),
});

export type ClientIntakeErrorResponse = z.infer<
  typeof ClientIntakeErrorResponseSchema
>;

export type SubmitAiIntakeResult =
  | {
      readonly ok: true;
      readonly data: ClientIntakeSuccessResponse;
    }
  | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly status?: number;
      readonly details?: ReadonlyArray<string>;
      readonly usage?: ClientIntakeUsage;
    };

export interface AiReviewEditableValues {
  name: string;
  providerId: string;
  modelId: string;
  monthlyRequestVolume: number | null;
  averageInputTokensPerRequest: number | null;
  averageOutputTokensPerRequest: number | null;
  taskType: TaskType | null;
  qualityRequirement: QualityRequirement | null;
  repeatedInputPrefixSharePercent: number | null;
  batchEligibleSharePercent: number | null;
  canWaitUpTo24hSharePercent: number | null;
}

export interface AiReviewWorkloadDraft {
  readonly draftId: string;
  readonly selected: boolean;
  readonly values: AiReviewEditableValues;
  readonly initialSchemaValid: boolean;
  readonly initialValidationErrors: ReadonlyArray<{
    readonly field: string;
    readonly message: string;
  }>;
  readonly fieldProvenance: Readonly<
    Record<ClientExtractableField, { readonly source: ClientFieldSource; readonly note: string }>
  >;
  readonly inferredFields: ReadonlyArray<{
    readonly field: ClientExtractableField;
    readonly reason: string;
  }>;
  readonly missingFields: ReadonlyArray<{
    readonly field: ClientExtractableField;
    readonly reason: string;
  }>;
  readonly editedFields: ReadonlyArray<ClientExtractableField>;
}

export interface ReviewDraftValidationIssue {
  readonly field: string;
  readonly message: string;
}

export type ReviewDraftValidationResult =
  | {
      readonly valid: true;
      readonly workload: WorkloadLineInput;
      readonly issues: readonly [];
    }
  | {
      readonly valid: false;
      readonly issues: ReadonlyArray<ReviewDraftValidationIssue>;
    };

export interface RejectedImportItem {
  readonly draftId: string;
  readonly name: string;
  readonly reasons: ReadonlyArray<string>;
}

export interface ImportPreparationResult {
  readonly imported: WorkloadLineInput[];
  readonly rejected: RejectedImportItem[];
  readonly batchLimitExceeded: boolean;
}

export interface WorkloadImportResult {
  readonly importedCount: number;
  readonly importedIds: string[];
  readonly rejected: RejectedImportItem[];
}

export const FIELD_LABELS: Readonly<Record<ClientExtractableField, string>> = {
  name: "Workload name",
  providerId: "AI provider",
  modelId: "Model",
  monthlyRequestVolume: "Monthly requests",
  averageInputTokensPerRequest: "Avg. input tokens",
  averageOutputTokensPerRequest: "Avg. output tokens",
  taskType: "Task type",
  qualityRequirement: "Quality target",
  repeatedInputPrefixSharePercent: "Repeated input prefix (%)",
  batchEligibleSharePercent: "Batch-eligible requests (%)",
  canWaitUpTo24hSharePercent: "Can wait up to 24h (%)",
};

function sanitizeUserMessage(
  code: string,
  serverMessage: string,
  status?: number,
): string {
  const trimmed = serverMessage.trim();
  const lower = trimmed.toLowerCase();

  // Never surface raw stack traces, keys, or server internals.
  const looksInternal =
    trimmed.length > 320 ||
    lower.includes("stack") ||
    lower.includes("api_key") ||
    lower.includes("supabase_service") ||
    lower.includes("redis") ||
    lower.includes("upstash") ||
    lower.includes("econn") ||
    lower.includes("process.env");

  if (!looksInternal && trimmed.length > 0) {
    return trimmed;
  }

  if (status === 429 || code === "rate_limited" || code === "daily_budget_exceeded") {
    return "Extraction is temporarily rate-limited or reached today's budget target. Please try again later or add workloads manually.";
  }
  if (status === 413 || code === "description_too_long" || code === "request_too_large") {
    return `Description exceeds the ${AI_INTAKE_MAX_DESCRIPTION_CHARS.toLocaleString("en-US")}-character limit. Please shorten it and try again.`;
  }
  if (status === 503 || code === "extraction_not_configured" || code === "guard_not_configured" || code === "guard_unavailable") {
    return "AI workload extraction is currently unavailable. You can still add and edit workloads manually below.";
  }
  if (status === 504 || code === "provider_timeout") {
    return "The extraction request timed out. No automatic retry was sent — please try again or use manual entry.";
  }
  return "We could not extract workloads from that description. Please try again or enter your workloads manually below.";
}

function sanitizeDetails(details: readonly string[] | undefined): string[] | undefined {
  if (!details || details.length === 0) return undefined;
  const safe = details
    .map((entry) => entry.trim())
    .filter(
      (entry) =>
        entry.length > 0 &&
        entry.length <= 280 &&
        !/api[_-]?key|redis|upstash|supabase_service|process\.env/i.test(entry),
    )
    .slice(0, 10);
  return safe.length > 0 ? safe : undefined;
}

export async function submitAiIntakeRequest(
  rawDescription: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SubmitAiIntakeResult> {
  const description = rawDescription.trim();
  if (description.length === 0) {
    return {
      ok: false,
      code: "invalid_input",
      message: "Please describe at least one AI workload before analyzing.",
    };
  }
  if (rawDescription.length > AI_INTAKE_MAX_DESCRIPTION_CHARS) {
    return {
      ok: false,
      code: "description_too_long",
      message: `Description cannot exceed ${AI_INTAKE_MAX_DESCRIPTION_CHARS.toLocaleString("en-US")} characters.`,
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(AI_INTAKE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ description }),
      cache: "no-store",
    });
  } catch {
    return {
      ok: false,
      code: "network_error",
      message:
        "Could not reach the extraction service. Check your connection or add workloads manually below.",
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return {
      ok: false,
      code: "malformed_response",
      status: response.status,
      message: response.ok
        ? "The extraction service returned an unreadable response. Please try again or use manual entry."
        : sanitizeUserMessage(
            "http_error",
            "",
            response.status,
          ),
    };
  }

  if (!response.ok) {
    const parsedError = ClientIntakeErrorResponseSchema.safeParse(payload);
    if (parsedError.success) {
      return {
        ok: false,
        code: parsedError.data.code,
        status: response.status,
        message: sanitizeUserMessage(
          parsedError.data.code,
          parsedError.data.message,
          response.status,
        ),
        details: sanitizeDetails(parsedError.data.details),
        usage: parsedError.data.usage,
      };
    }

    return {
      ok: false,
      code: response.status === 429 ? "rate_limited" : "http_error",
      status: response.status,
      message: sanitizeUserMessage(
        response.status === 429 ? "rate_limited" : "http_error",
        "",
        response.status,
      ),
    };
  }

  const parsedSuccess = ClientIntakeSuccessResponseSchema.safeParse(payload);
  if (!parsedSuccess.success) {
    return {
      ok: false,
      code: "malformed_response",
      status: response.status,
      message:
        "The extraction service returned an unexpected response format. Nothing was imported — please try again or use manual entry.",
    };
  }

  return {
    ok: true,
    data: parsedSuccess.data,
  };
}

function buildNormalizedProvenance(
  item: Pick<ClientWorkloadReviewItem, "workload" | "fieldProvenance">,
): Record<ClientExtractableField, { source: ClientFieldSource; note: string }> {
  const result = {} as Record<
    ClientExtractableField,
    { source: ClientFieldSource; note: string }
  >;

  for (const field of CLIENT_EXTRACTABLE_FIELDS) {
    const raw = item.fieldProvenance[field];
    const value = item.workload[field];
    if (value === null) {
      result[field] = {
        source: "missing",
        note: raw?.note?.trim() || `${FIELD_LABELS[field]} was not provided.`,
      };
    } else if (raw) {
      result[field] = {
        source: raw.source,
        note: raw.note.trim() || `Source: ${raw.source.replace("_", " ")}.`,
      };
    } else {
      result[field] = {
        source: "inferred",
        note: "Provenance note was not returned by extraction; please review.",
      };
    }
  }

  return result;
}

export function createReviewDraftsFromResponse(response: {
  readonly workloads: ReadonlyArray<
    Pick<
      ClientWorkloadReviewItem,
      | "id"
      | "workload"
      | "schemaValid"
      | "fieldProvenance"
    > & {
      readonly validationErrors: ReadonlyArray<{
        readonly field: string;
        readonly message: string;
      }>;
      readonly inferredFields: ReadonlyArray<{
        readonly field: ClientExtractableField;
        readonly reason: string;
      }>;
      readonly missingFields: ReadonlyArray<{
        readonly field: ClientExtractableField;
        readonly reason: string;
      }>;
    }
  >;
}): AiReviewWorkloadDraft[] {
  return response.workloads.slice(0, AI_INTAKE_MAX_WORKLOADS).map((item) => {
    const values: AiReviewEditableValues = {
      name: item.workload.name,
      providerId: item.workload.providerId,
      modelId: item.workload.modelId,
      monthlyRequestVolume: item.workload.monthlyRequestVolume,
      averageInputTokensPerRequest: item.workload.averageInputTokensPerRequest,
      averageOutputTokensPerRequest: item.workload.averageOutputTokensPerRequest,
      taskType: item.workload.taskType,
      qualityRequirement: item.workload.qualityRequirement,
      repeatedInputPrefixSharePercent: item.workload.repeatedInputPrefixSharePercent,
      batchEligibleSharePercent: item.workload.batchEligibleSharePercent,
      canWaitUpTo24hSharePercent: item.workload.canWaitUpTo24hSharePercent,
    };

    const draft: AiReviewWorkloadDraft = {
      draftId: item.id,
      selected: false,
      values,
      initialSchemaValid: item.schemaValid,
      initialValidationErrors: item.validationErrors,
      fieldProvenance: buildNormalizedProvenance(item),
      inferredFields: item.inferredFields,
      missingFields: item.missingFields,
      editedFields: [],
    };

    const validation = validateReviewDraft(draft);
    // Auto-select only complete rows that pass both catalogue and WorkloadLineSchema checks.
    // Incomplete or invalid rows start unselected so users must review/fix and explicitly select them.
    return {
      ...draft,
      selected: item.schemaValid && validation.valid,
    };
  });
}

export function validateReviewDraft(
  draft: Pick<AiReviewWorkloadDraft, "draftId" | "values">,
): ReviewDraftValidationResult {
  const issues: ReviewDraftValidationIssue[] = [];
  const { values } = draft;

  const provider = getProviderById(values.providerId);
  if (!provider) {
    issues.push({
      field: "providerId",
      message: `Select a supported AI provider from Spendcy's catalogue.`,
    });
  } else {
  const model = getModelByProviderAndId(provider.id, values.modelId);

  if (!model) {
    issues.push({
      field: "modelId",
      message: `Model "${values.modelId || "(empty)"}" is not in Spendcy's catalogue for ${provider.name}.`,
    });
  } else if (model.lifecycleStatus !== "active") {
    issues.push({
      field: "modelId",
      message: `${model.name} is not currently active in Spendcy's catalogue. Select an active model.`,
    });
  }
}

  // Check nullable essential/enum/percentage fields explicitly so null is never coerced to 0 or defaults.
  const requiredFields: ReadonlyArray<{
    field: keyof AiReviewEditableValues;
    message: string;
  }> = [
    {
      field: "monthlyRequestVolume",
      message: "Monthly request volume is required (whole number >= 1).",
    },
    {
      field: "averageInputTokensPerRequest",
      message: "Average input tokens per request is required (whole number >= 1).",
    },
    {
      field: "averageOutputTokensPerRequest",
      message: "Average output tokens per request is required (whole number >= 0).",
    },
    {
      field: "taskType",
      message: "Select a task type before importing.",
    },
    {
      field: "qualityRequirement",
      message: "Select a quality target before importing.",
    },
    {
      field: "repeatedInputPrefixSharePercent",
      message: "Repeated input prefix share is required (0–100 integer).",
    },
    {
      field: "batchEligibleSharePercent",
      message: "Batch-eligible share is required (0–100 integer).",
    },
    {
      field: "canWaitUpTo24hSharePercent",
      message: "24-hour wait tolerance share is required (0–100 integer).",
    },
  ];

  for (const check of requiredFields) {
    const val = values[check.field];
    if (val === null || (typeof val === "number" && Number.isNaN(val))) {
      issues.push({ field: check.field, message: check.message });
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues };
  }

  const candidate = {
    id: draft.draftId,
    name: values.name,
    providerId: values.providerId as AIProviderId,
    modelId: values.modelId,
    monthlyRequestVolume: values.monthlyRequestVolume as number,
    averageInputTokensPerRequest: values.averageInputTokensPerRequest as number,
    averageOutputTokensPerRequest: values.averageOutputTokensPerRequest as number,
    taskType: values.taskType as TaskType,
    qualityRequirement: values.qualityRequirement as QualityRequirement,
    repeatedInputPrefixSharePercent: values.repeatedInputPrefixSharePercent as number,
    batchEligibleSharePercent: values.batchEligibleSharePercent as number,
    canWaitUpTo24hSharePercent: values.canWaitUpTo24hSharePercent as number,
  };

  const parsed = WorkloadLineSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      valid: false,
      issues: parsed.error.issues.map((issue) => ({
        field: String(issue.path[0] ?? "workload"),
        message: issue.message,
      })),
    };
  }

  return {
    valid: true,
    workload: parsed.data,
    issues: [],
  };
}

export function prepareWorkloadsForImport(params: {
  drafts: ReadonlyArray<AiReviewWorkloadDraft>;
  existingWorkloads: ReadonlyArray<Pick<WorkloadLineInput, "id">>;
  maxTotalRows?: number;
  maxImportBatch?: number;
}): ImportPreparationResult {
  const maxTotalRows = params.maxTotalRows ?? WORKLOAD_BUILDER_MAX_ROWS;
  const maxImportBatch = params.maxImportBatch ?? AI_INTAKE_MAX_WORKLOADS;

  const selectedDrafts = params.drafts.filter((draft) => draft.selected);
  const imported: WorkloadLineInput[] = [];
  const rejected: RejectedImportItem[] = [];
  const takenIds = params.existingWorkloads.map((item) => item.id);
  let batchLimitExceeded = false;

  for (let index = 0; index < selectedDrafts.length; index += 1) {
    const draft = selectedDrafts[index];
    const displayName = draft.values.name.trim() || "Untitled workload";

    if (index >= maxImportBatch) {
      batchLimitExceeded = true;
      rejected.push({
        draftId: draft.draftId,
        name: displayName,
        reasons: [
          `Exceeds the AI extraction limit of ${maxImportBatch} workloads per request.`,
        ],
      });
      continue;
    }

    const validation = validateReviewDraft(draft);
    if (!validation.valid) {
      rejected.push({
        draftId: draft.draftId,
        name: displayName,
        reasons: validation.issues.map((issue) => issue.message),
      });
      continue;
    }

    if (params.existingWorkloads.length + imported.length >= maxTotalRows) {
      const remaining = Math.max(0, maxTotalRows - params.existingWorkloads.length);
      rejected.push({
        draftId: draft.draftId,
        name: displayName,
        reasons: [
          remaining === 0
            ? `Cannot import: the workload builder has reached its maximum of ${maxTotalRows.toLocaleString("en-US")} rows.`
            : `Cannot import: would exceed the maximum of ${maxTotalRows.toLocaleString("en-US")} workload rows (${remaining} remaining ${remaining === 1 ? "slot" : "slots"}).`,
        ],
      });
      continue;
    }

    const existingIdSet = new Set(takenIds.map((id) => id.trim().toLowerCase()));
    const preferredId = validation.workload.id.trim();
    const assignedId =
      preferredId.length > 0 && !existingIdSet.has(preferredId.toLowerCase())
        ? preferredId
        : generateUniqueWorkloadId(takenIds);

    takenIds.push(assignedId);
    imported.push({
      ...validation.workload,
      id: assignedId,
    });
  }

  return {
    imported,
    rejected,
    batchLimitExceeded,
  };
}

export function isBudgetNotHardGuaranteed(usage: ClientIntakeUsage): boolean {
  return (
    usage.hardCapGuaranteed === false ||
    usage.budgetGuarantee === "conservative_byte_bound_not_hard_guaranteed"
  );
}

export function formatUsageStatusLabel(status?: ClientUsageStatus): string {
  switch (status) {
    case "complete":
      return "Complete";
    case "incomplete":
      return "Incomplete (reservation retained)";
    case "inconsistent":
      return "Inconsistent (reservation retained)";
    case "missing":
      return "Unavailable (reservation retained)";
    default:
      return "Not reported";
  }
}

export function formatFieldSourceLabel(source: ClientFieldSource): string {
  switch (source) {
    case "user_provided":
      return "User provided";
    case "inferred":
      return "Inferred";
    case "missing":
      return "Missing";
    default:
      return "Unknown";
  }
}
