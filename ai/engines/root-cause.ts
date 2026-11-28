import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  executeAIInference,
  type AIModelOverrideEntry,
} from "@/ai/providers/execution";
import {
  buildRootCauseSynthesisSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import {
  computeMerchantRootCauseCandidates,
  listMerchantRootCauseFindings,
  persistMerchantRootCauseFindings,
  type RootCauseAISynthesisOverride,
} from "@/features/analytics/root-cause";

const rootCauseSynthesisOutputSchema = z.object({
  syntheses: z.array(
    z.object({
      findingKey: z.string(),
      themeTitle: z.string().min(4).max(120),
      hypothesisSummary: z.string().min(10).max(500),
      complaintThemes: z.array(z.string().min(2).max(120)).min(1).max(5),
      supportingEvidence: z.array(z.string().min(3).max(220)).min(1).max(4),
      actionableRecommendation: z.string().min(10).max(400),
    })
  ),
});

export async function runRootCauseIntelligenceEngine(params: {
  merchantId: string;
  actorProfileId?: string;
  overrideModels?: AIModelOverrideEntry[];
  verifyCatalog?: boolean;
}) {
  const aiConfig = resolveAICapability("structured_output");
  const systemPrompt = buildRootCauseSynthesisSystemPrompt();

  const session = await startAISession({
    merchantId: params.merchantId,
    engineName: "root_cause",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason:
      aiConfig.route.mode === "deterministic_fallback"
        ? aiConfig.route.reason
        : "Pending SKU root-cause synthesis.",
    inputSummaryJson: {
      promptLength: systemPrompt.length,
    },
  });

  const t0 = Date.now();
  try {
    const candidates = await computeMerchantRootCauseCandidates(params.merchantId);

    const canRunAI =
      candidates.length > 0 &&
      (Boolean(params.overrideModels?.length) ||
        aiConfig.route.mode === "provider_ready");

    const aiSyntheses = new Map<string, RootCauseAISynthesisOverride>();
    const fallbackReasons: string[] = [];
    let executedMode: "ai" | "deterministic" = "deterministic";
    let executedProvider = "deterministic";
    let executedModelId = "deterministic-v1";
    let tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null = null;

    if (canRunAI) {
      const candidatePayloads = candidates
        .map(
          (c) =>
            [
              `findingKey=${c.sku}::${c.dominantReason}`,
              `product="${c.productName}" sku=${c.sku} dominantReason=${c.dominantReason}`,
              `verifiedStats: returnCount=${c.returnCount}, orderCount=${c.orderCount}, returnRatePercent=${(c.returnRateBps / 100).toFixed(1)}%, severity=${c.severity}, reviewSignalsCount=${c.reviewSignalsCount}`,
              `sentimentTags: [${c.uniqueTags.join(", ")}]`,
              `customerReturnNotes:\n${c.returnNotes.map((n) => `- ${n}`).join("\n") || "- (none)"}`,
              `lowRatingReviews:\n${c.reviewExcerpts.map((r) => `- ${r}`).join("\n") || "- (none)"}`,
            ].join("\n")
        )
        .join("\n\n===\n\n");

      const prompt = [
        "Synthesize qualitative root-cause hypotheses and concrete merchant actions for each verified SKU below.",
        wrapUntrustedContext("sku_return_and_review_records", candidatePayloads),
        "",
        "Strict rules:",
        "- Reference exact `findingKey` values (`SKU::reason`) without altering or inventing any counts, rates, or percentages.",
        "- Keep statistical facts distinct from causal hypotheses.",
        "- Ground complaint themes and supporting evidence strictly in the customer return notes, sentiment tags, and review excerpts above.",
      ].join("\n");

      const aiRes = await executeAIInference({
        capability: "structured_output",
        system: systemPrompt,
        prompt,
        schema: rootCauseSynthesisOutputSchema,
        maxSteps: 1,
        overrideModels: params.overrideModels,
        verifyCatalog: params.verifyCatalog,
      });

      fallbackReasons.push(...aiRes.fallbackReasons);

      if (aiRes.ok && aiRes.output) {
        const candidateByKey = new Map(
          candidates.map((c) => [`${c.sku}::${c.dominantReason}`, c])
        );

        for (const item of aiRes.output.syntheses) {
          const matched = candidateByKey.get(item.findingKey);
          if (!matched) continue;
          aiSyntheses.set(item.findingKey, {
            sku: matched.sku,
            dominantReason: matched.dominantReason,
            themeTitle: item.themeTitle,
            hypothesisSummary: item.hypothesisSummary,
            complaintThemes: item.complaintThemes,
            supportingEvidence: item.supportingEvidence,
            actionableRecommendation: item.actionableRecommendation,
            provider: aiRes.executedProvider,
            modelId: aiRes.executedModelId,
          });
        }

        if (aiSyntheses.size > 0) {
          executedMode = "ai";
          executedProvider = aiRes.executedProvider;
          executedModelId = aiRes.executedModelId;
          tokenUsage = aiRes.usage;
        }
      }
    } else if (candidates.length > 0) {
      fallbackReasons.push(aiConfig.route.reason);
    }

    const updatedCount = await persistMerchantRootCauseFindings({
      merchantId: params.merchantId,
      candidates,
      aiSyntheses,
      actorProfileId: params.actorProfileId,
    });
    const findings = await listMerchantRootCauseFindings(params.merchantId);

    await recordAIToolEvent({
      session,
      toolName: "retrieveProductReviews",
      status: "succeeded",
      durationMs: Date.now() - t0,
      inputJson: {
        merchantId: params.merchantId,
        candidateSkuCount: candidates.length,
      },
      outputSummaryJson: {
        updatedCount,
        totalFindings: findings.length,
        aiSynthesizedCount: aiSyntheses.size,
      },
    });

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
          ? `Root Cause AI (${executedProvider}/${executedModelId}) synthesized ${aiSyntheses.size} SKU finding(s) alongside verified SQL counts (${findings.length} total).`
          : `Deterministic SQL computed ${findings.length} SKU root-cause findings (${updatedCount} refreshed).`,
    });

    return {
      sessionId: session.sessionId,
      updatedCount,
      findings,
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
      decisionSummary: "Root cause synthesis failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    }).catch(() => {});
    throw err;
  }
}
