import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, MaxLength, Min } from 'class-validator';
import {
  CASHIER_DATE_PATTERN,
  CASHIER_DEFAULT_LIMIT,
  CASHIER_DEFAULT_PAGE,
  CASHIER_MAX_LIMIT,
  CASHIER_MAX_SEARCH_LENGTH,
  CASHIER_PAYMENT_METHODS,
} from '../cashier.constants.js';

/** Read-only filters for a cashier's sales history. */
export class CashierSalesQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = CASHIER_DEFAULT_PAGE;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CASHIER_MAX_LIMIT)
  limit: number = CASHIER_DEFAULT_LIMIT;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(CASHIER_DATE_PATTERN, {
    message: 'from must be in YYYY-MM-DD format',
  })
  from?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Matches(CASHIER_DATE_PATTERN, {
    message: 'to must be in YYYY-MM-DD format',
  })
  to?: string;

  /** Persisted POS method value, not a UI label. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsIn(CASHIER_PAYMENT_METHODS, {
    message: `paymentMethod must be one of ${CASHIER_PAYMENT_METHODS.join(', ')}`,
  })
  paymentMethod?: string;

  /** Matches the payment transaction id or the order number. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(CASHIER_MAX_SEARCH_LENGTH)
  search?: string;
}
