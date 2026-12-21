import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PaymentsService } from '../payments/payments.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { UsersRepository } from '../users/repositories/users.repository.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  CANCELLABLE_ORDER_STATUSES,
  DEFAULT_ORDER_CURRENCY,
  DEFAULT_ORDER_STATUS,
  ORDER_STATUS,
  SHIPPABLE_ORDER_STATUS,
} from './constants/order-status.constants.js';
import { AdminOrderDetailResponseDto } from './dto/admin-order-detail-response.dto.js';
import { AdminOrderListQueryDto } from './dto/admin-order-list-query.dto.js';
import { AdminOrderListResponseDto } from './dto/admin-order-list-response.dto.js';
import { OrderResponseDto } from './dto/order-response.dto.js';
import { OrderSummaryResponseDto } from './dto/order-summary-response.dto.js';
import { OrderInventoryService } from './order-inventory.service.js';
import {
  MAX_CANDIDATE_ATTEMPTS,
  OrderNumberGenerator,
} from './order-number.generator.js';
import {
  OrderRepository,
  type OrderTransactionClient,
  type OrderWithItems,
} from './repositories/order.repository.js';
import {
  calculateLineTotal,
  InvalidMoneyValueError,
  sumLineTotals,
  toNonNegativeDecimal,
} from './utils/order-money.js';
import {
  assertCheckoutCurrency,
  convertLineUsdAmount,
  priceUsdCheckoutAmounts,
  rebuildPricingFromSnapshot,
  USD_BASE_CURRENCY,
  type CheckoutPricingSnapshot,
} from '../common/utils/currency-money.js';

const PRISMA_UNIQUE_CONSTRAINT_VIOLATION = 'P2002';
const ORDER_MODEL = 'Order';
const ORDER_NUMBER_FIELD = 'orderNumber';
const ORDER_NUMBER_COLUMN = 'order_number';

const ORDER_NUMBER_ATTEMPTS = 3;


export interface PlaceOrderLine {
  variantId: string;
  quantity: number;
}


export interface PlaceOrderShipping {
  recipientName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string | null;
  city: string | null;
  stateProvince?: string | null;
  administrativeLocationPcode?: string | null;
  administrativeLocationSnapshot?: Prisma.InputJsonArray;
  postalCode?: string | null;
  countryCode: string;
}


export interface PlaceOrderInput {
  userId: string | null;
  lines: PlaceOrderLine[];
  shipping: PlaceOrderShipping;
  shippingFee?: unknown;
  discountAmount?: unknown;
  currency?: string;
  /**
   * Immutable currency/FX snapshot copied from the consumed quote. Required for
   * KHR orders so no write can price a historical transaction with a newer rate.
   */
  currencySnapshot?: {
    subtotal: unknown;
    shippingFee: unknown;
    discountAmount: unknown;
    totalAmount: unknown;
    subtotalUsd: unknown;
    shippingFeeUsd: unknown;
    discountAmountUsd: unknown;
    totalAmountUsd: unknown;
    baseCurrency?: string;
    fxRateUsdToKhr?: unknown;
    fxRateCapturedAt?: Date | null;
    fxRateSource?: string;
  };
  paymentMethod?: string | null;
  shippingProviderId?: string | null;
  shippingProviderCode?: string | null;
  shippingProviderName?: string | null;
  codAreaId?: string | null;
  codAreaCode?: string | null;
  codAreaName?: string | null;
  /** The normalised coupon that actually applied, supplied by checkout. */
  couponCode?: string | null;
  /** Optional customer delivery instructions. Trimmed; null/empty = none. */
  customerNote?: string | null;
}

export interface ResolvedOrderLine {
  variantId: string;
  productName: string;
  sku: string;
  variantOptionsSnapshot: { optionName: string; optionValue: string }[];
  unitPrice: Prisma.Decimal;
  quantity: number;
  lineTotal: Prisma.Decimal;
  /** Internal cost snapshot, never exposed through customer order DTOs. */
  unitCostSnapshot: Prisma.Decimal | null;
  costCurrency: string | null;
  costSource: 'VARIANT_AT_ORDER' | 'UNKNOWN';
  costCapturedAt: Date | null;
}


@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly orderRepository: OrderRepository,
    private readonly usersRepository: UsersRepository,
    private readonly orderNumberGenerator: OrderNumberGenerator,
    private readonly orderInventory: OrderInventoryService,
    @Inject(forwardRef(() => PaymentsService))
    private readonly paymentsService: PaymentsService,
    private readonly notificationsService: NotificationsService,
  ) {}

 
  async listOrders(userId: string): Promise<OrderSummaryResponseDto[]> {
    await this.requireUser(userId);

    const orders = await this.orderRepository.findByUserId(userId);

    if (
      this.paymentsService &&
      orders.some((o) => o.status === ORDER_STATUS.PENDING)
    ) {
      let anyPromoted = false;
      for (const order of orders) {
        if (order.status === ORDER_STATUS.PENDING) {
          const promoted = await this.paymentsService.verifyOrderPayment(
            order.id,
          );
          if (promoted) anyPromoted = true;
        }
      }
      if (anyPromoted) {
        const refreshed = await this.orderRepository.findByUserId(userId);
        return refreshed.map((order) =>
          OrderSummaryResponseDto.fromEntity(order),
        );
      }
    }

    return orders.map((order) => OrderSummaryResponseDto.fromEntity(order));
  }

 
  async getOrder(userId: string, orderId: string): Promise<OrderResponseDto> {
    await this.requireUser(userId);

    let order = await this.requireOwnOrder(userId, orderId);

    if (order.status === ORDER_STATUS.PENDING && this.paymentsService) {
      const promoted = await this.paymentsService.verifyOrderPayment(order.id);
      if (promoted) {
        order = await this.requireOwnOrder(userId, orderId);
      }
    }

    return OrderResponseDto.fromEntity(order);
  }

  
  async listOrdersForAdmin(
    query: AdminOrderListQueryDto,
  ): Promise<AdminOrderListResponseDto> {
    const createdFrom = this.parseAdminDate(query.createdFrom, 'createdFrom');
    const createdTo = this.parseAdminDate(query.createdTo, 'createdTo');

    if (
      createdFrom !== undefined &&
      createdTo !== undefined &&
      createdFrom.getTime() > createdTo.getTime()
    ) {
      throw new BadRequestException(
        'createdFrom must not be later than createdTo',
      );
    }

    const search = query.search?.trim();

    const result = await this.orderRepository.findAdminPage({
      page: query.page,
      limit: query.limit,
      status: query.status,
      search: search === undefined || search.length === 0 ? undefined : search,
      createdFrom,
      createdTo,
    });

    return AdminOrderListResponseDto.fromResult(
      result,
      query.page,
      query.limit,
    );
  }

 
  async getOrderForAdmin(
    orderId: string,
  ): Promise<AdminOrderDetailResponseDto> {
    const order = await this.orderRepository.findAdminById(orderId);

    if (order === null) {
      throw this.orderNotFound(orderId);
    }

    return AdminOrderDetailResponseDto.fromEntity(order);
  }


  async cancelOrderForAdmin(
    orderId: string,
  ): Promise<AdminOrderDetailResponseDto> {
    const order = await this.orderRepository.runInTransaction(async (tx) => {
      await this.cancelPendingUnpaidOrder(orderId, tx);

      return this.readAdminOrder(orderId, tx);
    });


    void this.notificationsService.notifyOrderCancelled(orderId);

    return order;
  }

 
  async confirmCodOrderForAdmin(
    orderId: string,
  ): Promise<AdminOrderDetailResponseDto> {
    const order = await this.orderRepository.runInTransaction(async (tx) => {
      const confirmationState = await this.orderRepository.findOrderConfirmationState(
        orderId,
        tx,
      );

      if (confirmationState === null) {
        throw this.orderNotFound(orderId);
      }

      if (confirmationState.status !== ORDER_STATUS.PENDING) {
        throw new ConflictException(
          `Order ${orderId} is ${confirmationState.status} and cannot be confirmed`,
        );
      }

      if (confirmationState.paymentMethod !== 'COD') {
        throw new ConflictException(
          `Order ${orderId} is not a COD order and cannot use COD confirmation`,
        );
      }

      const confirmed = await this.orderRepository.confirmPendingCodOrder(
        orderId,
        tx,
      );

      if (!confirmed) {
        throw this.transitionConflict(orderId);
      }

      return this.readAdminOrder(orderId, tx);
    });

   
    void this.notificationsService.notifyOrderConfirmed(orderId);

    return order;
  }

 
  async cancelOrder(
    userId: string,
    orderId: string,
  ): Promise<OrderResponseDto> {
    await this.requireUser(userId);

    const updated = await this.orderRepository.runInTransaction(async (tx) => {
      await this.cancelPendingUnpaidOrder(orderId, tx, userId);

      const order = await this.orderRepository.findById(orderId, tx);

      // The owner-scoped update above makes this unreachable; the check keeps a
      // future repository change from turning it into a cross-account read.
      if (order === null || order.userId !== userId) {
        throw this.orderNotFound(orderId);
      }

      return OrderResponseDto.fromEntity(order);
    });

    // Post-commit: the customer and the operators are told only once the
    // cancellation is durable. The handler never throws.
    void this.notificationsService.notifyOrderCancelled(orderId);

    return updated;
  }

async shipOrderForAdmin(
    orderId: string,
    adminUser: AuthenticatedUser,
  ): Promise<AdminOrderDetailResponseDto> {
    const order = await this.orderRepository.runInTransaction(async (tx) => {
      const shippingState = await this.orderRepository.lockShippingStateById(
        orderId,
        tx,
      );

      if (shippingState === null) {
        throw this.orderNotFound(orderId);
      }

      if (shippingState.status !== SHIPPABLE_ORDER_STATUS) {
        throw new ConflictException(
          `Order ${orderId} is ${shippingState.status} and cannot be shipped`,
        );
      }

      if (
        !(await this.orderRepository.hasActiveDeliveryAssignment(orderId, tx))
      ) {
        throw new ConflictException(
          `Order ${orderId} has no active delivery assignment and cannot be shipped`,
        );
      }

      if (
        shippingState.paymentMethod !== 'COD' &&
        !(await this.orderRepository.hasPaidPayment(orderId, tx))
      ) {
        throw new ConflictException(
          `Order ${orderId} has no verified payment and cannot be shipped`,
        );
      }

      const transitioned = await this.orderRepository.transitionStatus(
        orderId,
        shippingState.status,
        ORDER_STATUS.SHIPPED,
        tx,
      );

      if (!transitioned) {
        throw this.transitionConflict(orderId);
      }

      await this.orderInventory.commitReservedForOrder(orderId, tx, {
        orderId,
        orderNumber: shippingState.orderNumber,
        adminId: adminUser.id,
        adminEmail: adminUser.email,
      });

      return this.readAdminOrder(orderId, tx);
    });

    // Post-commit: the customer learns the parcel is on its way only after the
    // shipment is durable. The handler never throws.
    void this.notificationsService.notifyOrderShipped(orderId);

    return order;
  }

 
  async placeOrder(input: PlaceOrderInput): Promise<OrderResponseDto> {
    await this.requireUser(input.userId);

    if (input.lines.length === 0) {
      throw new BadRequestException('Cannot place an order with no lines');
    }

   
    for (let attempt = 1; attempt <= ORDER_NUMBER_ATTEMPTS; attempt += 1) {
      const orderNumber = await this.drawOrderNumber();

      try {
        return await this.orderRepository.runInTransaction(async (tx) => {
          const lines = await this.resolveOrderLines(input.lines, tx);
          const order = await this.writeOrder(input, lines, orderNumber, tx);

          return OrderResponseDto.fromEntity(order);
        });
      } catch (error) {
        if (
          attempt < ORDER_NUMBER_ATTEMPTS &&
          this.isOrderNumberCollision(error)
        ) {
          this.logger.warn(
            `Order number ${orderNumber} was taken concurrently; regenerating`,
          );
          continue;
        }

       
        if (error instanceof InvalidMoneyValueError) {
          throw new BadRequestException(error.message);
        }

        throw error;
      }
    }

    /* c8 ignore next 3 -- every iteration above returns or throws */
    throw new BadRequestException(
      'Could not allocate a unique order number; retry the request',
    );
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

  async writeOrder(
    input: PlaceOrderInput,
    lines: ResolvedOrderLine[],
    orderNumber: string,
    tx: OrderTransactionClient,
  ): Promise<OrderWithItems> {
    const customerNote = this.normalizeCustomerNote(input.customerNote);
    const shippingFee = toNonNegativeDecimal(
      input.shippingFee ?? 0,
      'shippingFee',
    );
    const discountAmount = toNonNegativeDecimal(
      input.discountAmount ?? 0,
      'discountAmount',
    );
    const subtotal = sumLineTotals(lines.map((line) => line.lineTotal));
    const currency = input.currency ?? DEFAULT_ORDER_CURRENCY;
    const pricing = this.resolveWritePricing(
      input,
      currency,
      subtotal,
      shippingFee,
      discountAmount,
    );
    const subtotalAmount = pricing.subtotal.toFixed(2);
    const shippingFeeAmount = pricing.shippingFee.toFixed(2);
    const discountAmountValue = pricing.discountAmount.toFixed(2);
    const totalAmountValue = pricing.totalAmount.toFixed(2);

    return this.orderRepository.createOrder(
      {
        userId: input.userId,
        orderNumber,
        status: DEFAULT_ORDER_STATUS,
        subtotal: subtotalAmount,
        shippingFee: shippingFeeAmount,
        discountAmount: discountAmountValue,
        totalAmount: totalAmountValue,
        currency: pricing.currency,
        baseCurrency: pricing.baseCurrency,
        fxRateUsdToKhr: pricing.fxRateUsdToKhr?.toFixed(4) ?? null,
        fxRateCapturedAt: pricing.fxRateCapturedAt,
        fxRateSource: pricing.fxRateSource,
        subtotalUsd: pricing.subtotalUsd.toFixed(2),
        shippingFeeUsd: pricing.shippingFeeUsd.toFixed(2),
        discountAmountUsd: pricing.discountAmountUsd.toFixed(2),
        totalAmountUsd: pricing.totalAmountUsd.toFixed(2),
        paymentMethod: input.paymentMethod ?? null,
        shippingProviderId: input.shippingProviderId ?? null,
        shippingProviderCode: input.shippingProviderCode ?? null,
        shippingProviderName: input.shippingProviderName ?? null,
        codAreaId: input.codAreaId ?? null,
        codAreaCode: input.codAreaCode ?? null,
        codAreaName: input.codAreaName ?? null,
        couponCode: input.couponCode ?? null,
        customerNote,
        shippingRecipientName: input.shipping.recipientName,
        shippingPhone: input.shipping.phone,
        shippingAddressLine1: input.shipping.addressLine1,
        shippingAddressLine2: input.shipping.addressLine2 ?? null,
        shippingCity: input.shipping.city,
        shippingStateProvince: input.shipping.stateProvince ?? null,
        shippingLocationPcode:
          input.shipping.administrativeLocationPcode ?? null,
        ...(input.shipping.administrativeLocationSnapshot === undefined
          ? {}
          : {
              shippingLocationSnapshot:
                input.shipping.administrativeLocationSnapshot,
            }),
        shippingPostalCode: input.shipping.postalCode ?? null,
        shippingCountryCode: input.shipping.countryCode,
        items: { create: lines.map((line) => toOrderItemCreateInput(line, pricing)) },
      },
      tx,
    );
  }

  /**
   * Resolves the snapshot an order must write. A quote-backed KHR order reuses
   * the quote's FX instant and USD mirrors; no current setting is read here.
   */
  private resolveWritePricing(
    input: PlaceOrderInput,
    currency: unknown,
    subtotalFromLines: Prisma.Decimal,
    shippingFee: Prisma.Decimal,
    discountAmount: Prisma.Decimal,
  ): CheckoutPricingSnapshot {
    assertCheckoutCurrency(currency);

    if (input.currencySnapshot === undefined) {
      if (currency !== USD_BASE_CURRENCY) {
        throw new BadRequestException(
          'A KHR order requires the currency snapshot from its quote',
        );
      }
      const snapshot = priceUsdCheckoutAmounts(
        {
          subtotal: subtotalFromLines,
          shippingFee,
          discountAmount,
        },
        currency,
      );
      if (snapshot.totalAmount.isNegative()) {
        throw new BadRequestException('Discount cannot exceed the order total');
      }
      return snapshot;
    }

    const snapshot = input.currencySnapshot;
    if (
      snapshot.baseCurrency !== undefined &&
      snapshot.baseCurrency !== USD_BASE_CURRENCY
    ) {
      throw new BadRequestException('The order snapshot has an invalid base currency');
    }

    const pricing = rebuildPricingFromSnapshot({
      currency,
      subtotalUsd: snapshot.subtotalUsd,
      shippingFeeUsd: snapshot.shippingFeeUsd,
      discountAmountUsd: snapshot.discountAmountUsd,
      fxRateUsdToKhr: snapshot.fxRateUsdToKhr,
      fxRateCapturedAt: snapshot.fxRateCapturedAt,
      fxRateSource: snapshot.fxRateSource,
    });

    if (
      !pricing.subtotalUsd.equals(subtotalFromLines) ||
      !pricing.shippingFeeUsd.equals(shippingFee) ||
      !pricing.discountAmountUsd.equals(discountAmount)
    ) {
      throw new BadRequestException(
        'The order currency snapshot does not match the priced lines',
      );
    }
    if (pricing.totalAmount.isNegative()) {
      throw new BadRequestException('Discount cannot exceed the order total');
    }

    return pricing;
  }

  
  async resolveOrderLines(
    lines: PlaceOrderLine[],
    tx: OrderTransactionClient,
  ): Promise<ResolvedOrderLine[]> {
    const resolved: ResolvedOrderLine[] = [];

    for (const line of lines) {
      const variant = await this.requireSellableVariant(line.variantId, tx);
      const product = await this.requireProductForVariant(
        variant.productId,
        tx,
      );
      const unitPrice = toNonNegativeDecimal(variant.price, 'unitPrice');

      if (unitPrice.isZero()) {
        throw new BadRequestException(
          `Product variant ${line.variantId} has no price and cannot be ordered`,
        );
      }

      resolved.push({
        variantId: variant.id,
        productName: product.name,
        sku: variant.sku,
        variantOptionsSnapshot:
          await this.orderRepository.findVariantOptionsForSnapshot(
            variant.id,
            tx,
          ),
        unitPrice,
        quantity: line.quantity,
        lineTotal: calculateLineTotal(unitPrice, line.quantity),
        unitCostSnapshot: variant.costPrice ?? null,
        costCurrency:
          variant.costPrice == null ? null : (variant.costCurrency ?? null),
        costSource:
          variant.costPrice != null && variant.costCurrency != null
            ? 'VARIANT_AT_ORDER'
            : 'UNKNOWN',
        costCapturedAt:
          variant.costPrice != null && variant.costCurrency != null
            ? new Date()
            : null,
      });
    }

    return resolved;
  }

 
  async drawOrderNumber(): Promise<string> {
    for (let attempt = 0; attempt < MAX_CANDIDATE_ATTEMPTS; attempt += 1) {
      const candidate = this.orderNumberGenerator.build();

      if (!(await this.orderRepository.existsOrderNumber(candidate))) {
        return candidate;
      }
    }

    return this.orderNumberGenerator.build();
  }

 
  private async requireUser(userId: string | null): Promise<void> {
    if (userId === null) {
      throw new BadRequestException('User is required');
    }
    const user = await this.usersRepository.findById(userId);

    if (user === null) {
      throw new NotFoundException(`User ${userId} does not exist`);
    }
  }

  
  private parseAdminDate(
    value: string | undefined,
    field: string,
  ): Date | undefined {
    if (value === undefined) {
      return undefined;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(
        `${field} must be a valid ISO-8601 timestamp`,
      );
    }

    return date;
  }

  
  private async requireOwnOrder(
    userId: string,
    orderId: string,
  ): Promise<OrderWithItems> {
    const order = await this.orderRepository.findById(orderId);

    if (order === null || order.userId !== userId) {
      throw this.orderNotFound(orderId);
    }

    return order;
  }

  
  private async cancelPendingUnpaidOrder(
    orderId: string,
    tx: OrderTransactionClient,
    ownerUserId?: string,
  ): Promise<void> {
    const order =
      ownerUserId === undefined
        ? await this.orderRepository.findStatusById(orderId, tx)
        : await this.orderRepository.findStatusByIdForUser(
            orderId,
            ownerUserId,
            tx,
          );

    if (order === null) {
      throw this.orderNotFound(orderId);
    }

    if (
      !CANCELLABLE_ORDER_STATUSES.some(
        (cancellable) => cancellable === order.status,
      )
    ) {
      throw new ConflictException(
        `Order ${orderId} is ${order.status} and cannot be cancelled`,
      );
    }

    if (await this.orderRepository.hasPaidPayment(orderId, tx)) {
      throw new ConflictException(
        `Order ${orderId} has a verified payment and cannot be cancelled without a refund`,
      );
    }

    const transitioned =
      ownerUserId === undefined
        ? await this.orderRepository.transitionStatus(
            orderId,
            order.status,
            ORDER_STATUS.CANCELLED,
            tx,
          )
        : await this.orderRepository.transitionStatusForUser(
            orderId,
            ownerUserId,
            order.status,
            ORDER_STATUS.CANCELLED,
            tx,
          );

    if (!transitioned) {
      throw this.transitionConflict(orderId);
    }

    // The reservation is derived from the persisted order lines inside
    // `OrderInventoryService`; the request body never supplies a quantity.
    await this.orderInventory.releaseReservedForOrder(orderId, tx);
  }

  
  private async requireSellableVariant(
    variantId: string,
    tx: OrderTransactionClient,
  ) {
    const variant = await this.orderRepository.findVariantForCheckout(
      variantId,
      tx,
    );

    if (variant === null) {
      throw new NotFoundException(
        `Product variant ${variantId} does not exist`,
      );
    }

    if (!variant.isActive) {
      throw new BadRequestException(
        `Product variant ${variantId} is not active and cannot be ordered`,
      );
    }

    return variant;
  }

  private async requireProductForVariant(
    productId: string,
    tx: OrderTransactionClient,
  ) {
    const product = await this.orderRepository.findProductForCheckout(
      productId,
      tx,
    );

    if (product === null) {
      throw new NotFoundException(
        `Product ${productId} for this variant does not exist`,
      );
    }

    if (!product.isActive) {
      throw new BadRequestException(
        `Product ${productId} is not active and cannot be ordered`,
      );
    }

    return product;
  }


  isOrderNumberCollision(error: unknown): boolean {
    if (
      !(error instanceof Prisma.PrismaClientKnownRequestError) ||
      error.code !== PRISMA_UNIQUE_CONSTRAINT_VIOLATION
    ) {
      return false;
    }

    const target = error.meta?.['target'];

    if (Array.isArray(target)) {
      return (
        target.includes(ORDER_NUMBER_FIELD) ||
        target.includes(ORDER_NUMBER_COLUMN)
      );
    }

    if (typeof target === 'string') {
      return (
        target === ORDER_NUMBER_FIELD ||
        target === ORDER_NUMBER_COLUMN ||
        target.includes(ORDER_NUMBER_COLUMN)
      );
    }

    return error.meta?.['modelName'] === ORDER_MODEL;
  }

  /** One message for "no such order" and "not your order". */
  private orderNotFound(orderId: string): NotFoundException {
    return new NotFoundException(`Order ${orderId} does not exist`);
  }

  /** A concurrent writer won between the read and the guarded status update. */
  private transitionConflict(orderId: string): ConflictException {
    return new ConflictException(
      `Order ${orderId} changed state before the transition could be applied`,
    );
  }

  /** Reads the updated order through the administrative safe projection. */
  private async readAdminOrder(
    orderId: string,
    tx: OrderTransactionClient,
  ): Promise<AdminOrderDetailResponseDto> {
    const updated = await this.orderRepository.findAdminById(orderId, tx);

    if (updated === null) {
      throw this.orderNotFound(orderId);
    }

    return AdminOrderDetailResponseDto.fromEntity(updated);
  }
}


export { ORDER_STATUS };

/** Projects a resolved line into the nested `items.create` write shape. */
function toOrderItemCreateInput(
  line: ResolvedOrderLine,
  pricing: CheckoutPricingSnapshot,
) {
  const unitPriceUsd = line.unitPrice.toFixed(2);
  const lineTotalUsd = line.lineTotal.toFixed(2);
  const unitPrice = convertLineUsdAmount(line.unitPrice, pricing).toFixed(2);
  const lineTotal = convertLineUsdAmount(line.lineTotal, pricing).toFixed(2);
  return {
    variantId: line.variantId,
    productName: line.productName,
    sku: line.sku,
    variantOptionsSnapshot: line.variantOptionsSnapshot,
    unitPrice,
    quantity: line.quantity,
    lineTotal,
    currency: pricing.currency,
    baseCurrency: pricing.baseCurrency,
    fxRateUsdToKhr: pricing.fxRateUsdToKhr?.toFixed(4) ?? null,
    fxRateCapturedAt: pricing.fxRateCapturedAt,
    fxRateSource: pricing.fxRateSource,
    unitPriceUsd,
    lineTotalUsd,
    unitCostSnapshot:
      line.unitCostSnapshot == null
        ? null
        : line.unitCostSnapshot.toFixed(2),
    costCurrency: line.costCurrency ?? null,
    costSource: line.costSource ?? 'UNKNOWN',
    costCapturedAt: line.costCapturedAt ?? null,
  };
}
