import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../../auth/types/authenticated-user.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { AdminProductVariantResponseDto } from '../../product-variants/dto/admin-product-variant-response.dto.js';
import { CreateProductVariantDto } from '../../product-variants/dto/create-product-variant.dto.js';
import { UpdateProductVariantDto } from '../../product-variants/dto/update-product-variant.dto.js';
import { UpdateVariantCostDto } from '../../product-variants/dto/update-variant-cost.dto.js';
import { BulkUpdateVariantCostDto } from '../../product-variants/dto/bulk-update-variant-cost.dto.js';
import { ProductVariantsService } from '../../product-variants/product-variants.service.js';

@Controller('admin/products/:productId/variants')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminProductVariantsController {
  constructor(private readonly productVariantsService: ProductVariantsService) {}

  @Get()
  findAll(
    @Param('productId', ParseUUIDPipe) productId: string,
  ): Promise<AdminProductVariantResponseDto[]> {
    return this.productVariantsService.findAllAdminByProductId(productId);
  }

  @Get(':variantId')
  findOne(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<AdminProductVariantResponseDto> {
    return this.productVariantsService.findOneAdmin(productId, variantId);
  }

  @Post()
  create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreateProductVariantDto,
  ): Promise<AdminProductVariantResponseDto> {
    return this.productVariantsService.create(productId, dto);
  }

  /** Updates the SKU, the price or the enablement flag of a variant of this product. */
  @Patch(':variantId')
  update(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpdateProductVariantDto,
  ): Promise<AdminProductVariantResponseDto> {
    return this.productVariantsService.update(productId, variantId, dto);
  }

  @Patch(':variantId/cost')
  updateCost(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpdateVariantCostDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AdminProductVariantResponseDto> {
    return this.productVariantsService.updateCost(productId, variantId, dto, user.id);
  }

 
  @Patch('cost/bulk')
  updateVariantCosts(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: BulkUpdateVariantCostDto,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AdminProductVariantResponseDto[]> {
    return this.productVariantsService.updateVariantCosts(productId, dto, user.id);
  }


  @Delete(':variantId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<void> {
    return this.productVariantsService.remove(productId, variantId);
  }
}
