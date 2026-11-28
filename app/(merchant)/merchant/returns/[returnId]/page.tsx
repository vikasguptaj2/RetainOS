import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Cpu, ExternalLink, FileCheck2, ShieldAlert } from "lucide-react";
import { EvidenceReassessButton } from "@/components/merchant/evidence-reassess-button";
import { MerchantReturnDecisionForm } from "@/components/merchant/merchant-return-decision-form";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getMerchantReturnDetail } from "@/features/merchants/service";
import type { ReturnStatus } from "@/features/returns/state-machine";
import { requireMerchantAccess } from "@/lib/auth/guards";
import { formatBpsAsPercent, formatCents } from "@/lib/utils/money";

function toneForStatus(
  status: string
): "success" | "warning" | "danger" | "accent" | "neutral" {
  if (
    status === "COMPLETED" ||
    status === "RESOLVED" ||
    status === "EXCHANGE_ACCEPTED"
  ) {
    return "success";
  }
  if (status === "MANUAL_REVIEW" || status === "REFUND_REQUESTED") {
    return "warning";
  }
  if (status === "REJECTED" || status === "CANCELLED") {
    return "danger";
  }
  if (status === "TROUBLESHOOTING" || status === "EXCHANGE_OFFERED") {
    return "accent";
  }
  return "neutral";
}

async function MerchantReturnDetailContent({
  paramsPromise,
}: {
  paramsPromise: Promise<{ returnId: string }>;
}) {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const { returnId } = await paramsPromise;
  const detail = await getMerchantReturnDetail(membership.merchantId, returnId);

  if (!detail) {
    notFound();
  }

  const {
    returnRequest,
    items,
    evidence,
    assessments,
    offers,
    history,
    exchangeOrder,
    aiSessions,
  } = detail;

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/merchant/returns"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Returns Inbox
        </Link>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono text-xl font-semibold text-foreground">
                {returnRequest.returnNumber}
              </h1>
              <Badge tone={toneForStatus(returnRequest.status)}>
                {returnRequest.status.replaceAll("_", " ")}
              </Badge>
              {returnRequest.requiresManualReview ? (
                <Badge tone="warning">Manual Review Flagged</Badge>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Order <span className="font-mono text-foreground">{returnRequest.orderNumber}</span> ·{" "}
              Customer <span className="font-medium text-foreground">{returnRequest.customerName}</span> ({returnRequest.customerEmail}) ·{" "}
              Primary reason:{" "}
              <span className="capitalize font-medium text-foreground">
                {returnRequest.primaryReason.replaceAll("_", " ")}
              </span>
            </p>
          </div>
          {returnRequest.refundAmountCents ? (
            <div className="rounded-md border border-border bg-surface px-3.5 py-2 text-right">
              <p className="text-[11px] text-muted-foreground">Simulated Refund</p>
              <p className="font-mono text-sm font-semibold text-rose-700 tabular-nums">
                {formatCents(returnRequest.refundAmountCents, returnRequest.currency)}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {returnRequest.manualReviewReason ? (
        <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
          <div>
            <span className="font-semibold">Escalation Trigger: </span>
            {returnRequest.manualReviewReason}
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Items, Customer Note, Evidence, Assessments, Exchange Offers */}
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Returned Line Items &amp; Unit Economics</CardTitle>
              <CardDescription>
                Original item retail prices compared with merchant unit COGS.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {returnRequest.customerNote ? (
                <div className="rounded-md border border-border bg-surface-muted/40 px-3.5 py-2.5 text-xs">
                  <p className="font-semibold text-foreground">Customer Statement</p>
                  <p className="mt-1 text-muted-foreground whitespace-pre-line">
                    {returnRequest.customerNote}
                  </p>
                </div>
              ) : null}

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">Product</th>
                      <th className="py-2 font-medium">SKU</th>
                      <th className="py-2 font-medium">Reason</th>
                      <th className="py-2 text-right font-medium">Qty</th>
                      <th className="py-2 text-right font-medium">Retail</th>
                      <th className="py-2 text-right font-medium">COGS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((item) => (
                      <tr key={item.id}>
                        <td className="py-2.5">
                          <div className="font-medium text-foreground">
                            {item.productName}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.variantTitle}
                          </div>
                        </td>
                        <td className="py-2.5 font-mono text-muted-foreground">
                          {item.sku}
                        </td>
                        <td className="py-2.5 capitalize">
                          {item.reason.replaceAll("_", " ")}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums">
                          {formatCents(item.unitPriceCents, item.currency)}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                          {formatCents(item.unitCostCents, item.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          {/* Private Evidence Gallery */}
          <Card>
            <CardHeader>
              <CardTitle>Private Return Evidence ({evidence.length})</CardTitle>
              <CardDescription>
                Served through short-lived authenticated signed redirects (`/api/evidence/[id]`).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {evidence.length === 0 ? (
                <p className="py-4 text-xs text-muted-foreground">
                  No photo evidence uploaded by customer yet.
                </p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  {evidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="overflow-hidden rounded-md border border-border bg-surface-muted/30"
                    >
                      <div className="aspect-video w-full bg-zinc-100 flex items-center justify-center overflow-hidden border-b border-border">
                        <img
                          src={`/api/evidence/${ev.id}`}
                          alt={ev.fileName}
                          className="h-full w-full object-contain"
                          loading="lazy"
                        />
                      </div>
                      <div className="p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-foreground">
                            {ev.fileName}
                          </span>
                          <a
                            href={`/api/evidence/${ev.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                          >
                            Open
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {ev.mimeType} · {Math.round(ev.fileSizeBytes / 1024)} KB
                        </p>
                        {ev.caption ? (
                          <p className="text-[11px] text-muted-foreground">
                            Note: {ev.caption}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Evidence Assessments */}
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 text-accent" />
                  Evidence &amp; Triage Assessments ({assessments.length})
                </CardTitle>
                <CardDescription>
                  Auditable distinction between deterministic triage and AI vision analysis.
                </CardDescription>
              </div>
              <EvidenceReassessButton
                returnRequestId={returnRequest.id}
                hasEvidence={evidence.length > 0}
              />
            </CardHeader>
            <CardContent className="space-y-3">
              {assessments.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No automated assessment records created for this return yet.
                </p>
              ) : (
                assessments.map((a) => {
                  const linkedSession = a.aiSessionId
                    ? aiSessions.find((s) => s.id === a.aiSessionId) ?? null
                    : null;
                  return (
                  <div
                    key={a.id}
                    className="rounded-md border border-border bg-surface-muted/30 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={a.source === "ai" ? "accent" : "neutral"}>
                          {a.source === "ai"
                            ? `AI Vision${linkedSession ? ` · ${linkedSession.provider}/${linkedSession.modelId}` : ""}`
                            : `source: ${a.source}`}
                        </Badge>
                        <Badge tone={a.requiresManualReview ? "warning" : "success"}>
                          {a.requiresManualReview ? "Manual Review" : "Auto-Triaged"}
                        </Badge>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        Recommended: {a.recommendedNextAction}
                      </span>
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <p>
                        <span className="font-semibold text-foreground">Reported: </span>
                        <span className="text-muted-foreground">{a.reportedIssue}</span>
                      </p>
                      <p>
                        <span className="font-semibold text-foreground">Quality: </span>
                        <span className="text-muted-foreground">{a.evidenceQuality}</span>
                      </p>
                      <p>
                        <span className="font-semibold text-foreground">Observable: </span>
                        <span className="text-muted-foreground">{a.observableEvidence}</span>
                      </p>
                      <p>
                        <span className="font-semibold text-foreground">Consistency: </span>
                        <span className="text-muted-foreground">{a.productConsistency}</span>
                      </p>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">Uncertainty: </span>
                      {a.uncertaintyNotes}
                    </p>
                  </div>
                  );
                })
              )}
            </CardContent>
          </Card>

          {/* Margin-Aware Exchange Offers */}
          <Card>
            <CardHeader>
              <CardTitle>Generated Exchange Offers ({offers.length})</CardTitle>
              <CardDescription>
                Server-calculated replacement pricing, customer delta, and net projected margin.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {exchangeOrder ? (
                <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
                  <span className="font-semibold">Accepted Exchange Order: </span>
                  <span className="font-mono">{exchangeOrder.exchangeOrderNumber}</span> ·{" "}
                  Customer delta:{" "}
                  <span className="font-mono">
                    {formatCents(
                      exchangeOrder.customerDeltaCents,
                      exchangeOrder.currency,
                      { showSign: true }
                    )}
                  </span>{" "}
                  · Status: {exchangeOrder.status}
                </div>
              ) : null}

              {offers.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No exchange offers have been generated for this return yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="py-2 font-medium">#</th>
                        <th className="py-2 font-medium">Replacement SKU</th>
                        <th className="py-2 text-right font-medium">Price</th>
                        <th className="py-2 text-right font-medium">Discount</th>
                        <th className="py-2 text-right font-medium">Cust. Delta</th>
                        <th className="py-2 text-right font-medium">Proj. Margin</th>
                        <th className="py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {offers.map((offer) => (
                        <tr key={offer.id}>
                          <td className="py-2.5 font-mono">#{offer.offerRank}</td>
                          <td className="py-2.5">
                            <div className="font-medium text-foreground">
                              {offer.productName}
                            </div>
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {offer.sku} · {offer.offerReason}
                            </div>
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCents(offer.offeredVariantPriceCents, offer.currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            -{formatCents(offer.discountCents, offer.currency)}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCents(offer.netPriceDifferenceCents, offer.currency, {
                              showSign: true,
                            })}
                          </td>
                          <td className="py-2.5 text-right font-mono tabular-nums">
                            {formatCents(offer.projectedMarginCents, offer.currency)}{" "}
                            <span className="text-[11px] text-muted-foreground">
                              ({formatBpsAsPercent(offer.projectedMarginBps)})
                            </span>
                          </td>
                          <td className="py-2.5">
                            <Badge
                              tone={
                                offer.status === "accepted"
                                  ? "success"
                                  : offer.status === "pending"
                                    ? "accent"
                                    : "neutral"
                              }
                            >
                              {offer.status}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* AI Engine Sessions & Tool Call Trace */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-accent" />
                AI Orchestration &amp; Tool Trace ({aiSessions.length})
              </CardTitle>
              <CardDescription>
                Live provider/model attribution, execution mode, fallback reasons, token usage, and audited tool outcomes.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {aiSessions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No AI or deterministic engine sessions recorded on this return yet.
                </p>
              ) : (
                aiSessions.map((session) => {
                  const executionMode =
                    typeof session.inputSummaryJson?.executionMode === "string"
                      ? session.inputSummaryJson.executionMode
                      : session.provider.startsWith("mock:")
                        ? "mock_test"
                        : session.provider === "deterministic"
                          ? "deterministic"
                          : "ai";
                  const fallbackReason =
                    typeof session.inputSummaryJson?.fallbackReason === "string"
                      ? session.inputSummaryJson.fallbackReason
                      : null;

                  return (
                    <div
                      key={session.id}
                      className="rounded-md border border-border bg-surface-muted/30 p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-foreground">
                            {session.engineName}
                          </span>
                          <Badge
                            tone={
                              executionMode === "ai"
                                ? "accent"
                                : executionMode === "mock_test"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            mode: {executionMode}
                          </Badge>
                          <Badge tone="neutral">
                            {session.provider} · {session.modelId}
                          </Badge>
                          <Badge
                            tone={
                              session.status === "completed"
                                ? "success"
                                : session.status === "escalated"
                                  ? "warning"
                                  : session.status === "failed"
                                    ? "danger"
                                    : "neutral"
                            }
                          >
                            {session.status}
                          </Badge>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {session.latencyMs !== null
                            ? `${session.latencyMs} ms`
                            : "—"}
                          {session.tokenUsageJson?.totalTokens
                            ? ` · ${session.tokenUsageJson.inputTokens ?? 0} in / ${session.tokenUsageJson.outputTokens ?? 0} out (${session.tokenUsageJson.totalTokens} tok)`
                            : ""}
                        </span>
                      </div>

                      {session.decisionSummary ? (
                        <p className="text-foreground">
                          {session.decisionSummary}
                        </p>
                      ) : null}

                      {fallbackReason && !/^Pending\b/i.test(fallbackReason) ? (
                        <p className="text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {executionMode === "ai"
                              ? "Model fallback note: "
                              : "Fallback reason: "}
                          </span>
                          {fallbackReason}
                        </p>
                      ) : null}

                      {Array.isArray(session.inputSummaryJson?.retrievedReferences) &&
                      session.inputSummaryJson.retrievedReferences.length > 0 ? (
                        <div className="text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            Retrieved sources:{" "}
                          </span>
                          {(
                            session.inputSummaryJson.retrievedReferences as Array<{
                              title?: string;
                              retrievalMode?: string;
                            }>
                          )
                            .slice(0, 4)
                            .map(
                              (ref) =>
                                `${ref.title ?? "Doc"} (${ref.retrievalMode ?? "rag"})`
                            )
                            .join(" · ")}
                        </div>
                      ) : null}

                      {session.toolEvents.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {session.toolEvents.map((ev) => (
                            <span
                              key={ev.id}
                              className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              {ev.toolName} · {ev.status} ({ev.durationMs}ms)
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Decision Controls + Audit Timeline */}
        <div className="space-y-6">
          <MerchantReturnDecisionForm
            returnRequestId={returnRequest.id}
            currentStatus={returnRequest.status as ReturnStatus}
          />

          <Card>
            <CardHeader>
              <CardTitle>State Transition History</CardTitle>
              <CardDescription>
                Chronological trace of state machine updates.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {history.map((entry) => (
                <div
                  key={entry.id}
                  className="border-l-2 border-border pl-3 space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground">
                      {entry.toStatus}
                    </span>
                    <Badge tone="neutral">{entry.actorRole}</Badge>
                  </div>
                  <p className="text-muted-foreground">{entry.reason}</p>
                  <p className="font-mono text-[10px] text-muted-foreground">
                    {new Date(entry.createdAt).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "UTC",
                    })}{" "}
                    UTC
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function MerchantReturnDetailPage({
  params,
}: {
  params: Promise<{ returnId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading return inspection workspace...
        </div>
      }
    >
      <MerchantReturnDetailContent paramsPromise={params} />
    </Suspense>
  );
}
