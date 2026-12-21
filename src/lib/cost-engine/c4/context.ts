import { C4ContextBucketResolutionInputSchema, C4ContextPricingResolutionInputSchema, C4ContextProfileSchema } from "@/lib/cost-engine/c4/schemas";
import { canonicalC4PricingVariantIdentity } from "@/lib/cost-engine/c4/evidence";
import { c4DateOrdinal, isC4CalendarDate, isC4DateWithinEffectivePeriod } from "@/lib/cost-engine/c4/dates";
import { captureTrustedC4FreshnessAge } from "@/lib/cost-engine/c4/freshness";
import { C4_TRUSTED_CONTEXT_MODELS, matchC4ContextVariant } from "@/lib/cost-engine/c4/context-catalogue";
import type { WorkloadLine, AIProviderId, ModelPricingVariant } from "@/lib/domain/types";
import type {
  C4BaseContextCoverageEvidence,
  C4ContextAllocation,
  C4ContextProfile,
  C4ContextResolution,
  C4Warning,
} from "@/lib/cost-engine/c4/types";

const ANTHROPIC_PRICING_URL = "https://platform.claude.com/docs/en/about-claude/pricing";

/** Official pricing evidence says the Haiku base tier applies through 100,000 prompt tokens. */
export const C4_BASE_CONTEXT_COVERAGE: readonly C4BaseContextCoverageEvidence[] = Object.freeze([
  Object.freeze({
    evidenceId: "anthropic-haiku-5-5-base-context-through-100k-20261219",
    providerId: "anthropic",
    modelId: "claude-haiku-5-5",
    pricingVariantIdentity: "base",
    minimumContextTokens: 0,
    maximumContextTokens: 100_000,
    sourceUrl: ANTHROPIC_PRICING_URL,
    verificationDate: "2026-12-19",
    status: "verified",
  }),
]);

export type C4ContextBucketResolution =
  | { status: "resolved"; allocation: C4ContextAllocation }
  | { status: "warning"; warning: C4Warning };

function safelySnapshot<T>(schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } }, value: unknown): T | undefined {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const source = value as Record<string, unknown>;
    const policy = source.freshnessPolicy as { verificationMaxAgeDays?: unknown } | null | undefined;
    const copied = Object.fromEntries(Object.keys(source).filter((key) => key !== "freshnessPolicy").map((key) => [key, source[key]]));
    copied.freshnessPolicy = { verificationMaxAgeDays: policy?.verificationMaxAgeDays };
    const parsed = schema.safeParse(structuredClone(copied));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function invalidBucketInput(): C4ContextBucketResolution {
  return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Context bucket input is malformed or could not be safely inspected." } };
}

function isOfficialAnthropicUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "anthropic.com" || url.hostname.endsWith(".anthropic.com") || url.hostname === "claude.com" || url.hostname.endsWith(".claude.com"));
  } catch {
    return false;
  }
}

export function resolveC4ContextBucket(input: {
  providerId: AIProviderId;
  modelId: string;
  inputContextTokensPerRequest: number;
  asOfDate: string;
  freshnessPolicy: { verificationMaxAgeDays: number };
}): C4ContextBucketResolution {
  const request = safelySnapshot(C4ContextBucketResolutionInputSchema, input);
  if (!request) return invalidBucketInput();
  return resolveC4ContextBucketWithAge(request, captureTrustedC4FreshnessAge(request.freshnessPolicy));
}

function resolveC4ContextBucketWithAge(input: {
  providerId: AIProviderId;
  modelId: string;
  inputContextTokensPerRequest: number;
  asOfDate: string;
}, freshnessMaxAgeDays: number | undefined): C4ContextBucketResolution {
  const warning = (code: C4Warning["code"], message: string): C4ContextBucketResolution => ({
    status: "warning",
    warning: { code, message, providerId: input.providerId, modelId: input.modelId },
  });
  const asOfOrdinal = c4DateOrdinal(input.asOfDate);
  if (asOfOrdinal === undefined || freshnessMaxAgeDays === undefined) {
    return warning("c4_context_profile_invalid", "Context evidence requires a valid as-of date and trusted freshness policy.");
  }
  const model = C4_TRUSTED_CONTEXT_MODELS.find((entry) => entry.providerId === input.providerId && entry.modelId === input.modelId);
  if (!model) return warning("c4_model_not_found", "The provider-qualified model is absent from MODEL_REGISTRY.");
  const variantMatch = matchC4ContextVariant(model.variants, input.inputContextTokensPerRequest);
  const matchingBase = C4_BASE_CONTEXT_COVERAGE.filter((evidence) => {
    const trusted = C4_BASE_CONTEXT_COVERAGE.find((candidate) => candidate.evidenceId === evidence.evidenceId);
    const verificationOrdinal = c4DateOrdinal(evidence.verificationDate);
    return Boolean(trusted &&
    trusted.providerId === evidence.providerId &&
    trusted.modelId === evidence.modelId &&
    trusted.pricingVariantIdentity === evidence.pricingVariantIdentity &&
    trusted.minimumContextTokens === evidence.minimumContextTokens &&
    trusted.maximumContextTokens === evidence.maximumContextTokens &&
    trusted.sourceUrl === evidence.sourceUrl &&
    trusted.verificationDate === evidence.verificationDate &&
    trusted.status === evidence.status &&
    trusted.effectiveFrom === evidence.effectiveFrom &&
    trusted.effectiveThrough === evidence.effectiveThrough &&
    evidence.providerId === input.providerId &&
    evidence.modelId === input.modelId &&
    evidence.pricingVariantIdentity === "base" &&
    evidence.status === "verified" &&
    Number.isSafeInteger(evidence.minimumContextTokens) &&
    Number.isSafeInteger(evidence.maximumContextTokens) &&
    evidence.minimumContextTokens >= 0 &&
    evidence.minimumContextTokens <= evidence.maximumContextTokens &&
    input.inputContextTokensPerRequest >= evidence.minimumContextTokens &&
    input.inputContextTokensPerRequest <= evidence.maximumContextTokens &&
    verificationOrdinal !== undefined &&
    verificationOrdinal <= asOfOrdinal &&
    asOfOrdinal - verificationOrdinal <= freshnessMaxAgeDays &&
    isC4DateWithinEffectivePeriod(input.asOfDate, evidence.effectiveFrom, evidence.effectiveThrough) &&
    isOfficialAnthropicUrl(evidence.sourceUrl));
  });

  if (variantMatch.status === "ambiguous" || matchingBase.length > 1 || (variantMatch.status === "single" && matchingBase.length > 0)) {
    return warning("c4_context_variant_ambiguous", "The context bucket matches overlapping or ambiguous pricing coverage.");
  }
  if (variantMatch.status === "single") {
    const variant = variantMatch.variant;
    return {
      status: "resolved",
      allocation: {
        pricingVariantIdentity: canonicalC4PricingVariantIdentity(variant),
        requestCount: BigInt(1),
        variant,
      },
    };
  }
  if (matchingBase.length === 1) {
    return {
      status: "resolved",
      allocation: { pricingVariantIdentity: "base", requestCount: BigInt(1), variant: null },
    };
  }
  return warning("c4_context_variant_missing", "No verified base or variant pricing evidence covers this context bucket.");
}

export function resolveC4ContextProfile(input: {
  workload: Pick<WorkloadLine, "providerId" | "modelId" | "monthlyRequestVolume">;
  asOfDate: string;
  freshnessPolicy: { verificationMaxAgeDays: number };
  profile?: C4ContextProfile;
}): C4ContextResolution {
  const request = safelySnapshot(C4ContextPricingResolutionInputSchema, input);
  if (!request) return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Context pricing input is malformed or could not be safely inspected." } };
  const { workload } = request;
  const freshnessMaxAgeDays = captureTrustedC4FreshnessAge(request.freshnessPolicy);
  if (!isC4CalendarDate(request.asOfDate) || freshnessMaxAgeDays === undefined) {
    return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Context resolution requires a valid as-of date and trusted evidence freshness policy.", providerId: workload.providerId, modelId: workload.modelId } };
  }
  const model = C4_TRUSTED_CONTEXT_MODELS.find((entry) => entry.providerId === workload.providerId && entry.modelId === workload.modelId);
  if (!model) return { status: "warning", warning: { code: "c4_model_not_found", message: "The provider-qualified workload model is absent from MODEL_REGISTRY.", providerId: workload.providerId, modelId: workload.modelId } };
  if (!Number.isSafeInteger(workload.monthlyRequestVolume) || workload.monthlyRequestVolume < 0) {
    return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "The original workload monthly request volume must be a nonnegative safe integer.", providerId: workload.providerId, modelId: workload.modelId } };
  }

  const contextVariants = model.variants;
  if (contextVariants.length === 0) {
    if (request.profile && (!C4ContextProfileSchema.safeParse(request.profile).success || request.profile.monthlyRequestVolume !== workload.monthlyRequestVolume || request.profile.buckets.reduce((sum, bucket) => sum + BigInt(bucket.requestCount), BigInt(0)) !== BigInt(workload.monthlyRequestVolume))) {
      return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "The context profile does not reconcile to the original workload request volume.", providerId: workload.providerId, modelId: workload.modelId } };
    }
    return { status: "resolved", allocations: workload.monthlyRequestVolume === 0 ? [] : [{ pricingVariantIdentity: "base", requestCount: BigInt(workload.monthlyRequestVolume), variant: null }] };
  }

  const profile = request.profile;
  if (!profile) return { status: "warning", warning: { code: "c4_context_profile_required", message: "Average input tokens do not establish the maximum or distribution needed to resolve context-tiered pricing.", providerId: workload.providerId, modelId: workload.modelId } };
  const parsed = C4ContextProfileSchema.safeParse(profile);
  if (!parsed.success) {
    return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Context profile fields must be valid nonnegative safe integers.", providerId: workload.providerId, modelId: workload.modelId } };
  }
  const profileRequestCount = profile.buckets.reduce((sum, bucket) => sum + BigInt(bucket.requestCount), BigInt(0));
  if (profile.monthlyRequestVolume !== workload.monthlyRequestVolume || profileRequestCount !== BigInt(workload.monthlyRequestVolume) || (workload.monthlyRequestVolume > 0 && profile.buckets.some((bucket) => bucket.requestCount <= 0))) {
    return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Context bucket counts and profile volume must reconcile exactly to the original workload monthly request volume.", providerId: workload.providerId, modelId: workload.modelId } };
  }
  if (workload.monthlyRequestVolume === 0) return { status: "resolved", allocations: [] };

  const allocated = new Map<string, { variant: ModelPricingVariant | null; count: bigint }>();
  for (const bucket of profile.buckets) {
    const resolution = resolveC4ContextBucketWithAge({
      providerId: workload.providerId,
      modelId: workload.modelId,
      inputContextTokensPerRequest: bucket.inputContextTokensPerRequest,
      asOfDate: request.asOfDate,
    }, freshnessMaxAgeDays);
    if (resolution.status === "warning") return resolution;
    const allocation = resolution.allocation;
    const existing = allocated.get(allocation.pricingVariantIdentity);
    allocated.set(allocation.pricingVariantIdentity, {
      variant: allocation.variant,
      count: (existing?.count ?? BigInt(0)) + BigInt(bucket.requestCount),
    });
  }
  const allocations = [...allocated.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([pricingVariantIdentity, value]) => ({ pricingVariantIdentity, requestCount: value.count, variant: value.variant }));
  if (allocations.reduce((sum, allocation) => sum + allocation.requestCount, BigInt(0)) !== BigInt(workload.monthlyRequestVolume)) {
    return { status: "warning", warning: { code: "c4_context_profile_invalid", message: "Resolved context request allocations do not reconcile to the original workload volume.", providerId: workload.providerId, modelId: workload.modelId } };
  }
  return { status: "resolved", allocations };
}
