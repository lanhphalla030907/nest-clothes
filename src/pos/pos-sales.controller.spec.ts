import 'reflect-metadata';
import {
  HttpStatus,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestIdentityRegistry } from '../../test/support/auth-fixtures.js';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { Role } from '../generated/prisma/enums.js';
import { PosPaymentMethod } from './dto/create-pos-sale.dto.js';
import { PosSalesController } from './pos-sales.controller.js';
import { PosSaleService } from './pos-sale.service.js';
import { PosController } from './pos.controller.js';

const ADMIN_ID = 'a1b2c3d4-e5f6-4f70-8a9b-0c1d2e3f4a5b';
const CASHIER_ID = 'b2c3d4e5-f6a7-4b81-9c0d-1e2f3a4b5c6d';
const CUSTOMER_ID = 'c3d4e5f6-a7b8-4c92-8d1e-2f3a4b5c6d7e';
const DELIVERY_MANAGER_ID = 'd4e5f6a7-b8c9-4d03-9e2f-3a4b5c6d7e8f';
const DELIVERY_STAFF_ID = 'e5f6a7b8-c9d0-4e14-af3a-4b5c6d7e8f90';
const VARIANT_ID = '11111111-1111-4111-8111-111111111111';

describe('POS controllers RBAC metadata', () => {
  it('allows ADMIN and CASHIER on POS sale endpoint', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, PosSalesController);
    expect(roles).toEqual([Role.ADMIN, Role.CASHIER]);
  });

  it('allows ADMIN and CASHIER on POS catalog endpoint', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, PosController);
    expect(roles).toEqual([Role.ADMIN, Role.CASHIER]);
  });
});

describe('PosSalesController (HTTP auth & DTO validation)', () => {
  let app: INestApplication;
  let base: string;
  let identities: TestIdentityRegistry;
  let posSaleService: { createSale: ReturnType<typeof vi.fn> };

  const validQrPayload = {
    items: [{ variantId: VARIANT_ID, quantity: 2 }],
    paymentMethod: PosPaymentMethod.QR_CODE,
    paymentProvider: 'ABA',
    paymentConfirmed: true,
    paymentReference: 'ABA-REF-100',
    confirmedAmount: '20.00',
    confirmedCurrency: 'USD',
    idempotencyKey: 'idem-http-1',
  };

  beforeAll(async () => {
    identities = new TestIdentityRegistry();
    identities.register({
      id: ADMIN_ID,
      email: 'pos-admin@example.test',
      role: Role.ADMIN,
      firstName: 'Pos',
      lastName: 'Admin',
    });
    identities.register({
      id: CASHIER_ID,
      email: 'pos-cashier@example.test',
      role: Role.CASHIER,
      firstName: 'Pos',
      lastName: 'Cashier',
    });
    identities.register({
      id: CUSTOMER_ID,
      email: 'pos-customer@example.test',
      role: Role.CUSTOMER,
      firstName: 'Pos',
      lastName: 'Customer',
    });
    identities.register({
      id: DELIVERY_MANAGER_ID,
      email: 'pos-dm@example.test',
      role: Role.DELIVERY_MANAGER,
      firstName: 'Pos',
      lastName: 'Manager',
    });
    identities.register({
      id: DELIVERY_STAFF_ID,
      email: 'pos-ds@example.test',
      role: Role.DELIVERY_STAFF,
      firstName: 'Pos',
      lastName: 'Staff',
    });

    posSaleService = {
      createSale: vi.fn().mockResolvedValue({
        orderId: 'order-1',
        orderNumber: 'ORD-20261213-ABC123',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PosSalesController],
      providers: [
        ...identities.providers(),
        { provide: PosSaleService, useValue: posSaleService },
      ],
    }).compile();

    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    base = await app.getUrl();
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const postSale = (body: unknown, userId?: string) =>
    fetch(`${base}/pos/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(userId === undefined ? {} : identities.bearerHeaderFor(userId)),
      },
      body: JSON.stringify(body),
    });

  it('allows ADMIN to create a POS sale and passes the authenticated user', async () => {
    const res = await postSale(validQrPayload, ADMIN_ID);
    expect(res.status).toBe(HttpStatus.CREATED);
    expect(posSaleService.createSale).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentMethod: 'QR_CODE',
        paymentProvider: 'ABA',
        paymentConfirmed: true,
      }),
      expect.objectContaining({ id: ADMIN_ID, role: Role.ADMIN }),
    );
  });

  it('allows CASHIER to create a POS sale and passes the authenticated user', async () => {
    const res = await postSale(validQrPayload, CASHIER_ID);
    expect(res.status).toBe(HttpStatus.CREATED);
    expect(posSaleService.createSale).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethod: 'QR_CODE' }),
      expect.objectContaining({ id: CASHIER_ID, role: Role.CASHIER }),
    );
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await postSale(validQrPayload);
    expect(res.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(posSaleService.createSale).not.toHaveBeenCalled();
  });

  it.each([
    ['CUSTOMER', CUSTOMER_ID],
    ['DELIVERY_MANAGER', DELIVERY_MANAGER_ID],
    ['DELIVERY_STAFF', DELIVERY_STAFF_ID],
  ])('forbids %s from creating POS sales with 403', async (_label, userId) => {
    const res = await postSale(validQrPayload, userId);
    expect(res.status).toBe(HttpStatus.FORBIDDEN);
    expect(posSaleService.createSale).not.toHaveBeenCalled();
  });

  it.each([
    ['unknown totalAmount', { ...validQrPayload, totalAmount: '1.00' }],
    ['unknown cashierId', { ...validQrPayload, cashierId: CUSTOMER_ID }],
    ['unknown paymentStatus', { ...validQrPayload, paymentStatus: 'PAID' }],
    ['invalid paymentMethod', { ...validQrPayload, paymentMethod: 'BITCOIN' }],
    ['invalid paymentProvider', { ...validQrPayload, paymentProvider: 'ABA_PAYWAY' }],
    ['invalid confirmedAmount', { ...validQrPayload, confirmedAmount: '-5.00' }],
    ['invalid confirmedCurrency', { ...validQrPayload, confirmedCurrency: 'US' }],
  ])('rejects %s with 400 Bad Request', async (_label, payload) => {
    const res = await postSale(payload, CASHIER_ID);
    expect(res.status).toBe(HttpStatus.BAD_REQUEST);
    expect(posSaleService.createSale).not.toHaveBeenCalled();
  });
});
