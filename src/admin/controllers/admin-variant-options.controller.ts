import {
  Controller,
  Delete,
  GoneException,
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
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { VariantOptionResponseDto } from '../../variant-options/dto/variant-option-response.dto.js';
import { VariantOptionsService } from '../../variant-options/variant-options.service.js';


@Controller('admin/products/:productId/variants/:variantId/options')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminVariantOptionsController {
  constructor(private readonly variantOptionsService: VariantOptionsService) {}

  @Get()
  findAll(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<VariantOptionResponseDto[]> {
    return this.variantOptionsService.findAllByVariantId(productId, variantId);
  }

  @Get(':optionId')
  findOne(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Param('optionId', ParseUUIDPipe) optionId: string,
  ): Promise<VariantOptionResponseDto> {
    return this.variantOptionsService.findOne(productId, variantId, optionId);
  }

  @Post()
  create(): never {
    throw new GoneException(
      'Variant options are managed as product-level options. Use the product option matrix.',
    );
  }

  @Patch(':optionId')
  update(): never {
    throw new GoneException(
      'Variant options are managed as product-level options. Use the product option matrix.',
    );
  }

  @Delete(':optionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(): never {
    throw new GoneException(
      'Variant options are managed as product-level options. Use the product option matrix.',
    );
  }
}