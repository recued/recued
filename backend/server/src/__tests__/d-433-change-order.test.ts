/** D-433 §4 — a change of the AI's answer that must wait for another one: how the AI is told to mark it, and what becomes of the
 *  mark. The whole reply, with its card and its follow-up: `d-433-card-turn.test.ts`. */
import { describe, expect, it } from 'vitest';
import { coerceAIOutput, type AIOutput, type ChatDispatchResult, type ToolCall } from '@recued/contracts';

import { createChangeOrder } from '../chat-change-order.js';
import { CARRIED_CARD_LINES_NOTE, CARRIED_HELD_RESULTS_NOTE } from '../chat-orchestrator.js';
import { CHAT_CARD_OUTPUT_SHAPE, CHAT_OUTPUT_SHAPE, chatClaudeSystemPrompt, chatOffSystemPrompt, withChangeMarks } from '../chat-output-policy.js';
import { CHAT_MAIN_TURN_SYSTEM_PROMPT, STANDARD_BRIEF_ACTION_GUIDANCE, composeChatMainTurnSystemPrompt, heldRoundReply } from '../chat-turn-executor.js';

const HELD = { ok: false, reason: 'awaiting_approval', detail: 'plan_id=p' } as ChatDispatchResult;
const DONE = { ok: true, result: {} } as ChatDispatchResult;
const REFUSED = { ok: false, reason: 'invalid_args', detail: 'no such task' } as ChatDispatchResult;
const change = (name: unknown, after?: unknown): ToolCall => ({ tool: 'work.create', args: { title: name }, name, ...(after === undefined ? {} : { after }) });

/** One round's calls through the order, each ending as `ends` says (held, unless named); what each was answered. */
const round = async (order: ReturnType<typeof createChangeOrder>, calls: readonly ToolCall[], ends: Record<string, ChatDispatchResult> = {}) => {
  const ran: unknown[] = [], back: Array<readonly [unknown, string, string]> = [];
  const go = order.inTurn(async (call) => { ran.push(call.args.title); return { result: ends[String(call.args.title)] ?? HELD }; }, (result) => ({ result }));
  for (const call of order.last(calls)) {
    const { result } = await go(call);
    if (!ran.includes(call.args.title) && !result.ok) back.push([call.args.title, result.reason, result.detail ?? '']);
  }
  return { ran, back };
};
const orderOf = (waits = false) => createChangeOrder(async () => waits);

describe('D-433 §4 — a change that waits for another', () => {
  it('is not asked beside it, wherever it stands in the answer, and nor is one that waits for that one', async () => {
    const { ran, back } = await round(orderOf(), [change('Add visit', 'Cancel lunch'), change('Tell Ana', 'add visit '), change('Cancel lunch'), change('Buy oil')]);
    expect(ran).toEqual(['Cancel lunch', 'Buy oil']);
    expect(back.map(([title, reason]) => [title, reason])).toEqual([['Add visit', 'not_asked_yet'], ['Tell Ana', 'not_asked_yet']]);
    expect(back[0]![2]).toContain('it goes after “Cancel lunch”, which waits for the user\'s approval. Once they answer it, this conversation carries on by itself');
  });

  it('goes out when the one it follows is done already, and goes back to the AI when that one did not go through', async () => {
    const after = [change('Cancel lunch'), change('Add visit', 'Cancel lunch')];
    expect((await round(orderOf(), after, { 'Cancel lunch': DONE })).ran).toEqual(['Cancel lunch', 'Add visit']);
    const { ran, back } = await round(orderOf(), after, { 'Cancel lunch': REFUSED });
    expect(ran).toEqual(['Cancel lunch']);
    expect(back).toEqual([['Add visit', 'invalid_args', expect.stringContaining('“Cancel lunch”, which did not go through')]]);
    // A recipe run that ran and failed did not go through either; one that is held waits.
    for (const [ended, reason] of [[{ ok: true, result: {}, run_failed: { reason: 'x' } }, 'invalid_args'], [{ ok: true, result: {}, run_held: { run_id: 'r' } }, 'not_asked_yet']] as const) {
      expect((await round(orderOf(), after, { 'Cancel lunch': ended as unknown as ChatDispatchResult })).back[0]?.[1]).toBe(reason);
    }
  });

  it('a name no change has, and two that wait for each other, go back in the same reply', async () => {
    const { ran, back } = await round(orderOf(), [change('Add visit', 'Cancel supper'), change('A', 'B'), change('B', 'A')]);
    expect(ran).toEqual([]);
    expect(back.map(([title, reason]) => [title, reason])).toEqual([['Add visit', 'invalid_args'], ['A', 'invalid_args'], ['B', 'invalid_args']]);
    expect(back[0]![2]).toContain('no change before it in this answer has the name “Cancel supper”');
  });

  it('one that names itself is good on its own, and what follows it still waits (live, agnes-3.0-flash)', async () => {
    const { ran, back } = await round(orderOf(), [change('Cancel lunch', 'cancel lunch'), change('Add visit', 'Cancel lunch')]);
    expect(ran).toEqual(['Cancel lunch']);
    expect(back.map(([title, reason]) => [title, reason])).toEqual([['Add visit', 'not_asked_yet']]);
  });

  it('⛔ a mark it cannot read never lets the change go out beside one that waits', async () => {
    for (const mark of ['the lunch', true, 1, ['Cancel lunch', 'x'], { name: 'Cancel lunch' }]) {
      expect((await round(orderOf(true), [change('Add visit', mark)])).back[0]?.[1]).toBe('not_asked_yet');
    }
    // No mark: none, or left empty.
    for (const none of [undefined, null, '', ' ', false, []]) expect((await round(orderOf(true), [change('Add visit', none)])).ran).toEqual(['Add visit']);
  });

  it('knows the names of the reply\'s earlier rounds', async () => {
    const order = orderOf();
    await round(order, [change('Cancel lunch')]);
    expect((await round(order, [change('Add visit', 'Cancel lunch')])).back[0]?.[1]).toBe('not_asked_yet');
    const done = orderOf();
    await round(done, [change('Cancel lunch')], { 'Cancel lunch': DONE });
    expect((await round(done, [change('Add visit', 'Cancel lunch')])).ran).toEqual(['Add visit']);
  });

  it('changes nothing in a reply whose AI was not told of the marks', async () => {
    const order = createChangeOrder(undefined), calls = [change('Add visit', 'Cancel lunch'), change('Cancel lunch')];
    expect(order.last(calls)).toBe(calls);
    expect(order.follows(calls[0]!)).toBe(false);
    expect((await round(order, calls)).ran).toEqual(['Add visit', 'Cancel lunch']);
  });

  it('the mark is kept whatever shape the AI wrote the call in', () => {
    const args = { title: 'x' };
    for (const call of [{ tool: 'work.create', args }, { tool_name: 'work.create', args }, { recipe_slug: 'work.create', args }, { name: 'work.create', args },
      { name: 'work.create', input: args }, { name: 'work.create', arguments: args }]) {
      const { tool_calls: [read] } = coerceAIOutput({ response: '', events: [], tool_calls: [{ ...call, after: 'Cancel lunch' }] }) as AIOutput;
      expect(read).toMatchObject({ tool: 'work.create', args, after: 'Cancel lunch' });
    }
  });
});

describe('D-433 §6 — what the AI is told', () => {
  const brief = CHAT_MAIN_TURN_SYSTEM_PROMPT.replace(/"events\\?" RECORDS[^\n]*/u, () => STANDARD_BRIEF_ACTION_GUIDANCE);

  it('the marks and the words on them, in every prompt Chat sends, and nothing else changes', () => {
    expect(brief).toContain('only "tool_calls" requests an action.');
    for (const prompt of [brief, ...(['full', 'index', 'lean-core'] as const).map((mode) => composeChatMainTurnSystemPrompt(mode))]) {
      const told = withChangeMarks(prompt)!;
      expect(told).toContain(CHAT_CARD_OUTPUT_SHAPE);
      expect(told).toMatch(/only (?:"tool_calls" requests an action|a "tool_calls" entry does anything at all)\. Put every change the message calls for in the same "tool_calls"/u);
      expect(told.replace(CHAT_CARD_OUTPUT_SHAPE, CHAT_OUTPUT_SHAPE).replace(/ Put every change the message calls for.*?good on its own\./u, '')).toBe(prompt);
    }
    // No place for them: no marks, so no card.
    expect(withChangeMarks('Answer in JSON.')).toBeUndefined();
    expect(withChangeMarks(CHAT_OUTPUT_SHAPE)).toBeUndefined();
  });

  it('⛔ a Claude is still not asked for its working, nor a model that thinks off', () => {
    const told = withChangeMarks(brief)!;
    for (const sent of [chatClaudeSystemPrompt(told), chatOffSystemPrompt(told, false)]) {
      expect(sent).not.toMatch(/^  "reasoning":/mu);
      expect(sent).toContain('"after": <only for a change that must wait');
    }
  });

  it('the closing line names what comes after', () => {
    expect(heldRoundReply(['Cancel lunch'], [], [], ['Add a calendar event', 'Add a calendar event']))
      .toBe('Waiting for your approval: Cancel lunch. Once you answer it, this conversation carries on by itself with what comes after it: Add a calendar event.');
  });

  it('answers that came since, line by line, are not told as a model that could not answer', () => {
    expect(CARRIED_HELD_RESULTS_NOTE).toContain('settled while no model could carry it on');
    expect(CARRIED_CARD_LINES_NOTE).toBe('Calls this conversation waited on have settled since your last answer. They come first in prior_tool_calls with their outcomes, '
      + 'as if they had just returned: take them into account, and pick up any work in progress they were part of, as well as answering the message. '
      + 'Others asked for with them may still wait for the owner.');
  });
});
