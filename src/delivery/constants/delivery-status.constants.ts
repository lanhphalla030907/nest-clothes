import { DeliveryStatus } from '../../generated/prisma/enums.js';
export const DELIVERY_STATUS_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  PENDING_ASSIGNMENT: ['ASSIGNED'],
  ASSIGNED: ['OUT_FOR_DELIVERY', 'FAILED_DELIVERY', 'RETURNED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED_DELIVERY', 'RETURNED'],
  DELIVERED: [],
  FAILED_DELIVERY: ['OUT_FOR_DELIVERY', 'RETURNED'],
  RETURNED: [],
};

export function isValidDeliveryTransition(
  from: DeliveryStatus,
  to: DeliveryStatus,
): boolean {
  if (from === to) {
    return false;
  }
  return (DELIVERY_STATUS_TRANSITIONS[from] ?? []).includes(to);
}
export const ELIGIBLE_ORDER_STATUSES_FOR_ASSIGNMENT = ['CONFIRMED', 'PROCESSING'];
