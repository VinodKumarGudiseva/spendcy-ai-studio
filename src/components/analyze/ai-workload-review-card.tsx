"use client";

import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import type {
  AIProviderId,
  QualityRequirement,
  TaskType,
} from "@/lib/validation/workloads";
import {
  QUALITY_REQUIREMENT_OPTIONS,
  TASK_TYPE_OPTIONS,
  formatQualityRequirementLabel,
  formatTaskTypeLabel,
  getDefaultModelIdForProvider,
  getModelByProviderAndId,
  getModelsForProvider,
  getProviderById,
  getProviders,
} from "@/lib/workloads/catalog";
import {
  formatFieldSourceLabel,
  validateReviewDraft,
  type AiReviewEditableValues,
  type AiReviewWorkloadDraft,
  type ClientExtractableField,
  type ClientFieldSource,
} from "@/lib/ai/intake-client";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface AiWorkloadReviewCardProps {
  index: number;
  draft: AiReviewWorkloadDraft;
  onToggleSelect: (selected: boolean) => void;
  onFieldChange: <K extends keyof AiReviewEditableValues>(
    field: K,
    value: AiReviewEditableValues[K],
    relatedModelId?: string,
  ) => void;
}

function sourceBadgeClass(source: ClientFieldSource): string {
  switch (source) {
    case "user_provided":
      return "border-accent-foreground/20 bg-accent text-accent-foreground";
    case "inferred":
      return "border-amber-500/35 bg-amber-50 text-amber-900 dark:border-amber-400/30 dark:bg-amber-950/40 dark:text-amber-200";
    case "missing":
      return "border-destructive/30 bg-destructive/10 text-destructive";
  }
}

function ProvenanceMeta({
  field,
  draft,
  errorMessage,
  errorId,
}: {
  field: ClientExtractableField;
  draft: AiReviewWorkloadDraft;
  errorMessage?: string;
  errorId: string;
}) {
  const provenance = draft.fieldProvenance[field];
  const wasEdited = draft.editedFields.includes(field);

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge
          variant="outline"
          className={`h-5 px-2 text-[11px] font-medium ${sourceBadgeClass(provenance.source)}`}
        >
          {formatFieldSourceLabel(provenance.source)}
        </Badge>
        {wasEdited ? (
          <Badge variant="outline" className="h-5 px-2 text-[11px] font-medium">
            Edited
          </Badge>
        ) : null}
      </div>
      <p className="text-xs leading-snug text-muted-foreground">
        {provenance.note}
      </p>
      {errorMessage ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}

function parseNullableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function displayNullableNumber(value: number | null): string {
  if (value === null || Number.isNaN(value)) return "";
  return String(value);
}

export function AiWorkloadReviewCard({
  index,
  draft,
  onToggleSelect,
  onFieldChange,
}: AiWorkloadReviewCardProps) {
  const providers = getProviders();
  const providerModels = getModelsForProvider(draft.values.providerId);
  const providerMeta = getProviderById(draft.values.providerId);
  const modelMeta = getModelByProviderAndId(
    draft.values.providerId,
    draft.values.modelId,
  );

  const validation = validateReviewDraft(draft);
  const isComplete = validation.valid;
  const errorByField = new Map<string, string>();
  for (const issue of validation.issues) {
    if (!errorByField.has(issue.field)) {
      errorByField.set(issue.field, issue.message);
    }
  }

  const baseId = `ai-review-${index}-${draft.draftId}`;
  const headingId = `${baseId}-heading`;
  const rowTitle = draft.values.name.trim() || "Untitled workload";
  const hasMissing = draft.missingFields.length > 0;
  const hasInferred = draft.inferredFields.length > 0;
  const hasUnresolvedInitialErrors =
    !draft.initialSchemaValid && draft.initialValidationErrors.length > 0;

  return (
    <article
      aria-labelledby={headingId}
      className={`rounded-xl border bg-card transition-colors ${
        !isComplete
          ? "border-destructive/45 bg-destructive/[0.015]"
          : draft.selected
            ? "border-accent-foreground/45"
            : "border-border"
      }`}
    >
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
        <div className="flex items-start gap-3">
          <div className="pt-0.5">
            <Checkbox
              id={`${baseId}-select`}
              checked={draft.selected}
              onCheckedChange={(checked) => onToggleSelect(Boolean(checked))}
              aria-label={`Select ${rowTitle} for import`}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <label
                id={headingId}
                htmlFor={`${baseId}-select`}
                className="cursor-pointer truncate text-base font-semibold tracking-tight text-foreground"
              >
                {rowTitle}
              </label>
              {isComplete ? (
                <Badge
                  variant="outline"
                  className="border-accent-foreground/25 bg-accent text-accent-foreground"
                >
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>Schema ready</span>
                </Badge>
              ) : (
                <Badge variant="destructive">
                  <AlertCircle className="size-3" aria-hidden="true" />
                  <span>Incomplete</span>
                </Badge>
              )}
              {hasInferred ? (
                <Badge
                  variant="outline"
                  className={sourceBadgeClass("inferred")}
                >
                  {draft.inferredFields.length} inferred
                </Badge>
              ) : null}
              {hasMissing ? (
                <Badge variant="outline" className={sourceBadgeClass("missing")}>
                  {draft.missingFields.length} originally missing
                </Badge>
              ) : null}
            </div>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <span>{providerMeta?.name ?? (draft.values.providerId || "Provider unset")}</span>
              <span aria-hidden="true">·</span>
              <span>{modelMeta?.name ?? (draft.values.modelId || "Model unset")}</span>
              {draft.initialSchemaValid ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Initial schema check passed (still review values)</span>
                </>
              ) : null}
            </p>
          </div>
        </div>
      </div>

      {/* Incomplete / Validation Banner */}
      {!isComplete ? (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-destructive/20 bg-destructive/5 px-4 py-3 text-xs text-destructive sm:px-5"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">
              Complete or fix the highlighted fields before importing this workload.
            </p>
            <ul className="list-disc space-y-0.5 pl-4">
              {validation.issues.map((issue) => (
                <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : hasUnresolvedInitialErrors ? (
        <div className="border-b border-amber-500/25 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 dark:bg-amber-950/25 dark:text-amber-200 sm:px-5">
          Originally flagged during extraction:{" "}
          {draft.initialValidationErrors.map((err) => err.message).join(" ")}
        </div>
      ) : null}

      {/* Editable Fields Grid */}
      <div className="space-y-5 p-4 sm:p-5">
        {/* Identity & Model */}
        <div className="grid gap-4 md:grid-cols-12">
          <div className="space-y-1.5 md:col-span-5">
            <label
              htmlFor={`${baseId}-name`}
              className="text-sm font-medium text-foreground"
            >
              Workload name
            </label>
            <Input
              id={`${baseId}-name`}
              value={draft.values.name}
              onChange={(event) => onFieldChange("name", event.target.value)}
              aria-invalid={errorByField.has("name")}
              aria-describedby={
                errorByField.has("name") ? `${baseId}-name-error` : undefined
              }
              className="h-10 bg-background"
            />
            <ProvenanceMeta
              field="name"
              draft={draft}
              errorId={`${baseId}-name-error`}
              errorMessage={errorByField.get("name")}
            />
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <label
              htmlFor={`${baseId}-provider`}
              className="text-sm font-medium text-foreground"
            >
              AI provider
            </label>
            <Select
              value={draft.values.providerId}
              onValueChange={(nextValue) => {
                if (!nextValue) return;
                const nextProviderId = nextValue as AIProviderId;
                const nextModels = getModelsForProvider(nextProviderId);
                const keepsModel = nextModels.some(
                  (model) => model.id === draft.values.modelId,
                );
                onFieldChange(
                  "providerId",
                  nextProviderId,
                  keepsModel
                    ? undefined
                    : getDefaultModelIdForProvider(nextProviderId),
                );
              }}
            >
              <SelectTrigger
                id={`${baseId}-provider`}
                aria-invalid={errorByField.has("providerId")}
                aria-describedby={
                  errorByField.has("providerId")
                    ? `${baseId}-provider-error`
                    : undefined
                }
                className="h-10 w-full bg-background"
              >
                <SelectValue placeholder="Select provider">
                  {(value: string | null) =>
                    value
                      ? getProviderById(value)?.name ?? value
                      : "Select provider"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {providers.map((provider) => (
                  <SelectItem key={provider.id} value={provider.id}>
                    {provider.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ProvenanceMeta
              field="providerId"
              draft={draft}
              errorId={`${baseId}-provider-error`}
              errorMessage={errorByField.get("providerId")}
            />
          </div>

          <div className="space-y-1.5 md:col-span-4">
            <label
              htmlFor={`${baseId}-model`}
              className="text-sm font-medium text-foreground"
            >
              Model
            </label>
            <Select
              value={draft.values.modelId}
              onValueChange={(nextValue) => {
                if (!nextValue) return;
                onFieldChange("modelId", nextValue);
              }}
              disabled={providerModels.length === 0}
            >
              <SelectTrigger
                id={`${baseId}-model`}
                aria-invalid={errorByField.has("modelId")}
                aria-describedby={
                  errorByField.has("modelId") ? `${baseId}-model-error` : undefined
                }
                className="h-10 w-full bg-background"
              >
                <SelectValue placeholder="Select model">
                  {(value: string | null) => {
                    if (!value) return "Select model";
                    const found = providerModels.find((m) => m.id === value);
                    if (!found) return value;
                    return found.lifecycleStatus === "preview"
                      ? `${found.name} (preview)`
                      : found.name;
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {providerModels.map((model) => (
                  <SelectItem key={model.id} value={model.id}>
                    <span>{model.name}</span>
                    {model.lifecycleStatus === "preview" ? (
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        Preview
                      </span>
                    ) : null}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ProvenanceMeta
              field="modelId"
              draft={draft}
              errorId={`${baseId}-model-error`}
              errorMessage={errorByField.get("modelId")}
            />
          </div>
        </div>

        {/* Volumes & Classifications */}
        <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-volume`}
              className="text-sm font-medium text-foreground"
            >
              Monthly requests
            </label>
            <Input
              id={`${baseId}-volume`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="Required"
              value={displayNullableNumber(draft.values.monthlyRequestVolume)}
              onChange={(event) =>
                onFieldChange(
                  "monthlyRequestVolume",
                  parseNullableNumber(event.target.value),
                )
              }
              aria-invalid={errorByField.has("monthlyRequestVolume")}
              aria-describedby={
                errorByField.has("monthlyRequestVolume")
                  ? `${baseId}-volume-error`
                  : undefined
              }
              className="h-10 bg-background font-mono tabular-nums"
            />
            <ProvenanceMeta
              field="monthlyRequestVolume"
              draft={draft}
              errorId={`${baseId}-volume-error`}
              errorMessage={errorByField.get("monthlyRequestVolume")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-input-tokens`}
              className="text-sm font-medium text-foreground"
            >
              Avg. input tokens
            </label>
            <Input
              id={`${baseId}-input-tokens`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="Required"
              value={displayNullableNumber(
                draft.values.averageInputTokensPerRequest,
              )}
              onChange={(event) =>
                onFieldChange(
                  "averageInputTokensPerRequest",
                  parseNullableNumber(event.target.value),
                )
              }
              aria-invalid={errorByField.has("averageInputTokensPerRequest")}
              aria-describedby={
                errorByField.has("averageInputTokensPerRequest")
                  ? `${baseId}-input-tokens-error`
                  : undefined
              }
              className="h-10 bg-background font-mono tabular-nums"
            />
            <ProvenanceMeta
              field="averageInputTokensPerRequest"
              draft={draft}
              errorId={`${baseId}-input-tokens-error`}
              errorMessage={errorByField.get("averageInputTokensPerRequest")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-output-tokens`}
              className="text-sm font-medium text-foreground"
            >
              Avg. output tokens
            </label>
            <Input
              id={`${baseId}-output-tokens`}
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              placeholder="Required"
              value={displayNullableNumber(
                draft.values.averageOutputTokensPerRequest,
              )}
              onChange={(event) =>
                onFieldChange(
                  "averageOutputTokensPerRequest",
                  parseNullableNumber(event.target.value),
                )
              }
              aria-invalid={errorByField.has("averageOutputTokensPerRequest")}
              aria-describedby={
                errorByField.has("averageOutputTokensPerRequest")
                  ? `${baseId}-output-tokens-error`
                  : undefined
              }
              className="h-10 bg-background font-mono tabular-nums"
            />
            <ProvenanceMeta
              field="averageOutputTokensPerRequest"
              draft={draft}
              errorId={`${baseId}-output-tokens-error`}
              errorMessage={errorByField.get("averageOutputTokensPerRequest")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-task-type`}
              className="text-sm font-medium text-foreground"
            >
              Task type
            </label>
            <Select
              value={draft.values.taskType ?? ""}
              onValueChange={(nextValue) => {
                if (!nextValue) return;
                onFieldChange("taskType", nextValue as TaskType);
              }}
            >
              <SelectTrigger
                id={`${baseId}-task-type`}
                aria-invalid={errorByField.has("taskType")}
                aria-describedby={
                  errorByField.has("taskType")
                    ? `${baseId}-task-type-error`
                    : undefined
                }
                className="h-10 w-full bg-background"
              >
                <SelectValue placeholder="Select task">
                  {(value: string | null) =>
                    value
                      ? formatTaskTypeLabel(value as TaskType)
                      : "Select task"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {TASK_TYPE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ProvenanceMeta
              field="taskType"
              draft={draft}
              errorId={`${baseId}-task-type-error`}
              errorMessage={errorByField.get("taskType")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-quality`}
              className="text-sm font-medium text-foreground"
            >
              Quality target
            </label>
            <Select
              value={draft.values.qualityRequirement ?? ""}
              onValueChange={(nextValue) => {
                if (!nextValue) return;
                onFieldChange(
                  "qualityRequirement",
                  nextValue as QualityRequirement,
                );
              }}
            >
              <SelectTrigger
                id={`${baseId}-quality`}
                aria-invalid={errorByField.has("qualityRequirement")}
                aria-describedby={
                  errorByField.has("qualityRequirement")
                    ? `${baseId}-quality-error`
                    : undefined
                }
                className="h-10 w-full bg-background"
              >
                <SelectValue placeholder="Select quality">
                  {(value: string | null) =>
                    value
                      ? formatQualityRequirementLabel(
                          value as QualityRequirement,
                        )
                      : "Select quality"
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent alignItemWithTrigger={false}>
                {QUALITY_REQUIREMENT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ProvenanceMeta
              field="qualityRequirement"
              draft={draft}
              errorId={`${baseId}-quality-error`}
              errorMessage={errorByField.get("qualityRequirement")}
            />
          </div>
        </div>

        {/* Independent Percentages */}
        <div className="grid gap-4 border-t border-border/70 pt-5 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-prefix-share`}
              className="text-sm font-medium text-foreground"
            >
              Repeated input prefix (%)
            </label>
            <div className="relative">
              <Input
                id={`${baseId}-prefix-share`}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                placeholder="0–100"
                value={displayNullableNumber(
                  draft.values.repeatedInputPrefixSharePercent,
                )}
                onChange={(event) =>
                  onFieldChange(
                    "repeatedInputPrefixSharePercent",
                    parseNullableNumber(event.target.value),
                  )
                }
                aria-invalid={errorByField.has("repeatedInputPrefixSharePercent")}
                aria-describedby={
                  errorByField.has("repeatedInputPrefixSharePercent")
                    ? `${baseId}-prefix-share-error`
                    : undefined
                }
                className="h-10 bg-background pr-8 font-mono tabular-nums"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
              >
                %
              </span>
            </div>
            <ProvenanceMeta
              field="repeatedInputPrefixSharePercent"
              draft={draft}
              errorId={`${baseId}-prefix-share-error`}
              errorMessage={errorByField.get("repeatedInputPrefixSharePercent")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-batch-share`}
              className="text-sm font-medium text-foreground"
            >
              Batch-eligible requests (%)
            </label>
            <div className="relative">
              <Input
                id={`${baseId}-batch-share`}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                placeholder="0–100"
                value={displayNullableNumber(
                  draft.values.batchEligibleSharePercent,
                )}
                onChange={(event) =>
                  onFieldChange(
                    "batchEligibleSharePercent",
                    parseNullableNumber(event.target.value),
                  )
                }
                aria-invalid={errorByField.has("batchEligibleSharePercent")}
                aria-describedby={
                  errorByField.has("batchEligibleSharePercent")
                    ? `${baseId}-batch-share-error`
                    : undefined
                }
                className="h-10 bg-background pr-8 font-mono tabular-nums"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
              >
                %
              </span>
            </div>
            <ProvenanceMeta
              field="batchEligibleSharePercent"
              draft={draft}
              errorId={`${baseId}-batch-share-error`}
              errorMessage={errorByField.get("batchEligibleSharePercent")}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${baseId}-wait24h-share`}
              className="text-sm font-medium text-foreground"
            >
              Can wait up to 24h (%)
            </label>
            <div className="relative">
              <Input
                id={`${baseId}-wait24h-share`}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                placeholder="0–100"
                value={displayNullableNumber(
                  draft.values.canWaitUpTo24hSharePercent,
                )}
                onChange={(event) =>
                  onFieldChange(
                    "canWaitUpTo24hSharePercent",
                    parseNullableNumber(event.target.value),
                  )
                }
                aria-invalid={errorByField.has("canWaitUpTo24hSharePercent")}
                aria-describedby={
                  errorByField.has("canWaitUpTo24hSharePercent")
                    ? `${baseId}-wait24h-share-error`
                    : undefined
                }
                className="h-10 bg-background pr-8 font-mono tabular-nums"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
              >
                %
              </span>
            </div>
            <ProvenanceMeta
              field="canWaitUpTo24hSharePercent"
              draft={draft}
              errorId={`${baseId}-wait24h-share-error`}
              errorMessage={errorByField.get("canWaitUpTo24hSharePercent")}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
