-- CreateEnum
CREATE TYPE "InventoryMovementType" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "InventoryMovementReason" AS ENUM (
  'RESTOCK',
  'SUPPLIER_RECEIPT',
  'RETURN_TO_STOCK',
  'DAMAGE',
  'LOSS',
  'MANUAL_CORRECTION',
  'ADJUSTMENT',
  'OTHER'
);

-- CreateTable
CREATE TABLE "inventory_movements" (
    "id" UUID NOT NULL,
    "inventory_id" UUID,
    "variant_id" UUID,
    "product_id" UUID,
    "movement_type" "InventoryMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "previous_physical_quantity" INTEGER NOT NULL,
    "new_physical_quantity" INTEGER NOT NULL,
    "previous_reserved_quantity" INTEGER NOT NULL,
    "reason" "InventoryMovementReason" NOT NULL,
    "note" VARCHAR(500),
    "created_by_admin_id" UUID,
    "created_by_admin_name" VARCHAR(201) NOT NULL,
    "created_by_admin_email" VARCHAR(255) NOT NULL,
    "variant_sku_snapshot" VARCHAR(100),
    "product_name_snapshot" VARCHAR(200),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_movements_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "inventory_movements_quantity_positive" CHECK ("quantity" > 0),
    CONSTRAINT "inventory_movements_previous_physical_non_negative" CHECK ("previous_physical_quantity" >= 0),
    CONSTRAINT "inventory_movements_new_physical_non_negative" CHECK ("new_physical_quantity" >= 0),
    CONSTRAINT "inventory_movements_previous_reserved_non_negative" CHECK ("previous_reserved_quantity" >= 0),
    CONSTRAINT "inventory_movements_previous_reserved_lte_physical" CHECK ("previous_reserved_quantity" <= "previous_physical_quantity"),
    CONSTRAINT "inventory_movements_quantity_delta_valid" CHECK (
      ("movement_type" = 'IN' AND "new_physical_quantity"::BIGINT = "previous_physical_quantity"::BIGINT + "quantity"::BIGINT)
      OR
      ("movement_type" = 'OUT' AND "new_physical_quantity"::BIGINT = "previous_physical_quantity"::BIGINT - "quantity"::BIGINT)
    )
);

-- CreateIndex
CREATE INDEX "inventory_movements_variant_id_created_at_id_idx" ON "inventory_movements"("variant_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "inventory_movements_product_id_created_at_idx" ON "inventory_movements"("product_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inventory_movements_inventory_id_created_at_idx" ON "inventory_movements"("inventory_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "inventory_movements_created_by_admin_id_created_at_idx" ON "inventory_movements"("created_by_admin_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_inventory_id_fkey"
  FOREIGN KEY ("inventory_id") REFERENCES "inventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_variant_id_fkey"
  FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_created_by_admin_id_fkey"
  FOREIGN KEY ("created_by_admin_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
