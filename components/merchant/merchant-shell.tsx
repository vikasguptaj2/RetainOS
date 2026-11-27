"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Box,
  FileClock,
  GitCompareArrows,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Store,
  X,
} from "lucide-react";
import { BrandMark } from "@/components/shared/brand-mark";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils/cn";

export interface MerchantShellProps {
  merchantName: string;
  merchantSlug: string;
  memberRole: string;
  userEmail: string;
  unreadNotificationsCount: number;
  signOutAction: () => Promise<void>;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { href: "/merchant", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/merchant/returns", label: "Returns Inbox", icon: Inbox },
  { href: "/merchant/exchanges", label: "Exchanges", icon: GitCompareArrows },
  { href: "/merchant/revenue", label: "Revenue Recovery", icon: BarChart3 },
  { href: "/merchant/root-cause", label: "Root Cause Radar", icon: ShieldAlert },
  { href: "/merchant/orders", label: "Orders Ledger", icon: Activity },
  { href: "/merchant/catalog", label: "Catalog & Inventory", icon: Box },
  { href: "/merchant/knowledge", label: "Knowledge Base", icon: BookOpen },
  { href: "/merchant/policies", label: "Return Policies", icon: SlidersHorizontal },
  { href: "/merchant/audit", label: "Audit & AI Logs", icon: FileClock },
  { href: "/merchant/settings", label: "Settings & Alerts", icon: Settings },
];

export function MerchantShell({
  merchantName,
  merchantSlug,
  memberRole,
  userEmail,
  unreadNotificationsCount,
  signOutAction,
  children,
}: MerchantShellProps) {
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const isActive = (href: string, exact?: boolean) => {
    if (exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const navContent = (
    <nav className="flex flex-col gap-1 px-3 py-4" aria-label="Merchant navigation">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.href, item.exact);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileMenuOpen(false)}
            className={cn(
              "flex items-center justify-between rounded-md px-3 py-2 text-xs font-medium transition-colors",
              active
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-surface-muted hover:text-foreground"
            )}
          >
            <span className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </span>
            {item.href === "/merchant/settings" && unreadNotificationsCount > 0 ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                  active
                    ? "bg-white/20 text-white"
                    : "bg-amber-100 text-amber-800"
                )}
              >
                {unreadNotificationsCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-background flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col border-r border-border bg-surface">
        <div className="flex h-14 items-center border-b border-border px-4">
          <BrandMark href="/merchant" subtitle="Merchant Console" />
        </div>

        <div className="border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-semibold text-foreground">
              {merchantName}
            </span>
            <Badge tone="accent">{memberRole.replaceAll("_", " ")}</Badge>
          </div>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground truncate">
            tenant:{merchantSlug}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto">{navContent}</div>

        <div className="border-t border-border p-3 space-y-2">
          <Link
            href={`/store?merchant=${encodeURIComponent(merchantSlug)}`}
            className="flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium text-foreground hover:bg-surface-muted"
          >
            <Store className="h-3.5 w-3.5 text-accent" />
            Open Storefront
          </Link>
          <div className="px-1 pt-1">
            <p className="truncate text-[11px] text-muted-foreground">{userEmail}</p>
          </div>
          <form action={signOutAction}>
            <button
              type="submit"
              className="flex w-full items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-muted cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </form>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Toggle navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-foreground lg:hidden cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <div className="lg:hidden">
              <BrandMark href="/merchant" />
            </div>
            <div className="hidden lg:flex items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{merchantName}</span>
              <span>/</span>
              <span className="font-mono">{pathname}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              href="/merchant/settings"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted"
            >
              <Bell className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="tabular-nums">
                {unreadNotificationsCount} alert{unreadNotificationsCount === 1 ? "" : "s"}
              </span>
            </Link>
            <Badge tone="neutral">Sandbox Ledger</Badge>
            <Link
              href={`/store?merchant=${encodeURIComponent(merchantSlug)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-muted lg:hidden"
            >
              <Store className="h-3.5 w-3.5" />
              Store
            </Link>
          </div>
        </header>

        {mobileMenuOpen ? (
          <div className="border-b border-border bg-surface lg:hidden">
            <div className="border-b border-border px-4 py-2.5 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-foreground">{merchantName}</p>
                <p className="text-[11px] text-muted-foreground">{userEmail}</p>
              </div>
              <form action={signOutAction}>
                <button
                  type="submit"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </form>
            </div>
            {navContent}
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
