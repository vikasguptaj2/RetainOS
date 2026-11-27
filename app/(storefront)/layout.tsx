import { Suspense } from "react";
import { getCurrentViewer } from "@/lib/auth/session";
import { CartProvider } from "@/components/storefront/cart-provider";
import { StorefrontHeader } from "@/components/storefront/storefront-header";

async function StorefrontNavBridge() {
  const viewer = await getCurrentViewer();
  return (
    <StorefrontHeader
      isSignedIn={Boolean(viewer)}
      isMerchant={Boolean(viewer && viewer.merchantMemberships.length > 0)}
    />
  );
}

export default function StorefrontLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <CartProvider>
      <div className="min-h-screen bg-background flex flex-col">
        <Suspense
          fallback={
            <header className="h-14 border-b border-border bg-surface" />
          }
        >
          <StorefrontNavBridge />
        </Suspense>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
          {children}
        </main>
      </div>
    </CartProvider>
  );
}
