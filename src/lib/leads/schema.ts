import { z } from "zod";
import { REPORT_SLUG_PATTERN } from "@/lib/reports/schema";

export const LeadSubmissionSchema = z
  .object({
    reportSlug: z.string().regex(REPORT_SLUG_PATTERN),
    email: z.string().trim().email().max(254),
    company: z.string().trim().max(120).optional().default(""),
    role: z.string().trim().max(100).optional().default(""),
    monthlySpendBand: z
    .enum([
        "under_50",
        "50_500",
        "500_1000",
        "1000_5000",
        "5000_10000",
        "over_10000",
        "not_sure",
    ])
    .optional(),
    consent: z.literal(true),
  })
  .strict();

export type LeadSubmission = z.infer<typeof LeadSubmissionSchema>;

export const LEAD_LIMITS = {
  maxBodyBytes: 8 * 1024,
  submissionsPerHour: 5,
} as const;