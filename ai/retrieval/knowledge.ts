import "server-only";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeChunks, knowledgeDocuments } from "@/db/schema";
import { computeKnowledgeChunkHash } from "@/features/knowledge-base/chunking";
import { getEmbeddingCredentials } from "@/lib/env/server";
import {
  embedSearchQuery,
  formatEmbeddingSpaceId,
  formatVectorLiteral,
  validateEmbeddingVectors,
  type EmbeddingOverrideModel,
} from "@/ai/retrieval/embeddings";
import {
  fuseRanksWithRRF,
  type KnowledgeCandidateRow,
  type KnowledgeRetrievalMatch,
  type KnowledgeRetrievalMode,
} from "@/ai/retrieval/rrf";
import { sanitizeExternalErrorMessage } from "@/lib/security/error-sanitizer";

export {
  fuseRanksWithRRF,
  type KnowledgeCandidateRow,
  type KnowledgeRetrievalMatch,
  type KnowledgeRetrievalMode,
};

export interface KnowledgeRetrievalMetadataResult {
  matches: KnowledgeRetrievalMatch[];
  retrievalMode: KnowledgeRetrievalMode;
  sufficientKnowledge: boolean;
  sourceDocumentIds: string[];
  chunkIds: string[];
  titles: string[];
  headings: Array<string | null>;
  compatibleEmbeddingSpace: string | null;
  excludedStaleCount: number;
  fallbackReasons: string[];
}

export interface RetrieveKnowledgeOptions {
  merchantId: string;
  productId: string | null;
  queryText: string;
  limit?: number;
  candidateLimit?: number;
  mode?: "auto" | "hybrid" | "keyword" | "semantic";
  minVectorSimilarity?: number;
  minFtsScore?: number;
  minRrfScore?: number;
  /** Optional decoupled query vector input for offline tests without provider execution */
  queryVector?: {
    vector: number[];
    provider: string;
    modelId: string;
    dimensions: number;
  };
  overrideEmbeddingModel?: EmbeddingOverrideModel;
}

const FTS_STOP_WORDS = new Set([
  "a", "about", "after", "an", "and", "any", "are", "as", "at", "be", "broken",
  "but", "by", "can", "cannot", "check", "device", "did", "do", "does",
  "doesnt", "error", "errors", "even", "fail", "failed", "failing", "failure",
  "failures", "for", "from", "had", "has", "have", "help", "how", "i", "if",
  "in", "into", "is", "issue", "it", "item", "its", "just", "left",
  "malfunction", "malfunctioning", "me", "my", "no", "not", "of", "on", "or",
  "our", "out", "please", "problem", "product", "right", "so", "some", "still",
  "stopped", "that", "the", "their", "them", "then", "there", "these", "they",
  "this", "to", "too", "unable", "unit", "up", "us", "was", "we", "were",
  "what", "when", "where", "which", "who", "why", "will", "with", "wont",
  "working", "you", "your",
]);

function buildFtsQueryExpressions(cleanQuery: string) {
  const tokens = [
    ...new Set(
      cleanQuery
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, " ")
        .split(/\s+/)
        .map((t) => t.replace(/^[-_]+|[-_]+$/g, ""))
        .filter((t) => t.length >= 3 && !FTS_STOP_WORDS.has(t))
    ),
  ].slice(0, 10);

  const strictQuery = sql`websearch_to_tsquery('english', ${cleanQuery})`;
  if (tokens.length <= 1) {
    return {
      matchQuery: strictQuery,
      strictQuery,
      hasRelaxedOr: false,
    };
  }

  const relaxedString = tokens.join(" OR ");
  return {
    matchQuery: sql`websearch_to_tsquery('english', ${relaxedString})`,
    strictQuery,
    hasRelaxedOr: true,
  };
}

/**
 * Retrieves tenant-scoped published knowledge chunks via PostgreSQL full-text
 * search, 1536d pgvector cosine similarity in an exact `(provider, modelId, dimensions)`
 * space, stale-hash exclusion, and Reciprocal Rank Fusion.
 *
 * Returns structured retrieval metadata and honestly flags `sufficientKnowledge: false`
 * when no sufficiently relevant documentation covers the query rather than dumping
 * unrelated fallback text.
 */
export async function retrieveKnowledgeWithMetadata(
  params: RetrieveKnowledgeOptions
): Promise<KnowledgeRetrievalMetadataResult> {
  const maxResults = Math.min(Math.max(params.limit ?? 5, 1), 10);
  const candidateLimit = Math.min(
    Math.max(params.candidateLimit ?? maxResults * 3, maxResults, 12),
    40
  );
  const minVectorSimilarity = params.minVectorSimilarity ?? 0.58;
  const minFtsScore = params.minFtsScore ?? 0.001;
  const requestedMode = params.mode ?? "auto";
  const cleanQuery = params.queryText.trim();
  const fallbackReasons: string[] = [];

  if (!cleanQuery) {
    return {
      matches: [],
      retrievalMode: "insufficient_knowledge",
      sufficientKnowledge: false,
      sourceDocumentIds: [],
      chunkIds: [],
      titles: [],
      headings: [],
      compatibleEmbeddingSpace: null,
      excludedStaleCount: 0,
      fallbackReasons: ["Empty retrieval query text."],
    };
  }

  const productOrSharedScope = params.productId
    ? or(
        eq(knowledgeChunks.productId, params.productId),
        isNull(knowledgeChunks.productId)
      )
    : isNull(knowledgeChunks.productId);

  const productPriorityBoost = params.productId
    ? sql`case when ${knowledgeChunks.productId} = ${params.productId} then 0.5 else 0.0 end`
    : sql`0.0`;

  const shouldRunFts = requestedMode !== "semantic";
  const shouldAttemptSemantic = requestedMode !== "keyword";

  let ftsCandidates: KnowledgeCandidateRow[] = [];
  let vectorCandidates: KnowledgeCandidateRow[] = [];
  let excludedStaleCount = 0;
  let compatibleEmbeddingSpace: string | null = null;

  // 1. Resolve compatible embedding target before querying vectors
  let targetSpaceId: string | null = null;
  let targetDims = 1536;

  if (params.queryVector) {
    targetSpaceId = formatEmbeddingSpaceId(
      params.queryVector.provider,
      params.queryVector.modelId
    );
    targetDims = params.queryVector.dimensions;
  } else if (params.overrideEmbeddingModel) {
    targetSpaceId = formatEmbeddingSpaceId(
      params.overrideEmbeddingModel.provider,
      params.overrideEmbeddingModel.modelId
    );
    targetDims = params.overrideEmbeddingModel.dimensions;
  } else if (shouldAttemptSemantic) {
    try {
      const creds = getEmbeddingCredentials();
      if (creds) {
        targetSpaceId = formatEmbeddingSpaceId(creds.provider, creds.model);
        targetDims = creds.dimensions;
      }
    } catch {
      targetSpaceId = null;
    }
  }

  // 2. Run FTS keyword query + compatible vector readiness count
  const { matchQuery: ftsQuery, strictQuery, hasRelaxedOr } =
    buildFtsQueryExpressions(cleanQuery);
  const strictMatchBonus = hasRelaxedOr
    ? sql`case when ${knowledgeChunks.searchVector} @@ ${strictQuery} then 0.35 else 0.0 end`
    : sql`0.0`;
  const [ftsRows, compatibleCountRows] = await Promise.all([
    shouldRunFts
      ? db
          .select({
            chunkId: knowledgeChunks.id,
            chunkIndex: knowledgeChunks.chunkIndex,
            documentId: knowledgeDocuments.id,
            documentTitle: knowledgeDocuments.title,
            sourceType: knowledgeDocuments.sourceType,
            heading: knowledgeChunks.heading,
            content: knowledgeChunks.content,
            productId: knowledgeChunks.productId,
            rawFtsRank: sql<number>`ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery})::float`,
            score: sql<number>`(ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${strictMatchBonus} + ${productPriorityBoost})::float`,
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
              sql`ts_rank(${knowledgeChunks.searchVector}, ${ftsQuery}) + ${strictMatchBonus} + ${productPriorityBoost}`
            ),
            knowledgeChunks.chunkIndex
          )
          .limit(candidateLimit)
      : Promise.resolve([]),
    shouldAttemptSemantic && targetSpaceId
      ? db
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
              eq(knowledgeChunks.embeddingModel, targetSpaceId),
              eq(knowledgeChunks.embeddingDimensions, targetDims),
              sql`${knowledgeChunks.embedding} is not null`
            )
          )
      : Promise.resolve([{ count: 0 }]),
  ]);

  ftsCandidates = ftsRows
    .filter((r) => Number(r.rawFtsRank) >= minFtsScore)
    .map((r) => ({
      chunkId: r.chunkId,
      chunkIndex: r.chunkIndex,
      documentId: r.documentId,
      documentTitle: r.documentTitle,
      sourceType: r.sourceType,
      heading: r.heading,
      content: r.content,
      productId: r.productId,
      score: r.score,
    }));

  // 3. Semantic retrieval strictly within compatible `(provider, modelId, dimensions)` space
  const compatibleCount = Number(compatibleCountRows[0]?.count ?? 0);
  if (shouldAttemptSemantic && (params.queryVector || compatibleCount > 0)) {
    try {
      let queryVec: number[] | null = null;
      let resolvedSpaceId: string | null = null;
      let resolvedDims = targetDims;

      if (params.queryVector) {
        const check = validateEmbeddingVectors({
          vectors: [params.queryVector.vector],
          expectedCount: 1,
          expectedDimensions: params.queryVector.dimensions,
        });
        if (!check.valid) {
          fallbackReasons.push(check.reason ?? "Invalid query vector provided.");
        } else {
          queryVec = params.queryVector.vector;
          resolvedSpaceId = formatEmbeddingSpaceId(
            params.queryVector.provider,
            params.queryVector.modelId
          );
          resolvedDims = params.queryVector.dimensions;
        }
      } else {
        const queryEmbed = await embedSearchQuery({
          text: cleanQuery,
          overrideModel: params.overrideEmbeddingModel,
        });
        fallbackReasons.push(...queryEmbed.fallbackReasons);
        if (
          queryEmbed.ok &&
          queryEmbed.vector &&
          queryEmbed.spaceId &&
          queryEmbed.dimensions > 0
        ) {
          queryVec = queryEmbed.vector;
          resolvedSpaceId = queryEmbed.spaceId;
          resolvedDims = queryEmbed.dimensions;
        }
      }

      if (queryVec && resolvedSpaceId) {
        compatibleEmbeddingSpace = resolvedSpaceId;
        const vectorLiteral = formatVectorLiteral(queryVec);
        const cosineSimilaritySql = sql<number>`(1 - (${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector))::float`;

        const rawVecRows = await db
          .select({
            chunkId: knowledgeChunks.id,
            chunkIndex: knowledgeChunks.chunkIndex,
            documentId: knowledgeDocuments.id,
            documentTitle: knowledgeDocuments.title,
            sourceType: knowledgeDocuments.sourceType,
            heading: knowledgeChunks.heading,
            content: knowledgeChunks.content,
            productId: knowledgeChunks.productId,
            metadataJson: knowledgeDocuments.metadataJson,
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
              eq(knowledgeChunks.embeddingModel, resolvedSpaceId),
              eq(knowledgeChunks.embeddingDimensions, resolvedDims),
              sql`${knowledgeChunks.embedding} is not null`,
              sql`(1 - (${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector)) >= ${minVectorSimilarity}`
            )
          )
          .orderBy(sql`${knowledgeChunks.embedding} <=> ${vectorLiteral}::vector asc`)
          .limit(candidateLimit * 2);

        // Exclude any chunks whose semantic vector is stale/unhashed relative to current text
        const freshRows: KnowledgeCandidateRow[] = [];
        for (const row of rawVecRows) {
          const hashMap =
            typeof row.metadataJson?.indexedChunkHashes === "object" &&
            row.metadataJson.indexedChunkHashes !== null
              ? (row.metadataJson.indexedChunkHashes as Record<string, unknown>)
              : null;
          const storedHash = hashMap ? hashMap[String(row.chunkIndex)] : undefined;
          const expectedHash = computeKnowledgeChunkHash(row.heading, row.content);

          if (typeof storedHash !== "string" || storedHash !== expectedHash) {
            excludedStaleCount += 1;
            continue;
          }

          freshRows.push({
            chunkId: row.chunkId,
            chunkIndex: row.chunkIndex,
            documentId: row.documentId,
            documentTitle: row.documentTitle,
            sourceType: row.sourceType,
            heading: row.heading,
            content: row.content,
            productId: row.productId,
            score: row.score,
          });
          if (freshRows.length >= candidateLimit) break;
        }

        vectorCandidates = freshRows;
      }
    } catch (err) {
      fallbackReasons.push(
        `Semantic vector retrieval failed safely to keyword fallback: ${sanitizeExternalErrorMessage(err)}`
      );
    }
  } else if (shouldAttemptSemantic && targetSpaceId && compatibleCount === 0) {
    fallbackReasons.push(
      `No compatible embeddings indexed for ${targetSpaceId} (${targetDims}d); using keyword FTS.`
    );
  }

  if (ftsCandidates.length > 0 || vectorCandidates.length > 0) {
    const matches = fuseRanksWithRRF({
      ftsResults: ftsCandidates,
      vectorResults: vectorCandidates,
      targetProductId: params.productId,
      limit: maxResults,
      minRrfScore: params.minRrfScore,
    });

    const retrievalMode: KnowledgeRetrievalMode =
      matches.length > 0 ? matches[0].retrievalMode : "insufficient_knowledge";

    return {
      matches,
      retrievalMode,
      sufficientKnowledge: matches.length > 0,
      sourceDocumentIds: [...new Set(matches.map((m) => m.documentId))],
      chunkIds: matches.map((m) => m.chunkId),
      titles: [...new Set(matches.map((m) => m.documentTitle))],
      headings: matches.map((m) => m.heading),
      compatibleEmbeddingSpace,
      excludedStaleCount,
      fallbackReasons,
    };
  }

  return {
    matches: [],
    retrievalMode: "insufficient_knowledge",
    sufficientKnowledge: false,
    sourceDocumentIds: [],
    chunkIds: [],
    titles: [],
    headings: [],
    compatibleEmbeddingSpace,
    excludedStaleCount,
    fallbackReasons: [
      ...fallbackReasons,
      "No sufficiently relevant product or shared knowledge chunks matched this query.",
    ],
  };
}

/**
 * Convenience wrapper returning ranked retrieval matches cleanly.
 */
export async function retrieveKnowledgeForTroubleshooting(
  params: RetrieveKnowledgeOptions
): Promise<KnowledgeRetrievalMatch[]> {
  const result = await retrieveKnowledgeWithMetadata(params);
  return result.matches;
}
