import { Module } from '@nestjs/common';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { ProductVariantsModule } from '../product-variants/product-variants.module.js';
import { UsersModule } from '../users/users.module.js';
import { CartController } from './cart.controller.js';
import { CartService } from './cart.service.js';
import { CartRepository } from './repositories/cart.repository.js';
@Module({
  imports: [JwtAuthModule, UsersModule, ProductVariantsModule, InventoryModule],
  controllers: [CartController],
  providers: [CartService, CartRepository],
  exports: [CartRepository],
})
export class CartModule {}
