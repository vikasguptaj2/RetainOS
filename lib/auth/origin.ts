import "server-only";
import { headers } from "next/headers";
import { getServerEnv } from "@/lib/env/server";

/**
 * Resolves the active origin safely for Supabase auth callback emails across
 * local dev, Vercel Preview deployments, and canonical production domains,
 * while blocking host-header phishing spoofing.
 */
export async function resolveSafeAuthRedirectOrigin(): Promise<string> {
  const env = getServerEnv();
  const canonicalUrl = new URL(env.NEXT_PUBLIC_APP_URL);
  const allowedHosts = new Set<string>([canonicalUrl.host.toLowerCase()]);

  if (process.env.VERCEL_URL) {
    allowedHosts.add(process.env.VERCEL_URL.toLowerCase());
  }
  if (process.env.VERCEL_BRANCH_URL) {
    allowedHosts.add(process.env.VERCEL_BRANCH_URL.toLowerCase());
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    allowedHosts.add(process.env.VERCEL_PROJECT_PRODUCTION_URL.toLowerCase());
  }

  try {
    const hdrs = await headers();
    const rawHost = (
      hdrs.get("x-forwarded-host") ??
      hdrs.get("host") ??
      ""
    )
      .split(",")[0]
      ?.trim()
      .toLowerCase();

    if (
      rawHost &&
      (allowedHosts.has(rawHost) ||
        rawHost.startsWith("localhost:") ||
        rawHost.startsWith("127.0.0.1:"))
    ) {
      const proto =
        hdrs.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
        (rawHost.startsWith("localhost:") || rawHost.startsWith("127.0.0.1:")
          ? "http"
          : "https");
      return `${proto === "http" || proto === "https" ? proto : "https"}://${rawHost}`;
    }
  } catch {
    // Fallback to configured NEXT_PUBLIC_APP_URL when called outside HTTP header context
  }

  return canonicalUrl.origin;
}
