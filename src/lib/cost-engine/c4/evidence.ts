import type { AIModel, AIProviderId, ModelPricingVariant } from "@/lib/domain/types";
import { MODEL_REGISTRY } from "@/lib/pricing/pricing-registry";
import { C4CanonicalVariantIdentityInputSchema, C4EvidenceResolutionContextSchema, C4FeatureEvidenceSchema, C4FeatureResolutionInputSchema } from "@/lib/cost-engine/c4/schemas";
import { c4DateOrdinal, isC4DateWithinEffectivePeriod } from "@/lib/cost-engine/c4/dates";
import { captureTrustedC4FreshnessAge } from "@/lib/cost-engine/c4/freshness";
import type {
  C4EvidenceFreshnessPolicy,
  C4EvidenceRegistry,
  C4EvidenceResolution,
  C4Feature,
  C4FeatureEvidenceRecord,
  C4Warning,
} from "@/lib/cost-engine/c4/types";

const VERIFIED_ON = "2026-12-19";
const ANTHROPIC_PRICING = "https://platform.claude.com/docs/en/about-claude/pricing";
const ANTHROPIC_CACHE = "https://platform.claude.com/docs/en/build-with-claude/prompt-caching";
const ANTHROPIC_BATCH = "https://platform.claude.com/docs/en/build-with-claude/batch-processing";
const GOOGLE_CACHE = "https://aistudio.google.com/docs/caching";

/** Identity is independent of object insertion order and identifies a full C1 billing variant. */
export function canonicalC4PricingVariantIdentity(
  variant?: Pick<ModelPricingVariant, "label" | "serviceTier" | "region" | "peakOrOffPeak" | "condition" | "contextLengthMinTokens" | "contextLengthMaxTokens">,
): string {
  if (variant === undefined) return "base";
  try {
    if (typeof variant !== "object") return "invalid";
    const cloned = structuredClone(variant);
    const projected = {
      label: cloned.label,
      serviceTier: cloned.serviceTier,
      region: cloned.region,
      peakOrOffPeak: cloned.peakOrOffPeak,
      condition: cloned.condition,
      contextLengthMinTokens: cloned.contextLengthMinTokens,
      contextLengthMaxTokens: cloned.contextLengthMaxTokens,
    };
    const parsed = C4CanonicalVariantIdentityInputSchema.safeParse(projected);
    if (!parsed.success) return "invalid";
    const snapshot = parsed.data;
    return JSON.stringify({
      label: snapshot.label,
      serviceTier: snapshot.serviceTier ?? null,
      region: snapshot.region ?? null,
      peakOrOffPeak: snapshot.peakOrOffPeak ?? null,
      condition: snapshot.condition ?? null,
      contextLengthMinTokens: snapshot.contextLengthMinTokens ?? null,
      contextLengthMaxTokens: snapshot.contextLengthMaxTokens ?? null,
    });
  } catch {
    return "invalid";
  }
}

const featureEvidence: readonly C4FeatureEvidenceRecord[] = [
  {
    evidenceId: "anthropic-fable-5-2-batch-base-20261219", providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", feature: "batch", status: "verified", sourceUrl: ANTHROPIC_PRICING, verificationDate: VERIFIED_ON,
    semantics: { batchTurnaroundHours: 24, inputRatePerMillion: "4", outputRatePerMillion: "20", notes: "Anthropic Batch API model-specific prices; 50% base input/output rates." },
  },
  {
    evidenceId: "anthropic-fable-5-2-cache-base-20261219", providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", feature: "cache", status: "verified", sourceUrl: ANTHROPIC_CACHE, verificationDate: VERIFIED_ON,
    semantics: { cacheMode: "explicit", storageBilling: "none", cacheReadRatePerMillion: "0.2", cacheWriteRates: [{ duration: "5m", ratePerMillionTokens: "10" }, { duration: "1h", ratePerMillionTokens: "16" }], refreshBilling: "same_as_read", notes: "5-minute and 1-hour writes; cache hits and refreshes share the documented model-specific read rate." },
  },
  {
    evidenceId: "anthropic-fable-5-2-batch-cache-base-20261219", providerId: "anthropic", modelId: "claude-fable-5-2", pricingVariantIdentity: "base", feature: "batch_cache", status: "verified", sourceUrl: ANTHROPIC_BATCH, verificationDate: VERIFIED_ON,
    semantics: { billingRule: "documented_modifiers_stack", notes: "Anthropic documents prompt-cache price multipliers stacking with Batch API discounts; cache rates remain the model-specific rates while batch applies the 50% discount to eligible input/output token prices." },
  },
  {
    evidenceId: "anthropic-sonnet-5-5-batch-base-20261219", providerId: "anthropic", modelId: "claude-sonnet-5-5", pricingVariantIdentity: "base", feature: "batch", status: "verified", sourceUrl: ANTHROPIC_PRICING, verificationDate: VERIFIED_ON,
    semantics: { batchTurnaroundHours: 24, inputRatePerMillion: "1", outputRatePerMillion: "5", notes: "Anthropic Batch API model-specific prices; 50% base input/output rates." },
  },
  {
    evidenceId: "anthropic-sonnet-5-5-cache-base-20261219", providerId: "anthropic", modelId: "claude-sonnet-5-5", pricingVariantIdentity: "base", feature: "cache", status: "verified", sourceUrl: ANTHROPIC_CACHE, verificationDate: VERIFIED_ON,
    semantics: { cacheMode: "explicit", storageBilling: "none", cacheReadRatePerMillion: "0.1", cacheWriteRates: [{ duration: "5m", ratePerMillionTokens: "2.5" }, { duration: "1h", ratePerMillionTokens: "4" }], refreshBilling: "same_as_read", notes: "5-minute and 1-hour writes; Sonnet 5.5 reads and refreshes use the model-specific 0.05x input rate." },
  },
  {
    evidenceId: "anthropic-sonnet-5-5-batch-cache-base-20261219", providerId: "anthropic", modelId: "claude-sonnet-5-5", pricingVariantIdentity: "base", feature: "batch_cache", status: "verified", sourceUrl: ANTHROPIC_BATCH, verificationDate: VERIFIED_ON,
    semantics: { billingRule: "documented_modifiers_stack", notes: "Anthropic documents prompt-cache price multipliers stacking with Batch API discounts; cache rates remain the model-specific rates while batch applies the 50% discount to eligible input/output token prices." },
  },
  {
    evidenceId: "google-carbon-batch-base-20261219", providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", feature: "batch", status: "verified", sourceUrl: "https://aistudio.google.com/docs/models/gemini-4-carbon", verificationDate: VERIFIED_ON,
    semantics: { batchTurnaroundHours: 24, inputRatePerMillion: "2", outputRatePerMillion: "10", notes: "Model page lists the exact Gemini Carbon paid-tier Batch prices." },
  },
  {
    evidenceId: "google-carbon-cache-base-20261219", providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", feature: "cache", status: "verified", sourceUrl: GOOGLE_CACHE, verificationDate: VERIFIED_ON,
    semantics: { cacheMode: "implicit", storageBilling: "none", cacheReadRatePerMillion: "0.2", cacheWriteRatePerMillion: "0", refreshBilling: "same_as_read", effectiveThrough: "2027-01-11", notes: "4,096-token floor; 95% read discount; best-effort implicit hits; no write surcharge or storage fee through 2027-01-11." },
  },
  {
    evidenceId: "google-carbon-batch-cache-base-20261219", providerId: "google-gemini", modelId: "gemini-4-carbon", pricingVariantIdentity: "base", feature: "batch_cache", status: "verified", sourceUrl: "https://aistudio.google.com/docs/models/gemini-4-carbon", verificationDate: VERIFIED_ON,
    semantics: { billingRule: "direct_rates", inputRatePerMillion: "2", outputRatePerMillion: "10", batchCacheReadRatePerMillion: "0.1", notes: "The model page's Batch price table explicitly lists batch input/output and cached-input rates together; no inferred stacking rule." },
  },
  {
    evidenceId: "google-neon-cache-base-20261219", providerId: "google-gemini", modelId: "gemini-4-neon", pricingVariantIdentity: "base", feature: "cache", status: "verified", sourceUrl: GOOGLE_CACHE, verificationDate: VERIFIED_ON,
    semantics: { cacheMode: "implicit", storageBilling: "none", cacheReadRatePerMillion: "0.15", cacheWriteRatePerMillion: "0", refreshBilling: "same_as_read", effectiveThrough: "2027-01-11", notes: "4,096-token floor; 95% read discount; best-effort implicit hits; no write surcharge or storage fee through 2027-01-11." },
  },
  {
    evidenceId: "google-flash-lite-batch-base-20261219", providerId: "google-gemini", modelId: "gemini-3.5-flash-lite", pricingVariantIdentity: "base", feature: "batch", status: "verified", sourceUrl: "https://aistudio.google.com/docs/models/gemini-3.5-flash-lite", verificationDate: VERIFIED_ON,
    semantics: { batchTurnaroundHours: 24, inputRatePerMillion: "0.15", outputRatePerMillion: "1.25", notes: "Model page lists the exact Gemini 3.5 Flash-Lite paid-tier Batch prices." },
  },
  {
    evidenceId: "google-flash-lite-storage-base-20261219", providerId: "google-gemini", modelId: "gemini-3.5-flash-lite", pricingVariantIdentity: "base", feature: "storage", status: "verified", sourceUrl: "https://aistudio.google.com/docs/models/gemini-3.5-flash-lite", verificationDate: VERIFIED_ON,
    semantics: { storageBilling: "separately_billed", storageRatePerMillionTokenHours: "1", storageUnit: "USD_PER_MILLION_TOKENS_PER_HOUR", notes: "Context-cache storage is billed at USD 1.00 per 1,000,000 cached tokens per hour." },
  },
];

function freezeEvidenceRecord(record: C4FeatureEvidenceRecord): C4FeatureEvidenceRecord {
  const freezeDeep = <T>(value: T): T => {
    if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
      for (const nested of Object.values(value as Record<string, unknown>)) freezeDeep(nested);
      Object.freeze(value);
    }
    return value;
  };
  return freezeDeep({ ...record, semantics: { ...record.semantics } });
}

export const C4_FEATURE_EVIDENCE: readonly C4FeatureEvidenceRecord[] = Object.freeze(featureEvidence.map(freezeEvidenceRecord));

const trustedEvidenceRegistry: C4EvidenceRegistry = Object.freeze({
  getFeatureEvidence(providerId: AIProviderId, modelId: string, pricingVariantIdentity: string, feature: C4Feature) {
    return C4_FEATURE_EVIDENCE.filter((record) => record.providerId === providerId && record.modelId === modelId && record.pricingVariantIdentity === pricingVariantIdentity && record.feature === feature);
  },
});

export const C4_EVIDENCE_REGISTRY: C4EvidenceRegistry = trustedEvidenceRegistry;

function stableStringify(value: unknown): string {
  if (typeof value === "bigint") return `{"$bigint":${JSON.stringify(value.toString())}}`;
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined).sort(([left], [right]) => left.localeCompare(right));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

function officialHost(providerId: AIProviderId, source: URL): boolean {
  const allowed: Record<AIProviderId, readonly string[]> = {
    openai: ["openai.com"], anthropic: ["anthropic.com", "claude.com"],
    "google-gemini": ["google.com", "google.dev"], mistral: ["mistral.ai"],
    deepseek: ["deepseek.com"], groq: ["groq.com"], together: ["together.ai"],
  };
  const hostsMatch = source.protocol === "https:" && allowed[providerId].some((host) => source.hostname === host || source.hostname.endsWith(`.${host}`));
  const approvedSources = new Set([
    ANTHROPIC_PRICING, ANTHROPIC_CACHE, ANTHROPIC_BATCH, GOOGLE_CACHE,
    "https://aistudio.google.com/docs/models/gemini-4-carbon",
    "https://aistudio.google.com/docs/models/gemini-3.5-flash-lite",
  ]);
  return hostsMatch && approvedSources.has(source.href);
}

function matchesCatalogue(model: AIModel, record: C4FeatureEvidenceRecord): boolean {
  const p = model.pricing;
  const s = record.semantics;
  if (record.pricingVariantIdentity !== "base") return false;
  if (record.feature === "batch" || record.feature === "batch_cache") {
    if (s.inputRatePerMillion !== undefined && String(p.batchInputPerMillionTokens) !== s.inputRatePerMillion) return false;
    if (s.outputRatePerMillion !== undefined && String(p.batchOutputPerMillionTokens) !== s.outputRatePerMillion) return false;
    if (record.feature === "batch" && (!s.inputRatePerMillion || !s.outputRatePerMillion)) return false;
  }
  if (record.feature === "cache" || record.feature === "batch_cache") {
    if (s.cacheReadRatePerMillion !== undefined && String(p.cachedInputPerMillionTokens) !== s.cacheReadRatePerMillion) return false;
    if (record.feature === "batch_cache" && s.billingRule === "direct_rates" && !s.batchCacheReadRatePerMillion) return false;
    if (record.feature === "cache" && (!s.cacheReadRatePerMillion || !s.cacheMode || !s.storageBilling || !s.refreshBilling || (s.cacheWriteRatePerMillion === undefined && !s.cacheWriteRates?.length) || (s.storageBilling === "separately_billed" && (!s.storageRatePerMillionTokenHours || s.storageUnit !== "USD_PER_MILLION_TOKENS_PER_HOUR")) || (s.refreshBilling === "separate_rate" && s.cacheRefreshRatePerMillion === undefined))) return false;
    if (s.cacheWriteRates && s.cacheWriteRates.length !== p.cacheWriteInputPricing?.length) return false;
    if (s.cacheWriteRates?.some((write, index) => write.duration !== p.cacheWriteInputPricing?.[index]?.duration || write.ratePerMillionTokens !== String(p.cacheWriteInputPricing[index].ratePerMillionTokens))) return false;
  }
  if (record.feature === "storage" && (!s.storageRatePerMillionTokenHours || s.storageUnit !== "USD_PER_MILLION_TOKENS_PER_HOUR" || s.storageBilling !== "separately_billed")) return false;
  if (record.feature === "batch_cache" && !s.billingRule) return false;
  return true;
}

function warning(code: C4Warning["code"], message: string, providerId: AIProviderId, modelId: string, feature: C4Feature): C4EvidenceResolution {
  return { status: "disabled", warning: { code, message, providerId, modelId, feature } };
}

function invalidPublicInput(feature?: C4Feature): C4EvidenceResolution {
  return { status: "disabled", warning: { code: feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", message: "Evidence resolver input is malformed or could not be safely inspected.", ...(feature ? { feature } : {}) } };
}

type EvidenceResolutionFields = {
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  asOfDate: string;
  freshnessPolicy: C4EvidenceFreshnessPolicy;
};

function captureEvidenceResolutionInput(value: unknown, includeFeature: true): { fields: EvidenceResolutionFields & { feature: C4Feature }; registry?: C4EvidenceRegistry } | undefined;
function captureEvidenceResolutionInput(value: unknown, includeFeature: false): { fields: EvidenceResolutionFields; registry?: C4EvidenceRegistry } | undefined;
function captureEvidenceResolutionInput(value: unknown, includeFeature: boolean): { fields: EvidenceResolutionFields & { feature?: C4Feature }; registry?: C4EvidenceRegistry } | undefined {
  try {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const source = value as Record<string, unknown>;
    const registry = source.registry as C4EvidenceRegistry | undefined;
    const unchecked = {
      providerId: source.providerId,
      modelId: source.modelId,
      pricingVariantIdentity: source.pricingVariantIdentity,
      asOfDate: source.asOfDate,
      freshnessPolicy: { verificationMaxAgeDays: (source.freshnessPolicy as C4EvidenceFreshnessPolicy | null | undefined)?.verificationMaxAgeDays },
      ...(includeFeature ? { feature: source.feature } : {}),
    };
    const snapshot = structuredClone(unchecked);
    const parsed = (includeFeature ? C4FeatureResolutionInputSchema : C4EvidenceResolutionContextSchema).safeParse(snapshot);
    return parsed.success ? { fields: parsed.data as EvidenceResolutionFields & { feature?: C4Feature }, registry } : undefined;
  } catch {
    return undefined;
  }
}

export function resolveC4FeatureEvidence(input: {
  providerId: AIProviderId;
  modelId: string;
  pricingVariantIdentity: string;
  feature: C4Feature;
  asOfDate: string;
  freshnessPolicy: C4EvidenceFreshnessPolicy;
  registry?: C4EvidenceRegistry;
}): C4EvidenceResolution {
  const captured = captureEvidenceResolutionInput(input, true);
  if (!captured?.fields.feature) return invalidPublicInput();
  const request = captured.fields as EvidenceResolutionFields & { feature: C4Feature };
  const { providerId, modelId, pricingVariantIdentity, feature, asOfDate, freshnessPolicy } = request;
  const model = MODEL_REGISTRY.find((item) => item.providerId === providerId && item.id === modelId);
  if (!model) return warning("c4_model_not_found", "The provider-qualified model is absent from MODEL_REGISTRY.", providerId, modelId, feature);
  const asOf = c4DateOrdinal(asOfDate);
  const freshnessMaxAgeDays = captureTrustedC4FreshnessAge(freshnessPolicy);
  if (asOf === undefined || freshnessMaxAgeDays === undefined) {
    return warning("c4_evidence_invalid", "The as-of date or freshness policy is invalid.", providerId, modelId, feature);
  }
  const trustedRecord = C4_FEATURE_EVIDENCE.find((trusted) => trusted.providerId === providerId && trusted.modelId === modelId && trusted.pricingVariantIdentity === pricingVariantIdentity && trusted.feature === feature);
  if (!trustedRecord) return warning("c4_evidence_unsupported", "No checked-in whitelist record authorizes this model, pricing variant, and feature.", providerId, modelId, feature);
  let record: C4FeatureEvidenceRecord;
  try {
    const records = (captured.registry ?? trustedEvidenceRegistry).getFeatureEvidence(providerId, modelId, pricingVariantIdentity, feature);
    if (!Array.isArray(records)) return warning("c4_evidence_invalid", "Feature evidence registry did not return an array.", providerId, modelId, feature);
    if (records.length === 0) return warning("c4_evidence_missing", "No exact model, pricing-variant, and feature evidence record exists.", providerId, modelId, feature);
    if (records.length !== 1) return warning(feature === "batch_cache" ? "c4_interaction_ambiguous" : "c4_evidence_ambiguous", "Multiple evidence records match the exact feature identity.", providerId, modelId, feature);
    const parsed = C4FeatureEvidenceSchema.safeParse(records[0]);
    if (!parsed.success) return warning(feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", "Feature evidence record is malformed.", providerId, modelId, feature);
    record = parsed.data;
  } catch {
    return warning(feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", "Feature evidence registry or record access failed validation.", providerId, modelId, feature);
  }
  let source: URL | undefined;
  try { source = new URL(record.sourceUrl); } catch { /* typed below */ }
  const verified = c4DateOrdinal(record.verificationDate);
  if (record.providerId !== providerId || record.modelId !== modelId || record.pricingVariantIdentity !== pricingVariantIdentity || record.feature !== feature || !record.evidenceId.trim() || !source || !officialHost(providerId, source) || verified === undefined || verified > asOf) {
    return warning(feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", "Feature evidence is malformed, non-official, or has the wrong identity.", providerId, modelId, feature);
  }
  if (record.status !== "verified") return warning(record.status === "provisional" ? "c4_evidence_unverified" : "c4_evidence_unsupported", "Only verified feature-specific evidence can enable a C4 feature.", providerId, modelId, feature);
  if (!isC4DateWithinEffectivePeriod(asOfDate, record.semantics.effectiveFrom, record.semantics.effectiveThrough)) return warning("c4_evidence_stale", "The evidence record is outside its documented effective period.", providerId, modelId, feature);
  if (asOf - verified > freshnessMaxAgeDays) return warning("c4_evidence_stale", "Feature evidence exceeds the configured verification age.", providerId, modelId, feature);
  if (!matchesCatalogue(model, record)) return warning(feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", "Feature evidence is inconsistent with the trusted catalogue.", providerId, modelId, feature);
  if (stableStringify(record) !== stableStringify(trustedRecord)) return warning(feature === "batch_cache" ? "c4_interaction_missing" : "c4_evidence_invalid", "Resolved evidence differs from the trusted checked-in record.", providerId, modelId, feature);
  return { status: "enabled", record: trustedRecord };
}

export function resolveC4Interaction(input: Omit<Parameters<typeof resolveC4FeatureEvidence>[0], "feature">): C4EvidenceResolution {
  const captured = captureEvidenceResolutionInput(input, false);
  if (!captured) return invalidPublicInput("batch_cache");
  const trustedInput = { ...captured.fields, registry: trustedEvidenceRegistry };
  const batch = resolveC4FeatureEvidence({ ...trustedInput, feature: "batch" });
  if (batch.status === "disabled") return { status: "disabled", warning: { ...batch.warning, code: "c4_interaction_missing", message: "A combined plan requires separately verified batch evidence." } };
  const cache = resolveC4FeatureEvidence({ ...trustedInput, feature: "cache" });
  if (cache.status === "disabled") return { status: "disabled", warning: { ...cache.warning, code: "c4_interaction_missing", message: "A combined plan requires separately verified cache evidence." } };
  const result = resolveC4FeatureEvidence({ ...captured.fields, ...(captured.registry ? { registry: captured.registry } : {}), feature: "batch_cache" });
  if (result.status === "disabled" && result.warning.code === "c4_evidence_missing") {
    return { status: "disabled", warning: { ...result.warning, code: "c4_interaction_missing", message: "No exact verified batch/cache interaction rule is documented." } };
  }
  return result;
}
