/** D-342 slice 4 (§6) — the chat creates a pursuit from the owner's own words: `work.type` says what a
 *  pursuit keeps, its attributes included, and to write any time in them as the date it means
 *  (ruling 10); `work.create` of an asset of type `pursuit` makes one with its type's defaults
 *  (personal, not private, no rules) and the owner's words under the type's names; the approval
 *  calls it "Add a pursuit"; and the catalog tells a model to propose one when the user states a
 *  goal, never one they did not state.
 *
 *  ⛔ DRIVEN ON THE REAL STORE, DISPATCHERS AND TYPES, as `work-type-tier1-tool.test.ts` is. */
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PURSUIT_CLASS_ID, TIER1_TOOL_DESCRIPTORS, tier1CallTitle, type ExecutionSource } from '@recued/contracts';
import { ASSET_CREATE_OP_ID, buildChatTier1Handlers, checkWorkCreate, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { autoRegisterRecuedBuiltinSources } from '../work-entity-source-boot.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { assetTypes } from '../situations/asset-types.js';

const owner: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'user-1' };
const inChat = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner } as never;
const approved = { channel: 'internal_function_call', session_id: 'sess-1', execution_source: owner, owner_approved: true } as never;
type Ok = { ok: true; result: Record<string, unknown> };
const NOW = Date.parse('2026-11-06T18:00:00Z');

let db: Database.Database;
beforeEach(() => { db = new Database(':memory:'); });
afterEach(() => db.close());

const harness = () => {
  ensureWorkEntitySchema(db); const store = createWorkEntityStore(db); autoRegisterRecuedBuiltinSources(store);
  const resolver = createWorkEntityResolver(store);
  const dispatchers = createWorkEntityDispatchers({ store, resolver, now: () => NOW, assetTypes: assetTypes(db) });
  const deps = {
    getWorkEntityCrudDeps: () => ({ store, resolver, dispatchers }),
    getOpAdmissionGate: () => ({ isFrozenByPause: () => false, isOpGranted: (_source: ExecutionSource, op?: string) => op === ASSET_CREATE_OP_ID }),
    getAssetTypes: () => assetTypes(db),
    now: () => NOW,
  } as unknown as ChatToolHandlerDeps;
  const handlers = buildChatTier1Handlers(deps);
  return { store, deps, type: handlers['work.type']!, create: handlers['work.create']! };
};
const marathon = { kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Run a marathon',
  attributes: { horizon: 'in 2027', why: 'To prove to myself I can', where_i_am: 'Running 10 km a week' } };

describe('D-342 slice 4 — work.type says what a pursuit keeps', () => {
  it('names its target date, its progress and the attributes it keeps the user’s words under', async () => {
    const f = harness();
    const res = await f.type({ kind: 'asset', type: PURSUIT_CLASS_ID }, inChat) as Ok;
    expect(res.result).toMatchObject({ kind: 'asset', type: 'pursuit', name: 'Pursuit', dates: ['target_on'], readings: ['progress'], reminders: [],
      attributes: { horizon: expect.stringContaining('none for a habit'), why: expect.any(String), where_i_am: expect.any(String) } });
    // 2026-12-02 — and the number it works toward, in its progress's unit; 2026-12-11 (D-342 §56 slice 3), whether it is a best.
    expect(Object.keys(res.result.attributes as object)).toEqual(['horizon', 'why', 'where_i_am', 'target', 'target_kind']);
    // 2026-12-04 (the owner: "… so it is not an add-up to the sum math") — a race is its date. 2026-12-11 (the owner: "so
    //   now we have two patterns: total, best?") — a total that adds up, or a best to beat, and a time in its forms.
    const words = res.result.attributes as Record<string, string>;
    expect(words.target).toContain('a total that adds up over time ("20 units" of a course, "100 books", "30 hours"), or a best to beat '
      + '("9.65 s" for a 100 m, "100 kg" for a lift, "21.1 km" for a longest run)');
    expect(words.target).toContain('Send `target_kind` with every target. Their number so far, when they give one, is its progress (`readings.progress`');
    expect(words.target).toContain('a time in one unit, such as {"value": 125, "unit": "min"} for 2:05:00). Write a time as "9.65 s", "45 min" or "1:59:30".');
    expect(words.target).toContain('A race or an exam is reached on its day (its `target_on` date) whatever its target says');
    expect(words.target_kind).toBe('"total" for a total that adds up, "best" for a best to beat, whose progress is the best so far and changes only '
      + 'when beaten; sent with every target');
    expect(res.result.note).toContain('type "pursuit"');
    expect(res.result.note).toContain('and attributes under these names, in the user\'s words');
  });
  // 2026-12-02 — the number a pursuit works toward, in the unit of the progress it is given.
  it('keeps a target that is a number and what it counts, and refuses one in words or in another unit than its progress', async () => {
    const f = harness();
    const half = (target: string, unit = 'km') => ({ kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Run a half marathon',
      attributes: { target }, readings: { progress: { value: 12, unit } } });
    expect(await checkWorkCreate(f.deps, half('21.1 km'), inChat)).toBeNull();
    // 2026-12-11 (D-342 §56 slice 3) — a unit its progress can be read in: miles against km (was refused).
    expect(await checkWorkCreate(f.deps, half('13.1 mi'), inChat)).toBeNull();
    // A target that reads, in another measure than its progress: no example made of the one and the other's unit (live: a
    //   progress sent in "time" offered "2 time", which the chat then wrote).
    expect(((await checkWorkCreate(f.deps, half('2 h'), inChat)) as { detail: string }).detail).toBe('work.create: Type `pursuit` keeps under '
      + '`target` one number and what it counts, in a unit its progress (km) can be read in: "2 h" is not. Send the target and its progress in '
      + 'the same unit, or in units of one measure, such as minutes and hours.');
    expect(((await checkWorkCreate(f.deps, half('2 h', 'time'), inChat)) as { detail: string }).detail).not.toContain('"2 time"');
    expect(((await checkWorkCreate(f.deps, half('the half marathon distance'), inChat)) as { detail: string }).detail)
      .toContain('such as "20 units", "9.65 s" or "1:59:30", not "the half marathon distance": words with no number are not a target.');
    // With no progress, any unit.
    expect(await checkWorkCreate(f.deps, { ...marathon, attributes: { ...marathon.attributes, target: '42.2 km' } }, inChat)).toBeNull();
    const res = await f.create(half('21.1 km'), approved) as Ok;
    expect(f.store.readAsset(res.result.id as string)!.attributes.target).toBe('21.1 km');
  });
  // 2026-12-11 (D-342 §56 slice 3; the owner: "is it a raw string for a pursuit like running 100m at 9..65s, in this case
  //   even seconds matter") — a time in its forms, the amount that counts offered, and a best named as one.
  it('keeps a time as a clock or in parts, offers the amount that counts, and keeps a best named as one', async () => {
    const f = harness();
    const sprint = (target: unknown, unit = 's', more: Record<string, unknown> = {}) => ({ kind: 'asset', type: PURSUIT_CLASS_ID,
      title: 'Run 100 m in 9.65 s', attributes: { target, ...more }, readings: { progress: { value: 10.2, unit } } });
    const detail = async (args: Record<string, unknown>) => ((await checkWorkCreate(f.deps, args, inChat)) as { detail: string } | null)?.detail;
    expect(await detail(sprint('9.65 s'))).toBeUndefined();
    expect(await detail(sprint('1:59:30', 'min'))).toBeUndefined();
    expect(await detail(sprint('2h 30m', 'min'))).toBeUndefined();
    // "100 m in 9.65 s" offered "100 s"; now the time it counts.
    expect(await detail(sprint('100 m in 9.65 s'))).toBe('work.create: Type `pursuit` keeps under `target` one number and what it counts, '
      + 'in a unit its progress (s) can be read in, such as "9.65 s", not "100 m in 9.65 s".');
    // "B1" offered "21.1 units"; "1,000 units" offers nothing of its "000".
    expect(await detail(sprint('B1'))).toContain('such as "20 units", "9.65 s" or "1:59:30", not "B1".');
    expect(await detail(sprint('1,000 s'))).toContain('such as "20 units", "9.65 s" or "1:59:30", not "1,000 s".');
    // A best, named as one; a total, as none or so said; anything else refused.
    expect(await detail(sprint('9.65 s', 's', { target_kind: 'best' }))).toBeUndefined();
    expect(await detail(sprint('9.65 s', 's', { target_kind: 'total' }))).toBeUndefined();
    expect(await detail(sprint('9.65 s', 's', { target_kind: 'fastest' }))).toBe('work.create: Type `pursuit` keeps under `target_kind` "best" for '
      + 'a best to beat, or none for a total, not "fastest".');
    const res = await f.create(sprint('9.65 s', 's', { target_kind: 'best' }), approved) as Ok;
    expect(f.store.readAsset(res.result.id as string)!.attributes).toMatchObject({ target: '9.65 s', target_kind: 'best' });
  });
  // 2026-12-22 (D-342 §87; case 1's year 2, its ninth run: the close made the half with "21.1 km, without stopping" and
  //   no kind, a total, and no morning asked for more than "your usual 1.2 km") — a target done in one go is a best.
  it('refuses a target done in one go as a total, before the owner is asked, and keeps it as a best', async () => {
    const f = harness();
    const half = (target: string, more: Record<string, unknown> = {}) => ({ kind: 'asset', type: PURSUIT_CLASS_ID,
      title: 'Run a half marathon in the Phoenix Park', attributes: { target, ...more } });
    const detail = async (args: Record<string, unknown>) =>
      ((await checkWorkCreate(f.deps, args, inChat)) as { detail: string } | null)?.detail;
    expect(await detail(half('21.1 km, without stopping'))).toBe('work.create: Type `pursuit` keeps a target done in '
      + 'one go, such as "21.1 km, without stopping", as a best: it does not add up over time, and its progress is the '
      + 'best so far. Send `target_kind` "best" with it.');
    expect(await detail(half('5 km non-stop', { target_kind: 'total' })))
      .toContain('as a best: it does not add up over time');
    expect(await detail(half('21.1 km, without stopping', { target_kind: 'best' }))).toBeUndefined();
    // Any other target as before: a total, as none or so said.
    expect(await detail(half('21.1 km'))).toBeUndefined();
    expect(await detail(half('30 hours of practice'))).toBeUndefined();
    const res = await f.create(half('21.1 km, without stopping', { target_kind: 'best' }), approved) as Ok;
    expect(f.store.readAsset(res.result.id as string)!.attributes)
      .toMatchObject({ target: '21.1 km, without stopping', target_kind: 'best' });
  });
  it('asks for any time in them as the date it means, and gives a horizon by its year (ruling 10)', async () => {
    const f = harness();
    const res = await f.type({ kind: 'asset', type: PURSUIT_CLASS_ID }, inChat) as Ok;
    expect(res.result.note).toContain('Write any time in the title or attributes as the date it means, with its year, never "next year" or "this morning": '
      + 'they are read on later days.');
    expect((res.result.attributes as Record<string, string>).horizon).toBe('when, such as "2027" or "by summer 2027"; none for a habit');
    // 2026-12-12 (D-342 §58) — a date the user gave: a deadline its last day, a time with no day none ("in spring 2027" was
    //   given a day it does not name, "in June" its first).
    expect(res.result.note).toContain('Leave out a date the user did not give: a deadline ("by Christmas", "this year") is its last day; '
      + 'a time with no day ("in spring 2027", "in June") stays in `horizon` alone. Write any time');
  });
  it('names no attributes for a type that keeps none, nor for a class whose id is an object’s own key', async () => {
    const f = harness();
    const passport = await f.type({ kind: 'asset', type: 'passport' }, inChat) as Ok;
    expect(passport.result).not.toHaveProperty('attributes');
    expect(passport.result.note).not.toContain('attributes');
    expect(passport.result.note).not.toContain('the date it means');
    // 2026-12-12 (D-342 §58) — a type with no horizon keeps the plain rule: nothing tells it of a deadline or a horizon.
    expect(passport.result.note).toContain('Leave out a date the user did not give.');
    expect(passport.result.note).not.toContain('deadline');
    expect(passport.result.note).not.toContain('horizon');
    // `TYPE_ATTRIBUTES['constructor']` is Object's constructor: an owner class may take that id.
    assetTypes(db);
    db.prepare('INSERT INTO asset_class_presets(id,version,origin,value) VALUES(?,?,?,?)').run('constructor', 1, 'owner', JSON.stringify({ id: 'constructor',
      name: 'Builder', version: 1, origin: 'owner', fields: { dates: {}, readings: {}, observations: {}, settings: {} }, rules: [], audience: 'owner', retirement: 'part' }));
    expect((await f.type({ kind: 'asset', type: 'constructor' }, inChat) as Ok).result).not.toHaveProperty('attributes');
  });
});

describe('D-342 slice 4 — work.create makes a pursuit in the user’s words', () => {
  it('checks a new pursuit under contract without asking about its default or writing during the check', async () => {
    const f = harness();
    const member = { channel: 'internal_function_call', session_id: 'member-chat', execution_source: {
      channel: 'chat', actor: 'contracted_user', user_id: 'guest', contract_id: 'household', chat_session_id: 'member-chat' } } as never;
    expect(await checkWorkCreate(f.deps, marathon, member)).toBeNull();
    expect(await checkWorkCreate(f.deps, { ...marathon, how_often: 'weekly' }, member))
      .toMatchObject({ ok: false, detail: expect.stringContaining('Leave `how_often` out') });
    expect(f.store.listByKind('asset', {})).toHaveLength(0);
    const made = await f.create(marathon, member) as Ok;
    expect(made.result.how_often).toBe('weekly');
    expect(made.result.fields).not.toContain('how_often');
    expect(f.store.readAsset(made.result.id as string)?.settings).toMatchObject({ how_often: 'weekly', every_time: true });
  });

  it('keeps its type’s defaults, personal and not private with no rules, and the user’s words under its names', async () => {
    const f = harness();
    expect(await checkWorkCreate(f.deps, { ...marathon, dates: { target_on: '2027-10-01' } }, inChat)).toBeNull();
    const res = await f.create({ ...marathon, dates: { target_on: '2027-10-01' }, readings: { progress: { value: 10, unit: 'km a week' } } }, approved) as Ok;
    expect(res.ok).toBe(true);
    const pursuit = f.store.readAsset(res.result.id as string)!;
    expect(pursuit).toMatchObject({ name: 'Run a marathon', class_id: 'pursuit', status: 'active', sphere: 'personal', audience: 'owner', rules: [],
      attributes: marathon.attributes, dates: { target_on: '2027-10-01' }, readings: { progress: { value: 10, unit: 'km a week' } } });
    // Not private (ruling 9), so the daily suggestions name it.
    expect(pursuit.settings).not.toHaveProperty('sensitive');
    // The words are the owner's, through the chat they approved (D-343 ruling 16); its type's
    // settings are its type's, which only the owner changes.
    expect(pursuit.field_sources['attributes.where_i_am']).toMatchObject({ kind: 'owner', ref: 'chat:sess-1' });
    expect(pursuit.field_sources['settings.class_version']).toMatchObject({ kind: 'owner', ref: 'type:pursuit@1' });
  });
  it('is put to the owner as "Add a pursuit"; any other thing stays "Add a thing you own"', () => {
    expect(tier1CallTitle('work.create', marathon)).toBe('Add a pursuit');
    expect(tier1CallTitle('work.create', { kind: 'asset', type: 'passport', title: 'Passport' })).toBe('Add a thing you own');
    expect(tier1CallTitle('work.create', { kind: 'asset', title: 'Road bike' })).toBe('Add a thing you own');
  });
});

describe('D-342 §6 — the catalog says when to propose a pursuit', () => {
  it('proposes one when the user states a goal, never one they did not state', () => {
    const create = TIER1_TOOL_DESCRIPTORS['work.create'];
    expect(create.description).toContain('When they tell you something they want to achieve or keep up ("I want to run a marathon next year"), '
      + 'propose keeping it as a pursuit (kind `asset`, type `pursuit`), not a memory, with any time in it as the date it means ("2027", not "next year"). '
      + 'Never one they did not state.');
    expect(JSON.stringify(create.arg_schema)).toContain('or a pursuit they work toward (type `pursuit`); a type is optional.');
    expect(TIER1_TOOL_DESCRIPTORS['work.type'].description).toContain('What a type of thing the user owns or works toward keeps (a passport, a car, a pursuit)');
  });
});

describe('2026-12-12 — a pursuit\'s words keep no time relative to today (D-342 §65)', () => {
  const refused = async (f: ReturnType<typeof harness>, args: Record<string, unknown>) =>
    ((await checkWorkCreate(f.deps, args, inChat)) as { detail: string } | null)?.detail;

  it('refuses a time relative to today in a pursuit\'s name, horizon, why or where I am, with today\'s date; another type as it is', async () => {
    const f = harness();
    const pursuit = (more: Record<string, unknown>) => ({ kind: 'asset', type: PURSUIT_CLASS_ID, title: 'Read 12 books', ...more });
    expect(await refused(f, pursuit({ title: 'Read 12 books this year' }))).toBe('work.create: Type `pursuit` keeps its words for later days: '
      + 'write "this year" in its name as the date it means, with its year, not as "this year" (today is Friday 6 November 2026).');
    expect(await refused(f, pursuit({ attributes: { where_i_am: 'Finished my third one today' } }))).toContain('write "today" in `where_i_am`');
    expect(await refused(f, pursuit({ attributes: { horizon: 'next year' } }))).toContain('write "next year" in `horizon`');
    expect(await refused(f, pursuit({ attributes: { why: 'To read more this month' } }))).toContain('write "this month" in `why`');
    // Written as the dates they mean, nothing is said; words like "next level" or "every morning" are no time relative to today.
    expect(await refused(f, pursuit({ title: 'Read 12 books in 2026', attributes: { horizon: '2026', where_i_am: 'Three read by 6 November 2026' } }))).toBeUndefined();
    expect(await refused(f, pursuit({ attributes: { where_i_am: 'Started the next level', why: 'To read every morning' } }))).toBeUndefined();
    // Not a pursuit: nothing said of its words (a passport is refused for its holder alone).
    expect(await refused(f, { kind: 'asset', type: 'passport', title: 'Renew my passport this year' })).not.toContain('later days');
  });
});
