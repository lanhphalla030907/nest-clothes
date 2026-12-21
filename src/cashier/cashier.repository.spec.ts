import { describe, expect, it, vi } from 'vitest';
import { CashierRepository } from './cashier.repository.js';

describe('CashierRepository', () => {
  it('always scopes queries to DELIVERED POS orders with PAID POS/ABA payments', async () => {
    const prisma = {
      order: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
      },
    };
    const repo = new CashierRepository(prisma as any);

    await repo.findSales({ paymentMethod: 'QR_CODE', search: 'PS26' }, { skip: 0, take: 20 });

    const call = prisma.order.findMany.mock.calls[0][0];
    expect(call.where).toMatchObject({
      status: 'DELIVERED',
      shippingProviderCode: 'POS',
      payments: {
        some: {
          status: 'PAID',
          provider: { in: ['POS', 'ABA'] },
          paymentMethod: 'QR_CODE',
        },
      },
      OR: [
        { orderNumber: { contains: 'PS26', mode: 'insensitive' } },
        {
          payments: {
            some: {
              status: 'PAID',
              provider: { in: ['POS', 'ABA'] },
              paymentMethod: 'QR_CODE',
              transactionId: { contains: 'PS26', mode: 'insensitive' },
            },
          },
        },
      ],
    });
  });

  it('scopes findSale by both orderId and completed POS predicates', async () => {
    const prisma = {
      order: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const repo = new CashierRepository(prisma as any);

    await repo.findSale('order-123', {});

    const call = prisma.order.findFirst.mock.calls[0][0];
    expect(call.where).toMatchObject({
      id: 'order-123',
      status: 'DELIVERED',
      shippingProviderCode: 'POS',
      payments: {
        some: {
          status: 'PAID',
          provider: { in: ['POS', 'ABA'] },
        },
      },
    });
  });
});
