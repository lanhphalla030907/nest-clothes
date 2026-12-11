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
