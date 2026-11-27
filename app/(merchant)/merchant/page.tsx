import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Inbox, ShieldAlert, TrendingUp } from "lucide-react";
import {
  RecoveryVsRefundChart,
  ReturnReasonsChart,
} from "@/components/charts/recovery-charts";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getMerchantAnalytics,
  type AnalyticsWindow,
} from "@/features/analytics/queries";
import { listMerchantRootCauseFindings } from "@/features/analytics/root-cause";
import { listMerchantReturns } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";
import { formatBpsAsPercent, formatCents } from "@/lib/utils/money";

const WINDOWS: Array<{ id: AnalyticsWindow; label: string }> = [
  { id: "7d", label: "7D" },
  { id: "30d", label: "30D" },
  { id: "90d", label: "90D" },
  { id: "all", label: "All Time" },
];

function toneForStatus(
  status: string
): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (
    status === "COMPLETED" ||
    status === "RESOLVED" ||
    status === "EXCHANGE_ACCEPTED"
  ) {
    return "success";
  }
  if (status === "MANUAL_REVIEW" || status === "REFUND_REQUESTED") {
    return "warning";
  }
  if (status === "REJECTED" || status === "CANCELLED") {
    return "danger";
  }
  if (status === "TROUBLESHOOTING" || status === "EXCHANGE_OFFERED") {
    return "accent";
  }
  return "neutral";
}

function toneForSeverity(severity: string): "danger" | "warning" | "accent" | "neutral" {
  if (severity === "critical" || severity === "high") return "danger";
  if (severity === "medium") return "warning";
  return "accent";
}

async function MerchantOverviewContent({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<{ window?: string }>;
}) {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const sp = await searchParamsPromise;
  const rawWindow = sp.window ?? "90d";
  const selectedWindow: AnalyticsWindow =
    rawWindow === "7d" ||
    rawWindow === "30d" ||
    rawWindow === "90d" ||
    rawWindow === "all"
      ? rawWindow
      : "90d";

  const [analytics, recentReturns, rootCauses] = await Promise.all([
    getMerchantAnalytics({
      merchantId: membership.merchantId,
      window: selectedWindow,
    }),
    listMerchantReturns(membership.merchantId),
    listMerchantRootCauseFindings(membership.merchantId),
  ]);

  const { kpis } = analytics;
  const currency = membership.currency || "USD";

  return (
    <div className="space-y-6">
      {/* Header + Window Filter */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Operations Overview
          </h1>
          <p className="text-xs text-muted-foreground">
            Real-time return resolution, margin-aware exchanges, and SKU intelligence for{" "}
            <span className="font-medium text-foreground">
              {membership.merchantName}
            </span>
            .
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-1">
          {WINDOWS.map((w) => {
            const active = selectedWindow === w.id;
            return (
              <Link
                key={w.id}
                href={`/merchant?window=${w.id}`}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {w.label}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium text-muted-foreground">
              Retained Exchange Revenue (Simulated)
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatCents(kpis.retainedExchangeRevenueCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {kpis.exchangesAcceptedCount} exchanges ·{" "}
              {formatBpsAsPercent(kpis.exchangeConversionBps)} conversion
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium text-muted-foreground">
              Est. Avoided Return Cost
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-accent tabular-nums">
              {formatCents(kpis.estimatedAvoidedReturnCostCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Policy shipping + handling saved on {kpis.exchangesAcceptedCount + kpis.troubleshootingResolvedCount} saves
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium text-muted-foreground">
              Simulated Refunds Issued
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-rose-700 tabular-nums">
              {formatCents(kpis.simulatedRefundsCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {kpis.refundRequestsCount} refund requests ·{" "}
              {kpis.pendingReturns} open queue
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <p className="text-xs font-medium text-muted-foreground">
              Troubleshooting Save Rate
            </p>
            <p className="mt-2 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
              {formatBpsAsPercent(kpis.troubleshootingResolutionBps)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {kpis.troubleshootingResolvedCount} resolved · Overall return rate{" "}
              {formatBpsAsPercent(kpis.returnRateBps)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Charts */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-accent" />
                Daily Recovery vs. Simulated Refunds
              </CardTitle>
              <CardDescription>
                Aggregated from immutable `financial_events` ledger rows ({selectedWindow}).
              </CardDescription>
            </div>
            <Link
              href={`/merchant/revenue?window=${selectedWindow}`}
              className="text-xs font-medium text-accent hover:underline"
            >
              Ledger details →
            </Link>
          </CardHeader>
          <CardContent>
            <RecoveryVsRefundChart
              data={analytics.dailyRecoverySeries}
              currency={currency}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Return Reasons</CardTitle>
            <CardDescription>
              Primary customer reasons across {kpis.totalReturnRequests} requests.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReturnReasonsChart data={analytics.reasonDistribution} />
          </CardContent>
        </Card>
      </div>

      {/* Actionable Queues: Recent Returns + Root Cause Radar */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Inbox className="h-4 w-4 text-muted-foreground" />
                Recent Return Requests
              </CardTitle>
              <CardDescription>
                Latest customer return submissions requiring triage or resolution.
              </CardDescription>
            </div>
            <Link
              href="/merchant/returns"
              className="text-xs font-medium text-accent hover:underline"
            >
              View inbox →
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {recentReturns.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-muted-foreground">
                No returns recorded for this merchant yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 font-medium">Return</th>
                      <th className="px-5 py-3 font-medium">Customer</th>
                      <th className="px-5 py-3 font-medium">Reason</th>
                      <th className="px-5 py-3 font-medium">Status</th>
                      <th className="px-5 py-3 text-right font-medium">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {recentReturns.slice(0, 6).map((ret) => (
                      <tr key={ret.id} className="hover:bg-surface-muted/40">
                        <td className="px-5 py-3 font-mono font-medium text-foreground">
                          {ret.returnNumber}
                          <div className="text-[11px] font-normal text-muted-foreground">
                            {ret.orderNumber}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-foreground">
                          {ret.customerName}
                        </td>
                        <td className="px-5 py-3 capitalize text-muted-foreground">
                          {ret.primaryReason.replaceAll("_", " ")}
                        </td>
                        <td className="px-5 py-3">
                          <Badge tone={toneForStatus(ret.status)}>
                            {ret.status.replaceAll("_", " ")}
                          </Badge>
                        </td>
                        <td className="px-5 py-3 text-right">
                          <Link
                            href={`/merchant/returns/${ret.id}`}
                            className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                          >
                            Inspect
                            <ArrowRight className="h-3 w-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-700" />
                Root Cause Radar
              </CardTitle>
              <CardDescription>
                Recurring SKU defects and review clusters.
              </CardDescription>
            </div>
            <Link
              href="/merchant/root-cause"
              className="text-xs font-medium text-accent hover:underline"
            >
              Manage →
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            {rootCauses.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No SKU root cause alerts detected yet. Recompute from Root Cause Radar once returns accumulate.
              </p>
            ) : (
              rootCauses.slice(0, 4).map((finding) => (
                <div
                  key={finding.id}
                  className="rounded-md border border-border bg-surface-muted/30 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-foreground">
                      {finding.productName}
                    </span>
                    <Badge tone={toneForSeverity(finding.severity)}>
                      {finding.severity}
                    </Badge>
                  </div>
                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {finding.sku} · {formatBpsAsPercent(finding.returnRateBps)} return rate ({finding.returnCount}/{finding.orderCount})
                  </p>
                  <p className="text-xs text-muted-foreground line-clamp-2">
                    {finding.summary}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function MerchantOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading merchant analytics...
        </div>
      }
    >
      <MerchantOverviewContent searchParamsPromise={searchParams} />
    </Suspense>
  );
}
