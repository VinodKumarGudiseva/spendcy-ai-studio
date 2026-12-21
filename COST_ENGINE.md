# Deterministic baseline cost engine

Phase C1 calculates baseline monthly token cost only.

## Formula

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

## Price precision

Phase C1 supports catalogue values with at most four fractional decimal places. Catalogue prices using exponent notation or more than four fractional decimal places are rejected.

## Billing variants

If a model has billing variants, the caller must provide one exact selection. Selection is matched deterministically across label, region, service tier, inclusive context-length bounds, peak/off-peak mode and condition.

Overlapping variants or duplicate signatures are ambiguous and rejected. Top-level standard prices are not used when variants exist.

Standard, cache and batch prices remain separate fields.

## Price verification

- Verified prices are calculated.
- Provisional prices are calculated with a warning.
- Unverified prices are rejected.
- Missing, malformed, ambiguous or unsupported prices are rejected.
- Missing prices are never represented as zero.
- A zero price requires provider-specific documented evidence from an official HTTPS pricing domain.

## Limitations

The following features are not implemented in Phase C1:

- Model downgrade
- Intelligent routing
- Prompt caching
- Batch processing
- Meterline committed capacity
- Quality recommendations

These stages must remain explicitly disabled until their inputs and evidence are implemented.
