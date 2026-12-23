import type {
  AIProviderId,
  WorkloadLine,
} from "@/lib/domain/types";
import { calculateBaselineCost, calculateBaselineLine } from "@/lib/cost-engine/baseline";
import { resolveBaselineModel } from "@/lib/cost-engine/billing-resolution";
import type {
  BaselineAggregateResult,
  BaselineCalculationInput,
  BaselineError,
  BaselineLineResult,
  BaselineWarning,
  BillingVariantSelection,
} from "@/lib/cost-engine/types";
import { resolveTaskCapabilityEvidence } from "@/lib/cost-engine/c2/evidence";
import { resolveTaskQualityEvidence } from "@/lib/cost-engine/c2/quality-evidence";
import { resolveModelMetadata } from "@/lib/cost-engine/c2/metadata";
import { evaluateContextCompatibility } from "@/lib/cost-engine/c2/context";
import type {
  C2Error,
  ContextDistributionInput,
  DowngradeModelMetadataRegistry,
  EvidenceFreshnessPolicy,
  TaskCapabilityEvidenceRegistry,
  TaskQualityEvidenceRegistry,
} from "@/lib/cost-engine/c2/types";

export interface Phase2CandidateEvaluationInput {
  baseline: BaselineCalculationInput;
  expectedBaseline: BaselineAggregateResult;
  targetWorkloadId: string;
  candidateProviderId: AIProviderId;
  candidateModelId: string;
  candidateBillingVariantSelection?: BillingVariantSelection;
  contextDistribution?: ContextDistributionInput;
  strictContextPercentile?: number;
  asOfDate: string;
  freshnessPolicy: EvidenceFreshnessPolicy;
  capabilityEvidenceRegistry: TaskCapabilityEvidenceRegistry;
  qualityEvidenceRegistry: TaskQualityEvidenceRegistry;
  metadataRegistry: DowngradeModelMetadataRegistry;
}

export type Phase2GlobalErrorCode =
  | "invalid_evaluation_input"
  | "target_workload_not_found"
  | "duplicate_target_workload_id"
  | "baseline_calculation_error"
  | "baseline_aggregate_mismatch"
  | "baseline_line_mismatch"
  | "baseline_target_line_mismatch"
  | "invalid_as_of_date"
  | "invalid_freshness_policy"
  | "invalid_metadata_registry";

export type Phase2CandidateRejectionCode =
  | "candidate_model_missing"
  | "candidate_model_inactive"
  | "candidate_pricing_unverified"
  | "candidate_identity_mismatch"
  | "candidate_invalid_workload"
  | "candidate_model_metadata_missing"
  | "candidate_model_version_missing"
  | "candidate_model_version_mismatch"
  | "candidate_model_metadata_invalid"
  | "candidate_context_metadata_missing"
  | "candidate_output_metadata_missing"
  | "capability_evidence_missing"
  | "capability_evidence_provisional"
  | "capability_evidence_stale"
  | "capability_evidence_conflicting"
  | "capability_evidence_unverified"
  | "capability_evidence_malformed"
  | "quality_evidence_missing"
  | "quality_evidence_provisional"
  | "quality_evidence_stale"
  | "quality_evidence_conflicting"
  | "quality_evidence_unverified"
  | "quality_evidence_malformed"
  | "quality_requirement_not_met"
  | "context_unknown"
  | "context_strict_maximum_exceeded"
  | "context_strict_percentile_exceeded"
  | "context_average_only"
  | "candidate_billing_selection_identity_mismatch"
  | "candidate_billing_variant_selection_required"
  | "candidate_billing_variant_not_found"
  | "candidate_billing_variant_extra_dimension"
  | "candidate_billing_variant_missing_dimension"
  | "candidate_billing_variant_duplicate"
  | "candidate_billing_variant_ambiguous"
  | "candidate_pricing_missing_input"
  | "candidate_pricing_missing_output"
  | "candidate_pricing_malformed_input"
  | "candidate_pricing_malformed_output"
  | "candidate_pricing_negative_input"
  | "candidate_pricing_negative_output"
  | "candidate_pricing_non_finite_input"
  | "candidate_pricing_non_finite_output"
  | "candidate_pricing_precision_unsupported"
  | "candidate_zero_pricing_evidence_missing"
  | "candidate_zero_pricing_evidence_invalid"
  | "candidate_pricing_failed"
  | "candidate_model_metadata_stale"
  | "candidate_not_cheaper";

export interface Phase2CandidateRejection {
  code: Phase2CandidateRejectionCode;
  providerId?: AIProviderId;
  modelId?: string;
  modelVersion?: string;
  evidenceId?: string;
  detail?: string;
}

export type Phase2WarningCode =
  | "metadata_verification_age_unclassified"
  | "baseline_warning";

export interface Phase2Warning {
  code: Phase2WarningCode;
  message: string;
  providerId?: AIProviderId;
  modelId?: string;
  modelVersion?: string;
  variantLabel?: string;
}

export interface Phase2CandidateEvaluationSuccess {
  status: "accepted";
  targetWorkloadId: string;
  baselineMonthlyCostCents: bigint;
  candidateMonthlyCostCents: bigint;
  monthlySavingsCents: bigint;
  warnings: readonly Phase2Warning[];
}

export interface Phase2CandidateEvaluationRejected {
  status: "rejected";
  targetWorkloadId: string;
  candidateProviderId: AIProviderId;
  candidateModelId: string;
  reasons: readonly Phase2CandidateRejection[];
  warnings: readonly Phase2Warning[];
}

export interface Phase2CandidateEvaluationError {
  status: "error";
  code: Phase2GlobalErrorCode;
  message: string;
  baselineErrors?: readonly BaselineError[];
  c2Errors?: readonly C2Error[];
}

export type Phase2CandidateEvaluationResult =
  | Phase2CandidateEvaluationSuccess
  | Phase2CandidateEvaluationRejected
  | Phase2CandidateEvaluationError;

function globalError(
  code: Phase2GlobalErrorCode,
  message: string,
  baselineErrors?: readonly BaselineError[],
  c2Errors?: readonly C2Error[],
): Phase2CandidateEvaluationError {
  return { status: "error", code, message, baselineErrors, c2Errors };
}

function rejected(
  input: Phase2CandidateEvaluationInput,
  reasons: readonly Phase2CandidateRejection[],
  warnings: readonly Phase2Warning[] = [],
): Phase2CandidateEvaluationRejected {
  return {
    status: "rejected",
    targetWorkloadId: input.targetWorkloadId,
    candidateProviderId: input.candidateProviderId,
    candidateModelId: input.candidateModelId,
    reasons,
    warnings,
  };
}

function convertBaselineWarnings(
  warnings: readonly BaselineWarning[],
): readonly Phase2Warning[] {
  return warnings.map((warning) => ({
    code: "baseline_warning",
    message: warning.message,
    providerId: warning.providerId,
    modelId: warning.modelId,
    variantLabel: warning.variantLabel,
  }));
}

function warningsEqual(
  actual: readonly BaselineWarning[],
  expected: readonly BaselineWarning[],
): boolean {
  if (actual.length !== expected.length) return false;
  return actual.every((warning, index) => {
    const other = expected[index];
    return (
      warning.code === other.code &&
      warning.message === other.message &&
      warning.workloadId === other.workloadId &&
      warning.providerId === other.providerId &&
      warning.modelId === other.modelId &&
      warning.variantLabel === other.variantLabel
    );
  });
}

function lineEqual(
  actual: BaselineLineResult,
  expected: BaselineLineResult,
): boolean {
  return (
    actual.workloadId === expected.workloadId &&
    actual.workloadName === expected.workloadName &&
    actual.providerId === expected.providerId &&
    actual.modelId === expected.modelId &&
    actual.modelName === expected.modelName &&
    actual.monthlyInputTokens === expected.monthlyInputTokens &&
    actual.monthlyOutputTokens === expected.monthlyOutputTokens &&
    actual.inputCostCents === expected.inputCostCents &&
    actual.outputCostCents === expected.outputCostCents &&
    actual.monthlyCostCents === expected.monthlyCostCents &&
    actual.inputCostUsd === expected.inputCostUsd &&
    actual.outputCostUsd === expected.outputCostUsd &&
    actual.monthlyCostUsd === expected.monthlyCostUsd &&
    warningsEqual(actual.warnings, expected.warnings)
  );
}

function aggregateEqual(
  actual: BaselineAggregateResult,
  expected: BaselineAggregateResult,
): boolean {
  if (
    actual.monthlyInputTokens !== expected.monthlyInputTokens ||
    actual.monthlyOutputTokens !== expected.monthlyOutputTokens ||
    actual.inputCostCents !== expected.inputCostCents ||
    actual.outputCostCents !== expected.outputCostCents ||
    actual.monthlyCostCents !== expected.monthlyCostCents ||
    actual.inputCostUsd !== expected.inputCostUsd ||
    actual.outputCostUsd !== expected.outputCostUsd ||
    actual.monthlyCostUsd !== expected.monthlyCostUsd ||
    !warningsEqual(actual.warnings, expected.warnings)
  ) {
    return false;
  }
  return true;
}

function mapCandidateBillingError(
  error: BaselineError,
): Phase2CandidateRejection {
  const map: Partial<Record<BaselineError["code"], Phase2CandidateRejectionCode>> = {
    invalid_workload: "candidate_invalid_workload",
    model_not_found: "candidate_model_missing",
    provider_model_mismatch: "candidate_identity_mismatch",
    inactive_model: "candidate_model_inactive",
    missing_input_price: "candidate_pricing_missing_input",
    missing_output_price: "candidate_pricing_missing_output",
    malformed_input_price: "candidate_pricing_malformed_input",
    malformed_output_price: "candidate_pricing_malformed_output",
    negative_input_price: "candidate_pricing_negative_input",
    negative_output_price: "candidate_pricing_negative_output",
    non_finite_input_price: "candidate_pricing_non_finite_input",
    non_finite_output_price: "candidate_pricing_non_finite_output",
    unsupported_price_precision: "candidate_pricing_precision_unsupported",
    missing_zero_pricing_evidence: "candidate_zero_pricing_evidence_missing",
    invalid_zero_pricing_evidence: "candidate_zero_pricing_evidence_invalid",
    unverified_price: "candidate_pricing_unverified",
    billing_variant_selection_required: "candidate_billing_variant_selection_required",
    billing_variant_not_found: "candidate_billing_variant_not_found",
    billing_variant_extra_dimension: "candidate_billing_variant_extra_dimension",
    billing_variant_missing_dimension: "candidate_billing_variant_missing_dimension",
    billing_variant_duplicate: "candidate_billing_variant_duplicate",
    billing_variant_ambiguous: "candidate_billing_variant_ambiguous",
  };

  return {
    code: map[error.code] ?? "candidate_pricing_failed",
    providerId: error.providerId,
    modelId: error.modelId,
    detail: error.message,
  };
}

function hasTargetLineMismatch(
  replayLine: BaselineLineResult,
  expectedLine: BaselineLineResult,
): boolean {
  return !lineEqual(replayLine, expectedLine);
}

export function evaluateDowngradeCandidate(
  input: Phase2CandidateEvaluationInput,
): Phase2CandidateEvaluationResult {
  if (
    !input ||
    !input.baseline ||
    !Array.isArray(input.baseline.workloads) ||
    !input.expectedBaseline ||
    typeof input.targetWorkloadId !== "string" ||
    !input.targetWorkloadId.trim() ||
    typeof input.candidateProviderId !== "string" ||
    typeof input.candidateModelId !== "string" ||
    !input.candidateModelId.trim()
  ) {
    return globalError(
      "invalid_evaluation_input",
      "The downgrade candidate evaluation input is malformed.",
    );
  }

  const targetMatches = input.baseline.workloads.filter(
    (workload) => workload.id === input.targetWorkloadId,
  );
  if (targetMatches.length === 0) {
    return globalError(
      "target_workload_not_found",
      `No workload has ID ${input.targetWorkloadId}.`,
    );
  }
  if (targetMatches.length > 1) {
    return globalError(
      "duplicate_target_workload_id",
      `More than one workload has ID ${input.targetWorkloadId}.`,
    );
  }
  const targetWorkload = targetMatches[0];

  const replay = calculateBaselineCost(input.baseline);
  if (replay.status === "error") {
    return globalError(
      "baseline_calculation_error",
      "The original baseline could not be recalculated.",
      replay.errors,
    );
  }

  if (!aggregateEqual(replay.data, input.expectedBaseline)) {
    return globalError(
      "baseline_aggregate_mismatch",
      "The recalculated baseline aggregate does not match the supplied baseline.",
    );
  }

  if (replay.data.lineResults.length !== input.expectedBaseline.lineResults.length) {
    return globalError(
      "baseline_line_mismatch",
      "The recalculated baseline line count does not match the supplied baseline.",
    );
  }
  for (let index = 0; index < replay.data.lineResults.length; index += 1) {
    const replayLine = replay.data.lineResults[index];
    const expectedLine = input.expectedBaseline.lineResults[index];
    if (!lineEqual(replayLine, expectedLine)) {
      return globalError(
        replayLine.workloadId === input.targetWorkloadId ||
        expectedLine.workloadId === input.targetWorkloadId
          ? "baseline_target_line_mismatch"
          : "baseline_line_mismatch",
        replayLine.workloadId === input.targetWorkloadId ||
        expectedLine.workloadId === input.targetWorkloadId
          ? "The target baseline line does not match the supplied baseline."
          : "A recalculated baseline line does not match the supplied baseline.",
      );
    }
  }

  const replayTargetLines = replay.data.lineResults.filter(
    (line) => line.workloadId === input.targetWorkloadId,
  );
  const expectedTargetLines = input.expectedBaseline.lineResults.filter(
    (line) => line.workloadId === input.targetWorkloadId,
  );
  if (replayTargetLines.length !== 1 || expectedTargetLines.length !== 1) {
    return globalError(
      "baseline_target_line_mismatch",
      "The target workload line is missing or not unique in the baseline.",
    );
  }
  if (hasTargetLineMismatch(replayTargetLines[0], expectedTargetLines[0])) {
    return globalError(
      "baseline_target_line_mismatch",
      "The target baseline line does not match the supplied baseline.",
    );
  }

  const replayWarnings = convertBaselineWarnings(replay.data.warnings);
  const candidateResolution = resolveBaselineModel(
    input.candidateProviderId,
    input.candidateModelId,
    input.targetWorkloadId,
  );
  if ("code" in candidateResolution) {
    const code =
      candidateResolution.code === "model_not_found"
        ? "candidate_model_missing"
        : candidateResolution.code === "inactive_model"
          ? "candidate_model_inactive"
          : candidateResolution.code === "unverified_price"
            ? "candidate_pricing_unverified"
            : "candidate_pricing_failed";
    return rejected(
      input,
      [{
        code,
        providerId: candidateResolution.providerId,
        modelId: candidateResolution.modelId,
        detail: candidateResolution.message,
      }],
      replayWarnings,
    );
  }
  const candidateModel = candidateResolution.model;
    if (
    candidateResolution.warnings.some(
      (warning) => warning.code === "provisional_price",
    )
  ) {
    return rejected(
      input,
      [{
        code: "candidate_pricing_unverified",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        detail:
          "Candidate pricing is provisional and cannot qualify for an optimization recommendation.",
      }],
      replayWarnings,
    );
  }
  const metadataResolution = resolveModelMetadata(
    input.metadataRegistry,
    input.candidateProviderId,
    input.candidateModelId,
    input.asOfDate,
    input.freshnessPolicy,
  );
  if (metadataResolution.error?.code === "invalid_as_of_date") {
    return globalError(
      "invalid_as_of_date",
      metadataResolution.error.message,
      undefined,
      [metadataResolution.error],
    );
  }
  if (metadataResolution.error?.code === "invalid_freshness_policy") {
    return globalError(
      "invalid_freshness_policy",
      metadataResolution.error.message,
      undefined,
      [metadataResolution.error],
    );
  }
  if (metadataResolution.status === "missing") {
    if (metadataResolution.error) {
      return rejected(
        input,
        [{
          code: "candidate_model_metadata_invalid",
          providerId: input.candidateProviderId,
          modelId: input.candidateModelId,
          detail: metadataResolution.error.message,
        }],
        replayWarnings,
      );
    }
    return rejected(
      input,
      [{
        code: "candidate_model_metadata_missing",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        detail: metadataResolution.warnings[0]?.message,
      }],
      replayWarnings,
    );
  }
    const staleMetadataWarning = metadataResolution.warnings.find(
    (warning) => warning.code === "metadata_verification_age_unclassified",
  );

  if (staleMetadataWarning) {
    return rejected(
      input,
      [{
        code: "candidate_model_metadata_stale",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        detail:
          "Candidate model metadata exceeds the configured verification freshness policy.",
      }],
      replayWarnings,
    );
  }
  const metadata = metadataResolution.metadata!;
  const warnings: Phase2Warning[] = [...replayWarnings];
  for (const warning of metadataResolution.warnings) {
    if (warning.code === "metadata_verification_age_unclassified") {
      warnings.push({
        code: "metadata_verification_age_unclassified",
        message: warning.message,
        providerId: warning.providerId,
        modelId: warning.modelId,
        modelVersion: warning.modelVersion,
      });
    }
  }

  const capabilityResolution = resolveTaskCapabilityEvidence({
    asOfDate: input.asOfDate,
    policy: input.freshnessPolicy,
    providerId: input.candidateProviderId,
    modelId: input.candidateModelId,
    modelVersion: metadata.modelVersion,
    taskType: targetWorkload.taskType,
    registry: input.capabilityEvidenceRegistry,
  });
  if (capabilityResolution.error) {
    return rejected(
      input,
      [{
        code: "capability_evidence_malformed",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
        evidenceId: capabilityResolution.error.evidenceId,
        detail: capabilityResolution.error.message,
      }],
      warnings,
    );
  }
  if (capabilityResolution.status !== "verified") {
    const map: Partial<Record<typeof capabilityResolution.status, Phase2CandidateRejectionCode>> = {
      missing: "capability_evidence_missing",
      provisional: "capability_evidence_provisional",
      stale: "capability_evidence_stale",
      conflicting: "capability_evidence_conflicting",
      unverified: "capability_evidence_unverified",
    };
    return rejected(
      input,
      [{
        code: map[capabilityResolution.status] ?? "capability_evidence_missing",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
      }],
      warnings,
    );
  }

  const qualityResolution = resolveTaskQualityEvidence({
    asOfDate: input.asOfDate,
    policy: input.freshnessPolicy,
    providerId: input.candidateProviderId,
    modelId: input.candidateModelId,
    modelVersion: metadata.modelVersion,
    taskType: targetWorkload.taskType,
    qualityRequirement: targetWorkload.qualityRequirement,
    registry: input.qualityEvidenceRegistry,
  });
  if (qualityResolution.error) {
    return rejected(
      input,
      [{
        code: "quality_evidence_malformed",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
        evidenceId: qualityResolution.error.evidenceId,
        detail: qualityResolution.error.message,
      }],
      warnings,
    );
  }
  if (qualityResolution.status !== "verified") {
    const map: Partial<Record<typeof qualityResolution.status, Phase2CandidateRejectionCode>> = {
      missing: "quality_evidence_missing",
      provisional: "quality_evidence_provisional",
      stale: "quality_evidence_stale",
      conflicting: "quality_evidence_conflicting",
      unverified: "quality_evidence_unverified",
    };
    const thresholdNotMet =
      qualityResolution.status === "unverified" &&
      qualityResolution.warnings?.some(
        (warning) => warning.code === "candidate_quality_threshold_not_met",
      ) === true;
    const code = thresholdNotMet
      ? "quality_requirement_not_met"
      : (map[qualityResolution.status] ?? "quality_evidence_missing");
    return rejected(
      input,
      [{
        code,
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
      }],
      warnings,
    );
  }

  const context = evaluateContextCompatibility({
    workload: targetWorkload,
    candidateContextWindowTokens: metadata.contextWindowTokens,
    candidateMaxOutputTokens: metadata.maxOutputTokens,
    contextDistribution: input.contextDistribution,
    strictContextPercentile: input.strictContextPercentile,
  });
  if (
    context.status === "strict_maximum" ||
    context.status === "strict_percentile"
  ) {
    if (!context.compatible || !context.strict || context.averageOnly) {
      return rejected(
        input,
        [{
          code: "context_unknown",
          providerId: input.candidateProviderId,
          modelId: input.candidateModelId,
          modelVersion: metadata.modelVersion,
        }],
        warnings,
      );
    }
  } else if (context.status === "exceeded") {
    if (context.strict && !context.averageOnly) {
      return rejected(
        input,
        [{
          code:
            input.strictContextPercentile !== undefined
              ? "context_strict_percentile_exceeded"
              : "context_strict_maximum_exceeded",
          providerId: input.candidateProviderId,
          modelId: input.candidateModelId,
          modelVersion: metadata.modelVersion,
          detail: context.warnings.map((warning) => warning.message).join("; "),
        }],
        warnings,
      );
    }
    return rejected(
      input,
      [{
        code: "context_average_only",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
      }],
      warnings,
    );
  } else if (context.status === "average_estimate") {
    return rejected(
      input,
      [{
        code: "context_average_only",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
      }],
      warnings,
    );
  } else {
    return rejected(
      input,
      [{
        code: "context_unknown",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        modelVersion: metadata.modelVersion,
        detail: context.warnings.map((warning) => warning.message).join("; "),
      }],
      warnings,
    );
  }

  const candidateSelection = input.candidateBillingVariantSelection;
  if (
    candidateSelection &&
    (
      candidateSelection.providerId !== input.candidateProviderId ||
      candidateSelection.modelId !== input.candidateModelId
    )
  ) {
    return rejected(
      input,
      [{
        code: "candidate_billing_selection_identity_mismatch",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        detail: "Candidate billing selection provider/model does not match the candidate.",
      }],
      warnings,
    );
  }

  const candidateWorkload: WorkloadLine = {
    ...targetWorkload,
    providerId: input.candidateProviderId,
    modelId: input.candidateModelId,
  };
  const candidateLine = calculateBaselineLine(
    candidateWorkload,
    candidateModel,
    candidateSelection,
  );
  if ("code" in candidateLine) {
    return rejected(
      input,
      [mapCandidateBillingError(candidateLine)],
      warnings,
    );
  }

  const targetBaselineLine = replayTargetLines[0];
  const candidateMonthlyCostCents = candidateLine.monthlyCostCents;
  const baselineMonthlyCostCents = targetBaselineLine.monthlyCostCents;
  if (candidateMonthlyCostCents >= baselineMonthlyCostCents) {
    return rejected(
      input,
      [{
        code: "candidate_not_cheaper",
        providerId: input.candidateProviderId,
        modelId: input.candidateModelId,
        detail:
          `Candidate cost ${candidateMonthlyCostCents} cents is not lower than ` +
          `baseline cost ${baselineMonthlyCostCents} cents.`,
      }],
      warnings,
    );
  }

  return {
    status: "accepted",
    targetWorkloadId: input.targetWorkloadId,
    baselineMonthlyCostCents,
    candidateMonthlyCostCents,
    monthlySavingsCents:
      baselineMonthlyCostCents - candidateMonthlyCostCents,
    warnings,
  };
}
