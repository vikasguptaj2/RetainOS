import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "dotenv";
import postgres from "postgres";
import { tool } from "ai";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AIProviderId } from "@/ai/providers/capabilities";
import {
  resolveCatalogVerifiedModelForProvider,
  verifyProviderModelCatalog,
} from "@/ai/providers/model-verification";
import { executeAIInference } from "@/ai/providers/execution";
import { embedSearchQuery } from "@/ai/retrieval/embeddings";
import { getMerchantKnowledgeIndexStats } from "@/ai/retrieval/indexing";
import { retrieveKnowledgeWithMetadata } from "@/ai/retrieval/knowledge";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { ensureCustomerForMerchant } from "@/lib/auth/guards";
import { runEvidenceAssessmentEngine } from "@/ai/engines/evidence-assessment";
import { runTroubleshootingEngine } from "@/ai/engines/troubleshooting";
import { runExchangeRecommendationEngine } from "@/ai/engines/exchange-negotiation";
import { runRootCauseIntelligenceEngine } from "@/ai/engines/root-cause";
import type { ExchangeCandidateInput } from "@/features/exchanges/margin-calculator";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath, quiet: true });
}

const TINY_PNG_BYTES = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

const providerKeys: Record<AIProviderId, boolean> = {
  google: Boolean(process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()),
  openrouter: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
  groq: Boolean(process.env.GROQ_API_KEY?.trim()),
  openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
};

const hasAnyLiveAIKey = Object.values(providerKeys).some(Boolean);
const hasGoogleOrOpenAI = providerKeys.google || providerKeys.openai;
const databaseUrl = process.env.DATABASE_URL;

const VISION_CAPABLE_PROVIDERS: AIProviderId[] = [
  "google",
  "openrouter",
  "openai",
];
const ALL_PROVIDERS: AIProviderId[] = [
  "google",
  "openrouter",
  "groq",
  "openai",
];

/**
 * Independent per-provider live verification & capability smoke probes.
 * Automatically skips providers without API keys in `.env.local`.
 */
describe.skipIf(!hasAnyLiveAIKey)(
  "Live AI Provider Verification (Independent Providers & Capabilities)",
  () => {
    for (const provider of ALL_PROVIDERS) {
      describe.skipIf(!providerKeys[provider])(
        `Provider: ${provider} (isolated without fallback)`,
        () => {
          it("verifies catalog discovery and structured JSON generation", async () => {
            const catalog = await verifyProviderModelCatalog(provider, {
              forceRefresh: true,
              timeoutMs: 12_000,
            });
            expect(catalog.ok, catalog.error).toBe(true);
            expect(catalog.modelsById.size).toBeGreaterThan(0);

            const resolved = await resolveCatalogVerifiedModelForProvider(
              provider,
              "structured_output"
            );
            expect(resolved.catalogOk).toBe(true);
            expect(resolved.verifiedModelId).toBeTruthy();

            const schema = z.object({
              status: z.literal("ok"),
              providerEcho: z.string().min(2),
            });

            const res = await executeAIInference({
              capability: "structured_output",
              targetProvider: provider,
              disableFallback: true,
              system: "Return strict JSON matching schema.",
              prompt: `Respond with status="ok" and providerEcho="${provider}".`,
              schema,
              maxSteps: 1,
              maxRetries: 0,
              timeoutMs: 25_000,
            });

            expect(res.ok, res.fallbackReasons.join(" | ")).toBe(true);
            expect(res.executionMode).toBe("ai");
            expect(res.executedProvider).toBe(provider);
            expect(res.crossProviderFallbackEnabled).toBe(false);
            expect(res.sameProviderModelFallbackEnabled).toBe(true);
            expect(res.output?.status).toBe("ok");
            expect((res.usage?.totalTokens ?? 0)).toBeGreaterThan(0);
          },
          45_000);

          it("verifies bounded tool calling on live model", async () => {
            let toolInvoked = false;
            const probeTools = {
              lookupReturnWindow: tool({
                description: "Returns the store return window days for a SKU.",
                inputSchema: z.object({ sku: z.string().min(1) }),
                execute: async ({ sku }) => {
                  toolInvoked = true;
                  return { sku, windowDays: 30, restockingFeeWaivedForDefect: true };
                },
              }),
            };

            const res = await executeAIInference({
              capability: "tool_calling",
              targetProvider: provider,
              disableFallback: true,
              system:
                "Call lookupReturnWindow once for AP-BUDS-PRO-BLK, then answer concisely with the returned day count.",
              prompt: "How many days is the return window for AP-BUDS-PRO-BLK?",
              tools: probeTools,
              maxSteps: 3,
              maxRetries: 0,
              timeoutMs: 35_000,
            });

            expect(res.ok, res.fallbackReasons.join(" | ")).toBe(true);
            expect(res.executedProvider).toBe(provider);
            expect(toolInvoked, res.fallbackReasons.join(" | ")).toBe(true);
            expect(res.toolCalls.length).toBeGreaterThanOrEqual(1);
          },
          50_000);

          if (VISION_CAPABLE_PROVIDERS.includes(provider)) {
            it("verifies multimodal vision inspection with PNG file input", async () => {
              const visionSchema = z.object({
                imageReadable: z.boolean(),
                summary: z.string().min(5),
              });

              const res = await executeAIInference({
                capability: "vision",
                targetProvider: provider,
                disableFallback: true,
                system:
                  "Describe whether the attached image is legible and briefly summarize what you observe.",
                schema: visionSchema,
                maxSteps: 1,
                maxRetries: 0,
                timeoutMs: 35_000,
                messages: [
                  {
                    role: "user",
                    content: [
                      {
                        type: "text",
                        text: "Inspect this tiny test PNG image and respond in JSON.",
                      },
                      {
                        type: "file",
                        data: TINY_PNG_BYTES,
                        mediaType: "image/png",
                      },
                    ],
                  },
                ],
              });

              expect(res.ok, res.fallbackReasons.join(" | ")).toBe(true);
              expect(res.executedProvider).toBe(provider);
              expect(typeof res.output?.imageReadable).toBe("boolean");
              expect(res.output?.summary.length).toBeGreaterThanOrEqual(5);
            },
            50_000);
          }
        }
      );
    }

    describe.skipIf(!hasGoogleOrOpenAI)(
      "Live 1536-Dimensional Embedding Probes (Per Provider)",
      () => {
        it.skipIf(!providerKeys.google)(
          "verifies Google embedding generation returns 1536d vectors",
          async () => {
            const emb = await embedSearchQuery({
              text: "Left earbud stops charging inside case",
              targetProvider: "google",
              disableFallback: true,
            });
            expect(emb.ok).toBe(true);
            expect(emb.provider).toBe("google");
            expect(emb.dimensions).toBe(1536);
            expect(emb.vector).toHaveLength(1536);
          }
        );

        it.skipIf(!providerKeys.openai)(
          "verifies OpenAI embedding generation returns 1536d vectors",
          async () => {
            const emb = await embedSearchQuery({
              text: "Left earbud stops charging inside case",
              targetProvider: "openai",
              disableFallback: true,
            });
            expect(emb.ok).toBe(true);
            expect(emb.provider).toBe("openai");
            expect(emb.dimensions).toBe(1536);
            expect(emb.vector).toHaveLength(1536);
          }
        );
      }
    );

    describe.skipIf(!databaseUrl)(
      "Live 4-Engine End-to-End DB Activation & Hybrid RAG Verification",
      () => {
        const smokeTag = `live-smoke-${crypto.randomUUID().slice(0, 8)}`;
        let sql: ReturnType<typeof postgres>;
        const createdSessionIds: string[] = [];
        const createdOrderIds: string[] = [];
        const createdReturnIds: string[] = [];
        let disposableUserId = "";
        let disposableCustomerId = "";
        let apexMerchantId = "";
        let pulseBudsProductId = "";
        let disposableReturnId = "";
        let volt100VariantId = "";
        let volt100ProductId = "";
        let voltCategoryId = "";
        let volt65VariantId = "";
        let volt65ProductId = "";
        let rootCauseSnapshot: Array<{
          id: string;
          source_mode: string;
          summary: string;
          recommended_action: string | null;
          evidence_digest_json: unknown;
        }> = [];

        const cleanupDisposableResources = async () => {
          if (!sql) return;
          const returnIds = [...createdReturnIds];
          const sessionIds = [...createdSessionIds];
          const orderIds = [...createdOrderIds];
          const customerId = disposableCustomerId;
          const userId = disposableUserId;

          try {
            if (returnIds.length > 0) {
              await sql`
                delete from public.ai_tool_events
                where ai_session_id in (
                  select id from public.ai_sessions
                  where return_request_id = any(${returnIds}::uuid[])
                )
              `;
              await sql`
                delete from public.ai_sessions
                where return_request_id = any(${returnIds}::uuid[])
              `;
              await sql`
                delete from public.return_requests
                where id = any(${returnIds}::uuid[])
              `;
              createdReturnIds.length = 0;
            }
            if (sessionIds.length > 0) {
              await sql`
                delete from public.ai_tool_events
                where ai_session_id = any(${sessionIds}::uuid[])
              `;
              await sql`
                delete from public.ai_sessions
                where id = any(${sessionIds}::uuid[])
              `;
              createdSessionIds.length = 0;
            }
            if (orderIds.length > 0) {
              await sql`
                delete from public.orders
                where id = any(${orderIds}::uuid[])
              `;
              createdOrderIds.length = 0;
            }
            for (const snap of rootCauseSnapshot) {
              await sql`
                update public.root_cause_findings
                set source_mode = ${snap.source_mode},
                    summary = ${snap.summary},
                    recommended_action = ${snap.recommended_action},
                    evidence_digest_json = ${
                      snap.evidence_digest_json === null
                        ? null
                        : sql.json(snap.evidence_digest_json as never)
                    }
                where id = ${snap.id}
              `;
            }
            rootCauseSnapshot = [];
            if (userId) {
              await sql`delete from public.audit_logs where actor_profile_id = ${userId}`;
            }
            if (customerId) {
              await sql`delete from public.customers where id = ${customerId}`;
              disposableCustomerId = "";
            }
          } finally {
            if (userId) {
              disposableUserId = "";
              const admin = createSupabaseAdminClient();
              await admin.auth.admin.deleteUser(userId).catch(() => {});
            }
          }
        };

        beforeAll(async () => {
          sql = postgres(databaseUrl!, {
            prepare: false,
            max: 2,
            connect_timeout: 15,
          });
          try {
            const [merchant] = await sql<Array<{ id: string }>>`
              select id from public.merchants where slug = 'apexpulse' limit 1
            `;
            apexMerchantId = merchant?.id ?? "";
            if (!apexMerchantId) {
              throw new Error("Seeded merchant 'apexpulse' was not found.");
            }

            const [prod] = await sql<Array<{ id: string }>>`
              select id from public.products
              where merchant_id = ${apexMerchantId} and slug = 'pulsebuds-pro-anc'
              limit 1
            `;
            pulseBudsProductId = prod?.id ?? "";
            if (!pulseBudsProductId) {
              throw new Error("Seeded product 'pulsebuds-pro-anc' was not found.");
            }

            const voltRows = await sql<
              Array<{
                sku: string;
                variant_id: string;
                product_id: string;
                category_id: string;
                price_cents: number;
                cost_cents: number;
                product_name: string;
                variant_title: string;
              }>
            >`
              select
                pv.sku,
                pv.id as variant_id,
                p.id as product_id,
                p.category_id,
                pv.price_cents,
                pv.cost_cents,
                p.name as product_name,
                pv.title as variant_title
              from public.product_variants pv
              join public.products p on p.id = pv.product_id
              where pv.merchant_id = ${apexMerchantId}
                and pv.sku in ('AP-GAN-100-BLK', 'AP-GAN-65-BLK')
            `;
            const v100 = voltRows.find((r) => r.sku === "AP-GAN-100-BLK");
            const v65 = voltRows.find((r) => r.sku === "AP-GAN-65-BLK");
            if (!v100 || !v65) {
              throw new Error(
                "Required seeded VoltCore variants (AP-GAN-100-BLK, AP-GAN-65-BLK) were not found."
              );
            }
            volt100VariantId = v100.variant_id;
            volt100ProductId = v100.product_id;
            voltCategoryId = v100.category_id;
            volt65VariantId = v65.variant_id;
            volt65ProductId = v65.product_id;

            rootCauseSnapshot = await sql<typeof rootCauseSnapshot>`
              select id, source_mode, summary, recommended_action, evidence_digest_json
              from public.root_cause_findings
              where merchant_id = ${apexMerchantId}
            `;

            // Provision disposable Auth customer + complete order/item + return/item so cleanup touches zero seeded/prior records
            const admin = createSupabaseAdminClient();
            const { data: userData, error: userErr } = await admin.auth.admin.createUser({
              email: `${smokeTag}@retainos.test`,
              password: `LivePass!${smokeTag}`,
              email_confirm: true,
              user_metadata: { full_name: "Live Smoke Customer" },
            });
            if (userErr || !userData.user) {
              throw new Error(`Failed creating disposable smoke user: ${userErr?.message}`);
            }
            disposableUserId = userData.user.id;

            const custLink = await ensureCustomerForMerchant(
              {
                userId: disposableUserId,
                email: userData.user.email!,
                fullName: "Live Smoke Customer",
                defaultRole: "customer",
                merchantMemberships: [],
                customerAccounts: [],
              },
              apexMerchantId
            );
            disposableCustomerId = custLink.customerId;

            const shippingAddress = {
              recipientName: "Live Smoke Customer",
              line1: "100 Smoke Test Way",
              city: "Austin",
              state: "TX",
              postalCode: "78701",
              countryCode: "US",
            };

            const [ord] = await sql<Array<{ id: string }>>`
              insert into public.orders (
                merchant_id,
                customer_id,
                order_number,
                status,
                currency,
                subtotal_cents,
                shipping_cents,
                tax_cents,
                discount_cents,
                total_cents,
                shipping_address_json,
                is_simulated,
                placed_at,
                delivered_at
              )
              values (
                ${apexMerchantId},
                ${disposableCustomerId},
                ${`SMK-ORD-${smokeTag.toUpperCase()}`},
                'delivered',
                'USD',
                ${v65.price_cents},
                0,
                0,
                0,
                ${v65.price_cents},
                ${sql.json(shippingAddress as never)},
                true,
                now() - interval '2 days',
                now() - interval '1 day'
              )
              returning id
            `;
            createdOrderIds.push(ord.id);

            const [orderItem] = await sql<Array<{ id: string }>>`
              insert into public.order_items (
                merchant_id,
                order_id,
                product_id,
                variant_id,
                product_title_snapshot,
                variant_title_snapshot,
                sku_snapshot,
                quantity,
                unit_price_cents,
                unit_cost_cents,
                line_total_cents,
                currency
              )
              values (
                ${apexMerchantId},
                ${ord.id},
                ${v65.product_id},
                ${v65.variant_id},
                ${v65.product_name},
                ${v65.variant_title},
                ${v65.sku},
                1,
                ${v65.price_cents},
                ${v65.cost_cents},
                ${v65.price_cents},
                'USD'
              )
              returning id
            `;

            const [ret] = await sql<Array<{ id: string }>>`
              insert into public.return_requests (
                merchant_id, customer_id, order_id, return_number, status, primary_reason, customer_note, currency
              )
              values (
                ${apexMerchantId}, ${disposableCustomerId}, ${ord.id}, ${`SMK-RET-${smokeTag.toUpperCase()}`},
                'TROUBLESHOOTING', 'not_working', 'Live smoke disposable return record', 'USD'
              )
              returning id
            `;
            disposableReturnId = ret.id;
            createdReturnIds.push(ret.id);

            await sql`
              insert into public.return_items (
                merchant_id,
                return_request_id,
                order_item_id,
                variant_id,
                quantity,
                reason,
                condition_note,
                unit_price_cents,
                unit_cost_cents,
                currency
              )
              values (
                ${apexMerchantId},
                ${ret.id},
                ${orderItem.id},
                ${v65.variant_id},
                1,
                'not_working',
                'Live smoke disposable return item',
                ${v65.price_cents},
                ${v65.cost_cents},
                'USD'
              )
            `;
          } catch (err) {
            await cleanupDisposableResources();
            throw err;
          }
        });

        afterAll(async () => {
          if (!sql) return;
          try {
            await cleanupDisposableResources();
          } finally {
            await sql.end();
          }
        });

        it("verifies live keyword, semantic, hybrid_rrf, and insufficient_knowledge retrieval on realistic customer complaints", async () => {
          const stats = await getMerchantKnowledgeIndexStats(apexMerchantId);
          if (hasGoogleOrOpenAI) {
            expect(stats.compatibleChunks).toBeGreaterThan(0);
          }

          const kwRes = await retrieveKnowledgeWithMetadata({
            merchantId: apexMerchantId,
            productId: pulseBudsProductId,
            queryText: "protective film charging contact right earbud",
            mode: "keyword",
            limit: 4,
          });
          expect(kwRes.sufficientKnowledge).toBe(true);
          expect(kwRes.retrievalMode).toBe("fts_keyword");
          expect(kwRes.sourceDocumentIds.length).toBeGreaterThanOrEqual(1);
          expect(kwRes.chunkIds.length).toBeGreaterThanOrEqual(1);
          expect(
            kwRes.matches.every(
              (m) => m.productId === null || m.productId === pulseBudsProductId
            )
          ).toBe(true);

          const wrongProductRes = await retrieveKnowledgeWithMetadata({
            merchantId: apexMerchantId,
            productId: volt100ProductId,
            queryText: "protective film charging contact right earbud",
            mode: "keyword",
            limit: 4,
          });
          expect(
            wrongProductRes.matches.every((m) => m.productId !== pulseBudsProductId)
          ).toBe(true);

          const [nordic] = await sql<Array<{ id: string }>>`
            select id from public.merchants where slug = 'nordicthread' limit 1
          `;
          if (nordic?.id) {
            const nordicRes = await retrieveKnowledgeWithMetadata({
              merchantId: nordic.id,
              productId: null,
              queryText: "protective film charging contact right earbud",
              mode: "keyword",
              limit: 4,
            });
            expect(
              nordicRes.sourceDocumentIds.every(
                (id) => !kwRes.sourceDocumentIds.includes(id)
              )
            ).toBe(true);
          }

          const offTopicRes = await retrieveKnowledgeWithMetadata({
            merchantId: apexMerchantId,
            productId: pulseBudsProductId,
            queryText: "quantum antimatter espresso thruster flux failure",
            mode: "auto",
            limit: 4,
          });
          const offTopicDiag = JSON.stringify({
            retrievalMode: offTopicRes.retrievalMode,
            matches: offTopicRes.matches.map((m) => ({
              title: m.documentTitle,
              ftsRank: m.ftsRank,
              vectorSimilarity: m.vectorSimilarity,
              rankScore: m.rankScore,
            })),
          });
          expect(offTopicRes.sufficientKnowledge, offTopicDiag).toBe(false);
          expect(offTopicRes.retrievalMode, offTopicDiag).toBe("insufficient_knowledge");
          expect(offTopicRes.matches, offTopicDiag).toHaveLength(0);

          if (stats.compatibleChunks > 0) {
            const queryEmb = await embedSearchQuery({
              text: "My earbuds stop charging even when the case has power",
            });
            expect(queryEmb.ok, queryEmb.fallbackReasons.join(" | ")).toBe(true);
            expect(queryEmb.dimensions).toBe(1536);
            expect(queryEmb.vector).toHaveLength(1536);

            const paraphraseRes = await retrieveKnowledgeWithMetadata({
              merchantId: apexMerchantId,
              productId: pulseBudsProductId,
              queryText: "My earbuds stop charging even when the case has power",
              mode: "auto",
              limit: 5,
            });
            const paraphraseDiag = JSON.stringify({
              retrievalMode: paraphraseRes.retrievalMode,
              matches: paraphraseRes.matches.map((m) => ({
                title: m.documentTitle,
                vectorSimilarity: m.vectorSimilarity,
                ftsRank: m.ftsRank,
              })),
            });
            expect(paraphraseRes.sufficientKnowledge, paraphraseDiag).toBe(true);
            expect(paraphraseRes.retrievalMode, paraphraseDiag).toBe("hybrid_rrf");
            expect(paraphraseRes.sourceDocumentIds.length).toBeGreaterThanOrEqual(1);
            expect(paraphraseRes.chunkIds.length).toBeGreaterThanOrEqual(1);
            expect(
              paraphraseRes.matches.some((m) => (m.vectorSimilarity ?? 0) > 0),
              paraphraseDiag
            ).toBe(true);
            expect(
              paraphraseRes.matches.every(
                (m) => m.productId === null || m.productId === pulseBudsProductId
              )
            ).toBe(true);

            const verifiedChunks = await sql<
              Array<{
                chunk_id: string;
                document_id: string;
                merchant_id: string;
                is_published: boolean;
                embedding_model: string | null;
              }>
            >`
              select
                kc.id::text as chunk_id,
                kd.id::text as document_id,
                kd.merchant_id::text as merchant_id,
                kd.is_published,
                kc.embedding_model
              from public.knowledge_chunks kc
              join public.knowledge_documents kd on kd.id = kc.document_id
              where kc.id = any(${paraphraseRes.chunkIds}::uuid[])
            `;
            expect(verifiedChunks).toHaveLength(paraphraseRes.chunkIds.length);
            expect(
              verifiedChunks.every(
                (row) =>
                  row.merchant_id === apexMerchantId &&
                  row.is_published === true &&
                  row.embedding_model === stats.activeConfiguredSpaceId
              )
            ).toBe(true);

            const semanticRes = await retrieveKnowledgeWithMetadata({
              merchantId: apexMerchantId,
              productId: pulseBudsProductId,
              queryText: "Battery will not top up inside carrying case",
              mode: "semantic",
              limit: 4,
            });
            const semanticDiag = JSON.stringify({
              retrievalMode: semanticRes.retrievalMode,
              fallbackReasons: semanticRes.fallbackReasons,
              matches: semanticRes.matches.map((m) => ({
                title: m.documentTitle,
                vectorSimilarity: m.vectorSimilarity,
              })),
            });
            expect(semanticRes.sufficientKnowledge, semanticDiag).toBe(true);
            expect(["hybrid_pgvector", "hybrid_rrf"], semanticDiag).toContain(
              semanticRes.retrievalMode
            );
            expect(
              semanticRes.matches.some((m) => (m.vectorSimilarity ?? 0) > 0),
              semanticDiag
            ).toBe(true);
          }
        }, 45_000);

        it("executes all 4 RetainOS intelligence engines with live external AI", async () => {
          const liveSessions: Array<{
            engine: string;
            sessionId: string;
            provider: string;
            modelId: string;
          }> = [];

          // 1. Live Vision Evidence Assessment (only when vision-capable key exists)
          if (providerKeys.google || providerKeys.openrouter || providerKeys.openai) {
            const evRes = await runEvidenceAssessmentEngine({
              merchantId: apexMerchantId,
              returnRequestId: disposableReturnId,
              productLabel: "VoltCore 65W Slim GaN Charger",
              skuList: ["AP-GAN-65-BLK"],
              reportedReason: "damaged",
              customerNote: "Small test image uploaded for live Vision verification.",
              returnValueCents: 12_000,
              highValueEscalationThresholdCents: 25_000,
              skipStorageFetch: true,
              evidenceFiles: [
                {
                  id: crypto.randomUUID(),
                  fileName: "live-probe.png",
                  mimeType: "image/png",
                  fileSizeBytes: TINY_PNG_BYTES.byteLength,
                  caption: "Live probe image",
                  bytes: TINY_PNG_BYTES,
                },
              ],
            });
            createdSessionIds.push(evRes.sessionId);
            liveSessions.push({
              engine: "evidence_assessment",
              sessionId: evRes.sessionId,
              provider: evRes.executionMeta.executedProvider,
              modelId: evRes.executionMeta.executedModelId,
            });
            expect(
              evRes.executionMeta.executionMode,
              evRes.executionMeta.fallbackReasons.join(" | ")
            ).toBe("ai");
            expect(evRes.executionMeta.executedModelId.length).toBeGreaterThan(0);
            expect(
              providerKeys[evRes.executionMeta.executedProvider as AIProviderId]
            ).toBe(true);
            expect(evRes.result.sourceMode).toBe("ai_vision");
          }

          // 2. Live Hybrid RAG Grounded Troubleshooting
          const tsRes = await runTroubleshootingEngine({
            merchantId: apexMerchantId,
            returnRequestId: disposableReturnId,
            productId: pulseBudsProductId,
            queryText: "My earbuds stop charging even when the case has power",
            attemptNumber: 1,
          });
          createdSessionIds.push(tsRes.sessionId);
          liveSessions.push({
            engine: "troubleshooting_rag",
            sessionId: tsRes.sessionId,
            provider: tsRes.executionMeta.executedProvider,
            modelId: tsRes.executionMeta.executedModelId,
          });
          expect(
            tsRes.executionMeta.executionMode,
            tsRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(tsRes.executionMeta.executedModelId.length).toBeGreaterThan(0);
          expect(
            providerKeys[tsRes.executionMeta.executedProvider as AIProviderId]
          ).toBe(true);
          expect(tsRes.output.sourceMode).toBe("ai_rag");
          expect(tsRes.output.steps.length).toBeGreaterThanOrEqual(1);
          expect(tsRes.output.groundedChunkIds.length).toBeGreaterThanOrEqual(1);
          expect(tsRes.output.primaryDocumentId).toBeTruthy();
          expect(
            tsRes.output.steps.some((s) =>
              Boolean(s.sourceDocumentId && s.sourceChunkId)
            )
          ).toBe(true);

          // 3. Live Margin-Aware Agentic Exchange Negotiation
          const candidates: ExchangeCandidateInput[] = [
            {
              variantId: volt100VariantId,
              productId: volt100ProductId,
              categoryId: voltCategoryId,
              sku: "AP-GAN-100-BLK",
              productName: "VoltCore 100W Dual-Port GaN Charger",
              variantTitle: "100W Dual USB-C (Matte Black)",
              compatibilityGroup: "usb-c-power",
              priceCents: 7900,
              costCents: 2500,
              availableStock: 10,
              averageRating: 4.8,
              imageUrl: "/images/products/voltcore-100w.svg",
            },
          ];
          const exRes = await runExchangeRecommendationEngine({
            merchantId: apexMerchantId,
            returnRequestId: disposableReturnId,
            customerNote: "Need higher wattage for laptop.",
            source: {
              returnedVariantId: volt65VariantId,
              returnedProductId: volt65ProductId,
              returnedCategoryId: voltCategoryId,
              returnedCompatibilityGroup: "usb-c-power",
              returnedUnitPriceCents: 4900,
              quantity: 1,
              reason: "compatibility",
            },
            candidates,
            policy: {
              minExchangeMarginBps: 1500,
              maxExchangeDiscountBps: 1500,
              estimatedHandlingCostCents: 600,
              estimatedReturnShippingCents: 900,
            },
          });
          createdSessionIds.push(exRes.sessionId);
          liveSessions.push({
            engine: "exchange_negotiation",
            sessionId: exRes.sessionId,
            provider: exRes.executionMeta.executedProvider,
            modelId: exRes.executionMeta.executedModelId,
          });
          expect(
            exRes.executionMeta.executionMode,
            exRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(exRes.executionMeta.executedModelId.length).toBeGreaterThan(0);
          expect(
            providerKeys[exRes.executionMeta.executedProvider as AIProviderId]
          ).toBe(true);
          expect(exRes.offers.length).toBeGreaterThanOrEqual(1);
          expect(exRes.offers[0].projectedMarginBps).toBeGreaterThanOrEqual(1500);
          expect(exRes.guidanceSummary.length).toBeGreaterThan(10);

          // 4. Live SKU Root Cause Synthesis
          const rcRes = await runRootCauseIntelligenceEngine({
            merchantId: apexMerchantId,
          });
          createdSessionIds.push(rcRes.sessionId);
          liveSessions.push({
            engine: "root_cause_synthesis",
            sessionId: rcRes.sessionId,
            provider: rcRes.executionMeta.executedProvider,
            modelId: rcRes.executionMeta.executedModelId,
          });
          expect(
            rcRes.executionMeta.executionMode,
            rcRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(rcRes.executionMeta.executedModelId.length).toBeGreaterThan(0);
          expect(
            providerKeys[rcRes.executionMeta.executedProvider as AIProviderId]
          ).toBe(true);
          expect(rcRes.findings.some((f) => f.sourceMode === "ai")).toBe(true);

          // Confirm all executed sessions and tool events persisted accurately in PostgreSQL
          const sessionIds = liveSessions.map((s) => s.sessionId);
          const sessionRows = await sql<
            Array<{
              id: string;
              engine_name: string;
              provider: string;
              model_id: string;
              status: string;
              completed_at: Date | null;
            }>
          >`
            select id::text as id, engine_name, provider, model_id, status, completed_at
            from public.ai_sessions
            where id = any(${sessionIds}::uuid[])
          `;
          expect(sessionRows).toHaveLength(liveSessions.length);
          expect(
            sessionRows.every(
              (row) =>
                (row.status === "completed" ||
                  (row.engine_name === "evidence_assessment" &&
                    row.status === "escalated")) &&
                ALL_PROVIDERS.includes(row.provider as AIProviderId) &&
                row.model_id.length > 0 &&
                row.completed_at !== null
            ),
            JSON.stringify(sessionRows)
          ).toBe(true);

          const toolRows = await sql<
            Array<{
              ai_session_id: string;
              tool_name: string;
              status: string;
            }>
          >`
            select ai_session_id::text as ai_session_id, tool_name, status
            from public.ai_tool_events
            where ai_session_id = any(${sessionIds}::uuid[])
            order by created_at asc
          `;
          expect(toolRows.length).toBeGreaterThanOrEqual(2);
          expect(toolRows.every((row) => row.status === "succeeded")).toBe(true);

          console.info(
            "[live-smoke-summary]",
            JSON.stringify({
              engines: liveSessions.map((s) => ({
                engine: s.engine,
                provider: s.provider,
                modelId: s.modelId,
              })),
              persistedSessions: sessionRows.length,
              toolEvents: toolRows.map((t) => ({
                toolName: t.tool_name,
                status: t.status,
              })),
            })
          );
        },
        120_000);
      }
    );
  }
);
