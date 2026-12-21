import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { PosRepository } from './pos.repository.js';

interface VariantQueryArgs {
  where: Record<string, unknown> & {
    OR?: Array<Record<string, unknown>>;
  };
  skip: number;
  take: number;
  orderBy: unknown;
  include: unknown;
}

const buildRepository = () => {
  const productVariant = {
    count: vi.fn(),
    findMany: vi.fn(),
  };
  const product = {
    count: vi.fn(),
    findMany: vi.fn(),
  };
  const prisma = { productVariant, product } as unknown as PrismaService;

  return {
    repository: new PosRepository(prisma),
    productVariant,
    product,
  };
};

describe('PosRepository', () => {
  it('searches product name, product slug and SKU with one term', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(0);
    productVariant.findMany.mockResolvedValue([]);

    await repository.findVariantsPage({ query: '  Tee  ', page: 1, limit: 10 });

    const args = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(args.where.OR).toEqual([
      { sku: { contains: 'Tee', mode: 'insensitive' } },
      { product: { name: { contains: 'Tee', mode: 'insensitive' } } },
      { product: { slug: { contains: 'Tee', mode: 'insensitive' } } },
    ]);
  });

  it('treats a whitespace-only query as no search', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(0);
    productVariant.findMany.mockResolvedValue([]);

    await repository.findVariantsPage({ query: '   ', page: 1, limit: 10 });

    const args = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(args.where.OR).toBeUndefined();
  });

  it('only queries ACTIVE, active, positively priced variants with stock', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(0);
    productVariant.findMany.mockResolvedValue([]);

    await repository.findVariantsPage({ page: 1, limit: 10 });

    const args = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(args.where).toMatchObject({
      isActive: true,
      price: { gt: 0 },
      inventory: { isNot: null },
      product: { isActive: true, status: 'ACTIVE' },
    });
  });

  it('applies the same where clause to the page and the total', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(42);
    productVariant.findMany.mockResolvedValue([]);

    const result = await repository.findVariantsPage({
      query: 'SKU-1',
      page: 3,
      limit: 5,
    });

    const countArgs = productVariant.count.mock.calls[0]?.[0] as VariantQueryArgs;
    const findArgs = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(countArgs.where).toBe(findArgs.where);
    expect(result.total).toBe(42);
  });

  it('derives the offset from the one-based page and caps the page size at the caller', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(0);
    productVariant.findMany.mockResolvedValue([]);

    await repository.findVariantsPage({ page: 3, limit: 10 });

    const args = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(args.skip).toBe(20);
    expect(args.take).toBe(10);
  });

  it('orders by product name, then SKU, then id for a deterministic page', async () => {
    const { repository, productVariant } = buildRepository();
    productVariant.count.mockResolvedValue(0);
    productVariant.findMany.mockResolvedValue([]);

    await repository.findVariantsPage({ page: 1, limit: 10 });

    const args = productVariant.findMany.mock.calls[0]?.[0] as VariantQueryArgs;
    expect(args.orderBy).toEqual([
      { product: { name: 'asc' } },
      { sku: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('paginates distinct eligible products and fetches all matching variants per page', async () => {
    const { repository, product, productVariant } = buildRepository();
    product.count.mockResolvedValue(18);
    product.findMany.mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }]);
    productVariant.findMany.mockResolvedValue([{ id: 'v-1' }, { id: 'v-2' }, { id: 'v-3' }]);

    const result = await repository.findProductsVariantsPage({
      page: 2,
      limit: 15,
      categoryId: 'cat-1',
    });

    expect(product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 15,
        take: 15,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    );
    expect(productVariant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          productId: { in: ['p-1', 'p-2'] },
        }),
      }),
    );
    expect(result).toEqual({
      items: [{ id: 'v-1' }, { id: 'v-2' }, { id: 'v-3' }],
      total: 18,
    });
  });
});
