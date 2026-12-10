import type { Address } from '../repositories/address.repository.js';
import type { AdministrativeLocationResponseDto } from '../../locations/dto/administrative-location-response.dto.js';

export class AddressResponseDto {
  id: string;
  userId: string;
  /** Customer-facing name for the entry, such as `Home` or `Work`. */
  label: string;
  /** Who the parcel is for. */
  recipientName: string;
  /**
   * A string, deliberately: a leading `+`, a leading zero and internal spaces are
   * all significant in international formats, none of which survive a number.
   */
  phone: string;
  addressLine1: string;
  addressLine2: string | null;
  city: string | null;
  stateProvince: string | null;
  district: string | null;
  commune: string | null;
  administrativeLocationPcode: string | null;
  administrativeLocationPath: AdministrativeLocationResponseDto[] | null;
  postalCode: string | null;
  /** ISO 3166-1 alpha-2, normalised to uppercase. */
  countryCode: string;
  /**
   * Whether this is the address a checkout should pre-select. At most one address
   * per user is ever `true`.
   */
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;

  static fromEntity(
    address: Address,
    administrativeLocationPath: AdministrativeLocationResponseDto[] | null = null,
  ): AddressResponseDto {
    const dto = new AddressResponseDto();

    dto.id = address.id;
    dto.userId = address.userId;
    dto.label = address.label;
    dto.recipientName = address.recipientName;
    dto.phone = address.phone;
    dto.addressLine1 = address.addressLine1;
    dto.addressLine2 = address.addressLine2;
    dto.city = address.city;
    dto.stateProvince = address.stateProvince;
    dto.district =
      administrativeLocationPath?.length === 1
        ? address.stateProvince
        : (administrativeLocationPath?.find((location) => location.adminLevel === 2)
            ?.nameEn ?? null);
    dto.commune =
      administrativeLocationPath?.length === 1
        ? address.city
        : (administrativeLocationPath?.find((location) => location.adminLevel === 3)
            ?.nameEn ?? null);
    dto.administrativeLocationPcode = address.administrativeLocationPcode;
    dto.administrativeLocationPath = administrativeLocationPath;
    dto.postalCode = address.postalCode;
    dto.countryCode = address.countryCode;
    dto.isDefault = address.isDefault;
    dto.createdAt = address.createdAt;
    dto.updatedAt = address.updatedAt;
    return dto;
  }
}
