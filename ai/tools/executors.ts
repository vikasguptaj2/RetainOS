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
  toolOutputSchemas,
  type RetainToolName,
} from "@/ai/tools/contracts";
import {
  recordAIToolEvent,
  type AISessionHandle,
} from "@/ai/orchestration/telemetry";
import type { EmbeddingOverrideModel } from "@/ai/retrieval/embeddings";
import { retrieveKnowledgeWithMetadata } from "@/ai/retrieval/knowledge";
import { determineNextStepAfterEligibility } from "@/features/returns/state-machine";
import {
  evaluateExchangeCandidates,
  type EvaluatedExchangeOffer,
  type ExchangeCandidateInput,
  type ExchangePolicyBounds,
  type ExchangeSourceContext,
} from "@/features/exchanges/margin-calculator";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

const DEFAULT_TOOL_TIMEOUT_MS = 8000;

export interface AuthorizedToolContext {
  merchantId: string;
  customerId?: string | null;
  actorProfileId?: string | null;
  returnRequestId?: string | null;
  toolTimeoutMs?: number;
  overrideEmbeddingModel?: EmbeddingOverrideModel;
  session: AISessionHandle;
  exchangePool?: {
    source: ExchangeSourceContext;
    candidates: ExchangeCandidateInput[];
    policy: ExchangePolicyBounds;
    preEvaluatedOffers?: EvaluatedExchangeOffer[];
  };
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Tool ${label} timed out after ${timeoutMs}ms.`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runTrackedTool<
  TName extends RetainToolName,
  TInput extends Record<string, unknown>,
  TResult,
>(
  ctx: AuthorizedToolContext,
  toolName: TName,
  input: TInput,
  summarizeOutput: (res: TResult) => Record<string, unknown>,
  fn: () => Promise<TResult>
): Promise<TResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.min(Math.max(ctx.toolTimeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, 100), 25_000);

  try {
    const validatedInput = toolInputSchemas[toolName].parse(input);
    const rawResult = await withTimeout(fn(), timeoutMs, toolName);
    const validatedOutput = toolOutputSchemas[toolName].parse(rawResult) as TResult;

    await recordAIToolEvent({
      session: ctx.session,
      toolName,
      status: "succeeded",
      durationMs: Date.now() - startedAt,
      inputJson: validatedInput as Record<string, unknown>,
      outputSummaryJson: summarizeOutput(validatedOutput),
    });
    return validatedOutput;
  } catch (err) {
    const msg = sanitizeExternalErrorMessage(err, `Tool ${toolName} failed.`);
    await recordAIToolEvent({
      session: ctx.session,
      toolName,
      status: "failed",
      durationMs: Date.now() - startedAt,
      inputJson: input,
      outputSummaryJson: { error: msg },
      errorMessage: msg,
    });
    throw new Error(msg);
  }
}

/**
 * Builds tenant- and customer-authorized Vercel AI SDK read tools with Zod
 * input + output validation, per-tool execution timeouts, redacted `ai_tool_events`
 * logging, and strict exclusion of mutating financial/inventory tools and COGS/margins.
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
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "getReturnPolicy",
          input,
          (r) => ({ found: r.found }),
          async () => {
            // Strictly ignore arbitrary merchantId input if mismatched with authenticated ctx
            if (input.merchantId !== ctx.merchantId) {
              return { found: false as const };
            }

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
          (r) => ({
            count: r.matches.length,
            sufficientKnowledge: r.sufficientKnowledge,
            retrievalMode: r.retrievalMode,
          }),
          async () => {
            const res = await retrieveKnowledgeWithMetadata({
              merchantId: ctx.merchantId,
              productId: input.productId,
              queryText: input.queryText,
              limit: input.limit,
              overrideEmbeddingModel: ctx.overrideEmbeddingModel,
            });
            return {
              sufficientKnowledge: res.sufficientKnowledge,
              retrievalMode: res.retrievalMode,
              matches: res.matches.map((m) => ({
                chunkId: m.chunkId,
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
                  compatibilityMatch: "verified_pool",
                  offeredVariantPriceCents: o.offeredVariantPriceCents,
                  discountCents: o.discountCents,
                  netPriceDifferenceCents: o.netPriceDifferenceCents,
                })),
              };
            }

            // Require matching compatibilityGroup when compatibilityGroup is supplied; never rely on category alone
            const compatClause = input.compatibilityGroup
              ? eq(productVariants.compatibilityGroup, input.compatibilityGroup)
              : eq(products.categoryId, input.categoryId);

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
                  compatClause,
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
                  compatibilityMatch: input.compatibilityGroup
                    ? "compatibility_group"
                    : "category_unconstrained",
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
          (r) => ({
            approvedCount: r.approvedCandidates.length,
            rejectedReason: r.rejectedReason ?? null,
          }),
          async () => {
            if (!ctx.exchangePool) {
              return {
                rejectedReason: "No authorized return exchange context available.",
                approvedCandidates: [],
              };
            }
            if (
              input.returnedVariantId !== ctx.exchangePool.source.returnedVariantId ||
              input.quantity !== ctx.exchangePool.source.quantity
            ) {
              return {
                rejectedReason:
                  "Requested returnedVariantId or quantity does not match the authorized return item.",
                approvedCandidates: [],
              };
            }

            const vetted =
              ctx.exchangePool.preEvaluatedOffers ??
              evaluateExchangeCandidates({
                source: ctx.exchangePool.source,
                candidates: ctx.exchangePool.candidates,
                policy: ctx.exchangePool.policy,
                maxOffers: 8,
              });

            // Never leak raw COGS or margin basis points into customer-visible tool outputs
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

    assessEvidence: tool({
      description: RETAIN_TOOL_CONTRACTS.assessEvidence.description,
      inputSchema: toolInputSchemas.assessEvidence,
      execute: async (input) =>
        runTrackedTool(
          ctx,
          "assessEvidence",
          input,
          (r) => ({ fileCount: r.files.length }),
          async () => {
            if (
              ctx.returnRequestId &&
              input.returnRequestId !== ctx.returnRequestId
            ) {
              return {
                note: "Unauthorized returnRequestId blocked.",
                files: [],
              };
            }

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

            if (!ret) {
              return {
                note: "Return not found for merchant/customer scope.",
                files: [],
              };
            }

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

            return {
              note: "Metadata confirms private storage association only; physical condition requires Vision bytes or merchant review.",
              files,
            };
          }
        ),
    }),
  };
}
