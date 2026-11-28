``1	CREATE TYPE "public"."ai_session_status" AS ENUM('active', 'completed', 'failed', 'escalated');--> statement-breakpoint
CREATE TYPE "public"."assessment_source" AS ENUM('deterministic', 'manual', 'ai');--> statement-breakpoint
CREATE TYPE "public"."evidence_status" AS ENUM('uploaded', 'verified', 'rejected', 'deleted');--> statement-breakpoint
CREATE TYPE "public"."exchange_offer_status" AS ENUM('pending', 'accepted', 'rejected', 'expired', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."exchange_order_status" AS ENUM('created', 'processing', 'fulfilled', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."financial_event_type" AS ENUM('order_captured', 'refund_issued_simulated', 'exchange_created_simulated', 'exchange_upsell_captured_simulated', 'exchange_credit_applied_simulated', 'avoided_return_cost_estimated', 'restocking_fee_simulated');--> statement-breakpoint
CREATE TYPE "public"."inventory_movement_type" AS ENUM('order_reserve', 'order_release', 'exchange_reserve', 'exchange_release', 'restock', 'adjustment', 'damaged_writeoff');--> statement-breakpoint
CREATE TYPE "public"."knowledge_source_type" AS ENUM('manual', 'faq', 'troubleshooting', 'product_description', 'review_digest', 'return_policy');--> statement-breakpoint
CREATE TYPE "public"."merchant_member_role" AS ENUM('owner', 'admin', 'ops_manager', 'support_agent');--> statement-breakpoint
CREATE TYPE "public"."order_status" AS ENUM('pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."resolution_channel" AS ENUM('guided', 'ai', 'manual');--> statement-breakpoint
CREATE TYPE "public"."resolution_message_sender" AS ENUM('customer', 'system', 'assistant', 'merchant');--> statement-breakpoint
CREATE TYPE "public"."return_reason" AS ENUM('damaged', 'defective', 'wrong_item', 'size_fit', 'not_working', 'compatibility', 'not_as_expected', 'changed_mind', 'other');--> statement-breakpoint
CREATE TYPE "public"."return_status" AS ENUM('RETURN_REQUESTED', 'ELIGIBILITY_CHECK', 'EVIDENCE_COLLECTION', 'EVIDENCE_ASSESSMENT', 'TROUBLESHOOTING', 'EXCHANGE_OFFERED', 'CUSTOMER_DECISION', 'EXCHANGE_ACCEPTED', 'REFUND_REQUESTED', 'MANUAL_REVIEW', 'REJECTED', 'RESOLVED', 'CANCELLED', 'COMPLETED', 'ERROR_RECOVERY');--> statement-breakpoint
CREATE TYPE "public"."root_cause_severity" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."root_cause_status" AS ENUM('open', 'investigating', 'mitigated', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('customer', 'merchant', 'admin');--> statement-breakpoint
CREATE TABLE "customer_addresses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"label" text DEFAULT 'Default' NOT NULL,
	"recipient_name" text NOT NULL,
	"line1" text NOT NULL,
	"line2" text,
	"city" text NOT NULL,
	"state" text NOT NULL,
	"postal_code" text NOT NULL,
	"country_code" text DEFAULT 'US' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"profile_id" uuid,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" text,
	"total_orders_count" integer DEFAULT 0 NOT NULL,
	"lifetime_spent_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "merchant_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"role" "merchant_member_role" DEFAULT 'support_agent' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"invited_by_profile_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "merchant_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"legal_name" text,
	"support_email" text NOT NULL,
	"brand_color" text DEFAULT '#0f766e' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"is_demo" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "merchants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"avatar_url" text,
	"phone" text,
	"default_role" "user_role" DEFAULT 'customer' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"parent_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity_on_hand" integer DEFAULT 0 NOT NULL,
	"quantity_reserved" integer DEFAULT 0 NOT NULL,
	"reorder_point" integer DEFAULT 5 NOT NULL,
	"warehouse_location" text DEFAULT 'WH-PRIMARY-01' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_on_hand_nonneg" CHECK ("inventory"."quantity_on_hand" >= 0),
	CONSTRAINT "inventory_reserved_nonneg" CHECK ("inventory"."quantity_reserved" >= 0),
	CONSTRAINT "inventory_reserved_lte_on_hand" CHECK ("inventory"."quantity_reserved" <= "inventory"."quantity_on_hand")
);
--> statement-breakpoint
ALTER TABLE "inventory" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"inventory_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"movement_type" "inventory_movement_type" NOT NULL,
	"quantity_delta" integer NOT NULL,
	"reserved_delta" integer DEFAULT 0 NOT NULL,
	"reference_type" text NOT NULL,
	"reference_id" uuid,
	"idempotency_key" text,
	"note" text,
	"actor_profile_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inventory_movements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"product_title_snapshot" text NOT NULL,
	"variant_title_snapshot" text NOT NULL,
	"sku_snapshot" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"line_total_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_qty_positive" CHECK ("order_items"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"status" "order_status" DEFAULT 'paid' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"shipping_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer NOT NULL,
	"shipping_address_json" jsonb NOT NULL,
	"is_simulated" boolean DEFAULT true NOT NULL,
	"placed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_total_nonneg" CHECK ("orders"."total_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"url" text NOT NULL,
	"alt_text" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_images" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"customer_id" uuid,
	"author_name" text NOT NULL,
	"rating" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"verified_purchase" boolean DEFAULT true NOT NULL,
	"helpful_count" integer DEFAULT 0 NOT NULL,
	"sentiment_tags_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_reviews_rating_range" CHECK ("product_reviews"."rating" >= 1 AND "product_reviews"."rating" <= 5)
);
--> statement-breakpoint
ALTER TABLE "product_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"title" text NOT NULL,
	"option_values_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"compatibility_group" text,
	"price_cents" integer NOT NULL,
	"cost_cents" integer NOT NULL,
	"compare_at_price_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"weight_grams" integer DEFAULT 250 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_price_nonneg" CHECK ("product_variants"."price_cents" >= 0),
	CONSTRAINT "product_variants_cost_nonneg" CHECK ("product_variants"."cost_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"short_description" text NOT NULL,
	"description" text NOT NULL,
	"brand" text NOT NULL,
	"specs_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_returnable" boolean DEFAULT true NOT NULL,
	"return_window_days" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "resolution_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"sender_type" "resolution_message_sender" NOT NULL,
	"sender_profile_id" uuid,
	"content" text NOT NULL,
	"structured_payload_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "resolution_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "resolution_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"channel" "resolution_channel" DEFAULT 'guided' NOT NULL,
	"current_step" text DEFAULT 'eligibility' NOT NULL,
	"troubleshooting_attempt_count" integer DEFAULT 0 NOT NULL,
	"troubleshooting_resolved" boolean DEFAULT false NOT NULL,
	"troubleshooting_skipped" boolean DEFAULT false NOT NULL,
	"selected_exchange_offer_id" uuid,
	"summary" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "resolution_sessions_attempt_count_range" CHECK ("resolution_sessions"."troubleshooting_attempt_count" >= 0 AND "resolution_sessions"."troubleshooting_attempt_count" <= 3)
);
--> statement-breakpoint
ALTER TABLE "resolution_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "return_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"uploaded_by_profile_id" uuid NOT NULL,
	"storage_bucket" text DEFAULT 'return-evidence' NOT NULL,
	"storage_path" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"file_size_bytes" integer NOT NULL,
	"sha256_checksum" text,
	"status" "evidence_status" DEFAULT 'uploaded' NOT NULL,
	"caption" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "return_evidence_size_positive" CHECK ("return_evidence"."file_size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "return_evidence" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "return_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"order_item_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"reason" "return_reason" NOT NULL,
	"condition_note" text,
	"unit_price_cents" integer NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "return_items_qty_positive" CHECK ("return_items"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "return_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "return_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"is_default" boolean DEFAULT true NOT NULL,
	"return_window_days" integer DEFAULT 30 NOT NULL,
	"require_evidence_for_reasons_json" jsonb DEFAULT '["damaged","defective","wrong_item"]'::jsonb NOT NULL,
	"enable_troubleshooting" boolean DEFAULT true NOT NULL,
	"max_troubleshooting_attempts" integer DEFAULT 3 NOT NULL,
	"min_exchange_margin_bps" integer DEFAULT 1500 NOT NULL,
	"max_exchange_discount_bps" integer DEFAULT 1500 NOT NULL,
	"estimated_return_shipping_cents" integer DEFAULT 900 NOT NULL,
	"estimated_handling_cost_cents" integer DEFAULT 600 NOT NULL,
	"restocking_fee_bps" integer DEFAULT 0 NOT NULL,
	"auto_approve_refund_window_days" integer DEFAULT 14 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "return_policies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "return_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"return_number" text NOT NULL,
	"status" "return_status" DEFAULT 'RETURN_REQUESTED' NOT NULL,
	"primary_reason" "return_reason" NOT NULL,
	"customer_note" text,
	"requires_manual_review" boolean DEFAULT false NOT NULL,
	"manual_review_reason" text,
	"eligibility_result_json" jsonb,
	"resolution_outcome" text,
	"refund_amount_cents" integer,
	"currency" text DEFAULT 'USD' NOT NULL,
	"idempotency_key" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "return_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "return_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"from_status" "return_status",
	"to_status" "return_status" NOT NULL,
	"actor_profile_id" uuid,
	"actor_role" text NOT NULL,
	"reason" text NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "return_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "troubleshooting_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"attempt_number" integer NOT NULL,
	"knowledge_document_id" uuid,
	"suggested_steps_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"customer_feedback" text,
	"was_resolved" boolean DEFAULT false NOT NULL,
	"skipped" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "troubleshooting_attempts_num_range" CHECK ("troubleshooting_attempts"."attempt_number" >= 1 AND "troubleshooting_attempts"."attempt_number" <= 3)
);
--> statement-breakpoint
ALTER TABLE "troubleshooting_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchange_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"return_item_id" uuid NOT NULL,
	"offered_variant_id" uuid NOT NULL,
	"offer_rank" integer DEFAULT 1 NOT NULL,
	"offer_reason" text NOT NULL,
	"original_item_value_cents" integer NOT NULL,
	"offered_variant_price_cents" integer NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"net_price_difference_cents" integer NOT NULL,
	"estimated_replacement_cost_cents" integer NOT NULL,
	"estimated_fulfillment_cost_cents" integer NOT NULL,
	"projected_margin_cents" integer NOT NULL,
	"projected_margin_bps" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" "exchange_offer_status" DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_offers_discount_nonneg" CHECK ("exchange_offers"."discount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "exchange_offers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchange_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"exchange_order_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"sku_snapshot" text NOT NULL,
	"product_title_snapshot" text NOT NULL,
	"variant_title_snapshot" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"unit_cost_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_order_items_qty_positive" CHECK ("exchange_order_items"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "exchange_order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchange_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"exchange_offer_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"exchange_order_number" text NOT NULL,
	"status" "exchange_order_status" DEFAULT 'created' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"original_credit_cents" integer NOT NULL,
	"replacement_subtotal_cents" integer NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"customer_delta_cents" integer NOT NULL,
	"is_simulated" boolean DEFAULT true NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exchange_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "exchange_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"exchange_order_id" uuid NOT NULL,
	"from_status" "exchange_order_status",
	"to_status" "exchange_order_status" NOT NULL,
	"actor_profile_id" uuid,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "exchange_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid,
	"engine_name" text NOT NULL,
	"provider" text DEFAULT 'deterministic' NOT NULL,
	"model_id" text DEFAULT 'deterministic-v1' NOT NULL,
	"status" "ai_session_status" DEFAULT 'active' NOT NULL,
	"input_summary_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"decision_summary" text,
	"latency_ms" integer,
	"token_usage_json" jsonb,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ai_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ai_tool_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"ai_session_id" uuid NOT NULL,
	"tool_name" text NOT NULL,
	"status" text NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"input_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_summary_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_tool_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "evidence_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"return_request_id" uuid NOT NULL,
	"return_evidence_id" uuid,
	"ai_session_id" uuid,
	"source" "assessment_source" DEFAULT 'deterministic' NOT NULL,
	"reported_issue" text NOT NULL,
	"observable_evidence" text NOT NULL,
	"evidence_quality" text NOT NULL,
	"product_consistency" text NOT NULL,
	"uncertainty_notes" text NOT NULL,
	"recommended_next_action" text NOT NULL,
	"requires_manual_review" boolean DEFAULT false NOT NULL,
	"reviewer_profile_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "evidence_assessments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"product_id" uuid,
	"chunk_index" integer NOT NULL,
	"heading" text,
	"content" text NOT NULL,
	"token_count" integer DEFAULT 0 NOT NULL,
	"embedding_model" text,
	"embedding_dimensions" integer,
	"embedding" vector(1536),
	"search_vector" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid,
	"source_type" "knowledge_source_type" NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"content" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"is_published" boolean DEFAULT true NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_vector" "tsvector",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "knowledge_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "root_cause_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"sku" text NOT NULL,
	"dominant_reason" "return_reason" NOT NULL,
	"severity" "root_cause_severity" DEFAULT 'medium' NOT NULL,
	"status" "root_cause_status" DEFAULT 'open' NOT NULL,
	"return_count" integer NOT NULL,
	"order_count" integer NOT NULL,
	"return_rate_bps" integer NOT NULL,
	"review_signals_count" integer DEFAULT 0 NOT NULL,
	"source_mode" text DEFAULT 'deterministic' NOT NULL,
	"summary" text NOT NULL,
	"evidence_digest_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"recommended_action" text NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "root_cause_findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid,
	"actor_profile_id" uuid,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"ip_address" text,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "financial_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"order_id" uuid,
	"return_request_id" uuid,
	"exchange_order_id" uuid,
	"event_type" "financial_event_type" NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"is_estimated" boolean DEFAULT false NOT NULL,
	"is_simulated" boolean DEFAULT true NOT NULL,
	"description" text NOT NULL,
	"idempotency_key" text,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "financial_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "merchant_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"storefront_tagline" text DEFAULT 'Precision hardware with transparent resolution.' NOT NULL,
	"support_hours" text DEFAULT 'Mon–Fri, 9am–6pm EST' NOT NULL,
	"max_evidence_upload_mb" integer DEFAULT 10 NOT NULL,
	"allow_customer_self_skip_troubleshooting" boolean DEFAULT true NOT NULL,
	"auto_escalate_high_value_cents" integer DEFAULT 25000 NOT NULL,
	"ai_auto_assessment_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "merchant_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"recipient_profile_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"category" text DEFAULT 'system' NOT NULL,
	"action_href" text,
	"is_read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_addresses" ADD CONSTRAINT "customer_addresses_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_members" ADD CONSTRAINT "merchant_members_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_members" ADD CONSTRAINT "merchant_members_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_members" ADD CONSTRAINT "merchant_members_invited_by_profile_id_profiles_id_fk" FOREIGN KEY ("invited_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_inventory_id_inventory_id_fk" FOREIGN KEY ("inventory_id") REFERENCES "public"."inventory"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_reviews" ADD CONSTRAINT "product_reviews_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_messages" ADD CONSTRAINT "resolution_messages_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_messages" ADD CONSTRAINT "resolution_messages_session_id_resolution_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."resolution_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_messages" ADD CONSTRAINT "resolution_messages_sender_profile_id_profiles_id_fk" FOREIGN KEY ("sender_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_sessions" ADD CONSTRAINT "resolution_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_sessions" ADD CONSTRAINT "resolution_sessions_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "resolution_sessions" ADD CONSTRAINT "resolution_sessions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_evidence" ADD CONSTRAINT "return_evidence_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_evidence" ADD CONSTRAINT "return_evidence_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_evidence" ADD CONSTRAINT "return_evidence_uploaded_by_profile_id_profiles_id_fk" FOREIGN KEY ("uploaded_by_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_items" ADD CONSTRAINT "return_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_policies" ADD CONSTRAINT "return_policies_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_status_history" ADD CONSTRAINT "return_status_history_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_status_history" ADD CONSTRAINT "return_status_history_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "return_status_history" ADD CONSTRAINT "return_status_history_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "troubleshooting_attempts" ADD CONSTRAINT "troubleshooting_attempts_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "troubleshooting_attempts" ADD CONSTRAINT "troubleshooting_attempts_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "troubleshooting_attempts" ADD CONSTRAINT "troubleshooting_attempts_session_id_resolution_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."resolution_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_offers" ADD CONSTRAINT "exchange_offers_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_offers" ADD CONSTRAINT "exchange_offers_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_offers" ADD CONSTRAINT "exchange_offers_session_id_resolution_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."resolution_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_offers" ADD CONSTRAINT "exchange_offers_return_item_id_return_items_id_fk" FOREIGN KEY ("return_item_id") REFERENCES "public"."return_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_offers" ADD CONSTRAINT "exchange_offers_offered_variant_id_product_variants_id_fk" FOREIGN KEY ("offered_variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_order_items" ADD CONSTRAINT "exchange_order_items_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_order_items" ADD CONSTRAINT "exchange_order_items_exchange_order_id_exchange_orders_id_fk" FOREIGN KEY ("exchange_order_id") REFERENCES "public"."exchange_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_order_items" ADD CONSTRAINT "exchange_order_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_exchange_offer_id_exchange_offers_id_fk" FOREIGN KEY ("exchange_offer_id") REFERENCES "public"."exchange_offers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_status_history" ADD CONSTRAINT "exchange_status_history_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_status_history" ADD CONSTRAINT "exchange_status_history_exchange_order_id_exchange_orders_id_fk" FOREIGN KEY ("exchange_order_id") REFERENCES "public"."exchange_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exchange_status_history" ADD CONSTRAINT "exchange_status_history_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_sessions" ADD CONSTRAINT "ai_sessions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_sessions" ADD CONSTRAINT "ai_sessions_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tool_events" ADD CONSTRAINT "ai_tool_events_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_tool_events" ADD CONSTRAINT "ai_tool_events_ai_session_id_ai_sessions_id_fk" FOREIGN KEY ("ai_session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_assessments" ADD CONSTRAINT "evidence_assessments_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_assessments" ADD CONSTRAINT "evidence_assessments_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_assessments" ADD CONSTRAINT "evidence_assessments_return_evidence_id_return_evidence_id_fk" FOREIGN KEY ("return_evidence_id") REFERENCES "public"."return_evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_assessments" ADD CONSTRAINT "evidence_assessments_ai_session_id_ai_sessions_id_fk" FOREIGN KEY ("ai_session_id") REFERENCES "public"."ai_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_assessments" ADD CONSTRAINT "evidence_assessments_reviewer_profile_id_profiles_id_fk" FOREIGN KEY ("reviewer_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "root_cause_findings" ADD CONSTRAINT "root_cause_findings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "root_cause_findings" ADD CONSTRAINT "root_cause_findings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "root_cause_findings" ADD CONSTRAINT "root_cause_findings_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_profile_id_profiles_id_fk" FOREIGN KEY ("actor_profile_id") REFERENCES "public"."profiles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_return_request_id_return_requests_id_fk" FOREIGN KEY ("return_request_id") REFERENCES "public"."return_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_events" ADD CONSTRAINT "financial_events_exchange_order_id_exchange_orders_id_fk" FOREIGN KEY ("exchange_order_id") REFERENCES "public"."exchange_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_settings" ADD CONSTRAINT "merchant_settings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_profile_id_profiles_id_fk" FOREIGN KEY ("recipient_profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_addresses_customer_id_idx" ON "customer_addresses" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customer_addresses_merchant_id_idx" ON "customer_addresses" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_merchant_email_uidx" ON "customers" USING btree ("merchant_id","email");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_merchant_profile_uidx" ON "customers" USING btree ("merchant_id","profile_id");--> statement-breakpoint
CREATE INDEX "customers_profile_id_idx" ON "customers" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_members_merchant_profile_uidx" ON "merchant_members" USING btree ("merchant_id","profile_id");--> statement-breakpoint
CREATE INDEX "merchant_members_profile_id_idx" ON "merchant_members" USING btree ("profile_id");--> statement-breakpoint
CREATE UNIQUE INDEX "merchants_slug_uidx" ON "merchants" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_email_uidx" ON "profiles" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "categories_merchant_slug_uidx" ON "categories" USING btree ("merchant_id","slug");--> statement-breakpoint
CREATE INDEX "categories_merchant_sort_idx" ON "categories" USING btree ("merchant_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_merchant_variant_uidx" ON "inventory" USING btree ("merchant_id","variant_id");--> statement-breakpoint
CREATE INDEX "inventory_movements_variant_created_idx" ON "inventory_movements" USING btree ("variant_id","created_at");--> statement-breakpoint
CREATE INDEX "inventory_movements_merchant_created_idx" ON "inventory_movements" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_movements_idempotency_uidx" ON "inventory_movements" USING btree ("merchant_id","idempotency_key") WHERE "inventory_movements"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "order_items_order_id_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_variant_id_idx" ON "order_items" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "order_items_merchant_product_idx" ON "order_items" USING btree ("merchant_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_merchant_order_number_uidx" ON "orders" USING btree ("merchant_id","order_number");--> statement-breakpoint
CREATE INDEX "orders_customer_placed_idx" ON "orders" USING btree ("customer_id","placed_at");--> statement-breakpoint
CREATE INDEX "orders_merchant_status_placed_idx" ON "orders" USING btree ("merchant_id","status","placed_at");--> statement-breakpoint
CREATE INDEX "product_images_product_id_idx" ON "product_images" USING btree ("product_id","sort_order");--> statement-breakpoint
CREATE INDEX "product_images_merchant_id_idx" ON "product_images" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "product_reviews_product_created_idx" ON "product_reviews" USING btree ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "product_reviews_merchant_id_idx" ON "product_reviews" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_variants_merchant_sku_uidx" ON "product_variants" USING btree ("merchant_id","sku");--> statement-breakpoint
CREATE INDEX "product_variants_product_id_idx" ON "product_variants" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_variants_compat_group_idx" ON "product_variants" USING btree ("merchant_id","compatibility_group");--> statement-breakpoint
CREATE UNIQUE INDEX "products_merchant_slug_uidx" ON "products" USING btree ("merchant_id","slug");--> statement-breakpoint
CREATE INDEX "products_merchant_category_active_idx" ON "products" USING btree ("merchant_id","category_id","is_active");--> statement-breakpoint
CREATE INDEX "resolution_messages_session_created_idx" ON "resolution_messages" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "resolution_messages_merchant_id_idx" ON "resolution_messages" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "resolution_sessions_return_uidx" ON "resolution_sessions" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "resolution_sessions_merchant_id_idx" ON "resolution_sessions" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "return_evidence_storage_path_uidx" ON "return_evidence" USING btree ("storage_path");--> statement-breakpoint
CREATE INDEX "return_evidence_return_id_idx" ON "return_evidence" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "return_evidence_merchant_id_idx" ON "return_evidence" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "return_items_return_id_idx" ON "return_items" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "return_items_order_item_id_idx" ON "return_items" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "return_items_merchant_variant_idx" ON "return_items" USING btree ("merchant_id","variant_id");--> statement-breakpoint
CREATE INDEX "return_policies_merchant_active_idx" ON "return_policies" USING btree ("merchant_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_merchant_number_uidx" ON "return_requests" USING btree ("merchant_id","return_number");--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_idempotency_uidx" ON "return_requests" USING btree ("merchant_id","idempotency_key") WHERE "return_requests"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "return_requests_customer_created_idx" ON "return_requests" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "return_requests_merchant_status_created_idx" ON "return_requests" USING btree ("merchant_id","status","created_at");--> statement-breakpoint
CREATE INDEX "return_requests_order_id_idx" ON "return_requests" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "return_status_history_return_created_idx" ON "return_status_history" USING btree ("return_request_id","created_at");--> statement-breakpoint
CREATE INDEX "return_status_history_merchant_id_idx" ON "return_status_history" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "troubleshooting_attempts_session_num_uidx" ON "troubleshooting_attempts" USING btree ("session_id","attempt_number");--> statement-breakpoint
CREATE INDEX "troubleshooting_attempts_return_id_idx" ON "troubleshooting_attempts" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "exchange_offers_return_status_idx" ON "exchange_offers" USING btree ("return_request_id","status");--> statement-breakpoint
CREATE INDEX "exchange_offers_merchant_status_idx" ON "exchange_offers" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_offers_idempotency_uidx" ON "exchange_offers" USING btree ("merchant_id","idempotency_key") WHERE "exchange_offers"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "exchange_order_items_order_id_idx" ON "exchange_order_items" USING btree ("exchange_order_id");--> statement-breakpoint
CREATE INDEX "exchange_order_items_merchant_id_idx" ON "exchange_order_items" USING btree ("merchant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_orders_offer_uidx" ON "exchange_orders" USING btree ("exchange_offer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_orders_merchant_number_uidx" ON "exchange_orders" USING btree ("merchant_id","exchange_order_number");--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_orders_idempotency_uidx" ON "exchange_orders" USING btree ("merchant_id","idempotency_key") WHERE "exchange_orders"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "exchange_orders_customer_created_idx" ON "exchange_orders" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "exchange_orders_merchant_status_idx" ON "exchange_orders" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE INDEX "exchange_status_history_order_created_idx" ON "exchange_status_history" USING btree ("exchange_order_id","created_at");--> statement-breakpoint
CREATE INDEX "exchange_status_history_merchant_id_idx" ON "exchange_status_history" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "ai_sessions_merchant_engine_created_idx" ON "ai_sessions" USING btree ("merchant_id","engine_name","created_at");--> statement-breakpoint
CREATE INDEX "ai_sessions_return_id_idx" ON "ai_sessions" USING btree ("return_request_id");--> statement-breakpoint
CREATE INDEX "ai_tool_events_session_created_idx" ON "ai_tool_events" USING btree ("ai_session_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_tool_events_merchant_id_idx" ON "ai_tool_events" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "evidence_assessments_return_created_idx" ON "evidence_assessments" USING btree ("return_request_id","created_at");--> statement-breakpoint
CREATE INDEX "evidence_assessments_merchant_review_idx" ON "evidence_assessments" USING btree ("merchant_id","requires_manual_review");--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_chunks_doc_index_uidx" ON "knowledge_chunks" USING btree ("document_id","chunk_index");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_merchant_product_idx" ON "knowledge_chunks" USING btree ("merchant_id","product_id");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_search_gin_idx" ON "knowledge_chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_embedding_hnsw_idx" ON "knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_documents_merchant_slug_uidx" ON "knowledge_documents" USING btree ("merchant_id","slug");--> statement-breakpoint
CREATE INDEX "knowledge_documents_merchant_product_idx" ON "knowledge_documents" USING btree ("merchant_id","product_id","source_type");--> statement-breakpoint
CREATE INDEX "knowledge_documents_search_gin_idx" ON "knowledge_documents" USING gin ("search_vector");--> statement-breakpoint
CREATE UNIQUE INDEX "root_cause_findings_merchant_sku_reason_uidx" ON "root_cause_findings" USING btree ("merchant_id","sku","dominant_reason");--> statement-breakpoint
CREATE INDEX "root_cause_findings_merchant_severity_idx" ON "root_cause_findings" USING btree ("merchant_id","severity","status");--> statement-breakpoint
CREATE INDEX "audit_logs_merchant_created_idx" ON "audit_logs" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "audit_logs" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "financial_events_merchant_type_occurred_idx" ON "financial_events" USING btree ("merchant_id","event_type","occurred_at");--> statement-breakpoint
CREATE INDEX "financial_events_return_id_idx" ON "financial_events" USING btree ("return_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_events_idempotency_uidx" ON "financial_events" USING btree ("merchant_id","idempotency_key") WHERE "financial_events"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_settings_merchant_uidx" ON "merchant_settings" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_read_created_idx" ON "notifications" USING btree ("recipient_profile_id","is_read","created_at");--> statement-breakpoint
CREATE INDEX "notifications_merchant_id_idx" ON "notifications" USING btree ("merchant_id");