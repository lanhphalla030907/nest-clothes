import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { Role } from '../../generated/prisma/enums.js';
import { AccessTokenService } from './access-token.service.js';
import type { JwtSettings } from './jwt.config.js';

const settings: JwtSettings = {
  secret: 'test-secret-which-is-long-enough-1234567890',
  expiresIn: '15m',
  issuer: 'clothes-ecommerce-api',
  audience: 'clothes-ecommerce-clients',
};

function makeService(overrides: Partial<JwtSettings> = {}) {
  const jwt = new JwtService();
  return { jwt, service: new AccessTokenService(jwt, { ...settings, ...overrides }) };
}

const baseUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'user@test.local',
  passwordChangedAt: null,
};

describe('AccessTokenService', () => {
  it('accepts CUSTOMER token', async () => {
    const { service } = makeService();
    const token = service.sign({ ...baseUser, role: Role.CUSTOMER });
    const payload = await service.verify(token);
    expect(payload.sub).toBe(baseUser.id);
    expect(payload.role).toBe(Role.CUSTOMER);
  });

  it('accepts ADMIN token', async () => {
    const { service } = makeService();
    const token = service.sign({ ...baseUser, role: Role.ADMIN });
    const payload = await service.verify(token);
    expect(payload.role).toBe(Role.ADMIN);
  });

  it('accepts DELIVERY_MANAGER token', async () => {
    const { service } = makeService();
    const token = service.sign({ ...baseUser, role: Role.DELIVERY_MANAGER });
    const payload = await service.verify(token);
    expect(payload.role).toBe(Role.DELIVERY_MANAGER);
  });

  it('accepts DELIVERY_STAFF token', async () => {
    const { service } = makeService();
    const token = service.sign({ ...baseUser, role: Role.DELIVERY_STAFF });
    const payload = await service.verify(token);
    expect(payload.role).toBe(Role.DELIVERY_STAFF);
  });

  it('accepts CASHIER token', async () => {
    const { service } = makeService();
    const token = service.sign({ ...baseUser, role: Role.CASHIER });
    const payload = await service.verify(token);
    expect(payload.role).toBe(Role.CASHIER);
  });

  it('rejects unknown role', async () => {
    const { jwt, service } = makeService();
    const token = jwt.sign(
      { sub: baseUser.id, email: baseUser.email, role: 'SUPERUSER', pwd: 0 },
      { secret: settings.secret, issuer: settings.issuer, audience: settings.audience, algorithm: 'HS256', expiresIn: '15m' },
    );
    await expect(service.verify(token)).rejects.toThrow('Access token payload is not usable');
  });

  it('rejects invalid signature', async () => {
    const { service } = makeService();
    const { service: other } = makeService({ secret: 'different-secret-that-is-long-enough-999' });
    const token = other.sign({ ...baseUser, role: Role.CASHIER });
    await expect(service.verify(token)).rejects.toThrow();
  });

  it('rejects expired token', async () => {
    const jwt = new JwtService();
    const service = new AccessTokenService(jwt, settings);
    const token = jwt.sign(
      { sub: baseUser.id, email: baseUser.email, role: Role.CASHIER, pwd: 0 },
      { secret: settings.secret, issuer: settings.issuer, audience: settings.audience, algorithm: 'HS256', expiresIn: -10 },
    );
    await expect(service.verify(token)).rejects.toThrow();
  });
});
