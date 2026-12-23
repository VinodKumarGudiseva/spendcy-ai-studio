import crypto from "node:crypto";
import { z } from "zod";
import {
  AIProviderIdSchema,
  WorkloadCollectionSchema,
  WorkloadInputSchema,
} from "@/lib/validation/workloads";
import {
  BillingVariantSelectionSchema,
  formatUsdFromCents,
  type OptimizationAggregateResult,
  type OptimizationLever,
  type OptimizationSavingsBreakdown,
  type OptimizationWarning,
  type WorkloadOptimizationResult,
} from "@/lib/cost-engine";

export const REPORT_SLUG_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;
export const OPTIMIZATION_MAX_BODY_BYTES = 1024 * 1024; // 1 MB for up to 1,000 workloads
export const DEFAULT_REPORT_TITLE = "AI Spend Optimization Report";

export const OptimizationRequestSchema = z
  .object({
    workloads: WorkloadInputSchema.shape.workloads,
    meterlineEnabled: z.boolean().optional().default(false),
    billingVariantSelections: z
      .array(BillingVariantSelectionSchema)
      .max(1000)
      .optional(),
    title: z.string().trim().min(1).max(140).optional(),
  })
  .strict();

export type OptimizationRequest = z.infer<typeof OptimizationRequestSchema>;

const BigIntStringSchema = z.string().regex(/^-?\d+$/, "Expected integer decimal string.");

export const OptimizationLeverSchema = z.enum([
  "model_downgrade",
  "model_routing",
  "prompt_caching",
  "batch_processing",
  "combined_cache_batch",
  "meterline_committed_capacity",
]);

export const JsonBillingVariantSelectionSchema = BillingVariantSelectionSchema;

export const JsonSavingsBreakdownSchema = z
  .object({
    downgradeCents: BigIntStringSchema,
    routingCents: BigIntStringSchema,
    cacheCents: BigIntStringSchema,
    batchCents: BigIntStringSchema,
    combinedCacheBatchCents: BigIntStringSchema,
    meterlineCents: BigIntStringSchema,
    downgradeUsd: z.string(),
    routingUsd: z.string(),
    cacheUsd: z.string(),
    batchUsd: z.string(),
    combinedCacheBatchUsd: z.string(),
    meterlineUsd: z.string(),
  })
  .strict();

export const JsonOptimizationWarningSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    workloadId: z.string().optional(),
    providerId: AIProviderIdSchema.optional(),
    modelId: z.string().optional(),
    sourceCode: z.string().optional(),
  })
  .strict();

export const JsonOptimizationRejectionSchema = z
  .object({
    phase: z.enum(["c2_downgrade", "c3_routing", "c4_cache_batch", "meterline"]),
    code: z.string(),
    message: z.string(),
    workloadId: z.string(),
    providerId: AIProviderIdSchema.optional(),
    modelId: z.string().optional(),
    evidenceId: z.string().optional(),
  })
  .strict();

const C4AlternativeTypeSchema = z.enum(["batch_only", "cache_only", "batch_cache"]);

export const JsonWorkloadModelConfigSchema = z
  .object({
    providerId: AIProviderIdSchema,
    modelId: z.string(),
    modelName: z.string(),
    billingVariantSelection: JsonBillingVariantSelectionSchema.optional(),
    monthlyCostCents: BigIntStringSchema,
    monthlyCostUsd: z.string(),
  })
  .strict();

export const JsonWorkloadRecommendedConfigSchema = JsonWorkloadModelConfigSchema.extend({
  routedEasyModel: z
    .object({
      providerId: AIProviderIdSchema,
      modelId: z.string(),
      modelName: z.string(),
      billingVariantSelection: JsonBillingVariantSelectionSchema.optional(),
    })
    .strict()
    .optional(),
  easyRequestSharePercent: z.number().int().min(0).max(100).optional(),
  easyRequestVolume: BigIntStringSchema.optional(),
  hardRequestVolume: BigIntStringSchema.optional(),
  c4Alternative: C4AlternativeTypeSchema.optional(),
  meterlineApplied: z.boolean(),
}).strict();

export const JsonWorkloadPhaseOutcomesSchema = z
  .object({
    baseline: z
      .object({
        status: z.literal("calculated"),
        monthlyCostCents: BigIntStringSchema,
      })
      .strict(),
    downgrade: z
      .object({
        status: z.enum(["applied", "evaluated_not_selected", "rejected", "skipped"]),
        candidateCount: z.number().int().nonnegative(),
        selectedCostCents: BigIntStringSchema.optional(),
        reason: z.string().optional(),
      })
      .strict(),
    routing: z
      .object({
        status: z.enum(["applied", "evaluated_not_selected", "rejected", "skipped"]),
        easyRequestSharePercent: z.number().int().min(0).max(100).optional(),
        selectedCostCents: BigIntStringSchema.optional(),
        reason: z.string().optional(),
      })
      .strict(),
    c4: z
      .object({
        status: z.enum(["applied", "evaluated_not_selected", "disabled", "skipped"]),
        selectedAlternative: C4AlternativeTypeSchema.optional(),
        selectedCostCents: BigIntStringSchema.optional(),
        alternatives: z.array(
          z
            .object({
              alternative: C4AlternativeTypeSchema,
              status: z.enum(["calculated", "disabled"]),
              costCents: BigIntStringSchema.optional(),
              reason: z.string().optional(),
            })
            .strict(),
        ),
        reason: z.string().optional(),
      })
      .strict(),
    meterline: z
      .object({
        status: z.enum(["applied", "not_selected", "ineligible", "skipped"]),
        eligibleListPriceCents: BigIntStringSchema,
        discountCents: BigIntStringSchema,
        discountedCostCents: BigIntStringSchema.optional(),
        reason: z.string().optional(),
      })
      .strict(),
  })
  .strict();

export const JsonWorkloadOptimizationResultSchema = z
  .object({
    workloadId: z.string(),
    workloadName: z.string(),
    monthlyInputTokens: BigIntStringSchema,
    monthlyOutputTokens: BigIntStringSchema,
    current: JsonWorkloadModelConfigSchema,
    recommended: JsonWorkloadRecommendedConfigSchema,
    postModelSelectionCostCents: BigIntStringSchema,
    postModelSelectionCostUsd: z.string(),
    savingsCents: BigIntStringSchema,
    savingsUsd: z.string(),
    savingsByLever: JsonSavingsBreakdownSchema,
    leversApplied: z.array(OptimizationLeverSchema),
    rationale: z.string(),
    phaseOutcomes: JsonWorkloadPhaseOutcomesSchema,
    rejections: z.array(JsonOptimizationRejectionSchema),
    warnings: z.array(JsonOptimizationWarningSchema),
  })
  .strict();

export const PhaseAvailabilitySchema = z
  .object({
    baseline: z.literal("executed"),
    c2Downgrade: z.literal("unavailable_missing_evidence_registry"),
    c3Routing: z.literal("unavailable_missing_evidence_registry"),
    c4CacheBatch: z.literal("unavailable_missing_evidence_config"),
    meterlineCommittedCapacity: z.enum([
      "applied",
      "enabled_not_applied",
      "not_enabled",
    ]),
  })
  .strict();

/**
 * Strict public report snapshot persisted in `reports.report_data`.
 * Contains zero lead/PII fields and stores all bigint values as decimal strings.
 */
export const PublicReportDataSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    generatedAt: z.string().datetime({ offset: true }),
    meterlineEnabled: z.boolean(),
    meterlineApplied: z.boolean(),
    baselineMonthlyCostCents: BigIntStringSchema,
    baselineMonthlyCostUsd: z.string(),
    postModelSelectionCostCents: BigIntStringSchema,
    postModelSelectionCostUsd: z.string(),
    finalMonthlyCostCents: BigIntStringSchema,
    finalMonthlyCostUsd: z.string(),
    totalSavingsCents: BigIntStringSchema,
    totalSavingsUsd: z.string(),
    annualSavingsCents: BigIntStringSchema,
    annualSavingsUsd: z.string(),
    savingsPercent: z.string(),
    monthlyInputTokens: BigIntStringSchema,
    monthlyOutputTokens: BigIntStringSchema,
    savingsByLever: JsonSavingsBreakdownSchema,
    appliedLevers: z.array(OptimizationLeverSchema),
    phaseAvailability: PhaseAvailabilitySchema,
    workloadResults: z.array(JsonWorkloadOptimizationResultSchema).min(1),
    warnings: z.array(JsonOptimizationWarningSchema),
    estimateDisclaimer: z.string(),
  })
  .strict();

export type PublicReportData = z.infer<typeof PublicReportDataSchema>;

export const PublicReportDtoSchema = z
  .object({
    slug: z.string().regex(REPORT_SLUG_PATTERN),
    title: z.string().min(1).max(140),
    status: z.literal("published"),
    createdAt: z.string(),
    expiresAt: z.string().nullable(),
    workloadCount: z.number().int().positive(),
    reportData: PublicReportDataSchema,
  })
  .strict();

export type PublicReportDto = z.infer<typeof PublicReportDtoSchema>;

export type JsonSavingsBreakdown = z.infer<typeof JsonSavingsBreakdownSchema>;
export type JsonWorkloadOptimizationResult = z.infer<
  typeof JsonWorkloadOptimizationResultSchema
>;
export type JsonOptimizationWarning = z.infer<typeof JsonOptimizationWarningSchema>;

export function generateSecureReportSlug(): string {
  // 24 bytes -> 32 URL-safe base64url chars (192 bits of CSPRNG entropy)
  return crypto.randomBytes(24).toString("base64url");
}

/**
 * Formats integer-cent savings percentage using BigInt math (one decimal place).
 * Returns "0.0%" when baseline is zero or non-positive.
 */
export function formatSavingsPercent(
  savingsCents: bigint,
  baselineCents: bigint,
): string {
  if (baselineCents <= BigInt(0) || savingsCents <= BigInt(0)) {
    return "0.0%";
  }
  const scaledTenths =
    (savingsCents * BigInt(1000) + baselineCents / BigInt(2)) / baselineCents;
  const whole = scaledTenths / BigInt(10);
  const tenths = scaledTenths % BigInt(10);
  return `${whole.toString()}.${tenths.toString()}%`;
}

function serializeSavingsBreakdown(
  breakdown: OptimizationSavingsBreakdown,
): JsonSavingsBreakdown {
  return {
    downgradeCents: breakdown.downgradeCents.toString(),
    routingCents: breakdown.routingCents.toString(),
    cacheCents: breakdown.cacheCents.toString(),
    batchCents: breakdown.batchCents.toString(),
    combinedCacheBatchCents: breakdown.combinedCacheBatchCents.toString(),
    meterlineCents: breakdown.meterlineCents.toString(),
    downgradeUsd: breakdown.downgradeUsd,
    routingUsd: breakdown.routingUsd,
    cacheUsd: breakdown.cacheUsd,
    batchUsd: breakdown.batchUsd,
    combinedCacheBatchUsd: breakdown.combinedCacheBatchUsd,
    meterlineUsd: breakdown.meterlineUsd,
  };
}

function serializeWarning(warning: OptimizationWarning): JsonOptimizationWarning {
  return {
    code: warning.code,
    message: warning.message,
    ...(warning.workloadId !== undefined ? { workloadId: warning.workloadId } : {}),
    ...(warning.providerId !== undefined ? { providerId: warning.providerId } : {}),
    ...(warning.modelId !== undefined ? { modelId: warning.modelId } : {}),
    ...(warning.sourceCode !== undefined ? { sourceCode: warning.sourceCode } : {}),
  };
}

function serializeWorkloadResult(
  item: WorkloadOptimizationResult,
): JsonWorkloadOptimizationResult {
  const { current, recommended, phaseOutcomes } = item;
  return {
    workloadId: item.workloadId,
    workloadName: item.workloadName,
    monthlyInputTokens: item.monthlyInputTokens.toString(),
    monthlyOutputTokens: item.monthlyOutputTokens.toString(),
    current: {
      providerId: current.providerId,
      modelId: current.modelId,
      modelName: current.modelName,
      ...(current.billingVariantSelection !== undefined
        ? { billingVariantSelection: current.billingVariantSelection }
        : {}),
      monthlyCostCents: current.monthlyCostCents.toString(),
      monthlyCostUsd: current.monthlyCostUsd,
    },
    recommended: {
      providerId: recommended.providerId,
      modelId: recommended.modelId,
      modelName: recommended.modelName,
      ...(recommended.billingVariantSelection !== undefined
        ? { billingVariantSelection: recommended.billingVariantSelection }
        : {}),
      monthlyCostCents: recommended.monthlyCostCents.toString(),
      monthlyCostUsd: recommended.monthlyCostUsd,
      ...(recommended.routedEasyModel !== undefined
        ? {
            routedEasyModel: {
              providerId: recommended.routedEasyModel.providerId,
              modelId: recommended.routedEasyModel.modelId,
              modelName: recommended.routedEasyModel.modelName,
              ...(recommended.routedEasyModel.billingVariantSelection !== undefined
                ? {
                    billingVariantSelection:
                      recommended.routedEasyModel.billingVariantSelection,
                  }
                : {}),
            },
          }
        : {}),
      ...(recommended.easyRequestSharePercent !== undefined
        ? { easyRequestSharePercent: recommended.easyRequestSharePercent }
        : {}),
      ...(recommended.easyRequestVolume !== undefined
        ? { easyRequestVolume: recommended.easyRequestVolume.toString() }
        : {}),
      ...(recommended.hardRequestVolume !== undefined
        ? { hardRequestVolume: recommended.hardRequestVolume.toString() }
        : {}),
      ...(recommended.c4Alternative !== undefined
        ? { c4Alternative: recommended.c4Alternative }
        : {}),
      meterlineApplied: recommended.meterlineApplied,
    },
    postModelSelectionCostCents: item.postModelSelectionCostCents.toString(),
    postModelSelectionCostUsd: item.postModelSelectionCostUsd,
    savingsCents: item.savingsCents.toString(),
    savingsUsd: item.savingsUsd,
    savingsByLever: serializeSavingsBreakdown(item.savingsByLever),
    leversApplied: [...item.leversApplied],
    rationale: item.rationale,
    phaseOutcomes: {
      baseline: {
        status: phaseOutcomes.baseline.status,
        monthlyCostCents: phaseOutcomes.baseline.monthlyCostCents.toString(),
      },
      downgrade: {
        status: phaseOutcomes.downgrade.status,
        candidateCount: phaseOutcomes.downgrade.candidateCount,
        ...(phaseOutcomes.downgrade.selectedCostCents !== undefined
          ? {
              selectedCostCents:
                phaseOutcomes.downgrade.selectedCostCents.toString(),
            }
          : {}),
        ...(phaseOutcomes.downgrade.reason !== undefined
          ? { reason: phaseOutcomes.downgrade.reason }
          : {}),
      },
      routing: {
        status: phaseOutcomes.routing.status,
        ...(phaseOutcomes.routing.easyRequestSharePercent !== undefined
          ? { easyRequestSharePercent: phaseOutcomes.routing.easyRequestSharePercent }
          : {}),
        ...(phaseOutcomes.routing.selectedCostCents !== undefined
          ? {
              selectedCostCents:
                phaseOutcomes.routing.selectedCostCents.toString(),
            }
          : {}),
        ...(phaseOutcomes.routing.reason !== undefined
          ? { reason: phaseOutcomes.routing.reason }
          : {}),
      },
      c4: {
        status: phaseOutcomes.c4.status,
        ...(phaseOutcomes.c4.selectedAlternative !== undefined
          ? { selectedAlternative: phaseOutcomes.c4.selectedAlternative }
          : {}),
        ...(phaseOutcomes.c4.selectedCostCents !== undefined
          ? { selectedCostCents: phaseOutcomes.c4.selectedCostCents.toString() }
          : {}),
        alternatives: phaseOutcomes.c4.alternatives.map((alt) => ({
          alternative: alt.alternative,
          status: alt.status,
          ...(alt.costCents !== undefined ? { costCents: alt.costCents.toString() } : {}),
          ...(alt.reason !== undefined ? { reason: alt.reason } : {}),
        })),
        ...(phaseOutcomes.c4.reason !== undefined
          ? { reason: phaseOutcomes.c4.reason }
          : {}),
      },
      meterline: {
        status: phaseOutcomes.meterline.status,
        eligibleListPriceCents:
          phaseOutcomes.meterline.eligibleListPriceCents.toString(),
        discountCents: phaseOutcomes.meterline.discountCents.toString(),
        ...(phaseOutcomes.meterline.discountedCostCents !== undefined
          ? {
              discountedCostCents:
                phaseOutcomes.meterline.discountedCostCents.toString(),
            }
          : {}),
        ...(phaseOutcomes.meterline.reason !== undefined
          ? { reason: phaseOutcomes.meterline.reason }
          : {}),
      },
    },
    rejections: item.rejections.map((r) => ({
      phase: r.phase,
      code: r.code,
      message: r.message,
      workloadId: r.workloadId,
      ...(r.providerId !== undefined ? { providerId: r.providerId } : {}),
      ...(r.modelId !== undefined ? { modelId: r.modelId } : {}),
      ...(r.evidenceId !== undefined ? { evidenceId: r.evidenceId } : {}),
    })),
    warnings: item.warnings.map(serializeWarning),
  };
}

export const RECOMMENDATION_TRANSPARENCY_NOTE =
  "Only the primary recommendation is displayed because verified evidence for alternative recommendations is not currently available.";

export const PROVISIONAL_ESTIMATE_DISCLAIMER =
  `All figures are deterministic estimates based on submitted workload assumptions and Spendcy's catalogue prices, which are provisional pending provider effective-date verification and independent model-tier evaluation. ${RECOMMENDATION_TRANSPARENCY_NOTE} Actual provider bills may differ with token distribution, caching behavior, service tiers, and pricing updates.`;

/**
 * Converts a successful `optimizeWorkloads` result into a strict, JSON-safe
 * `PublicReportData` snapshot without losing exact integer-cent precision.
 */
export function serializeOptimizationResult(
  data: OptimizationAggregateResult,
  options: {
    meterlineEnabled: boolean;
    generatedAt?: string;
  },
): PublicReportData {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const annualSavingsCents = data.totalSavingsCents * BigInt(12);
  const meterlineApplied = data.appliedLevers.includes(
    "meterline_committed_capacity",
  );

  const unavailablePhaseWarnings: JsonOptimizationWarning[] = [
    {
      code: "c2_downgrade_unavailable",
      message:
        "Model downgrade evaluation (C2) was not executed because no verified capability, quality, and metadata evidence registry is configured on the server.",
    },
    {
      code: "c3_routing_unavailable",
      message:
        "Model routing evaluation (C3) was not executed because no verified routing plans or evidence registries are configured on the server.",
    },
    {
      code: "c4_cache_batch_unavailable",
      message:
        "Prompt caching and batch discount evaluation (C4) was not executed because verified cache/batch forecasts, freshness policies, and context profiles are not configured on the server.",
    },
  ];

  const payload: PublicReportData = {
    schemaVersion: "1.0",
    generatedAt,
    meterlineEnabled: options.meterlineEnabled,
    meterlineApplied,
    baselineMonthlyCostCents: data.baselineMonthlyCostCents.toString(),
    baselineMonthlyCostUsd: data.baselineMonthlyCostUsd,
    postModelSelectionCostCents: data.postModelSelectionCostCents.toString(),
    postModelSelectionCostUsd: data.postModelSelectionCostUsd,
    finalMonthlyCostCents: data.finalMonthlyCostCents.toString(),
    finalMonthlyCostUsd: data.finalMonthlyCostUsd,
    totalSavingsCents: data.totalSavingsCents.toString(),
    totalSavingsUsd: data.totalSavingsUsd,
    annualSavingsCents: annualSavingsCents.toString(),
    annualSavingsUsd: formatUsdFromCents(annualSavingsCents),
    savingsPercent: formatSavingsPercent(
      data.totalSavingsCents,
      data.baselineMonthlyCostCents,
    ),
    monthlyInputTokens: data.monthlyInputTokens.toString(),
    monthlyOutputTokens: data.monthlyOutputTokens.toString(),
    savingsByLever: serializeSavingsBreakdown(data.savingsByLever),
    appliedLevers: [...data.appliedLevers],
    phaseAvailability: {
      baseline: "executed",
      c2Downgrade: "unavailable_missing_evidence_registry",
      c3Routing: "unavailable_missing_evidence_registry",
      c4CacheBatch: "unavailable_missing_evidence_config",
      meterlineCommittedCapacity: meterlineApplied
        ? "applied"
        : options.meterlineEnabled
          ? "enabled_not_applied"
          : "not_enabled",
    },
    workloadResults: data.workloadResults.map(serializeWorkloadResult),
    warnings: [
      ...data.warnings.map(serializeWarning),
      ...unavailablePhaseWarnings,
    ],
    estimateDisclaimer: PROVISIONAL_ESTIMATE_DISCLAIMER,
  };

  // Validate against the strict public schema before persisting or returning.
  return PublicReportDataSchema.parse(payload);
}

export function buildPublicReportUrl(
  slug: string,
  origin?: string,
): { reportUrl: string; shareUrl: string } {
  const reportUrl = `/report/${slug}`;
  const cleanOrigin = origin?.trim().replace(/\/+$/, "") ?? "";
  return {
    reportUrl,
    shareUrl: cleanOrigin ? `${cleanOrigin}${reportUrl}` : reportUrl,
  };
}

export function deriveReportTitle(
  workloads: z.infer<typeof WorkloadCollectionSchema>,
  requestedTitle?: string,
): string {
  if (requestedTitle?.trim()) {
    return requestedTitle.trim().slice(0, 140);
  }
  if (workloads.length === 1) {
    const candidate = `${workloads[0].name} — Cost Report`;
    return candidate.length <= 140 ? candidate : DEFAULT_REPORT_TITLE;
  }
  return `${DEFAULT_REPORT_TITLE} (${workloads.length} workloads)`;
}

export const LEVER_LABELS: Readonly<Record<OptimizationLever, string>> = {
  model_downgrade: "Model downgrade",
  model_routing: "Model routing",
  prompt_caching: "Prompt caching",
  batch_processing: "Batch processing",
  combined_cache_batch: "Combined cache & batch",
  meterline_committed_capacity: "Meterline committed capacity (20%)",
};
