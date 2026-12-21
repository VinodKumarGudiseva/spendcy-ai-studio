import type { WorkloadLine } from "@/lib/domain/types";
import { calculateBaselineCost, calculateBaselineLine } from "@/lib/cost-engine/baseline";
import { resolveBaselineModel } from "@/lib/cost-engine/billing-resolution";
import type {
  BaselineLineResult,
  BaselineWarning,
  BillingVariantSelection,
} from "@/lib/cost-engine/types";
import { evaluateDowngradeCandidate } from "@/lib/cost-engine/c2/candidate";
import type {
  C3CandidateSpec,
  C3RoutingEvaluationInput,
  C3RoutingEvaluationResult,
  C3CandidateEvaluationEntry,
  C3SelectedRoutingCandidate,
  C3WorkloadRoutingResult,
  C3Warning,
  C3GlobalErrorCode,
} from "@/lib/cost-engine/c3/types";
import { isValidIsoCalendarDate, validateFreshnessPolicy } from "@/lib/cost-engine/c2/evidence";

function warning(
  code: C3Warning["code"],
  message: string,
  workloadId?: string,
  candidateIdentity?: string,
): C3Warning {
  return { code, message, workloadId, candidateIdentity };
}

function warningsEqual(
  actual: readonly BaselineWarning[],
  expected: readonly BaselineWarning[],
): boolean {
  if (actual.length !== expected.length) return false;
  return actual.every((value, index) => {
    const other = expected[index];
    return (
      value.code === other.code &&
      value.message === other.message &&
      value.workloadId === other.workloadId &&
      value.providerId === other.providerId &&
      value.modelId === other.modelId &&
      value.variantLabel === other.variantLabel
    );
  });
}

function lineEqual(actual: BaselineLineResult, expected: BaselineLineResult): boolean {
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

function canonicalSelection(selection: BillingVariantSelection | undefined): string {
  if (!selection) return "null";
  return JSON.stringify({
    providerId: selection.providerId,
    modelId: selection.modelId,
    label: selection.label,
    serviceTier: selection.serviceTier ?? null,
    contextLengthTokens: selection.contextLengthTokens ?? null,
    region: selection.region ?? null,
    peakOrOffPeak: selection.peakOrOffPeak ?? null,
    condition: selection.condition ?? null,
  });
}

export function canonicalC3CandidateIdentity(
  candidate: C3CandidateSpec,
): string {
  return JSON.stringify({
    providerId: candidate.providerId,
    modelId: candidate.modelId,
    billingSelection:
      candidate.billingVariantSelection
        ? JSON.parse(canonicalSelection(candidate.billingVariantSelection))
        : null,
  });
}

function compareCandidates(
  left: C3CandidateEvaluationEntry,
  right: C3CandidateEvaluationEntry,
): number {
  if (left.providerId !== right.providerId) {
    return left.providerId < right.providerId ? -1 : 1;
  }
  if (left.modelId !== right.modelId) {
    return left.modelId < right.modelId ? -1 : 1;
  }
  return left.candidateIdentity < right.candidateIdentity ? -1 :
    left.candidateIdentity > right.candidateIdentity ? 1 : 0;
}

function compareEligibleCandidates(
  left: C3CandidateEvaluationEntry,
  right: C3CandidateEvaluationEntry,
): number {
  if (left.candidateRoutedCostCents !== undefined &&
      right.candidateRoutedCostCents !== undefined &&
      left.candidateRoutedCostCents !== right.candidateRoutedCostCents) {
    return left.candidateRoutedCostCents < right.candidateRoutedCostCents ? -1 : 1;
  }
  if (left.fullCandidateCostCents !== undefined &&
      right.fullCandidateCostCents !== undefined &&
      left.fullCandidateCostCents !== right.fullCandidateCostCents) {
    return left.fullCandidateCostCents < right.fullCandidateCostCents ? -1 : 1;
  }
  if (left.providerId !== right.providerId) {
    return left.providerId < right.providerId ? -1 : 1;
  }
  if (left.modelId !== right.modelId) {
    return left.modelId < right.modelId ? -1 : 1;
  }
  return left.candidateIdentity < right.candidateIdentity ? -1 :
    left.candidateIdentity > right.candidateIdentity ? 1 : 0;
}

function error(
  code: C3GlobalErrorCode,
  message: string,
  workloadId?: string,
  candidateIdentity?: string,
  baselineErrors?: readonly import("@/lib/cost-engine/types").BaselineError[],
): C3RoutingEvaluationResult {
  return {
    status: "error",
    code,
    message,
    workloadId,
    candidateIdentity,
    baselineErrors,
  };
}

function originalBillingSelection(
  input: C3RoutingEvaluationInput,
  workload: WorkloadLine,
): BillingVariantSelection | undefined {
  return input.baseline.billingVariantSelections?.find(
    (selection) =>
      selection.providerId === workload.providerId &&
      selection.modelId === workload.modelId,
  );
}

export function evaluateC3Routing(
  input: C3RoutingEvaluationInput,
): C3RoutingEvaluationResult {
  if (
    !input ||
    !input.baseline ||
    !Array.isArray(input.baseline.workloads) ||
    !input.expectedBaseline ||
    !Array.isArray(input.workloadPlans)
  ) {
    return error("invalid_routing_input", "The C3 routing input is malformed.");
  }
  if (!isValidIsoCalendarDate(input.asOfDate)) {
    return error("invalid_routing_input", "asOfDate must be a valid ISO calendar date.");
  }
  if (validateFreshnessPolicy(input.freshnessPolicy)) {
    return error("invalid_routing_input", "The evidence freshness policy is invalid.");
  }

  const workloadIds = input.baseline.workloads.map((workload) => workload.id);
  const uniqueWorkloadIds = new Set(workloadIds);
  if (uniqueWorkloadIds.size !== workloadIds.length) {
    return error("duplicate_target_workload_id", "Baseline workload IDs must be unique.");
  }

  const planIds = new Set<string>();
  for (const plan of input.workloadPlans) {
    if (planIds.has(plan.workloadId)) {
      return error(
        "duplicate_workload_plan",
        "Duplicate workload routing plan.",
        plan.workloadId,
      );
    }
    planIds.add(plan.workloadId);
    if (!uniqueWorkloadIds.has(plan.workloadId)) {
      return error(
        "unknown_workload_plan",
        "Routing plan references an unknown workload.",
        plan.workloadId,
      );
    }
    if (
      !Number.isSafeInteger(plan.easyRequestSharePercent) ||
      plan.easyRequestSharePercent < 0 ||
      plan.easyRequestSharePercent > 100
    ) {
      return error(
        "invalid_easy_request_share",
        "Easy-request share must be a safe integer from 0 through 100.",
        plan.workloadId,
      );
    }

    if (plan.easyRequestSharePercent === 0) {
      continue;
    }

    const candidateIds = new Set<string>();
    for (const candidate of plan.candidates) {
      if (
        candidate.billingVariantSelection !== undefined &&
        (
          candidate.providerId !== candidate.billingVariantSelection.providerId ||
          candidate.modelId !== candidate.billingVariantSelection.modelId
        )
      ) {
        return error(
          "candidate_provider_model_mismatch",
          "Candidate billing selection provider/model does not match the candidate.",
          plan.workloadId,
          canonicalC3CandidateIdentity(candidate),
        );
      }
      const candidateIdentity = canonicalC3CandidateIdentity(candidate);
      if (candidateIds.has(candidateIdentity)) {
        return error(
          "duplicate_candidate_specification",
          "Duplicate candidate specification in workload plan.",
          plan.workloadId,
          candidateIdentity,
        );
      }
      candidateIds.add(candidateIdentity);
    }
  }
  for (const workloadId of workloadIds) {
    if (!planIds.has(workloadId)) {
      return error(
        "missing_workload_plan",
        "Every workload must have exactly one routing plan.",
        workloadId,
      );
    }
  }

  const replay = calculateBaselineCost(input.baseline);
  if (replay.status === "error") {
    return error(
      "baseline_calculation_error",
      "The original baseline could not be recalculated.",
      undefined,
      undefined,
      replay.errors,
    );
  }

  if (
    replay.data.monthlyInputTokens !== input.expectedBaseline.monthlyInputTokens ||
    replay.data.monthlyOutputTokens !== input.expectedBaseline.monthlyOutputTokens ||
    replay.data.inputCostCents !== input.expectedBaseline.inputCostCents ||
    replay.data.outputCostCents !== input.expectedBaseline.outputCostCents ||
    replay.data.monthlyCostCents !== input.expectedBaseline.monthlyCostCents ||
    replay.data.inputCostUsd !== input.expectedBaseline.inputCostUsd ||
    replay.data.outputCostUsd !== input.expectedBaseline.outputCostUsd ||
    replay.data.monthlyCostUsd !== input.expectedBaseline.monthlyCostUsd ||
    !warningsEqual(replay.data.warnings, input.expectedBaseline.warnings)
  ) {
    return error(
      "baseline_aggregate_mismatch",
      "The recalculated baseline aggregate does not match the supplied baseline.",
    );
  }

  if (replay.data.lineResults.length !== input.expectedBaseline.lineResults.length) {
    return error(
      "baseline_line_mismatch",
      "The recalculated baseline line count does not match the supplied baseline.",
    );
  }
  for (let index = 0; index < replay.data.lineResults.length; index += 1) {
    const replayLine = replay.data.lineResults[index];
    const expectedLine = input.expectedBaseline.lineResults[index];
    if (!lineEqual(replayLine, expectedLine)) {
      const isTarget = replayLine.workloadId === expectedLine.workloadId &&
        planIds.has(replayLine.workloadId);
      return error(
        isTarget ? "baseline_target_line_mismatch" : "baseline_line_mismatch",
        isTarget
          ? "A target baseline line does not match the supplied baseline."
          : "A recalculated baseline line does not match the supplied baseline.",
        replayLine.workloadId,
      );
    }
  }

  const workloadResults: C3WorkloadRoutingResult[] = [];

  for (const workloadId of [...workloadIds].sort()) {
    const workload = input.baseline.workloads.find(
      (item) => item.id === workloadId,
    )!;
    const replayLine = replay.data.lineResults.find(
      (line) => line.workloadId === workloadId,
    );
    const plan = input.workloadPlans.find(
      (item) => item.workloadId === workloadId,
    )!;
    if (!replayLine) {
      return error(
        "baseline_target_line_mismatch",
        "The target baseline line is missing.",
        workloadId,
      );
    }

    const volume = BigInt(workload.monthlyRequestVolume);
    const easyRequestVolume =
      volume * BigInt(plan.easyRequestSharePercent) / BigInt(100);
    const hardRequestVolume = volume - easyRequestVolume;
    const originalCost = replayLine.monthlyCostCents;
    const warnings: C3Warning[] = [
      warning(
        "routing_uses_average_token_distribution",
        "C3 uses workload average input/output token counts for both easy and hard requests.",
        workloadId,
      ),
    ];

    if (plan.easyRequestSharePercent === 0) {
      warnings.push(
        warning("routing_share_zero", "0% routing is a no-op.", workloadId),
      );
      workloadResults.push({
        workloadId,
        workloadName: replayLine.workloadName,
        currentProviderId: replayLine.providerId,
        currentModelId: replayLine.modelId,
        easyRequestSharePercent: 0,
        easyRequestVolume,
        hardRequestVolume,
        originalCostCents: originalCost,
        splitBaselineCostCents: originalCost,
        splitRoundingAdjustmentCents: BigInt(0),
        easyCandidateCostCents: BigInt(0),
        hardBaselineCostCents: originalCost,
        routedCostCents: originalCost,
        reportedSavingsCents: BigInt(0),
        candidateEvaluations: [],
        warnings,
      });
      continue;
    }

    if (plan.easyRequestSharePercent === 100) {
      warnings.push(
        warning("routing_share_full", "100% routing routes every request.", workloadId),
      );
    }

    const easyWorkload: WorkloadLine = {
      ...workload,
      monthlyRequestVolume: Number(easyRequestVolume),
    };
    const hardWorkload: WorkloadLine = {
      ...workload,
      monthlyRequestVolume: Number(hardRequestVolume),
    };

    const originalSelection = originalBillingSelection(input, workload);
    const originalModelResolution = resolveBaselineModel(
      workload.providerId,
      workload.modelId,
      workload.id,
    );
    if ("code" in originalModelResolution) {
      return error(
        "candidate_model_resolution_failed",
        "The original target model could not be resolved for routing split accounting.",
        workloadId,
      );
    }
    const originalModel = originalModelResolution.model;

    let easyBaselineCost = BigInt(0);
    if (easyRequestVolume > BigInt(0)) {
      const easyBaselineLine = calculateBaselineLine(
        easyWorkload,
        originalModel,
        originalSelection,
      );
      if ("code" in easyBaselineLine) {
        return error(
          "routing_line_calculation_failed",
          "The easy original-model split line could not be calculated.",
          workloadId,
          undefined,
          [easyBaselineLine],
        );
      }
      easyBaselineCost = easyBaselineLine.monthlyCostCents;
    }
    let hardBaselineCost = BigInt(0);
    if (plan.easyRequestSharePercent === 100) {
      hardBaselineCost = BigInt(0);
    } else {
      const hardBaselineLine = calculateBaselineLine(
        hardWorkload,
        originalModel,
        originalSelection,
      );
      if ("code" in hardBaselineLine) {
        return error(
          "routing_line_calculation_failed",
          "The hard original-model split line could not be calculated.",
          workloadId,
          undefined,
          [hardBaselineLine],
        );
      }
      hardBaselineCost = hardBaselineLine.monthlyCostCents;
    }
    const splitBaselineCost =
      easyBaselineCost + hardBaselineCost;
    const splitRoundingAdjustment =
      splitBaselineCost - originalCost;
    if (splitRoundingAdjustment !== BigInt(0)) {
      warnings.push(
        warning(
          "routing_split_rounding_adjustment",
          "Split C1 line rounding differs from the unsplit original baseline.",
          workloadId,
        ),
      );
    }

    const candidateEntries: C3CandidateEvaluationEntry[] = [];
    const eligibleEntries: C3CandidateEvaluationEntry[] = [];

    const sortedCandidates = [...plan.candidates].sort((left, right) => {
      const leftIdentity = canonicalC3CandidateIdentity(left);
      const rightIdentity = canonicalC3CandidateIdentity(right);
      if (left.providerId !== right.providerId) {
        return left.providerId < right.providerId ? -1 : 1;
      }
      if (left.modelId !== right.modelId) {
        return left.modelId < right.modelId ? -1 : 1;
      }
      return leftIdentity < rightIdentity ? -1 :
        leftIdentity > rightIdentity ? 1 : 0;
    });

    for (const candidate of sortedCandidates) {
      const candidateIdentity = canonicalC3CandidateIdentity(candidate);
      const phase2 = evaluateDowngradeCandidate({
        baseline: input.baseline,
        expectedBaseline: input.expectedBaseline,
        targetWorkloadId: workloadId,
        candidateProviderId: candidate.providerId,
        candidateModelId: candidate.modelId,
        candidateBillingVariantSelection: candidate.billingVariantSelection,
        contextDistribution: plan.contextDistribution,
        strictContextPercentile: plan.strictContextPercentile,
        asOfDate: input.asOfDate,
        freshnessPolicy: input.freshnessPolicy,
        capabilityEvidenceRegistry: input.capabilityEvidenceRegistry,
        qualityEvidenceRegistry: input.qualityEvidenceRegistry,
        metadataRegistry: input.metadataRegistry,
      });

      if (phase2.status === "error") {
        return error(
          "baseline_calculation_error",
          "A candidate evaluation returned a C2/C1 global baseline error.",
          workloadId,
          candidateIdentity,
          phase2.baselineErrors,
        );
      }

      if (phase2.status !== "accepted") {
        candidateEntries.push({
          candidateIdentity,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          billingVariantSelection: candidate.billingVariantSelection,
          phase2Result: phase2,
          splitBaselineCostCents: splitBaselineCost,
          splitRoundingAdjustmentCents: splitRoundingAdjustment,
          eligible: false,
          rejectionReasonCodes:
            phase2.status === "rejected"
              ? phase2.reasons.map((reason) => reason.code)
              : [],
        });
        continue;
      }

      const candidateModelResolution = resolveBaselineModel(
        candidate.providerId,
        candidate.modelId,
        workloadId,
      );
      if ("code" in candidateModelResolution) {
        candidateEntries.push({
          candidateIdentity,
          providerId: candidate.providerId,
          modelId: candidate.modelId,
          billingVariantSelection: candidate.billingVariantSelection,
          phase2Result: phase2,
          splitBaselineCostCents: splitBaselineCost,
          splitRoundingAdjustmentCents: splitRoundingAdjustment,
          eligible: false,
          rejectionReasonCodes: [],
        });
        continue;
      }

      let candidateEasyCost = BigInt(0);
      if (easyRequestVolume > BigInt(0)) {
        const candidateEasyLine = calculateBaselineLine(
          {
            ...workload,
            monthlyRequestVolume: Number(easyRequestVolume),
            providerId: candidate.providerId,
            modelId: candidate.modelId,
          },
          candidateModelResolution.model,
          candidate.billingVariantSelection,
        );
        if ("code" in candidateEasyLine) {
          return error(
            "routing_line_calculation_failed",
            "The candidate easy-request split line could not be calculated.",
            workloadId,
            candidateIdentity,
            [candidateEasyLine],
          );
        }
        candidateEasyCost = candidateEasyLine.monthlyCostCents;
      }

      const candidateRoutedCost =
        candidateEasyCost + hardBaselineCost;
      const candidateSplitSavings =
        splitBaselineCost - candidateRoutedCost;
      const candidateRawSavings =
        originalCost - candidateRoutedCost;
      if (
        candidateSplitSavings !==
        candidateRawSavings + splitRoundingAdjustment
      ) {
        return error(
          "routing_aggregate_mismatch",
          "Candidate split, raw savings, and split-rounding reconciliation failed.",
          workloadId,
          candidateIdentity,
        );
      }
      const isEligible =
        candidateRoutedCost < splitBaselineCost &&
        candidateRoutedCost <= originalCost &&
        candidateRawSavings > BigInt(0);

      const entry: C3CandidateEvaluationEntry = {
        candidateIdentity,
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        billingVariantSelection: candidate.billingVariantSelection,
        phase2Result: phase2,
        fullCandidateCostCents: phase2.candidateMonthlyCostCents,
        splitBaselineCostCents: splitBaselineCost,
        candidateRoutedCostCents: candidateRoutedCost,
        splitRoundingAdjustmentCents: splitRoundingAdjustment,
        candidateSplitSavingsCents: candidateSplitSavings,
        candidateRawSavingsCents: candidateRawSavings,
        eligible: isEligible,
        rejectionReasonCodes: [],
      };
      candidateEntries.push(entry);
      if (isEligible) eligibleEntries.push(entry);
    }

    candidateEntries.sort(compareCandidates);
    eligibleEntries.sort(compareEligibleCandidates);

    const selectedEntry = eligibleEntries[0];
    let selectedCandidate: C3SelectedRoutingCandidate | undefined;
    let finalRoutedCost = originalCost;
    let easyCandidateCost = BigInt(0);

    if (selectedEntry && selectedEntry.candidateRoutedCostCents !== undefined &&
        selectedEntry.fullCandidateCostCents !== undefined &&
        selectedEntry.candidateSplitSavingsCents !== undefined &&
        selectedEntry.candidateRawSavingsCents !== undefined) {
      const candidate = sortedCandidates.find(
        (item) =>
          canonicalC3CandidateIdentity(item) === selectedEntry.candidateIdentity,
      )!;
      const easyLine = candidateEntries.find(
        (entry) => entry.candidateIdentity === selectedEntry.candidateIdentity,
      );
      if (!easyLine) {
        return error(
          "routing_line_calculation_failed",
          "Selected candidate entry is missing.",
          workloadId,
          selectedEntry.candidateIdentity,
        );
      }
      const easyCandidateLineCost =
        selectedEntry.candidateRoutedCostCents - hardBaselineCost;
      easyCandidateCost = easyCandidateLineCost;
      finalRoutedCost = selectedEntry.candidateRoutedCostCents;
      selectedCandidate = {
        candidateIdentity: selectedEntry.candidateIdentity,
        providerId: candidate.providerId,
        modelId: candidate.modelId,
        billingVariantSelection: candidate.billingVariantSelection,
        fullCandidateCostCents: selectedEntry.fullCandidateCostCents,
        easyCandidateCostCents: easyCandidateCost,
        hardBaselineCostCents: hardBaselineCost,
        routedCostCents: finalRoutedCost,
        splitBaselineCostCents: splitBaselineCost,
        splitRoundingAdjustmentCents: splitRoundingAdjustment,
        candidateSplitSavingsCents: selectedEntry.candidateSplitSavingsCents,
        candidateRawSavingsCents: selectedEntry.candidateRawSavingsCents,
      };
    } else {
      easyCandidateCost = BigInt(0);
      hardBaselineCost = originalCost;
      finalRoutedCost = originalCost;
      warnings.push(
        warning(
          "no_eligible_routing_candidate",
          "No candidate met split-cost and original-baseline savings requirements.",
          workloadId,
        ),
      );
    }

    const reportedSavings = originalCost - finalRoutedCost;
    workloadResults.push({
      workloadId,
      workloadName: replayLine.workloadName,
      currentProviderId: replayLine.providerId,
      currentModelId: replayLine.modelId,
      easyRequestSharePercent: plan.easyRequestSharePercent,
      easyRequestVolume,
      hardRequestVolume,
      originalCostCents: originalCost,
      splitBaselineCostCents: splitBaselineCost,
      splitRoundingAdjustmentCents: splitRoundingAdjustment,
      easyCandidateCostCents: easyCandidateCost,
      hardBaselineCostCents: hardBaselineCost,
      routedCostCents: finalRoutedCost,
      reportedSavingsCents: reportedSavings,
      selectedCandidate,
      candidateEvaluations: candidateEntries,
      warnings,
    });
  }

  const originalAggregate =
    replay.data.monthlyCostCents;
  const splitAggregate = workloadResults.reduce(
    (total, workload) => total + workload.splitBaselineCostCents,
    BigInt(0),
  );
  const splitAdjustmentAggregate =
    splitAggregate - originalAggregate;
  const routedAggregate = workloadResults.reduce(
    (total, workload) => total + workload.routedCostCents,
    BigInt(0),
  );
  const reportedSavingsAggregate = workloadResults.reduce(
    (total, workload) => total + workload.reportedSavingsCents,
    BigInt(0),
  );

  if (
    reportedSavingsAggregate !== originalAggregate - routedAggregate ||
    workloadResults.reduce(
      (total, workload) => total + workload.originalCostCents,
      BigInt(0),
    ) !== originalAggregate
  ) {
    return error(
      "routing_aggregate_mismatch",
      "Per-workload routing results do not reconcile with the aggregate baseline.",
    );
  }

  return {
    status: "success",
    originalAggregateCostCents: originalAggregate,
    splitBaselineAggregateCostCents: splitAggregate,
    splitRoundingAdjustmentAggregateCents: splitAdjustmentAggregate,
    routedAggregateCostCents: routedAggregate,
    reportedAggregateSavingsCents: reportedSavingsAggregate,
    workloadResults,
    warnings: [],
  };
}
