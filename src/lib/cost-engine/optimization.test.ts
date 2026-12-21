import { describe, expect, it } from "vitest";
import type { AIProviderId, QualityRequirement, TaskType, WorkloadLine } from "@/lib/domain/types";
import {
  METERLINE_DISCOUNT_PERCENT,
  calculateMeterlineDiscountCents,
  formatUsdFromCents,
  optimizeWorkloads,
  type OptimizationC2Context,
  type OptimizationPipelineInput,
  type OptimizationPipelineResult,
  type OptimizationSavingsBreakdown,
} from "@/lib/cost-engine";
import type {
  DowngradeModelMetadataRecord,
  TaskCapabilityEvidence,
  TaskQualityEvidence,
} from "@/lib/cost-engine/c2/types";
import type { C4CacheForecastProfile } from "@/lib/cost-engine/c4/types";

const AS_OF = "2026-12-20";
const C2_FRESHNESS = { evaluationMaxAgeDays: 90, verificationMaxAgeDays: 30 };
const C4_FRESHNESS = { verificationMaxAgeDays: 30 };

function workload(overrides: Partial<WorkloadLine> = {}): WorkloadLine {
  return {
    id: "w-1",
    name: "Support Assistant",
    providerId: "anthropic",
    modelId: "claude-fable-5-2",
    monthlyRequestVolume: 1000,
    averageInputTokensPerRequest: 1000,
    averageOutputTokensPerRequest: 1000,
    taskType: "chat",
    qualityRequirement: "good_enough",
    repeatedInputPrefixSharePercent: 0,
    batchEligibleSharePercent: 0,
    canWaitUpTo24hSharePercent: 0,
    ...overrides,
  };
}

function makeMetadata(
  providerId: AIProviderId,
  modelId: string,
  overrides: Partial<DowngradeModelMetadataRecord> = {},
): DowngradeModelMetadataRecord {
  return {
    providerId,
    modelId,
    modelVersion: "v1",
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 64_000,
    metadataSourceUrl: "https://platform.claude.com/docs/en/about-claude/models",
    verificationDate: "2026-12-19",
    reviewer: "spendcy-eval",
    ...overrides,
  };
}

function makeCapability(
  providerId: AIProviderId,
  modelId: string,
  taskType: TaskType = "chat",
  overrides: Partial<TaskCapabilityEvidence> = {},
): TaskCapabilityEvidence {
  return {
    evidenceId: `cap-${providerId}-${modelId}-${taskType}`,
    providerId,
    modelId,
    modelVersion: "v1",
    taskType,
    status: "verified",
    sourceUrl: "https://platform.claude.com/docs/en/about-claude/models",
    verificationDate: "2026-12-19",
    reviewer: "spendcy-eval",
    taskCapabilitySupported: true,
    limitations: [],
    ...overrides,
  };
}

function makeQuality(
  providerId: AIProviderId,
  modelId: string,
  taskType: TaskType = "chat",
  supported: readonly QualityRequirement[] = ["good_enough", "cheapest_that_works"],
  overrides: Partial<TaskQualityEvidence> = {},
): TaskQualityEvidence {
  return {
    evidenceId: `qual-${providerId}-${modelId}-${taskType}`,
    providerId,
    modelId,
    modelVersion: "v1",
    taskType,
    status: "verified",
    sourceKind: "reproducible_internal_eval",
    benchmarkOrEvaluationName: "spendcy-suite",
    datasetName: "chat-eval",
    datasetVersion: "1.0.0",
    methodology: "blind rubric scoring",
    harnessName: "spendcy-harness",
    harnessVersion: "1.0.0",
    metricName: "pass_rate",
    measuredScore: "0.94",
    acceptanceThreshold: "0.90",
    thresholdDirection: "higher",
    sourceUrl: "https://platform.claude.com/docs/en/about-claude/models",
    evaluationDate: "2026-12-18",
    verificationDate: "2026-12-19",
    reviewer: "spendcy-eval",
    limitations: [],
    qualityRequirementsSupported: supported,
    ...overrides,
  };
}

function makeC2Context(options: {
  metadata?: readonly DowngradeModelMetadataRecord[];
  capabilities?: readonly TaskCapabilityEvidence[];
  quality?: readonly TaskQualityEvidence[];
  asOfDate?: string;
  freshnessPolicy?: { evaluationMaxAgeDays: number; verificationMaxAgeDays: number };
} = {}): OptimizationC2Context {
  const metadata = options.metadata ?? [
    makeMetadata("anthropic", "claude-sonnet-5-5"),
    makeMetadata("google-gemini", "gemini-3.5-flash-lite"),
    makeMetadata("openai", "gpt-6-luna"),
  ];
  const capabilities = options.capabilities ?? [
    makeCapability("anthropic", "claude-sonnet-5-5"),
    makeCapability("google-gemini", "gemini-3.5-flash-lite"),
    makeCapability("openai", "gpt-6-luna"),
  ];
  const quality = options.quality ?? [
    makeQuality("anthropic", "claude-sonnet-5-5"),
    makeQuality("google-gemini", "gemini-3.5-flash-lite"),
    makeQuality("openai", "gpt-6-luna"),
  ];
  return {
    asOfDate: options.asOfDate ?? AS_OF,
    freshnessPolicy: options.freshnessPolicy ?? C2_FRESHNESS,
    metadataRegistry: {
      getMetadata: (providerId, modelId) =>
        metadata.find((entry) => entry.providerId === providerId && entry.modelId === modelId),
    },
    capabilityEvidenceRegistry: {
      getCapabilityEvidence: (providerId, modelId, modelVersion, taskType) =>
        capabilities.filter(
          (entry) =>
            entry.providerId === providerId &&
            entry.modelId === modelId &&
            entry.modelVersion === modelVersion &&
            entry.taskType === taskType,
        ),
    },
    qualityEvidenceRegistry: {
      getQualityEvidence: (providerId, modelId, modelVersion, taskType) =>
        quality.filter(
          (entry) =>
            entry.providerId === providerId &&
            entry.modelId === modelId &&
            entry.modelVersion === modelVersion &&
            entry.taskType === taskType,
        ),
    },
  };
}

function strictContextDistribution(maxInput = 2000, maxOutput = 2000) {
  return {
    maximumInputTokensPerRequest: maxInput,
    maximumOutputTokensPerRequest: maxOutput,
  };
}

function sumLeverBreakdown(breakdown: OptimizationSavingsBreakdown): bigint {
  return (
    breakdown.downgradeCents +
    breakdown.routingCents +
    breakdown.cacheCents +
    breakdown.batchCents +
    breakdown.combinedCacheBatchCents +
    breakdown.meterlineCents
  );
}

function expectSuccess(result: OptimizationPipelineResult) {
  if (result.status !== "success") {
    throw new Error(`Expected success, got errors: ${JSON.stringify(result.errors)}`);
  }
  return result.data;
}

function assertExactReconciliation(data: ReturnType<typeof expectSuccess>) {
  let baselineSum = BigInt(0);
  let postModelSum = BigInt(0);
  let finalSum = BigInt(0);
  let savingsSum = BigInt(0);
  let downgradeSum = BigInt(0);
  let routingSum = BigInt(0);
  let cacheSum = BigInt(0);
  let batchSum = BigInt(0);
  let combinedSum = BigInt(0);
  let meterlineSum = BigInt(0);

  for (const line of data.workloadResults) {
    baselineSum += line.current.monthlyCostCents;
    postModelSum += line.postModelSelectionCostCents;
    finalSum += line.recommended.monthlyCostCents;
    savingsSum += line.savingsCents;
    downgradeSum += line.savingsByLever.downgradeCents;
    routingSum += line.savingsByLever.routingCents;
    cacheSum += line.savingsByLever.cacheCents;
    batchSum += line.savingsByLever.batchCents;
    combinedSum += line.savingsByLever.combinedCacheBatchCents;
    meterlineSum += line.savingsByLever.meterlineCents;

    expect(line.savingsCents).toBe(line.current.monthlyCostCents - line.recommended.monthlyCostCents);
    expect(sumLeverBreakdown(line.savingsByLever)).toBe(line.savingsCents);
    expect(line.current.monthlyCostCents - line.savingsByLever.downgradeCents - line.savingsByLever.routingCents).toBe(
      line.postModelSelectionCostCents,
    );
    expect(line.current.monthlyCostUsd).toBe(formatUsdFromCents(line.current.monthlyCostCents));
    expect(line.recommended.monthlyCostUsd).toBe(formatUsdFromCents(line.recommended.monthlyCostCents));
    expect(line.savingsUsd).toBe(formatUsdFromCents(line.savingsCents));
  }

  expect(data.baselineMonthlyCostCents).toBe(baselineSum);
  expect(data.postModelSelectionCostCents).toBe(postModelSum);
  expect(data.finalMonthlyCostCents).toBe(finalSum);
  expect(data.totalSavingsCents).toBe(savingsSum);
  expect(data.totalSavingsCents).toBe(data.baselineMonthlyCostCents - data.finalMonthlyCostCents);
  expect(sumLeverBreakdown(data.savingsByLever)).toBe(data.totalSavingsCents);
  expect(data.savingsByLever.downgradeCents).toBe(downgradeSum);
  expect(data.savingsByLever.routingCents).toBe(routingSum);
  expect(data.savingsByLever.cacheCents).toBe(cacheSum);
  expect(data.savingsByLever.batchCents).toBe(batchSum);
  expect(data.savingsByLever.combinedCacheBatchCents).toBe(combinedSum);
  expect(data.savingsByLever.meterlineCents).toBe(meterlineSum);
  expect(data.baselineMonthlyCostUsd).toBe(formatUsdFromCents(data.baselineMonthlyCostCents));
  expect(data.finalMonthlyCostUsd).toBe(formatUsdFromCents(data.finalMonthlyCostCents));
  expect(data.totalSavingsUsd).toBe(formatUsdFromCents(data.totalSavingsCents));
}

describe("optimizeWorkloads unified deterministic pipeline", () => {
  it("runs a baseline-only workload with no fabricated savings and preserves baseline warnings", () => {
    const data = expectSuccess(optimizeWorkloads({ workloads: [workload()] }));

    expect(data.baselineMonthlyCostCents).toBe(BigInt(4800));
    expect(data.baselineMonthlyCostUsd).toBe("$48.00");
    expect(data.finalMonthlyCostCents).toBe(BigInt(4800));
    expect(data.totalSavingsCents).toBe(BigInt(0));
    expect(data.appliedLevers).toEqual([]);

    const line = data.workloadResults[0];
    expect(line.leversApplied).toEqual([]);
    expect(line.current.modelId).toBe("claude-fable-5-2");
    expect(line.recommended.modelId).toBe("claude-fable-5-2");
    expect(line.phaseOutcomes.downgrade.status).toBe("skipped");
    expect(line.phaseOutcomes.routing.status).toBe("skipped");
    expect(line.phaseOutcomes.c4.status).toBe("skipped");
    expect(line.phaseOutcomes.meterline.status).toBe("skipped");
    expect(line.warnings.some((w) => w.code === "baseline_warning")).toBe(true);
    expect(line.warnings.some((w) => w.code === "already_efficient_workload")).toBe(true);
    assertExactReconciliation(data);
  });

  it("applies a verified C2 downgrade and chooses the cheapest accepted candidate deterministically", () => {
    const data = expectSuccess(
      optimizeWorkloads({
        workloads: [workload()],
        c2Context: makeC2Context(),
        downgradePlans: [
          {
            workloadId: "w-1",
            candidates: [
              { providerId: "anthropic", modelId: "claude-sonnet-5-5" },
              { providerId: "google-gemini", modelId: "gemini-3.5-flash-lite" },
            ],
            contextDistribution: strictContextDistribution(),
          },
        ],
      }),
    );

    const line = data.workloadResults[0];
    // claude-sonnet-5-5 = $12.00; gemini-3.5-flash-lite = $0.30 + $2.50 = $2.80 (cheapest)
    expect(line.recommended.providerId).toBe("google-gemini");
    expect(line.recommended.modelId).toBe("gemini-3.5-flash-lite");
    expect(line.current.monthlyCostCents).toBe(BigInt(4800));
    expect(line.recommended.monthlyCostCents).toBe(BigInt(280));
    expect(line.savingsCents).toBe(BigInt(4520));
    expect(line.savingsByLever.downgradeCents).toBe(BigInt(4520));
    expect(line.leversApplied).toEqual(["model_downgrade"]);
    expect(line.phaseOutcomes.downgrade.status).toBe("applied");
    expect(line.rationale).toContain("full downgrade");
    assertExactReconciliation(data);
  });

  it("rejects downgrade candidates missing evidence, failing quality, or using average-only context", () => {
    const missingEvidence = expectSuccess(
      optimizeWorkloads({
        workloads: [workload()],
        c2Context: makeC2Context({ capabilities: [], quality: [] }),
        downgradePlans: [
          {
            workloadId: "w-1",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
      }),
    );
    expect(missingEvidence.totalSavingsCents).toBe(BigInt(0));
    expect(missingEvidence.workloadResults[0].phaseOutcomes.downgrade.status).toBe("rejected");
    expect(missingEvidence.workloadResults[0].rejections.map((r) => r.code)).toContain(
      "capability_evidence_missing",
    );
    assertExactReconciliation(missingEvidence);

    const averageOnly = expectSuccess(
      optimizeWorkloads({
        workloads: [workload()],
        c2Context: makeC2Context(),
        downgradePlans: [
          {
            workloadId: "w-1",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
          },
        ],
      }),
    );
    expect(averageOnly.totalSavingsCents).toBe(BigInt(0));
    expect(averageOnly.workloadResults[0].rejections.map((r) => r.code)).toContain(
      "context_average_only",
    );
    assertExactReconciliation(averageOnly);

    const qualityFailed = expectSuccess(
      optimizeWorkloads({
        workloads: [workload({ qualityRequirement: "must_stay_frontier" })],
        c2Context: makeC2Context(),
        downgradePlans: [
          {
            workloadId: "w-1",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
      }),
    );
    expect(qualityFailed.totalSavingsCents).toBe(BigInt(0));
    expect(qualityFailed.workloadResults[0].leversApplied).toEqual([]);
    assertExactReconciliation(qualityFailed);
  });

  it("applies C3 routing on a subset of workloads and aggregates exact totals across multiple workloads", () => {
    const w1 = workload({ id: "w-routed", name: "Routed Chat" }); // $48.00
    const w2 = workload({
      id: "w-batch",
      name: "Batch Summary",
      providerId: "anthropic",
      modelId: "claude-sonnet-5-5",
      batchEligibleSharePercent: 100,
    }); // $12.00 -> batch 100% = $6.00
    const w3 = workload({
      id: "w-unverified-c4",
      name: "No C4 Evidence",
      providerId: "openai",
      modelId: "gpt-6.3-astra",
      batchEligibleSharePercent: 50,
    }); // $48.00 -> no C4 evidence

    const data = expectSuccess(
      optimizeWorkloads({
        workloads: [w1, w2, w3],
        c2Context: makeC2Context(),
        routingPlans: [
          {
            workloadId: "w-routed",
            easyRequestSharePercent: 50,
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
        c4Config: {
          asOfDate: AS_OF,
          freshnessPolicy: C4_FRESHNESS,
        },
      }),
    );

    const routedLine = data.workloadResults.find((l) => l.workloadId === "w-routed")!;
    const batchLine = data.workloadResults.find((l) => l.workloadId === "w-batch")!;
    const unverifiedLine = data.workloadResults.find((l) => l.workloadId === "w-unverified-c4")!;

    // 50% claude-sonnet-5-5 ($6.00) + 50% claude-fable-5-2 ($24.00) = $30.00 (saves $18.00)
    expect(routedLine.leversApplied).toEqual(["model_routing"]);
    expect(routedLine.recommended.routedEasyModel?.modelId).toBe("claude-sonnet-5-5");
    expect(routedLine.recommended.easyRequestSharePercent).toBe(50);
    expect(routedLine.savingsByLever.routingCents).toBe(BigInt(1800));
    expect(routedLine.recommended.monthlyCostCents).toBe(BigInt(3000));

    // Per-workload C4 invocation lets w-batch succeed even though w-unverified-c4 lacks C4 evidence.
    expect(batchLine.leversApplied).toEqual(["batch_processing"]);
    expect(batchLine.savingsByLever.batchCents).toBe(BigInt(600));
    expect(batchLine.recommended.monthlyCostCents).toBe(BigInt(600));

    // w-unverified-c4 stays at baseline with C4 disabled warning.
    expect(unverifiedLine.leversApplied).toEqual([]);
    expect(unverifiedLine.recommended.monthlyCostCents).toBe(BigInt(4800));
    expect(unverifiedLine.phaseOutcomes.c4.status).toBe("disabled");

    // Aggregate check
    expect(data.baselineMonthlyCostCents).toBe(BigInt(4800 + 1200 + 4800));
    expect(data.finalMonthlyCostCents).toBe(BigInt(3000 + 600 + 4800));
    expect(data.totalSavingsCents).toBe(BigInt(1800 + 600));
    expect(data.appliedLevers).toEqual(["model_routing", "batch_processing"]);
    assertExactReconciliation(data);
  });

  it("handles C4 batch eligibility, keeps blocked cache/combined alternatives disabled, and rejects stale/non-base evidence", () => {
    const cacheForecast: C4CacheForecastProfile = {
      workloadId: "w-cache-batch",
      source: "observed",
      segments: [
        {
          segmentId: "original",
          classes: [
            { class: "hit", requestCount: 400, prefixTokenCount: "400000" },
            { class: "creation", requestCount: 0, prefixTokenCount: "0" },
            { class: "refresh", requestCount: 0, prefixTokenCount: "0" },
          ],
        },
      ],
    };

    const freshResult = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({
            id: "w-cache-batch",
            providerId: "google-gemini",
            modelId: "gemini-4-carbon",
            repeatedInputPrefixSharePercent: 50,
            batchEligibleSharePercent: 50,
          }),
        ],
        c4Config: {
          asOfDate: AS_OF,
          freshnessPolicy: C4_FRESHNESS,
          cacheForecasts: [cacheForecast],
        },
      }),
    );

    const freshLine = freshResult.workloadResults[0];
    // gemini-4-carbon: 1M in ($4) + 1M out ($20) = $24.00; 50% batch -> $18.00 (saves $6.00)
    expect(freshLine.current.monthlyCostCents).toBe(BigInt(2400));
    expect(freshLine.recommended.monthlyCostCents).toBe(BigInt(1800));
    expect(freshLine.savingsByLever.batchCents).toBe(BigInt(600));
    expect(freshLine.savingsByLever.cacheCents).toBe(BigInt(0));
    expect(freshLine.savingsByLever.combinedCacheBatchCents).toBe(BigInt(0));
    // Checked-in cache evidence lacks typed cacheChargeSemantics so cache_only and batch_cache stay disabled.
    const cacheOutcome = freshLine.phaseOutcomes.c4.alternatives.find((a) => a.alternative === "cache_only");
    const combinedOutcome = freshLine.phaseOutcomes.c4.alternatives.find((a) => a.alternative === "batch_cache");
    expect(cacheOutcome?.status).toBe("disabled");
    expect(combinedOutcome?.status).toBe("disabled");
    assertExactReconciliation(freshResult);

    // Stale asOfDate (>30 days past 2026-12-19) disables even batch_only.
    const staleResult = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({
            id: "w-stale",
            batchEligibleSharePercent: 100,
          }),
        ],
        c4Config: {
          asOfDate: "2027-02-01",
          freshnessPolicy: C4_FRESHNESS,
        },
      }),
    );
    expect(staleResult.totalSavingsCents).toBe(BigInt(0));
    expect(staleResult.workloadResults[0].phaseOutcomes.c4.status).toBe("disabled");
    assertExactReconciliation(staleResult);

    // Non-base billing variant disables C4 even for models with base evidence.
    const nonBaseResult = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({
            id: "w-deepseek",
            providerId: "deepseek",
            modelId: "deepseek-flash",
            batchEligibleSharePercent: 100,
          }),
        ],
        billingVariantSelections: [
          {
            providerId: "deepseek",
            modelId: "deepseek-flash",
            label: "Off-peak cache miss",
            peakOrOffPeak: "off-peak",
          },
        ],
        c4Config: {
          asOfDate: AS_OF,
          freshnessPolicy: C4_FRESHNESS,
        },
      }),
    );
    expect(nonBaseResult.totalSavingsCents).toBe(BigInt(0));
    expect(nonBaseResult.workloadResults[0].phaseOutcomes.c4.status).toBe("disabled");
    assertExactReconciliation(nonBaseResult);
  });

  it("applies Meterline flat 20% discount using integer-cent floor rounding and respects eligibility", () => {
    expect(METERLINE_DISCOUNT_PERCENT).toBe(BigInt(20));
    expect(calculateMeterlineDiscountCents(BigInt(1000))).toEqual({
      discountCents: BigInt(200),
      discountedCostCents: BigInt(800),
    });
    expect(calculateMeterlineDiscountCents(BigInt(4))).toEqual({
      discountCents: BigInt(0),
      discountedCostCents: BigInt(4),
    });
    expect(calculateMeterlineDiscountCents(BigInt(5))).toEqual({
      discountCents: BigInt(1),
      discountedCostCents: BigInt(4),
    });
    expect(calculateMeterlineDiscountCents(BigInt(0))).toEqual({
      discountCents: BigInt(0),
      discountedCostCents: BigInt(0),
    });

    const data = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({ id: "w-eligible" }), // $48.00 -> -$9.60 = $38.40
          workload({ id: "w-excluded" }), // $48.00 -> unchanged
        ],
        meterline: {
          enabled: true,
          eligibleWorkloadIds: ["w-eligible"],
        },
      }),
    );

    const eligibleLine = data.workloadResults.find((l) => l.workloadId === "w-eligible")!;
    const excludedLine = data.workloadResults.find((l) => l.workloadId === "w-excluded")!;

    expect(eligibleLine.leversApplied).toEqual(["meterline_committed_capacity"]);
    expect(eligibleLine.recommended.meterlineApplied).toBe(true);
    expect(eligibleLine.savingsByLever.meterlineCents).toBe(BigInt(960));
    expect(eligibleLine.recommended.monthlyCostCents).toBe(BigInt(3840));

    expect(excludedLine.leversApplied).toEqual([]);
    expect(excludedLine.recommended.meterlineApplied).toBe(false);
    expect(excludedLine.phaseOutcomes.meterline.status).toBe("ineligible");
    expect(excludedLine.warnings.some((w) => w.code === "meterline_workload_ineligible")).toBe(true);

    assertExactReconciliation(data);
  });

  it("never double counts C2 vs C3 or stacks Meterline on top of C4 discounts", () => {
    // 1. C2 full downgrade ($12.00) vs C3 50% routing ($30.00): downgrade wins, routing NOT stacked.
    const modelSelectionResult = expectSuccess(
      optimizeWorkloads({
        workloads: [workload({ id: "w-no-stack-model" })],
        c2Context: makeC2Context(),
        downgradePlans: [
          {
            workloadId: "w-no-stack-model",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
        routingPlans: [
          {
            workloadId: "w-no-stack-model",
            easyRequestSharePercent: 50,
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
      }),
    );
    const msLine = modelSelectionResult.workloadResults[0];
    expect(msLine.leversApplied).toEqual(["model_downgrade"]);
    expect(msLine.savingsByLever.downgradeCents).toBe(BigInt(3600));
    expect(msLine.savingsByLever.routingCents).toBe(BigInt(0));
    expect(msLine.warnings.some((w) => w.code === "c3_superseded_by_downgrade")).toBe(true);
    assertExactReconciliation(modelSelectionResult);

    // 2. C4 batch 50% ($36.00) beats Meterline 20% ($38.40): C4 wins, Meterline NOT stacked.
    const c4Wins = expectSuccess(
      optimizeWorkloads({
        workloads: [workload({ id: "w-c4-wins", batchEligibleSharePercent: 50 })],
        c4Config: { asOfDate: AS_OF, freshnessPolicy: C4_FRESHNESS },
        meterline: { enabled: true },
      }),
    );
    const c4Line = c4Wins.workloadResults[0];
    expect(c4Line.leversApplied).toEqual(["batch_processing"]);
    expect(c4Line.recommended.monthlyCostCents).toBe(BigInt(3600));
    expect(c4Line.savingsByLever.batchCents).toBe(BigInt(1200));
    expect(c4Line.savingsByLever.meterlineCents).toBe(BigInt(0));
    expect(c4Line.recommended.meterlineApplied).toBe(false);
    expect(c4Line.warnings.some((w) => w.code === "meterline_not_stacked_with_c4")).toBe(true);
    assertExactReconciliation(c4Wins);

    // 3. Meterline 20% ($38.40) beats C4 batch 20% ($43.20): Meterline wins, C4 NOT stacked.
    const meterlineWins = expectSuccess(
      optimizeWorkloads({
        workloads: [workload({ id: "w-meterline-wins", batchEligibleSharePercent: 20 })],
        c4Config: { asOfDate: AS_OF, freshnessPolicy: C4_FRESHNESS },
        meterline: { enabled: true },
      }),
    );
    const mlLine = meterlineWins.workloadResults[0];
    expect(mlLine.leversApplied).toEqual(["meterline_committed_capacity"]);
    expect(mlLine.recommended.monthlyCostCents).toBe(BigInt(3840));
    expect(mlLine.savingsByLever.meterlineCents).toBe(BigInt(960));
    expect(mlLine.savingsByLever.batchCents).toBe(BigInt(0));
    expect(mlLine.recommended.c4Alternative).toBeUndefined();
    expect(mlLine.warnings.some((w) => w.code === "c4_superseded_by_meterline")).toBe(true);
    assertExactReconciliation(meterlineWins);

    // 4. Legitimate non-overlapping combination: C2 downgrade (list-price) + C4 batch on downgraded model.
    const combinedNonOverlapping = expectSuccess(
      optimizeWorkloads({
        workloads: [workload({ id: "w-downgrade-plus-batch", batchEligibleSharePercent: 100 })],
        c2Context: makeC2Context(),
        downgradePlans: [
          {
            workloadId: "w-downgrade-plus-batch",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
        c4Config: { asOfDate: AS_OF, freshnessPolicy: C4_FRESHNESS },
        meterline: { enabled: true },
      }),
    );
    const comboLine = combinedNonOverlapping.workloadResults[0];
    // Baseline $48.00 -> Sonnet downgrade $12.00 (saves $36.00) -> Sonnet batch 100% $6.00 (saves $6.00)
    expect(comboLine.leversApplied).toEqual(["model_downgrade", "batch_processing"]);
    expect(comboLine.postModelSelectionCostCents).toBe(BigInt(1200));
    expect(comboLine.recommended.monthlyCostCents).toBe(BigInt(600));
    expect(comboLine.savingsByLever.downgradeCents).toBe(BigInt(3600));
    expect(comboLine.savingsByLever.batchCents).toBe(BigInt(600));
    expect(comboLine.savingsByLever.meterlineCents).toBe(BigInt(0));
    expect(comboLine.savingsCents).toBe(BigInt(4200));
    assertExactReconciliation(combinedNonOverlapping);
  });

  it("handles zero-cost, already-efficient, and negative-savings candidate scenarios without fabricating savings", () => {
    const zeroCost = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({
            id: "w-zero",
            providerId: "openai",
            modelId: "gpt-6-luna",
            monthlyRequestVolume: 1,
            averageInputTokensPerRequest: 1,
            averageOutputTokensPerRequest: 0,
          }),
        ],
        meterline: { enabled: true },
      }),
    );
    const zeroLine = zeroCost.workloadResults[0];
    expect(zeroLine.current.monthlyCostCents).toBe(BigInt(0));
    expect(zeroLine.recommended.monthlyCostCents).toBe(BigInt(0));
    expect(zeroLine.savingsCents).toBe(BigInt(0));
    expect(zeroLine.leversApplied).toEqual([]);
    expect(zeroLine.warnings.some((w) => w.code === "zero_cost_workload")).toBe(true);
    assertExactReconciliation(zeroCost);

    const moreExpensiveCandidate = expectSuccess(
      optimizeWorkloads({
        workloads: [
          workload({
            id: "w-efficient",
            providerId: "openai",
            modelId: "gpt-6-luna",
          }),
        ],
        c2Context: makeC2Context({
          metadata: [makeMetadata("anthropic", "claude-fable-5-2")],
          capabilities: [makeCapability("anthropic", "claude-fable-5-2")],
          quality: [makeQuality("anthropic", "claude-fable-5-2")],
        }),
        downgradePlans: [
          {
            workloadId: "w-efficient",
            candidates: [{ providerId: "anthropic", modelId: "claude-fable-5-2" }],
            contextDistribution: strictContextDistribution(),
          },
        ],
      }),
    );
    const effLine = moreExpensiveCandidate.workloadResults[0];
    expect(effLine.savingsCents).toBe(BigInt(0));
    expect(effLine.leversApplied).toEqual([]);
    expect(effLine.rejections.map((r) => r.code)).toContain("candidate_not_cheaper");
    expect(effLine.warnings.some((w) => w.code === "already_efficient_workload")).toBe(true);
    assertExactReconciliation(moreExpensiveCandidate);
  });

  it("rejects malformed inputs, invalid configs, and safely skips optimizations when c2Context is missing", () => {
    // Malformed top-level inputs do not throw
    for (const bad of [null, undefined, "invalid", 123, []]) {
      const res = optimizeWorkloads(bad as unknown as OptimizationPipelineInput);
      expect(res.status).toBe("error");
    }

    // Throwing getter input
    const getterInput = Object.defineProperty({}, "workloads", {
      get: () => {
        throw new Error("boom");
      },
    });
    expect(optimizeWorkloads(getterInput as OptimizationPipelineInput).status).toBe("error");

    // Empty workloads fails C1 validation
    const empty = optimizeWorkloads({ workloads: [] });
    expect(empty.status).toBe("error");
    if (empty.status === "error") {
      expect(empty.errors[0].code).toBe("baseline_calculation_error");
    }

    // Unknown workload IDs in plans and Meterline
    const unknownRefs = optimizeWorkloads({
      workloads: [workload()],
      downgradePlans: [{ workloadId: "ghost", candidates: [] }],
      routingPlans: [{ workloadId: "ghost", easyRequestSharePercent: 50, candidates: [] }],
      meterline: { enabled: true, eligibleWorkloadIds: ["ghost"] },
    });
    expect(unknownRefs.status).toBe("error");
    if (unknownRefs.status === "error") {
      const codes = unknownRefs.errors.map((e) => e.code);
      expect(codes).toContain("unknown_downgrade_plan");
      expect(codes).toContain("unknown_routing_plan");
      expect(codes).toContain("unknown_meterline_workload_id");
    }

    // Invalid C4 freshness policy (>30 days)
    const badC4 = optimizeWorkloads({
      workloads: [workload()],
      c4Config: { asOfDate: AS_OF, freshnessPolicy: { verificationMaxAgeDays: 90 } },
    });
    expect(badC4.status).toBe("error");
    if (badC4.status === "error") {
      expect(badC4.errors[0].code).toBe("invalid_c4_config");
    }

    // Missing c2Context safely skips C2 downgrade and C3 routing with warnings/rejections
    const missingContext = expectSuccess(
      optimizeWorkloads({
        workloads: [workload()],
        downgradePlans: [
          {
            workloadId: "w-1",
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
          },
        ],
        routingPlans: [
          {
            workloadId: "w-1",
            easyRequestSharePercent: 50,
            candidates: [{ providerId: "anthropic", modelId: "claude-sonnet-5-5" }],
          },
        ],
      }),
    );
    expect(missingContext.totalSavingsCents).toBe(BigInt(0));
    expect(missingContext.workloadResults[0].phaseOutcomes.downgrade.status).toBe("rejected");
    expect(missingContext.workloadResults[0].phaseOutcomes.routing.status).toBe("rejected");
    expect(
      missingContext.workloadResults[0].warnings.filter((w) => w.code === "c2_context_missing"),
    ).toHaveLength(2);
    assertExactReconciliation(missingContext);
  });

  it("is strictly deterministic across repeated invocations", () => {
    const input: OptimizationPipelineInput = {
      workloads: [
        workload({ id: "w-a", batchEligibleSharePercent: 50 }),
        workload({ id: "w-b", providerId: "openai", modelId: "gpt-6.3-astra" }),
      ],
      c2Context: makeC2Context(),
      downgradePlans: [
        {
          workloadId: "w-b",
          candidates: [
            { providerId: "anthropic", modelId: "claude-sonnet-5-5" },
            { providerId: "google-gemini", modelId: "gemini-3.5-flash-lite" },
          ],
          contextDistribution: strictContextDistribution(),
        },
      ],
      c4Config: { asOfDate: AS_OF, freshnessPolicy: C4_FRESHNESS },
      meterline: { enabled: true },
    };

    const first = optimizeWorkloads(input);
    const second = optimizeWorkloads(input);
    expect(first).toEqual(second);
  });
});
