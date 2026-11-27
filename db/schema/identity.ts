import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { merchantMemberRoleEnum, userRoleEnum } from "./enums";

export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id").primaryKey().notNull(),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    avatarUrl: text("avatar_url"),
    phone: text("phone"),
    defaultRole: userRoleEnum("default_role").default("customer").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("profiles_email_uidx").on(t.email)]
).enableRLS();

export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    legalName: text("legal_name"),
    supportEmail: text("support_email").notNull(),
    brandColor: text("brand_color").default("#0f766e").notNull(),
    currency: text("currency").default("USD").notNull(),
    isDemo: boolean("is_demo").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [uniqueIndex("merchants_slug_uidx").on(t.slug)]
).enableRLS();

export const merchantMembers = pgTable(
  "merchant_members",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    role: merchantMemberRoleEnum("role").default("support_agent").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    invitedByProfileId: uuid("invited_by_profile_id").references(
      () => profiles.id,
      { onDelete: "set null" }
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("merchant_members_merchant_profile_uidx").on(
      t.merchantId,
      t.profileId
    ),
    index("merchant_members_profile_id_idx").on(t.profileId),
  ]
).enableRLS();

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id").references(() => profiles.id, {
      onDelete: "set null",
    }),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    phone: text("phone"),
    totalOrdersCount: integer("total_orders_count").default(0).notNull(),
    lifetimeSpentCents: integer("lifetime_spent_cents").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("customers_merchant_email_uidx").on(t.merchantId, t.email),
    uniqueIndex("customers_merchant_profile_uidx").on(
      t.merchantId,
      t.profileId
    ),
    index("customers_profile_id_idx").on(t.profileId),
  ]
).enableRLS();

export const customerAddresses = pgTable(
  "customer_addresses",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    label: text("label").default("Default").notNull(),
    recipientName: text("recipient_name").notNull(),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city").notNull(),
    state: text("state").notNull(),
    postalCode: text("postal_code").notNull(),
    countryCode: text("country_code").default("US").notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("customer_addresses_customer_id_idx").on(t.customerId),
    index("customer_addresses_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();
