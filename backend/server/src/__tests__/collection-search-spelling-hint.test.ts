/** `mail.search` and `calendar.search` say what they did with a word no record
 *  holds — and name the spelling on file when one is close.
 *
 *  ⛔ These stores RELAX a miss: a word their index does not hold is dropped and
 *  the rest is searched, so "Castelanos invoice" came back as every invoice, from
 *  every sender, looking like an answer. The hint is the only place that says the
 *  name was dropped. Through real mail and calendar collections and the handlers'
 *  own wrappers. */

import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import type { CalendarCollectionCaps } from '@recued/contracts';

import { buildChatTier1Handlers } from '../chat-tool-handlers.js';
import { createCalendarCollection } from '../collections/calendar/calendar-collection.js';
import { createLocalCalendarProvider } from '../collections/calendar/local-provider.js';
import { createInstanceStore } from '../collections/instance-store.js';
import { createMailCollection } from '../collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import type { Collection } from '../collections/types.js';
import { createBlobStore } from '../storage/blob-store.js';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const done of cleanups.splice(0).reverse()) await done(); });

const NOW = 1_800_000_000_000;
const QUOTA = 1 << 26;

const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'spelling-hint-'));
  const db = new Database(':memory:');
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return { db, dir };
};

const mailbox = (slug: string, mails: Record<string, string>, sharedThread = false): Collection => {
  const { db, dir } = scratch();
  const mail = createMailCollection({
    db, blobs: createBlobStore(dir),
    gate: { addUsed: () => {}, getUsed: () => 0 } as never,
    bus: createWarehouseEventBus(), slug,
    provider: { start: async () => {}, stop: async () => {} } as never,
    config: () => ({ backfill_days: 3650, retention_days: 3650, quota_bytes: QUOTA }),
  });
  Object.entries(mails).forEach(([id, body], i) => {
    mail.upsert({
      record_id: `mail:${slug}-${id}`,
      hot_fields: { subject: id, from: `${id}@sender.test`, to: ['me@e.com'], cc: [], thread_id: sharedThread ? 'one' : `T-${id}` },
      received_at: NOW - i * 3_600_000, modified_at: NOW - i * 3_600_000,
      body_inline: body, size_bytes: body.length, source_id: slug,
    } as never);
  });
  return mail as unknown as Collection;
};

const calendar = (slug: string, events: Array<string | { summary: string; description?: string; calendar_id?: string }>): Collection => {
  const { db, dir } = scratch();
  const instances = createInstanceStore({ db });
  instances.upsert({
    platform: 'calendar', slug, adapter_type: 'local', config: {},
    caps: { read: 'yes', search: 'local' } as CalendarCollectionCaps,
    auth_state: 'healthy', last_synced_at: null,
  });
  const collection = createCalendarCollection({
    db, blobs: createBlobStore(dir),
    gate: createStorageGate({ quota: QUOTA, reservePct: 10, surface: `collection:calendar:${slug}` }),
    bus: createWarehouseEventBus(), slug,
    provider: createLocalCalendarProvider({ slug, now: () => NOW, readEvent: () => null }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: QUOTA, expansion_past_days: 30, expansion_future_days: 90 }),
    instances,
  });
  cleanups.push(() => collection.close());
  events.forEach((event, i) => {
    const { summary, description, calendar_id = 'primary' } = typeof event === 'string' ? { summary: event } : event;
    collection.table.upsert({
      event: {
        source_id: `ev${i}`, ical_uid: `ev${i}@x`, calendar_id, summary, description,
        start_at: NOW + i * 86_400_000, end_at: NOW + i * 86_400_000 + 3_600_000, timezone: 'UTC',
        is_all_day: false, status: 'confirmed', attendees: [], created_at: NOW, updated_at: NOW,
      },
      size_bytes: 20, body_inline: description, now: NOW,
    } as never);
  });
  return collection as unknown as Collection;
};

const tools = (...collections: Collection[]) => {
  const registry = createCollectionRegistry();
  for (const c of collections) registry.register(c as never);
  const handlers = buildChatTier1Handlers({
    getContactStore: () => undefined,
    getCollectionRegistry: () => registry,
    getAuditLog: () => undefined,
    getEnrichmentStore: () => undefined,
    getRecipeStore: () => ({ ids: () => [], get: () => null, getStored: () => null, listStored: () => [] }) as never,
    getExecutorConfig: () => ({ manifests: { get: () => null } }) as never,
    getExecuteRecipe: () => undefined,
  } as never) as Record<string, (a: unknown, c: unknown) => Promise<unknown>>;
  const ctx = { channel: 'internal_function_call', session_id: 'S', turn_id: 'T', time_zone: 'America/Los_Angeles' } as never;
  const call = async (tool: string, args: Record<string, unknown>) => {
    const r = await handlers[tool]!({ limit: 20, ...args }, ctx) as { ok: boolean; result: { matches: { source_id: string; when?: string; received_at?: number }[]; more_matches: boolean; hint?: string; language_hint?: string } };
    expect(r.ok).toBe(true);
    return r.result;
  };
  return { mail: (args: Record<string, unknown>) => call('mail.search', args), calendar: (args: Record<string, unknown>) => call('calendar.search', args) };
};

const INBOX = {
  castellanos: 'Invoice for the March lease. Regards, Ana Castellanos',
  carlease: 'Invoice 2026-118 for your car lease, due on the 1st.',
  acme: 'Acme invoice for the printer cartridges.',
};

/** Found 2026-12-26: "Has my tax refund been paid?" was answered "Yes", from a shirt shop's refund. */
describe('mail.search — words that no email holds together', () => {
  const SHOP = { refund: 'We sent 35 pounds back to your card, your refund is on its way.', tax: 'Please come to our office to go through your tax return.', bike: 'Your bike is ready.' };
  const REST = ' holds all of these words; each result holds only some. One of them is not the answer just because it is the only one. If it does not say that it is what '
    + "was asked about, begin your reply with what you did not find, then name that email, its sender's address and what it leaves open.";

  it('says so, and what one that holds some of them is worth', async () => {
    const { mail } = tools(mailbox('inbox', SHOP));
    const found = await mail({ query: 'tax refund' });
    expect(found.matches).toHaveLength(2);
    expect(found.hint).toBe(`No email${REST}`);
    // It knows only of the dates it looked in.
    expect((await mail({ query: 'tax refund', since: NOW - 86_400_000 })).hint).toBe(`No email within these dates${REST}`);
  });

  it('⛔ never where one holds them all, also one that the limit cut off or that is in a mailbox not asked', async () => {
    const { mail } = tools(mailbox('inbox', SHOP), mailbox('work', { paid: 'Your tax refund was paid today.' }));
    for (const args of [{}, { limit: 1 }, { slug: 'inbox' }]) expect(await mail({ query: 'tax refund', ...args }), JSON.stringify(args)).not.toHaveProperty('hint');
  });

  it('nor of one word, of words joined by OR, or of a search without words', async () => {
    const { mail } = tools(mailbox('inbox', SHOP));
    for (const args of [{ query: 'refund' }, { query: 'tax OR refund' }, {}]) expect(await mail(args), JSON.stringify(args)).not.toHaveProperty('hint');
  });
});

describe('mail.search — words within dates', () => {
  const hour = 3_600_000;
  it('applies the lower and upper bounds before the page limit, including after relaxing a word', async () => {
    const { mail } = tools(mailbox('work', Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['mail' + i, 'Renewal']))));
    const since = NOW - 27 * hour;
    for (const query of ['renewal', 'renew']) {
      const page = await mail({ query, since, until: since + hour, limit: 4 });
      expect(page.matches.map(m => m.received_at)).toEqual([since]);
      expect(page.more_matches).toBe(false);
    }
  });

  it('says that there is one outside the dates, and its day, but not when there is none at all', async () => {
    const { mail } = tools(mailbox('work', { a: 'Renewal', b: 'Lunch' }), mailbox('home', { c: 'Lunch', d: 'Music', e: 'Renewal' }));
    const day = new Date(NOW).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    const missed = await mail({ query: 'renewal', since: NOW + hour });
    expect(missed.matches).toEqual([]);
    expect(missed.hint).toMatch(new RegExp(`^No match within these dates\\. Emails match outside them, the best one from [A-Z][a-z]+day ${day}\\. The dates may be wrong\\.`, 'u'));
    for (const other of [{ query: 'renewal' }, { query: 'renewal', until: NOW + hour }, { query: 'passport', since: NOW + hour }, { since: NOW + hour }]) {
      expect((await mail(other)).hint ?? '', JSON.stringify(other)).not.toMatch(/within these dates/u);
    }
  });

  it('keeps both partial matches and extra thread context in the same range', async () => {
    const { mail } = tools(mailbox('work', {
      new: 'An unrelated reply', correction: 'Renewal price', asked: 'Renewal notice', old: 'Notice attached',
    }, true));
    vi.stubEnv('RECUED_PARTIAL_SLOTS', '1');
    try {
      const page = await mail({ query: 'renewal notice', since: NOW - 2 * hour, until: NOW });
      expect(page.matches.map(m => m.received_at).sort()).toEqual([NOW - 2 * hour, NOW - hour]);
    } finally { vi.unstubAllEnvs(); }
  });
});

describe('mail.search — a word no email holds', () => {
  it('⛔ says the results match only the other words, and names the spelling on file', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    const result = await mail({ query: 'Castelanos invoice' });
    // The store dropped the name and answered with every invoice.
    expect(result.matches.length).toBe(3);
    expect(result.hint).toBe('No email holds "Castelanos", so the results below match only the other '
      + 'words in the query. "Castellanos" is in 1 email. If that is who or what the owner meant, '
      + 'search again for "Castellanos", and begin your answer by telling the owner you read '
      + '"Castelanos" as "Castellanos": it may be a different name.');
  });

  it('⛔ with nothing close on file, still says the rows are not about that word', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    const result = await mail({ query: 'Zylberstein invoice' });
    expect(result.matches.length).toBe(3);
    expect(result.hint).toBe('No email holds "Zylberstein", so the results below match only the other '
      + 'words in the query. Do not answer as if they were about "Zylberstein".');
  });

  /** Found 2026-12-26: "car insurance renewal" was answered as "renewed", from an email that never says insurance. */
  it('⛔ still says it of a word with nothing close beside one that has it', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    const result = await mail({ query: 'Zylberstein Castelanos invoice' });
    expect(result.matches.length).toBe(3);
    expect(result.hint).toMatch(/^No email holds "Zylberstein" or "Castelanos", so .* Do not answer as if they were about "Zylberstein"\. "Castellanos" is in 1 email\./u);
  });

  it('names the spelling on file when nothing matched at all', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    const result = await mail({ query: 'Castelanos' });
    expect(result.matches).toEqual([]);
    expect(result.hint).toMatch(/^No email holds "Castelanos"\. "Castellanos" is in 1 email\. If that is who or what the owner meant/u);
  });

  it('under a missed word names the languages the emails are in, and only them', async () => {
    const letters = { tandarts: 'Beste Robin, uw afspraak bij de tandarts is op dinsdag 19 januari om 10.30 uur.',
      gas: 'Guten Tag, wir buchen den Betrag für Ihren Vertrag am 15. Januar von Ihrem Konto ab.',
      dinner: 'Shall we have dinner on Friday? I will bring the salad and a book for you.', hair: 'Your appointment at the hair salon is on Friday.' };
    const { mail } = tools(mailbox('inbox', letters));
    const miss = await mail({ query: 'dentist' });
    expect(miss.matches).toEqual([]);
    expect(miss.language_hint).toMatch(/emails here are in English, (?:Dutch and German|German and Dutch)\. .*joined by OR; a star .*\. Names and numbers stay/u);
    // The word that is there answers with the hairdresser: the missing one may still stand in another language.
    const half = await mail({ query: 'dentist appointment' });
    expect(half.matches).toHaveLength(1);
    expect(half.language_hint).toBe(miss.language_hint);
    // The search it asks for finds the letter, and is not asked for again.
    const found = await mail({ query: 'dentist OR Zahnarzt OR tandarts' });
    expect(found.matches).toHaveLength(1);
    expect((await mail({ query: 'dentist OR Zahnarzt* OR tandart*' })).matches).toHaveLength(1);   // the star it speaks of
    expect(found).not.toHaveProperty('language_hint');
    expect(await mail({ query: 'plumber OR Klempner OR loodgieter' })).not.toHaveProperty('language_hint');
    expect(await mail({ query: 'plumber OR(Klempner)OR(loodgieter)' })).not.toHaveProperty('language_hint');
    expect(await mail({ query: '"plumber OR loodgieter"' })).toHaveProperty('language_hint');   // these words in this order, not either of them
    for (const fine of [{ query: 'tandarts' }, {}]) expect(await mail(fine)).not.toHaveProperty('language_hint');
  });

  it('names one language as a fact and asks for no second search; none it cannot tell', async () => {
    expect((await tools(mailbox('inbox', { carmen: 'Buenos días: le envío la factura por la reparación del grifo de la cocina.' })).mail({ query: 'invoice' })).language_hint)
      .toBe('As far as can be told, the newest emails here are in Spanish.');
    expect(await tools(mailbox('inbox', { keys: 'Keys' })).mail({ query: 'invoice' })).not.toHaveProperty('language_hint');
  });

  it('leaves the explicit empty alone when nothing matched and nothing is close', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    const result = await mail({ query: 'Zylberstein' });
    expect(result.matches).toEqual([]);
    expect(result.hint).toMatch(/^mail\.search found nothing/u);
  });

  it('says nothing when every word is on file', async () => {
    const { mail } = tools(mailbox('inbox', INBOX));
    expect((await mail({ query: 'Castellanos invoice' })).hint).toBeUndefined();
  });

  it('⛔ leaves a word that another mailbox holds', async () => {
    const { mail } = tools(mailbox('inbox', INBOX), mailbox('work', { kestral: 'Kestral invoice for the offsite.' }));
    const result = await mail({ query: 'Kestral invoice' });
    expect(result.hint ?? '').not.toContain('No email holds');
  });

  it('says nothing for a search narrowed to one mailbox — the word may be in another', async () => {
    const { mail } = tools(mailbox('inbox', INBOX), mailbox('work', { castellanos: 'Castellanos lease renewal' }));
    const result = await mail({ query: 'Castelanos invoice', slug: 'inbox' });
    expect(result.hint ?? '').not.toContain('No email holds');
  });

  it('⛔ fails closed: a mailbox that cannot check its words means no hint at all', async () => {
    const real = mailbox('inbox', INBOX);
    const legacy = { ...real, slug: 'legacy', search: () => [], checkSpelling: undefined } as unknown as Collection;
    const { mail } = tools(real, legacy);
    const result = await mail({ query: 'Castelanos invoice' });
    expect(result.hint ?? '').not.toContain('No email holds');
  });
});

describe('calendar.search — a word no event holds', () => {
  it('names only event languages on a miss, including a dropped word, and the suggested OR search finds the event', async () => {
    const { calendar: search } = tools(
      mailbox('inbox', { client: 'Rendez-vous pour la visite de votre maison' }),
      calendar('work', ['Team lunch for the new project with our client']),
      calendar('home', [{ summary: 'Checkup', description: 'Beste Robin, uw afspraak bij de tandarts is op dinsdag om tien uur.' }]),
    );
    const miss = await search({ query: 'dentist' });
    expect(miss.matches).toEqual([]);
    expect(miss.language_hint).toMatch(/calendar events here are in (English and Dutch|Dutch and English)\. .*joined by OR/u);
    expect(miss.language_hint).not.toMatch(/Robin|tandarts|French|client/u);
    const partial = await search({ query: 'dentist lunch' });
    expect(partial.matches).toHaveLength(1);
    expect(partial.language_hint).toBe(miss.language_hint);
    const retry = await search({ query: 'dentist OR tandart*' });
    expect(retry.matches).toHaveLength(1);
    expect(retry).not.toHaveProperty('language_hint');
    expect((await search({ query: 'dentist', slug: 'home' })).language_hint).toMatch(/in Dutch\.$/u);
    for (const query of ['doctor OR arts', 'lunch', '']) {
      expect(await search({ query })).not.toHaveProperty('language_hint');
    }
  });

  it('samples only the requested calendar and time window, and skips an inconclusive sample', async () => {
    const { calendar: search } = tools(calendar('work', [
      'Team lunch for the new project with our client',
      'Besprechung mit dem Kunden über die neue Werkstatt',
      { summary: 'Rendez-vous pour la visite de votre maison', calendar_id: 'other' },
      'Sync',
    ]));
    expect((await search({ query: 'dentist', calendar_id: 'other' })).language_hint).toMatch(/in French\.$/u);
    const scoped = { query: 'dentist', calendar_id: 'primary', since: NOW + 86_400_000 };
    expect((await search(scoped)).language_hint).toBe('As far as can be told, the newest calendar events here are in German.');
    expect(await search({ ...scoped, start_since: NOW + 3 * 86_400_000 })).not.toHaveProperty('language_hint');
    expect(await search({ ...scoped, until: scoped.since })).not.toHaveProperty('language_hint');
  });

  it('names the spelling on file when nothing matched', async () => {
    const { calendar: search } = tools(calendar('default', ['Thornbury allotment visit', 'Dentist']));
    const result = await search({ query: 'Thornbry' });
    expect(result.matches).toEqual([]);
    expect(result.hint).toBe('No calendar event holds "Thornbry". "Thornbury" is in 1 calendar event. '
      + 'If that is who or what the owner meant, search again for "Thornbury", and begin your answer by '
      + 'telling the owner you read "Thornbry" as "Thornbury": it may be a different name.');
  });

  it('⛔ says the results match only the other words when the store relaxed the miss', async () => {
    const { calendar: search } = tools(calendar('default', ['Thornbury allotment visit', 'Site visit with the builder']));
    const result = await search({ query: 'Thornbry visit' });
    expect(result.matches.length).toBe(2);
    expect(result.hint).toMatch(/^No calendar event holds "Thornbry", so the results below match only the other words in the query\. "Thornbury" is in 1 calendar event\./u);
  });
});

describe('calendar.search — words within dates', () => {
  const day = 86_400_000;

  it('finds meetings at the end of a 41-day run before cutting the page, including the first instant and excluding the last', async () => {
    const { calendar: search } = tools(calendar('work', Array(41).fill('Team meeting')));
    const result = await search({ query: 'meeting', start_since: NOW + 39 * day, start_until: NOW + 40 * day });
    expect(result.matches.map(m => m.source_id)).toEqual(['ev39']);
    expect(result.more_matches).toBe(false);
    expect(result.hint).toBeUndefined();
    expect((await search({ query: 'meeting', since: NOW + 40 * day })).matches.map(m => m.source_id)).toEqual(['ev40']);
    expect((await search({ query: 'meeting' })).matches).toHaveLength(20);
  });

  it('keeps the requested calendar and dates even on a relaxed retry and counts only a further matching row', async () => {
    const { calendar: search } = tools(calendar('work', [
      { summary: 'Meeting', calendar_id: 'family' }, 'Meetings', 'Meetings', 'Meeting',
    ]));
    const args = { query: 'meeting', calendar_id: 'primary', until: NOW + 3 * day, limit: 2 };
    const result = await search(args);
    expect(result.matches.map(m => m.source_id).sort()).toEqual(['ev1', 'ev2']);
    expect(result.more_matches).toBe(false);
    expect((await search({ ...args, limit: 1 })).more_matches).toBe(true);
    expect((await search({ query: 'meeting', calendar_id: 'family' })).matches.map(m => m.source_id)).toEqual(['ev0']);
  });

  it('gives the nearest of many meetings with one name first, in whatever order they were saved or changed', async () => {
    const shuffled = Array.from({ length: 60 }, (_, i) => (i * 37) % 60);
    const work = calendar('work', []); shuffled.forEach((n) => { (work as unknown as { table: { upsert: (row: unknown) => void } }).table.upsert({ event: {
      source_id: `ev${n}`, ical_uid: `ev${n}@x`, calendar_id: 'primary', summary: 'Planning', start_at: NOW + n * day, end_at: NOW + n * day + 3_600_000, timezone: 'UTC',
      is_all_day: false, status: 'confirmed', attendees: [], created_at: NOW, updated_at: NOW + n }, size_bytes: 20, now: NOW }); });
    const next = async (limit: number) => (await tools(work).calendar({ query: 'planning', since: NOW + 7 * day, limit }));
    expect((await next(5)).matches.map(m => m.source_id)).toEqual(['ev7', 'ev8', 'ev9', 'ev10', 'ev11']);
    // One place only: the meeting that was changed last (ev59) does not take it.
    expect(await next(1)).toMatchObject({ matches: [{ source_id: 'ev7' }], more_matches: true });
  });

  it('on a miss counts across sources and gives just the nearest time on the turn clock, within the chosen calendar', async () => {
    const { calendar: search } = tools(
      calendar('work', ['Checkup with Jo', 'Personal checkup', 'Lunch', { summary: 'Checkup', calendar_id: 'family' }]),
      calendar('home', ['Lunch', 'Music', 'Dinner', 'Private checkup with Mia']),
    );
    const args = { query: 'checkup', calendar_id: 'primary' };
    const nearest = (await search({ ...args, since: NOW + 3 * day })).matches[0]!.when;
    const result = await search({ ...args, since: NOW + 2 * day, until: NOW + 3 * day, limit: 1 });
    expect(result.matches).toEqual([]);
    expect(result.more_matches).toBe(false);
    expect(result.hint).toContain('3 events');
    expect(nearest).toContain('UTC-08:00');
    expect(result.hint).toContain(nearest);
    expect(result.hint).toMatch(/dates may be wrong/iu);
    expect(result.hint).not.toMatch(/private|Mia|personal|Jo|checkup/iu);
    expect((await search({ ...args, since: NOW + 2 * day })).hint).toBeUndefined();
    expect((await search({ ...args, calendar_id: 'unused', until: NOW })).hint).not.toMatch(/dates may be wrong/iu);
    expect((await search({ ...args, since: NOW + 4 * day })).hint).toContain(nearest);
    expect((await search({ ...args, until: NOW })).hint).toContain('3 events');
    expect((await search({ ...args, calendar_id: 'family', until: NOW })).hint).toContain('1 event matches');
  });

  it('counts a plural outside the dates but never calls a hit on only the remaining words a date mistake', async () => {
    const { calendar: search } = tools(calendar('work', ['Rehearsals']));
    expect((await search({ query: 'rehearsal' })).matches).toHaveLength(1);
    expect((await search({ query: 'rehearsal', until: NOW })).hint).toContain('1 event matches');
    expect((await search({ query: 'brass rehearsal', until: NOW })).hint).not.toContain('dates may be wrong');
  });
});
