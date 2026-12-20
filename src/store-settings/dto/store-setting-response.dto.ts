import type { Prisma, StoreSetting } from '../../generated/prisma/client.js';
import { DEFAULT_STORE_LOGO_URL, DEFAULT_USD_TO_KHR_RATE } from '../store-settings.constants.js';

export type StoreAddress = {
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  stateProvince?: string | null;
  postalCode?: string | null;
  countryCode?: string | null;
};

export type StoreSocialLinks = {
  website?: string | null;
  facebook?: string | null;
  instagram?: string | null;
  tiktok?: string | null;
  x?: string | null;
  youtube?: string | null;
};

function asObject<T extends Record<string, unknown>>(
  value: Prisma.JsonValue | null,
): T | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as unknown as T;
}

/** Full settings shape returned to ADMIN clients. */
export class StoreSettingResponseDto {
  id: string;
  storeName: string;
  storeLogoUrl: string;
  description: string | null;
  contactEmail: string | null;
  phoneNumber: string | null;
  address: StoreAddress | null;
  currency: string;
  /** Manual exchange rate: 1 USD = usdToKhrRate KHR. */
  usdToKhrRate: string;
  socialLinks: StoreSocialLinks | null;
  createdAt: Date;
  updatedAt: Date;

  static fromEntity(entity: StoreSetting): StoreSettingResponseDto {
    const dto = new StoreSettingResponseDto();
    dto.id = entity.id;
    dto.storeName = entity.storeName;
    dto.storeLogoUrl = entity.storeLogoUrl ?? DEFAULT_STORE_LOGO_URL;
    dto.description = entity.description;
    dto.contactEmail = entity.contactEmail;
    dto.phoneNumber = entity.phoneNumber;
    dto.address = asObject<StoreAddress>(entity.address);
    dto.currency = entity.currency;
    dto.usdToKhrRate = entity.usdToKhrRate?.toFixed(2) ?? DEFAULT_USD_TO_KHR_RATE.toFixed(2);
    dto.socialLinks = asObject<StoreSocialLinks>(entity.socialLinks);
    dto.createdAt = entity.createdAt;
    dto.updatedAt = entity.updatedAt;
    return dto;
  }
}

/** Safe public storefront projection (no internal ids or Cloudinary public id). */
export class PublicStoreSettingResponseDto {
  storeName: string;
  storeLogoUrl: string;
  description: string | null;
  contactEmail: string | null;
  phoneNumber: string | null;
  address: StoreAddress | null;
  currency: string;
  /** Manual exchange rate: 1 USD = usdToKhrRate KHR. */
  usdToKhrRate: string;
  socialLinks: StoreSocialLinks | null;

  static fromEntity(entity: StoreSetting): PublicStoreSettingResponseDto {
    const dto = new PublicStoreSettingResponseDto();
    dto.storeName = entity.storeName;
    dto.storeLogoUrl = entity.storeLogoUrl ?? DEFAULT_STORE_LOGO_URL;
    dto.description = entity.description;
    dto.contactEmail = entity.contactEmail;
    dto.phoneNumber = entity.phoneNumber;
    dto.address = asObject<StoreAddress>(entity.address);
    dto.currency = entity.currency;
    dto.usdToKhrRate = entity.usdToKhrRate?.toFixed(2) ?? DEFAULT_USD_TO_KHR_RATE.toFixed(2);
    dto.socialLinks = asObject<StoreSocialLinks>(entity.socialLinks);
    return dto;
  }
}
