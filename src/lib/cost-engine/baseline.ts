import type { AIModel, WorkloadLine } from "@/lib/domain/types";
import { WorkloadCollectionSchema } from "@/lib/validation/workloads";
import { WorkloadLineSchema } from "@/lib/validation/workloads";
import {
  formatUsdFromCents,
  roundUsdToCents,
  addCentAmounts,
} from "@/lib/cost-engine/decimal";
import {
  resolveBaselineModel,
  resolveStandardBillingVariant,
} from "@/lib/cost-engine/billing-resolution";
import {
  BillingVariantSelectionSchema,
  type BaselineAggregateResult,
  type BaselineCalculationInput,
  type BaselineCalculationResult,
  type BaselineError,
  type BaselineLineResult,
  type BaselineWarning,
  type BillingVariantSelection,
  type BillingVariantResolution,
} from "@/lib/cost-engine/types";

function isResolutionError(
  resolution: BillingVariantResolution,
): resolution is { status: "error"; error: BaselineError } {
  return resolution.status === "error";
}

export function calculateBaselineLine(
  workload: WorkloadLine,
  model: AIModel,
  selection: BillingVariantSelection | undefined,
): BaselineLineResult | BaselineError {
  const workloadValidation = WorkloadLineSchema.safeParse(workload);
  if (!workloadValidation.success) {
    return {
      code: "invalid_workload",
      message:
        workloadValidation.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      workloadId: "id" in workload ? workload.id : undefined,
      providerId: "providerId" in workload ? workload.providerId : undefined,
      modelId: "modelId" in workload ? workload.modelId : undefined,
    };
  }

  const validatedWorkload = workloadValidation.data;

  if (selection !== undefined) {
    const selectionValidation =
      BillingVariantSelectionSchema.safeParse(selection);
    if (!selectionValidation.success) {
      return {
        code: "invalid_workload",
        message:
          "Invalid billing-variant selection: " +
          selectionValidation.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
        workloadId: validatedWorkload.id,
        providerId: validatedWorkload.providerId,
        modelId: validatedWorkload.modelId,
      };
    }
  }

  const modelResolution = resolveBaselineModel(
    validatedWorkload.providerId,
    validatedWorkload.modelId,
    validatedWorkload.id,
  );
  if ("code" in modelResolution) return modelResolution;

  if (
    modelResolution.model.providerId !== model.providerId ||
    modelResolution.model.id !== model.id
  ) {
    return {
      code: "provider_model_mismatch",
      message: "The supplied model does not match the workload provider and model ID.",
      workloadId: workload.id,
      providerId: workload.providerId,
      modelId: workload.modelId,
    };
  }

  if (
    model.lifecycleStatus === "preview" ||
    model.lifecycleStatus === "deprecated"
  ) {
    return {
      code: "inactive_model",
      message: `Model ${workload.providerId}:${workload.modelId} is ${model.lifecycleStatus} and is not eligible for baseline calculation.`,
      workloadId: workload.id,
      providerId: workload.providerId,
      modelId: workload.modelId,
    };
  }

  if (model.verificationStatus === "unverified") {
    return {
      code: "unverified_price",
      message: `Model ${workload.providerId}:${workload.modelId} has unverified pricing and cannot be calculated.`,
      workloadId: workload.id,
      providerId: workload.providerId,
      modelId: workload.modelId,
    };
  }

  const resolution = resolveStandardBillingVariant(model, selection);
  if (isResolutionError(resolution)) return resolution.error;

  const monthlyInputTokens =
    BigInt(workload.monthlyRequestVolume) *
    BigInt(workload.averageInputTokensPerRequest);
  const monthlyOutputTokens =
    BigInt(workload.monthlyRequestVolume) *
    BigInt(workload.averageOutputTokensPerRequest);

  const inputCostCents = roundUsdToCents(
    monthlyInputTokens,
    resolution.pricing.input,
  );
  const outputCostCents = roundUsdToCents(
    monthlyOutputTokens,
    resolution.pricing.output,
  );
  const monthlyCostCents = inputCostCents + outputCostCents;

  const warnings: BaselineWarning[] = [];
  if (model.verificationStatus === "provisional") {
    warnings.push({
      code: "provisional_price" as const,
      message: `Model ${model.providerId}:${model.id} uses provisional pricing.`,
      workloadId: workload.id,
      providerId: model.providerId,
      modelId: model.id,
    });
  }
  if (model.tierEvidenceStatus !== "verified") {
    warnings.push({
      code: "unverified_task_suitability" as const,
      message: `Model ${model.providerId}:${model.id} does not have verified task-suitability evidence.`,
      workloadId: workload.id,
      providerId: model.providerId,
      modelId: model.id,
    });
  }
  if (model.pricing.effectiveAt === "unavailable") {
    warnings.push({
      code: "unavailable_provider_effective_date" as const,
      message: `Model ${model.providerId}:${model.id} has no provider-documented effective date.`,
      workloadId: workload.id,
      providerId: model.providerId,
      modelId: model.id,
    });
  }
  if (selection) {
    warnings.push({
      code: "billing_variant_selected",
      message: `Billing variant ${selection.label} was selected for ${model.providerId}:${model.id}.`,
      workloadId: workload.id,
      providerId: model.providerId,
      modelId: model.id,
      variantLabel: selection.label,
    });
  }

  return {
    workloadId: workload.id,
    workloadName: workload.name,
    providerId: workload.providerId,
    modelId: model.id,
    modelName: model.name,
    monthlyInputTokens,
    monthlyOutputTokens,
    inputCostCents,
    outputCostCents,
    monthlyCostCents,
    inputCostUsd: formatUsdFromCents(inputCostCents),
    outputCostUsd: formatUsdFromCents(outputCostCents),
    monthlyCostUsd: formatUsdFromCents(monthlyCostCents),
    warnings,
  };
}

export function calculateBaselineCost(
  input: BaselineCalculationInput,
): BaselineCalculationResult {
  const workloadValidation = WorkloadCollectionSchema.safeParse(
    input.workloads,
  );
  if (!workloadValidation.success) {
    return {
      status: "error",
      errors: workloadValidation.error.issues.map((issue) => ({
        code: "invalid_workload",
        message: `${issue.path.join(".") || "workloads"}: ${issue.message}`,
      })),
    };
  }

  const selections = input.billingVariantSelections ?? [];
  const errorsForUnusedSelections: BaselineError[] = [];
  for (const selection of selections) {
    const parsed = BillingVariantSelectionSchema.safeParse(selection);
    if (!parsed.success) {
      return {
        status: "error",
        errors: parsed.error.issues.map((issue) => ({
          code: "invalid_workload",
          message: `Invalid billing variant selection ${issue.path.join(".")}: ${issue.message}`,
          modelId: "modelId" in selection ? selection.modelId : undefined,
          providerId:
            "providerId" in selection ? selection.providerId : undefined,
        })),
      };
    }
  }

  const seenSelectionSignatures = new Set<string>();
  for (const selection of selections) {
    const signature = JSON.stringify({
      providerId: selection.providerId,
      modelId: selection.modelId,
      label: selection.label,
      serviceTier: selection.serviceTier ?? null,
      contextLengthTokens: selection.contextLengthTokens ?? null,
      region: selection.region ?? null,
      peakOrOffPeak: selection.peakOrOffPeak ?? null,
      condition: selection.condition ?? null,
    });

    if (seenSelectionSignatures.has(signature)) {
      errorsForUnusedSelections.push({
        code: "billing_variant_duplicate",
        message:
          `Duplicate billing-variant selection for ${selection.providerId}:${selection.modelId} and label ${selection.label}.`,
        providerId: selection.providerId,
        modelId: selection.modelId,
        variantLabel: selection.label,
      });
    } else {
      seenSelectionSignatures.add(signature);
    }

    const correspondingWorkloads = workloadValidation.data.filter(
      (workload) =>
        workload.providerId === selection.providerId &&
        workload.modelId === selection.modelId,
    );
    if (correspondingWorkloads.length === 0) {
      errorsForUnusedSelections.push({
        code: "billing_variant_not_found",
        message:
          `Billing-variant selection for ${selection.providerId}:${selection.modelId} does not correspond to a workload.`,
        providerId: selection.providerId,
        modelId: selection.modelId,
        variantLabel: selection.label,
      });
    } else if (correspondingWorkloads.length > 1) {
      errorsForUnusedSelections.push({
        code: "billing_variant_duplicate",
        message:
          `Billing-variant selection for ${selection.providerId}:${selection.modelId} corresponds to multiple workloads; selection must identify exactly one workload.`,
        providerId: selection.providerId,
        modelId: selection.modelId,
        variantLabel: selection.label,
      });
    }
  }

  if (errorsForUnusedSelections.length > 0) {
    return { status: "error", errors: errorsForUnusedSelections };
  }

  const lineResults: BaselineLineResult[] = [];
  const warnings = [];
  const errors: BaselineError[] = [];

  for (const workload of workloadValidation.data) {
    const matchingSelections = selections.filter(
      (selection) =>
        selection.providerId === workload.providerId &&
        selection.modelId === workload.modelId,
    );
    if (matchingSelections.length > 1) {
      errors.push({
        code: "billing_variant_duplicate",
        message:
          `Workload ${workload.id} has more than one billing-variant selection for ${workload.providerId}:${workload.modelId}.`,
        workloadId: workload.id,
        providerId: workload.providerId,
        modelId: workload.modelId,
      });
      continue;
    }

    const modelResolution = resolveBaselineModel(
      workload.providerId,
      workload.modelId,
      workload.id,
    );
    if ("code" in modelResolution) {
      errors.push(modelResolution);
      continue;
    }

    const line = calculateBaselineLine(
      workload,
      modelResolution.model,
      matchingSelections[0],
    );
    if ("code" in line) {
      line.workloadId = workload.id;
      errors.push(line);
      continue;
    }

    lineResults.push(line);
    warnings.push(...line.warnings);
  }

  if (errors.length > 0) {
    return { status: "error", errors };
  }

  const monthlyInputTokens = lineResults.reduce(
    (total, line) => total + line.monthlyInputTokens,
    BigInt(0),
  );
  const monthlyOutputTokens = lineResults.reduce(
    (total, line) => total + line.monthlyOutputTokens,
    BigInt(0),
  );
  const inputCostCents = addCentAmounts(
    lineResults.map((line) => line.inputCostCents),
  );
  const outputCostCents = addCentAmounts(
    lineResults.map((line) => line.outputCostCents),
  );
  const monthlyCostCents = addCentAmounts(
    lineResults.map((line) => line.monthlyCostCents),
  );

  const reconciledMonthlyCostCents =
    inputCostCents + outputCostCents;
  if (reconciledMonthlyCostCents !== monthlyCostCents) {
    return {
      status: "error",
      errors: [{
        code: "invalid_workload",
        message:
          "Aggregate cents do not reconcile: line sum differs from input plus output cents.",
      }],
    };
  }

  const data: BaselineAggregateResult = {
    monthlyInputTokens,
    monthlyOutputTokens,
    inputCostCents,
    outputCostCents,
    monthlyCostCents,
    inputCostUsd: formatUsdFromCents(inputCostCents),
    outputCostUsd: formatUsdFromCents(outputCostCents),
    monthlyCostUsd: formatUsdFromCents(monthlyCostCents),
    lineResults,
    warnings,
  };

  return { status: "success", data };
}
