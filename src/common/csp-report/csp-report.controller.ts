import {
  BadRequestException,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RATE_LIMIT_POLICIES } from '../rate-limit/rate-limit.config.js';

const MAX_FIELD_LEN = 200;
const MAX_BATCH_ITEMS = 10;

interface SanitizedCspViolation {
  directive: string;
  blockedUri: string;
  documentPath: string;
  sourcePath: string;
  line: number | null;
  disposition: string;
}

const stripControlChars = (value: string): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code > 0x1f && code !== 0x7f) {
      out += value[i];
    }
  }
  return out;
};

const truncateSafe = (value: unknown, fallback = '-'): string => {
  if (typeof value !== 'string') return fallback;
  const clean = stripControlChars(value).trim();
  if (clean.length === 0) return fallback;
  return clean.length > MAX_FIELD_LEN
    ? `${clean.slice(0, MAX_FIELD_LEN)}...`
    : clean;
};

/**
 * Strips query strings and fragments from URIs so tokens, reset codes, or
 * personal parameters in URLs are never written to logs.
 */
const sanitizeUri = (value: unknown): string => {
  if (typeof value !== 'string') return '-';
  const clean = stripControlChars(value).trim();
  if (clean.length === 0) return '-';

  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    try {
      const parsed = new URL(clean);
      return truncateSafe(`${parsed.origin}${parsed.pathname}`);
    } catch {
      return '-';
    }
  }

  // Keywords like 'inline', 'eval', 'self', 'data', 'blob', 'wasm-unsafe-eval'
  const beforeQuery = clean.split(/[?#]/, 1)[0] ?? clean;
  return truncateSafe(beforeQuery);
};

const toSafeInt = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const extractViolation = (
  entry: Record<string, unknown>,
): SanitizedCspViolation | null => {
  const directive = truncateSafe(
    entry['effective-directive'] ??
      entry['effectiveDirective'] ??
      entry['violated-directive'] ??
      entry['violatedDirective'],
    '',
  );
  if (directive.length === 0) {
    return null;
  }

  return {
    directive,
    blockedUri: sanitizeUri(entry['blocked-uri'] ?? entry['blockedURL']),
    documentPath: sanitizeUri(entry['document-uri'] ?? entry['documentURL']),
    sourcePath: sanitizeUri(entry['source-file'] ?? entry['sourceFile']),
    line: toSafeInt(entry['line-number'] ?? entry['lineNumber']),
    disposition: truncateSafe(entry['disposition'], 'report'),
  };
};

export function parseCspReportPayloads(body: unknown): SanitizedCspViolation[] {
  // Legacy report-uri format: { "csp-report": { ... } }
  if (isRecord(body) && isRecord(body['csp-report'])) {
    const violation = extractViolation(body['csp-report']);
    if (violation === null) {
      throw new BadRequestException('Invalid CSP report payload');
    }
    return [violation];
  }

  // Reporting API v1 format: [{ "type": "csp-violation", "body": { ... } }]
  if (Array.isArray(body) && body.length > 0 && body.length <= MAX_BATCH_ITEMS) {
    const violations: SanitizedCspViolation[] = [];
    for (const item of body) {
      if (!isRecord(item) || item['type'] !== 'csp-violation' || !isRecord(item['body'])) {
        throw new BadRequestException('Invalid CSP report payload');
      }
      const violation = extractViolation(item['body']);
      if (violation === null) {
        throw new BadRequestException('Invalid CSP report payload');
      }
      violations.push(violation);
    }
    return violations;
  }

  throw new BadRequestException('Invalid CSP report payload');
}

/**
 * Receives browser CSP Report-Only violation reports without storing them in
 * the database and without logging cookies, auth headers, or URL queries.
 */
@Controller('security')
export class CspReportController {
  private readonly logger = new Logger(CspReportController.name);

  @Post('csp-report')
  @Throttle({
    default: {
      limit: RATE_LIMIT_POLICIES.cspReport.limit,
      ttl: RATE_LIMIT_POLICIES.cspReport.ttl,
    },
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  report(@Req() request: Request): void {
    const violations = parseCspReportPayloads(request.body);
    for (const v of violations) {
      this.logger.warn(
        `CSP violation [${v.disposition}] directive=${v.directive} blocked=${v.blockedUri} doc=${v.documentPath} source=${v.sourcePath}${v.line === null ? '' : `:${v.line}`}`,
      );
    }
  }
}
