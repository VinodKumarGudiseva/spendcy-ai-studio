import {
  WorkloadInputSchema,
  type WorkloadLineInput,
} from "@/lib/validation/workloads";

export const WORKLOAD_DRAFT_STORAGE_KEY = "spendcy.workloads.draft.v1";

const DRAFT_SCHEMA_VERSION = 1;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StoredWorkloadDraft {
  readonly version: typeof DRAFT_SCHEMA_VERSION;
  readonly updatedAt: string;
  readonly workloads: ReadonlyArray<WorkloadLineInput>;
}

export type LoadDraftResult =
  | {
      readonly status: "empty";
    }
  | {
      readonly status: "loaded";
      readonly workloads: WorkloadLineInput[];
      readonly updatedAt: string;
      readonly migratedMissingWaitShare: boolean;
    }
  | {
      readonly status: "invalid";
      readonly message: string;
    };

export type SaveDraftResult =
  | {
      readonly ok: true;
      readonly updatedAt: string;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };

function resolveBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Serializes draft rows for localStorage. Numeric NaN values (from cleared inputs)
 * are preserved as `null` in JSON and restored as `NaN` so Zod validation reports
 * them cleanly on reload instead of silently substituting arbitrary defaults.
 */
export function saveWorkloadDraft(
  workloads: readonly WorkloadLineInput[],
  storage: StorageLike | null = resolveBrowserStorage(),
  nowIso: string = new Date().toISOString(),
): SaveDraftResult {
  if (!storage) {
    return {
      ok: false,
      message: "Browser storage is unavailable in this environment.",
    };
  }

  const payload: StoredWorkloadDraft = {
    version: DRAFT_SCHEMA_VERSION,
    updatedAt: nowIso,
    workloads: workloads.map((row) => ({ ...row })),
  };

  try {
    storage.setItem(WORKLOAD_DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return { ok: true, updatedAt: nowIso };
  } catch {
    return {
      ok: false,
      message: "Could not save draft to browser storage.",
    };
  }
}

function restoreNumericField(value: unknown): unknown {
  return value === null ? Number.NaN : value;
}

function restoreDraftRow(rawRow: unknown): {
  row: WorkloadLineInput;
  migratedMissingWaitShare: boolean;
} | null {
  if (!isPlainRecord(rawRow)) return null;

  const hasWaitShare =
    Object.prototype.hasOwnProperty.call(rawRow, "canWaitUpTo24hSharePercent") &&
    rawRow.canWaitUpTo24hSharePercent !== undefined;

  // Never derive canWaitUpTo24hSharePercent from batchEligibleSharePercent.
  // Older drafts omitting the field default to 0 to match WorkloadLineSchema.
  const migratedMissingWaitShare = !hasWaitShare;

  const restored = {
    id: typeof rawRow.id === "string" ? rawRow.id : "",
    name: typeof rawRow.name === "string" ? rawRow.name : "",
    providerId: rawRow.providerId,
    modelId: typeof rawRow.modelId === "string" ? rawRow.modelId : "",
    monthlyRequestVolume: restoreNumericField(rawRow.monthlyRequestVolume),
    averageInputTokensPerRequest: restoreNumericField(
      rawRow.averageInputTokensPerRequest,
    ),
    averageOutputTokensPerRequest: restoreNumericField(
      rawRow.averageOutputTokensPerRequest,
    ),
    taskType: rawRow.taskType,
    qualityRequirement: rawRow.qualityRequirement,
    repeatedInputPrefixSharePercent: restoreNumericField(
      rawRow.repeatedInputPrefixSharePercent,
    ),
    batchEligibleSharePercent: restoreNumericField(rawRow.batchEligibleSharePercent),
    canWaitUpTo24hSharePercent: hasWaitShare
      ? restoreNumericField(rawRow.canWaitUpTo24hSharePercent)
      : 0,
  } as WorkloadLineInput;

  return { row: restored, migratedMissingWaitShare };
}

export function loadWorkloadDraft(
  storage: StorageLike | null = resolveBrowserStorage(),
): LoadDraftResult {
  if (!storage) {
    return { status: "empty" };
  }

  let rawText: string | null = null;
  try {
    rawText = storage.getItem(WORKLOAD_DRAFT_STORAGE_KEY);
  } catch {
    return {
      status: "invalid",
      message: "Browser storage could not be read.",
    };
  }

  if (!rawText) {
    return { status: "empty" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      status: "invalid",
      message: "Saved workload draft was corrupted and could not be loaded.",
    };
  }

  if (!isPlainRecord(parsed) || parsed.version !== DRAFT_SCHEMA_VERSION) {
    return {
      status: "invalid",
      message: "Saved workload draft format is unsupported.",
    };
  }

  if (!Array.isArray(parsed.workloads)) {
    return {
      status: "invalid",
      message: "Saved workload draft did not contain a workload list.",
    };
  }

  const workloads: WorkloadLineInput[] = [];
  let migratedMissingWaitShare = false;

  for (const item of parsed.workloads) {
    const restored = restoreDraftRow(item);
    if (!restored) {
      return {
        status: "invalid",
        message: "Saved workload draft contained a malformed row.",
      };
    }
    workloads.push(restored.row);
    if (restored.migratedMissingWaitShare) {
      migratedMissingWaitShare = true;
    }
  }

  return {
    status: "loaded",
    workloads,
    updatedAt:
      typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    migratedMissingWaitShare,
  };
}

export function clearWorkloadDraft(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(WORKLOAD_DRAFT_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function validateWorkloadSubmission(input: unknown) {
  return WorkloadInputSchema.safeParse(input);
}
