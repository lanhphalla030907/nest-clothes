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
import { AdminCustomerListQueryDto } from './dto/admin-customer-list-query.dto.js';
import { AdminCustomerListResponseDto } from './dto/admin-customer-list-response.dto.js';
import { AdminCustomerStatsResponseDto } from './dto/admin-customer-stats-response.dto.js';
import { AdminCustomerDetailResponseDto } from './dto/admin-customer-detail-response.dto.js';
import { CustomersService } from './customers.service.js';

@Controller('admin/customers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get('stats')
  stats(): Promise<AdminCustomerStatsResponseDto> {
    return this.customersService.getStats();
  }


  @Get()
  findAll(
    @Query() query: AdminCustomerListQueryDto,
  ): Promise<AdminCustomerListResponseDto> {
    return this.customersService.listCustomers(query);
  }

  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<AdminCustomerDetailResponseDto> {
    return this.customersService.getCustomer(id);
  }
}
