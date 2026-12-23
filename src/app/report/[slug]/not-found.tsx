import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function ReportNotFound() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-6 lg:px-8">
          <Link
            href="/"
            className="shrink-0 whitespace-nowrap text-xl font-bold tracking-tight text-foreground"
          >
            spendcy
          </Link>
          <Link
            href="/analyze"
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span>Analyze workloads</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-20 text-center">
        <p className="text-xs font-medium text-accent-foreground">404</p>
        <h1 className="mt-2 text-balance text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Report not found
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          This cost report link may be invalid, expired, unpublished, or no
          longer publicly available.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <Link
            href="/analyze"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Build a new report
          </Link>
          <Link
            href="/"
            className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Back to home
          </Link>
        </div>
      </main>
    </div>
  );
}
