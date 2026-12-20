import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { DeliveryService } from './delivery.service.js';

describe('DeliveryService.collectCod currency snapshots', () => {
  function make() {
    const repo: any = {
      findUserById: vi.fn().mockResolvedValue({ id: 'staff-1', role: 'DELIVERY_STAFF', status: 'ACTIVE' }),
      findAssignmentById: vi.fn().mockResolvedValue({
        id: 'as-1', orderId: 'ord-1', deliveryStaffId: 'staff-1', status: 'DELIVERED', endedAt: null,
        order: { id: 'ord-1', paymentMethod: 'COD', totalAmount: new Prisma.Decimal('4100'), currency: 'KHR' },
      }),
      findCodCollectionByOrderId: vi.fn().mockResolvedValue(null),
      runInTransaction: vi.fn(async (fn: any) => fn({})),
      lockOrderForUpdate: vi.fn().mockResolvedValue({ id: 'ord-1' }),
      lockAssignmentForUpdate: vi.fn().mockResolvedValue({ id: 'as-1', order_id: 'ord-1', delivery_staff_id: 'staff-1', status: 'DELIVERED', ended_at: null }),
      findOrderForCodCollection: vi.fn().mockResolvedValue({
        id: 'ord-1',
        paymentMethod: 'COD',
        totalAmount: new Prisma.Decimal('4100'),
        currency: 'KHR',
        baseCurrency: 'USD',
        totalAmountUsd: new Prisma.Decimal('1.00'),
        fxRateUsdToKhr: new Prisma.Decimal('4100.0000'),
        fxRateCapturedAt: new Date('2026-01-02T00:00:00.000Z'),
        fxRateSource: 'MANUAL_ADMIN_RATE',
      }),
      findPaymentForOrder: vi.fn().mockResolvedValue(null),
      markPaymentPaidForCodCollection: vi.fn(),
      createCodCollection: vi.fn().mockResolvedValue({
        id: 'col-1', orderId: 'ord-1', order: { orderNumber: 'ORD-1' }, amount: new Prisma.Decimal('4100'),
        currency: 'KHR', collectedAt: new Date(), collectedById: 'staff-1', notes: null, receiptProof: null,
      }),
    };
    const cloudinary: any = { upload: vi.fn(), deleteAsset: vi.fn() };
    const notifications: any = {};
    const svc = new DeliveryService(repo, cloudinary, notifications);
    return { svc, repo };
  }

  it('records KHR COD collection using original order FX snapshot (whole riel, no current rate)', async () => {
    const { svc, repo } = make();
    await svc.collectCod('staff-1', 'as-1', { amount: '4100', currency: 'KHR' } as any);

    expect(repo.createCodCollection).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '4100',
        currency: 'KHR',
        baseCurrency: 'USD',
        amountUsd: '1.00',
        fxRateUsdToKhr: '4100.0000',
        fxRateCapturedAt: new Date('2026-01-02T00:00:00.000Z'),
        fxRateSource: 'MANUAL_ADMIN_RATE',
      }),
      expect.anything(),
    );
  });

  it('rejects currency mismatch against original order', async () => {
    const { svc } = make();
    await expect(
      svc.collectCod('staff-1', 'as-1', { amount: '4100.00', currency: 'USD' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
