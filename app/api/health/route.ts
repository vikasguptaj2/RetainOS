import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import {
  getConfiguredProvidersStatus,
  getEmbeddingCredentials,
  getServerEnv,
  type AIProviderName,
} from "@/lib/env/server";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  getRecordedInferenceStatuses,
  verifyProviderModelCatalog,
} from "@/ai/providers/model-verification";
import { executeAIInference } from "@/ai/providers/execution";
import { getCurrentViewer } from "@/lib/auth/session";

export async function GET(request: NextRequest) {
  const env = getServerEnv();
  const shouldProbe = request.nextUrl.searchParams.get("probe") === "1";

  try {
    await db.execute(sql`select 1 as ok`);

    const configuredProviders = getConfiguredProvidersStatus();
    const textRoute = resolveAICapability("text").route;
    const visionRoute = resolveAICapability("vision").route;
    const embeddingCreds = getEmbeddingCredentials();

    const anyConfigured = Object.values(configuredProviders).some(
      (entry) => entry.configured
    );

    let inferenceStatus:
      | "missing_credentials"
      | "configured_unverified"
      | "verified"
      | "failed" = anyConfigured
      ? "configured_unverified"
      : "missing_credentials";

    let catalogChecks: Array<{
      provider: AIProviderName;
      ok: boolean;
      configuredModel: string | null;
      configuredModelVerified: boolean | null;
      error?: string;
    }> = [];

    let probeInference: {
      ok: boolean;
      provider: string;
      modelId: string;
      latencyMs: number;
      fallbackReasons: string[];
      error?: string;
    } | null = null;

    if (shouldProbe && anyConfigured) {
      let authorizedToProbe = process.env.NODE_ENV !== "production";
      if (!authorizedToProbe) {
        const viewer = await getCurrentViewer();
        authorizedToProbe = Boolean(viewer && viewer.merchantMemberships.length > 0);
      }
      if (!authorizedToProbe) {
        return NextResponse.json(
          { error: { code: "FORBIDDEN", message: "Merchant session required for live AI health probe in production." } },
          { status: 403 }
        );
      }

      const configuredNames = (
        Object.keys(configuredProviders) as AIProviderName[]
      ).filter((p) => configuredProviders[p].configured);

      const checks = await Promise.all(
        configuredNames.map((p) => verifyProviderModelCatalog(p))
      );
      catalogChecks = checks.map((c) => ({
        provider: c.provider,
        ok: c.ok,
        configuredModel: c.configuredModel,
        configuredModelVerified: c.configuredModelVerified,
        ...(c.error ? { error: c.error } : {}),
      }));

      const liveProbe = await executeAIInference({
        capability: "text",
        system: "Reply briefly with OK.",
        prompt: "ping",
        maxSteps: 1,
        maxRetries: 0,
        timeoutMs: Math.min(env.AI_REQUEST_TIMEOUT_MS, 10_000),
      });

      probeInference = {
        ok: liveProbe.ok,
        provider: liveProbe.executedProvider,
        modelId: liveProbe.executedModelId,
        latencyMs: liveProbe.latencyMs,
        fallbackReasons: liveProbe.fallbackReasons,
        ...(liveProbe.errorMessage ? { error: liveProbe.errorMessage } : {}),
      };
      inferenceStatus = liveProbe.ok ? "verified" : "failed";
    } else if (anyConfigured) {
      const recorded = getRecordedInferenceStatuses();
      if (recorded.some((r) => r.ok)) {
        inferenceStatus = "verified";
      } else if (recorded.some((r) => !r.ok)) {
        inferenceStatus = "failed";
      }
    }

    return NextResponse.json({
      status: "ok",
      app: env.NEXT_PUBLIC_APP_NAME,
      database: "connected",
      aiMode:
        textRoute.mode === "provider_ready"
          ? textRoute.selectedProvider
          : "deterministic_fallback",
      inferenceVerification: {
        status: inferenceStatus,
        anyProviderConfigured: anyConfigured,
        note: !anyConfigured
          ? "No external AI provider API keys configured; deterministic fallback active."
          : inferenceStatus === "verified"
            ? "Live AI inference has been verified."
            : "Credentials present; pass ?probe=1 to run a live model verification check.",
        recordedProviders: getRecordedInferenceStatuses(),
        ...(catalogChecks.length > 0 ? { catalogChecks } : {}),
        ...(probeInference ? { probeInference } : {}),
      },
      configuredProviders,
      routing: {
        textPrimary: textRoute.selectedProvider,
        visionPrimary: visionRoute.selectedProvider,
        fallbackEnabled: env.AI_FALLBACK_ENABLED,
      },
      embedding: {
        configured: Boolean(embeddingCreds),
        provider: embeddingCreds?.provider ?? null,
        model: embeddingCreds?.model ?? null,
        dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
      },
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
