"use client";

import Link from "next/link";
import { LayoutDashboard, Package, ShoppingBag, User } from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { useCart } from "@/components/storefront/cart-provider";

export function StorefrontHeader({
  isSignedIn,
  isMerchant,
}: {
  isSignedIn: boolean;
  isMerchant: boolean;
}) {
  const { itemCount } = useCart();

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <BrandMark href="/" subtitle="Demo Storefront" />
          <nav className="hidden items-center gap-4 text-xs font-medium text-muted-foreground sm:flex">
            <Link href="/store" className="hover:text-foreground transition-colors">
              Catalog
            </Link>
            <Link href="/account/orders" className="hover:text-foreground transition-colors">
              My Orders &amp; Returns
            </Link>
            {isMerchant ? (
              <Link
                href="/merchant"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                <LayoutDashboard className="h-3.5 w-3.5" />
                Merchant Console
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/cart"
            className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted transition-colors"
          >
            <ShoppingBag className="h-4 w-4 text-accent" />
            <span>Cart</span>
            <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
              {itemCount}
            </span>
          </Link>

          {isSignedIn ? (
            <Link
              href="/account"
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground hover:bg-[#115e59] transition-colors"
            >
              <Package className="h-3.5 w-3.5" />
              Account
            </Link>
          ) : (
            <Link
              href="/login"
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-muted transition-colors"
            >
              <User className="h-3.5 w-3.5" />
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
