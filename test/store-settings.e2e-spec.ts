import 'dotenv/config';
import {
  HttpStatus,
  ValidationPipe,
  type INestApplication,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../src/app.module.js';
import { Prisma, type StoreSetting } from '../src/generated/prisma/client.js';
import { Role } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  assertIsTestDatabase,
  resolveTestDatabaseUrl,
} from '../scripts/test-database.mjs';
import { tokenIssuerFor, type IssueToken } from './support/e2e-auth.js';

/**
 * Store settings against the isolated PostgreSQL test database.
 *
 * The singleton row is shared by every suite, so this test records its original
 * value and restores it in `afterAll` instead of deleting unrelated fixtures.
 */
describe('Store settings (PostgreSQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let issueToken: IssueToken;
  let adminId: string;
  let customerId: string;
  let originalSettings: StoreSetting | null;

  const api = async (
    method: string,
    path: string,
    options: {
      user?: string;
      role?: Role;
      body?: unknown;
    } = {},
  ) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(options.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(options.user === undefined
          ? {}
          : {
              Authorization: `Bearer ${issueToken(
                options.user,
                options.role ?? Role.CUSTOMER,
              )}`,
            }),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });

    const text = await res.text();

    return {
      status: res.status,
      body: text.length === 0 ? undefined : JSON.parse(text),
    };
  };

  const adminHeadersUser = () => adminId;

  beforeAll(async () => {
    // Never let a misconfigured URL point these writes at the development DB.
    const testUrl = new URL(resolveTestDatabaseUrl());
    assertIsTestDatabase(testUrl);
    process.env.DATABASE_URL = testUrl.toString();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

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
    issueToken = tokenIssuerFor(app);

    adminId = randomUUID();
    customerId = randomUUID();
    await prisma.user.createMany({
      data: [
        {
          id: adminId,
          firstName: 'Store',
          lastName: 'Admin',
          email: `store-admin-${adminId}@example.test`,
          passwordHash: 'not-used-here',
          status: 'ACTIVE',
          role: Role.ADMIN,
        },
        {
          id: customerId,
          firstName: 'Store',
          lastName: 'Customer',
          email: `store-customer-${customerId}@example.test`,
          passwordHash: 'not-used-here',
          status: 'ACTIVE',
          role: Role.CUSTOMER,
        },
      ],
    });

    originalSettings = await prisma.storeSetting.findUnique({
      where: { id: 'default' },
    });
  }, 120_000);

  afterAll(async () => {
    if (prisma) {
      if (originalSettings === null) {
        await prisma.storeSetting.deleteMany({ where: { id: 'default' } });
      } else {
        await prisma.storeSetting.update({
          where: { id: 'default' },
          data: {
            storeName: originalSettings.storeName,
            storeLogoUrl: originalSettings.storeLogoUrl,
            storeLogoPublicId: originalSettings.storeLogoPublicId,
            description: originalSettings.description,
            contactEmail: originalSettings.contactEmail,
            phoneNumber: originalSettings.phoneNumber,
            address:
              originalSettings.address === null
                ? Prisma.DbNull
                : (originalSettings.address as Prisma.InputJsonValue),
            currency: originalSettings.currency,
            usdToKhrRate: originalSettings.usdToKhrRate,
            socialLinks:
              originalSettings.socialLinks === null
                ? Prisma.DbNull
                : (originalSettings.socialLinks as Prisma.InputJsonValue),
          },
        });
      }

      await prisma.user.deleteMany({
        where: { id: { in: [adminId, customerId] } },
      });
    }
    await app?.close();
  });

  describe('authorisation', () => {
    it('refuses unauthenticated admin reads and writes with 401', async () => {
      expect((await api('GET', '/admin/store-settings')).status).toBe(
        HttpStatus.UNAUTHORIZED,
      );
      expect(
        (
          await api('PATCH', '/admin/store-settings', {
            body: { storeName: 'Nope' },
          })
        ).status,
      ).toBe(HttpStatus.UNAUTHORIZED);
    });

    it('refuses an authenticated CUSTOMER with 403', async () => {
      expect(
        (await api('GET', '/admin/store-settings', { user: customerId })).status,
      ).toBe(HttpStatus.FORBIDDEN);
      expect(
        (
          await api('PATCH', '/admin/store-settings', {
            user: customerId,
            body: { storeName: 'Nope' },
          })
        ).status,
      ).toBe(HttpStatus.FORBIDDEN);
    });

    it('serves an ADMIN and leaves the public route open', async () => {
      expect(
        (
          await api('GET', '/admin/store-settings', {
            user: adminHeadersUser(),
            role: Role.ADMIN,
          })
        ).status,
      ).toBe(HttpStatus.OK);
      expect((await api('GET', '/store-settings/public')).status).toBe(
        HttpStatus.OK,
      );
    });
  });

  describe('singleton lifecycle', () => {
    it('creates the default row when missing and never duplicates it', async () => {
      // The authorisation test above has already triggered first-read creation.
      for (let i = 0; i < 4; i += 1) {
        const admin = await api('GET', '/admin/store-settings', {
          user: adminHeadersUser(),
          role: Role.ADMIN,
        });
        const publicRead = await api('GET', '/store-settings/public');

        expect(admin.status).toBe(HttpStatus.OK);
        expect(publicRead.status).toBe(HttpStatus.OK);
        expect(admin.body.id).toBe('default');
      }

      expect(await prisma.storeSetting.count()).toBe(1);
    });

    it('returns the official defaults and the fallback logo', async () => {
      const res = await api('GET', '/store-settings/public');

      expect(res.body).toMatchObject({
        storeName: 'LOMOR',
        storeLogoUrl: '/logo.png',
        currency: 'USD',
        usdToKhrRate: '4100.00',
      });
    });
  });

  describe('PATCH /admin/store-settings', () => {
    it('updates permitted fields and normalizes currency and URLs', async () => {
      const res = await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body: {
          storeName: '  LOMOR Store  ',
          description: '  Elevated essentials.  ',
          contactEmail: ' Hello@Lomor.test ',
          phoneNumber: '+855 123 456 78',
          address: { line1: '12 Street', countryCode: ' kh ' },
          currency: ' usd ',
          socialLinks: { website: ' https://lomor.test ' },
        },
      });

      expect(res.status).toBe(HttpStatus.OK);
      expect(res.body).toMatchObject({
        id: 'default',
        storeName: 'LOMOR Store',
        description: 'Elevated essentials.',
        contactEmail: 'Hello@Lomor.test',
        phoneNumber: '+855 123 456 78',
        address: { line1: '12 Street', countryCode: 'KH' },
        currency: 'USD',
        socialLinks: { website: 'https://lomor.test' },
      });
      expect(res.body).not.toHaveProperty('storeLogoPublicId');
    });

    it('leaves omitted fields untouched on a partial update', async () => {
      const res = await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body: { storeName: 'LOMOR' },
      });

      expect(res.status).toBe(HttpStatus.OK);
      expect(res.body).toMatchObject({
        storeName: 'LOMOR',
        description: 'Elevated essentials.',
        contactEmail: 'Hello@Lomor.test',
        currency: 'USD',
        usdToKhrRate: '4100.00',
      });
    });

    it('updates usdToKhrRate and currency, persists Decimal(10,2), and exposes it in admin and public responses', async () => {
      const patchRes = await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body: { currency: 'khr', usdToKhrRate: 4000 },
      });

      expect(patchRes.status).toBe(HttpStatus.OK);
      expect(patchRes.body).toMatchObject({
        currency: 'KHR',
        usdToKhrRate: '4000.00',
      });

      const publicRes = await api('GET', '/store-settings/public');
      expect(publicRes.status).toBe(HttpStatus.OK);
      expect(publicRes.body).toMatchObject({
        currency: 'KHR',
        usdToKhrRate: '4000.00',
      });

      const rateOnlyRes = await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body: { usdToKhrRate: 4050.25 },
      });
      expect(rateOnlyRes.status).toBe(HttpStatus.OK);
      expect(rateOnlyRes.body).toMatchObject({
        storeName: 'LOMOR',
        currency: 'KHR',
        usdToKhrRate: '4050.25',
      });

      const row = await prisma.storeSetting.findUnique({ where: { id: 'default' } });
      expect(row?.usdToKhrRate.toFixed(2)).toBe('4050.25');
    });

    it.each([
      ['invalid email', { contactEmail: 'not-an-email' }],
      ['short phone number', { phoneNumber: '123' }],
      ['currency symbol', { currency: '$' }],
      ['unknown currency code', { currency: 'ZZZ' }],
      ['unsupported display currency', { currency: 'EUR' }],
      ['immutable baseCurrency field', { baseCurrency: 'KHR' }],
      ['zero usdToKhrRate', { usdToKhrRate: 0 }],
      ['negative usdToKhrRate', { usdToKhrRate: -4000 }],
      ['below-min usdToKhrRate', { usdToKhrRate: 0.001 }],
      ['above-max usdToKhrRate', { usdToKhrRate: 100000.01 }],
      ['3-decimal usdToKhrRate', { usdToKhrRate: 4000.123 }],
      ['boolean usdToKhrRate', { usdToKhrRate: true }],
      ['array usdToKhrRate', { usdToKhrRate: [4000] }],
      ['null usdToKhrRate', { usdToKhrRate: null }],
      ['non-numeric usdToKhrRate', { usdToKhrRate: 'abc' }],
      ['invalid social URL', { socialLinks: { website: 'javascript:alert(1)' } }],
      ['invalid address field', { address: { countryCode: 'USA' } }],
      ['unexpected top-level field', { storeLogoPublicId: 'store/logo' }],
      ['null required field', { storeName: null }],
      ['empty patch', {}],
    ])('rejects %s with 400', async (_name, body) => {
      const res = await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body,
      });

      expect(res.status).toBe(HttpStatus.BAD_REQUEST);
    });

    it('does not change the singleton id or internal logo fields', async () => {
      const before = await prisma.storeSetting.findUnique({
        where: { id: 'default' },
      });

      await api('PATCH', '/admin/store-settings', {
        user: adminHeadersUser(),
        role: Role.ADMIN,
        body: { description: 'Still LOMOR.' },
      });

      const after = await prisma.storeSetting.findUnique({
        where: { id: 'default' },
      });

      expect(after?.id).toBe('default');
      expect(after?.storeLogoPublicId).toBe(before?.storeLogoPublicId);
      expect(await prisma.storeSetting.count()).toBe(1);
    });
  });

  describe('GET /store-settings/public', () => {
    it('exposes only the permitted public fields', async () => {
      const res = await api('GET', '/store-settings/public');

      expect(res.status).toBe(HttpStatus.OK);
      expect(Object.keys(res.body).sort()).toEqual(
        [
          'storeName',
          'storeLogoUrl',
          'description',
          'contactEmail',
          'phoneNumber',
          'address',
          'currency',
          'usdToKhrRate',
          'socialLinks',
        ].sort(),
      );
      expect(res.body).not.toHaveProperty('id');
      expect(res.body).not.toHaveProperty('storeLogoPublicId');
      expect(res.body).not.toHaveProperty('createdAt');
      expect(res.body).not.toHaveProperty('updatedAt');
    });
  });
});
