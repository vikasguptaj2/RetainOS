import { Suspense } from "react";
import { EmptyState } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { listMerchantOrders } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";
import { formatCents } from "@/lib/utils/money";

function toneForOrderStatus(
  status: string
): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (status === "delivered") return "success";
  if (status === "partially_returned" || status === "returned") return "warning";
  if (status === "cancelled") return "danger";
  return "accent";
}

async function MerchantOrdersContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const rows = await listMerchantOrders(membership.merchantId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Orders Ledger
          </h1>
          <p className="text-xs text-muted-foreground">
            All orders placed under {membership.merchantName}, including simulated demo checkouts.
          </p>
        </div>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {rows.length} orders
        </span>
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title="No merchant orders yet"
          description="Customer checkouts from the demo storefront will appear in real time."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Order History</CardTitle>
            <CardDescription>
              Customer ownership, fulfillment status, and settlement totals in minor units.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Order #</th>
                    <th className="px-5 py-3 font-medium">Customer</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Mode</th>
                    <th className="px-5 py-3 text-right font-medium">Total</th>
                    <th className="px-5 py-3 font-medium">Placed</th>
                    <th className="px-5 py-3 font-medium">Delivered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((order) => (
                    <tr key={order.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-mono font-semibold text-foreground">
                        {order.orderNumber}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">
                          {order.customerName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {order.customerEmail}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={toneForOrderStatus(order.status)}>
                          {order.status.replaceAll("_", " ")}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone="neutral">
                          {order.isSimulated ? "Simulated" : "Standard"}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono font-medium tabular-nums text-foreground">
                        {formatCents(order.totalCents, order.currency)}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[11px] text-muted-foreground">
                        {new Date(order.placedAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[11px] text-muted-foreground">
                        {order.deliveredAt
                          ? new Date(order.deliveredAt).toLocaleDateString("en-US", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })
                          : "Pending"}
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

export default function MerchantOrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading merchant orders...
        </div>
      }
    >
      <MerchantOrdersContent />
    </Suspense>
  );
}
