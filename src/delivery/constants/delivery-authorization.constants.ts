import { Role } from '../../generated/prisma/enums.js';

export const DELIVERY_MANAGER_ROLES = [
  Role.ADMIN,
  Role.DELIVERY_MANAGER,
] as const;

export const DELIVERY_STAFF_ROLES = [Role.DELIVERY_STAFF] as const;
