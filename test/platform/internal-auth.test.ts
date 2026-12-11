import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LogCapture } from '../support/log-capture.js';
import { createTestApp } from '../support/test-app.js';
import { TokenFactory } from '../support/token-factory.js';

describe('internal authentication guard', () => {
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

  async function callProbe(service: string | undefined, user: string | undefined) {
    const call = request(app.getHttpServer()).get('/probe/1');
    if (service !== undefined) call.set('Authorization', `Bearer ${service}`);
    if (user !== undefined) call.set('X-User-Authorization', `Bearer ${user}`);
    return call;
  }

  function denials() {
    return capture.lines().filter((line) => line.outcome === 'denied' && line.message === 'request denied');
  }

  it('lets a valid service and user token pair through with the user context', async () => {
    const response = await callProbe(await tokens.serviceToken(), await tokens.userToken(['manager']));

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual({
      subject: 'user-subject-1',
      username: 'synthetic.user',
      email: 'synthetic.user@example.test',
      role: 'manager',
    });
    expect(denials()).toEqual([]);
  });

  it('ignores realm roles outside the four Lighthouse roles', async () => {
    const response = await callProbe(
      await tokens.serviceToken(),
      await tokens.userToken(['finance', 'offline_access', 'uma_authorization']),
    );

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe('finance');
  });

  it('rejects a missing service token with 401', async () => {
    const response = await callProbe(undefined, await tokens.userToken(['manager']));

    expect(response.status).toBe(401);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(denials()).toEqual([
      expect.objectContaining({
        operation: 'security.authentication',
        outcome: 'denied',
        reason: 'unauthenticated',
      }),
    ]);
  });

  it('rejects a missing user token with 401', async () => {
    const response = await callProbe(await tokens.serviceToken(), undefined);

    expect(response.status).toBe(401);
    expect(denials()[0]).toMatchObject({
      operation: 'security.authentication',
      reason: 'unauthenticated',
    });
  });

  it('rejects a service token signed by an unknown key with 401', async () => {
    const stranger = await TokenFactory.create();

    const response = await callProbe(await stranger.serviceToken(), await tokens.userToken(['manager']));

    expect(response.status).toBe(401);
  });

  it('rejects a service token from another issuer with 401', async () => {
    const response = await callProbe(
      await tokens.serviceToken({ issuer: 'http://other.test/realms/lighthouse' }),
      await tokens.userToken(['manager']),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a service token without the integrations audience with 401', async () => {
    const response = await callProbe(
      await tokens.serviceToken({ audience: ['lighthouse-api'] }),
      await tokens.userToken(['manager']),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a user token without the api audience with 401', async () => {
    const response = await callProbe(
      await tokens.serviceToken(),
      await tokens.userToken(['manager'], { audience: ['account'] }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a user token without email with 401', async () => {
    const response = await callProbe(
      await tokens.serviceToken(),
      await tokens.userToken(['manager'], {
        claims: { sub: 'user-subject-1', preferred_username: 'synthetic.user', realm_access: { roles: ['manager'] } },
      }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects a service token from another client with 403', async () => {
    const response = await callProbe(
      await tokens.serviceToken({ authorizedParty: 'lighthouse-web' }),
      await tokens.userToken(['manager']),
    );

    expect(response.status).toBe(403);
    expect(denials()).toEqual([
      expect.objectContaining({
        operation: 'security.authorization',
        outcome: 'denied',
        reason: 'forbidden',
      }),
    ]);
  });

  it('rejects a user with two Lighthouse roles with 403', async () => {
    const response = await callProbe(await tokens.serviceToken(), await tokens.userToken(['manager', 'finance']));

    expect(response.status).toBe(403);
    expect(denials()[0]).toMatchObject({ operation: 'security.authorization' });
  });

  it('rejects a user without any Lighthouse role with 403', async () => {
    const response = await callProbe(await tokens.serviceToken(), await tokens.userToken(['offline_access']));

    expect(response.status).toBe(403);
  });

  it('never writes token contents or the user email to the log', async () => {
    const service = await tokens.serviceToken({ authorizedParty: 'lighthouse-web' });
    const user = await tokens.userToken(['manager']);

    await callProbe(service, user);

    expect(capture.raw()).not.toContain(service);
    expect(capture.raw()).not.toContain(user);
    expect(capture.raw()).not.toContain('synthetic.user');
  });
});
