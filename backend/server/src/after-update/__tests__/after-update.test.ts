/** D-446 — after an update, the owner sees what concerns them, once, and ticks it off. Points and owner are made up. */
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import { afterUpdateMessage, createAfterUpdateStore, tellAfterUpdateAtBoot, type AfterUpdateStore } from '../after-update.js';
import type { OwnerSetup } from '../owner-setup.js';
import type { AfterUpdatePoint } from '../points.js';

const point = (id: string, concerns: AfterUpdatePoint['concerns'], more: Partial<AfterUpdatePoint> = {}): AfterUpdatePoint =>
  ({ id, title: `Look at ${id}`, text: `Why ${id}.`, concerns, ...more });
const OWNER = { packs: () => new Set(['lamps']) } as unknown as OwnerSetup;

const world = (first: readonly AfterUpdatePoint[]) => {
  const db = new Database(':memory:');
  const told: unknown[] = [], history = new Map<string, Record<string, unknown>>(), warned: string[] = [];
  let at = 1_000, asked = 0;
  const notifier = { notify: async (...message: unknown[]) => { told.push(message); return undefined as never; } };
  /** One start of a version that carries these points. */
  const start = (points: readonly AfterUpdatePoint[], over: Partial<Parameters<typeof tellAfterUpdateAtBoot>[0]> = {}) => {
    at += 1_000;
    return tellAfterUpdateAtBoot({
      store: createAfterUpdateStore(db, points), owner: () => { asked += 1; return OWNER; }, notifier, publicBaseUrl: null, now: () => at,
      auditLog: { logActivity: async (row: { activity_id: string }) => { history.set(row.activity_id, row as never); } } as never, warn: (line) => warned.push(line), ...over,
    });
  };
  const shown = (points = first): AfterUpdateStore => createAfterUpdateStore(db, points);
  return { db, start, told, history, warned, shown, asked: () => asked };
};

const LAMP = point('lamp', () => ['Hall', 'Desk', 'Hall'], { open: { label: 'Open Lamps', route: '#lamps' } });
const FAN = point('fan', () => []);
const DOOR = point('door', () => true);

describe('after an update', () => {
  it('shows the points that concern the owner, with the names of their things, and tells them once', async () => {
    const { start, told, history, shown, asked } = world([LAMP, FAN, DOOR]);
    expect(await start([LAMP, FAN, DOOR])).toBe(2);
    expect(shown().list()).toEqual({ points: [
      { id: 'lamp', title: 'Look at lamp', text: 'Why lamp.', names: ['Hall', 'Desk'], open: { label: 'Open Lamps', route: '#lamps' }, done: false },
      { id: 'door', title: 'Look at door', text: 'Why door.', names: [], done: false },
    ] });
    const message = { title: 'After the update: 2 things to look at',
      text: 'Look at lamp. Look at door. Settings → Updates says why, and where to do it.' };
    expect(told).toEqual([[message, undefined, { persisted_activity_id: 'after-update:lamp', ui_link_url: '#settings/updates' }]]);
    expect(JSON.parse(String(history.get('after-update:lamp')!.detail))).toEqual({ ...message, link_url: '#settings/updates' });

    expect(await start([LAMP, FAN, DOOR])).toBe(0);
    expect(told).toHaveLength(1);
    expect(asked(), 'a start without new points asks nothing').toBe(1);
  });

  it('tells only what is new with the next version, and lists that first', async () => {
    const { start, told, shown } = world([]);
    await start([LAMP]);
    const next = [LAMP, FAN, DOOR]; // the new one stands below: what counts is when it came
    expect(await start(next)).toBe(1);
    expect((told.at(-1) as unknown[])[0]).toMatchObject({ title: 'After the update: 1 thing to look at', text: expect.not.stringContaining('lamp') });
    expect(shown(next).list().points.map(({ id }) => id)).toEqual(['door', 'lamp']);
  });

  it('says nothing where no point concerns the owner, and doesn’t ask again once they have set something up', async () => {
    const { start, told, shown, history } = world([FAN]);
    expect(await start([FAN])).toBe(0);
    expect(await start([point('fan', () => true)])).toBe(0);
    expect([told, history.size, shown().list().points]).toEqual([[], 0, []]);
  });

  it('shows a point whose question fails, and still asks the others', async () => {
    const broken = point('broken', () => { throw new Error('no such column'); });
    const { start, shown, warned } = world([broken, LAMP, FAN]);
    expect(await start([broken, LAMP, FAN])).toBe(2);
    expect(shown().list().points.map(({ id, names }) => [id, names])).toEqual([['broken', []], ['lamp', ['Hall', 'Desk']]]);
    expect(warned).toEqual([expect.stringContaining('broken: whom it concerns could not be read, so it is shown: no such column')]);
  });

  it('waits for a start that can tell the owner', async () => {
    const { start, told, shown } = world([LAMP]);
    expect(await start([LAMP], { notifier: undefined })).toBe(0);
    expect(shown().list().points).toEqual([]);
    expect(await start([LAMP])).toBe(1);
    expect(told).toHaveLength(1);
  });

  it('tries again after a start that broke off, under the same name in the history', async () => {
    const { start, history, shown } = world([LAMP, DOOR]);
    const keeps = createAfterUpdateStore(new Database(':memory:'), [LAMP, DOOR]);
    await expect(start([LAMP, DOOR], { store: { unseen: keeps.unseen, keep: () => { throw new Error('disk full'); } } })).rejects.toThrow('disk full');
    expect(shown().list().points).toEqual([]);
    await start([LAMP, DOOR]);
    expect([...history.keys()]).toEqual(['after-update:lamp']);
  });

  it('keeps nothing where the message could not be written down, so that the next start tells it', async () => {
    const { start, told, shown } = world([LAMP]);
    const auditLog = { logActivity: async () => { throw new Error('disk full'); } } as never;
    await expect(start([LAMP], { auditLog })).rejects.toThrow('disk full');
    expect([told, shown().list().points]).toEqual([[], []]);
    expect(await start([LAMP])).toBe(1);
  });

  it('keeps the points also where the message does not go out', async () => {
    const { start, shown } = world([LAMP]);
    expect(await start([LAMP], { notifier: { notify: async () => { throw new Error('offline'); } } })).toBe(1);
    expect(shown().list().points).toHaveLength(1);
  });
});

describe('ticking a point off', () => {
  it('keeps it done, across a restart, until the owner takes it back', async () => {
    const { start, shown } = world([LAMP, DOOR]);
    await start([LAMP, DOOR]);
    expect(shown().setDone('lamp', true, 5_000)).toBe(true);
    expect(shown().list().points.map(({ id, done }) => [id, done])).toEqual([['lamp', true], ['door', false]]);
    expect(shown().setDone('lamp', false, 6_000)).toBe(true);
    expect(shown().list().points.map(({ done }) => done)).toEqual([false, false]);
  });

  it('knows only what concerned the owner', async () => {
    const { start, shown } = world([LAMP, FAN]);
    await start([LAMP, FAN]);
    expect([shown().setDone('fan', true, 1), shown().setDone('nobody', true, 1)]).toEqual([false, false]);
    expect(shown([FAN]).list().points, 'a point that has been taken out of the list').toEqual([]);
  });
});

describe('the message', () => {
  it('names three points and counts the rest, with the public address where there is one', () => {
    const { title, text, link_url } = afterUpdateMessage(Array.from({ length: 12 }, (_, at) => `Point ${at + 1}`), 'https://home.example');
    expect([title, link_url]).toEqual(['After the update: 12 things to look at', 'https://home.example/#settings/updates']);
    expect(text).toBe('Point 1. Point 2. Point 3. And 9 more. Settings → Updates says why, and where to do it.');
  });
});
