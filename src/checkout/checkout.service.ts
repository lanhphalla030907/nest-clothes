import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { AddressesService } from '../addresses/addresses.service.js';
import type { AddressResponseDto } from '../addresses/dto/address-response.dto.js';
import { CodAreasRepository } from '../cod-areas/repositories/cod-areas.repository.js';
import { AdministrativeLocationsService } from '../locations/administrative-locations.service.js';
import { AdministrativeLocationResponseDto } from '../locations/dto/administrative-location-response.dto.js';
import type { CartWithItems } from '../cart/repositories/cart.repository.js';
import { CartRepository } from '../cart/repositories/cart.repository.js';
import { InventoryRepository } from '../inventory/repositories/inventory.repository.js';
import type {
  PlaceOrderInput,
  PlaceOrderLine,
  PlaceOrderShipping,
} from '../orders/order.service.js';
import {
  OrderService,
  type ResolvedOrderLine,
} from '../orders/order.service.js';
import {
  OrderRepository,
  type OrderWithItems,
} from '../orders/repositories/order.repository.js';
import { sumLineTotals } from '../orders/utils/order-money.js';
import { PROMOTION_MESSAGES } from '../promotions/constants/promotion-error-messages.js';
import {
  PromotionEvaluatorService,
  type AppliedPromotionSnapshot,
} from '../promotions/promotion-evaluator.service.js';
import { PromotionsRepository } from '../promotions/repositories/promotions.repository.js';
import { normalizePromotionCode } from '../promotions/utils/promotion-code.js';
import { ShippingProvidersRepository } from '../shipping-providers/repositories/shipping-providers.repository.js';
import { UsersRepository } from '../users/repositories/users.repository.js';
import { CheckoutQuoteResponseDto } from './dto/checkout-quote-response.dto.js';
import { CheckoutResponseDto } from './dto/checkout-response.dto.js';
import type { CheckoutDto } from './dto/checkout.dto.js';
import type { CreateCheckoutQuoteDto } from './dto/create-checkout-quote.dto.js';
import { CheckoutQuotesRepository } from './repositories/checkout-quotes.repository.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TelegramOrderAlertsService } from '../notifications/telegram/telegram-order-alerts.service.js';
import {
  availableStock,
  stockStatusFor,
  type StockStatus,
} from '../common/utils/available-stock.js';
import {
  assertCheckoutCurrency,
  convertLineUsdAmount,
  priceUsdCheckoutAmounts,
  rebuildPricingFromSnapshot,
  USD_BASE_CURRENCY,
  type CheckoutPricingSnapshot,
} from '../common/utils/currency-money.js';
import { StoreSettingsService } from '../store-settings/store-settings.service.js';

export type CheckoutTransactionClient = Prisma.TransactionClient;

type StockReservationTransition = {
  variantId: string;
  previous: StockStatus;
  next: StockStatus;
};

const CHECKOUT_ATTEMPTS = 3;

const PRISMA_TRANSACTION_CONFLICT = 'P2034';
const PG_SERIALIZATION_FAILURE = '40001';
const PG_DEADLOCK_DETECTED = '40P01';

const EMPTY_CART_MESSAGE = 'Cannot check out an empty cart';
const CART_MISSING_MESSAGE = 'Cart does not exist';
const NON_POSITIVE_QUANTITY_MESSAGE =
  'Cart line quantity must be a positive whole number';
const MAX_CART_LINES = 100;
const CART_TOO_MANY_LINES_MESSAGE = `Cart cannot contain more than ${MAX_CART_LINES} distinct items`;
const NOT_STOCKED_MESSAGE =
  'Product variant is not stocked and cannot be ordered';
const INSUFFICIENT_STOCK_MESSAGE =
  'Requested quantity exceeds the available stock for this product variant';
const CHECKOUT_RETRIED_MESSAGE =
  'Checkout could not be completed; retry the request';
const QUOTE_EXPIRED_MESSAGE =
  'The checkout quote expired or is no longer valid. Request a new quote';
const QUOTE_REPLAY_MESSAGE =
  'Checkout quote was already consumed by a concurrent request';
const QUOTE_LIFETIME_MS = 10 * 60 * 1000;

class CheckoutIdempotencyRaceError extends Error {
  constructor() {
    super(QUOTE_REPLAY_MESSAGE);
  }
}

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly cartRepository: CartRepository,
    private readonly inventoryRepository: InventoryRepository,
    private readonly orderService: OrderService,
    private readonly orderRepository: OrderRepository,
    private readonly addressesService: AddressesService,
    private readonly usersRepository: UsersRepository,
    private readonly shippingProvidersRepository: ShippingProvidersRepository,
    private readonly codAreasRepository: CodAreasRepository,
    private readonly checkoutQuotesRepository: CheckoutQuotesRepository,
    private readonly locationsService: AdministrativeLocationsService,
    private readonly promotionEvaluator: PromotionEvaluatorService,
    private readonly promotionsRepository: PromotionsRepository,
    private readonly telegramOrderAlertsService: TelegramOrderAlertsService,
    private readonly notificationsService: NotificationsService,
    private readonly storeSettingsService: StoreSettingsService,
  ) {}

  async createQuote(
    userId: string,
    dto: CreateCheckoutQuoteDto,
  ): Promise<CheckoutQuoteResponseDto> {
    await this.requireUser(userId);

    return this.orderRepositoryTransaction(
      async (tx) => {
        const cart = await this.requireCartWithItems(userId, tx);
        const address = await this.requireOwnedAddress(
          userId,
          dto.addressId,
          tx,
        );
        const provider = await this.shippingProvidersRepository.findForCheckout(
          dto.shippingProviderId,
          tx,
        );

        if (provider === null) {
          throw new NotFoundException('Shipping provider not found');
        }
        if (!provider.isActive) {
          throw new ConflictException('Shipping provider is not active');
        }

        let administrativeLocationPath:
          | AdministrativeLocationResponseDto[]
          | null = null;
        if (dto.paymentMethod === 'COD') {
          if (!provider.supportsCod) {
            throw new ConflictException(
              'The selected shipping provider does not support COD. Choose ABA PayWay or another provider.',
            );
          }
          const path = await this.locationsService.assertCodEligible(
            address.administrativeLocationPcode,
            tx,
          );
          administrativeLocationPath = path.map(
            AdministrativeLocationResponseDto.fromEntity,
          );
        } else if (address.administrativeLocationPath !== null) {
          administrativeLocationPath = address.administrativeLocationPath;
        }

        const lines = this.cartLines(cart);
        await this.orderRepository.lockCheckoutCatalog(
          lines.map((line) => line.variantId),
          tx,
        );
        const resolved = await this.orderService.resolveOrderLines(lines, tx);
        await this.requireAvailableStock(resolved, tx);
        const subtotal = sumLineTotals(
          resolved.map((line) => line.lineTotal),
        );
        const shippingFee = new Prisma.Decimal(provider.baseFee);
        const requestedCouponCode = normalizePromotionCode(dto.couponCode);
        const customerNote = this.normalizeCustomerNote(dto.customerNote);
        const evaluation = await this.promotionEvaluator.evaluate(
          {
            userId,
            subtotal,
            shippingFee,
            couponCode: requestedCouponCode,
          },
          tx,
        );

        if (requestedCouponCode !== null && evaluation.coupon === null) {
          throw new BadRequestException(
            PROMOTION_MESSAGES.COUPON_NOT_APPLICABLE,
          );
        }

        const expiresAt = new Date(Date.now() + QUOTE_LIFETIME_MS);
        const addressSnapshot = this.addressSnapshot(address);
        const cartSnapshot = this.cartSnapshot(resolved);
        const couponCode = evaluation.coupon?.code ?? null;

        const currency = dto.currency ?? USD_BASE_CURRENCY;
        assertCheckoutCurrency(currency);
        const pricing = priceUsdCheckoutAmounts(
          {
            subtotal: evaluation.subtotal,
            shippingFee: evaluation.shippingFee,
            discountAmount: evaluation.discountAmount,
          },
          currency,
          currency === 'KHR'
            ? {
                rate: await this.storeSettingsService.requireCheckoutUsdToKhrRate(),
                capturedAt: new Date(),
              }
            : undefined,
        );

        // A whole-riel line price of zero cannot satisfy the financial checks
        // on order_items. Reject the quote instead of writing an invalid line.
        if (currency === 'KHR') {
          for (const line of resolved) {
            if (convertLineUsdAmount(line.unitPrice, pricing).isZero()) {
              throw new BadRequestException(
                `Product variant ${line.sku} has no whole-riel price at the current rate`,
              );
            }
          }
        }

        const subtotalAmount = pricing.subtotal.toFixed(2);
        const shippingFeeAmount = pricing.shippingFee.toFixed(2);
        const discountAmountValue = pricing.discountAmount.toFixed(2);
        const totalAmountValue = pricing.totalAmount.toFixed(2);
        const quote = await this.checkoutQuotesRepository.create(
          {
            userId,
            addressId: address.id,
            addressSnapshot,
            shippingProviderId: provider.id,
            shippingProviderCode: provider.code,
            shippingProviderName: provider.name,
            codAreaId: null,
            codAreaCode: null,
            codAreaName: null,
            paymentMethod: dto.paymentMethod,
            cartSnapshot,
            subtotal: subtotalAmount,
            shippingFee: shippingFeeAmount,
            discountAmount: discountAmountValue,
            totalAmount: totalAmountValue,
            couponCode,
            customerNote,
            appliedPromotions: this.promotionSnapshotJson(
              evaluation.appliedPromotions,
            ),
            currency: pricing.currency,
            baseCurrency: pricing.baseCurrency,
            fxRateUsdToKhr: pricing.fxRateUsdToKhr,
            fxRateCapturedAt: pricing.fxRateCapturedAt,
            fxRateSource: pricing.fxRateSource,
            subtotalUsd: pricing.subtotalUsd.toFixed(2),
            shippingFeeUsd: pricing.shippingFeeUsd.toFixed(2),
            discountAmountUsd: pricing.discountAmountUsd.toFixed(2),
            totalAmountUsd: pricing.totalAmountUsd.toFixed(2),
            expiresAt,
          },
          tx,
        );

        return CheckoutQuoteResponseDto.fromValues({
          quoteId: quote.id,
          paymentMethod: dto.paymentMethod,
          addressId: quote.addressId,
          provider,
          providerFee: convertLineUsdAmount(shippingFee, pricing),
          administrativeLocationPath,
          items: resolved.map((line) => ({
            ...line,
            unitPrice: convertLineUsdAmount(line.unitPrice, pricing),
            lineTotal: convertLineUsdAmount(line.lineTotal, pricing),
          })),
          subtotal: pricing.subtotal,
          shippingFee: pricing.shippingFee,
          discountAmount: pricing.discountAmount,
          totalAmount: pricing.totalAmount,
          couponCode,
          appliedCoupon: evaluation.coupon,
          appliedAutomaticPromotion: evaluation.automatic,
          appliedPromotions: evaluation.appliedPromotions,
          currency: pricing.currency,
          baseCurrency: pricing.baseCurrency,
          fxRateUsdToKhr: pricing.fxRateUsdToKhr,
          fxRateCapturedAt: pricing.fxRateCapturedAt,
          fxRateSource: pricing.fxRateSource,
          subtotalUsd: pricing.subtotalUsd,
          shippingFeeUsd: pricing.shippingFeeUsd,
          discountAmountUsd: pricing.discountAmountUsd,
          totalAmountUsd: pricing.totalAmountUsd,
          expiresAt,
          customerNote,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async checkout(
    userId: string,
    dto: CheckoutDto,
  ): Promise<CheckoutResponseDto> {
    await this.requireUser(userId);

    const hasLegacyAddress = dto.addressId !== undefined;
    const hasQuoteInput =
      dto.quoteId !== undefined || dto.idempotencyKey !== undefined;
    if (hasLegacyAddress === hasQuoteInput) {
      throw new BadRequestException(
        'Provide either addressId or both quoteId and idempotencyKey',
      );
    }
    if (
      hasLegacyAddress &&
      (dto.quoteId !== undefined || dto.idempotencyKey !== undefined)
    ) {
      throw new BadRequestException(
        'Legacy checkout cannot be combined with quote fields',
      );
    }
    if (
      !hasLegacyAddress &&
      (dto.quoteId === undefined || dto.idempotencyKey === undefined)
    ) {
      throw new BadRequestException(
        'quoteId and idempotencyKey are both required',
      );
    }

    if (!hasLegacyAddress) {
      const replay = await this.findIdempotentOrder(
        userId,
        dto.quoteId!,
        dto.idempotencyKey!,
      );
      if (replay !== null) return CheckoutResponseDto.fromOrder(replay);
    }

    for (let attempt = 1; attempt <= CHECKOUT_ATTEMPTS; attempt += 1) {
      const orderNumber = await this.orderService.drawOrderNumber();
      const stockTransitions: StockReservationTransition[] = [];

      try {
        const transactionOptions = hasLegacyAddress
          ? undefined
          : { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };
        const runCheckout = (tx: CheckoutTransactionClient) =>
          this.checkoutInTransaction(
            userId,
            dto,
            orderNumber,
            tx,
            stockTransitions,
          );
        const order =
          transactionOptions === undefined
            ? await this.orderRepositoryTransaction(runCheckout)
            : await this.orderRepositoryTransaction(
                runCheckout,
                transactionOptions,
              );

        void this.telegramOrderAlertsService
          .enqueueNewOrderAlert(order.id)
          .catch((error: unknown) => {
            const message =
              error instanceof Error ? error.message : 'unknown error';
            this.logger.error(
              `Failed to schedule Telegram order alert for order ${order.id}: ${message}`,
            );
          });

        void this.notificationsService.notifyNewOrder(order.id);
        for (const transition of stockTransitions) {
          void this.notificationsService.notifyStockTransition(
            transition.variantId,
            transition.previous,
            transition.next,
          );
        }

        return CheckoutResponseDto.fromOrder(order);
      } catch (error) {
        if (
          error instanceof CheckoutIdempotencyRaceError &&
          dto.quoteId !== undefined &&
          dto.idempotencyKey !== undefined
        ) {
          const replay = await this.findIdempotentOrder(
            userId,
            dto.quoteId,
            dto.idempotencyKey,
          );
          if (replay !== null) return CheckoutResponseDto.fromOrder(replay);
          throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
        }

        if (attempt < CHECKOUT_ATTEMPTS && this.isRetryable(error)) {
          this.logger.warn(
            `Checkout lost a race and will be retried whole (attempt ${attempt} of ${CHECKOUT_ATTEMPTS})`,
          );
          continue;
        }

        if (
          !hasLegacyAddress &&
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            'Idempotency key has already been used',
          );
        }

        this.throwMapped(error);
      }
    }

    /* c8 ignore next 3 -- every iteration above returns or throws */
    throw new BadRequestException(CHECKOUT_RETRIED_MESSAGE);
  }

  private async checkoutInTransaction(
    userId: string,
    dto: CheckoutDto,
    orderNumber: string,
    tx: CheckoutTransactionClient,
    stockTransitions: StockReservationTransition[] = [],
  ): Promise<OrderWithItems> {
    if (dto.quoteId !== undefined && dto.idempotencyKey !== undefined) {
      return this.checkoutFromQuoteInTransaction(
        userId,
        dto.quoteId,
        dto.idempotencyKey,
        orderNumber,
        tx,
        stockTransitions,
      );
    }

    const cart = await this.requireCartWithItems(userId, tx);
    const address = await this.requireOwnedAddress(
      userId,
      dto.addressId!,
      tx,
    );
    const lines = this.cartLines(cart);
    const input = this.buildOrderInput(userId, address, lines);

    const resolved = await this.orderService.resolveOrderLines(
      lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity })),
      tx,
    );

    const stockBeforeReservation = await this.requireAvailableStock(resolved, tx);
    await this.reserveStockForLines(resolved, tx);
    this.recordStockReservationTransitions(
      resolved,
      stockBeforeReservation,
      stockTransitions,
    );

    const order = await this.orderService.writeOrder(
      input,
      resolved,
      orderNumber,
      tx,
    );

    await this.cartRepository.deleteItemsByCart(cart.id, tx);

    return order;
  }

  private async checkoutFromQuoteInTransaction(
    userId: string,
    quoteId: string,
    idempotencyKey: string,
    orderNumber: string,
    tx: CheckoutTransactionClient,
    stockTransitions: StockReservationTransition[],
  ): Promise<OrderWithItems> {
    const quote = await this.checkoutQuotesRepository.findForOwner(
      quoteId,
      userId,
      tx,
    );
    if (quote === null) throw new NotFoundException('Checkout quote not found');

    if (quote.consumedAt !== null) {
      if (
        quote.idempotencyKey === idempotencyKey &&
        quote.orderId !== null
      ) {
        const priorOrder = await this.orderRepository.findById(
          quote.orderId,
          tx,
        );
        if (priorOrder !== null && priorOrder.userId === userId) {
          return priorOrder;
        }
      }
      throw new ConflictException('Checkout quote has already been consumed');
    }
    if (quote.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }
    if (!this.quotePricingIsValid(quote)) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }

    const [cart, address, provider] = await Promise.all([
      this.requireCartWithItems(userId, tx, true),
      this.requireOwnedAddress(userId, quote.addressId, tx, true),
      this.shippingProvidersRepository.findForCheckout(
        quote.shippingProviderId,
        tx,
      ),
    ]);

    if (
      provider === null ||
      !provider.isActive ||
      provider.code !== quote.shippingProviderCode ||
      provider.name !== quote.shippingProviderName ||
      quote.shippingFeeUsd === null ||
      !new Prisma.Decimal(provider.baseFee).equals(quote.shippingFeeUsd)
    ) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }
    const hasLocationSnapshot = this.addressSnapshotHasLocation(
      quote.addressSnapshot,
    );
    if (
      !this.jsonSnapshotsEqual(
        quote.addressSnapshot,
        this.addressSnapshot(address, hasLocationSnapshot),
      )
    ) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }

    let codArea:
      | Awaited<ReturnType<CodAreasRepository['findById']>>
      | null = null;
    if (quote.paymentMethod === 'COD') {
      if (!provider.supportsCod) {
        throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
      }
      if (quote.codAreaId !== null) {
        codArea = await this.codAreasRepository.findForCheckout(
          quote.codAreaId,
          tx,
        );
        if (
          codArea === null ||
          !codArea.codEnabled ||
          codArea.code !== quote.codAreaCode ||
          codArea.name !== quote.codAreaName
        ) {
          throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
        }
      } else {
        if (!hasLocationSnapshot) {
          throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
        }
        await this.locationsService.assertCodEligible(
          address.administrativeLocationPcode,
          tx,
        );
      }
    }

    const lines = this.cartLines(cart);
    await this.orderRepository.lockCheckoutCatalog(
      lines.map((line) => line.variantId),
      tx,
    );
    const resolved = await this.orderService.resolveOrderLines(lines, tx);
    if (
      !this.jsonSnapshotsEqual(
        quote.cartSnapshot,
        this.cartSnapshot(resolved),
      )
    ) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }
    const stockBeforeReservation = await this.requireAvailableStock(resolved, tx);

    const subtotal = sumLineTotals(resolved.map((line) => line.lineTotal));
    // Promotions are priced in the USD catalogue. The quote's canonical
    // shipping fee is already in the transaction currency, so a KHR quote must
    // be re-checked against its stored USD mirror — never against a new rate.
    const evaluation = await this.promotionEvaluator.evaluate(
      {
        userId,
        subtotal,
        shippingFee: quote.shippingFeeUsd ?? quote.shippingFee,
        couponCode: quote.couponCode,
      },
      tx,
    );

    if (quote.couponCode !== null && evaluation.coupon === null) {
      throw new ConflictException(PROMOTION_MESSAGES.COUPON_NO_LONGER_VALID);
    }

    if (!this.quoteMatchesEvaluation(quote, evaluation)) {
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }

    await this.reserveStockForLines(resolved, tx);
    this.recordStockReservationTransitions(
      resolved,
      stockBeforeReservation,
      stockTransitions,
    );
    const input = this.buildOrderInput(
      userId,
      address,
      lines,
    );
    input.shippingFee = evaluation.shippingFee.toFixed(2);
    input.discountAmount = evaluation.discountAmount.toFixed(2);
    input.couponCode = evaluation.coupon?.code ?? null;
    input.currency = quote.currency;
    input.currencySnapshot = {
      subtotal: quote.subtotal,
      shippingFee: quote.shippingFee,
      discountAmount: quote.discountAmount,
      totalAmount: quote.totalAmount,
      subtotalUsd: quote.subtotalUsd,
      shippingFeeUsd: quote.shippingFeeUsd,
      discountAmountUsd: quote.discountAmountUsd,
      totalAmountUsd: quote.totalAmountUsd,
      baseCurrency: quote.baseCurrency,
      fxRateUsdToKhr: quote.fxRateUsdToKhr,
      fxRateCapturedAt: quote.fxRateCapturedAt,
      fxRateSource: quote.fxRateSource,
    };
    input.paymentMethod = quote.paymentMethod;
    input.shippingProviderId = provider.id;
    input.shippingProviderCode = provider.code;
    input.shippingProviderName = provider.name;
    input.codAreaId = codArea?.id ?? null;
    input.codAreaCode = codArea?.code ?? null;
    input.codAreaName = codArea?.name ?? null;
    input.customerNote = quote.customerNote ?? null;

    const order = await this.orderService.writeOrder(
      input,
      resolved,
      orderNumber,
      tx,
    );

    await this.recordPromotionUsages(
      order.id,
      userId,
      evaluation.appliedPromotions,
      tx,
      this.rebuildQuotePricing(quote),
    );

    await this.cartRepository.deleteItemsByCart(cart.id, tx);

    const consumed = await this.checkoutQuotesRepository.consume(
      quote.id,
      userId,
      idempotencyKey,
      order.id,
      tx,
    );
    if (consumed.count !== 1) {
      const current = await this.checkoutQuotesRepository.findForOwner(
        quote.id,
        userId,
        tx,
      );
      if (
        current?.idempotencyKey === idempotencyKey &&
        current.orderId !== null
      ) {
        throw new CheckoutIdempotencyRaceError();
      }
      throw new ConflictException(QUOTE_EXPIRED_MESSAGE);
    }

    return order;
  }

  private async findIdempotentOrder(
    userId: string,
    quoteId: string,
    idempotencyKey: string,
  ): Promise<OrderWithItems | null> {
    const quote =
      await this.checkoutQuotesRepository.findByIdempotencyKey(
        userId,
        idempotencyKey,
      );
    if (quote === null) return null;
    if (quote.id !== quoteId) {
      throw new ConflictException(
        'Idempotency key has already been used for another quote',
      );
    }
    if (quote.orderId === null) {
      throw new ConflictException('Checkout request is still being processed');
    }

    const order = await this.orderRepository.findById(quote.orderId);
    if (order === null || order.userId !== userId) {
      throw new ConflictException('The completed checkout could not be found');
    }
    return order;
  }

  private async requireAvailableStock(
    lines: ResolvedOrderLine[],
    tx: CheckoutTransactionClient,
  ): Promise<Map<string, { available: number; status: StockStatus }>> {
    const availability = new Map<string, { available: number; status: StockStatus }>();
    for (const line of lines) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new BadRequestException(NON_POSITIVE_QUANTITY_MESSAGE);
      }
      const inventory = await this.inventoryRepository.findByVariantId(
        line.variantId,
        tx,
      );
      if (inventory === null) {
        throw new ConflictException(`${NOT_STOCKED_MESSAGE}: ${line.sku}`);
      }
      const available = availableStock(inventory);
      if (available < line.quantity) {
        throw new ConflictException(
          `${INSUFFICIENT_STOCK_MESSAGE}: ${line.sku}`,
        );
      }
      availability.set(line.variantId, {
        available,
        status: stockStatusFor(available),
      });
    }
    return availability;
  }

  private recordStockReservationTransitions(
    lines: ResolvedOrderLine[],
    stockBeforeReservation: Map<
      string,
      { available: number; status: StockStatus }
    >,
    transitions: StockReservationTransition[],
  ): void {
    for (const line of lines) {
      const before = stockBeforeReservation.get(line.variantId);
      if (before === undefined) continue;
      transitions.push({
        variantId: line.variantId,
        previous: before.status,
        next: stockStatusFor(before.available - line.quantity),
      });
    }
  }

  private addressSnapshot(
    address: AddressResponseDto,
    includeLocation = true,
  ): Prisma.InputJsonObject {
    const snapshot: Prisma.InputJsonObject = {
      recipientName: address.recipientName,
      phone: address.phone,
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      city: address.city,
      stateProvince: address.stateProvince,
      postalCode: address.postalCode,
      countryCode: address.countryCode,
      ...(includeLocation
        ? {
            administrativeLocationPcode:
              address.administrativeLocationPcode,
          }
        : {}),
    };
    return snapshot;
  }

  private addressSnapshotHasLocation(snapshot: unknown): boolean {
    return (
      snapshot !== null &&
      typeof snapshot === 'object' &&
      !Array.isArray(snapshot) &&
      Object.prototype.hasOwnProperty.call(
        snapshot,
        'administrativeLocationPcode',
      )
    );
  }

  private cartSnapshot(
    lines: ResolvedOrderLine[],
  ): Prisma.InputJsonArray {
    return lines.map((line) => ({
      variantId: line.variantId,
      productName: line.productName,
      sku: line.sku,
      variantOptionsSnapshot: line.variantOptionsSnapshot,
      unitPrice: line.unitPrice.toFixed(2),
      quantity: line.quantity,
      lineTotal: line.lineTotal.toFixed(2),
    }));
  }

  private promotionSnapshotJson(
    snapshots: AppliedPromotionSnapshot[],
  ): Prisma.InputJsonArray {
    return snapshots.map((snapshot) => ({
      promotionId: snapshot.promotionId,
      code: snapshot.code,
      name: snapshot.name,
      discountType: snapshot.discountType,
      percentOff: snapshot.percentOff,
      amountOff: snapshot.amountOff,
      discountAmount: snapshot.discountAmount,
      subtotalAtUse: snapshot.subtotalAtUse,
    }));
  }

  private async recordPromotionUsages(
    orderId: string,
    userId: string,
    snapshots: AppliedPromotionSnapshot[],
    tx: CheckoutTransactionClient,
    pricing?: CheckoutPricingSnapshot,
  ): Promise<void> {
    if (snapshots.length === 0) {
      return;
    }

    const snapshotPricing = pricing ?? priceUsdCheckoutAmounts(
      {
        subtotal: new Prisma.Decimal(0),
        shippingFee: new Prisma.Decimal(0),
        discountAmount: new Prisma.Decimal(0),
      },
      USD_BASE_CURRENCY,
    );

    await this.promotionsRepository.createUsages(
      snapshots.map((snapshot) => ({
        promotionId: snapshot.promotionId,
        orderId,
        userId,
        codeSnapshot: snapshot.code,
        nameSnapshot: snapshot.name,
        discountType: snapshot.discountType,
        percentOff: snapshot.percentOff,
        amountOff: snapshot.amountOff,
        discountAmount: convertLineUsdAmount(new Prisma.Decimal(snapshot.discountAmount), snapshotPricing).toFixed(2),
        subtotalAtUse: convertLineUsdAmount(new Prisma.Decimal(snapshot.subtotalAtUse), snapshotPricing).toFixed(2),
        currency: snapshotPricing.currency,
        baseCurrency: snapshotPricing.baseCurrency,
        fxRateUsdToKhr: snapshotPricing.fxRateUsdToKhr?.toFixed(4) ?? null,
        fxRateCapturedAt: snapshotPricing.fxRateCapturedAt,
        fxRateSource: snapshotPricing.fxRateSource,
        discountAmountUsd: new Prisma.Decimal(snapshot.discountAmount).toFixed(2),
        subtotalAtUseUsd: new Prisma.Decimal(snapshot.subtotalAtUse).toFixed(2),
      })),
      tx,
    );
  }

  private jsonSnapshotsEqual(left: unknown, right: unknown): boolean {
    const canonicalize = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(canonicalize);
      if (value !== null && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value)
            .sort(([leftKey], [rightKey]) =>
              leftKey.localeCompare(rightKey),
            )
            .map(([key, item]) => [key, canonicalize(item)]),
        );
      }
      return value;
    };
    return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
  }

  /**
   * Validates a stored quote against its own FX snapshot. A current rate is
   * never consulted here: changing the admin rate must not invalidate or alter
   * a quote that was already priced.
   */
  private quotePricingIsValid(quote: {
    currency: string;
    subtotalUsd: Prisma.Decimal | null;
    shippingFeeUsd: Prisma.Decimal | null;
    discountAmountUsd: Prisma.Decimal | null;
    totalAmountUsd: Prisma.Decimal | null;
    fxRateUsdToKhr: Prisma.Decimal | null;
    fxRateCapturedAt: Date | null;
    fxRateSource: string;
  }): boolean {
    try {
      this.rebuildQuotePricing(quote);
      return true;
    } catch {
      return false;
    }
  }

  private quoteMatchesEvaluation(
    quote: {
      currency: string;
      subtotal: Prisma.Decimal;
      shippingFee: Prisma.Decimal;
      discountAmount: Prisma.Decimal;
      totalAmount: Prisma.Decimal;
      subtotalUsd: Prisma.Decimal | null;
      shippingFeeUsd: Prisma.Decimal | null;
      discountAmountUsd: Prisma.Decimal | null;
      totalAmountUsd: Prisma.Decimal | null;
      fxRateUsdToKhr: Prisma.Decimal | null;
      fxRateCapturedAt: Date | null;
      fxRateSource: string;
    },
    evaluation: {
      subtotal: Prisma.Decimal;
      shippingFee: Prisma.Decimal;
      discountAmount: Prisma.Decimal;
      totalAmount: Prisma.Decimal;
    },
  ): boolean {
    try {
      const pricing = this.rebuildQuotePricing(quote);
      return (
        pricing.subtotalUsd.equals(evaluation.subtotal) &&
        pricing.shippingFeeUsd.equals(evaluation.shippingFee) &&
        pricing.discountAmountUsd.equals(evaluation.discountAmount) &&
        pricing.totalAmountUsd.equals(evaluation.totalAmount) &&
        pricing.subtotal.equals(quote.subtotal) &&
        pricing.shippingFee.equals(quote.shippingFee) &&
        pricing.discountAmount.equals(quote.discountAmount) &&
        pricing.totalAmount.equals(quote.totalAmount)
      );
    } catch {
      return false;
    }
  }

  private rebuildQuotePricing(quote: {
    currency: string;
    subtotalUsd: Prisma.Decimal | null;
    shippingFeeUsd: Prisma.Decimal | null;
    discountAmountUsd: Prisma.Decimal | null;
    fxRateUsdToKhr: Prisma.Decimal | null;
    fxRateCapturedAt: Date | null;
    fxRateSource: string;
  }) {
    return rebuildPricingFromSnapshot({
      currency: quote.currency,
      subtotalUsd: quote.subtotalUsd,
      shippingFeeUsd: quote.shippingFeeUsd,
      discountAmountUsd: quote.discountAmountUsd,
      fxRateUsdToKhr: quote.fxRateUsdToKhr,
      fxRateCapturedAt: quote.fxRateCapturedAt,
      fxRateSource: quote.fxRateSource,
    });
  }

  private async reserveStockForLines(
    lines: ResolvedOrderLine[],
    tx: CheckoutTransactionClient,
  ): Promise<void> {
    const byVariantId = [...lines].sort((left, right) =>
      left.variantId < right.variantId ? -1 : 1,
    );

    for (const line of byVariantId) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new BadRequestException(NON_POSITIVE_QUANTITY_MESSAGE);
      }

      const inventory = await this.inventoryRepository.findByVariantId(
        line.variantId,
        tx,
      );

      if (inventory === null) {
        throw new ConflictException(
          `${NOT_STOCKED_MESSAGE}: ${line.sku}`,
        );
      }

      const reserved = await this.inventoryRepository.reserve(
        line.variantId,
        line.quantity,
        tx,
      );

      if (reserved === 0) {
        throw new ConflictException(
          `${INSUFFICIENT_STOCK_MESSAGE}: ${line.sku}`,
        );
      }
    }
  }

  private async requireCartWithItems(
    userId: string,
    tx: CheckoutTransactionClient,
    lockForCheckout = false,
  ): Promise<CartWithItems> {
    const cart = lockForCheckout
      ? await this.cartRepository.findForCheckout(userId, tx)
      : await this.cartRepository.findByUserId(userId, tx);

    if (cart === null) {
      throw new NotFoundException(CART_MISSING_MESSAGE);
    }

    if (cart.items.length === 0) {
      throw new BadRequestException(EMPTY_CART_MESSAGE);
    }

    return cart;
  }

  private cartLines(cart: CartWithItems): PlaceOrderLine[] {
    if (cart.items.length > MAX_CART_LINES) {
      throw new BadRequestException(CART_TOO_MANY_LINES_MESSAGE);
    }
    return cart.items.map((item) => ({
      variantId: item.variantId,
      quantity: item.quantity,
    }));
  }

  private normalizeCustomerNote(note: unknown): string | null {
    if (typeof note !== 'string') return null;
    const trimmed = note.trim();
    if (trimmed.length === 0) return null;
    if (trimmed.length > 500) {
      throw new BadRequestException('Customer note must be 500 characters or fewer');
    }
    return trimmed;
  }

  private buildOrderInput(
    userId: string,
    address: {
      recipientName: string;
      phone: string;
      addressLine1: string;
      addressLine2: string | null;
      city: string | null;
      stateProvince: string | null;
      administrativeLocationPcode: string | null;
      administrativeLocationPath: AdministrativeLocationResponseDto[] | null;
      postalCode: string | null;
      countryCode: string;
    },
    lines: PlaceOrderLine[],
  ): PlaceOrderInput {
    const shipping: PlaceOrderShipping = {
      recipientName: address.recipientName,
      phone: address.phone,
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      city: address.city,
      stateProvince: address.stateProvince,
      postalCode: address.postalCode,
      countryCode: address.countryCode,
      administrativeLocationPcode: address.administrativeLocationPcode,
      administrativeLocationSnapshot:
        address.administrativeLocationPath?.map((location) => ({
          pcode: location.pcode,
          adminLevel: location.adminLevel,
          nameEn: location.nameEn,
          nameKm: location.nameKm,
        })),
    };

    return { userId, lines, shipping };
  }

  private async requireUser(userId: string): Promise<void> {
    const user = await this.usersRepository.findById(userId);

    if (user === null) {
      throw new NotFoundException(`User ${userId} does not exist`);
    }
  }

  private requireOwnedAddress(
    userId: string,
    addressId: string,
    tx: CheckoutTransactionClient,
    lockForCheckout = false,
  ) {
    if (lockForCheckout) {
      return tx
        .$queryRaw`
          SELECT "id" FROM "addresses"
          WHERE "id" = ${addressId}::uuid
            AND "user_id" = ${userId}::uuid
          FOR SHARE
        `
        .then(() => this.addressesService.findOne(userId, addressId, tx));
    }
    return this.addressesService.findOne(userId, addressId, tx);
  }

  private orderRepositoryTransaction<T>(
    work: (tx: CheckoutTransactionClient) => Promise<T>,
    options?: { isolationLevel?: Prisma.TransactionIsolationLevel },
  ): Promise<T> {
    return options === undefined
      ? this.cartRepository.runInTransaction((tx) => work(tx))
      : this.cartRepository.runInTransaction((tx) => work(tx), options);
  }

  private isRetryable(error: unknown): boolean {
    if (this.orderService.isOrderNumberCollision(error)) {
      return true;
    }

    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
      return false;
    }

    return (
      error.code === PRISMA_TRANSACTION_CONFLICT ||
      error.code === PG_SERIALIZATION_FAILURE ||
      error.code === PG_DEADLOCK_DETECTED ||
      error.message.includes(PG_SERIALIZATION_FAILURE) ||
      error.message.includes(PG_DEADLOCK_DETECTED)
    );
  }

  private throwMapped(error: unknown): never {
    if (error instanceof HttpException) {
      throw error;
    }

    this.logger.error('Checkout failed unexpectedly', error);

    throw new BadRequestException(CHECKOUT_RETRIED_MESSAGE);
  }
}