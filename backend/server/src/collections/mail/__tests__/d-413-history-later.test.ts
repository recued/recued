/** D-413 slice 3, part 3 — the same year setting, later (ruling 4): where a mailbox's mail starts, moving that start
 *  further back (a re-list from the new start to the old one, then a restart). Ruling 6 (2026-12-05): no count first.
 */
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { FileCollectionCaps, MailFirstRead, MailHistoryStart } from '@recued/contracts';

import { createInstanceStore } from '../../instance-store.js';
import { handleMailList, type MailEnrollDeps } from '../enroll.js';
import { mailHistoryOf, parseMailHistoryRequest, setMailHistoryFrom } from '../history.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const DAY = 86_400_000;
const CAPS: FileCollectionCaps = { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' };

const codeOf = (run: () => unknown): string | undefined => {
  try { run(); } catch (err) { return (err as { code?: string }).code; }
  return undefined;
};

describe('where a mailbox\'s mail starts', () => {
  it('its year setting: a date, or all mail', () => {
    expect(mailHistoryOf({ history_from: NOW - 3650 * DAY }, NOW)).toEqual({ from: NOW - 3650 * DAY });
    expect(mailHistoryOf({ history_from: 'all' }, NOW)).toEqual({ from: null });
  });

  it('for a mailbox enrolled before slice 3, its window counted back from now: 400 days when it stored none', () => {
    expect(mailHistoryOf({ backfill_days: 30 }, NOW)).toEqual({ from: NOW - 30 * DAY });
    expect(mailHistoryOf({}, NOW)).toEqual({ from: NOW - 400 * DAY });
    expect(mailHistoryOf(undefined, NOW)).toEqual({ from: NOW - 400 * DAY });
  });

  it('a purge\'s later date, which it says; a date no later than the start changes nothing', () => {
    expect(mailHistoryOf({ history_from: NOW - 3650 * DAY, sync_from: NOW - 100 * DAY }, NOW)).toEqual({ from: NOW - 100 * DAY, purged: true });
    expect(mailHistoryOf({ history_from: 'all', sync_from: NOW - 100 * DAY }, NOW)).toEqual({ from: NOW - 100 * DAY, purged: true });
    expect(mailHistoryOf({ history_from: NOW - 10 * DAY, sync_from: NOW - 100 * DAY }, NOW)).toEqual({ from: NOW - 10 * DAY });
    expect(mailHistoryOf({ history_from: NOW - 10 * DAY, sync_from: NOW - 10 * DAY }, NOW)).toEqual({ from: NOW - 10 * DAY });
  });
});

describe('a history request', () => {
  it('names a mailbox and a start: a date no later than now, or all mail', () => {
    expect(parseMailHistoryRequest({ slug: 'work', history_from: 'all' }, NOW)).toEqual({ slug: 'work', from: 'all' });
    expect(parseMailHistoryRequest({ slug: 'work', history_from: NOW - DAY }, NOW)).toEqual({ slug: 'work', from: NOW - DAY });
    for (const args of [null, {}, { slug: '', history_from: 'all' }, { slug: 'work' }, { slug: 'work', history_from: 'some' },
      { slug: 'work', history_from: 0 }, { slug: 'work', history_from: 1.5 }, { slug: 'work', history_from: NOW + 2 * DAY }]) {
      expect(codeOf(() => parseMailHistoryRequest(args, NOW))).toBe('bad_request');
    }
  });
});

describe('moving a mailbox\'s start further back', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

  const stack = (config: Record<string, unknown>, adapter = 'gmail') => {
    const db = new Database(':memory:');
    dbs.push(db);
    const instances = createInstanceStore({ db, now: () => NOW });
    instances.upsert({ platform: 'mail', slug: 'work', adapter_type: adapter, config, caps: CAPS, auth_state: 'healthy', last_synced_at: NOW });
    const events: string[] = [];
    const atStop: Array<Record<string, unknown>> = [];
    let restartFails = false;
    const deps = {
      instances,
      now: () => NOW,
      authenticationChange: {
        async stop(slug: string) { events.push(`stop:${slug}`); atStop.push({ ...instances.get('mail', slug)!.config }); },
        async restart(slug: string) { events.push(`restart:${slug}`); if (restartFails) throw new Error('vault locked'); },
      },
    };
    return {
      deps, events, atStop,
      config: () => instances.get('mail', 'work')!.config as Record<string, unknown>,
      failRestart: () => { restartFails = true; },
    };
  };

  it('re-lists from the new start to the old one, stores the start, then starts the mailbox again', async () => {
    const s = stack({ history_from: NOW - 365 * DAY });
    await expect(setMailHistoryFrom(s.deps, 'work', NOW - 1825 * DAY)).resolves.toEqual({ from: NOW - 1825 * DAY });
    expect(s.config()).toMatchObject({ history_from: NOW - 1825 * DAY, relist: { from: NOW - 1825 * DAY, until: NOW - 365 * DAY } });
    // Written before the stop, so the start that follows reads the new window, and a copy from before the old start is
    // one fetched again: old mail, never news.
    expect(s.events).toEqual(['stop:work', 'restart:work']);
    expect(s.atStop[0]).toMatchObject({ history_from: NOW - 1825 * DAY, relist: { until: NOW - 365 * DAY } });
  });

  it('all mail: everything before the old start', async () => {
    const s = stack({ history_from: NOW - 365 * DAY });
    await expect(setMailHistoryFrom(s.deps, 'work', 'all')).resolves.toEqual({ from: null });
    expect(s.config()).toMatchObject({ history_from: 'all', relist: { from: 1, until: NOW - 365 * DAY } });
  });

  it('after a purge: from the purge\'s date, which moves back with the start; all mail clears it', async () => {
    const dated = stack({ history_from: NOW - 3650 * DAY, sync_from: NOW - 100 * DAY });
    await expect(setMailHistoryFrom(dated.deps, 'work', NOW - 1825 * DAY)).resolves.toEqual({ from: NOW - 1825 * DAY });
    expect(dated.config()).toMatchObject({
      history_from: NOW - 1825 * DAY, sync_from: NOW - 1825 * DAY, relist: { from: NOW - 1825 * DAY, until: NOW - 100 * DAY },
    });
    const all = stack({ history_from: NOW - 3650 * DAY, sync_from: NOW - 100 * DAY });
    await expect(setMailHistoryFrom(all.deps, 'work', 'all')).resolves.toEqual({ from: null });
    expect(all.config()).toMatchObject({ history_from: 'all', relist: { from: 1, until: NOW - 100 * DAY } });
    expect(all.config()).not.toHaveProperty('sync_from');
  });

  it('a mailbox enrolled before slice 3: from its window counted back from now', async () => {
    const s = stack({ backfill_days: 30 });
    await setMailHistoryFrom(s.deps, 'work', NOW - 365 * DAY);
    expect(s.config()).toMatchObject({ history_from: NOW - 365 * DAY, relist: { from: NOW - 365 * DAY, until: NOW - 30 * DAY } });
  });

  it('a re-list not yet done keeps its own end: everything before it is fetched again too', async () => {
    const s = stack({ history_from: NOW - 1825 * DAY, relist: { from: NOW - 1825 * DAY, until: NOW - 365 * DAY } });
    await setMailHistoryFrom(s.deps, 'work', NOW - 3650 * DAY);
    expect(s.config().relist).toEqual({ from: NOW - 3650 * DAY, until: NOW - 365 * DAY });
  });

  it('refuses a start that is not earlier, or a mailbox that reads all its mail: nothing written, nothing restarted', async () => {
    const cases: Array<[Record<string, unknown>, MailHistoryStart]> = [
      [{ history_from: NOW - 365 * DAY }, NOW - 365 * DAY],
      [{ history_from: NOW - 365 * DAY }, NOW - 30 * DAY],
      [{ history_from: 'all' }, NOW - 3650 * DAY],
      [{ history_from: 'all' }, 'all'],
      // After a purge, the purge's date is the start.
      [{ history_from: NOW - 3650 * DAY, sync_from: NOW - 100 * DAY }, NOW - 50 * DAY],
    ];
    for (const [config, from] of cases) {
      const s = stack({ ...config });
      await expect(setMailHistoryFrom(s.deps, 'work', from)).rejects.toMatchObject({ code: 'not_earlier' });
      expect(s.config()).toEqual(config);
      expect(s.events).toEqual([]);
    }
  });

  it('refuses a mailbox that is not connected, and an account that only sends', async () => {
    const s = stack({}, 'smtp');
    await expect(setMailHistoryFrom(s.deps, 'home', 'all')).rejects.toMatchObject({ code: 'not_found' });
    await expect(setMailHistoryFrom(s.deps, 'work', 'all')).rejects.toMatchObject({ code: 'not_receiving' });
    expect(s.events).toEqual([]);
    expect(s.config()).toEqual({});
  });

  it('a start that does not happen now is no error: the re-list waits on the row for the next one', async () => {
    const s = stack({ history_from: NOW - 365 * DAY });
    s.failRestart();
    await expect(setMailHistoryFrom(s.deps, 'work', 'all')).resolves.toEqual({ from: null });
    expect(s.config()).toMatchObject({ history_from: 'all', relist: { until: NOW - 365 * DAY } });
  });
});

describe('the mailbox list', () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

  const list = async (adapter: string, config: Record<string, unknown>, firstRead: MailFirstRead | null) => {
    const db = new Database(':memory:');
    dbs.push(db);
    const instances = createInstanceStore({ db, now: () => NOW });
    instances.upsert({ platform: 'mail', slug: 'work', adapter_type: adapter, config, caps: CAPS, auth_state: 'healthy', last_synced_at: NOW });
    instances.markBackfillComplete('mail', 'work');
    const deps = {
      instances, now: () => NOW, firstRead: () => firstRead,
      accountStore: { async get() { return null; }, async set() {}, async delete() {} },
    } as unknown as MailEnrollDeps;
    return (await handleMailList(deps)).instances[0]!.sync_status;
  };

  it('shows where each mailbox\'s mail starts, and older mail coming in after its first read', async () => {
    const read: MailFirstRead = { through: NOW - 200 * DAY, read: 5, total: 50, eta_ms: 60_000, paused: false };
    await expect(list('gmail', { history_from: NOW - 3650 * DAY, sync_from: NOW - 100 * DAY }, read)).resolves.toEqual({
      access_verified: true, initial_sync_complete: true, first_read: read, history: { from: NOW - 100 * DAY, purged: true },
    });
    await expect(list('graph', { history_from: 'all' }, null)).resolves.toEqual({
      access_verified: true, initial_sync_complete: true, history: { from: null },
    });
  });

  it('shows none for an account that only sends', async () => {
    await expect(list('smtp', {}, null)).resolves.not.toHaveProperty('history');
  });
});
