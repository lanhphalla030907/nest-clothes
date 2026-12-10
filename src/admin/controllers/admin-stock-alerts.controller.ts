import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { StockAlertsQueryDto } from '../../inventory/dto/stock-alerts-query.dto.js';
import { StockAlertsResponseDto } from '../../inventory/dto/stock-alerts-response.dto.js';
import { InventoryAnalyticsQueryDto } from '../../inventory/dto/inventory-analytics-query.dto.js';
import { InventoryAnalyticsResponseDto } from '../../inventory/dto/inventory-analytics-response.dto.js';
import { InventoryService } from '../../inventory/inventory.service.js';


@Controller('admin/inventory')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminStockAlertsController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Get('stock-alerts')
  findStockAlerts(
    @Query() query: StockAlertsQueryDto,
  ): Promise<StockAlertsResponseDto> {
    return this.inventoryService.findStockAlerts(query);
  }

  @Get('analytics')
  getMovementAnalytics(
    @Query() query: InventoryAnalyticsQueryDto,
  ): Promise<InventoryAnalyticsResponseDto> {
    return this.inventoryService.getMovementAnalytics(query);
  }
}
