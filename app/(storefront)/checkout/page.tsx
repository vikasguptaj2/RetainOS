import { Suspense } from "react";
import { requireViewerForPage } from "@/lib/auth/guards";
import { CheckoutClient } from "@/components/storefront/checkout-client";

async function CheckoutGate() {
  const viewer = await requireViewerForPage("/checkout");
  return <CheckoutClient defaultName={viewer.fullName} />;
}

export default function CheckoutPage() {
  return (
    <Suspense
      fallback={
        <div className="h-96 rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <CheckoutGate />
    </Suspense>
  );
}
