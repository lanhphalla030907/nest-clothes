import { Module } from '@nestjs/common';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { OrderModule } from '../orders/order.module.js';
import { OrderNumberGenerator } from '../orders/order-number.generator.js';
import { StoreSettingsModule } from '../store-settings/store-settings.module.js';
import { PosController } from './pos.controller.js';
import { PosSalesController } from './pos-sales.controller.js';
import { PosSaleService } from './pos-sale.service.js';
import { PosService } from './pos.service.js';
import { PosRepository } from './repositories/pos.repository.js';

/**
 * The Point of Sale module.
 *
 * Phase 1 is read-only: it owns the catalogue projection the cashier screen
 * searches, and nothing else. Keeping it a separate module means the future
 * sale transaction can grow here without touching checkout, orders, payments,
 * shipping or inventory write logic.
 *
 * `JwtAuthModule` is imported directly for the guards on the route. It is
 * deliberately not `@Global` in this codebase, and Nest exports are not
 * transitive, so the guards' dependencies are only resolvable here through this
 * explicit import.
 *
 * `PrismaService` arrives without an import because `PrismaModule` is
 * `@Global`.
 */
@Module({
  imports: [JwtAuthModule, OrderModule, StoreSettingsModule],
  controllers: [PosController, PosSalesController],
  providers: [PosService, PosRepository, PosSaleService, OrderNumberGenerator],
})
export class PosModule {}
