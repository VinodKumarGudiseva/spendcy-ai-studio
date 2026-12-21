import type {
  AIModel,
  DocumentedZeroPricingEvidence,
  ModelPricingVariant,
  ZeroPricingField,
} from "@/lib/domain/types";
import { parseSupportedCataloguePrice } from "@/lib/cost-engine/decimal";
import type {
  BaselineError,
  BillingVariantResolution,
  BillingVariantSelection,
  ResolvedModel,
  ResolvedStandardPricing,
} from "@/lib/cost-engine/types";
import { MODEL_REGISTRY } from "@/lib/pricing/pricing-registry";

function candidateMatchesSelection(
  variant: ModelPricingVariant,
  selection: BillingVariantSelection,
): boolean {
  if (variant.label !== selection.label) return false;

  if (
    variant.serviceTier !== undefined &&
    selection.serviceTier !== variant.serviceTier
  ) {
    return false;
  }
  if (
    variant.serviceTier === undefined &&
    selection.serviceTier !== undefined
  ) {
    return false;
  }

  if (variant.region !== undefined && selection.region !== variant.region) {
    return false;
  }
  if (variant.region === undefined && selection.region !== undefined) {
    return false;
  }

  if (
    variant.peakOrOffPeak !== undefined &&
    selection.peakOrOffPeak !== variant.peakOrOffPeak
  ) {
    return false;
  }
  if (
    variant.peakOrOffPeak === undefined &&
    selection.peakOrOffPeak !== undefined
  ) {
    return false;
  }

  if (variant.condition !== undefined &&
      selection.condition !== variant.condition) {
    return false;
  }
  if (variant.condition === undefined && selection.condition !== undefined) {
    return false;
  }

  const hasContextBound =
    variant.contextLengthMinTokens !== undefined ||
    variant.contextLengthMaxTokens !== undefined;

  if (hasContextBound) {
    if (selection.contextLengthTokens === undefined) return false;
    if (
      variant.contextLengthMinTokens !== undefined &&
      selection.contextLengthTokens < variant.contextLengthMinTokens
    ) {
      return false;
    }
    if (
      variant.contextLengthMaxTokens !== undefined &&
      selection.contextLengthTokens > variant.contextLengthMaxTokens
    ) {
      return false;
    }
  } else if (selection.contextLengthTokens !== undefined) {
    return false;
  }

  return true;
}

function variantSignature(variant: ModelPricingVariant): string {
  return JSON.stringify({
    label: variant.label,
    serviceTier: variant.serviceTier ?? null,
    contextLengthMinTokens: variant.contextLengthMinTokens ?? null,
    contextLengthMaxTokens: variant.contextLengthMaxTokens ?? null,
    region: variant.region ?? null,
    peakOrOffPeak: variant.peakOrOffPeak ?? null,
    condition: variant.condition ?? null,
  });
}

export function resolveBaselineModel(
  providerId: AIModel["providerId"],
  modelId: string,
  workloadId: string,
): ResolvedModel | BaselineError {
  const model = MODEL_REGISTRY.find(
    (candidate) =>
      candidate.providerId === providerId && candidate.id === modelId,
  );

  if (!model) {
    return {
      code: "model_not_found",
      message: `No model with provider-qualified ID ${providerId}:${modelId} exists in the active catalogue.`,
      providerId,
      modelId,
      workloadId,
    };
  }

  if (model.lifecycleStatus === "deprecated" ||
      model.lifecycleStatus === "preview") {
    return {
      code: "inactive_model",
      message: `Model ${providerId}:${modelId} is ${model.lifecycleStatus} and is not eligible for baseline calculation.`,
      providerId,
      modelId,
      workloadId,
    };
  }

  if (model.verificationStatus === "unverified") {
    return {
      code: "unverified_price",
      message: `Model ${providerId}:${modelId} has unverified pricing and cannot be calculated.`,
      providerId,
      modelId,
      workloadId,
    };
  }

  const warnings = [];
  if (model.verificationStatus === "provisional") {
    warnings.push({
      code: "provisional_price" as const,
      message: `Model ${providerId}:${modelId} uses provisional pricing.`,
      providerId,
      modelId,
      workloadId,
    });
  }
  if (model.tierEvidenceStatus !== "verified") {
    warnings.push({
      code: "unverified_task_suitability" as const,
      message: `Model ${providerId}:${modelId} does not have verified task-suitability evidence.`,
      providerId,
      modelId,
      workloadId,
    });
  }
  if (model.pricing.effectiveAt === "unavailable") {
    warnings.push({
      code: "unavailable_provider_effective_date" as const,
      message: `Model ${providerId}:${modelId} has no provider-documented effective date.`,
      providerId,
      modelId,
      workloadId,
    });
  }

  return { model, warnings };
}

function resolveZeroPrice(
  providerId: AIModel["providerId"],
  value: number | undefined,
  evidence: readonly DocumentedZeroPricingEvidence[] | undefined,
  field: ZeroPricingField,
): ReturnType<typeof parseSupportedCataloguePrice> {
  return parseSupportedCataloguePrice(
    value,
    evidence,
    providerId,
    field,
  );
}

export function resolveStandardBillingVariant(
  model: AIModel,
  selection: BillingVariantSelection | undefined,
): BillingVariantResolution {
  const variants = model.pricing.billingVariants ?? [];

  if (variants.length === 0) {
    if (selection !== undefined) {
      return {
        status: "error",
        error: {
          code: "billing_variant_extra_dimension",
          message: `Selection ${selection.label} was supplied for ${model.providerId}:${model.id}, but the model has no billing variants.`,
          providerId: model.providerId,
          modelId: model.id,
          variantLabel: selection.label,
        },
      };
    }

    const input = resolveZeroPrice(
      model.providerId,
      model.pricing.inputPerMillionTokens,
      model.pricing.documentedZeroPricingEvidence,
      "inputPerMillionTokens",
    );
    if ("code" in input) {
      input.workloadId = undefined;
      return { status: "error", error: input };
    }

    const output = resolveZeroPrice(
      model.providerId,
      model.pricing.outputPerMillionTokens,
      model.pricing.documentedZeroPricingEvidence,
      "outputPerMillionTokens",
    );
    if ("code" in output) {
      output.workloadId = undefined;
      return { status: "error", error: output };
    }

    return {
      status: "resolved",
      pricing: {
        status: "resolved",
        input,
        output,
        sourceUrl: model.pricing.sourceUrl,
        effectiveAt: model.pricing.effectiveAt,
        lastVerifiedAt: model.pricing.lastVerifiedAt,
      },
    };
  }

  if (!selection) {
    return {
      status: "error",
      error: {
        code: "billing_variant_selection_required",
        message: `Model ${model.providerId}:${model.id} has billing variants; an exact selection is required.`,
        providerId: model.providerId,
        modelId: model.id,
      },
    };
  }

  if (
    selection.providerId !== model.providerId ||
    selection.modelId !== model.id
  ) {
    return {
      status: "error",
      error: {
        code: "billing_variant_not_found",
        message:
          "Billing variant selection does not match the selected model.",
        providerId: model.providerId,
        modelId: model.id,
        variantLabel: selection.label,
      },
    };
  }

  const sameLabel = variants.filter(
    (variant) => variant.label === selection.label,
  );
  if (sameLabel.length === 0) {
    return {
      status: "error",
      error: {
        code: "billing_variant_not_found",
        message: `No billing variant named ${selection.label} exists for ${model.providerId}:${model.id}.`,
        providerId: model.providerId,
        modelId: model.id,
        variantLabel: selection.label,
      },
    };
  }

  const signatures = sameLabel.map(variantSignature);
  if (new Set(signatures).size !== signatures.length) {
    return {
      status: "error",
      error: {
        code: "billing_variant_duplicate",
        message: `Duplicate billing variants named ${selection.label} exist for ${model.providerId}:${model.id}.`,
        providerId: model.providerId,
        modelId: model.id,
        variantLabel: selection.label,
      },
    };
  }

  const matches = sameLabel.filter((variant) =>
    candidateMatchesSelection(variant, selection),
  );

  if (matches.length === 0) {
    const requiresContext = sameLabel.some(
      (variant) =>
        variant.contextLengthMinTokens !== undefined ||
        variant.contextLengthMaxTokens !== undefined,
    );
    const missingContext =
      requiresContext && selection.contextLengthTokens === undefined;

    if (missingContext) {
      return {
        status: "error",
        error: {
          code: "billing_variant_missing_dimension",
          message: `Billing variant ${selection.label} requires contextLengthTokens.`,
          providerId: model.providerId,
          modelId: model.id,
          variantLabel: selection.label,
        },
      };
    }

    const declaresServiceTier = sameLabel.some(
      (variant) => variant.serviceTier !== undefined,
    );
    const declaresRegion = sameLabel.some(
      (variant) => variant.region !== undefined,
    );
    const declaresPeakOrOffPeak = sameLabel.some(
      (variant) => variant.peakOrOffPeak !== undefined,
    );
    const declaresCondition = sameLabel.some(
      (variant) => variant.condition !== undefined,
    );

    const hasExtraDimension =
      (!declaresServiceTier && selection.serviceTier !== undefined) ||
      (!declaresRegion && selection.region !== undefined) ||
      (!declaresPeakOrOffPeak &&
        selection.peakOrOffPeak !== undefined) ||
      (!declaresCondition && selection.condition !== undefined) ||
      (!requiresContext &&
        selection.contextLengthTokens !== undefined);

    const missingOtherDimension = sameLabel.some(
      (variant) =>
        (variant.serviceTier !== undefined &&
          selection.serviceTier !== variant.serviceTier) ||
        (variant.region !== undefined &&
          selection.region !== variant.region) ||
        (variant.peakOrOffPeak !== undefined &&
          selection.peakOrOffPeak !== variant.peakOrOffPeak) ||
        (variant.condition !== undefined &&
          selection.condition !== variant.condition),
    );

    return {
      status: "error",
      error: {
        code: hasExtraDimension
          ? "billing_variant_extra_dimension"
          : missingOtherDimension
            ? "billing_variant_missing_dimension"
            : "billing_variant_extra_dimension",
        message:
          missingOtherDimension
            ? `Selection for billing variant ${selection.label} is missing or does not match a declared dimension.`
            : `Selection for billing variant ${selection.label} contains an extra or undeclared dimension.`,
        providerId: model.providerId,
        modelId: model.id,
        variantLabel: selection.label,
      },
    };
  }

  if (matches.length > 1) {
    return {
      status: "error",
      error: {
        code: "billing_variant_ambiguous",
        message: `Selection for billing variant ${selection.label} matches multiple variants.`,
        providerId: model.providerId,
        modelId: model.id,
        variantLabel: selection.label,
      },
    };
  }

  const variant = matches[0];
  const input = resolveZeroPrice(
    model.providerId,
    variant.inputPerMillionTokens,
    variant.documentedZeroPricingEvidence,
    "inputPerMillionTokens",
  );
  if ("code" in input) {
    input.workloadId = undefined;
    return { status: "error", error: input };
  }

  const output = resolveZeroPrice(
    model.providerId,
    variant.outputPerMillionTokens,
    variant.documentedZeroPricingEvidence,
    "outputPerMillionTokens",
  );
  if ("code" in output) {
    output.workloadId = undefined;
    return { status: "error", error: output };
  }

  const pricing: ResolvedStandardPricing = {
    status: "resolved",
    input,
    output,
    sourceUrl: variant.sourceUrl,
    effectiveAt: variant.effectiveAt,
    lastVerifiedAt: variant.lastVerifiedAt,
    variantLabel: variant.label,
  };

  return { status: "resolved", pricing };
}
