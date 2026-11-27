import { createBrowserClient } from "@supabase/ssr";
import { getClientEnv } from "@/lib/env/client";

/** Creates a browser-side Supabase client bound to session cookies. */
export function createSupabaseBrowserClient() {
  const env = getClientEnv();
  return createBrowserClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}
