-- Add optional customer delivery instructions (checkout note).
-- Nullable for historical rows; no data backfill, no destructive changes.
ALTER TABLE "checkout_quotes"
ADD COLUMN "customer_note" VARCHAR(500);

ALTER TABLE "orders"
ADD COLUMN "customer_note" VARCHAR(500);
