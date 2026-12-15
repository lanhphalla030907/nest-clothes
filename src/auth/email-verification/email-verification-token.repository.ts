import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type EmailVerificationToken,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * Persistence for {@link EmailVerificationToken} rows.
 *
 * Callers only pass SHA-256 digests (`tokenHash`), so raw tokens never reach PostgreSQL.
 * {@link consumeActive} performs an atomic conditional update for single-use enforcement.
 */
@Injectable()
export class EmailVerificationTokenRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(
    data: { userId: string; tokenHash: string; expiresAt: Date },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<EmailVerificationToken> {
    return client.emailVerificationToken.create({ data });
  }

  findByTokenHash(
    tokenHash: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<EmailVerificationToken | null> {
    return client.emailVerificationToken.findUnique({ where: { tokenHash } });
  }

  async deleteByTokenHash(
    tokenHash: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    await client.emailVerificationToken.deleteMany({ where: { tokenHash } });
  }

  /**
   * Atomically marks an unused, unexpired verification token as used.
   * Two concurrent requests presenting the same token cannot both observe `true`.
   */
  async consumeActive(
    tokenHash: string,
    usedAt: Date,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<boolean> {
    const result = await client.emailVerificationToken.updateMany({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: usedAt },
      },
      data: { usedAt },
    });

    return result.count === 1;
  }

  async invalidateOutstandingForUser(
    userId: string,
    usedAt: Date,
    exceptTokenId?: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<number> {
    const result = await client.emailVerificationToken.updateMany({
      where: {
        userId,
        ...(exceptTokenId === undefined ? {} : { id: { not: exceptTokenId } }),
        usedAt: null,
      },
      data: { usedAt },
    });

    return result.count;
  }
}
