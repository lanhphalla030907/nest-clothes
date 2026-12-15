import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ACTIVE_USER_STATUS } from '../../common/constants/user-status.constants.js';
import { normalizeEmail } from '../../common/utils/normalize-email.js';
import { EmailService } from '../../email/email.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { UsersRepository } from '../../users/repositories/users.repository.js';
import { ResendVerificationDto } from '../dto/resend-verification.dto.js';
import { VerifyEmailDto } from '../dto/verify-email.dto.js';
import {
  createEmailVerificationTokenMaterial,
  EMAIL_VERIFICATION_RESEND_MESSAGE,
  EMAIL_VERIFICATION_SUCCESS_MESSAGE,
  EMAIL_VERIFICATION_TEMPORARILY_UNAVAILABLE_MESSAGE,
  EMAIL_VERIFICATION_TOKEN_TTL_HOURS,
  hashEmailVerificationToken,
  INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE,
} from './email-verification.constants.js';
import { EmailVerificationTokenRepository } from './email-verification-token.repository.js';

export interface EmailVerificationMessage {
  message: string;
}

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly tokenRepository: EmailVerificationTokenRepository,
    private readonly emailService: EmailService,
    private readonly prisma: PrismaService,
  ) {}

  async verifyEmail(dto: VerifyEmailDto): Promise<EmailVerificationMessage> {
    const tokenHash = hashEmailVerificationToken(dto.token);
    const now = new Date();

    const token = await this.tokenRepository.findByTokenHash(tokenHash);
    if (
      !token ||
      token.usedAt !== null ||
      token.expiresAt.getTime() <= now.getTime()
    ) {
      throw new BadRequestException(INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE);
    }

    const user = await this.usersRepository.findById(token.userId);
    if (!user || user.status !== ACTIVE_USER_STATUS) {
      throw new BadRequestException(INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE);
    }

    await this.prisma.$transaction(async (tx) => {
      const consumed = await this.tokenRepository.consumeActive(
        tokenHash,
        now,
        tx,
      );
      if (!consumed) {
        throw new BadRequestException(INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE);
      }

      await this.usersRepository.markEmailVerified(
        user.id,
        user.emailVerifiedAt ?? now,
        tx,
      );

      await this.tokenRepository.invalidateOutstandingForUser(
        user.id,
        now,
        token.id,
        tx,
      );
    });

    return { message: EMAIL_VERIFICATION_SUCCESS_MESSAGE };
  }

  /**
   * Sends a fresh verification link for an active, unverified account.
   *
   * Returns an identical message whether the email is unknown, already verified,
   * or inactive so unauthenticated callers cannot enumerate accounts.
   */
  async resendVerification(
    dto: ResendVerificationDto,
  ): Promise<EmailVerificationMessage> {
    if (!this.emailService.isConfigured) {
      throw new ServiceUnavailableException(
        EMAIL_VERIFICATION_TEMPORARILY_UNAVAILABLE_MESSAGE,
      );
    }

    const email = normalizeEmail(dto.email);
    const now = new Date();
    const { rawToken, tokenHash, expiresAt } =
      createEmailVerificationTokenMaterial(now);

    const user = await this.usersRepository.findByEmail(email);

    if (
      !user ||
      user.status !== ACTIVE_USER_STATUS ||
      user.emailVerifiedAt !== null
    ) {
      return { message: EMAIL_VERIFICATION_RESEND_MESSAGE };
    }

    const createdToken = await this.tokenRepository.create({
      userId: user.id,
      tokenHash,
      expiresAt,
    });

    try {
      await this.emailService.sendEmailVerification({
        to: user.email,
        firstName: user.firstName,
        token: rawToken,
        expiresInHours: EMAIL_VERIFICATION_TOKEN_TTL_HOURS,
      });
    } catch {
      await this.tokenRepository.deleteByTokenHash(tokenHash);
      throw new ServiceUnavailableException(
        EMAIL_VERIFICATION_TEMPORARILY_UNAVAILABLE_MESSAGE,
      );
    }

    await this.tokenRepository.invalidateOutstandingForUser(
      user.id,
      new Date(),
      createdToken.id,
    );

    return { message: EMAIL_VERIFICATION_RESEND_MESSAGE };
  }
}
