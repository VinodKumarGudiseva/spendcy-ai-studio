import { describe, expect, it } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import { evaluateContextCompatibility } from "@/lib/cost-engine/c2/context";

const workload: WorkloadLine = {
  id: "w1",
  name: "W1",
  providerId: "openai",
  modelId: "gpt-6.3-astra",
  monthlyRequestVolume: 100,
  averageInputTokensPerRequest: 1000,
  averageOutputTokensPerRequest: 500,
  taskType: "chat",
  qualityRequirement: "good_enough",
  repeatedInputPrefixSharePercent: 0,
  batchEligibleSharePercent: 0,
  canWaitUpTo24hSharePercent: 0,
};

describe("C2 context compatibility", () => {
  it("evaluates strict maximum compatibility", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
        maximumOutputTokensPerRequest: 500,
      },
    });
    expect(result.status).toBe("strict_maximum");
    expect(result.compatible).toBe(true);
    expect(result.strict).toBe(true);
    expect(result.averageOnly).toBe(false);
  });

  it("returns strict exceeded for maximum context overflow", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 1499,
      candidateMaxOutputTokens: 500,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
        maximumOutputTokensPerRequest: 500,
      },
    });
    expect(result.status).toBe("exceeded");
    expect(result.strict).toBe(true);
    expect(result.averageOnly).toBe(false);
  });

  it("returns strict exceeded for max-output overflow", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 499,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
        maximumOutputTokensPerRequest: 500,
      },
    });
    expect(result.status).toBe("exceeded");
    expect(result.strict).toBe(true);
  });

  it("evaluates strict percentile compatibility", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      strictContextPercentile: 95,
      contextDistribution: {
        percentiles: [
          {
            percentile: 95,
            inputTokensPerRequest: 1000,
            outputTokensPerRequest: 500,
          },
        ],
      },
    });
    expect(result.status).toBe("strict_percentile");
    expect(result.strict).toBe(true);
  });

  it("rejects unavailable strict percentile without average fallback", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      strictContextPercentile: 99,
      contextDistribution: {
        percentiles: [
          {
            percentile: 95,
            inputTokensPerRequest: 1000,
            outputTokensPerRequest: 500,
          },
        ],
      },
    });
    expect(result.status).toBe("unknown");
    expect(result.warnings[0]?.code).toBe(
      "strict_percentile_unavailable",
    );
  });

  it("rejects invalid strict percentile", () => {
    for (const percentile of [0, 101, -1, Number.NaN]) {
      const result = evaluateContextCompatibility({
        workload,
        candidateContextWindowTokens: 2000,
        candidateMaxOutputTokens: 500,
        strictContextPercentile: percentile,
      });
      expect(result.status).toBe("unknown");
      expect(result.warnings[0]?.code).toBe(
        "invalid_strict_percentile",
      );
    }
  });

  it("rejects duplicate percentile entries", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      strictContextPercentile: 95,
      contextDistribution: {
        percentiles: [
          { percentile: 95, inputTokensPerRequest: 900, outputTokensPerRequest: 400 },
          { percentile: 95, inputTokensPerRequest: 1000, outputTokensPerRequest: 500 },
        ],
      },
    });
    expect(result.status).toBe("unknown");
    expect(result.warnings[0]?.code).toBe("duplicate_percentile");
  });

  it("reports average-only estimate", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
    });
    expect(result.status).toBe("average_estimate");
    expect(result.compatible).toBe(true);
    expect(result.strict).toBe(false);
    expect(result.averageOnly).toBe(true);
  });

  it("reports average-only context exceeded with average flags", () => {
    const result = evaluateContextCompatibility({
      workload: {
        ...workload,
        averageInputTokensPerRequest: 1900,
        averageOutputTokensPerRequest: 200,
      },
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
    });
    expect(result.status).toBe("exceeded");
    expect(result.strict).toBe(false);
    expect(result.averageOnly).toBe(true);
  });

  it("returns unknown for missing candidate metadata", () => {
    const result = evaluateContextCompatibility({
      workload,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
        maximumOutputTokensPerRequest: 500,
      },
    });
    expect(result.status).toBe("unknown");
  });

  it("returns unknown for partial maximum metadata", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
      },
    });
    expect(result.status).toBe("unknown");
  });

  it("returns unknown for missing or invalid distribution values", () => {
    const result = evaluateContextCompatibility({
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
      contextDistribution: {
        maximumInputTokensPerRequest: 1000,
        maximumOutputTokensPerRequest: -1,
      },
    });
    expect(result.status).toBe("unknown");
  });

  it("is deterministic for identical inputs", () => {
    const input = {
      workload,
      candidateContextWindowTokens: 2000,
      candidateMaxOutputTokens: 500,
    };
    expect(evaluateContextCompatibility(input)).toEqual(
      evaluateContextCompatibility(input),
    );
  });
});
