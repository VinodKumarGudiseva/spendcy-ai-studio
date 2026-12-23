
import { NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import { Resend } from "resend";

import {
  extractClientIp,
  hashClientIp,
} from "@/lib/ai/intake-guard";
import { getPublishedReportBySlug } from "@/lib/reports/repository";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  LEAD_LIMITS,
  LeadSubmissionSchema,
} from "@/lib/leads/schema";

export const runtime = "nodejs";

const MAX_BODY_BYTES = LEAD_LIMITS.maxBodyBytes;

async function readRequestBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }

      chunks.push(value);
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }

    return new TextDecoder("utf-8", { fatal: true }).decode(combined);
  } catch {
    return null;
  }
}

function getPublicOrigin(request: Request): string | null {
  const configured = process.env.APP_URL?.trim();

  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || url.protocol === "http:") {
        return url.origin;
      }
    } catch {
      return null;
    }
    return null;
  }

  if (process.env.NODE_ENV === "production") return null;

  try {
    return new URL(request.url).origin;
  } catch {
    return null;
  }
}

function getLeadRateLimiter() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();

  if (!url || !token) return null;

  const redis = new Redis({ url, token });

  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(
      LEAD_LIMITS.submissionsPerHour,
      "1 h",
    ),
    prefix: "spendcy:leads:rl:hour",
    analytics: false,
  });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json(
      { error: "Content-Type must be application/json." },
      { status: 415 },
    );
  }

  const rawBody = await readRequestBody(request);

  if (rawBody === null) {
    return NextResponse.json(
      { error: "Request body is missing, invalid, or too large." },
      { status: 413 },
    );
  }

  let body: unknown;

  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request." },
      { status: 400 },
    );
  }

  const parsed = LeadSubmissionSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please provide a valid email and consent." },
      { status: 400 },
    );
  }

  const submission = parsed.data;

// Fail closed if shared rate limiting is unavailable.
let limiter: ReturnType<typeof getLeadRateLimiter>;

try {
  limiter = getLeadRateLimiter();
} catch {
  limiter = null;
}

if (!limiter) {
  return NextResponse.json(
    { error: "Lead submission is temporarily unavailable." },
    { status: 503 },
  );
}

try {
  const ipHash = hashClientIp(extractClientIp(request.headers));
  const rate = await limiter.limit(ipHash);

  if (!rate.success) {
    return NextResponse.json(
      { error: "Too many submissions. Please try again later." },
      {
        status: 429,
        headers: {
          "Retry-After": String(
            Math.max(1, Math.ceil((rate.reset - Date.now()) / 1000)),
          ),
        },
      },
    );
  }
} catch {
  return NextResponse.json(
    { error: "Lead submission is temporarily unavailable." },
    { status: 503 },
  );
}
  const reportResult = await getPublishedReportBySlug(
    submission.reportSlug,
  );

  if (reportResult.status !== "found") {
    return NextResponse.json(
      { error: "This report is unavailable." },
      { status: 404 },
    );
  }

  const origin = getPublicOrigin(request);
if (!origin) {
  return NextResponse.json(
    { error: "Email delivery is not configured." },
    { status: 503 },
  );
}

const adminResult = getSupabaseAdminClient();

if (!adminResult.ok) {
  return NextResponse.json(
    { error: "Lead storage is temporarily unavailable." },
    { status: 503 },
  );
}

const { error: insertError } = await adminResult.client
  .from("leads")
  .insert({
    email: submission.email,
    company: submission.company || null,
    role: submission.role || null,
    monthly_spend_band: submission.monthlySpendBand ?? null,
    report_id: null,
    source: "public_report",
    consent_given: true,
  });

if (insertError) {
  return NextResponse.json(
    { status: "error", message: "Unable to save your details right now." },
    { status: 500 },
  );
}

const reportUrl = `${origin}/report/${submission.reportSlug}`;
const resendKey = process.env.RESEND_API_KEY?.trim();
const fromEmail = process.env.RESEND_FROM_EMAIL?.trim();

if (!resendKey || !fromEmail) {
  return NextResponse.json(
    { status: "saved", emailSent: false },
    { status: 201 },
  );
}

try {
  const resend = new Resend(resendKey);

  const { error: emailError } = await resend.emails.send({
    from: fromEmail,
    to: submission.email,
    subject: `Your Spendcy AI cost report: ${reportResult.report.title}`,
    text: [
      "Thanks for using Spendcy.",
      "",
      `Your report "${reportResult.report.title}" is ready:`,
      reportUrl,
      "",
      "This link is shareable. Your contact details are not included in the public report.",
      "",
      "Spendcy — Your AI spend, under control.",
    ].join("\n"),
  });

  if (emailError) {
    return NextResponse.json(
      { status: "saved", emailSent: false },
      { status: 201 },
    );
  }

  return NextResponse.json(
    { status: "saved", emailSent: true },
    { status: 201 },
  );
} catch {
  return NextResponse.json(
    { status: "saved", emailSent: false },
    { status: 201 },
  );
}
}