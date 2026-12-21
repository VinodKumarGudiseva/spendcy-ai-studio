import type {
  ContextCompatibilityResult,
  ContextEvaluationInput,
  ContextPercentile,
  C2Warning,
} from "@/lib/cost-engine/c2/types";

function unknownResult(
  input: ContextEvaluationInput,
  warnings: readonly C2Warning[],
): ContextCompatibilityResult {
  return {
    status: "unknown",
    compatible: false,
    strict: false,
    averageOnly: false,
    requestedInputTokens:
      input.workload.averageInputTokensPerRequest,
    requestedOutputTokens:
      input.workload.averageOutputTokensPerRequest,
    contextWindowTokens: input.candidateContextWindowTokens,
    maxOutputTokens: input.candidateMaxOutputTokens,
    warnings,
  };
}

function validDistributionPercentile(
  percentile: ContextPercentile,
): boolean {
  return (
    Number.isFinite(percentile.percentile) &&
    percentile.percentile > 0 &&
    percentile.percentile <= 100 &&
    Number.isSafeInteger(percentile.inputTokensPerRequest) &&
    percentile.inputTokensPerRequest > 0 &&
    Number.isSafeInteger(percentile.outputTokensPerRequest) &&
    percentile.outputTokensPerRequest >= 0
  );
}

export function evaluateContextCompatibility(
  input: ContextEvaluationInput,
): ContextCompatibilityResult {
  const inputTokens =
    input.workload.averageInputTokensPerRequest;
  const outputTokens =
    input.workload.averageOutputTokensPerRequest;

  if (input.strictContextPercentile !== undefined) {
    if (
      !Number.isFinite(input.strictContextPercentile) ||
      input.strictContextPercentile <= 0 ||
      input.strictContextPercentile > 100
    ) {
      return unknownResult(input, [{
        code: "invalid_strict_percentile",
        message: "Strict percentile must be in the interval (0,100].",
      }]);
    }

    const percentiles = input.contextDistribution?.percentiles ?? [];
    const seen = new Set<number>();
    for (const percentile of percentiles) {
      if (seen.has(percentile.percentile)) {
        return unknownResult(input, [{
          code: "duplicate_percentile",
          message: "Duplicate strict percentile entries are invalid.",
        }]);
      }
      seen.add(percentile.percentile);
      if (!validDistributionPercentile(percentile)) {
        return unknownResult(input, [{
          code: "context_metadata_unknown",
          message: "Strict percentile distribution values are invalid.",
        }]);
      }
    }

    const matching = percentiles.filter(
      (percentile) =>
        percentile.percentile === input.strictContextPercentile,
    );
    if (matching.length !== 1) {
      return unknownResult(input, [{
        code: "strict_percentile_unavailable",
        message:
          "The requested strict percentile is unavailable; average fallback is prohibited.",
      }]);
    }

    if (
      input.candidateContextWindowTokens === undefined ||
      input.candidateMaxOutputTokens === undefined
    ) {
      return unknownResult(input, [{
        code: "context_metadata_unknown",
        message:
          "Candidate context window or max-output metadata is missing.",
      }]);
    }

    const strictInput = matching[0].inputTokensPerRequest;
    const strictOutput = matching[0].outputTokensPerRequest;
    if (
      strictInput + strictOutput >
      input.candidateContextWindowTokens
    ) {
      return {
        status: "exceeded",
        compatible: false,
        strict: true,
        averageOnly: false,
        requestedInputTokens: strictInput,
        requestedOutputTokens: strictOutput,
        contextWindowTokens:
          input.candidateContextWindowTokens,
        maxOutputTokens: input.candidateMaxOutputTokens,
        warnings: [{
          code: "context_limit_exceeded",
          message:
            "Strict percentile input plus output exceeds the candidate context window.",
        }],
      };
    }
    if (strictOutput > input.candidateMaxOutputTokens) {
      return {
        status: "exceeded",
        compatible: false,
        strict: true,
        averageOnly: false,
        requestedInputTokens: strictInput,
        requestedOutputTokens: strictOutput,
        contextWindowTokens:
          input.candidateContextWindowTokens,
        maxOutputTokens: input.candidateMaxOutputTokens,
        warnings: [{
          code: "output_limit_exceeded",
          message:
            "Strict percentile output exceeds the candidate max-output limit.",
        }],
      };
    }

    return {
      status: "strict_percentile",
      compatible: true,
      strict: true,
      averageOnly: false,
      requestedInputTokens: strictInput,
      requestedOutputTokens: strictOutput,
      contextWindowTokens:
        input.candidateContextWindowTokens,
      maxOutputTokens: input.candidateMaxOutputTokens,
      warnings: [],
    };
  }

  const distribution = input.contextDistribution;
  if (
    distribution?.maximumInputTokensPerRequest !== undefined ||
    distribution?.maximumOutputTokensPerRequest !== undefined
  ) {
    if (
      distribution.maximumInputTokensPerRequest === undefined ||
      distribution.maximumOutputTokensPerRequest === undefined
    ) {
      return unknownResult(input, [{
        code: "context_metadata_unknown",
        message:
          "Strict maximum input and output values must be supplied together.",
      }]);
    }
    if (
      !Number.isSafeInteger(
        distribution.maximumInputTokensPerRequest,
      ) ||
      distribution.maximumInputTokensPerRequest <= 0 ||
      !Number.isSafeInteger(
        distribution.maximumOutputTokensPerRequest,
      ) ||
      distribution.maximumOutputTokensPerRequest < 0
    ) {
      return unknownResult(input, [{
        code: "context_metadata_unknown",
        message:
          "Strict maximum context values are invalid.",
      }]);
    }
    if (
      input.candidateContextWindowTokens === undefined ||
      input.candidateMaxOutputTokens === undefined
    ) {
      return unknownResult(input, [{
        code: "context_metadata_unknown",
        message:
          "Candidate context window or max-output metadata is missing.",
      }]);
    }

    const maximumInput =
      distribution.maximumInputTokensPerRequest;
    const maximumOutput =
      distribution.maximumOutputTokensPerRequest;

    if (
      maximumInput + maximumOutput >
      input.candidateContextWindowTokens
    ) {
      return {
        status: "exceeded",
        compatible: false,
        strict: true,
        averageOnly: false,
        requestedInputTokens: maximumInput,
        requestedOutputTokens: maximumOutput,
        contextWindowTokens:
          input.candidateContextWindowTokens,
        maxOutputTokens: input.candidateMaxOutputTokens,
        warnings: [{
          code: "context_limit_exceeded",
          message:
            "Maximum input plus maximum output exceeds the candidate context window.",
        }],
      };
    }
    if (maximumOutput > input.candidateMaxOutputTokens) {
      return {
        status: "exceeded",
        compatible: false,
        strict: true,
        averageOnly: false,
        requestedInputTokens: maximumInput,
        requestedOutputTokens: maximumOutput,
        contextWindowTokens:
          input.candidateContextWindowTokens,
        maxOutputTokens: input.candidateMaxOutputTokens,
        warnings: [{
          code: "output_limit_exceeded",
          message:
            "Maximum output exceeds the candidate max-output limit.",
        }],
      };
    }

    return {
      status: "strict_maximum",
      compatible: true,
      strict: true,
      averageOnly: false,
      requestedInputTokens: maximumInput,
      requestedOutputTokens: maximumOutput,
      contextWindowTokens:
        input.candidateContextWindowTokens,
      maxOutputTokens: input.candidateMaxOutputTokens,
      warnings: [],
    };
  }

  if (
    input.candidateContextWindowTokens === undefined ||
    input.candidateMaxOutputTokens === undefined
  ) {
    return unknownResult(input, [{
      code: "context_metadata_unknown",
      message:
        "Candidate context window or max-output metadata is missing.",
    }]);
  }
  if (
    !Number.isSafeInteger(inputTokens) ||
    inputTokens <= 0 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  ) {
    return unknownResult(input, [{
      code: "context_metadata_unknown",
      message:
        "Workload average input/output values are invalid.",
    }]);
  }

  if (
    inputTokens + outputTokens >
    input.candidateContextWindowTokens
  ) {
    return {
      status: "exceeded",
      compatible: false,
      strict: false,
      averageOnly: true,
      requestedInputTokens: inputTokens,
      requestedOutputTokens: outputTokens,
      contextWindowTokens:
        input.candidateContextWindowTokens,
      maxOutputTokens: input.candidateMaxOutputTokens,
      warnings: [{
        code: "context_limit_exceeded",
        message:
          "Average input plus average output exceeds the candidate context window.",
      }],
    };
  }
  if (outputTokens > input.candidateMaxOutputTokens) {
    return {
      status: "exceeded",
      compatible: false,
      strict: false,
      averageOnly: true,
      requestedInputTokens: inputTokens,
      requestedOutputTokens: outputTokens,
      contextWindowTokens:
        input.candidateContextWindowTokens,
      maxOutputTokens: input.candidateMaxOutputTokens,
      warnings: [{
        code: "output_limit_exceeded",
        message:
          "Average output exceeds the candidate max-output limit.",
      }],
    };
  }

  return {
    status: "average_estimate",
    compatible: true,
    strict: false,
    averageOnly: true,
    requestedInputTokens: inputTokens,
    requestedOutputTokens: outputTokens,
    contextWindowTokens:
      input.candidateContextWindowTokens,
    maxOutputTokens: input.candidateMaxOutputTokens,
    warnings: [{
      code: "average_context_estimate",
      message:
        "Context compatibility is estimated from average token counts.",
    }],
  };
}
