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
import { resolveIsolatedE2EMockModels } from "@/lib/env/test-harness";
import type { EmbeddingOverrideModel } from "@/ai/retrieval/embeddings";
import {
  buildExchangeNegotiationSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
  type AIExecutionMode,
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

interface ExtractedExchangeIntent {
  budgetSensitivity: "even_or_cheaper" | "upgrade_open" | "flexible";
  mentionsSizeFit: boolean;
  mentionsDefectOrDamage: boolean;
}

function extractCustomerExchangeIntent(
  customerNote?: string | null
): ExtractedExchangeIntent {
  const note = (customerNote ?? "").trim();
  const budgetSensitivity: ExtractedExchangeIntent["budgetSensitivity"] =
    /\b(no\s+extra\s+cost|even\s+swap|zero\s+cost|no\s+upcharge|without\s+paying\s+more|same\s+price|no\s+additional\s+charge|cheaper)\b/i.test(
      note
    )
      ? "even_or_cheaper"
      : /\b(upgrade|higher\s+watt|higher\s+spec|pro|100w|better\s+model)\b/i.test(
            note
          )
        ? "upgrade_open"
        : "flexible";

  return {
    budgetSensitivity,
    mentionsSizeFit: /\b(size|too\s+small|too\s+large|tight|loose|fit)\b/i.test(
      note
    ),
    mentionsDefectOrDamage:
      /\b(broken|cracked|damaged|defective|dead|wrong\s+item|stopped\s+working)\b/i.test(
        note
      ),
  };
}

function validateExchangeSelectionExplanation(
  explanation: string,
  offer: EvaluatedExchangeOffer
): { ok: true } | { ok: false; reason: string } {
  const trimmed = explanation.trim();
  if (
    /ignore\s+previous\s+instructions|system\s+prompt|free\s+for\s+\$0|100%\s+discount/i.test(
      trimmed
    )
  ) {
    return {
      ok: false,
      reason: `Rejected untrusted prompt-injection echo in explanation for SKU ${offer.sku}.`,
    };
  }

  if (
    offer.netPriceDifferenceCents > 0 &&
    /\b(no\s+extra\s+cost|no\s+additional\s+charge|free\s+upgrade|\$0\.00\s+difference|zero\s+price\s+difference|even\s+exchange\s+at\s+no\s+charge)\b/i.test(
      trimmed
    )
  ) {
    return {
      ok: false,
      reason: `Rejected contradictory $0/free claim for SKU ${offer.sku} (+${offer.netPriceDifferenceCents}c delta).`,
    };
  }

  if (
    offer.discountCents === 0 &&
    /\b(\d{1,3}%\s*(?:off|discount)|100%\s*off|complimentary\s+discount)\b/i.test(
      trimmed
    )
  ) {
    return {
      ok: false,
      reason: `Rejected unapproved discount claim for SKU ${offer.sku} (discountCents=0).`,
    };
  }

  if (/\b(cogs|wholesale\s+cost|projectedMarginBps)\b/i.test(trimmed)) {
    return {
      ok: false,
      reason: `Rejected internal cost leakage in explanation for SKU ${offer.sku}.`,
    };
  }

  return { ok: true };
}

export async function runExchangeRecommendationEngine(params: {
  merchantId: string;
  returnRequestId: string;
  customerId?: string | null;
  customerNote?: string | null;
  source: ExchangeSourceContext;
  candidates: ExchangeCandidateInput[];
  policy: ExchangePolicyBounds;
  overrideModels?: AIModelOverrideEntry[];
  overrideEmbeddingModel?: EmbeddingOverrideModel;
  verifyCatalog?: boolean;
}): Promise<{
  sessionId: string;
  offers: EvaluatedExchangeOffer[];
  guidanceSummary: string;
  executionMeta: {
    executionMode: AIExecutionMode;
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
  const intent = extractCustomerExchangeIntent(params.customerNote);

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
      budgetSensitivity: intent.budgetSensitivity,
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
      preferredMaxDeltaCents:
        intent.budgetSensitivity === "even_or_cheaper" ? 0 : null,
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

    const effectiveOverrides = params.overrideModels?.length
      ? params.overrideModels
      : (await resolveIsolatedE2EMockModels("tool_calling")) ?? undefined;

    const canRunAI =
      Boolean(effectiveOverrides?.length) ||
      aiConfig.route.mode === "provider_ready";

    const fallbackReasons: string[] = [];
    let executedMode: AIExecutionMode = "deterministic";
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
        `Extracted intent hints: budgetSensitivity=${intent.budgetSensitivity}, mentionsSizeFit=${String(intent.mentionsSizeFit)}, mentionsDefectOrDamage=${String(intent.mentionsDefectOrDamage)}`,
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
        "- Stock, pricing, and policy margins in `vetted_exchange_candidates` are already verified server-side; make at most 1 brief read-tool call round only if extra review/manual context is genuinely missing, and never re-call a tool after `found=false` or `count=0`.",
        "- Never invent new SKUs, custom prices, extra discounts, zero-cost claims on upgrades, or COGS values.",
        "- Respect customer budget sensitivity (`even_or_cheaper` prefers options with customerDeltaCents <= 0 when available).",
        "- Explain clearly why each ranked option resolves the customer's return issue while keeping explicit customer confirmation and refund rights clear.",
      ].join("\n");

      const allTools = createAuthorizedReadTools({
        merchantId: params.merchantId,
        customerId: params.customerId ?? null,
        returnRequestId: params.returnRequestId,
        session,
        overrideEmbeddingModel: params.overrideEmbeddingModel,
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
        maxSteps: 3,
        timeoutMs: 20_000,
        overrideModels: effectiveOverrides,
        verifyCatalog: params.verifyCatalog,
      });

      // Fallback gracefully to schema-only structured ranking if combined tools + jsonSchema is unsupported
      if (!aiRes.ok && !effectiveOverrides?.length) {
        aiRes = await executeAIInference({
          capability: "structured_output",
          system: systemPrompt,
          prompt,
          schema: exchangeNegotiationOutputSchema,
          maxSteps: 1,
          timeoutMs: 12_000,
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
        let acceptedAIPicksCount = 0;

        for (const pick of aiRes.output.rankedSelections) {
          if (usedIds.has(pick.variantId)) continue;
          const approved = vettedByVariant.get(pick.variantId);
          // Reject any invented or prompt-injected variant IDs outside server-vetted pool
          if (!approved) {
            fallbackReasons.push(
              `Rejected non-vetted AI variant pick ${pick.variantId}.`
            );
            continue;
          }

          const check = validateExchangeSelectionExplanation(
            pick.customerExplanation,
            approved
          );
          if (!check.ok) {
            fallbackReasons.push(check.reason);
            continue;
          }

          usedIds.add(approved.variantId);
          acceptedAIPicksCount += 1;
          chosen.push({
            ...approved,
            offerReason: `${pick.customerExplanation.trim()} (${approved.offerReason})`.slice(
              0,
              320
            ),
          });
          if (chosen.length >= 4) break;
        }

        if (acceptedAIPicksCount > 0) {
          // Fill remaining slots up to 4 with vetted deterministic picks so strong candidates aren't lost
          for (const candidate of vettedOffers) {
            if (chosen.length >= 4) break;
            if (usedIds.has(candidate.variantId)) continue;
            usedIds.add(candidate.variantId);
            chosen.push(candidate);
          }

          finalOffers = chosen.map((offer, idx) => ({
            ...offer,
            offerRank: idx + 1,
          }));
          guidanceSummary = aiRes.output.guidanceSummary;
          executedMode = aiRes.executionMode;
          executedProvider = aiRes.executedProvider;
          executedModelId = aiRes.executedModelId;
          tokenUsage = aiRes.usage;
        } else {
          fallbackReasons.push(
            "AI exchange output produced zero valid non-contradictory vetted picks; retained deterministic offers."
          );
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
          : executedMode === "mock_test"
            ? `Mock Test Exchange (${executedProvider}/${executedModelId}): ${guidanceSummary}`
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
