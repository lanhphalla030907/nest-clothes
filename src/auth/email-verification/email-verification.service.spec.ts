import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EmailService } from '../../email/email.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersRepository } from '../../users/repositories/users.repository.js';
import { ResendVerificationDto } from '../dto/resend-verification.dto.js';
import { VerifyEmailDto } from '../dto/verify-email.dto.js';
import {
  EMAIL_VERIFICATION_RESEND_MESSAGE,
  EMAIL_VERIFICATION_SUCCESS_MESSAGE,
  EMAIL_VERIFICATION_TOKEN_TTL_HOURS,
  EMAIL_VERIFICATION_TOKEN_TTL_MS,
  hashEmailVerificationToken,
  INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE,
} from './email-verification.constants.js';
import { EmailVerificationTokenRepository } from './email-verification-token.repository.js';
import { EmailVerificationService } from './email-verification.service.js';

const USER_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const TOKEN_ID = '7a1f71e9-9d0f-44a9-a0a0-58ff9d74f2f0';
const EMAIL = 'ada.lovelace@example.com';

const buildVerifyDto = (overrides: Partial<VerifyEmailDto> = {}) =>
  Object.assign(new VerifyEmailDto(), {
    token: 'b'.repeat(43),
    ...overrides,
  });

const buildResendDto = (overrides: Partial<ResendVerificationDto> = {}) =>
  Object.assign(new ResendVerificationDto(), {
    email: EMAIL,
    ...overrides,
  });

const buildUser = (overrides: Record<string, unknown> = {}) => ({
  id: USER_ID,
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: EMAIL,
  passwordHash: 'placeholder-hash',
  phone: null,
  status: 'ACTIVE',
  role: 'CUSTOMER',
  emailVerifiedAt: null,
  requiresEmailVerification: true,
  lastLoginAt: null,
  passwordChangedAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...overrides,
});

const buildToken = (overrides: Record<string, unknown> = {}) => ({
  id: TOKEN_ID,
  userId: USER_ID,
  tokenHash: hashEmailVerificationToken(buildVerifyDto().token),
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  usedAt: null,
  createdAt: new Date(),
  ...overrides,
});

describe('EmailVerificationService', () => {
  let service: EmailVerificationService;
  let findByEmail: ReturnType<typeof vi.fn>;
  let findById: ReturnType<typeof vi.fn>;
  let markEmailVerified: ReturnType<typeof vi.fn>;
  let createToken: ReturnType<typeof vi.fn>;
  let findByTokenHash: ReturnType<typeof vi.fn>;
  let consumeActive: ReturnType<typeof vi.fn>;
  let invalidateOutstanding: ReturnType<typeof vi.fn>;
  let deleteByTokenHash: ReturnType<typeof vi.fn>;
  let sendEmailVerification: ReturnType<typeof vi.fn>;
  let emailService: {
    isConfigured: boolean;
    sendEmailVerification: typeof sendEmailVerification;
  };
  let prismaTransaction: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    findByEmail = vi.fn();
    findById = vi.fn();
    markEmailVerified = vi.fn();
    createToken = vi.fn();
    findByTokenHash = vi.fn();
    consumeActive = vi.fn();
    invalidateOutstanding = vi.fn();
    deleteByTokenHash = vi.fn();
    sendEmailVerification = vi.fn();
    emailService = { isConfigured: true, sendEmailVerification };
    prismaTransaction = vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({ tx: true }),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmailVerificationService,
        {
          provide: UsersRepository,
          useValue: { findByEmail, findById, markEmailVerified },
        },
        {
          provide: EmailVerificationTokenRepository,
          useValue: {
            create: createToken,
            findByTokenHash,
            consumeActive,
            invalidateOutstandingForUser: invalidateOutstanding,
            deleteByTokenHash,
          },
        },
        { provide: EmailService, useValue: emailService },
        {
          provide: PrismaService,
          useValue: { $transaction: prismaTransaction },
        },
      ],
    }).compile();

    service = module.get(EmailVerificationService);
  });

  describe('verifyEmail', () => {
    it('consumes a valid token, marks emailVerifiedAt, and invalidates siblings', async () => {
      findByTokenHash.mockResolvedValue(buildToken());
      findById.mockResolvedValue(buildUser());
      consumeActive.mockResolvedValue(true);
      markEmailVerified.mockResolvedValue(
        buildUser({ emailVerifiedAt: new Date(), requiresEmailVerification: false }),
      );
      invalidateOutstanding.mockResolvedValue(1);

      const dto = buildVerifyDto();
      await expect(service.verifyEmail(dto)).resolves.toEqual({
        message: EMAIL_VERIFICATION_SUCCESS_MESSAGE,
      });

      expect(prismaTransaction).toHaveBeenCalledTimes(1);
      expect(consumeActive).toHaveBeenCalledWith(
        hashEmailVerificationToken(dto.token),
        expect.any(Date),
        expect.anything(),
      );
      expect(markEmailVerified).toHaveBeenCalledWith(
        USER_ID,
        expect.any(Date),
        expect.anything(),
      );
      expect(invalidateOutstanding).toHaveBeenCalledWith(
        USER_ID,
        expect.any(Date),
        TOKEN_ID,
        expect.anything(),
      );
    });

    it('rejects an unknown token', async () => {
      findByTokenHash.mockResolvedValue(null);

      await expect(service.verifyEmail(buildVerifyDto())).rejects.toThrow(
        INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE,
      );
      expect(markEmailVerified).not.toHaveBeenCalled();
    });

    it('rejects an expired token after 24 hours', async () => {
      findByTokenHash.mockResolvedValue(
        buildToken({ expiresAt: new Date(Date.now() - 1) }),
      );

      await expect(service.verifyEmail(buildVerifyDto())).rejects.toThrow(
        INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE,
      );
      expect(markEmailVerified).not.toHaveBeenCalled();
    });

    it('rejects replay of an already-used token', async () => {
      findByTokenHash.mockResolvedValue(
        buildToken({ usedAt: new Date('2026-02-01T00:00:00.000Z') }),
      );

      await expect(service.verifyEmail(buildVerifyDto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(markEmailVerified).not.toHaveBeenCalled();
    });

    it('rejects concurrent replay when consumeActive loses the race', async () => {
      findByTokenHash.mockResolvedValue(buildToken());
      findById.mockResolvedValue(buildUser());
      consumeActive.mockResolvedValue(false);

      await expect(service.verifyEmail(buildVerifyDto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(markEmailVerified).not.toHaveBeenCalled();
      expect(invalidateOutstanding).not.toHaveBeenCalled();
    });

    it('rejects a token belonging to an inactive account', async () => {
      findByTokenHash.mockResolvedValue(buildToken());
      findById.mockResolvedValue(buildUser({ status: 'INACTIVE' }));

      await expect(service.verifyEmail(buildVerifyDto())).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(markEmailVerified).not.toHaveBeenCalled();
    });
  });

  describe('resendVerification', () => {
    it('returns a generic response for unknown emails without creating tokens or sending email', async () => {
      findByEmail.mockResolvedValue(null);

      await expect(service.resendVerification(buildResendDto())).resolves.toEqual({
        message: EMAIL_VERIFICATION_RESEND_MESSAGE,
      });

      expect(createToken).not.toHaveBeenCalled();
      expect(sendEmailVerification).not.toHaveBeenCalled();
    });

    it('returns the same generic response for already-verified accounts without sending email', async () => {
      findByEmail.mockResolvedValue(
        buildUser({ emailVerifiedAt: new Date('2026-02-01T00:00:00.000Z') }),
      );

      await expect(service.resendVerification(buildResendDto())).resolves.toEqual({
        message: EMAIL_VERIFICATION_RESEND_MESSAGE,
      });

      expect(createToken).not.toHaveBeenCalled();
      expect(sendEmailVerification).not.toHaveBeenCalled();
    });

    it('does not disclose inactive accounts', async () => {
      findByEmail.mockResolvedValue(buildUser({ status: 'INACTIVE' }));

      await expect(service.resendVerification(buildResendDto())).resolves.toEqual({
        message: EMAIL_VERIFICATION_RESEND_MESSAGE,
      });
      expect(createToken).not.toHaveBeenCalled();
    });

    it('stores only a 24-hour SHA-256 hash, sends the raw token, and invalidates older tokens', async () => {
      findByEmail.mockResolvedValue(buildUser());
      createToken.mockResolvedValue({ id: 'new-token-id' });
      sendEmailVerification.mockResolvedValue(undefined);
      invalidateOutstanding.mockResolvedValue(1);

      const response = await service.resendVerification(
        buildResendDto({ email: '  ADA.LOVELACE@EXAMPLE.COM  ' }),
      );

      expect(response).toEqual({ message: EMAIL_VERIFICATION_RESEND_MESSAGE });

      const persisted = createToken.mock.calls[0][0] as {
        userId: string;
        tokenHash: string;
        expiresAt: Date;
      };
      const sent = sendEmailVerification.mock.calls[0][0] as {
        to: string;
        token: string;
        expiresInHours: number;
      };

      expect(persisted.userId).toBe(USER_ID);
      expect(persisted.tokenHash).toHaveLength(64);
      expect(persisted.tokenHash).not.toBe(sent.token);
      expect(persisted.tokenHash).toBe(hashEmailVerificationToken(sent.token));
      expect(JSON.stringify(response)).not.toContain(sent.token);
      expect(sent.to).toBe(EMAIL);
      expect(sent.expiresInHours).toBe(EMAIL_VERIFICATION_TOKEN_TTL_HOURS);
      expect(persisted.expiresAt.getTime()).toBeGreaterThan(
        Date.now() + EMAIL_VERIFICATION_TOKEN_TTL_MS - 5_000,
      );
      expect(invalidateOutstanding).toHaveBeenCalledWith(
        USER_ID,
        expect.any(Date),
        'new-token-id',
      );
    });

    it('returns 503 when SMTP is not configured', async () => {
      emailService.isConfigured = false;

      await expect(
        service.resendVerification(buildResendDto()),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(findByEmail).not.toHaveBeenCalled();
    });

    it('deletes the undelivered token and returns 503 when SMTP fails', async () => {
      findByEmail.mockResolvedValue(buildUser());
      createToken.mockResolvedValue({ id: 'new-token-id' });
      sendEmailVerification.mockRejectedValue(new Error('smtp down'));

      await expect(
        service.resendVerification(buildResendDto()),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(deleteByTokenHash).toHaveBeenCalledWith(
        createToken.mock.calls[0][0].tokenHash,
      );
      expect(invalidateOutstanding).not.toHaveBeenCalled();
    });
  });
});
