import crypto from 'node:crypto';

/**
 * Safe messages for public email-verification endpoints.
 *
 * `EMAIL_VERIFICATION_RESEND_MESSAGE` is identical for unknown, already-verified,
 * and unverified email addresses. `INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE` is
 * identical for malformed, unknown, expired, already-used, and concurrently-consumed tokens.
 */
export const EMAIL_VERIFICATION_RESEND_MESSAGE =
  'If an account for that email still needs verification, a new verification link has been sent.';

export const EMAIL_VERIFICATION_SUCCESS_MESSAGE =
  'Your email address has been verified. You can now sign in.';

export const INVALID_EMAIL_VERIFICATION_TOKEN_MESSAGE =
  'This email verification link is invalid or has expired. Request a new one.';

export const EMAIL_VERIFICATION_TEMPORARILY_UNAVAILABLE_MESSAGE =
  'Email verification is temporarily unavailable. Please try again later.';

export const EMAIL_NOT_VERIFIED_LOGIN_MESSAGE =
  'Please verify your email address before signing in.';

export const EMAIL_NOT_VERIFIED_CODE = 'EMAIL_NOT_VERIFIED';

/** 24 hours in milliseconds. */
export const EMAIL_VERIFICATION_TOKEN_TTL_HOURS = 24;
export const EMAIL_VERIFICATION_TOKEN_TTL_MS =
  EMAIL_VERIFICATION_TOKEN_TTL_HOURS * 60 * 60 * 1000;

/** 32 random bytes, base64url encoded: 43 characters, 256 bits of entropy. */
export const EMAIL_VERIFICATION_TOKEN_BYTES = 32;

/**
 * SHA-256 digest of a verification token.
 *
 * PostgreSQL stores this digest only; raw tokens never reach the database or logs.
 */
export function hashEmailVerificationToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createEmailVerificationTokenMaterial(now = new Date()): {
  rawToken: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const rawToken = crypto
    .randomBytes(EMAIL_VERIFICATION_TOKEN_BYTES)
    .toString('base64url');
  return {
    rawToken,
    tokenHash: hashEmailVerificationToken(rawToken),
    expiresAt: new Date(now.getTime() + EMAIL_VERIFICATION_TOKEN_TTL_MS),
  };
}
