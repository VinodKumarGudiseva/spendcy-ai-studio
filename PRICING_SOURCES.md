# Pricing sources

This document defines the evidence requirements for Spendcy's future model-pricing registry. It does not contain model prices or populate the model catalogue.

## Official provider pricing documentation

The following links are official provider sources. They are starting points for future evidence collection and must be checked before a pricing record is accepted.

| Provider | Official documentation |
|---|---|
| OpenAI | [OpenAI Platform pricing](https://platform.openai.com/docs/pricing) |
| Anthropic | [Anthropic API pricing documentation](https://platform.claude.com/docs/en/about-claude/pricing) |
| Google Gemini | [Gemini Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| Mistral | [Mistral API inference pricing](https://docs.mistral.ai/inference/pricing) |
| DeepSeek | [DeepSeek models and pricing](https://api-docs.deepseek.com/quick_start/pricing) |
| Groq | [Groq supported models and prices](https://console.groq.com/docs/models) |
| Together AI | [Together AI general pricing page](https://www.together.ai/pricing), including serverless inference pricing |

Each registry record must point to the official provider source that directly supports the recorded price or explicitly to the provider documentation that proves a feature is unavailable.

The Google Gemini link was verified as official Gemini Developer API pricing documentation.

## Required price representation

Every populated price must be represented numerically as:

- Currency: `USD`
- Unit: `USD_PER_MILLION_TOKENS`

Input and output prices must be stored separately. Provider documentation may use another display format, but registry values must be normalized to USD per million tokens before use.

No price may be inferred from a package, screenshot, blog post, reseller, or approximate provider statement. No missing or unavailable price may be converted to zero.

## Mandatory provenance

Every populated model pricing record requires:

- Official source URL
- Provider-documented effective date, or `unavailable`
- Price-check date
- Last verified date

The effective date must come from the official source or be marked pending until it can be verified. A page-visit date alone is not an effective date. The last verified date is the date Spendcy personnel or an automated process checked the official source and confirmed that the record matches it.

## Pricing modes that must be documented

For each model and billing variant, document:

- **Standard input:** USD per million input tokens.
- **Standard output:** USD per million output tokens.
- **Cache reads:** Cached input price in USD per million tokens, if offered.
- **Cache writes:** Each applicable cache-write rate and any duration or condition that causes it to differ.
- **Batch input:** Batch input price in USD per million tokens, if offered.
- **Batch output:** Batch output price in USD per million tokens, if offered.
- **Service tiers:** Standard, priority, provisioned, flex, batch, or other tier names only when officially documented.
- **Context-length thresholds:** Separate prices where provider pricing changes at a context length.
- **Peak/off-peak pricing:** Distinct prices and the provider's documented schedule.
- **Region or deployment differences:** Region, API, or hosted-service variants that change price.
- **Feature eligibility:** Required account tier, free-tier limits, or conditions attached to a price.

Provider cache mechanisms differ. Cache-write prices must not be merged or assumed to be uniform across cache durations or conditions.

Different provider billing variants must be represented as distinct pricing records when their rates differ. A service tier, context-length range, peak/off-peak schedule, region, or deployment variant may not be combined with another variant unless the provider documents identical rates and billing conditions.

## Zero-cost and missing-data rules

The registry must distinguish:

- `unsupported`: The provider officially documents that the feature is unavailable.
- `unverified`: Spendcy has not found and verified the provider documentation.
- `not offered for this model`: Provider documentation does not apply this pricing feature to the model.
- `missing optional price`: No verified numeric price exists.

Missing prices, unsupported features, and unverified data must never be silently interpreted as zero. Cost calculations must reject or explicitly exclude records whose required pricing information is missing until separate, verified inputs are available.

## Pending verification table

**PENDING VERIFICATION — NO PRICES OR EFFECTIVE DATES ARE ASSIGNED.**

| Provider | Model ID | Standard input price (USD/M tokens) | Standard output price (USD/M tokens) | Cache-read price (USD/M tokens) | Cache-write price (USD/M tokens) | Cache-write duration/condition | Batch input price (USD/M tokens) | Batch output price (USD/M tokens) | Service/billing tier | Context-length pricing variant | Peak/off-peak variant | Region/deployment variant | Official source URL | Effective date | Last verified date | Verification status |
|---|---|---:|---:|---:|---:|---|---:|---:|---|---|---|---|---|---|---|---|
| OpenAI | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Anthropic | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Google Gemini | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Mistral | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| DeepSeek | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Groq | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
| Together AI | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Pending | Unverified |
