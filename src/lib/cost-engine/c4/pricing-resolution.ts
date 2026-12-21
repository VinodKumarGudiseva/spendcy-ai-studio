import type { AIModel, ModelPricingVariant } from "@/lib/domain/types";
import { resolveBaselineModel, resolveStandardBillingVariant } from "@/lib/cost-engine/billing-resolution";
import { constructC4RouteSegments } from "@/lib/cost-engine/c4/allocation";
import { canonicalC4PricingVariantIdentity, resolveC4FeatureEvidence } from "@/lib/cost-engine/c4/evidence";
import { C4InteractionEvidenceSchema, C4RoutePricingInputSchema } from "@/lib/cost-engine/c4/schemas";
import { captureTrustedC4FreshnessAge } from "@/lib/cost-engine/c4/freshness";
import type { C4CalculationInput, C4ChargeClass, C4ChargeResolution, C4EvidenceReference, C4FeatureEvidenceRecord, C4InteractionEvidenceRecord, C4RoutePricingResolution, C4SegmentPricingResolution, C4Warning, C4WarningCode } from "@/lib/cost-engine/c4/types";
import type { ExactDecimalPrice } from "@/lib/cost-engine/types";

function disabled(reason: C4WarningCode, message: string): C4ChargeResolution {
  return { status: "disabled", reason, message };
}

function exactRate(value: string | undefined): ExactDecimalPrice | undefined {
  if (value === undefined || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)) return undefined;
  const [whole, fraction = ""] = value.split(".");
  return { numerator: BigInt(`${whole}${fraction}`), denominator: BigInt(10) ** BigInt(fraction.length), decimalPlaces: fraction.length };
}

function evidenceReference(record: C4FeatureEvidenceRecord): C4EvidenceReference {
  return { evidenceId: record.evidenceId, feature: record.feature, providerId: record.providerId, modelId: record.modelId, pricingVariantIdentity: record.pricingVariantIdentity, sourceUrl: record.sourceUrl, verificationDate: record.verificationDate, ...(record.semantics.effectiveFrom ? { effectiveFrom: record.semantics.effectiveFrom } : {}), ...(record.semantics.effectiveThrough ? { effectiveThrough: record.semantics.effectiveThrough } : {}) };
}

function enabled(chargeClass: C4ChargeClass, rate: ExactDecimalPrice, records: readonly C4FeatureEvidenceRecord[], duration?: string): C4ChargeResolution {
  return { status: "enabled", charge: { chargeClass, semantics: { basis: "absolute_rate", rate, ...(duration ? { duration } : {}) }, evidenceIds: records.map((record) => record.evidenceId), evidence: records.map(evidenceReference) } };
}

function enabledWithBasis(chargeClass: C4ChargeClass, basis: "absolute_rate" | "surcharge_over_ordinary_input", rate: ExactDecimalPrice, records: readonly C4FeatureEvidenceRecord[], duration?: string): C4ChargeResolution {
  return { status: "enabled", charge: { chargeClass, semantics: { basis, rate, ...(duration ? { duration } : {}) }, evidenceIds: records.map((record) => record.evidenceId), evidence: records.map(evidenceReference) } };
}

function sameAs(chargeClass: C4ChargeClass, reference: Exclude<C4ChargeClass, "storage">, records: readonly C4FeatureEvidenceRecord[], duration?: string): C4ChargeResolution {
  return { status: "enabled", charge: { chargeClass, semantics: { basis: "same_as", sameAs: reference, ...(duration ? { duration } : {}) }, evidenceIds: records.map((record) => record.evidenceId), evidence: records.map(evidenceReference) } };
}

function samePrice(left: ExactDecimalPrice, right: ExactDecimalPrice): boolean {
  return left.numerator * right.denominator === right.numerator * left.denominator;
}

function evidenceFailure(result: ReturnType<typeof resolveC4FeatureEvidence>, feature: "batch" | "cache" | "storage"): C4ChargeResolution | undefined {
  if (result.status === "enabled") return undefined;
  return disabled(result.warning.code, `${feature} disabled: ${result.warning.message}`);
}

function exactVariant(model: AIModel, selection: import("@/lib/cost-engine/types").BillingVariantSelection | undefined): ModelPricingVariant | undefined {
  const variants = model.pricing.billingVariants ?? [];
  if (!selection) return variants.length === 0 ? undefined : undefined;
  const matches = variants.filter((variant) => variant.label === selection.label &&
    variant.serviceTier === selection.serviceTier && variant.region === selection.region &&
    variant.peakOrOffPeak === selection.peakOrOffPeak && variant.condition === selection.condition &&
    (variant.contextLengthMinTokens === undefined || (selection.contextLengthTokens !== undefined && selection.contextLengthTokens >= variant.contextLengthMinTokens)) &&
    (variant.contextLengthMaxTokens === undefined || (selection.contextLengthTokens !== undefined && selection.contextLengthTokens <= variant.contextLengthMaxTokens)));
  return matches.length === 1 ? matches[0] : undefined;
}

function resolveInteraction(batch: C4FeatureEvidenceRecord, cache: C4FeatureEvidenceRecord, interaction: C4FeatureEvidenceRecord): C4InteractionEvidenceRecord | undefined {
  // Only the checked-in direct-rate Carbon record has structured terms that cover
  // these classes. Anthropic's checked-in interaction entries are prose stacking notes.
  if (batch.feature !== "batch" || cache.feature !== "cache" || interaction.feature !== "batch_cache" ||
      batch.providerId !== "google-gemini" || batch.modelId !== "gemini-4-carbon" ||
      cache.providerId !== batch.providerId || cache.modelId !== batch.modelId || interaction.providerId !== batch.providerId || interaction.modelId !== batch.modelId ||
      cache.pricingVariantIdentity !== batch.pricingVariantIdentity || interaction.pricingVariantIdentity !== batch.pricingVariantIdentity ||
      interaction.semantics.billingRule !== "direct_rates" ||
      !interaction.semantics.inputRatePerMillion || !interaction.semantics.outputRatePerMillion ||
      !interaction.semantics.batchCacheReadRatePerMillion ||
      interaction.semantics.inputRatePerMillion !== batch.semantics.inputRatePerMillion ||
      interaction.semantics.outputRatePerMillion !== batch.semantics.outputRatePerMillion) return undefined;
  const evidenceRecords = [batch, cache, interaction];
  const effectiveFroms = evidenceRecords.flatMap((item) => item.semantics.effectiveFrom ? [item.semantics.effectiveFrom] : []);
  const effectiveThroughs = evidenceRecords.flatMap((item) => item.semantics.effectiveThrough ? [item.semantics.effectiveThrough] : []);
  const record = {
    evidenceId: interaction.evidenceId,
    providerId: interaction.providerId,
    modelId: interaction.modelId,
    pricingVariantIdentity: interaction.pricingVariantIdentity,
    batchEvidenceId: batch.evidenceId,
    cacheEvidenceId: cache.evidenceId,
    sourceUrl: interaction.sourceUrl,
    verificationDate: interaction.verificationDate,
    ...(effectiveFroms.length > 0 ? { effectiveFrom: effectiveFroms.sort().at(-1) } : {}),
    ...(effectiveThroughs.length > 0 ? { effectiveThrough: effectiveThroughs.sort()[0] } : {}),
    applicableClasses: {
      ordinary_input: "direct_rate",
      cache_read: "direct_rate",
      cache_creation: "not_applicable",
      cache_refresh: "not_applicable",
      output: "direct_rate",
      storage: "not_applicable",
    } as const,
    rates: {
      ordinary_input: { basis: "absolute_rate", rate: exactRate(interaction.semantics.inputRatePerMillion)! },
      cache_read: { basis: "absolute_rate", rate: exactRate(interaction.semantics.batchCacheReadRatePerMillion)! },
      output: { basis: "absolute_rate", rate: exactRate(interaction.semantics.outputRatePerMillion)! },
    },
    storageTreatment: cache.semantics.storageBilling === "none" ? "not_billed" : "unsupported",
  };
  const parsed = C4InteractionEvidenceSchema.safeParse(record);
  return parsed.success ? parsed.data : undefined;
}

function warningsForSegment(segment: C4SegmentPricingResolution): C4Warning[] {
  const output: C4Warning[] = [];
  for (const item of [segment.batch, segment.batchOutput, segment.cacheRead, segment.cacheCreation, segment.cacheRefresh, segment.storage, segment.batchCache]) {
    if (item.status === "disabled") output.push({ code: item.reason, message: item.message, providerId: segment.providerId, modelId: segment.modelId });
  }
  return output;
}

/** Resolve C1 prices and trusted C4 evidence for canonical C4.1 route segments. No cost is calculated. */
export function resolveC4RoutePricing(input: Pick<C4CalculationInput, "baselineInput" | "baseline" | "routing" | "asOfDate" | "freshnessPolicy">): C4RoutePricingResolution {
  let cloned: unknown;
  try { cloned = structuredClone(input); } catch { return { status: "disabled", reason: "C4 pricing input could not be safely snapshotted.", warnings: [] }; }
  const parsedInput = C4RoutePricingInputSchema.safeParse(cloned);
  if (!parsedInput.success) return { status: "disabled", reason: "C4 pricing input is malformed or could not be safely validated.", warnings: [] };
  const snapshot = parsedInput.data as unknown as Pick<C4CalculationInput, "baselineInput" | "baseline" | "routing" | "asOfDate" | "freshnessPolicy">;
  const maxAge = captureTrustedC4FreshnessAge(snapshot.freshnessPolicy);
  if (maxAge === undefined) return { status: "disabled", reason: "C4 evidence freshness policy is invalid.", warnings: [] };
  const routes = constructC4RouteSegments({ baselineInput: snapshot.baselineInput, baseline: snapshot.baseline, routing: snapshot.routing });
  if (routes.status !== "success") return { status: "disabled", reason: routes.message, warnings: [] };
  const freshnessPolicy = Object.freeze({ verificationMaxAgeDays: maxAge });
  const segments: C4SegmentPricingResolution[] = [];
  for (const workloadRoutes of routes.workloads) {
    const workload = snapshot.baselineInput.workloads.find((line) => line.id === workloadRoutes.workloadId);
    if (!workload) return { status: "disabled", reason: "Canonical route workload is missing from C1 input.", warnings: [] };
    for (const segment of workloadRoutes.segments) {
      const base = { workloadId: segment.workloadId, segmentId: segment.segmentId, requestCount: segment.requestCount, providerId: segment.providerId, modelId: segment.modelId };
      const modelResolution = resolveBaselineModel(segment.providerId, segment.modelId, segment.workloadId);
      if ("code" in modelResolution) return { status: "disabled", reason: `C1 model resolution failed: ${modelResolution.code}.`, warnings: [{ code: "c4_model_not_found", message: modelResolution.message, providerId: segment.providerId, modelId: segment.modelId }] };
      const variant = exactVariant(modelResolution.model, segment.billingVariantSelection);
      const hasVariants = (modelResolution.model.pricing.billingVariants?.length ?? 0) > 0;
      if ((segment.billingVariantSelection !== undefined && !variant) || (segment.billingVariantSelection === undefined && hasVariants)) {
        return { status: "disabled", reason: "C1 route billing variant cannot be matched exactly to the trusted catalogue.", warnings: [{ code: "c4_pricing_variant_mismatch", message: "Route billing selection does not uniquely identify a trusted C1 pricing variant.", providerId: segment.providerId, modelId: segment.modelId }] };
      }
      const variantId = canonicalC4PricingVariantIdentity(variant);
      if (variantId === "invalid") return { status: "disabled", reason: "C1 route billing variant identity is malformed.", warnings: [{ code: "c4_pricing_variant_mismatch", message: "Route billing variant identity is malformed.", providerId: segment.providerId, modelId: segment.modelId }] };
      if (segment.requestCount === BigInt(0)) {
        const skip = disabled("c4_evidence_unsupported", "Zero-volume route segment is retained as metadata and is not priced.");
        segments.push({ ...base, status: "skipped", reason: "zero_volume", pricingVariantIdentity: variantId, batch: skip, batchOutput: skip, cacheRead: skip, cacheCreation: skip, cacheRefresh: skip, storage: skip, batchCache: skip });
        continue;
      }
      const billing = resolveStandardBillingVariant(modelResolution.model, segment.billingVariantSelection);
      if (billing.status !== "resolved") return { status: "disabled", reason: `C1 billing variant resolution failed: ${billing.error.code}.`, warnings: [{ code: "c4_pricing_variant_mismatch", message: billing.error.message, providerId: segment.providerId, modelId: segment.modelId }] };
      const evidenceInput = { providerId: segment.providerId, modelId: segment.modelId, pricingVariantIdentity: variantId, asOfDate: snapshot.asOfDate, freshnessPolicy };
      const batchResult = resolveC4FeatureEvidence({ ...evidenceInput, feature: "batch" });
      const cacheResult = resolveC4FeatureEvidence({ ...evidenceInput, feature: "cache" });
      const storageResult = resolveC4FeatureEvidence({ ...evidenceInput, feature: "storage" });
      const interactionResult = resolveC4FeatureEvidence({ ...evidenceInput, feature: "batch_cache" });
      const batchEvidence = batchResult.status === "enabled" ? batchResult.record : undefined;
      const cacheEvidence = cacheResult.status === "enabled" ? cacheResult.record : undefined;
      const interactionEvidence = interactionResult.status === "enabled" ? interactionResult.record : undefined;
      const batchRates = batchEvidence ? (() => {
        const inputRate = exactRate(batchEvidence.semantics.inputRatePerMillion);
        const outputRate = exactRate(batchEvidence.semantics.outputRatePerMillion);
        return { inputRate, outputRate };
      })() : undefined;
      const batch = batchEvidence && batchRates?.inputRate
        ? enabled("ordinary_input", batchRates.inputRate, [batchEvidence])
        : batchEvidence ? disabled("c4_evidence_invalid", "Batch evidence lacks an explicit input rate.") : evidenceFailure(batchResult, "batch")!;
      const batchOutput = batchEvidence && batchRates?.outputRate
        ? enabled("output", batchRates.outputRate, [batchEvidence])
        : batchEvidence ? disabled("c4_evidence_invalid", "Batch evidence lacks an explicit output rate.") : evidenceFailure(batchResult, "batch")!;
      const cacheReadRate = exactRate(cacheEvidence?.semantics.cacheReadRatePerMillion);
      const declaredRead = cacheEvidence?.semantics.cacheChargeSemantics?.cache_read;
      const cacheRead = cacheEvidence && declaredRead && declaredRead.basis !== "absolute_rate"
        ? disabled("c4_charge_semantics_missing", "Cache reads require a trusted absolute rate.")
        : cacheEvidence && cacheReadRate && (!declaredRead || declaredRead.basis === "absolute_rate" && samePrice(declaredRead.rate, cacheReadRate))
          ? enabled("cache_read", cacheReadRate, [cacheEvidence])
          : cacheEvidence ? disabled("c4_evidence_invalid", "Cache read evidence lacks a matching exact absolute rate.") : evidenceFailure(cacheResult, "cache")!;
      const declaredCreation = cacheEvidence?.semantics.cacheChargeSemantics?.cache_creation;
      const creationRate = declaredCreation && declaredCreation.basis !== "same_as" ? declaredCreation.rate : undefined;
      const matchingWrite = declaredCreation?.duration === undefined ? undefined : cacheEvidence?.semantics.cacheWriteRates?.find((write) => write.duration === declaredCreation.duration);
      const listedWrites = cacheEvidence?.semantics.cacheWriteRates ?? [];
      const creationRateMatchesLegacy = listedWrites.length === 0 || (matchingWrite !== undefined && creationRate !== undefined && exactRate(matchingWrite.ratePerMillionTokens) !== undefined && samePrice(exactRate(matchingWrite.ratePerMillionTokens)!, creationRate));
      const cacheCreation = !cacheEvidence ? evidenceFailure(cacheResult, "cache")! : !declaredCreation
        ? disabled("c4_charge_semantics_missing", "Cache creation rate has no trusted absolute-rate or surcharge basis.")
        : declaredCreation.basis === "same_as" && declaredCreation.sameAs === "cache_read" && cacheRead.status === "enabled" ? sameAs("cache_creation", declaredCreation.sameAs, [cacheEvidence], declaredCreation.duration)
        : declaredCreation.basis === "same_as" ? disabled("c4_charge_semantics_missing", "Cache creation reference is unresolved or cannot be provenance-bound.")
        : !creationRate || !creationRateMatchesLegacy ? disabled("c4_charge_semantics_missing", "Cache creation rate or explicit supported duration is missing or inconsistent.")
        : enabledWithBasis("cache_creation", declaredCreation.basis, creationRate, [cacheEvidence], declaredCreation.duration);
      const declaredRefresh = cacheEvidence?.semantics.cacheChargeSemantics?.cache_refresh;
      const refreshRate = declaredRefresh && declaredRefresh.basis !== "same_as" ? declaredRefresh.rate : undefined;
      const refreshReferenceAvailable = declaredRefresh?.basis === "same_as" && (
        declaredRefresh.sameAs === "cache_read" && cacheRead.status === "enabled" ||
        declaredRefresh.sameAs === "cache_creation" && cacheCreation.status === "enabled"
      );
      const cacheRefresh = !cacheEvidence ? evidenceFailure(cacheResult, "cache")! : refreshReferenceAvailable
        ? sameAs("cache_refresh", declaredRefresh.sameAs, [cacheEvidence], declaredRefresh.duration)
        : declaredRefresh?.basis === "same_as"
          ? disabled("c4_charge_semantics_missing", "Cache refresh references an unresolved or cyclic charge class.")
        : declaredRefresh && refreshRate && (cacheEvidence.semantics.cacheRefreshRatePerMillion === undefined || samePrice(exactRate(cacheEvidence.semantics.cacheRefreshRatePerMillion)!, refreshRate))
          ? enabledWithBasis("cache_refresh", declaredRefresh.basis, refreshRate, [cacheEvidence], declaredRefresh.duration)
          : cacheEvidence.semantics.refreshBilling === "same_as_read" && cacheRead.status === "enabled" ? sameAs("cache_refresh", "cache_read", [cacheEvidence])
          : disabled("c4_charge_semantics_missing", "Cache refresh billing basis or required duration is missing or unsupported.");
      const storageRate = exactRate(storageResult.status === "enabled" ? storageResult.record.semantics.storageRatePerMillionTokenHours : undefined);
      const storage = storageResult.status === "enabled" && storageRate && storageResult.record.semantics.storageUnit === "USD_PER_MILLION_TOKENS_PER_HOUR" ? enabled("storage", storageRate, [storageResult.record]) : evidenceFailure(storageResult, "storage") ?? disabled("c4_evidence_invalid", "Storage rate or billing unit is incomplete.");
      let batchCache: C4ChargeResolution;
      let resolvedInteraction: C4InteractionEvidenceRecord | undefined;
      if (!batchEvidence || !cacheEvidence || !interactionEvidence) {
        batchCache = disabled("c4_interaction_missing", "Combined pricing requires exact trusted batch, cache, and interaction evidence.");
      } else {
        const interaction = resolveInteraction(batchEvidence, cacheEvidence, interactionEvidence);
        if (!interaction || interaction.batchEvidenceId !== batchEvidence.evidenceId || interaction.cacheEvidenceId !== cacheEvidence.evidenceId || interaction.modelId !== segment.modelId || interaction.providerId !== segment.providerId || interaction.pricingVariantIdentity !== variantId) {
          batchCache = disabled("c4_interaction_incomplete", "No structured, exact interaction evidence covers this model, variant, and feature evidence pair.");
        } else {
          const direct = interaction.rates.cache_read?.basis === "absolute_rate" ? interaction.rates.cache_read.rate : undefined;
          batchCache = direct ? enabled("cache_read", direct, [batchEvidence, cacheEvidence, interactionEvidence]) : disabled("c4_interaction_incomplete", "Combined evidence has no direct cached-input rate.");
          resolvedInteraction = interaction;
        }
      }
      const resolved: C4SegmentPricingResolution = { ...base, status: "resolved", pricingVariantIdentity: variantId, standardEvidence: { providerId: segment.providerId, modelId: segment.modelId, pricingVariantIdentity: variantId, sourceUrl: billing.pricing.sourceUrl, effectiveAt: billing.pricing.effectiveAt, lastVerifiedAt: billing.pricing.lastVerifiedAt, ...(billing.pricing.variantLabel ? { variantLabel: billing.pricing.variantLabel } : {}) }, ...(batchEvidence?.semantics.batchTurnaroundHours !== undefined ? { batchTurnaroundHours: batchEvidence.semantics.batchTurnaroundHours } : {}), ordinaryInput: billing.pricing.input, output: billing.pricing.output, batch, batchOutput, cacheRead, cacheCreation, cacheRefresh, storage, batchCache, ...(resolvedInteraction ? { interactionEvidence: resolvedInteraction } : {}) };
      segments.push(resolved);
    }
  }
  return { status: "resolved", segments, warnings: segments.flatMap(warningsForSegment) };
}
