
export const CUSTOMERS_DEFAULT_PAGE_SIZE = 20;
export const CUSTOMERS_MAX_PAGE_SIZE = 100;
export const CUSTOMER_LIST_SORT_BY = [
  'createdAt',
  'name',
  'totalOrders',
  'totalSpent',
] as const;
export type CustomerListSortBy = (typeof CUSTOMER_LIST_SORT_BY)[number];

/** Sort directions. */
export const CUSTOMER_LIST_SORT_ORDERS = ['asc', 'desc'] as const;
export type CustomerListSortOrder =
  (typeof CUSTOMER_LIST_SORT_ORDERS)[number];

/** Default sort: newest registrations first. */
export const CUSTOMER_LIST_DEFAULT_SORT_BY: CustomerListSortBy = 'createdAt';
export const CUSTOMER_LIST_DEFAULT_SORT_ORDER: CustomerListSortOrder = 'desc';

export const CUSTOMER_ORDER_ACTIVITY = [
  'WITH_ORDERS',
  'WITHOUT_ORDERS',
] as const;
export type CustomerOrderActivity = (typeof CUSTOMER_ORDER_ACTIVITY)[number];
export const NEW_CUSTOMER_WINDOW_DAYS = 30;
export const CUSTOMER_RECENT_ORDERS_LIMIT = 5;
