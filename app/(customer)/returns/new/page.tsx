import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { getCustomerOrderDetail, listCustomerOrders } from "@/features/orders/service";
import { ReturnInitClient } from "@/components/customer/return-init-client";
import { EmptyState } from "@/components/shared/state-blocks";

async function NewReturnContent({
  searchParams,
}: {
  searchParams: Promise<{ orderId?: string }>;
}) {
  const [viewer, query] = await Promise.all([
    requireViewerForPage("/returns/new"),
    searchParams,
  ]);

  let orderId = query.orderId;
  if (!orderId) {
    const orders = await listCustomerOrders(viewer);
    const firstDelivered = orders.find((o) => o.status === "delivered");
    orderId = firstDelivered?.id;
  }

  if (!orderId) {
    return (
      <EmptyState
        title="No delivered orders available for return"
        description="Only delivered orders within the return window can initiate a return."
        action={
          <Link
            href="/account/orders"
            className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-xs font-medium text-accent-foreground"
          >
            View My Orders
          </Link>
        }
      />
    );
  }

  const detail = await getCustomerOrderDetail(viewer, orderId);
  if (!detail) {
    return (
      <EmptyState
        title="Order not found"
        description="This order does not exist or belongs to another customer account."
        action={
          <Link
            href="/account/orders"
            className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-xs font-medium"
          >
            Back to Orders
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <Link
        href={`/account/orders/${detail.order.id}`}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to {detail.order.orderNumber}
      </Link>

      <ReturnInitClient
        orderId={detail.order.id}
        orderNumber={detail.order.orderNumber}
        currency={detail.order.currency}
        items={detail.items}
      />
    </div>
  );
}

export default function NewReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ orderId?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <NewReturnContent searchParams={searchParams} />
    </Suspense>
  );
}
