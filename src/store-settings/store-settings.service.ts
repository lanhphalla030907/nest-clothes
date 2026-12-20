import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { CloudinaryService } from '../cloudinary/cloudinary.service.js';
import { Prisma, type StoreSetting } from '../generated/prisma/client.js';
import {
  PublicStoreSettingResponseDto,
  StoreSettingResponseDto,
} from './dto/store-setting-response.dto.js';
import {
  StoreAddressDto,
  StoreSocialLinksDto,
  UpdateStoreSettingDto,
} from './dto/update-store-setting.dto.js';
import type { UploadedStoreLogoFile } from './interfaces/uploaded-store-logo-file.js';
import {
  StoreSettingsRepository,
  type UpdateStoreSettingData,
} from './repositories/store-settings.repository.js';
import {
  MAX_USD_TO_KHR_RATE,
  MIN_USD_TO_KHR_RATE,
  STORE_LOGO_ALLOWED_FORMATS,
  STORE_LOGO_ALLOWED_MIME_TYPES,
  STORE_LOGO_MAX_FILE_SIZE_BYTES,
  STORE_LOGO_UPLOAD_FOLDER,
} from './store-settings.constants.js';

const ADDRESS_KEYS = [
  'line1',
  'line2',
  'city',
  'stateProvince',
  'postalCode',
  'countryCode',
] as const satisfies readonly (keyof StoreAddressDto)[];

const SOCIAL_KEYS = [
  'website',
  'facebook',
  'instagram',
  'tiktok',
  'x',
  'youtube',
] as const satisfies readonly (keyof StoreSocialLinksDto)[];

function isPrismaCode(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === code
  );
}

/**
 * Owns the singleton store settings business rules.
 *
 * The repository only knows how to address the fixed `default` row; this service
 * decides when that row must be created and maps request DTOs to an explicit Prisma
 * allowlist. No caller-supplied id, logo public id, or timestamp can reach persistence.
 */
@Injectable()
export class StoreSettingsService {
  private readonly logger = new Logger(StoreSettingsService.name);

  constructor(
    private readonly repository: StoreSettingsRepository,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  async findAdmin(): Promise<StoreSettingResponseDto> {
    return StoreSettingResponseDto.fromEntity(await this.getEntity());
  }

  async findPublic(): Promise<PublicStoreSettingResponseDto> {
    return PublicStoreSettingResponseDto.fromEntity(await this.getEntity());
  }

  /**
   * Reads the current admin-managed FX rate for server-side checkout pricing.
   *
   * Unlike the storefront projections this deliberately does not create a
   * default row: a missing or malformed rate must fail a KHR quote rather than
   * silently inventing an exchange rate for a financial record.
   */
  async requireCheckoutUsdToKhrRate(): Promise<Prisma.Decimal> {
    const settings = await this.safeFind();
    if (settings === null || settings.usdToKhrRate === null) {
      throw new BadRequestException(
        'KHR checkout requires an admin-configured USD to KHR rate',
      );
    }

    const rate = new Prisma.Decimal(settings.usdToKhrRate.toString());
    if (
      !rate.isFinite() ||
      rate.lt(MIN_USD_TO_KHR_RATE) ||
      rate.gt(MAX_USD_TO_KHR_RATE)
    ) {
      throw new BadRequestException(
        'The configured USD to KHR rate is invalid for checkout',
      );
    }
    return rate;
  }

  async update(dto: UpdateStoreSettingDto): Promise<StoreSettingResponseDto> {
    const data = this.toUpdateData(dto);

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('At least one store setting field is required');
    }

    // Ensure the singleton exists before an update; a missing row is never an
    // implicit create-by-PATCH, and PATCH never targets a caller-supplied id.
    await this.getEntity();

    try {
      const updated = await this.persist(data);
      return StoreSettingResponseDto.fromEntity(updated);
    } catch (error) {
      this.logger.error('Failed to update store settings', error);
      throw new InternalServerErrorException('Unable to update store settings');
    }
  }

  /**
   * Uploads a new store logo and replaces the current one safely.
   *
   * Order is critical because Cloudinary and PostgreSQL cannot share a transaction:
   * 1. Upload the new asset.
   * 2. Persist the new URL/publicId.
   * 3. Delete the previous asset only after DB persistence succeeds.
   *
   * If persistence fails, the newly uploaded asset is deleted as compensation to
   * avoid orphaned Cloudinary files. The old logo is never deleted before the new
   * one is safely stored.
   */
  async uploadLogo(file: UploadedStoreLogoFile | undefined): Promise<StoreSettingResponseDto> {
    const existing = await this.getEntity();
    const uploadedFile = this.assertLogoFileIsPresent(file);

    const uploaded = await this.cloudinaryService.upload(
      {
        buffer: uploadedFile.buffer,
        mimeType: uploadedFile.mimetype,
      },
      {
        folder: STORE_LOGO_UPLOAD_FOLDER,
        allowedFormats: STORE_LOGO_ALLOWED_FORMATS,
        allowedMimeTypes: STORE_LOGO_ALLOWED_MIME_TYPES,
        maxFileSizeBytes: STORE_LOGO_MAX_FILE_SIZE_BYTES,
      },
    );

    let saved: StoreSetting;
    try {
      saved = await this.persist({
        storeLogoUrl: uploaded.secureUrl,
        storeLogoPublicId: uploaded.publicId,
      });
    } catch (error) {
      await this.compensateFailedUpload(uploaded.publicId, error);
      throw error;
    }

    const previousPublicId = existing.storeLogoPublicId;
    if (previousPublicId && previousPublicId !== uploaded.publicId) {
      await this.deletePreviousAssetSafely(previousPublicId, 'replace');
    }

    return StoreSettingResponseDto.fromEntity(saved);
  }

  /**
   * Removes the custom store logo.
   *
   * The database is cleared first so the storefront falls back to `/logo.png`
   * even if the old Cloudinary asset cleanup fails afterwards. The previous asset
   * is deleted only after the DB update succeeds.
   */
  async removeLogo(): Promise<StoreSettingResponseDto> {
    const existing = await this.getEntity();
    const previousPublicId = existing.storeLogoPublicId;

    const saved = await this.persist({
      storeLogoUrl: null,
      storeLogoPublicId: null,
    });

    if (previousPublicId) {
      await this.deletePreviousAssetSafely(previousPublicId, 'remove');
    }

    return StoreSettingResponseDto.fromEntity(saved);
  }

  private assertLogoFileIsPresent(file: UploadedStoreLogoFile | undefined): UploadedStoreLogoFile {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException('A logo image file is required in the "file" field');
    }
    return file;
  }

  private async compensateFailedUpload(publicId: string, originalError: unknown): Promise<void> {
    try {
      await this.cloudinaryService.deleteAsset(publicId);
    } catch (cleanupError) {
      this.logger.error(
        `Failed to clean up uploaded store logo ${publicId} after DB persistence failure: ${this.describe(cleanupError)} (original: ${this.describe(originalError)})`,
      );
    }
  }

  private async deletePreviousAssetSafely(publicId: string, action: 'replace' | 'remove'): Promise<void> {
    try {
      await this.cloudinaryService.deleteAsset(publicId);
    } catch (error) {
      this.logger.error(
        `Failed to delete previous store logo ${publicId} after ${action}: ${this.describe(error)}`,
      );
    }
  }

  private describe(error: unknown): string {
    if (error instanceof Error) return error.message;
    return typeof error === 'string' ? error : 'unknown error';
  }

  /** Finds the singleton, creating it with schema defaults on first read. */
  private async getEntity(): Promise<StoreSetting> {
    const existing = await this.safeFind();
    if (existing !== null) return existing;

    try {
      return await this.repository.createDefault();
    } catch (error) {
      // Two first requests can race; the losing insert still leaves one valid row.
      if (isPrismaCode(error, 'P2002')) {
        const winner = await this.safeFind();
        if (winner !== null) return winner;
      }

      this.logger.error('Failed to initialise store settings', error);
      throw new InternalServerErrorException('Unable to load store settings');
    }
  }

  private async safeFind(): Promise<StoreSetting | null> {
    try {
      return await this.repository.find();
    } catch (error) {
      this.logger.error('Failed to read store settings', error);
      throw new InternalServerErrorException('Unable to load store settings');
    }
  }

  private async persist(data: UpdateStoreSettingData): Promise<StoreSetting> {
    try {
      return await this.repository.update(data);
    } catch (error) {
      if (isPrismaCode(error, 'P2025')) {
        // The row disappeared between the read and the write. Recreate the
        // singleton, then apply the same partial update once more.
        await this.getEntity();
        return this.repository.update(data);
      }
      throw error;
    }
  }

  /** Explicit allowlist: unknown or internal fields never reach Prisma. */
  private toUpdateData(dto: UpdateStoreSettingDto): UpdateStoreSettingData {
    const data: UpdateStoreSettingData = {};

    if (dto.storeName !== undefined) data.storeName = dto.storeName;
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.contactEmail !== undefined) data.contactEmail = dto.contactEmail;
    if (dto.phoneNumber !== undefined) data.phoneNumber = dto.phoneNumber;
    if (dto.currency !== undefined) data.currency = dto.currency;
    if (dto.usdToKhrRate !== undefined) data.usdToKhrRate = new Prisma.Decimal(dto.usdToKhrRate);

    if (dto.address !== undefined) {
      data.address =
        dto.address === null
          ? Prisma.DbNull
          : this.pickJsonObject(dto.address, ADDRESS_KEYS);
    }

    if (dto.socialLinks !== undefined) {
      data.socialLinks =
        dto.socialLinks === null
          ? Prisma.DbNull
          : this.pickJsonObject(dto.socialLinks, SOCIAL_KEYS);
    }

    return data;
  }

  private pickJsonObject<T extends object>(
    value: T,
    keys: readonly (keyof T)[],
  ): Prisma.InputJsonObject {
    const source = value as Record<string, unknown>;
    const picked: Record<string, string | null> = {};
    for (const key of keys) {
      const field = source[key as string];
      if (field !== undefined) {
        picked[key as string] = field as string | null;
      }
    }
    return picked;
  }
}
