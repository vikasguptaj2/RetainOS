import { z } from "zod";
import { returnReasonSchema } from "@/lib/validation/returns";

/**
 * Typed tool contracts for RetainOS AI orchestration.
 * Tools operate strictly within authenticated merchant/customer scopes;
 * financial ledger mutations are delegated to deterministic service transactions.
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

export type RetainToolName = keyof typeof toolInputSchemas;

export interface ToolContractSpec<TName extends RetainToolName = RetainToolName> {
  name: TName;
  description: string;
  mutating: boolean;
  inputSchema: (typeof toolInputSchemas)[TName];
}

export const RETAIN_TOOL_CONTRACTS: {
  [K in RetainToolName]: ToolContractSpec<K>;
} = {
  getOrder: {
    name: "getOrder",
    description: "Fetch order header, fulfillment timestamps, and currency for the verified tenant.",
    mutating: false,
    inputSchema: toolInputSchemas.getOrder,
  },
  getOrderItem: {
    name: "getOrderItem",
    description: "Fetch purchased order line item pricing, quantity, and variant identifiers.",
    mutating: false,
    inputSchema: toolInputSchemas.getOrderItem,
  },
  getReturnPolicy: {
    name: "getReturnPolicy",
    description: "Fetch merchant return window, required evidence reasons, margin floor, and shipping costs.",
    mutating: false,
    inputSchema: toolInputSchemas.getReturnPolicy,
  },
  validateReturnEligibility: {
    name: "validateReturnEligibility",
    description: "Run deterministic return window, delivered status, and evidence requirement evaluation.",
    mutating: false,
    inputSchema: toolInputSchemas.validateReturnEligibility,
  },
  retrieveKnowledge: {
    name: "retrieveKnowledge",
    description: "Search merchant knowledge chunks via PostgreSQL full-text search (and pgvector when enabled).",
    mutating: false,
    inputSchema: toolInputSchemas.retrieveKnowledge,
  },
  retrieveProductReviews: {
    name: "retrieveProductReviews",
    description: "Fetch low-rating review complaints and sentiment tags for a product.",
    mutating: false,
    inputSchema: toolInputSchemas.retrieveProductReviews,
  },
  assessEvidence: {
    name: "assessEvidence",
    description: "Inspect uploaded private return evidence metadata or images for visible issue consistency.",
    mutating: false,
    inputSchema: toolInputSchemas.assessEvidence,
  },
  getInventory: {
    name: "getInventory",
    description: "Check real-time on-hand minus reserved inventory units for a variant.",
    mutating: false,
    inputSchema: toolInputSchemas.getInventory,
  },
  findExchangeCandidates: {
    name: "findExchangeCandidates",
    description: "Find in-stock replacement variants in the same product, compatibility group, or category.",
    mutating: false,
    inputSchema: toolInputSchemas.findExchangeCandidates,
  },
  calculateExchangeMargin: {
    name: "calculateExchangeMargin",
    description: "Compute deterministic customer delta, COGS, fulfillment cost, and projected net margin in cents/bps.",
    mutating: false,
    inputSchema: toolInputSchemas.calculateExchangeMargin,
  },
  createExchangeOffer: {
    name: "createExchangeOffer",
    description: "Persist margin-validated exchange offers via deterministic service transaction.",
    mutating: true,
    inputSchema: toolInputSchemas.createExchangeOffer,
  },
  requestManualReview: {
    name: "requestManualReview",
    description: "Escalate ambiguous or high-uncertainty returns safely into MANUAL_REVIEW queue.",
    mutating: true,
    inputSchema: toolInputSchemas.requestManualReview,
  },
};
