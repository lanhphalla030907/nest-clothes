import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { CreatePosSaleDto } from './dto/create-pos-sale.dto.js';
import { PosSaleService, type PosSaleReceipt } from './pos-sale.service.js';

interface AuthenticatedRequest {
  user: AuthenticatedUser;
}

@Controller('pos')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN, Role.CASHIER)
export class PosSalesController {
  constructor(private readonly posSaleService: PosSaleService) {}

  @Post('sales')
  createSale(
    @Body() dto: CreatePosSaleDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<PosSaleReceipt> {
    return this.posSaleService.createSale(dto, req.user);
  }
}
