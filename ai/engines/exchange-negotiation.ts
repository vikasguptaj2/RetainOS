import "server-only";
import { resolveAICapability } from "@/ai/providers/registry";
import { buildExchangeNegotiationSystemPrompt } from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import {
  evaluateExchangeCandidates,
  type EvaluatedExchangeOffer,
  type ExchangeCandidateInput,
  type ExchangePolicyBounds,
  type ExchangeSourceContext,
} from "@/features/exchanges/margin-calculator";

export async function runExchangeRecommendationEngine(params: {
  merchantId: string;
  returnRequestId: string;
  source: ExchangeSourceContext;
  candidates: ExchangeCandidateInput[];
  policy: ExchangePolicyBounds;
}): Promise<{
  sessionId: string;
  offers: EvaluatedExchangeOffer[];
  guidanceSummary: string;
}> {
  const aiConfig = resolveAICapability("structured_output");
  const systemPrompt = buildExchangeNegotiationSystemPrompt();

  const fallbackReason =
    aiConfig.route.mode === "deterministic_fallback"
      ? aiConfig.route.reason
      : "Live AI ranking disabled in deterministic stabilization mode.";

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "exchange_negotiation",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason,
    inputSummaryJson: {
      returnedVariantId: params.source.returnedVariantId,
      reason: params.source.reason,
      candidatePoolSize: params.candidates.length,
      minMarginBps: params.policy.minExchangeMarginBps,
      promptSize: systemPrompt.length,
    },
  });

  const t0 = Date.now();
  try {
    const offers = evaluateExchangeCandidates({
      source: params.source,
      candidates: params.candidates,
      policy: params.policy,
      maxOffers: 4,
    });

    await recordAIToolEvent({
      session,
      toolName: "calculateExchangeMargin",
      status: "succeeded",
      durationMs: Date.now() - t0,
      inputJson: {
        returnedVariantId: params.source.returnedVariantId,
        candidateCount: params.candidates.length,
      },
      outputSummaryJson: {
        approvedOfferCount: offers.length,
        topOfferSku: offers[0]?.sku ?? null,
        topMarginBps: offers[0]?.projectedMarginBps ?? null,
      },
    });

    const guidanceSummary =
      offers.length > 0
        ? `Identified ${offers.length} margin-compliant replacement option(s); top recommendation is ${offers[0].productName} (${offers[0].sku}).`
        : "No replacement SKU met both live inventory availability and minimum margin floor; customer retains direct refund option.";

    await completeAISession({
      session,
      status: "completed",
      decisionSummary: guidanceSummary,
    });

    return {
      sessionId: session.sessionId,
      offers,
      guidanceSummary,
    };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      decisionSummary: "Exchange candidate evaluation failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}
