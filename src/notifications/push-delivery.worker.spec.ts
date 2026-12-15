import { Agent } from 'node:https';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as webPush from 'web-push';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PushDeliveryRepository } from './push-delivery.repository.js';
import { JobErrorCode, PushDeliveryWorker } from './push-delivery.worker.js';
import {
  PushEndpointError,
  PushEndpointValidator,
  type PushDnsResolver,
} from './push-endpoint.validator.js';
import { readVapidSettings } from './vapid/vapid.config.js';

vi.mock('web-push', () => ({
  generateVAPIDKeys: () => ({
    publicKey: 'BFnKiyoDJJ985Z9L1E--9fTKabH_FVK6Rr2yUIfmGmZ-mPQyE6ytyyXEDt78CB4_L2OQoev_wJJWe8jg8PXBVTY',
    privateKey: '0bz-Yaf9uz4meUqzD6NEudH2-YJUWP7nvuloxil_FhA',
  }),
  sendNotification: vi.fn().mockResolvedValue(undefined),
}));

const VALID_FCM_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/token-1';

const vapidKeys = {
  publicKey: 'BFnKiyoDJJ985Z9L1E--9fTKabH_FVK6Rr2yUIfmGmZ-mPQyE6ytyyXEDt78CB4_L2OQoev_wJJWe8jg8PXBVTY',
  privateKey: '0bz-Yaf9uz4meUqzD6NEudH2-YJUWP7nvuloxil_FhA',
};

const VAPID_ENV = {
  VAPID_PUBLIC_KEY: vapidKeys.publicKey,
  VAPID_PRIVATE_KEY: vapidKeys.privateKey,
  VAPID_SUBJECT: 'mailto:test@example.com',
};

const WORKER_CONFIG = {
  leaseTtlSeconds: 60,
  pollIntervalMs: 5000,
  leaseSweepIntervalMs: 30000,
  batchSize: 20,
  retryBackoffSeconds: [60, 300, 1800, 7200],
};

const makePrismaMock = () => {
  const tx = {
    pushDeliveryJob: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    pushSubscription: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    notification: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(tx)),
  };
  const prisma = {
    ...tx,
    pushSubscription: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    pushDeliveryJob: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    notification: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(tx)),
  } as unknown as PrismaService;
  return { prisma, tx };
};

const makeClaimedJob = (overrides: Record<string, unknown> = {}) => ({
  id: 'job-1',
  notificationId: 'notif-1',
  userId: 'user-1',
  pushSubscriptionId: 'sub-1',
  status: 'PROCESSING',
  attempts: 0,
  maxAttempts: 5,
  nextAttemptAt: new Date(),
  lockedAt: new Date(),
  lockedBy: 'push-worker-test',
  leaseExpiresAt: new Date(Date.now() + 60000),
  lastErrorCode: null,
  lastErrorMessage: null,
  payload: { title: 'LOMOR', body: 'test', url: '/notifications' },
  sentAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  subscriptionId: 'sub-1',
  subscriptionUserId: 'user-1',
  subscriptionIsActive: true,
  subscriptionRevokedAt: null,
  subscriptionEndpoint: VALID_FCM_ENDPOINT,
  subscriptionP256dh: 'p256dh-key',
  subscriptionAuth: 'auth-key',
  notificationUserId: 'user-1',
  ...overrides,
});

const makeWorker = (
  prisma: PrismaService,
  delRepo: PushDeliveryRepository,
  resolver: PushDnsResolver = vi
    .fn()
    .mockResolvedValue([{ address: '142.250.190.78', family: 4 }]),
) => {
  const settings = readVapidSettings(VAPID_ENV);
  const validator = new PushEndpointValidator(resolver);
  const w = new PushDeliveryWorker(
    settings,
    prisma,
    delRepo,
    WORKER_CONFIG,
    validator,
  );
  (w as any).started = true;
  return w;
};

const setupPreSendValidMocks = (
  prisma: PrismaService,
  tx: any,
  delRepo: PushDeliveryRepository,
  worker: PushDeliveryWorker,
  endpoint: string,
) => {
  vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
    id: 'sub-1',
    userId: 'user-1',
    isActive: true,
    revokedAt: null,
    endpoint,
    p256dh: 'p256dh-key',
    auth: 'auth-key',
  });
  vi.spyOn(delRepo, 'reserveAttempt').mockResolvedValue(true);
  vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
  vi.spyOn(delRepo, 'deactivateSubscription').mockResolvedValue(undefined);
  vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

  tx.pushDeliveryJob.findUnique.mockResolvedValue({
    id: 'job-1',
    status: 'PROCESSING',
    lockedBy: (worker as any).workerId,
    leaseExpiresAt: new Date(Date.now() + 60000),
    attempts: 1,
    userId: 'user-1',
  });
  tx.pushSubscription.findUnique.mockResolvedValue({
    id: 'sub-1',
    userId: 'user-1',
    isActive: true,
    revokedAt: null,
  });
  tx.notification.findUnique.mockResolvedValue({ userId: 'user-1' });

  vi.spyOn(prisma.pushSubscription, 'findUnique').mockResolvedValue({
    endpoint,
    p256dh: 'p256dh-key',
    auth: 'auth-key',
  } as any);
};

describe('PushDeliveryWorker', () => {
  let prisma: PrismaService;
  let tx: any;
  let delRepo: PushDeliveryRepository;
  let worker: PushDeliveryWorker;

  beforeEach(() => {
    vi.mocked(webPush.sendNotification).mockReset();
    vi.mocked(webPush.sendNotification).mockResolvedValue(undefined);
    const mocks = makePrismaMock();
    prisma = mocks.prisma;
    tx = mocks.tx;
    delRepo = new PushDeliveryRepository(prisma);
    worker = makeWorker(prisma, delRepo);
  });

  afterEach(() => {
    worker.onModuleDestroy();
    vi.restoreAllMocks();
  });

  describe('isEnabled', () => {
    it('returns false when VAPID is not configured', () => {
      const settings = readVapidSettings({});
      const w = new PushDeliveryWorker(settings, prisma, delRepo, WORKER_CONFIG);
      expect(w.isEnabled).toBe(false);
    });
  });

  describe('runCycle', () => {
    it('does nothing when not enabled', async () => {
      const settings = readVapidSettings({});
      const w = new PushDeliveryWorker(settings, prisma, delRepo, WORKER_CONFIG);
      vi.spyOn(delRepo, 'claimJobs').mockResolvedValue([]);
      await w.runCycle();
      expect(delRepo.claimJobs).not.toHaveBeenCalled();
    });

    it('processes claimed jobs and sends valid push notifications with safe agent', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'claimJobs').mockResolvedValue([job as any]);
      setupPreSendValidMocks(prisma, tx, delRepo, worker, VALID_FCM_ENDPOINT);

      await worker.runCycle();

      expect(delRepo.claimJobs).toHaveBeenCalled();
      expect(webPush.sendNotification).toHaveBeenCalledTimes(1);
      expect(webPush.sendNotification).toHaveBeenCalledWith(
        {
          endpoint: VALID_FCM_ENDPOINT,
          keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
        },
        JSON.stringify(job.payload),
        expect.objectContaining({
          timeout: 10_000,
          agent: expect.any(Agent),
        }),
      );
      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ status: 'SENT' }),
      );
    });

    it('prevents overlapping ticks', async () => {
      const job = makeClaimedJob();
      let resolveClaim: (v: any) => void;
      const claimPromise = new Promise((r) => { resolveClaim = r; });
      vi.spyOn(delRepo, 'claimJobs').mockReturnValue(claimPromise as any);

      const cycle1 = worker.runCycle();
      const cycle2 = worker.runCycle(); // should be no-op

      resolveClaim!([job]);
      await cycle1;
      await cycle2;

      expect(delRepo.claimJobs).toHaveBeenCalledTimes(1);
    });
  });

  describe('SSRF protection at delivery time', () => {
    it.each([
      ['HTTP internal URL', 'http://127.0.0.1:8080/admin'],
      ['Metadata IP URL', 'https://169.254.169.254/latest/meta-data/'],
      ['Localhost URL', 'https://localhost:3000/internal'],
      ['Unapproved public domain', 'https://attacker.example.com/collect'],
      ['Subdomain spoofing', 'https://fcm.googleapis.com.evil.com/fcm/send/1'],
      ['Malformed URL', 'not-a-valid-url'],
    ])(
      'makes zero outbound requests and deactivates subscription for invalid stored endpoint (%s)',
      async (_label, badEndpoint) => {
        const job = makeClaimedJob({ subscriptionEndpoint: badEndpoint });
        setupPreSendValidMocks(prisma, tx, delRepo, worker, badEndpoint);

        await (worker as any).processJob(job);

        expect(webPush.sendNotification).not.toHaveBeenCalled();
        expect(delRepo.deactivateSubscription).toHaveBeenCalledWith(
          job.pushSubscriptionId,
          tx,
        );
        expect(delRepo.finalizeJob).toHaveBeenCalledWith(
          job.id,
          expect.any(String),
          expect.objectContaining({
            status: 'FAILED',
            lastErrorCode: JobErrorCode.INVALID_ENDPOINT,
            lastErrorMessage:
              'Push subscription endpoint failed security validation.',
          }),
          tx,
        );
      },
    );

    it.each([
      ['loopback IPv4', '127.0.0.1'],
      ['private RFC1918', '10.0.0.1'],
      ['cloud metadata link-local', '169.254.169.254'],
      ['IPv6 loopback', '::1'],
      ['IPv6 link-local', 'fe80::1'],
      ['IPv6 unique local', 'fc00::1'],
    ])(
      'rejects endpoint resolving to private/reserved DNS (%s) with zero outbound requests',
      async (_label, resolvedIp) => {
        const resolver = vi.fn().mockResolvedValue([
          { address: '142.250.190.78', family: 4 },
          { address: resolvedIp, family: resolvedIp.includes(':') ? 6 : 4 },
        ]);
        const localWorker = makeWorker(prisma, delRepo, resolver);
        const job = makeClaimedJob();
        setupPreSendValidMocks(
          prisma,
          tx,
          delRepo,
          localWorker,
          VALID_FCM_ENDPOINT,
        );

        await (localWorker as any).processJob(job);
        localWorker.onModuleDestroy();

        expect(webPush.sendNotification).not.toHaveBeenCalled();
        expect(delRepo.deactivateSubscription).toHaveBeenCalledWith(
          job.pushSubscriptionId,
          tx,
        );
        expect(delRepo.finalizeJob).toHaveBeenCalledWith(
          job.id,
          expect.any(String),
          expect.objectContaining({
            status: 'FAILED',
            lastErrorCode: JobErrorCode.INVALID_ENDPOINT,
            lastErrorMessage:
              'Push subscription endpoint failed security validation.',
          }),
          tx,
        );
      },
    );

    it('blocks DNS rebinding caught by safeAgent at connection time and deactivates subscription', async () => {
      const job = makeClaimedJob();
      setupPreSendValidMocks(prisma, tx, delRepo, worker, VALID_FCM_ENDPOINT);
      vi.mocked(webPush.sendNotification).mockRejectedValue(
        new PushEndpointError('DNS_PRIVATE_ADDRESS'),
      );

      await (worker as any).processJob(job);

      expect(delRepo.deactivateSubscription).toHaveBeenCalledWith(
        job.pushSubscriptionId,
        tx,
      );
      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({
          status: 'FAILED',
          lastErrorCode: JobErrorCode.INVALID_ENDPOINT,
        }),
        tx,
      );
    });

    it('treats transient DNS failure as retryable without deactivating subscription', async () => {
      const resolver = vi.fn().mockRejectedValue(new Error('ETIMEOUT'));
      const localWorker = makeWorker(prisma, delRepo, resolver);
      const job = makeClaimedJob();
      setupPreSendValidMocks(
        prisma,
        tx,
        delRepo,
        localWorker,
        VALID_FCM_ENDPOINT,
      );

      await (localWorker as any).processJob(job);
      localWorker.onModuleDestroy();

      expect(webPush.sendNotification).not.toHaveBeenCalled();
      expect(delRepo.deactivateSubscription).not.toHaveBeenCalled();
      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({
          status: 'PENDING',
          lastErrorCode: JobErrorCode.ENDPOINT_RESOLUTION_FAILED,
        }),
      );
    });

    it('blocks HTTP 3xx redirects without retrying', async () => {
      const job = makeClaimedJob();
      setupPreSendValidMocks(prisma, tx, delRepo, worker, VALID_FCM_ENDPOINT);
      vi.mocked(webPush.sendNotification).mockRejectedValue({
        statusCode: 302,
        headers: { location: 'http://127.0.0.1/internal' },
        endpoint: VALID_FCM_ENDPOINT,
      });

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({
          status: 'FAILED',
          lastErrorCode: JobErrorCode.WEB_PUSH_NON_RETRYABLE,
          lastErrorMessage: 'Push service returned an unexpected redirect.',
        }),
      );
    });

    it('one invalid subscription does not block unrelated valid deliveries in the same cycle', async () => {
      const badJob = makeClaimedJob({
        id: 'job-bad',
        pushSubscriptionId: 'sub-bad',
        subscriptionId: 'sub-bad',
        subscriptionEndpoint: 'http://127.0.0.1/steal',
      });
      const goodJob = makeClaimedJob({
        id: 'job-good',
        pushSubscriptionId: 'sub-good',
        subscriptionId: 'sub-good',
        subscriptionEndpoint: 'https://updates.push.services.mozilla.com/wpush/v2/token-2',
      });

      vi.spyOn(delRepo, 'claimJobs').mockResolvedValue([badJob as any, goodJob as any]);
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate')
        .mockResolvedValueOnce({
          id: 'sub-bad',
          userId: 'user-1',
          isActive: true,
          revokedAt: null,
          endpoint: 'http://127.0.0.1/steal',
          p256dh: 'p256dh-key',
          auth: 'auth-key',
        })
        .mockResolvedValueOnce({
          id: 'sub-good',
          userId: 'user-1',
          isActive: true,
          revokedAt: null,
          endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/token-2',
          p256dh: 'p256dh-key',
          auth: 'auth-key',
        });
      vi.spyOn(delRepo, 'reserveAttempt').mockResolvedValue(true);
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(delRepo, 'deactivateSubscription').mockResolvedValue(undefined);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      tx.pushDeliveryJob.findUnique
        .mockResolvedValueOnce({
          id: 'job-bad',
          status: 'PROCESSING',
          lockedBy: (worker as any).workerId,
          leaseExpiresAt: new Date(Date.now() + 60000),
          attempts: 1,
          userId: 'user-1',
        })
        .mockResolvedValueOnce({
          id: 'job-good',
          status: 'PROCESSING',
          lockedBy: (worker as any).workerId,
          leaseExpiresAt: new Date(Date.now() + 60000),
          attempts: 1,
          userId: 'user-1',
        });
      tx.pushSubscription.findUnique.mockResolvedValue({
        id: 'sub-any',
        userId: 'user-1',
        isActive: true,
        revokedAt: null,
      });
      tx.notification.findUnique.mockResolvedValue({ userId: 'user-1' });

      vi.spyOn(prisma.pushSubscription, 'findUnique')
        .mockResolvedValueOnce({
          endpoint: 'http://127.0.0.1/steal',
          p256dh: 'p256dh-key',
          auth: 'auth-key',
        } as any)
        .mockResolvedValueOnce({
          endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/token-2',
          p256dh: 'p256dh-key',
          auth: 'auth-key',
        } as any);

      await worker.runCycle();

      expect(webPush.sendNotification).toHaveBeenCalledTimes(1);
      expect(webPush.sendNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/token-2',
        }),
        expect.any(String),
        expect.any(Object),
      );
      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        'job-bad',
        expect.any(String),
        expect.objectContaining({
          status: 'FAILED',
          lastErrorCode: JobErrorCode.INVALID_ENDPOINT,
        }),
        tx,
      );
      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        'job-good',
        expect.any(String),
        expect.objectContaining({ status: 'SENT' }),
      );
    });
  });

  describe('processJob - invalid subscription', () => {
    it('finalizes FAILED for missing subscription', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue(null);
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ lastErrorCode: 'SUBSCRIPTION_MISSING' }),
        expect.anything(),
      );
    });
  });

  describe('processJob - inactive subscription', () => {
    it('finalizes FAILED for inactive subscription', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
        id: 'sub-1',
        userId: 'user-1',
        isActive: false,
        revokedAt: null,
        endpoint: VALID_FCM_ENDPOINT,
        p256dh: 'p256dh-key',
        auth: 'auth-key',
      });
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ lastErrorCode: 'SUBSCRIPTION_INACTIVE' }),
        expect.anything(),
      );
    });
  });

  describe('processJob - revoked subscription', () => {
    it('finalizes FAILED for revoked subscription', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
        id: 'sub-1',
        userId: 'user-1',
        isActive: true,
        revokedAt: new Date(),
        endpoint: VALID_FCM_ENDPOINT,
        p256dh: 'p256dh-key',
        auth: 'auth-key',
      });
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ lastErrorCode: 'SUBSCRIPTION_REVOKED' }),
        expect.anything(),
      );
    });
  });

  describe('processJob - ownership mismatch', () => {
    it('finalizes FAILED for subscription ownership mismatch', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
        id: 'sub-1',
        userId: 'different-user',
        isActive: true,
        revokedAt: null,
        endpoint: VALID_FCM_ENDPOINT,
        p256dh: 'p256dh-key',
        auth: 'auth-key',
      });
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ lastErrorCode: 'OWNERSHIP_MISMATCH' }),
        expect.anything(),
      );
    });
  });

  describe('processJob - max attempts', () => {
    it('finalizes FAILED at maxAttempts', async () => {
      const job = makeClaimedJob({ attempts: 5, maxAttempts: 5 });
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
        id: 'sub-1',
        userId: 'user-1',
        isActive: true,
        revokedAt: null,
        endpoint: VALID_FCM_ENDPOINT,
        p256dh: 'p256dh-key',
        auth: 'auth-key',
      });
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).toHaveBeenCalledWith(
        job.id,
        expect.any(String),
        expect.objectContaining({ lastErrorCode: 'MAX_ATTEMPTS' }),
        expect.anything(),
      );
    });
  });

  describe('processJob - reservation rejection', () => {
    it('does not proceed when reserveAttempt returns false', async () => {
      const job = makeClaimedJob();
      vi.spyOn(delRepo, 'findSubscriptionByIdForUpdate').mockResolvedValue({
        id: 'sub-1',
        userId: 'user-1',
        isActive: true,
        revokedAt: null,
        endpoint: VALID_FCM_ENDPOINT,
        p256dh: 'p256dh-key',
        auth: 'auth-key',
      });
      vi.spyOn(delRepo, 'reserveAttempt').mockResolvedValue(false);
      vi.spyOn(delRepo, 'finalizeJob').mockResolvedValue(true);
      vi.spyOn(prisma, '$transaction').mockImplementation(async (work: any) => work(tx));

      await (worker as any).processJob(job);

      expect(delRepo.finalizeJob).not.toHaveBeenCalled();
    });
  });

  describe('runSweep', () => {
    it('calls sweepExpiredLeases', async () => {
      vi.spyOn(delRepo, 'sweepExpiredLeases').mockResolvedValue({ recovered: 2, failed: 1 });
      await worker.runSweep();
      expect(delRepo.sweepExpiredLeases).toHaveBeenCalled();
    });

    it('does nothing when not enabled', async () => {
      const settings = readVapidSettings({});
      const w = new PushDeliveryWorker(settings, prisma, delRepo, WORKER_CONFIG);
      vi.spyOn(delRepo, 'sweepExpiredLeases').mockResolvedValue({ recovered: 0, failed: 0 });
      await w.runSweep();
      expect(delRepo.sweepExpiredLeases).not.toHaveBeenCalled();
    });
  });

  describe('onModuleInit / onModuleDestroy', () => {
    it('starts timers when configured', () => {
      const setIntervalSpy = vi.spyOn(global, 'setInterval');
      worker.onModuleInit();
      expect(setIntervalSpy).toHaveBeenCalledTimes(2);
      worker.onModuleDestroy();
      setIntervalSpy.mockRestore();
    });

    it('does not start timers when not configured', () => {
      const settings = readVapidSettings({});
      const w = new PushDeliveryWorker(settings, prisma, delRepo, WORKER_CONFIG);
      const setIntervalSpy = vi.spyOn(global, 'setInterval');
      w.onModuleInit();
      expect(setIntervalSpy).not.toHaveBeenCalled();
      setIntervalSpy.mockRestore();
    });
  });
});
