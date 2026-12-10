import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { normalizeName } from '../../common/utils/normalize-name.js';

/** Mirrors the `variant_options.option_name` column width. */
const OPTION_NAME_MAX_LENGTH = 50;

/** Mirrors the `variant_options.option_value` column width. */
const OPTION_VALUE_MAX_LENGTH = 100;
export class CreateVariantOptionDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeName(value) : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(OPTION_NAME_MAX_LENGTH)
  optionName: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? normalizeName(value) : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(OPTION_VALUE_MAX_LENGTH)
  optionValue: string;
}
