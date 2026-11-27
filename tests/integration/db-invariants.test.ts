import { existsSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  config({ path: envLocalPath });
}

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)(
  "Live Supabase PostgreSQL Schema, RLS, Inventory & FTS Invariants",
  () => {
    let sql: ReturnType<typeof postgres>;

    beforeAll(() => {
      sql = postgres(databaseUrl!, {
        prepare: false,
        max: 1,
        connect_timeout: 15,
      });
    });

    afterAll(async () => {
      if (sql) {
        await sql.end();
      }
    });

    it("enables Row-Level Security on all 36 public tables", async () => {
      const rows = await sql<
        Array<{ tablename: string; rowsecurity: boolean }>
      >`
        select tablename, rowsecurity
        from pg_tables
        where schemaname = 'public'
        order by tablename
      `;

      expect(rows.length).toBeGreaterThanOrEqual(36);
      const disabled = rows.filter((r) => !r.rowsecurity);
      expect(disabled).toEqual([]);
    });

    it("populates weighted tsvector columns on all published knowledge chunks", async () => {
      const [stats] = await sql<
        Array<{ total: number; populated: number }>
      >`
        select
          count(*)::int as total,
          count(search_vector)::int as populated
        from public.knowledge_chunks
      `;

      expect(stats.total).toBeGreaterThanOrEqual(10);
      expect(stats.populated).toBe(stats.total);
    });

    it("enforces inventory consistency (0 <= reserved <= on_hand) across all variants", async () => {
      const violations = await sql<Array<{ id: string }>>`
        select id
        from public.inventory
        where quantity_on_hand < 0
           or quantity_reserved < 0
           or quantity_reserved > quantity_on_hand
      `;

      expect(violations).toEqual([]);
    });

    it("seeds ApexPulse Gear and NordicThread Studio with active default policies and catalogs", async () => {
      const merchantRows = await sql<
        Array<{ slug: string; policy_count: number; product_count: number }>
      >`
        select
          m.slug,
          (select count(*)::int from public.return_policies rp where rp.merchant_id = m.id and rp.is_default = true) as policy_count,
          (select count(*)::int from public.products p where p.merchant_id = m.id and p.is_active = true) as product_count
        from public.merchants m
        where m.slug in ('apexpulse', 'nordicthread')
        order by m.slug
      `;

      expect(merchantRows).toHaveLength(2);
      const totalProducts = merchantRows.reduce(
        (sum, m) => sum + m.product_count,
        0
      );
      expect(totalProducts).toBeGreaterThanOrEqual(20);
      for (const m of merchantRows) {
        expect(m.policy_count).toBe(1);
        expect(m.product_count).toBeGreaterThanOrEqual(4);
      }
    });

    it("keeps return-evidence storage bucket strictly private", async () => {
      const [bucket] = await sql<
        Array<{ id: string; public: boolean }>
      >`
        select id, public
        from storage.buckets
        where id = 'return-evidence'
        limit 1
      `;

      expect(bucket).toBeDefined();
      expect(bucket.public).toBe(false);
    });
  }
);
