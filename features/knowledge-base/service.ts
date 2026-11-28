import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  knowledgeChunks,
  knowledgeDocuments,
  products,
} from "@/db/schema";
import {
  chunkKnowledgeDocument,
  computeDocumentContentHash,
  normalizeKnowledgeText,
} from "@/features/knowledge-base/chunking";
import {
  getMerchantKnowledgeIndexStats,
  indexMerchantKnowledgeChunks,
  type KnowledgeIndexResult,
} from "@/ai/retrieval/indexing";
import { getEmbeddingCredentials, getServerEnv } from "@/lib/env/server";
import { formatEmbeddingSpaceId } from "@/ai/retrieval/embeddings";
import {
  createKnowledgeDocumentSchema,
  updateKnowledgeDocumentSchema,
} from "@/lib/validation/knowledge";
import { AppError } from "@/lib/utils/errors";

export interface ManagedKnowledgeDocumentSummary {
  id: string;
  productId: string | null;
  productName: string | null;
  sourceType: string;
  title: string;
  slug: string;
  content: string;
  version: number;
  isPublished: boolean;
  chunkCount: number;
  compatibleEmbeddedCount: number;
  staleEmbeddedCount: number;
  indexingStatus: string;
  lastIndexedModel: string | null;
  lastIndexError: string | null;
  contentHash: string | null;
  updatedAt: Date;
}

function buildUniqueSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${base || "knowledge-doc"}-${Date.now().toString(36)}-${suffix}`;
}

export async function listMerchantKnowledgeDocuments(
  merchantId: string
): Promise<ManagedKnowledgeDocumentSummary[]> {
  const env = getServerEnv();
  const activeCreds = getEmbeddingCredentials();
  const activeSpaceId = activeCreds
    ? formatEmbeddingSpaceId(activeCreds.provider, activeCreds.model)
    : null;
  const activeDims = activeCreds?.dimensions ?? env.GEMINI_EMBEDDING_DIMENSIONS;

  const docs = await db
    .select({
      id: knowledgeDocuments.id,
      productId: knowledgeDocuments.productId,
      productName: products.name,
      sourceType: knowledgeDocuments.sourceType,
      title: knowledgeDocuments.title,
      slug: knowledgeDocuments.slug,
      content: knowledgeDocuments.content,
      version: knowledgeDocuments.version,
      isPublished: knowledgeDocuments.isPublished,
      metadataJson: knowledgeDocuments.metadataJson,
      updatedAt: knowledgeDocuments.updatedAt,
    })
    .from(knowledgeDocuments)
    .leftJoin(products, eq(knowledgeDocuments.productId, products.id))
    .where(eq(knowledgeDocuments.merchantId, merchantId))
    .orderBy(desc(knowledgeDocuments.updatedAt));

  if (docs.length === 0) return [];

  const chunkAggRows = await db
    .select({
      documentId: knowledgeChunks.documentId,
      chunkCount: sql<number>`count(*)::int`,
      embeddedCount: sql<number>`count(*) filter (where ${knowledgeChunks.embedding} is not null)::int`,
      compatibleCount: activeSpaceId
        ? sql<number>`count(*) filter (where ${knowledgeChunks.embedding} is not null and ${knowledgeChunks.embeddingModel} = ${activeSpaceId} and ${knowledgeChunks.embeddingDimensions} = ${activeDims})::int`
        : sql<number>`0::int`,
    })
    .from(knowledgeChunks)
    .where(eq(knowledgeChunks.merchantId, merchantId))
    .groupBy(knowledgeChunks.documentId);

  const aggByDoc = new Map(chunkAggRows.map((r) => [r.documentId, r]));

  return docs.map((doc) => {
    const agg = aggByDoc.get(doc.id);
    const meta = doc.metadataJson ?? {};
    const chunkCount = Number(agg?.chunkCount ?? 0);
    const embeddedCount = Number(agg?.embeddedCount ?? 0);
    const compatibleCount = Number(agg?.compatibleCount ?? 0);
    const staleCount = activeSpaceId
      ? Math.max(0, embeddedCount - compatibleCount)
      : embeddedCount;

    const rawStatus =
      typeof meta.indexingStatus === "string"
        ? meta.indexingStatus
        : !activeCreds
          ? "keyword_only"
          : compatibleCount === chunkCount && chunkCount > 0
            ? "indexed"
            : staleCount > 0
              ? "stale_needs_reindex"
              : "pending_index";

    return {
      id: doc.id,
      productId: doc.productId,
      productName: doc.productName,
      sourceType: doc.sourceType,
      title: doc.title,
      slug: doc.slug,
      content: doc.content,
      version: doc.version,
      isPublished: doc.isPublished,
      chunkCount,
      compatibleEmbeddedCount: compatibleCount,
      staleEmbeddedCount: staleCount,
      indexingStatus: rawStatus,
      lastIndexedModel:
        typeof meta.lastIndexedModel === "string" ? meta.lastIndexedModel : null,
      lastIndexError:
        typeof meta.lastIndexError === "string" ? meta.lastIndexError : null,
      contentHash:
        typeof meta.contentHash === "string" ? meta.contentHash : null,
      updatedAt: doc.updatedAt,
    };
  });
}

async function validateMerchantProductScope(
  merchantId: string,
  productId: string | null | undefined
): Promise<string | null> {
  if (!productId) return null;
  const [prod] = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.merchantId, merchantId)))
    .limit(1);
  if (!prod) {
    throw new AppError(
      "NOT_FOUND",
      "Selected product does not belong to this merchant catalog."
    );
  }
  return prod.id;
}

export async function createKnowledgeDocument(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
  skipAutoIndex?: boolean;
}): Promise<{
  documentId: string;
  version: number;
  chunkCount: number;
  contentHash: string;
  indexResult: KnowledgeIndexResult | null;
}> {
  const parsed = createKnowledgeDocumentSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid knowledge document input."
    );
  }

  const data = parsed.data;
  const scopedProductId = await validateMerchantProductScope(
    params.merchantId,
    data.productId ?? null
  );

  const normTitle = normalizeKnowledgeText(data.title);
  const normContent = normalizeKnowledgeText(data.content);
  const contentHash = computeDocumentContentHash({
    merchantId: params.merchantId,
    productId: scopedProductId,
    sourceType: data.sourceType,
    title: normTitle,
    content: normContent,
  });

  // Duplicate detection on normalized content hash within same merchant/product/sourceType
  const existingDocs = await db
    .select({
      id: knowledgeDocuments.id,
      title: knowledgeDocuments.title,
      metadataJson: knowledgeDocuments.metadataJson,
    })
    .from(knowledgeDocuments)
    .where(eq(knowledgeDocuments.merchantId, params.merchantId));

  const duplicate = existingDocs.find(
    (d) => d.metadataJson?.contentHash === contentHash
  );
  if (duplicate) {
    throw new AppError(
      "CONFLICT",
      `A knowledge document with identical normalized content already exists ("${duplicate.title}").`
    );
  }

  const chunkDrafts = chunkKnowledgeDocument({
    title: normTitle,
    content: normContent,
    options: {
      chunkSizeChars: data.chunkSizeChars,
      chunkOverlapChars: data.chunkOverlapChars,
    },
  });

  if (chunkDrafts.length === 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Document produced zero indexable text chunks after normalization."
    );
  }

  const hasEmbeddingCreds = Boolean(getEmbeddingCredentials());
  const slug = buildUniqueSlug(normTitle);

  const createdDoc = await db.transaction(async (tx) => {
    const [doc] = await tx
      .insert(knowledgeDocuments)
      .values({
        merchantId: params.merchantId,
        productId: scopedProductId,
        sourceType: data.sourceType,
        title: normTitle,
        slug,
        content: normContent,
        version: 1,
        isPublished: data.isPublished,
        metadataJson: {
          contentHash,
          normalized: true,
          chunkSizeChars: data.chunkSizeChars ?? 900,
          chunkOverlapChars: data.chunkOverlapChars ?? 140,
          chunkCount: chunkDrafts.length,
          indexedChunkHashes: {},
          indexingStatus: hasEmbeddingCreds ? "pending_index" : "keyword_only",
        },
      })
      .returning();

    await tx.insert(knowledgeChunks).values(
      chunkDrafts.map((chunk) => ({
        merchantId: params.merchantId,
        documentId: doc.id,
        productId: scopedProductId,
        chunkIndex: chunk.chunkIndex,
        heading: chunk.heading,
        content: chunk.content,
        tokenCount: chunk.tokenCount,
      }))
    );

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "knowledge_doc.created",
      entityType: "knowledge_document",
      entityId: doc.id,
      metadataJson: {
        title: normTitle,
        sourceType: data.sourceType,
        chunkCount: chunkDrafts.length,
        contentHash,
      },
    });

    return doc;
  });

  // Never generate mock embeddings; only embed when real credentials exist & doc is published
  const indexResult =
    data.isPublished && hasEmbeddingCreds && !params.skipAutoIndex
      ? await indexMerchantKnowledgeChunks({
          merchantId: params.merchantId,
          documentId: createdDoc.id,
        }).catch(() => null)
      : null;

  return {
    documentId: createdDoc.id,
    version: createdDoc.version,
    chunkCount: chunkDrafts.length,
    contentHash,
    indexResult,
  };
}

export async function updateKnowledgeDocument(params: {
  merchantId: string;
  actorProfileId: string;
  rawInput: unknown;
  skipAutoIndex?: boolean;
}): Promise<{
  documentId: string;
  version: number;
  chunkCount: number;
  contentHash: string;
  embeddingsInvalidated: boolean;
  indexResult: KnowledgeIndexResult | null;
}> {
  const parsed = updateKnowledgeDocumentSchema.safeParse(params.rawInput);
  if (!parsed.success) {
    throw new AppError(
      "VALIDATION_ERROR",
      parsed.error.issues[0]?.message ?? "Invalid knowledge document update."
    );
  }

  const data = parsed.data;
  const scopedProductId = await validateMerchantProductScope(
    params.merchantId,
    data.productId ?? null
  );

  const normTitle = normalizeKnowledgeText(data.title);
  const normContent = normalizeKnowledgeText(data.content);
  const nextContentHash = computeDocumentContentHash({
    merchantId: params.merchantId,
    productId: scopedProductId,
    sourceType: data.sourceType,
    title: normTitle,
    content: normContent,
  });

  const chunkDrafts = chunkKnowledgeDocument({
    title: normTitle,
    content: normContent,
    options: {
      chunkSizeChars: data.chunkSizeChars,
      chunkOverlapChars: data.chunkOverlapChars,
    },
  });

  if (chunkDrafts.length === 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Updated content produced zero valid chunks."
    );
  }

  const hasEmbeddingCreds = Boolean(getEmbeddingCredentials());

  const updatedState = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(knowledgeDocuments)
      .where(
        and(
          eq(knowledgeDocuments.id, data.documentId),
          eq(knowledgeDocuments.merchantId, params.merchantId)
        )
      )
      .for("update")
      .limit(1);

    if (!existing) {
      throw new AppError("NOT_FOUND", "Knowledge document not found.");
    }

    const previousHash =
      typeof existing.metadataJson?.contentHash === "string"
        ? existing.metadataJson.contentHash
        : null;
    const textChanged =
      previousHash !== nextContentHash ||
      existing.title !== normTitle ||
      existing.content !== normContent ||
      existing.productId !== scopedProductId;

    const nextPublished = data.isPublished ?? existing.isPublished;
    const nextVersion = textChanged ? existing.version + 1 : existing.version;

    const nextMeta: Record<string, unknown> = {
      ...(existing.metadataJson ?? {}),
      contentHash: nextContentHash,
      normalized: true,
      chunkSizeChars: data.chunkSizeChars ?? 900,
      chunkOverlapChars: data.chunkOverlapChars ?? 140,
      chunkCount: chunkDrafts.length,
      ...(textChanged
        ? {
            indexedChunkHashes: {},
            indexingStatus: !nextPublished
              ? "unpublished"
              : hasEmbeddingCreds
                ? "stale_needs_reindex"
                : "keyword_only",
            lastIndexError: null,
          }
        : {}),
    };

    await tx
      .update(knowledgeDocuments)
      .set({
        productId: scopedProductId,
        sourceType: data.sourceType,
        title: normTitle,
        content: normContent,
        version: nextVersion,
        isPublished: nextPublished,
        metadataJson: nextMeta,
        updatedAt: new Date(),
      })
      .where(eq(knowledgeDocuments.id, existing.id));

    if (textChanged || data.chunkSizeChars !== undefined || data.chunkOverlapChars !== undefined) {
      // Deleting & re-inserting chunks invalidates all previous semantic vectors atomically
      await tx
        .delete(knowledgeChunks)
        .where(eq(knowledgeChunks.documentId, existing.id));

      await tx.insert(knowledgeChunks).values(
        chunkDrafts.map((chunk) => ({
          merchantId: params.merchantId,
          documentId: existing.id,
          productId: scopedProductId,
          chunkIndex: chunk.chunkIndex,
          heading: chunk.heading,
          content: chunk.content,
          tokenCount: chunk.tokenCount,
          embedding: null,
          embeddingModel: null,
          embeddingDimensions: null,
        }))
      );
    }

    await tx.insert(auditLogs).values({
      merchantId: params.merchantId,
      actorProfileId: params.actorProfileId,
      actorRole: "merchant",
      action: "knowledge_doc.updated",
      entityType: "knowledge_document",
      entityId: existing.id,
      metadataJson: {
        version: nextVersion,
        embeddingsInvalidated: textChanged,
        isPublished: nextPublished,
        chunkCount: chunkDrafts.length,
      },
    });

    return {
      documentId: existing.id,
      version: nextVersion,
      isPublished: nextPublished,
      embeddingsInvalidated: textChanged,
    };
  });

  const indexResult =
    updatedState.isPublished &&
    updatedState.embeddingsInvalidated &&
    hasEmbeddingCreds &&
    !params.skipAutoIndex
      ? await indexMerchantKnowledgeChunks({
          merchantId: params.merchantId,
          documentId: updatedState.documentId,
        }).catch(() => null)
      : null;

  return {
    documentId: updatedState.documentId,
    version: updatedState.version,
    chunkCount: chunkDrafts.length,
    contentHash: nextContentHash,
    embeddingsInvalidated: updatedState.embeddingsInvalidated,
    indexResult,
  };
}

export async function setKnowledgeDocumentPublished(params: {
  merchantId: string;
  actorProfileId: string;
  documentId: string;
  isPublished: boolean;
}): Promise<{ documentId: string; isPublished: boolean }> {
  const [updated] = await db
    .update(knowledgeDocuments)
    .set({
      isPublished: params.isPublished,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(knowledgeDocuments.id, params.documentId),
        eq(knowledgeDocuments.merchantId, params.merchantId)
      )
    )
    .returning({ id: knowledgeDocuments.id, isPublished: knowledgeDocuments.isPublished });

  if (!updated) {
    throw new AppError("NOT_FOUND", "Knowledge document not found.");
  }

  await db.insert(auditLogs).values({
    merchantId: params.merchantId,
    actorProfileId: params.actorProfileId,
    actorRole: "merchant",
    action: params.isPublished
      ? "knowledge_doc.published"
      : "knowledge_doc.unpublished",
    entityType: "knowledge_document",
    entityId: updated.id,
  });

  return { documentId: updated.id, isPublished: updated.isPublished };
}

export async function deleteKnowledgeDocument(params: {
  merchantId: string;
  actorProfileId: string;
  documentId: string;
}): Promise<{ deletedId: string }> {
  const [deleted] = await db
    .delete(knowledgeDocuments)
    .where(
      and(
        eq(knowledgeDocuments.id, params.documentId),
        eq(knowledgeDocuments.merchantId, params.merchantId)
      )
    )
    .returning({ id: knowledgeDocuments.id, title: knowledgeDocuments.title });

  if (!deleted) {
    throw new AppError("NOT_FOUND", "Knowledge document not found.");
  }

  await db.insert(auditLogs).values({
    merchantId: params.merchantId,
    actorProfileId: params.actorProfileId,
    actorRole: "merchant",
    action: "knowledge_doc.deleted",
    entityType: "knowledge_document",
    entityId: deleted.id,
    metadataJson: { title: deleted.title },
  });

  return { deletedId: deleted.id };
}

export { getMerchantKnowledgeIndexStats };
