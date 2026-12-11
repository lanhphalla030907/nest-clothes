import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export enum PosPaymentMethod {
  CASH = 'CASH',
  CARD_TERMINAL = 'CARD_TERMINAL',
}

export class CreatePosSaleItemDto {
  @IsUUID('4')
  variantId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(9999)
  quantity!: number;
}

export class CreatePosSaleDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreatePosSaleItemDto)
  items!: CreatePosSaleItemDto[];

  @IsEnum(PosPaymentMethod)
  paymentMethod!: PosPaymentMethod;

  @IsString()
  @Length(1, 100)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  note?: string;
}
