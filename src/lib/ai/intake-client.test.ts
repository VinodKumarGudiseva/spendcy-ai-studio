import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { INTAKE_LIMITS } from "@/lib/ai/intake-config";
import type { IntakeSuccessResponse } from "@/lib/ai/intake-schema";
import {
  AI_INTAKE_ENDPOINT,
  AI_INTAKE_MAX_DESCRIPTION_CHARS,
  AI_INTAKE_MAX_WORKLOADS,
  WORKLOAD_BUILDER_MAX_ROWS,
  createReviewDraftsFromResponse,
  isBudgetNotHardGuaranteed,
  prepareWorkloadsForImport,
  submitAiIntakeRequest,
  validateReviewDraft,
  type AiReviewWorkloadDraft,
} from "@/lib/ai/intake-client";
import { createDefaultWorkload } from "@/lib/workloads/catalog";
import {
  loadWorkloadDraft,
  saveWorkloadDraft,
  type StorageLike,
} from "@/lib/workloads/storage";
import { AiWorkloadIntake } from "@/components/analyze/ai-workload-intake";
import { AiWorkloadReviewCard } from "@/components/analyze/ai-workload-review-card";

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function buildSuccessPayload(
  overrides: Partial<IntakeSuccessResponse> = {},
): IntakeSuccessResponse {
  return {
    status: "ok",
    workloads: [
      {
        id: "workload-1",
        workload: {
          id: "workload-1",
          name: "Support chat",
          providerId: "anthropic",
          modelId: "claude-sonnet-5-5",
          monthlyRequestVolume: 250_000,
          averageInputTokensPerRequest: 1_800,
          averageOutputTokensPerRequest: 350,
          taskType: "chat",
          qualityRequirement: "good_enough",
          repeatedInputPrefixSharePercent: 60,
          batchEligibleSharePercent: 0,
          canWaitUpTo24hSharePercent: 0,
        },
        schemaValid: true,
        validationErrors: [],
        fieldProvenance: {
          name: { source: "user_provided", note: "Named support chat." },
          providerId: { source: "user_provided", note: "Explicitly mentioned Anthropic." },
          modelId: { source: "user_provided", note: "Explicitly mentioned claude-sonnet-5-5." },
          monthlyRequestVolume: { source: "user_provided", note: "Stated 250,000 requests/month." },
          averageInputTokensPerRequest: { source: "user_provided", note: "Stated ~1,800 input tokens." },
          averageOutputTokensPerRequest: { source: "user_provided", note: "Stated ~350 output tokens." },
          taskType: { source: "inferred", note: "Inferred chat from customer support description." },
          qualityRequirement: { source: "user_provided", note: "Stated good enough quality." },
          repeatedInputPrefixSharePercent: { source: "user_provided", note: "Stated 60% repeated prefix." },
          batchEligibleSharePercent: { source: "inferred", note: "Not stated; defaulted to 0% for review." },
          canWaitUpTo24hSharePercent: { source: "inferred", note: "Not stated; defaulted to 0% for review." },
        },
        inferredFields: [
          { field: "taskType", reason: "Inferred chat from customer support description." },
          { field: "batchEligibleSharePercent", reason: "Not stated; defaulted to 0% for review." },
          { field: "canWaitUpTo24hSharePercent", reason: "Not stated; defaulted to 0% for review." },
        ],
        missingFields: [],
      },
      {
        id: "workload-2",
        workload: {
          id: "workload-2",
          name: "Invoice extractor",
          providerId: "openai",
          modelId: "gpt-6-luna",
          monthlyRequestVolume: null,
          averageInputTokensPerRequest: 900,
          averageOutputTokensPerRequest: null,
          taskType: "classification_extraction",
          qualityRequirement: "cheapest_that_works",
          repeatedInputPrefixSharePercent: 0,
          batchEligibleSharePercent: 85,
          canWaitUpTo24hSharePercent: 90,
        },
        schemaValid: false,
        validationErrors: [
          {
            field: "monthlyRequestVolume",
            message: "Expected number, received null",
          },
          {
            field: "averageOutputTokensPerRequest",
            message: "Expected number, received null",
          },
        ],
        fieldProvenance: {
          name: { source: "user_provided", note: "Named invoice extractor." },
          providerId: { source: "user_provided", note: "Explicitly mentioned OpenAI." },
          modelId: { source: "user_provided", note: "Explicitly mentioned gpt-6-luna." },
          monthlyRequestVolume: { source: "missing", note: "Monthly volume was omitted." },
          averageInputTokensPerRequest: { source: "user_provided", note: "Stated ~900 input tokens." },
          averageOutputTokensPerRequest: { source: "missing", note: "Output token count was omitted." },
          taskType: { source: "user_provided", note: "Stated classification/extraction." },
          qualityRequirement: { source: "user_provided", note: "Stated cheapest option." },
          repeatedInputPrefixSharePercent: { source: "inferred", note: "Not stated; defaulted to 0%." },
          batchEligibleSharePercent: { source: "user_provided", note: "Stated 85% batch-eligible." },
          canWaitUpTo24hSharePercent: { source: "user_provided", note: "Stated 90% can wait up to 24h." },
        },
        inferredFields: [
          { field: "repeatedInputPrefixSharePercent", reason: "Not stated; defaulted to 0%." },
        ],
        missingFields: [
          { field: "monthlyRequestVolume", reason: "Monthly volume was omitted." },
          { field: "averageOutputTokensPerRequest", reason: "Output token count was omitted." },
        ],
      },
    ],
    validatedWorkloadInput: null,
    reviewWarnings: [
      {
        code: "missing_essential_field",
        workloadId: "workload-2",
        field: "monthlyRequestVolume",
        message: '"Invoice extractor" is missing monthly request volume and requires review.',
      },
      {
        code: "inferred_field_applied",
        workloadId: "workload-1",
        message: '"Support chat" includes 3 inferred or defaulted fields for review.',
      },
    ],
    usage: {
      model: "gemini-helium",
      inputTokens: 1200,
      outputTokens: 450,
      thoughtTokens: 100,
      totalTokens: 1750,
      usageStatus: "complete",
      estimatedCostUsd: "$0.005925",
      reservedCostUsd: "$0.062000",
      reconciled: true,
      reservationOverrun: false,
      dailyLimitExceeded: false,
      hardCapGuaranteed: false,
      budgetGuarantee: "conservative_byte_bound_not_hard_guaranteed",
    },
    metadata: {
      maxWorkloads: 20,
      extractedCount: 2,
      completeCount: 1,
      requiresUserReview: true,
    },
    ...overrides,
  };
}

describe("AI intake client limits and contract alignment", () => {
  it("matches backend INTAKE_LIMITS constants", () => {
    expect(AI_INTAKE_MAX_DESCRIPTION_CHARS).toBe(INTAKE_LIMITS.maxDescriptionChars);
    expect(AI_INTAKE_MAX_WORKLOADS).toBe(INTAKE_LIMITS.maxWorkloadLines);
    expect(WORKLOAD_BUILDER_MAX_ROWS).toBe(1000);
  });

  it("identifies non-hard-guaranteed budget responses honestly", () => {
    const payload = buildSuccessPayload();
    expect(isBudgetNotHardGuaranteed(payload.usage)).toBe(true);
    expect(
      isBudgetNotHardGuaranteed({
        ...payload.usage,
        hardCapGuaranteed: undefined,
        budgetGuarantee: undefined,
      }),
    ).toBe(false);
  });
});

describe("submitAiIntakeRequest", () => {
  it("posts JSON to /api/ai/intake with Content-Type header and parses a valid response", async () => {
    const payload = buildSuccessPayload();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await submitAiIntakeRequest("  Two workloads  ", fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(AI_INTAKE_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: "Two workloads" }),
      cache: "no-store",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.workloads).toHaveLength(2);
    expect(result.data.usage.hardCapGuaranteed).toBe(false);
  });

  it("rejects empty or over-8000-character descriptions before calling fetch", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const empty = await submitAiIntakeRequest("   ", fetchMock);
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.code).toBe("invalid_input");

    const tooLong = await submitAiIntakeRequest(
      "x".repeat(AI_INTAKE_MAX_DESCRIPTION_CHARS + 1),
      fetchMock,
    );
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.code).toBe("description_too_long");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles API error responses (including 429) without exposing internal details", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "error",
          code: "rate_limited",
          message: "Too many extraction requests. Please wait a minute and try again.",
          usage: buildSuccessPayload().usage,
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );

    const result = await submitAiIntakeRequest("Support chat", fetchMock);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("rate_limited");
    expect(result.status).toBe(429);
    expect(result.message).toMatch(/too many extraction requests/i);
    expect(result.usage?.model).toBe("gemini-helium");

    const leakedSecretMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "error",
          code: "provider_error",
          message: "Error: REDIS_URL upstash connection refused; process.env.GEMINI_API_KEY invalid",
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      ),
    );
    const sanitized = await submitAiIntakeRequest("Support chat", leakedSecretMock);
    expect(sanitized.ok).toBe(false);
    if (sanitized.ok) return;
    expect(sanitized.message).not.toMatch(/REDIS_URL|GEMINI_API_KEY|upstash/i);
  });

  it("handles malformed JSON, unexpected shapes, and network errors without retrying", async () => {
    const htmlMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("<html>bad gateway</html>", { status: 200 }),
    );
    const htmlResult = await submitAiIntakeRequest("Support chat", htmlMock);
    expect(htmlMock).toHaveBeenCalledTimes(1);
    expect(htmlResult.ok).toBe(false);
    if (!htmlResult.ok) expect(htmlResult.code).toBe("malformed_response");

    const incompleteShapeMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ status: "ok", unexpected: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const shapeResult = await submitAiIntakeRequest("Support chat", incompleteShapeMock);
    expect(incompleteShapeMock).toHaveBeenCalledTimes(1);
    expect(shapeResult.ok).toBe(false);
    if (!shapeResult.ok) expect(shapeResult.code).toBe("malformed_response");

    const overBatchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify(
          buildSuccessPayload({
            workloads: Array.from({ length: 21 }, (_, idx) => ({
              ...buildSuccessPayload().workloads[0],
              id: `workload-${idx + 1}`,
            })),
          }),
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const overBatchResult = await submitAiIntakeRequest("Many workloads", overBatchMock);
    expect(overBatchMock).toHaveBeenCalledTimes(1);
    expect(overBatchResult.ok).toBe(false);
    if (!overBatchResult.ok) expect(overBatchResult.code).toBe("malformed_response");

    const networkMock = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    const networkResult = await submitAiIntakeRequest("Support chat", networkMock);
    expect(networkMock).toHaveBeenCalledTimes(1);
    expect(networkResult.ok).toBe(false);
    if (!networkResult.ok) expect(networkResult.code).toBe("network_error");
  });
});

describe("Review drafts, missing essential fields, and provenance", () => {
  it("preserves null essential fields without fabricating defaults and leaves incomplete rows unselected", () => {
    const drafts = createReviewDraftsFromResponse(buildSuccessPayload());
    expect(drafts).toHaveLength(2);

    const [complete, incomplete] = drafts;
    expect(complete.selected).toBe(true);
    expect(complete.fieldProvenance.taskType.source).toBe("inferred");
    expect(complete.fieldProvenance.monthlyRequestVolume.source).toBe("user_provided");

    expect(incomplete.selected).toBe(false);
    expect(incomplete.values.monthlyRequestVolume).toBeNull();
    expect(incomplete.values.averageOutputTokensPerRequest).toBeNull();
    expect(incomplete.values.batchEligibleSharePercent).toBe(85);
    expect(incomplete.values.canWaitUpTo24hSharePercent).toBe(90);
    expect(incomplete.fieldProvenance.monthlyRequestVolume.source).toBe("missing");

    const validation = validateReviewDraft(incomplete);
    expect(validation.valid).toBe(false);
    if (!validation.valid) {
      expect(validation.issues.map((i) => i.field)).toContain("monthlyRequestVolume");
      expect(validation.issues.map((i) => i.field)).toContain(
        "averageOutputTokensPerRequest",
      );
    }
  });

  it("renders AiWorkloadIntake initial state and AiWorkloadReviewCard provenance clearly", () => {
    const intakeHtml = renderToStaticMarkup(
      createElement(AiWorkloadIntake, {
        existingWorkloadCount: 2,
        onImportWorkloads: () => ({ importedCount: 0, importedIds: [], rejected: [] }),
      }),
    );
    expect(intakeHtml).toContain("Describe workloads in plain English");
    expect(intakeHtml).toContain("0 / 8,000");
    expect(intakeHtml).toContain("Analyze description");
    expect(intakeHtml).toContain("disabled");
    expect(intakeHtml).toContain("Extracted values may be inferred and must be reviewed");

    const [, incompleteDraft] = createReviewDraftsFromResponse(buildSuccessPayload());
    const cardHtml = renderToStaticMarkup(
      createElement(AiWorkloadReviewCard, {
        index: 1,
        draft: incompleteDraft,
        onToggleSelect: () => {},
        onFieldChange: () => {},
      }),
    );
    expect(cardHtml).toContain("Invoice extractor");
    expect(cardHtml).toContain("Incomplete");
    expect(cardHtml).toContain("User provided");
    expect(cardHtml).toContain("Inferred");
    expect(cardHtml).toContain("Missing");
    expect(cardHtml).toContain("Monthly volume was omitted.");
    expect(cardHtml).toContain("Output token count was omitted.");
  });
});

describe("Safe import into existing WorkloadBuilder state", () => {
  it("imports only explicitly selected valid rows, assigns unique IDs, and preserves existing rows", () => {
    const existing = [
      createDefaultWorkload([], {
        id: "WORKLOAD-1",
        name: "Existing manual row",
        batchEligibleSharePercent: 25,
        canWaitUpTo24hSharePercent: 50,
      }),
    ];

    const drafts = createReviewDraftsFromResponse(buildSuccessPayload());
    const [validDraft, incompleteDraft] = drafts;

    // Explicitly select both — incomplete must still be rejected.
    const result = prepareWorkloadsForImport({
      drafts: [
        { ...validDraft, selected: true },
        { ...incompleteDraft, selected: true },
      ],
      existingWorkloads: existing,
    });

    expect(result.imported).toHaveLength(1);
    expect(result.imported[0].id.toLowerCase()).not.toBe("workload-1");
    expect(result.imported[0].name).toBe("Support chat");
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].name).toBe("Invoice extractor");
    expect(result.rejected[0].reasons.join(" ")).toMatch(/Monthly request volume/i);

    // Combined rows persist cleanly in localStorage with existing row untouched.
    const storage = createMemoryStorage();
    const combined = [...existing, ...result.imported];
    expect(saveWorkloadDraft(combined, storage).ok).toBe(true);
    const loaded = loadWorkloadDraft(storage);
    expect(loaded.status).toBe("loaded");
    if (loaded.status === "loaded") {
      expect(loaded.workloads).toHaveLength(2);
      expect(loaded.workloads[0]).toEqual(existing[0]);
      expect(loaded.workloads[1].name).toBe("Support chat");
    }
  });

  it("ignores unselected valid rows and rejects edited invalid percentages or unknown models", () => {
    const [validDraft] = createReviewDraftsFromResponse(buildSuccessPayload());

    const noneSelected = prepareWorkloadsForImport({
      drafts: [{ ...validDraft, selected: false }],
      existingWorkloads: [],
    });
    expect(noneSelected.imported).toHaveLength(0);
    expect(noneSelected.rejected).toHaveLength(0);

    const invalidEdited: AiReviewWorkloadDraft = {
      ...validDraft,
      selected: true,
      values: {
        ...validDraft.values,
        batchEligibleSharePercent: 120,
        modelId: "non-existent-model",
      },
    };
    const invalidResult = prepareWorkloadsForImport({
      drafts: [invalidEdited],
      existingWorkloads: [],
    });
    expect(invalidResult.imported).toHaveLength(0);
    expect(invalidResult.rejected).toHaveLength(1);
    expect(invalidResult.rejected[0].reasons.join(" ")).toMatch(/catalogue|100/i);
  });

  it("enforces the 1,000-row builder maximum and the 20-row AI batch limit", () => {
    const [validDraft] = createReviewDraftsFromResponse(buildSuccessPayload());

    // Existing 999 rows, importing 2 valid selected rows -> 1 fits, 1 rejected.
    const existing999 = Array.from({ length: 999 }, (_, idx) => ({
      id: `existing-${idx + 1}`,
    }));
    const twoSelected: AiReviewWorkloadDraft[] = [
      { ...validDraft, draftId: "ai-a", selected: true },
      { ...validDraft, draftId: "ai-b", selected: true },
    ];
    const capResult = prepareWorkloadsForImport({
      drafts: twoSelected,
      existingWorkloads: existing999,
    });
    expect(capResult.imported).toHaveLength(1);
    expect(capResult.rejected).toHaveLength(1);
    expect(capResult.rejected[0].reasons[0]).toMatch(/1,000 workload rows/i);

    // Existing 1,000 rows -> 0 imported.
    const fullResult = prepareWorkloadsForImport({
      drafts: [twoSelected[0]],
      existingWorkloads: Array.from({ length: 1000 }, (_, idx) => ({
        id: `full-${idx + 1}`,
      })),
    });
    expect(fullResult.imported).toHaveLength(0);
    expect(fullResult.rejected).toHaveLength(1);
    expect(fullResult.rejected[0].reasons[0]).toMatch(/maximum of 1,000 rows/i);

    // 21 selected drafts -> capped at 20 per AI extraction request.
    const twentyOne = Array.from({ length: 21 }, (_, idx) => ({
      ...validDraft,
      draftId: `batch-${idx + 1}`,
      selected: true,
    }));
    const batchResult = prepareWorkloadsForImport({
      drafts: twentyOne,
      existingWorkloads: [],
    });
    expect(batchResult.imported).toHaveLength(20);
    expect(batchResult.batchLimitExceeded).toBe(true);
    expect(batchResult.rejected).toHaveLength(1);
    expect(batchResult.rejected[0].reasons[0]).toMatch(/20 workloads per request/i);
  });

  it("prevents duplicate concurrent submissions via in-flight lock pattern", async () => {
    let resolvePending: ((value: Response) => void) | undefined;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolvePending = resolve;
        }),
    );

    let inFlight = false;
    const runOnce = async () => {
      if (inFlight) return { skipped: true as const };
      inFlight = true;
      try {
        return { skipped: false as const, result: await submitAiIntakeRequest("Test", fetchMock) };
      } finally {
        inFlight = false;
      }
    };

    const firstCall = runOnce();
    const duplicateCall = await runOnce();
    expect(duplicateCall).toEqual({ skipped: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolvePending?.(
      new Response(JSON.stringify(buildSuccessPayload()), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const firstResult = await firstCall;
    expect(firstResult.skipped).toBe(false);
    if (!firstResult.skipped) {
      expect(firstResult.result.ok).toBe(true);
    }
  });
});
