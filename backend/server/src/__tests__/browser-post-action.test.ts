import { expect, it, vi } from 'vitest';
import { BRIDGE_PAGE_GONE_MESSAGE, isBridgeFormGuard, isBrowserPostActionState, parseBrowserActSteps, readBrowserFailure, type AIOutput, type BrowserPageObservation,
  type ChatDispatchResult, type ChatPriorToolCall, type InternalToolRegistry, type RecipeDefinition } from '@recued/contracts';
import { executeRecipe, type ExecutionContext } from '@recued/engine';
import { IngredientError } from '@recued/ingredients';
import { createBridgeDomAdapter, heldBatchTabs } from '../bridges/dom-adapter.js';
import { createBrowserBatchAdmissions } from '../bridges/browser-batch-admission.js';
import { BrowserClickLoop } from '../bridges/browser-click-loop.js';
import { browserPostActionState } from '../bridges/browser-post-action.js';
import { limitBrowserFailureDetails } from '../bridges/browser-failure-budget.js';
import { createPageReadStore } from '../bridges/page-outline.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { withRunAbortContext } from '../execution/run-abort-context.js';
import { composeChatMainTurnPromptParts, runChatTurn } from '../chat-turn-executor.js';
import { generatedBrowserFileDownload, requestedGeneratedFiles, withGeneratedFileObservation } from '../chat-browser-file-output.js';
import { projectRunResultForAgent } from '../run-result-agent-projection.js';
import type { DispatchOutcome, DispatchRequest } from '../bridges/dispatcher.js';

const page = 'bridge:work:7:DOC', url = 'https://example.org/notes/login';
const ok = (outputs: Record<string, unknown>): DispatchOutcome => ({ kind: 'completed', bridge_client_token_id: 'work', attempts: 1,
  result: { command_id: 'c', status: 'ok', bridge_version: '0.0.12', duration_ms: 1, idempotency_key_seen: false, outputs } });
const setup = (answer?: (request: DispatchRequest) => DispatchOutcome, targetChecks = true, batchAdmissions = createBrowserBatchAdmissions()) => {
  let view = '<main><h1>Login</h1><input id="email"><button>Login</button></main>';
  let currentUrl = url;
  const dispatch = vi.fn(async (request: DispatchRequest) => answer?.(request) ?? (['inspect', 'reread'].includes(request.action)
    ? ok({ page: request.args.page, url: currentUrl, title: 'Notes', html: view, loading: false, truncated: false })
    : request.action === 'wait_for_element' ? ok({ page, url: 'https://example.org/notes/', title: 'Notes', found: false })
    : (view = '<main><h1>My notes</h1><button>Add note</button><a>View</a></main>', currentUrl = 'https://example.org/notes/',
      ok({ page, url: 'https://example.org/notes/', title: 'Notes', clicked: true, sent: true, moved: false }))));
  const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(), batchAdmissions,
    manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
    getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true,
      runs: ({ args }) => args.require_target === undefined || targetChecks }) });
  const act = (steps: unknown[]) => adapter({ slug: 'dom-act', risk_tier: 'write', input: { target: '*://*/*', page, steps }, output: {},
    stepMeta: { run_id: 'post-action', recipe_id: 'act-on-web-page', step_id: 'act' } });
  return { dispatch, adapter, act };
};

it('refuses a batch before its first write if the Bridge would ignore a later required target', async () => {
  const { dispatch, act } = setup(undefined, false);
  await expect(act([{ do: 'type', selector: '#email', value: 'test' },
    { do: 'click', selector: 'button', require_target: { url } }])).rejects.toMatchObject({
    code: 'ROLE_RESTRICTION', details: { executed: false }, message: expect.stringContaining('step 2'),
  });
  expect(dispatch).not.toHaveBeenCalled();
});

const clickPage = (html: string, extra: Record<string, unknown> = {}) =>
  ok({ page, url, title: 'Notes', html, loading: false, settled: true, truncated: false, ...extra });
const nextButton = '<button id="next" ref="e1">Next</button>';
const clickNext = [{ do: 'click', selector: '#next' }];

async function chatClicks(act: ReturnType<typeof setup>['act'], steps: unknown[], limit: number, user_message = 'Go to the next page.') {
  const entry = { name: 'recued-core/act-on-web-page', tier: 2, description: '', topic_tags: [],
    classification: 'unknown', concurrency_safe: false,
    arg_schema: { properties: { steps: { 'x-recued-browser-act-direct': true } } } } as const;
  const registry: InternalToolRegistry = { list: () => [entry], listByTier: () => [entry], getByName: name => name === entry.name ? entry : null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  let rounds = 0;
  let stopped: IngredientError | undefined;
  const dispatchTool = async (): Promise<ChatDispatchResult> => {
    try {
      const data = await act(steps);
      return { ok: true, result: { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data }] } } };
    } catch (error) {
      if (!(error instanceof IngredientError)) throw error;
      stopped = error;
      return { ok: true, run_failed: { detail: error.message }, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: error.code, message: error.message, source: { ingredient_slug: 'dom-act' }, details: readBrowserFailure(error)?.details }] } };
    }
  };
  const run = await runChatTurn({ session_id: 's', turn_id: 'loop', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: entry.name, args_schema: entry.arg_schema }], correction_context: [], model_layer: 'byok',
    content: { chat_tail: [], user_message } }, {
    registry, dispatchTool, executeAiCall: async () => ({ body: { response: rounds >= limit ? 'I could not finish the click.' : '', events: [],
      tool_calls: ++rounds <= limit ? [{ tool: entry.name, args: { page, steps } }] : [] } as AIOutput }),
    emit() {}, now: () => 0,
  });
  return { run, stopped, rounds };
}

it('ends Chat after a single passive reread when the previous empty message could still be showing', async () => {
  const { act, dispatch } = setup(req => clickPage('<main><h2>Processing</h2><p>No orders</p></main>',
    { document_response_status: 200, ...(req.args.wait_change_ms ? { changed: false, settled: false } : {}) }));
  const steps = [{ do: 'collect', items: 'article', fields: { name: 'b' }, max_pages: 1,
    verify_empty: { region: 'main', applied: { selector: 'h2', text: 'Processing' },
      marker: { selector: 'p', text: 'No orders' }, fresh: true } }, { do: 'data', pipeline: [{ transform: 'count' }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, 'How many processing orders?');
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ search_failure: { reason: 'empty_filter_unverified',
    rechecked_page: 1, http_status: 200, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread', 'reread']);
  expect(dispatch.mock.calls[1]?.[0].args.wait_change_ms).toBe(2000);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('Do not report zero');
});

it('withholds an impossible average and ends the single Chat call before a retry', async () => {
  const { act, dispatch } = setup(() => clickPage('<article><b>Hotel</b><span>1010</span></article>', { document_response_status: 200 }));
  const steps = [{ do: 'collect', items: 'article', fields: { id: 'b', rating: 'span' }, dedupe_by: ['id'], max_pages: 1,
    verify_numbers: { field: 'rating', count: 1, format: { style: 'number' }, min: 0, max: 10 } },
    { do: 'data', pipeline: [{ transform: 'table.aggregate', aggregations: [{ op: 'avg', column: 'rating', as: 'mean' }] }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2);
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ search_failure: { reason: 'number_out_of_range', step: 1, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('outside the requested range');
  expect(run.assistant_content).not.toContain('1010');
});

it('withholds an undersized offer from a newly opened page without asking Chat to try again', async () => {
  const { act, dispatch } = setup(request => {
    if (request.action === 'list_tabs') return ok({ tabs: [] });
    if (request.action === 'open_tab') return ok({ page, url });
    return clickPage('<article><b>Case</b><span>$9.86</span><p>10 game cards</p></article>', { document_response_status: 200 });
  });
  const steps = [{ do: 'collect', url, items: 'article', fields: { id: 'b', price: 'span', slots: 'p' }, dedupe_by: ['id'], max_pages: 1,
    verify_numbers: { field: 'price', count: 1, format: { style: 'currency', unit: '$' }, capacity: { field: 'slots', min: 11, unit: 'game cards' } } },
    { do: 'data', pipeline: [{ transform: 'slice', start: 0, end: 1 }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, `Would this case at ${url} fit 11 games?`);
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ search_failure: { reason: 'capacity_insufficient', step: 1, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['list_tabs', 'open_tab', 'reread']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('below the requested minimum');
  expect(run.assistant_content).not.toContain('$9.86');
});

it('stops on swapped quantities even when the cart keys, count and sum match', async () => {
  const { act, dispatch } = setup(() => clickPage('<article><b>Oak</b><p>1</p></article><article><b>Slate</b><p>2</p></article>',
    { document_response_status: 200 }));
  const steps = [{ do: 'collect', items: 'article', fields: { sku: 'b', qty: 'p' }, dedupe_by: ['sku'], max_pages: 1,
    verify_numbers: { field: 'qty', count: 2, format: { style: 'number' }, min: 1 },
    verify_rows: [{ sku: 'Oak', qty: '2' }, { sku: 'Slate', qty: '1' }] },
    { do: 'data', pipeline: [{ transform: 'sum', field: 'qty', value_type: 'number' }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, 'Verify two Oak and one Slate in the cart.');
  const details = readBrowserFailure(stopped)?.details;
  expect(details).toMatchObject({ search_failure: { reason: 'row_value_mismatch', step: 1, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('a row disagreed with its expected values');
});

it('ends a single route comparison when the page still has driving selected for a walking request', async () => {
  const { act, dispatch } = setup(() => clickPage('<article><b>Campus</b><i>Hospital</i><select><option selected>Car</option>'
    + '<option>Foot</option></select><p>Distance: 1.6km. Time: 0:03.</p></article>', { document_response_status: 200 }));
  const steps = [{ do: 'collect', items: 'article', fields: { start: 'b', end: 'i', summary: 'p' }, max_pages: 1,
    verify_routes: { url, count: 1, from: { field: 'start', equals: 'Campus' }, to: { field: 'end', equals: 'Hospital' },
      mode: { selector: 'select', selected: 'Foot' }, summary: 'summary' } },
    { do: 'data', pipeline: [{ transform: 'min_by', field: 'distance_m', value_type: 'number' }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, 'How far is the walk from campus to the hospital?');
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ search_failure: { reason: 'route_mode_unverified', step: 1, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('requested travel mode');
  expect(run.assistant_content).not.toContain('1.6km');
});

it('stops Chat before using a sorted but skipped result page or requesting another round', async () => {
  let moved = false;
  const { act, dispatch } = setup(request => {
    if (request.action === 'list_tabs') return ok({ tabs: [] });
    if (request.action === 'open_tab') return ok({ page, url });
    if (request.action === 'navigate') moved = true;
    const products = moved ? '<p>5–6 of 6</p><article><b>E</b><span>5</span></article><article><b>F</b><span>6</span></article>'
      : '<p>1–2 of 6</p><article><b>A</b><span>1</span></article><article><b>B</b><span>2</span></article><a href="?p=3">Next</a>';
    return clickPage('<select><option selected>Lowest</option></select>' + products,
      { document_response_status: 200, ...(moved && { page: 'bridge:work:7:NEXT', url: url + '?p=3' }) });
  });
  const steps = [{ do: 'collect', url, items: 'article', fields: { id: 'b', price: 'span' }, dedupe_by: ['id'],
    max_pages: 3, next: { text: 'Next' }, verify_top: { count: 3, range: 'p',
      order: { field: 'price', direction: 'ascending', selector: 'select', selected: 'Lowest' } } },
    { do: 'data', pipeline: [{ transform: 'slice', start: 0, end: 3 }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, `Find the three cheapest products at ${url}.`);
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ search_failure: {
    reason: 'top_range_gap', page: 2, step: 1, scanned: 2, automatic_retry: false } });
  expect(details?.completed_data).toBeUndefined();
  expect(details?.post_action).toMatchObject({ after_step: 1, action_status: 'acknowledged' });
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['list_tabs', 'open_tab', 'reread', 'navigate', 'reread', 'reread']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('skipped position 3');
});

it.each([false, true])('ends Chat on a checked date failure, paginated %s', async paginated => {
  const valid = '<article><b>6/11/23</b></article>', invalid = '<article><b>2/29/23</b></article>';
  let moved = false;
  const { act, dispatch } = setup(request => {
    if (request.action === 'list_tabs') return ok({ tabs: [] });
    if (request.action === 'open_tab') return ok({ page, url });
    if (request.action === 'navigate') moved = true;
    return clickPage(!paginated ? valid + invalid : moved ? invalid : valid + '<a href="?p=2">Next</a>',
      { document_response_status: 200, ...(moved && { page: 'bridge:work:7:NEXT', url: url + '?p=2' }) });
  });
  const steps = [{ do: 'collect', ...(paginated && { url }), items: 'article', fields: { date: 'b' }, max_pages: 2, next: { text: 'Next' } },
    { do: 'data', pipeline: [{ transform: 'date_range', field: 'date', format: 'M/D/YY', century: 2000,
      from: '2023-06-10', to: '2023-06-12', include_from: true, include_to: true }, { transform: 'count' }] }];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2, `Count orders from 2023-06-10 through 2023-06-12 inclusive on ${url}.`);
  const details = readBrowserFailure(stopped)?.details;
  expect(details, String(stopped)).toMatchObject({ data_failure: { date_issue: { reason: 'invalid_date', row: 2 } },
    completed_data: [{ from: 'collection', step: 1 }] });
  expect(rounds).toBe(1);
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(paginated
    ? ['list_tabs', 'open_tab', 'reread', 'navigate', 'reread', 'reread'] : ['reread']);
  expect(run.assistant_content).toContain('Row 2');
  expect(run.assistant_content).not.toContain('2/29/23');
});

it('ends Chat on a confirmed target mismatch and ignores identical text without evidence', async () => {
  for (const confirmed of [true, false]) {
    const message = 'The record identifier does not match the required target. Nothing was clicked.';
    const { act, dispatch } = setup(r => r.action !== 'click' ? clickPage(nextButton + '<p>' + message + '</p>')
      : { ...ok({}), result: { command_id: 'c', status: 'error', bridge_version: 'test', duration_ms: 1,
        idempotency_key_seen: false, error: { code: 'value_not_applied', message,
          ...(confirmed ? { target_mismatch: 'record' as const } : {}) } } });
    const require_target = { record: { container: 'article', selector: 'h2', text: 'Private title' } };
    const { run, rounds } = await chatClicks(act, [{ ...clickNext[0], require_target }], 1);
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
    expect(rounds).toBe(confirmed ? 1 : 2);
    if (confirmed) {
      expect(run.assistant_content).toContain('I stopped before clicking at step 1');
      expect(run.assistant_content).not.toContain('Private title');
      expect(run.tool_loop_failure).toBeUndefined();
    }
  }
});

it('ends Chat after a confirmed form refusal and keeps the earlier fill separate from submission', async () => {
  const { act, dispatch } = setup(r => r.action === 'fill' ? ok({ page, url, filled: true })
    : r.action !== 'click' ? clickPage('<form id="editor"></form>')
      : { ...ok({}), result: { command_id: 'c', status: 'error', bridge_version: 'test', duration_ms: 1,
        idempotency_key_seen: false, error: { code: 'value_not_applied', target_mismatch: 'form_value',
          message: 'A required form value differs from the intended value. Nothing was clicked.' } } });
  const require_target = { url, form: 'form#editor', fields: [{ selector: '#price', value: '169.99' }] };
  const { run, rounds, stopped } = await chatClicks(act, [{ do: 'type', selector: '#price', value: '169.99' },
    { do: 'click', selector: '#save', require_target, success_when: { shows: '#receipt', fresh: true } }], 2);
  expect(readBrowserFailure(stopped)?.details).toMatchObject({ target_mismatch: 'form_value',
    batch_progress: { completed_steps: [1], failed_step: 2 } });
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('I stopped before clicking at step 2');
  expect(run.assistant_content).toContain('Earlier steps may have taken effect');
  expect(run.assistant_content).not.toContain('169.99');
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
});

it('stops a third identical Chat click before dispatch and reports the refusal without another model round', async () => {
  const { act, dispatch } = setup(r => r.action === 'click' ? ok({ page, url, clicked: true, moved: false }) : clickPage(nextButton));
  await act([{ do: 'read' }]);
  const { run, stopped, rounds } = await chatClicks(act, clickNext, 3);
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['inspect', 'click', 'reread', 'click', 'reread', 'reread']);
  expect(readBrowserFailure(stopped)?.details.batch_progress).toMatchObject({ failed_step: 1, effects: [], completed_steps: [] });
  expect(run.assistant_content).toContain('The next click was not sent');
  expect(run.tool_loop_failure).toBeUndefined();
  expect(rounds).toBe(3);
  // The same page can still be acted on outside this turn.
  await act(clickNext);
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(3);
});

it('stops a repeating open and close cycle before the next traversal', async () => {
  let open = false;
  const { act, dispatch } = setup(r => {
    if (r.action !== 'click') return clickPage(open ? '<button id="close">Close</button>' : nextButton);
    open = !open;
    return ok({ page, url, clicked: true, moved: false });
  });
  const loop = new BrowserClickLoop();
  const click = (selector: string) => loop.dispatch(true, () => act([{ do: 'click', selector }]));
  await act([{ do: 'read' }]);
  for (const selector of ['#next', '#close', '#next', '#close']) await click(selector);
  await expect(click('#next')).rejects.toThrow(/sequence of 2 clicks/);
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(4);
});

it('does not mistake consecutive distinct targets or missing readiness evidence for a loop', async () => {
  let reading: Record<string, unknown> = {};
  const { act, dispatch } = setup(r => r.action === 'click' ? ok({ page, url, clicked: true, moved: false })
    : clickPage(nextButton + '<button id="other">Other</button>', reading));
  const loop = new BrowserClickLoop();
  const click = (selector: string) => loop.dispatch(true, () => act([{ do: 'click', selector }]));
  await act([{ do: 'read' }]);
  await click('#next');
  await click('#next');
  await click('#other');
  // Partial Bridge captures and Bridges without settled reads cannot
  // establish that the rest of the page stayed the same.
  reading = { truncated: true };
  for (let i = 0; i < 3; i++) await click('#other');
  reading = { settled: undefined };
  for (let i = 0; i < 3; i++) await click('#other');
  expect(loop.stop).toBeUndefined();
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(9);
});

it('checks beyond the clipped preview and allows progress arriving between the second click and the next decision', async () => {
  let count = 0;
  const prefix = '<main>' + nextButton + '<p>Opening content shown here.</p>'.repeat(180);
  const { act, dispatch } = setup(r => r.action === 'click' ? ok({ page, url, clicked: true, moved: false })
    : clickPage(prefix + '<p>Page ' + (++count < 4 ? 'A' : 'B') + '</p></main>'));
  const loop = new BrowserClickLoop();
  await act([{ do: 'read' }]);
  for (let i = 0; i < 3; i++) await loop.dispatch(true, () => act(clickNext));
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['inspect', 'click', 'reread', 'click', 'reread', 'reread', 'click', 'reread']);
  expect(loop.stop).toBeUndefined();
});

it('blocks a changed-timeout retry in Chat, guards other locators at the Bridge and permits a read', async () => {
  const { act, dispatch } = setup(request => request.action === 'click' ? ok({ page, url, clicked: true, submit_attempted: true,
    form_observation: { submit_events: 1, script_error: true, check_was_unmet: true } })
    : request.action === 'wait_for_element' ? ok({ page, url, found: false, match_counts: { matched: 1, visible: 0, text_matched: 0 } })
      : ok({ page, url, html: '<form><button>Save order</button></form>', loading: false, truncated: false }));
  const entry = { name: 'recued-core/act-on-web-page', tier: 2, description: '', topic_tags: [],
    classification: 'unknown', concurrency_safe: false,
    arg_schema: { properties: { steps: { 'x-recued-browser-act-direct': true } } } } as const;
  const registry: InternalToolRegistry = { list: () => [entry], listByTier: () => [entry], getByName: name => name === entry.name ? entry : null,
    dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} };
  const save = (seconds: number) => ({ page, steps: [{ do: 'click', selector: 'button', success_when: { shows: '#receipt', seconds } }] });
  const read = { page, steps: [{ do: 'read' }] };
  const alias = { page, steps: [{ ...save(1).steps[0], selector: '#save' }] };
  const calls = [save(1), save(4), alias, read];
  const packets: Array<Record<string, any>> = [];
  const dispatchTool = vi.fn(async ({ arg_values }: { arg_values: any }): Promise<ChatDispatchResult> => {
    if (arg_values.steps[0].do === 'read') return { ok: true, result: { success: true } };
    const failure = await act(arg_values.steps).catch(error => error);
    if (!(failure instanceof IngredientError)) throw new Error('Expected a stopped form submission');
    const details = readBrowserFailure(failure)?.details;
    return { ok: true, run_failed: { detail: failure.message }, result: {
      recipe_id: 'act-on-web-page', success: false, errors: [{ code: failure.code, message: failure.message,
        source: { ingredient_slug: 'dom-act' }, details }] } };
  });
  await runChatTurn({ session_id: 's', turn_id: 'submit', picker_target: 'self', dispatch_peer_name: null,
    available_tools: [{ recipe_slug: entry.name, args_schema: entry.arg_schema }], correction_context: [], model_layer: 'byok',
    content: { chat_tail: [], user_message: 'Save the order.' } }, {
    registry, dispatchTool, executeAiCall: async (_manifest, input) => {
      const args = calls[packets.length];
      packets.push(JSON.parse(String(input['llm.prompt'])));
      return { body: { response: args ? '' : 'Submission unverified.', events: [], tool_calls: args ? [{ tool: entry.name, args }] : [] } as AIOutput };
    }, emit() {}, now: () => 0,
  });
  const first = packets[1]?.prior_tool_calls.at(-1).result;
  expect(first.browser_submission).toMatchObject({ step: 1, status: 'unverified', reason: 'confirmation_missing', automatic_retry: false,
    observation: { submit_events: 1, script_error: true } });
  expect(first.browser_check.match_state).toBe('hidden');
  expect(first.browser_attention.note).toContain('Do not resubmit');
  expect(first.browser_guidance).toBeUndefined();
  expect(packets[2]?.prior_tool_calls.at(-1).reason).toBe('unconfirmed_attempt');
  expect(dispatchTool.mock.calls.map(([call]) => call.arg_values)).toEqual([save(1), alias, read]);
  const guards = dispatch.mock.calls.filter(([r]) => r.action === 'click').map(([r]) => r.args.form_guard);
  const firstGuard = guards[0];
  if (!isBridgeFormGuard(firstGuard)) throw new Error('Expected a private form guard on the first attempt');
  expect(firstGuard.blocked).toEqual([]);
  expect(guards[1]).toMatchObject({ blocked: [firstGuard.attempt] });
  expect(JSON.stringify(packets)).not.toContain(firstGuard.attempt);
});

it('rejects impossible or unbounded submission facts and keeps a stale match unverified', async () => {
  const { act } = setup(request => request.action === 'click' ? ok({ page, url, clicked: true, submit_attempted: true,
    form_observation: { submit_events: 1 } }) : request.action === 'wait_for_element' ? ok({ page, url, found: true })
    : ok({ page, url, html: '<p>Saved</p>', loading: false, truncated: false }));
  const result = await act([{ do: 'click', selector: 'button', success_when: { text: 'Saved' } }]) as any;
  const post = result.post_action;
  expect(post.submission.status).toBe('unverified');
  expect(isBrowserPostActionState({ ...post, submission: { ...post.submission, automatic_retry: true } })).toBe(false);
  for (const observation of [{ submit_events: 1, message: 'private' }, { submit_events: 1, required_controls: { total: 1, missing: 2 } }]) {
    expect(isBrowserPostActionState({ ...post, submission: { ...post.submission, observation } })).toBe(false);
  }
});

const savedUrl = 'https://example.org/notes/7', savedPage = 'bridge:work:8:READ';
const saveAndCheck = [
  { do: 'click', selector: '#save', require_target: { url }, success_when: { shows: '#receipt', fresh: true } },
  { do: 'read', url: savedUrl, verify_saved: { region: 'main', identity: { selector: 'h1', text: 'Note 7' },
    fields: [{ selector: '.subject', text: 'Team' }, { selector: '.body', text: 'Meeting' }] } },
];
const note = '<main><h1>Note 7</h1><p class="subject">Team</p><p class="body">Meeting</p></main>';
function saveFixture(html: string, change: Record<string, unknown> = {}, confirmed = true) {
  const record = { page: savedPage, url: savedUrl, title: 'Record' };
  return setup(request => {
    switch (request.action) {
      case 'click': return ok({ page, url, clicked: true, sent: true, form_observation: { submit_events: 1, check_was_unmet: true } });
      case 'wait_for_element': return ok({ page, url, found: confirmed });
      case 'open_tab': return ok(record);
      case 'list_tabs': return ok({ tabs: [{ ...record, page: 'bridge:work:9:OLD' }] });
      default: return request.args.page === savedPage
        ? ok({ ...record, html, settled: true, loading: false, truncated: false, document_response_status: 200, ...change })
        : clickPage('<p id="receipt">Saved</p>' + note);
    }
  });
}

const originalFields = [{ selector: '.subject', text: 'Draft' }, { selector: '.body', text: 'Private' }];
const originalNote = note.replace('Team', 'Draft').replace('Meeting', 'Private');
const recordProbe = [{ do: 'read', url: savedUrl, check_record: { ...saveAndCheck[1]!.verify_saved!, pending: originalFields } }];

it('reopens a record for each progress check and reports only the matching state', async () => {
  for (const [html, state] of [[note, 'complete'], [originalNote, 'pending']] as const) {
    const { act, dispatch } = saveFixture(html);
    const result = await act(recordProbe);
    expect(result).toMatchObject({ record_state: state, tabs: [{ opened: true, reads: [{ record_state: state, checked_fields: 2 }] }] });
    expect(JSON.stringify(result)).not.toMatch(/Private|Meeting/);
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
  }
});

it('ends a standalone Chat check on a mixed, blocked or unverified record without granting a pending state', async () => {
  for (const [html, options, issue] of [
    [note.replace('Team', 'Draft'), {}, 'value_mismatch'], [originalNote.replace('Draft', 'Other'), {}, 'value_mismatch'],
    [note.replace('Note 7', 'Note 8'), {}, 'identity_mismatch'], [note + note, {}, 'record_ambiguous'],
    [originalNote, { document_response_status: 403 }, 'response_unverified'], [note, { url: url }, 'unexpected_document'],
    [note, { settled: false }, 'page_incomplete'], [originalNote, { truncated: true }, 'page_incomplete'],
  ] as const) {
    const { act, dispatch } = saveFixture(html, options);
    const { rounds, stopped, run } = await chatClicks(act, recordProbe, 2, 'Check whether the note is saved.');
    expect(readBrowserFailure(stopped)?.details.record_failure, String(stopped)).toBe(issue);
    expect(rounds).toBe(1);
    expect(run.assistant_content).toContain('before resuming');
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
  }
});

const editCheck = { region: 'main', identity: { selector: 'h1', text: 'Note 7' },
  append_to: { selector: 'section', item: 'article' },
  fields: [{ selector: 'b', text: 'Ada' }, { selector: 'p', text: 'Thanks' }] };
const compareSteps = (verify_saved: object = editCheck) => [
  { do: 'read', url, capture_before: true }, saveAndCheck[0], { do: 'read', url, verify_saved }];
const thread = (body: string) => '<main><h1>Note 7</h1><section>' + body + '</section></main>';
const added = '<article><b>Ada</b><p>Thanks</p></article>';
const first = added.replace('Thanks', 'Private'), second = added.replace('Ada', 'Lee');
function editFixture(before: string, after: string, initial: Record<string, unknown> = {}) {
  let opens = 0;
  return setup(request => {
    if (request.action === 'open_tab') opens++;
    const record = { page: opens === 1 ? 'bridge:work:11:BEFORE' : 'bridge:work:12:AFTER', url, title: 'Note' };
    switch (request.action) {
      case 'open_tab': return ok(record);
      case 'click': return ok({ ...record, clicked: true, sent: true, form_observation: { submit_events: 1, check_was_unmet: true } });
      case 'wait_for_element': return ok({ ...record, found: true });
      default: return ok({ ...record, html: opens === 1 ? before : after, settled: true, loading: false, truncated: false,
        document_response_status: 200, ...(opens === 1 ? initial : {}) });
    }
  });
}

it('checks the original again inside the approved batch before a replacement', async () => {
  const steps = [{ do: 'read', url, capture_before: { fields: originalFields } }, saveAndCheck[0],
    { ...saveAndCheck[1], url }];
  const allowed = editFixture(originalNote, note);
  expect(await allowed.act(steps)).toMatchObject({ post_action: { submission: { change: 'fields_replaced' } } });
  for (const [body, reason] of [[originalNote.replace('Private', 'Changed'), 'baseline_unverified'], [note, 'already_present']] as const) {
    const { act, dispatch } = editFixture(body, note);
    const { rounds, stopped } = await chatClicks(act, steps, 2);
    expect(readBrowserFailure(stopped)?.details.before_change, String(stopped)).toBe(reason);
    expect(rounds).toBe(1);
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
  }
});

it('binds author and message to one appended item and preserves previous items without returning the snapshot', async () => {
  const { act } = editFixture(thread(first + second), thread(first + second + added));
  const result = await act(compareSteps()) as any;
  expect(isBrowserPostActionState(result.post_action)).toBe(true);
  expect(result.post_action.submission).toMatchObject({ reason: 'saved_state_observed', change: 'one_item_appended' });
  expect(result.tabs[1].reads[0]).toMatchObject({ verified_saved: true, before_items: 2, after_items: 3 });
  expect(JSON.stringify(result)).not.toContain('Private');
});

it('ends Chat before submission on an existing entry or an unverified original', async () => {
  for (const [original, options, reason] of [
    [thread(first + added), {}, 'already_present'],
    [thread(first), { document_response_status: 403 }, 'baseline_unverified'],
    [thread(first).replace('Note 7', 'Note 8'), {}, 'baseline_unverified'],
    [thread(first + '<article hidden></article>'), {}, 'baseline_unverified'],
    [thread(first + '<p>unmatched</p>'), {}, 'baseline_unverified'],
  ] as const) {
    const { act, dispatch } = editFixture(original, thread(added), options);
    const { rounds, run, stopped } = await chatClicks(act, compareSteps(), 2);
    expect(readBrowserFailure(stopped)?.details.before_change, String(stopped)).toBe(reason);
    expect(rounds).toBe(1);
    expect(run.assistant_content).toContain('before editing');
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
  }
});

it('stops after one submission on duplicate, missing, reordered, altered or misattributed replies', async () => {
  for (const [body, issue] of [
    [first + second + added + added, 'append_count_mismatch'], [first + second, 'append_count_mismatch'],
    [second + first + added, 'unexpected_change'], [first.replace('Private', 'Other') + second + added, 'unexpected_change'],
    [first + second + second, 'value_mismatch'],
  ] as const) {
    const { act, dispatch } = editFixture(thread(first + second), thread(body));
    const { rounds, stopped } = await chatClicks(act, compareSteps(), 2);
    expect(rounds).toBe(1);
    expect(readBrowserFailure(stopped)?.details.post_action?.submission).toMatchObject({ status: 'unverified', issue, automatic_retry: false });
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
  }
});

it('allows only specified leaf text to change and stops before a no-op', async () => {
  const steps = compareSteps({ ...editCheck, append_to: undefined, fields: [{ selector: '.body', text: 'Meeting' }] });
  const old = note.replace('Meeting', 'Yesterday');
  const result = await editFixture(old, note).act(steps);
  expect(result).toMatchObject({ post_action: { submission: { change: 'fields_replaced' } } });
  for (const changed of [note.replace('Team', 'Friends'), note.replace('class="body"', 'class="body" id="other"')]) {
    const failure = await editFixture(old, changed).act(steps).catch(error => error);
    expect(readBrowserFailure(failure)?.details.post_action?.submission).toMatchObject({ issue: 'unexpected_change' });
  }
  const { act, dispatch } = editFixture(note, note);
  expect(readBrowserFailure(await act(steps).catch(error => error))?.details.before_change).toBe('already_present');
  expect(dispatch.mock.calls.some(([r]) => r.action === 'click')).toBe(false);
});

const directory = 'https://example.org/notes/';
const createdSteps = (shape = 'id') => [saveAndCheck[0], { do: 'read', url: directory, verify_saved: {
  ...saveAndCheck[1]!.verify_saved, from_navigation: shape, identity: { selector: 'h1', text: 'Team note' } } }];
function createdFixture(landed: string, change: Record<string, unknown> = {}, wait: Record<string, unknown> = {}) {
  const destination = { page: 'bridge:work:7:NEW', url: landed, title: 'Team note', ...change };
  const record = { page: savedPage, url: landed, title: 'Team note' };
  return setup(request => {
    switch (request.action) {
      case 'click': return ok({ clicked: true, sent: true, moved: true,
        form_observation: { submit_events: 1, check_was_unmet: true }, ...destination });
      case 'wait_for_element': return ok({ ...destination, found: true, ...wait });
      case 'open_tab': return ok(record);
      default: return ok({ ...(request.args.page === savedPage ? record : destination),
        html: note.replace('Note 7', 'Team note'), settled: true, loading: false, truncated: false, document_response_status: 200 });
    }
  });
}

it('shows the expected path for approval and reopens only the address seen by both click and confirmation', async () => {
  for (const [shape, suffix] of [['id', '821'], ['id/slug', '42/team-note']] as const) {
    const steps = createdSteps(shape);
    const parsed = parseBrowserActSteps(steps);
    if (!parsed.ok) throw new Error(parsed.error);
    const existing = [{ page: 'bridge:work:8:OLD', url: directory, title: 'Old list' }];
    expect(heldBatchTabs(parsed.steps, page, existing)).toEqual([{ page }, { opens: directory + (shape === 'id' ? '{id}' : '{id}/{slug}') }]);
    const { act, dispatch } = createdFixture(directory + suffix);
    const result = await act(steps);
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'open_tab').map(([r]) => r.args.url)).toEqual([directory + suffix]);
    expect(result).toMatchObject({ post_action: { submission: { reason: 'saved_state_observed', checked_fields: 2 } },
      tabs: [{ url: directory + suffix }, { url: directory + suffix, page: savedPage, opened: true }] });
  }
});

it('refuses the whole batch when the listing grant excludes its new records', async () => {
  const { adapter, dispatch } = createdFixture(savedUrl);
  await expect(adapter({ slug: 'dom-act', risk_tier: 'write', input: { target: directory, page, steps: createdSteps() }, output: {},
    stepMeta: { run_id: 'post-action', recipe_id: 'act-on-web-page', step_id: 'act' } }))
    .rejects.toThrow('outside the current browser grant');
  expect(dispatch).not.toHaveBeenCalled();
});

it('stops before a new GET on an unbound, changed, or out-of-scope destination', async () => {
  for (const [landed, change, wait] of [
    ...['https://other.org/notes/7', directory + '7/edit', directory + '7?token=private', directory + '7#x',
      directory + '7%2Fedit', directory + '0', directory + '9/slug', 'https://example.org/notes-other/7']
      .map(landed => [landed, {}, {}] as const),
    [savedUrl, { page }, {}], [savedUrl, { page: 'bridge:work:9:NEW' }, {}],
    [savedUrl, { moved: false }, {}], [savedUrl, { sent: false, submit_attempted: true }, {}],
    [savedUrl, {}, { url: directory + '8' }], [savedUrl, {}, { page: 'bridge:work:7:OTHER' }],
    [savedUrl, {}, { url: undefined }],
  ] as const) {
    const { act, dispatch } = createdFixture(landed, change, wait);
    const failure = await act(createdSteps()).catch(error => error);
    expect(readBrowserFailure(failure)?.details.post_action?.submission, landed).toMatchObject({
      status: 'unverified', reason: 'saved_state_unverified', issue: 'destination_unverified', automatic_retry: false });
    expect(dispatch.mock.calls.some(([r]) => r.action === 'open_tab')).toBe(false);
  }
});

it('ends Chat on a wrong assignment without following the address or attempting another submission', async () => {
  const { act, dispatch } = createdFixture('https://example.org/wrong-project/1');
  const { run, rounds } = await chatClicks(act, createdSteps(), 2);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('Do not resubmit');
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
  expect(dispatch.mock.calls.some(([r]) => r.action === 'open_tab')).toBe(false);
});

it('opens a separate record and verifies all values after a confirmed submission', async () => {
  const { dispatch, act } = saveFixture(note);
  const result = await act(saveAndCheck) as any;
  expect(isBrowserPostActionState(result.post_action)).toBe(true);
  expect(result.post_action).toMatchObject({ after_step: 1, check_status: 'passed', application_outcome: 'unverified',
    submission: { status: 'confirmed', reason: 'saved_state_observed', checked_fields: 2, automatic_retry: false } });
  expect(result.tabs[1]).toMatchObject({ page: savedPage, opened: true, reads: [{ verified_saved: true, checked_fields: 2 }] });
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'open_tab')).toHaveLength(1);
});

const controlSteps = [saveAndCheck[0], { do: 'read', url, verify_saved: { region: 'main', form: 'form#editor',
  identity: { selector: 'h1', text: 'Note 7' }, fields: [{ selector: '#text', value: 'Team  meeting' },
    { selector: '#private', checked: false }, { selector: '#group', selected: 'a' }] } }];
const editor = '<main><h1>Note 7</h1><form id="editor"><textarea name="text" id="text">Team  meeting</textarea>'
  + '<input type="checkbox" id="private" name="private"><select id="group" name="group">'
  + '<option value="a" selected>All</option><option value="b">Other</option></select></form></main>';
const inventory = ['text', 'private', 'group'].map((name, i) => ({ selector: '#' + name, name, disabled: false,
  type: ['textarea', 'checkbox', 'select-one'][i] }));
const entries = [{ name: 'text', value: 'Team  meeting' }, { name: 'group', value: 'a' }];
function editorFixture(html = editor, override: Record<string, unknown> = {}, structure: object = { structure_complete: true }) {
  const tab = { page: savedPage, url, title: 'Editor' };
  return setup(request => {
    switch (request.action) {
      case 'click': return ok({ page, url, clicked: true, sent: true, form_observation: { submit_events: 1, check_was_unmet: true } });
      case 'wait_for_element': return ok({ page, url, found: true });
      case 'open_tab': return ok(tab);
      case 'inspect': return ok({ ...tab, form_controls: { complete: true, items: inventory }, form_data: { complete: true, entries }, ...override });
      default: return request.args.page === savedPage
        ? ok({ ...tab, html, settled: true, loading: false, truncated: false, document_response_status: 200,
          ...(request.args.preserve_structure ? structure : {}) })
        : clickPage('<p id="receipt">Saved</p>');
    }
  });
}

it('corroborates the reopened editor against its native form without returning field values', async () => {
  const { act, dispatch } = editorFixture();
  const result = await act(controlSteps) as any;
  expect(isBrowserPostActionState(result.post_action)).toBe(true);
  expect(result.post_action.submission).toMatchObject({ reason: 'saved_state_observed', form: true, checked_fields: 3 });
  expect(dispatch.mock.calls.find(([r]) => r.action === 'inspect')?.[0].args)
    .toMatchObject({ page: savedPage, selector: 'form#editor', data_format: 'form_data' });
  expect(JSON.stringify(result)).not.toContain('Team  meeting');
});

it('compares every selected option in order with the same native form, including repeated names', async () => {
  const selected = ['b', 'a'];
  const steps = [saveAndCheck[0], { do: 'read', url, verify_saved: { region: 'main', form: 'form#editor',
    identity: { selector: 'h1', text: 'Note 7' }, fields: [{ selector: '#group', selected }] } }];
  const form = editor.replace('<select', '<select multiple').replace(/<option.*<\/select>/,
    '<optgroup label="Groups"><option selected>b</option><option selected value="a">All</option></optgroup></select>');
  const form_controls = { complete: true, items: inventory.map(c => c.name === 'group' ? { ...c, type: 'select-multiple' } : c) };
  const native = (values: string[]) => ({ form_controls,
    form_data: { complete: true, entries: [...entries.slice(0, 1), ...values.map(value => ({ name: 'group', value }))] } });
  const ok = editorFixture(form, native(selected), { structure_complete: false, structure_scoped: true });
  expect(await ok.act(steps)).toMatchObject({ post_action: { submission: { reason: 'saved_state_observed', checked_fields: 1 } } });
  for (const [body, evidence, structure, issue] of [
    [form, native(['a', 'b']), undefined, 'control_unverified'],
    [form, native(['b']), undefined, 'control_unverified'],
    [form, native(['b', 'a', 'a']), undefined, 'control_unverified'],
    [form, { ...native(selected), form_controls: { complete: true, items: inventory } }, undefined, 'control_unverified'],
    [form, native(selected), {}, 'page_incomplete'],
    [form.replace('<optgroup', '<optgroup disabled'), native(selected), undefined, 'control_unverified'],
    [form.replace('</optgroup>', '<option data-recued-structural-only></option></optgroup>'), native(selected), undefined, 'control_unverified'],
    [form.replace('selected>b', '>b'), native(selected), undefined, 'control_mismatch'],
    [form.replace(' multiple', ''), native(selected), undefined, 'control_unverified'],
  ] as const) {
    const { act, dispatch } = editorFixture(body, evidence, structure);
    const { stopped, rounds } = await chatClicks(act, steps, 2);
    expect(readBrowserFailure(stopped)?.details.post_action?.submission, String(stopped)).toMatchObject({
      status: 'unverified', reason: 'saved_state_unverified', issue, automatic_retry: false });
    expect(rounds).toBe(1);
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
  }
});

it('requires a complete, consistent native owner and a definite check state in the same document', async () => {
  for (const [html, change, issue] of [
    [editor.replace('type="checkbox"', 'type="checkbox" aria-checked="mixed"'), {}, 'control_unverified'],
    [editor.replace('value="a"', 'value="a" disabled'), {}, 'control_unverified'],
    [editor, { form_controls: { complete: true, items: inventory.filter(c => c.name !== 'private') } }, 'control_unverified'],
    [editor, { form_controls: { complete: true, items: [...inventory, { ...inventory[1], selector: '#other' }] } }, 'control_unverified'],
    [editor, { form_data: { complete: false, entries } }, 'control_unverified'],
    [editor, { form_data: { complete: true, entries: [...entries, { name: 'private', value: 'on' }] } }, 'control_unverified'],
    [editor, { page }, 'unexpected_document'], [editor, { url: savedUrl }, 'unexpected_document'],
  ] as const) {
    const { act } = editorFixture(html, change);
    const failure = await act(controlSteps).catch(error => error);
    expect(readBrowserFailure(failure)?.details.post_action?.submission).toMatchObject({ reason: 'saved_state_unverified', issue });
  }
});

it('ends Chat on a saved control mismatch without leaking the observed value or repeating the click', async () => {
  const { act, dispatch } = editorFixture(editor.replace('Team  meeting', 'Private'));
  const { run, rounds, stopped } = await chatClicks(act, controlSteps, 2);
  expect(readBrowserFailure(stopped)?.details.post_action?.submission).toMatchObject({ issue: 'control_mismatch', automatic_retry: false });
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain('Do not resubmit');
  expect(run.assistant_content).not.toContain('Private');
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
});

it('rejects stale, ambiguous, incomplete and misdirected observations without leaking the other record', async () => {
  for (const [html, change, issue] of [
    [note.replace('Note 7', 'Private'), {}, 'identity_mismatch'], [note.replace('Meeting', 'Private'), {}, 'value_mismatch'],
    [note + note, {}, 'record_ambiguous'], ['<form>' + note + '</form>', {}, 'record_ambiguous'],
    [note.replace('class="body"', 'hidden class="body"'), {}, 'record_ambiguous'],
    [note.replace('Team</p>', 'Team').replace('<p class="body">Meeting', '<span class="body">Meeting</span>'), {}, 'record_ambiguous'],
    [note, { url }, 'unexpected_document'], [note, { page }, 'unexpected_document'],
    [note, { truncated: true }, 'page_incomplete'], [note, { settled: false }, 'page_incomplete'],
    [note, { document_response_status: 403 }, 'response_unverified'],
  ] as const) {
    const { act, dispatch } = saveFixture(html, change);
    const failure = await act(saveAndCheck).catch(error => error);
    if (!(failure instanceof IngredientError)) throw new Error('Expected a stopped saved record check');
    const details = readBrowserFailure(failure)?.details;
    expect(details, String(failure)).toMatchObject({ batch_progress: { completed_steps: [1], failed_step: 2 },
      post_action: { after_step: 1, check_status: 'failed', submission: {
        status: 'unverified', reason: 'saved_state_unverified', issue, automatic_retry: false } } });
    expect(JSON.stringify(details)).not.toContain('Private');
    expect(failure.message).toContain('Do not resubmit');
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
  }
});

it('ends a single Chat save without a retry round, and skips the read if the receipt is missing', async () => {
  for (const confirmed of [true, false]) {
    const { act, dispatch } = saveFixture(note.replace('Meeting', 'Private'), {}, confirmed);
    const { run, rounds } = await chatClicks(act, saveAndCheck, 2);
    expect(rounds).toBe(1);
    expect(run.assistant_content).toContain(confirmed ? 'Do not resubmit' : 'stopped before checking');
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
    expect(dispatch.mock.calls.filter(([r]) => r.action === 'open_tab')).toHaveLength(confirmed ? 1 : 0);
  }
});

it('stops a fresh check without positive evidence even on an older Bridge', async () => {
  const { act, dispatch } = setup(request => request.action === 'click' ? ok({ page, url, clicked: true, sent: true })
    : request.action === 'wait_for_element' ? ok({ page, url, found: true })
    : ok({ page, url, html: '<p>Saved</p>', loading: false, truncated: false }));
  const failure = await act([{ do: 'click', selector: 'button', success_when: { text: 'Saved', fresh: true } },
    { do: 'click', selector: '#next' }]).catch(error => error);
  expect(readBrowserFailure(failure)?.details.post_action).toMatchObject({
    action_status: 'acknowledged', check_status: 'failed',
    submission: { status: 'unverified', reason: 'confirmation_not_fresh', automatic_retry: false },
  });
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
});

it.each([0.1, 30])('keeps an acknowledged action, failed %s-second check and fresh view separate through engine and native packet', async seconds => {
  const { dispatch, adapter } = setup();
  const old = await adapter({ slug: 'dom-inspect', risk_tier: 'read', input: { target: '*://*/*', page, form: 'outline' }, output: {} });
  const steps = [{ do: 'click', selector: 'button' }, { do: 'wait', selector: '.guessed-note-card', seconds }, { do: 'read' }];
  const recipe: RecipeDefinition = { recipe_id: 'act-on-web-page', version: 25, ttl: 0,
    metadata: { name: 'Act', description: 'Fixture', author: 'recued-core', supported_platforms: [] }, variables: {}, prefetch_steps: [],
    steps: [{ id: 'act', ingredient: 'dom-act', input: { target: '*://*/*', page, steps } }],
    output: { render: [{ type: 'json', source: 'step.act', label: 'Done' }] } };
  const context: ExecutionContext = { recipe, stores: { vault: {}, config: {}, context: {}, meta: {}, step: {} },
    ingredientExecutor: async (slug, input) => adapter({ slug, input, output: {}, risk_tier: 'write' }) };
  const run = await executeRecipe(context);
  expect(run.success).toBe(false);
  const details = run.errors[0]!.details as any;
  expect(details.check_failure).toMatchObject({ step: 2, timeout_ms: seconds * 1000, status: 'failed' });
  expect(details.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [{ step: 1, attempted: 1, acknowledged: 1 }] });
  expect(details.completed_reads).toBeUndefined();
  expect(details.post_action).toMatchObject({ after_step: 1, action_status: 'acknowledged', check_status: 'failed',
    application_outcome: 'unverified', view_status: 'fresh', transition: 'same_document', view: { page, read_state: { source: 'bridge_read' } } });
  expect(details.post_action.view.outline).toContain('Add note');
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
  const reads = dispatch.mock.calls.filter(([r]) => ['inspect', 'reread'].includes(r.action));
  expect(reads).toHaveLength(2);
  expect(reads[1]![0]).toMatchObject({ timeout_ms: 4_000, args: { page } });
  expect(reads[1]![0].idempotency_key).not.toBe(reads[0]![0].idempotency_key);
  expect(dispatch.mock.calls.some(([r]) => ['navigate', 'reload_page', 'open_tab'].includes(r.action))).toBe(false);
  const call = (tool: string, result: unknown, args: Record<string, unknown>): ChatPriorToolCall => ({ tool_name: `recued-core/${tool}`, tier: 2,
    args, result, status: tool === 'act-on-web-page' ? 'error' : 'ok', started_at: 1, completed_at: 2 });
  const prior = [call('inspect-web-page', { recipe_id: 'inspect-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: old }] } }, { page }),
    call('act-on-web-page', projectRunResultForAgent(run), { page, steps })];
  const before = JSON.stringify(prior);
  const sent = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], content: { chat_tail: [], user_message: 'Continue the notes task.' }, prior_tool_calls: prior }).body).prior_tool_calls;
  expect(sent[0].result.output.render[0].data.read_state).toMatchObject({ complete: true, context: { latest_for_same_scope: true, current_for_controls: false, invalidated_by_call: 2 } });
  expect(sent[1].result.browser_state.view.read_state.context.current_for_controls).toBe(true);
  expect(sent[1].result.browser_attention.effects).toEqual([{ step: 1, attempted: 1, acknowledged: 1 }]);
  expect(sent[1].result.browser_attention.next_step).toBeUndefined();
  expect(JSON.stringify(prior)).toBe(before);
});

it('accepts an acknowledged AJAX submission without claiming application success and reuses an explicit fresh read', async () => {
  const { act, dispatch } = setup();
  const result = await act([{ do: 'submit', selector: 'button' }, { do: 'read' }]) as any;
  expect(result.post_action).toMatchObject({ action_status: 'acknowledged', check_status: 'not_requested', view_status: 'fresh', application_outcome: 'unverified' });
  expect(result.post_action).not.toHaveProperty('view_after_reads');
  expect(isBrowserPostActionState({ ...result.post_action, view_after_reads: false })).toBe(false);
  expect(isBrowserPostActionState({ ...result.post_action, view_after_reads: true, after_step: 20 })).toBe(false);
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['submit', 'inspect']);
});

it.each(['loading', 'after wait', 'clipped after wait'])('orders the final capture after the requested reads (%s)', async kind => {
  const loading = kind === 'loading', clipped = kind === 'clipped after wait';
  const prefix = clipped ? Array.from({ length: 42 }, (_, i) =>
    '<p>Shipping record ' + i + ' with delivery instructions checked against the signed waybill for Seattle.</p>').join('') : '';
  const more = clipped ? Array.from({ length: 14 }, (_, i) =>
    '<button ref="e' + (i + 3) + '">Review the delivery instructions and shipping and tax details for order ' + i + '</button>').join('') : '';
  let captures = 0;
  const { act } = setup(request => {
    if (request.action === 'submit') return ok({ page, url, sent: true, moved: false });
    if (request.action === 'wait_for_element') return ok({ page, url, found: true });
    const names = ++captures <= 2 ? ['Ada', 'Bob'] : ['Bob', 'Ada'];
    const buttons = names.map((name, i) => '<button ref="e' + (i + 1) + '">' + name + '</button>').join('');
    return ok({ page, url, title: 'Addresses', html: '<main>' + prefix + buttons + more + '</main>', loading, truncated: false });
  });
  const steps = [{ do: 'submit', selector: 'button' }, { do: 'read' }, { do: 'read' },
    ...(loading ? [] : [{ do: 'wait', selector: '#updated' }])];
  const batch = async (actions: unknown[]): Promise<ChatPriorToolCall> => {
    const data = await act(actions) as { post_action?: unknown };
    return { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { page, steps: actions }, result: { recipe_id: 'act-on-web-page', success: true, errors: [],
        browser_state: data.post_action, output: { render: [{ type: 'json', data }] } } };
  };
  const prompt = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }], content: { chat_tail: [], user_message: 'Preview Ada.' },
    prior_tool_calls: calls }).body);
  const first = await batch(steps), before = JSON.stringify(first), projected = prompt([first]);
  expect(captures).toBe(3);
  const result = projected.prior_tool_calls[0].result, final = result.browser_state;
  expect(final).toMatchObject({ after_step: 1, view_after_reads: true, application_outcome: 'unverified',
    view: { read_state: { context: { current_for_controls: true, latest_for_same_scope: true } } } });
  const reads = result.output.render[0].data.tabs[0].reads;
  for (const read of reads) {
    expect(read.read_state.context).toMatchObject({ current_for_controls: false, note: expect.any(String) });
    expect(read.interaction_targets.items[0]).toMatchObject({ ref: 'e1', label: 'Ada' });
  }
  const visible = projected.browser_context.pages[0];
  expect(visible.observation_id).toBe(final.view.read_state.context.observation_id);
  const swapped = [{ ref: 'e1', label: 'Bob' }, { ref: 'e2', label: 'Ada' }];
  if (clipped) {
    expect(final.view.read_state.scope.kind).toBe('page_part');
    expect(final.view.omitted).toContain('interaction_targets');
    expect(visible.controls_observation).toBeUndefined();
    expect(visible.interaction_targets).toBeUndefined();
    const recovered = prompt([first, await batch([{ do: 'read' }])]).browser_context.pages[0];
    expect(recovered.source_call).toBe(2);
    expect(recovered.interaction_targets.items.slice(0, 2)).toMatchObject(swapped);
  } else {
    expect(reads[1].read_state.context.superseded_by).toBe(visible.observation_id);
    expect(visible.interaction_targets.items).toMatchObject(swapped);
  }
  expect(JSON.stringify(first)).toBe(before);
});


it('observes dependent choices once after the checked table read, separately from the table', async () => {
  const title = 'Configuration';
  const { act, dispatch } = setup(request => {
    switch (request.action) {
      case 'fill': return ok({ filled: true, acted_on: { url, title, role: 'list', label: 'Plan', protected: false } });
      case 'wait_for_element': return ok({ page, url, title, found: true });
      case 'read_table': return ok({ page, url, title, columns: ['Total'], rows: [['120.00']], truncated: false });
      default: return ok({ page, url, title, truncated: false, loading: false,
        html: '<select ref="e1" aria-label="Plan"><option selected>Studio</option></select>'
          + '<select ref="e2" aria-label="Option"><option disabled>Display</option><option>Precision</option></select>' });
    }
  });
  const result = await act([{ do: 'type', selector: '#plan', value: 'Studio' },
    { do: 'wait', selector: '#quote[aria-busy="false"]' }, { do: 'table', selector: '#quote-table' }]);
  expect(result).toMatchObject({
    done: 3, post_action: { after_step: 1, action_status: 'acknowledged', check_status: 'passed', view_status: 'fresh',
      transition: 'same_document', application_outcome: 'unverified',
      view: { page, read_state: { source: 'bridge_read', loading: false }, control_evidence: { items: expect.arrayContaining([
        expect.objectContaining({ ref: 'e2', options: [
          expect.objectContaining({ value: 'Display', disabled: true }),
          expect.objectContaining({ value: 'Precision', disabled: false }),
        ] }),
      ]) } } },
    tabs: [{ page, reads: [{ step: 3, table: { columns: ['Total'], rows: [['120.00']] } }] }],
  });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['fill', 'wait_for_element', 'read_table', 'reread']);
  expect(dispatch.mock.lastCall?.[0]).toMatchObject({ args: { page }, timeout_ms: 4_000 });
});

it.each(['value_not_applied', 'selector_not_found'])('reads a confirmed %s refusal once, without repeating a write', async code => {
  const { act, dispatch } = setup(request => request.action === 'submit'
    ? { ...ok({}), result: { command_id: 'c', status: 'error', bridge_version: '0.0.12', duration_ms: 1,
      idempotency_key_seen: false, error: { code: code as 'value_not_applied', message: 'The form was not sent' } } }
    : ok({ page, url, title: 'Login', html: '<form><input required><p>Please fill this field</p></form>', loading: false, truncated: false }));
  const error = await act([{ do: 'submit', selector: 'button' }]).catch(error => error);
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ action_status: 'refused', view_status: 'fresh', application_outcome: 'unverified' });
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'submit')).toHaveLength(1);
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'reread')).toHaveLength(1);
});

it('does not read or replay an uncertain delivery, and never changes its original failure code', async () => {
  const { act, dispatch } = setup(() => ({ ...ok({}), result: { command_id: 'c', status: 'error', bridge_version: '0.0.12', duration_ms: 1,
    idempotency_key_seen: false, error: { code: 'delivery_uncertain', message: 'No acknowledgment' } } }));
  const error = await act([{ do: 'click', selector: 'button' }]).catch(error => error);
  expect(error).toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ action_status: 'uncertain', view_status: 'unavailable', reason: 'delivery_uncertain' });
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('keeps a selector-bound build confirmed when malformed click refs follow its file checks', async () => {
  let built = false;
  const button = '<button ref="e1" id="build">Build reports</button>';
  const files = '<a ref="e4" href="/detail.csv" download="detail.csv">Download detail</a>'
    + '<a ref="e5" href="/summary.csv" download="summary.csv">Download summary</a>';
  const { act, dispatch } = setup(request => {
    if (request.action === 'click') {
      if (request.args.ref === 'e1' || request.args.selector === '#build') {
        built = true;
        return ok({ page, url, clicked: true });
      }
      return { ...ok({}), result: { command_id: 'bad', status: 'error', bridge_version: '0.0.16', duration_ms: 1,
        idempotency_key_seen: false, error: { code: 'unknown', message: 'bridge: A ref looks like e12.' } } };
    }
    if (request.action === 'wait_for_element') return ok({ page, url, found: true });
    const scoped = request.args.selector === '#build';
    const html = scoped ? button.replace('>', ' data-recued-selector-root>') : button + (built ? files : '');
    return ok({ page, url, title: 'Reports', html, loading: false, settled: true, truncated: false,
      ...(scoped ? { selector_matches: 1, selected_index: 1 } : {}) });
  });
  const steps = [
    { do: 'click', selector: '#build' }, { do: 'wait', selector: 'a[download]', until: 'shown', seconds: 1 },
    { do: 'click', ref: 'e_download_detail' }, { do: 'wait', seconds: 1 }, { do: 'click', ref: 'e_download_summary' },
  ];
  const error = await withGeneratedFileObservation(true, () => act(steps)).catch(caught => caught);
  if (!(error instanceof IngredientError)) throw error;
  const details = readBrowserFailure(error)?.details;
  expect(error.code).toBe('DOM_CHECK_FAILED');
  expect(dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args.ref)).toEqual(['e1']);
  expect(details?.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2], current_page: page,
    effects: [{ step: 1, attempted: 1, acknowledged: 1 }] });
  expect(details?.post_action).toMatchObject({ after_step: 1, action_status: 'acknowledged', transition: 'same_document',
    view_status: 'fresh', target: { label: 'Build reports', ref: 'e1' }, file_links_absent_before: true });
  const args = { page: url, steps };
  const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
    args, result: { recipe_id: 'act-on-web-page', success: false, errors: [
      { code: error.code, source: { ingredient_slug: 'dom-act' }, details },
    ] } };
  const requested = requestedGeneratedFiles('Build and attach both the detail CSV and the summary CSV.')!;
  expect(generatedBrowserFileDownload(requested, [call])).toEqual({ tool: call.tool_name, args: { page, steps: [
    { do: 'download', ref: 'e4' }, { do: 'download', ref: 'e5' },
  ] } });
  const anotherAction = { ...call, args: { ...args, steps: [...steps.slice(0, -1), { do: 'click', selector: '#publish' }] } };
  expect(generatedBrowserFileDownload(requested, [anotherAction])).toBeUndefined();
});

it('uses the document confirmed by a generated-file click that inherits its page from the batch', async () => {
  let built = false;
  const title = 'Reports';
  const { adapter } = setup(request => {
    if (request.action === 'list_tabs') return ok({ tabs: [{ page, url, title }], truncated: false });
    if (request.action === 'click') {
      expect(request.args).toMatchObject({ page, ref: 'e1' });
      built = true;
      return ok({ page, url, clicked: true });
    }
    const button = '<button ref="e1">Build reports</button>';
    const files = '<a ref="e4" href="/detail.csv" download="detail.csv">Download detail</a>'
      + '<a ref="e5" href="/summary.csv" download="summary.csv">Download summary</a>';
    return ok({ page, url, title, html: button + (built ? files : ''), loading: false, settled: true, truncated: false });
  });
  const args = { page: '', steps: [{ do: 'read', url, form: 'outline' }, { do: 'click', ref: 'e1' }, { do: 'read' }] };
  const result = await withGeneratedFileObservation(true, () => adapter({
    slug: 'dom-act', risk_tier: 'write', input: { target: '*://*/*', ...args }, output: {},
    stepMeta: { run_id: 'inherited-report-page', recipe_id: 'act-on-web-page', step_id: 'act' },
  }));
  expect(result).toMatchObject({ post_action: { after_step: 2, before_page: page, current_page: page,
    file_links_absent_before: true, view_status: 'fresh' } });
  const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
    args, result: { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: result }] } } };
  const requested = requestedGeneratedFiles('Build and attach both the detail CSV and the summary CSV.')!;
  expect(generatedBrowserFileDownload(requested, [call])).toEqual({ tool: call.tool_name, args: { page, steps: [
    { do: 'download', ref: 'e4' }, { do: 'download', ref: 'e5' },
  ] } });
  const conflictingPage = { ...call, args: { ...args, page: 'bridge:work:8:OTHER' } };
  expect(generatedBrowserFileDownload(requested, [conflictingPage])).toBeUndefined();
});

it('does not send a diagnostic read after cancellation', async () => {
  const abort = new AbortController();
  const { act, dispatch } = setup(() => { abort.abort(); return ok({ page, clicked: true }); });
  await expect(withRunAbortContext({ signal: abort.signal }, () => act([{ do: 'click', selector: 'button' }, { do: 'wait', selector: '#x', seconds: 0.1 }]))).rejects.toBeDefined();
  expect(dispatch).toHaveBeenCalledTimes(1);
});

it('preserves the failed check when the extra read cannot be delivered', async () => {
  const { act, dispatch } = setup(request => request.action === 'click' ? ok({ page, clicked: true, sent: true })
    : request.action === 'wait_for_element' ? ok({ page, found: false }) : { kind: 'timeout', command_id: 'read' } as DispatchOutcome);
  const error = await act([{ do: 'click', selector: 'button' }, { do: 'wait', selector: '#missing', seconds: 0.1 }]).catch(error => error);
  expect(error).toMatchObject({ code: 'DOM_CHECK_FAILED' });
  expect(readBrowserFailure(error)?.details).toMatchObject({ batch_progress: { completed_steps: [1] },
    post_action: { action_status: 'acknowledged', check_status: 'failed', view_status: 'unavailable', reason: 'read_failed' } });
  expect(dispatch.mock.calls.filter(([r]) => r.action === 'click')).toHaveLength(1);
});

it('takes a new observation after a failed wait even when the batch read before waiting', async () => {
  const { act, dispatch } = setup();
  const error = await act([{ do: 'click', selector: 'button' }, { do: 'read' }, { do: 'wait', selector: '#missing', seconds: 0.1 }]).catch(error => error);
  expect(readBrowserFailure(error)?.details.post_action?.view_status).toBe('fresh');
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['click', 'inspect', 'wait_for_element', 'reread']);
});

it('does not attribute another tab\'s successful wait to an unchecked action', async () => {
  const { act } = setup(request => request.action === 'click' ? ok({ page, clicked: true })
    : request.action === 'wait_for_element' ? ok({ page: request.args.page, found: true })
    : ok({ page: request.args.page, url, title: 'Notes', html: '<main>Current page</main>', loading: false, truncated: false }));
  const result = await act([{ do: 'click', selector: 'button' },
    { do: 'wait', page: 'bridge:work:8:DOC', selector: '#result', seconds: 0.1 }]) as any;
  expect(result.tabs.find((tab: any) => tab.page === page).post_action.check_status).toBe('not_requested');
});

const gone = (): DispatchOutcome => ({ kind: 'completed', bridge_client_token_id: 'work', attempts: 1, result: { command_id: 'gone', status: 'error', bridge_version: '0.0.12',
  duration_ms: 1, idempotency_key_seen: false, error: { code: 'selector_not_found', message: BRIDGE_PAGE_GONE_MESSAGE } } });
const nextPage = 'bridge:work:7:NEXT', nextUrl = 'https://example.org/notes/';
const currentRead = (p = nextPage) => ok({ page: p, url: nextUrl, title: 'Saved notes', html: '<main><h1>Saved notes</h1><button>View</button></main>', loading: false, truncated: false });

it('recovers one standalone whole-page inspection in its owning tab without replaying an action', async () => {
  const { adapter, dispatch } = setup(request => request.action === 'list_tabs' ? ok({ tabs: [
    { page: 'bridge:personal:7:OTHER', url: nextUrl, title: 'Other browser' }, { page: 'bridge:work:8:OTHER', url: nextUrl, title: 'Other tab' },
    { page: nextPage, url: nextUrl, title: 'Saved notes' }], truncated: false }) : request.args.page === page ? gone() : currentRead());
  const answer = await adapter({ slug: 'dom-inspect', risk_tier: 'read', input: {
    target: '*://*/*', page, form: 'outline', find: '', block: '', from: 0 }, output: {} });
  expect(answer).toMatchObject({ page: nextPage, url: nextUrl, outline: expect.stringContaining('Saved notes') });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['inspect', 'list_tabs', 'inspect']);
  expect(dispatch.mock.calls[1]![0].bridge_id).toBe('work');
  expect(dispatch.mock.calls[2]![0].args.page).toBe(nextPage);
});

it('keeps an unavailable batch binding unverified instead of presenting it as the current page', async () => {
  const { act, dispatch } = setup(() => gone());
  const error = await act([{ do: 'table' }]).catch(error => error);
  const failure = readBrowserFailure(error);
  expect(failure?.details.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], page_state: 'unknown' });
  expect(failure?.details.batch_progress).not.toHaveProperty('current_page');
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table']);
});

it('recovers a post-submission whole read once in the owning tab/browser and keeps the passed check', async () => {
  const { act, dispatch } = setup(request => request.action === 'submit' ? ok({ page, url: nextUrl, submitted: true, moved: true })
    : request.action === 'list_tabs' ? ok({ truncated: false, tabs: [
      { page: 'bridge:personal:7:OTHER', url: nextUrl, title: 'Other browser' },
      { page: 'bridge:work:8:OTHER', url: nextUrl, title: 'Other tab' }, { page: nextPage, url: nextUrl, title: 'Saved notes' }] })
    : request.args.page === page ? gone() : currentRead());
  const result = await act([{ do: 'submit', selector: 'button', success_when: { page_changes: true } }, { do: 'read' }]) as any;
  expect(result).toMatchObject({ done: 2, page: nextPage, post_action: { action_status: 'acknowledged', check_status: 'passed',
    transition: 'new_document', current_page: nextPage, application_outcome: 'unverified', view_status: 'fresh' } });
  expect(result.tabs[0].reads[0]).toMatchObject({ step: 2, outline: expect.stringContaining('Saved notes') });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['submit', 'inspect', 'list_tabs', 'inspect']);
  expect(dispatch.mock.calls[2]![0]).toMatchObject({ bridge_id: 'work' });
  expect(dispatch.mock.calls[3]![0].args.page).toBe(nextPage);
  expect(dispatch.mock.calls.every(([request]) => request.ingredient.domain_allowlist?.includes('*://*/*'))).toBe(true);
});

it('does not turn a passed predicate into a failed check when the following whole read fails', async () => {
  const { act, dispatch } = setup(request => request.action === 'submit' ? ok({ page, url: nextUrl, submitted: true, moved: true })
    : { kind: 'timeout', command_id: 'read', attempts: 1 });
  const error = await act([{ do: 'submit', selector: 'button', success_when: { page_changes: true } }, { do: 'read' }]).catch(error => error);
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ action_status: 'acknowledged', check_status: 'passed',
    transition: 'unknown', view_status: 'unavailable', reason: 'read_failed' });
  expect(readBrowserFailure(error)?.details.batch_progress?.current_page).toBeUndefined();
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['submit', 'inspect']);
});

it('keeps an unobserved predicate unknown when its wait cannot be delivered', async () => {
  const { act } = setup(request => request.action === 'click' ? ok({ page, clicked: true })
    : request.action === 'wait_for_element' ? { kind: 'timeout', command_id: 'wait', attempts: 1 } : currentRead(page));
  const error = await act([{ do: 'click', selector: 'button' }, { do: 'wait', selector: '#saved', seconds: 0.1 }]).catch(error => error);
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ action_status: 'acknowledged', check_status: 'unknown',
    view_status: 'fresh', application_outcome: 'unverified' });
});

it.each(['missing', 'other-browser', 'ambiguous', 'truncated'])('does not retarget a stale read with %s discovery evidence', async kind => {
  const tab = { page: nextPage, url: nextUrl, title: 'Notes' };
  const tabs = kind === 'missing' ? [] : kind === 'other-browser' ? [{ ...tab, page: 'bridge:personal:7:NEXT' }]
    : kind === 'ambiguous' ? [tab, { ...tab, page: 'bridge:work:7:ANOTHER' }] : [tab];
  const { act, dispatch } = setup(request => request.action === 'submit' ? ok({ page, submitted: true, moved: true, url: nextUrl })
    : request.action === 'list_tabs' ? ok({ tabs, truncated: kind === 'truncated' }) : gone());
  await expect(act([{ do: 'submit', selector: 'button' }, { do: 'read' }])).rejects.toThrow(BRIDGE_PAGE_GONE_MESSAGE);
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['submit', 'inspect', 'list_tabs']);
});

it('never retargets a document ref, selector, search or continuation offset', async () => {
  for (const scope of [{ ref: 'e1' }, { selector: 'main' }, { find: 'Saved' }, { from: 2 }]) {
    const { adapter, dispatch } = setup(() => gone());
    await expect(adapter({ slug: 'dom-inspect', risk_tier: 'read', input: { target: '*://*/*', page, ...scope }, output: {} })).rejects.toThrow(BRIDGE_PAGE_GONE_MESSAGE);
    expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['inspect']);
  }
});

it('does not repeat a failed recovery through the post-action observer or replay its submission', async () => {
  const { act, dispatch } = setup(request => request.action === 'submit' ? ok({ page, submitted: true, moved: true, url: nextUrl })
    : request.action === 'list_tabs' ? ok({ truncated: false, tabs: [{ page: nextPage, url: nextUrl, title: 'Notes' }] }) : gone());
  const error = await act([{ do: 'submit', selector: 'button', success_when: { page_changes: true } }, { do: 'read' }]).catch(error => error);
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ check_status: 'passed', transition: 'unknown', view_status: 'unavailable' });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['submit', 'inspect', 'list_tabs', 'inspect']);
});

it('honors cancellation before discovering or reading a replacement document', async () => {
  const abort = new AbortController();
  const { act, dispatch } = setup(request => {
    if (request.action === 'submit') return ok({ page, submitted: true, moved: true, url: nextUrl });
    abort.abort(new Error('cancelled qualification')); return gone();
  });
  await expect(withRunAbortContext({ signal: abort.signal }, () => act([{ do: 'submit', selector: 'button' }, { do: 'read' }])))
    .rejects.toThrow('cancelled qualification');
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['submit', 'inspect']);
});

it('does not follow an unrelated stale whole-page read without an acknowledged action in this batch', async () => {
  const { act, dispatch } = setup(() => gone());
  await expect(act([{ do: 'read' }])).rejects.toThrow(BRIDGE_PAGE_GONE_MESSAGE);
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['inspect']);
});

it('keeps a stale scoped read failed while a separate passive whole-page view observes the action result', async () => {
  const { act, dispatch } = setup(request => request.action === 'submit' ? ok({ page, submitted: true, moved: true, url: nextUrl })
    : request.action === 'list_tabs' ? ok({ truncated: false, tabs: [{ page: nextPage, url: nextUrl, title: 'Notes' }] })
      : request.args.page === page ? gone() : currentRead());
  const error = await act([{ do: 'submit', selector: 'button' }, { do: 'read', selector: 'main' }]).catch(error => error);
  const failure = readBrowserFailure(error)?.details;
  expect(failure?.batch_progress?.completed_steps).toEqual([1]);
  expect(failure?.completed_reads).toBeUndefined();
  expect(failure?.post_action).toMatchObject({ view_status: 'fresh', transition: 'new_document', current_page: nextPage });
  expect(dispatch.mock.calls.filter(([request]) => request.args.page === nextPage)
    .every(([request]) => request.args.selector === undefined && request.args.ref === undefined)).toBe(true);
});

it('bounds display text honestly and refuses cached or forged fresh views', () => {
  const state = { after_step: 1, action_status: 'acknowledged', check_status: 'failed', application_outcome: 'unverified', before_page: page,
    current_page: page, transition: 'same_document' } as const;
  const read = { page, url, outline: 'x'.repeat(20_000), read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, complete: true, loading: false, truncated: false } };
  const bounded = browserPostActionState(state, read);
  expect(isBrowserPostActionState(bounded)).toBe(true);
  expect(bounded.view?.read_state).toMatchObject({ complete: false, truncated: true });
  expect(browserPostActionState(state, { ...read, read_state: { ...read.read_state, source: 'kept_snapshot' } })).toMatchObject({ view_status: 'unavailable', reason: 'not_fresh' });
  expect(isBrowserPostActionState({ ...bounded, application_outcome: 'success' })).toBe(false);
});

it('preserves the action receipt and valid error carrier under the aggregate evidence limit', () => {
  const observation: BrowserPageObservation = { state: 'snapshot', page, loading: false, source_truncated: false,
    changes: { added: Array.from({ length: 16 }, () => ({ text: 'x'.repeat(200) })), removed: [], added_total: 16, removed_total: 0, complete: true } };
  const post = browserPostActionState({ after_step: 19, action_status: 'acknowledged', check_status: 'failed', application_outcome: 'unverified',
    before_page: page, current_page: page, transition: 'same_document' }, { page, url: 'https://example.org/' + 'u'.repeat(2_000), outline: 'x'.repeat(3_000),
    read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false } });
  const details = limitBrowserFailureDetails({ post_action: post, page_observation: structuredClone(observation),
    completed_files: [{ step: 1, file_ref: 'file:' + 'a'.repeat(32), filename: 'report.pdf', mime_type: 'application/pdf', size_bytes: 128 }],
    batch_progress: { total_steps: 20, failed_step: 20, completed_steps: Array.from({ length: 19 }, (_, i) => i + 1),
      effects: Array.from({ length: 19 }, (_, i) => ({ step: i + 1, attempted: 1, acknowledged: 1 })), recovery: 'inspect_before_repeating_actions' },
    completed_reads: [{ step: 1, form: 'outline', content: 'old'.repeat(1_000), observation: { state: 'snapshot', page, loading: false, source_truncated: false } }] });
  expect(JSON.stringify(details).length).toBeLessThanOrEqual(12_000);
  expect(details.completed_files?.[0]?.filename).toBe('report.pdf');
  expect(readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { slug: 'dom-act', details } })?.details.post_action).toMatchObject({
    action_status: 'acknowledged', check_status: 'failed', application_outcome: 'unverified' });
});

const review = { do: 'read', selector: 'form#contact', verify_draft: true };
const draftMessage = { do: 'type', url, selector: '#message', value: 'Please refund order #161, speaker SKU ABC.' };
const sourceCheck = { do: 'read', url: url + '/orders/161', draft_source: { region: 'article', into: '#message',
  identity: { selector: 'h1', text: '#161' }, fields: [{ selector: '.item', text: 'speaker' }, { selector: '.sku', text: 'ABC' }] } };

const lookup = { ...sourceCheck, draft_source: { ...sourceCheck.draft_source,
  fields: [{ selector: '.item', text: 'speaker' }], copy: { row: 'section', selector: '.sku' } } };
const template = { ...draftMessage, value: 'Please refund order #161, speaker SKU [[source]].' };
const sourceTab = { page: 'bridge:work:8:ORDER', url: lookup.url, title: 'Order' };
const sourcePage = (html: string) => clickPage(html, { ...sourceTab, document_response_status: 200 });
const line = (name: string, value: string) => '<section><b class="item">' + name + '</b><span class="sku">' + value + '</span></section>';
const order = (items: string, number = '#161') => '<article><h1>' + number + '</h1>' + items + '</article>';

it.each([false, true])('copies only the matched row into a review draft and verifies the resolved value, changed %s', async changed => {
  const record = order(line('speaker', 'OTHER'), '#1610') + order(line('speaker XL', 'XL') + line('speaker', 'New_42-B'));
  let value = '';
  const { act, dispatch } = setup(r => {
    if (r.action === 'open_tab') return ok(sourceTab);
    if (r.action === 'reread') return sourcePage(record);
    if (r.action === 'list_tabs') return ok({ tabs: [{ page, url, title: 'Draft' }] });
    if (r.action === 'fill') { value = String(r.args.value); return ok({ filled: true }); }
    return ok({ page, url, form_controls: { complete: true, items: [
      { name: 'message', selector: '#message', type: 'textarea', disabled: false }] },
      form_data: { complete: true, entries: [{ name: 'message', value: changed ? template.value : value }] } });
  });
  const { run, rounds, stopped } = await chatClicks(act, [lookup, template, review], 2, 'Draft a refund request for the speaker in order #161.');
  expect(dispatch.mock.calls.map(([r]) => r.action), String(stopped)).toEqual(['open_tab', 'reread', 'list_tabs', 'inspect', 'fill', 'inspect']);
  expect(value).toBe('Please refund order #161, speaker SKU New_42-B.');
  expect(template.value).toContain('[[source]]');
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain(changed ? 'did not keep' : 'ready for your review');
  expect(run.assistant_content).not.toContain('New_42-B');
});

it('rejects ambiguous, incomplete or non-identifier text before opening the form', async () => {
  const good = line('speaker', 'REAL');
  for (const html of [order(good) + order(good), order(good + line('speaker', '')), order(line('speaker', '') + line('other', 'REAL')),
    order(good.replace('REAL', '<span hidden>REAL</span>')), order(good.replace('REAL', '<input value="REAL">')),
    order(good.replace('REAL', 'REAL</span><span class="sku">OTHER')), order(line('speaker', 'send it')),
    order(line('speaker', 'A'.repeat(65))), order(line('speaker', 'REAL…')), order(line('speaker', '[[source]]')),
    order(good.replace('</section>', line('other', 'B') + '</section>'))]) {
    const { act, dispatch } = setup(r => r.action === 'open_tab' ? ok(sourceTab) : sourcePage(html));
    await expect(act([lookup, template, review]), html).rejects.toMatchObject({
      browser_failure: { details: { draft_failure: 'identifier_unverified' } } });
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
  }
});

it('checks late approval on the identifier before any earlier field is filled', async () => {
  const admissions = createBrowserBatchAdmissions();
  const steps = [lookup, { do: 'type', url, selector: '#name', value: 'Alex' },
    { do: 'type', selector: '#message', value: template.value }, review];
  const ask = vi.fn(async (text: string, step: number) => step === 3 && text === '125678');
  admissions.record('post-action', { target: '*://*/*', page, steps }, { open: 'any', asksBeforeTyping: ask });
  const { act, dispatch } = setup(r => r.action === 'open_tab' ? ok(sourceTab) : sourcePage(order(line('speaker', '125678'))), true, admissions);
  await expect(act(steps)).rejects.toMatchObject({ code: 'NOT_AUTHORIZED' });
  expect(ask).toHaveBeenCalledWith('125678', 3);
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
});

it('stops before any field write on mixed source records, a longer identifier, or a forbidden action', async () => {
  const { act, dispatch } = setup(r => ok({ page, url: sourceCheck.url, title: 'Order',
    ...(r.action === 'reread' && { document_response_status: 200, loading: false, settled: true, truncated: false,
      html: '<article><h1>#161</h1><b class="item">speaker</b></article><article><b class="sku">ABC</b></article>' }) }));
  await expect(act([draftMessage, { do: 'click', selector: 'button' }, review])).rejects.toMatchObject({ details: { executed: false } });
  for (const value of ['Order #1610 speaker ABC', 'Order #161 speaker ABC-123', 'Order #161 ABC']) {
    await expect(act([sourceCheck, { ...draftMessage, value }, review])).rejects.toMatchObject({
      browser_failure: { details: { draft_failure: 'message_mismatch' } } });
  }
  expect(dispatch).not.toHaveBeenCalled();
  await expect(act([sourceCheck, draftMessage, review])).rejects.toMatchObject({
    browser_failure: { details: { draft_failure: 'source_mismatch' } } });
  expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['open_tab', 'reread']);
});

it.each([false, true])('ends Chat after one live draft check, earlier field reset %s', async reset => {
  const fields = [{ name: 'message', selector: '#message', type: 'textarea', disabled: false },
    { name: 'audience', selector: '#group', type: 'select-multiple', disabled: false }];
  let message = '', selected = false;
  const { act, dispatch } = setup(r => {
    if (r.action === 'list_tabs') return ok({ tabs: [{ page, url, title: 'Draft' }] });
    if (r.action === 'fill') {
      if (r.args.selector === '#message') message = String(r.args.value);
      else { selected = true; if (reset) message = 'unrelated private text'; }
      return ok({ filled: true });
    }
    return ok({ page, url, title: 'Draft', form_controls: { complete: true, items: fields }, form_data: { complete: true,
      entries: [{ name: 'message', value: message }, ...(selected ? ['a', 'b'].map(value => ({ name: 'audience', value })) : [])] } });
  });
  const steps = [draftMessage, { do: 'type', selector: '#group', value: 'a\nb' }, review];
  const { run, rounds, stopped } = await chatClicks(act, steps, 2,
    'On ' + url + ' draft "' + draftMessage.value + '" for groups a and b. Leave it open for review.');
  expect(dispatch.mock.calls.map(([r]) => r.action), String(stopped)).toEqual(['list_tabs', 'inspect', 'fill', 'inspect', 'fill', 'inspect']);
  expect(rounds).toBe(1);
  expect(run.assistant_content).toContain(reset ? 'did not keep' : 'ready for your review');
  expect(run.assistant_content).not.toContain('private');
  if (reset) expect(readBrowserFailure(stopped)?.details.draft_failure).toBe('field_mismatch');
  else expect(stopped).toBeUndefined();
});

it('requires fresh evidence about hidden inputs before and after a visible draft fill', async () => {
  for (const loseProof of [false, true]) {
    let filled = false;
    const { act, dispatch } = setup(r => {
      if (r.action === 'list_tabs') return ok({ tabs: [{ page, url, title: 'Draft' }] });
      if (r.action === 'fill') { filled = true; return ok({ filled: true }); }
      return ok({ page, url, title: 'Draft',
        ...(!filled || !loseProof ? { only_hidden_inputs_omitted: true } : {}),
        form_controls: { complete: true, items: [{ name: 'message', type: 'textarea', selector: '#message', disabled: false }] },
        form_data: { complete: false, entries: [{ name: 'message', value: filled ? draftMessage.value : '' }] } });
    });
    const result = act([draftMessage, review]);
    if (loseProof) await expect(result).rejects.toMatchObject({ code: 'DOM_CHECK_FAILED' });
    else await expect(result).resolves.toMatchObject({ draft: { status: 'ready_for_review', submit_requested: false } });
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['list_tabs', 'inspect', 'fill', 'inspect']);
  }
});

it('refuses partial native data, absent control inventory, protected fields and a changed document before filling', async () => {
  const control = { name: 'message', type: 'textarea', selector: '#message', disabled: false };
  for (const fault of [{ form_data: { entries: [], complete: false } }, { form_controls: undefined },
    { form_controls: { complete: true, items: [{ ...control, type: 'password' }] } }, { page: 'bridge:work:7:NEXT' }]) {
    const { act, dispatch } = setup(r => r.action === 'list_tabs' ? ok({ tabs: [{ page, url, title: 'Draft' }] })
      : ok({ page, url, title: 'Draft', form_data: { entries: [], complete: true },
        form_controls: { complete: true, items: [control] }, ...fault }));
    await expect(act([draftMessage, review])).rejects.toMatchObject({ code: 'DOM_CHECK_FAILED' });
    expect(dispatch.mock.calls.map(([r]) => r.action)).toEqual(['list_tabs', 'inspect']);
  }
});
