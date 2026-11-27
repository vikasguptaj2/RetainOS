"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, PackagePlus } from "lucide-react";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import {
  adjustInventoryAction,
  createProductAction,
} from "@/features/merchants/actions";
import { calculateMarginBps, formatBpsAsPercent, formatCents } from "@/lib/utils/money";

export interface CatalogCategoryItem {
  id: string;
  name: string;
  slug: string;
}

export interface CatalogVariantRow {
  variantId: string;
  productId: string;
  productName: string;
  categoryName: string;
  sku: string;
  variantTitle: string;
  compatibilityGroup: string | null;
  priceCents: number;
  costCents: number;
  currency: string;
  quantityOnHand: number;
  quantityReserved: number;
  reorderPoint: number;
}

export function CatalogInventoryClient({
  categories,
  variants,
}: {
  categories: CatalogCategoryItem[];
  variants: CatalogVariantRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const [showCreateForm, setShowCreateForm] = React.useState(false);
  const [categoryId, setCategoryId] = React.useState(categories[0]?.id ?? "");
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [brand, setBrand] = React.useState("");
  const [sku, setSku] = React.useState("");
  const [variantTitle, setVariantTitle] = React.useState("Standard Edition");
  const [compatibilityGroup, setCompatibilityGroup] = React.useState("");
  const [priceDollars, setPriceDollars] = React.useState("79.00");
  const [costDollars, setCostDollars] = React.useState("32.00");
  const [initialStock, setInitialStock] = React.useState("25");
  const [shortDescription, setShortDescription] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isReturnable, setIsReturnable] = React.useState(true);

  function handleStockDelta(variantId: string, skuLabel: string, delta: number) {
    setBanner(null);
    startTransition(async () => {
      const res = await adjustInventoryAction({
        variantId,
        quantityDelta: delta,
        note: `Console quick stock adjustment (${delta > 0 ? "+" : ""}${delta}) for ${skuLabel}`,
      });
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Adjusted ${skuLabel} stock by ${delta > 0 ? `+${delta}` : delta}.`,
        });
        router.refresh();
      }
    });
  }

  function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const priceCents = Math.round(Number(priceDollars) * 100);
    const costCents = Math.round(Number(costDollars) * 100);
    const stockNum = Math.trunc(Number(initialStock));

    startTransition(async () => {
      const res = await createProductAction({
        categoryId,
        name,
        slug,
        shortDescription,
        description,
        brand,
        sku,
        variantTitle,
        compatibilityGroup: compatibilityGroup || undefined,
        priceCents,
        costCents,
        initialStock: stockNum,
        isReturnable,
      });

      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Published ${name} (${sku}) to storefront catalog & inventory ledger.`,
        });
        setShowCreateForm(false);
        setName("");
        setSlug("");
        setSku("");
        setShortDescription("");
        setDescription("");
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Catalog &amp; Inventory Control
          </h1>
          <p className="text-xs text-muted-foreground">
            Manage SKUs, unit COGS for margin-aware exchanges, compatibility groups, and live warehouse counts.
          </p>
        </div>

        <Button
          variant={showCreateForm ? "secondary" : "primary"}
          onClick={() => setShowCreateForm((p) => !p)}
        >
          <PackagePlus className="h-4 w-4" />
          {showCreateForm ? "Close Form" : "Add Product SKU"}
        </Button>
      </div>

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      {showCreateForm ? (
        <Card>
          <CardHeader>
            <CardTitle>Create Storefront Product &amp; Initial Variant</CardTitle>
            <CardDescription>
              All prices and COGS are stored in integer minor units (cents).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleCreateProduct} className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cat">Category</Label>
                <Select
                  id="cat"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  required
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prodName">Product Name</Label>
                <Input
                  id="prodName"
                  value={name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setName(val);
                    if (!slug) {
                      setSlug(
                        val
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, "-")
                          .replace(/^-|-$/g, "")
                      );
                    }
                  }}
                  placeholder="AeroDock USB-C Pro Hub"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prodSlug">URL Slug</Label>
                <Input
                  id="prodSlug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="aerodock-usb-c-pro-hub"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prodBrand">Brand</Label>
                <Input
                  id="prodBrand"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder="ApexPulse"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prodSku">SKU</Label>
                <Input
                  id="prodSku"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="APX-HUB-PRO-01"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="varTitle">Variant Title</Label>
                <Input
                  id="varTitle"
                  value={variantTitle}
                  onChange={(e) => setVariantTitle(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="compatGroup">Compatibility Group (Optional)</Label>
                <Input
                  id="compatGroup"
                  value={compatibilityGroup}
                  onChange={(e) => setCompatibilityGroup(e.target.value)}
                  placeholder="usb-c-audio-power"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="priceDollars">Price ($)</Label>
                  <Input
                    id="priceDollars"
                    type="number"
                    step="0.01"
                    min="1"
                    value={priceDollars}
                    onChange={(e) => setPriceDollars(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="costDollars">Cost ($)</Label>
                  <Input
                    id="costDollars"
                    type="number"
                    step="0.01"
                    min="0.5"
                    value={costDollars}
                    onChange={(e) => setCostDollars(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="initStock">Stock</Label>
                  <Input
                    id="initStock"
                    type="number"
                    min="0"
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="shortDesc">Short Description</Label>
                <Input
                  id="shortDesc"
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="Compact braided 10Gbps USB-C hub with 100W pass-through charging."
                  required
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="fullDesc">Full Description</Label>
                <Textarea
                  id="fullDesc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Detailed technical specifications, included accessories, and compatibility details..."
                  required
                />
              </div>

              <div className="flex items-center gap-2 sm:col-span-2">
                <input
                  id="isRet"
                  type="checkbox"
                  checked={isReturnable}
                  onChange={(e) => setIsReturnable(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-accent"
                />
                <Label htmlFor="isRet">Eligible for customer return &amp; exchange workflows</Label>
              </div>

              <div className="sm:col-span-2 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setShowCreateForm(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={isPending}>
                  {isPending ? "Saving..." : "Publish Product"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Active SKU Inventory ({variants.length})</CardTitle>
          <CardDescription>
            Stock adjustments write immutable `inventory_movements` ledger rows.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">Product &amp; Variant</th>
                  <th className="px-5 py-3 font-medium">SKU</th>
                  <th className="px-5 py-3 font-medium">Compatibility</th>
                  <th className="px-5 py-3 text-right font-medium">Retail</th>
                  <th className="px-5 py-3 text-right font-medium">COGS</th>
                  <th className="px-5 py-3 text-right font-medium">Margin</th>
                  <th className="px-5 py-3 text-right font-medium">Available</th>
                  <th className="px-5 py-3 text-right font-medium">Adjust</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {variants.map((v) => {
                  const available = v.quantityOnHand - v.quantityReserved;
                  const marginBps = calculateMarginBps(v.priceCents, v.costCents);
                  return (
                    <tr key={v.variantId} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">
                          {v.productName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {v.categoryName} · {v.variantTitle}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-foreground">
                        {v.sku}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-[11px] text-muted-foreground">
                        {v.compatibilityGroup ?? "—"}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums">
                        {formatCents(v.priceCents, v.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-muted-foreground">
                        {formatCents(v.costCents, v.currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums">
                        {formatBpsAsPercent(marginBps)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums">
                        <Badge
                          tone={
                            available <= 0
                              ? "danger"
                              : available <= v.reorderPoint
                                ? "warning"
                                : "success"
                          }
                        >
                          {available} avail ({v.quantityReserved} res)
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isPending || available <= 0}
                            onClick={() => handleStockDelta(v.variantId, v.sku, -1)}
                            title="Decrement stock by 1"
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isPending}
                            onClick={() => handleStockDelta(v.variantId, v.sku, 5)}
                            title="Restock +5"
                          >
                            <Plus className="h-3 w-3" />5
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
