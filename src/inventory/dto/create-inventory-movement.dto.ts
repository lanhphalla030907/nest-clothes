import { IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { InventoryMovementReason, InventoryMovementType } from '../../generated/prisma/enums.js';

export class CreateInventoryMovementDto {
  @IsEnum(InventoryMovementType)
  movementType!: InventoryMovementType;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsEnum(InventoryMovementReason)
  reason!: InventoryMovementReason;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
