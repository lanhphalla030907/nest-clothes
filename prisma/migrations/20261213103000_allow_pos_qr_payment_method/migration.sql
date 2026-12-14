-- Allow POS QR_CODE payment method on orders while preserving existing online and POS values.
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_payment_method_allowed";
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_method_allowed"
  CHECK (
    "payment_method" IS NULL
    OR "payment_method" IN ('ABA_PAYWAY', 'COD', 'CASH', 'CARD_TERMINAL', 'QR_CODE')
  );

-- Include POS QR_CODE walk-in orders alongside CASH and CARD_TERMINAL for shipping snapshot rules.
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
      "payment_method" IN ('CASH', 'CARD_TERMINAL', 'QR_CODE')
      AND "shipping_provider_code" IS NOT NULL
      AND "shipping_provider_name" IS NOT NULL
    )
  );
