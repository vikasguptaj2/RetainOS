import { Suspense } from "react";
import Link from "next/link";
import { RecoveryVsRefundChart } from "@/components/charts/recovery-charts";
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
import { requireMerchantAccess } from "@/lib/auth/guards";
import { formatBpsAsPercent, formatCents } from "@/lib/utils/money";

const WINDOWS: Array<{ id: AnalyticsWindow; label: string }> = [
  { id: "7d", label: "7 Days" },
  { id: "30d", label: "30 Days" },
  { id: "90d", label: "90 Days" },
  { id: "all", label: "All Time" },
];

function buildRevenueHref(window: AnalyticsWindow, productId: string | null) {
  const qs = new URLSearchParams();
  qs.set("window", window);
  if (productId) qs.set("productId", productId);
  return `/merchant/revenue?${qs.toString()}`;
}

async function RevenueRecoveryContent({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<{ window?: string; productId?: string }>;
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

  const analytics = await getMerchantAnalytics({
    merchantId: membership.merchantId,
    window: selectedWindow,
    productId: sp.productId,
  });
  const { kpis, productsFilterOptions, selectedProductId } = analytics;
  const currency = membership.currency || "USD";

  const grossPlusAvoided =
    kpis.retainedExchangeRevenueCents +
    kpis.estimatedAvoidedReturnCostCents -
    kpis.simulatedRefundsCents;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Revenue Recovery Ledger
          </h1>
          <p className="text-xs text-muted-foreground">
            Financial separation between simulated order/exchange cashflows and policy-estimated avoided logistics costs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form method="GET" action="/merchant/revenue" className="flex items-center gap-1.5">
            <input type="hidden" name="window" value={selectedWindow} />
            <select
              name="productId"
              defaultValue={selectedProductId ?? ""}
              aria-label="Filter analytics by product"
              className="h-8 rounded-md border border-border bg-surface px-2.5 text-xs text-foreground"
            >
              <option value="">All Products</option>
              {productsFilterOptions.map((prod) => (
                <option key={prod.id} value={prod.id}>
                  {prod.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted cursor-pointer"
            >
              Filter
            </button>
          </form>

          <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-1">
            {WINDOWS.map((w) => {
              const active = selectedWindow === w.id;
              return (
                <Link
                  key={w.id}
                  href={buildRevenueHref(w.id, selectedProductId)}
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
      </div>

      {/* Explicit Metric Classification Notice */}
      <div className="rounded-md border border-border bg-surface-muted/50 px-4 py-3 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Metric methodology: </span>
        Order captures, exchange settlements, and refunds reflect{" "}
        <span className="font-medium text-foreground">simulated sandbox ledger events</span>.
        Avoided shipping &amp; handling figures are{" "}
        <span className="font-medium text-foreground">policy-estimated savings</span>{" "}
        computed from your merchant return policy rates, distinct from accounting profit.
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Gross Order Volume</p>
              <Badge tone="neutral">Simulated</Badge>
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
              {formatCents(kpis.grossOrderVolumeCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              {kpis.totalOrders} orders in window
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Retained Exchange Revenue</p>
              <Badge tone="success">Retained</Badge>
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-accent">
              {formatCents(kpis.retainedExchangeRevenueCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Upsell delta: {formatCents(kpis.exchangeUpsellCents, currency, { showSign: true })}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Projected Exchange Margin</p>
              <Badge tone="accent">Margin</Badge>
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
              {formatCents(kpis.projectedExchangeMarginCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Net of replacement COGS across {kpis.exchangesAcceptedCount} exchanges
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="flex items-center justify-between">
              <p className="text-xs text-muted-foreground">Est. Avoided Return Cost</p>
              <Badge tone="warning">Estimated</Badge>
            </div>
            <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">
              {formatCents(kpis.estimatedAvoidedReturnCostCents, currency)}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
              Net balance vs. refunds:{" "}
              {formatCents(grossPlusAvoided, currency, { showSign: true })}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Daily Recovery &amp; Refund Flows ({selectedWindow})</CardTitle>
          <CardDescription>
            Retained exchange settlements, estimated avoided return logistics costs, and simulated refunds by day.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <RecoveryVsRefundChart
            data={analytics.dailyRecoverySeries}
            currency={currency}
          />
        </CardContent>
      </Card>

      {/* Product-level Return Performance */}
      <Card>
        <CardHeader>
          <CardTitle>SKU Return &amp; Recovery Breakdown</CardTitle>
          <CardDescription>
            Ordered units vs. returned units per SKU during selected window.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {analytics.productPerformance.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">
              No product order or return volume recorded in this window.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Product</th>
                    <th className="px-5 py-3 font-medium">SKU</th>
                    <th className="px-5 py-3 text-right font-medium">Units Ordered</th>
                    <th className="px-5 py-3 text-right font-medium">Units Returned</th>
                    <th className="px-5 py-3 text-right font-medium">Return Rate</th>
                    <th className="px-5 py-3 font-medium">Dominant Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {analytics.productPerformance.map((row) => (
                    <tr key={row.sku} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3 font-medium text-foreground">
                        {row.productName}
                      </td>
                      <td className="px-5 py-3 font-mono text-muted-foreground">
                        {row.sku}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        {row.unitsOrdered}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        {row.unitsReturned}
                      </td>
                      <td className="px-5 py-3 text-right font-mono tabular-nums">
                        <Badge
                          tone={
                            row.returnRateBps >= 3000
                              ? "danger"
                              : row.returnRateBps >= 1500
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {formatBpsAsPercent(row.returnRateBps)}
                        </Badge>
                      </td>
                      <td className="px-5 py-3 capitalize text-muted-foreground">
                        {row.topReason ? row.topReason.replaceAll("_", " ") : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function MerchantRevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string; productId?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading revenue recovery ledger...
        </div>
      }
    >
      <RevenueRecoveryContent searchParamsPromise={searchParams} />
    </Suspense>
  );
}
