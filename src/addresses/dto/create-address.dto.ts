import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  ADDRESS_LINE_MAX_LENGTH,
  CITY_MAX_LENGTH,
  LABEL_MAX_LENGTH,
  PHONE_MAX_LENGTH,
  POSTAL_CODE_MAX_LENGTH,
  normalizeCountryCode,
  RECIPIENT_NAME_MAX_LENGTH,
  STATE_PROVINCE_MAX_LENGTH,
  trimOptionalField,
  trimRequiredField,
} from './address-field.rules.js';


const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;


export class CreateAddressDto {
  /** A short name for the customer to recognise it by, such as `Home`. */
  @Transform(trimRequiredField)
  @IsString()
  @MinLength(1)
  @MaxLength(LABEL_MAX_LENGTH)
  label: string;

  @Transform(trimRequiredField)
  @IsString()
  @MinLength(1)
  @MaxLength(RECIPIENT_NAME_MAX_LENGTH)
  recipientName: string;

  
  @Transform(trimRequiredField)
  @IsString()
  @MinLength(1)
  @MaxLength(PHONE_MAX_LENGTH)
  phone: string;

  @Transform(trimRequiredField)
  @IsString()
  @MinLength(1)
  @MaxLength(ADDRESS_LINE_MAX_LENGTH)
  addressLine1: string;

  @Transform(trimOptionalField)
  @IsOptional()
  @IsString()
  @MaxLength(ADDRESS_LINE_MAX_LENGTH)
  addressLine2?: string | null;

  @Transform(trimRequiredField)
  @ValidateIf((dto: CreateAddressDto) => dto.countryCode !== 'KH')
  @IsString()
  @MinLength(1)
  @MaxLength(CITY_MAX_LENGTH)
  city?: string;

  @Transform(trimOptionalField)
  @ValidateIf((dto: CreateAddressDto, value) => dto.countryCode !== 'KH' && value !== undefined)
  @IsOptional()
  @IsString()
  @MaxLength(STATE_PROVINCE_MAX_LENGTH)
  stateProvince?: string | null;

  @ValidateIf((dto: CreateAddressDto) => dto.countryCode === 'KH')
  @IsString()
  @MinLength(1)
  @MaxLength(STATE_PROVINCE_MAX_LENGTH)
  @Matches(/\S/, { message: 'district must contain a non-whitespace character' })
  district?: string;

  @ValidateIf((dto: CreateAddressDto) => dto.countryCode === 'KH')
  @IsString()
  @MinLength(1)
  @MaxLength(CITY_MAX_LENGTH)
  @Matches(/\S/, { message: 'commune must contain a non-whitespace character' })
  commune?: string;

  @ValidateIf((dto: CreateAddressDto) => dto.countryCode === 'KH')
  @IsString()
  @Matches(/^KH[0-9]{2}$/, {
    message: 'administrativeLocationPcode must identify a Cambodia province or municipality',
  })
  administrativeLocationPcode?: string;

  @ValidateIf((dto: CreateAddressDto) => dto.countryCode === 'KH')
  @IsOptional()
  @IsString()
  @Matches(/^KH[0-9]{4}$/, {
    message: 'districtPcode must identify a Cambodia district or khan',
  })
  districtPcode?: string;

  @ValidateIf((dto: CreateAddressDto) => dto.countryCode === 'KH')
  @IsOptional()
  @IsString()
  @Matches(/^KH[0-9]{6}$/, {
    message: 'communePcode must identify a Cambodia commune or sangkat',
  })
  communePcode?: string;

  @Transform(trimOptionalField)
  @IsOptional()
  @IsString()
  @MaxLength(POSTAL_CODE_MAX_LENGTH)
  postalCode?: string | null;

  @Transform(normalizeCountryCode)
  @IsString()
  @Matches(COUNTRY_CODE_PATTERN, {
    message: 'countryCode must be exactly two letters',
  })
  countryCode: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isDefault?: boolean;
}
