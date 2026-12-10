import { InventoryMovementReason, InventoryMovementType } from '../../generated/prisma/enums.js';
import { InventoryResponseDto } from './inventory-response.dto.js';

export class InventoryMovementAdminDto {
  id!: string;
  name!: string;
  email!: string;
}

export class InventoryMovementItemDto {
  id!: string;
  inventoryId!: string | null;
  variantId!: string | null;
  productId!: string | null;
  movementType!: InventoryMovementType;
  quantity!: number;
  previousPhysicalQuantity!: number;
  newPhysicalQuantity!: number;
  previousReservedQuantity!: number;
  reason!: InventoryMovementReason;
  note!: string | null;
  createdByAdmin!: InventoryMovementAdminDto;
  createdAt!: Date;

  static fromEntity(m: any): InventoryMovementItemDto {
    const dto = new InventoryMovementItemDto();
    dto.id = m.id;
    dto.inventoryId = m.inventoryId ?? null;
    dto.variantId = m.variantId ?? null;
    dto.productId = m.productId ?? null;
    dto.movementType = m.movementType;
    dto.quantity = m.quantity;
    dto.previousPhysicalQuantity = m.previousPhysicalQuantity;
    dto.newPhysicalQuantity = m.newPhysicalQuantity;
    dto.previousReservedQuantity = m.previousReservedQuantity;
    dto.reason = m.reason;
    dto.note = m.note ?? null;
    dto.createdByAdmin = {
      id: m.createdByAdminId ?? '',
      name: m.createdByAdminName,
      email: m.createdByAdminEmail,
    };
    dto.createdAt = m.createdAt;
    return dto;
  }
}

export class InventoryMovementListResponseDto {
  items!: InventoryMovementItemDto[];
  page!: number;
  limit!: number;
  total!: number;
  totalPages!: number;
}

export class InventoryMovementResultDto {
  movement!: InventoryMovementItemDto;
  inventory!: InventoryResponseDto;
}
