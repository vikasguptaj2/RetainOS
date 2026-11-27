import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, RotateCcw, Truck } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { getCustomerOrderDetail } from "@/features/orders/service";
import { simulateOrderDeliveryAction } from "@/features/orders/actions";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/utils/money";

async function OrderDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ confirmed?: string }>;
}) {
  const [{ orderId }, query, viewer] = await Promise.all([
    params,
    searchParams,
    requireViewerForPage("/account/orders"),
  ]);

  const detail = await getCustomerOrderDetail(viewer, orderId);
  if (!detail) {
    notFound();
  }

  const { order, items } = detail;

  return (
    <div className="space-y-6">
      <Link
        href="/account/orders"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to orders
      </Link>

      {query.confirmed === "1" ? (
        <FormBanner
          tone="success"
          message={`Simulated order ${order.orderNumber} confirmed! Inventory has been updated in PostgreSQL.`}
        />
      ) : null}

      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-mono text-lg font-semibold text-foreground">
              {order.orderNumber}
            </h1>
            <Badge tone={order.status === "delivered" ? "success" : "neutral"}>
              {order.status}
            </Badge>
            {order.isSimulated ? (
              <Badge tone="neutral">Simulated Demo Order</Badge>
            ) : null}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {order.merchantName} · Placed{" "}
            {new Date(order.placedAt).toLocaleDateString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
            {order.deliveredAt
              ? ` · Delivered ${new Date(order.deliveredAt).toLocaleDateString("en-US", {
                  month: "short",
                  day: "numeric",
                })}`
              : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {order.status !== "delivered" && order.isSimulated ? (
            <form action={simulateOrderDeliveryAction}>
              <input type="hidden" name="orderId" value={order.id} />
              <Button type="submit" variant="secondary" size="md">
                <Truck className="h-4 w-4" />
                Simulate Delivery Now
              </Button>
            </form>
          ) : null}

          {order.status === "delivered" ? (
            <Link
              href={`/returns/new?orderId=${order.id}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-medium text-accent-foreground hover:bg-[#115e59]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Start Return / Troubleshoot
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle>Order Items</CardTitle>
            <CardDescription>
              Select &ldquo;Start Return / Troubleshoot&rdquo; on delivered orders to begin resolution.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"
              >
                <div>
                  <Link
                    href={`/store/${item.productSlug}?merchant=${order.merchantSlug}`}
                    className="text-sm font-semibold text-foreground hover:text-accent"
                  >
                    {item.productTitleSnapshot}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {item.variantTitleSnapshot} ·{" "}
                    <span className="font-mono">{item.skuSnapshot}</span> · Qty{" "}
                    {item.quantity}
                  </p>
                </div>
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {formatCents(item.lineTotalCents, item.currency)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle>Payment &amp; Shipping</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="space-y-1">
              <p className="font-medium text-foreground">Ship to</p>
              <p className="text-muted-foreground">
                {order.shippingAddressJson.recipientName}
                <br />
                {order.shippingAddressJson.line1}
                <br />
                {order.shippingAddressJson.city},{" "}
                {order.shippingAddressJson.state}{" "}
                {order.shippingAddressJson.postalCode}
              </p>
            </div>
            <div className="border-t border-border pt-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-mono tabular-nums">
                  {formatCents(order.subtotalCents, order.currency)}
                </span>
              </div>
              <div className="flex justify-between font-semibold text-sm text-foreground pt-1">
                <span>Total (Simulated)</span>
                <span className="font-mono tabular-nums">
                  {formatCents(order.totalCents, order.currency)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function CustomerOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ confirmed?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <OrderDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
