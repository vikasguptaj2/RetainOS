import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { aiSessions, aiToolEvents } from "@/db/schema";
import type { AICapabilityResolution } from "@/ai/providers/capabilities";

export type AIExecutionMode = "deterministic" | "manual" | "ai";

export interface AISessionHandle {
  sessionId: string;
  merchantId: string;
  startedAtMs: number;
  executionMode: AIExecutionMode;
  executedProvider: string;
  executedModelId: string;
  inputSummaryJson: Record<string, unknown>;
}

export async function startAISession(params: {
  merchantId: string;
  returnRequestId?: string | null;
  engineName: string;
  executionMode: AIExecutionMode;
  executedProvider: string;
  executedModelId: string;
  configuredRoute?: AICapabilityResolution;
  fallbackReason?: string;
  inputSummaryJson: Record<string, unknown>;
}): Promise<AISessionHandle> {
  // Never attribute execution to an external AI provider unless an actual AI call is executed
  const persistedProvider =
    params.executionMode === "ai"
      ? params.executedProvider
      : params.executionMode;
  const persistedModelId =
    params.executionMode === "ai"
      ? params.executedModelId
      : `${params.executionMode}-v1`;

  const inputSummaryJson: Record<string, unknown> = {
    ...params.inputSummaryJson,
    executionMode: params.executionMode,
    configuredPrimaryProvider:
      params.configuredRoute?.selectedProvider ?? null,
    configuredModelId: params.configuredRoute?.selectedModelId ?? null,
    configuredRouteMode: params.configuredRoute?.mode ?? null,
    fallbackReason:
      params.fallbackReason ?? params.configuredRoute?.reason ?? null,
  };

  const [row] = await db
    .insert(aiSessions)
    .values({
      merchantId: params.merchantId,
      returnRequestId: params.returnRequestId ?? null,
      engineName: params.engineName,
      provider: persistedProvider,
      modelId: persistedModelId,
      status: "active",
      inputSummaryJson,
    })
    .returning({ id: aiSessions.id });

  return {
    sessionId: row.id,
    merchantId: params.merchantId,
    startedAtMs: Date.now(),
    executionMode: params.executionMode,
    executedProvider: persistedProvider,
    executedModelId: persistedModelId,
    inputSummaryJson,
  };
}

/**
 * Updates session attribution in-place once runtime execution resolves which
 * provider/model actually ran (or whether runtime fallback dropped to deterministic).
 */
export function syncAISessionExecution(
  session: AISessionHandle,
  update: {
    executionMode: AIExecutionMode;
    executedProvider: string;
    executedModelId: string;
    fallbackReasons?: string[];
  }
): void {
  session.executionMode = update.executionMode;
  session.executedProvider =
    update.executionMode === "ai"
      ? update.executedProvider
      : update.executionMode;
  session.executedModelId =
    update.executionMode === "ai"
      ? update.executedModelId
      : `${update.executionMode}-v1`;

  const reasons = (update.fallbackReasons ?? []).filter(Boolean);
  session.inputSummaryJson = {
    ...session.inputSummaryJson,
    executionMode: session.executionMode,
    fallbackReason:
      reasons.length > 0
        ? reasons.join(" | ")
        : session.inputSummaryJson.fallbackReason ?? null,
    fallbackReasons: reasons,
  };
}

export async function recordAIToolEvent(params: {
  session: AISessionHandle;
  toolName: string;
  status: "succeeded" | "failed";
  durationMs: number;
  inputJson: Record<string, unknown>;
  outputSummaryJson: Record<string, unknown>;
  errorMessage?: string;
}) {
  await db.insert(aiToolEvents).values({
    merchantId: params.session.merchantId,
    aiSessionId: params.session.sessionId,
    toolName: params.toolName,
    status: params.status,
    durationMs: Math.max(0, Math.trunc(params.durationMs)),
    inputJson: params.inputJson,
    outputSummaryJson: params.outputSummaryJson,
    errorMessage: params.errorMessage ?? null,
  });
}

export async function completeAISession(params: {
  session: AISessionHandle;
  status: "completed" | "failed" | "escalated";
  decisionSummary: string;
  errorMessage?: string;
  executionMode?: AIExecutionMode;
  executedProvider?: string;
  executedModelId?: string;
  fallbackReasons?: string[];
  tokenUsageJson?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  } | null;
}) {
  if (
    params.executionMode !== undefined &&
    params.executedProvider !== undefined &&
    params.executedModelId !== undefined
  ) {
    syncAISessionExecution(params.session, {
      executionMode: params.executionMode,
      executedProvider: params.executedProvider,
      executedModelId: params.executedModelId,
      fallbackReasons: params.fallbackReasons,
    });
  } else if (params.fallbackReasons && params.fallbackReasons.length > 0) {
    sessionFallbackUpdate(params.session, params.fallbackReasons);
  }

  const latencyMs = Math.max(0, Date.now() - params.session.startedAtMs);
  await db
    .update(aiSessions)
    .set({
      provider: params.session.executedProvider,
      modelId: params.session.executedModelId,
      status: params.status,
      inputSummaryJson: params.session.inputSummaryJson,
      decisionSummary: params.decisionSummary,
      latencyMs,
      // Token usage is only recorded when an actual AI model execution returns usage metrics
      tokenUsageJson:
        params.session.executionMode === "ai"
          ? (params.tokenUsageJson ?? null)
          : null,
      errorMessage: params.errorMessage ?? null,
      completedAt: new Date(),
    })
    .where(eq(aiSessions.id, params.session.sessionId));
}

function sessionFallbackUpdate(
  session: AISessionHandle,
  fallbackReasons: string[]
): void {
  const reasons = fallbackReasons.filter(Boolean);
  if (reasons.length === 0) return;
  session.inputSummaryJson = {
    ...session.inputSummaryJson,
    fallbackReason: reasons.join(" | "),
    fallbackReasons: reasons,
  };
}
