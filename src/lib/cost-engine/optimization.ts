import { z } from "zod";
import type { AIProviderId, WorkloadLine } from "@/lib/domain/types";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";
import { resolveBaselineModel } from "@/lib/cost-engine/billing-resolution";
import { addCentAmounts, formatUsdFromCents } from "@/lib/cost-engine/decimal";
import {
  BillingVariantSelectionSchema,
  type BaselineAggregateResult,
  type BaselineCalculationInput,
  type BaselineError,
  type BaselineLineResult,
  type BillingVariantSelection,
} from "@/lib/cost-engine/types";
import {
  evaluateDowngradeCandidate,
  type Phase2CandidateEvaluationResult,
  type Phase2CandidateRejection,
} from "@/lib/cost-engine/c2/candidate";
import {
  isValidIsoCalendarDate,
  validateFreshnessPolicy,
} from "@/lib/cost-engine/c2/evidence";
import type {
  ContextDistributionInput,
  DowngradeModelMetadataRegistry,
  EvidenceFreshnessPolicy,
  TaskCapabilityEvidenceRegistry,
  TaskQualityEvidenceRegistry,
} from "@/lib/cost-engine/c2/types";
import {
  canonicalC3CandidateIdentity,
  evaluateC3Routing,
} from "@/lib/cost-engine/c3/routing";
import type {
  C3AggregateRoutingResult,
  C3CandidateSpec,
  C3WorkloadCandidatePlan,
  C3WorkloadRoutingResult,
} from "@/lib/cost-engine/c3/types";
import { calculateC4PhaseB } from "@/lib/cost-engine/c4/calculation";
import { resolveC4ContextProfile } from "@/lib/cost-engine/c4/context";
import { isC4CalendarDate } from "@/lib/cost-engine/c4/dates";
import { captureTrustedC4FreshnessAge } from "@/lib/cost-engine/c4/freshness";
import {
  C4CacheForecastProfileSchema,
  C4ContextProfileSchema,
  C4JointBatchCacheCrossTabSchema,
} from "@/lib/cost-engine/c4/schemas";
import type {
  C4AlternativeCostResult,
  C4AlternativeType,
  C4CacheForecastProfile,
  C4ContextProfile,
  C4EvidenceFreshnessPolicy,
  C4JointBatchCacheCrossTab,
  C4PhaseBCalculationResult,
  C4Warning,
} from "@/lib/cost-engine/c4/types";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

/** Flat committed-capacity discount percentage for Meterline on eligible list-price spend. */
export const METERLINE_DISCOUNT_PERCENT = BigInt(20);

export type OptimizationLever =
  | "model_downgrade"
  | "model_routing"
  | "prompt_caching"
  | "batch_processing"
  | "combined_cache_batch"
  | "meterline_committed_capacity";

export interface OptimizationCandidateSpec {
  providerId: AIProviderId;
  modelId: string;
  billingVariantSelection?: BillingVariantSelection;
}

export interface OptimizationDowngradePlan {
  workloadId: string;
  candidates: readonly OptimizationCandidateSpec[];
  contextDistribution?: ContextDistributionInput;
  strictContextPercentile?: number;
}

export interface OptimizationC2Context {
  asOfDate: string;
  freshnessPolicy: EvidenceFreshnessPolicy;
  capabilityEvidenceRegistry: TaskCapabilityEvidenceRegistry;
  qualityEvidenceRegistry: TaskQualityEvidenceRegistry;
  metadataRegistry: DowngradeModelMetadataRegistry;
}

export interface OptimizationContextProfileEntry {
  workloadId: string;
  profile: C4ContextProfile;
}

export interface OptimizationC4Config {
  asOfDate: string;
  freshnessPolicy: C4EvidenceFreshnessPolicy;
  cacheForecasts?: readonly C4CacheForecastProfile[];
  jointCrossTabs?: readonly C4JointBatchCacheCrossTab[];
  contextProfiles?: readonly OptimizationContextProfileEntry[];
}

export interface MeterlineCommittedCapacityConfig {
  enabled: boolean;
  /**
   * Optional explicit subset of workload IDs eligible for Meterline committed capacity.
   * When enabled and omitted, all workloads are evaluated for eligibility against their
   * post-model-selection list-price spend (never stacked with C4 discounts).
   */
  eligibleWorkloadIds?: readonly string[];
}

export interface OptimizationPipelineInput {
  workloads: readonly WorkloadLine[];
  billingVariantSelections?: readonly BillingVariantSelection[];
  /** Shared C2 evidence context required to evaluate C2 downgrade candidates and C3 routing plans. */
  c2Context?: OptimizationC2Context;
  /** Optional per-workload full-workload downgrade candidates evaluated via C2. */
  downgradePlans?: readonly OptimizationDowngradePlan[];
  /** Optional per-workload routing plans evaluated via C3. */
  routingPlans?: readonly C3WorkloadCandidatePlan[];
  /** Optional C4 cache/batch configuration. */
  c4Config?: OptimizationC4Config;
  /** Optional Meterline committed-capacity configuration. Defaults to disabled when omitted. */
  meterline?: MeterlineCommittedCapacityConfig;
}

export type OptimizationErrorCode =
  | "invalid_optimization_input"
  | "baseline_calculation_error"
  | "duplicate_downgrade_plan"
  | "unknown_downgrade_plan"
  | "duplicate_downgrade_candidate"
  | "duplicate_routing_plan"
  | "unknown_routing_plan"
  | "invalid_routing_plan"
  | "routing_evaluation_error"
  | "invalid_c2_context"
  | "invalid_c4_config"
  | "duplicate_c4_cache_forecast"
  | "unknown_c4_cache_forecast"
  | "duplicate_c4_joint_cross_tab"
  | "unknown_c4_joint_cross_tab"
  | "duplicate_c4_context_profile"
  | "unknown_c4_context_profile"
  | "invalid_meterline_config"
  | "duplicate_meterline_workload_id"
  | "unknown_meterline_workload_id"
  | "reconciliation_failed";

export interface OptimizationError {
  code: OptimizationErrorCode;
  message: string;
  workloadId?: string;
  providerId?: AIProviderId;
  modelId?: string;
  baselineErrors?: readonly BaselineError[];
}

export type OptimizationWarningCode =
  | "baseline_warning"
  | "c2_context_missing"
  | "c2_candidate_rejected"
  | "c2_no_cheaper_candidate"
  | "c2_superseded_by_routing"
  | "c3_superseded_by_downgrade"
  | "c3_warning"
  | "c4_config_missing"
  | "c4_context_warning"
  | "c4_alternative_disabled"
  | "c4_no_positive_savings"
  | "c4_superseded_by_meterline"
  | "meterline_not_enabled"
  | "meterline_workload_ineligible"
  | "meterline_zero_discount"
  | "meterline_not_stacked_with_c4"
  | "zero_cost_workload"
  | "already_efficient_workload";

export interface OptimizationWarning {
  code: OptimizationWarningCode;
  message: string;
  workloadId?: string;
  providerId?: AIProviderId;
  modelId?: string;
  sourceCode?: string;
}

export interface OptimizationRejection {
  phase: "c2_downgrade" | "c3_routing" | "c4_cache_batch" | "meterline";
  code: string;
  message: string;
  workloadId: string;
  providerId?: AIProviderId;
  modelId?: string;
  evidenceId?: string;
}

export interface OptimizationSavingsBreakdown {
  downgradeCents: bigint;
  routingCents: bigint;
  cacheCents: bigint;
  batchCents: bigint;
  combinedCacheBatchCents: bigint;
  meterlineCents: bigint;
  downgradeUsd: string;
  routingUsd: string;
  cacheUsd: string;
  batchUsd: string;
  combinedCacheBatchUsd: string;
  meterlineUsd: string;
}

export interface WorkloadModelConfiguration {
  providerId: AIProviderId;
  modelId: string;
  modelName: string;
  billingVariantSelection?: BillingVariantSelection;
  monthlyCostCents: bigint;
  monthlyCostUsd: string;
}

export interface WorkloadRecommendedConfiguration
  extends WorkloadModelConfiguration {
  routedEasyModel?: {
    providerId: AIProviderId;
    modelId: string;
    modelName: string;
    billingVariantSelection?: BillingVariantSelection;
  };
  easyRequestSharePercent?: number;
  easyRequestVolume?: bigint;
  hardRequestVolume?: bigint;
  c4Alternative?: C4AlternativeType;
  meterlineApplied: boolean;
}

export interface WorkloadPhaseOutcomes {
  baseline: { status: "calculated"; monthlyCostCents: bigint };
  downgrade: {
    status: "applied" | "evaluated_not_selected" | "rejected" | "skipped";
    candidateCount: number;
    selectedCostCents?: bigint;
    reason?: string;
  };
  routing: {
    status: "applied" | "evaluated_not_selected" | "rejected" | "skipped";
    easyRequestSharePercent?: number;
    selectedCostCents?: bigint;
    reason?: string;
  };
  c4: {
    status: "applied" | "evaluated_not_selected" | "disabled" | "skipped";
    selectedAlternative?: C4AlternativeType;
    selectedCostCents?: bigint;
    alternatives: readonly {
      alternative: C4AlternativeType;
      status: "calculated" | "disabled";
      costCents?: bigint;
      reason?: string;
    }[];
    reason?: string;
  };
  meterline: {
    status: "applied" | "not_selected" | "ineligible" | "skipped";
    eligibleListPriceCents: bigint;
    discountCents: bigint;
    discountedCostCents?: bigint;
    reason?: string;
  };
}

export interface WorkloadOptimizationResult {
  workloadId: string;
  workloadName: string;
  monthlyInputTokens: bigint;
  monthlyOutputTokens: bigint;
  current: WorkloadModelConfiguration;
  recommended: WorkloadRecommendedConfiguration;
  postModelSelectionCostCents: bigint;
  postModelSelectionCostUsd: string;
  savingsCents: bigint;
  savingsUsd: string;
  savingsByLever: OptimizationSavingsBreakdown;
  leversApplied: readonly OptimizationLever[];
  rationale: string;
  phaseOutcomes: WorkloadPhaseOutcomes;
  rejections: readonly OptimizationRejection[];
  warnings: readonly OptimizationWarning[];
}

export interface OptimizationAggregateResult {
  baselineMonthlyCostCents: bigint;
  baselineMonthlyCostUsd: string;
  postModelSelectionCostCents: bigint;
  postModelSelectionCostUsd: string;
  finalMonthlyCostCents: bigint;
  finalMonthlyCostUsd: string;
  totalSavingsCents: bigint;
  totalSavingsUsd: string;
  monthlyInputTokens: bigint;
  monthlyOutputTokens: bigint;
  savingsByLever: OptimizationSavingsBreakdown;
  appliedLevers: readonly OptimizationLever[];
  workloadResults: readonly WorkloadOptimizationResult[];
  warnings: readonly OptimizationWarning[];
}

export type OptimizationPipelineResult =
  | { status: "success"; data: OptimizationAggregateResult }
  | { status: "error"; errors: readonly OptimizationError[] };

const MeterlineConfigSchema = z
  .object({
    enabled: z.boolean(),
    eligibleWorkloadIds: z.array(z.string().trim().min(1)).optional(),
  })
  .strict();

const CandidateSpecSchema = z
  .object({
    providerId: BillingVariantSelectionSchema.shape.providerId,
    modelId: z.string().trim().min(1),
    billingVariantSelection: BillingVariantSelectionSchema.optional(),
  })
  .strict();

function makeError(
  code: OptimizationErrorCode,
  message: string,
  extra?: Omit<OptimizationError, "code" | "message">,
): OptimizationError {
  return { code, message, ...extra };
}

function makeWarning(
  code: OptimizationWarningCode,
  message: string,
  extra?: Omit<OptimizationWarning, "code" | "message">,
): OptimizationWarning {
  return { code, message, ...extra };
}

function buildSavingsBreakdown(parts: {
  downgradeCents?: bigint;
  routingCents?: bigint;
  cacheCents?: bigint;
  batchCents?: bigint;
  combinedCacheBatchCents?: bigint;
  meterlineCents?: bigint;
}): OptimizationSavingsBreakdown {
  const downgradeCents = parts.downgradeCents ?? ZERO;
  const routingCents = parts.routingCents ?? ZERO;
  const cacheCents = parts.cacheCents ?? ZERO;
  const batchCents = parts.batchCents ?? ZERO;
  const combinedCacheBatchCents = parts.combinedCacheBatchCents ?? ZERO;
  const meterlineCents = parts.meterlineCents ?? ZERO;

  return {
    downgradeCents,
    routingCents,
    cacheCents,
    batchCents,
    combinedCacheBatchCents,
    meterlineCents,
    downgradeUsd: formatUsdFromCents(downgradeCents),
    routingUsd: formatUsdFromCents(routingCents),
    cacheUsd: formatUsdFromCents(cacheCents),
    batchUsd: formatUsdFromCents(batchCents),
    combinedCacheBatchUsd: formatUsdFromCents(combinedCacheBatchCents),
    meterlineUsd: formatUsdFromCents(meterlineCents),
  };
}

function sumSavingsBreakdown(breakdowns: readonly OptimizationSavingsBreakdown[]): OptimizationSavingsBreakdown {
  return buildSavingsBreakdown({
    downgradeCents: addCentAmounts(breakdowns.map((item) => item.downgradeCents)),
    routingCents: addCentAmounts(breakdowns.map((item) => item.routingCents)),
    cacheCents: addCentAmounts(breakdowns.map((item) => item.cacheCents)),
    batchCents: addCentAmounts(breakdowns.map((item) => item.batchCents)),
    combinedCacheBatchCents: addCentAmounts(breakdowns.map((item) => item.combinedCacheBatchCents)),
    meterlineCents: addCentAmounts(breakdowns.map((item) => item.meterlineCents)),
  });
}

function totalFromBreakdown(breakdown: OptimizationSavingsBreakdown): bigint {
  return (
    breakdown.downgradeCents +
    breakdown.routingCents +
    breakdown.cacheCents +
    breakdown.batchCents +
    breakdown.combinedCacheBatchCents +
    breakdown.meterlineCents
  );
}

/**
 * Computes the flat 20% Meterline committed-capacity discount using integer cents
 * with floor rounding so savings are never overstated above 20%.
 */
export function calculateMeterlineDiscountCents(eligibleListPriceCents: bigint): {
  discountCents: bigint;
  discountedCostCents: bigint;
} {
  if (eligibleListPriceCents <= ZERO) {
    return {
      discountCents: ZERO,
      discountedCostCents: eligibleListPriceCents < ZERO ? ZERO : eligibleListPriceCents,
    };
  }
  const discountCents = (eligibleListPriceCents * METERLINE_DISCOUNT_PERCENT) / HUNDRED;
  return {
    discountCents,
    discountedCostCents: eligibleListPriceCents - discountCents,
  };
}

function canonicalCandidateKey(candidate: OptimizationCandidateSpec): string {
  return canonicalC3CandidateIdentity(candidate as C3CandidateSpec);
}

function compareCandidateOrder(
  left: OptimizationCandidateSpec,
  right: OptimizationCandidateSpec,
): number {
  if (left.providerId !== right.providerId) {
    return left.providerId < right.providerId ? -1 : 1;
  }
  if (left.modelId !== right.modelId) {
    return left.modelId < right.modelId ? -1 : 1;
  }
  const leftId = canonicalCandidateKey(left);
  const rightId = canonicalCandidateKey(right);
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

function modelDisplayName(providerId: AIProviderId, modelId: string): string {
  const resolution = resolveBaselineModel(providerId, modelId, "lookup");
  return "code" in resolution ? modelId : resolution.model.name;
}

function originalSelectionForWorkload(
  billingVariantSelections: readonly BillingVariantSelection[] | undefined,
  workload: WorkloadLine,
): BillingVariantSelection | undefined {
  return billingVariantSelections?.find(
    (selection) =>
      selection.providerId === workload.providerId &&
      selection.modelId === workload.modelId,
  );
}

function formatC2RejectionDetail(reason: Phase2CandidateRejection): string {
  return reason.detail ? `${reason.code}: ${reason.detail}` : reason.code;
}

function c4AlternativeToLever(alternative: C4AlternativeType): OptimizationLever {
  switch (alternative) {
    case "batch_only":
      return "batch_processing";
    case "cache_only":
      return "prompt_caching";
    case "batch_cache":
      return "combined_cache_batch";
  }
}

function c4AlternativeOrder(alternative: C4AlternativeType): number {
  switch (alternative) {
    case "batch_cache":
      return 0;
    case "batch_only":
      return 1;
    case "cache_only":
      return 2;
  }
}

function summarizeC4DisabledReason(alt: C4AlternativeCostResult): string {
  const warningMessages = alt.warnings.map((w: C4Warning) => `${w.code}: ${w.message}`);
  if (warningMessages.length > 0) {
    return [...new Set(warningMessages)].join("; ");
  }
  const segmentReasons = alt.workloadResults.flatMap((wr) =>
    wr.segments.flatMap((seg) => (seg.status === "disabled" ? [seg.reason] : [])),
  );
  if (segmentReasons.length > 0) {
    return [...new Set(segmentReasons)].join("; ");
  }
  return `C4 ${alt.alternative} alternative is disabled due to missing or invalid evidence.`;
}

function validateC2Context(context: OptimizationC2Context): OptimizationError | undefined {
  if (
    typeof context !== "object" ||
    context === null ||
    typeof context.asOfDate !== "string" ||
    !isValidIsoCalendarDate(context.asOfDate)
  ) {
    return makeError(
      "invalid_c2_context",
      "c2Context.asOfDate must be a valid ISO calendar date (YYYY-MM-DD).",
    );
  }
  if (
    typeof context.freshnessPolicy !== "object" ||
    context.freshnessPolicy === null ||
    validateFreshnessPolicy(context.freshnessPolicy) !== undefined
  ) {
    return makeError(
      "invalid_c2_context",
      "c2Context.freshnessPolicy must contain nonnegative safe integer max-age values.",
    );
  }
  if (
    !context.capabilityEvidenceRegistry ||
    typeof context.capabilityEvidenceRegistry.getCapabilityEvidence !== "function" ||
    !context.qualityEvidenceRegistry ||
    typeof context.qualityEvidenceRegistry.getQualityEvidence !== "function" ||
    !context.metadataRegistry ||
    typeof context.metadataRegistry.getMetadata !== "function"
  ) {
    return makeError(
      "invalid_c2_context",
      "c2Context must provide capabilityEvidenceRegistry, qualityEvidenceRegistry, and metadataRegistry.",
    );
  }
  return undefined;
}

function validateC4Config(
  config: OptimizationC4Config,
  workloadIds: ReadonlySet<string>,
): OptimizationError | undefined {
  if (
    typeof config !== "object" ||
    config === null ||
    typeof config.asOfDate !== "string" ||
    !isC4CalendarDate(config.asOfDate)
  ) {
    return makeError(
      "invalid_c4_config",
      "c4Config.asOfDate must be a valid ISO calendar date (YYYY-MM-DD).",
    );
  }
  if (
    typeof config.freshnessPolicy !== "object" ||
    config.freshnessPolicy === null ||
    captureTrustedC4FreshnessAge(config.freshnessPolicy) === undefined
  ) {
    return makeError(
      "invalid_c4_config",
      "c4Config.freshnessPolicy.verificationMaxAgeDays must be a safe integer from 0 through 30.",
    );
  }

  if (config.cacheForecasts !== undefined) {
    if (!Array.isArray(config.cacheForecasts)) {
      return makeError("invalid_c4_config", "c4Config.cacheForecasts must be an array.");
    }
    const seen = new Set<string>();
    for (const forecast of config.cacheForecasts) {
      const parsed = C4CacheForecastProfileSchema.safeParse(forecast);
      if (!parsed.success) {
        return makeError(
          "invalid_c4_config",
          `Invalid C4 cache forecast: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        );
      }
      if (seen.has(parsed.data.workloadId)) {
        return makeError(
          "duplicate_c4_cache_forecast",
          `Duplicate C4 cache forecast for workload ${parsed.data.workloadId}.`,
          { workloadId: parsed.data.workloadId },
        );
      }
      seen.add(parsed.data.workloadId);
      if (!workloadIds.has(parsed.data.workloadId)) {
        return makeError(
          "unknown_c4_cache_forecast",
          `C4 cache forecast references unknown workload ${parsed.data.workloadId}.`,
          { workloadId: parsed.data.workloadId },
        );
      }
    }
  }

  if (config.jointCrossTabs !== undefined) {
    if (!Array.isArray(config.jointCrossTabs)) {
      return makeError("invalid_c4_config", "c4Config.jointCrossTabs must be an array.");
    }
    const seen = new Set<string>();
    for (const crossTab of config.jointCrossTabs) {
      const parsed = C4JointBatchCacheCrossTabSchema.safeParse(crossTab);
      if (!parsed.success) {
        return makeError(
          "invalid_c4_config",
          `Invalid C4 joint cross-tab: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
        );
      }
      const key = `${parsed.data.workloadId}\u0000${parsed.data.segmentId}`;
      if (seen.has(key)) {
        return makeError(
          "duplicate_c4_joint_cross_tab",
          `Duplicate C4 joint cross-tab for workload ${parsed.data.workloadId}, segment ${parsed.data.segmentId}.`,
          { workloadId: parsed.data.workloadId },
        );
      }
      seen.add(key);
      if (!workloadIds.has(parsed.data.workloadId)) {
        return makeError(
          "unknown_c4_joint_cross_tab",
          `C4 joint cross-tab references unknown workload ${parsed.data.workloadId}.`,
          { workloadId: parsed.data.workloadId },
        );
      }
    }
  }

  if (config.contextProfiles !== undefined) {
    if (!Array.isArray(config.contextProfiles)) {
      return makeError("invalid_c4_config", "c4Config.contextProfiles must be an array.");
    }
    const seen = new Set<string>();
    for (const entry of config.contextProfiles) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof entry.workloadId !== "string" ||
        !entry.workloadId.trim()
      ) {
        return makeError("invalid_c4_config", "Invalid C4 context profile entry.");
      }
      const parsed = C4ContextProfileSchema.safeParse(entry.profile);
      if (!parsed.success) {
        return makeError(
          "invalid_c4_config",
          `Invalid C4 context profile for workload ${entry.workloadId}: ${parsed.error.issues.map((i) => i.message).join("; ")}`,
          { workloadId: entry.workloadId },
        );
      }
      if (seen.has(entry.workloadId)) {
        return makeError(
          "duplicate_c4_context_profile",
          `Duplicate C4 context profile for workload ${entry.workloadId}.`,
          { workloadId: entry.workloadId },
        );
      }
      seen.add(entry.workloadId);
      if (!workloadIds.has(entry.workloadId)) {
        return makeError(
          "unknown_c4_context_profile",
          `C4 context profile references unknown workload ${entry.workloadId}.`,
          { workloadId: entry.workloadId },
        );
      }
    }
  }

  return undefined;
}

interface AcceptedDowngradeCandidate {
  spec: OptimizationCandidateSpec;
  candidateMonthlyCostCents: bigint;
  monthlySavingsCents: bigint;
  result: Extract<Phase2CandidateEvaluationResult, { status: "accepted" }>;
}

function buildSingleWorkloadBaselineAggregate(
  line: BaselineLineResult,
): BaselineAggregateResult {
  return {
    monthlyInputTokens: line.monthlyInputTokens,
    monthlyOutputTokens: line.monthlyOutputTokens,
    inputCostCents: line.inputCostCents,
    outputCostCents: line.outputCostCents,
    monthlyCostCents: line.monthlyCostCents,
    inputCostUsd: line.inputCostUsd,
    outputCostUsd: line.outputCostUsd,
    monthlyCostUsd: line.monthlyCostUsd,
    lineResults: [line],
    warnings: line.warnings,
  };
}

function buildSingleWorkloadC3ForC4(
  workload: WorkloadLine,
  baselineLine: BaselineLineResult,
  selectedDowngrade: AcceptedDowngradeCandidate | undefined,
  c3Line: C3WorkloadRoutingResult | undefined,
): C3AggregateRoutingResult {
  let line: C3WorkloadRoutingResult;
  if (selectedDowngrade) {
    const candidateIdentity = canonicalCandidateKey(selectedDowngrade.spec);
    const volume = BigInt(workload.monthlyRequestVolume);
    const candidateCost = selectedDowngrade.candidateMonthlyCostCents;
    const originalCost = baselineLine.monthlyCostCents;
    line = {
      workloadId: workload.id,
      workloadName: baselineLine.workloadName,
      currentProviderId: baselineLine.providerId,
      currentModelId: baselineLine.modelId,
      easyRequestSharePercent: 100,
      easyRequestVolume: volume,
      hardRequestVolume: ZERO,
      originalCostCents: originalCost,
      splitBaselineCostCents: originalCost,
      splitRoundingAdjustmentCents: ZERO,
      easyCandidateCostCents: candidateCost,
      hardBaselineCostCents: ZERO,
      routedCostCents: candidateCost,
      reportedSavingsCents: originalCost - candidateCost,
      selectedCandidate: {
        candidateIdentity,
        providerId: selectedDowngrade.spec.providerId,
        modelId: selectedDowngrade.spec.modelId,
        ...(selectedDowngrade.spec.billingVariantSelection
          ? { billingVariantSelection: selectedDowngrade.spec.billingVariantSelection }
          : {}),
        fullCandidateCostCents: candidateCost,
        easyCandidateCostCents: candidateCost,
        hardBaselineCostCents: ZERO,
        routedCostCents: candidateCost,
        splitBaselineCostCents: originalCost,
        splitRoundingAdjustmentCents: ZERO,
        candidateSplitSavingsCents: originalCost - candidateCost,
        candidateRawSavingsCents: originalCost - candidateCost,
      },
      candidateEvaluations: [],
      warnings: [],
    };
  } else if (c3Line) {
    line = c3Line;
  } else {
    const cost = baselineLine.monthlyCostCents;
    line = {
      workloadId: workload.id,
      workloadName: baselineLine.workloadName,
      currentProviderId: baselineLine.providerId,
      currentModelId: baselineLine.modelId,
      easyRequestSharePercent: 0,
      easyRequestVolume: ZERO,
      hardRequestVolume: BigInt(workload.monthlyRequestVolume),
      originalCostCents: cost,
      splitBaselineCostCents: cost,
      splitRoundingAdjustmentCents: ZERO,
      easyCandidateCostCents: ZERO,
      hardBaselineCostCents: cost,
      routedCostCents: cost,
      reportedSavingsCents: ZERO,
      candidateEvaluations: [],
      warnings: [],
    };
  }

  return {
    status: "success",
    originalAggregateCostCents: line.originalCostCents,
    splitBaselineAggregateCostCents: line.splitBaselineCostCents,
    splitRoundingAdjustmentAggregateCents: line.splitRoundingAdjustmentCents,
    routedAggregateCostCents: line.routedCostCents,
    reportedAggregateSavingsCents: line.reportedSavingsCents,
    workloadResults: [line],
    warnings: line.warnings,
  };
}

function buildRationale(parts: {
  baselineCostCents: bigint;
  finalCostCents: bigint;
  leversApplied: readonly OptimizationLever[];
  recommended: WorkloadRecommendedConfiguration;
  current: WorkloadModelConfiguration;
  savingsCents: bigint;
  meterlineApplied: boolean;
  rejectionCount: number;
}): string {
  if (parts.baselineCostCents === ZERO) {
    return `Workload ${parts.current.providerId}:${parts.current.modelId} has a $0.00 monthly baseline cost; no additional savings can be applied.`;
  }
  if (parts.leversApplied.length === 0) {
    const suffix =
      parts.rejectionCount > 0
        ? ` ${parts.rejectionCount} candidate or optimization check(s) were rejected or unavailable.`
        : " No eligible optimization produced lower verified cost.";
    return `Retained baseline ${parts.current.providerId}:${parts.current.modelId} at ${parts.current.monthlyCostUsd}/month.${suffix}`;
  }

  const descriptions: string[] = [];
  if (parts.leversApplied.includes("model_downgrade")) {
    descriptions.push(
      `full downgrade from ${parts.current.providerId}:${parts.current.modelId} to ${parts.recommended.providerId}:${parts.recommended.modelId}`,
    );
  }
  if (parts.leversApplied.includes("model_routing") && parts.recommended.routedEasyModel) {
    descriptions.push(
      `${parts.recommended.easyRequestSharePercent}% routing to ${parts.recommended.routedEasyModel.providerId}:${parts.recommended.routedEasyModel.modelId} with remaining traffic on ${parts.current.providerId}:${parts.current.modelId}`,
    );
  }
  if (parts.leversApplied.includes("batch_processing")) {
    descriptions.push("C4 batch processing pricing");
  }
  if (parts.leversApplied.includes("prompt_caching")) {
    descriptions.push("C4 prompt caching pricing");
  }
  if (parts.leversApplied.includes("combined_cache_batch")) {
    descriptions.push("C4 verified combined cache+batch pricing");
  }
  if (parts.meterlineApplied) {
    descriptions.push("Meterline committed-capacity flat 20% discount on list-price spend");
  }

  return `Reduced monthly cost from ${formatUsdFromCents(parts.baselineCostCents)} to ${formatUsdFromCents(parts.finalCostCents)} (saving ${formatUsdFromCents(parts.savingsCents)}) using ${descriptions.join(" and ")}.`;
}

/**
 * Orchestrates Spendcy's deterministic cost-optimization pipeline:
 * 1. Validates inputs and computes C1 baseline monthly cost.
 * 2. Evaluates C2 full-workload downgrade candidates (when c2Context and downgradePlans are supplied).
 * 3. Evaluates C3 intelligent routing plans (when c2Context and routingPlans are supplied).
 * 4. Selects at most one model-selection lever per workload (downgrade OR routing, never stacked).
 * 5. Evaluates C4 cache/batch alternatives per workload via calculateC4PhaseB (when c4Config is supplied).
 * 6. Evaluates Meterline committed-capacity flat 20% discount on eligible list-price spend (never stacked with C4).
 * 7. Reconciles exact integer-cent per-workload and aggregate totals.
 */
export function optimizeWorkloads(
  input: OptimizationPipelineInput,
): OptimizationPipelineResult {
  let workloads: readonly WorkloadLine[];
  let billingVariantSelections: readonly BillingVariantSelection[] | undefined;
  let c2Context: OptimizationC2Context | undefined;
  let downgradePlans: readonly OptimizationDowngradePlan[] | undefined;
  let routingPlans: readonly C3WorkloadCandidatePlan[] | undefined;
  let c4Config: OptimizationC4Config | undefined;
  let meterline: MeterlineCommittedCapacityConfig | undefined;

  try {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      return {
        status: "error",
        errors: [
          makeError(
            "invalid_optimization_input",
            "Optimization pipeline input must be a non-null object.",
          ),
        ],
      };
    }
    workloads = input.workloads;
    billingVariantSelections = input.billingVariantSelections;
    c2Context = input.c2Context;
    downgradePlans = input.downgradePlans;
    routingPlans = input.routingPlans;
    c4Config = input.c4Config;
    meterline = input.meterline;
  } catch {
    return {
      status: "error",
      errors: [
        makeError(
          "invalid_optimization_input",
          "Optimization pipeline input could not be safely inspected.",
        ),
      ],
    };
  }

  // Step 1: Validate workloads, selections, and calculate C1 baseline.
  const baselineInput: BaselineCalculationInput = {
    workloads,
    ...(billingVariantSelections !== undefined ? { billingVariantSelections } : {}),
  };
  let baselineResult: ReturnType<typeof calculateBaselineCost>;
  try {
    baselineResult = calculateBaselineCost(baselineInput);
  } catch {
    return {
      status: "error",
      errors: [
        makeError(
          "invalid_optimization_input",
          "Workload collection or billing-variant selections could not be safely validated.",
        ),
      ],
    };
  }
  if (baselineResult.status === "error") {
    return {
      status: "error",
      errors: [
        makeError(
          "baseline_calculation_error",
          "C1 baseline calculation failed; optimization cannot proceed.",
          { baselineErrors: baselineResult.errors },
        ),
      ],
    };
  }
  const baseline = baselineResult.data;
  const workloadById = new Map(workloads.map((w) => [w.id, w]));
  const workloadIds = new Set(workloadById.keys());

  const validationErrors: OptimizationError[] = [];

  // Validate C2 context when provided.
  if (c2Context !== undefined) {
    const c2Error = validateC2Context(c2Context);
    if (c2Error) validationErrors.push(c2Error);
  }

  // Validate downgrade plans.
  const downgradePlanByWorkload = new Map<string, OptimizationDowngradePlan>();
  if (downgradePlans !== undefined) {
    if (!Array.isArray(downgradePlans)) {
      validationErrors.push(
        makeError("invalid_optimization_input", "downgradePlans must be an array."),
      );
    } else {
      for (const plan of downgradePlans) {
        if (!plan || typeof plan.workloadId !== "string" || !plan.workloadId.trim() || !Array.isArray(plan.candidates)) {
          validationErrors.push(
            makeError("invalid_optimization_input", "Each downgrade plan requires workloadId and candidates array."),
          );
          continue;
        }
        if (downgradePlanByWorkload.has(plan.workloadId)) {
          validationErrors.push(
            makeError(
              "duplicate_downgrade_plan",
              `Duplicate downgrade plan for workload ${plan.workloadId}.`,
              { workloadId: plan.workloadId },
            ),
          );
          continue;
        }
        if (!workloadIds.has(plan.workloadId)) {
          validationErrors.push(
            makeError(
              "unknown_downgrade_plan",
              `Downgrade plan references unknown workload ${plan.workloadId}.`,
              { workloadId: plan.workloadId },
            ),
          );
          continue;
        }
        const seenCandidates = new Set<string>();
        let candidateInvalid = false;
        for (const candidate of plan.candidates) {
          const parsedCandidate = CandidateSpecSchema.safeParse(candidate);
          if (!parsedCandidate.success) {
            validationErrors.push(
              makeError(
                "invalid_optimization_input",
                `Invalid downgrade candidate for workload ${plan.workloadId}.`,
                { workloadId: plan.workloadId },
              ),
            );
            candidateInvalid = true;
            break;
          }
          if (
            parsedCandidate.data.billingVariantSelection &&
            (parsedCandidate.data.billingVariantSelection.providerId !== parsedCandidate.data.providerId ||
              parsedCandidate.data.billingVariantSelection.modelId !== parsedCandidate.data.modelId)
          ) {
            validationErrors.push(
              makeError(
                "invalid_optimization_input",
                `Downgrade candidate billing variant identity mismatch for workload ${plan.workloadId}.`,
                {
                  workloadId: plan.workloadId,
                  providerId: parsedCandidate.data.providerId,
                  modelId: parsedCandidate.data.modelId,
                },
              ),
            );
            candidateInvalid = true;
            break;
          }
          const key = canonicalCandidateKey(parsedCandidate.data);
          if (seenCandidates.has(key)) {
            validationErrors.push(
              makeError(
                "duplicate_downgrade_candidate",
                `Duplicate downgrade candidate ${parsedCandidate.data.providerId}:${parsedCandidate.data.modelId} for workload ${plan.workloadId}.`,
                {
                  workloadId: plan.workloadId,
                  providerId: parsedCandidate.data.providerId,
                  modelId: parsedCandidate.data.modelId,
                },
              ),
            );
            candidateInvalid = true;
            break;
          }
          seenCandidates.add(key);
        }
        if (!candidateInvalid) {
          downgradePlanByWorkload.set(plan.workloadId, plan);
        }
      }
    }
  }

  // Validate routing plans.
  const routingPlanByWorkload = new Map<string, C3WorkloadCandidatePlan>();
  if (routingPlans !== undefined) {
    if (!Array.isArray(routingPlans)) {
      validationErrors.push(
        makeError("invalid_routing_plan", "routingPlans must be an array."),
      );
    } else {
      for (const plan of routingPlans) {
        if (!plan || typeof plan.workloadId !== "string" || !plan.workloadId.trim() || !Array.isArray(plan.candidates)) {
          validationErrors.push(
            makeError("invalid_routing_plan", "Each routing plan requires workloadId and candidates array."),
          );
          continue;
        }
        if (routingPlanByWorkload.has(plan.workloadId)) {
          validationErrors.push(
            makeError(
              "duplicate_routing_plan",
              `Duplicate routing plan for workload ${plan.workloadId}.`,
              { workloadId: plan.workloadId },
            ),
          );
          continue;
        }
        if (!workloadIds.has(plan.workloadId)) {
          validationErrors.push(
            makeError(
              "unknown_routing_plan",
              `Routing plan references unknown workload ${plan.workloadId}.`,
              { workloadId: plan.workloadId },
            ),
          );
          continue;
        }
        if (
          !Number.isSafeInteger(plan.easyRequestSharePercent) ||
          plan.easyRequestSharePercent < 0 ||
          plan.easyRequestSharePercent > 100
        ) {
          validationErrors.push(
            makeError(
              "invalid_routing_plan",
              `Routing plan easyRequestSharePercent for workload ${plan.workloadId} must be a safe integer from 0 through 100.`,
              { workloadId: plan.workloadId },
            ),
          );
          continue;
        }
        routingPlanByWorkload.set(plan.workloadId, plan);
      }
    }
  }

  // Validate C4 config.
  if (c4Config !== undefined) {
    const c4Error = validateC4Config(c4Config, workloadIds);
    if (c4Error) validationErrors.push(c4Error);
  }

  // Validate Meterline config.
  let meterlineEligibleSet: Set<string> | undefined;
  if (meterline !== undefined) {
    const parsedMeterline = MeterlineConfigSchema.safeParse(meterline);
    if (!parsedMeterline.success) {
      validationErrors.push(
        makeError(
          "invalid_meterline_config",
          `Invalid Meterline configuration: ${parsedMeterline.error.issues.map((i) => i.message).join("; ")}`,
        ),
      );
    } else if (parsedMeterline.data.eligibleWorkloadIds !== undefined) {
      meterlineEligibleSet = new Set<string>();
      for (const id of parsedMeterline.data.eligibleWorkloadIds) {
        if (meterlineEligibleSet.has(id)) {
          validationErrors.push(
            makeError(
              "duplicate_meterline_workload_id",
              `Duplicate workload ID ${id} in meterline.eligibleWorkloadIds.`,
              { workloadId: id },
            ),
          );
        } else if (!workloadIds.has(id)) {
          validationErrors.push(
            makeError(
              "unknown_meterline_workload_id",
              `Unknown workload ID ${id} in meterline.eligibleWorkloadIds.`,
              { workloadId: id },
            ),
          );
        } else {
          meterlineEligibleSet.add(id);
        }
      }
    }
  }

  if (validationErrors.length > 0) {
    return { status: "error", errors: validationErrors };
  }

  // Step 3 (batch across all workloads): Run C3 routing once when routingPlans & c2Context exist.
  const c3ResultByWorkload = new Map<string, C3WorkloadRoutingResult>();
  if (routingPlans !== undefined && routingPlans.length > 0 && c2Context !== undefined) {
    const completePlans: C3WorkloadCandidatePlan[] = workloads.map((workload) => {
      return (
        routingPlanByWorkload.get(workload.id) ?? {
          workloadId: workload.id,
          easyRequestSharePercent: 0,
          candidates: [],
        }
      );
    });
    const c3Outcome = evaluateC3Routing({
      baseline: baselineInput,
      expectedBaseline: baseline,
      workloadPlans: completePlans,
      asOfDate: c2Context.asOfDate,
      freshnessPolicy: c2Context.freshnessPolicy,
      capabilityEvidenceRegistry: c2Context.capabilityEvidenceRegistry,
      qualityEvidenceRegistry: c2Context.qualityEvidenceRegistry,
      metadataRegistry: c2Context.metadataRegistry,
    });
    if (c3Outcome.status === "error") {
      return {
        status: "error",
        errors: [
          makeError("routing_evaluation_error", `C3 routing evaluation failed: ${c3Outcome.code} — ${c3Outcome.message}`, {
            workloadId: c3Outcome.workloadId,
            baselineErrors: c3Outcome.baselineErrors,
          }),
        ],
      };
    }
    for (const line of c3Outcome.workloadResults) {
      c3ResultByWorkload.set(line.workloadId, line);
    }
  }

  // Process each workload deterministically in baseline order.
  const workloadResults: WorkloadOptimizationResult[] = [];
  const aggregateWarnings: OptimizationWarning[] = [];

  for (const baselineLine of baseline.lineResults) {
    const workload = workloadById.get(baselineLine.workloadId)!;
    const originalSelection = originalSelectionForWorkload(billingVariantSelections, workload);
    const warnings: OptimizationWarning[] = [];
    const rejections: OptimizationRejection[] = [];

    for (const bw of baselineLine.warnings) {
      warnings.push(
        makeWarning("baseline_warning", bw.message, {
          workloadId: baselineLine.workloadId,
          providerId: bw.providerId,
          modelId: bw.modelId,
          sourceCode: bw.code,
        }),
      );
    }

    if (baselineLine.monthlyCostCents === ZERO) {
      warnings.push(
        makeWarning(
          "zero_cost_workload",
          `Workload ${workload.id} has a zero baseline monthly cost; no savings can be produced.`,
          { workloadId: workload.id, providerId: workload.providerId, modelId: workload.modelId },
        ),
      );
    }

    const currentConfig: WorkloadModelConfiguration = {
      providerId: baselineLine.providerId,
      modelId: baselineLine.modelId,
      modelName: baselineLine.modelName,
      ...(originalSelection ? { billingVariantSelection: originalSelection } : {}),
      monthlyCostCents: baselineLine.monthlyCostCents,
      monthlyCostUsd: baselineLine.monthlyCostUsd,
    };

    // --- Stage 2: C2 full-workload downgrade evaluation ---
    const downgradePlan = downgradePlanByWorkload.get(workload.id);
    const acceptedDowngrades: AcceptedDowngradeCandidate[] = [];
    let downgradeStatus: WorkloadPhaseOutcomes["downgrade"] = {
      status: "skipped",
      candidateCount: 0,
    };

    if (downgradePlan) {
      if (downgradePlan.candidates.length === 0) {
        downgradeStatus = {
          status: "skipped",
          candidateCount: 0,
          reason: "Downgrade plan supplied no candidate models.",
        };
      } else if (!c2Context) {
        const message =
          "Downgrade candidates cannot be evaluated without c2Context (asOfDate, freshnessPolicy, capability/quality/metadata registries).";
        warnings.push(
          makeWarning("c2_context_missing", message, { workloadId: workload.id }),
        );
        rejections.push({
          phase: "c2_downgrade",
          code: "c2_context_missing",
          message,
          workloadId: workload.id,
        });
        downgradeStatus = {
          status: "rejected",
          candidateCount: downgradePlan.candidates.length,
          reason: message,
        };
      } else {
        const sortedCandidates = [...downgradePlan.candidates].sort(compareCandidateOrder);
        for (const spec of sortedCandidates) {
          const evalResult = evaluateDowngradeCandidate({
            baseline: baselineInput,
            expectedBaseline: baseline,
            targetWorkloadId: workload.id,
            candidateProviderId: spec.providerId,
            candidateModelId: spec.modelId,
            candidateBillingVariantSelection: spec.billingVariantSelection,
            contextDistribution: downgradePlan.contextDistribution,
            strictContextPercentile: downgradePlan.strictContextPercentile,
            asOfDate: c2Context.asOfDate,
            freshnessPolicy: c2Context.freshnessPolicy,
            capabilityEvidenceRegistry: c2Context.capabilityEvidenceRegistry,
            qualityEvidenceRegistry: c2Context.qualityEvidenceRegistry,
            metadataRegistry: c2Context.metadataRegistry,
          });
          if (evalResult.status === "error") {
            return {
              status: "error",
              errors: [
                makeError(
                  "invalid_optimization_input",
                  `C2 evaluation error for workload ${workload.id}: ${evalResult.code} — ${evalResult.message}`,
                  {
                    workloadId: workload.id,
                    providerId: spec.providerId,
                    modelId: spec.modelId,
                    baselineErrors: evalResult.baselineErrors,
                  },
                ),
              ],
            };
          }
          if (evalResult.status === "accepted") {
            acceptedDowngrades.push({
              spec,
              candidateMonthlyCostCents: evalResult.candidateMonthlyCostCents,
              monthlySavingsCents: evalResult.monthlySavingsCents,
              result: evalResult,
            });
          } else {
            for (const reason of evalResult.reasons) {
              const detail = formatC2RejectionDetail(reason);
              rejections.push({
                phase: "c2_downgrade",
                code: reason.code,
                message: detail,
                workloadId: workload.id,
                providerId: spec.providerId,
                modelId: spec.modelId,
                ...(reason.evidenceId ? { evidenceId: reason.evidenceId } : {}),
              });
              warnings.push(
                makeWarning(
                  "c2_candidate_rejected",
                  `Downgrade candidate ${spec.providerId}:${spec.modelId} rejected: ${detail}.`,
                  {
                    workloadId: workload.id,
                    providerId: spec.providerId,
                    modelId: spec.modelId,
                    sourceCode: reason.code,
                  },
                ),
              );
            }
          }
        }

        acceptedDowngrades.sort((left, right) => {
          if (left.candidateMonthlyCostCents !== right.candidateMonthlyCostCents) {
            return left.candidateMonthlyCostCents < right.candidateMonthlyCostCents ? -1 : 1;
          }
          return compareCandidateOrder(left.spec, right.spec);
        });

        if (acceptedDowngrades.length === 0) {
          downgradeStatus = {
            status: "rejected",
            candidateCount: sortedCandidates.length,
            reason: "All downgrade candidates failed C2 verification, context, or savings checks.",
          };
          warnings.push(
            makeWarning(
              "c2_no_cheaper_candidate",
              `No downgrade candidate passed C2 checks with positive savings for workload ${workload.id}.`,
              { workloadId: workload.id },
            ),
          );
        } else {
          downgradeStatus = {
            status: "evaluated_not_selected",
            candidateCount: sortedCandidates.length,
            selectedCostCents: acceptedDowngrades[0].candidateMonthlyCostCents,
          };
        }
      }
    }

    const bestDowngrade = acceptedDowngrades[0];

    // --- Stage 3: C3 routing outcome ---
    const explicitRoutingPlan = routingPlanByWorkload.get(workload.id);
    const c3Line = c3ResultByWorkload.get(workload.id);
    let routingStatus: WorkloadPhaseOutcomes["routing"] = {
      status: "skipped",
    };

    if (explicitRoutingPlan) {
      if (!c2Context) {
        const message =
          "Routing plan cannot be evaluated without c2Context (asOfDate, freshnessPolicy, capability/quality/metadata registries).";
        warnings.push(makeWarning("c2_context_missing", message, { workloadId: workload.id }));
        rejections.push({
          phase: "c3_routing",
          code: "c2_context_missing",
          message,
          workloadId: workload.id,
        });
        routingStatus = {
          status: "rejected",
          easyRequestSharePercent: explicitRoutingPlan.easyRequestSharePercent,
          reason: message,
        };
      } else if (c3Line) {
        for (const c3Warn of c3Line.warnings) {
          warnings.push(
            makeWarning("c3_warning", c3Warn.message, {
              workloadId: workload.id,
              sourceCode: c3Warn.code,
            }),
          );
        }
        for (const entry of c3Line.candidateEvaluations) {
          if (!entry.eligible && entry.phase2Result.status === "rejected") {
            for (const reason of entry.phase2Result.reasons) {
              rejections.push({
                phase: "c3_routing",
                code: reason.code,
                message: formatC2RejectionDetail(reason),
                workloadId: workload.id,
                providerId: entry.providerId,
                modelId: entry.modelId,
                ...(reason.evidenceId ? { evidenceId: reason.evidenceId } : {}),
              });
            }
          }
        }
        if (c3Line.selectedCandidate && c3Line.reportedSavingsCents > ZERO) {
          routingStatus = {
            status: "evaluated_not_selected",
            easyRequestSharePercent: c3Line.easyRequestSharePercent,
            selectedCostCents: c3Line.routedCostCents,
          };
        } else {
          routingStatus = {
            status: "rejected",
            easyRequestSharePercent: c3Line.easyRequestSharePercent,
            reason:
              explicitRoutingPlan.easyRequestSharePercent === 0
                ? "0% easy-request share is a routing no-op."
                : "No routing candidate met C2 verification and strict positive savings checks.",
          };
        }
      }
    }

    // Mutually exclusive model-selection choice: C2 full downgrade OR C3 routing (never stack).
    const hasDowngradeSavings =
      bestDowngrade !== undefined &&
      bestDowngrade.candidateMonthlyCostCents < baselineLine.monthlyCostCents &&
      bestDowngrade.monthlySavingsCents > ZERO;
    const hasRoutingSavings =
      c3Line?.selectedCandidate !== undefined &&
      c3Line.routedCostCents < baselineLine.monthlyCostCents &&
      c3Line.reportedSavingsCents > ZERO;

    let chosenDowngrade: AcceptedDowngradeCandidate | undefined;
    let chosenRouting: C3WorkloadRoutingResult | undefined;
    let postModelSelectionCostCents = baselineLine.monthlyCostCents;
    let downgradeSavingsCents = ZERO;
    let routingSavingsCents = ZERO;
    const leversApplied: OptimizationLever[] = [];

    if (hasDowngradeSavings && hasRoutingSavings) {
      if (bestDowngrade!.candidateMonthlyCostCents <= c3Line!.routedCostCents) {
        chosenDowngrade = bestDowngrade;
        postModelSelectionCostCents = bestDowngrade!.candidateMonthlyCostCents;
        downgradeSavingsCents = baselineLine.monthlyCostCents - postModelSelectionCostCents;
        downgradeStatus = { ...downgradeStatus, status: "applied" };
        leversApplied.push("model_downgrade");
        warnings.push(
          makeWarning(
            "c3_superseded_by_downgrade",
            `C3 routing savings were not stacked because full C2 downgrade achieved equal or lower cost (${formatUsdFromCents(postModelSelectionCostCents)} vs ${formatUsdFromCents(c3Line!.routedCostCents)}).`,
            { workloadId: workload.id },
          ),
        );
      } else {
        chosenRouting = c3Line;
        postModelSelectionCostCents = c3Line!.routedCostCents;
        routingSavingsCents = baselineLine.monthlyCostCents - postModelSelectionCostCents;
        routingStatus = { ...routingStatus, status: "applied" };
        leversApplied.push("model_routing");
        warnings.push(
          makeWarning(
            "c2_superseded_by_routing",
            `C2 downgrade savings were not stacked because C3 routing achieved lower cost (${formatUsdFromCents(postModelSelectionCostCents)} vs ${formatUsdFromCents(bestDowngrade!.candidateMonthlyCostCents)}).`,
            { workloadId: workload.id },
          ),
        );
      }
    } else if (hasDowngradeSavings) {
      chosenDowngrade = bestDowngrade;
      postModelSelectionCostCents = bestDowngrade!.candidateMonthlyCostCents;
      downgradeSavingsCents = baselineLine.monthlyCostCents - postModelSelectionCostCents;
      downgradeStatus = { ...downgradeStatus, status: "applied" };
      leversApplied.push("model_downgrade");
    } else if (hasRoutingSavings) {
      chosenRouting = c3Line;
      postModelSelectionCostCents = c3Line!.routedCostCents;
      routingSavingsCents = baselineLine.monthlyCostCents - postModelSelectionCostCents;
      routingStatus = { ...routingStatus, status: "applied" };
      leversApplied.push("model_routing");
    }

    // --- Stage 4: C4 cache / batch evaluation (mutually exclusive alternatives) ---
    let c4Status: WorkloadPhaseOutcomes["c4"] = {
      status: "skipped",
      alternatives: [],
    };
    let bestC4Alternative: {
      alternative: C4AlternativeType;
      costCents: bigint;
      savingsCents: bigint;
    } | undefined;

    if (!c4Config) {
      if (workload.batchEligibleSharePercent > 0 || workload.repeatedInputPrefixSharePercent > 0) {
        warnings.push(
          makeWarning(
            "c4_config_missing",
            `Workload ${workload.id} declares batch/cache eligibility shares, but c4Config (asOfDate and freshnessPolicy) was not provided; C4 optimization skipped.`,
            { workloadId: workload.id },
          ),
        );
      }
    } else {
      // Optional C4 context-tier validation before pricing C4 alternatives.
      const contextEntry = c4Config.contextProfiles?.find((entry) => entry.workloadId === workload.id);
      let contextBlockedReason: string | undefined;
      if (contextEntry) {
        const contextResult = resolveC4ContextProfile({
          workload: {
            providerId: chosenDowngrade ? chosenDowngrade.spec.providerId : workload.providerId,
            modelId: chosenDowngrade ? chosenDowngrade.spec.modelId : workload.modelId,
            monthlyRequestVolume: workload.monthlyRequestVolume,
          },
          asOfDate: c4Config.asOfDate,
          freshnessPolicy: c4Config.freshnessPolicy,
          profile: contextEntry.profile,
        });
        if (contextResult.status === "warning") {
          contextBlockedReason = `${contextResult.warning.code}: ${contextResult.warning.message}`;
          warnings.push(
            makeWarning("c4_context_warning", contextBlockedReason, {
              workloadId: workload.id,
              providerId: contextResult.warning.providerId,
              modelId: contextResult.warning.modelId,
              sourceCode: contextResult.warning.code,
            }),
          );
          rejections.push({
            phase: "c4_cache_batch",
            code: contextResult.warning.code,
            message: contextResult.warning.message,
            workloadId: workload.id,
            providerId: contextResult.warning.providerId,
            modelId: contextResult.warning.modelId,
          });
        }
      }

      if (contextBlockedReason) {
        c4Status = {
          status: "disabled",
          alternatives: [],
          reason: contextBlockedReason,
        };
      } else {
        const singleBaselineInput: BaselineCalculationInput = {
          workloads: [workload],
          ...(originalSelection ? { billingVariantSelections: [originalSelection] } : {}),
        };
        const singleBaseline = buildSingleWorkloadBaselineAggregate(baselineLine);
        const singleRouting = buildSingleWorkloadC3ForC4(
          workload,
          baselineLine,
          chosenDowngrade,
          chosenRouting,
        );
        const workloadCacheForecasts = c4Config.cacheForecasts?.filter(
          (item) => item.workloadId === workload.id,
        );
        const workloadCrossTabs = c4Config.jointCrossTabs?.filter(
          (item) => item.workloadId === workload.id,
        );

        const c4Outcome: C4PhaseBCalculationResult = calculateC4PhaseB({
          baselineInput: singleBaselineInput,
          baseline: singleBaseline,
          routing: singleRouting,
          ...(workloadCacheForecasts && workloadCacheForecasts.length > 0
            ? { cacheForecasts: workloadCacheForecasts }
            : {}),
          ...(workloadCrossTabs && workloadCrossTabs.length > 0
            ? { jointCrossTabs: workloadCrossTabs }
            : {}),
          asOfDate: c4Config.asOfDate,
          freshnessPolicy: c4Config.freshnessPolicy,
        });

        if (c4Outcome.status === "disabled") {
          c4Status = {
            status: "disabled",
            alternatives: [],
            reason: c4Outcome.reason,
          };
          warnings.push(
            makeWarning("c4_alternative_disabled", `C4 optimization disabled for workload ${workload.id}: ${c4Outcome.reason}`, {
              workloadId: workload.id,
            }),
          );
          rejections.push({
            phase: "c4_cache_batch",
            code: "c4_disabled",
            message: c4Outcome.reason,
            workloadId: workload.id,
          });
        } else {
          const summaries: WorkloadPhaseOutcomes["c4"]["alternatives"][number][] = [];
          const cheaperCandidates: {
            alternative: C4AlternativeType;
            costCents: bigint;
            savingsCents: bigint;
          }[] = [];

          for (const alt of c4Outcome.alternatives) {
            if (alt.status === "disabled" || alt.alternativeCostCents === undefined) {
              const reason = summarizeC4DisabledReason(alt);
              summaries.push({
                alternative: alt.alternative,
                status: "disabled",
                reason,
              });
              warnings.push(
                makeWarning(
                  "c4_alternative_disabled",
                  `C4 ${alt.alternative} disabled for workload ${workload.id}: ${reason}`,
                  { workloadId: workload.id, sourceCode: alt.alternative },
                ),
              );
              rejections.push({
                phase: "c4_cache_batch",
                code: `c4_${alt.alternative}_disabled`,
                message: reason,
                workloadId: workload.id,
              });
            } else {
              summaries.push({
                alternative: alt.alternative,
                status: "calculated",
                costCents: alt.alternativeCostCents,
              });
              if (alt.alternativeCostCents < postModelSelectionCostCents) {
                cheaperCandidates.push({
                  alternative: alt.alternative,
                  costCents: alt.alternativeCostCents,
                  savingsCents: postModelSelectionCostCents - alt.alternativeCostCents,
                });
              }
            }
          }

          cheaperCandidates.sort((left, right) => {
            if (left.costCents !== right.costCents) {
              return left.costCents < right.costCents ? -1 : 1;
            }
            return c4AlternativeOrder(left.alternative) - c4AlternativeOrder(right.alternative);
          });

          if (cheaperCandidates.length > 0) {
            bestC4Alternative = cheaperCandidates[0];
            c4Status = {
              status: "evaluated_not_selected",
              selectedAlternative: bestC4Alternative.alternative,
              selectedCostCents: bestC4Alternative.costCents,
              alternatives: summaries,
            };
          } else {
            const hadCalculated = summaries.some((item) => item.status === "calculated");
            c4Status = {
              status: hadCalculated ? "evaluated_not_selected" : "disabled",
              alternatives: summaries,
              reason: hadCalculated
                ? "No calculated C4 alternative was strictly cheaper than the post-model-selection list-price cost."
                : "All C4 alternatives were disabled due to missing, stale, or unsupported evidence.",
            };
            if (hadCalculated && (workload.batchEligibleSharePercent > 0 || workload.repeatedInputPrefixSharePercent > 0)) {
              warnings.push(
                makeWarning(
                  "c4_no_positive_savings",
                  `No calculated C4 alternative produced strictly positive savings for workload ${workload.id}.`,
                  { workloadId: workload.id },
                ),
              );
            }
          }
        }
      }
    }

    // --- Stage 5: Meterline committed-capacity flat 20% discount (never stacked with C4) ---
    let meterlineStatus: WorkloadPhaseOutcomes["meterline"] = {
      status: "skipped",
      eligibleListPriceCents: ZERO,
      discountCents: ZERO,
    };
    let meterlineOption: { discountCents: bigint; discountedCostCents: bigint } | undefined;

    if (!meterline || !meterline.enabled) {
      meterlineStatus = {
        status: "skipped",
        eligibleListPriceCents: ZERO,
        discountCents: ZERO,
        reason: "Meterline committed-capacity pricing is not enabled.",
      };
    } else if (meterlineEligibleSet !== undefined && !meterlineEligibleSet.has(workload.id)) {
      const reason = `Workload ${workload.id} is not listed in meterline.eligibleWorkloadIds.`;
      meterlineStatus = {
        status: "ineligible",
        eligibleListPriceCents: ZERO,
        discountCents: ZERO,
        reason,
      };
      warnings.push(
        makeWarning("meterline_workload_ineligible", reason, { workloadId: workload.id }),
      );
    } else if (postModelSelectionCostCents === ZERO) {
      const reason = `Workload ${workload.id} has zero list-price spend; Meterline discount is $0.00.`;
      meterlineStatus = {
        status: "ineligible",
        eligibleListPriceCents: ZERO,
        discountCents: ZERO,
        reason,
      };
    } else {
      const computed = calculateMeterlineDiscountCents(postModelSelectionCostCents);
      if (computed.discountCents > ZERO) {
        meterlineOption = computed;
        meterlineStatus = {
          status: "not_selected",
          eligibleListPriceCents: postModelSelectionCostCents,
          discountCents: computed.discountCents,
          discountedCostCents: computed.discountedCostCents,
        };
      } else {
        const reason = `Flat 20% Meterline discount on ${formatUsdFromCents(postModelSelectionCostCents)} rounds down to $0.00.`;
        meterlineStatus = {
          status: "not_selected",
          eligibleListPriceCents: postModelSelectionCostCents,
          discountCents: ZERO,
          discountedCostCents: postModelSelectionCostCents,
          reason,
        };
        warnings.push(
          makeWarning("meterline_zero_discount", reason, { workloadId: workload.id }),
        );
      }
    }

    // Mutually exclusive rate-discount choice: C4 alternative OR Meterline (never stack).
    let finalMonthlyCostCents = postModelSelectionCostCents;
    let cacheSavingsCents = ZERO;
    let batchSavingsCents = ZERO;
    let combinedCacheBatchSavingsCents = ZERO;
    let meterlineSavingsCents = ZERO;
    let selectedC4Alternative: C4AlternativeType | undefined;
    let meterlineApplied = false;

    if (bestC4Alternative && meterlineOption) {
      if (bestC4Alternative.costCents <= meterlineOption.discountedCostCents) {
        finalMonthlyCostCents = bestC4Alternative.costCents;
        selectedC4Alternative = bestC4Alternative.alternative;
        c4Status = { ...c4Status, status: "applied" };
        leversApplied.push(c4AlternativeToLever(selectedC4Alternative));
        if (selectedC4Alternative === "batch_only") batchSavingsCents = bestC4Alternative.savingsCents;
        if (selectedC4Alternative === "cache_only") cacheSavingsCents = bestC4Alternative.savingsCents;
        if (selectedC4Alternative === "batch_cache") combinedCacheBatchSavingsCents = bestC4Alternative.savingsCents;
        const reason = `Meterline flat 20% discount was not stacked with C4 ${selectedC4Alternative} because C4 achieved equal or lower cost (${formatUsdFromCents(finalMonthlyCostCents)} vs ${formatUsdFromCents(meterlineOption.discountedCostCents)}).`;
        meterlineStatus = { ...meterlineStatus, status: "not_selected", reason };
        warnings.push(
          makeWarning("meterline_not_stacked_with_c4", reason, { workloadId: workload.id }),
        );
      } else {
        finalMonthlyCostCents = meterlineOption.discountedCostCents;
        meterlineSavingsCents = meterlineOption.discountCents;
        meterlineApplied = true;
        meterlineStatus = { ...meterlineStatus, status: "applied" };
        leversApplied.push("meterline_committed_capacity");
        const reason = `C4 ${bestC4Alternative.alternative} was not stacked with Meterline because Meterline achieved lower cost (${formatUsdFromCents(finalMonthlyCostCents)} vs ${formatUsdFromCents(bestC4Alternative.costCents)}).`;
        c4Status = { ...c4Status, status: "evaluated_not_selected", reason };
        warnings.push(
          makeWarning("c4_superseded_by_meterline", reason, { workloadId: workload.id }),
        );
      }
    } else if (bestC4Alternative) {
      finalMonthlyCostCents = bestC4Alternative.costCents;
      selectedC4Alternative = bestC4Alternative.alternative;
      c4Status = { ...c4Status, status: "applied" };
      leversApplied.push(c4AlternativeToLever(selectedC4Alternative));
      if (selectedC4Alternative === "batch_only") batchSavingsCents = bestC4Alternative.savingsCents;
      if (selectedC4Alternative === "cache_only") cacheSavingsCents = bestC4Alternative.savingsCents;
      if (selectedC4Alternative === "batch_cache") combinedCacheBatchSavingsCents = bestC4Alternative.savingsCents;
    } else if (meterlineOption) {
      finalMonthlyCostCents = meterlineOption.discountedCostCents;
      meterlineSavingsCents = meterlineOption.discountCents;
      meterlineApplied = true;
      meterlineStatus = { ...meterlineStatus, status: "applied" };
      leversApplied.push("meterline_committed_capacity");
    }

    const savingsByLever = buildSavingsBreakdown({
      downgradeCents: downgradeSavingsCents,
      routingCents: routingSavingsCents,
      cacheCents: cacheSavingsCents,
      batchCents: batchSavingsCents,
      combinedCacheBatchCents: combinedCacheBatchSavingsCents,
      meterlineCents: meterlineSavingsCents,
    });
    const savingsCents = baselineLine.monthlyCostCents - finalMonthlyCostCents;

    // Exact per-workload reconciliation guard.
    if (
      savingsCents < ZERO ||
      totalFromBreakdown(savingsByLever) !== savingsCents ||
      baselineLine.monthlyCostCents - downgradeSavingsCents - routingSavingsCents !== postModelSelectionCostCents
    ) {
      return {
        status: "error",
        errors: [
          makeError(
            "reconciliation_failed",
            `Per-workload savings breakdown failed exact cent reconciliation for workload ${workload.id}.`,
            { workloadId: workload.id },
          ),
        ],
      };
    }

    if (baselineLine.monthlyCostCents > ZERO && savingsCents === ZERO) {
      warnings.push(
        makeWarning(
          "already_efficient_workload",
          `Workload ${workload.id} retained its baseline cost (${baselineLine.monthlyCostUsd}) with no lower-cost verified option applied.`,
          { workloadId: workload.id, providerId: workload.providerId, modelId: workload.modelId },
        ),
      );
    }

    const recommended: WorkloadRecommendedConfiguration = chosenDowngrade
      ? {
          providerId: chosenDowngrade.spec.providerId,
          modelId: chosenDowngrade.spec.modelId,
          modelName: modelDisplayName(
            chosenDowngrade.spec.providerId,
            chosenDowngrade.spec.modelId,
          ),
          ...(chosenDowngrade.spec.billingVariantSelection
            ? { billingVariantSelection: chosenDowngrade.spec.billingVariantSelection }
            : {}),
          monthlyCostCents: finalMonthlyCostCents,
          monthlyCostUsd: formatUsdFromCents(finalMonthlyCostCents),
          ...(selectedC4Alternative ? { c4Alternative: selectedC4Alternative } : {}),
          meterlineApplied,
        }
      : chosenRouting && chosenRouting.selectedCandidate
        ? {
            providerId: baselineLine.providerId,
            modelId: baselineLine.modelId,
            modelName: baselineLine.modelName,
            ...(originalSelection ? { billingVariantSelection: originalSelection } : {}),
            routedEasyModel: {
              providerId: chosenRouting.selectedCandidate.providerId,
              modelId: chosenRouting.selectedCandidate.modelId,
              modelName: modelDisplayName(
                chosenRouting.selectedCandidate.providerId,
                chosenRouting.selectedCandidate.modelId,
              ),
              ...(chosenRouting.selectedCandidate.billingVariantSelection
                ? { billingVariantSelection: chosenRouting.selectedCandidate.billingVariantSelection }
                : {}),
            },
            easyRequestSharePercent: chosenRouting.easyRequestSharePercent,
            easyRequestVolume: chosenRouting.easyRequestVolume,
            hardRequestVolume: chosenRouting.hardRequestVolume,
            monthlyCostCents: finalMonthlyCostCents,
            monthlyCostUsd: formatUsdFromCents(finalMonthlyCostCents),
            ...(selectedC4Alternative ? { c4Alternative: selectedC4Alternative } : {}),
            meterlineApplied,
          }
        : {
            providerId: baselineLine.providerId,
            modelId: baselineLine.modelId,
            modelName: baselineLine.modelName,
            ...(originalSelection ? { billingVariantSelection: originalSelection } : {}),
            monthlyCostCents: finalMonthlyCostCents,
            monthlyCostUsd: formatUsdFromCents(finalMonthlyCostCents),
            ...(selectedC4Alternative ? { c4Alternative: selectedC4Alternative } : {}),
            meterlineApplied,
          };

    const rationale = buildRationale({
      baselineCostCents: baselineLine.monthlyCostCents,
      finalCostCents: finalMonthlyCostCents,
      leversApplied,
      recommended,
      current: currentConfig,
      savingsCents,
      meterlineApplied,
      rejectionCount: rejections.length,
    });

    workloadResults.push({
      workloadId: workload.id,
      workloadName: workload.name,
      monthlyInputTokens: baselineLine.monthlyInputTokens,
      monthlyOutputTokens: baselineLine.monthlyOutputTokens,
      current: currentConfig,
      recommended,
      postModelSelectionCostCents,
      postModelSelectionCostUsd: formatUsdFromCents(postModelSelectionCostCents),
      savingsCents,
      savingsUsd: formatUsdFromCents(savingsCents),
      savingsByLever,
      leversApplied,
      rationale,
      phaseOutcomes: {
        baseline: { status: "calculated", monthlyCostCents: baselineLine.monthlyCostCents },
        downgrade: downgradeStatus,
        routing: routingStatus,
        c4: c4Status,
        meterline: meterlineStatus,
      },
      rejections,
      warnings,
    });
    aggregateWarnings.push(...warnings);
  }

  // Exact aggregate reconciliation.
  const baselineMonthlyCostCents = addCentAmounts(
    workloadResults.map((item) => item.current.monthlyCostCents),
  );
  const postModelSelectionCostCents = addCentAmounts(
    workloadResults.map((item) => item.postModelSelectionCostCents),
  );
  const finalMonthlyCostCents = addCentAmounts(
    workloadResults.map((item) => item.recommended.monthlyCostCents),
  );
  const totalSavingsCents = addCentAmounts(
    workloadResults.map((item) => item.savingsCents),
  );
  const savingsByLever = sumSavingsBreakdown(
    workloadResults.map((item) => item.savingsByLever),
  );
  const monthlyInputTokens = workloadResults.reduce(
    (sum, item) => sum + item.monthlyInputTokens,
    ZERO,
  );
  const monthlyOutputTokens = workloadResults.reduce(
    (sum, item) => sum + item.monthlyOutputTokens,
    ZERO,
  );

  if (
    baselineMonthlyCostCents !== baseline.monthlyCostCents ||
    totalSavingsCents !== baselineMonthlyCostCents - finalMonthlyCostCents ||
    totalFromBreakdown(savingsByLever) !== totalSavingsCents ||
    baselineMonthlyCostCents - savingsByLever.downgradeCents - savingsByLever.routingCents !==
      postModelSelectionCostCents
  ) {
    return {
      status: "error",
      errors: [
        makeError(
          "reconciliation_failed",
          "Aggregate optimization costs and savings do not reconcile exactly with per-workload lines.",
        ),
      ],
    };
  }

  const appliedLeverSet = new Set<OptimizationLever>();
  for (const item of workloadResults) {
    for (const lever of item.leversApplied) {
      appliedLeverSet.add(lever);
    }
  }
  const leverOrder: readonly OptimizationLever[] = [
    "model_downgrade",
    "model_routing",
    "combined_cache_batch",
    "batch_processing",
    "prompt_caching",
    "meterline_committed_capacity",
  ];
  const appliedLevers = leverOrder.filter((lever) => appliedLeverSet.has(lever));

  return {
    status: "success",
    data: {
      baselineMonthlyCostCents,
      baselineMonthlyCostUsd: formatUsdFromCents(baselineMonthlyCostCents),
      postModelSelectionCostCents,
      postModelSelectionCostUsd: formatUsdFromCents(postModelSelectionCostCents),
      finalMonthlyCostCents,
      finalMonthlyCostUsd: formatUsdFromCents(finalMonthlyCostCents),
      totalSavingsCents,
      totalSavingsUsd: formatUsdFromCents(totalSavingsCents),
      monthlyInputTokens,
      monthlyOutputTokens,
      savingsByLever,
      appliedLevers,
      workloadResults,
      warnings: aggregateWarnings,
    },
  };
}
