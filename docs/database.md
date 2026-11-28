# RetainOS Database Design

## Source of Truth
- Schema modules live in `db/schema/` and are compiled by Drizzle Kit (`drizzle.config.ts`) into `drizzle/`.
- `DIRECT_URL` is used exclusively by Drizzle Kit migrations.
- `DATABASE_URL` is used by the application runtime via `postgres` (`prepare: false` for Supavisor/PgBouncer transaction pooler compatibility).

## Schema Modules (`36` Public Tables)
1. **Identity & Tenancy (`db/schema/identity.ts`)**: `profiles`, `merchants`, `merchant_members`, `customers`, `customer_addresses`.
2. **Commerce (`db/schema/commerce.ts`)**: `categories`, `products`, `product_variants`, `product_images`, `product_reviews`, `inventory`, `inventory_movements`, `orders`, `order_items`.
3. **Returns (`db/schema/returns.ts`)**: `return_policies`, `return_requests`, `return_items`, `return_evidence`, `return_status_history`, `resolution_sessions`, `resolution_messages`, `troubleshooting_attempts`.
4. **Exchanges (`db/schema/exchanges.ts`)**: `exchange_offers`, `exchange_orders`, `exchange_order_items`, `exchange_status_history`.
5. **Knowledge & AI (`db/schema/knowledge.ts`)**: `knowledge_documents`, `knowledge_chunks`, `ai_sessions`, `ai_tool_events`, `evidence_assessments`, `root_cause_findings`.
6. **Operations & Finance (`db/schema/operations.ts`)**: `financial_events`, `audit_logs`, `merchant_settings`, `notifications`.

## Search & Vector Readiness
- `pgvector` `0.8.2` is installed in `extensions` schema (`search_path` includes `extensions`).
- `knowledge_chunks.embedding` uses `vector(1536)` with an HNSW `vector_cosine_ops` index; embeddings stay `NULL` during non-AI seeding (`indexingStatus = 'keyword_only'`, `0` mock embeddings).
- Every indexed chunk stores canonical `embedding_model` (`"${provider}::${modelId}"`) and `embedding_dimensions` (`1536`), paired with document `metadata_json.indexedChunkHashes` (`SHA-256` chunk digests) so stale chunks or incompatible embedding models are strictly excluded from cosine vector comparison.
- `knowledge_documents.search_vector` and `knowledge_chunks.search_vector` use `tsvector` + GIN indexes updated automatically by `BEFORE INSERT OR UPDATE` triggers in `db/sql/0001_rls_storage_fts_triggers.sql`.
- No additional P1.5 DDL migrations were required; the existing 36 RLS-enabled tables support document versioning (`version`, `metadata_json`), chunk embedding spaces, `mock_test` telemetry separation (`provider = 'mock:...'`, `isMockedTest = true`), and `evidence_assessments` source integrity (`source = 'deterministic'` for non-live runs).

## Financial & Inventory Guarantees
- Monetary amounts use integer cents (`*_cents`); percentages/margins use basis points (`*_bps`).
- Inventory enforces database `CHECK` constraints (`quantity_on_hand >= 0`, `quantity_reserved >= 0`, `quantity_reserved <= quantity_on_hand`).
- Mutations use idempotency keys (`idempotency_key`) with partial unique indexes.
