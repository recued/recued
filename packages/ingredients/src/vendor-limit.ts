/** D-437 §4.7 — a vendor's "not now", told apart from its "you may not", and how long it asks to wait. One reader for
 *  every adapter.
 *
 *  Until 2026-12-29 only HTTP 429 counted as a limit. Google, Salesforce and GitHub answer 403, which was read as a
 *  sign-in that no longer works: the owner was told to reconnect, which changes nothing, and a schedule stopped at its
 *  first failure.
 *
 *  ⛔ NEVER BY 403 ALONE. A missing permission is a 403 too, and waiting does not help there. Only the vendor's own code
 *  word or header counts. Google calls many things a limit that no waiting clears: a full disk (`storageQuotaExceeded`),
 *  a folder with too many files (`numChildrenInNonRootLimitExceeded`), a service that is not switched on
 *  (`accessNotConfigured`, filed under usage limits).
 *  ⛔ NOR BY A PHRASE. MusicBrainz tells a caller that gives no name "Your requests are being throttled". Two whole
 *  phrases are the exception, where the message can be all there is to go by: GitHub's secondary limit, and the sentence
 *  Google sends for a used-up quota (received from Gmail with 403, 2026-11-28).
 *
 *  The words come from the vendors' documentation, read 2026-12-29. */
import { IngredientError } from './types.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const CODES: ReadonlySet<unknown> = new Set([
  // Google, `error.errors[].reason` with 403, and `error.details[].reason` where it answers in its newer form.
  'rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'sharingRateLimitExceeded',
  'RATE_LIMIT_EXCEEDED',
  // Salesforce, `[].errorCode` with 403.
  'REQUEST_LIMIT_EXCEEDED',
  // GraphQL, `errors[].extensions.code`: Shopify with 200, Linear with 400 until it changed to 429.
  'THROTTLED', 'RATELIMITED',
]);

const LIMIT_PHRASES = /secondary rate limit|^Quota exceeded for quota metric /iu;

/** Meta's numbers, in `error.code` beside its `fbtrace_id`: too much asked by the app, the person, the Page or the
 *  business. A number alone says nothing: another app's 4 can mean anything. */
const META_CODES: ReadonlySet<unknown> = new Set([
  4, 17, 32, 341, 613, 80_000, 80_001, 80_002, 80_003, 80_004, 80_005, 80_006, 80_008, 80_009, 80_014,
]);

/** HubSpot gives no time but names the window its limit counts in, in `policyName` (`SECONDLY` received 2026-12-29). Its
 *  day ends at midnight where the account is, and the answer does not say where. */
const HUBSPOT_WINDOWS: ReadonlyMap<unknown, number> = new Map([['SECONDLY', 1000], ['TEN_SECONDLY_ROLLING', 10_000]]);

/** Some allowances are counted by the month. A longer wait than that is a mistake in the answer. */
const WAIT_MAX_MS = 31 * 24 * 60 * 60 * 1000;

/** What the reader needs of an answer's headers. */
type HeaderReader = Pick<Headers, 'get'>;

export interface VendorLimit {
  /** How long the vendor asks to wait. Absent when it does not say. */
  readonly wait_ms?: number;
}

/** An answer's body, parsed where the caller has its text. */
const parsed = (body: unknown): unknown => {
  if (typeof body !== 'string') return body;
  try { return JSON.parse(body) as unknown; } catch { return undefined; }
};

/** The errors in an answer's body, wherever the vendor keeps them: a list (Salesforce), `errors` (GraphQL), `error` and
 *  the lists inside it (Google, Meta), or the body itself (GitHub). */
const errorsIn = (body: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(body)) return body.filter(isRecord);
  if (!isRecord(body)) return [];
  const { error, errors } = body;
  return [body, error, errors, ...(isRecord(error) ? [error.errors, error.details] : [])].flat().filter(isRecord);
};

/** How long an answer asks to wait, in milliseconds, or undefined when it does not say. */
export const waitAsked = (headers: HeaderReader, body: unknown, now: number): number | undefined => {
  const usable = (ms: number): number | undefined =>
    Number.isFinite(ms) && ms > 0 && ms <= WAIT_MAX_MS ? Math.ceil(ms) : undefined;

  const after = headers.get('retry-after')?.trim();
  if (after) return usable(/^\d+(?:\.\d+)?$/u.test(after) ? Number(after) * 1000 : Date.parse(after) - now);

  // The same header is a point in time at GitHub (seconds) and a number of seconds at Pipedrive. While there are calls
  // left in its window it belongs to another limit than the one that was reached.
  const left = headers.get('x-ratelimit-remaining');
  const reset = Number(headers.get('x-ratelimit-reset') ?? Number.NaN);
  if (reset > 0 && (left === null || Number(left) === 0)) {
    return usable(reset > 1e12 ? reset - now : reset > 1e9 ? reset * 1000 - now : reset * 1000);
  }

  const hubspotWindow = isRecord(body) ? HUBSPOT_WINDOWS.get(body.policyName) : undefined;
  if (hubspotWindow !== undefined) return hubspotWindow;

  // Shopify: what the call costs, what is there, and how much comes back each second.
  const extensions = isRecord(body) ? body.extensions : undefined;
  const cost = isRecord(extensions) ? extensions.cost : undefined;
  const status = isRecord(cost) ? cost.throttleStatus : undefined;
  if (!isRecord(cost) || !isRecord(status)) return undefined;
  return usable(((Number(cost.requestedQueryCost) - Number(status.currentlyAvailable)) / Number(status.restoreRate)) * 1000);
};

/** The limit an answer reports, or undefined when it reports something else.
 *
 *  Ask it about an answer that is not a result: an error status, or GraphQL without `data`. `answer` is the body, parsed
 *  or as text, or undefined where the caller does not read it; the headers alone know GitHub and every 429. */
export const vendorLimit = (status: number, headers: HeaderReader, answer: unknown, now: number): VendorLimit | undefined => {
  const body = parsed(answer);
  const errors = errorsIn(body);
  const named = errors.some(error => CODES.has(error.reason) || CODES.has(error.errorCode)
    || (isRecord(error.extensions) && CODES.has(error.extensions.code))
    || (typeof error.fbtrace_id === 'string' && META_CODES.has(error.code)));
  const refusedForNow = status === 403 && (Boolean(headers.get('retry-after')) || headers.get('x-ratelimit-remaining') === '0'
    || errors.some(error => typeof error.message === 'string' && LIMIT_PHRASES.test(error.message)));
  if (status !== 429 && !named && !refusedForNow) return undefined;
  const wait_ms = waitAsked(headers, body, now);
  return wait_ms === undefined ? {} : { wait_ms };
};

/** What is left of the calls a vendor allows in a day. All programs of the company draw on them. */
export interface CallsLeft {
  readonly left: number;
  /** How many a day has. */
  readonly of: number;
}

/** What an answer says of the day's calls, at the vendors that say it with each one and where an import can use them up:
 *  - Salesforce: `Sforce-Limit-Info: api-usage=10018/100000`, used and allowed in the last 24 hours. What it says of one app
 *    (`per-app-api-usage`) is another number.
 *  - Xero: `X-DayLimit-Remaining`. It does not say how many there are in all: 1,000 on its free plan, 5,000 on the others.
 *  Pipedrive says nothing of its day, and Zoho only once half of it is used. HubSpot has 250,000 calls a day and more. */
export const callsLeft = (headers: HeaderReader): CallsLeft | undefined => {
  const [, used, of] = /(?:^|[;\s])api-usage=(\d+)\/(\d+)/u.exec(headers.get('sforce-limit-info') ?? '') ?? [];
  if (of !== undefined) return { left: Math.max(0, Number(of) - Number(used)), of: Number(of) };
  const xero = headers.get('x-daylimit-remaining')?.trim();
  return xero && /^\d+$/u.test(xero) ? { left: Number(xero), of: Number(xero) > 1000 ? 5000 : 1000 } : undefined;
};

/** A wait as a person reads it, rounded up: a call made on the minute that was named must not come too early. */
export const waitWords = (ms: number): string => {
  const [size, unit] = ms <= 90_000 ? [1000, 'second'] : ms <= 90 * 60_000 ? [60_000, 'minute']
    : ms <= 36 * 3_600_000 ? [3_600_000, 'hour'] : [86_400_000, 'day'];
  const count = Math.ceil(ms / size);
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
};

/** The error for a reached limit. `answered` is what the adapter says of any refusal: who answered what.
 *  ⚠ Model-facing (chat-prompt log): an AI that reads it should wait or say so, never ask the owner to reconnect. */
export const limitReached = (answered: string, limit: VendorLimit, details: Record<string, unknown>): IngredientError =>
  new IngredientError(
    'API_RATE_LIMITED',
    `${answered.replace(/[.\s]+$/u, '')}. Its limit on calls is reached; ${limit.wait_ms === undefined
      ? 'it did not say when to try again' : `try again in ${waitWords(limit.wait_ms)}`}.`,
    { ...details, ...(limit.wait_ms === undefined ? {} : { retry_after_ms: limit.wait_ms }) },
  );
