import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { Role } from '../../generated/prisma/enums.js';
import { DeliveryService } from '../../delivery/delivery.service.js';
import { AdminCodCollectionsQueryDto } from '../../delivery/dto/admin-cod-collections-query.dto.js';


@Controller('admin/cod-collections')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminCodCollectionsController {
  constructor(private readonly deliveryService: DeliveryService) {}


  @Get()
  findAll(@Query() query: AdminCodCollectionsQueryDto) {
    return this.deliveryService.getCodCollectionsForAdmin(query);
  }


  @Get('summary')
  summary(@Query() query: AdminCodCollectionsQueryDto) {
    return this.deliveryService.getCodCollectionsSummaryForAdmin(query);
  }


  @Get(':id')
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.deliveryService.getCodCollectionForAdminById(id);
  }
}
