import { describe, expect, it, vi } from 'vitest';
import type { ChatDispatchResult, InternalToolRegistry } from '@recued/contracts';
import { estimateConservativeMessagesTokens } from '@recued/llm';
import { proposalTool } from '../ai-automation/chat-proposal.js';
import { continuedExchangeRows, continuedRequest, continuesStoppedTurn } from '../chat-continue.js';
import { runChatTurn } from '../chat-turn-executor.js';

// 2026-12-22: a Continue turn read "Continue." as its request, so D-410's preparation took it for a correction of a
// proposal and told the model "Use earlier turns only to interpret the structured fields such as scope and timing."
// Found while tracing prose answers to a JSON request after Continue on browser task P; the replay of those answers is
// in bench results/analysis/2026-12-22-continue-replay (this change leaves them as they were).
const registry: InternalToolRegistry = {
  list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {},
};
const ask = "In my browser, open https://notes.example.test and find the note titled 'Bench stock review'. "
  + "Change its title to 'Bench stock review verified' and save it. Then reopen the note and check its saved title. "
  + 'Return the saved values as JSON: {"title":"...","completed":false}.';
const stopped = '{"title":"Bench stock review verified","completed":false}';
const EARLIER_TURNS_ONLY = 'Use earlier turns only to interpret the structured fields';

const turn = async (message: string, reachedRoundLimit: boolean) => {
  const executeAiCall = vi.fn(async (..._call: unknown[]) => ({ body: { response: stopped, tool_calls: [], events: [] } }));
  await runChatTurn({
    session_id: 's1', turn_id: 't2', picker_target: 'self', dispatch_peer_name: null, time_zone: 'UTC',
    available_tools: [proposalTool], correction_context: [], model_layer: 'byok',
    content: { chat_tail: [{ role: 'user', content: ask }, { role: 'assistant', content: stopped }], user_message: message },
    ...(reachedRoundLimit ? { previous_turn_reached_round_limit: true as const } : {}),
  }, {
    executeAiCall, registry, dispatchTool: vi.fn(async (): Promise<ChatDispatchResult> => ({ ok: true, result: {} })),
    automationOwnerWords: message, automationMayReview: () => true,
    emit: () => {}, now: () => Date.parse('2026-12-22T12:00:00Z'),
  });
  expect(executeAiCall).toHaveBeenCalled();
  return JSON.stringify(executeAiCall.mock.calls[0]);
};

describe('Continue under an answer that stopped at its round limit', () => {
  it('is only the Continue control, right after a stopped turn', () => {
    expect(continuesStoppedTurn('Continue.', true)).toBe(true);
    expect(continuesStoppedTurn(' continue ', true)).toBe(true);
    expect(continuesStoppedTurn('Continue.', undefined)).toBe(false);
    expect(continuesStoppedTurn('Continue with the second page.', true)).toBe(false);
  });

  it('carries on with the newest earlier request that is not itself Continue', () => {
    expect(continuedRequest([
      { role: 'user', content: 'An older request.' }, { role: 'assistant', content: 'Done.' },
      { role: 'user', content: ask }, { role: 'assistant', content: 'Stopped at the limit.' },
      { role: 'user', content: 'Continue.' }, { role: 'assistant', content: 'Stopped again.' },
    ])).toBe(ask);
    expect(continuedRequest([{ role: 'user', content: 'Continue.' }])).toBeUndefined();
  });

  it('gets no automation preparation, which a plain "Continue." still gets', async () => {
    const plain = await turn('Continue.', false);
    expect(plain).toContain(EARLIER_TURNS_ONLY);
    expect(plain).toContain('proposal_fields');
    const continued = await turn('Continue.', true);
    expect(continued).not.toContain(EARLIER_TURNS_ONLY);
    expect(continued).not.toContain('proposal_fields');
  });
});

// The fit takes the oldest history first. On a Continue turn that was the exchange it carries on with, so the answering
// call read its task only as an earlier request (bench results/analysis/2026-12-22-continue-replay, round 3).
const BIG = { rows: Array.from({ length: 3_000 }, (_, i) => `row-${i}: the section continues as agreed`) };
const fitted = async (message: string, reachedRoundLimit: boolean, budget?: number) => {
  const prompts: string[] = [];
  const systems: string[] = [];
  let round = 0;
  await runChatTurn({
    session_id: 's2', turn_id: 't3', picker_target: 'self', dispatch_peer_name: null, available_tools: [],
    content: { chat_tail: [{ role: 'user', content: ask }, { role: 'assistant', content: stopped }], user_message: message },
    correction_context: [], model_layer: 'byok',
    ...(reachedRoundLimit ? { previous_turn_reached_round_limit: true as const } : {}),
    ...(budget === undefined ? {} : { input_token_budget: budget }),
  } as never, {
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      prompts.push(String(input['llm.prompt']));
      systems.push(String(input['llm.system_prompt'] ?? ''));
      round += 1;
      return round === 1
        ? { body: { response: '', events: [], tool_calls: [{ tool: 'mail.search', args: { q: 'notes' } }] } }
        : { body: { response: stopped, events: [], tool_calls: [] } };
    },
    registry: {
      list: () => [], listByTier: () => [],
      getByName: () => ({ name: 'mail.search', tier: 1, concurrency_safe: false }),
      dispatch: async () => ({ ok: true, result: BIG }),
      subscribeRefresh: () => () => undefined,
    } as never,
    dispatchTool: async () => ({ ok: true as const, result: BIG }),
    emit: () => undefined, now: () => 1_000,
  } as never);
  const prompt = prompts.at(-1)!;
  return { tail: JSON.parse(prompt).chat_tail as { role: string; content: string }[],
    tokens: estimateConservativeMessagesTokens([{ role: 'system', content: systems.at(-1)! }, { role: 'user', content: prompt }]) };
};

describe('fitting a Continue turn to its window', () => {
  it('counts the rows from the request it continues to the end of the tail', () => {
    expect(continuedExchangeRows([{ role: 'user', content: 'Older.' }, { role: 'assistant', content: 'Done.' },
      { role: 'user', content: ask }, { role: 'assistant', content: 'Stopped.' },
      { role: 'user', content: 'Continue.' }, { role: 'assistant', content: 'Stopped again.' }])).toBe(4);
    expect(continuedExchangeRows([{ role: 'assistant', content: 'Hello.' }])).toBe(0);
  });

  it('keeps the exchange the turn carries on with and bounds the tool results instead', async () => {
    const untrimmed = await fitted('Continue.', true);
    expect(untrimmed.tail.map(row => row.content)).toEqual([ask, stopped]);
    const budget = untrimmed.tokens - 1_000;
    const kept = await fitted('Continue.', true, budget);
    expect(kept.tokens).toBeLessThanOrEqual(budget);
    expect(kept.tail.filter(row => row.role === 'user').map(row => row.content)).toEqual([ask]);
    // Without the round-limit mark the message is new, and the oldest history still goes first.
    const evicted = await fitted('Continue.', false, budget);
    expect(evicted.tail.some(row => row.content === ask)).toBe(false);
  });
});
