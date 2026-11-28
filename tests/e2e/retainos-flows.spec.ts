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
let disposableUserId = "";
let sql: ReturnType<typeof postgres> | null = null;

test.describe("RetainOS E2E Stabilization & Runtime Workflows", () => {
  test.beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !process.env.NEXT_PUBLIC_SUPABASE_URL ||
      !process.env.SUPABASE_SECRET_KEY
    ) {
      return;
    }

    sql = postgres(process.env.DATABASE_URL, {
      prepare: false,
      max: 2,
      connect_timeout: 15,
    });

    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SECRET_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    const { data, error } = await admin.auth.admin.createUser({
      email: disposableEmail,
      password: disposablePassword,
      email_confirm: true,
      user_metadata: { full_name: "E2E Disposable Shopper" },
    });

    if (error || !data.user) {
      throw new Error(`Unable to provision disposable E2E user: ${error?.message}`);
    }
    disposableUserId = data.user.id;
  });

  test.afterAll(async () => {
    if (!sql || !disposableUserId) {
      if (sql) await sql.end();
      return;
    }

    try {
      const custRows = await sql<Array<{ id: string }>>`
        select id from public.customers where profile_id = ${disposableUserId}
      `;
      const custIds = custRows.map((c) => c.id);

      if (custIds.length > 0) {
        // Delete any uploaded storage blobs created by this E2E run
        const evRows = await sql<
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

        // Restore exact inventory quantities consumed by disposable E2E orders & exchanges
        const invMoves = await sql<
          Array<{ variant_id: string; quantity_delta: number }>
        >`
          select im.variant_id, im.quantity_delta
          from public.inventory_movements im
          where im.actor_profile_id = ${disposableUserId}
        `;
        for (const m of invMoves) {
          if (m.quantity_delta < 0) {
            await sql`
              update public.inventory
              set quantity_on_hand = quantity_on_hand + ${Math.abs(m.quantity_delta)}
              where variant_id = ${m.variant_id}
            `;
          }
        }

        const returnRows = await sql<Array<{ id: string }>>`
          select id from public.return_requests where customer_id = any(${custIds}::uuid[])
        `;
        const retIds = returnRows.map((r) => r.id);

        if (retIds.length > 0) {
          for (const rid of retIds) {
            await sql`delete from public.notifications where action_href = ${`/merchant/returns/${rid}`}`;
          }
          await sql`
            delete from public.ai_tool_events
            where ai_session_id in (
              select id from public.ai_sessions where return_request_id = any(${retIds}::uuid[])
            )
          `;
          await sql`delete from public.ai_sessions where return_request_id = any(${retIds}::uuid[])`;
          await sql`delete from public.financial_events where return_request_id = any(${retIds}::uuid[])`;
          await sql`delete from public.exchange_orders where return_request_id = any(${retIds}::uuid[])`;
          await sql`delete from public.return_requests where id = any(${retIds}::uuid[])`;
        }

        const orderRows = await sql<Array<{ id: string }>>`
          select id from public.orders where customer_id = any(${custIds}::uuid[])
        `;
        const orderIds = orderRows.map((o) => o.id);
        if (orderIds.length > 0) {
          await sql`delete from public.financial_events where order_id = any(${orderIds}::uuid[])`;
          await sql`delete from public.orders where id = any(${orderIds}::uuid[])`;
        }

        await sql`delete from public.inventory_movements where actor_profile_id = ${disposableUserId}`;
        await sql`delete from public.audit_logs where actor_profile_id = ${disposableUserId}`;
        await sql`delete from public.customers where id = any(${custIds}::uuid[])`;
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
        await admin.auth.admin.deleteUser(disposableUserId);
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
    test.setTimeout(90_000);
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

    await page.waitForURL(/\/returns\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
    await expect(page.getByText(/Guided Product Troubleshooting/i)).toBeVisible({
      timeout: 15_000,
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

    await page.waitForURL(/\/returns\/[0-9a-f-]{36}$/i, { timeout: 20_000 });
    await expect(
      page.getByText(/Photographic Evidence \(Private Storage\)/i)
    ).toBeVisible({ timeout: 15_000 });

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: "e2e-damage-check.png",
      mimeType: "image/png",
      buffer: TINY_PNG_BUFFER,
    });
    await expect(page.getByText(/Evidence photo uploaded privately/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("e2e-damage-check.png", { exact: true })).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByText(/Deterministic Intake|AI Vision Inspection/i)
    ).toBeVisible({ timeout: 10_000 });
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
});
