/** 2026-12-20 — an action the page did not take reads `not_performed` to the model, never the Bridge's `refused`,
 *  and a repeat the turn would not send says why. Both were read as the owner refusing: "the browser action was
 *  refused. I cannot proceed … without your approval for browser actions" (bench 2a05846b, P64-H-r10 and
 *  P64-L-r10), and "blocked by approval rules I cannot bypass" after "This exact call … was already refused"
 *  (its smoke's L′ run). The calls keep the contract's word for the server's own readers. */
import Database from 'better-sqlite3';
import { beforeEach, expect, it } from 'vitest';
import type { ChatPriorToolCall, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { browserActionStatusForModel } from '../browser-action-status-for-model.js';
import { ACTED_ON_WORDS_INSTRUCTION } from '../chat-acted-on-words.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import { BRIEF_INSTRUCTION, __clearSessionBriefs, __clearUnfoldedUserMessages } from '../chat-rolling-brief.js';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';

beforeEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

const refused = (page: string) => ({ after_step: 1, action_status: 'refused', check_status: 'not_requested',
  application_outcome: 'unverified', before_page: page, current_page: page, view_status: 'fresh',
  transition: 'same_document' });
/** A batch stopped at its first step, a selector that matched nothing, as the bench's runs read it. */
const stoppedBatch = (page = 'p-1') => ({ success: false, recipe_id: 'act-on-web-page', browser_state: refused(page),
  errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', message: 'Stopped at step 1 of 2: No element on the page matches the selector.',
    details: { post_action: refused(page) } }],
  steps: [{ do: 'type', error: { code: 'DOM_SELECTOR_NOT_FOUND', details: { post_action: refused(page) } } }] });

it('says not_performed for every action state the page did not take, and leaves the rest as they were', () => {
  const result = stoppedBatch();
  const acknowledged = { after_step: 2, action_status: 'acknowledged', check_status: 'passed' };
  const unrelated = { action_status: 'refused', note: 'no after_step, so not an action state' };
  const value = { result, acknowledged, unrelated, list: [refused('p-2'), 'refused'] };
  const shown = browserActionStatusForModel(value);
  expect(shown.result.browser_state.action_status).toBe('not_performed');
  expect(shown.result.errors[0]!.details.post_action.action_status).toBe('not_performed');
  expect(shown.result.steps[0]!.error.details.post_action.action_status).toBe('not_performed');
  expect(shown.list).toEqual([{ ...refused('p-2'), action_status: 'not_performed' }, 'refused']);
  // Key order stays, so a call reads the same bytes every round.
  expect(Object.keys(shown.result.browser_state)).toEqual(Object.keys(result.browser_state));
  expect(shown.acknowledged).toBe(acknowledged);
  expect(shown.unrelated).toBe(unrelated);
  expect(result.browser_state.action_status).toBe('refused');
  const none = { result: { browser_state: acknowledged } };
  expect(browserActionStatusForModel(none)).toBe(none);
});

it('the turn packet says it in the retained history and the request records; the call keeps refused', () => {
  const result = stoppedBatch();
  const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, args: { page: 'p-1' }, status: 'error',
    result, started_at: 1, completed_at: 2 };
  const { body } = composeChatMainTurnPromptParts({ available_tools: [], content: { chat_tail: [], user_message: 'Log in.' },
    prior_tool_calls: [call], request_execution_context: { successful_calls_for_current_request: [{ invocation_id: 'c1',
      tool_name: 'recued-core/act-on-web-page', args: {}, result: { success: true, browser_state: refused('p-1') } }] } } as never);
  const packet = JSON.parse(body);
  expect(packet.prior_tool_calls[0].result.browser_state.action_status).toBe('not_performed');
  expect(packet.prior_tool_calls[0].result.errors[0].details.post_action.action_status).toBe('not_performed');
  expect(packet.request_execution_context.successful_calls_for_current_request[0].result.browser_state.action_status)
    .toBe('not_performed');
  expect(body).not.toContain('"action_status":"refused"');
  expect(result.browser_state.action_status).toBe('refused');
});

const act: ToolEntry = { name: 'recued-core/act-on-web-page', tier: 1, description: 'Act on web pages.', classification: 'write',
  arg_schema: { type: 'object', properties: { page: { type: 'string' } }, additionalProperties: true }, topic_tags: ['browser'],
  concurrency_safe: false };
const lookup: ToolEntry = { name: 'fixture.lookup', tier: 1, description: 'Look a value up by key.', classification: 'read',
  arg_schema: { type: 'object', properties: { key: { type: 'string' } }, additionalProperties: true }, topic_tags: ['fixture'],
  concurrency_safe: true };

/** One turn through the orchestrator: the model sends `script`'s calls a round each, then answers. Returns the turn's
 *  packets and the brief's, as sent. */
const turn = async (tool: ToolEntry, outcome: unknown, script: ReadonlyArray<Record<string, unknown>>) => {
  const db = new Database(':memory:'); ensureChatSchema(db);
  const store = createChatStore(db); store.createSession({ id: 's' }); store.setRollingBriefEnabled(true);
  const registry: InternalToolRegistry = { list: () => [tool], listByTier: () => [tool],
    getByName: (n) => (n === tool.name ? tool : null), subscribeRefresh: () => () => {}, dispatch: async () => outcome as never };
  const turns: string[] = [], briefs: string[] = [];
  let id = 0, last = 0, round = 0;
  await createChatOrchestrator({ chatStore: store, registry, mintId: () => `id-${String(++id)}`,
    now: () => (last = Math.max(Date.now(), last + 1)),
    selfSignature: { server_kind: 'recued', version: 'test', instance_id: 'action-status' }, broadcast: { emit: () => {} },
    executeAiCall: async (_manifest, input) => {
      const text = String(input['llm.prompt']);
      if (String(input['llm.system_prompt']).startsWith(BRIEF_INSTRUCTION) || 'tool_results_since' in JSON.parse(text)) {
        briefs.push(text);
        return { body: { intent: 'Log in', constraints: [], pending: [], findings: [] } };
      }
      // What else a message acted on says, read beside the note (D-347 §19): nothing here.
      if (input['llm.system_prompt'] === ACTED_ON_WORDS_INSTRUCTION) return { body: { keep: [], open: [] } };
      turns.push(text);
      const args = script[round++];
      return { body: args ? { response: '', events: [], tool_calls: [{ tool: tool.name, args }] }
        : { response: 'The page had no such field.', events: [], tool_calls: [] } };
    },
  }).runTurn({ session_id: 's', message: 'Log in to my notes.', picker_state: { current: 'self' } } as never);
  db.close();
  return { turns, briefs };
};

it('the brief reads not_performed in tool_results_since, as the turn does', async () => {
  const { turns, briefs } = await turn(act, { ok: true, result: stoppedBatch() }, [{ page: 'p-1' }]);
  expect(briefs.length).toBeGreaterThan(0);
  expect(briefs.some((text) => text.includes('"action_status":"not_performed"'))).toBe(true);
  expect(turns.at(-1)).toContain('"action_status":"not_performed"');
  for (const text of [...turns, ...briefs]) expect(text).not.toContain('"action_status":"refused"');
});

it('a repeat the turn would not send says it failed on these arguments, not that it was refused', async () => {
  const { turns } = await turn(lookup, { ok: false, reason: 'invalid_args', detail: 'This tool takes no field "colour".' },
    [{ key: 'a', colour: 'red' }, { key: 'a', colour: 'red' }]);
  const last = turns.at(-1)!;
  expect(last).toContain('already failed in this turn on these arguments and was not sent again');
  expect(last).not.toContain('already refused');
});
