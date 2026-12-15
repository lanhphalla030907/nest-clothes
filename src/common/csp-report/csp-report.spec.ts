import { HttpStatus, Logger, type INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyCspReportMiddleware,
  applySecurityHeaders,
  CSP_REPORT_MAX_BODY_BYTES,
} from '../http-security.config.js';
import { LomorThrottlerGuard } from '../rate-limit/lomor-throttler.guard.js';
import {
  createThrottlerOptions,
  RATE_LIMIT_POLICIES,
} from '../rate-limit/rate-limit.config.js';
import { CspReportController } from './csp-report.controller.js';

async function buildCspReportApp(): Promise<INestApplication> {
  const module = await Test.createTestingModule({
    imports: [ThrottlerModule.forRoot(createThrottlerOptions())],
    controllers: [CspReportController],
    providers: [
      {
        provide: APP_GUARD,
        useClass: LomorThrottlerGuard,
      },
    ],
  }).compile();

  const app = module.createNestApplication();
  applySecurityHeaders(app);
  applyCspReportMiddleware(app);
  await app.init();
  return app;
}

describe('CspReportController (POST /security/csp-report)', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    if (app !== undefined) {
      await app.close();
      app = undefined;
    }
    vi.restoreAllMocks();
  });

  it('accepts application/csp-report and logs only sanitized fields without secrets or query params', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    app = await buildCspReportApp();

    const payload = {
      'csp-report': {
        'document-uri': 'https://shop.example.com/reset-password?token=secret-jwt-123',
        'violated-directive': 'img-src',
        'effective-directive': 'img-src',
        'blocked-uri': 'https://evil.example.com/pixel.png?leak=BearerSecret',
        'source-file': 'https://shop.example.com/assets/app.js?v=1&auth=secret',
        'line-number': 42,
        disposition: 'report',
        'script-sample': 'secret-inline-snippet',
      },
    };

    await request(app.getHttpServer())
      .post('/security/csp-report')
      .set('Content-Type', 'application/csp-report')
      .set('Cookie', 'lomor_refresh_session=secret-cookie-value')
      .set('Authorization', 'Bearer super-secret-jwt')
      .send(JSON.stringify(payload))
      .expect(HttpStatus.NO_CONTENT);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged = String(warnSpy.mock.calls[0]?.[0] ?? '');
    expect(logged).toContain('directive=img-src');
    expect(logged).toContain('blocked=https://evil.example.com/pixel.png');
    expect(logged).toContain('doc=https://shop.example.com/reset-password');
    expect(logged).toContain('source=https://shop.example.com/assets/app.js:42');
    expect(logged).not.toContain('secret-jwt-123');
    expect(logged).not.toContain('BearerSecret');
    expect(logged).not.toContain('secret-cookie-value');
    expect(logged).not.toContain('super-secret-jwt');
    expect(logged).not.toContain('secret-inline-snippet');
  });

  it('accepts Reporting API v1 application/reports+json batches', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    app = await buildCspReportApp();

    const batch = [
      {
        type: 'csp-violation',
        body: {
          effectiveDirective: 'script-src-elem',
          blockedURL: 'inline',
          documentURL: 'https://shop.example.com/account',
          sourceFile: 'https://shop.example.com/index.html',
          lineNumber: 12,
          disposition: 'report',
        },
      },
    ];

    await request(app.getHttpServer())
      .post('/security/csp-report')
      .set('Content-Type', 'application/reports+json')
      .send(JSON.stringify(batch))
      .expect(HttpStatus.NO_CONTENT);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain(
      'directive=script-src-elem',
    );
  });

  it('rejects unsupported media types with 415', async () => {
    app = await buildCspReportApp();

    await request(app.getHttpServer())
      .post('/security/csp-report')
      .set('Content-Type', 'text/plain')
      .send('csp-report')
      .expect(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it('rejects oversized payloads above 16 KB with 413', async () => {
    app = await buildCspReportApp();

    const oversized = JSON.stringify({
      'csp-report': {
        'effective-directive': 'img-src',
        'blocked-uri': `https://evil.example.com/${'a'.repeat(CSP_REPORT_MAX_BODY_BYTES)}`,
      },
    });

    await request(app.getHttpServer())
      .post('/security/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send(oversized)
      .expect(HttpStatus.PAYLOAD_TOO_LARGE);
  });

  it('rejects malformed or non-CSP JSON payloads with 400', async () => {
    app = await buildCspReportApp();

    await request(app.getHttpServer())
      .post('/security/csp-report')
      .set('Content-Type', 'application/json')
      .send({ hello: 'world' })
      .expect(HttpStatus.BAD_REQUEST);
  });

  it('rate-limits excessive CSP report submissions with 429', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    app = await buildCspReportApp();
    const server = app.getHttpServer();

    const validReport = JSON.stringify({
      'csp-report': {
        'effective-directive': 'img-src',
        'blocked-uri': 'https://evil.example.com/a.png',
        'document-uri': 'https://shop.example.com/',
      },
    });

    const limit = RATE_LIMIT_POLICIES.cspReport.limit;
    for (let i = 0; i < limit; i += 1) {
      await request(server)
        .post('/security/csp-report')
        .set('Content-Type', 'application/csp-report')
        .send(validReport)
        .expect(HttpStatus.NO_CONTENT);
    }

    await request(server)
      .post('/security/csp-report')
      .set('Content-Type', 'application/csp-report')
      .send(validReport)
      .expect(HttpStatus.TOO_MANY_REQUESTS);
  });
});
