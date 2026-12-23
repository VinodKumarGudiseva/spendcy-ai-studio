import "server-only";
import { NextResponse } from "next/server";
import { optimizeWorkloads } from "@/lib/cost-engine";
import {
  createPublishedReport,
  type ReportsDatabaseClient,
} from "@/lib/reports/repository";
import {
  OPTIMIZATION_MAX_BODY_BYTES,
  OptimizationRequestSchema,
  buildPublicReportUrl,
  deriveReportTitle,
  serializeOptimizationResult,
} from "@/lib/reports/schema";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

function jsonError(
  status: number,
  error: string,
  details?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    { status: "error", error, ...(details ? details : {}) },
    { status, headers: SECURITY_HEADERS },
  );
}

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) {
    return false;
  }
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return mediaType === "application/json";
}

function resolvePublicOrigin(request: Request, env: Record<string, string | undefined>): string {
  const configured = env.APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed APP_URL and fall back to request origin.
    }
  }
  try {
    const reqUrl = new URL(request.url);
    if (reqUrl.protocol === "https:" || reqUrl.protocol === "http:") {
      return reqUrl.origin;
    }
  } catch {
    // Ignore unparseable request URL.
  }
  return "";
}

type ReadBodyResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly status: 400 | 413; readonly message: string };

async function readBoundedUtf8Body(
  request: Request,
  maxBytes: number,
): Promise<ReadBodyResult> {
  if (!request.body) {
    return { ok: false, status: 400, message: "Request body is required." };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return {
          ok: false,
          status: 413,
          message: `Request body exceeds the ${maxBytes.toLocaleString("en-US")}-byte limit.`,
        };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, message: "Unable to read request body." };
  }

  if (totalBytes === 0) {
    return { ok: false, status: 400, message: "Request body cannot be empty." };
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
    return { ok: false, status: 400, message: "Request body must be valid UTF-8." };
  }
}

export interface OptimizationHandlerDeps {
  readonly db?: ReportsDatabaseClient;
  readonly env?: Record<string, string | undefined>;
  readonly now?: () => Date;
  readonly generateSlug?: () => string;
}

export async function handleOptimizationPost(
  request: Request,
  deps: OptimizationHandlerDeps = {},
): Promise<NextResponse> {
  if (!isJsonContentType(request.headers.get("content-type"))) {
    return jsonError(415, "Content-Type must be application/json.");
  }

  const bodyResult = await readBoundedUtf8Body(request, OPTIMIZATION_MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return jsonError(bodyResult.status, bodyResult.message);
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(bodyResult.text);
  } catch {
    return jsonError(400, "Request body must be valid JSON.");
  }

  const parsedRequest = OptimizationRequestSchema.safeParse(rawJson);
  if (!parsedRequest.success) {
    return jsonError(400, "Invalid optimization request payload.", {
      issues: parsedRequest.error.issues.slice(0, 25).map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }

  const { workloads, meterlineEnabled, billingVariantSelections, title } =
    parsedRequest.data;

  // Execute only verified server-side optimization phases.
  // C2, C3, and C4 require verified evidence registries/forecasts that are not
  // yet configured in the repository and must never be fabricated.
  const engineResult = optimizeWorkloads({
    workloads,
    ...(billingVariantSelections !== undefined
      ? { billingVariantSelections }
      : {}),
    meterline: { enabled: meterlineEnabled },
  });

  if (engineResult.status === "error") {
    const isInternalFailure = engineResult.errors.some(
      (err) => err.code === "reconciliation_failed",
    );
    return jsonError(
      isInternalFailure ? 500 : 422,
      isInternalFailure
        ? "Optimization failed internal cost reconciliation."
        : "One or more workloads could not be priced or optimized.",
      {
        issues: engineResult.errors.slice(0, 25).map((err) => ({
          path: err.workloadId ?? "",
          code: err.code,
          message: err.message,
        })),
      },
    );
  }

  const now = (deps.now ?? (() => new Date()))();
  const reportData = serializeOptimizationResult(engineResult.data, {
    meterlineEnabled,
    generatedAt: now.toISOString(),
  });

  const reportTitle = deriveReportTitle(workloads, title);
  const workloadIds = workloads.map((workload) => workload.id);

  const persistResult = await createPublishedReport(
    {
      title: reportTitle,
      workloadIds,
      reportData,
    },
    {
      db: deps.db,
      now: deps.now,
      generateSlug: deps.generateSlug,
    },
  );

  if (persistResult.status === "unavailable") {
    return jsonError(503, persistResult.message);
  }
  if (persistResult.status === "error") {
    return jsonError(500, persistResult.message);
  }

  const origin = resolvePublicOrigin(request, deps.env ?? process.env);
  const { reportUrl, shareUrl } = buildPublicReportUrl(
    persistResult.report.slug,
    origin,
  );

  return NextResponse.json(
    {
      status: "ok",
      reportUrl,
      shareUrl,
      report: persistResult.report,
    },
    { status: 201, headers: SECURITY_HEADERS },
  );
}
