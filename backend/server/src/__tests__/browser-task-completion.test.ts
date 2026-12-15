import { describe, expect, it, vi } from 'vitest';
import type { AIOutput, InternalToolRegistry, ToolEntry } from '@recued/contracts';
import { BROWSER_COMPLETION_GUIDANCE, BROWSER_COMPLETION_INCOMPLETE, BROWSER_COMPLETION_REPAIR,
  createBrowserTaskCompletion, nextListingComparisonRead, requestedListingComparison } from '../browser-task-completion.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { CHAT_MAIN_TURN_SYSTEM_PROMPT, runChatTurn } from '../chat-turn-executor.js';
import type { ExecuteChatAiCall } from '../chat-orchestrator.js';

const request = 'Save the changed record, then open it and verify the saved values.';
const save = 'Save the changed record', verify = 'open it and verify the saved values';
const pending = (requirement: string) => ({ requirement, status: 'pending' });
const confirmed = (requirement: string, call: number, quote: string) => ({ requirement, status: 'confirmed', evidence: [{ call, quote }] });
const output = (progress?: unknown, tools = false): AIOutput => ({ response: tools ? '' : 'Finished.', events: [],
  tool_calls: tools ? [{ tool: 'recued-core/act-on-web-page', args: {} }] : [],
  ...(progress === undefined ? {} : { browser_task_progress: progress }) });
const saved = { tool_name: 'recued-core/act-on-web-page', status: 'ok', result: { success: true,
  output: { render: [{ data: { steps: ['saved the changed record'], outline: 'Record list: the new value' } }] } } };
const reopened = { ...saved, result: { success: true, output: { render: [{ data: { outline: 'Record detail: the saved value' } }] } } };
const packet = (...calls: unknown[]) => JSON.stringify({ prior_tool_calls: calls });

describe('turn-local browser completion checks', () => {
  it('pins omitted requirements and allows a complete, source-linked final without another model call', () => {
    const guard = createBrowserTaskCompletion(request);
    expect(guard.check(output([pending(save), pending(verify)], true), packet())).toBe('continue');
    expect(guard.check(output([confirmed(save, 0, 'saved the changed record')], true), packet(saved))).toBe('continue');
    expect(guard.context().requirements).toEqual([{ requirement: save, status: 'confirmed' }, pending(verify)]);
    expect(guard.check(output([confirmed(save, 0, 'saved the changed record'),
      confirmed(verify, 1, 'Record detail: the saved value')]), packet(saved, reopened))).toBe('complete');
  });

  it('repairs an early final once and never drops a pending verification to make it pass', () => {
    const guard = createBrowserTaskCompletion(request);
    guard.check(output([pending(save), pending(verify)], true), packet());
    const incomplete = output([confirmed(save, 0, 'saved the changed record')]);
    expect(guard.check(incomplete, packet(saved))).toBe('repair');
    expect(guard.context().requirements).toContainEqual(pending(verify));
    expect(guard.check(incomplete, packet(saved))).toBe('unverified');
  });

  it.each(['failed', 'held', 'omitted', 'arguments', 'invented', 'wrong-index'])(
    'refuses an unsupported confirmation: %s', mode => {
      const guard = createBrowserTaskCompletion(save);
      const result = mode === 'held' ? { ...saved.result, run_held: {} }
        : mode === 'omitted' ? { __omitted: true, preview: 'saved the changed record' }
          : mode === 'failed' ? { ...saved.result, success: false } : saved.result;
      const call = { ...saved, result: mode === 'arguments' ? { success: true } : result,
        args: { quote: 'saved the changed record' } };
      expect(guard.check(output([confirmed(save, mode === 'wrong-index' ? 1 : 0,
        mode === 'invented' ? 'a result nobody returned' : 'saved the changed record')]), packet(call))).toBe('repair');
      expect(guard.context().requirements).toEqual([pending(save)]);
    });

  it('rejects model-invented requirements and duplicate rows, and accepts an honest unverified end', () => {
    const guard = createBrowserTaskCompletion(save);
    expect(guard.check(output([pending('Delete the record')], true), packet())).toBe('continue');
    expect(guard.context().requirements).toEqual([]);
    expect(guard.check(output([pending(save), pending(save)]), packet())).toBe('repair');
    expect(guard.check(output([{ requirement: save, status: 'unverified' }]), packet())).toBe('unverified');
  });

  it('can retain the user requirements an explicit follow-up refers to', () => {
    const guard = createBrowserTaskCompletion('Continue that task.', [request]);
    expect(guard.check(output([pending(save), pending(verify)], true), packet())).toBe('continue');
    expect(guard.context().requirements).toEqual([pending(save), pending(verify)]);
  });

  it('checks citations against fitted source positions and excludes nested omission previews', () => {
    for (const calls of [[saved], [{ ...reopened, result: { success: true, output: {
      __omitted: true, preview: 'Record detail: the saved value' } } }]]) {
      const guard = createBrowserTaskCompletion(verify);
      expect(guard.check(output([confirmed(verify, 0, 'Record detail: the saved value')]), packet(...calls))).toBe('repair');
    }
    const guard = createBrowserTaskCompletion(verify);
    expect(guard.check(output([confirmed(verify, 0, 'Record detail: the saved value')]), packet({ ...reopened,
      result: { success: true, output: { duplicate_read: { note: 'Record detail: the saved value' } } } }))).toBe('repair');
  });
});

const run = async (replies: AIOutput[], browser = true, failRepair?: 'provider' | 'length', participate = true,
  comparison?: { request: string; capture: unknown; inspection?: unknown; continuation?: { url: string; capture: unknown } }) => {
  const entry: ToolEntry = { name: 'recued-core/act-on-web-page', tier: 2, description: 'Act in browser', arg_schema: {},
    classification: 'write', risk_tier: 'write', concurrency_safe: false, topic_tags: ['browser'] };
  const inspect: ToolEntry = { ...entry, name: 'recued-core/inspect-web-page', classification: 'read', risk_tier: 'read' };
  const registry: InternalToolRegistry = { list: () => [entry, inspect], listByTier: () => [entry, inspect],
    getByName: name => name === inspect.name ? inspect : name === entry.name ? entry : null,
    dispatch: async () => ({ ok: true, result: saved.result }), subscribeRefresh: () => () => {} };
  const packets: Record<string, unknown>[] = [], prompts: string[] = [];
  const executeAiCall = vi.fn<ExecuteChatAiCall>(async (_manifest, input) => {
    packets.push(JSON.parse(String(input['llm.prompt']))); prompts.push(String(input['llm.system_prompt']));
    const body = replies.shift();
    if (replies.length === 0 && failRepair === 'provider') throw new Error('simulated completion repair failure');
    return replies.length === 0 && failRepair === 'length' ? { body: { response: 42 }, finish_reason: 'length' as const } : { body };
  });
  const dispatchTool = vi.fn(async ({ tool_name, arg_values }: { tool_name: string; arg_values?: { steps?: { url?: string }[] } }) => ({
    ok: true as const, result: tool_name === inspect.name ? comparison?.inspection ?? { outline: 'Record list before any edit' }
      : comparison?.continuation && arg_values?.steps?.[0]?.url === comparison.continuation.url ? comparison.continuation.capture
      : comparison?.capture ?? saved.result,
  }));
  const emit = vi.fn();
  const result = await runChatTurn({ session_id: 's', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: entry.name, args_schema: {} }], content: { chat_tail: [], user_message: comparison?.request ?? save },
    correction_context: [], model_layer: 'byok', system_prompt: CHAT_MAIN_TURN_SYSTEM_PROMPT,
    ...(participate ? { browser_task_completion: true } : {}),
    ...(browser ? { named_pages: [{ tool_name: inspect.name, page: 'https://example.org/' }] } : {}) },
  { registry, dispatchTool, executeAiCall, emit, now: () => 1 } as never);
  return { result, executeAiCall, dispatchTool, packets, prompts, emit };
};

it('reviews a completed comparison once when the current packet has unchecked linked rows', async () => {
  const data_ref = 'data:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const page = 'bridge:owner:1:DOCUMENT', url = 'https://example.org/catalog';
  const table = { page, url, data_ref, rows: [['Offer']], data_columns: [{ field: 'Name' }], data_source_complete: true,
    linked_read: { rows: 1, column: 'Name', step: { do: 'read', urls_from: data_ref } },
    cell_link_urls: [{ row: 1, column: 1, url: url + '/offer' }] };
  const capture = { recipe_id: 'act-on-web-page', success: true,
    output: { render: [{ type: 'json', data: { tabs: [{ page, url, reads: [{ table }] }] } }] } };
  const finished = output();
  const f = await run([output(undefined, true), finished, finished], true, undefined, false,
    { request: 'Compare the available offers.', capture });
  expect(f.executeAiCall).toHaveBeenCalledTimes(3);
  expect(f.packets[2]!.output_feedback).toContain('browser_table_inputs.unread_row_links');
  expect(f.dispatchTool.mock.calls.filter(([call]) => call.tool_name === 'recued-core/act-on-web-page')).toHaveLength(1);
  expect(f.result.assistant_content).toBe('Finished.');
});

it('dispatches the witnessed next page before finalizing an overall listing comparison', async () => {
  const base = 'https://example.org/', next = base + 'page/2', detail = base + 'offers/a';
  const page = 'bridge:owner:1:CATALOG';
  const html = '<main><table id="offers"><thead><tr><th>Offer</th></tr></thead>'
    + '<tbody><tr><td><a ref="e1" href="/offers/a">A</a></td></tr></tbody></table>'
    + '<a ref="e2" href="/page/2" rel="next">Next</a></main>';
  const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false,
    complete: true, truncated: false, settled: true };
  const view = { page, url: base, read_state: state, outline: 'Offer A.',
    extraction_targets: browserExtractionTargets(html, { url: base, whole: true, complete: true }),
    interaction_targets: browserInteractionTargets(html, { url: base, whole: true, truncated: false }) };
  const inspection = { recipe_id: 'inspect-web-page', success: true, output: { render: [{ type: 'json', data: view }] } };
  const captured = (url: string, name: string) => ({ recipe_id: 'act-on-web-page', success: true, output: { render: [{
    type: 'json', data: { tabs: [{ page: 'bridge:owner:2:' + name, url, reads: [{ read_state: state, outline: name }] }] },
  }] } });
  const request = 'Open ' + base + ' and find the lowest fee.';
  const scenario = { inspection, capture: captured(detail, 'A'), continuation: { url: next, capture: captured(next, 'B') } };
  const draft = { ...output(), response: 'A is the lowest at $12.' };
  const final = { ...output(), response: 'B is the lowest at $8.' };
  const f = await run([output(undefined, true), draft, final], true, undefined, false, { ...scenario, request });
  expect(f.dispatchTool.mock.calls.at(-1)?.[0].arg_values).toEqual({
    page, steps: [{ do: 'read', url: next, form: 'outline' }],
  });
  expect(f.result.assistant_content).toBe(final.response);
  expect(f.executeAiCall).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(f.emit.mock.calls)).not.toContain(draft.response);

  for (const limit of ['Use only the first page.', 'Use this listing.', 'Do not follow links.']) {
    expect(requestedListingComparison(request + ' ' + limit)).toBeUndefined();
  }
  const limited = await run([output(undefined, true), draft], true, undefined, false,
    { ...scenario, request: request + ' Use only the first page.' });
  expect(limited.result.assistant_content).toBe(draft.response);
  expect(limited.dispatchTool).toHaveBeenCalledTimes(2);
});

it('routes a listing continuation on its observed browser after the listing tab has navigated', () => {
  const root = 'https://example.org/', next = root + 'page/2';
  const step = { do: 'read', url: next, form: 'outline' };
  const source_page = 'bridge:owner:1:CATALOG', page = 'bridge:owner:1:DETAIL';
  const packet = (handle: string, source = source_page) => JSON.stringify({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    browser_recovery: { state: 'linked_read_available' },
    browser_table_inputs: { unread_links: [{ source_url: root, source_page: source, read: step }] },
    browser_context: { pages: [{ document_handle: handle, url: root + 'offer/a' }] },
  });
  expect(nextListingComparisonRead(packet(page), new Set([root]))).toEqual({
    url: next, call: { tool: 'recued-core/act-on-web-page', args: { page, steps: [step] } },
  });
  expect(nextListingComparisonRead(packet('bridge:other:1:DETAIL'), new Set([root]))).toBeUndefined();
  expect(nextListingComparisonRead(packet(page, ''), new Set([root]))).toBeUndefined();
  expect(nextListingComparisonRead(packet(page), new Set([root, next]))).toBeUndefined();
});

it('reads only the still-unchecked links of an observed listing successor', () => {
  const root = 'https://example.org/', next = root + 'page/2', row = root + 'offer/b';
  const page = 'bridge:owner:1:DETAIL', source_page = 'bridge:owner:1:SECOND';
  const step = { do: 'read', urls: [row], form: 'text' };
  const packet = JSON.stringify({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    browser_context: { pages: [{ url: root + 'offer/a', document_handle: page }] },
    browser_table_inputs: { unread_row_links: [{ source_url: next, source_page, preceding_listing: root,
      remaining: 1, read: step }] },
  });
  expect(nextListingComparisonRead(packet, new Set([root]))).toEqual({
    call: { tool: 'recued-core/act-on-web-page', args: { page, steps: [step] } }, listing: next, rows: [row],
  });
  expect(nextListingComparisonRead(packet, new Set([next]))).toBeUndefined();
  expect(nextListingComparisonRead(packet, new Set([root]), new Set([row]))).toBeUndefined();
});

it('integrates checklist retention into the real loop without an extra clean-path model call', async () => {
  const f = await run([output([pending(save)], true), output([confirmed(save, 1, 'saved the changed record')])]);
  expect(f.result.assistant_content).toBe('Finished.');
  expect(f.executeAiCall).toHaveBeenCalledTimes(2);
  expect(f.dispatchTool.mock.calls.map(([call]) => call.tool_name)).toEqual(['recued-core/inspect-web-page', 'recued-core/act-on-web-page']);
  expect(f.prompts[0]).toContain(BROWSER_COMPLETION_GUIDANCE);
  expect(f.packets[1]!.browser_task_context).toMatchObject({ requirements: [pending(save)] });
});

it('withholds an unsupported final, bounds correction to one call, and performs no recovery action itself', async () => {
  const f = await run([output([pending(save)], true), output(), output()]);
  expect(f.executeAiCall).toHaveBeenCalledTimes(3);
  expect(f.dispatchTool.mock.calls.filter(([call]) => call.tool_name === 'recued-core/act-on-web-page')).toHaveLength(1);
  expect(f.packets[2]!.output_feedback).toContain(BROWSER_COMPLETION_REPAIR);
  expect(f.result.assistant_content).toBe(BROWSER_COMPLETION_INCOMPLETE);
  expect(JSON.stringify(f.emit.mock.calls)).not.toContain('Finished.');
});

it('keeps ordinary non-browser replies on their existing path', async () => {
  const f = await run([output()], false);
  expect(f.executeAiCall).toHaveBeenCalledTimes(1);
  expect(f.result.assistant_content).toBe('Finished.');
  expect(f.prompts[0]).not.toContain(BROWSER_COMPLETION_GUIDANCE);
});

it('keeps gateway-style callers without the owner-Chat policy flag on their existing contract', async () => {
  const f = await run([output([pending(save)], true), output()], true, undefined, false);
  expect(f.executeAiCall).toHaveBeenCalledTimes(2);
  expect(f.result.assistant_content).toBe('Finished.');
  expect(f.prompts[0]).not.toContain(BROWSER_COMPLETION_GUIDANCE);
});

it.each(['provider', 'length'] as const)('retains the actual %s failure when completion correction cannot finish', async failure => {
  const f = await run([output([pending(save)], true), output(), output()], true, failure);
  expect(f.executeAiCall).toHaveBeenCalledTimes(3);
  expect(f.dispatchTool.mock.calls.filter(([call]) => call.tool_name === 'recued-core/act-on-web-page')).toHaveLength(1);
  expect(f.result.assistant_content).not.toBe(BROWSER_COMPLETION_INCOMPLETE);
  expect(f.result.assistant_content).toContain(failure === 'provider' ? 'provider failed' : 'output limit');
});
