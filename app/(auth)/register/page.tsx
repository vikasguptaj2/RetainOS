"use client";

import { useActionState } from "react";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { signUpAction, type AuthActionState } from "@/features/authentication/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { FormBanner } from "@/components/shared/state-blocks";

export default function RegisterPage() {
  const [state, action, pending] = useActionState<AuthActionState | undefined, FormData>(
    signUpAction,
    undefined
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-base">Create a customer account</CardTitle>
        <CardDescription>
          Shop the demo storefront, track simulated orders, and manage returns. Merchant access requires controlled provisioning.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          {state?.error ? <FormBanner tone="error" message={state.error} /> : null}
          {state?.success ? <FormBanner tone="success" message={state.success} /> : null}

          <div className="space-y-1.5">
            <Label htmlFor="fullName">Full name</Label>
            <Input id="fullName" name="fullName" required placeholder="Jamie Patel" />
            {state?.fieldErrors?.fullName?.[0] ? (
              <p className="text-xs text-rose-700">{state.fieldErrors.fullName[0]}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="email">Email address</Label>
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="jamie@example.com"
            />
            {state?.fieldErrors?.email?.[0] ? (
              <p className="text-xs text-rose-700">{state.fieldErrors.email[0]}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              placeholder="Min 8 chars, letters + numbers"
            />
            {state?.fieldErrors?.password?.[0] ? (
              <p className="text-xs text-rose-700">{state.fieldErrors.password[0]}</p>
            ) : null}
          </div>

          <Button type="submit" disabled={pending} className="w-full">
            <UserPlus className="h-4 w-4" />
            {pending ? "Creating account..." : "Create customer account"}
          </Button>

          <p className="pt-1 text-center text-xs text-muted-foreground">
            Already have an account?{" "}
            <Link href="/login" className="font-medium text-accent hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
