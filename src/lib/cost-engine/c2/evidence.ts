import type {
  AIProviderId,
  TaskType,
} from "@/lib/domain/types";
import type {
  EvidenceFreshnessPolicy,
  EvidenceStatus,
  TaskCapabilityEvidence,
  TaskCapabilityEvidenceRegistry,
  TaskQualityEvidence,
  C2Error,
  C2Warning,
} from "@/lib/cost-engine/c2/types";

export interface EvidenceResolution<T> {
  status: EvidenceStatus;
  records: readonly T[];
  warnings?: readonly C2Warning[];
  error?: C2Error;
}

export interface ResolveCapabilityInput {
  asOfDate: string;
  policy: EvidenceFreshnessPolicy;
  providerId: AIProviderId;
  modelId: string;
  modelVersion: string;
  taskType: TaskType;
  registry: TaskCapabilityEvidenceRegistry;
}


export function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  return day <= monthDays[month - 1];
}

export function isoDateToOrdinal(value: string): number | undefined {
  if (!isValidIsoCalendarDate(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  const leapBeforeYear =
    Math.floor((year - 1) / 4) -
    Math.floor((year - 1) / 100) +
    Math.floor((year - 1) / 400);
  const leap =
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  let ordinal =
    (year - 1) * 365 +
    leapBeforeYear +
    day;
  for (let i = 0; i < month - 1; i++) ordinal += monthDays[i];
  return ordinal;
}

export function validateFreshnessPolicy(
  policy: EvidenceFreshnessPolicy,
): C2Error | undefined {
  if (
    !Number.isSafeInteger(policy.evaluationMaxAgeDays) ||
    !Number.isSafeInteger(policy.verificationMaxAgeDays) ||
    policy.evaluationMaxAgeDays < 0 ||
    policy.verificationMaxAgeDays < 0
  ) {
    return {
      code: "invalid_freshness_policy",
      message:
        "Evidence freshness limits must be nonnegative safe integers.",
    };
  }
  return undefined;
}

function validateAsOfDate(asOfDate: string): C2Error | undefined {
  if (!isValidIsoCalendarDate(asOfDate)) {
    return {
      code: "invalid_as_of_date",
      message: "asOfDate must be a valid ISO calendar date.",
    };
  }
  return undefined;
}

function validateRegistryResult<T>(
  records: readonly T[] | undefined,
): readonly T[] {
  return records ?? [];
}

function validateEvidenceIdentity(
  record:
    | TaskCapabilityEvidence
    | TaskQualityEvidence,
  providerId: AIProviderId,
  modelId: string,
  modelVersion: string,
  taskType: TaskType,
): C2Error | undefined {
  if (
    record.providerId !== providerId ||
    record.modelId !== modelId ||
    record.modelVersion !== modelVersion ||
    record.taskType !== taskType
  ) {
    return {
      code: "invalid_evidence_record",
      message:
        "Evidence provider, model, version, or task does not match the requested identity.",
      providerId: record.providerId,
      modelId: record.modelId,
      modelVersion: record.modelVersion,
    };
  }
  return undefined;
}

export function resolveTaskCapabilityEvidence(
  input: ResolveCapabilityInput,
): EvidenceResolution<TaskCapabilityEvidence> {
  const asOfError = validateAsOfDate(input.asOfDate);
  if (asOfError) {
    return { status: "missing", records: [], error: asOfError };
  }

  const policyError = validateFreshnessPolicy(input.policy);
  if (policyError) {
    return { status: "missing", records: [], error: policyError };
  }

  let raw: readonly TaskCapabilityEvidence[];
  try {
    raw = validateRegistryResult(
      input.registry.getCapabilityEvidence(
        input.providerId,
        input.modelId,
        input.modelVersion,
        input.taskType,
      ),
    );
  } catch {
    return {
      status: "missing",
      records: [],
      error: {
        code: "invalid_evidence_record",
        message: "Capability evidence registry access failed.",
      },
    };
  }

  const seenIds = new Set<string>();
  const matched: TaskCapabilityEvidence[] = [];
  for (const record of raw) {
    if (seenIds.has(record.evidenceId)) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Duplicate capability evidence ID.",
          evidenceId: record.evidenceId,
        },
      };
    }
    seenIds.add(record.evidenceId);

    const identityError = validateEvidenceIdentity(
      record,
      input.providerId,
      input.modelId,
      input.modelVersion,
      input.taskType,
    );
    if (identityError) {
      return {
        status: "missing",
        records: [],
        error: identityError,
      };
    }

    if (
      !record.evidenceId.trim() ||
      !record.sourceUrl.trim() ||
      !isValidIsoCalendarDate(record.verificationDate)
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Capability evidence record is incomplete or has an invalid date.",
          evidenceId: record.evidenceId,
        },
      };
    }

    let sourceUrl: URL;
    try {
      sourceUrl = new URL(record.sourceUrl);
    } catch {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Capability evidence sourceUrl is malformed.",
          evidenceId: record.evidenceId,
        },
      };
    }
    if (sourceUrl.protocol !== "https:") {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Capability evidence sourceUrl must use HTTPS.",
          evidenceId: record.evidenceId,
        },
      };
    }

    const verificationOrdinal = isoDateToOrdinal(record.verificationDate);
    const asOfOrdinal = isoDateToOrdinal(input.asOfDate);
    if (
      verificationOrdinal === undefined ||
      asOfOrdinal === undefined ||
      verificationOrdinal > asOfOrdinal
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_date",
          message: "Capability verification date is invalid or future.",
          evidenceId: record.evidenceId,
        },
      };
    }

    matched.push(record);
  }

  if (matched.length === 0) {
    return {
      status: "missing",
      records: [],
      warnings: [{
        code: "missing_task_capability_evidence",
        message: "No matching capability evidence was found.",
      }],
    };
  }

  const asOfOrdinal = isoDateToOrdinal(input.asOfDate)!;
  const freshVerifiedSupported = matched.filter((record) => {
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    return (
      record.status === "verified" &&
      record.taskCapabilitySupported &&
      asOfOrdinal - verificationOrdinal <= input.policy.verificationMaxAgeDays
    );
  });
  const freshVerifiedUnsupported = matched.filter((record) => {
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    return (
      record.status === "verified" &&
      !record.taskCapabilitySupported &&
      asOfOrdinal - verificationOrdinal <= input.policy.verificationMaxAgeDays
    );
  });
  const hasStale = matched.some((record) => {
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    return (
      asOfOrdinal - verificationOrdinal >
      input.policy.verificationMaxAgeDays
    );
  });
  const hasProvisional = matched.some(
    (record) => record.status === "provisional",
  );

  if (freshVerifiedSupported.length > 0 &&
      freshVerifiedUnsupported.length > 0) {
    return {
      status: "conflicting",
      records: matched,
      warnings: [{
        code: "conflicting_task_capability_evidence",
        message:
          "Matching capability evidence contains contradictory verified outcomes.",
      }],
    };
  }

  if (freshVerifiedSupported.length > 0) {
    return {
      status: "verified",
      records: freshVerifiedSupported,
      warnings: hasStale
        ? [{
            code: "stale_task_capability_evidence",
            message: "Some matching capability evidence is stale.",
          }]
        : hasProvisional
          ? [{
              code: "provisional_task_capability_evidence",
              message: "Some matching capability evidence is provisional.",
            }]
          : [],
    };
  }

  if (freshVerifiedUnsupported.length > 0) {
    return {
      status: "unverified",
      records: freshVerifiedUnsupported,
      warnings: [{
        code: "candidate_task_type_mismatch",
        message:
          "Verified capability evidence says the model does not support this task.",
      }],
    };
  }

  if (hasStale) {
    return {
      status: "stale",
      records: matched,
      warnings: [{
        code: "stale_task_capability_evidence",
        message: "Matching capability evidence is stale.",
      }],
    };
  }

  if (hasProvisional) {
    return {
      status: "provisional",
      records: matched,
      warnings: [{
        code: "provisional_task_capability_evidence",
        message: "Matching capability evidence is provisional.",
      }],
    };
  }

  return {
    status: "unverified",
    records: matched,
    warnings: [{
      code: "missing_task_capability_evidence",
      message: "No fresh verified capability evidence supports this task.",
    }],
  };
}
