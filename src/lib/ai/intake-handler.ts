import "server-only";
import { NextResponse } from "next/server";
import {
  INTAKE_LIMITS,
  formatMicroUsdAsUsd,
  resolveGeminiIntakeConfig,
  type GeminiIntakeConfig,
} from "@/lib/ai/intake-config";
import {
  extractClientIp,
  resolveIntakeGuard,
  type IntakeGuard,
} from "@/lib/ai/intake-guard";
import {
  estimateExtractionPreflight,
  extractWorkloadsWithGemini,
  type GeminiClientLike,
} from "@/lib/ai/gemini-intake";
import { IntakeRequestSchema } from "@/lib/ai/intake-schema";

export interface IntakeHandlerDependencies {
  env?: Record<string, string | undefined>;
  guard?: IntakeGuard;
  config?: GeminiIntakeConfig;
  clientFactory?: (config: GeminiIntakeConfig) => GeminiClientLike;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

async function readBoundedBodyText(
  request: Request,
  maxBytes: number,
): Promise<
  | { ok: true; text: string }
  | { ok: false; status: number; code: "request_too_large" | "malformed_body"; message: string }
> {
  // Fast-reject only valid decimal Content-Length values exceeding maxBytes.
  // Never trust small or malformed Content-Length headers — always enforce the stream cap below.
  const declaredLength = request.headers.get("content-length")?.trim() ?? null;
  if (declaredLength !== null && /^\d+$/.test(declaredLength)) {
    const parsedLength = Number(declaredLength);
    if (Number.isSafeInteger(parsedLength) && parsedLength > maxBytes) {
      if (request.body) {
        await request.body.cancel("Request body exceeded maximum allowed size.").catch(() => {});
      }
      return {
        ok: false,
        status: 413,
        code: "request_too_large",
        message: "Request body exceeds the maximum allowed size.",
      };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel("Request body exceeded maximum allowed size.").catch(() => {});
        return {
          ok: false,
          status: 413,
          code: "request_too_large",
          message: "Request body exceeds the maximum allowed size.",
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "malformed_body",
      message: "Request body could not be read.",
    };
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return { ok: true, text: decoder.decode(combined) };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "malformed_body",
      message: "Request body must be valid UTF-8.",
    };
  }
}

export async function handleIntakePost(
  request: Request,
  deps: IntakeHandlerDependencies = {},
): Promise<Response> {
  const env = deps.env ?? process.env;

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse(
      {
        status: "error",
        code: "invalid_content_type",
        message: "Content-Type must be application/json.",
      },
      415,
    );
  }

  const rawBodyResult = await readBoundedBodyText(
    request,
    INTAKE_LIMITS.maxRequestBodyBytes,
  );
  if (!rawBodyResult.ok) {
    return jsonResponse(
      {
        status: "error",
        code: rawBodyResult.code,
        message: rawBodyResult.message,
      },
      rawBodyResult.status,
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBodyResult.text);
  } catch {
    return jsonResponse(
      {
        status: "error",
        code: "malformed_json",
        message: "Request body must be valid JSON.",
      },
      400,
    );
  }

  // Return 413 specifically when description exceeds the 8,000-character intake cap.
  if (
    typeof parsedBody === "object" &&
    parsedBody !== null &&
    !Array.isArray(parsedBody) &&
    "description" in parsedBody &&
    typeof (parsedBody as { description?: unknown }).description === "string" &&
    (parsedBody as { description: string }).description.length >
      INTAKE_LIMITS.maxDescriptionChars
  ) {
    return jsonResponse(
      {
        status: "error",
        code: "description_too_long",
        message: `Description cannot exceed ${INTAKE_LIMITS.maxDescriptionChars.toLocaleString("en-US")} characters.`,
      },
      413,
    );
  }

  const inputValidation = IntakeRequestSchema.safeParse(parsedBody);
  if (!inputValidation.success) {
    const firstIssue = inputValidation.error.issues[0];
    return jsonResponse(
      {
        status: "error",
        code: "invalid_input",
        message: firstIssue?.message ?? "Invalid request input.",
      },
      400,
    );
  }

  const { description } = inputValidation.data;

  // Resolve shared rate limit & daily budget guard (fail closed in production without Redis).
  let guard: IntakeGuard;
  if (deps.guard) {
    guard = deps.guard;
  } else {
    const guardResult = resolveIntakeGuard(env);
    if (!guardResult.ok) {
      return jsonResponse(
        {
          status: "error",
          code: "guard_not_configured",
          message: guardResult.message,
        },
        503,
      );
    }
    guard = guardResult.guard;
  }

  const guardHeaders: Record<string, string> = {
    "X-Spendcy-Guard-Mode": guard.mode,
  };

  // Check per-IP rate limits before reserving daily budget.
  const clientIp = extractClientIp(request.headers);
  const rateLimitResult = await guard.checkRateLimit(clientIp);
  if (!rateLimitResult.ok) {
    if (rateLimitResult.reason === "rate_limited") {
      return jsonResponse(
        {
          status: "error",
          code: "rate_limited",
          message:
            rateLimitResult.decision.window === "minute"
              ? "Too many extraction requests. Please wait a minute and try again."
              : "Daily per-IP extraction request limit reached. Please try again tomorrow.",
        },
        429,
        {
          ...guardHeaders,
          "Retry-After": String(rateLimitResult.retryAfterSeconds),
        },
      );
    }

    return jsonResponse(
      {
        status: "error",
        code: "guard_unavailable",
        message: rateLimitResult.message,
      },
      503,
      guardHeaders,
    );
  }

  // Validate Gemini configuration & verified pricing before reserving budget.
  let config: GeminiIntakeConfig;
  if (deps.config) {
    config = deps.config;
  } else {
    const configResult = resolveGeminiIntakeConfig(env);
    if (!configResult.ok) {
      return jsonResponse(
        {
          status: "error",
          code: "extraction_not_configured",
          message: configResult.message,
        },
        503,
        guardHeaders,
      );
    }
    config = configResult.config;
  }

  // Compute conservative preflight estimate and atomically reserve against the UTC daily budget.
  let reservedMicroUsd: number;
  try {
    const preflight = estimateExtractionPreflight(config, description);
    if (
      !Number.isSafeInteger(preflight.reservedMicroUsd) ||
      preflight.reservedMicroUsd <= 0
    ) {
      throw new Error("Invalid preflight reservation amount.");
    }
    reservedMicroUsd = preflight.reservedMicroUsd;
  } catch {
    return jsonResponse(
      {
        status: "error",
        code: "budget_estimate_unavailable",
        message:
          "Could not establish a conservative budget reservation for this request. Request rejected for safety.",
      },
      503,
      guardHeaders,
    );
  }

  const reservationResult = await guard.reserveDailyBudget(reservedMicroUsd);
  if (!reservationResult.ok) {
    if (reservationResult.reason === "budget_exhausted") {
      return jsonResponse(
        {
          status: "error",
          code: "daily_budget_exceeded",
          message:
            "Daily AI extraction budget limit ($5.00 USD/day target) has been reached. Please use manual workload entry or try again after 00:00 UTC.",
        },
        429,
        {
          ...guardHeaders,
          "Retry-After": String(reservationResult.retryAfterSeconds),
        },
      );
    }

    return jsonResponse(
      {
        status: "error",
        code: "guard_unavailable",
        message: reservationResult.message,
      },
      503,
      guardHeaders,
    );
  }

  const { reservation } = reservationResult;

  // Execute exactly one Gemini extraction call (no automatic retries or continuations).
  const extractionResult = await extractWorkloadsWithGemini({
    description,
    config,
    reservedMicroUsd: reservation.reservedMicroUsd,
    clientFactory: deps.clientFactory,
  });

  // Reconcile budget based on billing certainty and explicitly detect reservation overruns.
  let reconciled = false;
  let reservationOverrun = false;
  let dailyLimitExceeded = false;

  if (extractionResult.usage.actualMicroUsd !== null) {
    const rec = await guard.reconcileDailyBudget(
      reservation,
      extractionResult.usage.actualMicroUsd,
    );
    if (rec.ok) {
      reconciled = true;
      reservationOverrun = rec.overrun;
      dailyLimitExceeded = rec.dailyLimitExceeded;
      if (rec.overrun || rec.dailyLimitExceeded) {
        console.warn("[spendcy/ai-intake] budget_overrun_detected", {
          utcDayKey: reservation.utcDayKey,
          model: config.model,
          reservedMicroUsd: reservation.reservedMicroUsd,
          actualMicroUsd: extractionResult.usage.actualMicroUsd,
          overrunMicroUsd: rec.overrunMicroUsd,
          dailyLimitExceeded: rec.dailyLimitExceeded,
          updatedSpendMicroUsd: rec.updatedSpendMicroUsd,
          mode: guard.mode,
        });
      }
    }
  } else if (extractionResult.usage.releaseReservationIfNoUsage) {
    const rec = await guard.reconcileDailyBudget(reservation, 0);
    reconciled = rec.ok;
  } else {
    // Uncertain timeout/5xx/network failure or incomplete/inconsistent usage metadata:
    // intentionally keep the conservative reservation held.
    reconciled = false;
  }

  const budgetAuditFields = {
    reservedCostUsd: formatMicroUsdAsUsd(reservation.reservedMicroUsd),
    reconciled,
    reservationOverrun,
    dailyLimitExceeded,
    usageStatus: extractionResult.usage.usageStatus,
    hardCapGuaranteed: false as const,
    budgetGuarantee: "conservative_byte_bound_not_hard_guaranteed" as const,
  };

  if (!extractionResult.ok) {
    const errorPayload: Record<string, unknown> = {
      status: "error",
      code: extractionResult.code,
      message: extractionResult.message,
      usage: {
        model: config.model,
        inputTokens: extractionResult.usage.inputTokens,
        outputTokens: extractionResult.usage.outputTokens,
        thoughtTokens: extractionResult.usage.thoughtTokens,
        totalTokens: extractionResult.usage.totalTokens,
        unaccountedTokens: extractionResult.usage.unaccountedTokens,
        estimatedCostUsd: formatMicroUsdAsUsd(
          extractionResult.usage.actualMicroUsd ??
            (extractionResult.usage.releaseReservationIfNoUsage
              ? 0
              : reservation.reservedMicroUsd),
        ),
        ...budgetAuditFields,
      },
    };
    if (extractionResult.details && extractionResult.details.length > 0) {
      errorPayload.details = extractionResult.details;
    }
    return jsonResponse(errorPayload, extractionResult.status, guardHeaders);
  }

  return jsonResponse(
    {
      ...extractionResult.data,
      usage: {
        ...extractionResult.data.usage,
        ...budgetAuditFields,
      },
    },
    200,
    guardHeaders,
  );
}
