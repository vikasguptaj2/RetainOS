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
import { inventoryMovementTypeEnum, orderStatusEnum } from "./enums";
import { customers, merchants, profiles } from "./identity";

export interface ProductSpecs {
  connectorType?: string;
  compatibilityTags?: string[];
  wattage?: number;
  fitNotes?: string;
  material?: string;
  warrantyMonths?: number;
  attributes?: Record<string, string | number | boolean>;
}

export interface ShippingAddressSnapshot {
  recipientName: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  postalCode: string;
  countryCode: string;
}

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    parentId: uuid("parent_id"),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("categories_merchant_slug_uidx").on(t.merchantId, t.slug),
    index("categories_merchant_sort_idx").on(t.merchantId, t.sortOrder),
  ]
).enableRLS();

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    shortDescription: text("short_description").notNull(),
    description: text("description").notNull(),
    brand: text("brand").notNull(),
    specsJson: jsonb("specs_json").$type<ProductSpecs>().default({}).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    isReturnable: boolean("is_returnable").default(true).notNull(),
    returnWindowDays: integer("return_window_days"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("products_merchant_slug_uidx").on(t.merchantId, t.slug),
    index("products_merchant_category_active_idx").on(
      t.merchantId,
      t.categoryId,
      t.isActive
    ),
  ]
).enableRLS();

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    title: text("title").notNull(),
    optionValuesJson: jsonb("option_values_json")
      .$type<Record<string, string>>()
      .default({})
      .notNull(),
    compatibilityGroup: text("compatibility_group"),
    priceCents: integer("price_cents").notNull(),
    costCents: integer("cost_cents").notNull(),
    compareAtPriceCents: integer("compare_at_price_cents"),
    currency: text("currency").default("USD").notNull(),
    weightGrams: integer("weight_grams").default(250).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("product_variants_merchant_sku_uidx").on(t.merchantId, t.sku),
    index("product_variants_product_id_idx").on(t.productId),
    index("product_variants_compat_group_idx").on(
      t.merchantId,
      t.compatibilityGroup
    ),
    check("product_variants_price_nonneg", sql`${t.priceCents} >= 0`),
    check("product_variants_cost_nonneg", sql`${t.costCents} >= 0`),
  ]
).enableRLS();

export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
    }),
    url: text("url").notNull(),
    altText: text("alt_text").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("product_images_product_id_idx").on(t.productId, t.sortOrder),
    index("product_images_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();

export const productReviews = pgTable(
  "product_reviews",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => productVariants.id, {
      onDelete: "set null",
    }),
    customerId: uuid("customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    authorName: text("author_name").notNull(),
    rating: integer("rating").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    verifiedPurchase: boolean("verified_purchase").default(true).notNull(),
    helpfulCount: integer("helpful_count").default(0).notNull(),
    sentimentTagsJson: jsonb("sentiment_tags_json")
      .$type<string[]>()
      .default([])
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("product_reviews_product_created_idx").on(
      t.productId,
      t.createdAt
    ),
    index("product_reviews_merchant_id_idx").on(t.merchantId),
    check(
      "product_reviews_rating_range",
      sql`${t.rating} >= 1 AND ${t.rating} <= 5`
    ),
  ]
).enableRLS();

export const inventory = pgTable(
  "inventory",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    quantityOnHand: integer("quantity_on_hand").default(0).notNull(),
    quantityReserved: integer("quantity_reserved").default(0).notNull(),
    reorderPoint: integer("reorder_point").default(5).notNull(),
    warehouseLocation: text("warehouse_location")
      .default("WH-PRIMARY-01")
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("inventory_merchant_variant_uidx").on(
      t.merchantId,
      t.variantId
    ),
    check("inventory_on_hand_nonneg", sql`${t.quantityOnHand} >= 0`),
    check("inventory_reserved_nonneg", sql`${t.quantityReserved} >= 0`),
    check(
      "inventory_reserved_lte_on_hand",
      sql`${t.quantityReserved} <= ${t.quantityOnHand}`
    ),
  ]
).enableRLS();

export const inventoryMovements = pgTable(
  "inventory_movements",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    inventoryId: uuid("inventory_id")
      .notNull()
      .references(() => inventory.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "cascade" }),
    movementType: inventoryMovementTypeEnum("movement_type").notNull(),
    quantityDelta: integer("quantity_delta").notNull(),
    reservedDelta: integer("reserved_delta").default(0).notNull(),
    referenceType: text("reference_type").notNull(),
    referenceId: uuid("reference_id"),
    idempotencyKey: text("idempotency_key"),
    note: text("note"),
    actorProfileId: uuid("actor_profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("inventory_movements_variant_created_idx").on(
      t.variantId,
      t.createdAt
    ),
    index("inventory_movements_merchant_created_idx").on(
      t.merchantId,
      t.createdAt
    ),
    uniqueIndex("inventory_movements_idempotency_uidx")
      .on(t.merchantId, t.idempotencyKey)
      .where(sql`${t.idempotencyKey} is not null`),
  ]
).enableRLS();

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    orderNumber: text("order_number").notNull(),
    status: orderStatusEnum("status").default("paid").notNull(),
    currency: text("currency").default("USD").notNull(),
    subtotalCents: integer("subtotal_cents").notNull(),
    shippingCents: integer("shipping_cents").default(0).notNull(),
    taxCents: integer("tax_cents").default(0).notNull(),
    discountCents: integer("discount_cents").default(0).notNull(),
    totalCents: integer("total_cents").notNull(),
    shippingAddressJson: jsonb("shipping_address_json")
      .$type<ShippingAddressSnapshot>()
      .notNull(),
    isSimulated: boolean("is_simulated").default(true).notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("orders_merchant_order_number_uidx").on(
      t.merchantId,
      t.orderNumber
    ),
    index("orders_customer_placed_idx").on(t.customerId, t.placedAt),
    index("orders_merchant_status_placed_idx").on(
      t.merchantId,
      t.status,
      t.placedAt
    ),
    check("orders_total_nonneg", sql`${t.totalCents} >= 0`),
  ]
).enableRLS();

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "restrict" }),
    variantId: uuid("variant_id")
      .notNull()
      .references(() => productVariants.id, { onDelete: "restrict" }),
    productTitleSnapshot: text("product_title_snapshot").notNull(),
    variantTitleSnapshot: text("variant_title_snapshot").notNull(),
    skuSnapshot: text("sku_snapshot").notNull(),
    quantity: integer("quantity").notNull(),
    unitPriceCents: integer("unit_price_cents").notNull(),
    unitCostCents: integer("unit_cost_cents").notNull(),
    lineTotalCents: integer("line_total_cents").notNull(),
    currency: text("currency").default("USD").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("order_items_order_id_idx").on(t.orderId),
    index("order_items_variant_id_idx").on(t.variantId),
    index("order_items_merchant_product_idx").on(t.merchantId, t.productId),
    check("order_items_qty_positive", sql`${t.quantity} > 0`),
  ]
).enableRLS();
