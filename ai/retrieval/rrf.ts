export type KnowledgeRetrievalMode =
  | "hybrid_rrf"
  | "hybrid_pgvector"
  | "fts_keyword"
  | "product_fallback";

export interface KnowledgeRetrievalMatch {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceType: string;
  heading: string | null;
  content: string;
  productId?: string | null;
  rankScore: number;
  ftsRank?: number | null;
  vectorSimilarity?: number | null;
  retrievalMode: KnowledgeRetrievalMode;
}

export interface KnowledgeCandidateRow {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  sourceType: string;
  heading: string | null;
  content: string;
  productId: string | null;
  score: number;
}

/**
 * Pure Reciprocal Rank Fusion (RRF) combiner merging FTS lexical candidates
 * and pgvector semantic candidates within the tenant/product scope.
 */
export function fuseRanksWithRRF(params: {
  ftsResults: KnowledgeCandidateRow[];
  vectorResults: KnowledgeCandidateRow[];
  targetProductId: string | null;
  limit: number;
  rrfK?: number;
}): KnowledgeRetrievalMatch[] {
  const k = params.rrfK ?? 60;
  const merged = new Map<
    string,
    {
      row: KnowledgeCandidateRow;
      rrfScore: number;
      ftsRank: number | null;
      vectorSimilarity: number | null;
    }
  >();

  params.ftsResults.forEach((row, idx) => {
    const rank = idx + 1;
    const productBoost =
      params.targetProductId && row.productId === params.targetProductId
        ? 0.006
        : 0;
    merged.set(row.chunkId, {
      row,
      rrfScore: 1 / (k + rank) + productBoost,
      ftsRank: rank,
      vectorSimilarity: null,
    });
  });

  params.vectorResults.forEach((row, idx) => {
    const rank = idx + 1;
    const vectorContribution = 1 / (k + rank);
    const existing = merged.get(row.chunkId);
    if (existing) {
      existing.rrfScore += vectorContribution;
      existing.vectorSimilarity = row.score;
    } else {
      const productBoost =
        params.targetProductId && row.productId === params.targetProductId
          ? 0.006
          : 0;
      merged.set(row.chunkId, {
        row,
        rrfScore: vectorContribution + productBoost,
        ftsRank: null,
        vectorSimilarity: row.score,
      });
    }
  });

  const hasFts = params.ftsResults.length > 0;
  const hasVec = params.vectorResults.length > 0;
  const mode: KnowledgeRetrievalMode =
    hasFts && hasVec
      ? "hybrid_rrf"
      : hasVec
        ? "hybrid_pgvector"
        : "fts_keyword";

  return Array.from(merged.values())
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, params.limit)
    .map((entry) => ({
      chunkId: entry.row.chunkId,
      documentId: entry.row.documentId,
      documentTitle: entry.row.documentTitle,
      sourceType: entry.row.sourceType,
      heading: entry.row.heading,
      content: entry.row.content,
      productId: entry.row.productId,
      rankScore: Number(entry.rrfScore.toFixed(6)),
      ftsRank: entry.ftsRank,
      vectorSimilarity: entry.vectorSimilarity,
      retrievalMode: mode,
    }));
}
