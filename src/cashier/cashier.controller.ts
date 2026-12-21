import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Role } from '../generated/prisma/enums.js';
import { CashierService } from './cashier.service.js';
import type {
  CashierDashboardResponse,
  CashierSaleDetail,
  CashierSalesResponse,
} from './cashier.types.js';
import { CashierDashboardQueryDto } from './dto/cashier-dashboard-query.dto.js';
import { CashierSalesQueryDto } from './dto/cashier-sales-query.dto.js';

@Controller('cashier')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CASHIER, Role.ADMIN)
export class CashierController {
  constructor(private readonly cashierService: CashierService) {}

  @Get('dashboard')
  getDashboard(
    @Query() query: CashierDashboardQueryDto,
  ): Promise<CashierDashboardResponse> {
    return this.cashierService.getDashboard(query);
  }

  @Get('sales')
  listSales(
    @Query() query: CashierSalesQueryDto,
  ): Promise<CashierSalesResponse> {
    return this.cashierService.listSales(query);
  }

  @Get('sales/:orderId')
  getSale(
    @Param('orderId', ParseUUIDPipe) orderId: string,
  ): Promise<CashierSaleDetail> {
    return this.cashierService.getSale(orderId);
  }
}
