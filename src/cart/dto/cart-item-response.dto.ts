import { availableStock } from '../../common/utils/available-stock.js';
import { multiplyMoney, toMoneyString } from '../../common/utils/money.js';
import type { ProductStatus } from '../../products/constants/product-status.constants.js';
import type { CartItemCatalog } from '../repositories/cart.repository.js';

/** Public catalog facts about the variant a line refers to. */
export class CartItemVariantDto {
  id: string;
  sku: string;
  /** Fixed two-decimal string, per the project-wide money convention. */
  price: string;
  isActive: boolean;
  /** Descriptive axes such as `Color = Black`, ordered for a stable render. */
  options: { optionName: string; optionValue: string }[];

  static fromCatalog(variant: CartItemCatalog['variant']): CartItemVariantDto {
    const dto = new CartItemVariantDto();

    dto.id = variant.id;
    dto.sku = variant.sku;
    dto.price = toMoneyString(variant.price);
    dto.isActive = variant.isActive;
    dto.options = variant.options.map((option) => ({
      optionName: option.optionName,
      optionValue: option.optionValue,
    }));
    return dto;
  }
}

/** The one image a bag line renders as its thumbnail. */
export class CartItemImageDto {
  imageUrl: string;
  altText: string | null;

  static fromImage(image: {
    imageUrl: string;
    altText: string | null;
  }): CartItemImageDto {
    const dto = new CartItemImageDto();

    dto.imageUrl = image.imageUrl;
    dto.altText = image.altText;
    return dto;
  }
}

/** Public catalog facts about the product the line's variant belongs to. */
export class CartItemProductDto {
  id: string;
  name: string;
  slug: string;
  basePrice: string;
  status: ProductStatus;
  isActive: boolean;
  /** The primary product image, falling back to the earliest by display order. */
  image: CartItemImageDto | null;

  static fromCatalog(
    product: NonNullable<CartItemCatalog['variant']['product']>,
  ): CartItemProductDto {
    const dto = new CartItemProductDto();
    const image = product.images[0];

    dto.id = product.id;
    dto.name = product.name;
    dto.slug = product.slug;
    dto.basePrice = toMoneyString(product.basePrice);
    dto.status = product.status as ProductStatus;
    dto.isActive = product.isActive;
    dto.image = image === undefined ? null : CartItemImageDto.fromImage(image);
    return dto;
  }
}


export class CartItemResponseDto {
  id: string;
  cartId: string;
  variantId: string;
  quantity: number;
  /** Current sellable stock: `quantity - reservedQuantity`, or `null` when the variant has no inventory row. */
  available: number | null;
  /** True when the line cannot currently be fulfilled as it stands. */
  exceedsAvailable: boolean;
  unitPrice: string;
  lineTotal: string;
  variant: CartItemVariantDto;
  product: CartItemProductDto;
  createdAt: Date;
  updatedAt: Date;

  static fromCatalog(item: CartItemCatalog): CartItemResponseDto {
    const dto = new CartItemResponseDto();
    const available = availableStockOrNull(item.variant.inventory);

    dto.id = item.id;
    dto.cartId = item.cartId;
    dto.variantId = item.variantId;
    dto.quantity = item.quantity;
    dto.available = available;
    dto.exceedsAvailable = available === null || item.quantity > available;
    dto.unitPrice = toMoneyString(item.variant.price);
    dto.lineTotal = multiplyMoney(
      toMoneyString(item.variant.price),
      item.quantity,
    );
    dto.variant = CartItemVariantDto.fromCatalog(item.variant);
    dto.product = CartItemProductDto.fromCatalog(item.variant.product);
    dto.createdAt = item.createdAt;
    dto.updatedAt = item.updatedAt;
    return dto;
  }
}


function availableStockOrNull(
  inventory: CartItemCatalog['variant']['inventory'],
): number | null {
  return inventory === null ? null : availableStock(inventory);
}
