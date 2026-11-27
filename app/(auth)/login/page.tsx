import { Suspense } from "react";
import { LoginForm } from "@/components/shared/login-form";

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const errorMap: Record<string, string> = {
    auth_callback_failed: "Authentication callback failed or expired. Please sign in again.",
    verification_failed: "Email verification link is invalid or expired.",
  };
  return (
    <LoginForm
      nextPath={params.next}
      initialError={params.error ? errorMap[params.error] : undefined}
    />
  );
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 w-full max-w-4xl rounded-lg border border-border bg-surface animate-pulse" />
      }
    >
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
