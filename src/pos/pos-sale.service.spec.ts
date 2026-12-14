import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { PosSaleService } from './pos-sale.service.js';
import { PosPaymentMethod } from './dto/create-pos-sale.dto.js';

const cashier = { id: 'cashier-1', email: 'cashier@example.com', role: 'CASHIER', firstName: 'Cash', lastName: 'Ier' } as any;
const variantId = '11111111-1111-4111-8111-111111111111';
const baseDto = (overrides: Record<string, unknown> = {}) => ({ items: [{ variantId, quantity: 2 }], paymentMethod: PosPaymentMethod.CASH, idempotencyKey: 'idem-1', note: 'counter sale', ...overrides } as any);
const makeVariant = (o: any = {}) => ({ id: variantId, sku: 'SKU-1', price: new Prisma.Decimal('10.00'), costPrice: new Prisma.Decimal('4.00'), costCurrency: 'USD', isActive: true, product: { id: 'p1', name: 'Shirt', isActive: true, status: 'ACTIVE' }, inventory: { id: 'inv-1', quantity: 10, reservedQuantity: 3 }, options: [{ optionName: 'Size', optionValue: 'M' }], ...o });
const makeOrder = (o: any = {}) => ({ id: 'order-1', orderNumber: 'ORD-20261211-ABC123', status: 'DELIVERED', subtotal: new Prisma.Decimal('20.00'), shippingFee: new Prisma.Decimal('0.00'), discountAmount: new Prisma.Decimal('0.00'), totalAmount: new Prisma.Decimal('20.00'), currency: 'USD', createdAt: new Date('2026-12-11T00:00:00Z'), ...o });
const makePayment = (o: any = {}) => ({ id: 'pay-1', provider: 'POS', paymentMethod: 'CASH', status: 'PAID', amount: new Prisma.Decimal('20.00'), currency: 'USD', transactionId: 'PS261211000000ABC123', paidAt: new Date('2026-12-11T00:00:00Z'), ...o });

describe('PosSaleService', () => {
  let prisma: any; let orderRepository: any; let orderNumberGenerator: any; let service: PosSaleService; let tx: any;
  beforeEach(() => {
    tx = { $queryRaw: vi.fn(), $executeRaw: vi.fn(), productVariant: { findMany: vi.fn() }, order: { create: vi.fn(), findUnique: vi.fn() }, payment: { create: vi.fn() }, inventoryMovement: { create: vi.fn() }, posSaleIdempotency: { update: vi.fn() }, user: { findUnique: vi.fn() } };
    prisma = { $transaction: vi.fn(async (cb: any) => cb(tx)) };
    orderRepository = { existsOrderNumber: vi.fn().mockResolvedValue(false) };
    orderNumberGenerator = { build: vi.fn().mockReturnValue('ORD-20261211-ABC123') };
    service = new PosSaleService(prisma, orderRepository, orderNumberGenerator);
  });
  function happy(variant = makeVariant(), order = makeOrder(), payment = makePayment()) {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variant.id }]).mockResolvedValueOnce([{ id: variant.inventory.id, quantity: variant.inventory.quantity, reserved_quantity: variant.inventory.reservedQuantity }]);
    tx.productVariant.findMany.mockResolvedValue([variant]);
    tx.order.create.mockResolvedValue(order);
    tx.payment.create.mockResolvedValue(payment);
    tx.$executeRaw.mockResolvedValueOnce(1);
    tx.inventoryMovement.create.mockResolvedValue({ id: 'mov-1' });
    tx.posSaleIdempotency.update.mockResolvedValue({});
  }

  it('creates cash walk-in sale, deducts physical stock, creates PAID payment and OUT movement', async () => {
    happy();
    const result = await service.createSale(baseDto(), cashier);
    expect(result.status).toBe('DELIVERED');
    expect(result.paymentStatus).toBe('PAID');
    expect(result.paymentMethod).toBe(PosPaymentMethod.CASH);
    expect(result.totalAmount).toBe('20.00');
    // userId is omitted (nullable relation) instead of being set to null
    expect(tx.order.create.mock.calls[0][0].data.userId).toBeUndefined();
    expect(tx.payment.create.mock.calls[0][0].data.status).toBe('PAID');
    expect(tx.payment.create.mock.calls[0][0].data.provider).toBe('POS');
    const m = tx.inventoryMovement.create.mock.calls[0][0].data;
    expect(m.movementType).toBe('OUT');
    expect(m.reason).toBe('POS_SALE');
    expect(m.previousPhysicalQuantity).toBe(10);
    expect(m.newPhysicalQuantity).toBe(8);
    expect(m.previousReservedQuantity).toBe(3);
  });

  it('creates card-terminal sale as PAID', async () => {
    happy(makeVariant({ inventory: { id: 'inv-1', quantity: 5, reservedQuantity: 0 } }), makeOrder({ totalAmount: new Prisma.Decimal('10.00'), subtotal: new Prisma.Decimal('10.00') }), makePayment({ paymentMethod: 'CARD_TERMINAL' }));
    const result = await service.createSale(baseDto({ paymentMethod: PosPaymentMethod.CARD_TERMINAL, items: [{ variantId, quantity: 1 }] }), cashier);
    expect(result.paymentMethod).toBe(PosPaymentMethod.CARD_TERMINAL);
    expect(tx.payment.create.mock.calls[0][0].data.paymentMethod).toBe('CARD_TERMINAL');
    expect(tx.payment.create.mock.calls[0][0].data.provider).toBe('POS');
  });

  describe('manual ABA Merchant QR', () => {
    const qrDto = (overrides: Record<string, unknown> = {}) =>
      baseDto({
        paymentMethod: PosPaymentMethod.QR_CODE,
        paymentProvider: 'ABA',
        paymentConfirmed: true,
        paymentReference: 'ABA-TX-9001',
        confirmedAmount: '20.00',
        confirmedCurrency: 'USD',
        ...overrides,
      });
    const resolve = (
      dto: Record<string, unknown> = {},
      total = new Prisma.Decimal('20.00'),
      currency = 'USD',
    ) =>
      (service as any).resolvePayment(
        qrDto(dto),
        total,
        currency,
        'ORD-20261211-ABC123',
        cashier,
        new Date('2026-12-11T00:00:00Z'),
      );

    it('records a cashier-verified sale under ABA, never ABA_PAYWAY', async () => {
      happy(
        makeVariant(),
        makeOrder({ paymentMethod: 'QR_CODE' }),
        makePayment({
          provider: 'ABA',
          paymentMethod: 'QR_CODE',
          providerReference: 'ABA-TX-9001',
        }),
      );

      const result = await service.createSale(qrDto(), cashier);

      expect(result.paymentMethod).toBe(PosPaymentMethod.QR_CODE);
      const data = tx.payment.create.mock.calls[0][0].data;
      expect(data.provider).toBe('ABA');
      expect(data.provider).not.toBe('ABA_PAYWAY');
      expect(data.paymentMethod).toBe('QR_CODE');
      expect(data.status).toBe('PAID');
      expect(data.providerReference).toBe('ABA-TX-9001');
      expect(data.amount).toBe('20.00');

      // The verification context names the authenticated cashier without
      // claiming an automatic ABA verification.
      const movement = tx.inventoryMovement.create.mock.calls[0][0].data;
      expect(movement.note).toContain('Manual ABA Merchant QR');
      expect(movement.note).toContain('cashier@example.com');
      expect(movement.note).toContain('ref ABA-TX-9001');
    });

    it('leaves the provider reference null when the cashier has none', async () => {
      happy(
        makeVariant(),
        makeOrder({ paymentMethod: 'QR_CODE' }),
        makePayment({
          provider: 'ABA',
          paymentMethod: 'QR_CODE',
          providerReference: null,
        }),
      );

      await service.createSale(
        qrDto({ paymentReference: undefined }),
        cashier,
      );

      const data = tx.payment.create.mock.calls[0][0].data;
      expect(data.providerReference).toBeNull();
      expect(tx.inventoryMovement.create.mock.calls[0][0].data.note).toContain(
        'ref not provided',
      );
    });

    it('rejects an unconfirmed QR (false or omitted) before any sale row is written', async () => {
      tx.$queryRaw
        .mockResolvedValueOnce([{ id: 'idem-row-1' }])
        .mockResolvedValueOnce([{ variant_id: variantId }]);
      tx.productVariant.findMany.mockResolvedValue([makeVariant()]);

      await expect(
        service.createSale(qrDto({ paymentConfirmed: false }), cashier),
      ).rejects.toBeInstanceOf(BadRequestException);

      tx.$queryRaw
        .mockResolvedValueOnce([{ id: 'idem-row-1' }])
        .mockResolvedValueOnce([{ variant_id: variantId }]);
      tx.productVariant.findMany.mockResolvedValue([makeVariant()]);

      await expect(
        service.createSale(qrDto({ paymentConfirmed: undefined }), cashier),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(tx.order.create).not.toHaveBeenCalled();
      expect(tx.payment.create).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });

    it('uses server-calculated variant prices instead of any client-supplied amount or cashier', async () => {
      happy(
        makeVariant({ price: new Prisma.Decimal('25.00') }),
        makeOrder({
          paymentMethod: 'QR_CODE',
          subtotal: new Prisma.Decimal('50.00'),
          totalAmount: new Prisma.Decimal('50.00'),
        }),
        makePayment({
          provider: 'ABA',
          paymentMethod: 'QR_CODE',
          amount: new Prisma.Decimal('50.00'),
          providerReference: 'ABA-TX-9001',
        }),
      );

      const spoofed = qrDto({
        confirmedAmount: '50.00',
        totalAmount: '1.00',
        amount: '1.00',
        cashierId: 'spoofed-cashier',
      });
      const result = await service.createSale(spoofed, cashier);

      expect(result.totalAmount).toBe('50.00');
      expect(result.cashier.id).toBe(cashier.id);
      expect(tx.order.create.mock.calls[0][0].data.totalAmount).toBe('50.00');
      expect(tx.payment.create.mock.calls[0][0].data.amount).toBe('50.00');
      expect(tx.inventoryMovement.create.mock.calls[0][0].data.createdByAdminId).toBe(cashier.id);
      expect(tx.inventoryMovement.create.mock.calls[0][0].data.reason).toBe('POS_SALE');
    });

    it('produces distinct idempotency hashes when any QR verification field changes', () => {
      const base = qrDto({ idempotencyKey: 'idem-qr-hash' });
      const baseHash = (service as any).hashRequest(base, 'idem-qr-hash');

      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', paymentMethod: PosPaymentMethod.CASH }), 'idem-qr-hash')).not.toBe(baseHash);
      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', paymentProvider: 'POS' }), 'idem-qr-hash')).not.toBe(baseHash);
      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', paymentConfirmed: false }), 'idem-qr-hash')).not.toBe(baseHash);
      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', confirmedAmount: '21.00' }), 'idem-qr-hash')).not.toBe(baseHash);
      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', confirmedCurrency: 'KHR' }), 'idem-qr-hash')).not.toBe(baseHash);
      expect((service as any).hashRequest(qrDto({ idempotencyKey: 'idem-qr-hash', paymentReference: 'ABA-TX-9002' }), 'idem-qr-hash')).not.toBe(baseHash);
    });

    it('rejects a confirmed amount that differs from the server total', () => {
      expect(() => resolve({ confirmedAmount: '19.99' })).toThrow(
        'The confirmed amount does not match the POS sale total.',
      );
    });

    it('rejects a confirmed currency that differs from the sale currency', () => {
      expect(() => resolve({ confirmedCurrency: 'KHR' })).toThrow(
        'The confirmed currency does not match the POS sale currency.',
      );
    });

    it('requires the ABA provider for a QR sale', () => {
      expect(() => resolve({ paymentProvider: 'POS' })).toThrow(
        'QR_CODE payments require the ABA provider.',
      );
      expect(() => resolve({ paymentProvider: undefined })).toThrow(
        'QR_CODE payments require the ABA provider.',
      );
    });

    it('does not allow the ABA provider on a cash or card sale', () => {
      expect(() =>
        (service as any).resolvePayment(
          baseDto({ paymentMethod: PosPaymentMethod.CASH, paymentProvider: 'ABA' }),
          new Prisma.Decimal('20.00'),
          'USD',
          'ORD-1',
          cashier,
          new Date(),
        ),
      ).toThrow('Only QR_CODE payments may use the ABA provider.');
    });

    it('replays the same QR request for an idempotency key instead of double charging', async () => {
      const dto = qrDto({ idempotencyKey: 'idem-qr-1' });
      happy();
      const first = await service.createSale(dto, cashier);

      const tx2: any = {
        $queryRaw: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([
            {
              id: 'idem-row-1',
              request_hash: (service as any).hashRequest(dto, 'idem-qr-1'),
              order_id: 'order-1',
              status: 'COMPLETED',
            },
          ]),
        order: {
          findUnique: vi.fn().mockResolvedValue({
            ...makeOrder({ paymentMethod: 'QR_CODE' }),
            items: [
              {
                variantId,
                productName: 'Shirt',
                sku: 'SKU-1',
                variantOptionsSnapshot: [],
                quantity: 2,
                unitPrice: new Prisma.Decimal('10.00'),
                lineTotal: new Prisma.Decimal('20.00'),
              },
            ],
            payments: [
              makePayment({
                provider: 'ABA',
                paymentMethod: 'QR_CODE',
                providerReference: 'ABA-TX-9001',
              }),
            ],
          }),
        },
        user: { findUnique: vi.fn().mockResolvedValue(cashier) },
      };
      prisma.$transaction.mockImplementationOnce(async (cb: any) => cb(tx2));

      const second = await service.createSale(dto, cashier);

      expect(second.orderId).toBe(first.orderId);
      expect(second.payment.provider).toBe('ABA');
      expect(second.payment.method).toBe('QR_CODE');
      expect(tx.order.create).toHaveBeenCalledTimes(1);
    });
  });

  it('rejects when available stock is insufficient (reserved stock protected)', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variantId }]);
    tx.productVariant.findMany.mockResolvedValue([makeVariant({ inventory: { id: 'inv-1', quantity: 10, reservedQuantity: 9 } })]);
    await expect(service.createSale(baseDto({ items: [{ variantId, quantity: 2 }] }), cashier)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.order.create).not.toHaveBeenCalled();
  });

  it('rejects when guarded stock update affects 0 rows', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variantId }]).mockResolvedValueOnce([{ id: 'inv-1', quantity: 10, reserved_quantity: 8 }]);
    tx.productVariant.findMany.mockResolvedValue([makeVariant()]);
    tx.order.create.mockResolvedValue(makeOrder());
    tx.payment.create.mockResolvedValue(makePayment());
    tx.$executeRaw.mockResolvedValueOnce(0);
    await expect(service.createSale(baseDto(), cashier)).rejects.toBeInstanceOf(ConflictException);
    expect(tx.inventoryMovement.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate variant IDs', async () => {
    await expect(service.createSale(baseDto({ items: [{ variantId, quantity: 1 }, { variantId, quantity: 2 }] }), cashier)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects invalid quantity', async () => {
    await expect(service.createSale(baseDto({ items: [{ variantId, quantity: 0 }] }), cashier)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects inactive variant', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variantId }]);
    tx.productVariant.findMany.mockResolvedValue([makeVariant({ isActive: false })]);
    await expect(service.createSale(baseDto(), cashier)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns existing sale for same idempotency key and same payload', async () => {
    happy();
    const first = await service.createSale(baseDto(), cashier);
    const tx2: any = { $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'idem-row-1', request_hash: (service as any).hashRequest(baseDto(), 'idem-1'), order_id: 'order-1', status: 'COMPLETED' }]), order: { findUnique: vi.fn().mockResolvedValue({ ...makeOrder(), items: [{ variantId, productName: 'Shirt', sku: 'SKU-1', variantOptionsSnapshot: [], quantity: 2, unitPrice: new Prisma.Decimal('10.00'), lineTotal: new Prisma.Decimal('20.00') }], payments: [makePayment()] }) }, user: { findUnique: vi.fn().mockResolvedValue(cashier) } };
    prisma.$transaction.mockImplementationOnce(async (cb: any) => cb(tx2));
    const second = await service.createSale(baseDto(), cashier);
    expect(second.orderId).toBe(first.orderId);
  });

  it('conflicts on same idempotency key with different payload', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'idem-row-1', request_hash: 'different-hash', order_id: 'order-1', status: 'COMPLETED' }]);
    await expect(service.createSale(baseDto({ note: 'different' }), cashier)).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not deduct stock when payment creation fails', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variantId }]);
    tx.productVariant.findMany.mockResolvedValue([makeVariant()]);
    tx.order.create.mockResolvedValue(makeOrder());
    tx.payment.create.mockRejectedValue(new Error('payment db failure'));
    await expect(service.createSale(baseDto(), cashier)).rejects.toThrow('payment db failure');
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('fails when movement creation fails (tx rolls back)', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: 'idem-row-1' }]).mockResolvedValueOnce([{ variant_id: variantId }]).mockResolvedValueOnce([{ id: 'inv-1', quantity: 10, reserved_quantity: 3 }]);
    tx.productVariant.findMany.mockResolvedValue([makeVariant()]);
    tx.order.create.mockResolvedValue(makeOrder());
    tx.payment.create.mockResolvedValue(makePayment());
    tx.$executeRaw.mockResolvedValueOnce(1);
    tx.inventoryMovement.create.mockRejectedValue(new Error('movement write failed'));
    await expect(service.createSale(baseDto(), cashier)).rejects.toThrow('movement write failed');
  });


  it('retries transient P2034 serialization conflict and succeeds', async () => {
    const err: any = new Prisma.PrismaClientKnownRequestError('conflict', { code: 'P2034', clientVersion: 'test' } as any);
    prisma.$transaction
      .mockRejectedValueOnce(err)
      .mockImplementationOnce(async (cb: any) => cb(tx));
    happy();
    const result = await service.createSale(baseDto({ idempotencyKey: 'idem-retry-p2034' }), cashier);
    expect(result.orderId).toBe('order-1');
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('returns completed sale after retryable 40001 when same key+payload already completed', async () => {
    const err: any = new Prisma.PrismaClientKnownRequestError('raw', { code: 'P2010', clientVersion: 'test', meta: { code: '40001' } } as any);
    prisma.$transaction.mockRejectedValueOnce(err);
    prisma.$queryRaw = vi.fn().mockResolvedValueOnce([{ request_hash: (service as any).hashRequest(baseDto({ idempotencyKey: 'idem-40001' }), 'idem-40001'), order_id: 'order-1', status: 'COMPLETED' }]);
    prisma.order = { findUnique: vi.fn().mockResolvedValue({ ...makeOrder(), items: [{ variantId, productName: 'Shirt', sku: 'SKU-1', variantOptionsSnapshot: [], quantity: 2, unitPrice: new Prisma.Decimal('10.00'), lineTotal: new Prisma.Decimal('20.00') }], payments: [makePayment()] }) };
    prisma.user = { findUnique: vi.fn().mockResolvedValue(cashier) };
    const result = await service.createSale(baseDto({ idempotencyKey: 'idem-40001' }), cashier);
    expect(result.orderId).toBe('order-1');
    expect(result.orderNumber).toBe('ORD-20261211-ABC123');
  });

  it('throws domain conflict after retryable 40001 when same key has different payload', async () => {
    const err: any = new Prisma.PrismaClientKnownRequestError('raw', { code: 'P2010', clientVersion: 'test', meta: { code: '40001' } } as any);
    prisma.$transaction.mockRejectedValueOnce(err);
    prisma.$queryRaw = vi.fn().mockResolvedValueOnce([{ request_hash: 'different', order_id: 'order-1', status: 'COMPLETED' }]);
    await expect(service.createSale(baseDto({ idempotencyKey: 'idem-hash' }), cashier)).rejects.toThrow('Idempotency key has already been used with a different payload.');
  });

  it('does not leak raw 40001 when retries exhausted and no completed sale exists', async () => {
    const err: any = Object.assign(new Error('Raw query failed. Code: `40001`.'), { code: '40001' });
    prisma.$transaction.mockRejectedValue(err);
    prisma.$queryRaw = vi.fn().mockResolvedValue([]); // no row
    await expect(service.createSale(baseDto({ idempotencyKey: 'idem-exhausted' }), cashier)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.createSale(baseDto({ idempotencyKey: 'idem-exhausted' }), cashier)).rejects.toThrow('POS sale conflicted with a concurrent request. Please retry.');
  });

  it('does not swallow unexpected database errors', async () => {
    prisma.$transaction.mockRejectedValue(new Error('disk on fire'));
    await expect(service.createSale(baseDto({ idempotencyKey: 'idem-unexpected' }), cashier)).rejects.toThrow('disk on fire');
  });
});
