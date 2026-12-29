/** D-419 — goals behind the full app: the server's own service, store, methods (`goals.*`) and tools, over an SQLite file
 *  in memory. What its automations are at, what their numbers read and what a goal's own turns do is told here; the server
 *  reads the first two from where it keeps them in `backend/server/src/__tests__/d-419-goals-composed.test.ts`, and runs
 *  the turns in `d-419-goal-turns-composed.test.ts`. */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import type { Page } from '@playwright/test';
import {
  GOAL_OPENS_CONNECTIONS, RpcError, goalAutomationKey, goalTurnSource, type Goal, type GoalDraft, type GoalNumberOption, type GoalOpportunities, type GoalPackChoice, type GoalUses, type PromptModelOptions, type ServerPendingAsk,
} from '@recued/contracts';
import { makeGoalsHandlers } from '../../../../backend/server/src/goals-handler.js';
import { goalOwnKey, type GoalAutomationNow, type GoalWaitNow } from '../../../../backend/server/src/goals/goal-facts.js';
import type { GoalNumberRead } from '../../../../backend/server/src/goals/goal-number.js';
import { createGoalService } from '../../../../backend/server/src/goals/goal-service.js';
import { createGoalStore } from '../../../../backend/server/src/goals/goal-store.js';
import { createGoalTools } from '../../../../backend/server/src/goals/goal-tools.js';
import type { ClientTokenStore } from '../../../../backend/server/src/pairing/client-tokens.js';
import { createPreapprovalCodec } from '../../../../backend/server/src/storage/preapproval-codec.js';
import { webclientCaller } from './handler-fixtures.js';

/** The browser's own zone, so a day here is a day on the page. */
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const goalDay = (day: string, time = '10:00'): number => new Date(`${day}T${time}:00`).getTime();

export const REMIND = 'dsh_remind_clients';
export const BRIEF = 'dsh_daily_brief';
const owed: GoalNumberOption = {
  recipe_id: 'total-owed-by-date', name: 'What clients owe by a day', measure: 'Still owed', takes_date: true,
  settings: [{ key: 'currency', label: 'Currency', type: 'text', required: true, default: 'EUR' },
    { key: 'overdue_only', label: 'Only what is overdue', type: 'boolean', default: false }],
  uses: { kinds: [], packs: ['recued-core.invoice-book'] },
};
const PACKS: GoalPackChoice[] = [{ pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' },
  { pack: 'recued-core.hubspot', name: 'HubSpot', kind: 'app', pick_account: true }];
export const OWED_GOAL: GoalDraft = {
  words: 'Everything clients owe us, paid by 31 January',
  number: { kind: 'recipe', recipe_id: owed.recipe_id, measure: owed.measure, config: { currency: 'EUR', overdue_only: false } },
  target: { value: 0, way: 'down' }, target_on: '2027-01-31',
  automations: [{ ref: { kind: 'dish', dish_id: REMIND }, counts: { kind: 'all' }, why: 'It asks for what is late.' }],
};
export const SIGNED_GOAL: GoalDraft = {
  words: 'Ten clients on the new plan', number: { kind: 'owner', question: 'How many have signed so far?', answer: 'number', ask_on: [1] },
  target: { value: 10, way: 'up' }, target_on: '2027-03-31', automations: [],
};

/** A reminder held for the owner's yes, as the server lists it: it says which goal it serves. */
export const heldReminder = (ask_id: string, client: string, at: number, goal?: Goal): ServerPendingAsk => ({
  ask_id, title: `Send ${client} a reminder?`, text: `“Remind clients” wants to email ${client} about an invoice that is late.`,
  options: [{ id: 'approve', label: 'Approve' }, { id: 'deny', label: 'Deny' }], created_at: at,
  ...(goal === undefined ? {} : { goals: [{ goal_id: goal.goal_id, words: goal.words }] }),
} as ServerPendingAsk);

export interface GoalsFixture {
  readonly state: {
    now: number;
    read: GoalNumberRead;
    asks: ServerPendingAsk[];
    automations: Record<string, Omit<GoalAutomationNow, 'key'>>;
    models: PromptModelOptions;
    /** What a goal's next turns do, by the calls a model would make, and what they say; none ends at once. `looks_up`: it
     *  looks up what the goal asked the web. */
    turn: ((call: (tool: string, args: Record<string, unknown>) => Promise<unknown>, looks_up: boolean) => Promise<string | void>) | undefined;
    /** A web search pack is here, with its key. */
    web: boolean;
    /** The tasks on the owner's list. */
    tasks: string[];
  };
  readonly calls: { readonly method: string; readonly args: Record<string, unknown> }[];
  readonly service: ReturnType<typeof createGoalService>;
  /** Set a goal and start it on `day`; its number then as `state.read` has it. */
  start(draft: GoalDraft, day: number, value?: number): Promise<Goal>;
  /** It is over, and its suggestions had switched its automations on. */
  over(goal: Goal): Promise<void>;
  /** The server's look at `at`, with the number read as `value` that day. */
  look(at: number, value?: number): Promise<void>;
  /** The page's clock and the server's, from now on. */
  at(now: number): Promise<void>;
  /** An approval was raised or closed: the list and a goal's own waits change together, and every page is told. */
  raise(asks: readonly ServerPendingAsk[], automation?: string): Promise<void>;
  /** The same for one the goal's own work asked. */
  raiseOwn(goal_id: string, ask: ServerPendingAsk): Promise<void>;
  close(ask_id: string): Promise<void>;
}

/** What it reads its packs with. */
const READS = 'recued-core/list-what-clients-owe';

export const setupGoals = async (page: Page, now: number, work?: {
  opportunities: GoalOpportunities;
  numbers?: GoalNumberOption[];
}): Promise<GoalsFixture> => {
  const db = new Database(':memory:');
  const key = randomBytes(32);
  const state: GoalsFixture['state'] = {
    now, read: { state: 'read', value: 3_000, unit: 'EUR', by: 'recipe' }, asks: [],
    automations: { [`dish:${REMIND}`]: { name: 'Remind clients', on: true, stuck: [], waiting: [] }, [`dish:${BRIEF}`]: { name: 'Morning digest', on: false, stuck: [], waiting: [] } },
    models: { default_source: 'automatic', slot_1: { model: 'model-1', provider: 'A provider', status: 'ready' }, free_pool: [], account_pool: [] },
    turn: undefined, web: false, tasks: [],
  };
  const web = async () => (state.web ? { packs: ['recued-core.exa'], reads: ['recued-core/read-web-address'] } : undefined);
  const reads = async ({ packs }: GoalUses): Promise<string[]> => (packs.length > 0 ? [READS] : []);
  let own: GoalWaitNow[] = []; let turns = 0;
  const calls: GoalsFixture['calls'] = [];
  let live = false; let cursor = 100;
  const tell = async (event: Record<string, unknown>): Promise<void> => {
    if (!live) return;
    await page.evaluate((sent) => (window as unknown as { __app: { fireMessage(message: unknown): void } }).__app.fireMessage({ type: 'server_event', event: sent }),
      { ...event, cursor: ++cursor });
  };
  const store = createGoalStore(db, createPreapprovalCodec(() => key, 'Unlock Recued to see your goals.'));
  const service: ReturnType<typeof createGoalService> = createGoalService({
    store,
    facts: {
      choices: async () => Object.entries(state.automations).map(([one, { name, on }]) => ({ ref: { kind: 'dish', dish_id: one.slice('dish:'.length) }, name: name ?? '', on,
        ...(one === `dish:${REMIND}` ? { uses: { kinds: ['mail' as const], packs: ['recued-core.invoice-book'] } } : {}) })),
      now: async () => ({ of: async (link) => {
        const one = link.ref.kind === 'dish' ? `dish:${link.ref.dish_id}` : `prompt:${link.ref.schedule_id}`;
        return { key: one, ...state.automations[one] ?? { on: false, stuck: [], waiting: [] } };
      }, own: (goal_id) => own.filter((wait) => wait.automation === goalOwnKey(goal_id)) }),
      outcomes: async (gone) => Object.fromEntries(gone.map(({ id }) => [id, { outcome: 'yes' as const }])),
    },
    numbers: { list: async () => [owed, ...(work?.numbers ?? [])], problem: async () => undefined, read: async () => state.read, records: () => ({}) },
    timeZone: () => TIME_ZONE, unlocked: () => true, mayRun: () => true, quiet: () => false,
    cameBack: () => undefined, answers: () => false, switchOff: async (ref) => { const one = goalAutomationKey(ref); state.automations[one] = { ...state.automations[one]!, on: false }; },
    tell: async () => {}, question: { ask: async () => {}, close: async () => {} },
    work: {
      reads, web, stopTurn: async () => {}, modelIssue: () => undefined, silentSince: () => undefined, aiPaused: () => false, question: { ask: async () => {}, close: async () => {} },
      withdraw: async () => 'withdrawn', takeTask: async () => 'withdrawn',
      runTurn: async (turn) => {
        const turn_id = `turn_${String(++turns)}`; turn.begun(turn_id);
        const source = goalTurnSource(turn.source, { chat_session_id: turn.session_id, turn_id });
        // A goal's first turn is not over before its AI has seen something its owner let it read.
        const seen = turn.source.looks_up === true ? [] : ['mail.search', 'calendar.search', READS].map((tool_name) => ({ tool_name, result: {} }));
        for (const { tool_name: tool } of seen) await tools.prepare({ source, tool, args: {} });
        const said = await state.turn?.(async (tool, args) => {
          const ready = await tools.prepare({ source, tool, args, seen });
          if (ready?.ok === false) throw new Error(ready.detail);
          if (ready?.reads === true) return {};
          const out = await tools.run(tool, ready?.args ?? args, { channel: 'internal_function_call', execution_source: source, session_id: turn.session_id, turn_id });
          if (!out.ok) throw new Error(out.detail);
          return out.result;
        }, turn.source.looks_up === true);
        return { kind: 'answered', ...(typeof said === 'string' ? { text: said } : {}) };
      },
    },
    tasks: (ids) => new Map(ids.map((id) => [id, 'open' as const])), packs: async () => PACKS, models: () => state.models, forgetChat: async () => {},
    packNames: async (packs) => packs.map((pack) => PACKS.find((one) => one.pack === pack)?.name ?? pack),
    changed: (goal_id) => { void tell({ kind: 'goals_changed', goal_id }).catch(() => {}); }, now: () => state.now, soonMs: 1,
  });
  const none = async (): Promise<never> => { throw new Error('No automation is suggested here.'); };
  const tools = createGoalTools({
    store, service, reads, web, automations: { told: none, doing: async () => new Map(), opens: async (name) => (name === GOAL_OPENS_CONNECTIONS ? { kind: 'connections', name } : undefined) }, suggestions: { prepare: none, asked: none, apply: none }, timeZone: () => TIME_ZONE, now: () => state.now,
    addTask: async (task) => { state.tasks.push(task.title); return { id: `task:${String(state.tasks.length)}` }; },
    mail: { mailboxes: () => [], email: () => undefined, cameBack: () => undefined, answers: () => false, silentSince: () => undefined, newestFrom: () => undefined, nameOf: () => undefined, send: async () => { throw new Error('No mailbox here.'); }, claim: () => null, unsure: async () => {} },
  });
  // As the server does when it starts: until then no goal of its own work takes a turn.
  await service.tick();
  const tokens: Pick<ClientTokenStore, 'get'> = {
    get: (token_id) => (token_id === 'paired-phone' ? { token_id, client_kind: 'webclient', revoked_at: null, metadata: { instance_id: 'browser' } } : null) as ReturnType<ClientTokenStore['get']>,
  };
  const { handlers } = makeGoalsHandlers({ goals: service, clientTokens: tokens, opportunities: async view => ({
    ideas: view === 'automation' ? work?.opportunities.ideas ?? [] : [],
    actions: view === 'today' ? work?.opportunities.actions ?? [] : [],
  }) });
  const client = webclientCaller('browser', { client_token_id: 'paired-phone' });
  const close = async (ask_id: string): Promise<void> => {
    state.asks = state.asks.filter((ask) => ask.ask_id !== ask_id); own = own.filter((wait) => wait.ask_id !== ask_id);
    for (const [one, facts] of Object.entries(state.automations)) state.automations[one] = { ...facts, waiting: facts.waiting.filter((wait) => wait.ask_id !== ask_id) };
    await tell({ kind: 'notification.ask_closed', ask_id });
    service.askClosed(ask_id);
  };
  const dish = (dish_id: string, name: string, enabled: boolean) => ({ dish_id, recipe_id: 'daily-brief', publisher_id: 'recued-core', name, is_default: false, config_overlay: {}, enabled, created_at: now });
  await page.exposeFunction('__goalsRpc', async (method: string, args: Record<string, unknown>) => {
    live = true;
    try {
      if (method.startsWith('goals.')) {
        calls.push({ method, args });
        return { result: await handlers[method as keyof typeof handlers]((args ?? {}) as never, client) };
      }
      if (work && args?.recipe_id === 'chase-missing-documents') {
        if (method === 'recipe.get') {
          const recipe = JSON.parse(readFileSync(new URL('../../../../community/recipes/chase-missing-documents.json', import.meta.url), 'utf8'));
          return { result: { recipe: { recipe, recipe_id: recipe.recipe_id, version: recipe.version, recipe_hash: 'a'.repeat(64), publisher_id: 'recued-core' } } };
        }
        if (method === 'packs.connections.recipe') return { result: { slots: [] } };
        if (method === 'execute') calls.push({ method, args });
      }
      switch (method) {
        case 'notification.pending_asks': return { result: { asks: state.asks } };
        case 'notification.submitAnswer': calls.push({ method, args }); await close(String(args.ask_id)); return { result: { ok: true } };
        case 'dishes.list': return { result: { dishes: [dish(REMIND, 'Remind clients', true), dish(BRIEF, 'Morning digest', false)], last_runs: {} } };
        case 'schedules.list': return { result: { schedules: [{ schedule_id: 'sch_remind', recipe_id: 'daily-brief', publisher_id: 'recued-core', dish_id: REMIND,
          cron_expression: '0 9 * * *', enabled: true, created_at: now, last_run_at: null, next_run_at: null, last_status: null, last_error: null }] } };
        default: return undefined;
      }
    } catch (error) {
      return { error: { code: error instanceof RpcError ? error.code : 'internal', message: error instanceof Error ? error.message : String(error) } };
    }
  });
  await page.addInitScript(() => Object.assign(window, {
    __connectionsFixture: (method: string, args: unknown) => (window as unknown as { __goalsRpc(method: string, args: unknown): Promise<unknown> }).__goalsRpc(method, args),
  }));
  await page.clock.setFixedTime(now);
  return {
    state, calls, service, close,
    start: async (draft, day, value) => {
      const back = state.now; state.now = day;
      const goal_id = `goal-${randomBytes(6).toString('hex')}`;
      const { revision } = await service.save({ goal_id, revision: null, draft });
      const goal = await service.start(goal_id, revision, value);
      state.now = back;
      return goal;
    },
    over: async (goal) => {
      await service.end(goal.goal_id, goal.revision);
      const ended = store.get(goal.goal_id)!;
      store.save({ ...ended, automations: ended.automations.map((link) => ({ ...link, switched_on_by_goal: true })), revision: ended.revision + 1 }, ended.revision, { at: ended.updated_at });
    },
    look: async (at, value) => {
      const back = state.now; state.now = at;
      if (value !== undefined) state.read = { state: 'read', value, unit: 'EUR', by: 'recipe' };
      await service.tick();
      state.now = back;
    },
    at: async (next) => { state.now = next; await page.clock.setFixedTime(next); },
    raise: async (asks, automation = `dish:${REMIND}`) => {
      state.asks = [...state.asks, ...asks];
      const facts = state.automations[automation]!;
      state.automations[automation] = { ...facts, waiting: [...facts.waiting, ...asks.map((ask) => ({ id: ask.ask_id, ask_id: ask.ask_id, text: ask.title ?? ask.text, since: ask.created_at }))] };
      for (const ask of asks) await tell({ kind: 'notification.ask', ask_id: ask.ask_id, text: ask.text, options: ask.options });
    },
    raiseOwn: async (goal_id, ask) => {
      state.asks = [...state.asks, ask];
      own = [...own, { id: ask.ask_id, ask_id: ask.ask_id, text: ask.title ?? ask.text, since: ask.created_at, automation: goalOwnKey(goal_id) }];
      await tell({ kind: 'notification.ask', ask_id: ask.ask_id, text: ask.text, options: ask.options });
    },
  };
};
