/** 2026-12-21 (the owner: "do step 1") — two ways a turn's packet could pass the window it was fitted to.
 *
 *  - A call refused for its size INSIDE the turn ended it: only the turn's first call was tried again under the window
 *    the refusal taught (prompt log 2026-11-20: "A refusal after the first round ends the turn; only the first call
 *    relearns"). Now the call is tried once more too, the fold weighed first, so it folds before it trims.
 *  - The trim measured the prompt the call carries, and the source the call resolves to then swapped in its
 *    thinking-off prompt, which in browser work is the longer (+343 estimated tokens). On the bench's 64,000 window
 *    157 of 411 packets went out past the budget they were fitted to, median 512 over. */
import { afterEach, expect, it } from 'vitest';
import type { InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { LLMError, estimateConservativeMessagesTokens, resetEndpointCapabilities } from '@recued/llm';
import { chatThinkingOffPrompt } from '../chat-output-policy.js';
import { MAIL_WORK_OUTPUT_SHAPE } from '../mail-work-investigation-guidance.js';
import { runChatTurn } from '../chat-turn-executor.js';
import { BRIEF_INSTRUCTION, __clearSessionBriefs, __clearUnfoldedUserMessages } from '../chat-rolling-brief.js';

afterEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); resetEndpointCapabilities(); });

const read: ToolEntry = { name: 'fixture.read', tier: 1, classification: 'read', description: 'Read a file by name.',
  arg_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, topic_tags: ['files'],
  concurrency_safe: true };
/** The same read under a browser toolkit name, which puts the turn in browser work (`browserActionContext`). */
const webRead: ToolEntry = { ...read, name: 'fixture/read-web-text' };
const registryOf = (tool: ToolEntry, text: () => string): InternalToolRegistry => ({ list: () => [tool],
  listByTier: () => [tool], getByName: (n) => (n === tool.name ? tool : null), subscribeRefresh: () => () => {},
  dispatch: async (_tool, args) => ({ ok: true, result: { name: (args as { name: string }).name, text: text() } }) });
const words = (chars: number) => 'The section continues as agreed. '.repeat(Math.ceil(chars / 33)).slice(0, chars);
const estimate = (packet: { system: string; body: string }, system = packet.system): number =>
  estimateConservativeMessagesTokens([{ role: 'system', content: system }, { role: 'user', content: packet.body }]);

/** Reads a, b and c, one a round, with no window known; the call after the reads is refused for its size, once, and
 *  the refusal teaches `relearned` (a function of the system prompt the turn sends). */
const refusedAfterReads = async (opts: {
  readonly relearned: (systemTokens: number) => number | undefined;
  readonly brief?: boolean;
}) => {
  const order: string[] = [];
  const packets: Array<{ system: string; body: string }> = [];
  let main = 0;
  let refused = false;
  let systemTokens = 0;
  const result = await runChatTurn({ session_id: 'mid-turn', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: read.name }], content: { chat_tail: [], user_message: 'Read files a, b and c.' },
    correction_context: [], model_layer: 'byok' } as never, {
    rollingBriefEnabled: () => opts.brief === true,
    resolveInputTokenBudget: () => (refused ? opts.relearned(systemTokens) : undefined),
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      if (String(input['llm.system_prompt']).startsWith(BRIEF_INSTRUCTION)) {
        order.push('brief');
        return { body: { intent: 'Read files a, b and c', constraints: [], pending: [], findings: ['Each file continues as agreed.'] } };
      }
      main += 1;
      systemTokens = Math.ceil(String(input['llm.system_prompt']).length / 2);
      if (main === 4 && !refused) {
        refused = true;
        order.push('refused');
        throw new LLMError('AI_TOKEN_BUDGET_EXCEEDED', 'LLM input too large (400): context_length_exceeded');
      }
      order.push('main');
      packets.push({ system: String(input['llm.system_prompt']), body: String(input['llm.prompt']) });
      const next = ['a', 'b', 'c'][main - 1];
      return { body: next ? { response: '', events: [], tool_calls: [{ tool: read.name, args: { name: next } }] }
        : { response: 'All three read.', events: [], tool_calls: [] } };
    },
    registry: registryOf(read, () => words(20_000)),
    dispatchTool: async (r: { tool_name: string; arg_values: Record<string, unknown> }) =>
      ({ ok: true as const, result: { name: r.arg_values.name, text: words(20_000) } }),
    emit: () => undefined, now: () => 1_000,
  } as never);
  return { order: order.slice(0, order.lastIndexOf('main') + 1), packets, answer: result.assistant_content };
};

it('⛔ tries a call refused for its size inside the turn once more, under the window the refusal taught', async () => {
  const run = await refusedAfterReads({ relearned: (system) => system + 100_000 });
  expect(run.order).toEqual(['main', 'main', 'main', 'refused', 'main']);
  expect(run.answer).toBe('All three read.');
});

it('fits the retry to that window', async () => {
  // Three reads of about 10,000 estimated tokens each, under a window with room for about two.
  let budget = 0;
  const run = await refusedAfterReads({ relearned: (system) => (budget = system + 20_000) });
  expect(run.order).toEqual(['main', 'main', 'main', 'refused', 'main']);
  expect(estimate(run.packets[3]!)).toBeLessThanOrEqual(budget);
  expect(estimate(run.packets[2]!)).toBeLessThan(estimate(run.packets[3]!) * 2);   // precondition: the reads were there
});

it('⛔ weighs the fold before the retry, so it folds before it trims', async () => {
  // Before the refusal no window is known, so no fold runs inside the turn; under the one it taught, the three reads
  // (~30,000 estimated tokens) cross the trigger.
  const run = await refusedAfterReads({ relearned: (system) => system + 36_000, brief: true });
  expect(run.order).toEqual(['main', 'main', 'main', 'refused', 'brief', 'main']);
  expect(run.answer).toBe('All three read.');
});

it('ends the turn when the refusal taught nothing new: the same call would be refused again', async () => {
  const run = await refusedAfterReads({ relearned: () => undefined });
  expect(run.order).toEqual(['main', 'main', 'main']);
  expect(run.answer).toMatch(/too large for the selected model/);
});

/** The packet of the call after one browser read, fitted to `budget`. */
const packetAfterWebRead = async (budget?: number): Promise<{ system: string; body: string }> => {
  const packets: Array<{ system: string; body: string }> = [];
  await runChatTurn({ session_id: 'web', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: webRead.name }], content: { chat_tail: [], user_message: 'Read the page.' },
    correction_context: [], model_layer: 'byok', ...(budget !== undefined ? { input_token_budget: budget } : {}) } as never, {
    rollingBriefEnabled: () => false,
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      packets.push({ system: String(input['llm.system_prompt']), body: String(input['llm.prompt']) });
      return { body: packets.length === 1
        ? { response: '', events: [], tool_calls: [{ tool: webRead.name, args: { name: 'page' } }] }
        : { response: 'Read.', events: [], tool_calls: [] } };
    },
    registry: registryOf(webRead, () => words(20_000)),
    dispatchTool: async (r: { tool_name: string; arg_values: Record<string, unknown> }) =>
      ({ ok: true as const, result: { name: r.arg_values.name, text: words(20_000) } }),
    emit: () => undefined, now: () => 1_000,
  } as never);
  expect(packets).toHaveLength(2);
  return packets[1]!;
};

it('⛔ fits a browser call to the longer prompt it may be sent with, not the one it carries', async () => {
  const whole = await packetAfterWebRead();
  const carried = estimate(whole);
  // The prompt a source that thinks off is sent, built as the orchestrator builds it (`chatOffSystemPrompt`), from
  // functions the code before had too, so this fails there on what the trim does rather than on a missing name.
  const longest = estimate(whole, chatThinkingOffPrompt(whole.system, MAIL_WORK_OUTPUT_SHAPE, true));
  // Precondition: in browser work the thinking-off prompt is the longer one.
  expect(longest).toBeGreaterThan(carried);
  // A budget the packet fits as carried, but not as a source that thinks off would send it: trimmed.
  expect((await packetAfterWebRead(Math.floor((carried + longest) / 2))).body).not.toBe(whole.body);
  // Room for the longer prompt: sent whole.
  expect((await packetAfterWebRead(longest)).body).toBe(whole.body);
});
