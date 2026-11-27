import { Suspense } from "react";
import { ExchangeOrdersClient } from "@/components/merchant/exchange-orders-client";
import { listMerchantExchanges } from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function MerchantExchangesContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const exchanges = await listMerchantExchanges(membership.merchantId);

  return <ExchangeOrdersClient exchanges={exchanges} />;
}

export default function MerchantExchangesPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading exchange orders...
        </div>
      }
    >
      <MerchantExchangesContent />
    </Suspense>
  );
}
