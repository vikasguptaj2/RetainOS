import "server-only";
import { resolveAICapability } from "@/ai/providers/registry";
import { buildRootCauseSynthesisSystemPrompt } from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import {
  listMerchantRootCauseFindings,
  recomputeMerchantRootCauseFindings,
} from "@/features/analytics/root-cause";

export async function runRootCauseIntelligenceEngine(params: {
  merchantId: string;
  actorProfileId?: string;
}) {
  const aiConfig = resolveAICapability("text");
  const systemPrompt = buildRootCauseSynthesisSystemPrompt();

  const session = await startAISession({
    merchantId: params.merchantId,
    engineName: "root_cause",
    provider: aiConfig.route.selectedProvider,
    modelId: aiConfig.route.selectedModelId,
    inputSummaryJson: {
      promptLength: systemPrompt.length,
    },
  });

  const t0 = Date.now();
  try {
    const updatedCount = await recomputeMerchantRootCauseFindings(
      params.merchantId,
      params.actorProfileId
    );
    const findings = await listMerchantRootCauseFindings(params.merchantId);

    await recordAIToolEvent({
      session,
      toolName: "retrieveProductReviews",
      status: "succeeded",
      durationMs: Date.now() - t0,
      inputJson: { merchantId: params.merchantId },
      outputSummaryJson: {
        updatedCount,
        totalFindings: findings.length,
      },
    });

    await completeAISession({
      session,
      status: "completed",
      decisionSummary: `Synthesized ${findings.length} SKU root-cause findings (${updatedCount} refreshed, mode=${aiConfig.route.mode}).`,
    });

    return {
      sessionId: session.sessionId,
      updatedCount,
      findings,
    };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      decisionSummary: "Root cause synthesis failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}
