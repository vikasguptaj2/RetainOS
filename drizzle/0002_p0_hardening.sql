DROP INDEX "return_requests_idempotency_uidx";--> statement-breakpoint
DROP INDEX "exchange_orders_idempotency_uidx";--> statement-breakpoint
ALTER TABLE "return_requests" ADD COLUMN "refund_idempotency_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_refund_idempotency_uidx" ON "return_requests" USING btree ("merchant_id","customer_id","refund_idempotency_key") WHERE "return_requests"."refund_idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_orders_return_request_uidx" ON "exchange_orders" USING btree ("return_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_events_return_refund_uidx" ON "financial_events" USING btree ("return_request_id") WHERE "financial_events"."return_request_id" is not null and "financial_events"."event_type" = 'refund_issued_simulated';--> statement-breakpoint
CREATE UNIQUE INDEX "financial_events_return_exchange_uidx" ON "financial_events" USING btree ("return_request_id") WHERE "financial_events"."return_request_id" is not null and "financial_events"."event_type" = 'exchange_created_simulated';--> statement-breakpoint
CREATE UNIQUE INDEX "financial_events_return_avoided_uidx" ON "financial_events" USING btree ("return_request_id") WHERE "financial_events"."return_request_id" is not null and "financial_events"."event_type" = 'avoided_return_cost_estimated';--> statement-breakpoint
CREATE UNIQUE INDEX "return_requests_idempotency_uidx" ON "return_requests" USING btree ("merchant_id","customer_id","idempotency_key") WHERE "return_requests"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "exchange_orders_idempotency_uidx" ON "exchange_orders" USING btree ("merchant_id","customer_id","idempotency_key") WHERE "exchange_orders"."idempotency_key" is not null;--> statement-breakpoint
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_refund_nonneg" CHECK ("return_requests"."refund_amount_cents" is null or "return_requests"."refund_amount_cents" >= 0);--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_subtotal_nonneg" CHECK ("exchange_orders"."replacement_subtotal_cents" >= 0);--> statement-breakpoint
ALTER TABLE "exchange_orders" ADD CONSTRAINT "exchange_orders_credit_nonneg" CHECK ("exchange_orders"."original_credit_cents" >= 0);