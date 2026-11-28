import "server-only";
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  aiSessions,
  auditLogs,
  evidenceAssessments,
  exchangeOffers,
  exchangeOrderItems,
  exchangeOrders,
  merchants,
  orderItems,
  orders,
  productImages,
  products,
  productVariants,
  resolutionMessages,
  resolutionSessions,
  returnEvidence,
  returnItems,
  returnPolicies,
  returnRequests,
  returnStatusHistory,
  troubleshootingAttempts,
} from "@/db/schema";
import {
  determineNextStepAfterEligibility,
  type ReturnReason,
} from "@/features/returns/state-machine";
import { generateTroubleshootingAttempt } from "@/features/troubleshooting/service";
import { generateExchangeOffersForReturn } from "@/features/exchanges/service";
import type { AuthenticatedViewer } from "@/lib/auth/session";
import { AppError } from "@/lib/utils/errors";
import { initiateReturnSchema } from "@/lib/validation/returns";

export async function initiateReturnRequest(
  viewer: AuthenticatedViewer,
  rawInput: unknown
) {
  const parsed = initiateReturnSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid return initiation request."
    );
  }

  const { orderId, items, primaryReason, customerNote, idempotencyKey } =
    parsed.data;
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) {
    throw new AppError("FORBIDDEN", "Order not found for your account.");
  }

  const createdInfo = await db.transaction(async (tx) => {
    // Serialize concurrent return submissions on the same order
    await tx.execute(
      sql`select id from public.orders where id = ${orderId} for update`
    );

    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), inArray(orders.customerId, customerIds)))
      .limit(1);

    if (!order) {
      throw new AppError("NOT_FOUND", "Order not found for your account.");
    }

    if (idempotencyKey) {
      const [existing] = await tx
        .select({
          id: returnRequests.id,
          orderId: returnRequests.orderId,
          customerId: returnRequests.customerId,
        })
        .from(returnRequests)
        .where(
          and(
            eq(returnRequests.merchantId, order.merchantId),
            eq(returnRequests.customerId, order.customerId),
            eq(returnRequests.idempotencyKey, idempotencyKey)
          )
        )
        .limit(1);

      if (existing) {
        if (existing.orderId !== order.id) {
          throw new AppError(
            "CONFLICT",
            "Idempotency key is already bound to a different order."
          );
        }
        return {
          returnRequestId: existing.id,
          alreadyExisted: true,
        };
      }
    }

    if (order.status !== "delivered" && !order.deliveredAt) {
      throw new AppError(
        "STATE_TRANSITION_INVALID",
        "Returns can only be initiated after the order has been delivered."
      );
    }

    const [policy] = await tx
      .select()
      .from(returnPolicies)
      .where(
        and(
          eq(returnPolicies.merchantId, order.merchantId),
          eq(returnPolicies.isDefault, true)
        )
      )
      .limit(1);

    const policyWindowDays = policy?.returnWindowDays ?? 30;
    const referenceDate = order.deliveredAt ?? order.placedAt;
    const daysSinceDelivery = Math.floor(
      (Date.now() - referenceDate.getTime()) / (24 * 60 * 60 * 1000)
    );

    const requestedOrderItemIds = items.map((i) => i.orderItemId);
    const dbOrderItems = await tx
      .select({
        orderItemId: orderItems.id,
        variantId: orderItems.variantId,
        productId: orderItems.productId,
        productName: products.name,
        isReturnable: products.isReturnable,
        productReturnWindowDays: products.returnWindowDays,
        purchasedQty: orderItems.quantity,
        unitPriceCents: orderItems.unitPriceCents,
        unitCostCents: orderItems.unitCostCents,
        currency: orderItems.currency,
      })
      .from(orderItems)
      .innerJoin(products, eq(orderItems.productId, products.id))
      .where(
        and(
          eq(orderItems.orderId, order.id),
          inArray(orderItems.id, requestedOrderItemIds)
        )
      );

    if (dbOrderItems.length !== requestedOrderItemIds.length) {
      throw new AppError(
        "VALIDATION_ERROR",
        "One or more selected items do not belong to this order."
      );
    }

    // Prevent duplicate / over-quantity return requests
    const priorReturnedRows = await tx
      .select({
        orderItemId: returnItems.orderItemId,
        quantity: returnItems.quantity,
      })
      .from(returnItems)
      .innerJoin(
        returnRequests,
        eq(returnItems.returnRequestId, returnRequests.id)
      )
      .where(
        and(
          inArray(returnItems.orderItemId, requestedOrderItemIds),
          notInArray(returnRequests.status, ["CANCELLED", "REJECTED"])
        )
      );

    const alreadyReturnedQty = new Map<string, number>();
    for (const r of priorReturnedRows) {
      alreadyReturnedQty.set(
        r.orderItemId,
        (alreadyReturnedQty.get(r.orderItemId) ?? 0) + r.quantity
      );
    }

    for (const reqItem of items) {
      const dbItem = dbOrderItems.find(
        (d) => d.orderItemId === reqItem.orderItemId
      )!;
      if (!dbItem.isReturnable) {
        throw new AppError(
          "VALIDATION_ERROR",
          `${dbItem.productName} is marked non-returnable.`
        );
      }
      const effectiveWindow =
        dbItem.productReturnWindowDays ?? policyWindowDays;
      if (daysSinceDelivery > effectiveWindow) {
        throw new AppError(
          "STATE_TRANSITION_INVALID",
          `Return window (${effectiveWindow} days) has expired for ${dbItem.productName}.`
        );
      }
      const remainingQty =
        dbItem.purchasedQty - (alreadyReturnedQty.get(dbItem.orderItemId) ?? 0);
      if (reqItem.quantity > remainingQty) {
        throw new AppError(
          "CONFLICT",
          `Cannot return ${reqItem.quantity} unit(s) of ${dbItem.productName}; only ${Math.max(
            0,
            remainingQty
          )} unit(s) remain eligible.`
        );
      }
    }

    const plan = determineNextStepAfterEligibility({
      reason: primaryReason as ReturnReason,
      requireEvidenceReasons: policy?.requireEvidenceForReasonsJson ?? [
        "damaged",
        "defective",
        "wrong_item",
      ],
      enableTroubleshooting: policy?.enableTroubleshooting ?? true,
    });

    const returnNumber = `RET-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const [createdReturn] = await tx
      .insert(returnRequests)
      .values({
        merchantId: order.merchantId,
        customerId: order.customerId,
        orderId: order.id,
        returnNumber,
        status: plan.initialActiveStatus,
        primaryReason,
        customerNote,
        requiresManualReview: false,
        eligibilityResultJson: {
          eligible: true,
          reason: "Verified delivery window, ownership, and remaining item quantity.",
          daysSinceDelivery,
          policyWindowDays,
          requiresEvidence: plan.requiresEvidence,
          troubleshootingRecommended: plan.troubleshootingRecommended,
          checkedAt: new Date().toISOString(),
        },
        currency: order.currency,
        idempotencyKey: idempotencyKey ?? null,
      })
      .returning();

    await tx.insert(returnItems).values(
      items.map((reqItem) => {
        const dbItem = dbOrderItems.find(
          (d) => d.orderItemId === reqItem.orderItemId
        )!;
        return {
          merchantId: order.merchantId,
          returnRequestId: createdReturn.id,
          orderItemId: dbItem.orderItemId,
          variantId: dbItem.variantId,
          quantity: reqItem.quantity,
          reason: reqItem.reason,
          conditionNote: reqItem.conditionNote ?? null,
          unitPriceCents: dbItem.unitPriceCents,
          unitCostCents: dbItem.unitCostCents,
          currency: dbItem.currency,
        };
      })
    );

    const [createdSession] = await tx
      .insert(resolutionSessions)
      .values({
        merchantId: order.merchantId,
        returnRequestId: createdReturn.id,
        customerId: order.customerId,
        channel: "guided",
        currentStep: plan.initialActiveStatus.toLowerCase(),
      })
      .returning();

    await tx.insert(returnStatusHistory).values([
      {
        merchantId: order.merchantId,
        returnRequestId: createdReturn.id,
        fromStatus: null,
        toStatus: "RETURN_REQUESTED",
        actorProfileId: viewer.userId,
        actorRole: "customer",
        reason: `Customer initiated return for reason: ${primaryReason}.`,
      },
      {
        merchantId: order.merchantId,
        returnRequestId: createdReturn.id,
        fromStatus: "RETURN_REQUESTED",
        toStatus: "ELIGIBILITY_CHECK",
        actorProfileId: viewer.userId,
        actorRole: "system",
        reason: `Verified within ${policyWindowDays}-day return window.`,
      },
      {
        merchantId: order.merchantId,
        returnRequestId: createdReturn.id,
        fromStatus: "ELIGIBILITY_CHECK",
        toStatus: plan.initialActiveStatus,
        actorProfileId: viewer.userId,
        actorRole: "system",
        reason: `Routed to ${plan.initialActiveStatus} per policy & return reason.`,
      },
    ]);

    await tx.insert(resolutionMessages).values([
      {
        merchantId: order.merchantId,
        sessionId: createdSession.id,
        senderType: "customer",
        senderProfileId: viewer.userId,
        content: customerNote,
      },
      {
        merchantId: order.merchantId,
        sessionId: createdSession.id,
        senderType: "system",
        content:
          plan.initialActiveStatus === "EVIDENCE_COLLECTION"
            ? "Please upload a clear photo of the item or packaging so we can review and unlock instant replacement or refund options."
            : plan.initialActiveStatus === "TROUBLESHOOTING"
              ? "Let's check a few quick steps from the product manual first—or you can skip anytime to view exchanges or a refund."
              : "Your return is eligible! Review compatible in-stock exchange options below, or continue with a refund.",
      },
    ]);

    await tx.insert(auditLogs).values({
      merchantId: order.merchantId,
      actorProfileId: viewer.userId,
      actorRole: "customer",
      action: "return.initiated",
      entityType: "return_request",
      entityId: createdReturn.id,
      metadataJson: {
        returnNumber,
        primaryReason,
        initialStep: plan.initialActiveStatus,
      },
    });

    return {
      returnRequestId: createdReturn.id,
      merchantId: order.merchantId,
      sessionId: createdSession.id,
      initialActiveStatus: plan.initialActiveStatus,
      primaryProductId: dbOrderItems[0].productId,
      primaryProductName: dbOrderItems[0].productName,
      alreadyExisted: false,
    };
  });

  if (!createdInfo.alreadyExisted) {
    if (createdInfo.initialActiveStatus === "TROUBLESHOOTING") {
      await generateTroubleshootingAttempt({
        returnRequestId: createdInfo.returnRequestId,
        merchantId: createdInfo.merchantId!,
        sessionId: createdInfo.sessionId!,
        queryText: `${createdInfo.primaryProductName} ${primaryReason} ${customerNote}`,
        productId: createdInfo.primaryProductId ?? null,
        attemptNumber: 1,
      });
    } else if (createdInfo.initialActiveStatus === "EXCHANGE_OFFERED") {
      await generateExchangeOffersForReturn({
        returnRequestId: createdInfo.returnRequestId,
        merchantId: createdInfo.merchantId!,
        sessionId: createdInfo.sessionId!,
      });
    }
  }

  return createdInfo.returnRequestId;
}

export async function listCustomerReturns(viewer: AuthenticatedViewer) {
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) return [];

  return db
    .select({
      id: returnRequests.id,
      returnNumber: returnRequests.returnNumber,
      orderId: returnRequests.orderId,
      orderNumber: orders.orderNumber,
      merchantName: merchants.name,
      status: returnRequests.status,
      primaryReason: returnRequests.primaryReason,
      resolutionOutcome: returnRequests.resolutionOutcome,
      requestedAt: returnRequests.requestedAt,
      resolvedAt: returnRequests.resolvedAt,
    })
    .from(returnRequests)
    .innerJoin(orders, eq(returnRequests.orderId, orders.id))
    .innerJoin(merchants, eq(returnRequests.merchantId, merchants.id))
    .where(inArray(returnRequests.customerId, customerIds))
    .orderBy(desc(returnRequests.requestedAt));
}

/**
 * Loads the complete customer resolution workspace strictly scoped to ownership.
 * Intentionally omits internal merchant cost & projected margin fields.
 */
export async function getCustomerReturnWorkspace(
  viewer: AuthenticatedViewer,
  returnRequestId: string
) {
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) return null;

  const [ret] = await db
    .select({
      id: returnRequests.id,
      returnNumber: returnRequests.returnNumber,
      merchantId: returnRequests.merchantId,
      merchantName: merchants.name,
      merchantSlug: merchants.slug,
      customerId: returnRequests.customerId,
      orderId: returnRequests.orderId,
      orderNumber: orders.orderNumber,
      status: returnRequests.status,
      primaryReason: returnRequests.primaryReason,
      customerNote: returnRequests.customerNote,
      requiresManualReview: returnRequests.requiresManualReview,
      manualReviewReason: returnRequests.manualReviewReason,
      eligibilityResultJson: returnRequests.eligibilityResultJson,
      resolutionOutcome: returnRequests.resolutionOutcome,
      refundAmountCents: returnRequests.refundAmountCents,
      currency: returnRequests.currency,
      requestedAt: returnRequests.requestedAt,
      resolvedAt: returnRequests.resolvedAt,
    })
    .from(returnRequests)
    .innerJoin(orders, eq(returnRequests.orderId, orders.id))
    .innerJoin(merchants, eq(returnRequests.merchantId, merchants.id))
    .where(
      and(
        eq(returnRequests.id, returnRequestId),
        inArray(returnRequests.customerId, customerIds)
      )
    )
    .limit(1);

  if (!ret) return null;

  const [
    items,
    evidence,
    assessments,
    aiTelemetryRows,
    history,
    sessionRows,
    attempts,
    rawOffers,
    exchangeOrderRows,
  ] = await Promise.all([
    db
      .select({
        id: returnItems.id,
        quantity: returnItems.quantity,
        reason: returnItems.reason,
        unitPriceCents: returnItems.unitPriceCents,
        currency: returnItems.currency,
        sku: productVariants.sku,
        variantTitle: productVariants.title,
        productName: products.name,
        productSlug: products.slug,
      })
      .from(returnItems)
      .innerJoin(
        productVariants,
        eq(returnItems.variantId, productVariants.id)
      )
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.returnRequestId, ret.id)),
    db
      .select({
        id: returnEvidence.id,
        fileName: returnEvidence.fileName,
        mimeType: returnEvidence.mimeType,
        fileSizeBytes: returnEvidence.fileSizeBytes,
        status: returnEvidence.status,
        caption: returnEvidence.caption,
        createdAt: returnEvidence.createdAt,
      })
      .from(returnEvidence)
      .where(
        and(
          eq(returnEvidence.returnRequestId, ret.id),
          eq(returnEvidence.status, "uploaded")
        )
      )
      .orderBy(desc(returnEvidence.createdAt)),
    db
      .select({
        id: evidenceAssessments.id,
        returnEvidenceId: evidenceAssessments.returnEvidenceId,
        source: evidenceAssessments.source,
        reportedIssue: evidenceAssessments.reportedIssue,
        observableEvidence: evidenceAssessments.observableEvidence,
        evidenceQuality: evidenceAssessments.evidenceQuality,
        productConsistency: evidenceAssessments.productConsistency,
        uncertaintyNotes: evidenceAssessments.uncertaintyNotes,
        recommendedNextAction: evidenceAssessments.recommendedNextAction,
        requiresManualReview: evidenceAssessments.requiresManualReview,
        createdAt: evidenceAssessments.createdAt,
      })
      .from(evidenceAssessments)
      .where(eq(evidenceAssessments.returnRequestId, ret.id))
      .orderBy(desc(evidenceAssessments.createdAt))
      .limit(10),
    db
      .select({
        id: aiSessions.id,
        engineName: aiSessions.engineName,
        provider: aiSessions.provider,
        modelId: aiSessions.modelId,
        status: aiSessions.status,
        inputSummaryJson: aiSessions.inputSummaryJson,
        decisionSummary: aiSessions.decisionSummary,
        latencyMs: aiSessions.latencyMs,
        createdAt: aiSessions.createdAt,
      })
      .from(aiSessions)
      .where(eq(aiSessions.returnRequestId, ret.id))
      .orderBy(desc(aiSessions.createdAt))
      .limit(12),
    db
      .select({
        id: returnStatusHistory.id,
        fromStatus: returnStatusHistory.fromStatus,
        toStatus: returnStatusHistory.toStatus,
        actorRole: returnStatusHistory.actorRole,
        reason: returnStatusHistory.reason,
        createdAt: returnStatusHistory.createdAt,
      })
      .from(returnStatusHistory)
      .where(eq(returnStatusHistory.returnRequestId, ret.id))
      .orderBy(asc(returnStatusHistory.createdAt)),
    db
      .select()
      .from(resolutionSessions)
      .where(eq(resolutionSessions.returnRequestId, ret.id))
      .limit(1),
    db
      .select({
        id: troubleshootingAttempts.id,
        attemptNumber: troubleshootingAttempts.attemptNumber,
        suggestedStepsJson: troubleshootingAttempts.suggestedStepsJson,
        customerFeedback: troubleshootingAttempts.customerFeedback,
        wasResolved: troubleshootingAttempts.wasResolved,
        skipped: troubleshootingAttempts.skipped,
        createdAt: troubleshootingAttempts.createdAt,
      })
      .from(troubleshootingAttempts)
      .where(eq(troubleshootingAttempts.returnRequestId, ret.id))
      .orderBy(asc(troubleshootingAttempts.attemptNumber)),
    db
      .select({
        id: exchangeOffers.id,
        offerRank: exchangeOffers.offerRank,
        offerReason: exchangeOffers.offerReason,
        originalItemValueCents: exchangeOffers.originalItemValueCents,
        offeredVariantPriceCents: exchangeOffers.offeredVariantPriceCents,
        discountCents: exchangeOffers.discountCents,
        netPriceDifferenceCents: exchangeOffers.netPriceDifferenceCents,
        currency: exchangeOffers.currency,
        status: exchangeOffers.status,
        expiresAt: exchangeOffers.expiresAt,
        sku: productVariants.sku,
        variantTitle: productVariants.title,
        productName: products.name,
        productId: products.id,
      })
      .from(exchangeOffers)
      .innerJoin(
        productVariants,
        eq(exchangeOffers.offeredVariantId, productVariants.id)
      )
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(exchangeOffers.returnRequestId, ret.id))
      .orderBy(asc(exchangeOffers.offerRank)),
    db
      .select({
        id: exchangeOrders.id,
        exchangeOrderNumber: exchangeOrders.exchangeOrderNumber,
        status: exchangeOrders.status,
        customerDeltaCents: exchangeOrders.customerDeltaCents,
        currency: exchangeOrders.currency,
        createdAt: exchangeOrders.createdAt,
      })
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1),
  ]);

  const session = sessionRows[0] ?? null;
  const messages = session
    ? await db
        .select({
          id: resolutionMessages.id,
          senderType: resolutionMessages.senderType,
          content: resolutionMessages.content,
          structuredPayloadJson: resolutionMessages.structuredPayloadJson,
          createdAt: resolutionMessages.createdAt,
        })
        .from(resolutionMessages)
        .where(eq(resolutionMessages.sessionId, session.id))
        .orderBy(asc(resolutionMessages.createdAt))
    : [];

  // Attach primary image to customer exchange offers
  const imageRows =
    rawOffers.length > 0
      ? await db
          .select({
            productId: productImages.productId,
            url: productImages.url,
          })
          .from(productImages)
          .where(
            and(
              inArray(
                productImages.productId,
                rawOffers.map((o) => o.productId)
              ),
              eq(productImages.isPrimary, true)
            )
          )
      : [];

  const imgMap = new Map(imageRows.map((r) => [r.productId, r.url]));

  const exchangeOrder = exchangeOrderRows[0] ?? null;
  const exchangeItems = exchangeOrder
    ? await db
        .select({
          skuSnapshot: exchangeOrderItems.skuSnapshot,
          productTitleSnapshot: exchangeOrderItems.productTitleSnapshot,
          variantTitleSnapshot: exchangeOrderItems.variantTitleSnapshot,
          quantity: exchangeOrderItems.quantity,
        })
        .from(exchangeOrderItems)
        .where(eq(exchangeOrderItems.exchangeOrderId, exchangeOrder.id))
    : [];

  return {
    returnRequest: ret,
    items,
    evidence,
    evidenceAssessments: assessments,
    aiTelemetry: aiTelemetryRows.map((row) => ({
      id: row.id,
      engineName: row.engineName,
      provider: row.provider,
      modelId: row.modelId,
      status: row.status,
      executionMode:
        typeof row.inputSummaryJson?.executionMode === "string"
          ? row.inputSummaryJson.executionMode
          : row.provider === "deterministic"
            ? "deterministic"
            : "ai",
      fallbackReason:
        typeof row.inputSummaryJson?.fallbackReason === "string"
          ? row.inputSummaryJson.fallbackReason
          : null,
      decisionSummary: row.decisionSummary,
      latencyMs: row.latencyMs,
      createdAt: row.createdAt,
    })),
    history,
    session,
    messages,
    attempts,
    offers: rawOffers.map((o) => ({
      ...o,
      imageUrl: imgMap.get(o.productId) ?? "/images/products/pulsebuds-pro.svg",
    })),
    exchangeOrder: exchangeOrder ? { ...exchangeOrder, items: exchangeItems } : null,
  };
}
