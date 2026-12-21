import { Module } from '@nestjs/common';
import { AddressesModule } from './addresses/addresses.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuthModule } from './auth/auth.module.js';
import { CartModule } from './cart/cart.module.js';
import { CheckoutModule } from './checkout/checkout.module.js';
import { CategoriesModule } from './categories/categories.module.js';
import { CodAreasModule } from './cod-areas/cod-areas.module.js';
import { CloudinaryModule } from './cloudinary/cloudinary.module.js';
import { DeliveryModule } from './delivery/delivery.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProductAttributesModule } from './product-attributes/product-attributes.module.js';
import { ProductImagesModule } from './product-images/product-images.module.js';
import { ProductsModule } from './products/products.module.js';
import { ProductVariantsModule } from './product-variants/product-variants.module.js';
import { PromotionsModule } from './promotions/promotions.module.js';
import { ShippingProvidersModule } from './shipping-providers/shipping-providers.module.js';
import { UsersModule } from './users/users.module.js';
import { VariantOptionsModule } from './variant-options/variant-options.module.js';
import { WishlistModule } from './wishlist/wishlist.module.js';
import { OrderModule } from './orders/order.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PosModule } from './pos/pos.module.js';
import { CashierModule } from './cashier/cashier.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PostersModule } from './posters/posters.module.js';
import { ReceiptModule } from './receipts/receipt.module.js';
import { LocationsModule } from './locations/locations.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { StoreSettingsModule } from './store-settings/store-settings.module.js';
import { FeedbackModule } from './feedback/feedback.module.js';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { createThrottlerOptions } from './common/rate-limit/rate-limit.config.js';
import { LomorThrottlerGuard } from './common/rate-limit/lomor-throttler.guard.js';
import { CspReportController } from './common/csp-report/csp-report.controller.js';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot(createThrottlerOptions()),
    CloudinaryModule,
    PrismaModule,
    AuthModule,
    UsersModule,
    AdminModule,
    CategoriesModule,
    CodAreasModule,
    LocationsModule,
    CollectionsModule,
    StoreSettingsModule,
    FeedbackModule,
    NotificationsModule,
    ProductsModule,
    ProductImagesModule,
    ProductVariantsModule,
    VariantOptionsModule,
    ProductAttributesModule,
    InventoryModule,
    ShippingProvidersModule,
    PromotionsModule,
    PostersModule,
    CartModule,
    WishlistModule,
    AddressesModule,
    OrderModule,
    DeliveryModule,
    CheckoutModule,
    PaymentsModule,
    PosModule,
    CashierModule,
    ReceiptModule,
  ],
  controllers: [AppController, CspReportController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: LomorThrottlerGuard,
    },
  ],
})
export class AppModule {}
