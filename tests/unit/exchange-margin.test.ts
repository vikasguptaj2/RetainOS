import { describe, expect, it } from "vitest";
import { evaluateExchangeCandidates } from "@/features/exchanges/margin-calculator";

describe("margin-aware exchange engine", () => {
  const basePolicy = {
    minExchangeMarginBps: 1500, // 15%
    maxExchangeDiscountBps: 1500, // 15%
    estimatedHandlingCostCents: 600,
    estimatedReturnShippingCents: 900,
  };

  it("prioritizes compatibility group upgrades and preserves positive margin", () => {
    const offers = evaluateExchangeCandidates({
      source: {
        returnedVariantId: "v-65w",
        returnedProductId: "p-65w",
        returnedCategoryId: "cat-power",
        returnedCompatibilityGroup: "usb-c-power",
        returnedUnitPriceCents: 4900,
        quantity: 1,
        reason: "compatibility",
      },
      policy: basePolicy,
      candidates: [
        {
          variantId: "v-65w",
          productId: "p-65w",
          categoryId: "cat-power",
          sku: "AP-GAN-65-BLK",
          productName: "VoltCore 65W",
          variantTitle: "65W",
          compatibilityGroup: "usb-c-power",
          priceCents: 4900,
          costCents: 1650,
          availableStock: 20,
          averageRating: 4.1,
          imageUrl: "/x.svg",
        },
        {
          variantId: "v-100w",
          productId: "p-100w",
          categoryId: "cat-power",
          sku: "AP-GAN-100-BLK",
          productName: "VoltCore 100W",
          variantTitle: "100W",
          compatibilityGroup: "usb-c-power",
          priceCents: 7900,
          costCents: 2500,
          availableStock: 10,
          averageRating: 4.9,
          imageUrl: "/y.svg",
        },
        {
          variantId: "v-low-margin",
          productId: "p-low",
          categoryId: "cat-power",
          sku: "AP-LOW-MARGIN",
          productName: "Loss Leader Adapter",
          variantTitle: "100W",
          compatibilityGroup: "usb-c-power",
          priceCents: 3000,
          costCents: 2800,
          availableStock: 10,
          averageRating: 4.9,
          imageUrl: "/z.svg",
        },
      ],
    });

    expect(offers).toHaveLength(1);
    expect(offers[0].sku).toBe("AP-GAN-100-BLK");
    expect(offers[0].projectedMarginBps).toBeGreaterThanOrEqual(1500);
    expect(offers[0].netPriceDifferenceCents).toBe(
      offers[0].offeredVariantPriceCents - offers[0].discountCents - 4900
    );
  });

  it("filters out variants without sufficient inventory", () => {
    const offers = evaluateExchangeCandidates({
      source: {
        returnedVariantId: "v-m",
        returnedProductId: "p-knit",
        returnedCategoryId: "cat-apparel",
        returnedCompatibilityGroup: "nordic-knitwear",
        returnedUnitPriceCents: 14500,
        quantity: 2,
        reason: "size_fit",
      },
      policy: basePolicy,
      candidates: [
        {
          variantId: "v-l",
          productId: "p-knit",
          categoryId: "cat-apparel",
          sku: "NT-KNIT-L",
          productName: "Fjord Merino",
          variantTitle: "Large",
          compatibilityGroup: "nordic-knitwear",
          priceCents: 14500,
          costCents: 4900,
          availableStock: 1, // Less than quantity 2!
          averageRating: 5,
          imageUrl: "/k.svg",
        },
      ],
    });

    expect(offers).toHaveLength(0);
  });
});
