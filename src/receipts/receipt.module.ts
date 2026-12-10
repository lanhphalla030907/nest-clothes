import { Module } from '@nestjs/common';
import { ReceiptDataService } from './receipt-data.service.js';
import { ReceiptController } from './receipt.controller.js';
import { AdminReceiptController } from './receipt.controller.js';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { OrderModule } from '../orders/order.module.js';
import { UsersModule } from '../users/users.module.js';


@Module({
  imports: [JwtAuthModule, OrderModule, UsersModule],
  providers: [ReceiptDataService],
  controllers: [ReceiptController, AdminReceiptController],
})
export class ReceiptModule {}
