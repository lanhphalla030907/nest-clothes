/** Singleton id for the one store settings row. */
export const STORE_SETTINGS_ID = 'default' as const;

/** The asset the storefront uses until an admin supplies a custom logo. */
export const DEFAULT_STORE_LOGO_URL = '/logo.png' as const;

/** Base currency for stored product/order money. Product prices are stored in USD. */
export const STORE_BASE_CURRENCY = 'USD' as const;

/** Supported storefront display currencies. */
export const STORE_DISPLAY_CURRENCIES = ['USD', 'KHR'] as const;
export type StoreDisplayCurrency = (typeof STORE_DISPLAY_CURRENCIES)[number];

/**
 * Manual exchange-rate direction: 1 USD = X KHR.
 * Admin can update this (e.g. 4000). No automatic FX API.
 */
export const DEFAULT_USD_TO_KHR_RATE = 4100;
export const MIN_USD_TO_KHR_RATE = 0.01;
export const MAX_USD_TO_KHR_RATE = 100000;

export const STORE_SETTINGS_DEFAULTS = {
  storeName: 'LOMOR',
  storeLogoUrl: DEFAULT_STORE_LOGO_URL,
  currency: STORE_BASE_CURRENCY,
  usdToKhrRate: DEFAULT_USD_TO_KHR_RATE,
} as const;

/** ISO 4217 code format (normalized to uppercase before validation). */
export const ISO_CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

type IntlWithSupportedValues = typeof Intl & {
  supportedValuesOf?: (key: 'currency') => string[];
};

/** Real ISO 4217 codes from the runtime; a small fallback covers older Node runtimes. */
export const ISO_CURRENCY_CODES: readonly string[] =
  typeof (Intl as IntlWithSupportedValues).supportedValuesOf === 'function'
    ? (Intl as IntlWithSupportedValues).supportedValuesOf!('currency')
    : ['USD', 'EUR', 'GBP', 'KHR', 'JPY', 'AUD', 'CAD', 'CHF', 'CNY', 'SGD'];

/** At least 7 digits, 7-30 characters, using common phone punctuation. */
export const PHONE_PATTERN = /^(?=(?:\D*\d){7,})\+?[0-9()\s.-]{7,30}$/;

/** Dedicated Cloudinary folder for the singleton store brand logo. */
export const STORE_LOGO_UPLOAD_FOLDER = 'store/branding' as const;

/** Store logo upload is limited more tightly than generic product media. */
export const STORE_LOGO_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

export const STORE_LOGO_ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const STORE_LOGO_ALLOWED_FORMATS = ['jpg', 'png', 'webp'] as const;
