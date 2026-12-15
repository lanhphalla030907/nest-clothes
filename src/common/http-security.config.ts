import type { INestApplication } from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';

const LOCAL_DEV_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

export const CSP_REPORT_MAX_BODY_BYTES = 16 * 1024;

export const CSP_REPORT_CONTENT_TYPES: readonly string[] = [
  'application/csp-report',
  'application/reports+json',
  'application/json',
];

export const BACKEND_CSP_REPORT_ONLY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; report-uri /security/csp-report";

export function parseCorsOrigins(
  value: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): readonly string[] {
  // A wildcard can never be an allowed origin for credentialed requests.
  const configured = value
    ?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .filter((origin) => origin !== '*');

  if (configured && configured.length > 0) {
    return [...new Set(configured)];
  }

  return nodeEnv === 'production' ? [] : [...LOCAL_DEV_ORIGINS];
}

export function applyCors(app: INestApplication): void {
  const allowedOrigins = parseCorsOrigins(process.env.CORS_ALLOWED_ORIGINS);

  app.enableCors({
    origin(origin: string | undefined, callback: (error: Error | null, allow?: boolean) => void) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'x-csrf-token'],
    credentials: true,
  });
}

export function applySecurityHeaders(app: INestApplication): void {
  app.use((_request: unknown, response: {
    setHeader(name: string, value: string): void;
  }, next: () => void) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('X-DNS-Prefetch-Control', 'off');
    response.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    response.setHeader('Origin-Agent-Cluster', '?1');
    response.setHeader(
      'Content-Security-Policy-Report-Only',
      BACKEND_CSP_REPORT_ONLY_POLICY,
    );

    if (process.env.NODE_ENV === 'production') {
      response.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }

    next();
  });
}

/**
 * Enforces strict Content-Type and 16 KB body-size limits on the CSP report
 * receiver so browsers sending `application/csp-report` or
 * `application/reports+json` are parsed safely without widening global limits.
 */
export function applyCspReportMiddleware(app: INestApplication): void {
  const parser = express.json({
    type: [...CSP_REPORT_CONTENT_TYPES],
    limit: CSP_REPORT_MAX_BODY_BYTES,
  });

  app.use('/security/csp-report', (req: Request, res: Response, next: NextFunction) => {
    const contentType = (req.headers['content-type'] ?? '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();

    if (!CSP_REPORT_CONTENT_TYPES.includes(contentType)) {
      res.status(415).json({ statusCode: 415, message: 'Unsupported Media Type' });
      return;
    }

    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > CSP_REPORT_MAX_BODY_BYTES) {
      res.status(413).json({ statusCode: 413, message: 'Payload Too Large' });
      return;
    }

    // If Nest's default application/json parser already ran, verify the bound here too.
    if (req.body !== undefined) {
      try {
        if (Buffer.byteLength(JSON.stringify(req.body), 'utf8') > CSP_REPORT_MAX_BODY_BYTES) {
          res.status(413).json({ statusCode: 413, message: 'Payload Too Large' });
          return;
        }
      } catch {
        res.status(400).json({ statusCode: 400, message: 'Invalid CSP report payload' });
        return;
      }
      next();
      return;
    }

    parser(req, res, next);
  });
}
