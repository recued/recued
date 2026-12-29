/**
 * D-343 §10.66 (2026-12-25; the owner: "go with all your recommendations") — what a day keeps as skipped comes off it when the
 * owner says to leave it out. Case 1's check-in of 9 February 2030: the day kept "Run (skipped)", the owner said "No run today:
 * leave it out", the chat sent the day again without the run and said that it was gone. It stayed: a record is replaced by one
 * of the same thing, never by its absence, and nothing told the chat so.
 *
 * ⛔ THROUGH THE SERVER'S OWN STORAGE, APP AND COLLECTION CONTEXTS, as `d-343-take-back.test.ts`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { episodeRecordOnlyLeavesOut, qualifyWorkEntityId, shiftAssetDate, TIER1_TOOL_DESCRIPTORS, tier1CallDetails, tier1CallTitle,
  type ExecutionSource } from '@recued/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildChatToolRegistryInputs } from '../chat-tool-handlers.js';
import { checkEpisodeRecord, createEpisodeRecordHandler, KEPT_NAMED_MAX } from '../episode-record-tool.js';
import { createPursuitEveningAsks } from '../situations/pursuit-evening-asks.js';
import { situationSourceAccess } from '../situations/sources.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { approved, composedOwnerDay, inChat } from './helpers/composed-owner-day.js';

type Refused = { ok: false; reason: string; detail: string };
type Row = Record<string, unknown>;
const off = new Set<string>();
let s: Awaited<ReturnType<typeof composedOwnerDay>>; let dir: string;
beforeAll(async () => { dir = mkdtempSync(join(tmpdir(), 'recued-leave-out-')); s = await composedOwnerDay(dir, new Set(), off); }, 60_000);
beforeEach(() => { s.storage.db.exec('DELETE FROM proactive_episodes'); });
afterEach(() => { off.clear(); });
afterAll(() => { s?.storage.db.close(); rmSync(dir, { recursive: true, force: true }); });

/** An AI app of the owner's, with the switches not in `off`: before its ask, and after the owner's yes. */
const source: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call-1', mcp_token_id: 'tok-1', contract_id: 'app-1' };
const anApp = { channel: 'mcp_wire', mcp_token_id: 'tok-1', execution_source: source } as never;
const anAppApproved = { channel: 'mcp_wire', mcp_token_id: 'tok-1', execution_source: source, owner_approved: true } as never;

const pursuit = (name: string, settings: Row = {}) => ({ collection: 'asset', id: s.work.writeAsset({ source_id: 'recued.asset',
  source: { kind: 'owner', ref: 'owner:user-1' }, name, class_id: 'pursuit', settings } as never, Date.now() - 5 * 86_400_000).id });
/** What a call is told, what stays on the day in its words' order (the store's own goes by ids made at random). */
const record = async (records: readonly Row[], more: Row = {}, ctx = approved) => {
  const said = await createEpisodeRecordHandler(s.deps)({ day: s.today, records, ...more }, ctx) as { ok: true; result: Row & { also_on_record?: string[] } } | Refused;
  if (said.ok && said.result.also_on_record !== undefined) said.result.also_on_record.sort();
  return said;
};
/** What the day keeps, by its words and outcome. */
const kept = (day = s.today) => s.closing.recorded(day).map(({ title, outcome }) => `${title} (${outcome})`).sort();
/** What the owner would be asked about, or why not. */
const asked = async (args: Row, ctx = inChat) => (await checkEpisodeRecord(s.deps, { day: s.today, ...args }, ctx) as Refused | null)?.detail ?? null;
const card = async (args: Row) => { const call = { day: s.today, ...args };
  const rows = tier1CallDetails('episode.record', call, await buildChatToolRegistryInputs(s.deps).tier1AskLabels['episode.record'](call, inChat)).args as Record<string, string[]>;
  rows['Already recorded']?.sort(); // As above: the store's own order goes by ids.
  return { title: tier1CallTitle('episode.record', call)!.replace(/, .*$/u, ''), rows }; };
const STAYS = 'What is in also_on_record was on this day already and stays: never say it is gone.';
const HOW = ' A skipped one they want left out goes in `left_out` of a new call.';
const run = { title: 'Run', outcome: 'skipped' }; const shop = { title: 'Big shop', outcome: 'done' };

describe('D-343 §10.66 — something skipped comes off its day when the owner says to leave it out', () => {
  it('with no record beside it: asked about first, then gone, and everything else as it was', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }, shop, { title: 'Swim with Declan', outcome: 'skipped' }]);
    const leave = { records: [], left_out: [running] };
    expect(await asked(leave)).toBeNull();
    expect(await card(leave)).toEqual({ title: 'Change your day’s record',
      rows: { Removes: ['Run (skipped)'], 'Already recorded': ['Big shop', 'Swim with Declan (skipped)'] } });
    expect(kept()).toEqual(['Big shop (done)', 'Run (skipped)', 'Swim with Declan (skipped)']);
    const { id } = s.closing.recorded(s.today).find(({ title }) => title === 'Run')!;
    const announced: unknown[] = [];
    s.storage.eventBus.subscribe({} as never, { kinds: ['warehouse'] } as never, (event: unknown) => { announced.push(event); });
    expect(await record([], { left_out: [running] })).toEqual({ ok: true, result: { recorded: 0, day: s.today, records: [], taken_off: ['Run (skipped)'],
      also_on_record: ['Big shop', 'Swim with Declan (skipped)'], next: STAYS + HOW } });
    expect(kept()).toEqual(['Big shop (done)', 'Swim with Declan (skipped)']); expect([...s.closing.citedOn(s.today)]).toEqual([]);
    // An open Yours or Today reads the day again.
    expect(announced).toEqual([expect.objectContaining({ kind: 'warehouse', collection: 'episode', op: 'delete', id })]);
    // It may be recorded again, as anything they say of a day.
    await record([{ title: 'Ran after all', outcome: 'done', item: running }]); expect(kept()).toContain('Ran after all (done)');
  });

  it('by its words when it has no item, by the id work.search gives, and with `records` left out', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }, { title: 'Swim with Declan', outcome: 'skipped' }]);
    expect(await createEpisodeRecordHandler(s.deps)({ day: s.today, left_out: [{ title: '  swim with  declan ' }] }, approved))
      .toMatchObject({ ok: true, result: { taken_off: ['Swim with Declan (skipped)'], also_on_record: ['Run (skipped)'] } });
    const qualified = qualifyWorkEntityId({ kind: 'asset', source_id: 'recued.asset', local_id: running.id });
    expect(await record([], { left_out: [{ collection: 'asset', id: qualified }] })).toEqual({ ok: true,
      result: { recorded: 0, day: s.today, records: [], taken_off: ['Run (skipped)'] } });
    expect(kept()).toEqual([]);
  });

  it('a no they gave, an item by the pursuit it served, a thing they own, and only on the day named', async () => {
    const spanish = pursuit('Learn Spanish'); const day = s.ago(2); const task = (await s.crud.dispatchers.taskCreate({ title: 'Spanish podcast' } as never)).task;
    await record([{ title: 'No grammar drills', outcome: 'said_no', reason: 'I hated it', pursuit: spanish }], { day });
    await record([{ title: 'No podcast', outcome: 'skipped', item: { collection: 'task', id: task.id }, pursuit: spanish }]);
    expect(await record([], { day, left_out: [spanish] })).toMatchObject({ ok: true, result: { day, taken_off: ['No grammar drills (skipped)'] } });
    expect([kept(day), kept()]).toEqual([[], ['No podcast (skipped)']]);
    expect(await record([], { left_out: [spanish] })).toMatchObject({ ok: true, result: { taken_off: ['No podcast (skipped)'] } });
    const passport = { collection: 'asset', id: s.work.writeAsset({ source_id: 'recued.asset', source: { kind: 'owner', ref: 'owner:user-1' }, name: 'Passport' } as never, Date.now()).id };
    await record([{ title: 'Did not renew the passport', outcome: 'skipped', item: passport }]);
    expect(await record([], { left_out: [passport] })).toMatchObject({ ok: true, result: { taken_off: ['Did not renew the passport (skipped)'] } });
  });

  it('beside records of the same call; one this call records again stays, as it is recorded now', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }]);
    const both = { records: [shop], left_out: [running] };
    expect(await card(both)).toEqual({ title: 'Record your day', rows: { Done: ['Big shop'], Removes: ['Run (skipped)'] } });
    expect(await record(both.records, both)).toMatchObject({ ok: true, result: { recorded: 1, taken_off: ['Run (skipped)'] } });
    expect(kept()).toEqual(['Big shop (done)']);
    await record([{ ...run, item: running }]);
    const again = { records: [{ title: 'A short run', outcome: 'done', item: running }], left_out: [running] };
    expect((await card(again)).rows).toEqual({ Done: ['A short run'], 'Counts toward': ['Run 10 km'], 'Already recorded': ['Big shop'] });
    expect((await record(again.records, again) as { result: Row }).result).not.toHaveProperty('taken_off');
    expect(kept()).toEqual(['A short run (done)', 'Big shop (done)']);
  });

  it('a bill skipped as its email’s item, named by the record its close made of it', async () => {
    s.mailed('mthing_gas', 'bill', { issuer: 'City Gas', due_at: s.today, state: 'issued' });
    await record([{ title: 'Did not pay the gas', outcome: 'skipped', item: { collection: 'mail_fact', id: 'mthing_gas' } }], { day: s.ago(1) });
    await record([{ title: 'Paid the gas', outcome: 'done', item: { collection: 'mail_fact', id: 'mthing_gas' } }]);
    const { id } = s.facts.read('mthing_gas')!.record!;
    expect(await record([], { day: s.ago(1), left_out: [{ collection: 'commitment', id }] })).toMatchObject({ ok: true, result: { taken_off: ['Did not pay the gas (skipped)'] } });
    expect([kept(s.ago(1)), kept()]).toEqual([[], ['Paid the gas (done)']]); expect(s.state(id)).toBe('fulfilled');
  });

  it('takes its open recall offer back, and nothing is lost when a record beside it cannot be saved', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }, shop]);
    const proposals = createProactiveProposalStore(s.storage.db); const of = (title: string) => s.closing.recorded(s.today).find((done) => done.title === title)!.id;
    const offer = (key: string, episode_id: string) => proposals.ensure({ key, kind: 'recall', title: 'Last time?', explanation: 'Last time', confidence: 'medium',
      origin: 'learner', sources: [{ collection: 'episode', id: episode_id }], payload: { episode_id } } as never, Date.now()).id;
    const [mine, other] = [offer('recall-run', of('Run')), offer('recall-shop', of('Big shop'))];
    s.storage.db.exec(`CREATE TEMP TRIGGER fails BEFORE INSERT ON proactive_episodes WHEN NEW.value LIKE '%Cannot be saved%' BEGIN SELECT RAISE(ABORT, 'disk'); END`);
    try { expect(await record([{ title: 'Cannot be saved', outcome: 'done' }], { left_out: [running] })).toMatchObject({ ok: false, reason: 'execution_error' }); }
    finally { s.storage.db.exec('DROP TRIGGER fails'); }
    expect(kept()).toEqual(['Big shop (done)', 'Run (skipped)']); expect(proposals.pendingRecalls([of('Run')])).toHaveLength(1);
    await record([], { left_out: [running] });
    expect([proposals.read(mine)?.state, proposals.read(other)?.state]).toEqual(['retracted', 'proposed']);
  });
});

describe('D-343 §10.66 — the store keeps what it has just written', () => {
  it('though its id is among those to take off, and announces nothing gone', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }]);
    const { id } = s.closing.recorded(s.today)[0]!; const again = { title: 'Ran after all', outcome: 'done' as const, item: s.closing.item(running)! };
    expect(s.closing.idOf(s.today, again)).toBe(id);
    const announced: string[] = [];
    s.storage.eventBus.subscribe({} as never, { kinds: ['warehouse'] } as never, (event: unknown) => { announced.push((event as { op: string }).op); });
    s.closing.record({ day: s.today, records: [again], take_off: [id] });
    expect(kept()).toEqual(['Ran after all (done)']); expect(announced).toEqual(['update']);
  });
});

describe('D-343 §10.66 — what does not come off a day, and what the chat is told', () => {
  it('something done, a pause, two that fit and nothing at all: refused before the owner is asked, saying what to send', async () => {
    const running = pursuit('Run 10 km'); const spanish = pursuit('Learn Spanish'); const until = shiftAssetDate(s.today, { amount: 20, unit: 'days' });
    await record([{ title: 'Ran 5 km', outcome: 'done', item: running }, { title: 'Spanish, not before then', outcome: 'said_no', pursuit: spanish, until },
      { title: 'Stretching', outcome: 'skipped', pursuit: running }, { title: 'Intervals', outcome: 'skipped', pursuit: running }]);
    const left = (...left_out: Row[]) => asked({ records: [], left_out });
    expect(await left({ title: 'ran 5 km' })).toBe(`episode.record: ${s.today} keeps "Ran 5 km" (done), and only something skipped comes off a day: `
      + 'if they did not do it after all, record it as `skipped`; if they did, they can delete it themselves in Yours');
    expect(await left(spanish)).toBe(`episode.record: "Spanish, not before then" holds that pursuit off until ${until}, which leaving it out of ${s.today} does not end: `
      + 'if they want it back now, send work.update for that pursuit with `end_pause: true`');
    const both = await left(running);
    expect([['Stretching', 'Intervals'], ['Intervals', 'Stretching']].map((titles) => `episode.record: left_out[0] fits more than one record ${s.today} keeps: `
      + `${titles.map((title) => `"${title}" ${JSON.stringify(running)}`).join(', ')}. Name each one they want left out by its \`title\` and its ref together`)).toContain(both);
    // Named as it says, each comes off alone.
    expect(await record([], { left_out: [{ ...running, title: 'Intervals' }] })).toMatchObject({ ok: true, result: { taken_off: ['Intervals (skipped)'] } });
    expect(await left({ title: 'Cinema' })).toMatch(new RegExp(`^episode\\.record: ${s.today} keeps nothing skipped by that, so nothing would come off it: it keeps `
      + '.*"Ran 5 km" \\(done\\).*\\. If the record of that day still waits for their approval, send the whole day again without it: it replaces the one waiting$', 'u'));
    expect(await asked({ day: s.ago(3), left_out: [running] })).toBe(`episode.record: ${s.ago(3)} keeps nothing skipped by that, so nothing would come off it. `
      + 'If the record of that day still waits for their approval, send the whole day again without it: it replaces the one waiting');
    expect(kept()).toEqual(['Ran 5 km (done)', 'Spanish, not before then (skipped)', 'Stretching (skipped)']);
  });

  it('nothing named, a name of nothing, and a pursuit that is not theirs', async () => {
    expect(await asked({ records: [] })).toBe('episode.record: `records` lists what they did or skipped that day, 1 to 50 of them');
    expect(await asked({ left_out: [] })).toBe('episode.record: `records` lists what they did or skipped that day, 1 to 50 of them');
    expect(await asked({ left_out: [{ title: '  ' }] })).toBe('episode.record: left_out[0] is the `ref` of one of their pursuits, or of something the day keeps as skipped '
      + '(its `title` when it has none)');
    expect(await asked({ records: [shop], left_out: [{ collection: 'asset', id: 'nobody' }] }))
      .toBe(`episode.record: left_out[0] names no pursuit they were working toward on ${s.today} (\`nobody\`)`);
  });

  // "Leave the cinema out", said before anything was recorded, came as the cinema's ref in 6 of 10 replays.
  it('something the day does not keep is left out as it is, beside the records', async () => {
    const task = (await s.crud.dispatchers.taskCreate({ title: 'Cinema with Alex' } as never)).task;
    const day = { records: [shop], left_out: [{ collection: 'task', id: task.id }, { title: 'The walk' }] };
    expect(await asked(day)).toBeNull(); expect((await card(day)).rows).toEqual({ Done: ['Big shop'] });
    expect(await record(day.records, day)).toEqual({ ok: true, result: { recorded: 1, day: s.today, records: [{ title: 'Big shop', outcome: 'done' }] } });
  });

  it('owes no word of what the evening asked about, and names none of it as left out', async () => {
    const spanish = pursuit('Learn Spanish', { evening: true }); createPursuitEveningAsks(s.storage.db).note([spanish.id], s.today);
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }], { left_out: [spanish] });
    expect(await asked({ records: [shop] })).toContain('asked them about Learn Spanish');
    const leave = { records: [], left_out: [running] };
    expect(await asked(leave)).toBeNull(); expect((await card(leave)).rows).toEqual({ Removes: ['Run (skipped)'] });
  });

  it('a day sent again without something says that it stays, and how it comes off; a first record, to leave it out of the answer', async () => {
    const running = pursuit('Run 10 km');
    await record([{ ...run, item: running }]);
    // The evening's own record: nobody spoke of the run.
    expect((await record([shop]) as { result: Row }).result).toEqual({ recorded: 1, day: s.today, records: [{ title: 'Big shop', outcome: 'done' }],
      also_on_record: ['Run (skipped)'], next: 'What is in also_on_record was on this day already and stays as it is: leave it out of the answer.' });
    // The day again, without it.
    expect((await record([{ ...shop, reason: 'as planned' }]) as { result: Row }).result)
      .toMatchObject({ also_on_record: ['Run (skipped)'], next: STAYS + HOW });
    // Named as left out, and done: it stays, and only something skipped comes off.
    const ran = { title: 'Ran 5 km', outcome: 'done', item: running }; await record([ran]);
    expect((await record([{ title: 'Read', outcome: 'done' }], { left_out: [running] }) as { result: Row }).result)
      .toMatchObject({ also_on_record: ['Big shop', 'Ran 5 km'], next: STAYS });
    expect(kept()).toEqual(['Big shop (done)', 'Ran 5 km (done)', 'Read (done)']);
  });

  it('names so many of what stays, and says how many more', async () => {
    const running = pursuit('Run 10 km');
    await record([{ ...run, item: running }, ...Array.from({ length: KEPT_NAMED_MAX + 2 }, (_, n) => ({ title: `Thing ${String(n)}`, outcome: 'done' }))]);
    const { also_on_record } = (await record([], { left_out: [running] }) as { result: { also_on_record: string[] } }).result;
    expect(also_on_record).toHaveLength(KEPT_NAMED_MAX + 1); expect(also_on_record.at(-1)).toBe('and 2 more');
  });

  it('approved once it is off the day already, it says what the day keeps, and not that it failed', async () => {
    const running = pursuit('Run 10 km'); await record([{ ...run, item: running }, shop]);
    await record([], { left_out: [running] });
    expect(await record([], { left_out: [running] })).toEqual({ ok: true, result: { recorded: 0, day: s.today, records: [], taken_off: [],
      also_on_record: ['Big shop'], next: STAYS } });
    // Done meanwhile, it is on the day, and stays.
    await record([{ title: 'Ran 5 km', outcome: 'done', item: running }]);
    expect(await record([], { left_out: [running] })).toMatchObject({ ok: true, result: { taken_off: [], also_on_record: ['Big shop', 'Ran 5 km'] } });
  });

  it('a caller that may record a day and not read it learns nothing the day keeps', async () => {
    const running = pursuit('Run 10 km');
    await record([{ ...run, item: running }, shop, { title: 'Stretching', outcome: 'skipped', pursuit: running }, { title: 'Read', outcome: 'done', pursuit: running }]);
    off.add('core.situation.read');
    const told = [await asked({ left_out: [{ title: 'Cinema' }] }, anApp), await asked({ left_out: [{ title: 'Read' }] }, anApp), await asked({ left_out: [running] }, anApp),
      JSON.stringify(await record([shop], {}, anAppApproved)), JSON.stringify(await record([], { left_out: [{ title: 'Run' }] }, anAppApproved))];
    expect(told[0]).toBe(`episode.record: ${s.today} keeps nothing skipped by that, so nothing would come off it. If the record of that day still waits for their `
      + 'approval, send the whole day again without it: it replaces the one waiting');
    expect(told[1]).toBe(told[0]);
    expect(told[2]).toBe(`episode.record: left_out[0] fits more than one record ${s.today} keeps. Name each one they want left out by its \`title\` and its ref together`);
    expect(told[4]).toContain('"taken_off":["Run (skipped)"]');
    for (const words of told) expect(words).not.toMatch(/Stretching|Read|also_on_record/u);
    // Nor may it name what it may not read.
    const access = situationSourceAccess('task')!.verb_op; off.add(access); const task = (await s.crud.dispatchers.taskCreate({ title: 'Podcast' } as never)).task;
    expect(await asked({ left_out: [{ collection: 'task', id: task.id }] }, anApp)).toBe('episode.record: left_out[0]: Reading task items is not available for this contract.');
    // With the switch, it is told as the owner's chat is.
    off.clear(); expect(await asked({ left_out: [{ title: 'Cinema' }] }, anApp)).toContain('it keeps ');
    expect((await record([shop], {}, anAppApproved) as { result: Row }).result).toMatchObject({ also_on_record: ['Read', 'Stretching (skipped)'] });
  });
});

describe('D-343 §10.66 — the call’s own words', () => {
  it('`left_out` says it takes a skipped one off, by its ref or its words, and `records` may be empty', () => {
    const { left_out, records } = (TIER1_TOOL_DESCRIPTORS['episode.record'].arg_schema as { properties: Record<string, Row> }).properties;
    expect(left_out!.description).toBe('The pursuits the evening asked about that they said nothing of or said to leave out, each by its `ref`; never one it did not ask '
      + 'about. And what the day already keeps as skipped that they now want left out, by its `ref`, or by its `title` when it has none: its record is taken off that '
      + 'day (`records` may be empty).');
    expect(left_out!.items).toEqual({ type: 'object', properties: { collection: { type: 'string' }, id: { type: 'string' }, title: { type: 'string' } } });
    expect(records).not.toHaveProperty('minItems');
  });
  it('tells a call that only takes something off from the record of a day', () => {
    const run_ref = { collection: 'asset', id: 'run' };
    for (const args of [{ left_out: [run_ref] }, { records: [], left_out: [run_ref] }]) expect(episodeRecordOnlyLeavesOut(args)).toBe(true);
    for (const args of [undefined, {}, [], { records: [] }, { left_out: [] }, { records: [shop] }, { records: [shop], left_out: [run_ref] }]) {
      expect(episodeRecordOnlyLeavesOut(args)).toBe(false);
    }
    expect(tier1CallTitle('episode.record', { day: '2030-02-09', records: [], left_out: [run_ref] })).toBe('Change your day’s record, Sat 9 Feb');
    expect(tier1CallTitle('episode.record', { day: '2030-02-09', records: [shop], left_out: [run_ref] })).toBe('Record your day, Sat 9 Feb');
  });
});
