import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Camera,
  CheckCircle2,
  GitCompareArrows,
  LifeBuoy,
  Radar,
  ShieldCheck,
  Store,
} from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { Badge } from "@/components/ui/badge";

const PILLARS = [
  {
    icon: Camera,
    title: "Visual Evidence Verification",
    description:
      "Private tenant-scoped photo capture with magic-byte checks, signed URLs, and structured assessment records routed cleanly to manual review when uncertain.",
  },
  {
    icon: LifeBuoy,
    title: "Manual-Grounded Hybrid RAG Troubleshooting",
    description:
      "Searches product manuals and troubleshooting guides via 1536d pgvector semantic similarity fused with PostgreSQL full-text search (RRF) in up to 3 skippable steps before refund or exchange.",
  },
  {
    icon: GitCompareArrows,
    title: "Margin-Aware Exchange Engine",
    description:
      "Recommends compatible in-stock replacements enforcing merchant minimum margin (bps) and discount ceilings, with atomic row-guarded inventory reservation.",
  },
  {
    icon: BarChart3,
    title: "Transparent Revenue Recovery",
    description:
      "Separates simulated exchange revenue, customer price deltas, and estimated avoided return logistics rather than blurring gross volume into profit.",
  },
  {
    icon: Radar,
    title: "SKU Root Cause Radar",
    description:
      "Aggregates return reasons, SKU return rates, and verified review signals to flag systemic product or packaging defects before they compound.",
  },
  {
    icon: ShieldCheck,
    title: "Auditable & Non-Manipulative",
    description:
      "Every state transition, inventory movement, and financial event is logged immutably. Legitimate refund paths remain transparent and accessible.",
  },
];

const PIPELINE_STEPS = [
  {
    stage: "01 · Eligibility & Policy",
    detail: "Verifies order ownership, delivery window, quantity, and return reason rules.",
    status: "Deterministic",
  },
  {
    stage: "02 · Private Evidence",
    detail: "Validates JPEG/PNG/WebP magic bytes and stores under merchant/customer/return path.",
    status: "Private Bucket",
  },
  {
    stage: "03 · Guided Troubleshooting",
    detail: "Retrieves up to 3 grounded steps via Hybrid RAG; customer can resolve or skip anytime.",
    status: "Max 3 Steps",
  },
  {
    stage: "04 · Exchange or Refund",
    detail: "Computes margin-safe replacement offers or processes policy-compliant refund.",
    status: "Atomic TX",
  },
];

export default function HomePage() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <BrandMark subtitle="Code to Cart Prototype" />
          <nav className="hidden items-center gap-6 text-xs font-medium text-muted-foreground md:flex">
            <a href="#workflow" className="hover:text-foreground transition-colors">
              Resolution Flow
            </a>
            <a href="#pillars" className="hover:text-foreground transition-colors">
              Capabilities
            </a>
            <a href="#demo-scenarios" className="hover:text-foreground transition-colors">
              Demo Scenarios
            </a>
          </nav>
          <div className="flex items-center gap-2.5">
            <Link
              href="/store"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted transition-colors"
            >
              Demo Store
            </Link>
            <Link
              href="/login"
              className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground hover:bg-[#115e59] transition-colors"
            >
              Sign in
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="border-b border-border bg-surface">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:py-20">
            <div className="flex flex-col justify-center">
              <div className="mb-4 flex items-center gap-2">
                <Badge tone="accent">Return-to-Exchange Operating System</Badge>
                <Badge tone="neutral">PostgreSQL + Drizzle + Supabase</Badge>
              </div>
              <h1 className="max-w-xl text-3xl font-semibold tracking-tight text-foreground sm:text-4xl sm:leading-[1.15]">
                Turn e-commerce returns into resolved issues and profitable exchanges.
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                RetainOS replaces passive refund forms with an auditable resolution layer: manual-grounded troubleshooting, private visual evidence assessment, margin-verified replacement offers, and SKU-level root cause intelligence.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/store"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:bg-[#115e59] transition-colors"
                >
                  <Store className="h-4 w-4" />
                  Launch Demo Storefront
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/merchant"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-surface-muted transition-colors"
                >
                  Open Merchant Console
                </Link>
                <Link
                  href="/login"
                  className="inline-flex h-10 items-center px-3 text-sm font-medium text-accent hover:underline"
                >
                  Demo Sign-In Accounts
                </Link>
              </div>
            </div>

            {/* Live Deterministic State Machine Blueprint */}
            <div className="rounded-lg border border-border bg-background p-5">
              <div className="flex items-center justify-between border-b border-border pb-3">
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Resolution Pipeline Architecture
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Non-manipulative · Refund always available by policy
                  </p>
                </div>
                <Badge tone="success">Active</Badge>
              </div>
              <div className="mt-4 space-y-2.5">
                {PIPELINE_STEPS.map((step) => (
                  <div
                    key={step.stage}
                    className="rounded-md border border-border bg-surface px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {step.stage}
                      </span>
                      <span className="rounded bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                        {step.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{step.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Problem vs RetainOS Comparison */}
        <section id="workflow" className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface p-6">
              <p className="text-xs font-semibold text-rose-700">
                Conventional Return Portals
              </p>
              <h2 className="mt-1 text-lg font-semibold text-foreground">
                Blind refunds with zero diagnostic feedback
              </h2>
              <ul className="mt-4 space-y-2.5 text-xs text-muted-foreground">
                <li>• Customers return working hardware over simple setup confusion (missing protective pin film, port wattage split).</li>
                <li>• Compatibility returns default straight to cash refunds instead of offering the right compatible SKU.</li>
                <li>• Reverse logistics cost and SKU defect patterns stay hidden in support tickets.</li>
              </ul>
            </div>

            <div className="rounded-lg border border-accent/30 bg-surface p-6">
              <p className="text-xs font-semibold text-accent">
                RetainOS Resolution Layer
              </p>
              <h2 className="mt-1 text-lg font-semibold text-foreground">
                Diagnostic resolution backed by merchant economics
              </h2>
              <ul className="mt-4 space-y-2.5 text-xs text-muted-foreground">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>Resolves preventable issues first with product-specific manual steps (skippable, max 3 attempts).</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>Scores candidate exchanges against live stock, compatibility groups, and minimum margin rules.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                  <span>Surfaces recurring SKU defect clusters on the merchant Root Cause Radar.</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Capabilities */}
        <section id="pillars" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="mb-6">
            <h2 className="text-lg font-semibold text-foreground">
              Core Operating Capabilities
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Every module runs against live Supabase PostgreSQL tables, transactional inventory, and private storage.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div
                  key={pillar.title}
                  className="rounded-lg border border-border bg-surface p-5"
                >
                  <Icon className="h-4 w-4 text-accent" />
                  <h3 className="mt-3 text-sm font-semibold text-foreground">
                    {pillar.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                    {pillar.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Demo Scenarios */}
        <section
          id="demo-scenarios"
          className="mx-auto max-w-6xl px-4 py-10 sm:px-6"
        >
          <div className="rounded-lg border border-border bg-surface p-6">
            <div className="flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Pre-Seeded End-to-End Scenarios
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Sign in via the demo switcher on the login screen to test each customer &amp; merchant flow.
                </p>
              </div>
              <Link
                href="/login"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-medium text-accent-foreground hover:bg-[#115e59] transition-colors"
              >
                Open Demo Login
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {[
                {
                  id: "Scenario A",
                  title: "Troubleshooting Save",
                  text: "Initiate return on AP-ORD-1001 PulseBuds Pro ('not_working') and follow guided manual steps to resolve.",
                },
                {
                  id: "Scenario B",
                  title: "Margin-Aware Exchange",
                  text: "Return AP-ORD-1001 VoltCore 65W ('compatibility') and accept VoltCore 100W/140W replacement.",
                },
                {
                  id: "Scenario C",
                  title: "Evidence & Manual Review",
                  text: "Upload photo evidence for damaged AP-ORD-1002 Light Bar; verify merchant inspection & refund path.",
                },
                {
                  id: "Scenario D",
                  title: "Root Cause Radar",
                  text: "Open Merchant Console → Root Cause Radar to inspect recurring PulseBuds Pro contact patterns.",
                },
                {
                  id: "Scenario E",
                  title: "Multi-Tenant Isolation",
                  text: "Verify Maya cannot read Alex's orders, and NordicThread cannot access ApexPulse returns.",
                },
              ].map((sc) => (
                <div
                  key={sc.id}
                  className="rounded-md border border-border bg-background p-3.5"
                >
                  <p className="font-mono text-[11px] font-semibold text-accent">
                    {sc.id}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    {sc.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    {sc.text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:px-6">
          <span>RetainOS — Simulated demo commerce &amp; resolution environment.</span>
          <div className="flex gap-4">
            <Link href="/store" className="hover:text-foreground">
              Storefront
            </Link>
            <Link href="/account" className="hover:text-foreground">
              Customer Portal
            </Link>
            <Link href="/merchant" className="hover:text-foreground">
              Merchant Console
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
