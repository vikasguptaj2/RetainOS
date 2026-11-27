/**
 * Monetary utilities operating strictly on integer minor units (cents) and basis points (1% = 100 bps).
 * Never uses floating-point math for persisted financial values.
 */

export function formatCents(
  amountCents: number,
  currency: string = "USD",
  options?: { showSign?: boolean }
): string {
  const isNegative = amountCents < 0;
  const absCents = Math.abs(Math.trunc(amountCents));
  const major = Math.floor(absCents / 100);
  const minor = absCents % 100;

  const formattedMajor = new Intl.NumberFormat("en-US").format(major);
  const symbol = currency === "USD" ? "$" : `${currency} `;
  const base = `${symbol}${formattedMajor}.${minor.toString().padStart(2, "0")}`;

  if (isNegative) return `-${base}`;
  if (options?.showSign && amountCents > 0) return `+${base}`;
  return base;
}

export function applyBasisPoints(amountCents: number, bps: number): number {
  return Math.round((Math.trunc(amountCents) * Math.trunc(bps)) / 10_000);
}

export function calculateMarginBps(
  revenueCents: number,
  totalCostCents: number
): number {
  if (revenueCents <= 0) return -10_000;
  const profitCents = Math.trunc(revenueCents) - Math.trunc(totalCostCents);
  return Math.round((profitCents * 10_000) / Math.trunc(revenueCents));
}

export function formatBpsAsPercent(bps: number, decimals = 1): string {
  const pct = bps / 100;
  return `${pct.toFixed(decimals)}%`;
}
