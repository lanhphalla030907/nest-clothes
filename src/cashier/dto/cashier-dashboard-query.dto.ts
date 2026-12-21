import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';
import { CASHIER_DATE_PATTERN } from '../cashier.constants.js';

/**
 * Optional reporting window for the cashier dashboard.
 *
 * Dates are calendar labels in the business timezone, never UTC instants. An
 * omitted `from`/`to` resolves to the same default window the finance reports
 * use, through the shared `resolveFinanceRange` helper.
 */
export class CashierDashboardQueryDto {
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
}
