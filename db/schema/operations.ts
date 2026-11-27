import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { financialEventTypeEnum } from "./enums";
import { merchants, profiles } from "./identity";
import { orders } from "./commerce";
import { returnRequests } from "./returns";
import { exchangeOrders } from "./exchanges";

export const financialEvents = pgTable(
  "financial_events",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, {
      onDelete: "set null",
    }),
    returnRequestId: uuid("return_request_id").references(
      () => returnRequests.id,
      { onDelete: "set null" }
    ),
    exchangeOrderId: uuid("exchange_order_id").references(
      () => exchangeOrders.id,
      { onDelete: "set null" }
    ),
    eventType: financialEventTypeEnum("event_type").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").default("USD").notNull(),
    isEstimated: boolean("is_estimated").default(false).notNull(),
    isSimulated: boolean("is_simulated").default(true).notNull(),
    description: text("description").notNull(),
    idempotencyKey: text("idempotency_key"),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("financial_events_merchant_type_occurred_idx").on(
      t.merchantId,
      t.eventType,
      t.occurredAt
    ),
    index("financial_events_return_id_idx").on(t.returnRequestId),
    uniqueIndex("financial_events_idempotency_uidx")
      .on(t.merchantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    uniqueIndex("financial_events_return_refund_uidx")
      .on(t.returnRequestId)
      .where(
        sql`${t.returnRequestId} is not null and ${t.eventType} = 'refund_issued_simulated'`
      ),
    uniqueIndex("financial_events_return_exchange_uidx")
      .on(t.returnRequestId)
      .where(
        sql`${t.returnRequestId} is not null and ${t.eventType} = 'exchange_created_simulated'`
      ),
    uniqueIndex("financial_events_return_avoided_uidx")
      .on(t.returnRequestId)
      .where(
        sql`${t.returnRequestId} is not null and ${t.eventType} = 'avoided_return_cost_estimated'`
      ),
  ]
).enableRLS();

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id").references(() => merchants.id, {
      onDelete: "cascade",
    }),
    actorProfileId: uuid("actor_profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    actorRole: text("actor_role").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    ipAddress: text("ip_address"),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("audit_logs_merchant_created_idx").on(t.merchantId, t.createdAt),
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
  ]
).enableRLS();

export const merchantSettings = pgTable(
  "merchant_settings",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    storefrontTagline: text("storefront_tagline")
      .default("Precision hardware with transparent resolution.")
      .notNull(),
    supportHours: text("support_hours")
      .default("Mon–Fri, 9am–6pm EST")
      .notNull(),
    maxEvidenceUploadMb: integer("max_evidence_upload_mb")
      .default(10)
      .notNull(),
    allowCustomerSelfSkipTroubleshooting: boolean(
      "allow_customer_self_skip_troubleshooting"
    )
      .default(true)
      .notNull(),
    autoEscalateHighValueCents: integer("auto_escalate_high_value_cents")
      .default(25000)
      .notNull(),
    aiAutoAssessmentEnabled: boolean("ai_auto_assessment_enabled")
      .default(false)
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("merchant_settings_merchant_uidx").on(t.merchantId)]
).enableRLS();

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    recipientProfileId: uuid("recipient_profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull(),
    category: text("category").default("system").notNull(),
    actionHref: text("action_href"),
    isRead: boolean("is_read").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("notifications_recipient_read_created_idx").on(
      t.recipientProfileId,
      t.isRead,
      t.createdAt
    ),
    index("notifications_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();
