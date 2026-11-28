import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  aiSessions,
  aiToolEvents,
  auditLogs,
  categories,
  customers,
  evidenceAssessments,
  exchangeOffers,
  exchangeOrderItems,
  exchangeOrders,
  exchangeStatusHistory,
  financialEvents,
  inventory,
  inventoryMovements,
  knowledgeChunks,
  knowledgeDocuments,
  merchantSettings,
  notifications,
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
} from "@/db/schema";
import {
  getMerchantKnowledgeIndexStats,
  indexMerchantKnowledgeChunks,
} from "@/ai/retrieval/indexing";
import { generateExchangeOffersForReturn } from "@/features/exchanges/service";
import {
  assertValidReturnTransition,
  type ReturnStatus,
} from "@/features/returns/state-machine";
import { applyBasisPoints } from "@/lib/utils/money";
import { AppError } from "@/lib/utils/errors";
import {
  adjustInventorySchema,
  createProductSchema,
} from "@/lib/validation/commerce";
import {
  merchantReviewDecisionSchema,
  updateExchangeOrderStatusSchema,
  updateMerchantSettingsSchema,
  updateReturnPolicySchema,
} from "@/lib/validation/returns";

export async function listMerchantReturns(
  merchantId: string,
  statusFilter?: string,
  searchQuery?: string
) {
  const cleanSearch = searchQuery?.trim();
  const pattern = cleanSearch ? `%${cleanSearch}%` : null;

  return db
    .select({
      id: returnRequests.id,
      returnNumber: returnRequests.returnNumber,
      orderNumber: orders.orderNumber,
      customerName: customers.fullName,
      customerEmail: customers.email,
      status: returnRequests.status,
      primaryReason: returnRequests.primaryReason,
      requiresManualReview: returnRequests.requiresManualReview,
      resolutionOutcome: returnRequests.resolutionOutcome,
      refundAmountCents: returnRequests.refundAmountCents,
      currency: returnRequests.currency,
      requestedAt: returnRequests.requestedAt,
    })
    .from(returnRequests)
    .innerJoin(orders, eq(returnRequests.orderId, orders.id))
    .innerJoin(customers, eq(returnRequests.customerId, customers.id))
    .where(
      and(
        eq(returnRequests.merchantId, merchantId),
        statusFilter && statusFilter !== "all"
          ? eq(returnRequests.status, statusFilter as ReturnStatus)
          : undefined,
        pattern
          ? or(
              ilike(returnRequests.returnNumber, pattern),
              ilike(orders.orderNumber, pattern),
              ilike(customers.fullName, pattern),
              ilike(customers.email, pattern)
            )
          : undefined
      )
    )
    .orderBy(desc(returnRequests.requestedAt));
}

export async function getMerchantReturnDetail(
  merchantId: string,
  returnRequestId: string
) {
  const [ret] = await db
    .select({
      id: returnRequests.id,
      merchantId: returnRequests.merchantId,
      returnNumber: returnRequests.returnNumber,
      orderId: returnRequests.orderId,
      orderNumber: orders.orderNumber,
      customerName: customers.fullName,
      customerEmail: customers.email,
      status: returnRequests.status,
      primaryReason: returnRequests.primaryReason,
      customerNote: returnRequests.customerNote,
      requiresManualReview: returnRequests.requiresManualReview,
      manualReviewReason: returnRequests.manualReviewReason,
      resolutionOutcome: returnRequests.resolutionOutcome,
      refundAmountCents: returnRequests.refundAmountCents,
      currency: returnRequests.currency,
      requestedAt: returnRequests.requestedAt,
      resolvedAt: returnRequests.resolvedAt,
    })
    .from(returnRequests)
    .innerJoin(orders, eq(returnRequests.orderId, orders.id))
    .innerJoin(customers, eq(returnRequests.customerId, customers.id))
    .where(
      and(
        eq(returnRequests.id, returnRequestId),
        eq(returnRequests.merchantId, merchantId)
      )
    )
    .limit(1);

  if (!ret) return null;

  const [
    items,
    evidence,
    assessments,
    offers,
    history,
    exchangeOrderRows,
    sessionRows,
  ] = await Promise.all([
    db
      .select({
        id: returnItems.id,
        quantity: returnItems.quantity,
        reason: returnItems.reason,
        unitPriceCents: returnItems.unitPriceCents,
        unitCostCents: returnItems.unitCostCents,
        currency: returnItems.currency,
        sku: productVariants.sku,
        productName: products.name,
        variantTitle: productVariants.title,
      })
      .from(returnItems)
      .innerJoin(
        productVariants,
        eq(returnItems.variantId, productVariants.id)
      )
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.returnRequestId, ret.id)),
    db
      .select()
      .from(returnEvidence)
      .where(
        and(
          eq(returnEvidence.returnRequestId, ret.id),
          isNull(returnEvidence.deletedAt)
        )
      )
      .orderBy(desc(returnEvidence.createdAt)),
    db
      .select()
      .from(evidenceAssessments)
      .where(eq(evidenceAssessments.returnRequestId, ret.id))
      .orderBy(desc(evidenceAssessments.createdAt)),
    db
      .select({
        id: exchangeOffers.id,
        offerRank: exchangeOffers.offerRank,
        offerReason: exchangeOffers.offerReason,
        originalItemValueCents: exchangeOffers.originalItemValueCents,
        offeredVariantPriceCents: exchangeOffers.offeredVariantPriceCents,
        discountCents: exchangeOffers.discountCents,
        netPriceDifferenceCents: exchangeOffers.netPriceDifferenceCents,
        projectedMarginCents: exchangeOffers.projectedMarginCents,
        projectedMarginBps: exchangeOffers.projectedMarginBps,
        currency: exchangeOffers.currency,
        status: exchangeOffers.status,
        sku: productVariants.sku,
        productName: products.name,
        variantTitle: productVariants.title,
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
      .select()
      .from(returnStatusHistory)
      .where(eq(returnStatusHistory.returnRequestId, ret.id))
      .orderBy(asc(returnStatusHistory.createdAt)),
    db
      .select()
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1),
    db
      .select()
      .from(aiSessions)
      .where(eq(aiSessions.returnRequestId, ret.id))
      .orderBy(desc(aiSessions.createdAt))
      .limit(20),
  ]);

  const sessionIds = sessionRows.map((s) => s.id);
  const toolEventRows =
    sessionIds.length > 0
      ? await db
          .select()
          .from(aiToolEvents)
          .where(inArray(aiToolEvents.aiSessionId, sessionIds))
          .orderBy(asc(aiToolEvents.createdAt))
      : [];

  const toolsBySession = new Map<string, typeof toolEventRows>();
  for (const ev of toolEventRows) {
    const list = toolsBySession.get(ev.aiSessionId) ?? [];
    list.push(ev);
    toolsBySession.set(ev.aiSessionId, list);
  }

  return {
    returnRequest: ret,
    items,
    evidence,
    assessments,
    offers,
    history,
    exchangeOrder: exchangeOrderRows[0] ?? null,
    aiSessions: sessionRows.map((s) => ({
      ...s,
      toolEvents: toolsBySession.get(s.id) ?? [],
    })),
  };
}

export async function applyMerchantReturnDecision(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = merchantReviewDecisionSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid merchant decision."
    );
  }

  const { returnRequestId, decision, note } = parsed.data;

  const unlockExchangeSessionId = await db.transaction(async (tx) => {
    await tx.execute(
      sql`select id from public.return_requests where id = ${returnRequestId} for update`
    );

    const [ret] = await tx
      .select()
      .from(returnRequests)
      .where(
        and(
          eq(returnRequests.id, returnRequestId),
          eq(returnRequests.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (!ret) {
      throw new AppError("NOT_FOUND", "Return request not found for this merchant.");
    }

    const [session] = await tx
      .select({ id: resolutionSessions.id })
      .from(resolutionSessions)
      .where(eq(resolutionSessions.returnRequestId, ret.id))
      .limit(1);

    const [existingExchange] = await tx
      .select({ id: exchangeOrders.id })
      .from(exchangeOrders)
      .where(eq(exchangeOrders.returnRequestId, ret.id))
      .limit(1);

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

    if (decision === "approve_exchange") {
      if (existingExchange || existingRefund) {
        throw new AppError(
          "CONFLICT",
          "Cannot unlock exchange offers after a final exchange or refund has been settled."
        );
      }
      assertValidReturnTransition(ret.status as ReturnStatus, "EXCHANGE_OFFERED");

      await tx
        .update(returnRequests)
        .set({
          status: "EXCHANGE_OFFERED",
          requiresManualReview: false,
          updatedAt: new Date(),
        })
        .where(eq(returnRequests.id, ret.id));

      await tx.insert(returnStatusHistory).values({
        merchantId: ret.merchantId,
        returnRequestId: ret.id,
        fromStatus: ret.status as ReturnStatus,
        toStatus: "EXCHANGE_OFFERED",
        actorProfileId: params.actorProfileId,
        actorRole: "merchant",
        reason: note,
      });

      await tx.insert(auditLogs).values({
        merchantId: ret.merchantId,
        actorProfileId: params.actorProfileId,
        actorRole: "merchant",
        action: "merchant.return_decision.approve_exchange",
        entityType: "return_request",
        entityId: ret.id,
        metadataJson: { note, targetStatus: "EXCHANGE_OFFERED" },
      });

      return session?.id ?? null;
    }

    const items = await tx
      .select()
      .from(returnItems)
      .where(eq(returnItems.returnRequestId, ret.id));

    const grossCents = items.reduce(
      (sum, i) => sum + i.unitPriceCents * i.quantity,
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

    const now = new Date();
    let targetStatus: ReturnStatus = "MANUAL_REVIEW";
    let outcome = ret.resolutionOutcome;

    if (decision === "approve_refund") {
      if (existingExchange || existingRefund) {
        throw new AppError(
          "CONFLICT",
          "Cannot approve refund because a replacement exchange or refund already exists."
        );
      }
      assertValidReturnTransition(ret.status as ReturnStatus, "COMPLETED");
      const waiveFee = ["damaged", "defective", "wrong_item"].includes(
        ret.primaryReason
      );
      const fee =
        !waiveFee && policy?.restockingFeeBps
          ? applyBasisPoints(grossCents, policy.restockingFeeBps)
          : 0;
      const refundAmount = Math.max(0, grossCents - fee);

      targetStatus = "COMPLETED";
      outcome = "refund_issued_simulated";

      await tx
        .update(returnRequests)
        .set({
          status: "COMPLETED",
          requiresManualReview: false,
          refundAmountCents: refundAmount,
          resolutionOutcome: outcome,
          resolvedAt: now,
          updatedAt: now,
        })
        .where(eq(returnRequests.id, ret.id));

      await tx
        .insert(financialEvents)
        .values({
          merchantId: ret.merchantId,
          orderId: ret.orderId,
          returnRequestId: ret.id,
          eventType: "refund_issued_simulated",
          amountCents: -refundAmount,
          currency: ret.currency,
          isEstimated: false,
          isSimulated: true,
          description: `Merchant-approved simulated refund on ${ret.returnNumber}`,
          idempotencyKey: `merchant-refund-${ret.id}`,
          occurredAt: now,
        })
        .onConflictDoNothing();
    } else if (decision === "request_more_evidence") {
      assertValidReturnTransition(
        ret.status as ReturnStatus,
        "EVIDENCE_COLLECTION"
      );
      targetStatus = "EVIDENCE_COLLECTION";
      await tx
        .update(returnRequests)
        .set({
          status: "EVIDENCE_COLLECTION",
          requiresManualReview: true,
          manualReviewReason: note,
          updatedAt: now,
        })
        .where(eq(returnRequests.id, ret.id));
    } else if (decision === "reject_policy") {
      if (existingExchange || existingRefund) {
        throw new AppError(
          "CONFLICT",
          "Cannot reject return after exchange or refund settlement."
        );
      }
      assertValidReturnTransition(ret.status as ReturnStatus, "REJECTED");
      targetStatus = "REJECTED";
      outcome = "rejected_policy";
      await tx
        .update(returnRequests)
        .set({
          status: "REJECTED",
          requiresManualReview: false,
          resolutionOutcome: outcome,
          resolvedAt: now,
          updatedAt: now,
        })
        .where(eq(returnRequests.id, ret.id));
    } else {
      assertValidReturnTransition(ret.status as ReturnStatus, "COMPLETED");
      targetStatus = "COMPLETED";
      outcome = "resolved_manual";
      await tx
        .update(returnRequests)
        .set({
          status: "COMPLETED",
          requiresManualReview: false,
          resolutionOutcome: outcome,
          resolvedAt: now,
          updatedAt: now,
        })
        .where(eq(returnRequests.id, ret.id));
    }

    await tx
      .update(evidenceAssessments)
      .set({
        reviewerProfileId: params.actorProfileId,
        reviewedAt: now,
      })
      .where(eq(evidenceAssessments.returnRequestId, ret.id));

    await tx.insert(returnStatusHistory).values({
      merchantId: ret.merchantId,
      returnRequestId: ret.id,
      fromStatus: ret.status as ReturnStatus,
      toStatus: targetStatus,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      reason: note,
    });

    if (session) {
      await tx.insert(resolutionMessages).values({
        merchantId: ret.merchantId,
        sessionId: session.id,
        senderType: "merchant",
        senderProfileId: params.actorProfileId,
        content: note,
      });
    }

    await tx.insert(auditLogs).values({
      merchantId: ret.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: `merchant.return_decision.${decision}`,
      entityType: "return_request",
      entityId: ret.id,
      metadataJson: { note, targetStatus },
    });

    return null;
  });

  if (decision === "approve_exchange" && unlockExchangeSessionId) {
    await generateExchangeOffersForReturn({
      returnRequestId,
      merchantId: params.merchantId,
      sessionId: unlockExchangeSessionId,
    });
  }
}

export async function listMerchantOrders(merchantId: string) {
  return db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: customers.fullName,
      customerEmail: customers.email,
      status: orders.status,
      totalCents: orders.totalCents,
      currency: orders.currency,
      isSimulated: orders.isSimulated,
      placedAt: orders.placedAt,
      deliveredAt: orders.deliveredAt,
    })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(orders.merchantId, merchantId))
    .orderBy(desc(orders.placedAt));
}

export async function listMerchantCatalogAndInventory(merchantId: string) {
  const [cats, variants] = await Promise.all([
    db
      .select()
      .from(categories)
      .where(eq(categories.merchantId, merchantId))
      .orderBy(categories.sortOrder),
    db
      .select({
        variantId: productVariants.id,
        productId: products.id,
        productName: products.name,
        categoryName: categories.name,
        sku: productVariants.sku,
        variantTitle: productVariants.title,
        compatibilityGroup: productVariants.compatibilityGroup,
        priceCents: productVariants.priceCents,
        costCents: productVariants.costCents,
        currency: productVariants.currency,
        quantityOnHand: inventory.quantityOnHand,
        quantityReserved: inventory.quantityReserved,
        reorderPoint: inventory.reorderPoint,
      })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.id))
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .innerJoin(inventory, eq(inventory.variantId, productVariants.id))
      .where(eq(productVariants.merchantId, merchantId))
      .orderBy(products.name, productVariants.sku),
  ]);

  return { categories: cats, variants };
}

export async function adjustMerchantInventoryStock(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = adjustInventorySchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid stock adjustment."
    );
  }

  const { variantId, quantityDelta, note } = parsed.data;

  await db.transaction(async (tx) => {
    const [inv] = await tx
      .select()
      .from(inventory)
      .where(
        and(
          eq(inventory.merchantId, params.merchantId),
          eq(inventory.variantId, variantId)
        )
      )
      .limit(1);

    if (!inv) {
      throw new AppError("NOT_FOUND", "Inventory record not found for merchant.");
    }

    const updated = await tx
      .update(inventory)
      .set({
        quantityOnHand: sql`${inventory.quantityOnHand} + ${quantityDelta}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventory.id, inv.id),
          sql`(${inventory.quantityOnHand} + ${quantityDelta}) >= ${inventory.quantityReserved}`,
          sql`(${inventory.quantityOnHand} + ${quantityDelta}) >= 0`
        )
      )
      .returning({ id: inventory.id });

    if (updated.length === 0) {
      throw new AppError(
        "CONFLICT",
        "Adjustment would drop stock below reserved units or zero."
      );
    }

    await tx.insert(inventoryMovements).values({
      merchantId: params.merchantId,
      inventoryId: inv.id,
      variantId,
      movementType: quantityDelta > 0 ? "restock" : "adjustment",
      quantityDelta,
      reservedDelta: 0,
      referenceType: "manual",
      note,
      actorProfileId: params.actorProfileId,
    });

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "inventory.adjusted",
      entityType: "inventory",
      entityId: inv.id,
      metadataJson: { variantId, quantityDelta, note },
    });
  });
}

export async function createMerchantProduct(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = createProductSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid product data."
    );
  }

  const data = parsed.data;
  const [cat] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.id, data.categoryId),
        eq(categories.merchantId, params.merchantId)
      )
    )
    .limit(1);

  if (!cat) {
    throw new AppError("NOT_FOUND", "Category not found for this merchant.");
  }

  await db.transaction(async (tx) => {
    const [prod] = await tx
      .insert(products)
      .values({
        merchantId: params.merchantId,
        categoryId: data.categoryId,
        slug: data.slug,
        name: data.name,
        shortDescription: data.shortDescription,
        description: data.description,
        brand: data.brand,
        isReturnable: data.isReturnable,
        isActive: true,
      })
      .returning();

    await tx.insert(productImages).values({
      merchantId: params.merchantId,
      productId: prod.id,
      url: "/images/products/pulsebuds-pro.svg",
      altText: data.name,
      isPrimary: true,
      sortOrder: 0,
    });

    const [variant] = await tx
      .insert(productVariants)
      .values({
        merchantId: params.merchantId,
        productId: prod.id,
        sku: data.sku,
        title: data.variantTitle,
        compatibilityGroup: data.compatibilityGroup || null,
        priceCents: data.priceCents,
        costCents: data.costCents,
        currency: "USD",
        isActive: true,
      })
      .returning();

    const [inv] = await tx
      .insert(inventory)
      .values({
        merchantId: params.merchantId,
        variantId: variant.id,
        quantityOnHand: data.initialStock,
        quantityReserved: 0,
      })
      .returning();

    if (data.initialStock > 0) {
      await tx.insert(inventoryMovements).values({
        merchantId: params.merchantId,
        inventoryId: inv.id,
        variantId: variant.id,
        movementType: "restock",
        quantityDelta: data.initialStock,
        referenceType: "manual",
        note: "Initial product creation stock",
        actorProfileId: params.actorProfileId,
      });
    }

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "product.created",
      entityType: "product",
      entityId: prod.id,
      metadataJson: { sku: data.sku },
    });
  });
}

export async function getMerchantPolicyAndKnowledge(merchantId: string) {
  const [policyRows, docs, auditRows, prodList, unreadNotifs, indexStats] =
    await Promise.all([
      db
        .select()
        .from(returnPolicies)
        .where(
          and(
            eq(returnPolicies.merchantId, merchantId),
            eq(returnPolicies.isDefault, true)
          )
        )
        .limit(1),
      db
        .select({
          id: knowledgeDocuments.id,
          productId: knowledgeDocuments.productId,
          productName: products.name,
          sourceType: knowledgeDocuments.sourceType,
          title: knowledgeDocuments.title,
          slug: knowledgeDocuments.slug,
          content: knowledgeDocuments.content,
          isPublished: knowledgeDocuments.isPublished,
          updatedAt: knowledgeDocuments.updatedAt,
        })
        .from(knowledgeDocuments)
        .leftJoin(products, eq(knowledgeDocuments.productId, products.id))
        .where(eq(knowledgeDocuments.merchantId, merchantId))
        .orderBy(desc(knowledgeDocuments.updatedAt)),
      db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.merchantId, merchantId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(50),
      db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(eq(products.merchantId, merchantId))
        .orderBy(products.name),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(notifications)
        .where(
          and(
            eq(notifications.merchantId, merchantId),
            eq(notifications.isRead, false)
          )
        ),
      getMerchantKnowledgeIndexStats(merchantId),
    ]);

  return {
    policy: policyRows[0] ?? null,
    documents: docs,
    auditLogs: auditRows,
    products: prodList,
    unreadNotificationsCount: Number(unreadNotifs[0]?.count ?? 0),
    indexStats,
  };
}

export async function updateMerchantReturnPolicy(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = updateReturnPolicySchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid return policy fields."
    );
  }

  const d = parsed.data;
  const [updated] = await db
    .update(returnPolicies)
    .set({
      returnWindowDays: d.returnWindowDays,
      enableTroubleshooting: d.enableTroubleshooting,
      maxTroubleshootingAttempts: d.maxTroubleshootingAttempts,
      minExchangeMarginBps: d.minExchangeMarginBps,
      maxExchangeDiscountBps: d.maxExchangeDiscountBps,
      estimatedReturnShippingCents: d.estimatedReturnShippingCents,
      estimatedHandlingCostCents: d.estimatedHandlingCostCents,
      restockingFeeBps: d.restockingFeeBps,
      requireEvidenceForReasonsJson: d.requireEvidenceForReasons,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(returnPolicies.merchantId, params.merchantId),
        eq(returnPolicies.isDefault, true)
      )
    )
    .returning({ id: returnPolicies.id });

  if (!updated) {
    throw new AppError("NOT_FOUND", "Default policy not found.");
  }

  await db.insert(auditLogs).values({
    merchantId: params.merchantId,
    actorProfileId: params.actorProfileId,
    actorRole: "merchant",
    action: "policy.updated",
    entityType: "return_policy",
    entityId: updated.id,
  });
}

export async function createMerchantKnowledgeDoc(params: {
  merchantId: string;
  actorProfileId: string;
  productId: string | null;
  sourceType:
    | "manual"
    | "faq"
    | "troubleshooting"
    | "product_description"
    | "review_digest"
    | "return_policy";
  title: string;
  content: string;
}) {
  const cleanTitle = params.title.trim();
  const cleanContent = params.content.trim();
  if (cleanTitle.length < 4 || cleanContent.length < 20) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Document title and body content must be descriptive."
    );
  }

  const slug = `${cleanTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}-${Date.now().toString().slice(-4)}`;

  const paragraphs = cleanContent
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const createdDocId = await db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(knowledgeDocuments)
      .values({
        merchantId: params.merchantId,
        productId: params.productId || null,
        sourceType: params.sourceType,
        title: cleanTitle,
        slug,
        content: cleanContent,
        isPublished: true,
      })
      .returning();

    const chunks = (paragraphs.length > 0 ? paragraphs : [cleanContent]).map(
      (chunkText, idx) => ({
        merchantId: params.merchantId,
        documentId: doc.id,
        productId: params.productId || null,
        chunkIndex: idx,
        heading: `${cleanTitle} — Section ${idx + 1}`,
        content: chunkText,
        tokenCount: Math.ceil(chunkText.split(/\s+/).length * 1.3),
      })
    );

    await tx.insert(knowledgeChunks).values(chunks);

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "knowledge_doc.created",
      entityType: "knowledge_document",
      entityId: doc.id,
    });

    return doc.id;
  });

  // Best-effort pgvector embedding generation when embedding credentials are configured
  const indexResult = await indexMerchantKnowledgeChunks({
    merchantId: params.merchantId,
    documentId: createdDocId,
  }).catch(() => null);

  return { documentId: createdDocId, indexResult };
}


export async function listMerchantExchanges(merchantId: string) {
  return db
    .select({
      id: exchangeOrders.id,
      exchangeOrderNumber: exchangeOrders.exchangeOrderNumber,
      returnRequestId: returnRequests.id,
      returnNumber: returnRequests.returnNumber,
      customerName: customers.fullName,
      customerEmail: customers.email,
      status: exchangeOrders.status,
      currency: exchangeOrders.currency,
      originalCreditCents: exchangeOrders.originalCreditCents,
      replacementSubtotalCents: exchangeOrders.replacementSubtotalCents,
      discountCents: exchangeOrders.discountCents,
      customerDeltaCents: exchangeOrders.customerDeltaCents,
      isSimulated: exchangeOrders.isSimulated,
      createdAt: exchangeOrders.createdAt,
      sku: exchangeOrderItems.skuSnapshot,
      productTitle: exchangeOrderItems.productTitleSnapshot,
      variantTitle: exchangeOrderItems.variantTitleSnapshot,
      quantity: exchangeOrderItems.quantity,
    })
    .from(exchangeOrders)
    .innerJoin(
      returnRequests,
      eq(exchangeOrders.returnRequestId, returnRequests.id)
    )
    .innerJoin(customers, eq(exchangeOrders.customerId, customers.id))
    .innerJoin(
      exchangeOrderItems,
      eq(exchangeOrderItems.exchangeOrderId, exchangeOrders.id)
    )
    .where(eq(exchangeOrders.merchantId, merchantId))
    .orderBy(desc(exchangeOrders.createdAt));
}

export async function updateMerchantExchangeOrderStatus(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = updateExchangeOrderStatusSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid exchange status payload."
    );
  }

  const { exchangeOrderId, status, note } = parsed.data;

  await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(exchangeOrders)
      .where(
        and(
          eq(exchangeOrders.id, exchangeOrderId),
          eq(exchangeOrders.merchantId, params.merchantId)
        )
      )
      .limit(1);

    if (!existing) {
      throw new AppError("NOT_FOUND", "Exchange order not found for merchant.");
    }

    await tx
      .update(exchangeOrders)
      .set({ status, updatedAt: new Date() })
      .where(eq(exchangeOrders.id, existing.id));

    await tx.insert(exchangeStatusHistory).values({
      merchantId: params.merchantId,
      exchangeOrderId: existing.id,
      fromStatus: existing.status,
      toStatus: status,
      actorProfileId: params.actorProfileId,
      note,
    });

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: `exchange_order.status.${status}`,
      entityType: "exchange_order",
      entityId: existing.id,
      metadataJson: { fromStatus: existing.status, toStatus: status, note },
    });
  });
}

export async function getMerchantSettingsAndNotifications(
  merchantId: string,
  profileId: string
) {
  const [settingsRows, notifRows] = await Promise.all([
    db
      .select()
      .from(merchantSettings)
      .where(eq(merchantSettings.merchantId, merchantId))
      .limit(1),
    db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.merchantId, merchantId),
          eq(notifications.recipientProfileId, profileId)
        )
      )
      .orderBy(desc(notifications.createdAt))
      .limit(40),
  ]);

  return {
    settings: settingsRows[0] ?? null,
    notifications: notifRows,
    unreadCount: notifRows.filter((n) => !n.isRead).length,
  };
}

export async function updateMerchantSettings(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
}) {
  const parsed = updateMerchantSettingsSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid merchant settings."
    );
  }

  const d = parsed.data;
  const now = new Date();
  const [updated] = await db
    .insert(merchantSettings)
    .values({
      merchantId: params.merchantId,
      storefrontTagline: d.storefrontTagline,
      supportHours: d.supportHours,
      maxEvidenceUploadMb: d.maxEvidenceUploadMb,
      allowCustomerSelfSkipTroubleshooting: d.allowCustomerSelfSkipTroubleshooting,
      autoEscalateHighValueCents: d.autoEscalateHighValueCents,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: merchantSettings.merchantId,
      set: {
        storefrontTagline: d.storefrontTagline,
        supportHours: d.supportHours,
        maxEvidenceUploadMb: d.maxEvidenceUploadMb,
        allowCustomerSelfSkipTroubleshooting:
          d.allowCustomerSelfSkipTroubleshooting,
        autoEscalateHighValueCents: d.autoEscalateHighValueCents,
        updatedAt: now,
      },
    })
    .returning({ id: merchantSettings.id });

  await db.insert(auditLogs).values({
    merchantId: params.merchantId,
    actorProfileId: params.actorProfileId,
    actorRole: "merchant",
    action: "merchant_settings.updated",
    entityType: "merchant_settings",
    entityId: updated.id,
  });
}

export async function markMerchantNotificationRead(params: {
  merchantId: string;
  profileId: string;
  notificationId?: string;
}) {
  await db
    .update(notifications)
    .set({ isRead: true })
    .where(
      and(
        eq(notifications.merchantId, params.merchantId),
        eq(notifications.recipientProfileId, params.profileId),
        params.notificationId
          ? eq(notifications.id, params.notificationId)
          : undefined
      )
    );
}

export async function listMerchantAISessions(merchantId: string) {
  const sessions = await db
    .select({
      id: aiSessions.id,
      returnRequestId: aiSessions.returnRequestId,
      engineName: aiSessions.engineName,
      provider: aiSessions.provider,
      modelId: aiSessions.modelId,
      status: aiSessions.status,
      inputSummaryJson: aiSessions.inputSummaryJson,
      decisionSummary: aiSessions.decisionSummary,
      latencyMs: aiSessions.latencyMs,
      tokenUsageJson: aiSessions.tokenUsageJson,
      errorMessage: aiSessions.errorMessage,
      createdAt: aiSessions.createdAt,
      completedAt: aiSessions.completedAt,
    })
    .from(aiSessions)
    .where(eq(aiSessions.merchantId, merchantId))
    .orderBy(desc(aiSessions.createdAt))
    .limit(40);

  const sessionIds = sessions.map((s) => s.id);
  const events =
    sessionIds.length > 0
      ? await db
          .select({
            id: aiToolEvents.id,
            aiSessionId: aiToolEvents.aiSessionId,
            toolName: aiToolEvents.toolName,
            status: aiToolEvents.status,
            durationMs: aiToolEvents.durationMs,
            errorMessage: aiToolEvents.errorMessage,
            createdAt: aiToolEvents.createdAt,
          })
          .from(aiToolEvents)
          .where(inArray(aiToolEvents.aiSessionId, sessionIds))
          .orderBy(asc(aiToolEvents.createdAt))
      : [];

  const eventsBySession = new Map<string, typeof events>();
  for (const ev of events) {
    const arr = eventsBySession.get(ev.aiSessionId) ?? [];
    arr.push(ev);
    eventsBySession.set(ev.aiSessionId, arr);
  }

  return sessions.map((s) => ({
    ...s,
    executionMode:
      typeof s.inputSummaryJson?.executionMode === "string"
        ? s.inputSummaryJson.executionMode
        : s.provider === "deterministic"
          ? "deterministic"
          : "ai",
    fallbackReason:
      typeof s.inputSummaryJson?.fallbackReason === "string"
        ? s.inputSummaryJson.fallbackReason
        : null,
    toolEvents: eventsBySession.get(s.id) ?? [],
  }));
}
