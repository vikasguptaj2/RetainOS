import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { aiSessions, aiToolEvents } from "@/db/schema";

export interface AISessionHandle {
  sessionId: string;
  merchantId: string;
  startedAtMs: number;
}

export async function startAISession(params: {
  merchantId: string;
  returnRequestId?: string | null;
  engineName: string;
  provider: string;
  modelId: string;
  inputSummaryJson: Record<string, unknown>;
}): Promise<AISessionHandle> {
  const [row] = await db
    .insert(aiSessions)
    .values({
      merchantId: params.merchantId,
      returnRequestId: params.returnRequestId ?? null,
      engineName: params.engineName,
      provider: params.provider,
      modelId: params.modelId,
      status: "active",
      inputSummaryJson: params.inputSummaryJson,
    })
    .returning({ id: aiSessions.id });

  return {
    sessionId: row.id,
    merchantId: params.merchantId,
    startedAtMs: Date.now(),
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
  tokenUsageJson?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}) {
  const latencyMs = Math.max(0, Date.now() - params.session.startedAtMs);
  await db
    .update(aiSessions)
    .set({
      status: params.status,
      decisionSummary: params.decisionSummary,
      latencyMs,
      tokenUsageJson: params.tokenUsageJson ?? null,
      errorMessage: params.errorMessage ?? null,
      completedAt: new Date(),
    })
    .where(eq(aiSessions.id, params.session.sessionId));
}
