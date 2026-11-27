import { pgEnum } from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", [
  "customer",
  "merchant",
  "admin",
]);

export const merchantMemberRoleEnum = pgEnum("merchant_member_role", [
  "owner",
  "admin",
  "ops_manager",
  "support_agent",
]);

export const orderStatusEnum = pgEnum("order_status", [
  "pending",
  "paid",
  "processing",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
]);

export const returnReasonEnum = pgEnum("return_reason", [
  "damaged",
  "defective",
  "wrong_item",
  "size_fit",
  "not_working",
  "compatibility",
  "not_as_expected",
  "changed_mind",
  "other",
]);

export const returnStatusEnum = pgEnum("return_status", [
  "RETURN_REQUESTED",
  "ELIGIBILITY_CHECK",
  "EVIDENCE_COLLECTION",
  "EVIDENCE_ASSESSMENT",
  "TROUBLESHOOTING",
  "EXCHANGE_OFFERED",
  "CUSTOMER_DECISION",
  "EXCHANGE_ACCEPTED",
  "REFUND_REQUESTED",
  "MANUAL_REVIEW",
  "REJECTED",
  "RESOLVED",
  "CANCELLED",
  "COMPLETED",
  "ERROR_RECOVERY",
]);

export const resolutionChannelEnum = pgEnum("resolution_channel", [
  "guided",
  "ai",
  "manual",
]);

export const resolutionMessageSenderEnum = pgEnum(
  "resolution_message_sender",
  ["customer", "system", "assistant", "merchant"]
);

export const evidenceStatusEnum = pgEnum("evidence_status", [
  "uploaded",
  "verified",
  "rejected",
  "deleted",
]);

export const assessmentSourceEnum = pgEnum("assessment_source", [
  "deterministic",
  "manual",
  "ai",
]);

export const exchangeOfferStatusEnum = pgEnum("exchange_offer_status", [
  "pending",
  "accepted",
  "rejected",
  "expired",
  "cancelled",
]);

export const exchangeOrderStatusEnum = pgEnum("exchange_order_status", [
  "created",
  "processing",
  "fulfilled",
  "cancelled",
]);

export const inventoryMovementTypeEnum = pgEnum("inventory_movement_type", [
  "order_reserve",
  "order_release",
  "exchange_reserve",
  "exchange_release",
  "restock",
  "adjustment",
  "damaged_writeoff",
]);

export const knowledgeSourceTypeEnum = pgEnum("knowledge_source_type", [
  "manual",
  "faq",
  "troubleshooting",
  "product_description",
  "review_digest",
  "return_policy",
]);

export const financialEventTypeEnum = pgEnum("financial_event_type", [
  "order_captured",
  "refund_issued_simulated",
  "exchange_created_simulated",
  "exchange_upsell_captured_simulated",
  "exchange_credit_applied_simulated",
  "avoided_return_cost_estimated",
  "restocking_fee_simulated",
]);

export const rootCauseSeverityEnum = pgEnum("root_cause_severity", [
  "low",
  "medium",
  "high",
  "critical",
]);

export const rootCauseStatusEnum = pgEnum("root_cause_status", [
  "open",
  "investigating",
  "mitigated",
  "dismissed",
]);

export const aiSessionStatusEnum = pgEnum("ai_session_status", [
  "active",
  "completed",
  "failed",
  "escalated",
]);
