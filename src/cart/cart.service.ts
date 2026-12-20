import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { availableStock } from '../common/utils/available-stock.js';
import { Prisma } from '../generated/prisma/client.js';
import { InventoryRepository } from '../inventory/repositories/inventory.repository.js';
import { ProductVariantsRepository } from '../product-variants/repositories/product-variants.repository.js';
import { UsersRepository } from '../users/repositories/users.repository.js';
import { AddCartItemDto } from './dto/add-cart-item.dto.js';
import { CartItemResponseDto } from './dto/cart-item-response.dto.js';
import { CartResponseDto } from './dto/cart-response.dto.js';
import { UpdateCartItemDto } from './dto/update-cart-item.dto.js';
import {
  CartRepository,
  type CartItemCatalog,
  type CartTransactionClient,
  type CartWithItems,
} from './repositories/cart.repository.js';

const PRISMA_UNIQUE_CONSTRAINT_VIOLATION = 'P2002';
const PRISMA_FOREIGN_KEY_CONSTRAINT_VIOLATION = 'P2003';
const CART_ITEM_MODEL = 'CartItem';
const CART_MODEL = 'Cart';
const CART_ID_FIELD = 'cartId';
const CART_ID_COLUMN = 'cart_id';
const VARIANT_ID_FIELD = 'variantId';
const VARIANT_ID_COLUMN = 'variant_id';
const USER_ID_FIELD = 'userId';
const USER_ID_COLUMN = 'user_id';
const POSTGRES_FOREIGN_KEY_VIOLATION = '23503';
const CART_ITEMS_VARIANT_FK = 'cart_items_variant_id_fkey';

const ADD_ATTEMPTS = 2;
const MAX_CART_LINES = 100;

const VARIANT_INACTIVE_MESSAGE =
  'Product variant is not active and cannot be added to a cart';
const INSUFFICIENT_STOCK_MESSAGE =
  'Requested quantity exceeds the available stock for this product variant';
const CART_CHANGED_MESSAGE = 'Cart changed concurrently; retry the request';
const VARIANT_RESTRICTED_MESSAGE =
  'Product variant is referenced by a cart and cannot be deleted';
const CART_LINE_LIMIT_MESSAGE = `Cart cannot contain more than ${MAX_CART_LINES} distinct items`;

@Injectable()
export class CartService {
  constructor(
    private readonly cartRepository: CartRepository,
    private readonly inventoryRepository: InventoryRepository,
    private readonly productVariantsRepository: ProductVariantsRepository,
    private readonly usersRepository: UsersRepository,
  ) {}

  async findCart(userId: string): Promise<CartResponseDto> {
    await this.requireUser(userId);

    return CartResponseDto.fromEntity(await this.resolveCart(userId));
  }


  async addItem(
    userId: string,
    dto: AddCartItemDto,
  ): Promise<CartItemResponseDto> {
    await this.requireUser(userId);

    const variant = await this.requireSellableVariant(dto.variantId);
    const inventory = await this.requireInventory(dto.variantId);
    const cart = await this.resolveCart(userId);

    for (let attempt = 1; attempt <= ADD_ATTEMPTS; attempt += 1) {
      try {
        return await this.cartRepository.runInTransaction(async (tx) => {
          // Serialize per-cart mutations so the 100-distinct-line limit cannot be
          // bypassed by concurrent add-item requests.
          await this.cartRepository.lockCartById(cart.id, tx);

          const existing = await this.cartRepository.findItemByCartAndVariant(
            cart.id,
            variant.id,
            tx,
          );

          if (existing !== null) {
            return CartItemResponseDto.fromCatalog(
              await this.incrementLine(
                cart.id,
                existing,
                dto.quantity,
                inventory,
                tx,
              ),
            );
          }

          if (dto.quantity > availableStock(inventory)) {
            throw new ConflictException(INSUFFICIENT_STOCK_MESSAGE);
          }

          const lineCount = await this.cartRepository.countItemsByCart(cart.id, tx);
          if (lineCount >= MAX_CART_LINES) {
            throw new BadRequestException(CART_LINE_LIMIT_MESSAGE);
          }

          const created = await this.cartRepository.createItem(
            { cartId: cart.id, variantId: variant.id, quantity: dto.quantity },
            tx,
          );

          return CartItemResponseDto.fromCatalog(created);
        });
      } catch (error) {
        if (attempt < ADD_ATTEMPTS && this.isCartItemUniqueViolation(error)) {
          continue;
        }

        throw this.rethrowAsHttpError(error);
      }
    }

    /* c8 ignore next */
    throw new ConflictException(INSUFFICIENT_STOCK_MESSAGE);
  }

  async updateItem(
    userId: string,
    itemId: string,
    dto: UpdateCartItemDto,
  ): Promise<CartItemResponseDto> {
    await this.requireUser(userId);

    const cart = await this.requireCart(userId);

    return this.cartRepository.runInTransaction(async (tx) => {
      const item = await this.cartRepository.findItemByIdAndCart(
        itemId,
        cart.id,
        tx,
      );

      if (item === null) {
        throw this.cartItemNotFound(itemId);
      }

      const inventory = await this.requireInventory(item.variantId, tx);

      if (dto.quantity > availableStock(inventory)) {
        throw new ConflictException(INSUFFICIENT_STOCK_MESSAGE);
      }

      const updated = await this.cartRepository.updateItemQuantity(
        item.id,
        dto.quantity,
        tx,
      );

      return CartItemResponseDto.fromCatalog(updated);
    });
  }

  async removeItem(userId: string, itemId: string): Promise<void> {
    await this.requireUser(userId);

    const cart = await this.requireCart(userId);
    const removed = await this.cartRepository.deleteItemByIdAndCart(
      itemId,
      cart.id,
    );

    if (removed === 0) {
      throw this.cartItemNotFound(itemId);
    }
  }

  async clearCart(userId: string): Promise<void> {
    await this.requireUser(userId);

    const cart = await this.cartRepository.findByUserId(userId);

    if (cart === null) {
      return;
    }

    await this.cartRepository.deleteItemsByCart(cart.id);
  }

  private async resolveCart(userId: string): Promise<CartWithItems> {
    const existing = await this.cartRepository.findByUserId(userId);

    if (existing !== null) {
      return existing;
    }

    try {
      return await this.cartRepository.createForUser(userId);
    } catch (error) {
      if (this.isCartUniqueViolation(error)) {
        const cart = await this.cartRepository.findByUserId(userId);

        if (cart !== null) {
          return cart;
        }
      }

      throw error;
    }
  }

  private async requireCart(userId: string): Promise<CartWithItems> {
    const cart = await this.cartRepository.findByUserId(userId);

    if (cart === null) {
      throw new NotFoundException(`Cart for user ${userId} does not exist`);
    }

    return cart;
  }

  private async requireUser(userId: string): Promise<void> {
    const user = await this.usersRepository.findById(userId);

    if (user === null) {
      throw new NotFoundException(`User ${userId} does not exist`);
    }
  }

  private async requireSellableVariant(variantId: string) {
    const variant = await this.productVariantsRepository.findById(variantId);

    if (variant === null) {
      throw new NotFoundException(
        `Product variant ${variantId} does not exist`,
      );
    }

    if (!variant.isActive) {
      throw new BadRequestException(VARIANT_INACTIVE_MESSAGE);
    }

    return variant;
  }

  private async requireInventory(
    variantId: string,
    tx?: CartTransactionClient,
  ) {
    const inventory = await this.inventoryRepository.findByVariantId(
      variantId,
      tx,
    );

    if (inventory === null) {
      throw new NotFoundException(
        `Inventory for product variant ${variantId} does not exist`,
      );
    }

    return inventory;
  }

  private async incrementLine(
    cartId: string,
    existing: CartItemCatalog,
    quantity: number,
    inventory: { quantity: number; reservedQuantity: number },
    tx: CartTransactionClient,
  ): Promise<CartItemCatalog> {
    const available = availableStock(inventory);

    if (existing.quantity + quantity > available) {
      throw new ConflictException(INSUFFICIENT_STOCK_MESSAGE);
    }

    const incremented =
      await this.cartRepository.incrementItemQuantityWithinAvailable(
        existing.id,
        quantity,
        available,
        tx,
      );

    if (incremented === 0) {
      const current = await this.cartRepository.findItemByIdAndCart(
        existing.id,
        cartId,
        tx,
      );

      if (current === null) {
        throw this.cartItemNotFound(existing.id);
      }

      throw new ConflictException(INSUFFICIENT_STOCK_MESSAGE);
    }

    const updated = await this.cartRepository.findItemByIdAndCart(
      existing.id,
      cartId,
      tx,
    );

    /* c8 ignore next */
    if (updated === null) {
      throw this.cartItemNotFound(existing.id);
    }

    return updated;
  }

  private cartItemNotFound(itemId: string): NotFoundException {
    return new NotFoundException(`Cart item ${itemId} does not exist`);
  }

  private rethrowAsHttpError(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (
        error.code === PRISMA_UNIQUE_CONSTRAINT_VIOLATION &&
        (this.isCartItemUniqueViolation(error) ||
          this.isCartUniqueViolation(error))
      ) {
        throw new ConflictException(CART_CHANGED_MESSAGE);
      }

      if (this.isVariantRestrictViolation(error)) {
        throw new ConflictException(VARIANT_RESTRICTED_MESSAGE);
      }
    }

    throw error;
  }

  private isCartItemUniqueViolation(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== PRISMA_UNIQUE_CONSTRAINT_VIOLATION
    ) {
      return false;
    }

    const target = error.meta?.['target'];

    if (Array.isArray(target)) {
      return (
        target.includes(CART_ID_FIELD) || target.includes(VARIANT_ID_FIELD)
      );
    }

    if (typeof target === 'string') {
      return (
        target.includes(CART_ID_FIELD) ||
        target.includes(CART_ID_COLUMN) ||
        target.includes(VARIANT_ID_FIELD) ||
        target.includes(VARIANT_ID_COLUMN)
      );
    }

    return error.meta?.['modelName'] === CART_ITEM_MODEL;
  }

  private isCartUniqueViolation(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== PRISMA_UNIQUE_CONSTRAINT_VIOLATION
    ) {
      return false;
    }

    const target = error.meta?.['target'];

    if (Array.isArray(target)) {
      return target.includes(USER_ID_FIELD);
    }

    if (typeof target === 'string') {
      return target === USER_ID_FIELD || target === USER_ID_COLUMN;
    }

    return error.meta?.['modelName'] === CART_MODEL;
  }

  private isVariantRestrictViolation(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== PRISMA_FOREIGN_KEY_CONSTRAINT_VIOLATION
    ) {
      return false;
    }

    const meta = error.meta as
      | {
          driverAdapterError?: {
            cause?: {
              originalCode?: string;
              constraint?: { index?: string };
            };
          };
          modelName?: string;
        }
      | undefined;

    if (meta?.['modelName'] !== CART_ITEM_MODEL) {
      return false;
    }

    const cause = meta?.driverAdapterError?.cause;

    return (
      cause?.originalCode === POSTGRES_FOREIGN_KEY_VIOLATION &&
      cause?.constraint?.index === CART_ITEMS_VARIANT_FK
    );
  }
}