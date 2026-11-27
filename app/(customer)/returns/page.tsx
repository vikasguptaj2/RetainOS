import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Plus, RotateCcw } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { listCustomerReturns } from "@/features/returns/service";
import { EmptyState } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

function toneForStatus(status: string): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (status === "COMPLETED" || status === "RESOLVED" || status === "EXCHANGE_ACCEPTED") {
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

async function ReturnsListContent() {
  const viewer = await requireViewerForPage("/returns");
  const rows = await listCustomerReturns(viewer);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Returns &amp; Exchanges
          </h1>
          <p className="text-xs text-muted-foreground">
            Track troubleshooting sessions, uploaded evidence, instant exchanges, and refunds.
          </p>
        </div>
        <Link
          href="/account/orders"
          className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-medium text-accent-foreground hover:bg-[#115e59]"
        >
          <Plus className="h-3.5 w-3.5" />
          Start New Return from Order
        </Link>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No return requests yet"
          description="Open any delivered order to start guided troubleshooting, an instant exchange, or a policy refund."
          action={
            <Link
              href="/account/orders"
              className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-xs font-medium hover:bg-surface-muted"
            >
              View Delivered Orders
            </Link>
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Your Return Requests ({rows.length})</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Return #</th>
                    <th className="px-5 py-3 font-medium">Order</th>
                    <th className="px-5 py-3 font-medium">Merchant</th>
                    <th className="px-5 py-3 font-medium">Reason</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 text-right font-medium">Workspace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-mono font-semibold text-foreground">
                        <span className="inline-flex items-center gap-2">
                          <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
                          {row.returnNumber}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-muted-foreground">
                        {row.orderNumber}
                      </td>
                      <td className="px-5 py-3.5 text-muted-foreground">
                        {row.merchantName}
                      </td>
                      <td className="px-5 py-3.5 capitalize text-foreground">
                        {row.primaryReason.replaceAll("_", " ")}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={toneForStatus(row.status)}>
                          {row.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <Link
                          href={`/returns/${row.id}`}
                          className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                        >
                          Open Workspace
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

export default function ReturnsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-80 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <ReturnsListContent />
    </Suspense>
  );
}
