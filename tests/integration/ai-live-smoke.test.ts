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
import { runEvidenceAssessmentEngine } from "@/ai/engines/evidence-assessment";
import { runTroubleshootingEngine } from "@/ai/engines/troubleshooting";
import { runExchangeRecommendationEngine } from "@/ai/engines/exchange-negotiation";
import { runRootCauseIntelligenceEngine } from "@/ai/engines/root-cause";
import { recomputeMerchantRootCauseFindings } from "@/features/analytics/root-cause";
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
            });
            expect(catalog.ok).toBe(true);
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
              timeoutMs: 25_000,
            });

            expect(res.ok, res.fallbackReasons.join(" | ")).toBe(true);
            expect(res.executedProvider).toBe(provider);
            expect(toolInvoked, res.fallbackReasons.join(" | ")).toBe(true);
            expect(res.toolCalls.length).toBeGreaterThanOrEqual(1);
          });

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
                timeoutMs: 25_000,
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
            });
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
      "Live 4-Engine End-to-End DB Activation Verification",
      () => {
        const suiteStartedAtIso = new Date().toISOString();
        let sql: ReturnType<typeof postgres>;
        const createdSessionIds: string[] = [];
        let apexMerchantId = "";
        let pulseBudsProductId = "";
        let existingReturnId = "";
        let volt100VariantId = "";
        let volt100ProductId = "";
        let voltCategoryId = "";
        let volt65VariantId = "";
        let volt65ProductId = "";

        beforeAll(async () => {
          sql = postgres(databaseUrl!, {
            prepare: false,
            max: 2,
            connect_timeout: 15,
          });
          const [merchant] = await sql<Array<{ id: string }>>`
            select id from public.merchants where slug = 'apexpulse' limit 1
          `;
          apexMerchantId = merchant?.id ?? "";
          const [prod] = await sql<Array<{ id: string }>>`
            select id from public.products
            where merchant_id = ${apexMerchantId} and slug = 'pulsebuds-pro-anc'
            limit 1
          `;
          pulseBudsProductId = prod?.id ?? "";
          const [ret] = await sql<Array<{ id: string }>>`
            select id from public.return_requests where merchant_id = ${apexMerchantId} limit 1
          `;
          existingReturnId = ret?.id ?? "";

          const voltRows = await sql<
            Array<{
              sku: string;
              variant_id: string;
              product_id: string;
              category_id: string;
            }>
          >`
            select pv.sku, pv.id as variant_id, p.id as product_id, p.category_id
            from public.product_variants pv
            join public.products p on p.id = pv.product_id
            where pv.merchant_id = ${apexMerchantId}
              and pv.sku in ('AP-GAN-100-GRY', 'AP-GAN-65-BLK')
          `;
          const v100 = voltRows.find((r) => r.sku === "AP-GAN-100-GRY");
          const v65 = voltRows.find((r) => r.sku === "AP-GAN-65-BLK");
          volt100VariantId = v100?.variant_id ?? crypto.randomUUID();
          volt100ProductId = v100?.product_id ?? crypto.randomUUID();
          voltCategoryId = v100?.category_id ?? v65?.category_id ?? crypto.randomUUID();
          volt65VariantId = v65?.variant_id ?? crypto.randomUUID();
          volt65ProductId = v65?.product_id ?? crypto.randomUUID();
        });

        afterAll(async () => {
          if (!sql) return;
          try {
            if (createdSessionIds.length > 0) {
              await sql`
                delete from public.ai_tool_events
                where ai_session_id = any(${createdSessionIds}::uuid[])
              `;
              await sql`
                delete from public.ai_sessions
                where id = any(${createdSessionIds}::uuid[])
              `;
            }
            if (existingReturnId) {
              await sql`
                delete from public.ai_tool_events
                where ai_session_id in (
                  select id from public.ai_sessions
                  where return_request_id = ${existingReturnId}
                    and status = 'active'
                    and provider = 'deterministic'
                    and created_at < ${suiteStartedAtIso}::timestamptz
                    and input_summary_json->>'fallbackReason' = 'Pending agentic exchange candidate ranking.'
                )
              `;
              await sql`
                delete from public.ai_sessions
                where return_request_id = ${existingReturnId}
                  and status = 'active'
                  and provider = 'deterministic'
                  and created_at < ${suiteStartedAtIso}::timestamptz
                  and input_summary_json->>'fallbackReason' = 'Pending agentic exchange candidate ranking.'
              `;
            }
            if (apexMerchantId) {
              await recomputeMerchantRootCauseFindings(apexMerchantId);
            }
          } finally {
            await sql.end();
          }
        });

        it("executes all 4 RetainOS intelligence engines with live external AI", async () => {
          // 1. Live Vision Evidence Assessment (only when vision-capable key exists)
          if (providerKeys.google || providerKeys.openrouter || providerKeys.openai) {
            const evRes = await runEvidenceAssessmentEngine({
              merchantId: apexMerchantId,
              returnRequestId: existingReturnId,
              productLabel: "FlexFrame Desk Stand",
              skuList: ["AP-FRAME-STD"],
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
            expect(
              evRes.executionMeta.executionMode,
              evRes.executionMeta.fallbackReasons.join(" | ")
            ).toBe("ai");
            expect(evRes.result.sourceMode).toBe("ai_vision");
          }

          // 2. Live Hybrid RAG Grounded Troubleshooting
          const tsRes = await runTroubleshootingEngine({
            merchantId: apexMerchantId,
            returnRequestId: existingReturnId,
            productId: pulseBudsProductId,
            queryText: "earbud charging contact film right bud",
            attemptNumber: 1,
          });
          createdSessionIds.push(tsRes.sessionId);
          expect(
            tsRes.executionMeta.executionMode,
            tsRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(tsRes.output.sourceMode).toBe("ai_rag");
          expect(tsRes.output.steps.length).toBeGreaterThanOrEqual(1);

          // 3. Live Margin-Aware Agentic Exchange Negotiation
          const candidates: ExchangeCandidateInput[] = [
            {
              variantId: volt100VariantId,
              productId: volt100ProductId,
              categoryId: voltCategoryId,
              sku: "AP-GAN-100-GRY",
              productName: "VoltCore 100W GaN Charger",
              variantTitle: "Space Gray",
              compatibilityGroup: "usbc-pd",
              priceCents: 6500,
              costCents: 2200,
              availableStock: 10,
              averageRating: 4.8,
              imageUrl: "/images/products/voltcore-100w.svg",
            },
          ];
          const exRes = await runExchangeRecommendationEngine({
            merchantId: apexMerchantId,
            returnRequestId: existingReturnId,
            customerNote: "Need higher wattage for laptop.",
            source: {
              returnedVariantId: volt65VariantId,
              returnedProductId: volt65ProductId,
              returnedCategoryId: voltCategoryId,
              returnedCompatibilityGroup: "usbc-pd",
              returnedUnitPriceCents: 4500,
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
          expect(
            exRes.executionMeta.executionMode,
            exRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(exRes.offers[0].projectedMarginBps).toBeGreaterThanOrEqual(1500);

          // 4. Live SKU Root Cause Synthesis
          const rcRes = await runRootCauseIntelligenceEngine({
            merchantId: apexMerchantId,
          });
          createdSessionIds.push(rcRes.sessionId);
          expect(
            rcRes.executionMeta.executionMode,
            rcRes.executionMeta.fallbackReasons.join(" | ")
          ).toBe("ai");
          expect(rcRes.findings.some((f) => f.sourceMode === "ai")).toBe(true);
        },
        90_000);
      }
    );
  }
);
