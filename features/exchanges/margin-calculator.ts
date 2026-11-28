import { applyBasisPoints, calculateMarginBps } from "@/lib/utils/money";
import type { ReturnReason } from "@/features/returns/state-machine";

export interface ExchangeCandidateInput {
  variantId: string;
  productId: string;
  categoryId: string;
  sku: string;
  productName: string;
  variantTitle: string;
  compatibilityGroup: string | null;
  priceCents: number;
  costCents: number;
  availableStock: number;
  averageRating: number | null;
  imageUrl: string;
}

export interface ExchangeSourceContext {
  returnedVariantId: string;
  returnedProductId: string;
  returnedCategoryId: string;
  returnedCompatibilityGroup: string | null;
  returnedUnitPriceCents: number;
  quantity: number;
  reason: ReturnReason;
}

export interface ExchangePolicyBounds {
  minExchangeMarginBps: number;
  maxExchangeDiscountBps: number;
  estimatedHandlingCostCents: number;
  estimatedReturnShippingCents: number;
}

export interface EvaluatedExchangeOffer {
  variantId: string;
  productId: string;
  sku: string;
  productName: string;
  variantTitle: string;
  imageUrl: string;
  availableStock: number;
  offerRank: number;
  offerReason: string;
  originalItemValueCents: number;
  offeredVariantPriceCents: number;
  discountCents: number;
  netPriceDifferenceCents: number;
  estimatedReplacementCostCents: number;
  estimatedFulfillmentCostCents: number;
  projectedMarginCents: number;
  projectedMarginBps: number;
  relevanceScore: number;
}

/**
 * Deterministic margin-aware exchange evaluation.
 * Enforces inventory availability, compatibility/category relevance, max discount ceiling,
 * and minimum margin floors using integer minor units (cents) and basis points.
 */
export function evaluateExchangeCandidates(params: {
  source: ExchangeSourceContext;
  candidates: ExchangeCandidateInput[];
  policy: ExchangePolicyBounds;
  maxOffers?: number;
  preferredMaxDeltaCents?: number | null;
}): EvaluatedExchangeOffer[] {
  const { source, candidates, policy } = params;
  const maxOffers = params.maxOffers ?? 4;
  const originalItemValueCents =
    source.returnedUnitPriceCents * source.quantity;

  // Fulfillment cost reflects outbound handling + proportional replacement shipping
  const estimatedFulfillmentCostCents =
    policy.estimatedHandlingCostCents +
    Math.round(policy.estimatedReturnShippingCents / 2);
  const allowsIdenticalReplacement = [
    "damaged",
    "defective",
    "wrong_item",
  ].includes(source.reason);

  const scored: EvaluatedExchangeOffer[] = [];

  for (const candidate of candidates) {
    const isSameVariant = candidate.variantId === source.returnedVariantId;
    if (isSameVariant && !allowsIdenticalReplacement) continue;
    if (candidate.availableStock < source.quantity) continue;

    const sameProduct = candidate.productId === source.returnedProductId;
    const sameCompatGroup =
      Boolean(source.returnedCompatibilityGroup) &&
      candidate.compatibilityGroup === source.returnedCompatibilityGroup;
    const sameCategory = candidate.categoryId === source.returnedCategoryId;
    const hasConflictingCompatGroups =
      Boolean(source.returnedCompatibilityGroup) &&
      Boolean(candidate.compatibilityGroup) &&
      candidate.compatibilityGroup !== source.returnedCompatibilityGroup;

    // Require product match, matching compatibility group, or category alignment without conflicting technical groups
    if (!sameProduct && !sameCompatGroup && !sameCategory) continue;
    if (!sameProduct && !sameCompatGroup && hasConflictingCompatGroups) continue;

    const offeredVariantPriceCents = candidate.priceCents * source.quantity;
    const estimatedReplacementCostCents = candidate.costCents * source.quantity;

    // Offer a modest retention discount on compatibility/fit upgrades only when margin remains healthy
    let discountCents = 0;
    const maxAllowedDiscount = applyBasisPoints(
      offeredVariantPriceCents,
      policy.maxExchangeDiscountBps
    );

    if (
      offeredVariantPriceCents > originalItemValueCents &&
      (source.reason === "compatibility" ||
        source.reason === "size_fit" ||
        source.reason === "not_as_expected")
    ) {
      const targetIncentive = applyBasisPoints(offeredVariantPriceCents, 500); // 5% swap incentive
      discountCents = Math.min(targetIncentive, maxAllowedDiscount);
    }

    // Clamp discount if needed to preserve minimum margin floor
    const totalCostCents =
      estimatedReplacementCostCents + estimatedFulfillmentCostCents;
    let effectiveRevenueCents = offeredVariantPriceCents - discountCents;
    let projectedMarginBps = calculateMarginBps(
      effectiveRevenueCents,
      totalCostCents
    );

    if (projectedMarginBps < policy.minExchangeMarginBps && discountCents > 0) {
      discountCents = 0;
      effectiveRevenueCents = offeredVariantPriceCents;
      projectedMarginBps = calculateMarginBps(
        effectiveRevenueCents,
        totalCostCents
      );
    }

    if (projectedMarginBps < policy.minExchangeMarginBps) {
      continue;
    }

    const projectedMarginCents = effectiveRevenueCents - totalCostCents;
    const netPriceDifferenceCents =
      effectiveRevenueCents - originalItemValueCents;

    let relevanceScore = 10;
    let offerReason = `In-stock alternative in the same category`;

    if (isSameVariant) {
      relevanceScore += 75;
      offerReason =
        netPriceDifferenceCents === 0
          ? `Exact identical-SKU replacement ($0.00 difference)`
          : `Identical-SKU replacement (${candidate.variantTitle})`;
    } else if (sameProduct) {
      relevanceScore += source.reason === "size_fit" ? 65 : 50;
      offerReason =
        source.reason === "size_fit"
          ? `Direct variant/size match (${candidate.variantTitle}) ready to ship`
          : `Alternative option of the same product (${candidate.variantTitle})`;
    } else if (sameCompatGroup) {
      relevanceScore +=
        source.reason === "compatibility" || source.reason === "not_working"
          ? 60
          : 45;
      offerReason =
        offeredVariantPriceCents > originalItemValueCents
          ? `Compatible higher-spec upgrade in the same hardware family`
          : `Compatible alternative in the same product family`;
    } else if (sameCategory) {
      relevanceScore += 20;
    }

    if (candidate.averageRating && candidate.averageRating >= 4.5) {
      relevanceScore += 10;
    }
    if (netPriceDifferenceCents === 0) {
      relevanceScore += 8;
    }
    if (typeof params.preferredMaxDeltaCents === "number") {
      relevanceScore +=
        netPriceDifferenceCents <= params.preferredMaxDeltaCents ? 15 : -10;
    }

    scored.push({
      variantId: candidate.variantId,
      productId: candidate.productId,
      sku: candidate.sku,
      productName: candidate.productName,
      variantTitle: candidate.variantTitle,
      imageUrl: candidate.imageUrl,
      availableStock: candidate.availableStock,
      offerRank: 0,
      offerReason,
      originalItemValueCents,
      offeredVariantPriceCents,
      discountCents,
      netPriceDifferenceCents,
      estimatedReplacementCostCents,
      estimatedFulfillmentCostCents,
      projectedMarginCents,
      projectedMarginBps,
      relevanceScore,
    });
  }

  scored.sort((a, b) => {
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    return b.projectedMarginCents - a.projectedMarginCents;
  });

  return scored.slice(0, maxOffers).map((offer, idx) => ({
    ...offer,
    offerRank: idx + 1,
  }));
}
