import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  executeAIInference,
  type AIModelOverrideEntry,
} from "@/ai/providers/execution";
import {
  buildTroubleshootingSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";
import type { EmbeddingOverrideModel } from "@/ai/retrieval/embeddings";
import {
  retrieveKnowledgeForTroubleshooting,
  type KnowledgeRetrievalMatch,
} from "@/ai/retrieval/knowledge";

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
  retrievalMode: z.enum([
    "hybrid_rrf",
    "hybrid_pgvector",
    "fts_keyword",
    "product_fallback",
    "generic_fallback",
  ]),
  sourceMode: z.enum(["deterministic", "ai_rag"]),
  insufficientKnowledge: z.boolean().default(false),
  manualAssistanceNote: z.string().nullable().optional(),
});

export type TroubleshootingEngineOutput = z.infer<
  typeof troubleshootingEngineOutputSchema
>;

const troubleshootingLLMOutputSchema = z.object({
  insufficientKnowledge: z.boolean(),
  manualAssistanceNote: z.string().nullable(),
  steps: z
    .array(
      z.object({
        stepNumber: z.number().int().min(1).max(3),
        title: z.string().min(3).max(120),
        instruction: z.string().min(10).max(800),
        expectedOutcome: z.string().min(5).max(400),
        citedDocumentId: z.string().nullable(),
        citedTitle: z.string().nullable(),
      })
    )
    .min(1)
    .max(3),
});

export interface PreviousTroubleshootingAttemptContext {
  attemptNumber: number;
  steps: Array<{ title: string; instruction: string }>;
  customerFeedback: string | null;
}

export async function runTroubleshootingEngine(params: {
  merchantId: string;
  returnRequestId: string;
  productId: string | null;
  queryText: string;
  attemptNumber: number;
  previousAttempts?: PreviousTroubleshootingAttemptContext[];
  overrideModels?: AIModelOverrideEntry[];
  overrideEmbeddingModel?: EmbeddingOverrideModel;
  verifyCatalog?: boolean;
}): Promise<{
  sessionId: string;
  output: TroubleshootingEngineOutput;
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
  const aiConfig = resolveAICapability("structured_output");
  const systemPrompt = buildTroubleshootingSystemPrompt();
  const safeQueryContext = wrapUntrustedContext("customer_symptom", params.queryText);

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "troubleshooting",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason:
      aiConfig.route.mode === "deterministic_fallback"
        ? aiConfig.route.reason
        : "Pending RAG retrieval and LLM synthesis.",
    inputSummaryJson: {
      productId: params.productId,
      attemptNumber: params.attemptNumber,
      previousAttemptCount: params.previousAttempts?.length ?? 0,
      promptBytes: systemPrompt.length + safeQueryContext.length,
    },
  });

  const t0 = Date.now();
  try {
    const matches = await retrieveKnowledgeForTroubleshooting({
      merchantId: params.merchantId,
      productId: params.productId,
      queryText: params.queryText,
      limit: 5,
      overrideEmbeddingModel: params.overrideEmbeddingModel,
    });

    await recordAIToolEvent({
      session,
      toolName: "retrieveKnowledge",
      status: "succeeded",
      durationMs: Date.now() - t0,
      inputJson: {
        productId: params.productId,
        queryText: params.queryText.slice(0, 240),
        attemptNumber: params.attemptNumber,
      },
      outputSummaryJson: {
        matchCount: matches.length,
        documentTitles: [...new Set(matches.map((m) => m.documentTitle))],
        documentIds: [...new Set(matches.map((m) => m.documentId))],
        modes: [...new Set(matches.map((m) => m.retrievalMode))],
      },
    });

    const topRetrievalMode: TroubleshootingEngineOutput["retrievalMode"] =
      matches.length > 0 ? matches[0].retrievalMode : "generic_fallback";

    const fallbackReasons: string[] = [];
    let executedMode: "ai" | "deterministic" = "deterministic";
    let executedProvider = "deterministic";
    let executedModelId = "deterministic-v1";
    let tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null = null;
    let synthesizedSteps: TroubleshootingEngineOutput["steps"] | null = null;
    let insufficientKnowledge = matches.length === 0;
    let manualAssistanceNote: string | null = null;

    const canRunAI =
      matches.length > 0 &&
      (Boolean(params.overrideModels?.length) ||
        aiConfig.route.mode === "provider_ready");

    if (canRunAI) {
      const priorAttemptDigest =
        params.previousAttempts && params.previousAttempts.length > 0
          ? params.previousAttempts
              .map(
                (att) =>
                  `Attempt ${att.attemptNumber}: Tried [${att.steps
                    .map((s) => s.title)
                    .join(" | ")}]. Customer feedback: ${att.customerFeedback ?? "(none)"}`
              )
              .join("\n")
          : "None (initial attempt).";

      const chunksDigest = matches
        .map(
          (m, idx) =>
            `[Source ${idx + 1}] documentId=${m.documentId} | title="${m.documentTitle}" | heading="${m.heading ?? "General"}" | retrieval=${m.retrievalMode} | score=${m.rankScore}\n${m.content}`
        )
        .join("\n\n---\n\n");

      const prompt = [
        `Generate Attempt #${params.attemptNumber} (max 3 total attempts) guided troubleshooting steps.`,
        safeQueryContext,
        wrapUntrustedContext("previous_attempts", priorAttemptDigest),
        wrapUntrustedContext("retrieved_knowledge_chunks", chunksDigest),
        "",
        "Instructions:",
        "- Ground every step strictly in the retrieved knowledge chunks above.",
        "- Do not repeat exact steps that already failed unless asking for a different diagnostic check.",
        "- Return between 1 and 3 clear actionable steps tailored to the reported symptom and feedback.",
        "- Cite the exact `documentId` and `title` from the retrieved sources above for each step.",
        "- If retrieved sources do not cover the reported symptom, set `insufficientKnowledge=true` and provide a safe manual-assistance guidance note instead of guessing undocumented steps.",
      ].join("\n");

      const aiRes = await executeAIInference({
        capability: "structured_output",
        system: systemPrompt,
        prompt,
        schema: troubleshootingLLMOutputSchema,
        maxSteps: 1,
        overrideModels: params.overrideModels,
        verifyCatalog: params.verifyCatalog,
      });

      fallbackReasons.push(...aiRes.fallbackReasons);

      if (aiRes.ok && aiRes.output) {
        const validDocs = new Map<string, KnowledgeRetrievalMatch>(
          matches.map((m) => [m.documentId, m])
        );

        insufficientKnowledge = aiRes.output.insufficientKnowledge;
        manualAssistanceNote = aiRes.output.manualAssistanceNote ?? null;

        synthesizedSteps = aiRes.output.steps.slice(0, 3).map((s, idx) => {
          const verifiedDoc = s.citedDocumentId
            ? validDocs.get(s.citedDocumentId) ?? matches[0]
            : matches[0];
          return {
            stepNumber: idx + 1,
            title: s.title,
            instruction: s.instruction,
            expectedOutcome: s.expectedOutcome,
            sourceDocumentId: verifiedDoc?.documentId ?? null,
            sourceTitle: verifiedDoc?.documentTitle ?? s.citedTitle ?? null,
            retrievalMode: verifiedDoc?.retrievalMode ?? topRetrievalMode,
          };
        });

        executedMode = "ai";
        executedProvider = aiRes.executedProvider;
        executedModelId = aiRes.executedModelId;
        tokenUsage = aiRes.usage;
      }
    } else if (matches.length === 0) {
      fallbackReasons.push(
        "No matching product or shared troubleshooting documentation found for this symptom."
      );
      insufficientKnowledge = true;
      manualAssistanceNote =
        "Our automated troubleshooting index does not have product-specific instructions matching this issue. Request manual support review, browse compatible exchanges, or submit a refund anytime.";
    } else {
      fallbackReasons.push(aiConfig.route.reason);
    }

    if (!synthesizedSteps) {
      synthesizedSteps = buildDeterministicFallbackSteps({
        matches,
        previousAttempts: params.previousAttempts,
        topRetrievalMode,
      });
    }

    if (insufficientKnowledge && !manualAssistanceNote) {
      manualAssistanceNote =
        "Retrieved documentation has limited coverage for this exact symptom; manual support review, compatible exchanges, and policy-eligible refunds remain immediately available.";
    }

    const output = troubleshootingEngineOutputSchema.parse({
      steps: synthesizedSteps,
      groundedChunkIds: matches.map((m) => m.chunkId),
      primaryDocumentId: matches[0]?.documentId ?? null,
      primaryDocumentTitle: matches[0]?.documentTitle ?? null,
      retrievalMode: topRetrievalMode,
      sourceMode: executedMode === "ai" ? "ai_rag" : "deterministic",
      insufficientKnowledge,
      manualAssistanceNote,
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
          ? `RAG AI (${executedProvider}/${executedModelId}) synthesized ${output.steps.length} ${topRetrievalMode} step(s) for attempt ${params.attemptNumber}.`
          : `Deterministic ${topRetrievalMode} retrieved ${output.steps.length} step(s) for attempt ${params.attemptNumber}.`,
    });

    return {
      sessionId: session.sessionId,
      output,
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
      decisionSummary: "Troubleshooting engine failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    }).catch(() => {});
    throw err;
  }
}

function buildDeterministicFallbackSteps(params: {
  matches: KnowledgeRetrievalMatch[];
  previousAttempts?: PreviousTroubleshootingAttemptContext[];
  topRetrievalMode: TroubleshootingEngineOutput["retrievalMode"];
}): TroubleshootingEngineOutput["steps"] {
  if (params.matches.length === 0) {
    return [
      {
        stepNumber: 1,
        title: "Baseline Inspection & Manual Assistance",
        instruction:
          "Verified product-specific troubleshooting documentation did not cover this symptom. Perform a basic power and cable check, or skip straight to compatible exchanges or policy-eligible refund/manual support.",
        expectedOutcome:
          "Confirm whether a basic reset resolves the symptom or proceed immediately with exchange/refund.",
        sourceDocumentId: null,
        sourceTitle: "Standard Support Handoff",
        retrievalMode: "generic_fallback",
      },
    ];
  }

  const seenTitles = new Set(
    (params.previousAttempts ?? []).flatMap((a) =>
      a.steps.map((s) => s.title.toLowerCase())
    )
  );

  const unseenFirst = [
    ...params.matches.filter(
      (m) => !seenTitles.has((m.heading ?? m.documentTitle).toLowerCase())
    ),
    ...params.matches.filter((m) =>
      seenTitles.has((m.heading ?? m.documentTitle).toLowerCase())
    ),
  ];

  return unseenFirst.slice(0, 3).map((m, idx) => ({
    stepNumber: idx + 1,
    title: m.heading ?? m.documentTitle,
    instruction: m.content,
    expectedOutcome:
      "Confirm whether the unit operates normally after completing this guided step.",
    sourceDocumentId: m.documentId,
    sourceTitle: m.documentTitle,
    retrievalMode: m.retrievalMode ?? params.topRetrievalMode,
  }));
}
