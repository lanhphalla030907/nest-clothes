import { ConflictException, Injectable } from '@nestjs/common';
import type { Inventory } from '../generated/prisma/client.js';
import { InventoryRepository } from '../inventory/repositories/inventory.repository.js';
import {
  OrderRepository,
  type OrderTransactionClient,
} from './repositories/order.repository.js';

/** How an order's reserved stock leaves the ledger. */
type StockMovement = 'release' | 'commit';

/** One variant's total requirement, after duplicate order lines are merged. */
interface VariantQuantity {
  variantId: string;
  quantity: number;
}


@Injectable()
export class OrderInventoryService {
  constructor(
    private readonly orderRepository: OrderRepository,
    private readonly inventoryRepository: InventoryRepository,
  ) {}


  releaseReservedForOrder(
    orderId: string,
    tx: OrderTransactionClient,
  ): Promise<void> {
    return this.applyForOrder(orderId, 'release', tx);
  }

  /**
   * Commits every reservation held by `orderId` when its stock ships.
   *
   * Both `quantity` and `reservedQuantity` fall by the order's per-variant total:
   * the units are no longer on hand and are no longer promised.
   *
   * @throws Conflict under the same conditions as
   *   {@link releaseReservedForOrder}, plus when the guarded commitment finds less
   *   physical stock or reservation than the order requires.
   */
  commitReservedForOrder(
    orderId: string,
    tx: OrderTransactionClient,
    context?: {
      orderId?: string;
      orderNumber?: string;
      adminId?: string;
      adminName?: string;
      adminEmail?: string;
    },
  ): Promise<void> {
    return this.applyForOrder(orderId, 'commit', tx, context);
  }

  /** Runs one movement for every variant of the order, in ascending id order. */
  private async applyForOrder(
    orderId: string,
    movement: StockMovement,
    tx: OrderTransactionClient,
    context?: {
      orderId?: string;
      orderNumber?: string;
      adminId?: string;
      adminName?: string;
      adminEmail?: string;
    },
  ): Promise<void> {
    const requirements = await this.requirementsForOrder(orderId, movement, tx);

    for (const { variantId, quantity } of requirements) {
      const changed =
        movement === 'release'
          ? await this.inventoryRepository.releaseReserved(
              variantId,
              quantity,
              tx,
            )
          : await this.inventoryRepository.commitReserved(
              variantId,
              quantity,
              tx,
              context,
            );

      if (changed !== 1) {
        throw new ConflictException(
          this.insufficientMessage(movement, variantId, quantity),
        );
      }
    }
  }

  private async requirementsForOrder(
    orderId: string,
    movement: StockMovement,
    tx: OrderTransactionClient,
  ): Promise<VariantQuantity[]> {
    const lines = await this.orderRepository.findItemQuantitiesByOrderId(
      orderId,
      tx,
    );

    if (lines.length === 0) {
      throw new ConflictException(
        `Order ${orderId} has no lines to ${movement}`,
      );
    }

    const totals = new Map<string, number>();

    for (const line of lines) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new ConflictException(
          `Order ${orderId} has an invalid quantity for product variant ${line.variantId}`,
        );
      }

      const total = (totals.get(line.variantId) ?? 0) + line.quantity;

      if (!Number.isSafeInteger(total)) {
        throw new ConflictException(
          `Order ${orderId} has too many units for product variant ${line.variantId}`,
        );
      }

      totals.set(line.variantId, total);
    }

    const requirements = [...totals.entries()]
      .sort(([left], [right]) => (left < right ? -1 : 1))
      .map(([variantId, quantity]) => ({ variantId, quantity }));

    await this.assertInventoryReady(requirements, tx);

    return requirements;
  }


  private async assertInventoryReady(
    requirements: VariantQuantity[],
    tx: OrderTransactionClient,
  ): Promise<void> {
    const rows = await this.inventoryRepository.findByVariantIds(
      requirements.map((requirement) => requirement.variantId),
      tx,
    );
    const byVariantId = new Map<string, Inventory>();

    for (const row of rows) {
      byVariantId.set(row.variantId, row);
    }

    for (const { variantId } of requirements) {
      const inventory = byVariantId.get(variantId);

      if (inventory === undefined) {
        throw new ConflictException(
          `Product variant ${variantId} has no inventory row`,
        );
      }

      if (
        !Number.isInteger(inventory.quantity) ||
        !Number.isInteger(inventory.reservedQuantity) ||
        inventory.quantity < 0 ||
        inventory.reservedQuantity < 0 ||
        inventory.reservedQuantity > inventory.quantity
      ) {
        throw new ConflictException(
          `Inventory for product variant ${variantId} is inconsistent`,
        );
      }
    }
  }

  private insufficientMessage(
    movement: StockMovement,
    variantId: string,
    quantity: number,
  ): string {
    return movement === 'release'
      ? `Reserved stock for product variant ${variantId} is insufficient to release ${quantity}`
      : `Stock for product variant ${variantId} is insufficient to commit ${quantity}`;
  }
}
