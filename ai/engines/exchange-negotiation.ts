import "server-only";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { productReviews } from "@/db/schema";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  executeAIInference,
  type AIModelOverrideEntry,
} from "@/ai/providers/execution";
import {
  buildExchangeNegotiationSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import { createAuthorizedReadTools } from "@/ai/tools/executors";
import {
  evaluateExchangeCandidates,
  type EvaluatedExchangeOffer,
  type ExchangeCandidateInput,
  type ExchangePolicyBounds,
  type ExchangeSourceContext,
} from "@/features/exchanges/margin-calculator";

const exchangeNegotiationOutputSchema = z.object({
  guidanceSummary: z.string().min(10).max(400),
  rankedSelections: z
    .array(
      z.object({
        variantId: z.string(),
        customerExplanation: z.string().min(10).max(260),
      })
    )
    .min(1)
    .max(4),
});

export async function runExchangeRecommendationEngine(params: {
  merchantId: string;
  returnRequestId: string;
  customerId?: string | null;
  customerNote?: string | null;
  source: ExchangeSourceContext;
  candidates: ExchangeCandidateInput[];
  policy: ExchangePolicyBounds;
  overrideModels?: AIModelOverrideEntry[];
  verifyCatalog?: boolean;
}): Promise<{
  sessionId: string;
  offers: EvaluatedExchangeOffer[];
  guidanceSummary: string;
  executionMeta: {
    executionMode: "ai" | "deterministic";
    executedProvider: string;
    executedModelId: string;
    fallbackReasons: string[];
    tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null;
    latencyMs: number;
  };
}> {
  const aiConfig = resolveAICapability("tool_calling");
  const systemPrompt = buildExchangeNegotiationSystemPrompt();

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "exchange_negotiation",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason:
      aiConfig.route.mode === "deterministic_fallback"
        ? aiConfig.route.reason
        : "Pending agentic exchange candidate ranking.",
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
    // Server remains sole financial authority: compute all stock & margin-compliant offers first
    const vettedOffers = evaluateExchangeCandidates({
      source: params.source,
      candidates: params.candidates,
      policy: params.policy,
      maxOffers: 8,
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
        approvedOfferCount: vettedOffers.length,
        topOfferSku: vettedOffers[0]?.sku ?? null,
        topMarginBps: vettedOffers[0]?.projectedMarginBps ?? null,
      },
    });

    if (vettedOffers.length === 0) {
      const guidanceSummary =
        "No replacement SKU met both live inventory availability and minimum margin floor; customer retains direct refund option.";

      await completeAISession({
        session,
        status: "completed",
        executionMode: "deterministic",
        executedProvider: "deterministic",
        executedModelId: "deterministic-v1",
        decisionSummary: guidanceSummary,
      });

      return {
        sessionId: session.sessionId,
        offers: [],
        guidanceSummary,
        executionMeta: {
          executionMode: "deterministic",
          executedProvider: "deterministic",
          executedModelId: "deterministic-v1",
          fallbackReasons: [],
          tokenUsage: null,
          latencyMs: Date.now() - t0,
        },
      };
    }

    const canRunAI =
      Boolean(params.overrideModels?.length) ||
      aiConfig.route.mode === "provider_ready";

    const fallbackReasons: string[] = [];
    let executedMode: "ai" | "deterministic" = "deterministic";
    let executedProvider = "deterministic";
    let executedModelId = "deterministic-v1";
    let tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null = null;
    let finalOffers = vettedOffers.slice(0, 4);
    let guidanceSummary = `Identified ${finalOffers.length} margin-compliant replacement option(s); top recommendation is ${finalOffers[0].productName} (${finalOffers[0].sku}).`;

    if (canRunAI) {
      const candidateProductIds = [
        ...new Set(vettedOffers.map((o) => o.productId)),
      ];
      const reviewDigestRows =
        candidateProductIds.length > 0
          ? await db
              .select({
                productId: productReviews.productId,
                rating: productReviews.rating,
                title: productReviews.title,
                sentimentTagsJson: productReviews.sentimentTagsJson,
              })
              .from(productReviews)
              .where(
                and(
                  eq(productReviews.merchantId, params.merchantId),
                  inArray(productReviews.productId, candidateProductIds),
                  sql`${productReviews.rating} >= 4`
                )
              )
              .orderBy(desc(productReviews.rating))
              .limit(12)
          : [];

      const safeVettedList = vettedOffers
        .map(
          (o, idx) =>
            `${idx + 1}. variantId=${o.variantId} | productId=${o.productId} | sku=${o.sku} | name="${o.productName} - ${o.variantTitle}" | stock=${o.availableStock} | retailPriceCents=${o.offeredVariantPriceCents} | discountCents=${o.discountCents} | customerDeltaCents=${o.netPriceDifferenceCents} | deterministicReason="${o.offerReason}"`
        )
        .join("\n");

      const prompt = [
        `Evaluate the pre-vetted in-stock replacement candidates for return ${params.returnRequestId}.`,
        `Returned reason: ${params.source.reason} (quantity=${params.source.quantity}, originalCreditCents=${params.source.returnedUnitPriceCents * params.source.quantity})`,
        wrapUntrustedContext(
          "customer_return_note",
          params.customerNote?.trim() || "No extra customer note provided."
        ),
        wrapUntrustedContext("vetted_exchange_candidates", safeVettedList),
        wrapUntrustedContext(
          "candidate_review_highlights",
          reviewDigestRows
            .map(
              (r) =>
                `productId=${r.productId} rating=${r.rating}/5 title="${r.title}" tags=[${r.sentimentTagsJson.join(",")}]`
            )
            .join("\n") || "No review highlights available."
        ),
        "",
        "Instructions:",
        "- Rank up to 4 candidates using ONLY the exact `variantId` values listed in `vetted_exchange_candidates`.",
        "- You may optionally inspect `retrieveProductReviews`, `getInventory`, or `retrieveKnowledge` before ranking.",
        "- Never invent new SKUs, custom prices, extra discounts, or COGS values.",
        "- Explain clearly why each ranked option resolves the customer's return issue while keeping explicit customer confirmation and refund rights clear.",
      ].join("\n");

      const allTools = createAuthorizedReadTools({
        merchantId: params.merchantId,
        customerId: params.customerId ?? null,
        returnRequestId: params.returnRequestId,
        session,
        exchangePool: {
          source: params.source,
          candidates: params.candidates,
          policy: params.policy,
          preEvaluatedOffers: vettedOffers,
        },
      });

      const negotiationTools = {
        retrieveProductReviews: allTools.retrieveProductReviews,
        getInventory: allTools.getInventory,
        retrieveKnowledge: allTools.retrieveKnowledge,
        calculateExchangeMargin: allTools.calculateExchangeMargin,
      };

      let aiRes = await executeAIInference({
        capability: "tool_calling",
        system: systemPrompt,
        prompt,
        schema: exchangeNegotiationOutputSchema,
        tools: negotiationTools,
        overrideModels: params.overrideModels,
        verifyCatalog: params.verifyCatalog,
      });

      // Fallback gracefully to schema-only structured ranking if combined tools + jsonSchema is unsupported
      if (!aiRes.ok && !params.overrideModels?.length) {
        aiRes = await executeAIInference({
          capability: "structured_output",
          system: systemPrompt,
          prompt,
          schema: exchangeNegotiationOutputSchema,
          maxSteps: 1,
          verifyCatalog: params.verifyCatalog,
        });
      }

      fallbackReasons.push(...aiRes.fallbackReasons);

      if (aiRes.ok && aiRes.output) {
        const vettedByVariant = new Map<string, EvaluatedExchangeOffer>(
          vettedOffers.map((o) => [o.variantId, o])
        );
        const chosen: EvaluatedExchangeOffer[] = [];
        const usedIds = new Set<string>();

        for (const pick of aiRes.output.rankedSelections) {
          if (usedIds.has(pick.variantId)) continue;
          const approved = vettedByVariant.get(pick.variantId);
          // Reject any invented or prompt-injected variant IDs outside server-vetted pool
          if (!approved) continue;

          usedIds.add(approved.variantId);
          chosen.push({
            ...approved,
            offerReason: `${pick.customerExplanation.trim()} (${approved.offerReason})`.slice(
              0,
              320
            ),
          });
          if (chosen.length >= 4) break;
        }

        // Fill up to 4 with remaining highest-scoring vetted offers so strong candidates aren't lost
        for (const candidate of vettedOffers) {
          if (chosen.length >= 4) break;
          if (usedIds.has(candidate.variantId)) continue;
          usedIds.add(candidate.variantId);
          chosen.push(candidate);
        }

        if (chosen.length > 0) {
          finalOffers = chosen.map((offer, idx) => ({
            ...offer,
            offerRank: idx + 1,
          }));
          guidanceSummary = aiRes.output.guidanceSummary;
          executedMode = "ai";
          executedProvider = aiRes.executedProvider;
          executedModelId = aiRes.executedModelId;
          tokenUsage = aiRes.usage;
        }
      }
    } else {
      fallbackReasons.push(aiConfig.route.reason);
    }

    await completeAISession({
      session,
      status: "completed",
      executionMode: executedMode,
      executedProvider,
      executedModelId,
      fallbackReasons,
      tokenUsageJson: tokenUsage,
      decisionSummary:
        executedMode === "ai"
          ? `Agentic Exchange (${executedProvider}/${executedModelId}): ${guidanceSummary}`
          : guidanceSummary,
    });

    return {
      sessionId: session.sessionId,
      offers: finalOffers,
      guidanceSummary,
      executionMeta: {
        executionMode: executedMode,
        executedProvider,
        executedModelId,
        fallbackReasons,
        tokenUsage,
        latencyMs: Date.now() - t0,
      },
    };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      executionMode: "deterministic",
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      decisionSummary: "Exchange candidate evaluation failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    }).catch(() => {});
    throw err;
  }
}
