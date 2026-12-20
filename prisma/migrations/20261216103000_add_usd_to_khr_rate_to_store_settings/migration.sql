-- Add manual USD->KHR exchange rate for storefront display conversion.
-- Direction: 1 USD = usd_to_khr_rate KHR. Base currency remains USD.
ALTER TABLE "store_settings"
ADD COLUMN "usd_to_khr_rate" DECIMAL(10,2) NOT NULL DEFAULT 4100.00;
