import "server-only";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeChunks, knowledgeDocuments } from "@/db/schema";

export interface KnowledgeRetrievalMatch {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceType: string;
  heading: string | null;
  content: string;
  rankScore: number;
  retrievalMode: "fts_keyword" | "product_fallback" | "hybrid_pgvector";
}

/**
 * Retrieves tenant-scoped knowledge chunks using PostgreSQL full-text search.
 * Strictly scopes matches to the target product OR explicitly shared merchant
 * knowledge (`product_id IS NULL`), never returning unrelated product manuals.
 */
export async function retrieveKnowledgeForTroubleshooting(params: {
  merchantId: string;
  productId: string | null;
  queryText: string;
  limit?: number;
}): Promise<KnowledgeRetrievalMatch[]> {
  const maxResults = Math.min(Math.max(params.limit ?? 5, 1), 10);
  const cleanQuery = params.queryText.trim();

  const productOrSharedScope = params.productId
    ? or(
        eq(knowledgeChunks.productId, params.productId),
        isNull(knowledgeChunks.productId)
      )
    : isNull(knowledgeChunks.productId);

  const productPriorityBoost = params.productId
    ? sql`case when ${knowledgeChunks.productId} = ${params.productId} then 0.5 else 0.0 end`
    : sql`0.0`;

  if (cleanQuery.length > 0) {
    const ftsQuery = sql`websearch_to_tsquery('english', ${cleanQuery})`;

    const matches = await db
      .select({
        chunkId: knowledgeChunks.id,
        documentId: knowledgeDocuments.id,
        documentTitle: knowledgeDocuments.title,
        sourceType: knowledgeDocuments.sourceType,
        heading: knowledgeChunks.heading,
        content: knowledgeChunks.content,
        rankScore: sql<number>`(ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${productPriorityBoost})::float`,
      })
      .from(knowledgeChunks)
      .innerJoin(
        knowledgeDocuments,
        eq(knowledgeChunks.documentId, knowledgeDocuments.id)
      )
      .where(
        and(
          eq(knowledgeChunks.merchantId, params.merchantId),
          eq(knowledgeDocuments.isPublished, true),
          productOrSharedScope,
          sql`${knowledgeChunks.searchVector} @@ ${ftsQuery}`
        )
      )
      .orderBy(
        desc(
          sql`ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${productPriorityBoost}`
        ),
        knowledgeChunks.chunkIndex
      )
      .limit(maxResults);

    if (matches.length > 0) {
      return matches.map((m) => ({
        ...m,
        retrievalMode: "fts_keyword" as const,
      }));
    }
  }

  // Deterministic fallback strictly scoped to target product (or shared guides)
  const fallbackMatches = await db
    .select({
      chunkId: knowledgeChunks.id,
      documentId: knowledgeDocuments.id,
      documentTitle: knowledgeDocuments.title,
      sourceType: knowledgeDocuments.sourceType,
      heading: knowledgeChunks.heading,
      content: knowledgeChunks.content,
    })
    .from(knowledgeChunks)
    .innerJoin(
      knowledgeDocuments,
      eq(knowledgeChunks.documentId, knowledgeDocuments.id)
    )
    .where(
      and(
        eq(knowledgeChunks.merchantId, params.merchantId),
        eq(knowledgeDocuments.isPublished, true),
        params.productId
          ? eq(knowledgeChunks.productId, params.productId)
          : isNull(knowledgeChunks.productId)
      )
    )
    .orderBy(knowledgeChunks.chunkIndex)
    .limit(maxResults);

  if (fallbackMatches.length > 0) {
    return fallbackMatches.map((m) => ({
      ...m,
      rankScore: 0.25,
      retrievalMode: "product_fallback" as const,
    }));
  }

  // If the product itself has no specific chunks, fall back to shared merchant guides only
  if (params.productId) {
    const sharedFallback = await db
      .select({
        chunkId: knowledgeChunks.id,
        documentId: knowledgeDocuments.id,
        documentTitle: knowledgeDocuments.title,
        sourceType: knowledgeDocuments.sourceType,
        heading: knowledgeChunks.heading,
        content: knowledgeChunks.content,
      })
      .from(knowledgeChunks)
      .innerJoin(
        knowledgeDocuments,
        eq(knowledgeChunks.documentId, knowledgeDocuments.id)
      )
      .where(
        and(
          eq(knowledgeChunks.merchantId, params.merchantId),
          eq(knowledgeDocuments.isPublished, true),
          isNull(knowledgeChunks.productId)
        )
      )
      .orderBy(knowledgeChunks.chunkIndex)
      .limit(maxResults);

    return sharedFallback.map((m) => ({
      ...m,
      rankScore: 0.1,
      retrievalMode: "product_fallback" as const,
    }));
  }

  return [];
}
