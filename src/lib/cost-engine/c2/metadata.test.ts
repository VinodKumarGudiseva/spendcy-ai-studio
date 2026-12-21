import { describe, expect, it } from "vitest";
import { resolveModelMetadata } from "@/lib/cost-engine/c2/metadata";

const record = {
  providerId: "openai" as const,
  modelId: "gpt-6.3-astra",
  modelVersion: "2026-12",
  contextWindowTokens: 272000,
  maxOutputTokens: 65536,
  metadataSourceUrl: "https://developers.openai.com/api/docs/pricing",
  verificationDate: "2026-12-01",
  reviewer: "QA",
};

describe("C2 model metadata resolution", () => {
  it("resolves exact matching metadata", () => {
    const result = resolveModelMetadata(
      { getMetadata: () => record },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.status).toBe("resolved");
    expect(result.metadata?.modelVersion).toBe("2026-12");
  });

  it("returns missing when metadata is absent", () => {
    const result = resolveModelMetadata(
      { getMetadata: () => undefined },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.status).toBe("missing");
    expect(result.warnings[0]?.code).toBe("model_metadata_missing");
  });

  it("rejects mismatched provider/model identity", () => {
    const result = resolveModelMetadata(
      { getMetadata: () => record },
      "anthropic",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.status).toBe("missing");
  });

  it("rejects missing model version", () => {
    const result = resolveModelMetadata(
      {
        getMetadata: () => ({
          ...record,
          modelVersion: "",
        }),
      },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.status).toBe("missing");
  });

  it("rejects invalid, zero, or negative context/output limits", () => {
    for (const changes of [
      { contextWindowTokens: 0 },
      { contextWindowTokens: -1 },
      { maxOutputTokens: 0 },
      { maxOutputTokens: -1 },
    ]) {
      const result = resolveModelMetadata(
        {
          getMetadata: () => ({
            ...record,
            ...changes,
          }),
        },
        "openai",
        "gpt-6.3-astra",
        "2026-12-18",
        { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
      );
      expect(result.status).toBe("missing");
    }
  });

  it("rejects future verification dates", () => {
    const result = resolveModelMetadata(
      {
        getMetadata: () => ({
          ...record,
          verificationDate: "2026-12-19",
        }),
      },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.error?.code).toBe("invalid_evidence_record");
  });

  it("emits age-unclassified warning without affecting eligibility", () => {
    const result = resolveModelMetadata(
      {
        getMetadata: () => ({
          ...record,
          verificationDate: "2026-01-01",
        }),
      },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: 365, verificationMaxAgeDays: 30 },
    );
    expect(result.status).toBe("resolved");
    expect(result.warnings[0]?.code).toBe(
      "metadata_verification_age_unclassified",
    );
  });

  it("rejects invalid freshness policy", () => {
    const result = resolveModelMetadata(
      { getMetadata: () => record },
      "openai",
      "gpt-6.3-astra",
      "2026-12-18",
      { evaluationMaxAgeDays: -1, verificationMaxAgeDays: 30 },
    );
    expect(result.error?.code).toBe("invalid_freshness_policy");
  });
});
