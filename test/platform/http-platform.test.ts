import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LogCapture } from '../support/log-capture.js';
import { createTestApp } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

describe('HTTP platform', () => {
  let app: INestApplication;
  let tokens: TokenFactory;
  let capture: LogCapture;

  beforeAll(async () => {
    tokens = await TokenFactory.create();
    capture = new LogCapture();
    app = await createTestApp(tokens, capture.logger);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    capture.reset();
  });

  it('answers health without authentication', async () => {
    const response = await request(app.getHttpServer()).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'UP' });
  });

  it('echoes a valid correlation id and logs it on the access line', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('X-Correlation-Id', 'abc-12345_6.7');

    expect(response.headers['x-correlation-id']).toBe('abc-12345_6.7');
    expect(capture.byOperation('http.request')).toEqual([
      expect.objectContaining({
        correlationId: 'abc-12345_6.7',
        service: 'integrations',
        environment: 'test',
        level: 'info',
        message: 'request completed',
        method: 'GET',
        route: '/health',
        status: 200,
        outcome: 'success',
        durationMs: expect.any(Number),
        timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
      }),
    ]);
  });

  it.each(['short', 'has space in it', 'x'.repeat(65), 'semi;colon-12345'])(
    'replaces the invalid correlation id %s with a generated UUID',
    async (invalid) => {
      const response = await request(app.getHttpServer())
        .get('/health')
        .set('X-Correlation-Id', invalid);

      expect(response.headers['x-correlation-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    },
  );

  it('logs the route template instead of the raw path', async () => {
    const response = await request(app.getHttpServer())
      .get('/probe/secret-id-77')
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['manager'])}`);

    expect(response.status).toBe(200);
    expect(response.body.id).toBe('secret-id-77');
    expect(capture.byOperation('http.request')[0]).toMatchObject({
      route: '/probe/:id',
      status: 200,
    });
    expect(capture.raw()).not.toContain('secret-id-77');
  });

  it('returns problem+json for an unknown route', async () => {
    const response = await request(app.getHttpServer())
      .get('/missing')
      .set('X-Correlation-Id', 'corr-missing-1');

    expect(response.status).toBe(404);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.body).toEqual({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      detail: 'Resource not found.',
      instance: '/missing',
      correlationId: 'corr-missing-1',
    });
    expect(capture.byOperation('http.request')[0]).toMatchObject({
      route: 'unmatched',
      status: 404,
      outcome: 'rejected',
    });
  });

  it('hides unexpected errors behind a generic 500 and logs the class once', async () => {
    const response = await request(app.getHttpServer())
      .get('/probe/boom')
      .set('X-Correlation-Id', 'corr-boom-001')
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['manager'])}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: 'An unexpected error occurred.',
      instance: '/probe/boom',
      correlationId: 'corr-boom-001',
    });
    const failures = capture.lines().filter((line) => line.level === 'error');
    expect(failures).toEqual([
      expect.objectContaining({
        correlationId: 'corr-boom-001',
        operation: 'http.request',
        outcome: 'failed',
        errorClass: 'TypeError',
      }),
    ]);
    expect(capture.raw()).not.toContain('synthetic.user@example.test');
  });
});
