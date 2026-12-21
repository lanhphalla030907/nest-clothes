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
import { CashierController } from './cashier.controller.js';
import { CashierService } from './cashier.service.js';

const ADMIN_ID = 'a1b2c3d4-e5f6-4f70-8a9b-0c1d2e3f4a5b';
const CASHIER_ID = 'b2c3d4e5-f6a7-4b81-9c0d-1e2f3a4b5c6d';
const CUSTOMER_ID = 'c3d4e5f6-a7b8-4c92-8d1e-2f3a4b5c6d7e';
const DELIVERY_MANAGER_ID = 'd4e5f6a7-b8c9-4d03-9e2f-3a4b5c6d7e8f';
const DELIVERY_STAFF_ID = 'e5f6a7b8-c9d0-4e14-af3a-4b5c6d7e8f90';
const ORDER_ID = '11111111-1111-4111-8111-111111111111';

describe('CashierController RBAC metadata', () => {
  it('allows CASHIER and ADMIN on CashierController', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, CashierController);
    expect(roles).toEqual([Role.CASHIER, Role.ADMIN]);
  });
});

describe('CashierController (HTTP auth, RBAC & DTO validation)', () => {
  let app: INestApplication;
  let base: string;
  let identities: TestIdentityRegistry;
  let cashierService: {
    getDashboard: ReturnType<typeof vi.fn>;
    listSales: ReturnType<typeof vi.fn>;
    getSale: ReturnType<typeof vi.fn>;
  };

  beforeAll(async () => {
    identities = new TestIdentityRegistry();
    identities.register({
      id: ADMIN_ID,
      email: 'cashier-admin@example.test',
      role: Role.ADMIN,
      firstName: 'Admin',
      lastName: 'User',
    });
    identities.register({
      id: CASHIER_ID,
      email: 'cashier-staff@example.test',
      role: Role.CASHIER,
      firstName: 'Cashier',
      lastName: 'User',
    });
    identities.register({
      id: CUSTOMER_ID,
      email: 'cashier-customer@example.test',
      role: Role.CUSTOMER,
      firstName: 'Customer',
      lastName: 'User',
    });
    identities.register({
      id: DELIVERY_MANAGER_ID,
      email: 'cashier-dm@example.test',
      role: Role.DELIVERY_MANAGER,
      firstName: 'Delivery',
      lastName: 'Manager',
    });
    identities.register({
      id: DELIVERY_STAFF_ID,
      email: 'cashier-ds@example.test',
      role: Role.DELIVERY_STAFF,
      firstName: 'Delivery',
      lastName: 'Staff',
    });

    cashierService = {
      getDashboard: vi.fn().mockResolvedValue({
        timezone: 'Asia/Phnom_Penh',
        from: '2026-12-01',
        to: '2026-12-20',
        today: { date: '2026-12-20', currencies: [], methods: [] },
        dailySales: [],
        paymentMethods: [],
        recentTransactions: [],
      }),
      listSales: vi.fn().mockResolvedValue({
        items: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
      }),
      getSale: vi.fn().mockResolvedValue({
        orderId: ORDER_ID,
        orderNumber: 'ORD-20261220-ABC123',
        transactionId: 'PS261220120000XYZ123',
        dateTime: '2026-12-20T05:00:00.000Z',
        paymentMethod: 'CASH',
        currency: 'USD',
        totalAmount: '25.00',
        itemCount: 1,
        status: 'DELIVERED',
        subtotal: '25.00',
        discountAmount: '0.00',
        shippingFee: '0.00',
        provider: 'POS',
        providerReference: null,
        paidAt: '2026-12-20T05:00:00.000Z',
        items: [],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CashierController],
      providers: [
        ...identities.providers(),
        { provide: CashierService, useValue: cashierService },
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

  const request = (path: string, userId?: string, method = 'GET') =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(userId === undefined ? {} : identities.bearerHeaderFor(userId)),
      },
    });

  it('rejects unauthenticated callers with 401', async () => {
    const res = await request('/cashier/dashboard');
    expect(res.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it.each([CUSTOMER_ID, DELIVERY_MANAGER_ID, DELIVERY_STAFF_ID])(
    'forbids non-cashier/non-admin role %s from /cashier/dashboard',
    async (userId) => {
      const res = await request('/cashier/dashboard', userId);
      expect(res.status).toBe(HttpStatus.FORBIDDEN);
      expect(cashierService.getDashboard).not.toHaveBeenCalled();
    },
  );

  it('allows CASHIER to read dashboard, sales list, and sale detail', async () => {
    const dashRes = await request('/cashier/dashboard?from=2026-12-01&to=2026-12-20', CASHIER_ID);
    expect(dashRes.status).toBe(HttpStatus.OK);
    expect(cashierService.getDashboard).toHaveBeenCalledWith({
      from: '2026-12-01',
      to: '2026-12-20',
    });

    const listRes = await request(
      '/cashier/sales?page=2&limit=10&paymentMethod=QR_CODE&search=PS26',
      CASHIER_ID,
    );
    expect(listRes.status).toBe(HttpStatus.OK);
    expect(cashierService.listSales).toHaveBeenCalledWith({
      page: 2,
      limit: 10,
      paymentMethod: 'QR_CODE',
      search: 'PS26',
    });

    const detailRes = await request(`/cashier/sales/${ORDER_ID}`, CASHIER_ID);
    expect(detailRes.status).toBe(HttpStatus.OK);
    expect(cashierService.getSale).toHaveBeenCalledWith(ORDER_ID);
  });

  it('allows ADMIN to read cashier endpoints', async () => {
    const res = await request('/cashier/dashboard', ADMIN_ID);
    expect(res.status).toBe(HttpStatus.OK);
  });

  it('rejects invalid query params and invalid UUID param with 400', async () => {
    const badDate = await request('/cashier/dashboard?from=20-12-2026', CASHIER_ID);
    expect(badDate.status).toBe(HttpStatus.BAD_REQUEST);

    const badMethod = await request('/cashier/sales?paymentMethod=BITCOIN', CASHIER_ID);
    expect(badMethod.status).toBe(HttpStatus.BAD_REQUEST);

    const badId = await request('/cashier/sales/not-a-uuid', CASHIER_ID);
    expect(badId.status).toBe(HttpStatus.BAD_REQUEST);
  });

  it('exposes no mutation endpoints on completed sales', async () => {
    const postRes = await request('/cashier/sales', CASHIER_ID, 'POST');
    expect(postRes.status).toBe(HttpStatus.NOT_FOUND);

    const patchRes = await request(`/cashier/sales/${ORDER_ID}`, CASHIER_ID, 'PATCH');
    expect(patchRes.status).toBe(HttpStatus.NOT_FOUND);

    const delRes = await request(`/cashier/sales/${ORDER_ID}`, CASHIER_ID, 'DELETE');
    expect(delRes.status).toBe(HttpStatus.NOT_FOUND);
  });
});
