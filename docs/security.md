# RetainOS Security Architecture

## Authentication & Role Isolation
- Identity is managed by Supabase Auth (`@supabase/ssr` cookie sessions verified server-side via `supabase.auth.getUser()`).
- Signup triggers (`private.handle_new_user`) strictly default every new user to `default_role = 'customer'`, ignoring any role field inside `raw_user_meta_data`.
- Merchant privileges come exclusively from verified rows in `merchant_members` (`is_active = true`).
- `proxy.ts` redirects unauthenticated requests away from `/account`, `/returns`, `/checkout`, and `/merchant`. Full authorization runs in `lib/auth/guards.ts` on every page, Server Action, and Route Handler.

## Row-Level Security (RLS)
- RLS is enabled on all `36` public tables (`enableRLS()`).
- Helper predicates (`private.is_merchant_member`, `private.is_merchant_admin`, `private.is_customer_owner`, `private.is_return_owner`, `private.can_access_evidence_object`) live in the non-exposed `private` schema, pin `set search_path = ''`, and evaluate `(select auth.uid())` inside `SELECT` wrappers for query plan caching.
- Sensitive merchant-only tables (`product_variants` with `cost_cents`, `exchange_offers` with projected margins, `financial_events`, `audit_logs`, `root_cause_findings`, `ai_sessions`, `ai_tool_events`, `evidence_assessments`) restrict PostgREST reads to verified `merchant_members`. Storefront & customer views consume sanitized server DTOs only.

## Private Storage (`return-evidence`)
- Bucket is private (`public: false`, 50 MB bucket cap, JPEG/PNG/WebP allowlist).
- Application enforces a 10 MB per-file limit, magic-byte inspection (`detectImageMimeFromBytes`), scoped path naming (`merchantId/customerId/returnRequestId/evidenceId.ext`), and short-lived signed URL redirects via `/api/evidence/[evidenceId]`.
- Storage policies (`db/sql/0002_storage_policies.sql`) restrict object reads/writes to the owning customer or active members of that merchant tenant and should be applied in Supabase Dashboard SQL Editor (`storage.objects` is owned by `supabase_storage_admin`).
