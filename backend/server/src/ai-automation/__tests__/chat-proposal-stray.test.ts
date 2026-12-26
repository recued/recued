import { describe, expect, it, vi } from 'vitest';
import type { ChatDispatchResult, InternalToolRegistry } from '@recued/contracts';
import { runChatTurn } from '../../chat-turn-executor.js';
import { AUTOMATION_PROPOSAL, STRAY_PROPOSAL_SET_ASIDE, proposalTool, strayProposals } from '../chat-proposal.js';

// D-410 §21, "A proposal beside the day's record" (2026-12-24). The season drive, case 1, year 3, check-in 130: the
// owner answered the evening's question with "The rest went as planned.", the model recorded the day and sent the same
// words as a proposal beside the record, and the mixed batch refused all of it, so the day went unrecorded.

const registry: InternalToolRegistry = {
  list: () => [], listByTier: () => [], getByName: () => null,
  dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {},
};
const owner = 'The rest went as planned.';
type Call = { tool: string; args: Record<string, unknown> };
const dissection: Call = { tool: 'request.dissection', args: { schema_version: 1, intent: 'record the rest of the day as planned' } };
const record: Call = { tool: 'episode.record', args: { day: '2029-06-23', records: [{ title: 'Big shop', outcome: 'done' }] } };
const update: Call = { tool: 'work.update', args: { id: 'thread_walks', where_i_am: 'A walk with Biscuit most mornings.' } };
const stray: Call = { tool: AUTOMATION_PROPOSAL, args: { instruction: owner, scope: 'selected' } };
const schedule: Call = { tool: 'recipe.schedule', args: { cron_expression: '0 9 * * 5' } };
const read: Call = { tool: 'work.read', args: { id: 'thread_walks' } };

/** The evening's second turn: the model's outputs in order, what was dispatched, and what the model read each time. */
const evening = async (...outputs: Array<{ response: string; tool_calls: Call[] }>) => {
  const dispatchTool = vi.fn(async (): Promise<ChatDispatchResult> => ({ ok: true, result: { recorded: true } }));
  const packets: Array<{ prior_tool_calls?: unknown }> = [];
  const executeAiCall = vi.fn(async (_: unknown, input: Record<string, unknown>) => {
    packets.push(JSON.parse(String(input['llm.prompt'])));
    return { body: { ...outputs[Math.min(packets.length, outputs.length) - 1]!, events: [] } };
  });
  const result = await runChatTurn({
    session_id: 's1', turn_id: 't1', picker_target: 'self', dispatch_peer_name: null, time_zone: 'Europe/Dublin',
    available_tools: [proposalTool, ...['episode.record', 'work.update', 'work.read', 'recipe.schedule'].map(recipe_slug => ({ recipe_slug }))],
    content: { chat_tail: [], user_message: owner }, correction_context: [], model_layer: 'byok',
  }, {
    executeAiCall, registry, dispatchTool, automationOwnerWords: owner, automationMayReview: () => true,
    emit: () => {}, now: () => Date.parse('2029-06-23T21:00:00Z'),
  });
  const dispatched = dispatchTool.mock.calls.map(call => (call as unknown as [{ tool_name: string }])[0].tool_name);
  return { result, dispatched, packets, executeAiCall };
};

describe('a proposal beside the record of the owner\'s day', () => {
  it('is set aside, and the day is recorded with the model\'s own reply', async () => {
    for (const writes of [[record], [update], [record, update]]) {
      const { result, dispatched, packets } = await evening(
        { response: 'Saturday is recorded now.', tool_calls: [dissection, ...writes, stray] },
        { response: 'Saturday 23 June is recorded: the Big shop, as planned.', tool_calls: [] });
      // Each write meets its own gates: the record runs; the update's id, which no read gave, stops at the identifier
      // guard. Neither is refused with the batch: the model reads what became of both.
      expect(dispatched.includes('episode.record')).toBe(writes.includes(record));
      expect(dispatched).not.toContain(AUTOMATION_PROPOSAL);
      for (const write of writes) expect(JSON.stringify(packets[1]?.prior_tool_calls)).toContain(write.tool);
      expect(result.assistant_content).toContain('Saturday 23 June is recorded: the Big shop, as planned.');
      expect(result.assistant_content).not.toMatch(/verify|Automation|scheduled/);
      expect(result.automation_proposal).toBeUndefined();
      expect(result.automation_eligible).toBeUndefined();
      expect(packets).toHaveLength(2);
      const seen = JSON.stringify(packets[1]!.prior_tool_calls);
      expect(seen).toContain(STRAY_PROPOSAL_SET_ASIDE);
      expect(seen).toContain(AUTOMATION_PROPOSAL);
    }
  });

  it('sets a later proposal in the turn aside too, and ends the turn with the reply', async () => {
    const { result, dispatched, executeAiCall } = await evening(
      { response: 'Recording Saturday.', tool_calls: [dissection, record, stray] },
      { response: 'Saturday 23 June is recorded.', tool_calls: [dissection, stray] });
    expect(dispatched.filter(tool => tool === 'episode.record')).toHaveLength(1);
    expect(dispatched).not.toContain(AUTOMATION_PROPOSAL);
    expect(executeAiCall).toHaveBeenCalledTimes(2);
    expect(result.assistant_content).toContain('Saturday 23 June is recorded.');
    expect(result.assistant_content).not.toMatch(/verify|Automation/);
    expect(result.automation_proposal).toBeUndefined();
    expect(result.final_ai_output?.tool_calls ?? []).toEqual([]);
  });

  it('still ends the turn before dispatch beside anything else, a read or a schedule', async () => {
    for (const other of [schedule, read]) {
      const { result, dispatched, executeAiCall } = await evening(
        { response: 'Recorded, and I scheduled the check.', tool_calls: [dissection, record, stray, other] });
      expect(dispatched).toEqual([]);
      expect(executeAiCall).toHaveBeenCalledTimes(1);
      expect(result.automation_proposal).toBeUndefined();
      expect(result.assistant_content).not.toContain('scheduled the check');
    }
  });

  it('names only proposals beside the day\'s record, and a lone one only after one was set aside', () => {
    expect(strayProposals([dissection, record, stray])).toEqual([stray]);
    expect(strayProposals([update, stray, dissection])).toEqual([stray]);
    expect(strayProposals([record, stray, stray])).toEqual([stray, stray]);
    expect(strayProposals([dissection, stray])).toEqual([]);
    expect(strayProposals([stray])).toEqual([]);
    expect(strayProposals([stray], true)).toEqual([stray]);
    expect(strayProposals([dissection, stray], true)).toEqual([stray]);
    expect(strayProposals([record, stray, read])).toEqual([]);
    expect(strayProposals([stray, schedule], true)).toEqual([]);
    expect(strayProposals([dissection, record])).toEqual([]);
    expect(strayProposals([], true)).toEqual([]);
  });
});
