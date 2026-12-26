/** D-429 §3.2 — one turn with scripted model answers, through the real Tier 2 handler and send gate. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ExecutionSource, type InternalToolRegistry, type ToolEntry } from '@recued/contracts';
import { deriveTier2ArgSchema } from '@recued/recipes';
import { raiseRoundGather, type RoundMember } from '../chat-gather.js';
import { chatMessageCheck } from '../chat-message-gaps.js';
import { __clearSessionBriefs, __clearUnfoldedUserMessages } from '../chat-rolling-brief.js';
import { createChatTier2Dispatch, type ChatToolHandlerDeps } from '../chat-tool-handlers.js';
import { runChatTurn } from '../chat-turn-executor.js';
import { handleExecute } from '../execute-handler.js';
import { CHAT, COMPOSED, EMAIL, mailRunFixture } from './run-question-mail-fixture.js';

afterEach(() => { __clearSessionBriefs(); __clearUnfoldedUserMessages(); });

const tool: ToolEntry = {
  name: 'recued-core/send-composed-mail', tier: 2, classification: 'unknown', description: 'Send an email.',
  arg_schema: deriveTier2ArgSchema(COMPOSED), topic_tags: [], concurrency_safe: false,
};
const registry: InternalToolRegistry = {
  list: () => [tool], listByTier: () => [tool], getByName: (name) => name === tool.name ? tool : null,
  subscribeRefresh: () => () => {}, dispatch: async () => { throw Error('Use the native dispatch seam'); },
};

const turn = async (...calls: Record<string, unknown>[]) => {
  const f = mailRunFixture();
  const dispatch = createChatTier2Dispatch({
    getRecipeStore: () => f.deps.recipeStore,
    getExecutorConfig: () => f.deps.executorConfig,
    getExecuteRecipe: () => (req, internal) => handleExecute(f.deps, req, internal),
  } as ChatToolHandlerDeps);
  const prompts: string[] = [];
  const dispatchTool = vi.fn(async (r: { arg_values: Record<string, unknown> }) =>
    dispatch(tool.name, r.arg_values, { channel: 'internal_function_call', session_id: 'chat-1', turn_id: 't1', execution_source: CHAT }));
  await runChatTurn({
    session_id: 'chat-1', turn_id: 't1', picker_target: 'self', dispatch_peer_name: null, execution_source: CHAT,
    available_tools: [{ recipe_slug: tool.name }], content: { chat_tail: [], user_message: 'Email dana@example.com about the table on Friday.' },
    correction_context: [], model_layer: 'byok',
  } as never, {
    registry, checkMessage: chatMessageCheck(() => f.deps), rollingBriefEnabled: () => false, dispatchTool,
    executeAiCall: async (_m: unknown, input: Record<string, unknown>) => {
      const next = calls[prompts.length];
      prompts.push(String(input['llm.prompt']));
      return { body: next ? { response: '', events: [], tool_calls: [{ tool: tool.name, args: next }] }
        : { response: 'Waiting for your approval.', events: [], tool_calls: [] } };
    },
    emit: () => undefined, now: () => 1_000,
  } as never);
  return { ...f, prompts, dispatchTool };
};

describe('Chat can correct an unfinished message once', () => {
  it.each(['[Owner]', 'Thanks,\n[Owner]'])('the same draft again goes to the owner: %s', async (body) => {
    const args = { ...EMAIL, body };
    const f = await turn(args, args);
    expect(f.prompts[1]).toContain('The email goes as it is, and nobody fills in [Owner].');
    expect(f.prompts[1]).toContain('The same call again will go to the owner for approval.');
    expect(f.dispatchTool).toHaveBeenCalledTimes(1);
    const ask = await f.asked();
    expect((await f.card(ask as never))?.[0]).toMatchObject({ label: 'Still to fill in', value: '[Owner]' });
    expect(f.mailSend).not.toHaveBeenCalled();
    await f.answer('approve');
    expect(f.mailSend.mock.calls.map(([args]) => args.body_text)).toEqual([body]);
  });

  it('a correction gets the normal approval and only the completed email goes out', async () => {
    const f = await turn({ ...EMAIL, body: 'Thanks, [Owner]' }, EMAIL);
    expect(f.dispatchTool).toHaveBeenCalledTimes(1);
    expect((await f.asked()).handler_kind).toBe('run_question');
    await f.answer('run_once');
    expect(f.mailSend.mock.calls.map(([args]) => args.body_text)).toEqual([EMAIL.body]);
  });

  it('checks a recipe.run setting at its nested path and leaves other refusals alone', () => {
    const f = mailRunFixture();
    const check = chatMessageCheck(() => f.deps);
    const draft = check({ ...tool, tier: 1, name: 'recipe.run' },
      { recipe_id: COMPOSED.recipe_id, config: { ...EMAIL, body: '[Owner]' } }, CHAT);
    expect(draft?.placeholderAt('config.body', '[Owner]')).toBe(true);
    expect(draft?.placeholderAt('body', '[Owner]')).toBe(false);
    expect(draft?.placeholderAt('config.to', '[Owner]')).toBe(false);
  });

  it('a Chat round asking about two messages names each gap with its own recipient', async () => {
    const f = mailRunFixture();
    const held: RoundMember[] = [];
    for (const [who, gap] of [['dana', '[Owner]'], ['pat', '[Date]']] as const) {
      await f.run({ ...EMAIL, to: [who + '@example.test'], body: 'Thanks, ' + gap }, { ...CHAT, turn_id: who } as ExecutionSource,
        (hold) => { held.push({ ...hold, tool_name: tool.name, call_key: who }); return true; });
    }
    await raiseRoundGather(held);
    const ask = await f.asked();
    const value = '[Owner] (to dana@example.test) · [Date] (to pat@example.test)';
    const rows = await f.card(ask as never);
    expect(rows?.[0]).toMatchObject({ label: 'Still to fill in', value });
    expect(rows?.filter((row) => row.label.includes('Still to fill in'))).toHaveLength(1);
    expect(ask.message.text).toContain('Still to fill in: ' + value);
    expect(ask.message.plain?.text).toContain('Still to fill in: ' + value);
  });

  it('a placeholder in another argument still refuses the call on every try', async () => {
    const args = { ...EMAIL, to: ['[Owner]'], body: '[Owner]' };
    const f = await turn(args, args);
    expect(f.prompts[1]).toContain('placeholder');
    expect(f.prompts[2]).toContain('already refused');
    expect(f.dispatchTool).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(0);
  });
});
