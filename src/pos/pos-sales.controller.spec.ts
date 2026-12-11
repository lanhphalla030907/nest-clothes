import { describe, expect, it } from 'vitest';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';
import { PosSalesController } from './pos-sales.controller.js';
import { PosController } from './pos.controller.js';
import { Role } from '../generated/prisma/enums.js';

describe('POS controllers RBAC metadata', () => {
  it('allows ADMIN and CASHIER on POS sale endpoint', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, PosSalesController);
    expect(roles).toEqual([Role.ADMIN, Role.CASHIER]);
  });

  it('allows ADMIN and CASHIER on POS catalog endpoint', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, PosController);
    expect(roles).toEqual([Role.ADMIN, Role.CASHIER]);
  });
});
