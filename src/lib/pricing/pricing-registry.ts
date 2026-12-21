import type { AIProvider, AIModel } from "@/lib/domain/types";
import { MODEL_CATALOGUE } from "@/lib/pricing/models";
import { PROVIDERS } from "@/lib/pricing/providers";
import { validateModelCatalogue } from "@/lib/pricing/catalogue-validation";

export const MODEL_REGISTRY: ReadonlyArray<AIModel> = MODEL_CATALOGUE;

export const PROVIDER_REGISTRY: ReadonlyArray<AIProvider> = PROVIDERS;

export const MODELS_BY_PROVIDER = PROVIDERS.reduce<
  Record<string, ReadonlyArray<AIModel>>
>((result, provider) => {
  result[provider.id] = MODEL_CATALOGUE.filter(
    (model) => model.providerId === provider.id,
  );
  return result;
}, {});

export const CATALOGUE_VALIDATION = validateModelCatalogue(MODEL_CATALOGUE);
