import 'dotenv/config';
import {
  HttpStatus,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { hashEmailVerificationToken } from '../src/auth/email-verification/email-verification.constants.js';
import { GoogleAuthService } from '../src/auth/google/google-auth.service.js';
import { PasswordService } from '../src/auth/password/password.service.js';
import { EmailService } from '../src/email/email.service.js';
import { Role } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bearerHeaders, tokenIssuerFor, type IssueToken } from './support/e2e-auth.js';

describe('Email verification F-09 (PostgreSQL)', () => {
  const run = randomUUID().slice(0, 8);
  const password = 'Str0ng!IntegrationPass';

  let app: INestApplication;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  let base: string;
  let issueToken: IssueToken;
  let adminId: string;

  const createdUserIds: string[] = [];
  const sentEmails: Array<{ to: string; token: string }> = [];
  let shouldFailSmtp = false;
  let googleVerifyMock: ReturnType<typeof vi.fn>;

  const api = async (
    method: string,
    path: string,
    options: { user?: string; body?: unknown } = {},
  ) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(options.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(options.user === undefined
          ? {}
          : bearerHeaders(issueToken, false)(options.user)),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      text,
      body: text.length === 0 ? undefined : JSON.parse(text),
    };
  };

  beforeAll(async () => {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL is not set');
    }
    const dbUrl = new URL(process.env.DATABASE_URL);
    const dbName = dbUrl.pathname.replace(/^\//, '');
    if (dbUrl.hostname !== 'localhost' || dbUrl.port !== '5432' || dbName !== 'clothing_ecommerce_test') {
      throw new Error(`Refusing unexpected integration target "${dbUrl.hostname}:${dbUrl.port}/${dbName}"`);
    }

    googleVerifyMock = vi.fn();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(EmailService)
      .useValue({
        get isConfigured() {
          return true;
        },
        sendPasswordReset: vi.fn().mockResolvedValue(undefined),
        sendEmailVerification: vi.fn(
          async (input: { to: string; token: string }) => {
            if (shouldFailSmtp) {
              throw new Error('Simulated SMTP delivery failure');
            }
            sentEmails.push({ to: input.to, token: input.token });
          },
        ),
      })
      .overrideProvider(GoogleAuthService)
      .useValue({
        verifyToken: googleVerifyMock,
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    base = await app.getUrl();
    prisma = app.get(PrismaService);
    passwordService = app.get(PasswordService);
    issueToken = tokenIssuerFor(app);

    adminId = randomUUID();
    await prisma.user.create({
      data: {
        id: adminId,
        firstName: 'Admin',
        lastName: `F09-${run}`,
        email: `admin-f09-${run}@example.test`,
        passwordHash: await passwordService.hash(password),
        status: 'ACTIVE',
        role: Role.ADMIN,
        requiresEmailVerification: false,
        emailVerifiedAt: null,
      },
    });
    createdUserIds.push(adminId);
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await app?.close();
  });

  it('allows existing accounts with requiresEmailVerification=false and emailVerifiedAt=null to log in without modifying emailVerifiedAt', async () => {
    const existingId = randomUUID();
    const email = `existing-${run}@example.test`;
    await prisma.user.create({
      data: {
        id: existingId,
        firstName: 'Existing',
        lastName: 'Customer',
        email,
        passwordHash: await passwordService.hash(password),
        status: 'ACTIVE',
        role: Role.CUSTOMER,
        requiresEmailVerification: false,
        emailVerifiedAt: null,
      },
    });
    createdUserIds.push(existingId);

    const loginRes = await api('POST', '/auth/login', {
      body: { email, password },
    });

    expect(loginRes.status).toBe(HttpStatus.OK);
    expect(loginRes.body.accessToken).toEqual(expect.any(String));
    expect(loginRes.body.user.emailVerifiedAt).toBeNull();

    const persisted = await prisma.user.findUniqueOrThrow({ where: { id: existingId } });
    expect(persisted.emailVerifiedAt).toBeNull();
    expect(persisted.requiresEmailVerification).toBe(false);
  });

  it('allows admin-created delivery staff accounts to log in immediately without public verification', async () => {
    const email = `staff-${run}@example.test`;
    const created = await api('POST', '/admin/users', {
      user: adminId,
      body: {
        firstName: 'Staff',
        lastName: 'Courier',
        email,
        password,
      },
    });
    expect(created.status).toBe(HttpStatus.CREATED);
    createdUserIds.push(created.body.id);

    const persisted = await prisma.user.findUniqueOrThrow({ where: { id: created.body.id } });
    expect(persisted.requiresEmailVerification).toBe(false);
    expect(persisted.emailVerifiedAt).toBeNull();

    const loginRes = await api('POST', '/auth/login', {
      body: { email, password },
    });
    expect(loginRes.status).toBe(HttpStatus.OK);
    expect(loginRes.body.accessToken).toEqual(expect.any(String));
  });

  it('blocks new customer login until email verification completes, updates DB flags, and rejects token replay', async () => {
    const email = `customer-${run}@example.test`;
    const reg = await api('POST', '/users', {
      body: {
        firstName: 'New',
        lastName: 'Shopper',
        email,
        password,
      },
    });
    expect(reg.status).toBe(HttpStatus.CREATED);
    createdUserIds.push(reg.body.id);

    const sent = sentEmails.find((m) => m.to === email);
    expect(sent).toBeDefined();
    expect(reg.text).not.toContain(sent!.token);

    const beforeVerify = await prisma.user.findUniqueOrThrow({ where: { id: reg.body.id } });
    expect(beforeVerify.requiresEmailVerification).toBe(true);
    expect(beforeVerify.emailVerifiedAt).toBeNull();

    // Unverified login blocked with 403 EMAIL_NOT_VERIFIED
    const blocked = await api('POST', '/auth/login', {
      body: { email, password },
    });
    expect(blocked.status).toBe(HttpStatus.FORBIDDEN);
    expect(blocked.body.code).toBe('EMAIL_NOT_VERIFIED');

    // Google sign-in against unverified password account remains 409 Conflict
    googleVerifyMock.mockResolvedValueOnce({
      sub: `google-sub-${run}`,
      email,
      emailVerified: true,
      firstName: 'New',
      lastName: 'Shopper',
    });
    const googleBlocked = await api('POST', '/auth/google', {
      body: { idToken: 'fake-google-token' },
    });
    expect(googleBlocked.status).toBe(HttpStatus.CONFLICT);

    // Verify email using raw token
    const verifyRes = await api('POST', '/auth/verify-email', {
      body: { token: sent!.token },
    });
    expect(verifyRes.status).toBe(HttpStatus.OK);

    const afterVerify = await prisma.user.findUniqueOrThrow({ where: { id: reg.body.id } });
    expect(afterVerify.emailVerifiedAt).not.toBeNull();
    expect(afterVerify.requiresEmailVerification).toBe(false);

    // Token replay is rejected
    const replay = await api('POST', '/auth/verify-email', {
      body: { token: sent!.token },
    });
    expect(replay.status).toBe(HttpStatus.BAD_REQUEST);

    // Verified customer can now log in
    const loginRes = await api('POST', '/auth/login', {
      body: { email, password },
    });
    expect(loginRes.status).toBe(HttpStatus.OK);
    expect(loginRes.body.accessToken).toEqual(expect.any(String));

    // Verified account auto-links Google sign-in as before
    googleVerifyMock.mockResolvedValueOnce({
      sub: `google-sub-${run}`,
      email,
      emailVerified: true,
      firstName: 'New',
      lastName: 'Shopper',
    });
    const googleOk = await api('POST', '/auth/google', {
      body: { idToken: 'fake-google-token' },
    });
    expect(googleOk.status).toBe(HttpStatus.OK);
    expect(googleOk.body.accessToken).toEqual(expect.any(String));
  });

  it('rejects expired verification tokens and supports generic resend flow', async () => {
    const email = `resend-${run}@example.test`;
    const reg = await api('POST', '/users', {
      body: {
        firstName: 'Resend',
        lastName: 'Customer',
        email,
        password,
      },
    });
    expect(reg.status).toBe(HttpStatus.CREATED);
    createdUserIds.push(reg.body.id);

    const initialSent = sentEmails.filter((m) => m.to === email).at(-1)!;
    const initialHash = hashEmailVerificationToken(initialSent.token);

    // Force initial token expiry in DB
    await prisma.emailVerificationToken.update({
      where: { tokenHash: initialHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const expiredRes = await api('POST', '/auth/verify-email', {
      body: { token: initialSent.token },
    });
    expect(expiredRes.status).toBe(HttpStatus.BAD_REQUEST);

    // Resend for unknown vs unverified returns identical generic message
    const unknownResend = await api('POST', '/auth/resend-verification', {
      body: { email: `missing-${run}@example.test` },
    });
    const unverifiedResend = await api('POST', '/auth/resend-verification', {
      body: { email },
    });
    expect(unknownResend.status).toBe(HttpStatus.OK);
    expect(unverifiedResend.status).toBe(HttpStatus.OK);
    expect(unverifiedResend.body).toEqual(unknownResend.body);

    const resent = sentEmails.filter((m) => m.to === email).at(-1)!;
    expect(resent.token).not.toBe(initialSent.token);

    const verifyNew = await api('POST', '/auth/verify-email', {
      body: { token: resent.token },
    });
    expect(verifyNew.status).toBe(HttpStatus.OK);

    // Resend after verification still returns the same generic message without sending
    const countBefore = sentEmails.length;
    const verifiedResend = await api('POST', '/auth/resend-verification', {
      body: { email },
    });
    expect(verifiedResend.status).toBe(HttpStatus.OK);
    expect(verifiedResend.body).toEqual(unknownResend.body);
    expect(sentEmails.length).toBe(countBefore);
  });

  it('creates new Google customers verified without requiring public email verification', async () => {
    const email = `google-new-${run}@example.test`;
    googleVerifyMock.mockResolvedValueOnce({
      sub: `google-new-sub-${run}`,
      email,
      emailVerified: true,
      firstName: 'Google',
      lastName: 'Shopper',
    });

    const res = await api('POST', '/auth/google', {
      body: { idToken: 'fake-google-new-token' },
    });
    expect(res.status).toBe(HttpStatus.OK);
    expect(res.body.accessToken).toEqual(expect.any(String));

    const persisted = await prisma.user.findUniqueOrThrow({ where: { email } });
    createdUserIds.push(persisted.id);
    expect(persisted.emailVerifiedAt).not.toBeNull();
    expect(persisted.requiresEmailVerification).toBe(false);
  });

  it('cleans up newly created user when SMTP delivery fails during registration', async () => {
    const email = `smtp-fail-${run}@example.test`;
    shouldFailSmtp = true;
    try {
      const res = await api('POST', '/users', {
        body: {
          firstName: 'Failed',
          lastName: 'Mail',
          email,
          password,
        },
      });
      expect(res.status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    } finally {
      shouldFailSmtp = false;
    }

    const row = await prisma.user.findUnique({ where: { email } });
    expect(row).toBeNull();
  });
});
