# RetainOS Security Architecture

## Authentication & Role Isolation
- Identity is managed by Supabase Auth (`@supabase/ssr` cookie sessions verified server-side via `supabase.auth.getUser()`).
- `createSupabaseServerClient()` awaits `connection()` before reading cookies so runtime App Shell prerendering never runs session checks outside an incoming request.
- Signup triggers (`private.handle_new_user`) strictly default every new user to `default_role = 'customer'`, ignoring any role field inside `raw_user_meta_data`.
- Merchant privileges come exclusively from verified rows in `merchant_members` (`is_active = true`).
- `proxy.ts` redirects unauthenticated requests away from `/account`, `/returns`, `/checkout`, and `/merchant`. Full authorization runs in `lib/auth/guards.ts` on every page, Server Action, and Route Handler.
- Quick-fill demo credentials on `/login` are hidden in production (`NODE_ENV === "production"`) unless explicitly enabled via `NEXT_PUBLIC_ENABLE_DEMO_ACCOUNTS="true"`.

## Transactional Integrity & Concurrency Guards
- All checkout, return initiation, troubleshooting submission, exchange acceptance, refund request, and merchant decision mutations acquire `SELECT ... FOR UPDATE` row locks inside PostgreSQL transactions and enforce tenant-scoped `(merchant_id, customer_id, idempotency_key)` uniqueness.
- Exchange acceptance (`acceptExchangeOfferAtomic`) and refund requests (`requestReturnRefundAtomic`) enforce strict mutual exclusion backed by partial unique indexes in `drizzle/0002_p0_hardening.sql`.
- Return initiation and merchant decision workflows verify customer order ownership, remaining returnable quantity, variant activity, and server-side price/margin invariants before mutating stock or ledger events.

## Row-Level Security (RLS)
- RLS is enabled on all `36` public tables (`enableRLS()`).
- Helper predicates (`private.is_merchant_member`, `private.is_merchant_admin`, `private.is_customer_owner`, `private.is_return_owner`, `private.can_access_evidence_object`) live in the non-exposed `private` schema, pin `set search_path = ''`, and evaluate `(select auth.uid())` inside `SELECT` wrappers for query plan caching.
- Sensitive merchant-only tables (`product_variants` with `cost_cents`, `exchange_offers` with projected margins, `financial_events`, `audit_logs`, `root_cause_findings`, `ai_sessions`, `ai_tool_events`, `evidence_assessments`) restrict PostgREST reads to verified `merchant_members`. Storefront & customer views consume sanitized server DTOs only.

## Private Storage (`return-evidence`)
- Bucket is private (`public: false`, 50 MB bucket cap, JPEG/PNG/WebP allowlist).
- Application enforces a 10 MB per-file validation threshold alongside a 4 MB serverless request ceiling in `/api/evidence/upload` (paired with client-side WebP compression above 500 KB), magic-byte inspection (`detectImageMimeFromBytes`), scoped path naming (`merchantId/customerId/returnRequestId/evidenceId.ext`), Storage object rollback if database persistence fails, and short-lived signed URL redirects via `/api/evidence/[evidenceId]` (plus server-only `getAuthorizedEvidenceBytes` for future Vision AI inspection).
- Storage policies (`db/sql/0002_storage_policies.sql`) restrict object reads/writes to the owning customer or active members of that merchant tenant and should be applied in Supabase Dashboard SQL Editor (`storage.objects` is owned by `supabase_storage_admin`).

## AI Guardrails & Authority Boundaries (P1)
- Untrusted customer statements, image captions, reviews, and retrieved chunks are wrapped in `<untrusted_context>` delimiters (`ai/prompts/system.ts`) before model calls.
- Financial authority stays strictly in deterministic server code (`features/exchanges/margin-calculator.ts`): any AI-proposed exchange variant outside the server-vetted pool is rejected, COGS/margins (`costCents`, `projectedMarginBps`) are stripped from customer DTOs and prompt contexts, and explicit customer confirmation is required to execute swaps or refunds.
- AI Vision evidence assessments cannot clear high-value/uncertain manual review thresholds or auto-reject returns; uploaded private evidence blobs stay intact even if AI inference fails.
- All AI tool executors (`ai/tools/executors.ts`) enforce verified `merchantId`/`customerId` scoping and record redacted summaries cleanly into `ai_tool_events`.
