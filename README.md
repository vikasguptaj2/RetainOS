# RetainOS

**Autonomous Return-to-Exchange & Revenue Recovery Operating System for E-Commerce.**

RetainOS replaces dead-end refund forms with an auditable resolution layer: private visual evidence capture, guided product troubleshooting grounded in manuals/FAQs, margin-aware exchange recommendations, revenue recovery analytics, and SKU-level root cause intelligence.

## Tech Stack
- **Framework:** Next.js 16 (App Router, `cacheComponents`), React 19, TypeScript, Tailwind CSS v4
- **Database & Auth:** Supabase PostgreSQL (`pgvector` + FTS), Drizzle ORM + Drizzle Kit, Supabase Auth (`@supabase/ssr`), Private Supabase Storage (`return-evidence`)
- **Validation & Visualization:** Zod, Lucide React, Recharts, Vitest

## Application Surfaces
- **Marketing & Architecture (`/`)**: Problem statement, interactive architecture overview, and persona entrypoints.
- **Demo Storefront (`/store`, `/store/[slug]`, `/cart`, `/checkout`)**: Dual-tenant catalog (`ApexPulse Gear` & `NordicThread Studio`), persistent cart, and simulated checkout with transactional stock reservation.
- **Customer Portal (`/account`, `/account/orders`, `/returns`, `/returns/new`, `/returns/[returnId]`)**: Delivery simulation, return initiation, private evidence uploads, 3-step manual-grounded troubleshooting, margin-filtered exchange acceptance, and non-manipulative simulated refund option.
- **Merchant Operating Console (`/merchant`, `/merchant/returns`, `/merchant/revenue`, `/merchant/root-cause`, `/merchant/orders`, `/merchant/catalog`, `/merchant/knowledge`, `/merchant/policies`, `/merchant/audit`)**: Financial ledger analytics, evidence inspection, SKU defect radar, inventory & policy controls, and FTS knowledge publishing.

## Quick Start (Local Development)
1. Ensure `.env.local` is populated (see `.env.example` for required variables; AI API keys are optional — deterministic engines power Phases 1–7 out of the box).
2. Install dependencies:
   ```powershell
   pnpm install
   ```
3. Generate and apply database migrations:
   ```powershell
   pnpm db:generate
   pnpm db:migrate
   ```
   *(Apply `db/sql/0002_storage_policies.sql` once in the Supabase Dashboard SQL Editor for direct `storage.objects` RLS.)*
4. Seed demo merchants, products, knowledge base, and scenarios:
   ```powershell
   pnpm db:seed
   ```
5. Verify types, lint, tests, and production build:
   ```powershell
   pnpm typecheck; pnpm lint; pnpm test; pnpm build
   ```
6. Start the development server:
   ```powershell
   pnpm dev
   ```

## Documentation
- [Architecture](docs/architecture.md)
- [Database Design](docs/database.md)
- [Security](docs/security.md)
- [Implementation Plan](docs/implementation-plan.md)
- [Progress Log](docs/progress.md)
- [Demo & Scenarios Guide](docs/demo-guide.md)
