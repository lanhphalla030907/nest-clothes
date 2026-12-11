-- Add cashier role for POS access.
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CASHIER';

-- Add POS sale inventory movement reason.
ALTER TYPE "InventoryMovementReason" ADD VALUE IF NOT EXISTS 'POS_SALE';

-- Allow walk-in POS orders without a customer account.
ALTER TABLE "orders" ALTER COLUMN "user_id" DROP NOT NULL;

-- Idempotency records for POS checkout requests.
CREATE TABLE "pos_sale_idempotencies" (
    "id" UUID NOT NULL,
    "idempotency_key" VARCHAR(100) NOT NULL,
    "cashier_id" UUID NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "order_id" UUID,
    "status" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "pos_sale_idempotencies_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_sale_idempotencies_idempotency_key_cashier_id_key" ON "pos_sale_idempotencies"("idempotency_key", "cashier_id");
CREATE UNIQUE INDEX "pos_sale_idempotencies_order_id_key" ON "pos_sale_idempotencies"("order_id");
CREATE INDEX "pos_sale_idempotencies_cashier_id_created_at_id_idx" ON "pos_sale_idempotencies"("cashier_id", "created_at" DESC, "id" DESC);

ALTER TABLE "pos_sale_idempotencies" ADD CONSTRAINT "pos_sale_idempotencies_cashier_id_fkey" FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "pos_sale_idempotencies" ADD CONSTRAINT "pos_sale_idempotencies_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
