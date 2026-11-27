import { Suspense } from "react";
import Link from "next/link";
import { LayoutDashboard, LogOut, Package, RotateCcw, ShoppingBag, User } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { signOutAction } from "@/features/authentication/actions";
import { getCurrentViewer } from "@/lib/auth/session";

async function CustomerHeaderInner() {
  const viewer = await getCurrentViewer();
  const isMerchant = Boolean(viewer && viewer.merchantMemberships.length > 0);

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <BrandMark href="/" subtitle="Customer Portal" />
          <nav className="hidden items-center gap-4 text-xs font-medium text-muted-foreground sm:flex">
            <Link href="/account" className="inline-flex items-center gap-1.5 hover:text-foreground">
              <User className="h-3.5 w-3.5" />
              Account
            </Link>
            <Link href="/account/orders" className="inline-flex items-center gap-1.5 hover:text-foreground">
              <Package className="h-3.5 w-3.5" />
              Orders
            </Link>
            <Link href="/returns" className="inline-flex items-center gap-1.5 hover:text-foreground">
              <RotateCcw className="h-3.5 w-3.5" />
              Returns &amp; Exchanges
            </Link>
            <Link href="/store" className="inline-flex items-center gap-1.5 hover:text-foreground">
              <ShoppingBag className="h-3.5 w-3.5" />
              Demo Store
            </Link>
            {isMerchant ? (
              <Link href="/merchant" className="inline-flex items-center gap-1.5 text-accent hover:underline">
                <LayoutDashboard className="h-3.5 w-3.5" />
                Merchant Console
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          {viewer ? (
            <>
              <span className="hidden text-xs text-muted-foreground md:inline">
                {viewer.email}
              </span>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </form>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
}

export default function CustomerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Suspense fallback={<header className="h-14 border-b border-border bg-surface" />}>
        <CustomerHeaderInner />
      </Suspense>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
    </div>
  );
}
