
"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Check, Loader2, ChartNoAxesCombined } from "lucide-react";
import { toast } from "sonner";
import type { WorkloadInput } from "@/lib/validation/workloads";
import {
  formatQualityRequirementLabel,
  formatTaskTypeLabel,
  getModelByProviderAndId,
  getProviderById,
} from "@/lib/workloads/catalog";
import { Button } from "@/components/ui/button";

interface ValidatedSummaryProps {
  data: WorkloadInput;
  onDismiss: () => void;
}

const numberFormatter = new Intl.NumberFormat("en-US");
const DEFAULT_OPTIMIZATION_ERROR_MESSAGE =
  "Unable to analyze your workloads. Please try again.";
const MAX_OPTIMIZATION_ERROR_LENGTH = 300;

export function extractOptimizationErrorMessage(result: unknown): string {
  if (typeof result === "object" && result !== null) {
    const errorText =
      "error" in result && typeof result.error === "string"
        ? result.error.trim()
        : "";
    const messageText =
      "message" in result && typeof result.message === "string"
        ? result.message.trim()
        : "";
    const candidate = errorText.length > 0 ? errorText : messageText;
    if (candidate.length > 0) {
      return candidate.length > MAX_OPTIMIZATION_ERROR_LENGTH
        ? `${candidate.slice(0, MAX_OPTIMIZATION_ERROR_LENGTH - 1)}…`
        : candidate;
    }
  }
  return DEFAULT_OPTIMIZATION_ERROR_MESSAGE;
}

export function ValidatedSummary({ data, onDismiss }: ValidatedSummaryProps) {
  const [copied, setCopied] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const totalRequests = data.workloads.reduce(
    (sum, item) => sum + item.monthlyRequestVolume,
    0,
  );

  async function handleCopyJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
      setCopied(true);
      toast.success("Validated workload JSON copied to clipboard.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Unable to access clipboard in this browser context.");
    }
  }

  async function handleAnalyzeCosts() {
    if (isAnalyzing) return;

    setIsAnalyzing(true);

    try {
      const response = await fetch("/api/optimization", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          workloads: data.workloads,
          meterlineEnabled: false,
        }),
      });

      let result: unknown = null;
      try {
        result = await response.json();
      } catch {
        result = null;
      }

      if (!response.ok) {
        throw new Error(extractOptimizationErrorMessage(result));
      }

      if (
        typeof result !== "object" ||
        result === null ||
        !("status" in result) ||
        result.status !== "ok" ||
        !("reportUrl" in result) ||
        typeof result.reportUrl !== "string" ||
        result.reportUrl.length === 0
      ) {
        throw new Error("The server returned an invalid analysis response.");
      }

      toast.success("Cost analysis completed. Opening your report...");
      window.location.assign(result.reportUrl);
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Something went wrong while analyzing your workloads.",
      );
      setIsAnalyzing(false);
    }
  }

  return (
    <section
      aria-labelledby="validated-summary-heading"
      className="rounded-xl border border-border bg-card"
    >
      <div className="flex flex-col gap-4 border-b border-border px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-3">
          <CheckCircle2
            className="mt-0.5 size-5 shrink-0 text-accent-foreground"
            aria-hidden="true"
          />
          <div>
            <h2
              id="validated-summary-heading"
              className="text-base font-semibold tracking-tight text-foreground"
            >
              Workload profile validated
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <span className="font-mono tabular-nums">
                {data.workloads.length}
              </span>{" "}
              {data.workloads.length === 1 ? "workload" : "workloads"}
              <span aria-hidden="true"> · </span>
              <span className="font-mono tabular-nums">
                {numberFormatter.format(totalRequests)}
              </span>{" "}
              monthly requests
              <span aria-hidden="true"> · </span>
              Saved locally in this browser
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={handleAnalyzeCosts}
            disabled={isAnalyzing || data.workloads.length === 0}
            className="min-h-10 px-4 sm:min-h-9"
          >
            {isAnalyzing ? (
              <Loader2
                className="size-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <ChartNoAxesCombined
                className="size-3.5"
                aria-hidden="true"
              />
            )}
            <span>{isAnalyzing ? "Analyzing costs..." : "Analyze costs"}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCopyJson}
            className="min-h-10 px-3 sm:min-h-9"
          >
            {copied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy JSON"}</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDismiss}
            disabled={isAnalyzing}
            className="min-h-10 px-3 sm:min-h-9"
          >
            Hide summary
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs font-medium text-muted-foreground">
              <th className="px-5 py-3 sm:px-6">Workload</th>
              <th className="px-4 py-3">Provider &amp; model</th>
              <th className="px-4 py-3 text-right">Requests / mo</th>
              <th className="px-4 py-3 text-right">Tokens (in / out)</th>
              <th className="px-4 py-3">Task &amp; quality</th>
              <th className="px-4 py-3 text-right">Prefix %</th>
              <th className="px-4 py-3 text-right">Batch %</th>
              <th className="px-5 py-3 text-right sm:px-6">Wait &le;24h %</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-border/70">
            {data.workloads.map((item) => {
              const provider = getProviderById(item.providerId);
              const model = getModelByProviderAndId(
                item.providerId,
                item.modelId,
              );

              return (
                <tr key={item.id} className="hover:bg-muted/40">
                  <td className="px-5 py-3.5 font-medium text-foreground sm:px-6">
                    {item.name}
                  </td>

                  <td className="px-4 py-3.5 text-muted-foreground">
                    <span className="text-foreground">
                      {provider?.name ?? item.providerId}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>{model?.name ?? item.modelId}</span>
                  </td>

                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground">
                    {numberFormatter.format(item.monthlyRequestVolume)}
                  </td>

                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-muted-foreground">
                    {numberFormatter.format(item.averageInputTokensPerRequest)}{" "}
                    /{" "}
                    {numberFormatter.format(item.averageOutputTokensPerRequest)}
                  </td>

                  <td className="px-4 py-3.5 text-muted-foreground">
                    <span>{formatTaskTypeLabel(item.taskType)}</span>
                    <span aria-hidden="true"> · </span>
                    <span>
                      {formatQualityRequirementLabel(item.qualityRequirement)}
                    </span>
                  </td>

                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground">
                    {item.repeatedInputPrefixSharePercent}%
                  </td>

                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-foreground">
                    {item.batchEligibleSharePercent}%
                  </td>

                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-foreground sm:px-6">
                    {item.canWaitUpTo24hSharePercent}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="border-t border-border bg-muted/30 px-5 py-3.5 text-xs text-muted-foreground sm:px-6">
        Your workload data is validated before cost analysis. The current
        analysis calculates baseline estimates using provisional catalogue
        prices pending provider effective-date verification and independent
        model-tier evaluation, and applies Meterline committed capacity pricing
        only when enabled. Only the primary recommendation is displayed because
        verified evidence for alternative recommendations is not currently
        available. Actual provider bills may differ.
      </div>
    </section>
  );
}
