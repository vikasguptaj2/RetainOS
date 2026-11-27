"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { KeyRound, ShieldCheck, Store, User } from "lucide-react";
import { signInAction, type AuthActionState } from "@/features/authentication/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { FormBanner } from "@/components/shared/state-blocks";

const DEMO_ACCOUNTS = [
  {
    label: "Alex Rivera — Customer (ApexPulse)",
    hint: "Scenarios A, B, C (Orders AP-ORD-1001..1003)",
    email: "alex.customer@retainos.demo",
    role: "customer",
  },
  {
    label: "Maya Chen — Customer (ApexPulse)",
    hint: "Tenant & ownership isolation check (Scenario E)",
    email: "maya.customer@retainos.demo",
    role: "customer",
  },
  {
    label: "Jordan Vance — Merchant Ops (ApexPulse)",
    hint: "Returns inbox, revenue recovery & Root Cause Radar",
    email: "merchant@apexpulse.demo",
    role: "merchant",
  },
  {
    label: "Freja Lindqvist — Merchant Ops (NordicThread)",
    hint: "Second tenant isolation check (Scenario E)",
    email: "merchant@nordicthread.demo",
    role: "merchant",
  },
] as const;

export function LoginForm({
  nextPath,
  initialError,
}: {
  nextPath?: string;
  initialError?: string;
}) {
  const [state, action, pending] = useActionState<AuthActionState | undefined, FormData>(
    signInAction,
    undefined
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const allowQuickFill =
    process.env.NEXT_PUBLIC_ENABLE_DEMO_ACCOUNTS === "true" ||
    process.env.NODE_ENV !== "production";

  function fillDemoAccount(demoEmail: string) {
    if (!allowQuickFill) return;
    setEmail(demoEmail);
    setPassword("RetainDemo!2026");
  }

  return (
    <div
      className={
        allowQuickFill
          ? "grid w-full max-w-4xl gap-6 lg:grid-cols-[1fr_340px]"
          : "w-full max-w-md"
      }
    >
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Sign in to RetainOS</CardTitle>
          <CardDescription>
            Access your customer order & return portal or merchant operations workspace.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="space-y-4">
            {nextPath ? <input type="hidden" name="next" value={nextPath} /> : null}

            {(state?.error || initialError) && (
              <FormBanner
                tone="error"
                message={state?.error ?? initialError ?? ""}
              />
            )}

            <div className="space-y-1.5">
              <Label htmlFor="email">Email address</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com"
              />
              {state?.fieldErrors?.email?.[0] ? (
                <p className="text-xs text-rose-700">{state.fieldErrors.email[0]}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-accent hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
              />
              {state?.fieldErrors?.password?.[0] ? (
                <p className="text-xs text-rose-700">{state.fieldErrors.password[0]}</p>
              ) : null}
            </div>

            <Button type="submit" disabled={pending} className="w-full">
              <KeyRound className="h-4 w-4" />
              {pending ? "Signing in..." : "Sign in"}
            </Button>

            <p className="pt-1 text-center text-xs text-muted-foreground">
              New shopper?{" "}
              <Link href="/register" className="font-medium text-accent hover:underline">
                Create a customer account
              </Link>
            </p>
          </form>
        </CardContent>
      </Card>

      {allowQuickFill ? (
        <Card className="bg-surface-muted/60">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-accent" />
              <CardTitle>Demo Workspace Accounts</CardTitle>
            </div>
            <CardDescription>
              Seeded Supabase Auth identities for local scenario testing.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {DEMO_ACCOUNTS.map((acct) => (
              <button
                key={acct.email}
                type="button"
                onClick={() => fillDemoAccount(acct.email)}
                className="w-full rounded-md border border-border bg-surface p-2.5 text-left transition-colors hover:border-accent/50 hover:bg-accent-soft/40 cursor-pointer"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  {acct.role === "merchant" ? (
                    <Store className="h-3.5 w-3.5 text-accent shrink-0" />
                  ) : (
                    <User className="h-3.5 w-3.5 text-zinc-600 shrink-0" />
                  )}
                  <span className="truncate">{acct.label}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{acct.hint}</p>
                <p className="mt-1 font-mono text-[11px] text-zinc-500">{acct.email}</p>
              </button>
            ))}
            <p className="pt-1 text-[11px] text-muted-foreground">
              Click any card to prefill credentials, then click <strong>Sign in</strong>.
            </p>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
