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
      })
    )
    .min(1)
    .max(3),
  groundedChunkIds: z.array(z.string()),
  primaryDocumentId: z.string().nullable(),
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

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "troubleshooting",
    provider: aiConfig.route.selectedProvider,
    modelId: aiConfig.route.selectedModelId,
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
        modes: matches.map((m) => m.retrievalMode),
      },
    });

    const steps =
      matches.length > 0
        ? matches.slice(0, 3).map((m, idx) => ({
            stepNumber: idx + 1,
            title: m.heading ?? m.documentTitle,
            instruction: m.content,
            expectedOutcome:
              "Confirm whether the unit operates normally after completing this guided step.",
          }))
        : [
            {
              stepNumber: 1,
              title: "Baseline Power & Cable Inspection",
              instruction:
                "Power cycle the hardware, inspect ports or contacts for debris, and test with the original certified cable.",
              expectedOutcome: "Verify connection stability and indicator LED response.",
            },
          ];

    const output: TroubleshootingEngineOutput = {
      steps,
      groundedChunkIds: matches.map((m) => m.chunkId),
      primaryDocumentId: matches[0]?.documentId ?? null,
      sourceMode: "deterministic",
    };

    await completeAISession({
      session,
      status: "completed",
      decisionSummary: `Produced ${steps.length} manual-grounded step(s) for attempt ${params.attemptNumber} (mode=${aiConfig.route.mode}).`,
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
