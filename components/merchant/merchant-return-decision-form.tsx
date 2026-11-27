"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FormBanner } from "@/components/shared/state-blocks";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label, Textarea } from "@/components/ui/input";
import { merchantReturnDecisionAction } from "@/features/merchants/actions";
import {
  canTransitionReturnStatus,
  type ReturnStatus,
} from "@/features/returns/state-machine";

type DecisionType =
  | "approve_refund"
  | "approve_exchange"
  | "request_more_evidence"
  | "reject_policy"
  | "resolve_manual";

const DECISION_OPTIONS: Array<{
  id: DecisionType;
  label: string;
  targetStatus: ReturnStatus;
  description: string;
  variant: "primary" | "secondary" | "danger";
}> = [
  {
    id: "approve_exchange",
    label: "Generate / Unlock Exchange Offers",
    targetStatus: "EXCHANGE_OFFERED",
    description:
      "Transitions return to EXCHANGE_OFFERED and generates margin-guarded replacement offers.",
    variant: "primary",
  },
  {
    id: "approve_refund",
    label: "Approve Simulated Refund",
    targetStatus: "COMPLETED",
    description:
      "Approves refund in the sandbox ledger (waives restocking fee for defective/damaged/wrong item).",
    variant: "secondary",
  },
  {
    id: "resolve_manual",
    label: "Mark Manually Resolved",
    targetStatus: "COMPLETED",
    description:
      "Closes the return ticket as resolved offline without issuing a refund.",
    variant: "secondary",
  },
  {
    id: "request_more_evidence",
    label: "Request More Evidence",
    targetStatus: "EVIDENCE_COLLECTION",
    description:
      "Re-opens customer photo evidence upload with your inspection instructions.",
    variant: "secondary",
  },
  {
    id: "reject_policy",
    label: "Reject Per Policy",
    targetStatus: "REJECTED",
    description:
      "Closes the return as outside return policy guidelines with audit explanation.",
    variant: "danger",
  },
];

export function MerchantReturnDecisionForm({
  returnRequestId,
  currentStatus,
}: {
  returnRequestId: string;
  currentStatus: ReturnStatus;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [note, setNote] = React.useState("");
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const validOptions = DECISION_OPTIONS.filter((opt) =>
    canTransitionReturnStatus(currentStatus, opt.targetStatus)
  );

  function submitDecision(decision: DecisionType) {
    if (note.trim().length < 5) {
      setBanner({
        tone: "error",
        text: "Enter at least 5 characters in the audit note before applying a decision.",
      });
      return;
    }

    setBanner(null);
    startTransition(async () => {
      const res = await merchantReturnDecisionAction({
        returnRequestId,
        decision,
        note: note.trim(),
      });
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: "Merchant decision recorded and status audit log updated.",
        });
        setNote("");
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Merchant Resolution Decision</CardTitle>
        <CardDescription>
          Every state change requires an audit note and honors strict transition rules from{" "}
          <span className="font-mono text-foreground">{currentStatus}</span>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

        {validOptions.length === 0 ? (
          <p className="rounded-md border border-border bg-surface-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
            This return is in terminal status{" "}
            <span className="font-mono font-semibold text-foreground">
              {currentStatus}
            </span>
            . No further merchant state transitions apply.
          </p>
        ) : (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="decisionNote">
                Inspection / Customer Audit Note (visible in history)
              </Label>
              <Textarea
                id="decisionNote"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Verified serial defect photo. Unlocked margin-positive replacement offers or approved full simulated refund."
                disabled={isPending}
              />
            </div>

            <div className="space-y-2">
              {validOptions.map((opt) => (
                <div
                  key={opt.id}
                  className="flex flex-col gap-2 rounded-md border border-border bg-surface-muted/30 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="text-xs font-semibold text-foreground">
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {opt.description}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant={opt.variant}
                    disabled={isPending}
                    onClick={() => submitDecision(opt.id)}
                  >
                    Apply
                  </Button>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
