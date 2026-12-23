# Spendcy pricing sources and model catalogue

**Last checked:** 23 December 2026
**Currency and unit:** USD per million tokens (`USD_PER_MILLION_TOKENS`)
**Scope:** Public API/serverless prices represented in `src/lib/pricing/models.ts`.

This document records the model prices currently represented in Spendcy's catalogue. It is not a promise that every model or feature is available to every account, region, endpoint, or service tier. Provider prices can change; re-check the linked official source before relying on a calculation or publishing a new catalogue snapshot.

## Evidence and status rules

- Every populated price has an official provider source URL in the corresponding catalogue record.
- `effectiveAt: "unavailable"` means the provider page did not provide a verified effective date for the price captured here. It does **not** mean the price is pending or zero.
- `priceCheckedAt` and `lastVerifiedAt` are set to `2026-12-23` for this catalogue audit.
- `verificationStatus: "provisional"` is retained for the Gemini records and Groq GPT-OSS 20B/Safeguard records by the catalogue's normalization step. Groq GPT-OSS 120B and the other records retain their raw verification status.
- `tierEvidenceStatus: "unverified"` is deliberately assigned to every catalogue record. The flagship/mid-tier/economical labels are Spendcy classifications, not provider-certified quality rankings.
- `supported` means the relevant provider documentation supports the feature for the model/service represented. `unverified` means Spendcy has not established model-specific eligibility or pricing. A missing optional numeric price is never interpreted as zero.
- A numeric cached-input price is a price input, not by itself proof that every prompt can be cached. Cache eligibility, minimum prefix size, retention, cache-write charges, and cache-hit behavior remain provider-specific.
- Prices from a provider-hosted model are distinct from the upstream model creator's direct API prices. For example, Groq-hosted GPT-OSS and Together-hosted GLM prices are the host provider's prices.

## Official provider sources

| Provider | Official source used by catalogue records |
|---|---|
| OpenAI | [API pricing](https://developers.openai.com/api/docs/pricing) |
| Anthropic | [API pricing](https://platform.claude.com/docs/en/about-claude/pricing) |
| Google Gemini | [Gemini Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing) |
| Mistral | [Inference pricing](https://docs.mistral.ai/inference/pricing) and model-specific model pages |
| DeepSeek | [API pricing](https://api-docs.deepseek.com/quick_start/pricing) |
| Groq | [Supported models and prices](https://console.groq.com/docs/models); see also the [prompt caching documentation](https://console.groq.com/docs/prompt-caching) |
| Together AI | [Serverless models and pricing](https://docs.together.ai/docs/serverless/models) |

## Model price catalogue

All amounts below are USD per million tokens. `—` means no numeric price is currently populated in the catalogue; it must not be treated as free.

| Provider / hosted service | Model ID | Spendcy tier | Standard input | Cached input | Standard output | Batch input | Batch output | Cache writes / variants | Lifecycle / verification |
|---|---|---|---:|---:|---:|---:|---:|---|---|
| OpenAI | `gpt-6.3-astra` | Flagship | 8.00 | 0.40 | 40.00 | 4.00 | 20.00 | 10.00 (30m); 20.00 (12h) | Active / verified |
| OpenAI | `gpt-6.2-sol` | Mid-tier | 2.00 | 0.10 | 10.00 | 1.00 | 5.00 | 2.50 (30m); 5.00 (12h) | Active / verified |
| OpenAI | `gpt-6-luna` | Economical | 0.10 | 0.01 | 0.50 | 0.05 | 0.25 | 0.125 (30m); 0.25 (12h) | Active / verified |
| Anthropic | `claude-fable-5-2` | Flagship | 8.00 | 0.20 | 40.00 | 4.00 | 20.00 | 10.00 (5m); 16.00 (1h) | Active / verified |
| Anthropic | `claude-sonnet-5-5` | Mid-tier | 2.00 | 0.10 | 10.00 | 1.00 | 5.00 | 2.50 (5m); 4.00 (1h) | Active / verified |
| Anthropic | `claude-haiku-5-5` | Economical | 0.10 | 0.01 | 0.50 | 0.05 | 0.25 | 0.125 (5m); 0.20 (1h); >100k input variant: 0.50 / 2.50 input/output and 0.05 cached input | Active / verified |
| Google Gemini | `gemini-4-carbon` | Flagship | 4.00 | 0.20 | 20.00 | 2.00 | 10.00 | No cache-write rate represented | Active / provisional |
| Google Gemini | `gemini-4-neon` | Mid-tier | 3.00 | 0.15 | 15.00 | 1.50 | 7.50 | No cache-write rate represented | Active / provisional |
| Google Gemini | `gemini-3.5-flash-lite` | Economical | 0.30 | 0.03 | 2.50 | 0.15 | 1.25 | No cache-write rate represented; provider documents storage charges separately | Active / provisional |
| Mistral | `mistral-large-4` | Flagship | 0.70 | 0.07 | 2.10 | — | — | No cache-write rate represented | Active / verified |
| Mistral | `mistral-small-4` | Mid-tier | 0.15 | — | 0.60 | — | — | Cache price not populated; capability remains unverified | Active / verified |
| Mistral | `mistral-5-nano` | Economical | 0.105 | 0.0125 | 0.30 | — | — | No cache-write rate represented | Active / verified |
| Mistral | `ministral-3-3b-25-12` | Economical | 0.10 | — | 0.10 | — | — | Cache price not populated; model record remains provisional | Active / provisional |
| DeepSeek | `deepseek-flash` | Mid-tier | 0.15 off-peak; 0.30 peak | 0.003 off-peak; 0.006 peak | 0.60 off-peak; 1.20 peak | — | — | Separate cache-miss and cache-hit variants | Active / verified |
| DeepSeek | `deepseek-v4-pro` | Flagship | 0.66 off-peak; 1.32 peak | 0.022 off-peak; 0.044 peak | 1.98 off-peak; 3.96 peak | — | — | Separate cache-miss and cache-hit variants | Active / verified |
| Groq (OpenAI model hosted by Groq) | `openai/gpt-oss-120b` | Flagship | 0.33 | 0.17 | 0.71 | — | — | Prompt caching supported; batch pricing unverified | Active / verified |
| Groq (OpenAI model hosted by Groq) | `openai/gpt-oss-20b` | Mid-tier | 0.17 | 0.09 | 0.36 | — | — | Prompt caching supported; batch pricing unverified | Active / provisional |
| Groq (OpenAI model hosted by Groq) | `openai/gpt-oss-safeguard-20b` | Economical | 0.17 | 0.09 | 0.36 | — | — | Prompt caching supported; batch pricing unverified | Preview / provisional |
| Together AI (Z.ai model hosted by Together) | `zai-org/GLM-5.3` | Flagship | 1.26 | 0.234 | 3.96 | — | — | Cache price represented; batch unverified | Active / verified |
| Together AI (Z.ai model hosted by Together) | `zai-org/GLM-5.3-Flash` | Mid-tier | 0.15 | 0.03 | 0.50 | — | — | Cache price represented; batch unverified | Active / verified |
| Together AI (Alibaba model hosted by Together) | `Qwen/Qwen3.5-9B` | Economical | 0.17 | — | 0.25 | — | — | Cache and batch unverified | Active / verified |

## Provider-specific qualifications

### OpenAI

The catalogue includes the standard, cached-input, cache-write-duration, and batch rates shown in the official pricing source for the listed model IDs. Cache-write durations are kept distinct; the 30-minute and 12-hour rates must not be blended. OpenAI's background processing discounts are not represented as batch prices and are not inferred from a workload's ability to wait up to 24 hours.

### Anthropic

Prompt-cache writes are duration-sensitive and are recorded separately. Haiku's over-100,000-token input pricing is represented as a separate context-length billing variant. Do not apply the base Haiku rate to prompts in that context range. The base record's batch rates should not be assumed to apply to a context-length variant unless the corresponding variant data explicitly includes them.

### Google Gemini

The catalogue records standard, cached-input, and batch prices where present in the provider pricing documentation. Gemini cache storage charges are separate from cached-token read prices; the current pricing type does not represent a token-hour storage charge, so the cost engine must not imply that the cached-input rate is the complete cost of using explicit context caching. Gemini model verification remains provisional in the catalogue normalization step pending the project's model-ID and tier evidence review.

### Mistral

Mistral-hosted model pricing is not interchangeable with the same upstream model hosted by another provider. Mistral Small 4 and Ministral 3 (3B) have no cached-input price populated in this snapshot. Do not interpret the missing values as zero or as proof that caching is unsupported. The Mistral 5 Nano record is active; the official pricing page lists it among generally available models.

### DeepSeek

Peak/off-peak cache-miss and cache-hit prices are separate billing variants. The schedule is provider-defined and time-zone-sensitive; the application must not select a variant without a trustworthy clock and the documented provider schedule. Batch prices are not populated. Do not treat the standard top-level price as a substitute for selecting the applicable billing variant.

### Groq

Groq's listed GPT-OSS models are OpenAI-created models served through Groq. The rates in this table are Groq-hosted rates, not OpenAI API rates. Groq documents prompt caching and cached-input prices for the three listed GPT-OSS models. Batch processing remains unverified in this catalogue; no batch price is invented. The Safeguard 20B record remains preview.

### Together AI

The GLM and Qwen rates are Together-hosted serverless rates. They must not be substituted with Z.ai or Alibaba direct API prices. Cache prices are populated only for the two GLM records in this snapshot; batch prices remain unverified.

## Missing data and cost-engine behavior

1. A missing optional price (`—`) is not zero.
2. Do not calculate cache savings unless the workload's cacheable-token share and provider/model cache eligibility are both established.
3. Do not calculate batch savings unless the model's batch eligibility, batch price, and workload wait eligibility are all established.
4. Do not combine cache and batch discounts unless the provider documents that the combination is allowed and the pricing model can represent the combined billing semantics.
5. Do not compare hosted-provider rates with upstream direct-provider rates as though they were the same service.
6. Keep model tier evidence separate from price verification. A verified price does not establish that a model is quality-equivalent to another model.
7. Keep provider-effective dates as `unavailable` unless the provider explicitly documents an effective date. Do not replace this with the date Spendcy checked the page.

## Audit notes

- Catalogue records are checked as of **2026-12-23**.
- No provider-effective date is asserted in this snapshot; records use `effectiveAt: "unavailable"`.
- The catalogue contains 21 model records across seven provider/service categories.
- All Spendcy model tiers remain evidence-unverified. The tier labels are provisional product classifications until backed by model-quality evidence in `MODEL_TIERS.md`.
- This document and the TypeScript catalogue must be updated together whenever a price, model lifecycle, provider capability, or verification status changes.
