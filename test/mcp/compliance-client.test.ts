import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComplianceClient } from '../../src/mcp/compliance-client.js';
import type { Settings } from '../../src/platform/config/settings.js';

function settingsWith(complianceUrl?: string): Settings {
  return { ai: { ...(complianceUrl === undefined ? {} : { complianceUrl }) } } as unknown as Settings;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ComplianceClient', () => {
  it('sends one IFCAM sync with the selected scenario and the user identity', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status: 'COMPLETED' }));
    vi.stubGlobal('fetch', fetchMock);
    const body = { scenarioId: '00000000-0000-0000-0000-000000000001' };
    const result = await new ComplianceClient(settingsWith('http://compliance.test')).post('/api/compliance/ifcam/syncs', 'token', body);
    expect(result.data).toEqual({ status: 'COMPLETED' });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(new URL('http://compliance.test/api/compliance/ifcam/syncs'), expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer token' }), redirect: 'error', body: JSON.stringify(body),
    }));
  });

  it('reads with GET and the user token and returns the body as data', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ scopes: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await new ComplianceClient(settingsWith('http://compliance.test')).get('/api/compliance/dashboard?personId=p1', 'token');

    expect(result).toEqual({ outcome: 'success', status: 200, body: { done: true }, data: { scopes: {} } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('http://compliance.test/api/compliance/dashboard?personId=p1');
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({ Authorization: 'Bearer token', Accept: 'application/json' });
  });

  it('is not configured without the Compliance URL and never calls out', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const client = new ComplianceClient(settingsWith());

    expect(client.configured).toBe(false);
    expect(await client.get('/api/compliance/dashboard', 'token')).toEqual({ outcome: 'failed', status: 0, body: { error: 'Compliance is not configured' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
