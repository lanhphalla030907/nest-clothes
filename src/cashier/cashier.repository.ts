import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  CASHIER_ORDER_STATUS,
  CASHIER_PAYMENT_PROVIDERS,
  CASHIER_PAYMENT_STATUS,
  CASHIER_SHIPPING_PROVIDER_CODE,
} from './cashier.constants.js';

/** A half-open UTC window plus the optional cashier-facing filters. */
export interface CashierSaleFilters {
  fromUtc?: Date;
  toExclusiveUtc?: Date;
  paymentMethod?: string;
  search?: string;
}

/**
 * Read-only projections of completed POS sales.
 *
 * The same scope predicate is used by every query: order status `DELIVERED`,
 * the POS shipping marker, and one PAID payment from a POS provider. Nothing in
 * this repository can write to an order, payment, item or inventory row.
 */
@Injectable()
export class CashierRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findSales(
    filters: CashierSaleFilters,
    paging: { skip?: number; take?: number } = {},
  ) {
    return this.prisma.order.findMany({
      where: this.buildOrderWhere(filters),
      select: this.buildSelect(filters),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paging,
    });
  }

  async findSale(orderId: string, filters: CashierSaleFilters) {
    return this.prisma.order.findFirst({
      where: { id: orderId, ...this.buildOrderWhere(filters) },
      select: this.buildSelect(filters),
    });
  }

  async countSales(filters: CashierSaleFilters): Promise<number> {
    return this.prisma.order.count({ where: this.buildOrderWhere(filters) });
  }

  /**
   * The qualifying payment filter. `paidAt` is the reporting time: a sale is
   * counted when the money was evidenced, never when a subsequent job ran.
   */
  private buildPaymentWhere(filters: CashierSaleFilters): Prisma.PaymentWhereInput {
    return {
      status: CASHIER_PAYMENT_STATUS,
      provider: { in: [...CASHIER_PAYMENT_PROVIDERS] },
      ...(filters.paymentMethod
        ? { paymentMethod: filters.paymentMethod }
        : {}),
      ...(filters.fromUtc || filters.toExclusiveUtc
        ? {
            paidAt: {
              ...(filters.fromUtc ? { gte: filters.fromUtc } : {}),
              ...(filters.toExclusiveUtc ? { lt: filters.toExclusiveUtc } : {}),
            },
          }
        : {}),
    };
  }

  private buildOrderWhere(filters: CashierSaleFilters): Prisma.OrderWhereInput {
    const qualifyingPayment = this.buildPaymentWhere(filters);
    const search = filters.search?.trim();

    return {
      status: CASHIER_ORDER_STATUS,
      shippingProviderCode: CASHIER_SHIPPING_PROVIDER_CODE,
      payments: { some: qualifyingPayment },
      ...(search
        ? {
            OR: [
              { orderNumber: { contains: search, mode: 'insensitive' } },
              {
                payments: {
                  some: {
                    ...qualifyingPayment,
                    transactionId: { contains: search, mode: 'insensitive' },
                  },
                },
              },
            ],
          }
        : {}),
    };
  }

  private buildSelect(filters: CashierSaleFilters) {
    return {
      id: true,
      orderNumber: true,
      status: true,
      currency: true,
      totalAmount: true,
      subtotal: true,
      discountAmount: true,
      shippingFee: true,
      createdAt: true,
      items: {
        select: {
          productName: true,
          sku: true,
          variantOptionsSnapshot: true,
          quantity: true,
          unitPrice: true,
          lineTotal: true,
        },
      },
      // A POS sale has one recorded payment. If a duplicate exists, the
      // earliest PAID attempt is the authoritative one for reporting.
      payments: {
        where: this.buildPaymentWhere(filters),
        orderBy: [{ paidAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
        select: {
          transactionId: true,
          provider: true,
          paymentMethod: true,
          amount: true,
          currency: true,
          status: true,
          providerReference: true,
          paidAt: true,
        },
      },
    } satisfies Prisma.OrderSelect;
  }
}
