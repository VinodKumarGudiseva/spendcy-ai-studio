import type { Metadata } from "next";
import type { GetReportResult } from "@/lib/reports/repository";
import { buildPublicReportUrl } from "@/lib/reports/schema";

function resolveAppOrigin(env: Record<string, string | undefined>): string {
  const configured = env.APP_URL?.trim();
  if (!configured) {
    return "";
  }
  try {
    const parsed = new URL(configured);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin;
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Builds public Open Graph and Twitter metadata for `/report/[slug]`.
 * Strictly excludes any lead, email, company, or draft identifiers.
 */
export function buildReportMetadata(
  lookupResult: GetReportResult,
  slug: string,
  env: Record<string, string | undefined> = process.env,
): Metadata {
  if (lookupResult.status !== "found") {
    return {
      title: "Report Not Available",
      description:
        "This Spendcy cost optimization report is unavailable, expired, or has been removed.",
      robots: { index: false, follow: false },
    };
  }

  const { report } = lookupResult;
  const { reportData, workloadCount } = report;
  const workloadLabel = workloadCount === 1 ? "1 workload" : `${workloadCount} workloads`;
  const hasSavings = BigInt(reportData.totalSavingsCents) > BigInt(0);

  const description = hasSavings
    ? `${workloadLabel}: ${reportData.baselineMonthlyCostUsd}/mo baseline to ${reportData.finalMonthlyCostUsd}/mo estimated (${reportData.totalSavingsUsd}/mo, ${reportData.savingsPercent} savings) using provisional catalogue pricing pending provider effective-date verification and independent model-tier evaluation.`
    : `${workloadLabel}: ${reportData.baselineMonthlyCostUsd}/mo estimated baseline spend using provisional catalogue pricing pending provider effective-date verification and independent model-tier evaluation.`;

  const origin = resolveAppOrigin(env);
  const { shareUrl } = buildPublicReportUrl(slug, origin);

  return {
    title: report.title,
    description,
    openGraph: {
      type: "article",
      siteName: "Spendcy",
      title: `${report.title} | Spendcy`,
      description,
      ...(origin ? { url: shareUrl } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: `${report.title} | Spendcy`,
      description,
    },
  };
}
