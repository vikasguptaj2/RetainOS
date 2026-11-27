import { z } from "zod";

export const returnReasonValues = [
  "damaged",
  "defective",
  "wrong_item",
  "size_fit",
  "not_working",
  "compatibility",
  "not_as_expected",
  "changed_mind",
  "other",
] as const;

export const returnReasonSchema = z.enum(returnReasonValues);

export const initiateReturnSchema = z.object({
  orderId: z.string().uuid(),
  items: z
    .array(
      z.object({
        orderItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(20),
        reason: returnReasonSchema,
        conditionNote: z.string().trim().max(500).optional(),
      })
    )
    .min(1, "Select at least one item to return."),
  primaryReason: returnReasonSchema,
  customerNote: z.string().trim().min(5, "Please describe the issue.").max(2000),
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const troubleshootingFeedbackSchema = z.object({
  returnRequestId: z.string().uuid(),
  action: z.enum(["request_steps", "confirm_resolved", "mark_unresolved", "skip"]),
  customerFeedback: z.string().trim().max(1000).optional(),
});

export const acceptExchangeOfferSchema = z.object({
  returnRequestId: z.string().uuid(),
  exchangeOfferId: z.string().uuid(),
  idempotencyKey: z.string().trim().min(8).max(120),
});

export const requestRefundSchema = z.object({
  returnRequestId: z.string().uuid(),
  reasonNote: z.string().trim().max(1000).optional(),
  idempotencyKey: z.string().trim().min(8).max(120),
});

export const merchantReviewDecisionSchema = z.object({
  returnRequestId: z.string().uuid(),
  decision: z.enum([
    "approve_refund",
    "approve_exchange",
    "request_more_evidence",
    "reject_policy",
    "resolve_manual",
  ]),
  note: z.string().trim().min(5, "Provide an audit note for this decision.").max(1000),
});

export const updateReturnPolicySchema = z.object({
  returnWindowDays: z.number().int().min(1).max(365),
  enableTroubleshooting: z.boolean(),
  maxTroubleshootingAttempts: z.number().int().min(1).max(3),
  minExchangeMarginBps: z.number().int().min(0).max(8000),
  maxExchangeDiscountBps: z.number().int().min(0).max(5000),
  estimatedReturnShippingCents: z.number().int().min(0).max(50000),
  estimatedHandlingCostCents: z.number().int().min(0).max(50000),
  restockingFeeBps: z.number().int().min(0).max(3000),
  requireEvidenceForReasons: z.array(returnReasonSchema),
});

export const updateMerchantSettingsSchema = z.object({
  storefrontTagline: z.string().trim().min(5).max(180),
  supportHours: z.string().trim().min(3).max(120),
  maxEvidenceUploadMb: z.number().int().min(1).max(50),
  allowCustomerSelfSkipTroubleshooting: z.boolean(),
  autoEscalateHighValueCents: z.number().int().min(1000).max(1_000_000),
});

export const updateExchangeOrderStatusSchema = z.object({
  exchangeOrderId: z.string().uuid(),
  status: z.enum(["created", "processing", "fulfilled", "cancelled"]),
  note: z.string().trim().min(3).max(500),
});
