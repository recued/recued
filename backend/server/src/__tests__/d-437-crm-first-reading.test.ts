/** D-437 ruling 3 — what a CRM held when it was connected starts no recipe; what happens in it from then on does.
 *
 *  Everything of Recued's is real: the HubSpot and Salesforce readers, the scheduler with its stores, the copy, the trigger
 *  dispatcher. Only the vendor is made up: a list of deals that answers as its search does. */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  compileTriggerSugarEntry, composeVendorEntityScope, type ConnectionAuth, type ConnectionRecord, type IngredientManifest,
} from '@recued/contracts';
import { createWarehouseEventBus, type WarehouseEvent, type WarehouseEventBus } from '@recued/warehouse-events';

import { createInstanceStore } from '../collections/instance-store.js';
import { buildCanonicalCrmReconciler } from '../data/canonical-crm-reconciler.js';
import { HubSpotContactReconciler } from '../data/hubspot/contact-reconciler.js';
import { HubSpotDealReconciler } from '../data/hubspot/deal-reconciler.js';
import { SalesforceOpportunityReconciler } from '../data/salesforce/opportunity-reconciler.js';
import { bridgeEnrichmentCascade } from '../events/emit-sites.js';
import { createHousekeepingConfigStore } from '../housekeeping/config-store.js';
import {
  buildVendorReconciliationTask, reconciliationTaskId, type VendorReconciler,
} from '../housekeeping/reconciliation/vendor-reconciler.js';
import { createReconcilerRegistry } from '../housekeeping/reconciliation/reconciler-registry.js';
import { createWebhookFunnel } from '../housekeeping/reconciliation/webhook-funnel.js';
import { registerHousekeepingTask, unregisterHousekeepingTask, type HousekeepingTaskInstance } from '../housekeeping/registry.js';
import { createHousekeepingScheduler } from '../housekeeping/scheduler.js';
import { createHousekeepingStateStore, type HousekeepingStateStore } from '../housekeeping/state-store.js';
import { purgeConnectionData } from '../source-mirror/connection-purge.js';
import {
  createCrmRecordMirrorStore, ensureCrmRecordMirrorSchema, type CrmRecordMirrorStore,
} from '../storage/crm-record-mirror-store.js';
import { createEnrichmentStore, type EnrichmentStore } from '../storage/enrichment-store.js';
import { createBackfillStateLookup } from '../triggers/backfill-state.js';
import { createEventTriggerDispatcher } from '../triggers/dispatcher.js';
import { createEventTriggersStore } from '../triggers/store.js';

interface Deal { id: string; stage: string; at: number }

const CONNECTED = 1_800_000_000_000;
const MINUTE = 60_000;
const auth: ConnectionAuth = {
  type: 'oauth2_refresh', refresh_token: 'r', client_id: 'c', client_secret: 's',
  token_endpoint: 'https://vendor.example/token', current_access_token: 'a', expires_at: 9e15,
};
const connection = (vendor: string): ConnectionRecord => ({
  name: 'acme', kind: 'api', display_name: 'Acme', config: { base_url: 'https://vendor.example', vendor }, auth, enrolled_at: 1, updated_at: 1,
});

let db: Database.Database;
let bus: WarehouseEventBus;
let mirror: CrmRecordMirrorStore;
let facts: EnrichmentStore;
let state: HousekeepingStateStore;
let clock: number;
/** The vendor's deals (or contacts), and how it answers. */
let deals: Deal[];
let vendor: {
  refuses?: boolean; page_ms?: number; asked?: () => void;
  fails?: (request: { token?: string; changes: boolean }) => object | undefined;
  /** Its whole list has the deal changed last at the top, so that one moves while the list is read. */
  newest_first?: boolean;
};
/** What the last cycle said, and the recipe runs that came of it. */
let events: WarehouseEvent[];
let started: string[];

beforeEach(() => {
  db = new Database(':memory:');
  bus = createWarehouseEventBus();
  facts = createEnrichmentStore(db);
  ensureCrmRecordMirrorSchema(db);
  mirror = createCrmRecordMirrorStore(db);
  state = createHousekeepingStateStore(db);
  clock = CONNECTED;
  vendor = {};
  requests = [];
  events = [];
  started = [];
  bus.subscribe('**', (event) => { events.push(event); });

  // A recipe for new deals and one for changed ones, and the same for contacts.
  const triggers = createEventTriggersStore(db);
  const crms = [['hubspot', 'deal', 'deal'], ['salesforce', 'opportunity', 'deal'], ['pipedrive', 'deal', 'deal'], ['hubspot', 'contact', 'contact']]
    .map(([name, entity, crm_alias]) => ({ vendor: name!, entity: entity!, crm_alias }));
  for (const on of ['deal.created', 'deal.changed', 'contact.created', 'contact.changed']) {
    (compileTriggerSugarEntry({ on } as never, crms as never) ?? []).forEach((compiled, i) => triggers.create({
      trigger_id: `${on} ${i}`, recipe_id: on, publisher_id: 'local', pattern: compiled.pattern, enabled: true, created_at: 1,
    }));
  }
  createEventTriggerDispatcher({
    bus, store: triggers, now: () => clock,
    backfillState: createBackfillStateLookup({ instances: createInstanceStore({ db }) }),
    runtime: { runRecipe: async ({ recipe_id, context }) => {
      started.push(`${recipe_id} ${nativeId((context.event as { payload: WarehouseEvent }).payload.record_id)}`);
    } },
  }).rebuild();
});
afterEach(() => { db.close(); });

const nativeId = (record_id: string): string => record_id.slice(record_id.lastIndexOf('_') + 1);
const old = (n: number): Deal[] => Array.from({ length: n }, (_, i) => ({ id: `old${i}`, stage: 'open', at: CONNECTED - (n - i) * MINUTE }));
/** A deal somebody adds or changes in the CRM now. */
const put = (id: string, stage = 'open'): void => { deals = [...deals.filter((deal) => deal.id !== id), { id, stage, at: clock }]; };
const since = (from: number): Deal[] => {
  clock += vendor.page_ms ?? 0;
  vendor.asked?.();
  return deals.filter((deal) => deal.at >= from).sort((a, b) => a.at - b.at);
};
const refusal = (): Response => new Response('{}', { status: 429, headers: { 'Retry-After': '1' } });
const search = (fetcher: (url: string, init?: RequestInit) => Response) => ({
  fetcher: (async (url: unknown, init?: RequestInit) => (vendor.refuses ? refusal() : fetcher(String(url), init))) as typeof fetch,
  refreshAuth: async () => auth, now: () => clock, sleep: async () => {},
});

/** As a real account answered on 2026-12-29: a contact has the change date under a name of its own and leaves the other
 *  one empty, and a page that would reach past 10,000 is refused. */
const hubspotSearch = () => search((url, init) => {
  const contacts = url.includes('/contacts/');
  const changed = contacts ? 'lastmodifieddate' : 'hs_lastmodifieddate';
  const body = JSON.parse(String(init?.body));
  const filter = body.filterGroups?.[0]?.filters?.[0];
  const from = Number(body.after ?? 0), next = from + Number(body.limit);
  if (next > 10_000) return Response.json({ status: 'error', message: 'There was a problem with the request.' }, { status: 400 });
  const found = filter !== undefined && filter.propertyName !== changed ? [] : since(Number(filter?.value ?? 0));
  return Response.json({
    results: found.slice(from, next).map(({ id, stage, at }) => ({ id, properties: {
      ...(contacts ? { email: `${id}@example.com`, lifecyclestage: stage, hs_lastmodifieddate: null } : { dealname: id, dealstage: stage }),
      [changed]: new Date(at).toISOString(),
    } })),
    ...(next < found.length ? { paging: { next: { after: String(next) } } } : {}),
  });
});
const hubspot = (): VendorReconciler => new HubSpotDealReconciler({ now: () => clock, search: hubspotSearch() });
const hubspotContacts = (): VendorReconciler => new HubSpotContactReconciler({ now: () => clock, search: hubspotSearch() });

/** An answer has as many records as the header asks for, 2,000 without it, and the way to the rest. */
const salesforce = (): VendorReconciler => new SalesforceOpportunityReconciler({ now: () => clock, search: search((url, init) => {
  const { pathname, searchParams } = new URL(url);
  const soql = searchParams.get('q');
  const [from, start, end] = soql === null
    ? pathname.split('/').at(-1)!.split('-').map(Number) as [number, number, number]
    : [Date.parse(/LastModifiedDate >= (\S+)/.exec(soql)?.[1] ?? '1970-01-01T00:00:00Z'), 0, Number(/LIMIT (\d+)/.exec(soql)?.[1] ?? 1e9)];
  const next = start + Number(/batchSize=(\d+)/.exec(new Headers(init?.headers).get('Sforce-Query-Options') ?? '')?.[1] ?? 2_000);
  const found = since(from).slice(0, end);
  return Response.json({
    done: next >= found.length,
    records: found.slice(start, next).map(({ id, stage, at }) => ({
      Id: id, Name: id, StageName: stage, IsClosed: false, IsWon: false, LastModifiedDate: new Date(at).toISOString(),
    })),
    ...(next < found.length ? { nextRecordsUrl: `/services/data/v60.0/query/${from}-${next}-${end}` } : {}),
  });
}) });

/** A CRM from a pack, through the shared reader and the real gateway. Its list has pages of 100 and says where it goes on.
 *  `since` can be asked for what changed since a moment and lists the oldest first, as Pipedrive; `sorted` can only sort by
 *  that and lists the newest first, as Zoho; `neither` does not even say when a deal changed. */
type Asks = 'since' | 'sorted' | 'neither';
const PACK_PAGE = 100;
const packCatalog = (asks: Asks): IngredientManifest => ({
  slug: 'made-up-crm', version: 1,
  operations: { 'deal.search': {
    operation_id: 'test/made-up-crm.deal.search', risk_tier: 'read', approval: 'never', result_path: 'data',
    pagination: {
      style: 'query_token', page_size: { placement: 'query', param: 'per_page', value: PACK_PAGE },
      token_from: 'next', token_to: { placement: 'query', param: 'token' },
    },
  } },
  surfaces: { api: {
    default_base_url: 'https://vendor.example', search_style: asks === 'since' ? 'pipedrive_filter' : 'zoho_records',
    executes: { 'deal.search': { kind: 'rest', method: 'GET', path_template: '/deals' } },
  } },
}) as unknown as IngredientManifest;
const packFields = (asks: Asks) => [
  { key: 'id', source_path: 'id', type: 'string' }, { key: 'name', source_path: 'title', type: 'string' },
  { key: 'stage', source_path: 'stage', type: 'string' },
  ...(asks === 'since' ? [{ key: 'updated_at', source_path: 'update_time', type: 'date_ms', date_granularity: 'datetime' }] : []),
  ...(asks === 'sorted' ? [{ key: 'updated_at', source_path: 'Modified_Time', type: 'date_ms' }] : []),
];
/** By when a deal was added: the old ones first, then the others. */
const age = (id: string): number => (id.startsWith('old') ? 0 : 1_000_000) + Number(id.replace(/^\D+/, '') || 0);
/** What the made-up CRM was asked, one entry per request. */
let requests: Array<{ token?: string; changes: boolean }>;

const packReader = (asks: Asks = 'since'): VendorReconciler => {
  const catalog = packCatalog(asks);
  const answer = async (_slug: string, input: Record<string, unknown>): Promise<unknown> => {
    clock += vendor.page_ms ?? 0;
    vendor.asked?.();
    const token = input['query.token'] as string | undefined;
    const by_date = input['query.sort_by'] !== undefined, from = input['query.updated_since'];
    const request = { ...(token === undefined ? {} : { token }), changes: by_date || from !== undefined };
    requests.push(request);
    if (vendor.refuses) throw Object.assign(new Error('slow down'), { code: 'API_RATE_LIMITED', details: { status: 429 } });
    const failed = vendor.fails?.(request);
    if (failed !== undefined) throw Object.assign(new Error('the CRM said no'), failed);
    const place = (deal: Deal): number => (by_date || vendor.newest_first ? -deal.at : asks === 'since' ? age(deal.id) : -age(deal.id));
    const list = deals.filter((deal) => from === undefined || deal.at >= Date.parse(String(from)))
      .filter((deal) => token === undefined || place(deal) > Number(token)).sort((a, b) => place(a) - place(b));
    const page = list.slice(0, PACK_PAGE);
    return { result: {
      data: page.map(({ id, stage, at }) => ({ id, title: id, stage, update_time: new Date(at).toISOString(), Modified_Time: new Date(at).toISOString() })),
      ...(list.length > PACK_PAGE ? { next: String(place(page.at(-1)!)) } : {}),
    } };
  };
  return buildCanonicalCrmReconciler({
    vendor: 'pipedrive', entity: 'deal', now: () => clock, getPriorHashes: (scope) => mirror.listSnapshotHashes(scope),
    pollDeps: {
      executorConfig: { manifests: { get: (slug: string) => (slug === 'made-up-crm' ? catalog : null) } },
      profiles: { get: () => ({ allowed_operations: ['deal.search'], catalog_slug: 'made-up-crm' }) },
      resolveVendorRegistry: () => [{ vendor: 'pipedrive', entity: 'deal', crm_alias: 'deal', meta_fields: packFields(asks) }],
      buildExecutor: () => answer,
    } as never,
  });
};

const connect = (reader: VendorReconciler): { task: HousekeepingTaskInstance; cycle: () => Promise<void> } => {
  const task = buildVendorReconciliationTask({ reconciler: reader, connection_name: 'acme', lookupConnection: () => connection(reader.vendor) });
  const scheduler = createHousekeepingScheduler({
    ctx: { db, bus, enrichmentStore: facts, recipeStore: {} as never, now: () => clock, emitAuditRow: () => {}, crmRecordMirror: mirror },
    config: createHousekeepingConfigStore(db), state, busy: { isBusy: () => false }, registry: () => [task],
    setTimer: () => null, clearTimer: () => {},
  } as never);
  return { task, cycle: async () => {
    events.length = 0;
    started.length = 0;
    await scheduler.runOnce();
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
    clock += 15 * MINUTE;
  } };
};
const quiet = (): number => events.filter((event) => event.in_drain === true).length;

describe('the first reading of a CRM', () => {
  it.each([
    ['HubSpot, deal', hubspot, 'stage'], ['HubSpot, contact', hubspotContacts, 'lifecycle_stage'],
    ['Salesforce, deal', salesforce, 'stage'], ['a CRM from a pack, deal', packReader, 'stage'],
  ])(
    '%s: the ones it held start nothing, one added later and one that changes do', async (name, reader, stage) => {
      const kind = name.split(', ')[1];
      deals = old(150);
      const { cycle } = connect(reader());

      await cycle();
      expect(events).toHaveLength(150);
      expect(quiet()).toBe(150);
      expect(started).toEqual([]);

      put('new1');
      await cycle();
      expect(started).toEqual([`${kind}.created new1`]);

      put('old7', 'won');
      await cycle();
      expect(started).toEqual([`${kind}.changed old7`]);
      expect(events).toMatchObject([{ event_kind: 'updated', prev: { [stage]: 'open' }, record: { [stage]: 'won' } }]);
      expect(events[0]!.changed_fields!.filter((field) => field !== 'updated_at')).toEqual([stage]);

      await cycle();
      expect(events).toEqual([]);
    });

  it('what Recued works out about a deal still hears of the quiet ones', async () => {
    deals = old(3);
    const heard: string[] = [];
    bridgeEnrichmentCascade(bus, { cascadeForSourceUpdate: (_scope, id) => heard.push(nativeId(id)), cascadeForSourceDelete: () => {} });
    await connect(hubspot()).cycle();
    expect(heard).toEqual(['old0', 'old1', 'old2']);
  });

  /** Deals that a bulk load changed in one second: from the 100th on, `n` of them. */
  const loadedAtOnce = (total: number, n: number): Deal[] =>
    old(total).map((deal, i, all) => (i >= 100 && i < 100 + n ? { ...deal, at: all[100]!.at } : deal));

  it('Salesforce: one cycle reads to the end of the list, past 250 deals of the same second too', async () => {
    deals = loadedAtOnce(1_000, 250);
    const { cycle } = connect(salesforce());
    await cycle();
    expect(mirror.countForScope(composeVendorEntityScope('salesforce', 'opportunity'))).toBe(1_000);
    expect(quiet()).toBe(1_000);
    expect(started).toEqual([]);

    put('new1');
    await cycle();
    expect(started).toEqual(['deal.created new1']);
  });

  it.each([['in one cycle', 0], ['over several cycles', 25_000]])(
    'Salesforce: what an older version said it had read and had not comes in quietly, %s', async (_name, page_ms) => {
      // 26.12.28 stood still at the second of the bulk load, and called each cycle complete.
      const all = loadedAtOnce(1_000, 250);
      deals = all.slice(0, 300);
      clock += 24 * 60 * MINUTE;
      const { task, cycle } = connect(salesforce());
      await cycle();
      expect(state.get(task.meta.id)).toMatchObject({ last_status: 'complete', cursor: { last_seen_at: all[100]!.at } });

      deals = all;
      put('new1');
      vendor.page_ms = page_ms;
      const runs: string[] = [];
      for (let i = 0; i < 5; i++) { await cycle(); runs.push(...started); }
      expect(mirror.countForScope(composeVendorEntityScope('salesforce', 'opportunity'))).toBe(1_001);
      // One cycle tells the new deal from the old ones. Over several it is a first reading, which keeps quiet to its end.
      expect(runs).toEqual(page_ms === 0 ? ['deal.created new1'] : []);
    });

  it('Salesforce: after two weeks off, each new deal is news, also when one cycle is too short for them', async () => {
    deals = old(10);
    const { cycle } = connect(salesforce());
    await cycle();
    for (let i = 0; i < 700; i++) { clock += 28 * MINUTE; put(`new${i}`); }
    vendor.page_ms = 25_000;
    const runs: string[] = [];
    for (let i = 0; i < 3; i++) { await cycle(); runs.push(...started); }
    expect(runs).toHaveLength(700);
  });

  it('one that runs out of time goes on quietly, and a deal it already had that changes meanwhile is news', async () => {
    deals = old(450);
    vendor.page_ms = 25_000; // three pages of 100 in the minute a cycle has
    const { cycle } = connect(hubspot());
    await cycle();
    const read = events.length;
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(450);

    put('old0', 'won');
    vendor.page_ms = 0;
    await cycle();
    expect(events).toHaveLength(450 - read + 1);
    expect(quiet()).toBe(450 - read);
    expect(started).toEqual(['deal.changed old0']);

    put('new1');
    await cycle();
    expect(started).toEqual(['deal.created new1']);
  });

  it('HubSpot ends a search at 10,000: the rest comes in the same cycle, and just as quietly', async () => {
    // Every 50 were changed in the same moment, so the next search starts among records it has already had.
    deals = old(10_120).map((contact, i) => ({ ...contact, at: CONNECTED - 10_000 * MINUTE + Math.floor(i / 50) * MINUTE }));
    const { cycle } = connect(hubspotContacts());
    await cycle();
    expect(mirror.countForScope(composeVendorEntityScope('hubspot', 'contact'))).toBe(10_120);
    expect(events).toHaveLength(10_120);
    expect(quiet()).toBe(10_120);

    put('new1');
    await cycle();
    expect(started).toEqual(['contact.created new1']);
  });

  it('where more than 10,000 were changed in one moment it stops and says so, instead of asking for the same ones again', async () => {
    deals = old(10_120).map((contact) => ({ ...contact, at: CONNECTED - MINUTE }));
    const { task, cycle } = connect(hubspotContacts());
    await cycle();
    expect(mirror.countForScope(composeVendorEntityScope('hubspot', 'contact'))).toBe(10_000);
    expect(state.get(task.meta.id)!.last_error).toContain('more than 10000 contacts were changed in the same moment');
    expect(started).toEqual([]);
  });

  it.each([['HubSpot', hubspot], ['a CRM from a pack', packReader]])(
    '%s: an empty CRM has been read, also after a cycle that got no answer; no answer at first is no reading', async (_name, reader) => {
      deals = [];
      const { cycle } = connect(reader());
      await cycle();
      vendor.refuses = true;
      await cycle();
      vendor.refuses = false;
      put('first');
      await cycle();
      expect(started).toEqual(['deal.created first']);

      state.clear(reconciliationTaskId(reader().vendor, 'deal', 'acme'));
      db.exec('DELETE FROM crm_record_mirror');
      vendor.refuses = true;
      await cycle();
      expect(events).toEqual([]);
      vendor.refuses = false;
      await cycle();
      expect(events).toHaveLength(1);
      expect(started).toEqual([]);
    });

  it('a connection read before this was built is not taken for a new one', async () => {
    deals = old(3);
    const { task, cycle } = connect(hubspot());
    await cycle();
    expect(state.get(task.meta.id)!.cursor).toEqual({ kind: 'time', last_seen_at: deals[2]!.at });
    put('new1');
    await cycle();
    expect(started).toEqual(['deal.created new1']);
  });

  it('HubSpot contacts come in quietly on a server whose older version asked for them and got none', async () => {
    deals = old(3);
    const { task, cycle } = connect(hubspotContacts());
    // What 26.12.28 kept after each such cycle.
    state.set({ task_id: task.meta.id, cursor: { kind: 'time', last_seen_at: 0 }, last_status: 'complete' } as never);
    await cycle();
    expect(events).toHaveLength(3);
    expect(quiet()).toBe(3);
    expect(started).toEqual([]);

    put('new1');
    await cycle();
    expect(started).toEqual(['contact.created new1']);
  });

  const removeData = (name = 'hubspot'): void => {
    purgeConnectionData({ connection_name: 'acme', vendor: name }, {
      db, workEntityStore: { listSources: () => [] }, enrichmentStore: facts, crmRecordMirror: mirror, readingState: state,
    } as never);
  };

  it('a CRM removed with its data and connected again comes back whole, and quietly', async () => {
    deals = old(3);
    const { cycle } = connect(hubspot());
    await cycle();
    removeData();
    expect(mirror.countForScope(composeVendorEntityScope('hubspot', 'deal'))).toBe(0);
    await cycle();
    expect(mirror.countForScope(composeVendorEntityScope('hubspot', 'deal'))).toBe(3);
    expect(quiet()).toBe(3);
    expect(started).toEqual([]);
  });

  it.each([
    ['HubSpot, its first reading', hubspot, 1], ['HubSpot, a later one', hubspot, 2],
    ['a CRM from a pack, its first reading', packReader, 1], ['a CRM from a pack, a later one', packReader, 2],
  ] as const)(
    'removed with its data while Recued is reading it (%s), nothing comes back, and made again it is read from the start', async (_name, read, during) => {
      deals = old(250);
      const reader = read();
      const { task, cycle } = connect(reader);
      const copied = (): number => mirror.countForScope(composeVendorEntityScope(reader.vendor, 'deal'));
      registerHousekeepingTask(task);
      if (during === 2) {
        await cycle();
        deals = deals.map((deal) => ({ ...deal, stage: 'won', at: deal.at + 1_000 * MINUTE }));
      }
      // The owner removes the connection while the second page is on its way.
      let asked = 0;
      vendor.asked = () => {
        if (++asked !== 2) return;
        removeData(reader.vendor);
        unregisterHousekeepingTask(task.meta.id);
      };
      await cycle();
      expect(asked).toBeGreaterThanOrEqual(2);
      expect(copied()).toBe(0);

      vendor.asked = undefined;
      registerHousekeepingTask(task);
      await cycle();
      unregisterHousekeepingTask(task.meta.id);
      expect(copied()).toBe(250);
      expect(quiet()).toBe(250);
      expect(started).toEqual([]);
    });

  it('a deal that is gone again before Recued ever had it is no news; one it had is, with what it was', async () => {
    deals = old(2);
    const reader = hubspot();
    let gone: string[] = ['hubspot_deal_acme_unknown'];
    reader.listDeletedSince = async function* () { yield* gone; };
    const { cycle } = connect(reader);
    await cycle();
    expect(events.at(-1)).toMatchObject({ event_kind: 'deleted', in_drain: true });

    gone = ['hubspot_deal_acme_old0'];
    await cycle();
    expect(events).toMatchObject([{ event_kind: 'deleted', prev: { name: 'old0', stage: 'open' } }]);
    expect(quiet()).toBe(0);
  });
});

describe('a CRM from a pack with a long list', () => {
  const copied = (): number => mirror.countForScope(composeVendorEntityScope('pipedrive', 'deal'));
  const news = (): string[] => events.filter((event) => event.in_drain !== true).map((event) => `${event.event_kind} ${nativeId(event.record_id)}`);
  /** So long that one cycle has time for 1,500 deals and no more. */
  const slow = 5_000;
  const ways = [['asked for what changed', 'since'], ['sorted by change', 'sorted']] as const;

  it.each(ways)('%s: 2,600 deals come in whole and quietly, and then one request a cycle finds what is new', async (_name, asks) => {
    deals = old(2_600);
    const { cycle } = connect(packReader(asks));
    await cycle();
    expect(copied()).toBe(2_600);
    expect(quiet()).toBe(2_600);
    expect(started).toEqual([]);

    put('new1');
    put('old7', 'won');
    requests = [];
    await cycle();
    expect(started.sort()).toEqual(['deal.changed old7', 'deal.created new1']);
    expect(requests).toEqual([{ changes: true }]);
    await cycle();
    expect(events).toEqual([]);
  });

  it('a day costs the account about one request a cycle and the whole list a few times, however many deals change', async () => {
    deals = old(2_600);
    const { cycle } = connect(packReader());
    for (let i = 0; i < 96; i++) {
      await cycle();
      for (let n = 0; n < 10; n++) put(`old${i * 10 + n}`, 'won');
    }
    expect(requests).toHaveLength(4 * 26 + 92);
  });

  it('one whose limit is reached is asked for nothing more in that cycle', async () => {
    deals = old(250);
    const { task, cycle } = connect(packReader());
    await cycle();
    clock += 60 * MINUTE;
    vendor.refuses = true;
    requests = [];
    await cycle();
    expect(requests).toHaveLength(1);
    expect(state.get(task.meta.id)).toMatchObject({ last_status: 'pending', last_yield_reason: 'vendor_budget_suspended' });
  });

  it('one that says how long to wait is asked again when that is over, and not before', async () => {
    deals = old(250);
    const { cycle } = connect(packReader());
    await cycle();
    clock += 60 * MINUTE;
    vendor.fails = () => ({ code: 'API_RATE_LIMITED', details: { status: 429, retry_after_ms: 40 * MINUTE } });
    await cycle();
    delete vendor.fails;
    requests = [];
    const asked = clock;
    while (requests.length === 0) await cycle();
    expect((clock - asked) / MINUTE).toBeGreaterThanOrEqual(40);
    expect((clock - asked) / MINUTE).toBeLessThan(40 + 2 * 15);
  });

  it('one short enough for a single request is read whole each time', async () => {
    deals = old(90);
    const { cycle } = connect(packReader());
    await cycle();
    deals = deals.slice(1);
    await cycle();
    expect(news()).toEqual(['deleted old0']);
    expect(requests).toEqual([{ changes: false }, { changes: false }]);
  });

  it.each(ways)('%s: a deal removed there is gone here once the whole list has been read again', async (_name, asks) => {
    deals = old(250);
    const { cycle } = connect(packReader(asks));
    await cycle();
    deals = deals.filter(({ id }) => id !== 'old5');
    await cycle();
    expect(events).toEqual([]);
    await cycle();
    expect(events).toMatchObject([{ event_kind: 'deleted', record_id: 'pipedrive_deal_acme_old5', prev: { stage: 'open' } }]);
    expect(copied()).toBe(249);
  });

  it.each([['', false], [', also after a restart', true]])('out of time, it goes on from where it was and reads nothing twice%s', async (_name, restart) => {
    deals = old(2_600);
    vendor.page_ms = slow;
    let { task, cycle } = connect(packReader());
    await cycle();
    if (restart) ({ task, cycle } = connect(packReader()));
    expect(copied()).toBe(1_500);
    expect(state.get(task.meta.id)).toMatchObject({ last_status: 'pending', last_yield_reason: 'budget_exhausted' });
    await cycle();
    expect(copied()).toBe(2_600);
    expect(started).toEqual([]);
    const parts = requests.filter(({ changes }) => !changes);
    expect(parts).toHaveLength(26);
    expect(new Set(parts.map(({ token }) => token)).size).toBe(26);

    put('new1');
    await cycle();
    expect(started).toEqual(['deal.created new1']);
  });

  it.each(ways)('%s: what happens while the first reading is on is news after it', async (_name, asks) => {
    deals = old(2_600);
    vendor.page_ms = slow;
    const { cycle } = connect(packReader(asks));
    await cycle();
    // The first of its list are in the copy by now, the last are not.
    const [read, unread] = asks === 'since' ? ['old3', 'old2500'] : ['old2500', 'old3'];
    put(read, 'won');
    put(unread, 'won');
    vendor.page_ms = 0;
    await cycle();
    expect(copied()).toBe(2_600);
    expect(started).toEqual([`deal.changed ${read}`]);
    await cycle();
    expect(events).toEqual([]);
  });

  it.each(ways)('%s: what happens while a later reading is on is news at once, and nothing that is there counts as removed', async (_name, asks) => {
    deals = old(2_600);
    const { cycle } = connect(packReader(asks));
    await cycle();
    deals = deals.filter(({ id }) => id !== 'old1300');
    clock += 24 * 60 * MINUTE;
    vendor.page_ms = slow;
    await cycle();
    expect(events).toEqual([]);

    put('old3', 'won');
    put('old2500', 'won');
    put('new1');
    const seen: string[] = [];
    for (let i = 0; i < 2; i++) { await cycle(); seen.push(...news()); }
    expect(seen.sort()).toEqual(['created new1', 'deleted old1300', 'updated old2500', 'updated old3']);
  });

  it.each([['', false], [', nor where the CRM then does not say what changed', true]])(
    'a deal that moves in the list while it is read is not taken for one that was removed%s', async (_name, silent) => {
      vendor.newest_first = true;
      deals = old(2_600);
      const { cycle } = connect(packReader());
      await cycle();
      deals = deals.filter(({ id }) => id !== 'old9');
      clock += 24 * 60 * MINUTE;
      vendor.page_ms = slow;
      await cycle();
      put('old3', 'won'); // from the end of the list, still to come, to its top
      if (silent) vendor.fails = ({ changes }) => (changes ? { code: 'NETWORK_ERROR' } : undefined);
      await cycle();
      expect(news()).toEqual(silent ? [] : ['updated old3', 'deleted old9']);

      delete vendor.fails;
      clock += 24 * 60 * MINUTE;
      vendor.page_ms = 0;
      await cycle();
      expect(news().sort()).toEqual(silent ? ['deleted old9', 'updated old3'] : []);
    });

  it('a restart in the middle of a later reading leaves what is gone to the next one', async () => {
    deals = old(2_600);
    let { cycle } = connect(packReader());
    await cycle();
    deals = deals.slice(1);
    clock += 24 * 60 * MINUTE;
    vendor.page_ms = slow;
    await cycle();
    vendor.page_ms = 0;
    ({ cycle } = connect(packReader()));
    await cycle();
    expect(events).toEqual([]);
    clock += 24 * 60 * MINUTE;
    await cycle();
    expect(news()).toEqual(['deleted old0']);
  });

  it.each([['in one cycle', 0], ['over several cycles', slow]])(
    'what an older version left out after its 1,000th deal comes in quietly, %s, and a deal added since is news', async (_name, page_ms) => {
      const all = old(2_600);
      deals = all.slice(0, 1_000);
      const { task, cycle } = connect(packReader());
      await cycle();
      clock += 24 * 60 * MINUTE;
      // What 26.12.28 kept: when a cycle last had something new, and that the last one was complete.
      state.set({ task_id: task.meta.id, cursor: { kind: 'time', last_seen_at: CONNECTED }, last_status: 'complete', last_run_at: clock - 15 * MINUTE } as never);

      // One of them was changed shortly before that last cycle, which could not see it.
      deals = all.map((deal, i) => (i === 2_000 ? { ...deal, at: clock - 25 * MINUTE } : deal));
      put('new1');
      vendor.page_ms = page_ms;
      const runs: string[] = [];
      for (let i = 0; i < 3; i++) { await cycle(); runs.push(...started); }
      expect(copied()).toBe(2_601);
      expect(runs).toEqual(['deal.created new1']);
    });

  const refused = { code: 'NETWORK_ERROR', details: { status: 400, refused: true } };

  it('where the CRM no longer knows the place, the reading begins again', async () => {
    deals = old(2_600);
    vendor.page_ms = slow;
    const { cycle } = connect(packReader());
    await cycle();
    vendor.page_ms = 0;
    vendor.fails = ({ token }) => (token === '1499' && requests.length === 16 ? refused : undefined);
    await cycle();
    expect(copied()).toBe(2_600);
    expect(started).toEqual([]);
  });

  it.each([
    ['refuses to go on', () => refused],
    ['says there is more, and not where', () => ({ code: 'API_SERVER_ERROR' })],
  ])('where the CRM %s each time, what it gives is what there is: nothing is removed, and changes are news', async (_name, fails) => {
    deals = old(2_600);
    vendor.fails = ({ token }) => (token === '1499' ? fails() : undefined);
    const { cycle } = connect(packReader());
    await cycle();
    expect(copied()).toBe(1_500);
    expect(requests).toHaveLength(2 * 16);

    put('old2000', 'won');
    put('old7', 'won');
    requests = [];
    await cycle();
    expect(started.sort()).toEqual(['deal.changed old7', 'deal.created old2000']);
    expect(requests).toEqual([{ changes: true }]);
    for (let i = 0; i < 96; i++) { await cycle(); expect(news()).toEqual([]); }
  });

  it.each([['its limit is reached', { code: 'API_RATE_LIMITED' }, 'vendor_budget_suspended'], ['it gives no answer', { code: 'NETWORK_ERROR' }, 'budget_exhausted']])(
    'where %s in the middle, the next cycle goes on from there', async (_name, failure, reason) => {
      deals = old(2_600);
      vendor.fails = ({ token }) => (token === '1499' ? failure : undefined);
      const { task, cycle } = connect(packReader());
      await cycle();
      expect(copied()).toBe(1_500);
      expect(state.get(task.meta.id)).toMatchObject({ last_status: 'pending', last_yield_reason: reason });
      delete vendor.fails;
      requests = [];
      await cycle();
      expect(requests[0]).toEqual({ token: '1499', changes: false });
      expect(copied()).toBe(2_600);
      expect(started).toEqual([]);
    });

  it.each(ways)('%s: where more changed than a cycle asks for, the whole list says the rest', async (_name, asks) => {
    deals = old(2_600);
    const { cycle } = connect(packReader(asks));
    await cycle();
    clock += 120 * MINUTE;
    deals = deals.map((deal, i) => (i < 700 ? { ...deal, stage: 'won', at: clock + i } : deal));
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) { await cycle(); seen.push(...news()); }
    expect(seen).toHaveLength(700);
    expect(new Set(seen).size).toBe(700);
    await cycle();
    expect(events).toEqual([]);
  });

  it('one that does not say when a deal changed shows it when the whole list is read again', async () => {
    deals = old(250);
    const { cycle } = connect(packReader('neither'));
    await cycle();
    expect(quiet()).toBe(250);
    put('new1');
    put('old3', 'won');
    const seen: string[] = [];
    for (let i = 0; i < 2; i++) { await cycle(); seen.push(...started); }
    expect(seen.sort()).toEqual(['deal.changed old3', 'deal.created new1']);
    expect(requests.every(({ changes }) => !changes)).toBe(true);
  });

  it('nor does one of those keep a deal that was removed, where its list takes several cycles', async () => {
    deals = old(2_600);
    const { cycle } = connect(packReader('neither'));
    await cycle();
    deals = deals.slice(1);
    clock += 24 * 60 * MINUTE;
    vendor.page_ms = slow;
    await cycle();
    expect(events).toEqual([]);
    await cycle();
    expect(news()).toEqual(['deleted old0']);
  });
});

it('the server gives the positions to the webhook receiver, and them and the CRMs of the packs to the removal of a connection', () => {
  const source = readFileSync(fileURLToPath(new URL('../serve/compose-listeners.ts', import.meta.url)), 'utf8');
  const given = (what: string): string => String.raw`(?:(?!\n\s*\}\);?,?\n)[\s\S])*?${what}`;
  const positions = given(String.raw`readingState: app\.housekeepingStateRef`);
  const crms = given(String.raw`resolveVendorRegistry: \(\) => liveVendorRegistry\(storage\.localManifestStore\)`);
  expect(source).toMatch(new RegExp(String.raw`await composeWebhookListeners\(\{${positions}`));
  expect(source).toMatch(new RegExp(String.raw`runPurgeConnectionData\(purgeInput, \{${positions}`));
  expect(source).toMatch(new RegExp(String.raw`runPurgeConnectionData\(purgeInput, \{${crms}`));
  expect(source).toMatch(new RegExp(String.raw`runPreviewConnectionPurgeCount\(previewInput, \{${crms}`));
});

describe('a change the CRM reports by itself', () => {
  const report = async (kind: 'created' | 'updated', id: string, stage = 'open'): Promise<void> => {
    const reader = hubspot();
    const registry = createReconcilerRegistry();
    registry.register(Object.assign(reader, { webhookProcessor: { parseEvents: () => [{ kind, record: {
      id: `hubspot_deal_acme_${id}`, modified_at: clock, _raw: { id, properties: { dealname: id, dealstage: stage, hs_lastmodifieddate: String(clock) } },
    } }] } }) as VendorReconciler);
    events.length = 0;
    started.length = 0;
    const payload = { delivery: clock };
    await createWebhookFunnel({
      registry, lookupConnectionConfig: () => ({}), enrichmentStore: facts, crmRecordMirror: mirror, readingState: state, bus, now: () => clock,
    }).handle({ vendor: 'hubspot', connection_name: 'acme', payload, headers: {}, rawBody: Buffer.from(JSON.stringify(payload)) });
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
    clock += MINUTE;
  };

  it('is news while the first reading is still on, under the name the CRM gives it', async () => {
    await report('created', 'new1');
    expect(started).toEqual(['deal.created new1']);
    await report('updated', 'old1', 'won');
    expect(started).toEqual(['deal.changed old1']);

    // The reading that follows brings the rest, and nothing twice.
    deals = [...old(3), { id: 'new1', stage: 'open', at: clock }];
    deals[1]!.stage = 'won';
    await connect(hubspot()).cycle();
    expect(events.map((event) => nativeId(event.record_id))).toEqual(['old0', 'old2']);
    expect(started).toEqual([]);
  });

  it('afterwards a deal Recued does not have is a new one, and one it has is changed, with what it was', async () => {
    deals = old(1);
    await connect(hubspot()).cycle();
    await report('updated', 'new1');
    expect(started).toEqual(['deal.created new1']);
    await report('updated', 'new1', 'won');
    expect(started).toEqual(['deal.changed new1']);
    expect(events).toMatchObject([{ event_kind: 'updated', prev: { stage: 'open' }, changed_fields: ['stage'] }]);
    await report('updated', 'new1', 'won');
    expect(events).toEqual([]);
  });
});
