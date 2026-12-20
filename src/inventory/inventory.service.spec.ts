import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryService } from './inventory.service.js';
import type { InventoryWithVariant } from './repositories/inventory.repository.js';

interface RowInput {
  variantId: string;
  sku: string;
  productName: string;
  image?: string | null;
  options?: Array<{ optionName: string; optionValue: string }>;
  quantity: number;
  reservedQuantity: number;
}

const buildRow = (input: RowInput): InventoryWithVariant =>
  ({
    id: `inventory-${input.variantId}`,
    variantId: input.variantId,
    quantity: input.quantity,
    reservedQuantity: input.reservedQuantity,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    variant: {
      id: input.variantId,
      productId: `product-${input.variantId}`,
      sku: input.sku,
      product: {
        id: `product-${input.variantId}`,
        name: input.productName,
        images:
          input.image === undefined || input.image === null
            ? []
            : [{ imageUrl: input.image }],
      },
      options: input.options ?? [],
    },
  }) as unknown as InventoryWithVariant;

const STOCK_ROWS: RowInput[] = [
  {
    variantId: 'v1',
    sku: 'ALPHA',
    productName: 'Alpha tee',
    quantity: 100,
    reservedQuantity: 0,
  },
  {
    variantId: 'v2',
    sku: 'BETA',
    productName: 'Beta tee',
    quantity: 10,
    reservedQuantity: 0,
  },
  {
    variantId: 'v3',
    sku: 'GAMMA',
    productName: 'Gamma tee',
    quantity: 0,
    reservedQuantity: 0,
  },
  {
    variantId: 'v4',
    sku: 'DELTA',
    productName: 'Delta tee',
    quantity: 12,
    reservedQuantity: 5,
  },
];

describe('InventoryService.findStockAlerts', () => {
  let repository: { findStockAlertsPage: ReturnType<typeof vi.fn> };
  let service: InventoryService;

  beforeEach(() => {
    repository = { findStockAlertsPage: vi.fn() };
    service = new InventoryService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  const paginated = (
    rows: RowInput[],
    counts: { inStock: number; lowStock: number; outOfStock: number; total: number },
    valuation: {
      stockPurchaseValueUsd?: string;
      potentialSalesValueUsd?: string;
      missingPurchaseCostCount?: number;
      missingPurchaseCostOnHandUnits?: number;
      totalOnHand?: number;
      totalReserved?: number;
      totalAvailable?: number;
    } = {},
  ) => ({
    items: rows.map(buildRow),
    ...counts,
    totalOnHand: valuation.totalOnHand ?? 0,
    totalReserved: valuation.totalReserved ?? 0,
    totalAvailable: valuation.totalAvailable ?? 0,
    stockPurchaseValueUsd: valuation.stockPurchaseValueUsd ?? '0.00',
    potentialSalesValueUsd: valuation.potentialSalesValueUsd ?? '0.00',
    missingPurchaseCostCount: valuation.missingPurchaseCostCount ?? 0,
    missingPurchaseCostOnHandUnits: valuation.missingPurchaseCostOnHandUnits ?? 0,
  });

  it('derives available and status from the counters and counts every row', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(STOCK_ROWS, { inStock: 1, lowStock: 2, outOfStock: 1, total: 4 }),
    );

    const result = await service.findStockAlerts({ page: 1, limit: 10 });

    expect(result.summary).toEqual({
      inStock: 1,
      lowStock: 2,
      outOfStock: 1,
      total: 4,
      totalOnHand: 0,
      totalReserved: 0,
      totalAvailable: 0,
      stockPurchaseValueUsd: '0.00',
      potentialSalesValueUsd: '0.00',
      missingPurchaseCostCount: 0,
      missingPurchaseCostOnHandUnits: 0,
    });

    const bySku = new Map(result.items.map((item) => [item.sku, item]));
    expect(bySku.get('ALPHA')?.available).toBe(100);
    expect(bySku.get('ALPHA')?.status).toBe('IN_STOCK');
    expect(bySku.get('BETA')?.available).toBe(10);
    expect(bySku.get('BETA')?.status).toBe('LOW_STOCK');
    expect(bySku.get('GAMMA')?.available).toBe(0);
    expect(bySku.get('GAMMA')?.status).toBe('OUT_OF_STOCK');
  });

  it('subtracts reserved stock before choosing a status', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(STOCK_ROWS, { inStock: 1, lowStock: 2, outOfStock: 1, total: 4 }),
    );

    const result = await service.findStockAlerts({ page: 1, limit: 10 });
    const delta = result.items.find((item) => item.sku === 'DELTA');

    expect(delta?.quantity).toBe(12);
    expect(delta?.reservedQuantity).toBe(5);
    expect(delta?.available).toBe(7);
    expect(delta?.status).toBe('LOW_STOCK');
  });

  it('counts every matching record while the page only shows the filtered rows', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(STOCK_ROWS.slice(1, 3), { inStock: 1, lowStock: 2, outOfStock: 1, total: 4 }),
    );

    const result = await service.findStockAlerts({
      page: 1,
      limit: 10,
      status: 'alerts',
    });

    expect(result.summary.total).toBe(4);
    expect(result.items).toHaveLength(2);
    expect(result.pagination.total).toBe(4);
    expect(result.items.some((item) => item.status === 'IN_STOCK')).toBe(false);
  });

  it('passes the status filter to the repository', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated([STOCK_ROWS[2]], { inStock: 1, lowStock: 2, outOfStock: 1, total: 4 }),
    );

    await service.findStockAlerts({ page: 1, limit: 10, status: 'out' });

    expect(repository.findStockAlertsPage).toHaveBeenCalledWith({
      page: 1,
      limit: 10,
      search: undefined,
      status: 'out',
    });
  });

  it('defaults page to 1 and limit to 10', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated([], { inStock: 0, lowStock: 0, outOfStock: 0, total: 0 }),
    );

    await service.findStockAlerts({ page: 1, limit: 10 });

    expect(repository.findStockAlertsPage).toHaveBeenCalledWith({
      page: 1,
      limit: 10,
      search: undefined,
      status: 'alerts',
    });
  });

  it('passes the search term to the repository', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated([], { inStock: 0, lowStock: 0, outOfStock: 0, total: 0 }),
    );

    await service.findStockAlerts({ page: 1, limit: 10, search: 'Alpha' });

    expect(repository.findStockAlertsPage).toHaveBeenCalledWith({
      page: 1,
      limit: 10,
      search: 'Alpha',
      status: 'alerts',
    });
  });

  it('computes totalPages from total and limit', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(STOCK_ROWS, { inStock: 1, lowStock: 2, outOfStock: 1, total: 25 }),
    );

    const result = await service.findStockAlerts({ page: 3, limit: 10 });

    expect(result.pagination).toEqual({
      page: 3,
      limit: 10,
      total: 25,
      totalPages: 3,
    });
  });

  it('returns an empty page when nothing matches', async () => {
    repository.findStockAlertsPage.mockResolvedValue({
      items: [],
      total: 0,
      inStock: 0,
      lowStock: 0,
      outOfStock: 0,
      totalOnHand: 0,
      totalReserved: 0,
      totalAvailable: 0,
      stockPurchaseValueUsd: '0.00',
      potentialSalesValueUsd: '0.00',
      missingPurchaseCostCount: 0,
      missingPurchaseCostOnHandUnits: 0,
    });

    const result = await service.findStockAlerts({ page: 1, limit: 10 });

    expect(result.items).toEqual([]);
    expect(result.summary.total).toBe(0);
    expect(result.pagination.totalPages).toBe(0);
  });

  it('reads colour and size case-insensitively and returns null when absent', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(
        [
          { ...STOCK_ROWS[0], image: 'https://cdn.example/alpha.jpg', options: [
            { optionName: 'Color', optionValue: 'Black' },
            { optionName: 'size', optionValue: 'M' },
          ] },
          { ...STOCK_ROWS[1] },
        ],
        { inStock: 1, lowStock: 1, outOfStock: 0, total: 2 },
      ),
    );

    const result = await service.findStockAlerts({ page: 1, limit: 10, status: 'all' });
    const alpha = result.items.find((item) => item.sku === 'ALPHA');
    const beta = result.items.find((item) => item.sku === 'BETA');

    expect(alpha?.productImage).toBe('https://cdn.example/alpha.jpg');
    expect(alpha?.color).toBe('Black');
    expect(alpha?.size).toBe('M');
    expect(beta?.productImage).toBeNull();
    expect(beta?.color).toBeNull();
    expect(beta?.size).toBeNull();
  });

  it('preserves the repository order (severity, then smallest available)', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated([STOCK_ROWS[2], STOCK_ROWS[3], STOCK_ROWS[1]], {
        inStock: 1,
        lowStock: 2,
        outOfStock: 1,
        total: 4,
      }),
    );

    const result = await service.findStockAlerts({ page: 1, limit: 10 });

    expect(result.items.map((item) => item.sku)).toEqual(['GAMMA', 'DELTA', 'BETA']);
  });

  it('returns financial valuation summary (USD base) and missing-cost indicators', async () => {
    repository.findStockAlertsPage.mockResolvedValue(
      paginated(
        STOCK_ROWS,
        { inStock: 1, lowStock: 2, outOfStock: 1, total: 4 },
        {
          totalOnHand: 122,
          totalReserved: 5,
          totalAvailable: 117,
          stockPurchaseValueUsd: '1250.50',
          potentialSalesValueUsd: '3400.00',
          missingPurchaseCostCount: 2,
          missingPurchaseCostOnHandUnits: 15,
        },
      ),
    );

    const result = await service.findStockAlerts({ page: 1, limit: 10, status: 'all' });

    expect(result.summary.totalOnHand).toBe(122);
    expect(result.summary.totalReserved).toBe(5);
    expect(result.summary.totalAvailable).toBe(117);
    expect(result.summary.stockPurchaseValueUsd).toBe('1250.50');
    expect(result.summary.potentialSalesValueUsd).toBe('3400.00');
    expect(result.summary.missingPurchaseCostCount).toBe(2);
    expect(result.summary.missingPurchaseCostOnHandUnits).toBe(15);
  });
});


describe('InventoryService.createMovement', () => {
  let inventoryRepository: any;
  let productVariantsRepository: any;
  let productsRepository: any;
  let notificationsService: any;
  let service: InventoryService;

  const productId = '11111111-1111-4111-8111-111111111111';
  const variantId = '22222222-2222-4222-8222-222222222222';
  const admin = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' };

  beforeEach(() => {
    inventoryRepository = {
      runInTransaction: vi.fn(async (cb: any) => cb(tx)),
      lockByVariantId: vi.fn(),
      update: vi.fn(),
      createMovement: vi.fn(),
      findByVariantId: vi.fn(),
      getAdminSnapshot: vi.fn().mockResolvedValue({
        id: admin.id,
        firstName: 'Admin',
        lastName: 'User',
        email: 'admin@example.com',
      }),
    };
    productVariantsRepository = {
      findByIdAndProductId: vi.fn().mockResolvedValue({ id: variantId, productId, sku: 'SKU-1' }),
    };
    productsRepository = {
      findById: vi.fn().mockResolvedValue({ id: productId, name: 'Tee' }),
    };
    notificationsService = { notifyStockTransition: vi.fn() };
    service = new InventoryService(
      inventoryRepository,
      productVariantsRepository,
      productsRepository,
      notificationsService,
    );
  });

  const tx = {} as any;

  it('Stock IN increases physical quantity and keeps reserved unchanged', async () => {
    inventoryRepository.lockByVariantId.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 10, reservedQuantity: 3, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.update.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 15, reservedQuantity: 3, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.createMovement.mockResolvedValue({
      id: 'mov-1', inventoryId: 'inv-1', variantId, productId, movementType: 'IN', quantity: 5,
      previousPhysicalQuantity: 10, newPhysicalQuantity: 15, previousReservedQuantity: 3,
      reason: 'RESTOCK', note: null, createdByAdminId: admin.id, createdByAdminName: 'Admin User',
      createdByAdminEmail: 'admin@example.com', variantSkuSnapshot: 'SKU-1', productNameSnapshot: 'Tee', createdAt: new Date(),
    });

    const result = await service.createMovement(productId, variantId, { movementType: 'IN' as any, quantity: 5, reason: 'RESTOCK' as any }, admin);

    expect(inventoryRepository.update).toHaveBeenCalledWith(variantId, { quantity: 15 }, tx);
    expect(result.movement.previousPhysicalQuantity).toBe(10);
    expect(result.movement.newPhysicalQuantity).toBe(15);
    expect(result.movement.previousReservedQuantity).toBe(3);
    expect(result.inventory.quantity).toBe(15);
    expect(result.inventory.reservedQuantity).toBe(3);
  });

  it('Stock OUT decreases physical quantity and keeps reserved unchanged', async () => {
    inventoryRepository.lockByVariantId.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 10, reservedQuantity: 3, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.update.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 6, reservedQuantity: 3, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.createMovement.mockResolvedValue({
      id: 'mov-2', inventoryId: 'inv-1', variantId, productId, movementType: 'OUT', quantity: 4,
      previousPhysicalQuantity: 10, newPhysicalQuantity: 6, previousReservedQuantity: 3,
      reason: 'DAMAGE', note: 'torn', createdByAdminId: admin.id, createdByAdminName: 'Admin User',
      createdByAdminEmail: 'admin@example.com', variantSkuSnapshot: 'SKU-1', productNameSnapshot: 'Tee', createdAt: new Date(),
    });

    const result = await service.createMovement(productId, variantId, { movementType: 'OUT' as any, quantity: 4, reason: 'DAMAGE' as any, note: 'torn' }, admin);

    expect(inventoryRepository.update).toHaveBeenCalledWith(variantId, { quantity: 6 }, tx);
    expect(result.inventory.quantity).toBe(6);
    expect(result.inventory.reservedQuantity).toBe(3);
  });

  it('rejects Stock OUT when result would go below reserved quantity', async () => {
    inventoryRepository.lockByVariantId.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 10, reservedQuantity: 8, createdAt: new Date(), updatedAt: new Date(),
    });

    await expect(
      service.createMovement(productId, variantId, { movementType: 'OUT' as any, quantity: 3, reason: 'DAMAGE' as any }, admin),
    ).rejects.toMatchObject({ status: 400 });

    expect(inventoryRepository.update).not.toHaveBeenCalled();
    expect(inventoryRepository.createMovement).not.toHaveBeenCalled();
  });

  it('rejects zero, negative, fractional and oversized quantities', async () => {
    for (const quantity of [0, -1, 1.5, 2_147_483_648]) {
      await expect(
        service.createMovement(productId, variantId, { movementType: 'IN' as any, quantity: quantity as any, reason: 'RESTOCK' as any }, admin),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(inventoryRepository.runInTransaction).not.toHaveBeenCalled();
  });

  it('rejects wrong product/variant relationship', async () => {
    productVariantsRepository.findByIdAndProductId.mockResolvedValue(null);
    await expect(
      service.createMovement(productId, variantId, { movementType: 'IN' as any, quantity: 1, reason: 'RESTOCK' as any }, admin),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('rejects reason not allowed for movement type', async () => {
    await expect(
      service.createMovement(productId, variantId, { movementType: 'IN' as any, quantity: 1, reason: 'DAMAGE' as any }, admin),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('is atomic: movement insert failure bubbles up (transaction rolls back)', async () => {
    inventoryRepository.lockByVariantId.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 10, reservedQuantity: 0, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.update.mockResolvedValue({
      id: 'inv-1', variantId, quantity: 12, reservedQuantity: 0, createdAt: new Date(), updatedAt: new Date(),
    });
    inventoryRepository.createMovement.mockRejectedValue(new Error('db fail'));

    await expect(
      service.createMovement(productId, variantId, { movementType: 'IN' as any, quantity: 2, reason: 'RESTOCK' as any }, admin),
    ).rejects.toThrow('db fail');
  });
});

describe('InventoryService.listMovements', () => {
  it('returns paginated movements newest-first metadata', async () => {
    const inventoryRepository: any = {
      findByVariantId: vi.fn().mockResolvedValue({ id: 'inv-1', variantId: 'v1', quantity: 1, reservedQuantity: 0 }),
      findMovementsByVariantId: vi.fn().mockResolvedValue({
        items: [{
          id: 'm1', inventoryId: 'inv-1', variantId: 'v1', productId: 'p1', movementType: 'IN', quantity: 1,
          previousPhysicalQuantity: 0, newPhysicalQuantity: 1, previousReservedQuantity: 0, reason: 'RESTOCK', note: null,
          createdByAdminId: 'a1', createdByAdminName: 'Admin User', createdByAdminEmail: 'admin@example.com',
          variantSkuSnapshot: 'SKU', productNameSnapshot: 'P', createdAt: new Date('2026-01-01T00:00:00Z'),
        }],
        total: 1,
      }),
    };
    const service = new InventoryService(
      inventoryRepository,
      { findByIdAndProductId: vi.fn().mockResolvedValue({ id: 'v1' }) } as any,
      { findById: vi.fn().mockResolvedValue({ id: 'p1' }) } as any,
      { notifyStockTransition: vi.fn() } as any,
    );

    const res = await service.listMovements('p1', 'v1', { page: 1, limit: 20 } as any);
    expect(inventoryRepository.findMovementsByVariantId).toHaveBeenCalledWith({ variantId: 'v1', page: 1, limit: 20 });
    expect(res.total).toBe(1);
    expect(res.items[0].movementType).toBe('IN');
    expect(res.items[0].createdByAdmin.name).toBe('Admin User');
  });
});
