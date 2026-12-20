import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { StoreSettingResponseDto } from '../../store-settings/dto/store-setting-response.dto.js';
import { UpdateStoreSettingDto } from '../../store-settings/dto/update-store-setting.dto.js';
import { StoreLogoUploadInterceptor } from '../../store-settings/interceptors/store-logo-upload.interceptor.js';
import type { UploadedStoreLogoFile } from '../../store-settings/interfaces/uploaded-store-logo-file.js';
import { StoreSettingsService } from '../../store-settings/store-settings.service.js';
import { Role } from '../../generated/prisma/enums.js';

/** Administrative access to the singleton store identity settings. */
@Controller('admin/store-settings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminStoreSettingsController {
  constructor(private readonly storeSettingsService: StoreSettingsService) {}

  @Get()
  findAdmin(): Promise<StoreSettingResponseDto> {
    return this.storeSettingsService.findAdmin();
  }

  @Patch()
  update(@Body() dto: UpdateStoreSettingDto): Promise<StoreSettingResponseDto> {
    return this.storeSettingsService.update(dto);
  }

  @Put('logo')
  @UseInterceptors(StoreLogoUploadInterceptor)
  uploadLogo(
    @UploadedFile() file: UploadedStoreLogoFile | undefined,
  ): Promise<StoreSettingResponseDto> {
    return this.storeSettingsService.uploadLogo(file);
  }

  @Delete('logo')
  @HttpCode(HttpStatus.OK)
  removeLogo(): Promise<StoreSettingResponseDto> {
    return this.storeSettingsService.removeLogo();
  }
}
