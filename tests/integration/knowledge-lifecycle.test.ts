import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "dotenv";
import postgres from "postgres";
import { MockEmbeddingModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  getMerchantKnowledgeIndexStats,
  setKnowledgeDocumentPublished,
  updateKnowledgeDocument,
} from "@/features/knowledge-base/service";
import { indexMerchantKnowledgeChunks } from "@/ai/retrieval/indexing";
import { retrieveKnowledgeWithMetadata } from "@/ai/retrieval/knowledge";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
}

const databaseUrl = process.env.DATABASE_URL;

function makeBasisVector(x: number, y: number, z = 0, dims = 1536): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[0] = x;
  vec[1] = y;
  vec[2] = z;
  return vec;
}

describe.skipIf(!databaseUrl)(
  "P1.5 Document Lifecycle, Embedding Compatibility & Hybrid RAG Integration",
  () => {
    const suiteRunId = crypto.randomUUID().slice(0, 8);
    let sql: ReturnType<typeof postgres>;
    const createdDocIds: string[] = [];

    let apexMerchantId = "";
    let actorProfileId = "";
    let testMerchantId = "";
    let testProductId = "";
    let apexChunksBefore: Array<{
      id: string;
      embedding_model: string | null;
      embedding_dimensions: number | null;
      has_embedding: boolean;
      embedding_md5: string | null;
    }> = [];

    beforeAll(async () => {
      sql = postgres(databaseUrl!, {
        prepare: false,
        max: 2,
        connect_timeout: 15,
      });

      const [merchantRow] = await sql<Array<{ id: string }>>`
        select id from public.merchants where slug = 'apexpulse' limit 1
      `;
      apexMerchantId = merchantRow?.id ?? "";

      apexChunksBefore = await sql<typeof apexChunksBefore>`
        select
          kc.id::text as id,
          kc.embedding_model,
          kc.embedding_dimensions,
          (kc.embedding is not null) as has_embedding,
          case when kc.embedding is not null then md5(kc.embedding::text) else null end as embedding_md5
        from public.knowledge_chunks kc
        join public.knowledge_documents kd on kd.id = kc.document_id
        where kd.merchant_id = ${apexMerchantId}
        order by kc.id
      `;

      const [memberRow] = await sql<Array<{ profile_id: string }>>`
        select profile_id from public.merchant_members where merchant_id = ${apexMerchantId} limit 1
      `;
      actorProfileId = memberRow?.profile_id ?? "";

      // Remove any leftover isolated test merchants from previously aborted runs
      const oldTenants = await sql<Array<{ id: string }>>`
        select id from public.merchants where slug like 'p15-lc-%'
      `;
      if (oldTenants.length > 0) {
        const oldIds = oldTenants.map((t) => t.id);
        await sql`delete from public.products where merchant_id = any(${oldIds}::uuid[])`;
        await sql`delete from public.merchants where id = any(${oldIds}::uuid[])`;
      }

      // Provision a completely isolated disposable tenant + product so parallel suites never share vector search space
      const [isoMerchant] = await sql<Array<{ id: string }>>`
        insert into public.merchants (slug, name, support_email, is_demo)
        values (${`p15-lc-${suiteRunId}`}, 'P1.5 Lifecycle Isolated Tenant', 'lc@retainos.test', true)
        returning id
      `;
      testMerchantId = isoMerchant.id;

      const [isoCat] = await sql<Array<{ id: string }>>`
        insert into public.categories (merchant_id, slug, name)
        values (${testMerchantId}, 'lc-audio', 'Lifecycle Audio')
        returning id
      `;

      const [isoProd] = await sql<Array<{ id: string }>>`
        insert into public.products (
          merchant_id, category_id, slug, name, short_description, description, brand
        )
        values (
          ${testMerchantId},
          ${isoCat.id},
          ${`lc-buds-${suiteRunId}`},
          'Lifecycle Test Earbuds',
          'Isolated P1.5 lifecycle test SKU',
          'Isolated P1.5 product description',
          'RetainTest'
        )
        returning id
      `;
      testProductId = isoProd.id;
    });

    afterAll(async () => {
      if (!sql) return;
      try {
        if (createdDocIds.length > 0) {
          await sql`
            delete from public.audit_logs
            where entity_id = any(${createdDocIds}::text[])
          `;
          await sql`
            delete from public.knowledge_documents
            where id = any(${createdDocIds}::uuid[])
          `;
        }
        if (testMerchantId) {
          await sql`delete from public.products where merchant_id = ${testMerchantId}`;
          await sql`delete from public.merchants where id = ${testMerchantId}`;
        }
      } finally {
        await sql.end();
      }
    });

    it("enforces duplicate detection, edit-based vector invalidation, publish toggles, and delete cascades", async () => {
      const token = `lc-${crypto.randomUUID().slice(0, 8)}`;

      const created = await createKnowledgeDocument({
        merchantId: testMerchantId,
        actorProfileId,
        skipAutoIndex: true,
        rawInput: {
          productId: testProductId,
          sourceType: "manual",
          title: `P1.5 Lifecycle Manual (${token})`,
          content: [
            "# Contact Pin Alignment",
            `Inspect gold pins using ${token} lint-free wipe cleanly.\r\n\r\n`,
            "# Battery Wake Sequence",
            `Charge case via 5V USB-C adapter for 20 minutes after ${token} clean.`,
          ].join("\n"),
          isPublished: true,
          chunkSizeChars: 240,
          chunkOverlapChars: 40,
        },
      });
      createdDocIds.push(created.documentId);

      expect(created.version).toBe(1);
      expect(created.chunkCount).toBeGreaterThanOrEqual(2);

      // Duplicate normalized body/title must be rejected with CONFLICT
      await expect(
        createKnowledgeDocument({
          merchantId: testMerchantId,
          actorProfileId,
          rawInput: {
            productId: testProductId,
            sourceType: "manual",
            title: `P1.5 Lifecycle Manual (${token})   `,
            content: [
              "# Contact Pin Alignment",
              `Inspect gold pins using ${token} lint-free wipe cleanly.\n`,
              "# Battery Wake Sequence",
              `Charge case via 5V USB-C adapter for 20 minutes after ${token} clean.`,
            ].join("\n"),
            isPublished: true,
          },
        })
      ).rejects.toThrow(/already exists/i);

      const embedModel = new MockEmbeddingModelV4({
        provider: "google",
        modelId: "gemini-embedding-001",
        maxEmbeddingsPerCall: 20,
        doEmbed: async ({ values }) => ({
          embeddings: values.map(() => makeBasisVector(1, 0, 0)),
          usage: { tokens: values.length * 8 },
          warnings: [],
        }),
      });

      const idxRes = await indexMerchantKnowledgeChunks({
        merchantId: testMerchantId,
        documentId: created.documentId,
        overrideModel: {
          provider: "google",
          modelId: "gemini-embedding-001",
          dimensions: 1536,
          model: embedModel,
        },
      });
      expect(idxRes.status).toBe("indexed");
      expect(idxRes.indexedCount).toBe(created.chunkCount);
      expect(idxRes.embeddingSpaceId).toBe("google::gemini-embedding-001");

      // Unpublish hides document immediately from active troubleshooting retrieval
      await setKnowledgeDocumentPublished({
        merchantId: testMerchantId,
        actorProfileId,
        documentId: created.documentId,
        isPublished: false,
      });

      const hiddenRes = await retrieveKnowledgeWithMetadata({
        merchantId: testMerchantId,
        productId: testProductId,
        queryText: token,
        mode: "keyword",
      });
      expect(
        hiddenRes.matches.some((m) => m.documentId === created.documentId)
      ).toBe(false);

      // Republish restores retrieval visibility
      await setKnowledgeDocumentPublished({
        merchantId: testMerchantId,
        actorProfileId,
        documentId: created.documentId,
        isPublished: true,
      });

      // Editing document bumps version and atomically invalidates stale chunk embeddings
      const updated = await updateKnowledgeDocument({
        merchantId: testMerchantId,
        actorProfileId,
        skipAutoIndex: true,
        rawInput: {
          documentId: created.documentId,
          productId: testProductId,
          sourceType: "manual",
          title: `P1.5 Lifecycle Manual (${token})`,
          content: `# Revised Firmware Calibration\nRun revised ${token} calibration step on charging dock for 15 seconds.`,
          isPublished: true,
        },
      });

      expect(updated.version).toBe(2);
      expect(updated.embeddingsInvalidated).toBe(true);

      const postEditChunks = await sql<
        Array<{ embedding_model: string | null; embedding_dimensions: number | null }>
      >`
        select embedding_model, embedding_dimensions
        from public.knowledge_chunks
        where document_id = ${created.documentId}
      `;
      expect(postEditChunks.length).toBeGreaterThanOrEqual(1);
      expect(
        postEditChunks.every(
          (c) => c.embedding_model === null && c.embedding_dimensions === null
        )
      ).toBe(true);

      // Deleting cascades chunks cleanly
      await deleteKnowledgeDocument({
        merchantId: testMerchantId,
        actorProfileId,
        documentId: created.documentId,
      });

      const remaining = await sql<Array<{ id: string }>>`
        select id from public.knowledge_chunks where document_id = ${created.documentId}
      `;
      expect(remaining).toHaveLength(0);
    });

    it("isolates vector spaces by (provider, modelId, dimensions), excludes stale hashes, recovers partial batch failures, and returns honest insufficient_knowledge", async () => {
      const token = `vec-${crypto.randomUUID().slice(0, 8)}`;

      const created = await createKnowledgeDocument({
        merchantId: testMerchantId,
        actorProfileId,
        skipAutoIndex: true,
        rawInput: {
          productId: testProductId,
          sourceType: "troubleshooting",
          title: `P1.5 Vector Geometry Guide (${token})`,
          content: [
            `# Section Alpha`,
            `Alpha section ${token} addresses charging contact cleaning with dry swab.`,
            ``,
            `# Section Beta`,
            `Beta section ${token} covers secondary USB cable power check and LED blink codes.`,
            ``,
            `# Section Gamma`,
            `Gamma section ${token} covers storage hinge tension calibration only.`,
          ].join("\n"),
          isPublished: true,
          chunkSizeChars: 210,
          chunkOverlapChars: 0,
        },
      });
      createdDocIds.push(created.documentId);
      expect(created.chunkCount).toBe(3);

      // Assign distinct unit directions: [1,0,0], [0.8,0.6,0], and orthogonal [0,1,0]
      let callCount = 0;
      const partialFailModel = new MockEmbeddingModelV4({
        provider: "google",
        modelId: "gemini-embedding-001",
        maxEmbeddingsPerCall: 1,
        doEmbed: async ({ values }) => {
          callCount += 1;
          if (callCount === 3) {
            throw new Error("Simulated transient batch 3 rate limit sk-or-v1-secret999");
          }
          const vec =
            callCount === 1
              ? makeBasisVector(1, 0, 0)
              : makeBasisVector(0.8, 0.6, 0);
          return {
            embeddings: values.map(() => vec),
            usage: { tokens: 5 },
            warnings: [],
          };
        },
      });

      // Partial batch failure (batchSize=1): saves chunks 0 & 1 cleanly, marks doc partial with sanitized error
      const partialRes = await indexMerchantKnowledgeChunks({
        merchantId: testMerchantId,
        documentId: created.documentId,
        batchSize: 1,
        overrideModel: {
          provider: "google",
          modelId: "gemini-embedding-001",
          dimensions: 1536,
          model: partialFailModel,
        },
      });
      expect(partialRes.status).toBe("partial");
      expect(partialRes.indexedCount).toBe(2);
      expect(partialRes.failedCount).toBe(1);
      expect(partialRes.fallbackReasons[0]).not.toContain("sk-or-v1-secret999");

      // Second pass indexes only the remaining chunk #2 cleanly
      const recoveryModel = new MockEmbeddingModelV4({
        provider: "google",
        modelId: "gemini-embedding-001",
        maxEmbeddingsPerCall: 10,
        doEmbed: async ({ values }) => ({
          embeddings: values.map(() => makeBasisVector(0, 1, 0)),
          usage: { tokens: 5 },
          warnings: [],
        }),
      });
      const completeRes = await indexMerchantKnowledgeChunks({
        merchantId: testMerchantId,
        documentId: created.documentId,
        batchSize: 5,
        overrideModel: {
          provider: "google",
          modelId: "gemini-embedding-001",
          dimensions: 1536,
          model: recoveryModel,
        },
      });
      expect(completeRes.status).toBe("indexed");
      expect(completeRes.indexedCount).toBe(1);
      expect(completeRes.skippedCount).toBe(2);

      // Semantic query along [1,0,0] matches Alpha (1.0) > Beta (0.8) and excludes orthogonal Gamma (0.0 < 0.4)
      const semanticRes = await retrieveKnowledgeWithMetadata({
        merchantId: testMerchantId,
        productId: testProductId,
        queryText: `semantic probe ${token}`,
        mode: "semantic",
        limit: 5,
        minVectorSimilarity: 0.4,
        queryVector: {
          vector: makeBasisVector(1, 0, 0),
          provider: "google",
          modelId: "gemini-embedding-001",
          dimensions: 1536,
        },
      });
      expect(semanticRes.sufficientKnowledge).toBe(true);
      expect(semanticRes.matches).toHaveLength(2);
      expect(semanticRes.matches[0].heading).toContain("Section Alpha");
      expect(semanticRes.matches[1].heading).toContain("Section Beta");

      // Same 1536 dimensions under different (provider, modelId) refuses vector comparison cleanly
      const wrongModelRes = await retrieveKnowledgeWithMetadata({
        merchantId: testMerchantId,
        productId: testProductId,
        queryText: `semantic probe ${token}`,
        mode: "semantic",
        limit: 5,
        queryVector: {
          vector: makeBasisVector(1, 0, 0),
          provider: "openai",
          modelId: "text-embedding-3-small",
          dimensions: 1536,
        },
      });
      expect(wrongModelRes.sufficientKnowledge).toBe(false);
      expect(wrongModelRes.retrievalMode).toBe("insufficient_knowledge");
      expect(wrongModelRes.matches).toHaveLength(0);

      // Direct SQL mutation desyncs chunk content vs indexed_chunk_hashes -> stale chunk is excluded
      await sql`
        update public.knowledge_chunks
        set content = ${`Mutated without reindex ${token} contact cleaning`}
        where document_id = ${created.documentId} and chunk_index = 0
      `;
      const staleRes = await retrieveKnowledgeWithMetadata({
        merchantId: testMerchantId,
        productId: testProductId,
        queryText: `semantic probe ${token}`,
        mode: "semantic",
        limit: 5,
        minVectorSimilarity: 0.4,
        queryVector: {
          vector: makeBasisVector(1, 0, 0),
          provider: "google",
          modelId: "gemini-embedding-001",
          dimensions: 1536,
        },
      });
      expect(staleRes.excludedStaleCount).toBeGreaterThanOrEqual(1);
      expect(staleRes.matches.map((m) => m.heading)).not.toContain("Section Alpha");

      // Completely unrelated query returns honest insufficient_knowledge instead of unrelated manual text
      const offTopic = await retrieveKnowledgeWithMetadata({
        merchantId: testMerchantId,
        productId: testProductId,
        queryText: "zyxwvut nonexistent quantum hyperdrive malfunction",
        mode: "keyword",
        limit: 3,
      });
      expect(offTopic.sufficientKnowledge).toBe(false);
      expect(offTopic.retrievalMode).toBe("insufficient_knowledge");
      expect(offTopic.matches).toHaveLength(0);

      // Confirm seeded ApexPulse knowledge chunks remain completely isolated and unchanged
      // (preserving real provider embeddings when indexed, or unindexed state prior to indexing, with zero mock vectors)
      const demoStats = await getMerchantKnowledgeIndexStats(apexMerchantId);
      const apexChunksAfter = await sql<typeof apexChunksBefore>`
        select
          kc.id::text as id,
          kc.embedding_model,
          kc.embedding_dimensions,
          (kc.embedding is not null) as has_embedding,
          case when kc.embedding is not null then md5(kc.embedding::text) else null end as embedding_md5
        from public.knowledge_chunks kc
        join public.knowledge_documents kd on kd.id = kc.document_id
        where kd.merchant_id = ${apexMerchantId}
        order by kc.id
      `;
      expect(apexChunksAfter).toEqual(apexChunksBefore);
      expect(
        apexChunksAfter.every(
          (chunk) =>
            !chunk.embedding_model ||
            !chunk.embedding_model.toLowerCase().includes("mock")
        )
      ).toBe(true);
      expect(demoStats.totalDocuments).toBeGreaterThanOrEqual(6);
    });
  }
);
