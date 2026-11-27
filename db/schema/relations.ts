import { relations } from "drizzle-orm";
import {
  customerAddresses,
  customers,
  merchantMembers,
  merchants,
  profiles,
} from "./identity";
import {
  categories,
  inventory,
  inventoryMovements,
  orderItems,
  orders,
  productImages,
  productReviews,
  products,
  productVariants,
} from "./commerce";
import {
  resolutionMessages,
  resolutionSessions,
  returnEvidence,
  returnItems,
  returnPolicies,
  returnRequests,
  returnStatusHistory,
  troubleshootingAttempts,
} from "./returns";
import {
  exchangeOffers,
  exchangeOrderItems,
  exchangeOrders,
  exchangeStatusHistory,
} from "./exchanges";
import {
  aiSessions,
  aiToolEvents,
  evidenceAssessments,
  knowledgeChunks,
  knowledgeDocuments,
  rootCauseFindings,
} from "./knowledge";
import {
  auditLogs,
  financialEvents,
  merchantSettings,
  notifications,
} from "./operations";

export const profilesRelations = relations(profiles, ({ many }) => ({
  merchantMemberships: many(merchantMembers),
  customerAccounts: many(customers),
  notifications: many(notifications),
}));

export const merchantsRelations = relations(merchants, ({ one, many }) => ({
  settings: one(merchantSettings, {
    fields: [merchants.id],
    references: [merchantSettings.merchantId],
  }),
  members: many(merchantMembers),
  customers: many(customers),
  categories: many(categories),
  products: many(products),
  orders: many(orders),
  returnPolicies: many(returnPolicies),
  returnRequests: many(returnRequests),
  exchangeOrders: many(exchangeOrders),
  knowledgeDocuments: many(knowledgeDocuments),
  rootCauseFindings: many(rootCauseFindings),
  financialEvents: many(financialEvents),
}));

export const merchantMembersRelations = relations(
  merchantMembers,
  ({ one }) => ({
    merchant: one(merchants, {
      fields: [merchantMembers.merchantId],
      references: [merchants.id],
    }),
    profile: one(profiles, {
      fields: [merchantMembers.profileId],
      references: [profiles.id],
    }),
  })
);

export const customersRelations = relations(customers, ({ one, many }) => ({
  merchant: one(merchants, {
    fields: [customers.merchantId],
    references: [merchants.id],
  }),
  profile: one(profiles, {
    fields: [customers.profileId],
    references: [profiles.id],
  }),
  addresses: many(customerAddresses),
  orders: many(orders),
  returnRequests: many(returnRequests),
  exchangeOrders: many(exchangeOrders),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  merchant: one(merchants, {
    fields: [categories.merchantId],
    references: [merchants.id],
  }),
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  merchant: one(merchants, {
    fields: [products.merchantId],
    references: [merchants.id],
  }),
  category: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  variants: many(productVariants),
  images: many(productImages),
  reviews: many(productReviews),
  knowledgeDocuments: many(knowledgeDocuments),
}));

export const productVariantsRelations = relations(
  productVariants,
  ({ one, many }) => ({
    merchant: one(merchants, {
      fields: [productVariants.merchantId],
      references: [merchants.id],
    }),
    product: one(products, {
      fields: [productVariants.productId],
      references: [products.id],
    }),
    inventory: one(inventory, {
      fields: [productVariants.id],
      references: [inventory.variantId],
    }),
    movements: many(inventoryMovements),
  })
);

export const ordersRelations = relations(orders, ({ one, many }) => ({
  merchant: one(merchants, {
    fields: [orders.merchantId],
    references: [merchants.id],
  }),
  customer: one(customers, {
    fields: [orders.customerId],
    references: [customers.id],
  }),
  items: many(orderItems),
  returnRequests: many(returnRequests),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  product: one(products, {
    fields: [orderItems.productId],
    references: [products.id],
  }),
  variant: one(productVariants, {
    fields: [orderItems.variantId],
    references: [productVariants.id],
  }),
}));

export const returnRequestsRelations = relations(
  returnRequests,
  ({ one, many }) => ({
    merchant: one(merchants, {
      fields: [returnRequests.merchantId],
      references: [merchants.id],
    }),
    customer: one(customers, {
      fields: [returnRequests.customerId],
      references: [customers.id],
    }),
    order: one(orders, {
      fields: [returnRequests.orderId],
      references: [orders.id],
    }),
    items: many(returnItems),
    evidence: many(returnEvidence),
    history: many(returnStatusHistory),
    session: one(resolutionSessions, {
      fields: [returnRequests.id],
      references: [resolutionSessions.returnRequestId],
    }),
    assessments: many(evidenceAssessments),
    exchangeOffers: many(exchangeOffers),
    exchangeOrders: many(exchangeOrders),
  })
);

export const returnItemsRelations = relations(returnItems, ({ one }) => ({
  returnRequest: one(returnRequests, {
    fields: [returnItems.returnRequestId],
    references: [returnRequests.id],
  }),
  orderItem: one(orderItems, {
    fields: [returnItems.orderItemId],
    references: [orderItems.id],
  }),
  variant: one(productVariants, {
    fields: [returnItems.variantId],
    references: [productVariants.id],
  }),
}));

export const resolutionSessionsRelations = relations(
  resolutionSessions,
  ({ one, many }) => ({
    returnRequest: one(returnRequests, {
      fields: [resolutionSessions.returnRequestId],
      references: [returnRequests.id],
    }),
    messages: many(resolutionMessages),
    troubleshootingAttempts: many(troubleshootingAttempts),
    exchangeOffers: many(exchangeOffers),
  })
);

export const exchangeOffersRelations = relations(exchangeOffers, ({ one }) => ({
  returnRequest: one(returnRequests, {
    fields: [exchangeOffers.returnRequestId],
    references: [returnRequests.id],
  }),
  offeredVariant: one(productVariants, {
    fields: [exchangeOffers.offeredVariantId],
    references: [productVariants.id],
  }),
}));

export const exchangeOrdersRelations = relations(
  exchangeOrders,
  ({ one, many }) => ({
    returnRequest: one(returnRequests, {
      fields: [exchangeOrders.returnRequestId],
      references: [returnRequests.id],
    }),
    exchangeOffer: one(exchangeOffers, {
      fields: [exchangeOrders.exchangeOfferId],
      references: [exchangeOffers.id],
    }),
    items: many(exchangeOrderItems),
    history: many(exchangeStatusHistory),
  })
);

export const knowledgeDocumentsRelations = relations(
  knowledgeDocuments,
  ({ one, many }) => ({
    merchant: one(merchants, {
      fields: [knowledgeDocuments.merchantId],
      references: [merchants.id],
    }),
    product: one(products, {
      fields: [knowledgeDocuments.productId],
      references: [products.id],
    }),
    chunks: many(knowledgeChunks),
  })
);

export const knowledgeChunksRelations = relations(
  knowledgeChunks,
  ({ one }) => ({
    document: one(knowledgeDocuments, {
      fields: [knowledgeChunks.documentId],
      references: [knowledgeDocuments.id],
    }),
    product: one(products, {
      fields: [knowledgeChunks.productId],
      references: [products.id],
    }),
  })
);

export const aiSessionsRelations = relations(aiSessions, ({ many }) => ({
  toolEvents: many(aiToolEvents),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  merchant: one(merchants, {
    fields: [auditLogs.merchantId],
    references: [merchants.id],
  }),
  actor: one(profiles, {
    fields: [auditLogs.actorProfileId],
    references: [profiles.id],
  }),
}));

export const financialEventsRelations = relations(
  financialEvents,
  ({ one }) => ({
    merchant: one(merchants, {
      fields: [financialEvents.merchantId],
      references: [merchants.id],
    }),
    returnRequest: one(returnRequests, {
      fields: [financialEvents.returnRequestId],
      references: [returnRequests.id],
    }),
    exchangeOrder: one(exchangeOrders, {
      fields: [financialEvents.exchangeOrderId],
      references: [exchangeOrders.id],
    }),
  })
);
