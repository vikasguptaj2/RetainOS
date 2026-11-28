import "server-only";
import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { knowledgeChunks, knowledgeDocuments } from "@/db/schema";
import { getServerEnv } from "@/lib/env/server";
import {
  embedKnowledgeTexts,
  type EmbeddingOverrideModel,
} from "@/ai/retrieval/embeddings";

export function computeKnowledgeChunkHash(
  heading: string | null,
  content: string
): string {
  return crypto
    .createHash("sha256")
    .update(`${heading ?? ""}::${content}`)
    .digest("hex")
    .slice(0, 24);
}

export interface KnowledgeIndexResult {
  status: "indexed" | "up_to_date" | "skipped_no_credentials" | "failed_fallback";
  indexedCount: number;
  skippedCount: number;
  failedCount: number;
  embeddingModel: string | null;
  embeddingDimensions: number;
  fallbackReasons: string[];
}

export interface MerchantKnowledgeIndexStats {
  totalDocuments: number;
  publishedDocuments: number;
  totalChunks: number;
  embeddedChunks: number;
  unembeddedChunks: number;
  modelsInUse: string[];
}

export async function getMerchantKnowledgeIndexStats(
  merchantId: string
): Promise<MerchantKnowledgeIndexStats> {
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

  return {
    totalDocuments: Number(docStats[0]?.total ?? 0),
    publishedDocuments: Number(docStats[0]?.published ?? 0),
    totalChunks,
    embeddedChunks,
    unembeddedChunks: Math.max(0, totalChunks - embeddedChunks),
    modelsInUse: modelRows
      .map((r) => r.model)
      .filter((m): m is string => Boolean(m)),
  };
}

/**
 * Idempotently generates and persists 1536d vector embeddings for published
 * tenant knowledge chunks. Only chunks with missing embeddings, changed content
 * hashes, or changed model dimensions are embedded unless `forceReindex` is set.
 */
export async function indexMerchantKnowledgeChunks(params: {
  merchantId: string;
  documentId?: string;
  forceReindex?: boolean;
  overrideModel?: EmbeddingOverrideModel;
}): Promise<KnowledgeIndexResult> {
  const env = getServerEnv();
  const targetDims =
    params.overrideModel?.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;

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
      embeddingModel: null,
      embeddingDimensions: targetDims,
      fallbackReasons: [],
    };
  }

  const pending = rows.filter((row) => {
    if (params.forceReindex) return true;
    if (!row.hasEmbedding) return true;
    if (row.embeddingDimensions !== targetDims) return true;
    if (
      params.overrideModel &&
      row.embeddingModel !== params.overrideModel.modelId
    ) {
      return true;
    }

    const hashMap =
      typeof row.metadataJson?.indexedChunkHashes === "object" &&
      row.metadataJson.indexedChunkHashes !== null
        ? (row.metadataJson.indexedChunkHashes as Record<string, unknown>)
        : null;
    const expectedHash = computeKnowledgeChunkHash(row.heading, row.content);
    const storedHash = hashMap ? hashMap[String(row.chunkIndex)] : undefined;
    // If hashes were recorded and the text/heading changed, re-embed idempotently
    return typeof storedHash === "string" && storedHash !== expectedHash;
  });

  const skippedCount = rows.length - pending.length;
  if (pending.length === 0) {
    return {
      status: "up_to_date",
      indexedCount: 0,
      skippedCount,
      failedCount: 0,
      embeddingModel: rows[0]?.embeddingModel ?? null,
      embeddingDimensions: targetDims,
      fallbackReasons: [],
    };
  }

  let indexedCount = 0;
  let failedCount = 0;
  let activeModelId: string | null = null;
  const fallbackReasons: string[] = [];

  const BATCH_SIZE = 20;
  const hashesByDoc = new Map<string, Record<string, string>>();

  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE);
    const texts = batch.map((r) =>
      r.heading ? `${r.heading}\n\n${r.content}` : r.content
    );

    const embedRes = await embedKnowledgeTexts({
      texts,
      overrideModel: params.overrideModel,
    });
    fallbackReasons.push(...embedRes.fallbackReasons);

    if (!embedRes.ok || !embedRes.vectors || !embedRes.modelId) {
      failedCount += batch.length;
      if (indexedCount === 0 && !embedRes.ok) {
        const missingCreds = embedRes.fallbackReasons.some((r) =>
          /no embedding api credentials/i.test(r)
        );
        return {
          status: missingCreds ? "skipped_no_credentials" : "failed_fallback",
          indexedCount: 0,
          skippedCount,
          failedCount: pending.length,
          embeddingModel: null,
          embeddingDimensions: targetDims,
          fallbackReasons,
        };
      }
      continue;
    }

    activeModelId = embedRes.modelId;

    for (let j = 0; j < batch.length; j++) {
      const item = batch[j];
      const vec = embedRes.vectors[j];
      const chunkHash = computeKnowledgeChunkHash(item.heading, item.content);

      await db
        .update(knowledgeChunks)
        .set({
          embedding: vec,
          embeddingModel: embedRes.modelId,
          embeddingDimensions: embedRes.dimensions,
        })
        .where(
          and(
            eq(knowledgeChunks.id, item.chunkId),
            eq(knowledgeChunks.merchantId, params.merchantId)
          )
        );

      const existingMap =
        hashesByDoc.get(item.documentId) ??
        (typeof item.metadataJson?.indexedChunkHashes === "object" &&
        item.metadataJson.indexedChunkHashes !== null
          ? {
              ...(item.metadataJson.indexedChunkHashes as Record<string, string>),
            }
          : {});
      existingMap[String(item.chunkIndex)] = chunkHash;
      hashesByDoc.set(item.documentId, existingMap);

      indexedCount++;
    }
  }

  for (const [docId, chunkHashes] of hashesByDoc.entries()) {
    const existingDoc = rows.find((r) => r.documentId === docId);
    const nextMeta = {
      ...(existingDoc?.metadataJson ?? {}),
      indexedChunkHashes: chunkHashes,
      lastIndexedAt: new Date().toISOString(),
      lastIndexedModel: activeModelId,
    };
    await db
      .update(knowledgeDocuments)
      .set({ metadataJson: nextMeta })
      .where(
        and(
          eq(knowledgeDocuments.id, docId),
          eq(knowledgeDocuments.merchantId, params.merchantId)
        )
      );
  }

  return {
    status: indexedCount > 0 ? "indexed" : "failed_fallback",
    indexedCount,
    skippedCount,
    failedCount,
    embeddingModel: activeModelId,
    embeddingDimensions: targetDims,
    fallbackReasons,
  };
}
