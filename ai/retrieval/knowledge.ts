import "server-only";
import { and, desc, eq, or, sql } from "drizzle-orm";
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
 * Prepared with a pgvector embedding parameter slot for Phase 7 hybrid RAG,
 * while operating reliably in keyword-only mode without AI API keys.
 */
export async function retrieveKnowledgeForTroubleshooting(params: {
  merchantId: string;
  productId: string | null;
  queryText: string;
  limit?: number;
}): Promise<KnowledgeRetrievalMatch[]> {
  const maxResults = Math.min(Math.max(params.limit ?? 5, 1), 10);
  const cleanQuery = params.queryText.trim();

  if (cleanQuery.length > 0) {
    const ftsQuery = sql`websearch_to_tsquery('english', ${cleanQuery})`;
    const productBoost = params.productId
      ? sql`case when ${knowledgeChunks.productId} = ${params.productId} then 0.5 else 0.0 end`
      : sql`0.0`;

    const matches = await db
      .select({
        chunkId: knowledgeChunks.id,
        documentId: knowledgeDocuments.id,
        documentTitle: knowledgeDocuments.title,
        sourceType: knowledgeDocuments.sourceType,
        heading: knowledgeChunks.heading,
        content: knowledgeChunks.content,
        rankScore: sql<number>`(ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${productBoost})::float`,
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
          or(
            sql`${knowledgeChunks.searchVector} @@ ${ftsQuery}`,
            params.productId
              ? eq(knowledgeChunks.productId, params.productId)
              : undefined
          )
        )
      )
      .orderBy(
        desc(
          sql`ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${productBoost}`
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

  // Deterministic product-scoped fallback when customer phrasing doesn't overlap FTS terms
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
          : undefined
      )
    )
    .orderBy(knowledgeChunks.chunkIndex)
    .limit(maxResults);

  return fallbackMatches.map((m) => ({
    ...m,
    rankScore: 0.25,
    retrievalMode: "product_fallback" as const,
  }));
}
