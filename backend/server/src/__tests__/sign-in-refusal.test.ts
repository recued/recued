/** D-437 §4.7 — the checks in Settings say "the sign-in was refused" only when it was. */
import { describe, expect, it } from 'vitest';
import { refusesSignIn } from '../sign-in-refusal.js';

const NOW = Date.UTC(2026, 11, 29);
const answer = (status: number, body: unknown = {}, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

describe('refusesSignIn', () => {
  it.each([
    ['401', answer(401), true],
    ['403', answer(403, { message: 'Resource not accessible by integration' }), true],
    ['403 with a page', new Response('<html>Forbidden</html>', { status: 403 }), true],
    ['403 for a reached limit, by its body', answer(403, [{ errorCode: 'REQUEST_LIMIT_EXCEEDED' }]), false],
    ['403 for a reached limit, by its headers', answer(403, {}, { 'x-ratelimit-remaining': '0' }), false],
    ['429', answer(429), false],
    ['404', answer(404), false],
    ['200', answer(200), false],
  ])('%s', async (_name, response, refused) => {
    expect(await refusesSignIn(response, NOW)).toBe(refused);
  });

  it('reads at most 64 KB of a refusal, and then takes it for one', async () => {
    const long = answer(403, { error: { errors: [{ reason: 'rateLimitExceeded' }], filler: 'x'.repeat(70_000) } });
    expect(await refusesSignIn(long, NOW)).toBe(true);
  });
});
