import { Suspense } from "react";
import Link from "next/link";
import { ArrowRight, Package, RotateCcw, Store } from "lucide-react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { listCustomerOrders } from "@/features/orders/service";
import { ProfileForm } from "@/components/customer/profile-form";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/utils/money";

async function AccountContent({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const [viewer, params] = await Promise.all([
    requireViewerForPage("/account"),
    searchParams,
  ]);
  const orders = await listCustomerOrders(viewer);

  return (
    <div className="space-y-6">
      {params.notice === "merchant_access_required" ? (
        <FormBanner
          tone="error"
          message="Merchant workspace access requires a verified merchant membership record. Customer accounts cannot enter merchant consoles."
        />
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Welcome, {viewer.fullName}
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage your profile, inspect orders, and resolve returns or exchanges.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/store"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-muted"
          >
            <Store className="h-3.5 w-3.5" />
            Shop Demo Store
          </Link>
          <Link
            href="/returns"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground hover:bg-[#115e59]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            My Returns
          </Link>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Profile Details</CardTitle>
              <CardDescription>Synced with Supabase Auth &amp; public.profiles</CardDescription>
            </CardHeader>
            <CardContent>
              <ProfileForm
                initialFullName={viewer.fullName}
                email={viewer.email}
              />
            </CardContent>
          </Card>

          {viewer.merchantMemberships.length > 0 ? (
            <Card className="border-accent/40 bg-accent-soft/40">
              <CardHeader>
                <CardTitle>Merchant Access</CardTitle>
                <CardDescription>
                  Verified tenant memberships for this account.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {viewer.merchantMemberships.map((m) => (
                  <Link
                    key={m.memberId}
                    href="/merchant"
                    className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium hover:border-accent"
                  >
                    <span>
                      {m.merchantName}{" "}
                      <span className="text-muted-foreground">({m.role})</span>
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-accent" />
                  </Link>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>

        <Card>
          <CardHeader className="flex-row items-center justify-between">
            <div>
              <CardTitle>Recent Orders ({orders.length})</CardTitle>
              <CardDescription>
                Open any delivered order to initiate troubleshooting, exchange, or refund.
              </CardDescription>
            </div>
            <Link
              href="/account/orders"
              className="text-xs font-medium text-accent hover:underline"
            >
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {orders.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                No orders yet. Visit the{" "}
                <Link href="/store" className="text-accent underline">
                  Demo Storefront
                </Link>{" "}
                to place a simulated order.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {orders.slice(0, 6).map((order) => (
                  <Link
                    key={order.id}
                    href={`/account/orders/${order.id}`}
                    className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0 hover:bg-surface-muted/40 rounded px-2 -mx-2 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Package className="h-4 w-4 text-muted-foreground" />
                      <div>
                        <p className="font-mono text-xs font-semibold text-foreground">
                          {order.orderNumber}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {order.merchantName} ·{" "}
                          {new Date(order.placedAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge
                        tone={order.status === "delivered" ? "success" : "neutral"}
                      >
                        {order.status}
                      </Badge>
                      <span className="font-mono text-xs font-semibold tabular-nums">
                        {formatCents(order.totalCents, order.currency)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <AccountContent searchParams={searchParams} />
    </Suspense>
  );
}
