"use client";

import {
  Controller,
  useWatch,
  type Control,
  type FieldErrors,
  type UseFormSetValue,
} from "react-hook-form";
import type { z } from "zod";
import { Copy, Trash2 } from "lucide-react";
import type { AIProviderId } from "@/lib/domain/types";
import type { WorkloadInputSchema } from "@/lib/validation/workloads";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FieldHelpTooltip } from "@/components/analyze/field-help-tooltip";

export type WorkloadFormInputValues = z.input<typeof WorkloadInputSchema>;
export type WorkloadFormOutputValues = z.output<typeof WorkloadInputSchema>;

interface WorkloadRowCardProps {
  index: number;
  control: Control<WorkloadFormInputValues, unknown, WorkloadFormOutputValues>;
  errors: FieldErrors<WorkloadFormInputValues>["workloads"];
  setValue: UseFormSetValue<WorkloadFormInputValues>;
  onDuplicate: () => void;
  onRequestRemove: () => void;
}

const numberFormatter = new Intl.NumberFormat("en-US");

function parseNumberInput(raw: string): number {
  const trimmed = raw.trim();
  if (trimmed === "") return Number.NaN;
  return Number(trimmed);
}

function displayNumberValue(value: number | undefined): string {
  if (value === undefined || Number.isNaN(value)) return "";
  return String(value);
}

function FieldErrorMessage({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-xs font-medium text-destructive">
      {message}
    </p>
  );
}

export function WorkloadRowCard({
  index,
  control,
  errors,
  setValue,
  onDuplicate,
  onRequestRemove,
}: WorkloadRowCardProps) {
  const providers = getProviders();
  const rowErrors = errors?.[index];

  const watchedName = useWatch({ control, name: `workloads.${index}.name` });
  const watchedProviderId = useWatch({
    control,
    name: `workloads.${index}.providerId`,
  });
  const watchedModelId = useWatch({
    control,
    name: `workloads.${index}.modelId`,
  });
  const watchedVolume = useWatch({
    control,
    name: `workloads.${index}.monthlyRequestVolume`,
  });

  const providerModels = getModelsForProvider(watchedProviderId ?? "");
  const providerMeta = getProviderById(watchedProviderId ?? "");
  const modelMeta = getModelByProviderAndId(
    watchedProviderId ?? "",
    watchedModelId ?? "",
  );

  const rowTitle =
    typeof watchedName === "string" && watchedName.trim().length > 0
      ? watchedName.trim()
      : "Untitled workload";

  const formattedIndex = String(index + 1).padStart(2, "0");
  const baseId = `workload-${index}`;
  const headingId = `${baseId}-heading`;

  const volumeSummary =
    typeof watchedVolume === "number" &&
    Number.isFinite(watchedVolume) &&
    watchedVolume >= 0
      ? `${numberFormatter.format(watchedVolume)} req/mo`
      : "Volume unset";

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-xl border border-border bg-card transition-colors"
    >
      {/* Row Header */}
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5">
            <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">
              {formattedIndex}.
            </span>
            <h2
              id={headingId}
              className="truncate text-base font-semibold tracking-tight text-foreground"
            >
              {rowTitle}
            </h2>
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            <span>{providerMeta?.name ?? "Provider unset"}</span>
            <span aria-hidden="true">·</span>
            <span>{modelMeta?.name ?? "Model unset"}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{volumeSummary}</span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onDuplicate}
            aria-label={`Duplicate ${rowTitle}`}
            className="min-h-10 px-3 sm:min-h-9"
          >
            <Copy className="size-3.5" aria-hidden="true" />
            <span>Duplicate</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRequestRemove}
            aria-label={`Remove ${rowTitle}`}
            className="min-h-10 px-3 text-muted-foreground hover:bg-destructive/10 hover:text-destructive sm:min-h-9"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span>Remove</span>
          </Button>
        </div>
      </div>

      {/* Form Body */}
      <div className="space-y-6 p-5 sm:p-6">
        {/* Group 1: Identity & Model */}
        <div className="grid gap-4 md:grid-cols-12">
          <div className="space-y-1.5 md:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor={`${baseId}-name`}
                className="text-sm font-medium text-foreground"
              >
                Workload name
              </label>
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.name`}
              render={({ field }) => (
                <Input
                  {...field}
                  id={`${baseId}-name`}
                  placeholder="e.g., Customer support chat"
                  autoComplete="off"
                  aria-invalid={Boolean(rowErrors?.name)}
                  aria-describedby={
                    rowErrors?.name ? `${baseId}-name-error` : undefined
                  }
                  className="h-11 bg-background sm:h-10"
                />
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-name-error`}
              message={rowErrors?.name?.message}
            />
          </div>

          <div className="space-y-1.5 md:col-span-3">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-provider`}
                className="text-sm font-medium text-foreground"
              >
                AI provider
              </label>
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.providerId`}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(nextValue) => {
                    if (nextValue === null) return;
                    const nextProviderId = nextValue as AIProviderId;
                    field.onChange(nextProviderId);
                    const nextModels = getModelsForProvider(nextProviderId);
                    const currentModelValid = nextModels.some(
                      (model) => model.id === watchedModelId,
                    );
                    if (!currentModelValid) {
                      setValue(
                        `workloads.${index}.modelId`,
                        getDefaultModelIdForProvider(nextProviderId),
                        { shouldValidate: true, shouldDirty: true },
                      );
                    }
                  }}
                >
                  <SelectTrigger
                    id={`${baseId}-provider`}
                    aria-invalid={Boolean(rowErrors?.providerId)}
                    aria-describedby={
                      rowErrors?.providerId
                        ? `${baseId}-provider-error`
                        : undefined
                    }
                    className="h-11 w-full bg-background sm:h-10"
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
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-provider-error`}
              message={rowErrors?.providerId?.message}
            />
          </div>

          <div className="space-y-1.5 md:col-span-4">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-model`}
                className="text-sm font-medium text-foreground"
              >
                Model
              </label>
              <FieldHelpTooltip
                label="Model"
                content="Models are filtered dynamically to match the selected AI provider using the Spendcy pricing catalogue."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.modelId`}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(nextValue) => {
                    if (nextValue === null) return;
                    field.onChange(nextValue);
                  }}
                  disabled={providerModels.length === 0}
                >
                  <SelectTrigger
                    id={`${baseId}-model`}
                    aria-invalid={Boolean(rowErrors?.modelId)}
                    aria-describedby={
                      rowErrors?.modelId ? `${baseId}-model-error` : undefined
                    }
                    className="h-11 w-full bg-background sm:h-10"
                  >
                    <SelectValue placeholder="Select model">
                      {(value: string | null) => {
                        if (!value) return "Select model";
                        const found = providerModels.find(
                          (model) => model.id === value,
                        );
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
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-model-error`}
              message={rowErrors?.modelId?.message}
            />
          </div>
        </div>

        {/* Group 2: Volume, Tokens & Requirements */}
        <div className="grid gap-4 border-t border-border/70 pt-6 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-volume`}
                className="text-sm font-medium text-foreground"
              >
                Monthly requests
              </label>
              <FieldHelpTooltip
                label="Monthly requests"
                content="Total API requests sent by this workload in a typical 30-day month. Must be a whole number of at least 1."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.monthlyRequestVolume`}
              render={({ field }) => (
                <Input
                  id={`${baseId}-volume`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={displayNumberValue(field.value)}
                  onChange={(event) =>
                    field.onChange(parseNumberInput(event.target.value))
                  }
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                  placeholder="10000"
                  aria-invalid={Boolean(rowErrors?.monthlyRequestVolume)}
                  aria-describedby={
                    rowErrors?.monthlyRequestVolume
                      ? `${baseId}-volume-error`
                      : undefined
                  }
                  className="h-11 bg-background font-mono tabular-nums sm:h-10"
                />
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-volume-error`}
              message={rowErrors?.monthlyRequestVolume?.message}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-input-tokens`}
                className="text-sm font-medium text-foreground"
              >
                Avg. input tokens
              </label>
              <FieldHelpTooltip
                label="Average input tokens"
                content="Average prompt size per request, including system instructions, tool schemas, retrieved context, and user messages."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.averageInputTokensPerRequest`}
              render={({ field }) => (
                <Input
                  id={`${baseId}-input-tokens`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  value={displayNumberValue(field.value)}
                  onChange={(event) =>
                    field.onChange(parseNumberInput(event.target.value))
                  }
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                  placeholder="1000"
                  aria-invalid={Boolean(rowErrors?.averageInputTokensPerRequest)}
                  aria-describedby={
                    rowErrors?.averageInputTokensPerRequest
                      ? `${baseId}-input-tokens-error`
                      : undefined
                  }
                  className="h-11 bg-background font-mono tabular-nums sm:h-10"
                />
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-input-tokens-error`}
              message={rowErrors?.averageInputTokensPerRequest?.message}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-output-tokens`}
                className="text-sm font-medium text-foreground"
              >
                Avg. output tokens
              </label>
              <FieldHelpTooltip
                label="Average output tokens"
                content="Average tokens generated by the model per request. Enter 0 if this workload produces no completion tokens."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.averageOutputTokensPerRequest`}
              render={({ field }) => (
                <Input
                  id={`${baseId}-output-tokens`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={displayNumberValue(field.value)}
                  onChange={(event) =>
                    field.onChange(parseNumberInput(event.target.value))
                  }
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                  placeholder="300"
                  aria-invalid={Boolean(rowErrors?.averageOutputTokensPerRequest)}
                  aria-describedby={
                    rowErrors?.averageOutputTokensPerRequest
                      ? `${baseId}-output-tokens-error`
                      : undefined
                  }
                  className="h-11 bg-background font-mono tabular-nums sm:h-10"
                />
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-output-tokens-error`}
              message={rowErrors?.averageOutputTokensPerRequest?.message}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-task-type`}
                className="text-sm font-medium text-foreground"
              >
                Task type
              </label>
              <FieldHelpTooltip
                label="Task type"
                content="Describes the primary job this workload performs so future evaluations apply task-relevant quality evidence."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.taskType`}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(nextValue) => {
                    if (nextValue === null) return;
                    field.onChange(nextValue);
                  }}
                >
                  <SelectTrigger
                    id={`${baseId}-task-type`}
                    aria-invalid={Boolean(rowErrors?.taskType)}
                    aria-describedby={
                      rowErrors?.taskType
                        ? `${baseId}-task-type-error`
                        : undefined
                    }
                    className="h-11 w-full bg-background sm:h-10"
                  >
                    <SelectValue placeholder="Select task">
                      {(value: string | null) =>
                        value
                          ? formatTaskTypeLabel(value as typeof field.value)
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
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-task-type-error`}
              message={rowErrors?.taskType?.message}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor={`${baseId}-quality`}
                className="text-sm font-medium text-foreground"
              >
                Quality target
              </label>
              <FieldHelpTooltip
                label="Quality target"
                content="Controls how strictly quality must be preserved: frontier-only, balanced good enough, or cheapest option that meets task requirements."
              />
            </div>
            <Controller
              control={control}
              name={`workloads.${index}.qualityRequirement`}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(nextValue) => {
                    if (nextValue === null) return;
                    field.onChange(nextValue);
                  }}
                >
                  <SelectTrigger
                    id={`${baseId}-quality`}
                    aria-invalid={Boolean(rowErrors?.qualityRequirement)}
                    aria-describedby={
                      rowErrors?.qualityRequirement
                        ? `${baseId}-quality-error`
                        : undefined
                    }
                    className="h-11 w-full bg-background sm:h-10"
                  >
                    <SelectValue placeholder="Select quality">
                      {(value: string | null) =>
                        value
                          ? formatQualityRequirementLabel(
                              value as typeof field.value,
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
              )}
            />
            <FieldErrorMessage
              id={`${baseId}-quality-error`}
              message={rowErrors?.qualityRequirement?.message}
            />
          </div>
        </div>

        {/* Group 3: Independent Flexibility Shares */}
        <div className="border-t border-border/70 pt-6">
          <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <h3 className="text-sm font-semibold text-foreground">
              Caching &amp; scheduling shares
            </h3>
            <p className="text-xs text-muted-foreground">
              Each percentage is independent (0–100 integer) and does not need to
              sum to 100%.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor={`${baseId}-prefix-share`}
                  className="text-sm font-medium text-foreground"
                >
                  Repeated input prefix (%)
                </label>
                <FieldHelpTooltip
                  label="Repeated input prefix percentage"
                  content="Share of input tokens that stay identical across requests (such as system prompts, schemas, or shared documents) and could be reused with prompt caching."
                />
              </div>
              <div className="relative">
                <Controller
                  control={control}
                  name={`workloads.${index}.repeatedInputPrefixSharePercent`}
                  render={({ field }) => (
                    <Input
                      id={`${baseId}-prefix-share`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      step={1}
                      value={displayNumberValue(field.value)}
                      onChange={(event) =>
                        field.onChange(parseNumberInput(event.target.value))
                      }
                      onBlur={field.onBlur}
                      name={field.name}
                      ref={field.ref}
                      placeholder="0"
                      aria-invalid={Boolean(
                        rowErrors?.repeatedInputPrefixSharePercent,
                      )}
                      aria-describedby={
                        rowErrors?.repeatedInputPrefixSharePercent
                          ? `${baseId}-prefix-share-error`
                          : undefined
                      }
                      className="h-11 bg-background pr-8 font-mono tabular-nums sm:h-10"
                    />
                  )}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
                >
                  %
                </span>
              </div>
              <FieldErrorMessage
                id={`${baseId}-prefix-share-error`}
                message={rowErrors?.repeatedInputPrefixSharePercent?.message}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor={`${baseId}-batch-share`}
                  className="text-sm font-medium text-foreground"
                >
                  Batch-eligible requests (%)
                </label>
                <FieldHelpTooltip
                  label="Batch-eligible requests percentage"
                  content="Share of monthly requests that are compatible with provider asynchronous batch APIs (input format, endpoints, and workflow constraints). Tracked separately from 24-hour wait tolerance."
                />
              </div>
              <div className="relative">
                <Controller
                  control={control}
                  name={`workloads.${index}.batchEligibleSharePercent`}
                  render={({ field }) => (
                    <Input
                      id={`${baseId}-batch-share`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      step={1}
                      value={displayNumberValue(field.value)}
                      onChange={(event) =>
                        field.onChange(parseNumberInput(event.target.value))
                      }
                      onBlur={field.onBlur}
                      name={field.name}
                      ref={field.ref}
                      placeholder="0"
                      aria-invalid={Boolean(rowErrors?.batchEligibleSharePercent)}
                      aria-describedby={
                        rowErrors?.batchEligibleSharePercent
                          ? `${baseId}-batch-share-error`
                          : undefined
                      }
                      className="h-11 bg-background pr-8 font-mono tabular-nums sm:h-10"
                    />
                  )}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
                >
                  %
                </span>
              </div>
              <FieldErrorMessage
                id={`${baseId}-batch-share-error`}
                message={rowErrors?.batchEligibleSharePercent?.message}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor={`${baseId}-wait24h-share`}
                  className="text-sm font-medium text-foreground"
                >
                  Can wait up to 24h (%)
                </label>
                <FieldHelpTooltip
                  label="Can wait up to 24 hours percentage"
                  content="Share of monthly requests whose latency tolerance allows waiting up to 24 hours for a response. Independent from batch-API eligibility; neither value is derived from the other."
                />
              </div>
              <div className="relative">
                <Controller
                  control={control}
                  name={`workloads.${index}.canWaitUpTo24hSharePercent`}
                  render={({ field }) => (
                    <Input
                      id={`${baseId}-wait24h-share`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      step={1}
                      value={displayNumberValue(field.value ?? 0)}
                      onChange={(event) =>
                        field.onChange(parseNumberInput(event.target.value))
                      }
                      onBlur={field.onBlur}
                      name={field.name}
                      ref={field.ref}
                      placeholder="0"
                      aria-invalid={Boolean(
                        rowErrors?.canWaitUpTo24hSharePercent,
                      )}
                      aria-describedby={
                        rowErrors?.canWaitUpTo24hSharePercent
                          ? `${baseId}-wait24h-share-error`
                          : undefined
                      }
                      className="h-11 bg-background pr-8 font-mono tabular-nums sm:h-10"
                    />
                  )}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground"
                >
                  %
                </span>
              </div>
              <FieldErrorMessage
                id={`${baseId}-wait24h-share-error`}
                message={rowErrors?.canWaitUpTo24hSharePercent?.message}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
