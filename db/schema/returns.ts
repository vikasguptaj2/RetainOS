import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  evidenceStatusEnum,
  resolutionChannelEnum,
  resolutionMessageSenderEnum,
  returnReasonEnum,
  returnStatusEnum,
} from "./enums";
import { customers, merchants, profiles } from "./identity";
import { orderItems, orders, productVariants } from "./commerce";

export interface ReturnEligibilitySnapshot {
  eligible: boolean;
  reason: string;
  daysSinceDelivery: number | null;
  policyWindowDays: number;
  requiresEvidence: boolean;
  troubleshootingRecommended: boolean;
  checkedAt: string;
}

export interface TroubleshootingStep {
  stepNumber: number;
  title: string;
  instruction: string;
  expectedOutcome: string;
  sourceDocumentId?: string | null;
  sourceChunkId?: string | null;
  sourceTitle?: string | null;
  retrievalMode?: string;
}

export const returnPolicies = pgTable(
  "return_policies",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    isDefault: boolean("is_default").default(true).notNull(),
    returnWindowDays: integer("return_window_days").default(30).notNull(),
    requireEvidenceForReasonsJson: jsonb("require_evidence_for_reasons_json")
      .$type<string[]>()
      .default(["damaged", "defective", "wrong_item"])
      .notNull(),
    enableTroubleshooting: boolean("enable_troubleshooting")
      .default(true)
      .notNull(),
    maxTroubleshootingAttempts: integer("max_troubleshooting_attempts")
      .default(3)
      .notNull(),
    minExchangeMarginBps: integer("min_exchange_margin_bps")
      .default(1500)
      .notNull(),
    maxExchangeDiscountBps: integer("max_exchange_discount_bps")
      .default(1500)
      .notNull(),
    estimatedReturnShippingCents: integer("estimated_return_shipping_cents")
      .default(900)
      .notNull(),
    estimatedHandlingCostCents: integer("estimated_handling_cost_cents")
      .default(600)
      .notNull(),
    restockingFeeBps: integer("restocking_fee_bps").default(0).notNull(),
    autoApproveRefundWindowDays: integer("auto_approve_refund_window_days")
      .default(14)
      .notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("return_policies_merchant_active_idx").on(t.merchantId, t.isActive),
  ]
).enableRLS();

export const returnRequests = pgTable(
  "return_requests",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    returnNumber: text("return_number").notNull(),
    status: returnStatusEnum("status").default("RETURN_REQUESTED").notNull(),
    primaryReason: returnReasonEnum("primary_reason").notNull(),
    customerNote: text("customer_note"),
    requiresManualReview: boolean("requires_manual_review")
      .default(false)
      .notNull(),
    manualReviewReason: text("manual_review_reason"),
    eligibilityResultJson: jsonb(
      "eligibility_result_json"
    ).$type<ReturnEligibilitySnapshot | null>(),
    resolutionOutcome: text("resolution_outcome"),
    refundAmountCents: integer("refund_amount_cents"),
    currency: text("currency").default("USD").notNull(),
    idempotencyKey: text("idempotency_key"),
    refundIdempotencyKey: text("refund_idempotency_key"),
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("return_requests_merchant_number_uidx").on(
      t.merchantId,
      t.returnNumber
    ),
    uniqueIndex("return_requests_idempotency_uidx")
      .on(t.merchantId, t.customerId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    uniqueIndex("return_requests_refund_idempotency_uidx")
      .on(t.merchantId, t.customerId, t.refundIdempotencyKey)
      .where(sql`${t.refundIdempotencyKey} is not null`),
    index("return_requests_customer_created_idx").on(
      t.customerId,
      t.createdAt
    ),
    index("return_requests_merchant_status_created_idx").on(
      t.merchantId,
      t.status,
      t.createdAt
    ),
    index("return_requests_order_id_idx").on(t.orderId),
    check(
      "return_requests_refund_nonneg",
      sql`${t.refundAmountCents} is null or ${t.refundAmountCents} >= 0`
    ),
  ]
).enableRLS();

export const returnItems = pgTable(
  "return_items",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    orderItemId: uuid("order_item_id")
      .notNull()
      .references(() => orderItems.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
    reason: returnReasonEnum("reason").notNull(),
    conditionNote: text("condition_note"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
    currency: text("currency").default("USD").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("return_items_return_id_idx").on(t.returnRequestId),
    index("return_items_order_item_id_idx").on(t.orderItemId),
    index("return_items_merchant_variant_idx").on(t.merchantId, t.variantId),
    check("return_items_qty_positive", sql`${t.quantity} > 0`),
  ]
).enableRLS();

export const returnEvidence = pgTable(
  "return_evidence",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    uploadedByProfileId: uuid("uploaded_by_profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    storageBucket: text("storage_bucket").default("return-evidence").notNull(),
    storagePath: text("storage_path").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    sha256Checksum: text("sha256_checksum"),
    status: evidenceStatusEnum("status").default("uploaded").notNull(),
    caption: text("caption"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("return_evidence_storage_path_uidx").on(t.storagePath),
    index("return_evidence_return_id_idx").on(t.returnRequestId),
    index("return_evidence_merchant_id_idx").on(t.merchantId),
    check("return_evidence_size_positive", sql`${t.fileSizeBytes} > 0`),
  ]
).enableRLS();

export const returnStatusHistory = pgTable(
  "return_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    fromStatus: returnStatusEnum("from_status"),
    toStatus: returnStatusEnum("to_status").notNull(),
    actorProfileId: uuid("actor_profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    actorRole: text("actor_role").notNull(),
    reason: text("reason").notNull(),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("return_status_history_return_created_idx").on(
      t.returnRequestId,
      t.createdAt
    ),
    index("return_status_history_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();

export const resolutionSessions = pgTable(
  "resolution_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    channel: resolutionChannelEnum("channel").default("guided").notNull(),
    currentStep: text("current_step").default("eligibility").notNull(),
    troubleshootingAttemptCount: integer("troubleshooting_attempt_count")
      .default(0)
      .notNull(),
    troubleshootingResolved: boolean("troubleshooting_resolved")
      .default(false)
      .notNull(),
    troubleshootingSkipped: boolean("troubleshooting_skipped")
      .default(false)
      .notNull(),
    selectedExchangeOfferId: uuid("selected_exchange_offer_id"),
    summary: text("summary"),
    startedAt: timestamp("started_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("resolution_sessions_return_uidx").on(t.returnRequestId),
    index("resolution_sessions_merchant_id_idx").on(t.merchantId),
    check(
      "resolution_sessions_attempt_count_range",
      sql`${t.troubleshootingAttemptCount} >= 0 AND ${t.troubleshootingAttemptCount} <= 3`
    ),
  ]
).enableRLS();

export const resolutionMessages = pgTable(
  "resolution_messages",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => resolutionSessions.id, { onDelete: "cascade" }),
    senderType: resolutionMessageSenderEnum("sender_type").notNull(),
    senderProfileId: uuid("sender_profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    content: text("content").notNull(),
    structuredPayloadJson: jsonb("structured_payload_json").$type<
      Record<string, unknown>
    >(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("resolution_messages_session_created_idx").on(
      t.sessionId,
      t.createdAt
    ),
    index("resolution_messages_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();

export const troubleshootingAttempts = pgTable(
  "troubleshooting_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => resolutionSessions.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    knowledgeDocumentId: uuid("knowledge_document_id"),
    suggestedStepsJson: jsonb("suggested_steps_json")
      .$type<TroubleshootingStep[]>()
      .default([])
      .notNull(),
    customerFeedback: text("customer_feedback"),
    wasResolved: boolean("was_resolved").default(false).notNull(),
    skipped: boolean("skipped").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("troubleshooting_attempts_session_num_uidx").on(
      t.sessionId,
      t.attemptNumber
    ),
    index("troubleshooting_attempts_return_id_idx").on(t.returnRequestId),
    check(
      "troubleshooting_attempts_num_range",
      sql`${t.attemptNumber} >= 1 AND ${t.attemptNumber} <= 3`
    ),
  ]
).enableRLS();
