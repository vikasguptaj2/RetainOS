import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { aiSessions, aiToolEvents } from "@/db/schema";
import type { AICapabilityResolution } from "@/ai/providers/capabilities";
import {
  redactSensitiveRecord,
  sanitizeExternalErrorMessage,
} from "@/lib/security/error-sanitizer";

export type AIExecutionMode = "deterministic" | "manual" | "ai" | "mock_test";

export interface AISessionHandle {
  sessionId: string;
  merchantId: string;
  startedAtMs: number;
  executionMode: AIExecutionMode;
  executedProvider: string;
  executedModelId: string;
  inputSummaryJson: Record<string, unknown>;
}

function formatPersistedProvider(
  mode: AIExecutionMode,
  provider: string
): string {
  if (mode === "ai") return provider;
  if (mode === "mock_test") {
    return provider.startsWith("mock:") ? provider : `mock:${provider}`;
  }
  return mode;
}

function formatPersistedModelId(
  mode: AIExecutionMode,
  modelId: string
): string {
  if (mode === "ai") return modelId;
  if (mode === "mock_test") {
    return modelId.startsWith("mock:") ? modelId : `mock:${modelId}`;
  }
  return `${mode}-v1`;
}

export async function startAISession(params: {
  merchantId: string;
  returnRequestId?: string | null;
  engineName: string;
  requestedCapability?: string;
  executionMode: AIExecutionMode;
  executedProvider: string;
  executedModelId: string;
  configuredRoute?: AICapabilityResolution;
  fallbackReason?: string;
  inputSummaryJson: Record<string, unknown>;
}): Promise<AISessionHandle> {
  // Never attribute live execution unless an actual live external AI call runs
  const persistedProvider = formatPersistedProvider(
    params.executionMode,
    params.executedProvider
  );
  const persistedModelId = formatPersistedModelId(
    params.executionMode,
    params.executedModelId
  );

  const sanitizedSummary = redactSensitiveRecord({
    ...params.inputSummaryJson,
    requestedCapability: params.requestedCapability ?? null,
    executionMode: params.executionMode,
    isMockedTest: params.executionMode === "mock_test",
    configuredPrimaryProvider:
      params.configuredRoute?.selectedProvider ?? null,
    configuredModelId: params.configuredRoute?.selectedModelId ?? null,
    configuredRouteMode: params.configuredRoute?.mode ?? null,
    fallbackReason:
      params.fallbackReason ?? params.configuredRoute?.reason ?? null,
  });

  const [row] = await db
    .insert(aiSessions)
    .values({
      merchantId: params.merchantId,
      returnRequestId: params.returnRequestId ?? null,
      engineName: params.engineName,
      provider: persistedProvider,
      modelId: persistedModelId,
      status: "active",
      inputSummaryJson: sanitizedSummary,
    })
    .returning({ id: aiSessions.id });

  return {
    sessionId: row.id,
    merchantId: params.merchantId,
    startedAtMs: Date.now(),
    executionMode: params.executionMode,
    executedProvider: persistedProvider,
    executedModelId: persistedModelId,
    inputSummaryJson: sanitizedSummary,
  };
}

/**
 * Updates session attribution in-place once runtime execution resolves which
 * provider/model actually ran (or whether execution was a mocked test or deterministic).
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
  session.executedProvider = formatPersistedProvider(
    update.executionMode,
    update.executedProvider
  );
  session.executedModelId = formatPersistedModelId(
    update.executionMode,
    update.executedModelId
  );

  const reasons = (update.fallbackReasons ?? [])
    .filter(Boolean)
    .map((r) => sanitizeExternalErrorMessage(r));
  session.inputSummaryJson = redactSensitiveRecord({
    ...session.inputSummaryJson,
    executionMode: session.executionMode,
    isMockedTest: session.executionMode === "mock_test",
    fallbackReason:
      reasons.length > 0
        ? reasons.join(" | ")
        : session.inputSummaryJson.fallbackReason ?? null,
    fallbackReasons: reasons,
  });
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
    inputJson: redactSensitiveRecord(params.inputJson),
    outputSummaryJson: redactSensitiveRecord(params.outputSummaryJson),
    errorMessage: params.errorMessage
      ? sanitizeExternalErrorMessage(params.errorMessage)
      : null,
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
  const hasUsage =
    params.session.executionMode === "ai" ||
    params.session.executionMode === "mock_test";

  await db
    .update(aiSessions)
    .set({
      provider: params.session.executedProvider,
      modelId: params.session.executedModelId,
      status: params.status,
      inputSummaryJson: redactSensitiveRecord(params.session.inputSummaryJson),
      decisionSummary: sanitizeExternalErrorMessage(params.decisionSummary, params.decisionSummary),
      latencyMs,
      tokenUsageJson: hasUsage ? (params.tokenUsageJson ?? null) : null,
      errorMessage: params.errorMessage
        ? sanitizeExternalErrorMessage(params.errorMessage)
        : null,
      completedAt: new Date(),
    })
    .where(eq(aiSessions.id, params.session.sessionId));
}

function sessionFallbackUpdate(
  session: AISessionHandle,
  fallbackReasons: string[]
): void {
  const reasons = fallbackReasons
    .filter(Boolean)
    .map((r) => sanitizeExternalErrorMessage(r));
  if (reasons.length === 0) return;
  session.inputSummaryJson = {
    ...session.inputSummaryJson,
    fallbackReason: reasons.join(" | "),
    fallbackReasons: reasons,
  };
}
