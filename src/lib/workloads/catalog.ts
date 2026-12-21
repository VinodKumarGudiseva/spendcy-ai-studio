import type { AIModel, AIProvider, AIProviderId, QualityRequirement, TaskType } from "@/lib/domain/types";
import { MODELS_BY_PROVIDER, PROVIDER_REGISTRY } from "@/lib/pricing/pricing-registry";
import {
  QualityRequirementSchema,
  TaskTypeSchema,
  type WorkloadLineInput,
} from "@/lib/validation/workloads";

export interface OptionMeta<TValue extends string> {
  readonly value: TValue;
  readonly label: string;
  readonly description: string;
}

const TASK_TYPE_META: Record<TaskType, { label: string; description: string }> = {
  chat: {
    label: "Chat & conversational",
    description: "Interactive back-and-forth assistants, customer support, and copilots.",
  },
  classification_extraction: {
    label: "Classification & extraction",
    description: "Labeling, tagging, sentiment analysis, or structured field extraction.",
  },
  summarization: {
    label: "Summarization",
    description: "Condensing documents, transcripts, threads, or reports.",
  },
  code_generation: {
    label: "Code generation",
    description: "Writing, refactoring, explaining, or reviewing source code.",
  },
  rag_qa: {
    label: "RAG & Q&A",
    description: "Answering questions grounded in retrieved documents or knowledge bases.",
  },
  agentic_multi_step: {
    label: "Agentic multi-step",
    description: "Tool-using workflows requiring planning and chained model calls.",
  },
};

const QUALITY_REQUIREMENT_META: Record<
  QualityRequirement,
  { label: string; description: string }
> = {
  must_stay_frontier: {
    label: "Must stay frontier",
    description: "Highest capability required; avoid downgrading to smaller tiers.",
  },
  good_enough: {
    label: "Good enough",
    description: "Balanced quality and cost; suitable for well-validated alternatives.",
  },
  cheapest_that_works: {
    label: "Cheapest that works",
    description: "Prioritize lowest cost while meeting minimum task accuracy.",
  },
};

export const TASK_TYPE_OPTIONS: ReadonlyArray<OptionMeta<TaskType>> =
  TaskTypeSchema.options.map((value) => ({
    value,
    label: TASK_TYPE_META[value].label,
    description: TASK_TYPE_META[value].description,
  }));

export const QUALITY_REQUIREMENT_OPTIONS: ReadonlyArray<OptionMeta<QualityRequirement>> =
  QualityRequirementSchema.options.map((value) => ({
    value,
    label: QUALITY_REQUIREMENT_META[value].label,
    description: QUALITY_REQUIREMENT_META[value].description,
  }));

export function getProviders(): ReadonlyArray<AIProvider> {
  return PROVIDER_REGISTRY;
}

export function getProviderById(providerId: string): AIProvider | undefined {
  return PROVIDER_REGISTRY.find((provider) => provider.id === providerId);
}

export function getModelsForProvider(providerId: string): ReadonlyArray<AIModel> {
  return MODELS_BY_PROVIDER[providerId] ?? [];
}

export function getModelByProviderAndId(
  providerId: string,
  modelId: string,
): AIModel | undefined {
  return getModelsForProvider(providerId).find((model) => model.id === modelId);
}

export function getDefaultProviderId(): AIProviderId {
  const firstWithModels = PROVIDER_REGISTRY.find(
    (provider) => getModelsForProvider(provider.id).length > 0,
  );
  if (!firstWithModels) {
    throw new Error("Pricing catalogue contains no providers with models.");
  }
  return firstWithModels.id;
}

export function getDefaultModelIdForProvider(providerId: AIProviderId): string {
  const models = getModelsForProvider(providerId);
  const preferred = models.find((model) => model.lifecycleStatus === "active") ?? models[0];
  return preferred ? preferred.id : "";
}

export function formatTaskTypeLabel(taskType: TaskType): string {
  return TASK_TYPE_META[taskType].label;
}

export function formatQualityRequirementLabel(quality: QualityRequirement): string {
  return QUALITY_REQUIREMENT_META[quality].label;
}

export function generateUniqueWorkloadId(existingIds: readonly string[]): string {
  const taken = new Set(existingIds.map((id) => id.trim().toLowerCase()));
  let index = existingIds.length + 1;
  while (taken.has(`workload-${index}`)) {
    index += 1;
  }
  return `workload-${index}`;
}

function generateDefaultWorkloadName(existingNames: readonly string[]): string {
  const taken = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  let index = existingNames.length + 1;
  while (taken.has(`workload ${index}`)) {
    index += 1;
  }
  return `Workload ${index}`;
}

export function createDefaultWorkload(
  existingWorkloads: readonly Pick<WorkloadLineInput, "id" | "name">[] = [],
  overrides: Partial<WorkloadLineInput> = {},
): WorkloadLineInput {
  const providerId = overrides.providerId ?? getDefaultProviderId();
  const modelId = overrides.modelId ?? getDefaultModelIdForProvider(providerId);

  return {
    id: overrides.id ?? generateUniqueWorkloadId(existingWorkloads.map((item) => item.id)),
    name:
      overrides.name ??
      generateDefaultWorkloadName(existingWorkloads.map((item) => item.name)),
    providerId,
    modelId,
    monthlyRequestVolume: overrides.monthlyRequestVolume ?? 10_000,
    averageInputTokensPerRequest: overrides.averageInputTokensPerRequest ?? 1_000,
    averageOutputTokensPerRequest: overrides.averageOutputTokensPerRequest ?? 300,
    taskType: overrides.taskType ?? "chat",
    qualityRequirement: overrides.qualityRequirement ?? "good_enough",
    repeatedInputPrefixSharePercent: overrides.repeatedInputPrefixSharePercent ?? 0,
    batchEligibleSharePercent: overrides.batchEligibleSharePercent ?? 0,
    canWaitUpTo24hSharePercent: overrides.canWaitUpTo24hSharePercent ?? 0,
  };
}

const DUPLICATE_SUFFIX = " (copy)";
const MAX_WORKLOAD_NAME_LENGTH = 120;

export function duplicateWorkload(
  source: Omit<WorkloadLineInput, "canWaitUpTo24hSharePercent"> & {
    canWaitUpTo24hSharePercent?: number;
  },
  existingWorkloads: readonly Pick<WorkloadLineInput, "id">[],
): WorkloadLineInput {
  const trimmedName = source.name.trim();
  const baseName = trimmedName.length > 0 ? trimmedName : "Workload";
  const maxBaseLength = MAX_WORKLOAD_NAME_LENGTH - DUPLICATE_SUFFIX.length;
  const copyName = `${baseName.slice(0, maxBaseLength)}${DUPLICATE_SUFFIX}`;

  return {
    ...source,
    id: generateUniqueWorkloadId(existingWorkloads.map((item) => item.id)),
    name: copyName,
    repeatedInputPrefixSharePercent: source.repeatedInputPrefixSharePercent,
    batchEligibleSharePercent: source.batchEligibleSharePercent,
    canWaitUpTo24hSharePercent: source.canWaitUpTo24hSharePercent ?? 0,
  };
}
