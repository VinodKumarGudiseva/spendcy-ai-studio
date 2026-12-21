import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";
import type { BaselineAggregateResult } from "@/lib/cost-engine/types";
import type {
  DowngradeModelMetadataRecord,
  TaskCapabilityEvidence,
  TaskQualityEvidence,
} from "@/lib/cost-engine/c2/types";
import {
  evaluateC3Routing,
} from "@/lib/cost-engine/c3/routing";
import type {
  C3RoutingEvaluationInput,
} from "@/lib/cost-engine/c3/types";

const asOfDate = "2026-12-18";
const policy = {
  evaluationMaxAgeDays: 365,
  verificationMaxAgeDays: 30,
};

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

const lunaMetadata: DowngradeModelMetadataRecord = {
  providerId: "openai",
  modelId: "gpt-6-luna",
  modelVersion: "2026-12",
  contextWindowTokens: 272_000,
  maxOutputTokens: 16_384,
  metadataSourceUrl: "https://developers.openai.com/api/docs/pricing",
  verificationDate: "2026-12-01",
  reviewer: "Spendcy QA",
};

const metadataRegistry = {
  getMetadata: (providerId: "openai" | "deepseek", modelId: string) => {
    if (providerId === "openai" && modelId === "gpt-6-luna") {
      return lunaMetadata;
    }
    if (providerId === "deepseek") {
      return {
        providerId,
        modelId,
        modelVersion: "2026-12",
        contextWindowTokens: 272_000,
        maxOutputTokens: 16_384,
        metadataSourceUrl: "https://api-docs.deepseek.com/quick_start/pricing",
        verificationDate: "2026-12-01",
        reviewer: "Spendcy QA",
      };
    }
    return undefined;
  },
};

const capabilityRegistry = {
  getCapabilityEvidence: (
    providerId: "openai" | "deepseek",
    modelId: string,
  ) => [{
    evidenceId: `cap-${modelId}`,
    providerId,
    modelId,
    modelVersion: "2026-12",
    taskType: "chat",
    status: "verified",
    sourceUrl: providerId === "openai"
      ? "https://developers.openai.com/api/docs/pricing"
      : "https://api-docs.deepseek.com/quick_start/pricing",
    verificationDate: "2026-12-01",
    reviewer: "Spendcy QA",
    taskCapabilitySupported: true,
    limitations: [],
  } as TaskCapabilityEvidence],
};

const qualityRegistry = {
  getQualityEvidence: (
    providerId: "openai" | "deepseek",
    modelId: string,
  ) => [{
    evidenceId: `quality-${modelId}`,
    providerId,
    modelId,
    modelVersion: "2026-12",
    taskType: "chat",
    status: "verified",
    sourceKind: "independent_benchmark",
    benchmarkOrEvaluationName: "Routing chat benchmark",
    datasetName: "Routing chat",
    datasetVersion: "1",
    methodology: "Fixed harness",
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
  } as TaskQualityEvidence],
};

function baseline(
  workloads: readonly WorkloadLine[] = [workload()],
): BaselineAggregateResult {
  const result = calculateBaselineCost({ workloads });
  expect(result.status).toBe("success");
  if (result.status !== "success") throw new Error("Fixture baseline failed");
  return result.data;
}

function input(
  overrides: Partial<C3RoutingEvaluationInput> = {},
): C3RoutingEvaluationInput {
  const workloads = [workload()];
  return {
    baseline: { workloads },
    expectedBaseline: baseline(workloads),
    workloadPlans: [{
      workloadId: "support-chat",
      easyRequestSharePercent: 100,
      candidates: [{
        providerId: "openai",
        modelId: "gpt-6-luna",
      }],
      contextDistribution: {
        maximumInputTokensPerRequest: 1_500,
        maximumOutputTokensPerRequest: 300,
      },
    }],
    asOfDate,
    freshnessPolicy: policy,
    capabilityEvidenceRegistry: capabilityRegistry,
    qualityEvidenceRegistry: qualityRegistry,
    metadataRegistry,
    ...overrides,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("C3 multi-candidate routing", () => {
  it("routes 100% to a cheaper eligible Luna candidate", () => {
    const result = evaluateC3Routing(input());
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.reportedAggregateSavingsCents).toBeGreaterThan(BigInt(0));
    expect(result.workloadResults[0].reportedSavingsCents).toBe(
      result.workloadResults[0].originalCostCents -
      result.workloadResults[0].routedCostCents,
    );
    expect(result.workloadResults[0].selectedCandidate?.modelId).toBe("gpt-6-luna");
    const candidate = result.workloadResults[0]
      .candidateEvaluations.find((entry) => entry.modelId === "gpt-6-luna");
    expect(candidate?.candidateSplitSavingsCents).toBe(
      (candidate?.candidateRawSavingsCents ?? BigInt(0)) +
      (candidate?.splitRoundingAdjustmentCents ?? BigInt(0)),
    );
  });

  it("treats 0% routing as a no-op and skips candidate registries", () => {
    const capabilitySpy = vi.fn(() => []);
    const qualitySpy = vi.fn(() => []);
    const metadataSpy = vi.fn(() => undefined);
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 0,
        candidates: [
          {
            providerId: "openai",
            modelId: "not-a-real-candidate",
            billingVariantSelection: {
              providerId: "openai",
              modelId: "not-a-real-candidate",
              label: "invalid",
            },
          },
          {
            providerId: "openai",
            modelId: "not-a-real-candidate",
          },
        ],
      }],
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: capabilitySpy,
      },
      qualityEvidenceRegistry: {
        getQualityEvidence: qualitySpy,
      },
      metadataRegistry: {
        getMetadata: metadataSpy,
      },
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(capabilitySpy).not.toHaveBeenCalled();
    expect(qualitySpy).not.toHaveBeenCalled();
    expect(metadataSpy).not.toHaveBeenCalled();
    expect(result.reportedAggregateSavingsCents).toBe(BigInt(0));
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
    expect(result.workloadResults[0].easyCandidateCostCents).toBe(BigInt(0));
    expect(result.workloadResults[0].hardBaselineCostCents).toBe(
      result.workloadResults[0].originalCostCents,
    );
    expect(result.workloadResults[0].routedCostCents).toBe(
      result.workloadResults[0].originalCostCents,
    );
  });

  it("100% routing fallback retains original cost and zero savings", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 100,
        candidates: [{
          providerId: "openai",
          modelId: "missing-candidate",
        }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const workloadResult = result.workloadResults[0];
    expect(workloadResult.selectedCandidate).toBeUndefined();
    expect(workloadResult.easyCandidateCostCents).toBe(BigInt(0));
    expect(workloadResult.hardBaselineCostCents).toBe(
      workloadResult.originalCostCents,
    );
    expect(workloadResult.routedCostCents).toBe(
      workloadResult.originalCostCents,
    );
    expect(workloadResult.reportedSavingsCents).toBe(BigInt(0));
  });

  it("rejects invalid routing shares", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 101,
        candidates: [],
      }],
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "invalid_easy_request_share",
    });
  });

  it("rejects missing workload plans", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [],
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "missing_workload_plan",
    });
  });

  it("rejects exact duplicate candidate specifications", () => {
    const candidate = {
      providerId: "openai" as const,
      modelId: "gpt-6-luna",
    };
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 100,
        candidates: [candidate, { ...candidate }],
      }],
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "duplicate_candidate_specification",
    });
  });

  it("allows distinct billing variants for the same model", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 100,
        candidates: [
          {
            providerId: "deepseek",
            modelId: "deepseek-flash",
            billingVariantSelection: {
              providerId: "deepseek",
              modelId: "deepseek-flash",
              label: "Off-peak cache miss",
              peakOrOffPeak: "off-peak",
            },
          },
          {
            providerId: "deepseek",
            modelId: "deepseek-flash",
            billingVariantSelection: {
              providerId: "deepseek",
              modelId: "deepseek-flash",
              label: "Peak cache miss",
              peakOrOffPeak: "peak",
            },
          },
        ],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).not.toBe("error");
    if (result.status !== "success") return;
    const identities = result.workloadResults[0]
      .candidateEvaluations
      .map((entry) => entry.candidateIdentity);
    expect(new Set(identities).size).toBe(2);
    expect(identities).toEqual([...identities].sort());
  });

  it("does not select the same-price Astra candidate", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 50,
        candidates: [{
          providerId: "openai",
          modelId: "gpt-6.3-astra",
        }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
    expect(result.workloadResults[0].reportedSavingsCents).toBe(BigInt(0));
  });

  it("preserves positive split adjustment with same-price fallback", () => {
    const positive = workload({
      monthlyRequestVolume: 4,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 63,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [positive] },
      expectedBaseline: baseline([positive]),
      workloadPlans: [{
        workloadId: positive.id,
        easyRequestSharePercent: 50,
        candidates: [{
          providerId: "openai",
          modelId: "gpt-6.3-astra",
        }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 1,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].originalCostCents).toBe(BigInt(1));
    expect(result.workloadResults[0].splitBaselineCostCents).toBe(BigInt(2));
    expect(result.workloadResults[0].splitRoundingAdjustmentCents).toBe(BigInt(1));
    expect(result.workloadResults[0].reportedSavingsCents).toBe(BigInt(0));
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
    expect(result.workloadResults[0].easyCandidateCostCents).toBe(BigInt(0));
    expect(result.workloadResults[0].hardBaselineCostCents).toBe(BigInt(1));
    expect(result.workloadResults[0].routedCostCents).toBe(BigInt(1));
  });

  it("preserves negative split adjustment with same-price fallback", () => {
    const negative = workload({
      monthlyRequestVolume: 2,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 63,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [negative] },
      expectedBaseline: baseline([negative]),
      workloadPlans: [{
        workloadId: negative.id,
        easyRequestSharePercent: 50,
        candidates: [{
          providerId: "openai",
          modelId: "gpt-6.3-astra",
        }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 1,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].originalCostCents).toBe(BigInt(1));
    expect(result.workloadResults[0].splitBaselineCostCents).toBe(BigInt(0));
    expect(result.workloadResults[0].splitRoundingAdjustmentCents).toBe(BigInt(-1));
    expect(result.workloadResults[0].reportedSavingsCents).toBe(BigInt(0));
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
  });

  it("selects positive-adjustment genuine savings", () => {
    const positive = workload({
      monthlyRequestVolume: 8,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 94,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [positive] },
      expectedBaseline: baseline([positive]),
      workloadPlans: [{
        workloadId: positive.id,
        easyRequestSharePercent: 50,
        candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 94,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const selected = result.workloadResults[0];
    expect(selected.originalCostCents).toBe(BigInt(3));
    expect(selected.splitBaselineCostCents).toBe(BigInt(4));
    expect(selected.splitRoundingAdjustmentCents).toBe(BigInt(1));
    expect(selected.reportedSavingsCents).toBe(BigInt(1));
    expect(selected.selectedCandidate).toBeDefined();
  });

  it("selects negative-adjustment genuine savings", () => {
    const negative = workload({
      monthlyRequestVolume: 8,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 79,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [negative] },
      expectedBaseline: baseline([negative]),
      workloadPlans: [{
        workloadId: negative.id,
        easyRequestSharePercent: 50,
        candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 79,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const selected = result.workloadResults[0];
    expect(selected.originalCostCents).toBe(BigInt(3));
    expect(selected.splitBaselineCostCents).toBe(BigInt(2));
    expect(selected.splitRoundingAdjustmentCents).toBe(BigInt(-1));
    expect(selected.reportedSavingsCents).toBeGreaterThan(BigInt(0));
    expect(selected.selectedCandidate).toBeDefined();
  });

  it("selects zero-adjustment genuine savings", () => {
    const zero = workload({
      monthlyRequestVolume: 4,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 94,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [zero] },
      expectedBaseline: baseline([zero]),
      workloadPlans: [{
        workloadId: zero.id,
        easyRequestSharePercent: 50,
        candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 94,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const selected = result.workloadResults[0];
    expect(selected.originalCostCents).toBe(BigInt(2));
    expect(selected.splitBaselineCostCents).toBe(BigInt(2));
    expect(selected.splitRoundingAdjustmentCents).toBe(BigInt(0));
    expect(selected.reportedSavingsCents).toBe(BigInt(1));
    expect(selected.selectedCandidate).toBeDefined();
  });

  it("zero-adjustment same-price candidate falls back", () => {
    const zero = workload({
      monthlyRequestVolume: 2,
      averageInputTokensPerRequest: 1,
      averageOutputTokensPerRequest: 1,
    });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [zero] },
      expectedBaseline: baseline([zero]),
      workloadPlans: [{
        workloadId: zero.id,
        easyRequestSharePercent: 50,
        candidates: [{ providerId: "openai", modelId: "gpt-6.3-astra" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1,
          maximumOutputTokensPerRequest: 1,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const selected = result.workloadResults[0];
    expect(selected.splitRoundingAdjustmentCents).toBe(BigInt(0));
    expect(selected.reportedSavingsCents).toBe(BigInt(0));
    expect(selected.selectedCandidate).toBeUndefined();
  });

  it("rejects a tampered baseline aggregate", () => {
    const result = evaluateC3Routing(input({
      expectedBaseline: {
        ...baseline(),
        monthlyCostCents: BigInt(999999),
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("rejects a tampered baseline target-line field", () => {
    const replay = baseline();
    const result = evaluateC3Routing(input({
      expectedBaseline: {
        ...replay,
        lineResults: replay.lineResults.map((line) =>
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

  it("rejects tampered baseline warning arrays", () => {
    const replay = baseline();
    const result = evaluateC3Routing(input({
      expectedBaseline: {
        ...replay,
        warnings: [{
          code: "billing_variant_selected",
          message: "Tampered",
          workloadId: "support-chat",
          providerId: "openai",
          modelId: "gpt-6.3-astra",
        }],
      },
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_aggregate_mismatch",
    });
  });

  it("returns C1 replay errors without routing evaluation", () => {
    const invalid = workload({ monthlyRequestVolume: -1 });
    const replay = baseline();
    const result = evaluateC3Routing(input({
      baseline: { workloads: [invalid] },
      expectedBaseline: replay,
    }));
    expect(result).toMatchObject({
      status: "error",
      code: "baseline_calculation_error",
    });
  });

  it("evaluates two workloads with workload-specific candidates and shares", () => {
    const first = workload();
    const second = workload({
      id: "classification",
      name: "Classification",
      monthlyRequestVolume: 50_000,
      averageInputTokensPerRequest: 500,
      averageOutputTokensPerRequest: 100,
      taskType: "classification_extraction",
    });
    const workloads = [first, second];
    const replay = baseline(workloads);
    const result = evaluateC3Routing({
      baseline: { workloads },
      expectedBaseline: replay,
      workloadPlans: [
        {
          workloadId: "support-chat",
          easyRequestSharePercent: 100,
          candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
          contextDistribution: {
            maximumInputTokensPerRequest: 1_500,
            maximumOutputTokensPerRequest: 300,
          },
        },
        {
          workloadId: "classification",
          easyRequestSharePercent: 0,
          candidates: [{
            providerId: "openai",
            modelId: "not-a-real-candidate",
          }],
        },
      ],
      asOfDate,
      freshnessPolicy: policy,
      capabilityEvidenceRegistry: capabilityRegistry,
      qualityEvidenceRegistry: qualityRegistry,
      metadataRegistry,
    });
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults).toHaveLength(2);
    expect(result.reportedAggregateSavingsCents).toBe(
      result.originalAggregateCostCents -
      result.routedAggregateCostCents,
    );
  });

  it("sorts candidate entries deterministically", () => {
    const result = evaluateC3Routing(input({
      workloadPlans: [{
        workloadId: "support-chat",
        easyRequestSharePercent: 100,
        candidates: [
          { providerId: "openai", modelId: "missing-z" },
          { providerId: "openai", modelId: "missing-a" },
        ],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(
      result.workloadResults[0].candidateEvaluations.map(
        (entry) => entry.modelId,
      ),
    ).toEqual(["missing-a", "missing-z"]);
  });

  it("breaks equal-cost candidate ties by provider, model, then billing identity independent of input order", () => {
    const tiny = workload({
      monthlyRequestVolume: 1,
      averageInputTokensPerRequest: 700,
      averageOutputTokensPerRequest: 1,
    });
    const candidates = [
      { providerId: "openai" as const, modelId: "gpt-6-luna" },
      { providerId: "openai" as const, modelId: "gpt-6.2-sol" },
      { providerId: "deepseek" as const, modelId: "deepseek-v4-pro" },
      {
        providerId: "deepseek" as const,
        modelId: "deepseek-flash",
        billingVariantSelection: {
          providerId: "deepseek" as const,
          modelId: "deepseek-flash",
          label: "Peak cache miss",
          peakOrOffPeak: "peak" as const,
        },
      },
      {
        providerId: "deepseek" as const,
        modelId: "deepseek-flash",
        billingVariantSelection: {
          providerId: "deepseek" as const,
          modelId: "deepseek-flash",
          label: "Off-peak cache miss",
          peakOrOffPeak: "off-peak" as const,
        },
      },
    ];
    const evaluate = (orderedCandidates: typeof candidates) => evaluateC3Routing(input({
      baseline: { workloads: [tiny] },
      expectedBaseline: baseline([tiny]),
      workloadPlans: [{
        workloadId: tiny.id,
        easyRequestSharePercent: 100,
        candidates: orderedCandidates,
        contextDistribution: {
          maximumInputTokensPerRequest: 700,
          maximumOutputTokensPerRequest: 1,
        },
      }],
      metadataRegistry: {
        getMetadata: (providerId: "openai" | "deepseek", modelId: string) => {
          if (providerId === "openai" && modelId === "gpt-6.2-sol") {
            return { ...lunaMetadata, modelId };
          }
          return metadataRegistry.getMetadata(providerId, modelId);
        },
      },
    }));

    const forward = evaluate(candidates);
    const reverse = evaluate([...candidates].reverse());
    expect(forward.status).toBe("success");
    expect(reverse.status).toBe("success");
    if (forward.status !== "success" || reverse.status !== "success") return;

    const entries = forward.workloadResults[0].candidateEvaluations;
    const eligible = entries.filter((entry) => entry.eligible);
    expect(eligible.length).toBeGreaterThanOrEqual(4);
    expect(new Set(eligible.map((entry) => entry.candidateRoutedCostCents)).size).toBe(1);
    expect(new Set(eligible.map((entry) => entry.fullCandidateCostCents)).size).toBe(1);
    expect(eligible.some((entry) => entry.providerId === "openai" && entry.modelId === "gpt-6-luna"))
      .toBe(true);
    expect(eligible.some((entry) => entry.providerId === "openai" && entry.modelId === "gpt-6.2-sol"))
      .toBe(true);
    expect(forward.workloadResults[0].selectedCandidate?.providerId).toBe("deepseek");
    expect(forward.workloadResults[0].selectedCandidate?.modelId).toBe("deepseek-flash");
    expect(forward.workloadResults[0].selectedCandidate?.billingVariantSelection?.label)
      .toBe("Off-peak cache miss");
    expect(reverse.workloadResults[0].selectedCandidate?.candidateIdentity)
      .toBe(forward.workloadResults[0].selectedCandidate?.candidateIdentity);
  });

  it("rejects zero request volume at 0% and 100% during baseline replay", () => {
    const zeroVolume = workload({ monthlyRequestVolume: 0 });
    const expectedBaseline = baseline();
    for (const easyRequestSharePercent of [0, 100]) {
      const result = evaluateC3Routing(input({
        baseline: { workloads: [zeroVolume] },
        expectedBaseline,
        workloadPlans: [{
          workloadId: zeroVolume.id,
          easyRequestSharePercent,
          candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        }],
      }));
      expect(result).toMatchObject({
        status: "error",
        code: "baseline_calculation_error",
      });
    }
  });

  it("reconciles aggregate original, routed and reported savings", () => {
    const result = evaluateC3Routing(input());
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    const workloadOriginal = result.workloadResults.reduce(
      (total, workloadResult) =>
        total + workloadResult.originalCostCents,
      BigInt(0),
    );
    const workloadRouted = result.workloadResults.reduce(
      (total, workloadResult) =>
        total + workloadResult.routedCostCents,
      BigInt(0),
    );
    const workloadSavings = result.workloadResults.reduce(
      (total, workloadResult) =>
        total + workloadResult.reportedSavingsCents,
      BigInt(0),
    );
    expect(workloadOriginal).toBe(result.originalAggregateCostCents);
    expect(workloadRouted).toBe(result.routedAggregateCostCents);
    expect(workloadSavings).toBe(result.reportedAggregateSavingsCents);
    const splitAggregate = result.workloadResults.reduce(
      (total, workloadResult) =>
        total + workloadResult.splitBaselineCostCents,
      BigInt(0),
    );
    expect(splitAggregate).toBe(result.splitBaselineAggregateCostCents);
    expect(result.splitRoundingAdjustmentAggregateCents).toBe(
      splitAggregate - result.originalAggregateCostCents,
    );
  });

  it("partitions one request for a 50% share without zero-volume C1 calls", () => {
    const oneRequest = workload({ monthlyRequestVolume: 1 });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [oneRequest] },
      expectedBaseline: baseline([oneRequest]),
      workloadPlans: [{
        workloadId: oneRequest.id,
        easyRequestSharePercent: 50,
        candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].easyRequestVolume).toBe(BigInt(0));
    expect(result.workloadResults[0].hardRequestVolume).toBe(BigInt(1));
  });

  it("partitions odd request counts using exact integer percentage arithmetic", () => {
    const odd = workload({ monthlyRequestVolume: 5 });
    const result = evaluateC3Routing(input({
      baseline: { workloads: [odd] },
      expectedBaseline: baseline([odd]),
      workloadPlans: [{
        workloadId: odd.id,
        easyRequestSharePercent: 33,
        candidates: [{ providerId: "openai", modelId: "gpt-6-luna" }],
        contextDistribution: {
          maximumInputTokensPerRequest: 1_500,
          maximumOutputTokensPerRequest: 300,
        },
      }],
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].easyRequestVolume).toBe(BigInt(1));
    expect(result.workloadResults[0].hardRequestVolume).toBe(BigInt(4));
  });

  it("quality evidence rejection falls back with zero reported savings", () => {
    const result = evaluateC3Routing(input({
      qualityEvidenceRegistry: {
        getQualityEvidence: () => [{
          evidenceId: "quality-unverified",
          providerId: "openai",
          modelId: "gpt-6-luna",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "unverified",
          sourceKind: "independent_benchmark",
          benchmarkOrEvaluationName: "Unverified",
          datasetName: "Dataset",
          datasetVersion: "1",
          methodology: "Fixed",
          harnessName: "Harness",
          harnessVersion: "1",
          metricName: "quality",
          measuredScore: "0.80",
          acceptanceThreshold: "0.75",
          thresholdDirection: "higher",
          sourceUrl: "https://example.com/quality",
          evaluationDate: "2026-12-01",
          verificationDate: "2026-12-01",
          reviewer: "QA",
          limitations: [],
          qualityRequirementsSupported: ["good_enough"],
        }],
      },
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
    expect(result.workloadResults[0].reportedSavingsCents).toBe(BigInt(0));
  });

  it("capability evidence rejection falls back with zero reported savings", () => {
    const result = evaluateC3Routing(input({
      capabilityEvidenceRegistry: {
        getCapabilityEvidence: () => [{
          evidenceId: "cap-unverified",
          providerId: "openai",
          modelId: "gpt-6-luna",
          modelVersion: "2026-12",
          taskType: "chat",
          status: "unverified",
          sourceUrl: "https://developers.openai.com/api/docs/pricing",
          verificationDate: "2026-12-01",
          reviewer: "QA",
          taskCapabilitySupported: true,
          limitations: [],
        }],
      },
    }));
    expect(result.status).toBe("success");
    if (result.status !== "success") return;
    expect(result.workloadResults[0].selectedCandidate).toBeUndefined();
    expect(result.workloadResults[0].reportedSavingsCents).toBe(BigInt(0));
  });
});
