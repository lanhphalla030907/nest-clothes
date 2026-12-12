import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import {
  FINANCE_DEFAULT_GRANULARITY,
  FINANCE_TREND_GRANULARITIES,
  type FinanceTrendGranularity,
} from '../finance.constants.js';
import { CollectedRevenueQueryDto } from './collected-revenue-query.dto.js';
import { toLowerTrimmed } from './finance-query.transforms.js';

/** Query contract for `GET /admin/finance/collected-revenue-trend`. */
export class CollectedRevenueTrendQueryDto extends CollectedRevenueQueryDto {
  @IsOptional()
  @Transform(toLowerTrimmed)
  @IsIn(FINANCE_TREND_GRANULARITIES, {
    message: `granularity must be one of ${FINANCE_TREND_GRANULARITIES.join(
      ', ',
    )}`,
  })
  granularity: FinanceTrendGranularity = FINANCE_DEFAULT_GRANULARITY;
}
