"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Mail } from "lucide-react";
import {
  requestPasswordResetAction,
  type AuthActionState,
} from "@/features/authentication/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { FormBanner } from "@/components/shared/state-blocks";

export default function ForgotPasswordPage() {
  const [state, action, pending] = useActionState<AuthActionState | undefined, FormData>(
    requestPasswordResetAction,
    undefined
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-base">Reset password</CardTitle>
        <CardDescription>
          Enter your email to receive a password recovery link.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          {state?.error ? <FormBanner tone="error" message={state.error} /> : null}
          {state?.success ? <FormBanner tone="success" message={state.success} /> : null}

          <div className="space-y-1.5">
            <Label htmlFor="email">Email address</Label>
            <Input
              id="email"
              name="email"
              type="email"
              required
              placeholder="you@company.com"
            />
          </div>

          <Button type="submit" disabled={pending} className="w-full">
            <Mail className="h-4 w-4" />
            {pending ? "Sending link..." : "Send reset link"}
          </Button>

          <p className="pt-1 text-center text-xs text-muted-foreground">
            <Link href="/login" className="font-medium text-accent hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
