import Link from "next/link";
import { ArrowLeft, AlertCircle, ArrowUpRight, Info } from "lucide-react";
import type { PublicReportDto } from "@/lib/reports/schema";
import { RECOMMENDATION_TRANSPARENCY_NOTE } from "@/lib/reports/schema";
import { PROVIDERS } from "@/lib/pricing/providers";
import { ShareReportButton } from "@/components/report/share-report-button";
import { LeadCaptureForm } from "@/components/report/lead-capture-form";

const LEVER_LABELS: Readonly<Record<string, string>> = {
  model_downgrade: "Model downgrade",
  model_routing: "Model routing",
  prompt_caching: "Prompt caching",
  batch_processing: "Batch processing",
  combined_cache_batch: "Combined cache & batch",
  meterline_committed_capacity: "Meterline committed capacity (20%)",
};

const CANONICAL_PROVIDER_LABELS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(PROVIDERS.map((provider) => [provider.id, provider.name])),
);

export function resolveProviderLabel(providerId: string): string {
  return CANONICAL_PROVIDER_LABELS[providerId] ?? providerId;
}

function formatDateUtc(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) {
    return iso;
  }
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(parsed)) + " UTC";
}

function formatTokenCount(rawDecimal: string): string {
  try {
    const value = BigInt(rawDecimal);
    const trillion = BigInt("1000000000000");
    const billion = BigInt("1000000000");
    const million = BigInt("1000000");
    const thousand = BigInt("1000");

    if (value >= trillion) {
      const scaled = (value * BigInt(10)) / trillion;
      return `${scaled / BigInt(10)}.${scaled % BigInt(10)}T`;
    }
    if (value >= billion) {
      const scaled = (value * BigInt(10)) / billion;
      return `${scaled / BigInt(10)}.${scaled % BigInt(10)}B`;
    }
    if (value >= million) {
      const scaled = (value * BigInt(10)) / million;
      return `${scaled / BigInt(10)}.${scaled % BigInt(10)}M`;
    }
    if (value >= thousand) {
      const scaled = (value * BigInt(10)) / thousand;
      return `${scaled / BigInt(10)}.${scaled % BigInt(10)}K`;
    }
    return value.toString();
  } catch {
    return rawDecimal;
  }
}

function computeBarPercent(partCentsRaw: string, totalCentsRaw: string): number {
  try {
    const part = BigInt(partCentsRaw);
    const total = BigInt(totalCentsRaw);
    if (part <= BigInt(0) || total <= BigInt(0)) {
      return 0;
    }
    const scaled = Number((part * BigInt(1000)) / total) / 10;
    return Math.min(100, Math.max(0, scaled));
  } catch {
    return 0;
  }
}

function providerLabel(providerId: string): string {
  return resolveProviderLabel(providerId);
}

function meterlineStatusSummary(
  status: PublicReportDto["reportData"]["phaseAvailability"]["meterlineCommittedCapacity"],
): { label: string; detail: string } {
  if (status === "applied") {
    return {
      label: "Applied",
      detail: "Opt-in flat 20% discount applied to eligible list-price workload spend.",
    };
  }
  if (status === "enabled_not_applied") {
    return {
      label: "Enabled (not applied)",
      detail: "Meterline was opted in, but no eligible spend qualified for the discount.",
    };
  }
  return {
    label: "Not enabled",
    detail: "Opt-in only. Standard catalogue list pricing was used for this report.",
  };
}

interface ReportViewProps {
  readonly report: PublicReportDto;
}

export function ReportView({ report }: ReportViewProps) {
  const { reportData } = report;
  const totalSavingsBig = BigInt(reportData.totalSavingsCents);
  const hasSavings = totalSavingsBig > BigInt(0);
  const meterlineSummary = meterlineStatusSummary(
    reportData.phaseAvailability.meterlineCommittedCapacity,
  );

  const leverRows = [
    {
      key: "model_downgrade",
      label: LEVER_LABELS.model_downgrade,
      cents: reportData.savingsByLever.downgradeCents,
      usd: reportData.savingsByLever.downgradeUsd,
    },
    {
      key: "model_routing",
      label: LEVER_LABELS.model_routing,
      cents: reportData.savingsByLever.routingCents,
      usd: reportData.savingsByLever.routingUsd,
    },
    {
      key: "prompt_caching",
      label: LEVER_LABELS.prompt_caching,
      cents: reportData.savingsByLever.cacheCents,
      usd: reportData.savingsByLever.cacheUsd,
    },
    {
      key: "batch_processing",
      label: LEVER_LABELS.batch_processing,
      cents: reportData.savingsByLever.batchCents,
      usd: reportData.savingsByLever.batchUsd,
    },
    {
      key: "combined_cache_batch",
      label: LEVER_LABELS.combined_cache_batch,
      cents: reportData.savingsByLever.combinedCacheBatchCents,
      usd: reportData.savingsByLever.combinedCacheBatchUsd,
    },
    {
      key: "meterline_committed_capacity",
      label: LEVER_LABELS.meterline_committed_capacity,
      cents: reportData.savingsByLever.meterlineCents,
      usd: reportData.savingsByLever.meterlineUsd,
    },
  ];

  const phaseRows = [
    {
      name: "Baseline cost calculation",
      status: "Executed",
      note: "Deterministic estimates based on submitted workload assumptions and provisional catalogue prices pending provider effective-date verification and independent model-tier evaluation. Actual provider bills may differ.",
    },
    {
      name: "Model downgrade evaluation (C2)",
      status: "Not run",
      note: "No verified capability, quality, and metadata evidence registry is configured.",
    },
    {
      name: "Model routing evaluation (C3)",
      status: "Not run",
      note: "No verified routing plans or evidence registries are configured.",
    },
    {
      name: "Prompt caching & batch (C4)",
      status: "Not run",
      note: "Verified cache/batch forecasts, freshness policies, and context profiles are not configured.",
    },
    {
      name: "Meterline committed capacity",
      status: meterlineSummary.label,
      note: meterlineSummary.detail,
    },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 lg:px-8">
          <Link
            href="/"
            className="shrink-0 whitespace-nowrap text-xl font-bold tracking-tight text-foreground transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            spendcy
          </Link>

          <div className="flex items-center gap-4">
            <ShareReportButton reportTitle={report.title} />
            <Link
              href="/analyze"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Analyze workloads</span>
              <span className="sm:hidden">Analyze</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10 sm:py-14 lg:px-8">
        {/* Report Title & Metadata */}
        <section className="border-b border-border pb-8">
          <p className="text-xs font-medium tracking-wide text-accent-foreground">
            Public cost report
          </p>
          <h1 className="mt-2 text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            {report.title}
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Generated {formatDateUtc(reportData.generatedAt)}
            <span className="mx-2 text-border" aria-hidden="true">
              ·
            </span>
            {report.workloadCount}{" "}
            {report.workloadCount === 1 ? "workload" : "workloads"}
            <span className="mx-2 text-border" aria-hidden="true">
              ·
            </span>
            <span className="tabular-nums">
              {formatTokenCount(reportData.monthlyInputTokens)} input /{" "}
              {formatTokenCount(reportData.monthlyOutputTokens)} output tokens monthly
            </span>
            <span className="mx-2 text-border" aria-hidden="true">
              ·
            </span>
            Meterline: {meterlineSummary.label}
          </p>
        </section>

        {/* Primary Financial Summary Strip */}
        <section
          aria-label="Cost summary"
          className="grid grid-cols-1 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4 mt-8"
        >
          <div className="bg-card p-6">
            <p className="text-xs font-medium text-muted-foreground">
              Current monthly spend
            </p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-3xl">
              {reportData.baselineMonthlyCostUsd}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Baseline catalogue pricing
            </p>
          </div>

          <div className="bg-card p-6">
            <p className="text-xs font-medium text-muted-foreground">
              Optimized monthly spend
            </p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-primary tabular-nums sm:text-3xl">
              {reportData.finalMonthlyCostUsd}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {hasSavings
                ? "After eligible optimizations"
                : "Matches current baseline"}
            </p>
          </div>

          <div className="bg-card p-6">
            <p className="text-xs font-medium text-muted-foreground">
              Monthly savings
            </p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-accent-foreground tabular-nums sm:text-3xl">
              {reportData.totalSavingsUsd}
            </p>
            <p className="mt-1 text-xs font-medium text-accent-foreground tabular-nums">
              {reportData.savingsPercent} reduction
            </p>
          </div>

          <div className="bg-card p-6">
            <p className="text-xs font-medium text-muted-foreground">
              Annual savings
            </p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-foreground tabular-nums sm:text-3xl">
              {reportData.annualSavingsUsd}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Projected across 12 months
            </p>
          </div>
        </section>

        {/* Savings by Lever & Phase Execution Status */}
        <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-5">
          <section
            aria-labelledby="savings-by-lever-heading"
            className="rounded-xl border border-border bg-card p-6 lg:col-span-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2
                id="savings-by-lever-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                Savings by lever
              </h2>
              <p className="text-xs text-muted-foreground">
                Applied:{" "}
                {reportData.appliedLevers.length > 0
                  ? reportData.appliedLevers
                      .map((lever) => LEVER_LABELS[lever] ?? lever)
                      .join(", ")
                  : "None"}
              </p>
            </div>

            <div className="mt-6 space-y-4">
              {leverRows.map((row) => {
                const percent = hasSavings
                  ? computeBarPercent(row.cents, reportData.baselineMonthlyCostCents)
                  : 0;
                const active = BigInt(row.cents) > BigInt(0);
                return (
                  <div key={row.key}>
                    <div className="flex items-baseline justify-between gap-4 text-sm">
                      <span
                        className={
                          active
                            ? "font-medium text-foreground"
                            : "text-muted-foreground"
                        }
                      >
                        {row.label}
                      </span>
                      <span
                        className={`font-mono text-sm tabular-nums ${
                          active
                            ? "font-semibold text-accent-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        {row.usd}/mo
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-chart-1 transition-all"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section
            aria-labelledby="phase-status-heading"
            className="rounded-xl border border-border bg-card p-6 lg:col-span-2"
          >
            <h2
              id="phase-status-heading"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Evaluation coverage
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Only configured calculation phases were executed. Catalogue prices
              are provisional pending provider effective-date verification and
              independent model-tier evaluation.
            </p>

            <dl className="mt-5 divide-y divide-border">
              {phaseRows.map((phase) => (
                <div key={phase.name} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-sm font-medium text-foreground">
                      {phase.name}
                    </dt>
                    <dd
                      className={`shrink-0 text-xs font-medium whitespace-nowrap ${
                        phase.status === "Executed" || phase.status === "Applied"
                          ? "text-accent-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      {phase.status}
                    </dd>
                  </div>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {phase.note}
                  </p>
                </div>
              ))}
            </dl>
          </section>
        </div>

        {/* Per-Workload Breakdown */}
        <section
          aria-labelledby="workload-breakdown-heading"
          className="mt-8 rounded-xl border border-border bg-card"
        >
          <div className="border-b border-border px-6 py-5">
            <h2
              id="workload-breakdown-heading"
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Workload breakdown
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Monthly estimates per workload comparing current model configuration against the engine recommendation.
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              {RECOMMENDATION_TRANSPARENCY_NOTE}
            </p>
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-muted/50 text-xs font-medium text-muted-foreground">
                <tr>
                  <th scope="col" className="px-6 py-3">
                    Workload
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Current model
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Current / mo
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Recommended
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Optimized / mo
                  </th>
                  <th scope="col" className="px-6 py-3 text-right">
                    Savings / mo
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reportData.workloadResults.map((item) => {
                  const itemHasSavings = BigInt(item.savingsCents) > BigInt(0);
                  return (
                    <tr key={item.workloadId} className="align-top">
                      <td className="px-6 py-4">
                        <p className="font-medium text-foreground">
                          {item.workloadName}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                          {formatTokenCount(item.monthlyInputTokens)} in ·{" "}
                          {formatTokenCount(item.monthlyOutputTokens)} out
                        </p>
                        <p className="mt-2 max-w-md text-xs leading-5 text-muted-foreground">
                          {item.rationale}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <p className="text-foreground">{item.current.modelName}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {providerLabel(item.current.providerId)}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-right font-mono tabular-nums text-foreground">
                        {item.current.monthlyCostUsd}
                      </td>
                      <td className="px-4 py-4">
                        <p className="text-foreground">
                          {item.recommended.modelName}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {providerLabel(item.recommended.providerId)}
                          {item.recommended.meterlineApplied
                            ? " · Meterline 20%"
                            : ""}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-right font-mono tabular-nums text-primary font-medium">
                        {item.recommended.monthlyCostUsd}
                      </td>
                      <td
                        className={`px-6 py-4 text-right font-mono tabular-nums ${
                          itemHasSavings
                            ? "font-semibold text-accent-foreground"
                            : "text-muted-foreground"
                        }`}
                      >
                        {item.savingsUsd}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked List */}
          <div className="divide-y divide-border md:hidden">
            {reportData.workloadResults.map((item) => {
              const itemHasSavings = BigInt(item.savingsCents) > BigInt(0);
              return (
                <article key={item.workloadId} className="space-y-3 p-6">
                  <div>
                    <h3 className="text-base font-semibold text-foreground">
                      {item.workloadName}
                    </h3>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      {formatTokenCount(item.monthlyInputTokens)} input ·{" "}
                      {formatTokenCount(item.monthlyOutputTokens)} output monthly
                    </p>
                  </div>

                  <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div>
                      <dt className="text-xs text-muted-foreground">Current</dt>
                      <dd className="mt-0.5 font-medium text-foreground">
                        {item.current.modelName}
                      </dd>
                      <dd className="text-xs text-muted-foreground font-mono tabular-nums">
                        {item.current.monthlyCostUsd}/mo
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Recommended</dt>
                      <dd className="mt-0.5 font-medium text-primary">
                        {item.recommended.modelName}
                      </dd>
                      <dd className="text-xs text-muted-foreground font-mono tabular-nums">
                        {item.recommended.monthlyCostUsd}/mo
                      </dd>
                    </div>
                  </dl>

                  <div className="flex items-baseline justify-between border-t border-border pt-3 text-sm">
                    <span className="text-muted-foreground">Monthly savings</span>
                    <span
                      className={`font-mono tabular-nums ${
                        itemHasSavings
                          ? "font-semibold text-accent-foreground"
                          : "text-muted-foreground"
                      }`}
                    >
                      {item.savingsUsd}
                    </span>
                  </div>

                  <p className="text-xs leading-5 text-muted-foreground">
                    {item.rationale}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* Warnings & Limitations */}
        {reportData.warnings.length > 0 && (
          <section
            aria-labelledby="warnings-heading"
            className="mt-8 rounded-xl border border-border bg-card p-6"
          >
            <div className="flex items-center gap-2">
              <AlertCircle
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <h2
                id="warnings-heading"
                className="text-base font-semibold tracking-tight text-foreground"
              >
                Notes &amp; limitations
              </h2>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm leading-6 text-muted-foreground">
              {reportData.warnings.map((warning, index) => (
                <li
                  key={`${warning.code}-${warning.workloadId ?? "global"}-${index}`}
                >
                  {warning.message}
                </li>
              ))}
            </ul>
          </section>
        )}
        <LeadCaptureForm reportSlug={report.slug} />
        {/* Estimate Disclaimer & Footer CTA */}
        <footer className="mt-10 border-t border-border pt-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex max-w-2xl items-start gap-2.5 text-xs leading-5 text-muted-foreground">
              <Info
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <p>{reportData.estimateDisclaimer}</p>
            </div>

            <Link
              href="/analyze"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>Run your own analysis</span>
              <ArrowUpRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
