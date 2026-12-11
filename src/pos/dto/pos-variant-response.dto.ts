import { Prisma } from '../../generated/prisma/client.js';
import type { ProductStatus } from '../../products/constants/product-status.constants.js';
import { availableStock } from '../../common/utils/available-stock.js';
import type { PosVariantRow, PosVariantsPage } from '../repositories/pos.repository.js';

/** One "Color = Black" / "Size = M" pair, as stored on the variant. */
export class PosVariantOptionDto {
  optionName: string;
  optionValue: string;

  static fromEntity(option: {
    optionName: string;
    optionValue: string;
  }): PosVariantOptionDto {
    const dto = new PosVariantOptionDto();

    dto.optionName = option.optionName;
    dto.optionValue = option.optionValue;
    return dto;
  }
}

/**
 * One selectable variant in the POS catalogue.
 *
 * Flat rather than nested under a product because the cashier picks a variant,
 * not a product: two sizes of the same shirt are two rows, each with its own
 * SKU, price and stock.
 *
 * `price` is a fixed two-decimal **string**, never a JSON number, matching the
 * project-wide money convention (`ProductResponseDto.basePrice`,
 * `ProductVariantResponseDto.price`). `quantity`, `reservedQuantity` and
 * `available` are integers; `available` is derived here and never stored.
 */
export class PosVariantItemDto {
  productId: string;
  productName: string;
  productSlug: string;
  /** The primary image, or the first by sort order; `null` when none exists. */
  productImage: string | null;
  productStatus: ProductStatus;
  productIsActive: boolean;

  variantId: string;
  sku: string;
  /** Structured pairs, ordered by option name. */
  options: PosVariantOptionDto[];
  /** The same pairs as display labels, for example `["Color: Black", "Size: M"]`. */
  optionLabels: string[];
  variantIsActive: boolean;

  price: string;
  quantity: number;
  reservedQuantity: number;
  /** `quantity - reservedQuantity`; may be zero for an otherwise eligible row. */
  available: number;

  static fromEntity(row: PosVariantRow): PosVariantItemDto {
    const dto = new PosVariantItemDto();
    const options = row.options.map((option) =>
      PosVariantOptionDto.fromEntity(option),
    );
    // Eligibility excludes variants without an inventory row, so the fallback
    // is defensive only: a row that slipped past the filter still renders as
    // zero stock instead of crashing the catalogue screen.
    const inventory = row.inventory ?? { quantity: 0, reservedQuantity: 0 };

    dto.productId = row.product.id;
    dto.productName = row.product.name;
    dto.productSlug = row.product.slug;
    dto.productImage = row.product.images[0]?.imageUrl ?? null;
    dto.productStatus = row.product.status as ProductStatus;
    dto.productIsActive = row.product.isActive;

    dto.variantId = row.id;
    dto.sku = row.sku;
    dto.options = options;
    dto.optionLabels = options.map(
      (option) => `${option.optionName}: ${option.optionValue}`,
    );
    dto.variantIsActive = row.isActive;

    dto.price = new Prisma.Decimal(row.price).toFixed(2);
    dto.quantity = inventory.quantity;
    dto.reservedQuantity = inventory.reservedQuantity;
    dto.available = availableStock(inventory);

    return dto;
  }
}

/** Pagination metadata for the POS catalogue. */
export class PosVariantsPaginationDto {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** One page of POS-eligible variants plus the total matching the same search. */
export class PosVariantsResponseDto {
  items: PosVariantItemDto[];
  pagination: PosVariantsPaginationDto;

  static fromResult(
    result: PosVariantsPage,
    page: number,
    limit: number,
  ): PosVariantsResponseDto {
    const dto = new PosVariantsResponseDto();

    dto.items = result.items.map((row) => PosVariantItemDto.fromEntity(row));
    dto.pagination = {
      page,
      limit,
      total: result.total,
      totalPages: Math.ceil(result.total / limit),
    };
    return dto;
  }
}
