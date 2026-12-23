"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import {
  prepareWorkloadsForImport,
  type AiReviewWorkloadDraft,
  type WorkloadImportResult,
} from "@/lib/ai/intake-client";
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
export type WorkloadDraftImporter = (
  drafts: ReadonlyArray<AiReviewWorkloadDraft>,
) => WorkloadImportResult;

interface WorkloadBuilderProps {
  onRegisterImporter?: (importer: WorkloadDraftImporter | null) => void;
  onWorkloadCountChange?: (count: number) => void;
}
export function WorkloadBuilder({
  onRegisterImporter,
  onWorkloadCountChange,
}: WorkloadBuilderProps) {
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
  const [isCloudReady, setIsCloudReady] = useState(false);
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
    clearErrors,
    formState: { errors, submitCount },
  } = form;

  const { fields, append, insert, remove } = useFieldArray({
    control,
    name: "workloads",
  });

  const watchedWorkloads = useWatch({ control, name: "workloads" });
  const importWorkloadDrafts = useCallback(
  (drafts: ReadonlyArray<AiReviewWorkloadDraft>): WorkloadImportResult => {
    const existingWorkloads = getValues("workloads") ?? [];

    const preparation = prepareWorkloadsForImport({
      drafts,
      existingWorkloads,
    });

    if (preparation.imported.length > 0) {
      preparation.imported.forEach((workload) => {
        append(workload);
      });

      clearErrors("workloads");
      setValidatedData(null);

      toast.success(
        `Imported ${preparation.imported.length} ${
          preparation.imported.length === 1 ? "workload" : "workloads"
        } into the workload builder.`,
      );
    }

    if (preparation.rejected.length > 0) {
      toast.warning(
        `${preparation.rejected.length} selected ${
          preparation.rejected.length === 1 ? "workload was" : "workloads were"
        } not imported. Review the reported issues.`,
      );
    }

    return {
      importedCount: preparation.imported.length,
      importedIds: preparation.imported.map((workload) => workload.id),
      rejected: preparation.rejected,
    };
  },
  [append, clearErrors, getValues],
);
  useEffect(() => {
  onRegisterImporter?.(importWorkloadDrafts);

  return () => {
    onRegisterImporter?.(null);
  };
}, [onRegisterImporter, importWorkloadDrafts]);

useEffect(() => {
  onWorkloadCountChange?.(watchedWorkloads?.length ?? 0);
}, [watchedWorkloads, onWorkloadCountChange]);
  const lastSavedJsonRef = useRef<string | null>(null);
  const cloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cloudSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const cloudSaveGenerationRef = useRef(0);
  // Restore the newest available draft before enabling auto-save.
useEffect(() => {
  if (!isHydrated || hasRestoredRef.current) return;

  let cancelled = false;

  async function restoreDrafts() {
    const localDraft = loadWorkloadDraft();

    try {
      const response = await fetch("/api/workloads/draft", {
        method: "GET",
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error("Could not load your cloud draft.");
      }

      const cloudDraft: {
        workloads: WorkloadFormInputValues["workloads"] | null;
        updatedAt: string | null;
      } = await response.json();

      if (cancelled) return;

      const localUpdatedAt =
        localDraft.status === "loaded"
          ? Date.parse(localDraft.updatedAt)
          : 0;

      const cloudUpdatedAt = cloudDraft.updatedAt
        ? Date.parse(cloudDraft.updatedAt)
        : 0;

      if (
        localDraft.status === "loaded" &&
        localUpdatedAt > cloudUpdatedAt
      ) {
        reset({ workloads: localDraft.workloads });
        lastSavedJsonRef.current = JSON.stringify(localDraft.workloads);
        setSaveLabel("Local draft — syncing");
      } else if (cloudDraft.workloads) {
        reset({ workloads: cloudDraft.workloads });
        lastSavedJsonRef.current = JSON.stringify(cloudDraft.workloads);

        saveWorkloadDraft(
          cloudDraft.workloads as WorkloadFormOutputValues["workloads"],
        );

        setSaveLabel("Saved to cloud");
      } else if (localDraft.status === "loaded") {
        reset({ workloads: localDraft.workloads });
        lastSavedJsonRef.current = JSON.stringify(localDraft.workloads);
        setSaveLabel("Local draft — syncing");
      } else {
        lastSavedJsonRef.current = JSON.stringify([]);
        setSaveLabel("Saved to cloud");
      }

      if (localDraft.status === "invalid") {
        toast.warning(localDraft.message);
      }

      if (localDraft.status === "loaded" && localDraft.migratedMissingWaitShare) {
        toast.info(
          "Updated your saved draft: requests that can wait up to 24h defaulted to 0%.",
        );
      }

      setStorageWarning(null);
      setIsCloudReady(true);
    } catch {
      if (cancelled) return;

      if (localDraft.status === "loaded") {
        reset({ workloads: localDraft.workloads });
        lastSavedJsonRef.current = JSON.stringify(localDraft.workloads);
        setSaveLabel("Offline — saved locally");
      } else {
        lastSavedJsonRef.current = JSON.stringify([]);
        setSaveLabel("Offline — local recovery ready");
      }

      setStorageWarning("Cloud draft unavailable. Your browser draft is still available.");
      setIsCloudReady(true);
    }

    hasRestoredRef.current = true;
  }

  void restoreDrafts();

  return () => {
    cancelled = true;
  };
}, [isHydrated, reset]);
  // Persist locally immediately, then sync the latest draft to the cloud.
  useEffect(() => {
    if (!isHydrated || !hasRestoredRef.current || !isCloudReady) return;

    const currentRows = (watchedWorkloads ?? []).map((row) => ({
      ...row,
      canWaitUpTo24hSharePercent: row.canWaitUpTo24hSharePercent ?? 0,
    })) as WorkloadFormOutputValues["workloads"];

    const serialized = JSON.stringify(currentRows);
    if (serialized === lastSavedJsonRef.current) return;
    lastSavedJsonRef.current = serialized;

    const localResult = saveWorkloadDraft(currentRows);

    if (!localResult.ok) {
      queueMicrotask(() => {
        setStorageWarning(localResult.message);
        setSaveLabel("Not saved");
      });
      return;
    }

    queueMicrotask(() => {
      setStorageWarning(null);
      setSaveLabel("Saving to cloud…");
      setValidatedData(null);
    });

    if (cloudSaveTimerRef.current) {
      clearTimeout(cloudSaveTimerRef.current);
    }

    const generation = cloudSaveGenerationRef.current;

    cloudSaveTimerRef.current = setTimeout(() => {
      cloudSaveQueueRef.current = cloudSaveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (generation !== cloudSaveGenerationRef.current) return;

          try {
            const response = await fetch("/api/workloads/draft", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ workloads: currentRows }),
            });

            if (!response.ok) {
              throw new Error("Cloud save failed.");
            }

            if (generation === cloudSaveGenerationRef.current) {
              setStorageWarning(null);
              setSaveLabel("Saved to cloud");
            }
          } catch {
            if (generation === cloudSaveGenerationRef.current) {
              setStorageWarning(
                "Cloud sync unavailable. Your latest draft is saved in this browser.",
              );
              setSaveLabel("Offline — saved locally");
            }
          } finally {
            if (generation === cloudSaveGenerationRef.current) {

            }
          }
        });
    }, 800);

    return () => {
      if (cloudSaveTimerRef.current) {
        clearTimeout(cloudSaveTimerRef.current);
      }
    };
  }, [isHydrated, isCloudReady, watchedWorkloads]);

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


  async function handleConfirmClearAll() {
    cloudSaveGenerationRef.current += 1;

    if (cloudSaveTimerRef.current) {
      clearTimeout(cloudSaveTimerRef.current);
      cloudSaveTimerRef.current = null;
    }

    lastSavedJsonRef.current = JSON.stringify([]);
    reset({ workloads: [] });
    clearWorkloadDraft();

    setConfirmClearAllOpen(false);
    setValidatedData(null);
    setStorageWarning(null);
    setSaveLabel("Clearing cloud draft…");

    const generation = cloudSaveGenerationRef.current;

    cloudSaveQueueRef.current = cloudSaveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        if (generation !== cloudSaveGenerationRef.current) return;

        try {
          const response = await fetch("/api/workloads/draft", {
            method: "DELETE",
          });

          if (!response.ok) {
            throw new Error("Cloud draft deletion failed.");
          }

          if (generation === cloudSaveGenerationRef.current) {
            setSaveLabel("Saved to cloud");
            setStorageWarning(null);
          }
        } catch {
          if (generation === cloudSaveGenerationRef.current) {
            setSaveLabel("Cloud clear failed");
            setStorageWarning(
              "The browser draft was cleared, but the cloud draft could not be deleted.",
            );
          }
        }
      });

    toast.success("Cleared all workloads.");
  }
  function onValidSubmit(data: WorkloadFormOutputValues) {
    const saveResult = saveWorkloadDraft(data.workloads);

    if (!saveResult.ok) {
      setStorageWarning(saveResult.message);
      setSaveLabel("Not saved");
      return;
    }

    setValidatedData(data);
    toast.success(
      `${data.workloads.length} ${
        data.workloads.length === 1 ? "workload" : "workloads"
      } validated successfully.`,
    );

    window.requestAnimationFrame(() => {
      summaryRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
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
                  Validated with Spendcy&apos;s workload schema. Drafts sync securely to
                  the cloud, with browser storage available for recovery. No account or
                  API keys required.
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
              and clears your saved browser and cloud drafts.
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
