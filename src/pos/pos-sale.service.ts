import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { createHash, randomInt } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { InventoryMovementReason, InventoryMovementType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toMoneyString } from '../common/utils/money.js';
import { calculateLineTotal, calculateOrderTotal, sumLineTotals } from '../orders/utils/order-money.js';
import { OrderNumberGenerator } from '../orders/order-number.generator.js';
import { OrderRepository } from '../orders/repositories/order.repository.js';
import { CreatePosSaleDto, PosPaymentMethod, PosPaymentProvider } from './dto/create-pos-sale.dto.js';
import { StoreSettingsService } from '../store-settings/store-settings.service.js';
import {
  convertLineUsdAmount,
  priceUsdCheckoutAmounts,
  USD_BASE_CURRENCY,
  type CheckoutPricingSnapshot,
} from '../common/utils/currency-money.js';

const POS_ORDER_STATUS = 'DELIVERED';
const POS_PAYMENT_PROVIDER = PosPaymentProvider.POS;
const POS_QR_PAYMENT_PROVIDER = PosPaymentProvider.ABA;
const POS_PAYMENT_STATUS = 'PAID';
const POS_IDEMPOTENCY_PENDING = 'PENDING';
const POS_IDEMPOTENCY_COMPLETED = 'COMPLETED';
const CHECKOUT_ATTEMPTS = 3;
const PRISMA_TRANSACTION_CONFLICT = 'P2034';
const PG_SERIALIZATION_FAILURE = '40001';
const PG_DEADLOCK_DETECTED = '40P01';
const PRISMA_UNIQUE_CONSTRAINT_VIOLATION = 'P2002';

type Tx = Prisma.TransactionClient;

interface ResolvedPosLine {
  variantId: string;
  productId: string;
  productName: string;
  sku: string;
  variantOptionsSnapshot: { optionName: string; optionValue: string }[];
  unitPrice: Prisma.Decimal;
  quantity: number;
  lineTotal: Prisma.Decimal;
  unitCostSnapshot: Prisma.Decimal | null;
  costCurrency: string | null;
  costSource: 'VARIANT_AT_ORDER' | 'UNKNOWN';
  costCapturedAt: Date | null;
}

export interface PosSaleReceipt {
  orderId: string;
  orderNumber: string;
  status: string;
  paymentMethod: PosPaymentMethod;
  paymentStatus: string;
  currency: string;
  subtotal: string;
  shippingFee: string;
  discountAmount: string;
  totalAmount: string;
  itemCount: number;
  lineCount: number;
  createdAt: Date;
  cashier: { id: string; name: string; email: string };
  items: Array<{
    variantId: string;
    productName: string;
    sku: string;
    options: { optionName: string; optionValue: string }[];
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  payment: {
    id: string;
    provider: string;
    method: PosPaymentMethod;
    status: string;
    amount: string;
    currency: string;
    transactionId: string;
    providerReference: string | null;
    paidAt: Date | null;
  };
  idempotencyKey: string;
}

interface ResolvedPosPayment {
  provider: PosPaymentProvider;
  providerReference: string | null;
  /** Extra context appended to the stock movement when a cashier verified a QR. */
  movementVerification: string | null;
}

@Injectable()
export class PosSaleService {
  private readonly logger = new Logger(PosSaleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orderRepository: OrderRepository,
    private readonly orderNumberGenerator: OrderNumberGenerator,
    private readonly storeSettingsService?: StoreSettingsService,
  ) {}

  async createSale(
    dto: CreatePosSaleDto,
    cashier: AuthenticatedUser,
  ): Promise<PosSaleReceipt> {
    this.validateItems(dto.items);

    const normalizedKey = dto.idempotencyKey.trim();
    if (normalizedKey.length === 0) {
      throw new BadRequestException('idempotencyKey is required');
    }

    const requestHash = this.hashRequest(dto, normalizedKey);
    const normalizedItems = this.normalizeItems(dto.items);

    for (let attempt = 1; attempt <= CHECKOUT_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const existing = await this.resolveIdempotency(
            normalizedKey,
            cashier.id,
            requestHash,
            tx,
          );
          if (existing) {
            return existing;
          }

          const orderNumber = await this.drawOrderNumber();
          const resolvedLines = await this.resolveAndLockLines(normalizedItems, tx);
          const subtotal = sumLineTotals(resolvedLines.map((line) => line.lineTotal));
          const shippingFee = new Prisma.Decimal(0);
          const discountAmount = new Prisma.Decimal(0);
          const totalUsd = calculateOrderTotal(subtotal, shippingFee, discountAmount);
          const now = new Date();
          const pricing = await this.resolveSalePricing(dto, {
            subtotalUsd: subtotal,
            shippingFeeUsd: shippingFee,
            discountAmountUsd: discountAmount,
            totalUsd,
          });

          // Validate any manual QR confirmation against the server-calculated
          // total before a single row is written. The cashier's amount is
          // evidence to compare, never the price of the sale.
          const resolvedPayment = this.resolvePayment(
            dto,
            pricing.totalAmount,
            pricing.currency,
            orderNumber,
            cashier,
            now,
          );

          const subtotalAmount = pricing.subtotal.toFixed(2);
          const shippingFeeAmount = pricing.shippingFee.toFixed(2);
          const discountAmountValue = pricing.discountAmount.toFixed(2);
          const totalAmountValue = pricing.totalAmount.toFixed(2);
          const subtotalUsdAmount = pricing.subtotalUsd.toFixed(2);
          const shippingFeeUsdAmount = pricing.shippingFeeUsd.toFixed(2);
          const discountAmountUsdAmount = pricing.discountAmountUsd.toFixed(2);
          const totalUsdAmount = pricing.totalAmountUsd.toFixed(2);
          const order = await tx.order.create({
            data: {
              orderNumber,
              status: POS_ORDER_STATUS,
              subtotal: subtotalAmount,
              shippingFee: shippingFeeAmount,
              discountAmount: discountAmountValue,
              totalAmount: totalAmountValue,
              currency: pricing.currency,
              baseCurrency: pricing.baseCurrency,
              fxRateUsdToKhr: pricing.fxRateUsdToKhr,
              fxRateCapturedAt: pricing.fxRateCapturedAt,
              fxRateSource: pricing.fxRateSource,
              subtotalUsd: subtotalUsdAmount,
              shippingFeeUsd: shippingFeeUsdAmount,
              discountAmountUsd: discountAmountUsdAmount,
              totalAmountUsd: totalUsdAmount,
              paymentMethod: dto.paymentMethod,
              shippingProviderCode: 'POS',
              shippingProviderName: 'In-store pickup',
              codAreaCode: null,
              codAreaName: null,
              couponCode: null,
              shippingRecipientName: 'Walk-in Customer',
              shippingPhone: 'N/A',
              shippingAddressLine1: 'In-store pickup',
              shippingAddressLine2: null,
              shippingCity: null,
              shippingStateProvince: null,
              shippingPostalCode: null,
              shippingCountryCode: 'KH',
              items: {
                create: resolvedLines.map((line) => {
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
                    fxRateUsdToKhr: pricing.fxRateUsdToKhr,
                    fxRateCapturedAt: pricing.fxRateCapturedAt,
                    fxRateSource: pricing.fxRateSource,
                    unitPriceUsd,
                    lineTotalUsd,
                    unitCostSnapshot: line.unitCostSnapshot?.toFixed(2) ?? null,
                    costCurrency: line.costCurrency,
                    costSource: line.costSource,
                    costCapturedAt: line.costCapturedAt,
                  };
                }),
              },
            },
            include: { items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
          });

          const payment = await this.createPaidPayment(tx, {
            orderId: order.id,
            pricing,
            method: dto.paymentMethod,
            provider: resolvedPayment.provider,
            providerReference: resolvedPayment.providerReference,
            paidAt: now,
            cashierId: cashier.id,
            orderNumber,
          });

          await this.deductStockAndRecordMovements(
            tx,
            resolvedLines,
            {
              cashier,
              orderId: order.id,
              orderNumber,
              note: dto.note?.trim() || null,
              movementVerification: resolvedPayment.movementVerification,
            },
          );

          await tx.posSaleIdempotency.update({
            where: {
              idempotencyKey_cashierId: {
                idempotencyKey: normalizedKey,
                cashierId: cashier.id,
              },
            },
            data: {
              orderId: order.id,
              status: POS_IDEMPOTENCY_COMPLETED,
            },
          });

          return this.toReceipt({
            order,
            payment,
            cashier,
            idempotencyKey: normalizedKey,
            paymentMethod: dto.paymentMethod,
            lines: resolvedLines,
          });
        }, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5000,
          timeout: 15000,
        });
      } catch (error) {
        if (this.isRetryable(error)) {
          const recovered = await this.tryRecoverAfterRetryableConflict(
            normalizedKey,
            cashier.id,
            requestHash,
          ).catch((recoveryError) => {
            if (recoveryError instanceof ConflictException) {
              throw recoveryError;
            }
            return null;
          });
          if (recovered) {
            return recovered;
          }
          if (attempt < CHECKOUT_ATTEMPTS) {
            this.logger.warn(
              `POS sale conflicted; retrying attempt ${attempt + 1}/${CHECKOUT_ATTEMPTS}`,
            );
            continue;
          }
          throw new ConflictException(
            'POS sale conflicted with a concurrent request. Please retry.',
          );
        }
        this.throwMapped(error, normalizedKey);
      }
    }

    throw new ConflictException('POS sale could not be completed. Please retry.');
  }

  private async resolveIdempotency(
    idempotencyKey: string,
    cashierId: string,
    requestHash: string,
    tx: Tx,
  ): Promise<PosSaleReceipt | null> {
    const inserted = await tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "pos_sale_idempotencies" (
        "id", "idempotency_key", "cashier_id", "request_hash", "status", "created_at", "updated_at"
      ) VALUES (
        gen_random_uuid(), ${idempotencyKey}, ${cashierId}::uuid, ${requestHash}, ${POS_IDEMPOTENCY_PENDING}, NOW(), NOW()
      )
      ON CONFLICT ("idempotency_key", "cashier_id") DO NOTHING
      RETURNING "id"
    `;

    if (inserted.length > 0) {
      return null;
    }

    const existing = await tx.$queryRaw<Array<{
      id: string;
      request_hash: string;
      order_id: string | null;
      status: string;
    }>>`
      SELECT "id", "request_hash", "order_id", "status"
      FROM "pos_sale_idempotencies"
      WHERE "idempotency_key" = ${idempotencyKey}
        AND "cashier_id" = ${cashierId}::uuid
      FOR UPDATE
    `;

    const row = existing[0];
    if (!row) {
      // The concurrent transaction rolled back; caller should retry.
      throw new PosIdempotencyRaceError();
    }
    if (row.request_hash !== requestHash) {
      throw new ConflictException('Idempotency key has already been used with a different payload.');
    }
    if (row.status !== POS_IDEMPOTENCY_COMPLETED || !row.order_id) {
      // Same key+payload is still being processed by another transaction.
      // Throw a retryable race so the outer loop can re-check for completion.
      throw new PosIdempotencyRaceError();
    }

    return this.loadReceiptByOrderId(row.order_id, cashierId, idempotencyKey, tx);
  }

  private async loadReceiptByOrderId(
    orderId: string,
    cashierId: string,
    idempotencyKey: string,
    tx: Tx,
  ): Promise<PosSaleReceipt> {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        payments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
    });
    if (!order) {
      throw new ConflictException('Idempotent sale reference is invalid.');
    }
    const payment = order.payments[0];
    if (!payment) {
      throw new ConflictException('Idempotent sale payment record is missing.');
    }
    const cashier = await tx.user.findUnique({
      where: { id: cashierId },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    if (!cashier) {
      throw new ConflictException('Cashier record was not found.');
    }

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: (order.paymentMethod as PosPaymentMethod) ?? PosPaymentMethod.CASH,
      paymentStatus: payment.status,
      currency: order.currency,
      subtotal: toMoneyString(order.subtotal),
      shippingFee: toMoneyString(order.shippingFee),
      discountAmount: toMoneyString(order.discountAmount),
      totalAmount: toMoneyString(order.totalAmount),
      itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
      lineCount: order.items.length,
      createdAt: order.createdAt,
      cashier: {
        id: cashier.id,
        name: `${cashier.firstName} ${cashier.lastName}`.trim(),
        email: cashier.email,
      },
      items: order.items.map((item) => ({
        variantId: item.variantId,
        productName: item.productName,
        sku: item.sku,
        options: (item.variantOptionsSnapshot as Array<{ optionName: string; optionValue: string }>) ?? [],
        quantity: item.quantity,
        unitPrice: toMoneyString(item.unitPrice),
        lineTotal: toMoneyString(item.lineTotal),
      })),
      payment: {
        id: payment.id,
        provider: payment.provider,
        method: (payment.paymentMethod as PosPaymentMethod) ?? (order.paymentMethod as PosPaymentMethod) ?? PosPaymentMethod.CASH,
        status: payment.status,
        amount: toMoneyString(payment.amount),
        currency: payment.currency,
        transactionId: payment.transactionId,
        providerReference: payment.providerReference ?? null,
        paidAt: payment.paidAt,
      },
      idempotencyKey,
    };
  }

  private normalizeItems(items: CreatePosSaleDto['items']): Array<{ variantId: string; quantity: number }> {
    return items.map((item) => ({ variantId: item.variantId, quantity: item.quantity }));
  }

  private validateItems(items: CreatePosSaleDto['items']): void {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('At least one item is required.');
    }
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.variantId)) {
        throw new BadRequestException(`Duplicate variant ${item.variantId} in sale items. Combine quantities into one line.`);
      }
      seen.add(item.variantId);
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new BadRequestException('Quantity must be a positive integer.');
      }
    }
  }

  /**
   * Resolve the persisted provider and any manual-verification context.
   *
   * Cash and card-terminal sales keep the historical provider/reference shape.
   * A manual ABA Merchant QR payment must name the ABA provider, carry the
   * cashier's explicit verification, and match the server's amount and currency.
   * The amount is compared, never trusted as the sale price.
   */
  private resolvePayment(
    dto: CreatePosSaleDto,
    totalAmount: Prisma.Decimal,
    currency: string,
    orderNumber: string,
    cashier: AuthenticatedUser,
    verifiedAt: Date,
  ): ResolvedPosPayment {
    if (dto.paymentMethod !== PosPaymentMethod.QR_CODE) {
      if (
        dto.paymentProvider !== undefined &&
        dto.paymentProvider !== POS_PAYMENT_PROVIDER
      ) {
        throw new BadRequestException(
          'Only QR_CODE payments may use the ABA provider.',
        );
      }
      return {
        provider: POS_PAYMENT_PROVIDER,
        providerReference: `POS:${orderNumber.slice(0, 90)}`.slice(0, 100),
        movementVerification: null,
      };
    }

    if (dto.paymentProvider !== POS_QR_PAYMENT_PROVIDER) {
      throw new BadRequestException(
        'QR_CODE payments require the ABA provider.',
      );
    }
    if (dto.paymentConfirmed !== true) {
      throw new BadRequestException(
        'The cashier must confirm the incoming ABA Merchant transaction before recording the sale.',
      );
    }
    if (dto.confirmedAmount === undefined) {
      throw new BadRequestException(
        'confirmedAmount is required for a manual ABA Merchant QR payment.',
      );
    }
    if (dto.confirmedCurrency === undefined) {
      throw new BadRequestException(
        'confirmedCurrency is required for a manual ABA Merchant QR payment.',
      );
    }

    let confirmedAmount: Prisma.Decimal;
    try {
      confirmedAmount = new Prisma.Decimal(dto.confirmedAmount);
    } catch {
      throw new BadRequestException('confirmedAmount is not a valid money amount.');
    }
    if (!confirmedAmount.equals(totalAmount)) {
      throw new BadRequestException(
        'The confirmed amount does not match the POS sale total.',
      );
    }
    if (dto.confirmedCurrency.toUpperCase() !== currency) {
      throw new BadRequestException(
        'The confirmed currency does not match the POS sale currency.',
      );
    }

    const reference = dto.paymentReference?.trim() ?? '';
    if (reference.length > 100) {
      throw new BadRequestException(
        'The ABA transaction reference must be 100 characters or fewer.',
      );
    }

    const cashierName =
      `${cashier.firstName} ${cashier.lastName}`.trim() || cashier.email;
    const context = [
      'Manual ABA Merchant QR',
      `verified by ${cashierName} (${cashier.email})`,
      `at ${verifiedAt.toISOString()}`,
      `for ${totalAmount.toFixed(2)} ${currency}`,
      `ref ${reference === '' ? 'not provided' : reference}`,
    ].join('; ');

    return {
      provider: POS_QR_PAYMENT_PROVIDER,
      // LOMOR never invents an ABA reference. If the cashier has none, the
      // column stays null rather than storing a fabricated transaction id.
      providerReference: reference === '' ? null : reference,
      movementVerification: context,
    };
  }

  private hashRequest(dto: CreatePosSaleDto, idempotencyKey: string): string {
    const trimmedReference = dto.paymentReference?.trim();
    const normalized = {
      idempotencyKey,
      paymentMethod: dto.paymentMethod,
      paymentProvider: dto.paymentProvider ?? null,
      paymentConfirmed: dto.paymentConfirmed ?? null,
      paymentReference: trimmedReference ? trimmedReference : null,
      confirmedAmount: dto.confirmedAmount ?? null,
      confirmedCurrency: dto.confirmedCurrency?.toUpperCase() ?? null,
      currency: (dto.currency ?? 'USD').toUpperCase(),
      note: dto.note?.trim() || null,
      items: [...dto.items]
        .map((i) => ({ variantId: i.variantId, quantity: i.quantity }))
        .sort((a, b) => a.variantId.localeCompare(b.variantId)),
    };
    return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  }

  private async drawOrderNumber(): Promise<string> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const candidate = this.orderNumberGenerator.build();
      const exists = await this.orderRepository.existsOrderNumber(candidate);
      if (!exists) return candidate;
    }
    throw new ConflictException('Could not allocate a unique order number. Please retry.');
  }

  private async resolveAndLockLines(
    items: Array<{ variantId: string; quantity: number }>,
    tx: Tx,
  ): Promise<ResolvedPosLine[]> {
    const variantIds = [...items].map((i) => i.variantId).sort();

    // Lock inventory rows in consistent sorted order.
    await tx.$queryRaw<Array<{ variant_id: string }>>`
      SELECT "variant_id"
      FROM "inventory"
      WHERE "variant_id" = ANY(${variantIds}::uuid[])
      ORDER BY "variant_id"
      FOR UPDATE
    `;

    const variants = await tx.productVariant.findMany({
      where: { id: { in: variantIds } },
      include: {
        product: { select: { id: true, name: true, isActive: true, status: true } },
        inventory: { select: { id: true, quantity: true, reservedQuantity: true } },
        options: { select: { optionName: true, optionValue: true }, orderBy: [{ optionName: 'asc' }, { id: 'asc' }] },
      },
    });

    const variantById = new Map(variants.map((v) => [v.id, v]));
    const resolved: ResolvedPosLine[] = [];

    for (const item of [...items].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const variant = variantById.get(item.variantId);
      if (!variant) {
        throw new BadRequestException(`Product variant ${item.variantId} was not found.`);
      }
      if (!variant.isActive) {
        throw new BadRequestException(`Product variant ${variant.sku} is not active.`);
      }
      if (!variant.product.isActive || variant.product.status !== 'ACTIVE') {
        throw new BadRequestException(`Product ${variant.product.name} is not active.`);
      }
      if (!variant.inventory) {
        throw new ConflictException(`Product variant ${variant.sku} has no inventory row.`);
      }

      const unitPrice = new Prisma.Decimal(variant.price);
      if (unitPrice.lte(0)) {
        throw new BadRequestException(`Product variant ${variant.sku} has no valid price.`);
      }

      const available = variant.inventory.quantity - variant.inventory.reservedQuantity;
      if (available < item.quantity) {
        throw new ConflictException(
          `Insufficient available stock for ${variant.sku}. Requested ${item.quantity}, available ${Math.max(0, available)}.`,
        );
      }

      const lineTotal = calculateLineTotal(unitPrice, item.quantity);

      resolved.push({
        variantId: variant.id,
        productId: variant.product.id,
        productName: variant.product.name,
        sku: variant.sku,
        variantOptionsSnapshot: variant.options.map((o) => ({ optionName: o.optionName, optionValue: o.optionValue })),
        unitPrice,
        quantity: item.quantity,
        lineTotal,
        unitCostSnapshot: variant.costPrice ? new Prisma.Decimal(variant.costPrice) : null,
        costCurrency: variant.costPrice ? (variant.costCurrency ?? null) : null,
        costSource: variant.costPrice && variant.costCurrency ? 'VARIANT_AT_ORDER' : 'UNKNOWN',
        costCapturedAt: variant.costPrice && variant.costCurrency ? new Date() : null,
      });
    }

    return resolved;
  }

  private async deductStockAndRecordMovements(
    tx: Tx,
    lines: ResolvedPosLine[],
    context: {
      cashier: AuthenticatedUser;
      orderId: string;
      orderNumber: string;
      note: string | null;
      movementVerification: string | null;
    },
  ): Promise<void> {
    for (const line of [...lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
      const invRows = await tx.$queryRaw<Array<{
        id: string;
        quantity: number;
        reserved_quantity: number;
      }>>`
        SELECT "id", "quantity", "reserved_quantity"
        FROM "inventory"
        WHERE "variant_id" = ${line.variantId}::uuid
        FOR UPDATE
      `;
      const inv = invRows[0];
      if (!inv) {
        throw new ConflictException(`Product variant ${line.sku} has no inventory row.`);
      }

      const available = inv.quantity - inv.reserved_quantity;
      if (available < line.quantity) {
        throw new ConflictException(
          `Insufficient available stock for ${line.sku}. Requested ${line.quantity}, available ${Math.max(0, available)}.`,
        );
      }

      const updated = await tx.$executeRaw`
        UPDATE "inventory"
        SET "quantity" = "quantity" - ${line.quantity},
            "updated_at" = NOW()
        WHERE "variant_id" = ${line.variantId}::uuid
          AND "quantity" - "reserved_quantity" >= ${line.quantity}
      `;

      if (updated !== 1) {
        throw new ConflictException(
          `Insufficient available stock for ${line.sku}. Sale was rolled back.`,
        );
      }

      await tx.inventoryMovement.create({
        data: {
          inventoryId: inv.id,
          variantId: line.variantId,
          productId: line.productId,
          movementType: InventoryMovementType.OUT,
          quantity: line.quantity,
          previousPhysicalQuantity: inv.quantity,
          newPhysicalQuantity: inv.quantity - line.quantity,
          previousReservedQuantity: inv.reserved_quantity,
          reason: InventoryMovementReason.POS_SALE,
          note: this.buildMovementNote(
            context.orderNumber,
            context.note,
            context.movementVerification,
          ),
          createdByAdminId: context.cashier.id,
          createdByAdminName: `${context.cashier.firstName} ${context.cashier.lastName}`.trim() || context.cashier.email,
          createdByAdminEmail: context.cashier.email,
          variantSkuSnapshot: line.sku,
          productNameSnapshot: line.productName,
        },
      });
    }
  }

  private buildMovementNote(
    orderNumber: string,
    note: string | null,
    verification: string | null,
  ): string {
    const parts = [`POS sale ${orderNumber}`];
    if (note) parts.push(note);
    if (verification) parts.push(verification);
    return parts.join(' - ').slice(0, 500);
  }

  private async createPaidPayment(
    tx: Tx,
    args: {
      orderId: string;
      pricing: CheckoutPricingSnapshot;
      method: PosPaymentMethod;
      provider: PosPaymentProvider;
      providerReference: string | null;
      paidAt: Date;
      cashierId: string;
      orderNumber: string;
    },
  ) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const transactionId = this.buildPosTransactionId();
      try {
        const amount = args.pricing.totalAmount.toFixed(2);
        const amountUsd = args.pricing.totalAmountUsd.toFixed(2);
        return await tx.payment.create({
          data: {
            orderId: args.orderId,
            provider: args.provider,
            transactionId,
            status: POS_PAYMENT_STATUS,
            amount,
            currency: args.pricing.currency,
            baseCurrency: args.pricing.baseCurrency,
            amountUsd,
            fxRateUsdToKhr: args.pricing.fxRateUsdToKhr,
            fxRateCapturedAt: args.pricing.fxRateCapturedAt,
            fxRateSource: args.pricing.fxRateSource,
            paymentMethod: args.method,
            providerReference: args.providerReference,
            paidAt: args.paidAt,
            qrPayload: Prisma.JsonNull,
          },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === PRISMA_UNIQUE_CONSTRAINT_VIOLATION
        ) {
          const target = Array.isArray((error.meta as any)?.target)
            ? ((error.meta as any).target as string[])
            : [];
          if (target.includes('transaction_id') || target.includes('transactionId')) {
            continue;
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Could not allocate a unique payment transaction id. Please retry.');
  }

  private async resolveSalePricing(
    dto: CreatePosSaleDto,
    usdAmounts: {
      subtotalUsd: Prisma.Decimal;
      shippingFeeUsd: Prisma.Decimal;
      discountAmountUsd: Prisma.Decimal;
      totalUsd: Prisma.Decimal;
    },
  ): Promise<CheckoutPricingSnapshot> {
    const currency = (dto.currency ?? 'USD') as 'USD' | 'KHR';
    if (currency !== 'USD' && currency !== 'KHR') {
      throw new BadRequestException('Currency must be one of: USD, KHR');
    }

    const pricing = priceUsdCheckoutAmounts(
      {
        subtotal: usdAmounts.subtotalUsd,
        shippingFee: usdAmounts.shippingFeeUsd,
        discountAmount: usdAmounts.discountAmountUsd,
      },
      currency,
      currency === 'KHR'
        ? {
            rate: await this.requireStoreSettings().requireCheckoutUsdToKhrRate(),
            capturedAt: new Date(),
          }
        : undefined,
    );

    // Guard: ensure total is consistent (sumLineTotals already used for USD; this keeps behavior explicit).
    if (!pricing.totalAmountUsd.equals(usdAmounts.totalUsd.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP))) {
      // should not happen; keep server authoritative
      throw new BadRequestException('POS total calculation mismatch.');
    }

    return pricing;
  }

  private requireStoreSettings(): StoreSettingsService {
    if (!this.storeSettingsService) {
      throw new BadRequestException(
        'KHR checkout requires an admin-configured USD to KHR rate',
      );
    }
    return this.storeSettingsService;
  }

  private buildPosTransactionId(date: Date = new Date()): string {
    const yy = String(date.getUTCFullYear()).slice(-2);
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(date.getUTCDate()).padStart(2, '0');
    const hh = String(date.getUTCHours()).padStart(2, '0');
    const mi = String(date.getUTCMinutes()).padStart(2, '0');
    const ss = String(date.getUTCSeconds()).padStart(2, '0');
    const ts = `${yy}${mm}${dd}${hh}${mi}${ss}`; // 12 chars
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let suffix = '';
    for (let i = 0; i < 6; i += 1) suffix += alphabet[randomInt(alphabet.length)];
    return `PS${ts}${suffix}`; // 20 chars
  }

  private toReceipt(args: {
    order: any;
    payment: any;
    cashier: AuthenticatedUser;
    idempotencyKey: string;
    paymentMethod: PosPaymentMethod;
    lines: ResolvedPosLine[];
  }): PosSaleReceipt {
    return {
      orderId: args.order.id,
      orderNumber: args.order.orderNumber,
      status: args.order.status,
      paymentMethod: args.paymentMethod,
      paymentStatus: args.payment.status,
      currency: args.order.currency,
      subtotal: toMoneyString(args.order.subtotal),
      shippingFee: toMoneyString(args.order.shippingFee),
      discountAmount: toMoneyString(args.order.discountAmount),
      totalAmount: toMoneyString(args.order.totalAmount),
      itemCount: args.lines.reduce((sum, line) => sum + line.quantity, 0),
      lineCount: args.lines.length,
      createdAt: args.order.createdAt,
      cashier: {
        id: args.cashier.id,
        name: `${args.cashier.firstName} ${args.cashier.lastName}`.trim(),
        email: args.cashier.email,
      },
      items: args.lines.map((line) => ({
        variantId: line.variantId,
        productName: line.productName,
        sku: line.sku,
        options: line.variantOptionsSnapshot,
        quantity: line.quantity,
        unitPrice: line.unitPrice.toFixed(2),
        lineTotal: line.lineTotal.toFixed(2),
      })),
      payment: {
        id: args.payment.id,
        provider: args.payment.provider,
        method: args.paymentMethod,
        status: args.payment.status,
        amount: toMoneyString(args.payment.amount),
        currency: args.payment.currency,
        transactionId: args.payment.transactionId,
        providerReference: args.payment.providerReference ?? null,
        paidAt: args.payment.paidAt ?? null,
      },
      idempotencyKey: args.idempotencyKey,
    };
  }

  private isRetryable(error: unknown): boolean {
    if (error instanceof PosIdempotencyRaceError) return true;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === PRISMA_TRANSACTION_CONFLICT) return true; // P2034
      if (error.code === PRISMA_UNIQUE_CONSTRAINT_VIOLATION) {
        const meta = error.meta as Record<string, unknown> | undefined;
        const target = Array.isArray(meta?.target) ? meta.target as string[] : [];
        // Retry on idempotency key conflicts (pos_sale_idempotencies or orders.pos_idempotency_key)
        if (target.includes('idempotency_key_cashier_id') || target.includes('idempotencyKey') || target.includes('cashier_id') || target.includes('pos_idempotency_key')) {
          return true;
        }
      }
      const meta = error.meta as Record<string, unknown> | undefined;
      const metaCode = meta?.code as string | undefined;
      const driverAdapterError = meta?.driverAdapterError as Record<string, unknown> | undefined;
      const driverCode = driverAdapterError?.cause as Record<string, unknown> | undefined;
      const driverOriginalCode = driverCode?.originalCode as string | undefined;
      if (metaCode === PG_SERIALIZATION_FAILURE || metaCode === PG_DEADLOCK_DETECTED) {
        return true;
      }
      if (driverOriginalCode === PG_SERIALIZATION_FAILURE || driverOriginalCode === PG_DEADLOCK_DETECTED) {
        return true;
      }
      // Some Prisma adapters surface the PG SQLSTATE as the error code.
      const code = (error as { code?: unknown }).code;
      if (code === PG_SERIALIZATION_FAILURE || code === PG_DEADLOCK_DETECTED) {
        return true;
      }
      return false;
    }
    if (typeof error === 'object' && error !== null) {
      const code = (error as { code?: unknown }).code;
      return code === PG_SERIALIZATION_FAILURE || code === PG_DEADLOCK_DETECTED;
    }
    return false;
  }

  private async tryRecoverAfterRetryableConflict(
    idempotencyKey: string,
    cashierId: string,
    requestHash: string,
  ): Promise<PosSaleReceipt | null> {
    // Poll the idempotency record for up to 500ms to handle concurrent transactions
    const deadline = Date.now() + 500;
    while (Date.now() < deadline) {
      const rows = await this.prisma.$queryRaw<Array<{
        request_hash: string;
        order_id: string | null;
        status: string;
      }>>`
        SELECT "request_hash", "order_id", "status"
        FROM "pos_sale_idempotencies"
        WHERE "idempotency_key" = ${idempotencyKey}
          AND "cashier_id" = ${cashierId}::uuid
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) {
        // No record yet (concurrent transaction rolled back before insert, or hasn't inserted yet)
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      if (row.request_hash !== requestHash) {
        throw new ConflictException('Idempotency key has already been used with a different payload.');
      }
      if (row.status === POS_IDEMPOTENCY_COMPLETED && row.order_id) {
        return this.loadReceiptByOrderIdOutsideTx(row.order_id, cashierId, idempotencyKey);
      }
      // PENDING - wait for concurrent transaction to complete
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  }

  private async loadReceiptByOrderIdOutsideTx(
    orderId: string,
    cashierId: string,
    idempotencyKey: string,
  ): Promise<PosSaleReceipt> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
        payments: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 },
      },
    });
    if (!order) {
      throw new ConflictException('Idempotent sale reference is invalid.');
    }
    const payment = order.payments[0];
    if (!payment) {
      throw new ConflictException('Idempotent sale payment record is missing.');
    }
    const cashier = await this.prisma.user.findUnique({
      where: { id: cashierId },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    if (!cashier) {
      throw new ConflictException('Cashier record was not found.');
    }
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentMethod: (order.paymentMethod as PosPaymentMethod) ?? PosPaymentMethod.CASH,
      paymentStatus: payment.status,
      currency: order.currency,
      subtotal: toMoneyString(order.subtotal),
      shippingFee: toMoneyString(order.shippingFee),
      discountAmount: toMoneyString(order.discountAmount),
      totalAmount: toMoneyString(order.totalAmount),
      itemCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
      lineCount: order.items.length,
      createdAt: order.createdAt,
      cashier: {
        id: cashier.id,
        name: `${cashier.firstName} ${cashier.lastName}`.trim(),
        email: cashier.email,
      },
      items: order.items.map((item) => ({
        variantId: item.variantId,
        productName: item.productName,
        sku: item.sku,
        options: (item.variantOptionsSnapshot as Array<{ optionName: string; optionValue: string }>) ?? [],
        quantity: item.quantity,
        unitPrice: toMoneyString(item.unitPrice),
        lineTotal: toMoneyString(item.lineTotal),
      })),
      payment: {
        id: payment.id,
        provider: payment.provider,
        method: (payment.paymentMethod as PosPaymentMethod) ?? (order.paymentMethod as PosPaymentMethod) ?? PosPaymentMethod.CASH,
        status: payment.status,
        amount: toMoneyString(payment.amount),
        currency: payment.currency,
        transactionId: payment.transactionId,
        providerReference: payment.providerReference ?? null,
        paidAt: payment.paidAt,
      },
      idempotencyKey,
    };
  }

  private throwMapped(error: unknown, _idempotencyKey: string): never {
    if (error instanceof PosIdempotencyRaceError) {
      throw new ConflictException('POS sale conflicted with a concurrent request. Please retry.');
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === PRISMA_UNIQUE_CONSTRAINT_VIOLATION) {
        const target = Array.isArray((error.meta as any)?.target) ? ((error.meta as any).target as string[]) : [];
        if (target.includes('order_number')) {
          throw new ConflictException('Could not allocate a unique order number. Please retry.');
        }
        if (target.includes('idempotency_key_cashier_id') || target.includes('idempotencyKey') || target.includes('cashier_id')) {
          throw new ConflictException('Idempotency key conflict. Please retry.');
        }
      }
    }
    if (
      error instanceof BadRequestException ||
      error instanceof ConflictException
    ) {
      throw error;
    }
    throw error;
  }
}

class PosIdempotencyRaceError extends Error {
  constructor() {
    super('POS_IDEMPOTENCY_RACE_RETRY');
  }
}
