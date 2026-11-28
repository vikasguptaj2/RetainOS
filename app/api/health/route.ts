import { NextRequest, NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  getConfiguredProvidersStatus,
  getEmbeddingCandidateCredentials,
  getEmbeddingCredentials,
  getServerEnv,
  type AIProviderName,
} from "@/lib/env/server";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  getModelCooldownSnapshots,
  getRecordedInferenceStatuses,
  resolveCatalogVerifiedModelForProvider,
  verifyProviderModelCatalog,
} from "@/ai/providers/model-verification";
import { executeAIInference } from "@/ai/providers/execution";
import { embedSearchQuery } from "@/ai/retrieval/embeddings";
import { getCurrentViewer } from "@/lib/auth/session";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { toPublicErrorResponse } from "@/lib/utils/errors";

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
      | "partial"
      | "failed" = anyConfigured
      ? "configured_unverified"
      : "missing_credentials";

    let catalogChecks: Array<{
      provider: AIProviderName;
      ok: boolean;
      configuredModel: string | null;
      configuredModelVerified: boolean | null;
      verifiedFallbackModel: string | null;
      error?: string;
    }> = [];

    let providerProbes: Array<{
      provider: AIProviderName;
      ok: boolean;
      modelId: string;
      latencyMs: number;
      error?: string;
    }> = [];

    let embeddingProbes: Array<{
      provider: "google" | "openai";
      ok: boolean;
      modelId: string | null;
      dimensions: number;
      latencyMs: number;
      error?: string;
    }> = [];

    if (shouldProbe && anyConfigured) {
      let rateLimitActor =
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "local";

      if (process.env.NODE_ENV === "production") {
        const viewer = await getCurrentViewer();
        if (!viewer || viewer.merchantMemberships.length === 0) {
          return NextResponse.json(
            {
              error: {
                code: "FORBIDDEN",
                message:
                  "Merchant session required for live AI health probe in production.",
              },
            },
            { status: 403 }
          );
        }
        rateLimitActor = viewer.userId;
      }

      enforceRateLimit({
        key: `health:probe:${rateLimitActor}`,
        maxRequests: 10,
        windowMs: 5 * 60 * 1000,
      });

      const configuredNames = (
        Object.keys(configuredProviders) as AIProviderName[]
      ).filter((p) => configuredProviders[p].configured);

      const checks = await Promise.all(
        configuredNames.map(async (p) => {
          const catalog = await verifyProviderModelCatalog(p);
          const resolved = await resolveCatalogVerifiedModelForProvider(
            p,
            "structured_output",
            { preferredModel: catalog.configuredModel }
          );
          return { catalog, resolved };
        })
      );

      catalogChecks = checks.map(({ catalog, resolved }) => ({
        provider: catalog.provider,
        ok: catalog.ok,
        configuredModel: catalog.configuredModel,
        configuredModelVerified: catalog.configuredModelVerified,
        verifiedFallbackModel: resolved.verifiedModelId,
        ...(catalog.error
          ? { error: sanitizeExternalErrorMessage(catalog.error) }
          : {}),
      }));

      // Probe EACH configured provider independently instead of relying on fallback
      const probeSchema = z.object({ status: z.literal("ok") });
      const genProbeTimeoutMs = Math.min(env.AI_REQUEST_TIMEOUT_MS, 20_000);

      providerProbes = await Promise.all(
        configuredNames.map(async (provider) => {
          const liveProbe = await executeAIInference({
            capability: "structured_output",
            targetProvider: provider,
            disableFallback: true,
            system: "Reply with JSON status ok.",
            prompt: "ping",
            schema: probeSchema,
            maxSteps: 1,
            maxRetries: 0,
            timeoutMs: genProbeTimeoutMs,
          });
          return {
            provider,
            ok: liveProbe.ok && liveProbe.output?.status === "ok",
            modelId: liveProbe.executedModelId,
            latencyMs: liveProbe.latencyMs,
            ...(liveProbe.errorMessage
              ? { error: sanitizeExternalErrorMessage(liveProbe.errorMessage) }
              : {}),
          };
        })
      );

      const embeddingCandidates = getEmbeddingCandidateCredentials();
      embeddingProbes = await Promise.all(
        embeddingCandidates.map(async (cand) => {
          const embProbe = await embedSearchQuery({
            text: "RetainOS live embedding probe",
            targetProvider: cand.provider,
            disableFallback: true,
            timeoutMs: genProbeTimeoutMs,
          });
          return {
            provider: cand.provider,
            ok:
              embProbe.ok &&
              embProbe.vector?.length === env.GEMINI_EMBEDDING_DIMENSIONS,
            modelId: embProbe.modelId,
            dimensions: embProbe.dimensions,
            latencyMs: embProbe.latencyMs,
            ...(!embProbe.ok && embProbe.fallbackReasons[0]
              ? {
                  error: sanitizeExternalErrorMessage(
                    embProbe.fallbackReasons[0]
                  ),
                }
              : {}),
          };
        })
      );

      const okCount = providerProbes.filter((p) => p.ok).length;
      if (okCount === providerProbes.length && okCount > 0) {
        inferenceStatus = "verified";
      } else if (okCount > 0) {
        inferenceStatus = "partial";
      } else {
        inferenceStatus = "failed";
      }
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
      infrastructureReady: true,
      liveInferenceVerified: inferenceStatus === "verified",
      credentialsState: inferenceStatus,
      aiMode:
        textRoute.mode === "provider_ready"
          ? textRoute.selectedProvider
          : "deterministic_fallback",
      inferenceVerification: {
        status: inferenceStatus,
        anyProviderConfigured: anyConfigured,
        note: !anyConfigured
          ? shouldProbe
            ? "Health check OK. Live probe skipped because no external AI provider API keys are configured; deterministic fallback active."
            : "No external AI provider API keys configured; deterministic fallback active."
          : inferenceStatus === "verified"
            ? "All configured AI providers verified cleanly."
            : inferenceStatus === "partial"
              ? "Some configured providers passed live verification while others failed; see providerProbes."
              : "Credentials present; pass ?probe=1 to verify each configured provider independently.",
        recordedProviders: getRecordedInferenceStatuses().map((s) => ({
          ...s,
          ...(s.error ? { error: sanitizeExternalErrorMessage(s.error) } : {}),
        })),
        modelCooldowns: getModelCooldownSnapshots(),
        ...(catalogChecks.length > 0 ? { catalogChecks } : {}),
        ...(providerProbes.length > 0 ? { providerProbes } : {}),
        ...(embeddingProbes.length > 0 ? { embeddingProbes } : {}),
      },
      configuredProviders,
      routing: {
        textPrimary: textRoute.selectedProvider,
        visionPrimary: visionRoute.selectedProvider,
        fallbackEnabled: env.AI_FALLBACK_ENABLED,
        crossProviderFallbackEnabled: textRoute.crossProviderFallbackEnabled,
        sameProviderModelFallbackEnabled: true,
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
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "RATE_LIMITED") {
      const rateRes = toPublicErrorResponse(error);
      return NextResponse.json(rateRes.body, { status: rateRes.status });
    }
    console.error("[RetainOS Health] Check failed:", sanitizeExternalErrorMessage(error));
    return NextResponse.json(
      {
        status: "degraded",
        database: "unreachable",
      },
      { status: 503 }
    );
  }
}
