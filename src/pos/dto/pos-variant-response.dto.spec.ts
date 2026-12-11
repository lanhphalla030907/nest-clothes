import { describe, expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import type { PosVariantRow } from '../repositories/pos.repository.js';
import {
  PosVariantItemDto,
  PosVariantsResponseDto,
} from './pos-variant-response.dto.js';

const buildRow = (
  overrides: Record<string, unknown> = {},
): PosVariantRow =>
  ({
    id: 'variant-1',
    sku: 'TSHIRT-BLK-M',
    price: new Prisma.Decimal('19.9'),
    isActive: true,
    inventory: { quantity: 8, reservedQuantity: 3 },
    product: {
      id: 'product-1',
      name: 'Oversized T-Shirt',
      slug: 'oversized-t-shirt',
      status: 'ACTIVE',
      isActive: true,
      images: [{ imageUrl: 'https://cdn.example.test/tee.jpg' }],
    },
    options: [
      { optionName: 'Color', optionValue: 'Black' },
      { optionName: 'Size', optionValue: 'M' },
    ],
    ...overrides,
  }) as unknown as PosVariantRow;

describe('PosVariantItemDto', () => {
  it('maps product, variant, image, options and money', () => {
    const dto = PosVariantItemDto.fromEntity(buildRow());

    expect(dto.productId).toBe('product-1');
    expect(dto.productName).toBe('Oversized T-Shirt');
    expect(dto.productSlug).toBe('oversized-t-shirt');
    expect(dto.productImage).toBe('https://cdn.example.test/tee.jpg');
    expect(dto.productStatus).toBe('ACTIVE');
    expect(dto.productIsActive).toBe(true);
    expect(dto.variantId).toBe('variant-1');
    expect(dto.sku).toBe('TSHIRT-BLK-M');
    expect(dto.variantIsActive).toBe(true);
    expect(dto.price).toBe('19.90');
    expect(dto.options).toEqual([
      { optionName: 'Color', optionValue: 'Black' },
      { optionName: 'Size', optionValue: 'M' },
    ]);
    expect(dto.optionLabels).toEqual(['Color: Black', 'Size: M']);
  });

  it('calculates available as physical quantity minus reserved', () => {
    const dto = PosVariantItemDto.fromEntity(
      buildRow({ inventory: { quantity: 8, reservedQuantity: 3 } }),
    );

    expect(dto.quantity).toBe(8);
    expect(dto.reservedQuantity).toBe(3);
    expect(dto.available).toBe(5);
  });

  it('reports available as zero rather than crashing when inventory is absent', () => {
    const dto = PosVariantItemDto.fromEntity(buildRow({ inventory: null }));

    expect(dto.quantity).toBe(0);
    expect(dto.reservedQuantity).toBe(0);
    expect(dto.available).toBe(0);
  });

  it('returns a null image when the product has none', () => {
    const row = buildRow();
    (row.product as { images: unknown[] }).images = [];

    expect(PosVariantItemDto.fromEntity(row).productImage).toBeNull();
  });
});

describe('PosVariantsResponseDto', () => {
  it('maps the page and reports pagination against the full total', () => {
    const response = PosVariantsResponseDto.fromResult(
      { items: [buildRow()], total: 21 },
      2,
      10,
    );

    expect(response.items).toHaveLength(1);
    expect(response.pagination).toEqual({
      page: 2,
      limit: 10,
      total: 21,
      totalPages: 3,
    });
  });

  it('reports zero pages for an empty result', () => {
    const response = PosVariantsResponseDto.fromResult(
      { items: [], total: 0 },
      1,
      10,
    );

    expect(response.pagination.totalPages).toBe(0);
  });
});
