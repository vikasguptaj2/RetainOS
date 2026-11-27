<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# RetainOS — Persistent Engineering & Handover Instructions

## Project Overview
RetainOS is an Autonomous Return-to-Exchange and Revenue Recovery Operating System built as a modular monolith in Next.js 16 (`retain/`).

## Critical Architecture & Stack Rules
1. **Directory Structure (Adapted to Next.js root `app/`)**:
   - Routing lives in `app/` (`(marketing)`, `(auth)`, `(storefront)`, `(customer)`, `(merchant)`, `api/`, `auth/`). Do NOT create a competing `src/app/` directory while `app/` exists at root.
   - Request proxy lives at `proxy.ts` (Next.js 16 replaces `middleware.ts` with `proxy.ts`).
   - Shared modules live at root: `db/`, `features/`, `components/`, `lib/`, `ai/`, `hooks/`, `types/`, `tests/`, `docs/`. Path alias `@/*` maps to `./*`.
2. **Next.js 16 `cacheComponents: true` & `partialPrefetching: true`**:
   - Reading `cookies()`, `headers()`, `searchParams`, or uncached DB data outside `<Suspense>` causes build errors (`blocking-prerender-dynamic`). Wrap dynamic authenticated trees in `<Suspense>` boundaries.
   - Do not use `export const runtime = ...` in routes when `cacheComponents` is enabled.
3. **Database & Migrations**:
   - Drizzle ORM (`db/schema/*`) + version-controlled migrations (`drizzle/`) are the single source of truth.
   - `drizzle.config.ts` uses `DIRECT_URL` (loaded from `.env.local`) and `entities: { roles: { provider: 'supabase' } }`.
   - `db/index.ts` uses `DATABASE_URL` with `prepare: false` for Supavisor/PgBouncer transaction pooler compatibility.
   - Custom Postgres features (private RLS helpers, RLS policies, `auth.users` trigger, weighted `tsvector` triggers, and `storage.objects` policies) live in `db/sql/`.
   - **Important**: Direct Postgres connections (`postgres` role via Drizzle) bypass RLS. Every server query, Server Action, and Route Handler MUST verify authentication, resource ownership, and `merchantId` tenant membership explicitly via `lib/auth/guards.ts`.
4. **Money & Financial Integrity**:
   - Store and calculate all monetary values in integer minor units (`*Cents`) and rates in basis points (`*Bps`, where `10000 = 100%`). Never use floating-point arithmetic for currency or margin checks.
   - Clearly distinguish simulated payments/refunds (`isSimulated: true`) and estimated avoided return costs (`isEstimated: true`).
5. **Security & Privacy**:
   - Never expose `costCents`, `unitCostCents`, `projectedMarginCents`, `projectedMarginBps`, `SUPABASE_SECRET_KEY`, or `DATABASE_URL` to Client Components or customer DTOs.
   - Never trust browser-supplied `userId`, `merchantId`, `role`, or item prices. Derive from verified Supabase Auth session (`getUser()`) and DB records.
   - Preserve `.env.local` and `pnpm-workspace.yaml` overrides (`@esbuild-kit/core-utils>esbuild: 0.25.12`).
6. **AI Integration Deferral**:
   - Core commerce, return state machine, private evidence upload, keyword FTS troubleshooting, margin-aware exchange engine, and merchant analytics MUST operate deterministically without AI API keys.
   - Seed scripts use `pnpm db:seed` (`tsx --conditions=react-server db/seed/run.ts`).

## Key Verification Commands
- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- `pnpm db:generate`
- `pnpm db:migrate`
- `pnpm db:seed`
- `pnpm build`
