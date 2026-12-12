import { afterEach, describe, expect, it, vi } from 'vitest';
import { LearningClient } from '../../src/mcp/learning-client.js';
import type { Settings } from '../../src/platform/config/settings.js';

const settings = { ai: { learningUrl: 'http://learning.test' } } as unknown as Settings;

function respond(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('LearningClient', () => {
  it('reads with GET without a body and returns what Lighthouse answered', async () => {
    const fetchMock = respond(200, { id: 'C1', version: 2 });

    const result = await new LearningClient(settings).get('/api/learning/catalog/C1', 'token');

    expect(result).toEqual({ outcome: 'success', status: 200, body: { done: true }, data: { id: 'C1', version: 2 } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('http://learning.test/api/learning/catalog/C1');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ Authorization: 'Bearer token', Accept: 'application/json' });
  });

  it('writes with PUT and an idempotency key', async () => {
    const fetchMock = respond(200, { transitionFrequency: 'DAILY' });

    await new LearningClient(settings).put({ path: '/api/learning/notification-settings', token: 'token', body: { transitionFrequency: 'DAILY' }, idempotencyKey: 'key-12345' });

    const [, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(init.method).toBe('PUT');
    expect(init.body).toBe('{"transitionFrequency":"DAILY"}');
    expect(init.headers).toEqual({ Authorization: 'Bearer token', Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': 'key-12345' });
  });

  it('keeps only the title and detail of a refusal', async () => {
    respond(409, { title: 'Conflict', detail: 'The course changed since it was displayed.', trace: 'secret' });

    const result = await new LearningClient(settings).post({ path: '/api/learning/catalog', token: 'token', body: {} });

    expect(result).toEqual({ outcome: 'rejected', status: 409, body: { title: 'Conflict', detail: 'The course changed since it was displayed.' } });
  });
});
