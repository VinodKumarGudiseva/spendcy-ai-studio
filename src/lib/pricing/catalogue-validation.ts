import { z } from "zod";
import { AIModelSchema } from "@/lib/validation/workloads";
import type { AIModel, AIProviderId, ModelTier } from "@/lib/domain/types";
import { PROVIDERS } from "@/lib/pricing/providers";

export const ModelCatalogueSchema = z
  .array(AIModelSchema)
  .min(1)
  .superRefine((catalogue, context) => {
    const seenIds = new Map<string, number>();

    catalogue.forEach((model, index) => {
      const qualifiedId = `${model.providerId}:${model.id}`;

      if (seenIds.has(qualifiedId)) {
        context.addIssue({
          code: "custom",
          message: "Provider-qualified model IDs must be unique.",
          path: [index, "id"],
        });
      } else {
        seenIds.set(qualifiedId, index);
      }

      if (model.verificationStatus === "verified") {
        if (
          model.pricing.effectiveAt === "unavailable" ||
          model.pricing.providerEffectiveAt === "unavailable" ||
          !model.pricing.providerEffectiveAt
        ) {
          context.addIssue({
            code: "custom",
            message:
              "Verified models require a provider-documented effective date.",
            path: [index, "pricing", "effectiveAt"],
          });
        }

        if (model.tierEvidenceStatus !== "verified") {
          context.addIssue({
            code: "custom",
            message:
              "Verified tier assignments require verified provider and task evidence.",
            path: [index, "tierEvidenceStatus"],
          });
        }
      }

      if (
        model.lifecycleStatus === "deprecated" &&
        model.verificationStatus === "verified"
      ) {
        context.addIssue({
          code: "custom",
          message: "Deprecated models cannot be marked verified.",
          path: [index, "verificationStatus"],
        });
      }

      if (
        model.lifecycleStatus === "preview" &&
        model.verificationStatus === "verified"
      ) {
        context.addIssue({
          code: "custom",
          message: "Preview models cannot be marked verified for stable use.",
          path: [index, "verificationStatus"],
        });
      }
    });
  });

export type ModelCatalogueInput = z.infer<typeof ModelCatalogueSchema>;

export interface StableModelCounts {
  total: number;
  tiers: Record<ModelTier, number>;
}

export interface CatalogueValidationResult {
  valid: boolean;
  issues: string[];
  shortfalls: string[];
  stableCounts: Record<AIProviderId, StableModelCounts>;
}

export function validateModelCatalogue(
  catalogue: ReadonlyArray<AIModel>,
): CatalogueValidationResult {
  const parsed = ModelCatalogueSchema.safeParse(catalogue);
  const issues =
    parsed.success
      ? []
      : parsed.error.issues.map((issue) =>
          `${issue.path.join(".") || "catalogue"}: ${issue.message}`,
        );

  const tiers: ModelTier[] = ["flagship", "mid-tier", "economical"];
  const stableCounts = {} as Record<AIProviderId, StableModelCounts>;
  const shortfalls: string[] = [];

  for (const provider of PROVIDERS) {
    const eligible = catalogue.filter(
      (model) =>
        model.providerId === provider.id &&
        model.lifecycleStatus === "active" &&
        model.pricing.inputPerMillionTokens > 0 &&
        model.pricing.outputPerMillionTokens > 0 &&
        model.pricing.sourceUrl.length > 0,
    );

    const tierCounts = Object.fromEntries(
      tiers.map((tier) => [
        tier,
        eligible.filter((model) => model.tier === tier).length,
      ]),
    ) as Record<ModelTier, number>;

    stableCounts[provider.id] = {
      total: eligible.length,
      tiers: tierCounts,
    };

    if (eligible.length < 3) {
      shortfalls.push(
        `${provider.id}: ${eligible.length}/3 stable, active, publicly priced models; missing ${3 - eligible.length}`,
      );
    }

    for (const tier of tiers) {
      if (tierCounts[tier] < 1) {
        shortfalls.push(
          `${provider.id}: missing a stable ${tier} model`,
        );
      }
    }
  }

  return {
    valid: parsed.success && issues.length === 0 && shortfalls.length === 0,
    issues,
    shortfalls,
    stableCounts,
  };
}
