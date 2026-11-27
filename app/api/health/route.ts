import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getProviderCredentials, getServerEnv } from "@/lib/env/server";

export async function GET() {
  const env = getServerEnv();
  try {
    await db.execute(sql`select 1 as ok`);
    const aiConfigured = Boolean(
      getProviderCredentials(env.AI_PRIMARY_PROVIDER)
    );
    return NextResponse.json({
      status: "ok",
      app: env.NEXT_PUBLIC_APP_NAME,
      database: "connected",
      aiMode: aiConfigured ? env.AI_PRIMARY_PROVIDER : "deterministic_fallback",
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[RetainOS Health] DB check failed:", error);
    return NextResponse.json(
      {
        status: "degraded",
        database: "unreachable",
      },
      { status: 503 }
    );
  }
}
