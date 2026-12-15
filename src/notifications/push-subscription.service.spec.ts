import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PushSubscriptionRepository } from './push-subscription.repository.js';
import { PushDeliveryRepository } from './push-delivery.repository.js';
import { PushSubscriptionService } from './push-subscription.service.js';
import { PushEndpointValidator } from './push-endpoint.validator.js';
import { RegisterSubscriptionDto } from './push-subscription.dto.js';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/endpoint-abc';

const makePrismaMock = () => {
  const tx = {
    pushSubscription: {
      create: vi.fn(),
      update: vi.fn(),
    },
    pushDeliveryJob: {
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(tx)),
  };
  return { prisma: { $transaction: tx.$transaction } as unknown as PrismaService, tx };
};

const makeSubscriptionRow = (
  id: string,
  userId: string,
  endpoint: string = ENDPOINT,
): Record<string, unknown> => ({
  id,
  user_id: userId,
  endpoint,
  is_active: true,
  revoked_at: null,
});

describe('PushSubscriptionService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a subscription bound to the authenticated user when none exists', async () => {
    const { prisma, tx } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    vi.spyOn(subRepo, 'findByEndpointForUpdate').mockResolvedValue(null);
    vi.spyOn(subRepo, 'create').mockResolvedValue(makeSubscriptionRow('sub-1', USER_A));

    const result = await service.registerSubscription(ENDPOINT, 'p256dh', 'auth', null, USER_A);

    expect(subRepo.findByEndpointForUpdate).toHaveBeenCalledWith(ENDPOINT, tx);
    expect(subRepo.create).toHaveBeenCalled();
    expect(result).toEqual(makeSubscriptionRow('sub-1', USER_A));
  });

  it('canonicalises uppercase host and explicit port 443 before storing', async () => {
    const { prisma, tx } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    vi.spyOn(subRepo, 'findByEndpointForUpdate').mockResolvedValue(null);
    vi.spyOn(subRepo, 'create').mockResolvedValue(makeSubscriptionRow('sub-1', USER_A));

    await service.registerSubscription(
      'https://FCM.GOOGLEAPIS.COM:443/fcm/send/endpoint-abc',
      'p256dh',
      'auth',
      null,
      USER_A,
    );

    expect(subRepo.findByEndpointForUpdate).toHaveBeenCalledWith(ENDPOINT, tx);
    expect(subRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: ENDPOINT }),
      tx,
    );
  });

  it('refreshes keys and reactivates when the same owner re-registers', async () => {
    const { prisma, tx } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    const existing = makeSubscriptionRow('sub-1', USER_A);
    vi.spyOn(subRepo, 'findByEndpointForUpdate').mockResolvedValue(existing);
    vi.spyOn(subRepo, 'updateById').mockResolvedValue({ ...existing, p256dh: 'new-key' });

    const result = await service.registerSubscription(ENDPOINT, 'new-key', 'new-auth', null, USER_A);

    expect(subRepo.updateById).toHaveBeenCalledWith('sub-1', expect.objectContaining({
      p256dh: 'new-key',
      isActive: true,
      revokedAt: null,
    }), tx);
    expect(result).toEqual({ ...existing, p256dh: 'new-key' });
  });

  it('transfers ownership from User A to User B and terminalizes prior jobs', async () => {
    const { prisma, tx } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    const existing = makeSubscriptionRow('sub-1', USER_A);
    vi.spyOn(subRepo, 'findByEndpointForUpdate').mockResolvedValue(existing);
    vi.spyOn(subRepo, 'updateById').mockResolvedValue({ ...existing, userId: USER_B });
    vi.spyOn(subRepo, 'findByIdAndUser').mockResolvedValue({ ...existing, userId: USER_B });
    vi.spyOn(subRepo, 'markJobsOwnershipTransferred').mockResolvedValue(undefined);

    const result = await service.registerSubscription(ENDPOINT, 'new-key', 'new-auth', null, USER_B);

    expect(subRepo.updateById).toHaveBeenCalledWith('sub-1', expect.objectContaining({
      p256dh: 'new-key',
      auth: 'new-auth',
      userAgent: null,
      isActive: true,
      revokedAt: null,
      user: { connect: { id: USER_B } },
    }), tx);
    expect(subRepo.markJobsOwnershipTransferred).toHaveBeenCalledWith('sub-1', tx);
    expect(result).toEqual({ ...existing, userId: USER_B });
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://localhost/push',
    'https://127.0.0.1/push',
    'https://[::1]/push',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.1/push',
    'https://user:pass@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://evil.example.com/push',
    'https://fcm.googleapis.com.evil.com/fcm/send/abc',
    'not-a-url',
  ])('rejects SSRF/invalid endpoint %s before any database call', async (badEndpoint) => {
    const { prisma } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    const findSpy = vi.spyOn(subRepo, 'findByEndpointForUpdate');
    const createSpy = vi.spyOn(subRepo, 'create');

    let caught: unknown;
    try {
      await service.registerSubscription(badEndpoint, 'p256dh', 'auth', null, USER_A);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).message).toBe(
      'Invalid push subscription endpoint',
    );
    expect(findSpy).not.toHaveBeenCalled();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('lists only active subscriptions for the authenticated user', async () => {
    const { prisma } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    const rows = [makeSubscriptionRow('sub-1', USER_A)];
    vi.spyOn(subRepo, 'findActiveByUser').mockResolvedValue(rows);

    const result = await service.listSubscriptions(USER_A);

    expect(subRepo.findActiveByUser).toHaveBeenCalledWith(USER_A);
    expect(result).toEqual(rows);
  });

  it('revokes a subscription owned by the user', async () => {
    const { prisma } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    vi.spyOn(subRepo, 'revoke').mockResolvedValue(true);

    const result = await service.revokeSubscription('sub-1', USER_A);

    expect(subRepo.revoke).toHaveBeenCalledWith('sub-1', USER_A);
    expect(result).toBe(true);
  });

  it('returns false when revoking a subscription not owned by the user', async () => {
    const { prisma } = makePrismaMock();
    const subRepo = new PushSubscriptionRepository(prisma);
    const delRepo = new PushDeliveryRepository(prisma);
    const service = new PushSubscriptionService(
      prisma,
      subRepo,
      delRepo,
      new PushEndpointValidator(),
    );

    vi.spyOn(subRepo, 'revoke').mockResolvedValue(false);

    const result = await service.revokeSubscription('sub-1', USER_B);

    expect(result).toBe(false);
  });
});

describe('RegisterSubscriptionDto', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/token-123',
    'https://updates.push.services.mozilla.com/wpush/v2/token-123',
    'https://web.push.apple.com/token-123',
    'https://wns2-bn2p.notify.windows.com/w/?token=123',
  ])('accepts valid browser push endpoint %s', async (endpoint) => {
    const dto = new RegisterSubscriptionDto();
    dto.endpoint = endpoint;
    dto.p256dh = 'p256dh-key';
    dto.auth = 'auth-secret';

    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it.each([
    'http://127.0.0.1/internal',
    'https://169.254.169.254/latest/meta-data/',
    'https://evil.com/push',
  ])('rejects invalid endpoint %s with generic message', async (endpoint) => {
    const dto = new RegisterSubscriptionDto();
    dto.endpoint = endpoint;
    dto.p256dh = 'p256dh-key';
    dto.auth = 'auth-secret';

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    const constraints = Object.values(errors[0].constraints ?? {});
    expect(constraints).toContain('Invalid push subscription endpoint');
  });
});
