"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  GitCompareArrows,
  LifeBuoy,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import {
  acceptExchangeOfferAction,
  loadExchangeOffersAction,
  requestRefundAction,
  submitTroubleshootingAction,
} from "@/features/returns/actions";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { formatCents } from "@/lib/utils/money";
import type { TroubleshootingStep } from "@/db/schema/returns";

function buildClientIdempotencyKey(suffix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `ret-${Date.now()}-${suffix}`;
}

async function compressImageIfNeeded(file: File): Promise<File> {
  if (typeof document === "undefined" || file.size <= 500_000) {
    return file;
  }
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.8)
    );
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, ".webp"), {
      type: "image/webp",
    });
  } catch {
    return file;
  }
}

interface WorkspaceProps {
  workspace: {
    returnRequest: {
      id: string;
      returnNumber: string;
      orderNumber: string;
      merchantName: string;
      status: string;
      primaryReason: string;
      customerNote: string | null;
      requiresManualReview: boolean;
      manualReviewReason: string | null;
      resolutionOutcome: string | null;
      refundAmountCents: number | null;
      currency: string;
    };
    items: Array<{
      id: string;
      quantity: number;
      reason: string;
      unitPriceCents: number;
      currency: string;
      sku: string;
      variantTitle: string;
      productName: string;
    }>;
    evidence: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      fileSizeBytes: number;
      caption: string | null;
      createdAt: string | Date;
    }>;
    evidenceAssessments?: Array<{
      id: string;
      returnEvidenceId: string | null;
      source: string;
      reportedIssue: string;
      observableEvidence: string;
      evidenceQuality: string;
      productConsistency: string;
      uncertaintyNotes: string;
      recommendedNextAction: string;
      requiresManualReview: boolean;
      createdAt: string | Date;
    }>;
    aiTelemetry?: Array<{
      id: string;
      engineName: string;
      provider: string;
      modelId: string;
      status: string;
      executionMode: string;
      fallbackReason: string | null;
      decisionSummary: string | null;
      latencyMs: number | null;
      createdAt: string | Date;
    }>;
    history: Array<{
      id: string;
      fromStatus: string | null;
      toStatus: string;
      actorRole: string;
      reason: string;
      createdAt: string | Date;
    }>;
    session: {
      troubleshootingAttemptCount: number;
      troubleshootingResolved: boolean;
      troubleshootingSkipped: boolean;
    } | null;
    messages: Array<{
      id: string;
      senderType: string;
      content: string;
      structuredPayloadJson?: Record<string, unknown> | null;
      createdAt: string | Date;
    }>;
    attempts: Array<{
      id: string;
      attemptNumber: number;
      suggestedStepsJson: TroubleshootingStep[];
      wasResolved: boolean;
      skipped: boolean;
    }>;
    offers: Array<{
      id: string;
      offerRank: number;
      offerReason: string;
      originalItemValueCents: number;
      offeredVariantPriceCents: number;
      discountCents: number;
      netPriceDifferenceCents: number;
      currency: string;
      status: string;
      sku: string;
      variantTitle: string;
      productName: string;
      imageUrl: string;
    }>;
    exchangeOrder: {
      id: string;
      exchangeOrderNumber: string;
      status: string;
      customerDeltaCents: number;
      currency: string;
      items: Array<{
        skuSnapshot: string;
        productTitleSnapshot: string;
        variantTitleSnapshot: string;
        quantity: number;
      }>;
    } | null;
  };
}

export function ReturnWorkspaceClient({ workspace }: WorkspaceProps) {
  const router = useRouter();
  const {
    returnRequest: ret,
    items,
    evidence,
    evidenceAssessments = [],
    aiTelemetry = [],
    history,
    session,
    messages,
    attempts,
    offers,
    exchangeOrder,
  } = workspace;

  const latestAssessment = evidenceAssessments[0] ?? null;
  const latestTroubleshootMsg = [...messages]
    .reverse()
    .find(
      (m) =>
        m.structuredPayloadJson &&
        "retrievalMode" in m.structuredPayloadJson
    );
  const troubleshootMeta = (latestTroubleshootMsg?.structuredPayloadJson ??
    null) as {
    retrievalMode?: string;
    sourceMode?: string;
    insufficientKnowledge?: boolean;
    manualAssistanceNote?: string | null;
    executionMode?: string;
    executedProvider?: string;
    executedModelId?: string;
    fallbackReasons?: string[];
  } | null;

  const latestEvidenceTelemetry = aiTelemetry.find(
    (t) => t.engineName === "evidence_assessment"
  );
  const latestTroubleshootTelemetry = aiTelemetry.find(
    (t) => t.engineName === "troubleshooting"
  );
  const latestExchangeTelemetry = aiTelemetry.find(
    (t) => t.engineName === "exchange_negotiation"
  );
  const latestExchangeMsg = [...messages]
    .reverse()
    .find(
      (m) =>
        m.structuredPayloadJson &&
        "offerCount" in m.structuredPayloadJson
    );

  const [busy, setBusy] = useState(false);
  const [actionStage, setActionStage] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [feedbackNote, setFeedbackNote] = useState("");
  const [refundNote, setRefundNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const isClosed =
    ret.status === "COMPLETED" ||
    ret.status === "REJECTED" ||
    ret.status === "CANCELLED" ||
    ret.status === "RESOLVED";

  const latestAttempt = attempts[attempts.length - 1];
  const pendingOffers = offers.filter((o) => o.status === "pending");

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSuccess(null);
    setUploadProgress("Compressing & verifying image...");

    try {
      const prepared = await compressImageIfNeeded(file);
      const formData = new FormData();
      formData.append("returnRequestId", ret.id);
      formData.append("file", prepared);
      if (caption.trim()) formData.append("caption", caption.trim());

      setUploadProgress("Uploading privately & inspecting uploaded evidence...");
      const res = await fetch("/api/evidence/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error?.message ?? "Upload failed.");
      }
      setCaption("");
      setSuccess("Evidence photo uploaded privately.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadProgress(null);
      e.target.value = "";
    }
  }

  async function handleDeleteEvidence(evidenceId: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/evidence/${evidenceId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data?.error?.message ?? "Failed to remove evidence.");
      }
      setSuccess("Evidence file removed.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTroubleshooting(
    action: "request_steps" | "confirm_resolved" | "mark_unresolved" | "skip"
  ) {
    setBusy(true);
    setActionStage(
      action === "request_steps"
        ? "Searching product documentation & preparing next guided step..."
        : action === "confirm_resolved"
          ? "Confirming resolution and recording avoided return outcome..."
          : action === "skip"
            ? "Checking available replacements, validating exchange eligibility & preparing recommendations..."
            : "Checking alternative resolution paths..."
    );
    setError(null);
    setSuccess(null);
    const res = await submitTroubleshootingAction({
      returnRequestId: ret.id,
      action,
      customerFeedback: feedbackNote.trim() || undefined,
    });
    setBusy(false);
    setActionStage(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setFeedbackNote("");
    if (action === "confirm_resolved") {
      setSuccess("Glad it worked! Return marked resolved and closed.");
    }
    router.refresh();
  }

  async function handleLoadExchanges() {
    setBusy(true);
    setActionStage(
      "Checking available replacements, validating exchange eligibility & preparing recommendations..."
    );
    setError(null);
    const res = await loadExchangeOffersAction(ret.id);
    setBusy(false);
    setActionStage(null);
    if (res.error) setError(res.error);
    else router.refresh();
  }

  async function handleAcceptOffer(offerId: string) {
    setBusy(true);
    setActionStage("Locking replacement inventory & confirming exchange order...");
    setError(null);
    const key = buildClientIdempotencyKey(offerId);
    const res = await acceptExchangeOfferAction({
      returnRequestId: ret.id,
      exchangeOfferId: offerId,
      idempotencyKey: key,
    });
    setBusy(false);
    setActionStage(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSuccess("Exchange confirmed! Replacement order created.");
    router.refresh();
  }

  async function handleRequestRefund() {
    setBusy(true);
    setActionStage("Validating return status & submitting eligible refund request...");
    setError(null);
    const key = buildClientIdempotencyKey("refund");
    const res = await requestRefundAction({
      returnRequestId: ret.id,
      reasonNote: refundNote.trim() || undefined,
      idempotencyKey: key,
    });
    setBusy(false);
    setActionStage(null);
    if (res.error) {
      setError(res.error);
      return;
    }
    setSuccess("Refund request submitted cleanly.");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {actionStage ? (
        <div className="flex items-center gap-2 rounded-md border border-accent/25 bg-accent-soft/40 px-4 py-2.5 text-xs font-medium text-foreground">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent shrink-0" />
          <span>{actionStage}</span>
        </div>
      ) : null}
      {error ? <FormBanner tone="error" message={error} /> : null}
      {success ? <FormBanner tone="success" message={success} /> : null}

      {/* Top Return Summary */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-lg font-semibold text-foreground">
              {ret.returnNumber}
            </h1>
            <Badge
              tone={
                ret.status === "COMPLETED" || ret.status === "RESOLVED"
                  ? "success"
                  : ret.requiresManualReview
                    ? "warning"
                    : "accent"
              }
            >
              {ret.status}
            </Badge>
            <span className="text-xs text-muted-foreground">
              Order <span className="font-mono">{ret.orderNumber}</span> ·{" "}
              {ret.merchantName}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Reason: <strong className="capitalize text-foreground">{ret.primaryReason.replaceAll("_", " ")}</strong>
            {ret.customerNote ? ` — "${ret.customerNote}"` : ""}
          </p>
        </div>

        <div className="text-left sm:text-right">
          {items[0] ? (
            <div className="text-xs">
              <p className="font-semibold text-foreground">{items[0].productName}</p>
              <p className="font-mono text-muted-foreground">
                {items[0].sku} · Qty {items[0].quantity} ·{" "}
                {formatCents(items[0].unitPriceCents * items[0].quantity, ret.currency)}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {ret.requiresManualReview ? (
        <div className="rounded-md border border-amber-200 bg-amber-50/60 px-4 py-3 text-xs text-amber-950">
          <p className="font-semibold">Queued for Merchant Verification</p>
          <p className="mt-0.5 text-amber-900">
            {ret.manualReviewReason ??
              "This return has been flagged for merchant verification. Eligible exchange and refund options remain available below."}
          </p>
        </div>
      ) : null}

      {/* Completed Outcomes */}
      {exchangeOrder ? (
        <Card className="border-emerald-200 bg-emerald-50/50">
          <CardHeader>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
              <CardTitle>
                Replacement Exchange Confirmed ({exchangeOrder.exchangeOrderNumber})
              </CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {exchangeOrder.items.map((item) => (
              <p key={item.skuSnapshot} className="font-medium text-foreground">
                {item.productTitleSnapshot} — {item.variantTitleSnapshot} (
                <span className="font-mono">{item.skuSnapshot}</span>) ×{" "}
                {item.quantity}
              </p>
            ))}
            <p className="text-muted-foreground">
              Net price difference (simulated):{" "}
              <strong className="font-mono text-foreground">
                {formatCents(exchangeOrder.customerDeltaCents, exchangeOrder.currency, {
                  showSign: true,
                })}
              </strong>
            </p>
          </CardContent>
        </Card>
      ) : null}

      {ret.status === "REFUND_REQUESTED" ||
      ret.resolutionOutcome === "refund_issued_simulated" ? (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardHeader>
            <CardTitle>
              {ret.requiresManualReview
                ? "Refund Request Queued for Merchant Inspection"
                : "Simulated Policy Refund Issued"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Eligible refund amount:{" "}
            <strong className="font-mono text-foreground">
              {formatCents(ret.refundAmountCents ?? 0, ret.currency)}
            </strong>{" "}
            (simulated ledger event; no real payment processor connected).
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        {/* Left Main Resolution Column */}
        <div className="space-y-6">
          {/* Evidence Collection */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Camera className="h-4 w-4 text-accent" />
                  <CardTitle>Photographic Evidence (Private Storage)</CardTitle>
                </div>
                <Badge tone="neutral">{evidence.length} file(s)</Badge>
              </div>
              <CardDescription>
                JPEG, PNG, or WebP up to 10 MB. Stored privately in bucket{" "}
                <span className="font-mono">return-evidence</span> with signed-URL previews.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {!isClosed ? (
                <div className="space-y-2.5 rounded-md border border-dashed border-border bg-surface-muted/40 p-4">
                  <Input
                    placeholder="Optional caption (e.g. packaging tear / copper pin close-up)"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                  />
                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3.5 text-xs font-medium text-foreground hover:bg-surface-muted">
                    <Upload className="h-3.5 w-3.5 text-accent" />
                    <span>{uploadProgress ?? "Upload Evidence Image"}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      disabled={Boolean(uploadProgress)}
                      onChange={handleFileUpload}
                    />
                  </label>
                </div>
              ) : null}

              {evidence.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="overflow-hidden rounded-md border border-border bg-surface"
                    >
                      <a
                        href={`/api/evidence/${ev.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block bg-surface-muted"
                      >
                        <img
                          src={`/api/evidence/${ev.id}`}
                          alt={ev.caption ?? ev.fileName}
                          className="h-36 w-full object-cover"
                        />
                      </a>
                      <div className="flex items-center justify-between gap-2 p-2.5 text-xs">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {ev.fileName}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {ev.caption ?? `${Math.round(ev.fileSizeBytes / 1024)} KB`}
                          </p>
                        </div>
                        {!isClosed ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteEvidence(ev.id)}
                            disabled={busy}
                            className="rounded p-1 text-zinc-500 hover:bg-surface-muted hover:text-rose-700 cursor-pointer"
                            aria-label="Remove evidence"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No evidence files uploaded yet.
                </p>
              )}

              {latestAssessment ? (
                <div className="rounded-md border border-border bg-surface-muted/40 p-3.5 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        tone={
                          latestAssessment.source === "ai" ? "accent" : "neutral"
                        }
                      >
                        {latestAssessment.source === "ai"
                          ? `AI Vision Inspection${
                              latestEvidenceTelemetry
                                ? ` · ${latestEvidenceTelemetry.provider}/${latestEvidenceTelemetry.modelId}`
                                : ""
                            }`
                          : "Deterministic Intake"}
                      </Badge>
                      <Badge tone="neutral">
                        quality: {latestAssessment.evidenceQuality}
                      </Badge>
                      <Badge
                        tone={
                          latestAssessment.productConsistency === "consistent"
                            ? "success"
                            : latestAssessment.productConsistency === "inconsistent"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {latestAssessment.productConsistency}
                      </Badge>
                    </div>
                    {latestAssessment.requiresManualReview ? (
                      <Badge tone="warning">Manual Review Required</Badge>
                    ) : null}
                  </div>
                  <p className="text-foreground">
                    <strong>Observed:</strong> {latestAssessment.observableEvidence}
                  </p>
                  <p className="text-muted-foreground">
                    <strong>Uncertainty:</strong> {latestAssessment.uncertaintyNotes}
                  </p>
                  <p className="text-muted-foreground">
                    <strong>Next Step:</strong>{" "}
                    {latestAssessment.recommendedNextAction}
                  </p>
                </div>
              ) : null}
            </CardContent>
          </Card>

          {/* Guided Troubleshooting */}
          {(attempts.length > 0 || ret.status === "TROUBLESHOOTING") && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <LifeBuoy className="h-4 w-4 text-accent" />
                    <CardTitle>Guided Product Troubleshooting</CardTitle>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {troubleshootMeta?.executionMode ? (
                      <Badge
                        tone={
                          troubleshootMeta.executionMode === "ai"
                            ? "accent"
                            : troubleshootMeta.executionMode === "mock_test"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {troubleshootMeta.executionMode === "ai"
                          ? `AI RAG · ${troubleshootMeta.executedProvider ?? ""}/${troubleshootMeta.executedModelId ?? ""}`
                          : troubleshootMeta.executionMode === "mock_test"
                            ? `Mock Test Harness · ${troubleshootMeta.executedProvider ?? ""}/${troubleshootMeta.executedModelId ?? ""}`
                            : "Deterministic Retrieval"}
                      </Badge>
                    ) : latestTroubleshootTelemetry ? (
                      <Badge
                        tone={
                          latestTroubleshootTelemetry.executionMode === "ai"
                            ? "accent"
                            : latestTroubleshootTelemetry.executionMode === "mock_test"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {latestTroubleshootTelemetry.executionMode === "ai"
                          ? `AI RAG · ${latestTroubleshootTelemetry.provider}/${latestTroubleshootTelemetry.modelId}`
                          : latestTroubleshootTelemetry.executionMode === "mock_test"
                            ? `Mock Test Harness · ${latestTroubleshootTelemetry.provider}/${latestTroubleshootTelemetry.modelId}`
                            : "Deterministic Retrieval"}
                      </Badge>
                    ) : null}
                    {troubleshootMeta?.retrievalMode ? (
                      <Badge tone="neutral">
                        {troubleshootMeta.retrievalMode}
                      </Badge>
                    ) : null}
                    <Badge tone="accent">
                      Attempt {session?.troubleshootingAttemptCount ?? attempts.length}/3
                    </Badge>
                  </div>
                </div>
                <CardDescription>
                  Retrieved from product manuals via Hybrid RAG (pgvector cosine + PostgreSQL FTS). Optional &amp; skippable anytime.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {troubleshootMeta?.insufficientKnowledge &&
                troubleshootMeta.manualAssistanceNote ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-950">
                    <p className="font-semibold">Limited Documentation Coverage</p>
                    <p className="mt-0.5 text-amber-900">
                      {troubleshootMeta.manualAssistanceNote}
                    </p>
                  </div>
                ) : null}
                {latestAttempt ? (
                  <div className="space-y-2.5">
                    {latestAttempt.suggestedStepsJson.map((step) => (
                      <div
                        key={step.stepNumber}
                        className="rounded-md border border-border bg-background p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-foreground">
                            Step {step.stepNumber}: {step.title}
                          </p>
                          {step.sourceTitle ? (
                            <span className="font-mono text-[10px] text-muted-foreground">
                              Source: {step.sourceTitle}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 leading-relaxed text-muted-foreground">
                          {step.instruction}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : null}

                {!isClosed && ret.status === "TROUBLESHOOTING" ? (
                  <div className="space-y-3 border-t border-border pt-3">
                    <Textarea
                      placeholder="Optional note about what happened when you tried these steps..."
                      value={feedbackNote}
                      onChange={(e) => setFeedbackNote(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="md"
                        disabled={busy}
                        onClick={() => handleTroubleshooting("confirm_resolved")}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Issue Resolved — Keep Product
                      </Button>

                      {(session?.troubleshootingAttemptCount ?? 0) < 3 ? (
                        <Button
                          size="md"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => handleTroubleshooting("request_steps")}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Try Another Step
                        </Button>
                      ) : null}

                      <Button
                        size="md"
                        variant="outline"
                        disabled={busy}
                        onClick={() => handleTroubleshooting("skip")}
                      >
                        Skip to Exchange / Refund
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          )}

          {/* Margin-Aware Exchange Offers */}
          {!isClosed && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <GitCompareArrows className="h-4 w-4 text-accent" />
                    <CardTitle>Compatible Instant Exchange Options</CardTitle>
                    {latestExchangeTelemetry ? (
                      <Badge
                        tone={
                          latestExchangeTelemetry.executionMode === "ai"
                            ? "accent"
                            : latestExchangeTelemetry.executionMode === "mock_test"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {latestExchangeTelemetry.executionMode === "ai"
                          ? `AI Advisor · ${latestExchangeTelemetry.provider}/${latestExchangeTelemetry.modelId}`
                          : latestExchangeTelemetry.executionMode === "mock_test"
                            ? `Mock Test Harness · ${latestExchangeTelemetry.provider}/${latestExchangeTelemetry.modelId}`
                            : "Deterministic Engine"}
                      </Badge>
                    ) : null}
                  </div>
                  <CardDescription>
                    Real-time verified stock with transparent price differences. Explicit confirmation required.
                  </CardDescription>
                </div>
                {pendingOffers.length === 0 ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={handleLoadExchanges}
                  >
                    Find Replacements
                  </Button>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-3">
                {latestExchangeMsg?.content && pendingOffers.length > 0 ? (
                  <div className="rounded-md border border-border bg-surface-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                    {latestExchangeMsg.content}
                  </div>
                ) : null}
                {pendingOffers.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Click &ldquo;Find Replacements&rdquo; to evaluate compatible in-stock exchange options, or request a refund below.
                  </p>
                ) : (
                  pendingOffers.map((offer) => (
                    <div
                      key={offer.id}
                      className="flex flex-col gap-3 rounded-md border border-border bg-background p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={offer.imageUrl}
                          alt={offer.productName}
                          className="h-14 w-14 rounded border border-border bg-surface object-contain p-1"
                        />
                        <div className="text-xs">
                          <p className="font-semibold text-foreground">
                            {offer.productName} — {offer.variantTitle}
                          </p>
                          <p className="text-muted-foreground">{offer.offerReason}</p>
                          <p className="mt-1 font-mono text-[11px] text-zinc-600 tabular-nums">
                            SKU: {offer.sku} · Price:{" "}
                            {formatCents(offer.offeredVariantPriceCents, offer.currency)}
                            {offer.discountCents > 0
                              ? ` (-${formatCents(offer.discountCents, offer.currency)} swap credit)`
                              : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-start gap-2 sm:items-end">
                        <Badge
                          tone={
                            offer.netPriceDifferenceCents <= 0 ? "success" : "accent"
                          }
                          className="font-mono tabular-nums"
                        >
                          {offer.netPriceDifferenceCents === 0
                            ? "Even Swap ($0.00)"
                            : offer.netPriceDifferenceCents > 0
                              ? `+${formatCents(offer.netPriceDifferenceCents, offer.currency)} upgrade`
                              : `${formatCents(offer.netPriceDifferenceCents, offer.currency)} credit back`}
                        </Badge>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={() => handleAcceptOffer(offer.id)}
                        >
                          Confirm &amp; Accept Exchange
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}

          {/* Accessible Refund Option */}
          {!isClosed && ret.status !== "REFUND_REQUESTED" ? (
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-zinc-600" />
                  <CardTitle>Prefer a Legitimate Policy Refund?</CardTitle>
                </div>
                <CardDescription>
                  RetainOS never hides or blocks eligible refunds. Submit directly below if you prefer a refund over exchange.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  placeholder="Optional refund note..."
                  value={refundNote}
                  onChange={(e) => setRefundNote(e.target.value)}
                />
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={handleRequestRefund}
                >
                  Continue with Eligible Refund
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* Right Timeline & Activity Log */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Resolution Log</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-md border p-3 ${
                    msg.senderType === "customer"
                      ? "border-accent/30 bg-accent-soft/40"
                      : "border-border bg-surface-muted/40"
                  }`}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {msg.senderType}
                  </p>
                  <p className="mt-1 leading-relaxed text-foreground">
                    {msg.content}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Auditable State History</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="space-y-3 text-xs">
                {history.map((step) => (
                  <li
                    key={step.id}
                    className="border-l-2 border-accent/40 pl-3"
                  >
                    <p className="font-mono font-semibold text-foreground">
                      {step.toStatus}
                    </p>
                    <p className="mt-0.5 text-muted-foreground">{step.reason}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      by {step.actorRole} ·{" "}
                      {new Date(step.createdAt).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        timeZone: "UTC",
                      })}{" "}
                      UTC
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
