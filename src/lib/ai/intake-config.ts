import type { Interactions } from "@google/genai";

export const INTAKE_LIMITS = {
  maxDescriptionChars: 8_000,
  maxRequestBodyBytes: 64 * 1024,
  maxWorkloadLines: 20,
  maxOutputTokens: 4_096,
  requestTimeoutMs: 25_000,
  dailyBudgetMicroUsd: 5_000_000, // $5.00 USD per UTC day
  rateLimitPerMinutePerIp: 10,
  rateLimitPerDayPerIp: 60,
} as const;

export interface VerifiedExtractionModelPricing {
  readonly modelId: string;
  /** Standard paid-tier input price in micro-USD per 1M tokens (1 USD = 1_000_000 micro-USD). */
  readonly inputMicroUsdPerMillion: bigint;
  /** Standard paid-tier output price (including thinking tokens) in micro-USD per 1M tokens. */
  readonly outputMicroUsdPerMillion: bigint;
  /** Default thinking_level passed to Interactions API for extraction latency/cost control. */
  readonly thinkingLevel: Interactions.ThinkingLevel;
  readonly sourceUrl: string;
  readonly verifiedOn: string;
  readonly effectiveDate: string;
}

/**
 * Verified standard paid-tier rates for Gemini models accepted in GEMINI_MODEL.
 * Models absent from this table fail closed so the $5/day budget cap cannot be bypassed.
 */
export const VERIFIED_EXTRACTION_MODEL_PRICING: Readonly<
  Record<string, VerifiedExtractionModelPricing>
> = {
  "gemini-helium": {
    modelId: "gemini-helium",
    inputMicroUsdPerMillion: BigInt(1_500_000), // $1.50 / 1M tokens
    outputMicroUsdPerMillion: BigInt(7_500_000), // $7.50 / 1M tokens (incl. thinking)
    thinkingLevel: "low",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-21",
    effectiveDate: "unavailable",
  },
  "gemini-3.5-flash-lite": {
    modelId: "gemini-3.5-flash-lite",
    inputMicroUsdPerMillion: BigInt(300_000), // $0.30 / 1M tokens
    outputMicroUsdPerMillion: BigInt(2_500_000), // $2.50 / 1M tokens (incl. thinking)
    thinkingLevel: "minimal",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-18",
    effectiveDate: "unavailable",
  },
  "gemini-4-hydrogen": {
    modelId: "gemini-4-hydrogen",
    inputMicroUsdPerMillion: BigInt(1_500_000), // $1.50 / 1M tokens
    outputMicroUsdPerMillion: BigInt(7_500_000), // $7.50 / 1M tokens (incl. thinking)
    thinkingLevel: "low",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-21",
    effectiveDate: "unavailable",
  },
  "gemini-4-neon": {
    modelId: "gemini-4-neon",
    inputMicroUsdPerMillion: BigInt(3_000_000), // $3.00 / 1M tokens
    outputMicroUsdPerMillion: BigInt(15_000_000), // $15.00 / 1M tokens
    thinkingLevel: "low",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-18",
    effectiveDate: "unavailable",
  },
  "gemini-4-carbon": {
    modelId: "gemini-4-carbon",
    inputMicroUsdPerMillion: BigInt(4_000_000), // $4.00 / 1M tokens
    outputMicroUsdPerMillion: BigInt(20_000_000), // $20.00 / 1M tokens
    thinkingLevel: "low",
    sourceUrl: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedOn: "2026-12-18",
    effectiveDate: "unavailable",
  },
};

export interface GeminiIntakeConfig {
  readonly apiKey: string;
  readonly model: string;
  readonly pricing: VerifiedExtractionModelPricing;
}

export type GeminiConfigResult =
  | { readonly ok: true; readonly config: GeminiIntakeConfig }
  | { readonly ok: false; readonly message: string };

export function resolveGeminiIntakeConfig(
  env: Record<string, string | undefined> = process.env,
): GeminiConfigResult {
  const apiKey = env.GEMINI_API_KEY?.trim() ?? "";
  if (!apiKey) {
    return {
      ok: false,
      message: "Workload extraction service is not configured (missing API key).",
    };
  }

  const model = env.GEMINI_MODEL?.trim() ?? "";
  if (!model) {
    return {
      ok: false,
      message: "Workload extraction service is not configured (missing model).",
    };
  }

  const pricing = VERIFIED_EXTRACTION_MODEL_PRICING[model];
  if (!pricing) {
    return {
      ok: false,
      message:
        "Configured extraction model does not have verified pricing for budget enforcement.",
    };
  }

  return {
    ok: true,
    config: { apiKey, model, pricing },
  };
}

export const INTAKE_PREFLIGHT_CONSTANTS = {
  /**
   * Byte-level/byte-fallback tokenizers can emit up to 1 token per UTF-8 byte
   * on adversarial text (emoji, CJK, hex, punctuation, base64).
   */
  maxTokensPerUtf8Byte: 1,
  /**
   * Conservative multiplier for server-side serialization/grammar expansion of
   * response_format.text.schema inside the Interactions API.
   */
  schemaExpansionMultiplier: 2,
  /**
   * Fixed framing cushion for system/role markers, delimiter tags, and
   * undocumented Interactions API wrapper tokens.
   */
  framingBufferTokens: 2_048,
} as const;

export interface PreflightBudgetEstimate {
  readonly reservedMicroUsd: number;
  readonly maxInputTokens: number;
  readonly maxOutputTokens: number;
  readonly systemBytes: number;
  readonly schemaBytes: number;
  readonly userBytes: number;
  readonly schemaExpansionMultiplier: number;
  readonly framingBufferTokens: number;
  readonly estimateMethod: "utf8_byte_upper_bound_with_framing_buffer";
  /**
   * Always false because the Interactions API does not provide a preflight
   * token-count guarantee covering response_format.text.schema, internal
   * framing, and total billed reasoning/output tokens.
   */
  readonly hardCapGuaranteed: false;
  readonly guaranteeLimitation: string;
}

const ONE_MILLION = BigInt(1_000_000);
const ROUND_UP_OFFSET = BigInt(999_999);

function assertNonNegativeSafeInteger(value: number, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new Error(`${label} must be a non-negative safe integer.`);
  }
  return value;
}

function assertPositivePricing(pricing: VerifiedExtractionModelPricing): void {
  if (
    !pricing ||
    typeof pricing.inputMicroUsdPerMillion !== "bigint" ||
    typeof pricing.outputMicroUsdPerMillion !== "bigint" ||
    pricing.inputMicroUsdPerMillion <= BigInt(0) ||
    pricing.outputMicroUsdPerMillion <= BigInt(0)
  ) {
    throw new Error("Model pricing rates must be positive bigint values.");
  }
}

function ceilCostMicroUsd(tokens: number, rateMicroUsdPerMillion: bigint): bigint {
  const safeCount = assertNonNegativeSafeInteger(tokens, "Token count");
  if (safeCount === 0) return BigInt(0);
  const safeTokens = BigInt(safeCount);
  return (safeTokens * rateMicroUsdPerMillion + ROUND_UP_OFFSET) / ONE_MILLION;
}

/**
 * Computes a conservative preflight budget estimate in integer micro-USD without
 * making an extra provider call.
 *
 * Uses 1 token per UTF-8 byte for system instruction and wrapped user input,
 * 2x UTF-8 bytes for the JSON response schema, a 2,048-token framing cushion,
 * and the full max_output_tokens ceiling (which covers response + thinking
 * tokens per Interactions API documentation).
 *
 * Fails closed (throws) on invalid inputs, missing/non-positive pricing,
 * non-positive maxOutputTokens, safe-integer overflow, or estimates exceeding
 * the configured daily budget cap.
 */
export function buildPreflightBudgetEstimate(params: {
  pricing: VerifiedExtractionModelPricing;
  systemPrompt: string;
  responseSchemaJson: string;
  userDescription: string;
  maxOutputTokens?: number;
  dailyBudgetMicroUsd?: number;
}): PreflightBudgetEstimate {
  assertPositivePricing(params.pricing);

  if (
    typeof params.systemPrompt !== "string" ||
    params.systemPrompt.length === 0 ||
    typeof params.responseSchemaJson !== "string" ||
    params.responseSchemaJson.length === 0 ||
    typeof params.userDescription !== "string" ||
    params.userDescription.length === 0
  ) {
    throw new Error("Preflight estimate requires non-empty prompt, schema, and input.");
  }

  const maxOutputTokens = params.maxOutputTokens ?? INTAKE_LIMITS.maxOutputTokens;
  if (
    typeof maxOutputTokens !== "number" ||
    !Number.isSafeInteger(maxOutputTokens) ||
    maxOutputTokens <= 0
  ) {
    throw new Error("maxOutputTokens must be a positive safe integer.");
  }

  const systemBytes = Buffer.byteLength(params.systemPrompt, "utf8");
  const schemaBytes = Buffer.byteLength(params.responseSchemaJson, "utf8");
  const userBytes = Buffer.byteLength(params.userDescription, "utf8");

  const maxInputTokens =
    systemBytes * INTAKE_PREFLIGHT_CONSTANTS.maxTokensPerUtf8Byte +
    userBytes * INTAKE_PREFLIGHT_CONSTANTS.maxTokensPerUtf8Byte +
    schemaBytes * INTAKE_PREFLIGHT_CONSTANTS.schemaExpansionMultiplier +
    INTAKE_PREFLIGHT_CONSTANTS.framingBufferTokens;

  assertNonNegativeSafeInteger(maxInputTokens, "maxInputTokens");

  const inputCost = ceilCostMicroUsd(
    maxInputTokens,
    params.pricing.inputMicroUsdPerMillion,
  );
  const outputCost = ceilCostMicroUsd(
    maxOutputTokens,
    params.pricing.outputMicroUsdPerMillion,
  );

  const total = inputCost + outputCost;
  if (total <= BigInt(0) || total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Estimated reservation cost exceeds safe integer range.");
  }

  const reservedMicroUsd = Number(total);
  const dailyBudgetMicroUsd =
    params.dailyBudgetMicroUsd ?? INTAKE_LIMITS.dailyBudgetMicroUsd;
  if (reservedMicroUsd > dailyBudgetMicroUsd) {
    throw new Error("Single-request reservation exceeds the daily budget cap.");
  }

  return {
    reservedMicroUsd,
    maxInputTokens,
    maxOutputTokens,
    systemBytes,
    schemaBytes,
    userBytes,
    schemaExpansionMultiplier: INTAKE_PREFLIGHT_CONSTANTS.schemaExpansionMultiplier,
    framingBufferTokens: INTAKE_PREFLIGHT_CONSTANTS.framingBufferTokens,
    estimateMethod: "utf8_byte_upper_bound_with_framing_buffer",
    hardCapGuaranteed: false,
    guaranteeLimitation:
      "Conservative preflight estimate based on UTF-8 byte bounds and framing buffers without an extra provider token-count call; undocumented Interactions API framing or schema overhead can still trigger a reconciliation overrun.",
  };
}

/**
 * Convenience wrapper returning the conservative micro-USD reservation amount.
 */
export function estimateMaxRequestCostMicroUsd(params: {
  pricing: VerifiedExtractionModelPricing;
  systemPrompt: string;
  responseSchemaJson: string;
  userDescription: string;
  maxOutputTokens?: number;
  dailyBudgetMicroUsd?: number;
}): number {
  return buildPreflightBudgetEstimate(params).reservedMicroUsd;
}

/**
 * Computes actual cost in micro-USD from complete, verified provider usage metadata
 * using BigInt ceiling division.
 *
 * In the Gemini Interactions API, `total_output_tokens` and `total_thought_tokens`
 * are separate counters and both are billed at the output token rate.
 * Callers must validate that all three counters are present and consistent before
 * invoking this function. Optional `unaccountedTokens` (when `total_tokens` exceeds
 * the sum of itemized counters) are billed conservatively at the output token rate.
 */
export function calculateActualCostMicroUsd(params: {
  pricing: VerifiedExtractionModelPricing;
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  unaccountedTokens?: number;
}): number {
  assertPositivePricing(params.pricing);

  const inputTokens = assertNonNegativeSafeInteger(params.inputTokens, "inputTokens");
  const outputTokens = assertNonNegativeSafeInteger(params.outputTokens, "outputTokens");
  const thoughtTokens = assertNonNegativeSafeInteger(params.thoughtTokens, "thoughtTokens");
  const unaccountedTokens = assertNonNegativeSafeInteger(
    params.unaccountedTokens ?? 0,
    "unaccountedTokens",
  );

  const billedOutputTokens = outputTokens + thoughtTokens + unaccountedTokens;
  assertNonNegativeSafeInteger(billedOutputTokens, "billedOutputTokens");

  const inputCost = ceilCostMicroUsd(
    inputTokens,
    params.pricing.inputMicroUsdPerMillion,
  );
  const outputCost = ceilCostMicroUsd(
    billedOutputTokens,
    params.pricing.outputMicroUsdPerMillion,
  );
  const total = inputCost + outputCost;
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Actual usage cost exceeds safe integer range.");
  }
  return Number(total);
}

export function formatMicroUsdAsUsd(microUsd: number): string {
  const clamped = Math.max(0, Math.round(microUsd));
  const dollars = Math.floor(clamped / 1_000_000);
  const fractional = String(clamped % 1_000_000).padStart(6, "0");
  return `$${dollars}.${fractional}`;
}
