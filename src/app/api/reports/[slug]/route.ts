import { handleReportGet } from "@/lib/reports/report-handler";

interface ReportRouteContext {
  params: Promise<{
    slug: string;
  }>;
}

export async function GET(
  _request: Request,
  context: ReportRouteContext,
) {
  const { slug } = await context.params;
  return handleReportGet(slug);
}