import { GUARDS_METADATA } from '@nestjs/common/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Role } from '../generated/prisma/enums.js';
import { PosController } from './pos.controller.js';

describe('PosController', () => {
  let service: { findVariants: ReturnType<typeof vi.fn> };
  let controller: PosController;

  beforeEach(() => {
    service = { findVariants: vi.fn() };
    controller = new PosController(service as never);
  });

  it('passes the query through to the service', async () => {
    const response = { items: [], pagination: {} };
    service.findVariants.mockResolvedValue(response);

    await expect(
      controller.findVariants({ query: 'tee', page: 1, limit: 10 }),
    ).resolves.toBe(response);
    expect(service.findVariants).toHaveBeenCalledWith({
      query: 'tee',
      page: 1,
      limit: 10,
    });
  });

  it('is restricted to ADMIN and CASHIER (POS endpoint)', () => {
    expect(Reflect.getMetadata(ROLES_KEY, PosController)).toEqual([Role.ADMIN, Role.CASHIER]);

    const guards = Reflect.getMetadata(
      GUARDS_METADATA,
      PosController,
    ) as unknown[];

    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
  });
});
