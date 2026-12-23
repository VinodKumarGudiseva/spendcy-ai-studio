"use client";

import { useCallback, useRef, useState } from "react";
import type {
  AiReviewWorkloadDraft,
  WorkloadImportResult,
} from "@/lib/ai/intake-client";
import { AiWorkloadIntake } from "@/components/analyze/ai-workload-intake";
import {
  WorkloadBuilder,
  type WorkloadDraftImporter,
} from "@/components/analyze/workload-builder";

export function AnalyzeWorkspace() {
  const importerRef = useRef<WorkloadDraftImporter | null>(null);
  const [existingWorkloadCount, setExistingWorkloadCount] = useState(0);

  const handleRegisterImporter = useCallback(
    (importer: WorkloadDraftImporter | null) => {
      importerRef.current = importer;
    },
    [],
  );

  const handleImportWorkloads = useCallback(
    (drafts: ReadonlyArray<AiReviewWorkloadDraft>): WorkloadImportResult => {
      if (!importerRef.current) {
        return {
          importedCount: 0,
          importedIds: [],
          rejected: drafts
            .filter((draft) => draft.selected)
            .map((draft) => ({
              draftId: draft.draftId,
              name: draft.values.name.trim() || "Untitled workload",
              reasons: [
                "The workload builder is still loading. Please try importing again in a moment.",
              ],
            })),
        };
      }
      return importerRef.current(drafts);
    },
    [],
  );

  return (
    <>
      <AiWorkloadIntake
        existingWorkloadCount={existingWorkloadCount}
        onImportWorkloads={handleImportWorkloads}
      />
      <WorkloadBuilder
        onRegisterImporter={handleRegisterImporter}
        onWorkloadCountChange={setExistingWorkloadCount}
      />
    </>
  );
}
