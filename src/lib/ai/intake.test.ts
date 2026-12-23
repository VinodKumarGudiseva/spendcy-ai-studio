import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  INTAKE_LIMITS,
  INTAKE_PREFLIGHT_CONSTANTS,
  VERIFIED_EXTRACTION_MODEL_PRICING,
  buildPreflightBudgetEstimate,
  calculateActualCostMicroUsd,
  estimateMaxRequestCostMicroUsd,
  resolveGeminiIntakeConfig,
  type GeminiIntakeConfig,
} from "@/lib/ai/intake-config";
import {
  RECONCILE_BUDGET_LUA,
  RESERVE_BUDGET_LUA,
  createRedisIntakeGuard,
  resetDevInMemoryGuardStateForTests,
  resolveIntakeGuard,
  type RateLimiterLike,
  type RedisEvalClient,
} from "@/lib/ai/intake-guard";
import {
  estimateExtractionReservationMicroUsd,
  extractWorkloadsWithGemini,
} from "@/lib/ai/gemini-intake";
import { handleIntakePost } from "@/lib/ai/intake-handler";
import { EXTRACTION_RESPONSE_JSON_SCHEMA } from "@/lib/ai/intake-schema";
import { buildIntakeSystemInstruction } from "@/lib/ai/intake-prompt";
import { WorkloadInputSchema } from "@/lib/validation/workloads";

const TEST_CONFIG: GeminiIntakeConfig = {
  apiKey: "test-secret-key-should-never-leak",
  model: "gemini-helium",
  pricing: VERIFIED_EXTRACTION_MODEL_PRICING["gemini-helium"],
};

function createFakeAtomicRedis(initialSpendMicroUsd = 0): RedisEvalClient & {
  getSpend(utcDayKey: string): number;
  getReservationCount(utcDayKey: string): number;
  getOverruns(utcDayKey: string): { count: number; totalOverrunMicroUsd: number };
} {
  const spend = new Map<string, number>();
  const reservations = new Map<string, Map<string, number>>();
  const overruns = new Map<string, { count: number; totalOverrunMicroUsd: number }>();

  if (initialSpendMicroUsd > 0) {
    spend.set("spendcy:intake:budget:2026-12-21:micro_usd", initialSpendMicroUsd);
  }

  return {
    async eval<TData = unknown>(
      script: string,
      keys: string[],
      args: Array<string | number>,
    ): Promise<TData> {
      const [spendKey, resKey, overrunKey] = keys;
      if (script === RESERVE_BUDGET_LUA) {
        const reserved = Number(args[0]);
        const limit = Number(args[1]);
        const reservationId = String(args[2]);
        if (!Number.isFinite(reserved) || !Number.isFinite(limit) || reserved <= 0 || limit <= 0) {
          return [0, 0, 0] as TData;
        }
        const current = spend.get(spendKey) ?? 0;
        if (current + reserved > limit) {
          return [0, current, 0] as TData;
        }
        const updated = current + reserved;
        spend.set(spendKey, updated);
        let dayMap = reservations.get(resKey);
        if (!dayMap) {
          dayMap = new Map();
          reservations.set(resKey, dayMap);
        }
        dayMap.set(reservationId, reserved);
        return [1, updated, reserved] as TData;
      }

      if (script === RECONCILE_BUDGET_LUA) {
        const reservationId = String(args[0]);
        const actual = Number(args[1]);
        const limit = Number(args[3] ?? 0);
        const current = spend.get(spendKey) ?? 0;
        if (!Number.isFinite(actual) || actual < 0) {
          return [0, current, 0, 0, 0] as TData;
        }
        const dayMap = reservations.get(resKey);
        const reserved = dayMap?.get(reservationId);
        if (reserved === undefined) {
          return [0, current, 0, 0, limit > 0 && current > limit ? 1 : 0] as TData;
        }
        dayMap!.delete(reservationId);
        const updated = Math.max(0, current + (actual - reserved));
        spend.set(spendKey, updated);

        let overrun = 0;
        let overrunMicroUsd = 0;
        if (actual > reserved) {
          overrun = 1;
          overrunMicroUsd = actual - reserved;
          if (overrunKey) {
            const existing = overruns.get(overrunKey) ?? {
              count: 0,
              totalOverrunMicroUsd: 0,
            };
            overruns.set(overrunKey, {
              count: existing.count + 1,
              totalOverrunMicroUsd: existing.totalOverrunMicroUsd + overrunMicroUsd,
            });
          }
        }
        const dailyLimitExceeded = limit > 0 && updated > limit ? 1 : 0;
        return [1, updated, overrun, overrunMicroUsd, dailyLimitExceeded] as TData;
      }

      throw new Error("Unexpected Lua script in test fake Redis.");
    },
    getSpend(utcDayKey: string) {
      return spend.get(`spendcy:intake:budget:${utcDayKey}:micro_usd`) ?? 0;
    },
    getReservationCount(utcDayKey: string) {
      return reservations.get(`spendcy:intake:budget:${utcDayKey}:reservations`)?.size ?? 0;
    },
    getOverruns(utcDayKey: string) {
      return (
        overruns.get(`spendcy:intake:budget:${utcDayKey}:overruns`) ?? {
          count: 0,
          totalOverrunMicroUsd: 0,
        }
      );
    },
  };
}

function createAllowAllLimiter(limit = 10): RateLimiterLike {
  return {
    limit: vi.fn(async () => ({
      success: true,
      limit,
      remaining: limit - 1,
      reset: Date.UTC(2026, 11, 21, 1, 1, 0),
    })),
  };
}

function makePostRequest(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request("http://localhost:3000/api/ai/intake", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "203.0.113.10",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function validExtractedPayload(overrides: Record<string, unknown> = {}) {
  return {
    workloads: [
      {
        name: "Customer support chat",
        providerId: "openai",
        modelId: "gpt-6.3-astra",
        monthlyRequestVolume: 100000,
        averageInputTokensPerRequest: 1500,
        averageOutputTokensPerRequest: 300,
        taskType: "chat",
        qualityRequirement: "good_enough",
        repeatedInputPrefixSharePercent: 40,
        batchEligibleSharePercent: 10,
        canWaitUpTo24hSharePercent: 60,
        fieldProvenance: [
          { field: "name", source: "user_provided", note: "User called it customer support chat." },
          { field: "providerId", source: "user_provided", note: "OpenAI stated explicitly." },
          { field: "modelId", source: "user_provided", note: "GPT-6.3 Astra stated explicitly." },
          { field: "monthlyRequestVolume", source: "user_provided", note: "100k/month." },
          { field: "averageInputTokensPerRequest", source: "user_provided", note: "1,500 input tokens." },
          { field: "averageOutputTokensPerRequest", source: "user_provided", note: "300 output tokens." },
          { field: "taskType", source: "inferred", note: "Classified as chat from 'support chat'." },
          { field: "qualityRequirement", source: "inferred", note: "Balanced default." },
          { field: "repeatedInputPrefixSharePercent", source: "user_provided", note: "40% shared system prompt." },
          { field: "batchEligibleSharePercent", source: "user_provided", note: "10% batch compatible." },
          { field: "canWaitUpTo24hSharePercent", source: "user_provided", note: "60% can wait up to 24h." },
        ],
      },
    ],
    warnings: [],
    ...overrides,
  };
}

describe("AI intake configuration & exact micro-USD math", () => {
  it("fails closed when GEMINI_API_KEY, GEMINI_MODEL, or verified pricing is missing", () => {
    expect(resolveGeminiIntakeConfig({}).ok).toBe(false);
    expect(resolveGeminiIntakeConfig({ GEMINI_API_KEY: "abc" }).ok).toBe(false);
    expect(
      resolveGeminiIntakeConfig({
        GEMINI_API_KEY: "abc",
        GEMINI_MODEL: "unknown-unpriced-model",
      }).ok,
    ).toBe(false);

    const valid = resolveGeminiIntakeConfig({
      GEMINI_API_KEY: "abc",
      GEMINI_MODEL: "gemini-helium",
    });
    expect(valid.ok).toBe(true);
  });

  it("computes conservative UTF-8 byte-bound preflight estimate, never claims hardCapGuaranteed, and fails closed on invalid bounds", () => {
    const pricing = VERIFIED_EXTRACTION_MODEL_PRICING["gemini-helium"];
    const sys = buildIntakeSystemInstruction();
    const schemaJson = JSON.stringify(EXTRACTION_RESPONSE_JSON_SCHEMA);
    const userText = "🚀".repeat(100);
    const estimate = buildPreflightBudgetEstimate({
      pricing,
      systemPrompt: sys,
      responseSchemaJson: schemaJson,
      userDescription: userText,
    });

    expect(estimate.hardCapGuaranteed).toBe(false);
    expect(estimate.estimateMethod).toBe("utf8_byte_upper_bound_with_framing_buffer");
    expect(estimate.maxInputTokens).toBe(
      Buffer.byteLength(sys, "utf8") +
        Buffer.byteLength(userText, "utf8") +
        Buffer.byteLength(schemaJson, "utf8") * INTAKE_PREFLIGHT_CONSTANTS.schemaExpansionMultiplier +
        INTAKE_PREFLIGHT_CONSTANTS.framingBufferTokens,
    );
    expect(estimate.reservedMicroUsd).toBeGreaterThan(0);
    expect(estimate.reservedMicroUsd).toBeLessThan(INTAKE_LIMITS.dailyBudgetMicroUsd);

    // Must fail closed on empty prompt, non-positive maxOutputTokens, or estimate > daily budget.
    expect(() =>
      buildPreflightBudgetEstimate({
        pricing,
        systemPrompt: "",
        responseSchemaJson: schemaJson,
        userDescription: userText,
      }),
    ).toThrow();
    expect(() =>
      buildPreflightBudgetEstimate({
        pricing,
        systemPrompt: sys,
        responseSchemaJson: schemaJson,
        userDescription: userText,
        maxOutputTokens: 0,
      }),
    ).toThrow();
    expect(() =>
      buildPreflightBudgetEstimate({
        pricing,
        systemPrompt: sys,
        responseSchemaJson: schemaJson,
        userDescription: userText,
        dailyBudgetMicroUsd: 1,
      }),
    ).toThrow();

    // 1000 input ($1.50/1M = 1500 microUSD) + (500 output + 200 thought) ($7.50/1M = 5250 microUSD) = 6750 microUSD
    const actual = calculateActualCostMicroUsd({
      pricing,
      inputTokens: 1000,
      outputTokens: 500,
      thoughtTokens: 200,
    });
    expect(actual).toBe(6750);
  });
});

describe("POST /api/ai/intake extraction, validation & catalogue rules", () => {
  beforeEach(() => {
    resetDevInMemoryGuardStateForTests();
  });

  it("extracts valid workloads, assigns app-generated IDs, passes WorkloadInputSchema, disables retries, and reconciles budget", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const fixedNow = () => new Date("2026-12-21T08:00:00.000Z");
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: fixedNow,
    });

    const createMock = vi.fn(async () => ({
      output_text: JSON.stringify(validExtractedPayload()),
      usage: {
        total_input_tokens: 1200,
        total_output_tokens: 300,
        total_thought_tokens: 100,
      },
    }));

    const response = await handleIntakePost(
      makePostRequest({
        description:
          "Customer support chat on OpenAI gpt-6.3-astra with 100k requests/month, 1500 input tokens, 300 output tokens, 40% repeated prefix, 10% batch eligible, 60% can wait up to 24h.",
      }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({ interactions: { create: createMock } }),
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Spendcy-Guard-Mode")).toBe("redis");
    const body = await response.json();

    expect(body.status).toBe("ok");
    expect(body.metadata.extractedCount).toBe(1);
    expect(body.metadata.completeCount).toBe(1);
    expect(body.workloads[0].id).toBe("workload-1");
    expect(body.workloads[0].schemaValid).toBe(true);
    expect(body.workloads[0].workload.batchEligibleSharePercent).toBe(10);
    expect(body.workloads[0].workload.canWaitUpTo24hSharePercent).toBe(60);
    expect(body.workloads[0].inferredFields.map((f: { field: string }) => f.field)).toEqual([
      "taskType",
      "qualityRequirement",
    ]);
    expect(body.workloads[0].fieldProvenance.monthlyRequestVolume.source).toBe(
      "user_provided",
    );
    expect(body.workloads[0].fieldProvenance.taskType.source).toBe("inferred");

    const schemaCheck = WorkloadInputSchema.safeParse(body.validatedWorkloadInput);
    expect(schemaCheck.success).toBe(true);

    // Ensure SDK called once with no retries, no automatic continuation, store: false
    expect(createMock).toHaveBeenCalledTimes(1);
    const [callParams, callOptions] = createMock.mock.calls[0] as unknown as [
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(callParams.store).toBe(false);
    expect(callParams.automatic_continuation).toBe(false);
    expect(callParams.generation_config).toMatchObject({
      max_output_tokens: INTAKE_LIMITS.maxOutputTokens,
    });
    expect(callOptions.maxRetries).toBe(0);
    expect(callOptions.retries).toEqual({ strategy: "none" });

    // Budget reconciled to exact actual cost (1200 * 1.5 + 400 * 7.5 = 1800 + 3000 = 4800 microUSD)
    expect(fakeRedis.getSpend("2026-12-21")).toBe(4800);
    expect(fakeRedis.getReservationCount("2026-12-21")).toBe(0);
    expect(body.usage.reconciled).toBe(true);
    expect(body.usage.usageStatus).toBe("complete");
    expect(body.usage.reservationOverrun).toBe(false);
    expect(body.usage.dailyLimitExceeded).toBe(false);
    expect(body.usage.hardCapGuaranteed).toBe(false);
    expect(body.usage.budgetGuarantee).toBe(
      "conservative_byte_bound_not_hard_guaranteed",
    );
    expect(body.usage.estimatedCostUsd).toBe("$0.004800");
  });

  it("handles missing essential fields without fabricating volumes or token counts", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });

    const missingPayload = {
      workloads: [
        {
          name: "Nightly summary job",
          providerId: "anthropic",
          modelId: "claude-sonnet-5-5",
          monthlyRequestVolume: null,
          averageInputTokensPerRequest: null,
          averageOutputTokensPerRequest: null,
          taskType: "summarization",
          qualityRequirement: null,
          repeatedInputPrefixSharePercent: null,
          batchEligibleSharePercent: 80,
          canWaitUpTo24hSharePercent: null,
          fieldProvenance: [
            { field: "batchEligibleSharePercent", source: "user_provided", note: "User said 80% batch eligible." },
          ],
        },
      ],
      warnings: ["Volume and token sizes were not provided."],
    };

    const response = await handleIntakePost(
      makePostRequest({ description: "Nightly summary job on Claude Sonnet 5.5, 80% batch eligible." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify(missingPayload),
              usage: { total_input_tokens: 800, total_output_tokens: 200 },
            }),
          },
        }),
      },
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    const item = body.workloads[0];

    expect(item.schemaValid).toBe(false);
    expect(body.validatedWorkloadInput).toBeNull();
    expect(body.metadata.requiresUserReview).toBe(true);
    expect(item.workload.monthlyRequestVolume).toBeNull();
    expect(item.workload.averageInputTokensPerRequest).toBeNull();
    expect(item.workload.averageOutputTokensPerRequest).toBeNull();
    // batchEligibleSharePercent MUST NOT bleed into canWaitUpTo24hSharePercent!
    expect(item.workload.batchEligibleSharePercent).toBe(80);
    expect(item.workload.canWaitUpTo24hSharePercent).toBe(0);
    expect(item.fieldProvenance.canWaitUpTo24hSharePercent.source).toBe("inferred");
    expect(item.missingFields.map((f: { field: string }) => f.field)).toEqual([
      "monthlyRequestVolume",
      "averageInputTokensPerRequest",
      "averageOutputTokensPerRequest",
    ]);
    expect(
      body.reviewWarnings.some(
        (w: { code: string }) => w.code === "missing_essential_field",
      ),
    ).toBe(true);
  });

  it("rejects unsupported providerId, unsupported modelId, and cross-provider model mismatch with 422", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });

    const cases = [
      { providerId: "fake-provider", modelId: "gpt-6.3-astra" },
      { providerId: "openai", modelId: "gpt-99-invented" },
      { providerId: "openai", modelId: "claude-fable-5-2" },
    ];

    for (const bad of cases) {
      const payload = validExtractedPayload();
      payload.workloads[0].providerId = bad.providerId;
      payload.workloads[0].modelId = bad.modelId;

      const response = await handleIntakePost(
        makePostRequest({ description: "Test workload." }),
        {
          guard,
          config: TEST_CONFIG,
          clientFactory: () => ({
            interactions: {
              create: async () => ({
                output_text: JSON.stringify(payload),
                usage: { total_input_tokens: 500, total_output_tokens: 150 },
              }),
            },
          }),
        },
      );
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body.code).toBe("unsupported_provider_or_model");
    }
  });

  it("rejects malformed JSON and empty output from Gemini with 502 and still reconciles billed usage", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });

    const response = await handleIntakePost(
      makePostRequest({ description: "My workload." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: "{not-valid-json",
              usage: {
                total_input_tokens: 600,
                total_output_tokens: 100,
                total_thought_tokens: 0,
              },
            }),
          },
        }),
      },
    );

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.code).toBe("malformed_model_output");
    expect(body.usage.reconciled).toBe(true);
    expect(body.usage.usageStatus).toBe("complete");
    expect(body.usage.hardCapGuaranteed).toBe(false);
    expect(fakeRedis.getSpend("2026-12-21")).toBe(
      calculateActualCostMicroUsd({
        pricing: TEST_CONFIG.pricing,
        inputTokens: 600,
        outputTokens: 100,
        thoughtTokens: 0,
      }),
    );
  });

  it("rejects extra fields (e.g., model inventing prices/IDs) and more than 20 workload lines with 422", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });

    const extraFieldPayload = validExtractedPayload();
    (extraFieldPayload.workloads[0] as Record<string, unknown>).estimatedMonthlyCostUsd = 999;

    const r1 = await handleIntakePost(makePostRequest({ description: "x" }), {
      guard,
      config: TEST_CONFIG,
      clientFactory: () => ({
        interactions: {
          create: async () => ({
            output_text: JSON.stringify(extraFieldPayload),
            usage: { total_input_tokens: 500, total_output_tokens: 100 },
          }),
        },
      }),
    });
    expect(r1.status).toBe(422);

    const tooManyPayload = {
      workloads: Array.from({ length: 21 }, (_, i) => ({
        ...validExtractedPayload().workloads[0],
        name: `Workload ${i + 1}`,
      })),
      warnings: [],
    };
    const r2 = await handleIntakePost(makePostRequest({ description: "x" }), {
      guard,
      config: TEST_CONFIG,
      clientFactory: () => ({
        interactions: {
          create: async () => ({
            output_text: JSON.stringify(tooManyPayload),
            usage: { total_input_tokens: 500, total_output_tokens: 100 },
          }),
        },
      }),
    });
    expect(r2.status).toBe(422);
  });

  it("rejects invalid content-type, malformed request JSON, empty input, and descriptions > 8,000 chars", async () => {
    const guard = createRedisIntakeGuard({
      redis: createFakeAtomicRedis(),
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
    });

    const wrongType = await handleIntakePost(
      new Request("http://localhost:3000/api/ai/intake", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "hello",
      }),
      { guard, config: TEST_CONFIG },
    );
    expect(wrongType.status).toBe(415);

    const malformed = await handleIntakePost(makePostRequest("{bad-json"), {
      guard,
      config: TEST_CONFIG,
    });
    expect(malformed.status).toBe(400);

    const empty = await handleIntakePost(makePostRequest({ description: "   " }), {
      guard,
      config: TEST_CONFIG,
    });
    expect(empty.status).toBe(400);

    const tooLong = await handleIntakePost(
      makePostRequest({ description: "a".repeat(8001) }),
      { guard, config: TEST_CONFIG },
    );
    expect(tooLong.status).toBe(413);

    const tooLargeBody = await handleIntakePost(
      makePostRequest({ description: "ok", pad: "x".repeat(70_000) }),
      { guard, config: TEST_CONFIG },
    );
    expect(tooLargeBody.status).toBe(413);
  });

  it("returns 503 when Gemini env vars are missing and does not call the SDK", async () => {
    const guard = createRedisIntakeGuard({
      redis: createFakeAtomicRedis(),
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
    });

    const createMock = vi.fn();
    const response = await handleIntakePost(
      makePostRequest({ description: "We use GPT-6.3 Astra." }),
      {
        guard,
        env: {},
        clientFactory: () => ({ interactions: { create: createMock } }),
      },
    );

    expect(response.status).toBe(503);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("never leaks API keys, raw provider error messages, or stack traces", async () => {
    const result = await extractWorkloadsWithGemini({
      description: "Test",
      config: TEST_CONFIG,
      reservedMicroUsd: 50_000,
      clientFactory: () => ({
        interactions: {
          create: async () => {
            const err = new Error(
              `Upstream crash using ${TEST_CONFIG.apiKey} internal-host:9999`,
            ) as Error & { status: number };
            err.status = 500;
            throw err;
          },
        },
      }),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.status).toBe(502);
    expect(result.message).not.toContain(TEST_CONFIG.apiKey);
    expect(result.message).not.toContain("internal-host");
    expect(result.usage.releaseReservationIfNoUsage).toBe(false);
  });
});

describe("Rate limiting, $5/UTC day budget enforcement & production fail-closed guard", () => {
  beforeEach(() => {
    resetDevInMemoryGuardStateForTests();
  });

  it("enforces per-IP rate limits with 429 and Retry-After", async () => {
    const limited: RateLimiterLike = {
      limit: vi.fn(async () => ({
        success: false,
        limit: 10,
        remaining: 0,
        reset: Date.now() + 30_000,
      })),
    };
    const guard = createRedisIntakeGuard({
      redis: createFakeAtomicRedis(),
      minuteLimiter: limited,
      dayLimiter: createAllowAllLimiter(60),
    });

    const createMock = vi.fn();
    const response = await handleIntakePost(
      makePostRequest({ description: "Valid workload text." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({ interactions: { create: createMock } }),
      },
    );

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("blocks requests when reservation would exceed $5.00 UTC daily budget", async () => {
    const fakeRedis = createFakeAtomicRedis(INTAKE_LIMITS.dailyBudgetMicroUsd - 1_000);
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    const createMock = vi.fn();
    const response = await handleIntakePost(
      makePostRequest({ description: "Valid workload description." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({ interactions: { create: createMock } }),
      },
    );

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.code).toBe("daily_budget_exceeded");
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("prevents concurrent requests from overspending the $5.00 daily limit", async () => {
    const reservedPerCall = estimateExtractionReservationMicroUsd(
      TEST_CONFIG,
      "Concurrent workload test.",
    );

    // Leave room for at most 2 concurrent reservations.
    const startingSpend =
      INTAKE_LIMITS.dailyBudgetMicroUsd - reservedPerCall * 2;
    const fakeRedis = createFakeAtomicRedis(startingSpend);
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(50),
      dayLimiter: createAllowAllLimiter(500),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    const createMock = vi.fn(async () => ({
      output_text: JSON.stringify(validExtractedPayload()),
      usage: {
        total_input_tokens: 1000,
        total_output_tokens: 200,
        total_thought_tokens: 50,
      },
    }));

    // Fire 5 simultaneous requests
    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        handleIntakePost(
          makePostRequest(
            { description: "Concurrent workload test." },
            { "x-forwarded-for": `198.51.100.${i + 1}` },
          ),
          {
            guard,
            config: TEST_CONFIG,
            clientFactory: () => ({ interactions: { create: createMock } }),
          },
        ),
      ),
    );

    const successes = responses.filter((r) => r.status === 200).length;
    const rejected = responses.filter((r) => r.status === 429).length;

    expect(successes).toBe(2);
    expect(rejected).toBe(3);
    expect(createMock).toHaveBeenCalledTimes(2);
    expect(fakeRedis.getSpend("2026-12-21")).toBeLessThanOrEqual(
      INTAKE_LIMITS.dailyBudgetMicroUsd,
    );
  });

  it("holds reservation on uncertain timeout without retrying, and releases on definite 403 pre-billing rejection", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    // Timeout: reservation MUST stay held, only 1 call made
    const timeoutMock = vi.fn(async () => {
      const err = new Error("Request timed out");
      err.name = "AbortError";
      throw err;
    });
    const rTimeout = await handleIntakePost(
      makePostRequest({ description: "Timeout test." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({ interactions: { create: timeoutMock } }),
      },
    );
    expect(rTimeout.status).toBe(504);
    expect(timeoutMock).toHaveBeenCalledTimes(1);
    const heldAfterTimeout = fakeRedis.getSpend("2026-12-21");
    expect(heldAfterTimeout).toBeGreaterThan(0);
    expect(fakeRedis.getReservationCount("2026-12-21")).toBe(1);

    // Definite pre-billing 403: reservation released back to previous total
    const authErrMock = vi.fn(async () => {
      const err = new Error("PERMISSION_DENIED") as Error & { status: number };
      err.status = 403;
      throw err;
    });
    const rAuth = await handleIntakePost(
      makePostRequest({ description: "Auth error test." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({ interactions: { create: authErrMock } }),
      },
    );
    expect(rAuth.status).toBe(503);
    expect(authErrMock).toHaveBeenCalledTimes(1);
    expect(fakeRedis.getSpend("2026-12-21")).toBe(heldAfterTimeout);
  });

  it("fails closed in production when Upstash Redis credentials are missing", async () => {
    const resolved = resolveIntakeGuard({ NODE_ENV: "production" });
    expect(resolved.ok).toBe(false);

    const response = await handleIntakePost(
      makePostRequest({ description: "Prod check." }),
      {
        env: {
          NODE_ENV: "production",
          GEMINI_API_KEY: "abc",
          GEMINI_MODEL: "gemini-helium",
        },
      },
    );
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe("guard_not_configured");
  });

  it("uses clearly labeled isolated dev-in-memory fallback only outside production when Redis env vars are absent", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const resolved = resolveIntakeGuard({ NODE_ENV: "development" });
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) return;
      expect(resolved.guard.mode).toBe("dev-in-memory");

      const response = await handleIntakePost(
        makePostRequest({ description: "Dev fallback test." }),
        {
          env: { NODE_ENV: "development" },
          config: TEST_CONFIG,
          clientFactory: () => ({
            interactions: {
              create: async () => ({
                output_text: JSON.stringify(validExtractedPayload()),
                usage: {
                  total_input_tokens: 400,
                  total_output_tokens: 150,
                  total_thought_tokens: 0,
                },
              }),
            },
          }),
        },
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("X-Spendcy-Guard-Mode")).toBe("dev-in-memory");
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("Hardened usage accounting, overrun tracking & streaming body limits", () => {
  beforeEach(() => {
    resetDevInMemoryGuardStateForTests();
  });

  it("retains the reservation when total_thought_tokens or other billable counters are missing", async () => {
    const cases: Array<{ label: string; usage: Record<string, number> | undefined; expectedStatus: string }> = [
      {
        label: "missing total_thought_tokens",
        usage: { total_input_tokens: 500, total_output_tokens: 100 },
        expectedStatus: "incomplete",
      },
      {
        label: "missing total_output_tokens",
        usage: { total_input_tokens: 500, total_thought_tokens: 50 },
        expectedStatus: "incomplete",
      },
      {
        label: "missing total_input_tokens",
        usage: { total_output_tokens: 100, total_thought_tokens: 50 },
        expectedStatus: "incomplete",
      },
      {
        label: "missing usage object",
        usage: undefined,
        expectedStatus: "missing",
      },
    ];

    for (const c of cases) {
      const fakeRedis = createFakeAtomicRedis();
      const guard = createRedisIntakeGuard({
        redis: fakeRedis,
        minuteLimiter: createAllowAllLimiter(),
        dayLimiter: createAllowAllLimiter(60),
        now: () => new Date("2026-12-21T12:00:00.000Z"),
      });

      const reserved = estimateExtractionReservationMicroUsd(
        TEST_CONFIG,
        "Incomplete usage test.",
      );
      const response = await handleIntakePost(
        makePostRequest({ description: "Incomplete usage test." }),
        {
          guard,
          config: TEST_CONFIG,
          clientFactory: () => ({
            interactions: {
              create: async () => ({
                output_text: JSON.stringify(validExtractedPayload()),
                usage: c.usage,
              }),
            },
          }),
        },
      );

      expect(response.status, c.label).toBe(200);
      const body = await response.json();
      expect(body.usage.reconciled, c.label).toBe(false);
      expect(body.usage.usageStatus, c.label).toBe(c.expectedStatus);
      expect(body.usage.hardCapGuaranteed, c.label).toBe(false);
      expect(fakeRedis.getSpend("2026-12-21"), c.label).toBe(reserved);
      expect(fakeRedis.getReservationCount("2026-12-21"), c.label).toBe(1);
    }
  });

  it("rejects inconsistent usage metadata without double-counting and bills unaccounted total_tokens residuals conservatively", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    const reserved = estimateExtractionReservationMicroUsd(
      TEST_CONFIG,
      "Inconsistent usage test.",
    );

    // total_tokens smaller than input + output + thought -> possible overlap/double-count -> retain reservation
    const rOverlap = await handleIntakePost(
      makePostRequest({ description: "Inconsistent usage test." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify(validExtractedPayload()),
              usage: {
                total_input_tokens: 500,
                total_output_tokens: 200,
                total_thought_tokens: 150,
                total_tokens: 700,
              },
            }),
          },
        }),
      },
    );
    expect(rOverlap.status).toBe(200);
    const overlapBody = await rOverlap.json();
    expect(overlapBody.usage.usageStatus).toBe("inconsistent");
    expect(overlapBody.usage.reconciled).toBe(false);
    expect(fakeRedis.getSpend("2026-12-21")).toBe(reserved);

    // Unexpected tool_use_tokens with no total_tokens check -> retain reservation
    const rTool = await handleIntakePost(
      makePostRequest({ description: "Inconsistent usage test." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify(validExtractedPayload()),
              usage: {
                total_input_tokens: 500,
                total_output_tokens: 200,
                total_thought_tokens: 0,
                total_tool_use_tokens: 40,
              },
            }),
          },
        }),
      },
    );
    const toolBody = await rTool.json();
    expect(toolBody.usage.usageStatus).toBe("inconsistent");
    expect(toolBody.usage.reconciled).toBe(false);

    // Negative counter -> retain reservation
    const rNegative = await handleIntakePost(
      makePostRequest({ description: "Inconsistent usage test." }),
      {
        guard,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify(validExtractedPayload()),
              usage: {
                total_input_tokens: 500,
                total_output_tokens: -10,
                total_thought_tokens: 0,
              },
            }),
          },
        }),
      },
    );
    const negBody = await rNegative.json();
    expect(negBody.usage.usageStatus).toBe("inconsistent");
    expect(negBody.usage.reconciled).toBe(false);

    // total_tokens > sum and cached subset present: never double-count cached tokens, bill residual at output rate
    const fakeRedisClean = createFakeAtomicRedis();
    const guardClean = createRedisIntakeGuard({
      redis: fakeRedisClean,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });
    const rResidual = await handleIntakePost(
      makePostRequest({ description: "Residual usage test." }),
      {
        guard: guardClean,
        config: TEST_CONFIG,
        clientFactory: () => ({
          interactions: {
            create: async () => ({
              output_text: JSON.stringify(validExtractedPayload()),
              usage: {
                total_input_tokens: 1000,
                total_cached_tokens: 400, // subset of total_input_tokens — must NOT be added twice
                total_output_tokens: 200,
                total_thought_tokens: 100,
                total_tokens: 1350, // 50 unaccounted internal tokens
              },
            }),
          },
        }),
      },
    );
    const resBody = await rResidual.json();
    expect(resBody.usage.usageStatus).toBe("complete");
    expect(resBody.usage.unaccountedTokens).toBe(50);
    expect(resBody.usage.reconciled).toBe(true);
    // 1000 * 1.5 + (200 + 100 + 50) * 7.5 = 1500 + 2625 = 4125 microUSD
    expect(fakeRedisClean.getSpend("2026-12-21")).toBe(4125);
  });

  it("detects and explicitly flags reservation overruns and daily-cap breaches without clamping actual spend", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const reserved = estimateExtractionReservationMicroUsd(
        TEST_CONFIG,
        "Overrun test.",
      );
      // Place spend right near the $5 cap so an overrun crosses $5.00 USD.
      const fakeRedis = createFakeAtomicRedis(
        INTAKE_LIMITS.dailyBudgetMicroUsd - reserved,
      );
      const guard = createRedisIntakeGuard({
        redis: fakeRedis,
        minuteLimiter: createAllowAllLimiter(),
        dayLimiter: createAllowAllLimiter(60),
        now: () => new Date("2026-12-21T12:00:00.000Z"),
      });

      // Simulated upstream usage far higher than reserved (e.g. unexpected framing/output burst).
      const hugeOutputTokens = 20_000;
      const expectedActual = calculateActualCostMicroUsd({
        pricing: TEST_CONFIG.pricing,
        inputTokens: 1000,
        outputTokens: hugeOutputTokens,
        thoughtTokens: 0,
      });
      expect(expectedActual).toBeGreaterThan(reserved);

      const response = await handleIntakePost(
        makePostRequest({ description: "Overrun test." }),
        {
          guard,
          config: TEST_CONFIG,
          clientFactory: () => ({
            interactions: {
              create: async () => ({
                output_text: JSON.stringify(validExtractedPayload()),
                usage: {
                  total_input_tokens: 1000,
                  total_output_tokens: hugeOutputTokens,
                  total_thought_tokens: 0,
                },
              }),
            },
          }),
        },
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.usage.reconciled).toBe(true);
      expect(body.usage.reservationOverrun).toBe(true);
      expect(body.usage.dailyLimitExceeded).toBe(true);
      expect(body.usage.hardCapGuaranteed).toBe(false);

      // Spend MUST reflect real spend (> $5.00) and record the overrun delta.
      const expectedSpend =
        INTAKE_LIMITS.dailyBudgetMicroUsd - reserved + expectedActual;
      expect(fakeRedis.getSpend("2026-12-21")).toBe(expectedSpend);
      expect(fakeRedis.getOverruns("2026-12-21")).toEqual({
        count: 1,
        totalOverrunMicroUsd: expectedActual - reserved,
      });

      // Structured warning must NOT leak secrets or user prompt text.
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const serializedWarn = JSON.stringify(warnSpy.mock.calls[0]);
      expect(serializedWarn).not.toContain(TEST_CONFIG.apiKey);
      expect(serializedWarn).not.toContain("Overrun test.");

      // Subsequent request is blocked immediately because real spend exceeds $5.00.
      const next = await handleIntakePost(
        makePostRequest({ description: "Follow-up request." }),
        {
          guard,
          config: TEST_CONFIG,
          clientFactory: () => ({ interactions: { create: vi.fn() } }),
        },
      );
      expect(next.status).toBe(429);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("enforces the 64 KB cap while streaming, cancels oversized bodies early, and ignores misleading Content-Length headers", async () => {
    const encoder = new TextEncoder();
    const chunkSize = 16 * 1024;
    let chunksPulled = 0;
    let streamCancelled = false;

    const createOversizedStream = () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksPulled += 1;
          controller.enqueue(encoder.encode("a".repeat(chunkSize)));
          if (chunksPulled >= 20) {
            controller.close();
          }
        },
        cancel() {
          streamCancelled = true;
        },
      });

    // Case 1: Missing Content-Length header
    chunksPulled = 0;
    streamCancelled = false;
    const reqNoLength = new Request("http://localhost:3000/api/ai/intake", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: createOversizedStream(),
      // @ts-expect-error Node fetch requires duplex: "half" for ReadableStream request bodies.
      duplex: "half",
    });
    const r1 = await handleIntakePost(reqNoLength);
    expect(r1.status).toBe(413);
    const body1 = await r1.json();
    expect(body1.code).toBe("request_too_large");
    // Stopped immediately on the 5th 16KB chunk (80KB > 64KB) rather than draining all 20 chunks (320KB).
    expect(chunksPulled).toBeLessThanOrEqual(6);
    expect(streamCancelled).toBe(true);

    // Case 2: Misleading small Content-Length header
    chunksPulled = 0;
    streamCancelled = false;
    const reqSpoofedLength = new Request("http://localhost:3000/api/ai/intake", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "25",
      },
      body: createOversizedStream(),
      // @ts-expect-error Node fetch requires duplex: "half" for ReadableStream request bodies.
      duplex: "half",
    });
    const r2 = await handleIntakePost(reqSpoofedLength);
    expect(r2.status).toBe(413);
    expect(chunksPulled).toBeLessThanOrEqual(6);
    expect(streamCancelled).toBe(true);

    // Case 3: Malformed Content-Length header with valid small JSON body still works
    const reqMalformedLength = new Request("http://localhost:3000/api/ai/intake", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": "not-a-number",
      },
      body: JSON.stringify({ description: "" }),
    });
    const r3 = await handleIntakePost(reqMalformedLength);
    expect(r3.status).toBe(400);

    // Case 4: Invalid UTF-8 bytes in request stream return 400 malformed_body
    const invalidUtf8Stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0xff, 0xfe, 0xfd]));
        controller.close();
      },
    });
    const reqInvalidUtf8 = new Request("http://localhost:3000/api/ai/intake", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: invalidUtf8Stream,
      // @ts-expect-error Node fetch requires duplex: "half" for ReadableStream request bodies.
      duplex: "half",
    });
    const r4 = await handleIntakePost(reqInvalidUtf8);
    expect(r4.status).toBe(400);
    const body4 = await r4.json();
    expect(body4.code).toBe("malformed_body");
  });

  it("fails closed with 503 budget_estimate_unavailable when a safe preflight reservation cannot be built", async () => {
    const fakeRedis = createFakeAtomicRedis();
    const guard = createRedisIntakeGuard({
      redis: fakeRedis,
      minuteLimiter: createAllowAllLimiter(),
      dayLimiter: createAllowAllLimiter(60),
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });
    const createMock = vi.fn();

    const response = await handleIntakePost(
      makePostRequest({ description: "Valid workload text." }),
      {
        guard,
        config: {
          ...TEST_CONFIG,
          pricing: {
            ...TEST_CONFIG.pricing,
            inputMicroUsdPerMillion: BigInt(0), // invalid pricing forces preflight failure
          },
        },
        clientFactory: () => ({ interactions: { create: createMock } }),
      },
    );

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe("budget_estimate_unavailable");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("keeps preflight estimate strictly above the deprecated utf8Bytes/2 heuristic for worst-case text", () => {
    const pricing = VERIFIED_EXTRACTION_MODEL_PRICING["gemini-helium"];
    const sys = buildIntakeSystemInstruction();
    const schemaJson = JSON.stringify(EXTRACTION_RESPONSE_JSON_SCHEMA);
    const worstCaseInput = "€€€".repeat(2000);
    const totalBytes =
      Buffer.byteLength(sys, "utf8") +
      Buffer.byteLength(schemaJson, "utf8") +
      Buffer.byteLength(worstCaseInput, "utf8");
    const oldHeuristicInputTokens = Math.ceil(totalBytes / 2) + 1_024;
    const estimate = buildPreflightBudgetEstimate({
      pricing,
      systemPrompt: sys,
      responseSchemaJson: schemaJson,
      userDescription: worstCaseInput,
    });
    expect(estimate.maxInputTokens).toBeGreaterThan(oldHeuristicInputTokens);
    expect(estimate.hardCapGuaranteed).toBe(false);
    expect(estimateMaxRequestCostMicroUsd({
      pricing,
      systemPrompt: sys,
      responseSchemaJson: schemaJson,
      userDescription: worstCaseInput,
    })).toBe(estimate.reservedMicroUsd);
  });
});
