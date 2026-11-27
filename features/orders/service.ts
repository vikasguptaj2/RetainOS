import "server-only";
import crypto from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  customers,
  financialEvents,
  inventory,
  inventoryMovements,
  merchants,
  orderItems,
  orders,
  products,
  productVariants,
} from "@/db/schema";
import { ensureCustomerForMerchant } from "@/lib/auth/guards";
import type { AuthenticatedViewer } from "@/lib/auth/session";
import { AppError } from "@/lib/utils/errors";
import { createOrderSchema } from "@/lib/validation/commerce";

export interface SimulatedOrderResult {
  orderId: string;
  orderNumber: string;
  totalCents: number;
  currency: string;
}

/**
 * Creates a simulated order inside a single PostgreSQL transaction, validating
 * authoritative DB prices and conditionally decrementing available inventory.
 */
export async function createSimulatedOrder(
  viewer: AuthenticatedViewer,
  rawInput: unknown,
  options?: { deliverImmediately?: boolean }
): Promise<SimulatedOrderResult> {
  const parsed = createOrderSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid checkout payload."
    );
  }

  const { merchantSlug, items, shippingAddress, idempotencyKey } = parsed.data;
  const deliverNow = options?.deliverImmediately ?? true;

  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.slug, merchantSlug))
    .limit(1);

  if (!merchant) {
    throw new AppError("NOT_FOUND", "Selected storefront merchant does not exist.");
  }

  const customerAccount = await ensureCustomerForMerchant(viewer, merchant.id);

  return db.transaction(async (tx) => {
    if (idempotencyKey) {
      const [existingMove] = await tx
        .select({ referenceId: inventoryMovements.referenceId })
        .from(inventoryMovements)
        .where(
          and(
            eq(inventoryMovements.merchantId, merchant.id),
            eq(inventoryMovements.idempotencyKey, `order-create-${idempotencyKey}`)
          )
        )
        .limit(1);

      if (existingMove?.referenceId) {
        const [existingOrder] = await tx
          .select({
            id: orders.id,
            customerId: orders.customerId,
            orderNumber: orders.orderNumber,
            totalCents: orders.totalCents,
            currency: orders.currency,
          })
          .from(orders)
          .where(eq(orders.id, existingMove.referenceId))
          .limit(1);

        if (existingOrder) {
          if (existingOrder.customerId !== customerAccount.customerId) {
            throw new AppError(
              "CONFLICT",
              "Idempotency key belongs to another customer order."
            );
          }
          return {
            orderId: existingOrder.id,
            orderNumber: existingOrder.orderNumber,
            totalCents: existingOrder.totalCents,
            currency: existingOrder.currency,
          };
        }
      }
    }

    // Collapse duplicate variant lines and sort variant IDs to prevent lock-order deadlocks
    const qtyByVariant = new Map<string, number>();
    for (const item of items) {
      qtyByVariant.set(
        item.variantId,
        (qtyByVariant.get(item.variantId) ?? 0) + item.quantity
      );
    }

    const variantIds = [...qtyByVariant.keys()].sort();
    const variantRows = await tx
      .select({
        variantId: productVariants.id,
        productId: products.id,
        productName: products.name,
        variantTitle: productVariants.title,
        sku: productVariants.sku,
        priceCents: productVariants.priceCents,
        costCents: productVariants.costCents,
        currency: productVariants.currency,
        inventoryId: inventory.id,
      })
      .from(productVariants)
      .innerJoin(products, eq(productVariants.productId, products.id))
      .innerJoin(inventory, eq(inventory.variantId, productVariants.id))
      .where(
        and(
          eq(productVariants.merchantId, merchant.id),
          eq(productVariants.isActive, true),
          eq(products.isActive, true),
          inArray(productVariants.id, variantIds)
        )
      );

    if (variantRows.length !== variantIds.length) {
      throw new AppError(
        "VALIDATION_ERROR",
        "One or more cart items are unavailable for this merchant."
      );
    }

    let subtotalCents = 0;
    const preparedLines = variantIds.map((vid) => {
      const row = variantRows.find((r) => r.variantId === vid)!;
      const quantity = qtyByVariant.get(row.variantId)!;
      const lineTotalCents = row.priceCents * quantity;
      subtotalCents += lineTotalCents;
      return { ...row, quantity, lineTotalCents };
    });

    // Conditional atomic inventory decrement (prevents overselling under concurrency)
    for (const line of preparedLines) {
      const updatedInv = await tx
        .update(inventory)
        .set({
          quantityOnHand: sql`${inventory.quantityOnHand} - ${line.quantity}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(inventory.id, line.inventoryId),
            eq(inventory.merchantId, merchant.id),
            sql`(${inventory.quantityOnHand} - ${inventory.quantityReserved}) >= ${line.quantity}`
          )
        )
        .returning({ id: inventory.id });

      if (updatedInv.length === 0) {
        throw new AppError(
          "INSUFFICIENT_INVENTORY",
          `Insufficient available stock for ${line.productName} (${line.variantTitle}).`
        );
      }
    }

    const orderNumber = `${merchant.slug === "nordicthread" ? "NT" : "AP"}-ORD-${crypto
      .randomUUID()
      .slice(0, 8)
      .toUpperCase()}`;

    const now = new Date();
    const [createdOrder] = await tx
      .insert(orders)
      .values({
        merchantId: merchant.id,
        customerId: customerAccount.customerId,
        orderNumber,
        status: deliverNow ? "delivered" : "paid",
        currency: merchant.currency,
        subtotalCents,
        shippingCents: 0,
        taxCents: 0,
        discountCents: 0,
        totalCents: subtotalCents,
        shippingAddressJson: {
          recipientName: shippingAddress.recipientName,
          line1: shippingAddress.line1,
          line2: shippingAddress.line2 || null,
          city: shippingAddress.city,
          state: shippingAddress.state,
          postalCode: shippingAddress.postalCode,
          countryCode: shippingAddress.countryCode,
        },
        isSimulated: true,
        placedAt: now,
        deliveredAt: deliverNow ? now : null,
      })
      .returning();

    await tx.insert(orderItems).values(
      preparedLines.map((line) => ({
        merchantId: merchant.id,
        orderId: createdOrder.id,
        productId: line.productId,
        variantId: line.variantId,
        productTitleSnapshot: line.productName,
        variantTitleSnapshot: line.variantTitle,
        skuSnapshot: line.sku,
        quantity: line.quantity,
        unitPriceCents: line.priceCents,
        unitCostCents: line.costCents,
        lineTotalCents: line.lineTotalCents,
        currency: merchant.currency,
      }))
    );

    await tx.insert(inventoryMovements).values(
      preparedLines.map((line, idx) => ({
        merchantId: merchant.id,
        inventoryId: line.inventoryId,
        variantId: line.variantId,
        movementType: "order_reserve" as const,
        quantityDelta: -line.quantity,
        reservedDelta: 0,
        referenceType: "order",
        referenceId: createdOrder.id,
        idempotencyKey:
          idempotencyKey && idx === 0
            ? `order-create-${idempotencyKey}`
            : null,
        note: `Simulated storefront order ${orderNumber}`,
        actorProfileId: viewer.userId,
      }))
    );

    await tx.insert(financialEvents).values({
      merchantId: merchant.id,
      orderId: createdOrder.id,
      eventType: "order_captured",
      amountCents: subtotalCents,
      currency: merchant.currency,
      isEstimated: false,
      isSimulated: true,
      description: `Simulated checkout captured for ${orderNumber}`,
      idempotencyKey: idempotencyKey ? `order-fin-${idempotencyKey}` : null,
      occurredAt: now,
    });

    await tx
      .update(customers)
      .set({
        totalOrdersCount: sql`${customers.totalOrdersCount} + 1`,
        lifetimeSpentCents: sql`${customers.lifetimeSpentCents} + ${subtotalCents}`,
        updatedAt: now,
      })
      .where(eq(customers.id, customerAccount.customerId));

    await tx.insert(auditLogs).values({
      merchantId: merchant.id,
      actorProfileId: viewer.userId,
      actorRole: "customer",
      action: "order.simulated_created",
      entityType: "order",
      entityId: createdOrder.id,
      metadataJson: {
        orderNumber,
        totalCents: subtotalCents,
        itemCount: preparedLines.length,
      },
    });

    return {
      orderId: createdOrder.id,
      orderNumber: createdOrder.orderNumber,
      totalCents: createdOrder.totalCents,
      currency: createdOrder.currency,
    };
  });
}

/**
 * Lists orders owned strictly by the authenticated customer across merchants.
 */
export async function listCustomerOrders(viewer: AuthenticatedViewer) {
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) return [];

  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      merchantId: orders.merchantId,
      merchantName: merchants.name,
      merchantSlug: merchants.slug,
      status: orders.status,
      totalCents: orders.totalCents,
      currency: orders.currency,
      isSimulated: orders.isSimulated,
      placedAt: orders.placedAt,
      deliveredAt: orders.deliveredAt,
    })
    .from(orders)
    .innerJoin(merchants, eq(orders.merchantId, merchants.id))
    .where(inArray(orders.customerId, customerIds))
    .orderBy(desc(orders.placedAt));

  return rows;
}

/**
 * Fetches a single order ONLY if owned by the authenticated customer.
 * Strips unitCostCents from customer DTOs.
 */
export async function getCustomerOrderDetail(
  viewer: AuthenticatedViewer,
  orderId: string
) {
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) return null;

  const [order] = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      merchantId: orders.merchantId,
      merchantName: merchants.name,
      merchantSlug: merchants.slug,
      customerId: orders.customerId,
      status: orders.status,
      currency: orders.currency,
      subtotalCents: orders.subtotalCents,
      shippingCents: orders.shippingCents,
      taxCents: orders.taxCents,
      discountCents: orders.discountCents,
      totalCents: orders.totalCents,
      shippingAddressJson: orders.shippingAddressJson,
      isSimulated: orders.isSimulated,
      placedAt: orders.placedAt,
      deliveredAt: orders.deliveredAt,
    })
    .from(orders)
    .innerJoin(merchants, eq(orders.merchantId, merchants.id))
    .where(and(eq(orders.id, orderId), inArray(orders.customerId, customerIds)))
    .limit(1);

  if (!order) return null;

  const items = await db
    .select({
      id: orderItems.id,
      productId: orderItems.productId,
      variantId: orderItems.variantId,
      productTitleSnapshot: orderItems.productTitleSnapshot,
      variantTitleSnapshot: orderItems.variantTitleSnapshot,
      skuSnapshot: orderItems.skuSnapshot,
      quantity: orderItems.quantity,
      unitPriceCents: orderItems.unitPriceCents,
      lineTotalCents: orderItems.lineTotalCents,
      currency: orderItems.currency,
      productSlug: products.slug,
    })
    .from(orderItems)
    .innerJoin(products, eq(orderItems.productId, products.id))
    .where(eq(orderItems.orderId, order.id));

  return { order, items };
}

export async function markCustomerOrderDelivered(
  viewer: AuthenticatedViewer,
  orderId: string
) {
  const customerIds = viewer.customerAccounts.map((c) => c.customerId);
  if (customerIds.length === 0) {
    throw new AppError("FORBIDDEN", "Order not found for your account.");
  }

  const [updated] = await db
    .update(orders)
    .set({
      status: "delivered",
      deliveredAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(orders.id, orderId),
        inArray(orders.customerId, customerIds),
        eq(orders.isSimulated, true)
      )
    )
    .returning({ id: orders.id, merchantId: orders.merchantId });

  if (!updated) {
    throw new AppError("NOT_FOUND", "Order not found or unauthorized.");
  }

  await db.insert(auditLogs).values({
    merchantId: updated.merchantId,
    actorProfileId: viewer.userId,
    actorRole: "customer",
    action: "order.simulated_delivered",
    entityType: "order",
    entityId: updated.id,
  });
}
