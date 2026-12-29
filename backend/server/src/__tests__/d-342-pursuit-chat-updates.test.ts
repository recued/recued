/** D-342 slice 2 (ruling 7) — a pursuit's Where I am and progress are kept by both the owner
 *  and the owner's chat. It began as an exception to D-325's "readings mine, rest AI's": the
 *  owner's approved chat, and an AI app over MCP once the owner approved its write (ruling 11:
 *  its door refuses a tool the app's contract does not grant), could replace the note the owner
 *  typed and nothing else. D-343 ruling 16 (2026-11-06) made every write the owner approves
 *  theirs, so the exception is the rule: such a write changes any of a pursuit's facts, at the
 *  owner's rank under the chat or app it came from. A chat under a contract, a recipe, or a
 *  write nobody approved still changes none of the owner's.
 *
 *  ⛔ DRIVEN ON THE REAL STORE AND DISPATCHERS, as `work-asset-update-tier1-tool.test.ts` is:
 *  which source holds a field is the store's decision. */

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, PURSUIT_DAYS, RECUED_BUILTIN_SOURCE_ID, TIER1_TOOL_DESCRIPTORS, approvalEventTime, approvalValueLabel, pursuitDays, type Asset, type ExecutionSource } from '@recued/contracts';
import {
  ASSET_UPDATE_OP_ID, buildChatTier1Handlers, buildChatToolRegistryInputs, checkWorkUpdate, workAskLabels, workTitleLabels,
  type ChatToolHandlerDeps,
} from '../chat-tool-handlers.js';
import { createWorkEntityStore, ensureWorkEntitySchema, type AssetWriteInput } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { assetTypes } from '../situations/asset-types.js';
import { createClosingRecords } from '../situations/closing-records.js';
import { createContactStore } from '../storage/contact-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';

const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
const member: ExecutionSource = { channel: 'chat', actor: 'contracted_user', chat_session_id: 'chat-2', user_id: 'member-1', contract_id: 'household-1' } as never;
const door: ExecutionSource = { channel: 'mcp', actor: 'contracted_user', agent_id: 'agent', tool_call_id: 'call-1', mcp_token_id: 'tok-1', contract_id: 'door-1' };
/** The owner's chat before they are asked (the check), and once they approved the call. */
const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner } as never;
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;
const overMcp = { channel: 'mcp_wire', mcp_token_id: 'tok-1', execution_source: door, owner_approved: true } as never;
/** The same app's call before the owner answered: the door's check runs on it, as a dispatch
 *  nobody approved would. */
const mcpUnapproved = { channel: 'mcp_wire', mcp_token_id: 'tok-1', execution_source: door } as never;
const memberChat = { channel: 'internal_function_call', session_id: 'sess-2', execution_source: member } as never;

type Ok = { ok: true; result: Record<string, unknown> };
type Refused = { ok: false; reason: string; detail: string };
const NOW = Date.parse('2026-11-06T18:00:00Z');
const DAY = 86_400_000;

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); });
afterEach(() => db.close());

const harness = () => {
  ensureWorkEntitySchema(db); const store = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(store);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, now: () => NOW, assetTypes: assetTypes(db) });
  const deps = {
    getWorkEntityCrudDeps: () => ({ store, resolver, dispatchers }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: (_source: ExecutionSource, op?: string) => op === ASSET_UPDATE_OP_ID }),
    getAssetTypes: () => assetTypes(db),
    now: () => NOW,
  } as unknown as ChatToolHandlerDeps;
  /** A thing as the owner keeps it in Yours: every fact at their own rank. */
  const owners = (input: Omit<AssetWriteInput, 'source' | 'source_id'>): Asset => store.writeAsset({
    ...input, source_id: RECUED_BUILTIN_SOURCE_ID('asset'), source: { kind: 'owner', ref: 'owner:user-1' } }, NOW - DAY);
  const spanish = owners({ name: 'Learn Spanish', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-12-31' },
    attributes: { horizon: 'ongoing', why: 'To talk with Ana’s family', where_i_am: 'Finished unit 4' },
    readings: { progress: { value: 4, unit: 'units', as_of: NOW - DAY, evidence: [] } } });
  return { store, dispatchers, deps, owners, spanish, update: buildChatTier1Handlers(deps)['work.update']! };
};
const where = (id: string, note: string) => ({ kind: 'asset', id, attributes: { where_i_am: note } });

describe('D-342 ruling 7 — the owner’s chat keeps a pursuit’s Where I am and progress', () => {
  it('writes a new progress the owner approves as their own sample, over the one they typed', async () => {
    const f = harness();
    const change = { kind: 'asset', id: f.spanish.id, readings: { progress: { value: 5, unit: 'units' } } };
    expect(await checkWorkUpdate(f.deps, change, inChat)).toBeNull();
    expect(await f.update(change, approved)).toMatchObject({ ok: true, result: { fields: ['readings'] } });
    const after = f.store.readAsset(f.spanish.id)!;
    expect(after.readings.progress).toMatchObject({ value: 5, unit: 'units', as_of: NOW });
    expect(after.field_sources['readings.progress']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(f.store.assetReadingHistory(f.spanish.id, 'progress').map(row => row.value)).toEqual([5, 4]);
  });
  it('replaces the Where I am the owner typed, keeping the chat as its source, and leaves every other fact alone', async () => {
    const f = harness();
    const change = where(f.spanish.id, 'Finished unit 5');
    // Asked before the owner is asked (D-329): it would go through, so the owner is asked.
    expect(await checkWorkUpdate(f.deps, change, inChat)).toBeNull();
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(change, approved)).toMatchObject({ ok: true, result: { fields: ['attributes'] } });
    const after = f.store.readAsset(f.spanish.id)!;
    expect(after.attributes).toEqual({ horizon: 'ongoing', why: 'To talk with Ana’s family', where_i_am: 'Finished unit 5' });
    expect(after.field_sources['attributes.where_i_am']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    for (const path of ['attributes.horizon', 'attributes.why', 'dates.target_on', 'readings.progress'])
      expect(after.field_sources[path]).toEqual(f.spanish.field_sources[path]);
    // And the owner's own next note replaces the chat's.
    const typed = f.store.writeAsset({ id: f.spanish.id, source_id: f.spanish.source_id, source: { kind: 'owner', ref: 'owner:user-1' },
      attributes: { where_i_am: 'Halfway through unit 6' } }, NOW + 1000);
    expect(typed.attributes.where_i_am).toBe('Halfway through unit 6');
    expect(typed.field_sources['attributes.where_i_am']).toMatchObject({ kind: 'owner' });
  });
  it('changes the owner’s other facts too once they approve: why, horizon and target date (D-343 ruling 16)', async () => {
    const f = harness();
    for (const change of [{ kind: 'asset', id: f.spanish.id, attributes: { why: 'For work' } },
      // 2026-12-12 (D-342 §65) — a horizon as the date it means (ruling 10): "this year" is now refused for it.
      { kind: 'asset', id: f.spanish.id, attributes: { horizon: '2026' } },
      { kind: 'asset', id: f.spanish.id, dates: { target_on: '2027-06-30' } },
      { kind: 'asset', id: f.spanish.id, attributes: { why: 'For work and family', where_i_am: 'Finished unit 5' } }]) {
      expect(await checkWorkUpdate(f.deps, change, inChat), JSON.stringify(change)).toBeNull();
      expect(await f.update(change, approved), JSON.stringify(change)).toMatchObject({ ok: true });
    }
    const after = f.store.readAsset(f.spanish.id)!;
    expect(after).toMatchObject({ dates: { target_on: '2027-06-30' },
      attributes: { horizon: '2026', why: 'For work and family', where_i_am: 'Finished unit 5' } });
    for (const path of ['attributes.horizon', 'attributes.why', 'dates.target_on', 'attributes.where_i_am'])
      expect(after.field_sources[path], path).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
  });
  // 2026-12-02 (the owner: "go ahead with all those still open items") — the number a pursuit works toward, named by its type.
  it('keeps the number a pursuit works toward as the owner\'s once they approve, and never over one they typed without (2026-12-02)', async () => {
    const f = harness();
    const change = (target: string) => ({ kind: 'asset', id: f.spanish.id, attributes: { target } });
    // Approved, it is theirs, as every fact they approve is (D-343 ruling 16).
    expect(await f.update(change('20 units'), approved)).toMatchObject({ ok: true });
    const after = f.store.readAsset(f.spanish.id)!;
    expect(after.attributes).toMatchObject({ target: '20 units', why: 'To talk with Ana’s family' });
    expect(after.field_sources['attributes.target']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    // One the owner typed: an AI may not change it without their yes, as with why.
    f.owners({ id: f.spanish.id, attributes: { target: '25 units' } } as never);
    expect((await f.update(change('30 units'), inChat) as Refused).detail).toContain('an AI may not change');
    expect(f.store.readAsset(f.spanish.id)!.attributes.target).toBe('25 units');
  });
  // The live chat (2026-12-02) kept "Finish all 20 units of the course", which no line can read a progress against.
  it('refuses a target in words, or in another unit than its progress, before the owner is asked, with the form to use', async () => {
    const f = harness();
    const change = (target: unknown, more: Record<string, unknown> = {}) => ({ kind: 'asset', id: f.spanish.id, attributes: { target }, ...more });
    const refused = async (target: unknown, more?: Record<string, unknown>) => (await checkWorkUpdate(f.deps, change(target, more), inChat) as Refused | null)?.detail;
    // 2026-12-11 (D-342 §56 slice 3) — the amount that counts offered, in a unit its progress can be read in; none for "B1"
    //   (it offered "21.1 units").
    expect(await refused('Finish all 20 units of the course')).toBe('work.update: Type `pursuit` keeps under `target` one number and what it '
      + 'counts, in a unit its progress (units) can be read in, such as "20 units", not "Finish all 20 units of the course".');
    expect(await refused('20 km')).toContain('in a unit its progress (units) can be read in: "20 km" is not. Send the target and its progress in the same unit');
    expect(await refused('B1')).toContain('such as "20 units", "9.65 s" or "1:59:30", not "B1".');
    // Told to keep on as it is, the live chat tried "Keep Spanish up" as the target.
    expect(await refused('Keep Spanish up')).toContain('not "Keep Spanish up": words with no number are not a target.');
    expect(await refused('1,000 units')).toContain('not "1,000 units"');
    // Its own unit, in any case; removing it.
    expect(await refused('20 units')).toBeUndefined();
    expect(await refused('20 Units')).toBeUndefined();
    f.owners({ id: f.spanish.id, attributes: { target: '20 units' } } as never);
    expect(await refused(null)).toBeUndefined();
    // A pursuit with no progress yet: any unit, or the unit of the progress the same change gives it (a progress keeps its
    // unit after, so this is the one change that sets both).
    const fresh = f.owners({ name: 'Save for a trip', class_id: PURSUIT_CLASS_ID, readings: { progress: null } } as never);
    const check = async (more: Record<string, unknown>) => (await checkWorkUpdate(f.deps, { kind: 'asset', id: fresh.id, ...more }, inChat) as Refused | null)?.detail;
    expect(await check({ attributes: { target: '3000 €' } })).toBeUndefined();
    expect(await check({ attributes: { target: '3000 €' }, readings: { progress: { value: 500, unit: '€' } } })).toBeUndefined();
    expect(await check({ attributes: { target: '3000 USD' }, readings: { progress: { value: 500, unit: '€' } } }))
      .toContain('in a unit its progress (€) can be read in: "3000 USD" is not. Send the target and its progress in the same unit');
    // Refused, nothing is written, even with the owner's yes.
    expect((await f.update(change('all of it'), approved) as Refused).detail).toContain('not "all of it"');
    expect(f.store.readAsset(f.spanish.id)!.attributes.target).toBe('20 units');
  });
  // 2026-12-22 (D-342 §87; case 1's year 2, its ninth run: "21.1 km, without stopping" kept as a total).
  it('refuses a target done in one go as a total, by the kind it sends, else the one it has', async () => {
    const f = harness();
    const km = (value: number) => ({ progress: { value, unit: 'km', as_of: NOW - DAY, evidence: [] } });
    const check = async (id: string, change: Record<string, unknown>) =>
      (await checkWorkUpdate(f.deps, { kind: 'asset', id, ...change }, inChat) as Refused | null)?.detail;
    // A best on file keeps new words of one go, with its kind; turned into a total, refused.
    const best = f.owners({ name: 'Run a half marathon', class_id: PURSUIT_CLASS_ID,
      attributes: { target: '21.1 km', target_kind: 'best' }, readings: km(1.2) } as never);
    expect(await check(best.id, { attributes: { target: '21.1 km, without stopping' } })).toBeUndefined();
    expect(await check(best.id, { attributes: { target: '21.1 km, without stopping', target_kind: 'total' } }))
      .toContain('as a best: it does not add up over time');
    expect(await check(best.id, { attributes: { target_kind: 'total' } })).toBeUndefined();
    // Its kind sent alone, read with the target on file.
    const oneGo = f.owners({ name: 'Run 10 km', class_id: PURSUIT_CLASS_ID,
      attributes: { target: '10 km non-stop', target_kind: 'best' }, readings: km(3) } as never);
    expect(await check(oneGo.id, { attributes: { target_kind: 'total' } }))
      .toContain('such as "10 km non-stop", as a best');
    expect(await check(oneGo.id, { attributes: { target_kind: null } }))
      .toContain('Send `target_kind` "best" with it.');
    expect(await check(oneGo.id, { attributes: { target: null, target_kind: null } })).toBeUndefined();
    // A total on file: refused, unless the change makes it a best.
    const total = f.owners({ name: 'Run 5 km', class_id: PURSUIT_CLASS_ID, attributes: { target: '5 km' },
      readings: km(1) } as never);
    expect(await check(total.id, { attributes: { target: '5 km non-stop' } }))
      .toContain('Send `target_kind` "best" with it.');
    expect(await check(total.id, { attributes: { target: '5 km non-stop', target_kind: 'best' } })).toBeUndefined();
    // One kept so before: a change that leaves its target alone is not held to it.
    const kept = f.owners({ name: 'Run 8 km', class_id: PURSUIT_CLASS_ID,
      attributes: { target: '8 km without stopping' }, readings: km(2) } as never);
    expect(await check(kept.id, { readings: { progress: { value: 3, unit: 'km' } } })).toBeUndefined();
  });

  it('covers any thing the owner approves a write to, and none they did not', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike', attributes: { where_i_am: 'In the shed' } });
    expect((await f.update(where(bike.id, 'At the shop'), inChat) as Refused).detail).toContain('an AI may not change');
    expect(f.store.readAsset(bike.id)).toEqual(bike);
    expect(await f.update(where(bike.id, 'At the shop'), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(bike.id)!.attributes.where_i_am).toBe('At the shop');
  });
  it('covers an AI app over MCP too, once the owner approved its write (ruling 11)', async () => {
    const f = harness();
    const change = where(f.spanish.id, 'Finished unit 5');
    // Asked before the owner is asked, as the door asks it: it would go through, so the owner is asked.
    expect(await checkWorkUpdate(f.deps, change, mcpUnapproved)).toBeNull();
    // Run without the owner's approval, it is refused, as before.
    expect((await f.update(change, mcpUnapproved) as Refused).detail).toContain('an AI may not change');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    // Approved, the note is the app's, and every other fact stays the owner's.
    expect(await f.update(change, overMcp)).toMatchObject({ ok: true, result: { fields: ['attributes'] } });
    const after = f.store.readAsset(f.spanish.id)!;
    expect(after.attributes).toEqual({ ...f.spanish.attributes, where_i_am: 'Finished unit 5' });
    expect(after.field_sources['attributes.where_i_am']).toMatchObject({ kind: 'owner', ref: 'mcp:tok-1' });
    for (const path of ['attributes.horizon', 'attributes.why', 'dates.target_on', 'readings.progress'])
      expect(after.field_sources[path]).toEqual(f.spanish.field_sources[path]);
    // Its other facts too, once the owner approves (D-343 ruling 16); never without.
    const why = { kind: 'asset', id: f.spanish.id, attributes: { why: 'For work' } };
    expect(await checkWorkUpdate(f.deps, why, mcpUnapproved)).toBeNull();
    expect((await f.update(why, mcpUnapproved) as Refused).detail).toContain('an AI may not change');
  });
  it('covers the owner’s approval only: not a chat under a contract, or a recipe', async () => {
    const f = harness();
    expect((await f.update(where(f.spanish.id, 'Finished unit 5'), memberChat) as Refused).ok).toBe(false);
    // A recipe's write through the kernel op names its own source, so "chat:" in it is a claim, not the chat.
    await expect(f.dispatchers.assetUpdate({ id: f.spanish.id, attributes: { where_i_am: 'Finished unit 5' },
      source: { kind: 'extracted', ref: 'chat:sess-1' } })).resolves.toMatchObject({ asset: { attributes: { where_i_am: 'Finished unit 4' } } });
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
  });
});

describe('2026-11-30 (the owner: "allow the pursuit to be ended on owner\'s request in chat too") — the chat ends a pursuit as Yours does', () => {
  // The season drive's "Let Spanish go for now" was taken as a day off, then pointed to Yours: a pursuit's status
  // was the owner's own control, refused even in a write they approved (D-343 ruling 16). Its ending is now the
  // one exception: Reached or Let go, alone, with the owner's own yes (D-342 ruling 8).
  const ending = (id: string, ended_as: unknown = 'let_go') => ({ kind: 'asset', id, ended_as });
  it('retires it keeping how it ended, once the owner approves, and leaves its other facts as they were', async () => {
    const f = harness();
    expect(await checkWorkUpdate(f.deps, ending(f.spanish.id), inChat)).toBeNull();
    // Asked first: nothing has changed yet.
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(ending(f.spanish.id), approved)).toMatchObject({ ok: true, result: { fields: ['ended_as'] } });
    const ended = f.store.readAsset(f.spanish.id)!;
    expect(ended).toMatchObject({ status: 'retired', attributes: { ...f.spanish.attributes, ended_as: 'let_go' } });
    expect(ended.readings.progress?.value).toBe(4);
    expect(ended.dates).toEqual(f.spanish.dates);
    expect(ended.field_sources.status).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    // The retirement Yours's ending queues, which walks its parts (`retireAsset`).
    expect(f.store.pendingAssetRetirements().map((job) => [job.asset_id, job.status])).toEqual([[f.spanish.id, 'retired']]);
  });
  it('names the ending, and the parts that end with it, on the owner\'s card, and says which ended', async () => {
    const f = harness();
    const podcast = f.owners({ name: 'Spanish podcast', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id });
    // A part already ended, and one that does not end with it, are not named.
    f.owners({ name: 'Old course', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id, status: 'retired' });
    f.owners({ name: 'Phrasebook', belongs_to: f.spanish.id, retirement: 'cancel_or_transfer' });
    expect(await workAskLabels(f.deps, ending(f.spanish.id))).toEqual({ id: { [f.spanish.id]: 'Learn Spanish' }, kind: { asset: 'Pursuit' },
      ended_as: { let_go: 'Let go (Spanish podcast is part of it and ends with it)' } });
    expect(await workAskLabels(f.deps, ending(podcast.id, 'reached'))).toEqual({ id: { [podcast.id]: 'Spanish podcast' }, kind: { asset: 'Pursuit' },
      ended_as: { reached: 'Reached' } });
    expect(await f.update(ending(f.spanish.id), approved)).toMatchObject({ ok: true, result: { ended_with_it: ['Spanish podcast'] } });
  });
  // 2026-12-07 (D-343 §10.44; the owner: "go ahead") — once ended, a pursuit leaves the pursuits a turn lists, and the turn
  //   after the owner's yes said ""Learn piano" has been marked as reached" when Spanish was (the year on D-343 §10.40).
  // 2026-12-15 (D-342 §80; the owner: "go with #1") — a milestone's ending names the pursuit it is a milestone of, and says it
  //   goes on: told only the milestone's name, the turn after the yes said "closed your pursuit" (the pursuits demo).
  // 2026-12-16 (D-342 §81; the pursuits demo's fifth year) — the ask names what the record is, so its title reads "Mark a
  //   milestone reached" and its card "Milestone: …", where they read "Change a thing you own" and "Thing: …".
  it('names a milestone, a pursuit and a thing as what each is, for the title, and for the chat\'s own line', async () => {
    const f = harness();
    const concert = f.owners({ name: 'Play at the concert', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id, settings: { milestone: true },
      dates: { target_on: '2027-09-18' } });
    const car = f.owners({ name: 'Family car' });
    expect(await workAskLabels(f.deps, ending(concert.id, 'reached'))).toEqual({ id: { [concert.id]: 'Play at the concert' },
      kind: { asset: 'Milestone' }, ended_as: { reached: 'Reached' } });
    expect(workTitleLabels(f.deps, ending(f.spanish.id, 'reached'))).toEqual({ kind: { asset: 'Pursuit' } });
    expect(workTitleLabels(f.deps, { kind: 'asset', id: car.id, place: 'Garage' })).toBeUndefined();
    expect(await workAskLabels(f.deps, { kind: 'asset', id: car.id, place: 'Garage' })).toEqual({ id: { [car.id]: 'Family car' } });
    // One it cannot read names nothing, and the title falls back to the call's arguments.
    expect(workTitleLabels(f.deps, ending('no-such-asset', 'reached'))).toBeUndefined();
    expect(workTitleLabels({ ...f.deps, getWorkEntityCrudDeps: () => undefined }, ending(concert.id, 'reached'))).toBeUndefined();
    // The chat's own line reads it through the registry's inputs, for the work tools alone.
    const { titleLabels } = buildChatToolRegistryInputs(f.deps);
    expect(titleLabels('work.update', ending(concert.id, 'reached'))).toEqual({ kind: { asset: 'Milestone' } });
    expect(titleLabels('memory.write', ending(concert.id, 'reached'))).toBeUndefined();
  });
  it('names the pursuit a milestone it ended is a milestone of, and says that pursuit goes on, a private one as a close names it', async () => {
    const f = harness();
    const concert = f.owners({ name: 'Play at the concert', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id, settings: { milestone: true } });
    expect(await f.update(ending(concert.id, 'reached'), approved)).toMatchObject({ ok: true, result: { name: 'Play at the concert',
      milestone_of: 'Learn Spanish', note: 'A milestone of Learn Spanish, which goes on: only the milestone ended.', fields: ['ended_as'] } });
    expect(f.store.readAsset(f.spanish.id)!.status).toBe(f.spanish.status);
    const speech = f.owners({ name: 'Give the best man speech', class_id: PURSUIT_CLASS_ID, settings: { sensitive: true } });
    const toast = f.owners({ name: 'Practise the toast', class_id: PURSUIT_CLASS_ID, belongs_to: speech.id, settings: { milestone: true } });
    const hidden = await f.update(ending(toast.id, 'reached'), approved);
    expect(hidden).toMatchObject({ ok: true, result: { name: 'Practise the toast', milestone_of: 'Pursuit in Yours' } });
    expect(JSON.stringify(hidden)).not.toContain('best man');
    // A part that is no milestone names none.
    const podcast = f.owners({ name: 'Spanish podcast', class_id: PURSUIT_CLASS_ID, belongs_to: f.spanish.id });
    const part = await f.update(ending(podcast.id, 'reached'), approved);
    expect(part).toMatchObject({ ok: true, result: { name: 'Spanish podcast' } });
    expect(JSON.stringify(part)).not.toContain('milestone_of');
  });
  it('says which pursuit it ended, a private one as a close names it, and names none for another change', async () => {
    const f = harness();
    expect(await f.update(ending(f.spanish.id, 'reached'), approved))
      .toMatchObject({ ok: true, result: { updated: true, kind: 'asset', id: f.spanish.id, name: 'Learn Spanish', fields: ['ended_as'] } });
    const speech = f.owners({ name: 'Give the best man speech', class_id: PURSUIT_CLASS_ID, settings: { sensitive: true } });
    const hidden = await f.update(ending(speech.id, 'reached'), approved);
    expect(hidden).toMatchObject({ ok: true, result: { name: 'Pursuit in Yours', fields: ['ended_as'] } });
    expect(hidden).not.toHaveProperty('result.how_often');
    expect(JSON.stringify(hidden)).not.toContain('best man');
    const piano = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID });
    const moved = await f.update(where(piano.id, 'Grade 2 pieces'), approved);
    expect(moved).toMatchObject({ ok: true, result: { fields: ['attributes'], how_often: 'slowly' } });
    expect(Object.keys((moved as { result: Record<string, unknown> }).result)).not.toContain('name');
  });
  it('refuses a thing that is no pursuit, a word that is not an ending, another change beside it, and one already ended', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    expect(await checkWorkUpdate(f.deps, ending(bike.id, 'reached'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`ended_as` ends a pursuit, and `Bike` is not one') });
    expect(await checkWorkUpdate(f.deps, ending(f.spanish.id, 'paused'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`ended_as` is `reached` or `let_go`') });
    expect(await checkWorkUpdate(f.deps, { ...ending(f.spanish.id, 'reached'), attributes: { where_i_am: 'Done' } }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('send `ended_as` alone') });
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(ending(f.spanish.id, 'reached'), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.attributes.ended_as).toBe('reached');
    expect(await checkWorkUpdate(f.deps, ending(f.spanish.id), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` has already ended') });
  });
  it('ends one with the owner\'s own yes only: not a run they did not approve, nor a chat under a contract', async () => {
    const f = harness();
    // Their chat, run without their approval.
    expect((await f.update(ending(f.spanish.id), inChat) as Refused).detail).toContain('only the user ends a pursuit, with their own yes');
    // A household member's chat: asked of no one who may end it.
    expect((await checkWorkUpdate(f.deps, ending(f.spanish.id), memberChat) as Refused).detail).toContain('Tell the user they can end it in Yours');
    expect((await f.update(ending(f.spanish.id), memberChat) as Refused).ok).toBe(false);
    // An AI app's call the owner has not answered; then the one they approved, as its other writes (ruling 11).
    expect((await f.update(ending(f.spanish.id), mcpUnapproved) as Refused).detail).toContain('only the user ends a pursuit');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(ending(f.spanish.id), overMcp)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.field_sources.status).toMatchObject({ kind: 'owner', ref: 'mcp:tok-1' });
  });
  it('keeps every other owner control the owner\'s: an approved write naming one is still refused (D-343 ruling 16)', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    const write = (id: string, patch: Record<string, unknown>) => f.dispatchers.assetUpdate({ id, ...patch,
      source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, { owner_approved: true });
    for (const [id, patch] of [
      [f.spanish.id, { status: 'retired' }],
      [f.spanish.id, { status: 'sold', attributes: { ended_as: 'let_go' } }],
      [f.spanish.id, { status: 'retired', attributes: { ended_as: 'let_go', why: 'No time' } }],
      [f.spanish.id, { status: 'retired', attributes: { ended_as: 'abandoned' } }],
      [f.spanish.id, { status: 'retired', attributes: { ended_as: 'let_go' }, rules: [] }],
      [bike.id, { status: 'retired', attributes: { ended_as: 'let_go' } }],
    ] as const) await expect(write(id, patch), JSON.stringify(patch)).rejects.toThrow('is the owner\'s to change');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    // A pursuit already ended is not ended again: its ending stays as the owner left it.
    const novel = f.owners({ name: 'Write a novel', class_id: PURSUIT_CLASS_ID, status: 'retired', attributes: { ended_as: 'reached' } });
    await expect(write(novel.id, { status: 'retired', attributes: { ended_as: 'let_go' } })).rejects.toThrow('is the owner\'s to change');
    expect(f.store.readAsset(novel.id)!.attributes.ended_as).toBe('reached');
    // An ending the owner did not approve is refused outright: at the AI's rank it would fill the status nobody
    // set (a thing made in Yours keeps none until it is ended), retiring the pursuit.
    expect(f.spanish.field_sources.status).toBeUndefined();
    await expect(f.dispatchers.assetUpdate({ id: f.spanish.id, status: 'retired', attributes: { ended_as: 'let_go' },
      source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, {})).rejects.toThrow('`status` is the owner\'s to change');
    await expect(f.dispatchers.assetUpdate({ id: f.spanish.id, status: 'retired', attributes: { ended_as: 'let_go' },
      source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, { check: true })).rejects.toThrow('`status` is the owner\'s to change');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
  });
});

describe('2026-12-01 (the owner: "can pursuits be created via chat? if it can then the how often should be able to change") — the chat sets How often as Yours does', () => {
  // The chat proposes a pursuit (D-342 slice 4), so How often is no longer Yours's alone: the chat test's "only ask me about
  // Spanish once a week" could only be pointed to Yours (4 of 5 runs), or saved to memory, which changes nothing (1 of 5).
  // It is set as the ending is: on the owner's own yes, at their rank. 2026-12-02 — and so are Ask me in the evening and
  // Private (the describe block after this one), which stayed Yours's until then.
  // 2026-12-05 — and its Days of week, `days`.
  const NAMES = 'A pursuit\'s How often is `how_often`, its Days of week `days` (such as ["sat","sun"]), its Ask me in the evening `evening` '
    + '(`true` or `false`), its Private `private` (`true` or `false`), and its Milestone ideas `milestone_ideas`';
  const often = (id: string, how_often: unknown) => ({ kind: 'asset', id, how_often });
  /** The chat's own create, with the owner's switches on to create and change things. */
  const creating = (f: ReturnType<typeof harness>) => buildChatTier1Handlers({ ...f.deps,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }) } as unknown as ChatToolHandlerDeps)['work.create']!;
  it('offers the same choices to create and update as an AI can send, with one row to approve', async () => {
    const f = harness();
    for (const tool of ['work.create', 'work.update'] as const) {
      const schema = TIER1_TOOL_DESCRIPTORS[tool].arg_schema as { properties: Record<string, { enum?: string[] }> };
      expect(schema.properties.how_often?.enum).toEqual(['slowly', 'weekly', 'daily', 'monthly', 'off']);
      expect(schema.properties).not.toHaveProperty('every_time');
    }
    const made = await creating(f)({ kind: 'asset', type: 'pursuit', title: 'Learn piano', how_often: 'slowly' }, approved) as Ok;
    expect(made.result.fields).toEqual(['title', 'type', 'how_often']);
    expect(made.result.how_often).toBe('slowly');
    expect(made.result).not.toHaveProperty('every_time');
    expect(f.store.readAsset(made.result.id as string)!.settings).toMatchObject({ how_often: 'weekly', every_time: null });
    expect(await workAskLabels(f.deps, often(f.spanish.id, 'slowly'))).toMatchObject({
      how_often: { slowly: 'Slowly: every other week, more as a date gets close' } });
  });
  it.each(['weekly', 'daily'])('honours an already waiting %s approval, even for an old pursuit with that stored value', async how_often => {
    const f = harness();
    const old = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID, settings: { how_often, days: ['tue', 'thu'] } });
    // An old Weekly already is every other week. An old Daily, about every fifth day, is not: that is a change.
    if (how_often === 'weekly') expect(await checkWorkUpdate(f.deps, often(old.id, 'slowly'), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('already comes up slowly') });
    else {
      const other = f.owners({ name: 'Learn chess', class_id: PURSUIT_CLASS_ID, settings: { how_often } });
      expect(await f.update(often(other.id, 'slowly'), approved)).toMatchObject({ ok: true, result: { fields: ['how_often'] } });
      expect(f.store.readAsset(other.id)!.settings).toEqual({ how_often: 'weekly', every_time: null });
    }
    const args = often(old.id, how_often);
    expect(await checkWorkUpdate(f.deps, args, inChat)).toBeNull();
    expect(f.store.readAsset(old.id)).toEqual(old);
    const changed = await f.update(args, how_often === 'weekly' ? approved : overMcp) as Ok;
    expect(changed).toMatchObject({ ok: true, result: { how_often } });
    expect(changed.result).not.toHaveProperty('every_time');
    expect(f.store.readAsset(old.id)!.settings).toEqual({ how_often, every_time: true, days: ['tue', 'thu'] });
    expect(await checkWorkUpdate(f.deps, args, inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('already comes up ' + how_often) });
    expect(await f.update(often(old.id, 'slowly'), approved)).toMatchObject({ ok: true, result: { how_often: 'slowly' } });
    expect(f.store.readAsset(old.id)!.settings).toEqual({ how_often: 'weekly', every_time: null, days: ['tue', 'thu'] });
  });
  it('takes the How often it already has beside new days as those days alone', async () => {
    const f = harness();
    // "Tuesdays and Thursdays" of one that comes up every day: the tool asks for `daily` with the days.
    const piano = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'daily', every_time: true } });
    const both = { ...often(piano.id, 'daily'), days: ['tue', 'thu'] };
    expect(await checkWorkUpdate(f.deps, both, inChat)).toBeNull();
    expect(await f.update(both, approved)).toMatchObject({ ok: true, result: { fields: ['days'] } });
    expect(f.store.readAsset(piano.id)!.settings).toEqual({ how_often: 'daily', every_time: true, days: ['tue', 'thu'] });
    // Neither changes: nothing to approve.
    expect(await checkWorkUpdate(f.deps, both, inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('already comes up on Tue, Thu') });
    // From every week, both change.
    expect(await f.update({ ...often(f.spanish.id, 'daily'), days: ['tue', 'thu'] }, approved)).toMatchObject({ ok: true, result: { fields: ['how_often', 'days'] } });
    expect(f.store.readAsset(f.spanish.id)!.settings).toMatchObject({ how_often: 'daily', every_time: true, days: ['tue', 'thu'] });
  });
  it('takes the days it already has beside a new How often as that alone', async () => {
    const f = harness();
    // "Ask on both days" of one from before, weekly on Tuesday and Thursday: the tool asks for `daily` with both days.
    const piano = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'weekly', days: ['tue', 'thu'] } });
    const both = { ...often(piano.id, 'daily'), days: ['thu', 'tue'] };
    expect(await checkWorkUpdate(f.deps, both, inChat)).toBeNull();
    expect(await f.update(both, approved)).toMatchObject({ ok: true, result: { fields: ['how_often'], how_often: 'daily' } });
    expect(f.store.readAsset(piano.id)!.settings).toEqual({ how_often: 'daily', every_time: true, days: ['tue', 'thu'] });
    // Its own days beside something else alone are still no change.
    expect(await checkWorkUpdate(f.deps, { kind: 'asset', id: piano.id, days: ['tue', 'thu'], title: 'Piano' }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('already comes up on Tue, Thu') });
  });
  it('gives a new pursuit a weekly start even under contract, without asking about an implied setting', async () => {
    const f = harness();
    const create = creating(f);
    const args = { kind: 'asset', type: 'pursuit', title: 'Learn cello' };
    expect((await workAskLabels(f.deps, args))?.how_often).toBeUndefined();
    for (const ctx of [inChat, memberChat, mcpUnapproved]) {
      const made = await create(args, ctx) as Ok;
      expect(made).toMatchObject({ ok: true, result: { fields: ['title', 'type'] } });
      expect(f.store.readAsset(made.result.id as string)!.settings).toMatchObject({ how_often: 'weekly', every_time: true });
      expect(await create({ ...args, how_often: 'weekly' }, ctx)).toMatchObject({ ok: false });
    }
    const withDays = await create({ ...args, title: 'Piano', days: ['wed'], evening: true }, approved) as Ok;
    expect(f.store.readAsset(withDays.result.id as string)!.settings).toMatchObject({ how_often: 'weekly', every_time: true, days: ['wed'], evening: true });
    const bike = await create({ kind: 'asset', title: 'Bike' }, inChat) as Ok;
    expect(bike.result).not.toHaveProperty('how_often');
    expect(f.store.readAsset(bike.result.id as string)!.settings).toEqual({});
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
  });
  it('sets it once the owner approves, at their rank, and leaves every other setting and fact as it was', async () => {
    const f = harness();
    const piano = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID, settings: { sensitive: true, evening_ask: true },
      attributes: { where_i_am: 'Grade 2 pieces' } });
    expect(await checkWorkUpdate(f.deps, often(piano.id, 'daily'), inChat)).toBeNull();
    // Asked first: nothing has changed yet.
    expect(f.store.readAsset(piano.id)).toEqual(piano);
    expect(await f.update(often(piano.id, 'daily'), approved)).toMatchObject({ ok: true, result: { fields: ['how_often'] } });
    const daily = f.store.readAsset(piano.id)!;
    expect(daily.settings).toEqual({ sensitive: true, evening_ask: true, how_often: 'daily', every_time: true });
    expect(daily.attributes).toEqual(piano.attributes);
    expect(daily.field_sources['settings.how_often']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(daily.field_sources['settings.sensitive']).toEqual(piano.field_sources['settings.sensitive']);
    // And again, with a change of its facts beside it.
    expect(await f.update({ ...often(piano.id, 'monthly'), attributes: { where_i_am: 'Grade 3 pieces' } }, approved))
      .toMatchObject({ ok: true, result: { fields: ['attributes', 'how_often'] } });
    expect(f.store.readAsset(piano.id)).toMatchObject({ settings: { how_often: 'monthly', every_time: null, sensitive: true }, attributes: { where_i_am: 'Grade 3 pieces' } });
  });
  it('names it on the owner\'s card in Yours\'s words, for a change and for a pursuit it creates', async () => {
    const f = harness();
    expect(await workAskLabels(f.deps, often(f.spanish.id, 'monthly'))).toEqual({ id: { [f.spanish.id]: 'Learn Spanish' }, kind: { asset: 'Pursuit' },
      how_often: { monthly: 'Once a month' } });
    expect(await workAskLabels(f.deps, { kind: 'asset', type: 'pursuit', title: 'Learn guitar', how_often: 'daily' }))
      .toEqual({ how_often: { daily: 'Every day there is room for it' } });
  });
  it('refuses a thing that is no pursuit, a value that is not a choice, and the How often it already has', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    expect(await checkWorkUpdate(f.deps, often(bike.id, 'weekly'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`how_often` is for a pursuit, and `Bike` is not one') });
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'fortnightly'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`how_often` is `slowly`, `weekly`, `daily`, `monthly` or `off`') });
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'slowly'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` already comes up slowly') });
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'weekly'), inChat)).toBeNull();
    expect(await f.update(often(f.spanish.id, 'daily'), approved)).toMatchObject({ ok: true });
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'daily'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('already comes up daily') });
    // With an ending: the ending goes alone.
    expect(await checkWorkUpdate(f.deps, { ...often(f.spanish.id, 'monthly'), ended_as: 'let_go' }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('send `ended_as` alone') });
  });
  // 2026-12-08 (D-342 §50; the owner: "go with the chat slice") — Off and Milestone ideas (§47), which the chat now sets too,
  //   on the owner's yes, as How often and Ask me in the evening: "stop suggesting piano" is Off.
  it('sets Off and Milestone ideas on the owner\'s yes, names them on the card, and brings back one turned Off (2026-12-08)', async () => {
    const f = harness();
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'off'), inChat)).toBeNull();
    expect(await workAskLabels(f.deps, often(f.spanish.id, 'off'))).toMatchObject({ how_often: { off: 'Off' } });
    expect(await f.update(often(f.spanish.id, 'off'), approved)).toMatchObject({ ok: true, result: { how_often: 'off' } });
    expect(f.store.readAsset(f.spanish.id)!.settings.how_often).toBe('off');
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'off'), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` is already Off') });
    // An Off pursuit is not weekly: the chat may bring it back, on the owner's yes.
    expect(await checkWorkUpdate(f.deps, often(f.spanish.id, 'weekly'), inChat)).toBeNull();
    expect(await f.update(often(f.spanish.id, 'weekly'), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.settings.how_often).toBe('weekly');
    // Milestone ideas are on unless off: off is a change, on is not, until they are off.
    const ideas = (value: unknown) => ({ kind: 'asset', id: f.spanish.id, milestone_ideas: value });
    expect(await checkWorkUpdate(f.deps, ideas(true), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` already has Milestone ideas on') });
    expect(await workAskLabels(f.deps, ideas(false))).toMatchObject({ milestone_ideas: { false: 'No milestone ideas' } });
    expect(await f.update(ideas(false), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.settings.milestone_ideas).toBe(false);
    expect(await checkWorkUpdate(f.deps, ideas('no'), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('`milestone_ideas` is `true` or `false`') });
    // An approved write names them, and still no other value.
    const write = (settings: Record<string, unknown>) => f.dispatchers.assetUpdate({ id: f.spanish.id, settings,
      source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, { owner_approved: true });
    await write({ how_often: 'off', milestone_ideas: true });
    expect(f.store.readAsset(f.spanish.id)!.settings).toMatchObject({ how_often: 'off', milestone_ideas: true });
    await expect(write({ how_often: 'never' })).rejects.toThrow('`settings` is the owner\'s to change');
  });
  // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — a pause ended before its day, on the owner's yes: lifted
  //   now and named on the card; refused for a pursuit that is not paused (one Off comes back by its How often), for
  //   anything but a pursuit, and without the owner's own yes. Live, the chat had no way: it said Spanish was back with the
  //   pause still on, or recorded a session never done. Checked against the real closing records, as the server reads them.
  it('ends a pause before its day on the owner\'s yes, named on the card, and refuses one that is not paused (2026-12-11)', async () => {
    const f = harness();
    const history = createProactiveHistoryStore(db, createProactiveProposalStore(db));
    const closing = createClosingRecords({ db, history, work: f.store, calendars: () => [], contacts: createContactStore(db), timeZone: () => 'UTC', now: () => NOW });
    const deps = { ...f.deps, getClosingRecords: () => closing } as unknown as ChatToolHandlerDeps;
    const update = buildChatTier1Handlers(deps)['work.update']!;
    const end = (id: string, value: unknown = true) => ({ kind: 'asset', id, end_pause: value });
    expect(await checkWorkUpdate(deps, end(f.spanish.id), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` is not paused') });
    // Paused: a no until January, given yesterday.
    const ref = { collection: 'asset', id: f.spanish.id };
    history.saveEpisode({ title: 'Spanish', when: { from: NOW - DAY, to: NOW - DAY + 3_600_000 }, people: [], subjects: [ref], evidence: [ref], basis: 'declared',
      assembly_rule: 'owner_record.v1', storage_reason: 'owner_record', sensitive: [], outcome: 'skipped', declined: true, reason: 'moving house',
      until: '2027-01-01' } as never, NOW - DAY + 3_600_000);
    expect(closing.pausedUntil(f.spanish.id)).toBe('2027-01-01');
    expect(await checkWorkUpdate(deps, end(f.spanish.id), inChat)).toBeNull();
    expect(await workAskLabels(deps, end(f.spanish.id))).toMatchObject({ end_pause: { true: 'End the pause: back now' } });
    expect(await update(end(f.spanish.id), approved)).toMatchObject({ ok: true, result: { fields: ['end_pause'] } });
    expect(f.store.readAsset(f.spanish.id)!.settings.pause_lifted_at).toBe(NOW);
    expect(closing.pausedUntil(f.spanish.id)).toBeUndefined();
    expect(await checkWorkUpdate(deps, end(f.spanish.id), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` is not paused') });
    // Refused: anything but `true`, anything but a pursuit, anything but the owner's own yes; one Off is pointed to How often.
    expect(await checkWorkUpdate(deps, end(f.spanish.id, false), inChat)).toMatchObject({ ok: false, detail: expect.stringContaining('`end_pause` is `true`') });
    const bike = f.owners({ name: 'Bike' });
    expect(await checkWorkUpdate(deps, end(bike.id), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`end_pause` is for a pursuit, and `Bike` is not one') });
    expect((await update(end(f.spanish.id), inChat) as Refused).detail).toContain('only the user ends a pause, with their own yes');
    expect((await checkWorkUpdate(deps, end(f.spanish.id), memberChat) as Refused).detail).toContain('tell the user they can end it on the pursuit in Yours');
    const piano = f.owners({ name: 'Learn piano', class_id: PURSUIT_CLASS_ID, settings: { how_often: 'off' } } as never);
    expect(await checkWorkUpdate(deps, end(piano.id), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn piano` is not paused: its How often is Off, and `how_often` brings it back') });
  });
  it('sets it with the owner\'s own yes only: not a run they did not approve, nor a chat under a contract', async () => {
    const f = harness();
    expect((await f.update(often(f.spanish.id, 'daily'), inChat) as Refused).detail).toContain('only the user sets how often a pursuit comes up, with their own yes');
    expect((await checkWorkUpdate(f.deps, often(f.spanish.id, 'daily'), memberChat) as Refused).detail)
      .toContain('tell the user they can set How often on the pursuit in Yours');
    expect((await f.update(often(f.spanish.id, 'daily'), memberChat) as Refused).ok).toBe(false);
    expect((await f.update(often(f.spanish.id, 'daily'), mcpUnapproved) as Refused).detail).toContain('only the user sets how often');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    // An AI app's call the owner approved, as its other writes (ruling 11).
    expect(await f.update(often(f.spanish.id, 'daily'), overMcp)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.field_sources['settings.how_often']).toMatchObject({ kind: 'owner', ref: 'mcp:tok-1' });
  });
  it('creates a pursuit at the How often the user asked for, and only a pursuit, on their own yes', async () => {
    const f = harness();
    const create = creating(f);
    const made = await create({ kind: 'asset', type: 'pursuit', title: 'Learn guitar', how_often: 'monthly' }, approved) as Ok;
    expect(made).toMatchObject({ ok: true, result: { created: true, fields: ['title', 'type', 'how_often'], how_often: 'monthly' } });
    const guitar = f.store.readAsset(made.result.id as string)!;
    expect(guitar).toMatchObject({ class_id: PURSUIT_CLASS_ID, settings: { how_often: 'monthly' } });
    expect(guitar.field_sources['settings.how_often']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(await create({ kind: 'asset', title: 'Bike', how_often: 'weekly' }, approved))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`how_often` is for a pursuit, with `type` `pursuit`') });
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Learn the cello', how_often: 'daily' }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('only the user sets how often') });
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Learn the cello', how_often: 'daily' }, memberChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('Leave `how_often` out') });
    const plain = await create({ kind: 'asset', type: 'pursuit', title: 'Learn the cello' }, approved) as Ok;
    expect(f.store.readAsset(plain.result.id as string)!.settings).toMatchObject({ how_often: 'weekly', every_time: true });
  });
  it('points a wrong name for a pursuit\'s settings at `how_often`, `evening` and `private`, however the chat names them', async () => {
    const f = harness();
    for (const args of [{ settings: { how_often: 'weekly' } }, { frequency: 'weekly' }, { attributes: { evening_frequency: 'weekly' } },
      { evening_ask: false }, { sensitive: true }, { settings: { evening: true } }, { weekdays: ['sat'] }, { days_of_week: ['sat'] }]) {
      const refused = await checkWorkUpdate(f.deps, { kind: 'asset', id: f.spanish.id, ...args }, inChat);
      expect(refused, JSON.stringify(args)).toMatchObject({ ok: false, detail: expect.stringContaining(NAMES) });
      // 2026-12-02 — no longer sent to Yours: the chat sets them, on the owner's yes.
      expect(JSON.stringify(refused), JSON.stringify(args)).not.toContain('Yours');
    }
    const create = creating(f);
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Learn guitar', settings: { how_often: 'weekly' } }, approved))
      .toMatchObject({ detail: expect.stringContaining(NAMES) });
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
  });
  it('does not take a recipe or an AI at its word for an owner choice', async () => {
    const f = harness();
    const call = { id: f.spanish.id, source: { kind: 'extracted' as const, ref: 'recipe:one' }, origin_execution_source: door,
      settings: { how_often: 'daily', every_time: true } };
    await expect(f.dispatchers.assetUpdate(call)).rejects.toThrow('owner');
    await expect(f.dispatchers.assetUpdate(call, {})).rejects.toThrow('owner');
    const create = { name: 'Learn bass', class_id: PURSUIT_CLASS_ID, source: call.source, origin_execution_source: door };
    await expect(f.dispatchers.assetCreate({ ...create, settings: { every_time: true } }, { owner_approved: true })).rejects.toThrow('settings');
    await expect(f.dispatchers.assetCreate({ ...create, settings: call.settings })).rejects.toThrow('settings');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
  });
  it('refuses a raw AI change to the frequency half of the default pair', async () => {
    const f = harness();
    const made = await creating(f)({ kind: 'asset', type: 'pursuit', title: 'Learn bass' }, memberChat) as Ok;
    const id = made.result.id as string;
    const saved = f.store.readAsset(id);
    await expect(f.dispatchers.assetUpdate({ id, source: { kind: 'extracted', ref: 'recipe:change' },
      origin_execution_source: door, settings: { how_often: 'daily' } })).rejects.toThrow('owner');
    expect(f.store.readAsset(id)).toEqual(saved);
  });
  it('also checks both halves on a direct owner write and lets other pursuit settings stand alone', async () => {
    const f = harness();
    const write = (settings: Record<string, unknown>) => f.dispatchers.assetUpdate({
      id: f.spanish.id, settings, source: { kind: 'owner', ref: 'local' },
      origin_execution_source: { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'fixture' } });
    for (const settings of [{ every_time: true }, { how_often: 'fortnightly', every_time: true },
      { how_often: 'daily', every_time: false }, { how_often: 'daily', every_time: 'true' }]) {
      await expect(write(settings), JSON.stringify(settings)).rejects.toThrow('settings');
    }
    await write({ how_often: 'weekly', every_time: true });
    await write({ evening: true });
    expect(f.store.readAsset(f.spanish.id)!.settings).toEqual({ how_often: 'weekly', every_time: true, evening: true });
  });
  it('lets an approved write name no setting but a pursuit\'s How often, Ask me in the evening and Private, and an unapproved one none at all', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    const write = (id: string, patch: Record<string, unknown>, ai: Record<string, unknown> = { owner_approved: true }) => f.dispatchers.assetUpdate({
      id, ...patch, source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, ai);
    for (const [id, settings] of [
      [f.spanish.id, { evening_ask: true }],
      [f.spanish.id, { how_often: 'hourly' }],
      [f.spanish.id, { every_time: true }],
      [f.spanish.id, { every_time: null, days: ['sat'] }],
      [f.spanish.id, { how_often: 'weekly', every_time: false }],
      [f.spanish.id, { how_often: 'daily', every_time: 'true' }],
      [f.spanish.id, { sensitive: 'yes' }],
      [f.spanish.id, { evening: 1 }],
      [f.spanish.id, { evening: true, colour: 'red' }],
      [f.spanish.id, {}],
      [bike.id, { how_often: 'weekly' }],
      [bike.id, { sensitive: true }],
    ] as const) await expect(write(id, { settings }), JSON.stringify(settings)).rejects.toThrow('`settings` is the owner\'s to change');
    // Nobody's yes: at the AI's rank it would fill a setting nobody set.
    for (const ai of [{}, { check: true }]) {
      await expect(write(f.spanish.id, { settings: { how_often: 'daily' } }, ai)).rejects.toThrow('`settings` are the owner\'s to change');
    }
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    await write(f.spanish.id, { settings: { how_often: 'daily' } });
    expect(f.store.readAsset(f.spanish.id)!.settings.how_often).toBe('daily');
    // 2026-12-02 — and Ask me in the evening and Private, each true or false, beside it or alone.
    await write(f.spanish.id, { settings: { how_often: 'weekly', sensitive: false } });
    await write(f.spanish.id, { settings: { evening: true, sensitive: true } });
    expect(f.store.readAsset(f.spanish.id)!.settings).toMatchObject({ how_often: 'weekly', evening: true, sensitive: true });
  });
  it('says nothing of Yours for a refused name that is no setting (one that is, 2026-12-02, names the arguments instead)', async () => {
    const f = harness();
    const refused = await checkWorkUpdate(f.deps, { kind: 'asset', id: f.spanish.id, attributes: { teacher: 'Ana' } }, inChat);
    expect(refused).toMatchObject({ ok: false, detail: expect.stringContaining('keeps its details under the attributes') });
    expect(JSON.stringify(refused)).not.toContain('Yours');
    const bike = f.owners({ name: 'Bike' });
    expect(JSON.stringify(await f.update({ kind: 'asset', id: bike.id, done: true }, approved))).not.toContain('Yours');
  });
});

// 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat? so there's no concern of weekend or
// every x day?") — a pursuit's Days of week, set from the chat as How often is: on the owner's own yes, at their rank, never to
// what they already are, and all seven, which is every day, kept as none.
describe('2026-12-05 — the chat sets a pursuit\'s Days of week as Yours does', () => {
  const on = (id: string, days: unknown) => ({ kind: 'asset', id, days });
  const creating = (f: ReturnType<typeof harness>) => buildChatTier1Handlers({ ...f.deps,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }) } as unknown as ChatToolHandlerDeps)['work.create']!;
  it('sets them once the owner approves, Monday first, at their rank, beside How often, and every day as none', async () => {
    const f = harness();
    expect(await checkWorkUpdate(f.deps, on(f.spanish.id, ['sun', 'sat']), inChat)).toBeNull();
    // Asked first: nothing has changed yet.
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(on(f.spanish.id, ['sun', 'sat']), approved)).toMatchObject({ ok: true, result: { fields: ['days'] } });
    const weekend = f.store.readAsset(f.spanish.id)!;
    expect(weekend.settings).toEqual({ days: ['sat', 'sun'] });
    expect(weekend.field_sources['settings.days']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(weekend.attributes).toEqual(f.spanish.attributes);
    expect(await f.update({ ...on(f.spanish.id, ['fri', 'mon', 'wed']), how_often: 'daily' }, approved))
      .toMatchObject({ ok: true, result: { fields: ['how_often', 'days'] } });
    expect(f.store.readAsset(f.spanish.id)!.settings).toEqual({ how_often: 'daily', every_time: true, days: ['mon', 'wed', 'fri'] });
    // Every day again: none kept, How often as it was.
    expect(await f.update(on(f.spanish.id, [...PURSUIT_DAYS]), approved)).toMatchObject({ ok: true, result: { fields: ['days'] } });
    const every = f.store.readAsset(f.spanish.id)!;
    expect(every.settings).toEqual({ how_often: 'daily', every_time: true, days: null });
    expect(pursuitDays(every.settings)).toEqual(PURSUIT_DAYS);
  });
  it('names them on the owner\'s card in Yours\'s words, for a change and for a pursuit it creates', async () => {
    const f = harness();
    expect(await workAskLabels(f.deps, on(f.spanish.id, ['sat', 'sun']))).toEqual({ id: { [f.spanish.id]: 'Learn Spanish' }, kind: { asset: 'Pursuit' },
      days: { sat: 'Sat', sun: 'Sun' } });
    expect(await workAskLabels(f.deps, { kind: 'asset', type: 'pursuit', title: 'Long run', days: ['sat'] })).toEqual({ days: { sat: 'Sat' } });
    // One that is not a set of days is named by nothing: its write refuses it.
    expect(await workAskLabels(f.deps, on(f.spanish.id, ['sat', 'sat']))).toEqual({ id: { [f.spanish.id]: 'Learn Spanish' }, kind: { asset: 'Pursuit' } });
  });
  it('refuses a thing that is no pursuit, a value that is not a set of days, and the days it already has', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    expect(await checkWorkUpdate(f.deps, on(bike.id, ['sat']), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`days` is for a pursuit, and `Bike` is not one') });
    for (const days of [[], ['sat', 'sat'], ['saturday'], ['Sat'], 'sat', null]) {
      expect(await checkWorkUpdate(f.deps, on(f.spanish.id, days), inChat), JSON.stringify(days))
        .toMatchObject({ ok: false, detail: expect.stringContaining('`days` is a list of one or more days of the week, none twice') });
    }
    // Unset is every day: setting every day would ask the owner to approve a change that changes nothing.
    expect(await checkWorkUpdate(f.deps, on(f.spanish.id, [...PURSUIT_DAYS]), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` already comes up every day') });
    expect(await f.update(on(f.spanish.id, ['sat', 'sun']), approved)).toMatchObject({ ok: true });
    expect(await checkWorkUpdate(f.deps, on(f.spanish.id, ['sun', 'sat']), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('already comes up on Sat, Sun') });
    // With an ending: the ending goes alone.
    expect(await checkWorkUpdate(f.deps, { ...on(f.spanish.id, ['mon']), ended_as: 'let_go' }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('send `ended_as` alone') });
  });
  it('sets them with the owner\'s own yes only: not a run they did not approve, nor a chat under a contract', async () => {
    const f = harness();
    expect((await f.update(on(f.spanish.id, ['sat']), inChat) as Refused).detail).toContain('only the user sets which days a pursuit comes up on, with their own yes');
    expect((await checkWorkUpdate(f.deps, on(f.spanish.id, ['sat']), memberChat) as Refused).detail)
      .toContain('tell the user they can set Days of week on the pursuit in Yours');
    expect((await f.update(on(f.spanish.id, ['sat']), memberChat) as Refused).ok).toBe(false);
    expect((await f.update(on(f.spanish.id, ['sat']), mcpUnapproved) as Refused).detail).toContain('only the user sets which days');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    // An AI app's call the owner approved, as its other writes (ruling 11).
    expect(await f.update(on(f.spanish.id, ['sat']), overMcp)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.field_sources['settings.days']).toMatchObject({ kind: 'owner', ref: 'mcp:tok-1' });
  });
  it('creates a pursuit on the days the user asked for, every day as none, and only a pursuit, on their own yes', async () => {
    const f = harness();
    const create = creating(f);
    const made = await create({ kind: 'asset', type: 'pursuit', title: 'Long run', how_often: 'weekly', days: ['sun', 'sat'] }, approved) as Ok;
    expect(made).toMatchObject({ ok: true, result: { created: true, fields: ['title', 'type', 'how_often', 'days'] } });
    const run = f.store.readAsset(made.result.id as string)!;
    expect(run).toMatchObject({ class_id: PURSUIT_CLASS_ID, settings: { how_often: 'weekly', every_time: true, days: ['sat', 'sun'] } });
    expect(run.field_sources['settings.days']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    const every = await create({ kind: 'asset', type: 'pursuit', title: 'Meditate', days: [...PURSUIT_DAYS] }, approved) as Ok;
    expect(every).toMatchObject({ ok: true, result: { created: true, fields: ['title', 'type'] } });
    expect(f.store.readAsset(every.result.id as string)!.settings.days).toBeUndefined();
    expect(await create({ kind: 'asset', title: 'Bike', days: ['sat'] }, approved))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`days` is for a pursuit, with `type` `pursuit`') });
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Swim', days: ['sat'] }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('only the user sets which days') });
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Swim', days: ['sat'] }, memberChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('Leave `days` out') });
  });
  it('lets an approved write name a pursuit\'s Days of week, a set of days or none, and nothing else as them', async () => {
    const f = harness();
    const write = (id: string, patch: Record<string, unknown>) => f.dispatchers.assetUpdate({
      id, ...patch, source: { kind: 'extracted', ref: 'chat:sess-1' }, origin_execution_source: owner } as never, { owner_approved: true });
    const bike = f.owners({ name: 'Bike' });
    for (const [id, settings] of [[f.spanish.id, { days: [] }], [f.spanish.id, { days: ['sat', 'sat'] }], [f.spanish.id, { days: 'sat' }],
      [f.spanish.id, { days: ['saturday'] }], [bike.id, { days: ['sat'] }]] as const) {
      await expect(write(id, { settings }), JSON.stringify(settings)).rejects.toThrow('`settings` is the owner\'s to change');
    }
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    await write(f.spanish.id, { settings: { days: ['sat'] } });
    expect(f.store.readAsset(f.spanish.id)!.settings.days).toEqual(['sat']);
    await write(f.spanish.id, { settings: { days: null, how_often: 'monthly' } });
    expect(f.store.readAsset(f.spanish.id)!.settings).toEqual({ days: null, how_often: 'monthly' });
  });
});

// 2026-12-02 (the owner: "go ahead with all those still open items") — Ask me in the evening and Private, which only Yours
// set, set from the chat as How often is: on the owner's own yes, at their rank, never to what they already are.
describe('2026-12-02 — the chat sets a pursuit\'s Ask me in the evening and Private as Yours does', () => {
  const switched = (id: string, patch: Record<string, unknown>) => ({ kind: 'asset', id, ...patch });
  const creating = (f: ReturnType<typeof harness>) => buildChatTier1Handlers({ ...f.deps,
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: () => true }) } as unknown as ChatToolHandlerDeps)['work.create']!;
  it('sets each once the owner approves, at their rank, beside How often, and leaves the rest as it was', async () => {
    const f = harness();
    expect(await checkWorkUpdate(f.deps, switched(f.spanish.id, { evening: true }), inChat)).toBeNull();
    // Asked first: nothing has changed yet.
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    expect(await f.update(switched(f.spanish.id, { evening: true, how_often: 'daily' }), approved))
      .toMatchObject({ ok: true, result: { fields: ['how_often', 'evening'] } });
    const asked = f.store.readAsset(f.spanish.id)!;
    expect(asked.settings).toMatchObject({ evening: true, how_often: 'daily' });
    expect(asked.field_sources['settings.evening']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(asked.attributes).toEqual(f.spanish.attributes);
    expect(await f.update(switched(f.spanish.id, { private: true }), approved)).toMatchObject({ ok: true, result: { fields: ['private'] } });
    expect(f.store.readAsset(f.spanish.id)!.settings).toMatchObject({ evening: true, how_often: 'daily', sensitive: true });
    expect(await f.update(switched(f.spanish.id, { private: false, evening: false }), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.settings).toMatchObject({ evening: false, sensitive: false, how_often: 'daily' });
  });
  it('names them on the owner\'s card in Yours\'s words, for a change and for a pursuit it creates', async () => {
    const f = harness();
    expect(await workAskLabels(f.deps, switched(f.spanish.id, { evening: true, private: false }))).toEqual({ id: { [f.spanish.id]: 'Learn Spanish' }, kind: { asset: 'Pursuit' },
      evening: { true: 'Ask me in the evening' }, private: { false: 'Not private' } });
    expect(await workAskLabels(f.deps, { kind: 'asset', type: 'pursuit', title: 'Lose 5 kg', private: true }))
      .toEqual({ private: { true: 'Private' } });
    // The card reads a true or false by them, as it reads How often's words: it showed "true" before.
    expect(approvalValueLabel({ evening: { true: 'Ask me in the evening' } }, 'evening', true)).toBe('Ask me in the evening');
    expect(approvalValueLabel({ private: { false: 'Not private' } }, 'private', false)).toBe('Not private');
    expect(approvalValueLabel({ private: { false: 'Not private' } }, 'private', true)).toBeUndefined();
  });
  it('refuses a thing that is no pursuit, a value that is not true or false, and the one it already has', async () => {
    const f = harness();
    const bike = f.owners({ name: 'Bike' });
    expect(await checkWorkUpdate(f.deps, switched(bike.id, { evening: true }), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`evening` is for a pursuit, and `Bike` is not one') });
    expect(await checkWorkUpdate(f.deps, switched(f.spanish.id, { private: 'yes' }), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`private` is `true` or `false`') });
    // Unset is off, as Yours shows it: setting it off would ask the owner to approve a change that changes nothing.
    expect(await checkWorkUpdate(f.deps, switched(f.spanish.id, { private: false }), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`Learn Spanish` already has Private off') });
    expect(await f.update(switched(f.spanish.id, { evening: true }), approved)).toMatchObject({ ok: true });
    expect(await checkWorkUpdate(f.deps, switched(f.spanish.id, { evening: true }), inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('already has Ask me in the evening on') });
    // With an ending: the ending goes alone.
    expect(await checkWorkUpdate(f.deps, { ...switched(f.spanish.id, { private: true }), ended_as: 'let_go' }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('send `ended_as` alone') });
  });
  it('sets them with the owner\'s own yes only: not a run they did not approve, nor a chat under a contract', async () => {
    const f = harness();
    expect((await f.update(switched(f.spanish.id, { private: true }), inChat) as Refused).detail)
      .toContain('only the user sets Private on a pursuit, with their own yes');
    expect((await checkWorkUpdate(f.deps, switched(f.spanish.id, { evening: true }), memberChat) as Refused).detail)
      .toContain('tell the user they can set Ask me in the evening on the pursuit in Yours');
    expect((await f.update(switched(f.spanish.id, { evening: true }), memberChat) as Refused).ok).toBe(false);
    expect((await f.update(switched(f.spanish.id, { evening: true }), mcpUnapproved) as Refused).detail).toContain('only the user sets');
    expect(f.store.readAsset(f.spanish.id)).toEqual(f.spanish);
    // An AI app's call the owner approved, as its other writes (ruling 11).
    expect(await f.update(switched(f.spanish.id, { evening: true }), overMcp)).toMatchObject({ ok: true });
    expect(f.store.readAsset(f.spanish.id)!.field_sources['settings.evening']).toMatchObject({ kind: 'owner', ref: 'mcp:tok-1' });
  });
  it('creates a pursuit with them as the user asked, and only a pursuit, on their own yes', async () => {
    const f = harness();
    const create = creating(f);
    const made = await create({ kind: 'asset', type: 'pursuit', title: 'Lose 5 kg', evening: true, private: true }, approved) as Ok;
    expect(made).toMatchObject({ ok: true, result: { created: true, fields: ['title', 'type', 'evening', 'private'] } });
    const kept = f.store.readAsset(made.result.id as string)!;
    expect(kept.settings).toMatchObject({ evening: true, sensitive: true });
    expect(kept.field_sources['settings.sensitive']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(await create({ kind: 'asset', title: 'Bike', private: true }, approved))
      .toMatchObject({ ok: false, detail: expect.stringContaining('`private` is for a pursuit, with `type` `pursuit`') });
    expect(await create({ kind: 'asset', type: 'pursuit', title: 'Learn the cello', evening: true }, inChat))
      .toMatchObject({ ok: false, detail: expect.stringContaining('only the user sets Ask me in the evening') });
  });
});

// 2026-12-11 (D-342 §56 slice 4, decision 3; the owner: "go with your recommendation") — a best's progress changes only
// when beaten: a slower time or a lighter lift stays the day's record.
describe('2026-12-11 — the chat keeps a best only when it is beaten (D-342 §56 slice 4)', () => {
  /** The fastest 100 m: 10.5 s first, 10.2 s now, toward 9.65 s; and a deadlift from 60 kg to 80 kg toward 100 kg. */
  const bests = (f: ReturnType<typeof harness>) => {
    const sprint = f.owners({ name: 'Run 100 m in 9.65 s', class_id: PURSUIT_CLASS_ID, attributes: { target: '9.65 s', target_kind: 'best' },
      readings: { progress: { value: 10.5, unit: 's', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: sprint.id, readings: { progress: { value: 10.2, unit: 's', as_of: NOW - DAY, evidence: [] } } } as never);
    const lift = f.owners({ name: 'Deadlift 100 kg', class_id: PURSUIT_CLASS_ID, attributes: { target: '100 kg', target_kind: 'best' },
      readings: { progress: { value: 60, unit: 'kg', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: lift.id, readings: { progress: { value: 80, unit: 'kg', as_of: NOW - DAY, evidence: [] } } } as never);
    return { sprint, lift };
  };
  const progress = (id: string, value: number, unit: string, more: Record<string, unknown> = {}) =>
    ({ kind: 'asset', id, readings: { progress: { value, unit } }, ...more });

  it('refuses one that does not beat the best on file, before the owner is asked, the way the best goes', async () => {
    const f = harness(); const { sprint, lift } = bests(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    expect(await detail(progress(sprint.id, 10.4, 's'))).toBe('work.update: Run 100 m in 9.65 s\'s progress is its best, 10.2 s (lower is better), '
      + 'and 10.4 s does not beat it, so it stays. Keep that result in the day\'s record, not as its progress; the owner can correct a best on its page.');
    expect(await detail(progress(sprint.id, 10.2, 's'))).toContain('does not beat it');
    expect(await detail(progress(lift.id, 75, 'kg'))).toContain('80 kg (higher is better), and 75 kg does not beat it');
    // Beaten: it goes. In another unit of its measure, read in it: 150 lb (68 kg) does not beat 80 kg; 200 lb (91 kg) does, and
    //   then meets the reading's own rule, a progress in the unit on file.
    expect(await detail(progress(sprint.id, 10.05, 's'))).toBeUndefined();
    expect(await detail(progress(lift.id, 85, 'kg'))).toBeUndefined();
    expect(await detail(progress(lift.id, 150, 'lb'))).toContain('80 kg (higher is better), and 150 lb does not beat it');
    expect(await detail(progress(lift.id, 200, 'lb'))).toBe('work.update: `progress` is read in `kg`, not `lb`. Convert the reading, or ask the user');
    // Refused, nothing is written, even with the owner's yes.
    expect((await f.update(progress(sprint.id, 10.4, 's'), approved) as Refused).detail).toContain('does not beat it');
    expect(f.store.readAsset(sprint.id)!.readings.progress).toMatchObject({ value: 10.2, unit: 's' });
    expect(await f.update(progress(sprint.id, 10.05, 's', { attributes: { where_i_am: 'Ran 10.05 s' } }), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(sprint.id)!.readings.progress).toMatchObject({ value: 10.05, unit: 's' });
  });

  it('leaves a total, a best with no target to read its way by, and a number in another measure alone', async () => {
    const f = harness(); const { sprint } = bests(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    // A total: any number they say, as before (rulings 3 and 12).
    expect(await detail(progress(f.spanish.id, 3, 'units'))).toBeUndefined();
    const open = f.owners({ name: 'Swim faster', class_id: PURSUIT_CLASS_ID, attributes: { target_kind: 'best' },
      readings: { progress: { value: 40, unit: 's', as_of: NOW - DAY, evidence: [] } } });
    expect(await detail(progress(open.id, 45, 's'))).toBeUndefined();
    // Named a total in the same change: no longer held as a best.
    expect(await detail(progress(sprint.id, 10.4, 's', { attributes: { target_kind: 'total' } }))).toBeUndefined();
  });
});

describe('2026-12-12 — a reached target stays on file while they keep on with it (D-342 §61)', () => {
  /** A course at 20 of 20 units (named a total, as the season's), the fastest 100 m at 9.6 s toward 9.65 s (a best), and 5 of 20 books. */
  const pursuits = (f: ReturnType<typeof harness>) => {
    const course = f.owners({ name: 'Finish the Spanish course', class_id: PURSUIT_CLASS_ID, attributes: { target: '20 units', target_kind: 'total', where_i_am: 'Unit 20' },
      readings: { progress: { value: 20, unit: 'units', as_of: NOW - DAY, evidence: [] } } });
    const sprint = f.owners({ name: 'Run 100 m in 9.65 s', class_id: PURSUIT_CLASS_ID, attributes: { target: '9.65 s', target_kind: 'best' },
      readings: { progress: { value: 10.5, unit: 's', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: sprint.id, readings: { progress: { value: 9.6, unit: 's', as_of: NOW - DAY, evidence: [] } } } as never);
    const books = f.owners({ name: 'Read 20 books', class_id: PURSUIT_CLASS_ID, attributes: { target: '20 books' },
      readings: { progress: { value: 5, unit: 'books', as_of: NOW - DAY, evidence: [] } } });
    return { course, sprint, books };
  };
  const change = (id: string, attributes: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ kind: 'asset', id, attributes, ...more });

  it('refuses taking a reached target or its kind off, before the owner is asked, and writes nothing', async () => {
    const f = harness(); const { course, sprint, books } = pursuits(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    // Live: told "I'll keep going with it as it is", the close sent both off, with Where I am.
    expect(await detail(change(course.id, { target: null, target_kind: null, where_i_am: 'Beyond unit 20, keeping it up' }))).toBe('work.update: '
      + 'Finish the Spanish course\'s target, 20 units, is reached, and stays on file, reached, while they keep on with it: to keep it as it is, '
      + 'send no `target` or `target_kind`. A new target replaces it; the owner can take one off on its page.');
    expect(await detail(change(course.id, { target: null }))).toContain('is reached, and stays on file');
    // A best's kind taken off makes it a total, which reads 9.6 s against 9.65 s otherwise: refused, and so is its kind changed
    //   with the same target sent again.
    expect(await detail(change(sprint.id, { target_kind: null }))).toContain('Run 100 m in 9.65 s\'s target, 9.65 s, is reached');
    expect(await detail(change(sprint.id, { target: '9.65 s', target_kind: 'total' }))).toContain('is reached');
    // Reached by the progress the same change sends.
    expect(await detail(change(books.id, { target: null }, { readings: { progress: { value: 20, unit: 'books' } } }))).toContain('is reached');
    // Refused with the owner's yes too: nothing is written.
    expect((await f.update(change(course.id, { target: null }), approved) as Refused).detail).toContain('is reached');
    expect(f.store.readAsset(course.id)!.attributes).toMatchObject({ target: '20 units', target_kind: 'total', where_i_am: 'Unit 20' });
  });

  it('leaves keeping on as it is, a new target and a target not reached as they were', async () => {
    const f = harness(); const { course, sprint, books } = pursuits(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    expect(await detail(change(course.id, { where_i_am: 'Course finished, keeping it up' }))).toBeUndefined();
    expect(await detail(change(course.id, { target: '40 units' }))).toBeUndefined();
    expect(await detail(change(course.id, { target: '20 units', target_kind: 'total', where_i_am: 'Course finished' }))).toBeUndefined();
    expect(await detail(change(sprint.id, { target: '9.5 s', target_kind: 'best' }))).toBeUndefined();
    // Not reached: they may take it off.
    expect(await detail(change(books.id, { target: null }))).toBeUndefined();
    expect(await f.update(change(course.id, { target: '40 units', where_i_am: 'The next course' }), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(course.id)!.attributes).toMatchObject({ target: '40 units', where_i_am: 'The next course' });
  });
});

describe('2026-12-20 — a reached target takes a new date only with the new target it is for (D-342 §90)', () => {
  /** The run at 4.1 km toward 5 km by the birthday, the fastest 100 m at 9.6 s toward 9.65 s (a best), and 5 of 20 books. */
  const pursuits = (f: ReturnType<typeof harness>) => {
    const run = f.owners({ name: 'Run 5 km without stopping', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-06-19' },
      attributes: { target: '5 km', where_i_am: 'Ran 4.1 km' }, readings: { progress: { value: 4.1, unit: 'km', as_of: NOW - DAY, evidence: [] } } });
    const sprint = f.owners({ name: 'Run 100 m in 9.65 s', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-06-19' },
      attributes: { target: '9.65 s', target_kind: 'best' }, readings: { progress: { value: 10.5, unit: 's', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: sprint.id, readings: { progress: { value: 9.6, unit: 's', as_of: NOW - DAY, evidence: [] } } } as never);
    const books = f.owners({ name: 'Read 20 books', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2026-12-31' }, attributes: { target: '20 books' },
      readings: { progress: { value: 5, unit: 'books', as_of: NOW - DAY, evidence: [] } } });
    return { run, sprint, books };
  };
  /** As the year's birthday close sent it: the 5 km reached, and the date of the 10 km race the owner named next. */
  const birthday = (id: string, attributes: Record<string, unknown> = {}) => ({ kind: 'asset', id, readings: { progress: { value: 5, unit: 'km' } },
    dates: { target_on: '2028-06-10' }, attributes: { where_i_am: 'Ran the whole 5 km without stopping', ...attributes } });
  const redated = (id: string, target_on: string) => ({ kind: 'asset', id, dates: { target_on } });

  it('refuses the date alone, before the owner is asked, and writes nothing', async () => {
    const f = harness(); const { run, sprint } = pursuits(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    // Live (case 1's birthday): reached by the progress the same change sends.
    expect(await detail(birthday(run.id))).toBe('work.update: Run 5 km without stopping\'s target, 5 km, is reached, so `target_on` '
      + '2028-06-10 alone would read as 5 km by that day. A new date belongs to the target it is for: send the number the owner named '
      + 'for it as `target` with the date; if they named none, leave the date as it is and ask them.');
    // The same target sent again, in its words or in others of its measure, is not a new one.
    expect(await detail(birthday(run.id, { target: '5 km' }))).toContain('is reached, so `target_on` 2028-06-10 alone');
    expect(await detail(birthday(run.id, { target: '5000 m' }))).toContain('is reached, so `target_on` 2028-06-10 alone');
    // A best reached its way, an earlier date as a later one.
    expect(await detail(redated(sprint.id, '2027-01-30'))).toContain('Run 100 m in 9.65 s\'s target, 9.65 s, is reached, so `target_on` 2027-01-30');
    // Refused with the owner's yes too: nothing is written.
    expect((await f.update(birthday(run.id), approved) as Refused).detail).toContain('is reached, so `target_on`');
    expect(f.store.readAsset(run.id)).toMatchObject({ dates: { target_on: '2027-06-19' }, attributes: { target: '5 km', where_i_am: 'Ran 4.1 km' },
      readings: { progress: { value: 4.1, unit: 'km' } } });
    // Reached on file: the date alone, the next evening.
    f.owners({ id: run.id, readings: { progress: { value: 5, unit: 'km', as_of: NOW, evidence: [] } } } as never);
    expect(await detail(redated(run.id, '2028-06-10'))).toContain('is reached, so `target_on` 2028-06-10 alone');
  });

  it('takes a date with the new target it is for, the date on file sent again, and a date for a target not reached', async () => {
    const f = harness(); const { run, sprint, books } = pursuits(f);
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    expect(await detail(birthday(run.id, { target: '10 km' }))).toBeUndefined();
    expect(await detail(redated(sprint.id, '2027-09-18'))).toContain('is reached');
    expect(await detail({ ...redated(sprint.id, '2027-09-18'), attributes: { target: '9.5 s', target_kind: 'best' } })).toBeUndefined();
    expect(await detail({ ...birthday(run.id), dates: { target_on: '2027-06-19' } })).toBeUndefined();
    expect(await detail({ ...birthday(run.id), readings: { progress: { value: 4.5, unit: 'km' } } })).toBeUndefined();
    expect(await detail(redated(books.id, '2027-06-30'))).toBeUndefined();
    expect(await f.update(birthday(run.id, { target: '10 km' }), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(run.id)).toMatchObject({ dates: { target_on: '2028-06-10' }, attributes: { target: '10 km' },
      readings: { progress: { value: 5, unit: 'km' } } });
  });
});

describe('2026-12-24 — a long distance can be set again for a new day (D-342 §104)', () => {
  // The owner, told Recued "would count that distance as already reached and plan no training for it": "go ahead".
  it('takes the marathon again with its new day, sent with its number, and refuses the day alone', async () => {
    const f = harness();
    const run = f.owners({ name: 'Run the marathon', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-10-16' },
      attributes: { target: '42.2 km', target_kind: 'best' },
      readings: { progress: { value: 35.4, unit: 'km', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: run.id, readings: { progress: { value: 42.2, unit: 'km', as_of: NOW - DAY, evidence: [] } } } as never);
    const again = (attributes?: Record<string, unknown>) =>
      ({ kind: 'asset', id: run.id, dates: { target_on: '2028-10-21' }, ...(attributes ? { attributes } : {}) });
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    expect(await detail(again())).toContain('is reached, so `target_on` 2028-10-21 alone would read as 42.2 km by that day');
    expect(await detail(again({ target: '42.2 km' }))).toBeUndefined();
    expect(await f.update(again({ target: '42.2 km' }), approved)).toMatchObject({ ok: true });
    expect(f.store.readAsset(run.id)).toMatchObject({ dates: { target_on: '2028-10-21' }, attributes: { target: '42.2 km' },
      readings: { progress: { value: 42.2 } } });
    // A half marathon is often run whole in training: the same number again is still no new goal.
    const half = f.owners({ name: 'Run a half marathon', class_id: PURSUIT_CLASS_ID, dates: { target_on: '2027-06-12' },
      attributes: { target: '21.1 km', target_kind: 'best' },
      readings: { progress: { value: 12, unit: 'km', as_of: NOW - 40 * DAY, evidence: [] } } });
    f.owners({ id: half.id, readings: { progress: { value: 21.1, unit: 'km', as_of: NOW - DAY, evidence: [] } } } as never);
    expect(await detail({ kind: 'asset', id: half.id, dates: { target_on: '2028-06-10' }, attributes: { target: '21.1 km' } }))
      .toContain('is reached, so `target_on`');
  });
});

describe('2026-12-12 — a change keeps no time relative to today in a pursuit\'s words (D-342 §65)', () => {
  it('refuses "today" in the Where I am a change writes, with today\'s date, and leaves words already on file alone', async () => {
    const f = harness();
    const half = f.owners({ name: 'Run a half marathon', class_id: PURSUIT_CLASS_ID, attributes: { target: '2 h', target_kind: 'best', where_i_am: 'Best 2:05:00' },
      readings: { progress: { value: 125, unit: 'min', as_of: NOW - DAY, evidence: [] } } });
    const detail = async (args: Record<string, unknown>) => (await checkWorkUpdate(f.deps, args, inChat) as Refused | null)?.detail;
    // Live (slice 5's season): the close kept "Best half so far 1:58:00, today".
    expect(await detail({ kind: 'asset', id: half.id, attributes: { where_i_am: 'Best half so far 1:58:00, today' } }))
      .toMatch(/^work\.update: Type `pursuit` keeps its words for later days: write "today" in `where_i_am` as the date it means, with its year, not as "today" \(today is \w+ \d+ \w+ \d{4}\)\.$/u);
    expect(await detail({ kind: 'asset', id: half.id, title: 'Half marathon next year' })).toContain('write "next year" in its name');
    expect(await detail({ kind: 'asset', id: half.id, attributes: { where_i_am: 'Best half so far 1:58:00, on 20 December 2026' } })).toBeUndefined();
    // Words already on file are not the change's: a progress alone is not refused for them.
    f.owners({ id: half.id, attributes: { where_i_am: 'Ran 10 km today' } } as never);
    expect(await detail({ kind: 'asset', id: half.id, readings: { progress: { value: 118, unit: 'min' } } })).toBeUndefined();
  });
});

// 2026-12-16 (D-342 §84, the words' fifth; the owner: "yes go ahead") — no promise without the pause. A recorded year's
//   close, told "Work has been mad, we launch next week. No piano today.", kept the piano skipped and then told the owner
//   "we'll leave the piano until the launch is behind you": nothing held it off, and it came the next morning it was due.
describe('2026-12-16 — a close promises no pause it has not kept (D-342 §84)', () => {
  const until = () => (TIER1_TOOL_DESCRIPTORS['episode.record'].arg_schema as {
    properties: { records: { items: { properties: { until: { description: string } } } } } }).properties.records.items.properties.until.description;

  it('tells the model only `until` holds a pursuit off, and to offer the pause when the owner names an end that is no day', () => {
    // 2026-12-26 — nor for a part of it: "no running for two weeks" held off all of "Get back in shape", its walks too.
    // 2026-12-27 — nor for something else than it: "no gym until the 12th" held off "Run a half marathon".
    expect(until()).toContain('It stops every step of the pursuit until then, so send it only when they can or want to do nothing for it, or turn down the '
      + 'very thing it is about ("no running for two weeks" where the pursuit is to run a race). A no for today, to one kind of step or to a part of the '
      + 'pursuit has none, also one with an end ("not today", "I hated the drills", "no running for two weeks" where it is to get fit, "no swimming until '
      + 'May" where it is to run): the title then says what is off and until when, and the rest goes on. Only a no with `until` holds a pursuit off: '
      + 'anything else recorded of it is for that day, and it comes up again as usual, so never tell them '
      + 'you will leave it alone. When they name an end that is not a day ("not until the launch is over"), offer to pause it: ask the '
      + 'first day it may come up again.');
    // Replayed (§84's slice 2), "without it, a no or a skip is for that day" put `until` on a skip in 2 of 6 holiday closes.
    expect(until()).not.toContain('a no or a skip');
  });
});

// 2026-12-21 (D-342 §94; the owner: "fix the holiday pause too") — a pursuit put aside until a day is a no until then. The
//   pursuits demo's case 1 kept "no walks in the park until we're back on Sunday the 8th of August" as a skip, which takes
//   no `until`, and told the owner nothing would be suggested until then; the walk came the next Saturday, on the holiday.
describe('2026-12-21 — a pursuit put aside until a day is a no with `until` (D-342 §94)', () => {
  const outcome = () => (TIER1_TOOL_DESCRIPTORS['episode.record'].arg_schema as {
    properties: { records: { items: { properties: { outcome: { description: string } } } } } }).properties.records.items.properties.outcome.description;

  it('tells the model a pursuit put aside until a day is `said_no`, which takes `until`', () => {
    expect(outcome()).toBe('`skipped`: they meant to and did not. `said_no`: they turned it down, a suggestion they did not want ("no, not that", '
      + '"I hated it"), or one of their pursuits put aside until a day ("no piano until we\'re back from Portugal on the 3rd"), which takes `until`.');
  });
});

// 2026-12-23 — a task's approval said "Pursuit ids: we1:asset:…", and "Cancel a booking" its service alone, so two haircuts looked the same.
describe('2026-12-23 — an approval names a task\'s pursuits, and a booking with its time', () => {
  const at = Date.parse('2027-01-15T09:00:00Z');
  it('on the owner\'s clock, as the server holds the call', async () => {
    const { deps, store, spanish } = harness(), names = buildChatToolRegistryInputs(deps).tier1AskLabels;
    const clock = { ...(inChat as object), time_zone: 'Europe/Madrid' } as never;
    expect(await names['work.create']({ kind: 'task', title: 'Practise', pursuit_ids: [spanish.id, 'gone'] }, clock)).toEqual({ pursuit_ids: { [spanish.id]: 'Learn Spanish' } });
    expect(await names['work.create']({ kind: 'task', title: 'Practise', pursuit_ids: ['gone'] }, clock)).toBeUndefined();
    const haircut = store.writeBooking({ source_id: RECUED_BUILTIN_SOURCE_ID('booking'), title: 'Haircut', slot_start_at: at, slot_end_at: at + 1_800_000 }, NOW);
    const cancel = { kind: 'booking', id: haircut.id, state: 'cancelled' };
    expect(await names['work.update'](cancel, clock)).toEqual({ id: { [haircut.id]: 'Haircut, Fri 15 Jan 2027, 10:00–10:30' } });
    // An AI app over MCP sends no clock: on the server's, which it names.
    const server = Intl.DateTimeFormat().resolvedOptions().timeZone, slot = approvalEventTime({ start_at: at, end_at: at + 1_800_000 }, server);
    expect(await names['work.update'](cancel, mcpUnapproved)).toEqual({ id: { [haircut.id]: `Haircut, ${slot} (${server})` } });
    // One with no time of its own, by its service alone.
    const open = store.writeBooking({ source_id: RECUED_BUILTIN_SOURCE_ID('booking'), title: 'Consultation' }, NOW);
    expect(await names['work.update']({ ...cancel, id: open.id }, clock)).toEqual({ id: { [open.id]: 'Consultation' } });
    // Its new time, and a promise's, as the owner's clock has them.
    const from = '2027-01-15T09:00:00Z', to = '2027-01-15T10:00:00.000Z';
    expect(await names['work.update']({ kind: 'booking', id: open.id, starts_at: from, ends_at: to }, clock))
      .toEqual({ id: { [open.id]: 'Consultation' }, starts_at: { [from]: 'Fri 15 Jan 2027, 10:00' }, ends_at: { [to]: 'Fri 15 Jan 2027, 11:00' } });
    expect(await names['work.update']({ kind: 'booking', id: open.id, starts_at: from }, mcpUnapproved))
      .toEqual({ id: { [open.id]: 'Consultation' }, starts_at: { [from]: `${approvalEventTime({ start_at: at, end_at: at }, server)} (${server})` } });
    expect(await names['work.create']({ kind: 'commitment', title: 'Send the quote', promised_for_at: from }, clock)).toEqual({ promised_for_at: { [from]: 'Fri 15 Jan 2027, 10:00' } });
    // A day is contracts' to word.
    expect(await names['work.create']({ kind: 'commitment', title: 'Send the quote', promised_for_at: '2027-01-15' }, clock)).toBeUndefined();
  });
});
