/** D-419 slice 2 — a goal said in Chat, over the real goals and their store: what the AI reads, what it is refused before
 *  the owner is asked, the card they answer, and what their yes keeps and starts. The number and the automations are told
 *  here; `../../__tests__/d-419-goals-composed.test.ts` reads them from the server. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import {
  TIER1_TOOL_DESCRIPTORS, isWriteRuleTool, tier1CallDetails, triggerPreapprovalTier1Op,
  type ChatDispatchContext, type ChatDispatchResult, type ExecutionSource, type GoalAutomationChoice, type GoalNumberOption, type GoalPackChoice, type PromptModelOptions,
} from '@recued/contracts';

import { chainTier1Signature } from '../../chain-signature.js';
import { tier1KindGrantOffer } from '../../kind-grants.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';
import { checkGoalStart, checkGoalTell, createGoalReadHandler, createGoalStartHandler, createGoalTellHandler, goalAskLabels, goalTellLabels, type GoalsForChat } from '../goal-chat-tools.js';
import { createGoalMailNumbers } from '../goal-mail-number.js';
import type { GoalNumberRead } from '../goal-number.js';
import { createGoalService, type GoalServiceDeps } from '../goal-service.js';
import { createGoalStore } from '../goal-store.js';
import { eur, inbox, QUOTES } from './goal-inbox.js';

const TZ = 'Europe/Madrid';
const at = (day: string, time = '09:00'): number => Date.parse(`${day}T${time}:00+01:00`);
const OWED: GoalNumberOption = {
  recipe_id: 'total-owed-by-date', name: 'Still owed by a date', measure: 'Still owed', takes_date: true,
  settings: [{ key: 'currency', label: 'Currency', type: 'text', default: 'GBP', help: 'Adds up only invoices in this currency.' }],
  uses: { kinds: [], packs: ['recued-core.invoice-book'] },
};
const REMIND: GoalAutomationChoice = { ref: { kind: 'dish', dish_id: 'dsh_remind' }, name: 'Remind clients', on: true,
  uses: { kinds: ['mail'], packs: ['recued-core.invoice-book', 'recued-core.hubspot'] } };
const INBOX: GoalAutomationChoice = { ref: { kind: 'dish', dish_id: 'dsh_inbox' }, name: 'Client mail', on: true, cases: ['support', 'getting_paid'] };
const DIGEST: GoalAutomationChoice = { ref: { kind: 'prompt', schedule_id: 'sch_digest' }, name: 'Monday digest', on: false };
/** HubSpot is connected twice, with no default: a goal cannot use it yet, though an automation works with it. */
const PACKS: readonly GoalPackChoice[] = [
  { pack: 'recued-core.invoice-book', name: 'Invoice Book', kind: 'records' }, { pack: 'recued-core.airtable', name: 'Airtable', kind: 'app' },
  { pack: 'recued-core.hubspot', name: 'HubSpot', kind: 'app', pick_account: true },
];
const PAID = { goal: 'Everything clients owe us, paid', by: '2027-01-31', number: 'total-owed-by-date/Still owed', target: 0, way: 'down', automations: ['dish:dsh_remind'] };
/** Done or not, and somebody else has to act: Recued keeps after them. */
const DEPOSIT = { goal: 'My deposit back from the landlord', by: '2027-01-31', question: 'Has the deposit come back?', answer: 'yes_no',
  waits_on: 'the landlord, Dana Fischer, who stopped answering in December', may_use: ['mail'] };
/** Open: neither its number nor an automation says where to look, and here its owner did. */
const SIGNED = { goal: '20 clientes nuevos', by: '2027-03-31', question: '¿Cuántos clientes nuevos han firmado?', answer: 'number', today: 4, target: 20, way: 'up', may_use: ['mail', 'contacts'] };

/** ⚠ As the server builds them, with no cast: a made-up scheduled prompt hid that a real one, which runs as the system's,
 *  was refused (2026-12-22). */
const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'cs1', user_id: 'owner', turn_id: 'turn-1' };
const MESSENGER: ExecutionSource = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: 'owner' };
const SCHEDULED: ExecutionSource = {
  channel: 'schedule', actor: 'system', schedule_id: 's1', cron: '0 9 * * 5', chat_session_id: 'cs9', turn_id: 'turn-1',
  prompt_schedule: { schedule_id: 's1', occurrence_id: 'o1', revision: 1, due_at: 0, cron: '0 9 * * 5' },
};
/** An AI app; a chat under someone's contract; an AI automation's turn, which reads what strangers write; a scheduled recipe. */
const OTHERS: readonly ExecutionSource[] = [
  { channel: 'mcp', actor: 'contracted_user', agent_id: 'claude', tool_call_id: 'call-1', mcp_token_id: 't', contract_id: 'k-claude' },
  { channel: 'chat', actor: 'contracted_user', contract_id: 'k-lodger', chat_session_id: 'cs1', user_id: 'lodger', turn_id: 'turn-1' },
  { channel: 'reactive', actor: 'system', event_kind: 'data.mail.created', source_recipe: 'recued-core/ai-automation', dish_id: 'dsh_inbox' },
  { channel: 'schedule', actor: 'system', cron: '0 9 * * *', source_recipe: 'recued-core/morning' },
];
const ctxOf = (execution_source: ExecutionSource | undefined = CHAT, turn_id = 'turn-1'): ChatDispatchContext =>
  ({ channel: 'internal_function_call', session_id: 'cs1', turn_id, ...(execution_source !== undefined ? { execution_source } : {}) }) as ChatDispatchContext;

let db: Database.Database | undefined;
afterEach(() => { db?.close(); db = undefined; });

const world = (over: { readonly mail?: GoalServiceDeps['mail']; readonly numbers?: readonly GoalNumberOption[]; readonly automations?: readonly GoalAutomationChoice[]; readonly models?: PromptModelOptions; readonly web?: true; readonly packs?: readonly GoalPackChoice[] } = {}) => {
  db = new Database(':memory:');
  const store = createGoalStore(db, createPreapprovalCodec(() => new Uint8Array(32).fill(3), 'Unlock Recued to see your goals.'));
  const numbers = over.numbers ?? [OWED]; const automations = over.automations ?? [REMIND, INBOX, DIGEST]; const packs = over.packs ?? PACKS;
  const state = {
    now: at('2027-01-01', '08:00'), read: { state: 'read', value: 3_000, unit: 'GBP', by: 'recipe' } as GoalNumberRead, reads: [] as string[],
    waiting: [] as { readonly id: string; readonly ask_id: string; readonly text: string; readonly since: number }[], runs: true,
    failing: undefined as string | undefined,
  };
  const deps: GoalServiceDeps = {
    store,
    promptAnswers: async () => ({ last: [], more: false }),
    facts: {
      choices: async () => [...automations],
      now: async () => ({ of: async (link) => {
        const key = link.ref.kind === 'dish' ? `dish:${link.ref.dish_id}` : `prompt:${link.ref.schedule_id}`;
        return { key, name: automations.find((one) => JSON.stringify(one.ref) === JSON.stringify(link.ref))?.name ?? '', on: true, stuck: [], waiting: state.waiting,
          ...(state.failing !== undefined ? { failing: state.failing } : {}) };
      }, own: () => [] }),
      outcomes: async () => ({}),
    },
    numbers: {
      list: async () => [...numbers], problem: async () => undefined, firstDay: () => undefined,
      read: async (input) => { state.reads.push(`${input.target_on} ${JSON.stringify(input.config)}`); return state.read; }, records: () => ({}),
    },
    mail: over.mail ?? createGoalMailNumbers({ facts: () => undefined, mailboxes: () => [], timeZone: () => TZ, now: () => state.now }),
    timeZone: () => TZ, unlocked: () => true, mayRun: () => state.runs, quiet: () => false,
    tell: async () => undefined, question: { ask: async () => undefined, close: async () => undefined }, changed: () => undefined,
    // No turn of its own runs here: `goal-work.test.ts` has those.
    work: { reads: async () => [], web: async () => (over.web === true ? { packs: ['recued-core.tavily'], reads: [] } : undefined), silentSince: () => undefined, runTurn: async () => ({ kind: 'refused' }), stopTurn: async () => undefined, modelIssue: () => undefined, aiPaused: () => false,
      question: { ask: async () => undefined, close: async () => undefined }, withdraw: async () => 'withdrawn', takeTask: async () => 'withdrawn' },
    tasks: () => new Map(), packHere: () => false, packs: async () => [...packs], packNames: async (names) => names.map((pack) => packs.find((one) => one.pack === pack)!.name), models: () => over.models, forgetChat: async () => undefined,
    switchOff: async () => undefined, cameBack: () => undefined, answers: () => false, now: () => state.now, soonMs: 1,
  };
  const service = createGoalService(deps);
  const goals: GoalsForChat = {
    service,
    facts: {
      describe: () => (ref) => (ref.kind === 'prompt' ? { starts: true } : ref.dish_id === 'dsh_remind' ? { does: 'Writes to a client whose invoice is late.', starts: true } : { starts: false }),
      asksFirst: async (ref) => (ref.kind === 'prompt' ? ['before it changes anything'] : ref.dish_id === 'dsh_remind' ? ['Send an email', 'Change an invoice'] : []),
    },
    recipeWords: () => 'What clients still owe on the invoices due by the day you choose.', timeZone: () => TZ, now: () => state.now,
  };
  const chat = { getGoals: () => goals };
  const read = (args: unknown = {}, ctx = ctxOf()): Promise<ChatDispatchResult> => createGoalReadHandler(chat)(args, ctx);
  const start = (args: unknown, ctx = ctxOf()): Promise<ChatDispatchResult> => createGoalStartHandler(chat)(args, ctx);
  const check = async (args: unknown, ctx = ctxOf()): Promise<string> => {
    const refused = await checkGoalStart(chat, args, ctx);
    return refused === null ? 'asks the owner' : refused.ok ? 'ok' : `${refused.reason}: ${refused.detail ?? ''}`;
  };
  /** The card's rows, as the owner reads them. */
  const card = async (args: Record<string, unknown>, ctx = ctxOf()): Promise<Record<string, unknown>> =>
    tier1CallDetails('goal.start', args, await goalAskLabels(chat, args, ctx)).args;
  const tell = (args: unknown, ctx = ctxOf()): Promise<ChatDispatchResult> => createGoalTellHandler(chat)(args, ctx);
  /** Why a call to tell a goal something would not be put to the owner, or the rows they would read. */
  const asks = async (args: Record<string, unknown>, ctx = ctxOf()): Promise<unknown> => {
    const why = await checkGoalTell(chat, args, ctx);
    return why === null ? tier1CallDetails('goal.tell', args, await goalTellLabels(chat, args, ctx)).args : why.ok ? 'ok' : `${why.reason}: ${why.detail ?? ''}`;
  };
  return { state, store, service, goals, chat, read, start, check, card, tell, asks, count: () => store.states().length };
};
const result = (one: ChatDispatchResult): Record<string, unknown> => { if (!one.ok) throw new Error(`${one.reason}: ${one.detail ?? ''}`); return one.result as Record<string, unknown>; };

describe('goal.read — what there is to say of goals, and to make one of', () => {
  it('gives the numbers and the automations by the ids a goal is started with, and says what each is for', async () => {
    const { read } = world();
    expect(result(await read())).toEqual({
      today: '2027-01-01', goals: [], hint: expect.stringContaining('Never ask the user for a number Recued reads.'),
      numbers: [{ id: 'total-owed-by-date/Still owed', name: 'Still owed', counts: 'What clients still owe on the invoices due by the day you choose.',
        up_to: 'the goal\'s last day', settings: OWED.settings }],
      automations: [
        { id: 'dish:dsh_remind', name: 'Remind clients', on: true, does: 'Writes to a client whose invoice is late.' },
        { id: 'dish:dsh_inbox', name: 'Client mail', on: true, starts: 'only when the user runs it',
          one_kind_of_its_cases: { 'dish:dsh_inbox#support': 'only its support cases', 'dish:dsh_inbox#getting_paid': 'only its invoice cases' } },
        { id: 'prompt:sch_digest', name: 'Monday digest', on: false },
      ],
      may_use: [
        { id: 'everything', name: 'all of these but the web' },
        { id: 'mail', name: 'their email' }, { id: 'calendar', name: 'their calendar' }, { id: 'files', name: 'their files and documents' }, { id: 'contacts', name: 'their contacts' },
        { id: 'web', name: expect.stringContaining('the web'), not_yet: expect.stringContaining('the user adds a web search pack in Packs first') },
        { id: 'recued-core.invoice-book', name: 'Invoice Book' }, { id: 'recued-core.airtable', name: 'Airtable' },
        { id: 'recued-core.hubspot', name: 'HubSpot', not_yet: expect.stringContaining('the user picks one in Packs first') },
      ],
    });
  });
  it('⛔ says how the web is asked, and where nothing here can search it, what it needs first', async () => {
    const asked = async (one: ReturnType<typeof world>) => (result(await one.read()).may_use as { id: string; name: string }[]).filter(({ id }) => id === 'web');
    const name = 'the web, one question at a time, looked up by an AI that is given only the question';
    // Left out, a model asked for the web named everything else instead.
    expect(await asked(world())).toEqual([{ id: 'web', name, not_yet: 'Nothing here can search the web yet: the user adds a web search pack in Packs first.' }]);
    expect(await asked(world({ web: true }))).toEqual([{ id: 'web', name }]);
    const with_web = { ...PAID, may_use: ['mail', 'web'] };
    expect(await world().check(with_web)).toMatch(/it cannot use the web yet\. Nothing here can search the web yet: the user adds a web search pack in Packs first/u);
    const { check, card, start, store } = world({ web: true });
    expect(await check(with_web)).toBe('asks the owner'); expect(await card(with_web)).toMatchObject({ 'Reads by itself': ['Your mail', 'The web', 'Invoice Book', 'What its automations find'] });
    expect((await start(with_web)).ok).toBe(true); expect(store.get(store.states()[0]!.goal_id)!.work?.uses.kinds).toEqual(['mail', 'web']);
  });
  it('says so when no recipe gives a number: the user answers a question then', async () => {
    const { read } = world({ numbers: [] });
    expect(result(await read())).toMatchObject({ numbers: [], no_numbers: expect.stringContaining('a question the user answers') });
  });
  it('reads one number as it is today, for a target that depends on it, and nothing else', async () => {
    const { read, state } = world();
    expect(result(await read({ number: PAID.number, by: '2027-01-31', settings: { currency: 'EUR' } }))).toEqual({ today: '2027-01-01', number: PAID.number, is: '3,000 GBP', value: 3_000 });
    expect(state.reads).toEqual(['2027-01-31 {"currency":"EUR"}']);
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    expect(result(await read({ number: PAID.number }))).toEqual({ today: '2027-01-01', number: PAID.number, could_not_be_read: 'Its recipe did not finish.' });
    // A year too early (found live, 2026-12-22), it reads as nothing owed.
    expect(await read({ number: PAID.number, by: '2026-01-31' })).toMatchObject({ ok: false, detail: expect.stringContaining('today is 2027-01-01') });
    expect(await read({ number: 'Turnover' })).toMatchObject({ ok: false, reason: 'invalid_args', detail: expect.stringContaining('`total-owed-by-date/Still owed`') });
  });
  it('says where a goal stands as its page does: what waits for the owner, what fails, what happened last', async () => {
    const { read, start, state } = world();
    await start(PAID);
    state.waiting = [{ id: 'run_1', ask_id: 'ask_1', text: 'Send a reminder to Acme', since: state.now }]; state.failing = 'The mailbox needs you to sign in again.';
    const { goals } = result(await read()) as { goals: Record<string, unknown>[] };
    expect(goals).toEqual([{
      id: expect.stringMatching(/^[0-9a-f]{64}$/u), goal: PAID.goal, standing: 'Just started', measured_by: 'Still owed', now: '3,000 GBP', started_from: '3,000 GBP', target: 'down to 0 GBP',
      by: '2027-01-31', days_left: 31, page: expect.stringMatching(/^\[Open the goal\]\(#automation\/goals\/[0-9a-f]{64}\)$/u),
      automations: [{ name: 'Remind clients', on: true, failing: 'The mailbox needs you to sign in again.' }],
      waits_for_the_users_yes: ['Send a reminder to Acme'], lately: expect.arrayContaining(['1 January: You set this goal.']),
      own_work: { now: 'About to work on it.', reads_by_itself: ['Your mail', 'Invoice Book', 'What its automations find'], ai_turns_today: '0 of 10' },
    }]);
  });
  it('⛔ says how a goal is told something, which no memory does, and that one it only watches reads nothing', async () => {
    const watched = world(); expect(result(await watched.read())).not.toHaveProperty('to_tell_a_goal_something');
    await watched.start({ ...PAID, works: false });
    const only = result(await watched.read()) as { goals: Record<string, unknown>[] };
    expect(only).not.toHaveProperty('to_tell_a_goal_something'); expect(only.goals[0]).not.toHaveProperty('id'); expect(only.goals[0]!.own_work).toMatch(/only watches it\. So nothing reads what the user would tell it\. With Edit on its page/u);
    const works = world(); await works.start(PAID);
    expect(result(await works.read())).toMatchObject({ to_tell_a_goal_something: expect.stringMatching(/`goal\.tell` with its `id`.* reads nothing you save elsewhere, such as in memory/u) });
  });
  it('⛔ is the owner\'s own: their chats and scheduled prompts read it, no AI app, automation or other contract does', async () => {
    const { read } = world();
    for (const source of [CHAT, MESSENGER, SCHEDULED]) expect((await read({}, ctxOf(source))).ok).toBe(true);
    for (const source of OTHERS) {
      expect(await read({}, ctxOf(source))).toEqual({ ok: false, reason: 'channel_denied', detail: 'Reading goals is not available for this contract.' });
    }
  });
});

describe('goal.start — what goes back to the AI before the owner is asked', () => {
  it.each<[string, Record<string, unknown>, RegExp]>([
    ['no day', { by: undefined }, /`by` is the last day .* ask them/u],
    ['a day in words', { by: 'end of January' }, /`by` is the last day/u],
    ['a day that has passed: with today and the next one of its name', { by: '2026-01-31' }, /: `by` 2026-01-31 has passed: today is 2027-01-01\. If they named no year they mean the next one, 2027-01-31; otherwise ask/u],
    ['one that has passed this year too', { by: '2024-12-31' }, /they mean the next one, 2027-12-31;/u],
    ['a leap day: never offered in a year without one', { by: '2024-02-29' }, /they mean the next one, 2028-02-29;/u],
    ['no measure', { number: undefined }, /say what measures it: `number`.*`question`/u],
    ['two measures', { question: 'Is it paid?' }, /one measure/u],
    ['a number no recipe gives', { number: 'revenue' }, /`total-owed-by-date\/Still owed`.*`question`/u],
    ['a setting it does not take', { settings: { region: 'EU' } }, /`currency`, not `region`/u],
    ['no target', { target: undefined }, /`target` is the number to reach.*ask them/u],
    ['no way to it', { way: undefined }, /`way`/u],
    ['an automation that is not there', { automations: ['dish:gone'] }, /not there: `dish:gone`/u],
    ['the same automation twice', { automations: ['dish:dsh_inbox#support', 'dish:dsh_inbox#getting_paid'] }, /only once/u],
    ['more than it takes', { quota: 5 }, /not `quota`/u],
    ['no words', { goal: '  ' }, /`goal` is what they want/u],
    ['something it cannot be let read', { may_use: ['mail', 'slack'] }, /`may_use` takes ids from goal\.read, and these are not there: `slack`/u],
    ['a pack with several accounts and no default', { may_use: ['recued-core.hubspot'] }, /cannot use HubSpot yet.*picks one in Packs first/u],
    ['what it reads, on one that only watches', { works: false, may_use: ['mail'], turns_a_day: 5 }, /only watches the goal, so leave out `may_use`, `turns_a_day`/u],
    ['a word for whether it works', { works: 'yes' }, /`works` is false when they only want it watched/u],
    ['half a turn', { turns_a_day: 2.5 }, /`turns_a_day` is a whole number from 1 to 200/u],
    ['past its turns, neither of the two', { past_turns: 'stop' }, /`ask` or `keep_going`/u],
  ])('%s', async (_name, change, why) => {
    const { check, count } = world();
    const said = await check({ ...PAID, ...change });
    expect(said).toMatch(/^invalid_args: goal\.start: /u); expect(said).toMatch(why);
    expect(count()).toBe(0);
  });
  it('⛔ a number the owner gives and did not say today: it is asked for, never guessed', async () => {
    const { check } = world();
    expect(await check({ ...SIGNED, today: undefined })).toMatch(/`today` is what that number is today.*never guess/u);
    expect(await check({ ...SIGNED, today: 0 })).toBe('asks the owner');
  });
  it('a number that cannot be read, and one that is there already, are said, with nothing kept', async () => {
    const { check, state, count } = world();
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    expect(await check(PAID)).toMatch(/cannot be read yet.*Its recipe did not finish\./u);
    state.read = { state: 'read', value: 0, unit: 'GBP', by: 'recipe' };
    expect(await check(PAID)).toMatch(/It is there already: 0 GBP/u);
    state.runs = false;
    expect(await check(PAID)).toMatch(/^execution_error: goal\.start: Recued is paused/u);
    expect(count()).toBe(0);
  });
  it('⛔ names a setting the AI chose when that is what it is refused for, so one the owner never said can go', async () => {
    const { check, state } = world();
    state.read = { state: 'read', value: 0, unit: 'EUR', by: 'recipe' };
    expect(await check({ ...PAID, settings: { currency: 'EUR' } })).toMatch(/It is there already: 0 EUR\. Set another target\. It was read with `currency` EUR: if the user did not say that themself, call this again without it\.$/u);
    for (const settings of [undefined, {}, { currency: 'GBP' }]) expect(await check({ ...PAID, settings })).toMatch(/Set another target\.$/u);
  });
  it('takes what a model leaves empty as not given, days in any spelling, and a yes or no without a target', async () => {
    const { card, check } = world();
    expect(await check({ ...PAID, question: null, answer: '', settings: {}, today: null })).toBe('asks the owner');
    const reminded = { goal: 'Every late client reminded', by: '2027-02-28', question: 'Has every late client had a reminder?',
      ask_on: ['Friday', 'mon'], automations: ['dish:dsh_remind'] };
    expect(await card(reminded)).toMatchObject({
      'Measured by': 'Your answer to “Has every late client had a reminder?”, asked on Mon, Fri', Target: 'A yes' });
  });
  it('⛔ a yes or no that nobody else has to act for is the owner\'s own work: a pursuit, whatever they called it', async () => {
    // 2026-12-22 (D-419 amended; the owner: "Fix Recued: pursuit", "Everywhere") — D-342's evening close took "Can we make
    //   that a goal: getting my application in by the 30th of April?" for a goal, and a goal has no morning step.
    // 2026-12-24 — so the AI has to say who else it takes, also when it names what Recued may read: told only that Recued
    //   has to work on it, deepseek-flash made that application a goal in 3 of 8.
    const { check, start, count } = world();
    const application = { goal: 'My application in', by: '2027-02-28', question: 'Have you sent in your application?' };
    for (const args of [application, { ...application, answer: 'yes_no' }, { ...application, automations: [], may_use: ['mail', 'files'] }, { ...application, waits_on: '', works: false }]) {
      const said = await check(args);
      expect(said).toMatch(/^invalid_args: goal\.start: a yes or no is a goal when somebody else has to .* Then say who in `waits_on`/u);
      expect(said).toMatch(/their own work, not a goal, even when they call it one\. Make it with `work\.create`/u);
      // 2026-12-24 (later; the demo's first case, year 4) — "their own work: a pursuit" had a form's day put on the whole
      //   pursuit it is a step of. A step on the way keeps a day of its own.
      expect(said).toMatch(/a `milestone` of the pursuit it is part of \(`belongs_to`\), or a pursuit of its own when they have none for it/u);
      // 2026-12-24 — and no word that a form with a tutor's reference in it becomes a goal once the tutor is named.
      expect(said).toMatch(/only for the user to do \(an application sent in, also one that needs a reference from somebody; an exam passed\)/u);
      expect((await start(args)).ok).toBe(false);
    }
    expect(count()).toBe(0);
    // A number only they know needs no automation; a yes or no one works toward is a goal.
    expect(await check(SIGNED)).toBe('asks the owner');
    expect(await check({ ...application, automations: ['dish:dsh_remind'] })).toBe('asks the owner');
  });
  it('a yes or no that waits on somebody else is a goal Recued works on, and never one it only watches', async () => {
    const { check } = world();
    expect(await check(DEPOSIT)).toBe('asks the owner');
    expect(await check({ ...DEPOSIT, answer: undefined })).toBe('asks the owner');
    // Watched alone, nobody would keep after anyone. With an automation on it, watching is enough.
    expect(await check({ ...DEPOSIT, may_use: undefined, works: false })).toMatch(/nothing would work on it: `works` is false.*Leave out `works`.*or.*a pursuit with `work\.create`/u);
    expect(await check({ ...DEPOSIT, waits_on: undefined, may_use: undefined, works: false, automations: ['dish:dsh_remind'] })).toBe('asks the owner');
    expect(await check({ ...PAID, works: false, waits_on: 'Acme' })).toMatch(/only watches the goal, so leave out `waits_on`/u);
    // Who they are fits in a line the owner reads whole.
    expect(await check({ ...DEPOSIT, may_use: undefined })).toBe('asks the owner');
    for (const waits_on of ['  ', ['the landlord'], 'x'.repeat(501)]) expect(await check({ ...DEPOSIT, waits_on })).toMatch(/`waits_on` is who else has to act for it.*in at most 500 characters/u);
  });
  it('⛔ only the owner\'s own conversations ask to start one: no AI app, automation or other contract', async () => {
    const { check, start, count } = world();
    for (const source of [CHAT, MESSENGER, SCHEDULED]) expect(await check(PAID, ctxOf(source))).toBe('asks the owner');
    for (const source of OTHERS) {
      expect(await check(PAID, ctxOf(source))).toBe('channel_denied: Starting a goal is not available for this contract.');
      expect((await start(PAID, ctxOf(source))).ok).toBe(false);
    }
    expect(count()).toBe(0);
  });
});

describe('goal.start — the card, and the owner\'s yes', () => {
  it('shows what Recued read, where it has to get to, what works on it and what each still asks, from one run of its number', async () => {
    const { check, card, state } = world();
    expect(await check(PAID)).toBe('asks the owner');
    expect(await card(PAID)).toEqual({
      Goal: PAID.goal, 'Measured by': 'Still owed, from “Still owed by a date” (Currency: GBP)', Today: '3,000 GBP', Target: 'Down to 0 GBP', By: 'Sun 31 Jan 2027',
      Automations: 'Remind clients', 'Recued\'s own work': 'Up to 10 AI turns a day, then it asks you whether to go on', 'Reads by itself': ['Your mail', 'Invoice Book', 'What its automations find'],
      'Does not read': ['Your calendar', 'Your files', 'Your contacts', 'Airtable', 'HubSpot (choose its default account in Packs first)'],
      'Still asks you first': ['Remind clients (Send an email; Change an invoice)', 'Recued\'s own work (before it sends or changes anything)'],
    });
    expect(state.reads).toHaveLength(1);
  });
  it('⛔ says what its number leaves out on the card, in the refusal and where it stands', async () => {
    const { card, check, read, start, state } = world(); const left = 'Invoices in other currencies are not counted: 1.';
    state.read = { state: 'read', value: 0, unit: 'EUR', not_counted: left, by: 'recipe' };
    expect(await check(PAID)).toContain(`It is there already: 0 EUR. ${left}`);
    state.read = { state: 'read', value: 90, unit: 'EUR', not_counted: left, by: 'recipe' };
    expect((await card(PAID, ctxOf(CHAT, 'turn-2'))).Today).toBe(`90 EUR. ${left}`);
    expect(result(await read({ number: PAID.number }))).toMatchObject({ is: '90 EUR', not_counted: left });
    await start(PAID);
    expect(result(await read()).goals).toEqual([expect.objectContaining({ now: '90 EUR', not_counted: left })]);
  });
  it('says how near one can still come and why, where that is not all the way', async () => {
    const { state, read, start, store, service } = world(); await start(PAID); const { goal_id } = store.states()[0]!;
    state.now = at('2027-01-13'); state.read = { state: 'read', value: 2_900, unit: 'GBP', by: 'recipe' }; await service.tick();
    expect(result(await read()).goals).toEqual([expect.objectContaining({ standing: 'Behind', an_even_pace_would_have_it_at: '1,900 GBP' })]);
    store.worked(goal_id, { at: 1, state: { ...store.workOf(goal_id), out_of_reach: [{ amount: 800, why: 'Bolt agreed to pay on 15 February.' }] } });
    const [one] = result(await read()).goals as Record<string, unknown>[];
    expect(one).toMatchObject({ standing: 'Can\'t be fully reached', now: '2,900 GBP', at_best_by_then: '800 GBP', because: ['Bolt agreed to pay on 15 February.'], target: 'down to 0 GBP' });
    // Its pace goes to those 800 now. Said beside a target of 0, it would be read as the pace to that.
    expect(one).not.toHaveProperty('an_even_pace_would_have_it_at');
  });
  it('says it when nothing works on it, when one is switched off, when only one kind of case counts, and that a number is theirs', async () => {
    const { card } = world();
    expect(await card(SIGNED)).toEqual({
      Goal: SIGNED.goal, 'Measured by': `Your answer to “${SIGNED.question}”, asked on Mon`, Today: '4, as you said', Target: 'Up to 20', By: 'Wed 31 Mar 2027',
      Automations: 'None yet', 'Recued\'s own work': 'Up to 10 AI turns a day, then it asks you whether to go on', 'Reads by itself': ['Your mail', 'Your contacts'],
      'Does not read': ['Your calendar', 'Your files', 'Invoice Book', 'Airtable', 'HubSpot (choose its default account in Packs first)'],
      'Still asks you first': 'Recued\'s own work (before it sends or changes anything)',
    });
    expect(await card({ ...SIGNED, works: false, may_use: undefined })).toMatchObject({ Automations: 'None yet, so nothing works on it until you add one', 'Recued\'s own work': 'None: it only watches' });
    expect(await card({ ...PAID, works: false, automations: ['dish:dsh_inbox#getting_paid', 'prompt:sch_digest'] })).toMatchObject({
      Automations: ['Client mail (only its invoice cases)', 'Monday digest (switched off now)'], 'Still asks you first': 'Monday digest (before it changes anything)' });
  });
  it('reads by itself what its number and automations work with, and what the owner named; the quota as they said it', async () => {
    const { card, start, goals, check } = world({ models: { default_source: 'automatic', free_pool: [{ model: 'free-1', provider: 'Free', status: 'cooldown' }], account_pool: [] } });
    expect(await card({ ...PAID, may_use: ['Airtable', 'calendar'], turns_a_day: 3, past_turns: 'keep_going' })).toMatchObject({
      'Recued\'s own work': '3 AI turns a day, and it goes on past them without asking', 'Reads by itself': ['Your mail', 'Your calendar', 'Airtable', 'Invoice Book', 'What its automations find'] });
    await start(PAID); await start({ ...SIGNED, turns_a_day: 1 });
    const kept = (await goals.service.list()).map(({ goal }) => goal.work);
    // The model Chat starts with is not set up here, and the free one is.
    expect(kept).toEqual(expect.arrayContaining([
      { uses: { kinds: ['mail'], packs: ['recued-core.invoice-book'] }, quota: { turns: 10, past: 'ask' }, model: 'free_pool' },
      { uses: { kinds: ['mail', 'contacts'], packs: [] }, quota: { turns: 1, past: 'ask' }, model: 'free_pool' },
    ]));
    expect(await check({ ...SIGNED, may_use: undefined, works: false })).toBe('asks the owner');
  });
  it('⛔ where nobody says where to look, it reads everything but the web, and never only watches', async () => {
    const { check, card, start, store } = world({ web: true });
    for (const open of [{ ...SIGNED, may_use: undefined }, { ...SIGNED, may_use: [] }]) {
      expect(await check(open)).toBe('asks the owner');
      expect(await card(open)).toMatchObject({ 'Recued\'s own work': 'Up to 10 AI turns a day, then it asks you whether to go on',
        'Reads by itself': 'Everything but the web (your mail, your calendar, your files, your contacts, Airtable and Invoice Book)', 'Does not read': ['The web', 'HubSpot (choose its default account in Packs first)'] });
    }
    await start({ ...SIGNED, may_use: undefined });
    expect(store.get(store.states()[0]!.goal_id)!.work!.uses).toEqual({ kinds: ['mail', 'calendar', 'files', 'contacts'], packs: ['recued-core.airtable', 'recued-core.invoice-book'] });
  });
  const ALL = ['Your mail', 'Your calendar', 'Your files', 'Your contacts', 'Airtable', 'Invoice Book'];
  // ⛔ Said as that: an AI that asks for more than its user named is seen before the yes (live, 2027-01-01: 2 of 14).
  const everything = (web: 'but' | 'and'): string => `Everything ${web} the web (your mail, your calendar, your files, your contacts, Airtable and Invoice Book)`;
  it.each([
    ['"look in my files": those alone, where nothing else says what it is about', SIGNED, { may_use: ['files'] }, ['Your files']],
    ['"look in my files too", for a goal whose number says what it is about', PAID, { may_use: ['files'] }, ['Your mail', 'Your files', 'Invoice Book']],
    ['"look through everything you can read"', SIGNED, { may_use: ['everything'] }, [everything('but')]],
    ['the same, for a goal whose number says what it is about', PAID, { may_use: ['everything'] }, [everything('but')]],
    ['"everything, and the web"', SIGNED, { may_use: ['everything', 'web'] }, [everything('and')]],
    ['all there is but one, and the web', SIGNED, { may_use: ['everything', 'web'], may_not_use: ['files'] }, ['Your mail', 'Your calendar', 'Your contacts', 'The web', 'Airtable', 'Invoice Book']],
    ['"not my contacts"', SIGNED, { may_use: undefined, may_not_use: ['contacts'] }, ALL.filter((one) => one !== 'Your contacts')],
    ['"everything but my contacts and Airtable"', SIGNED, { may_use: ['everything'], may_not_use: ['contacts', 'Airtable'] }, ['Your mail', 'Your calendar', 'Your files', 'Invoice Book']],
    ['"only my mail"', SIGNED, { may_use: ['mail'], may_not_use: ['everything'] }, ['Your mail']],
    ['"only the Invoice Book", for a goal that would have the mail as well', PAID, { may_use: ['recued-core.invoice-book'], may_not_use: ['everything'] }, ['Invoice Book']],
    ['"not my mail", for the same', PAID, { may_not_use: ['mail'] }, ['Invoice Book']],
  ] as const)('reads what its owner named: %s', async (_said, goal, over, reads) => {
    const { check, card } = world({ web: true }); const args = { ...goal, automations: undefined, ...over };
    expect(await check(args)).toBe('asks the owner');
    const row = (await card(args))['Reads by itself']; expect(typeof row === 'string' ? [row] : row).toEqual(reads);
  });
  const packs = (count: number): GoalPackChoice[] => Array.from({ length: count }, (_, index) => ({ pack: `recued-core.p${String(index)}`, name: `Pack ${String(index)}`, kind: 'app' }));
  const FOUR = ['Your mail', 'Your calendar', 'Your files', 'Your contacts'];
  it('⛔ says what it does not read, and that without the mail it writes no emails', async () => {
    const { card } = world(); const closed = async (one: ReturnType<typeof world>, over: object): Promise<unknown> => (await one.card({ ...SIGNED, ...over }))['Does not read'];
    expect(await closed(world(), { may_use: ['files'] })).toEqual(['Your mail (so it writes no emails)', 'Your calendar', 'Your contacts', 'Invoice Book', 'Airtable', 'HubSpot (choose its default account in Packs first)']);
    // One that reads all there is has nothing to say here, and one that only watches reads nothing either way.
    expect(await closed(world({ packs: packs(40) }), { may_use: ['everything'] })).toBeUndefined();
    expect(await card({ ...SIGNED, may_use: undefined, works: false })).not.toHaveProperty('Does not read');
  });
  it.each([
    ['all of them', { may_use: ['everything'] }, 'Everything but the web (your mail, your calendar, your files, your contacts and all your packs)', undefined],
    ['all of them, and not the mail', { may_use: ['everything'], may_not_use: ['mail'] }, [...FOUR.slice(1), 'All your packs'], 'Your mail (so it writes no emails)'],
    ['all but two', { may_not_use: ['Pack 3', 'recued-core.p7'], may_use: undefined }, [...FOUR, 'All your packs (except Pack 3 and Pack 7)'], ['Pack 3', 'Pack 7']],
    ['none', { may_use: ['mail', 'calendar', 'files', 'contacts'] }, FOUR, 'All your packs'],
    ['two alone', { may_use: ['files', 'Pack 1', 'Pack 2'] }, ['Your files', 'Pack 1', 'Pack 2'], ['Your mail (so it writes no emails)', 'Your calendar', 'Your contacts', 'All your packs (except Pack 1 and Pack 2)']],
    // Neither are few: what it reads is what they say yes to, so each has its name.
    ['half of them', { may_use: ['mail', 'calendar', 'files', 'contacts', ...packs(20).map(({ pack }) => pack)] }, [...FOUR, ...packs(20).map(({ name }) => name)].sort(), 'Your other 20 packs'],
  ] as const)('⛔ an owner of many packs reads how it is with them, and no list of 40: %s', async (_, over, reads, closed) => {
    const row = await world({ packs: packs(40) }).card({ ...SIGNED, ...over }); const said = row['Reads by itself'] as string | string[];
    expect(Array.isArray(said) && said.length > 10 ? [...said].sort() : said).toEqual(reads); expect(row['Does not read']).toEqual(closed);
  });
  it('names an app that waits for its account beside all the others', async () => {
    const waits = { ...packs(1)[0]!, pack: 'recued-core.hubspot', name: 'HubSpot', pick_account: true as const };
    expect(await world({ packs: [...packs(20), waits] }).card({ ...SIGNED, may_use: undefined }))
      .toMatchObject({ 'Reads by itself': 'Everything but the web (your mail, your calendar, your files, your contacts and all your packs except HubSpot)', 'Does not read': 'HubSpot (choose its default account in Packs first)' });
  });
  it.each([
    ['the same in both lists', { may_use: ['mail', 'files'], may_not_use: ['files'] }, /`files` cannot be in both `may_use` and `may_not_use`/u],
    ['everything in both', { may_use: ['everything'], may_not_use: ['everything'] }, /`everything` cannot be in both/u],
    ['nothing left to read', { may_use: undefined, may_not_use: ['everything'] }, /leaves Recued nothing to read.*Ask the user where it may look/u],
    ['a name that is not there', { may_not_use: ['the cellar'] }, /`may_not_use` takes ids from goal\.read, and these are not there: `the cellar`/u],
    ['no list', { may_not_use: 'mail' }, /`may_not_use` lists ids from goal\.read/u],
    ['an app that waits for its account', { may_use: ['HubSpot'] }, /it cannot use HubSpot yet\. Several accounts are connected/u],
    ['a list for a goal it only watches', { may_use: undefined, works: false, may_not_use: ['mail'] }, /only watches the goal, so leave out `may_not_use`/u],
  ])('⛔ sends back %s before the owner is asked, and never offers to only watch it', async (_, over, says) => {
    const why = await world().check({ ...SIGNED, ...over }); expect(why).toMatch(says); expect(why).not.toMatch(/`works` to false/u);
  });
  it('takes what cannot be read anyway out of a goal without a word', async () => {
    expect(await world().check({ ...SIGNED, may_use: undefined, may_not_use: ['web', 'HubSpot'] })).toBe('asks the owner');
  });
  it('says on the card who it waits on, and has that in the goal\'s record as their word, once, before its first turn', async () => {
    const { card, start, store, goals } = world();
    expect(await card(DEPOSIT)).toEqual({
      Goal: DEPOSIT.goal, 'Waits on': DEPOSIT.waits_on, 'Measured by': `Your answer to “${DEPOSIT.question}”, asked on Mon`, Target: 'A yes', By: 'Sun 31 Jan 2027',
      Automations: 'None yet', 'Recued\'s own work': 'Up to 10 AI turns a day, then it asks you whether to go on', 'Reads by itself': 'Your mail',
      'Does not read': ['Your calendar', 'Your files', 'Your contacts', 'Invoice Book', 'Airtable', 'HubSpot (choose its default account in Packs first)'],
      'Still asks you first': 'Recued\'s own work (before it sends or changes anything)',
    });
    expect(store.states()).toEqual([]);
    expect(result(await start(DEPOSIT))).toMatchObject({ started: true, goal: DEPOSIT.goal, target: 'a yes' }); await start(DEPOSIT);
    const { goal_id } = store.states()[0]!; const said = `It waits on: ${DEPOSIT.waits_on}`;
    expect(store.workOf(goal_id).told).toEqual([{ at: expect.any(Number), text: said }]);
    expect((await goals.service.page(goal_id)).trail.map((entry) => entry.text).reverse()).toEqual(['You set this goal.', 'You started it.', `You told it in Chat: “${said}”`]);
    // One that waits on nobody is told nothing, and its card has no such line.
    expect(await card(PAID)).not.toHaveProperty('Waits on');
    await start(PAID); expect(store.workOf(store.states().find((one) => one.goal_id !== goal_id)!.goal_id).told).toBeUndefined();
  });
  it('⛔ a card whose facts could not be read never says that nothing works on it', () => {
    expect(tier1CallDetails('goal.start', PAID).args).toMatchObject({ 'Measured by': PAID.number, Target: '0', Automations: 'dish:dsh_remind' });
  });
  it('keeps and starts it once, however often the approved call runs, from its number as it is then', async () => {
    const { check, start, state, count, store } = world();
    await check(PAID); expect(count()).toBe(0);
    state.read = { state: 'read', value: 2_400, unit: 'GBP', by: 'recipe' };
    const first = result(await start(PAID));
    expect(first).toMatchObject({ started: true, goal: PAID.goal, now: '2,400 GBP', target: 'down to 0 GBP', by: PAID.by, days_left: 31, automations: [{ name: 'Remind clients', on: true }],
      // ⛔ What Chat may say of it: without this it told its user of two of the things the goal reads, and not of the rest.
      reads_by_itself: expect.arrayContaining(['Your mail', 'Invoice Book']) as string[] });
    expect(result(await start(PAID))).toEqual(first);
    expect(store.states()).toEqual([expect.objectContaining({ state: 'running' })]);
    // Said again in another message, it is another goal.
    await start(PAID, ctxOf(CHAT, 'turn-2'));
    expect(count()).toBe(2);
  });
  it('⛔ what stopped it after their yes is said, and the goal waits on its page instead of being lost', async () => {
    const { start, state, store } = world();
    state.read = { state: 'failed', why: 'Its recipe did not finish.', by: 'recipe' };
    const stopped = await start(PAID);
    expect(stopped).toMatchObject({ ok: false, detail: expect.stringMatching(/Its recipe did not finish\. The goal is kept, not started: \[Open the goal\]\(#automation\/goals\//u) });
    expect(store.states()).toEqual([expect.objectContaining({ state: 'draft' })]);
    // The same call again, once it can be read, starts that one.
    state.read = { state: 'read', value: 100, unit: 'GBP', by: 'recipe' };
    expect(result(await start(PAID))).toMatchObject({ started: true, now: '100 GBP' });
    expect(store.states()).toEqual([expect.objectContaining({ state: 'running' })]);
  });
  it('⛔ no standing yes covers it: nothing learned, allowed for a chat or a scheduled prompt, or repeated as a chain', () => {
    expect([isWriteRuleTool('goal.start'), tier1KindGrantOffer(CHAT, 'goal.start', PAID), triggerPreapprovalTier1Op('goal.start', PAID), chainTier1Signature('goal.start', PAID)])
      .toEqual([false, undefined, undefined, undefined]);
  });
  it.each([['a messenger', MESSENGER], ['a scheduled prompt, whose answer may go out as a notice', SCHEDULED]])('gives %s no address only the app can open', async (_, source) => {
    const { start } = world();
    expect(result(await start(PAID, ctxOf(source))).page).toBe('in the Recued app, under Automation');
  });
  it('names in its schema every argument the check takes', () => {
    const { properties } = TIER1_TOOL_DESCRIPTORS['goal.start'].arg_schema as { properties: Record<string, unknown> };
    expect(Object.keys(properties).sort()).toEqual(['answer', 'ask_on', 'automations', 'by', 'goal', 'may_not_use', 'may_use', 'number', 'past_turns', 'question', 'settings', 'target',
      'today', 'turns_a_day', 'waits_on', 'way', 'works']);
  });
});

describe('goal.tell — what the owner says in Chat reaches their goal, with their yes', () => {
  const CALL = 'Acme only pays after a phone call.';
  const running = async (over: Record<string, unknown> = {}, of: Parameters<typeof world>[0] = {}, goal_: Record<string, unknown> = PAID) => {
    const it = world(of); await it.start({ ...goal_, ...over });
    const [goal] = await it.goals.service.list();
    return { ...it, id: goal!.goal.goal_id };
  };
  it('shows the goal in its own words and the whole text, and nothing is told before the yes', async () => {
    const { asks, id, store } = await running(); const long = `${CALL} ${'It is a long story. '.repeat(40)}`.trim();
    expect(await asks({ goal: id, text: long })).toEqual({ Goal: PAID.goal, 'You tell it': long });
    expect(store.workOf(id).told).toBeUndefined();
  });
  it('the yes keeps it as their word and a turn starts for it: once, however often the approved call runs', async () => {
    const { tell, id, store, goals } = await running();
    const said = result(await tell({ goal: id, text: ` ${CALL} ` }));
    expect(said).toMatchObject({ told: true, goal: PAID.goal, now: 'Recued starts to work on it now, with this.', page: `[Open the goal](#automation/goals/${id})` });
    await tell({ goal: id, text: ` ${CALL} ` });
    expect(store.workOf(id).told).toEqual([expect.objectContaining({ text: CALL })]);
    expect((await goals.service.page(id)).trail.filter((entry) => entry.kind === 'told').map((entry) => entry.text)).toEqual([`You told it in Chat: “${CALL}”`]);
    // Said again in another message, it is said again.
    await tell({ goal: id, text: CALL }, ctxOf(CHAT, 'turn-2'));
    expect(store.workOf(id).told).toHaveLength(2);
  });
  it('⛔ what cannot be passed on goes back to the AI before the owner is asked', async () => {
    const { asks, id, service } = await running();
    expect(await asks({ goal: PAID.goal.toUpperCase(), text: CALL })).toEqual({ Goal: PAID.goal, 'You tell it': CALL });
    expect(await asks({ goal: 'another one', text: CALL })).toMatch(/^invalid_args: .*`id` goal\.read gives/u);
    expect(await asks({ goal: id, text: '   ' })).toMatch(/in up to 1,000 characters/u);
    expect(await asks({ goal: id, text: 'x'.repeat(1_001) })).toMatch(/in up to 1,000 characters/u);
    expect(await asks({ goal: id })).toMatch(/`text` is what to tell it/u);
    expect(await asks({ goal: id, text: CALL, target: 5 })).toMatch(/it takes `goal`, `text`, `may_use`, `may_not_use`, not `target`/u);
    await service.end(id, (await service.page(id)).goal.revision);
    expect(await asks({ goal: id, text: CALL })).toMatch(/no goal that runs/u);
  });
  it('⛔ a goal Recued only watches is told nothing: nothing would read it', async () => {
    const { asks, id } = await running({ works: false });
    expect(await asks({ goal: id, text: CALL })).toMatch(/nothing would read this\. With Edit you can let it/u);
    expect(await asks({ goal: id, text: CALL, may_use: ['files'] })).toMatch(/nothing would read this/u);
  });
  const LOOK = 'Look in my files too. The contracts are there.';
  const usesOf = (it: Awaited<ReturnType<typeof running>>) => it.store.get(it.id)!.work!.uses;
  it('🔑 where they want it to look is open to it with the same yes, before the turn that starts for it, and never without one', async () => {
    const it = await running(); const args = { goal: it.id, text: LOOK, may_use: ['files', 'Airtable', 'mail'] }; const { revision } = it.store.get(it.id)!;
    // It reads the mail already, so the card says nothing of that.
    expect(await it.asks(args)).toEqual({ Goal: PAID.goal, 'You tell it': LOOK, 'It may read from now on': ['Your files', 'Airtable'] });
    expect(usesOf(it)).toEqual({ kinds: ['mail'], packs: ['recued-core.invoice-book'] });
    const said = result(await it.tell(args));
    expect(said).toMatchObject({ told: true, reads_by_itself: ['Your mail', 'Your files', 'Airtable', 'Invoice Book', 'What its automations find'] });
    expect(usesOf(it)).toEqual({ kinds: ['mail', 'files'], packs: ['recued-core.airtable', 'recued-core.invoice-book'] }); expect(it.store.get(it.id)!.revision).toBe(revision + 1);
    expect((await it.goals.service.page(it.id)).trail.slice(0, 2).map((entry) => entry.text)).toEqual([`You told it in Chat: “${LOOK}”`, 'You let it read your files and Airtable.']);
    // The rest of what its owner set is as it was.
    expect(it.store.get(it.id)!.work).toMatchObject({ quota: { turns: 10, past: 'ask' } });
  });
  it('takes away what they no longer want it to read, and "only" is said with both lists', async () => {
    const it = await running({ may_use: ['files', 'contacts'] });
    expect(await it.asks({ goal: it.id, text: 'Not my contacts.', may_not_use: ['contacts'] })).toMatchObject({ 'It may not read any more': 'Your contacts' });
    expect(result(await it.tell({ goal: it.id, text: 'Not my contacts.', may_not_use: ['contacts'] }))).toMatchObject({ told: true });
    expect(usesOf(it)).toEqual({ kinds: ['mail', 'files'], packs: ['recued-core.invoice-book'] });
    const only = { goal: it.id, text: 'Only the Invoice Book from now on.', may_use: ['Invoice Book'], may_not_use: ['everything'] };
    expect(await it.asks(only, ctxOf(CHAT, 'turn-2'))).toMatchObject({ 'It may not read any more': ['Your mail (so it writes no emails)', 'Your files'] });
    await it.tell(only, ctxOf(CHAT, 'turn-2')); expect(usesOf(it)).toEqual({ kinds: [], packs: ['recued-core.invoice-book'] });
    expect((await it.goals.service.page(it.id)).trail.map((entry) => entry.text)).toEqual(expect.arrayContaining(['It may not read your contacts any more.', 'It may not read your mail and your files any more.']));
  });
  it('⛔ of many packs at once it says how they stand then, and the trail names a few', async () => {
    const packs = Array.from({ length: 30 }, (_, index): GoalPackChoice => ({ pack: `recued-core.p${String(index)}`, name: `Pack ${String(index)}`, kind: 'app' }));
    const it = await running({ may_use: ['mail', 'contacts', 'Pack 4'] }, { packs }, SIGNED);
    const all = { goal: it.id, text: 'You may read everything but my contacts.', may_use: ['everything'], may_not_use: ['contacts'] };
    // It reads one of them already, so "all" is how it is after their yes.
    expect(await it.asks(all)).toMatchObject({ 'It may read from now on': ['Your calendar', 'Your files', 'All your packs'], 'It may not read any more': 'Your contacts' });
    await it.tell(all); expect(usesOf(it).packs).toHaveLength(30);
    expect((await it.goals.service.page(it.id)).trail.find(({ text }) => text.startsWith('You let'))!.text).toMatch(/^You let it read your calendar, your files, Pack 0, Pack 1, Pack 10 and 26 others\.$/u);
    // ⛔ All there is, said as that; one more by its name.
    const back = { goal: it.id, text: 'My contacts too.', may_use: ['contacts'] }; expect(await it.asks(back, ctxOf(CHAT, 'turn-3'))).toMatchObject({ 'It may read from now on': 'Your contacts' });
    const least = await running({ may_use: ['mail'] }, { packs }, SIGNED); expect(await least.asks({ goal: least.id, text: 'Read all you can.', may_use: ['everything'] }))
      .toMatchObject({ 'It may read from now on': 'Everything but the web (your mail, your calendar, your files, your contacts and all your packs)' });
    const only = { goal: it.id, text: 'Only my files and Pack 2.', may_use: ['files', 'Pack 2'], may_not_use: ['everything'] };
    expect(await it.asks(only, ctxOf(CHAT, 'turn-2'))).toMatchObject({ 'It may not read any more': ['Your mail (so it writes no emails)', 'Your calendar', 'All your packs (except Pack 2)'] });
  });
  it('says nothing of a source that changes nothing, and changes nothing then', async () => {
    const it = await running(); const { revision } = it.store.get(it.id)!; const args = { goal: it.id, text: CALL, may_use: ['mail'], may_not_use: ['files'] };
    expect(await it.asks(args)).toEqual({ Goal: PAID.goal, 'You tell it': CALL }); await it.tell(args);
    expect(it.store.get(it.id)!.revision).toBe(revision); expect(it.store.workOf(it.id).told).toHaveLength(1);
  });
  it('⛔ the same yes twice opens it once: what its owner closed again since stays closed', async () => {
    const it = await running(); const args = { goal: it.id, text: LOOK, may_use: ['files'] }; await it.tell(args);
    const { goal } = await it.goals.service.page(it.id);
    await it.service.save({ goal_id: it.id, revision: goal.revision, draft: { words: goal.words, number: goal.number, target: goal.target, target_on: goal.target_on,
      automations: goal.automations.map(({ ref, counts }) => ({ ref, counts })), work: { ...goal.work!, uses: { kinds: ['mail'], packs: [] } } } });
    await it.tell(args); expect(usesOf(it)).toEqual({ kinds: ['mail'], packs: [] }); expect(it.store.workOf(it.id).told).toHaveLength(1);
    // Asked before that change and answered after it, a yes adds what it names to what is there now.
    await it.tell(args, ctxOf(CHAT, 'turn-2')); expect(usesOf(it)).toEqual({ kinds: ['mail', 'files'], packs: [] });
  });
  it('⛔ goes back before the owner is asked: what is not there, the web with nothing to search it, and nothing left to read', async () => {
    const { asks, id, store } = await running();
    expect(await asks({ goal: id, text: LOOK, may_use: ['the cellar'] })).toMatch(/^invalid_args: goal\.tell: `may_use` takes ids from goal\.read/u);
    expect(await asks({ goal: id, text: LOOK, may_use: ['web'] })).toMatch(/it cannot use the web yet.*adds a web search pack in Packs first/u);
    expect(await asks({ goal: id, text: LOOK, may_not_use: ['everything'] })).toMatch(/leaves it nothing to read\. To stop its work, they choose Pause its work on its `page`/u);
    expect(store.workOf(id).told).toBeUndefined();
  });
  it('the card says what the call names where the goal could not be read', () => {
    expect(tier1CallDetails('goal.tell', { goal: 'goal_1', text: LOOK, may_use: ['files'], may_not_use: ['mail', 'contacts'] }).args)
      .toEqual({ Goal: 'goal_1', 'You tell it': LOOK, 'It may read from now on': 'files', 'It may not read any more': ['mail', 'contacts'] });
  });
  it('names in its schema every argument the check takes', () => {
    expect(Object.keys((TIER1_TOOL_DESCRIPTORS['goal.tell'].arg_schema as { properties: Record<string, unknown> }).properties)).toEqual(['goal', 'text', 'may_use', 'may_not_use']);
  });
  it('⛔ is the owner\'s own, asked every time: no AI app, automation or other contract, and no standing yes', async () => {
    const { asks, tell, id, store } = await running(); const args = { goal: id, text: CALL };
    for (const source of [CHAT, MESSENGER, SCHEDULED]) expect(await asks(args, ctxOf(source))).toHaveProperty('You tell it', CALL);
    for (const source of OTHERS) {
      expect(await asks(args, ctxOf(source))).toBe('channel_denied: Telling a goal something is not available for this contract.');
      expect((await tell(args, ctxOf(source))).ok).toBe(false);
    }
    expect(store.workOf(id).told).toBeUndefined();
    expect([isWriteRuleTool('goal.tell'), tier1KindGrantOffer(CHAT, 'goal.tell', args), triggerPreapprovalTier1Op('goal.tell', args), chainTier1Signature('goal.tell', args)])
      .toEqual([false, undefined, undefined, undefined]);
  });
});

/** D-444 §4.2 — the kinds of email a goal can count, beside the numbers of recipes. */
describe('a goal in Chat that counts emails', () => {
  const mailed = (kinds: readonly [type: string, active: boolean][] = [['custom_quotes', true]]) => {
    const mail = inbox([QUOTES], { now: at('2027-01-01', '08:00') });
    for (const [type, active] of kinds) mail.template(type, active);
    return { ...world({ mail: mail.numbers }), mail };
  };
  const TEN = { goal: 'Ten clients say yes', by: '2027-03-31', number: 'emails/custom_quotes', settings: { only_when: 'Answer: Yes' }, target: 10, way: 'up' };
  it('lists the kinds a template reads, with what can be chosen of each', async () => {
    const { read } = mailed([['custom_quotes', true], ['purchase', false]]);
    const { numbers } = result(await read()) as { numbers: { id: string }[] };
    expect(numbers.map(({ id }) => id)).toEqual(['total-owed-by-date/Still owed', 'emails/custom_quotes']);
    expect(numbers[1]).toEqual({ id: 'emails/custom_quotes', name: 'Quote answers',
      counts: 'Emails of this kind that others sent the user: how many, or one value of theirs added up. What clients say of our quotes.', up_to: 'the goal\'s last day',
      settings: [{ key: 'only_when', label: 'Only when', type: 'text', options: ['answer: yes', 'answer: no', 'every required value read'] },
        { key: 'add_up', label: 'Add up, instead of how many', type: 'text', options: ['total', 'seats'] }, { key: 'currency', label: 'Currency of what is added up, such as EUR', type: 'text' },
        { key: 'count_from', label: 'First day that counts', type: 'date', default: '2027-01-01' }] });
    // With no recipe that gives a number, these are the numbers there are.
    const only = mailed(); only.service.choices = async () => ({ numbers: [], automations: [], packs: [], mail: only.mail.numbers.choices()! });
    expect(result(await only.read())).not.toHaveProperty('no_numbers');
    expect(await only.check({ goal: 'Ten', by: '2027-03-31', target: 10, way: 'up' })).toMatch(/say what measures it: `number`, an id from goal\.read, or `question`/u);
  });
  it('says what one is today, before a goal is made of it', async () => {
    const { read, mail } = mailed(); mail.came('a', '2027-01-01', { answer: 'yes', total: eur('120.50') });
    expect(result(await read({ number: TEN.number, settings: TEN.settings, by: TEN.by }))).toEqual({ today: '2027-01-01', number: TEN.number, is: '1', value: 1 });
    expect(result(await read({ number: TEN.number, settings: { ...TEN.settings, add_up: 'total', currency: 'eur' }, by: TEN.by }))).toMatchObject({ is: '120.50 EUR' });
  });
  it('is put to the owner in their words, reads their mail, and starts from what is there', async () => {
    const { card, check, start, store, mail } = mailed(); mail.came('a', '2027-01-01T07:00', { answer: 'yes' });
    expect(await check(TEN)).toBe('asks the owner');
    expect(await card(TEN)).toMatchObject({ 'Measured by': 'Quote answers (answer: yes), counted from 1 January in the emails others send you', Today: '1', 'Reads by itself': 'Your mail' });
    expect(await card({ ...TEN, settings: { ...TEN.settings, add_up: 'total', currency: 'EUR', count_from: '2026-12-01' } }))
      .toMatchObject({ 'Measured by': 'Quote answers, total (answer: yes), in EUR, counted from 1 December 2026 in the emails others send you' });
    expect((await start(TEN)).ok).toBe(true);
    expect(store.get(store.states()[0]!.goal_id)).toMatchObject({ number: { kind: 'mail', type: 'custom_quotes', where: { answer: 'yes' }, measure: 'Quote answers (answer: yes)', since: '2027-01-01' }, work: { uses: { kinds: ['mail'] } } });
  });
  it('goes back to the AI with what each setting takes', async () => {
    const { check } = mailed(); const with_ = (settings: object) => check({ ...TEN, settings });
    expect(await with_({ only_when: 'answer: maybe' })).toMatch(/`settings\.only_when` \(Only when\) is one of `answer: yes`, `answer: no`, `every required value read`/u);
    expect(await with_({ add_up: 'total' })).toMatch(/`settings\.currency` is the currency to add up, three letters such as EUR: ask the user if they did not say/u);
    expect(await with_({ add_up: 'seats' })).toBe('asks the owner');
    expect(await with_({ count_from: 'January' })).toMatch(/`settings\.count_from` \(First day that counts\) is a day, YYYY-MM-DD/u);
    expect(await with_({ count_from: '2027-06-01' })).toMatch(/The first day that counts comes after the day to reach it by/u);
    expect(await check({ ...TEN, number: 'emails/purchase' })).toMatch(/`total-owed-by-date\/Still owed`, `emails\/custom_quotes`/u);
  });
});
