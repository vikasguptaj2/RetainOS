import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Star } from "lucide-react";
import { getStorefrontProductBySlug } from "@/features/catalog/queries";
import { ProductDetailClient } from "@/components/storefront/product-detail-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatCents } from "@/lib/utils/money";

async function ProductDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ merchant?: string }>;
}) {
  const { slug } = await params;
  const { merchant } = await searchParams;
  const data = await getStorefrontProductBySlug(slug, merchant ?? "apexpulse");

  if (!data) {
    notFound();
  }

  const { product, reviews, relatedProducts } = data;

  return (
    <div className="space-y-10">
      <div>
        <Link
          href={`/store?merchant=${product.merchantSlug}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {product.merchantName}
        </Link>
      </div>

      <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
        <div className="flex items-center justify-center rounded-lg border border-border bg-surface-muted p-8">
          <img
            src={product.imageUrl}
            alt={product.name}
            className="max-h-72 w-full object-contain"
          />
        </div>
        <ProductDetailClient product={product} />
      </div>

      {/* Specs & Reviews */}
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Technical &amp; Compatibility Specs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 text-xs">
            <div className="flex justify-between gap-2 border-b border-border pb-2">
              <span className="text-muted-foreground">Brand</span>
              <span className="font-medium text-foreground">{product.brand}</span>
            </div>
            {typeof product.specs.connectorType === "string" ? (
              <div className="flex justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">Interface</span>
                <span className="font-medium text-foreground">
                  {product.specs.connectorType}
                </span>
              </div>
            ) : null}
            {typeof product.specs.wattage === "number" ? (
              <div className="flex justify-between gap-2 border-b border-border pb-2">
                <span className="text-muted-foreground">Rated Output</span>
                <span className="font-mono font-medium text-foreground">
                  {product.specs.wattage}W
                </span>
              </div>
            ) : null}
            {Array.isArray(product.specs.compatibilityTags) ? (
              <div className="pt-1">
                <p className="mb-1.5 text-muted-foreground">Compatibility Tags</p>
                <div className="flex flex-wrap gap-1.5">
                  {(product.specs.compatibilityTags as string[]).map((tag) => (
                    <Badge key={tag} tone="neutral">
                      {tag}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Verified Customer Reviews ({reviews.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {reviews.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No verified reviews logged for this item yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {reviews.map((rev) => (
                  <div key={rev.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {rev.title}
                        </span>
                        {rev.verifiedPurchase ? (
                          <Badge tone="success">Verified</Badge>
                        ) : null}
                      </div>
                      <span className="inline-flex items-center gap-1 font-mono text-xs text-foreground">
                        <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
                        {rev.rating}/5
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{rev.body}</p>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      {rev.authorName}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {relatedProducts.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Related Alternatives in {product.categoryName}
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {relatedProducts.map((rel) => (
              <Link
                key={rel.id}
                href={`/store/${rel.slug}?merchant=${rel.merchantSlug}`}
                className="flex items-center gap-3 rounded-lg border border-border bg-surface p-3 hover:border-accent/40 transition-colors"
              >
                <img
                  src={rel.imageUrl}
                  alt={rel.name}
                  className="h-14 w-14 rounded bg-surface-muted object-contain p-1"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">
                    {rel.name}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatCents(rel.minPriceCents)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ merchant?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <ProductDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
