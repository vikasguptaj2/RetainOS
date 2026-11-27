import { z } from "zod";

export const checkoutItemSchema = z.object({
  variantId: z.string().uuid("Invalid product variant."),
  quantity: z.number().int().min(1).max(20),
});

export const shippingAddressSchema = z.object({
  recipientName: z.string().trim().min(2).max(100),
  line1: z.string().trim().min(4).max(160),
  line2: z.string().trim().max(160).optional().or(z.literal("")),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  postalCode: z.string().trim().min(3).max(20),
  countryCode: z.string().trim().length(2).default("US"),
});

export const createOrderSchema = z.object({
  merchantSlug: z.string().trim().min(1).default("apexpulse"),
  items: z.array(checkoutItemSchema).min(1, "Your cart is empty.").max(25),
  shippingAddress: shippingAddressSchema,
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
});

export const adjustInventorySchema = z.object({
  variantId: z.string().uuid(),
  quantityDelta: z.number().int().min(-1000).max(5000).refine((v) => v !== 0, {
    message: "Adjustment delta cannot be zero.",
  }),
  note: z.string().trim().min(3).max(240),
});

export const createProductSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(3).max(120),
  slug: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, and hyphens."),
  shortDescription: z.string().trim().min(10).max(240),
  description: z.string().trim().min(20).max(4000),
  brand: z.string().trim().min(2).max(80),
  sku: z.string().trim().min(3).max(60),
  variantTitle: z.string().trim().min(2).max(100),
  compatibilityGroup: z.string().trim().max(80).optional(),
  priceCents: z.number().int().min(100).max(10_000_000),
  costCents: z.number().int().min(1).max(10_000_000),
  initialStock: z.number().int().min(0).max(10000),
  isReturnable: z.boolean().default(true),
});
