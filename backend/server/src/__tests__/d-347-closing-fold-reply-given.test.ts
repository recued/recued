/** 2026-12-19 (D-347 §12; the owner: "look into the compressing issue, because it happens now it could happen to other
 *  users") — a fold of a scheduled run is told its request is the saved one, kept whole (no rule of it to copy into
 *  `constraints`), and the fold that closes a turn once its reply is complete reads that reply (`reply_given`): the
 *  turn's work is done. Case 1's year on deepseek-flash: every morning's fold copied the "Your day" request's rules, kept
 *  "Send the final suggestion reply" in `pending`, and on 10 of 67 mornings spent its 16,000 tokens before writing
 *  anything. The owner's own turns read it too since the owner's "yes to both": 73 of 122 of their closing briefs kept
 *  the answer as work still to do, 8 of 131 with the reply. */
import { afterEach, expect, it } from 'vitest';
import type { InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { ACTED_ON_WORDS_INSTRUCTION } from '../chat-acted-on-words.js';
import { runChatTurn } from '../chat-turn-executor.js';
import {
  ACTED_ON_BRIEF_GUIDANCE, BRIEF_INSTRUCTION, OWN_REQUEST_BRIEF_GUIDANCE, REPLY_GIVEN_BRIEF_GUIDANCE, SAVED_REQUEST_BRIEF_GUIDANCE, buildBriefPrompt,
  __clearSessionBriefs, __clearUnfoldedUserMessages,
} from '../chat-rolling-brief.js';

afterEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

const page: ToolEntry = { name: 'fixture.page', tier: 1, classification: 'read', description: 'Read a page by name.',
  arg_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, topic_tags: ['web'],
  concurrency_safe: true };
const note: ToolEntry = { name: 'fixture.note', tier: 1, classification: 'write', description: 'Save a note.',
  arg_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, topic_tags: ['notes'],
  concurrency_safe: false };
const registry: InternalToolRegistry = { list: () => [page, note], listByTier: () => [page, note],
  getByName: (n) => [page, note].find((t) => t.name === n) ?? null,
  subscribeRefresh: () => () => {}, dispatch: async () => { throw Error('Use the native dispatch seam'); } };
const outline = (name: string, chars: number) => `OUTLINE-${name.toUpperCase()} ` + 'A heading and its links. '.repeat(Math.ceil(chars / 25)).slice(0, chars);
const runResult = (name: string, chars: number) => {
  const render = [{ type: 'json', data: { outline: outline(name, chars) } }];
  return { recipe_id: 'fixture-page', success: true, output: { render }, steps: [], errors: [] };
};
const SAVED = '[Scheduled request: ps_1, occurrence ps_1:1:1, saved revision 1. Execute the saved request below. This is an '
  + 'unattended turn; use normal approvals for writes.]\nRead pages a, b and c, and reply with what each lists.';
const scheduled = { channel: 'schedule', actor: 'system', schedule_id: 'ps_1', cron: '0 7 * * 6',
  prompt_schedule: { schedule_id: 'ps_1', occurrence_id: 'ps_1:1:1', revision: 1, due_at: 1_000, cron: '0 7 * * 6' },
  chat_session_id: 's', turn_id: 't' };
/** The owner's own chat in the app, the source an owner's turn carries (`isOwnAppChatSource`). */
const ownChat = { channel: 'chat', actor: 'user_self', chat_session_id: 's', turn_id: 't' };
const ANSWER = 'All three read: each lists its links.';
const ASKED = 'All three read. I have asked you to approve a note of what each lists.';

/** Three page reads, then an answer (or, with `fails`, a model call that fails in its place; with `held`, the answer
 *  beside a note held for the owner's yes): every fold call the turn made, its system prompt and its packet, and the
 *  order of its main and fold calls. */
const readThree = async (opts: { scheduled?: true; chars?: number; input_token_budget?: number; fails?: true; held?: true }) => {
  const folds: Array<{ system: string; packet: Record<string, unknown> }> = [];
  const order: string[] = [];
  let main = 0; let notes = 0;
  await runChatTurn({ session_id: `given-${String(Math.random())}`, turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: page.name }, { recipe_slug: note.name }],
    content: { chat_tail: [], user_message: opts.scheduled ? SAVED : 'Read pages a, b and c, and reply with what each lists.' },
    execution_source: opts.scheduled ? scheduled : ownChat,
    correction_context: [], model_layer: 'byok', ...(opts.input_token_budget !== undefined ? { input_token_budget: opts.input_token_budget } : {}) } as never, {
    rollingBriefEnabled: () => true,
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      const system = String(input['llm.system_prompt']);
      if (system.startsWith(BRIEF_INSTRUCTION)) {
        folds.push({ system, packet: JSON.parse(String(input['llm.prompt'])) as Record<string, unknown> });
        order.push('fold');
        return { body: { intent: 'Read pages a, b and c', constraints: [], pending: [], findings: ['Each page lists its links.'] } };
      }
      if (system === ACTED_ON_WORDS_INSTRUCTION) { order.push('reading'); return { body: { keep: [], open: [] } }; }
      main += 1;
      order.push('main');
      const next = ['a', 'b', 'c'][main - 1];
      if (next === undefined && opts.fails) throw new Error('The provider is unavailable.');
      if (next === undefined && opts.held) return { body: { response: ASKED, events: [], tool_calls: [{ tool: note.name, args: { text: 'Each lists its links.' } }] } };
      return { body: next ? { response: '', events: [], tool_calls: [{ tool: page.name, args: { name: next } }] }
        : { response: ANSWER, events: [], tool_calls: [] } };
    },
    registry,
    dispatchTool: async (r: { tool_name?: string; arg_values: Record<string, unknown> }) => (r.tool_name === note.name && ++notes > 0
      ? { ok: false as const, reason: 'awaiting_approval', detail: 'plan_id=p-1. It was sent to the owner for approval and runs by itself once they approve it.' }
      : { ok: true as const, result: runResult(String(r.arg_values.name), opts.chars ?? 2_000) }),
    emit: () => undefined, now: () => 1_000,
  } as never);
  return { folds, order, notes };
};

it('puts the reply given right after the request, and nothing when there is none', () => {
  const since: never[] = [];
  const given = JSON.parse(buildBriefPrompt({ userMessage: 'Plan my day.', replyGiven: '- Walk at 08:00.', previous: null, since })) as Record<string, unknown>;
  expect(Object.keys(given).slice(0, 2)).toEqual(['user_request', 'reply_given']);
  expect(given.reply_given).toBe('- Walk at 08:00.');
  const none = JSON.parse(buildBriefPrompt({ userMessage: 'Plan my day.', previous: null, since })) as Record<string, unknown>;
  expect('reply_given' in none).toBe(false);
});

it('a scheduled run\'s closing fold is told its request is the saved one, and reads the reply it gave', async () => {
  const { folds, order } = await readThree({ scheduled: true });
  expect(order.at(-1)).toBe('fold');
  const closing = folds.at(-1)!;
  expect(closing.system).toBe(`${BRIEF_INSTRUCTION}\n\n${SAVED_REQUEST_BRIEF_GUIDANCE}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE}`);
  expect(closing.packet.user_request).toBe(SAVED);
  expect(Object.keys(closing.packet).slice(0, 2)).toEqual(['user_request', 'reply_given']);
  expect(closing.packet.reply_given).toBe(ANSWER);
});

it('the owner\'s own turn\'s closing fold reads the reply it gave, and is told of no saved request', async () => {
  const { folds, order } = await readThree({});
  expect(order.at(-1)).toBe('fold');
  const closing = folds.at(-1)!;
  // 2026-12-25 (D-347 §20) — and that the request itself is no rule of theirs.
  expect(closing.system).toBe(`${BRIEF_INSTRUCTION}\n\n${REPLY_GIVEN_BRIEF_GUIDANCE} ${OWN_REQUEST_BRIEF_GUIDANCE}`);
  expect(closing.packet.user_request).toBe('Read pages a, b and c, and reply with what each lists.');
  expect(Object.keys(closing.packet).slice(0, 2)).toEqual(['user_request', 'reply_given']);
  expect(closing.packet.reply_given).toBe(ANSWER);
});

const saved = (scheduled: boolean) => (scheduled ? `${BRIEF_INSTRUCTION}\n\n${SAVED_REQUEST_BRIEF_GUIDANCE}` : BRIEF_INSTRUCTION);

it.each([['a scheduled run', true], ['the owner\'s own turn', false]] as const)('a fold inside %s is given no reply yet', async (_label, scheduled) => {
  // 70,000 characters an outline: the turn folds before its answer.
  const { folds, order } = await readThree({ ...(scheduled ? { scheduled: true as const } : {}), chars: 70_000, input_token_budget: 128_000 });
  const before = order.slice(0, order.lastIndexOf('main')).filter((step) => step === 'fold').length;
  expect(before).toBeGreaterThan(0);
  for (const fold of folds.slice(0, before)) {
    expect(fold.system).toBe(saved(scheduled));
    expect('reply_given' in fold.packet).toBe(false);
  }
});

it.each([['a scheduled run', true], ['the owner\'s own turn', false]] as const)('%s that ended without its answer closes with no reply given', async (_label, scheduled) => {
  const { folds, order } = await readThree({ ...(scheduled ? { scheduled: true as const } : {}), fails: true });
  expect(order.at(-1)).toBe('fold');
  const closing = folds.at(-1)!;
  expect(closing.system).toBe(saved(scheduled));
  expect('reply_given' in closing.packet).toBe(false);
});

it.each([['a scheduled run', true], ['the owner\'s own turn', false]] as const)('%s that waits on a yes closes with no reply given: what it asked is not done', async (_label, scheduled) => {
  const { folds, order, notes } = await readThree({ ...(scheduled ? { scheduled: true as const } : {}), held: true });
  // Held, not looped: the three reads and the answer beside the note, and the note dispatched once.
  expect([order.filter((step) => step === 'main').length, notes]).toEqual([4, 1]);
  const closing = folds.at(-1)!;
  expect('reply_given' in closing.packet).toBe(false);
  // 2026-12-25 (D-347 §19) — the owner's own request is told as acted on, with what it waits for; a saved one is not theirs.
  expect(order.slice(-2)).toEqual(scheduled ? ['main', 'fold'] : ['fold', 'reading']);
  expect(closing.system).toBe(scheduled ? saved(true) : `${BRIEF_INSTRUCTION}\n\n${ACTED_ON_BRIEF_GUIDANCE}`);
  expect(closing.packet.acted_on_user_statements).toEqual(scheduled ? undefined : [{ said: 'Read pages a, b and c, and reply with what each lists.',
    actions: [{ action: 'fixture.note with text: Each lists its links.', outcome: 'held for the owner\'s yes' }] }]);
});
