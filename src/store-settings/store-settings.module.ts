import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PublicStoreSettingsController } from './controllers/public-store-settings.controller.js';
import { StoreSettingsRepository } from './repositories/store-settings.repository.js';
import { StoreSettingsService } from './store-settings.service.js';

/**
 * Owns the singleton store settings repository/service and the public read route.
 * The admin routes live in `AdminModule` alongside the other `/admin/*` controllers
 * but import this module to reuse the same service instance contract.
 */
@Module({
  imports: [PrismaModule],
  controllers: [PublicStoreSettingsController],
  providers: [StoreSettingsRepository, StoreSettingsService],
  exports: [StoreSettingsService],
})
export class StoreSettingsModule {}
