import { Role } from '../../generated/prisma/enums.js';


export const ASSIGNABLE_ROLES: readonly Role[] = [
  Role.CUSTOMER,
  Role.ADMIN,
  Role.CASHIER,
  Role.DELIVERY_STAFF,
];
