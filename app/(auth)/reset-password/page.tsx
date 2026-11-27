"use client";

import { useActionState } from "react";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import {
  updatePasswordAction,
  type AuthActionState,
} from "@/features/authentication/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { FormBanner } from "@/components/shared/state-blocks";

export default function ResetPasswordPage() {
  const [state, action, pending] = useActionState<AuthActionState | undefined, FormData>(
    updatePasswordAction,
    undefined
  );

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="text-base">Choose a new password</CardTitle>
        <CardDescription>
          Set a new password for your RetainOS account.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-4">
          {state?.error ? <FormBanner tone="error" message={state.error} /> : null}
          {state?.success ? <FormBanner tone="success" message={state.success} /> : null}

          <div className="space-y-1.5">
            <Label htmlFor="password">New password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              required
              placeholder="Min 8 chars, letters + numbers"
            />
          </div>

          <Button type="submit" disabled={pending} className="w-full">
            <LockKeyhole className="h-4 w-4" />
            {pending ? "Updating password..." : "Update password"}
          </Button>

          <p className="pt-1 text-center text-xs text-muted-foreground">
            <Link href="/account" className="font-medium text-accent hover:underline">
              Continue to account
            </Link>
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
