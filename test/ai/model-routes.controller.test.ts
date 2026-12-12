import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogCapture } from '../support/log-capture.js';
import { createTestApp } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/ai/routes';

describe('GET /internal/ai/routes', () => {
  let app: INestApplication;
  let tokens: TokenFactory;

  beforeAll(async () => {
    tokens = await TokenFactory.create();
    app = await createTestApp(tokens, new LogCapture().logger);
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns the configured auto routes in light, standard, deep order', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['training'])}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { tier: 'light', model: 'test-light', effort: 'low' },
      { tier: 'standard', model: 'test-standard', effort: 'medium' },
      { tier: 'deep', model: 'test-deep', effort: 'high' },
    ]);
  });

  it('rejects a call without the service token with 401', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['training'])}`);

    expect(response.status).toBe(401);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
  });

  it('answers the Learning service alone, because an administrator has no business role to forward', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`);

    expect(response.status).toBe(200);
    expect(response.body).toHaveLength(3);
  });

  it('rejects a service token from another client with 403', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken({ authorizedParty: 'lighthouse-compliance' })}`);

    expect(response.status).toBe(403);
  });
});
