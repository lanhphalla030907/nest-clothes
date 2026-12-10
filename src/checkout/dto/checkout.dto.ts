import { IsDefined, IsUUID, ValidateIf } from 'class-validator';
export class CheckoutDto {
 
  @ValidateIf((dto: CheckoutDto) => dto.quoteId === undefined)
  @IsDefined()
  @IsUUID()
  addressId?: string;

  @ValidateIf((dto: CheckoutDto) => dto.addressId === undefined)
  @IsDefined()
  @IsUUID()
  quoteId?: string;

  @ValidateIf((dto: CheckoutDto) => dto.addressId === undefined)
  @IsDefined()
  @IsUUID()
  idempotencyKey?: string;
}
