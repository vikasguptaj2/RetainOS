"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { initiateReturnAction } from "@/features/returns/actions";
import { FormBanner } from "@/components/shared/state-blocks";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label, Select, Textarea } from "@/components/ui/input";
import { formatCents } from "@/lib/utils/money";

const RETURN_REASONS = [
  { value: "not_working", label: "Product not working (try troubleshooting first)" },
  { value: "compatibility", label: "Compatibility issue (connector, wattage, mount)" },
  { value: "size_fit", label: "Size or fit issue" },
  { value: "damaged", label: "Damaged item / transit damage (photo evidence requested)" },
  { value: "defective", label: "Defective hardware (photo evidence requested)" },
  { value: "wrong_item", label: "Wrong item received (photo evidence requested)" },
  { value: "not_as_expected", label: "Product not as expected" },
  { value: "changed_mind", label: "Changed mind" },
  { value: "other", label: "Other" },
] as const;

type ReasonValue = (typeof RETURN_REASONS)[number]["value"];

export function ReturnInitClient({
  orderId,
  orderNumber,
  currency,
  items,
}: {
  orderId: string;
  orderNumber: string;
  currency: string;
  items: Array<{
    id: string;
    productTitleSnapshot: string;
    variantTitleSnapshot: string;
    skuSnapshot: string;
    quantity: number;
    unitPriceCents: number;
  }>;
}) {
  const router = useRouter();
  const [selectedItemId, setSelectedItemId] = useState(items[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState<ReasonValue>("not_working");
  const [customerNote, setCustomerNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`
  );

  const selectedItem = items.find((i) => i.id === selectedItemId) ?? items[0];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedItem) return;
    setSubmitting(true);
    setError(null);

    const res = await initiateReturnAction({
      orderId,
      items: [
        {
          orderItemId: selectedItem.id,
          quantity,
          reason,
        },
      ],
      primaryReason: reason,
      customerNote,
      idempotencyKey,
    });

    if (res.error || !res.returnRequestId) {
      setError(res.error ?? "Unable to initiate return.");
      setSubmitting(false);
      return;
    }

    router.push(`/returns/${res.returnRequestId}`);
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="text-base">
          Initiate Return / Guided Resolution ({orderNumber})
        </CardTitle>
        <CardDescription>
          Tell us what happened so RetainOS can check warranty eligibility, offer quick manual troubleshooting, or compute in-stock exchanges.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? <FormBanner tone="error" message={error} /> : null}

          <div className="space-y-1.5">
            <Label htmlFor="orderItem">Item to resolve</Label>
            <Select
              id="orderItem"
              value={selectedItemId}
              onChange={(e) => {
                setSelectedItemId(e.target.value);
                setQuantity(1);
              }}
            >
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.productTitleSnapshot} — {item.variantTitleSnapshot} ({item.skuSnapshot}) ·{" "}
                  {formatCents(item.unitPriceCents, currency)} × {item.quantity}
                </option>
              ))}
            </Select>
          </div>

          {selectedItem && selectedItem.quantity > 1 ? (
            <div className="space-y-1.5">
              <Label htmlFor="quantity">Return quantity</Label>
              <Select
                id="quantity"
                value={String(quantity)}
                onChange={(e) => setQuantity(Number(e.target.value))}
              >
                {Array.from({ length: selectedItem.quantity }).map((_, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {idx + 1}
                  </option>
                ))}
              </Select>
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="reason">Primary reason</Label>
            <Select
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value as ReasonValue)}
            >
              {RETURN_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="customerNote">Describe what happened</Label>
            <Textarea
              id="customerNote"
              required
              minLength={5}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              placeholder="Example: Right earbud won't charge in case, or 65W charger shows slow charging on my 16-inch laptop..."
            />
          </div>

          {submitting ? (
            <div className="rounded-md border border-accent/25 bg-accent-soft/40 px-3.5 py-2.5 text-xs text-foreground">
              Checking return eligibility, reviewing policy rules, and preparing your resolution workspace...
            </div>
          ) : null}

          <Button type="submit" size="lg" disabled={submitting} className="w-full">
            <RotateCcw className="h-4 w-4" />
            {submitting
              ? "Checking Return Eligibility & Preparing Steps..."
              : "Continue to Resolution Workspace"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
