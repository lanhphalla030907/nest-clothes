-- Multi-currency financial snapshot foundation (corrected, preparation only; do not apply automatically).
--
-- USD remains the permanent pricing base. USD and KHR are supported transaction currencies.
-- Canonical amount columns remain the source of truth for the transaction currency.
-- USD-mirror columns are immutable USD-base audit mirrors when known.
--
-- Historical backfill rules:
-- - USD rows: preserve canonical amounts, set USD mirrors = canonical amounts,
--   fx_rate_usd_to_khr=NULL, fx_rate_captured_at=NULL, fx_rate_source='LEGACY_USD_RATE_UNKNOWN'.
-- - KHR rows (legacy, no reliable FX evidence): preserve canonical KHR amounts,
--   set USD mirrors=NULL, fx_rate_usd_to_khr=NULL, fx_rate_captured_at=NULL,
--   fx_rate_source='LEGACY_KHR_FX_UNKNOWN'. Never convert or invent FX.
--
-- New-transaction rules (enforced by constraints/app): USD uses USD_BASE_NO_CONVERSION;
-- KHR requires captured FX rate+timestamp+approved source and populated USD mirrors.
-- Legacy markers are not valid for new known-FX KHR rows.
--
-- Additive only: widen columns / add nullable columns / backfill / add constraints.
-- No drops, renames, truncates, deletes, or canonical amount overwrites.

-- Preflight: only USD/KHR currencies are supported. NULL currency is invalid.
DO $$
DECLARE
  bad_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO bad_count FROM "checkout_quotes" WHERE "currency" IS NULL OR UPPER("currency") NOT IN ('USD','KHR');
  IF bad_count > 0 THEN
    RAISE EXCEPTION 'Refusing multi-currency migration: % checkout_quotes row(s) have unsupported/NULL currency; manual review required', bad_count;
  END IF;

  SELECT COUNT(*) INTO bad_count FROM "orders" WHERE "currency" IS NULL OR UPPER("currency") NOT IN ('USD','KHR');
  IF bad_count > 0 THEN
    RAISE EXCEPTION 'Refusing multi-currency migration: % orders row(s) have unsupported/NULL currency; manual review required', bad_count;
  END IF;

  SELECT COUNT(*) INTO bad_count FROM "payments" WHERE "currency" IS NULL OR UPPER("currency") NOT IN ('USD','KHR');
  IF bad_count > 0 THEN
    RAISE EXCEPTION 'Refusing multi-currency migration: % payments row(s) have unsupported/NULL currency; manual review required', bad_count;
  END IF;

  SELECT COUNT(*) INTO bad_count FROM "cod_collections" WHERE "currency" IS NULL OR UPPER("currency") NOT IN ('USD','KHR');
  IF bad_count > 0 THEN
    RAISE EXCEPTION 'Refusing multi-currency migration: % cod_collections row(s) have unsupported/NULL currency; manual review required', bad_count;
  END IF;
END $$;

-- Widen transaction money columns from DECIMAL(12,2) to DECIMAL(30,2) (lossless).
ALTER TABLE "checkout_quotes"
  ALTER COLUMN "subtotal" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "shipping_fee" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "discount_amount" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "total_amount" SET DATA TYPE DECIMAL(30,2);

ALTER TABLE "orders"
  ALTER COLUMN "subtotal" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "shipping_fee" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "discount_amount" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "total_amount" SET DATA TYPE DECIMAL(30,2);

ALTER TABLE "order_items"
  ALTER COLUMN "unit_price" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "line_total" SET DATA TYPE DECIMAL(30,2);

ALTER TABLE "payments"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(30,2);

ALTER TABLE "cod_collections"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(30,2);

ALTER TABLE "promotion_usages"
  ALTER COLUMN "discount_amount" SET DATA TYPE DECIMAL(30,2),
  ALTER COLUMN "subtotal_at_use" SET DATA TYPE DECIMAL(30,2);

-- Store setting rate widened for FX precision. Admin input validation remains 2dp in app.
ALTER TABLE "store_settings"
  ALTER COLUMN "usd_to_khr_rate" SET DATA TYPE DECIMAL(10,4);

-- Checkout quote snapshots.
ALTER TABLE "checkout_quotes"
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30),
  ADD COLUMN "subtotal_usd" DECIMAL(30,2),
  ADD COLUMN "shipping_fee_usd" DECIMAL(30,2),
  ADD COLUMN "discount_amount_usd" DECIMAL(30,2),
  ADD COLUMN "total_amount_usd" DECIMAL(30,2);

UPDATE "checkout_quotes"
SET "subtotal_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "subtotal" ELSE NULL END,
    "shipping_fee_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "shipping_fee" ELSE NULL END,
    "discount_amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "discount_amount" ELSE NULL END,
    "total_amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "total_amount" ELSE NULL END,
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = CASE
      WHEN UPPER("currency") = 'USD' THEN 'LEGACY_USD_RATE_UNKNOWN'
      WHEN UPPER("currency") = 'KHR' THEN 'LEGACY_KHR_FX_UNKNOWN'
      ELSE 'LEGACY_USD_RATE_UNKNOWN'
    END;

ALTER TABLE "checkout_quotes" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- Order snapshots.
ALTER TABLE "orders"
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30),
  ADD COLUMN "subtotal_usd" DECIMAL(30,2),
  ADD COLUMN "shipping_fee_usd" DECIMAL(30,2),
  ADD COLUMN "discount_amount_usd" DECIMAL(30,2),
  ADD COLUMN "total_amount_usd" DECIMAL(30,2);

UPDATE "orders"
SET "subtotal_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "subtotal" ELSE NULL END,
    "shipping_fee_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "shipping_fee" ELSE NULL END,
    "discount_amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "discount_amount" ELSE NULL END,
    "total_amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "total_amount" ELSE NULL END,
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = CASE
      WHEN UPPER("currency") = 'USD' THEN 'LEGACY_USD_RATE_UNKNOWN'
      WHEN UPPER("currency") = 'KHR' THEN 'LEGACY_KHR_FX_UNKNOWN'
      ELSE 'LEGACY_USD_RATE_UNKNOWN'
    END;

ALTER TABLE "orders" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- Order item snapshots (currency + explicit FX classification + USD mirrors).
ALTER TABLE "order_items"
  ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30),
  ADD COLUMN "unit_price_usd" DECIMAL(30,2),
  ADD COLUMN "line_total_usd" DECIMAL(30,2);

UPDATE "order_items" oi
SET "currency" = UPPER(o."currency"),
    "unit_price_usd" = CASE WHEN UPPER(o."currency") = 'USD' THEN oi."unit_price" ELSE NULL END,
    "line_total_usd" = CASE WHEN UPPER(o."currency") = 'USD' THEN oi."line_total" ELSE NULL END,
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = CASE
      WHEN UPPER(o."currency") = 'USD' THEN 'LEGACY_USD_RATE_UNKNOWN'
      WHEN UPPER(o."currency") = 'KHR' THEN 'LEGACY_KHR_FX_UNKNOWN'
      ELSE 'LEGACY_USD_RATE_UNKNOWN'
    END
FROM "orders" o
WHERE o."id" = oi."order_id";

ALTER TABLE "order_items" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- Payment snapshots.
ALTER TABLE "payments"
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "amount_usd" DECIMAL(30,2),
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30);

UPDATE "payments"
SET "amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "amount" ELSE NULL END,
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = CASE
      WHEN UPPER("currency") = 'USD' THEN 'LEGACY_USD_RATE_UNKNOWN'
      WHEN UPPER("currency") = 'KHR' THEN 'LEGACY_KHR_FX_UNKNOWN'
      ELSE 'LEGACY_USD_RATE_UNKNOWN'
    END;

ALTER TABLE "payments" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- COD collection snapshots.
ALTER TABLE "cod_collections"
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "amount_usd" DECIMAL(30,2),
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30);

UPDATE "cod_collections"
SET "amount_usd" = CASE WHEN UPPER("currency") = 'USD' THEN "amount" ELSE NULL END,
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = CASE
      WHEN UPPER("currency") = 'USD' THEN 'LEGACY_USD_RATE_UNKNOWN'
      WHEN UPPER("currency") = 'KHR' THEN 'LEGACY_KHR_FX_UNKNOWN'
      ELSE 'LEGACY_USD_RATE_UNKNOWN'
    END;

ALTER TABLE "cod_collections" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- Promotion usage snapshots.
ALTER TABLE "promotion_usages"
  ADD COLUMN "currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
  ADD COLUMN "fx_rate_usd_to_khr" DECIMAL(10,4),
  ADD COLUMN "fx_rate_captured_at" TIMESTAMPTZ,
  ADD COLUMN "fx_rate_source" VARCHAR(30),
  ADD COLUMN "discount_amount_usd" DECIMAL(30,2),
  ADD COLUMN "subtotal_at_use_usd" DECIMAL(30,2);

UPDATE "promotion_usages"
SET "discount_amount_usd" = "discount_amount",
    "subtotal_at_use_usd" = "subtotal_at_use",
    "fx_rate_usd_to_khr" = NULL,
    "fx_rate_captured_at" = NULL,
    "fx_rate_source" = 'LEGACY_USD_RATE_UNKNOWN';
-- NOTE: if any legacy KHR promotion usages are ever introduced, they must be backfilled
-- as LEGACY_KHR_FX_UNKNOWN with NULL USD mirrors by a reviewed migration.

ALTER TABLE "promotion_usages" ALTER COLUMN "fx_rate_source" SET NOT NULL;

-- User preference is schema-only in this stage.
ALTER TABLE "users"
  ADD COLUMN "preferred_currency" CHAR(3);

-- Currency / source allow-lists and base constraints.
ALTER TABLE "users"
  ADD CONSTRAINT "users_preferred_currency_allowed_check"
  CHECK ("preferred_currency" IS NULL OR "preferred_currency" IN ('USD', 'KHR'));

ALTER TABLE "store_settings"
  ADD CONSTRAINT "store_settings_currency_allowed_check"
  CHECK ("currency" IN ('USD', 'KHR'));

-- CHECKOUT_QUOTES
ALTER TABLE "checkout_quotes"
  ADD CONSTRAINT "checkout_quotes_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "checkout_quotes_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "checkout_quotes_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "checkout_quotes_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "checkout_quotes_usd_mirrors_all_or_none_check" CHECK (
    ("subtotal_usd" IS NULL AND "shipping_fee_usd" IS NULL AND "discount_amount_usd" IS NULL AND "total_amount_usd" IS NULL)
    OR ("subtotal_usd" IS NOT NULL AND "shipping_fee_usd" IS NOT NULL AND "discount_amount_usd" IS NOT NULL AND "total_amount_usd" IS NOT NULL)
  ),
  ADD CONSTRAINT "checkout_quotes_usd_mirror_non_negative_check" CHECK (
    ("subtotal_usd" IS NULL OR "subtotal_usd" >= 0)
    AND ("shipping_fee_usd" IS NULL OR "shipping_fee_usd" >= 0)
    AND ("discount_amount_usd" IS NULL OR "discount_amount_usd" >= 0)
    AND ("total_amount_usd" IS NULL OR "total_amount_usd" >= 0)
  ),
  ADD CONSTRAINT "checkout_quotes_usd_total_consistency_check" CHECK (
    "total_amount_usd" IS NULL
    OR "total_amount_usd" = ("subtotal_usd" + "shipping_fee_usd" - "discount_amount_usd")
  ),
  ADD CONSTRAINT "checkout_quotes_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR (
      "subtotal" = TRUNC("subtotal")
      AND "shipping_fee" = TRUNC("shipping_fee")
      AND "discount_amount" = TRUNC("discount_amount")
      AND "total_amount" = TRUNC("total_amount")
    )
  ),
  ADD CONSTRAINT "checkout_quotes_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "subtotal_usd" IS NOT NULL AND "shipping_fee_usd" IS NOT NULL AND "discount_amount_usd" IS NOT NULL AND "total_amount_usd" IS NOT NULL
      AND "subtotal_usd" = "subtotal"
      AND "shipping_fee_usd" = "shipping_fee"
      AND "discount_amount_usd" = "discount_amount"
      AND "total_amount_usd" = "total_amount"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "subtotal_usd" IS NULL
      AND "shipping_fee_usd" IS NULL
      AND "discount_amount_usd" IS NULL
      AND "total_amount_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "subtotal_usd" IS NOT NULL
      AND "shipping_fee_usd" IS NOT NULL
      AND "discount_amount_usd" IS NOT NULL
      AND "total_amount_usd" IS NOT NULL
    )
  );

-- ORDERS
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "orders_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "orders_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "orders_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "orders_usd_mirrors_all_or_none_check" CHECK (
    ("subtotal_usd" IS NULL AND "shipping_fee_usd" IS NULL AND "discount_amount_usd" IS NULL AND "total_amount_usd" IS NULL)
    OR ("subtotal_usd" IS NOT NULL AND "shipping_fee_usd" IS NOT NULL AND "discount_amount_usd" IS NOT NULL AND "total_amount_usd" IS NOT NULL)
  ),
  ADD CONSTRAINT "orders_usd_mirror_non_negative_check" CHECK (
    ("subtotal_usd" IS NULL OR "subtotal_usd" >= 0)
    AND ("shipping_fee_usd" IS NULL OR "shipping_fee_usd" >= 0)
    AND ("discount_amount_usd" IS NULL OR "discount_amount_usd" >= 0)
    AND ("total_amount_usd" IS NULL OR "total_amount_usd" >= 0)
  ),
  ADD CONSTRAINT "orders_usd_total_consistency_check" CHECK (
    "total_amount_usd" IS NULL
    OR "total_amount_usd" = ("subtotal_usd" + "shipping_fee_usd" - "discount_amount_usd")
  ),
  ADD CONSTRAINT "orders_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR (
      "subtotal" = TRUNC("subtotal")
      AND "shipping_fee" = TRUNC("shipping_fee")
      AND "discount_amount" = TRUNC("discount_amount")
      AND "total_amount" = TRUNC("total_amount")
    )
  ),
  ADD CONSTRAINT "orders_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "subtotal_usd" IS NOT NULL AND "shipping_fee_usd" IS NOT NULL AND "discount_amount_usd" IS NOT NULL AND "total_amount_usd" IS NOT NULL
      AND "subtotal_usd" = "subtotal"
      AND "shipping_fee_usd" = "shipping_fee"
      AND "discount_amount_usd" = "discount_amount"
      AND "total_amount_usd" = "total_amount"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "subtotal_usd" IS NULL
      AND "shipping_fee_usd" IS NULL
      AND "discount_amount_usd" IS NULL
      AND "total_amount_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "subtotal_usd" IS NOT NULL
      AND "shipping_fee_usd" IS NOT NULL
      AND "discount_amount_usd" IS NOT NULL
      AND "total_amount_usd" IS NOT NULL
    )
  );

-- ORDER_ITEMS
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "order_items_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "order_items_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "order_items_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "order_items_usd_mirrors_all_or_none_check" CHECK (
    ("unit_price_usd" IS NULL AND "line_total_usd" IS NULL)
    OR ("unit_price_usd" IS NOT NULL AND "line_total_usd" IS NOT NULL)
  ),
  ADD CONSTRAINT "order_items_usd_mirror_non_negative_check" CHECK (
    ("unit_price_usd" IS NULL OR "unit_price_usd" >= 0)
    AND ("line_total_usd" IS NULL OR "line_total_usd" >= 0)
  ),
  ADD CONSTRAINT "order_items_usd_line_consistency_check" CHECK (
    "line_total_usd" IS NULL
    OR "line_total_usd" = ("unit_price_usd" * "quantity")
  ),
  ADD CONSTRAINT "order_items_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR (
      "unit_price" = TRUNC("unit_price")
      AND "line_total" = TRUNC("line_total")
    )
  ),
  ADD CONSTRAINT "order_items_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "unit_price_usd" IS NOT NULL AND "line_total_usd" IS NOT NULL
      AND "unit_price_usd" = "unit_price"
      AND "line_total_usd" = "line_total"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "unit_price_usd" IS NULL
      AND "line_total_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "unit_price_usd" IS NOT NULL
      AND "line_total_usd" IS NOT NULL
    )
  );

-- PAYMENTS
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "payments_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "payments_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "payments_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "payments_amount_usd_non_negative_check" CHECK ("amount_usd" IS NULL OR "amount_usd" > 0),
  ADD CONSTRAINT "payments_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR "amount" = TRUNC("amount")
  ),
  ADD CONSTRAINT "payments_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "amount_usd" IS NOT NULL
      AND "amount_usd" = "amount"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "amount_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "amount_usd" IS NOT NULL
    )
  );

-- COD_COLLECTIONS
ALTER TABLE "cod_collections"
  ADD CONSTRAINT "cod_collections_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "cod_collections_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "cod_collections_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "cod_collections_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "cod_collections_amount_usd_non_negative_check" CHECK ("amount_usd" IS NULL OR "amount_usd" > 0),
  ADD CONSTRAINT "cod_collections_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR "amount" = TRUNC("amount")
  ),
  ADD CONSTRAINT "cod_collections_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "amount_usd" IS NOT NULL
      AND "amount_usd" = "amount"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "amount_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "amount_usd" IS NOT NULL
    )
  );

-- PROMOTION_USAGES
ALTER TABLE "promotion_usages"
  ADD CONSTRAINT "promotion_usages_currency_allowed_check" CHECK ("currency" IN ('USD', 'KHR')),
  ADD CONSTRAINT "promotion_usages_base_currency_usd_check" CHECK ("base_currency" = 'USD'),
  ADD CONSTRAINT "promotion_usages_fx_rate_positive_check" CHECK ("fx_rate_usd_to_khr" IS NULL OR "fx_rate_usd_to_khr" > 0),
  ADD CONSTRAINT "promotion_usages_fx_source_allowed_check" CHECK (
    "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION','LEGACY_KHR_FX_UNKNOWN','MANUAL_ADMIN_RATE')
  ),
  ADD CONSTRAINT "promotion_usages_usd_mirrors_all_or_none_check" CHECK (
    ("discount_amount_usd" IS NULL AND "subtotal_at_use_usd" IS NULL)
    OR ("discount_amount_usd" IS NOT NULL AND "subtotal_at_use_usd" IS NOT NULL)
  ),
  ADD CONSTRAINT "promotion_usages_usd_mirror_non_negative_check" CHECK (
    ("discount_amount_usd" IS NULL OR "discount_amount_usd" >= 0)
    AND ("subtotal_at_use_usd" IS NULL OR "subtotal_at_use_usd" >= 0)
  ),
  ADD CONSTRAINT "promotion_usages_khr_whole_riel_known_fx_check" CHECK (
    NOT ("currency" = 'KHR' AND "fx_rate_source" <> 'LEGACY_KHR_FX_UNKNOWN')
    OR (
      "discount_amount" = TRUNC("discount_amount")
      AND "subtotal_at_use" = TRUNC("subtotal_at_use")
    )
  ),
  ADD CONSTRAINT "promotion_usages_snapshot_class_check" CHECK (
    (
      "currency" = 'USD'
      AND "discount_amount_usd" IS NOT NULL AND "subtotal_at_use_usd" IS NOT NULL
      AND "discount_amount_usd" = "discount_amount"
      AND "subtotal_at_use_usd" = "subtotal_at_use"
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "fx_rate_source" IN ('LEGACY_USD_RATE_UNKNOWN','USD_BASE_NO_CONVERSION')
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'LEGACY_KHR_FX_UNKNOWN'
      AND "fx_rate_usd_to_khr" IS NULL
      AND "fx_rate_captured_at" IS NULL
      AND "discount_amount_usd" IS NULL
      AND "subtotal_at_use_usd" IS NULL
    )
    OR (
      "currency" = 'KHR'
      AND "fx_rate_source" = 'MANUAL_ADMIN_RATE'
      AND "fx_rate_usd_to_khr" IS NOT NULL
      AND "fx_rate_captured_at" IS NOT NULL
      AND "discount_amount_usd" IS NOT NULL
      AND "subtotal_at_use_usd" IS NOT NULL
    )
  );
