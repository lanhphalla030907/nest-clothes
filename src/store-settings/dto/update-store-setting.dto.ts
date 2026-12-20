import { Transform, Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsNumber,
  IsObject,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  ISO_CURRENCY_CODE_PATTERN,
  MAX_USD_TO_KHR_RATE,
  MIN_USD_TO_KHR_RATE,
  PHONE_PATTERN,
  STORE_DISPLAY_CURRENCIES,
} from '../store-settings.constants.js';

/** `undefined` means the field was omitted and must not be validated. */
const whenProvided = (_: unknown, value: unknown) => value !== undefined;

/** Nullable fields may be cleared with `null`, but not with a malformed value. */
const whenProvidedAndNotNull = (_: unknown, value: unknown) =>
  value !== undefined && value !== null;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const emptyToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const normalizeCurrency = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

const normalizeCountryCode = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

const normalizeExchangeRate = ({ value }: { value: unknown }) => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }
  }
  return value;
};

export class StoreAddressDto {
  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(255)
  line1?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(255)
  line2?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  city?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(120)
  stateProvince?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(normalizeCountryCode)
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'countryCode must be a 2-letter ISO country code',
  })
  countryCode?: string | null;
}

export class StoreSocialLinksDto {
  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  website?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  facebook?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  instagram?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  tiktok?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  x?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(2048)
  youtube?: string | null;
}

/**
 * Partial update for the singleton store settings row.
 *
 * Only these fields can be changed. Logo URLs/public IDs, ids and timestamps are
 * deliberately absent: the global whitelist rejects them and the service builds its
 * Prisma payload from an explicit allowlist rather than spreading the request body.
 */
export class UpdateStoreSettingDto {
  @ValidateIf(whenProvided)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  storeName?: string;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(emptyToNull)
  @IsEmail()
  @MaxLength(255)
  contactEmail?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @Transform(trim)
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'phoneNumber must be a valid phone number (7-30 characters)',
  })
  phoneNumber?: string | null;

  @ValidateIf(whenProvidedAndNotNull)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreAddressDto)
  address?: StoreAddressDto | null;

  /**
   * Storefront display currency. Base currency remains USD (product prices are stored in USD).
   * Only supported display currencies are accepted.
   */
  @ValidateIf(whenProvided)
  @Transform(normalizeCurrency)
  @IsString()
  @Matches(ISO_CURRENCY_CODE_PATTERN, {
    message: 'currency must be a 3-letter ISO 4217 code',
  })
  @IsIn([...STORE_DISPLAY_CURRENCIES], {
    message: `currency must be one of: ${STORE_DISPLAY_CURRENCIES.join(', ')}`,
  })
  currency?: string;

  /**
   * Manual exchange rate direction: 1 USD = usdToKhrRate KHR.
   * Stored/handled as a decimal value (no floating-point DB column).
   */
  @ValidateIf(whenProvided)
  @Transform(normalizeExchangeRate)
  @IsNumber(
    { allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 },
    { message: 'usdToKhrRate must be a number with up to 2 decimal places' },
  )
  @Min(MIN_USD_TO_KHR_RATE, {
    message: `usdToKhrRate must be at least ${MIN_USD_TO_KHR_RATE}`,
  })
  @Max(MAX_USD_TO_KHR_RATE, {
    message: `usdToKhrRate must be at most ${MAX_USD_TO_KHR_RATE}`,
  })
  usdToKhrRate?: number;

  @ValidateIf(whenProvidedAndNotNull)
  @IsObject()
  @ValidateNested()
  @Type(() => StoreSocialLinksDto)
  socialLinks?: StoreSocialLinksDto | null;
}
