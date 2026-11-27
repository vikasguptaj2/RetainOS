import { Suspense } from "react";
import Link from "next/link";
import { Search } from "lucide-react";
import { listStorefrontCatalog } from "@/features/catalog/queries";
import { CatalogGrid } from "@/components/storefront/catalog-grid";
import { EmptyState } from "@/components/shared/state-blocks";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

async function StoreCatalogContent({
  searchParams,
}: {
  searchParams: Promise<{ merchant?: string; category?: string; q?: string }>;
}) {
  const params = await searchParams;
  const { merchant, merchants, categories, products } =
    await listStorefrontCatalog({
      merchantSlug: params.merchant,
      categorySlug: params.category,
      search: params.q,
    });

  if (!merchant) {
    return (
      <EmptyState
        title="No storefront merchants seeded yet"
        description="Run pnpm db:seed to load ApexPulse Gear and NordicThread Studio."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Storefront Header & Merchant Switcher */}
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              {merchant.name}
            </h1>
            <span className="rounded border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              Demo Storefront
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Browse database-backed inventory, place simulated orders, and test RetainOS return &amp; exchange flows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {merchants.map((m) => {
            const active = m.slug === merchant.slug;
            return (
              <Link
                key={m.id}
                href={`/store?merchant=${m.slug}`}
                className={`inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium transition-colors ${
                  active
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-surface text-foreground hover:bg-surface-muted"
                }`}
              >
                {m.name}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Category Pills & Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/store?merchant=${merchant.slug}`}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              !params.category
                ? "border-foreground bg-foreground text-surface"
                : "border-border bg-surface text-muted-foreground hover:text-foreground"
            }`}
          >
            All Products
          </Link>
          {categories.map((cat) => {
            const active = params.category === cat.slug;
            return (
              <Link
                key={cat.id}
                href={`/store?merchant=${merchant.slug}&category=${cat.slug}`}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-foreground bg-foreground text-surface"
                    : "border-border bg-surface text-muted-foreground hover:text-foreground"
                }`}
              >
                {cat.name}
              </Link>
            );
          })}
        </div>

        <form action="/store" method="GET" className="flex items-center gap-2">
          <input type="hidden" name="merchant" value={merchant.slug} />
          {params.category ? (
            <input type="hidden" name="category" value={params.category} />
          ) : null}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-zinc-400" />
            <Input
              name="q"
              defaultValue={params.q ?? ""}
              placeholder="Search SKUs or hardware..."
              className="w-56 pl-8"
            />
          </div>
          <Button type="submit" variant="secondary" size="md">
            Filter
          </Button>
        </form>
      </div>

      {products.length === 0 ? (
        <EmptyState
          title="No matching products"
          description="Try clearing your search term or switching product categories."
          action={
            <Link
              href={`/store?merchant=${merchant.slug}`}
              className="inline-flex h-9 items-center rounded-md border border-border bg-surface px-4 text-xs font-medium hover:bg-surface-muted"
            >
              Reset filters
            </Link>
          }
        />
      ) : (
        <CatalogGrid products={products} />
      )}
    </div>
  );
}

export default function StorePage({
  searchParams,
}: {
  searchParams: Promise<{ merchant?: string; category?: string; q?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-80 rounded-lg border border-border bg-surface animate-pulse"
            />
          ))}
        </div>
      }
    >
      <StoreCatalogContent searchParams={searchParams} />
    </Suspense>
  );
}
