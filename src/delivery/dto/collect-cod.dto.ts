import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  NotEquals,
} from 'class-validator';
import { normalizeMoney } from '../../common/utils/normalize-money.js';
import { toMoneyString } from '../../common/utils/money.js';
import { Prisma } from '../../generated/prisma/client.js';

/**
 * Accepted monetary shape after normalization:
 * - USD: at most ten integer digits and exactly two fraction digits.
 * - KHR: whole riel only (no decimals).
 */
const USD_MONEY_PATTERN = /^\d{1,10}\.\d{2}$/;
const KHR_MONEY_PATTERN = /^\d{1,12}$/;

/** The canonical zero the amount must differ from, so the collection is positive. */
const ZERO_AMOUNTS = new Set(['0.00', '0']);

/** ISO 4217 alphabetic code, matching the shape check on `orders.currency`. */
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

/** Mirrors the bound used by the existing delivery-status notes field. */
const NOTES_MAX_LENGTH = 2000;

const toCurrencyCode = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/**
 * Normalizes amount by declared currency. USD keeps 2 decimals; KHR must be whole riel.
 * We keep this permissive of numeric input but strict about the final shape.
 */
const toMoney = ({ value, obj }: TransformFnParams): unknown => {
  const currency =
    obj && typeof (obj as { currency?: unknown }).currency === 'string'
      ? ((obj as { currency: string }).currency).trim().toUpperCase()
      : undefined;
  if (currency === 'KHR') {
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) return value;
      return String(Math.trunc(value));
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (KHR_MONEY_PATTERN.test(trimmed)) return trimmed;
      // Accept "1000.00" style input and canonicalize only when it is an exact whole amount.
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        try {
          const d = new Prisma.Decimal(trimmed);
          if (d.isInteger() && !d.isNegative()) return d.toFixed(0);
        } catch {
          return value;
        }
      }
    }
    return value;
  }
  // Default/USD normalization preserves existing behavior.
  if (currency === 'USD' || currency === undefined) {
    return normalizeMoney(value);
  }
  // Unknown currencies: keep trim-only; service validates against the order.
  return typeof value === 'string' ? value.trim() : value;
};

/** Treats a blank optional note as absent rather than storing an empty string. */
const toOptionalNote = ({ value }: TransformFnParams): unknown => {
  if (typeof value !== 'string') {
    return value;
  }

  const trimmed = value.trim();

  return trimmed.length === 0 ? undefined : trimmed;
};

/**
 * Input contract for `POST /delivery/staff/assignments/:assignmentId/collect-cod`.
 *
 * ## The amount and currency are compared, not trusted
 *
 * Both are required so the courier confirms what they actually received, but the
 * service compares them against the order row and refuses any mismatch. They are
 * never used to derive the collection's value on their own.
 *
 * ## No receipt URL field
 *
 * `receiptProof` is deliberately absent. A receipt is an optional multipart file
 * under the `receiptProof` field; the service uploads it through Cloudinary and
 * persists only the metadata Cloudinary returns. A client-supplied URL is not
 * accepted anywhere, so it cannot point a collection at an arbitrary asset.
 *
 * `assignmentId` is likewise absent: ownership comes from the path and the
 * authenticated staff identity, and a body copy could only contradict them.
 */
export class CollectCodDto {
  @Transform(toMoney)
  @IsString()
  @Matches(/^(\d{1,10}\.\d{2}|\d{1,12})$/, {
    message:
      'amount must be a positive USD amount with 2 decimal places or a whole-number KHR amount',
  })
  @NotEquals('0.00', { message: 'amount must be greater than 0' })
  @NotEquals('0', { message: 'amount must be greater than 0' })
  amount!: string;

  @Transform(toCurrencyCode)
  @IsString()
  @Matches(CURRENCY_PATTERN, {
    message: 'currency must be a three-letter ISO 4217 code',
  })
  currency!: string;

  @IsOptional()
  @Transform(toOptionalNote)
  @IsString()
  @MaxLength(NOTES_MAX_LENGTH)
  notes?: string;
}
