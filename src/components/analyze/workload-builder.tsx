"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ArrowRight,
  Layers,
  Plus,
  RotateCcw,
} from "lucide-react";
import { toast } from "sonner";
import { WorkloadInputSchema } from "@/lib/validation/workloads";
import {
  createDefaultWorkload,
  duplicateWorkload,
} from "@/lib/workloads/catalog";
import {
  clearWorkloadDraft,
  loadWorkloadDraft,
  saveWorkloadDraft,
} from "@/lib/workloads/storage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  WorkloadRowCard,
  type WorkloadFormInputValues,
  type WorkloadFormOutputValues,
} from "@/components/analyze/workload-row-card";
import { ValidatedSummary } from "@/components/analyze/validated-summary";

const numberFormatter = new Intl.NumberFormat("en-US");

function subscribeNoop() {
  return () => {};
}

function getClientSnapshot() {
  return true;
}

function getServerSnapshot() {
  return false;
}

function countFieldErrors(errors: unknown): number {
  if (!errors || typeof errors !== "object") return 0;
  if ("message" in errors && typeof errors.message === "string") {
    return 1;
  }
  return Object.values(errors).reduce<number>(
    (total, entry) => total + countFieldErrors(entry),
    0,
  );
}

function BuilderSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading workload builder">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-10 w-36" />
      </div>
      <div className="rounded-xl border border-border bg-card p-6">
        <div className="flex items-center justify-between border-b border-border pb-4">
          <div className="space-y-2">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-4 w-60" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-9 w-20" />
          </div>
        </div>
        <div className="mt-6 grid gap-4 md:grid-cols-12">
          <Skeleton className="h-10 md:col-span-5" />
          <Skeleton className="h-10 md:col-span-3" />
          <Skeleton className="h-10 md:col-span-4" />
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      </div>
    </div>
  );
}

export function WorkloadBuilder() {
  const isHydrated = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot,
  );
  const hasRestoredRef = useRef(false);
  const summaryRef = useRef<HTMLDivElement | null>(null);

  const [pendingRemoveIndex, setPendingRemoveIndex] = useState<number | null>(
    null,
  );
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);
  const [validatedData, setValidatedData] =
    useState<WorkloadFormOutputValues | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [saveLabel, setSaveLabel] = useState<string>("Saved locally");

  const form = useForm<
    WorkloadFormInputValues,
    unknown,
    WorkloadFormOutputValues
  >({
    resolver: zodResolver(WorkloadInputSchema),
    defaultValues: { workloads: [] },
    mode: "onBlur",
    reValidateMode: "onChange",
  });

  const {
    control,
    handleSubmit,
    reset,
    getValues,
    setValue,
    formState: { errors, submitCount },
  } = form;

  const { fields, append, insert, remove } = useFieldArray({
    control,
    name: "workloads",
  });

  const watchedWorkloads = useWatch({ control, name: "workloads" });

  const lastSavedJsonRef = useRef<string | null>(null);

  // Restore saved local draft once on client mount before enabling auto-save.
  useEffect(() => {
    if (!isHydrated || hasRestoredRef.current) return;
    hasRestoredRef.current = true;

    const draft = loadWorkloadDraft();
    if (draft.status === "loaded") {
      lastSavedJsonRef.current = JSON.stringify(draft.workloads);
      reset({ workloads: draft.workloads });
      if (draft.migratedMissingWaitShare) {
        toast.info(
          "Updated your saved draft: requests that can wait up to 24h defaulted to 0%.",
        );
      }
    } else if (draft.status === "invalid") {
      lastSavedJsonRef.current = JSON.stringify([]);
      toast.warning(draft.message);
    } else {
      lastSavedJsonRef.current = JSON.stringify([]);
    }
  }, [isHydrated, reset]);

  // Persist every form update to localStorage after initial restoration.
  useEffect(() => {
    if (!isHydrated || !hasRestoredRef.current) return;

    const currentRows = (watchedWorkloads ?? []).map((row) => ({
      ...row,
      canWaitUpTo24hSharePercent: row.canWaitUpTo24hSharePercent ?? 0,
    })) as WorkloadFormOutputValues["workloads"];
    const serialized = JSON.stringify(currentRows);
    if (serialized === lastSavedJsonRef.current) return;
    lastSavedJsonRef.current = serialized;

    const saveResult = saveWorkloadDraft(currentRows);
    queueMicrotask(() => {
      if (saveResult.ok) {
        setStorageWarning(null);
        setSaveLabel("Saved locally");
      } else {
        setStorageWarning(saveResult.message);
        setSaveLabel("Not saved");
      }
      setValidatedData(null);
    });
  }, [isHydrated, watchedWorkloads]);

  function handleAddWorkload() {
    const currentRows = getValues("workloads") ?? [];
    const nextRow = createDefaultWorkload(currentRows);
    append(nextRow);
    setValidatedData(null);
  }

  function handleDuplicateWorkload(index: number) {
    const currentRows = getValues("workloads") ?? [];
    const source = currentRows[index];
    if (!source) return;
    const copy = duplicateWorkload(source, currentRows);
    insert(index + 1, copy);
    setValidatedData(null);
    toast.success(`Duplicated "${source.name.trim() || "Untitled workload"}".`);
  }

  function handleConfirmRemove() {
    if (pendingRemoveIndex === null) return;
    const currentRows = getValues("workloads") ?? [];
    const targetName =
      currentRows[pendingRemoveIndex]?.name?.trim() || "Untitled workload";
    remove(pendingRemoveIndex);
    setPendingRemoveIndex(null);
    setValidatedData(null);
    toast.success(`Removed "${targetName}".`);
  }

  function handleConfirmClearAll() {
    lastSavedJsonRef.current = JSON.stringify([]);
    reset({ workloads: [] });
    clearWorkloadDraft();
    setConfirmClearAllOpen(false);
    setValidatedData(null);
    setStorageWarning(null);
    setSaveLabel("Saved locally");
    toast.success("Cleared all workloads.");
  }

  function onValidSubmit(data: WorkloadFormOutputValues) {
    lastSavedJsonRef.current = JSON.stringify(data.workloads);
    const saveResult = saveWorkloadDraft(data.workloads);
    if (saveResult.ok) {
      setStorageWarning(null);
      setSaveLabel("Saved locally");
    } else {
      setStorageWarning(saveResult.message);
      setSaveLabel("Not saved");
    }

    setValidatedData(data);
    toast.success(
      `${data.workloads.length} ${data.workloads.length === 1 ? "workload" : "workloads"} validated and saved locally.`,
    );

    window.requestAnimationFrame(() => {
      summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function onInvalidSubmit() {
    setValidatedData(null);
    toast.error("Please fix the highlighted fields before continuing.");
  }

  if (!isHydrated) {
    return <BuilderSkeleton />;
  }

  const safeRows = watchedWorkloads ?? [];
  const totalRequests = safeRows.reduce((sum, row) => {
    const volume = row?.monthlyRequestVolume;
    return typeof volume === "number" && Number.isFinite(volume) && volume > 0
      ? sum + volume
      : sum;
  }, 0);

  const totalErrorCount = countFieldErrors(errors);
  const collectionRootMessage =
    typeof errors.workloads?.message === "string"
      ? errors.workloads.message
      : typeof errors.workloads?.root?.message === "string"
        ? errors.workloads.root.message
        : undefined;

  const pendingRemoveName =
    pendingRemoveIndex !== null
      ? safeRows[pendingRemoveIndex]?.name?.trim() ||
        `Workload ${pendingRemoveIndex + 1}`
      : "";

  return (
    <div className="space-y-8">
      {/* Toolbar Summary */}
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span>
              <span className="font-mono font-medium text-foreground tabular-nums">
                {fields.length}
              </span>{" "}
              {fields.length === 1 ? "workload" : "workloads"}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <span className="font-mono font-medium text-foreground tabular-nums">
                {numberFormatter.format(totalRequests)}
              </span>{" "}
              requests / month
            </span>
            <span aria-hidden="true">·</span>
            <span>{saveLabel}</span>
          </p>
          {storageWarning ? (
            <p className="flex items-center gap-1.5 text-xs text-destructive">
              <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{storageWarning}</span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {fields.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmClearAllOpen(true)}
              className="min-h-10 px-3 text-muted-foreground hover:text-destructive sm:min-h-9"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>Clear all</span>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={handleAddWorkload}
            className="min-h-11 px-4 sm:min-h-9"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Add workload</span>
          </Button>
        </div>
      </div>

      {/* Form */}
      <form
        onSubmit={(event) => {
          void handleSubmit(onValidSubmit, onInvalidSubmit)(event);
        }}
        noValidate
        className="space-y-6"
      >
        {fields.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card px-6 py-16 text-center">
            <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <Layers className="size-6" aria-hidden="true" />
            </div>
            <h2 className="mt-5 text-lg font-semibold tracking-tight text-foreground">
              No workloads added yet
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              Add each AI workload you run—such as support chat, summarization,
              or document extraction—including provider, model, token volume,
              and scheduling flexibility.
            </p>
            <div className="mt-7 flex justify-center">
              <Button
                type="button"
                onClick={handleAddWorkload}
                className="min-h-11 px-6 sm:min-h-10"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>Add first workload</span>
              </Button>
            </div>
            {submitCount > 0 && collectionRootMessage ? (
              <p
                role="alert"
                className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-destructive"
              >
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>{collectionRootMessage}</span>
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-5">
            {fields.map((field, index) => (
              <WorkloadRowCard
                key={field.id}
                index={index}
                control={control}
                errors={errors.workloads}
                setValue={setValue}
                onDuplicate={() => handleDuplicateWorkload(index)}
                onRequestRemove={() => setPendingRemoveIndex(index)}
              />
            ))}
          </div>
        )}

        {/* Bottom Action Bar */}
        {fields.length > 0 ? (
          <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <div className="space-y-1">
              <Button
                type="button"
                variant="outline"
                onClick={handleAddWorkload}
                className="min-h-11 px-4 sm:min-h-10"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>Add another workload</span>
              </Button>
              {submitCount > 0 && totalErrorCount > 0 ? (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 pt-1 text-xs font-medium text-destructive"
                >
                  <AlertCircle
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {collectionRootMessage ??
                      `${totalErrorCount} ${totalErrorCount === 1 ? "field needs" : "fields need"} attention before continuing.`}
                  </span>
                </p>
              ) : (
                <p className="pt-1 text-xs text-muted-foreground">
                  Validated with Spendcy&apos;s workload schema and stored in
                  your browser. No account or API keys required.
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="min-h-11 w-full px-6 font-semibold sm:min-h-10 sm:w-auto"
            >
              <span>Validate &amp; continue</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </form>

      {/* Validated Output Summary */}
      {validatedData ? (
        <div ref={summaryRef} className="scroll-mt-8">
          <ValidatedSummary
            data={validatedData}
            onDismiss={() => setValidatedData(null)}
          />
        </div>
      ) : null}

      {/* Confirm Remove Single Workload */}
      <Dialog
        open={pendingRemoveIndex !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRemoveIndex(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove workload?</DialogTitle>
            <DialogDescription>
              This will permanently remove &ldquo;{pendingRemoveName}&rdquo;
              from your local draft.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingRemoveIndex(null)}
              className="min-h-10"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmRemove}
              className="min-h-10"
            >
              Remove workload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Clear All Workloads */}
      <Dialog open={confirmClearAllOpen} onOpenChange={setConfirmClearAllOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Clear all workloads?</DialogTitle>
            <DialogDescription>
              This removes all{" "}
              <span className="font-mono tabular-nums">{fields.length}</span>{" "}
              {fields.length === 1 ? "workload" : "workloads"} from this page
              and clears your saved browser draft.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmClearAllOpen(false)}
              className="min-h-10"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmClearAll}
              className="min-h-10"
            >
              Clear all
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
