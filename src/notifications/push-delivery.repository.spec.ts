import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PushDeliveryRepository } from './push-delivery.repository.js';

const NOTIFICATION_ID = 'n-1';
const SUB_ID_1 = 'sub-1';
const USER_A = '11111111-1111-4111-8111-111111111111';

const makePrismaMock = () => {
  const prisma = {
    pushDeliveryJob: {
      createMany: vi.fn(),
    },
  } as unknown as PrismaService;
  return prisma;
};

describe('PushDeliveryRepository', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates jobs with PENDING status, attempts 0, maxAttempts 5', async () => {
    const prisma = makePrismaMock();
    const repo = new PushDeliveryRepository(prisma);

    vi.spyOn(prisma.pushDeliveryJob, 'createMany').mockResolvedValue({ count: 2 });

    const jobs = [
      { notificationId: NOTIFICATION_ID, userId: USER_A, pushSubscriptionId: SUB_ID_1, payload: {} },
      { notificationId: NOTIFICATION_ID, userId: USER_A, pushSubscriptionId: 'sub-2', payload: {} },
    ];

    const count = await repo.enqueueMany(jobs);

    expect(count).toBe(2);
    expect(prisma.pushDeliveryJob.createMany).toHaveBeenCalledWith({
      data: [
        {
          notificationId: NOTIFICATION_ID,
          userId: USER_A,
          pushSubscriptionId: SUB_ID_1,
          status: 'PENDING',
          attempts: 0,
          maxAttempts: 5,
          nextAttemptAt: expect.any(Date),
          payload: {},
        },
        {
          notificationId: NOTIFICATION_ID,
          userId: USER_A,
          pushSubscriptionId: 'sub-2',
          status: 'PENDING',
          attempts: 0,
          maxAttempts: 5,
          nextAttemptAt: expect.any(Date),
          payload: {},
        },
      ],
      skipDuplicates: true,
    });
  });

  it('returns 0 for an empty job list', async () => {
    const prisma = makePrismaMock();
    const repo = new PushDeliveryRepository(prisma);

    const count = await repo.enqueueMany([]);

    expect(count).toBe(0);
    expect(prisma.pushDeliveryJob.createMany).not.toHaveBeenCalled();
  });
});

  it('claimJobs uses actual DB column names and only returns claimed ids from CTE update', async () => {
    const prisma = {
      $queryRawUnsafe: vi.fn().mockResolvedValue([{ id: 'job-1' }]),
      pushDeliveryJob: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'job-1',
            notificationId: 'n-1',
            userId: USER_A,
            pushSubscriptionId: SUB_ID_1,
            status: 'PROCESSING',
            attempts: 0,
            maxAttempts: 5,
            nextAttemptAt: new Date(),
            lockedAt: new Date(),
            lockedBy: 'worker-1',
            leaseExpiresAt: new Date(),
            lastErrorCode: null,
            lastErrorMessage: null,
            payload: { title: 'LOMOR' },
            sentAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            subscription: {
              id: SUB_ID_1,
              userId: USER_A,
              isActive: true,
              revokedAt: null,
              endpoint: 'https://example.test/ep',
              p256dh: 'p',
              auth: 'a',
            },
            notification: { userId: USER_A },
          },
        ]),
      },
    } as unknown as PrismaService;
    const repo = new PushDeliveryRepository(prisma);

    const jobs = await repo.claimJobs(10, 'worker-1', 60);

    expect(jobs).toHaveLength(1);
    const sql = (prisma.$queryRawUnsafe as any).mock.calls[0][0] as string;
    expect(sql).toContain('j.next_attempt_at');
    expect(sql).toContain('j.created_at');
    expect(sql).toContain('locked_at = $5');
    expect(sql).toContain('locked_by = $6');
    expect(sql).toContain('lease_expires_at = $7');
    expect(sql).toContain('updated_at = $8');
    expect(sql).toContain('RETURNING j.id');
    expect(sql).not.toContain('"nextAttemptAt"');
    expect(sql).not.toContain('"lockedAt"');
    expect(sql).not.toContain('"leaseExpiresAt"');
    expect(sql).not.toContain('subscription_user_id');
    expect(sql).not.toContain('notification_user_id');
  });

  it('sweepExpiredLeases uses actual DB column names', async () => {
    const prisma = {
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
    } as unknown as PrismaService;
    const repo = new PushDeliveryRepository(prisma);

    await repo.sweepExpiredLeases('worker-1');

    const calls = (prisma.$executeRawUnsafe as any).mock.calls.map((c: any[]) => c[0] as string);
    expect(calls).toHaveLength(3);
    for (const sql of calls) {
      expect(sql).not.toContain('"nextAttemptAt"');
      expect(sql).not.toContain('"lockedAt"');
      expect(sql).not.toContain('"lockedBy"');
      expect(sql).not.toContain('"leaseExpiresAt"');
      expect(sql).not.toContain('"updatedAt"');
    }
    expect(calls[0]).toContain('next_attempt_at = $2');
    expect(calls[0]).toContain('locked_at = NULL');
    expect(calls[0]).toContain('lease_expires_at = NULL');
    expect(calls[0]).toContain('AND lease_expires_at < $6');
    expect(calls[1]).toContain('last_error_code = $2');
    expect(calls[1]).toContain('lease_expires_at < $7');
    expect(calls[2]).toContain('updated_at = $4');
  });
