/** D-433 §11, step 1 on the server — the changes one reply asks for, on one approval. Through the composed server: the chat's own
 *  turn and queue, the owner's answers in the app (`chat.plan.approve`, `chat.plan.cancel`) and on the approval itself, as a
 *  messenger's buttons give them, and what was written. Only the model is scripted.
 *
 *  What it must never do (§11): make a change the owner refused, or make one twice; make one that was not shown; lose one; let
 *  one answer hold up another. */
import type { Channel, ChannelInbound } from '@recued/chat';
import {
  goalTurnSource, OWNER_CONTRACT_ID, recipeGrantEntry, TIER1_TOOL_DESCRIPTORS, TIER1_TOOL_NAMES, type AIOutput, type ExecutionSource, type RecipeDefinition,
} from '@recued/contracts';
import { isCardAsk } from '@recued/gateway';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CARD_ANSWERED_NOTE } from '../chat-card.js';
import { noteWaitingInTurn } from '../chat-carries-on.js';
import { CHAT_CARD_LINES_MAX, CHAT_CARD_TOOLS, cardTakes, mayHaveCard, openCard } from '../chat-gather.js';
import { handlePlanApprove, handlePlanCancel, handleSend } from '../chat-handler.js';
import { ownerClaimRecords } from '../memory-claim.js';
import { createHeldPlanEditor } from '../chat-plan-edits.js';
import { CHAT_MAIN_TURN_SYSTEM_PROMPT } from '../chat-turn-executor.js';
import { registerCalendarCollections } from '../collections/calendar/compose.js';
import { createChatCardAnswerer, createDayRecordReplacer, createHeldWriteWithdrawal } from '../chat-held-writes.js';
import { createLLMConfigManager } from '../llm-config.js';
import { sweepAwaitingCheckpoints } from '../preflight-boot-sweep.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { closeComposedServers, composedServer, type OpenAsk } from './helpers/composed-server.js';

const LLM = 'https://llm.example.test/v1';
type Call = { tool: string; args: Record<string, unknown>; name?: string; after?: string };
type Step = AIOutput | (() => Promise<AIOutput>);
const says = (response: string): AIOutput => ({ response, events: [], tool_calls: [] }) as AIOutput;
const asksFor = (...tool_calls: Call[]): AIOutput => ({ response: '', events: [], tool_calls }) as AIOutput;
/** A round that also looks something up: the reply goes on after it, where one whose every call waits ends it. */
const LOOKUP: Call = { tool: 'work.search', args: { kind: 'task', query: 'shoes' } };

const BY_A_RECIPE = {
  recipe_id: 'add-a-note', version: 1, ttl: 0, chat_exposed: true,
  metadata: { name: 'Add a note', description: 'Adds one note.', author: 'owner', supported_platforms: [] },
  variables: { title: { type: 'string', label: 'Title' } }, prefetch_steps: [],
  steps: [{ id: 'add', op: 'core.work-entity.note.create', args: { title: '{{config.title}}', body: 'Held.' } }],
  output: { render: [], sidebar: [] },
} as unknown as RecipeDefinition;

const boot = async () => {
  const { storage, app, collection, execution, asks } = await composedServer();
  const calendar = collection.calendarStack!;
  await calendar.startAll();
  registerCalendarCollections(calendar, collection.collectionRegistry);
  app.calendarWriteDepsRef.current = { calendarCreate: calendar.kernelDispatchers.calendarCreate!, calendarUpdate: calendar.kernelDispatchers.calendarUpdate!,
    checkCalendarCreate: calendar.writeChecks.create, checkCalendarUpdate: calendar.writeChecks.update, defaultCalendar: calendar.defaultCalendar } as never;
  app.workEntityCrudDepsRef.current = { store: storage.workEntityStoreRef!, dispatchers: collection.workEntityDispatchers!,
    resolver: createWorkEntityResolver(storage.workEntityStoreRef!, {}) };
  createLLMConfigManager(storage.db!).setSlot1({ provider: 'openai-compatible', model: 'test-model', api_key: 'k', base_url: LLM });
  app.chatStoreRef!.setRollingBriefEnabled(false); // a model call of its own, which these do not script
  const block = execution.notificationBlock!, deps = app.chatDeps!;
  const { checkpointStore, gatedActionStore } = execution.executeDeps;
  // As compose-listeners wires them, with the server's own functions.
  deps.answerHeldPlanAsk = createChatCardAnswerer(block, { checkpointStore: checkpointStore!, gatedActionStore: gatedActionStore! },
    () => undefined, app.onChatRunSettled);
  const replaceDayRecords = createDayRecordReplacer({ plans: deps.planApprovalStore!, withdraw: createHeldWriteWithdrawal({
    block, checkpointStore: checkpointStore!, gatedActionStore: gatedActionStore!, plans: deps.planApprovalStore! }) });
  deps.claimRecords = ownerClaimRecords({ contacts: app.contactStoreRef!, work: storage.workEntityStoreRef! });
  deps.editHeldPlan = createHeldPlanEditor({ checkpointStore: checkpointStore!, plans: deps.planApprovalStore! });
  const held = app.tier1HeldRef;
  app.tier1HeldRef = async (call) => { try { await held?.(call); } finally { await replaceDayRecords(call); } };
  storage.recipeStore.register(BY_A_RECIPE);
  const recipe = app.internalRegistryRef!.listByTier(2, { hidden: () => true }).find((entry) => entry.name.endsWith('/add-a-note'))!.name;
  const [publisher, slug] = recipe.split('/') as [string, string];
  execution.grantEntryStore!.set(OWNER_CONTRACT_ID, recipeGrantEntry(publisher, slug), true, Date.now());
  return { storage, app, execution, asks, block, deps, recipe, calendar };
};

let s: Awaited<ReturnType<typeof boot>>;
let script: Step[] = [];
let packets: string[] = [];
beforeAll(async () => {
  s = await boot();
  vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit): Promise<Response> => {
    const body = String(init?.body ?? '');
    // An earlier test's conversation may still go on: its calls are neither counted nor given this one's answers.
    const mine = body.includes(`${session} `);
    if (mine) packets.push(body);
    const next = (mine ? script.shift() : undefined) ?? says('Nothing more.');
    const content = JSON.stringify(typeof next === 'function' ? await next() : next);
    return new Response(JSON.stringify({ id: 'c', object: 'chat.completion', model: 'test-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}, 60_000);
afterAll(async () => { s?.app.chatOrchestratorRef?.turnQueue?.close(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await closeComposedServers(); });

type Found<T> = Exclude<T, undefined | null | false>;
const until = async <T>(look: () => T | Promise<T>, what: string): Promise<Found<T>> => {
  for (let i = 0; i < 400; i++) {
    const found = await look();
    if (found !== undefined && found !== null && found !== false) return found as Found<T>;
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  const seen = (await s.deps.store.listMessages(session)).map(({ role, content }) => `${role}: ${content.slice(0, 400)}`);
  throw new Error([`never: ${what}`, `${String(packets.length)} model calls, ${String(script.length)} answers left`, ...seen].join('\n'));
};
const settles = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

let count = 0;
let session = '';
beforeEach(async () => {
  for (const ask of s.asks()) await s.block.cancelAsk(ask.ask_id);
  session = `s${String(++count)}`;
  s.deps.store.createSession({ id: session, now: Date.now() });
  packets = []; script = [];
});

const titles = (kind: 'task' | 'note') =>
  (s.storage.db!.prepare(`SELECT title FROM data_${kind}`).all() as Array<{ title: string }>).map(({ title }) => title)
    .filter((title) => title.startsWith(`${session} `)).map((title) => title.slice(session.length + 1));
const made = () => [...titles('task'), ...titles('note')];
const t = (title: string): Call => ({ tool: 'work.create', args: { kind: 'task', title: `${session} ${title}` } });
const n = (title: string): Call => ({ tool: 'work.create', args: { kind: 'note', title: `${session} ${title}`, body: `About ${title}.` } });
const answersSaid = async () => (await s.deps.store.listMessages(session)).filter((message) => message.role === 'assistant')
  .map((message) => message.content);
const send = async (message: string, ...steps: Step[]) => {
  script = steps;
  await handleSend(s.deps, { session_id: session, message: `${session} ${message}`, picker_state: { current: 'self' } });
};
/** The reply is written, and what it asked for is out. */
const replied = async (text: string) => { await until(async () => (await answersSaid()).includes(text), `the reply "${text}"`); await settles(60); };
const lines = async () => (await s.deps.planApprovalStore!.listPending(session));
/** What this conversation's owner is asked now: the server is the file's, and earlier tests leave some waiting. */
const asks = () => s.asks().filter((ask) => shown(ask).includes(`${session} `));
const cardAsk = () => asks().find((ask) => isCardAsk(ask));
const shown = (ask: OpenAsk) => ask.message.plain?.text ?? ask.message.text;
const plan = async (title: string) => {
  const found = (await lines()).find((line) => (line.args as { title?: string }).title === `${session} ${title}`);
  if (found === undefined) throw new Error(`no open line "${title}"`);
  return found;
};
/** The app's Yes or No on one line, or with `card_plan_ids` on all it had drawn. */
const say = async (word: 'yes' | 'no', title: string, more: Record<string, unknown> = {}) =>
  (word === 'yes' ? handlePlanApprove : handlePlanCancel)(s.deps, { plan_id: (await plan(title)).plan_id, ...more });

/** A card of these lines, out. */
const card = async (...calls: Call[]): Promise<OpenAsk> => {
  await send('Add these.', asksFor(LOOKUP, ...calls), says('They wait for you.'));
  await replied('They wait for you.');
  return until(cardAsk, 'the card');
};
const answered = (ask: OpenAsk, option: string) => s.block.submitAnswer({ ask_id: ask.ask_id, option, via: 'ui' });
/** What the AI's last call was told became of each change. */
const told = () => {
  const { messages } = JSON.parse(packets.at(-1)!) as { messages: Array<{ content: string }> };
  const { prior_tool_calls: calls = [] } = JSON.parse(messages.at(-1)!.content) as {
    prior_tool_calls?: Array<{ args: { title?: string }; status: string; reason?: string }> };
  return calls.filter(({ args }) => args.title !== undefined)
    .map(({ args, status, reason }) => [args.title!.slice(session.length + 1), status === 'ok' ? 'made' : reason]);
};
/** The turn that waits or runs, as the app lists it. */
const goingOn = async () => (await s.app.chatOrchestratorRef!.turnQueue!.snapshot(session)).turns
  .find(({ status }) => status === 'queued' || status === 'running');
/** The conversation's follow-ups that have run, silent ones too. */
const followUps = () => (s.storage.db!.prepare("SELECT status FROM chat_turn_queue WHERE session_id = ? AND family = 'held_result'").all(session) as
  Array<{ status: string }>).filter(({ status }) => status === 'completed').length;

describe('D-433 — a reply\'s changes on one approval', () => {
  it('changes of different kinds, over two rounds, are asked once when the reply is finished; a yes makes each once', async () => {
    await send('Add these.', asksFor(LOOKUP, t('Buy shoes'), n('Route')), () => {
      expect(asks()).toEqual([]); // nothing is out while the reply goes on
      return Promise.resolve(asksFor(t('Call the plumber')));
    });
    // Every call of the second round waits, so the reply ends there, and names what the first left waiting too.
    await replied('Waiting for your approval: Add a task; Add a note. Once you answer it, this conversation carries on by itself.');
    expect(asks()).toHaveLength(1);
    const ask = cardAsk()!;
    for (const title of ['Buy shoes', 'Route', 'Call the plumber']) expect(shown(ask)).toContain(`${session} ${title}`);
    expect(new Set((await lines()).map((line) => line.hold?.card)).size).toBe(1);
    expect((await lines())[0]!.hold?.card).toMatch(/^card:/);
    expect(made()).toEqual([]);

    script = [says('All three are in.')];
    const before = packets.length;
    expect(await answered(ask, 'approve')).toBe('answered');
    expect(made().sort()).toEqual(['Buy shoes', 'Call the plumber', 'Route']);
    await replied('All three are in.');
    // The conversation went on once, holding what became of each.
    expect(packets).toHaveLength(before + 1);
    expect(told()).toEqual([['Buy shoes', 'made'], ['Route', 'made'], ['Call the plumber', 'made']]);
    expect(asks()).toEqual([]);
  });

  it('its lines stand in the order the AI wrote them, however long each takes to be put up', async () => {
    const store = s.deps.planApprovalStore!, put = store.put.bind(store);
    let slow = 60;
    const spy = vi.spyOn(store, 'put').mockImplementation(async (plan) => { const wait = slow; slow = 0; await settles(wait); return put(plan); });
    const ask = await card(t('Buy shoes'), n('Route'), t('Call the plumber')).finally(() => { spy.mockRestore(); });
    expect(shown(ask)).toMatch(/1\. [^\n]*Buy shoes\n\s*2\. [^\n]*Route[^\n]*\n\s*3\. [^\n]*Call the plumber/u);
    expect((await lines()).map((line) => (line.args as { title: string }).title.slice(session.length + 1))).toEqual(['Buy shoes', 'Route', 'Call the plumber']);
  });

  it('a line answered in the app while the reply goes on is not asked for again, and what was refused is never made', async () => {
    await send('Add these.', asksFor(LOOKUP, t('Buy shoes'), n('Route'), t('Call the plumber'), n('Kit')), async () => {
      await say('yes', 'Buy shoes');
      await say('no', 'Route');
      expect(made()).toEqual(['Buy shoes']);
      return says('Two are left.');
    });
    await replied('Two are left.');
    const ask = cardAsk()!;
    expect(asks()).toHaveLength(1);
    expect(shown(ask)).not.toContain('Buy shoes');
    expect(shown(ask)).not.toContain('Route');
    await answered(ask, 'approve');
    expect(made().sort()).toEqual(['Buy shoes', 'Call the plumber', 'Kit']);
  });

  it('a no to one line leaves the others waiting, and a yes to all passes over it', async () => {
    const ask = await card(t('Buy shoes'), n('Route'), t('Call the plumber'));
    await say('no', 'Route');
    await settles(150); // what closes an approval comes after the answer
    expect(made()).toEqual([]);
    expect(await lines()).toHaveLength(2);
    expect(cardAsk()?.ask_id).toBe(ask.ask_id);
    expect(await answered(ask, 'approve')).toBe('answered');
    expect(made().sort()).toEqual(['Buy shoes', 'Call the plumber']);
    await until(async () => (await lines()).length === 0, 'every line answered');
  });

  it('the app\'s "Yes to all" answers the lines it had drawn, in the card\'s order, and no other', async () => {
    await card(t('Buy shoes'), t('Call the plumber'), t('Pack the bag'));
    const drawn = [(await plan('Call the plumber')).plan_id, (await plan('Buy shoes')).plan_id];
    await say('yes', 'Buy shoes', { card_plan_ids: drawn });
    expect(titles('task')).toEqual(['Buy shoes', 'Call the plumber']);
    expect((await lines()).map((line) => (line.args as { title: string }).title)).toEqual([`${session} Pack the bag`]);
    expect(cardAsk()).toBeDefined();
    // The last line closes the approval wherever it was sent, and says why.
    const cancelled = vi.spyOn(s.block, 'cancelAsk');
    await say('no', 'Pack the bag');
    await until(() => cardAsk() === undefined, 'the approval closed');
    expect(cancelled.mock.calls.map(([, opts]) => opts?.note)).toContain(CARD_ANSWERED_NOTE);
    cancelled.mockRestore();
    expect(titles('task')).toEqual(['Buy shoes', 'Call the plumber']);
  });

  it('"Allow in this chat" on a card of one kind: its lines are made, and the next one is not asked about', async () => {
    await card(t('Buy shoes'), t('Call the plumber'));
    script = [says('Both are in.')];
    await say('yes', 'Buy shoes', { card_plan_ids: (await lines()).map((line) => line.plan_id), always_allow: true });
    expect(titles('task')).toEqual(['Buy shoes', 'Call the plumber']);
    await replied('Both are in.');
    await send('One more.', asksFor(t('Pack the bag')), says('That is in too.'));
    await replied('That is in too.');
    expect(titles('task')).toEqual(['Buy shoes', 'Call the plumber', 'Pack the bag']);
    expect(asks()).toEqual([]);
    // Another kind still asks. Where the first line does not offer that answer, it is refused, and none of the others is made.
    const ran: Call = { tool: 'episode.record', args: { day: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
      records: [{ title: `${session} Ran 6 km`, outcome: 'done' }] } };
    await send('Two more.', asksFor(LOOKUP, ran, n('Route')), says('They wait.'));
    await replied('They wait.');
    const day = (await lines()).filter((line) => line.tool === 'episode.record');
    expect(day).toHaveLength(1);
    const drawn = (await lines()).map((line) => line.plan_id);
    expect(drawn[0]).toBe(day[0]!.plan_id);
    await expect(handlePlanApprove(s.deps, { plan_id: drawn[0], card_plan_ids: drawn, always_allow: true })).rejects.toThrow('no longer offers');
    expect(await lines()).toHaveLength(2);
    expect(titles('note')).toEqual([]);
  });

  it('"No to all" in the app refuses every line it had drawn', async () => {
    await card(t('Buy shoes'), n('Route'));
    await say('no', 'Buy shoes', { card_plan_ids: (await lines()).map((line) => line.plan_id) });
    expect(made()).toEqual([]);
    expect(await lines()).toEqual([]);
    await until(() => asks().length === 0, 'the approval closed');
  });

  it('"One by one" makes each line an approval of its own, answered by itself, and none twice', async () => {
    const ask = await card(t('Buy shoes'), n('Route'), t('Call the plumber'));
    await answered(ask, 'one_by_one');
    expect(made()).toEqual([]);
    const own = await until(() => asks().length === 3 && asks(), 'an approval each');
    expect(own.some((each) => isCardAsk(each))).toBe(false);
    for (const each of own) await answered(each, shown(each).includes('Route') ? 'deny' : 'approve');
    expect(made().sort()).toEqual(['Buy shoes', 'Call the plumber']);
    expect(await answered(ask, 'approve')).not.toBe('answered');
    expect(made().sort()).toEqual(['Buy shoes', 'Call the plumber']);
  });

  it('a no to one line and a yes to all at the same moment: the line is made or refused, never both', async () => {
    for (const first of ['no', 'yes'] as const) {
      const ask = await card(t(`Shoes ${first}`), n(`Route ${first}`));
      const { plan_id } = await plan(`Route ${first}`);
      const no = () => handlePlanCancel(s.deps, { plan_id }).catch(() => undefined);
      await (first === 'no' ? Promise.all([no(), answered(ask, 'approve')]) : Promise.all([answered(ask, 'approve'), no()]));
      const { status } = (await s.deps.planApprovalStore!.get(plan_id))!;
      expect(titles('task')).toContain(`Shoes ${first}`);
      expect(titles('note').filter((title) => title === `Route ${first}`)).toHaveLength(status === 'cancelled' ? 0 : 1);
    }
  });

  it('the conversation goes on once the last line is answered, not after each', async () => {
    await card(t('Buy shoes'), n('Route'));
    const before = packets.length;
    await say('yes', 'Buy shoes');
    // The app lists this turn as one that says nothing, so it shows no row to stop and no answer to wait for.
    expect((await until(goingOn, 'the first line\'s turn')).quiet).toBe(true);
    await until(() => followUps() === 1, 'the first line\'s follow-up');
    expect(packets).toHaveLength(before);
    script = [says('One is in, one is not.')];
    await say('no', 'Route');
    expect(await until(goingOn, 'the last line\'s turn')).not.toHaveProperty('quiet');
    await replied('One is in, one is not.');
    expect(packets).toHaveLength(before + 1);
    expect(told()).toEqual([['Buy shoes', 'made'], ['Route', 'plan_cancelled']]);
  });

  it('the owner\'s next message brings what became of the lines answered so far, and the rest comes once', async () => {
    await card(t('Buy shoes'), n('Route'));
    await say('yes', 'Buy shoes');
    await until(() => followUps() === 1, 'the first line\'s follow-up');
    await send('Is the first one in?', says('It is.'));
    await replied('It is.');
    expect(told()).toEqual([['Buy shoes', 'made']]);
    expect(packets.at(-1)).toContain('have settled since your last answer');
    const before = packets.length;
    script = [says('And the route.')];
    await say('yes', 'Route');
    await replied('And the route.');
    expect(packets).toHaveLength(before + 1);
    expect(told()).toEqual([['Route', 'made']]);
    expect(made().sort()).toEqual(['Buy shoes', 'Route']);
  });

  it('the same change asked for again in the reply is no second line, and the card still takes others', async () => {
    await send('Add these.', asksFor(LOOKUP, t('Buy shoes')), asksFor(LOOKUP, t('Buy shoes')), asksFor(LOOKUP, n('Route')), says('Two wait.'));
    await replied('Two wait.');
    expect(await lines()).toHaveLength(2);
    await answered(cardAsk()!, 'approve');
    expect(made().sort()).toEqual(['Buy shoes', 'Route']);
  });

  it('a card with ten lines takes no more: the next change waits until they are answered', async () => {
    const ten = Array.from({ length: CHAT_CARD_LINES_MAX }, (_, i) => t(`Line ${String(i + 1)}`));
    await send('Add these.', asksFor(LOOKUP, ...ten), asksFor(LOOKUP, n('One more')), says('Ten wait.'));
    await replied('Ten wait.');
    expect(await lines()).toHaveLength(CHAT_CARD_LINES_MAX);
    expect(packets.at(-1)).toContain('not_asked_yet');
    expect(asks()).toHaveLength(1);
  });

  it('what is asked on its own waits until the card is answered', async () => {
    await send('Add these.', asksFor(LOOKUP, t('Buy shoes')), asksFor(LOOKUP, { tool: s.recipe, args: { title: `${session} By a recipe` } }), says('One waits.'));
    await replied('One waits.');
    expect(packets.at(-1)).toContain('not_asked_yet');
    expect(asks()).toHaveLength(1);
    await answered(asks()[0]!, 'approve');
    expect(made()).toEqual(['Buy shoes']);
  });

  it('in a messenger too: one approval, and one reply once the last line is answered', async () => {
    const source = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as ExecutionSource;
    const ended: unknown[] = [];
    const stop = s.app.onChatHeldResultTurnEnded!((turn) => { if (turn.session_id === session) ended.push(turn.source); });
    script = [asksFor(LOOKUP, t('Buy shoes'), n('Route')), says('Two wait.')];
    const chat = s.app.chatOrchestratorRef!, queue = chat.turnQueue!, text = `${session} Add these.`;
    queue.register('test_messenger', (_command, turn, assertActive, complete) => chat.runMessengerTurn({
      channel: { surface: 'telegram', onInbound() {}, async deliver() {} } as unknown as Channel, sessionStore: chat.sessionStore,
      inbound: { surface: 'telegram', session_id: session, text, from: '42', source, dispatch_depth: 0, ts: Date.now() } as unknown as ChannelInbound,
      queue_turn_id: turn, assert_active: assertActive, complete_turn: complete }));
    await queue.submit({ family: 'test_messenger', session_id: session, message: text, input: {} }, `telegram:${session}`);
    const ask = await until(cardAsk, 'the card');
    await say('no', 'Route');
    await until(() => followUps() === 1, 'the first line\'s follow-up');
    expect(ended).toEqual([]);
    script = [says('Only the shoes.')];
    await s.block.submitAnswer({ ask_id: ask.ask_id, option: 'approve', via: 'telegram' });
    await replied('Only the shoes.');
    await until(() => ended.length > 0, 'the reply sent there');
    expect(ended).toEqual([source]);
    expect(told()).toEqual([['Route', 'plan_cancelled'], ['Buy shoes', 'made']]);
    expect(made()).toEqual(['Buy shoes']);
    stop();
  });

  it('a day told again replaces its line, on the card and once it is out', async () => {
    const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const record = (...done: string[]): Call => ({ tool: 'episode.record',
      args: { day, records: done.map((title) => ({ title: `${session} ${title}`, outcome: 'done' })) } });
    const records = async () => (await lines()).filter((line) => line.tool === 'episode.record')
      .map((line) => (line.args as { records: unknown[] }).records.length);
    await send('I ran.', asksFor(LOOKUP, record('Ran 5 km'), t('Buy shoes')), asksFor(LOOKUP, record('Ran 5 km', 'Piano')), says('Two wait.'));
    await replied('Two wait.');
    expect(await records()).toEqual([2]);
    const ask = cardAsk()!;
    await send('And I swam.', asksFor(record('Ran 5 km', 'Piano', 'Swam')));
    await until(() => asks().length === 2, 'the later record\'s own approval');
    await until(async () => (await records()).length === 1, 'the earlier one withdrawn');
    expect(await records()).toEqual([3]);
    // The older approval's yes is for what it showed and still waits: the task alone.
    await answered(ask, 'approve');
    expect(titles('task')).toEqual(['Buy shoes']);
    expect(await records()).toEqual([3]);
  });

  it('a yes with a changed fact keeps the changed one', async () => {
    const fact = (text: string): Call => ({ tool: 'memory.write', args: { summary: `${session} ${text}` } });
    await card(fact('The spare key is with Ana'), t('Buy shoes'));
    const { plan_id } = (await lines()).find((line) => line.tool === 'memory.write')!;
    await handlePlanApprove(s.deps, { plan_id, edited_args: { summary: `${session} The spare key is with Ben` } });
    const kept = () => (s.storage.db!.prepare('SELECT data FROM user_memory').all() as Array<{ data: string }>).map(({ data }) => data)
      .filter((data) => data.includes(`${session} `));
    expect(kept()).toHaveLength(1);
    expect(kept()[0]).toContain('with Ben');
    await answered(cardAsk()!, 'approve');
    expect(kept()).toHaveLength(1);
    expect(titles('task')).toEqual(['Buy shoes']);
  });

  it('a server that stops before the reply is finished asks for each change on its own', async () => {
    let resume: (step: AIOutput) => void = () => undefined;
    await send('Add these.', asksFor(LOOKUP, t('Buy shoes'), n('Route')), () => new Promise((resolve) => { resume = resolve; }));
    await until(async () => (await lines()).length === 2, 'both lines');
    expect(asks()).toEqual([]);
    // What the next start does with holds nobody was asked about.
    const { checkpointStore, gatedActionStore } = s.execution.executeDeps;
    await sweepAwaitingCheckpoints({ checkpointStore: checkpointStore!, gatedActionStore: gatedActionStore!, auditLog: s.storage.auditLog,
      notifier: s.block, listUnresolvedAsks: () => s.block.listUnresolvedAsks() } as Parameters<typeof sweepAwaitingCheckpoints>[0]);
    expect(asks()).toHaveLength(2);
    for (const ask of asks()) await answered(ask, shown(ask).includes('Route') ? 'deny' : 'approve');
    expect(made()).toEqual(['Buy shoes']);
    resume(says('Done.'));
    await replied('Done.');
    expect(asks()).toEqual([]);
  });
});

/** A change by its title, named so; `after`: the one it waits for. */
const named = (call: Call, after?: string): Call =>
  ({ ...call, name: String(call.args.title).slice(session.length + 1), ...(after === undefined ? {} : { after }) });
const systemPrompt = (packet: string | undefined) => (JSON.parse(packet!) as { messages: Array<{ content: string }> }).messages[0]!.content;

describe('D-433 §4 — a change that must wait for another', () => {
  const WAITS = 'Waiting for your approval: Add a task; Add a note. Once you answer it, this conversation carries on by itself with what comes after it: Add a task.';

  it('is not on the card: the closing line names it, and it is asked for once the card is answered', async () => {
    // In one answer, the one that waits first; nothing else is asked of the model: the reply ends there.
    await send('Buy the paint, and once that is in, paint the door. Note the colour too.',
      asksFor(named(t('Paint the door'), 'Buy the paint'), named(t('Buy the paint')), named(n('The colour'))));
    await replied(WAITS);
    expect(packets).toHaveLength(1);
    expect(asks()).toHaveLength(1);
    expect(shown(cardAsk()!)).not.toContain('Paint the door');
    expect((await lines()).map((line) => (line.args as { title: string }).title.slice(session.length + 1)).sort()).toEqual(['Buy the paint', 'The colour']);

    script = [asksFor(named(t('Paint the door')))];
    expect(await answered(cardAsk()!, 'approve')).toBe('answered');
    await until(async () => (await answersSaid()).includes('Done: Add a task; Add a note. Waiting for your approval: Add a task. Once you answer it, this conversation carries on by itself.'), 'the second ask');
    expect(made().sort()).toEqual(['Buy the paint', 'The colour']); // the door is asked for, and not made yet
    expect(shown(await until(() => asks()[0], 'its ask'))).toContain('Paint the door');
    script = [says('All three are in.')];
    await say('yes', 'Paint the door');
    await replied('All three are in.');
    expect(made().sort()).toEqual(['Buy the paint', 'Paint the door', 'The colour']);
  });

  it('falls away when the owner declines the one it follows', async () => {
    await send('Buy the paint, and once that is in, paint the door.', asksFor(named(t('Buy the paint')), named(t('Paint the door'), 'Buy the paint')));
    await until(() => asks()[0], 'the ask');
    script = [says('Then I leave the door as it is.')];
    await say('no', 'Buy the paint');
    await replied('Then I leave the door as it is.');
    expect(told()).toContainEqual(['Buy the paint', 'plan_cancelled']);
    expect(made()).toEqual([]);
    expect(asks()).toEqual([]);
  });

  it('asked for in a later step of the reply, under a name it got wrong, it still waits', async () => {
    await send('Buy the paint, and once that is in, paint the door.', asksFor(LOOKUP, named(t('Buy the paint'))),
      asksFor(LOOKUP, named(t('Paint the door'), 'the paint')), says('The door comes after the paint.'));
    await replied('The door comes after the paint.');
    expect(told()).toContainEqual(['Paint the door', 'not_asked_yet']);
    expect(shown(await until(() => asks()[0], 'the ask'))).not.toContain('Paint the door');
    expect(await lines()).toHaveLength(1);
  });

  it('a name on no other change goes back to the AI before anything is asked', async () => {
    await send('Paint the door.', asksFor(named(t('Paint the door'), 'Buy the paint')), () => {
      expect(told()).toEqual([['Paint the door', 'invalid_args']]);
      return Promise.resolve(asksFor(named(t('Paint the door'))));
    });
    await until(() => asks()[0], 'the ask');
    expect((await lines()).map((line) => (line.args as { title: string }).title)).toEqual([`${session} Paint the door`]);
  });

  it('the AI is told of the marks, and with the card switched off neither told nor heard', async () => {
    await send('Hello.', says('Hello to you.'));
    await replied('Hello to you.');
    expect(systemPrompt(packets[0])).toContain('Put every change the message calls for in the same "tool_calls"');
    const on = s;
    vi.stubEnv('RECUED_CHAT_ONE_CARD', '0');
    try {
      s = await boot();
      s.deps.store.createSession({ id: session, now: Date.now() });
      packets = [];
      await send('Buy the paint, and once that is in, paint the door.', asksFor(named(t('Paint the door'), 'Buy the paint'), named(t('Buy the paint'))));
      await replied('Waiting for your approval: Add a task. Once you answer it, this conversation carries on by itself.');
      // As before D-433: a round's changes of one kind are asked together, whatever stands beside them.
      expect(systemPrompt(packets[0])).not.toContain('"after"');
      expect((await lines()).map((line) => [(line.args as { title: string }).title.slice(session.length + 1), line.hold?.card]).sort())
        .toEqual([['Buy the paint', undefined], ['Paint the door', undefined]]);
      s.app.chatOrchestratorRef?.turnQueue?.close();
    } finally { s = on; vi.stubEnv('RECUED_CHAT_ONE_CARD', ''); }
  });
});

describe('a change of an event on the calendar', () => {
  const start = Date.UTC(2027, 0, 7, 10), day = 86_400_000;
  const added = async () => {
    const { source_id } = await s.calendar.kernelDispatchers.calendarCreate!({ slug: 'local', calendar_id: 'local', event: { calendar_id: 'local',
      summary: `${session} Accounts with Olga`, description: '', start_at: start, end_at: start + 3_600_000, timezone: 'UTC', is_all_day: false, status: 'confirmed' } } as never);
    return () => s.calendar.listLive().find(({ slug }) => slug === 'local')!.table.get(source_id)!;
  };
  const search: Call = { tool: 'calendar.search', args: { query: 'Accounts' } };

  it('named by the id its search shows first, it stands on the card by its name, and is made (D-336 §56)', async () => {
    const event = await added();
    await send('Move the accounts to Friday, and remind me to tell Olga.', asksFor(search),
      asksFor({ tool: 'calendar.update', args: { source_id: event().record_id, start_at: start + day, end_at: start + day + 3_600_000 } }, t('Tell Olga')));
    const ask = await until(cardAsk, 'the card');
    expect(shown(ask)).toContain(`${session} Accounts with Olga`);
    await answered(ask, 'approve');
    expect(event().event.start_at).toBe(start + day);
    expect(made()).toEqual(['Tell Olga']);
  });

  it('that cannot be looked at before it is asked for is not asked for, and the AI reads why', async () => {
    const event = await added();
    await send('Put all of this in its place.', asksFor(search),
      asksFor({ tool: 'calendar.update', args: { source_id: event().source_id, location: 'Room 5, '.repeat(9000) } }), says('That is too long for a place.'));
    await replied('That is too long for a place.');
    expect(packets.at(-1)).toContain('This change is too large to review safely. Use a smaller change.');
    expect(await lines()).toEqual([]);
    expect(asks()).toEqual([]);
  });
});

describe('D-433 §3 — what goes on a card', () => {
  it('every built-in change, except what may reach others and what the owner reads each time', () => {
    const alone = ['recipe.run', 'recipe.schedule', 'recipe.stop', 'recipe.stop_allowing', 'goal.start', 'goal.tell'];
    const changes = TIER1_TOOL_NAMES.filter((tool) => TIER1_TOOL_DESCRIPTORS[tool].classification !== 'read');
    expect([...CHAT_CARD_TOOLS, ...alone].sort()).toEqual([...changes].sort());
  });

  it('asked for in the owner\'s own chat, while nothing else waits for them', () => {
    const app = { channel: 'chat', actor: 'user_self' } as ExecutionSource;
    const telegram = { channel: 'messenger', actor: 'user_self', vendor: 'telegram', from: '42' } as ExecutionSource;
    const open = new Map<string, unknown>(), untold = new Map<string, unknown>();
    expect(openCard(open, CHAT_MAIN_TURN_SYSTEM_PROMPT)).toContain('"after"');
    expect(mayHaveCard(app)).toBe(true);
    expect(mayHaveCard(telegram)).toBe(true);
    expect(cardTakes(open, 'work.create')).toBe(true);
    expect(cardTakes(open, 'recipe.run')).toBe(false);
    // ⛔ Not while the AI was not told how one change names the one it must wait for.
    expect(openCard(untold, 'Answer in one line.')).toBeUndefined();
    expect(cardTakes(untold, 'work.create')).toBe(false);
    for (const other of [{ ...app, contract_id: 'c1' }, { ...telegram, actor: 'contracted_user', contract_id: 'c1' },
      { channel: 'mcp', actor: 'ai_app', contract_id: 'c1' }, { channel: 'schedule', actor: 'user_self', prompt_schedule: { id: 'p1' } },
      goalTurnSource({ goal_id: 'g1', wake_id: 'w1', uses: { packs: [] } } as never, { chat_session_id: 'chat', turn_id: 'turn' })]) {
      expect(mayHaveCard(other as unknown as ExecutionSource)).toBe(false);
    }
    noteWaitingInTurn(open, 'recipe.run', 'run-1');
    expect(cardTakes(open, 'work.create')).toBe(false);
  });
});
