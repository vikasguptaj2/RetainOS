# RetainOS — Vercel Deployment & Production Checklist

## 1. Vercel Project Configuration
- **Root Directory:** Leave Vercel Root Directory at repository root (`./`, where `package.json`, `app/`, and `vercel.json` reside; `vercel.json` configures `framework: "nextjs"` and `maxDuration: 45` on `app/**/*.tsx` and `app/api/**/*.ts`).
- **Build & Install Commands:** Standard `pnpm install --frozen-lockfile` and `pnpm build` (`next build`).
- **Function Execution Limits:** Server Actions and AI API routes run under `maxDuration = 45` seconds (`AI_REQUEST_TIMEOUT_MS=30000` provides an overall deadline across provider attempts and retries so AI calls finish cleanly within serverless bounds).

## 2. Database Connection Pooling (Supabase Supavisor + Drizzle)
- `DATABASE_URL`: Use the Supabase **Transaction Pooler URL** (port `6543`, `?pgbouncer=true`) in Vercel Production & Preview environments (`db/index.ts` enforces `prepare: false`, `max: 3` per serverless worker on Vercel, and `max_lifetime: 1800`).
- `DIRECT_URL`: Use the direct Postgres URL (port `5432`) strictly for CI / manual `pnpm db:migrate` commands — never run migrations from Vercel runtime routes.
- Preserve existing 36 RLS-enabled tables and applied migrations (`drizzle/0000_init_schema.sql`, `drizzle/0001_rls_and_triggers.sql`, `drizzle/0002_p0_hardening.sql`).

## 3. Authentication Redirects & Demo Account Isolation
- Set `NEXT_PUBLIC_APP_URL` to your production HTTPS domain (for example, `https://retainos.vercel.app`).
- Add your production and Vercel Preview callback URLs to **Supabase Auth -> URL Configuration -> Redirect URLs**:
  - `https://your-production-domain.com/auth/callback`
  - `https://your-production-domain.com/auth/confirm`
  - `https://*-your-vercel-team.vercel.app/auth/callback`
- `lib/auth/origin.ts` validates forwarded host headers strictly against `NEXT_PUBLIC_APP_URL`, `VERCEL_URL`, `VERCEL_BRANCH_URL`, and `VERCEL_PROJECT_PRODUCTION_URL`.
- **Keep `NEXT_PUBLIC_ENABLE_DEMO_ACCOUNTS=false` in production** so quick-fill demo login cards remain hidden. Customer queries scope strictly by verified Supabase Auth user ID and tenant customer links.

## 4. Credential Rotation Before Public Launch
Before making any deployment public or inviting external users, rotate any secrets ever stored in local or shared environments:
1. Rotate `SUPABASE_SECRET_KEY` and Postgres database password inside Supabase Project Settings, updating Vercel `DATABASE_URL`, `DIRECT_URL`, and `SUPABASE_SECRET_KEY`.
2. Rotate all active LLM / embedding API keys (`GOOGLE_GENERATIVE_AI_API_KEY`, `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`) and set the fresh values only in Vercel Environment Variables.
3. Enable Supabase Auth leaked-password protection (`auth_leaked_password_protection`) in the Supabase dashboard.

## 5. Post-Deploy Verification
1. `GET https://your-domain/api/health` — confirms `status: "ok"`, `database: "connected"`, configured provider presence, and embedding configuration.
2. Sign in as a merchant admin and hit `GET https://your-domain/api/health?probe=1` — verifies each configured provider independently + 1536d embedding readiness (protected by active merchant session + rate limit in production).
3. Open `/merchant/knowledge` -> click **Sync Embeddings** if deploying after changing embedding models so all published chunks have compatible `embedding_model` and `1536` dimensions.
