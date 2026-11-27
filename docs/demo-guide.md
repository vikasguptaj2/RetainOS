# RetainOS — Hackathon Demo & Verification Guide

## Demo Credentials
All seeded accounts share the demo password **`RetainDemo!2026`** (seeded idempotently via `pnpm db:seed`):

| Persona | Email | Tenant / Role | Primary Scenarios |
|---|---|---|---|
| **Alex Mercer** | `alex.customer@retainos.demo` | ApexPulse Customer | Scenarios A, B, C, D |
| **Maya Lin** | `maya.customer@retainos.demo` | ApexPulse Customer | Multi-customer isolation & Scenario E SKU returns |
| **Liam Lindholm** | `liam.nordic@retainos.demo` | NordicThread Customer | Apparel size/fit exchange demo |
| **ApexPulse Admin** | `merchant@apexpulse.demo` | `ApexPulse Gear` (`merchant_admin`) | Merchant overview, Inbox, Revenue, Root Cause, Catalog, Policies |
| **NordicThread Admin** | `merchant@nordicthread.demo` | `NordicThread Studio` (`merchant_admin`) | Multi-tenant isolation verification |

> **First-Time Storage RLS Note:** Ensure `db/sql/0002_storage_policies.sql` has been applied once inside the Supabase Dashboard SQL Editor so direct client storage policy checks align with `return-evidence` private bucket rules (server route `/api/evidence/upload` also validates magic bytes, file size, and ownership server-side).

---

## Core Walkthrough Scenarios

### Scenario A — Guided Product Troubleshooting Save (Avoided Return)
1. Log in as **`alex.customer@retainos.demo`** at `/login`.
2. Open **`/returns`** and inspect the seeded `TROUBLESHOOTING` return (or open a delivered **ApexPulse PulseBuds Pro** order at `/account/orders` -> click **Start Return / Exchange** and select reason `not_working` with note `"Left earbud drains fast and Bluetooth keeps dropping"`).
3. On `/returns/[returnId]`, click **Get Next Troubleshooting Check** (retrieves real PostgreSQL FTS steps from `knowledge_chunks` for PulseBuds Pro).
4. Click **Issue Resolved — Keep Item**.
5. **Expected Result:** Status transitions cleanly to `RESOLVED`, an `estimated_avoided_cost` event is written to `financial_events`, and `/merchant` increments **Troubleshooting Save Rate** and **Est. Avoided Return Cost**.

### Scenario B — Compatibility Return to Margin-Aware Profitable Exchange
1. As **`alex.customer@retainos.demo`**, shop on **`/store`** or start a return on delivered **VoltCore 65W GaN Charger** (`reason: compatibility` / note `"Need higher wattage 100W charger for MacBook Pro"`).
2. View exchange offers on `/returns/[returnId]` (ranked replacement SKUs filtered by live stock and `minExchangeMarginBps`).
3. Click **Accept This Exchange**.
4. **Expected Result:** Status becomes `EXCHANGE_ACCEPTED`, replacement variant stock decreases transactionally (`quantityReserved` / `quantityOnHand`), an `exchange_orders` record is created, and `/merchant/revenue` logs **Retained Exchange Revenue** + **Projected Exchange Margin**.

### Scenario C — Private Photo Evidence Upload & Manual Review Escalation
1. Start a return for a damaged item (`reason: damaged`, e.g., FlexFrame Stand or AeroMesh item) — the workflow automatically enters `EVIDENCE_COLLECTION`.
2. On `/returns/[returnId]`, upload a real PNG/JPEG/WebP image under 10 MB.
   - Server validates magic bytes, stores the image privately in Supabase Storage (`return-evidence`), records metadata in `return_evidence`, and sets status to `MANUAL_REVIEW` for damage claims.
3. Log in as **`merchant@apexpulse.demo`** -> open **`/merchant/returns`** -> click **Review** on that return.
4. **Expected Result:** The merchant sees the private image loaded via `/api/evidence/[evidenceId]` signed redirect, item retail vs. COGS breakdown, assessment notes, and can apply **Approve Exchange**, **Approve Simulated Refund**, **Request More Evidence**, or **Reject Per Policy** with an audit note.

### Scenario D — Non-Manipulative Customer Refund Flow
1. On any active return in `TROUBLESHOOTING` or `EXCHANGE_OFFERED`, click **Skip to Exchanges / Refund** (if troubleshooting) and choose **Request Simulated Refund Instead**.
2. **Expected Result:** Status moves cleanly to `REFUND_REQUESTED`, simulated refund calculation waives restocking fees for `damaged`/`defective`/`wrong_item` reasons, and no manipulative dark patterns prevent the customer from requesting a refund.

### Scenario E — SKU Root Cause Radar & Negative Review Alignment
1. Log in as **`merchant@apexpulse.demo`** and navigate to **`/merchant/root-cause`**.
2. Click **Recompute SKU Intelligence**.
3. **Expected Result:** High-return SKUs (`>= 2` returns or `>= 20%` return rate) such as **PulseBuds Pro ANC** / **AeroMesh** / **VoltCore** surface with severity badges, exact `returnCount / orderCount` basis-point rates, corroborating low-rating `product_reviews` sentiment count, and actionable QA/merchandising recommendations. Toggle status between `open`, `investigating`, `mitigated`, and `dismissed`.
