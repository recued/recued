/** D-347 §19 (2026-12-25) — a finished request does not stay in a chat's note. The owner: "go ahead", told that one like "add a
 *  task: buy Ana a birthday present" can stay in an ordinary chat's note as if they still wanted it. Live, 19 of 23 did.
 *
 *  - The note is told what was done for each message, and how it ended, apart from what still waits.
 *  - What else such a message says is read beside the note, alone, and saved with it: what holds after it for good, and what
 *    is still to do as work to do.
 *  - Not read, the message waits for the next note, and a restart hands it back.
 *
 *  §20 (2026-12-25) — nor does a question that was answered stand there as still to do. The owner: "fix", told that one can.
 *  Live, 10 of 15 did. What still waits for a note goes with the answer its own turn gave, read from the conversation.
 *
 *  Turns through the REAL orchestrator and chat store; the model alone is a stub, a note's call told apart by its packet
 *  (`tool_results_since`) and the reading of the messages acted on by its own (`emit.open`). */
import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { piiEgress } from '@recued/gateway';

import { CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS, CANONICAL_PII_ENTITY_SCHEMAS } from '../canonical-pii-schemas.js';
import { ACTED_ON_WORDS_INSTRUCTION, noteWithActedOnWords, parseActedOnWords, withoutActedOnLines } from '../chat-acted-on-words.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { __clearWordsToRead } from '../chat-recorded-day.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages, ACTED_ON_BRIEF_GUIDANCE, ANSWERED_BRIEF_GUIDANCE, BRIEF_INSTRUCTION, OWN_REQUEST_BRIEF_GUIDANCE, REPLY_GIVEN_BRIEF_GUIDANCE, waitingForNote } from '../chat-rolling-brief.js';
import { createLocalManifestStore } from '../ingredient-authoring/local-manifest-store.js';
import { createMetaFieldPrivacyResolverFromLocalManifestStore } from '../meta-field-privacy-resolver.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

type Call = { readonly tool: string; readonly args?: Readonly<Record<string, unknown>> };
type Acted = ReadonlyArray<{ readonly said: string; readonly actions?: ReadonlyArray<{ readonly action: string; readonly outcome: string }> }>;
const tool = (name: string, classification: 'read' | 'write'): ToolEntry => ({ name, tier: 1, picker_target: 'self', classification,
  summary: name, args_schema: { type: 'object', properties: {} } }) as never;
const TOOLS = [tool('situation.query', 'read'), tool('recall.search', 'read'), tool('work.create', 'write')];
/** A source read: it may not ride raw to the next turn, so its turn closes with a note. */
const LOOKUP: Call = { tool: 'situation.query' };
/** Something looked up in what was said before: it marks its turn, as the real search does. */
const RECALL: Call = { tool: 'recall.search' };
const task = (title: string): Call => ({ tool: 'work.create', args: { kind: 'task', title } });
const SENDER = 'new.sender@outside.example';
const NOTHING = { keep: [], open: [] };

let conversations = 0;
/** `reads`: what each reading answers, in order, the last one again after them; one that is a function is given its packet.
 *  `rules`: the rules the note's own call writes. `answers`: what each message gets as its answer, in order ("Done." after
 *  them); one that is an error ends its turn. `root`: the turn a later one carries on. */
const conversation = (options: { answers?: ReadonlyArray<string | Error | ((packet: Record<string, unknown>) => string)>; root?: (turn_id: string) => string | undefined; reads?: readonly unknown[]; rules?: readonly string[]; holdReadings?: true; private?: true; create?: Record<string, unknown> } = {}) => {
  const sid = `chat-${String(++conversations)}`;
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db); store.setRollingBriefEnabled(true); store.createSession({ id: sid });
  let clock = Date.parse('2026-12-25T09:00:00Z'); let id = 0; let rounds: ReadonlyArray<readonly Call[]> = []; let round = 0;
  const registry = { list: () => TOOLS, listByTier: () => TOOLS, getByName: (name: string) => TOOLS.find((t) => t.name === name) ?? null,
    subscribeRefresh: () => () => {}, dispatch: async (name: string, _args: unknown, context: { turn_state?: Map<string, unknown> }) => {
      if (name === 'work.create') return options.create ?? { ok: true, result: { id: 't-1' } };
      if (name === RECALL.tool) {
        (context.turn_state!.get('d213.recall.turn-state.v1') as { returned_item_ids: Set<string> }).returned_item_ids.add('r-1');
        return { ok: true, result: { matches: [{ text: 'Ana keeps her gym days to herself.' }] } };
      }
      return { ok: true, result: options.private ? { hot_fields: { __entity: 'mail', from: SENDER } } : { note: 'Two things are open.' } };
    } } as unknown as InternalToolRegistry;
  const packets: Array<Array<Record<string, unknown>>> = []; const sent: string[] = [];
  const notes: Array<{ packet: Record<string, unknown>; told: string }> = [];
  const readings: Array<{ acted: Acted; told: string; recalled?: unknown }> = [];
  /** The model each call was put to, as it names it. */
  const models = new Set<string>();
  let release = (): void => {};
  let held = options.holdReadings ? new Promise<void>((resolve) => { release = resolve; }) : undefined;
  let answered = (): void => {}; let cancelled = 0; const running: Array<Promise<unknown>> = [];
  const orchestratorOf = () => createChatOrchestrator({ chatStore: store, registry, mintId: () => `id-${String(++id)}`, now: () => (clock += 1),
    ...(options.root ? { requestRootTurnOf: options.root } : {}),
    serverTimeZone: () => 'Europe/Dublin', selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'local' },
    broadcast: { emit: (event: { kind?: string }) => { if (event.kind === 'chat.message_complete') answered(); } } as never,
    ...(options.private ? { piiLedgerStore: piiEgress.createSessionLedgerStore(),
      fieldPrivacyResolver: createMetaFieldPrivacyResolverFromLocalManifestStore(createLocalManifestStore(db),
        CANONICAL_PII_ENTITY_SCHEMAS, CANONICAL_PII_CATALOG_MANIFESTS, CANONICAL_PII_ENTITY_PRIVACY_TAGS) } : {}),
    executeAiCall: async (_manifest, input, opts) => {
      const text = String(input['llm.prompt']); const told = String(input['llm.system_prompt']); sent.push(text);
      models.add(`${String(input['llm.model_hint'])} of ${String(input['llm.force_layer'])}`);
      const packet = JSON.parse(text) as Record<string, unknown>;
      if ('open' in ((packet.emit ?? {}) as object)) {
        const acted = packet.acted_on_user_statements as Acted;
        readings.push({ acted, told, ...('recall_context' in packet ? { recalled: packet.recall_context } : {}) });
        // As a provider's request does: it ends when its caller cancels it.
        if (held) {
          await Promise.race([held, new Promise((_, reject) => {
            opts?.signal?.addEventListener('abort', () => { cancelled += 1; reject(new Error('LLM call was cancelled')); }, { once: true });
          })]);
        }
        const read = options.reads?.[Math.min(readings.length, options.reads.length) - 1] ?? NOTHING;
        return { body: typeof read === 'function' ? (read as (given: Acted) => unknown)(acted) : read } as never;
      }
      if ('tool_results_since' in packet) {
        notes.push({ packet, told });
        return { body: { intent: 'The birthday', constraints: options.rules ?? ['A rule of theirs.'], pending: ['Ask Bob for a quote'], findings: ['A fact.'], completed: [] } };
      }
      packets.at(-1)!.push(packet);
      const calls = rounds[round] ?? []; round += 1;
      const answer = options.answers?.[packets.length - 1] ?? 'Done.';
      if (calls.length === 0 && answer instanceof Error) throw answer;
      return { body: { response: calls.length > 0 ? '' : typeof answer === 'function' ? answer(packet) : answer, events: [], tool_calls: calls.map((c) => ({ tool: c.tool, args: c.args ?? {} })) } };
    } });
  let orchestrator = orchestratorOf();
  /** One message of the owner's, and the calls the model makes for it, a round each or several in one; returns once it is answered. */
  const send = async (message: string, ...calls: ReadonlyArray<Call | readonly Call[]>) => {
    rounds = calls.map((c) => ('tool' in c ? [c] : c)); round = 0; packets.push([]); const mine = packets.at(-1)!;
    const reply = new Promise<void>((resolve) => { answered = resolve; });
    const run = orchestrator.runTurn({ session_id: sid, message, picker_state: { current: 'self' } } as never);
    running.push(run);
    await Promise.race([reply, run]); await new Promise((resolve) => { setImmediate(resolve); });
    return mine;
  };
  return { sid, send, notes, readings, sent, models, store, cancelled: () => cancelled,
    /** Until every turn so far has closed, note or none. */
    closed: async () => { await Promise.all(running); },
    turns: async () => (await store.listMessages(sid)).filter((m) => m.role === 'user').map((m) => m.turn_id!),
    saved: async () => (await store.listMessages(sid)).filter((m) => m.role === 'assistant').map((m) => m.content),
    kept: async () => JSON.parse((await store.readSessionBrief(sid)) ?? 'null') as { constraints: string[]; pending: string[] } | null,
    release: () => { held = undefined; release(); },
    restart: () => { __clearUnfoldedUserMessages(); __clearSessionBriefs(); __clearWordsToRead(); orchestrator = orchestratorOf(); },
    end: async () => { held = undefined; release(); await Promise.all(running); db.close(); } };
};
const PRESENT = 'Add a task: buy Ana a birthday present by the 14th. Ana hates perfume.';
const PLUMBER = 'Add a task to pay the plumber 274.50 on Friday.';
const said = (acted: unknown): string[] => ((acted ?? []) as Acted).map((each) => each.said);

beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); __clearWordsToRead(); });

describe('D-347 §19 — a chat\'s note and the requests that were acted on', () => {
  it.each([
    ['done', undefined, 'done', 'Done.'],
    ['failed', { ok: false, reason: 'execution_error', detail: 'The store was locked.' }, 'it failed', expect.stringMatching(/ ended with an error, so it may not have gone through: The store was locked\.[^]*Done\.$/u)],
    ['waiting for a yes', { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval.' }, 'held for the owner\'s yes', expect.stringMatching(/^Waiting for your approval: /u)],
  ] as const)('one that is %s: the note and the reading beside it are told so, and the reading what they were answered', async (_label, create, outcome, reply_given) => {
    const c = conversation(create === undefined ? {} : { create });
    await c.send(PRESENT, LOOKUP, task('Buy Ana a birthday present')); await c.closed();
    const acted = [{ said: PRESENT, actions: [{ action: expect.stringContaining('Buy Ana a birthday present'), outcome }] }];
    expect(c.notes.map(({ packet }) => packet.acted_on_user_statements)).toEqual([acted]);
    expect(c.notes[0]!.packet).not.toHaveProperty('pending_user_statements');
    expect(c.notes[0]!.told.split('\n\n')).toContain(ACTED_ON_BRIEF_GUIDANCE);
    expect(c.readings).toEqual([{ acted: [{ ...acted[0], reply_given }], told: ACTED_ON_WORDS_INSTRUCTION }]);
    // The answer, the note and the reading, all by the model the chat runs on.
    expect([...c.models]).toEqual(['fast of byok']);
    await c.end();
  });

  it('what else it says is kept for good, with the day it was said, and what is still to do stays to do', async () => {
    const c = conversation({ reads: [{ keep: ['Ana hates perfume.'], open: ['Book the table'] }] });
    await c.send(PRESENT, task('Buy Ana a birthday present')); await c.closed();
    expect(await c.kept()).toMatchObject({ constraints: ['A rule of theirs.', 'Ana hates perfume. (said on Fri 25 Dec 2026)'],
      pending: ['Ask Bob for a quote', 'Book the table'] });
    await c.end();
  });

  it('what no turn acted on waits as it did, in the note alone', async () => {
    const c = conversation();
    await c.send('Bob is away until Monday.');
    await c.send(PRESENT, task('Buy Ana a birthday present')); await c.closed();
    expect(c.notes.map(({ packet }) => [packet.pending_user_statements, said(packet.acted_on_user_statements)]))
      .toEqual([[[{ said: 'Bob is away until Monday.', reply_given: 'Done.' }], [PRESENT]]]);
    expect(c.readings.map(({ acted }) => said(acted))).toEqual([[PRESENT]]);
    await c.end();
  });

  it('a request the note\'s own call copies all the same is not kept; what still waits is', async () => {
    const c = conversation({ rules: ['Buy Ana a birthday present by the 14th.', 'Task added: Buy Ana a present', 'Bob is away until Monday'], reads: [{ keep: ['Ana hates perfume.'], open: [] }] });
    await c.send('Bob is away until Monday.');
    await c.send(PRESENT, task('Buy Ana a birthday present')); await c.closed();
    expect((await c.kept())!.constraints).toEqual(['Bob is away until Monday', 'Ana hates perfume. (said on Fri 25 Dec 2026)']);
    await c.end();
  });

  it('what the turn it closes asked, with nothing done for it, is kept as before', async () => {
    const c = conversation({ rules: ['No meat on Fridays'], reads: ['Nothing.'] });
    await c.send('Add a task to tell the canteen: no meat on Fridays.', task('Tell the canteen')); await c.closed();
    expect((await c.kept())!.constraints).toEqual([]);
    // Said again, as a rule this time, while that message still waits to be read.
    await c.send('What is on on Friday? And no meat on Fridays.', LOOKUP); await c.closed();
    expect((await c.kept())!.constraints).toEqual(['No meat on Fridays']);
    await c.end();
  });

  it('with nothing acted on, a note is told of nothing that was, and nothing is read beside it', async () => {
    const c = conversation();
    await c.send('What does the quote say?', LOOKUP); await c.closed();
    expect(c.notes).toHaveLength(1);
    expect(c.notes[0]!.packet).not.toHaveProperty('acted_on_user_statements');
    expect(c.notes[0]!.told).toBe(`${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE} ${OWN_REQUEST_BRIEF_GUIDANCE}`);
    expect(c.readings).toEqual([]);
    await c.end();
  });

  it('once read it is gone from the list, and from a restart\'s, whatever figure it held', async () => {
    const c = conversation();
    await c.send(PLUMBER, task('Pay the plumber')); await c.closed();
    const next = (await c.send('And the levy?'))[0]!;
    c.restart();
    const after = (await c.send('Anything else?'))[0]!;
    for (const packet of [next, after]) expect(packet).not.toHaveProperty('acted_on_user_statements');
    expect(after.pending_user_statements).toEqual(['And the levy?']);
    await c.end();
  });

  it('a reading that fails is asked for once more; then the note is saved without it, and the next one reads both', async () => {
    const c = conversation({ reads: ['Nothing.', 'Nothing.', { keep: ['Ana hates perfume.'], open: [] }] });
    await c.send(PRESENT, task('Buy Ana a birthday present')); await c.closed();
    expect([c.notes.length, c.readings.length, (await c.kept())!.constraints]).toEqual([1, 2, ['A rule of theirs.']]);
    const next = await c.send(PLUMBER, task('Pay the plumber')); await c.closed();
    expect(said(next[0]!.acted_on_user_statements)).toEqual([PRESENT]);
    expect(c.readings.map(({ acted }) => said(acted))).toEqual([[PRESENT], [PRESENT], [PRESENT, PLUMBER]]);
    // Nor does the next note have it among what still waits.
    expect(c.notes.at(-1)!.packet).not.toHaveProperty('pending_user_statements');
    expect((await c.kept())!.constraints).toEqual(['A rule of theirs.', 'Ana hates perfume. (said on Fri 25 Dec 2026)']);
    expect((await c.send('Thanks.'))[0]).not.toHaveProperty('acted_on_user_statements');
    await c.end();
  });

  it('a restart before it is read hands it back, after the conversation\'s first note too', async () => {
    const c = conversation({ reads: ['Nothing.', 'Nothing.', NOTHING] });
    await c.send(PRESENT, task('Buy Ana a birthday present')); await c.closed();
    expect(await c.kept()).not.toBeNull();
    c.restart();
    const next = await c.send(PLUMBER, task('Pay the plumber')); await c.closed();
    expect(next[0]!.acted_on_user_statements).toEqual([{ said: PRESENT, actions: [{ action: expect.stringContaining('Buy Ana a birthday present'), outcome: 'done' }] }]);
    expect(said(c.readings.at(-1)!.acted)).toEqual([PRESENT, PLUMBER]);
    await c.end();
  });

  it('a new message while it is read saves nothing half: its own turn\'s note has both', async () => {
    const c = conversation({ holdReadings: true, reads: [{ keep: ['Ana hates perfume.'], open: [] }] });
    await c.send(PRESENT, task('Buy Ana a birthday present'));
    await vi.waitFor(() => expect(c.readings).toHaveLength(1));
    const next = await c.send(PLUMBER, task('Pay the plumber'));
    // The reading ends there: a conversation's model calls run one at a time, so the new message would wait for it.
    expect([c.cancelled(), await c.kept()]).toEqual([1, null]);
    expect(said(next[0]!.acted_on_user_statements)).toEqual([PRESENT]);
    c.release(); await c.closed();
    expect(said(c.readings.at(-1)!.acted)).toEqual([PRESENT, PLUMBER]);
    expect((await c.kept())!.constraints).toEqual(['A rule of theirs.', 'Ana hates perfume. (said on Fri 25 Dec 2026)']);
    await c.end();
  });

  it('a private address goes out as its stand-in in both calls, and is itself in the note; one that is no one\'s is not kept', async () => {
    const c = conversation({ private: true, reads: [(acted: Acted) => ({ keep: [acted[0]!.said.split('. ').at(-1), 'pii.Person9 is in Cork.'], open: [] })] });
    await c.send('Who wrote last?', LOOKUP); await c.closed();
    await c.send(`Add a task to answer ${SENDER} today. ${SENDER} hates mornings.`, task('Answer the mail')); await c.closed();
    expect(c.readings[0]!.acted[0]!.said).toMatch(/^Add a task to answer \S+@d\d+\.invalid today\. /u);
    expect(c.sent.filter((text) => text.includes('hates mornings') && text.includes(SENDER))).toEqual([]);
    expect((await c.kept())!.constraints).toEqual(['A rule of theirs.', `${SENDER} hates mornings. (said on Fri 25 Dec 2026)`]);
    await c.end();
  });
});

describe('D-347 §20 — a chat\'s note and the questions that were answered', () => {
  /** What a note is told that closes an owner's turn which changed nothing, with nothing waiting unanswered. */
  const OWN = `${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE} ${OWN_REQUEST_BRIEF_GUIDANCE}`;
  const QUESTION = 'Which of my tasks are due this week?'; const ANSWER = 'You have no open tasks due this week.';
  const waited = (c: ReturnType<typeof conversation>) => c.notes.at(-1)!.packet.pending_user_statements;

  it('a question waits for a note with the answer it got; the chat itself reads it as before; the note takes it', async () => {
    const c = conversation({ answers: [ANSWER] });
    await c.send(QUESTION); await c.closed();
    expect(c.notes).toEqual([]);
    const next = await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: QUESTION, reply_given: ANSWER }]);
    expect(c.notes[0]!.told).toBe(`${OWN}\n\n${ANSWERED_BRIEF_GUIDANCE}`);
    expect(next[0]!.pending_user_statements).toEqual([QUESTION]);
    await c.send('And on Sunday?', LOOKUP); await c.closed();
    expect(c.notes).toHaveLength(2);
    expect(c.notes[1]!.packet).not.toHaveProperty('pending_user_statements');
    expect(c.notes[1]!.told).toBe(OWN);
    await c.end();
  });

  it('each has its own answer, oldest first, after a restart too, beside a request that was acted on', async () => {
    const c = conversation({ answers: [ANSWER, 'Lima.'] });
    await c.send(QUESTION); await c.send('What is the capital of Peru?'); await c.closed();
    c.restart();
    await c.send(PRESENT, task('Buy Ana a birthday present'), LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: QUESTION, reply_given: ANSWER }, { said: 'What is the capital of Peru?', reply_given: 'Lima.' }]);
    expect(said(c.notes.at(-1)!.packet.acted_on_user_statements)).toEqual([PRESENT]);
    expect(c.notes.at(-1)!.told).toBe(`${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE}\n\n${ANSWERED_BRIEF_GUIDANCE}\n\n${ACTED_ON_BRIEF_GUIDANCE}`);
    await c.end();
  });

  it('one the AI could not answer waits with what the owner was told', async () => {
    const c = conversation({ answers: [new Error('down')] });
    await c.send(QUESTION).catch(() => undefined); await c.closed().catch(() => undefined);
    await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: QUESTION, reply_given: 'The AI provider failed before answering.' }]);
    await c.end();
  });

  it('a turn that carried the request on adds its answer to the first, and its own message has its own', async () => {
    const roots = new Map<string, string>();
    const c = conversation({ answers: ['I started the report, and will tell you when it is done.', 'The report is done: 12 pages.'], root: (turn) => roots.get(turn) ?? turn });
    await c.send('Make the year\'s report.'); await c.send('And?'); await c.closed();
    const [first, second] = await c.turns(); roots.set(second!, first!);
    await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: 'Make the year\'s report.', reply_given: 'I started the report, and will tell you when it is done.\n\nThe report is done: 12 pages.' },
      { said: 'And?', reply_given: 'The report is done: 12 pages.' }]);
    await c.end();
  });

  it('with the conversation unread, the note is asked for with the words alone', async () => {
    const c = conversation({ answers: [ANSWER] });
    await c.send(QUESTION); await c.closed();
    vi.spyOn(c.store, 'listMessagePage').mockRejectedValue(new Error('unreadable'));
    await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([QUESTION]);
    expect(c.notes[0]!.told).toBe(`${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE}`);
    expect(await c.kept()).not.toBeNull();
    await c.end();
  });

  it('a turn that left no answer has none, and an empty row is not one', async () => {
    const c = conversation({ answers: [ANSWER, 'Lima.'] });
    await c.send(QUESTION); await c.send('What is the capital of Peru?'); await c.closed();
    const page = await c.store.listMessagePage(c.sid, 200); const [, second] = await c.turns();
    // As after a crash before the second was answered, and with a row that says nothing after the first one's answer.
    vi.spyOn(c.store, 'listMessagePage').mockResolvedValue({ ...page, messages: page.messages.flatMap((m) => m.role !== 'assistant' ? [m]
      : m.turn_id === second ? [] : [m, { ...m, content: ' ' }]) });
    await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: QUESTION, reply_given: ANSWER }, { said: 'What is the capital of Peru?' }]);
    // One still waits for its answer, so the note is told only what it was told before.
    expect(c.notes[0]!.told).toBe(`${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE}\n\n${ANSWERED_BRIEF_GUIDANCE}`);
    await c.end();
  });

  it('a message that asked for two things is read with the answer it got, though its change still waits for a yes', async () => {
    const TWO = 'Add a task to call Tom on Monday. And what\'s on tomorrow?'; const WAITS = 'The task waits for your yes. Nothing is on tomorrow.';
    const c = conversation({ answers: [WAITS], create: { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval.' } });
    await c.send(TWO, [LOOKUP, task('Call Tom')]); await c.closed();
    const acted = { said: TWO, actions: [{ action: expect.stringContaining('Call Tom'), outcome: 'held for the owner\'s yes' }] };
    expect(c.readings.map((read) => read.acted)).toEqual([[{ ...acted, reply_given: WAITS }]]);
    expect(c.notes[0]!.packet.acted_on_user_statements).toEqual([acted]);
    await c.end();
  });

  it('the reading of a turn that recalled something goes out with what was recalled, as its note does', async () => {
    const c = conversation({ private: true, reads: [{ keep: ['Ana hates perfume.'], open: [] }] });
    await c.send(PRESENT, RECALL, task('Buy Ana a birthday present')); await c.closed();
    expect(c.readings.map(({ acted }) => said(acted))).toEqual([[PRESENT]]);
    expect(JSON.stringify(c.readings[0]!.recalled)).toContain('gym days');
    expect(c.readings[0]!.recalled).toEqual(c.notes[0]!.packet.recall_context);
    expect((await c.kept())!.constraints).toEqual(['A rule of theirs.', 'Ana hates perfume. (said on Fri 25 Dec 2026)']);
    await c.send('Thanks.', LOOKUP); await c.closed();
    expect(c.readings).toHaveLength(1);
    await c.end();
  });

  it('a private address in an answer goes out as its stand-in', async () => {
    const masked = (packet: Record<string, unknown>) => /\S+@d\d+\.invalid/u.exec(String(packet.user_message))![0];
    const c = conversation({ private: true, answers: [(packet) => `${masked(packet)} is new to you.`, 'Done.', (packet) => `I will remind you of ${masked(packet)}.`] });
    await c.send(`Do I know ${SENDER} from somewhere?`); await c.closed();
    expect(await c.saved()).toEqual([`${SENDER} is new to you.`]);
    await c.send('What\'s on tomorrow?', LOOKUP); await c.closed();
    expect(waited(c)).toEqual([{ said: expect.stringMatching(/^Do I know \S+@d\d+\.invalid from/u), reply_given: expect.stringMatching(/^\S+@d\d+\.invalid is new to you\.$/u) }]);
    expect(c.sent.filter((text) => text.includes('is new to you') && text.includes(SENDER))).toEqual([]);
    // Nor in what is read of a message that was acted on.
    await c.send(`Add a task to answer ${SENDER} today.`, task('Answer the mail')); await c.closed();
    expect(c.readings.at(-1)!.acted.at(-1)).toMatchObject({ reply_given: expect.stringMatching(/^I will remind you of \S+@d\d+\.invalid\.$/u) });
    expect(c.sent.filter((text) => text.includes('I will remind you of') && text.includes(SENDER))).toEqual([]);
    await c.end();
  });

  it('is given as bare words when none has an answer; a long answer by its start and its end; all of them within what the messages may take', () => {
    const open = [{ text: 'One?', turn_id: 't-1' }, { text: 'Two?', turn_id: 't-2' }, { text: 'Three?' }];
    for (const replies of [new Map(), new Map([['t-9', 'Nine.']]), new Map([['t-1', ' ']])]) expect(waitingForNote(open, replies)).toEqual(['One?', 'Two?', 'Three?']);
    expect(waitingForNote(open, new Map([['t-2', ' Two. ']]))).toEqual([{ said: 'One?' }, { said: 'Two?', reply_given: 'Two.' }, { said: 'Three?' }]);
    const long = `${'a'.repeat(400)}${'b'.repeat(400)}`;
    expect(waitingForNote(open, new Map([['t-1', 'c'.repeat(600)], ['t-2', long]]))).toEqual([{ said: 'One?', reply_given: 'c'.repeat(600) },
      { said: 'Two?', reply_given: `${'a'.repeat(300)} […] ${'b'.repeat(300)}` }, { said: 'Three?' }]);
    const many = Array.from({ length: 12 }, (_, i) => ({ text: String(i), turn_id: String(i) }));
    const given = waitingForNote(many, new Map(many.map(({ turn_id }) => [turn_id, long]))) as ReadonlyArray<{ reply_given: string }>;
    expect(given.map(({ reply_given }) => reply_given.length)).toEqual(Array(12).fill(170 * 2 + 5));
  });
});

describe('D-347 §19 — the reading\'s answer', () => {
  it('is two lists of lines, also inside the packet\'s own `emit`; anything else is not one', () => {
    const read = { keep: ['Ana hates perfume.'], open: ['Book the table'] };
    for (const raw of [read, JSON.stringify(read), { emit: read }, { keep: [' Ana hates perfume. ', ' '], open: ['Book the table'] }]) expect(parseActedOnWords(raw)).toEqual(read);
    expect(parseActedOnWords({ keep: [] })).toEqual(NOTHING);
    for (const raw of ['Nothing.', null, {}, { keep: 'Ana' }, { keep: [1] }, { keep: [], open: 'Ana' }]) expect(parseActedOnWords(raw)).toBeNull();
  });

  it('the note\'s own rules go when half their words are a message acted on, or what was done for it, and none that waits has as many', () => {
    const acted = [{ said: 'Buy bread tomorrow, I only eat sourdough.', actions: [{ action: 'work.create (Add a task) with title: Buy bread, due_at: Sat 26 Dec 2026', outcome: 'done' }] },
      { said: '周五前交水费', actions: [{ action: 'work.create with title: 交水费', outcome: 'done' }] }];
    const sift = (lines: string[], open: string[] = []) => withoutActedOnLines(lines, acted, open);
    expect(sift(['Buy bread tomorrow', 'Bread is due Sat 26 Dec 2026', 'User only eats sourdough bread', '交水费'])).toEqual([]);
    expect(sift(['No meat on Fridays', 'Tomorrow the plumber comes at ten', '不吃肉', '—'])).toEqual(['No meat on Fridays', 'Tomorrow the plumber comes at ten', '不吃肉', '—']);
    expect(sift(['I only eat sourdough'], ['I only eat sourdough on weekdays.'])).toEqual(['I only eat sourdough']);
  });

  it('adds only what the note does not have, and leaves the rest of it as it is', () => {
    const note = { intent: 'x', constraints: ['Ana hates perfume. (said on Mon 21 Dec 2026)'], pending: ['Book the table.'], findings: ['f'], completed: ['c'] };
    expect(noteWithActedOnWords(note, { keep: ['Ana hates perfume'], open: ['book the table'] }, [], 'UTC')).toEqual(note);
    expect(noteWithActedOnWords(note, { keep: ['Bo is in Cork'], open: ['Call Bo'] }, [], 'UTC'))
      .toEqual({ ...note, constraints: [...note.constraints, 'Bo is in Cork'], pending: [...note.pending, 'Call Bo'] });
  });
});
