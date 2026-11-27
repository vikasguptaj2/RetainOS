"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { FormBanner } from "@/components/shared/state-blocks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import {
  markNotificationReadAction,
  updateMerchantSettingsAction,
} from "@/features/merchants/actions";

export interface MerchantSettingsData {
  storefrontTagline: string;
  supportHours: string;
  maxEvidenceUploadMb: number;
  allowCustomerSelfSkipTroubleshooting: boolean;
  autoEscalateHighValueCents: number;
}

export interface MerchantNotificationRow {
  id: string;
  title: string;
  body: string;
  category: string;
  actionHref: string | null;
  isRead: boolean;
  createdAt: Date;
}

export function MerchantSettingsClient({
  merchantName,
  settings,
  notifications,
}: {
  merchantName: string;
  settings: MerchantSettingsData;
  notifications: MerchantNotificationRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  const [storefrontTagline, setStorefrontTagline] = React.useState(
    settings.storefrontTagline
  );
  const [supportHours, setSupportHours] = React.useState(settings.supportHours);
  const [maxEvidenceUploadMb, setMaxEvidenceUploadMb] = React.useState(
    String(settings.maxEvidenceUploadMb)
  );
  const [allowSkip, setAllowSkip] = React.useState(
    settings.allowCustomerSelfSkipTroubleshooting
  );
  const [highValueDollars, setHighValueDollars] = React.useState(
    (settings.autoEscalateHighValueCents / 100).toFixed(2)
  );

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);

    startTransition(async () => {
      const res = await updateMerchantSettingsAction({
        storefrontTagline,
        supportHours,
        maxEvidenceUploadMb: Math.trunc(Number(maxEvidenceUploadMb)),
        allowCustomerSelfSkipTroubleshooting: allowSkip,
        autoEscalateHighValueCents: Math.round(Number(highValueDollars) * 100),
      });

      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: "Merchant workspace settings saved.",
        });
        router.refresh();
      }
    });
  }

  function handleMarkRead(notificationId?: string) {
    setBanner(null);
    startTransition(async () => {
      const res = await markNotificationReadAction(notificationId);
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        router.refresh();
      }
    });
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          Merchant Account Settings &amp; Alerts
        </h1>
        <p className="text-xs text-muted-foreground">
          Configure operational guardrails for {merchantName} and review tenant notifications.
        </p>
      </div>

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Storefront &amp; Triage Guardrails</CardTitle>
            <CardDescription>
              Enforced server-side during evidence uploads and return intake.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="tagline">Storefront Resolution Tagline</Label>
                <Input
                  id="tagline"
                  value={storefrontTagline}
                  onChange={(e) => setStorefrontTagline(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="hours">Merchant Support Hours</Label>
                <Input
                  id="hours"
                  value={supportHours}
                  onChange={(e) => setSupportHours(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="maxMb">Max Evidence Size (MB)</Label>
                  <Input
                    id="maxMb"
                    type="number"
                    min="1"
                    max="50"
                    value={maxEvidenceUploadMb}
                    onChange={(e) => setMaxEvidenceUploadMb(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="highVal">High-Value Escalation ($)</Label>
                  <Input
                    id="highVal"
                    type="number"
                    step="1"
                    min="10"
                    value={highValueDollars}
                    onChange={(e) => setHighValueDollars(e.target.value)}
                    required
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowSkip}
                  onChange={(e) => setAllowSkip(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-accent"
                />
                <span>
                  Allow customers to skip troubleshooting directly to exchange/refund options
                </span>
              </label>

              <Button type="submit" disabled={isPending}>
                {isPending ? "Saving..." : "Save Settings"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-accent" />
                Notifications ({unreadCount} unread)
              </CardTitle>
              <CardDescription>
                Operational alerts for exchanges, refunds, and manual reviews.
              </CardDescription>
            </div>
            {unreadCount > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={isPending}
                onClick={() => handleMarkRead()}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </Button>
            ) : null}
          </CardHeader>
          <CardContent className="divide-y divide-border p-0">
            {notifications.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-muted-foreground">
                No notifications yet. Customer exchanges and escalations will trigger alerts here.
              </div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`px-5 py-3.5 space-y-1 text-xs ${
                    n.isRead ? "opacity-75" : "bg-surface-muted/30"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{n.title}</span>
                    <Badge tone={n.isRead ? "neutral" : "warning"}>
                      {n.category}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">{n.body}</p>
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <span className="font-mono text-muted-foreground">
                      {new Date(n.createdAt).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <div className="flex items-center gap-3">
                      {n.actionHref ? (
                        <Link
                          href={n.actionHref}
                          className="font-medium text-accent hover:underline"
                        >
                          Open →
                        </Link>
                      ) : null}
                      {!n.isRead ? (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(n.id)}
                          className="font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          Dismiss
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
