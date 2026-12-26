import { expect, it, vi } from 'vitest';
import { executeRecipe, type ExecutionContext } from '@recued/engine';
import { isBrowserInteractionTargets, BROWSER_INTERACTION_TARGETS_CHARS, BROWSER_COLLECT_MAX_PAGES, BROWSER_COLLECT_MAX_ITEMS,
  BROWSER_COLLECT_MAX_SECONDS, parseBrowserActSteps, type BrowserReadState, type ChatPriorToolCall, type RecipeDefinition } from '@recued/contracts';
import { browserEditorTextTargets, browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { browserControlEvidence } from '../bridges/browser-control-evidence.js';
import { browserCollectHint } from '../bridges/browser-collect.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { browserFieldEvidence } from '../bridges/browser-field-evidence.js';
import { browserPostActionState } from '../bridges/browser-post-action.js';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { browserDataResult, runBrowserDataPipeline } from '../bridges/browser-data-pipeline.js';
import { createBrowserDataStore } from '../bridges/browser-data-store.js';
import { createPageReadStore } from '../bridges/page-outline.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';
import { rankedSearchDetailProgress } from '../browser-search-progress.js';
import { projectRunResultForAgent } from '../run-result-agent-projection.js';
import type { DispatchOutcome, DispatchRequest } from '../bridges/dispatcher.js';

const page = '7:LANDING', url = 'https://example.org/app';
const landing = '<main><a ref="e24" href="/app/login">Login</a></main>';
const form = '<main><form><label for="email">Email address</label><input id="email" name="email" type="text" ref="e23" value="PRIVATE-EMAIL">'
  + '<input type="password" name="password" ref="e25" value="PRIVATE-PASSWORD"><button type="submit" ref="e26">Login</button></form></main>';
const read = (html = landing, target = page, loading = false) => {
  const read_state: BrowserReadState = {
    source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading, complete: !loading, truncated: false,
  };
  return { page: target, url, title: 'App', outline: 'Observed page', read_state,
    interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, loading }) };
};
const inspection = (value: ReturnType<typeof read> & Record<string, unknown> = read()) => ({ recipe_id: 'inspect-web-page', success: true, errors: [],
  output: { render: [{ type: 'json', data: value }] } });
const post = (value = read(form, '7:LOGIN'), before = page) => browserPostActionState({ after_step: 1, action_status: 'acknowledged',
  check_status: 'not_requested', application_outcome: 'unverified', before_page: before, current_page: value.page,
  transition: value.page === before ? 'same_document' : 'new_document' }, value);
const call = (result: unknown, args: Record<string, unknown> = { page }, tool = 'inspect-web-page'): ChatPriorToolCall => ({
  tool_name: `recued-core/${tool}`, tier: 2, args, status: 'ok', result, started_at: 1, completed_at: 2 });
const packet = (calls: ChatPriorToolCall[], dedup = true) => composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
  content: { chat_tail: [], user_message: 'Use my browser.' }, prior_tool_calls: calls, deduplicate_browser_reads: dedup });

it('points back to a complete reopened dialog through dismissal, without declaring a save or repeating field values', () => {
  const dialog = '<div role="dialog" aria-modal="true"><h3>Record</h3><form><input ref="e2" value="PRIVATE">'
    + '<button ref="e3" type="submit">Apply</button><button ref="e4" type="button">Close</button></form></div>';
  const list = '<main><button ref="e1" type="button">Details</button></main>';
  const act = (html: string, ref?: string, loading = false, document = page, edit = false) => {
    const captured = read(html, document, loading);
    captured.read_state.settled = !loading;
    const steps = [...(edit ? [{ do: 'type', ref: 'e2', value: 'PRIVATE' }] : []),
      ...(ref ? [{ do: 'click', ref }] : []), { do: 'read', form: 'outline' }];
    const state = ref && browserPostActionState({ after_step: steps.length - 1,
      target: { source: 'kept_read', tag: 'button', ref, type: ref === 'e3' ? 'submit' : 'button',
        label: ref === 'e3' ? 'Apply' : ref === 'e4' ? 'Close' : 'Details' },
      action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified',
      before_page: document, current_page: document, transition: 'same_document' }, captured);
    return call({ recipe_id: 'act-on-web-page', success: true, ...(state ? { browser_state: state } : {}), errors: [],
      output: { render: [{ type: 'json', data: { ...(state ? { post_action: state } : {}),
        tabs: [{ page: document, url, reads: [{ ...captured, step: steps.length }] }] } }] } },
    { page: document, steps }, 'act-on-web-page');
  };
  const current = (history: ChatPriorToolCall[], request = 'Change the record, save it and reopen it to verify the values.') =>
    JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], content: { chat_tail: [], user_message: request },
      prior_tool_calls: history, deduplicate_browser_reads: true }).body).browser_context?.dialog_readback;
  const open = act(dialog, 'e1'), submit = act(list, 'e3', true, page, true);
  const saved = [open, submit, act(list)];
  expect(current(saved)).toBeUndefined();
  const checked = [...saved, open];
  const review = current(checked);
  expect(review).toMatchObject({ source_call: 4, observation_id: expect.stringMatching(/^c4:r/), submit_call: 2, page_read_call: 3 });
  expect(JSON.stringify(review)).not.toContain('PRIVATE');
  expect(current([...checked, act(list, 'e4')])).toMatchObject({ source_call: 4, observation_id: review.observation_id });
  expect(current(checked, 'Update the record and then edit another.')).toBeUndefined();
  expect(current([open, submit, open])).toBeUndefined();
  expect(current([...saved, act(dialog, 'e1', true)])).toBeUndefined();
  expect(current([...saved, act(dialog, 'e1', false, '7:OTHER')])).toBeUndefined();
  expect(current([...checked, act(list, 'e3', false, page, true)])).toBeUndefined();
});

it('keeps captured HTML IDs and same-document fragment addresses beside their owning refs', () => {
  const markup = '<nav><a ref="e1" id="local-contact" href="#office">Contact</a></nav>'
    + '<aside><a ref="e2" id="directory" href="/support#office">Contact</a></aside>'
    + '<button id="reused" ref="e3">Call</button><p id="reused">Duplicate ID</p><h2 id="office">Office</h2>';
  const captured = read(markup);
  captured.interaction_targets = browserInteractionTargets(markup, { whole: true, truncated: false, url });
  expect(isBrowserInteractionTargets(captured.interaction_targets)).toBe(true);
  const context = JSON.parse(packet([call(inspection(captured))]).body).browser_context;
  const items = context.pages[0].interaction_targets.items;
  const local = items.find((item: { ref: string }) => item.ref === 'e1');
  expect(local).toMatchObject({ dom_id: 'local-contact', fragment_href: url + '#office', target: { page, ref: 'e1' } });
  expect(local.href).toBeUndefined();
  const elsewhere = items.find((item: { ref: string }) => item.ref === 'e2');
  expect(elsewhere).toMatchObject({ dom_id: 'directory', href: 'https://example.org/support#office' });
  expect(elsewhere.fragment_href).toBeUndefined();
  expect(items.find((item: { ref: string }) => item.ref === 'e3').dom_id).toBeUndefined();
});

it('offers a common controlled read with document-bound refs for all pages in the group', () => {
  const tool = 'recued-core/act-on-web-page';
  const label = 'Show terms';
  const captured = Array.from({ length: 6 }, (_, i) => {
    const ref = `e${i + 1}`;
    const html = `<main><button ref="${ref}" data-recued-controlled-region="e50">${label}</button></main>`;
    const snapshot = read(html, `bridge:owner:${i + 4}:DOC`);
    return { ...snapshot, url: `https://example.org/items/${i + 1}`, read_state: { ...snapshot.read_state, settled: true } };
  });
  const grouped = (documents = captured) => {
    const tabs = documents.map((document, i) => ({ page: document.page, url: document.url,
      reads: [{ ...document, step: 1, address_index: i + 1 }] })).reverse();
    return call({ recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: {
      tabs, read_groups: [{ step: 1, kind: 'array', row_count: 6, source_complete: true,
        data_ref: 'data:00000000-0000-4000-8000-000000000001' }],
    } }] } }, { steps: [{ do: 'read', urls: documents.map(document => document.url) }] }, 'act-on-web-page');
  };
  const context = (calls: ChatPriorToolCall[]) => JSON.parse(packet(calls).body).browser_context;
  const original = grouped();
  const projected = context([original]);
  expect(projected.pages).toHaveLength(3);
  const steps = captured.map((document, i) => ({
    do: 'click', page: document.page, ref: `e${i + 1}`, then_read_controlled: true, then_read_form: 'text',
  }));
  const expected = [{ label, call: { tool, args: { steps } } }];
  expect(projected.grouped_control_reads.offers).toEqual(expected);
  expect(parseBrowserActSteps(projected.grouped_control_reads.offers[0].call.args.steps).ok).toBe(true);

  const [first, ...others] = captured;
  const ambiguous = browserInteractionTargets(
    `<main><button ref="e1" data-recued-controlled-region="e50">${label}</button>
      <button ref="e7" data-recued-controlled-region="e51">${label}</button></main>`,
    { whole: true, truncated: false });
  expect(context([grouped([{ ...first!, interaction_targets: ambiguous }, ...others])]).grouped_control_reads).toBeUndefined();
  const opened = call(inspection({ ...first!, page: 'bridge:owner:4:REPLACED' }));
  expect(context([original, opened]).grouped_control_reads).toBeUndefined();
});

it('keeps the computed source document in the bounded context while its controls are current', () => {
  const names = ['First', 'Second', 'Third', 'Fourth'];
  const captured = names.map((title, index) => ({ ...read(landing, `${index + 4}:DOC`),
    title, url: `https://example.org/items/${index + 1}` }));
  const [chosen] = captured;
  const store = createBrowserDataStore();
  const dataset = store.keep('owner', captured.map((doc, i) => ({ Address: doc.url, price: i + 1 })),
    captured.map(doc => ({ kind: 'read', page: doc.page, url: doc.url, title: doc.title, complete: true, truncated: false, loading: false })));
  const step = { do: 'data' as const, source: dataset.descriptor.data_ref,
    pipeline: [{ transform: 'min_by' as const, field: 'price', value_type: 'number' }] };
  const computed = runBrowserDataPipeline({ step, store, scope: 'owner', dataOnly: true, assertActive() {} });
  const ranked = call({ recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json',
    data: { data: [{ step: 1, ...browserDataResult(computed) }] } }] } }, { steps: [step] }, 'act-on-web-page');
  const observations = captured.map(doc => call(inspection(doc)));
  const context = (calls: ChatPriorToolCall[]) => JSON.parse(packet(calls).body).browser_context;
  expect(context(observations).pages.map((row: { page: string }) => row.page)).not.toContain(chosen!.page);
  const current = context([...observations, ranked]).pages;
  expect(current).toHaveLength(3);
  expect(current[0]).toMatchObject({ page: chosen!.page, selected_by_data: {
    title: chosen!.title, source_call: 5, click_args: { do: 'click', page_from: computed.descriptor.data_ref, page_path: ['Address'] },
  } });

  const moved = call(inspection({ ...chosen!, page: '4:NEW', url: 'https://example.org/new' }));
  expect(context([...observations, moved, ranked]).pages.some((row: Record<string, unknown>) => row.selected_by_data)).toBe(false);
  expect(context([...observations, ranked, moved]).pages.some((row: Record<string, unknown>) => row.selected_by_data)).toBe(false);
});

it('keeps a named JSON destination across source reads and resumes its refused fill with the exact retained draft', () => {
  const destination = 'bridge:owner:7:ENTRY', source = 'bridge:owner:10:SOURCE';
  const destinationUrl = 'https://example.org/entry', sourceUrl = 'https://example.org/source/c';
  const entry = '<main><textarea ref="e1" aria-label="Records JSON"></textarea><button ref="e2">Apply</button></main>';
  const links = '<main><a ref="e1" href="/source/d">Next</a></main>';
  const capture = (html: string, document: string, address: string) => {
    const view = read(html, document);
    return { ...view, url: address, read_state: { ...view.read_state, settled: true } };
  };
  const builder = capture(entry, destination, destinationUrl);
  const reached = capture(links, source, sourceUrl);
  const inspections = [builder, capture(links, 'bridge:owner:8:A', 'https://example.org/source/a'),
    capture(links, 'bridge:owner:9:B', 'https://example.org/source/b'), reached].map(view => call(inspection(view)));
  const draft = 'data:00000000-0000-0000-0000-000000000001';
  const table = 'data:00000000-0000-0000-0000-000000000002';
  const steps = [
    { do: 'data', pipeline: [{ transform: 'json_stringify', input: { records: [['existing row']] } }] },
    { do: 'table' },
    { do: 'type', ref: 'e1', value_from: 'data:latest' },
    { do: 'click', ref: 'e2' },
  ];
  const progress = { total_steps: 4, failed_step: 3, completed_steps: [1, 2],
    effects: [{ step: 3, attempted: 1, acknowledged: 0 }], page_state: 'ready', current_page: source };
  const correction = { ref: 'e1', kind: 'link', name: 'Next', requested_action: 'type',
    source: 'fresh_kept_read', supported_actions: ['click'] };
  const post_action = browserPostActionState({ after_step: 3, action_status: 'refused',
    check_status: 'not_requested', application_outcome: 'unverified', before_page: source, current_page: source,
    transition: 'same_document', target: { source: 'kept_read', ref: 'e1', tag: 'a' } }, reached);
  const data = [
    { step: 1, from: 'data', kind: 'string', data_ref: draft, fields: [], fields_complete: true, source_complete: true, value_omitted: true },
    { step: 2, from: 'table', kind: 'array', data_ref: table, row_count: 1, fields: [], fields_complete: true, source_complete: true, value_omitted: true },
  ];
  const stopped = (details: Record<string, unknown> = {}) => call({ recipe_id: 'act-on-web-page', success: false,
    errors: [{ code: 'DOM_WRITE_FAILED', source: { ingredient_slug: 'dom-act' }, details: {
      batch_progress: progress, post_action, control_correction: correction, completed_data_truncated: true, completed_data: data, ...details,
    } }] }, { page: source, steps }, 'act-on-web-page');
  const main = (calls: ChatPriorToolCall[], user_message = `Use the entry form at ${destinationUrl}.`) =>
    JSON.parse(composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
      content: { chat_tail: [], user_message }, prior_tool_calls: calls, deduplicate_browser_reads: true }).body);
  const opened = main(inspections);
  expect(opened.browser_context.pages).toHaveLength(3);
  expect(opened.browser_context.pages[0]).toMatchObject({ page: destination, requested_json_destination: true });
  const expected = { state: 'prepared_json_destination_available', failed_step: 3,
    next_call: { tool: 'recued-core/act-on-web-page', args: {
      page: destination, steps: [{ do: 'type', ref: 'e1', value_from: draft }],
    } } };
  expect(main([...inspections, stopped()]).browser_recovery).toMatchObject(expected);
  expect(main([...inspections, stopped({ post_action: undefined, batch_progress: { ...progress, effects: [] } })])
    .browser_recovery).toMatchObject(expected);

  expect(main([...inspections, stopped({ completed_data: data.slice(1) })]).browser_recovery).toBeUndefined();
  expect(main([...inspections, stopped({ batch_progress: { ...progress, effects: [
    ...progress.effects, { step: 4, attempted: 1, acknowledged: 1 },
  ] } })]).browser_recovery).toBeUndefined();
  expect(main([...inspections, stopped()], 'Use my browser.').browser_recovery).toBeUndefined();
  expect(main([...inspections, stopped()], 'Use http://example.org/entry.').browser_recovery).toBeUndefined();
  expect(main([...inspections, stopped()], 'Use https://example.org/entry#alternate.').browser_recovery).toBeUndefined();
  expect(main([...inspections, call(inspection({ ...builder, page: 'bridge:owner:11:DUPLICATE' })), stopped()])
    .browser_recovery).toBeUndefined();
  expect(main([...inspections, call(inspection({ ...reached, page: 'bridge:owner:7:REPLACED' })), stopped()])
    .browser_recovery).toBeUndefined();
});

it('carries retained table schemas and an uncaptured earlier document into a cross-source fill turn', () => {
  const headers = ['Catalog ID', 'Region', 'Stock'];
  const tableRows = '<main><table><thead><tr><th>Catalog ID</th><th>Region</th><th>Stock</th></tr></thead>'
    + '<tbody><tr><td>private-row-1</td><td>West</td><td>2</td></tr></tbody></table></main>';
  const extraction = { source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true,
    tables: [{ step: { do: 'table' }, columns: headers, headers, columns_complete: true }] };
  const observed = (target: string, address: string) => ({
    ...read(tableRows, target), url: address, extraction_targets: extraction,
  });
  const retained = (target: string, address: string, ref: string) => {
    const table = { ...observed(target, address), data_ref: ref, rows: [['private-row-1', 'West', '2']],
      data_columns: headers.map(field => ({ field })), data_source_complete: true };
    return call({ recipe_id: 'read-web-table', success: true, output: { render: [{ type: 'json', data: table }] } },
      { page: target }, 'read-web-table');
  };
  const a = 'https://one.example/catalog', b = 'https://two.example/catalog', c = 'https://three.example/catalog';
  const first = retained('7:OLD-CATALOG', a, 'data:00000000-0000-0000-0000-000000000001');
  const second = retained('8:CATALOG', b, 'data:00000000-0000-0000-0000-000000000002');
  const missing = call(inspection(observed('7:NEW-CATALOG', a)));
  const blocked = observed('7:BLOCKED', c);
  const refusal = call(inspection({ ...blocked, read_state: { ...blocked.read_state, document_response_status: 403 } }));
  const staleCopyFromOtherTool = { ...second, tool_name: 'owner/read-web-table' };
  const main = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    content: { chat_tail: [], user_message: 'Compare the catalogs. Match Catalog ID and Region together.' },
    prior_tool_calls: calls,
  }).body);
  const context = main([first, missing, second, refusal, staleCopyFromOtherTool]).browser_table_inputs;
  expect(context.captures.map((table: { url: string }) => table.url)).toEqual([a, b]);
  expect(context.observed_without_rows).toEqual([{ url: a, columns: headers,
    capture: { do: 'table', url: a, expected_unique_headers: headers } }]);
  expect(context.unavailable).toEqual([{ url: c, status: 403 }]);
  expect(context.requested_match_columns).toEqual(['Catalog ID', 'Region']);
  expect(JSON.stringify(context)).not.toContain('private-row-1');
  const recovered = retained('7:NEW-CATALOG', a, 'data:00000000-0000-0000-0000-000000000003');
  expect(main([first, missing, second, refusal, recovered]).browser_table_inputs).not.toHaveProperty('observed_without_rows');
});

it('carries a captured rate basis with its data reference when the heading declares the units', () => {
  const ref = 'data:00000000-0000-0000-0000-000000000008';
  const address = 'https://rates.example/history';
  const prompt = (heading: string, complete = true, currency = 'EUR') => {
    const table = { page: '7:RATES', url: address, data_ref: ref, rows: [[currency, '1.0830', '2025-10-20']],
      data_columns: ['Currency', heading, 'As of'].map(field => ({ field })), data_source_complete: complete };
    const result = call({ recipe_id: 'read-web-table', success: true, output: { render: [{ type: 'json', data: table }] } },
      { page: table.page }, 'read-web-table');
    return JSON.parse(composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
      content: { chat_tail: [], user_message: 'Compare the observed amounts in a common currency.' }, prior_tool_calls: [result],
    }).body).browser_table_inputs;
  };
  const evidence = prompt('USD per unit');
  expect(evidence.captures).toEqual([{
    url: address, data_ref: ref, rows: 1, capture_complete: true, columns: ['Currency', 'USD per unit', 'As of'],
    rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
  }]);
  expect(evidence.currency_convert).toEqual({
    field_parameter: 'output_field', value_type: 'integer', unit: 'minor units of target_currency',
    scale_applied: '10 ** minor_digits before rounding',
  });
  expect(evidence.note).toContain('With minor_digits 2, currency_convert already returns cents.');
  expect(evidence.note).toContain('Use output_field directly for minor units.');
  expect(JSON.stringify(evidence)).not.toContain('1.0830');
  expect(prompt('Exchange rate')).toBeUndefined();
  expect(prompt('USD per unit', false)).toBeUndefined();
  expect(prompt('USD per JPY')).toBeUndefined();
});

it('keeps observed rate units with four captures and a pending table inside the context limit', () => {
  const amountColumns = ['Listing', 'Language', 'Currency', 'Displayed price', 'Listing path'];
  const rateColumns = ['Currency', 'USD per unit', 'As of', 'Publisher', 'Source path'];
  const basis = { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' };
  const ref = (number: number) => 'data:00000000-0000-0000-0000-' + String(number).padStart(12, '0');
  const prompt = (padding: string) => {
    const address = 'http://127.0.0.1:49231/market/8/offer' + padding;
    const table = (id: number, document: string, url: string, columns: string[], rows: string[][]) => {
      const data = { page: document, url, data_ref: ref(id), rows, data_columns: columns.map(field => ({ field })),
        data_source_complete: true };
      return call({ recipe_id: 'read-web-table', success: true, output: { render: [{ type: 'json', data }] } },
        { page: document }, 'read-web-table');
    };
    const earlier = [
      table(1, '7:OFFER', address, amountColumns, [['D8', 'fr-FR', 'EUR', '1 234,56 €', '/market/8/offer']]),
      table(2, '7:OFFER', address, amountColumns, [['D8', 'ja-JP', 'JPY', '￥1,234,567', '/market/8/offer']]),
      table(3, '7:EURO', address + '/rates/eur', rateColumns, [
        ['EUR', '1.1100', '2025-10-17', 'North Exchange', '/rates/eur'],
        ['EUR', '1.0830', '2025-10-20', 'North Exchange', '/rates/eur'],
      ]),
      table(4, '7:YEN', address + '/rates/jpy', rateColumns, [
        ['JPY', '0.0071', '2025-10-17', 'Pacific Archive', '/rates/jpy'],
        ['JPY', '0.0068', '2025-10-20', 'Pacific Archive', '/rates/jpy'],
      ]),
      call(inspection({ ...read(undefined, '7:NEW-OFFER'), url: address, extraction_targets: {
        source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true,
        tables: [{ step: { do: 'table', selector: '#quotes' }, headers: amountColumns, columns: amountColumns, columns_complete: true }],
      } })),
    ];
    return JSON.parse(packet(earlier).body).browser_table_inputs;
  };
  const context = prompt('');
  expect(context.captures.map((capture: { data_ref: string }) => capture.data_ref)).toEqual([1, 2, 3, 4].map(ref));
  expect(context.captures.slice(2).map((capture: { rate_basis?: typeof basis }) => capture.rate_basis))
    .toEqual([basis, basis]);
  expect(context.currency_convert).toMatchObject({ unit: 'minor units of target_currency', field_parameter: 'output_field' });
  expect(context.observed_without_rows[0].capture.selector).toBe('#quotes');
  expect(context.note).toMatch(/minor_digits 2 returns integer hundredths in output_field/u);
  expect(JSON.stringify(context).length).toBeLessThanOrEqual(1_800);

  const crowded = prompt('/' + 'a'.repeat(20));
  expect(crowded.captures.slice(2).map((capture: { rate_basis?: typeof basis }) => capture.rate_basis))
    .toEqual([basis, basis]);
  expect(crowded.observed_without_rows[0].capture.selector).toBe('#quotes');
  expect(crowded.note).toContain('target_currency');
  expect(JSON.stringify(crowded).length).toBeLessThanOrEqual(1_800);
});

it('groups exact matches from all captured tables and keeps unavailable continuations separate', () => {
  const columns = ['Record', 'Zone', 'Status'];
  const first = 'https://catalog.example/start', second = 'https://independent.example/list', next = second + '?page=2';
  const captured = (target: string, address: string, suffix: string, rows: string[][], links: unknown[] = []) => {
    const table = { page: target, url: address, rows, data_ref: 'data:00000000-0000-0000-0000-0000000000' + suffix,
      data_columns: columns.map(field => ({ field })), data_source_complete: true, navigation_links: links };
    return call({ recipe_id: 'read-web-table', success: true, output: { render: [{ type: 'json', data: table }] } },
      { page: target }, 'read-web-table');
  };
  const a = captured('7:START', first, '01', [['007', 'West', 'starting'], ['008', 'East', 'starting']]);
  const b = captured('8:INDEPENDENT', second, '02', [
    ['007', 'East', 'open'], ['007', 'West', 'closed'], ['007', 'West', 'duplicate'],
  ], [{ label: 'Next page', url: next }]);
  const failed = read('', '8:DENIED');
  const denied = call(inspection({ ...failed, url: next, read_state: { ...failed.read_state, document_response_status: 403 } }));
  const empty = captured('8:EMPTY', next, '03', []);
  const context = (calls: ChatPriorToolCall[], user_message = 'Match Record and Zone together.') => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }], content: { chat_tail: [], user_message }, prior_tool_calls: calls,
  }).body).browser_table_inputs;
  const unavailable = context([a, b, denied]);
  expect(unavailable.unavailable).toEqual([{ url: next, status: 403, source_url: second }]);
  const rows = [
    { key: ['007', 'West'], by_capture: [[['starting']], [['closed'], ['duplicate']]] },
    { key: ['008', 'East'], by_capture: [[['starting']], []] },
    { key: ['007', 'East'], by_capture: [[], [['open']]] },
  ];
  expect(unavailable.rows_by_key).toMatchObject({ columns: ['Status'], rows });
  expect(unavailable.captured_key_set).toMatchObject({ key_count: 3, step: {
    do: 'data', source: 'data:00000000-0000-0000-0000-000000000001', pipeline: [
      { transform: 'array.concat', other: { data_ref: 'data:00000000-0000-0000-0000-000000000002' } },
      { transform: 'table.project', columns: ['Record', 'Zone'] },
      { transform: 'table.deduplicate', keys: ['Record', 'Zone'], empty_keys: 'error' },
    ],
  } });
  expect(context([a, b, empty])).toMatchObject({ rows_by_key: { rows: rows.map(row => ({ ...row, by_capture: [...row.by_capture, []] })) } });
  expect(context([a, b, empty]).unavailable).toBeUndefined();
  expect(context([a, b])).not.toHaveProperty('rows_by_key');
  expect(context([a, b])).not.toHaveProperty('captured_key_set');
  expect(context([a, b, denied], 'Read the catalogs.')).not.toHaveProperty('rows_by_key');
  const ambiguous = captured('7:START', first, '01', [['007', 'West', 'starting']], [{ label: 'Next page', url: next }]);
  expect(context([ambiguous, b, denied]).unavailable).toEqual([{ url: next, status: 403 }]);
});

it('reconciles the exact observed keys after a left join lost candidates and keeps the unavailable source visible', () => {
  const store = createBrowserDataStore();
  const cols = ['Record', 'Zone', 'Status'];
  const keys = cols.slice(0, 2);
  const start = 'https://catalog.example/start', north = 'https://north.example/list', choice = 'https://choice.example/list';
  const next = choice + '?page=2';
  const capture = (address: string, document: string, rows: string[][], navigation_links: unknown[] = []) => {
    const value = rows.map(row => Object.fromEntries(cols.map((column, i) => [column, row[i]])));
    const saved = store.keep('owner', value, [{ kind: 'table', page: document, url: address, title: 'List',
      complete: true, truncated: false, loading: false }]);
    const ref = saved.descriptor.data_ref;
    const table = { page: document, url: address, rows, data_ref: ref, data_columns: cols.map(field => ({ field })),
      data_source_complete: true, navigation_links };
    return { ref, tool: call({ recipe_id: 'read-web-table', success: true, output: { render: [{ type: 'json', data: table }] } },
      { page: document }, 'read-web-table') };
  };
  const left = capture(start, '7:START', [['001', 'West', 'starting']]);
  const right = capture(north, '8:NORTH', [['001', 'West', 'open'], ['002', 'East', 'open']]);
  const end = capture(choice, '9:CHOICE', [['001', 'West', 'closed']], [{ label: 'Next page', url: next }]);
  const denied = read('', '10:DENIED');
  const observed = [left.tool, right.tool, end.tool, call(inspection({ ...denied, url: next,
    read_state: { ...denied.read_state, document_response_status: 403 } }))];
  const renamed = 'data:00000000-0000-0000-0000-000000000001';
  const first = { do: 'data', source: right.ref, pipeline: [{ transform: 'map',
    expression: { Record: '{{item.Record}}', Zone: '{{item.Zone}}', State: '{{item.Status}}' } }] };
  const join = { transform: 'table.join', on: keys, other: { data_ref: renamed } };
  const final = { ...join, other: { data_ref: end.ref } };
  const retry = { do: 'data', source: left.ref, pipeline: [join, { ...final, right_prefix: 'right_2_' }] };
  const refusal = (prepare = first) => call({ recipe_id: 'act-on-web-page', success: false, errors: [{
    code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: {
      batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [] },
      completed_data: [{ step: 1, from: 'data', data_ref: renamed, kind: 'array', row_count: 2,
        fields: [], fields_complete: true, source_complete: true, value_omitted: true }],
      data_failure: { operation: 2, transform: 'table.join', stage: 'execution', source_ref: left.ref, input_kind: 'array',
        input_fields: [], fields_complete: true, parameters: [], parameters_complete: true, schema_step: { do: 'data', describe: ['table.join'] },
        repair_step: retry, checked_join: { columns: cols, columns_complete: true,
          omissions: [{ operation: 1, join_type: 'left', left_rows_omitted: 0, right_rows_omitted: 1 }] } },
    },
  }] }, { steps: [prepare, { ...retry, pipeline: [join, final] }] }, 'act-on-web-page');
  const request = 'Match Record and Zone together. Account for every in-scope candidate.';
  const inspectPrompt = (calls: ChatPriorToolCall[], user_message = request) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }], content: { chat_tail: [], user_message },
    prior_tool_calls: [...observed, ...calls],
  }).body);
  const declined = refusal();
  const packet = inspectPrompt([declined]);
  const offer = packet.browser_recovery;
  const refused = packet.prior_tool_calls.at(-1);
  expect(refused).toMatchObject({ args: {}, result: { success: false,
    browser_attention: { kind: 'observed_join_refusal' },
    errors: [{ details: { completed_data: [{ data_ref: renamed }],
      data_failure: { checked_join: { omissions: [{ right_rows_omitted: 1 }] } } } }] } });
  expect(refused.result.errors[0].details.data_failure).not.toHaveProperty('repair_step');
  expect(declined.args).toMatchObject({ steps: [first, { ...retry, pipeline: [join, final] }] });
  const unavailable = [{ url: next, source_url: choice, status: 403 }];
  expect(offer).toMatchObject({ state: 'captured_matches_needed', keys, key_count: 2, unavailable,
    sources: [{ url: start, prefix: 'source_1_' }, { url: north, prefix: 'source_2_' }, { url: choice, prefix: 'source_3_' }] });
  expect(inspectPrompt([refusal()], 'Match Record and Zone together. Check the initial list.').browser_recovery.state)
    .toBe('join_prefix_refused');
  expect(inspectPrompt([refusal({ ...first, pipeline: [{ ...first.pipeline[0]!,
    expression: { ...first.pipeline[0]!.expression, Zone: '{{item.Status}}' } }] })]).browser_recovery.state)
    .toBe('join_prefix_refused');
  const { args } = offer.next_call;
  const result = browserDataResult(runBrowserDataPipeline({ store, scope: 'owner', step: args.steps[0], assertActive() {} }));
  expect(result.value).toMatchObject([
    { Record: '001', Zone: 'West', source_1_Status: 'starting', source_2_Status: 'open', source_3_Status: 'closed' },
    { Record: '002', Zone: 'East', source_1_Status: '', source_2_Status: 'open', source_3_Status: '' },
  ]);
  const success = call({ success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json',
    data: { done: 1, of: 1, data: [{ step: 1, ...result }] } }] } }, args, 'act-on-web-page');
  expect(inspectPrompt([refusal(), success]).browser_recovery).toMatchObject({
    state: 'captured_matches_ready', key_count: 2, data_ref: result.data_ref, unavailable,
  });
});

it('keeps observed table links visible until a whole destination observation records their status', () => {
  const origin = 'https://catalog.example/items';
  const next = origin + '?page=2';
  const target = '7:CATALOG';
  const table = { page: target, url: origin, data_ref: 'data:00000000-0000-0000-0000-000000000001',
    data_columns: [{ field: 'Catalog ID' }, { field: 'Region' }], data_source_complete: true,
    navigation_links: [{ label: 'Following results', url: next }] };
  // A table consumed by a later data step keeps its link without inline rows.
  const capture = call({ recipe_id: 'act-on-web-page', success: true,
    output: { render: [{ type: 'json', data: { tabs: [{ page: target, url: origin, reads: [{ table }] }] } }] } },
  { page: target, steps: [{ do: 'table' }, { do: 'data' }] }, 'act-on-web-page');
  const step = { do: 'read', url: next, form: 'outline' };
  const blocked = read('', '8:BLOCKED');
  const denied = { ...blocked, url: next, read_state: { ...blocked.read_state, document_response_status: 403 } };
  const scoped = call(inspection({ ...denied, read_state: {
    ...denied.read_state, scope: { kind: 'element', form: 'outline', ref: 'e1' },
  } }));
  const attempted = call({ recipe_id: 'act-on-web-page', success: false, errors: [] }, { steps: [step] }, 'act-on-web-page');
  const pending = JSON.parse(packet([capture, attempted, scoped]).body).browser_table_inputs;
  expect(pending.unread_links).toEqual([{ source_url: origin, label: 'Following results', read: step }]);
  expect(pending.captures).toEqual([]);
  expect(pending.unavailable).toBeUndefined();
  expect(parseBrowserActSteps(pending.unread_links.map((link: { read: unknown }) => link.read)).ok).toBe(true);

  const reached = JSON.parse(packet([capture, call(inspection(denied))]).body).browser_table_inputs;
  expect(reached.unread_links).toBeUndefined();
  expect(reached.unavailable).toEqual([{ url: next, status: 403, source_url: origin }]);
  const failedAfterNavigation = call({ recipe_id: 'act-on-web-page', success: false,
    browser_state: post(denied, target) }, { page: target, steps: [{ do: 'click', ref: 'e1' }] }, 'act-on-web-page');
  expect(JSON.parse(packet([capture, failedAfterNavigation]).body).browser_table_inputs).toEqual(reached);
  const ready = { ...denied, read_state: { ...denied.read_state, document_response_status: 200 } };
  const completed = JSON.parse(packet([capture, call(inspection(denied)), call(inspection(ready))]).body).browser_table_inputs;
  expect(completed).toBeUndefined();
});

it('advances literal searches using the current native form after a confirmed result navigation', () => {
  const ask = 'Open the listing. Search for “river & bay”, then "west dock", using Archive search. Read both listings.';
  const search = (target: string, field: string, button: string, address: string, method = 'GET') => ({
    ...read('<main><form id="archive"><label>Archive search <input type="search" name="terms" ref="' + field + '"></label>'
      + '<button type="submit" ref="' + button + '" data-recued-submit-route="' + method + ' /records">Search</button></form></main>', target),
    url: 'https://example.org' + address,
  });
  const start = search('7:START', 'e1', 'e2', '/archive');
  const firstResult = search('7:RESULT', 'e7', 'e8', '/records?terms=river+%26+bay');
  const secondResult = search('7:FINAL', 'e5', 'e6', '/records?terms=west+dock');
  const current = (calls: ChatPriorToolCall[], request = ask) => JSON.parse(composeChatMainTurnPromptParts({
    native_browser_page_key: 'a'.repeat(32),
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    content: { chat_tail: [], user_message: request }, prior_tool_calls: calls,
  }).body).browser_context.pages[0];
  const dispatched = (before: string, result: ReturnType<typeof search>, field: string, button: string, value: string) => {
    const browser_state = browserPostActionState({ after_step: 2, action_status: 'acknowledged', check_status: 'not_requested',
      application_outcome: 'unverified', before_page: before, current_page: result.page, transition: 'new_document' }, result);
    return call({ recipe_id: 'act-on-web-page', success: true, browser_state, errors: [],
      output: { render: [{ type: 'json', data: { post_action: browser_state } }] } }, { page: before,
      steps: [{ do: 'type', ref: field, value }, { do: 'click', ref: button }, { do: 'read', form: 'outline' }] }, 'act-on-web-page');
  };
  const observe = call(inspection(start));
  const opening = current([observe]);
  expect(opening.search_progress.next_call.args).toEqual({ page: opening.page,
    steps: [{ do: 'type', ref: 'e1', value: 'river & bay' }, { do: 'click', ref: 'e2' }, { do: 'read', form: 'outline' }] });

  const completed = dispatched(start.page, firstResult, 'e1', 'e2', 'river & bay');
  const following = current([observe, completed]);
  expect(following.search_progress.queries).toEqual([{ query: 'river & bay', observed_by_call: 2, observation_id: 'c2:r1' },
    { query: 'west dock' }]);
  expect(following.search_progress.next_call.args).toEqual({ page: following.page,
    steps: [{ do: 'type', ref: 'e7', value: 'west dock' }, { do: 'click', ref: 'e8' }, { do: 'read', form: 'outline' }] });
  const done = current([observe, completed, dispatched(firstResult.page, secondResult, 'e7', 'e8', 'west dock')]).search_progress;
  expect(done.queries.map((query: { observed_by_call: number }) => query.observed_by_call)).toEqual([2, 3]);
  expect(done).not.toHaveProperty('next_call');

  const duplicate = { ...firstResult, url: firstResult.url + '&terms=other' };
  expect(current([observe, dispatched(start.page, duplicate, 'e1', 'e2', 'river & bay')]).search_progress.queries[0])
    .toEqual({ query: 'river & bay' });
  expect(current([call(inspection(search('7:POST', 'e1', 'e2', '/archive', 'POST')))]))
    .not.toHaveProperty('search_progress');
  expect(current([observe], 'Does the phrase Search for "river & bay" appear?')).not.toHaveProperty('search_progress');
});

it('prepares the requested first qualifying rows separately for each observed search', () => {
  const query = (query: string, call: number) => ({ query, observed_by_call: call, observation_id: 'c' + call + ':r1' });
  const progress = { field: 'Inventory search', queries: [query('blue', 2), query('green', 3)], note: 'Use each listing.' };
  const row = (part: string, reviews: number) => ({ url: 'https://example.org/' + part, path: '/' + part,
    text: 'Small shelf · ' + reviews + ' reviews' });
  const first = { source_call: 2, observation_id: 'c2:r1', rows: [row('a', 0), row('b', 6), row('c', 9), row('d', 12)] };
  const last = { source_call: 3, observation_id: 'c3:r1', rows: [row('e', 2), row('f', 1), row('g', 2)] };
  const ask = 'For each search, select the first two products in displayed order with at least 2 reviews.';
  const tool = 'recued-core/act-on-web-page';
  const detail = rankedSearchDetailProgress(ask, progress, [last, first], new Set([first.rows[1]!.url]), page, tool)!;
  expect(detail.selection.searches.map(search => [search.query, search.rows.map(row => row.path)]))
    .toEqual([['blue', ['/b', '/c']], ['green', ['/e', '/g']]]);
  expect(detail.next_call).toEqual({ tool, args: { page, steps: [first.rows[2]!, last.rows[0]!, last.rows[2]!]
    .map(({ url }) => ({ do: 'read', url, form: 'text' })) } });
  expect(rankedSearchDetailProgress(ask, progress, [{ ...first, observation_id: 'c9:r1' }, last], new Set(), page, tool))
    .toBeUndefined();
  const ambiguous = { ...last, rows: [{ ...last.rows[0]!, text: '2 shelves with 9 reviews · 2 reviews' }, ...last.rows.slice(1)] };
  expect(rankedSearchDetailProgress(ask, progress, [first, ambiguous], new Set(), page, tool)).toBeUndefined();
});

it('offers one ordered read batch for the current linked destinations', () => {
  const links = ['/archive/first', '/archive/second', '/archive/third']
    .map(path => ({ path, url: 'https://example.org' + path, text: 'Report' }));
  const value = { ...read(), extraction_targets: {
    source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true, tables: [],
    collection: { items: 'ol > li', fields: ['text', 'link_href'], rows_in_snapshot: links.length, linked_rows: links },
  } };
  const current = call(inspection(value));
  const sent = JSON.parse(packet([current]).body);
  expect(sent.browser_context.pages[0].linked_read).toMatchObject({
    tool: 'recued-core/act-on-web-page', args: { page, steps: links.map(({ url }) => ({ do: 'read', url, form: 'text' })) },
  });
  const changed = JSON.parse(packet([current, call(inspection(read(form, '7:NEW')))]).body);
  expect(changed.browser_context.pages[0]).not.toHaveProperty('linked_read');
  const off = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: 'recued-core/inspect-web-page' }],
    content: { chat_tail: [], user_message: 'Use my browser.' }, prior_tool_calls: [current] }).body);
  expect(off.browser_context.pages[0]).not.toHaveProperty('linked_read');
});

it('keeps the observed row controls and their listing document after reading linked alternatives', () => {
  const links = ['/offers/elm', '/offers/pine', '/offers/oak', '/offers/spruce'];
  const html = '<table id="offers" data-recued-table-layout="1"><thead><tr><th>Offer</th><th>Price</th></tr></thead><tbody>'
    + links.map((href, index) => `<tr><td><a ref="e${index + 1}" href="${href}">Offer ${index + 1}</a></td><td>${9 - index}</td></tr>`).join('')
    + '</tbody></table>';
  const listing = { ...read(html), read_state: { ...read(html).read_state, settled: true },
    interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url }),
    extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true, collection: browserCollectHint(html, url) }) };
  const steps = links.map(path => ({ do: 'read', url: 'https://example.org' + path, form: 'text' }));
  const tabs = steps.map((step, index) => {
    const detail = { ...read(landing, `${14 + index}:DETAIL`), url: step.url, step: index + 1 };
    return { page: detail.page, url: step.url, reads: [detail] };
  });
  const fanout = call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { tabs } }] } }, { page, steps }, 'act-on-web-page');
  const { page: _page, url: _url, ...unqualified } = listing;
  const observed = call({ recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json',
    data: { tabs: [{ page, url, reads: [{ step: 1, ...unqualified }] }] } }] } }, { page, steps: [{ do: 'read' }] }, 'act-on-web-page');
  const current = (calls: ChatPriorToolCall[]) => JSON.parse(packet(calls).body).browser_context.pages;
  const choices = steps.map(({ url }, i) => ({ url, text: `Offer ${i + 1} ${9 - i}`, ref: `e${i + 1}` }));
  for (const calls of [[observed], [observed, fanout]]) {
    expect(current(calls)[0]).toMatchObject({ page, linked_row_choices: { rows: choices } });
    expect(current(calls)[0]).not.toHaveProperty('linked_read');
  }
  const missingLink = { ...listing, interaction_targets: { ...listing.interaction_targets,
    items: listing.interaction_targets.items.map(({ href, ...item }, i) => i ? { ...item, href } : item) } };
  expect(current([call(inspection(missingLink)), fanout]).some((view: { page: string }) => view.page === page)).toBe(false);
  const replaced = call(inspection(read(landing, '7:NEW')));
  expect(current([observed, fanout, replaced]).some((view: { page: string }) => view.page === page)).toBe(false);
});

it('binds the requested year or status to the observed table row links', () => {
  const rows = [
    ['a', 'Closed', '2025-02-03', '2024-11-01'],
    ['b', 'Open', '2026-01-02', '2025-05-05'],
    ['c', 'Closed', '2025-11-07', '2024-04-01'],
    ['d', 'Open', '2025-12-08', '2024-04-01'],
  ];
  const html = '<main><table id="cases" data-recued-table-layout="1"><thead><tr><th>Case</th><th>Status</th>'
    + '<th>Filed date</th><th>Published date</th></tr></thead><tbody>'
    + rows.map(([id, status, date, published]) => `<tr><td><a href="/cases/${id}">${id}</a></td>`
      + `<td>${status}</td><td>${date}</td><td>${published}</td></tr>`).join('')
    + '</tbody></table></main>';
  const fixture = (markup: string, complete = true) => {
    const extraction_targets = browserExtractionTargets(markup, { url, whole: true, complete, collection: browserCollectHint(markup, url) });
    return call(inspection({ ...read(markup), extraction_targets }));
  };
  const observe = fixture(html);
  const context = (user_message: string, calls: ChatPriorToolCall[] = [observe]) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    content: { chat_tail: [], user_message }, prior_tool_calls: calls, deduplicate_browser_reads: true,
  }).body);
  const paths = (ids: string[]) => ids.map(id => ({ do: 'read', url: 'https://example.org/cases/' + id, form: 'text' }));
  const ask = 'Open the records with a Filed date in 2025 and keep the register order.';
  const sent = context(ask);
  expect(sent.browser_context.pages[0]).toMatchObject({
    linked_detail_scope: { column: 'Filed date', year: '2025', observed_rows: 4, matched_rows: 3, unread_matches: 3 },
    linked_read: { args: { page, steps: paths(['a', 'c', 'd']) } },
  });
  expect(sent.prior_tool_calls[0].result.output.render[0].data.extraction_targets.collection.linked_rows).toHaveLength(4);
  expect(context('Open all its Closed cases in displayed order.').browser_context.pages[0]).toMatchObject({
    linked_detail_scope: { column: 'Status', status: 'Closed', matched_rows: 2 },
    linked_read: { args: { page, steps: paths(['a', 'c']) } },
  });

  const tabs = paths(['a', 'c']).map(({ url: destination }, index) => {
    const detail = { ...read('<main><h1>Details</h1></main>', `${14 + index}:DETAIL`), url: destination, step: index + 1 };
    return { page: detail.page, url: destination, reads: [detail] };
  });
  const fanout = call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { tabs } }] } }, { page, steps: paths(['a', 'c']) }, 'act-on-web-page');
  expect(context(ask, [observe, fanout]).browser_context.pages[0]).toMatchObject({
    page, linked_detail_scope: { matched_rows: 3, unread_matches: 1 }, linked_read: { args: { steps: paths(['d']) } },
  });

  expect(context('Open entries with a Filed date in 2024.').browser_context.pages[0]).toMatchObject({
    linked_detail_scope: { matched_rows: 0, unread_matches: 0 },
  });
  expect(context('Open entries with a Filed date in 2024.').browser_context.pages[0]).not.toHaveProperty('linked_read');
  expect(context('Exclude entries with a Filed date in 2025.').browser_context.pages[0]).not.toHaveProperty('linked_detail_scope');
  expect(context('Open all Closed cases or Open cases.').browser_context.pages[0]).not.toHaveProperty('linked_detail_scope');
  expect(context('Open entries with a Filed date in 2025 or 2026.').browser_context.pages[0]).not.toHaveProperty('linked_detail_scope');
  for (const uncertain of [fixture(html, false), fixture(html.replace('<td>2025-02-03', '<td colspan="2">2025-02-03')),
    fixture(html.replace('2025-02-03', '2025-02-30'))]) {
    expect(context(ask, [uncertain]).browser_context.pages[0]).not.toHaveProperty('linked_detail_scope');
  }
});

it('keeps the editable starting document after a batch of independent detail reads', () => {
  const paths = ['/a', '/b', '/c', '/d'];
  const links = paths.map(path => ({ path, url: 'https://example.org' + path, text: 'Report ' + path }));
  const observed = { ...read(form), extraction_targets: {
    source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true, tables: [],
    collection: { items: 'ol > li', fields: ['text', 'link_href'], rows_in_snapshot: links.length, linked_rows: links },
  } };
  const opening = call(inspection(observed));
  const destinations = links.slice(0, 3);
  const steps = destinations.map(({ url }) => ({ do: 'read', url, form: 'outline' }));
  const tabs = destinations.map(({ url }, index) => {
    const detail = { ...read('<main><h1>Details</h1></main>', `${12 + index}:DETAIL`), url, step: index + 1 };
    return { page: detail.page, url, reads: [detail] };
  });
  const fanout = call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { tabs } }] } }, { page, steps }, 'act-on-web-page');
  const tableTabs = tabs.map(({ page, url }, index) => ({ page, url,
    reads: [{ step: index + 1, table: { page, url, columns: ['Key'], rows: [['value']] } }] }));
  const tableSteps = tabs.map(({ page }) => ({ do: 'table', page }));
  const tables = (observed = tableTabs) => call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { tabs: observed } }] } }, { steps: tableSteps }, 'act-on-web-page');
  const computation = call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { data: [] } }] } },
    { steps: [{ do: 'data', source: 'latest', pipeline: [{ transform: 'count' }] }] }, 'act-on-web-page');
  const current = JSON.parse(packet([opening, fanout, tables(), computation]).body).browser_context;
  expect(current.pages.map((item: { page: string }) => item.page)).toEqual([page, '14:DETAIL', '13:DETAIL']);
  expect(current.pages[0].interaction_targets.items).toContainEqual(expect.objectContaining({
    ref: 'e23', target: { page, ref: 'e23' },
  }));
  expect(current.pages[0].linked_read.args.steps).toEqual([{ do: 'read', url: links[3]!.url, form: 'text' }]);
  const navigated = [{ ...tableTabs[0]!, page: '12:OTHER' }, ...tableTabs.slice(1)];
  const stale = JSON.parse(packet([opening, fanout, tables(navigated), computation]).body).browser_context;
  expect(stale.pages.some((item: { page: string }) => item.page === page)).toBe(false);
  const replaced = JSON.parse(packet([opening, fanout, call(inspection(read(landing, '7:NEW')))]).body).browser_context;
  expect(replaced.pages[0].page).toBe('7:NEW');
  expect(replaced.pages.some((item: { page: string }) => item.page === page)).toBe(false);
});

it('keeps distinct link collections on a tab in their original observation order', () => {
  const listing = (target: string, heading: string, directory: string) => {
    const html = '<main><h2>' + heading + '</h2></main>';
    const links = ['pilot', 'workshop', 'garden'].map((label, index) => {
      const path = '/records/' + directory + '/' + label;
      return { path, url: 'https://example.org' + path, text: 'Position ' + (index + 1) + ' · Same title' };
    });
    const value = { ...read(html, target), field_evidence: browserFieldEvidence(html, { whole: true, truncated: false }),
      extraction_targets: { source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true, tables: [],
        collection: { items: 'ol > li', fields: ['text', 'link_href'], rows_in_snapshot: links.length, linked_rows: links } } };
    return { observation: call(inspection(value)), links };
  };
  const first = listing('bridge:desk:7:FIRST', 'First results', 'first');
  const other = listing('bridge:desk:8:OTHER', 'Unrelated tab', 'other');
  const last = listing('bridge:desk:7:LAST', 'Second results', 'last');
  const sent = JSON.parse(packet([first.observation, other.observation, last.observation]).body);
  const current = sent.browser_context.pages.find((item: { page: string }) => item.page === 'bridge:desk:7:LAST');
  expect(current.linked_collections.observations).toEqual([
    { source_call: 1, observation_id: 'c1:r1', url, headings: ['First results'], rows: first.links },
    { source_call: 3, observation_id: 'c3:r1', url, headings: ['Second results'], rows: last.links },
  ]);
  expect(current).not.toHaveProperty('linked_read');
  const unrelated = sent.browser_context.pages.find((item: { page: string }) => item.page === 'bridge:desk:8:OTHER');
  expect(unrelated).not.toHaveProperty('linked_collections');
});

it('keeps verified sitemap coverage through later page reads and ties recovery to the browser and index snapshot', () => {
  const indexUrl = 'https://example.org/index.xml';
  const emptyUrl = 'https://example.org/empty.xml';
  const missingUrl = 'https://example.org/unavailable.xml';
  const snapshot = (url: string, target: string) => ({ ...read(landing, target), url });
  const sitemap = (kind: 'sitemapindex' | 'urlset', document_url: string, locations: string[] = []) =>
    ({ kind, document_url, locations, locations_complete: true });
  const indexRead = { ...snapshot(indexUrl, 'bridge:shop:7:INDEX'), sitemap: sitemap('sitemapindex', indexUrl, [emptyUrl, missingUrl]) };
  const index = call(inspection(indexRead));
  const { page: _page, url: _url, ...captured } = read();
  const tabs = [
    { page: 'bridge:shop:8:EMPTY', url: emptyUrl,
      reads: [{ ...captured, step: 1, sitemap: sitemap('urlset', emptyUrl) }] },
    { page: 'bridge:shop:9:UNAVAILABLE', url: missingUrl, reads: [{ ...captured, step: 2, outline: 'Service unavailable' }] },
  ];
  const shards = call({ recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: { tabs } }] } },
    { steps: [{ do: 'read', url: emptyUrl }, { do: 'read', url: missingUrl }] }, 'act-on-web-page');
  const details = call(inspection(snapshot('https://example.org/item', 'bridge:shop:10:DETAIL')));
  const coverage = (calls: ChatPriorToolCall[]) => JSON.parse(packet(calls).body).browser_context.sitemap_traversal;
  const history = [index, shards, details];
  expect(coverage(history)).toMatchObject({ index_url: indexUrl, index_observation_id: 'c1:r1', complete: false, listed_shards: 2, verified_shards: 1,
    unverified_shard_examples: [{ url: missingUrl, index_position: 2, status: 'membership_unverified', observation_id: 'c2:r2' }] });

  const recovery = (bridge: string) => {
    const observation = { ...snapshot(missingUrl, `bridge:${bridge}:9:RECOVERED`), sitemap: sitemap('urlset', missingUrl) };
    return call(inspection(observation));
  };
  expect(coverage([...history, recovery('other')])).toMatchObject({ complete: false, verified_shards: 1 });
  expect(coverage([...history, recovery('shop')])).toMatchObject({ complete: true, verified_shards: 2, unverified_shard_examples: [] });
  expect(coverage([...history, recovery('shop'), index])).toMatchObject({ complete: false, verified_shards: 0,
    unverified_shard_examples: [{ url: emptyUrl, index_position: 1, status: 'no_retained_read' },
      { url: missingUrl, index_position: 2, status: 'no_retained_read' }] });
});

it('projects exact, unambiguous tooltip labels in request order from the current observation', () => {
  const row = (label: string, title: string) => '<li>' + label + ' <abbr title="' + title + '">AC</abbr></li>';
  const entries = row('West dock', 'Anchor clearance') + row('East dock', 'Access check');
  const prompt = (html: string, request: string) => {
    const observation = { ...read(html), field_evidence: browserFieldEvidence(html, { whole: true, truncated: false }) };
    return JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: 'recued-core/inspect-web-page' }],
      content: { chat_tail: [], user_message: request },
      prior_tool_calls: [call(inspection(observation))],
    }).body);
  };
  const question = 'Read the definitions for East dock, then West dock.';
  const sent = prompt('<ul>' + entries + '</ul>', question);
  expect(sent.browser_context.pages[0].titles_in_request_order).toEqual([
    { label: 'East dock', title_attribute: 'Access check' },
    { label: 'West dock', title_attribute: 'Anchor clearance' },
  ]);
  const original = sent.prior_tool_calls[0].result.output.render[0].data.field_evidence;
  expect(original.items[0].fields.title_attribute.value).toBe('Anchor clearance');
  const ambiguous = prompt('<ul>' + entries + row('East dock', 'Alternate check') + '</ul>', question);
  expect(ambiguous.browser_context.pages[0]).not.toHaveProperty('titles_in_request_order');
  const partialLabel = prompt('<ul>' + entries + '</ul>', 'Read the definitions for East dockside and West dock.');
  expect(partialLabel.browser_context.pages[0]).not.toHaveProperty('titles_in_request_order');
});

it('keeps duplicate control names bound to their observed inline or separately readable frame', () => {
  const html = '<button ref="e1">Review</button><iframe title="Department"><button ref="e2">Review</button>'
    + '<iframe title="Current intake"><button ref="e3">Review</button></iframe>'
    + '<iframe title="Partner intake" page="7:PARTNER"></iframe></iframe>';
  const targets = read(html).interaction_targets;
  expect(isBrowserInteractionTargets(targets)).toBe(true);
  expect(targets.items.map(({ ref, frame_path }) => ({ ref, frame_path }))).toEqual([
    { ref: 'e1', frame_path: [] }, { ref: 'e2', frame_path: ['Department'] },
    { ref: 'e3', frame_path: ['Department', 'Current intake'] },
  ]);
  expect(targets.frame_documents).toEqual([{ frame_path: ['Department', 'Partner intake'], page: '7:PARTNER' }]);
});

it('focuses a named embedded document without offering parent controls as its targets', () => {
  const root = '<label for="contact">Contact</label><input id="contact" ref="e1">'
    + '<iframe title="Partner intake" page="7:PARTNER"></iframe>';
  const prompt = (html: string, user_message: string) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }, { recipe_slug: 'recued-core/inspect-web-page' }],
    content: { chat_tail: [], user_message }, prior_tool_calls: [call(inspection(read(html)))],
  }).body);
  const explicit = 'Enter the contact inside the embedded Partner intake.';
  const focused = prompt(root, explicit);
  expect(focused.browser_context.pages[0].frame_to_inspect).toMatchObject({
    frame_path: ['Partner intake'], inspect: { page: '7:PARTNER' },
  });
  expect(focused.browser_context.pages[0]).not.toHaveProperty('interaction_targets');
  expect(focused.prior_tool_calls[0].result.output.render[0].data.interaction_targets.items[0].ref).toBe('e1');
  expect(prompt(root, 'Read the title of Partner intake.').browser_context.pages[0]).not.toHaveProperty('frame_to_inspect');
  const ambiguous = root + '<iframe title="Partner intake" page="7:OTHER"></iframe>';
  expect(prompt(ambiguous, explicit).browser_context.pages[0]).not.toHaveProperty('frame_to_inspect');
});

it('offers the single visible native output as a literal value for an exact-text request', () => {
  const render = (markup: string, user_message: string) => {
    const observation = { ...read(markup), field_evidence: browserFieldEvidence(markup, { whole: true, truncated: false }) };
    return JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: 'recued-core/inspect-web-page' }],
      content: { chat_tail: [], user_message }, prior_tool_calls: [call(inspection(observation))],
    }).body).browser_context.pages[0];
  };
  const output = '<h1>Shipment status</h1><output>Authorized: A-17</output>';
  expect(render(output, 'Copy the status exactly as shown.').visible_output).toMatchObject({
    tag: 'output', source: 'textContent', value: 'Authorized: A-17',
  });
  expect(render(output + '<output>Previous: A-16</output>', 'Copy the status exactly as shown.')).not.toHaveProperty('visible_output');
  const vacant = '<output aria-label="Current result"></output>';
  expect(render(vacant, 'Copy the status exactly as shown.')).not.toHaveProperty('visible_output');
  expect(render(vacant + output, 'Copy the status exactly as shown.')).not.toHaveProperty('visible_output');
  expect(render(output, 'Explain what the page shows.')).not.toHaveProperty('visible_output');
});

it('reports a blank requested output after delivery or an observed manual handoff', () => {
  const ask = 'Use Release parcel and return the new dispatch code.';
  const control = '<button type="button" ref="e1">Release parcel</button>';
  const observe = (outline: string, code = '', buttons = control) => {
    const html = '<main>' + buttons + '<output aria-label="Current dispatch code">' + code + '</output></main>';
    return { ...read(html), outline, field_evidence: browserFieldEvidence(html, { whole: true, truncated: false }) };
  };
  const current = (calls: ChatPriorToolCall[], user_message = ask) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    content: { chat_tail: [], user_message }, prior_tool_calls: calls,
  }).body).browser_context.pages[0];
  const blank = observe('Waiting for dispatch.\nArchived dispatch code A-16');
  const opening = call(inspection(blank));
  expect(current([opening])).not.toHaveProperty('unconfirmed_output');
  const manual = observe('Click Release parcel yourself in the browser.');
  expect(current([call(inspection(manual))]).unconfirmed_output).toEqual({
    label: 'Current dispatch code', state: 'unconfirmed', source: 'textContent',
    report: 'No new dispatch code was confirmed.', manual_control: 'Release parcel',
  });
  expect(current([call(inspection(observe('Do not click Release parcel yourself.')))]))
    .not.toHaveProperty('unconfirmed_output');
  expect(current([call(inspection(observe(manual.outline, '', control + control.replace('e1', 'e2'))))]))
    .not.toHaveProperty('unconfirmed_output');
  const postAction = post(blank, page);
  const clicked = call({ recipe_id: 'act-on-web-page', success: true, browser_state: postAction, output: { render: [
    { type: 'json', data: { post_action: postAction, tabs: [{ page, url, reads: [{ ...blank, step: 2 }] }] } },
  ] } }, { page, steps: [{ do: 'click', ref: 'e1' }, { do: 'read', form: 'outline' }] }, 'act-on-web-page');
  expect(current([opening, clicked]).unconfirmed_output).toEqual({
    label: 'Current dispatch code', state: 'unconfirmed', source: 'textContent', report: 'No new dispatch code was confirmed.',
  });
  expect(current([opening, clicked], 'Return the new tracking number.')).not.toHaveProperty('unconfirmed_output');
  const issued = call(inspection(observe('The parcel was released.', 'A-17')));
  expect(current([opening, clicked, issued])).not.toHaveProperty('unconfirmed_output');
});

it('grounds partial rich-text edits in editable children and leaves ambiguous or read-only text out', () => {
  const html = '<div ref="e1" id="note" contenteditable="true"><b>Notice</b><p>First paragraph</p>'
    + '<p>Another paragraph with <time>3:30</time> and a <span contenteditable="false"><em>locked note</em></span></p></div>';
  expect(browserEditorTextTargets(html)).toEqual([{ text: 'Notice', selector: '#note b' }, { text: '3:30', selector: '#note time' }]);
});

it('presents current playback evidence for the observed media source', () => {
  const player = (ref: string, address: string, position: number, playback: string) =>
    `<video ref="${ref}" controls aria-label="Player" data-recued-media-state="paused"
      data-recued-media-current="${position}s" data-recued-media-rate="1" ${playback}
      data-recued-media-current-source="${address}"></video>`;
  const view = (...players: string[]) => {
    const html = '<main>' + players.join('') + '</main>';
    return call(inspection({ ...read(html), field_evidence: browserFieldEvidence(html, { whole: true, truncated: false }) }));
  };
  const existing = view(player('e1', '/intro.webm', 30, 'data-recued-media-played="0–30s"'));
  const current = view(
    player('e1', '/report.webm', 30, 'data-recued-media-played-empty="true" '
      + 'data-recued-media-continuous-playback="0s" data-recued-media-observed-seek="true"'),
    player('e2', '/second.webm', 26, 'data-recued-media-played="0–26s" data-recued-media-continuous-playback="13s"'),
    player('e3', '/legacy.webm', 19, 'data-recued-media-played="2–9s | 15–19s"'),
  );
  const prompt = (user_message: string) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/inspect-web-page' }],
    content: { chat_tail: [], user_message },
    prior_tool_calls: [existing, current],
    deduplicate_browser_reads: true,
  }).body).browser_context.pages[0];
  const context = prompt('Verify the report playback.');
  expect(context.source_call).toBe(2);
  expect(context.media_playback.players).toEqual([
    { kind: 'video', label: 'Player', loaded_source: '/report.webm', ref: 'e1', state: 'paused', position_seconds: 30,
      rate: 1, played_media_ranges: [], observed_continuous_playback_seconds: 0, observed_seek: true },
    { kind: 'video', label: 'Player', loaded_source: '/second.webm', ref: 'e2', state: 'paused', position_seconds: 26,
      rate: 1, played_media_ranges: [[0, 26]], observed_continuous_playback_seconds: 13 },
    { kind: 'video', label: 'Player', loaded_source: '/legacy.webm', ref: 'e3', state: 'paused', position_seconds: 19,
      rate: 1, played_media_ranges: [[2, 9], [15, 19]], longest_played_range_seconds: 7 },
  ]);
  expect(prompt('Read the page title.')).not.toHaveProperty('media_playback');
});

it('offers the requested screenshot of a named player using the current paused observation', () => {
  const user_message = 'Verify at least 25 continuous seconds of the Coast briefing playback. Then pause and attach a screenshot of the player named coast.png.';
  const screenshot = 'recued-core/save-web-screenshot';
  const observe = (span: number, state = 'paused', ref = 'e2') => {
    const html = `<main><video ref="${ref}" aria-label="Coast briefing" controls data-recued-media-state="${state}"
      data-recued-media-current="${span}s" data-recued-media-continuous-playback="${span}s"
      data-recued-media-current-source="/coast.webm"></video></main>`;
    return { ...read(html), field_evidence: browserFieldEvidence(html, { whole: true, truncated: false }) };
  };
  const current = (prior_tool_calls: ChatPriorToolCall[], request = user_message, offered = true) =>
    JSON.parse(composeChatMainTurnPromptParts({
      native_browser_page_key: 'f'.repeat(32),
      available_tools: [{ recipe_slug: 'recued-core/inspect-web-page' }, ...(offered ? [{ recipe_slug: screenshot }] : [])],
      content: { chat_tail: [], user_message: request }, prior_tool_calls,
    }).body).browser_context.pages[0];
  const done = call(inspection(observe(27)));
  const view = current([done]);
  expect(view.media_playback.screenshot.args).toEqual({ page: view.page, ref: 'e2', capture: 'element', filename: 'coast.png' });
  expect(view.media_playback.screenshot.tool).toBe(screenshot);
  expect(current([call(inspection(observe(0)))]).media_playback).not.toHaveProperty('screenshot');
  expect(current([call(inspection(observe(27, 'playing')))]).media_playback).not.toHaveProperty('screenshot');
  expect(current([done], user_message, false).media_playback).not.toHaveProperty('screenshot');
  expect(current([done], user_message.replace('the player named', 'the full page named')).media_playback)
    .not.toHaveProperty('screenshot');
  const alreadySaved = call({ recipe_id: 'save-web-screenshot', success: true, output: { render: [] } },
    { page, ref: 'e2', capture: 'page', filename: 'coast.png' }, 'save-web-screenshot');
  expect(current([done, alreadySaved]).media_playback).not.toHaveProperty('screenshot');
});

it('keeps playback readings from the same document after the last action in a batch', () => {
  const scope = (step: number, selector: string, ref: string, seconds: number) => {
    const html = `<video ref="${ref}" controls data-recued-media-state="paused" data-recued-media-current="${seconds}s"
      data-recued-media-current-source="/${ref}.webm" data-recued-media-continuous-playback="${seconds}s"></video>`;
    const view = read(html);
    return { ...view, step, read_state: { ...view.read_state,
      scope: { kind: 'element', form: 'outline', selector, first_match: true, matched_count: 1, selected_index: 1 } },
    field_evidence: browserFieldEvidence(html, { whole: false, truncated: false }) };
  };
  const reads = [
    scope(1, '#old', 'e1', 45), scope(3, '#current', 'e2', 0),
    scope(4, '#other', 'e3', 26), scope(5, '#other', 'e3', 28),
  ];
  const result = { recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { tabs: [{ page, url, reads }] } }] } };
  const steps = [
    { do: 'read', selector: '#old' }, { do: 'click', selector: '#change' }, { do: 'read', selector: '#current' },
    { do: 'read', selector: '#other' }, { do: 'read', selector: '#other' },
  ];
  const first = call(result, { page, steps }, 'act-on-web-page');
  const context = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
    content: { chat_tail: [], user_message: 'Verify uninterrupted playback.' }, prior_tool_calls,
  }).body).browser_context.pages[0];
  expect(context([first]).media_playback.players.map(({ ref, step, observed_continuous_playback_seconds }: {
    ref: string; step: number; observed_continuous_playback_seconds: number;
  }) => [ref, step, observed_continuous_playback_seconds])).toEqual([['e2', 3, 0], ['e3', 5, 28]]);
  expect(context([first, call(inspection(read(landing, '7:NEW')))])).not.toHaveProperty('media_playback');
});

it('exposes the observed selector of a labelled board lane when the capture includes drag sources', () => {
  const html = '<section id="queue" aria-labelledby="heading"><h2 id="heading">Queue</h2>'
    + '<ul><li ref="e1" draggable="true">Card</li></ul></section><section id="ready" aria-label="Ready"></section>';
  const targets = browserInteractionTargets(html, { whole: true, truncated: false });
  expect(isBrowserInteractionTargets(targets)).toBe(true);
  expect(targets.drag_destinations).toEqual([{ label: 'Queue', selector: '#queue' }, { label: 'Ready', selector: '#ready' }]);
});

it('offers selection extension on the observed text without board drag guidance', () => {
  const prose = '<p ref="e1" data-recued-drag-selection data-recued-selected-text="Bay">Bay is clear.</p>';
  const context = (html: string) => JSON.parse(packet([call(inspection(read(html)))]).body).browser_context.pages[0];
  const pageContext = context(prose);
  expect(pageContext.interaction_targets.items).toMatchObject([{ ref: 'e1', actions: ['click', 'drag'], drag_selection: true }]);
  expect(pageContext.selection_context).toContain('do:click, modifiers:["Shift"], and point');
  expect(pageContext).not.toHaveProperty('drag_context');
  const mixed = context(prose + '<div ref="e2" draggable="true">Review card</div>');
  expect(mixed).toHaveProperty('selection_context');
  expect(mixed).toHaveProperty('drag_context');
});

it('separates links from actual fields without copying field values, and keeps fields before a large menu', () => {
  const menu = '<nav>' + Array.from({ length: 25 }, (_, i) => `<a ref="e${i + 100}">Menu ${i}</a>`).join('') + '</nav>';
  const target = browserInteractionTargets(menu + form, { whole: true, truncated: false });
  expect(isBrowserInteractionTargets(target)).toBe(true);
  expect(target).toMatchObject({ captured_editable_fields: 2, items_complete: false });
  expect(target.items.slice(0, 3)).toMatchObject([
    { ref: 'e23', tag: 'input', type: 'text', label: 'Email address', actions: ['type'] },
    { ref: 'e25', tag: 'input', type: 'password', label: 'password', actions: ['type'] },
    { ref: 'e26', tag: 'button', type: 'submit', label: 'Login', actions: ['click'] },
  ]);
  expect(JSON.stringify(target)).not.toContain('PRIVATE-');
  expect(JSON.stringify(target).length).toBeLessThanOrEqual(BROWSER_INTERACTION_TARGETS_CHARS);
  expect(browserInteractionTargets(menu + landing, { whole: true, truncated: false }).items[0]).toMatchObject({ ref: 'e24', actions: ['click'] });
  expect(browserInteractionTargets(landing, { whole: true, truncated: false })).toMatchObject({
    captured_editable_fields: 0, items: [{ ref: 'e24', tag: 'a', label: 'Login', actions: ['click'] }],
  });
});

it('keeps a submit before reset in a crowded form and offers a current-document submit/read batch without field values', () => {
  const html = '<main><form>' + Array.from({ length: 11 }, (_, i) => `<input ref="e${i + 1}" placeholder="Field ${i}"`
    + (i === 0 ? ' type="password" value="PRIVATE"' : '') + '>').join('')
    + '<button ref="e12" type="reset">Reset</button><button ref="e13" type="submit">Send</button></form></main>';
  const sent = JSON.parse(packet([call(inspection(read(html)))]).body).browser_context;
  const targets = sent.pages[0].interaction_targets;
  expect(targets.captured_editable_fields).toBe(11);
  expect(targets.items.map((item: { ref: string }) => item.ref)).toEqual([...Array.from({ length: 11 }, (_, i) => `e${i + 1}`), 'e13']);
  const example = targets.items.at(-1).call_example;
  expect(example.args).toEqual({ page, steps: [{ do: 'click', ref: 'e13' }, { do: 'read', form: 'outline' }] });
  expect(parseBrowserActSteps(example.args.steps, { page }).ok).toBe(true);
  expect(JSON.stringify(sent).length).toBeLessThanOrEqual(6_000);
  expect(JSON.stringify(sent)).not.toContain('PRIVATE');
});

it('retains literal attributes and modal/disabled scope, including the first-legend exception', () => {
  const html = '<input ref="e1"><div role="dialog" aria-modal="true"><fieldset disabled><legend><input ref="e2"></legend><input ref="e3"></fieldset>'
    + '<textarea ref="e4" readonly>PRIVATE-TEXT</textarea><div ref="e5" contenteditable="plaintext-only">PRIVATE-EDITOR</div>'
    + '<span ref="e6" role="combobox" aria-label="Category"></span><select ref="e7"><option>Work</option></select>'
    + '<input ref="e8" type="text" hidden><input ref="e9" type="checkbox" readonly></div>';
  const out = browserInteractionTargets(html, { whole: true, truncated: false });
  expect(out.scope).toBe('dialog');
  expect(out.items.map(item => item.ref)).not.toContain('e1');
  expect(out.items.map(item => item.ref)).not.toContain('e8');
  expect(out.items.find(item => item.ref === 'e2')).toMatchObject({ actions: ['type'] });
  expect(out.items.find(item => item.ref === 'e2')).not.toHaveProperty('type');
  expect(out.items.find(item => item.ref === 'e3')).toMatchObject({ disabled: true, actions: [] });
  expect(out.items.find(item => item.ref === 'e4')).toMatchObject({ readonly: true, actions: [] });
  expect(out.items.find(item => item.ref === 'e5')).toMatchObject({ contenteditable: 'plaintext-only', actions: ['type'] });
  expect(out.items.find(item => item.ref === 'e6')).toMatchObject({ tag: 'span', role: 'combobox', actions: ['click'] });
  expect(out.items.find(item => item.ref === 'e7')).toMatchObject({ tag: 'select', actions: ['type'] });
  expect(out.items.find(item => item.ref === 'e9')).toMatchObject({ type: 'checkbox', actions: ['type'] });
  expect(JSON.stringify(out)).not.toContain('PRIVATE-');
});

it('keeps duplicate record actions associated with their titles across record order changes and a nested dialog', () => {
  const record = (title: string, n: number, modal = '') => `<div><div><div></div><div>${title}</div><input ref="e${n}" type="checkbox">`
    + `<a ref="e${n + 1}">View</a><button ref="e${n + 2}">Edit</button><button ref="e${n + 3}">Remove</button>${modal}</div></div>`;
  const heading = '<main><input ref="e1" placeholder="Search">' + Array.from({ length: 10 }, (_, i) => `<button ref="e${70 + i}">Filter ${i}</button>`).join('');
  const alpha = record('Alpha record', 10), beta = record('Beta record', 20);
  for (const cards of [alpha + beta, beta + alpha]) {
    const out = browserInteractionTargets(heading + '<div>' + cards + '</div></main>', { whole: true, truncated: false });
    expect(isBrowserInteractionTargets(out)).toBe(true);
    for (const [ref, label] of [['e12', 'Alpha record'], ['e22', 'Beta record']]) {
      const action = out.items.find(item => item.ref === ref)!;
      expect(action).toMatchObject({ label: 'Edit', actions: ['click'] });
      expect(out.contexts!.find(context => context.id === action.context)?.label).toBe(label);
    }
    expect(out.contexts!.find(context => context.position === 1)?.label).toBe(cards.startsWith(alpha) ? 'Alpha record' : 'Beta record');
  }
  const modal = '<div role="dialog" aria-modal="true"><h5>Edit item</h5><input ref="e40" value="PRIVATE-TITLE">'
    + '<input ref="e41" type="password" value="PRIVATE-PASSWORD"><button ref="e42" type="submit">Save</button></div>';
  const out = browserInteractionTargets('<main><div>' + record('Beta record', 20, modal) + alpha + '</div></main>', { whole: true, truncated: false });
  expect(out.scope).toBe('dialog');
  expect(out.items.map(item => item.ref)).toEqual(['e40', 'e41', 'e42']);
  expect(out.items.every(item => out.contexts!.find(context => context.id === item.context)?.label === 'Beta record')).toBe(true);
  expect(JSON.stringify(out)).not.toContain('PRIVATE-');
});

it('uses one ordered record for nested list/article wrappers and prioritizes its heading link despite a longer title attribute', () => {
  const html = '<main><h1>Results</h1><ol>' + ['First', 'Second', 'Third'].map((label, i) => `<li><article>`
    + `<a ref="e${i * 3 + 1}"><img alt="${label}"></a><h3><a ref="e${i * 3 + 2}" title="${label} complete title">${label} ...</a></h3>`
    + `<button ref="e${i * 3 + 3}">Buy</button></article></li>`).join('') + '</ol></main>';
  const out = browserInteractionTargets(html, { whole: true, truncated: false });
  expect(isBrowserInteractionTargets(out)).toBe(true);
  expect(out.items.slice(0, 3).map(item => item.ref)).toEqual(['e2', 'e5', 'e8']);
  expect(out.contexts!.map(context => [context.label, context.position])).toEqual([['First ...', 1], ['Second ...', 2], ['Third ...', 3]]);
  expect(out.headings).toEqual(['Results']);
});

it('keeps literal rank and title/ref associations ahead of navigation without sorting by score', () => {
  const nav = '<nav>' + Array.from({ length: 20 }, (_, i) => `<a ref="e${100 + i}">Navigation ${i}</a>`).join('') + '</nav>';
  const html = nav + '<table><tbody><tr><td>1.</td><td><a ref="e1"></a></td><td><a ref="e2">First ranked item</a></td></tr>'
    + '<tr><td></td><td colspan="2">3 points by <a ref="e3">User one</a><a ref="e4">2 comments</a></td></tr>'
    + '<tr><td>2.</td><td><a ref="e5"></a></td><td><a ref="e6">Higher score item</a></td></tr>'
    + '<tr><td></td><td colspan="2">900 points by <a ref="e7">User two</a><a ref="e8">100 comments</a></td></tr></tbody></table>';
  const sent = JSON.parse(packet([call(inspection(read(html)))]).body).browser_context.pages[0].interaction_targets;
  expect(sent.items[0]).toMatchObject({ ref: 'e2', label: 'First ranked item', target: { page, ref: 'e2' } });
  expect(sent.contexts.find((context: { ordinal?: string }) => context.ordinal === '1.')).toMatchObject({ label: 'First ranked item' });
  expect(sent.contexts.find((context: { ordinal?: string }) => context.ordinal === '2.')).toMatchObject({ label: 'Higher score item' });
  expect(sent.contexts).toHaveLength(2);
});

it('does not infer a portalled dialog record, invent field values, or accept a dangling context reference', () => {
  const html = '<main><article><h3>Alpha</h3><button ref="e1">Edit</button></article>'
    + '<article><h3>Beta</h3><button ref="e2">Edit</button></article>'
    + '<div role="dialog" aria-modal="true"><h2>Edit item</h2><input ref="e3" value="PRIVATE">'
    + '<button ref="e4" disabled>Save</button><div contenteditable="true"><h3>PRIVATE-EDITOR</h3></div></div>'
    + '<footer><h2>Unrelated footer</h2></footer></main>';
  const out = browserInteractionTargets(html, { whole: true, truncated: false, loading: true });
  expect(isBrowserInteractionTargets(out)).toBe(true);
  expect(out).toMatchObject({ scope: 'dialog', source_complete: false, headings: ['Edit item'] });
  expect(out).not.toHaveProperty('contexts');
  expect(out.items.every(item => item.context === undefined)).toBe(true);
  expect(out.items.find(item => item.ref === 'e4')).toMatchObject({ disabled: true, actions: [] });
  expect(JSON.stringify(out)).not.toContain('PRIVATE');
  expect(isBrowserInteractionTargets({ ...out, items: [{ ...out.items[0], context: 'g1' }] })).toBe(false);
  expect(isBrowserInteractionTargets({ ...out, contexts: [{ id: 'g1', kind: 'item', label: 'Alpha', position: 1, value: 'PRIVATE' }] })).toBe(false);
});

it('offers application controls before navigation nested inside main without guessing labels or field values', () => {
  const navigation = '<nav>' + Array.from({ length: 20 }, (_, i) => `<a ref="e${100 + i}">Crumb ${i}</a>`).join('') + '</nav>';
  const html = '<main>' + navigation + '<a ref="e1">Enter workspace</a><a ref="e2">Enroll</a><a ref="e3">Recover access</a></main>';
  const sent = JSON.parse(packet([call(inspection(read(html, page, true)))]).body);
  const items = sent.browser_context.pages[0].interaction_targets.items;
  expect(items.slice(0, 3).map((item: { ref: string }) => item.ref)).toEqual(['e1', 'e2', 'e3']);
  expect(sent.browser_context.pages[0].interaction_targets).toMatchObject({ captured_clickable_controls: 23, items_complete: false });
  for (const item of items.slice(0, 3)) {
    expect(item.call_example.args).toEqual({ page, steps: [{ do: 'click', ref: item.ref }, { do: 'read', form: 'outline' }] });
    expect(parseBrowserActSteps(item.call_example.args.steps).ok).toBe(true);
  }
  expect(JSON.stringify(sent.browser_context).length).toBeLessThanOrEqual(6_000);
});

it('keeps positive loading targets incomplete, bounds unsafe sources and rejects malformed counters or extra data', () => {
  const loading = browserInteractionTargets(form, { whole: true, truncated: false, loading: true });
  expect(loading).toMatchObject({ source_complete: false, captured_editable_fields: 2 });
  expect(isBrowserInteractionTargets(loading)).toBe(true);
  expect(browserInteractionTargets(form, { whole: false, truncated: true })).toMatchObject({ scope: 'region', source_complete: false });
  expect(browserInteractionTargets('x'.repeat(600_001), { whole: true, truncated: false })).toMatchObject({ source_complete: false, items_complete: false });
  expect(isBrowserInteractionTargets({ ...loading, captured_editable_fields: 0 })).toBe(false);
  expect(isBrowserInteractionTargets({ ...loading, items: [{ ...loading.items[0], value: 'PRIVATE' }] })).toBe(false);
  const link = browserInteractionTargets(landing, { whole: true, truncated: false });
  expect(isBrowserInteractionTargets({ ...link, captured_editable_fields: 1, captured_clickable_controls: 0,
    items: [{ ...link.items[0], actions: ['type'] }] })).toBe(false);
});

it('carries a real adapter/engine inspection to native current-page facts and MCP without another dispatch', async () => {
  const dispatch = vi.fn(async (_request: DispatchRequest): Promise<DispatchOutcome> => ({ kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
    result: { command_id: 'c', status: 'ok', duration_ms: 1, bridge_version: '0.0.12', idempotency_key_seen: false,
      outputs: { page, url, title: 'App', html: landing, truncated: false, loading: true } } }));
  const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(), getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }),
    manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null } });
  const recipe: RecipeDefinition = { recipe_id: 'inspect-web-page', version: 1, ttl: 0,
    metadata: { name: 'Inspect', description: 'Fixture', author: 'recued-core', supported_platforms: [] }, variables: {}, prefetch_steps: [],
    steps: [{ id: 'inspect', ingredient: 'dom-inspect', input: { page, target: '*://*/*', form: 'outline' } }],
    output: { render: [{ type: 'json', source: 'step.inspect' }] } };
  const context: ExecutionContext = { recipe, stores: { vault: {}, config: {}, context: {}, meta: {}, step: {} },
    ingredientExecutor: (slug, input) => adapter({ slug, input, risk_tier: 'read', output: {} }) };
  const run = await executeRecipe(context), before = JSON.stringify(run);
  const sent = JSON.parse(packet([call(run)]).body);
  expect(sent.browser_context.collection_limits).toEqual({ max_pages: BROWSER_COLLECT_MAX_PAGES,
    max_items: BROWSER_COLLECT_MAX_ITEMS, max_seconds: BROWSER_COLLECT_MAX_SECONDS });
  expect(sent.browser_context.pages).toMatchObject([{ page, source_call: 1, read_state: { loading: true, complete: false },
    typing_context: { observed_editable_fields: 0, type_step_supported_by_capture: false, capture_only: true },
    interaction_targets: { source_complete: false, captured_editable_fields: 0, items: [{ ref: 'e24', actions: ['click'] }] } }]);
  const navigation = sent.browser_context.pages[0].interaction_targets.items[0].call_example;
  expect(navigation).toEqual({ tool: 'recued-core/act-on-web-page', args: { page, steps: [{ do: 'click', ref: 'e24' }, { do: 'read', form: 'outline' }] } });
  expect(parseBrowserActSteps(navigation.args.steps, { page: navigation.args.page }).ok).toBe(true);
  const mcp = JSON.parse(JSON.stringify(projectRunResultForAgent(run)));
  expect(mcp.output.render[0].data).toHaveProperty('interaction_targets.items.0.actions', ['click']);
  expect(dispatch).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(run)).toBe(before);
});

it('uses the new owning document after navigation and never replaces it with its starting URL', () => {
  const state = post();
  const run = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: { post_action: state } }] } };
  const calls = [call(inspection()), call(run, { page: url, steps: [{ do: 'click', ref: 'e24' }] }, 'act-on-web-page')];
  const sent = JSON.parse(packet(calls).body);
  expect(sent.browser_context.pages).toHaveLength(1);
  expect(sent.browser_context.pages[0]).not.toHaveProperty('typing_context');
  expect(sent.browser_context.pages[0]).toMatchObject({ page: '7:LOGIN', source_call: 2,
    interaction_targets: { items: expect.arrayContaining([expect.objectContaining({ ref: 'e23', type: 'text', actions: ['type'],
      target: { page: '7:LOGIN', ref: 'e23' } })]) } });
  const fields = sent.browser_context.pages[0].interaction_targets.items;
  const secret = fields.find((item: { ref: string }) => item.ref === 'e25').call_example;
  const submit = fields.find((item: { ref: string }) => item.ref === 'e26').call_example;
  expect(secret).toEqual({ tool: 'recued-core/act-on-web-page', args: { page: '7:LOGIN', steps: [{ do: 'type', ref: 'e25', secret: 'password' }] } });
  expect(submit.args).toEqual({ page: '7:LOGIN', steps: [{ do: 'click', ref: 'e26' }, { do: 'read', form: 'outline' }] });
  expect(parseBrowserActSteps(secret.args.steps, { page: secret.args.page }).ok).toBe(true);
  expect(fields.find((item: { ref: string }) => item.ref === 'e23')).not.toHaveProperty('call_example');
  expect(JSON.stringify(sent.browser_context)).not.toContain('PRIVATE-');
  expect(sent.prior_tool_calls[0].result.output.render[0].data.read_state.context.current_for_controls).toBe(false);
});

it('binds enabled native choices to current action targets and leaves disabled selections out of the enabled options', () => {
  const prior = '<select ref="e1"><option selected>Prior selection</option></select>';
  const cutoff = 'pilot\u202fplus';
  const updated = '<select ref="e1" aria-label="Permit"><option disabled selected>Archived</option>'
    + '<option value="' + cutoff + '">Pilot plus</option><option disabled>Retired</option></select>'
    + '<input ref="e2" type="checkbox" aria-label="Notify" checked>'
    + '<select ref="e3" disabled><option>Disabled control</option></select>'
    + '<input ref="e4" type="password" value="PRIVATE-CHOICE">';
  const observation = (html: string, loading = false) => ({ ...read(html, page, loading),
    control_evidence: browserControlEvidence(html, { whole: true, truncated: false }) });
  const result = { recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { post_action: post(observation(updated), page) } }] } };
  const history = [call(inspection(observation(prior))),
    call(result, { page, steps: [{ do: 'type', ref: 'e1', value: 'Pilot plus' }] }, 'act-on-web-page')];
  const context = JSON.parse(packet(history).body).browser_context;
  expect(context.pages[0]).toMatchObject({ source_call: 2, page, choice_note: expect.stringContaining('changes dependent choices'),
    interaction_targets: { items: expect.arrayContaining([
      expect.objectContaining({ ref: 'e1', target: { page, ref: 'e1' }, choice_state: {
        enabled_options: [{ value: cutoff, label: 'Pilot plus' }], options_complete: true, disabled_selected_labels: ['Archived'],
        alternative_steps: [{ do: 'type', ref: 'e1', value: cutoff }],
      } }),
      expect.objectContaining({ ref: 'e2', choice_state: { checked: true, alternative_steps: [{ do: 'type', ref: 'e2', value: 'false' }] } }),
    ]) } });
  expect(context.pages[0].interaction_targets.items.filter((item: { choice_state?: unknown }) => item.choice_state)).toHaveLength(2);
  const contextText = JSON.stringify(context);
  for (const withheld of ['Prior selection', 'Retired', 'PRIVATE-CHOICE']) expect(contextText).not.toContain(withheld);
  const loading = JSON.parse(packet([...history, call(inspection(observation(updated, true)))]).body).browser_context;
  expect(loading.pages[0].read_state.loading).toBe(true);
  expect(JSON.stringify(loading)).not.toContain('choice_state');
});

it('keeps same-document controls after a scoped read only while the control observation is current', () => {
  const controls = '<select ref="e1"><option selected>Local</option><option>Express</option></select>'
    + '<input ref="e2" type="checkbox" aria-label="Weekend">';
  const opening = call(inspection({ ...read(controls), control_evidence: browserControlEvidence(controls, { whole: true, truncated: false }) }));
  const scoped = (target = page) => {
    const value = read('<p>Estimate</p>', target);
    const selector = '#estimate';
    const read_state: BrowserReadState = { ...value.read_state, scope: { kind: 'element', form: 'outline', selector } };
    const region = { ...value, read_state };
    return call({ ...inspection(region), recipe_id: 'read-web-element' }, { page: target, selector }, 'read-web-element');
  };
  const context = (calls: ChatPriorToolCall[]) => JSON.parse(packet(calls).body).browser_context.pages[0];
  expect(context([opening, scoped()])).toMatchObject({
    source_call: 2, page, read_state: { scope: { kind: 'element' } },
    controls_observation: { source_call: 1, observation_id: 'c1:r1' },
    interaction_targets: { items: expect.arrayContaining([
      expect.objectContaining({ target: { page, ref: 'e1' }, choice_state: expect.objectContaining({
        alternative_steps: [{ do: 'type', ref: 'e1', value: 'Express' }],
      }) }),
      expect.objectContaining({ target: { page, ref: 'e2' }, choice_state: expect.objectContaining({
        alternative_steps: [{ do: 'type', ref: 'e2', value: 'true' }],
      }) }),
    ]) },
  });

  const write = call({ ...inspection(), recipe_id: 'act-on-web-page', output: { render: [] } },
    { page, steps: [{ do: 'type', ref: 'e1', value: 'Express' }] }, 'act-on-web-page');
  expect(context([opening, write, scoped()])).not.toHaveProperty('controls_observation');
  expect(context([opening, scoped('7:NEW-DOCUMENT')])).not.toHaveProperty('controls_observation');
});

it('offers observed selectors from a terminal native form read after a form change', () => {
  const formRead = { step: 2, data_format: 'form_data', entries: [{ name: 'mode', value: 'business' }], complete: false,
    form_controls: { complete: true, items: [
      { name: 'reference', type: 'text', disabled: false, selector: '#observed-reference' },
      { name: 'account', type: 'text', disabled: true, selector: '#account' },
    ] } };
  const formCapture = call({ recipe_id: 'act-on-web-page', success: true, errors: [],
    output: { render: [{ type: 'json', data: { done: 2, of: 2, tabs: [{ page, url, reads: [formRead] }] } }] } },
    { page, steps: [{ do: 'type', ref: 'e1', value: 'business' }, { do: 'read', selector: '#native', data_format: 'form_data' }] }, 'act-on-web-page');
  expect(JSON.parse(packet([formCapture]).body).browser_context.pages[0]).toMatchObject({
    page, url, source_call: 1, native_form: { step: 2, fields: formRead.form_controls.items,
      visible_controls_complete: true, preview_complete: false },
  });
  expect(JSON.parse(packet([formCapture, call(inspection())]).body).browser_context.pages[0]).not.toHaveProperty('native_form');
});

it('keeps the selected and enabled values for a configuration of several native selects', () => {
  const controls = '<select ref="e1"><option selected>North</option><option>South</option></select>'
    + '<select ref="e2"><option selected>Daily</option><option>Monthly</option></select>';
  const opening = call(inspection({ ...read(controls), control_evidence: browserControlEvidence(controls, { whole: true, truncated: false }) }));
  const [observed] = JSON.parse(packet([opening]).body).browser_context.pages;
  expect(observed.choice_note).toContain('one configuration');
  const choices = observed.interaction_targets.items.map((item: { choice_state?: unknown }) => item.choice_state);
  expect(choices).toEqual([
    { enabled_options: [{ value: 'North', selected: true }, { value: 'South' }], options_complete: true },
    { enabled_options: [{ value: 'Daily', selected: true }, { value: 'Monthly' }], options_complete: true },
  ]);
});

it('tracks requested configurations through observed settings and the result-producing action', () => {
  const observe = (choice: string, period: string, button: string, tables: number) => {
    const options = (names: string[], selected: string) => names.map(name =>
      '<option' + (name === selected ? ' selected' : '') + '>' + name + '</option>').join('');
    const markup = '<select ref="e1" aria-label="Zone">' + options(['West', 'East'], choice) + '</select>'
      + '<select ref="e2" aria-label="Period">' + options(['Yearly', 'Monthly'], period) + '</select>'
      + '<button ref="e3" type="button">Show totals</button><button ref="e4" type="button">Choose settings</button>';
    const view = { ...read(markup), control_evidence: browserControlEvidence(markup, { whole: true, truncated: false }),
      extraction_targets: { source: 'captured_dom', scope: 'page', source_complete: true, tables_complete: true,
        tables: Array.from({ length: tables }, () => ({ step: { do: 'table', selector: '#totals' } })) } };
    const ref = button === 'Show totals' ? 'e3' : 'e4';
    const after = browserPostActionState({ after_step: 1, action_status: 'acknowledged', check_status: 'not_requested',
      application_outcome: 'unverified', before_page: page, current_page: page, transition: 'same_document',
      target: { source: 'kept_read', ref, tag: 'button', type: 'button', label: button } }, view);
    return call({ recipe_id: 'act-on-web-page', success: true, errors: [], browser_state: after,
      output: { render: [] } }, { page, steps: [{ do: 'click', ref }, { do: 'read' }] }, 'act-on-web-page');
  };
  const first = observe('West', 'Yearly', 'Show totals', 1), later = observe('East', 'Monthly', 'Choose settings', 0);
  const complete = observe('East', 'Monthly', 'Show totals', 1);
  const ask = 'Use Show totals for West with Yearly, then East with Monthly.';
  const prompt = (calls: ChatPriorToolCall[], user_message = ask) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }], content: { chat_tail: [], user_message },
    prior_tool_calls: calls,
  }).body).browser_context;
  const sent = prompt([first, later, later]);
  expect(sent.configuration_views.observations).toMatchObject([
    { source_call: 1, action_label: 'Show totals', tables_in_view: 1,
      choices: [{ field: 'Zone', selected: 'West' }, { field: 'Period', selected: 'Yearly' }] },
    { source_call: 3, action_label: 'Choose settings', tables_in_view: 0,
      choices: [{ field: 'Zone', selected: 'East' }, { field: 'Period', selected: 'Monthly' }] },
  ]);
  expect(prompt([first]).pages[0].configuration_progress.next.args.steps[0]).toMatchObject({ do: 'type', ref: 'e1', value: 'East' });
  expect(sent.pages[0].configuration_progress).toMatchObject({ action: 'Show totals', configurations: [
    { observed_by_call: 1 }, { choices: [{ field: 'Zone', label: 'East' }, { field: 'Period', label: 'Monthly' }] },
  ], next: { args: { page, steps: [{ do: 'click', ref: 'e3' }, { do: 'read', form: 'outline' }] } } });
  expect(prompt([first, later, complete]).pages[0].configuration_progress).not.toHaveProperty('next');
  expect(prompt([first, later], ask + ' Do not use Show totals.').pages[0]).not.toHaveProperty('configuration_progress');
});

it('keeps browsers separate and does not treat unknown delivery, Tier 3 or computed data as current controls', () => {
  const second = read(form, '8:OTHER');
  expect(JSON.parse(packet([call(inspection()), call(inspection(second), { page: second.page })]).body).browser_context.pages).toHaveLength(2);
  const tier3 = { ...call(inspection()), tier: 3 as const };
  expect(JSON.parse(packet([tier3]).body)).not.toHaveProperty('browser_context');
  const fakeData = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: {
    tabs: [{ page, url, reads: [{ ...read(), step: 1 }] }],
  } }] } };
  expect(JSON.parse(packet([call(fakeData, { page, steps: [{ do: 'data', source: 'latest', pipeline: [{ transform: 'count' }] }] }, 'act-on-web-page')]).body)).not.toHaveProperty('browser_context');
  const uncertain = { after_step: 1, action_status: 'uncertain', check_status: 'not_requested', application_outcome: 'unverified',
    before_page: page, transition: 'unknown', view_status: 'unavailable', reason: 'delivery_uncertain' };
  const run = { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'ACTION_DELIVERY_UNCERTAIN', source: { ingredient_slug: 'dom-act' },
    message: 'Delivery uncertain', details: { batch_progress: { total_steps: 1, failed_step: 1, completed_steps: [],
      effects: [{ step: 1, attempted: 1, acknowledged: 0 }], page_state: 'unknown' }, post_action: uncertain } }] };
  expect(JSON.parse(packet([call(inspection()), call(run, { page, steps: [{ do: 'click', ref: 'e24' }] }, 'act-on-web-page')]).body)).not.toHaveProperty('browser_context');
});

it('accepts an empty-computation receipt only from a matching trusted data step with actual returned data', () => {
  const ref = 'data:12345678-1234-1234-1234-123456789abc';
  const value = { step: 1, data_ref: ref, input_source: { data_ref: ref }, kind: 'array', row_count: 0, value: [], source_complete: false };
  const run = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: { data: [value] } }] } };
  const valid = call(run, { steps: [{ do: 'data', source: ref, pipeline: [{ transform: 'slice', start: 0, end: 1 }] }] }, 'act-on-web-page');
  expect(JSON.parse(packet([valid]).body).browser_context).toMatchObject({ pages: [], latest_computation: { source_complete: false } });
  for (const invalid of [
    { ...valid, tier: 3 as const }, { ...valid, tool_name: 'other/act-on-web-page' },
    { ...valid, args: { steps: [{ do: 'click', ref: 'e1' }] } },
    { ...valid, result: { ...run, output: { render: [{ type: 'json', data: { data: [{ ...value, value: undefined }] } }] } } },
    { ...valid, result: { ...run, output: { render: [{ type: 'json', data: { data: [{ ...value, input_source: { data_ref: 'invalid' } }] } }] } } },
  ]) expect(JSON.parse(packet([invalid]).body)).not.toHaveProperty('browser_context');
});

it('deduplicates identical passive views with resolvable same-packet references while preserving every receipt', () => {
  const state = post(), run = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: {
    done: 1, of: 1, post_action: state, tabs: [{ page: state.current_page, url, post_action: structuredClone(state), reads: [] }],
  } }] } };
  const calls = [call(run, { page, steps: [{ do: 'click', ref: 'e24' }] }, 'act-on-web-page')], original = JSON.stringify(calls);
  const compact = packet(calls), full = packet(calls, false), sent = JSON.parse(compact.body);
  const result = sent.prior_tool_calls[0].result;
  expect(result.browser_state.view.interaction_targets).toMatchObject({ captured_editable_fields: 2 });
  expect(result.output.render[0].data).toMatchObject({ done: 1, of: 1, post_action: { action_status: 'acknowledged', view_ref: {
    observation_id: expect.any(String), path: '/prior_tool_calls/0/result/browser_state/view',
  } } });
  const pointer = result.output.render[0].data.post_action.view_ref.path as string;
  expect(pointer.split('/').slice(1).reduce<unknown>((value, key) => value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)[key] : undefined, sent)).toEqual(result.browser_state.view);
  expect(compact.browser_read_context!.snapshot_copies_elided).toBeGreaterThanOrEqual(2);
  expect(compact.body.length).toBeLessThan(full.body.length);
  expect(JSON.stringify(calls)).toBe(original);
  expect(JSON.parse(full.body).prior_tool_calls[0].result.output.render[0].data.post_action).toHaveProperty('view');
});

it('preserves differing passive views and adds no reference after evidence was trimmed away', () => {
  const state = post(), changed = post({ ...read(form, '7:LOGIN'), outline: 'Different view' });
  const run = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: {
    post_action: state, tabs: [{ page: '7:LOGIN', url, post_action: changed, reads: [] }],
  } }] } };
  const sent = JSON.parse(packet([call(run, { page, steps: [{ do: 'click', ref: 'e24' }] }, 'act-on-web-page')]).body);
  expect(sent.prior_tool_calls[0].result.output.render[0].data.tabs[0].post_action.view.outline).toBe('Different view');
  const trimmed = JSON.parse(packet([call({ recipe_id: 'act-on-web-page', success: false, summary: 'Output omitted' }, {}, 'act-on-web-page')]).body);
  expect(trimmed).not.toHaveProperty('browser_context');
  expect(JSON.stringify(trimmed)).not.toContain('view_ref');
});

it('keeps settled history in the reusable prompt prefix when another tab changes its latest targets', () => {
  const first = call(inspection({ ...read(), outline: 'DURABLE-HISTORY-CONTENT' }));
  const a = call(inspection(read(form, '8:OTHER')), { page: '8:OTHER' });
  const b = call(inspection(read(form.replace('Email address', 'Account address'), '8:OTHER')), { page: '8:OTHER' });
  const before = packet([first, a]).body, after = packet([first, b]).body;
  let shared = 0; while (shared < Math.min(before.length, after.length) && before[shared] === after[shared]) shared++;
  expect(before.slice(0, shared)).toContain('DURABLE-HISTORY-CONTENT');
});

const readAndPost = () => {
  const value = { ...read(form, '7:LOGIN'), outline: 'Literal observed form content. '.repeat(30) };
  const state = post(value);
  const run = { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: {
    done: 2, of: 2, post_action: state, tabs: [{ page: value.page, url, post_action: structuredClone(state), reads: [{ ...value, step: 2 }] }],
  } }] } };
  return { value, run, calls: [call(run, { page, steps: [{ do: 'click', ref: 'e24' }, { do: 'read' }] }, 'act-on-web-page')] };
};
const pointed = (packet: unknown, path: string): unknown => path.split('/').slice(1).reduce<unknown>((value, key) =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined, packet);

it('references identical explicit-read fields while retaining independent post-action coverage and receipts', () => {
  const { calls, value } = readAndPost(), original = JSON.stringify(calls);
  const compact = packet(calls), full = packet(calls, false), sent = JSON.parse(compact.body);
  const state = sent.prior_tool_calls[0].result.browser_state;
  expect(state).toMatchObject({ action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh' });
  expect(state.view).not.toHaveProperty('outline');
  expect(pointed(sent, state.view.field_refs.outline.path)).toBe(value.outline);
  expect(state.view.field_refs.outline.observation_id).toBe(sent.prior_tool_calls[0].result.output.render[0].data.tabs[0].reads[0].read_state.context.observation_id);
  expect(state.view.read_state).toMatchObject({ source: 'bridge_read', complete: true, truncated: false });
  expect(sent.browser_context.pages[0].interaction_targets.items[0].target).toEqual({ page: value.page, ref: 'e23' });
  expect(compact.browser_read_context!.field_copies_elided).toBeGreaterThan(0);
  expect(compact.body.length).toBeLessThan(full.body.length);
  expect(JSON.stringify(calls)).toBe(original);
  expect(JSON.parse(full.body).prior_tool_calls[0].result.browser_state.view).not.toHaveProperty('field_refs');
});

it('keeps differing literals, documents, scopes and loading sources instead of referring to a similar read', () => {
  for (const change of ['literal', 'document', 'read_document', 'scope', 'loading', 'computed', 'missing'] as const) {
    const { calls, run } = readAndPost();
    const tab = run.output.render[0]!.data.tabs[0]!;
    if (change === 'literal') tab.reads[0]!.outline += ' Different.';
    if (change === 'document') tab.page = '8:OTHER';
    if (change === 'read_document') tab.reads[0]!.page = '8:OTHER';
    if (change === 'scope') Object.assign(tab.reads[0]!.read_state, { scope: { kind: 'element', form: 'outline', ref: 'e23' } });
    if (change === 'loading') tab.reads[0]!.read_state.loading = true;
    if (change === 'computed') calls[0]!.args = { page, steps: [{ do: 'click', ref: 'e24' }, { do: 'data', pipeline: [{ transform: 'count' }] }] };
    if (change === 'missing') tab.reads = [];
    const sent = JSON.parse(packet(calls).body);
    expect(sent.prior_tool_calls[0].result.browser_state.view.outline, change).toContain('Literal observed form content.');
    expect(sent.prior_tool_calls[0].result.browser_state.view.field_refs?.outline, change).toBeUndefined();
  }
});

it('bounds complete control examples, keeps browsers separate and omits disabled or readonly actions', () => {
  const html = '<main><input ref="e1" type="PASSWORD" value="PRIVATE-PASSWORD">'
    + '<input ref="e2" type="password" readonly><input ref="e3" type="password" disabled>'
    + '<button ref="e4" type="submit" disabled>Save</button><input ref="e5" type="text" value="PRIVATE-TEXT"></main>';
  const one = read(html, 'bridge:one:7:DOC'), two = read(html, 'bridge:two:7:DOC');
  const calls = [call(inspection(one)), call(inspection(two))], original = JSON.stringify(calls);
  const sent = JSON.parse(packet(calls).body);
  expect(sent.browser_context.pages).toHaveLength(2);
  for (const page of sent.browser_context.pages) {
    const examples = page.interaction_targets.items.filter((item: { call_example?: unknown }) => item.call_example);
    expect(examples).toHaveLength(1);
    expect(examples[0]).toMatchObject({ ref: 'e1', call_example: { args: { page: page.page, steps: [{ secret: 'password', ref: 'e1' }] } } });
    expect(parseBrowserActSteps(examples[0].call_example.args.steps, { page: page.page }).ok).toBe(true);
  }
  expect(JSON.stringify(sent.browser_context).length).toBeLessThanOrEqual(6_000);
  expect(JSON.stringify(sent.browser_context)).not.toContain('PRIVATE-');
  expect(JSON.stringify(calls)).toBe(original);
});

it('keeps observed targets without call examples when Act is not advertised', () => {
  const sent = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], content: { chat_tail: [], user_message: 'Read my browser.' },
    prior_tool_calls: [call(inspection(read(form)))], deduplicate_browser_reads: true }).body);
  expect(sent.browser_context.pages[0].interaction_targets.captured_editable_fields).toBe(2);
  expect(sent.browser_context).not.toHaveProperty('call_examples_note');
  expect(sent.browser_context.pages[0].interaction_targets.items.every((item: { call_example?: unknown }) => item.call_example === undefined)).toBe(true);
});


it('exposes upload separately from typing without copying a file input value or claiming complete coverage', () => {
  const html = '<main><form><label for="file">Document</label><input ref="e1" id="file" type="file" value="PRIVATE-LOCAL-PATH">'
    + '<input ref="e2" type="file" disabled><input ref="e3" type="file" aria-readonly="true"><button ref="e4" type="submit">Send</button></form></main>';
  const out = browserInteractionTargets(html, { whole: true, truncated: false, loading: true });
  expect(out).toMatchObject({ captured_editable_fields: 0, captured_upload_fields: 1, source_complete: false });
  expect(out.items.find(item => item.ref === 'e1')).toMatchObject({ type: 'file', label: 'Document', actions: ['upload'] });
  expect(out.items.find(item => item.ref === 'e2')).toMatchObject({ disabled: true, actions: [] });
  expect(out.items.find(item => item.ref === 'e3')).toMatchObject({ readonly: true, actions: [] });
  expect(JSON.stringify(out)).not.toContain('PRIVATE'); expect(isBrowserInteractionTargets(out)).toBe(true);
  expect(isBrowserInteractionTargets({ ...out, captured_upload_fields: 0 })).toBe(false);
  expect(isBrowserInteractionTargets({ ...out, items: out.items.map(item => item.ref === 'e1' ? { ...item, actions: ['type'] } : item) })).toBe(false);
  expect(isBrowserInteractionTargets({ ...out, items: out.items.map(item => item.ref === 'e4' ? { ...item, actions: ['upload'] } : item) })).toBe(false);
});

it('offers a complete upload example only for an unambiguous current-turn attachment and the current owning document', () => {
  const html = '<main><input ref="e12" name="document" type="file"><button ref="e13" type="submit">Upload</button></main>';
  const attachment = { file_ref: 'file:' + 'a'.repeat(32), filename: 'document.txt' }, calls = [call(inspection(read(html)))];
  const sent = (attachments: typeof attachment[]) => JSON.parse(composeChatMainTurnPromptParts({
    available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }], attachment_refs: attachments,
    content: { chat_tail: [], user_message: 'Upload document.txt.' }, prior_tool_calls: calls,
  }).body).browser_context;
  const result = sent([attachment]), target = result.pages[0].interaction_targets.items.find((item: { ref: string }) => item.ref === 'e12');
  expect(target.target).toEqual({ page, ref: 'e12' });
  expect(target.call_example).toEqual({ tool: 'recued-core/act-on-web-page', args: { page, steps: [{ do: 'upload', ref: 'e12', file: attachment.file_ref }] } });
  expect(result.pages[0].typing_context.type_step_supported_by_capture).toBe(false);
  for (const attachments of [[], [attachment, { ...attachment, file_ref: 'file:' + 'b'.repeat(32) }], [{ ...attachment, file_ref: 'file:bad' }]]) {
    expect(sent(attachments).pages[0].interaction_targets.items.find((item: { ref: string }) => item.ref === 'e12')).not.toHaveProperty('call_example');
  }
  expect(JSON.stringify(result).length).toBeLessThanOrEqual(6_000);
  expect(JSON.stringify(calls)).not.toContain('call_example');
});
