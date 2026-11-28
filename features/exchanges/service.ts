import "server-only";
import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  exchangeOffers,
  exchangeOrderItems,
  exchangeOrders,
  exchangeStatusHistory,
  financialEvents,
  inventory,
  inventoryMovements,
  merchantMembers,
  notifications,
  productImages,
  productReviews,
  products,
  productVariants,
  resolutionMessages,
  resolutionSessions,
  returnItems,
  returnPolicies,
  returnRequests,
  returnStatusHistory,
} from "@/db/schema";
import { runExchangeRecommendationEngine } from "@/ai/engines/exchange-negotiation";
import {
  assertValidReturnTransition,
  type ReturnReason,
  type ReturnStatus,
} from "@/features/returns/state-machine";
import type { AuthenticatedViewer } from "@/lib/auth/session";
import { applyBasisPoints, calculateMarginBps } from "@/lib/utils/money";
import { AppError } from "@/lib/utils/errors";
import {
  acceptExchangeOfferSchema,
  requestRefundSchema,
} from "@/lib/validation/returns";

export async function generateExchangeOffersForReturn(params: {
  returnRequestId: string;
  merchantId: string;
  sessionId: string;
}) {
  const [ret] = await db
    .select()
    .from(returnRequests)
    .where(
      and(
        eq(returnRequests.id, params.returnRequestId),
        eq(returnRequests.merchantId, params.merchantId)
      )
    )
    .limit(1);

  if (!ret) {
    throw new AppError("NOT_FOUND", "Return request not found.");
  }
  if (
    ["COMPLETED", "REJECTED", "CANCELLED", "RESOLVED", "EXCHANGE_ACCEPTED"].includes(
      ret.status
    )
  ) {
    return [];
  }

  const [retItem] = await db
    .select({
      returnItemId: returnItems.id,
      quantity: returnItems.quantity,
      reason: returnItems.reason,
      unitPriceCents: returnItems.unitPriceCents,
      variantId: productVariants.id,
      productId: products.id,
      categoryId: products.categoryId,
      compatibilityGroup: productVariants.compatibilityGroup,
    })
    .from(returnItems)
    .innerJoin(
      productVariants,
      eq(returnItems.variantId, productVariants.id)
    )
    .innerJoin(products, eq(productVariants.productId, products.id))
    .where(eq(returnItems.returnRequestId, ret.id))
    .limit(1);

  if (!retItem) {
    return [];
  }

  const [policy] = await db
    .select()
    .from(returnPolicies)
    .where(
      and(
        eq(returnPolicies.merchantId, ret.merchantId),
        eq(returnPolicies.isDefault, true)
      )
    )
    .limit(1);

  const policyBounds = {
    minExchangeMarginBps: policy?.minExchangeMarginBps ?? 1500,
    maxExchangeDiscountBps: policy?.maxExchangeDiscountBps ?? 1500,
    estimatedHandlingCostCents: policy?.estimatedHandlingCostCents ?? 600,
    estimatedReturnShippingCents: policy?.estimatedReturnShippingCents ?? 900,
  };

  // Check if active pending offers already exist
  const existingPending = await db
    .select()
    .from(exchangeOffers)
    .where(
      and(
        eq(exchangeOffers.returnRequestId, ret.id),
        eq(exchangeOffers.status, "pending")
      )
    );

  if (existingPending.length > 0) {
    return existingPending;
  }

  const [variantRows, imageRows, reviewStats] = await Promise.all([
    db
      .select({
        variantId: productVariants.id,
        productId: products.id,
        categoryId: products.categoryId,
        sku: productVariants.sku,
        productName: products.name,
        variantTitle: productVariants.title,
        compatibilityGroup: productVariants.compatibilityGroup,
        priceCents: productVariants.priceCents,
        costCents: productVariants.costCents,
        quantityOnHand: inventory.quantityOnHand,
        quantityReserved: inventory.quantityReserved,
      })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.id))
      .innerJoin(inventory, eq(inventory.variantId, productVariants.id))
      .where(
        and(
          eq(productVariants.merchantId, ret.merchantId),
          eq(productVariants.isActive, true),
          eq(products.isActive, true)
        )
      ),
    db
      .select({
        productId: productImages.productId,
        url: productImages.url,
        isPrimary: productImages.isPrimary,
      })
      .from(productImages)
      .where(eq(productImages.merchantId, ret.merchantId)),
    db
      .select({
        productId: productReviews.productId,
        avgRating: sql<number>`round(avg(${productReviews.rating})::numeric, 1)::float`,
      })
      .from(productReviews)
      .where(eq(productReviews.merchantId, ret.merchantId))
      .groupBy(productReviews.productId),
  ]);

  const imageMap = new Map<string, string>();
  for (const img of imageRows) {
    if (!imageMap.has(img.productId) || img.isPrimary) {
      imageMap.set(img.productId, img.url);
    }
  }

  const ratingMap = new Map<string, number>();
  for (const r of reviewStats) {
    ratingMap.set(r.productId, Number(r.avgRating));
  }

  const candidates = variantRows.map((row) => ({
    variantId: row.variantId,
    productId: row.productId,
    categoryId: row.categoryId,
    sku: row.sku,
    productName: row.productName,
    variantTitle: row.variantTitle,
    compatibilityGroup: row.compatibilityGroup,
    priceCents: row.priceCents,
    costCents: row.costCents,
    availableStock: Math.max(0, row.quantityOnHand - row.quantityReserved),
    averageRating: ratingMap.get(row.productId) ?? null,
    imageUrl: imageMap.get(row.productId) ?? "/images/products/pulsebuds-pro.svg",
  }));

  const {
    sessionId: aiSessionId,
    offers: evaluated,
    guidanceSummary,
    executionMeta,
  } = await runExchangeRecommendationEngine({
    merchantId: ret.merchantId,
    returnRequestId: ret.id,
    customerId: ret.customerId,
    customerNote: ret.customerNote,
    source: {
      returnedVariantId: retItem.variantId,
      returnedProductId: retItem.productId,
      returnedCategoryId: retItem.categoryId,
      returnedCompatibilityGroup: retItem.compatibilityGroup,
      returnedUnitPriceCents: retItem.unitPriceCents,
      quantity: retItem.quantity,
      reason: retItem.reason as ReturnReason,
    },
    candidates,
    policy: policyBounds,
  });

  if (evaluated.length === 0) {
    return [];
  }

  const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const inserted = await db
    .insert(exchangeOffers)
    .values(
      evaluated.map((offer) => ({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        sessionId: params.sessionId,
        returnItemId: retItem.returnItemId,
        offeredVariantId: offer.variantId,
        offerRank: offer.offerRank,
        offerReason: offer.offerReason,
        originalItemValueCents: offer.originalItemValueCents,
        offeredVariantPriceCents: offer.offeredVariantPriceCents,
        discountCents: offer.discountCents,
        netPriceDifferenceCents: offer.netPriceDifferenceCents,
        estimatedReplacementCostCents: offer.estimatedReplacementCostCents,
        estimatedFulfillmentCostCents: offer.estimatedFulfillmentCostCents,
        projectedMarginCents: offer.projectedMarginCents,
        projectedMarginBps: offer.projectedMarginBps,
        currency: ret.currency,
        status: "pending" as const,
        expiresAt,
      }))
    )
    .returning();

  await db.insert(resolutionMessages).values({
    merchantId: ret.merchantId,
    sessionId: params.sessionId,
    senderType: "system",
    content: guidanceSummary,
    structuredPayloadJson: {
      aiSessionId,
      executionMode: executionMeta.executionMode,
      executedProvider: executionMeta.executedProvider,
      executedModelId: executionMeta.executedModelId,
      fallbackReasons: executionMeta.fallbackReasons,
      offerCount: inserted.length,
    },
  });

  return inserted;
}

/**
 * Atomically accepts an exchange offer (10-step transactional workflow):
 * validates return state & ownership, checks offer expiry, decrements stock
 * conditionally, creates exchange order + movements + financial events + audit log.
 */
export async function acceptExchangeOfferAtomic(
  viewer: AuthenticatedViewer,
  rawInput: unknown
) {
  const parsed = acceptExchangeOfferSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid exchange acceptance request."
    );
  }

  const { returnRequestId, exchangeOfferId, idempotencyKey } = parsed.data;
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);

  return db.transaction(async (tx) => {
    // Serialize exchange / refund / merchant mutations on the return row
    await tx.execute(
      sql`select id from public.return_requests where id = ${returnRequestId} for update`
    );

    const [ret] = await tx
      .select()
      .from(returnRequests)
      .where(eq(returnRequests.id, returnRequestId))
      .limit(1);

    if (!ret || !customerIds.includes(ret.customerId)) {
      throw new AppError("NOT_FOUND", "Return request not found.");
    }

    // Scoped idempotent replay check (merchant + customer + return)
    const [existingExchangeOrder] = await tx
      .select()
      .from(exchangeOrders)
      .where(
        and(
          eq(exchangeOrders.merchantId, ret.merchantId),
          eq(exchangeOrders.customerId, ret.customerId),
          eq(exchangeOrders.idempotencyKey, idempotencyKey)
        )
      )
      .limit(1);

    if (existingExchangeOrder) {
      if (existingExchangeOrder.returnRequestId !== ret.id) {
        throw new AppError(
          "CONFLICT",
          "Idempotency key has already been used for another return exchange."
        );
      }
      return existingExchangeOrder;
    }

    // Prevent duplicate exchanges or refund/exchange coexistence
    const [alreadyExchanged] = await tx
      .select({ id: exchangeOrders.id })
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1);

    if (alreadyExchanged) {
      throw new AppError(
        "CONFLICT",
        "An exchange order has already been completed for this return."
      );
    }

    const [existingRefund] = await tx
      .select({ id: financialEvents.id })
      .from(financialEvents)
      .where(
        and(
          eq(financialEvents.returnRequestId, ret.id),
          eq(financialEvents.eventType, "refund_issued_simulated")
        )
      )
      .limit(1);

    if (existingRefund || ret.resolutionOutcome?.startsWith("refund")) {
      throw new AppError(
        "CONFLICT",
        "Cannot create an exchange after a refund has already been requested or issued."
      );
    }

    assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_ACCEPTED");

    const [offer] = await tx
      .select()
      .from(exchangeOffers)
      .where(
        and(
          eq(exchangeOffers.id, exchangeOfferId),
          eq(exchangeOffers.returnRequestId, ret.id),
          eq(exchangeOffers.merchantId, ret.merchantId)
        )
      )
      .limit(1);

    if (!offer) {
      throw new AppError("NOT_FOUND", "Exchange offer not found.");
    }
    if (offer.status !== "pending") {
      throw new AppError(
        "CONFLICT",
        `This exchange offer is already ${offer.status}.`
      );
    }
    if (offer.expiresAt <= new Date()) {
      await tx
        .update(exchangeOffers)
        .set({ status: "expired" })
        .where(eq(exchangeOffers.id, offer.id));
      throw new AppError(
        "CONFLICT",
        "This exchange offer has expired. Please refresh exchange options."
      );
    }

    const [retItem] = await tx
      .select()
      .from(returnItems)
      .where(eq(returnItems.id, offer.returnItemId))
      .limit(1);

    const [variantInfo] = await tx
      .select({
        variantId: productVariants.id,
        sku: productVariants.sku,
        variantTitle: productVariants.title,
        productTitle: products.name,
        priceCents: productVariants.priceCents,
        costCents: productVariants.costCents,
        variantIsActive: productVariants.isActive,
        productIsActive: products.isActive,
        inventoryId: inventory.id,
      })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.id))
      .innerJoin(inventory, eq(inventory.variantId, productVariants.id))
      .where(
        and(
          eq(productVariants.id, offer.offeredVariantId),
          eq(productVariants.merchantId, ret.merchantId)
        )
      )
      .limit(1);

    if (!retItem || !variantInfo || !variantInfo.variantIsActive || !variantInfo.productIsActive) {
      throw new AppError("NOT_FOUND", "Replacement product SKU is no longer active or available.");
    }

    const qty = retItem.quantity;

    // Revalidate live pricing & policy minimum margin floor at acceptance time
    const [policy] = await tx
      .select()
      .from(returnPolicies)
      .where(
        and(
          eq(returnPolicies.merchantId, ret.merchantId),
          eq(returnPolicies.isDefault, true)
        )
      )
      .limit(1);

    if (variantInfo.priceCents * qty !== offer.offeredVariantPriceCents) {
      throw new AppError(
        "CONFLICT",
        "Replacement SKU pricing changed after this offer was generated. Refresh exchange offers to continue."
      );
    }

    const currentFulfillmentCostCents =
      (policy?.estimatedHandlingCostCents ?? 600) +
      Math.round((policy?.estimatedReturnShippingCents ?? 900) / 2);
    const currentEffectiveRevenueCents =
      offer.offeredVariantPriceCents - offer.discountCents;
    const currentTotalCostCents =
      variantInfo.costCents * qty + currentFulfillmentCostCents;
    const currentMarginBps = calculateMarginBps(
      currentEffectiveRevenueCents,
      currentTotalCostCents
    );

    if (currentMarginBps < (policy?.minExchangeMarginBps ?? 1500)) {
      await tx
        .update(exchangeOffers)
        .set({ status: "expired" })
        .where(eq(exchangeOffers.id, offer.id));
      throw new AppError(
        "CONFLICT",
        "Merchant margin policy updated; this offer no longer meets margin requirements."
      );
    }

    // Step 4-5: Conditional stock decrement prevents overselling
    const invUpdated = await tx
      .update(inventory)
      .set({
        quantityOnHand: sql`${inventory.quantityOnHand} - ${qty}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventory.id, variantInfo.inventoryId),
          eq(inventory.merchantId, ret.merchantId),
          sql`(${inventory.quantityOnHand} - ${inventory.quantityReserved}) >= ${qty}`
        )
      )
      .returning({ id: inventory.id });

    if (invUpdated.length === 0) {
      throw new AppError(
        "INSUFFICIENT_INVENTORY",
        `${variantInfo.productTitle} (${variantInfo.variantTitle}) just went out of stock. Choose another option or request a refund.`
      );
    }

    const now = new Date();
    await tx
      .update(exchangeOffers)
      .set({
        status: "accepted",
        acceptedAt: now,
        idempotencyKey,
      })
      .where(eq(exchangeOffers.id, offer.id));

    await tx
      .update(exchangeOffers)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(exchangeOffers.returnRequestId, ret.id),
          eq(exchangeOffers.status, "pending"),
          sql`${exchangeOffers.id} <> ${offer.id}`
        )
      );

    const exchangeOrderNumber = `EX-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const [createdExchangeOrder] = await tx
      .insert(exchangeOrders)
      .values({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        exchangeOfferId: offer.id,
        customerId: ret.customerId,
        exchangeOrderNumber,
        status: "created",
        currency: offer.currency,
        originalCreditCents: offer.originalItemValueCents,
        replacementSubtotalCents: offer.offeredVariantPriceCents,
        discountCents: offer.discountCents,
        customerDeltaCents: offer.netPriceDifferenceCents,
        isSimulated: true,
        idempotencyKey,
      })
      .returning();

    await tx.insert(exchangeOrderItems).values({
      merchantId: ret.merchantId,
      exchangeOrderId: createdExchangeOrder.id,
      variantId: variantInfo.variantId,
      skuSnapshot: variantInfo.sku,
      productTitleSnapshot: variantInfo.productTitle,
      variantTitleSnapshot: variantInfo.variantTitle,
      quantity: qty,
      unitPriceCents: variantInfo.priceCents,
      unitCostCents: variantInfo.costCents,
      currency: offer.currency,
    });

    await tx.insert(exchangeStatusHistory).values({
      merchantId: ret.merchantId,
      exchangeOrderId: createdExchangeOrder.id,
      fromStatus: null,
      toStatus: "created",
      actorProfileId: viewer.userId,
      note: `Exchange order ${exchangeOrderNumber} confirmed by customer.`,
    });

    await tx.insert(inventoryMovements).values({
      merchantId: ret.merchantId,
      inventoryId: variantInfo.inventoryId,
      variantId: variantInfo.variantId,
      movementType: "exchange_reserve",
      quantityDelta: -qty,
      reservedDelta: 0,
      referenceType: "exchange_order",
      referenceId: createdExchangeOrder.id,
      idempotencyKey: `ex-inv-${idempotencyKey}`,
      note: `Reserved replacement stock for ${exchangeOrderNumber}`,
      actorProfileId: viewer.userId,
    });

    const estimatedAvoidedCostCents =
      (policy?.estimatedReturnShippingCents ?? 900) +
      (policy?.estimatedHandlingCostCents ?? 600);

    const financialRows: Array<typeof financialEvents.$inferInsert> = [
      {
        merchantId: ret.merchantId,
        orderId: ret.orderId,
        returnRequestId: ret.id,
        exchangeOrderId: createdExchangeOrder.id,
        eventType: "exchange_created_simulated",
        amountCents: offer.originalItemValueCents,
        currency: offer.currency,
        isEstimated: false,
        isSimulated: true,
        description: `Retained order value via exchange ${exchangeOrderNumber}`,
        idempotencyKey: `ex-fin-retained-${idempotencyKey}`,
        occurredAt: now,
      },
      {
        merchantId: ret.merchantId,
        orderId: ret.orderId,
        returnRequestId: ret.id,
        exchangeOrderId: createdExchangeOrder.id,
        eventType: "avoided_return_cost_estimated",
        amountCents: estimatedAvoidedCostCents,
        currency: offer.currency,
        isEstimated: true,
        isSimulated: true,
        description: `Estimated reverse logistics avoided via exchange ${exchangeOrderNumber}`,
        idempotencyKey: `ex-fin-avoided-${idempotencyKey}`,
        occurredAt: now,
      },
    ];

    if (offer.netPriceDifferenceCents > 0) {
      financialRows.push({
        merchantId: ret.merchantId,
        orderId: ret.orderId,
        returnRequestId: ret.id,
        exchangeOrderId: createdExchangeOrder.id,
        eventType: "exchange_upsell_captured_simulated",
        amountCents: offer.netPriceDifferenceCents,
        currency: offer.currency,
        isEstimated: false,
        isSimulated: true,
        description: `Simulated upgrade delta collected on ${exchangeOrderNumber}`,
        idempotencyKey: `ex-fin-upsell-${idempotencyKey}`,
        occurredAt: now,
      });
    } else if (offer.netPriceDifferenceCents < 0) {
      financialRows.push({
        merchantId: ret.merchantId,
        orderId: ret.orderId,
        returnRequestId: ret.id,
        exchangeOrderId: createdExchangeOrder.id,
        eventType: "exchange_credit_applied_simulated",
        amountCents: offer.netPriceDifferenceCents,
        currency: offer.currency,
        isEstimated: false,
        isSimulated: true,
        description: `Simulated partial difference refunded on ${exchangeOrderNumber}`,
        idempotencyKey: `ex-fin-credit-${idempotencyKey}`,
        occurredAt: now,
      });
    }

    await tx
      .insert(financialEvents)
      .values(financialRows)
      .onConflictDoNothing();

    await tx
      .update(returnRequests)
      .set({
        status: "COMPLETED",
        resolutionOutcome: `exchanged_to_${variantInfo.sku}`,
        resolvedAt: now,
        updatedAt: now,
      })
      .where(eq(returnRequests.id, ret.id));

    await tx
      .update(resolutionSessions)
      .set({
        selectedExchangeOfferId: offer.id,
        currentStep: "completed",
        summary: `Exchanged to ${variantInfo.productTitle} (${variantInfo.sku}).`,
        endedAt: now,
        updatedAt: now,
      })
      .where(eq(resolutionSessions.id, offer.sessionId));

    await tx.insert(returnStatusHistory).values([
      {
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: ret.status,
        toStatus: "EXCHANGE_ACCEPTED",
        actorProfileId: viewer.userId,
        actorRole: "customer",
        reason: `Customer accepted exchange offer for ${variantInfo.sku}.`,
      },
      {
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: "EXCHANGE_ACCEPTED",
        toStatus: "COMPLETED",
        actorProfileId: viewer.userId,
        actorRole: "system",
        reason: `Exchange order ${exchangeOrderNumber} created atomically.`,
      },
    ]);

    await tx.insert(resolutionMessages).values({
      merchantId: ret.merchantId,
      sessionId: offer.sessionId,
      senderType: "system",
      content: `Exchange confirmed! Replacement order ${exchangeOrderNumber} (${variantInfo.productTitle} — ${variantInfo.variantTitle}) has been created.`,
    });

    await tx.insert(auditLogs).values({
      merchantId: ret.merchantId,
      actorProfileId: viewer.userId,
      actorRole: "customer",
      action: "exchange.accepted",
      entityType: "exchange_order",
      entityId: createdExchangeOrder.id,
      metadataJson: {
        returnRequestId: ret.id,
        sku: variantInfo.sku,
        customerDeltaCents: offer.netPriceDifferenceCents,
      },
    });

    const owners = await tx
      .select({ profileId: merchantMembers.profileId })
      .from(merchantMembers)
      .where(
        and(
          eq(merchantMembers.merchantId, ret.merchantId),
          eq(merchantMembers.isActive, true)
        )
      );

    if (owners.length > 0) {
      await tx.insert(notifications).values(
        owners.map((o) => ({
          merchantId: ret.merchantId,
          recipientProfileId: o.profileId,
          title: `Exchange converted: ${ret.returnNumber}`,
          body: `Customer converted return to ${variantInfo.sku} (${exchangeOrderNumber}).`,
          category: "exchange",
          actionHref: `/merchant/returns/${ret.id}`,
        }))
      );
    }

    return createdExchangeOrder;
  });
}

/**
 * Processes a customer's legitimate refund request cleanly without friction
 * or silent conversion.
 */
export async function requestReturnRefundAtomic(
  viewer: AuthenticatedViewer,
  rawInput: unknown
) {
  const parsed = requestRefundSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid refund request."
    );
  }

  const { returnRequestId, reasonNote, idempotencyKey } = parsed.data;
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from public.return_requests where id = ${returnRequestId} for update`
    );

    const [ret] = await tx
      .select()
      .from(returnRequests)
      .where(eq(returnRequests.id, returnRequestId))
      .limit(1);

    if (!ret || !customerIds.includes(ret.customerId)) {
      throw new AppError("NOT_FOUND", "Return request not found.");
    }

    // Scoped idempotent replay (handles both automated and manual-review queued refunds)
    const [replayedByKey] = await tx
      .select({
        id: returnRequests.id,
        status: returnRequests.status,
        refundAmountCents: returnRequests.refundAmountCents,
      })
      .from(returnRequests)
      .where(
        and(
          eq(returnRequests.merchantId, ret.merchantId),
          eq(returnRequests.customerId, ret.customerId),
          eq(returnRequests.refundIdempotencyKey, idempotencyKey)
        )
      )
      .limit(1);

    if (replayedByKey) {
      if (replayedByKey.id !== ret.id) {
        throw new AppError(
          "CONFLICT",
          "Idempotency key has already been used for a different return refund."
        );
      }
      return {
        status: replayedByKey.status,
        refundAmountCents: replayedByKey.refundAmountCents ?? 0,
      };
    }

    const [existingExchangeOrder] = await tx
      .select({ id: exchangeOrders.id })
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1);

    if (existingExchangeOrder) {
      throw new AppError(
        "CONFLICT",
        "Cannot request a refund after an exchange order has already been created."
      );
    }

    const [existingRefundEvent] = await tx
      .select({ id: financialEvents.id })
      .from(financialEvents)
      .where(
        and(
          eq(financialEvents.returnRequestId, ret.id),
          eq(financialEvents.eventType, "refund_issued_simulated")
        )
      )
      .limit(1);

    if (existingRefundEvent) {
      throw new AppError(
        "CONFLICT",
        "A simulated refund has already been issued for this return."
      );
    }

    assertValidReturnTransition(ret.status as ReturnStatus, "REFUND_REQUESTED");

    const items = await tx
      .select()
      .from(returnItems)
      .where(eq(returnItems.returnRequestId, ret.id));

    const grossCents = items.reduce(
      (sum, item) => sum + item.unitPriceCents * item.quantity,
      0
    );

    const [policy] = await tx
      .select()
      .from(returnPolicies)
      .where(
        and(
          eq(returnPolicies.merchantId, ret.merchantId),
          eq(returnPolicies.isDefault, true)
        )
      )
      .limit(1);

    const waiveRestocking = [
      "damaged",
      "defective",
      "wrong_item",
      "not_working",
      "compatibility",
    ].includes(ret.primaryReason);

    const restockingFeeCents =
      !waiveRestocking && policy?.restockingFeeBps
        ? applyBasisPoints(grossCents, policy.restockingFeeBps)
        : 0;

    const refundAmountCents = Math.max(0, grossCents - restockingFeeCents);
    const now = new Date();

    await tx
      .update(exchangeOffers)
      .set({ status: "rejected" })
      .where(
        and(
          eq(exchangeOffers.returnRequestId, ret.id),
          eq(exchangeOffers.status, "pending")
        )
      );

    const nextStatus: ReturnStatus = ret.requiresManualReview
      ? "REFUND_REQUESTED"
      : "COMPLETED";

    await tx
      .update(returnRequests)
      .set({
        status: nextStatus,
        refundAmountCents,
        refundIdempotencyKey: idempotencyKey,
        resolutionOutcome: ret.requiresManualReview
          ? "refund_pending_review"
          : "refund_issued_simulated",
        resolvedAt: ret.requiresManualReview ? null : now,
        updatedAt: now,
      })
      .where(eq(returnRequests.id, ret.id));

    const [session] = await tx
      .select({ id: resolutionSessions.id })
      .from(resolutionSessions)
      .where(eq(resolutionSessions.returnRequestId, ret.id))
      .limit(1);

    if (session) {
      await tx
        .update(resolutionSessions)
        .set({
          currentStep: ret.requiresManualReview ? "manual_review" : "completed",
          summary: ret.requiresManualReview
            ? "Customer requested refund; awaiting merchant inspection."
            : "Simulated policy refund issued.",
          endedAt: ret.requiresManualReview ? null : now,
          updatedAt: now,
        })
        .where(eq(resolutionSessions.id, session.id));

      await tx.insert(resolutionMessages).values({
        merchantId: ret.merchantId,
        sessionId: session.id,
        senderType: "customer",
        senderProfileId: viewer.userId,
        content:
          reasonNote?.trim() ||
          "Customer requested an eligible refund instead of an exchange.",
      });
    }

    const historyRows: Array<typeof returnStatusHistory.$inferInsert> = [
      {
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: ret.status as ReturnStatus,
        toStatus: "REFUND_REQUESTED",
        actorProfileId: viewer.userId,
        actorRole: "customer",
        reason: "Customer chose policy-eligible refund.",
      },
    ];

    if (nextStatus === "COMPLETED") {
      historyRows.push({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: "REFUND_REQUESTED",
        toStatus: "COMPLETED",
        actorProfileId: viewer.userId,
        actorRole: "system",
        reason: "Simulated refund processed within policy.",
      });
    }

    await tx.insert(returnStatusHistory).values(historyRows);

    if (!ret.requiresManualReview) {
      await tx
        .insert(financialEvents)
        .values({
          merchantId: ret.merchantId,
          orderId: ret.orderId,
          returnRequestId: ret.id,
          eventType: "refund_issued_simulated",
          amountCents: -refundAmountCents,
          currency: ret.currency,
          isEstimated: false,
          isSimulated: true,
          description: `Simulated refund issued on ${ret.returnNumber}`,
          idempotencyKey: `refund-${ret.id}-${idempotencyKey}`,
          occurredAt: now,
        })
        .onConflictDoNothing();
    }

    await tx.insert(auditLogs).values({
      merchantId: ret.merchantId,
      actorProfileId: viewer.userId,
      actorRole: "customer",
      action: "return.refund_requested",
      entityType: "return_request",
      entityId: ret.id,
      metadataJson: {
        refundAmountCents,
        requiresManualReview: ret.requiresManualReview,
      },
    });

    return { status: nextStatus, refundAmountCents };
  });
}
