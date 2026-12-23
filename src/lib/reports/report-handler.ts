import "server-only";
import { NextResponse } from "next/server";
import {
  getPublishedReportBySlug,
  type ReportsDatabaseClient,
} from "@/lib/reports/repository";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
} as const;

export interface ReportGetHandlerDeps {
  readonly db?: ReportsDatabaseClient;
  readonly now?: () => Date;
}

export async function handleReportGet(
  slug: string,
  deps: ReportGetHandlerDeps = {},
): Promise<NextResponse> {
  const result = await getPublishedReportBySlug(slug, {
    db: deps.db,
    now: deps.now,
  });

  if (result.status === "not_found") {
    return NextResponse.json(
      { status: "error", error: "Report not found." },
      { status: 404, headers: SECURITY_HEADERS },
    );
  }

  if (result.status === "unavailable") {
    return NextResponse.json(
      { status: "error", error: result.message },
      { status: 503, headers: SECURITY_HEADERS },
    );
  }

  if (result.status === "error") {
    return NextResponse.json(
      { status: "error", error: result.message },
      { status: 500, headers: SECURITY_HEADERS },
    );
  }

  return NextResponse.json(
    {
      status: "ok",
      report: result.report,
    },
    { status: 200, headers: SECURITY_HEADERS },
  );
}
