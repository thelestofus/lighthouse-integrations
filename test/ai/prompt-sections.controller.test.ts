import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LogCapture } from '../support/log-capture.js';
import { createTestApp } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

const PATH = '/internal/ai/prompt-sections';

describe('GET /internal/ai/prompt-sections', () => {
  let app: INestApplication;
  let tokens: TokenFactory;

  beforeAll(async () => {
    tokens = await TokenFactory.create();
    app = await createTestApp(tokens, new LogCapture().logger);
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns key, title and condition of every section in key order, without any text', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['training'])}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([
      { key: 'identity', title: 'Identity', condition: 'always' },
      { key: 'rules', title: 'Rules', condition: 'always' },
      { key: 'actions', title: 'Actions', condition: 'action_tools' },
      { key: 'investigation', title: 'How to investigate', condition: 'run_sql' },
      { key: 'catalog', title: 'View catalog', condition: 'run_sql' },
      { key: 'formatting', title: 'Formatting', condition: 'always' },
      { key: 'follow-ups', title: 'Follow-up questions', condition: 'always' },
      { key: 'example', title: 'Example', condition: 'always' },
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
    expect(response.body).toHaveLength(8);
  });

  it('rejects a service token from another client with 403', async () => {
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${await tokens.serviceToken({ authorizedParty: 'lighthouse-compliance' })}`);

    expect(response.status).toBe(403);
  });

  it('rejects a user token used as the service token with 401', async () => {
    const userToken = await tokens.userToken(['training']);
    const response = await request(app.getHttpServer())
      .get(PATH)
      .set('Authorization', `Bearer ${userToken}`)
      .set('X-User-Authorization', `Bearer ${userToken}`);

    expect(response.status).toBe(401);
  });
});
