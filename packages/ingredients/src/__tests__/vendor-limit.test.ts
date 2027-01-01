/** D-437 §4.7 — a reached limit is never read as a sign-in that no longer works, and a missing permission never as a
 *  limit. The answers are the ones the vendors document (read 2026-12-29). */
import { describe, expect, it } from 'vitest';
import type { ConnectionRow } from '@recued/contracts';
import { createConnectionApiHandler, executeHTTP } from '../index.js';
import { IngredientError, type ResolvedCall } from '../types.js';
import { callsLeft, vendorLimit, waitWords } from '../vendor-limit.js';

const NOW = Date.UTC(2026, 11, 29, 9, 0, 0);
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
type Answer = [name: string, status: number, headers: Record<string, string>, body: unknown];

const google = (reason: string, domain = 'usageLimits') =>
  ({ error: { code: 403, message: `${reason}.`, errors: [{ domain, reason, message: `${reason}.` }] } });
const throttled = { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
  extensions: { cost: { requestedQueryCost: 502, throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 20, restoreRate: 50 } } } };
const meta = (code: number) => ({ error: { message: `(#${code}) Page request limit reached`, type: 'OAuthException', code, fbtrace_id: 'Fz54k3GZrio' } });

const LIMITS: Array<[...Answer, wait_ms: number | undefined]> = [
  ['Salesforce, the day', 403, {}, [{ message: 'TotalRequests Limit exceeded.', errorCode: 'REQUEST_LIMIT_EXCEEDED' }], undefined],
  ['GitHub, the hour', 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(NOW / SECOND + 900) }, { message: 'API rate limit exceeded for user ID 1.' }, 15 * MINUTE],
  ['GitHub, secondary, with a time', 403, { 'retry-after': '60', 'x-ratelimit-remaining': '4000' }, { message: 'You have exceeded a secondary rate limit.' }, MINUTE],
  // Its own rule: the hour's reset counts only when nothing is left of the hour.
  ['GitHub, secondary, without a time', 403, { 'x-ratelimit-remaining': '4000', 'x-ratelimit-reset': String(NOW / SECOND + 2400) }, { message: 'You have exceeded a secondary rate limit.' }, undefined],
  ['Google, the project', 403, {}, google('rateLimitExceeded'), undefined],
  ['Google, the person', 403, {}, google('userRateLimitExceeded'), undefined],
  ['Google, the day', 403, {}, google('dailyLimitExceeded'), undefined],
  ['Google Calendar, its own limits', 403, {}, google('quotaExceeded'), undefined],
  ['Google, its newer form', 403, {}, { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ reason: 'RATE_LIMIT_EXCEEDED', domain: 'googleapis.com' }] } }, undefined],
  // Not from the documentation: what Gmail sent this project's test account (2026-11-28).
  ['Gmail, received', 403, {}, { error: { code: 403, status: 'PERMISSION_DENIED',
    message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:1'." } }, undefined],
  ['Meta, a Page', 403, {}, meta(32), undefined],
  ['Meta, a business, with another status', 400, {}, meta(80_001), undefined],
  ['Shopify, GraphQL inside an answer of 200', 200, {}, throttled, 9640],
  ['Linear, before it changed to 429', 400, {}, { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] }, undefined],
  ['Xero, the day', 429, { 'retry-after': '41230', 'x-rate-limit-problem': 'day' }, {}, 41_230 * SECOND],
  ['Shopify, REST, a wait with decimals', 429, { 'retry-after': '2.0' }, {}, 2 * SECOND],
  ['Pipedrive, a number of seconds', 429, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2' }, {}, 2 * SECOND],
  // Not from the documentation: what HubSpot sent this project's test account (2026-12-29).
  ['HubSpot, the second, received', 429, { 'x-hubspot-ratelimit-daily-remaining': '249926' }, { status: 'error', errorType: 'RATE_LIMIT', policyName: 'SECONDLY', message: 'You have reached your secondly limit.' }, SECOND],
  ['HubSpot, ten seconds', 429, {}, { errorType: 'RATE_LIMIT', policyName: 'TEN_SECONDLY_ROLLING', message: 'You have reached your ten_secondly_rolling limit.' }, 10 * SECOND],
  ['HubSpot, the day, no time', 429, {}, { errorType: 'RATE_LIMIT', policyName: 'DAILY', message: 'You have reached your daily limit.' }, undefined],
  ['a wait as a date', 429, { 'retry-after': new Date(NOW + 5 * MINUTE).toUTCString() }, undefined, 5 * MINUTE],
  ['a wait that makes no sense', 429, { 'retry-after': '99999999' }, undefined, undefined],
];

const OTHERS: Answer[] = [
  ['HubSpot, a permission is missing', 403, {}, { category: 'MISSING_SCOPES', message: "This app hasn't been granted all required scopes to make this call." }],
  ['Google, a permission is missing', 403, {}, google('insufficientPermissions', 'global')],
  ['Google, the service is not switched on (filed under usage limits)', 403, {}, google('accessNotConfigured')],
  ['Google Drive, the disk is full', 403, {}, google('storageQuotaExceeded', 'global')],
  ['Google Drive, the folder is full', 403, {}, google('numChildrenInNonRootLimitExceeded', 'global')],
  ['Salesforce, no API in this plan', 403, {}, [{ message: 'The REST API is not enabled for this Organization.', errorCode: 'API_DISABLED_FOR_ORG' }]],
  ['GitHub, a permission is missing', 403, { 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': String(NOW / SECOND + 900) }, { message: 'Resource not accessible by integration' }],
  ['MusicBrainz, a caller without a name', 403, {}, { error: 'Your requests are being throttled' }],
  ['Meta, a permission is missing', 403, {}, meta(200)],
  ['a 4 that is not Meta\u2019s', 400, {}, { error: { code: 4, message: 'Bad field' } }],
  ['Shopify, a permission is missing', 200, {}, { errors: [{ message: 'Access denied for customers field.', extensions: { code: 'ACCESS_DENIED' } }] }],
  ['a sign-in that ran out', 401, {}, { message: 'Expired token' }],
];

describe('vendorLimit', () => {
  it.each(LIMITS)('%s: a limit', (_name, status, headers, body, wait_ms) => {
    expect(vendorLimit(status, new Headers(headers), body, NOW)).toEqual(wait_ms === undefined ? {} : { wait_ms });
  });

  it.each(OTHERS)('%s: something else', (_name, status, headers, body) => {
    expect(vendorLimit(status, new Headers(headers), body, NOW)).toBeUndefined();
  });

  it('reads the body as text too, and takes a page that is not JSON for no answer', () => {
    const headers = new Headers();
    expect(vendorLimit(403, headers, JSON.stringify(google('rateLimitExceeded')), NOW)).toEqual({});
    expect(vendorLimit(403, headers, '<html>rateLimitExceeded</html>', NOW)).toBeUndefined();
  });

  it('says a wait in words, rounded up so that nobody calls too early', () => {
    expect([1, 2 * SECOND, 61 * SECOND, 91 * SECOND, 15 * MINUTE, 41_230 * SECOND, 30 * HOUR, 3 * DAY].map(waitWords))
      .toEqual(['1 second', '2 seconds', '61 seconds', '2 minutes', '15 minutes', '12 hours', '30 hours', '3 days']);
  });
});

describe('what is left of a day', () => {
  it.each([
    ['Salesforce', { 'Sforce-Limit-Info': 'api-usage=10018/100000' }, { left: 89_982, of: 100_000 }],
    ['Salesforce, beside what one app may use', { 'Sforce-Limit-Info': 'per-app-api-usage=17/250(appName=sample); api-usage=25/5000' }, { left: 4_975, of: 5_000 }],
    ['Salesforce, which lets a company go over', { 'Sforce-Limit-Info': 'api-usage=100012/100000' }, { left: 0, of: 100_000 }],
    ['Xero on its free plan', { 'X-DayLimit-Remaining': '700', 'X-MinLimit-Remaining': '59' }, { left: 700, of: 1_000 }],
    ['Xero on another', { 'X-DayLimit-Remaining': '4100' }, { left: 4_100, of: 5_000 }],
    ['only what one app may use', { 'Sforce-Limit-Info': 'per-app-api-usage=17/250(appName=sample)' }, undefined],
    ['a window of seconds', { 'x-ratelimit-remaining': '3' }, undefined],
    ['a word', { 'X-DayLimit-Remaining': 'unlimited' }, undefined],
    ['nothing', {}, undefined],
  ])('%s', (_name, headers, calls) => { expect(callsLeft(new Headers(headers as Record<string, string>))).toEqual(calls); });
});

// ───────── through the adapters ─────────

const row = { pk: 'api:crm', kind: 'api', name: 'crm', display_name: 'CRM', config_json: '{"base_url":"https://api.example.com"}',
  auth_ciphertext: 'opaque', enrolled_at: 1, updated_at: 1 } as ConnectionRow;
const call = (risk_tier = 'read') => ({ slug: 'crm', output: {}, input: {}, risk_tier }) as unknown as ResolvedCall;
const answer = (status: number, headers: Record<string, string>, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const refusedBy = async (response: Response, params: Record<string, unknown> = { method: 'GET', path: '/x' }, risk = 'read') => {
  const seen: string[] = [];
  const handler = createConnectionApiHandler({
    decodeAuth: async () => ({ type: 'bearer', token: 'secret-token-1234' }), persistAuth: async () => {}, now: () => NOW,
    observeAccess: async (_row, _auth, check) => { seen.push(check.status); },
    fetchImpl: async () => response,
  });
  const error = await handler(row, params, call(risk)).then(() => undefined, (e: unknown) => e as IngredientError);
  return { error, seen };
};

it('says what is left of the day with each answer, a refusal included', async () => {
  const noted: unknown[] = [];
  const left = (status: number, calls?: number) => createConnectionApiHandler({
    decodeAuth: async () => ({ type: 'bearer', token: 'secret-token-1234' }), persistAuth: async () => {},
    onCallsLeft: (name, day) => { noted.push([name, day.left]); },
    fetchImpl: async () => answer(status, calls === undefined ? {} : { 'x-daylimit-remaining': String(calls) }, {}),
  })(row, { method: 'GET', path: '/x' }, call()).catch(() => undefined);
  await left(200, 900); await left(200); await left(429, 0);
  expect(noted).toEqual([['crm', 900], ['crm', 0]]);
});

describe('a reached limit, as a run hears of it', () => {
  it.each(LIMITS.filter(([, status]) => status >= 400))('%s: API_RATE_LIMITED, and the connection is not marked', async (_name, status, headers, body, wait_ms) => {
    const { error, seen } = await refusedBy(answer(status, headers, body));
    expect(error).toMatchObject({ code: 'API_RATE_LIMITED', details: { status, refused: true } });
    expect(error!.details?.retry_after_ms).toBe(wait_ms);
    expect(seen).toEqual([]);
  });

  it.each(OTHERS.filter(([, status]) => status === 403))('%s: still the sign-in or its permissions', async (_name, status, headers, body) => {
    const { error, seen } = await refusedBy(answer(status, headers, body));
    expect(error).toMatchObject({ code: 'OAUTH_EXPIRED' });
    expect(seen).toEqual(['auth_failed']);
  });

  it('gives the vendor\u2019s words and when to try again', async () => {
    const { error } = await refusedBy(answer(403, { 'retry-after': '900' }, { message: 'You have exceeded a secondary rate limit.' }));
    expect(error!.message).toBe('crm returned 403: You have exceeded a secondary rate limit. Its limit on calls is reached; try again in 15 minutes.');
    const { error: silent } = await refusedBy(answer(403, {}, [{ message: 'TotalRequests Limit exceeded.', errorCode: 'REQUEST_LIMIT_EXCEEDED' }]));
    expect(silent!.message).toBe('crm returned 403: TotalRequests Limit exceeded. Its limit on calls is reached; it did not say when to try again.');
  });

  it('knows the limit inside an answer of 200, for a read and for a change', async () => {
    const graphql = { method: 'POST', path: '/graphql', 'body.query': 'query { orders { id } }' };
    for (const risk of ['read', 'write']) {
      const { error, seen } = await refusedBy(answer(200, {}, { data: null, ...throttled }), graphql, risk);
      expect(error).toMatchObject({ code: 'API_RATE_LIMITED', details: { status: 200, refused: true, retry_after_ms: 9640 },
        message: 'crm answered: Throttled. Its limit on calls is reached; try again in 10 seconds.' });
      expect(seen).toEqual([]);
    }
    // With data beside the error the answer is a result, as before.
    const partial = await refusedBy(answer(200, {}, { data: { orders: [] }, ...throttled }), graphql);
    expect(partial.error).toBeUndefined();
  });

  it('keeps a server error what it was, with the wait it asks for; a change stays in doubt', async () => {
    const down = () => answer(503, { 'retry-after': '300' }, {});
    expect((await refusedBy(down())).error).toMatchObject({ code: 'NETWORK_ERROR', details: { status: 503, retry_after_ms: 5 * MINUTE },
      message: expect.stringContaining('It asks to try again in 5 minutes.') });
    expect((await refusedBy(down())).seen).toEqual(['unreachable']);
    expect((await refusedBy(down(), { method: 'POST', path: '/x' }, 'write')).error).toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  });

  it('a plain web request knows GitHub\u2019s limit by its headers', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async () => answer(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800' }, {});
    try {
      const plain = { ...call(), input: { method: 'GET', url: 'https://api.example.com/releases' }, adapter: 'http' } as unknown as ResolvedCall;
      await expect(executeHTTP(plain)).rejects.toMatchObject({ code: 'API_RATE_LIMITED', details: { retry_after_ms: 30 * MINUTE } });
    } finally { globalThis.fetch = original; }
  });
});
