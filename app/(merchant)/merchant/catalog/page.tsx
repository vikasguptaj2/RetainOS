import { Suspense } from "react";
import { CatalogInventoryClient } from "@/components/merchant/catalog-inventory-client";
import { listMerchantCatalogAndInventory } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function CatalogContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const data = await listMerchantCatalogAndInventory(membership.merchantId);

  return (
    <CatalogInventoryClient
      categories={data.categories}
      variants={data.variants}
    />
  );
}

export default function MerchantCatalogPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading catalog and inventory...
        </div>
      }
    >
      <CatalogContent />
    </Suspense>
  );
}
