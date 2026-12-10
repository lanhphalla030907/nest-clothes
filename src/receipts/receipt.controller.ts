import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { Role } from '../generated/prisma/enums.js';
import type { Response as ExpressResponse } from 'express';
import { ReceiptDataService } from './receipt-data.service.js';
import { renderReceiptToStream } from './receipt-pdf.service.js';
import { sanitizeFilename } from './receipt-filename.js';


@Controller('orders')
@UseGuards(JwtAuthGuard)
export class ReceiptController {
  constructor(private readonly receiptData: ReceiptDataService) {}

 
  @Get(':id/receipt')
  async getReceiptForCustomer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    const data = await this.receiptData.getReceiptDataForCustomer(user.id, id);

    const filename = sanitizeFilename(data.orderNumber);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}.pdf"`,
    });

    renderReceiptToStream(data, res);
  }
}


@Controller('admin/orders')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminReceiptController {
  constructor(private readonly receiptData: ReceiptDataService) {}

  @Get(':id/receipt')
  async getReceiptForAdmin(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: ExpressResponse,
  ): Promise<void> {
    const data = await this.receiptData.getReceiptDataForAdmin(id);

    const filename = sanitizeFilename(data.orderNumber);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}.pdf"`,
    });

    renderReceiptToStream(data, res);
  }
}
