import { forwardRef, Module } from '@nestjs/common';
import { PaymentsModule } from '../payments/payments.module.js';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { UsersModule } from '../users/users.module.js';

import { OrderNumberGenerator } from './order-number.generator.js';
import { OrderController } from './order.controller.js';
import { OrderInventoryService } from './order-inventory.service.js';
import { OrderService } from './order.service.js';
import { OrderRepository } from './repositories/order.repository.js';

@Module({
  imports: [
    JwtAuthModule,
    UsersModule,
    InventoryModule,
    NotificationsModule,
    forwardRef(() => PaymentsModule),
  ],
  controllers: [OrderController],
  providers: [
    OrderRepository,
    OrderNumberGenerator,
    OrderService,
    OrderInventoryService,
  ],
  exports: [
    OrderRepository,
    OrderService,
    OrderInventoryService,
  ],
})
export class OrderModule {}