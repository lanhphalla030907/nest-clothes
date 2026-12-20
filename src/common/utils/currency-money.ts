import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

/** Currencies a new customer checkout can request. */
export const CHECKOUT_CURRENCIES = ['USD', 'KHR'] as const;
export type CheckoutCurrency = (typeof CHECKOUT_CURRENCIES)[number];

export const USD_BASE_CURRENCY = 'USD' as const;
export const KHR_CURRENCY = 'KHR' as const;

/** Explicit provenance written on newly created financial snapshots. */
export const USD_BASE_NO_CONVERSION = 'USD_BASE_NO_CONVERSION' as const;
export const MANUAL_ADMIN_RATE = 'MANUAL_ADMIN_RATE' as const;

export interface CheckoutFxCandidate {
  rate: unknown;
  capturedAt?: Date;
}

export interface CheckoutPricingSnapshot {
  currency: CheckoutCurrency;
  baseCurrency: typeof USD_BASE_CURRENCY;
  fxRateUsdToKhr: Prisma.Decimal | null;
  fxRateCapturedAt: Date | null;
  fxRateSource: string;
  subtotal: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  subtotalUsd: Prisma.Decimal;
  shippingFeeUsd: Prisma.Decimal;
  discountAmountUsd: Prisma.Decimal;
  totalAmountUsd: Prisma.Decimal;
}

export interface UsdCheckoutAmounts {
  subtotal: Prisma.Decimal;
  shippingFee: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
}

/**
 * Rejects anything outside the two supported checkout currencies. Used in the
 * service as well as the DTO because quotes and orders must remain trustworthy
 * if another caller bypasses HTTP validation.
 */
export function assertCheckoutCurrency(
  currency: unknown,
): asserts currency is CheckoutCurrency {
  if (currency !== USD_BASE_CURRENCY && currency !== KHR_CURRENCY) {
    throw new BadRequestException('Currency must be one of: USD, KHR');
  }
}

export function toCheckoutDecimal(value: unknown, field: string): Prisma.Decimal {
  if (value === null || value === undefined || value === '') {
    throw new BadRequestException(`${field} is required`);
  }

  let parsed: Prisma.Decimal;
  try {
    parsed = value instanceof Prisma.Decimal ? value : new Prisma.Decimal(String(value));
  } catch {
    throw new BadRequestException(`${field} must be a valid decimal amount`);
  }
  if (!parsed.isFinite()) {
    throw new BadRequestException(`${field} must be a finite decimal amount`);
  }
  return parsed;
}

/** Reads and validates the manual 1 USD = X KHR rate from a DB-backed setting. */
export function requirePositiveUsdToKhrRate(value: unknown): Prisma.Decimal {
  const rate = toCheckoutDecimal(value, 'usdToKhrRate');
  if (rate.isNegative() || rate.isZero()) {
    throw new BadRequestException('The configured USD to KHR rate must be positive');
  }
  return rate;
}

/**
 * Converts a USD-base amount to whole riel using the captured manual rate.
 * Decimal arithmetic avoids floating-point drift; HALF_UP is applied once, to
 * the component being converted, never to an already converted amount.
 */
export function convertUsdToWholeRiel(
  usdAmount: Prisma.Decimal,
  rate: Prisma.Decimal,
): Prisma.Decimal {
  return usdAmount.mul(rate).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Prices a USD-base evaluation in the requested transaction currency.
 *
 * KHR amounts are derived component by component (subtotal, shipping and
 * discount) and the grand total is the sum of those rounded components. The
 * original USD figures are always kept as mirrors. USD quotes mirror their own
 * canonical amounts and carry no FX snapshot.
 */
export function priceUsdCheckoutAmounts(
  usdAmounts: UsdCheckoutAmounts,
  currency: unknown,
  fx?: CheckoutFxCandidate,
): CheckoutPricingSnapshot {
  assertCheckoutCurrency(currency);

  const usdScale = (value: Prisma.Decimal) =>
    value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const subtotalUsd = usdScale(toCheckoutDecimal(usdAmounts.subtotal, 'subtotalUsd'));
  const shippingFeeUsd = usdScale(
    toCheckoutDecimal(usdAmounts.shippingFee, 'shippingFeeUsd'),
  );
  const discountAmountUsd = usdScale(
    toCheckoutDecimal(usdAmounts.discountAmount, 'discountAmountUsd'),
  );
  const totalAmountUsd = usdScale(
    subtotalUsd.plus(shippingFeeUsd).minus(discountAmountUsd),
  );

  if (currency === USD_BASE_CURRENCY) {
    return {
      currency,
      baseCurrency: USD_BASE_CURRENCY,
      fxRateUsdToKhr: null,
      fxRateCapturedAt: null,
      fxRateSource: USD_BASE_NO_CONVERSION,
      subtotal: subtotalUsd,
      shippingFee: shippingFeeUsd,
      discountAmount: discountAmountUsd,
      totalAmount: totalAmountUsd,
      subtotalUsd,
      shippingFeeUsd,
      discountAmountUsd,
      totalAmountUsd,
    };
  }

  const rate = requirePositiveUsdToKhrRate(fx?.rate);
  if (!(fx?.capturedAt instanceof Date)) {
    throw new BadRequestException('A KHR checkout requires a captured exchange-rate timestamp');
  }
  const subtotal = convertUsdToWholeRiel(subtotalUsd, rate);
  const shippingFee = convertUsdToWholeRiel(shippingFeeUsd, rate);
  const discountAmount = convertUsdToWholeRiel(discountAmountUsd, rate);
  const totalAmount = subtotal.plus(shippingFee).minus(discountAmount);

  if (totalAmount.isNegative()) {
    throw new BadRequestException(
      'The selected currency cannot represent this checkout total',
    );
  }

  return {
    currency,
    baseCurrency: USD_BASE_CURRENCY,
    fxRateUsdToKhr: rate,
    fxRateCapturedAt: fx.capturedAt,
    fxRateSource: MANUAL_ADMIN_RATE,
    subtotal,
    shippingFee,
    discountAmount,
    totalAmount,
    subtotalUsd,
    shippingFeeUsd,
    discountAmountUsd,
    totalAmountUsd,
  };
}

/** Converts one USD-base line amount into the snapshot's transaction currency. */
export function convertLineUsdAmount(
  usdAmount: Prisma.Decimal,
  snapshot: Pick<
    CheckoutPricingSnapshot,
    'currency' | 'fxRateUsdToKhr'
  >,
): Prisma.Decimal {
  const usd = toCheckoutDecimal(usdAmount, 'usdAmount').toDecimalPlaces(2);
  if (snapshot.currency === USD_BASE_CURRENCY) return usd;
  return convertUsdToWholeRiel(usd, requirePositiveUsdToKhrRate(snapshot.fxRateUsdToKhr));
}

/**
 * Rebuilds the authoritative pricing from persisted USD mirrors and the FX
 * snapshot stored with a quote/order. This deliberately never reads a current
 * rate: an accepted transaction can only be checked against its own rate.
 */
export function rebuildPricingFromSnapshot(values: {
  currency: unknown;
  subtotalUsd: unknown;
  shippingFeeUsd: unknown;
  discountAmountUsd: unknown;
  fxRateUsdToKhr?: unknown;
  fxRateCapturedAt?: Date | null;
  fxRateSource?: string;
}): CheckoutPricingSnapshot {
  assertCheckoutCurrency(values.currency);
  const usdAmounts: UsdCheckoutAmounts = {
    subtotal: toCheckoutDecimal(values.subtotalUsd, 'subtotalUsd'),
    shippingFee: toCheckoutDecimal(values.shippingFeeUsd, 'shippingFeeUsd'),
    discountAmount: toCheckoutDecimal(values.discountAmountUsd, 'discountAmountUsd'),
  };
  const pricing = priceUsdCheckoutAmounts(
    usdAmounts,
    values.currency,
    values.fxRateUsdToKhr === null || values.fxRateUsdToKhr === undefined
      ? undefined
      : { rate: values.fxRateUsdToKhr, capturedAt: values.fxRateCapturedAt ?? undefined },
  );

  if (
    (values.fxRateSource ?? '') !== pricing.fxRateSource ||
    (pricing.fxRateUsdToKhr === null
      ? values.fxRateUsdToKhr !== null && values.fxRateUsdToKhr !== undefined
      : !pricing.fxRateUsdToKhr.equals(
          toCheckoutDecimal(values.fxRateUsdToKhr, 'fxRateUsdToKhr'),
        )) ||
    (pricing.fxRateCapturedAt === null
      ? values.fxRateCapturedAt !== null && values.fxRateCapturedAt !== undefined
      : !(values.fxRateCapturedAt instanceof Date))
  ) {
    throw new BadRequestException('Invalid FX snapshot for this transaction');
  }

  return pricing;
}
