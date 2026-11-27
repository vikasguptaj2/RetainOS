import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import {
  aiSessionStatusEnum,
  assessmentSourceEnum,
  knowledgeSourceTypeEnum,
  returnReasonEnum,
  rootCauseSeverityEnum,
  rootCauseStatusEnum,
} from "./enums";
import { merchants, profiles } from "./identity";
import { products, productVariants } from "./commerce";
import { returnEvidence, returnRequests } from "./returns";

export const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    sourceType: knowledgeSourceTypeEnum("source_type").notNull(),
    title: text("title").notNull(),
    slug: text("slug").notNull(),
    content: text("content").notNull(),
    version: integer("version").default(1).notNull(),
    isPublished: boolean("is_published").default(true).notNull(),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    searchVector: tsvector("search_vector"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("knowledge_documents_merchant_slug_uidx").on(
      t.merchantId,
      t.slug
    ),
    index("knowledge_documents_merchant_product_idx").on(
      t.merchantId,
      t.productId,
      t.sourceType
    ),
    index("knowledge_documents_search_gin_idx").using("gin", t.searchVector),
  ]
).enableRLS();

export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => products.id, {
      onDelete: "set null",
    }),
    chunkIndex: integer("chunk_index").notNull(),
    heading: text("heading"),
    content: text("content").notNull(),
    tokenCount: integer("token_count").default(0).notNull(),
    embeddingModel: text("embedding_model"),
    embeddingDimensions: integer("embedding_dimensions"),
    embedding: vector("embedding", { dimensions: 1536 }),
    searchVector: tsvector("search_vector"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("knowledge_chunks_doc_index_uidx").on(
      t.documentId,
      t.chunkIndex
    ),
    index("knowledge_chunks_merchant_product_idx").on(
      t.merchantId,
      t.productId
    ),
    index("knowledge_chunks_search_gin_idx").using("gin", t.searchVector),
    index("knowledge_chunks_embedding_hnsw_idx").using(
      "hnsw",
      t.embedding.op("vector_cosine_ops")
    ),
  ]
).enableRLS();

export const aiSessions = pgTable(
  "ai_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id").references(
      () => returnRequests.id,
      { onDelete: "set null" }
    ),
    engineName: text("engine_name").notNull(),
    provider: text("provider").default("deterministic").notNull(),
    modelId: text("model_id").default("deterministic-v1").notNull(),
    status: aiSessionStatusEnum("status").default("active").notNull(),
    inputSummaryJson: jsonb("input_summary_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    decisionSummary: text("decision_summary"),
    latencyMs: integer("latency_ms"),
    tokenUsageJson: jsonb("token_usage_json").$type<{
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    }>(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_sessions_merchant_engine_created_idx").on(
      t.merchantId,
      t.engineName,
      t.createdAt
    ),
    index("ai_sessions_return_id_idx").on(t.returnRequestId),
  ]
).enableRLS();

export const aiToolEvents = pgTable(
  "ai_tool_events",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    aiSessionId: uuid("ai_session_id")
      .notNull()
      .references(() => aiSessions.id, { onDelete: "cascade" }),
    toolName: text("tool_name").notNull(),
    status: text("status").notNull(),
    durationMs: integer("duration_ms").default(0).notNull(),
    inputJson: jsonb("input_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    outputSummaryJson: jsonb("output_summary_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    errorMessage: text("error_message"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("ai_tool_events_session_created_idx").on(
      t.aiSessionId,
      t.createdAt
    ),
    index("ai_tool_events_merchant_id_idx").on(t.merchantId),
  ]
).enableRLS();

export const evidenceAssessments = pgTable(
  "evidence_assessments",
  {
    id: uuid("id").defaultRandom().primaryKey().notNull(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    returnRequestId: uuid("return_request_id")
      .notNull()
      .references(() => returnRequests.id, { onDelete: "cascade" }),
    returnEvidenceId: uuid("return_evidence_id").references(
      () => returnEvidence.id,
      { onDelete: "set null" }
    ),
    aiSessionId: uuid("ai_session_id").references(() => aiSessions.id, {
      onDelete: "set null",
    }),
    source: assessmentSourceEnum("source").default("deterministic").notNull(),
    reportedIssue: text("reported_issue").notNull(),
    observableEvidence: text("observable_evidence").notNull(),
    evidenceQuality: text("evidence_quality").notNull(),
    productConsistency: text("product_consistency").notNull(),
    uncertaintyNotes: text("uncertainty_notes").notNull(),
    recommendedNextAction: text("recommended_next_action").notNull(),
    requiresManualReview: boolean("requires_manual_review")
      .default(false)
      .notNull(),
    reviewerProfileId: uuid("reviewer_profile_id").references(
      () => profiles.id,
      { onDelete: "set null" }
    ),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("evidence_assessments_return_created_idx").on(
      t.returnRequestId,
      t.createdAt
    ),
    index("evidence_assessments_merchant_review_idx").on(
      t.merchantId,
      t.requiresManualReview
    ),
  ]
).enableRLS();

export const rootCauseFindings = pgTable(
  "root_cause_findings",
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
    sku: text("sku").notNull(),
    dominantReason: returnReasonEnum("dominant_reason").notNull(),
    severity: rootCauseSeverityEnum("severity").default("medium").notNull(),
    status: rootCauseStatusEnum("status").default("open").notNull(),
    returnCount: integer("return_count").notNull(),
    orderCount: integer("order_count").notNull(),
    returnRateBps: integer("return_rate_bps").notNull(),
    reviewSignalsCount: integer("review_signals_count").default(0).notNull(),
    sourceMode: text("source_mode").default("deterministic").notNull(),
    summary: text("summary").notNull(),
    evidenceDigestJson: jsonb("evidence_digest_json")
      .$type<Record<string, unknown>>()
      .default({})
      .notNull(),
    recommendedAction: text("recommended_action").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex("root_cause_findings_merchant_sku_reason_uidx").on(
      t.merchantId,
      t.sku,
      t.dominantReason
    ),
    index("root_cause_findings_merchant_severity_idx").on(
      t.merchantId,
      t.severity,
      t.status
    ),
  ]
).enableRLS();
