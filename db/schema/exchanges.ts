import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { exchangeOfferStatusEnum, exchangeOrderStatusEnum } from "./enums";
import { customers, merchants, profiles } from "./identity";
import { productVariants } from "./commerce";
import { resolutionSessions, returnItems, returnRequests } from "./returns";

export const exchangeOffers = pgTable(
  "exchange_offers",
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
    returnItemId: uuid("return_item_id")
      .notNull()
      .references(() => returnItems.id, { onDelete: "cascade" }),
    offeredVariantId: uuid("offered_variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    offerRank: integer("offer_rank").default(1).notNull(),
    offerReason: text("offer_reason").notNull(),
    originalItemValueCents: integer("original_item_value_cents").notNull(),
    offeredVariantPriceCents: integer("offered_variant_price_cents").notNull(),
    discountCents: integer("discount_cents").default(0).notNull(),
    netPriceDifferenceCents: integer("net_price_difference_cents").notNull(),
    estimatedReplacementCostCents: integer(
      "estimated_replacement_cost_cents"
    ).notNull(),
    estimatedFulfillmentCostCents: integer(
      "estimated_fulfillment_cost_cents"
    ).notNull(),
    projectedMarginCents: integer("projected_margin_cents").notNull(),
    projectedMarginBps: integer("projected_margin_bps").notNull(),
    currency: text("currency").default("USD").notNull(),
    status: exchangeOfferStatusEnum("status").default("pending").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("exchange_offers_return_status_idx").on(t.returnRequestId, t.status),
    index("exchange_offers_merchant_status_idx").on(t.merchantId, t.status),
    uniqueIndex("exchange_offers_idempotency_uidx")
      .on(t.merchantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    check(
      "exchange_offers_discount_nonneg",
      sql`${t.discountCents} >= 0`
    ),
  ]
).enableRLS();

export const exchangeOrders = pgTable(
  "exchange_orders",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "restrict" }),
    exchangeOfferId: uuid("exchange_offer_id")
      .notNull()
      .references(() => exchangeOffers.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    exchangeOrderNumber: text("exchange_order_number").notNull(),
    status: exchangeOrderStatusEnum("status").default("created").notNull(),
    currency: text("currency").default("USD").notNull(),
    originalCreditCents: integer("original_credit_cents").notNull(),
    replacementSubtotalCents: integer("replacement_subtotal_cents").notNull(),
    discountCents: integer("discount_cents").default(0).notNull(),
    customerDeltaCents: integer("customer_delta_cents").notNull(),
    isSimulated: boolean("is_simulated").default(true).notNull(),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("exchange_orders_offer_uidx").on(t.exchangeOfferId),
    uniqueIndex("exchange_orders_return_request_uidx").on(t.returnRequestId),
    uniqueIndex("exchange_orders_merchant_number_uidx").on(
      t.merchantId,
      t.exchangeOrderNumber
    ),
    uniqueIndex("exchange_orders_idempotency_uidx")
      .on(t.merchantId, t.customerId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
    index("exchange_orders_customer_created_idx").on(
      t.customerId,
      t.createdAt
    ),
    index("exchange_orders_merchant_status_idx").on(t.merchantId, t.status),
    check(
      "exchange_orders_subtotal_nonneg",
      sql`${t.replacementSubtotalCents} >= 0`
    ),
    check(
      "exchange_orders_credit_nonneg",
      sql`${t.originalCreditCents} >= 0`
    ),
  ]
).enableRLS();

export const exchangeOrderItems = pgTable(
  "exchange_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    exchangeOrderId: uuid("exchange_order_id")
      .notNull()
      .references(() => exchangeOrders.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    skuSnapshot: text("sku_snapshot").notNull(),
    productTitleSnapshot: text("product_title_snapshot").notNull(),
    variantTitleSnapshot: text("variant_title_snapshot").notNull(),
    quantity: integer("quantity").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
    currency: text("currency").default("USD").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("exchange_order_items_order_id_idx").on(t.exchangeOrderId),
    index("exchange_order_items_merchant_id_idx").on(t.merchantId),
    check("exchange_order_items_qty_positive", sql`${t.quantity} > 0`),
  ]
).enableRLS();

export const exchangeStatusHistory = pgTable(
  "exchange_status_history",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    exchangeOrderId: uuid("exchange_order_id")
      .notNull()
      .references(() => exchangeOrders.id, { onDelete: "cascade" }),
    fromStatus: exchangeOrderStatusEnum("from_status"),
    toStatus: exchangeOrderStatusEnum("to_status").notNull(),
    actorProfileId: uuid("actor_profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("exchange_status_history_order_created_idx").on(
      t.exchangeOrderId,
      t.createdAt
    ),
    index("exchange_status_history_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();
