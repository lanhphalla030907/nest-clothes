import { GUARDS_METADATA } from '@nestjs/common/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES_KEY } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { AdminInventoryController } from './admin-inventory.controller.js';

describe('AdminInventoryController', () => {
  let service: any;
  let controller: AdminInventoryController;

  beforeEach(() => {
    service = {
      findOne: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      bulkUpdate: vi.fn(),
      createMovement: vi.fn(),
      listMovements: vi.fn(),
    };
    controller = new AdminInventoryController(service);
  });

  it('is restricted to administrators', () => {
    expect(Reflect.getMetadata(ROLES_KEY, AdminInventoryController)).toEqual([Role.ADMIN]);
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminInventoryController) as unknown[];
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
  });

  it('passes authenticated admin identity to movement creation (not client-supplied)', async () => {
    service.createMovement.mockResolvedValue({ movement: { id: 'm1' }, inventory: { id: 'i1' } });
    const adminUser = { id: 'admin-1', email: 'a@example.com', role: Role.ADMIN } as any;
    const dto = { movementType: 'IN', quantity: 5, reason: 'RESTOCK', note: 'n' } as any;

    await controller.createMovement('p1', 'v1', dto, adminUser);

    expect(service.createMovement).toHaveBeenCalledWith('p1', 'v1', dto, adminUser);
    // only 4 args: no createdByAdminId from body
    expect(service.createMovement.mock.calls[0]).toHaveLength(4);
  });

  it('lists movements with query', async () => {
    service.listMovements.mockResolvedValue({ items: [], page: 1, limit: 20, total: 0, totalPages: 0 });
    await controller.listMovements('p1', 'v1', { page: 2, limit: 10 } as any);
    expect(service.listMovements).toHaveBeenCalledWith('p1', 'v1', { page: 2, limit: 10 });
  });
});
