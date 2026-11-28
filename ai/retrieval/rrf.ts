export type KnowledgeRetrievalMode =
  | "hybrid_rrf"
  | "hybrid_pgvector"
  | "fts_keyword"
  | "insufficient_knowledge";

export interface KnowledgeRetrievalMatch {
  chunkId: string;
  chunkIndex?: number;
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
  chunkIndex?: number;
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
 * and pgvector semantic candidates within the tenant/product scope, with duplicate
 * collapsing, product-specific boost, and deterministic tie-breaking.
 */
export function fuseRanksWithRRF(params: {
  ftsResults: KnowledgeCandidateRow[];
  vectorResults: KnowledgeCandidateRow[];
  targetProductId: string | null;
  limit: number;
  rrfK?: number;
  minRrfScore?: number;
}): KnowledgeRetrievalMatch[] {
  const k = params.rrfK ?? 60;
  const minRrfScore = params.minRrfScore ?? 0;

  const merged = new Map<
    string,
    {
      row: KnowledgeCandidateRow;
      rrfScore: number;
      ftsRank: number | null;
      vectorSimilarity: number | null;
      isProductSpecific: boolean;
    }
  >();

  // Deduplicate input lists cleanly in rank order before scoring
  const seenFtsIds = new Set<string>();
  const uniqueFts = params.ftsResults.filter((row) => {
    if (seenFtsIds.has(row.chunkId)) return false;
    seenFtsIds.add(row.chunkId);
    return true;
  });

  const seenVecIds = new Set<string>();
  const uniqueVec = params.vectorResults.filter((row) => {
    if (seenVecIds.has(row.chunkId)) return false;
    seenVecIds.add(row.chunkId);
    return true;
  });

  uniqueFts.forEach((row, idx) => {
    const rank = idx + 1;
    const isProductSpecific = Boolean(
      params.targetProductId && row.productId === params.targetProductId
    );
    const productBoost = isProductSpecific ? 0.006 : 0;
    merged.set(row.chunkId, {
      row,
      rrfScore: 1 / (k + rank) + productBoost,
      ftsRank: rank,
      vectorSimilarity: null,
      isProductSpecific,
    });
  });

  uniqueVec.forEach((row, idx) => {
    const rank = idx + 1;
    const vectorContribution = 1 / (k + rank);
    const existing = merged.get(row.chunkId);
    if (existing) {
      existing.rrfScore += vectorContribution;
      existing.vectorSimilarity = row.score;
    } else {
      const isProductSpecific = Boolean(
        params.targetProductId && row.productId === params.targetProductId
      );
      const productBoost = isProductSpecific ? 0.006 : 0;
      merged.set(row.chunkId, {
        row,
        rrfScore: vectorContribution + productBoost,
        ftsRank: null,
        vectorSimilarity: row.score,
        isProductSpecific,
      });
    }
  });

  const hasFts = uniqueFts.length > 0;
  const hasVec = uniqueVec.length > 0;
  const mode: KnowledgeRetrievalMode =
    hasFts && hasVec
      ? "hybrid_rrf"
      : hasVec
        ? "hybrid_pgvector"
        : hasFts
          ? "fts_keyword"
          : "insufficient_knowledge";

  const seenNormalizedContent = new Set<string>();

  return Array.from(merged.values())
    .filter((entry) => entry.rrfScore >= minRrfScore)
    .sort((a, b) => {
      if (b.rrfScore !== a.rrfScore) {
        return b.rrfScore - a.rrfScore;
      }
      if (a.isProductSpecific !== b.isProductSpecific) {
        return a.isProductSpecific ? -1 : 1;
      }
      const vecA = a.vectorSimilarity ?? -1;
      const vecB = b.vectorSimilarity ?? -1;
      if (vecB !== vecA) {
        return vecB - vecA;
      }
      const idxA = a.row.chunkIndex ?? Number.MAX_SAFE_INTEGER;
      const idxB = b.row.chunkIndex ?? Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) {
        return idxA - idxB;
      }
      return a.row.chunkId.localeCompare(b.row.chunkId);
    })
    .filter((entry) => {
      // Collapse duplicate chunk bodies across re-ingested copies while keeping highest-ranked match
      const sig = `${entry.row.documentId}::${entry.row.content.trim().toLowerCase().slice(0, 180)}`;
      if (seenNormalizedContent.has(sig)) return false;
      seenNormalizedContent.add(sig);
      return true;
    })
    .slice(0, params.limit)
    .map((entry) => ({
      chunkId: entry.row.chunkId,
      chunkIndex: entry.row.chunkIndex,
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
