"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ShoppingCart } from "lucide-react";
import { useCart } from "@/components/storefront/cart-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StorefrontProductDTO } from "@/features/catalog/queries";
import { formatCents } from "@/lib/utils/money";

export function ProductDetailClient({
  product,
}: {
  product: StorefrontProductDTO;
}) {
  const { addItem } = useCart();
  const [selectedVariantId, setSelectedVariantId] = useState(
    product.variants[0]?.id ?? ""
  );
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);

  const activeVariant =
    product.variants.find((v) => v.id === selectedVariantId) ??
    product.variants[0];

  function handleAddToCart() {
    if (!activeVariant || activeVariant.availableStock <= 0) return;

    addItem(
      {
        variantId: activeVariant.id,
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        variantTitle: activeVariant.title,
        sku: activeVariant.sku,
        merchantSlug: product.merchantSlug,
        merchantName: product.merchantName,
        priceCents: activeVariant.priceCents,
        currency: activeVariant.currency,
        imageUrl: product.imageUrl,
        maxStock: activeVariant.availableStock,
      },
      quantity
    );

    setAdded(true);
    setTimeout(() => setAdded(false), 1600);
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{product.merchantName}</span>
          <span>/</span>
          <span>{product.categoryName}</span>
        </div>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-foreground">
          {product.name}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          {product.description}
        </p>
      </div>

      {activeVariant ? (
        <div className="rounded-lg border border-border bg-surface p-4 space-y-4">
          <div className="flex items-baseline justify-between">
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono text-2xl font-semibold text-foreground tabular-nums">
                {formatCents(activeVariant.priceCents)}
              </span>
              {activeVariant.compareAtPriceCents ? (
                <span className="font-mono text-sm text-zinc-400 line-through tabular-nums">
                  {formatCents(activeVariant.compareAtPriceCents)}
                </span>
              ) : null}
            </div>

            {activeVariant.availableStock > 0 ? (
              <Badge tone="success" className="tabular-nums">
                {activeVariant.availableStock} in stock
              </Badge>
            ) : (
              <Badge tone="danger">Out of stock</Badge>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-foreground">
              Select Option / Variant
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {product.variants.map((variant) => {
                const selected = variant.id === activeVariant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => {
                      setSelectedVariantId(variant.id);
                      setQuantity(1);
                    }}
                    className={`rounded-md border px-3 py-2 text-left transition-colors cursor-pointer ${
                      selected
                        ? "border-accent bg-accent-soft/60"
                        : "border-border bg-surface hover:bg-surface-muted"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {variant.title}
                      </span>
                      <span className="font-mono text-xs text-foreground tabular-nums">
                        {formatCents(variant.priceCents)}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      SKU: {variant.sku}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <div className="inline-flex h-10 items-center rounded-md border border-border bg-surface">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="h-full px-3 text-sm hover:bg-surface-muted cursor-pointer"
              >
                -
              </button>
              <span className="w-10 text-center font-mono text-xs font-semibold tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() =>
                  setQuantity((q) =>
                    Math.min(Math.max(1, activeVariant.availableStock), q + 1)
                  )
                }
                className="h-full px-3 text-sm hover:bg-surface-muted cursor-pointer"
              >
                +
              </button>
            </div>

            <Button
              size="lg"
              disabled={activeVariant.availableStock <= 0}
              onClick={handleAddToCart}
              className="flex-1"
            >
              {added ? (
                <>
                  <Check className="h-4 w-4" />
                  Added to cart
                </>
              ) : (
                <>
                  <ShoppingCart className="h-4 w-4" />
                  Add to cart
                </>
              )}
            </Button>

            <Link
              href="/cart"
              className="inline-flex h-11 items-center rounded-md border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted transition-colors"
            >
              View Cart
            </Link>
          </div>
        </div>
      ) : null}

      <div className="rounded-lg border border-border bg-surface-muted/50 px-4 py-3 text-xs text-muted-foreground">
        <strong className="text-foreground">RetainOS Protected Purchase:</strong>{" "}
        {product.isReturnable
          ? `Eligible for ${product.returnWindowDays}-day guided troubleshooting, margin-safe exchange, or policy refund.`
          : "Final sale item."}
      </div>
    </div>
  );
}
