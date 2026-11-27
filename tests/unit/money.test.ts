import { describe, expect, it } from "vitest";
import {
  applyBasisPoints,
  calculateMarginBps,
  formatBpsAsPercent,
  formatCents,
} from "@/lib/utils/money";

describe("money utilities", () => {
  it("formats positive, negative, and signed cents accurately", () => {
    expect(formatCents(14900)).toBe("$149.00");
    expect(formatCents(-2500)).toBe("-$25.00");
    expect(formatCents(3000, "USD", { showSign: true })).toBe("+$30.00");
    expect(formatCents(0)).toBe("$0.00");
  });

  it("applies basis points with integer rounding", () => {
    expect(applyBasisPoints(10000, 1500)).toBe(1500); // 15% of $100.00 = $15.00
    expect(applyBasisPoints(4999, 1000)).toBe(500);
  });

  it("computes margin bps safely including zero revenue edge case", () => {
    expect(calculateMarginBps(10000, 4000)).toBe(6000);
    expect(calculateMarginBps(0, 1000)).toBe(-10000);
    expect(formatBpsAsPercent(6076)).toBe("60.8%");
  });
});
