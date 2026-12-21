import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { PosPaymentMethod } from '../pos/dto/create-pos-sale.dto.js';
import { CashierService } from './cashier.service.js';

const makeSaleRow = (overrides: {
  id?: string;
  orderNumber?: string;
  currency?: string;
  amount?: string;
  paymentMethod?: string;
  provider?: string;
  transactionId?: string;
  providerReference?: string | null;
  paidAt?: Date;
  createdAt?: Date;
  quantities?: number[];
} = {}) => {
  const currency = overrides.currency ?? 'USD';
  const amount = overrides.amount ?? '25.00';
  const paidAt = overrides.paidAt ?? new Date('2026-12-20T05:00:00.000Z');
  const quantities = overrides.quantities ?? [2];
  return {
    id: overrides.id ?? '11111111-1111-4111-8111-111111111111',
    orderNumber: overrides.orderNumber ?? 'ORD-20261220-001',
    status: 'DELIVERED',
    currency,
    totalAmount: new Prisma.Decimal(amount),
    subtotal: new Prisma.Decimal(amount),
    discountAmount: new Prisma.Decimal('0.00'),
    shippingFee: new Prisma.Decimal('0.00'),
    createdAt: overrides.createdAt ?? paidAt,
    items: quantities.map((qty, index) => ({
      productName: `Item ${index + 1}`,
      sku: `SKU-${index + 1}`,
      variantOptionsSnapshot: [{ optionName: 'Size', optionValue: 'M' }],
      quantity: qty,
      unitPrice: new Prisma.Decimal('10.00'),
      lineTotal: new Prisma.Decimal(String(10 * qty)),
    })),
    payments: [
      {
        transactionId: overrides.transactionId ?? 'PS261220120000AAA111',
        provider: overrides.provider ?? 'POS',
        paymentMethod: overrides.paymentMethod ?? PosPaymentMethod.CASH,
        amount: new Prisma.Decimal(amount),
        currency,
        status: 'PAID',
        providerReference: overrides.providerReference ?? null,
        paidAt,
      },
    ],
  };
};

describe('CashierService', () => {
  let repository: {
    findSales: ReturnType<typeof vi.fn>;
    findSale: ReturnType<typeof vi.fn>;
    countSales: ReturnType<typeof vi.fn>;
  };
  let service: CashierService;

  beforeEach(() => {
    repository = {
      findSales: vi.fn().mockResolvedValue([]),
      findSale: vi.fn().mockResolvedValue(null),
      countSales: vi.fn().mockResolvedValue(0),
    };
    service = new CashierService(repository as any);
  });

  it('keeps USD and KHR separate and buckets payment methods and daily sales in Asia/Phnom_Penh', async () => {
    const usdCash = makeSaleRow({
      id: '11111111-1111-4111-8111-111111111111',
      currency: 'USD',
      amount: '40.00',
      paymentMethod: PosPaymentMethod.CASH,
      quantities: [1, 2],
      paidAt: new Date('2026-12-20T03:00:00.000Z'), // 10:00 Phnom Penh
    });
    const usdQr = makeSaleRow({
      id: '22222222-2222-4222-8222-222222222222',
      currency: 'USD',
      amount: '25.50',
      paymentMethod: PosPaymentMethod.QR_CODE,
      provider: 'ABA',
      transactionId: 'PS261220110000BBB222',
      quantities: [1],
      paidAt: new Date('2026-12-20T18:00:00.000Z'), // Dec 21 01:00 Phnom Penh!
    });
    const khrCash = makeSaleRow({
      id: '33333333-3333-4333-8333-333333333333',
      currency: 'KHR',
      amount: '82000.00',
      paymentMethod: PosPaymentMethod.CASH,
      transactionId: 'PS261220120000CCC333',
      quantities: [2],
      paidAt: new Date('2026-12-20T04:00:00.000Z'),
    });

    repository.findSales
      .mockResolvedValueOnce([usdQr, khrCash, usdCash]) // rangeRows
      .mockResolvedValueOnce([khrCash, usdCash]); // todayRows

    const result = await service.getDashboard({
      from: '2026-12-20',
      to: '2026-12-21',
    });

    expect(result.timezone).toBe('Asia/Phnom_Penh');
    expect(result.today.currencies).toEqual([
      {
        currency: 'KHR',
        totalAmount: '82000.00',
        transactionCount: 1,
        itemCount: 2,
      },
      {
        currency: 'USD',
        totalAmount: '40.00',
        transactionCount: 1,
        itemCount: 3,
      },
    ]);
    expect(result.today.methods).toEqual([
      {
        currency: 'KHR',
        method: PosPaymentMethod.CASH,
        count: 1,
        amount: '82000.00',
      },
      {
        currency: 'USD',
        method: PosPaymentMethod.CASH,
        count: 1,
        amount: '40.00',
      },
    ]);
    expect(result.dailySales).toEqual([
      {
        date: '2026-12-20',
        currency: 'KHR',
        totalAmount: '82000.00',
        transactionCount: 1,
      },
      {
        date: '2026-12-20',
        currency: 'USD',
        totalAmount: '40.00',
        transactionCount: 1,
      },
      {
        date: '2026-12-21',
        currency: 'USD',
        totalAmount: '25.50',
        transactionCount: 1,
      },
    ]);
    expect(result.paymentMethods).toEqual([
      {
        currency: 'KHR',
        method: PosPaymentMethod.CASH,
        count: 1,
        amount: '82000.00',
      },
      {
        currency: 'USD',
        method: PosPaymentMethod.CASH,
        count: 1,
        amount: '40.00',
      },
      {
        currency: 'USD',
        method: PosPaymentMethod.QR_CODE,
        count: 1,
        amount: '25.50',
      },
    ]);
    expect(result.recentTransactions).toHaveLength(3);
  });

  it('lists paginated POS sales with filters', async () => {
    const sale = makeSaleRow({ provider: 'ABA', paymentMethod: PosPaymentMethod.QR_CODE });
    repository.countSales.mockResolvedValue(1);
    repository.findSales.mockResolvedValue([sale]);

    const response = await service.listSales({
      page: 1,
      limit: 20,
      from: '2026-12-20',
      to: '2026-12-20',
      paymentMethod: PosPaymentMethod.QR_CODE,
      search: 'PS26',
    });

    expect(repository.countSales).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: PosPaymentMethod.QR_CODE,
        search: 'PS26',
        fromUtc: new Date('2026-12-19T17:00:00.000Z'),
        toExclusiveUtc: new Date('2026-12-20T17:00:00.000Z'),
      }),
    );
    expect(response.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
    expect(response.items[0]).toMatchObject({
      orderId: sale.id,
      transactionId: 'PS261220120000AAA111',
      paymentMethod: PosPaymentMethod.QR_CODE,
      currency: 'USD',
      totalAmount: '25.00',
      itemCount: 2,
      status: 'DELIVERED',
    });
  });

  it('returns sale detail and throws NotFoundException when absent', async () => {
    await expect(service.getSale('missing')).rejects.toThrow(NotFoundException);

    const sale = makeSaleRow({
      paymentMethod: PosPaymentMethod.QR_CODE,
      provider: 'ABA',
      providerReference: 'ABA-REF-99',
    });
    repository.findSale.mockResolvedValue(sale);

    const detail = await service.getSale(sale.id);
    expect(detail.provider).toBe('ABA');
    expect(detail.providerReference).toBe('ABA-REF-99');
    expect(detail.items).toEqual([
      {
        productName: 'Item 1',
        sku: 'SKU-1',
        options: [{ optionName: 'Size', optionValue: 'M' }],
        quantity: 2,
        unitPrice: '10.00',
        lineTotal: '20.00',
      },
    ]);
  });
});
