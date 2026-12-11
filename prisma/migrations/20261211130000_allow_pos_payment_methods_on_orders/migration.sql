-- Allow POS order payment methods while preserving existing online values.
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_payment_method_allowed";
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_method_allowed"
  CHECK (
    "payment_method" IS NULL
    OR "payment_method" IN ('ABA_PAYWAY', 'COD', 'CASH', 'CARD_TERMINAL')
  );

-- POS walk-in orders have no shipping provider row (in-store pickup) but still
-- carry a shipping code/name snapshot. Preserve strict provider-id requirement
-- for online ABA_PAYWAY/COD orders.
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_payment_shipping_snapshot_required";
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_shipping_snapshot_required"
  CHECK (
    "payment_method" IS NULL
    OR (
      "payment_method" IN ('ABA_PAYWAY', 'COD')
      AND "shipping_provider_id" IS NOT NULL
      AND "shipping_provider_code" IS NOT NULL
      AND "shipping_provider_name" IS NOT NULL
    )
    OR (
      "payment_method" IN ('CASH', 'CARD_TERMINAL')
      AND "shipping_provider_code" IS NOT NULL
      AND "shipping_provider_name" IS NOT NULL
    )
  );
