import { z } from "zod";
import { returnReasonSchema } from "@/lib/validation/returns";

/**
 * Typed tool contracts (input + output schemas) for RetainOS AI orchestration.
 * Tools operate strictly within authenticated merchant/customer scopes;
 * financial ledger and inventory mutations stay strictly in deterministic service
 * transactions rather than direct LLM tool execution.
 */

export const toolInputSchemas = {
  getOrder: z.object({
    orderId: z.string().uuid(),
  }),
  getOrderItem: z.object({
    orderItemId: z.string().uuid(),
  }),
  getReturnPolicy: z.object({
    merchantId: z.string().uuid(),
  }),
  validateReturnEligibility: z.object({
    orderId: z.string().uuid(),
    reason: returnReasonSchema,
  }),
  retrieveKnowledge: z.object({
    productId: z.string().uuid().nullable(),
    queryText: z.string().trim().min(1).max(500),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  retrieveProductReviews: z.object({
    productId: z.string().uuid(),
    maxRating: z.number().int().min(1).max(5).default(4),
  }),
  assessEvidence: z.object({
    returnRequestId: z.string().uuid(),
    reportedIssue: z.string().trim().min(3).max(1000),
    evidenceIds: z.array(z.string().uuid()).max(6),
  }),
  getInventory: z.object({
    variantId: z.string().uuid(),
  }),
  findExchangeCandidates: z.object({
    returnedVariantId: z.string().uuid(),
    categoryId: z.string().uuid(),
    compatibilityGroup: z.string().nullable(),
  }),
  calculateExchangeMargin: z.object({
    returnedVariantId: z.string().uuid(),
    returnedUnitPriceCents: z.number().int().positive(),
    quantity: z.number().int().min(1).max(20),
    reason: returnReasonSchema,
  }),
  createExchangeOffer: z.object({
    returnRequestId: z.string().uuid(),
    sessionId: z.string().uuid(),
  }),
  requestManualReview: z.object({
    returnRequestId: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
  }),
} as const;

export const toolOutputSchemas = {
  getOrder: z.union([
    z.object({ found: z.literal(false), status: z.null() }),
    z.object({
      found: z.literal(true),
      orderId: z.string().uuid(),
      orderNumber: z.string(),
      status: z.string(),
      currency: z.string(),
      totalCents: z.number().int(),
      deliveredAt: z.string().nullable(),
      placedAt: z.string(),
    }),
  ]),
  getOrderItem: z.union([
    z.object({ found: z.literal(false) }),
    z.object({
      found: z.literal(true),
      id: z.string().uuid(),
      orderId: z.string().uuid(),
      variantId: z.string().uuid(),
      productId: z.string().uuid(),
      sku: z.string(),
      title: z.string(),
      variantTitle: z.string(),
      quantity: z.number().int(),
      unitPriceCents: z.number().int(),
      currency: z.string(),
    }),
  ]),
  getReturnPolicy: z.union([
    z.object({ found: z.literal(false) }),
    z.object({
      found: z.literal(true),
      policy: z.object({
        returnWindowDays: z.number().int(),
        enableTroubleshooting: z.boolean(),
        maxTroubleshootingAttempts: z.number().int(),
        restockingFeeBps: z.number().int(),
        requireEvidenceForReasonsJson: z.array(z.string()),
      }),
    }),
  ]),
  validateReturnEligibility: z.object({
    eligible: z.boolean(),
    reason: z.string().optional(),
    daysSinceDelivery: z.number().int().optional(),
    policyWindowDays: z.number().int().optional(),
    initialActiveStatus: z.string().optional(),
    requiresEvidence: z.boolean().optional(),
    troubleshootingRecommended: z.boolean().optional(),
  }),
  retrieveKnowledge: z.object({
    sufficientKnowledge: z.boolean(),
    retrievalMode: z.string(),
    matches: z.array(
      z.object({
        chunkId: z.string().uuid(),
        documentId: z.string().uuid(),
        documentTitle: z.string(),
        heading: z.string().nullable(),
        content: z.string(),
        retrievalMode: z.string(),
        rankScore: z.number(),
      })
    ),
  }),
  retrieveProductReviews: z.object({
    reviews: z.array(
      z.object({
        rating: z.number().int(),
        title: z.string(),
        body: z.string(),
        sentimentTags: z.array(z.string()),
      })
    ),
  }),
  assessEvidence: z.object({
    note: z.string(),
    files: z.array(
      z.object({
        id: z.string().uuid(),
        fileName: z.string(),
        mimeType: z.string(),
        caption: z.string().nullable(),
      })
    ),
  }),
  getInventory: z.union([
    z.object({ found: z.literal(false), availableStock: z.literal(0) }),
    z.object({
      found: z.literal(true),
      variantId: z.string().uuid(),
      sku: z.string(),
      availableStock: z.number().int(),
    }),
  ]),
  findExchangeCandidates: z.object({
    candidates: z.array(
      z.object({
        variantId: z.string().uuid(),
        productId: z.string().uuid(),
        sku: z.string(),
        productName: z.string(),
        variantTitle: z.string(),
        availableStock: z.number().int(),
        compatibilityMatch: z.string().optional(),
        offeredVariantPriceCents: z.number().int().optional(),
        discountCents: z.number().int().optional(),
        netPriceDifferenceCents: z.number().int().optional(),
      })
    ),
  }),
  calculateExchangeMargin: z.object({
    rejectedReason: z.string().optional(),
    approvedCandidates: z.array(
      z.object({
        variantId: z.string().uuid(),
        productId: z.string().uuid(),
        sku: z.string(),
        productName: z.string(),
        variantTitle: z.string(),
        availableStock: z.number().int(),
        offeredVariantPriceCents: z.number().int(),
        discountCents: z.number().int(),
        netPriceDifferenceCents: z.number().int(),
        defaultReason: z.string(),
      })
    ),
  }),
  createExchangeOffer: z.object({
    ok: z.boolean(),
    offerCount: z.number().int().optional(),
    reason: z.string().optional(),
  }),
  requestManualReview: z.object({
    escalated: z.boolean(),
    reason: z.string(),
  }),
} as const;

export type RetainToolName = keyof typeof toolInputSchemas;

export interface ToolContractSpec<TName extends RetainToolName = RetainToolName> {
  name: TName;
  description: string;
  mutating: boolean;
  inputSchema: (typeof toolInputSchemas)[TName];
  outputSchema: (typeof toolOutputSchemas)[TName];
}

export const RETAIN_TOOL_CONTRACTS: {
  [K in RetainToolName]: ToolContractSpec<K>;
} = {
  getOrder: {
    name: "getOrder",
    description: "Fetch order header, fulfillment timestamps, and currency for the verified tenant.",
    mutating: false,
    inputSchema: toolInputSchemas.getOrder,
    outputSchema: toolOutputSchemas.getOrder,
  },
  getOrderItem: {
    name: "getOrderItem",
    description: "Fetch purchased order line item pricing, quantity, and variant identifiers.",
    mutating: false,
    inputSchema: toolInputSchemas.getOrderItem,
    outputSchema: toolOutputSchemas.getOrderItem,
  },
  getReturnPolicy: {
    name: "getReturnPolicy",
    description: "Fetch merchant return window, required evidence reasons, margin floor, and shipping costs.",
    mutating: false,
    inputSchema: toolInputSchemas.getReturnPolicy,
    outputSchema: toolOutputSchemas.getReturnPolicy,
  },
  validateReturnEligibility: {
    name: "validateReturnEligibility",
    description: "Run deterministic return window, delivered status, and evidence requirement evaluation.",
    mutating: false,
    inputSchema: toolInputSchemas.validateReturnEligibility,
    outputSchema: toolOutputSchemas.validateReturnEligibility,
  },
  retrieveKnowledge: {
    name: "retrieveKnowledge",
    description: "Search merchant knowledge chunks via PostgreSQL full-text search (and pgvector when enabled).",
    mutating: false,
    inputSchema: toolInputSchemas.retrieveKnowledge,
    outputSchema: toolOutputSchemas.retrieveKnowledge,
  },
  retrieveProductReviews: {
    name: "retrieveProductReviews",
    description: "Fetch low-rating review complaints and sentiment tags for a product.",
    mutating: false,
    inputSchema: toolInputSchemas.retrieveProductReviews,
    outputSchema: toolOutputSchemas.retrieveProductReviews,
  },
  assessEvidence: {
    name: "assessEvidence",
    description: "Inspect authorized private return evidence file metadata for a scoped return.",
    mutating: false,
    inputSchema: toolInputSchemas.assessEvidence,
    outputSchema: toolOutputSchemas.assessEvidence,
  },
  getInventory: {
    name: "getInventory",
    description: "Check real-time on-hand minus reserved inventory units for a variant.",
    mutating: false,
    inputSchema: toolInputSchemas.getInventory,
    outputSchema: toolOutputSchemas.getInventory,
  },
  findExchangeCandidates: {
    name: "findExchangeCandidates",
    description: "Find in-stock replacement variants in compatible products or compatibility groups.",
    mutating: false,
    inputSchema: toolInputSchemas.findExchangeCandidates,
    outputSchema: toolOutputSchemas.findExchangeCandidates,
  },
  calculateExchangeMargin: {
    name: "calculateExchangeMargin",
    description: "Compute deterministic customer delta, COGS, fulfillment cost, and projected net margin in cents/bps.",
    mutating: false,
    inputSchema: toolInputSchemas.calculateExchangeMargin,
    outputSchema: toolOutputSchemas.calculateExchangeMargin,
  },
  createExchangeOffer: {
    name: "createExchangeOffer",
    description: "Delegated solely to server transactions after deterministic validation (never directly LLM-writable).",
    mutating: true,
    inputSchema: toolInputSchemas.createExchangeOffer,
    outputSchema: toolOutputSchemas.createExchangeOffer,
  },
  requestManualReview: {
    name: "requestManualReview",
    description: "Delegated to server triage escalation workflows safely (never directly alters ledger state).",
    mutating: true,
    inputSchema: toolInputSchemas.requestManualReview,
    outputSchema: toolOutputSchemas.requestManualReview,
  },
};
