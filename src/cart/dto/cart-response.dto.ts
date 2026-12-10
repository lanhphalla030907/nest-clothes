import { Prisma } from '../../generated/prisma/client.js';
import { CartItemResponseDto } from './cart-item-response.dto.js';
import type { CartWithItems } from '../repositories/cart.repository.js';

export class CartResponseDto {
  id: string;
  userId: string;
  items: CartItemResponseDto[];
  /** Sum of every line's `quantity`. */
  itemCount: number;
  /** Sum of every line's `lineTotal`, as a fixed two-decimal string. */
  subtotal: string;
  createdAt: Date;
  updatedAt: Date;

  static fromEntity(cart: CartWithItems): CartResponseDto {
    const dto = new CartResponseDto();
    const items = cart.items.map((item) =>
      CartItemResponseDto.fromCatalog(item),
    );

    dto.id = cart.id;
    dto.userId = cart.userId;
    dto.items = items;
    dto.itemCount = items.reduce((total, item) => total + item.quantity, 0);
    dto.subtotal = items
      .reduce(
        (total, item) => total.plus(item.lineTotal),
        new Prisma.Decimal(0),
      )
      .toFixed(2);
    dto.createdAt = cart.createdAt;
    dto.updatedAt = cart.updatedAt;
    return dto;
  }
}
