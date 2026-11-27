import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Package } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { listCustomerOrders } from "@/features/orders/service";
import { EmptyState } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/utils/money";

async function OrdersListContent() {
  const viewer = await requireViewerForPage("/account/orders");
  const orders = await listCustomerOrders(viewer);

  if (orders.length === 0) {
    return (
      <EmptyState
        title="No orders found"
        description="You haven't placed any simulated orders yet."
        action={
          <Link
            href="/store"
            className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-xs font-medium text-accent-foreground"
          >
            Browse Demo Store
          </Link>
        }
      />
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Order History</CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">Order #</th>
                <th className="px-5 py-3 font-medium">Merchant</th>
                <th className="px-5 py-3 font-medium">Placed</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 text-right font-medium">Total</th>
                <th className="px-5 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {orders.map((order) => (
                <tr key={order.id} className="hover:bg-surface-muted/40">
                  <td className="px-5 py-3.5 font-mono font-semibold text-foreground">
                    <span className="inline-flex items-center gap-2">
                      <Package className="h-3.5 w-3.5 text-muted-foreground" />
                      {order.orderNumber}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground">
                    {order.merchantName}
                  </td>
                  <td className="px-5 py-3.5 text-muted-foreground tabular-nums">
                    {new Date(order.placedAt).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </td>
                  <td className="px-5 py-3.5">
                    <Badge
                      tone={order.status === "delivered" ? "success" : "neutral"}
                    >
                      {order.status}
                    </Badge>
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono font-semibold tabular-nums">
                    {formatCents(order.totalCents, order.currency)}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <Link
                      href={`/account/orders/${order.id}`}
                      className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                    >
                      View / Return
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
  );
}

export default function CustomerOrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="h-80 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <OrdersListContent />
    </Suspense>
  );
}
