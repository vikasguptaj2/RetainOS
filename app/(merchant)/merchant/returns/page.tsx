import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Flag, Search } from "lucide-react";
import { EmptyState } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { listMerchantReturns } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";
import { formatCents } from "@/lib/utils/money";

const STATUS_TABS = [
  { id: "all", label: "All" },
  { id: "MANUAL_REVIEW", label: "Manual Review" },
  { id: "REFUND_REQUESTED", label: "Refund Queue" },
  { id: "TROUBLESHOOTING", label: "Troubleshooting" },
  { id: "EXCHANGE_OFFERED", label: "Exchange Offered" },
  { id: "EXCHANGE_ACCEPTED", label: "Exchanged" },
  { id: "RESOLVED", label: "Resolved" },
  { id: "COMPLETED", label: "Completed" },
  { id: "REJECTED", label: "Rejected" },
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

function buildStatusHref(statusId: string, q?: string) {
  const qs = new URLSearchParams();
  if (statusId !== "all") qs.set("status", statusId);
  if (q?.trim()) qs.set("q", q.trim());
  const str = qs.toString();
  return str ? `/merchant/returns?${str}` : "/merchant/returns";
}

async function MerchantReturnsInboxContent({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<{ status?: string; q?: string }>;
}) {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const sp = await searchParamsPromise;
  const activeStatus = sp.status || "all";
  const searchQuery = sp.q?.trim() || "";

  const rows = await listMerchantReturns(
    membership.merchantId,
    activeStatus,
    searchQuery
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Returns Inbox
          </h1>
          <p className="text-xs text-muted-foreground">
            Review uploaded customer evidence, margin projections, and troubleshooting logs.
          </p>
        </div>

        <form method="GET" action="/merchant/returns" className="flex items-center gap-2">
          {activeStatus !== "all" ? (
            <input type="hidden" name="status" value={activeStatus} />
          ) : null}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="search"
              name="q"
              defaultValue={searchQuery}
              placeholder="Search return #, order #, customer..."
              className="h-8 w-56 rounded-md border border-border bg-surface pl-8 pr-3 text-xs text-foreground placeholder:text-zinc-400"
            />
          </div>
          <button
            type="submit"
            className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted cursor-pointer"
          >
            Search
          </button>
        </form>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {STATUS_TABS.map((tab) => {
          const isCurrent = activeStatus === tab.id;
          return (
            <Link
              key={tab.id}
              href={buildStatusHref(tab.id, searchQuery)}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                isCurrent
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-surface text-muted-foreground hover:bg-surface-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No return requests match this filter"
          description="Clear search filters or select All to view all tenant returns."
          action={
            activeStatus !== "all" || searchQuery ? (
              <Link
                href="/merchant/returns"
                className="inline-flex h-8 items-center rounded-md border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-muted"
              >
                Reset filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Return Requests ({rows.length})</CardTitle>
            <CardDescription>
              Scoped strictly to tenant {membership.merchantName}.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Return #</th>
                    <th className="px-5 py-3 font-medium">Order</th>
                    <th className="px-5 py-3 font-medium">Customer</th>
                    <th className="px-5 py-3 font-medium">Reason</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Outcome</th>
                    <th className="px-5 py-3 text-right font-medium">Refund</th>
                    <th className="px-5 py-3 font-medium">Requested</th>
                    <th className="px-5 py-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-mono font-semibold text-foreground">
                        <div className="flex items-center gap-1.5">
                          <span>{row.returnNumber}</span>
                          {row.requiresManualReview ? (
                            <span title="Requires manual review">
                              <Flag className="h-3.5 w-3.5 text-amber-600" />
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-muted-foreground">
                        {row.orderNumber}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">
                          {row.customerName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {row.customerEmail}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 capitalize text-foreground">
                        {row.primaryReason.replaceAll("_", " ")}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={toneForStatus(row.status)}>
                          {row.status.replaceAll("_", " ")}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 capitalize text-muted-foreground">
                        {row.resolutionOutcome
                          ? row.resolutionOutcome.replaceAll("_", " ")
                          : "—"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-foreground">
                        {row.refundAmountCents !== null && row.refundAmountCents > 0
                          ? formatCents(row.refundAmountCents, row.currency)
                          : "—"}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[11px] text-muted-foreground">
                        {new Date(row.requestedAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                        })}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={`/merchant/returns/${row.id}`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground hover:bg-surface-muted"
                        >
                          Review
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function MerchantReturnsInboxPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading returns inbox...
        </div>
      }
    >
      <MerchantReturnsInboxContent searchParamsPromise={searchParams} />
    </Suspense>
  );
}
