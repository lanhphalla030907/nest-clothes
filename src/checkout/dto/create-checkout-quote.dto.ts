import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  CHECKOUT_CURRENCIES,
  type CheckoutCurrency,
} from '../../common/utils/currency-money.js';

export const CHECKOUT_PAYMENT_METHODS = ['ABA_PAYWAY', 'COD'] as const;
export type CheckoutPaymentMethod = (typeof CHECKOUT_PAYMENT_METHODS)[number];

export class CreateCheckoutQuoteDto {
  @IsUUID()
  addressId: string;

  @IsUUID()
  shippingProviderId: string;

  @IsIn(CHECKOUT_PAYMENT_METHODS)
  paymentMethod: CheckoutPaymentMethod;

  /**
   * Transaction currency requested for the quote. Omitted means USD, which
   * preserves the original customer checkout contract. Clients never supply an
   * FX rate: the server reads the current admin-managed setting when KHR is
   * requested.
   */
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn([...CHECKOUT_CURRENCIES])
  currency?: CheckoutCurrency;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  couponCode?: string;

  /**
   * Optional customer delivery instructions. Trimmed server-side; empty/whitespace
   * becomes absent. Max 500 chars. Stored on the quote and copied to the order.
   */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customerNote?: string;
}
