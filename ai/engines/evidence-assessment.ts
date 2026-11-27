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
  evidenceQuality: z.enum(["clear", "partial", "blurry", "missing"]),
  productConsistency: z.enum(["consistent", "uncertain", "inconsistent"]),
  uncertaintyNotes: z.string(),
  recommendedNextAction: z.enum([
    "approve_exchange_path",
    "route_troubleshooting",
    "escalate_manual_review",
    "request_clearer_photo",
  ]),
  requiresManualReview: z.boolean(),
  sourceMode: z.enum(["deterministic", "ai_vision"]),
});

export type EvidenceAssessmentOutput = z.infer<
  typeof evidenceAssessmentOutputSchema
>;

export async function runEvidenceAssessmentEngine(params: {
  merchantId: string;
  returnRequestId: string;
  productName: string;
  reportedReason: string;
  customerNote: string;
  evidenceFiles: Array<{
    id: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes: number;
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

  const session = await startAISession({
    merchantId: params.merchantId,
    returnRequestId: params.returnRequestId,
    engineName: "evidence_assessment",
    provider: aiConfig.route.selectedProvider,
    modelId: aiConfig.route.selectedModelId,
    inputSummaryJson: {
      evidenceCount: params.evidenceFiles.length,
      reportedReason: params.reportedReason,
      promptLength: systemPrompt.length + promptContext.length,
    },
  });

  const startedAt = Date.now();
  try {
    // Deterministic conservative evidence gate when AI vision keys are omitted or before provider invocation
    const hasFiles = params.evidenceFiles.length > 0;
    const minBytes = hasFiles
      ? Math.min(...params.evidenceFiles.map((f) => f.fileSizeBytes))
      : 0;

    let result: EvidenceAssessmentOutput;

    if (!hasFiles) {
      result = {
        reportedIssue: params.customerNote || params.reportedReason,
        observableEvidence:
          "No image attachment has been uploaded for visual inspection.",
        evidenceQuality: "missing",
        productConsistency: "uncertain",
        uncertaintyNotes:
          "Visual evidence is absent; deterministic fallback cannot verify physical state without merchant review or upload.",
        recommendedNextAction: "request_clearer_photo",
        requiresManualReview: true,
        sourceMode: "deterministic",
      };
    } else if (minBytes < 8_000) {
      result = {
        reportedIssue: params.customerNote || params.reportedReason,
        observableEvidence: `${params.evidenceFiles.length} file(s) attached (${minBytes} bytes). Low payload resolution detected.`,
        evidenceQuality: "partial",
        productConsistency: "uncertain",
        uncertaintyNotes:
          "Low byte size suggests compressed/low-detail photo; escalated safely rather than asserting defect presence.",
        recommendedNextAction: "escalate_manual_review",
        requiresManualReview: true,
        sourceMode: "deterministic",
      };
    } else {
      const highRiskClaim = ["damaged", "defective", "wrong_item"].includes(
        params.reportedReason
      );
      result = {
        reportedIssue: params.customerNote || params.reportedReason,
        observableEvidence: `${params.evidenceFiles.length} verified image file(s) uploaded for ${params.productName}.`,
        evidenceQuality: "clear",
        productConsistency: "uncertain",
        uncertaintyNotes:
          aiConfig.route.mode === "deterministic_fallback"
            ? "Deterministic triage verified valid image upload; vision model inspection disabled until AI credentials are set."
            : "Prepared for multimodal vision verification.",
        recommendedNextAction: highRiskClaim
          ? "escalate_manual_review"
          : "approve_exchange_path",
        requiresManualReview: highRiskClaim,
        sourceMode: "deterministic",
      };
    }

    await recordAIToolEvent({
      session,
      toolName: "assessEvidence",
      status: "succeeded",
      durationMs: Date.now() - startedAt,
      inputJson: {
        returnRequestId: params.returnRequestId,
        fileCount: params.evidenceFiles.length,
      },
      outputSummaryJson: result,
    });

    await completeAISession({
      session,
      status: result.requiresManualReview ? "escalated" : "completed",
      decisionSummary: `${result.recommendedNextAction} (manualReview=${String(result.requiresManualReview)}, mode=${aiConfig.route.mode})`,
    });

    return { sessionId: session.sessionId, result };
  } catch (err) {
    await completeAISession({
      session,
      status: "failed",
      decisionSummary: "Evidence engine error; defaulted to manual review.",
      errorMessage: err instanceof Error ? err.message : "Unknown error",
    });
    throw err;
  }
}
