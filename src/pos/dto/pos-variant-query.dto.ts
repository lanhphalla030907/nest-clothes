import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

/** Page size used when the caller does not send `limit`. */
export const DEFAULT_POS_VARIANT_LIMIT = 10;

/** One-based page used when the caller does not send `page`. */
export const DEFAULT_POS_VARIANT_PAGE = 1;

/** Upper bound so one scan cannot ask for the whole catalogue. */
export const MAX_POS_VARIANT_LIMIT = 100;

export const POS_VARIANT_GROUP_BY = ['variant', 'product'] as const;
export type PosVariantGroupBy = (typeof POS_VARIANT_GROUP_BY)[number];

/**
 * The catalogue search a cashier performs before starting a sale.
 *
 * `query` matches the product name, the product slug and the variant SKU in one
 * case-insensitive term. The variant SKU is also the value a barcode scanner
 * emits, because `ProductVariant` has no separate barcode column — a scanner
 * configured to send the SKU is the supported path.
 *
 * Every value arrives as a query string, so `page` and `limit` are coerced and
 * validated before they reach Prisma. A non-integer or out-of-range value is a
 * 400, not a silent fallback. `query` is trimmed so surrounding whitespace is
 * not treated as part of the search term, and length-bounded so a pathological
 * pattern cannot reach the database.
 */
export class PosVariantQueryDto {
  /**
   * Case-insensitive substring of the product name/slug or the variant SKU.
   * Omitted means "every eligible variant", which is what a fresh POS screen
   * shows before the cashier types anything.
   */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(200)
  query?: string;

  /** Optional product category filter (existing category id). */
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  /** One-based page number. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = DEFAULT_POS_VARIANT_PAGE;

  /** Page size, capped at {@link MAX_POS_VARIANT_LIMIT}. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_POS_VARIANT_LIMIT)
  limit: number = DEFAULT_POS_VARIANT_LIMIT;

  /**
   * Pagination unit: `variant` (default) paginates individual variant rows;
   * `product` paginates distinct eligible products and returns all matching
   * variants for those products on the page.
   */
  @IsOptional()
  @IsIn(POS_VARIANT_GROUP_BY)
  groupBy?: PosVariantGroupBy;
}
