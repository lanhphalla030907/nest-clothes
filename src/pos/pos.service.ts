import { Injectable } from '@nestjs/common';
import {
  DEFAULT_POS_VARIANT_LIMIT,
  DEFAULT_POS_VARIANT_PAGE,
  type PosVariantQueryDto,
} from './dto/pos-variant-query.dto.js';
import { PosVariantsResponseDto } from './dto/pos-variant-response.dto.js';
import { PosRepository } from './repositories/pos.repository.js';

/**
 * Catalogue reads for the Point of Sale.
 *
 * This service intentionally does not price, reserve or write anything: it
 * answers "what can the cashier sell, and what is on hand?" and leaves the sale
 * transaction to the POS sale service that a later phase introduces. The price
 * it returns is the stored variant price, but a future sale must still resolve
 * prices server-side from the database — a client-supplied amount is never an
 * input to a sale.
 *
 * The controller's DTO applies the defaults when validation runs; the fallbacks
 * here keep the service correct when called directly (for example from a future
 * job or a unit test) with a partial query object.
 */
@Injectable()
export class PosService {
  constructor(private readonly posRepository: PosRepository) {}

  async findVariants(
    query: PosVariantQueryDto,
  ): Promise<PosVariantsResponseDto> {
    const page = query.page ?? DEFAULT_POS_VARIANT_PAGE;
    const limit = query.limit ?? DEFAULT_POS_VARIANT_LIMIT;

    const result =
      query.groupBy === 'product'
        ? await this.posRepository.findProductsVariantsPage({
            query: query.query,
            categoryId: query.categoryId,
            page,
            limit,
          })
        : await this.posRepository.findVariantsPage({
            query: query.query,
            categoryId: query.categoryId,
            page,
            limit,
          });

    return PosVariantsResponseDto.fromResult(result, page, limit);
  }
}
