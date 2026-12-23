import { describe, expect, it } from "vitest";
import { MODEL_REGISTRY, PROVIDER_REGISTRY } from "@/lib/pricing/pricing-registry";
import {
  QualityRequirementSchema,
  TaskTypeSchema,
  WorkloadInputSchema,
} from "@/lib/validation/workloads";
import {
  QUALITY_REQUIREMENT_OPTIONS,
  TASK_TYPE_OPTIONS,
  createDefaultWorkload,
  duplicateWorkload,
  generateUniqueWorkloadId,
  getDefaultModelIdForProvider,
  getModelsForProvider,
  getProviders,
} from "@/lib/workloads/catalog";
import {
  WORKLOAD_DRAFT_STORAGE_KEY,
  clearWorkloadDraft,
  loadWorkloadDraft,
  saveWorkloadDraft,
  validateWorkloadSubmission,
  type StorageLike,
} from "@/lib/workloads/storage";

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  dump(): Record<string, string>;
} {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    dump: () => Object.fromEntries(store.entries()),
  };
}

describe("Workload intake catalog helpers", () => {
  it("exposes every provider and filters models strictly from the pricing registry", () => {
    const providers = getProviders();
    expect(providers.map((p) => p.id)).toEqual(PROVIDER_REGISTRY.map((p) => p.id));

    for (const provider of providers) {
      const models = getModelsForProvider(provider.id);
      const expectedModels = MODEL_REGISTRY.filter(
        (model) => model.providerId === provider.id,
      );
      expect(models.map((m) => m.id)).toEqual(expectedModels.map((m) => m.id));
      expect(models.every((m) => m.providerId === provider.id)).toBe(true);
      if (models.length > 0) {
        const defaultModelId = getDefaultModelIdForProvider(provider.id);
        expect(models.some((m) => m.id === defaultModelId)).toBe(true);
      }
    }
  });

    it("includes active and preview models from the catalogue and returns empty list for unknown providers", () => {
    const mistralModels = getModelsForProvider("mistral");

    expect(mistralModels).toContainEqual(
      expect.objectContaining({
        id: "mistral-5-nano",
        lifecycleStatus: "active",
      }),
    );

    const groqModels = getModelsForProvider("groq");

    expect(groqModels).toContainEqual(
      expect.objectContaining({
        id: "openai/gpt-oss-safeguard-20b",
        lifecycleStatus: "preview",
      }),
    );

    expect(getModelsForProvider("unknown-provider")).toEqual([]);
  });

  it("covers every task type and quality requirement enum option", () => {
    expect(TASK_TYPE_OPTIONS.map((o) => o.value)).toEqual(TaskTypeSchema.options);
    expect(QUALITY_REQUIREMENT_OPTIONS.map((o) => o.value)).toEqual(
      QualityRequirementSchema.options,
    );
  });

  it("creates valid default workloads with unique IDs and zeroed independent percentages", () => {
    const first = createDefaultWorkload([]);
    const second = createDefaultWorkload([first]);
    const third = createDefaultWorkload([first, second]);

    expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    expect(first.repeatedInputPrefixSharePercent).toBe(0);
    expect(first.batchEligibleSharePercent).toBe(0);
    expect(first.canWaitUpTo24hSharePercent).toBe(0);

    const validation = WorkloadInputSchema.safeParse({
      workloads: [first, second, third],
    });
    expect(validation.success).toBe(true);
  });

  it("generates unique IDs even when existing IDs differ only in casing", () => {
    const nextId = generateUniqueWorkloadId(["WORKLOAD-1", "workload-2"]);
    expect(nextId).toBe("workload-3");
  });

  it("duplicates every field verbatim while keeping batch and 24h wait shares independent", () => {
    const source = createDefaultWorkload([], {
      id: "support-chat",
      name: "Customer support chatbot",
      providerId: "anthropic",
      modelId: "claude-sonnet-5-5",
      monthlyRequestVolume: 250_000,
      averageInputTokensPerRequest: 2_400,
      averageOutputTokensPerRequest: 450,
      taskType: "rag_qa",
      qualityRequirement: "must_stay_frontier",
      repeatedInputPrefixSharePercent: 65,
      batchEligibleSharePercent: 15,
      canWaitUpTo24hSharePercent: 80,
    });

    const copy = duplicateWorkload(source, [source]);

    expect(copy.id).not.toBe(source.id);
    expect(copy.name).toBe("Customer support chatbot (copy)");
    expect(copy.providerId).toBe("anthropic");
    expect(copy.modelId).toBe("claude-sonnet-5-5");
    expect(copy.monthlyRequestVolume).toBe(250_000);
    expect(copy.averageInputTokensPerRequest).toBe(2_400);
    expect(copy.averageOutputTokensPerRequest).toBe(450);
    expect(copy.taskType).toBe("rag_qa");
    expect(copy.qualityRequirement).toBe("must_stay_frontier");
    expect(copy.repeatedInputPrefixSharePercent).toBe(65);
    expect(copy.batchEligibleSharePercent).toBe(15);
    expect(copy.canWaitUpTo24hSharePercent).toBe(80);

    const validation = WorkloadInputSchema.safeParse({
      workloads: [source, copy],
    });
    expect(validation.success).toBe(true);
  });

  it("caps duplicated workload name at 120 characters to satisfy schema limits", () => {
    const longName = "A".repeat(120);
    const source = createDefaultWorkload([], { name: longName });
    const copy = duplicateWorkload(source, [source]);
    expect(copy.name.length).toBeLessThanOrEqual(120);
    expect(copy.name.endsWith(" (copy)")).toBe(true);
  });
});

describe("Workload intake localStorage persistence", () => {
  it("returns empty when no draft is saved", () => {
    const storage = createMemoryStorage();
    expect(loadWorkloadDraft(storage)).toEqual({ status: "empty" });
  });

  it("persists and restores complete workload rows without dropping or coupling fields", () => {
    const storage = createMemoryStorage();
    const rowA = createDefaultWorkload([], {
      id: "w-a",
      name: "Support chat",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      monthlyRequestVolume: 120_000,
      averageInputTokensPerRequest: 1_500,
      averageOutputTokensPerRequest: 300,
      taskType: "chat",
      qualityRequirement: "good_enough",
      repeatedInputPrefixSharePercent: 40,
      batchEligibleSharePercent: 10,
      canWaitUpTo24hSharePercent: 75,
    });
    const rowB = createDefaultWorkload([rowA], {
      id: "w-b",
      name: "Nightly extraction",
      providerId: "google-gemini",
      modelId: "gemini-3.5-flash-lite",
      monthlyRequestVolume: 50_000,
      averageInputTokensPerRequest: 3_000,
      averageOutputTokensPerRequest: 200,
      taskType: "classification_extraction",
      qualityRequirement: "cheapest_that_works",
      repeatedInputPrefixSharePercent: 20,
      batchEligibleSharePercent: 95,
      canWaitUpTo24hSharePercent: 100,
    });

    const saved = saveWorkloadDraft([rowA, rowB], storage, "2026-12-20T21:00:00.000Z");
    expect(saved).toEqual({ ok: true, updatedAt: "2026-12-20T21:00:00.000Z" });

    const loaded = loadWorkloadDraft(storage);
    expect(loaded.status).toBe("loaded");
    if (loaded.status !== "loaded") return;
    expect(loaded.migratedMissingWaitShare).toBe(false);
    expect(loaded.updatedAt).toBe("2026-12-20T21:00:00.000Z");
    expect(loaded.workloads).toEqual([rowA, rowB]);
  });

  it("migrates legacy saved drafts omitting canWaitUpTo24hSharePercent to 0 without copying batchEligibleSharePercent", () => {
    const legacyRow = {
      id: "legacy-1",
      name: "Legacy batch workload",
      providerId: "anthropic",
      modelId: "claude-fable-5-2",
      monthlyRequestVolume: 20_000,
      averageInputTokensPerRequest: 800,
      averageOutputTokensPerRequest: 150,
      taskType: "summarization",
      qualityRequirement: "good_enough",
      repeatedInputPrefixSharePercent: 30,
      batchEligibleSharePercent: 85,
    };

    const storage = createMemoryStorage({
      [WORKLOAD_DRAFT_STORAGE_KEY]: JSON.stringify({
        version: 1,
        updatedAt: "2026-12-19T00:00:00.000Z",
        workloads: [legacyRow],
      }),
    });

    const loaded = loadWorkloadDraft(storage);
    expect(loaded.status).toBe("loaded");
    if (loaded.status !== "loaded") return;

    expect(loaded.migratedMissingWaitShare).toBe(true);
    expect(loaded.workloads[0].batchEligibleSharePercent).toBe(85);
    expect(loaded.workloads[0].canWaitUpTo24hSharePercent).toBe(0);

    const validated = validateWorkloadSubmission({ workloads: loaded.workloads });
    expect(validated.success).toBe(true);
  });

  it("preserves cleared numeric fields (NaN) across serialization so validation still fails on reload", () => {
    const storage = createMemoryStorage();
    const row = createDefaultWorkload([], {
      monthlyRequestVolume: Number.NaN,
      canWaitUpTo24hSharePercent: 40,
    });

    saveWorkloadDraft([row], storage);
    const loaded = loadWorkloadDraft(storage);
    expect(loaded.status).toBe("loaded");
    if (loaded.status !== "loaded") return;

    expect(Number.isNaN(loaded.workloads[0].monthlyRequestVolume)).toBe(true);
    expect(loaded.workloads[0].canWaitUpTo24hSharePercent).toBe(40);

    const validated = validateWorkloadSubmission({ workloads: loaded.workloads });
    expect(validated.success).toBe(false);
  });

  it("recovers gracefully from corrupted or unsupported draft payloads", () => {
    const corrupt = createMemoryStorage({
      [WORKLOAD_DRAFT_STORAGE_KEY]: "{not-json",
    });
    expect(loadWorkloadDraft(corrupt).status).toBe("invalid");

    const wrongVersion = createMemoryStorage({
      [WORKLOAD_DRAFT_STORAGE_KEY]: JSON.stringify({
        version: 99,
        workloads: [],
      }),
    });
    expect(loadWorkloadDraft(wrongVersion).status).toBe("invalid");

    const malformedRow = createMemoryStorage({
      [WORKLOAD_DRAFT_STORAGE_KEY]: JSON.stringify({
        version: 1,
        workloads: ["not-an-object"],
      }),
    });
    expect(loadWorkloadDraft(malformedRow).status).toBe("invalid");
  });

  it("clears only the Spendcy workload draft key", () => {
    const storage = createMemoryStorage({
      [WORKLOAD_DRAFT_STORAGE_KEY]: JSON.stringify({ version: 1, workloads: [] }),
      "other-key": "keep-me",
    });

    expect(clearWorkloadDraft(storage)).toBe(true);
    expect(storage.dump()).toEqual({ "other-key": "keep-me" });
  });

  it("handles inaccessible storage without throwing", () => {
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };

    expect(loadWorkloadDraft(throwingStorage).status).toBe("invalid");
    expect(saveWorkloadDraft([createDefaultWorkload([])], throwingStorage).ok).toBe(
      false,
    );
    expect(clearWorkloadDraft(throwingStorage)).toBe(false);
  });
});

describe("Workload submission validation", () => {
  it("accepts a complete payload and preserves independent fields", () => {
    const w = createDefaultWorkload([], {
      batchEligibleSharePercent: 20,
      canWaitUpTo24hSharePercent: 90,
      repeatedInputPrefixSharePercent: 55,
    });
    const result = validateWorkloadSubmission({ workloads: [w] });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.workloads[0]).toEqual(w);
  });

  it("rejects empty collections, duplicate IDs, and out-of-range percentages", () => {
    expect(validateWorkloadSubmission({ workloads: [] }).success).toBe(false);

    const base = createDefaultWorkload([], { id: "dup-id" });
    expect(
      validateWorkloadSubmission({
        workloads: [base, { ...base, id: "DUP-ID", name: "Second" }],
      }).success,
    ).toBe(false);

    expect(
      validateWorkloadSubmission({
        workloads: [{ ...base, canWaitUpTo24hSharePercent: 101 }],
      }).success,
    ).toBe(false);

    expect(
      validateWorkloadSubmission({
        workloads: [{ ...base, canWaitUpTo24hSharePercent: -1 }],
      }).success,
    ).toBe(false);

    expect(
      validateWorkloadSubmission({
        workloads: [{ ...base, batchEligibleSharePercent: 10.5 }],
      }).success,
    ).toBe(false);
  });
});
