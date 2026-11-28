# RetainOS Architecture

## Architectural Style
RetainOS is implemented as a **modular monolith** inside `retain/` using Next.js 16 App Router, React 19, Drizzle ORM, and Supabase (PostgreSQL + pgvector + Auth + Private Storage).

## Directory Map
- `app/` — Route groups for Marketing (`(marketing)`), Auth (`(auth)`, `auth/`), Demo Storefront (`(storefront)`), Customer Portal (`(customer)`), Merchant Console (`(merchant)`), and JSON APIs (`api/`).
- `features/` — Domain modules encapsulating business rules, deterministic engines, and DB orchestration (`authentication`, `merchants`, `customers`, `catalog`, `inventory`, `orders`, `returns`, `evidence`, `troubleshooting`, `exchanges`, `revenue-recovery`, `analytics`, `knowledge-base` with pure normalization/Markdown chunking and full document CRUD lifecycle).
- `db/` — Drizzle schema (`db/schema/`), Postgres.js client (`db/index.ts`), custom SQL (`db/sql/`), query helpers (`db/queries/`), and idempotent seed (`db/seed/`).
- `lib/` — Cross-cutting infrastructure (`env/` including isolated local E2E test harness `test-harness.ts`, `supabase/`, `auth/`, `validation/`, `security/`, `utils/`).
- `ai/` — Vercel AI SDK v7 provider-independent execution layer (`ai/providers/`), canonical `(provider::modelId, dimensions)` vector indexing & hybrid RRF retrieval (`ai/retrieval/`), Zod-validated non-mutating read tools (`ai/tools/`), injection-hardened prompts (`ai/prompts/`), redacted session/tool telemetry (`ai/orchestration/`), evaluation scenarios (`ai/evaluation/`), and four intelligence engines (`ai/engines/`).
- `components/` — Reusable UI primitives (`ui/`), shared navigation/states (`shared/`), and feature surfaces (`storefront/`, `customer/`, `merchant/`, `charts/`).

## Next.js 16 Runtime & Caching Model
- `next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`.
- Request-scoped reads (`cookies()`, Supabase Auth session verification, user-scoped DB queries) execute inside `<Suspense>` boundaries so static shells prerender cleanly without dynamic route errors.
- `proxy.ts` performs fast session cookie refresh via `@supabase/ssr` and optimistic route guards. Real authorization and tenant isolation are enforced inside the server Data Access Layer (`lib/auth/`).

## Trust Boundaries
1. **Browser → Server Actions / Route Handlers**: All payloads are validated with Zod (`lib/validation/`). Client-supplied prices, costs, roles, and tenant IDs are ignored.
2. **Server DAL → PostgreSQL**: Server-side Drizzle queries bypass Supabase RLS by using the direct Postgres connection; therefore, every service function requires verified `viewer` / `customerId` / `merchantId` parameters from `lib/auth/guards.ts`.
3. **Browser ↔ Supabase Storage (`return-evidence`)**: Private bucket only (`public: false`). Uploads validate MIME type, file size (`10 MB` app limit), magic bytes, and ownership before generating scoped paths (`merchant-id/customer-id/return-id/evidence-id.ext`) and short-lived signed URLs.
