import { describe, expect, it } from 'vitest';
import { refreshOAuth2WithMetadata } from '../connection-api.js';

const previous = 'https://api.hubapi.com/oauth/v1/token';
const current = 'https://api.hubapi.com/oauth/2026-09/token';
const sunset = Date.parse('2027-02-16T00:00:00Z');
const auth = {
  type: 'oauth2_refresh' as const, token_endpoint: previous,
  client_id: 'app', client_secret: 'sesame-app', refresh_token: 'sesame-original',
};
const refusal = (status: number, error = 'invalid_grant') =>
  Response.json({ error, error_description: auth.refresh_token }, { status, statusText: auth.client_secret });

describe('HubSpot renewal', () => {
  it.each([400, 401])('retries a refusal (%i) once before retirement, in the same renewal flight', async status => {
    const urls: string[] = [], bodies: string[] = [];
    const send: typeof fetch = async (url, init) => {
      urls.push(String(url));
      expect(init?.method).toBe('POST');
      bodies.push(String(init?.body));
      return urls.length === 1 ? refusal(status) : Response.json({ access_token: 'sesame-new' });
    };
    const renew = (token_endpoint: string) => refreshOAuth2WithMetadata({ ...auth, token_endpoint }, send, () => sunset - 1);
    const [first, second] = await Promise.all([renew(previous), renew(current)]);
    expect(urls).toEqual([current, previous]);
    expect(bodies[1] === bodies[0]).toBe(true);
    expect(new URLSearchParams(bodies[0]).get('refresh_token') === auth.refresh_token).toBe(true);
    for (const result of [first, second]) {
      expect(result.auth).toMatchObject({ token_endpoint: current });
    }
  });

  it('stops after a second refusal and gives the ordinary renewal failure without provider text', async () => {
    const urls: string[] = [];
    const send: typeof fetch = async url => { urls.push(String(url)); return refusal(401); };
    const result = await refreshOAuth2WithMetadata(auth, send, () => sunset - 1).catch((e: Error) => e);
    expect(result).toMatchObject({ code: 'TOKEN_REFRESH_FAILED', details: { status: 401, oauth_error: 'invalid_grant' } });
    expect((String(result) + JSON.stringify(result)).includes('sesame-')).toBe(false);
    expect(urls).toEqual([current, previous]);
  });

  it.each([
    ['timeout', () => { throw new DOMException(auth.client_secret, 'AbortError'); }],
    ['network', () => { throw new Error(auth.refresh_token); }],
    ['busy', () => refusal(429)],
    ['server', () => refusal(503)],
    ['transient OAuth error', () => refusal(400, 'temporarily_unavailable')],
    ['non-OAuth error', () => refusal(400, 'unknown')],
    ['malformed success', () => new Response(auth.client_secret)],
    ['empty success', () => Response.json(null)],
    ['redirect', () => Response.redirect('https://different.example/')],
  ] as const)('does not replay a grant after %s', async (_label, result) => {
    const urls: string[] = [];
    const send: typeof fetch = async url => { urls.push(String(url)); return result(); };
    const error = await refreshOAuth2WithMetadata(auth, send, () => sunset - 1).catch((e: Error) => e);
    expect(error).toMatchObject({ code: 'TOKEN_REFRESH_FAILED' });
    expect((String(error) + JSON.stringify(error)).includes('sesame-')).toBe(false);
    expect(urls).toEqual([current]);
  });

  it('never goes back at retirement, across retirement or for another issuer', async () => {
    for (const [token_endpoint, start] of [[previous, sunset], [current, sunset - 1], ['https://other.example/token', 0]] as const) {
      const urls: string[] = [];
      let time = start;
      const send: typeof fetch = async url => { urls.push(String(url)); time++; return refusal(400); };
      await expect(refreshOAuth2WithMetadata({ ...auth, token_endpoint }, send, () => time))
        .rejects.toMatchObject({ code: 'TOKEN_REFRESH_FAILED' });
      expect(urls).toEqual([token_endpoint === previous ? current : token_endpoint]);
    }
  });
});
