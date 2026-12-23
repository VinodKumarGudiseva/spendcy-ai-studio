import "server-only";
import { z } from "zod";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  REPORT_SLUG_PATTERN,
  PublicReportDataSchema,
  PublicReportDtoSchema,
  generateSecureReportSlug,
  type PublicReportData,
  type PublicReportDto,
} from "@/lib/reports/schema";

export interface ReportsQueryError {
  readonly code?: string;
  readonly message?: string;
}

export interface ReportsInsertPayload {
  readonly draft_id: null;
  readonly slug: string;
  readonly title: string;
  readonly status: "published";
  readonly workload_ids: string[];
  readonly report_data: PublicReportData;
  readonly share_password_protected: false;
  readonly expires_at: string | null;
}

export interface ReportsInsertedRow {
  readonly slug: string;
  readonly title: string;
  readonly status: string;
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly workload_ids: string[] | null;
}

export interface ReportsSelectedRow {
  readonly slug: string;
  readonly title: string;
  readonly status: string;
  readonly report_data: unknown;
  readonly share_password_protected: boolean;
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly workload_ids: string[] | null;
}

/**
 * Minimal Supabase-compatible query interface scoped to the `reports` table.
 * Keeping this narrow avoids coupling handlers and unit tests to SDK internals.
 */
export interface ReportsDatabaseClient {
  from(table: "reports"): {
    insert(values: ReportsInsertPayload): {
      select(columns: string): {
        single(): PromiseLike<{
          data: unknown;
          error: ReportsQueryError | null;
        }>;
      };
    };
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        eq(
          column: string,
          value: string,
        ): {
          maybeSingle(): PromiseLike<{
            data: unknown;
            error: ReportsQueryError | null;
          }>;
        };
      };
    };
  };
}

const PUBLIC_REPORT_SELECT_COLUMNS =
  "slug, title, status, report_data, share_password_protected, created_at, expires_at, workload_ids";
const INSERT_REPORT_SELECT_COLUMNS =
  "slug, title, status, created_at, expires_at, workload_ids";

const InsertedRowSchema = z.object({
  slug: z.string().regex(REPORT_SLUG_PATTERN),
  title: z.string().min(1).max(140),
  status: z.literal("published"),
  created_at: z.string().min(1),
  expires_at: z.string().nullable(),
  workload_ids: z.array(z.string()).nullable(),
});

const SelectedRowSchema = z.object({
  slug: z.string().regex(REPORT_SLUG_PATTERN),
  title: z.string().min(1).max(140),
  status: z.literal("published"),
  report_data: z.unknown(),
  share_password_protected: z.boolean(),
  created_at: z.string().min(1),
  expires_at: z.string().nullable(),
  workload_ids: z.array(z.string()).nullable(),
});

export type CreateReportResult =
  | { readonly status: "created"; readonly report: PublicReportDto }
  | { readonly status: "unavailable"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export type GetReportResult =
  | { readonly status: "found"; readonly report: PublicReportDto }
  | { readonly status: "not_found" }
  | { readonly status: "unavailable"; readonly message: string }
  | { readonly status: "error"; readonly message: string };

export interface ReportRepositoryOptions {
  readonly db?: ReportsDatabaseClient;
  readonly now?: () => Date;
  readonly generateSlug?: () => string;
}

function resolveDatabaseClient(
  injected?: ReportsDatabaseClient,
):
  | { readonly ok: true; readonly db: ReportsDatabaseClient }
  | { readonly ok: false; readonly message: string } {
  if (injected) {
    return { ok: true, db: injected };
  }
  const adminResult = getSupabaseAdminClient();
  if (!adminResult.ok) {
    return { ok: false, message: adminResult.message };
  }
  return {
    ok: true,
    db: adminResult.client as unknown as ReportsDatabaseClient,
  };
}

function isReportExpired(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) {
    return false;
  }
  const expiryMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiryMs)) {
    // Treat unparseable expiry timestamps as expired (fail closed).
    return true;
  }
  return expiryMs <= now.getTime();
}

export async function createPublishedReport(
  input: {
    readonly title: string;
    readonly workloadIds: readonly string[];
    readonly reportData: PublicReportData;
    readonly expiresAt?: string | null;
  },
  options: ReportRepositoryOptions = {},
): Promise<CreateReportResult> {
  const clientResult = resolveDatabaseClient(options.db);
  if (!clientResult.ok) {
    return { status: "unavailable", message: clientResult.message };
  }

  // Re-validate to guarantee zero unexpected fields or bigint leakage enter JSONB.
  const validatedReportData = PublicReportDataSchema.safeParse(input.reportData);
  if (!validatedReportData.success) {
    return {
      status: "error",
      message: "Generated report payload failed integrity validation.",
    };
  }

  const slugFactory = options.generateSlug ?? generateSecureReportSlug;
  const normalizedTitle = input.title.trim().slice(0, 140) || "AI Spend Optimization Report";
  const workloadIds = [...input.workloadIds];
  const expiresAt = input.expiresAt ?? null;

  const maxAttempts = 2;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const slug = slugFactory();
    if (!REPORT_SLUG_PATTERN.test(slug)) {
      return {
        status: "error",
        message: "Failed to generate a valid report link.",
      };
    }

    try {
      const { data, error } = await clientResult.db
        .from("reports")
        .insert({
          draft_id: null,
          slug,
          title: normalizedTitle,
          status: "published",
          workload_ids: workloadIds,
          report_data: validatedReportData.data,
          share_password_protected: false,
          expires_at: expiresAt,
        })
        .select(INSERT_REPORT_SELECT_COLUMNS)
        .single();

      if (error) {
        if (error.code === "23505" && attempt + 1 < maxAttempts) {
          continue;
        }
        return {
          status: "error",
          message: "Unable to save the optimization report right now.",
        };
      }

      const parsedRow = InsertedRowSchema.safeParse(data);
      if (!parsedRow.success) {
        return {
          status: "error",
          message: "Unable to confirm saved optimization report.",
        };
      }

      const dto = PublicReportDtoSchema.safeParse({
        slug: parsedRow.data.slug,
        title: parsedRow.data.title,
        status: "published",
        createdAt: parsedRow.data.created_at,
        expiresAt: parsedRow.data.expires_at,
        workloadCount: validatedReportData.data.workloadResults.length,
        reportData: validatedReportData.data,
      });

      if (!dto.success) {
        return {
          status: "error",
          message: "Saved optimization report did not match public schema.",
        };
      }

      return { status: "created", report: dto.data };
    } catch {
      return {
        status: "error",
        message: "Unable to save the optimization report right now.",
      };
    }
  }

  return {
    status: "error",
    message: "Unable to allocate a unique report link. Please retry.",
  };
}

export async function getPublishedReportBySlug(
  rawSlug: string,
  options: ReportRepositoryOptions = {},
): Promise<GetReportResult> {
  if (typeof rawSlug !== "string" || !REPORT_SLUG_PATTERN.test(rawSlug)) {
    return { status: "not_found" };
  }

  const clientResult = resolveDatabaseClient(options.db);
  if (!clientResult.ok) {
    return { status: "unavailable", message: clientResult.message };
  }

  const now = (options.now ?? (() => new Date()))();

  try {
    const { data, error } = await clientResult.db
      .from("reports")
      .select(PUBLIC_REPORT_SELECT_COLUMNS)
      .eq("slug", rawSlug)
      .eq("status", "published")
      .maybeSingle();

    if (error) {
      return {
        status: "error",
        message: "Unable to retrieve the report right now.",
      };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const parsedRow = SelectedRowSchema.safeParse(data);
    if (!parsedRow.success) {
      return { status: "not_found" };
    }

    if (parsedRow.data.share_password_protected) {
      return { status: "not_found" };
    }

    if (isReportExpired(parsedRow.data.expires_at, now)) {
      return { status: "not_found" };
    }

    const parsedReportData = PublicReportDataSchema.safeParse(
      parsedRow.data.report_data,
    );
    if (!parsedReportData.success) {
      return { status: "not_found" };
    }

    const dto = PublicReportDtoSchema.safeParse({
      slug: parsedRow.data.slug,
      title: parsedRow.data.title,
      status: "published",
      createdAt: parsedRow.data.created_at,
      expiresAt: parsedRow.data.expires_at,
      workloadCount: parsedReportData.data.workloadResults.length,
      reportData: parsedReportData.data,
    });

    if (!dto.success) {
      return { status: "not_found" };
    }

    return { status: "found", report: dto.data };
  } catch {
    return {
      status: "error",
      message: "Unable to retrieve the report right now.",
    };
  }
}
