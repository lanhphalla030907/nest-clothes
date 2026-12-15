import { Module } from '@nestjs/common';
import { EmailVerificationTokenRepository } from '../auth/email-verification/email-verification-token.repository.js';
import { PasswordModule } from '../auth/password/password.module.js';
import { EmailModule } from '../email/email.module.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { UsersRepository } from './repositories/users.repository.js';
import { UserIdentityRepository } from './repositories/user-identity.repository.js';
import { RefreshSessionRepository } from '../auth/refresh/refresh-session.repository.js';

/**
 * Owns the user aggregate and the registration endpoint.
 *
 * Imports `PasswordModule` and `EmailModule` only — deliberately **not** `AuthModule`
 * and **not** `JwtAuthModule`, and that is the edge worth noting. The guards live in
 * `JwtAuthModule`, which depends on `UsersRepository` from here to re-read the
 * authenticated user; importing it back would close a module cycle. The
 * administrative route that needs those guards therefore lives in `AdminModule`, which
 * sits above both.
 *
 * `UsersService` is exported as well as the repository, so the admin read reuses the same
 * safe DTO mapping rather than serialising a user row a second way.
 */
@Module({
  imports: [PasswordModule, EmailModule],
  controllers: [UsersController],
  providers: [
    UsersService,
    UsersRepository,
    UserIdentityRepository,
    RefreshSessionRepository,
    EmailVerificationTokenRepository,
  ],
  exports: [
    UsersRepository,
    UserIdentityRepository,
    UsersService,
    RefreshSessionRepository,
    EmailVerificationTokenRepository,
  ],
})
export class UsersModule {}
