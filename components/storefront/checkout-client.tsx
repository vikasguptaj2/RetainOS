"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Lock, PackageCheck } from "lucide-react";
import { useCart } from "@/components/storefront/cart-provider";
import { FormBanner, EmptyState } from "@/components/shared/state-blocks";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { placeSimulatedOrderAction } from "@/features/orders/actions";
import { formatCents } from "@/lib/utils/money";

export function CheckoutClient({ defaultName }: { defaultName: string }) {
  const router = useRouter();
  const { items, merchantSlug, subtotalCents, clearCart } = useCart();

  const [recipientName, setRecipientName] = useState(defaultName);
  const [line1, setLine1] = useState("420 Market Street, Suite 400");
  const [line2, setLine2] = useState("");
  const [city, setCity] = useState("San Francisco");
  const [state, setState] = useState("CA");
  const [postalCode, setPostalCode] = useState("94105");
  const [deliverImmediately, setDeliverImmediately] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`
  );

  if (items.length === 0) {
    return (
      <EmptyState
        title="No items in cart"
        description="Add products from the demo store before checking out."
        action={
          <Link
            href="/store"
            className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-xs font-medium text-accent-foreground"
          >
            Return to Store
          </Link>
        }
      />
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!merchantSlug) return;
    setSubmitting(true);
    setError(null);

    const res = await placeSimulatedOrderAction({
      merchantSlug,
      items: items.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      shippingAddress: {
        recipientName,
        line1,
        line2,
        city,
        state,
        postalCode,
        countryCode: "US",
      },
      deliverImmediately,
      idempotencyKey,
    });

    if (res.error || !res.orderId) {
      setError(res.error ?? "Unable to place order.");
      setSubmitting(false);
      return;
    }

    clearCart();
    router.push(`/account/orders/${res.orderId}?confirmed=1`);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Simulated Checkout</CardTitle>
          <CardDescription>
            Creates a real PostgreSQL order, decrements warehouse stock transactionally, and records a simulated capture event. No real card charge occurs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error ? <FormBanner tone="error" message={error} /> : null}

            <div className="space-y-1.5">
              <Label htmlFor="recipientName">Recipient full name</Label>
              <Input
                id="recipientName"
                required
                value={recipientName}
                onChange={(e) => setRecipientName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="line1">Street address</Label>
              <Input
                id="line1"
                required
                value={line1}
                onChange={(e) => setLine1(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="line2">Apartment / Suite (optional)</Label>
              <Input
                id="line2"
                value={line2}
                onChange={(e) => setLine2(e.target.value)}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="city">City</Label>
                <Input
                  id="city"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="state">State</Label>
                <Input
                  id="state"
                  required
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="postalCode">Postal code</Label>
                <Input
                  id="postalCode"
                  required
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                />
              </div>
            </div>

            <label className="flex items-start gap-2.5 rounded-md border border-border bg-surface-muted/50 p-3 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={deliverImmediately}
                onChange={(e) => setDeliverImmediately(e.target.checked)}
                className="mt-0.5 accent-accent"
              />
              <span>
                <strong className="text-foreground">
                  Simulate instant delivery
                </strong>{" "}
                — marks the order delivered immediately so you can test Return &amp; Exchange workflows right away.
              </span>
            </label>

            <Button
              type="submit"
              size="lg"
              disabled={submitting}
              className="w-full"
            >
              <PackageCheck className="h-4 w-4" />
              {submitting
                ? "Processing simulated order..."
                : `Place Simulated Order (${formatCents(subtotalCents)})`}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Checkout Items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {items.map((item) => (
            <div key={item.variantId} className="flex justify-between gap-2">
              <span className="text-muted-foreground">
                {item.productName} ({item.variantTitle}) × {item.quantity}
              </span>
              <span className="font-mono font-medium text-foreground tabular-nums">
                {formatCents(item.priceCents * item.quantity)}
              </span>
            </div>
          ))}
          <div className="border-t border-border pt-3 flex justify-between text-sm font-semibold">
            <span>Total (Simulated)</span>
            <span className="font-mono tabular-nums">
              {formatCents(subtotalCents)}
            </span>
          </div>
          <p className="flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
            <Lock className="h-3 w-3" />
            Server re-computes totals from PostgreSQL variant prices.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
