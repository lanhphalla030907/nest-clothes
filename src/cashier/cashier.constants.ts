import { PosPaymentMethod } from '../pos/dto/create-pos-sale.dto.js';

/** The authoritative shape of a completed in-store sale in `orders`. */
export const CASHIER_ORDER_STATUS = 'DELIVERED';
export const CASHIER_SHIPPING_PROVIDER_CODE = 'POS';

/**
 * Only these providers can settle a POS sale: the store provider for cash/card
 * and the manual ABA Merchant provider for QR. The online PayWay provider is
 * deliberately excluded so an online payment can never appear as a POS sale.
 */
export const CASHIER_PAYMENT_PROVIDERS = ['POS', 'ABA'] as const;
export const CASHIER_PAYMENT_STATUS = 'PAID';

/** Every persisted POS payment method, taken from the POS DTO rather than retyped. */
export const CASHIER_PAYMENT_METHODS = Object.values(PosPaymentMethod);

export const CASHIER_DEFAULT_PAGE = 1;
export const CASHIER_DEFAULT_LIMIT = 20;
export const CASHIER_MAX_LIMIT = 100;
export const CASHIER_RECENT_TRANSACTION_LIMIT = 8;
export const CASHIER_MAX_SEARCH_LENGTH = 100;

/** Calendar date in the reporting timezone, without a time component. */
export const CASHIER_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
