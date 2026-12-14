import 'dotenv/config';
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '../src/generated/prisma/enums.js';
import { OrderNumberGenerator } from '../src/orders/order-number.generator.js';
import { OrderRepository } from '../src/orders/repositories/order.repository.js';
import {
  CreatePosSaleDto,
  PosPaymentMethod,
  PosPaymentProvider,
} from '../src/pos/dto/create-pos-sale.dto.js';
import { PosSaleService } from '../src/pos/pos-sale.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const run = randomUUID().slice(0, 8);
const prisma = new PrismaService();
const orderRepository = new OrderRepository(prisma);
const orderNumberGenerator = new OrderNumberGenerator();
const service = new PosSaleService(prisma, orderRepository, orderNumberGenerator);

let cashierId: string;
let categoryId: string;
let productId: string;
let variantId: string;
let reservedVariantId: string;

const createdOrderIds: string[] = [];

const cashierUser = () => ({
  id: cashierId,
  email: `pos-cashier-${run}@example.test`,
  role: Role.CASHIER,
  firstName: 'Pos',
  lastName: `Cashier-${run}`,
});

function dto(overrides: Partial<CreatePosSaleDto> = {}): CreatePosSaleDto {
  return Object.assign(new CreatePosSaleDto(), {
    items: [{ variantId, quantity: 2 }],
    paymentMethod: PosPaymentMethod.CASH,
    idempotencyKey: `pos-int-${run}-${randomUUID()}`,
    ...overrides,
  });
}

beforeAll(async () => {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set — POS integration tests need PostgreSQL');
  }
  const databaseName = new URL(process.env.DATABASE_URL).pathname;
  if (!/test/i.test(databaseName)) {
    throw new Error(`Refusing to run POS fixtures against "${databaseName}"`);
  }

  await prisma.$connect();

  cashierId = randomUUID();
  await prisma.user.create({
    data: {
      id: cashierId,
      firstName: 'Pos',
      lastName: `Cashier-${run}`,
      email: `pos-cashier-${run}@example.test`,
      passwordHash: 'not-used-by-integration-tests',
      status: 'ACTIVE',
      role: Role.CASHIER,
    },
  });

  const category = await prisma.category.create({
    data: { name: `POS ${run}`, slug: `pos-${run}` },
    select: { id: true },
  });
  categoryId = category.id;

  const product = await prisma.product.create({
    data: {
      categoryId,
      name: `POS Shirt ${run}`,
      slug: `pos-shirt-${run}`,
      basePrice: '15.00',
      status: 'ACTIVE',
      isActive: true,
    },
    select: { id: true },
  });
  productId = product.id;

  const v1 = await prisma.productVariant.create({
    data: {
      productId,
      sku: `POS-${run}-1`,
      price: '15.00',
      isActive: true,
      inventory: { create: { quantity: 50, reservedQuantity: 0 } },
    },
    select: { id: true },
  });
  variantId = v1.id;

  const v2 = await prisma.productVariant.create({
    data: {
      productId,
      sku: `POS-${run}-2`,
      price: '20.00',
      isActive: true,
      inventory: { create: { quantity: 10, reservedQuantity: 8 } },
    },
    select: { id: true },
  });
  reservedVariantId = v2.id;
}, 120_000);

afterAll(async () => {
  if (createdOrderIds.length > 0) {
    await prisma.posSaleIdempotency.deleteMany({
      where: { cashierId },
    });
    await prisma.payment.deleteMany({
      where: { orderId: { in: createdOrderIds } },
    });
    await prisma.orderItem.deleteMany({
      where: { orderId: { in: createdOrderIds } },
    });
    await prisma.order.deleteMany({
      where: { id: { in: createdOrderIds } },
    });
  } else {
    await prisma.posSaleIdempotency.deleteMany({ where: { cashierId } });
  }
  await prisma.inventoryMovement.deleteMany({
    where: { variantId: { in: [variantId, reservedVariantId].filter(Boolean) } },
  });
  await prisma.inventory.deleteMany({
    where: { variantId: { in: [variantId, reservedVariantId].filter(Boolean) } },
  });
  await prisma.productVariant.deleteMany({ where: { productId } });
  await prisma.product.deleteMany({ where: { id: productId } });
  await prisma.category.deleteMany({ where: { id: categoryId } });
  await prisma.user.deleteMany({ where: { id: cashierId } });
  await prisma.$disconnect();
});

describe('PosSaleService (PostgreSQL integration)', () => {
  it('persists CASH, CARD_TERMINAL, and manual ABA QR_CODE sales against real DB constraints', async () => {
    const cashReceipt = await service.createSale(
      dto({ paymentMethod: PosPaymentMethod.CASH }),
      cashierUser(),
    );
    createdOrderIds.push(cashReceipt.orderId);
    expect(cashReceipt.payment.provider).toBe('POS');
    expect(cashReceipt.paymentMethod).toBe('CASH');

    const cardReceipt = await service.createSale(
      dto({ paymentMethod: PosPaymentMethod.CARD_TERMINAL }),
      cashierUser(),
    );
    createdOrderIds.push(cardReceipt.orderId);
    expect(cardReceipt.payment.provider).toBe('POS');
    expect(cardReceipt.paymentMethod).toBe('CARD_TERMINAL');

    const qrReceipt = await service.createSale(
      dto({
        paymentMethod: PosPaymentMethod.QR_CODE,
        paymentProvider: PosPaymentProvider.ABA,
        paymentConfirmed: true,
        paymentReference: 'ABA-INT-001',
        confirmedAmount: '30.00',
        confirmedCurrency: 'USD',
      }),
      cashierUser(),
    );
    createdOrderIds.push(qrReceipt.orderId);
    expect(qrReceipt.status).toBe('DELIVERED');
    expect(qrReceipt.paymentStatus).toBe('PAID');
    expect(qrReceipt.paymentMethod).toBe('QR_CODE');
    expect(qrReceipt.payment.provider).toBe('ABA');
    expect(qrReceipt.payment.providerReference).toBe('ABA-INT-001');
    expect(qrReceipt.totalAmount).toBe('30.00');

    const dbOrder = await prisma.order.findUnique({ where: { id: qrReceipt.orderId } });
    expect(dbOrder?.paymentMethod).toBe('QR_CODE');
    expect(dbOrder?.shippingProviderCode).toBe('POS');

    const movement = await prisma.inventoryMovement.findFirst({
      where: {
        variantId,
        note: { contains: qrReceipt.orderNumber },
      },
    });
    expect(movement?.reason).toBe('POS_SALE');
    expect(movement?.createdByAdminId).toBe(cashierId);
  });

  it('rejects invalid QR verification without creating partial DB rows or deducting stock', async () => {
    const invBefore = await prisma.inventory.findUnique({ where: { variantId } });
    const badKey = `bad-qr-${run}`;

    await expect(
      service.createSale(
        dto({
          idempotencyKey: badKey,
          paymentMethod: PosPaymentMethod.QR_CODE,
          paymentProvider: PosPaymentProvider.ABA,
          paymentConfirmed: false,
          confirmedAmount: '30.00',
          confirmedCurrency: 'USD',
        }),
        cashierUser(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const invAfter = await prisma.inventory.findUnique({ where: { variantId } });
    expect(invAfter?.quantity).toBe(invBefore?.quantity);

    const idemRow = await prisma.posSaleIdempotency.findUnique({
      where: { idempotencyKey_cashierId: { idempotencyKey: badKey, cashierId } },
    });
    expect(idemRow).toBeNull();
  });

  it('deducts inventory once and creates only one sale across concurrent duplicate QR requests', async () => {
    const invBefore = await prisma.inventory.findUnique({ where: { variantId } });
    const concurrentKey = `concurrent-qr-${run}`;
    const payload = dto({
      idempotencyKey: concurrentKey,
      items: [{ variantId, quantity: 3 }],
      paymentMethod: PosPaymentMethod.QR_CODE,
      paymentProvider: PosPaymentProvider.ABA,
      paymentConfirmed: true,
      confirmedAmount: '45.00',
      confirmedCurrency: 'USD',
    });

    const results = await Promise.all([
      service.createSale(payload, cashierUser()),
      service.createSale(payload, cashierUser()),
      service.createSale(payload, cashierUser()),
    ]);

    const uniqueOrderIds = new Set(results.map((r) => r.orderId));
    expect(uniqueOrderIds.size).toBe(1);
    const [orderId] = [...uniqueOrderIds];
    createdOrderIds.push(orderId);

    const invAfter = await prisma.inventory.findUnique({ where: { variantId } });
    expect(invAfter?.quantity).toBe((invBefore?.quantity ?? 0) - 3);

    const payments = await prisma.payment.findMany({ where: { orderId } });
    expect(payments).toHaveLength(1);
    expect(payments[0].provider).toBe('ABA');
    expect(payments[0].paymentMethod).toBe('QR_CODE');

    // Reusing the same idempotency key with altered verification data must conflict.
    await expect(
      service.createSale(
        dto({
          idempotencyKey: concurrentKey,
          items: [{ variantId, quantity: 3 }],
          paymentMethod: PosPaymentMethod.QR_CODE,
          paymentProvider: PosPaymentProvider.ABA,
          paymentConfirmed: true,
          paymentReference: 'DIFFERENT-REF',
          confirmedAmount: '45.00',
          confirmedCurrency: 'USD',
        }),
        cashierUser(),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('protects reserved online inventory from POS deductions', async () => {
    // reservedVariantId has quantity = 10, reservedQuantity = 8 -> available = 2
    await expect(
      service.createSale(
        dto({
          items: [{ variantId: reservedVariantId, quantity: 3 }],
          paymentMethod: PosPaymentMethod.QR_CODE,
          paymentProvider: PosPaymentProvider.ABA,
          paymentConfirmed: true,
          confirmedAmount: '60.00',
          confirmedCurrency: 'USD',
        }),
        cashierUser(),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const invAfterFail = await prisma.inventory.findUnique({
      where: { variantId: reservedVariantId },
    });
    expect(invAfterFail?.quantity).toBe(10);
    expect(invAfterFail?.reservedQuantity).toBe(8);

    const okReceipt = await service.createSale(
      dto({
        items: [{ variantId: reservedVariantId, quantity: 2 }],
        paymentMethod: PosPaymentMethod.QR_CODE,
        paymentProvider: PosPaymentProvider.ABA,
        paymentConfirmed: true,
        confirmedAmount: '40.00',
        confirmedCurrency: 'USD',
      }),
      cashierUser(),
    );
    createdOrderIds.push(okReceipt.orderId);

    const invAfterOk = await prisma.inventory.findUnique({
      where: { variantId: reservedVariantId },
    });
    expect(invAfterOk?.quantity).toBe(8);
    expect(invAfterOk?.reservedQuantity).toBe(8);
  });
});
