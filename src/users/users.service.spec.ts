import {
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  EMAIL_VERIFICATION_TOKEN_TTL_HOURS,
  EMAIL_VERIFICATION_TOKEN_TTL_MS,
  hashEmailVerificationToken,
} from '../auth/email-verification/email-verification.constants.js';
import { EmailVerificationTokenRepository } from '../auth/email-verification/email-verification-token.repository.js';
import { PasswordService } from '../auth/password/password.service.js';
import { EmailService } from '../email/email.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { Role } from '../generated/prisma/enums.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UserResponseDto } from './dto/user-response.dto.js';
import { UsersRepository } from './repositories/users.repository.js';
import { UsersService } from './users.service.js';
import { RefreshSessionRepository } from '../auth/refresh/refresh-session.repository.js';

const PLAINTEXT_PASSWORD = 'Str0ng!Passw0rd';

const buildDto = (overrides: Partial<CreateUserDto> = {}): CreateUserDto =>
  Object.assign(new CreateUserDto(), {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'Ada.Lovelace@Example.com',
    password: PLAINTEXT_PASSWORD,
    ...overrides,
  });

const buildUser = (data: {
  id: string;
  email: string;
  passwordHash: string;
}) => ({
  id: data.id,
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: data.email,
  passwordHash: data.passwordHash,
  phone: null,
  status: 'ACTIVE',
  emailVerifiedAt: null,
  requiresEmailVerification: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
});

const buildUniqueViolation = (code = 'P2002') =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code,
    clientVersion: '7.10.0',
    meta: {
      modelName: 'User',
      driverAdapterError: {
        name: 'DriverAdapterError',
        cause: {
          originalCode: '23505',
          kind: 'UniqueConstraintViolation',
          constraint: { index: 'users_email_key' },
          table: 'users',
        },
      },
    },
  });

describe('UsersService', () => {
  let service: UsersService;
  let passwordService: PasswordService;
  let repositoryCreate: ReturnType<typeof vi.fn>;
  let repositoryDeleteById: ReturnType<typeof vi.fn>;
  let runInTransaction: ReturnType<typeof vi.fn>;
  let createVerificationToken: ReturnType<typeof vi.fn>;
  let sendEmailVerification: ReturnType<typeof vi.fn>;
  let emailService: {
    isConfigured: boolean;
    sendEmailVerification: typeof sendEmailVerification;
  };

  beforeEach(async () => {
    repositoryCreate = vi.fn();
    repositoryDeleteById = vi.fn().mockResolvedValue(undefined);
    runInTransaction = vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({ tx: true }),
    );
    createVerificationToken = vi.fn().mockResolvedValue({ id: 'tok-1' });
    sendEmailVerification = vi.fn().mockResolvedValue(undefined);
    emailService = { isConfigured: true, sendEmailVerification };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        PasswordService,
        {
          provide: UsersRepository,
          useValue: {
            create: repositoryCreate,
            deleteById: repositoryDeleteById,
            runInTransaction,
          },
        },
        {
          provide: RefreshSessionRepository,
          useValue: { revokeUserSessions: vi.fn() },
        },
        {
          provide: EmailVerificationTokenRepository,
          useValue: { create: createVerificationToken },
        },
        {
          provide: EmailService,
          useValue: emailService,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    passwordService = module.get<PasswordService>(PasswordService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('persists an Argon2id hash instead of the plaintext password', async () => {
    const dto = buildDto();
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'user-1', ...data })),
    );

    await service.create(dto);

    const persisted = repositoryCreate.mock.calls[0][0];

    expect(persisted.passwordHash).not.toBe(dto.password);
    expect(persisted.passwordHash.startsWith('$argon2id$')).toBe(true);
    await expect(
      passwordService.verify(persisted.passwordHash, dto.password),
    ).resolves.toBe(true);
  });

  it('never passes the plaintext password to the repository', async () => {
    const dto = buildDto();
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'user-1', ...data })),
    );

    await service.create(dto);

    expect(JSON.stringify(repositoryCreate.mock.calls[0][0])).not.toContain(
      PLAINTEXT_PASSWORD,
    );
  });

  it('normalises the email before persistence', async () => {
    const dto = buildDto({ email: '  Ada.Lovelace@Example.COM  ' });
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'user-1', ...data })),
    );

    const result = await service.create(dto);

    expect(repositoryCreate.mock.calls[0][0].email).toBe(
      'ada.lovelace@example.com',
    );
    expect(result.email).toBe('ada.lovelace@example.com');
  });

  it('never exposes passwordHash in the returned payload', async () => {
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'user-1', ...data })),
    );

    const result = await service.create(buildDto());

    expect(result).toBeInstanceOf(UserResponseDto);
    expect(result).not.toHaveProperty('passwordHash');
    expect(Object.keys(result)).not.toContain('passwordHash');
    expect(JSON.stringify(result)).not.toContain('$argon2id$');
  });

  it('defaults status to ACTIVE, requires email verification, stores a 24h hashed token, and sends email', async () => {
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'user-1', ...data })),
    );

    const result = await service.create(buildDto());

    const persisted = repositoryCreate.mock.calls[0][0];
    expect(persisted.status).toBe('ACTIVE');
    expect(persisted.role).toBe(Role.CUSTOMER);
    expect(persisted.requiresEmailVerification).toBe(true);
    expect(persisted.phone).toBeUndefined();

    const persistedToken = createVerificationToken.mock.calls[0][0] as {
      userId: string;
      tokenHash: string;
      expiresAt: Date;
    };
    const emailed = sendEmailVerification.mock.calls[0][0] as {
      to: string;
      firstName: string;
      token: string;
      expiresInHours: number;
    };

    expect(persistedToken.userId).toBe('user-1');
    expect(persistedToken.tokenHash).toHaveLength(64);
    expect(persistedToken.tokenHash).not.toBe(emailed.token);
    expect(persistedToken.tokenHash).toBe(
      hashEmailVerificationToken(emailed.token),
    );
    expect(persistedToken.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + EMAIL_VERIFICATION_TOKEN_TTL_MS - 5_000,
    );
    expect(emailed.expiresInHours).toBe(EMAIL_VERIFICATION_TOKEN_TTL_HOURS);
    expect(JSON.stringify(result)).not.toContain(emailed.token);
  });

  it('rejects public registration with 503 before creating a user when SMTP is not configured', async () => {
    emailService.isConfigured = false;

    await expect(service.create(buildDto())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(repositoryCreate).not.toHaveBeenCalled();
    expect(createVerificationToken).not.toHaveBeenCalled();
  });

  it('deletes the newly created user and throws 503 when SMTP delivery fails', async () => {
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'orphan-user', ...data })),
    );
    sendEmailVerification.mockRejectedValue(new Error('smtp timeout'));

    await expect(service.create(buildDto())).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(repositoryDeleteById).toHaveBeenCalledWith('orphan-user');
  });

  it('creates active delivery staff with a hashed password, no verification gate, and no verification email', async () => {
    emailService.isConfigured = false;
    const dto = buildDto();
    repositoryCreate.mockImplementation(
      (data: { email: string; passwordHash: string }) =>
        Promise.resolve(buildUser({ id: 'staff-1', ...data })),
    );

    const result = await service.createDeliveryStaff(dto);
    const persisted = repositoryCreate.mock.calls[0][0];

    expect(persisted.role).toBe(Role.DELIVERY_STAFF);
    expect(persisted.status).toBe('ACTIVE');
    expect(persisted.requiresEmailVerification).toBe(false);
    expect(result.emailVerifiedAt).toBeNull();
    expect(sendEmailVerification).not.toHaveBeenCalled();
    expect(createVerificationToken).not.toHaveBeenCalled();
    expect(persisted.passwordHash).not.toBe(dto.password);
    expect(persisted.passwordHash.startsWith('$argon2id$')).toBe(true);
    await expect(
      passwordService.verify(persisted.passwordHash, dto.password),
    ).resolves.toBe(true);
    expect(result).toBeInstanceOf(UserResponseDto);
    expect(result).not.toHaveProperty('passwordHash');
    expect(JSON.stringify(result)).not.toContain(persisted.passwordHash);
    expect(JSON.stringify(result)).not.toContain(dto.password);
  });

  it('returns a conflict for a duplicate delivery staff email', async () => {
    repositoryCreate.mockRejectedValue(buildUniqueViolation());

    await expect(
      service.createDeliveryStaff(buildDto()),
    ).rejects.toMatchObject({
      status: 409,
      message: 'A user with this email already exists',
    });
  });

  it('throws ConflictException when the email already exists', async () => {
    repositoryCreate.mockRejectedValue(buildUniqueViolation());

    await expect(service.create(buildDto())).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.create(buildDto())).rejects.toThrow(
      'A user with this email already exists',
    );
  });

  it('detects the violation when Prisma reports an explicit target', async () => {
    repositoryCreate.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.0',
        meta: { target: ['email'] },
      }),
    );

    await expect(service.create(buildDto())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rethrows unrelated database errors untouched', async () => {
    const failure = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      {
        code: 'P2003',
        clientVersion: '7.10.0',
        meta: { modelName: 'User' },
      },
    );
    repositoryCreate.mockRejectedValue(failure);

    await expect(service.create(buildDto())).rejects.toBe(failure);
  });

  it('rethrows non-Prisma errors untouched', async () => {
    const failure = new Error('connection lost');
    repositoryCreate.mockRejectedValue(failure);

    await expect(service.create(buildDto())).rejects.toBe(failure);
  });
});
