"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { updateExchangeOrderStatusAction } from "@/features/merchants/actions";
import { formatCents } from "@/lib/utils/money";

export interface MerchantExchangeRow {
  id: string;
  exchangeOrderNumber: string;
  returnRequestId: string;
  returnNumber: string;
  customerName: string;
  customerEmail: string;
  status: string;
  currency: string;
  originalCreditCents: number;
  replacementSubtotalCents: number;
  discountCents: number;
  customerDeltaCents: number;
  isSimulated: boolean;
  createdAt: Date;
  sku: string;
  productTitle: string;
  variantTitle: string;
  quantity: number;
}

function toneForExchangeStatus(status: string): "success" | "accent" | "warning" | "danger" | "neutral" {
  if (status === "fulfilled") return "success";
  if (status === "processing") return "accent";
  if (status === "cancelled") return "danger";
  return "neutral";
}

export function ExchangeOrdersClient({
  exchanges,
}: {
  exchanges: MerchantExchangeRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [banner, setBanner] = React.useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  function advanceStatus(
    exchangeOrderId: string,
    exchangeOrderNumber: string,
    status: "processing" | "fulfilled" | "cancelled"
  ) {
    setBanner(null);
    startTransition(async () => {
      const res = await updateExchangeOrderStatusAction({
        exchangeOrderId,
        status,
        note: `Merchant console updated ${exchangeOrderNumber} fulfillment status to ${status}.`,
      });
      if (res.error) {
        setBanner({ tone: "error", text: res.error });
      } else {
        setBanner({
          tone: "success",
          text: `Updated ${exchangeOrderNumber} status to ${status}.`,
        });
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            Exchange Orders Management
          </h1>
          <p className="text-xs text-muted-foreground">
            Track customer-accepted replacement orders, credit settlements, and fulfillment states.
          </p>
        </div>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {exchanges.length} exchange order{exchanges.length === 1 ? "" : "s"}
        </span>
      </div>

      {banner ? <FormBanner tone={banner.tone} message={banner.text} /> : null}

      <Card>
        <CardHeader>
          <CardTitle>Replacement Queue</CardTitle>
          <CardDescription>
            Every exchange order reserves live stock atomically upon customer acceptance.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {exchanges.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-muted-foreground">
              No exchange orders have been accepted yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted-foreground">
                  <tr>
                    <th className="px-5 py-3 font-medium">Exchange #</th>
                    <th className="px-5 py-3 font-medium">Return</th>
                    <th className="px-5 py-3 font-medium">Customer</th>
                    <th className="px-5 py-3 font-medium">Replacement SKU</th>
                    <th className="px-5 py-3 text-right font-medium">Cust. Delta</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 text-right font-medium">Fulfillment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {exchanges.map((ex) => (
                    <tr key={ex.id} className="hover:bg-surface-muted/40">
                      <td className="px-5 py-3.5 font-mono font-semibold text-foreground">
                        {ex.exchangeOrderNumber}
                      </td>
                      <td className="px-5 py-3.5 font-mono">
                        <Link
                          href={`/merchant/returns/${ex.returnRequestId}`}
                          className="text-accent hover:underline"
                        >
                          {ex.returnNumber}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">
                          {ex.customerName}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {ex.customerEmail}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">
                          {ex.productTitle} (x{ex.quantity})
                        </div>
                        <div className="font-mono text-[11px] text-muted-foreground">
                          {ex.sku} · {ex.variantTitle}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums">
                        {formatCents(ex.customerDeltaCents, ex.currency, {
                          showSign: true,
                        })}
                      </td>
                      <td className="px-5 py-3.5">
                        <Badge tone={toneForExchangeStatus(ex.status)}>
                          {ex.status}
                        </Badge>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {ex.status === "created" ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={isPending}
                              onClick={() =>
                                advanceStatus(ex.id, ex.exchangeOrderNumber, "processing")
                              }
                            >
                              Process
                            </Button>
                          ) : null}
                          {ex.status === "created" || ex.status === "processing" ? (
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={isPending}
                              onClick={() =>
                                advanceStatus(ex.id, ex.exchangeOrderNumber, "fulfilled")
                              }
                            >
                              Fulfill
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
