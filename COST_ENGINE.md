# Deterministic cost engine

The Spendcy cost engine under `src/lib/cost-engine/` uses integer cents (`bigint`) and exact decimal ratios for all financial calculations. No floating-point accumulation, LLM calls, network requests, database calls, or clock/environment-dependent behavior are used.

## Baseline (Phase C1)

Phase C1 (`calculateBaselineCost`, `calculateBaselineLine`) calculates baseline monthly token cost only.

### Formula

```text
monthlyInputTokens =
  monthlyRequestVolume × averageInputTokensPerRequest

monthlyOutputTokens =
  monthlyRequestVolume × averageOutputTokensPerRequest

inputCostCents =
  ROUND_HALF_UP(monthlyInputTokens × inputPricePerMillion / 1,000,000 × 100)

outputCostCents =
  ROUND_HALF_UP(monthlyOutputTokens × outputPricePerMillion / 1,000,000 × 100)

monthlyCostCents =
  inputCostCents + outputCostCents
```

Input and output costs are rounded independently to cents. Line monthly cost is the sum of the rounded components.

The aggregate is the sum of line monthly cents:

```text
aggregateMonthlyCostCents =
  sum(lineMonthlyCostCents)
```

No floating-point accumulation is used.

### Price precision

Phase C1 supports catalogue values with at most four fractional decimal places. Catalogue prices using exponent notation or more than four fractional decimal places are rejected.

### Billing variants

If a model has billing variants, the caller must provide one exact selection. Selection is matched deterministically across label, region, service tier, inclusive context-length bounds, peak/off-peak mode and condition.

Overlapping variants or duplicate signatures are ambiguous and rejected. Top-level standard prices are not used when variants exist.

Standard, cache and batch prices remain separate fields.

### Price verification

- Verified prices are calculated.
- Provisional prices are calculated with a warning.
- Unverified prices are rejected.
- Missing, malformed, ambiguous or unsupported prices are rejected.
- Missing prices are never represented as zero.
- A zero price requires provider-specific documented evidence from an official HTTPS pricing domain.

## Unified optimization pipeline (Milestone 1)

`optimizeWorkloads(input)` in `src/lib/cost-engine/optimization.ts` (re-exported from `src/lib/cost-engine/index.ts`) orchestrates the existing deterministic phases without bypassing any evidence, freshness, model identity, quality, context-window, or billing-variant checks.

### Orchestration flow & savings order

For every workload collection, optimization runs in three strictly reconciled stages:

1. **Stage 1 — Baseline (C1)**
   - Validates `workloads` and `billingVariantSelections` via `calculateBaselineCost`.
   - Validates optional `c2Context`, `downgradePlans`, `routingPlans`, `c4Config`, and `meterline` configuration.
   - Structural/identity errors (invalid workload schema, duplicate/unknown workload IDs, invalid dates/freshness policies, malformed configs) fail closed with `{ status: "error", errors }`.
   - Preserves all baseline warnings (`provisional_price`, `unverified_task_suitability`, `unavailable_provider_effective_date`, `billing_variant_selected`).

2. **Stage 2 — Model selection (C2 downgrade vs C3 routing)**
   - When `c2Context` and `downgradePlans` are supplied, evaluates each candidate via `evaluateDowngradeCandidate` (C2). Candidates must have active status, verified or provisional pricing, matching versioned metadata, fresh verified task capability evidence, fresh verified task quality evidence meeting `qualityRequirement`, strict context compatibility (`strict_maximum` or `strict_percentile`), valid billing-variant selection, and strictly lower monthly cost than baseline.
   - When `c2Context` and `routingPlans` are supplied, calls `evaluateC3Routing` (C3) across all workloads (supplying a 0%-share no-op plan for workloads without an explicit routing plan). C3 internally re-runs C2 on each candidate and enforces split-baseline and original-baseline savings checks.
   - **Mutually exclusive selection**: At most one model-selection lever applies per workload — either `model_downgrade` (100% traffic on the cheapest accepted C2 candidate) **or** `model_routing` (C3 easy/hard split). When both produce savings, the lower-cost option is selected (ties favor full downgrade) and the other is reported as superseded with a warning.

3. **Stage 3 — Rate discounts (C4 cache/batch vs Meterline committed capacity)**
   - **C4 cache & batch (`calculateC4PhaseB`)**: When `c4Config` is supplied, validates any optional `contextProfiles` via `resolveC4ContextProfile`, then calls `calculateC4PhaseB` per workload using canonical post-Stage-2 route segments (`original`, or `easy_candidate` + `hard_baseline`). Per-workload invocation ensures a missing/unsupported C4 record on one workload does not disable verified C4 savings on another.
     - Only strictly cheaper calculated alternatives (`alternativeCostCents < postModelSelectionCostCents`) are eligible.
     - Alternatives (`batch_only`, `cache_only`, `batch_cache`) are mutually exclusive; the cheapest strictly cheaper alternative is selected (deterministic tie-break: `batch_cache`, `batch_only`, `cache_only`).
   - **Meterline committed capacity**: Opt-in only (`meterline.enabled === true`). Optional `eligibleWorkloadIds` restricts eligibility to an explicit subset of workloads.
     - Computed via `calculateMeterlineDiscountCents` as a flat **20%** discount on post-Stage-2 **list-price spend** using `bigint` floor division:
       `discountCents = (eligibleListPriceCents * 20n) / 100n`
     - Conservative floor rounding guarantees `discountCents` never exceeds 20% and avoids fabricating 1-cent savings on spends below `$0.05`.
   - **Mutually exclusive selection**: At most one rate-discount lever applies per workload — either a single verified C4 alternative (`batch_processing`, `prompt_caching`, or `combined_cache_batch`) **or** `meterline_committed_capacity`. When both apply, the lower-cost option is selected (ties favor verified C4) and the other is reported as superseded / not stacked with a warning.

### No-double-counting & reconciliation rules

Every workload and aggregate satisfies the exact telescoping identities:

```text
baselineMonthlyCostCents
  - downgradeCents - routingCents
  = postModelSelectionCostCents
  - cacheCents - batchCents - combinedCacheBatchCents - meterlineCents
  = finalMonthlyCostCents

totalSavingsCents = baselineMonthlyCostCents - finalMonthlyCostCents
totalSavingsCents = downgradeCents + routingCents + cacheCents
                  + batchCents + combinedCacheBatchCents + meterlineCents
```

- C2 downgrade and C3 routing savings are never added together on the same workload.
- C4 `batch_only`, `cache_only`, and `batch_cache` savings are never added together.
- Meterline committed-capacity 20% discount is never stacked on top of C4 discounted rates.
- Zero-cost workloads (`$0.00` baseline), already-efficient workloads (no cheaper verified option), and negative/zero-savings candidates never fabricate savings or apply optimization levers.
- Missing evidence or omitted phase inputs never enable an optimization; each skipped, disabled, or rejected phase emits structured `warnings` and/or `rejections`.

### Evidence & freshness requirements

- **C2 & C3**: Requires caller-supplied `c2Context` containing a valid ISO `asOfDate`, nonnegative safe integer `freshnessPolicy` (`evaluationMaxAgeDays`, `verificationMaxAgeDays`), `capabilityEvidenceRegistry`, `qualityEvidenceRegistry`, and `metadataRegistry`. Average-only context estimates are rejected.
- **C4**: Requires caller-supplied `c4Config` with valid ISO `asOfDate` and `freshnessPolicy.verificationMaxAgeDays` between `0` and `30` inclusive. Only checked-in whitelist records in `C4_FEATURE_EVIDENCE` (`pricingVariantIdentity: "base"`) within their effective period and freshness window are accepted. Non-base billing variants are rejected.

### Current phase status & known blockers

- **C1 Baseline**: Fully integrated and verified.
- **C2 Downgrade evaluation**: Fully integrated and verified (caller supplies candidate specs and evidence registries).
- **C3 Routing**: Fully integrated and verified (caller supplies routing plans and evidence registries).
- **C4 Batch-only (`batch_only`)**: Integrated and calculates verified savings for checked-in models with verified `batch` evidence (`anthropic:claude-fable-5-2`, `anthropic:claude-sonnet-5-5`, `google-gemini:gemini-4-carbon`, `google-gemini:gemini-3.5-flash-lite`) when `asOfDate` is within the 30-day freshness window and the segment uses `base` pricing.
- **C4 Cache-only (`cache_only`) — currently blocked by checked-in evidence**: Invoked and validated via `calculateC4PhaseB`, but disabled for all checked-in models because:
  1. Checked-in `cache` records in `src/lib/cost-engine/c4/evidence.ts` do not populate typed `semantics.cacheChargeSemantics`, so `resolveC4RoutePricing` disables `cacheCreation` (`c4_charge_semantics_missing`).
  2. `durationMatches()` in `src/lib/cost-engine/c4/calculation.ts` returns `false` whenever `cacheCreation` is disabled, even when the forecast sets `creation.requestCount = 0`.
- **C4 Combined cache + batch (`batch_cache`) — currently blocked by checked-in evidence**:
  1. Anthropic's checked-in `batch_cache` entries are prose stacking notes (`billingRule: "documented_modifiers_stack"`), rejected by `resolveInteraction()` in `c4/pricing-resolution.ts`.
  2. `google-gemini:gemini-4-carbon` has structured `direct_rates` interaction evidence, but `combinedSegmentCost()` still fails `durationMatches()` because `cacheCreation` is disabled (same blocker as `cache_only`).
- **C4 Cache storage fees**: Omitted (`0` cents) with warning `c4_charge_semantics_missing` because `WorkloadLine` has no token-hour or retention-duration input.
- **C4 module export & strict-schema fix note**: `calculateC4PhaseB` is imported directly from `src/lib/cost-engine/c4/calculation.ts` because `src/lib/cost-engine/c4/index.ts` does not re-export it. In `calculateC4PhaseB`, the call to `resolveC4RoutePricing` was updated to pass only `{ baselineInput, baseline, routing, asOfDate, freshnessPolicy }` so it satisfies `C4RoutePricingInputSchema.strict()` when optional `cacheForecasts` or `jointCrossTabs` are supplied (no calculation semantics changed).
- **Meterline committed capacity**: Implemented as an opt-in, flat 20% discount on post-Stage-2 list-price spend (using `bigint` floor division), mutually exclusive with C4 discounts on the same workload. Assumes standard published billing variants (e.g., off-peak/peak cache-miss or context tiers) remain list-price spend unless replaced by a C4 discount program.
