import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { getServerEnv } from "@/lib/env/server";
import * as schema from "@/db/schema";

const globalForDb = globalThis as unknown as {
  __retainPgClient?: ReturnType<typeof postgres>;
};

function getPgClient() {
  if (globalForDb.__retainPgClient) {
    return globalForDb.__retainPgClient;
  }

  const { DATABASE_URL } = getServerEnv();
  const client = postgres(DATABASE_URL, {
    // Transaction pooler compatibility (PgBouncer / Supabase Supavisor)
    prepare: false,
    max: process.env.NODE_ENV === "production" ? 5 : 10,
    idle_timeout: 20,
    connect_timeout: 15,
  });

  if (process.env.NODE_ENV !== "production") {
    globalForDb.__retainPgClient = client;
  }

  return client;
}

/**
 * Primary server-only Drizzle ORM database handle.
 * Remember: Direct Postgres connections bypass Supabase RLS, so every query
 * or mutation MUST explicitly verify authentication, ownership, and tenant scope.
 */
export const db = drizzle({
  client: getPgClient(),
  schema,
});

export type RetainDatabase = typeof db;
