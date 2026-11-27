"use client";

import Link from "next/link";
import { ArrowRight, Trash2 } from "lucide-react";
import { useCart } from "@/components/storefront/cart-provider";
import { EmptyState } from "@/components/shared/state-blocks";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCents } from "@/lib/utils/money";

export default function CartPage() {
  const { items, subtotalCents, updateQuantity, removeItem, clearCart } =
    useCart();

  if (items.length === 0) {
    return (
      <EmptyState
        title="Your demo cart is empty"
        description="Browse ApexPulse Gear or NordicThread Studio to add items and place a simulated order."
        action={
          <Link
            href="/store"
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium text-accent-foreground hover:bg-[#115e59]"
          >
            Browse Catalog
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        }
      />
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Shopping Cart ({items[0]?.merchantName})</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Server validates final prices &amp; stock at checkout.
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={clearCart}>
            Clear cart
          </Button>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {items.map((item) => (
            <div
              key={item.variantId}
              className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3.5">
                <img
                  src={item.imageUrl}
                  alt={item.productName}
                  className="h-16 w-16 rounded border border-border bg-surface-muted object-contain p-1.5"
                />
                <div>
                  <Link
                    href={`/store/${item.productSlug}?merchant=${item.merchantSlug}`}
                    className="text-sm font-semibold text-foreground hover:text-accent"
                  >
                    {item.productName}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {item.variantTitle} ·{" "}
                    <span className="font-mono">{item.sku}</span>
                  </p>
                  <p className="mt-1 font-mono text-xs text-foreground tabular-nums">
                    {formatCents(item.priceCents)} each
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 self-end sm:self-center">
                <div className="inline-flex h-8 items-center rounded-md border border-border bg-surface">
                  <button
                    type="button"
                    onClick={() =>
                      updateQuantity(item.variantId, item.quantity - 1)
                    }
                    className="h-full px-2.5 text-xs hover:bg-surface-muted cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-mono text-xs tabular-nums">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateQuantity(item.variantId, item.quantity + 1)
                    }
                    className="h-full px-2.5 text-xs hover:bg-surface-muted cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <span className="w-20 text-right font-mono text-sm font-semibold tabular-nums">
                  {formatCents(item.priceCents * item.quantity)}
                </span>

                <button
                  type="button"
                  aria-label={`Remove ${item.productName}`}
                  onClick={() => removeItem(item.variantId)}
                  className="rounded p-1.5 text-zinc-500 hover:bg-surface-muted hover:text-rose-700 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Order Summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {formatCents(subtotalCents)}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Simulated Shipping</span>
            <span className="font-mono text-foreground">$0.00</span>
          </div>
          <div className="border-t border-border pt-3 flex justify-between text-sm font-semibold">
            <span>Estimated Total</span>
            <span className="font-mono tabular-nums">
              {formatCents(subtotalCents)}
            </span>
          </div>
          <Link
            href="/checkout"
            className="mt-2 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-md bg-accent px-4 text-xs font-medium text-accent-foreground hover:bg-[#115e59] transition-colors"
          >
            Proceed to Simulated Checkout
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
