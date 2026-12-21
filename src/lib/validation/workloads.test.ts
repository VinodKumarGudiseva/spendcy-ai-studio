import { describe, expect, it } from "vitest";
import type { WorkloadLine } from "@/lib/domain/types";
import {
  WorkloadCollectionSchema,
  WorkloadInputSchema,
  WorkloadLineSchema,
  type WorkloadLineInput,
} from "@/lib/validation/workloads";
import { C4AllocationWorkloadSchema } from "@/lib/cost-engine/c4/schemas";
import { calculateBaselineCost } from "@/lib/cost-engine/baseline";

function legacyWorkloadWithout24hWait(
  overrides: Partial<Omit<WorkloadLine, "canWaitUpTo24hSharePercent">> = {},
) {
  return {
    id: "w-legacy",
    name: "Legacy workload",
    providerId: "openai" as const,
    modelId: "gpt-6.3-astra",
    monthlyRequestVolume: 100_000,
    averageInputTokensPerRequest: 1_500,
    averageOutputTokensPerRequest: 300,
    taskType: "chat" as const,
    qualityRequirement: "good_enough" as const,
    repeatedInputPrefixSharePercent: 40,
    batchEligibleSharePercent: 25,
    ...overrides,
  };
}

describe("WorkloadLineSchema canWaitUpTo24hSharePercent", () => {
  it("accepts 0", () => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait(),
      canWaitUpTo24hSharePercent: 0,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.canWaitUpTo24hSharePercent).toBe(0);
  });

  it("accepts 100", () => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait(),
      canWaitUpTo24hSharePercent: 100,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.canWaitUpTo24hSharePercent).toBe(100);
  });

  it("accepts an intermediate integer percentage", () => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait(),
      canWaitUpTo24hSharePercent: 37,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.canWaitUpTo24hSharePercent).toBe(37);
  });

  it.each([-1, -50])("rejects negative value %d", (value) => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait(),
      canWaitUpTo24hSharePercent: value,
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(
      result.error.issues.some((issue) =>
        issue.path.includes("canWaitUpTo24hSharePercent"),
      ),
    ).toBe(true);
  });

  it.each([101, 250])("rejects value above 100 (%d)", (value) => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait(),
      canWaitUpTo24hSharePercent: value,
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(
      result.error.issues.some((issue) =>
        issue.path.includes("canWaitUpTo24hSharePercent"),
      ),
    ).toBe(true);
  });

  it.each([12.5, Number.NaN, Number.POSITIVE_INFINITY, "50", null])(
    "rejects invalid non-integer or non-number value (%s)",
    (value) => {
      const result = WorkloadLineSchema.safeParse({
        ...legacyWorkloadWithout24hWait(),
        canWaitUpTo24hSharePercent: value,
      });
      expect(result.success).toBe(false);
      if (result.success) return;
      expect(
        result.error.issues.some((issue) =>
          issue.path.includes("canWaitUpTo24hSharePercent"),
        ),
      ).toBe(true);
    },
  );

  it("defaults to 0 when omitted for backward compatibility", () => {
    const legacy = legacyWorkloadWithout24hWait({ batchEligibleSharePercent: 60 });
    const result = WorkloadLineSchema.safeParse(legacy);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const parsed: WorkloadLineInput = result.data;
    expect(parsed.canWaitUpTo24hSharePercent).toBe(0);
    expect(parsed.batchEligibleSharePercent).toBe(60);
  });

  it("defaults to 0 when explicitly undefined", () => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait({ batchEligibleSharePercent: 45 }),
      canWaitUpTo24hSharePercent: undefined,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.canWaitUpTo24hSharePercent).toBe(0);
    expect(result.data.batchEligibleSharePercent).toBe(45);
  });

  it("keeps canWaitUpTo24hSharePercent distinct from batchEligibleSharePercent", () => {
    const result = WorkloadLineSchema.safeParse({
      ...legacyWorkloadWithout24hWait({ batchEligibleSharePercent: 20 }),
      canWaitUpTo24hSharePercent: 85,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.batchEligibleSharePercent).toBe(20);
    expect(result.data.canWaitUpTo24hSharePercent).toBe(85);
    expect(result.data.canWaitUpTo24hSharePercent).not.toBe(
      result.data.batchEligibleSharePercent,
    );
  });

  it("propagates validation and default to collection, input, and C4 allocation schemas", () => {
    const legacy = legacyWorkloadWithout24hWait();
    const explicit = { ...legacy, id: "w-explicit", canWaitUpTo24hSharePercent: 65 };

    const collectionResult = WorkloadCollectionSchema.safeParse([legacy, explicit]);
    expect(collectionResult.success).toBe(true);
    if (collectionResult.success) {
      expect(collectionResult.data[0].canWaitUpTo24hSharePercent).toBe(0);
      expect(collectionResult.data[1].canWaitUpTo24hSharePercent).toBe(65);
    }

    const inputResult = WorkloadInputSchema.safeParse({ workloads: [legacy, explicit] });
    expect(inputResult.success).toBe(true);
    if (inputResult.success) {
      expect(inputResult.data.workloads[0].canWaitUpTo24hSharePercent).toBe(0);
      expect(inputResult.data.workloads[1].canWaitUpTo24hSharePercent).toBe(65);
    }

    const c4Result = C4AllocationWorkloadSchema.safeParse(legacy);
    expect(c4Result.success).toBe(true);
    if (c4Result.success) {
      expect(c4Result.data.canWaitUpTo24hSharePercent).toBe(0);
    }
  });

  it("keeps baseline cost calculation compatible with omitted and explicit values", () => {
    const omitted: WorkloadLine = legacyWorkloadWithout24hWait();
    const explicit: WorkloadLine = {
      ...legacyWorkloadWithout24hWait({ id: "w-explicit" }),
      canWaitUpTo24hSharePercent: 75,
    };

    const omittedResult = calculateBaselineCost({ workloads: [omitted] });
    const explicitResult = calculateBaselineCost({ workloads: [explicit] });

    expect(omittedResult.status).toBe("success");
    expect(explicitResult.status).toBe("success");
    if (omittedResult.status !== "success" || explicitResult.status !== "success") return;

    expect(explicitResult.data.monthlyCostCents).toBe(
      omittedResult.data.monthlyCostCents,
    );
  });
});
