import "server-only";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  exchangeOffers,
  orderItems,
  orders,
  products,
  productVariants,
  resolutionSessions,
  returnItems,
  returnRequests,
  financialEvents,
} from "@/db/schema";

export type AnalyticsWindow = "7d" | "30d" | "90d" | "all";

export interface MerchantDashboardAnalytics {
  window: AnalyticsWindow;
  selectedProductId: string | null;
  productsFilterOptions: Array<{ id: string; name: string }>;
  kpis: {
    totalOrders: number;
    grossOrderVolumeCents: number;
    totalReturnRequests: number;
    returnRateBps: number;
    pendingReturns: number;
    completedReturns: number;
    refundRequestsCount: number;
    simulatedRefundsCents: number;
    exchangesAcceptedCount: number;
    exchangeConversionBps: number;
    troubleshootingResolvedCount: number;
    troubleshootingResolutionBps: number;
    retainedExchangeRevenueCents: number;
    exchangeUpsellCents: number;
    estimatedAvoidedReturnCostCents: number;
    projectedExchangeMarginCents: number;
  };
  reasonDistribution: Array<{
    reason: string;
    label: string;
    count: number;
  }>;
  productPerformance: Array<{
    productId: string;
    productName: string;
    sku: string;
    unitsOrdered: number;
    unitsReturned: number;
    returnRateBps: number;
    topReason: string | null;
  }>;
  dailyRecoverySeries: Array<{
    date: string;
    retainedCents: number;
    refundedCents: number;
    avoidedCostEstimatedCents: number;
  }>;
}

function getWindowStart(window: AnalyticsWindow): Date | null {
  if (window === "all") return null;
  const days = window === "7d" ? 7 : window === "30d" ? 30 : 90;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

export async function getMerchantAnalytics(params: {
  merchantId: string;
  window?: AnalyticsWindow;
  productId?: string;
}): Promise<MerchantDashboardAnalytics> {
  const window = params.window ?? "90d";
  const since = getWindowStart(window);
  const selectedProductId = params.productId?.trim() || null;

  const [productsFilterOptions, productOrderItemLinks, productReturnItemLinks] =
    await Promise.all([
      db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(eq(products.merchantId, params.merchantId))
        .orderBy(products.name),
      selectedProductId
        ? db
            .select({ orderId: orderItems.orderId })
            .from(orderItems)
            .where(
              and(
                eq(orderItems.merchantId, params.merchantId),
                eq(orderItems.productId, selectedProductId)
              )
            )
        : Promise.resolve([]),
      selectedProductId
        ? db
            .select({ returnRequestId: returnItems.returnRequestId })
            .from(returnItems)
            .innerJoin(
              productVariants,
              eq(returnItems.variantId, productVariants.id)
            )
            .where(
              and(
                eq(returnItems.merchantId, params.merchantId),
                eq(productVariants.productId, selectedProductId)
              )
            )
        : Promise.resolve([]),
    ]);

  const matchingOrderIds = selectedProductId
    ? [...new Set(productOrderItemLinks.map((r) => r.orderId))]
    : null;
  const matchingReturnIds = selectedProductId
    ? [...new Set(productReturnItemLinks.map((r) => r.returnRequestId))]
    : null;

  const [orderRows, returnRows, financialRows, acceptedOffers, sessionRows] =
    await Promise.all([
      matchingOrderIds && matchingOrderIds.length === 0
        ? Promise.resolve([])
        : db
            .select({
              id: orders.id,
              totalCents: orders.totalCents,
              placedAt: orders.placedAt,
            })
            .from(orders)
            .where(
              and(
                eq(orders.merchantId, params.merchantId),
                since ? gte(orders.placedAt, since) : undefined,
                matchingOrderIds ? inArray(orders.id, matchingOrderIds) : undefined
              )
            ),
      matchingReturnIds && matchingReturnIds.length === 0
        ? Promise.resolve([])
        : db
            .select({
              id: returnRequests.id,
              status: returnRequests.status,
              primaryReason: returnRequests.primaryReason,
              resolutionOutcome: returnRequests.resolutionOutcome,
              refundAmountCents: returnRequests.refundAmountCents,
              requestedAt: returnRequests.requestedAt,
            })
            .from(returnRequests)
            .where(
              and(
                eq(returnRequests.merchantId, params.merchantId),
                since ? gte(returnRequests.requestedAt, since) : undefined,
                matchingReturnIds
                  ? inArray(returnRequests.id, matchingReturnIds)
                  : undefined
              )
            ),
      selectedProductId && (!matchingReturnIds || matchingReturnIds.length === 0)
        ? Promise.resolve([])
        : db
            .select({
              eventType: financialEvents.eventType,
              amountCents: financialEvents.amountCents,
              occurredAt: financialEvents.occurredAt,
            })
            .from(financialEvents)
            .where(
              and(
                eq(financialEvents.merchantId, params.merchantId),
                since ? gte(financialEvents.occurredAt, since) : undefined,
                matchingReturnIds
                  ? inArray(financialEvents.returnRequestId, matchingReturnIds)
                  : undefined
              )
            )
            .orderBy(financialEvents.occurredAt),
      matchingReturnIds && matchingReturnIds.length === 0
        ? Promise.resolve([])
        : db
            .select({
              projectedMarginCents: exchangeOffers.projectedMarginCents,
            })
            .from(exchangeOffers)
            .where(
              and(
                eq(exchangeOffers.merchantId, params.merchantId),
                eq(exchangeOffers.status, "accepted"),
                since ? gte(exchangeOffers.createdAt, since) : undefined,
                matchingReturnIds
                  ? inArray(exchangeOffers.returnRequestId, matchingReturnIds)
                  : undefined
              )
            ),
      matchingReturnIds && matchingReturnIds.length === 0
        ? Promise.resolve([])
        : db
            .select({
              troubleshootingAttemptCount:
                resolutionSessions.troubleshootingAttemptCount,
              troubleshootingResolved:
                resolutionSessions.troubleshootingResolved,
            })
            .from(resolutionSessions)
            .where(
              and(
                eq(resolutionSessions.merchantId, params.merchantId),
                matchingReturnIds
                  ? inArray(resolutionSessions.returnRequestId, matchingReturnIds)
                  : undefined
              )
            ),
    ]);

  const totalOrders = orderRows.length;
  const grossOrderVolumeCents = orderRows.reduce(
    (sum, o) => sum + o.totalCents,
    0
  );
  const totalReturnRequests = returnRows.length;
  const returnRateBps =
    totalOrders > 0 ? Math.round((totalReturnRequests * 10_000) / totalOrders) : 0;

  const pendingReturns = returnRows.filter(
    (r) =>
      !["COMPLETED", "RESOLVED", "REJECTED", "CANCELLED"].includes(r.status)
  ).length;
  const completedReturns = returnRows.filter((r) =>
    ["COMPLETED", "RESOLVED", "EXCHANGE_ACCEPTED"].includes(r.status)
  ).length;

  const refundRequestsCount = returnRows.filter(
    (r) =>
      r.status === "REFUND_REQUESTED" ||
      r.resolutionOutcome === "refund_issued_simulated"
  ).length;

  const exchangesAcceptedCount = returnRows.filter(
    (r) =>
      r.status === "EXCHANGE_ACCEPTED" ||
      (r.resolutionOutcome?.startsWith("exchanged") ?? false)
  ).length;

  const exchangeConversionBps =
    totalReturnRequests > 0
      ? Math.round((exchangesAcceptedCount * 10_000) / totalReturnRequests)
      : 0;

  const attemptedTroubleshooting = sessionRows.filter(
    (s) => s.troubleshootingAttemptCount > 0 || s.troubleshootingResolved
  );
  const troubleshootingResolvedCount = returnRows.filter(
    (r) =>
      r.status === "RESOLVED" ||
      r.resolutionOutcome === "resolved_via_troubleshooting"
  ).length;
  const troubleshootingResolutionBps =
    attemptedTroubleshooting.length > 0
      ? Math.round(
          (troubleshootingResolvedCount * 10_000) /
            attemptedTroubleshooting.length
        )
      : 0;

  let retainedExchangeRevenueCents = 0;
  let exchangeUpsellCents = 0;
  let simulatedRefundsCents = 0;
  let estimatedAvoidedReturnCostCents = 0;

  const dailyMap = new Map<
    string,
    {
      date: string;
      retainedCents: number;
      refundedCents: number;
      avoidedCostEstimatedCents: number;
    }
  >();

  for (const ev of financialRows) {
    const dayKey = ev.occurredAt.toISOString().slice(0, 10);
    const bucket = dailyMap.get(dayKey) ?? {
      date: dayKey,
      retainedCents: 0,
      refundedCents: 0,
      avoidedCostEstimatedCents: 0,
    };

    if (ev.eventType === "exchange_created_simulated") {
      retainedExchangeRevenueCents += ev.amountCents;
      bucket.retainedCents += ev.amountCents;
    } else if (ev.eventType === "exchange_upsell_captured_simulated") {
      exchangeUpsellCents += ev.amountCents;
      retainedExchangeRevenueCents += ev.amountCents;
      bucket.retainedCents += ev.amountCents;
    } else if (ev.eventType === "refund_issued_simulated") {
      const absRefund = Math.abs(ev.amountCents);
      simulatedRefundsCents += absRefund;
      bucket.refundedCents += absRefund;
    } else if (ev.eventType === "avoided_return_cost_estimated") {
      estimatedAvoidedReturnCostCents += ev.amountCents;
      bucket.avoidedCostEstimatedCents += ev.amountCents;
    }

    dailyMap.set(dayKey, bucket);
  }

  const projectedExchangeMarginCents = acceptedOffers.reduce(
    (sum, o) => sum + o.projectedMarginCents,
    0
  );

  // Reason distribution
  const reasonCounts = new Map<string, number>();
  for (const r of returnRows) {
    reasonCounts.set(r.primaryReason, (reasonCounts.get(r.primaryReason) ?? 0) + 1);
  }
  const reasonDistribution = [...reasonCounts.entries()]
    .map(([reason, count]) => ({
      reason,
      label: reason.replaceAll("_", " "),
      count,
    }))
    .sort((a, b) => b.count - a.count);

  // Product-level performance
  const [orderedByVariant, returnedByVariant] = await Promise.all([
    db
      .select({
        productId: products.id,
        productName: products.name,
        sku: productVariants.sku,
        unitsOrdered: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int`,
      })
      .from(orderItems)
      .innerJoin(products, eq(orderItems.productId, products.id))
      .innerJoin(productVariants, eq(orderItems.variantId, productVariants.id))
      .where(
        and(
          eq(orderItems.merchantId, params.merchantId),
          selectedProductId ? eq(products.id, selectedProductId) : undefined
        )
      )
      .groupBy(products.id, products.name, productVariants.sku),
    db
      .select({
        sku: productVariants.sku,
        reason: returnItems.reason,
        unitsReturned: sql<number>`coalesce(sum(${returnItems.quantity}), 0)::int`,
      })
      .from(returnItems)
      .innerJoin(
        productVariants,
        eq(returnItems.variantId, productVariants.id)
      )
      .where(
        and(
          eq(returnItems.merchantId, params.merchantId),
          selectedProductId
            ? eq(productVariants.productId, selectedProductId)
            : undefined
        )
      )
      .groupBy(productVariants.sku, returnItems.reason),
  ]);

  const returnedMap = new Map<
    string,
    { total: number; topReason: string | null; maxReasonCount: number }
  >();
  for (const row of returnedByVariant) {
    const curr = returnedMap.get(row.sku) ?? {
      total: 0,
      topReason: null,
      maxReasonCount: 0,
    };
    const count = Number(row.unitsReturned);
    curr.total += count;
    if (count > curr.maxReasonCount) {
      curr.maxReasonCount = count;
      curr.topReason = row.reason;
    }
    returnedMap.set(row.sku, curr);
  }

  const productPerformance = orderedByVariant
    .map((row) => {
      const retInfo = returnedMap.get(row.sku);
      const unitsOrdered = Number(row.unitsOrdered);
      const unitsReturned = retInfo?.total ?? 0;
      const skuReturnRateBps =
        unitsOrdered > 0
          ? Math.round((unitsReturned * 10_000) / unitsOrdered)
          : 0;
      return {
        productId: row.productId,
        productName: row.productName,
        sku: row.sku,
        unitsOrdered,
        unitsReturned,
        returnRateBps: skuReturnRateBps,
        topReason: retInfo?.topReason ?? null,
      };
    })
    .sort((a, b) => b.unitsReturned - a.unitsReturned || b.unitsOrdered - a.unitsOrdered);

  return {
    window,
    selectedProductId,
    productsFilterOptions,
    kpis: {
      totalOrders,
      grossOrderVolumeCents,
      totalReturnRequests,
      returnRateBps,
      pendingReturns,
      completedReturns,
      refundRequestsCount,
      simulatedRefundsCents,
      exchangesAcceptedCount,
      exchangeConversionBps,
      troubleshootingResolvedCount,
      troubleshootingResolutionBps,
      retainedExchangeRevenueCents,
      exchangeUpsellCents,
      estimatedAvoidedReturnCostCents,
      projectedExchangeMarginCents,
    },
    reasonDistribution,
    productPerformance,
    dailyRecoverySeries: [...dailyMap.values()].sort((a, b) =>
      a.date.localeCompare(b.date)
    ),
  };
}
