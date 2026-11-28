import "server-only";
import { tool } from "ai";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  inventory,
  orderItems,
  orders,
  productReviews,
  products,
  productVariants,
  returnEvidence,
  returnPolicies,
  returnRequests,
} from "@/db/schema";
import {
  RETAIN_TOOL_CONTRACTS,
  toolInputSchemas,
} from "@/ai/tools/contracts";
import {
  recordAIToolEvent,
  type AISessionHandle,
} from "@/ai/orchestration/telemetry";
import { retrieveKnowledgeForTroubleshooting } from "@/ai/retrieval/knowledge";
import { determineNextStepAfterEligibility } from "@/features/returns/state-machine";
import {
  evaluateExchangeCandidates,
  type EvaluatedExchangeOffer,
  type ExchangeCandidateInput,
  type ExchangePolicyBounds,
  type ExchangeSourceContext,
} from "@/features/exchanges/margin-calculator";

export interface AuthorizedToolContext {
  merchantId: string;
  customerId?: string | null;
  actorProfileId?: string | null;
  returnRequestId?: string | null;
  session: AISessionHandle;
  exchangePool?: {
    source: ExchangeSourceContext;
    candidates: ExchangeCandidateInput[];
    policy: ExchangePolicyBounds;
    preEvaluatedOffers?: EvaluatedExchangeOffer[];
  };
}

async function runTrackedTool<TInput extends Record<string, unknown>, TResult>(
  ctx: AuthorizedToolContext,
  toolName: string,
  input: TInput,
  summarizeOutput: (res: TResult) => Record<string, unknown>,
  fn: () => Promise<TResult>
): Promise<TResult> {
  const startedAt = Date.now();
  try {
    const result = await fn();
    await recordAIToolEvent({
      session: ctx.session,
      toolName,
      status: "succeeded",
      durationMs: Date.now() - startedAt,
      inputJson: input,
      outputSummaryJson: summarizeOutput(result),
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Tool execution failed";
    await recordAIToolEvent({
      session: ctx.session,
      toolName,
      status: "failed",
      durationMs: Date.now() - startedAt,
      inputJson: input,
      outputSummaryJson: { error: msg },
      errorMessage: msg,
    });
    throw err;
  }
}

/**
 * Builds tenant- and customer-authorized Vercel AI SDK tool executors that log
 * every invocation to `ai_tool_events` and never expose internal COGS/margins.
 */
export function createAuthorizedReadTools(ctx: AuthorizedToolContext) {
  return {
    getOrder: tool({
      description: RETAIN_TOOL_CONTRACTS.getOrder.description,
      inputSchema: toolInputSchemas.getOrder,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "getOrder",
          input,
          (r) => ({ found: r.found, status: r.status }),
          async () => {
            const [order] = await db
              .select({
                id: orders.id,
                orderNumber: orders.orderNumber,
                status: orders.status,
                currency: orders.currency,
                totalCents: orders.totalCents,
                deliveredAt: orders.deliveredAt,
                placedAt: orders.placedAt,
              })
              .from(orders)
              .where(
                and(
                  eq(orders.id, input.orderId),
                  eq(orders.merchantId, ctx.merchantId),
                  ctx.customerId ? eq(orders.customerId, ctx.customerId) : undefined
                )
              )
              .limit(1);

            if (!order) {
              return { found: false as const, status: null };
            }
            return {
              found: true as const,
              orderId: order.id,
              orderNumber: order.orderNumber,
              status: order.status,
              currency: order.currency,
              totalCents: order.totalCents,
              deliveredAt: order.deliveredAt?.toISOString() ?? null,
              placedAt: order.placedAt.toISOString(),
            };
          }
        ),
    }),

    getOrderItem: tool({
      description: RETAIN_TOOL_CONTRACTS.getOrderItem.description,
      inputSchema: toolInputSchemas.getOrderItem,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "getOrderItem",
          input,
          (r) => ({ found: r.found }),
          async () => {
            const [row] = await db
              .select({
                id: orderItems.id,
                orderId: orderItems.orderId,
                variantId: orderItems.variantId,
                productId: orderItems.productId,
                sku: orderItems.skuSnapshot,
                title: orderItems.productTitleSnapshot,
                variantTitle: orderItems.variantTitleSnapshot,
                quantity: orderItems.quantity,
                unitPriceCents: orderItems.unitPriceCents,
                currency: orders.currency,
              })
              .from(orderItems)
              .innerJoin(orders, eq(orderItems.orderId, orders.id))
              .where(
                and(
                  eq(orderItems.id, input.orderItemId),
                  eq(orderItems.merchantId, ctx.merchantId),
                  ctx.customerId ? eq(orders.customerId, ctx.customerId) : undefined
                )
              )
              .limit(1);

            return row ? { found: true as const, ...row } : { found: false as const };
          }
        ),
    }),

    getReturnPolicy: tool({
      description: RETAIN_TOOL_CONTRACTS.getReturnPolicy.description,
      inputSchema: toolInputSchemas.getReturnPolicy,
      execute: async () =>
        runTrackedTool(
          ctx,
          "getReturnPolicy",
          { merchantId: ctx.merchantId },
          (r) => ({ found: r.found }),
          async () => {
            // Strictly ignore arbitrary merchantId arguments; always pin to ctx.merchantId
            const [policy] = await db
              .select({
                returnWindowDays: returnPolicies.returnWindowDays,
                enableTroubleshooting: returnPolicies.enableTroubleshooting,
                maxTroubleshootingAttempts:
                  returnPolicies.maxTroubleshootingAttempts,
                restockingFeeBps: returnPolicies.restockingFeeBps,
                requireEvidenceForReasonsJson:
                  returnPolicies.requireEvidenceForReasonsJson,
              })
              .from(returnPolicies)
              .where(
                and(
                  eq(returnPolicies.merchantId, ctx.merchantId),
                  eq(returnPolicies.isDefault, true)
                )
              )
              .limit(1);

            return policy
              ? { found: true as const, policy }
              : { found: false as const };
          }
        ),
    }),

    validateReturnEligibility: tool({
      description: RETAIN_TOOL_CONTRACTS.validateReturnEligibility.description,
      inputSchema: toolInputSchemas.validateReturnEligibility,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "validateReturnEligibility",
          input,
          (r) => ({ eligible: r.eligible }),
          async () => {
            const [order] = await db
              .select()
              .from(orders)
              .where(
                and(
                  eq(orders.id, input.orderId),
                  eq(orders.merchantId, ctx.merchantId),
                  ctx.customerId ? eq(orders.customerId, ctx.customerId) : undefined
                )
              )
              .limit(1);

            if (!order) {
              return { eligible: false, reason: "Order not found for tenant/customer." };
            }

            const [policy] = await db
              .select()
              .from(returnPolicies)
              .where(
                and(
                  eq(returnPolicies.merchantId, ctx.merchantId),
                  eq(returnPolicies.isDefault, true)
                )
              )
              .limit(1);

            if (order.status !== "delivered" || !order.deliveredAt) {
              return {
                eligible: false,
                reason: "Only delivered orders are eligible for return initiation.",
              };
            }

            const policyWindowDays = policy?.returnWindowDays ?? 30;
            const daysSinceDelivery = Math.floor(
              (Date.now() - order.deliveredAt.getTime()) / (1000 * 60 * 60 * 24)
            );
            if (daysSinceDelivery > policyWindowDays) {
              return {
                eligible: false,
                reason: `Return window (${policyWindowDays} days) expired ${daysSinceDelivery} days after delivery.`,
              };
            }

            const plan = determineNextStepAfterEligibility({
              reason: input.reason,
              requireEvidenceReasons:
                policy?.requireEvidenceForReasonsJson ?? [
                  "damaged",
                  "defective",
                  "wrong_item",
                ],
              enableTroubleshooting: policy?.enableTroubleshooting ?? true,
            });

            return {
              eligible: true,
              daysSinceDelivery,
              policyWindowDays,
              ...plan,
            };
          }
        ),
    }),

    retrieveKnowledge: tool({
      description: RETAIN_TOOL_CONTRACTS.retrieveKnowledge.description,
      inputSchema: toolInputSchemas.retrieveKnowledge,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "retrieveKnowledge",
          input,
          (r) => ({ count: r.matches.length }),
          async () => {
            const matches = await retrieveKnowledgeForTroubleshooting({
              merchantId: ctx.merchantId,
              productId: input.productId,
              queryText: input.queryText,
              limit: input.limit,
            });
            return {
              matches: matches.map((m) => ({
                documentId: m.documentId,
                documentTitle: m.documentTitle,
                heading: m.heading,
                content: m.content.slice(0, 600),
                retrievalMode: m.retrievalMode,
                rankScore: m.rankScore,
              })),
            };
          }
        ),
    }),

    retrieveProductReviews: tool({
      description: RETAIN_TOOL_CONTRACTS.retrieveProductReviews.description,
      inputSchema: toolInputSchemas.retrieveProductReviews,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "retrieveProductReviews",
          input,
          (r) => ({ count: r.reviews.length }),
          async () => {
            const reviews = await db
              .select({
                rating: productReviews.rating,
                title: productReviews.title,
                body: productReviews.body,
                sentimentTags: productReviews.sentimentTagsJson,
              })
              .from(productReviews)
              .where(
                and(
                  eq(productReviews.merchantId, ctx.merchantId),
                  eq(productReviews.productId, input.productId),
                  sql`${productReviews.rating} <= ${input.maxRating}`
                )
              )
              .orderBy(desc(productReviews.createdAt))
              .limit(6);

            return { reviews };
          }
        ),
    }),

    getInventory: tool({
      description: RETAIN_TOOL_CONTRACTS.getInventory.description,
      inputSchema: toolInputSchemas.getInventory,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "getInventory",
          input,
          (r) => ({ found: r.found, availableStock: r.availableStock }),
          async () => {
            const [row] = await db
              .select({
                variantId: productVariants.id,
                sku: productVariants.sku,
                quantityOnHand: inventory.quantityOnHand,
                quantityReserved: inventory.quantityReserved,
              })
              .from(inventory)
              .innerJoin(
                productVariants,
                eq(inventory.variantId, productVariants.id)
              )
              .where(
                and(
                  eq(inventory.merchantId, ctx.merchantId),
                  eq(inventory.variantId, input.variantId)
                )
              )
              .limit(1);

            if (!row) {
              return { found: false as const, availableStock: 0 };
            }
            return {
              found: true as const,
              variantId: row.variantId,
              sku: row.sku,
              availableStock: Math.max(
                0,
                row.quantityOnHand - row.quantityReserved
              ),
            };
          }
        ),
    }),

    findExchangeCandidates: tool({
      description: RETAIN_TOOL_CONTRACTS.findExchangeCandidates.description,
      inputSchema: toolInputSchemas.findExchangeCandidates,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "findExchangeCandidates",
          input,
          (r) => ({ candidateCount: r.candidates.length }),
          async () => {
            if (ctx.exchangePool?.preEvaluatedOffers) {
              return {
                candidates: ctx.exchangePool.preEvaluatedOffers.map((o) => ({
                  variantId: o.variantId,
                  productId: o.productId,
                  sku: o.sku,
                  productName: o.productName,
                  variantTitle: o.variantTitle,
                  availableStock: o.availableStock,
                  offeredVariantPriceCents: o.offeredVariantPriceCents,
                  discountCents: o.discountCents,
                  netPriceDifferenceCents: o.netPriceDifferenceCents,
                })),
              };
            }

            const rows = await db
              .select({
                variantId: productVariants.id,
                productId: products.id,
                sku: productVariants.sku,
                productName: products.name,
                variantTitle: productVariants.title,
                compatibilityGroup: productVariants.compatibilityGroup,
                priceCents: productVariants.priceCents,
                quantityOnHand: inventory.quantityOnHand,
                quantityReserved: inventory.quantityReserved,
              })
              .from(productVariants)
              .innerJoin(products, eq(productVariants.productId, products.id))
              .innerJoin(inventory, eq(inventory.variantId, productVariants.id))
              .where(
                and(
                  eq(productVariants.merchantId, ctx.merchantId),
                  eq(products.categoryId, input.categoryId),
                  eq(productVariants.isActive, true),
                  eq(products.isActive, true)
                )
              );

            return {
              candidates: rows
                .filter(
                  (r) =>
                    r.variantId !== input.returnedVariantId &&
                    r.quantityOnHand - r.quantityReserved > 0
                )
                .map((r) => ({
                  variantId: r.variantId,
                  productId: r.productId,
                  sku: r.sku,
                  productName: r.productName,
                  variantTitle: r.variantTitle,
                  availableStock: Math.max(0, r.quantityOnHand - r.quantityReserved),
                  priceCents: r.priceCents,
                })),
            };
          }
        ),
    }),

    calculateExchangeMargin: tool({
      description: RETAIN_TOOL_CONTRACTS.calculateExchangeMargin.description,
      inputSchema: toolInputSchemas.calculateExchangeMargin,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "calculateExchangeMargin",
          input,
          (r) => ({ approvedCount: r.approvedCandidates.length }),
          async () => {
            if (!ctx.exchangePool) {
              return { approvedCandidates: [] };
            }
            const vetted =
              ctx.exchangePool.preEvaluatedOffers ??
              evaluateExchangeCandidates({
                source: ctx.exchangePool.source,
                candidates: ctx.exchangePool.candidates,
                policy: ctx.exchangePool.policy,
                maxOffers: 8,
              });

            // Never leak raw COGS or margin basis points into customer-visible prompt payloads
            return {
              approvedCandidates: vetted.map((o) => ({
                variantId: o.variantId,
                productId: o.productId,
                sku: o.sku,
                productName: o.productName,
                variantTitle: o.variantTitle,
                availableStock: o.availableStock,
                offeredVariantPriceCents: o.offeredVariantPriceCents,
                discountCents: o.discountCents,
                netPriceDifferenceCents: o.netPriceDifferenceCents,
                defaultReason: o.offerReason,
              })),
            };
          }
        ),
    }),

    assessEvidenceMetadata: tool({
      description: RETAIN_TOOL_CONTRACTS.assessEvidence.description,
      inputSchema: toolInputSchemas.assessEvidence,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "assessEvidence",
          input,
          (r) => ({ fileCount: r.files.length }),
          async () => {
            const [ret] = await db
              .select({ id: returnRequests.id })
              .from(returnRequests)
              .where(
                and(
                  eq(returnRequests.id, input.returnRequestId),
                  eq(returnRequests.merchantId, ctx.merchantId),
                  ctx.customerId
                    ? eq(returnRequests.customerId, ctx.customerId)
                    : undefined
                )
              )
              .limit(1);

            if (!ret) return { files: [] };

            const files = await db
              .select({
                id: returnEvidence.id,
                fileName: returnEvidence.fileName,
                mimeType: returnEvidence.mimeType,
                caption: returnEvidence.caption,
              })
              .from(returnEvidence)
              .where(
                and(
                  eq(returnEvidence.returnRequestId, ret.id),
                  eq(returnEvidence.merchantId, ctx.merchantId),
                  isNull(returnEvidence.deletedAt),
                  input.evidenceIds.length > 0
                    ? inArray(returnEvidence.id, input.evidenceIds)
                    : undefined
                )
              )
              .limit(6);

            return { files };
          }
        ),
    }),
  };
}
