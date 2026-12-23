import { describe, expect, it, vi } from "vitest";
import { createDefaultWorkload } from "@/lib/workloads/catalog";
import { optimizeWorkloads } from "@/lib/cost-engine";
import { handleOptimizationPost } from "@/lib/reports/optimization-handler";
import { handleReportGet } from "@/lib/reports/report-handler";
import {
  type ReportsDatabaseClient,
  type ReportsInsertPayload,
  getPublishedReportBySlug,
} from "@/lib/reports/repository";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  OPTIMIZATION_MAX_BODY_BYTES,
  PROVISIONAL_ESTIMATE_DISCLAIMER,
  RECOMMENDATION_TRANSPARENCY_NOTE,
  REPORT_SLUG_PATTERN,
  serializeOptimizationResult,
} from "@/lib/reports/schema";
import { buildReportMetadata } from "@/lib/reports/metadata";
import { PROVIDERS } from "@/lib/pricing/providers";
import { ReportView, resolveProviderLabel } from "@/components/report/report-view";
import { extractOptimizationErrorMessage } from "@/components/analyze/validated-summary";

function createJsonRequest(
  body: unknown,
  options: { contentType?: string; url?: string } = {},
): Request {
  return new Request(options.url ?? "https://spendcy.example/api/optimization", {
    method: "POST",
    headers: {
      "content-type": options.contentType ?? "application/json",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

interface StoredMockRow {
  id: string;
  draft_id: string | null;
  slug: string;
  title: string;
  status: string;
  workload_ids: string[];
  report_data: unknown;
  share_password_protected: boolean;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  // Simulate optional extra DB columns that must never leak in public DTOs.
  lead_email?: string;
  company_name?: string;
}

function createMockSupabaseDb(options: {
  initialRows?: StoredMockRow[];
  insertError?: { code?: string; message?: string } | null;
  insertErrorOnce?: { code?: string; message?: string } | null;
  selectError?: { code?: string; message?: string } | null;
} = {}) {
  const rows = new Map<string, StoredMockRow>();
  for (const row of options.initialRows ?? []) {
    rows.set(row.slug, row);
  }
  const insertedPayloads: ReportsInsertPayload[] = [];
  let insertAttempts = 0;

  const client: ReportsDatabaseClient = {
    from(table) {
      expect(table).toBe("reports");
      return {
        insert(values) {
          insertedPayloads.push(values);
          return {
            select() {
              return {
                async single() {
                  insertAttempts += 1;
                  if (options.insertErrorOnce && insertAttempts === 1) {
                    return { data: null, error: options.insertErrorOnce };
                  }
                  if (options.insertError) {
                    return { data: null, error: options.insertError };
                  }
                  const stored: StoredMockRow = {
                    id: `uuid-${insertAttempts}`,
                    draft_id: values.draft_id,
                    slug: values.slug,
                    title: values.title,
                    status: values.status,
                    workload_ids: [...values.workload_ids],
                    report_data: JSON.parse(JSON.stringify(values.report_data)),
                    share_password_protected: values.share_password_protected,
                    created_at: "2026-12-21T12:00:00.000Z",
                    updated_at: "2026-12-21T12:00:00.000Z",
                    expires_at: values.expires_at,
                  };
                  rows.set(stored.slug, stored);
                  return {
                    data: {
                      slug: stored.slug,
                      title: stored.title,
                      status: stored.status,
                      created_at: stored.created_at,
                      expires_at: stored.expires_at,
                      workload_ids: stored.workload_ids,
                    },
                    error: null,
                  };
                },
              };
            },
          };
        },
        select() {
          const filters: Record<string, string> = {};
          const builder = {
            eq(column: string, value: string) {
              filters[column] = value;
              return builder;
            },
            async maybeSingle() {
              if (options.selectError) {
                return { data: null, error: options.selectError };
              }
              const row = rows.get(filters.slug ?? "");
              if (!row) {
                return { data: null, error: null };
              }
              if (filters.status && row.status !== filters.status) {
                return { data: null, error: null };
              }
              // Return raw row including simulated sensitive fields to assert DTO stripping.
              return { data: { ...row }, error: null };
            },
          };
          return builder;
        },
      };
    },
  };

  return { client, rows, insertedPayloads, getInsertAttempts: () => insertAttempts };
}

function buildValidWorkload() {
  return createDefaultWorkload([], {
    id: "support-chat",
    name: "Customer Support Chat",
    monthlyRequestVolume: 250_000,
    averageInputTokensPerRequest: 2_000,
    averageOutputTokensPerRequest: 500,
  });
}

describe("POST /api/optimization", () => {
  it("runs deterministic baseline optimization, serializes bigints safely, persists published report, and leaves Meterline off by default", async () => {
    const db = createMockSupabaseDb();
    const workload = buildValidWorkload();

    const response = await handleOptimizationPost(
      createJsonRequest({ workloads: [workload] }),
      {
        db: db.client,
        env: { APP_URL: "https://spendcy.app" },
        now: () => new Date("2026-12-21T12:00:00.000Z"),
      },
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");

    const json = await response.json();
    expect(json.status).toBe("ok");
    expect(REPORT_SLUG_PATTERN.test(json.report.slug)).toBe(true);
    expect(json.reportUrl).toBe(`/report/${json.report.slug}`);
    expect(json.shareUrl).toBe(`https://spendcy.app/report/${json.report.slug}`);

    // Verify all bigint fields are decimal strings and JSON-safe.
    const data = json.report.reportData;
    expect(typeof data.baselineMonthlyCostCents).toBe("string");
    expect(data.baselineMonthlyCostCents).toMatch(/^\d+$/);
    expect(typeof data.finalMonthlyCostCents).toBe("string");
    expect(typeof data.totalSavingsCents).toBe("string");
    expect(typeof data.annualSavingsCents).toBe("string");
    expect(typeof data.monthlyInputTokens).toBe("string");
    expect(typeof data.monthlyOutputTokens).toBe("string");
    expect(() => JSON.stringify(json)).not.toThrow();

    // Meterline must remain opt-in only.
    expect(data.meterlineEnabled).toBe(false);
    expect(data.meterlineApplied).toBe(false);
    expect(data.totalSavingsCents).toBe("0");
    expect(data.finalMonthlyCostCents).toBe(data.baselineMonthlyCostCents);
    expect(data.phaseAvailability.baseline).toBe("executed");
    expect(data.phaseAvailability.c2Downgrade).toBe(
      "unavailable_missing_evidence_registry",
    );
    expect(data.phaseAvailability.c3Routing).toBe(
      "unavailable_missing_evidence_registry",
    );
    expect(data.phaseAvailability.c4CacheBatch).toBe(
      "unavailable_missing_evidence_config",
    );
    expect(data.phaseAvailability.meterlineCommittedCapacity).toBe("not_enabled");

    // Verify persisted DB insert shape.
    expect(db.insertedPayloads).toHaveLength(1);
    const inserted = db.insertedPayloads[0];
    expect(inserted.draft_id).toBeNull();
    expect(inserted.status).toBe("published");
    expect(inserted.share_password_protected).toBe(false);
    expect(inserted.workload_ids).toEqual(["support-chat"]);
    expect(inserted.slug).toBe(json.report.slug);

    // Ensure no internal DB id / draft_id leaked in API response.
    expect("id" in json.report).toBe(false);
    expect("draft_id" in json.report).toBe(false);
    expect("lead_email" in json.report).toBe(false);
  });

  it("applies Meterline flat 20% discount only when explicitly opted in", async () => {
    const db = createMockSupabaseDb();
    const workload = buildValidWorkload();

    const response = await handleOptimizationPost(
      createJsonRequest({
        workloads: [workload],
        meterlineEnabled: true,
        title: "Q4 Optimization Check",
      }),
      {
        db: db.client,
        now: () => new Date("2026-12-21T12:00:00.000Z"),
      },
    );

    expect(response.status).toBe(201);
    const json = await response.json();
    const data = json.report.reportData;

    expect(json.report.title).toBe("Q4 Optimization Check");
    expect(data.meterlineEnabled).toBe(true);
    expect(data.meterlineApplied).toBe(true);
    expect(data.appliedLevers).toContain("meterline_committed_capacity");
    expect(data.phaseAvailability.meterlineCommittedCapacity).toBe("applied");

    const baseline = BigInt(data.baselineMonthlyCostCents);
    const finalCost = BigInt(data.finalMonthlyCostCents);
    const savings = BigInt(data.totalSavingsCents);
    const expectedDiscount = (baseline * BigInt(20)) / BigInt(100);

    expect(savings).toBe(expectedDiscount);
    expect(finalCost).toBe(baseline - expectedDiscount);
    expect(BigInt(data.annualSavingsCents)).toBe(savings * BigInt(12));
    expect(data.savingsByLever.meterlineCents).toBe(expectedDiscount.toString());
  });

  it("retries once on unique slug collision and succeeds", async () => {
    const db = createMockSupabaseDb({
      insertErrorOnce: { code: "23505", message: "duplicate key value" },
    });
    const slugFactory = vi
      .fn<() => string>()
      .mockReturnValueOnce("colliding_report_slug_123456789012")
      .mockReturnValueOnce("unique_report_slug_value_123456789");

    const response = await handleOptimizationPost(
      createJsonRequest({ workloads: [buildValidWorkload()] }),
      { db: db.client, generateSlug: slugFactory },
    );

    expect(response.status).toBe(201);
    expect(db.getInsertAttempts()).toBe(2);
    const json = await response.json();
    expect(json.report.slug).toBe("unique_report_slug_value_123456789");
  });

  it("rejects malformed workloads and client-injected report/lead/result fields", async () => {
    const db = createMockSupabaseDb();

    const injectedRes = await handleOptimizationPost(
      createJsonRequest({
        workloads: [buildValidWorkload()],
        report_data: { totalSavingsUsd: "$999,999.00" },
        status: "published",
        email: "lead@example.com",
      }),
      { db: db.client },
    );
    expect(injectedRes.status).toBe(400);
    expect(db.insertedPayloads).toHaveLength(0);

    const emptyRes = await handleOptimizationPost(
      createJsonRequest({ workloads: [] }),
      { db: db.client },
    );
    expect(emptyRes.status).toBe(400);
    expect(db.insertedPayloads).toHaveLength(0);

    const wrongContentType = await handleOptimizationPost(
      createJsonRequest("workloads=[]", { contentType: "text/plain" }),
      { db: db.client },
    );
    expect(wrongContentType.status).toBe(415);
  });

  it("rejects oversized request bodies above the byte limit with 413", async () => {
    const db = createMockSupabaseDb();
    const oversized = "x".repeat(OPTIMIZATION_MAX_BODY_BYTES + 10);

    const response = await handleOptimizationPost(
      createJsonRequest(oversized),
      { db: db.client },
    );
    expect(response.status).toBe(413);
    expect(db.insertedPayloads).toHaveLength(0);
  });

  it("fails closed without leaking internal database errors", async () => {
    const db = createMockSupabaseDb({
      insertError: {
        code: "XX000",
        message: "FATAL: secret password authentication failed for service_role",
      },
    });

    const response = await handleOptimizationPost(
      createJsonRequest({ workloads: [buildValidWorkload()] }),
      { db: db.client },
    );
    expect(response.status).toBe(500);
    const json = await response.json();
    expect(JSON.stringify(json)).not.toContain("secret password");
    expect(JSON.stringify(json)).not.toContain("service_role");
  });

  it("returns 503 when Supabase credentials are not configured", async () => {
    const originalUrl = process.env.SUPABASE_URL;
    const originalNextUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    try {
      const response = await handleOptimizationPost(
        createJsonRequest({ workloads: [buildValidWorkload()] }),
      );
      expect(response.status).toBe(503);
    } finally {
      if (originalUrl !== undefined) process.env.SUPABASE_URL = originalUrl;
      if (originalNextUrl !== undefined)
        process.env.NEXT_PUBLIC_SUPABASE_URL = originalNextUrl;
      if (originalKey !== undefined)
        process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    }
  });
});

describe("GET /api/reports/[slug]", () => {
  function makeValidReportData() {
    const engineResult = optimizeWorkloads({
      workloads: [buildValidWorkload()],
      meterline: { enabled: true },
    });
    if (engineResult.status !== "success") {
      throw new Error("Expected valid default workload to optimize cleanly.");
    }
    return serializeOptimizationResult(engineResult.data, {
      meterlineEnabled: true,
      generatedAt: "2026-12-21T12:00:00.000Z",
    });
  }

  it("returns published non-expired reports and strips all internal/lead fields", async () => {
    const validSlug = "valid_report_slug_0123456789012345";
    const db = createMockSupabaseDb({
      initialRows: [
        {
          id: "internal-uuid-123",
          draft_id: "internal-draft-456",
          slug: validSlug,
          title: "Published Support Report",
          status: "published",
          workload_ids: ["support-chat"],
          report_data: makeValidReportData(),
          share_password_protected: false,
          created_at: "2026-12-21T12:00:00.000Z",
          updated_at: "2026-12-21T12:00:00.000Z",
          expires_at: "2027-01-21T12:00:00.000Z",
          lead_email: "hidden@company.example",
          company_name: "Hidden Corp",
        },
      ],
    });

    const response = await handleReportGet(validSlug, {
      db: db.client,
      now: () => new Date("2026-12-21T13:00:00.000Z"),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const json = await response.json();
    const raw = JSON.stringify(json);

    expect(json.status).toBe("ok");
    expect(json.report.slug).toBe(validSlug);
    expect(json.report.title).toBe("Published Support Report");
    expect(json.report.reportData.meterlineApplied).toBe(true);

    expect(raw).not.toContain("hidden@company.example");
    expect(raw).not.toContain("Hidden Corp");
    expect(raw).not.toContain("internal-uuid-123");
    expect(raw).not.toContain("internal-draft-456");
    expect("draft_id" in json.report).toBe(false);
  });

  it("returns 404 for missing, invalid-slug, draft, expired, password-protected, and malformed reports", async () => {
    const validReportData = makeValidReportData();
    const db = createMockSupabaseDb({
      initialRows: [
        {
          id: "1",
          draft_id: null,
          slug: "draft_report_slug_012345",
          title: "Draft Report",
          status: "draft",
          workload_ids: ["support-chat"],
          report_data: validReportData,
          share_password_protected: false,
          created_at: "2026-12-21T12:00:00.000Z",
          updated_at: "2026-12-21T12:00:00.000Z",
          expires_at: null,
        },
        {
          id: "2",
          draft_id: null,
          slug: "expired_report_slug_1234",
          title: "Expired Report",
          status: "published",
          workload_ids: ["support-chat"],
          report_data: validReportData,
          share_password_protected: false,
          created_at: "2026-12-20T12:00:00.000Z",
          updated_at: "2026-12-20T12:00:00.000Z",
          expires_at: "2026-12-21T11:59:59.000Z",
        },
        {
          id: "3",
          draft_id: null,
          slug: "protected_slug_012345678",
          title: "Protected Report",
          status: "published",
          workload_ids: ["support-chat"],
          report_data: validReportData,
          share_password_protected: true,
          created_at: "2026-12-21T12:00:00.000Z",
          updated_at: "2026-12-21T12:00:00.000Z",
          expires_at: null,
        },
        {
          id: "4",
          draft_id: null,
          slug: "malformed_report_0123456",
          title: "Malformed Report",
          status: "published",
          workload_ids: ["support-chat"],
          report_data: { unexpected: "payload", email: "oops@example.com" },
          share_password_protected: false,
          created_at: "2026-12-21T12:00:00.000Z",
          updated_at: "2026-12-21T12:00:00.000Z",
          expires_at: null,
        },
      ],
    });

    const now = () => new Date("2026-12-21T12:00:00.000Z");

    const slugs = [
      "missing_report_slug_1234",
      "short",
      "../path-traversal-attempt",
      "draft_report_slug_012345",
      "expired_report_slug_1234",
      "protected_slug_012345678",
      "malformed_report_0123456",
    ];

    for (const slug of slugs) {
      const response = await handleReportGet(slug, { db: db.client, now });
      expect(response.status).toBe(404);
    }
  });

  it("builds dynamic Open Graph and Twitter metadata with zero PII and safe missing fallback", async () => {
    const validSlug = "meta_report_slug_0123456789012345";
    const db = createMockSupabaseDb({
      initialRows: [
        {
          id: "meta-1",
          draft_id: null,
          slug: validSlug,
          title: "Executive Spend Snapshot",
          status: "published",
          workload_ids: ["support-chat"],
          report_data: makeValidReportData(),
          share_password_protected: false,
          created_at: "2026-12-21T12:00:00.000Z",
          updated_at: "2026-12-21T12:00:00.000Z",
          expires_at: null,
          lead_email: "ceo@secret.example",
        },
      ],
    });

    const found = await getPublishedReportBySlug(validSlug, { db: db.client });
    const meta = buildReportMetadata(found, validSlug, {
      APP_URL: "https://spendcy.app",
    });

    expect(meta.title).toBe("Executive Spend Snapshot");
    expect(meta.openGraph?.title).toBe("Executive Spend Snapshot | Spendcy");
    expect(meta.openGraph?.siteName).toBe("Spendcy");
    expect(meta.openGraph?.url).toBe(`https://spendcy.app/report/${validSlug}`);
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
    expect(JSON.stringify(meta)).not.toContain("ceo@secret.example");

    const missingMeta = buildReportMetadata({ status: "not_found" }, "missing_slug_01234567890", {});
    expect(missingMeta.title).toBe("Report Not Available");
    expect(missingMeta.robots).toEqual({ index: false, follow: false });
  });
});

describe("Report correctness and transparency regressions", () => {
  it("resolves all seven canonical provider IDs from src/lib/pricing/providers.ts", () => {
    const expectedIds = [
      "openai",
      "anthropic",
      "google-gemini",
      "mistral",
      "deepseek",
      "groq",
      "together",
    ];
    expect(PROVIDERS.map((p) => p.id)).toEqual(expectedIds);

    for (const provider of PROVIDERS) {
      const resolved = resolveProviderLabel(provider.id);
      expect(resolved).toBe(provider.name);
      expect(resolved).not.toBe(provider.id);
    }

    expect(resolveProviderLabel("google-gemini")).toBe("Google Gemini");
    expect(resolveProviderLabel("unknown-provider")).toBe("unknown-provider");
  });

  it("includes provisional pricing and primary-only recommendation disclosures in serialized reports and metadata", () => {
    const engineResult = optimizeWorkloads({
      workloads: [buildValidWorkload()],
      meterline: { enabled: false },
    });
    if (engineResult.status !== "success") {
      throw new Error("Expected valid default workload to optimize cleanly.");
    }

    const baselineReportData = serializeOptimizationResult(engineResult.data, {
      meterlineEnabled: false,
      generatedAt: "2026-12-21T12:00:00.000Z",
    });

    expect(baselineReportData.estimateDisclaimer).toBe(
      PROVISIONAL_ESTIMATE_DISCLAIMER,
    );
    expect(baselineReportData.estimateDisclaimer).toContain("provisional");
    expect(baselineReportData.estimateDisclaimer).toContain(
      "effective-date verification",
    );
    expect(baselineReportData.estimateDisclaimer).toContain(
      "independent model-tier evaluation",
    );
    expect(baselineReportData.estimateDisclaimer).toContain(
      RECOMMENDATION_TRANSPARENCY_NOTE,
    );
    expect(baselineReportData.estimateDisclaimer).toContain(
      "Actual provider bills may differ",
    );

    const baselineMeta = buildReportMetadata(
      {
        status: "found",
        report: {
          slug: "baseline_meta_slug_01234567890123",
          title: "Baseline Spend Report",
          status: "published",
          createdAt: "2026-12-21T12:00:00.000Z",
          expiresAt: null,
          workloadCount: 1,
          reportData: baselineReportData,
        },
      },
      "baseline_meta_slug_01234567890123",
      {},
    );
    expect(baselineMeta.description).toContain("provisional catalogue pricing");
    expect(baselineMeta.description).toContain("effective-date verification");
    expect(baselineMeta.description).toContain(
      "independent model-tier evaluation",
    );
    expect(baselineMeta.description).not.toMatch(/verified pricing/i);

    const meterlineResult = optimizeWorkloads({
      workloads: [buildValidWorkload()],
      meterline: { enabled: true },
    });
    if (meterlineResult.status !== "success") {
      throw new Error("Expected Meterline workload to optimize cleanly.");
    }
    const savingsReportData = serializeOptimizationResult(meterlineResult.data, {
      meterlineEnabled: true,
      generatedAt: "2026-12-21T12:00:00.000Z",
    });
    const savingsMeta = buildReportMetadata(
      {
        status: "found",
        report: {
          slug: "savings_meta_slug_012345678901234",
          title: "Savings Spend Report",
          status: "published",
          createdAt: "2026-12-21T12:00:00.000Z",
          expiresAt: null,
          workloadCount: 1,
          reportData: savingsReportData,
        },
      },
      "savings_meta_slug_012345678901234",
      {},
    );
    expect(savingsMeta.description).toContain("provisional catalogue pricing");
    expect(savingsMeta.description).toContain("effective-date verification");
    expect(savingsMeta.description).toContain(
      "independent model-tier evaluation",
    );
  });

  it("renders canonical Google Gemini label, provisional pricing disclosure, and recommendation transparency in ReportView", () => {
    const workload = buildValidWorkload();
    const engineResult = optimizeWorkloads({
      workloads: [workload],
      meterline: { enabled: false },
    });
    if (engineResult.status !== "success") {
      throw new Error("Expected valid default workload to optimize cleanly.");
    }
    const serialized = serializeOptimizationResult(engineResult.data, {
      meterlineEnabled: false,
      generatedAt: "2026-12-21T12:00:00.000Z",
    });
    const geminiReportData = {
      ...serialized,
      workloadResults: serialized.workloadResults.map((item) => ({
        ...item,
        current: { ...item.current, providerId: "google-gemini" as const },
        recommended: {
          ...item.recommended,
          providerId: "google-gemini" as const,
        },
      })),
    };

    const html = renderToStaticMarkup(
      createElement(ReportView, {
        report: {
          slug: "render_check_slug_012345678901234",
          title: "Gemini Workload Report",
          status: "published",
          createdAt: "2026-12-21T12:00:00.000Z",
          expiresAt: null,
          workloadCount: 1,
          reportData: geminiReportData,
        },
      }),
    );

    expect(html).toContain("Google Gemini");
    expect(html).not.toContain(">google-gemini<");
    expect(html).not.toContain("Only phases backed by verified server data");
    expect(html).toContain("provisional pending provider effective-date verification");
    expect(html).toContain(RECOMMENDATION_TRANSPARENCY_NOTE);
    expect(html).toContain("Actual provider bills may differ");
  });

  it("extracts optimization API { status: 'error', error: ... } messages safely", () => {
    expect(
      extractOptimizationErrorMessage({
        status: "error",
        error: "Report storage is not configured on the server.",
      }),
    ).toBe("Report storage is not configured on the server.");

    expect(
      extractOptimizationErrorMessage({
        status: "error",
        error: "   Invalid optimization request payload.   ",
      }),
    ).toBe("Invalid optimization request payload.");

    expect(
      extractOptimizationErrorMessage({
        message: "Fallback message field.",
      }),
    ).toBe("Fallback message field.");

    expect(
      extractOptimizationErrorMessage({
        status: "error",
        error: " ",
        message: "Optimization failed because of invalid input.",
      }),
    ).toBe("Optimization failed because of invalid input.");

    expect(extractOptimizationErrorMessage({ status: "error", error: "   " })).toBe(
      "Unable to analyze your workloads. Please try again.",
    );
    expect(extractOptimizationErrorMessage(null)).toBe(
      "Unable to analyze your workloads. Please try again.",
    );
    expect(extractOptimizationErrorMessage("raw text")).toBe(
      "Unable to analyze your workloads. Please try again.",
    );

    const overlyLong = "E".repeat(400);
    const extracted = extractOptimizationErrorMessage({
      status: "error",
      error: overlyLong,
    });
    expect(extracted.length).toBe(300);
    expect(extracted.endsWith("…")).toBe(true);
  });
});
