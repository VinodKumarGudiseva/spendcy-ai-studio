import { z } from "zod";
import { AIProviderIdSchema } from "@/lib/validation/workloads";
import {
  isValidIsoCalendarDate,
} from "@/lib/cost-engine/c2/evidence";

export const EvidenceFreshnessPolicySchema = z.object({
  evaluationMaxAgeDays: z.number().int().nonnegative(),
  verificationMaxAgeDays: z.number().int().nonnegative(),
});

export const TaskCapabilityEvidenceSchema = z.object({
  evidenceId: z.string().trim().min(1),
  providerId: AIProviderIdSchema,
  modelId: z.string().trim().min(1),
  modelVersion: z.string().trim().min(1),
  taskType: z.enum([
    "chat",
    "classification_extraction",
    "summarization",
    "code_generation",
    "rag_qa",
    "agentic_multi_step",
  ]),
  status: z.enum(["verified", "provisional", "unverified"]),
  sourceUrl: z
    .string()
    .trim()
    .url()
    .refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }),
  verificationDate: z
    .string()
    .trim()
    .refine(isValidIsoCalendarDate),
  reviewer: z.string().trim().min(1),
  taskCapabilitySupported: z.boolean(),
  limitations: z.array(z.string()).readonly(),
});

export const TaskQualityEvidenceSchema = z.object({
  evidenceId: z.string().trim().min(1),
  providerId: AIProviderIdSchema,
  modelId: z.string().trim().min(1),
  modelVersion: z.string().trim().min(1),
  taskType: z.enum([
    "chat",
    "classification_extraction",
    "summarization",
    "code_generation",
    "rag_qa",
    "agentic_multi_step",
  ]),
  status: z.enum([
    "verified",
    "provisional",
    "conflicting",
    "stale",
    "unverified",
  ]),
  sourceKind: z.enum([
    "independent_benchmark",
    "reproducible_internal_eval",
  ]),
  benchmarkOrEvaluationName: z.string().trim().min(1),
  datasetName: z.string().trim().min(1),
  datasetVersion: z.string().trim().min(1),
  methodology: z.string().trim().min(1),
  harnessName: z.string().trim().min(1),
  harnessVersion: z.string().trim().min(1),
  metricName: z.string().trim().min(1),
  measuredScore: z
    .string()
    .trim()
    .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/),
  acceptanceThreshold: z
    .string()
    .trim()
    .regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/),
  thresholdDirection: z.enum(["higher", "lower"]),
  sourceUrl: z
    .string()
    .trim()
    .url()
    .refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }),
  evaluationDate: z
    .string()
    .trim()
    .refine(isValidIsoCalendarDate),
  verificationDate: z
    .string()
    .trim()
    .refine(isValidIsoCalendarDate),
  reviewer: z.string().trim().min(1),
  limitations: z.array(z.string()).readonly(),
  qualityRequirementsSupported: z
    .array(
      z.enum([
        "must_stay_frontier",
        "good_enough",
        "cheapest_that_works",
      ]),
    )
    .min(1)
    .readonly(),
});
