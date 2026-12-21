import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PRODUCT_STATUS } from '../../products/constants/product-status.constants.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Everything the POS catalogue needs from a variant, in one query shape.
 *
 * The product, its first display image and the option pairs are included here
 * rather than fetched per row, so a page of results is one `findMany` and one
 * `count` instead of N+1 lookups. Only the columns the cashier screen renders
 * are selected; purchase cost and other internal fields never leave the
 * database through this projection.
 */
export const POS_VARIANT_INCLUDE = {
  inventory: {
    select: {
      quantity: true,
      reservedQuantity: true,
    },
  },
  product: {
    select: {
      id: true,
      name: true,
      slug: true,
      status: true,
      isActive: true,
      images: {
        // The same primary-then-sort-order rule the storefront and the stock
        // alerts table use, so a POS tile shows the same image a customer sees.
        orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }],
        take: 1,
        select: { imageUrl: true },
      },
    },
  },
  options: {
    orderBy: [{ optionName: 'asc' }],
    select: { optionName: true, optionValue: true },
  },
} satisfies Prisma.ProductVariantInclude;

export type PosVariantRow = Prisma.ProductVariantGetPayload<{
  include: typeof POS_VARIANT_INCLUDE;
}>;

export interface FindPosVariantsPageParams {
  query?: string;
  categoryId?: string;
  page: number;
  limit: number;
}

export interface PosVariantsPage {
  items: PosVariantRow[];
  total: number;
}

/**
 * Read-only persistence for the POS catalogue.
 *
 * A POS sale is still an `Order` (see the POS architecture report), so this
 * repository deliberately writes nothing. It exists to keep the eligibility
 * and search rules in one place rather than spreading them across a controller
 * and a future sale service that could disagree about what is sellable.
 *
 * ## Eligibility
 *
 * A row is returned only when it can actually be put in a sale:
 *
 * - the product is `ACTIVE` and `isActive`,
 * - the variant is `isActive`,
 * - the variant price is greater than zero (checkout refuses a zero price),
 * - an inventory row exists (checkout cannot reserve stock for a variant with
 *   no inventory row at all).
 *
 * Out-of-stock variants are **not** hidden: `available` can be zero, which is
 * information the cashier needs. The stock counters are returned so the screen
 * can explain the refusal instead of the variant silently disappearing.
 *
 * ## Search
 *
 * `query` is one case-insensitive term matched against product name, product
 * slug and variant SKU. The SKU clause is what makes a barcode scanner work:
 * the schema has no barcode column, so the scanner must emit the SKU.
 */
@Injectable()
export class PosRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findVariantsPage(
    params: FindPosVariantsPageParams,
  ): Promise<PosVariantsPage> {
    const { page, limit } = params;
    const where = this.buildWhere(params.query, params.categoryId);

    const [total, items] = await Promise.all([
      this.prisma.productVariant.count({ where }),
      this.prisma.productVariant.findMany({
        where,
        include: POS_VARIANT_INCLUDE,
        // Product name first so a page reads like the catalogue, then SKU, then
        // id as the deterministic tiebreak for rows sharing a name and SKU.
        orderBy: [
          { product: { name: 'asc' } },
          { sku: 'asc' },
          { id: 'asc' },
        ],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return { items, total };
  }

  /**
   * Paginates by distinct eligible products and returns all matching eligible
   * variants for the selected page of products so no product's variants are
   * split across pages.
   */
  async findProductsVariantsPage(
    params: FindPosVariantsPageParams,
  ): Promise<PosVariantsPage> {
    const { page, limit } = params;
    const term = params.query?.trim();

    const matchingVariantWhere: Prisma.ProductVariantWhereInput = {
      isActive: true,
      price: { gt: 0 },
      inventory: { isNot: null },
      ...(term
        ? {
            OR: [
              { sku: { contains: term, mode: 'insensitive' } },
              { product: { name: { contains: term, mode: 'insensitive' } } },
              { product: { slug: { contains: term, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const productWhere: Prisma.ProductWhereInput = {
      isActive: true,
      status: PRODUCT_STATUS.ACTIVE,
      ...(params.categoryId ? { categoryId: params.categoryId } : {}),
      variants: { some: matchingVariantWhere },
    };

    const [total, products] = await Promise.all([
      this.prisma.product.count({ where: productWhere }),
      this.prisma.product.findMany({
        where: productWhere,
        select: { id: true },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    if (products.length === 0) {
      return { items: [], total };
    }

    const items = await this.prisma.productVariant.findMany({
      where: {
        productId: { in: products.map((product) => product.id) },
        ...matchingVariantWhere,
      },
      include: POS_VARIANT_INCLUDE,
      orderBy: [
        { product: { name: 'asc' } },
        { sku: 'asc' },
        { id: 'asc' },
      ],
    });

    return { items, total };
  }

  private buildWhere(
    query: string | undefined,
    categoryId: string | undefined,
  ): Prisma.ProductVariantWhereInput {
    // Trim again here so a direct service/repository call behaves like the
    // validated HTTP path: whitespace alone is "no search", not a pattern.
    const term = query?.trim();
    const where: Prisma.ProductVariantWhereInput = {
      isActive: true,
      price: { gt: 0 },
      inventory: { isNot: null },
      product: {
        isActive: true,
        status: PRODUCT_STATUS.ACTIVE,
        ...(categoryId ? { categoryId } : {}),
      },
    };

    if (term === undefined || term.length === 0) {
      return where;
    }

    where.OR = [
      { sku: { contains: term, mode: 'insensitive' } },
      { product: { name: { contains: term, mode: 'insensitive' } } },
      { product: { slug: { contains: term, mode: 'insensitive' } } },
    ];

    return where;
  }
}
