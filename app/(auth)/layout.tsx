import Link from "next/link";
import { BrandMark } from "@/components/shared/brand-mark";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6">
          <BrandMark subtitle="Return & Revenue OS" />
          <div className="flex items-center gap-4 text-xs font-medium text-muted-foreground">
            <Link href="/store" className="hover:text-foreground transition-colors">
              Demo Storefront
            </Link>
            <Link href="/" className="hover:text-foreground transition-colors">
              Overview
            </Link>
          </div>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        {children}
      </main>
    </div>
  );
}
