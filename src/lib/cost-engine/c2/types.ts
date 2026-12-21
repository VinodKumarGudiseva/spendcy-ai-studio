import type {
  AIProviderId,
  QualityRequirement,
  TaskType,
  WorkloadLine,
} from "@/lib/domain/types";

export type EvidenceStatus =
  | "verified"
  | "provisional"
  | "conflicting"
  | "stale"
  | "unverified"
  | "missing";

export interface EvidenceFreshnessPolicy {
  evaluationMaxAgeDays: number;
  verificationMaxAgeDays: number;
}

export type TaskCapabilityEvidenceStatus =
  | "verified"
  | "provisional"
  | "unverified";

export interface TaskCapabilityEvidence {
  evidenceId: string;
  providerId: AIProviderId;
  modelId: string;
  modelVersion: string;
  taskType: TaskType;
  status: TaskCapabilityEvidenceStatus;
  sourceUrl: string;
  verificationDate: string;
  reviewer: string;
  taskCapabilitySupported: boolean;
  limitations: readonly string[];
}

export type QualityEvidenceStatus =
  | "verified"
  | "provisional"
  | "conflicting"
  | "stale"
  | "unverified";

export type EvidenceSourceKind =
  | "independent_benchmark"
  | "reproducible_internal_eval";

export interface TaskQualityEvidence {
  evidenceId: string;
  providerId: AIProviderId;
  modelId: string;
  modelVersion: string;
  taskType: TaskType;
  status: QualityEvidenceStatus;
  sourceKind: EvidenceSourceKind;
  benchmarkOrEvaluationName: string;
  datasetName: string;
  datasetVersion: string;
  methodology: string;
  harnessName: string;
  harnessVersion: string;
  metricName: string;
  measuredScore: string;
  acceptanceThreshold: string;
  thresholdDirection: "higher" | "lower";
  sourceUrl: string;
  evaluationDate: string;
  verificationDate: string;
  reviewer: string;
  limitations: readonly string[];
  qualityRequirementsSupported: readonly QualityRequirement[];
}

export interface TaskCapabilityEvidenceRegistry {
  getCapabilityEvidence(
    providerId: AIProviderId,
    modelId: string,
    modelVersion: string,
    taskType: TaskType,
  ): readonly TaskCapabilityEvidence[];
}

export interface TaskQualityEvidenceRegistry {
  getQualityEvidence(
    providerId: AIProviderId,
    modelId: string,
    modelVersion: string,
    taskType: TaskType,
  ): readonly TaskQualityEvidence[];
}

export interface DowngradeModelMetadataRecord {
  providerId: AIProviderId;
  modelId: string;
  modelVersion: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  metadataSourceUrl: string;
  verificationDate: string;
  reviewer: string;
}

export interface DowngradeModelMetadataRegistry {
  getMetadata(
    providerId: AIProviderId,
    modelId: string,
  ): DowngradeModelMetadataRecord | undefined;
}

export type ContextCompatibilityStatus =
  | "strict_maximum"
  | "strict_percentile"
  | "average_estimate"
  | "unknown"
  | "exceeded";

export interface ContextPercentile {
  percentile: number;
  inputTokensPerRequest: number;
  outputTokensPerRequest: number;
}

export interface ContextDistributionInput {
  maximumInputTokensPerRequest?: number;
  maximumOutputTokensPerRequest?: number;
  percentiles?: readonly ContextPercentile[];
}

export interface ContextEvaluationInput {
  workload: WorkloadLine;
  candidateContextWindowTokens?: number;
  candidateMaxOutputTokens?: number;
  contextDistribution?: ContextDistributionInput;
  strictContextPercentile?: number;
}

export interface ContextCompatibilityResult {
  status: ContextCompatibilityStatus;
  compatible: boolean;
  strict: boolean;
  averageOnly: boolean;
  requestedInputTokens: number;
  requestedOutputTokens: number;
  contextWindowTokens?: number;
  maxOutputTokens?: number;
  warnings: readonly C2Warning[];
}

export type C2WarningCode =
  | "model_metadata_missing"
  | "model_version_missing"
  | "model_version_mismatch"
  | "metadata_verification_age_unclassified"
  | "missing_task_capability_evidence"
  | "provisional_task_capability_evidence"
  | "stale_task_capability_evidence"
  | "conflicting_task_capability_evidence"
  | "missing_task_quality_evidence"
  | "provisional_task_quality_evidence"
  | "stale_task_quality_evidence"
  | "conflicting_task_quality_evidence"
  | "invalid_evidence_record"
  | "context_metadata_unknown"
  | "average_context_estimate"
  | "context_limit_exceeded"
  | "max_output_unknown"
  | "output_limit_exceeded"
  | "invalid_strict_percentile"
  | "strict_percentile_unavailable"
  | "duplicate_percentile"
  | "candidate_task_type_mismatch"
  | "candidate_quality_threshold_not_met";

export interface C2Warning {
  code: C2WarningCode;
  message: string;
  providerId?: AIProviderId;
  modelId?: string;
  modelVersion?: string;
  evidenceId?: string;
}

export type C2ErrorCode =
  | "invalid_as_of_date"
  | "invalid_freshness_policy"
  | "invalid_evidence_record"
  | "invalid_evidence_date"
  | "invalid_context_distribution";

export interface C2Error {
  code: C2ErrorCode;
  message: string;
  providerId?: AIProviderId;
  modelId?: string;
  modelVersion?: string;
  evidenceId?: string;
}
