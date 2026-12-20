import { Module } from '@nestjs/common';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { CategoriesModule } from '../categories/categories.module.js';
import { CollectionsModule } from '../collections/collections.module.js';
import { CodAreasModule } from '../cod-areas/cod-areas.module.js';
import { DeliveryModule } from '../delivery/delivery.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { OrderModule } from '../orders/order.module.js';
import { PostersModule } from '../posters/posters.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ProductImagesModule } from '../product-images/product-images.module.js';
import { ProductsModule } from '../products/products.module.js';
import { ProductVariantsModule } from '../product-variants/product-variants.module.js';
import { ProductOptionsModule } from '../product-options/product-options.module.js';
import { ShippingProvidersModule } from '../shipping-providers/shipping-providers.module.js';
import { UsersModule } from '../users/users.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { VariantOptionsModule } from '../variant-options/variant-options.module.js';
import { AdminController } from './admin.controller.js';
import { AdminCategoriesController } from './controllers/admin-categories.controller.js';
import { AdminCollectionsController } from './controllers/admin-collections.controller.js';
import { AdminCodAreasController } from './controllers/admin-cod-areas.controller.js';
import { AdminCodCollectionsController } from './controllers/admin-cod-collections.controller.js';
import { AdminCodReconciliationController } from './controllers/admin-cod-reconciliation.controller.js';
import { AdminCodEligibilityController } from './controllers/admin-cod-eligibility.controller.js';
import {
  AdminInventoryController,
} from './controllers/admin-inventory.controller.js';
import { AdminOrdersController } from './controllers/admin-orders.controller.js';
import { AdminPostersController } from './controllers/admin-posters.controller.js';
import { AdminProductImagesController } from './controllers/admin-product-images.controller.js';
import { AdminProductVariantsController } from './controllers/admin-product-variants.controller.js';
import { AdminProductOptionsController } from './controllers/admin-product-options.controller.js';
import { AdminProductsController } from './controllers/admin-products.controller.js';
import { AdminShippingProvidersController } from './controllers/admin-shipping-providers.controller.js';
import { AdminStockAlertsController } from './controllers/admin-stock-alerts.controller.js';
import { AdminVariantOptionsController } from './controllers/admin-variant-options.controller.js';
import { NextDropAdminController } from './controllers/admin-next-drops.controller.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { AdminPromotionsController } from './controllers/admin-promotions.controller.js';
import { FinanceModule } from '../finance/finance.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { NextDropModule } from '../next-drops/next-drops.module.js';
import { StoreSettingsModule } from '../store-settings/store-settings.module.js';
import { AdminStoreSettingsController } from './controllers/admin-store-settings.controller.js';

@Module({
  imports: [
    PrismaModule,
    JwtAuthModule,
    UsersModule,
    CategoriesModule,
    CollectionsModule,
    CodAreasModule,
    DeliveryModule,
    ProductsModule,
    ProductImagesModule,
    ProductVariantsModule,
    ProductOptionsModule,
    PostersModule,
    VariantOptionsModule,
    InventoryModule,
    OrderModule,
    ShippingProvidersModule,
    LocationsModule,
    PromotionsModule,
    FinanceModule,
    CustomersModule,
    NextDropModule,
    StoreSettingsModule,
  ],
  controllers: [
    AdminController,
    AdminCategoriesController,
    AdminCollectionsController,
    AdminCodAreasController,
    AdminCodCollectionsController,
    AdminCodReconciliationController,
    AdminCodEligibilityController,
    AdminProductsController,
    AdminProductImagesController,
    AdminProductVariantsController,
    AdminProductOptionsController,
    AdminVariantOptionsController,
    AdminInventoryController,
      AdminOrdersController,
    AdminPostersController,
    AdminShippingProvidersController,
    AdminStockAlertsController,
    AdminPromotionsController,
    NextDropAdminController,
    AdminStoreSettingsController,
  ],
})
export class AdminModule {}
