import { Module } from '@nestjs/common';
import { AddressesModule } from '../addresses/addresses.module.js';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { CartModule } from '../cart/cart.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OrderModule } from '../orders/order.module.js';
import { CodAreasModule } from '../cod-areas/cod-areas.module.js';
import { ShippingProvidersModule } from '../shipping-providers/shipping-providers.module.js';
import { UsersModule } from '../users/users.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { StoreSettingsModule } from '../store-settings/store-settings.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutQuotesRepository } from './repositories/checkout-quotes.repository.js';

@Module({
  imports: [
    JwtAuthModule,
    UsersModule,
    CartModule,
    InventoryModule,
    OrderModule,
    AddressesModule,
    ShippingProvidersModule,
    CodAreasModule,
    LocationsModule,
    PromotionsModule,
    NotificationsModule,
    StoreSettingsModule,
  ],
  controllers: [CheckoutController],
  providers: [CheckoutService, CheckoutQuotesRepository],
})
export class CheckoutModule {}
