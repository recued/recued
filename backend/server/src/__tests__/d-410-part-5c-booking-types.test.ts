/** D-410 part 5c, step 4a — what a booking app can book, read for an automation's page (§7.5): the service's read (each
 *  app's own, Calendly's user first), its words when it cannot read, and the owner's read on the app's one connection.
 *  Each refusal is paired with the read that runs. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_AUTOMATION_BOOKING_TYPES_WORDS, D165_CONTRACT_SCHEMA, type IngredientManifest } from '@recued/contracts';

import { AI_AUTOMATION_BOOKING_READ_SOURCE, createBookingAppRead } from '../ai-automation/booking-app-read.js';
import { createAiAutomationService } from '../ai-automation/ai-automation-service.js';
import { createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import { createContractStore } from '../storage/contract-store.js';

const answer = (result: unknown) => ({ status: 200, headers: {}, result });
const dish = { dish_id: 'dsh_salon', recipe_id: 'front-desk', ai_automation: { switched_over: true, grid: { preset: 'balanced' }, playbook: 'booking' } };

describe('D-410 part 5c, step 4a — the service reads what an app can book', () => {
  const service = (read?: ReturnType<typeof vi.fn>) => createAiAutomationService({
    store: {}, dishById: (id: string) => (id === 'dsh_salon' ? dish : undefined),
    ...(read !== undefined ? { bookingAppRead: read } : {}),
  } as never);

  it('Cal.com and Acuity by their own list; Calendly by its user, then that user\'s list', async () => {
    const cal = vi.fn(async () => ({ result: answer([{ id: 7, title: 'Cut' }]) }));
    expect(await service(cal).bookingTypes({ automation_id: 'dsh_salon', app: 'calcom' }))
      .toEqual({ app: 'calcom', types: [{ id: '7', name: 'Cut' }] });
    expect(cal.mock.calls).toEqual([['calcom', 'event_type.search', {}]]);
    const calendly = vi.fn(async (_app: string, op: string) => (op === 'user.me'
      ? { result: answer({ resource: { uri: 'https://api.calendly.com/users/U1' } }) }
      : { result: answer([{ uri: 'https://api.calendly.com/event_types/E1', name: '30 minutes' }]) }));
    expect(await service(calendly).bookingTypes({ automation_id: 'dsh_salon', app: 'calendly' }))
      .toEqual({ app: 'calendly', types: [{ id: 'https://api.calendly.com/event_types/E1', name: '30 minutes' }] });
    expect(calendly.mock.calls).toEqual([
      ['calendly', 'user.me', {}], ['calendly', 'event_type.list', { 'query.user': 'https://api.calendly.com/users/U1' }],
    ]);
  });

  it('says why it read nothing: not installed, no account, an answer it cannot read, a read that failed', async () => {
    for (const [read, words] of [
      [vi.fn(async () => ({ unavailable: 'not_installed' })), AI_AUTOMATION_BOOKING_TYPES_WORDS.not_installed('Acuity Scheduling')],
      [vi.fn(async () => ({ unavailable: 'no_account' })), AI_AUTOMATION_BOOKING_TYPES_WORDS.no_account('Acuity Scheduling')],
      [vi.fn(async () => ({ result: answer('busy') })), AI_AUTOMATION_BOOKING_TYPES_WORDS.unreadable('Acuity Scheduling')],
      [vi.fn(async () => { throw new Error('503'); }), AI_AUTOMATION_BOOKING_TYPES_WORDS.unreadable('Acuity Scheduling')],
    ] as const) {
      expect(await service(read as never).bookingTypes({ automation_id: 'dsh_salon', app: 'acuity' })).toEqual({ app: 'acuity', unavailable: words });
    }
    // Calendly's user unnamed: its list is not read.
    const noUser = vi.fn(async () => ({ result: answer({ resource: {} }) }));
    expect(await service(noUser).bookingTypes({ automation_id: 'dsh_salon', app: 'calendly' }))
      .toEqual({ app: 'calendly', unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS.unreadable('Calendly') });
    expect(noUser).toHaveBeenCalledTimes(1);
    expect(await service().bookingTypes({ automation_id: 'dsh_salon', app: 'calcom' }))
      .toEqual({ app: 'calcom', unavailable: AI_AUTOMATION_BOOKING_TYPES_WORDS.not_installed('Cal.com') });
    expect(await service(vi.fn()).bookingTypes({ automation_id: 'dsh_gone', app: 'calcom' })).toBeNull();
  });
});

const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()!.close(); });

describe('D-410 part 5c, step 4a — the owner\'s read, on the app\'s one connection', () => {
  const CATALOG = { slug: 'calcom', operations: { 'event_type.search': { operation_id: 'recued-core/calcom.event_type.search' } } } as unknown as IngredientManifest;
  const world = (opts: { bound?: readonly string[]; installed?: boolean } = {}) => {
    const db = new Database(':memory:');
    dbs.push(db);
    const contracts = createContractStore(db, { now: () => 1_900_000_000_000 });
    contracts.seedSchema(D165_CONTRACT_SCHEMA);
    for (const name of opts.bound ?? ['cal-main']) createConnectionCatalogBindingStore(contracts).bind(name, 'calcom', 'recued-core/calcom', 'calcom');
    const readRecord = vi.fn(async () => answer([{ id: 7, title: 'Cut' }]));
    const read = createBookingAppRead({
      manifestOf: (slug) => (opts.installed !== false && slug === 'calcom' ? CATALOG : undefined),
      contractScan: () => (scope, prefix) => contracts.scan(scope, prefix),
      enrolled: () => new Set(opts.bound ?? ['cal-main']),
      readRecord,
    });
    return { read, readRecord };
  };

  it('reads as the owner on the one connection set up; a pack not installed or no account reads nothing', async () => {
    const one = world();
    expect(await one.read('calcom', 'event_type.search', { a: 1 })).toEqual({ result: answer([{ id: 7, title: 'Cut' }]) });
    expect(one.readRecord).toHaveBeenCalledWith({ ingredient_id: 'calcom', operation_key: 'event_type.search', connection: 'cal-main',
      args: { a: 1 }, source: AI_AUTOMATION_BOOKING_READ_SOURCE });
    expect(AI_AUTOMATION_BOOKING_READ_SOURCE).toMatchObject({ channel: 'user', actor: 'user_self' });
    const absent = world({ installed: false });
    expect(await absent.read('calcom', 'event_type.search', {})).toEqual({ unavailable: 'not_installed' });
    expect(await one.read('calcom', 'slot.search', {})).toEqual({ unavailable: 'not_installed' });
    const two = world({ bound: ['cal-a', 'cal-b'] });
    expect(await two.read('calcom', 'event_type.search', {})).toEqual({ unavailable: 'no_account' });
    expect([absent.readRecord, two.readRecord].every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});
