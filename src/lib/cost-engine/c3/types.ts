import type {
  AIProviderId,
} from "@/lib/domain/types";
import type {
  BaselineAggregateResult,
  BaselineCalculationInput,
  BaselineError,
  BillingVariantSelection,
} from "@/lib/cost-engine/types";
import type {
  ContextDistributionInput,
  DowngradeModelMetadataRegistry,
  EvidenceFreshnessPolicy,
  TaskCapabilityEvidenceRegistry,
  TaskQualityEvidenceRegistry,
} from "@/lib/cost-engine/c2/types";
import type {
  Phase2CandidateEvaluationResult,
  Phase2CandidateRejectionCode,
} from "@/lib/cost-engine/c2/candidate";

export interface C3CandidateSpec {
  providerId: AIProviderId;
  modelId: string;
  billingVariantSelection?: BillingVariantSelection;
}

export interface C3WorkloadCandidatePlan {
  workloadId: string;
  easyRequestSharePercent: number;
  candidates: readonly C3CandidateSpec[];
  contextDistribution?: ContextDistributionInput;
  strictContextPercentile?: number;
}

export interface C3RoutingEvaluationInput {
  baseline: BaselineCalculationInput;
  expectedBaseline: BaselineAggregateResult;
  workloadPlans: readonly C3WorkloadCandidatePlan[];
  asOfDate: string;
  freshnessPolicy: EvidenceFreshnessPolicy;
  capabilityEvidenceRegistry: TaskCapabilityEvidenceRegistry;
  qualityEvidenceRegistry: TaskQualityEvidenceRegistry;
  metadataRegistry: DowngradeModelMetadataRegistry;
}

export interface C3CandidateEvaluationEntry {
  candidateIdentity: string;
  providerId: AIProviderId;
  modelId: string;
  billingVariantSelection?: BillingVariantSelection;
  phase2Result: Phase2CandidateEvaluationResult;
  fullCandidateCostCents?: bigint;
  splitBaselineCostCents: bigint;
  candidateRoutedCostCents?: bigint;
  splitRoundingAdjustmentCents: bigint;
  candidateSplitSavingsCents?: bigint;
  candidateRawSavingsCents?: bigint;
  eligible: boolean;
  rejectionReasonCodes: readonly Phase2CandidateRejectionCode[];
}

export interface C3SelectedRoutingCandidate {
  candidateIdentity: string;
  providerId: AIProviderId;
  modelId: string;
  billingVariantSelection?: BillingVariantSelection;
  fullCandidateCostCents: bigint;
  easyCandidateCostCents: bigint;
  hardBaselineCostCents: bigint;
  routedCostCents: bigint;
  splitBaselineCostCents: bigint;
  splitRoundingAdjustmentCents: bigint;
  candidateSplitSavingsCents: bigint;
  candidateRawSavingsCents: bigint;
}

export interface C3WorkloadRoutingResult {
  workloadId: string;
  workloadName: string;
  currentProviderId: AIProviderId;
  currentModelId: string;
  easyRequestSharePercent: number;
  easyRequestVolume: bigint;
  hardRequestVolume: bigint;
  originalCostCents: bigint;
  splitBaselineCostCents: bigint;
  splitRoundingAdjustmentCents: bigint;
  easyCandidateCostCents: bigint;
  hardBaselineCostCents: bigint;
  routedCostCents: bigint;
  reportedSavingsCents: bigint;
  selectedCandidate?: C3SelectedRoutingCandidate;
  candidateEvaluations: readonly C3CandidateEvaluationEntry[];
  warnings: readonly C3Warning[];
}

export interface C3AggregateRoutingResult {
  status: "success";
  originalAggregateCostCents: bigint;
  splitBaselineAggregateCostCents: bigint;
  splitRoundingAdjustmentAggregateCents: bigint;
  routedAggregateCostCents: bigint;
  reportedAggregateSavingsCents: bigint;
  workloadResults: readonly C3WorkloadRoutingResult[];
  warnings: readonly C3Warning[];
}

export type C3GlobalErrorCode =
  | "invalid_routing_input"
  | "target_workload_not_found"
  | "duplicate_target_workload_id"
  | "baseline_calculation_error"
  | "baseline_aggregate_mismatch"
  | "baseline_line_mismatch"
  | "baseline_target_line_mismatch"
  | "missing_workload_plan"
  | "duplicate_workload_plan"
  | "unknown_workload_plan"
  | "invalid_easy_request_share"
  | "duplicate_candidate_specification"
  | "candidate_provider_model_mismatch"
  | "candidate_model_resolution_failed"
  | "routing_line_calculation_failed"
  | "routing_aggregate_mismatch";

export interface C3RoutingEvaluationError {
  status: "error";
  code: C3GlobalErrorCode;
  message: string;
  workloadId?: string;
  candidateIdentity?: string;
  baselineErrors?: readonly BaselineError[];
}

export type C3RoutingEvaluationResult =
  | C3AggregateRoutingResult
  | C3RoutingEvaluationError;

export type C3WarningCode =
  | "no_eligible_routing_candidate"
  | "routing_share_zero"
  | "routing_share_full"
  | "routing_would_increase_cost"
  | "routing_split_rounding_adjustment"
  | "routing_uses_average_token_distribution"
  | "same_price_candidate_not_selected"
  | "candidate_rejected"
  | "candidate_routing_not_selected"
  | "baseline_warning";

export interface C3Warning {
  code: C3WarningCode;
  message: string;
  workloadId?: string;
  candidateIdentity?: string;
}
