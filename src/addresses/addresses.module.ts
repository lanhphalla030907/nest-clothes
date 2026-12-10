import { Module } from '@nestjs/common';
import { JwtAuthModule } from '../auth/jwt/jwt-auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { AddressesController } from './addresses.controller.js';
import { AddressesService } from './addresses.service.js';
import { AddressRepository } from './repositories/address.repository.js';


@Module({
  imports: [JwtAuthModule, UsersModule, LocationsModule],
  controllers: [AddressesController],
  providers: [AddressesService, AddressRepository],
  exports: [AddressesService],
})
export class AddressesModule {}
