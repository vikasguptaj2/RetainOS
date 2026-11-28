import "server-only";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeChunks, knowledgeDocuments } from "@/db/schema";
import {
  embedSearchQuery,
  formatVectorLiteral,
  type EmbeddingOverrideModel,
} from "@/ai/retrieval/embeddings";
import {
  fuseRanksWithRRF,
  type KnowledgeCandidateRow,
  type KnowledgeRetrievalMatch,
  type KnowledgeRetrievalMode,
} from "@/ai/retrieval/rrf";

export {
  fuseRanksWithRRF,
  type KnowledgeCandidateRow,
  type KnowledgeRetrievalMatch,
  type KnowledgeRetrievalMode,
};

/**
 * Retrieves tenant-scoped knowledge chunks using Hybrid RAG (pgvector cosine
 * similarity + PostgreSQL full-text search combined with Reciprocal Rank Fusion).
 * Strictly scopes matches to the target product OR explicitly shared merchant
 * knowledge (`product_id IS NULL`), never crossing merchants or unrelated SKUs.
 */
export async function retrieveKnowledgeForTroubleshooting(params: {
  merchantId: string;
  productId: string | null;
  queryText: string;
  limit?: number;
  overrideEmbeddingModel?: EmbeddingOverrideModel;
}): Promise<KnowledgeRetrievalMatch[]> {
  const maxResults = Math.min(Math.max(params.limit ?? 5, 1), 10);
  const candidateLimit = Math.max(maxResults * 3, 12);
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

  let ftsCandidates: KnowledgeCandidateRow[] = [];
  let vectorCandidates: KnowledgeCandidateRow[] = [];

  if (cleanQuery.length > 0) {
    const ftsQuery = sql`websearch_to_tsquery('english', ${cleanQuery})`;

    const [ftsRows, embeddedStats] = await Promise.all([
      db
        .select({
          chunkId: knowledgeChunks.id,
          documentId: knowledgeDocuments.id,
          documentTitle: knowledgeDocuments.title,
          sourceType: knowledgeDocuments.sourceType,
          heading: knowledgeChunks.heading,
          content: knowledgeChunks.content,
          productId: knowledgeChunks.productId,
          score: sql<number>`(ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${productPriorityBoost})::float`,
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
        .limit(candidateLimit),
      db
        .select({
          count: sql<number>`count(*)::int`,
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
            sql`${knowledgeChunks.embedding} is not null`
          )
        ),
    ]);

    ftsCandidates = ftsRows;

    if (Number(embeddedStats[0]?.count ?? 0) > 0) {
      const queryEmbed = await embedSearchQuery({
        text: cleanQuery,
        overrideModel: params.overrideEmbeddingModel,
      });

      if (queryEmbed.ok && queryEmbed.vector) {
        const vectorLiteral = formatVectorLiteral(queryEmbed.vector);
        const cosineSimilaritySql = sql<number>`(1 - (${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector))::float`;

        const vecRows = await db
          .select({
            chunkId: knowledgeChunks.id,
            documentId: knowledgeDocuments.id,
            documentTitle: knowledgeDocuments.title,
            sourceType: knowledgeDocuments.sourceType,
            heading: knowledgeChunks.heading,
            content: knowledgeChunks.content,
            productId: knowledgeChunks.productId,
            score: cosineSimilaritySql,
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
              sql`${knowledgeChunks.embedding} is not null`,
              sql`(1 - (${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector)) >= 0.35`
            )
          )
          .orderBy(sql`${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector asc`)
          .limit(candidateLimit);

        vectorCandidates = vecRows;
      }
    }

    if (ftsCandidates.length > 0 || vectorCandidates.length > 0) {
      return fuseRanksWithRRF({
        ftsResults: ftsCandidates,
        vectorResults: vectorCandidates,
        targetProductId: params.productId,
        limit: maxResults,
      });
    }
  }

  // Fallback strictly scoped to target product guides
  const fallbackMatches = await db
    .select({
      chunkId: knowledgeChunks.id,
      documentId: knowledgeDocuments.id,
      documentTitle: knowledgeDocuments.title,
      sourceType: knowledgeDocuments.sourceType,
      heading: knowledgeChunks.heading,
      content: knowledgeChunks.content,
      productId: knowledgeChunks.productId,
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
        productId: knowledgeChunks.productId,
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
