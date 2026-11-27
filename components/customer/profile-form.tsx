"use client";

import { useActionState } from "react";
import { Save } from "lucide-react";
import {
  updateProfileAction,
  type AuthActionState,
} from "@/features/authentication/actions";
import { FormBanner } from "@/components/shared/state-blocks";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function ProfileForm({
  initialFullName,
  email,
}: {
  initialFullName: string;
  email: string;
}) {
  const [state, action, pending] = useActionState<
    AuthActionState | undefined,
    FormData
  >(updateProfileAction, undefined);

  return (
    <form action={action} className="space-y-4">
      {state?.error ? <FormBanner tone="error" message={state.error} /> : null}
      {state?.success ? (
        <FormBanner tone="success" message={state.success} />
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="email">Email (verified)</Label>
        <Input id="email" value={email} disabled />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="fullName">Full name</Label>
        <Input
          id="fullName"
          name="fullName"
          defaultValue={initialFullName}
          required
        />
      </div>

      <Button type="submit" disabled={pending}>
        <Save className="h-4 w-4" />
        {pending ? "Saving..." : "Save profile"}
      </Button>
    </form>
  );
}
