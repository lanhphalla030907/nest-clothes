import { Test, type TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '../generated/prisma/client.js';
import { PosService } from './pos.service.js';
import { PosRepository, type PosVariantRow } from './repositories/pos.repository.js';

const buildRow = (): PosVariantRow =>
  ({
    id: 'variant-1',
    sku: 'SKU-1',
    price: new Prisma.Decimal('10.00'),
    isActive: true,
    inventory: { quantity: 4, reservedQuantity: 1 },
    product: {
      id: 'product-1',
      name: 'Tee',
      slug: 'tee',
      status: 'ACTIVE',
      isActive: true,
      images: [{ imageUrl: 'https://cdn.example.test/tee.jpg' }],
    },
    options: [],
  }) as unknown as PosVariantRow;

describe('PosService', () => {
  let service: PosService;
  let findVariantsPage: ReturnType<typeof vi.fn>;
  let findProductsVariantsPage: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    findVariantsPage = vi.fn();
    findProductsVariantsPage = vi.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PosService,
        {
          provide: PosRepository,
          useValue: { findVariantsPage, findProductsVariantsPage },
        },
      ],
    }).compile();

    service = module.get(PosService);
  });

  it('passes the search term and pagination to the repository', async () => {
    findVariantsPage.mockResolvedValue({ items: [], total: 0 });

    await service.findVariants({ query: 'SKU-1', page: 2, limit: 25 });

    expect(findVariantsPage).toHaveBeenCalledWith({
      query: 'SKU-1',
      page: 2,
      limit: 25,
    });
  });

  it('defaults to the first page of ten when pagination is absent', async () => {
    findVariantsPage.mockResolvedValue({ items: [], total: 0 });

    await service.findVariants({});

    expect(findVariantsPage).toHaveBeenCalledWith({
      query: undefined,
      page: 1,
      limit: 10,
    });
  });

  it('maps repository rows to the response DTO', async () => {
    findVariantsPage.mockResolvedValue({ items: [buildRow()], total: 11 });

    const response = await service.findVariants({ page: 2, limit: 10 });

    expect(response.items).toHaveLength(1);
    expect(response.items[0]).toMatchObject({
      productName: 'Tee',
      sku: 'SKU-1',
      price: '10.00',
      available: 3,
    });
    expect(response.pagination).toEqual({
      page: 2,
      limit: 10,
      total: 11,
      totalPages: 2,
    });
  });

  it('paginates by product when groupBy is product', async () => {
    findProductsVariantsPage.mockResolvedValue({ items: [buildRow()], total: 16 });

    const response = await service.findVariants({
      page: 1,
      limit: 15,
      groupBy: 'product',
    });

    expect(findProductsVariantsPage).toHaveBeenCalledWith({
      query: undefined,
      categoryId: undefined,
      page: 1,
      limit: 15,
    });
    expect(response.pagination).toEqual({
      page: 1,
      limit: 15,
      total: 16,
      totalPages: 2,
    });
  });
});
