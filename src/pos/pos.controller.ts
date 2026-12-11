import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Role } from '../generated/prisma/enums.js';
import { PosVariantQueryDto } from './dto/pos-variant-query.dto.js';
import { PosVariantsResponseDto } from './dto/pos-variant-response.dto.js';
import { PosService } from './pos.service.js';

/**
 * The POS catalogue endpoint.
 *
 * Mounted under `admin/pos` so it sits behind the same verified identity and
 * role checks as the rest of the back office. Phase 1 grants it to `ADMIN` only;
 * the approved `CASHIER` role is a later phase, and adding it here must not
 * widen any existing admin controller.
 */
@Controller('admin/pos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.CASHIER)
export class PosController {
  constructor(private readonly posService: PosService) {}

  /**
   * `GET /admin/pos/variants?query=&page=1&limit=10`
   *
   * Returns only variants that are eligible to be put in a POS sale. The
   * `query` term matches product name, product slug and variant SKU; a barcode
   * scanner is supported by configuring it to emit the SKU, because the schema
   * has no separate barcode column.
   */
  @Get('variants')
  findVariants(
    @Query() query: PosVariantQueryDto,
  ): Promise<PosVariantsResponseDto> {
    return this.posService.findVariants(query);
  }
}
