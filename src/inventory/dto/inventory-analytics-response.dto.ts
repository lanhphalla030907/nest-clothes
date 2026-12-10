export class InventoryMovementTrendPointDto {
  date!: string;
  inQuantity!: number;
  outQuantity!: number;
}

export class InventoryTopMovementVariantDto {
  variantId!: string | null;
  productId!: string | null;
  productName!: string;
  sku!: string;
  inQuantity!: number;
  outQuantity!: number;
  totalQuantity!: number;
}

export class InventoryAnalyticsResponseDto {
  rangeDays!: number;
  trend!: InventoryMovementTrendPointDto[];
  topVariants!: InventoryTopMovementVariantDto[];
}
