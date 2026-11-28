"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  recomputeRootCauseAction,
  updateRootCauseStatusAction,
} from "@/features/merchants/actions";
import { formatBpsAsPercent } from "@/lib/utils/money";

export interface RootCauseFindingRow {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  dominantReason: string;
  severity: string;
  status: string;
  returnCount: number;
  orderCount: number;
  returnRateBps: number;
  reviewSignalsCount: number;
  sourceMode: string;
  summary: string;
  evidenceDigestJson?: Record<string, unknown> | null;
  recommendedAction: string | null;
  updatedAt: Date;
}

function severityTone(severity: string): "danger" | "warning" | "accent" | "neutral" {
  if (severity === "critical" || severity === "high") return "danger";
  if (severity === "medium") return "warning";
  return "accent";
}

function statusTone(status: string): "success" | "warning" | "neutral" | "accent" {
  if (status === "mitigated") return "success";
  if (status === "investigating") return "accent";
  if (status === "open") return "warning";
  return "neutral";
}

export function RootCausePanel({
  findings,
}: {
  findings: RootCauseFindingRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  function handleRecompute() {
    setBanner(null);
    startTransition(async () => {
      const res = await recomputeRootCauseAction();
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Recomputed SKU root cause signals across orders, return items, and product reviews (${res.count ?? 0} findings updated).`,
        });
        router.refresh();
      }
    });
  }

  function handleStatusChange(
    findingId: string,
    status: "open" | "investigating" | "mitigated" | "dismissed"
  ) {
    setBanner(null);
    startTransition(async () => {
      const res = await updateRootCauseStatusAction({ findingId, status });
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Finding status updated to ${status}.`,
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Product Root Cause Radar
          </h1>
          <p className="text-xs text-muted-foreground">
            Detects high-return SKUs and aligns return reasons with negative product review sentiment signals.
          </p>
        </div>

        <Button
          onClick={handleRecompute}
          disabled={isPending}
          variant="primary"
          size="md"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
          Recompute SKU Intelligence
        </Button>
      </div>

      {isPending ? (
        <div className="rounded-md border border-border bg-surface-muted/50 px-3.5 py-2 text-xs text-muted-foreground">
          Computing authoritative SKU statistics and generating grounded AI hypotheses...
        </div>
      ) : null}

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      {findings.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-xs text-muted-foreground">
            No SKU findings exceed the detection threshold yet (&ge; 2 returns or &ge; 20% return rate).
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4">
          {findings.map((finding) => {
            const aiHypothesis =
              finding.evidenceDigestJson &&
              typeof finding.evidenceDigestJson.aiHypothesis === "object" &&
              finding.evidenceDigestJson.aiHypothesis !== null
                ? (finding.evidenceDigestJson.aiHypothesis as {
                    themeTitle?: string;
                    complaintThemes?: string[];
                    supportingEvidence?: string[];
                    actionableRecommendation?: string;
                    provider?: string;
                    modelId?: string;
                    isMockedTest?: boolean;
                  })
                : null;

            return (
              <Card key={finding.id}>
                <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-base">{finding.productName}</CardTitle>
                      <span className="font-mono text-xs text-muted-foreground">
                        {finding.sku}
                      </span>
                      <Badge tone={severityTone(finding.severity)}>
                        {finding.severity.toUpperCase()}
                      </Badge>
                      <Badge tone={statusTone(finding.status)}>
                        {finding.status}
                      </Badge>
                      <Badge
                        tone={
                          finding.sourceMode === "ai"
                            ? "accent"
                            : aiHypothesis?.isMockedTest
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {finding.sourceMode === "ai"
                          ? `AI Synthesis${
                              aiHypothesis?.provider
                                ? ` (${aiHypothesis.provider}${
                                    aiHypothesis.modelId ? `/${aiHypothesis.modelId}` : ""
                                  })`
                                : ""
                            }`
                          : aiHypothesis?.isMockedTest
                            ? "Mock Test Hypothesis"
                            : "SQL Calculated Only"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        Calculated DB Metrics:{" "}
                      </span>
                      Trigger{" "}
                      <span className="font-medium capitalize text-foreground">
                        {finding.dominantReason.replaceAll("_", " ")}
                      </span>{" "}
                      · Rate:{" "}
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        {formatBpsAsPercent(finding.returnRateBps)}
                      </span>{" "}
                      ({finding.returnCount} returned / {finding.orderCount} ordered) ·{" "}
                      {finding.reviewSignalsCount} corroborating review signals
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {(["open", "investigating", "mitigated", "dismissed"] as const).map(
                      (st) => (
                        <Button
                          key={st}
                          size="sm"
                          variant={finding.status === st ? "primary" : "secondary"}
                          disabled={isPending || finding.status === st}
                          onClick={() => handleStatusChange(finding.id, st)}
                        >
                          {st}
                        </Button>
                      )
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="rounded-md border border-border bg-background p-3 space-y-1.5 text-xs">
                    <p className="font-semibold text-foreground">
                      {aiHypothesis?.themeTitle
                        ? `AI Hypothesis: ${aiHypothesis.themeTitle}`
                        : finding.sourceMode === "deterministic"
                          ? "Calculated Summary"
                          : "AI Complaint Hypothesis"}
                    </p>
                    <p className="leading-relaxed text-foreground">
                      {finding.summary}
                    </p>
                    {aiHypothesis?.complaintThemes?.length ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {aiHypothesis.complaintThemes.map((theme) => (
                          <Badge key={theme} tone="neutral">
                            {theme}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                    {aiHypothesis?.supportingEvidence?.length ? (
                      <ul className="list-disc pl-4 text-[11px] text-muted-foreground space-y-0.5 pt-1">
                        {aiHypothesis.supportingEvidence.map((ev) => (
                          <li key={ev}>{ev}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                  {finding.recommendedAction ? (
                    <div className="rounded-md border border-border bg-surface-muted/50 px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-foreground">
                        Recommended Action:{" "}
                      </span>
                      <span className="text-muted-foreground">
                        {finding.recommendedAction}
                      </span>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
