import type {
  QualityRequirement,
  AIProviderId,
  TaskType,
} from "@/lib/domain/types";
import type {
  EvidenceFreshnessPolicy,
  TaskQualityEvidence,
  TaskQualityEvidenceRegistry,
} from "@/lib/cost-engine/c2/types";
import {
  isoDateToOrdinal,
  isValidIsoCalendarDate,
  validateFreshnessPolicy,
} from "@/lib/cost-engine/c2/evidence";
import type { EvidenceResolution } from "@/lib/cost-engine/c2/evidence";

export interface ResolveQualityInput {
  asOfDate: string;
  policy: EvidenceFreshnessPolicy;
  providerId: AIProviderId;
  modelId: string;
  modelVersion: string;
  taskType: TaskType;
  qualityRequirement: QualityRequirement;
  registry: TaskQualityEvidenceRegistry;
}

interface ExactDecimal {
  numerator: bigint;
  denominator: bigint;
}

function parseExactDecimal(value: string): ExactDecimal | undefined {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return undefined;
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, "");
  let numerator = BigInt(digits || "0");
  if (negative) numerator = -numerator;
  const denominator = BigInt(10) ** BigInt(fraction.length);
  return { numerator, denominator };
}

function compareExactDecimals(
  measured: ExactDecimal,
  threshold: ExactDecimal,
  direction: "higher" | "lower",
): boolean {
  const measuredScaled =
    measured.numerator * threshold.denominator;
  const thresholdScaled =
    threshold.numerator * measured.denominator;
  return direction === "higher"
    ? measuredScaled >= thresholdScaled
    : measuredScaled <= thresholdScaled;
}

export function resolveTaskQualityEvidence(
  input: ResolveQualityInput,
): EvidenceResolution<TaskQualityEvidence> {
  if (!isValidIsoCalendarDate(input.asOfDate)) {
    return {
      status: "missing",
      records: [],
      error: {
        code: "invalid_as_of_date",
        message: "asOfDate must be a valid ISO calendar date.",
      },
    };
  }

  const policyError = validateFreshnessPolicy(input.policy);
  if (policyError) {
    return { status: "missing", records: [], error: policyError };
  }

  let raw: readonly TaskQualityEvidence[];
  try {
    raw = input.registry.getQualityEvidence(
      input.providerId,
      input.modelId,
      input.modelVersion,
      input.taskType,
    ) ?? [];
  } catch {
    return {
      status: "missing",
      records: [],
      error: {
        code: "invalid_evidence_record",
        message: "Quality evidence registry access failed.",
      },
    };
  }

  const seenIds = new Set<string>();
  const matched: TaskQualityEvidence[] = [];
  const asOfOrdinal = isoDateToOrdinal(input.asOfDate)!;

  for (const record of raw) {
    if (seenIds.has(record.evidenceId)) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Duplicate quality evidence ID.",
          evidenceId: record.evidenceId,
        },
      };
    }
    seenIds.add(record.evidenceId);

    if (
      record.providerId !== input.providerId ||
      record.modelId !== input.modelId ||
      record.modelVersion !== input.modelVersion ||
      record.taskType !== input.taskType
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message:
            "Quality evidence provider, model, version, or task does not match.",
          evidenceId: record.evidenceId,
        },
      };
    }

    if (
      !record.evidenceId.trim() ||
      !record.benchmarkOrEvaluationName.trim() ||
      !record.datasetName.trim() ||
      !record.datasetVersion.trim() ||
      !record.methodology.trim() ||
      !record.harnessName.trim() ||
      !record.harnessVersion.trim() ||
      !record.metricName.trim() ||
      !record.sourceUrl.trim() ||
      !record.reviewer.trim() ||
      !isValidIsoCalendarDate(record.evaluationDate) ||
      !isValidIsoCalendarDate(record.verificationDate)
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Quality evidence record is incomplete or has an invalid date.",
          evidenceId: record.evidenceId,
        },
      };
    }

    if (
      record.sourceKind !== "independent_benchmark" &&
      record.sourceKind !== "reproducible_internal_eval"
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message:
            "Provider documentation is not quality evidence.",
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
          message: "Quality evidence sourceUrl is malformed.",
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
          message: "Quality evidence sourceUrl must use HTTPS.",
          evidenceId: record.evidenceId,
        },
      };
    }

    const evaluationOrdinal = isoDateToOrdinal(record.evaluationDate)!;
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    if (
      evaluationOrdinal > asOfOrdinal ||
      verificationOrdinal > asOfOrdinal ||
      verificationOrdinal < evaluationOrdinal
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_date",
          message:
            "Quality evidence date is invalid or future relative to asOfDate.",
          evidenceId: record.evidenceId,
        },
      };
    }

    const measured = parseExactDecimal(record.measuredScore);
    const threshold = parseExactDecimal(record.acceptanceThreshold);
    if (!measured || !threshold) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message:
            "Quality evidence metric or threshold is not a valid exact decimal.",
          evidenceId: record.evidenceId,
        },
      };
    }

    if (
      record.thresholdDirection !== "higher" &&
      record.thresholdDirection !== "lower"
    ) {
      return {
        status: "missing",
        records: [],
        error: {
          code: "invalid_evidence_record",
          message: "Quality evidence threshold direction is invalid.",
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
        code: "missing_task_quality_evidence",
        message: "No matching quality evidence was found.",
      }],
    };
  }

  if (matched.some((record) => record.status === "conflicting")) {
    return {
      status: "conflicting",
      records: matched,
      warnings: [{
        code: "conflicting_task_quality_evidence",
        message: "Matching quality evidence is marked conflicting.",
      }],
    };
  }

  const stale = matched.filter((record) => {
    const evaluationOrdinal = isoDateToOrdinal(record.evaluationDate)!;
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    return (
      record.status === "stale" ||
      asOfOrdinal - evaluationOrdinal >
        input.policy.evaluationMaxAgeDays ||
      asOfOrdinal - verificationOrdinal >
        input.policy.verificationMaxAgeDays
    );
  });

  const freshVerified = matched.filter((record) => {
    const evaluationOrdinal = isoDateToOrdinal(record.evaluationDate)!;
    const verificationOrdinal = isoDateToOrdinal(record.verificationDate)!;
    return (
      record.status === "verified" &&
      asOfOrdinal - evaluationOrdinal <=
        input.policy.evaluationMaxAgeDays &&
      asOfOrdinal - verificationOrdinal <=
        input.policy.verificationMaxAgeDays
    );
  });

  const comparableGroups = new Map<string, TaskQualityEvidence[]>();
  for (const record of freshVerified) {
    const key = [
      record.providerId,
      record.modelId,
      record.modelVersion,
      record.taskType,
      record.benchmarkOrEvaluationName,
      record.datasetName,
      record.datasetVersion,
      record.metricName,
      record.methodology,
      record.harnessName,
      record.harnessVersion,
      record.acceptanceThreshold,
      record.thresholdDirection,
    ].join("|");
    const group = comparableGroups.get(key) ?? [];
    group.push(record);
    comparableGroups.set(key, group);
  }

  let conflicting = false;
  for (const group of comparableGroups.values()) {
    const outcomes = group.map((record) => {
      const measured = parseExactDecimal(record.measuredScore)!;
      const threshold = parseExactDecimal(record.acceptanceThreshold)!;
      return compareExactDecimals(
        measured,
        threshold,
        record.thresholdDirection,
      );
    });
    if (outcomes.some((outcome) => outcome) &&
        outcomes.some((outcome) => !outcome)) {
      conflicting = true;
    }
  }

  if (conflicting) {
    return {
      status: "conflicting",
      records: freshVerified,
      warnings: [{
        code: "conflicting_task_quality_evidence",
        message:
          "Comparable fresh verified quality evidence has contradictory threshold outcomes.",
      }],
    };
  }

  const passes = freshVerified.filter((record) => {
    const measured = parseExactDecimal(record.measuredScore)!;
    const threshold = parseExactDecimal(record.acceptanceThreshold)!;
    return (
      record.qualityRequirementsSupported.includes(
        input.qualityRequirement,
      ) &&
      compareExactDecimals(
        measured,
        threshold,
        record.thresholdDirection,
      )
    );
  });

  if (passes.length > 0) {
    return {
      status: "verified",
      records: passes,
      warnings: stale.length > 0
        ? [{
            code: "stale_task_quality_evidence",
            message: "Some matching quality evidence is stale.",
          }]
        : [],
    };
  }

  if (stale.length > 0) {
    return {
      status: "stale",
      records: stale,
      warnings: [{
        code: "stale_task_quality_evidence",
        message: "Matching quality evidence is stale.",
      }],
    };
  }

  if (matched.some((record) => record.status === "provisional")) {
    return {
      status: "provisional",
      records: matched,
      warnings: [{
        code: "provisional_task_quality_evidence",
        message: "Matching quality evidence is provisional.",
      }],
    };
  }

  if (matched.some((record) => record.status === "unverified")) {
    return {
      status: "unverified",
      records: matched,
      warnings: [{
        code: "missing_task_quality_evidence",
        message: "Matching quality evidence is unverified.",
      }],
    };
  }

  return {
    status: "unverified",
    records: matched,
    warnings: [{
      code: "candidate_quality_threshold_not_met",
      message:
        "Matching quality evidence does not satisfy the requested threshold.",
    }],
  };
}
