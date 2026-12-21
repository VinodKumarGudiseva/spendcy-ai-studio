import type { AIProviderId, ModelPricingVariant } from "@/lib/domain/types";

export interface C4TrustedContextModel {
  providerId: AIProviderId;
  modelId: string;
  variants: readonly ModelPricingVariant[];
}

const haikuVariant: ModelPricingVariant = Object.freeze({
  label: "Prompts over 100,000 tokens",
  contextLengthMinTokens: 100_001,
  inputPerMillionTokens: 0.5,
  outputPerMillionTokens: 2.5,
  cachedInputPerMillionTokens: 0.05,
  effectiveAt: "unavailable",
  sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
  lastVerifiedAt: "2026-12-18",
});

/** C4-owned model identity and context-pricing snapshot; independent of mutable catalogue objects. */
const contextModelIdentityPairs = [
    ["openai", "gpt-6.3-astra"], ["openai", "gpt-6.2-sol"], ["openai", "gpt-6-luna"],
    ["anthropic", "claude-fable-5-2"], ["anthropic", "claude-sonnet-5-5"],
    ["google-gemini", "gemini-4-carbon"], ["google-gemini", "gemini-4-neon"], ["google-gemini", "gemini-3.5-flash-lite"],
    ["mistral", "mistral-large-4"], ["mistral", "mistral-small-4"], ["mistral", "mistral-5-nano"], ["mistral", "ministral-3-3b-25-12"],
    ["deepseek", "deepseek-flash"], ["deepseek", "deepseek-v4-pro"],
    ["groq", "openai/gpt-oss-120b"], ["groq", "openai/gpt-oss-20b"], ["groq", "openai/gpt-oss-safeguard-20b"],
    ["together", "zai-org/GLM-5.3"], ["together", "zai-org/GLM-5.3-Flash"], ["together", "Qwen/Qwen3.5-9B"],
 ] as const satisfies readonly (readonly [AIProviderId, string])[];

export const C4_TRUSTED_CONTEXT_MODELS: readonly C4TrustedContextModel[] = Object.freeze([
  ...contextModelIdentityPairs.map(([providerId, modelId]) => Object.freeze({ providerId, modelId, variants: Object.freeze([]) })),
  Object.freeze({ providerId: "anthropic", modelId: "claude-haiku-5-5", variants: Object.freeze([haikuVariant]) }),
]);

export type C4ContextVariantMatch =
  | { status: "none" }
  | { status: "single"; variant: ModelPricingVariant }
  | { status: "ambiguous" };

export function matchC4ContextVariant(variants: readonly ModelPricingVariant[], tokens: number): C4ContextVariantMatch {
  const matches = variants.filter((variant) =>
    (variant.contextLengthMinTokens === undefined || tokens >= variant.contextLengthMinTokens) &&
    (variant.contextLengthMaxTokens === undefined || tokens <= variant.contextLengthMaxTokens),
  );
  if (matches.length > 1) return { status: "ambiguous" };
  return matches.length === 1 ? { status: "single", variant: matches[0] } : { status: "none" };
}
