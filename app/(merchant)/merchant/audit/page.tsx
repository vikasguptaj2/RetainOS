import { Suspense } from "react";
import { EmptyState } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getMerchantPolicyAndKnowledge,
  listMerchantAISessions,
} from "@/features/merchants/service";
import { requireMerchantAccess } from "@/lib/auth/guards";

async function MerchantAuditContent() {
  const { membership } = await requireMerchantAccess({ redirectOnFail: true });
  const [{ auditLogs }, aiSessions] = await Promise.all([
    getMerchantPolicyAndKnowledge(membership.merchantId),
    listMerchantAISessions(membership.merchantId),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Operational &amp; Engine Telemetry Logs
          </h1>
          <p className="text-xs text-muted-foreground">
            Immutable trace of merchant decisions, state updates, and AI/deterministic engine sessions.
          </p>
        </div>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {auditLogs.length} audit · {aiSessions.length} engine runs
        </span>
      </div>

      {/* AI / Deterministic Engine Telemetry */}
      <Card>
        <CardHeader>
          <CardTitle>AI Orchestration &amp; Engine Telemetry (`ai_sessions` + `ai_tool_events`)</CardTitle>
          <CardDescription>
            Tracks execution mode (`ai` vs `deterministic`), provider/model, tool calls, latency, token usage, and fallback reasons without hidden chain-of-thought or API secrets.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {aiSessions.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-muted-foreground">
              No engine sessions logged yet. Trigger troubleshooting, exchange recommendations, evidence upload, or root cause recomputation.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Timestamp</th>
                    <th className="px-5 py-3 font-medium">Engine / Mode</th>
                    <th className="px-5 py-3 font-medium">Provider / Model</th>
                    <th className="px-5 py-3 font-medium">Tool Calls</th>
                    <th className="px-5 py-3 text-right font-medium">Usage / Latency</th>
                    <th className="px-5 py-3 font-medium">Decision &amp; Fallback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {aiSessions.map((s) => (
                    <tr key={s.id} className="hover:bg-surface-muted/40 align-top">
                      <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {new Date(s.createdAt).toLocaleString("en-US", {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "UTC",
                        })}{" "}
                        UTC
                      </td>
                      <td className="px-5 py-3 space-y-1">
                        <div className="font-mono font-medium text-foreground">
                          {s.engineName}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <Badge
                            tone={
                              s.executionMode === "ai"
                                ? "accent"
                                : s.executionMode === "mock_test"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {s.executionMode}
                          </Badge>
                          <Badge
                            tone={
                              s.status === "completed"
                                ? "success"
                                : s.status === "escalated"
                                  ? "warning"
                                  : s.status === "failed"
                                    ? "danger"
                                    : "neutral"
                            }
                          >
                            {s.status}
                          </Badge>
                        </div>
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground">
                        {s.provider} · {s.modelId}
                      </td>
                      <td className="px-5 py-3">
                        {s.toolEvents.length === 0 ? (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        ) : (
                          <div className="flex flex-wrap gap-1 max-w-[220px]">
                            {s.toolEvents.map((ev) => (
                              <span
                                key={ev.id}
                                className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                              >
                                {ev.toolName} ({ev.status}, {ev.durationMs}ms)
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[11px] tabular-nums text-muted-foreground whitespace-nowrap">
                        <div>{s.latencyMs !== null ? `${s.latencyMs} ms` : "—"}</div>
                        {s.tokenUsageJson?.totalTokens ? (
                          <div className="text-[10px]">
                            {s.tokenUsageJson.inputTokens ?? 0} in /{" "}
                            {s.tokenUsageJson.outputTokens ?? 0} out
                          </div>
                        ) : (
                          <div className="text-[10px]">0 tokens</div>
                        )}
                      </td>
                      <td className="px-5 py-3 text-muted-foreground max-w-md space-y-1">
                        <p className="text-foreground">
                          {s.decisionSummary ?? "—"}
                        </p>
                        {Array.isArray(s.inputSummaryJson?.retrievedReferences) &&
                        s.inputSummaryJson.retrievedReferences.length > 0 ? (
                          <p className="text-[11px] text-muted-foreground">
                            Sources:{" "}
                            {(
                              s.inputSummaryJson.retrievedReferences as Array<{
                                title?: string;
                                retrievalMode?: string;
                              }>
                            )
                              .slice(0, 3)
                              .map(
                                (r) =>
                                  `${r.title ?? "Manual"} (${r.retrievalMode ?? "rag"})`
                              )
                              .join(" · ")}
                          </p>
                        ) : null}
                        {s.fallbackReason &&
                        !/^Pending\b/i.test(s.fallbackReason) ? (
                          <p className="text-[11px] text-muted-foreground">
                            {s.executionMode === "ai" ? "Routing Note: " : "Fallback: "}
                            {s.fallbackReason}
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {auditLogs.length === 0 ? (
        <EmptyState
          title="No audit events recorded"
          description="Merchant operational actions will automatically log here."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Audit Stream</CardTitle>
            <CardDescription>
              Ordered newest-first and scoped exclusively to {membership.merchantName}.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Timestamp</th>
                    <th className="px-5 py-3 font-medium">Action</th>
                    <th className="px-5 py-3 font-medium">Role</th>
                    <th className="px-5 py-3 font-medium">Entity</th>
                    <th className="px-5 py-3 font-medium">Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString("en-US", {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "UTC",
                        })}{" "}
                        UTC
                      </td>
                      <td className="px-5 py-3 font-mono font-medium text-foreground">
                        {log.action}
                      </td>
                      <td className="px-5 py-3">
                        <Badge tone="neutral">{log.actorRole}</Badge>
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground">
                        {log.entityType}:{log.entityId.slice(0, 8)}
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground max-w-md truncate">
                        {JSON.stringify(log.metadataJson)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function MerchantAuditPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-center text-xs text-muted-foreground">
          Loading audit stream...
        </div>
      }
    >
      <MerchantAuditContent />
    </Suspense>
  );
}
