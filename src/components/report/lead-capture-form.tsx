"use client";

import { useState, type FormEvent } from "react";

type LeadCaptureFormProps = {
  reportSlug: string;
};

type SubmissionState =
  | { status: "idle"; message: "" }
  | { status: "submitting"; message: string }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

export function LeadCaptureForm({ reportSlug }: LeadCaptureFormProps) {
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [monthlySpendBand, setMonthlySpendBand] = useState("");
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<SubmissionState>({
    status: "idle",
    message: "",
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.status === "submitting") return;

    setState({ status: "submitting", message: "Submitting your details…" });

    try {
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reportSlug,
          email,
          company,
          role,
          ...(monthlySpendBand ? { monthlySpendBand } : {}),
          consent,
        }),
      });

      const result = (await response.json()) as {
        error?: string;
        emailSent?: boolean;
      };

      if (!response.ok) {
        throw new Error(result.error || "Unable to submit your details.");
      }

      setState({
        status: "success",
        message: result.emailSent
          ? "Your details are saved. Your report link has been emailed to you."
          : "Your details are saved. Email delivery is currently unavailable.",
      });
    } catch (error) {
      setState({
        status: "error",
        message:
          error instanceof Error
            ? error.message
            : "Something went wrong. Please try again.",
      });
    }
  }

  return (
    <section
      aria-labelledby="lead-capture-heading"
      className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8"
    >
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
          Keep your analysis
        </p>
        <h2
          id="lead-capture-heading"
          className="mt-2 text-xl font-semibold tracking-tight"
        >
          Get your report in your inbox
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Receive a link to this report and keep your AI cost analysis handy.
          Your contact details will never appear on the public report.
        </p>
      </div>

      {state.status === "success" ? (
        <p
          role="status"
          className="mt-6 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm"
        >
          {state.message}
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Email address <span className="text-destructive">*</span>
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>

            <label className="block text-sm font-medium">
              Company <span className="font-normal text-muted-foreground">(optional)</span>
              <input
                type="text"
                maxLength={120}
                autoComplete="organization"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                placeholder="Your company"
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>

            <label className="block text-sm font-medium">
              Role <span className="font-normal text-muted-foreground">(optional)</span>
              <input
                type="text"
                maxLength={100}
                autoComplete="organization-title"
                value={role}
                onChange={(event) => setRole(event.target.value)}
                placeholder="e.g. Engineering Lead"
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>

            <label className="block text-sm font-medium">
              Monthly AI spend <span className="font-normal text-muted-foreground">(optional)</span>
              <select
                value={monthlySpendBand}
                onChange={(event) => setMonthlySpendBand(event.target.value)}
                className="mt-2 w-full rounded-lg border border-input bg-background px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">Prefer not to specify</option>
                <option value="under_50">Under $50</option>
                <option value="50_500">$50–$500</option>
                <option value="500_1000">$500–$1,000</option>
                <option value="1000_5000">$1,000–$5,000</option>
                <option value="5000_10000">$5,000–$10,000</option>
                <option value="over_10000">Over $10,000</option>
                <option value="not_sure">Not sure</option>
              </select>
            </label>
          </div>

          <label className="flex items-start gap-3 text-xs leading-5 text-muted-foreground">
            <input
              type="checkbox"
              required
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-1 size-4 shrink-0 accent-primary"
            />
            <span>
              I agree to receive this report link by email and understand that
              my contact details are stored separately from the public report.
            </span>
          </label>

          {state.status === "error" && (
            <p role="alert" className="text-sm text-destructive">
              {state.message}
            </p>
          )}

          <button
            type="submit"
            disabled={state.status === "submitting"}
            className="inline-flex items-center justify-center rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {state.status === "submitting" ? "Sending…" : "Email me this report"}
          </button>
        </form>
      )}
    </section>
  );
}