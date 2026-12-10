import { Type } from 'class-transformer';
import { IsIn, IsInt } from 'class-validator';

export const INVENTORY_ANALYTICS_DAYS = [7, 30, 90] as const;
export type InventoryAnalyticsDays = (typeof INVENTORY_ANALYTICS_DAYS)[number];

export class InventoryAnalyticsQueryDto {
  @Type(() => Number)
  @IsInt()
  @IsIn(INVENTORY_ANALYTICS_DAYS as unknown as number[])
  days: InventoryAnalyticsDays = 30;
}
