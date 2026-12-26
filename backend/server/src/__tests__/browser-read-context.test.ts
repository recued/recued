import { describe, expect, it, vi } from 'vitest';
import type { ChatPriorToolCall, RecipeDefinition } from '@recued/contracts';
import { executeRecipe, type ExecutionContext } from '@recued/engine';
import { browserPartialPreviewNote, checkedRetiredBrowserFillRead, projectBrowserReadContext, projectBrowserObservationOrder } from '../browser-read-context.js';
import { composeChatMainTurnPromptParts, runChatTurn } from '../chat-turn-executor.js';
import { projectRunResultForAgent } from '../run-result-agent-projection.js';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { browserControlEvidence } from '../bridges/browser-control-evidence.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import type { DispatchOutcome } from '../bridges/dispatcher.js';

const page = { page: '7:DOC1', url: 'https://example.org/article', title: '.name Grandfathered',
  outline: `${'1 | Article detail.\n'.repeat(100)}2 | [.name Grandfathered](e1)`, truncated: false,
  field_evidence: { scope: 'page', items: [{ tag: 'a', ref: 'e1', fields: {
    text: { value: '.name Grandfathered', source: 'textContent' },
  } }], complete: true, note: 'Literal fields from the page' } };
const call = (data: unknown = page, time = 1): ChatPriorToolCall => ({ tool_name: 'recued-core/inspect-web-page', tier: 2,
  args: { page: page.url, find: '', block: '', from: 0 }, status: 'ok', started_at: time, completed_at: time + 1,
  result: { recipe_id: 'inspect-web-page', run_id: `run-${time}`, success: true, errors: [],
    steps: [{ step_id: 'inspect', status: 'completed', output: data }],
    output: { render: [{ type: 'json', label: 'Page', data }] } } });

it('keeps one copy of identical successful data batches and preserves their exact values and references', () => {
  const source = 'data:00000000-0000-0000-0000-000000000011';
  const ref = 'data:00000000-0000-0000-0000-000000000012';
  const args = { steps: [{ do: 'data', source, pipeline: [{ transform: 'slice', start: 0, end: 3 }] }] };
  const saved = { step: 1, data_ref: ref, value: [{ name: 'Alpha' }], source_complete: false };
  const batch = (time: number, value: Record<string, unknown> = saved): ChatPriorToolCall => ({
    ...call(page, time), tool_name: 'recued-core/act-on-web-page', args,
    result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: true, errors: [],
      output: { render: [{ type: 'json', data: { done: 1, of: 1, data: [value] } }, { type: 'file_artifact', label: 'Saved files' }] },
    }),
  });
  const packet = (calls: ChatPriorToolCall[], dedup = true) => JSON.parse(composeChatMainTurnPromptParts({
    content: { chat_tail: [], user_message: 'Use the retained table to finish the form.' },
    available_tools: [], prior_tool_calls: calls, deduplicate_browser_reads: dedup,
  }).body);
  const calls = [batch(1), batch(3), batch(5)];
  const original = JSON.stringify(calls);
  const projected = packet(calls);
  const history = projected.prior_tool_calls;
  expect(projected.browser_recovery).toMatchObject({ state: 'browser_data_complete', result_call: 3, attempts: 3,
    results: [{ step: 1, data_ref: ref, source_complete: false, value_returned: true }] });
  expect(history.slice(0, 2).map((item: ChatPriorToolCall) => item.result)).toEqual(Array.from({ length: 2 }, () => ({
    recipe_id: 'act-on-web-page', success: true, browser_attention: { kind: 'duplicate_data_result', same_result_as_call: 3 },
  })));
  expect(history[2].result.browser_guidance.repeated_data).toMatchObject({ attempts: 3 });
  expect(history[2].args).toEqual(args);
  expect(history[2].result.output.render[0].data.data).toEqual([saved]);
  expect(JSON.stringify(history).length).toBeLessThan(JSON.stringify(packet(calls, false).prior_tool_calls).length);
  for (const distinct of [
    [batch(1), batch(3, { ...saved, data_ref: source })],
    [batch(1, { ...saved, value_omitted: true }), batch(3, { ...saved, value_omitted: true })],
    [batch(1), call(), batch(3)],
  ]) {
    const untouched = packet(distinct);
    expect(untouched.prior_tool_calls[0].result.output).toBeDefined();
    expect(untouched.browser_recovery).toBeUndefined();
  }
  expect(JSON.stringify(calls)).toBe(original);
});

it('surfaces a successful browser data repair as the current retained result', () => {
  const source = 'data:00000000-0000-0000-0000-000000000011';
  const ref = 'data:00000000-0000-0000-0000-000000000012';
  const raw = { transform: 'map', id: 'observed', expression: { State: '{{item.Raw}}' } };
  const narrow = { transform: 'map', id: 'preview', expression: { Label: '{{item.State}}' } };
  const map = { transform: 'map', expression: "{{item.State === 'ready' ? 'current' : 'closed'}}" };
  const repair = { do: 'data', source, pipeline: [raw, narrow, { ...map, array: '$observed' }] };
  const failed: ChatPriorToolCall = { ...call(), tool_name: 'recued-core/act-on-web-page',
    args: { steps: [{ do: 'data', source, pipeline: [raw, narrow, map] }] }, result: {
      recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' },
        details: { data_failure: { operation: 3, transform: 'map', source_ref: source, stage: 'execution',
          problem: 'undefined', input_kind: 'array', input_fields: [{ name: 'Label', types: ['string'] }], fields_complete: true,
          parameters: [], parameters_complete: false, schema_step: { do: 'data', describe: ['map'] },
          projection_input: { previous: '$preview', missing_fields: ['State'], matches: ['$observed'], array: '$observed' },
          repair_step: repair,
        } },
      }],
    },
  };
  const result = { done: 1, of: 1, data: [{ step: 1, data_ref: ref, kind: 'array', value: ['current'], source_complete: true }] };
  const completed = (array: string, output = result): ChatPriorToolCall => ({
    ...call(page, 3), tool_name: failed.tool_name,
    args: { steps: [{ ...repair, pipeline: [raw, { ...narrow, array }, repair.pipeline[2]!] }] },
    result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: output }] } },
  });
  const packet = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
    content: { chat_tail: [], user_message: 'Use the current rows to finish the form.' },
    available_tools: [], prior_tool_calls: calls, deduplicate_browser_reads: true,
  }).body);
  expect(packet([failed]).browser_recovery.next_call.args.steps).toEqual([repair]);
  const next = packet([failed, completed('$observed')]);
  expect(next.browser_recovery).toMatchObject({ state: 'data_repair_completed', result_call: 2, attempts: 1,
    results: [{ step: 1, data_ref: ref, kind: 'array', source_complete: true, value_returned: true }] });
  expect(next.browser_recovery).not.toHaveProperty('next_call');
  expect(Object.keys(next).indexOf('browser_recovery')).toBeGreaterThan(Object.keys(next).indexOf('prior_tool_calls'));
  expect(next.prior_tool_calls[1].result.output.render[0].data.data).toEqual(result.data);
  expect(packet([failed, completed('$input')]).browser_recovery).toBeUndefined();
  expect(packet([failed, completed('$observed', { ...result, done: 0 })]).browser_recovery).toBeUndefined();
  expect(packet([failed, completed('$observed'), call(page, 5)]).browser_recovery).toBeUndefined();
});

describe('historical collection continuations', () => {
  const blocked = 'bridge:A:7:BLOCKED', restored = 'bridge:A:7:END';
  const start = 'https://example.org/list/1', resume = 'https://example.org/list/2';
  const prefix = 'data:00000000-0000-0000-0000-000000000011';
  const merged = 'data:00000000-0000-0000-0000-000000000012';
  const collect = { do: 'collect', items: '.row', fields: { name: '.name' }, next: { text: 'Next' }, max_pages: 2 };
  const data = { do: 'data', pipeline: [{ transform: 'count' }] };
  const retry = { do: 'click', page: blocked, ref: 'e1', success_when: { shows: '.row' } };
  const go = { do: 'go', page: blocked, address: resume };
  const prior = (steps: unknown[], result: Record<string, unknown>): ChatPriorToolCall => ({
    ...call(), tool_name: 'recued-core/act-on-web-page', args: { steps },
    result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', errors: [], ...result }),
  });
  const batch = (steps: unknown[], reply: Record<string, unknown>) => prior(steps, { success: true, output: {
    render: [{ type: 'json', data: { done: steps.length, of: steps.length, ...reply } }],
  } });
  const prefixCall = (withRetry = true) => batch([collect], { tabs: [{ page: blocked, url: resume, reads: [{ step: 1, collection: {
    complete: false, count: 2, scanned: 2, data_ref: prefix, stop_reason: withRetry ? 'items_not_found' : 'max_pages',
    coverage: { complete: !withRetry, items_processed: 2 },
    ...(withRetry ? { continuation: { kind: 'after_recovery', steps: [collect, data], retry_steps: [retry, collect, data],
      stopped_view: { page: blocked, url: resume, outline: 'The list is temporarily unavailable.' } } }
      : { next_url: resume, continuation: { kind: 'next_window', steps: [go, collect, data] } }),
  } }] }] });
  const history = (calls: ChatPriorToolCall[], dedup = true) => JSON.parse(composeChatMainTurnPromptParts({
    content: { chat_tail: [], user_message: 'Read the complete directory.' }, available_tools: [],
    prior_tool_calls: calls, deduplicate_browser_reads: dedup,
  }).body).prior_tool_calls;
  const context = (calls: ChatPriorToolCall[], dedup = true) => history(calls, dedup)[0].result;

  it('keeps the stopped view and counts while retiring both copies after a linked recovery', () => {
    const earlier = prefixCall(), before = JSON.stringify(earlier);
    const source = (url: string, items: number, pagination: Record<string, unknown>) => ({ kind: 'collection', url: resume,
      coverage: { pages: [{ url, items }], items_processed: items, pages_processed: 1, loading_pages: 0, pagination } });
    const sources = [source(start, 2, { exhausted: false, stop_reason: 'items_not_found' }),
      source(resume, 3, { exhausted: true, stop_reason: 'next_not_found' })];
    const used = (ref: string) => batch([data], { data: [{ step: 1, data_ref: merged, derived_from: [ref], sources, value: 5 }] });
    const original = context([earlier, used('data:00000000-0000-0000-0000-000000000013')]);
    expect(original.browser_attention.retry_call.args.steps[0]).toEqual(retry);
    expect(original.output.render[0].data.tabs[0].reads[0].collection.continuation.retry_steps[0]).toEqual(retry);
    for (const dedup of [false, true]) {
      const first = context([earlier, used(prefix)], dedup);
      const receipt = first.output.render[0].data.tabs[0].reads[0].collection;
      expect(receipt).toMatchObject({ count: 2, data_ref: prefix, coverage: { complete: false, items_processed: 2 },
        continuation: { historical: true, state: 'continued', resolved_by_call: 2, stopped_view: { page: blocked, outline: 'The list is temporarily unavailable.' } } });
      expect(receipt.continuation).not.toHaveProperty('retry_steps');
      expect(receipt.continuation).not.toHaveProperty('steps');
      expect(first.browser_attention).toMatchObject({ status: 'partial', historical: true, resolved_by_call: 2, data_ref: prefix });
      expect(first.browser_attention).not.toHaveProperty('retry_call');
    }
    expect(JSON.stringify(earlier)).toBe(before);
  });

  it('retires an attempted retry on its exact document and preserves a retry that never dispatched', () => {
    const earlier = prefixCall();
    const failure = (step: unknown, effects: unknown[]) => prior([step], {
      success: false, errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: {
        batch_progress: { total_steps: 1, failed_step: 1, completed_steps: [], effects },
      } }],
    });
    const attempted = [{ step: 1, attempted: 1, acknowledged: 0 }];
    expect(context([earlier, failure(retry, [])]).browser_attention).toHaveProperty('retry_call');
    expect(context([earlier, failure({ ...retry, page: 'bridge:B:7:BLOCKED' }, attempted)]).browser_attention).toHaveProperty('retry_call');
    const first = context([earlier, failure(retry, attempted)]);
    expect(first.browser_attention).toMatchObject({ state: 'dispatched', historical: true, resolved_by_call: 2 });
    expect(first.browser_attention).not.toHaveProperty('retry_call');
    expect(first.output.render[0].data.tabs[0].reads[0].collection.continuation).not.toHaveProperty('retry_steps');
  });

  it('retires an executed next-window navigation while keeping the observed address', () => {
    const earlier = prefixCall(false);
    expect(context([earlier, batch([{ ...go, address: start }], { page: restored })]).browser_attention).toHaveProperty('next_call');
    const first = context([earlier, batch([go], { page: restored })]);
    expect(first.browser_attention).toMatchObject({ state: 'dispatched', historical: true, data_ref: prefix });
    expect(first.browser_attention).not.toHaveProperty('next_call');
    expect(first.output.render[0].data.tabs[0].reads[0].collection).toMatchObject({ next_url: resume,
      continuation: { kind: 'next_window', state: 'dispatched', resolved_by_call: 2 } });
    expect(first.output.render[0].data.tabs[0].reads[0].collection.continuation).not.toHaveProperty('steps');
  });

  it('presents the consumed retry and its rejected copy as historical steps while retaining original arguments in the run', () => {
    const prefix = prefixCall(), executed = batch([retry, collect, data], { page: restored });
    const rejected = prior([retry, collect, data], { success: false,
      errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' },
        details: { batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [] } } }],
    });
    const otherPage = { ...retry, page: 'bridge:B:7:BLOCKED' };
    const unrelated = batch([otherPage], {});
    const calls = [prefix, executed, rejected, unrelated], raw = JSON.stringify(calls);
    const sent = history(calls);
    const receipt = { historical_collection_action: { action: 'click', resolved_by_call: 2 } };
    expect(sent[1].args.steps).toEqual([receipt, collect, data]);
    expect(sent[1].result.success).toBe(true);
    expect(sent[2].args.steps).toEqual([receipt, collect, data]);
    expect(sent[2].result.errors[0].code).toBe('DOM_SELECTOR_NOT_FOUND');
    expect(sent[3].args.steps).toEqual([otherPage]);
    expect(JSON.stringify(calls)).toBe(raw);
  });
});

describe('historical native form reads', () => {
  it('retires the matching form read offer after a verified inventory capture on that document', () => {
    const offered = { kind: 'form_data', step: { do: 'read', page: page.page, ref: 'e1', data_format: 'form_data' } };
    const elsewhere = { ...offered, step: { ...offered.step, page: '8:DOC2' } };
    const opening = call();
    const prior = { ...opening, result: { ...(opening.result as Record<string, unknown>),
      browser_guidance: { options: [offered, elsewhere] } } };
    const current = (complete: boolean): ChatPriorToolCall => ({
      ...call({}, 3), tool_name: 'recued-core/act-on-web-page',
      args: { page: page.page, steps: [{ do: 'read', ref: 'e1', data_format: 'form_data' }] },
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: {
        tabs: [{ page: page.page, reads: [{ step: 1, data_format: 'form_data', complete: false,
          entries: [{ name: 'nickname', value: '' }],
          form_controls: { complete, items: [{ name: 'nickname', type: 'text', disabled: false }] } }] }],
      } }] } },
    });
    const packet = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      content: { chat_tail: [], user_message: 'Inspect the form.' }, available_tools: [], prior_tool_calls: calls,
    }).body).prior_tool_calls;
    const capture = current(true), sent = packet([prior, capture]);
    expect(sent[0].result.browser_guidance).toMatchObject({ options: [elsewhere], form_reads_returned_by: [2] });
    expect(sent[1].result.output.render[0].data.tabs[0].reads[0]).toMatchObject({ complete: false, entries: [{ name: 'nickname', value: '' }] });
    expect(packet([prior, current(false)])[0].result.browser_guidance.options).toEqual([offered, elsewhere]);
    expect(prior.result.browser_guidance.options).toHaveLength(2);
  });
});

describe('identical browser reads in model context', () => {
  it('reopens the observed address after refusing a native selection on a retired document', () => {
    const url = 'https://example.org/products';
    const first = 'bridge:A:9:PRODUCTS', nextPage = 'bridge:A:9:DETAIL', refreshed = 'bridge:A:10:PRODUCTS';
    const tool = 'recued-core/act-on-web-page';
    const view = (page: string, url: string, html: string) => ({
      page, url, outline: '# Product', read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
        loading: false, complete: true, truncated: false, settled: true },
      interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url }),
      control_evidence: browserControlEvidence(html, { whole: true, truncated: false }),
    });
    const choice = (ref: string, options: string) =>
      '<select aria-label="Edition" ref="' + ref + '">' + options + '</select>';
    const open = (options: string) => call(view(first, url, choice('e2', options)));
    const visited = url + '/comparison';
    const movement = { ...call({}, 2), tool_name: tool, args: { page: first, steps: [{ do: 'go', address: visited }] },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: true, errors: [],
        output: { render: [{ type: 'json', data: { post_action: { after_step: 1, action_status: 'acknowledged',
          check_status: 'not_requested', application_outcome: 'unverified', before_page: first, current_page: nextPage,
          transition: 'new_document', view_status: 'fresh', view: view(nextPage, visited, '<main>Comparison</main>') } } }] } }) };
    const refused = (value: string, submit = false) => ({
      ...call({}, 3), tool_name: tool, args: { page: first,
        steps: [{ do: 'type', ref: 'e2', value, ...(submit ? { submit } : {}) }, { do: 'read', form: 'outline' }] },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', errors: [{
        code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details: {
          batch_progress: { total_steps: 2, failed_step: 1, completed_steps: [], page_state: 'unknown',
            effects: [{ step: 1, attempted: 1, acknowledged: 0 }] },
          post_action: { after_step: 1, action_status: 'refused', check_status: 'not_requested',
            application_outcome: 'unverified', before_page: first, transition: 'unknown', view_status: 'unavailable',
            reason: 'document_unavailable', target: { source: 'kept_read', ref: 'e2', tag: 'select' } },
        },
      }], success: false }),
    });
    const options = '<option value="standard">Standard</option><option value="plus" selected>Plus</option>';
    const history = [open(options), movement, refused('standard')];
    const reopen = { tool, args: { bridge_id: 'A', steps: [{ do: 'read', url, form: 'outline' }] } };
    expect(checkedRetiredBrowserFillRead(history)).toEqual(reopen);
    expect(checkedRetiredBrowserFillRead([open(options), movement, refused('Standard')])).toEqual(reopen);
    expect(checkedRetiredBrowserFillRead([open(options), movement, refused('unobserved')])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([open(options), movement, refused('standard', true)])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([open(options.replace('value="standard"', 'value="standard" disabled')), movement, refused('standard')])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([open(options + '<option value="standard">Another standard</option>'), movement, refused('standard')])).toBeUndefined();

    const current = { ...call({}, 4), tool_name: tool, args: reopen.args,
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', errors: [], success: true,
        output: { render: [{ type: 'json', data: view(refreshed, url,
          choice('e8', options.replace(' selected', '').replace('value="standard"', 'value="standard" selected'))) }] } }) };
    const visible = JSON.parse(composeChatMainTurnPromptParts({
      content: { chat_tail: [], user_message: 'Inspect the standard edition.' }, available_tools: [{ recipe_slug: tool }],
      prior_tool_calls: [...history, current],
    }).body);
    expect(visible.browser_recovery).toMatchObject({ state: 'retired_fill_reopened', page: refreshed,
      note: expect.stringContaining('requested option is already selected') });
    expect(visible.browser_recovery.fill_call).toBeUndefined();
  });

  it('recovers the observed report address after two document changes and keeps the live tab view', () => {
    const first = 'bridge:A:9:REPORT', middle = 'bridge:A:9:FIRST', last = 'bridge:A:9:SECOND';
    const replacement = 'bridge:A:10:NEW', draft = 'data:00000000-0000-0000-0000-000000000017';
    const url = 'https://example.org/report?edition=1';
    const tool = 'recued-core/act-on-web-page';
    const view = (page: string, url: string, html: string) => ({
      page, url, outline: '# Current page',
      read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
        loading: false, complete: true, truncated: false, settled: true },
      interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url }),
    });
    const oldField = '<label for="report">Report JSON</label><textarea id="report" ref="e2"></textarea>';
    const source = view(first, url, oldField);
    const move = (from: string, to: string, url: string): ChatPriorToolCall => ({
      ...call({}, 3), tool_name: tool, args: { page: from, steps: [{ do: 'go', address: url }] },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: true, errors: [],
        output: { render: [{ type: 'json', data: { post_action: { after_step: 1, action_status: 'acknowledged',
          check_status: 'not_requested', application_outcome: 'unverified', before_page: from, current_page: to,
          transition: 'new_document', view_status: 'fresh', view: view(to, url, '<main>Rates</main>') } } }] } }),
    });
    const moved = [call(source), move(first, middle, 'https://example.org/first'), move(middle, last, 'https://example.org/second')];
    const refusal = (reason: string, ref = 'e2'): ChatPriorToolCall => ({
      ...call({}, 5), tool_name: tool, args: { page: first, steps: [
        { do: 'data', pipeline: [{ transform: 'json_stringify', input: { receipts: ['A'] } }] },
        { do: 'type', ref, value_from: 'data:latest' }, { do: 'click', ref: 'e3' },
      ] },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: false, errors: [{
        code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' },
        details: { batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1], page_state: 'unknown',
          effects: [{ step: 2, attempted: 1, acknowledged: 0 }] },
          completed_data: [{ step: 1, from: 'data', data_ref: draft, kind: 'string',
            fields: [], fields_complete: true, source_complete: true, value_omitted: false, value: '{"receipts":["A"]}' }],
          post_action: { after_step: 2, action_status: 'refused', check_status: 'not_requested', application_outcome: 'unverified',
            before_page: first, transition: 'unknown', view_status: 'unavailable', reason,
            target: { source: 'kept_read', ref, tag: 'textarea' } } },
      }] }),
    });
    const stale = refusal('document_unavailable');
    const calls = [...moved, stale];
    const next = { tool, args: { bridge_id: 'A', steps: [{ do: 'read', url, form: 'outline' }] } };
    expect(checkedRetiredBrowserFillRead(calls)).toEqual(next);
    const packetFor = (prior: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: 'Build the report.' }, prior_tool_calls: prior,
      deduplicate_browser_reads: true, native_browser_page_key: 'retired-fill',
    }).body);
    const packet = packetFor(calls);
    expect(packet.browser_recovery).toMatchObject({ state: 'retired_fill_read_available', failed_step: 2, next_call: next });
    expect(packet.browser_context.pages.map((item: { document_handle?: string; page: string }) =>
      item.document_handle ?? item.page)).toEqual([last]);
    const { interaction_targets: _omitted, ...slim } = source;
    expect(checkedRetiredBrowserFillRead([moved[0]!, call(slim), ...moved.slice(1), stale])).toEqual(next);
    const empty = view(first, url, '<main>The report form has been removed.</main>');
    expect(checkedRetiredBrowserFillRead([moved[0]!, call(empty), ...moved.slice(1), stale])).toBeUndefined();
    const fetched = (html: string): ChatPriorToolCall => ({
      ...call({}, 6), tool_name: tool, args: next.args,
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: true, errors: [],
        output: { render: [{ type: 'json', data: view(replacement, url, html) }] } }),
    });
    const newField = '<label for="new">Report JSON</label><textarea id="new" ref="e8"></textarea>';
    expect(packetFor([...calls, fetched(newField)]).browser_recovery).toMatchObject({
      state: 'retired_fill_reopened', page: replacement, fill_call: { tool, args: { page: replacement,
        steps: [{ do: 'type', ref: 'e8', value_from: draft }] } },
    });
    const duplicate = '<label for="other">Report JSON</label><textarea id="other" ref="e9"></textarea>';
    const ambiguous = packetFor([...calls, fetched(newField + duplicate)]).browser_recovery;
    expect(ambiguous.state).toBe('retired_fill_reopened');
    expect(ambiguous.fill_call).toBeUndefined();
    const earlierDuplicate = call(view(first, url, oldField + duplicate));
    const ambiguousSource = packetFor([earlierDuplicate, ...calls.slice(1), fetched(newField)]).browser_recovery;
    expect(ambiguousSource.state).toBe('retired_fill_reopened');
    expect(ambiguousSource.fill_call).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, refusal('read_failed')])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, refusal('document_unavailable', 'e8')])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved.slice(1), call(view('bridge:B:9:REPORT', url, '<textarea ref="e2"></textarea>')), stale]))
      .toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, move(last, first, url), stale])).toBeUndefined();

    const blocked = (requested = url, ref = 'e2', field?: Record<string, unknown>): ChatPriorToolCall => ({
      ...call({}, 5), tool_name: tool, args: { page: requested, steps: [
        { do: 'data', as: 'draft', pipeline: [{ transform: 'json_stringify', input: { receipts: ['A'] } }] },
        { do: 'type', ref, ...(field ?? { value_from: '$draft' }) }, { do: 'click', ref: 'e3' },
      ] },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: false, errors: [{
        code: 'DOM_SELECTOR_MISSING', source: { ingredient_slug: 'dom-act' },
        details: {
          batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [], page_state: 'ready', current_page: last },
          binding_mismatch: { kind: 'document_binding_mismatch', source: 'host_navigation_lineage', executed: false,
            requested_page: requested, page: last, url: 'https://example.org/second', refs_scope: 'document', ref_step: 2 },
        },
      }] }),
    });
    const stoppedBeforeData = [...moved, blocked()];
    expect(checkedRetiredBrowserFillRead(stoppedBeforeData)).toEqual(next);
    expect(packetFor(stoppedBeforeData).browser_recovery).toMatchObject({ state: 'retired_fill_read_available', failed_step: 2, next_call: next });
    const reopened = packetFor([...stoppedBeforeData, fetched(newField)]).browser_recovery;
    expect(reopened).toMatchObject({ state: 'retired_fill_reopened', page: replacement });
    expect(reopened.note).toContain('The rejected batch did not run.');
    expect(reopened.fill_call).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, blocked(url, 'e2', { value: 'example' })])).toEqual(next);
    expect(checkedRetiredBrowserFillRead([...moved, blocked(url.replace('edition=1', 'edition=2'))])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, blocked(url, 'e9')])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...moved, blocked(url, 'e2', { value_from: '$draft', page: last })])).toBeUndefined();
  });

  it('reopens a uniquely observed form after its ref was used on the live successor document', () => {
    const first = 'bridge:A:9:REPORT', middle = 'bridge:A:9:FIRST', last = 'bridge:A:9:SECOND';
    const replacement = 'bridge:A:10:NEW', draft = 'data:00000000-0000-0000-0000-000000000017';
    const url = 'https://example.org/report?edition=1', currentUrl = 'https://example.org/second';
    const tool = 'recued-core/act-on-web-page';
    const schema = { json_named_arrays: [{ key: 'receipts', columns: ['Code', 'Count'] }], json_rows_in_column_order: true };
    const view = (page: string, url: string, html: string, complete = true) => {
      const targets = browserInteractionTargets(html, { whole: complete, truncated: !complete, url });
      return { page, url, outline: '# Current page',
        read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
          loading: false, complete, truncated: !complete, settled: true },
        interaction_targets: targets && { ...targets, items: targets.items.map(item => item.tag === 'textarea' ? { ...item, ...schema } : item) },
      };
    };
    const oldField = '<label for="report">Report JSON</label><textarea id="report" ref="e2"></textarea>';
    const currentHtml = '<main>Rates</main>';
    const act = (args: object, result: object): ChatPriorToolCall => ({
      ...call({}, 2), tool_name: tool, args, result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', ...result }),
    });
    const moved = (from: string, to: string, snapshot: ReturnType<typeof view>) => act(
      { page: from, steps: [{ do: 'go', address: snapshot.url }] },
      { success: true, errors: [], output: { render: [{ type: 'json', data: { post_action: { after_step: 1,
        action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified',
        before_page: from, current_page: to, transition: 'new_document', view_status: 'fresh', view: snapshot,
      } } }] } });
    const original = call(view(first, url, oldField));
    const ratePage = view(middle, 'https://example.org/first', currentHtml);
    const live = view(last, currentUrl, currentHtml);
    const history = [original, moved(first, middle, ratePage), moved(middle, last, live)];
    const failed = (snapshot = live, value = { receipts: [['A', '1']] }, acknowledged = 0) => act(
      { page: last, steps: [{ do: 'data', pipeline: [{ transform: 'json_stringify', input: value }] },
        { do: 'type', ref: 'e2', value_from: 'data:latest' }, { do: 'click', ref: 'e3' }] },
      { success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' },
        details: { batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1], current_page: last, page_state: 'ready',
          effects: [{ step: 2, attempted: 1, acknowledged }] },
        completed_data: [{ step: 1, from: 'data', data_ref: draft, kind: 'string', fields: [], fields_complete: true,
          source_complete: true, value_omitted: false, value: JSON.stringify(value) }],
        post_action: { after_step: 2, action_status: 'refused', check_status: 'not_requested', application_outcome: 'unverified',
          before_page: last, current_page: last, transition: 'same_document', view_status: 'fresh', view: snapshot },
      } }] });
    const calls = [...history, failed()];
    const next = { tool, args: { bridge_id: 'A', steps: [{ do: 'read', url, form: 'outline' }] } };
    expect(checkedRetiredBrowserFillRead(calls)).toEqual(next);
    const packetFor = (prior: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: 'Build the report.' },
      prior_tool_calls: prior, deduplicate_browser_reads: true, native_browser_page_key: 'successor-fill',
    }).body);
    expect(packetFor(calls).browser_recovery).toMatchObject({ state: 'retired_fill_read_available', next_call: next });
    const returned = act(next.args, { success: true, errors: [], output: { render: [{ type: 'json',
      data: view(replacement, url, oldField.replace('e2', 'e8')) }] } });
    expect(packetFor([...calls, returned]).browser_recovery).toMatchObject({ state: 'retired_fill_reopened', page: replacement,
      fill_call: { tool, args: { page: replacement, steps: [{ do: 'type', ref: 'e8', value_from: draft }] } } });
    const malformed = packetFor([...history, failed(live, { receipts: [['A']] }), returned]).browser_recovery;
    expect(malformed.state).toBe('retired_fill_reopened');
    expect(malformed.fill_call).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...history, failed(view(last, currentUrl, currentHtml, false))])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...history, failed(view(last, currentUrl, '<button ref="e2">Other</button>'))])).toBeUndefined();
    expect(checkedRetiredBrowserFillRead([...history, failed(live, { receipts: [['A', '1']] }, 1)])).toBeUndefined();
    const duplicate = moved(first, middle, view(middle, ratePage.url, oldField));
    expect(checkedRetiredBrowserFillRead([original, duplicate, history[2]!, failed()])).toBeUndefined();
    const foreign = call(view('bridge:B:9:REPORT', url, oldField));
    expect(checkedRetiredBrowserFillRead([foreign, ...history.slice(1), failed()])).toBeUndefined();
  });

  it('recovers a pending link read in the starting document after a grouped read switches tabs', () => {
    const tool = 'recued-core/act-on-web-page';
    const page = 'bridge:A:7:INDEX', otherPage = 'bridge:A:9:DETAIL';
    const url = 'https://example.org/permits', otherUrl = url + '/detail';
    const read_state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, complete: true, truncated: false, settled: true };
    const source = (html: string) => call({ page, url, outline: '# Permits', read_state,
      interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url }) });
    const link = '<main><a ref="e1" href="/permits/2">Next page</a></main>';
    const group = { do: 'read', urls: [url + '/another', otherUrl] };
    const click = { do: 'click', text: 'Next page' };
    const table = { do: 'table', selector: '#fees' };
    const failed = (steps: unknown[], acknowledged = 2): ChatPriorToolCall => ({
      ...call({}, 3), tool_name: tool, args: { page, steps },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', success: false, errors: [{
        code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details: {
          batch_progress: { total_steps: steps.length, failed_step: 2, completed_steps: [1],
            effects: [{ step: 1, attempted: 2, acknowledged }], page_state: 'unknown', current_page: otherPage },
          completed_reads: [{ step: 1, form: 'outline', content: '# Detail',
            observation: { state: 'snapshot', page: otherPage, url: otherUrl, loading: false, source_truncated: false } }],
          control_lookup: { source: 'page_read', scope: 'interaction', page: otherPage, url: otherUrl,
            complete: true, total: 0, controls: [] },
        },
      }] }),
    });
    const plan = [group, click, { do: 'wait', seconds: 2 }, table];
    const recovery = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      content: { chat_tail: [], user_message: 'Compare permit fees across pages.' },
      available_tools: [{ recipe_slug: tool }], prior_tool_calls, deduplicate_browser_reads: true,
    }).body).browser_recovery;
    expect(recovery([source(link), failed(plan)])).toMatchObject({
      state: 'linked_read_available', failed_step: 2,
      next_call: { tool, args: { bridge_id: 'A', steps: [{ ...table, url: url + '/2' }] } },
    });
    expect(recovery([source(link + '<a ref="e2" href="/permits/3">Next page</a>'), failed(plan)])).toBeUndefined();
    expect(recovery([source(link), source('<main>The listing has changed</main>'), failed(plan)])).toBeUndefined();
    expect(recovery([source(link), failed(plan, 1)])).toBeUndefined();
    expect(recovery([source(link), failed([group, { ...click, page: otherPage }, table])])).toBeUndefined();
    expect(recovery([source(link), failed([group, click, { do: 'click', selector: '#reserve' }])])).toBeUndefined();
    const nextPage = link.replace('<a ', '<a rel="next" ');
    const namedTable = { ...table, as: 'listing' };
    const follow = { do: 'read', urls_from: '$listing', url_field: 'Name', as: 'details' };
    const pageChange = { ...click, success_when: { page_changes: true } };
    const remainingReads = [group, pageChange, namedTable, follow];
    expect(recovery([source(nextPage), failed(remainingReads)])).toMatchObject({
      state: 'linked_read_available', failed_step: 2,
      next_call: { tool, args: { bridge_id: 'A', steps: [{ ...namedTable, url: url + '/2' }, follow] } },
    });
    expect(recovery([source(link), failed(remainingReads)])).toBeUndefined();
    expect(recovery([source(nextPage), failed([group, { ...click, success_when: { shows: '#fees' } }, namedTable, follow])])).toBeUndefined();
    expect(recovery([source(nextPage), failed([...remainingReads, { do: 'click', text: 'Reserve' }])])).toBeUndefined();
  });

  it('offers an address read when a confirmed navigation retired the document that held a refused action’s evidence', () => {
    const first = 'bridge:A:7:SOURCE', second = 'bridge:A:7:DESTINATION';
    const url = 'https://example.org/source';
    const destination = 'https://reference.example.net/two?area=west%2Fcoast&sort=recent#results';
    const html = '<main><a ref="e1" href="/one">One</a><a ref="e2" href="'
      + destination.replace('&', '&amp;') + '">Two</a><table></table></main>';
    const read_state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, complete: true, truncated: false, settled: true };
    const interactions = (contents: string) => browserInteractionTargets(contents, { whole: true, truncated: false, url });
    const source = { page: first, url, outline: '# Source', read_state, interaction_targets: interactions(html),
      extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }) };
    const current = { page: second, url: 'https://example.org/one', outline: '# One', read_state,
      interaction_targets: interactions('<main>One</main>') };
    const tool = 'recued-core/act-on-web-page';
    const act = (page: string, steps: unknown[], result: Record<string, unknown>): ChatPriorToolCall => ({
      ...call({}, 3), tool_name: tool, args: { page, steps },
      result: projectRunResultForAgent({ recipe_id: 'act-on-web-page', errors: [], ...result }),
    });
    const post = { after_step: 1, action_status: 'acknowledged', check_status: 'not_requested',
      application_outcome: 'unverified', before_page: first, current_page: second, transition: 'new_document',
      view_status: 'fresh', view: current };
    const moved = act(first, [{ do: 'click', ref: 'e1' }], { success: true,
      output: { render: [{ type: 'json', data: { done: 1, of: 1, post_action: post } }] } });
    const refuse = (target: string, step: unknown, gone = false, pending: unknown[] = []) => act(target, [step, ...pending], { success: false, errors: [{
      code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details: {
        batch_progress: { total_steps: 1 + pending.length, failed_step: 1, completed_steps: [],
          effects: gone ? [] : [{ step: 1, attempted: 1, acknowledged: 0 }], page_state: gone ? 'unknown' : 'ready',
          ...(!gone ? { current_page: second } : {}) },
        ...(!gone ? { post_action: { ...post, action_status: 'refused', before_page: second, transition: 'same_document' } } : {}),
      },
    }] });
    const failedClick = refuse(second, { do: 'click', ref: 'e2' });
    const packet = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: 'Read both destinations.' },
      prior_tool_calls: calls, deduplicate_browser_reads: true, native_browser_page_key: 'stale-document-test',
    }).body);
    const recovery = (calls: ChatPriorToolCall[]) => packet(calls).prior_tool_calls.at(-1).result.browser_attention?.document_recovery;
    expect(recovery([call(source), moved, failedClick])).toMatchObject({ kind: 'earlier_control', earlier_url: url,
      current_page: second, next_call: { tool, args: { steps: [{ do: 'read', url, form: 'outline' }] } } });
    const failedTable = refuse(first, { do: 'table' }, true);
    expect(recovery([call(source), moved, failedTable])).toMatchObject({ kind: 'retired_table', earlier_url: url,
      next_call: { tool, args: { steps: [{ do: 'table', url }] } } });
    expect(recovery([call({ ...source, page: 'bridge:B:7:SOURCE' }), moved, failedClick])).toBeUndefined();
    expect(recovery([call(source), failedClick])).toBeUndefined();
    expect(recovery([call(source), moved, refuse(second, { do: 'click', ref: 'e9' })])).toBeUndefined();
    expect(recovery([call(source), moved, refuse(first, { do: 'table', selector: '#old' }, true)])).toBeUndefined();
    expect(recovery([call(source), moved, failedClick, call(current)])).toBeUndefined();
    const retired = (reason: 'document_unavailable' | 'read_failed', ref = 'e2', pending: unknown[] = []) =>
      act(first, [{ do: 'click', ref }, ...pending], {
      success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details: {
        batch_progress: { total_steps: 1 + pending.length, failed_step: 1, completed_steps: [],
          effects: [{ step: 1, attempted: 1, acknowledged: 0 }], page_state: 'unknown' },
        post_action: { after_step: 1, action_status: 'refused', check_status: 'not_requested', application_outcome: 'unverified',
          before_page: first, transition: 'unknown', view_status: 'unavailable', reason,
          target: { source: 'kept_read', ref, tag: 'a' } },
      } }],
    });
    const parts = [call(source), moved, retired('document_unavailable')];
    expect(recovery(parts)).toMatchObject({ kind: 'retired_control', current_page: second,
      next_call: { tool, args: { steps: [{ do: 'read', url, form: 'outline' }] } } });
    expect(packet(parts).browser_context.pages.map((entry: { document_handle?: string; page: string }) =>
      entry.document_handle ?? entry.page)).toEqual([second]);
    expect(recovery([call(source), moved, retired('read_failed')])).toBeUndefined();
    expect(packet([call(source), moved, retired('read_failed')]).browser_context?.pages ?? []).toEqual([]);
    expect(recovery([call(source), moved, retired('document_unavailable', 'e9')])).toBeUndefined();
    expect(recovery([call(source), retired('document_unavailable')])).toBeUndefined();

    const read = { do: 'read', form: 'text' };
    const pending = [{ do: 'wait', seconds: 2 }, read];
    const failedRead = refuse(second, { do: 'click', ref: 'e2' }, false, pending);
    const offer = { tool, args: { steps: [{ ...read, url: destination }] } };
    const third = 'bridge:A:7:AFTER-FORM';
    const movedAgain = act(second, [{ do: 'click', ref: 'e1' }], { success: true,
      output: { render: [{ type: 'json', data: { done: 1, of: 1, post_action: { ...post,
        before_page: second, current_page: third, view: { ...current, page: third, url: 'https://example.org/results' },
      } } }] } });
    const retiredRead = retired('document_unavailable', 'e2', pending);
    const multiHop = [call(source), moved, movedAgain, retiredRead];
    expect(packet(multiHop).browser_recovery).toMatchObject({ state: 'linked_read_available', next_call: offer });
    expect(recovery(multiHop)).toMatchObject({ kind: 'linked_destination', current_page: third, next_call: offer });
    expect(recovery([call(source), movedAgain, retiredRead])).toBeUndefined();
    const sent = packet([call(source), moved, failedRead]);
    expect(sent.browser_recovery).toMatchObject({ state: 'linked_read_available', next_call: offer });
    expect(sent.prior_tool_calls.at(-1).result.browser_attention.document_recovery).toMatchObject({
      kind: 'linked_destination', current_page: second, next_call: offer,
    });
    expect(recovery([call(source), moved, refuse(second, { do: 'click', ref: 'e2', success_when: { shows: '#two' } },
      false, pending)])).toMatchObject({ kind: 'earlier_control' });
    const table = { do: 'table', selector: '#stats' };
    const failedTableRead = refuse(second, { do: 'click', ref: 'e2' }, false, [{ do: 'wait', seconds: 2 }, table]);
    expect(packet([call(source), moved, failedTableRead]).browser_recovery).toMatchObject({
      state: 'linked_read_available', next_call: { tool, args: { steps: [{ ...table, url: destination }] } },
    });
    for (const bound of [{ ref: 'e1' }, { selector: '#stats', choices: [{ selector: '#option' }] }]) {
      expect(recovery([call(source), moved, refuse(second, { do: 'click', ref: 'e2' }, false, [{ do: 'table', ...bound }])]))
        .toMatchObject({ kind: 'earlier_control' });
    }

    const missingName = (lookup: Record<string, unknown>) => act(second, [{ do: 'click', text: 'Two' }, ...pending], {
      success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details: {
        batch_progress: { total_steps: 3, failed_step: 1, completed_steps: [], effects: [], page_state: 'unknown', current_page: second },
        control_lookup: { source: 'page_read', scope: 'interaction', page: second, url: current.url, complete: true,
          total: 0, controls: [], ...lookup },
      } }],
    });
    expect(recovery([call(source), moved, missingName({})])).toMatchObject({ kind: 'linked_destination', next_call: offer });
    expect(recovery([call(source), moved, missingName({ complete: false })])).toBeUndefined();
    const twoLabels = { ...source, interaction_targets: interactions(html + '<main><a ref="e3" href="/another">Two</a></main>') };
    expect(recovery([call(twoLabels), moved, missingName({})])).toBeUndefined();

    const wrongAddress = (steps: unknown[], requested = url) => act(requested, steps, {
      success: false, errors: [{ code: 'DOM_SELECTOR_MISSING', source: { ingredient_slug: 'dom-act' }, details: {
        batch_progress: { total_steps: steps.length, failed_step: 1, completed_steps: [], effects: [],
          page_state: 'ready', current_page: second },
        binding_mismatch: { kind: 'document_binding_mismatch', source: 'host_navigation_lineage', executed: false,
          requested_page: requested, page: second, url: current.url, refs_scope: 'document', ref_step: 1 },
      } }],
    });
    const blockedLink = { do: 'click', ref: 'e2' };
    const linkedRead = { tool, args: { bridge_id: 'A', steps: [{ ...read, url: destination }] } };
    expect(packet([call(source), moved, wrongAddress([blockedLink, ...pending])]).browser_recovery)
      .toMatchObject({ state: 'linked_read_available', next_call: linkedRead });
    const slim = { ...source, outline: '# Slim current view', interaction_targets: undefined };
    expect(packet([call(source), call(slim), moved, wrongAddress([blockedLink, ...pending])]).browser_recovery)
      .toMatchObject({ state: 'linked_read_available', next_call: linkedRead });
    const replaced = { ...slim, interaction_targets: interactions('<main>No link here</main>') };
    expect(recovery([call(source), call(replaced), moved, wrongAddress([blockedLink, ...pending])])).toBeUndefined();
    expect(recovery([call(source), moved, wrongAddress([blockedLink, ...pending], url + 'another')])).toBeUndefined();
    expect(recovery([call(source), moved, wrongAddress([blockedLink, ...pending, { do: 'click', selector: 'button' }])])).toBeUndefined();
    expect(recovery([call({ ...source, interaction_targets: { ...source.interaction_targets, items_complete: false } }),
      moved, wrongAddress([blockedLink, ...pending])])).toBeUndefined();
  });

  it('separates historical controls from retained data within a read/write/read batch and across browser profiles', () => {
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false };
    const sectionLinks = (page: string) => ({ tool: 'recued-core/act-on-web-page', args: { page, steps: [{ do: 'read', find: '#id' }] } });
    const old = call({ ...page, page: 'bridge:A:7:LOGIN', read_state: state, data_ref: 'pinned-earlier-data',
      section_read_links: sectionLinks('bridge:A:7:LOGIN') });
    const other = call({ ...page, page: 'bridge:B:7:LOGIN', read_state: state, section_read_links: sectionLinks('bridge:B:7:LOGIN') }, 3);
    const batch = { ...call({}, 5), tool_name: 'recued-core/act-on-web-page',
      args: { page: 'bridge:A:7:LOGIN', steps: [{ do: 'read' }, { do: 'click', selector: 'button' }, { do: 'read' }] },
      result: { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: {
        page: 'bridge:A:7:LOGIN', url: page.url, tabs: [{ page: 'bridge:A:7:LOGIN', url: page.url, reads: [
          { step: 1, outline: 'Login controls', read_state: state }, { step: 3, outline: 'Updated controls', read_state: state },
        ] }],
      } }] } } };
    const projected = projectBrowserObservationOrder([old, other, batch]) as any;
    expect(projected[0].result.output.render[0].data.read_state.context.current_for_controls).toBe(false);
    expect(projected[0].result.output.render[0].data.data_ref).toBe('pinned-earlier-data');
    expect(projected[0].result.output.render[0].data).not.toHaveProperty('section_read_links');
    expect(projected[1].result.output.render[0].data.read_state.context.current_for_controls).toBe(true);
    expect(projected[1].result.output.render[0].data.section_read_links).toEqual(sectionLinks('bridge:B:7:LOGIN'));
    const reads = projected[2].result.output.render[0].data.tabs[0].reads;
    expect(reads[0].read_state.context.current_for_controls).toBe(false);
    expect(reads[1].read_state.context.current_for_controls).toBe(true);
    expect(reads[0].read_state.complete).toBe(true);
    const proposal = { ...batch, result: { ...batch.result, success: false, errors: [] } };
    expect((projectBrowserObservationOrder([old, proposal])[0]!.result as any).output.render[0].data.read_state.context.current_for_controls).toBe(true);
  });

  it('retires an opening document after read-only pagination and retains the collected data', () => {
    const first = 'bridge:A:7:LIST1', second = 'bridge:A:7:LIST2', other = 'bridge:B:7:LIST1';
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false };
    const opening = call({ ...page, page: first, read_state: state });
    const unrelated = call({ ...page, page: other, read_state: state }, 3);
    const args = { page: first, steps: [{ do: 'collect', items: '.card', fields: { title: '.title' },
      next: { text: 'Next' }, max_pages: 2 }, { do: 'data', pipeline: [{ transform: 'count' }] }] };
    const dataRef = 'data:7664a948-ec66-4ea6-972d-39009d286722';
    for (const destination of [first, second]) {
      const moved = destination !== first;
      const pages = [{ page: first, url: page.url, items: 2 }, ...(moved ? [{ page: second, url: page.url + '?page=2', items: 1 }] : [])];
      const batch: ChatPriorToolCall = { ...call({}, 5), tool_name: 'recued-core/act-on-web-page', args,
        result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: {
          page: destination, tabs: [{ page: destination, reads: [
            { step: 1, collection: { pages, data_ref: dataRef, records_omitted: true } },
            { step: 2, data: { value: moved ? 3 : 2 } },
          ] }],
        } }] } } };
      const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [],
        content: { chat_tail: [], user_message: 'Count the matching cards.' },
        prior_tool_calls: [opening, unrelated, batch], native_browser_page_key: 'collector-regression-test' }).body);
      expect(packet.prior_tool_calls[0].result.output.render[0].data.read_state.context).toMatchObject({
        current_for_controls: !moved, ...(moved ? { invalidated_by_call: 3 } : {}),
      });
      expect(packet.browser_context.pages.map((entry: { page: string; document_handle?: string }) => entry.document_handle ?? entry.page))
        .toEqual(moved ? [other] : [other, first]);
      expect(packet.prior_tool_calls[2].result.output.render[0].data.tabs[0].reads).toMatchObject([
        { step: 1, collection: { data_ref: dataRef } }, { step: 2, data: { value: moved ? 3 : 2 } },
      ]);
    }
  });

  it('marks only matching page, address and read scopes as superseded in the actual native packet', async () => {
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: true, complete: false, truncated: false };
    const old = call({ ...page, loading: true, complete: false, read_state: state });
    const narrow = call({ ...page, complete: true, read_state: { ...state, scope: { kind: 'element', form: 'outline', ref: 'e1' }, loading: false, complete: true } }, 3);
    const fresh = call({ ...page, loading: false, complete: true, read_state: { ...state, loading: false, complete: true } }, 5);
    const input = [old, narrow, fresh], before = JSON.stringify(input);
    const packets: string[] = [];
    await runChatTurn({ session_id: 's', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
      available_tools: [], content: { chat_tail: [], user_message: 'Use the latest matching page observation.' },
      correction_context: [], model_layer: 'byok', held_results: input }, {
      registry: { list: () => [], listByTier: () => [], getByName: () => undefined, dispatch: async () => ({ ok: true, result: null }),
        subscribeRefresh: () => () => undefined } as never,
      dispatchTool: async () => { throw Error('No tool required'); }, executeAiCall: async (_manifest, args) => {
        packets.push(String(args['llm.prompt'])); return { body: { response: 'Current content', events: [], tool_calls: [] } };
      }, emit: () => undefined, now: () => 1000,
    });
    const sent = JSON.parse(packets.find(p => p.includes('prior_tool_calls'))!).prior_tool_calls;
    const states = sent.map((c: { result: unknown }) => JSON.parse(JSON.stringify(c.result)).output.render[0].data.read_state);
    expect(states[0].context).toMatchObject({ latest_for_same_scope: false, superseded_by: states[2].context.observation_id });
    expect(states[1].context.latest_for_same_scope).toBe(true);
    expect(states[2].context.latest_for_same_scope).toBe(true);
    expect(states.map((s: { loading: unknown }) => s.loading)).toEqual([true, false, false]);
    expect(JSON.stringify(input)).toBe(before);
    const others = [old, call({ ...page, page: '8:DOC1', read_state: state }, 7), call({ ...page, url: 'https://example.org/other', read_state: state }, 9),
      call({ ...page, read_state: { ...state, scope: { kind: 'page_part', form: 'outline', from: 50 } } }, 11)];
    const distinct = projectBrowserObservationOrder(others);
    expect(JSON.stringify(distinct)).not.toContain('superseded_by');
    const stable = { ...page, loading: false, complete: true, read_state: { ...state, loading: false, complete: true } };
    const deduped = projectBrowserReadContext([call(stable), call(stable, 3)]);
    expect(deduped.stats.reads_elided).toBe(1);
    expect(JSON.stringify(projectBrowserObservationOrder(deduped.calls))).toContain('duplicate_read');
  });

  it('the native main-turn boundary honors both A/B settings', async () => {
    const calls = [call(), call(page, 3)];
    for (const enabled of [false, true]) {
      vi.stubEnv('RECUED_BROWSER_READ_DEDUP', enabled ? '1' : '0');
      const packets: string[] = [];
      try {
        await runChatTurn({ session_id: 's', turn_id: 't', picker_target: 'self', dispatch_peer_name: null,
          available_tools: [], content: { chat_tail: [], user_message: 'State the literal article title.' },
          correction_context: [], model_layer: 'byok', held_results: calls }, {
          registry: { list: () => [], listByTier: () => [], getByName: () => undefined,
            dispatch: async () => ({ ok: true, result: null }), subscribeRefresh: () => () => undefined } as never,
          dispatchTool: async () => { throw new Error('The supplied observations already answer this fixture'); },
          executeAiCall: async (_manifest, input) => {
            packets.push(String(input['llm.prompt']));
            return { body: { response: '.name Grandfathered', events: [], tool_calls: [] } };
          }, emit: () => undefined, now: () => 1000,
        });
        const packet = packets.find(body => body.includes('prior_tool_calls'))!;
        expect(packet).toBeDefined();
        expect(packet.includes('duplicate_read')).toBe(enabled);
        const sent = JSON.parse(packet).prior_tool_calls;
        expect(sent.at(-1).result.output.render[0].data.field_evidence.items[0].fields.text.value).toBe('.name Grandfathered');
        expect(JSON.stringify(calls[0]!.result)).not.toContain('duplicate_read');
      } finally { vi.unstubAllEnvs(); }
    }
  });

  it('retains the latest full snapshot, pointing older copies straight at it without changing stored calls', () => {
    const calls = [call(page, 1), call(page, 3), call(page, 5)];
    const before = JSON.stringify(calls);
    const projected = projectBrowserReadContext(calls);
    expect(projected.stats).toMatchObject({ reads_considered: 3, reads_elided: 2, snapshot_copies_elided: 4 });
    expect(projected.stats.chars_saved).toBeGreaterThan(4000);
    expect(projected.calls[2]).toBe(calls[2]);
    for (const older of projected.calls.slice(0, 2)) {
      expect(older.started_at).toBe(calls[projected.calls.indexOf(older)]!.started_at);
      expect(older.result).toMatchObject({ run_id: expect.any(String), steps: [{ step_id: 'inspect', status: 'completed',
        output: { page: page.page, duplicate_read: { prior_tool_call: 3, snapshot_sha256: expect.stringMatching(/^[a-f0-9]{64}$/) } } }] });
      expect(JSON.stringify(older.result)).not.toContain('Article detail');
    }
    expect(JSON.stringify(calls)).toBe(before);
    expect(JSON.stringify(projected.calls[2])).toContain('textContent');
  });

  it('preserves changed pages, document handles, refs, literal field values and different read forms', () => {
    const variants = [
      { ...page, outline: page.outline + '\nA new fact' }, { ...page, page: '7:DOC2' },
      { ...page, outline: page.outline.replace('e1', 'e2') },
      { ...page, field_evidence: { ...page.field_evidence, items: [] } },
      { ...page, outline: undefined, text: page.outline }, { ...page, url: page.url + '?other' },
    ];
    for (const changed of variants) expect(projectBrowserReadContext([call(), call(changed, 3)]).stats.reads_elided).toBe(0);
    // Seeing A, then B, then A is a real change sequence, not a duplicate.
    expect(projectBrowserReadContext([call(), call(variants[0], 3), call(page, 5)]).stats.reads_elided).toBe(0);
  });

  it('compacts an identical complete multi-tab batch and keeps groups with a changed member', () => {
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, complete: true, truncated: false };
    const second = { ...page, page: '8:DOC2', url: 'https://example.org/another' };
    const batch = (time: number, data = second): ChatPriorToolCall => ({
      ...call({}, time), tool_name: 'recued-core/act-on-web-page',
      args: { steps: [page, data].map(view => ({ do: 'read', page: view.page, form: 'outline' })) },
      result: { success: true, recipe_id: 'act-on-web-page', errors: [], steps: [{ id: 'act', type: 'ingredient' }],
        output: { render: [{ type: 'json', data: { done: 2, of: 2, tabs: [page, data].map(({ page, url, title, ...view }, index) => ({
          page, url, title, reads: [{ ...view, step: index + 1, complete: true, loading: false, read_state: state }],
        })) } }] } },
    });
    const original = batch(1), same = batch(3);
    const projected = projectBrowserReadContext([original, same]);
    expect(projected.stats.reads_elided).toBe(2);
    const first = projected.calls[0]!.result as typeof original.result & { output: {
      render: Array<{ data: { tabs: Array<{ reads: Array<{ duplicate_read: { snapshot_sha256: string } }> }> } }>;
    } };
    const reads = first.output.render[0]!.data.tabs.map(tab => tab.reads[0]!);
    expect(reads).toMatchObject([1, 2].map(step => ({
      step, duplicate_read: { prior_tool_call: 2, snapshot_sha256: expect.stringMatching(/^[a-f0-9]{64}$/) },
    })));
    expect(reads[0]!.duplicate_read.snapshot_sha256).not.toBe(reads[1]!.duplicate_read.snapshot_sha256);
    expect(projected.calls[1]).toBe(same);
    expect(projectBrowserReadContext([original, batch(3, { ...second, outline: 'Changed' })]).stats.reads_elided).toBe(0);
    expect(projectBrowserReadContext([original, call({ ...second, outline: 'Intervening view' }, 2), same]).stats.reads_elided).toBe(0);
    expect(JSON.stringify(original.result)).not.toContain('duplicate_read');
  });

  it('keeps partial/loading reads and never crosses a write, error, unknown operation or filtered read', () => {
    for (const data of [{ ...page, loading: true }, { ...page, truncated: true }, { ...page, next: 200 }]) {
      expect(projectBrowserReadContext([call(data), call(data, 3)]).stats.reads_elided).toBe(0);
    }
    for (const barrier of [ { ...call(), tool_name: 'recued-core/act-on-web-page' },
      { ...call(), status: 'error' as const }, { ...call(), tool_name: 'unrecognized/read' },
      { ...call(), args: { page: page.url, find: 'article' } } ]) {
      expect(projectBrowserReadContext([call(), barrier, call(page, 5)]).stats.reads_elided).toBe(0);
    }
  });

  it('recomputes after fitting and keeps full data when the later snapshot is missing or elided', () => {
    const old = call();
    expect(projectBrowserReadContext([old]).calls[0]).toBe(old);
    const shortened = { ...call(page, 3), result: { context_elided: true, ref: 'ctx_1' } };
    expect(projectBrowserReadContext([old, shortened]).calls[0]).toBe(old);
    const fitted = projectBrowserReadContext([old, call(page, 3)]);
    expect(fitted.stats.reads_elided).toBe(1);
    expect(projectBrowserReadContext([old]).stats.reads_elided).toBe(0);
  });

  it('deduplicates only raw reads of actual pure batches, keeping differing computations and all browser execution', async () => {
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => ({ kind: 'completed', bridge_client_token_id: 'fixture', attempts: 1,
      result: { command_id: 'c', status: 'ok', bridge_version: '0.0.10', duration_ms: 1, idempotency_key_seen: false,
        outputs: { page: page.page, url: page.url, title: page.title,
          html: '<main><h1>Catalog</h1><dl><dt>First item</dt><dt>Middle item</dt><dt>Last item</dt></dl>' + '<p>Details.</p>'.repeat(50) + '</main>', truncated: false } } }));
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const seed = await adapter({ slug: 'dom-inspect', input: { target: '*://*/*', page: page.page, form: 'outline' }, output: {}, risk_tier: 'read' }) as any;
    // Deliberately process entries while the new read captures lines. Different
    // explicit input keeps that raw read in the result, available for dedup.
    const read = async (pipeline: unknown[], time: number): Promise<ChatPriorToolCall> => {
      const steps = [{ do: 'read' }, { do: 'data', source: seed.entry_data.data_ref, pipeline }];
      const recipe: RecipeDefinition = { recipe_id: 'act-on-web-page', version: 12, ttl: 0,
        metadata: { name: 'Act', description: 'Pure batch fixture', author: 'recued-core', supported_platforms: [] },
        variables: {}, prefetch_steps: [], steps: [{ id: 'act', ingredient: 'dom-act', input: { target: '*://*/*', page: page.page, steps } }],
        output: { render: [{ type: 'json', source: 'step.act', label: 'Done' }] } };
      const context: ExecutionContext = { recipe, stores: { vault: {}, config: {}, context: {}, meta: {}, step: {} },
        ingredientExecutor: async (slug, input) => adapter({ slug, input, output: {}, risk_tier: 'read' }) };
      return { ...call(page, time), tool_name: 'recued-core/act-on-web-page', args: { page: page.page, steps },
        result: projectRunResultForAgent(await executeRecipe(context)) };
    };
    const calls = [await read([{ transform: 'count' }], 1), await read([{ transform: 'pluck', field: 'text' }], 3)];
    const before = JSON.stringify(calls);
    const projected = projectBrowserReadContext(calls);
    expect(projected.stats).toMatchObject({ reads_elided: 1 });
    expect(projected.stats.chars_saved).toBeGreaterThan(1000);
    const first = (projected.calls[0]!.result as any).output.render[0].data;
    const last = (projected.calls[1]!.result as any).output.render[0].data;
    expect(first.tabs[0].reads[0]).toMatchObject({ step: 1, duplicate_read: { prior_tool_call: 2 } });
    expect(first.tabs[0].reads[1].data.value).toBe(3);
    expect(last.tabs[0].reads[1].data.value).toEqual(['First item', 'Middle item', 'Last item']);
    expect(last.tabs[0].reads[0].outline).toContain('Catalog');
    expect(JSON.stringify(projected.calls[0]!.result)).not.toContain('Details.'); // every mirrored read is projected
    expect(JSON.stringify(calls)).toBe(before);
    expect(dispatch).toHaveBeenCalledTimes(3);
    expect(projectBrowserReadContext([calls[0]!]).stats.reads_elided).toBe(0);

    // A malformed/edited recipe, partial observation or possible browser side
    // effect is a barrier, even if its displayed read is byte-identical.
    const change = (mutate: (c: any) => void): ChatPriorToolCall => {
      const copy = structuredClone(calls[1]!); mutate(copy); return copy;
    };
    for (const barrier of [
      change(c => { c.tier = 3; }),
      change(c => { c.args.steps[0] = { do: 'hover', ref: 'e1' }; }),
      change(c => { c.result.steps.push({ id: 'hidden-write' }); }),
      change(c => { c.args.steps[0].from = 2; }),
      change(c => { c.result.output.render[0].data.tabs[0].reads[0].loading = true; }),
      change(c => { c.result.output.render[0].data.tabs[0].opened = true; }),
      change(c => { c.result.output.render[0].data.tabs[0].reads[0].data_ref = 'changed'; }),
    ]) expect(projectBrowserReadContext([calls[0]!, barrier, calls[1]!]).stats.reads_elided).toBe(0);
  });

  it('projects actual engine read results at prompt assembly, with the off path and stored audit unchanged', async () => {
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => ({ kind: 'completed', bridge_client_token_id: 'fixture', attempts: 1,
      result: { command_id: 'c', status: 'ok', bridge_version: '0.0.9', duration_ms: 1, idempotency_key_seen: false,
        outputs: { page: page.page, url: page.url, title: page.title,
          html: '<main><h1>.name Grandfathered</h1>' + '<p>Article detail.</p>'.repeat(80) + '</main>', truncated: false } } }));
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const recipe: RecipeDefinition = { recipe_id: 'inspect-web-page', version: 4, ttl: 0,
      metadata: { name: 'Inspect', description: 'Read fixture', author: 'recued-core', supported_platforms: [] },
      variables: {}, prefetch_steps: [], steps: [{ id: 'inspect', ingredient: 'dom-inspect',
        input: { target: '*://*/*', page: page.page, form: 'outline' } }],
      output: { render: [{ type: 'json', source: 'step.inspect', label: 'Page' }] } };
    const read = async () => {
      const context: ExecutionContext = { recipe, stores: { vault: {}, config: {}, context: {}, meta: {}, step: {} },
        ingredientExecutor: async (slug, input) => adapter({ slug, input, output: {}, risk_tier: 'read' }) };
      return projectRunResultForAgent(await executeRecipe(context));
    };
    const calls = [{ ...call(), result: await read() }, { ...call(page, 3), result: await read() }];
    const before = JSON.stringify(calls);
    const packet = { available_tools: [], content: { chat_tail: [], user_message: 'Give the exact headline' }, prior_tool_calls: calls };
    const off = composeChatMainTurnPromptParts({ ...packet, deduplicate_browser_reads: false });
    const on = composeChatMainTurnPromptParts({ ...packet, deduplicate_browser_reads: true });
    expect(on.browser_read_context?.reads_elided).toBe(1);
    expect(on.body.length).toBeLessThan(off.body.length);
    expect(on.cacheable_prefix).toBe(off.cacheable_prefix);
    expect(on.body.startsWith(on.cacheable_prefix)).toBe(true);
    const sent = JSON.parse(on.body).prior_tool_calls;
    expect(JSON.stringify(sent[0].result)).toContain('duplicate_read');
    expect(sent[1].result.output.render[0].data.field_evidence.items[0].fields.text.value).toBe('.name Grandfathered');
    expect(JSON.stringify(calls)).toBe(before);
    expect(dispatch).toHaveBeenCalledTimes(2); // projection never replaces an actual read
  });
});

// 2026-11-20 (the owner: "go ahead") — on task I (the cheapest of 11 books) the view after the click, cut at 3,000
// characters, showed 7 books first; the batch's own complete read of the page followed. The model answered the
// cheapest of the 7, though the preview said it was partial and historical.
describe('a partial preview the complete read shows line for line', () => {
  const HOME = 'bridge:A:7:HOME', TRAVEL = 'bridge:A:7:TRAVEL', url = 'https://books.example/travel';
  const books = Array.from({ length: 11 }, (_, i) => `- [link: Book ${i + 1}](e${i + 20}) £${(40 - i * 2).toFixed(2)}`);
  const full = ['[link: Books](e1)', '- Travel', ...books].join('\n');
  const cut = full.slice(0, full.indexOf('Book 8') + 4);
  const state = (complete: boolean) => ({ source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false,
    complete, truncated: !complete });
  const batch = (preview: string, previewComplete = false, read: string | null = full) => {
    const post = { after_step: 1, action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified',
      before_page: HOME, current_page: TRAVEL, transition: 'new_document', view_status: 'fresh',
      view: { page: TRAVEL, url, title: 'Travel', outline: preview, read_state: state(previewComplete) } };
    return { ...call({}, 5), tool_name: 'recued-core/act-on-web-page',
      args: { page: HOME, steps: [{ do: 'click', ref: 'e5' }, { do: 'wait', seconds: 2 }, { do: 'read', form: 'outline' }] },
      result: { recipe_id: 'act-on-web-page', success: true, errors: [], browser_state: post, output: { render: [{ type: 'json', data: {
        post_action: post, page: TRAVEL, url, tabs: [{ page: TRAVEL, url,
          reads: read === null ? [] : [{ step: 3, outline: read, read_state: state(true) }] }] } }] } } } as ChatPriorToolCall;
  };
  const previews = (projected: readonly ChatPriorToolCall[]) => {
    const result = projected.at(-1)!.result as any;
    return [result.browser_state.view.outline, result.output.render[0].data.post_action.view.outline];
  };

  it('leaves a pointer to the complete read in its place, in both places it is shown', () => {
    const projected = projectBrowserObservationOrder([batch(cut)]);
    const result = projected[0]!.result as any;
    const fullRead = result.output.render[0].data.tabs[0].reads[0];
    expect(previews(projected)).toEqual([browserPartialPreviewNote(fullRead.read_state.context.observation_id),
      browserPartialPreviewNote(fullRead.read_state.context.observation_id)]);
    expect(fullRead.outline).toBe(full);
    expect(result.browser_state.view.read_state).toMatchObject({ complete: false, truncated: true });
    // A page read again numbers its elements afresh: the same lines under other refs are the same lines.
    const renumbered = cut.replace(/\(e(\d+)\)/g, (_m, n: string) => `(e${String(Number(n) + 100)})`);
    expect(previews(projectBrowserObservationOrder([batch(renumbered)]))[0]).toMatch(/^\(A partial preview of this page was here/);
  });

  it('keeps a preview that shows a line the complete read lacks, or that is itself complete', () => {
    const toast = `Saved!\n${cut}`;
    expect(previews(projectBrowserObservationOrder([batch(toast)]))).toEqual([toast, toast]);
    const whole = full.slice(0, full.indexOf('- [link: Book 9]') - 1);
    expect(previews(projectBrowserObservationOrder([batch(whole, true)]))).toEqual([whole, whole]);
  });

  it('keeps a preview no complete read in the same result supersedes', () => {
    expect(previews(projectBrowserObservationOrder([batch(cut, false, null)]))).toEqual([cut, cut]);
    const later = { ...call({ page: TRAVEL, url, title: 'Travel', outline: full, read_state: state(true) }, 9) } as ChatPriorToolCall;
    const projected = projectBrowserObservationOrder([batch(cut, false, null), later]);
    expect(previews([projected[0]!])).toEqual([cut, cut]);
  });
});

