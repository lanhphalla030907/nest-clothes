import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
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
import { AdminOrderListQueryDto } from '../../orders/dto/admin-order-list-query.dto.js';
import { AdminOrderListResponseDto } from '../../orders/dto/admin-order-list-response.dto.js';
import { AdminOrderDetailResponseDto } from '../../orders/dto/admin-order-detail-response.dto.js';
import { OrderService } from '../../orders/order.service.js';

@Controller('admin/orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminOrdersController {
  constructor(private readonly orderService: OrderService) {}

 
  @Get()
  findAll(
    @Query() query: AdminOrderListQueryDto,
  ): Promise<AdminOrderListResponseDto> {
    return this.orderService.listOrdersForAdmin(query);
  }

  
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminOrderDetailResponseDto> {
    return this.orderService.cancelOrderForAdmin(id);
  }

 
  @Post(':id/confirm-cod')
  @HttpCode(HttpStatus.OK)
  confirmCod(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminOrderDetailResponseDto> {
    return this.orderService.confirmCodOrderForAdmin(id);
  }

 
  @Post(':id/ship')
  @HttpCode(HttpStatus.OK)
  ship(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() adminUser: AuthenticatedUser,
  ): Promise<AdminOrderDetailResponseDto> {
    return this.orderService.shipOrderForAdmin(id, adminUser);
  }

  
  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminOrderDetailResponseDto> {
    return this.orderService.getOrderForAdmin(id);
  }
}
