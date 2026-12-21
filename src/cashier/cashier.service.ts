import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { toMoneyString } from '../common/utils/money.js';
import {
  addCalendarDays,
  resolveFinanceRange,
  startOfReportingDayUtc,
  todayInReportingTimeZone,
} from '../finance/finance.utils.js';
import { PosPaymentMethod } from '../pos/dto/create-pos-sale.dto.js';
import { CASHIER_RECENT_TRANSACTION_LIMIT } from './cashier.constants.js';
import type { CashierDashboardQueryDto } from './dto/cashier-dashboard-query.dto.js';
import type { CashierSalesQueryDto } from './dto/cashier-sales-query.dto.js';
import {
  CashierRepository,
  type CashierSaleFilters,
} from './cashier.repository.js';
import type {
  CashierCurrencyTotals,
  CashierDashboardResponse,
  CashierDailySale,
  CashierMethodTotals,
  CashierSaleDetail,
  CashierSaleRow,
  CashierSalesResponse,
} from './cashier.types.js';

type SaleRecord = Awaited<
  ReturnType<CashierRepository['findSales']>
>[number];

interface Totals {
  amount: Prisma.Decimal;
  transactionCount: number;
  itemCount: number;
  methods: Map<string, { count: number; amount: Prisma.Decimal }>;
}

const newTotals = (): Totals => ({
  amount: new Prisma.Decimal(0),
  transactionCount: 0,
  itemCount: 0,
  methods: new Map(),
});

/**
 * Read-only cashier reporting.
 *
 * Every figure comes from a completed POS sale: order `DELIVERED`, POS shipping
 * marker and one PAID payment under the POS or ABA provider. Dates are bucketed
 * in the same `Asia/Phnom_Penh` reporting timezone the finance module uses, and
 * currencies stay separate from the payment row through to the response.
 */
@Injectable()
export class CashierService {
  constructor(private readonly repository: CashierRepository) {}

  async getDashboard(
    query: CashierDashboardQueryDto,
  ): Promise<CashierDashboardResponse> {
    const range = resolveFinanceRange({ from: query.from, to: query.to });
    const today = todayInReportingTimeZone();
    const todayFilters: CashierSaleFilters = {
      fromUtc: startOfReportingDayUtc(today),
      toExclusiveUtc: startOfReportingDayUtc(addCalendarDays(today, 1)),
    };

    const [rangeRows, todayRows] = await Promise.all([
      this.repository.findSales({
        fromUtc: range.fromUtc,
        toExclusiveUtc: range.toExclusiveUtc,
      }),
      this.repository.findSales(todayFilters),
    ]);

    const todayTotals = this.groupByCurrency(todayRows);
    const rangeTotals = this.groupByCurrency(rangeRows);

    return {
      timezone: range.timezone,
      from: range.from,
      to: range.to,
      today: {
        date: today,
        currencies: this.currencyTotals(todayTotals),
        methods: this.methodTotals(todayTotals),
      },
      dailySales: this.dailySales(rangeRows),
      paymentMethods: this.methodTotals(rangeTotals),
      recentTransactions: rangeRows
        .map((row) => this.toRow(row))
        .filter((row): row is CashierSaleRow => row !== null)
        .slice(0, CASHIER_RECENT_TRANSACTION_LIMIT),
    };
  }

  async listSales(query: CashierSalesQueryDto): Promise<CashierSalesResponse> {
    const filters = this.salesFilters(query);
    const [total, rows] = await Promise.all([
      this.repository.countSales(filters),
      this.repository.findSales(filters, {
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);

    return {
      items: rows
        .map((row) => this.toRow(row))
        .filter((row): row is CashierSaleRow => row !== null),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getSale(orderId: string): Promise<CashierSaleDetail> {
    const row = await this.repository.findSale(orderId, {});
    if (!row || row.payments.length === 0) {
      throw new NotFoundException('POS sale not found');
    }
    const base = this.toRow(row);
    if (!base) {
      throw new NotFoundException('POS sale not found');
    }
    const payment = row.payments[0];

    return {
      ...base,
      subtotal: toMoneyString(row.subtotal),
      discountAmount: toMoneyString(row.discountAmount),
      shippingFee: toMoneyString(row.shippingFee),
      provider: payment.provider,
      providerReference: payment.providerReference ?? null,
      paidAt: payment.paidAt ? payment.paidAt.toISOString() : null,
      items: row.items.map((item) => ({
        productName: item.productName,
        sku: item.sku,
        options: this.optionsOf(item.variantOptionsSnapshot),
        quantity: item.quantity,
        unitPrice: toMoneyString(item.unitPrice),
        lineTotal: toMoneyString(item.lineTotal),
      })),
    };
  }

  private salesFilters(query: CashierSalesQueryDto): CashierSaleFilters {
    if (!query.from && !query.to) {
      return {
        paymentMethod: query.paymentMethod,
        search: query.search,
      };
    }
    const range = resolveFinanceRange({ from: query.from, to: query.to });
    return {
      fromUtc: range.fromUtc,
      toExclusiveUtc: range.toExclusiveUtc,
      paymentMethod: query.paymentMethod,
      search: query.search,
    };
  }

  private groupByCurrency(rows: SaleRecord[]): Map<string, Totals> {
    const grouped = new Map<string, Totals>();
    for (const row of rows) {
      const payment = row.payments[0];
      if (!payment) continue;

      const currency = payment.currency || row.currency;
      const totals = grouped.get(currency) ?? newTotals();
      totals.amount = totals.amount.plus(payment.amount);
      totals.transactionCount += 1;
      totals.itemCount += row.items.reduce((sum, item) => sum + item.quantity, 0);

      const method = payment.paymentMethod || PosPaymentMethod.CASH;
      const methodTotals = totals.methods.get(method) ?? {
        count: 0,
        amount: new Prisma.Decimal(0),
      };
      methodTotals.count += 1;
      methodTotals.amount = methodTotals.amount.plus(payment.amount);
      totals.methods.set(method, methodTotals);

      grouped.set(currency, totals);
    }
    return grouped;
  }

  private currencyTotals(grouped: Map<string, Totals>): CashierCurrencyTotals[] {
    return [...grouped.entries()]
      .map(([currency, totals]) => ({
        currency,
        totalAmount: toMoneyString(totals.amount),
        transactionCount: totals.transactionCount,
        itemCount: totals.itemCount,
      }))
      .sort((a, b) => a.currency.localeCompare(b.currency));
  }

  private methodTotals(grouped: Map<string, Totals>): CashierMethodTotals[] {
    return [...grouped.entries()]
      .flatMap(([currency, totals]) =>
        [...totals.methods.entries()].map(([method, value]) => ({
          currency,
          method: method as PosPaymentMethod,
          count: value.count,
          amount: toMoneyString(value.amount),
        })),
      )
      .sort(
        (a, b) =>
          a.currency.localeCompare(b.currency) ||
          a.method.localeCompare(b.method),
      );
  }

  private dailySales(rows: SaleRecord[]): CashierDailySale[] {
    const buckets = new Map<string, { amount: Prisma.Decimal; count: number }>();
    for (const row of rows) {
      const payment = row.payments[0];
      if (!payment || !payment.paidAt) continue;

      const date = todayInReportingTimeZone(payment.paidAt);
      const currency = payment.currency || row.currency;
      const key = `${date}|${currency}`;
      const bucket = buckets.get(key) ?? {
        amount: new Prisma.Decimal(0),
        count: 0,
      };
      bucket.amount = bucket.amount.plus(payment.amount);
      bucket.count += 1;
      buckets.set(key, bucket);
    }

    return [...buckets.entries()]
      .map(([key, bucket]) => {
        const [date, currency] = key.split('|');
        return {
          date,
          currency,
          totalAmount: toMoneyString(bucket.amount),
          transactionCount: bucket.count,
        };
      })
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency),
      );
  }

  private toRow(row: SaleRecord): CashierSaleRow | null {
    const payment = row.payments[0];
    if (!payment) return null;

    return {
      orderId: row.id,
      orderNumber: row.orderNumber,
      transactionId: payment.transactionId,
      dateTime: (payment.paidAt ?? row.createdAt).toISOString(),
      paymentMethod: payment.paymentMethod || PosPaymentMethod.CASH,
      currency: payment.currency || row.currency,
      totalAmount: toMoneyString(payment.amount),
      itemCount: row.items.reduce((sum, item) => sum + item.quantity, 0),
      status: row.status,
    };
  }

  private optionsOf(value: unknown): Array<{ optionName: string; optionValue: string }> {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (option): option is { optionName: string; optionValue: string } =>
        typeof option === 'object' &&
        option !== null &&
        typeof (option as { optionName?: unknown }).optionName === 'string' &&
        typeof (option as { optionValue?: unknown }).optionValue === 'string',
    );
  }
}
