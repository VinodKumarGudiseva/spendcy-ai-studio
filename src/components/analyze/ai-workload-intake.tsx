"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  Info,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  AI_INTAKE_MAX_DESCRIPTION_CHARS,
  AI_INTAKE_MAX_WORKLOADS,
  WORKLOAD_BUILDER_MAX_ROWS,
  createReviewDraftsFromResponse,
  formatUsageStatusLabel,
  isBudgetNotHardGuaranteed,
  submitAiIntakeRequest,
  validateReviewDraft,
  type AiReviewEditableValues,
  type AiReviewWorkloadDraft,
  type ClientIntakeSuccessResponse,
  type ClientIntakeUsage,
  type RejectedImportItem,
  type WorkloadImportResult,
} from "@/lib/ai/intake-client";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AiWorkloadReviewCard } from "@/components/analyze/ai-workload-review-card";

const EXAMPLE_DESCRIPTION =
  "We run two workloads:\n" +
  "1) Customer support chat on Anthropic claude-sonnet-5-5: 250,000 requests/month, ~1,800 input tokens and 350 output tokens each. About 60% of the prompt is a repeated system prefix. Must keep quality good enough for customers.\n" +
  "2) Nightly invoice classification on OpenAI gpt-6-luna: 80,000 requests/month, ~900 input tokens and 120 output tokens each. 90% can wait up to 24 hours and 85% is batch-eligible. Cheapest option that works.";

interface AiWorkloadIntakeProps {
  existingWorkloadCount: number;
  onImportWorkloads: (
    drafts: ReadonlyArray<AiReviewWorkloadDraft>,
  ) => WorkloadImportResult;
}

interface IntakeErrorState {
  code: string;
  message: string;
  details?: ReadonlyArray<string>;
  usage?: ClientIntakeUsage;
}

const numberFormatter = new Intl.NumberFormat("en-US");

function UsagePanel({ usage }: { usage: ClientIntakeUsage }) {
  const notHardGuaranteed = isBudgetNotHardGuaranteed(usage);

  return (
    <div className="rounded-lg border border-border bg-muted/35 p-4 text-xs">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="text-muted-foreground">Extraction model</p>
          <p className="mt-0.5 font-mono font-medium text-foreground">
            {usage.model}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">Estimated cost</p>
          <p className="mt-0.5 font-mono font-medium text-foreground tabular-nums">
            {usage.estimatedCostUsd}
            {usage.reservedCostUsd ? (
              <span className="ml-1 font-normal text-muted-foreground">
                (reserved {usage.reservedCostUsd})
              </span>
            ) : null}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">Usage status</p>
          <p className="mt-0.5 font-medium text-foreground">
            {formatUsageStatusLabel(usage.usageStatus)}
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">Usage reconciliation</p>
          <p className="mt-0.5 font-medium text-foreground">
            {usage.reconciled
              ? "Reconciled"
              : "Not reconciled (reservation retained)"}
          </p>
        </div>
      </div>

      {usage.reservationOverrun || usage.dailyLimitExceeded ? (
        <p className="mt-3 flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {usage.dailyLimitExceeded
              ? "Actual usage pushed today's recorded spend past the $5.00/day budget target."
              : "Actual usage exceeded the conservative preflight reservation for this request."}
          </span>
        </p>
      ) : null}

      {notHardGuaranteed ? (
        <p className="mt-3 flex items-start gap-1.5 text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            This service uses conservative budget reservations and usage
            reconciliation toward a $5.00/day target, but does not guarantee an
            absolute hard cap.
          </span>
        </p>
      ) : null}
    </div>
  );
}

export function AiWorkloadIntake({
  existingWorkloadCount,
  onImportWorkloads,
}: AiWorkloadIntakeProps) {
  const [description, setDescription] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorState, setErrorState] = useState<IntakeErrorState | null>(null);
  const [extractionResponse, setExtractionResponse] =
    useState<ClientIntakeSuccessResponse | null>(null);
  const [drafts, setDrafts] = useState<AiReviewWorkloadDraft[]>([]);
  const [rejectedItems, setRejectedItems] = useState<RejectedImportItem[]>([]);

  // Ref guard prevents duplicate submissions from rapid double-clicks before state flushes.
  const inFlightRef = useRef(false);

  const charCount = description.length;
  const overCharLimit = charCount > AI_INTAKE_MAX_DESCRIPTION_CHARS;
  const remainingBuilderSlots = Math.max(
    0,
    WORKLOAD_BUILDER_MAX_ROWS - existingWorkloadCount,
  );

  async function handleAnalyze(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlightRef.current || isLoading) return;

    const trimmed = description.trim();
    if (trimmed.length === 0) {
      setErrorState({
        code: "invalid_input",
        message: "Please describe at least one AI workload before analyzing.",
      });
      return;
    }
    if (overCharLimit) {
      setErrorState({
        code: "description_too_long",
        message: `Description cannot exceed ${numberFormatter.format(AI_INTAKE_MAX_DESCRIPTION_CHARS)} characters.`,
      });
      return;
    }

    inFlightRef.current = true;
    setIsLoading(true);
    setErrorState(null);
    setRejectedItems([]);

    try {
      const result = await submitAiIntakeRequest(description);
      if (!result.ok) {
        setExtractionResponse(null);
        setDrafts([]);
        setErrorState({
          code: result.code,
          message: result.message,
          details: result.details,
          usage: result.usage,
        });
        return;
      }

      setExtractionResponse(result.data);
      setDrafts(createReviewDraftsFromResponse(result.data));
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
    }
  }

  function handleToggleSelect(draftId: string, selected: boolean) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.draftId === draftId ? { ...draft, selected } : draft,
      ),
    );
  }

  function handleFieldChange<K extends keyof AiReviewEditableValues>(
    draftId: string,
    field: K,
    value: AiReviewEditableValues[K],
    relatedModelId?: string,
  ) {
    setRejectedItems([]);
    setDrafts((current) =>
      current.map((draft) => {
        if (draft.draftId !== draftId) return draft;
        const nextValues: AiReviewEditableValues = {
          ...draft.values,
          [field]: value,
          ...(relatedModelId !== undefined ? { modelId: relatedModelId } : {}),
        };
        const editedSet = new Set(draft.editedFields);
        editedSet.add(field);
        if (relatedModelId !== undefined) {
          editedSet.add("modelId");
        }
        return {
          ...draft,
          values: nextValues,
          editedFields: [...editedSet],
        };
      }),
    );
  }

  function handleSelectAllComplete() {
    setDrafts((current) =>
      current.map((draft) => ({
        ...draft,
        selected: validateReviewDraft(draft).valid,
      })),
    );
  }

  function handleDeselectAll() {
    setDrafts((current) => current.map((draft) => ({ ...draft, selected: false })));
  }

  function handleImportSelected() {
    const selectedDrafts = drafts.filter((draft) => draft.selected);
    if (selectedDrafts.length === 0) {
      toast.info("Select at least one complete workload to import.");
      return;
    }

    const result = onImportWorkloads(drafts);
    setRejectedItems(result.rejected);

    if (result.importedCount > 0) {
      // Remove successfully imported drafts from the pending review list while leaving rejected ones for correction.
      const rejectedIdSet = new Set(result.rejected.map((item) => item.draftId));
      setDrafts((current) =>
        current.filter(
          (draft) => !draft.selected || rejectedIdSet.has(draft.draftId),
        ),
      );
    } else if (result.rejected.length > 0) {
      toast.error(
        `Could not import ${result.rejected.length} selected ${result.rejected.length === 1 ? "workload" : "workloads"}. Review the issues below.`,
      );
    }
  }

  function handleClearReview() {
    setExtractionResponse(null);
    setDrafts([]);
    setRejectedItems([]);
    setErrorState(null);
  }

  const selectedCount = drafts.filter((draft) => draft.selected).length;
  const completeDraftCount = drafts.filter(
    (draft) => validateReviewDraft(draft).valid,
  ).length;

  const workloadNameById = new Map(
    drafts.map((draft) => [
      draft.draftId,
      draft.values.name.trim() || draft.draftId,
    ]),
  );

  return (
    <section
      aria-labelledby="ai-intake-heading"
      className="mb-10 rounded-xl border border-border bg-card"
    >
      {/* Header */}
      <div className="border-b border-border px-5 py-5 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-7 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                <Sparkles className="size-4" aria-hidden="true" />
              </span>
              <h2
                id="ai-intake-heading"
                className="text-lg font-semibold tracking-tight text-foreground"
              >
                Describe workloads in plain English
              </h2>
            </div>
            <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
              Paste notes about your AI workloads and extract structured drafts
              for review (up to{" "}
              <span className="font-mono tabular-nums">
                {AI_INTAKE_MAX_WORKLOADS}
              </span>{" "}
              workloads per request). Extracted values may be inferred and must
              be reviewed before importing. Nothing is saved or sent to public
              reports automatically.
            </p>
          </div>
          {extractionResponse || errorState ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClearReview}
              disabled={isLoading}
              aria-label="Clear extraction review"
              className="shrink-0 text-muted-foreground"
            >
              <X className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Clear</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Prompt Input Form */}
      <form
        onSubmit={(event) => {
          void handleAnalyze(event);
        }}
        noValidate
        className="space-y-4 p-5 sm:p-6"
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="ai-workload-description"
              className="text-sm font-medium text-foreground"
            >
              Workload description
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoading}
              onClick={() => {
                setDescription(EXAMPLE_DESCRIPTION);
                setErrorState(null);
              }}
              className="h-7 px-2 text-xs text-accent-foreground"
            >
              Use example
            </Button>
          </div>

          <Textarea
            id="ai-workload-description"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              if (errorState?.code === "invalid_input" || errorState?.code === "description_too_long") {
                setErrorState(null);
              }
            }}
            placeholder={EXAMPLE_DESCRIPTION}
            rows={5}
            maxLength={AI_INTAKE_MAX_DESCRIPTION_CHARS}
            disabled={isLoading}
            aria-invalid={overCharLimit || errorState?.code === "invalid_input"}
            aria-describedby="ai-workload-description-help ai-workload-char-count"
            className="min-h-32 resize-y bg-background text-sm leading-6"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <p id="ai-workload-description-help">
              Include provider/model, monthly requests, avg. input/output tokens,
              task type, quality needs, caching, batch eligibility, and 24-hour
              wait tolerance. Descriptions are not saved in browser storage.
            </p>
            <span
              id="ai-workload-char-count"
              className={`shrink-0 font-mono tabular-nums ${
                overCharLimit ? "font-medium text-destructive" : ""
              }`}
            >
              {numberFormatter.format(charCount)} /{" "}
              {numberFormatter.format(AI_INTAKE_MAX_DESCRIPTION_CHARS)}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Manual workload entry remains available below even if AI extraction
            is unavailable.
          </p>
          <Button
            type="submit"
            disabled={isLoading || description.trim().length === 0 || overCharLimit}
            className="min-h-10 shrink-0 px-5 font-semibold"
          >
            {isLoading ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>Analyzing...</span>
              </>
            ) : (
              <>
                <Sparkles className="size-4" aria-hidden="true" />
                <span>Analyze description</span>
              </>
            )}
          </Button>
        </div>

        {errorState ? (
          <div role="alert" className="space-y-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-medium">{errorState.message}</p>
                {errorState.details && errorState.details.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-4 text-xs">
                    {errorState.details.map((detail) => (
                      <li key={detail}>{detail}</li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-xs opacity-90">
                  No automatic retry was sent. You can edit the description and
                  try again, or enter workloads manually below.
                </p>
              </div>
            </div>
            {errorState.usage ? <UsagePanel usage={errorState.usage} /> : null}
          </div>
        ) : null}
      </form>

      {/* Extraction Review Section */}
      {extractionResponse ? (
        <div className="space-y-5 border-t border-border bg-muted/15 p-5 sm:p-6">
          <UsagePanel usage={extractionResponse.usage} />

          {/* Honest Review Disclaimer */}
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-50/70 px-4 py-3 text-xs leading-5 text-amber-950 dark:border-amber-400/25 dark:bg-amber-950/30 dark:text-amber-100">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300"
              aria-hidden="true"
            />
            <p>
              <strong>Review required:</strong> Schema validation only checks
              field formats and allowed ranges — it does not verify that
              extracted numbers or choices match your real traffic. Check every
              field, especially <strong>Inferred</strong> and{" "}
              <strong>Missing</strong> entries, before importing.
            </p>
          </div>

          {/* Review Warnings */}
          {extractionResponse.reviewWarnings.length > 0 ? (
            <div
              aria-label="Extraction review warnings"
              className="rounded-lg border border-border bg-card p-4"
            >
              <h3 className="text-sm font-semibold text-foreground">
                Review warnings ({extractionResponse.reviewWarnings.length})
              </h3>
              <ul className="mt-2 space-y-1.5 text-xs leading-5 text-muted-foreground">
                {extractionResponse.reviewWarnings.map((warning, idx) => (
                  <li key={`${warning.code}-${warning.workloadId ?? "global"}-${idx}`} className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                      aria-hidden="true"
                    />
                    <span>
                      {warning.workloadId && workloadNameById.has(warning.workloadId) ? (
                        <strong className="text-foreground">
                          {workloadNameById.get(warning.workloadId)}:{" "}
                        </strong>
                      ) : null}
                      {warning.message}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Rejected Import Feedback */}
          {rejectedItems.length > 0 ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/5 p-4 text-xs text-destructive"
            >
              <p className="font-semibold">
                {rejectedItems.length}{" "}
                {rejectedItems.length === 1 ? "selected workload" : "selected workloads"}{" "}
                could not be imported:
              </p>
              <ul className="mt-2 space-y-1.5 pl-4 list-disc">
                {rejectedItems.map((item) => (
                  <li key={item.draftId}>
                    <span className="font-medium">{item.name}:</span>{" "}
                    {item.reasons.join(" ")}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Draft List */}
          {drafts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">
              {extractionResponse.metadata.extractedCount > 0
                ? "All extracted workloads from this run have been imported into the builder below."
                : "No workloads were found in that description. Add more detail and analyze again, or use manual entry below."}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-foreground">
                    Extracted workloads ({drafts.length} remaining for review)
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    <span className="font-mono tabular-nums">{completeDraftCount}</span>{" "}
                    complete ·{" "}
                    <span className="font-mono tabular-nums">{selectedCount}</span>{" "}
                    selected ·{" "}
                    <span className="font-mono tabular-nums">
                      {numberFormatter.format(remainingBuilderSlots)}
                    </span>{" "}
                    builder slots remaining (max{" "}
                    {numberFormatter.format(WORKLOAD_BUILDER_MAX_ROWS)})
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSelectAllComplete}
                    disabled={completeDraftCount === 0}
                  >
                    Select complete
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleDeselectAll}
                    disabled={selectedCount === 0}
                  >
                    Clear selection
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleImportSelected}
                    disabled={selectedCount === 0}
                    className="font-semibold"
                  >
                    <ArrowDownToLine className="size-3.5" aria-hidden="true" />
                    <span>Import selected ({selectedCount})</span>
                  </Button>
                </div>
              </div>

              <div className="space-y-4">
                {drafts.map((draft, index) => (
                  <AiWorkloadReviewCard
                    key={draft.draftId}
                    index={index}
                    draft={draft}
                    onToggleSelect={(selected) =>
                      handleToggleSelect(draft.draftId, selected)
                    }
                    onFieldChange={(field, value, relatedModelId) =>
                      handleFieldChange(draft.draftId, field, value, relatedModelId)
                    }
                  />
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
