import { cache } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getPublishedReportBySlug } from "@/lib/reports/repository";
import { buildReportMetadata } from "@/lib/reports/metadata";
import { ReportView } from "@/components/report/report-view";

export const dynamic = "force-dynamic";

const loadReport = cache(async (slug: string) => {
  return getPublishedReportBySlug(slug);
});

export async function generateMetadata(props: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await props.params;
  const result = await loadReport(slug);
  return buildReportMetadata(result, slug);
}

export default async function ReportPage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await props.params;
  const result = await loadReport(slug);

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "unavailable" || result.status === "error") {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 lg:px-8">
            <Link
              href="/"
              className="shrink-0 whitespace-nowrap text-xl font-bold tracking-tight text-foreground"
            >
              spendcy
            </Link>
            <Link
              href="/analyze"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>Analyze workloads</span>
            </Link>
          </div>
        </header>

        <main className="mx-auto max-w-2xl px-6 py-20 text-center">
          <p className="text-xs font-medium text-accent-foreground">
            Temporarily unavailable
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Unable to load this report
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {result.message}
          </p>
          <div className="mt-8 flex items-center justify-center gap-4">
            <Link
              href="/analyze"
              className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              Back to analyzer
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return <ReportView report={result.report} />;
}
