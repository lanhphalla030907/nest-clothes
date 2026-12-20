import { Controller, Get } from '@nestjs/common';
import { PublicStoreSettingResponseDto } from '../dto/store-setting-response.dto.js';
import { StoreSettingsService } from '../store-settings.service.js';

/**
 * Unauthenticated storefront projection. The service deliberately maps to a DTO
 * that omits the singleton id and internal Cloudinary identifiers.
 */
@Controller('store-settings/public')
export class PublicStoreSettingsController {
  constructor(private readonly storeSettingsService: StoreSettingsService) {}

  @Get()
  findPublic(): Promise<PublicStoreSettingResponseDto> {
    return this.storeSettingsService.findPublic();
  }
}
