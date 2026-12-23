import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AIModel,
  WorkloadLine,
} from "@/lib/domain/types";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";
import type { BaselineAggregateResult } from "@/lib/cost-engine/types";
import { MODEL_CATALOGUE } from "@/lib/pricing/models";
import type {
  DowngradeModelMetadataRecord,
  TaskCapabilityEvidence,
  TaskQualityEvidence,
} from "@/lib/cost-engine/c2/types";
import {
  evaluateDowngradeCandidate,
  type Phase2CandidateEvaluationInput,
} from "@/lib/cost-engine/c2/candidate";

const registryHarness = vi.hoisted(() => ({
  models: [] as AIModel[],
}));

vi.mock("@/lib/pricing/pricing-registry", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/pricing/pricing-registry")
  >("@/lib/pricing/pricing-registry");
  return {
    ...actual,
    MODEL_REGISTRY: registryHarness.models,
  };
});

const asOfDate = "2026-12-18";
const policy = {
  evaluationMaxAgeDays: 365,
  verificationMaxAgeDays: 30,
};

beforeEach(() => {
  registryHarness.models.splice(0, registryHarness.models.length, ...MODEL_CATALOGUE);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const targetWorkload = (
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

const candidateMetadata = (
  overrides: Partial<DowngradeModelMetadataRecord> = {},
): DowngradeModelMetadataRecord => ({
  providerId: "openai",
  modelId: "gpt-6-luna",
  modelVersion: "2026-12",
  contextWindowTokens: 272_000,
  maxOutputTokens: 16_384,
  metadataSourceUrl: "https://developers.openai.com/api/docs/pricing",
  verificationDate: "2026-12-01",
  reviewer: "Spendcy QA",
  ...overrides,
});

const capabilityEvidence = (
  overrides: Partial<TaskCapabilityEvidence> = {},
): TaskCapabilityEvidence => ({
  evidenceId: "cap-chat-luna",
  providerId: "openai",
  modelId: "gpt-6-luna",
  modelVersion: "2026-12",
  taskType: "chat",
  status: "verified",
  sourceUrl: "https://developers.openai.com/api/docs/pricing",
  verificationDate: "2026-12-01",
  reviewer: "Spendcy QA",
  taskCapabilitySupported: true,
  limitations: [],
  ...overrides,
});

const qualityEvidence = (
  overrides: Partial<TaskQualityEvidence> = {},
): TaskQualityEvidence => ({
  evidenceId: "quality-chat-luna",
  providerId: "openai",
  modelId: "gpt-6-luna",
  modelVersion: "2026-12",
  taskType: "chat",
  status: "verified",
  sourceKind: "independent_benchmark",
  benchmarkOrEvaluationName: "Spendcy chat benchmark",
  datasetName: "Spendcy chat",
  datasetVersion: "1",
  methodology: "Fixed prompt harness",
  harnessName: "Spendcy",
  harnessVersion: "1",
  metricName: "quality",
  measuredScore: "0.80",
  acceptanceThreshold: "0.75",
  thresholdDirection: "higher",
  sourceUrl: "https://example.com/quality",
  evaluationDate: "2026-12-01",
  verificationDate: "2026-12-01",
  reviewer: "Spendcy QA",
  limitations: [],
  qualityRequirementsSupported: ["good_enough", "cheapest_that_works"],
  ...overrides,
});

function successfulBaseline(
  workloads: readonly WorkloadLine[] = [targetWorkload()],
): BaselineAggregateResult {
  const result = calculateBaselineCost({ workloads });
  expect(result.status).toBe("success");
  if (result.status !== "success") throw new Error("Fixture baseline failed");
  return result.data;
}

function input(
  overrides: Partial<Phase2CandidateEvaluationInput> = {},
): Phase2CandidateEvaluationInput {
  const workloads = [targetWorkload()];
  return {
    baseline: { workloads },
    expectedBaseline: successfulBaseline(workloads),
    targetWorkloadId: "support-chat",
    candidateProviderId: "openai",
    candidateModelId: "gpt-6-luna",
    candidateBillingVariantSelection: undefined,
    contextDistribution: {
      maximumInputTokensPerRequest: 1_500,
      maximumOutputTokensPerRequest: 300,
    },
    strictContextPercentile: undefined,
    asOfDate,
    freshnessPolicy: policy,
    metadataRegistry: {
      getMetadata: () => candidateMetadata(),
    },
    capabilityEvidenceRegistry: {
      getCapabilityEvidence: () => [capabilityEvidence()],
    },
    qualityEvidenceRegistry: {
      getQualityEvidence: () => [qualityEvidence()],
    },
    ...overrides,
  };
}

function getCatalogueModel(
  providerId: AIModel["providerId"],
  modelId: string,
): AIModel {
  const model = MODEL_CATALOGUE.find(
    (candidate) =>
      candidate.providerId === providerId && candidate.id === modelId,
  );
  if (!model) throw new Error(`Missing catalogue fixture ${providerId}:${modelId}`);
  return model;
}

describe("C2 Phase 2 single-candidate downgrade evaluation", () => {
  it("accepts a cheaper candidate with exact bigint savings", () => {
    const result = evaluateDowngradeCandidate(input());
    expect(result.status).toBe("accepted");
    if (result.status !== "accepted") return;
    expect(result.baselineMonthlyCostCents).toBe(BigInt("240000"));
    expect(result.candidateMonthlyCostCents).toBe(BigInt("3000"));
    expect(result.monthlySavingsCents).toBe(BigInt("237000"));
  });

  it("replays and selects the exact target in a multi-workload baseline", () => {
    const workloads = [
      targetWorkload(),
      targetWorkload({
        id: "classification",
        name: "Classification",
        monthlyRequestVolume: 50_000,
        averageInputTokensPerRequest: 500,
        averageOutputTokensPerRequest: 100,
        taskType: "classification_extraction",
      }),
    ];
    const baseline = successfulBaseline(workloads);
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads },
      expectedBaseline: baseline,
    }));
    expect(result.status).toBe("accepted");
  });

  it("returns global error when target workload is missing", () => {
    const result = evaluateDowngradeCandidate(input({
      targetWorkloadId: "missing",
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "target_workload_not_found",
    });
  });

  it("returns global error for duplicate target workload IDs", () => {
    const workload = targetWorkload();
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads: [workload, { ...workload }] },
      expectedBaseline: successfulBaseline([workload]),
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "duplicate_target_workload_id",
    });
  });

  it("rejects a tampered aggregate monthly cost", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        monthlyCostCents: baseline.monthlyCostCents + BigInt(1),
        monthlyCostUsd: "2401.00",
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("rejects a tampered target-line cost", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: baseline.lineResults.map((line) =>
          line.workloadId === "support-chat"
            ? { ...line, monthlyCostCents: line.monthlyCostCents + BigInt(1) }
            : line,
        ),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_target_line_mismatch",
    });
  });

  it("rejects a missing replay workload before candidate evaluation", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads: [] },
      expectedBaseline: baseline,
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "target_workload_not_found",
    });
  });

  it("rejects missing candidate metadata", () => {
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: { getMetadata: () => undefined },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_metadata_missing" }],
    });
  });

  it("does not query current-model metadata", () => {
    const getMetadata = vi.fn(
      (providerId: "openai", modelId: string) =>
        modelId === "gpt-6-luna"
          ? candidateMetadata()
          : undefined,
    );
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: { getMetadata },
    }));
    expect(result.status).toBe("accepted");
    expect(getMetadata).toHaveBeenCalledWith("openai", "gpt-6-luna");
    expect(getMetadata).not.toHaveBeenCalledWith(
      "openai",
      "gpt-6.3-astra",
    );
  });

  it("does not use stale or missing current-model metadata", () => {
    const getMetadata = vi.fn(
      (providerId: "openai", modelId: string) =>
        modelId === "gpt-6-luna"
          ? candidateMetadata()
          : candidateMetadata({
              providerId: "openai",
              modelId: "gpt-6.3-astra",
              verificationDate: "2020-01-01",
            }),
    );
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: { getMetadata },
    }));
    expect(result.status).toBe("accepted");
  });

  it("rejects stale capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ verificationDate: "2020-01-01" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_stale" }],
    });
  });

  it("rejects conflicting capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ evidenceId: "cap-supported" }),
          capabilityEvidence({
            evidenceId: "cap-unsupported",
            taskCapabilitySupported: false,
          }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_conflicting" }],
    });
  });

  it("rejects missing capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: { getCapabilityEvidence: () => [] },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_missing" }],
    });
  });

  it("rejects stale quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({
            evaluationDate: "2020-01-01",
            verificationDate: "2020-01-01",
          }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_stale" }],
    });
  });

  it("rejects conflicting quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ evidenceId: "quality-pass" }),
          qualityEvidence({
            evidenceId: "quality-fail",
            measuredScore: "0.70",
          }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_conflicting" }],
    });
  });

  it("rejects missing quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: { getQualityEvidence: () => [] },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_missing" }],
    });
  });

  it("rejects quality evidence that fails the exact threshold", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ measuredScore: "0.749" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_requirement_not_met" }],
    });
  });

  it("rejects strict maximum context overflow", () => {
    const result = evaluateDowngradeCandidate(input({
      contextDistribution: {
        maximumInputTokensPerRequest: 200_000,
        maximumOutputTokensPerRequest: 100_000,
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_strict_maximum_exceeded" }],
    });
  });

  it("rejects strict percentile overflow", () => {
    const result = evaluateDowngradeCandidate(input({
      strictContextPercentile: 95,
      contextDistribution: {
        percentiles: [{
          percentile: 95,
          inputTokensPerRequest: 200_000,
          outputTokensPerRequest: 100_000,
        }],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_strict_percentile_exceeded" }],
    });
  });

  it("rejects unavailable strict percentile without average fallback", () => {
    const result = evaluateDowngradeCandidate(input({
      strictContextPercentile: 99,
      contextDistribution: {
        percentiles: [{
          percentile: 95,
          inputTokensPerRequest: 1_500,
          outputTokensPerRequest: 300,
        }],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_unknown" }],
    });
  });

  it("rejects average-only context estimates", () => {
    const result = evaluateDowngradeCandidate(input({
      contextDistribution: undefined,
      strictContextPercentile: undefined,
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_average_only" }],
    });
  });

  it("rejects mismatched candidate billing provider/model identity", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateBillingVariantSelection: {
        providerId: "anthropic",
        modelId: "claude-haiku-5-5",
        label: "standard",
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_selection_identity_mismatch" }],
    });
  });

  it("maps C1 billing variant selection-required error", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateProviderId: "anthropic",
      candidateModelId: "claude-haiku-5-5",
      candidateBillingVariantSelection: undefined,
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          providerId: "anthropic",
          modelId: "claude-haiku-5-5",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({
            providerId: "anthropic",
            modelId: "claude-haiku-5-5",
          }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({
            providerId: "anthropic",
            modelId: "claude-haiku-5-5",
          }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_variant_selection_required" }],
    });
  });

  it("rejects an equal-cost candidate", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateProviderId: "openai",
      candidateModelId: "gpt-6.3-astra",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          modelId: "gpt-6.3-astra",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "gpt-6.3-astra" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "gpt-6.3-astra" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_not_cheaper" }],
    });
  });

  it("rejects a candidate model missing from C1", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "missing-candidate",
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_missing" }],
    });
  });

  it("produces deterministic identical results", () => {
    const testInput = input();
    const first = evaluateDowngradeCandidate(testInput);
    const second = evaluateDowngradeCandidate(testInput);
    expect(second).toEqual(first);
  });

  it("rejects tampered aggregate monthly input tokens", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        monthlyInputTokens: baseline.monthlyInputTokens + BigInt(1),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("rejects tampered aggregate output tokens", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        monthlyOutputTokens: baseline.monthlyOutputTokens + BigInt(1),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("rejects an independently tampered aggregate USD string", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        monthlyCostUsd: "9999.99",
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("rejects missing expected replay lines", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: [],
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_line_mismatch",
    });
  });

  it("rejects extra expected replay lines", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: [
          ...baseline.lineResults,
          { ...baseline.lineResults[0], workloadId: "extra" },
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_line_mismatch",
    });
  });

  it("rejects tampered target-line input cents", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: baseline.lineResults.map((line) =>
          line.workloadId === "support-chat"
            ? { ...line, inputCostCents: line.inputCostCents + BigInt(1) }
            : line,
        ),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_target_line_mismatch",
    });
  });

  it("rejects tampered target-line output cents", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: baseline.lineResults.map((line) =>
          line.workloadId === "support-chat"
            ? { ...line, outputCostCents: line.outputCostCents + BigInt(1) }
            : line,
        ),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_target_line_mismatch",
    });
  });

  it("rejects tampered target-line warnings", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: baseline.lineResults.map((line) =>
          line.workloadId === "support-chat"
            ? {
                ...line,
                warnings: [{
                  code: "billing_variant_selected",
                  message: "Tampered warning",
                  workloadId: line.workloadId,
                  providerId: line.providerId,
                  modelId: line.modelId,
                  variantLabel: "tampered",
                }],
              }
            : line,
        ),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_target_line_mismatch",
    });
  });

  it("rejects tampered target-line identity", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        lineResults: baseline.lineResults.map((line) =>
          line.workloadId === "support-chat"
            ? { ...line, modelId: "tampered-model" }
            : line,
        ),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_target_line_mismatch",
    });
  });

  it("returns C1 baseline replay errors", () => {
    const workload = targetWorkload({ monthlyRequestVolume: -1 });
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads: [workload] },
      expectedBaseline: baseline,
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_calculation_error",
    });
  });

  it("rejects missing candidate model version metadata", () => {
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelVersion: "" }),
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_metadata_missing" }],
    });
  });

  it("reports candidate evidence version mismatch as malformed evidence identity", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelVersion: "2026-11" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_malformed" }],
    });
  });

  it("rejects missing candidate context window metadata", () => {
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: {
        getMetadata: () => ({
          ...candidateMetadata(),
          contextWindowTokens: 0,
        }),
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_metadata_missing" }],
    });
  });

  it("rejects missing candidate maximum-output metadata", () => {
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: {
        getMetadata: () => ({
          ...candidateMetadata(),
          maxOutputTokens: 0,
        }),
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_metadata_missing" }],
    });
  });

  it("rejects provisional capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ status: "provisional" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_provisional" }],
    });
  });

  it("rejects malformed capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ sourceUrl: "not-a-url" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_malformed" }],
    });
  });

  it("rejects future-dated capability evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ verificationDate: "2027-01-01" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_malformed" }],
    });
  });

  it("rejects capability evidence with wrong candidate identity", () => {
    const result = evaluateDowngradeCandidate(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "wrong-model" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_malformed" }],
    });
  });

  it("rejects provisional quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ status: "provisional" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_provisional" }],
    });
  });

  it("rejects malformed quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ sourceUrl: "not-a-url" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_malformed" }],
    });
  });

  it("rejects future-dated quality evidence", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ verificationDate: "2027-01-01" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_malformed" }],
    });
  });

  it("rejects quality evidence with wrong candidate identity", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ taskType: "code_generation" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_malformed" }],
    });
  });

  it("classifies unverified quality evidence separately from threshold failure", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ status: "unverified" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_unverified" }],
    });
  });

  it("rejects duplicate strict percentiles", () => {
    const result = evaluateDowngradeCandidate(input({
      strictContextPercentile: 95,
      contextDistribution: {
        percentiles: [
          { percentile: 95, inputTokensPerRequest: 1_000, outputTokensPerRequest: 300 },
          { percentile: 95, inputTokensPerRequest: 1_200, outputTokensPerRequest: 300 },
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_unknown" }],
    });
  });

  it("rejects invalid strict percentiles", () => {
    const result = evaluateDowngradeCandidate(input({
      strictContextPercentile: 101,
      contextDistribution: { percentiles: [] },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_unknown" }],
    });
  });

  it("rejects average-only context overflow", () => {
    const workload = targetWorkload({
      averageInputTokensPerRequest: 300_000,
      averageOutputTokensPerRequest: 100_000,
    });
    const baseline = successfulBaseline([workload]);
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads: [workload] },
      expectedBaseline: baseline,
      contextDistribution: undefined,
      strictContextPercentile: undefined,
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "context_average_only" }],
    });
  });

  it("rejects billing variant not found", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateProviderId: "anthropic",
      candidateModelId: "claude-haiku-5-5",
      candidateBillingVariantSelection: {
        providerId: "anthropic",
        modelId: "claude-haiku-5-5",
        label: "not-a-variant",
        contextLengthTokens: 200_000,
      },
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          providerId: "anthropic",
          modelId: "claude-haiku-5-5",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ providerId: "anthropic", modelId: "claude-haiku-5-5" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ providerId: "anthropic", modelId: "claude-haiku-5-5" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_variant_not_found" }],
    });
  });

  it("rejects billing variant missing context dimension", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateProviderId: "anthropic",
      candidateModelId: "claude-haiku-5-5",
      candidateBillingVariantSelection: {
        providerId: "anthropic",
        modelId: "claude-haiku-5-5",
        label: "Prompts over 100,000 tokens",
      },
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          providerId: "anthropic",
          modelId: "claude-haiku-5-5",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ providerId: "anthropic", modelId: "claude-haiku-5-5" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ providerId: "anthropic", modelId: "claude-haiku-5-5" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_variant_missing_dimension" }],
    });
  });

  it("rejects provider-only billing identity mismatch", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateBillingVariantSelection: {
        providerId: "anthropic",
        modelId: "gpt-6-luna",
        label: "standard",
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_selection_identity_mismatch" }],
    });
  });

  it("rejects model-only billing identity mismatch", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateBillingVariantSelection: {
        providerId: "openai",
        modelId: "gpt-6.2-sol",
        label: "standard",
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_selection_identity_mismatch" }],
    });
  });

  it("rejects a more-expensive candidate", () => {
    const target = targetWorkload({
      modelId: "gpt-6-luna",
    });
    const baseline = successfulBaseline([target]);
    const result = evaluateDowngradeCandidate(input({
      baseline: { workloads: [target] },
      expectedBaseline: baseline,
      candidateProviderId: "openai",
      candidateModelId: "gpt-6.3-astra",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          modelId: "gpt-6.3-astra",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "gpt-6.3-astra" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "gpt-6.3-astra" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_not_cheaper" }],
    });
  });

    it("rejects candidate metadata beyond the verification freshness policy", () => {
    const result = evaluateDowngradeCandidate(input({
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          verificationDate: "2020-01-01",
        }),
      },
    }));

    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_metadata_stale" }],
    });
  });
    it("rejects provisional candidate pricing", () => {
    const modelIndex = registryHarness.models.findIndex(
      (model) =>
        model.providerId === "openai" &&
        model.id === "gpt-6-luna",
    );

    expect(modelIndex).toBeGreaterThanOrEqual(0);

    const model = registryHarness.models[modelIndex];

    registryHarness.models[modelIndex] = {
      ...model,
      verificationStatus: "provisional",
    };

    const result = evaluateDowngradeCandidate(input());

    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_unverified" }],
    });
  });
  it("returns invalid as-of-date as a global error", () => {
    const result = evaluateDowngradeCandidate(input({
      asOfDate: "2026-02-30",
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "invalid_as_of_date",
    });
  });

  it("returns invalid freshness policy as a global error", () => {
    const result = evaluateDowngradeCandidate(input({
      freshnessPolicy: {
        evaluationMaxAgeDays: -1,
        verificationMaxAgeDays: 30,
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "invalid_freshness_policy",
    });
  });

  it("does not return candidate cost after replay mismatch", () => {
    const baseline = successfulBaseline();
    const result = evaluateDowngradeCandidate(input({
      expectedBaseline: {
        ...baseline,
        monthlyCostCents: baseline.monthlyCostCents + BigInt(1),
      },
    }));
    expect(result).not.toHaveProperty("candidateMonthlyCostCents");
    expect(result).not.toHaveProperty("monthlySavingsCents");
  });

  it("preserves deterministic rejection ordering", () => {
    const testInput = input({
      capabilityEvidenceRegistry: { getCapabilityEvidence: () => [] },
      qualityEvidenceRegistry: { getQualityEvidence: () => [] },
    });
    const first = evaluateDowngradeCandidate(testInput);
    const second = evaluateDowngradeCandidate(testInput);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      status: "rejected",
      reasons: [{ code: "capability_evidence_missing" }],
    });
  });

  it("accepts the active mistral-5-nano candidate", () => {
    const result = evaluateDowngradeCandidate(input({
      candidateProviderId: "mistral",
      candidateModelId: "mistral-5-nano",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          providerId: "mistral",
          modelId: "mistral-5-nano",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({
            providerId: "mistral",
            modelId: "mistral-5-nano",
          }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({
            providerId: "mistral",
            modelId: "mistral-5-nano",
          }),
        ],
      },
    }));
    expect(result.status).toBe("accepted");
  });

  it("rejects an isolated deprecated candidate through real C1 lifecycle resolution", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const deprecated: AIModel = {
      ...base,
      id: "deprecated-candidate",
      lifecycleStatus: "deprecated",
      verificationStatus: "verified",
    };
    registryHarness.models.push(deprecated);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "deprecated-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          modelId: "deprecated-candidate",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "deprecated-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "deprecated-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_model_inactive" }],
    });
  });

  it("rejects an isolated unverified-pricing candidate through real C1 validation", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const unverified: AIModel = {
      ...base,
      id: "unverified-candidate",
      lifecycleStatus: "active",
      verificationStatus: "unverified",
    };
    registryHarness.models.push(unverified);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "unverified-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({
          modelId: "unverified-candidate",
        }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "unverified-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "unverified-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_unverified" }],
    });
  });

  it("rejects quality evidence with a wrong model version without claiming confirmed version mismatch", () => {
    const result = evaluateDowngradeCandidate(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelVersion: "2026-11" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "quality_evidence_malformed" }],
    });
  });

  it("maps an actual C1 ambiguous billing variant error", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const ambiguous: AIModel = {
      ...base,
      id: "ambiguous-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        billingVariants: [
          {
            label: "Context tier",
            contextLengthMinTokens: 100_001,
            contextLengthMaxTokens: 200_000,
            inputPerMillionTokens: 0.1,
            outputPerMillionTokens: 0.5,
            effectiveAt: "unavailable",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
            lastVerifiedAt: "2026-12-18",
          },
          {
            label: "Context tier",
            contextLengthMinTokens: 150_001,
            contextLengthMaxTokens: 250_000,
            inputPerMillionTokens: 0.1,
            outputPerMillionTokens: 0.5,
            effectiveAt: "unavailable",
            sourceUrl: "https://developers.openai.com/api/docs/pricing",
            lastVerifiedAt: "2026-12-18",
          },
        ],
      },
    };
    registryHarness.models.push(ambiguous);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "ambiguous-candidate",
      candidateBillingVariantSelection: {
        providerId: "openai",
        modelId: "ambiguous-candidate",
        label: "Context tier",
        contextLengthTokens: 175_000,
      },
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "ambiguous-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "ambiguous-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "ambiguous-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_variant_ambiguous" }],
    });
  });

  it("maps an actual C1 duplicate billing variant error", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const duplicateVariant = {
      label: "Standard",
      inputPerMillionTokens: 0.1,
      outputPerMillionTokens: 0.5,
      effectiveAt: "unavailable" as const,
      sourceUrl: "https://developers.openai.com/api/docs/pricing",
      lastVerifiedAt: "2026-12-18",
    };
    const duplicate: AIModel = {
      ...base,
      id: "duplicate-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        billingVariants: [
          duplicateVariant,
          { ...duplicateVariant },
        ],
      },
    };
    registryHarness.models.push(duplicate);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "duplicate-candidate",
      candidateBillingVariantSelection: {
        providerId: "openai",
        modelId: "duplicate-candidate",
        label: "Standard",
      },
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "duplicate-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "duplicate-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "duplicate-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_billing_variant_duplicate" }],
    });
  });

  it("maps missing zero-pricing evidence from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const zeroCandidate: AIModel = {
      ...base,
      id: "zero-missing-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        inputPerMillionTokens: 0,
        outputPerMillionTokens: 0.5,
        documentedZeroPricingEvidence: undefined,
      },
    };
    registryHarness.models.push(zeroCandidate);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "zero-missing-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "zero-missing-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "zero-missing-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "zero-missing-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_zero_pricing_evidence_missing" }],
    });
  });

  it("maps invalid zero-pricing evidence from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const zeroCandidate: AIModel = {
      ...base,
      id: "zero-invalid-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        inputPerMillionTokens: 0,
        outputPerMillionTokens: 0.5,
        documentedZeroPricingEvidence: [{
          providerId: "anthropic",
          appliesTo: ["inputPerMillionTokens"],
          sourceUrl: "http://example.com",
          effectiveAt: "unavailable",
          lastVerifiedAt: "2026-12-18",
          description: "Invalid fixture",
        }],
      },
    };
    registryHarness.models.push(zeroCandidate);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "zero-invalid-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "zero-invalid-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "zero-invalid-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "zero-invalid-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_zero_pricing_evidence_invalid" }],
    });
  });

  it("maps malformed input pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const malformed = {
      ...base,
      id: "malformed-input-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        inputPerMillionTokens: "invalid",
      },
    } as unknown as AIModel;
    registryHarness.models.push(malformed);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "malformed-input-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "malformed-input-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "malformed-input-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "malformed-input-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_malformed_input" }],
    });
  });

  it("maps malformed output pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const malformed = {
      ...base,
      id: "malformed-output-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        outputPerMillionTokens: "invalid",
      },
    } as unknown as AIModel;
    registryHarness.models.push(malformed);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "malformed-output-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "malformed-output-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "malformed-output-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "malformed-output-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_malformed_output" }],
    });
  });

  it("maps negative input pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const negative: AIModel = {
      ...base,
      id: "negative-input-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        inputPerMillionTokens: -1,
      },
    };
    registryHarness.models.push(negative);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "negative-input-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "negative-input-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "negative-input-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "negative-input-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_negative_input" }],
    });
  });

  it("maps negative output pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const negative: AIModel = {
      ...base,
      id: "negative-output-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        outputPerMillionTokens: -1,
      },
    };
    registryHarness.models.push(negative);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "negative-output-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "negative-output-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "negative-output-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "negative-output-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_negative_output" }],
    });
  });

  it("maps non-finite input pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const nonFinite: AIModel = {
      ...base,
      id: "non-finite-input-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        inputPerMillionTokens: Number.POSITIVE_INFINITY,
      },
    };
    registryHarness.models.push(nonFinite);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "non-finite-input-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "non-finite-input-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "non-finite-input-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "non-finite-input-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_non_finite_input" }],
    });
  });

  it("maps non-finite output pricing from real C1 parsing", () => {
    const base = getCatalogueModel("openai", "gpt-6-luna");
    const nonFinite: AIModel = {
      ...base,
      id: "non-finite-output-candidate",
      lifecycleStatus: "active",
      verificationStatus: "verified",
      pricing: {
        ...base.pricing,
        outputPerMillionTokens: Number.NEGATIVE_INFINITY,
      },
    };
    registryHarness.models.push(nonFinite);

    const result = evaluateDowngradeCandidate(input({
      candidateModelId: "non-finite-output-candidate",
      metadataRegistry: {
        getMetadata: () => candidateMetadata({ modelId: "non-finite-output-candidate" }),
      },
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [
          capabilityEvidence({ modelId: "non-finite-output-candidate" }),
        ],
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [
          qualityEvidence({ modelId: "non-finite-output-candidate" }),
        ],
      },
    }));
    expect(result).toMatchObject({
      status: "rejected",
      reasons: [{ code: "candidate_pricing_non_finite_output" }],
    });
  });
});
