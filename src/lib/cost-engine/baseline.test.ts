import { describe, expect, it } from "vitest";
import type { AIModel, WorkloadLine } from "@/lib/domain/types";
import { MODEL_CATALOGUE } from "@/lib/pricing/models";
import {
  calculateBaselineCost,
  calculateBaselineLine,
} from "@/lib/cost-engine/baseline";
import {
  formatUsdFromCents,
  parseSupportedCataloguePrice,
  roundUsdToCents,
} from "@/lib/cost-engine/decimal";
import { resolveStandardBillingVariant } from "@/lib/cost-engine/billing-resolution";
import {
  DocumentedZeroPricingEvidenceSchema,
  ModelPricingVariantSchema,
} from "@/lib/validation/workloads";

const openAIModel = MODEL_CATALOGUE.find(
  (model) => model.providerId === "openai" && model.id === "gpt-6.3-astra",
) as AIModel;

const workload = (
  overrides: Partial<WorkloadLine> = {},
): WorkloadLine => ({
  id: "support-chat",
  name: "Support chat",
  providerId: "openai",
  modelId: "gpt-6.3-astra",
  monthlyRequestVolume: 100_000,
  averageInputTokensPerRequest: 1_500,
  averageOutputTokensPerRequest: 300,
  taskType: "chat",
  qualityRequirement: "good_enough",
  repeatedInputPrefixSharePercent: 40,
  batchEligibleSharePercent: 25,
  canWaitUpTo24hSharePercent: 0,
  ...overrides,
});

describe("Phase C1 baseline cost engine", () => {
  it("calculates normal input and output costs", () => {
    const result = calculateBaselineCost({ workloads: [workload()] });
    expect(result.status).toBe("success");
    if (result.status !== "success") return;

    expect(result.data.monthlyInputTokens).toBe(BigInt("150000000"));
    expect(result.data.monthlyOutputTokens).toBe(BigInt("30000000"));
    expect(result.data.inputCostCents).toBe(BigInt("120000"));
    expect(result.data.outputCostCents).toBe(BigInt("120000"));
    expect(result.data.monthlyCostCents).toBe(BigInt("240000"));
  });

  it("aggregates multiple workload lines", () => {
    const second = workload({
      id: "classification",
      name: "Classification",
      monthlyRequestVolume: 50_000,
      averageInputTokensPerRequest: 500,
      averageOutputTokensPerRequest: 100,
    });
    const result = calculateBaselineCost({
      workloads: [workload(), second],
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.data.monthlyCostCents).toBe(
      result.data.lineResults.reduce(
        (total, line) => total + line.monthlyCostCents,
        BigInt(0),
      ),
    );
  });

  it("allows zero output tokens", () => {
    const result = calculateBaselineCost({
      workloads: [
        workload({
          averageOutputTokensPerRequest: 0,
        }),
      ],
    });
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.data.outputCostCents).toBe(BigInt(0));
  });

  it("rejects missing input and output prices", () => {
    const missingInput = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: undefined,
      },
    } as unknown as AIModel;

    const inputLine = workload();
    expect(
      calculateBaselineLine(inputLine, missingInput, undefined),
    ).toMatchObject({ code: "missing_input_price" });

    const missingOutput = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        outputPerMillionTokens: undefined,
      },
    } as unknown as AIModel;
    expect(
      calculateBaselineLine(inputLine, missingOutput, undefined),
    ).toMatchObject({ code: "missing_output_price" });
  });

  it("rejects invalid and inactive models", () => {
    const missing = calculateBaselineCost({
      workloads: [workload({ modelId: "missing-model" })],
    });
    expect(missing.status).toBe("error");

    const preview = {
      ...openAIModel,
      lifecycleStatus: "preview",
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), preview, undefined),
    ).toMatchObject({ code: "inactive_model" });

    const deprecated = {
      ...openAIModel,
      lifecycleStatus: "deprecated",
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), deprecated, undefined),
    ).toMatchObject({ code: "inactive_model" });
  });

  it("rejects unverified pricing", () => {
    const unverified = {
      ...openAIModel,
      verificationStatus: "unverified",
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), unverified, undefined),
    ).toMatchObject({ code: "unverified_price" });
  });

  it("validates official HTTPS zero-pricing evidence", () => {
    expect(
      DocumentedZeroPricingEvidenceSchema.safeParse({
        providerId: "openai",
        appliesTo: ["inputPerMillionTokens"],
        sourceUrl: "https://example.com/pricing",
        effectiveAt: "2026-01-01",
        lastVerifiedAt: "2026-12-18",
        description: "Documented free input tokens.",
      }).success,
    ).toBe(false);

    expect(
      DocumentedZeroPricingEvidenceSchema.safeParse({
        providerId: "openai",
        appliesTo: ["inputPerMillionTokens"],
        sourceUrl: "http://developers.openai.com/api/docs/pricing",
        effectiveAt: "2026-01-01",
        lastVerifiedAt: "2026-12-18",
        description: "Documented free input tokens.",
      }).success,
    ).toBe(false);

    expect(
      DocumentedZeroPricingEvidenceSchema.safeParse({
        providerId: "openai",
        appliesTo: ["inputPerMillionTokens"],
        sourceUrl: "https://developers.openai.com/api/docs/pricing",
        effectiveAt: "unavailable",
        lastVerifiedAt: "2026-12-18",
        description: "Documented free input tokens.",
      }).success,
    ).toBe(true);

    expect(
      DocumentedZeroPricingEvidenceSchema.safeParse({
        providerId: "openai",
        appliesTo: ["inputPerMillionTokens"],
        sourceUrl: "https://developers.openai.com/api/docs/pricing",
        effectiveAt: "2026-02-30",
        lastVerifiedAt: "2026-12-18",
        description: "Documented free input tokens.",
      }).success,
    ).toBe(false);

    expect(
      DocumentedZeroPricingEvidenceSchema.safeParse({
        providerId: "openai",
        appliesTo: ["inputPerMillionTokens"],
        sourceUrl: "https://developers.openai.com/api/docs/pricing",
        effectiveAt: "2026-01-01",
        lastVerifiedAt: "2026-99-99",
        description: "Documented free input tokens.",
      }).success,
    ).toBe(false);
  });

  it("rejects malformed, negative, NaN and infinite prices", () => {
    const malformedModel = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: "invalid" as unknown as number,
      },
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), malformedModel, undefined),
    ).toMatchObject({ code: "malformed_input_price" });

    const negativeModel = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: -1,
      },
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), negativeModel, undefined),
    ).toMatchObject({ code: "negative_input_price" });

    for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const model = {
        ...openAIModel,
        pricing: {
          ...openAIModel.pricing,
          inputPerMillionTokens: value,
        },
      } as AIModel;
      expect(
        calculateBaselineLine(workload(), model, undefined),
      ).toMatchObject({
        code: value !== value
          ? "malformed_input_price"
          : "non_finite_input_price",
      });
    }
  });

  it("accepts zero only with matching evidence and rejects missing evidence", () => {
    const evidence = [{
      providerId: "openai" as const,
      appliesTo: ["inputPerMillionTokens" as const],
      sourceUrl: "https://developers.openai.com/api/docs/pricing",
      effectiveAt: "2026-01-01" as const,
      lastVerifiedAt: "2026-12-18",
      description: "Documented free input.",
    }];
    const zeroWithEvidence = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: 0,
        documentedZeroPricingEvidence: evidence,
      },
    } as AIModel;
    const withEvidenceResult = calculateBaselineLine(
      workload(),
      zeroWithEvidence,
      undefined,
    );
    expect(withEvidenceResult).not.toHaveProperty("code");
    if ("code" in withEvidenceResult) return;
    expect(withEvidenceResult.inputCostCents).toBe(BigInt(0));
    expect(withEvidenceResult.outputCostCents).toBe(BigInt(120000));
    expect(withEvidenceResult.monthlyCostCents).toBe(BigInt(120000));

    const zeroWithoutEvidence = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: 0,
      },
    } as AIModel;
    expect(
      calculateBaselineLine(workload(), zeroWithoutEvidence, undefined),
    ).toMatchObject({ code: "missing_zero_pricing_evidence" });
  });

  it("rejects invalid, direct and invalid-selection workload inputs", () => {
    expect(
      calculateBaselineLine(
        { ...workload(), monthlyRequestVolume: -1 },
        openAIModel,
        undefined,
      ),
    ).toMatchObject({ code: "invalid_workload" });

    expect(
      calculateBaselineLine(
        { ...workload(), averageOutputTokensPerRequest: -1 },
        openAIModel,
        undefined,
      ),
    ).toMatchObject({ code: "invalid_workload" });

    expect(
      calculateBaselineLine(
        workload(),
        openAIModel,
        {
          modelId: openAIModel.id,
          providerId: openAIModel.providerId,
          label: "standard",
          region: "unexpected",
        },
      ),
    ).toMatchObject({ code: "billing_variant_extra_dimension" });
  });

  it("rejects variants that require a missing, extra or ambiguous selection", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "standard",
            region: "us",
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
          {
            label: "standard",
            region: "eu",
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    expect(
      resolveStandardBillingVariant(synthetic, undefined),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_selection_required" },
    });

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "standard",
      }),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_missing_dimension" },
    });

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "standard",
        region: "us",
        serviceTier: "unexpected",
      }),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_extra_dimension" },
    });
  });

  it("matches same-label variants by region and context bounds inclusively", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "standard",
            region: "us",
            contextLengthMinTokens: 0,
            contextLengthMaxTokens: 100_000,
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
          {
            label: "standard",
            region: "eu",
            contextLengthMinTokens: 100_001,
            inputPerMillionTokens: 1.5,
            outputPerMillionTokens: 3,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    const result = resolveStandardBillingVariant(synthetic, {
      modelId: synthetic.id,
      providerId: synthetic.providerId,
      label: "standard",
      region: "us",
      contextLengthTokens: 100_000,
    });
    expect(result.status).toBe("resolved");
  });

  it("matches same-label variants by service tier", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "tiered",
            serviceTier: "standard",
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
          {
            label: "tiered",
            serviceTier: "priority",
            inputPerMillionTokens: 2,
            outputPerMillionTokens: 4,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "tiered",
        serviceTier: "priority",
      }),
    ).toMatchObject({ status: "resolved" });
  });

  it("rejects overlapping same-label variants", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "standard",
            region: "us",
            contextLengthMinTokens: 0,
            contextLengthMaxTokens: 100_000,
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
          {
            label: "standard",
            region: "us",
            contextLengthMinTokens: 100_000,
            contextLengthMaxTokens: 200_000,
            inputPerMillionTokens: 1.5,
            outputPerMillionTokens: 3,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "standard",
        region: "us",
        contextLengthTokens: 100_000,
      }),
    ).toMatchObject({ status: "error", error: { code: "billing_variant_ambiguous" } });
  });

  it("rejects missing and extra condition and peak dimensions exactly", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "scheduled",
            peakOrOffPeak: "off-peak",
            condition: "cached",
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "scheduled",
      }),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_missing_dimension" },
    });

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "scheduled",
        peakOrOffPeak: "off-peak",
        condition: "cached",
        region: "unexpected",
      }),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_extra_dimension" },
    });
  });

  it("rejects impossible ModelPricingVariant verification dates", () => {
    expect(
      ModelPricingVariantSchema.safeParse({
        label: "standard",
        inputPerMillionTokens: 1,
        outputPerMillionTokens: 2,
        effectiveAt: "2026-01-01",
        lastVerifiedAt: "2026-02-30",
        sourceUrl: "https://developers.openai.com/api/docs/pricing",
      }).success,
    ).toBe(false);
  });

  it("matches peak/off-peak and condition variant dimensions", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        billingVariants: [
          {
            label: "scheduled",
            peakOrOffPeak: "off-peak",
            condition: "cached",
            inputPerMillionTokens: 1,
            outputPerMillionTokens: 2,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
          {
            label: "scheduled",
            peakOrOffPeak: "peak",
            condition: "standard",
            inputPerMillionTokens: 2,
            outputPerMillionTokens: 4,
            effectiveAt: "2026-01-01",
            lastVerifiedAt: "2026-12-18",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
          },
        ],
      },
    } as AIModel;

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "scheduled",
        peakOrOffPeak: "off-peak",
        condition: "cached",
      }),
    ).toMatchObject({ status: "resolved" });

    expect(
      resolveStandardBillingVariant(synthetic, {
        modelId: synthetic.id,
        providerId: synthetic.providerId,
        label: "scheduled",
        peakOrOffPeak: "peak",
        condition: "cached",
      }),
    ).toMatchObject({
      status: "error",
      error: { code: "billing_variant_missing_dimension" },
    });
  });

  it("rejects unused and duplicate billing selections", () => {
    const unused = calculateBaselineCost({
      workloads: [workload()],
      billingVariantSelections: [{
        modelId: "missing-model",
        providerId: "openai",
        label: "standard",
      }],
    });
    expect(unused).toMatchObject({
      status: "error",
      errors: expect.arrayContaining([
        expect.objectContaining({ code: "billing_variant_not_found" }),
      ]),
    });

    const duplicate = calculateBaselineCost({
      workloads: [workload()],
      billingVariantSelections: [
        {
          modelId: "gpt-6.3-astra",
          providerId: "openai",
          label: "standard",
        },
        {
          modelId: "gpt-6.3-astra",
          providerId: "openai",
          label: "standard",
        },
      ],
    });
    expect(duplicate).toMatchObject({
      status: "error",
      errors: expect.arrayContaining([
        expect.objectContaining({ code: "billing_variant_duplicate" }),
      ]),
    });
  });

  it("rejects unsupported precision and handles ROUND_HALF_UP boundaries", () => {
    expect(
      parseSupportedCataloguePrice(
        0.00001,
        undefined,
        "openai",
        "inputPerMillionTokens",
      ),
    ).toMatchObject({ code: "unsupported_price_precision" });

    const price = parseSupportedCataloguePrice(
      0.005,
      undefined,
      "openai",
      "inputPerMillionTokens",
    );
    expect("numerator" in price).toBe(true);
    if (!("numerator" in price)) return;
    expect(roundUsdToCents(BigInt(1_000_000), price)).toBe(BigInt(1));
  });

  it("reconciles independent line rounding and aggregate cents", () => {
    const synthetic = {
      ...openAIModel,
      pricing: {
        ...openAIModel.pricing,
        inputPerMillionTokens: 0.005,
        outputPerMillionTokens: 0.005,
      },
    } as AIModel;

    const line = calculateBaselineLine(
      workload({
        monthlyRequestVolume: 1,
        averageInputTokensPerRequest: 1_000_000,
        averageOutputTokensPerRequest: 1_000_000,
      }),
      synthetic,
      undefined,
    );
    expect("code" in line).toBe(false);
    if ("code" in line) return;
    expect(line.inputCostCents).toBe(BigInt(1));
    expect(line.outputCostCents).toBe(BigInt(1));
    expect(line.monthlyCostCents).toBe(BigInt(2));
  });

  it("formats cents exactly", () => {
    expect(formatUsdFromCents(BigInt("240000"))).toBe("$2400.00");
  });

  it("supports large token volumes without integer overflow", () => {
    const result = calculateBaselineCost({
      workloads: [
        workload({
          monthlyRequestVolume: 1_000_000_000,
          averageInputTokensPerRequest: 10_000_000,
          averageOutputTokensPerRequest: 10_000_000,
        }),
      ],
    });
    expect(result.status).toBe("success");
  });

  it("returns provisional pricing warnings and unverified suitability warnings", () => {
    const result = calculateBaselineCost({
      workloads: [workload()],
    });
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.data.warnings).toEqual(
  expect.arrayContaining([
    expect.objectContaining({
      code: "unavailable_provider_effective_date",
    }),
    expect.objectContaining({
      code: "unverified_task_suitability",
    }),
  ]),
);
  });
});
