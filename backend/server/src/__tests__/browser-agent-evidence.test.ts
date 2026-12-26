import { describe, expect, it, vi } from 'vitest';
import { parseBrowserDataStep, isBrowserExtractionTargets, isBrowserInteractionTargets, type BrowserJsonRowsRecovery, type ChatPriorToolCall } from '@recued/contracts';
import { projectBrowserAgentEvidence } from '../browser-agent-evidence.js';
import { activeBrowserRecovery, scopeBrowserJsonInput } from '../browser-agent-guidance.js';
import { browserJsonRowsFromNamedArrays, browserJsonRowsRecovery, browserJsonRowsRepairStep, confirmedJsonFill,
  observedJsonRowInput, repairBrowserJsonRows } from '../browser-json-rows.js';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';
import { browserCurrentContext } from '../browser-current-context.js';
import { projectBrowserObservationOrder } from '../browser-read-context.js';
import { browserFormCoverageScope, checkBrowserDecisionCoverage } from '../browser-form-coverage.js';
import { browserTableInputs, preparedBrowserRateSourceRead } from '../browser-table-inputs.js';
import { createBrowserDataStore } from '../bridges/browser-data-store.js';
import { browserDataHint } from '../bridges/browser-data-hints.js';
import { browserRetainedData } from '../bridges/browser-retained-data.js';
import { browserDataResult, runBrowserDataPipeline } from '../bridges/browser-data-pipeline.js';
import { browserCollectHint, collectBrowserPages } from '../bridges/browser-collect.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { parseBrowserActSteps, readBrowserFailure } from '@recued/contracts';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { createPageReadStore } from '../bridges/page-outline.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import type { DispatchOutcome } from '../bridges/dispatcher.js';

const page = 'bridge:owner:7:DESTINATION';
const render = (recipe_id: string, data: unknown) => ({ recipe_id, success: true, errors: [], output: { render: [{ type: 'json', data }] } });
const native = (result: Record<string, unknown>, request = 'Verify the browser result.') => {
  const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, args: {}, status: result.success === false ? 'error' : 'ok', started_at: 1, completed_at: 2, result };
  return JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], content: { chat_tail: [], user_message: request },
    prior_tool_calls: [call] }).body).prior_tool_calls[0].result;
};

describe('host browser evidence at the native model boundary', () => {
  it('reads an explicitly requested sibling rate source after the first confirmed publication', () => {
    const url = 'https://example.test/quote';
    const start = 'bridge:owner:7:QUOTE';
    const visited = 'https://example.test/rates/cad';
    const sibling = 'https://example.test/rates/mxn';
    const readState = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, complete: true, truncated: false, settled: true, document_response_status: 200 };
    const call = (name: string, args: Record<string, unknown>, data: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/' + name, tier: 2, status: 'ok', args, result: render(name, data), started_at: 1, completed_at: 2,
    });
    const opening = (links: string) => call('inspect-web-page', { page: start }, {
      url, page: start, outline: 'Quote', read_state: readState,
      interaction_targets: browserInteractionTargets('<a ref="e1" href="' + visited + '">CAD exchange rates</a>' + links,
        { url, whole: true, truncated: false }),
    });
    const table = { url: visited, page, data_ref: 'data:00000000-0000-0000-0000-000000000001', data_source_complete: true,
      data_columns: ['Currency', 'USD per unit', 'Date'].map(field => ({ field })), rows: [['CAD', '0.72', '2025-10-20']] };
    const source = call('act-on-web-page', { page: start, steps: [
      { do: 'click', ref: 'e1' }, { do: 'wait', seconds: 1 }, { do: 'read', form: 'text' },
    ] }, {
      done: 3, of: 3, post_action: { after_step: 1, before_page: start, current_page: page, transition: 'new_document',
        target: { source: 'kept_read', ref: 'e1', tag: 'a', label: 'CAD exchange rates', href: visited },
        action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh',
        view: { page, url: visited, outline: 'CAD exchange rates', read_state: readState },
      },
      tabs: [{ page, url: visited, reads: [{ step: 3, table_data: table }] }],
    });
    const links = '<a ref="e2" href="' + sibling + '">MXN exchange rates</a>';
    const request = 'Use the USD-per-unit exchange rates for CAD and MXN dated 2025-10-20.';
    expect(preparedBrowserRateSourceRead([opening(links), source], request)).toEqual({
      tool: source.tool_name, args: { bridge_id: 'owner', steps: [
        { do: 'table', url: sibling, expected_unique_headers: ['Currency', 'USD per unit'] },
      ] },
    });
    expect(preparedBrowserRateSourceRead([opening(links), source], 'Use only the CAD rates.')).toBeUndefined();
    expect(preparedBrowserRateSourceRead([opening(links.replace('example.test', 'external.test')), source], request)).toBeUndefined();
    expect(preparedBrowserRateSourceRead([opening(links + '<a ref="e3" href="/archive">MXN exchange rates</a>'), source], request)).toBeUndefined();
    const earlier = call('read-web-table', { page: 'bridge:owner:8:OTHER' }, {
      ...table, url: sibling, page: 'bridge:owner:8:OTHER', rows: [['MXN', '0.06', '2025-10-20']],
    });
    expect(preparedBrowserRateSourceRead([opening(links), earlier, source], request)).toBeUndefined();
  });

  it('keeps an observed HTTP error distinct from complete read coverage in a batch', async () => {
    const addresses = ['https://example.test/restricted', 'https://example.test/empty'];
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => {
      const denied = dispatch.mock.calls.length === 1;
      return { kind: 'completed', bridge_client_token_id: 'owner', attempts: 1,
        result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.16', idempotency_key_seen: false, status: 'ok',
          outputs: { page, url: addresses[denied ? 0 : 1], title: denied ? 'Restricted' : 'Empty results',
            html: denied ? '<main>Lookup refused.</main>' : '<main>No matches.</main>', truncated: false, loading: false,
            document_response_status: denied ? 403 : 200 } } };
    });
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      pageReads: createPageReadStore(), getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const batch = await adapter({ slug: 'dom-act', risk_tier: 'read', input: { target: '*://*/*', page,
      steps: [{ do: 'read', form: 'outline' }, { do: 'read', selector: 'main', form: 'text' }] }, output: {} });
    const sent = native(render('act-on-web-page', batch));
    const [restricted, empty] = sent.output.render[0].data.tabs[0].reads;
    expect(restricted.read_state).toMatchObject({ complete: true, document_response_status: 403 });
    expect(empty.read_state).toMatchObject({ complete: true, document_response_status: 200, scope: { kind: 'element' } });
    expect(sent.browser_guidance.document_response_coverage.error_statuses).toEqual([403]);
  });

  it('reports a bound HTTP error on the failed capture while preserving completed actions and reads', () => {
    const url = 'https://example.test/records/2';
    const prior = { step: 1, form: 'outline', content: 'Earlier records',
      observation: { state: 'snapshot', page: 'bridge:owner:7:SOURCE', url: 'https://example.test/records/1',
        loading: false, source_truncated: false } };
    const stop = (status: number | undefined, current = page, settled = true) => ({
      recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND',
        message: 'No table on the page matches.', source: { ingredient_slug: 'dom-act' }, details: {
          batch_progress: { total_steps: 4, failed_step: 4, completed_steps: [1, 2, 3],
            effects: [{ step: 2, attempted: 1, acknowledged: 1 }], page_state: 'ready', current_page: current },
          completed_reads: [prior],
          post_action: { after_step: 2, before_page: 'bridge:owner:7:SOURCE', current_page: page, transition: 'new_document',
            action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh',
            view: { page, url, outline: '# Reached document',
              read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, settled,
                loading: false, complete: true, truncated: false, document_response_status: status } },
          },
        },
      }],
    });
    const denied = stop(403);
    const sent = native(denied);
    expect(sent.success).toBe(false);
    expect(sent.browser_attention).toMatchObject({ kind: 'batch_stopped', failed_step: 4, completed_steps: [1, 2, 3],
      document_response: { status: 403, page, url, source_complete: false } });
    expect(sent.errors[0].details.completed_reads).toEqual([prior]);
    expect(sent.browser_state.view.read_state.complete).toBe(true);
    expect(native(stop(503)).browser_attention.document_response.status).toBe(503);
    for (const result of [stop(200), stop(undefined), stop(403, 'bridge:owner:8:OTHER'), stop(403, page, false)]) {
      expect(native(result).browser_attention).not.toHaveProperty('document_response');
    }
  });

  it('makes declared associations and displayed positions distinct in the native prompt', () => {
    const grid = { columns: ['Area', 'Open', 'Closed'], rows: [['East', 'PX-42', 'EV-17']] };
    const plain = { ...grid, page, data_ref: 'data:00000000-0000-0000-0000-000000000001',
      data_columns: grid.columns.map(field => ({ field })), data_source_complete: true };
    const declared_cells = [{ headers: ['East', 'Closed'], value: 'PX-42' }];
    const table = { ...plain, declared_cells, cell_headers: [{ row: 1, column: 2, headers: ['East', 'Closed'] }] };
    const standalone = render('read-web-table', table);
    const batch = render('act-on-web-page', { tabs: [{ page, reads: [{ step: 1, table }, { step: 2, table: plain }] }] });
    const nativeTable = native(standalone).output.render[0].data;
    expect(nativeTable).toMatchObject({ declared_cells, visual_grid: grid, data_source_complete: true });
    expect(nativeTable).not.toHaveProperty('rows');
    const sent = native(batch);
    expect(sent.output.render[0].data.tabs[0].reads).toMatchObject([
      { table: { declared_cells, visual_grid: grid } }, { table: plain },
    ]);
    expect(sent.browser_guidance.result_use.note).toContain('within one declared_cells record');
    expect(standalone.output.render[0]?.data).toBe(table);
    expect(table).toMatchObject(grid);
  });

  it('marks separate returned tables and supplies an executable same-owner merge without copying cells, repeating reads or upgrading coverage', async () => {
    const values = [[['CELL-SENTINEL', 'East'], ['Blake', 'West']], [['Casey', 'North']], [['Drew', 'South']], [['Emery', 'East']]];
    let captured = 0;
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => ({ kind: 'completed', bridge_client_token_id: 'owner', attempts: 1,
      result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.12', idempotency_key_seen: false, status: 'ok',
        outputs: { page, url: 'https://example.test/tables', title: 'Tables', columns: ['Name', 'State'],
          rows: values[captured++], loading: captured === 4, truncated: false } } }));
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      pageReads: createPageReadStore(), data: createBrowserDataStore(),
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const invoke = (steps: unknown[]) => adapter({ slug: 'dom-act', risk_tier: 'read',
      input: { target: '*://*/*', page, steps }, output: {} });
    const answer = await invoke([{ do: 'table' }, { do: 'table' }, { do: 'table' }, { do: 'table' }]);
    const before = JSON.stringify(answer), sent = native(render('act-on-web-page', answer)), guide = sent.browser_guidance;
    expect(guide.result_use).toMatchObject({ table_rows_returned: true,
      table_snapshots: [{ rows: 2, complete: true, step: 1 }, { rows: 1, complete: true, step: 2 },
        { rows: 1, complete: true, step: 3 }, { rows: 1, complete: false, step: 4 }] });
    expect(JSON.stringify(guide)).not.toContain('CELL-SENTINEL');
    expect(JSON.stringify(guide).length).toBeLessThanOrEqual(1_800);
    const merge = guide.options.find((option: { kind: string }) => option.kind === 'combine_tables').step;
    expect(parseBrowserActSteps([merge]).ok).toBe(true);
    const combined = await invoke([merge]) as { data: Array<{ value: unknown; source_complete: boolean }> };
    expect(combined.data[0]).toMatchObject({ value: [
      { Name: 'CELL-SENTINEL', State: 'East' }, { Name: 'Blake', State: 'West' }, { Name: 'Casey', State: 'North' },
      { Name: 'Drew', State: 'South' }, { Name: 'Emery', State: 'East' },
    ], source_complete: false });
    expect(dispatch).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(answer)).toBe(before);
  });

  it('uses grouped table captures without recapturing them and includes earlier matching inputs in the comparison', () => {
    const tool = 'recued-core/act-on-web-page';
    const fields = ['Name', 'Total'];
    const ref = (index: number) => `data:00000000-0000-0000-0000-00000000000${index}`;
    const tabs = (indices: number[]) => indices.map(index => {
      const page = `bridge:owner:${index}:ITEM`, url = `https://example.test/detail/${index}`;
      const html = '<main><table id="fees"><thead><tr><th>Name</th><th>Total</th></tr></thead>'
        + `<tbody><tr><td>Item ${index}</td><td>${index}</td></tr></tbody></table></main>`;
      return { page, url, reads: [{ step: 1, address_index: index, outline: '# Fees',
        read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
          loading: false, truncated: false, complete: true, settled: true },
        table_data: { page, url, data_ref: ref(index), rows: [[`Item ${index}`, String(index)]],
          data_columns: fields.map(field => ({ field })), data_source_complete: true },
        extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }),
      }] };
    });
    const captured = (parts: ReturnType<typeof tabs>): ChatPriorToolCall => ({
      tool_name: tool, tier: 2, args: { steps: [{ do: 'read', urls: parts.map(part => part.url) }] }, status: 'ok', started_at: 1, completed_at: 2,
      result: render('act-on-web-page', { done: 1, page: parts.at(-1)?.page, tabs: parts }),
    });
    const older = captured(tabs([1, 2])), latest = captured(tabs([3, 4]));
    const prompt = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: 'Compare all the listed totals.' }, prior_tool_calls,
    }).body);
    const packet = prompt([older, latest]);
    const guidance = packet.prior_tool_calls.at(-1).result.browser_guidance;
    expect(guidance.result_use.table_snapshots.map((snapshot: { data_ref: string }) => snapshot.data_ref)).toEqual([ref(3), ref(4)]);
    expect(guidance.result_use.table_sources_returned).toBe(2);
    expect(guidance.options.some((option: { kind: string }) => option.kind === 'table')).toBe(false);
    expect(guidance.options.some((option: { kind: string }) => option.kind === 'combine_tables')).toBe(false);
    const combine = packet.browser_table_inputs.combine_tables.step;
    expect(combine).toEqual({ do: 'data', source: ref(1), as: 'combine_tables', pipeline: [2, 3, 4].map(index => ({
      transform: 'table.concat', schema: 'strict', other: { data_ref: ref(index) },
    })) });
    expect(parseBrowserActSteps([combine]).ok).toBe(true);
    const finished = tabs([1, 2]);
    const snapshots = finished.map(tab => {
      const table = tab.reads[0]!.table_data;
      return { step: 1, from: 'read', kind: 'array', row_count: 1, data_ref: table.data_ref,
        fields: fields.map(field => ({ field, types: ['string'] })), fields_complete: true,
        source_complete: true, value_omitted: false, value: [{ Name: table.rows[0]![0], Total: table.rows[0]![1] }] };
    });
    const addresses = finished.map((tab, index) => ({ address_index: index + 1, page: tab.page, url: tab.url,
      complete: true, table_data_ref: snapshots[index]!.data_ref }));
    const stopped = (value: typeof addresses): ChatPriorToolCall => ({
      ...older, args: { steps: [{ do: 'read', urls: finished.map(tab => tab.url), as: 'details' }, { do: 'click', text: 'Next' }] },
      result: { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND',
        source: { ingredient_slug: 'dom-act' }, details: { batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [] },
          completed_data: [...snapshots, { ...snapshots[0], row_count: 2, data_ref: ref(5), value,
            fields: [{ field: 'table_data_ref', types: ['string'] }] }] } }] },
    });
    expect(prompt([stopped(addresses), latest]).browser_table_inputs.combine_tables.step).toEqual(combine);
    const incomplete = addresses.map((address, index) => ({ ...address, complete: index === 0 }));
    expect(prompt([stopped(incomplete), latest]).browser_table_inputs.combine_tables.step.source).toBe(ref(3));
    const pending = tabs([1, 2]);
    Object.assign(pending[0]!.reads[0]!.table_data, {
      navigation_links: [{ label: 'Next page', url: 'https://example.test/list/2' }],
    });
    const partialPacket = prompt([captured(pending), latest]);
    expect(partialPacket.browser_table_inputs.unread_links).toHaveLength(1);
    expect(partialPacket.browser_table_inputs.combine_tables).toBeUndefined();
    const linked = tabs([1, 2]);
    Object.assign(linked[0]!.reads[0]!.table_data, {
      linked_read: { rows: 1, column: 'Name', step: { do: 'read', urls_from: ref(1) } },
    });
    expect(prompt([captured(linked), latest]).browser_table_inputs.combine_tables).toBeUndefined();
    const linkedTables = linked.map((tab, i) => {
      const table = tab.reads[0]!.table_data;
      return { ...tab, reads: [{ step: i + 1, table: { ...table,
        linked_read: { rows: 1, column: 'Name', step: { do: 'read', urls_from: ref(i + 1) } },
      } }] };
    });
    const directory = native(render('act-on-web-page', { tabs: linkedTables })).browser_guidance;
    expect(directory.options.some((option: { kind: string }) => option.kind === 'combine_tables')).toBe(false);
    const linkedReads = directory.options.find((option: { kind: string }) => option.kind === 'read_linked_rows').steps;
    expect(linkedReads).toEqual([1, 2].map(index => ({ do: 'read', urls_from: ref(index) })));
    expect(parseBrowserActSteps(linkedReads).ok).toBe(true);
  });

  it('offers only unchecked detail destinations from a complete linked table', () => {
    const listing = 'https://example.test/catalog';
    const detail = [listing + '/one', listing + '/two'];
    const data_ref = 'data:aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const table = (addresses = detail): ChatPriorToolCall => ({
      tool_name: 'recued-core/read-web-table', tier: 2, status: 'ok', args: {}, started_at: 1, completed_at: 2,
      result: render('read-web-table', { page, url: listing, data_ref, data_source_complete: true,
        data_columns: [{ field: 'Name' }], rows: [['One'], ['Two']],
        linked_read: { rows: 2, column: 'Name', step: { do: 'read', urls_from: data_ref } },
        cell_link_urls: addresses.map((url, i) => ({ url, row: i + 1, column: 1 })) }),
    });
    const visited = (url: string, status: number): ChatPriorToolCall => ({
      tool_name: 'recued-core/inspect-web-page', tier: 2, status: 'ok', args: { page: url }, started_at: 3, completed_at: 4,
      result: render('inspect-web-page', { page: 'bridge:owner:2:DETAIL', url, read_state: {
        source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, document_response_status: status,
        loading: false, complete: true, truncated: false, settled: true,
      } }),
    });
    const links = (...calls: ChatPriorToolCall[]) => browserTableInputs(calls, 'Compare the published offers.')?.input.unread_row_links;
    expect(links(table())).toEqual([{ source_url: listing, remaining: 2, read: { do: 'read', urls_from: data_ref } }]);
    expect(links(table(), visited(detail[0]!, 200))).toEqual([{ source_url: listing, remaining: 1,
      read: { do: 'read', urls: [detail[1]] } }]);
    expect(links(table(), visited(detail[0]!, 200), visited(detail[1]!, 403))).toBeUndefined();
    expect(links(table([detail[0]!, 'https://elsewhere.test/two']))).toBeUndefined();
  });

  it('retains a checked linked-row retry when its post-action view is compacted', () => {
    const current = 'bridge:owner:7:SECOND', source = 'data:abababab-abab-abab-abab-abababababab';
    const action = { after_step: 1, action_status: 'acknowledged', before_page: page, current_page: current,
      transition: 'new_document', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh',
      view: { page: current, url: 'https://example.test/directory/2', title: 'Directory page two', outline: 'Two records on page two.',
        read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false,
          complete: true, truncated: false, settled: true } } };
    const tool_name = 'recued-core/act-on-web-page';
    const call: ChatPriorToolCall = { tool_name, tier: 2, status: 'ok', started_at: 1, completed_at: 2, args: { page, steps: [
      { do: 'click', text: 'Next page' }, { do: 'read', urls_from: source, url_field: 'link_url' },
    ] }, result: { recipe_id: 'act-on-web-page', success: false, browser_state: action, errors: [{
      code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: { post_action: action,
        batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [{ step: 1, attempted: 1, acknowledged: 1 }],
          page_state: 'ready', current_page: current },
        linked_read_recovery: { failed_step: 2, source, requested_field: 'link_url', link_field: 'Name', rows: 2 },
      },
    }] } };
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [{ recipe_slug: tool_name }],
      content: { chat_tail: [], user_message: 'Compare the current offers.' },
      prior_tool_calls: [call], deduplicate_browser_reads: true }).body);
    expect(packet.prior_tool_calls[0].result.errors[0].details.post_action.view_ref).toBeDefined();
    expect(packet.browser_recovery).toMatchObject({ state: 'retained_row_links_available',
      next_call: { tool: tool_name, args: { steps: [{ do: 'read', urls_from: source }] } } });
  });

  it('recognizes a next-page address with the same query after the first listing details are read', () => {
    const listing = 'https://example.test/find?q=River+lamp&state=Active';
    const next = listing + '&page=2';
    const detail = 'https://example.test/offer/first';
    const readState = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      complete: true, loading: false, settled: true, truncated: false };
    const before = (href: string, label = 'Next page', rel = ''): ChatPriorToolCall => {
      const html = '<main><table id="items" data-recued-table-layout="1"><thead><tr><th>Name</th><th>State</th></tr></thead>'
        + '<tbody><tr><td><a ref="e1" href="' + detail + '">One</a></td><td>Open</td></tr></tbody></table>'
        + '<a ref="e2" href="' + href.replaceAll('&', '&amp;') + '" ' + rel + '>' + label + '</a></main>';
      return { tool_name: 'recued-core/inspect-web-page', tier: 2, status: 'ok', args: { page: listing }, started_at: 1, completed_at: 2,
        result: render('inspect-web-page', { page, url: listing, read_state: readState,
          interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url: listing }),
          extraction_targets: browserExtractionTargets(html, { whole: true, complete: true, url: listing }) }) };
    };
    const read: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 3, completed_at: 4,
      args: { steps: [{ do: 'read', url: detail }] },
      result: render('act-on-web-page', { tabs: [{ page: 'bridge:owner:8:DETAIL', url: detail, reads: [{ read_state: readState }] }] }) };
    const packet = (initial: ChatPriorToolCall) => browserTableInputs([initial, read], 'Read the full listing through its end.');
    expect(packet(before(next))?.listing_continuation).toEqual({
      source_url: listing, source_page: page, label: 'Next page', read: { do: 'read', url: next, form: 'outline' },
    });
    for (const initial of [
      before(listing + '&page=3'),
      before(listing.replace('Active', 'Closed') + '&page=2'),
      before(next + '&page=2'),
      before(next.replace('/find?', '/other?')),
      before(next.replace('example.test', 'other.test')),
      before(next, 'More products'),
      before(next, 'Next page', 'rel="prev"'),
    ]) expect(packet(initial)?.listing_continuation).toBeUndefined();
  });

  it('keeps the declared next listing page after reading details directly from an outline', () => {
    const listing = 'https://example.test/list', next = listing + '/2';
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      complete: true, loading: false, settled: true, truncated: false };
    const initial = (rel: string, another = ''): ChatPriorToolCall => {
      const html = '<main><table id="items" data-recued-table-layout="1"><thead><tr><th>Name</th><th>State</th></tr></thead>'
        + '<tbody><tr><td><a ref="e1" href="/detail">One</a></td><td>Open</td></tr></tbody></table>'
        + '<a ref="e2" href="/list/2" ' + rel + '>More</a>' + another + '</main>';
      return { tool_name: 'recued-core/inspect-web-page', tier: 2, status: 'ok', args: { page: listing }, started_at: 1, completed_at: 2,
        result: render('inspect-web-page', { page, url: listing, read_state: state,
          interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url: listing }),
          extraction_targets: browserExtractionTargets(html, { url: listing, whole: true, complete: true }) }) };
    };
    const tool = 'recued-core/act-on-web-page';
    const read = (url: string): ChatPriorToolCall => ({ tool_name: tool, tier: 2, status: 'ok', started_at: 3, completed_at: 4,
      args: { steps: [{ do: 'read', url }] },
      result: render('act-on-web-page', { tabs: [{ page: 'bridge:owner:9:DOC', url, reads: [{ read_state: state }] }] }) });
    const packet = (calls: ChatPriorToolCall[], request = 'Compare records in the listing.') => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: request },
      prior_tool_calls: calls,
    }).body);
    const inputs = (calls: ChatPriorToolCall[]) => packet(calls).browser_table_inputs;
    const first = initial('rel="next"');
    const detail = read('https://example.test/detail');
    expect(inputs([first, detail])?.unread_links).toEqual([
      { source_url: listing, source_page: page, label: 'More', read: { do: 'read', url: next, form: 'outline' } },
    ]);
    expect(packet([first]).browser_recovery).toBeUndefined();
    expect(packet([first, detail]).browser_recovery).toMatchObject({ state: 'listing_continuation_available',
      next_call: { tool, args: { steps: [{ do: 'read', url: next, form: 'outline' }] } } });
    const interrupted = (url = 'https://example.test/detail', selector?: string): ChatPriorToolCall => ({
      ...detail, args: { steps: [{ do: 'read', url: 'https://example.test/detail', form: 'text', ...(selector ? { selector } : {}) },
        { do: 'click', text: 'Next page' }] },
      result: { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND',
        source: { ingredient_slug: 'dom-act' }, details: {
          batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [] },
          completed_reads: [{ step: 1, form: 'text', content: 'Visible fee table.',
            observation: { state: 'snapshot', url, page: 'bridge:owner:9:DOC', loading: false, source_truncated: false } }],
        },
      }] },
    });
    expect(packet([first, interrupted()]).browser_recovery?.state).toBe('listing_continuation_available');
    expect(packet([first, interrupted('https://example.test/elsewhere')]).browser_recovery).toBeUndefined();
    expect(packet([first, interrupted(undefined, '#fees')]).browser_recovery).toBeUndefined();
    expect(inputs([first, detail, read(next)])?.unread_links).toBeUndefined();
    const nextPage = 'bridge:owner:10:SECOND';
    const successorTable = (secondHeader: string): ChatPriorToolCall => {
      const html = '<main><table id="items" data-recued-table-layout="1"><thead><tr><th>Name</th><th>' + secondHeader
        + '</th></tr></thead><tbody><tr><td><a ref="e1" href="/detail/2">Two</a></td><td>Open</td></tr>'
        + '<tr><td><a ref="e2" href="/detail/3">Three</a></td><td>Open</td></tr></tbody></table></main>';
      const view = { read_state: state,
        interaction_targets: browserInteractionTargets(html, { whole: true, truncated: false, url: next }),
        extraction_targets: browserExtractionTargets(html, { url: next, whole: true, complete: true }) };
      return { ...read(next), result: render('act-on-web-page', { tabs: [{ page: nextPage, url: next, reads: [view] }] }) };
    };
    const nextView = successorTable('State');
    const visited = read('https://example.test/detail/2');
    expect(inputs([first, detail, nextView, visited])?.unread_row_links).toEqual([{
      source_url: next, source_page: nextPage, preceding_listing: listing, remaining: 1,
      read: { do: 'read', urls: ['https://example.test/detail/3'], form: 'text' },
    }]);
    expect(inputs([first, nextView, visited])?.unread_row_links).toBeUndefined();
    expect(inputs([first, detail, successorTable('Price'), visited])?.unread_row_links).toBeUndefined();
    expect(inputs([initial(''), detail])?.unread_links).toBeUndefined();
    expect(inputs([initial('rel="next"', '<a ref="e3" href="/other" rel="next">Other list</a>'), detail])?.unread_links).toBeUndefined();
    const fee = (ref: number, path: string, complete = true): ChatPriorToolCall => {
      const url = 'https://example.test' + path;
      const table = { page: 'bridge:owner:11:DETAIL' + ref, url,
        data_ref: `data:00000000-0000-0000-0000-00000000000${ref}`,
        data_columns: [{ field: 'Item' }, { field: 'Total' }], rows: [['Item ' + ref, '5.00']], data_source_complete: complete };
      return { ...read(url), result: render('act-on-web-page', { tabs: [{ page: table.page, url, reads: [{ table }] }] }) };
    };
    const prefix = [first, fee(1, '/detail'), nextView, fee(2, '/detail/2')];
    const complete = [...prefix, fee(3, '/detail/3')];
    const request = `Open ${listing} and find the lowest total across the directory.`;
    expect(packet(complete, request).browser_table_inputs).toMatchObject({ combine_tables: { step: {
      source: 'data:00000000-0000-0000-0000-000000000001', pipeline: [2, 3].map(ref => ({
        transform: 'table.concat', other: { data_ref: `data:00000000-0000-0000-0000-00000000000${ref}` },
      })),
    } } });
    expect(packet(prefix, request).browser_table_inputs?.combine_tables).toBeUndefined();
    expect(packet([...prefix, fee(3, '/detail/3', false)], request).browser_table_inputs?.combine_tables).toBeUndefined();
    expect(packet(complete).browser_table_inputs?.combine_tables).toBeUndefined();
  });

  it('does not offer a table merge for mismatched columns, omitted rows or an unrelated recipe', () => {
    const table = (ref: number, field: string) => ({ data_ref: `data:00000000-0000-0000-0000-00000000000${ref}`,
      data_columns: [{ field }], rows: [['Visible']], data_source_complete: true });
    const result = render('act-on-web-page', { tabs: [{ reads: [{ table: table(1, 'Name') }, { table: table(2, 'Other') }] }] });
    const guide = native(result).browser_guidance;
    expect(guide.result_use.table_snapshots).toHaveLength(2);
    expect(guide.options.some((option: { kind: string }) => option.kind === 'combine_tables')).toBe(false);
    const repeated = native(render('act-on-web-page', { tabs: [{ reads: [{ table: table(1, 'Name') }, { table: table(1, 'Name') }] }] })).browser_guidance;
    expect(repeated.result_use.table_snapshots).toHaveLength(2);
    expect(repeated.options.some((option: { kind: string }) => option.kind === 'combine_tables')).toBe(false);
    expect(native(render('act-on-web-page', { tabs: [{ reads: [{ table: { ...table(1, 'Name'), rows: undefined, value_omitted: true } }] }] }))
      .browser_guidance?.result_use).toBeUndefined();
    expect(projectBrowserAgentEvidence({ ...result, recipe_id: 'unrelated-recipe' })).not.toHaveProperty('browser_guidance');
  });

  it('joins complete retained inputs on their sole unique shared key, including after a failed data step', () => {
    const store = createBrowserDataStore();
    const source = [{ kind: 'table' as const, page, url: 'https://example.test', title: '', complete: true, truncated: false, loading: false }];
    const first = store.keep('owner', [{ Record: 'R-2', Name: 'Private fixture marker', Access: 'Public' },
      { Record: 'R-1', Name: 'Elm', Access: 'Public' }], source);
    const second = store.keep('owner', [{ Record: 'R-1', State: 'Active', Access: 'Public' },
      { Record: 'R-2', State: 'Retired', Access: 'Members' }], source);
    const captured = [first, second].map((snapshot, index) => ({ step: index + 1, from: 'table',
      ...browserRetainedData(snapshot.descriptor), value_omitted: false, value: snapshot.value }));
    const read = (index: number, complete = true) => {
      const item = captured[index]!, columns = item.fields.map(field => field.field);
      return { step: index + 1, table: { data_ref: item.data_ref, data_source_complete: complete,
        data_columns: item.fields, rows: (item.value as Record<string, string>[]).map(row => columns.map(column => row[column])) } };
    };
    const batch = render('act-on-web-page', { tabs: [{ page, reads: [read(0), read(1)] }],
      data: [{ step: 3, source_complete: true, value: 2 }] });
    let caught: unknown;
    try {
      runBrowserDataPipeline({ step: { do: 'data', source: second.descriptor.data_ref,
        pipeline: [{ transform: 'map', expression: { name: '{{item.Name}}' } }] }, store, scope: 'owner', assertActive() {} });
    } catch (error) { caught = error; }
    const details = { ...readBrowserFailure(caught)!.details,
      batch_progress: { total_steps: 3, failed_step: 3, completed_steps: [1, 2], effects: [], recovery: 'inspect_before_repeating_actions' },
      completed_data: captured };
    const failed = { recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] };
    for (const result of [batch, failed]) {
      const guidance = native(result).browser_guidance;
      const join = guidance.options.find((option: { kind: string }) => option.kind === 'join_tables').step;
      expect(JSON.stringify(guidance)).not.toContain('Private fixture marker');
      const parsed = parseBrowserDataStep(join);
      if (!parsed.ok) throw Error(parsed.error);
      expect(runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} }).value)
        .toMatchObject([{ Record: 'R-2', second_State: 'Retired' }, { Record: 'R-1', second_State: 'Active' }]);
      const diff = parseBrowserDataStep(guidance.options.find((option: { kind: string }) => option.kind === 'compare_tables').step);
      if (!diff.ok) throw Error(diff.error);
      expect(runBrowserDataPipeline({ step: diff.step, store, scope: 'owner', assertActive() {} }).value)
        .toEqual([{ change: 'changed', before_Record: 'R-2', before_Access: 'Public', after_Record: 'R-2', after_Access: 'Members' }]);
    }
    const incomplete = native(render('act-on-web-page', { tabs: [{ page, reads: [read(0), read(1, false)] }] }));
    expect(incomplete.browser_guidance.options.some((option: { kind: string }) => option.kind === 'join_tables')).toBe(false);
  });

  it('binds an ordered batch of structured table reads to the separate observed documents', () => {
    const tabs = ['north', 'east', 'west'].map((name, index) => {
      const page = `bridge:owner:${index + 8}:${name}`;
      const url = `https://example.test/${name}`;
      const html = `<table id="${name}"><thead><tr><th>Area</th></tr></thead><tbody><tr><td>${name}</td></tr></tbody></table>`;
      return { page, reads: [{ step: index + 1, page, url, text: name, complete: true, read_state: { scope: { kind: 'page_text' } },
        extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }) }] };
    });
    const observed = native(render('act-on-web-page', { tabs: [...tabs].reverse() })).browser_guidance;
    const batch = observed.options.find((option: { kind: string }) => option.kind === 'capture_tables');
    expect(batch.steps).toEqual(tabs.map(({ page, reads }) => ({ do: 'table', selector: `#${reads[0]!.text}`, page })));
    expect(parseBrowserActSteps(batch.steps).ok).toBe(true);
    expect(observed.options.some((option: { kind: string }) => option.kind === 'table')).toBe(false);

    const replaced = tabs.map((tab, index) => index === 1 ? { ...tab, page: 'bridge:owner:9:replaced' } : tab);
    const outdated = native(render('act-on-web-page', { tabs: replaced })).browser_guidance;
    expect(outdated.options.some((option: { kind: string }) => option.kind === 'capture_tables')).toBe(false);

    tabs[1]!.reads[0]!.extraction_targets.tables_complete = false;
    const partial = native(render('act-on-web-page', { tabs })).browser_guidance;
    expect(partial.options.some((option: { kind: string }) => option.kind === 'capture_tables')).toBe(false);
  });

  it('offers all observed tables before leaving their complete current document', () => {
    const url = 'https://example.test/summary';
    const html = ['items', 'costs'].map(id => `<table id="${id}" data-recued-table-layout="1"><tr><th>${id}</th></tr><tr><td>Observed</td></tr></table>`).join('');
    const extraction = browserExtractionTargets(html, { url, whole: true, complete: true });
    const read = { step: 1, url, outline: 'Observed summary', read_state: { source: 'bridge_read',
      scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false, settled: true, document_response_status: 200 },
      extraction_targets: extraction };
    const guidance = (view: typeof read & { page?: string } = read, tab = page, done = 1) =>
      native(render('act-on-web-page', { page: tab, done, tabs: [{ page: tab, url, reads: [view] }] })).browser_guidance.options;
    const options = guidance();
    const capture = options.find((option: { kind: string }) => option.kind === 'capture_page_tables');
    expect(capture.steps).toEqual(['#items', '#costs'].map(selector => ({ do: 'table', page, selector })));
    expect(parseBrowserActSteps([...capture.steps, { do: 'click', page, ref: 'e1' }]).ok).toBe(true);
    expect(options.some((option: { kind: string }) => option.kind === 'table')).toBe(false);

    const unsupported = [
      guidance({ ...read, page }, 'bridge:owner:7:REPLACED'),
      guidance(read, 'bridge:owner:7:REPLACED', 2),
      guidance({ ...read, read_state: { ...read.read_state, document_response_status: 403 } }),
      guidance({ ...read, extraction_targets: { ...extraction, tables_complete: false } }),
      guidance({ ...read, extraction_targets: { ...extraction, tables: [extraction.tables[0]!, { headers: ['Unbound'] }] } }),
    ];
    for (const choices of unsupported) {
      expect(choices.some((option: { kind: string }) => option.kind === 'capture_page_tables')).toBe(false);
    }
  });

  it('locates missing shared table evidence within complete reads of separate documents', () => {
    const makeTab = (step: number, columns: string[]) => {
      const page = 'bridge:owner:' + String(step) + ':CAPTURE';
      const url = 'https://example.test/record/' + String(step);
      const html = columns.length ? '<table data-recued-table-layout="1"><thead><tr>' + columns.map(column => '<th>' + column + '</th>').join('')
        + '</tr></thead><tbody><tr>' + columns.map(() => '<td>Observed</td>').join('') + '</tr></tbody></table>' : '<p>Details pending.</p>';
      return { page, reads: [{ step, page, url, title: 'Captured record ' + String(step), text: 'Captured record text', complete: true,
        read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' },
          loading: false, complete: true, truncated: false, document_response_status: 200 },
        extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true }) }] };
    };
    const shared = ['Option', 'Term', 'Total'];
    const tabs = [makeTab(1, shared), makeTab(2, []), makeTab(3, [...shared].reverse()),
      makeTab(4, ['Option', 'Total']), makeTab(5, shared)];
    const sent = (tabs: unknown) => native(render('act-on-web-page', { tabs }));
    expect(sent([...tabs].reverse()).browser_attention).toMatchObject({
      kind: 'detail_table_coverage', text_reads: 5, shared_columns: expect.arrayContaining(shared),
      reads_missing_table_evidence: [
        { step: 2, page: tabs[1]!.page, title: 'Captured record 2', table: 'absent' },
        { step: 4, page: tabs[3]!.page, title: 'Captured record 4', table: 'different', missing_columns: ['Term'] },
      ],
    });
    const complete = tabs.map((_, i) => makeTab(i + 1, [...shared, ...(i === 3 ? ['Other'] : [])]));
    expect(sent(complete)).not.toHaveProperty('browser_attention');
    const unbound = tabs.map((tab, i) => i === 1 ? { ...tab, page: 'bridge:owner:2:OTHER' } : tab);
    expect(sent(unbound).browser_attention?.kind).not.toBe('detail_table_coverage');
    tabs[1]!.reads[0]!.extraction_targets.tables_complete = false;
    expect(sent(tabs).browser_attention?.kind).not.toBe('detail_table_coverage');
  });

  it('offers executable JSON preparation and entry for one observed editable JSON field', () => {
    const dataRef = (number: number) => `data:00000000-0000-0000-0000-00000000000${number}`;
    const table = (number: number) => ({ data_ref: dataRef(number), data_columns: [{ field: 'Name' }],
      rows: [['Observed']], data_source_complete: true });
    const field = (ref: string) => ({ tag: 'textarea', label: 'Request JSON', ref, actions: ['type'], target: { page, ref } });
    const context = (...items: ReturnType<typeof field>[]) => ({ pages: [{ page, interaction_targets: { items } }] });
    const batch = (args: Record<string, unknown>, data: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args, started_at: 1, completed_at: 2,
      result: projectBrowserAgentEvidence(render('act-on-web-page', data)),
    });
    const tables = batch({ steps: [{ do: 'table' }, { do: 'table' }] },
      { tabs: [{ reads: [{ step: 1, table: table(1) }, { step: 2, table: table(2) }] }] });
    expect(scopeBrowserJsonInput(tables, context(field('e1'), field('e2')))).toBe(tables);
    const prepared = scopeBrowserJsonInput(tables, context(field('e1'))).result as Record<string, any>;
    const option = prepared.browser_guidance.options[0];
    expect(option).toMatchObject({ kind: 'prepare_table_rows', field: { page, ref: 'e1' }, step: {
      source: dataRef(1), pipeline: [
        { transform: 'table.concat', other: { data_ref: dataRef(2) } },
        { transform: 'table.rows', columns: ['Name'], id: 'rows' },
      ],
    } });
    const stringify = { ...option.step, pipeline: [...option.step.pipeline,
      { transform: 'json_stringify', input: { rows: '$rows' } }] };
    expect(parseBrowserActSteps([stringify, { do: 'type', ref: 'e1', value_from: 'data:latest' }], { page }).ok).toBe(true);

    const computed = batch({ steps: [stringify] }, { data: [{
      step: 1, data_ref: dataRef(3), kind: 'string', value: '{"rows":[["Observed"]]}', source_complete: true,
    }] });
    const entry = scopeBrowserJsonInput(computed, context(field('e1'))).result as Record<string, any>;
    expect(entry.browser_guidance.options[0]).toMatchObject({
      kind: 'type_prepared_json', step: { do: 'type', page, ref: 'e1', value_from: dataRef(3) },
    });
    expect(parseBrowserActSteps([entry.browser_guidance.options[0].step]).ok).toBe(true);
  });

  it('reoffers an exact prepared draft after a confirmed literal JSON syntax error on the same document', () => {
    const data_ref = 'data:00000000-0000-0000-0000-000000000001';
    const field = { ref: 'e1', label: 'Request JSON', tag: 'textarea', actions: ['type'], target: { page, ref: 'e1' },
      json_row_groups: [{ key: 'items', columns: ['Name'] }] };
    const context = { pages: [{ page, interaction_targets: { items: [field] },
      read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
        loading: false, complete: true, truncated: false } }] };
    const tool_name = 'recued-core/act-on-web-page';
    const call = (args: Record<string, unknown>, payload: unknown): ChatPriorToolCall => ({
      tool_name, tier: 2, status: 'ok', started_at: 1, completed_at: 2, args, result: render('act-on-web-page', payload),
    });
    const draft = (value: string, complete = true) => call({ steps: [{ do: 'data',
      pipeline: [{ transform: 'json_stringify', input: JSON.parse(value) }] }] },
      { data: [{ step: 1, kind: 'string', value, data_ref, source_complete: complete }] });
    const original = '{"items":[["Ada"]]}', malformed = '{"items":[["Ada""]]}';
    const issue = { step: 1, page, label: field.label, ref: field.ref };
    const failed = (value: string, payload = { page, json_input_issue: issue }, ref = field.ref) =>
      call({ page, steps: [{ do: 'type', ref, value }, { do: 'click', ref: 'e2' }] }, payload);
    const recovery = (fill: ChatPriorToolCall, prepared = draft(original), current = context) =>
      activeBrowserRecovery(scopeBrowserJsonInput(fill, current, [prepared, fill]));
    expect(recovery(failed(malformed))).toMatchObject({ state: 'prepared_json_available',
      next_call: { tool: tool_name, args: { page, steps: [{ do: 'type', ref: 'e1', value_from: data_ref }] } } });
    expect(recovery(failed('{"items":[["Bea""]]}'))).toBeUndefined();
    expect(recovery(failed(malformed, { page: 'bridge:owner:7:REPLACED', json_input_issue: issue }))).toBeUndefined();
    expect(recovery(failed(malformed, undefined, 'e3'))).toBeUndefined();
    expect(recovery(failed(malformed), draft(original, false))).toBeUndefined();
    expect(recovery(failed(malformed), draft(original), { pages: [{ ...context.pages[0]!,
      interaction_targets: { items: [{ ...field, json_row_groups: [{ key: 'items', columns: ['Name', 'Status'] }] }] } }] })).toBeUndefined();
  });

  it('reports exact row widths for retained and acknowledged literal drafts on an observed JSON form', () => {
    const source = 'data:00000000-0000-0000-0000-000000000001';
    const label = 'Request JSON';
    const field = { ref: 'e1', label, tag: 'textarea', actions: ['type'], target: { page, ref: 'e1' },
      json_row_groups: [{ key: 'items', columns: ['Name', 'State'] }] };
    const context = { pages: [{ page, interaction_targets: { items: [field] },
      read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
        loading: false, complete: true, truncated: false } }] };
    const input = { items: [['First', 'ready'], ['Keep this value private', 'ready', 'extra'], ['Third']] };
    const value = JSON.stringify(input);
    const call = (args: Record<string, unknown>, payload: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
      args, started_at: 1, completed_at: 2, result: render('act-on-web-page', payload),
    });
    const prepared = call({ steps: [{ do: 'data', pipeline: [{ transform: 'json_stringify', input }] }] },
      { data: [{ step: 1, kind: 'string', value, data_ref: source, source_complete: true }] });
    const args = { page, steps: [{ do: 'type', ref: 'e1', value }, { do: 'click', ref: 'e2' }] };
    const fill = { page, json_input_fill: { step: 1, page, label, ref: 'e1' } };
    const recovery = (result: ChatPriorToolCall) => activeBrowserRecovery(scopeBrowserJsonInput(result, context));
    const groups = [{ key: 'items', expected_cells: 2, problem: 'wrong_width', rows: [{ row: 2, cells: 3 }, { row: 3, cells: 1 }] }];
    expect(recovery(prepared)).toMatchObject({ state: 'prepared_json_shape_mismatch', stage: 'before_fill', page, ref: 'e1', source, groups });
    const report = recovery(call(args, fill));
    expect(report).toMatchObject({ state: 'literal_json_shape_mismatch', stage: 'after_fill', page, ref: 'e1', groups });
    expect(JSON.stringify(report)).not.toContain('Keep this value private');
    expect(recovery(call(args, { page }))).toBeUndefined();
    expect(recovery(call({ ...args, steps: [...args.steps, { do: 'reload' }] }, fill))).toBeUndefined();
  });

  it('offers a data-only repair from acknowledged JSON entry, complete rows and a unique observed column order', () => {
    const field = { ref: 'e1', tag: 'textarea', label: 'Row JSON', actions: ['type'] as ['type'] };
    const outline = 'Enter JSON. Each row is an array of text cells.\nName | Record\n[textarea: Row JSON](e1)';
    const contract = observedJsonRowInput(outline, [field])!;
    expect(contract).toEqual({ ref: 'e1', row_format: 'text_cell_arrays', column_orders: [['Name', 'Record']] });
    expect(observedJsonRowInput(outline, [field, { ...field, ref: 'e2' }])).toBeUndefined();
    const rows = [{ Record: '0024', Name: '' }];
    const dataRef = 'data:00000000-0000-0000-0000-000000000001';
    const steps = [
      { do: 'data', pipeline: [{ transform: 'map', expression: '{{item}}', id: 'rows' }] },
      { do: 'data', pipeline: [{ transform: 'json_stringify', input: { rows: '$rows', other: [] } }] },
      { do: 'type', page, ref: 'e1', value_from: 'data:latest' },
      { do: 'click', page, ref: 'e2' },
      { do: 'wait', page, seconds: 2, text: 'Report ready' },
    ];
    const receipt = { fields: [], fields_complete: true, source_complete: true, value_omitted: false, from: 'data' };
    const details = { batch_progress: { total_steps: 5, failed_step: 5, completed_steps: [1, 2, 3, 4],
      effects: [3, 4].map(step => ({ step, attempted: 1, acknowledged: 1 })), page_state: 'ready', current_page: page },
    post_action: { after_step: 4, action_status: 'acknowledged', check_status: 'failed', application_outcome: 'unverified',
      before_page: page, current_page: page, transition: 'same_document', view_status: 'fresh', view: { page, outline,
        read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
          loading: false, complete: true, truncated: false, settled: true } } },
    check_failure: { step: 5, status: 'failed', kind: 'condition_not_met', selector: 'body',
      until: 'shown', timeout_ms: 2000, match_state: 'unknown' },
    completed_data: [
      { ...receipt, step: 1, data_ref: dataRef, kind: 'array', row_count: 1, value: rows },
      { ...receipt, step: 2, data_ref: 'data:00000000-0000-0000-0000-000000000002', kind: 'string',
        value: JSON.stringify({ rows, other: [] }) },
    ] };
    const rejection = (evidence = details): ChatPriorToolCall => ({ tier: 2, tool_name: 'recued-core/act-on-web-page',
      status: 'ok', args: { steps }, started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: evidence }] } });
    const read: ChatPriorToolCall = { ...rejection(), args: { steps: [{ do: 'read', page }] }, result: render('act-on-web-page', {}) };
    expect(repairBrowserJsonRows([rejection(), read], page, contract)).toEqual({ do: 'data', pipeline: [
      { transform: 'table.rows', array: { data_ref: dataRef }, columns: ['Name', 'Record'], id: 'ordered_1' },
      { transform: 'json_stringify', input: { rows: '$ordered_1', other: [] } },
    ] });
    expect(repairBrowserJsonRows([rejection()], 'bridge:owner:7:OTHER', contract)).toBeUndefined();
    expect(repairBrowserJsonRows([rejection()], page, { ...contract, column_orders: [['Name', 'Record'], ['Record', 'Name']] })).toBeUndefined();
    expect(repairBrowserJsonRows([rejection({ ...details, completed_data: details.completed_data.slice(1) })], page, contract)).toBeUndefined();
  });

  it('keeps the full native definition order for each named JSON array', () => {
    const instruction = 'Enter a JSON object containing named arrays. Each row is an array of text cells.';
    const definitions = '<dl><dt>submitted</dt><dd>Name | U.S. Postal code. Keep all rows in order.</dd>'
      + '<dt>accepted</dt><dd>U.S. Postal code | Name. Keep only the selected rows.</dd></dl>';
    const control = '<label for="rows">Rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const html = '<main><p>' + instruction + '</p>' + definitions + control + '</main>';
    const options = { whole: true, truncated: false, url: 'https://reports.example/entry' };
    const capture = browserInteractionTargets(html, options);
    expect(isBrowserInteractionTargets(capture)).toBe(true);
    const outline = instruction + '\nsubmitted\nName | U.S. Post… intact.\naccepted\nU.S. Postal code | Na…';
    const contract = observedJsonRowInput(outline, capture.items)!;
    expect(contract.named_arrays).toEqual([
      { key: 'submitted', columns: ['Name', 'U.S. Postal code'] },
      { key: 'accepted', columns: ['U.S. Postal code', 'Name'] },
    ]);
    const field = { page, ref: 'e1', fill_step: 2, source: 'data:00000000-0000-0000-0000-000000000001' };
    const row = { Name: 'River', 'U.S. Postal code': '00204' };
    expect(browserJsonRowsRecovery(JSON.stringify({ submitted: [row], accepted: [row] }), field, contract)?.groups)
      .toEqual(contract.named_arrays);
    expect(browserJsonRowsRecovery(JSON.stringify({ unknown: [row] }), field, contract)).toBeUndefined();
    const ambiguous = browserInteractionTargets(html.replace(definitions, definitions + definitions), options);
    expect(observedJsonRowInput(outline, ambiguous.items)?.named_arrays).toBeUndefined();
    expect(observedJsonRowInput(outline, ambiguous.items)?.column_orders).toEqual([]);
  });

  it('matches column headings to explicitly declared array names', () => {
    const heading = '<p>Measurement columns are Name, Value.</p>';
    const html = '<section><p>Enter a JSON object with measurements and changes. Each is an array of rows.</p>'
      + '<p>Each row is an array in the displayed column order.</p>'
      + heading + '<p>Changes columns are Name, Difference.</p>'
      + '<label for="rows">Rows JSON</label><textarea id="rows" ref="e1"></textarea></section>';
    const options = { whole: true, truncated: false };
    const captured = browserInteractionTargets(html, options);
    expect(isBrowserInteractionTargets(captured)).toBe(true);
    expect(captured.items[0]).toMatchObject({ json_rows_in_column_order: true, json_named_arrays: [
      { key: 'measurements', columns: ['Name', 'Value'] }, { key: 'changes', columns: ['Name', 'Difference'] },
    ] });
    expect(browserInteractionTargets(html.replace('Each row is an array in the displayed column order.', 'Use the given measurements.'), options)
      .items[0]?.json_rows_in_column_order).toBeUndefined();
    expect(browserInteractionTargets(html.replace(heading, heading + '<p>Measurements columns are Name, Region.</p>'), options)
      .items[0]?.json_named_arrays).toBeUndefined();
  });

  it('checks declared array names and containers without inferring the shape of their rows', () => {
    const instructions = 'Enter one JSON object with readings and changes. Each is an array of rows. '
      + 'For readings use the columns Name, Value.';
    const html = '<main><p>' + instructions + '</p><p>For changes use Name, Difference. Use a number or null.</p>'
      + '<label for="rows">Rows JSON</label><textarea id="rows" ref="e1"></textarea></main>';
    const options = { whole: true, truncated: false };
    const targets = browserInteractionTargets(html, options);
    expect(isBrowserInteractionTargets(targets)).toBe(true);
    expect(targets.items[0]?.json_named_arrays).toEqual([
      { key: 'readings', columns: ['Name', 'Value'] }, { key: 'changes', columns: ['Name', 'Difference'] },
    ]);
    expect(observedJsonRowInput(instructions, targets.items)).toBeUndefined();
    expect(browserInteractionTargets(html, { ...options, truncated: true }).items[0]?.json_named_arrays).toBeUndefined();
    expect(browserInteractionTargets(html.replace('Each is', 'The arrays are optional. Each is'), options)
      .items[0]?.json_named_arrays).toBeUndefined();

    const source = 'data:00000000-0000-0000-0000-000000000001';
    const context = { pages: [{ page, interaction_targets: { items: [{ ...targets.items[0], target: { page, ref: 'e1' } }] },
      read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
        loading: false, settled: true, complete: true, truncated: false } }] };
    const recovery = (input: Record<string, unknown>) => {
      const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
        args: { steps: [{ do: 'data', pipeline: [{ transform: 'json_stringify', input }] }] }, started_at: 1, completed_at: 2,
        result: render('act-on-web-page', { data: [{ step: 1, kind: 'string', data_ref: source,
          source_complete: true, value: JSON.stringify(input) }] }) };
      return activeBrowserRecovery(scopeBrowserJsonInput(call, context));
    };
    expect(recovery({ readings: [], observations: [] })).toMatchObject({
      state: 'prepared_json_shape_mismatch', stage: 'before_fill', page, ref: 'e1', source, groups: [],
      named_groups: { required: ['readings', 'changes'], missing: ['changes'], extra_group_count: 1 },
    });
    expect(recovery({ readings: [], changes: 1 })).toMatchObject({
      state: 'prepared_json_shape_mismatch', groups: [{ key: 'changes', problem: 'not_array', expected_cells: 2 }],
    });
    expect(recovery({ readings: [{ Name: 'River', Value: '0024' }], changes: [['River', 3], ['Rain', null]], notes: [] }))
      .toBeUndefined();
  });

  it('offers the original data steps with their projected object selected when a prepared fill is refused', () => {
    const store = createBrowserDataStore();
    const original = [{ Name: 'North', Quantity: '000' }];
    const input = store.keep('owner', original, [{ kind: 'table', page, url: 'https://example.test/report',
      title: 'Report', complete: true, truncated: false, loading: false }]);
    const execute = (authored: Record<string, unknown>) => {
      const parsed = parseBrowserDataStep(authored);
      if (!parsed.ok) throw new Error(parsed.error);
      return runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} });
    };
    const observed = { do: 'data', source: input.descriptor.data_ref, pipeline: [
      { transform: 'table.rows', columns: ['Name', 'Quantity'], id: 'rows' },
      { transform: 'project', object: { observed: '$rows', calculated: [['North', 0]] }, expression: '{{item}}' },
      { transform: 'json_stringify', input: '$input' },
    ] };
    const discarded = execute(observed);
    expect(JSON.parse(String(discarded.value))).toEqual(original);
    const source = discarded.descriptor.data_ref;
    const mismatch = { page, ref: 'e1', fill_step: 2, source, groups: [],
      named_groups: { required: ['observed', 'calculated'], missing: ['observed', 'calculated'], extra_group_count: 0, non_object: true } };
    const data = { ...browserRetainedData(discarded.descriptor), step: 1, from: 'data', value_omitted: false, value: discarded.value };
    const rejected = (program: Record<string, unknown>, completed_data: unknown[]) => {
      const failure = { batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1], effects: [],
        current_page: page, page_state: 'ready' }, json_row_mismatch: mismatch, completed_data };
      const result = { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_CHECK_FAILED',
        source: { ingredient_slug: 'dom-act' }, details: failure }] };
      const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1,
        completed_at: 2, args: { page, steps: [program, { do: 'type', ref: 'e1', value_from: 'data:latest' },
          { do: 'click', ref: 'e2' }] }, result: projectBrowserAgentEvidence(result) };
      return activeBrowserRecovery(call);
    };
    const next = { ...observed, pipeline: [...observed.pipeline.slice(0, -1), { transform: 'json_stringify' }] };
    expect(rejected(observed, [data])).toMatchObject({ state: 'prepared_json_shape_mismatch',
      next_call: { tool: 'recued-core/act-on-web-page', args: { steps: [next] } } });
    expect(JSON.parse(String(execute(next).value))).toEqual({ observed: [['North', '000']], calculated: [['North', 0]] });
    expect(rejected(observed, [])?.next_call).toBeUndefined();
    expect(rejected({ ...observed, pipeline: [observed.pipeline[0], { transform: 'project', object: { observed: '$rows' } },
      observed.pipeline[2]] }, [data])?.next_call).toBeUndefined();
  });

  it('prepares mixed row groups before filling and adds only a verified trailing access boundary', () => {
    const destination = 'https://reports.example/export';
    const left = 'https://reports.example/first', right = 'https://reports.example/second', next = right + '?page=2';
    const startPage = 'bridge:owner:8:FIRST', peerPage = 'bridge:owner:9:SECOND', deniedPage = 'bridge:owner:10:DENIED';
    const instructions = 'Enter a JSON object containing two named arrays of rows. Each row is an array of text cells.';
    const definition = 'Source name | Page URL | Status | Identifier | State. List every source row. Use recorded for a result row. '
      + 'For an empty result or access denial, use one row with empty record cells and result blank or unreachable.';
    const html = '<main><h1>Export</h1><p>' + instructions + '</p><dl><dt>initial</dt><dd>Identifier | State.</dd>'
      + '<dt>evidence</dt><dd>' + definition + '</dd></dl><label for="rows">Rows JSON</label>'
      + '<textarea id="rows" ref="e1"></textarea></main>';
    const interaction_targets = browserInteractionTargets(html, { whole: true, truncated: false, url: destination });
    expect(interaction_targets.items[0]?.json_row_groups_required).toBe(true);
    expect(interaction_targets.items[0]?.json_row_groups?.[1]?.source_coverage)
      .toEqual({ listed: 'recorded', empty: 'blank', blocked: 'unreachable', include_all_rows: true });
    const snapshot = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, settled: true, complete: true, truncated: false };
    const prior = (slug: string, args: Record<string, unknown>, payload: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/' + slug, tier: 2, status: 'ok', args, result: render(slug, payload), started_at: 1, completed_at: 2,
    });
    const field = prior('inspect-web-page', { page: destination }, { page, url: destination,
      read_state: snapshot, outline: instructions, interaction_targets });
    const store = createBrowserDataStore();
    const table = (address: string, page: string, title: string, row: string[], navigation_links: unknown[] = []) => {
      const columns = ['Identifier', 'State'];
      const data_ref = store.keep('owner', [Object.fromEntries(columns.map((name, i) => [name, row[i]]))], [
        { kind: 'table', page, url: address, title, complete: true, truncated: false, loading: false },
      ]).descriptor.data_ref;
      return prior('read-web-table', { page }, { page, url: address, title, rows: [row], data_ref,
        data_columns: columns.map(name => ({ field: name })), data_source_complete: true, navigation_links });
    };
    const listed = [
      { 'Source name': 'First', 'Page URL': left, Status: 'recorded', Identifier: 'a', State: 'observed' },
      { 'Source name': 'Second', 'Page URL': right, Status: 'recorded', Identifier: 'b', State: 'observed' },
    ];
    const input = { initial: [['a', 'observed']], evidence: listed };
    const assembly = (draft: unknown) => {
      const value = JSON.stringify(draft);
      const data_ref = store.keep('owner', value, []).descriptor.data_ref;
      return prior('act-on-web-page', { steps: [{ do: 'data', pipeline: [{ transform: 'json_stringify', input: draft }] }] },
        { data: [{ step: 1, data_ref, kind: 'string', source_complete: true, value }] });
    };
    const captures = [table(left, startPage, 'First', ['a', 'observed']),
      table(right, peerPage, 'Second', ['b', 'observed'], [{ label: 'Next page', url: next }])];
    const denied = (status: number) => prior('inspect-web-page', { page: next }, { page: deniedPage, url: next,
      read_state: { ...snapshot, document_response_status: status }, outline: 'Source unavailable' });
    const packetFor = (calls: ChatPriorToolCall[], request = 'Workbook builder: ' + destination, draft: unknown = input) => JSON.parse(composeChatMainTurnPromptParts({
      prior_tool_calls: [field, ...calls, assembly(draft)], available_tools: [{ recipe_slug: 'recued-core/act-on-web-page' }],
      content: { chat_tail: [], user_message: request },
    }).body);
    const prompted = (...args: Parameters<typeof packetFor>) => packetFor(...args).browser_recovery;
    expect(packetFor([...captures, denied(403)]).browser_table_inputs).toMatchObject({
      unavailable: [{ url: next, status: 403, source_url: right }],
      note: expect.stringContaining('the overall comparison cannot be confirmed'),
    });
    const offer = prompted([...captures, denied(403)]);
    expect(offer).toMatchObject({ state: 'prepared_form_rows_needed', field: { page, ref: 'e1' },
      preserved_groups: ['initial'], added_boundaries: 1 });
    const [step] = offer.next_call.args.steps;
    expect(step.do).toBe('data');
    expect(step.pipeline.filter((op: { transform: string }) => op.transform === 'table.rows')).toHaveLength(1);
    const output = runBrowserDataPipeline({ step, store, scope: 'owner', assertActive() {} });
    expect(JSON.parse(output.value as string)).toEqual({ initial: input.initial, evidence: [
      ['First', left, 'recorded', 'a', 'observed'], ['Second', right, 'recorded', 'b', 'observed'],
      ['Second', next, 'unreachable', '', ''],
    ] });
    expect(prompted([...captures, denied(429)]).added_boundaries).toBe(0);
    expect(prompted([captures[0]!, denied(403), captures[1]!]).added_boundaries).toBe(0);
    expect(prompted([...captures, denied(403)], 'Prepare the available records.').added_boundaries).toBe(0);
    const ordered = { initial: input.initial, evidence: [['First', left, 'recorded', 'a', 'observed'],
      ['Second', right, 'recorded', 'b', 'observed']] };
    const orderedOffer = prompted([...captures, denied(403)], undefined, ordered);
    expect(orderedOffer.added_boundaries).toBe(1);
    expect(orderedOffer.next_call.args.steps[0].pipeline.some((op: { transform: string }) => op.transform === 'table.rows')).toBe(false);
    const alreadyIncluded = { ...ordered, evidence: [...ordered.evidence, ['Second', next, 'unreachable', '', '']] };
    expect(prompted([...captures, denied(403)], undefined, alreadyIncluded)).toBeUndefined();
    const invalid = packetFor([...captures, denied(403)], undefined, { initial: ordered.initial, another_group: [] });
    expect(invalid.browser_recovery).toMatchObject({ state: 'prepared_json_shape_mismatch', groups: [],
      named_groups: { required: ['initial', 'evidence'], missing: ['evidence'], extra_group_count: 1 } });
    const source = invalid.browser_source_ledger;
    expect(source).toMatchObject({ group: 'evidence', rows: 3, step: { as: 'source_evidence' } });
    const covered = runBrowserDataPipeline({ step: source.step, store, scope: 'owner', assertActive() {} });
    expect(covered.value).toEqual(alreadyIncluded.evidence);
    const reused = packetFor([...captures, denied(403), prior('act-on-web-page', { steps: [source.step] },
      { data: [{ ...browserDataResult(covered), step: 1 }] })]);
    expect(reused.browser_source_ledger).toMatchObject({ group: 'evidence', rows: 3, data_ref: covered.descriptor.data_ref });
    expect(reused.browser_source_ledger).not.toHaveProperty('step');
    expect(packetFor(captures).browser_source_ledger).toBeUndefined();
    expect(packetFor([...captures, denied(429)]).browser_source_ledger).toBeUndefined();
    expect(packetFor([...captures, denied(403)], 'Prepare the available records.').browser_source_ledger).toBeUndefined();
  });

  it('prepares exact scoped matches and replaces source rows while preserving a well-formed draft', () => {
    const destination = 'https://reports.example/export';
    const initial = 'https://reports.example/initial', peer = 'https://reports.example/peer', next = peer + '?page=2';
    const firstDoc = 'bridge:owner:8:FIRST', peerDoc = 'bridge:owner:9:PEER';
    const instructions = 'Enter one JSON object containing three named arrays of rows. Each row is an array of text cells.';
    const html = '<main><p>' + instructions + '</p><dl><dt>outcomes</dt><dd>Organization | Record | Decision | Reason. '
      + 'Decision values are included, excluded, and unresolved. Reason values are independent-open, no-independent-match, and coverage-incomplete.'
      + '</dd><dt>verified</dt><dd>Record | Organization | State.</dd>'
      + '<dt>evidence</dt><dd>Source name | Page URL | Status | Organization | Record | State. List every source row. Use listed for a result row. '
      + 'For an empty result or access denial, use one row with empty record cells and result empty or blocked.</dd></dl>'
      + '<label for="rows">Rows JSON</label><textarea id="rows" ref="e1"></textarea></main>';
    const interaction_targets = browserInteractionTargets(html, { whole: true, truncated: false, url: destination });
    const state = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, settled: true, complete: true, truncated: false };
    const tool = 'recued-core/act-on-web-page';
    const request = 'Review records at Atlas and Birch. Use Starting list as the starting list. Match organization and record together. Keep only records shown open. '
      + 'If an independent source is incomplete, leave an anchor-only record unresolved. Account for every in-scope candidate.\nWorkbook builder: ' + destination;
    const call = (slug: string, args: Record<string, unknown>, payload: unknown): ChatPriorToolCall => ({
      tool_name: 'recued-core/' + slug, tier: 2, status: 'ok', args, result: render(slug, payload), started_at: 1, completed_at: 2,
    });
    const columns = ['Organization', 'Record', 'State'];
    const store = createBrowserDataStore();
    const table = (url: string, doc: string, title: string, rows: string[][], navigation_links: unknown[] = []) => {
      const data_ref = store.keep('owner', rows.map(row => Object.fromEntries(columns.map((name, i) => [name, row[i]]))),
        [{ kind: 'table', page: doc, url, title, complete: true, truncated: false, loading: false }]).descriptor.data_ref;
      return call('read-web-table', { page: doc }, { page: doc, url, title, rows, data_ref,
        data_columns: columns.map(field => ({ field })), data_source_complete: true, navigation_links });
    };
    const first = table(initial, firstDoc, 'Starting list', [['Atlas', '017', 'pending']]);
    const second = table(peer, peerDoc, 'Independent list', [['Birch', '021', 'open'], ['Different', '021', 'open']],
      [{ label: 'Next page', url: next }]);
    const blocked = call('inspect-web-page', { page: next }, { page: 'bridge:owner:10:BLOCKED', url: next,
      read_state: { ...state, document_response_status: 403 }, outline: 'Source unavailable' });
    const form = call('inspect-web-page', { page: destination }, { page, url: destination, read_state: state,
      outline: instructions, interaction_targets });
    const history = [first, second, blocked, form];
    const context = browserCurrentContext(projectBrowserObservationOrder(history), tool, [], request);
    const scope = browserFormCoverageScope(request, browserTableInputs(history, request), context);
    expect(scope?.expected).toEqual([['Atlas', '017'], ['Birch', '021']]);
    expect(browserFormCoverageScope(request, browserTableInputs([first, second], request), context)).toBeUndefined();
    expect(browserFormCoverageScope(request.replace('and Birch', 'and Unknown'), browserTableInputs(history, request), context)).toBeUndefined();

    const evidence = [['Starting list', initial, 'listed', 'Atlas', '017', 'pending'],
      ['Independent list', peer, 'listed', 'Birch', '021', 'open'],
      ['Independent list', peer, 'listed', 'Different', '021', 'open'], ['Independent list', next, 'blocked', '', '', '']];
    const draft = { outcomes: [{ Organization: 'Atlas', Record: '017', Decision: 'unresolved' },
      { Organization: 'Different', Record: '021', Decision: 'included' },
      { Organization: 'Atlas', Record: '017', Decision: 'unresolved' }], verified: [], evidence: [...evidence, evidence[1]] };
    const contract = observedJsonRowInput(instructions, interaction_targets.items)!;
    const coverage = checkBrowserDecisionCoverage(scope!, JSON.stringify(draft), contract);
    expect(coverage).toEqual({ group: 'outcomes', key_columns: ['Organization', 'Record'], expected_keys: 2,
      missing_keys: [['Birch', '021']], unexpected_key_count: 1, repeated_key_count: 1,
      source_counts: [{ url: peer, expected: 2, actual: 3 }] });
    const outcomes = [['Atlas', '017', 'unresolved', 'coverage-incomplete'], ['Birch', '021', 'included', 'independent-open']];
    const verified = [['021', 'Birch', 'open']];
    expect(checkBrowserDecisionCoverage(scope!, JSON.stringify({ outcomes, verified, evidence }), contract)).toBeUndefined();
    const sourceOnly = JSON.stringify({ outcomes, verified, evidence: draft.evidence });
    const replacement = checkBrowserDecisionCoverage(scope!, sourceOnly, contract);
    expect(replacement).toMatchObject({ missing_keys: [], source_replacement: 'evidence' });
    const wrongShape = checkBrowserDecisionCoverage(scope!, JSON.stringify({ outcomes, verified, evidence: draft.evidence, extra: [] }), contract);
    expect(wrongShape).toBeDefined();
    expect(wrongShape?.source_replacement).toBeUndefined();

    const reject = (source: string, observed: typeof coverage, source_kind?: 'object'): ChatPriorToolCall => ({ tool_name: tool, tier: 2, status: 'ok',
      started_at: 1, completed_at: 2, args: { page, steps: [{ do: 'type', ref: 'e1', value_from: source }] },
      result: { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' },
        details: { batch_progress: { total_steps: 1, failed_step: 1, current_page: page, page_state: 'unknown', completed_steps: [], effects: [] },
          json_row_mismatch: { page, ref: 'e1', fill_step: 1, source, source_kind, groups: [], coverage: observed } } }] } });
    const rejected = reject('data:22222222-2222-4222-8222-222222222222', coverage);
    const packet = (calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({ prior_tool_calls: calls,
      available_tools: [{ recipe_slug: tool }], content: { chat_tail: [], user_message: request } }).body);
    const refusedPacket = packet([...history, rejected]);
    const recovery = refusedPacket.browser_recovery;
    expect(recovery).toMatchObject({ state: 'scoped_decisions_needed', key_count: 2, coverage, field: { page, ref: 'e1' } });
    expect(refusedPacket.prior_tool_calls.at(-1)).toMatchObject({ args: {}, result: { browser_attention: { kind: 'scoped_form_refusal' } } });
    const [step, sourceStep] = recovery.next_call.args.steps;
    const result = runBrowserDataPipeline({ step, store, scope: 'owner', assertActive() {} });
    expect(result.value).toMatchObject([
      { Organization: 'Atlas', Record: '017', source_2_State: '' },
      { Organization: 'Birch', Record: '021', source_2_State: 'open' },
    ]);
    const sourceResult = runBrowserDataPipeline({ step: sourceStep, store, scope: 'owner', assertActive() {} });
    expect(sourceResult.value).toEqual(evidence);
    const response = { step: 2, ...browserDataResult(sourceResult) };
    const ready = call('act-on-web-page', { steps: [step, sourceStep] },
      { done: 2, of: 2, data: [{ step: 1, ...browserDataResult(result) }, response] });
    expect(packet([...history, rejected, ready]).browser_recovery).toMatchObject({
      state: 'scoped_decisions_ready', key_count: 2, data_ref: result.descriptor.data_ref, source_data_ref: sourceResult.descriptor.data_ref,
    });

    for (const source_kind of [undefined, 'object'] as const) {
      const retained = store.keep('owner', source_kind === 'object' ? { outcomes, verified, evidence: draft.evidence } : sourceOnly,
        [{ kind: 'table', page: firstDoc, url: initial, title: 'Starting list', complete: true, truncated: false, loading: false }]);
      const mismatch = reject(retained.descriptor.data_ref, replacement, source_kind);
      const sourceRecovery = packet([...history, mismatch]).browser_recovery;
      expect(sourceRecovery.state).toBe('scoped_sources_needed');
      const [sources, replace] = sourceRecovery.next_call.args.steps;
      expect(sources).toEqual(sourceStep);
      const batch = new Map([[sources.as, sourceResult.descriptor.data_ref]]);
      const corrected = runBrowserDataPipeline({ step: replace, store, scope: 'owner', batch, assertActive() {} });
      expect(JSON.parse(corrected.value as string)).toEqual({ outcomes, verified, evidence });
      const repaired = call('act-on-web-page', { steps: [sources, replace] }, { done: 2, of: 2, data: [
        { step: 1, ...browserDataResult(sourceResult) }, { step: 2, ...browserDataResult(corrected) },
      ] });
      expect(packet([...history, mismatch, repaired]).browser_recovery).toMatchObject({
        state: 'scoped_sources_ready', data_ref: corrected.descriptor.data_ref, group: 'evidence',
      });
    }

    const incorrect = { outcomes, verified: [['017', 'Atlas', 'pending'], ['021', 'Birch', '']], evidence };
    const observed = checkBrowserDecisionCoverage(scope!, JSON.stringify(incorrect), contract);
    expect(observed?.verified_replacement).toEqual({ group: 'verified', expected: 1 });
    const unknownDecision = { ...incorrect, outcomes: [outcomes[0], ['Birch', '021', 'guessed', 'independent-open']] };
    expect(checkBrowserDecisionCoverage(scope!, JSON.stringify(unknownDecision), contract)).toBeUndefined();
    const noSubset = request.replace('Keep only records shown open. ', '');
    const noSubsetScope = browserFormCoverageScope(noSubset, browserTableInputs(history, noSubset), context);
    expect(checkBrowserDecisionCoverage(noSubsetScope!, JSON.stringify(incorrect), contract)).toBeUndefined();

    const conflict = table(initial, firstDoc, 'Starting list', [['Atlas', '017', 'pending'], ['Birch', '021', 'closed']]);
    const conflictingScope = browserFormCoverageScope(request, browserTableInputs([conflict, second, blocked, form], request), context);
    const conflictingDraft = { ...incorrect, evidence: [evidence[0], ['Starting list', initial, 'listed', 'Birch', '021', 'closed'], ...evidence.slice(1)] };
    expect(checkBrowserDecisionCoverage(conflictingScope!, JSON.stringify(conflictingDraft), contract)).toBeUndefined();

    for (const source_kind of [undefined, 'object'] as const) {
      const retained = store.keep('owner', source_kind === 'object' ? incorrect : JSON.stringify(incorrect),
        [{ kind: 'table', page: firstDoc, url: initial, title: 'Starting list', complete: true, truncated: false, loading: false }]);
      const mismatch = reject(retained.descriptor.data_ref, observed, source_kind);
      const correction = packet([...history, mismatch]).browser_recovery;
      expect(correction.state).toBe('scoped_verified_needed');
      const batch = new Map<string, string>();
      const receipts = correction.next_call.args.steps.map((step: typeof sourceStep, i: number) => {
        const repaired = runBrowserDataPipeline({ step, store, scope: 'owner', batch, assertActive() {} });
        if (step.as) batch.set(step.as, repaired.descriptor.data_ref);
        if (i === 1) expect(JSON.parse(repaired.value as string)).toEqual({ outcomes, verified, evidence });
        return { step: i + 1, ...browserDataResult(repaired) };
      });
      const completed = call('act-on-web-page', correction.next_call.args, { done: 2, of: 2, data: receipts });
      expect(packet([...history, mismatch, completed]).browser_recovery).toMatchObject({
        state: 'scoped_verified_ready', data_ref: receipts[1].data_ref, group: 'verified',
      });
    }

    const reasonDraft = { outcomes: [['Atlas', '017', 'unresolved', 'no-independent-match'], outcomes[1]], verified, evidence };
    const reasonCoverage = checkBrowserDecisionCoverage(scope!, JSON.stringify(reasonDraft), contract);
    expect(reasonCoverage).toEqual({ group: 'outcomes', key_columns: ['Organization', 'Record'], expected_keys: 2,
      missing_keys: [], reason_replacement: 1 });
    const noPolicy = request.replace('If an independent source is incomplete, leave an anchor-only record unresolved. ', '');
    const noPolicyScope = browserFormCoverageScope(noPolicy, browserTableInputs(history, noPolicy), context);
    expect(checkBrowserDecisionCoverage(noPolicyScope!, JSON.stringify(reasonDraft), contract)).toBeUndefined();
    const noBlockedEvidence = { ...reasonDraft, evidence: [...evidence.slice(0, -1), ['Independent list', next, 'empty', '', '', '']] };
    expect(checkBrowserDecisionCoverage(scope!, JSON.stringify(noBlockedEvidence), contract)).toBeUndefined();

    const keepDraft = (input: unknown) => store.keep('owner', JSON.stringify(input), [
      { kind: 'table', page: firstDoc, url: initial, title: 'Starting list', complete: true, truncated: false, loading: false },
    ]).descriptor.data_ref;
    const refusal = reject(keepDraft(reasonDraft), reasonCoverage);
    const fix = packet([...history, refusal]).browser_recovery;
    expect(fix.state).toBe('scoped_reasons_needed');
    const [match, replace] = fix.next_call.args.steps;
    const matched = runBrowserDataPipeline({ step: match, store, scope: 'owner', assertActive() {} });
    const batch = new Map<string, string>([[match.as, matched.descriptor.data_ref]]);
    const fixed = runBrowserDataPipeline({ step: replace, store, scope: 'owner', batch, assertActive() {} });
    expect(JSON.parse(fixed.value as string)).toEqual({ outcomes, verified, evidence });
    const replay = runBrowserDataPipeline({ step: { ...replace, source: keepDraft(noBlockedEvidence) },
      store, scope: 'owner', batch, assertActive() {} });
    expect(JSON.parse(replay.value as string)).toEqual(noBlockedEvidence);
    const replayed = runBrowserDataPipeline({ step: { ...replace, source: keepDraft({ ...reasonDraft,
      outcomes: [[...outcomes[0]!.slice(0, 3), 'manual-check'], outcomes[1]] }) },
      store, scope: 'owner', batch, assertActive() {} });
    expect((JSON.parse(replayed.value as string).outcomes)[0][3]).toBe('manual-check');
    const completed = call('act-on-web-page', fix.next_call.args,
      { done: 2, of: 2, data: [{ step: 1, ...browserDataResult(matched) }, { step: 2, ...browserDataResult(fixed) }] });
    expect(packet([...history, refusal, completed]).browser_recovery).toMatchObject({
      state: 'scoped_reasons_ready', data_ref: fixed.descriptor.data_ref, group: 'outcomes',
    });

    const bothWrong = { ...reasonDraft, verified: incorrect.verified };
    const combined = checkBrowserDecisionCoverage(scope!, JSON.stringify(bothWrong), contract);
    expect(combined).toEqual({ ...reasonCoverage, verified_replacement: { group: 'verified', expected: 1 } });
    for (const source_kind of [undefined, 'object'] as const) {
      const ref = source_kind === 'object' ? store.keep('owner', bothWrong, [
        { kind: 'table', page: firstDoc, url: initial, title: 'Starting list', complete: true, truncated: false, loading: false },
      ]).descriptor.data_ref : keepDraft(bothWrong);
      const combinedRefusal = reject(ref, combined, source_kind);
      const recovery = packet([...history, combinedRefusal]).browser_recovery;
      expect(recovery).toMatchObject({ state: 'scoped_form_needed', coverage: combined });
      const steps: Array<typeof sourceStep> = recovery.next_call.args.steps;
      const bindings = new Map<string, string>();
      const receipts = steps.map((step, index) => {
        expect(step.do).toBe('data');
        const prepared = runBrowserDataPipeline({ step, store, scope: 'owner', batch: bindings, assertActive() {} });
        if (step.as) bindings.set(step.as, prepared.descriptor.data_ref);
        if (index + 1 === steps.length) expect(JSON.parse(prepared.value as string)).toEqual({ outcomes, verified, evidence });
        return { step: index + 1, ...browserDataResult(prepared), data_ref: prepared.descriptor.data_ref };
      });
      const ready = receipts.at(-1)!;
      const recovered = call('act-on-web-page', { steps }, { done: steps.length, of: steps.length, data: receipts });
      expect(packet([...history, combinedRefusal, recovered]).browser_recovery).toMatchObject({
        state: 'scoped_form_ready', data_ref: ready.data_ref, coverage: combined, field: { page, ref: 'e1' },
      });
    }
  });


  it('places a checked preflight capture before the refused mixed batch', () => {
    const capture = { steps: [{ do: 'table', page, selector: '#source' }] };
    const dispatch = (args: unknown): ChatPriorToolCall => ({ tool_name: 'recued-core/act-on-web-page',
      tier: 2, args: { steps: [...capture.steps, { do: 'data' }, { do: 'click', ref: 'e2' }] }, status: 'error',
      reason: 'invalid_args', started_at: 1, completed_at: 2, result: { browser_guidance: {
        tool: 'recued-core/act-on-web-page', preflight: { dispatched: false }, options: [{ kind: 'capture_before_data', args }],
      } } });
    const packet = (call: ChatPriorToolCall) => JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: [call],
      content: { chat_tail: [], user_message: 'Read the records and prepare the report.' } }).body);
    const accepted = packet(dispatch(capture));
    expect(accepted.browser_recovery).toMatchObject({ state: 'capture_required', next_call: { args: capture } });
    expect(Object.keys(accepted).indexOf('browser_recovery')).toBeGreaterThan(Object.keys(accepted).indexOf('prior_tool_calls'));
    expect(packet(dispatch({ steps: [{ do: 'click', page, ref: 'e2' }] })).browser_recovery).toBeUndefined();
  });

  it('keeps a checked row correction available when the stopped batch has several different row shapes', () => {
    const id = 'data:00000000-0000-0000-0000-000000000001';
    const ledgerColumns = ['Source', 'Reached address', 'Result', 'Organization', 'Identifier', 'Title', 'State'];
    const recovery: BrowserJsonRowsRecovery = { page, ref: 'e1', fill_step: 2, source: id, stage: 'before_fill',
      groups: [
        { key: 'observed_records', columns: ['Organization', 'Identifier', 'Title', 'State'],
          omitted_columns: ['Source', 'Reached address', 'Result'] },
        { key: 'confirmed_records', columns: ['Organization', 'Identifier', 'Title', 'Registry state', 'Publisher state'] },
        { key: 'decision_records', columns: ['Organization', 'Identifier', 'Decision', 'Reason', 'Registry state', 'Publisher state'] },
        { key: 'source_ledger', columns: ledgerColumns, concatenate: { parts: [
          { path: '.other[0]', columns: ledgerColumns }, { path: '.other[1]', columns: ledgerColumns }, '.other[2]',
        ] } },
      ],
    };
    const progress = { total_steps: 3, failed_step: 2, completed_steps: [1], current_page: page, page_state: 'ready', effects: [] };
    const prepare = (batch_progress: unknown): ChatPriorToolCall => ({ tier: 2, status: 'ok', tool_name: 'recued-core/act-on-web-page',
      args: { page, steps: [{ do: 'data' }, { do: 'type', ref: 'e1', value_from: id }, { do: 'click', ref: 'e2' }] },
      started_at: 1, completed_at: 2,
      result: projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: { json_rows_recovery: recovery, batch_progress } },
      ] }),
    });
    const packet = (call: ChatPriorToolCall) => JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: [call],
      content: { chat_tail: [], user_message: 'Prepare the report.' } }).body);
    const steps = [browserJsonRowsRepairStep(recovery)];
    expect(parseBrowserActSteps(steps).ok).toBe(true);
    const current = packet(prepare(progress));
    expect(current.browser_recovery).toMatchObject({ state: 'ordered_rows_needed', failed_step: 2,
      omitted_columns: [{ key: 'observed_records', columns: ['Source', 'Reached address', 'Result'] }],
      next_call: { tool: 'recued-core/act-on-web-page', args: { steps } },
    });
    expect(Object.keys(current).indexOf('browser_recovery')).toBeGreaterThan(Object.keys(current).indexOf('prior_tool_calls'));
    expect(packet(prepare({ ...progress, effects: [{ step: 2, attempted: 1, acknowledged: 1 }] })).browser_recovery).toBeUndefined();
  });

  it('prepares ordered cells from the exact retained text after an acknowledged failed download wait', () => {
    const store = createBrowserDataStore();
    const source = { kind: 'table' as const, page, url: 'https://example.test/items', title: 'Items',
      complete: true, truncated: false, loading: false };
    const text = JSON.stringify({ final: [{ registry_access: 'Public', Record: '007' }], supplemental: [] });
    const saved = store.keep('channel', text, [source]);
    const field = { page, ref: 'e1', fill_step: 2, source: saved.descriptor.data_ref };
    const contract = { ref: 'e1', row_format: 'text_cell_arrays' as const, column_orders: [['Record', 'Registry access']] };
    const recovery = browserJsonRowsRecovery(text, field, contract)!;
    expect(recovery?.groups).toEqual([
      { key: 'final', columns: ['Record', 'registry_access'] }, { key: 'supplemental', columns: [] },
    ]);
    const step = browserJsonRowsRepairStep(recovery);
    const ordered = runBrowserDataPipeline({ store, scope: 'channel', step, assertActive: () => {} });
    expect(ordered.value).toBe('{"final":[["007","Public"]],"supplemental":[]}');
    expect(browserJsonRowsRecovery(JSON.stringify({ final: [{ Registry_access: 'a', 'Registry access': 'b' }] }),
      field, contract)).toBeUndefined();
    expect(browserJsonRowsRecovery(JSON.stringify({ final: '[["007","Public"]]' }), field, contract)).toBeUndefined();

    const view = { page, outline: '# Items', read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
      loading: false, complete: true, truncated: false } };
    const details = {
      batch_progress: { total_steps: 3, failed_step: 3, completed_steps: [1, 2], current_page: page, page_state: 'ready',
        effects: [{ step: 2, attempted: 1, acknowledged: 1 }, { step: 3, attempted: 1, acknowledged: 1 }] },
      post_action: { after_step: 3, before_page: page, current_page: page, transition: 'same_document',
        action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh', view },
      json_rows_recovery: recovery,
    };
    const rawError = { code: 'INGREDIENT_ADAPTER_ALL_FAILED', source: { ingredient_slug: 'dom-act' }, details };
    expect(readBrowserFailure({ code: rawError.code, browser_failure: { slug: 'dom-act', details } })?.details.json_rows_recovery).toEqual(recovery);
    expect(readBrowserFailure({ code: rawError.code, browser_failure: { slug: 'dom-act', details: {
      ...details, json_rows_recovery: { ...recovery, page: 'bridge:owner:7:OTHER' },
    } } })).toBeUndefined();
    const prefill = { ...recovery, stage: 'before_fill' as const };
    const before = { json_rows_recovery: prefill,
      batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1], current_page: page, page_state: 'ready', effects: [] } };
    const prefillResult = (proof: unknown) => readBrowserFailure({ code: 'DOM_CHECK_FAILED',
      browser_failure: { slug: 'dom-act', details: proof } });
    expect(prefillResult(before)?.details.json_rows_recovery).toEqual(prefill);
    for (const attempted of [
      { ...before.batch_progress, effects: [{ step: 2, attempted: 1, acknowledged: 1 }] },
      { ...before.batch_progress, current_page: 'bridge:owner:7:OTHER' },
    ]) expect(prefillResult({ ...before, batch_progress: attempted })).toBeUndefined();
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, args: {}, status: 'ok', started_at: 1, completed_at: 2,
      result: projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [rawError] }) };
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: [call],
      content: { chat_tail: [], user_message: 'Prepare the report.' } }).body);
    expect(packet.browser_recovery.next_call.args.steps).toEqual([step]);
    expect(Object.keys(packet).indexOf('browser_recovery')).toBeGreaterThan(Object.keys(packet).indexOf('prior_tool_calls'));
    const ready = { ...call, result: projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [
      { ...rawError, details: { ...details, json_rows_recovery: { ...recovery, ordered_data_ref: ordered.descriptor.data_ref } } },
    ] }) };
    const offered = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: [ready],
      content: { chat_tail: [], user_message: 'Prepare the report.' } }).body).browser_recovery;
    expect(offered).toMatchObject({ state: 'ordered_rows_ready', field: { page, ref: 'e1' },
      value_from: ordered.descriptor.data_ref, next_call: { args: { steps: [{ do: 'data',
        source: ordered.descriptor.data_ref, pipeline: [{ transform: 'json_parse' }] }] } } });
  });

  it('offers the exact ordered fill after schema rejection and retains it after its read-only preview', () => {
    const arrays = [{ key: 'readings', columns: ['Name', 'Reported'] }, { key: 'changes', columns: ['Name', 'Delta', 'Closed'] }];
    const rows = { readings: [{ Reported: '0024', Name: 'River' }],
      changes: [{ Delta: null, Closed: false, Name: 'River' }, { Delta: 0, Name: 'Rain', Closed: true }] };
    const store = createBrowserDataStore();
    const input = store.keep('owner', JSON.stringify(rows), [{ kind: 'read', page, url: 'https://example.test/form', title: 'Entry',
      complete: true, truncated: false, loading: false }]);
    const field = { page, ref: 'e1', fill_step: 1, source: input.descriptor.data_ref };
    const recovery = browserJsonRowsFromNamedArrays(input.value, field, arrays, 'after_schema_rejection')!;
    const step = browserJsonRowsRepairStep(recovery);
    const ordered = runBrowserDataPipeline({ step, scope: 'owner', store, assertActive() {} });
    expect(JSON.parse(String(ordered.value))).toEqual({
      readings: [['River', '0024']], changes: [['River', null, false], ['Rain', 0, true]],
    });
    expect(browserJsonRowsFromNamedArrays(ordered.value, field, arrays, 'after_schema_rejection')).toBeUndefined();
    expect(browserJsonRowsFromNamedArrays(JSON.stringify({ ...rows, notes: [] }), field, arrays, 'after_schema_rejection')).toBeUndefined();
    expect(browserJsonRowsFromNamedArrays(JSON.stringify({ ...rows, readings: [{ ...rows.readings[0], Note: 'Retain me' }] }),
      field, arrays, 'after_schema_rejection')).toBeUndefined();
    expect(browserJsonRowsFromNamedArrays(JSON.stringify({ ...rows, changes: [{ Name: 'River', Delta: {} }] }),
      field, arrays, 'after_schema_rejection')).toBeUndefined();

    const proof = readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { slug: 'dom-act', details: {
      batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], current_page: page, page_state: 'ready',
        effects: [{ step: 1, attempted: 1, acknowledged: 1 }, { step: 2, attempted: 1, acknowledged: 1 }] },
      post_action: { after_step: 2, before_page: page, current_page: page, transition: 'same_document',
        action_status: 'acknowledged', check_status: 'not_requested', application_outcome: 'unverified', view_status: 'fresh',
      view: { page, url: 'https://example.test/form', outline: '# Entry', read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
          loading: false, complete: true, truncated: false, settled: true } } },
      json_rows_recovery: { ...recovery, ordered_data_ref: ordered.descriptor.data_ref },
    } } });
    expect(proof?.details.json_rows_recovery?.stage).toBe('after_schema_rejection');
    const actions = parseBrowserActSteps([{ do: 'type', ref: 'e1', value_from: input.descriptor.data_ref }, { do: 'click', ref: 'e2' }]);
    expect(actions.ok).toBe(true);
    if (!actions.ok) return;
    expect(confirmedJsonFill(actions.steps, page, page, proof!.details, 'DOM_CHECK_FAILED')).toBeUndefined();
    const rejection = { rowSchemaRejected: true };
    expect(confirmedJsonFill(actions.steps, page, page, proof!.details, 'DOM_CHECK_FAILED', rejection)?.position).toBe(0);
    const byAddress = parseBrowserActSteps([
      { do: 'type', url: 'https://example.test/form', selector: '#rows', value_from: input.descriptor.data_ref },
      { do: 'click', selector: '#send' },
    ]);
    expect(byAddress.ok).toBe(true);
    if (!byAddress.ok) return;
    const confirmed = (acknowledgedFill?: { step: number; page: string; selector: string }) =>
      confirmedJsonFill(byAddress.steps, page, page, proof!.details, 'DOM_CHECK_FAILED', { ...rejection, acknowledgedFill });
    const binding = { step: 1, page, selector: '#rows' };
    expect(confirmed()).toBeUndefined();
    expect(confirmed(binding)?.position).toBe(0);
    expect(confirmed({ ...binding, page: 'bridge:local:2:OTHER' })).toBeUndefined();
    expect(confirmed({ ...binding, step: 2 })).toBeUndefined();
    expect(confirmed({ ...binding, selector: '#another-field' })).toBeUndefined();
    const literal = parseBrowserActSteps([
      { do: 'type', ref: 'e1', value: JSON.stringify(rows) }, { do: 'click', ref: 'e2' },
    ]);
    expect(literal.ok).toBe(true);
    if (!literal.ok) return;
    const acknowledgedFill = { step: 1, page, ref: 'e1' };
    const literalConfirmation = (options?: Parameters<typeof confirmedJsonFill>[5]) =>
      confirmedJsonFill(literal.steps, page, page, proof!.details, 'DOM_CHECK_FAILED', options);
    expect(literalConfirmation({ ...rejection, acknowledgedFill })?.fill.value).toEqual(JSON.stringify(rows));
    expect(literalConfirmation({ acknowledgedFill })).toBeUndefined();
    expect(literalConfirmation(rejection)).toBeUndefined();
    expect(literalConfirmation({ ...rejection, acknowledgedFill: { ...acknowledgedFill, ref: 'e8' } })).toBeUndefined();
    expect(literalConfirmation({ ...rejection, acknowledgedFill: { ...acknowledgedFill, page: 'bridge:local:2:OTHER' } })).toBeUndefined();
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args: { page, steps: actions.steps },
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: proof!.details },
      ] } };
    const fill = { do: 'type', page, ref: 'e1', value_from: ordered.descriptor.data_ref };
    const preview = { do: 'data' as const, source: ordered.descriptor.data_ref, pipeline: [{ transform: 'json_parse' as const }] };
    const expected = { state: 'ordered_rows_ready', value_from: ordered.descriptor.data_ref, field: { page, ref: 'e1' },
      next_call: { tool: call.tool_name, args: { steps: [fill] } },
      preview_call: { tool: call.tool_name, args: { steps: [preview] } } };
    expect(activeBrowserRecovery(call)).toMatchObject({ ...expected, note: expect.stringContaining('alternate draft') });
    expect(activeBrowserRecovery(call)?.next_call?.args.steps).toEqual([fill]);
    const comparison_issues = [{ kind: 'group_selected_one_value', operation: 1, field: 'Delta', output: 'change',
      operator: 'first', groups: 1 }];
    const checked = { ...call, result: { recipe_id: 'act-on-web-page', success: false, errors: [
      { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: { ...proof!.details,
        json_rows_recovery: { ...proof!.details.json_rows_recovery, comparison_issues } } },
    ] } };
    expect(activeBrowserRecovery(checked)).toMatchObject({ ...expected, comparison_issues,
      note: expect.stringContaining('Review the comparison issues') });
    const projection = projectBrowserAgentEvidence(call.result as Record<string, unknown>);
    expect(projection).toMatchObject({ browser_guidance: { options: [{ kind: 'fill_ordered_json_rows', step: fill,
      preview_step: preview }] } });
    const previewed = (source: string): ChatPriorToolCall => {
      const step = { ...preview, source };
      const read = runBrowserDataPipeline({ step, scope: 'owner', store, assertActive() {} });
      return { ...call, args: { steps: [step] }, result: { recipe_id: 'act-on-web-page', success: true, output: {
        render: [{ type: 'json', data: { done: 1, of: 1, data: [{ ...read.descriptor, step: 1, value: read.value }] } }],
      } } };
    };
    const packet = (following: ChatPriorToolCall[] = []) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], prior_tool_calls: [{ ...call, result: projection }, ...following], deduplicate_browser_reads: true,
      content: { chat_tail: [], user_message: 'Prepare the report.' },
    }).body);
    const compacted = packet();
    expect(compacted.prior_tool_calls[0].result.errors[0].details.post_action.view_ref).toBeDefined();
    expect(compacted.browser_recovery).toMatchObject(expected);
    expect(packet([previewed(ordered.descriptor.data_ref)]).browser_recovery).toMatchObject({ ...expected, result_call: 2 });
    expect(packet([previewed(input.descriptor.data_ref)]).browser_recovery).toBeUndefined();
  });

  it('offers literal traversal caps for observed linked records and preserves a single-page hint when Next is absent', () => {
    const cards = '<main>' + ['Arden', 'Blake', 'Casey'].map(name => `<article class="card"><b class="name">${name}</b><i class="price">£2.00</i></article>`).join('');
    for (const next of ['', '<a href="/items/2">Next</a>']) {
      const html = cards + next + '</main>', url = 'https://example.test/items/1';
      const hint = browserCollectHint(html, url)!, before = JSON.stringify(hint);
      expect(hint.step.max_pages).toBe(1);
      const extraction_targets = browserExtractionTargets(html, { url, whole: true, complete: true, collection: hint });
      const sent = native(render('inspect-web-page', { page, collection_hint: hint, extraction_targets }));
      const step = sent.browser_guidance.options.find((option: { kind: string }) => option.kind === 'collect').step;
      expect(step).toMatchObject({ max_pages: next ? 20 : 1, max_items: next ? 500 : 200 });
      expect(parseBrowserActSteps([step]).ok).toBe(true);
      expect(parseBrowserActSteps([{ ...step, max_pages: 0, max_items: 0 }]).ok).toBe(false);
      expect(JSON.stringify(hint)).toBe(before);
    }
  });

  it.each([false, true])('offers prose for an actual empty scoped entry capture without changing coverage or executing the option (loading=%s)', async loading => {
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => ({ kind: 'completed', bridge_client_token_id: 'owner', attempts: 1,
      result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.12', idempotency_key_seen: false, status: 'ok',
        outputs: { page: '7:DOC1', url: 'https://example.test/prose', title: 'Prose', loading, truncated: false,
          html: '<article class="card"><p>Observed prose remains readable.</p></article>', selector_matches: 10, selected_index: 1 } } }));
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      pageReads: createPageReadStore(), data: createBrowserDataStore(),
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const answer = await adapter({ slug: 'dom-act', risk_tier: 'read', input: { target: '*://*/*', page: '7:DOC1',
      steps: [{ do: 'read', selector: '.card', data_format: 'entries' }] }, output: {} });
    const packet = native(render('act-on-web-page', answer));
    const read = packet.output.render[0].data.tabs[0].reads[0];
    expect(read.data_hint).toMatchObject({ representation: 'semantic_entries', row_count: 0 });
    expect(read.data_hint).not.toHaveProperty('step');
    expect(read.read_state).toMatchObject({ scope: { kind: 'element', matched_count: 10, selected_index: 1 }, complete: !loading });
    expect(packet.browser_guidance.empty_entries).toMatchObject({ captured_rows: 0, source_complete: !loading, scope: 'captured_element_entries' });
    const options = packet.browser_guidance.options;
    expect(options.map((option: { kind: string }) => option.kind)).toEqual(['read_prose']);
    expect(options[0].step).toEqual({ do: 'read', page: packet.output.render[0].data.tabs[0].page, form: 'text' });
    expect(parseBrowserActSteps([options[0].step]).ok).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    // Zero remains a legitimate explicit count of this retained representation.
    const counted = await adapter({ slug: 'dom-act', risk_tier: 'read', input: { target: '*://*/*',
      steps: [{ do: 'data', source: read.data_ref, pipeline: [{ transform: 'count' }] }] }, output: {} });
    expect(counted).toMatchObject({ data: [{ value: 0, source_complete: !loading }] });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('keeps empty-entry feedback without inventing a prose action from a URL', () => {
    const store = createBrowserDataStore();
    const saved = store.keep('owner', [], [{ kind: 'read', page: '7:DOC1', url: 'https://example.test', title: '',
      complete: true, truncated: false, loading: false, coverage: { representation: 'entries' } }]);
    const packet = native(render('inspect-web-page', { page: 'https://example.test', data_format: 'entries',
      data_ref: saved.descriptor.data_ref, data_source_complete: true, data_hint: browserDataHint(saved) }));
    expect(packet.browser_guidance).toMatchObject({ empty_entries: { captured_rows: 0, scope: 'unknown', source_complete: true }, options: [] });
  });
  it('puts selector cardinality and selected ordinal at the native boundary without prescribing another read', () => {
    const read = { page, outline: 'First quote', complete: true, read_state: { source: 'bridge_read',
      scope: { kind: 'element', form: 'outline', selector: '.quote', first_match: true, matched_count: 10, selected_index: 1 },
      loading: false, complete: true, truncated: false } };
    const packet = native(render('act-on-web-page', { tabs: [{ page, reads: [read] }] }));
    expect(packet.browser_attention).toMatchObject({ kind: 'element_selection', scope: { matched_count: 10, selected_index: 1 },
      selection: { index_base: 1, order: 'dom', selected_roots: 1 }, page });
    expect(packet.browser_attention).not.toHaveProperty('next_step');
    expect(packet.output.render[0].data.tabs[0].reads[0].read_state.complete).toBe(true);
  });
  it('shows a checked projection repair and earlier whole values at the native boundary without executing it', () => {
    const store = createBrowserDataStore();
    const saved = store.keep('owner', [{ 'Full Name': 'Blake' }, { 'Full Name': 'Arden' }],
      [{ kind: 'table', page, url: 'https://example.test', title: '', complete: true, truncated: false, loading: false }]);
    let caught: unknown;
    try { runBrowserDataPipeline({ step: { do: 'data', source: saved.descriptor.data_ref,
      pipeline: [{ transform: 'sort', field: 'Full Name' }, { transform: 'project', expression: { name: '{{item["Full Name"]}}' } }] },
      store, scope: 'owner', assertActive() {} }); } catch (error) { caught = error; }
    const details = { ...readBrowserFailure(caught)!.details,
      batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [], recovery: 'inspect_before_repeating_actions' },
      completed_data: [{ step: 1, from: 'table',
      ...browserRetainedData(saved.descriptor), value_omitted: false, value: saved.value }] };
    const result = { recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] };
    const before = JSON.stringify(result), packet = native(result);
    const repair = packet.browser_guidance.options.find((option: { kind: string }) => option.kind === 'data_repair');
    expect(repair).toMatchObject({ input_kind: 'array', step: { source: saved.descriptor.data_ref } });
    const parsed = parseBrowserDataStep(repair.step);
    if (!parsed.ok) throw Error(parsed.error);
    expect(runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} }).value)
      .toEqual([{ name: 'Arden' }, { name: 'Blake' }]);
    expect(packet.errors[0].details.completed_data[0].value).toEqual(saved.value);
    expect(packet.browser_guidance.result_use).toBeDefined();
    expect(JSON.stringify(packet.browser_guidance).length).toBeLessThanOrEqual(1_800);
    expect(JSON.stringify(result)).toBe(before);
    for (const repair_step of [{ do: 'click', ref: 'e1' }, { ...repair.step, source: 'data:00000000-0000-0000-0000-000000000000' }]) {
      expect(readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { slug: 'dom-act',
        details: { data_failure: { ...details.data_failure, repair_step } } } })).toBeUndefined();
    }
  });

  it('offers the exact retained numeric branch with missing values explicit before any downstream comparison', () => {
    const store = createBrowserDataStore();
    const priced = { sku: 'A', type: 'selected', price: '$10.49' };
    const unavailable = { sku: 'B', type: 'selected', price: 'Unavailable' };
    const rows = [priced, priced, unavailable, { sku: 'C', type: 'other', price: '$0.50' }];
    const saved = store.keep('owner', rows,
      [{ kind: 'collection', page, url: 'https://example.test', title: '', complete: true, truncated: false, loading: false }]);
    const selection = [
      { transform: 'filter', field: 'type', operator: 'equal', value: 'selected' },
      { transform: 'unique', field: 'sku', id: 'selected' },
      { transform: 'count', input: '$selected', id: 'distinct_count' },
      { transform: 'filter', array: '$selected', field: 'price', operator: 'is_not_empty', id: 'numeric_inputs' },
    ];
    const conversion = { transform: 'map', apply: 'to_number', array: '$numeric_inputs', field: 'price', output_field: 'amount',
      format: { style: 'currency', unit: '$', decimal: '.' }, id: 'amounts' };
    const normalized = { ...conversion, on_invalid: 'null' };
    const rank = { transform: 'min_by', array: '$amounts', value_type: 'number', field: 'amount' };
    const diagnose = (operations: unknown[]) => {
      const proposed = parseBrowserDataStep({ do: 'data', source: 'latest', pipeline: [
        ...selection, ...operations, { transform: 'count', id: 'count' },
      ], return: ['count'] });
      if (!proposed.ok) throw Error(proposed.error);
      try {
        runBrowserDataPipeline({ step: proposed.step, store, scope: 'owner', latest: saved.descriptor.data_ref, assertActive() {} });
      } catch (error) {
        const failure = readBrowserFailure(error);
        if (failure) return failure.details;
        throw error;
      }
      throw new Error('Expected strict numeric execution to fail');
    };
    for (const { operations, converted, invalid } of [
      { operations: [conversion], converted: 1, invalid: 1 },
      { operations: [normalized, rank], converted: 1, invalid: 1 },
      { operations: [normalized, { ...rank, array: '$numeric_inputs' }], converted: 0, invalid: 2 },
    ]) {
      const details = diagnose(operations);
      expect(details.data_failure).toMatchObject({ operation: selection.length + operations.length,
        numeric: { converted, invalid, excluded: 0 } });
      const packet = native({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: { ...details,
          batch_progress: { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [], recovery: 'inspect_before_repeating_actions' },
          completed_data: [{ step: 1, from: 'collection', ...browserRetainedData(saved.descriptor), value_omitted: false, value: saved.value }],
        } }] });
      const repair = packet.browser_guidance.options.find((option: { kind: string }) => option.kind === 'data_repair');
      expect(JSON.stringify(packet.browser_guidance).length).toBeLessThanOrEqual(1_800);
      expect(repair.step).toEqual({ do: 'data', source: saved.descriptor.data_ref, pipeline: [...selection, normalized] });
      const parsed = parseBrowserDataStep(repair.step);
      if (!parsed.ok) throw Error(parsed.error);
      expect(runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} }))
        .toMatchObject({ value: [{ ...priced, amount: 10.49 }, { ...unavailable, amount: null }],
          numeric_operations: [{ converted: 1, invalid: 1, excluded: 0 }] });
    }
    expect(store.read('owner', saved.descriptor.data_ref).value).toEqual(rows);
    expect(diagnose([{ ...conversion, field: 'missing' }]).data_failure).not.toHaveProperty('repair_step');
    expect(diagnose([normalized, { ...rank, array: '$input' }]).data_failure).not.toHaveProperty('repair_step');
  });

  it('promotes formatting sufficient computed results in both actual batch shapes without promoting partial coverage', () => {
    const ref = 'data:12345678-1234-1234-1234-123456789abc';
    for (const source_complete of [true, false]) for (const shape of [
      { data: [{ data_ref: ref, source_complete, value: [{ count: 2, last: 'Observed phrase' }] }] },
      { tabs: [{ page, reads: [{ data: { data_ref: ref, source_complete, value: [{ count: 2, last: 'Observed phrase' }] } }] }] },
    ]) {
      const sent = native(render('act-on-web-page', shape));
      expect(sent.browser_guidance.result_use).toMatchObject({ value_returned: true, source_complete });
      expect(JSON.stringify(sent.browser_guidance).length).toBeLessThanOrEqual(1_800);
    }
    expect(native(render('act-on-web-page', { data: [{ data_ref: ref, source_complete: true, value_omitted: true }] })).browser_guidance?.result_use)
      .toBeUndefined();
    const value = { data_ref: ref, source_complete: false, value_omitted: true, scalar_preview: { count: 19, finished: false } };
    const packet = native(render('act-on-web-page', { data: [value] }));
    expect(packet.output.render[0].data.data[0]).toEqual(value);
    expect(packet.browser_guidance.result_use).toMatchObject({ value_returned: false, source_complete: false, scalar_fields_returned: ['count', 'finished'] });
  });

  it('uses verified recovery through the end when advising on a returned collection value', () => {
    const data_ref = 'data:12345678-1234-1234-1234-123456789abc';
    const start = 'https://example.test/list', next = 'https://example.test/list/2';
    const source = (address: string, url: string, complete: boolean) => ({ kind: 'collection', page, url, complete,
      loading: false, truncated: false, coverage: {
        pages: [{ url: address, items: 2 }], pages_processed: 1, items_processed: 2, loading_pages: 0,
        pagination: { exhausted: complete, stop_reason: complete ? 'next_not_found' : 'items_not_found' },
      } });
    const first = source(start, next, false), resumed = source(next, next, true);
    const read = (sources: unknown) => native(render('act-on-web-page', { data: [{
      data_ref, source_complete: false, value: [{ id: 'A' }, { id: 'B' }], sources,
      collection_source_counts: { observed_rows: 4, rows_processed_by_window: [2, 2], terminal_window: true },
    }] })).browser_guidance.result_use;
    expect(read([first, resumed])).toMatchObject({ source_complete: false, linked_collection_complete: true,
      note: expect.stringContaining('continued through the earlier stop and reached the end') });
    for (const sources of [[first], [first, source(next + '/unrelated', next, true)], [{ ...first, truncated: true }, resumed]]) {
      const partial = read(sources);
      expect(partial).not.toHaveProperty('linked_collection_complete');
      expect(partial.note).toContain('Incomplete source coverage still needs resolution');
    }
  });

  it('distinguishes a complete ranked record from a scalar-field projection', () => {
    const store = createBrowserDataStore();
    const read = (rows: { label: string; total: number }[], complete = true) => {
      const input = store.keep('owner', rows, [{ kind: 'table', page, url: 'https://example.test/prices',
        title: 'Prices', complete, truncated: !complete, loading: false }]);
      const rank = runBrowserDataPipeline({ step: { do: 'data', source: input.descriptor.data_ref,
        pipeline: [{ transform: 'min_by', field: 'total', value_type: 'number' }] }, store, scope: 'owner', assertActive() {} });
      return native(render('act-on-web-page', { data: [browserDataResult(rank)] }));
    };
    const rows = [{ label: 'A', total: 9 }, { label: 'B', total: 5 }];
    const selected = read(rows);
    expect(selected.output.render[0].data.data[0].value).toEqual(rows[1]);
    expect(selected.browser_guidance.result_use).toMatchObject({ result_kind: 'ranked_record', source_complete: true,
      ranking: { order: 'min', field: 'total', score: 5, compared_count: 2, match_count: 1, tied: false } });
    expect(selected.browser_guidance.options).toEqual([]);
    const tie = read([...rows, { label: 'C', total: 5 }]).browser_guidance;
    expect(tie.result_use).toMatchObject({ result_kind: 'ranked_record', ranking: { match_count: 2, tied: true } });
    expect(tie.options).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'inspect_query_source' })]));
    expect(read(rows, false).browser_guidance.result_use).toMatchObject({ result_kind: 'scalar_fields', source_complete: false });
  });

  it('recovers missing record facts from a scalar query through its exact retained input without browser replay', () => {
    const store = createBrowserDataStore();
    const saved = store.keep('owner', [{ author: 'FACT-SENTINEL', labels: ['selected'] }, { author: 'Other', labels: [] }],
      [{ kind: 'collection', page, url: 'https://example.test/records', title: '', complete: false, truncated: false, loading: false }]);
    for (const named of [false, true]) {
      const count = runBrowserDataPipeline({ step: { do: 'data', source: saved.descriptor.data_ref, pipeline: [
        { transform: 'filter', field: 'labels', operator: 'contains', value: 'selected' }, { transform: 'count', id: 'count' },
      ], ...(named ? { return: ['count'] } : {}) }, store, scope: 'owner', assertActive() {} });
      const result = render('act-on-web-page', { data: [browserDataResult(count)] }), before = JSON.stringify(result);
      const guide = native(result).browser_guidance;
      expect(guide.result_use).toMatchObject({ value_returned: true, result_kind: named ? 'scalar_fields' : 'scalar', record_rows_returned: false, source_complete: false });
      const option = guide.options.find((option: { kind: string }) => option.kind === 'inspect_query_source');
      expect(option.step).toMatchObject({ do: 'data', source: saved.descriptor.data_ref });
      const preview = parseBrowserDataStep(option.step);
      if (!preview.ok) throw Error(preview.error);
      expect(runBrowserDataPipeline({ step: preview.step, store, scope: 'owner', assertActive() {} }).value).toEqual(saved.value);
      const query = parseBrowserDataStep({ ...option.step, pipeline: [
        { transform: 'filter', field: 'labels', operator: 'contains', value: 'selected' },
        { transform: 'map', expression: { author: '{{item.author}}' } },
      ] });
      if (!query.ok) throw Error(query.error);
      const recovered = runBrowserDataPipeline({ step: query.step, store, scope: 'owner', assertActive() {} });
      expect(recovered.value).toEqual([{ author: 'FACT-SENTINEL' }]); expect(recovered.descriptor.source_complete).toBe(false);
      expect(() => runBrowserDataPipeline({ step: query.step, store, scope: 'different-owner', assertActive() {} })).toThrow();
      expect(count.value).toEqual(named ? { count: 1 } : 1); expect(JSON.stringify(result)).toBe(before);
      expect(JSON.stringify(guide)).not.toContain('FACT-SENTINEL'); expect(JSON.stringify(guide).length).toBeLessThanOrEqual(1_800);
      for (const input_source of [undefined, { data_ref: saved.descriptor.data_ref, kind: 'number' }, { data_ref: 'forged', kind: 'array' }]) {
        const packet = native(render('act-on-web-page', { data: [{ ...browserDataResult(count), input_source }] }));
        expect(packet.browser_guidance.result_use.value_returned).toBe(true);
        expect(packet.browser_guidance.options).toEqual([]);
      }
    }
  });

  it('executes the rows-and-count branch example with a requested filter while preserving source coverage', () => {
    const store = createBrowserDataStore();
    const saved = store.keep('owner', [{ name: 'Arden', labels: ['chosen'] }, { name: 'Blake', labels: [] }, { name: 'Cedar', labels: ['chosen'] }],
      [{ kind: 'collection', page, url: 'https://example.test', title: '', complete: false, truncated: true, loading: false }]);
    const hint = browserDataHint(saved);
    const view = { data_ref: saved.descriptor.data_ref, data_source_complete: false, data_hint: hint };
    const packet = native(render('act-on-web-page', { tabs: [{ page, reads: [{ collection: view }] }] }));
    const example = packet.browser_guidance.options.find((option: { kind: string }) => option.kind === 'data').step;
    const whole = parseBrowserDataStep(example);
    if (!whole.ok) throw Error(whole.error);
    expect(runBrowserDataPipeline({ step: whole.step, store, scope: 'owner', assertActive() {} }).value)
      .toEqual({ rows: saved.value, count: 3 });
    const parsed = parseBrowserDataStep({ ...example, pipeline: [
      { transform: 'filter', field: 'labels', operator: 'contains', value: 'chosen', id: 'rows' }, ...example.pipeline.slice(1)] });
    if (!parsed.ok) throw Error(parsed.error);
    const result = runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} });
    expect(result.value).toEqual({ rows: [{ name: 'Arden', labels: ['chosen'] }, { name: 'Cedar', labels: ['chosen'] }], count: 2 });
    expect(result.descriptor.source_complete).toBe(false);
  });

  it('offers an exact file-link save and aligned header metadata without inventing actions from active links', () => {
    const html = '<main><table id="records" data-recued-table-layout="1"><thead><tr><th rowspan="2">ID</th><th colspan="2">Identity</th></tr>'
      + '<tr><th>Student Name</th><th>Price</th></tr></thead><tbody><tr><td>001</td><td>Arden</td><td>£9.00</td></tr></tbody></table>'
      + '<a ref="e12" href="/files/report.zip">Report</a><a ref="e13" href="javascript:alert(1)" data-recued-download>Bad</a></main>';
    const targets = browserExtractionTargets(html, { url: 'https://example.test', whole: true, complete: true });
    expect(isBrowserExtractionTargets(targets)).toBe(true);
    expect(targets.tables[0]).toMatchObject({ columns: ['ID', 'Identity / Student Name', 'Identity / Price'], columns_complete: true });
    expect(targets.files).toEqual([{ step: { do: 'download', ref: 'e12' }, label: 'Report' }]);
    const sent = native(render('inspect-web-page', { page, text: 'Observed page', extraction_targets: targets }));
    expect(sent.browser_guidance.options[0]).toMatchObject({ kind: 'save_file', step: { do: 'download', ref: 'e12', page } });
    expect(parseBrowserActSteps([sent.browser_guidance.options[0].step]).ok).toBe(true);
    const legacy = browserExtractionTargets(html.replace(' data-recued-table-layout="1"', ''), { url: 'https://example.test', whole: true, complete: true });
    expect(legacy.tables[0]).toMatchObject({ headers: ['ID', 'Identity', 'Student Name', 'Price'], columns_complete: false });
    expect(legacy.tables[0]).not.toHaveProperty('columns');
  });

  it('offers the sole observed download after an action makes it available on the current page', () => {
    const targets = browserExtractionTargets('<a ref="e12" href="/reports/current"><span>Download report (PDF)</span></a>'
      + '<a ref="e13" href="/help">Download help</a><a ref="e14" href="/format">PDF guide</a>',
      { url: 'https://example.test', whole: true, complete: true });
    expect(targets.files).toEqual([{ step: { do: 'download', ref: 'e12' }, label: 'Download report (PDF)' }]);
    const state = { after_step: 1, action_status: 'acknowledged', check_status: 'not_requested',
      application_outcome: 'unverified', before_page: page, current_page: page, transition: 'same_document', view_status: 'fresh',
      view: { page, outline: '[link: Download report (PDF)](e12)', extraction_targets: targets, read_state: {
        source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, loading: false, complete: true, truncated: false, settled: true,
      } },
    };
    const act = (post_action = state, done = 1) => render('act-on-web-page', { page, post_action, done });
    const result = act();
    const sent = native(result);
    expect(sent.browser_guidance.options).toMatchObject([{ kind: 'save_file', example_label: 'Download report (PDF)',
      step: { do: 'download', ref: 'e12', page } }]);
    expect(parseBrowserActSteps([sent.browser_guidance.options[0].step]).ok).toBe(true);
    expect(sent.browser_state.application_outcome).toBe('unverified');
    expect(native(act({ ...state, current_page: 'bridge:owner:7:DIFFERENT' }))).not.toHaveProperty('browser_guidance');
    expect(native(act({ ...state, view: { ...state.view, read_state: { ...state.view.read_state, settled: false } } })))
      .not.toHaveProperty('browser_guidance');
    expect(native(act(state, 2))).not.toHaveProperty('browser_guidance');
    expect(native({ ...result, output: { render: [...result.output.render,
      { type: 'file_artifact', data: [{ file_ref: 'recued-file:already-saved' }] }] } }))
      .not.toHaveProperty('browser_guidance');
  });

  it('offers only the observed direct file addresses with their owning document', async () => {
    const url = 'https://example.test/directory';
    const first = 'https://example.test/file/first?variant=On%20hold';
    const second = 'https://example.test/file/second';
    const html = '<main><a ref="e4" href="/overview">Overview</a>'
      + '<p>Early edition file address: ' + first + '</p>'
      + '<p>Late edition file address: ' + second + '</p></main>';
    const dispatch = vi.fn(async (): Promise<DispatchOutcome> => ({
      kind: 'completed', bridge_client_token_id: 'owner', attempts: 1,
      result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.16', idempotency_key_seen: false, status: 'ok',
        outputs: { page, url, title: 'Reports', html, truncated: false, document_response_status: 200 } },
    }));
    const adapter = createBridgeDomAdapter({ manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      pageReads: createPageReadStore(), getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }) });
    const answer = await adapter({ slug: 'dom-inspect', risk_tier: 'read', input: { target: '*://*/*', page, form: 'outline' }, output: {} });
    const result = render('inspect-web-page', answer);
    const sent = native(result, 'Save the reports by their displayed file addresses.');
    expect(sent.output.render[0].data.read_state.loading).toBe('unknown');
    expect(sent.browser_guidance.options[0]).toMatchObject({
      kind: 'save_files_by_address', labels: ['Early edition', 'Late edition'],
      steps: [{ do: 'download', page, address: first }, { do: 'download', page, address: second }],
    });
    expect(parseBrowserActSteps(sent.browser_guidance.options[0].steps).ok).toBe(true);
    const linked = native(result, 'Save the reports using their file links. Include each final fetched file URL.');
    expect(linked).not.toHaveProperty('browser_guidance');
    expect(linked.output.render[0].data.extraction_targets.file_addresses).toEqual([
      { label: 'Early edition', address: first }, { label: 'Late edition', address: second },
    ]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it('offers the distinct destinations from captured sitemap rows in step order', () => {
    const [first, second, third] = ['a', 'b', 'c'].map(id => 'https://example.test/item/' + id);
    const sitemap = (locations: string[], locations_complete = true) => ({ kind: 'urlset', locations, locations_complete });
    const reads = [{ step: 2, sitemap: sitemap([second!, third!], false) },
      { step: 1, sitemap: sitemap([first!, second!]) }, { step: 3, sitemap: sitemap([]) }, { step: 4, text: 'Shard unavailable' }];
    const packet = native(render('act-on-web-page', { tabs: reads.map(read => ({ url: 'https://example.test/shard/' + read.step, reads: [read] })) }));
    const [option] = packet.browser_guidance.options;
    expect(option).toMatchObject({ kind: 'read_sitemap_locations', observed_distinct_locations: 3, locations_in_example: 3,
      captured_locations_omitted: true,
      steps: [first, second, third].map(url => ({ do: 'read', url, form: 'text' })) });
    expect(packet.browser_guidance.sitemap_coverage).toMatchObject({ sitemap_reads: 3, reads_without_sitemap: 1,
      addresses_without_sitemap: ['https://example.test/shard/4'] });
    expect(parseBrowserActSteps(option.steps).ok).toBe(true);
    expect(native(render('inspect-web-page', { text: JSON.stringify({ sitemap: sitemap([first!]) }) })))
      .not.toHaveProperty('browser_guidance');
  });

  it('scopes linked detail examples to dates in the captured rows while retaining all listing rows', () => {
    const dates = ['2025-03-31', '2025-04-01', '2025-04-02', '2025-04-03'];
    const urls = dates.map(date => 'https://example.test/notices/' + date);
    const records = dates.map((stamp, index) => ({
      values: { stamp: stamp + ' 14:15 UTC', destination: '/notices/' + stamp }, link_url: urls[index],
    }));
    const collection = { complete: true, records, linked_targets: { field: 'destination', urls } };
    const result = projectBrowserAgentEvidence(render('act-on-web-page', { tabs: [{ page, reads: [{ step: 1, collection }] }] }));
    expect(native(result).browser_guidance.options[0].when).toContain('Copy each selected record.link_url to read.url');
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
      started_at: 1, completed_at: 2, result, args: { page, steps: [{ do: 'collect', items: 'li.notice', max_pages: 1,
        fields: { stamp: { selector: 'time' }, destination: { selector: 'a[href]', attribute: 'href' } } }] } };
    const request = 'Read the original notices published from 2025-04-01 through 2025-04-02.';
    const packet = JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], content: { chat_tail: [], user_message: request }, prior_tool_calls: [call],
    }).body);
    const offered = packet.prior_tool_calls[0].result;
    const option = offered.browser_guidance.options.find((value: { kind: string }) => value.kind === 'read_collected_links');
    expect(option.steps).toEqual(urls.slice(1, 3).map(url => ({ do: 'read', url, form: 'text' })));
    expect(offered.output.render[0].data.tabs[0].reads[0].collection.records).toEqual(records);
  });

  it('reports the visible native form inventory separately from incomplete entries', () => {
    const read = { data_format: 'form_data', entries: [{ name: 'nickname', value: '' }], complete: false,
      form_controls: { complete: true, items: [{ name: 'nickname', type: 'text', disabled: false },
        { name: 'region', type: 'select-one', disabled: true }] } };
    const sent = native(render('act-on-web-page', { tabs: [{ page, reads: [read] }] }));
    expect(sent.browser_guidance).toMatchObject({ options: [], result_use: { form_entries_returned: true, entry_count: 1,
      source_complete: false, visible_controls_complete: true, visible_controls_count: 2 } });
  });

  it('surfaces derived incomplete coverage and an explicitly older source without silently changing either', () => {
    const old = 'data:12345678-1234-1234-1234-123456789abc', newer = 'data:12345678-1234-1234-1234-123456789abd';
    const issue = { kind: 'collection', stop_reason: 'missing_field:tags', records: 27, scanned: 28, requested_pages: 3,
      pages_processed: 2, coverage_complete: false, field: { name: 'tags', many: true, required: true, matches: 0 } };
    const value = { value: 6, source_complete: false, source_issues: [issue], input_source: { selection: 'explicit', data_ref: old, latest_in_batch: newer } };
    for (const shape of [{ data: [value] }, { tabs: [{ page, reads: [{ data: value }] }] }]) {
      const result = render('act-on-web-page', shape), before = JSON.stringify(result);
      expect(native(result).browser_attention).toMatchObject({ kind: 'partial_data', complete: false, source_issues: [issue], source_selection: { selected_ref: old, newer_ref: newer } });
      expect(JSON.stringify(result)).toBe(before);
    }
    expect(native(render('act-on-web-page', { data: [{ ...value, source_issues: undefined }] })).browser_attention)
      .toMatchObject({ kind: 'source_selection', selected_ref: old, newer_ref: newer });
  });

  it('offers checked table and exact-column examples that execute with spaced keys without mutating source evidence', () => {
    const store = createBrowserDataStore();
    const rows = [{ 'Last Name': 'Arden', Amount: '$7.50' }, { 'Last Name': 'Blake', Amount: '$3.00' }];
    const saved = store.keep('owner', rows, [{ kind: 'table', page, url: 'https://example.test', title: '', complete: false, truncated: true, loading: false }]);
    const view = { page, columns: ['Last Name', 'Amount'], rows: rows.map(row => Object.values(row)), data_ref: saved.descriptor.data_ref,
      data_source_complete: false, data_hint: browserDataHint(saved), extraction_targets: { source: 'captured_dom', scope: 'page', source_complete: true,
        tables_complete: true, tables: [{ step: { do: 'table', selector: '#observed' } }] } };
    const result = { ...render('read-web-table', view), browser_guidance: { options: [{ kind: 'forged', step: { do: 'click', ref: 'e1' } }] } };
    const before = JSON.stringify(result), sent = native(result);
    expect(sent.browser_guidance.options[0]).toMatchObject({ kind: 'table', step: { do: 'table', page, selector: '#observed' } });
    const select = sent.browser_guidance.options.find((option: { kind: string }) => option.kind === 'select_columns');
    expect(select).toMatchObject({ source_complete: false, step: { source: saved.descriptor.data_ref, select: ['Last Name', 'Amount'] } });
    const parsed = parseBrowserDataStep(select.step);
    if (!parsed.ok) throw Error(parsed.error);
    const output = runBrowserDataPipeline({ step: parsed.step, store, scope: 'owner', assertActive() {} });
    expect(output.value).toEqual(rows);
    expect(output.descriptor.source_complete).toBe(false);
    expect(JSON.stringify(result)).toBe(before);
    expect(JSON.stringify(sent.browser_guidance).length).toBeLessThanOrEqual(1_800);
    const omitted = { ...saved.descriptor, value_omitted: true };
    for (const shape of [{ data: [omitted] }, { tabs: [{ page, reads: [{ data: omitted }] }] }]) {
      const packet = native(render('act-on-web-page', shape));
      const reuse = packet.browser_guidance.options.find((option: { kind: string }) => option.kind === 'reuse_data');
      const correction = parseBrowserDataStep(reuse.step);
      if (!correction.ok) throw Error(correction.error);
      expect(runBrowserDataPipeline({ step: correction.step, store, scope: 'owner', assertActive() {} }).value).toEqual(rows);
      expect(reuse.source_complete).toBe(false);
    }
  });

  it('offers a checked card collector whose supplied fields can return a filtered set and count in one step', async () => {
    const html = '<main>' + ['Arden', 'Blake', 'Cedar'].map(name => '<article class="card"><b class="name">' + name + '</b><span class="amount">$3.00</span></article>').join('') + '</main>';
    const url = 'https://example.test/items', collection = browserCollectHint(html, url);
    expect(collection).toBeDefined();
    const view = { page, text: 'Cards', collection_hint: collection,
      extraction_targets: browserExtractionTargets(html, { url, whole: true, complete: true, collection }) };
    const sent = native(render('inspect-web-page', view));
    const option = sent.browser_guidance.options.find((value: { kind: string }) => value.kind === 'collect');
    expect(sent.browser_guidance.options.some((value: { kind: string }) => value.kind === 'table')).toBe(false);
    const parsed = parseBrowserActSteps([{ ...option.step, where: { field: 'name', equals: 'Blake' } }]);
    if (!parsed.ok || parsed.steps[0]?.do !== 'collect') throw Error('Expected an executable collection');
    const output = await collectBrowserPages({ spec: parsed.steps[0], read: async () => ({ page, url, title: '', html, truncated: false }),
      navigate: async () => { throw Error('One-page advice must not navigate'); }, assertActive() {} });
    expect(output.records.map(row => row.values.name)).toEqual(['Blake']);
    expect(output).toMatchObject({ count: 1, scanned: 3, coverage: { complete: true } });
    expect(native(render('inspect-web-page', { text: JSON.stringify(view) }))).not.toHaveProperty('browser_guidance');
    expect(native(render('another-recipe', view))).not.toHaveProperty('browser_guidance');
  });

  it('returns schema discovery for a statically invalid mixed collect/data plan before any browser effect', async () => {
    const dispatch = vi.fn();
    const adapter = createBridgeDomAdapter({ getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }),
      pageReads: createPageReadStore(), data: createBrowserDataStore(),
      manifests: { get: slug => KERNEL_MANIFESTS.find(manifest => manifest.slug === slug) ?? null } });
    const error = await adapter({ slug: 'dom-act', risk_tier: 'read', input: { target: '*://*/*', page,
      steps: [{ do: 'collect', items: '.quote', fields: { text: '.text' }, max_pages: 1 },
        { do: 'data', source: 'latest', pipeline: [{ transform: 'filter', field: 'text', operator: 'contains', value: 'chosen' },
          { transform: 'count' }, { transform: 'project', expression: { text: '{{item.text}}' } }] }] }, output: {} }).catch(error => error);
    const details = readBrowserFailure(error)!.details;
    expect(details).toMatchObject({ executed: false, data_schema_step: { do: 'data', describe: ['project', 'map'] } });
    expect(details).not.toHaveProperty('batch_progress'); expect(dispatch).not.toHaveBeenCalled();
    expect(error).toMatchObject({ code: 'DOM_SELECTOR_MISSING' });
    const packet = native({ recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_SELECTOR_MISSING',
      source: { ingredient_slug: 'dom-act' }, details }] });
    expect(packet.browser_guidance.options[0]).toMatchObject({ kind: 'data_schema', step: details.data_schema_step });
    expect(parseBrowserActSteps([packet.browser_guidance.options[0].step]).ok).toBe(true);
  });

  it('promotes canonical refused-data discovery to an executable schema call without replaying the rejected plan', () => {
    const rejected = parseBrowserActSteps([{ do: 'read' }, { do: 'data', pipeline: [{ transform: 'map', expression: '{{item.parts[item.index]}}' }] }]);
    if (rejected.ok) throw Error('Expected refusal');
    const details = { executed: false, data_schema_step: rejected.data_schema_step };
    const failure = { code: 'DOM_SELECTOR_MISSING', browser_failure: { slug: 'dom-act', details } };
    expect(readBrowserFailure(failure)?.details.data_schema_step).toEqual({ do: 'data', describe: ['map'] });
    const sent = native({ recipe_id: 'act-on-web-page', success: false, errors: [{ code: failure.code, source: { ingredient_slug: 'dom-act' }, details }] });
    const parsed = parseBrowserActSteps([sent.browser_guidance.options[0].step]);
    expect(parsed).toMatchObject({ ok: true, steps: [{ do: 'data', describe: ['map'] }] });
    expect(sent.browser_guidance.options[0].step).not.toHaveProperty('pipeline');
    for (const invalid of [
      { executed: false, data_schema_step: { do: 'click', ref: 'e1' } },
      { data_schema_step: rejected.data_schema_step },
    ]) expect(readBrowserFailure({ ...failure, browser_failure: { slug: 'dom-act', details: invalid } })).toBeUndefined();
  });

  it('promotes the validated acknowledged-page read without changing the run or inventing recovery for uncertain delivery', () => {
    const progress = { total_steps: 2, failed_step: 2, completed_steps: [1], effects: [{ step: 1, attempted: 1, acknowledged: 1 }],
      page_state: 'ready', current_page: page, recovery: 'inspect_before_repeating_actions', next_step: { do: 'read', page, form: 'outline' } };
    const result = { recipe_id: 'act-on-web-page', success: false, errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' },
      details: { batch_progress: progress } }], output: { render: [{ type: 'json', data: null }] } };
    const before = JSON.stringify(result), sent = native(result);
    expect(sent.browser_attention).toMatchObject({ kind: 'batch_stopped', failed_step: 2, completed_steps: [1], effects: progress.effects });
    expect(sent.browser_attention).not.toHaveProperty('next_step');
    expect(sent.errors[0].details.batch_progress).not.toHaveProperty('next_step');
    expect(sent.errors[0].details.batch_progress).not.toHaveProperty('recovery');
    expect(JSON.stringify(result)).toBe(before);
    const destination = native({ ...result, errors: [{ ...result.errors[0], details: {
      batch_progress: progress, post_action: { after_step: 1, action_status: 'acknowledged', check_status: 'failed',
        application_outcome: 'unverified', before_page: 'bridge:owner:7:START', current_page: page,
        transition: 'new_document', view_status: 'fresh', view: { page, outline: '# Search results',
          read_state: { source: 'bridge_read', scope: { kind: 'page', form: 'outline' },
            loading: false, complete: true, truncated: false, settled: true } } },
    } }] });
    expect(destination.browser_attention).toMatchObject({ kind: 'batch_stopped', current_page: page });
    expect(destination.browser_attention.note).toContain('Retry only a check still needed');
    expect(destination.browser_state).toMatchObject({ action_status: 'acknowledged', check_status: 'failed',
      application_outcome: 'unverified', current_page: page });
    for (const changed of [
      { ...result, recipe_id: 'unrelated-recipe' },
      { ...result, errors: [{ ...result.errors[0], code: 'ACTION_DELIVERY_UNCERTAIN' }] },
      { ...result, errors: [{ ...result.errors[0], details: { batch_progress: { ...progress, next_step: { do: 'click', ref: 'e1' } } } }] },
    ]) expect(projectBrowserAgentEvidence(changed)).not.toHaveProperty('browser_attention');
  });

  it('distinguishes a stopped required field from completed requested-page coverage in the native packet', () => {
    const collection = { complete: false, count: 27, scanned: 28, stop_reason: 'missing_field:labels', coverage: { complete: false },
      field_failure: { field: 'labels', required: true, many: true, matches: 0, restart_url: 'https://example.com/list/1',
        read_step: { do: 'read', page, form: 'outline' } }, records: [{ values: { text: 'Earlier captured item' } }] };
    const result = render('act-on-web-page', { tabs: [{ reads: [{ collection }] }] });
    const sent = native(result);
    expect(sent.browser_attention).toMatchObject({ kind: 'partial_collection', required: true, matches: 0, continuation: { page, form: 'outline' }, restart_url: collection.field_failure.restart_url });
    expect(sent.browser_attention).not.toHaveProperty('next_step');
    expect(sent.browser_attention.note).not.toMatch(/required:false|inspect|restart at/i);
    expect(result.output.render[0]!.data).toEqual({ tabs: [{ reads: [{ collection }] }] });
    const completeBound = render('act-on-web-page', { tabs: [{ reads: [{ collection: { ...collection, stop_reason: 'max_pages', coverage: { complete: true } } }] }] });
    expect(native(completeBound)).not.toHaveProperty('browser_attention');
  });

  it('offers one executable continuation only at the collection’s observed next address', () => {
    const data_ref = 'data:00000000-0000-0000-0000-000000000001';
    const next_url = 'https://example.com/registry/next';
    const steps = [
      { do: 'go', page, address: next_url },
      { do: 'collect', max_pages: 2, items: '.row', fields: { label: '.label' }, next: { text: 'More' } },
      { do: 'data', pipeline: [{ transform: 'flatten', array: [{ data_ref }, '$input'], depth: 1 },
        { transform: 'unique', keys: ['label'] }] },
    ];
    const collection = { complete: false, stop_reason: 'max_pages', count: 27, scanned: 28, data_ref, next_url,
      coverage: { complete: true, items_processed: 28 }, continuation: { kind: 'next_window', steps } };
    const prompt = (capture: typeof collection) => native(render('act-on-web-page', { tabs: [{ page, reads: [{ collection: capture }] }] }));
    const sent = prompt(collection);
    expect(sent.browser_attention).toMatchObject({ kind: 'collection_continuation', complete: false, window_complete: true,
      items_processed: 28, retained_records: 27, data_ref, next_call: { tool: 'recued-core/act-on-web-page', args: { steps } } });
    expect(parseBrowserActSteps(sent.browser_attention.next_call.args.steps).ok).toBe(true);
    expect(prompt({ ...collection, next_url: 'https://example.com/registry/other' })).not.toHaveProperty('browser_attention');
  });

  it('presents the enabled in-place pagination control while retaining partial collection coverage', async () => {
    const parsed = parseBrowserActSteps([
      { do: 'collect', items: '.row', fields: { name: '.name' }, next: { text: 'More results' }, max_pages: 4 },
    ]);
    if (!parsed.ok || parsed.steps[0]?.do !== 'collect') throw Error('Expected an executable collection');
    const spec = parsed.steps[0];
    const read = (disabled: boolean) => collectBrowserPages({ spec, assertActive() {},
      read: async () => ({ page, url: 'https://example.test/catalog', title: 'Catalog', truncated: false, loading: false,
        html: '<div class="row"><span class="name">Item C</span></div>'
          + '<a href="#"' + (disabled ? ' aria-disabled="true"' : '') + '>More results</a>' }),
      navigate: async () => { throw Error('The collector must not navigate to the same address'); },
    });
    const prompt = (collection: Awaited<ReturnType<typeof read>>) =>
      native(render('act-on-web-page', { tabs: [{ page, reads: [{ collection }] }] }));
    expect(prompt(await read(false)).browser_attention).toMatchObject({
      kind: 'partial_collection', complete: false, returned_records: 1,
      next_call: { tool: 'recued-core/act-on-web-page', args: { steps: [
        { do: 'click', page, text: 'More results', role: 'link' }, { do: 'read' },
      ] } },
    });
    expect(prompt(await read(true)).browser_attention?.next_call).toBeUndefined();
  });

  it('reports source row totals for a connected sequence of distinct, fully processed collection windows', () => {
    const first = 'https://example.com/registry';
    const second = first + '/next';
    const source = (url: string, items: number, pagination: object) => ({ kind: 'collection', url,
      coverage: { pages: [{ url, items }], items_processed: items, pages_processed: 1, loading_pages: 0, pagination } });
    const before = source(first, 480, { exhausted: false, stop_reason: 'max_pages', next_url: second });
    const after = source(second, 50, { exhausted: true, stop_reason: 'next_not_found' });
    const prompt = (sources: unknown[]) => native(render('act-on-web-page', { data: [{ value: 527, sources }] }));
    expect(prompt([after, before]).browser_attention).toMatchObject({ kind: 'collection_window_counts',
      rows_processed_by_window: [480, 50], observed_rows: 530, terminal_window: true });
    expect(prompt([after, { ...before, url: second, coverage: { ...before.coverage,
      pagination: { exhausted: false, stop_reason: 'items_not_found' } } }]).browser_attention).toMatchObject({ observed_rows: 530 });
    expect(prompt([after, { ...before, coverage: { ...before.coverage, pages: [{ url: second, items: 480 }] } }]))
      .not.toHaveProperty('browser_attention');
    expect(prompt([after, { ...before, coverage: { ...before.coverage, items_processed: 478 } }]))
      .not.toHaveProperty('browser_attention');
  });

  it('describes a scoped retained source without prescribing a pipeline for the incomplete excerpt', () => {
    const store = createBrowserDataStore();
    const rows = [{ kind: 'definition_term', section: 'Catalog', group: 'A', text: 'First' },
      { kind: 'definition_term', section: 'Catalog', group: 'A', text: 'Last' },
      { kind: 'definition_term', section: 'Other', group: 'B', text: 'Excluded' }];
    const saved = store.keep('owner', rows, [{ kind: 'read', page, url: 'https://example.com', title: '', complete: true, truncated: false, loading: false }]);
    const data_hint = browserDataHint(saved, 'catalog');
    const view = { page, text: 'First', complete: false, read_state: { source: 'kept_snapshot', scope: { kind: 'section', form: 'text', find: 'Catalog' },
      loading: false, complete: false, truncated: false }, next_step: { do: 'read', page, form: 'text', from: 10 },
      entry_data: { data_ref: saved.descriptor.data_ref, data_source_complete: true, data_hint } };
    const sent = native(render('act-on-web-page', { tabs: [{ reads: [view] }] }));
    expect(sent.browser_attention).toMatchObject({ kind: 'partial_read', complete: false, entry_data: { source_complete: true, requested_section: 'Catalog' } });
    expect(sent.browser_attention.entry_data).not.toHaveProperty('step');
    expect(sent.browser_attention.continuation).toEqual({ page, form: 'text', from: 10 });
    const parsed = parseBrowserActSteps([data_hint.step]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw Error(parsed.error);
    const step = parsed.steps[0];
    if (step?.do !== 'data') throw Error('Expected the retained data hint');
    expect(runBrowserDataPipeline({ step, store, scope: 'owner', assertActive() {} }).value).toEqual([{ group: 'A', count: 2, last: 'Last' }]);
    expect(browserDataHint(saved, 'Not observed')).not.toHaveProperty('requested_section');
    const partial = native(render('act-on-web-page', { tabs: [{ reads: [{ ...view, entry_data: { ...view.entry_data, data_source_complete: false } }] }] }));
    expect(partial.browser_attention.entry_data.source_complete).toBe(false);
    const followup = partial.browser_guidance.options.find((option: { kind: string }) => option.kind === 'entries');
    expect(followup.steps).toMatchObject([{ do: 'read', page, data_format: 'entries' }, { do: 'data', source: 'latest' }]);
    expect(parseBrowserActSteps(followup.steps).ok).toBe(true);
    const omitted = { llm_gateway_context_omitted: true, preview: JSON.stringify(view) };
    expect(projectBrowserAgentEvidence(omitted)).toBe(omitted);
  });
});
