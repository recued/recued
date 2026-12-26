/** Which timezone should this server use? (D-269 amended 2026-12-22.) The card's answers go through the
 *  server's own handler and store here, so what it sends is what a server takes. */

import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { ServerSchedule, ServerTimeZoneGetResponse, ServerTimeZoneSetRequest } from '@recued/contracts';

import { makeServerTimeZoneHandlers } from '../../../../../backend/server/src/server-timezone-handler.js';
import { createServerTimeZoneStore } from '../../../../../backend/server/src/storage/server-timezone-store.js';
import type { NotifyToastsMount } from '../../notify-toasts.js';
import {
  createTimezoneOffer, timezoneOfferFor, timezoneOfferText, type TimezoneOfferOptions,
} from '../timezone-offer.js';

const DECEMBER = Date.parse('2026-12-22T19:12:00Z');
const JULY = Date.parse('2026-07-01T12:00:00Z');

type Pushed = Parameters<NotifyToastsMount['push']>[0];

const realServer = (host: string) => {
  const db = new Database(':memory:');
  const store = createServerTimeZoneStore(db);
  let clock = 1_000;
  const slice = makeServerTimeZoneHandlers({ store, hostZone: () => host, now: () => (clock += 1) })!;
  const client = { instance_id: 'this-browser' } as never;
  return {
    store,
    read: () => slice.handlers['server.timezone.get']({}, client) as Promise<ServerTimeZoneGetResponse>,
    save: (args: ServerTimeZoneSetRequest) => slice.handlers['server.timezone.set'](args, client) as Promise<ServerTimeZoneGetResponse>,
  };
};

const schedule = (over: Partial<ServerSchedule>): ServerSchedule =>
  ({ schedule_id: 's', recipe_id: 'r', publisher_id: 'p', cron_expression: '0 9 * * *', enabled: true, ...over }) as ServerSchedule;

const browserStore = () => {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
};

const mount = (over: Partial<TimezoneOfferOptions> & { host?: string; browser?: string; schedules?: readonly ServerSchedule[] } = {}) => {
  const server = realServer(over.host ?? 'UTC');
  const shown: Pushed[] = [];
  const dismissed: string[] = [];
  const onSaved = vi.fn();
  const storage = browserStore();
  const offer = createTimezoneOffer({
    browserZone: () => over.browser ?? 'Asia/Tokyo',
    now: () => DECEMBER,
    read: server.read,
    save: server.save,
    listSchedules: async () => ({ schedules: over.schedules ?? [] }),
    toasts: { push: toast => `toast-${shown.push(toast)}`, dismiss: id => { dismissed.push(id); } },
    onSaved,
    storage,
    storageKey: 'offer:this-server',
    ...over,
  });
  const answer = (label: string) => shown[0]!.actions!.find(action => action.label === label)!.run();
  return { server, shown, dismissed, onSaved, storage, offer, answer };
};

describe('when the question is asked', () => {
  const unsaved = (resolved_zone: string, over: Partial<ServerTimeZoneGetResponse> = {}): ServerTimeZoneGetResponse => ({
    supports_timezone_compare: true, setting: { mode: 'fixed', zone: null, updated_at: 0 }, resolved_zone, host_zone: resolved_zone, ...over,
  });

  it('asks when nothing is saved and the clocks differ, now or later in the year', () => {
    expect(timezoneOfferFor(unsaved('UTC'), 'Asia/Tokyo', DECEMBER)).toEqual({ use: 'Asia/Tokyo', keep: 'UTC' });
    // The same reading in December, an hour apart from March.
    expect(timezoneOfferFor(unsaved('UTC'), 'Europe/London', DECEMBER)).toEqual({ use: 'Europe/London', keep: 'UTC' });
    expect(timezoneOfferFor(unsaved('America/Denver'), 'America/Phoenix', DECEMBER)).not.toBeNull();
  });

  it.each([
    ['two names for one clock', unsaved('Asia/Calcutta'), 'Asia/Kolkata'],
    ['two places on one clock', unsaved('Europe/Berlin'), 'Europe/Paris'],
    ['a zone the owner saved', unsaved('UTC', { setting: { mode: 'fixed', zone: 'UTC', updated_at: 5 } }), 'Asia/Tokyo'],
    ['a server told to follow its machine', unsaved('UTC', { setting: { mode: 'follows_host', zone: null, updated_at: 5 } }), 'Asia/Tokyo'],
    ['a server that cannot compare before saving', unsaved('UTC', { supports_timezone_compare: undefined }), 'Asia/Tokyo'],
    ['a browser that hides where it is', unsaved('America/Los_Angeles'), 'UTC'],
    ['a browser that hides where it is, spelled out', unsaved('America/Los_Angeles'), 'Etc/UTC'],
    ['a browser that names no zone', unsaved('UTC'), undefined],
    ['a server clock this browser does not know', unsaved('Mars/Olympus'), 'Asia/Tokyo'],
    ['an answer without a setting', { resolved_zone: 'UTC' }, 'Asia/Tokyo'],
    ['an empty answer', {}, 'Asia/Tokyo'],
  ] as const)('stays quiet for %s', (_name, read, browser) => {
    expect(timezoneOfferFor(read, browser, DECEMBER)).toBeNull();
  });
});

describe('what the card says', () => {
  const text = (use: string, keep: string, at = DECEMBER, schedules: readonly ServerSchedule[] | undefined = []) =>
    timezoneOfferText({ use, keep }, at, schedules);

  it('says how far the server’s clock is from this one, and which zone to pick', () => {
    expect(text('Asia/Tokyo', 'UTC')).toBe('The server’s clock is on UTC, right now 9 hours behind this browser. '
      + 'Recipes, new schedules and reminders go by the server’s clock. '
      + 'Pick the timezone you live in. It stays the same when you travel.');
    expect(text('America/New_York', 'UTC')).toContain('right now 5 hours ahead of this browser.');
    expect(text('America/New_York', 'UTC', JULY)).toContain('right now 4 hours ahead of this browser.');
    expect(text('Asia/Kolkata', 'UTC')).toContain('right now 5 hours 30 minutes behind this browser.');
    expect(text('Europe/Paris', 'UTC')).toContain('right now 1 hour behind this browser.');
    expect(text('Europe/London', 'UTC')).toContain('It reads the same as this browser’s today, but not all year.');
  });

  it('says which schedules an answer moves: those that kept no timezone, switched on and repeating', () => {
    const none = schedule({}), off = schedule({ enabled: false }), once = schedule({ mode: 'one_shot', run_at: 1 });
    const own = schedule({ time_zone: 'UTC' });
    expect(text('Asia/Tokyo', 'UTC', DECEMBER, [off, once, own])).not.toContain('no timezone');
    expect(text('Asia/Tokyo', 'UTC', DECEMBER, [none, off, once, own]))
      .toContain('1 schedule has no timezone of its own and will run on the one you pick.');
    expect(text('Asia/Tokyo', 'UTC', DECEMBER, [none, none]))
      .toContain('2 schedules have no timezone of their own and will run on the one you pick.');
    expect(timezoneOfferText({ use: 'Asia/Tokyo', keep: 'UTC' }, DECEMBER, undefined))
      .toContain('Schedules with no timezone of their own will run on the one you pick.');
  });
});

describe('the answers', () => {
  it('uses this browser’s timezone: the server holds it, and nobody is asked again', async () => {
    const f = mount();
    await f.offer.consider(await f.server.read());
    expect(f.shown[0]).toMatchObject({ title: 'Which timezone should Recued use?', sticky: true,
      link_url: '#settings/server/timezone', link_label: 'Choose another' });
    expect(f.shown[0]!.actions!.map(action => action.label)).toEqual(['Use Asia/Tokyo', 'Keep UTC']);
    await f.answer('Use Asia/Tokyo');
    expect(f.server.store.read()).toMatchObject({ mode: 'fixed', zone: 'Asia/Tokyo' });
    expect(f.onSaved).toHaveBeenCalledWith(expect.objectContaining({ resolved_zone: 'Asia/Tokyo' }));
    expect(f.shown[1]).toEqual({ title: 'Timezone saved', text: 'Recued now uses Asia/Tokyo. You can change it in Settings.',
      link_url: '#settings/server/timezone', sticky: false });
    const another = mount({ read: f.server.read });
    await another.offer.consider(await f.server.read());
    expect(another.shown).toEqual([]);
  });

  it('keeps the server’s clock as a choice of its own, so a machine that moves does not change it', async () => {
    const f = mount({ host: 'America/Los_Angeles' });
    await f.offer.consider(await f.server.read());
    await f.answer('Keep America/Los_Angeles');
    expect(f.server.store.read()).toMatchObject({ mode: 'fixed', zone: 'America/Los_Angeles' });
    expect(f.shown[1]!.text).toBe('Recued stays on America/Los_Angeles. You can change it in Settings.');
  });

  it('names the schedules that keep another clock, and leaves that on screen', async () => {
    const f = mount({ schedules: [schedule({ time_zone: 'UTC' }), schedule({ time_zone: 'UTC' }), schedule({ time_zone: 'Asia/Seoul' })] });
    await f.offer.consider(await f.server.read());
    await f.answer('Use Asia/Tokyo');
    expect(f.shown[1]).toMatchObject({ sticky: true, text: 'Recued now uses Asia/Tokyo. '
      + '2 schedules you already made keep running on UTC. You can change it in Settings.' });
    const mixed = mount({ schedules: [schedule({ time_zone: 'UTC' }), schedule({ time_zone: 'Europe/Paris' })] });
    await mixed.offer.consider(await mixed.server.read());
    await mixed.answer('Use Asia/Tokyo');
    expect(mixed.shown[1]!.text).toContain('2 schedules you already made keep running on the timezone each was made in.');
  });

  it('asks again after a failed save, in words, and the second press works', async () => {
    let down = true;
    const f = mount();
    const flaky = mount({ read: f.server.read, save: async args => {
      if (down) throw Object.assign(new Error('socket closed'), { code: 'offline' });
      return f.server.save(args);
    } });
    await flaky.offer.consider(await f.server.read());
    await expect(flaky.answer('Use Asia/Tokyo')).rejects.toThrow('The timezone could not be saved. Try again.');
    expect(flaky.shown).toHaveLength(1);
    down = false;
    await flaky.answer('Use Asia/Tokyo');
    expect(f.server.store.read()?.zone).toBe('Asia/Tokyo');
  });

  it('takes a save whose reply was lost as saved', async () => {
    const f = mount();
    const lossy = mount({ read: f.server.read, save: async args => { await f.server.save(args); throw new Error('timed out'); } });
    await lossy.offer.consider(await f.server.read());
    await lossy.answer('Use Asia/Tokyo');
    expect(lossy.shown[1]!.text).toContain('Recued now uses Asia/Tokyo.');
  });

  it('does not overwrite a choice made in another browser first', async () => {
    const f = mount();
    await f.offer.consider(await f.server.read());
    await f.server.save({ mode: 'fixed', zone: 'Europe/Berlin' });
    await f.answer('Use Asia/Tokyo');
    expect(f.server.store.read()?.zone).toBe('Europe/Berlin');
    expect(f.onSaved).toHaveBeenCalledWith(expect.objectContaining({ resolved_zone: 'Europe/Berlin' }));
    expect(f.shown[1]).toMatchObject({ sticky: true,
      text: 'This server already uses Europe/Berlin, saved from another browser. You can change it in Settings.' });
  });

  it('says so when the server does not know the timezone', async () => {
    const f = mount({ save: async () => { throw Object.assign(new Error('no such zone'), { code: 'bad_request' }); } });
    await f.offer.consider(await f.server.read());
    await expect(f.answer('Use Asia/Tokyo')).rejects.toThrow('This server does not know Asia/Tokyo. Choose another timezone.');
  });
});

describe('asked once', () => {
  it('stays closed in this browser for this server, and still asks for another server', async () => {
    const f = mount();
    await f.offer.consider(await f.server.read());
    f.shown[0]!.onClose!();
    expect(f.server.store.read()).toBeNull();
    const again = mount({ storage: f.storage });
    await again.offer.consider(await again.server.read());
    expect(again.shown).toEqual([]);
    const other = mount({ storage: f.storage, storageKey: 'offer:another-server' });
    await other.offer.consider(await other.server.read());
    expect(other.shown).toHaveLength(1);
  });

  it('comes back next time when nobody answered it', async () => {
    const f = mount();
    await f.offer.consider(await f.server.read());
    f.offer.dispose();
    expect(f.dismissed).toEqual(['toast-1']);
    const next = mount({ storage: f.storage });
    await next.offer.consider(await next.server.read());
    expect(next.shown).toHaveLength(1);
  });

  it('goes away when the timezone is saved in Settings, also while it was still being prepared', async () => {
    const f = mount();
    await f.offer.consider(await f.server.read());
    f.offer.retire();
    expect(f.dismissed).toEqual(['toast-1']);
    let listed: (value: { schedules: ServerSchedule[] }) => void = () => {};
    const slow = mount({ listSchedules: () => new Promise(resolve => { listed = resolve; }) });
    const asking = slow.offer.consider(await slow.server.read());
    slow.offer.retire();
    listed({ schedules: [] });
    await asking;
    expect(slow.shown).toEqual([]);
  });

  it('works where the browser keeps nothing, and where the schedules cannot be read', async () => {
    const refuse = () => { throw new Error('denied'); };
    const f = mount({ storage: { getItem: refuse, setItem: refuse }, listSchedules: async () => { throw new Error('not_configured'); } });
    await f.offer.consider(await f.server.read());
    expect(f.shown[0]!.text).toContain('Schedules with no timezone of their own');
    expect(() => f.shown[0]!.onClose!()).not.toThrow();
  });
});
