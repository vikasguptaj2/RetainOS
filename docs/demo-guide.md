# RetainOS — Hackathon Demo & Verification Guide

## Demo Credentials
All seeded accounts share the demo password **`RetainDemo!2026`** (seeded idempotently via `pnpm db:seed`):

| Persona | Email | Tenant / Role | Primary Scenarios |
|---|---|---|---|
| **Alex Rivera** | `alex.customer@retainos.demo` | ApexPulse Customer | Scenarios A, B, C, D |
| **Maya Chen** | `maya.customer@retainos.demo` | ApexPulse Customer | Multi-customer isolation & Scenario E SKU returns |
| **Liam Lindholm** | `liam.nordic@retainos.demo` | NordicThread Customer | Apparel size/fit exchange demo |
| **Jordan Vance** | `merchant@apexpulse.demo` | `ApexPulse Gear` (`merchant_admin`) | Merchant overview, Inbox, Exchanges, Revenue, Root Cause, Catalog, Settings, Audit |
| **Freja Lindqvist** | `merchant@nordicthread.demo` | `NordicThread Studio` (`merchant_admin`) | Multi-tenant isolation verification |

> **Demo Quick-Fill & Storage RLS Note:** Quick-fill account cards on `/login` show automatically in local dev (`NODE_ENV !== "production"`) and require `NEXT_PUBLIC_ENABLE_DEMO_ACCOUNTS=true` in production builds. Ensure `db/sql/0002_storage_policies.sql` and `drizzle/0002_p0_hardening.sql` are applied on Supabase.

---

## Core Walkthrough Scenarios

### Scenario A — Guided Product Troubleshooting Save (Avoided Return)
1. Log in as **`alex.customer@retainos.demo`** at `/login`.
2. Open **`/returns`** and inspect an active `TROUBLESHOOTING` return (or open a delivered order at `/account/orders`, click **Start Return / Troubleshoot**, and select reason `not_working`).
3. On `/returns/[returnId]`, review **Guided Product Troubleshooting** steps (retrieved via PostgreSQL FTS scoped to the target SKU or merchant-shared docs) and optionally click **Try Another Step**.
4. Click **Issue Resolved — Keep Product**.
5. **Expected Result:** Status transitions cleanly to `RESOLVED`, an `estimated_avoided_cost` event is written to `financial_events`, and `/merchant` increments **Troubleshooting Save Rate** and **Est. Avoided Return Cost**.

### Scenario B — Compatibility Return to Margin-Aware Profitable Exchange
1. As **`alex.customer@retainos.demo`**, start a return on a delivered item (e.g., `compatibility` / `size_fit`).
2. On `/returns/[returnId]`, inspect **Compatible Instant Exchange Options** (or click **Find Replacements** to evaluate in-stock variants respecting `minExchangeMarginBps`).
3. Click **Confirm & Accept Exchange**.
4. **Expected Result:** Status moves to `EXCHANGE_ACCEPTED`, replacement variant stock decreases transactionally, an `exchange_orders` record is created, and `/merchant/revenue` logs retained exchange revenue and projected margin.

### Scenario C — Private Photo Evidence Upload & Manual Review Escalation
1. Start a return for a damaged item (`reason: damaged`) — the workflow creates the return and collects private evidence.
2. On `/returns/[returnId]` under **Photographic Evidence (Private Storage)**, upload a real PNG/JPEG/WebP image.
   - Client compresses images over 500 KB cleanly; server enforces the 4 MB serverless upload ceiling, checks magic bytes, stores privately in `return-evidence`, records an honest `unverified_pending_inspection` assessment, and cleans up orphaned Storage blobs on DB error.
3. Log in as **`merchant@apexpulse.demo`** -> open **`/merchant/returns`** -> inspect that return.
4. **Expected Result:** The merchant sees the private image via signed `/api/evidence/[evidenceId]` redirect, margin/COGS breakdown, assessment notes, and manual decision controls.

### Scenario D — Non-Manipulative Customer Refund Flow
1. On an active return in `TROUBLESHOOTING`, click **Skip to Exchange / Refund**, then submit **Continue with Eligible Refund** under **Prefer a Legitimate Policy Refund?**.
2. **Expected Result:** Status moves cleanly to `REFUND_REQUESTED` (or simulated refund completion when no manual review applies), mutually exclusive with any exchange order on the same return.

### Scenario E — SKU Root Cause Radar & Negative Review Alignment
1. Log in as **`merchant@apexpulse.demo`** and navigate to **`/merchant/root-cause`**.
2. Click **Recompute SKU Intelligence**.
3. **Expected Result:** High-return SKUs (`>= 2` returns or `>= 20%` return rate) such as **PulseBuds Pro ANC** / **AeroMesh** / **VoltCore** surface with severity badges, exact `returnCount / orderCount` basis-point rates, corroborating low-rating `product_reviews` sentiment count, and actionable QA/merchandising recommendations. Toggle status between `open`, `investigating`, `mitigated`, and `dismissed`.
