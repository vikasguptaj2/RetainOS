import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "dotenv";
import postgres from "postgres";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath });
}

// Minimal valid 1x1 PNG buffer for real private storage upload verification
const TINY_PNG_BUFFER = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

const runTag = `e2e-${crypto.randomUUID().slice(0, 8)}`;
const disposableEmail = `${runTag}@retainos.test`;
const disposablePassword = `E2ePass!${runTag}`;
const disposableAiEmail = `ai-${runTag}@retainos.test`;
const disposableAiPassword = `E2eAiPass!${runTag}`;
const harnessSecret = process.env.RETAINOS_E2E_HARNESS_SECRET?.trim() ?? "";

let disposableUserId = "";
let disposableAiUserId = "";
let apexMerchantId = "";
let testSuiteStartedAtIso = new Date().toISOString();
let rootCauseSnapshot: Array<{
  id: string;
  source_mode: string;
  summary: string;
  recommended_action: string | null;
  evidence_digest_json: unknown;
}> = [];
let sql: ReturnType<typeof postgres> | null = null;

async function cleanupDisposableProfile(
  dbSql: ReturnType<typeof postgres>,
  userId: string
) {
  if (!userId) return;
  const custRows = await dbSql<Array<{ id: string }>>`
    select id from public.customers where profile_id = ${userId}
  `;
  const custIds = custRows.map((c) => c.id);

  if (custIds.length > 0) {
    const evRows = await dbSql<
      Array<{ storage_bucket: string; storage_path: string }>
    >`
      select re.storage_bucket, re.storage_path
      from public.return_evidence re
      join public.return_requests rr on rr.id = re.return_request_id
      where rr.customer_id = any(${custIds}::uuid[])
    `;

    if (
      evRows.length > 0 &&
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SECRET_KEY
    ) {
      const admin = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.SUPABASE_SECRET_KEY,
        { auth: { autoRefreshToken: false, persistSession: false } }
      );
      const byBucket = new Map<string, string[]>();
      for (const ev of evRows) {
        const list = byBucket.get(ev.storage_bucket) ?? [];
        list.push(ev.storage_path);
        byBucket.set(ev.storage_bucket, list);
      }
      for (const [bucket, paths] of byBucket.entries()) {
        await admin.storage.from(bucket).remove(paths);
      }
    }

    const invMoves = await dbSql<
      Array<{ variant_id: string; quantity_delta: number }>
    >`
      select im.variant_id, im.quantity_delta
      from public.inventory_movements im
      where im.actor_profile_id = ${userId}
    `;
    for (const m of invMoves) {
      if (m.quantity_delta < 0) {
        await dbSql`
          update public.inventory
          set quantity_on_hand = quantity_on_hand + ${Math.abs(m.quantity_delta)}
          where variant_id = ${m.variant_id}
        `;
      }
    }

    const returnRows = await dbSql<Array<{ id: string }>>`
      select id from public.return_requests where customer_id = any(${custIds}::uuid[])
    `;
    const retIds = returnRows.map((r) => r.id);

    if (retIds.length > 0) {
      for (const rid of retIds) {
        await dbSql`delete from public.notifications where action_href = ${`/merchant/returns/${rid}`}`;
      }
      await dbSql`
        delete from public.ai_tool_events
        where ai_session_id in (
          select id from public.ai_sessions where return_request_id = any(${retIds}::uuid[])
        )
      `;
      await dbSql`delete from public.ai_sessions where return_request_id = any(${retIds}::uuid[])`;
      await dbSql`delete from public.financial_events where return_request_id = any(${retIds}::uuid[])`;
      await dbSql`delete from public.exchange_orders where return_request_id = any(${retIds}::uuid[])`;
      await dbSql`delete from public.return_requests where id = any(${retIds}::uuid[])`;
    }

    const orderRows = await dbSql<Array<{ id: string }>>`
      select id from public.orders where customer_id = any(${custIds}::uuid[])
    `;
    const orderIds = orderRows.map((o) => o.id);
    if (orderIds.length > 0) {
      await dbSql`delete from public.financial_events where order_id = any(${orderIds}::uuid[])`;
      await dbSql`delete from public.orders where id = any(${orderIds}::uuid[])`;
    }

    await dbSql`delete from public.inventory_movements where actor_profile_id = ${userId}`;
    await dbSql`delete from public.audit_logs where actor_profile_id = ${userId}`;
    await dbSql`delete from public.customers where id = any(${custIds}::uuid[])`;
  }

  if (
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.SUPABASE_SECRET_KEY
  ) {
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SECRET_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );
    await admin.auth.admin.deleteUser(userId);
  }
}

test.describe("RetainOS E2E Stabilization & Runtime Workflows", () => {
  test.beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.SUPABASE_SECRET_KEY
    ) {
      return;
    }

    testSuiteStartedAtIso = new Date().toISOString();
    sql = postgres(process.env.DATABASE_URL, {
      prepare: false,
      max: 2,
      connect_timeout: 15,
    });

    const [merchantRow] = await sql<Array<{ id: string }>>`
      select id from public.merchants where slug = 'apexpulse' limit 1
    `;
    apexMerchantId = merchantRow?.id ?? "";
    if (apexMerchantId) {
      rootCauseSnapshot = await sql<typeof rootCauseSnapshot>`
        select id, source_mode, summary, recommended_action, evidence_digest_json
        from public.root_cause_findings
        where merchant_id = ${apexMerchantId}
      `;
    }

    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SECRET_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    const [{ data: u1, error: e1 }, { data: u2, error: e2 }] = await Promise.all([
      admin.auth.admin.createUser({
        email: disposableEmail,
        password: disposablePassword,
        email_confirm: true,
        user_metadata: { full_name: "E2E Disposable Shopper" },
      }),
      admin.auth.admin.createUser({
        email: disposableAiEmail,
        password: disposableAiPassword,
        email_confirm: true,
        user_metadata: { full_name: "E2E Mock Harness Shopper" },
      }),
    ]);

    if (e1 || !u1.user || e2 || !u2.user) {
      throw new Error(
        `Unable to provision disposable E2E user: ${e1?.message ?? e2?.message}`
      );
    }
    disposableUserId = u1.user.id;
    disposableAiUserId = u2.user.id;
  });

  test.afterAll(async () => {
    if (!sql) return;

    try {
      await cleanupDisposableProfile(sql, disposableUserId);
      await cleanupDisposableProfile(sql, disposableAiUserId);

      // Remove any isolated E2E mock sessions (e.g. merchant root-cause test) and restore deterministic snapshot
      if (apexMerchantId) {
        await sql`
          delete from public.ai_tool_events
          where ai_session_id in (
            select id from public.ai_sessions
            where merchant_id = ${apexMerchantId}
              and provider like 'mock:%'
              and created_at >= ${testSuiteStartedAtIso}::timestamptz
          )
        `;
        await sql`
          delete from public.ai_sessions
          where merchant_id = ${apexMerchantId}
            and provider like 'mock:%'
            and created_at >= ${testSuiteStartedAtIso}::timestamptz
        `;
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
      }
    } finally {
      await sql.end();
    }
  });

  test("marketing page, storefront catalog, and unauthenticated route guards behave properly", async ({
    page,
    request,
  }) => {
    const health = await request.get("/api/health");
    expect(health.ok()).toBe(true);
    const healthBody = await health.json();
    expect(healthBody.status).toBe("ok");
    expect(healthBody.database).toBe("connected");

    await page.goto("/");
    await expect(page.getByText("RetainOS").first()).toBeVisible();

    await page.goto("/store");
    await expect(page.getByText("PulseBuds Pro ANC")).toBeVisible();

    await page.goto("/merchant");
    await expect(page).toHaveURL(/\/login\?next=%2Fmerchant/);
  });

  test("disposable customer executes storefront checkout, troubleshooting save, evidence upload & merchant isolation check", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    test.skip(!disposableUserId, "Requires live Supabase env configuration");

    const browserErrors: string[] = [];
    page.on("pageerror", (err) =>
      browserErrors.push(`pageerror (${page.url()}): ${err.message}`)
    );
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        browserErrors.push(`console.error (${page.url()}): ${msg.text()}`);
      }
    });

    await page.goto("/login");
    await page.getByLabel("Email address").fill(disposableEmail);
    await page.getByLabel("Password").fill(disposablePassword);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL("**/account**");

    // Verify customer cannot access merchant workspace
    await page.goto("/merchant");
    await expect(page).toHaveURL(/\/account\?notice=merchant_access_required/);

    // Workflow 1: Checkout -> Return -> Troubleshooting -> Resolved
    await page.goto("/store", { waitUntil: "domcontentloaded" });
    const firstAdd = page.getByRole("button", { name: /^Add$/ }).first();
    await expect(firstAdd).toBeVisible();
    await expect(async () => {
      await firstAdd.click();
      await expect(page.getByRole("link", { name: /Cart/i })).toContainText(
        "1",
        { timeout: 1500 }
      );
    }).toPass({ timeout: 15_000 });
    expect(browserErrors).toEqual([]);

    await page.getByRole("link", { name: /Cart/i }).click();
    await page.waitForURL("**/cart**");
    await page.getByRole("link", { name: /Proceed to Simulated Checkout/i }).click();
    await page.waitForURL("**/checkout**");
    await page.getByRole("button", { name: /Place Simulated Order/i }).click();

    await page.waitForURL("**/account/orders/**");
    await page.getByRole("link", { name: /Start Return \/ Troubleshoot/i }).click();
    await page.waitForURL("**/returns/new**");

    await page.locator("#reason").selectOption("not_working");
    await page
      .locator("#customerNote")
      .fill("E2E check: Bluetooth drops intermittently during calls.");
    await page.getByRole("button", { name: /Continue to Resolution Workspace/i }).click();

    await page.waitForURL(/\/returns\/[0-9a-f-]{36}$/i, { timeout: 35_000 });
    await expect(page.getByText(/Guided Product Troubleshooting/i)).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole("button", { name: /Issue Resolved — Keep Product/i }).click();
    await expect(page.getByText(/Return marked resolved and closed/i)).toBeVisible({
      timeout: 15_000,
    });

    // Workflow 2: Second order -> Damaged return -> Private evidence upload
    await page.goto("/store", { waitUntil: "domcontentloaded" });
    const secondAdd = page.getByRole("button", { name: /^Add$/ }).nth(1);
    await expect(secondAdd).toBeVisible();
    await expect(async () => {
      await secondAdd.click();
      await expect(page.getByRole("link", { name: /Cart/i })).toContainText(
        "1",
        { timeout: 1500 }
      );
    }).toPass({ timeout: 15_000 });

    await page.getByRole("link", { name: /Cart/i }).click();
    await page.waitForURL("**/cart**");
    await page.getByRole("link", { name: /Proceed to Simulated Checkout/i }).click();
    await page.waitForURL("**/checkout**");
    await page.getByRole("button", { name: /Place Simulated Order/i }).click();

    await page.waitForURL("**/account/orders/**");
    await page.getByRole("link", { name: /Start Return \/ Troubleshoot/i }).click();
    await page.waitForURL("**/returns/new**");

    await page.locator("#reason").selectOption("damaged");
    await page
      .locator("#customerNote")
      .fill("E2E check: Cracked housing corner visible on arrival.");
    await page.getByRole("button", { name: /Continue to Resolution Workspace/i }).click();

    await page.waitForURL(/\/returns\/[0-9a-f-]{36}$/i, { timeout: 35_000 });
    await expect(
      page.getByText(/Photographic Evidence \(Private Storage\)/i)
    ).toBeVisible({ timeout: 20_000 });

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "e2e-damage-check.png",
      mimeType: "image/png",
      buffer: TINY_PNG_BUFFER,
    });
    await expect(page.getByText(/Evidence photo uploaded privately/i)).toBeVisible({
      timeout: 35_000,
    });
    await expect(page.getByText("e2e-damage-check.png", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByText(/Deterministic Intake|AI Vision Inspection/i)
    ).toBeVisible({ timeout: 15_000 });
  });

  test("merchant logs in and navigates operational dashboards", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email address").fill("merchant@apexpulse.demo");
    await page.getByLabel("Password").fill("RetainDemo!2026");
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL("**/merchant**");
    await expect(page.getByRole("heading", { name: "Operations Overview" })).toBeVisible();
    await expect(page.getByText("ApexPulse Gear").first()).toBeVisible();

    await page.goto("/merchant/returns");
    await expect(page.getByRole("heading", { name: "Returns Inbox" })).toBeVisible();

    await page.goto("/merchant/exchanges");
    await expect(
      page.getByRole("heading", { name: "Exchange Orders Management" })
    ).toBeVisible();

    await page.goto("/merchant/revenue");
    await expect(
      page.getByRole("heading", { name: "Revenue Recovery Ledger" })
    ).toBeVisible();

    await page.goto("/merchant/root-cause");
    await expect(
      page.getByRole("heading", { name: "Product Root Cause Radar" })
    ).toBeVisible();

    await page.goto("/merchant/catalog");
    await expect(
      page.getByRole("heading", { name: "Catalog & Inventory Control" })
    ).toBeVisible();

    await page.goto("/merchant/knowledge");
    await expect(
      page.getByRole("heading", { name: /Product Knowledge Base/i })
    ).toBeVisible();

    await page.goto("/merchant/settings");
    await expect(
      page.getByRole("heading", { name: /Merchant Account Settings/i })
    ).toBeVisible();

    await page.goto("/merchant/audit");
    await expect(
      page.getByRole("heading", {
        name: /Operational & Engine Telemetry Logs/i,
      })
    ).toBeVisible();
  });

  test("isolated mock AI harness drives full troubleshooting, exchange acceptance, health isolation, and merchant mock telemetry visibility", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    test.skip(
      !disposableAiUserId || !harnessSecret,
      "Requires live Supabase env configuration and Playwright harness secret"
    );

    const e2eOrigin = new URL(
      process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3005"
    ).origin;

    const customerContext = await browser.newContext();
    await customerContext.addCookies([
      {
        name: "retainos_e2e_harness",
        value: harnessSecret,
        url: e2eOrigin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const page = await customerContext.newPage();

    let healthBefore: {
      infrastructureReady: boolean;
      liveInferenceVerified: boolean;
      inferenceVerification: {
        anyProviderConfigured: boolean;
        recordedProviders: Array<Record<string, unknown>>;
      };
    };

    try {
      const healthRes = await page.request.get("/api/health");
      expect(healthRes.ok()).toBe(true);
      healthBefore = await healthRes.json();
      expect(healthBefore.infrastructureReady).toBe(true);
      if (!healthBefore.inferenceVerification.anyProviderConfigured) {
        expect(healthBefore.liveInferenceVerified).toBe(false);
      }

      await page.goto("/login");
      await page.getByLabel("Email address").fill(disposableAiEmail);
      await page.getByLabel("Password").fill(disposableAiPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL("**/account**");

      await page.goto("/store", { waitUntil: "domcontentloaded" });
      const pulseBudsAdd = page
        .locator('[data-product-slug="pulsebuds-pro-anc"]')
        .getByRole("button", { name: /^Add$/ });
      await expect(pulseBudsAdd).toBeVisible();
      await expect(async () => {
        await pulseBudsAdd.click();
        await expect(page.getByRole("link", { name: /Cart/i })).toContainText(
          "1",
          { timeout: 1500 }
        );
      }).toPass({ timeout: 15_000 });

      await page.getByRole("link", { name: /Cart/i }).click();
      await page.waitForURL("**/cart**");
      await page.getByRole("link", { name: /Proceed to Simulated Checkout/i }).click();
      await page.waitForURL("**/checkout**");
      await page.getByRole("button", { name: /Place Simulated Order/i }).click();

      await page.waitForURL("**/account/orders/**");
      await page.getByRole("link", { name: /Start Return \/ Troubleshoot/i }).click();
      await page.waitForURL("**/returns/new**");

      await page.locator("#reason").selectOption("not_working");
      await page
        .locator("#customerNote")
        .fill("E2E mock harness: left earbud not charging on gold pogo pins and Bluetooth drops.");
      await page.getByRole("button", { name: /Continue to Resolution Workspace/i }).click();

      await page.waitForURL(/\/returns\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
      await expect(
        page.getByText(/Mock Test Harness.*e2e-isolated-mock-v1/i)
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByText(/Inspect Contacts & Complete Reset/i)
      ).toBeVisible({ timeout: 10_000 });

      // Skip troubleshooting to inspect isolated mock exchange ranking + real DB acceptance
      await page
        .getByRole("button", { name: /Skip to Exchange \/ Refund/i })
        .click();
      await expect(
        page.getByRole("button", { name: /Confirm & Accept Exchange/i }).first()
      ).toBeVisible({ timeout: 15_000 });
      await page
        .getByRole("button", { name: /Confirm & Accept Exchange/i })
        .first()
        .click();
      await expect(
        page.getByText(/EXCHANGE_ACCEPTED|Exchange confirmed/i).first()
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await customerContext.close();
    }

    // Merchant session confirms mock telemetry separation on /merchant/audit and /merchant/root-cause
    const merchantContext = await browser.newContext();
    await merchantContext.addCookies([
      {
        name: "retainos_e2e_harness",
        value: harnessSecret,
        url: e2eOrigin,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    const merchantPage = await merchantContext.newPage();

    try {
      await merchantPage.goto("/login");
      await merchantPage.getByLabel("Email address").fill("merchant@apexpulse.demo");
      await merchantPage.getByLabel("Password").fill("RetainDemo!2026");
      await merchantPage.getByRole("button", { name: "Sign in" }).click();
      await merchantPage.waitForURL("**/merchant**");

      await merchantPage.goto("/merchant/audit");
      await expect(merchantPage.getByText("mock_test").first()).toBeVisible({
        timeout: 15_000,
      });
      await expect(merchantPage.getByText(/mock:google/i).first()).toBeVisible({
        timeout: 10_000,
      });

      await merchantPage.goto("/merchant/root-cause");
      await merchantPage
        .getByRole("button", { name: /Recompute SKU Intelligence/i })
        .click();
      await expect(
        merchantPage.getByText("Mock Test Hypothesis").first()
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        merchantPage.getByText(/Calculated DB Metrics:/i).first()
      ).toBeVisible();

      const healthAfterRes = await merchantPage.request.get("/api/health");
      expect(healthAfterRes.ok()).toBe(true);
      const healthAfter = await healthAfterRes.json();
      expect(healthAfter.liveInferenceVerified).toBe(healthBefore.liveInferenceVerified);
      expect(healthAfter.inferenceVerification.recordedProviders).toEqual(
        healthBefore.inferenceVerification.recordedProviders
      );
      expect(
        JSON.stringify(healthAfter.inferenceVerification.recordedProviders)
      ).not.toContain("mock:");
    } finally {
      await merchantContext.close();
    }
  });
});
