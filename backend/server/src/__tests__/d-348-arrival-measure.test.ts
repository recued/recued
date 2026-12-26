import { readFileSync } from 'node:fs';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { arrivalKeyOf, type ChatToolCall, type ExecutionSource, type MailFact } from '@recued/contracts';

import {
  ARRIVAL_MEASURE_RECOUNT_MS,
  ARRIVAL_MEASURE_TASK_ID,
  ARRIVAL_MEASURE_VERSION,
  ARRIVAL_SCAN_VERSION,
  arrivalCallKindOf,
  arrivalCallOf,
  arrivalHandledHowOf,
  arrivalHandledWayOf,
  arrivalLooseCallOf,
  arrivalRunOutcomeOf,
  arrivalRunStrictOf,
  arrivalStrictCallOf,
  createArrivalMeasureTask,
  emptyArrivalMeasureCounts,
  isArrivalHandlingCall,
  walkArrivalKey,
  type ArrivalHandling,
  type ArrivalMeasureDeps,
  type ArrivalMeasureFileRow,
  type ArrivalMeasureMailRow,
  type ArrivalOccasion,
} from '../arrival-measure.js';
import { arrivalFileKeyOf } from '../arrival-file-key.js';
import { mailAttachmentEmailIn } from '../collections/mail/mail-attachment-source-id.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { composeHousekeepingScheduler, composeHousekeepingStores } from '../composition/bin/wire-housekeeping-substrate.js';
import {
  clearDefaultHousekeepingRegistry,
  getHousekeepingTask,
  type HousekeepingContext,
  type HousekeepingTaskInstance,
} from '../housekeeping/registry.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { createMailFactStore } from '../storage/mail-fact-store.js';
import {
  ARRIVAL_MEASURE_STATE_KEY,
  ARRIVAL_SCAN_STATE_KEY,
  createArrivalMeasureStore,
} from '../storage/arrival-measure-store.js';

// D-348 §8 slice 0 — the dark measure, a housekeeping scan.


const databases: Database.Database[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

const at = 1_800_000_000_000;
const KEY = new Uint8Array(32).fill(9);
const picker = { display_name: 'Self', signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } } as const;

const call = (tool_name: string, args: unknown, extra: Partial<ChatToolCall> = {}): ChatToolCall =>
  ({ tool_name, tier: tool_name.includes('/') ? 2 : 1, args, status: 'ok', started_at: at, completed_at: at + 1, ...extra });
const SEND = 'recued-core/send-composed-mail';

describe('a call, as the measure keeps it', () => {
  it('is the same way (A2) for the same operation to the same recipients, whatever differs on every send', () => {
    const a = arrivalLooseCallOf({ tool_name: SEND, args: { to: 'Accountant <ACCT@firm.example>', subject: 'Fwd: one', body: 'One.',
      in_reply_to: '<1@mail.example>', reconciliation_id: 'rec_1', attachments: ['att_1'] } });
    const b = arrivalLooseCallOf({ tool_name: SEND, args: { to: ['acct@firm.example'], subject: 'Fwd: two', body: 'Two.',
      in_reply_to: '<2@mail.example>', reconciliation_id: 'rec_2', attachments: ['att_2'] } });
    expect(a).toBe(b);
    expect(arrivalLooseCallOf({ tool_name: SEND, args: { to: 'acct@firm.example', cc: 'boss@firm.example' } })).not.toBe(a);
    expect(arrivalLooseCallOf({ tool_name: SEND, args: { cc: 'acct@firm.example' } })).not.toBe(a);
    expect(arrivalLooseCallOf({ tool_name: 'recued-core/other-send', args: { to: 'acct@firm.example' } })).not.toBe(a);
    // A write's scope is part of it: a task is not a note.
    expect(arrivalLooseCallOf({ tool_name: 'work.create', args: { kind: 'task', title: 'A' } }))
      .not.toBe(arrivalLooseCallOf({ tool_name: 'work.create', args: { kind: 'note', title: 'A' } }));
  });

  it('counts path 1’s recipes by what they do: a forward sends, a task from an email is work (slice 1)', () => {
    expect(arrivalCallKindOf('recued-core/forward-mail')).toBe('mail_send');
    expect(arrivalCallKindOf('recued-core/send-composed-mail')).toBe('mail_send');
    expect(arrivalCallKindOf('recued-core/make-task-from-mail')).toBe('work');
    expect(arrivalCallKindOf('recued-core/save-mail-attachments')).toBe('other');
    // D-417 slice 2 — and the recipes a file starts, the same way.
    expect(arrivalCallKindOf('recued-core/send-file-by-mail')).toBe('mail_send');
    expect(arrivalCallKindOf('recued-core/make-task-from-file')).toBe('work');
    expect(arrivalCallKindOf('recued-core/save-file-to-folder')).toBe('other');
    // Two forwards of different emails to the same person are one handling, as two sends are.
    const forward = (record_id: string) => ({ tool_name: 'recued-core/forward-mail', args: { slug: 'work', record_id, to: ['acct@firm.example'] } });
    expect(arrivalStrictCallOf(forward('mail:1'), { slug: 'work', record_id: 'mail:1' }))
      .toBe(arrivalStrictCallOf(forward('mail:2'), { slug: 'work', record_id: 'mail:2' }));
  });

  it('reads a recipe run through recipe.run as the recipe\'s own call (slice 3, found live)', () => {
    // Live, the model forwarded one bill with "Forward an email" itself and the next with recipe.run naming it.
    const settings = (record_id: string) => ({ slug: 'work', record_id, to: ['acct@firm.example'], note: '' });
    const own = (record_id: string) => call('recued-core/forward-mail', settings(record_id));
    const viaRun = (record_id: string, recipe_id = 'recued-core/forward-mail') =>
      call('recipe.run', { recipe_id, config: settings(record_id) });
    const item = (record_id: string) => ({ slug: 'work', record_id });
    const strict = (c: ChatToolCall, record_id: string) => arrivalStrictCallOf(arrivalCallOf(c), item(record_id));
    expect(arrivalCallOf(viaRun('mail:2'))).toEqual({ tool_name: 'forward-mail', args: settings('mail:2') });
    expect(arrivalCallOf(own('mail:1'))).toEqual({ tool_name: 'forward-mail', args: settings('mail:1') });
    // The same way, whichever the model used and however it named the recipe.
    expect(strict(viaRun('mail:2'), 'mail:2')).toBe(strict(own('mail:1'), 'mail:1'));
    expect(strict(viaRun('mail:3', 'forward-mail'), 'mail:3')).toBe(strict(own('mail:1'), 'mail:1'));
    expect(arrivalLooseCallOf(arrivalCallOf(viaRun('mail:2')))).toBe(arrivalLooseCallOf(arrivalCallOf(own('mail:1'))));
    expect(arrivalCallKindOf(arrivalCallOf(viaRun('mail:2')).tool_name)).toBe('mail_send');
    // What a run ran with is the recipe and its snapshot: the model's spelling is gone there (`arrivalRunStrictOf`).
    const ran = (record_id: string) => ({ recipe_id: 'forward-mail', config_snapshot: { ...settings(record_id), cc: [] } });
    expect(arrivalRunStrictOf(ran('mail:2'), item('mail:2'))).toBe(arrivalRunStrictOf(ran('mail:1'), item('mail:1')));
    expect(arrivalRunStrictOf({ ...ran('mail:2'), recipe_id: 'recued-core/forward-mail' }, item('mail:2')))
      .toBe(arrivalRunStrictOf(ran('mail:1'), item('mail:1')));
    expect(arrivalRunStrictOf({ recipe_id: 'forward-mail', config_snapshot: { ...settings('mail:2'), to: ['boss@firm.example'] } }, item('mail:2')))
      .not.toBe(arrivalRunStrictOf(ran('mail:1'), item('mail:1')));
    expect(arrivalRunStrictOf(null, item('mail:1'))).toBeUndefined();
    expect(arrivalRunStrictOf({ recipe_id: 'forward-mail' } as never, item('mail:1'))).toBeUndefined();
    // Other settings are another way, as for the recipe's own tool.
    expect(strict(call('recipe.run', { recipe_id: 'forward-mail', config: { ...settings('mail:2'), to: ['boss@firm.example'] } }), 'mail:2'))
      .not.toBe(strict(own('mail:1'), 'mail:1'));
    // A recipe the model wrote inline is its own, and a call naming none stays what it is.
    const inline = call('recipe.run', { recipe: { steps: [] }, config: settings('mail:2') });
    expect(arrivalCallOf(inline)).toBe(inline);
    expect(arrivalCallOf(call('recipe.run', { config: {} })).tool_name).toBe('recipe.run');
    expect(arrivalCallOf(call('work.create', { title: 'A' })).tool_name).toBe('work.create');
  });

  it('puts the item aside for the settings test (§8.4), and nothing else', () => {
    const item = (record_id: string) => ({ slug: 'work', record_id });
    const task = (record_id: string, title = 'Review the renewal') =>
      ({ tool_name: 'work.create', args: { title, kind: 'task', source: `mail:work:${record_id}`, email: { slug: 'work', record_id } } });
    expect(arrivalStrictCallOf(task('subs-0001'), item('subs-0001'))).toBe(arrivalStrictCallOf(task('subs-0002'), item('subs-0002')));
    expect(arrivalStrictCallOf(task('subs-0001', 'Pay it'), item('subs-0001')))
      .not.toBe(arrivalStrictCallOf(task('subs-0002'), item('subs-0002')));
    // Without the item it is just a value.
    expect(arrivalStrictCallOf(task('subs-0001'), undefined)).not.toBe(arrivalStrictCallOf(task('subs-0002'), undefined));
    // A short id is put aside only whole: "s1" is inside many values by chance.
    expect(arrivalStrictCallOf({ tool_name: 'work.create', args: { title: 'Bus1', id: 's1' } }, item('s1')))
      .not.toBe(arrivalStrictCallOf({ tool_name: 'work.create', args: { title: 'Bus2', id: 's2' } }, item('s2')));
  });

  it('counts as handling anything but a read, and not a call that failed before it ran', () => {
    expect(isArrivalHandlingCall(call('mail.read', {}))).toBe(false);
    expect(isArrivalHandlingCall(call('work.search', {}))).toBe(false);
    expect(isArrivalHandlingCall(call('work.create', {}))).toBe(true);
    expect(isArrivalHandlingCall(call(SEND, {}))).toBe(true);
    expect(isArrivalHandlingCall(call(SEND, {}, { status: 'error' }))).toBe(false);
    expect(isArrivalHandlingCall(call(SEND, {}, { status: 'error', run_id: 'run_1' }))).toBe(true);
    // What does nothing to the email: the model's notes about its turn, its search of its tools, the host's notes
    // (slice 3: live, these came before the forward in one turn and not in the next).
    expect(isArrivalHandlingCall(call('request.dissection', { kind: 'action' }))).toBe(false);
    expect(isArrivalHandlingCall(call('outcome.report', { outcome: 'done' }))).toBe(false);
    expect(isArrivalHandlingCall(call('tools.search', { query: 'forward an email' }))).toBe(false);
    expect(isArrivalHandlingCall(call('context.page', {}))).toBe(false);
    expect(isArrivalHandlingCall(call('recipe.run', { recipe_id: 'forward-mail' }))).toBe(true);
  });

  it('reads a run as ran, refused by the owner, or not known', () => {
    expect(arrivalRunOutcomeOf({ commit_status: 'succeeded' })).toBe('ran');
    expect(arrivalRunOutcomeOf({ commit_status: 'failed', errors: [{ code: 'RECIPE_POLICY_DENIED' }] } as never)).toBe('refused');
    expect(arrivalRunOutcomeOf({ commit_status: 'failed', errors: [{ code: 'RECIPE_APPROVAL_TIMEOUT' }] } as never)).toBe('unknown');
    expect(arrivalRunOutcomeOf({ commit_status: 'failed', errors: [{ code: 'RECIPE_STEP_FAILED' }] } as never)).toBe('unknown');
    expect(arrivalRunOutcomeOf(null)).toBe('unknown');
  });
});

describe('walkArrivalKey — one key\'s facts, in the order they arrived', () => {
  const ref = (n: number) => ({ slug: 'work', record_id: `mail-${n}` });
  const handled = (loose: string, strict?: string, outcome: ArrivalHandling['outcome'] = 'clean', kind: ArrivalHandling['kind'] = 'mail_send'): ArrivalHandling =>
    ({ ts: 0, loose, ...(strict !== undefined ? { strict } : {}), kind, outcome });
  const walk = (entries: (ArrivalHandling | undefined | 'floor')[]) => {
    const counts = emptyArrivalMeasureCounts();
    const occasions: ArrivalOccasion[] = entries.map((entry, i) => ({ email: ref(i), email_at: i,
      ...(entry === 'floor' ? { floor: 'auth_failed' as const } : entry !== undefined ? { handling: entry } : {}) }));
    return { reached: walkArrivalKey(occasions, counts), counts };
  };

  it('forms a pattern at the third handling the same way, and counts what the owner did with each fact after it', () => {
    const forward = (body: string) => handled('L', body);
    const { reached, counts } = walk([forward('a'), forward('b'), forward('c'), forward('d'), undefined, 'floor', handled('other', 'x')]);
    expect(reached).toBe(true);
    // The AI wrote each body: one call, a setting that needed judgment.
    expect(counts.patterns).toMatchObject({ path1: 0, path2_one_call: 1, path2_several_calls: 0 });
    expect(counts.patterns.one_call_by_kind.mail_send).toBe(1);
    expect(counts.next.path2).toEqual({ matched: 1, differed: 1, left_alone: 1, unclear: 0, stopped_by_floor: 1 });
  });

  it('arms (path 1) only when every setting was the same each time, and holds the next to the same settings', () => {
    const { counts } = walk([handled('L', 'S'), handled('L', 'S'), handled('L', 'S'), handled('L', 'S'), handled('L', 'S2')]);
    expect(counts.patterns.path1).toBe(1);
    expect(counts.next.path1).toMatchObject({ matched: 1, differed: 1 });
  });

  it('starts again after a refusal; a fact left alone or a handling of unknown outcome breaks nothing', () => {
    expect(walk([handled('L', 'S'), handled('L', 'S'), handled('L', 'S', 'refused'), handled('L', 'S'), handled('L', 'S')]).reached).toBe(false);
    const { reached, counts } = walk([handled('L', 'S'), undefined, handled('L', 'S', 'unclear'), handled('L', 'S'), handled('L', 'S')]);
    expect(reached).toBe(true);
    expect(counts.patterns.path1).toBe(1);
  });

  it('starts again after a handling another way, and keeps several calls on path 2', () => {
    expect(walk([handled('L', 'S'), handled('L', 'S'), handled('M', 'S'), handled('L', 'S')]).reached).toBe(false);
    const several = handled('L|M', undefined, 'clean', 'several');
    const { counts } = walk([several, several, several]);
    expect(counts.patterns).toMatchObject({ path1: 0, path2_one_call: 0, path2_several_calls: 1 });
    expect(Object.values(counts.patterns.one_call_by_kind).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('hands back the last three of a pattern still on path 2 when each was one call (slice 4a)', () => {
    const liveOf = (entries: (ArrivalHandling | undefined)[]) => {
      const live: { path1?: readonly ArrivalOccasion[]; path2?: readonly ArrivalOccasion[] } = {};
      walkArrivalKey(entries.map((entry, i) => ({ email: ref(i), email_at: i, ...(entry ? { handling: entry } : {}) })),
        emptyArrivalMeasureCounts(), live);
      return { path1: live.path1?.map(o => o.email.record_id), path2: live.path2?.map(o => o.email.record_id) };
    };
    // The AI wrote each body: the last three of four, a fact left alone after them breaking nothing.
    expect(liveOf([handled('L', 'a'), handled('L', 'b'), handled('L', 'c'), handled('L', 'd'), undefined]))
      .toEqual({ path1: undefined, path2: ['mail-1', 'mail-2', 'mail-3'] });
    // Path 1's are handed back as path 1's, never as path 2's.
    expect(liveOf([handled('L', 'S'), handled('L', 'S'), handled('L', 'S')]))
      .toEqual({ path1: ['mail-0', 'mail-1', 'mail-2'], path2: undefined });
    // The last three the same settings after earlier ones that differed: path 1 now.
    expect(liveOf([handled('L', 'a'), handled('L', 'S'), handled('L', 'S'), handled('L', 'S')]).path1)
      .toEqual(['mail-1', 'mail-2', 'mail-3']);
    // Several calls are counted on path 2, not handed back: the first version takes one call (§8.8).
    const several = handled('L|M', undefined, 'clean', 'several');
    expect(liveOf([several, several, several])).toEqual({ path1: undefined, path2: undefined });
    // Broken at the end, by a refusal or a handling another way: nothing to make a draft from.
    expect(liveOf([handled('L', 'a'), handled('L', 'b'), handled('L', 'c'), handled('L', 'd', 'refused')]))
      .toEqual({ path1: undefined, path2: undefined });
    expect(liveOf([handled('L', 'a'), handled('L', 'b'), handled('L', 'c'), handled('M', 'd')]))
      .toEqual({ path1: undefined, path2: undefined });
  });

  it('places another handling beside a path-2 pattern by its way, and beside path 1 by its settings', () => {
    expect(arrivalHandledWayOf(handled('L', 'other words'), 'L')).toBe('same');
    expect(arrivalHandledHowOf(handled('L', 'other words'), 'S')).toBe('other');
    expect(arrivalHandledWayOf(handled('M', 'S'), 'L')).toBe('other');
    expect(arrivalHandledWayOf(handled('L', 'S', 'refused'), 'L')).toBe('refused');
    expect(arrivalHandledWayOf(handled('L', 'S', 'unclear'), 'L')).toBe('unclear');
  });
});

// ── The scan, over the real chat store and the real fact store ─────────────────────────────────────────────

const owner = (turn: string, session = 'app'): ExecutionSource =>
  ({ channel: 'chat', actor: 'user_self', chat_session_id: session, user_id: 'local-owner', turn_id: turn });
const scheduled = (turn: string): ExecutionSource => ({
  channel: 'schedule', actor: 'system', schedule_id: 'sch_1', cron: '0 9 * * *', chat_session_id: 'sched', turn_id: turn,
  prompt_schedule: { schedule_id: 'sch_1', occurrence_id: 'occ_1', revision: 1, due_at: at, cron: '0 9 * * *' },
} as ExecutionSource);

const fixture = () => {
  const db = new Database(':memory:'); databases.push(db); ensureChatSchema(db);
  let key: Uint8Array | null = KEY;
  const chat = createChatStore(db, () => key);
  for (const id of ['app', 'sched', 'phone']) chat.createSession({ id, now: at });
  const facts = createMailFactStore(db);
  const rows = new Map<string, ArrivalMeasureMailRow>();
  const runs = new Map<string, { commit_status: string; errors?: { code: string }[]; recipe_id?: string;
    config_snapshot?: Record<string, unknown> }>();
  let ts = at;
  // An hour after the chats, so nothing pending is old enough to be abandoned.
  let clock = at + 3_600_000;
  const turn = async (turn_id: string, calls: ChatToolCall[], source = owner(turn_id), session = 'app',
    lifecycle: 'finalized' | 'pending' = 'finalized'): Promise<void> => {
    const base = { session_id: session, turn_id, target_server: 'self' as const, picker_at_send: picker,
      model_used: { provider: 'test', model_id: 'test' }, execution_source: source };
    // Only the owner's own message is pending while the turn runs.
    await chat.appendMessage({ ...base, id: `${turn_id}-u`, role: 'user', content: 'Handle this one.', ts: ++ts,
      source_lifecycle: lifecycle } as never);
    await chat.appendMessage({ ...base, id: `${turn_id}-a`, role: 'assistant', content: 'Done.', ts: ++ts, tool_calls: calls,
      source_lifecycle: 'finalized' } as never);
  };
  const email = (record_id: string, type: MailFact['type'], variables: MailFact['variables'], email_at: number,
    hot: Record<string, unknown> = {}): void => {
    facts.insertFact({ fact_id: `mfact_${record_id}_${type}`, type, template_id: null, email: { slug: 'work', record_id }, email_at,
      position: 0, identity_keys: [], thing_id: null, variables, passes: {}, data: null, missing: [], refused: [], complete: true,
      source_hash: `h_${record_id}`, revision: 1, created_at: 1 });
    rows.set(`work\u0000${record_id}`, { hot_fields: { from: 'Billing <billing@acme.example>', sender_check: 'v1:pass', ...hot } });
  };
  // D-417 slice 0 — the files, as their collections hold them: an email's attachment unless told otherwise.
  const files = new Map<string, ArrivalMeasureFileRow>();
  const file = (record_id: string, filename: string, received_at: number, hot: Record<string, unknown> = {},
    source_id = '', slug = 'received'): string => {
    files.set(record_id, { slug, record_id, received_at, source_id,
      hot_fields: { filename, mime_type: 'application/pdf', origin: 'mail_attachment', scan_status: 'unscanned', ...hot } });
    return record_id;
  };
  const fileRows: ArrivalMeasureDeps['fileRows'] = (slug, page) => [...files.values()]
    .filter(row => row.slug === slug && row.received_at >= page.since && (page.before === undefined
      || row.received_at < page.before.received_at
      || (row.received_at === page.before.received_at && row.record_id < page.before.record_id)))
    .sort((a, b) => b.received_at - a.received_at || (a.record_id < b.record_id ? 1 : a.record_id > b.record_id ? -1 : 0))
    .slice(0, page.limit);
  // One mailbox, `work`, holding the emails above. Its ids are its provider's own, as Gmail's and Outlook's are.
  const work = { platform: 'mail', slug: 'work', get: (id: string) => rows.get(`work\u0000${id}`) ?? null,
    legacyAttachmentsAmbiguous: () => false };
  const mailboxes = { list: () => [work], get: (platform: string, slug: string) =>
    (platform === 'mail' && slug === 'work' ? work : undefined) } as unknown as Parameters<typeof mailAttachmentEmailIn>[0];
  const task = (over: Partial<ArrivalMeasureDeps> = {}): HousekeepingTaskInstance => createArrivalMeasureTask({
    db, chat: { scanOwnerTurnCalls: chat.scanOwnerTurnCalls! }, audit: { get: async id => (runs.get(id) as never) ?? null }, facts,
    mailRow: (slug, record_id) => rows.get(`${slug}\u0000${record_id}`) ?? null, knownDomains: () => [{ domain: 'acme.example', first_seen: 0, added_at: 0, kept: false }],
    fileRow: file_ref => files.get(file_ref) ?? null, fileRows, attachmentEmail: mailAttachmentEmailIn(mailboxes),
    isVaultUnlocked: () => key !== null, log: () => {}, ...over,
  });
  const ctx = { now: () => clock } as HousekeepingContext;
  const step = (t: HousekeepingTaskInstance, signal?: AbortSignal) => t.step(ctx, { kind: 'time', last_seen_at: 0 }, 60_000, signal);
  const store = createArrivalMeasureStore(db);
  return {
    db, chat, facts, rows, runs, turn, email, file, files, task, step, store, read: () => store.read(),
    later: (ms: number) => { clock += ms; }, lock: () => { key = null; }, unlock: () => { key = KEY; },
  };
};

const read = (record_id: string) => call('mail.read', { slug: 'work', record_id });
const send = (to: string, extra: Record<string, unknown>, run_id: string) => call(SEND, { to, ...extra }, { run_id });

/** The owner's story: bills forwarded to the accountant, the AI writing each (path 2); the same task made from each
 *  renewal (path 1); statements forwarded with one refused; and the turns that are no handling of one email. */
const story = async (f: ReturnType<typeof fixture>): Promise<void> => {
  for (const [i, id] of ['bill-0001', 'bill-0002', 'bill-0003', 'bill-0004'].entries()) {
    f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
    f.runs.set(`run_${id}`, { commit_status: 'succeeded' });
    await f.turn(`t_${id}`, [read(id), send('Accountant <ACCT@firm.example>', { subject: `Fwd: bill ${i}`, body: `Bill ${i}.` }, `run_${id}`)]);
  }
  f.email('bill-0005', 'bill', { issuer: 'acme power' }, 5_000);
  f.email('bill-0006', 'bill', { issuer: 'Acme Power' }, 6_000, { sender_check: 'v1:fail' });
  f.email('bill-0007', 'bill', { issuer: 'Acme Power' }, 7_000, { from: 'Billing <billing@acrne.example>' });
  for (const [i, id] of ['subs-0001', 'subs-0002', 'subs-0003', 'subs-0004'].entries()) {
    f.email(id, 'subscription', { service: 'Streamly' }, 10_000 + 1_000 * i);
    await f.turn(`t_${id}`, [read(id), call('work.create', { kind: 'task', title: 'Review the renewal', source: `mail:work:${id}` })]);
  }
  for (const [i, id] of ['stmt-0001', 'stmt-0002', 'stmt-0003', 'stmt-0004', 'stmt-0005'].entries()) {
    f.email(id, 'statement', { issuer: 'Bank X' }, 20_000 + 1_000 * i);
    f.runs.set(`run_${id}`, id === 'stmt-0003'
      ? { commit_status: 'failed', errors: [{ code: 'RECIPE_POLICY_DENIED' }] } : { commit_status: 'succeeded' });
    await f.turn(`t_${id}`, [read(id), send('me@home.example', { subject: id, body: id }, `run_${id}`)]);
  }
  f.rows.set('work\u0000none-0001', { hot_fields: { from: 'friend@pals.example', sender_check: 'v1:pass' } });
  f.runs.set('run_none', { commit_status: 'succeeded' });
  await f.turn('t_none', [read('none-0001'), send('friend@pals.example', { subject: 'Re' }, 'run_none')]);
  await f.turn('t_two', [read('bill-0001'), read('subs-0001'), send('acct@firm.example', {}, 'run_two')]);
  await f.turn('t_sched', [read('bill-0005'), send('acct@firm.example', {}, 'run_sched')], scheduled('t_sched'), 'sched');
  f.runs.set('run_again', { commit_status: 'succeeded' });
  await f.turn('t_again', [read('bill-0001'), send('boss@firm.example', { subject: 'Again' }, 'run_again')]);
};

/** What the story counts to, however it is read. */
const STORY_COUNTS = {
  // The scheduled prompt's turn is not the owner's.
  turns: { with_calls: 16, with_handling: 16, unreadable: 0 },
  handlings: { one_item: 15, no_item: 0, several_items: 1, more_turns_same_item: 1 },
  // Over the 14 emails handled: `t_again`, a later turn on bill-0001, is not a handling of its own.
  outcomes: { clean: 13, refused: 1, unclear: 0 },
  items: { no_fact: 1, no_key: 0, keyed: 13, several_keys: 0, auth_failed: 0, lookalike: 0 },
  // The statements' refusal started their count again: two after it, never three.
  keys: { handled: 3, reached_three: 2 },
  patterns: { path1: 1, path2_one_call: 1, path2_several_calls: 0, one_call_by_kind: { mail_send: 1, work: 1, calendar: 0, other: 0 } },
  next: {
    path1: { matched: 1, differed: 0, left_alone: 0, unclear: 0, stopped_by_floor: 0 },
    // The fifth bill was left alone; the sixth failed authentication; the seventh came from a lookalike domain.
    path2: { matched: 1, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 2 },
  },
  by_type: {
    bill: { handled: 4, reached_three: 1 },
    subscription: { handled: 4, reached_three: 1 },
    statement: { handled: 5, reached_three: 0 },
  },
  span_days: 0,
  // D-417 slice 0 — the story reads no file.
  files: emptyArrivalMeasureCounts().files,
};

describe('D-348 §8 slice 0 — the housekeeping scan', () => {
  it('is a core housekeeping task that can stop between pages', () => {
    expect(fixture().task().meta).toMatchObject({ id: ARRIVAL_MEASURE_TASK_ID, kind: 'core', interruptible: true });
  });

  it('counts the owner\'s handlings, the keys that reach three, and what an offer or a suggestion would have met', async () => {
    const f = fixture();
    await story(f);
    expect(await f.step(f.task())).toMatchObject({ status: 'complete' });
    expect(f.read()?.version).toBe(ARRIVAL_MEASURE_VERSION);
    expect(f.read()!.counts).toEqual(STORY_COUNTS);
  });

  it('keeps of a turn the emails it read and its calls\' hashes, never their arguments; of a count, only counts', async () => {
    const f = fixture();
    await story(f);
    await f.step(f.task());
    const stored = (f.db.prepare(`SELECT value FROM server_state WHERE key = ?`).get(ARRIVAL_MEASURE_STATE_KEY) as { value: string }).value;
    for (const leak of ['acme', 'acct', 'firm', 'bill-0', 'subs-0', 'stmt-0', 'none-0', 'streamly', 'bank', 'renewal',
      'home.example', 'pals.example', 'run_', 't_bill', 't_subs', 't_stmt', 't_none', 't_two', 'work\\u0000']) {
      expect(stored.toLowerCase(), leak).not.toContain(leak);
    }
    const turns = JSON.stringify(f.db.prepare(`SELECT * FROM arrival_measure_turns`).all()).toLowerCase();
    expect(turns).toContain('bill-0001');
    for (const leak of ['acme', 'acct', 'firm.example', 'boss', 'streamly', 'bank', 'renewal', 'home.example', 'pals.example',
      'fwd', 'handle this', 'done.']) {
      expect(turns, leak).not.toContain(leak);
    }
  });

  it('reads each row once, however its steps are cut', async () => {
    const whole = fixture();
    await story(whole);
    await whole.step(whole.task());
    const f = fixture();
    await story(f);
    // Pages of one row (the clock passes 100 ms at each look), and each step stopped after its third page.
    let clock = at + 3_600_000, pages = 0, controller = new AbortController();
    const t = f.task({ chat: { scanOwnerTurnCalls: async input => {
      const page = await f.chat.scanOwnerTurnCalls!(input);
      if (++pages % 3 === 0) controller.abort();
      return page;
    } } });
    const ctx = { now: () => (clock += 100) } as HousekeepingContext;
    let steps = 0;
    for (;;) {
      controller = new AbortController();
      const result = await t.step(ctx, { kind: 'time', last_seen_at: 0 }, Number.MAX_SAFE_INTEGER, controller.signal);
      steps++;
      if (result.status === 'complete') break;
      expect(result).toMatchObject({ status: 'yield', reason: 'budget_exhausted' });
      expect(steps).toBeLessThan(100);
    }
    expect(steps).toBeGreaterThan(3);
    expect(f.read()!.counts).toEqual(whole.read()!.counts);
    expect(f.store.listTurns()).toEqual(whole.store.listTurns());
  });

  it('holds at a turn still running, and reads it once it finishes', async () => {
    const f = fixture();
    for (const [i, id] of ['bill-0001', 'bill-0002'].entries()) {
      f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
      f.runs.set(`run_${id}`, { commit_status: 'succeeded' });
    }
    // The first turn is still running when a later one, on the phone, has finished.
    await f.turn('t_running', [read('bill-0001'), send('acct@firm.example', {}, 'run_bill-0001')], owner('t_running'), 'app', 'pending');
    await f.turn('t_phone', [read('bill-0002'), send('acct@firm.example', {}, 'run_bill-0002')], owner('t_phone', 'phone'), 'phone');
    const t = f.task();
    expect(await f.step(t)).toMatchObject({ status: 'complete' });
    expect(f.read()!.counts.turns.with_calls).toBe(0);
    expect(f.store.readScan()?.after).toBeUndefined();
    expect(await f.chat.finalizeMessageSource!({ session_id: 'app', message_id: 't_running-u', candidates: [] })).toBe(true);
    await f.step(t);
    expect(f.read()!.counts.turns.with_calls).toBe(2);
    expect(f.read()!.counts.handlings.one_item).toBe(2);
  });

  it('is held by no message left pending for over a day', async () => {
    const f = fixture();
    await f.turn('t_stuck', [read('bill-0001'), send('acct@firm.example', {}, 'run_1')], owner('t_stuck'), 'app', 'pending');
    await f.turn('t_phone', [read('bill-0002'), send('acct@firm.example', {}, 'run_2')], owner('t_phone', 'phone'), 'phone');
    f.later(2 * 86_400_000);
    await f.step(f.task());
    expect(f.read()!.counts.turns.with_calls).toBe(1);
  });

  it('counts again a day later, so a fact that came after the handling is counted', async () => {
    const f = fixture();
    const ids = ['bill-0001', 'bill-0002', 'bill-0003'];
    for (const id of ids) {
      f.rows.set(`work\u0000${id}`, { hot_fields: { from: 'Billing <billing@acme.example>', sender_check: 'v1:pass' } });
      f.runs.set(`run_${id}`, { commit_status: 'succeeded' });
      await f.turn(`t_${id}`, [read(id), send('acct@firm.example', { body: id }, `run_${id}`)]);
    }
    const t = f.task();
    await f.step(t);
    expect(f.read()!.counts.items).toMatchObject({ no_fact: 3, keyed: 0 });
    // A template made after reads them: their facts come now.
    for (const [i, id] of ids.entries()) f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
    await f.step(t);
    expect(f.read()!.counts.items.no_fact).toBe(3);
    f.later(ARRIVAL_MEASURE_RECOUNT_MS);
    await f.step(t);
    expect(f.read()!.counts.items).toMatchObject({ no_fact: 0, keyed: 3 });
    expect(f.read()!.counts.keys.reached_three).toBe(1);
  });

  it('counts a run that settles after its turn, and keeps it as found once its record is gone', async () => {
    const f = fixture();
    f.email('bill-0001', 'bill', { issuer: 'Acme Power' }, 1_000);
    await f.turn('t_1', [read('bill-0001'), send('acct@firm.example', {}, 'run_1')]);
    const t = f.task();
    await f.step(t);
    expect(f.read()!.counts.outcomes).toEqual({ clean: 0, refused: 0, unclear: 1 });
    f.runs.set('run_1', { commit_status: 'succeeded' });
    f.later(ARRIVAL_MEASURE_RECOUNT_MS);
    await f.step(t);
    expect(f.read()!.counts.outcomes).toEqual({ clean: 1, refused: 0, unclear: 0 });
    // Compacted away: the run's record is gone, and what was found of it stays.
    f.runs.delete('run_1');
    f.later(ARRIVAL_MEASURE_RECOUNT_MS);
    await f.step(t);
    expect(f.read()!.counts.outcomes).toEqual({ clean: 1, refused: 0, unclear: 0 });
  });

  it('cannot look while the vault is locked or the server is paused, and counts once it can', async () => {
    const f = fixture();
    await story(f);
    f.lock();
    expect(await f.step(f.task())).toMatchObject({ status: 'yield', reason: 'no_work' });
    expect(f.read()).toBeUndefined();
    f.unlock();
    let paused = true;
    const held = f.task({ isServerPaused: () => paused });
    expect(await f.step(held)).toMatchObject({ status: 'yield', reason: 'no_work' });
    expect(f.read()).toBeUndefined();
    paused = false;
    expect(await f.step(held)).toMatchObject({ status: 'complete' });
    expect(f.read()?.counts.keys.reached_three).toBe(2);
  });

  it('keeps the pages it read before the vault locked, and says nothing went wrong', async () => {
    const f = fixture();
    await story(f);
    const lines: string[] = [];
    let clock = at + 3_600_000;
    // Each look costs more than a page: pages of one row, and the vault locks at the first yield.
    const t = f.task({ yieldToLoop: async () => { f.lock(); }, log: line => lines.push(line) });
    const ctx = { now: () => (clock += 100) } as HousekeepingContext;
    expect(await t.step(ctx, { kind: 'time', last_seen_at: 0 }, 60_000)).toMatchObject({ status: 'yield', reason: 'no_work' });
    expect(f.read()).toBeUndefined();
    expect(f.store.countTurns()).toBe(1);
    expect(lines).toEqual([]);
    f.unlock();
    const again = f.task({ log: line => lines.push(line) });
    expect(await f.step(again)).toMatchObject({ status: 'complete' });
    expect(f.read()!.counts).toEqual(STORY_COUNTS);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\[arrival-measure\] counted: 15 handlings of one email, 2 of 3 keys reached three/);
  });

  it('counts a turn that comes after, and writes a line only when the counts move', async () => {
    const f = fixture();
    await story(f);
    const lines: string[] = [];
    const t = f.task({ log: line => lines.push(line) });
    await f.step(t);
    expect(lines).toHaveLength(1);
    // A day on it counts again, and finds the same.
    f.later(ARRIVAL_MEASURE_RECOUNT_MS);
    await f.step(t);
    expect(lines).toHaveLength(1);
    f.runs.set('run_bill-0005', { commit_status: 'succeeded' });
    await f.turn('t_bill-0005', [read('bill-0005'),
      send('Accountant <ACCT@firm.example>', { subject: 'Fwd: bill 5', body: 'Bill 5.' }, 'run_bill-0005')]);
    await f.step(t);
    expect(lines).toHaveLength(2);
    expect(f.read()!.counts.handlings.one_item).toBe(16);
    // The fifth bill, left alone before, was handled as the pattern would have.
    expect(f.read()!.counts.next.path2).toMatchObject({ matched: 2, left_alone: 0 });
  });

  it('forgets the turns of a conversation the owner deletes, and counts without them', async () => {
    const f = fixture();
    await story(f);
    const t = f.task();
    await f.step(t);
    expect(f.read()!.counts.turns.with_calls).toBe(16);
    expect(f.chat.deleteSession('app')).toBe(true);
    await f.step(t);
    expect(f.store.countTurns()).toBe(0);
    expect(f.read()!.counts.turns.with_calls).toBe(0);
  });

  it('reads again from the start when what is kept of a turn has changed', async () => {
    const f = fixture();
    await story(f);
    const afters: (string | undefined)[] = [];
    const t = f.task({ chat: { scanOwnerTurnCalls: async input => {
      afters.push(input.after?.message_id);
      return f.chat.scanOwnerTurnCalls!(input);
    } } });
    await f.step(t);
    // As an older version left it.
    const kept = f.store.readScan()!;
    f.db.prepare(`UPDATE server_state SET value = ? WHERE key = ?`).run(JSON.stringify({ ...kept, version: 0 }), ARRIVAL_SCAN_STATE_KEY);
    afters.length = 0;
    await f.step(t);
    expect(afters[0]).toBeUndefined();
    expect(f.store.readScan()?.version).toBe(ARRIVAL_SCAN_VERSION);
    expect(f.read()!.counts).toEqual(STORY_COUNTS);
  });

  it('takes one step at a time: a second, while one is reading, yields', async () => {
    const f = fixture();
    await story(f);
    let release!: () => void;
    const reading = new Promise<void>(resolve => { release = resolve; });
    const t = f.task({ chat: { scanOwnerTurnCalls: async input => { await reading; return f.chat.scanOwnerTurnCalls!(input); } } });
    const first = f.step(t);
    expect(await f.step(t)).toMatchObject({ status: 'yield', reason: 'no_work' });
    release();
    expect(await first).toMatchObject({ status: 'complete' });
    expect(f.read()!.counts).toEqual(STORY_COUNTS);
  });

  it('finds an email a provider moved where it is now', async () => {
    const f = fixture();
    for (const [i, id] of ['bill-0001', 'bill-0002', 'bill-0003'].entries()) {
      f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
      f.runs.set(`run_${id}`, { commit_status: 'succeeded' });
      await f.turn(`t_${id}`, [read(id), send('acct@firm.example', { body: id }, `run_${id}`)]);
    }
    // As the fact writer moves one (`moveEmail`): the move is recorded, then the facts follow it.
    f.facts.recordEmailMove('work', 'bill-0002', 'bill-0002-moved', at);
    expect(f.facts.rekeyEmail('work', 'bill-0002', 'bill-0002-moved')).toBe(1);
    f.rows.set('work\u0000bill-0002-moved', f.rows.get('work\u0000bill-0002')!);
    await f.step(f.task());
    expect(f.read()!.counts.items).toMatchObject({ no_fact: 0, keyed: 3 });
    expect(f.read()!.counts.keys.reached_three).toBe(1);
    // Slice 2 — the pattern keeps the email where it is now, and where the owner's turn read it: the run's settings
    // name the email as it was then.
    const [kept] = f.store.listPatterns();
    expect(kept!.handled.map(({ email, read_as, run_id }) => ({ email: email.record_id, read_as: read_as?.record_id, run_id }))).toEqual([
      { email: 'bill-0001', read_as: undefined, run_id: 'run_bill-0001' },
      { email: 'bill-0002-moved', read_as: 'bill-0002', run_id: 'run_bill-0002' },
      { email: 'bill-0003', read_as: undefined, run_id: 'run_bill-0003' },
    ]);
  });

  it('compares what each run ran with, however the model spelled its settings (slice 3, found live)', async () => {
    // Live: the first forward through the recipe's own tool, the address as a list and Cc given empty; the next two
    // through recipe.run, the address as text and Cc left out. Each run ran with the same list and Cc empty.
    const FORWARD_TOOL = 'recued-core/forward-mail';
    // And as live, the first searched its tools and each noted its request before it forwarded (no handling).
    const noted = call('request.dissection', { kind: 'action' });
    const spelled = [
      (id: string) => [call('tools.search', { query: 'forward an email' }), noted,
        call(FORWARD_TOOL, { slug: 'work', record_id: id, to: ['acct@firm.example'], cc: [], note: '' }, { run_id: `run_${id}` })],
      (id: string) => [noted, call('recipe.run', { recipe_id: FORWARD_TOOL,
        config: { slug: 'work', record_id: id, to: 'acct@firm.example', note: '' } }, { run_id: `run_${id}` })],
      (id: string) => [noted, call('recipe.run', { recipe_id: 'forward-mail',
        config: { record_id: id, slug: 'work', to: 'acct@firm.example', note: '' } }, { run_id: `run_${id}` })],
    ];
    const forwardThree = async (f: ReturnType<typeof fixture>, kept: boolean): Promise<void> => {
      for (const [i, id] of ['bill-0001', 'bill-0002', 'bill-0003'].entries()) {
        f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
        f.runs.set(`run_${id}`, kept
          ? { commit_status: 'succeeded', recipe_id: 'forward-mail',
            config_snapshot: { slug: 'work', record_id: id, to: ['acct@firm.example'], cc: [], note: '' } }
          : { commit_status: 'succeeded' });
        await f.turn(`t_${id}`, [read(id), ...spelled[i]!(id)]);
      }
      await f.step(f.task());
    };
    const f = fixture();
    await forwardThree(f, true);
    expect(f.read()!.counts.patterns).toMatchObject({ path1: 1, path2_one_call: 0 });
    expect(f.store.listPatterns().map((pattern) => pattern.handled.map((handled) => handled.email.record_id)))
      .toEqual([['bill-0001', 'bill-0002', 'bill-0003']]);
    // Without what the runs ran with, the model's spellings are all there is: the same three are not one way.
    const g = fixture();
    await forwardThree(g, false);
    expect(g.read()!.counts.patterns).toMatchObject({ path1: 0, path2_one_call: 1 });
  });

  it('keeps path 1\'s patterns for the offers (slice 2): the last three, and how the owner handled the type\'s other emails', async () => {
    const f = fixture();
    await story(f);
    await f.step(f.task());
    const subs = (record_id: string) => ({ slug: 'work', record_id });
    // The renewals made into the same task: the last three of four, the first beside them as handled the same way.
    // The bills (path 2: the AI wrote each) and the statements (a refusal broke their run) keep none.
    expect(f.store.listPatterns()).toEqual([{
      key: arrivalKeyOf({ type: 'subscription', variables: { service: 'Streamly' } }),
      type: 'subscription',
      strict: expect.any(String),
      handled: ['subs-0002', 'subs-0003', 'subs-0004'].map((id, i) => ({
        email: subs(id), email_at: 11_000 + 1_000 * i, session_id: 'app', turn_id: `t_${id}`,
      })),
      others: [{ email: subs('subs-0001'), how: 'same' }],
    }]);
    // Counted again from the start, what was kept goes with the count.
    f.store.reset(ARRIVAL_SCAN_VERSION);
    expect(f.store.listPatterns()).toEqual([]);
  });

  it('keeps path 2\'s patterns for its draft (slice 4a): the last three of one call each, with their runs', async () => {
    const f = fixture();
    await story(f);
    await f.step(f.task());
    const bill = (record_id: string) => ({ slug: 'work', record_id });
    // The bills forwarded the same way, the AI writing each subject and body: the last three of four, each with the
    // run its send made, the first beside them as handled the same way. The renewals (path 1) are not here.
    expect(f.store.listPathTwoPatterns()).toEqual([{
      path: 2,
      key: arrivalKeyOf({ type: 'bill', variables: { issuer: 'Acme Power' } }),
      type: 'bill',
      loose: expect.any(String),
      handled: ['bill-0002', 'bill-0003', 'bill-0004'].map((id, i) => ({
        email: bill(id), email_at: 2_000 + 1_000 * i, session_id: 'app', turn_id: `t_${id}`, run_id: `run_${id}`,
      })),
      others: [{ email: bill('bill-0001'), how: 'same' }],
    }]);
    // Path 1's list is path 1's alone, as slice 2's offer reads it.
    expect(f.store.listPatterns().map((pattern) => pattern.type)).toEqual(['subscription']);
    f.store.reset(ARRIVAL_SCAN_VERSION);
    expect(f.store.listPathTwoPatterns()).toEqual([]);
  });

  it('keeps no path-2 pattern of several calls: the first version takes one (§8.8)', async () => {
    const f = fixture();
    for (const [i, id] of ['bill-0001', 'bill-0002', 'bill-0003'].entries()) {
      f.email(id, 'bill', { issuer: 'Acme Power' }, 1_000 * (i + 1));
      f.runs.set(`run_${id}`, { commit_status: 'succeeded' });
      f.runs.set(`run2_${id}`, { commit_status: 'succeeded' });
      await f.turn(`t_${id}`, [read(id), send('acct@firm.example', { body: `Bill ${i}.` }, `run_${id}`),
        send('boss@firm.example', { body: `FYI ${i}.` }, `run2_${id}`)]);
    }
    await f.step(f.task());
    expect(f.read()!.counts.patterns).toMatchObject({ path1: 0, path2_one_call: 0, path2_several_calls: 1 });
    expect(f.store.listPathTwoPatterns()).toEqual([]);
    expect(f.store.listPatterns()).toEqual([]);
  });
});

describe('D-348 §8 slice 0 — the scan is a housekeeping task of the server\'s own', () => {
  afterEach(clearDefaultHousekeepingRegistry);

  // Everything but the scan is a placeholder: the point is the registration, as `d-269-due-status-composition`.
  const compose = async (db: Database.Database, arrivalMeasureTask?: HousekeepingTaskInstance): Promise<void> => {
    await composeHousekeepingScheduler({
      db, stores: composeHousekeepingStores({ db }), enrichmentProducers: new Map(),
      enrichmentStore: {}, recipeStore: {}, collectionRegistry: {}, cacheBlobs: {},
      eventBus: { emit: () => {} }, warehouseBus: { emit: () => {} }, auditLog: undefined, now: () => at,
      llmCallables: { llm: () => {}, llmWithMeta: () => {}, embed: () => {}, probeAiPath: () => {} },
      ...(arrivalMeasureTask ? { arrivalMeasureTask } : {}),
    } as never);
  };

  it('registers when the collection context built it, and not otherwise', async () => {
    const f = fixture();
    await compose(f.db);
    expect(getHousekeepingTask(ARRIVAL_MEASURE_TASK_ID)).toBeUndefined();
    clearDefaultHousekeepingRegistry();
    const t = f.task();
    await compose(f.db, t);
    expect(getHousekeepingTask(ARRIVAL_MEASURE_TASK_ID)).toBe(t);
  });

  it('is handed from the collection context to the housekeeping composer, and has no timer of its own', () => {
    const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source('../serve/start-schedulers.ts'))
      .toContain('...(collection.arrivalMeasure ? { arrivalMeasureTask: collection.arrivalMeasure } : {}),');
    expect(source('../serve/start-post-listener-runtime.ts')).not.toMatch(/arrival-?measure/i);
  });
});

describe('D-417 — the files the owner\'s turns read, counted apart from the emails', () => {
  /** A received file's reference: `file:` and 32 hex. */
  const ref = (n: number): string => `file:${n.toString(16).padStart(32, '0')}`;
  const readFile = (file_ref: string, extra: Record<string, unknown> = {}) => call('document.read', { file_ref, ...extra });
  const SAVE = 'recued-core/save-file-to-folder';
  const save = (f: ReturnType<typeof fixture>, file_id: string, run_id: string): ChatToolCall => {
    f.runs.set(run_id, { commit_status: 'succeeded', recipe_id: SAVE, config_snapshot: { file_id, folder: 'Statements' } });
    return call(SAVE, { file_id, folder: 'Statements' }, { run_id });
  };
  const counted = async (f: ReturnType<typeof fixture>, lines: string[] = []) => {
    expect(await f.step(f.task({ log: line => lines.push(line) }))).toMatchObject({ status: 'complete' });
    return f.read()!.counts;
  };

  it('counts three statements filed the same way as a pattern, of the files alone', async () => {
    const f = fixture();
    const ids = ['01', '02', '03', '04'].map((month, i) =>
      f.file(ref(i + 1), `Statement 2026-${month}.pdf`, 1_000 * (i + 1), {}, `work/mail:st${i}:2`));
    for (const id of ids.slice(0, 3)) await f.turn(`t_${id}`, [readFile(id), save(f, id, `run_${id}`)]);
    const lines: string[] = [];
    const counts = await counted(f, lines);
    expect(lines).toEqual([expect.stringMatching(
      /^\[arrival-measure\] counted: 0 handlings of one email, 0 of 0 keys reached three; 3 of one file, 1 of 1 \(\d+ ms\)$/)]);
    expect(counts.files).toEqual({
      read: { with_its_email: 0, not_arrived: 0, gone: 0 },
      handlings: { one_file: 3, more_turns_same_file: 0, for_its_email: 0 },
      outcomes: { clean: 3, refused: 0, unclear: 0 },
      items: { keyed: 3, no_key: 0, flagged: 0, program: 0, stranger_upload: 0, auth_failed: 0, lookalike: 0 },
      keys: { handled: 1, reached_three: 1 },
      // The file each run named was put aside (§8.4), so the three ran with one setting: path 1.
      patterns: { path1: 1, path2_one_call: 0, path2_several_calls: 0, one_call_by_kind: { mail_send: 0, work: 0, calendar: 0, other: 1 } },
      // The fourth statement came after, and nobody filed it: an armed trigger would have.
      next: {
        path1: { matched: 0, differed: 0, left_alone: 1, unclear: 0, stopped_by_floor: 0 },
        path2: { matched: 0, differed: 0, left_alone: 0, unclear: 0, stopped_by_floor: 0 },
      },
      by_where: { mail_attachment: { handled: 3, reached_three: 1 } },
    });
    // The emails' counts are as they were: none of these turns read an email, and none is a turn with no item.
    expect(counts.handlings).toEqual({ one_item: 0, no_item: 0, several_items: 0, more_turns_same_item: 0 });
    expect(counts.keys).toEqual({ handled: 0, reached_three: 0 });
    expect(f.store.listPatterns()).toEqual([]);
    // A turn keeps the files it read by their reference, never their names.
    const turns = JSON.stringify(f.db.prepare(`SELECT * FROM arrival_measure_turns`).all()).toLowerCase();
    expect(turns).toContain(ids[0]);
    expect(turns).not.toContain('statement');
  });

  it('slice 3 — keeps a file key still on path 1 for its offer: the three, how each other file of its place was handled', async () => {
    const f = fixture();
    f.email('mail:bill1', 'bill', { issuer: 'Acme Power' }, 1_000);
    f.rows.set('work\u0000mail:spoof', { hot_fields: { from: 'billing@acme.example', sender_check: 'v1:fail' } });
    const st = (n: number, email = `st${n}`) => f.file(ref(n), `Statement 2026-0${n}.pdf`, 1_000 * n, {}, `work/mail:${email}:2`);
    // The first by the copy its message keeps (`arrival-file-rows.ts`); the second came with mail that failed its check.
    const [one, two, three] = [st(1), st(2, 'spoof'), st(3)];
    const copy = ref(101);
    f.files.set(copy, f.files.get(one)!);
    await f.turn('t_1', [readFile(copy), save(f, copy, 'run_1')]);
    await f.turn('t_2', [readFile(two), save(f, two, 'run_2')]);
    await f.turn('t_3', [readFile(three), save(f, three, 'run_3')]);
    // Beside them: a photo filed the same way, one sent on, one the owner refused to save, and a bill read with its email
    // and one read alone, which is its email's (F2). None of these is of the key.
    const [photo, note, plan] = [f.file(ref(11), 'Photo 1.jpg', 3_100), f.file(ref(12), 'Note.txt', 3_200), f.file(ref(13), 'Plan.pdf', 3_300)];
    await f.turn('t_photo', [readFile(photo), save(f, photo, 'run_4')]);
    f.runs.set('run_5', { commit_status: 'succeeded' });
    await f.turn('t_note', [readFile(note), send('acct@firm.example', {}, 'run_5')]);
    f.runs.set('run_6', { commit_status: 'failed', errors: [{ code: 'RECIPE_POLICY_DENIED' }], recipe_id: SAVE, config_snapshot: { file_id: plan, folder: 'Statements' } });
    await f.turn('t_plan', [readFile(plan), call(SAVE, { file_id: plan, folder: 'Statements' }, { run_id: 'run_6' })]);
    const [beside, alone] = [f.file(ref(14), 'Bill.pdf', 3_400, {}, 'work/mail:bill1:2'), f.file(ref(15), 'Bill copy.pdf', 3_500, {}, 'work/mail:bill1:3')];
    await f.turn('t_beside', [call('mail.read', { slug: 'work', record_id: 'mail:bill1' }), readFile(beside), save(f, beside, 'run_7')]);
    await f.turn('t_alone', [readFile(alone), save(f, alone, 'run_8')]);
    // And a file of a connected folder, which is another place.
    const scan = f.file(watchedFileRecordId('scans', 'Scan 1.pdf'), 'Scan 1.pdf', 3_600, { origin: undefined, scan_status: undefined }, '', 'scans');
    await f.turn('t_scan', [readFile(scan), save(f, scan, 'run_9')]);
    const counts = await counted(f);
    expect(counts.files.patterns.path1).toBe(1);

    const [pattern, ...more] = f.store.listFilePatterns();
    expect(more).toEqual([]);
    expect(pattern).toEqual({
      kind: 'file',
      key: arrivalFileKeyOf({ origin: 'mail_attachment' }, 'Statement 2026-01.pdf', 'application/pdf'),
      where: { origin: 'mail_attachment' },
      strict: expect.any(String),
      handled: [
        { file_ref: one, read_as: copy, received_at: 1_000, session_id: 'app', turn_id: 't_1', run_id: 'run_1' },
        { file_ref: two, received_at: 2_000, session_id: 'app', turn_id: 't_2', run_id: 'run_2', floor: 'auth_failed' },
        { file_ref: three, received_at: 3_000, session_id: 'app', turn_id: 't_3', run_id: 'run_3' },
      ],
      others: expect.any(Array),
    });
    expect(Object.fromEntries(pattern!.others.map(({ file_ref, how }) => [file_ref, how]))).toEqual({
      [photo]: 'same', [note]: 'other', [plan]: 'refused', [beside]: 'with_email', [alone]: 'with_email',
    });
    // An offer on emails, and a suggestion, never read them.
    expect(f.store.listPatterns()).toEqual([]);
    expect(f.store.listPathTwoPatterns()).toEqual([]);
    // Counted again with nothing new of the owner's, they are the same; the statement handled another way ends it.
    const four = st(4);
    f.runs.set('run_10', { commit_status: 'succeeded' });
    await f.turn('t_4', [readFile(four), send('acct@firm.example', {}, 'run_10')]);
    f.later(86_400_000);
    await counted(f);
    expect(f.store.listFilePatterns()).toEqual([]);
  });

  it('slice 3 — keeps none of a file the owner sent, and a folder\'s files apart by the folder they are in', async () => {
    const f = fixture();
    const at = (path: string, n: number) => f.file(watchedFileRecordId('docs', path), path.split('/').at(-1)!, 1_000 * n,
      { origin: undefined, scan_status: undefined, path }, '', 'docs');
    // Two scans at the folder's top and one inside it are not three of one kind; three of April to June are.
    const scans = [at('Scan 1.pdf', 1), at('Scan 2.pdf', 2), at('Receipts/Scan 3.pdf', 3)];
    const bills = [at('Bills/2026-04/Bill.pdf', 4), at('Bills/2026-05/Bill.pdf', 5), at('Bills/2026-06/Bill.pdf', 6)];
    for (const [n, id] of [...scans, ...bills].entries()) await f.turn(`t_${n}`, [readFile(id), save(f, id, `run_${n}`)]);
    // An attachment of an email the owner sent did not arrive.
    const sent = f.file(ref(1), 'Statement 2026-01.pdf', 7_000);
    f.files.set(sent, { ...f.files.get(sent)!, sent: true });
    await f.turn('t_sent', [readFile(sent), save(f, sent, 'run_sent')]);
    const counts = await counted(f);
    expect(counts.files.read.not_arrived).toBe(1);
    expect(counts.files.keys).toEqual({ handled: 3, reached_three: 1 });
    expect(f.store.listFilePatterns().map(({ where, handled }) => ({ where, files: handled.map(({ file_ref }) => file_ref) })))
      .toEqual([{ where: { folder: 'docs', inside: 'bills/#-#' }, files: bills }]);
  });

  it('reads an attachment beside its own email as that email\'s, and alone as its email\'s only when the email has a fact (F2)', async () => {
    const f = fixture();
    f.email('mail:bill1', 'bill', { issuer: 'Acme Power' }, 1_000);
    f.email('mail:bill2', 'bill', { issuer: 'Acme Power' }, 2_000);
    f.rows.set('work\u0000mail:note3', { hot_fields: { from: 'friend@pals.example', sender_check: 'v1:pass' } });
    const one = f.file(ref(1), 'Bill 2026-01.pdf', 1_000, {}, 'work/mail:bill1:2');
    const two = f.file(ref(2), 'Bill 2026-02.pdf', 2_000, {}, 'work/mail:bill2:2');
    const three = f.file(ref(3), 'Plan 3.pdf', 3_000, {}, 'work/mail:note3:2');
    await f.turn('t_with', [call('mail.read', { slug: 'work', record_id: 'mail:bill1' }), readFile(one), save(f, one, 'run_1')]);
    await f.turn('t_alone', [readFile(two), save(f, two, 'run_2')]);
    await f.turn('t_nofact', [readFile(three), save(f, three, 'run_3')]);
    const counts = await counted(f);
    // The first is the bill's handling, as it was before files were kept.
    expect(counts.handlings.one_item).toBe(1);
    expect(counts.items.keyed).toBe(1);
    expect(counts.files.read.with_its_email).toBe(1);
    // The second counts for its bill, and stays out of the emails' walk; the third's email has no fact: a file.
    expect(counts.files.handlings).toEqual({ one_file: 1, more_turns_same_file: 0, for_its_email: 1 });
    expect(counts.handlings.no_item).toBe(0);
  });

  it('reads a Gmail or Outlook attachment the same way, though its source names no mailbox (F2, F5)', async () => {
    const f = fixture();
    f.email('mail:bill1', 'bill', { issuer: 'Acme Power' }, 1_000);
    // Alone, it counts for its bill.
    const bill = f.file(ref(1), 'Bill 2026-01.pdf', 1_000, {}, 'mail:bill1:2');
    await f.turn('t_alone', [readFile(bill), save(f, bill, 'run_1')]);
    // Statements from emails with no fact, the third of them from mail that failed authentication.
    for (const [i, check] of ['pass', 'pass', 'fail'].entries()) {
      f.rows.set(`work\u0000mail:st${i}`, { hot_fields: { from: 'statements@bank.example', sender_check: `v1:${check}` } });
      const statement = f.file(ref(10 + i), `Statement 2026-0${i + 1}.pdf`, 2_000 + i, {}, `mail:st${i}:2`);
      await f.turn(`t_st${i}`, [readFile(statement), save(f, statement, `run_st${i}`)]);
    }
    const counts = await counted(f);
    expect(counts.files.handlings).toEqual({ one_file: 3, more_turns_same_file: 0, for_its_email: 1 });
    expect(counts.files.items).toMatchObject({ keyed: 3, auth_failed: 1 });
  });

  it('reads a file that did not arrive as no second item, a file gone as none, and two arrivals as handling neither (§3.1)', async () => {
    const f = fixture();
    f.email('mail:bill1', 'bill', { issuer: 'Acme Power' }, 1_000);
    f.email('mail:bill2', 'bill', { issuer: 'Acme Power' }, 2_000);
    const made = f.file(ref(1), 'Bill summary.pdf', 1_500, { origin: 'tool_output' });
    const upload = f.file(ref(2), 'My notes.pdf', 1_600, { origin: 'webclient_upload' });
    const photo = f.file(ref(3), 'Photo 1.jpg', 2_500, { origin: 'messenger_media', mime_type: 'image/jpeg' });
    await f.turn('t_made', [call('mail.read', { slug: 'work', record_id: 'mail:bill1' }), readFile(made), readFile(upload),
      send('acct@firm.example', {}, 'run_1')]);
    await f.turn('t_gone', [readFile(ref(99)), send('acct@firm.example', {}, 'run_2')]);
    await f.turn('t_two', [call('mail.read', { slug: 'work', record_id: 'mail:bill2' }), readFile(photo),
      send('acct@firm.example', {}, 'run_3')]);
    const counts = await counted(f);
    expect(counts.files.read).toEqual({ with_its_email: 0, not_arrived: 2, gone: 1 });
    expect(counts.handlings).toEqual({ one_item: 1, no_item: 1, several_items: 1, more_turns_same_item: 0 });
    expect(counts.files.handlings.one_file).toBe(0);
  });

  it('holds back what F5 names: a file a scan flagged, a program, a stranger\'s upload, mail that failed its checks', async () => {
    const f = fixture();
    f.rows.set('work\u0000mail:spoof', { hot_fields: { from: 'billing@acme.example', sender_check: 'v1:fail' } });
    f.rows.set('work\u0000mail:look', { hot_fields: { from: 'billing@acrne.example', sender_check: 'v1:pass' } });
    const bills = [1, 2, 3].map(n => f.file(ref(n), `Bill ${n}.pdf`, 1_000 * n, {}, `work/mail:b${n}:2`));
    for (const id of bills) await f.turn(`t_${id}`, [readFile(id), save(f, id, `run_${id}`)]);
    // Two more bills come, with mail that failed its sender check and from a lookalike domain: not offered on.
    f.file(ref(4), 'Bill 4.pdf', 4_000, {}, 'work/mail:spoof:2');
    f.file(ref(5), 'Bill 5.pdf', 5_000, {}, 'work/mail:look:2');
    const held = [
      f.file(ref(6), 'Scan 6.pdf', 6_000, { scan_status: 'flagged' }),
      f.file(ref(7), 'Setup 7.exe', 7_000, { mime_type: 'application/octet-stream' }),
      f.file(ref(8), 'Form 8.pdf', 8_000, { origin: 'reception_drop' }),
      f.file(ref(9), 'Notice 9.pdf', 9_000, {}, 'work/mail:spoof:3'),
    ];
    for (const id of held) await f.turn(`t_${id}`, [readFile(id), save(f, id, `run_${id}`)]);
    const counts = await counted(f);
    expect(counts.files.items).toEqual({ keyed: 7, no_key: 0, flagged: 1, program: 1, stranger_upload: 1, auth_failed: 1, lookalike: 0 });
    expect(counts.files.next.path1).toEqual({ matched: 0, differed: 0, left_alone: 0, unclear: 0, stopped_by_floor: 2 });
  });

  it('keys a watched folder\'s file by its folder, and reads a file once however many pages of it a turn read', async () => {
    const f = fixture();
    const scans = ['01', '02', '03'].map((month, i) => f.file(watchedFileRecordId('scans', `Bank/Statement 2026-${month}.pdf`),
      `Statement 2026-${month}.pdf`, 1_000 * (i + 1), { origin: undefined, scan_status: undefined }, '', 'scans'));
    for (const id of scans) {
      await f.turn(`t_${id}`, [readFile(id), readFile(id, { offset: 100, read_version: 'a'.repeat(64) }), save(f, id, `run_${id}`)]);
    }
    const counts = await counted(f);
    // A second page is the same file: nothing else was read.
    expect(counts.files.read).toEqual({ with_its_email: 0, not_arrived: 0, gone: 0 });
    expect(counts.files.handlings.one_file).toBe(3);
    expect(counts.files.keys).toEqual({ handled: 1, reached_three: 1 });
    expect(counts.files.by_where).toEqual({ folder: { handled: 3, reached_three: 1 } });
    // Never the folder's name, nor a file's, in what the count keeps.
    const kept = (f.db.prepare(`SELECT value FROM server_state WHERE key = ?`).get(ARRIVAL_MEASURE_STATE_KEY) as { value: string }).value;
    expect(kept.toLowerCase()).not.toMatch(/scans|statement|bank/);
  });

  it('counts the file a message carried, looked up by its id, also when the turn acted on it without reading it (F3)', async () => {
    const f = fixture();
    const ids = ['01', '02', '03'].map((month, i) => f.file(ref(i + 1), `Statement 2026-${month}.pdf`, 1_000 * (i + 1), {}, `work/mail:st${i}:2`));
    const lookUp = (file_id: string) => call('file.search', { file_id });
    // The first turn also read it: one file still.
    await f.turn('t_1', [lookUp(ids[0]!), readFile(ids[0]!), save(f, ids[0]!, 'run_1')]);
    await f.turn('t_2', [lookUp(ids[1]!), save(f, ids[1]!, 'run_2')]);
    await f.turn('t_3', [lookUp(ids[2]!), save(f, ids[2]!, 'run_3')]);
    // A search that found files says nothing of which the turn was about.
    await f.turn('t_search', [call('file.search', { query: 'statement', scope: 'all' }), save(f, ids[0]!, 'run_4')]);
    const counts = await counted(f);
    expect(counts.files.handlings).toEqual({ one_file: 3, more_turns_same_file: 0, for_its_email: 0 });
    expect(counts.files.keys).toEqual({ handled: 1, reached_three: 1 });
    // The file is put aside in the settings, however the turn named it: one setting each time.
    expect(counts.files.patterns.path1).toBe(1);
    expect(counts.handlings.no_item).toBe(1);
  });

  it('reads a file a connected drive holds as no file the turn read: nothing says it arrived', async () => {
    const f = fixture();
    await f.turn('t_drive', [readFile('file:remote:gdrive:abc'), save(f, 'file:remote:gdrive:abc', 'run_1')]);
    const counts = await counted(f);
    expect(counts.files.read).toEqual({ with_its_email: 0, not_arrived: 0, gone: 0 });
    expect(counts.handlings.no_item).toBe(1);
  });
});
