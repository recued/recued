/** A goal's world for its tests: the real service over the real store, with what a server around it would say told here. */
import Database from 'better-sqlite3';
import { afterEach } from 'vitest';

import {
  goalCallAsks, goalTurnSource, isGoalOnlyTool, isMailSendClaimDelivered, tier1CallTitle,
  type ExecutionSource, type Goal, type GoalDraft, type GoalModelIssue, type GoalPackChoice, type GoalUses, type GoalWorkStanding,
  type MailSendClaimStatus, type PromptModelOptions,
} from '@recued/contracts';

import type { MailSendInput } from '../../collections/mail/mail-collection.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { createGoalAutomations } from '../goal-automations.js';
import type { GoalCameBack, GoalMail, GoalReceivedEmail, GoalStoredEmail } from '../goal-email.js';
import { goalOwnKey, type GoalAutomationNow, type GoalWaitNow } from '../goal-facts.js';
import type { GoalWaitOutcome } from '../goal-look.js';
import { createGoalMailNumbers } from '../goal-mail-number.js';
import type { GoalNumberRead } from '../goal-number.js';
import { createGoalService, type GoalServiceDeps } from '../goal-service.js';
import { createGoalStore } from '../goal-store.js';
import { createGoalSuggestions } from '../goal-suggest.js';
import { createGoalTools, type GoalRead } from '../goal-tools.js';
import type { GoalTurn, GoalTurnEnd, GoalWeb } from '../goal-work.js';
import { ownedAutomations } from './owned-automations.js';

export const TZ = 'Europe/Madrid';
export const at = (day: string, time = '09:00'): number => Date.parse(`${day}T${time}:00+01:00`);
export const DRAFT: GoalDraft = {
  words: 'Everything clients owe us, paid by 31 January',
  number: { kind: 'recipe', recipe_id: 'total-owed-by-date', measure: 'Still owed', config: { currency: 'EUR' } },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31',
  automations: [{ ref: { kind: 'dish', dish_id: 'dsh_remind' }, counts: { kind: 'all' } }],
};
export const OWN: GoalDraft = { ...DRAFT, words: 'Sign ten clients', number: { kind: 'owner', question: 'How many have signed?', answer: 'number', ask_on: [1] },
  target: { value: 10, way: 'up' }, automations: [] };
/** The same, and Recued works on it: it reads the mail and the Invoice Book by itself. */
export const WORKS: GoalDraft = { ...DRAFT, work: { uses: { kinds: ['mail'], packs: ['recued-core.invoice-book'] }, quota: { turns: 10, past: 'ask' } } };
export const YES_NO: GoalDraft = { ...OWN, words: 'A publisher says yes', number: { kind: 'owner', question: 'Has a publisher said yes?', answer: 'yes_no', ask_on: [1] },
  target: { value: 1, way: 'up' } };

const files = new Set<Database.Database>(); const services = new Set<ReturnType<typeof createGoalService>>();
// A look or a turn may still be on its way as a test ends: nothing starts after this.
afterEach(() => { for (const service of services) void service.dispose(); services.clear(); for (const file of files) file.close(); files.clear(); });

/** What a goal's turn got back from a call: what it returned, the run its owner is asked about, or why it was refused. */
export interface Called { readonly result?: Record<string, unknown>; readonly asked?: string; readonly refused?: string }
/** A turn that does what a test says, by the calls a model would make. */
export type Turned = (turn: GoalTurn, call: (tool: string, args?: Record<string, unknown>) => Promise<Called>) => Promise<GoalTurnEnd | void> | GoalTurnEnd | void;

/** The owner's mailbox: `me@studio.example`, the emails in it, and what left it. As the real one, it claims an id before
 *  it sends and refuses it the second time. */
const mailbox = () => {
  const claims = new Map<string, MailSendClaimStatus>();
  const box = {
    boxes: [{ slug: 'work', address: 'me@studio.example', sends: true }], emails: {} as Record<string, GoalStoredEmail>, newest: {} as Record<string, GoalReceivedEmail>,
    /** What came back, by whom the email went to. */
    back: {} as Record<string, GoalCameBack>, sent: [] as MailSendInput[],
    /** Since when nobody answered the last email to an address. */
    silent: {} as Record<string, number>,
    unsure: [] as string[], breaks: undefined as { readonly after: MailSendClaimStatus | null; readonly message: string } | undefined, claims,
  };
  const mail: GoalMail = {
    mailboxes: () => box.boxes, email: ({ slug, record_id }) => box.emails[`${slug}/${record_id}`], newestFrom: (address) => box.newest[address],
    // Only of an email that was sent: the mailbox knows it by its claim.
    silentSince: ({ to }) => box.silent[to],
    cameBack: ({ to, reconciliation_id }) => (claims.get(reconciliation_id) === 'sent' ? box.back[to] : undefined), nameOf: () => undefined,
    answers: ({ to, reconciliation_id }, { slug, record_id }) => claims.get(reconciliation_id) === 'sent' && box.back[to]?.slug === slug && box.back[to]?.record_id === record_id,
    send: async (_slug, input) => {
      const id = input.reconciliation_id!; const before = claims.get(id);
      const sent = { source_id: 's', message_id: 'm', sent_at: 0, _id: null, _collection: 'data.mail' as const };
      if (before !== undefined && isMailSendClaimDelivered(before)) return { ...sent, already_sent: true };
      if (box.breaks !== undefined) { if (box.breaks.after !== null) claims.set(id, box.breaks.after); throw new Error(box.breaks.message); }
      claims.set(id, 'sent'); box.sent.push(input);
      return sent;
    },
    claim: (id) => claims.get(id) ?? null, unsure: async (id) => { box.unsure.push(id); },
  };
  return { box, mail };
};

/** `file`: another server's database, for one that starts again on it. */
export const world = (over: Partial<GoalServiceDeps> = {}, file: Database.Database = new Database(':memory:')) => {
  files.add(file);
  const store = createGoalStore(file, createPreapprovalCodec(() => new Uint8Array(32).fill(3), 'Unlock Recued to see your goals.'));
  const state = {
    now: at('2027-01-01', '08:00'), read: { state: 'read', value: 3_000, unit: 'EUR', by: 'recipe' } as GoalNumberRead,
    reads: [] as string[], unlocked: true, runs: true, quiet: false, problem: undefined as string | undefined,
    /** The setting of its number that says from which day it counts. */
    first_day: undefined as string | undefined,
    automations: { 'dish:dsh_remind': { name: 'Remind clients', on: true, stuck: [], waiting: [] } } as Record<string, Omit<GoalAutomationNow, 'key'>>,
    outcomes: {} as Record<string, GoalWaitOutcome>, asked: [] as { readonly id: string; readonly ask_id: string }[], told: [] as string[], questions: [] as string[], closed: 0, changed: 0, log: [] as string[],
    onRead: undefined as (() => Promise<void> | void) | undefined,
    /** How often the records its number is read from had changed; none, for one read from a connected app. */
    records: {} as Record<string, number>,
    // Its own work (slice 3).
    turn: undefined as Turned | undefined, turns: [] as GoalTurn[], stopped: [] as string[], issue: undefined as GoalModelIssue | undefined, ai_paused: false,
    goOn: [] as string[], own: [] as GoalWaitNow[], tasks: {} as Record<string, 'open' | 'done' | 'gone'>, withdrawn: [] as string[], forgot: [] as string[],
    /** What its owner is doing as something is taken back: `raced`, answering it; `theirs`, a task they had changed. */
    back: 'withdrawn' as 'withdrawn' | 'raced' | 'theirs', taken: [] as string[],
    packs: [{ pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' }] as GoalPackChoice[],
    models: { default_source: 'automatic', slot_1: { model: 'model-1', provider: 'A provider', status: 'ready' }, free_pool: [], account_pool: [] } as PromptModelOptions,
    /** The recipes proven to only read, by the pack each came with. */
    recipes: { 'recued-core.invoice-book': ['recued-core/list-what-clients-owe'] } as Record<string, string[]>,
    /** The recipes it read with. */
    ran: [] as string[],
    /** What a question for the web is looked up with here. */
    web: undefined as GoalWeb | undefined,
    /** The results its turn's model has in front of it when it writes the message with its next call. */
    seen: [] as GoalRead[],
    /** The names Recued masks for it. */
    masked: [] as string[],
    /** Each turn of its own reads something its owner let it read before what `turn` does. */
    looks_first: true,
    /** What its owner read of each thing it asked, a row at a time. */
    shown: [] as Record<string, string>[],
    list: [] as { readonly title: string; readonly body: string; readonly key: string; readonly due_at?: number }[], runs_held: 0,
    /** What the last runs of each scheduled prompt answered, the newest first. */
    answers: {} as Record<string, { readonly id: string; readonly at: number; readonly text: string }[]>,
    /** Those whose runs cannot be listed: gone, or its Chat is away. */
    unread: new Set<string>(),
  };
  const reads = async ({ packs }: GoalUses): Promise<string[]> => packs.flatMap((pack) => state.recipes[pack] ?? []);
  const web = async (): Promise<GoalWeb | undefined> => state.web;
  const { box, mail } = mailbox();
  const owned = ownedAutomations(() => file, () => state.now);
  const automations = createGoalAutomations({ ...owned.reads, facts: owned.facts, timeZone: () => TZ });
  const held = new Map<string, { readonly source: ExecutionSource; readonly tool: string; readonly args: Record<string, unknown> }>();
  const deps: GoalServiceDeps = {
    store, promptAnswers: async (schedule_id) => {
      if (state.unread.has(schedule_id)) throw new Error('Scheduled prompt not found.');
      const all = state.answers[schedule_id] ?? [];
      return { last: all.slice(0, 10).map(({ id, ...answer }) => ({ id, read: async () => answer })), more: all.length > 10, chat_session_id: `chat_${schedule_id}` };
    },
     cameBack: mail.cameBack, answers: mail.answers, switchOff: (ref) => suggestions.switchOff(ref),
    facts: {
      choices: async () => Object.entries(state.automations).map(([key, one]) => ({
        ref: key.startsWith('prompt:') ? { kind: 'prompt', schedule_id: key.slice('prompt:'.length) } : { kind: 'dish', dish_id: key.slice('dish:'.length) }, name: one.name ?? '', on: one.on })),
      now: async () => ({ of: async (link) => {
        const key = link.ref.kind === 'dish' ? `dish:${link.ref.dish_id}` : `prompt:${link.ref.schedule_id}`;
        return { key, ...state.automations[key] ?? { on: false, stuck: [], waiting: [] } };
      }, own: () => state.own }),
      outcomes: async (gone) => { state.asked.push(...gone); return Object.fromEntries(gone.map(({ id }) => [id, state.outcomes[id] ?? { outcome: 'unknown' }])); },
    },
    numbers: {
      list: async () => [], problem: async () => state.problem, firstDay: () => state.first_day,
      read: async (input) => { state.reads.push(`${input.target_on} ${JSON.stringify(input.config)}`); await state.onRead?.(); return state.read; },
      records: () => ({ ...state.records }),
    },
    // No kind of email here: a test of goals that count them brings its own (`goal-inbox.ts`).
    mail: createGoalMailNumbers({ facts: () => undefined, mailboxes: () => [], timeZone: () => TZ, now: () => state.now }),
    timeZone: () => TZ, unlocked: () => state.unlocked, mayRun: () => state.runs, quiet: () => state.quiet,
    tell: async (_goal_id, message) => { state.told.push(`${message.title} — ${message.text}`); },
    question: {
      ask: async (goal) => { if (state.questions.length === 0) state.questions.push(goal.goal_id); },
      close: async () => { if (state.questions.length > 0) { state.questions = []; state.closed += 1; } },
    },
    work: {
      reads, web, silentSince: mail.silentSince,
      runTurn: async (turn) => {
        const turn_id = `turn_${String(state.turns.length + 1)}`;
        state.turns.push(turn); turn.begun(turn_id); state.seen = [];
        if (state.looks_first && turn.source.looks_up !== true) state.seen.push({ tool_name: 'mail.search', result: { matches: [] } });
        return await state.turn?.(turn, callOf(turn, turn_id)) ?? { kind: 'answered' };
      },
      stopTurn: async (_session_id, turn_id) => { state.stopped.push(turn_id); },
      modelIssue: () => state.issue, aiPaused: () => state.ai_paused,
      question: { ask: async (_goal, day) => { state.goOn.push(day); }, close: async () => { state.goOn = []; } },
      withdraw: async (act, because) => {
        if (state.back !== 'withdrawn') return 'raced';
        state.withdrawn.push(because === 'goal_over' ? act.ref : `${act.ref} ${because}`); state.own = state.own.filter((one) => one.id !== act.ref);
        return 'withdrawn';
      },
      takeTask: async (id) => { if (state.back === 'withdrawn') { state.taken.push(id); state.tasks[id] = 'gone'; } return state.back; },
    },
    tasks: (ids) => new Map(ids.map((id) => [id, state.tasks[id] ?? 'open'])), packHere: (slug) => automations.packHere(slug), packs: async () => state.packs,
    packNames: async (packs) => packs.map((pack) => state.packs.find((one) => one.pack === pack)?.name ?? pack), models: () => state.models,
    forgetChat: async (chat_session_id) => { state.forgot.push(chat_session_id); },
    changed: () => { state.changed += 1; }, now: () => state.now, soonMs: 1, log: (message) => { state.log.push(message); }, ...over,
  };
  const service: ReturnType<typeof createGoalService> = createGoalService(deps); services.add(service);
  const suggestions = createGoalSuggestions({ store, service, automations, host: owned.host, timeZone: () => TZ, now: () => state.now, ...(deps.log !== undefined ? { log: deps.log } : {}) });
  const tools = createGoalTools({ store, service, reads, web, mail, automations, suggestions, timeZone: () => TZ, now: () => state.now,
    // The owner's own list: the same task under the same key is one task.
    addTask: async (task) => { if (!state.list.some((one) => one.key === task.key)) state.list.push(task); return { id: `task:${task.key}` }; } });
  /** A call as the server takes it from a goal's turn: settled, put to the owner when it sends or changes something, else run. */
  const callOne = async (turn: GoalTurn, turn_id: string, tool: string, args: Record<string, unknown>): Promise<Called> => {
    const source = goalTurnSource(turn.source, { chat_session_id: turn.session_id, turn_id });
    const ready = await tools.prepare({ source, tool, args, seen: state.seen, masked: () => state.masked });
    if (ready?.ok === false) return { refused: ready.detail };
    const settled = ready?.args ?? args;
    if (ready?.reads === true) { state.ran.push(tool); return { result: { read: tool } }; }
    if (ready?.asks === true || (goalCallAsks(tool, 'write') && !tool.startsWith('recued_op_read'))) {
      const run_id = `run_goal_${String(state.runs_held + 1)}`;
      const asked = await tools.ask({ source, tool, args: settled, title: tier1CallTitle(tool, settled) ?? 'Change something', run_id });
      if (!asked.ok) return { refused: asked.detail };
      state.runs_held += 1; state.shown.push(Object.fromEntries((ready?.rows ?? []).map(({ label, value }) => [label, value])));
      held.set(run_id, { source, tool, args: settled });
      const wait = { id: run_id, ask_id: `ask_${run_id}`, text: 'As its approval says it', since: state.now, automation: goalOwnKey(turn.goal.goal_id) };
      state.own.push(wait); service.askRaised(wait);
      return { asked: run_id };
    }
    if (!isGoalOnlyTool(tool)) return { result: { read: tool } };
    const out = await tools.run(tool, settled, { channel: 'internal_function_call', execution_source: source, session_id: turn.session_id, turn_id });
    return out.ok ? { result: out.result as Record<string, unknown> } : { refused: out.detail ?? '' };
  };
  /** Each call is a message of its own: the next one has its answer in front of it. */
  const callOf = (turn: GoalTurn, turn_id: string) => async (tool: string, args: Record<string, unknown> = {}): Promise<Called> => {
    const out = await callOne(turn, turn_id, tool, args);
    state.seen.push({ tool_name: tool, ...(out.result !== undefined ? { result: out.result } : {}) });
    return out;
  };
  /** The owner's answer to what a goal asked. A yes runs the call it held, long after its turn, as an approval does. */
  const answer = async (run_id: string, yes: boolean, note?: string, by = service, with_tools = tools): Promise<void> => {
    const { source, tool, args } = held.get(run_id)!;
    state.own = state.own.filter((wait) => wait.id !== run_id);
    if (!yes) state.outcomes[run_id] = { outcome: 'no', ...(note !== undefined ? { note } : {}) };
    else {
      const out = await with_tools.run(tool, args, { channel: 'internal_function_call', execution_source: source, session_id: 'after', owner_approved: true });
      state.outcomes[run_id] = { outcome: 'yes', ended: out.ok ? 'done' : 'failed', ...(note !== undefined ? { note } : {}) };
      by.callEnded('goal_00001', run_id, out.ok ? { ended: 'done' } : { ended: 'failed', why: out.detail });
    }
    by.askClosed(`ask_${run_id}`);
  };
  const standing = async (goal_id = 'goal_00001'): Promise<GoalWorkStanding> => (await service.page(goal_id)).work!;
  /** Until no turn runs and none starts: a turn's end starts the next one, and an answer is looked at a moment after. */
  const settled = async (): Promise<void> => {
    let quiet = 0;
    for (let tries = 0; tries < 400 && quiet < 8; tries += 1) {
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      quiet = store.wakes(['running']).length === 0 ? quiet + 1 : 0;
    }
  };
  /** The minute's tick, with whatever turns it starts. `ahead`: how long after the last one. */
  const tick = async (ahead = 0): Promise<void> => { state.now += ahead; await service.tick(); await settled(); };
  let revision = 0;
  const set = async (draft: GoalDraft = DRAFT, goal_id = 'goal_00001'): Promise<Goal> => {
    const goal = await service.save({ goal_id, revision: null, draft }); revision = goal.revision; return goal;
  };
  const started = async (draft: GoalDraft = DRAFT, value?: number): Promise<Goal> => {
    await set(draft); const goal = await service.start('goal_00001', revision, value === undefined ? {} : { value }); revision = goal.revision; return goal;
  };
  /** Move the clock on and look, as the minute tick does once the hour is up. */
  const look = async (now: number): Promise<string[]> => {
    const before = store.trail('goal_00001', 1)[0]?.entry_id; state.now = now; await service.tick();
    const lines: string[] = [];
    for (const entry of store.trail('goal_00001', 50)) { if (entry.entry_id === before) break; lines.unshift(entry.text); }
    return lines;
  };
  return { file, store, state, service, tools, box, owned, held, answer, standing, settled, tick, set, started, look, trail: () => store.trail('goal_00001', 50).map((entry) => entry.text).reverse(),
    goal: () => store.get('goal_00001')! };
};
export const refusal = async (work: Promise<unknown>): Promise<string> => work.then(() => 'none', (error: { code?: string; message: string }) => `${error.code ?? ''}: ${error.message}`);
export const wait = (over: Partial<GoalWaitNow> = {}): GoalWaitNow =>
  ({ id: 'run_1', ask_id: 'ask_1', text: 'Send a reminder to Acme', since: at('2027-01-03'), automation: 'dish:dsh_remind', ...over });
