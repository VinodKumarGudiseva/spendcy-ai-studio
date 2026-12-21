
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BrainCircuit,
  Sparkles,
} from "lucide-react";

export default function AnalyzePage() {
  return (
    <main className="min-h-screen">
      <header className="border-b border-border">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6">
          <Link href="/" className="text-xl font-bold tracking-tight">
            spendcy
          </Link>
          <Link
            href="/"
            className="flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            Back to home
          </Link>
        </div>
      </header>

      <section className="mx-auto max-w-4xl px-6 py-16">
        <div className="mb-10">
          <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-2 text-xs font-semibold text-muted-foreground">
            <BrainCircuit className="size-4 text-primary" />
            AI workload analyzer
          </div>

          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
            Let&apos;s understand your AI spend.
          </h1>

          <p className="mt-4 max-w-2xl leading-7 text-muted-foreground">
            Tell us how your application uses AI. We&apos;ll estimate your current
            costs and identify practical opportunities to reduce them.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-primary">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h2 className="font-bold">Describe your workloads</h2>
              <p className="text-sm text-muted-foreground">
                Start with a plain-English description.
              </p>
            </div>
          </div>

          <textarea
            className="mt-6 min-h-48 w-full resize-y rounded-xl border border-input bg-background p-4 text-sm leading-7 outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15"
            placeholder="Example: We run a customer support chatbot with around 100,000 requests per month. Each request uses approximately 1,500 input tokens and 300 output tokens. We currently use GPT-4.1 for all requests, but routine questions could use a cheaper model..."
          />

          <div className="mt-5 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <p className="text-xs text-muted-foreground">
              You can review and edit extracted details before calculating.
            </p>
            <button
              type="button"
              disabled
              className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-primary/50 px-5 py-3 text-sm font-semibold text-primary-foreground"
            >
              Analyze workloads <ArrowRight className="size-4" />
            </button>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-dashed border-border p-5">
          <p className="text-sm font-semibold">Prefer manual entry?</p>
          <p className="mt-1 text-sm text-muted-foreground">
            We&apos;ll also support adding and configuring individual workloads
            manually.
          </p>
        </div>
      </section>
    </main>
  );
}
