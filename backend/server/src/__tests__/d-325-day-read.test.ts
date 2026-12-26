/**
 * D-325 (2026-12-25; the owner: "yea go ahead with the situation.query") — one read answers what is on a day: it says which
 * day it read, what it looked at and how current each calendar is, beside what it found, and takes "today" and "tomorrow".
 *
 * Asked "What's on tomorrow?", a model read the day, then went through the tools of each kind to be sure, and of 58 answers
 * that came from this read alone 57 said nothing was on and not that a calendar had never synced: an empty result said
 * neither what it covered nor what it could not.
 *
 * Real stores, sources, contracts, chat handler and masking throughout. Only the clock and the calendars' health are set.
 */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { piiEgress } from '@recued/gateway';
import { parseSituationQueryInput, PURSUIT_CLASS_ID, situationDay, SITUATION_QUERY_SCHEMA, TIER1_TOOL_DESCRIPTORS,
  type Asset, type AssetRule, type CollectionHealth, type ExecutionSource, type MailFactThing, type SituationResult } from '@recued/contracts';
import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { buildChatTier1Handlers, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { createSituationAccess } from '../situations/access.js';
import { createAssetOccurrenceService } from '../situations/asset-occurrence-service.js';
import { calendarsRead, SERVER_CALENDAR_ONLY_NOTE } from '../situations/calendars-read.js';
import { createSituationQuery, SituationScanBoundError } from '../situations/query.js';
import { buildSituationSources, situationSourceAccess } from '../situations/sources.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createContactStore } from '../storage/contact-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractStore, type ContractStore } from '../storage/contract-store.js';
import { createMailFactStore } from '../storage/mail-fact-store.js';
import { createReminderStore } from '../storage/reminder-store.js';
import { createSphereStore, type SphereStore } from '../storage/sphere-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type WorkEntityStore } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const LA = 'America/Los_Angeles';
const HOUR = 3_600_000;
/** 22:30 on Saturday 26 December 2026 in Los Angeles; already Sunday the 27th in UTC. */
const NOW = Date.parse('2026-12-27T06:30:00Z');
const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 's' };

type Health = Partial<CollectionHealth> | 'throws';
interface FakeCalendar { slug: string; kind: string; address?: string; health?: Health }
const collectionOf = ({ slug, kind, address, health = {} }: FakeCalendar) => ({ slug, platform: 'calendar' as const,
  provider: { kind, ...(address !== undefined ? { accountEmail: address } : {}) },
  health: (): CollectionHealth => {
    if (health === 'throws') throw new Error('no health');
    return { platform: 'calendar', slug, last_indexed_at: NOW - 60_000, pending_queue_size: 0, error_count_24h: 0, state: 'idle' as never, auth_state: 'healthy', ...health };
  } });
const GOOGLE: FakeCalendar = { slug: 'work', kind: 'gcal', address: 'ana.lin@acme.test' };
const OWN: FakeCalendar = { slug: 'local', kind: 'local' };

let db: Database.Database; let work: WorkEntityStore; let contracts: ContractStore; let spheres: SphereStore;
beforeEach(() => {
  db = new Database(':memory:'); ensureWorkEntitySchema(db);
  work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  contracts = createContractStore(db, { now: () => NOW });
  spheres = createSphereStore(db, work);
});
afterEach(() => db.close());

const world = (options: { calendars?: FakeCalendar[] | undefined; server?: string; more?: Partial<Parameters<typeof createSituationAccess>[0]> } = {}) => {
  const connected = 'calendars' in options ? options.calendars : [GOOGLE, OWN];
  const reminders = createReminderStore(db); const contacts = createContactStore(db); const mailFacts = createMailFactStore(db);
  const calendar = createCalendarTable({ db, slug: 'work' });
  const sources = buildSituationSources({ db, work, reminders, contacts, mailFacts, calendars: () => [{ slug: 'work', table: calendar }],
    now: () => NOW, timeZone: () => options.server ?? LA, sphere: (ref, source) => spheres.resolve(ref, source).sphere });
  const query = createSituationQuery({ sources, sourceForCollection: situationSourceAccess, now: () => NOW });
  const access = createSituationAccess({ contracts, query, now: () => NOW, isVaultUnlocked: () => true, spheres, timeZone: () => options.server ?? LA,
    ...(connected ? { calendars: () => calendarsRead(connected.map(collectionOf), NOW) } : {}), ...options.more });
  const event = (id: string, summary: string, start: string, hours = 1) => calendar.upsert({ size_bytes: 0, event: { source_id: id, ical_uid: id,
    calendar_id: 'primary', summary, start_at: Date.parse(start), end_at: Date.parse(start) + hours * HOUR, timezone: 'UTC', is_all_day: false,
    status: 'confirmed', created_at: NOW, updated_at: NOW } });
  const tool = buildChatTier1Handlers({ getSituationAccess: () => access } as ChatToolHandlerDeps)['situation.query']!;
  const ask = async (args: Record<string, unknown>, source: ExecutionSource = owner, zone: string | undefined = LA) => {
    const answer = await tool(args, { execution_source: source, ...(zone ? { time_zone: zone } : {}) } as never) as { ok: boolean; result: SituationResult & Record<string, unknown> };
    expect(answer.ok, JSON.stringify(answer)).toBe(true);
    return answer.result;
  };
  return { reminders, contacts, mailFacts, calendar, event, access, ask };
};
const titles = (result: SituationResult) => result.clusters.flatMap(cluster => cluster.items).filter(item => item.when.verdict === 'match')
  .map(item => item.what.value).sort();
/** The two switches a calendar read needs. */
const calendarGrants = () => { const { verb_op, collection } = situationSourceAccess('calendar')!; return [verb_op, `data.${collection}`]; };
const door = (off: string[] = [], read_spheres?: ('personal' | 'professional')[]): ExecutionSource => {
  const { contract_id } = createContractDefinitionStore(contracts, { now: () => NOW }).mint({ minted_by: 'owner', display_name: 'An AI app', scope: {},
    ...(read_spheres ? { read_spheres } : {}) });
  const entries = createContractGrantEntryStore(contracts);
  for (const entry of ['core.situation.read', 'core.work-entity.read', ...calendarGrants()]) entries.set(contract_id, entry, !off.includes(entry), NOW);
  return { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call', mcp_token_id: 'token', contract_id };
};

const EVERYTHING = ['calendar events', 'open tasks', 'reminders still to come', 'open promises', 'open bookings', 'birthdays and anniversaries',
  'other occasions', 'renewals, expiries and other dates of what the owner holds, lent things due back, and pursuits\' target days', 'bills, deliveries and reservations from email'];

/** What a read of a time says beside what it found. */
const COVERAGE = ['day', 'looked_at', 'calendars', 'note', 'target_days'];
const pursuit = (name: string, target_on?: string, more: Partial<Asset> = {}) => work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' },
  name, class_id: PURSUIT_CLASS_ID, ...(target_on ? { dates: { target_on } } : {}), ...more } as never, NOW) as unknown as Asset;

describe('D-325 one read of a day', () => {
  it('an empty day says which day it was, what was looked at, and which calendar is not up to date', async () => {
    const f = world({ calendars: [{ slug: 'bench', kind: 'caldav', health: { last_indexed_at: 0 } }, OWN] });
    const result = await f.ask({ time: '2027-01-20' });
    expect(result.clusters).toEqual([]);
    expect(result.day).toBe('Wednesday 2027-01-20 (UTC-08:00)');
    expect([...result.looked_at!].sort()).toEqual([...EVERYTHING].sort());
    expect(result.calendars).toEqual([{ name: 'CalDAV (bench)', up_to_date: false, last_synced: null }, { name: 'Recued, on this server', up_to_date: true }]);
    // First in what the model reads, so a result cut to fit keeps them.
    expect(Object.keys(result).slice(0, 4)).toEqual(['day', 'looked_at', 'calendars', 'clusters']);
  });

  it('a busy day has every kind it says it looked at, in one read', async () => {
    const f = world();
    f.event('dentist', 'Dentist', '2026-12-27T18:00:00Z');
    f.event('monday', 'Monday standup', '2026-12-28T17:00:00Z');
    const day = Date.parse('2026-12-27');
    work.writeTask({ source_id: 'recued.task', title: 'Send the quote', due_at: day, done: false }, NOW);
    work.writeCommitment({ source_id: 'recued.commitment', direction: 'outbound', statement: 'Return the ladder', derivation: 'user_declared', promised_for_at: day }, NOW);
    work.writeBooking({ source_id: 'recued.booking', title: 'Table for four', slot_start_at: Date.parse('2026-12-28T03:00:00Z'), slot_end_at: Date.parse('2026-12-28T05:00:00Z') }, NOW);
    f.reminders.create({ text: 'Call the vet', at: Date.parse('2026-12-27T20:00:00Z'), time_zone: LA, origin: {} }, NOW);
    f.contacts.upsertManual({ email: 'mia@example.test', name: 'Mia Reyes', birthday: '--12-27' }, NOW);
    const renew: AssetRule = { id: 'renew', title: 'Renew', enabled: true, muted: false, pinned: false, consequence: 'routine', expiry_policy: 'escalate_overdue',
      when: { kind: 'expiry', field: 'expires_on' }, reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [], on_day: true } };
    work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner' }, name: 'Car insurance', dates: { expires_on: '2026-12-27' }, rules: [renew] }, NOW);
    await createAssetOccurrenceService({ db, work, dispatchers: createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => NOW }),
      now: () => NOW, timeZone: () => LA }).tick();
    f.mailFacts.saveThing({ thing_id: 'power', type: 'bill', identity_keys: ['bill:power'], variables: { issuer: 'Power Co', due_at: '2026-12-27', state: 'issued' },
      passes: {}, variable_email_at: {}, last_email_at: NOW, missing: [], complete: true, created_at: NOW, updated_at: NOW } as MailFactThing);
    const result = await f.ask({ time: 'tomorrow' });
    expect(result.day).toBe('Sunday 2026-12-27 (UTC-08:00)');
    const found = titles(result).join('\n');
    for (const words of ['Dentist', 'Send the quote', 'Return the ladder', 'Table for four', 'Call the vet', 'Mia Reyes', 'Car insurance', 'Power Co']) expect(found).toContain(words);
    expect(found).not.toContain('Monday standup');
    expect(result.calendars).toEqual([{ name: 'Google Calendar (ana.lin@acme.test)', up_to_date: true }, { name: 'Recued, on this server', up_to_date: true }]);
    expect(result.note).toBeUndefined();
  });

  it('a day weeks off has none of the events until then, and still what will be waiting to be done', async () => {
    const f = world(); const rows = (result: SituationResult) => result.clusters.flatMap(cluster => cluster.items).map(item => [item.what.value, item.when.verdict]).sort();
    f.event('tonight', 'Late film', '2026-12-27T07:00:00Z', 0.5);
    for (let week = 0; week < 3; week += 1) f.event(`class${week}`, 'Spanish class', new Date(Date.parse('2026-12-28T17:00:00Z') + week * 7 * 24 * HOUR).toISOString());
    f.event('trip', 'Porto trip', '2027-01-18T09:00:00Z', 80);
    work.writeBooking({ source_id: 'recued.booking', title: 'Table for four', slot_start_at: Date.parse('2027-01-05T19:00:00Z'), slot_end_at: Date.parse('2027-01-05T21:00:00Z') }, NOW);
    f.contacts.upsertManual({ email: 'mia@example.test', name: 'Mia Reyes', birthday: '--01-08' }, NOW);
    expect(rows(await f.ask({ time: '2027-01-15' }))).toEqual([]);
    // One that runs over the day is on it; one that ends as it begins is not.
    f.event('until-midnight', 'New year party', '2027-01-20T06:00:00Z', 2);
    expect(rows(await f.ask({ time: '2027-01-20' }))).toEqual([['Porto trip', 'match']]);
    expect(rows(await f.ask({ time: 'tomorrow' }))).toEqual([]);
    work.writeTask({ source_id: 'recued.task', title: 'Send the quote', due_at: Date.parse('2027-01-04'), done: false }, NOW);
    expect(rows(await f.ask({ time: '2027-01-15' }))).toEqual([['Send the quote', 'near']]);
    // Asked for by name, one from before is still found; and days from today on have them all.
    expect(rows(await f.ask({ time: '2027-01-15', text: 'Table for four' }))).toContainEqual(['Table for four', 'near']);
    expect(rows(await f.ask({ time: { first_day: 'today', last_day: '2027-01-15' } })).filter(([, verdict]) => verdict === 'match')).toHaveLength(7);
  });

  it('a day gone by has its events, however long ago', async () => {
    const f = world();
    f.event('tuesday', 'Tuesday review', '2026-12-22T17:00:00Z');
    f.event('morning', 'Friday breakfast', '2026-12-25T16:00:00Z');
    f.event('evening', 'Friday film', '2026-12-26T04:00:00Z');
    f.event('next', 'Next Friday', '2027-01-01T17:00:00Z');
    expect(titles(await f.ask({ time: '2026-12-25' }))).toEqual(['Friday breakfast', 'Friday film']);
    expect(titles(await f.ask({ time: '2026-12-22' }))).toEqual(['Tuesday review']);
    expect(titles(await f.ask({ time: { first_day: '2026-12-21', last_day: 'today' } }))).toEqual(['Friday breakfast', 'Friday film', 'Tuesday review']);
    // A finished task is in no read, so a day gone by does not read as if it were looked for.
    expect((await f.ask({ time: '2026-12-22' })).looked_at).toContain('open tasks');
  });
});

describe('D-325 "today" and "tomorrow"', () => {
  it('are the dates on the caller\'s clock, and the answer says which', async () => {
    const f = world({ server: 'Asia/Tokyo' });
    expect((await f.ask({ time: 'today' })).day).toBe('Saturday 2026-12-26 (UTC-08:00)');
    expect((await f.ask({ time: 'tomorrow' })).day).toBe('Sunday 2026-12-27 (UTC-08:00)');
    // An AI app has no clock of its own here: the server's, which it is told.
    const app = door();
    const answer = await buildChatTier1Handlers({ getSituationAccess: () => f.access } as ChatToolHandlerDeps)['situation.query']!({ time: 'today' }, { execution_source: app } as never) as { result: SituationResult };
    expect(answer.result.day).toBe('Sunday 2026-12-27 (UTC+09:00)');
    expect((await f.ask({ time: { first_day: 'today', last_day: '2027-01-02' } })).day).toBe('Saturday 2026-12-26 – Saturday 2027-01-02 (UTC-08:00)');
    // Two offsets in one span: neither is said of the whole.
    expect((await f.ask({ time: { first_day: '2027-03-13', last_day: '2027-03-15' } })).day).toBe('Saturday 2027-03-13 – Monday 2027-03-15');
    // An instant names no day.
    const { from, to } = { from: NOW, to: NOW + HOUR };
    for (const time of [NOW, { from, to }]) expect(await f.ask({ time })).not.toHaveProperty('day');
  });

  it('read the same day as its date, and only as those words', () => {
    for (const [zone, today, tomorrow] of [[LA, '2026-12-26', '2026-12-27'], ['Asia/Tokyo', '2026-12-27', '2026-12-28'], [undefined, '2026-12-27', '2026-12-28']] as const) {
      expect([situationDay('today', NOW, zone), situationDay('tomorrow', NOW, zone), situationDay('2026-01-05', NOW, zone)]).toEqual([today, tomorrow, '2026-01-05']);
      expect(parseSituationQueryInput({ time: 'today' }, zone, NOW).time).toEqual(parseSituationQueryInput({ time: today }, zone, NOW).time);
      expect(parseSituationQueryInput({ time: { first_day: 'today', last_day: 'tomorrow' } }, zone, NOW).time)
        .toEqual(parseSituationQueryInput({ time: { first_day: today, last_day: tomorrow } }, zone, NOW).time);
    }
    const [day] = SITUATION_QUERY_SCHEMA.properties.time.anyOf as readonly { pattern?: string }[];
    for (const [text, taken] of [['today', true], ['tomorrow', true], ['2026-12-25', true], ['Today', false], ['yesterday', false], ['todays', false], ['constructor', false], ['today 2026-12-25', false]] as const) {
      expect(new RegExp(day!.pattern!, 'u').test(text), text).toBe(taken);
      const read = () => parseSituationQueryInput({ time: text }, LA, NOW);
      if (taken) expect(read, text).not.toThrow(); else expect(read, text).toThrow('give time as a day "YYYY-MM-DD", "today" or "tomorrow", days {"first_day","last_day"} or Unix ms');
    }
    expect(() => parseSituationQueryInput({ time: { first_day: 'tomorrow', last_day: 'today' } }, LA, NOW)).toThrow('Invalid situation query');
  });

  it('close a day by its date, which its records are kept by, and say nothing of what was read', async () => {
    const f = world(); f.event('film', 'Saturday film', '2026-12-27T02:00:00Z');
    const asked: string[] = [];
    const tool = buildChatTier1Handlers({ getSituationAccess: () => f.access,
      getClosingRecords: () => ({ recorded: (day: string) => { asked.push(day); return []; } }) } as unknown as ChatToolHandlerDeps)['situation.query']!;
    const answer = await tool({ time: 'today', close: true }, { execution_source: owner, time_zone: LA } as never) as { ok: boolean; result: SituationResult & { how_to_close?: string } };
    expect(titles(answer.result)).toEqual(['Saturday film']);
    expect(asked).toEqual(['2026-12-26']);
    expect(answer.result.how_to_close).toContain('To close 2026-12-26 with the user');
    for (const field of COVERAGE) expect(answer.result).not.toHaveProperty(field);
  });
});

// The owner, 2026-12-25: "go ahead", to one line beside a day's list for a pursuit's own date.
describe('D-325 a pursuit\'s own date', () => {
  it('is named beside its day, as no item of it, and on no other day', async () => {
    const f = world(); pursuit('Run a half marathon', '2027-01-10'); pursuit('Learn piano');
    f.event('brunch', 'Brunch', '2027-01-10T19:00:00Z');
    const day = await f.ask({ time: '2027-01-10' });
    expect(day.target_days).toEqual([{ pursuit: 'Run a half marathon', on: '2027-01-10' }]);
    expect(day.clusters.flatMap(cluster => cluster.items).map(item => item.what.value)).toEqual(['Brunch']);
    expect(day.omitted).toBe(0);
    expect(day.looked_at).toContain('renewals, expiries and other dates of what the owner holds, lent things due back, and pursuits\' target days');
    // Before what was found, so a result cut to fit keeps it.
    expect(Object.keys(day).slice(0, 5)).toEqual(['day', 'looked_at', 'calendars', 'target_days', 'clusters']);
    // Not coming up the day before, and not overdue the day after.
    for (const time of ['2027-01-09', '2027-01-11']) expect(await f.ask({ time }), time).not.toHaveProperty('target_days');
  });

  it('is each one in the days asked about, both ends included, soonest first', async () => {
    const f = world(); pursuit('Read 12 books', '2027-01-31'); const spanish = pursuit('Learn Spanish');
    pursuit('B1 exam', '2027-01-14', { belongs_to: spanish.id, settings: { milestone: true } }); pursuit('Run a half marathon', '2027-01-10');
    // A part that is no milestone, one ended, one deleted, and one past the days asked about.
    pursuit('Verbs', '2027-01-20', { belongs_to: spanish.id }); pursuit('Paint the shed', '2027-01-12', { status: 'retired', attributes: { ended_as: 'let_go' } });
    work.deleteAsset(pursuit('Sail to Hydra', '2027-01-12').id, { tombstone: true, now: NOW }); pursuit('Learn to dive', '2027-02-01');
    expect((await f.ask({ time: { first_day: '2027-01-10', last_day: '2027-01-31' } })).target_days).toEqual([
      { pursuit: 'Run a half marathon', on: '2027-01-10' }, { pursuit: 'B1 exam', milestone_of: 'Learn Spanish', on: '2027-01-14' },
      { pursuit: 'Verbs', on: '2027-01-20' }, { pursuit: 'Read 12 books', on: '2027-01-31' }]);
  });

  it('is read on the reader\'s clock, for "today" and for instants', async () => {
    const f = world(); pursuit('Run a half marathon', '2026-12-26'); pursuit('Ski a black run', '2026-12-27');
    const on = async (time: unknown, zone?: string) => ((await f.ask({ time }, owner, zone)).target_days ?? []).map(each => each.pursuit);
    expect(await on('today')).toEqual(['Run a half marathon']); expect(await on('tomorrow')).toEqual(['Ski a black run']);
    expect(await on('today', 'UTC')).toEqual(['Ski a black run']);
    expect(await on(NOW)).toEqual(['Run a half marathon']);
    // Midnight to midnight is one day, and a span past the years a date is written in is still read.
    const midnight = Date.parse('2026-12-27T08:00:00Z');
    expect(await on({ from: midnight - 24 * HOUR, to: midnight })).toEqual(['Run a half marathon']);
    expect(await on({ from: 0, to: 8.64e15 })).toEqual(['Run a half marathon', 'Ski a black run']);
  });

  it('says which are private, a milestone of a private one with them', async () => {
    const f = world(); const drinking = pursuit('Stop drinking', '2027-01-10', { settings: { sensitive: true } });
    pursuit('A month without', '2027-01-10', { belongs_to: drinking.id, settings: { milestone: true } }); pursuit('Run a half marathon', '2027-01-10');
    expect((await f.ask({ time: '2027-01-10' })).target_days).toEqual([
      { pursuit: 'A month without', milestone_of: 'Stop drinking', on: '2027-01-10', private: true },
      { pursuit: 'Run a half marathon', on: '2027-01-10' }, { pursuit: 'Stop drinking', on: '2027-01-10', private: true }]);
  });

  it('is told only to a reader who may read what the owner holds, and of those in its spheres', async () => {
    const f = world(); pursuit('Get promoted', '2027-01-10', { sphere_override: 'professional' });
    const guitar = pursuit('Learn guitar', undefined, { sphere_override: 'personal' });
    pursuit('Run a half marathon', '2027-01-10', { sphere_override: 'personal' });
    pursuit('Play at the office party', '2027-01-10', { sphere_override: 'professional', belongs_to: guitar.id, settings: { milestone: true } });
    const at = (source: ExecutionSource) => f.ask({ time: '2027-01-10' }, source);
    expect((await at(door())).target_days?.map(day => day.pursuit)).toEqual(['Get promoted', 'Play at the office party', 'Run a half marathon']);
    // The pursuit a milestone is part of is named only where that one may be read too.
    expect((await at(door([], ['professional']))).target_days).toEqual([{ pursuit: 'Get promoted', on: '2027-01-10' }, { pursuit: 'Play at the office party', on: '2027-01-10' }]);
    const none = await at(door(['core.work-entity.read']));
    expect(none).not.toHaveProperty('target_days'); expect(none.looked_at!.join()).not.toContain('target days');
  });

  it('is not told to a close of its day, whose evening asks about it, nor to the suggestions', async () => {
    const f = world(); pursuit('Run a half marathon', '2026-12-26');
    const closed = await f.ask({ time: 'today', close: true });
    expect(closed).not.toHaveProperty('target_days'); expect(JSON.stringify(closed.clusters)).not.toContain('half marathon');
    const own = world({ more: { readsPursuits: () => true } });
    expect(await own.access.read({ time: '2026-12-26' }, owner)).not.toHaveProperty('target_days');
    expect(await f.access.prefetch('half marathon', owner, new AbortController().signal)).not.toHaveProperty('target_days');
  });
});

describe('D-325 how current each calendar is', () => {
  it('is calendar.search\'s verdict, with when one that is behind last synced, on the reader\'s clock', async () => {
    const f = world({ calendars: [GOOGLE, { slug: 'old', kind: 'graph', address: 'ana@home.test', health: { last_indexed_at: Date.parse('2026-12-25T18:05:00Z') } },
      { slug: 'signed-out', kind: 'gcal', health: { auth_state: 'expired' as never } }, { slug: 'broken', kind: 'caldav', health: 'throws' },
      { slug: 'catching-up', kind: 'ics_feed', health: { pending_queue_size: 3 } }, { slug: 'other', kind: 'not-known' }] });
    const { calendars } = await f.ask({ time: 'today' });
    expect(calendars!.map(({ name, up_to_date }) => [name.replace(/ \(.*/u, ''), up_to_date])).toEqual([['Google Calendar', true], ['Outlook', false],
      ['Google Calendar', false], ['CalDAV', false], [expect.any(String), false], ['other', true]]);
    expect(calendars![1]).toEqual({ name: 'Outlook (ana@home.test)', up_to_date: false, last_synced: 'Friday 2026-12-25 10:05 (UTC-08:00)' });
    expect(calendars![2]!.name).toBe('Google Calendar (signed-out)');
    expect(calendars![3]).toEqual({ name: 'CalDAV (broken)', up_to_date: false, last_synced: null });
  });

  it('says so when the only calendar is the one every server makes for itself, so an empty day is not the owner\'s free day', async () => {
    expect((await world({ calendars: [OWN] }).ask({ time: 'today' })).note).toBe(SERVER_CALENDAR_ONLY_NOTE);
    expect(await world({ calendars: [{ ...GOOGLE, slug: 'local' }] }).ask({ time: 'today' })).not.toHaveProperty('note');
    const none = await world({ calendars: [] }).ask({ time: 'today' });
    expect(none.calendars).toEqual([]);
    expect(none.looked_at).not.toContain('calendar events'); expect(none.looked_at).toContain('open tasks');
  });

  it('is told only to a reader who may read calendars, and of those in its spheres', async () => {
    const f = world({ calendars: [GOOGLE, { slug: 'home', kind: 'caldav' }, OWN] });
    for (const off of calendarGrants()) {
      const without = await f.ask({ time: 'today' }, door([off]));
      expect(without, off).not.toHaveProperty('calendars'); expect(without.looked_at, off).not.toContain('calendar events');
      expect(without.looked_at, off).toContain('open tasks');
    }
    const every = await f.ask({ time: 'today' }, door());
    expect(every.calendars).toHaveLength(3); expect(every.looked_at).toContain('calendar events');
    const atWork = door([], ['professional']);
    const none = await f.ask({ time: 'today' }, atWork);
    expect(none.calendars).toEqual([]); expect(none.looked_at).not.toContain('calendar events');
    // A whole account placed, or one calendar in it.
    for (const placed of ['calendar:work', 'calendar:work:primary']) {
      spheres.setSource(placed, 'professional'); spheres.setSource('calendar:home', 'personal');
      const read = await f.ask({ time: 'today' }, atWork);
      expect(read.calendars, placed).toEqual([{ name: 'Google Calendar (ana.lin@acme.test)', up_to_date: true }]);
      expect(read.looked_at).toContain('calendar events');
      spheres.setSource(placed, null);
    }
    // Another account whose name starts the same is another account.
    spheres.setSource('calendar:work-old', 'professional');
    expect((await f.ask({ time: 'today' }, atWork)).calendars).toEqual([]);
  });
});

describe('D-325 where the coverage is not said', () => {
  it('the suggestions\' own read, a looked-up fact and the chat\'s lookup are as they were', async () => {
    const own = world({ more: { readsPursuits: () => true } });
    const suggestions = await own.access.read({ time: 'today' }, owner);
    // Their run for tomorrow still reads what is on tonight.
    own.event('tonight', 'Late film', '2026-12-27T07:00:00Z', 0.5);
    expect((await own.access.read({ time: '2026-12-27' }, owner)).clusters.flatMap(cluster => cluster.items).map(item => item.what.value)).toEqual(['Late film']);
    const looked = await world().access.prefetch('anything on?', owner, new AbortController().signal);
    const fact = await world({ more: { factContext: () => ({ root: 'x' }) as never } }).access.read({ context: { root: { kind: 'rule', asset_id: 'a', rule_id: 'r' } } }, owner);
    for (const result of [suggestions, looked, fact]) for (const field of COVERAGE) expect(result).not.toHaveProperty(field);
  });

  it('a source that did not finish is named in `partial`, not as looked at', async () => {
    const query = createSituationQuery({ now: () => NOW, sourceForCollection: situationSourceAccess, sources: [
      { id: 'a', collection: 'task', verb_op: 'x', covers: 'open tasks', read: () => [] },
      { id: 'b', collection: 'mail_fact', verb_op: 'x', covers: 'bills', read: () => { throw new SituationScanBoundError('too many'); } }] });
    const access = createSituationAccess({ contracts, query, now: () => NOW, isVaultUnlocked: () => true });
    const result = await access.read({ time: NOW }, owner);
    expect(result.looked_at).toEqual(['open tasks']); expect(result.partial).toEqual(['mail_fact']);
  });
});

describe('D-325 what the model is told', () => {
  it('the tool opens with the day question, and keeps every other use', () => {
    const { description } = TIER1_TOOL_DESCRIPTORS['situation.query']!;
    expect(description.startsWith('What is on for the owner in a `time`: `"today"`, `"tomorrow"`, a day `"2026-11-05"`')).toBe(true);
    expect(description).toContain('One call answers a question about a day: `looked_at` says what was read, and `calendars` which are up to date.');
    // 2026-10-26: without these two sentences no comparison question reached the native comparison.
    expect(description).toContain('For owner Chat comparisons of a saved reading with a declared rule target, request context: it returns host-calculated comparison facts with both input citations. Attribute text is not a rule target.');
    // Every chat turn carries it: 2,685 characters before this, and no room for much more in a 32k window.
    expect(description.length).toBeLessThanOrEqual(2_710);
  });

  /** What a real chat turn that reads `time` sends its model. */
  const sentFor = async (f: ReturnType<typeof world>, time: string): Promise<string[]> => {
    const chatDb = new Database(':memory:'); ensureChatSchema(chatDb);
    const chatStore = createChatStore(chatDb); chatStore.setRollingBriefEnabled(false);
    const sent: string[] = []; let ids = 0;
    const handlers = buildChatTier1Handlers({ getSituationAccess: () => f.access, getContactStore: () => f.contacts } as ChatToolHandlerDeps);
    const tool = { ...TIER1_TOOL_DESCRIPTORS['situation.query'], tier: 1 as const };
    const orchestrator = createChatOrchestrator({ chatStore, broadcast: { emit: () => undefined },
      registry: { list: () => [tool], listByTier: () => [tool], getByName: () => tool, subscribeRefresh: () => () => undefined,
        dispatch: async (_name: string, args: unknown) => handlers['situation.query']!(args, { execution_source: owner, time_zone: LA } as never) },
      selfSignature: { server_kind: 'recued', version: '1.0.0', instance_id: 'inst-test' }, mintId: () => `id-${++ids}`, now: () => NOW,
      piiLedgerStore: piiEgress.createSessionLedgerStore(), fieldPrivacyResolver: createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(db),
        CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS),
      executeAiCall: async (_manifest: unknown, request: Record<string, unknown>) => { sent.push(String(request['llm.prompt']));
        return { body: { response: sent.length === 1 ? '' : 'ok', events: [], tool_calls: sent.length === 1 ? [{ tool: 'situation.query', args: { time } }] : [] } }; } } as never);
    chatStore.createSession({ id: 's', now: NOW });
    await orchestrator.runTurn({ session_id: 's', message: 'What is on that day?', picker_state: { current: 'self' }, time_zone: LA } as never);
    chatDb.close();
    return sent;
  };

  it('a calendar\'s address reaches the model as a stand-in, as in calendar.search', async () => {
    const f = world({ calendars: [{ ...GOOGLE, health: { last_indexed_at: 0 } }, OWN] });
    const sent = await sentFor(f, 'today');
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.at(-1)).toMatch(/Google Calendar \([^)@]+@[^)]+\)/u);
    expect(sent.at(-1)).toContain('Saturday 2026-12-26 (UTC-08:00)');
    expect(sent.join('\n')).not.toContain('ana.lin@acme.test');
  });

  it('a person a pursuit names reaches the model by the stand-in they have elsewhere', async () => {
    const f = world(); const mia = f.contacts.upsertManual({ email: 'mia@example.test', name: 'Mia Reyes' }, NOW);
    work.writeCommitment({ source_id: 'recued.commitment', direction: 'outbound', statement: 'Bring the sheet music', derivation: 'user_declared',
      counterparty_contact_id: mia.contact_id, promised_for_at: Date.parse('2027-01-10') }, NOW);
    const duet = pursuit('Play a duet with Mia Reyes', '2027-01-10');
    pursuit('First run-through', '2027-01-10', { belongs_to: duet.id, settings: { milestone: true } });
    const last = (await sentFor(f, '2027-01-10')).at(-1)!;
    expect(last).toContain('"on":"2027-01-10"'); expect(last).not.toContain('Mia Reyes');
    const named = [...last.matchAll(/"(?:pursuit|milestone_of)":"Play a duet with ([^"]+)"/gu)].map(match => match[1]);
    expect(named).toHaveLength(2); expect(new Set(named).size).toBe(1);
  });
});
