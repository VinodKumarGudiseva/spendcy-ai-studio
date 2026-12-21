import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { WorkloadBuilder } from "@/components/analyze/workload-builder";

export const metadata: Metadata = {
  title: "Analyze Workloads",
  description:
    "Add, edit, and validate your AI workloads using Spendcy's catalogue of providers and models.",
};

export default function AnalyzePage() {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-6 lg:px-8">
          <Link
            href="/"
            className="shrink-0 whitespace-nowrap text-xl font-bold tracking-tight text-foreground transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            spendcy
          </Link>

          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Back to home</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10 sm:py-14 lg:px-8">
        <div className="mb-8 max-w-2xl">
          <p className="text-xs font-medium text-accent-foreground">
            Workload intake
          </p>
          <h1 className="mt-2 text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Build your workload profile
          </h1>
          <p className="mt-3 text-base leading-7 text-muted-foreground">
            Enter each AI workload you run with its model, monthly usage,
            quality target, and scheduling flexibility. Changes save
            automatically in this browser.
          </p>
        </div>

        <WorkloadBuilder />
      </main>
    </div>
  );
}
