import { Role } from '../../generated/prisma/enums.js';


export const ASSIGNABLE_ROLES: readonly Role[] = [
  Role.CUSTOMER,
  Role.ADMIN,
  Role.DELIVERY_STAFF,
];
