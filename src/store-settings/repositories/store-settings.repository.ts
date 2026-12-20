import { Injectable } from '@nestjs/common';
import { Prisma, type StoreSetting } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { STORE_SETTINGS_ID } from '../store-settings.constants.js';

export type UpdateStoreSettingData = Prisma.StoreSettingUpdateInput;

/** Persistence only: the singleton id is fixed here and never taken from input. */
@Injectable()
export class StoreSettingsRepository {
  constructor(private readonly prisma: PrismaService) {}

  find(): Promise<StoreSetting | null> {
    return this.prisma.storeSetting.findUnique({ where: { id: STORE_SETTINGS_ID } });
  }

  createDefault(): Promise<StoreSetting> {
    return this.prisma.storeSetting.create({
      data: { id: STORE_SETTINGS_ID },
    });
  }

  update(data: UpdateStoreSettingData): Promise<StoreSetting> {
    return this.prisma.storeSetting.update({
      where: { id: STORE_SETTINGS_ID },
      data,
    });
  }
}
