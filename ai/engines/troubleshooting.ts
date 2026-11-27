import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  buildTroubleshootingSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import { retrieveKnowledgeForTroubleshooting } from "@/ai/retrieval/knowledge";

export const troubleshootingEngineOutputSchema = z.object({
  steps: z
    .array(
      z.object({
        stepNumber: z.number().int().min(1).max(3),
        title: z.string(),
        instruction: z.string(),
        expectedOutcome: z.string(),
        sourceDocumentId: z.string().nullable().optional(),
        sourceTitle: z.string().nullable().optional(),
        retrievalMode: z.string().optional(),
      })
    )
    .min(1)
    .max(3),
  groundedChunkIds: z.array(z.string()),
  primaryDocumentId: z.string().nullable(),
  primaryDocumentTitle: z.string().nullable(),
  retrievalMode: z.enum(["fts_keyword", "product_fallback", "generic_fallback"]),
  sourceMode: z.enum(["deterministic", "ai_rag"]),
});

export type TroubleshootingEngineOutput = z.infer<
  typeof troubleshootingEngineOutputSchema
>;

export async function runTroubleshootingEngine(params: {
  merchantId: string;
  returnRequestId: string;
  productId: string | null;
  queryText: string;
  attemptNumber: number;
}): Promise<{
  sessionId: string;
  output: TroubleshootingEngineOutput;
}> {
  const aiConfig = resolveAICapability("text");
  const systemPrompt = buildTroubleshootingSystemPrompt();
  const safeQueryContext = wrapUntrustedContext("customer_symptom", params.queryText);

  const fallbackReason =
    aiConfig.route.mode === "deterministic_fallback"
      ? aiConfig.route.reason
      : "Live AI RAG generation disabled in deterministic stabilization mode.";

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "troubleshooting",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason,
    inputSummaryJson: {
      productId: params.productId,
      attemptNumber: params.attemptNumber,
      promptBytes: systemPrompt.length + safeQueryContext.length,
    },
  });

  const t0 = Date.now();
  try {
    const matches = await retrieveKnowledgeForTroubleshooting({
      merchantId: params.merchantId,
      productId: params.productId,
      queryText: params.queryText,
      limit: 3,
    });

    await recordAIToolEvent({
      session,
      toolName: "retrieveKnowledge",
      status: "succeeded",
      durationMs: Date.now() - t0,
      inputJson: { productId: params.productId, queryText: params.queryText },
      outputSummaryJson: {
        matchCount: matches.length,
        documentTitles: [...new Set(matches.map((m) => m.documentTitle))],
        modes: matches.map((m) => m.retrievalMode),
      },
    });

    const retrievalMode: TroubleshootingEngineOutput["retrievalMode"] =
      matches.length > 0
        ? matches[0].retrievalMode === "fts_keyword"
          ? "fts_keyword"
          : "product_fallback"
        : "generic_fallback";

    const steps =
      matches.length > 0
        ? matches.slice(0, 3).map((m, idx) => ({
            stepNumber: idx + 1,
            title: m.heading ?? m.documentTitle,
            instruction: m.content,
            expectedOutcome:
              "Confirm whether the unit operates normally after completing this guided step.",
            sourceDocumentId: m.documentId,
            sourceTitle: m.documentTitle,
            retrievalMode: m.retrievalMode,
          }))
        : [
            {
              stepNumber: 1,
              title: "Baseline Power & Connection Check",
              instruction:
                "Power cycle the unit, inspect connectors for debris or protective film, and verify with a known-good cable or power adapter.",
              expectedOutcome:
                "Verify whether connection stability or normal operation is restored.",
              sourceDocumentId: null,
              sourceTitle: "Standard Hardware Checklist",
              retrievalMode: "generic_fallback",
            },
          ];

    const output = troubleshootingEngineOutputSchema.parse({
      steps,
      groundedChunkIds: matches.map((m) => m.chunkId),
      primaryDocumentId: matches[0]?.documentId ?? null,
      primaryDocumentTitle: matches[0]?.documentTitle ?? null,
      retrievalMode,
      sourceMode: "deterministic",
    });

    await completeAISession({
      session,
      status: "completed",
      decisionSummary: `Produced ${steps.length} ${retrievalMode} troubleshooting step(s) for attempt ${params.attemptNumber}.`,
    });

    return { sessionId: session.sessionId, output };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      decisionSummary: "Troubleshooting retrieval failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}
