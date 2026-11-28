import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  executeAIInference,
  type AIModelOverrideEntry,
} from "@/ai/providers/execution";
import { resolveIsolatedE2EMockModels } from "@/lib/env/test-harness";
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
  retrieveKnowledgeWithMetadata,
  type KnowledgeRetrievalMatch,
} from "@/ai/retrieval/knowledge";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

const MAX_PROMPT_CHUNKS = 5;
const MAX_CHUNK_CHARS = 1200;
const MAX_TOTAL_CONTEXT_CHARS = 5500;
const MAX_PRIOR_ATTEMPTS_CHARS = 1500;

export const troubleshootingEngineOutputSchema = z.object({
  steps: z
    .array(
      z.object({
        stepNumber: z.number().int().min(1).max(3),
        title: z.string(),
        instruction: z.string(),
        expectedOutcome: z.string(),
        sourceDocumentId: z.string().nullable().optional(),
        sourceChunkId: z.string().nullable().optional(),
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
    "insufficient_knowledge",
    "generic_fallback",
  ]),
  sourceMode: z.enum(["deterministic", "ai_rag", "mock_test"]),
  insufficientKnowledge: z.boolean().default(false),
  manualAssistanceNote: z.string().nullable().optional(),
});

export type TroubleshootingEngineOutput = z.infer<
  typeof troubleshootingEngineOutputSchema
>;

const troubleshootingLLMOutputSchema = z
  .object({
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
          citedChunkId: z.string().nullable().optional(),
          citedTitle: z.string().nullable(),
        })
      )
      .min(0)
      .max(3),
  })
  .refine(
    (val) => val.insufficientKnowledge || val.steps.length >= 1,
    "At least 1 grounded step is required unless insufficientKnowledge=true."
  );

export interface PreviousTroubleshootingAttemptContext {
  attemptNumber: number;
  steps: Array<{ title: string; instruction: string }>;
  customerFeedback: string | null;
}

function buildBoundedChunksContext(matches: KnowledgeRetrievalMatch[]): {
  digest: string;
  includedMatches: KnowledgeRetrievalMatch[];
} {
  const includedMatches: KnowledgeRetrievalMatch[] = [];
  const blocks: string[] = [];
  let totalChars = 0;

  for (const m of matches.slice(0, MAX_PROMPT_CHUNKS)) {
    const clippedContent = m.content.slice(0, MAX_CHUNK_CHARS);
    const block = `[Source ${includedMatches.length + 1}] documentId=${m.documentId} | chunkId=${m.chunkId} | title="${m.documentTitle}" | heading="${m.heading ?? "General"}" | retrieval=${m.retrievalMode} | score=${m.rankScore}\n${clippedContent}`;
    if (totalChars + block.length > MAX_TOTAL_CONTEXT_CHARS && blocks.length > 0) {
      break;
    }
    blocks.push(block);
    includedMatches.push(m);
    totalChars += block.length + 7;
  }

  return {
    digest: blocks.join("\n\n---\n\n"),
    includedMatches,
  };
}

function isStepDuplicateOfPreviousAttempt(
  step: { title: string; instruction: string },
  previousAttempts?: PreviousTroubleshootingAttemptContext[]
): boolean {
  if (!previousAttempts || previousAttempts.length === 0) return false;
  const normTitle = step.title.trim().toLowerCase();
  const normInstr = step.instruction.trim().toLowerCase().slice(0, 120);

  for (const prev of previousAttempts) {
    for (const prevStep of prev.steps) {
      if (
        prevStep.title.trim().toLowerCase() === normTitle ||
        prevStep.instruction.trim().toLowerCase().slice(0, 120) === normInstr
      ) {
        return true;
      }
    }
  }
  return false;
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
    executionMode: "ai" | "mock_test" | "deterministic";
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
    requestedCapability: "structured_output",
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
    const retrieval = await retrieveKnowledgeWithMetadata({
      merchantId: params.merchantId,
      productId: params.productId,
      queryText: params.queryText,
      limit: 5,
      overrideEmbeddingModel: params.overrideEmbeddingModel,
    });
    const matches = retrieval.matches;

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
        sufficientKnowledge: retrieval.sufficientKnowledge,
        retrievalMode: retrieval.retrievalMode,
        sourceDocumentIds: retrieval.sourceDocumentIds,
        chunkIds: retrieval.chunkIds,
        titles: retrieval.titles,
        headings: retrieval.headings,
        excludedStaleCount: retrieval.excludedStaleCount,
      },
    });

    session.inputSummaryJson = {
      ...session.inputSummaryJson,
      retrievedReferences: matches.map((m) => ({
        documentId: m.documentId,
        chunkId: m.chunkId,
        title: m.documentTitle,
        heading: m.heading,
        retrievalMode: m.retrievalMode,
      })),
    };

    const topRetrievalMode: TroubleshootingEngineOutput["retrievalMode"] =
      retrieval.sufficientKnowledge && matches.length > 0
        ? matches[0].retrievalMode
        : "insufficient_knowledge";

    const fallbackReasons: string[] = [...retrieval.fallbackReasons];
    let executedMode: "ai" | "mock_test" | "deterministic" = "deterministic";
    let executedProvider = "deterministic";
    let executedModelId = "deterministic-v1";
    let tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null = null;
    let synthesizedSteps: TroubleshootingEngineOutput["steps"] | null = null;
    let insufficientKnowledge =
      !retrieval.sufficientKnowledge || matches.length === 0;
    let manualAssistanceNote: string | null = null;
    let structuredValidation: "passed" | "failed" | "skipped" = "skipped";

    const effectiveOverrides = params.overrideModels?.length
      ? params.overrideModels
      : (await resolveIsolatedE2EMockModels("structured_output")) ?? undefined;

    const canRunAI =
      retrieval.sufficientKnowledge &&
      matches.length > 0 &&
      (Boolean(effectiveOverrides?.length) ||
        aiConfig.route.mode === "provider_ready");

    if (canRunAI) {
      const priorAttemptDigestRaw =
        params.previousAttempts && params.previousAttempts.length > 0
          ? params.previousAttempts
              .map(
                (att) =>
                  `Attempt ${att.attemptNumber}: Tried [${att.steps
                    .map((s) => `${s.title} (${s.instruction.slice(0, 120)})`)
                    .join(" | ")}]. Customer feedback: ${att.customerFeedback ?? "(none)"}`
              )
              .join("\n")
          : "None (initial attempt).";
      const priorAttemptDigest = priorAttemptDigestRaw.slice(
        0,
        MAX_PRIOR_ATTEMPTS_CHARS
      );

      const { digest: chunksDigest, includedMatches } =
        buildBoundedChunksContext(matches);

      const prompt = [
        `Generate Attempt #${params.attemptNumber} (max 3 total attempts) guided troubleshooting steps.`,
        safeQueryContext,
        wrapUntrustedContext("previous_attempts", priorAttemptDigest),
        wrapUntrustedContext("retrieved_knowledge_chunks", chunksDigest),
        "",
        "Instructions:",
        "- Ground every step strictly in the retrieved knowledge chunks above.",
        "- Cite exact `citedDocumentId` and `citedChunkId` from the sources above for every step.",
        "- Do not repeat unsuccessful steps from `previous_attempts`.",
        "- If retrieved sources do not cover the reported symptom, set `insufficientKnowledge=true`, leave `steps` empty or minimal, and provide `manualAssistanceNote` instead of inventing undocumented steps.",
      ].join("\n");

      const aiRes = await executeAIInference({
        capability: "structured_output",
        system: systemPrompt,
        prompt,
        schema: troubleshootingLLMOutputSchema,
        maxSteps: 1,
        overrideModels: effectiveOverrides,
        verifyCatalog: params.verifyCatalog,
      });

      fallbackReasons.push(...aiRes.fallbackReasons);

      if (aiRes.ok && aiRes.output) {
        const validDocsById = new Map<string, KnowledgeRetrievalMatch>(
          includedMatches.map((m) => [m.documentId, m])
        );
        const validChunksById = new Map<string, KnowledgeRetrievalMatch>(
          includedMatches.map((m) => [m.chunkId, m])
        );

        if (aiRes.output.insufficientKnowledge) {
          structuredValidation = "passed";
          insufficientKnowledge = true;
          manualAssistanceNote =
            aiRes.output.manualAssistanceNote ??
            "Retrieved product manuals do not sufficiently cover this issue. Manual support review, exchanges, and refunds remain open.";
          executedMode = aiRes.executionMode;
          executedProvider = aiRes.executedProvider;
          executedModelId = aiRes.executedModelId;
          tokenUsage = aiRes.usage;
        } else {
          // Strict citation & non-repetition verification: NEVER silently assign hallucinated steps to unrelated docs
          let citationInvalidReason: string | null = null;
          const validatedSteps: TroubleshootingEngineOutput["steps"] = [];

          for (let idx = 0; idx < Math.min(3, aiRes.output.steps.length); idx++) {
            const s = aiRes.output.steps[idx];
            if (!s.citedDocumentId || !validDocsById.has(s.citedDocumentId)) {
              citationInvalidReason = `Rejected generated step "${s.title}": invented or missing citedDocumentId (${s.citedDocumentId ?? "null"}).`;
              break;
            }
            if (s.citedChunkId && !validChunksById.has(s.citedChunkId)) {
              citationInvalidReason = `Rejected generated step "${s.title}": invented citedChunkId (${s.citedChunkId}).`;
              break;
            }

            const matchedChunk = s.citedChunkId
              ? validChunksById.get(s.citedChunkId)!
              : validDocsById.get(s.citedDocumentId)!;

            if (matchedChunk.documentId !== s.citedDocumentId) {
              citationInvalidReason = `Rejected generated step "${s.title}": citedChunkId does not belong to citedDocumentId.`;
              break;
            }

            if (isStepDuplicateOfPreviousAttempt(s, params.previousAttempts)) {
              continue;
            }

            validatedSteps.push({
              stepNumber: validatedSteps.length + 1,
              title: s.title,
              instruction: s.instruction,
              expectedOutcome: s.expectedOutcome,
              sourceDocumentId: matchedChunk.documentId,
              sourceChunkId: matchedChunk.chunkId,
              sourceTitle: matchedChunk.documentTitle,
              retrievalMode: matchedChunk.retrievalMode ?? topRetrievalMode,
            });
          }

          if (citationInvalidReason) {
            structuredValidation = "failed";
            fallbackReasons.push(citationInvalidReason);
          } else if (validatedSteps.length === 0) {
            structuredValidation = "failed";
            fallbackReasons.push(
              "All generated steps repeated prior failed attempts; falling back to next unseen manual guidance or escalation."
            );
          } else {
            structuredValidation = "passed";
            synthesizedSteps = validatedSteps;
            insufficientKnowledge = false;
            manualAssistanceNote = aiRes.output.manualAssistanceNote ?? null;
            executedMode = aiRes.executionMode;
            executedProvider = aiRes.executedProvider;
            executedModelId = aiRes.executedModelId;
            tokenUsage = aiRes.usage;
          }
        }
      } else {
        structuredValidation = "failed";
      }
    } else if (!retrieval.sufficientKnowledge || matches.length === 0) {
      insufficientKnowledge = true;
      manualAssistanceNote =
        "Our troubleshooting knowledge index does not contain verified documentation covering this exact symptom. Manual support review, compatible exchanges, and legitimate refunds remain immediately available.";
    } else {
      fallbackReasons.push(aiConfig.route.reason);
    }

    if (!synthesizedSteps) {
      synthesizedSteps = buildDeterministicFallbackSteps({
        matches: insufficientKnowledge ? [] : matches,
        previousAttempts: params.previousAttempts,
        topRetrievalMode: insufficientKnowledge
          ? "insufficient_knowledge"
          : topRetrievalMode,
      });
    }

    if (insufficientKnowledge && !manualAssistanceNote) {
      manualAssistanceNote =
        "Retrieved documentation does not sufficiently cover this issue; manual support review, compatible exchanges, and policy-eligible refunds remain immediately available.";
    }

    const sourceMode: TroubleshootingEngineOutput["sourceMode"] =
      executedMode === "ai"
        ? "ai_rag"
        : executedMode === "mock_test"
          ? "mock_test"
          : "deterministic";

    const output = troubleshootingEngineOutputSchema.parse({
      steps: synthesizedSteps,
      groundedChunkIds: matches.map((m) => m.chunkId),
      primaryDocumentId: insufficientKnowledge
        ? null
        : (matches[0]?.documentId ?? null),
      primaryDocumentTitle: insufficientKnowledge
        ? null
        : (matches[0]?.documentTitle ?? null),
      retrievalMode: insufficientKnowledge ? "insufficient_knowledge" : topRetrievalMode,
      sourceMode,
      insufficientKnowledge,
      manualAssistanceNote,
    });

    session.inputSummaryJson = {
      ...session.inputSummaryJson,
      structuredValidation,
    };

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
          ? `RAG AI (${executedProvider}/${executedModelId}) synthesized ${output.steps.length} ${output.retrievalMode} step(s) for attempt ${params.attemptNumber}.`
          : executedMode === "mock_test"
            ? `Mock Test RAG (${executedProvider}/${executedModelId}) generated ${output.steps.length} ${output.retrievalMode} step(s) for attempt ${params.attemptNumber}.`
            : `Deterministic ${output.retrievalMode} returned ${output.steps.length} step(s) for attempt ${params.attemptNumber}.`,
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
    const cleanErr = sanitizeExternalErrorMessage(err, "Troubleshooting engine failed.");
    await completeAISession({
      session,
      status: "failed",
      executionMode: "deterministic",
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      decisionSummary: "Troubleshooting engine failed.",
      errorMessage: cleanErr,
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
        title: "Manual Support, Exchange, or Refund Handoff",
        instruction:
          "Verified product manuals in our knowledge base did not match this specific symptom. Skip straight to compatible replacement options or submit an eligible refund/manual review request below.",
        expectedOutcome:
          "Proceed directly with merchant assistance, compatible exchange, or policy refund.",
        sourceDocumentId: null,
        sourceChunkId: null,
        sourceTitle: "Standard Support Handoff",
        retrievalMode: "insufficient_knowledge",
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
    sourceChunkId: m.chunkId,
    sourceTitle: m.documentTitle,
    retrievalMode: m.retrievalMode ?? params.topRetrievalMode,
  }));
}
