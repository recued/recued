/** D-343 slice 2 (§4, ruling 18) — `episode.record`: the owner's record of a day, in their words,
 *  one call for the day. Each record is something they did or skipped, about an item on that day's
 *  agenda or about nothing planned, kept as a stored, declared episode. Before this, no chat tool
 *  wrote an episode: the chat said it had "noted" a day, and nothing kept it.
 *
 *  ⛔ DRIVEN ON THE REAL STORES AND HANDLERS: the history store, a calendar table, the work store and
 *  the contact store. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, TIER1_TOOL_DESCRIPTORS, episodeRecordChecklist, isWriteRuleTool, qualifyWorkEntityId, tier1CallDetails, tier1CallTitle, tier1WriteStaysInRecued, writeRuleScopeOf, type ExecutionSource, type SituationRef } from '@recued/contracts';
import { buildChatTier1Handlers, buildChatToolRegistryInputs, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { withTurnZone } from '../chat-clock.js';
import { checkEpisodeRecord, EPISODE_RECORD_OP_ID, episodeRecordAsk, KEPT_NAMED_MAX } from '../episode-record-tool.js';
import { createPursuitEveningAsks } from '../situations/pursuit-evening-asks.js';
import { createClosingRecords } from '../situations/closing-records.js';
import { situationSourceAccess } from '../situations/sources.js';
import { createCalendarTable } from '../collections/calendar/calendar-table.js';
import { createContactStore } from '../storage/contact-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';

const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
const app: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call-1', mcp_token_id: 'tok-1', contract_id: 'app-1' };
/** The owner's chat before they are asked (the check), and the approved run, which carries the
 *  turn's zone in its arguments and none of its own. */
const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, time_zone: 'Europe/Dublin' } as never;
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;
const overMcp = { channel: 'mcp_wire', mcp_token_id: 'tok-1', execution_source: app, owner_approved: true } as never;
type Refused = { ok: false; reason: string; detail: string };
/** Saturday 7 November 2026, 21:00 in Dublin, which is on UTC in November. */
const NOW = Date.parse('2026-11-07T21:00:00Z');
const DUBLIN = { time_zone: 'Europe/Dublin' };

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); });
afterEach(() => db.close());

const harness = (granted: (source: ExecutionSource, op: string) => boolean = () => true) => {
  ensureWorkEntitySchema(db); const work = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(work);
  const dispatchers = createWorkEntityDispatchers({ store: work, resolver: createWorkEntityResolver(work), now: () => NOW });
  const history = createProactiveHistoryStore(db, createProactiveProposalStore(db));
  const contacts = createContactStore(db); const calendar = createCalendarTable({ db, slug: 'local' });
  const announced: string[][] = [];
  const closing = createClosingRecords({ db, history, work, calendars: () => [{ slug: 'local', table: calendar }], contacts,
    timeZone: () => 'Europe/Dublin', now: () => NOW,
    onRecorded: (episodes) => { announced.push(episodes.map(episode => episode.title)); } });
  const deps = {
    getClosingRecords: () => closing,
    getWorkEntityCrudDeps: () => ({ store: work, dispatchers }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOwnerGoverned: () => true, isOpGranted: (source: ExecutionSource, op?: string) => op === undefined || granted(source, op) }),
    now: () => NOW,
  } as unknown as ChatToolHandlerDeps;
  const ana = contacts.upsertManual({ email: 'ana@example.com', name: 'Ana' }, NOW - 86_400_000);
  // Friday's call with Ana at Café Lumen, 15:00–15:30, which a stranger was asked to as well.
  calendar.upsert({ size_bytes: 0, now: NOW - 86_400_000, event: { source_id: 'call-ana', ical_uid: 'call-ana', calendar_id: 'home',
    summary: 'Call with Ana', location: 'Café Lumen', start_at: Date.parse('2026-11-06T15:00:00Z'), end_at: Date.parse('2026-11-06T15:30:00Z'),
    timezone: 'Europe/Dublin', is_all_day: false, status: 'confirmed', created_at: 1, updated_at: 1, attendees: [
      { email: 'ana@example.com', response_status: 'accepted' }, { email: 'stranger@example.net', response_status: 'accepted' },
      { email: 'me@example.com', response_status: 'accepted', is_self: true }] } });
  const call = calendar.get('call-ana')!;
  const callRef: SituationRef = { collection: 'calendar', id: `local:${call.record_id}` };
  const spanish = work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Spanish' }, NOW - 86_400_000);
  const spanishRef: SituationRef = { collection: 'asset', id: spanish.id };
  return { history, work, dispatchers, deps, ana, callRef, spanishRef, announced, record: buildChatTier1Handlers(deps)['episode.record']! };
};

describe('D-343 — a day closed from a messenger or the chat refreshes an open Yours or Today', () => {
  it('announces the records once they are written, and nothing for a day refused', async () => {
    const f = harness();
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Spanish', outcome: 'done', item: f.spanishRef },
      { title: 'Went for a walk', outcome: 'done' }] }, approved);
    expect(f.announced).toEqual([['Spanish', 'Went for a walk']]);
    // A day not yet begun is refused before anything is written, so nothing is announced.
    const refused = await f.record({ day: '2026-11-09', ...DUBLIN, records: [{ title: 'Early', outcome: 'done' }] }, approved);
    expect(refused).toMatchObject({ ok: false });
    expect(f.announced).toHaveLength(1);
  });
});

describe('D-343 — a record cites a pursuit by the id work.search gives', () => {
  it('reads it as the pursuit, and keeps its local ref', async () => {
    // The owner's day, 2026-11-14: a record citing a pursuit by its qualified id was refused.
    const f = harness();
    const qualified = qualifyWorkEntityId({ kind: 'asset', source_id: 'recued.asset', local_id: f.spanishRef.id });
    const day = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Spanish', outcome: 'done', item: { collection: 'asset', id: qualified } }] };
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    expect(f.history.episodes()[0]).toMatchObject({ subjects: [f.spanishRef] });
  });
});

describe('D-343 — recording a task as done ticks it off, with that switch', () => {
  it('refuses, before the owner is asked, a caller who may record the day but not tick tasks off', async () => {
    const f = harness((_source, op) => op !== 'core.work-entity.task.mark-done');
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    const day = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Booked the dentist', outcome: 'done', item: { collection: 'task', id: task.id } }] };
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('needs "Mark a task done"') });
    // A skipped task ticks nothing off, so it needs no such switch.
    const skipped = { ...day, records: [{ ...day.records[0]!, outcome: 'skipped' }] };
    expect(await checkEpisodeRecord(f.deps, skipped, inChat)).toBeNull();
    expect(f.work.readTask(task.id)?.done).toBe(false);
  });
});

describe('D-343 slice 2 — the chat records a day in one call', () => {
  it('writes each thing done or skipped as the owner’s record, asked before the owner is', async () => {
    const f = harness();
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    const taskRef = { collection: 'task', id: task.id };
    const haircut = (await f.dispatchers.bookingCreate({ title: 'Haircut', slot_start_at: Date.parse('2026-11-06T10:00:00Z'),
      slot_end_at: Date.parse('2026-11-06T11:00:00Z'), counterparty_contact_id: f.ana.contact_id } as never)).booking;
    const haircutRef = { collection: 'booking', id: haircut.id };
    const day = { day: '2026-11-06', ...DUBLIN, records: [
      { title: 'Did the call with Ana', outcome: 'done', item: f.callRef },
      { title: 'Haircut, Ana cut it', outcome: 'done', item: haircutRef },
      { title: 'Booked the dentist', outcome: 'done', item: taskRef },
      { title: 'Spanish', outcome: 'skipped', item: f.spanishRef },
      { title: 'Went for a walk', outcome: 'done' },
    ] };
    // One ask, the day's checklist in the owner's words.
    expect(tier1CallTitle('episode.record', day)).toBe('Record your day, Fri 6 Nov');
    // Shown without the "did" its heading says; the record keeps the owner's words (below).
    expect(tier1CallDetails('episode.record', day)).toEqual({ args: { Done: ['The call with Ana', 'Haircut, Ana cut it', 'Booked the dentist', 'Went for a walk'],
      Skipped: ['Spanish'], 'Ticks off': ['Booked the dentist'] } });
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect(f.history.episodes()).toEqual([]);
    // It stays in Recued, and three approved days can become one standing rule for any day.
    expect(tier1WriteStaysInRecued('episode.record', day)).toBe(true);
    expect([isWriteRuleTool('episode.record'), writeRuleScopeOf('episode.record', day)]).toEqual([true, '']);
    expect(await f.record(day, approved)).toEqual({ ok: true, result: { recorded: 5, day: '2026-11-06', records: [
      { title: 'Did the call with Ana', outcome: 'done' }, { title: 'Haircut, Ana cut it', outcome: 'done' }, { title: 'Booked the dentist', outcome: 'done' },
      { title: 'Spanish', outcome: 'skipped' }, { title: 'Went for a walk', outcome: 'done' }], ticked_off: ['Book the dentist', 'Haircut'],
      next: 'What is in ticked_off is closed, any date that goes with it too: make no other call for it.' } });
    // The owner, 2026-11-14 — one approval for the day: the task recorded as done is ticked off by it.
    expect(f.work.readTask(task.id)?.done).toBe(true);
    // 2026-12-24 (D-343 §10.61) — and the booking completed; the call and the pursuit are nothing a day closes.
    expect(f.work.readBooking(haircut.id)?.lifecycle_state).toBe('completed');
    // Friday closed on Saturday: done on Friday, at its last moment on the owner's clock (Dublin is UTC
    // in November), not when the record was approved.
    expect(f.work.readTask(task.id)?.completed_at).toBe(Date.parse('2026-11-07T00:00:00Z') - 1);
    const saved = new Map(f.history.episodes().map((episode) => [episode.title, episode]));
    expect(saved.size).toBe(5);
    for (const episode of saved.values()) {
      expect(episode).toMatchObject({ basis: 'declared', assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [] });
    }
    // An event's record is the event: its window, its place and the people in it whom Recued knows.
    expect(saved.get('Did the call with Ana')).toMatchObject({ outcome: 'done', when: { from: Date.parse('2026-11-06T15:00:00Z'), to: Date.parse('2026-11-06T15:30:00Z') },
      people: [f.ana.contact_id], subjects: [f.callRef], evidence: [f.callRef] });
    expect(saved.get('Did the call with Ana')!.where?.name).toBe('Café Lumen');
    // A booking's, its slot and the person it is with.
    expect(saved.get('Haircut, Ana cut it')).toMatchObject({ when: { from: Date.parse('2026-11-06T10:00:00Z'), to: Date.parse('2026-11-06T11:00:00Z') },
      people: [f.ana.contact_id], subjects: [haircutRef] });
    // Anything else spans its day, on the owner's clock.
    const friday = { from: Date.parse('2026-11-06T00:00:00Z'), to: Date.parse('2026-11-07T00:00:00Z') };
    expect(saved.get('Booked the dentist')).toMatchObject({ outcome: 'done', when: friday, subjects: [taskRef], evidence: [taskRef], people: [] });
    expect(saved.get('Spanish')).toMatchObject({ outcome: 'skipped', when: friday, subjects: [f.spanishRef] });
    expect(saved.get('Went for a walk')).toMatchObject({ outcome: 'done', when: friday, subjects: [], evidence: [], people: [] });
  });
  // 2026-12-25 — found by a test run at 1 in the morning, whose booking of two hours before began the day before.
  it('asks for how something done felt with it, and for nothing of the kind on a skip, which has its reason (2026-12-27)', () => {
    const { records } = (TIER1_TOOL_DESCRIPTORS['episode.record'].arg_schema as {
      properties: { records: { items: { properties: Record<string, { description?: string }> } } };
    }).properties;
    expect(records.items.properties.title!.description).toBe('What they did, in their words. For something done, how it felt or what hurt, if they said, goes with it.');
  });
  it('keeps what ran past midnight on the day it is recorded for', async () => {
    const f = harness(); const at = (iso: string) => Date.parse(`${iso}:00Z`);
    const book = async (title: string, from: string, to: string) => ({ title, outcome: 'done', item: { collection: 'booking',
      id: (await f.dispatchers.bookingCreate({ title, slot_start_at: at(from), slot_end_at: at(to) } as never)).booking.id } });
    const [concert, fair, dinner] = [await book('Concert', '2026-11-05T22:00', '2026-11-06T01:00'),
      await book('Book fair', '2026-11-03T09:00', '2026-11-06T17:00'), await book('Dinner', '2026-11-05T21:00', '2026-11-06T00:30')];
    await f.record({ day: '2026-11-06', ...DUBLIN, records: [concert, fair] }, approved);
    await f.record({ day: '2026-11-05', ...DUBLIN, records: [dinner] }, approved);
    const kept = (day: string) => f.deps.getClosingRecords!()!.recorded(day, 'Europe/Dublin').map(({ title }) => title).sort();
    expect(['2026-11-03', '2026-11-05', '2026-11-06'].map(kept)).toEqual([[], ['Dinner'], ['Book fair', 'Concert']]);
    // The part of each from that day on; what began that day has its whole time, its end past midnight too.
    const when = new Map(f.history.episodes().map((episode) => [episode.title, episode.when])); const friday = at('2026-11-06T00:00');
    expect([when.get('Concert'), when.get('Book fair'), when.get('Dinner')]).toEqual([{ from: friday, to: at('2026-11-06T01:00') },
      { from: friday, to: at('2026-11-06T17:00') }, { from: at('2026-11-05T21:00'), to: at('2026-11-06T00:30') }]);
  });
  it('keeps one record per item per day, and closes today up to now', async () => {
    const f = harness();
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Spanish', outcome: 'done', item: f.spanishRef }] }, approved);
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Spanish, unit 5 after all', outcome: 'skipped', item: f.spanishRef }] }, approved);
    let records = f.history.episodes();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ title: 'Spanish, unit 5 after all', outcome: 'skipped', when: { from: Date.parse('2026-11-07T00:00:00Z'), to: NOW } });
    // Another day is another record.
    await f.record({ day: '2026-11-05', ...DUBLIN, records: [{ title: 'Spanish', outcome: 'done', item: f.spanishRef }] }, approved);
    records = f.history.episodes();
    expect(records).toHaveLength(2);
    // Something not planned is one record per thing said.
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Went for a walk', outcome: 'done' }] }, approved);
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'went for a  walk', outcome: 'done' }] }, approved);
    expect(f.history.episodes()).toHaveLength(3);
  });
  it('reads the day on the turn’s clock, which the approved run carries', async () => {
    const f = harness();
    // The chat fills the turn's zone in before it holds the call, so the approved run has it.
    const day = { day: '2026-11-07', records: [{ title: 'Early run', outcome: 'done' }] };
    expect(withTurnZone('episode.record', day, 'Asia/Tokyo')).toEqual({ ...day, time_zone: 'Asia/Tokyo' });
    // 21:00 in Dublin is 06:00 on Sunday in Tokyo, and 13:00 on Saturday in Los Angeles.
    await f.record({ day: '2026-11-08', time_zone: 'Asia/Tokyo', records: [{ title: 'Early run', outcome: 'done' }] }, approved);
    await f.record({ day: '2026-11-07', time_zone: 'America/Los_Angeles', records: [{ title: 'Lunch out', outcome: 'done' }] }, approved);
    const byTitle = new Map(f.history.episodes().map((episode) => [episode.title, episode]));
    expect(byTitle.get('Early run')!.when).toEqual({ from: Date.parse('2026-11-07T15:00:00Z'), to: NOW });
    expect(byTitle.get('Lunch out')!.when).toEqual({ from: Date.parse('2026-11-07T08:00:00Z'), to: NOW });
    // With none, the server's own clock.
    expect((await checkEpisodeRecord(f.deps, { day: '2026-11-08', records: [{ title: 'x', outcome: 'done' }] }, approved) as Refused).detail)
      .toBe('episode.record: `day` is today or an earlier day, not 2026-11-08');
  });
});

describe('D-343 slice 2 — what a day’s records are refused for, before the owner is asked', () => {
  it('refuses what a record cannot take, and writes nothing', async () => {
    const f = harness();
    const ok = { title: 'Ran 5 km', outcome: 'done' };
    for (const [call, words] of [
      [{ day: '6 Nov', records: [ok] }, '`day` is the day the records are for, as YYYY-MM-DD'],
      [{ day: '2026-11-08', records: [ok] }, '`day` is today or an earlier day, not 2026-11-08'],
      [{ day: '2026-11-06', records: [] }, '`records` lists what they did or skipped that day, 1 to 50 of them'],
      [{ day: '2026-11-06', records: Array.from({ length: 51 }, (_, n) => ({ title: `Thing ${n}`, outcome: 'done' })) }, '1 to 50 of them'],
      [{ day: '2026-11-06', records: ['ran'] }, 'records[0] is {"title": …, "outcome": "done", "skipped" or "said_no"}'],
      [{ day: '2026-11-06', records: [{ ...ok, when: 'morning' }] }, 'records[0] takes `title`, `outcome`, `item`, `pursuit`, `pursuits`, `day`, `reason` and `until`, not `when`'],
      [{ day: '2026-11-06', records: [{ ...ok, title: ' ' }] }, 'records[0].title is what they did, in their words, at most 500 characters'],
      [{ day: '2026-11-06', records: [{ ...ok, title: 'x'.repeat(501) }] }, 'at most 500 characters'],
      [{ day: '2026-11-06', records: [{ ...ok, outcome: 'partly' }] }, 'records[0].outcome is `done`, `skipped` or `said_no`'],
      // 2026-12-06 (D-342 §36) — a reason is their words, when they gave one.
      [{ day: '2026-11-06', records: [{ ...ok, outcome: 'skipped', reason: '  ' }] }, 'records[0].reason is why they gave, in their words, at most 300 characters'],
      [{ day: '2026-11-06', records: [{ ...ok, outcome: 'said_no', reason: 'x'.repeat(301) }] }, 'at most 300 characters; leave it out when they gave none'],
      [{ day: '2026-11-06', records: [{ ...ok, item: 'task-1' }] }, "records[0].item is an agenda item's `ref` from situation.query"],
      [{ day: '2026-11-06', records: [{ ...ok, item: { collection: 'task', id: 'task-none' } }] }, 'records[0].item names no task item `task-none`'],
      [{ day: '2026-11-06', records: [{ ...ok, item: { collection: 'invoice', id: 'inv-1' } }] }, 'records[0].item names no invoice item `inv-1`'],
      [{ day: '2026-11-06', records: [{ ...ok, item: f.spanishRef }, { title: 'Spanish again', outcome: 'skipped', item: f.spanishRef }] },
        'records[1] repeats an earlier record: send each thing once'],
      [{ day: '2026-11-06', records: [ok, { title: 'ran 5 KM', outcome: 'done' }] }, 'records[1] repeats an earlier record'],
      [{ day: '2026-11-06', records: [ok], when: 'evening' }, 'it takes `day`, `records` and `left_out`, not `when`'],
    ] as const) {
      const refused = await checkEpisodeRecord(f.deps, call, inChat) as Refused;
      expect(refused, JSON.stringify(call).slice(0, 120)).toMatchObject({ ok: false, reason: 'invalid_args' });
      expect(refused.detail, JSON.stringify(call).slice(0, 120)).toContain(words);
    }
    expect(f.history.episodes()).toEqual([]);
  });
  // 2026-12-06 (D-342 §36; the owner: "so how should a refusal be part of it, recorded and shown as it? (along with reason if
  //   have)") — a no is a record of its own kind, and why is kept in their words.
  it('keeps a no as a skip they said no to, and why in their words, and shows it on the card before the yes', async () => {
    const f = harness();
    const call = { day: '2026-11-07', ...DUBLIN, records: [
      { title: 'Grammar drills', outcome: 'said_no', reason: '  I hated it,   too dry ', item: f.spanishRef },
      { title: 'Spanish group', outcome: 'skipped', reason: 'no time today' },
      { title: 'Ran 5 km', outcome: 'done' }] };
    expect(await checkEpisodeRecord(f.deps, call, inChat)).toBeNull();
    expect(episodeRecordChecklist(call)).toEqual([{ title: 'Ran 5 km', outcome: 'done' }, { title: 'Spanish group (no time today)', outcome: 'skipped' },
      { title: 'Grammar drills (I hated it, too dry)', outcome: 'said_no' }]);
    // The card the owner says yes to lists each, under its own heading, with why.
    expect(tier1CallDetails('episode.record', call).args).toMatchObject({ Done: ['Ran 5 km'], Skipped: ['Spanish group (no time today)'],
      'Said no': ['Grammar drills (I hated it, too dry)'] });
    expect(await f.record(call, approved)).toMatchObject({ ok: true });
    const kept = f.history.episodes();
    expect(kept.find(row => row.title === 'Grammar drills')).toMatchObject({ outcome: 'skipped', declined: true, reason: 'I hated it, too dry',
      subjects: [f.spanishRef] });
    expect(kept.find(row => row.title === 'Spanish group')).toMatchObject({ outcome: 'skipped', reason: 'no time today' });
    expect(kept.find(row => row.title === 'Spanish group')).not.toHaveProperty('declined');
    expect(kept.find(row => row.title === 'Ran 5 km')).not.toHaveProperty('reason');
    // The store keeps a no only as a skip.
    expect(() => f.history.saveEpisode({ title: 'x', when: { from: NOW - 3_600_000, to: NOW - 1_800_000 }, people: [], subjects: [], evidence: [],
      basis: 'declared', sensitive: [], storage_reason: 'owner_record', outcome: 'done', declined: true } as never, NOW)).toThrow('Invalid episode refusal');
  });
  // 2026-12-08 (D-342 §51; the owner: "go with the chat slice and dated pause") — a no to a pursuit until a day: kept with the
  //   day, which the card names; refused for anything but a no to a pursuit, and for a day not after the record's or a year on.
  it('keeps a no to a pursuit until a day, names the day on the card, and refuses one for anything else', async () => {
    const f = harness();
    const spanish = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Learn Spanish',
      class_id: PURSUIT_CLASS_ID } as never, NOW - 86_400_000);
    const ref = { collection: 'asset', id: spanish.id };
    const call = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Spanish', outcome: 'said_no', reason: 'moving house', pursuit: ref, until: '2027-01-01' }] };
    expect(await checkEpisodeRecord(f.deps, call, inChat)).toBeNull();
    expect(tier1CallDetails('episode.record', call).args).toMatchObject({ 'Said no': ['Spanish, until Fri 1 Jan (moving house)'] });
    // 2026-12-27 — the chat is told the no it sent, and the day it holds off until: told "skipped", it said the pause had not worked.
    expect((await f.record(call, approved) as { result: unknown }).result).toEqual({ recorded: 1, day: '2026-11-07',
      records: [{ title: 'Spanish', outcome: 'said_no', until: 'Friday 2027-01-01' }] });
    expect(f.history.episodes().find(row => row.title === 'Spanish')).toMatchObject({ declined: true, until: '2027-01-01', reason: 'moving house', subjects: [ref] });
    for (const [record, words] of [
      [{ title: 'Spanish', outcome: 'skipped', pursuit: ref, until: '2027-01-01' }, 'records[0].until is for a no to one of their pursuits'],
      [{ title: 'Spanish', outcome: 'said_no', until: '2027-01-01' }, 'records[0].until is for a no to one of their pursuits'],
      [{ title: 'Spanish', outcome: 'said_no', pursuit: ref, until: 'January' }, 'records[0].until is the first day it may come up again, as YYYY-MM-DD'],
      [{ title: 'Spanish', outcome: 'said_no', pursuit: ref, until: '2026-11-07' }, 'after 2026-11-07 and within a year'],
      [{ title: 'Spanish', outcome: 'said_no', pursuit: ref, until: '2027-11-08' }, 'after 2026-11-07 and within a year'],
    ] as const) {
      const refused = await checkEpisodeRecord(f.deps, { day: '2026-11-07', records: [record] }, inChat) as Refused;
      expect(refused, JSON.stringify(record)).toMatchObject({ ok: false, reason: 'invalid_args' });
      expect(refused.detail, JSON.stringify(record)).toContain(words);
    }
    // A year on is the latest (another day, which keeps nothing yet).
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-06', records: [{ title: 'Spanish', outcome: 'said_no', pursuit: ref, until: '2027-11-06' }] }, inChat)).toBeNull();
    // The store keeps a day only on a no, and only a day.
    const base = { title: 'x', when: { from: NOW - 3_600_000, to: NOW - 1_800_000 }, people: [], subjects: [], evidence: [], basis: 'declared', sensitive: [],
      storage_reason: 'owner_record', outcome: 'skipped' };
    expect(() => f.history.saveEpisode({ ...base, until: '2027-01-01' } as never, NOW)).toThrow('Invalid episode pause');
    expect(() => f.history.saveEpisode({ ...base, declined: true, until: 'soon' } as never, NOW)).toThrow('Invalid episode pause');
  });
  // 2026-12-27 — "hurt my knee, no running for two weeks" holds off nothing but the running, which its words say. The chat was told
  //   "skipped", so it said the call had come back as a skip, and offered to pause the whole pursuit or did so.
  it('tells the chat that a no to a part of a pursuit is kept, and that the pursuit goes on', async () => {
    const f = harness(); const pursuit = (name: string) => ({ collection: 'asset', id: f.work.writeAsset({ source_id: 'recued.asset',
      source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: PURSUIT_CLASS_ID } as never, NOW - 86_400_000).id });
    const shape = pursuit('Get back in shape'); const spanish = pursuit('Learn Spanish');
    const told = async (day: string, records: unknown[]) => (await f.record({ day, ...DUBLIN, records }, approved) as {
      result: { records: Array<{ title: string; outcome: string }>; next?: string } }).result;
    const goesOn = 'Their no is kept as they said it: later suggestions read it, and the pursuit goes on with the rest. Say so in one short line and offer nothing more.';
    const knee = { title: 'No running until 20 January', outcome: 'said_no', reason: 'hurt my knee', pursuit: shape };
    expect(await told('2026-11-07', [knee])).toEqual({ recorded: 1, day: '2026-11-07', records: [{ title: knee.title, outcome: 'said_no' }], next: goesOn });
    // Beside what they did for it, and beside another pursuit's dated no.
    expect(await told('2026-11-06', [{ title: 'Swam 20 min', outcome: 'done', pursuit: shape }, knee,
      { title: 'Spanish', outcome: 'said_no', pursuit: spanish, until: '2027-01-01' }])).toMatchObject({ next: goesOn, counts_toward: ['Get back in shape'],
      records: [{ outcome: 'done' }, { outcome: 'said_no' }, { outcome: 'said_no', until: 'Friday 2027-01-01' }] });
    // Nothing goes on after a no to something that is no pursuit, or one held off until a day.
    for (const [day, record] of [['2026-11-05', { title: 'Karaoke', outcome: 'said_no' }],
      ['2026-11-03', { ...knee, until: '2027-01-01' }]] as const) expect(await told(day, [record]), day).not.toHaveProperty('next');
  });
  // 2026-12-27 — "still sick" was kept as skipped, and the chat said that it "counts toward Get back in shape".
  it('tells the chat to say of a skipped step only that it is recorded as skipped, without its pursuit', async () => {
    const f = harness(); const pursuit = (name: string) => ({ collection: 'asset', id: f.work.writeAsset({ source_id: 'recued.asset',
      source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: PURSUIT_CLASS_ID } as never, NOW - 86_400_000).id });
    const shape = pursuit('Get back in shape'); const spanish = pursuit('Learn Spanish');
    const told = async (day: string, records: unknown[]) => (await f.record({ day, ...DUBLIN, records }, approved) as { result: { next?: string } }).result;
    const onlySkipped = 'Of what was skipped, say only that it is recorded as skipped, and leave its pursuit out of the answer.';
    const walk = { title: 'The morning walk', outcome: 'skipped', reason: 'still sick', pursuit: shape };
    expect(await told('2026-11-07', [walk])).toEqual({ recorded: 1, day: '2026-11-07', records: [{ title: walk.title, outcome: 'skipped' }], next: onlySkipped });
    // Beside another pursuit's work, too; not where that pursuit was worked on after all, nor for something that serves none.
    expect(await told('2026-11-06', [walk, { title: 'Two pages of Spanish', outcome: 'done', pursuit: spanish }]))
      .toMatchObject({ counts_toward: ['Learn Spanish'], next: onlySkipped });
    expect(await told('2026-11-05', [walk, { title: 'Swam 20 min', outcome: 'done', pursuit: shape }])).not.toHaveProperty('next');
    expect(await told('2026-11-04', [{ title: 'Karaoke', outcome: 'skipped' }])).not.toHaveProperty('next');
  });
  // 2026-12-08 (D-342 §51) — a no to a pursuit kept citing only that pursuit cites no item, though the pursuit is its first
  //   subject: sent again in its shape, as "not until January" after the day's "skip Spanish", it replaces it (live, it was
  //   refused as a repeat, and the model told the owner the pause was kept). In the other shape, a no until a day takes the
  //   kept one's shape and replaces it; the same no until the same day is refused as a repeat, as before.
  it("replaces the day's no to a pursuit with a no until a day, in either shape, and refuses the same no again", async () => {
    // One store for the test: each case its own pursuit and day.
    const f = harness();
    for (const [shapes, day] of [['pursuit, pursuit', '2026-11-07'], ['item, pursuit', '2026-11-06'], ['pursuit, item', '2026-11-05']] as const) {
      const spanish = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: `Learn Spanish ${day}`,
        class_id: PURSUIT_CLASS_ID } as never, NOW - 5 * 86_400_000);
      const ref = { collection: 'asset', id: spanish.id }; const on = { day, ...DUBLIN };
      const its = () => f.history.episodes().filter((episode) => episode.subjects.some((subject) => subject.id === spanish.id));
      const [keptCites, datedCites] = shapes.split(', ').map((shape) => (shape === 'item' ? { item: ref } : {}));
      const no = { title: 'Spanish', outcome: 'said_no', reason: 'too tired', pursuit: ref, ...keptCites };
      const dated = { title: 'spanish', outcome: 'said_no', reason: 'moving house', pursuit: ref, until: '2027-01-01', ...datedCites };
      const first = await f.record({ ...on, records: [no] }, approved);
      expect(first, `${shapes}: ${JSON.stringify(first)}`).toMatchObject({ ok: true });
      expect(await checkEpisodeRecord(f.deps, { ...on, records: [dated] }, inChat), shapes).toBeNull();
      expect(await f.record({ ...on, records: [dated] }, approved), shapes).toMatchObject({ ok: true });
      expect(its(), shapes).toHaveLength(1);
      expect(its()[0], shapes).toMatchObject({ declined: true, until: '2027-01-01', reason: 'moving house' });
      // The same no until the same day, in the shape it was not kept in (it is kept in the first no's): nothing new, refused
      //   before the owner is asked.
      const { item: _cited, ...bare } = dated as typeof dated & { item?: unknown };
      const other = keptCites.item === undefined ? { ...bare, item: ref } : bare;
      expect(await checkEpisodeRecord(f.deps, { ...on, records: [other] }, inChat), shapes)
        .toMatchObject({ ok: false, reason: 'invalid_args', detail: expect.stringContaining(`${day} already keeps "spanish" (skipped)`) });
    }
  });
  // 2026-12-08 (D-343 §10.46; the owner, asked whether two pursuits' records in the same words should stay apart: "yes") — a
  //   record citing no item is its words, and its words and its pursuit when the day keeps them for another pursuit: two
  //   pursuits' records in the same words are two records, whatever their outcomes, said together or apart, and each said
  //   again replaces its own (they were its words alone, so guitar's replaced piano's). A record in those words that served
  //   no pursuit is still the same record said again for one. A no until a day takes no shape from another pursuit's.
  it("keeps two pursuits' records in the same words apart, and each said again replaces its own", async () => {
    const f = harness();
    const pursuit = (name: string) => f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name,
      class_id: PURSUIT_CLASS_ID } as never, NOW - 5 * 86_400_000);
    const piano = pursuit('Learn piano'); const guitar = pursuit('Learn guitar');
    const pianoRef = { collection: 'asset', id: piano.id }; const guitarRef = { collection: 'asset', id: guitar.id };
    const ofIt = (id: string, day: string) => f.history.episodes().filter((episode) => episode.subjects.some((subject) => subject.id === id)
      && new Date(episode.when.from).toISOString().slice(0, 10) === day);
    // Apart, in another outcome: piano's done, then guitar's no, then each again.
    const on = { day: '2026-11-07', ...DUBLIN };
    expect(await f.record({ ...on, records: [{ title: 'Practice', outcome: 'done', pursuit: pianoRef }] }, approved)).toMatchObject({ ok: true });
    const guitarNo = { title: 'practice', outcome: 'said_no', reason: 'sore fingers', pursuit: guitarRef };
    expect(await checkEpisodeRecord(f.deps, { ...on, records: [guitarNo] }, inChat)).toBeNull();
    expect(await f.record({ ...on, records: [guitarNo] }, approved)).toMatchObject({ ok: true });
    expect(ofIt(piano.id, on.day)).toMatchObject([{ outcome: 'done' }]);
    expect(ofIt(guitar.id, on.day)).toMatchObject([{ outcome: 'skipped', declined: true, reason: 'sore fingers' }]);
    expect(await f.record({ ...on, records: [{ ...guitarNo, until: '2027-01-01' }] }, approved)).toMatchObject({ ok: true });
    expect(await f.record({ ...on, records: [{ title: 'Practice', outcome: 'done', reason: 'scales', pursuit: pianoRef }] }, approved)).toMatchObject({ ok: true });
    expect(ofIt(piano.id, on.day)).toMatchObject([{ outcome: 'done', reason: 'scales' }]);
    expect(ofIt(guitar.id, on.day)).toMatchObject([{ declined: true, until: '2027-01-01' }]);
    // Piano's deleted from its History: guitar's, said again, still replaces its own.
    f.history.deleteEpisode(ofIt(piano.id, on.day)[0]!.id, NOW, false);
    expect(await f.record({ ...on, records: [{ ...guitarNo, reason: 'a cut finger', until: '2027-01-01' }] }, approved)).toMatchObject({ ok: true });
    expect(ofIt(guitar.id, on.day)).toMatchObject([{ reason: 'a cut finger', until: '2027-01-01' }]);
    // Together, in one call: two records.
    const sixth = { day: '2026-11-06', ...DUBLIN };
    expect(await f.record({ ...sixth, records: [{ title: 'Practice', outcome: 'done', pursuit: pianoRef },
      { title: 'Practice', outcome: 'done', pursuit: guitarRef }] }, approved)).toMatchObject({ ok: true });
    expect(ofIt(piano.id, sixth.day)).toHaveLength(1);
    expect(ofIt(guitar.id, sixth.day)).toHaveLength(1);
    // A no until a day takes no shape from another pursuit's: piano's no cites piano as its item; guitar's until a day,
    //   in the other shape, is its own record, and piano's is as it was.
    const fifth = { day: '2026-11-05', ...DUBLIN };
    expect(await f.record({ ...fifth, records: [{ title: 'Practice', outcome: 'said_no', item: pianoRef, pursuit: pianoRef }] }, approved)).toMatchObject({ ok: true });
    const guitarUntil = { title: 'Practice', outcome: 'said_no', pursuit: guitarRef, until: '2027-01-01' };
    expect(await checkEpisodeRecord(f.deps, { ...fifth, records: [guitarUntil] }, inChat)).toBeNull();
    expect(await f.record({ ...fifth, records: [guitarUntil] }, approved)).toMatchObject({ ok: true });
    expect(ofIt(piano.id, fifth.day)).toMatchObject([{ declined: true, subjects: [pianoRef] }]);
    expect(ofIt(piano.id, fifth.day)[0]).not.toHaveProperty('until');
    expect(ofIt(guitar.id, fifth.day)).toMatchObject([{ declined: true, until: '2027-01-01' }]);
    // A record in those words that served no pursuit, said again for one, is the same record.
    const fourth = { day: '2026-11-04', ...DUBLIN };
    expect(await f.record({ ...fourth, records: [{ title: 'Practice', outcome: 'done' }] }, approved)).toMatchObject({ ok: true });
    expect(await f.record({ ...fourth, records: [{ title: 'Practice', outcome: 'done', pursuit: pianoRef }] }, approved)).toMatchObject({ ok: true });
    expect(f.history.episodes().filter((episode) => new Date(episode.when.from).toISOString().slice(0, 10) === fourth.day)).toMatchObject([{ subjects: [pianoRef] }]);
  });
  // 2026-12-06 (D-342 §37; the owner: "or pursuits if benefit more than one") — one record, every pursuit it served.
  it('keeps a record toward each pursuit it served, names each on the card, and refuses one that is no pursuit', async () => {
    const f = harness();
    const pursuit = (name: string) => f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name,
      class_id: PURSUIT_CLASS_ID } as never, NOW - 86_400_000);
    const law = pursuit('Become a lawyer'); const spanish = pursuit('Learn Spanish');
    const lawRef = { collection: 'asset', id: law.id }; const spanishRef = { collection: 'asset', id: spanish.id };
    const call = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Read a law article in Spanish', outcome: 'done', pursuits: [lawRef, spanishRef, lawRef] }] };
    expect(await checkEpisodeRecord(f.deps, call, inChat)).toBeNull();
    expect(await episodeRecordAsk(f.deps, call, inChat)).toMatchObject({ counts_toward: expect.arrayContaining([{ id: law.id, name: 'Become a lawyer' },
      { id: spanish.id, name: 'Learn Spanish' }]) });
    expect(await f.record(call, approved)).toMatchObject({ ok: true });
    expect(f.history.episodes().find(row => row.title === 'Read a law article in Spanish')?.subjects).toEqual([lawRef, spanishRef]);
    // A thing among them, none at all, or too many are refused, before the owner is asked.
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', records: [{ title: 'x', outcome: 'done', pursuits: [lawRef, f.spanishRef] }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('records[0].pursuits[1] names no pursuit they were working toward on 2026-11-07') });
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', records: [{ title: 'x', outcome: 'done', pursuits: [] }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('records[0].pursuits lists the refs of the 1 to 5 pursuits it served') });
  });

  it('keeps to the contract: off for an AI app until granted, and an item only of a kind it may read', async () => {
    const calendarRead = situationSourceAccess('calendar')!.verb_op;
    const f = harness((source, op) => source.channel !== 'mcp' || (op === EPISODE_RECORD_OP_ID && grantRecord) || (op === calendarRead && grantCalendar));
    let grantRecord = false; let grantCalendar = false;
    const day = { day: '2026-11-06', records: [{ title: 'Did the call with Ana', outcome: 'done', item: f.callRef }] };
    expect(await f.record(day, overMcp)).toEqual({ ok: false, reason: 'classification_blocked', detail: "'episode.record' is not available for this contract." });
    grantRecord = true;
    expect(await f.record(day, overMcp)).toEqual({ ok: false, reason: 'classification_blocked',
      detail: 'episode.record: records[0].item: Reading calendar items is not available for this contract.' });
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-06', records: [{ title: 'Went for a walk', outcome: 'done' }] }, overMcp)).toBeNull();
    grantCalendar = true;
    expect(await f.record(day, overMcp)).toMatchObject({ ok: true, result: { recorded: 1 } });
    expect(f.history.episodes()).toHaveLength(1);
  });
});

describe('2026-11-30 (the season drive) — a record of an item that served a pursuit counts in the pursuit\'s days too', () => {
  /** A pursuit as Yours keeps it. */
  const pursuitOf = (f: ReturnType<typeof harness>, name: string, status?: 'retired', at = NOW - 86_400_000) => f.work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit', ...(status ? { status, attributes: { ended_as: 'let_go' } } : {}) }, at);
  it('keeps the item as its first subject and the pursuit beside it, and the pursuit\'s history reads it', async () => {
    // The season drive's "Spanish conversation group" and "parkrun" went on their events alone.
    const f = harness();
    const learn = pursuitOf(f, 'Learn a language');
    const pursuit = { collection: 'asset', id: learn.id };
    const day = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana, all in Spanish', outcome: 'done', item: f.callRef, pursuit }] };
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    const [episode] = f.history.episodes();
    expect(episode!.subjects).toEqual([f.callRef, pursuit]);
    expect(f.history.listedEpisodes({ subject: pursuit }, 10).map((e) => e.title)).toEqual(['Call with Ana, all in Spanish']);
    // Recorded again for the same item, it replaces the record: one per item per day, as before.
    await f.record({ ...day, records: [{ ...day.records[0]!, title: 'Call with Ana' }] }, approved);
    expect(f.history.episodes().map((e) => e.title)).toEqual(['Call with Ana']);
  });
  it('refuses, before the owner is asked, a pursuit that is no pursuit, one that ended before that day, and a ref that is no asset', async () => {
    const f = harness();
    const ended = pursuitOf(f, 'Write a novel', 'retired', NOW - 3 * 86_400_000);
    const with_ = (pursuit: unknown) => ({ day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef, pursuit }] });
    for (const pursuit of [f.spanishRef, { collection: 'asset', id: ended.id }]) {
      expect(await checkEpisodeRecord(f.deps, with_(pursuit), inChat))
        .toMatchObject({ ok: false, detail: expect.stringContaining('names no pursuit they were working toward on 2026-11-06') });
    }
    expect(await checkEpisodeRecord(f.deps, with_({ collection: 'task', id: 't1' }), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining("records[0].pursuit is one of their pursuits' `ref`") });
    expect(f.history.episodes()).toEqual([]);
  });
  it('counts a day in a pursuit ended that evening or later: the owner ends it in the close itself (D-343 ruling 25)', async () => {
    // The season drive, day 3: "No Spanish — I'm going to let Spanish go for now". The chat ended the pursuit, then
    // proposed the day's record with its skip on the pursuit; refused as ended, it went again with no link at all.
    const f = harness();
    const spanish = pursuitOf(f, 'Learn Spanish', 'retired', NOW);
    const ref = { collection: 'asset', id: spanish.id };
    const day = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'No Spanish', outcome: 'skipped', item: ref, pursuit: ref }] };
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    // Its own item and the pursuit it served are one subject, kept once.
    expect(f.history.episodes()[0]!.subjects).toEqual([ref]);
    // A late close of an earlier day, while it was still worked toward, links it too; a day after it ended does not.
    const earlier = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana, all in Spanish', outcome: 'done', item: f.callRef, pursuit: ref }] };
    expect(await checkEpisodeRecord(f.deps, earlier, inChat)).toBeNull();
    const novel = pursuitOf(f, 'Write a novel', 'retired', NOW - 86_400_000);
    expect(await checkEpisodeRecord(f.deps, { ...earlier, day: '2026-11-07', records: [{ ...earlier.records[0]!, pursuit: { collection: 'asset', id: novel.id } }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('names no pursuit they were working toward on 2026-11-07') });
  });
});


describe('2026-11-30 (the season drive) — a record says something of each pursuit its evening asked about', () => {
  // Day 2 of the Daily drive: "Strength session done, no run today. Went to the Spanish conversation group." The close
  // asked about two meetings left out, and the record that followed left the run out too.
  /** A pursuit marked Ask me in the evening, which the evening notice of `day` asked about. */
  const asked = (f: ReturnType<typeof harness>, name: string, settings: Record<string, unknown> = {}, day = '2026-11-07') => {
    const pursuit = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit',
      settings: { evening: true, ...settings } } as never, NOW - 86_400_000);
    createPursuitEveningAsks(db).note([pursuit.id], day);
    return pursuit;
  };
  const gym = { title: 'Strength session', outcome: 'done' };
  const day = { day: '2026-11-07', ...DUBLIN, records: [gym] };
  const ref = (id: string) => ({ collection: 'asset', id });

  it('refuses one that says nothing of it, saying which and how, every time; one about it or naming it in left_out goes', async () => {
    const f = harness();
    const run = asked(f, 'Run a half marathon');
    const refused = await checkEpisodeRecord(f.deps, day, inChat) as Refused;
    expect(refused).toMatchObject({ ok: false, reason: 'invalid_args' });
    expect(refused.detail).toBe('episode.record: the evening of 2026-11-07 asked them about Run a half marathon '
      + `{"collection":"asset","id":"${run.id}"}, and no record here is about it. If they said anything about it, even in passing `
      + '("no run today" is skipped), add it, done or skipped, in their words, with its ref as `item`. If they said nothing of it, '
      + `or said to leave it out, name it in \`left_out\`: [{"collection":"asset","id":"${run.id}"}].`);
    // Nothing remembered: the same call is refused again.
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toMatchObject({ ok: false });
    // 2026-12-11 (D-342 §56 slice 2) — a record of it on another day says so: it is that day's, not the evening's (live, the
    //   race resent on its Sunday until the turn ran out). A record of another pursuit on another day is not named.
    const race = { title: 'Half marathon, finished in 2 hours 5 minutes', outcome: 'done', day: '2026-11-01', pursuit: ref(run.id) };
    const other = asked(f, 'Learn Spanish', {}, '2026-11-01');
    const raced = await checkEpisodeRecord(f.deps, { ...day, records: [gym, race, { title: 'Lesson', outcome: 'done', day: '2026-11-03', pursuit: ref(other.id) }] }, inChat) as Refused;
    expect(raced.detail).toContain(`{"collection":"asset","id":"${run.id}"}, and no record here is about it. The record of it on 2026-11-01 is of that day, `
      + 'not of 2026-11-07. If they said anything about it, even in passing');
    expect(refused.detail).not.toContain('is of that day');
    // About it as its item, as the pursuit an item served, or named as said nothing of: it goes.
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [gym, { title: 'No run today', outcome: 'skipped', item: ref(run.id) }] }, inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana, then a run', outcome: 'done', item: f.callRef, pursuit: ref(run.id) }] }, inChat))
      .toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: [ref(run.id)] }, inChat)).toBeNull();
    // The approved run keeps the records and nothing of left_out, which it never refuses for.
    expect(await f.record({ ...day, left_out: [ref(run.id)] }, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    expect(f.history.episodes().map((e) => e.title)).toEqual(['Strength session']);
  });

  it('refuses a left_out that names no pursuit worked toward that day; asks nothing of a day its evening did not ask, or of one not asked', async () => {
    const f = harness();
    const run = asked(f, 'Run a half marathon');
    // 2026-12-25 (D-343 §10.66) — something else is left out of the day as it is, and says nothing of the run.
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: [f.callRef] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('asked them about Run a half marathon') });
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: [f.callRef, ref(run.id)] }, inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: [{}] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('left_out[0] is the `ref` of one of their pursuits, or of something the day keeps as skipped') });
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: [f.spanishRef] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('left_out[0] names no pursuit they were working toward on 2026-11-07') });
    expect(await checkEpisodeRecord(f.deps, { ...day, left_out: ref(run.id) }, inChat))
      .toMatchObject({ ok: false,
        detail: expect.stringContaining('`left_out` lists the pursuits they said nothing of or said to leave out') });
    // Friday's evening did not ask about it; a pursuit asked on Friday is not Saturday's.
    expect(await checkEpisodeRecord(f.deps, { ...day, day: '2026-11-06' }, inChat)).toBeNull();
    asked(f, 'Read more', {}, '2026-11-06');
    // Without Ask me in the evening, or no longer worked toward, none is asked about.
    f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, settings: { evening: false } } as never, NOW);
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    const ended = asked(f, 'Write a novel');
    f.work.writeAsset({ id: ended.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, status: 'retired',
      attributes: { ended_as: 'let_go' } } as never, NOW);
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
  });

  it('names several, a private one as the close names it, and the owner\'s ask says what it leaves out', async () => {
    const f = harness();
    const run = asked(f, 'Run a half marathon'); const piano = asked(f, 'Learn piano', { sensitive: true });
    const refused = await checkEpisodeRecord(f.deps, day, inChat) as Refused;
    expect(refused.detail).toContain(`Run a half marathon {"collection":"asset","id":"${run.id}"}`);
    expect(refused.detail).toContain(`Pursuit in Yours {"collection":"asset","id":"${piano.id}"}`);
    expect(refused.detail).not.toContain('Learn piano');
    expect(refused.detail).toContain('and no record here is about them. If they said anything about one,');
    expect(refused.detail)
      .toContain('If they said nothing of one, or said to leave one out, name it in `left_out` by its ref.');
    // As the chat's registry wires it: refused, then with one about the run and the piano left out, its ask says so.
    const inputs = buildChatToolRegistryInputs(f.deps);
    expect(await inputs.tier1Checks['episode.record'](day, inChat)).toMatchObject({ ok: false });
    const sent = { ...day, records: [gym, { title: 'No run', outcome: 'skipped', item: ref(run.id) }], left_out: [ref(piano.id)] };
    expect(await inputs.tier1Checks['episode.record'](sent, inChat)).toBeNull();
    expect(tier1CallDetails('episode.record', sent, await inputs.tier1AskLabels['episode.record'](sent, inChat)).args)
      .toEqual({ Done: ['Strength session'], Skipped: ['No run'], Pursuit: ['Run a half marathon'], 'Left out': ['Pursuit in Yours'] });
    // A record about each leaves nothing out.
    const both = { ...day, records: [gym, { title: 'No run', outcome: 'skipped', item: ref(run.id) }, { title: 'Scales', outcome: 'done', item: ref(piano.id) }] };
    // 2026-12-26 — the piano counts, and the run, skipped, is named apart from it.
    expect(tier1CallDetails('episode.record', both, await inputs.tier1AskLabels['episode.record'](both, inChat)).args)
      .toEqual({ Done: ['Strength session', 'Scales'], Skipped: ['No run'], 'Counts toward': ['Pursuit in Yours'], Pursuit: ['Run a half marathon'] });
  });
});

describe('2026-11-30 (the owner: "a pursuit … is just a tool call away, from anywhere and whenever") — one recorded earlier that day is not left out', () => {
  it('lets through the evening\'s record of a day whose pursuit was recorded earlier, from any conversation, and its ask leaves it off "Left out"', async () => {
    const f = harness();
    const run = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Run a half marathon',
      class_id: 'pursuit', settings: { evening: true } } as never, NOW - 86_400_000);
    createPursuitEveningAsks(db).note([run.id], '2026-11-07');
    // At noon, in another conversation: "Ran 6 km with Ana after our call." — recorded on its own, on the call, for the
    // pursuit it served, and approved.
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Ran 6 km with Ana', outcome: 'done', item: f.callRef,
      pursuit: { collection: 'asset', id: run.id } }] }, approved)).toMatchObject({ ok: true });
    const closing = (f.deps.getClosingRecords as () => import('../situations/closing-records.js').ClosingRecords)();
    expect(closing.recorded('2026-11-07', 'Europe/Dublin')).toEqual([expect.objectContaining({ ref: f.callRef, pursuit: { collection: 'asset', id: run.id } })]);
    expect([...closing.citedOn('2026-11-07', 'Europe/Dublin')]).toEqual([run.id]);
    // In the evening, the close leaves out what is already recorded.
    const evening = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Strength session', outcome: 'done' }] };
    expect(await checkEpisodeRecord(f.deps, evening, inChat)).toBeNull();
    const inputs = buildChatToolRegistryInputs(f.deps);
    expect(tier1CallDetails('episode.record', evening, await inputs.tier1AskLabels['episode.record'](evening, inChat)).args).not.toHaveProperty('Left out');
  });
});

describe('2026-11-30 (the owner: "episode.record -> this_earlier_day -> agenda has it on this date -> link it") — a record that cites nothing is linked to what its words name', () => {
  // The anytime replay: a pursuit named in the message was linked 9 of 9 times from the app's chat, 4 of 9 from Telegram.
  const DAY = 86_400_000;
  const pursuitOf = (f: ReturnType<typeof harness>, name: string, settings: Record<string, unknown> = {}) => f.work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit', settings } as never, NOW - DAY);
  const piano = (title: string, extra: Record<string, unknown> = {}) => ({ day: '2026-11-07', ...DUBLIN, records: [{ title, outcome: 'done', ...extra }] });

  it('links it to the one pursuit its words name, keeps it on the approved run, and names it on the ask and in the result', async () => {
    const f = harness();
    const learn = pursuitOf(f, 'Learn piano'); pursuitOf(f, 'Run a half marathon');
    const day = piano('30 minutes of piano');
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    const inputs = buildChatToolRegistryInputs(f.deps);
    expect(tier1CallDetails('episode.record', day, await inputs.tier1AskLabels['episode.record'](day, inChat)).args)
      .toEqual({ Done: ['30 minutes of piano'], 'Counts toward': ['Learn piano'] });
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 1, counts_toward: ['Learn piano'] } });
    expect(f.history.episodes()[0]!.subjects).toEqual([{ collection: 'asset', id: learn.id }]);
  });

  it('says beside them what their progress reads, and that a record changes none of it (2026-12-19)', async () => {
    // deepseek-flash, its thinking off, read `counts_toward` alone as the progress counted ("counted toward Learn Spanish
    // for Seville") and never set the owner's "That's 1 of 30".
    const f = harness();
    const learn = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Learn piano',
      class_id: 'pursuit', readings: { progress: { value: 12, unit: 'hours', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    // 2026-12-27 — with the call spelled out: Claude Haiku never sent it for "that's 3 sessions now" (0 of 4).
    const note = (reads: string, them = 'it') => `${reads}A record counts the day and changes no progress. If the user gave a new number for the whole of ${them} `
      + '(“that\'s 3 now”, not one for this day alone), set it now with work.update on that pursuit, `readings`: {"progress": {"value": …, "unit": …}}, without '
      + 'reading it first; if they gave none, leave it, and your reply does not mention it: neither that no number was given nor that the progress stays as it was, '
      + 'even if an earlier reply did.';
    expect(await f.record(piano('30 minutes of piano'), approved)).toMatchObject({ ok: true,
      result: { counts_toward: ['Learn piano'], progress: note('Learn piano reads 12 hours. ') } });
    expect(f.work.readAsset(learn.id)!.readings.progress).toMatchObject({ value: 12, unit: 'hours' });
    // One with no number yet, and a private one, whose number is not shown, as its name is not.
    const fit = pursuitOf(f, 'Get fit');
    const secret = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Quiet plan',
      class_id: 'pursuit', settings: { sensitive: true }, readings: { progress: { value: 2, unit: 'units', as_of: NOW - DAY, evidence: [] } } } as never, NOW - DAY);
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [
      { title: 'A long walk', outcome: 'done', pursuit: { collection: 'asset', id: fit.id } },
      { title: 'An hour on it', outcome: 'done', pursuit: { collection: 'asset', id: secret.id } }] }, approved)).toMatchObject({ ok: true,
      // Two made at the same moment: their order is the store's tie-break, so only which, not in what order.
      // 2026-12-26 — nothing is said of the number one with none does not work toward.
      result: { counts_toward: expect.arrayContaining(['Get fit', 'Pursuit in Yours']), progress: note('', 'one of these') } });
    // One that works toward a number and has none yet is still named so.
    const read = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Read more',
      class_id: 'pursuit', attributes: { target: '24 books' } } as never, NOW - DAY);
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'A chapter', outcome: 'done', pursuit: { collection: 'asset', id: read.id } }] },
      approved)).toMatchObject({ ok: true, result: { counts_toward: ['Read more'], progress: note('Read more has no number yet. ') } });
  });

  it('brings up no number for one that has none and works toward none, and still takes the first they give (2026-12-26)', async () => {
    // Thirty evenings played: "That pursuit still has no number set … tell me a target if you want one tracked", after every yes.
    const f = harness(); const fit = pursuitOf(f, 'Get fit'); const book = pursuitOf(f, 'Write my book');
    const first = (it: string, them: string) => `If the user gave a number for the whole of ${it} (“that's 3 now”, not one for this day alone), that is its `
      + 'progress, and nothing has kept it yet: set it now with work.update on that pursuit, `readings`: {"progress": {"value": …, "unit": …}}, without reading '
      + `it first. If they gave none, nothing is left to do for ${them}, and your reply does not mention it: neither that no number was given nor that the progress `
      + 'stays as it was, even if an earlier reply did.';   // 2026-12-27: said once, it came back after every evening's yes
    const walk = { title: 'A long walk', outcome: 'done', pursuit: { collection: 'asset', id: fit.id } };
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [walk] }, approved))
      .toMatchObject({ ok: true, result: { counts_toward: ['Get fit'], progress: first('it', 'it') } });
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [walk, { title: 'Two pages', outcome: 'done', pursuit: { collection: 'asset', id: book.id } }] }, approved))
      .toMatchObject({ ok: true, result: { counts_toward: expect.arrayContaining(['Get fit', 'Write my book']), progress: first('one of these', 'them') } });
  });

  it('counts a day toward a pursuit only for what was done: one skipped or said no to is named, and its result counts nothing (2026-12-26)', async () => {
    const f = harness(); const fit = pursuitOf(f, 'Get fit'); const book = pursuitOf(f, 'Write my book');
    const inputs = buildChatToolRegistryInputs(f.deps); const ref = (id: string) => ({ collection: 'asset', id });
    const shown = async (records: unknown[]) => { const day = { day: '2026-11-07', ...DUBLIN, records };
      return tier1CallDetails('episode.record', day, await inputs.tier1AskLabels['episode.record'](day, inChat)).args; };
    const skipped = { title: 'Walk', outcome: 'skipped', reason: 'sick', pursuit: ref(fit.id) };
    const no = { title: 'Writing', outcome: 'said_no', reason: 'not this week', until: '2026-11-14', pursuit: ref(book.id) };
    expect(await shown([skipped])).toEqual({ Skipped: ['Walk (sick)'], Pursuit: ['Get fit'] });
    // A no until a day holds its pursuit off: its yes says so.
    expect(await shown([skipped, no])).toEqual({ Skipped: ['Walk (sick)'], 'Said no': ['Writing, until Sat 14 Nov (not this week)'],
      Pursuit: ['Get fit'], Pauses: ['Write my book'] });
    expect(await shown([{ title: 'One page', outcome: 'done', pursuit: ref(book.id) }, no])).toEqual({ Done: ['One page'],
      'Said no': ['Writing, until Sat 14 Nov (not this week)'], 'Counts toward': ['Write my book'], Pauses: ['Write my book'] });
    const two = await shown([skipped, { title: 'Writing', outcome: 'skipped', pursuit: ref(book.id) }]);
    expect(two).not.toHaveProperty('Counts toward'); expect([...two.Pursuits as string[]].sort()).toEqual(['Get fit', 'Write my book']);
    // Done once and skipped once that day: it counts, and is named once.
    expect(await shown([skipped, { title: 'Stretched', outcome: 'done', pursuit: ref(fit.id) }]))
      .toEqual({ Done: ['Stretched'], Skipped: ['Walk (sick)'], 'Counts toward': ['Get fit'] });
    const answered = await f.record({ day: '2026-11-07', ...DUBLIN, records: [skipped, no] }, approved) as { result: Record<string, unknown> };
    expect(answered).toMatchObject({ ok: true, result: { recorded: 2 } });
    expect(answered.result).not.toHaveProperty('counts_toward'); expect(answered.result).not.toHaveProperty('progress');
    // Kept as each one's own all the same: the morning reads what was skipped, and why.
    expect(f.history.episodes().map((e) => e.subjects[0]!.id).sort()).toEqual([fit.id, book.id].sort());
  });

  it('links none when its words name two pursuits or none, and leaves alone one that cites its own', async () => {
    const f = harness();
    pursuitOf(f, 'Learn piano'); pursuitOf(f, 'Run a half marathon');
    for (const title of ['Piano, then a run', 'Went for a 5k']) {
      expect(await f.record(piano(title), approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
      expect(f.history.episodes().find((e) => e.title === title)!.subjects).toEqual([]);
    }
    // The model's own link stands, though its words name the piano, beside a record the server does link.
    const fit = pursuitOf(f, 'Get fit');
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Walked to my piano lesson and back', outcome: 'done', pursuit: { collection: 'asset', id: fit.id } },
      { title: '20 minutes of piano', outcome: 'done' }] }, approved);
    expect(f.history.episodes().find((e) => e.title === 'Walked to my piano lesson and back')!.subjects).toEqual([{ collection: 'asset', id: fit.id }]);
    expect(f.history.episodes().find((e) => e.title === '20 minutes of piano')!.subjects).toHaveLength(1);
  });

  it('links only a pursuit current that day: one let go before it is no candidate, so a word it shares is no tie', async () => {
    const f = harness();
    // Spanish let go three days before; Spanish for the trip since.
    f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Learn Spanish', class_id: 'pursuit',
      status: 'retired', attributes: { ended_as: 'let_go' } } as never, NOW - 3 * DAY);
    const trip = pursuitOf(f, 'Spanish for the trip');
    expect(await f.record(piano('Spanish lesson'), approved)).toMatchObject({ ok: true, result: { recorded: 1, counts_toward: ['Spanish for the trip'] } });
    expect(f.history.episodes()[0]!.subjects).toEqual([{ collection: 'asset', id: trip.id }]);
  });

  it('links it to that day\'s calendar event its words name in full, as its item, never two records to one, and never a task', async () => {
    const f = harness();
    // A real task of that day, so a link to it would be kept, and the task ticked off.
    const plumber = (await f.dispatchers.taskCreate({ title: 'Call the plumber' } as never)).task;
    const items = [{ ref: f.callRef, kind: 'calendar', what: { value: 'Call with Ana' } }, { ref: { collection: 'task', id: plumber.id }, kind: 'task', what: { value: 'Call the plumber' } }];
    const deps = { ...f.deps, getSituationAccess: () => ({ read: async () => ({ clusters: [{ id: 'day', items }] }) }) } as unknown as ChatToolHandlerDeps;
    const record = buildChatTier1Handlers(deps)['episode.record']!;
    const day = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana went well', outcome: 'done' }, { title: 'Then another call with Ana', outcome: 'done' },
      { title: 'Called the plumber', outcome: 'done' }] };
    expect(await checkEpisodeRecord(deps, day, inChat)).toBeNull();
    expect(await record(day, approved)).toMatchObject({ ok: true, result: { recorded: 3 } });
    const kept = f.history.episodes();
    expect(kept.find((e) => e.title === 'Call with Ana went well')!.subjects).toEqual([f.callRef]);
    expect(kept.find((e) => e.title === 'Then another call with Ana')!.subjects).toEqual([]);
    expect(kept.find((e) => e.title === 'Called the plumber')!.subjects).toEqual([]);
    expect(f.work.readTask(plumber.id)?.completed_at ?? null).toBeNull();
  });

  it('counts a pursuit linked by name for its evening: nothing refused, nothing left out, the ask names it', async () => {
    const f = harness();
    const run = pursuitOf(f, 'Run a half marathon', { evening: true });
    createPursuitEveningAsks(db).note([run.id], '2026-11-07');
    const day = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Skipped my run, too tired', outcome: 'skipped' }] };
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    const inputs = buildChatToolRegistryInputs(f.deps);
    expect(tier1CallDetails('episode.record', day, await inputs.tier1AskLabels['episode.record'](day, inChat)).args)
      .toEqual({ Skipped: ['Skipped my run, too tired'], Pursuit: ['Run a half marathon'] });
  });
});

// 2026-12-04 (the owner: "fix the remaining case") — the turn after a pursuit's ending's yes recorded the day again, its record
//   citing nothing where the kept one cited the pursuit: a second record of one thing, as a record's id is its item, or its
//   words when it cites none.
describe('2026-12-04 — a record the day already keeps in its other shape is refused before the owner is asked', () => {
  const day = { day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana', outcome: 'done', item: undefined as unknown }] };
  it('refuses the kept words and outcome citing nothing; other words, another outcome or the same shape go, as before', async () => {
    const f = harness();
    const cited = { ...day, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef }] };
    expect(await f.record(cited, approved)).toMatchObject({ ok: true, result: { recorded: 1 } });
    const bare = { ...day, records: [{ title: 'call with  Ana', outcome: 'done' }] };
    expect(await checkEpisodeRecord(f.deps, bare, inChat)).toMatchObject({ ok: false, reason: 'invalid_args',
      detail: 'episode.record: 2026-11-06 already keeps "Call with Ana" (done): send only what is new about that day, or nothing' });
    expect(await f.record(bare, approved)).toMatchObject({ ok: false, reason: 'invalid_args' });
    expect(f.history.episodes().map((e) => e.title)).toEqual(['Call with Ana']);
    // Something new about the day: other words, or the other outcome.
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana, all in Spanish', outcome: 'done' }] }, inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana', outcome: 'skipped' }] }, inChat)).toBeNull();
    // The same shape replaces its record, as before.
    expect(await checkEpisodeRecord(f.deps, cited, inChat)).toBeNull();
  });
  it('refuses the kept words and outcome citing an item, where the kept one cited none', async () => {
    const f = harness();
    expect(await f.record({ ...day, records: [{ title: 'Call with Ana', outcome: 'done' }] }, approved)).toMatchObject({ ok: true });
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('2026-11-06 already keeps "Call with Ana" (done)') });
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana', outcome: 'done' }] }, inChat)).toBeNull();
  });
  // 2026-12-05 (the owner: "build together", the year on all fixes) — told only the repeat, the year's 48th evening sent the
  //   day's run and lesson again in new words, as new: the refusal names all the day keeps.
  it('names everything the day keeps, not only the repeat, so new words for a kept thing can be seen', async () => {
    const f = harness();
    expect(await f.record({ ...day, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef },
      { title: 'Long run: 21.1 km', outcome: 'done' }, { title: 'Spanish lesson', outcome: 'done' }] }, approved)).toMatchObject({ ok: true });
    const again = { ...day, records: [{ title: 'Call with Ana', outcome: 'done' }, { title: 'Long run today: 21.1 km', outcome: 'done' },
      { title: 'Did my Spanish lesson', outcome: 'done' }] };
    const refused = await checkEpisodeRecord(f.deps, again, inChat);
    expect(refused).toMatchObject({ ok: false, reason: 'invalid_args' });
    const detail = String((refused as { detail?: string }).detail);
    expect(detail).toMatch(/^episode\.record: 2026-11-06 already keeps /u);
    for (const kept of ['"Call with Ana" (done)', '"Long run: 21.1 km" (done)', '"Spanish lesson" (done)']) expect(detail).toContain(kept);
    expect(detail).toMatch(/: send only what is new about that day, or nothing$/u);
    expect(detail).not.toContain('Long run today');
    expect(await f.record(again, approved)).toMatchObject({ ok: false, reason: 'invalid_args' });
    expect(f.history.episodes()).toHaveLength(3);
  });
  it('names at most KEPT_NAMED_MAX of them, and how many more', async () => {
    const f = harness();
    const many = Array.from({ length: KEPT_NAMED_MAX + 2 }, (_, n) => ({ title: `Thing ${String(n + 1)}`, outcome: 'done' }));
    expect(await f.record({ ...day, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef }, ...many] }, approved))
      .toMatchObject({ ok: true });
    const detail = String((await checkEpisodeRecord(f.deps, { ...day, records: [{ title: 'Call with Ana', outcome: 'done' }] }, inChat) as { detail?: string }).detail);
    expect(detail.match(/" \((?:done|skipped)\)/gu)).toHaveLength(KEPT_NAMED_MAX);
    expect(detail).toContain(', and 3 more: send only what is new about that day, or nothing');
  });
});

// 2026-12-04 (the owner: "go ahead with the order of the fixes") — the year time-lapse's race, run on a Sunday and told the
//   Saturday after, was kept on the Saturday, its words naming the Sunday (2 of 2). A record of another day the owner names
//   carries that day, in the call of the day it was told: one approval still.
describe('2026-12-04 — a record of another day they name is kept on that day', () => {
  const DAY = 86_400_000;
  const pursuitOf = (f: ReturnType<typeof harness>, name: string, ended?: number) => f.work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit',
    ...(ended !== undefined ? { status: 'retired', attributes: { ended_as: 'reached' } } : {}) } as never, ended ?? NOW - 10 * DAY);
  const wednesday = { from: Date.parse('2026-11-04T00:00:00Z'), to: Date.parse('2026-11-05T00:00:00Z') };

  it('keeps it on its own day, in the call of the day it was told, the card naming the day', async () => {
    const f = harness();
    const half = { collection: 'asset', id: pursuitOf(f, 'Run a half marathon').id };
    // Saturday 7 November: the race was on Wednesday the 4th, and an easy jog today.
    const day = { day: '2026-11-07', ...DUBLIN, records: [
      { title: 'Ran the half marathon on Wednesday, all the way to the finish', outcome: 'done', pursuit: half, day: '2026-11-04' },
      { title: 'Easy 5 km jog', outcome: 'done', pursuit: half }] };
    expect(tier1CallTitle('episode.record', day)).toBe('Record your day, Sat 7 Nov');
    expect(tier1CallDetails('episode.record', day).args)
      .toEqual({ Done: ['Ran the half marathon on Wednesday, all the way to the finish (Wed 4 Nov)', 'Easy 5 km jog'] });
    expect(await checkEpisodeRecord(f.deps, day, inChat)).toBeNull();
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 2, day: '2026-11-07', records: [
      { title: 'Ran the half marathon on Wednesday, all the way to the finish', outcome: 'done', day: 'Wednesday 2026-11-04' },
      { title: 'Easy 5 km jog', outcome: 'done' }] } });
    const kept = new Map(f.history.episodes().map((e) => [e.title, e]));
    // Wednesday on the owner's clock (Dublin is on UTC in November); today up to now.
    expect(kept.get('Ran the half marathon on Wednesday, all the way to the finish')).toMatchObject({ when: wednesday, subjects: [half] });
    expect(kept.get('Easy 5 km jog')).toMatchObject({ when: { from: Date.parse('2026-11-07T00:00:00Z'), to: NOW }, subjects: [half] });
    // Each day keeps its own: a close of Wednesday sees the race recorded, Saturday's the jog.
    const closing = f.deps.getClosingRecords!()!;
    expect(closing.recorded('2026-11-04', 'Europe/Dublin').map((r) => r.title)).toEqual(['Ran the half marathon on Wednesday, all the way to the finish']);
    expect(closing.recorded('2026-11-07', 'Europe/Dublin').map((r) => r.title)).toEqual(['Easy 5 km jog']);
    // An item recorded again on its day replaces its record there: one per item per day, as before.
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef, day: '2026-11-06' }] }, approved);
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Call with Ana, all in Spanish', outcome: 'done', item: f.callRef, day: '2026-11-06' }] }, approved);
    expect(closing.recorded('2026-11-06', 'Europe/Dublin').map((r) => r.title)).toEqual(['Call with Ana, all in Spanish']);
    // The card of what was kept names its day too.
    expect(episodeRecordChecklist(day)).toEqual([{ title: 'Ran the half marathon on Wednesday, all the way to the finish (Wed 4 Nov)', outcome: 'done' },
      { title: 'Easy 5 km jog', outcome: 'done' }]);
  });

  it('takes the call\'s own day given again as that day; the same words on two days are two records', async () => {
    const f = harness();
    const day = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Went for a walk', outcome: 'done', day: '2026-11-07' },
      { title: 'Went for a walk', outcome: 'done', day: '2026-11-05' }] };
    expect(tier1CallDetails('episode.record', day).args).toEqual({ Done: ['Went for a walk', 'Went for a walk (Thu 5 Nov)'] });
    expect(await f.record(day, approved)).toMatchObject({ ok: true, result: { recorded: 2, records: [{ title: 'Went for a walk', outcome: 'done' },
      // Its weekday too: a model given the date alone counts it, and gets it wrong (2026-12-24).
      { title: 'Went for a walk', outcome: 'done', day: 'Thursday 2026-11-05' }] } });
    expect(f.history.episodes().map((e) => e.when.from).sort()).toEqual([Date.parse('2026-11-05T00:00:00Z'), Date.parse('2026-11-07T00:00:00Z')]);
    // One thing twice on one day is still refused.
    expect(await checkEpisodeRecord(f.deps, { ...day, records: [day.records[1]!, { ...day.records[1]!, title: 'went for a WALK' }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('records[1] repeats an earlier record') });
  });

  it('refuses, before the owner is asked, a day that is no date or not come yet, and writes nothing', async () => {
    const f = harness();
    for (const [own, words] of [
      ['4 Nov', 'records[0].day is the day it happened, as YYYY-MM-DD, when they say it was another day than 2026-11-07'],
      [20261104, 'records[0].day is the day it happened, as YYYY-MM-DD, when they say it was another day than 2026-11-07'],
      ['2026-11-08', 'records[0].day is today or an earlier day, not 2026-11-08'],
    ] as const) {
      const call = { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Ran the race', outcome: 'done', day: own }] };
      expect(await checkEpisodeRecord(f.deps, call, inChat), String(own)).toMatchObject({ ok: false, reason: 'invalid_args', detail: `episode.record: ${words}` });
      expect(await f.record(call, approved), String(own)).toMatchObject({ ok: false });
    }
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', records: [{ title: 'Ran', outcome: 'done', when: 'Sunday' }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('records[0] takes `title`, `outcome`, `item`, `pursuit`, `pursuits`, `day`, `reason` and `until`, not `when`') });
    expect(f.history.episodes()).toEqual([]);
  });

  it('reads its pursuit, what that day keeps and what its words name by its own day', async () => {
    const f = harness();
    // A half marathon reached on Thursday the 5th: worked toward on Wednesday, no longer on Saturday.
    const half = { collection: 'asset', id: pursuitOf(f, 'Run a half marathon', Date.parse('2026-11-05T18:00:00Z')).id };
    const race = { title: 'The race', outcome: 'done', pursuit: half };
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [{ ...race, day: '2026-11-04' }] }, inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [race] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('names no pursuit they were working toward on 2026-11-07') });
    // What Friday keeps, against a record of Friday made on Saturday, in its other shape: refused, naming Friday.
    expect(await f.record({ day: '2026-11-06', ...DUBLIN, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef }] }, approved)).toMatchObject({ ok: true });
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [{ title: 'Went for a walk', outcome: 'done' },
      { title: 'Call with Ana', outcome: 'done', day: '2026-11-06' }] }, inChat)).toMatchObject({ ok: false,
      detail: 'episode.record: 2026-11-06 already keeps "Call with Ana" (done): send only what is new about that day, or nothing' });
    // Its words linked by that day: the event on Friday's calendar, which Saturday's has not, and the pursuit worked toward then.
    const items = [{ ref: f.callRef, kind: 'calendar', what: { value: 'Call with Ana' } }];
    const days: string[] = [];
    const deps = { ...f.deps, getSituationAccess: () => ({ read: async (query: { time: string }) => {
      days.push(query.time); return { clusters: [{ id: 'day', items: query.time === '2026-11-06' ? items : [] }] }; } }) } as unknown as ChatToolHandlerDeps;
    const record = buildChatTier1Handlers(deps)['episode.record']!;
    expect(await record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'The call with Ana', outcome: 'skipped', day: '2026-11-06' },
      { title: 'Ran the half marathon', outcome: 'done', day: '2026-11-04' }, { title: 'Another call with Ana', outcome: 'done' }] }, approved))
      .toMatchObject({ ok: true, result: { recorded: 3 } });
    expect(days.sort()).toEqual(['2026-11-04', '2026-11-06', '2026-11-07']);
    const kept = new Map(f.history.episodes().map((e) => [e.title, e]));
    expect(kept.get('The call with Ana')!.subjects).toEqual([f.callRef]);
    expect(kept.get('Ran the half marathon')).toMatchObject({ when: wednesday, subjects: [half] });
    expect(kept.get('Another call with Ana')!.subjects).toEqual([]);
  });

  it('says nothing of the evening its call is for: a pursuit that evening asked about still needs a word of that day', async () => {
    const f = harness();
    const half = f.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Run a half marathon', class_id: 'pursuit',
      settings: { evening: true } } as never, NOW - 10 * DAY);
    createPursuitEveningAsks(db).note([half.id], '2026-11-07');
    const ref = { collection: 'asset', id: half.id };
    const race = { title: 'Ran the half marathon on Wednesday', outcome: 'done', pursuit: ref, day: '2026-11-04' };
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [race] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('the evening of 2026-11-07 asked them about Run a half marathon') });
    const inputs = buildChatToolRegistryInputs(f.deps);
    const said = { day: '2026-11-07', ...DUBLIN, records: [race] };
    expect(tier1CallDetails('episode.record', said, await inputs.tier1AskLabels['episode.record'](said, inChat)).args)
      .toMatchObject({ 'Counts toward': ['Run a half marathon'], 'Left out': ['Run a half marathon'] });
    // A word of the day, or the pursuit named as left out, and it goes.
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [race, { title: 'No run today', outcome: 'skipped', pursuit: ref }] }, inChat)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { day: '2026-11-07', ...DUBLIN, records: [race], left_out: [ref] }, inChat)).toBeNull();
  });

  it('ticks a task recorded as done on another day off at that day\'s last moment', async () => {
    const f = harness();
    const task = (await f.dispatchers.taskCreate({ title: 'Book the dentist' } as never)).task;
    expect(await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Booked the dentist', outcome: 'done',
      item: { collection: 'task', id: task.id }, day: '2026-11-05' }] }, approved)).toMatchObject({ ok: true, result: { ticked_off: ['Book the dentist'] } });
    expect(f.work.readTask(task.id)?.completed_at).toBe(Date.parse('2026-11-06T00:00:00Z') - 1);
  });
});

describe('2026-12-19 (the owner: "fix the still open", case 1\'s check-in 23) — a record of an item the day keeps as another thing', () => {
  // The close kept the owner's walk with Biscuit on the Big shop's calendar item, toward Feel well again; the Big shop's own
  // record then replaced it, and the walk was lost.
  const pursuitOf = (f: ReturnType<typeof harness>, name: string) => f.work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit' } as never, NOW - 86_400_000);
  const friday = { day: '2026-11-06', ...DUBLIN };
  const walk = 'Walked 10 minutes with Biscuit';
  /** The walk, kept on Friday's call by mistake, toward Feel well again. */
  const walkOnTheCall = async (f: ReturnType<typeof harness>) => {
    const well = pursuitOf(f, 'Feel well again'); const toward = { collection: 'asset', id: well.id };
    expect(await f.record({ ...friday, records: [{ title: walk, outcome: 'done', item: f.callRef, pursuit: toward }] }, approved))
      .toMatchObject({ ok: true });
    return { well, toward };
  };

  it('refuses it before the owner is asked, saying what the item keeps, and keeps both when the kept one is sent apart', async () => {
    const f = harness(); const { well, toward } = await walkOnTheCall(f);
    const call = { title: 'Call with Ana', outcome: 'done', item: f.callRef };
    const refused = await checkEpisodeRecord(f.deps, { ...friday, records: [call] }, inChat) as Refused;
    expect(refused.detail).toBe('episode.record: records[0] ("Call with Ana") cites an item 2026-11-06 already keeps as another thing: '
      + `"${walk}" (done, toward Feel well again). A record of an item replaces the one it keeps, so one of them would be lost. If both `
      + 'happened, they are two records, and only the one of what the item is cites it: if that is "Call with Ana", send '
      + `"${walk}" again beside it in this call, with no item and with its pursuit; if it is "${walk}", send "Call with Ana" with no item.`);
    // The approved run refuses it too, and nothing is replaced.
    expect(await f.record({ ...friday, records: [call] }, approved)).toMatchObject({ ok: false, reason: 'invalid_args' });
    expect(f.history.episodes().map((e) => e.title)).toEqual([walk]);
    // The kept one sent again without the item, beside the item's own record: no repeat, and both kept.
    const apart = { ...friday, records: [{ title: walk, outcome: 'done', pursuit: toward }, call] };
    expect(await checkEpisodeRecord(f.deps, apart, inChat)).toBeNull();
    expect(await f.record(apart, approved)).toMatchObject({ ok: true, result: { recorded: 2 } });
    const kept = f.history.episodes();
    expect(kept.map((e) => e.title).sort()).toEqual(['Call with Ana', walk]);
    expect(kept.find((e) => e.title === 'Call with Ana')!.subjects).toEqual([f.callRef]);
    expect(kept.find((e) => e.title === walk)!.subjects.map((s) => s.id)).toEqual([well.id]);
  });

  it('still refuses the kept one sent again without the item and nothing else: a repeat, as before', async () => {
    const f = harness(); const { toward } = await walkOnTheCall(f);
    expect(await checkEpisodeRecord(f.deps, { ...friday, records: [{ title: walk, outcome: 'done', pursuit: toward }] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining(`2026-11-06 already keeps "${walk}" (done)`) });
  });

  it('refuses the other way round, and still replaces a change of words or outcome', async () => {
    const f = harness();
    const well = pursuitOf(f, 'Feel well again'); const toward = { collection: 'asset', id: well.id };
    await f.record({ ...friday, records: [{ title: 'Call with Ana', outcome: 'done', item: f.callRef }] }, approved);
    // Words in common: a change of the item's record, which replaces it.
    expect(await checkEpisodeRecord(f.deps, { ...friday, records: [{ title: 'Called Ana, only ten minutes', outcome: 'skipped', item: f.callRef }] }, inChat))
      .toBeNull();
    // Words in common toward a pursuit: the call, said again as having served it, which replaces it.
    expect(await checkEpisodeRecord(f.deps, { ...friday, records: [{ title: 'Call with Ana, then a walk', outcome: 'done', item: f.callRef, pursuit: toward }] }, inChat))
      .toBeNull();
    // Another thing toward a pursuit, on the call's item: refused, the call kept; with no item it is a record of its own.
    const refused = await checkEpisodeRecord(f.deps, { ...friday, records: [{ title: walk, outcome: 'done', item: f.callRef, pursuit: toward }] }, inChat) as Refused;
    expect(refused.detail).toContain(`records[0] ("${walk}") cites an item 2026-11-06 already keeps as another thing: "Call with Ana" (done). `);
    expect(refused.detail).toContain(`send "Call with Ana" again beside it in this call, with no item; if it is "Call with Ana", send "${walk}" with no item.`);
    expect(await checkEpisodeRecord(f.deps, { ...friday, records: [{ title: walk, outcome: 'done', pursuit: toward }] }, inChat)).toBeNull();
  });

  it("still replaces the same pursuit's record said again in other words", async () => {
    const f = harness(); const { toward } = await walkOnTheCall(f);
    const stroll = { ...friday, records: [{ title: 'A slow stroll', outcome: 'done', item: f.callRef, pursuit: toward }] };
    expect(await checkEpisodeRecord(f.deps, stroll, inChat)).toBeNull();
    await f.record(stroll, approved);
    expect(f.history.episodes().map((e) => e.title)).toEqual(['A slow stroll']);
  });
});

describe('2026-12-19 (case 1\'s check-in 23) — a record says something of a pursuit whose number this conversation set that day', () => {
  // "Ran 4.1 km without stopping" set the run's longest to 4.1 km in the close, whose record then kept the walk and the
  // day's two events: the run's Saturday never counted. Its evening ask off, no check asked for it.
  /** A pursuit with a number to keep, as Yours makes one. */
  const pursuitOf = (f: ReturnType<typeof harness>, name: string) => f.work.writeAsset({ source_id: 'recued.asset',
    source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit', readings: { progress: null } } as never, NOW - 86_400_000);
  const shop = { title: 'Big shop', outcome: 'done' };
  const saturday = { day: '2026-11-07', ...DUBLIN, records: [shop] };

  it('refuses one that says nothing of it, in that conversation only, and lets through one about it', async () => {
    const f = harness();
    const run = pursuitOf(f, 'Run 5 km without stopping'); const ref = { collection: 'asset', id: run.id };
    const update = buildChatTier1Handlers(f.deps)['work.update']!;
    expect(await update({ kind: 'asset', id: run.id, readings: { progress: { value: 4.1, unit: 'km', as_of: '2026-11-07' } } }, approved))
      .toMatchObject({ ok: true });
    const refused = await checkEpisodeRecord(f.deps, saturday, inChat) as Refused;
    expect(refused.detail).toBe(`episode.record: this conversation set the number of Run 5 km without stopping {"collection":"asset","id":"${run.id}"} `
      + '(4.1 km) for 2026-11-07, and no record here is about it. A number they said comes from something they did: add it as a record of its '
      + 'own, done, in their words, with its ref as `pursuit` (not in `left_out`, which is only for what the evening asked about).');
    // Named in left_out, it is still refused: that is only for what the evening asked about.
    expect(await checkEpisodeRecord(f.deps, { ...saturday, left_out: [ref] }, inChat)).toMatchObject({ ok: false });
    // A record about it lets the call through, by its ref or by its words.
    expect(await checkEpisodeRecord(f.deps, { ...saturday, records: [shop, { title: 'Ran 4.1 km without stopping', outcome: 'done', pursuit: ref }] }, inChat))
      .toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...saturday, records: [shop, { title: 'Ran 4.1 km without stopping', outcome: 'done' }] }, inChat))
      .toBeNull();
    // Another conversation did not hear the number; another day is not the number's.
    expect(await checkEpisodeRecord(f.deps, saturday, { ...(inChat as object), session_id: 'sess-2' } as never)).toBeNull();
    expect(await checkEpisodeRecord(f.deps, { ...saturday, day: '2026-11-06' }, inChat)).toBeNull();
    // The approved run never checks it; and once the day keeps a record of it, from any conversation, it goes.
    expect(await f.record(saturday, approved)).toMatchObject({ ok: true });
    await f.record({ day: '2026-11-07', ...DUBLIN, records: [{ title: 'Ran 4.1 km', outcome: 'done', pursuit: ref }] }, approved);
    expect(await checkEpisodeRecord(f.deps, { ...saturday, records: [{ title: 'Cinema', outcome: 'done' }] }, inChat)).toBeNull();
  });

  it('asks nothing of a number the owner typed in Yours or an app set', async () => {
    const f = harness();
    const run = pursuitOf(f, 'Run 5 km without stopping');
    const reading = { progress: { value: 4.1, unit: 'km', as_of: NOW, evidence: [] } };
    f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, readings: reading } as never, NOW);
    expect(await checkEpisodeRecord(f.deps, saturday, inChat)).toBeNull();
    f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'mcp:tok-9' }, readings: { progress: { ...reading.progress, value: 4.2 } } } as never, NOW);
    expect(await checkEpisodeRecord(f.deps, saturday, inChat)).toBeNull();
    // The same write from this conversation is asked about.
    f.work.writeAsset({ id: run.id, source_id: 'recued.asset', source: { kind: 'owner', ref: 'chat:sess-1' }, readings: { progress: { ...reading.progress, value: 4.3 } } } as never, NOW);
    expect(await checkEpisodeRecord(f.deps, saturday, inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('(4.3 km) for 2026-11-07') });
  });
});
