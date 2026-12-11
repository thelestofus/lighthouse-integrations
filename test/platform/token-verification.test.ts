import type { INestApplication } from '@nestjs/common';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LogCapture } from '../support/log-capture.js';
import { createTestApp } from '../support/test-app.js';
import { identityClaims, ISSUER, TokenFactory } from '../support/token-factory.js';

function base64Url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('token verification hardening', () => {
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

  function probe(service: string, user: string) {
    return request(app.getHttpServer())
      .get('/probe/1')
      .set('Authorization', `Bearer ${service}`)
      .set('X-User-Authorization', `Bearer ${user}`);
  }

  function userClaims() {
    return {
      audience: ['lighthouse-api'],
      authorizedParty: 'lighthouse-web',
      claims: identityClaims('someone@example.test', 'manager'),
    };
  }

  it('rejects an expired user token', async () => {
    const expired = await tokens.issue({ ...userClaims(), expiresAt: Math.floor(Date.now() / 1000) - 60 });

    expect((await probe(await tokens.serviceToken(), expired)).status).toBe(401);
  });

  it('rejects a user token without exp', async () => {
    const eternal = await tokens.issue({ ...userClaims(), expiresAt: null });

    expect((await probe(await tokens.serviceToken(), eternal)).status).toBe(401);
  });

  it('rejects a service token without exp', async () => {
    const eternal = await tokens.serviceToken({ expiresAt: null });

    expect((await probe(eternal, await tokens.userToken(['manager']))).status).toBe(401);
  });

  it('rejects an unsigned token with alg none', async () => {
    const payload = {
      iss: ISSUER,
      aud: ['lighthouse-api'],
      exp: Math.floor(Date.now() / 1000) + 300,
      ...identityClaims('someone@example.test', 'manager'),
    };
    const unsigned = `${base64Url({ alg: 'none', typ: 'JWT' })}.${base64Url(payload)}.`;

    expect((await probe(await tokens.serviceToken(), unsigned)).status).toBe(401);
  });

  it('rejects a token signed with HS256', async () => {
    const secret = new TextEncoder().encode('synthetic-shared-secret-of-32-bytes!');
    const forged = await new SignJWT({ ...identityClaims('someone@example.test', 'manager') })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience('lighthouse-api')
      .setExpirationTime('5m')
      .sign(secret);

    expect((await probe(await tokens.serviceToken(), forged)).status).toBe(401);
  });

  it('rejects an ID token used as the user access token', async () => {
    const idToken = await tokens.issue({
      ...userClaims(),
      claims: { ...identityClaims('someone@example.test', 'manager'), typ: 'ID' },
    });

    expect((await probe(await tokens.serviceToken(), idToken)).status).toBe(401);
  });

  it('rejects a user token without a typ claim', async () => {
    const { typ: _typ, ...withoutType } = identityClaims('someone@example.test', 'manager');
    const untyped = await tokens.issue({ ...userClaims(), claims: withoutType });

    expect((await probe(await tokens.serviceToken(), untyped)).status).toBe(401);
  });

  it('answers 503 and logs the keycloak dependency when the key set cannot be fetched', async () => {
    const failing = await createTestApp(tokens, capture.logger, {
      keySource: async () => {
        throw new TypeError('fetch failed');
      },
    });

    const response = await request(failing.getHttpServer())
      .get('/probe/1')
      .set('Authorization', `Bearer ${await tokens.serviceToken()}`)
      .set('X-User-Authorization', `Bearer ${await tokens.userToken(['manager'])}`);
    await failing.close();

    expect(response.status).toBe(503);
    expect(capture.lines().filter((line) => line.dependency === 'keycloak')).toEqual([
      expect.objectContaining({ outcome: 'failed', errorClass: 'TypeError' }),
    ]);
    expect(capture.lines().filter((line) => line.message === 'request denied')).toEqual([]);
  });
});
