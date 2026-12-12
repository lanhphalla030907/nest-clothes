import { FinanceDateRangeQueryDto } from './finance-date-range-query.dto.js';

/**
 * Query contract for `GET /admin/finance/collected-revenue`.
 *
 * Collected revenue is dated by the cash event (`paid_at` or `collected_at`),
 * so this endpoint has no recognition `basis` parameter. The shared date-range
 * DTO still applies the same normalisation, validation and currency shape as
 * every other finance endpoint.
 */
export class CollectedRevenueQueryDto extends FinanceDateRangeQueryDto {}
