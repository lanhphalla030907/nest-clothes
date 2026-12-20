import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import {
  FINANCE_CURRENCY_PATTERN,
  FINANCE_DATE_PATTERN,
} from '../finance.constants.js';
import {
  toCurrencyCode,
  toOptionalBoolean,
  toOptionalTrimmed,
} from './finance-query.transforms.js';

@ValidatorConstraint({ name: 'allTimeRange', async: false })
class AllTimeRangeConstraint implements ValidatorConstraintInterface {
  validate(_: unknown, args: ValidationArguments): boolean {
    const obj = args.object as FinanceDateRangeQueryDto;
    if (obj.allTime !== true) return true;
    return obj.from === undefined && obj.to === undefined;
  }

  defaultMessage(): string {
    return 'from/to must not be provided when allTime is true';
  }
}

/**
 * The date range and currency filter shared by every finance endpoint.
 *
 * Dates are calendar labels in the reporting timezone (`Asia/Phnom_Penh`), not
 * instants. The service converts the inclusive `from`/`to` labels into a
 * half-open UTC window so a day boundary cannot be counted twice.
 */
export class FinanceDateRangeQueryDto {
  /** First reporting date, inclusive, as `YYYY-MM-DD`. */
  @IsOptional()
  @Transform(toOptionalTrimmed)
  @IsString()
  @Matches(FINANCE_DATE_PATTERN, {
    message: 'from must be a YYYY-MM-DD date',
  })
  from?: string;

  /** Last reporting date, inclusive, as `YYYY-MM-DD`. */
  @IsOptional()
  @Transform(toOptionalTrimmed)
  @IsString()
  @Matches(FINANCE_DATE_PATTERN, {
    message: 'to must be a YYYY-MM-DD date',
  })
  to?: string;

  /** Restrict the report to one ISO 4217 currency. Omit for all currencies. */
  @IsOptional()
  @Transform(toCurrencyCode)
  @IsString()
  @Matches(FINANCE_CURRENCY_PATTERN, {
    message: 'currency must be a three-letter ISO 4217 code',
  })
  currency?: string;

  /**
   * When true, the reporting window starts at the earliest relevant recorded
   * business activity and ends today (reporting timezone). The 366-day custom
   * limit does not apply. `from`/`to` must be omitted when this is set.
   */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean({ message: 'allTime must be a boolean' })
  @Validate(AllTimeRangeConstraint)
  allTime?: boolean;
}
