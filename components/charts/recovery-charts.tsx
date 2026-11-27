"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCents } from "@/lib/utils/money";

export interface DailyRecoveryDatum {
  date: string;
  retainedCents: number;
  refundedCents: number;
  avoidedCostEstimatedCents: number;
}

export interface ReasonDistributionDatum {
  reason: string;
  label: string;
  count: number;
}

interface ChartTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
}

function RecoveryTooltip({
  active,
  payload,
  label,
  currency,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string;
  currency: string;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs">
      <p className="font-mono font-medium text-foreground">{label}</p>
      <div className="mt-1.5 space-y-1">
        {payload.map((entry) => (
          <div
            key={String(entry.dataKey ?? entry.name)}
            className="flex items-center justify-between gap-4"
          >
            <span className="text-muted-foreground">{entry.name}</span>
            <span className="font-mono font-medium text-foreground tabular-nums">
              {formatCents(Number(entry.value ?? 0), currency)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function CountTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: ChartTooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs">
      <p className="font-medium capitalize text-foreground">{label}</p>
      <p className="mt-1 font-mono text-foreground tabular-nums">
        {Number(payload[0]?.value ?? 0)} return requests
      </p>
    </div>
  );
}

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function RecoveryVsRefundChart({
  data,
  currency = "USD",
}: {
  data: DailyRecoveryDatum[];
  currency?: string;
}) {
  const mounted = useIsHydrated();

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-border bg-surface-muted/40 text-xs text-muted-foreground">
        No daily financial ledger events recorded in this date window yet.
      </div>
    );
  }

  if (!mounted) {
    return <div className="h-64 w-full rounded-md bg-surface-muted/40" />;
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="#e4e4e7" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: "#52525b" }}
            tickLine={false}
            axisLine={{ stroke: "#e4e4e7" }}
          />
          <YAxis
            tick={{ fontSize: 11, fill: "#52525b" }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v) => `$${Math.round(Number(v) / 100)}`}
          />
          <Tooltip
            content={<RecoveryTooltip currency={currency} />}
            cursor={{ fill: "#f4f3ef" }}
          />
          <Bar
            dataKey="retainedCents"
            name="Retained (Simulated Exchange)"
            fill="#0f766e"
            radius={[3, 3, 0, 0]}
          />
          <Bar
            dataKey="avoidedCostEstimatedCents"
            name="Est. Avoided Cost"
            fill="#0d9488"
            radius={[3, 3, 0, 0]}
          />
          <Bar
            dataKey="refundedCents"
            name="Refunded (Simulated)"
            fill="#be123c"
            radius={[3, 3, 0, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function ReturnReasonsChart({
  data,
}: {
  data: ReasonDistributionDatum[];
}) {
  const mounted = useIsHydrated();

  if (data.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-md border border-dashed border-border bg-surface-muted/40 text-xs text-muted-foreground">
        No return requests submitted in this window yet.
      </div>
    );
  }

  if (!mounted) {
    return <div className="h-64 w-full rounded-md bg-surface-muted/40" />;
  }

  return (
    <div className="h-64 w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          layout="vertical"
          margin={{ top: 4, right: 16, left: 20, bottom: 4 }}
        >
          <CartesianGrid stroke="#e4e4e7" strokeDasharray="3 3" horizontal={false} />
          <XAxis
            type="number"
            allowDecimals={false}
            tick={{ fontSize: 11, fill: "#52525b" }}
            tickLine={false}
            axisLine={{ stroke: "#e4e4e7" }}
          />
          <YAxis
            type="category"
            dataKey="label"
            width={110}
            tick={{ fontSize: 11, fill: "#111827" }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip content={<CountTooltip />} cursor={{ fill: "#f4f3ef" }} />
          <Bar
            dataKey="count"
            name="Returns"
            fill="#18181b"
            radius={[0, 3, 3, 0]}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
