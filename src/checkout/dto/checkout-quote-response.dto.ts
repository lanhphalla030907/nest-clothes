import { toMoneyString } from '../../common/utils/money.js';
import type { AdministrativeLocationResponseDto } from '../../locations/dto/administrative-location-response.dto.js';
import type { AppliedPromotionSnapshot } from '../../promotions/promotion-evaluator.service.js';
import type { CheckoutPaymentMethod } from './create-checkout-quote.dto.js';

export interface CheckoutQuoteItem {
  variantId: string;
  productName: string;
  sku: string;
  variantOptions: { optionName: string; optionValue: string }[];
  unitPrice: string;
  quantity: number;
  lineTotal: string;
}

export class CheckoutQuoteResponseDto {
  quoteId: string;
  paymentMethod: CheckoutPaymentMethod;
  addressId: string;
  shippingProvider: {
    id: string;
    code: string;
    name: string;
    fee: string;
  };
  administrativeLocationPath: AdministrativeLocationResponseDto[] | null;
  items: CheckoutQuoteItem[];
  subtotal: string;
  shippingFee: string;
  discountAmount: string;
  totalAmount: string;
  /** The normalised code that actually applied, or null when none did. */
  couponCode: string | null;
  /** The coupon slot, after stacking and the non-negative-total cap. */
  appliedCoupon: AppliedPromotionSnapshot | null;
  /** The single best automatic promotion that applied, if any. */
  appliedAutomaticPromotion: AppliedPromotionSnapshot | null;
  /** The same promotions in application order: coupon first, automatic second. */
  appliedPromotions: AppliedPromotionSnapshot[];
  currency: string;
  baseCurrency: string;
  /** Exact rate copied into the quote, or null for a USD quote. */
  fxRateUsdToKhr: string | null;
  fxRateCapturedAt: Date | null;
  fxRateSource: string;
  /** USD mirrors of the canonical amounts above. */
  subtotalUsd: string;
  shippingFeeUsd: string;
  discountAmountUsd: string;
  totalAmountUsd: string;
  expiresAt: Date;
  /** Optional customer delivery instructions (trimmed). */
  customerNote: string | null;

  static fromValues(values: {
    quoteId: string;
    paymentMethod: CheckoutPaymentMethod;
    addressId: string;
    provider: { id: string; code: string; name: string };
    /** Provider fee already expressed in the quote's transaction currency. */
    providerFee: { toString(): string };
    administrativeLocationPath: AdministrativeLocationResponseDto[] | null;
    items: {
      variantId: string;
      productName: string;
      sku: string;
      variantOptionsSnapshot: { optionName: string; optionValue: string }[];
      unitPrice: { toString(): string };
      quantity: number;
      lineTotal: { toString(): string };
    }[];
    subtotal: { toString(): string };
    shippingFee: { toString(): string };
    discountAmount: { toString(): string };
    totalAmount: { toString(): string };
    couponCode: string | null;
    appliedCoupon: AppliedPromotionSnapshot | null;
    appliedAutomaticPromotion: AppliedPromotionSnapshot | null;
    appliedPromotions: AppliedPromotionSnapshot[];
    currency: string;
    baseCurrency: string;
    fxRateUsdToKhr: { toFixed(places: number): string } | null;
    fxRateCapturedAt: Date | null;
    fxRateSource: string;
    subtotalUsd: { toString(): string };
    shippingFeeUsd: { toString(): string };
    discountAmountUsd: { toString(): string };
    totalAmountUsd: { toString(): string };
    expiresAt: Date;
    customerNote?: string | null;
  }): CheckoutQuoteResponseDto {
    const dto = new CheckoutQuoteResponseDto();
    dto.quoteId = values.quoteId;
    dto.paymentMethod = values.paymentMethod;
    dto.addressId = values.addressId;
    dto.shippingProvider = {
      id: values.provider.id,
      code: values.provider.code,
      name: values.provider.name,
      fee: toMoneyString(values.providerFee),
    };
    dto.administrativeLocationPath = values.administrativeLocationPath;
    dto.items = values.items.map((item) => ({
      variantId: item.variantId,
      productName: item.productName,
      sku: item.sku,
      variantOptions: item.variantOptionsSnapshot,
      unitPrice: toMoneyString(item.unitPrice),
      quantity: item.quantity,
      lineTotal: toMoneyString(item.lineTotal),
    }));
    dto.subtotal = toMoneyString(values.subtotal);
    dto.shippingFee = toMoneyString(values.shippingFee);
    dto.discountAmount = toMoneyString(values.discountAmount);
    dto.totalAmount = toMoneyString(values.totalAmount);
    dto.couponCode = values.couponCode;
    dto.appliedCoupon = values.appliedCoupon;
    dto.appliedAutomaticPromotion = values.appliedAutomaticPromotion;
    dto.appliedPromotions = values.appliedPromotions;
    dto.currency = values.currency;
    dto.baseCurrency = values.baseCurrency;
    dto.fxRateUsdToKhr = values.fxRateUsdToKhr?.toFixed(4) ?? null;
    dto.fxRateCapturedAt = values.fxRateCapturedAt;
    dto.fxRateSource = values.fxRateSource;
    dto.subtotalUsd = toMoneyString(values.subtotalUsd);
    dto.shippingFeeUsd = toMoneyString(values.shippingFeeUsd);
    dto.discountAmountUsd = toMoneyString(values.discountAmountUsd);
    dto.totalAmountUsd = toMoneyString(values.totalAmountUsd);
    dto.expiresAt = values.expiresAt;
    dto.customerNote = values.customerNote ?? null;
    return dto;
  }
}
