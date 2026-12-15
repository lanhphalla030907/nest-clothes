import {
  BadGatewayException,
  HttpStatus,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { LomorThrottlerGuard } from '../common/rate-limit/lomor-throttler.guard.js';
import {
  createThrottlerOptions,
  parseTrustedProxySetting,
  RATE_LIMIT_POLICIES,
} from '../common/rate-limit/rate-limit.config.js';
import type { OrderRepository, OrderWithItems } from '../orders/repositories/order.repository.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import { TransactionIdGenerator } from './payment-transaction-id.generator.js';
import type { Payment, PaymentRepository } from './repositories/payment.repository.js';
import type { PaywayService } from './payway/payway.service.js';
import type { PaywayTransactionCheck } from './payway/payway.types.js';

const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const PAYMENT_ID = '44444444-4444-4444-8444-444444444444';
const TRANSACTION_ID = 'PW261004153007ABC123';
const TOTAL = new Prisma.Decimal('129.00');

const makeOrder = (overrides: Record<string, unknown> = {}): OrderWithItems =>
  ({
    id: ORDER_ID,
    userId: '11111111-1111-4111-8111-111111111111',
    orderNumber: 'ORD-20261004-ABC123',
    status: 'PENDING',
    currency: 'USD',
    totalAmount: TOTAL,
    paymentMethod: 'ABA_PAYWAY',
    ...overrides,
  }) as unknown as OrderWithItems;

const makePayment = (overrides: Partial<Payment> = {}): Payment =>
  ({
    id: PAYMENT_ID,
    orderId: ORDER_ID,
    provider: 'ABA_PAYWAY',
    transactionId: TRANSACTION_ID,
    status: 'PENDING',
    amount: TOTAL,
    currency: 'USD',
    paymentMethod: null,
    providerReference: null,
    paidAt: null,
    qrPayload: null,
    ...overrides,
  }) as unknown as Payment;

const makeCollectedCheck = (
  overrides: Partial<PaywayTransactionCheck> = {},
): PaywayTransactionCheck => ({
  paymentStatusCode: 0,
  paymentStatus: 'APPROVED',
  totalAmount: TOTAL,
  paymentAmount: TOTAL,
  paymentCurrency: 'USD',
  apv: 'APV123',
  transactionDate: '2026-10-04T15:30:07.000Z',
  ...overrides,
});

function createMocks() {
  const payments = {
    findPendingByOrderId: vi.fn().mockResolvedValue(null),
    findById: vi.fn().mockResolvedValue(makePayment()),
    findByTransactionId: vi.fn().mockResolvedValue(makePayment()),
    createPending: vi.fn().mockResolvedValue(makePayment()),
    attachQrPayload: vi.fn().mockResolvedValue(true),
    markFailed: vi.fn().mockResolvedValue(true),
    markPaid: vi.fn().mockResolvedValue(true),
    runInTransaction: vi.fn((work: (tx: unknown) => Promise<unknown>) =>
      work({}),
    ),
  };

  const orders = {
    findById: vi.fn().mockResolvedValue(makeOrder()),
    confirmPaid: vi.fn().mockResolvedValue(true),
  };

  const payway = {
    generateQr: vi.fn(),
    checkTransaction: vi.fn().mockResolvedValue(makeCollectedCheck()),
    isCollected: vi.fn().mockReturnValue(true),
  };

  const notifications = {
    notifyPaymentSuccess: vi.fn().mockResolvedValue(undefined),
    notifyOrderConfirmed: vi.fn().mockResolvedValue(undefined),
  };

  return { payments, orders, payway, notifications };
}

async function createCallbackTestApp(
  mocks: ReturnType<typeof createMocks>,
  trustProxy: false | string = false,
): Promise<INestApplication> {
  const module = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(createThrottlerOptions())],
    controllers: [PaymentsController],
    providers: [
      {
        provide: APP_GUARD,
        useClass: LomorThrottlerGuard,
      },
      {
        provide: PaymentsService,
        useFactory: () =>
          new PaymentsService(
            mocks.payments as unknown as PaymentRepository,
            mocks.orders as unknown as OrderRepository,
            new TransactionIdGenerator(),
            mocks.payway as unknown as PaywayService,
            mocks.notifications as unknown as NotificationsService,
          ),
      },
    ],
  })
    .overrideGuard(JwtAuthGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = module.createNestApplication();
  app.getHttpAdapter().getInstance().set('trust proxy', trustProxy);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  return app;
}

describe('PaymentsController — ABA PayWay callback security', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    if (app !== undefined) {
      await app.close();
      app = undefined;
    }
    vi.restoreAllMocks();
  });

  describe('callback rate limiting and proxy handling', () => {
    it('allows requests up to the 60/min limit and throttles the 61st with 429', async () => {
      const mocks = createMocks();
      mocks.payments.findByTransactionId.mockResolvedValue(
        makePayment({ status: 'PAID' }),
      );
      app = await createCallbackTestApp(mocks, false);
      const server = app.getHttpServer();

      const limit = RATE_LIMIT_POLICIES.paywayCallback.limit;
      expect(limit).toBe(60);

      for (let i = 1; i <= limit; i += 1) {
        const res = await request(server)
          .post('/payments/aba-payway/callback')
          .send({ merchant_ref: TRANSACTION_ID })
          .expect(HttpStatus.OK);
        expect(res.body).toEqual({ status: 'ALREADY_RECORDED' });
        expect(res.headers['x-ratelimit-limit']).toBe(String(limit));
        expect(res.headers['x-ratelimit-remaining']).toBe(String(limit - i));
      }

      const blocked = await request(server)
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.TOO_MANY_REQUESTS);

      expect(blocked.headers['x-ratelimit-limit']).toBe(String(limit));
      expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
      expect(blocked.headers['x-ratelimit-reset']).toBeDefined();
      expect(blocked.headers['retry-after']).toBeDefined();
      expect(mocks.payments.findByTransactionId).toHaveBeenCalledTimes(limit);
    });

    it('cannot be bypassed by spoofing rotating X-Forwarded-For headers when trust proxy is disabled', async () => {
      const mocks = createMocks();
      mocks.payments.findByTransactionId.mockResolvedValue(null);
      app = await createCallbackTestApp(mocks, false);
      const server = app.getHttpServer();

      const limit = RATE_LIMIT_POLICIES.paywayCallback.limit;

      for (let i = 1; i <= limit; i += 1) {
        await request(server)
          .post('/payments/aba-payway/callback')
          .set('X-Forwarded-For', `203.0.113.${i}`)
          .send({ merchant_ref: TRANSACTION_ID })
          .expect(HttpStatus.NOT_FOUND);
      }

      await request(server)
        .post('/payments/aba-payway/callback')
        .set('X-Forwarded-For', '198.51.100.250')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.TOO_MANY_REQUESTS);

      expect(mocks.payway.checkTransaction).not.toHaveBeenCalled();
    });

    it('respects only configured trusted proxies when deriving client IP', async () => {
      const mocks = createMocks();
      mocks.payments.findByTransactionId.mockResolvedValue(
        makePayment({ status: 'PAID' }),
      );
      const trustedProxy = parseTrustedProxySetting('127.0.0.1,::1,::ffff:127.0.0.1');
      expect(trustedProxy).toBe('127.0.0.1,::1,::ffff:127.0.0.1');

      app = await createCallbackTestApp(mocks, trustedProxy);
      const server = app.getHttpServer();

      const limit = RATE_LIMIT_POLICIES.paywayCallback.limit;

      // Leftmost IP is attacker-spoofed; rightmost untrusted hop (198.51.100.5)
      // is what Express extracts behind the trusted loopback proxy.
      for (let i = 1; i <= limit; i += 1) {
        await request(server)
          .post('/payments/aba-payway/callback')
          .set('X-Forwarded-For', `203.0.113.${i}, 198.51.100.5`)
          .send({ merchant_ref: TRANSACTION_ID })
          .expect(HttpStatus.OK);
      }

      // Rotating the spoofed leftmost IP still hits the 198.51.100.5 bucket.
      await request(server)
        .post('/payments/aba-payway/callback')
        .set('X-Forwarded-For', '203.0.113.200, 198.51.100.5')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.TOO_MANY_REQUESTS);

      // A distinct client IP behind the same trusted proxy has its own bucket.
      await request(server)
        .post('/payments/aba-payway/callback')
        .set('X-Forwarded-For', '198.51.100.6')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.OK);
    });
  });

  describe('callback verification and state integrity', () => {
    it('verifies with ABA and marks valid payment PAID and order CONFIRMED', async () => {
      const mocks = createMocks();
      app = await createCallbackTestApp(mocks);

      const res = await request(app.getHttpServer())
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.OK);

      expect(res.body).toEqual({ status: 'RECORDED' });
      expect(mocks.payway.checkTransaction).toHaveBeenCalledWith({
        transactionId: TRANSACTION_ID,
      });
      expect(mocks.payments.markPaid).toHaveBeenCalledTimes(1);
      expect(mocks.orders.confirmPaid).toHaveBeenCalledWith(ORDER_ID, {});
    });

    it('handles duplicate/already-processed callbacks idempotently without calling ABA again', async () => {
      const mocks = createMocks();
      mocks.payments.findByTransactionId
        .mockResolvedValueOnce(makePayment({ status: 'PENDING' }))
        .mockResolvedValueOnce(makePayment({ status: 'PAID' }));
      app = await createCallbackTestApp(mocks);
      const server = app.getHttpServer();

      const first = await request(server)
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.OK);
      expect(first.body).toEqual({ status: 'RECORDED' });

      const second = await request(server)
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.OK);
      expect(second.body).toEqual({ status: 'ALREADY_RECORDED' });

      expect(mocks.payway.checkTransaction).toHaveBeenCalledTimes(1);
      expect(mocks.payments.markPaid).toHaveBeenCalledTimes(1);
      expect(mocks.orders.confirmPaid).toHaveBeenCalledTimes(1);
    });

    it('rejects unknown transaction IDs with 404 without calling ABA or marking any payment PAID', async () => {
      const mocks = createMocks();
      mocks.payments.findByTransactionId.mockResolvedValue(null);
      app = await createCallbackTestApp(mocks);

      await request(app.getHttpServer())
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: 'PW261004153007MISS01', payment_status: 'APPROVED' })
        .expect(HttpStatus.NOT_FOUND);

      expect(mocks.payway.checkTransaction).not.toHaveBeenCalled();
      expect(mocks.payments.markPaid).not.toHaveBeenCalled();
      expect(mocks.orders.confirmPaid).not.toHaveBeenCalled();
    });

    it.each([
      [
        'amount mismatch',
        makeCollectedCheck({
          totalAmount: new Prisma.Decimal('1.00'),
          paymentAmount: new Prisma.Decimal('1.00'),
        }),
        HttpStatus.CONFLICT,
      ],
      [
        'currency mismatch',
        makeCollectedCheck({ paymentCurrency: 'KHR' }),
        HttpStatus.CONFLICT,
      ],
    ])(
      'refuses %s from ABA verification and never marks payment PAID',
      async (_label, checkResult, expectedStatus) => {
        const mocks = createMocks();
        mocks.payway.checkTransaction.mockResolvedValue(checkResult);
        app = await createCallbackTestApp(mocks);

        await request(app.getHttpServer())
          .post('/payments/aba-payway/callback')
          .send({
            merchant_ref: TRANSACTION_ID,
            payment_status: 'APPROVED',
            amount: '129.00',
            currency: 'USD',
          })
          .expect(expectedStatus);

        expect(mocks.payments.markPaid).not.toHaveBeenCalled();
        expect(mocks.orders.confirmPaid).not.toHaveBeenCalled();
      },
    );

    it('refuses mismatched transaction ID from ABA checkTransaction and never marks payment PAID', async () => {
      const mocks = createMocks();
      mocks.payway.checkTransaction.mockRejectedValue(
        new BadGatewayException('The payment provider could not complete the request'),
      );
      app = await createCallbackTestApp(mocks);

      await request(app.getHttpServer())
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: TRANSACTION_ID })
        .expect(HttpStatus.BAD_GATEWAY);

      expect(mocks.payments.markPaid).not.toHaveBeenCalled();
      expect(mocks.orders.confirmPaid).not.toHaveBeenCalled();
    });

    it('rejects invalid transaction ID format before DB lookup or ABA call', async () => {
      const mocks = createMocks();
      app = await createCallbackTestApp(mocks);

      await request(app.getHttpServer())
        .post('/payments/aba-payway/callback')
        .send({ merchant_ref: 'bad tran id!' })
        .expect(HttpStatus.BAD_REQUEST);

      expect(mocks.payments.findByTransactionId).not.toHaveBeenCalled();
      expect(mocks.payway.checkTransaction).not.toHaveBeenCalled();
      expect(mocks.payments.markPaid).not.toHaveBeenCalled();
    });
  });
});
