/** D-347 §18 (2026-12-24) — a conversation's note gets written, from the owner's own words, and an evening writes none of its
 *  day. The owner: "fix", shown a chat that still read August's note in December, its rules all Recued's own steps for one
 *  evening.
 *
 *  - A note that a quick message cut short is written once that message is answered, though it needed no lookup.
 *  - What a note is written from holds no line of Recued's: not a close's steps, not an approval's answer.
 *  - An evening's close writes no note of its day, though it recalled something: the record keeps the day, and what the
 *    evening looked up goes with it. What the owner said that day is read once, alone, for what still matters after it.
 *
 *  Turns through the REAL orchestrator, closings and chat store; the model alone is a stub, a note's call told apart by its
 *  packet (`tool_results_since`) and the reading of a day's words by its own (`emit.keep`). */
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatPriorToolCall, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { planApproval } from '@recued/gateway';

import { closingFollowUpNote, withoutDayNotice } from '../chat-closing-day.js';
import { __clearWordsToRead, clearWordsToRead, RECORDED_DAY_INSTRUCTION, RECORDED_DAY_INTENT, wordsToRead, keepWordsToRead, noteWithRecordedDay,
  parseRecordedDay } from '../chat-recorded-day.js';
import { APP_DAY_SESSION_ID, appendNotice } from '../chat-notices.js';
import { createChatOrchestrator, HELD_RESULT_TURN_NOTE } from '../chat-orchestrator.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages, NO_NEW_MESSAGE_BRIEF_GUIDANCE, OWN_REQUEST_BRIEF_GUIDANCE, UNFOLDED_MESSAGE_BYTES,
  UNFOLDED_MESSAGE_LIMIT } from '../chat-rolling-brief.js';
import { EVENING_MS, sourceReadLeftBehind, withoutDayReads } from '../chat-turn-carry.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

const at = (iso: string): number => Date.parse(iso);
const TELEGRAM = 'telegram-owner';
type Call = { readonly tool: string; readonly args?: Readonly<Record<string, unknown>> };
/** What the model does in a turn: its calls, round by round, then what it answers. */
interface Script { readonly rounds?: ReadonlyArray<readonly Call[]>; readonly says?: string }

const tool = (name: string, classification: 'read' | 'write'): ToolEntry => ({ name, tier: 1, picker_target: 'self', classification,
  summary: name, args_schema: { type: 'object', properties: {} } }) as never;
const TOOLS = [tool('situation.query', 'read'), tool('fixture.lookup', 'read'), tool('recall.search', 'read'), tool('episode.record', 'write'),
  tool('work.update', 'write')];
const READ: Call = { tool: 'situation.query' };
const LOOKUP: Call = { tool: 'fixture.lookup' };
/** Something looked up in what was said before: it marks its turn, as the real search does. */
const RECALL: Call = { tool: 'recall.search' };
const MOVE: Call = { tool: 'work.update' };
const record = (day: string): Call => ({ tool: 'episode.record', args: { day, records: [{ title: 'Big shop', outcome: 'done' }] } });
const done = (call: Call): ChatPriorToolCall => ({ tool_name: call.tool, tier: 1, args: call.args ?? {}, status: 'ok', result: { ok: true },
  started_at: 9e15, completed_at: 9e15 });
const NOTE = { intent: 'Compare the two boiler quotes', constraints: ['Never call before 10.'], pending: ['Ask Bob for a third'], findings: ['Quote A is 2,400.'], completed: [] };

let conversations = 0;
const conversation = (base: string = TELEGRAM, options: { holdNotes?: boolean; holdReadings?: boolean; recordRuns?: boolean; lookup?: string; approvals?: boolean;
  keeps?: readonly unknown[]; noticesHere?: boolean } = {}) => {
  // The app's own day chat is told by its id; any other is a session of its own, as what waits is kept by session.
  const sid = base === APP_DAY_SESSION_ID ? base : `${base}-${String(++conversations)}`;
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db); store.setRollingBriefEnabled(true); store.createSession({ id: sid });
  const recorded = new Set<string>();
  /** The real approvals list, for a test of what a record still waiting changes. */
  const plans = options.approvals === true ? planApproval.createPlanApprovalStore() : undefined;
  let clock = at('2026-11-07T12:00:00Z'); let id = 0; let script: Script = {}; let round = 0;
  const registry = { list: () => TOOLS, listByTier: () => TOOLS, getByName: (name: string) => TOOLS.find((t) => t.name === name) ?? null,
    subscribeRefresh: () => () => {}, dispatch: async (name: string, args: unknown, context: { turn_state?: Map<string, unknown> }) => {
      if (name === 'recall.search') {
        const turn = context.turn_state!.get('d213.recall.turn-state.v1') as { returned_item_ids: Set<string> };
        turn.returned_item_ids.add('r-1');
        return { ok: true, result: { matches: [{ text: 'Ana keeps her gym days to herself.' }] } };
      }
      if (name === 'work.update' || (name === 'episode.record' && options.recordRuns !== true)) {
        return { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval.' };
      }
      if (name === 'episode.record') recorded.add((args as { day: string }).day);
      return { ok: true, result: { from: name, note: name === LOOKUP.tool ? options.lookup ?? 'The levy is 318 units.' : 'Two things are open.' } };
    } } as unknown as InternalToolRegistry;
  /** Each turn's main packets; each note's packet with its instruction; and each reading of a day's words. */
  const packets: Array<Array<Record<string, unknown>>> = [];
  const notes: Array<{ packet: Record<string, unknown>; told: string }> = [];
  const readings: Array<{ packet: Record<string, unknown>; told: string }> = [];
  let ended = 0; let answered = (): void => {}; const shown: string[] = []; const running: Array<Promise<unknown>> = [];
  const hear = (event: unknown) => {
    const heard = event as { kind?: string; delta?: string; event?: { kind?: string } };
    if (heard.event?.kind === 'recued.rolling_brief.trail') ended += 1;
    if (heard.kind === 'chat.token_streamed') shown.push(String(heard.delta));
    if (heard.kind === 'chat.message_complete') answered();
  };
  let release = (): void => {};
  let held = options.holdNotes === true || options.holdReadings === true ? new Promise<void>((resolve) => { release = resolve; }) : undefined;
  const orchestratorOf = () => createChatOrchestrator({ chatStore: store, registry, mintId: () => `id-${String(++id)}`, now: () => (clock += 1),
    serverTimeZone: () => 'Europe/Dublin', selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'local' }, broadcast: { emit: hear },
    getClosingRecords: () => ({ recorded: (day: string) => (recorded.has(day) ? [{}] : []) }) as never,
    ...(plans !== undefined ? { planApprovalStore: plans } : {}), noticesHere: () => options.noticesHere === true,
    executeAiCall: async (_manifest, input, opts) => {
      const packet = JSON.parse(String(input['llm.prompt'])) as Record<string, unknown>;
      const reading = 'keep' in ((packet.emit ?? {}) as object);
      if (reading || 'tool_results_since' in packet) {
        (reading ? readings : notes).push({ packet, told: String(input['llm.system_prompt']) });
        // As a provider's request does: it ends when its caller cancels it.
        if (held && (reading || options.holdNotes === true)) {
          await Promise.race([held, new Promise((_, reject) => {
            opts?.signal?.addEventListener('abort', () => reject(new Error('LLM call was cancelled')), { once: true });
          })]);
        }
        return { body: reading ? { keep: options.keeps?.[readings.length - 1] ?? [BUDGET] }
          : { intent: 'The boiler', constraints: ['A rule of theirs.'], pending: [], findings: ['A fact.'], completed: [] } } as never;
      }
      packets.at(-1)!.push(packet);
      const calls = script.rounds?.[round] ?? []; round += 1;
      return { body: { response: calls.length > 0 ? '' : script.says ?? 'Done.', events: [], tool_calls: calls.map((c) => ({ tool: c.tool, args: c.args ?? {} })) } };
    } });
  let orchestrator = orchestratorOf();
  const send = async (message: string, does: Script = {}, extra: Record<string, unknown> = {}) => {
    script = does; round = 0; packets.push([]); const mine = packets.at(-1)!;
    // A direct call returns once the turn's note is written; its answer is out before that, as the queue counts it.
    const reply = new Promise<void>((resolve) => { answered = resolve; });
    const run = orchestrator.runTurn({ session_id: sid, message, picker_state: { current: 'self' }, ...extra } as never);
    running.push(run);
    await Promise.race([reply, run]); await new Promise((resolve) => { setImmediate(resolve); });
    return mine;
  };
  /** The owner's yes to a call the conversation held: the turn that carries on holding it, made. */
  const approve = (call: Call, does: Script = {}) => {
    if (call.tool === 'episode.record') recorded.add(String(call.args!.day));
    for (const plan of plans?.listPending(sid) ?? []) plans!.resolve(plan.plan_id, 'approved', clock);
    return send(`${HELD_RESULT_TURN_NOTE}\nApproved: Record your day.`, does, { held_results: [done(call)] });
  };
  return { sid, store, send, approve, waiting: () => (plans?.listPending(sid) ?? []).map((plan) => plan.tool), notes, readings, recorded, shown, at: (iso: string) => { clock = at(iso); },
    /** The evening's question goes out, as Telegram's one conversation holds it. */
    asks: async (day: string) => { await appendNotice({ chatStore: store, signature: { server_kind: 'recued', version: 'test', instance_id: 'local' } }, sid, 'telegram',
      { title: `Close the day · ${day}`, text: 'Reply to this with what you did.' }, clock); },
    /** Until every turn so far has closed, note or none. */
    closed: async () => { await Promise.all(running); },
    /** How many turns ran a closing step. */
    closings: () => ended,
    end: async () => { held = undefined; release(); await Promise.all(running); db.close(); },
    kept: async () => JSON.parse((await store.readSessionBrief(sid)) ?? 'null') as Record<string, unknown> | null,
    /** What rides raw to the next turn, by tool. */
    rides: async () => (JSON.parse((await store.readSessionCarry!(sid)) ?? '[]') as ChatPriorToolCall[]).map((c) => c.tool_name),
    restart: () => { __clearUnfoldedUserMessages(); __clearSessionBriefs(); __clearWordsToRead(); orchestrator = orchestratorOf(); },
    release: () => { held = undefined; release(); } };
};
type Conversation = ReturnType<typeof conversation>;
const evening = (message: string, day = 'Sat 7 Nov') =>
  ({ model_message: JSON.stringify({ reply_to: { message_id: 'n', role: 'notice', text: `Close the day · ${day}\nDue\n1. Big shop` }, message }) });
const BUDGET = 'The trip in May may cost 1,250 euros all in.';
/** As it is kept: with the day it was said. */
const KEPT = `${BUDGET} (said on Sat 7 Nov 2026)`;
const REPLY = 'Big shop done, 40 minutes round the park.';

beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); __clearWordsToRead(); });

describe('D-347 §18 — a note that a quick message cut short is written once that message is answered', () => {
  it('"Thanks." takes the results raw, and its own turn writes the note they were owed', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true });
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    // The first note is still being written: the quick message is answered at once, holding what it was to be written from.
    const thanks = await c.send('Thanks.', { says: 'Any time.' });
    expect(thanks).toHaveLength(1);
    // Its answer is out, once, while the note it owes is still to be written.
    expect(c.shown.filter((text) => text === 'Any time.')).toHaveLength(1);
    expect(await c.kept()).toBeNull();
    expect(JSON.stringify(thanks[0]!.prior_tool_calls)).toContain('situation.query');
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ intent: 'The boiler' }));
    expect(c.notes).toHaveLength(2);
    expect(JSON.stringify(c.notes[1]!.packet.tool_results_since)).toContain('situation.query');
    await vi.waitFor(async () => expect(await c.rides()).toEqual([]));
    // The turn after it opens with the note, not with the read as if it were current; and it owes nothing more.
    const next = await c.send('What about the plumber?');
    expect((next[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['context.brief']);
    await c.send('Good night.');
    expect(c.notes).toHaveLength(2);
    await c.end();
  });

  it('a burst of them: each is answered at once, and the note is written after the last', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true });
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    for (const quick of ['Thanks.', 'Great.', 'Good night.']) expect(await c.send(quick)).toHaveLength(1);
    expect(await c.kept()).toBeNull();
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ intent: 'The boiler' }));
    await c.end();
  });

  it('a full list of what they said is written down too, so the next thing they say does not drop off its end', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true });
    for (let n = 1; n < UNFOLDED_MESSAGE_LIMIT; n += 1) await c.send(`Thing ${String(n)} to remember.`);
    await c.send('Look it up.', { rounds: [[LOOKUP]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    await c.send('Thanks.');
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ intent: 'The boiler' }));
    expect((c.notes.at(-1)!.packet.pending_user_statements as unknown[])[0]).toEqual({ said: 'Thing 1 to remember.', reply_given: 'Done.' });
    await c.end();
  });

  it('a result that may ride raw still does: a quick message after it writes nothing', async () => {
    const c = conversation();
    await c.send('Look it up.', { rounds: [[LOOKUP]] });
    await c.send('Thanks.'); await c.send('Good night.');
    await c.closed();
    expect(c.notes).toEqual([]);
    expect(await c.rides()).toEqual(['fixture.lookup']);
    await c.end();
  });
});

describe('D-347 §18 — a note is written from what the owner said, and no line of Recued\'s', () => {
  it('a reply to the evening notice reads as they wrote it, without the steps that close the day', async () => {
    const c = conversation();
    for (let n = 1; n < UNFOLDED_MESSAGE_LIMIT; n += 1) await c.send(`Thing ${String(n)} to remember.`);
    c.at('2026-11-07T21:00:00Z');
    const main = await c.send(REPLY, { rounds: [[READ]], says: 'And the plumber?' }, evening(REPLY));
    expect(String(main[0]!.user_message)).toContain('[This replies to their notice');
    // The list was full, so a note is written while the evening is still open.
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    expect(c.notes[0]!.packet.user_request).toBe(evening(REPLY).model_message);
    expect(JSON.stringify(c.notes[0]!.packet)).not.toContain('This replies to their notice');
    await c.end();
  });

  it('the turn after a yes has no message of theirs, and its note is told so', async () => {
    const c = conversation();
    await c.send('Move the plumber to Friday.', { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    expect(c.notes[0]!.packet.user_request).toBe('Move the plumber to Friday.');
    expect(c.notes[0]!.told).not.toContain(NO_NEW_MESSAGE_BRIEF_GUIDANCE);
    await c.approve(MOVE, { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(2));
    expect(c.notes[1]!.packet).not.toHaveProperty('user_request');
    expect(JSON.stringify(c.notes[1]!.packet)).not.toContain('Approved:');
    expect(c.notes[1]!.told).toContain(NO_NEW_MESSAGE_BRIEF_GUIDANCE);
    expect(c.notes[1]!.told).not.toContain(OWN_REQUEST_BRIEF_GUIDANCE);
    await c.end();
  });
});

describe('D-347 §18 — an evening in a messenger\'s one conversation writes no note of its day', () => {
  /** Noon's budget, then the evening: the reply, and the answer the record is proposed on. */
  const upToTheRecord = async (c: Conversation) => {
    await c.send(BUDGET);
    c.at('2026-11-07T21:00:00Z');
    await c.send(REPLY, { rounds: [[READ, LOOKUP]], says: 'And the plumber?' }, evening(REPLY));
    await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
  };
  const SAID = [BUDGET, REPLY, 'Not today.'];

  it('while it is open, what it read rides to its next turn, an hour later too, a source read as well', async () => {
    const c = conversation();
    c.at('2026-11-07T21:00:00Z');
    await c.send(REPLY, { rounds: [[READ]], says: 'And the plumber?' }, evening(REPLY));
    await c.closed();
    expect(await c.rides()).toEqual(['situation.query']);
    c.at('2026-11-07T22:30:00Z');
    const answer = await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
    expect(JSON.stringify(answer[0]!.prior_tool_calls)).toContain('situation.query');
    await c.closed();
    expect([c.notes, c.readings]).toEqual([[], []]);
    expect(await c.kept()).toBeNull();
    await c.end();
  });

  // 2026-12-27 (D-343 §10.68) — the evening's question stands and they type, quoting nothing: a message about something else is a turn
  //   like any other, and one that answers it closes the day as a quoted one does.
  it('typed to its question: what a message about something else looked up gets its note, the answer\'s turn writes none', async () => {
    const c = conversation(TELEGRAM, { noticesHere: true });
    c.at('2026-11-07T21:00:00Z'); await c.asks('Sat 7 Nov');
    await c.send('What is on tomorrow?', { rounds: [[READ]], says: 'The dentist.' }); await c.closed();
    expect(c.notes).toHaveLength(1); expect(await c.rides()).toEqual([]);
    const answer = await c.send('did the big shop', { rounds: [[READ], [record('2026-11-07')]] }); await c.closed();
    expect(String(answer[0]!.user_message)).toContain('Recued asked them this evening how their day went');
    expect([c.notes.length, c.readings.length]).toEqual([1, 0]); expect(await c.rides()).toEqual(['situation.query', 'episode.record']);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1)); expect(c.readings[0]!.packet.pending_user_statements).toEqual(['did the big shop']);
    await c.closed(); expect(c.notes).toHaveLength(1); expect(await c.rides()).toEqual([]);
    await c.end();
  });

  it('its day recorded, what they said that day is read alone, once, and what still matters of it is kept', async () => {
    const c = conversation();
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(async () => expect(await c.kept()).toEqual({ intent: RECORDED_DAY_INTENT, constraints: [KEPT], pending: [], findings: [], completed: [] }));
    expect(c.notes).toEqual([]);
    // Their words alone: no notice, no step of Recued's, no result.
    expect(c.readings).toEqual([{ told: RECORDED_DAY_INSTRUCTION, packet: { pending_user_statements: SAID, emit: expect.anything() } }]);
    // What it looked up goes with the day, and nothing they said waits.
    expect(await c.rides()).toEqual([]);
    const next = await c.send('Good night.');
    expect(next[0]!.pending_user_statements).toBeUndefined();
    expect((next[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['context.brief']);
    await c.end();
  });

  it('a note it had stays as it was, with that added; and is given, so nothing is kept twice', async () => {
    const c = conversation();
    await c.store.writeSessionBrief(c.sid, JSON.stringify(NOTE));
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    // Its open items go with any answered approval (`briefAfterWait`), as before.
    await vi.waitFor(async () => expect(await c.kept()).toEqual({ ...NOTE, constraints: [...NOTE.constraints, KEPT], pending: [], completed: ['episode.record — completed'] }));
    expect(c.readings[0]!.packet.carried_forward).toEqual({ constraints: NOTE.constraints });
    await c.end();
  });

  it('nothing of the day matters after it: no note is made', async () => {
    const c = conversation(TELEGRAM, { keeps: [[]] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.closed();
    expect(c.readings).toHaveLength(1);
    expect(await c.kept()).toBeNull();
    expect(wordsToRead(c.sid)).toEqual([]);
    await c.end();
  });

  it('"Good night." cuts the reading short, and its own turn does it: nothing they said that day goes unread', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    const night = await c.send('Good night.');
    // The day's reads do not come back with the takeover, nor do their words as something still open.
    expect(night[0]!.prior_tool_calls).toBeUndefined();
    expect(night[0]!.pending_user_statements).toBeUndefined();
    c.release();
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual([KEPT]));
    expect(c.readings.map((r) => r.packet.pending_user_statements)).toEqual([SAID, [...SAID, 'Good night.']]);
    expect(c.notes).toEqual([]);
    await c.end();
  });

  it('what was read before it, for something else, gets its note once the day is recorded; the evening\'s own does not', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true });
    c.at('2026-11-07T20:59:00Z');
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    // The evening's reply comes while that note is written: the read rides through the evening.
    await c.send(REPLY, { rounds: [[LOOKUP]], says: 'And the plumber?' }, evening(REPLY));
    await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.notes).toHaveLength(2));
    expect(JSON.stringify(c.notes[1]!.packet.tool_results_since)).toContain('situation.query');
    expect(JSON.stringify(c.notes[1]!.packet.tool_results_since)).not.toContain('fixture.lookup');
    // Cut short too, the evening's own does not come back.
    const night = await c.send('Good night.');
    expect((night[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['situation.query']);
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ intent: 'The boiler', constraints: ['A rule of theirs.', KEPT] }));
    await c.end();
  });

  it('cut short after a turn\'s own note is saved, the reading alone is taken over: what the note holds does not ride again', async () => {
    const c = conversation(TELEGRAM, { holdReadings: true });
    await c.send(REPLY, { rounds: [[READ]], says: 'And the plumber?' }, evening(REPLY));
    await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    c.at('2026-11-10T09:00:00Z');
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.readings).toHaveLength(2));
    expect(c.notes).toHaveLength(1);
    const thanks = await c.send('Thanks.');
    expect((thanks[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['context.brief']);
    c.release();
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual(['A rule of theirs.', KEPT]));
    expect(c.notes).toHaveLength(1);
    await c.end();
  });

  it('a message that waits while a note is being saved does not wait for the reading too', async () => {
    const c = conversation(TELEGRAM, { holdReadings: true });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    const save = c.store.writeSessionBrief.bind(c.store);
    let saved = (): void => {}; const saving = new Promise<void>((resolve) => { saved = resolve; });
    let began = (): void => {}; const begun = new Promise<void>((resolve) => { began = resolve; });
    Object.assign(c.store, { writeSessionBrief: async (...note: Parameters<typeof save>) => { began(); await saving; return save(...note); } });
    c.at('2026-11-10T09:00:00Z');
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    await begun;
    const thanks = c.send('Thanks.');
    await new Promise((resolve) => { setImmediate(resolve); }); saved();
    // Answered with the note, while the reading, now its own turn's, is still held.
    expect(((await thanks)[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['context.brief']);
    c.release();
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual(['A rule of theirs.', KEPT]));
    await c.end();
  });

  it('a reading that comes back unreadable twice waits for the next turn', async () => {
    const c = conversation(TELEGRAM, { keeps: ['Nothing.', { a: 1 }, [BUDGET]] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(2));
    await c.closed();
    expect(wordsToRead(c.sid).map(({ text }) => text)).toEqual(SAID);
    await c.send('Good night.');
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual([KEPT]));
    await c.end();
  });

  it('a model that never answers it is asked in three turns, not after every message', async () => {
    const c = conversation(TELEGRAM, { keeps: Array.from({ length: 12 }, () => 'Nothing.') });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' }); await c.closed();
    // Later messages, none of them the close's.
    c.at('2026-11-10T09:00:00Z');
    for (const text of ['Morning.', 'Right.', 'Fine.', 'Thanks.']) { await c.send(text); await c.closed(); }
    expect(c.readings).toHaveLength(6);
    expect(wordsToRead(c.sid)).toEqual([]);
    await c.end();
  });

  it('what a note gained while the words were read stays in it', async () => {
    const c = conversation(TELEGRAM, { holdReadings: true });
    await c.store.writeSessionBrief(c.sid, JSON.stringify(NOTE));
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    await c.store.writeSessionBrief(c.sid, JSON.stringify({ ...NOTE, findings: ['The gate is fixed.'] }));
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ constraints: [...NOTE.constraints, KEPT], findings: ['The gate is fixed.'] }));
    await c.end();
  });

  it('a record that ran at once, with no approval, ends the evening in its own turn', async () => {
    const c = conversation(TELEGRAM, { recordRuns: true });
    await c.send(REPLY, { rounds: [[READ, LOOKUP], [record('2026-11-07')]], says: 'Saturday is recorded.' }, evening(REPLY));
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual([KEPT]));
    expect(c.notes).toEqual([]);
    expect(c.readings[0]!.packet.pending_user_statements).toEqual([REPLY]);
    expect(await c.rides()).toEqual([]);
    await c.end();
  });

  it('what it recalled stays in its turn, and no note is written for it', async () => {
    const c = conversation();
    await c.send(REPLY, { rounds: [[READ, RECALL]], says: 'And the plumber?' }, evening(REPLY));
    await c.closed();
    expect(c.notes).toEqual([]);
    expect(await c.rides()).toEqual(['situation.query']);
    const answer = await c.send('Not today.', { rounds: [[RECALL], [record('2026-11-07')]], says: 'Shall I record it?' });
    expect(JSON.stringify(answer[0])).not.toContain('gym days');
    await c.closed();
    expect(await c.rides()).toEqual(['situation.query', 'episode.record']);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' }); await c.closed();
    expect(await c.rides()).toEqual([]);
    expect(c.notes).toEqual([]);
    expect((await c.kept())?.constraints).toEqual([KEPT]);
    await c.end();
  });

  it('nor does a result with a private name\'s alias in it, which may not be stored', async () => {
    const c = conversation(TELEGRAM, { lookup: 'pii.Person1 is off on Friday.' });
    await c.send(REPLY, { rounds: [[READ, LOOKUP]], says: 'And the plumber?' }, evening(REPLY)); await c.closed();
    expect(c.notes).toEqual([]);
    expect(await c.rides()).toEqual(['situation.query']);
    await c.end();
  });

  it('taken over by a quick message, it hands on what it read without what it recalled', async () => {
    const c = conversation();
    const writeCarry = c.store.writeSessionCarry!.bind(c.store);
    // The evening's own hand-over is held, so the quick message comes first.
    let go = (): void => {}; const held = new Promise<void>((resolve) => { go = resolve; }); let first = true;
    Object.assign(c.store, { writeSessionCarry: async (...carry: Parameters<typeof writeCarry>) => {
      if (first) { first = false; await held; } return writeCarry(...carry); } });
    await c.send(REPLY, { rounds: [[READ, RECALL]], says: 'And the plumber?' }, evening(REPLY));
    const next = c.send('Not today.', { says: 'Noted.' });
    await new Promise((resolve) => { setImmediate(resolve); }); go();
    expect(((await next)[0]!.prior_tool_calls as ChatPriorToolCall[]).map((call) => call.tool_name)).toEqual(['situation.query']);
    await c.closed();
    expect(c.notes).toEqual([]);
    await c.end();
  });

  it('a note it must write all the same, its list being full, is asked for with what it recalled', async () => {
    const c = conversation();
    for (let n = 1; n < UNFOLDED_MESSAGE_LIMIT; n += 1) await c.send(`Thing ${String(n)} to remember.`);
    await c.send(REPLY, { rounds: [[READ, RECALL]], says: 'And the plumber?' }, evening(REPLY)); await c.closed();
    expect(c.notes).toHaveLength(1);
    expect(JSON.stringify(c.notes[0]!.packet.recall_context)).toContain('gym days');
    expect(JSON.stringify(c.notes[0]!.packet.tool_results_since)).toContain('situation.query');
    expect(await c.kept()).toMatchObject({ intent: 'The boiler' });
    await c.end();
  });

  it('a record that ran in a turn that recalled leaves the day\'s words to the next turn', async () => {
    const c = conversation(TELEGRAM, { recordRuns: true });
    await c.send(REPLY, { rounds: [[RECALL], [record('2026-11-07')]], says: 'Saturday is recorded.' }, evening(REPLY)); await c.closed();
    expect([c.notes, c.readings]).toEqual([[], []]);
    expect(wordsToRead(c.sid).map(({ text }) => text)).toEqual([REPLY]);
    await c.send('Good night.'); await c.closed();
    expect((await c.kept())?.constraints).toEqual([KEPT]);
    expect(c.notes).toEqual([]);
    await c.end();
  });

  it('a change still waiting beside the record rides on alone, and its yes finds nothing more to write', async () => {
    const c = conversation();
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { rounds: [[READ], [MOVE]] });
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    await c.closed();
    expect(await c.rides()).toEqual(['work.update']);
    const moved = await c.approve(MOVE, { rounds: [[READ]], says: 'Moved.' });
    expect(JSON.stringify(moved[0]!.prior_tool_calls)).not.toContain('situation.query');
    await c.closed();
    expect(await c.rides()).toEqual([]);
    expect(c.notes).toEqual([]);
    expect(c.readings).toHaveLength(1);
    await c.end();
  });

  it('and a message in place of that yes writes no note of the day, then or later', async () => {
    const c = conversation(TELEGRAM, { keeps: [[], [], []] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { rounds: [[READ], [MOVE]] });
    await c.closed();
    expect((await c.send('Leave the plumber, good night.'))[0]!.prior_tool_calls).toBeUndefined();
    await c.closed();
    expect(await c.rides()).toEqual([]);
    c.at('2026-11-10T09:00:00Z');
    await c.send('Morning.'); await c.closed();
    expect(c.notes).toEqual([]);
    await c.end();
  });

  it('a question right after the record, then "Thanks.", gets its note as any would', async () => {
    const c = conversation(TELEGRAM, { holdNotes: true, keeps: [[], [], [], []] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.send('What is open on the boiler?', { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    await c.send('Thanks.');
    c.release();
    await vi.waitFor(async () => expect(await c.kept()).toMatchObject({ intent: 'The boiler' }));
    expect(JSON.stringify(c.notes.at(-1)!.packet.tool_results_since)).toContain('situation.query');
    await c.end();
  });

  it('what they send after the record is a turn like any other: its source read closes with a note', async () => {
    const c = conversation(TELEGRAM, { keeps: [[], []] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.closed();
    c.at('2026-11-08T09:00:00Z');
    await c.send('What is on today?', { rounds: [[READ]] });
    await vi.waitFor(() => expect(c.notes).toHaveLength(1));
    expect(c.notes[0]!.packet.user_request).toBe('What is on today?');
    await c.end();
  });

  it('a record left waiting overnight: the next morning\'s message is a turn like any other, and its yes writes no note', async () => {
    const c = conversation(TELEGRAM, { approvals: true });
    c.at('2026-11-07T21:00:00Z');
    await c.send(REPLY, { rounds: [[READ], [record('2026-11-07')]] }, evening(REPLY)); await c.closed();
    expect([c.notes, await c.rides(), c.waiting()]).toEqual([[], ['situation.query', 'episode.record'], ['episode.record']]);
    c.at('2026-11-08T08:00:00Z');
    const morning = await c.send('What is open on the boiler?', { rounds: [[READ]] }); await c.closed();
    // Last night's read is not this morning's; the question's own gets its note, though the record still waits.
    expect(morning[0]!.prior_tool_calls).toBeUndefined();
    expect(c.notes.map((note) => note.packet.user_request)).toEqual(['What is open on the boiler?']);
    // Another look that morning, for something else, rides on past the yes, as any does; what the yes's own turn looks up is
    // the evening's, and goes with it.
    await c.send('And the levy?', { rounds: [[LOOKUP]] }); await c.closed();
    await c.approve(record('2026-11-07'), { rounds: [[READ]], says: 'Saturday is recorded.' }); await c.closed();
    expect(c.notes).toHaveLength(1);
    expect(await c.rides()).toEqual(['fixture.lookup']);
    // 2026-12-25 (§19) — what they said of the evening is read as a day's words once the morning's note is made; the yes's
    // reading has only what came since.
    expect(c.readings.map((reading) => reading.packet.pending_user_statements)).toEqual([[REPLY], ['And the levy?']]);
    await c.end();
  });

  it('an evening never answered: a later day opens without its read, old by then, and with what they said', async () => {
    const c = conversation();
    c.at('2026-11-07T21:00:00Z');
    await c.send(REPLY, { rounds: [[READ]], says: 'And the plumber?' }, evening(REPLY)); await c.closed();
    c.at('2026-11-09T09:00:00Z');
    const morning = await c.send('Morning.'); await c.closed();
    expect(morning[0]!.prior_tool_calls).toBeUndefined();
    expect(JSON.stringify(morning[0]!.pending_user_statements)).toContain(REPLY);
    expect([await c.rides(), c.notes]).toEqual([[], []]);
    await c.end();
  });

  it('a restart before the reading loses nothing: the words wait again, and the next evening\'s record takes and reads them', async () => {
    const c = conversation(TELEGRAM, { keeps: ['Nothing.', 'Nothing.', [BUDGET]] });
    // A note that morning took what was said by then: a restart looks only at what came after it.
    await c.send('What is open on the boiler?', { rounds: [[READ]] }); await c.closed();
    expect(await c.kept()).toMatchObject({ constraints: ['A rule of theirs.'] });
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.closed();
    expect(c.readings).toHaveLength(2);
    c.restart(); expect(wordsToRead(c.sid)).toEqual([]);
    c.at('2026-11-08T21:00:00Z');
    const next = await c.send('Swam 1 km.', { rounds: [[READ], [record('2026-11-08')]] }, evening('Swam 1 km.', 'Sun 8 Nov'));
    // (The answer its own turn acted on waits beside them, as such.)
    expect(next[0]!.pending_user_statements).toEqual([BUDGET, REPLY]);
    expect(JSON.stringify(next[0]!.acted_on_user_statements)).toContain('Not today.');
    await c.approve(record('2026-11-08'), { says: 'Sunday is recorded.' });
    await vi.waitFor(async () => expect((await c.kept())?.constraints).toEqual(['A rule of theirs.', KEPT]));
    expect(c.readings.at(-1)!.packet.pending_user_statements).toEqual([...SAID, 'Swam 1 km.']);
    // Read, they are taken for good: a restart hands back nothing of either day.
    await c.closed(); c.restart();
    expect((await c.send('Morning.'))[0]!.pending_user_statements).toBeUndefined();
    await c.end();
  });

  it('a restart hands back no figure of a recorded day, and what was said since', async () => {
    const c = conversation(TELEGRAM, { keeps: [[]] });
    await c.send('Paid the plumber 274.50.');
    await upToTheRecord(c);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.closed();
    c.at('2026-11-08T09:00:00Z');
    for (const text of ['The new boiler is 2,400.', 'Hm.', 'Right.', 'Fine.']) await c.send(text);
    c.restart();
    const next = await c.send('What did I say it costs?');
    expect(JSON.stringify(next[0]!.pending_user_statements)).toContain('The new boiler is 2,400.');
    expect(JSON.stringify(next[0]!.pending_user_statements)).not.toMatch(/274\.50|1,250/);
    await c.end();
  });
});

describe('D-347 §18 — "Your day", whose note goes with its day (§17)', () => {
  it('an evening there writes nothing and reads nothing, and what it looked up goes once it is recorded', async () => {
    const c = conversation(APP_DAY_SESSION_ID);
    await c.send(REPLY, { rounds: [[READ, LOOKUP]], says: 'And the plumber?' }, evening(REPLY));
    await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
    expect(await c.rides()).toEqual(['situation.query', 'fixture.lookup', 'episode.record']);
    await c.approve(record('2026-11-07'), { says: 'Saturday is recorded.' });
    await c.closed();
    expect([c.notes, c.readings]).toEqual([[], []]);
    expect(await c.rides()).toEqual([]);
    expect(await c.kept()).toBeNull();
    await c.end();
  });

  it('nor does a message there in place of the yes to a change that still waits', async () => {
    const c = conversation(APP_DAY_SESSION_ID);
    await c.send(REPLY, { rounds: [[READ, LOOKUP]], says: 'And the plumber?' }, evening(REPLY));
    await c.send('Not today.', { rounds: [[record('2026-11-07')]] });
    await c.approve(record('2026-11-07'), { rounds: [[MOVE]] });
    await c.closed();
    expect(await c.rides()).toEqual(['work.update']);
    await c.send('Leave the plumber, good night.'); await c.closed();
    expect(await c.rides()).toEqual([]);
    expect([c.notes, c.readings]).toEqual([[], []]);
    await c.end();
  });
});

describe('D-347 §18 — the words of a recorded day', () => {
  const said = (...texts: string[]) => texts.map((text) => ({ text }));
  it('wait by conversation, oldest first, within the waiting list\'s limits, the newest kept', () => {
    keepWordsToRead('a', said('One.', '  ')); keepWordsToRead('a', said('Two.')); keepWordsToRead('b', []);
    expect([wordsToRead('a'), wordsToRead('b')]).toEqual([said('One.', 'Two.'), []]);
    keepWordsToRead('a', Array.from({ length: UNFOLDED_MESSAGE_LIMIT }, (_, n) => ({ text: `Line ${String(n)}.` })));
    expect(wordsToRead('a')).toHaveLength(UNFOLDED_MESSAGE_LIMIT);
    expect(wordsToRead('a')[0]).toEqual({ text: 'Line 0.' });
    keepWordsToRead('a', said('x'.repeat(UNFOLDED_MESSAGE_BYTES + 1)));
    expect(wordsToRead('a')).toHaveLength(1);
    clearWordsToRead('a'); expect(wordsToRead('a')).toEqual([]);
  });

  it('only a list of lines is an answer', () => {
    expect(parseRecordedDay('{"keep":[" Never before 10. ",""]}')).toEqual(['Never before 10.']);
    for (const reply of ['Nothing.', { keep: 'x' }, { keep: [1] }, null, []]) expect(parseRecordedDay(reply)).toBeNull();
  });

  it('what is kept of them joins the note once, each with the day it was said on the owner\'s clock', () => {
    const words = [{ text: 'Mother\'s Day tomorrow: lunch at Mam\'s. Big shop done.', at: at('2026-03-14T20:00:00Z') },
      { text: 'Bob is off on Fridays.', at: at('2026-03-15T00:30:00Z') }];
    const keeps = (note: typeof NOTE | null, ...keep: string[]) => noteWithRecordedDay(note, keep, words, 'Europe/Dublin')?.constraints;
    expect(keeps(null, 'Mother\'s Day tomorrow: lunch at Mam\'s', 'Bob is off on Fridays.', 'bob is off on Fridays'))
      .toEqual(['Mother\'s Day tomorrow: lunch at Mam\'s (said on Sat 14 Mar 2026)', 'Bob is off on Fridays. (said on Sun 15 Mar 2026)']);
    // One it reworded is of the last message's day; west of it, that one was said the evening before.
    expect(noteWithRecordedDay(null, ['Fridays: no Bob.'], words, 'America/New_York')?.constraints).toEqual(['Fridays: no Bob. (said on Sat 14 Mar 2026)']);
    // Kept before, with or without its day, it is not kept again; said at no known time, it has none.
    expect(keeps(NOTE, 'never call before 10.')).toBeUndefined();
    expect(keeps({ ...NOTE, constraints: ['Bob is off on Fridays. (said on Mon 2 Mar 2026)'] }, 'Bob is off on Fridays.')).toBeUndefined();
    expect(noteWithRecordedDay(NOTE, ['Bob is off on Fridays.'], said('Bob is off on Fridays.'), 'Europe/Dublin'))
      .toEqual({ ...NOTE, constraints: ['Never call before 10.', 'Bob is off on Fridays.'] });
  });

  it('a reply to a day\'s notice is what they wrote; a reply to anything else keeps what it is about', () => {
    expect(withoutDayNotice(evening(REPLY).model_message)).toBe(REPLY);
    expect(withoutDayNotice(`${evening(REPLY).model_message}\n[Attached: photo.jpg]`)).toBe(`${REPLY}\n[Attached: photo.jpg]`);
    const other = JSON.stringify({ reply_to: { role: 'notice', text: 'Bob wrote\nThe part is 240.' }, message: 'Never before 9.' });
    for (const text of [other, BUDGET, JSON.stringify({ reply_to: { role: 'assistant', text: 'Close the day · Sat 7 Nov' }, message: 'Yes.' })]) expect(withoutDayNotice(text)).toBe(text);
    // Recued's own line on the end is taken off before it waits (`withoutClosingNotes`), so it never reaches this.
    expect(closingFollowUpNote({ title: 'Close the day · Sat 7 Nov', from: '2026-11-07', to: '2026-11-07' })).toMatch(/^\n\[/);
  });

  const call = (tool_name: string, completed_at: number): ChatPriorToolCall => ({ tool_name, tier: 1, args: {}, status: 'ok', result: {}, started_at: completed_at, completed_at });
  it('of what an evening holds, its own writes stay, and what was looked up before it, but not recalled nor changed since', () => {
    const isWrite = (name: string) => name === 'episode.record' || name === 'calendar.update';
    const calls = [call('situation.query', 1), call('memory.search', 2), call('fixture.lookup', 3), call('calendar.search', 4),
      call('situation.query', 10), call('fixture.lookup', 11), call('calendar.update', 12), call('episode.record', 13)];
    expect(withoutDayReads(calls, (when) => when >= 10, isWrite).map((c) => `${c.tool_name} ${String(c.completed_at)}`))
      .toEqual(['situation.query 1', 'fixture.lookup 3', 'calendar.update 12', 'episode.record 13']);
  });

  it('a source read handed on is old after three hours; another result is not', () => {
    const now = at('2026-11-07T22:00:00Z');
    expect(sourceReadLeftBehind(now)(call('situation.query', now - EVENING_MS - 1))).toBe(true);
    expect(sourceReadLeftBehind(now)(call('situation.query', now - EVENING_MS))).toBe(false);
    expect(sourceReadLeftBehind(now)(call('fixture.lookup', 1))).toBe(false);
  });
});
