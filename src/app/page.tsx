
import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  BrainCircuit,
  CheckCircle2,
  CircleDollarSign,
  Gauge,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";

const features = [
  {
    icon: BrainCircuit,
    title: "Intelligent model routing",
    description:
      "Match every workload with a model that meets its quality needs without overspending.",
  },
  {
    icon: BarChart3,
    title: "Transparent cost analysis",
    description:
      "Understand where your LLM budget goes with detailed workload-level cost breakdowns.",
  },
  {
    icon: Zap,
    title: "Practical optimizations",
    description:
      "Identify savings through model downgrades, prompt caching, batch processing and routing.",
  },
];

const steps = [
  "Describe your AI workloads",
  "Review your cost breakdown",
  "Apply your optimization plan",
];

export default function Home() {
  return (
    <main className="min-h-screen overflow-hidden">
      <header className="border-b border-border/70 bg-background/90">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
              <Gauge className="size-5" />
            </div>
            <span className="text-xl font-bold tracking-tight">spendcy</span>
          </Link>

          <nav className="hidden items-center gap-8 text-sm font-medium text-muted-foreground md:flex">
            <a href="#features" className="transition hover:text-foreground">
              Features
            </a>
            <a href="#how-it-works" className="transition hover:text-foreground">
              How it works
            </a>
            <a href="#why-spendcy" className="transition hover:text-foreground">
              Why Spendcy
            </a>
          </nav>

          <Link
            href="/analyze"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition hover:opacity-90"
          >
            Analyze costs <ArrowRight className="size-4" />
          </Link>
        </div>
      </header>

      <section className="relative">
        <div className="pointer-events-none absolute left-1/2 top-0 -z-10 h-[520px] w-[900px] -translate-x-1/2 rounded-full bg-accent/60 blur-[120px]" />

        <div className="mx-auto grid max-w-7xl items-center gap-16 px-6 py-24 lg:grid-cols-[1.1fr_0.9fr] lg:px-8 lg:py-32">
          <div>
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3.5 py-2 text-xs font-semibold text-muted-foreground shadow-sm">
              <Sparkles className="size-3.5 text-primary" />
              AI infrastructure cost intelligence
            </div>

            <h1 className="max-w-2xl text-5xl font-bold leading-[1.08] tracking-tight sm:text-6xl lg:text-7xl">
              Your AI spend,
              <span className="block text-primary">under control.</span>
            </h1>

            <p className="mt-7 max-w-xl text-lg leading-8 text-muted-foreground">
              Optimize your LLM costs without compromising intelligence.
              Discover smarter models, eliminate unnecessary spend, and make
              every AI request count.
            </p>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/analyze"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 font-semibold text-primary-foreground shadow-lg shadow-primary/15 transition hover:-translate-y-0.5 hover:opacity-90"
              >
                Analyze my AI costs <ArrowRight className="size-4" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center justify-center rounded-xl border border-border bg-card px-6 py-3.5 font-semibold transition hover:bg-accent"
              >
                See how it works
              </a>
            </div>

            <div className="mt-9 flex flex-wrap gap-x-6 gap-y-3 text-sm text-muted-foreground">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-primary" />
                Free to analyze
              </span>
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-primary" />
                No account required
              </span>
              <span className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-primary" />
                Transparent recommendations
              </span>
            </div>
          </div>

          <div className="relative mx-auto w-full max-w-lg">
            <div className="absolute -inset-5 rounded-[2rem] bg-accent/60 blur-2xl" />
            <div className="relative rounded-3xl border border-border bg-card p-6 shadow-2xl shadow-primary/5 sm:p-8">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">
                    Monthly AI spending
                  </p>
                  <p className="mt-1 text-3xl font-bold tracking-tight">
                    $4,820.00
                  </p>
                </div>
                <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-primary">
                  <CircleDollarSign className="size-6" />
                </div>
              </div>

              <div className="my-7 h-px bg-border" />

              <div className="space-y-5">
                <div>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="font-medium">Current estimated spend</span>
                    <span className="font-semibold">$4,820</span>
                  </div>
                  <div className="h-3 overflow-hidden rounded-full bg-muted">
                    <div className="h-full w-full rounded-full bg-muted-foreground/50" />
                  </div>
                </div>

                <div>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="font-medium">Illustrative optimized spend</span>
                    <span className="font-semibold text-primary">$2,940</span>
                  </div>
                  <div className="h-3 overflow-hidden rounded-full bg-muted">
                    <div className="h-full w-[61%] rounded-full bg-primary" />
                  </div>
                </div>
              </div>

              <div className="mt-7 rounded-2xl bg-accent/70 p-5">
                <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                  <Sparkles className="size-4" />
                  Potential monthly savings
                </div>
                <div className="mt-2 flex items-end justify-between">
                  <p className="text-4xl font-bold tracking-tight text-foreground">
                    $1,880
                  </p>
                  <span className="rounded-full bg-background px-3 py-1 text-sm font-bold text-primary">
                    39% less
                  </span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  Illustrative figures for demonstration, not actual customer
                  results.
                </p>
              </div>

              <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
                <ShieldCheck className="size-5 text-primary" />
                Cost recommendations with transparent assumptions
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="border-y border-border bg-card/50">
        <div className="mx-auto max-w-7xl px-6 py-24 lg:px-8">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-primary">
              What Spendcy does
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              Better AI economics start with better decisions.
            </h2>
            <p className="mt-5 leading-7 text-muted-foreground">
              A practical approach to understanding, evaluating and optimizing
              your LLM infrastructure costs.
            </p>
          </div>

          <div className="mt-14 grid gap-6 md:grid-cols-3">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-border bg-background p-7 transition hover:-translate-y-1 hover:shadow-lg"
                >
                  <div className="flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
                    <Icon className="size-6" />
                  </div>
                  <h3 className="mt-6 text-lg font-bold">{feature.title}</h3>
                  <p className="mt-3 leading-7 text-muted-foreground">
                    {feature.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-24 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.18em] text-primary">
              Simple by design
            </p>
            <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
              From usage to actionable savings.
            </h2>
            <p className="mt-5 max-w-lg leading-7 text-muted-foreground">
              You understand your workloads. Spendcy helps you understand what
              they should cost and where you can optimize.
            </p>
          </div>

          <div className="space-y-4">
            {steps.map((step, index) => (
              <div
                key={step}
                className="flex items-center gap-5 rounded-2xl border border-border bg-card p-5"
              >
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent font-bold text-primary">
                  0{index + 1}
                </div>
                <p className="font-semibold">{step}</p>
                <ArrowRight className="ml-auto size-5 text-muted-foreground" />
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="why-spendcy" className="bg-primary text-primary-foreground">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 px-6 py-16 md:flex-row md:items-center lg:px-8">
          <div>
            <p className="text-sm font-semibold text-primary-foreground/70">
              Make every token count
            </p>
            <h2 className="mt-3 max-w-2xl text-3xl font-bold tracking-tight sm:text-4xl">
              Smarter model choices. Lower infrastructure costs.
            </h2>
          </div>
          <Link
            href="/analyze"
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-background px-6 py-3.5 font-semibold text-foreground transition hover:opacity-90"
          >
            Get started <ArrowRight className="size-4" />
          </Link>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-6 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between lg:px-8">
          <p className="font-bold tracking-tight text-foreground">spendcy</p>
          <p>Your AI spend, under control.</p>
          <p>© 2026 Spendcy. Built for smarter AI economics.</p>
        </div>
      </footer>
    </main>
  );
}
