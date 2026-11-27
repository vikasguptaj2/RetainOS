import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { getServerEnv } from "@/lib/env/server";

/**
 * Creates a request-scoped Supabase SSR client using Next.js cookies.
 * Awaits `connection()` first so Cache Components / Partial Prefetching does
 * not execute Supabase session loading (and internal `Date.now()` checks)
 * during runtime App Shell prerendering.
 */
export async function createSupabaseServerClient() {
  await connection();
  const cookieStore = await cookies();
  const env = getServerEnv();

  return createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Expected when invoked from a Server Component render pass; proxy.ts handles refresh.
          }
        },
      },
    }
  );
}
