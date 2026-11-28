import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  categories,
  customers,
  evidenceAssessments,
  exchangeOffers,
  financialEvents,
  inventory,
  inventoryMovements,
  knowledgeChunks,
  knowledgeDocuments,
  merchantMembers,
  merchants,
  merchantSettings,
  notifications,
  orderItems,
  orders,
  productImages,
  productReviews,
  products,
  productVariants,
  profiles,
  resolutionMessages,
  resolutionSessions,
  returnItems,
  returnPolicies,
  returnRequests,
  returnStatusHistory,
  rootCauseFindings,
} from "@/db/schema";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  DEMO_USERS,
  SEED_CATEGORIES,
  SEED_KNOWLEDGE_DOCS,
  SEED_MERCHANTS,
  SEED_PRODUCTS,
} from "@/db/seed/data";

const DEMO_PASSWORD = process.env.RETAINOS_DEMO_PASSWORD || "RetainDemo!2026";

async function ensureDemoAuthUser(params: {
  email: string;
  fullName: string;
  defaultRole: "customer" | "merchant";
}): Promise<string> {
  const admin = createSupabaseAdminClient();
  const emailLower = params.email.toLowerCase();

  // Check existing profile first to avoid unnecessary admin listUsers scans
  const [existingProfile] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.email, emailLower))
    .limit(1);

  let authUserId = existingProfile?.id;

  if (!authUserId) {
    const { data: listData, error: listErr } = await admin.auth.admin.listUsers({
      page: 1,
      perPage: 200,
    });
    if (listErr) {
      throw new Error(`Failed listing Supabase auth users: ${listErr.message}`);
    }

    const found = listData.users.find(
      (u) => u.email?.toLowerCase() === emailLower
    );

    if (found) {
      authUserId = found.id;
    } else {
      const { data: created, error: createErr } =
        await admin.auth.admin.createUser({
          email: emailLower,
          password: DEMO_PASSWORD,
          email_confirm: true,
          user_metadata: {
            full_name: params.fullName,
          },
        });
      if (createErr || !created.user) {
        throw new Error(
          `Failed creating auth user ${emailLower}: ${createErr?.message ?? "unknown"}`
        );
      }
      authUserId = created.user.id;
    }
  }

  await db
    .insert(profiles)
    .values({
      id: authUserId,
      email: emailLower,
      fullName: params.fullName,
      defaultRole: params.defaultRole,
    })
    .onConflictDoUpdate({
      target: profiles.id,
      set: {
        fullName: params.fullName,
        defaultRole: params.defaultRole,
        updatedAt: new Date(),
      },
    });

  return authUserId;
}

export async function runSeed() {
  console.log("[RetainOS Seed] Starting idempotent seed...");

  // 1. Auth users & profiles
  const userIds = new Map<string, string>();
  for (const user of DEMO_USERS) {
    const id = await ensureDemoAuthUser(user);
    userIds.set(user.key, id);
  }

  // 2. Merchants, settings, default policies, and memberships
  const merchantMap = new Map<string, string>();
  for (const m of SEED_MERCHANTS) {
    const [merchant] = await db
      .insert(merchants)
      .values({
        slug: m.slug,
        name: m.name,
        legalName: m.legalName,
        supportEmail: m.supportEmail,
        brandColor: m.brandColor,
        currency: m.currency,
        isDemo: true,
      })
      .onConflictDoUpdate({
        target: merchants.slug,
        set: {
          name: m.name,
          legalName: m.legalName,
          supportEmail: m.supportEmail,
          brandColor: m.brandColor,
          updatedAt: new Date(),
        },
      })
      .returning();

    merchantMap.set(m.key, merchant.id);

    await db
      .insert(merchantSettings)
      .values({
        merchantId: merchant.id,
        storefrontTagline: m.tagline,
        maxEvidenceUploadMb: 10,
        allowCustomerSelfSkipTroubleshooting: true,
        autoEscalateHighValueCents: 25000,
        aiAutoAssessmentEnabled: false,
      })
      .onConflictDoUpdate({
        target: merchantSettings.merchantId,
        set: {
          storefrontTagline: m.tagline,
          updatedAt: new Date(),
        },
      });

    const [existingPolicy] = await db
      .select({ id: returnPolicies.id })
      .from(returnPolicies)
      .where(
        and(
          eq(returnPolicies.merchantId, merchant.id),
          eq(returnPolicies.isDefault, true)
        )
      )
      .limit(1);

    if (!existingPolicy) {
      await db.insert(returnPolicies).values({
        merchantId: merchant.id,
        name: `${m.name} Standard Return & Exchange Policy`,
        isDefault: true,
        returnWindowDays: 30,
        requireEvidenceForReasonsJson: ["damaged", "defective", "wrong_item"],
        enableTroubleshooting: true,
        maxTroubleshootingAttempts: 3,
        minExchangeMarginBps: 1500,
        maxExchangeDiscountBps: 1500,
        estimatedReturnShippingCents: 900,
        estimatedHandlingCostCents: 600,
        restockingFeeBps: 0,
        autoApproveRefundWindowDays: 14,
        isActive: true,
      });
    }
  }

  const apexMerchantId = merchantMap.get("apexpulse")!;
  const nordicMerchantId = merchantMap.get("nordicthread")!;

  await db
    .insert(merchantMembers)
    .values({
      merchantId: apexMerchantId,
      profileId: userIds.get("apex_merchant")!,
      role: "owner",
      isActive: true,
    })
    .onConflictDoUpdate({
      target: [merchantMembers.merchantId, merchantMembers.profileId],
      set: { role: "owner", isActive: true, updatedAt: new Date() },
    });

  await db
    .insert(merchantMembers)
    .values({
      merchantId: nordicMerchantId,
      profileId: userIds.get("nordic_merchant")!,
      role: "owner",
      isActive: true,
    })
    .onConflictDoUpdate({
      target: [merchantMembers.merchantId, merchantMembers.profileId],
      set: { role: "owner", isActive: true, updatedAt: new Date() },
    });

  // 3. Customers per tenant
  async function upsertCustomer(
    merchantId: string,
    profileKey: string,
    email: string,
    fullName: string
  ) {
    const profileId = userIds.get(profileKey)!;
    const [row] = await db
      .insert(customers)
      .values({
        merchantId,
        profileId,
        email: email.toLowerCase(),
        fullName,
      })
      .onConflictDoUpdate({
        target: [customers.merchantId, customers.email],
        set: {
          profileId,
          fullName,
          updatedAt: new Date(),
        },
      })
      .returning();
    return row;
  }

  const alexCustomer = await upsertCustomer(
    apexMerchantId,
    "alex_customer",
    "alex.customer@retainos.demo",
    "Alex Rivera"
  );
  const mayaCustomer = await upsertCustomer(
    apexMerchantId,
    "maya_customer",
    "maya.customer@retainos.demo",
    "Maya Chen"
  );
  const liamCustomer = await upsertCustomer(
    nordicMerchantId,
    "liam_nordic",
    "liam.nordic@retainos.demo",
    "Liam Holm"
  );

  // 4. Categories
  const categoryMap = new Map<string, string>();
  for (const cat of SEED_CATEGORIES) {
    const merchantId = merchantMap.get(cat.merchantKey)!;
    const [row] = await db
      .insert(categories)
      .values({
        merchantId,
        slug: cat.slug,
        name: cat.name,
        description: cat.description,
        sortOrder: cat.sortOrder,
      })
      .onConflictDoUpdate({
        target: [categories.merchantId, categories.slug],
        set: {
          name: cat.name,
          description: cat.description,
          sortOrder: cat.sortOrder,
          updatedAt: new Date(),
        },
      })
      .returning();
    categoryMap.set(`${cat.merchantKey}:${cat.slug}`, row.id);
  }

  // 5. Products, Variants, Inventory, Images, and Reviews
  const productMap = new Map<string, string>();
  const variantMap = new Map<
    string,
    { id: string; productId: string; merchantId: string; priceCents: number; costCents: number; title: string }
  >();

  for (const prod of SEED_PRODUCTS) {
    const merchantId = merchantMap.get(prod.merchantKey)!;
    const categoryId = categoryMap.get(`${prod.merchantKey}:${prod.categorySlug}`)!;

    const [productRow] = await db
      .insert(products)
      .values({
        merchantId,
        categoryId,
        slug: prod.slug,
        name: prod.name,
        shortDescription: prod.shortDescription,
        description: prod.description,
        brand: prod.brand,
        specsJson: prod.specs,
        isActive: true,
        isReturnable: true,
        returnWindowDays: prod.returnWindowDays ?? 30,
      })
      .onConflictDoUpdate({
        target: [products.merchantId, products.slug],
        set: {
          name: prod.name,
          shortDescription: prod.shortDescription,
          description: prod.description,
          specsJson: prod.specs,
          updatedAt: new Date(),
        },
      })
      .returning();

    productMap.set(`${prod.merchantKey}:${prod.slug}`, productRow.id);

    // Primary product image (idempotent)
    const [existingImg] = await db
      .select({ id: productImages.id })
      .from(productImages)
      .where(
        and(
          eq(productImages.productId, productRow.id),
          eq(productImages.isPrimary, true)
        )
      )
      .limit(1);

    if (!existingImg) {
      await db.insert(productImages).values({
        merchantId,
        productId: productRow.id,
        url: prod.imageUrl,
        altText: prod.name,
        sortOrder: 0,
        isPrimary: true,
      });
    }

    for (const v of prod.variants) {
      const [variantRow] = await db
        .insert(productVariants)
        .values({
          merchantId,
          productId: productRow.id,
          sku: v.sku,
          title: v.title,
          optionValuesJson: v.optionValues,
          compatibilityGroup: v.compatibilityGroup,
          priceCents: v.priceCents,
          costCents: v.costCents,
          compareAtPriceCents: v.compareAtPriceCents ?? null,
          currency: "USD",
          weightGrams: v.weightGrams,
          isActive: true,
        })
        .onConflictDoUpdate({
          target: [productVariants.merchantId, productVariants.sku],
          set: {
            title: v.title,
            compatibilityGroup: v.compatibilityGroup,
            priceCents: v.priceCents,
            costCents: v.costCents,
            compareAtPriceCents: v.compareAtPriceCents ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();

      variantMap.set(v.sku, {
        id: variantRow.id,
        productId: productRow.id,
        merchantId,
        priceCents: v.priceCents,
        costCents: v.costCents,
        title: v.title,
      });

      const [invRow] = await db
        .insert(inventory)
        .values({
          merchantId,
          variantId: variantRow.id,
          quantityOnHand: v.stockOnHand,
          quantityReserved: 0,
          reorderPoint: v.reorderPoint ?? 5,
        })
        .onConflictDoNothing({
          target: [inventory.merchantId, inventory.variantId],
        })
        .returning();

      if (invRow) {
        await db
          .insert(inventoryMovements)
          .values({
            merchantId,
            inventoryId: invRow.id,
            variantId: variantRow.id,
            movementType: "restock",
            quantityDelta: v.stockOnHand,
            reservedDelta: 0,
            referenceType: "seed",
            idempotencyKey: `seed-init-${v.sku}`,
            note: "Initial seeded warehouse stock",
          })
          .onConflictDoNothing();
      }
    }

    // Seed reviews idempotently if product currently has none
    const existingReviews = await db
      .select({ id: productReviews.id })
      .from(productReviews)
      .where(eq(productReviews.productId, productRow.id))
      .limit(1);

    if (existingReviews.length === 0 && prod.reviews.length > 0) {
      await db.insert(productReviews).values(
        prod.reviews.map((rev) => ({
          merchantId,
          productId: productRow.id,
          authorName: rev.authorName,
          rating: rev.rating,
          title: rev.title,
          body: rev.body,
          verifiedPurchase: true,
          sentimentTagsJson: rev.sentimentTags,
        }))
      );
    }
  }

  // 6. Knowledge Base Documents & Chunks (no embeddings needed during initial seed)
  const {
    computeDocumentContentHash,
    normalizeKnowledgeText,
  } = await import("@/features/knowledge-base/chunking");

  for (const doc of SEED_KNOWLEDGE_DOCS) {
    const merchantId = merchantMap.get(doc.merchantKey)!;
    const productId = doc.productSlug
      ? (productMap.get(`${doc.merchantKey}:${doc.productSlug}`) ?? null)
      : null;

    const normTitle = normalizeKnowledgeText(doc.title);
    const normContent = normalizeKnowledgeText(doc.content);
    const contentHash = computeDocumentContentHash({
      merchantId,
      productId,
      sourceType: doc.sourceType,
      title: normTitle,
      content: normContent,
    });

    const [docRow] = await db
      .insert(knowledgeDocuments)
      .values({
        merchantId,
        productId,
        sourceType: doc.sourceType,
        slug: doc.slug,
        title: normTitle,
        content: normContent,
        isPublished: true,
        metadataJson: {
          contentHash,
          normalized: true,
          isSyntheticDemoContent: true,
          indexingStatus: "keyword_only",
          indexedChunkHashes: {},
        },
      })
      .onConflictDoUpdate({
        target: [knowledgeDocuments.merchantId, knowledgeDocuments.slug],
        set: {
          title: normTitle,
          content: normContent,
          productId,
          metadataJson: {
            contentHash,
            normalized: true,
            isSyntheticDemoContent: true,
            indexingStatus: "keyword_only",
            indexedChunkHashes: {},
          },
          updatedAt: new Date(),
        },
      })
      .returning();

    for (let i = 0; i < doc.chunks.length; i++) {
      const ch = doc.chunks[i];
      const normHeading = normalizeKnowledgeText(ch.heading);
      const normChunkContent = normalizeKnowledgeText(ch.content);
      await db
        .insert(knowledgeChunks)
        .values({
          merchantId,
          documentId: docRow.id,
          productId,
          chunkIndex: i,
          heading: normHeading,
          content: normChunkContent,
          tokenCount: Math.ceil(normChunkContent.split(/\s+/).length * 1.3),
        })
        .onConflictDoUpdate({
          target: [knowledgeChunks.documentId, knowledgeChunks.chunkIndex],
          set: {
            heading: normHeading,
            content: normChunkContent,
            productId,
          },
        });
    }
  }

  // 7. Historical Orders & Demo Scenario Records
  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  async function seedDeliveredOrder(params: {
    merchantId: string;
    customerId: string;
    orderNumber: string;
    placedDaysAgo: number;
    deliveredDaysAgo: number;
    recipientName: string;
    items: Array<{ sku: string; quantity: number }>;
  }) {
    const [existing] = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.merchantId, params.merchantId),
          eq(orders.orderNumber, params.orderNumber)
        )
      )
      .limit(1);

    if (existing) {
      const existingItems = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, existing.id));
      return { orderId: existing.id, items: existingItems };
    }

    let subtotalCents = 0;
    const resolvedItems = params.items.map((item) => {
      const variant = variantMap.get(item.sku)!;
      const lineTotal = variant.priceCents * item.quantity;
      subtotalCents += lineTotal;
      return {
        ...item,
        variant,
        lineTotal,
      };
    });

    const [createdOrder] = await db
      .insert(orders)
      .values({
        merchantId: params.merchantId,
        customerId: params.customerId,
        orderNumber: params.orderNumber,
        status: "delivered",
        currency: "USD",
        subtotalCents,
        shippingCents: 0,
        taxCents: 0,
        discountCents: 0,
        totalCents: subtotalCents,
        shippingAddressJson: {
          recipientName: params.recipientName,
          line1: "420 Market Street, Suite 400",
          city: "San Francisco",
          state: "CA",
          postalCode: "94105",
          countryCode: "US",
        },
        isSimulated: true,
        placedAt: daysAgo(params.placedDaysAgo),
        deliveredAt: daysAgo(params.deliveredDaysAgo),
      })
      .returning();

    const insertedItems = await db
      .insert(orderItems)
      .values(
        resolvedItems.map((entry) => ({
          merchantId: params.merchantId,
          orderId: createdOrder.id,
          productId: entry.variant.productId,
          variantId: entry.variant.id,
          productTitleSnapshot: entry.sku,
          variantTitleSnapshot: entry.variant.title,
          skuSnapshot: entry.sku,
          quantity: entry.quantity,
          unitPriceCents: entry.variant.priceCents,
          unitCostCents: entry.variant.costCents,
          lineTotalCents: entry.lineTotal,
          currency: "USD",
        }))
      )
      .returning();

    await db
      .insert(financialEvents)
      .values({
        merchantId: params.merchantId,
        orderId: createdOrder.id,
        eventType: "order_captured",
        amountCents: subtotalCents,
        currency: "USD",
        isEstimated: false,
        isSimulated: true,
        description: `Simulated order capture for ${params.orderNumber}`,
        idempotencyKey: `seed-order-captured-${params.orderNumber}`,
        occurredAt: daysAgo(params.placedDaysAgo),
      })
      .onConflictDoNothing();

    await db
      .update(customers)
      .set({
        totalOrdersCount: sql`${customers.totalOrdersCount} + 1`,
        lifetimeSpentCents: sql`${customers.lifetimeSpentCents} + ${subtotalCents}`,
      })
      .where(eq(customers.id, params.customerId));

    return { orderId: createdOrder.id, items: insertedItems };
  }

  // Orders for Alex (ready for live interactive testing of Scenarios A, B, C)
  await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: alexCustomer.id,
    orderNumber: "AP-ORD-1001",
    placedDaysAgo: 7,
    deliveredDaysAgo: 4,
    recipientName: "Alex Rivera",
    items: [
      { sku: "AP-BUDS-PRO-BLK", quantity: 1 },
      { sku: "AP-GAN-65-BLK", quantity: 1 },
    ],
  });

  await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: alexCustomer.id,
    orderNumber: "AP-ORD-1002",
    placedDaysAgo: 10,
    deliveredDaysAgo: 6,
    recipientName: "Alex Rivera",
    items: [
      { sku: "AP-LIGHT-BAR", quantity: 1 },
      { sku: "AP-KEY75-TAC", quantity: 1 },
    ],
  });

  await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: alexCustomer.id,
    orderNumber: "AP-ORD-1003",
    placedDaysAgo: 14,
    deliveredDaysAgo: 11,
    recipientName: "Alex Rivera",
    items: [{ sku: "AP-DOCK-7-GRY", quantity: 1 }],
  });

  // Orders for Maya (historical returns populating Scenario D Root Cause Radar & analytics)
  const mayaOrder1 = await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderNumber: "AP-ORD-1004",
    placedDaysAgo: 18,
    deliveredDaysAgo: 15,
    recipientName: "Maya Chen",
    items: [
      { sku: "AP-BUDS-PRO-BLK", quantity: 1 },
      { sku: "AP-STAND-STD", quantity: 1 },
    ],
  });

  const mayaOrder2 = await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderNumber: "AP-ORD-1005",
    placedDaysAgo: 21,
    deliveredDaysAgo: 17,
    recipientName: "Maya Chen",
    items: [{ sku: "AP-GAN-65-BLK", quantity: 1 }],
  });

  const mayaOrder3 = await seedDeliveredOrder({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderNumber: "AP-ORD-1006",
    placedDaysAgo: 25,
    deliveredDaysAgo: 22,
    recipientName: "Maya Chen",
    items: [{ sku: "AP-BUDS-PRO-SLV", quantity: 1 }],
  });

  // NordicThread isolated tenant order (Scenario E)
  const liamOrder = await seedDeliveredOrder({
    merchantId: nordicMerchantId,
    customerId: liamCustomer.id,
    orderNumber: "NT-ORD-5001",
    placedDaysAgo: 8,
    deliveredDaysAgo: 5,
    recipientName: "Liam Holm",
    items: [{ sku: "NT-KNIT-M", quantity: 1 }],
  });

  // Pre-seed historical return records so merchant analytics & root cause radar show live DB data
  async function seedHistoricalReturn(params: {
    merchantId: string;
    customerId: string;
    orderId: string;
    orderItemId: string;
    variantId: string;
    unitPriceCents: number;
    unitCostCents: number;
    returnNumber: string;
    reason:
      | "damaged"
      | "defective"
      | "wrong_item"
      | "size_fit"
      | "not_working"
      | "compatibility"
      | "not_as_expected"
      | "changed_mind"
      | "other";
    status:
      | "RESOLVED"
      | "EXCHANGE_ACCEPTED"
      | "REFUND_REQUESTED"
      | "MANUAL_REVIEW"
      | "TROUBLESHOOTING";
    customerNote: string;
    daysAgoCount: number;
    requiresManualReview?: boolean;
    outcome?: string;
  }) {
    const [existing] = await db
      .select({ id: returnRequests.id })
      .from(returnRequests)
      .where(
        and(
          eq(returnRequests.merchantId, params.merchantId),
          eq(returnRequests.returnNumber, params.returnNumber)
        )
      )
      .limit(1);

    if (existing) return existing.id;

    const [ret] = await db
      .insert(returnRequests)
      .values({
        merchantId: params.merchantId,
        customerId: params.customerId,
        orderId: params.orderId,
        returnNumber: params.returnNumber,
        status: params.status,
        primaryReason: params.reason,
        customerNote: params.customerNote,
        requiresManualReview: params.requiresManualReview ?? false,
        resolutionOutcome: params.outcome ?? null,
        currency: "USD",
        idempotencyKey: `seed-${params.returnNumber}`,
        requestedAt: daysAgo(params.daysAgoCount),
        resolvedAt:
          params.status === "RESOLVED" || params.status === "EXCHANGE_ACCEPTED"
            ? daysAgo(Math.max(1, params.daysAgoCount - 1))
            : null,
      })
      .returning();

    const [retItem] = await db
      .insert(returnItems)
      .values({
        merchantId: params.merchantId,
        returnRequestId: ret.id,
        orderItemId: params.orderItemId,
        variantId: params.variantId,
        quantity: 1,
        reason: params.reason,
        unitPriceCents: params.unitPriceCents,
        unitCostCents: params.unitCostCents,
        currency: "USD",
      })
      .returning();

    const [session] = await db
      .insert(resolutionSessions)
      .values({
        merchantId: params.merchantId,
        returnRequestId: ret.id,
        customerId: params.customerId,
        channel: "guided",
        currentStep: params.status.toLowerCase(),
        troubleshootingResolved: params.status === "RESOLVED",
      })
      .returning();

    await db.insert(resolutionMessages).values({
      merchantId: params.merchantId,
      sessionId: session.id,
      senderType: "customer",
      content: params.customerNote,
    });

    await db.insert(returnStatusHistory).values({
      merchantId: params.merchantId,
      returnRequestId: ret.id,
      fromStatus: null,
      toStatus: params.status,
      actorRole: "system",
      reason: `Historical seed status (${params.status})`,
    });

    if (params.status === "RESOLVED") {
      await db
        .insert(financialEvents)
        .values({
          merchantId: params.merchantId,
          orderId: params.orderId,
          returnRequestId: ret.id,
          eventType: "avoided_return_cost_estimated",
          amountCents: 1500,
          currency: "USD",
          isEstimated: true,
          isSimulated: true,
          description: `Estimated reverse logistics avoided via troubleshooting on ${params.returnNumber}`,
          idempotencyKey: `seed-avoided-${params.returnNumber}`,
          occurredAt: daysAgo(params.daysAgoCount),
        })
        .onConflictDoNothing();
    }

    if (params.status === "EXCHANGE_ACCEPTED") {
      const targetVariant = variantMap.get("AP-GAN-100-BLK")!;
      await db.insert(exchangeOffers).values({
        merchantId: params.merchantId,
        returnRequestId: ret.id,
        sessionId: session.id,
        returnItemId: retItem.id,
        offeredVariantId: targetVariant.id,
        offerRank: 1,
        offerReason: "Upgraded to 100W PD 3.1 for full laptop power delivery.",
        originalItemValueCents: params.unitPriceCents,
        offeredVariantPriceCents: targetVariant.priceCents,
        discountCents: 0,
        netPriceDifferenceCents: targetVariant.priceCents - params.unitPriceCents,
        estimatedReplacementCostCents: targetVariant.costCents,
        estimatedFulfillmentCostCents: 600,
        projectedMarginCents:
          targetVariant.priceCents - targetVariant.costCents - 600,
        projectedMarginBps: 6076,
        currency: "USD",
        status: "accepted",
        expiresAt: daysAgo(-7),
        acceptedAt: daysAgo(params.daysAgoCount - 1),
        idempotencyKey: `seed-offer-${params.returnNumber}`,
      });

      await db
        .insert(financialEvents)
        .values([
          {
            merchantId: params.merchantId,
            orderId: params.orderId,
            returnRequestId: ret.id,
            eventType: "exchange_created_simulated",
            amountCents: params.unitPriceCents,
            currency: "USD",
            isEstimated: false,
            isSimulated: true,
            description: `Retained revenue via exchange on ${params.returnNumber}`,
            idempotencyKey: `seed-exch-${params.returnNumber}`,
            occurredAt: daysAgo(params.daysAgoCount - 1),
          },
          {
            merchantId: params.merchantId,
            orderId: params.orderId,
            returnRequestId: ret.id,
            eventType: "exchange_upsell_captured_simulated",
            amountCents: Math.max(
              0,
              targetVariant.priceCents - params.unitPriceCents
            ),
            currency: "USD",
            isEstimated: false,
            isSimulated: true,
            description: `Net upsell captured on ${params.returnNumber}`,
            idempotencyKey: `seed-upsell-${params.returnNumber}`,
            occurredAt: daysAgo(params.daysAgoCount - 1),
          },
        ])
        .onConflictDoNothing();
    }

    if (params.status === "MANUAL_REVIEW") {
      await db.insert(evidenceAssessments).values({
        merchantId: params.merchantId,
        returnRequestId: ret.id,
        source: "deterministic",
        reportedIssue: params.customerNote,
        observableEvidence:
          "Pending merchant operator visual review of customer packaging/item submission.",
        evidenceQuality: "adequate",
        productConsistency: "uncertain",
        uncertaintyNotes:
          "Automated AI vision disabled in non-AI mode; routed to merchant queue.",
        recommendedNextAction: "Inspect customer upload and verify serial SKU.",
        requiresManualReview: true,
      });
    }

    return ret.id;
  }

  const budsItem1 = mayaOrder1.items.find(
    (i) => i.skuSnapshot === "AP-BUDS-PRO-BLK"
  )!;
  const standItem1 = mayaOrder1.items.find(
    (i) => i.skuSnapshot === "AP-STAND-STD"
  )!;
  const gan65Item = mayaOrder2.items[0];
  const budsItem2 = mayaOrder3.items[0];
  const knitItem = liamOrder.items[0];

  await seedHistoricalReturn({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderId: mayaOrder1.orderId,
    orderItemId: budsItem1.id,
    variantId: budsItem1.variantId,
    unitPriceCents: budsItem1.unitPriceCents,
    unitCostCents: budsItem1.unitCostCents,
    returnNumber: "AP-RET-2001",
    reason: "not_working",
    status: "RESOLVED",
    customerNote: "Right earbud would not charge until protective contact film was removed and reset.",
    daysAgoCount: 12,
    outcome: "resolved_via_troubleshooting",
  });

  await seedHistoricalReturn({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderId: mayaOrder2.orderId,
    orderItemId: gan65Item.id,
    variantId: gan65Item.variantId,
    unitPriceCents: gan65Item.unitPriceCents,
    unitCostCents: gan65Item.unitCostCents,
    returnNumber: "AP-RET-2002",
    reason: "compatibility",
    status: "EXCHANGE_ACCEPTED",
    customerNote: "65W charger shows slow-charging warning on my 15-inch creator laptop.",
    daysAgoCount: 10,
    outcome: "exchanged_to_AP-GAN-100-BLK",
  });

  await seedHistoricalReturn({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderId: mayaOrder3.orderId,
    orderItemId: budsItem2.id,
    variantId: budsItem2.variantId,
    unitPriceCents: budsItem2.unitPriceCents,
    unitCostCents: budsItem2.unitCostCents,
    returnNumber: "AP-RET-2003",
    reason: "not_working",
    status: "MANUAL_REVIEW",
    customerNote: "Right earbud copper contact pin corroded after 3 days of normal use.",
    daysAgoCount: 5,
    requiresManualReview: true,
  });

  await seedHistoricalReturn({
    merchantId: apexMerchantId,
    customerId: mayaCustomer.id,
    orderId: mayaOrder1.orderId,
    orderItemId: standItem1.id,
    variantId: standItem1.variantId,
    unitPriceCents: standItem1.unitPriceCents,
    unitCostCents: standItem1.unitCostCents,
    returnNumber: "AP-RET-2004",
    reason: "size_fit",
    status: "TROUBLESHOOTING",
    customerNote: "Standard stand feels too narrow for my 16-inch workstation.",
    daysAgoCount: 3,
  });

  await seedHistoricalReturn({
    merchantId: nordicMerchantId,
    customerId: liamCustomer.id,
    orderId: liamOrder.orderId,
    orderItemId: knitItem.id,
    variantId: knitItem.variantId,
    unitPriceCents: knitItem.unitPriceCents,
    unitCostCents: knitItem.unitCostCents,
    returnNumber: "NT-RET-5001",
    reason: "size_fit",
    status: "TROUBLESHOOTING",
    customerNote: "Medium crew fits tight across shoulders; looking to swap for Large.",
    daysAgoCount: 2,
  });

  // 8. Seed initial Root Cause Finding for Scenario D
  const budsProdId = productMap.get("apexpulse:pulsebuds-pro-anc")!;
  await db
    .insert(rootCauseFindings)
    .values({
      merchantId: apexMerchantId,
      productId: budsProdId,
      variantId: budsItem1.variantId,
      sku: "AP-BUDS-PRO-BLK",
      dominantReason: "not_working",
      severity: "high",
      status: "open",
      returnCount: 2,
      orderCount: 3,
      returnRateBps: 6667,
      reviewSignalsCount: 1,
      sourceMode: "deterministic",
      summary:
        "Recurring right-earbud charging contact and out-of-box film confusion detected across PulseBuds Pro returns and verified reviews.",
      evidenceDigestJson: {
        affectedSkus: ["AP-BUDS-PRO-BLK", "AP-BUDS-PRO-SLV"],
        signals: ["charging_contact_film", "reset_fixes_pairing"],
      },
      recommendedAction:
        "Add bright pull-tab on stem contact sticker and auto-surface Step 1 cleaning guide at return initiation.",
    })
    .onConflictDoUpdate({
      target: [
        rootCauseFindings.merchantId,
        rootCauseFindings.sku,
        rootCauseFindings.dominantReason,
      ],
      set: {
        returnCount: 2,
        orderCount: 3,
        returnRateBps: 6667,
        updatedAt: new Date(),
      },
    });

  // 9. Audit log + Merchant Notification
  const [existingAudit] = await db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.merchantId, apexMerchantId),
        eq(auditLogs.action, "seed.initialized")
      )
    )
    .limit(1);

  if (!existingAudit) {
    await db.insert(auditLogs).values({
      merchantId: apexMerchantId,
      actorProfileId: userIds.get("apex_merchant")!,
      actorRole: "system",
      action: "seed.initialized",
      entityType: "merchant",
      entityId: apexMerchantId,
      metadataJson: {
        seededMerchants: 2,
        seededProducts: SEED_PRODUCTS.length,
      },
    });

    await db.insert(notifications).values({
      merchantId: apexMerchantId,
      recipientProfileId: userIds.get("apex_merchant")!,
      title: "Root Cause Radar: PulseBuds Pro contact alert",
      body: "2 recent PulseBuds Pro returns cite right-earbud charging contacts. Review SKU telemetry in Root Cause Radar.",
      category: "root_cause",
      actionHref: "/merchant/root-cause",
    });
  }

  console.log("[RetainOS Seed] Completed successfully.");
}
