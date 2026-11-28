import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeChunks, knowledgeDocuments } from "@/db/schema";
import { getEmbeddingCredentials, getServerEnv } from "@/lib/env/server";
import { computeKnowledgeChunkHash } from "@/features/knowledge-base/chunking";
import {
  embedKnowledgeTexts,
  formatEmbeddingSpaceId,
  parseEmbeddingSpaceId,
  type EmbeddingOverrideModel,
} from "@/ai/retrieval/embeddings";

export { computeKnowledgeChunkHash };

export interface KnowledgeIndexResult {
  status:
    | "indexed"
    | "partial"
    | "up_to_date"
    | "skipped_no_credentials"
    | "failed_fallback";
  indexedCount: number;
  skippedCount: number;
  failedCount: number;
  embeddingProvider: string | null;
  embeddingModel: string | null;
  embeddingSpaceId: string | null;
  embeddingDimensions: number;
  fallbackReasons: string[];
}

export interface MerchantKnowledgeIndexStats {
  totalDocuments: number;
  publishedDocuments: number;
  totalChunks: number;
  embeddedChunks: number;
  compatibleChunks: number;
  unembeddedChunks: number;
  staleModelChunks: number;
  activeConfiguredProvider: string | null;
  activeConfiguredModel: string | null;
  activeConfiguredSpaceId: string | null;
  activeConfiguredDimensions: number;
  modelsInUse: string[];
}

export async function getMerchantKnowledgeIndexStats(
  merchantId: string
): Promise<MerchantKnowledgeIndexStats> {
  const env = getServerEnv();
  const activeCreds = getEmbeddingCredentials();
  const activeProvider = activeCreds?.provider ?? null;
  const activeModel = activeCreds?.model ?? null;
  const activeSpaceId =
    activeProvider && activeModel
      ? formatEmbeddingSpaceId(activeProvider, activeModel)
      : null;
  const activeDims =
    activeCreds?.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;

  const [docStats, chunkStats] = await Promise.all([
    db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) filter (where ${knowledgeDocuments.isPublished} = true)::int`,
      })
      .from(knowledgeDocuments)
      .where(eq(knowledgeDocuments.merchantId, merchantId)),
    db
      .select({
        total: sql<number>`count(*)::int`,
        embedded: sql<number>`count(*) filter (where ${knowledgeChunks.embedding} is not null)::int`,
        compatible: activeSpaceId
          ? sql<number>`count(*) filter (where ${knowledgeChunks.embedding} is not null and ${knowledgeChunks.embeddingModel} = ${activeSpaceId} and ${knowledgeChunks.embeddingDimensions} = ${activeDims})::int`
          : sql<number>`0::int`,
      })
      .from(knowledgeChunks)
      .where(eq(knowledgeChunks.merchantId, merchantId)),
  ]);

  const modelRows = await db
    .selectDistinct({ model: knowledgeChunks.embeddingModel })
    .from(knowledgeChunks)
    .where(
      and(
        eq(knowledgeChunks.merchantId, merchantId),
        sql`${knowledgeChunks.embeddingModel} is not null`
      )
    );

  const totalChunks = Number(chunkStats[0]?.total ?? 0);
  const embeddedChunks = Number(chunkStats[0]?.embedded ?? 0);
  const compatibleChunks = Number(chunkStats[0]?.compatible ?? 0);

  return {
    totalDocuments: Number(docStats[0]?.total ?? 0),
    publishedDocuments: Number(docStats[0]?.published ?? 0),
    totalChunks,
    embeddedChunks,
    compatibleChunks,
    unembeddedChunks: Math.max(0, totalChunks - embeddedChunks),
    staleModelChunks: activeSpaceId
      ? Math.max(0, embeddedChunks - compatibleChunks)
      : embeddedChunks,
    activeConfiguredProvider: activeProvider,
    activeConfiguredModel: activeModel,
    activeConfiguredSpaceId: activeSpaceId,
    activeConfiguredDimensions: activeDims,
    modelsInUse: modelRows
      .map((r) => r.model)
      .filter((m): m is string => Boolean(m)),
  };
}

/**
 * Idempotently generates and persists 1536d vector embeddings for published
 * tenant knowledge chunks.
 *
 * Detects and reindexes:
 * 1. Missing vectors
 * 2. Missing, stale, or changed chunk content hashes
 * 3. Vector dimensionality changes
 * 4. Configured `(provider, modelId)` embedding space changes
 *
 * Uses per-batch DB transactions with `FOR UPDATE` document locking and
 * compare-and-set `(heading, content)` guards so concurrent document edits
 * cannot overwrite fresh chunks with stale vectors, and partial batch failures
 * preserve progress made in earlier batches cleanly.
 */
export async function indexMerchantKnowledgeChunks(params: {
  merchantId: string;
  documentId?: string;
  forceReindex?: boolean;
  batchSize?: number;
  overrideModel?: EmbeddingOverrideModel;
}): Promise<KnowledgeIndexResult> {
  // Never allow unisolated synthetic mock embeddings across live demo documents
  if (params.overrideModel && !params.documentId) {
    throw new Error(
      "Mock/override embedding indexing must specify an isolated documentId."
    );
  }

  const safeEnv = (() => {
    try {
      return getServerEnv();
    } catch (err) {
      if (params.overrideModel) return null;
      throw err;
    }
  })();

  const activeCreds = params.overrideModel ? null : getEmbeddingCredentials();
  const targetDims =
    params.overrideModel?.dimensions ??
    safeEnv?.GEMINI_EMBEDDING_DIMENSIONS ??
    1536;
  const targetProvider =
    params.overrideModel?.provider ?? activeCreds?.provider ?? null;
  const targetModelId =
    params.overrideModel?.modelId ?? activeCreds?.model ?? null;
  const targetSpaceId =
    targetProvider && targetModelId
      ? formatEmbeddingSpaceId(targetProvider, targetModelId)
      : null;

  const rows = await db
    .select({
      chunkId: knowledgeChunks.id,
      documentId: knowledgeChunks.documentId,
      chunkIndex: knowledgeChunks.chunkIndex,
      heading: knowledgeChunks.heading,
      content: knowledgeChunks.content,
      hasEmbedding: sql<boolean>`${knowledgeChunks.embedding} is not null`,
      embeddingModel: knowledgeChunks.embeddingModel,
      embeddingDimensions: knowledgeChunks.embeddingDimensions,
      metadataJson: knowledgeDocuments.metadataJson,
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
        params.documentId
          ? eq(knowledgeChunks.documentId, params.documentId)
          : undefined
      )
    );

  if (rows.length === 0) {
    return {
      status: "up_to_date",
      indexedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      embeddingProvider: targetProvider,
      embeddingModel: targetModelId,
      embeddingSpaceId: targetSpaceId,
      embeddingDimensions: targetDims,
      fallbackReasons: [],
    };
  }

  const pending = rows.filter((row) => {
    if (params.forceReindex) return true;
    if (!row.hasEmbedding) return true;
    if (row.embeddingDimensions !== targetDims) return true;
    if (targetSpaceId && row.embeddingModel !== targetSpaceId) {
      return true;
    }

    const hashMap =
      typeof row.metadataJson?.indexedChunkHashes === "object" &&
      row.metadataJson.indexedChunkHashes !== null
        ? (row.metadataJson.indexedChunkHashes as Record<string, unknown>)
        : null;
    const expectedHash = computeKnowledgeChunkHash(row.heading, row.content);
    const storedHash = hashMap ? hashMap[String(row.chunkIndex)] : undefined;
    // Missing, non-string, or mismatched content hashes MUST trigger verification/reindexing
    if (typeof storedHash !== "string" || storedHash !== expectedHash) {
      return true;
    }
    return false;
  });

  const skippedCount = rows.length - pending.length;
  if (pending.length === 0) {
    const firstSpace = parseEmbeddingSpaceId(rows[0]?.embeddingModel);
    return {
      status: "up_to_date",
      indexedCount: 0,
      skippedCount,
      failedCount: 0,
      embeddingProvider: firstSpace.provider ?? targetProvider,
      embeddingModel: firstSpace.modelId ?? targetModelId,
      embeddingSpaceId: rows[0]?.embeddingModel ?? targetSpaceId,
      embeddingDimensions: targetDims,
      fallbackReasons: [],
    };
  }

  let indexedCount = 0;
  let failedCount = 0;
  let activeProvider: string | null = targetProvider;
  let activeModelId: string | null = targetModelId;
  let activeSpaceId: string | null = targetSpaceId;
  const fallbackReasons: string[] = [];

  const batchSize = Math.min(Math.max(params.batchSize ?? 20, 1), 50);

  for (let i = 0; i < pending.length; i += batchSize) {
    const batch = pending.slice(i, i + batchSize);
    const texts = batch.map((r) =>
      r.heading ? `${r.heading}\n\n${r.content}` : r.content
    );

    const embedRes = await embedKnowledgeTexts({
      texts,
      overrideModel: params.overrideModel,
    });
    fallbackReasons.push(...embedRes.fallbackReasons);

    if (
      !embedRes.ok ||
      !embedRes.vectors ||
      embedRes.vectors.length !== batch.length ||
      !embedRes.provider ||
      !embedRes.modelId ||
      !embedRes.spaceId
    ) {
      failedCount += batch.length;
      const missingCreds = embedRes.fallbackReasons.some((r) =>
        /no embedding api credentials/i.test(r)
      );

      // Record honest indexing error / keyword_only status per affected doc without clobbering earlier batch hashes
      const docIdsInBatch = [...new Set(batch.map((b) => b.documentId))];
      const batchErr =
        embedRes.fallbackReasons[0] ?? "Embedding generation failed for batch.";
      await db.transaction(async (tx) => {
        for (const docId of docIdsInBatch) {
          const [latestDoc] = await tx
            .select({ metadataJson: knowledgeDocuments.metadataJson })
            .from(knowledgeDocuments)
            .where(
              and(
                eq(knowledgeDocuments.id, docId),
                eq(knowledgeDocuments.merchantId, params.merchantId)
              )
            )
            .for("update")
            .limit(1);

          await tx
            .update(knowledgeDocuments)
            .set({
              metadataJson: {
                ...(latestDoc?.metadataJson ?? {}),
                indexingStatus: missingCreds ? "keyword_only" : "failed_partial",
                lastIndexError: batchErr,
                lastAttemptAt: new Date().toISOString(),
              },
            })
            .where(
              and(
                eq(knowledgeDocuments.id, docId),
                eq(knowledgeDocuments.merchantId, params.merchantId)
              )
            );
        }
      });

      if (indexedCount === 0 && missingCreds) {
        return {
          status: "skipped_no_credentials",
          indexedCount: 0,
          skippedCount,
          failedCount: pending.length,
          embeddingProvider: null,
          embeddingModel: null,
          embeddingSpaceId: null,
          embeddingDimensions: targetDims,
          fallbackReasons,
        };
      }
      continue;
    }

    activeProvider = embedRes.provider;
    activeModelId = embedRes.modelId;
    activeSpaceId = embedRes.spaceId;

    // Persist vectors & hashes atomically per batch with doc row locking + CAS check
    const batchDocIds = [...new Set(batch.map((b) => b.documentId))];
    await db.transaction(async (tx) => {
      const updatedHashesByDoc = new Map<string, Record<string, string>>();

      for (const docId of batchDocIds) {
        const [lockedDoc] = await tx
          .select({
            id: knowledgeDocuments.id,
            metadataJson: knowledgeDocuments.metadataJson,
          })
          .from(knowledgeDocuments)
          .where(
            and(
              eq(knowledgeDocuments.id, docId),
              eq(knowledgeDocuments.merchantId, params.merchantId)
            )
          )
          .for("update")
          .limit(1);

        const existingMap =
          typeof lockedDoc?.metadataJson?.indexedChunkHashes === "object" &&
          lockedDoc.metadataJson.indexedChunkHashes !== null
            ? {
                ...(lockedDoc.metadataJson.indexedChunkHashes as Record<
                  string,
                  string
                >),
              }
            : {};
        updatedHashesByDoc.set(docId, existingMap);
      }

      for (let j = 0; j < batch.length; j++) {
        const item = batch[j];
        const vec = embedRes.vectors![j];
        const chunkHash = computeKnowledgeChunkHash(item.heading, item.content);

        // Compare-and-set on heading + content prevents writing a stale vector if edited mid-flight
        const updatedRows = await tx
          .update(knowledgeChunks)
          .set({
            embedding: vec,
            embeddingModel: embedRes.spaceId,
            embeddingDimensions: embedRes.dimensions,
          })
          .where(
            and(
              eq(knowledgeChunks.id, item.chunkId),
              eq(knowledgeChunks.merchantId, params.merchantId),
              eq(knowledgeChunks.content, item.content),
              item.heading !== null
                ? eq(knowledgeChunks.heading, item.heading)
                : sql`${knowledgeChunks.heading} is null`
            )
          )
          .returning({ id: knowledgeChunks.id });

        if (updatedRows.length === 1) {
          const docHashes = updatedHashesByDoc.get(item.documentId) ?? {};
          docHashes[String(item.chunkIndex)] = chunkHash;
          updatedHashesByDoc.set(item.documentId, docHashes);
          indexedCount += 1;
        }
      }

      const nowIso = new Date().toISOString();
      for (const docId of batchDocIds) {
        const [latestDoc] = await tx
          .select({ metadataJson: knowledgeDocuments.metadataJson })
          .from(knowledgeDocuments)
          .where(eq(knowledgeDocuments.id, docId))
          .limit(1);

        const nextMeta: Record<string, unknown> = {
          ...(latestDoc?.metadataJson ?? {}),
          indexedChunkHashes: updatedHashesByDoc.get(docId) ?? {},
          lastIndexedAt: nowIso,
          lastIndexedProvider: activeProvider,
          lastIndexedModel: activeModelId,
          lastIndexedSpaceId: activeSpaceId,
          indexingStatus: params.overrideModel ? "mock_isolated_indexed" : "indexed",
          lastIndexError: null,
        };

        await tx
          .update(knowledgeDocuments)
          .set({ metadataJson: nextMeta })
          .where(
            and(
              eq(knowledgeDocuments.id, docId),
              eq(knowledgeDocuments.merchantId, params.merchantId)
            )
          );
      }
    });
  }

  const finalStatus: KnowledgeIndexResult["status"] =
    indexedCount > 0 && failedCount === 0
      ? "indexed"
      : indexedCount > 0 && failedCount > 0
        ? "partial"
        : "failed_fallback";

  return {
    status: finalStatus,
    indexedCount,
    skippedCount,
    failedCount,
    embeddingProvider: activeProvider,
    embeddingModel: activeModelId,
    embeddingSpaceId: activeSpaceId,
    embeddingDimensions: targetDims,
    fallbackReasons,
  };
}
