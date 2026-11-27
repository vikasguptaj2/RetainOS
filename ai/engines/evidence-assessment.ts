import "server-only";
import { z } from "zod";
import { resolveAICapability } from "@/ai/providers/registry";
import {
  buildEvidenceAssessmentSystemPrompt,
  wrapUntrustedContext,
} from "@/ai/prompts/system";
import {
  completeAISession,
  recordAIToolEvent,
  startAISession,
} from "@/ai/orchestration/telemetry";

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
  sourceMode: z.enum(["deterministic", "ai_vision"]),
});

export type EvidenceAssessmentOutput = z.infer<
  typeof evidenceAssessmentOutputSchema
>;

export async function runEvidenceAssessmentEngine(params: {
  merchantId: string;
  returnRequestId: string;
  productLabel: string;
  skuList: string[];
  reportedReason: string;
  customerNote: string;
  returnValueCents: number;
  highValueEscalationThresholdCents: number;
  evidenceFiles: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
    sha256Prefix?: string;
    caption: string | null;
  }>;
}): Promise<{
  sessionId: string;
  result: EvidenceAssessmentOutput;
}> {
  const aiConfig = resolveAICapability("vision");
  const systemPrompt = buildEvidenceAssessmentSystemPrompt();
  const promptContext = wrapUntrustedContext(
    "customer_statement",
    params.customerNote
  );

  // Stabilization phase executes deterministically until live AI SDK provider invocation is enabled
  const fallbackReason =
    aiConfig.route.mode === "deterministic_fallback"
      ? aiConfig.route.reason
      : "Live AI vision SDK invocation disabled in deterministic stabilization mode.";

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "evidence_assessment",
    executionMode: "deterministic",
    executedProvider: "deterministic",
    executedModelId: "deterministic-v1",
    configuredRoute: aiConfig.route,
    fallbackReason,
    inputSummaryJson: {
      productLabel: params.productLabel,
      skuList: params.skuList,
      evidenceCount: params.evidenceFiles.length,
      reportedReason: params.reportedReason,
      promptLength: systemPrompt.length + promptContext.length,
    },
  });

  const startedAt = Date.now();
  try {
    const hasFiles = params.evidenceFiles.length > 0;
    const highValueClaim =
      params.returnValueCents >= params.highValueEscalationThresholdCents;
    const highRiskClaim =
      ["damaged", "defective", "wrong_item"].includes(params.reportedReason) ||
      highValueClaim;

    let rawResult: EvidenceAssessmentOutput;

    if (!hasFiles) {
      rawResult = {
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
    } else {
      const fileSummaries = params.evidenceFiles
        .map((f) => {
          const kb = Math.max(1, Math.round(f.fileSizeBytes / 1024));
          const hashNote = f.sha256Prefix ? `, SHA-256 ${f.sha256Prefix}...` : "";
          const capNote = f.caption ? `, caption: "${f.caption}"` : "";
          return `${f.fileName} (${f.mimeType}, ${kb} KB${hashNote}${capNote})`;
        })
        .join("; ");

      // Never infer visual clarity or defect verification from file byte size alone
      rawResult = {
        reportedIssue: params.customerNote || params.reportedReason,
        observableEvidence: `Verified file signature upload(s) for ${params.productLabel} (${params.skuList.join(", ") || "SKU"}): ${fileSummaries}.`,
        evidenceQuality: "unverified_pending_inspection",
        productConsistency: "unverified",
        uncertaintyNotes:
          "Deterministic magic-byte and metadata check succeeded, but visual image inspection has not run. Human merchant review or vision AI is required to confirm physical condition.",
        recommendedNextAction: highRiskClaim
          ? "Merchant visual inspection of uploaded photo; refund and compatible exchange rights remain active."
          : "Evidence archived; eligible to proceed with troubleshooting or exchange offers.",
        requiresManualReview: highRiskClaim,
        sourceMode: "deterministic",
      };
    }

    const result = evidenceAssessmentOutputSchema.parse(rawResult);

    await recordAIToolEvent({
      session,
      toolName: "assessEvidence",
      status: "succeeded",
      durationMs: Date.now() - startedAt,
      inputJson: {
        returnRequestId: params.returnRequestId,
        productLabel: params.productLabel,
        fileCount: params.evidenceFiles.length,
      },
      outputSummaryJson: result,
    });

    await completeAISession({
      session,
      status: result.requiresManualReview ? "escalated" : "completed",
      decisionSummary: `Deterministic intake (${result.evidenceQuality}); manualReview=${String(result.requiresManualReview)}.`,
    });

    return { sessionId: session.sessionId, result };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      decisionSummary: "Evidence assessment engine failed.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}
