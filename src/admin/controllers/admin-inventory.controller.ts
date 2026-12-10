import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { CurrentUser } from '../../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import type { AuthenticatedUser } from '../../auth/types/authenticated-user.js';
import { BulkInventoryDto } from '../../inventory/dto/bulk-inventory.dto.js';
import { CreateInventoryDto } from '../../inventory/dto/create-inventory.dto.js';
import { InventoryResponseDto } from '../../inventory/dto/inventory-response.dto.js';
import { UpdateInventoryDto } from '../../inventory/dto/update-inventory.dto.js';
import { CreateInventoryMovementDto } from '../../inventory/dto/create-inventory-movement.dto.js';
import { InventoryMovementQueryDto } from '../../inventory/dto/inventory-movement-query.dto.js';
import {
  InventoryMovementListResponseDto,
  InventoryMovementResultDto,
} from '../../inventory/dto/inventory-movement-response.dto.js';
import { InventoryService } from '../../inventory/inventory.service.js';

@Controller('admin/products')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminInventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get(':productId/variants/:variantId/inventory')
  findOne(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<InventoryResponseDto> {
    return this.inventoryService.findOne(productId, variantId);
  }

  @Post(':productId/variants/:variantId/inventory')
  create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: CreateInventoryDto,
  ): Promise<InventoryResponseDto> {
    return this.inventoryService.create(productId, variantId, dto);
  }

  @Patch(':productId/variants/:variantId/inventory')
  update(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: UpdateInventoryDto,
  ): Promise<InventoryResponseDto> {
    return this.inventoryService.update(productId, variantId, dto);
  }

  @Patch(':productId/inventory/bulk')
  bulkUpdate(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: BulkInventoryDto,
  ): Promise<InventoryResponseDto[]> {
    return this.inventoryService.bulkUpdate(productId, dto);
  }

  @Post(':productId/variants/:variantId/inventory/movements')
  createMovement(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() dto: CreateInventoryMovementDto,
    @CurrentUser() adminUser: AuthenticatedUser,
  ): Promise<InventoryMovementResultDto> {
    return this.inventoryService.createMovement(productId, variantId, dto, adminUser);
  }

  @Get(':productId/variants/:variantId/inventory/movements')
  listMovements(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Query() query: InventoryMovementQueryDto,
  ): Promise<InventoryMovementListResponseDto> {
    return this.inventoryService.listMovements(productId, variantId, query);
  }
}
