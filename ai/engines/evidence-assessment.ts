import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  executeAIInference,
  type AIModelOverrideEntry,
} from "@/ai/providers/execution";
import { resolveIsolatedE2EMockModels } from "@/lib/env/test-harness";
import {
  buildEvidenceAssessmentSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
  type AIExecutionMode,
} from "@/ai/orchestration/telemetry";
import { getAuthorizedEvidenceBytes } from "@/features/evidence/service";
import { detectImageMimeFromBytes } from "@/lib/security/upload-validation";

export const evidenceAssessmentOutputSchema = z.object({
  reportedIssue: z.string(),
  observableEvidence: z.string(),
  evidenceQuality: z.enum([
    "unverified_pending_inspection",
    "missing",
    "ai_clear",
    "ai_partial",
    "ai_blurry",
  ]),
  productConsistency: z.enum([
    "unverified",
    "consistent",
    "uncertain",
    "inconsistent",
  ]),
  uncertaintyNotes: z.string(),
  recommendedNextAction: z.string(),
  requiresManualReview: z.boolean(),
  sourceMode: z.enum(["deterministic", "ai_vision", "mock_test"]),
});

export type EvidenceAssessmentOutput = z.infer<
  typeof evidenceAssessmentOutputSchema
>;

const visionModelSchema = z.object({
  reportedIssue: z.string().min(3).max(400),
  observableEvidence: z.string().min(5).max(800),
  evidenceQuality: z.enum(["ai_clear", "ai_partial", "ai_blurry"]),
  productConsistency: z.enum(["consistent", "uncertain", "inconsistent"]),
  uncertaintyNotes: z.string().min(3).max(500),
  recommendedNextAction: z.string().min(5).max(500),
  requiresManualReview: z.boolean(),
});

export interface EvidenceAssessmentFileInput {
  id: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Prefix?: string;
  caption: string | null;
  bytes?: Uint8Array;
}

export async function runEvidenceAssessmentEngine(params: {
  merchantId: string;
  returnRequestId: string;
  productLabel: string;
  skuList: string[];
  reportedReason: string;
  customerNote: string;
  returnValueCents: number;
  highValueEscalationThresholdCents: number;
  evidenceFiles: EvidenceAssessmentFileInput[];
  overrideModels?: AIModelOverrideEntry[];
  verifyCatalog?: boolean;
  skipStorageFetch?: boolean;
}): Promise<{
  sessionId: string;
  result: EvidenceAssessmentOutput;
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
  const aiConfig = resolveAICapability("vision");
  const systemPrompt = buildEvidenceAssessmentSystemPrompt();
  const promptContext = wrapUntrustedContext(
    "customer_statement",
    params.customerNote || params.reportedReason
  );

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "evidence_assessment",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason:
      aiConfig.route.mode === "deterministic_fallback"
        ? aiConfig.route.reason
        : "Vision assessment pending provider execution.",
    inputSummaryJson: {
      productLabel: params.productLabel,
      skuList: params.skuList,
      evidenceCount: params.evidenceFiles.length,
      reportedReason: params.reportedReason,
      promptLength: systemPrompt.length + promptContext.length,
    },
  });

  const startedAt = Date.now();
  const hasFiles = params.evidenceFiles.length > 0;
  const highValueClaim =
    params.returnValueCents >= params.highValueEscalationThresholdCents;
  const highRiskClaim =
    ["damaged", "defective", "wrong_item"].includes(params.reportedReason) ||
    highValueClaim;

  try {
    const effectiveOverrides = params.overrideModels?.length
      ? params.overrideModels
      : (await resolveIsolatedE2EMockModels("vision")) ?? undefined;

    let resolvedFiles: EvidenceAssessmentFileInput[] = params.evidenceFiles;
    const canTryVision =
      hasFiles &&
      (Boolean(effectiveOverrides?.length) ||
        aiConfig.route.mode === "provider_ready");

    if (canTryVision && !params.skipStorageFetch) {
      resolvedFiles = await Promise.all(
        params.evidenceFiles.map(async (file) => {
          if (file.bytes && file.bytes.byteLength > 0) return file;
          try {
            const loaded = await getAuthorizedEvidenceBytes({
              merchantId: params.merchantId,
              returnRequestId: params.returnRequestId,
              evidenceId: file.id,
            });
            return {
              ...file,
              bytes: loaded.bytes,
              mimeType: loaded.mimeType || file.mimeType,
            };
          } catch {
            return file;
          }
        })
      );
    }

    const visionReadyImages = resolvedFiles
      .slice(0, 4)
      .filter((f): f is EvidenceAssessmentFileInput & { bytes: Uint8Array } => {
        if (!f.bytes || f.bytes.byteLength === 0) return false;
        const verifiedMime = detectImageMimeFromBytes(f.bytes);
        return Boolean(verifiedMime);
      });

    const fallbackReasons: string[] = [];
    let rawResult: EvidenceAssessmentOutput | null = null;
    let executedMode: AIExecutionMode = "deterministic";
    let executedProvider = "deterministic";
    let executedModelId = "deterministic-v1";
    let tokenUsage: {
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } | null = null;

    if (canTryVision && visionReadyImages.length > 0) {
      const captionsText = visionReadyImages
        .map(
          (f, idx) =>
            `Image #${idx + 1}: filename=${f.fileName}, mime=${f.mimeType}, size=${Math.max(1, Math.round(f.fileSizeBytes / 1024))}KB, caption=${f.caption ?? "(none)"}`
        )
        .join("\n");

      const inspectionPrompt = [
        `Inspect the ${visionReadyImages.length} attached evidence image(s) for return request ${params.returnRequestId}.`,
        `Expected Product: ${params.productLabel}`,
        `Expected SKU(s): ${params.skuList.join(", ") || "N/A"}`,
        `Reported Reason: ${params.reportedReason}`,
        `Order Line Value Cents: ${params.returnValueCents} (High-value threshold: ${params.highValueEscalationThresholdCents})`,
        "",
        promptContext,
        wrapUntrustedContext("evidence_file_captions", captionsText),
        "",
        "Assess only what is visibly observable across the attached image(s):",
        "- Describe concrete physical observations without inventing serial numbers or damage you cannot see.",
        "- If blurry, poorly lit, obstructed, contradictory across images, or product identity is uncertain, mark requiresManualReview=true.",
        "- Never state or imply an automatic return rejection.",
      ].join("\n");

      const aiResponse = await executeAIInference({
        capability: "vision",
        system: systemPrompt,
        schema: visionModelSchema,
        maxSteps: 1,
        overrideModels: effectiveOverrides,
        verifyCatalog: params.verifyCatalog,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: inspectionPrompt },
              ...visionReadyImages.map((img) => ({
                type: "file" as const,
                data: img.bytes,
                mediaType:
                  detectImageMimeFromBytes(img.bytes) ?? img.mimeType,
              })),
            ],
          },
        ],
      });

      fallbackReasons.push(...aiResponse.fallbackReasons);

      if (aiResponse.ok && aiResponse.output) {
        const modelOut = aiResponse.output;
        // Deterministic safety floor: never waive manual review on uncertain, non-clear, or high-value returns
        const enforcesManualReview =
          modelOut.requiresManualReview ||
          modelOut.evidenceQuality !== "ai_clear" ||
          modelOut.productConsistency !== "consistent" ||
          highValueClaim;

        const uncertaintyAddition =
          highValueClaim && !modelOut.requiresManualReview
            ? " High-value return threshold requires merchant manual sign-off alongside Vision findings."
            : "";

        const isMockTest = aiResponse.executionMode === "mock_test";
        rawResult = evidenceAssessmentOutputSchema.parse({
          reportedIssue: modelOut.reportedIssue,
          observableEvidence: modelOut.observableEvidence,
          evidenceQuality: modelOut.evidenceQuality,
          productConsistency: modelOut.productConsistency,
          uncertaintyNotes: `${modelOut.uncertaintyNotes}${uncertaintyAddition}`.trim(),
          recommendedNextAction: enforcesManualReview
            ? `${modelOut.recommendedNextAction} (Manual merchant confirmation required; eligible exchange and refund paths remain open.)`
            : modelOut.recommendedNextAction,
          requiresManualReview: enforcesManualReview,
          sourceMode: isMockTest ? "mock_test" : "ai_vision",
        });

        executedMode = aiResponse.executionMode;
        executedProvider = aiResponse.executedProvider;
        executedModelId = aiResponse.executedModelId;
        tokenUsage = aiResponse.usage;
      }
    } else if (!hasFiles) {
      fallbackReasons.push("No visual evidence files uploaded.");
    } else if (!canTryVision) {
      fallbackReasons.push(aiConfig.route.reason);
    } else {
      fallbackReasons.push(
        "Unable to load private evidence bytes for multimodal Vision inspection; recorded metadata intake instead."
      );
    }

    if (!rawResult) {
      rawResult = buildDeterministicEvidenceFallback({
        productLabel: params.productLabel,
        skuList: params.skuList,
        reportedReason: params.reportedReason,
        customerNote: params.customerNote,
        highRiskClaim,
        evidenceFiles: resolvedFiles,
      });
    }

    const result = evidenceAssessmentOutputSchema.parse(rawResult);
    const totalDuration = Date.now() - startedAt;

    await recordAIToolEvent({
      session,
      toolName: "assessEvidence",
      status: "succeeded",
      durationMs: totalDuration,
      inputJson: {
        returnRequestId: params.returnRequestId,
        productLabel: params.productLabel,
        fileCount: resolvedFiles.length,
        visionImageCount: visionReadyImages.length,
      },
      outputSummaryJson: {
        ...result,
        executedProvider,
        executedModelId,
        fallbackReasons,
      },
    });

    await completeAISession({
      session,
      status: result.requiresManualReview ? "escalated" : "completed",
      executionMode: executedMode,
      executedProvider,
      executedModelId,
      fallbackReasons,
      tokenUsageJson: tokenUsage,
      decisionSummary:
        executedMode === "ai"
          ? `Vision AI (${executedProvider}/${executedModelId}) assessed quality=${result.evidenceQuality}, consistency=${result.productConsistency}, manualReview=${String(result.requiresManualReview)}.`
          : executedMode === "mock_test"
            ? `Mock Test Vision (${executedProvider}/${executedModelId}) assessed quality=${result.evidenceQuality}, consistency=${result.productConsistency}, manualReview=${String(result.requiresManualReview)}.`
            : `Deterministic intake (${result.evidenceQuality}); manualReview=${String(result.requiresManualReview)}.`,
    });

    return {
      sessionId: session.sessionId,
      result,
      executionMeta: {
        executionMode: executedMode,
        executedProvider,
        executedModelId,
        fallbackReasons,
        tokenUsage,
        latencyMs: totalDuration,
      },
    };
  } catch (err) {
    // Graceful degradation guarantee: never crash upload flow on unexpected inference/storage edge errors
    const fallbackResult = buildDeterministicEvidenceFallback({
      productLabel: params.productLabel,
      skuList: params.skuList,
      reportedReason: params.reportedReason,
      customerNote: params.customerNote,
      highRiskClaim,
      evidenceFiles: params.evidenceFiles,
    });

    const errMsg = err instanceof Error ? err.message : "Unknown error";
    await completeAISession({
      session,
      status: "failed",
      executionMode: "deterministic",
      executedProvider: "deterministic",
      executedModelId: "deterministic-v1",
      fallbackReasons: [`Evidence engine recovered from error: ${errMsg}`],
      decisionSummary:
        "Vision assessment encountered an error; preserved upload with deterministic fallback.",
      errorMessage: errMsg,
    }).catch(() => {});

    return {
      sessionId: session.sessionId,
      result: fallbackResult,
      executionMeta: {
        executionMode: "deterministic",
        executedProvider: "deterministic",
        executedModelId: "deterministic-v1",
        fallbackReasons: [`Recovered with deterministic intake: ${errMsg}`],
        tokenUsage: null,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

function buildDeterministicEvidenceFallback(params: {
  productLabel: string;
  skuList: string[];
  reportedReason: string;
  customerNote: string;
  highRiskClaim: boolean;
  evidenceFiles: EvidenceAssessmentFileInput[];
}): EvidenceAssessmentOutput {
  if (params.evidenceFiles.length === 0) {
    return {
      reportedIssue: params.customerNote || params.reportedReason,
      observableEvidence: `No evidence file attached for ${params.productLabel} (${params.skuList.join(", ") || "SKU"}).`,
      evidenceQuality: "missing",
      productConsistency: "unverified",
      uncertaintyNotes:
        "No visual evidence uploaded; physical condition cannot be inspected.",
      recommendedNextAction:
        "Request photographic evidence or route to manual merchant review.",
      requiresManualReview: true,
      sourceMode: "deterministic",
    };
  }

  const fileSummaries = params.evidenceFiles
    .map((f) => {
      const kb = Math.max(1, Math.round(f.fileSizeBytes / 1024));
      const hashNote = f.sha256Prefix ? `, SHA-256 ${f.sha256Prefix}...` : "";
      const capNote = f.caption ? `, caption: "${f.caption}"` : "";
      return `${f.fileName} (${f.mimeType}, ${kb} KB${hashNote}${capNote})`;
    })
    .join("; ");

  return {
    reportedIssue: params.customerNote || params.reportedReason,
    observableEvidence: `Verified file signature upload(s) for ${params.productLabel} (${params.skuList.join(", ") || "SKU"}): ${fileSummaries}.`,
    evidenceQuality: "unverified_pending_inspection",
    productConsistency: "unverified",
    uncertaintyNotes:
      "Deterministic magic-byte and metadata check succeeded, but live Vision AI did not complete or is unconfigured. Human merchant review is required to confirm physical condition.",
    recommendedNextAction: params.highRiskClaim
      ? "Merchant visual inspection of uploaded photo; refund and compatible exchange rights remain active."
      : "Evidence archived; eligible to proceed with troubleshooting or exchange offers.",
    requiresManualReview: params.highRiskClaim,
    sourceMode: "deterministic",
  };
}
