import { z } from "zod";
import type {
  AIProviderId,
} from "@/lib/domain/types";

export interface BillingVariantSelection {
  modelId: string;
  providerId: AIProviderId;
  label: string;
  serviceTier?: string;
  contextLengthTokens?: number;
  region?: string;
  peakOrOffPeak?: "peak" | "off-peak";
  condition?: string;
}

export const BillingVariantSelectionSchema = z.object({
  modelId: z.string().trim().min(1),
  providerId: z.enum([
    "openai",
    "anthropic",
    "google-gemini",
    "mistral",
    "deepseek",
    "groq",
    "together",
  ]),
  label: z.string().trim().min(1),
  serviceTier: z.string().trim().min(1).optional(),
  contextLengthTokens: z.number().int().positive().optional(),
  region: z.string().trim().min(1).optional(),
  peakOrOffPeak: z.enum(["peak", "off-peak"]).optional(),
  condition: z.string().trim().min(1).optional(),
});

export interface BaselineCalculationInput {
  workloads: readonly import("@/lib/domain/types").WorkloadLine[];
  billingVariantSelections?: readonly BillingVariantSelection[];
}

export interface ExactDecimalPrice {
  numerator: bigint;
  denominator: bigint;
  decimalPlaces: number;
}

export interface ResolvedStandardPricing {
  status: "resolved";
  input: ExactDecimalPrice;
  output: ExactDecimalPrice;
  sourceUrl: string;
  effectiveAt: string | "unavailable";
  lastVerifiedAt: string;
  variantLabel?: string;
}

export interface BaselineError {
  code:
    | "invalid_workload"
    | "model_not_found"
    | "provider_model_mismatch"
    | "inactive_model"
    | "missing_input_price"
    | "missing_output_price"
    | "malformed_input_price"
    | "malformed_output_price"
    | "negative_input_price"
    | "negative_output_price"
    | "non_finite_input_price"
    | "non_finite_output_price"
    | "unsupported_price_precision"
    | "missing_zero_pricing_evidence"
    | "invalid_zero_pricing_evidence"
    | "unverified_price"
    | "billing_variant_selection_required"
    | "billing_variant_not_found"
    | "billing_variant_extra_dimension"
    | "billing_variant_missing_dimension"
    | "billing_variant_duplicate"
    | "billing_variant_ambiguous";
  message: string;
  workloadId?: string;
  providerId?: AIProviderId;
  modelId?: string;
  variantLabel?: string;
}

export interface BaselineWarning {
  code:
    | "provisional_price"
    | "unverified_task_suitability"
    | "unavailable_provider_effective_date"
    | "billing_variant_selected";
  message: string;
  workloadId?: string;
  providerId?: AIProviderId;
  modelId?: string;
  variantLabel?: string;
}

export interface BaselineLineResult {
  workloadId: string;
  workloadName: string;
  providerId: AIProviderId;
  modelId: string;
  modelName: string;
  monthlyInputTokens: bigint;
  monthlyOutputTokens: bigint;
  inputCostCents: bigint;
  outputCostCents: bigint;
  monthlyCostCents: bigint;
  inputCostUsd: string;
  outputCostUsd: string;
  monthlyCostUsd: string;
  warnings: readonly BaselineWarning[];
}

export interface BaselineAggregateResult {
  monthlyInputTokens: bigint;
  monthlyOutputTokens: bigint;
  inputCostCents: bigint;
  outputCostCents: bigint;
  monthlyCostCents: bigint;
  inputCostUsd: string;
  outputCostUsd: string;
  monthlyCostUsd: string;
  lineResults: readonly BaselineLineResult[];
  warnings: readonly BaselineWarning[];
}

export type BaselineCalculationResult =
  | { status: "success"; data: BaselineAggregateResult }
  | { status: "error"; errors: readonly BaselineError[] };

export interface ResolvedModel {
  model: import("@/lib/domain/types").AIModel;
  warnings: readonly BaselineWarning[];
}

export type BillingVariantResolution =
  | { status: "resolved"; pricing: ResolvedStandardPricing }
  | { status: "error"; error: BaselineError };
