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
  returnRequests,
  rootCauseFindings,
} from "@/db/schema";
import type { ReturnReason } from "@/features/returns/state-machine";
import { AppError } from "@/lib/utils/errors";

export interface ComputedRootCauseCandidate {
  merchantId: string;
  productId: string;
  variantId: string;
  productName: string;
  sku: string;
  dominantReason: ReturnReason;
  severity: "low" | "medium" | "high";
  returnCount: number;
  orderCount: number;
  returnRateBps: number;
  reviewSignalsCount: number;
  uniqueTags: string[];
  reviewExcerpts: string[];
  returnNotes: string[];
  deterministicSummary: string;
  deterministicRecommendation: string;
}

export interface RootCauseAISynthesisOverride {
  sku: string;
  dominantReason: ReturnReason;
  themeTitle: string;
  hypothesisSummary: string;
  complaintThemes: string[];
  supportingEvidence: string[];
  actionableRecommendation: string;
  provider: string;
  modelId: string;
  isMockedTest?: boolean;
}

/**
 * Computes authoritative SQL statistics for recurring high-return SKUs without
 * invoking any LLM. Always keeps counts, rates, and severities exact.
 */
export async function computeMerchantRootCauseCandidates(
  merchantId: string
): Promise<ComputedRootCauseCandidate[]> {
  const [orderedRows, returnedRows, reviewRows, returnNoteRows] =
    await Promise.all([
      db
        .select({
          variantId: productVariants.id,
          productId: products.id,
          productName: products.name,
          sku: productVariants.sku,
          orderCount: sql<number>`coalesce(sum(${orderItems.quantity}), 0)::int`,
        })
        .from(orderItems)
        .innerJoin(
          productVariants,
          eq(orderItems.variantId, productVariants.id)
        )
        .innerJoin(products, eq(orderItems.productId, products.id))
        .where(eq(orderItems.merchantId, merchantId))
        .groupBy(
          productVariants.id,
          products.id,
          products.name,
          productVariants.sku
        ),
      db
        .select({
          variantId: productVariants.id,
          productId: products.id,
          sku: productVariants.sku,
          reason: returnItems.reason,
          returnCount: sql<number>`coalesce(sum(${returnItems.quantity}), 0)::int`,
        })
        .from(returnItems)
        .innerJoin(
          productVariants,
          eq(returnItems.variantId, productVariants.id)
        )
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
          title: productReviews.title,
          body: productReviews.body,
          sentimentTagsJson: productReviews.sentimentTagsJson,
        })
        .from(productReviews)
        .where(eq(productReviews.merchantId, merchantId))
        .orderBy(desc(productReviews.createdAt)),
      db
        .select({
          sku: productVariants.sku,
          reason: returnItems.reason,
          customerNote: returnRequests.customerNote,
          conditionNote: returnItems.conditionNote,
        })
        .from(returnItems)
        .innerJoin(
          returnRequests,
          eq(returnItems.returnRequestId, returnRequests.id)
        )
        .innerJoin(
          productVariants,
          eq(returnItems.variantId, productVariants.id)
        )
        .where(eq(returnItems.merchantId, merchantId))
        .orderBy(desc(returnItems.createdAt))
        .limit(80),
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
  const reviewExcerptsByProduct = new Map<string, string[]>();
  for (const rev of reviewRows) {
    if (rev.rating <= 4) {
      if (rev.sentimentTagsJson.length > 0) {
        const curr = reviewSignalsByProduct.get(rev.productId) ?? [];
        curr.push(...rev.sentimentTagsJson);
        reviewSignalsByProduct.set(rev.productId, curr);
      }
      const excerpts = reviewExcerptsByProduct.get(rev.productId) ?? [];
      if (excerpts.length < 4) {
        excerpts.push(
          `[${rev.rating}/5] ${rev.title}: ${rev.body.slice(0, 180)}`
        );
        reviewExcerptsByProduct.set(rev.productId, excerpts);
      }
    }
  }

  const notesBySkuReason = new Map<string, string[]>();
  for (const noteRow of returnNoteRows) {
    const key = `${noteRow.sku}::${noteRow.reason}`;
    const list = notesBySkuReason.get(key) ?? [];
    const combined = [noteRow.customerNote, noteRow.conditionNote]
      .filter(Boolean)
      .join(" / ")
      .trim();
    if (combined && list.length < 5) {
      list.push(combined.slice(0, 200));
      notesBySkuReason.set(key, list);
    }
  }

  const results: ComputedRootCauseCandidate[] = [];

  for (const ret of returnedRows) {
    const returnCount = Number(ret.returnCount);
    const orderedInfo = orderedBySku.get(ret.sku);
    const orderCount = Math.max(orderedInfo?.orderCount ?? returnCount, 1);
    const returnRateBps = Math.round((returnCount * 10_000) / orderCount);

    // Flag any SKU with >= 2 returns OR >= 20% return rate
    if (returnCount < 2 && returnRateBps < 2000) continue;

    const rawSignals = reviewSignalsByProduct.get(ret.productId) ?? [];
    const severity: "low" | "medium" | "high" =
      returnRateBps >= 5000 || returnCount >= 4
        ? "high"
        : returnRateBps >= 2500
          ? "medium"
          : "low";

    const productName = orderedInfo?.productName ?? ret.sku;
    const reasonLabel = ret.reason.replaceAll("_", " ");
    const deterministicSummary = `${productName} (${ret.sku}) shows ${returnCount} return(s) across ${orderCount} ordered unit(s) (${(
      returnRateBps / 100
    ).toFixed(1)}%) citing "${reasonLabel}".`;

    const deterministicRecommendation =
      ret.reason === "compatibility"
        ? "Surface compatibility badge on PDP and prioritize higher-spec exchange candidate."
        : ret.reason === "not_working" || ret.reason === "defective"
          ? "Inspect QA batch/packaging inserts and surface manual reset steps at return initiation."
          : ret.reason === "size_fit"
            ? "Clarify sizing guide on storefront and enable zero-fee variant size swaps."
            : "Review incoming return evidence photos and inspect supplier batch quality.";

    results.push({
      merchantId,
      productId: ret.productId,
      variantId: ret.variantId,
      productName,
      sku: ret.sku,
      dominantReason: ret.reason as ReturnReason,
      severity,
      returnCount,
      orderCount,
      returnRateBps,
      reviewSignalsCount: rawSignals.length,
      uniqueTags: [...new Set(rawSignals)],
      reviewExcerpts: reviewExcerptsByProduct.get(ret.productId) ?? [],
      returnNotes:
        notesBySkuReason.get(`${ret.sku}::${ret.reason}`) ?? [],
      deterministicSummary,
      deterministicRecommendation,
    });
  }

  return results;
}

/**
 * Persists SQL-calculated root cause findings alongside optional verified AI
 * hypothesis synthesis while strictly preserving database numeric facts.
 */
export async function persistMerchantRootCauseFindings(params: {
  merchantId: string;
  candidates: ComputedRootCauseCandidate[];
  aiSyntheses?: Map<string, RootCauseAISynthesisOverride>;
  actorProfileId?: string;
}): Promise<number> {
  let upsertedCount = 0;
  const computedAt = new Date().toISOString();

  for (const item of params.candidates) {
    const key = `${item.sku}::${item.dominantReason}`;
    const aiOverlay = params.aiSyntheses?.get(key) ?? null;

    const sourceMode =
      aiOverlay && !aiOverlay.isMockedTest ? "ai" : "deterministic";
    const summary = aiOverlay
      ? aiOverlay.hypothesisSummary
      : item.deterministicSummary;
    const recommendedAction = aiOverlay
      ? aiOverlay.actionableRecommendation
      : item.deterministicRecommendation;

    const evidenceDigestJson: Record<string, unknown> = {
      signals: item.uniqueTags,
      computedAt,
      statisticalFacts: {
        returnCount: item.returnCount,
        orderCount: item.orderCount,
        returnRateBps: item.returnRateBps,
        returnRatePercent: Number((item.returnRateBps / 100).toFixed(1)),
        reviewSignalsCount: item.reviewSignalsCount,
        computedSeverity: item.severity,
        signals: item.uniqueTags,
      },
      aiHypothesis: aiOverlay
        ? {
            themeTitle: aiOverlay.themeTitle,
            complaintThemes: aiOverlay.complaintThemes,
            supportingEvidence: aiOverlay.supportingEvidence,
            actionableRecommendation: aiOverlay.actionableRecommendation,
            provider: aiOverlay.provider,
            modelId: aiOverlay.modelId,
            isMockedTest: Boolean(aiOverlay.isMockedTest),
          }
        : null,
    };

    await db
      .insert(rootCauseFindings)
      .values({
        merchantId: params.merchantId,
        productId: item.productId,
        variantId: item.variantId,
        sku: item.sku,
        dominantReason: item.dominantReason,
        severity: item.severity,
        status: "open",
        returnCount: item.returnCount,
        orderCount: item.orderCount,
        returnRateBps: item.returnRateBps,
        reviewSignalsCount: item.reviewSignalsCount,
        sourceMode,
        summary,
        evidenceDigestJson,
        recommendedAction,
      })
      .onConflictDoUpdate({
        target: [
          rootCauseFindings.merchantId,
          rootCauseFindings.sku,
          rootCauseFindings.dominantReason,
        ],
        set: {
          severity: item.severity,
          returnCount: item.returnCount,
          orderCount: item.orderCount,
          returnRateBps: item.returnRateBps,
          reviewSignalsCount: item.reviewSignalsCount,
          sourceMode,
          summary,
          evidenceDigestJson,
          recommendedAction,
          updatedAt: new Date(),
        },
      });

    upsertedCount += 1;
  }

  if (params.actorProfileId) {
    await db.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "root_cause.recomputed",
      entityType: "merchant",
      entityId: params.merchantId,
      metadataJson: {
        upsertedCount,
        aiSynthesizedCount: params.aiSyntheses?.size ?? 0,
      },
    });
  }

  return upsertedCount;
}

/**
 * Deterministic SQL recomputation helper (preserves exact prior export signature).
 */
export async function recomputeMerchantRootCauseFindings(
  merchantId: string,
  actorProfileId?: string
) {
  const candidates = await computeMerchantRootCauseCandidates(merchantId);
  return persistMerchantRootCauseFindings({
    merchantId,
    candidates,
    actorProfileId,
  });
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
    throw new AppError(
      "NOT_FOUND",
      "Root cause finding not found for this merchant."
    );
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
