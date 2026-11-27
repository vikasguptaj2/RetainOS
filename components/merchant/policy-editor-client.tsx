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
import { Input, Label } from "@/components/ui/input";
import { updatePolicyAction } from "@/features/merchants/actions";
import { returnReasonValues } from "@/lib/validation/returns";

export interface ReturnPolicyData {
  id: string;
  name: string;
  returnWindowDays: number;
  enableTroubleshooting: boolean;
  maxTroubleshootingAttempts: number;
  minExchangeMarginBps: number;
  maxExchangeDiscountBps: number;
  estimatedReturnShippingCents: number;
  estimatedHandlingCostCents: number;
  restockingFeeBps: number;
  requireEvidenceForReasonsJson: string[];
}

export function PolicyEditorClient({
  policy,
}: {
  policy: ReturnPolicyData;
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const [returnWindowDays, setReturnWindowDays] = React.useState(
    String(policy.returnWindowDays)
  );
  const [enableTroubleshooting, setEnableTroubleshooting] = React.useState(
    policy.enableTroubleshooting
  );
  const [maxTroubleshootingAttempts, setMaxTroubleshootingAttempts] =
    React.useState(String(policy.maxTroubleshootingAttempts));
  const [minExchangeMarginPct, setMinExchangeMarginPct] = React.useState(
    (policy.minExchangeMarginBps / 100).toFixed(1)
  );
  const [maxExchangeDiscountPct, setMaxExchangeDiscountPct] = React.useState(
    (policy.maxExchangeDiscountBps / 100).toFixed(1)
  );
  const [shippingDollars, setShippingDollars] = React.useState(
    (policy.estimatedReturnShippingCents / 100).toFixed(2)
  );
  const [handlingDollars, setHandlingDollars] = React.useState(
    (policy.estimatedHandlingCostCents / 100).toFixed(2)
  );
  const [restockingPct, setRestockingPct] = React.useState(
    (policy.restockingFeeBps / 100).toFixed(1)
  );
  const [requireEvidenceReasons, setRequireEvidenceReasons] = React.useState<
    string[]
  >(policy.requireEvidenceForReasonsJson);

  function toggleReason(reason: string) {
    setRequireEvidenceReasons((prev) =>
      prev.includes(reason)
        ? prev.filter((r) => r !== reason)
        : [...prev, reason]
    );
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);

    startTransition(async () => {
      const res = await updatePolicyAction({
        returnWindowDays: Math.trunc(Number(returnWindowDays)),
        enableTroubleshooting,
        maxTroubleshootingAttempts: Math.trunc(Number(maxTroubleshootingAttempts)),
        minExchangeMarginBps: Math.round(Number(minExchangeMarginPct) * 100),
        maxExchangeDiscountBps: Math.round(Number(maxExchangeDiscountPct) * 100),
        estimatedReturnShippingCents: Math.round(Number(shippingDollars) * 100),
        estimatedHandlingCostCents: Math.round(Number(handlingDollars) * 100),
        restockingFeeBps: Math.round(Number(restockingPct) * 100),
        requireEvidenceForReasons: requireEvidenceReasons,
      });

      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Saved merchant return policy (${policy.name}). Future eligibility checks, margin filters, and estimated logistics savings will use these thresholds.`,
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Return Policy &amp; Margin Rules
        </h1>
        <p className="text-xs text-muted-foreground">
          Configure eligibility windows, required photo evidence rules, troubleshooting thresholds, and exchange margin guardrails.
        </p>
      </div>

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Eligibility &amp; Troubleshooting</CardTitle>
              <CardDescription>
                Active policy: {policy.name}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="retWindow">Return Window (Days from delivery)</Label>
                <Input
                  id="retWindow"
                  type="number"
                  min="1"
                  max="365"
                  value={returnWindowDays}
                  onChange={(e) => setReturnWindowDays(e.target.value)}
                  required
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  id="enableTs"
                  type="checkbox"
                  checked={enableTroubleshooting}
                  onChange={(e) => setEnableTroubleshooting(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-accent"
                />
                <Label htmlFor="enableTs">
                  Offer guided troubleshooting before exchange/refund for setup &amp; compatibility issues
                </Label>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="maxTs">Max Troubleshooting Attempts (1–3)</Label>
                <Input
                  id="maxTs"
                  type="number"
                  min="1"
                  max="3"
                  value={maxTroubleshootingAttempts}
                  onChange={(e) => setMaxTroubleshootingAttempts(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-2 pt-1">
                <Label>Reasons Requiring Photo Evidence Before Resolution</Label>
                <div className="grid grid-cols-2 gap-2">
                  {returnReasonValues.map((reason) => (
                    <label
                      key={reason}
                      className="flex items-center gap-2 rounded-md border border-border bg-surface-muted/40 px-2.5 py-1.5 text-xs capitalize cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={requireEvidenceReasons.includes(reason)}
                        onChange={() => toggleReason(reason)}
                        className="h-3.5 w-3.5 accent-accent"
                      />
                      <span>{reason.replaceAll("_", " ")}</span>
                    </label>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Margin Guardrails &amp; Logistics Estimates</CardTitle>
              <CardDescription>
                All rates are stored deterministically in basis points and cents.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="minMargin">Min Exchange Margin (%)</Label>
                  <Input
                    id="minMargin"
                    type="number"
                    step="0.5"
                    min="0"
                    max="80"
                    value={minExchangeMarginPct}
                    onChange={(e) => setMinExchangeMarginPct(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="maxDisc">Max Retention Incentive (%)</Label>
                  <Input
                    id="maxDisc"
                    type="number"
                    step="0.5"
                    min="0"
                    max="50"
                    value={maxExchangeDiscountPct}
                    onChange={(e) => setMaxExchangeDiscountPct(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="estShip">Est. Return Shipping ($)</Label>
                  <Input
                    id="estShip"
                    type="number"
                    step="0.50"
                    min="0"
                    max="500"
                    value={shippingDollars}
                    onChange={(e) => setShippingDollars(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="estHandle">Est. Inspection &amp; Handling ($)</Label>
                  <Input
                    id="estHandle"
                    type="number"
                    step="0.50"
                    min="0"
                    max="500"
                    value={handlingDollars}
                    onChange={(e) => setHandlingDollars(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="restockFee">
                  Restocking Fee for Non-Defect Refunds (%) — waived on damaged/defective/wrong item
                </Label>
                <Input
                  id="restockFee"
                  type="number"
                  step="0.5"
                  min="0"
                  max="30"
                  value={restockingPct}
                  onChange={(e) => setRestockingPct(e.target.value)}
                  required
                />
              </div>

              <div className="rounded-md border border-border bg-surface-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
                Exchange offers whose projected net margin falls below{" "}
                <span className="font-mono font-semibold text-foreground">
                  {minExchangeMarginPct}%
                </span>{" "}
                are automatically suppressed before customer presentation.
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={isPending} size="lg">
            {isPending ? "Saving Policy..." : "Save Return Policy"}
          </Button>
        </div>
      </form>
    </div>
  );
}
