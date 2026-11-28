"use client";

import Link from "next/link";
import { Check, ShoppingCart, Star } from "lucide-react";
import { useState } from "react";
import { useCart } from "@/components/storefront/cart-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StorefrontProductDTO } from "@/features/catalog/queries";
import { formatCents } from "@/lib/utils/money";

export function CatalogGrid({ products }: { products: StorefrontProductDTO[] }) {
  const { addItem } = useCart();
  const [addedId, setAddedId] = useState<string | null>(null);

  function handleQuickAdd(product: StorefrontProductDTO) {
    const primaryVariant =
      product.variants.find((v) => v.availableStock > 0) ?? product.variants[0];
    if (!primaryVariant || primaryVariant.availableStock <= 0) return;

    addItem({
      variantId: primaryVariant.id,
      productId: product.id,
      productSlug: product.slug,
      productName: product.name,
      variantTitle: primaryVariant.title,
      sku: primaryVariant.sku,
      merchantSlug: product.merchantSlug,
      merchantName: product.merchantName,
      priceCents: primaryVariant.priceCents,
      currency: primaryVariant.currency,
      imageUrl: product.imageUrl,
      maxStock: primaryVariant.availableStock,
    });

    setAddedId(product.id);
    setTimeout(() => {
      setAddedId((curr) => (curr === product.id ? null : curr));
    }, 1200);
  }

  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {products.map((product) => {
        const primaryVariant = product.variants[0];
        const inStock = product.totalAvailableStock > 0;
        const justAdded = addedId === product.id;

        return (
          <div
            key={product.id}
            data-product-slug={product.slug}
            className="flex flex-col overflow-hidden rounded-lg border border-border bg-surface transition-colors hover:border-zinc-300"
          >
            <Link
              href={`/store/${product.slug}?merchant=${product.merchantSlug}`}
              className="block border-b border-border bg-surface-muted p-4"
            >
              <img
                src={product.imageUrl}
                alt={product.name}
                className="mx-auto h-40 w-full object-contain"
              />
            </Link>

            <div className="flex flex-1 flex-col p-4">
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>{product.categoryName}</span>
                {product.averageRating ? (
                  <span className="inline-flex items-center gap-1 font-medium text-foreground tabular-nums">
                    <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                    {product.averageRating} ({product.reviewCount})
                  </span>
                ) : null}
              </div>

              <Link
                href={`/store/${product.slug}?merchant=${product.merchantSlug}`}
                className="mt-1.5 text-sm font-semibold text-foreground hover:text-accent transition-colors"
              >
                {product.name}
              </Link>

              <p className="mt-1 line-clamp-2 flex-1 text-xs leading-relaxed text-muted-foreground">
                {product.shortDescription}
              </p>

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                <div>
                  <p className="font-mono text-sm font-semibold text-foreground tabular-nums">
                    {formatCents(product.minPriceCents)}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {product.variants.length > 1
                      ? `${product.variants.length} variants`
                      : primaryVariant?.sku}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {inStock ? (
                    <Badge tone="neutral" className="tabular-nums">
                      {product.totalAvailableStock} left
                    </Badge>
                  ) : (
                    <Badge tone="danger">Out of stock</Badge>
                  )}

                  <Button
                    size="sm"
                    variant={justAdded ? "secondary" : "primary"}
                    disabled={!inStock}
                    onClick={() => handleQuickAdd(product)}
                  >
                    {justAdded ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                        Added
                      </>
                    ) : (
                      <>
                        <ShoppingCart className="h-3.5 w-3.5" />
                        Add
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
