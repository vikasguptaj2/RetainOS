import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "dotenv";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath });
}

const hasLiveEnv = Boolean(
  process.env.DATABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SECRET_KEY
);

describe.skipIf(!hasLiveEnv)(
  "P0 Concurrency, Authorization, Idempotency, FTS Isolation & Telemetry Invariants",
  () => {
    const runTag = `p0-${crypto.randomUUID().slice(0, 8)}`;
    let sql: ReturnType<typeof postgres>;

    let apexMerchantId = "";
    let nordicMerchantId = "";
    let pulseBudsProductId = "";
    let voltCore65VariantId = "";
    let voltCore65OrderId = "";
    let userAId = "";
    let userBId = "";
    let customerAId = "";
    let customerBId = "";
    const createdOrderIds: string[] = [];
    const createdReturnIds: string[] = [];
    const stockAdjustments: Array<{ variantId: string; delta: number }> = [];

    beforeAll(async () => {
      sql = postgres(process.env.DATABASE_URL!, {
        prepare: false,
        max: 4,
        connect_timeout: 15,
      });

      const [{ createSupabaseAdminClient }] = await Promise.all([
        import("@/lib/supabase/admin"),
      ]);
      const admin = createSupabaseAdminClient();

      // Lookup existing demo merchants & catalog SKUs read-only
      const merchants = await sql<Array<{ id: string; slug: string }>>`
        select id, slug from public.merchants where slug in ('apexpulse', 'nordicthread')
      `;
      apexMerchantId = merchants.find((m) => m.slug === "apexpulse")!.id;
      nordicMerchantId = merchants.find((m) => m.slug === "nordicthread")!.id;

      const [pulse] = await sql<Array<{ id: string }>>`
        select id from public.products
        where merchant_id = ${apexMerchantId} and slug = 'pulsebuds-pro-anc'
        limit 1
      `;
      pulseBudsProductId = pulse.id;

      const [volt] = await sql<Array<{ id: string }>>`
        select pv.id
        from public.product_variants pv
        join public.inventory inv on inv.variant_id = pv.id
        where pv.merchant_id = ${apexMerchantId}
          and pv.sku = 'AP-GAN-65-BLK'
          and (inv.quantity_on_hand - inv.quantity_reserved) >= 5
        limit 1
      `;
      voltCore65VariantId = volt.id;

      // Create two isolated disposable Supabase Auth customer accounts
      const [resA, resB] = await Promise.all([
        admin.auth.admin.createUser({
          email: `${runTag}-a@retainos.test`,
          password: `TestPass!${runTag}`,
          email_confirm: true,
          user_metadata: { full_name: "P0 Test Customer A" },
        }),
        admin.auth.admin.createUser({
          email: `${runTag}-b@retainos.test`,
          password: `TestPass!${runTag}`,
          email_confirm: true,
          user_metadata: { full_name: "P0 Test Customer B" },
        }),
      ]);

      if (!resA.data.user || !resB.data.user) {
        throw new Error("Failed to provision disposable integration test auth users.");
      }

      userAId = resA.data.user.id;
      userBId = resB.data.user.id;

      const [{ ensureCustomerForMerchant }] = await Promise.all([
        import("@/lib/auth/guards"),
      ]);

      const custA = await ensureCustomerForMerchant(
        {
          userId: userAId,
          email: resA.data.user.email!,
          fullName: "P0 Test Customer A",
          defaultRole: "customer",
          merchantMemberships: [],
          customerAccounts: [],
        },
        apexMerchantId
      );
      const custB = await ensureCustomerForMerchant(
        {
          userId: userBId,
          email: resB.data.user.email!,
          fullName: "P0 Test Customer B",
          defaultRole: "customer",
          merchantMemberships: [],
          customerAccounts: [],
        },
        apexMerchantId
      );
      customerAId = custA.customerId;
      customerBId = custB.customerId;
    });

    afterAll(async () => {
      if (!sql) return;

      // Clean up all disposable records cleanly without touching primary demo rows
      try {
        if (createdReturnIds.length > 0) {
          await sql`
            delete from public.ai_tool_events
            where ai_session_id in (
              select id from public.ai_sessions where return_request_id = any(${createdReturnIds}::uuid[])
            )
          `;
          await sql`delete from public.ai_sessions where return_request_id = any(${createdReturnIds}::uuid[])`;
          await sql`delete from public.financial_events where return_request_id = any(${createdReturnIds}::uuid[])`;
          await sql`delete from public.inventory_movements where reference_id in (select id from public.exchange_orders where return_request_id = any(${createdReturnIds}::uuid[]))`;
          await sql`delete from public.exchange_orders where return_request_id = any(${createdReturnIds}::uuid[])`;
          await sql`delete from public.return_requests where id = any(${createdReturnIds}::uuid[])`;
        }

        if (createdOrderIds.length > 0) {
          await sql`delete from public.financial_events where order_id = any(${createdOrderIds}::uuid[])`;
          await sql`delete from public.inventory_movements where reference_id = any(${createdOrderIds}::uuid[])`;
          await sql`delete from public.orders where id = any(${createdOrderIds}::uuid[])`;
        }

        // Restore exact stock consumed by disposable tests
        for (const adj of stockAdjustments) {
          await sql`
            update public.inventory
            set quantity_on_hand = quantity_on_hand + ${adj.delta}
            where variant_id = ${adj.variantId}
          `;
        }

        if (customerAId || customerBId) {
          const cids = [customerAId, customerBId].filter(Boolean);
          await sql`delete from public.audit_logs where actor_profile_id = any(${[userAId, userBId].filter(Boolean)}::uuid[])`;
          await sql`delete from public.customers where id = any(${cids}::uuid[])`;
        }

        const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
        const admin = createSupabaseAdminClient();
        if (userAId) await admin.auth.admin.deleteUser(userAId);
        if (userBId) await admin.auth.admin.deleteUser(userBId);
      } finally {
        await sql.end();
      }
    });

    function buildViewerA() {
      return {
        userId: userAId,
        email: `${runTag}-a@retainos.test`,
        fullName: "P0 Test Customer A",
        defaultRole: "customer" as const,
        merchantMemberships: [],
        customerAccounts: [
          {
            customerId: customerAId,
            merchantId: apexMerchantId,
            merchantSlug: "apexpulse",
            merchantName: "ApexPulse Gear",
            email: `${runTag}-a@retainos.test`,
            fullName: "P0 Test Customer A",
          },
        ],
      };
    }

    function buildViewerB() {
      return {
        userId: userBId,
        email: `${runTag}-b@retainos.test`,
        fullName: "P0 Test Customer B",
        defaultRole: "customer" as const,
        merchantMemberships: [],
        customerAccounts: [
          {
            customerId: customerBId,
            merchantId: apexMerchantId,
            merchantSlug: "apexpulse",
            merchantName: "ApexPulse Gear",
            email: `${runTag}-b@retainos.test`,
            fullName: "P0 Test Customer B",
          },
        ],
      };
    }

    it("prevents duplicate concurrent return creation & cross-customer IDOR", async () => {
      const { createSimulatedOrder, getCustomerOrderDetail } = await import(
        "@/features/orders/service"
      );
      const { initiateReturnRequest, getCustomerReturnWorkspace } = await import(
        "@/features/returns/service"
      );
      const { getMerchantReturnDetail } = await import(
        "@/features/merchants/service"
      );

      const viewerA = buildViewerA();
      const viewerB = buildViewerB();

      const orderRes = await createSimulatedOrder(viewerA, {
        merchantSlug: "apexpulse",
        items: [{ variantId: voltCore65VariantId, quantity: 1 }],
        shippingAddress: {
          recipientName: "Test A",
          line1: "100 Test Way",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          countryCode: "US",
        },
        idempotencyKey: `${runTag}-ord-1`,
      });
      createdOrderIds.push(orderRes.orderId);
      voltCore65OrderId = orderRes.orderId;
      stockAdjustments.push({ variantId: voltCore65VariantId, delta: 1 });

      // Cross-customer order read returns null
      expect(await getCustomerOrderDetail(viewerB, orderRes.orderId)).toBeNull();

      const detail = await getCustomerOrderDetail(viewerA, orderRes.orderId);
      const orderItemId = detail!.items[0].id;

      // Cross-customer return initiation fails
      await expect(
        initiateReturnRequest(viewerB, {
          orderId: orderRes.orderId,
          items: [{ orderItemId, quantity: 1, reason: "compatibility" }],
          primaryReason: "compatibility",
          customerNote: "Unauthorized attempt",
        })
      ).rejects.toThrow();

      // Fire 2 simultaneous return requests for a 1-unit item -> only 1 succeeds
      const [r1, r2] = await Promise.allSettled([
        initiateReturnRequest(viewerA, {
          orderId: orderRes.orderId,
          items: [{ orderItemId, quantity: 1, reason: "compatibility" }],
          primaryReason: "compatibility",
          customerNote: "Concurrent return 1",
          idempotencyKey: `${runTag}-ret-race-1`,
        }),
        initiateReturnRequest(viewerA, {
          orderId: orderRes.orderId,
          items: [{ orderItemId, quantity: 1, reason: "compatibility" }],
          primaryReason: "compatibility",
          customerNote: "Concurrent return 2",
          idempotencyKey: `${runTag}-ret-race-2`,
        }),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
      const rejected = [r1, r2].filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      const retId = (fulfilled[0] as PromiseFulfilledResult<string>).value;
      createdReturnIds.push(retId);

      // Idempotent replay for same customer returns same ID
      const replayedId = await initiateReturnRequest(viewerA, {
        orderId: orderRes.orderId,
        items: [{ orderItemId, quantity: 1, reason: "compatibility" }],
        primaryReason: "compatibility",
        customerNote: "Replay",
        idempotencyKey: `${runTag}-ret-race-1`,
      });
      expect(replayedId).toBe(retId);

      // Cross-customer workspace read & cross-merchant read both return null
      expect(await getCustomerReturnWorkspace(viewerB, retId)).toBeNull();
      expect(await getMerchantReturnDetail(nordicMerchantId, retId)).toBeNull();
    }, 90_000);

    it("enforces mutual exclusion between concurrent exchange acceptance & refund request", async () => {
      const { createSimulatedOrder, getCustomerOrderDetail } = await import(
        "@/features/orders/service"
      );
      const { initiateReturnRequest, getCustomerReturnWorkspace } = await import(
        "@/features/returns/service"
      );
      const { handleCustomerTroubleshootingFeedback } = await import(
        "@/features/troubleshooting/service"
      );
      const {
        generateExchangeOffersForReturn,
        acceptExchangeOfferAtomic,
        requestReturnRefundAtomic,
      } = await import("@/features/exchanges/service");

      const viewerA = buildViewerA();
      const ord = await createSimulatedOrder(viewerA, {
        merchantSlug: "apexpulse",
        items: [{ variantId: voltCore65VariantId, quantity: 1 }],
        shippingAddress: {
          recipientName: "Test A",
          line1: "100 Test Way",
          city: "Austin",
          state: "TX",
          postalCode: "78701",
          countryCode: "US",
        },
        idempotencyKey: `${runTag}-ord-2`,
      });
      createdOrderIds.push(ord.orderId);
      stockAdjustments.push({ variantId: voltCore65VariantId, delta: 1 });

      const ordDetail = await getCustomerOrderDetail(viewerA, ord.orderId);
      const retId = await initiateReturnRequest(viewerA, {
        orderId: ord.orderId,
        items: [
          {
            orderItemId: ordDetail!.items[0].id,
            quantity: 1,
            reason: "compatibility",
          },
        ],
        primaryReason: "compatibility",
        customerNote: "Need higher wattage charger for laptop",
        idempotencyKey: `${runTag}-ret-ex`,
      });
      createdReturnIds.push(retId);

      // Compatibility reasons enter TROUBLESHOOTING first; customer skips to EXCHANGE_OFFERED
      const skipResult = await handleCustomerTroubleshootingFeedback({
        viewer: viewerA,
        returnRequestId: retId,
        action: "skip",
      });
      expect(skipResult.shouldGenerateExchanges).toBe(true);

      const [sessionRow] = await sql<Array<{ id: string }>>`
        select id from public.resolution_sessions where return_request_id = ${retId} limit 1
      `;
      await generateExchangeOffersForReturn({
        returnRequestId: retId,
        merchantId: apexMerchantId,
        sessionId: sessionRow.id,
      });

      const ws = await getCustomerReturnWorkspace(viewerA, retId);
      expect(ws!.offers.length).toBeGreaterThan(0);
      const chosenOffer = ws!.offers[0];

      const [offeredRow] = await sql<Array<{ offered_variant_id: string }>>`
        select offered_variant_id from public.exchange_offers where id = ${chosenOffer.id}
      `;

      // Race exchange acceptance against refund request simultaneously
      const [exRes, refRes] = await Promise.allSettled([
        acceptExchangeOfferAtomic(viewerA, {
          returnRequestId: retId,
          exchangeOfferId: chosenOffer.id,
          idempotencyKey: `${runTag}-accept-1`,
        }),
        requestReturnRefundAtomic(viewerA, {
          returnRequestId: retId,
          reasonNote: "Concurrent refund attempt",
          idempotencyKey: `${runTag}-refund-1`,
        }),
      ]);

      const successes = [exRes, refRes].filter((r) => r.status === "fulfilled");
      expect(successes).toHaveLength(1);

      if (exRes.status === "fulfilled") {
        stockAdjustments.push({
          variantId: offeredRow.offered_variant_id,
          delta: 1,
        });
        // Replaying exchange with same idempotency key succeeds cleanly without extra decrement
        const replay = await acceptExchangeOfferAtomic(viewerA, {
          returnRequestId: retId,
          exchangeOfferId: chosenOffer.id,
          idempotencyKey: `${runTag}-accept-1`,
        });
        expect(replay.id).toBe(exRes.value.id);
      }

      const [counts] = await sql<
        Array<{ ex_cnt: number; ref_cnt: number }>
      >`
        select
          (select count(*)::int from public.exchange_orders where return_request_id = ${retId}) as ex_cnt,
          (select count(*)::int from public.financial_events where return_request_id = ${retId} and event_type = 'refund_issued_simulated') as ref_cnt
      `;
      expect(counts.ex_cnt + counts.ref_cnt).toBeLessThanOrEqual(1);
    }, 90_000);

    it("restricts troubleshooting FTS retrieval to target product/shared docs and logs authentic deterministic AI telemetry", async () => {
      const { retrieveKnowledgeForTroubleshooting } = await import(
        "@/ai/retrieval/knowledge"
      );
      const { runEvidenceAssessmentEngine } = await import(
        "@/ai/engines/evidence-assessment"
      );

      // Query with strong VoltCore 65W / laptop USB-C keywords while scoped to PulseBuds Pro
      const matches = await retrieveKnowledgeForTroubleshooting({
        merchantId: apexMerchantId,
        productId: pulseBudsProductId,
        queryText: "VoltCore 65W charger laptop USB-C cable power adapter",
        limit: 5,
      });

      const matchChunkIds = matches.map((m) => m.chunkId);
      if (matchChunkIds.length > 0) {
        const chunkProducts = await sql<Array<{ product_id: string | null }>>`
          select product_id from public.knowledge_chunks where id = any(${matchChunkIds}::uuid[])
        `;
        for (const cp of chunkProducts) {
          expect(
            cp.product_id === null || cp.product_id === pulseBudsProductId
          ).toBe(true);
        }
      }

      // Verify evidence engine never fabricates visual clarity from file size or lies about executed AI provider
      const assessed = await runEvidenceAssessmentEngine({
        merchantId: apexMerchantId,
        returnRequestId: createdReturnIds[0] ?? voltCore65OrderId,
        productLabel: "PulseBuds Pro ANC",
        skuList: ["AP-BUDS-PRO-BLK"],
        reportedReason: "damaged",
        customerNote: "Cracked hinge",
        returnValueCents: 14900,
        highValueEscalationThresholdCents: 25000,
        evidenceFiles: [
          {
            id: crypto.randomUUID(),
            fileName: "hinge.webp",
            mimeType: "image/webp",
            fileSizeBytes: 95_000,
            caption: null,
          },
        ],
      });

      expect(assessed.result.evidenceQuality).toBe(
        "unverified_pending_inspection"
      );
      expect(assessed.result.sourceMode).toBe("deterministic");

      const [sessionRow] = await sql<
        Array<{ provider: string; model_id: string; token_usage_json: unknown }>
      >`
        select provider, model_id, token_usage_json
        from public.ai_sessions
        where id = ${assessed.sessionId}
      `;
      expect(sessionRow.provider).toBe("deterministic");
      expect(sessionRow.model_id).toBe("deterministic-v1");
      expect(sessionRow.token_usage_json).toBeNull();

      // Clean up standalone telemetry row created above
      await sql`delete from public.ai_tool_events where ai_session_id = ${assessed.sessionId}`;
      await sql`delete from public.ai_sessions where id = ${assessed.sessionId}`;
    });
  }
);
