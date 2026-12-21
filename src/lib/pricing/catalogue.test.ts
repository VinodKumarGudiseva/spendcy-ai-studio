import { describe, expect, it } from "vitest";
import type { AIModel } from "@/lib/domain/types";
import { MODEL_CATALOGUE } from "@/lib/pricing/models";
import {
  CATALOGUE_VALIDATION,
  MODEL_REGISTRY,
} from "@/lib/pricing/pricing-registry";
import {
  ModelCatalogueSchema,
  validateModelCatalogue,
} from "@/lib/pricing/catalogue-validation";

const cloneModel = (model: AIModel, overrides: Partial<AIModel>): AIModel =>
  ({
    ...model,
    ...overrides,
  });

describe("model catalogue", () => {
  it("rejects duplicate provider-qualified model IDs", () => {
    const first = MODEL_CATALOGUE[0];
    const duplicate = cloneModel(first, { name: "Duplicate record" });
    const result = ModelCatalogueSchema.safeParse([
      first,
      duplicate,
    ]);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            message: "Provider-qualified model IDs must be unique.",
          }),
        ]),
      );
    }
  });

  it("excludes retired aliases from stable eligibility", () => {
    expect(MODEL_CATALOGUE.some((model) => model.id === "deepseek-v4-flash")).toBe(
      false,
    );

    const result = validateModelCatalogue(MODEL_CATALOGUE);
    expect(result.stableCounts.deepseek.total).toBe(2);
  });

  it("excludes preview models from stable eligibility", () => {
    expect(
      MODEL_CATALOGUE.some(
        (model) => model.id === "mistral-5-nano" &&
          model.lifecycleStatus === "preview",
      ),
    ).toBe(true);
    expect(
      MODEL_CATALOGUE.some(
        (model) => model.id === "openai/gpt-oss-safeguard-20b" &&
          model.lifecycleStatus === "preview",
      ),
    ).toBe(true);

    const result = validateModelCatalogue(MODEL_CATALOGUE);
    expect(result.stableCounts.mistral.total).toBe(3);
    expect(result.stableCounts.groq.total).toBe(2);
  });

  it("does not treat missing optional prices as zero", () => {
    const mistralSmall = MODEL_CATALOGUE.find(
      (model) => model.id === "mistral-small-4",
    );

    expect(mistralSmall).toBeDefined();
    expect(mistralSmall?.pricing.cachedInputPerMillionTokens).toBeUndefined();
    expect(mistralSmall?.pricing.batchInputPerMillionTokens).toBeUndefined();
    expect(mistralSmall?.pricing.batchOutputPerMillionTokens).toBeUndefined();
  });

  it("rejects verified status with unavailable effective provenance", () => {
    const model = cloneModel(MODEL_CATALOGUE[0], {
      verificationStatus: "verified",
      tierEvidenceStatus: "verified",
    });
    const result = ModelCatalogueSchema.safeParse([model]);

    expect(result.success).toBe(false);
  });

  it("rejects verified tier status without evidence", () => {
    const model = cloneModel(MODEL_CATALOGUE[0], {
      verificationStatus: "verified",
      tierEvidenceStatus: "unverified",
      pricing: {
        ...MODEL_CATALOGUE[0].pricing,
        effectiveAt: "2026-12-18",
        providerEffectiveAt: "2026-12-18",
        priceCheckedAt: "2026-12-18",
      },
    });
    const result = ModelCatalogueSchema.safeParse([model]);

    expect(result.success).toBe(false);
  });

  it("has the pricing registry invoke catalogue validation", () => {
    expect(MODEL_REGISTRY).toBe(MODEL_CATALOGUE);

    const directlyValidated = validateModelCatalogue(MODEL_CATALOGUE);
    expect(CATALOGUE_VALIDATION).toEqual(directlyValidated);
  });

  it("reports accurate stable counts for every provider", () => {
    const result = validateModelCatalogue(MODEL_CATALOGUE);

    expect(result.stableCounts.openai.total).toBe(3);
    expect(result.stableCounts.anthropic.total).toBe(3);
    expect(result.stableCounts["google-gemini"].total).toBe(3);
    expect(result.stableCounts.mistral.total).toBe(3);
    expect(result.stableCounts.deepseek.total).toBe(2);
    expect(result.stableCounts.groq.total).toBe(2);
    expect(result.stableCounts.together.total).toBe(3);
  });

  it("does not let a DeepSeek retired alias inflate its count", () => {
    const result = validateModelCatalogue(MODEL_CATALOGUE);

    expect(result.stableCounts.deepseek.total).toBe(2);
    expect(
      result.shortfalls.some((shortfall) =>
        shortfall.startsWith("deepseek:"),
      ),
    ).toBe(true);
  });

  it("reports provider shortfalls clearly without crashing", () => {
    const result = validateModelCatalogue(MODEL_CATALOGUE);

    expect(result.valid).toBe(false);
    expect(result.shortfalls).toContain(
      "deepseek: 2/3 stable, active, publicly priced models; missing 1",
    );
    expect(result.shortfalls).toContain(
      "groq: 2/3 stable, active, publicly priced models; missing 1",
    );
  });

  it("rejects positive-price records when standard output is missing or invalid", () => {
    const model = MODEL_CATALOGUE[0];
    const invalidOutput = cloneModel(model, {
      pricing: {
        ...model.pricing,
        outputPerMillionTokens: 0,
      },
    });

    expect(ModelCatalogueSchema.safeParse([invalidOutput]).success).toBe(false);
  });
});
