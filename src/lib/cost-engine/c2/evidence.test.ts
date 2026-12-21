import { describe, expect, it } from "vitest";
import { resolveTaskCapabilityEvidence } from "@/lib/cost-engine/c2/evidence";
import { resolveTaskQualityEvidence } from "@/lib/cost-engine/c2/quality-evidence";
import { TaskCapabilityEvidenceSchema } from "@/lib/cost-engine/c2/schemas";

const policy = {
  evaluationMaxAgeDays: 365,
  verificationMaxAgeDays: 30,
};

describe("C2 capability evidence", () => {
  it("accepts capability evidence exactly at the verification-age boundary", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-boundary-fresh",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-11-18",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.status).toBe("verified");
  });

  it("marks capability evidence stale one day beyond the verification-age boundary", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-boundary-stale",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-11-17",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.status).toBe("stale");
  });

  it("accepts a valid HTTPS capability evidence URL", () => {
    const parsed = TaskCapabilityEvidenceSchema.safeParse({
      evidenceId: "cap-url-valid",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      status: "verified",
      sourceUrl: "https://developers.openai.com/api/docs",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [],
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const resolution = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [parsed.data],
      },
    });
    expect(resolution.status).toBe("verified");
  });

  it("rejects an HTTP capability evidence URL", () => {
    const parsed = TaskCapabilityEvidenceSchema.safeParse({
      evidenceId: "cap-url-http",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      status: "verified",
      sourceUrl: "http://developers.openai.com/api/docs",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a malformed capability evidence URL", () => {
    const parsed = TaskCapabilityEvidenceSchema.safeParse({
      evidenceId: "cap-url-malformed",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      status: "verified",
      sourceUrl: "not a url",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an empty capability evidence URL", () => {
    const parsed = TaskCapabilityEvidenceSchema.safeParse({
      evidenceId: "cap-url-empty",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      status: "verified",
      sourceUrl: "",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects a missing capability evidence URL", () => {
    const parsed = TaskCapabilityEvidenceSchema.safeParse({
      evidenceId: "cap-url-missing",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      status: "verified",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [],
    });
    expect(parsed.success).toBe(false);
  });

  it("resolves fresh verified supported evidence", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-1",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-12-01",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.status).toBe("verified");
  });

  it("rejects verified unsupported evidence", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-1",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-12-01",
          reviewer: "QA",
          taskCapabilitySupported: false,
          limitations: ["Unsupported"],
        }],
      },
    });
    expect(result.status).toBe("unverified");
  });

  it("returns missing for absent evidence", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: { getCapabilityEvidence: () => [] },
    });
    expect(result.status).toBe("missing");
  });

  it("marks provisional evidence provisionally", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-1",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "provisional",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-12-01",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.status).toBe("provisional");
  });

  it("marks stale evidence stale", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-1",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2025-01-01",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.status).toBe("stale");
  });

  it("detects conflicting verified capability evidence", () => {
    const base = {
      evidenceId: "cap",
      providerId: "openai" as const,
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat" as const,
      status: "verified" as const,
      sourceUrl: "https://developers.openai.com/api/docs",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      limitations: [] as string[],
    };
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [
          { ...base, evidenceId: "cap-1", taskCapabilitySupported: true },
          { ...base, evidenceId: "cap-2", taskCapabilitySupported: false },
        ],
      },
    });
    expect(result.status).toBe("conflicting");
  });

  it("rejects duplicate evidence IDs", () => {
    const record = {
      evidenceId: "cap-1",
      providerId: "openai" as const,
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat" as const,
      status: "verified" as const,
      sourceUrl: "https://developers.openai.com/api/docs",
      verificationDate: "2026-12-01",
      reviewer: "QA",
      taskCapabilitySupported: true,
      limitations: [] as string[],
    };
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [record, record],
      },
    });
    expect(result.error?.code).toBe("invalid_evidence_record");
  });

  it("rejects future verification dates", () => {
    const result = resolveTaskCapabilityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      registry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-1",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "verified",
          sourceUrl: "https://developers.openai.com/api/docs",
          verificationDate: "2026-12-19",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    });
    expect(result.error?.code).toBe("invalid_evidence_date");
  });
});

describe("C2 quality evidence", () => {
  const qualityRecord = {
    evidenceId: "quality-1",
    providerId: "openai" as const,
    modelId: "gpt-6.3-astra",
    modelVersion: "2026-12",
    taskType: "chat" as const,
    status: "verified" as const,
    sourceKind: "independent_benchmark" as const,
    benchmarkOrEvaluationName: "Benchmark",
    datasetName: "Dataset",
    datasetVersion: "1",
    methodology: "Test",
    harnessName: "Harness",
    harnessVersion: "1",
    metricName: "Accuracy",
    measuredScore: "0.82",
    acceptanceThreshold: "0.80",
    thresholdDirection: "higher" as const,
    sourceUrl: "https://example.com/evidence",
    evaluationDate: "2026-12-01",
    verificationDate: "2026-12-02",
    reviewer: "QA",
    limitations: [],
    qualityRequirementsSupported: ["good_enough"] as const,
  };

  it("accepts quality evidence exactly at the evaluation-age boundary", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          evidenceId: "quality-eval-boundary-fresh",
          evaluationDate: "2025-12-18",
          verificationDate: "2026-12-01",
        }],
      },
    });
    expect(result.status).toBe("verified");
  });

  it("marks quality evidence stale one day beyond the evaluation-age boundary", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          evidenceId: "quality-eval-boundary-stale",
          evaluationDate: "2025-12-17",
          verificationDate: "2026-12-01",
        }],
      },
    });
    expect(result.status).toBe("stale");
  });

  it("resolves fresh verified passing quality evidence", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: { getQualityEvidence: () => [qualityRecord] },
    });
    expect(result.status).toBe("verified");
  });

  it("rejects threshold failure", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          measuredScore: "0.79",
        }],
      },
    });
    expect(result.status).toBe("unverified");
  });

  it("supports lower-is-better threshold", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          measuredScore: "0.10",
          acceptanceThreshold: "0.20",
          thresholdDirection: "lower",
        }],
      },
    });
    expect(result.status).toBe("verified");
  });

  it("detects comparable conflicting quality evidence", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [
          qualityRecord,
          {
            ...qualityRecord,
            evidenceId: "quality-2",
            measuredScore: "0.79",
          },
        ],
      },
    });
    expect(result.status).toBe("conflicting");
  });

  it("retains different benchmark evidence without conflict", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [
          qualityRecord,
          {
            ...qualityRecord,
            evidenceId: "quality-2",
            benchmarkOrEvaluationName: "OtherBenchmark",
            measuredScore: "0.79",
          },
        ],
      },
    });
    expect(result.status).toBe("verified");
  });

  it("marks stale evidence stale", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          evaluationDate: "2025-01-01",
          verificationDate: "2025-01-02",
        }],
      },
    });
    expect(result.status).toBe("stale");
  });

  it("rejects future and invalid quality dates", () => {
    for (const changes of [
      { evaluationDate: "2026-12-19" },
      { evaluationDate: "2026-02-30" },
      { verificationDate: "2026-12-19" },
    ]) {
      const result = resolveTaskQualityEvidence({
        asOfDate: "2026-12-18",
        policy,
        providerId: "openai",
        modelId: "gpt-6.3-astra",
        modelVersion: "2026-12",
        taskType: "chat",
        qualityRequirement: "good_enough",
        registry: {
          getQualityEvidence: () => [{
            ...qualityRecord,
            ...changes,
          }],
        },
      });
      expect(result.error?.code).toMatch(
        /^invalid_evidence_(record|date)$/,
      );
    }
  });

  it("rejects missing evidence", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: { getQualityEvidence: () => [] },
    });
    expect(result.status).toBe("missing");
  });

  it("rejects duplicate evidence IDs", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [qualityRecord, qualityRecord],
      },
    });
    expect(result.error?.code).toBe("invalid_evidence_record");
  });

  it("rejects provider documentation as quality evidence", () => {
    const result = resolveTaskQualityEvidence({
      asOfDate: "2026-12-18",
      policy,
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      modelVersion: "2026-12",
      taskType: "chat",
      qualityRequirement: "good_enough",
      registry: {
        getQualityEvidence: () => [{
          ...qualityRecord,
          sourceKind: "provider_documentation" as never,
        }],
      },
    });
    expect(result.error?.code).toBe("invalid_evidence_record");
  });
});
