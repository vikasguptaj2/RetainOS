import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  orderItems,
  productReviews,
  products,
  productVariants,
  returnItems,
  rootCauseFindings,
} from "@/db/schema";
import type { ReturnReason } from "@/features/returns/state-machine";
import { AppError } from "@/lib/utils/errors";

/**
 * Computes deterministic SKU-level root cause intelligence from return_items,
 * order_items, and product_reviews. Distinguishes computed database findings
 * from optional future AI explanations.
 */
export async function recomputeMerchantRootCauseFindings(
  merchantId: string,
  actorProfileId?: string
) {
  const [orderedRows, returnedRows, reviewRows] = await Promise.all([
    db
      .select({
        variantId: productVariants.id,
        productId: products.id,
        productName: products.name,
        sku: productVariants.sku,
        orderCount: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int`,
      })
      .from(orderItems)
      .innerJoin(productVariants, eq(orderItems.variantId, productVariants.id))
      .innerJoin(products, eq(orderItems.productId, products.id))
      .where(eq(orderItems.merchantId, merchantId))
      .groupBy(productVariants.id, products.id, products.name, productVariants.sku),
    db
      .select({
        variantId: productVariants.id,
        productId: products.id,
        sku: productVariants.sku,
        reason: returnItems.reason,
        returnCount: sql<number>`coalesce(sum(${returnItems.quantity}), 0)::int`,
      })
      .from(returnItems)
      .innerJoin(productVariants, eq(returnItems.variantId, productVariants.id))
      .innerJoin(products, eq(productVariants.productId, products.id))
      .where(eq(returnItems.merchantId, merchantId))
      .groupBy(
        productVariants.id,
        products.id,
        productVariants.sku,
        returnItems.reason
      ),
    db
      .select({
        productId: productReviews.productId,
        rating: productReviews.rating,
        sentimentTagsJson: productReviews.sentimentTagsJson,
      })
      .from(productReviews)
      .where(eq(productReviews.merchantId, merchantId)),
  ]);

  const orderedBySku = new Map(
    orderedRows.map((r) => [
      r.sku,
      {
        orderCount: Number(r.orderCount),
        productName: r.productName,
        variantId: r.variantId,
        productId: r.productId,
      },
    ])
  );

  const reviewSignalsByProduct = new Map<string, string[]>();
  for (const rev of reviewRows) {
    if (rev.rating <= 4 && rev.sentimentTagsJson.length > 0) {
      const curr = reviewSignalsByProduct.get(rev.productId) ?? [];
      curr.push(...rev.sentimentTagsJson);
      reviewSignalsByProduct.set(rev.productId, curr);
    }
  }

  let upsertedCount = 0;

  for (const ret of returnedRows) {
    const returnCount = Number(ret.returnCount);
    const orderedInfo = orderedBySku.get(ret.sku);
    const orderCount = Math.max(orderedInfo?.orderCount ?? returnCount, 1);
    const returnRateBps = Math.round((returnCount * 10_000) / orderCount);

    // Flag any SKU with >= 2 returns OR >= 20% return rate
    if (returnCount < 2 && returnRateBps < 2000) continue;

    const signals = reviewSignalsByProduct.get(ret.productId) ?? [];
    const severity =
      returnRateBps >= 5000 || returnCount >= 4
        ? "high"
        : returnRateBps >= 2500
          ? "medium"
          : "low";

    const productName = orderedInfo?.productName ?? ret.sku;
    const reasonLabel = ret.reason.replaceAll("_", " ");
    const summary = `${productName} (${ret.sku}) shows ${returnCount} return(s) across ${orderCount} ordered unit(s) (${(
      returnRateBps / 100
    ).toFixed(1)}%) citing "${reasonLabel}".`;

    const recommendedAction =
      ret.reason === "compatibility"
        ? "Surface compatibility badge on PDP and prioritize higher-spec exchange candidate."
        : ret.reason === "not_working" || ret.reason === "defective"
          ? "Inspect QA batch/packaging inserts and surface manual reset steps at return initiation."
          : ret.reason === "size_fit"
            ? "Clarify sizing guide on storefront and enable zero-fee variant size swaps."
            : "Review incoming return evidence photos and inspect supplier batch quality.";

    await db
      .insert(rootCauseFindings)
      .values({
        merchantId,
        productId: ret.productId,
        variantId: ret.variantId,
        sku: ret.sku,
        dominantReason: ret.reason as ReturnReason,
        severity,
        status: "open",
        returnCount,
        orderCount,
        returnRateBps,
        reviewSignalsCount: signals.length,
        sourceMode: "deterministic",
        summary,
        evidenceDigestJson: {
          signals: [...new Set(signals)],
          computedAt: new Date().toISOString(),
        },
        recommendedAction,
      })
      .onConflictDoUpdate({
        target: [
          rootCauseFindings.merchantId,
          rootCauseFindings.sku,
          rootCauseFindings.dominantReason,
        ],
        set: {
          severity,
          returnCount,
          orderCount,
          returnRateBps,
          reviewSignalsCount: signals.length,
          summary,
          recommendedAction,
          updatedAt: new Date(),
        },
      });

    upsertedCount += 1;
  }

  if (actorProfileId) {
    await db.insert(auditLogs).values({
      merchantId,
      actorProfileId,
      actorRole: "merchant",
      action: "root_cause.recomputed",
      entityType: "merchant",
      entityId: merchantId,
      metadataJson: { upsertedCount },
    });
  }

  return upsertedCount;
}

export async function listMerchantRootCauseFindings(merchantId: string) {
  return db
    .select({
      id: rootCauseFindings.id,
      productId: rootCauseFindings.productId,
      productName: products.name,
      sku: rootCauseFindings.sku,
      dominantReason: rootCauseFindings.dominantReason,
      severity: rootCauseFindings.severity,
      status: rootCauseFindings.status,
      returnCount: rootCauseFindings.returnCount,
      orderCount: rootCauseFindings.orderCount,
      returnRateBps: rootCauseFindings.returnRateBps,
      reviewSignalsCount: rootCauseFindings.reviewSignalsCount,
      sourceMode: rootCauseFindings.sourceMode,
      summary: rootCauseFindings.summary,
      evidenceDigestJson: rootCauseFindings.evidenceDigestJson,
      recommendedAction: rootCauseFindings.recommendedAction,
      updatedAt: rootCauseFindings.updatedAt,
    })
    .from(rootCauseFindings)
    .innerJoin(products, eq(rootCauseFindings.productId, products.id))
    .where(eq(rootCauseFindings.merchantId, merchantId))
    .orderBy(desc(rootCauseFindings.returnRateBps));
}

export async function updateRootCauseStatus(params: {
  merchantId: string;
  findingId: string;
  status: "open" | "investigating" | "mitigated" | "dismissed";
  actorProfileId: string;
}) {
  const [updated] = await db
    .update(rootCauseFindings)
    .set({ status: params.status, updatedAt: new Date() })
    .where(
      and(
        eq(rootCauseFindings.id, params.findingId),
        eq(rootCauseFindings.merchantId, params.merchantId)
      )
    )
    .returning({ id: rootCauseFindings.id });

  if (!updated) {
    throw new AppError("NOT_FOUND", "Root cause finding not found for this merchant.");
  }

  await db.insert(auditLogs).values({
    merchantId: params.merchantId,
    actorProfileId: params.actorProfileId,
    actorRole: "merchant",
    action: "root_cause.status_updated",
    entityType: "root_cause_finding",
    entityId: updated.id,
    metadataJson: { status: params.status },
  });
}
