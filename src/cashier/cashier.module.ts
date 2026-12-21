import { Module } from '@nestjs/common';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { CashierController } from './cashier.controller.js';
import { CashierRepository } from './cashier.repository.js';
import { CashierService } from './cashier.service.js';

@Module({
  imports: [JwtAuthModule],
  controllers: [CashierController],
  providers: [CashierService, CashierRepository],
})
export class CashierModule {}
