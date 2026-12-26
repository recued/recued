import { describe, expect, it, vi } from 'vitest';
import type { ChatDispatchResult, InternalToolRegistry } from '@recued/contracts';
import { runChatTurn } from '../../chat-turn-executor.js';
import { clarification } from '../chat-clarification.js';
import { AUTOMATION_PROPOSAL, proposalTool } from '../chat-proposal.js';
import { prepareAutomationChat } from '../prepare-chat.js';

// D-410 §21, "Advice holds back a check, not the lookup" (2026-12-24). A repair shop's owner asked "Whom should we contact
// today?". Chat searched its tools, found the shop's own list of whom to contact and called it, and the whole answer became
// "Would you like advice on your options?": "should we" counts as an ask for advice, and a recipe found by searching was
// refused as a tool of the turn's making. Nine such asks of twelve ended so with a real model; the same ask in other words worked.
const LIST = 'recued-workshop/whom-to-contact';
const search = { recipe_slug: 'tools.search' };
const prepare = (owner: string) =>
  prepareAutomationChat({ family: 'tasks', tools: [proposalTool, search], owner, currentMessage: owner, zone: 'UTC', at: 0 })!;
const ASKS = [
  'Whom should we contact today?',
  'Which customers should I call today?',
  'What should we do first at the shop today?',
  'How much should we charge for brakes?',
  'Can you explain what is wrong with Marta Gil’s car?',
  'Any ideas whom we could call today?',
  'Should we call Marta Gil today or wait until tomorrow?',
];

describe('an ask for advice, or for what to do', () => {
  it.each(ASKS)('may use a recipe Chat finds by searching: %s', (owner) => {
    const prepared = prepare(owner);
    expect(prepared.tools.map((tool) => tool.recipe_slug)).toEqual([search.recipe_slug]);
    expect(prepared.toolRefusal(LIST, undefined, {})).toBeUndefined();
    // The model is told to answer, not to ask the owner whether they want an answer.
    expect(prepared.options).not.toHaveProperty('question');
    expect(prepared.guidance).toMatch(/Look up what the answer rests on/);
    // "Should we cancel the booking?" asks. It is not an order to cancel it.
    expect(prepared.guidance).toMatch(/A question is no order: change, send and start nothing/);
    expect(prepared.guidance).not.toContain('tool_calls=[]');
  });

  it('is still no request for a check: none is offered, and a claim of one is not shown', () => {
    for (const owner of [...ASKS, 'Should I check my open tasks every Monday at 9?', 'Which is better, a daily or a weekly check of my tasks?']) {
      const prepared = prepare(owner);
      expect(prepared.scopes.size, owner).toBe(0);
      expect(prepared.tools.map((tool) => tool.recipe_slug), owner).not.toContain(AUTOMATION_PROPOSAL);
      expect(prepared.unverifiedAnswer('I will remind you every Monday at 9.'), owner).toBeTruthy();
      expect(prepared.unverifiedAnswer('The reminder is now active.'), owner).toBeTruthy();
    }
    expect(prepare('Whom should we contact today?').unverifiedAnswer('Lola Ruiz first: their car is ready.')).toBeUndefined();
  });

  it('leaves what waits for the owner’s choice as it was: a tool found by searching cannot settle it', () => {
    for (const owner of ['Remind me to call the plumber.', 'Check every three weeks.', 'Send it to the usual place.']) {
      const asked = clarification(owner, 'tasks');
      expect(asked?.advice, owner).toBeUndefined();
      expect(prepare(owner).toolRefusal('recued-core/some-recipe', undefined, {}), owner).toBe(prepare(owner).question);
      expect(prepare(owner).question, owner).toBeTruthy();
    }
  });
});

describe('the whole turn', () => {
  const registry: InternalToolRegistry = {
    list: () => [], listByTier: () => [], getByName: () => null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {},
  };
  const turn = async (owner: string, ...outputs: Array<{ response: string; tool_calls: Array<{ tool: string; args: Record<string, unknown> }> }>) => {
    const dispatchTool = vi.fn(async (call: { tool_name: string }): Promise<ChatDispatchResult> => ({ ok: true, result: call.tool_name === 'tools.search'
      ? { query: 'contact today', match_count: 1, matches: [{ recipe_slug: LIST, description: 'Whom the shop has to contact today.', args_schema: { type: 'object', properties: {} } }] }
      : { people: ['Lola Ruiz'] } }));
    let round = 0;
    const executeAiCall = vi.fn(async () => ({ body: { ...outputs[Math.min(round++, outputs.length - 1)]!, events: [] } }));
    const result = await runChatTurn({
      session_id: 's1', turn_id: 't1', picker_target: 'self', dispatch_peer_name: null, time_zone: 'Europe/Madrid',
      available_tools: [proposalTool, search], content: { chat_tail: [], user_message: owner }, correction_context: [], model_layer: 'byok',
    }, { executeAiCall, registry, dispatchTool: dispatchTool as never, automationOwnerWords: owner, automationMayReview: () => true, emit: () => {}, now: () => Date.parse('2026-12-24T09:00:00Z') });
    return { result, dispatched: dispatchTool.mock.calls.map(([call]) => call.tool_name) };
  };
  const LOOK = { response: '', tool_calls: [{ tool: 'tools.search', args: { query: 'whom to contact today' } }] };

  it('⛔ "Whom should we contact today?" gets the list’s answer', async () => {
    const { result, dispatched } = await turn('Whom should we contact today?', LOOK,
      { response: '', tool_calls: [{ tool: LIST, args: {} }] }, { response: 'Lola Ruiz: their car is ready.', tool_calls: [] });
    expect(dispatched).toEqual(['tools.search', LIST]);
    expect(result.assistant_content).toContain('Lola Ruiz: their car is ready.');
    expect(result.automation_proposal).toBeUndefined();
  });

  it('a check the model proposes all the same is not offered', async () => {
    const owner = 'Whom should we contact today?';
    const { result, dispatched } = await turn(owner,
      { response: 'I set it up.', tool_calls: [{ tool: AUTOMATION_PROPOSAL, args: { instruction: owner, scope: 'open', timing: { kind: 'daily', time: '09:00' } } }] });
    expect(dispatched).toEqual([]);
    expect(result.automation_proposal).toBeUndefined();
    expect(result.assistant_content).not.toContain('I set it up');
  });
});
