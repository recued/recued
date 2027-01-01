import { describe, expect, it, vi } from 'vitest';
import { isBrowserDataFailure, parseBrowserActSteps, readBrowserFailure, type BridgeResult, type StepMeta } from '@recued/contracts';
import { IngredientError, type Adapter, type ResolvedCall } from '@recued/ingredients';
import { LLMError } from '@recued/llm';
import { browserBatchReadsOnly, createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { createBrowserDataStore } from '../bridges/browser-data-store.js';
import { browserStepCommands } from '../bridges/browser-step-commands.js';
import { createPageReadStore } from '../bridges/page-outline.js';
import type { BridgeDispatcher, DispatchRequest } from '../bridges/dispatcher.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { composeChatMainTurnPromptParts } from '../chat-turn-executor.js';
import { projectBrowserAgentEvidence } from '../browser-agent-evidence.js';
import { activeBrowserRecovery, browserAgentGuidance, checkedBrowserDataContinuation } from '../browser-agent-guidance.js';
import { compactBrowserSourceRetries } from '../browser-read-context.js';
import type { ChatPriorToolCall } from '@recued/contracts';
import { withRunAbortContext } from '../execution/run-abort-context.js';

const PAGE = '8:DATA';
const url = 'https://example.com/items';
const manifests = { get: (slug: string) => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null };
const harness = (output: (request: DispatchRequest) => Record<string, unknown>, turnId?: string, askModel?: Adapter) => {
  let connected = true;
  const dispatch = vi.fn<BridgeDispatcher['dispatch']>(async request => ({ kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
    result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.10', idempotency_key_seen: false, status: 'ok',
      outputs: output(request) } as BridgeResult }));
  const pageReads = createPageReadStore();
  const adapter = createBridgeDomAdapter({ manifests, data: createBrowserDataStore(), pageReads, askModel,
    getDispatcher: () => connected ? { dispatch, cancel: vi.fn(), canResolve: () => true } : undefined });
  let turn = 0;
  const call = (slug: string, input: Record<string, unknown>, session = 'chat-a',
    recipeRun?: Pick<StepMeta, 'run_id' | 'recipe_id' | 'recipe_definition_sha256'>) => {
    turn++;
    const execution_source = { channel: 'chat' as const, actor: 'user_self' as const, user_id: 'u1', chat_session_id: session, turn_id: turnId ?? String(turn) };
    const resolved: ResolvedCall = { slug, input: { target: '*://*/*', ...input }, risk_tier: 'write', output: {},
      stepMeta: { run_id: `run-${turn}`, recipe_id: 'browser', ...recipeRun, step_id: 'act', execution_source } };
    return adapter(resolved) as Promise<Record<string, any>>;
  };
  const batch = (steps: readonly unknown[], input = {}, session?: string) => call('dom-act', { page: PAGE, steps, ...input }, session);
  return { call, batch, dispatch, pageReads, disconnect() { connected = false; } };
};
const page = (html: string, extra = {}) => ({ page: PAGE, url, title: 'Items', html: `<main>${html}</main>`, truncated: false, ...extra });

describe('data steps inside the browser batch', () => {
  it('classifies complete retained rows and ranks the unchanged numeric values in a browser batch or by pinned reference', async () => {
    const classified = vi.fn<Adapter>(async () => [
      { row: 1, category: 'excluded', Price: '0' },
      { row: 2, category: 'eligible', Price: '10000' },
    ]);
    const h = harness(() => ({ page: PAGE, url, title: 'Offers', columns: ['Name', 'Price', 'Terms'],
      rows: [['Small', '12', 'Members only'], ['Large', '29', 'Open to all']], truncated: false }), undefined, classified);
    const classify = { do: 'data', source: '$offers', as: 'assessed', classify: {
      field: 'eligibility', categories: ['eligible', 'excluded'], context: 'Eligibility requires access to everyone.',
    } };
    const rank = { do: 'data', source: '$assessed',
      pipeline: [{ transform: 'min_by', field: 'Price', value_type: 'number', format: { style: 'number', decimal: '', group: '' },
        conditions: [{ field: 'eligibility', operator: 'equal', value: 'eligible' }] }] };
    const started = await h.batch([{ do: 'table', as: 'offers' }, classify, rank]);
    const batchReads = started.tabs[0].reads;
    expect(batchReads[1].data).toMatchObject({ classification: { method: 'model', field: 'eligibility' },
      value: [
        { Name: 'Small', Price: '12', Terms: 'Members only', eligibility: 'excluded' },
        { Name: 'Large', Price: '29', Terms: 'Open to all', eligibility: 'eligible' },
      ] });
    expect(batchReads[2].data.value).toMatchObject({ Name: 'Large', Price: '29' });
    expect(classified).toHaveBeenCalledWith(expect.objectContaining({ slug: 'core-ai-classify',
      input: expect.objectContaining({ 'llm.id_field': 'row', 'llm.data': [
        { row: 1, evidence: { Name: 'Small', Price: '12', Terms: 'Members only' } },
        { row: 2, evidence: { Name: 'Large', Price: '29', Terms: 'Open to all' } },
      ] }) }));
    const source = batchReads[1].data.input_source.data_ref;
    expect(source).toBe(batchReads[0].table.data_ref);
    expect(typeof source).toBe('string');
    h.dispatch.mockClear();
    h.disconnect();
    const rerun = await h.batch([{ ...classify, source }, rank], { page: '' });
    expect(rerun.data[1].value).toMatchObject({ Name: 'Large', Price: '29' });
    expect(h.dispatch).not.toHaveBeenCalled();
    await expect(h.batch([{ ...classify, source, classify: { ...classify.classify, field: 'Price' } }], { page: '' }))
      .rejects.toThrow('already exists');
    await expect(h.batch([{ ...classify, source }], { page: '' }, 'another-session')).rejects.toThrow('data');
    expect(classified).toHaveBeenCalledTimes(2);
    classified.mockResolvedValueOnce([{ row: 1, category: 'unknown' }, { row: 2, category: 'eligible' }]);
    await expect(h.batch([{ ...classify, source }, rank], { page: '' })).rejects.toThrow('declared category per source row');
  });

  it('retries an invalid provider classification once with the same retained evidence', async () => {
    const invalid = new LLMError('AI_OUTPUT_INVALID', 'Duplicate row in the provider array.');
    const classified = vi.fn<Adapter>(async () => [
      { row: 1, category: 'excluded' }, { row: 2, category: 'eligible' },
    ]);
    const h = harness(() => ({ page: PAGE, url, title: 'Offers', columns: ['Name', 'Price'],
      rows: [['Small', '12'], ['Large', '29']], truncated: false }), undefined, classified);
    const captured = await h.batch([{ do: 'table' }]);
    const source = captured.tabs[0].reads[0].table.data_ref;
    const classify = { do: 'data', source, classify: {
      field: 'eligibility', categories: ['eligible', 'excluded'], context: 'Check eligibility.',
    } };
    h.dispatch.mockClear();
    classified.mockRejectedValueOnce(invalid);
    const result = await h.batch([classify], { page: '' });
    expect(result.data[0]).toMatchObject({ input_source: { data_ref: source }, value: [
      { Name: 'Small', Price: '12', eligibility: 'excluded' }, { Name: 'Large', Price: '29', eligibility: 'eligible' },
    ] });
    expect(classified).toHaveBeenCalledTimes(2);
    const [first, retry] = classified.mock.calls.map(([call]) => call);
    expect(retry?.input['llm.data']).toEqual(first?.input['llm.data']);
    expect(retry?.input['llm.categories']).toEqual(first?.input['llm.categories']);
    expect(retry?.input['llm.context']).toContain('Return exactly one entry');

    classified.mockClear().mockRejectedValueOnce(invalid).mockRejectedValueOnce(invalid);
    await expect(h.batch([classify], { page: '' })).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(classified).toHaveBeenCalledTimes(2);

    const refusal = new LLMError('AI_MODEL_REFUSED', 'Provider declined the request.');
    classified.mockClear().mockRejectedValueOnce(refusal);
    await expect(h.batch([classify], { page: '' })).rejects.toMatchObject({ code: 'AI_MODEL_REFUSED' });
    expect(classified).toHaveBeenCalledTimes(1);

    const controller = new AbortController();
    classified.mockClear().mockImplementationOnce(async () => {
      controller.abort(new Error('Run stopped'));
      throw invalid;
    });
    await expect(withRunAbortContext({ signal: controller.signal }, () => h.batch([classify], { page: '' })))
      .rejects.toMatchObject({ code: 'run_killed' });
    expect(classified).toHaveBeenCalledTimes(1);
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('carries verified links through a sorted computation alongside its ordinary row values', async () => {
    const target = 'https://example.com/*';
    const documents = [
      { page: '12:DETAIL', url: 'https://example.com/first', title: 'First' },
      { page: '13:DETAIL', url: 'https://example.com/second', title: 'Second' },
    ];
    let proof = true;
    let detailTables = false;
    const h = harness(request => {
      if (request.action === 'read_table' && request.args.selector === '#details') {
        const document = documents.find(tab => tab.page === request.args.page)!;
        return { ...document, columns: ['Option', 'Rate'], rows: [['Shared studio', '5']], truncated: false };
      }
      if (request.action === 'read_table') return { page: PAGE, url, title: 'Items', columns: ['Name', 'Rank'],
        rows: [['First', '2'], ['Second', '1']], truncated: false,
        cell_link_urls: documents.map((tab, index) => ({ row: index + 1, column: 1, url: tab.url })),
        navigation_links: [{ label: 'Next', url: 'https://example.com/items/2' }],
        ...(proof ? { cell_link_url_column: 1 } : {}) };
      if (request.action === 'list_tabs') return { tabs: documents };
      const document = documents.find(tab => tab.page === request.args.page)!;
      const table = detailTables ? '<table id="details" data-recued-table-layout="1">'
        + '<thead><tr><th>Option</th><th>Rate</th></tr></thead>'
        + '<tbody><tr><td>Shared studio</td><td>5</td></tr></tbody></table>' : '';
      return page('<h1>' + document.title + '</h1>' + table, { ...document, loading: false, settled: true });
    });
    const filter = { do: 'data', as: 'shortlist', pipeline: [
      { transform: 'map', field: 'Rank', apply: 'to_number', output_field: 'order' },
      { transform: 'sort', field: 'order', direction: 'asc', value_type: 'number' },
    ] };
    const steps = [{ do: 'table' }, filter, { do: 'read', urls_from: '$shortlist', form: 'text' }];
    const result = await h.batch(steps, { target });
    const kept = result.tabs[0].reads.find((entry: any) => entry.step === 2).data;
    expect(kept.value).toEqual([{ Name: 'Second', Rank: '1', order: 1 }, { Name: 'First', Rank: '2', order: 2 }]);
    expect(kept.linked_read).toMatchObject({ rows: 2, column: 'Name', step: { do: 'read', urls_from: kept.data_ref } });
    expect(result.tabs.slice(1).map((tab: any) => [tab.url, tab.reads[0].address_index])).toEqual([
      [documents[1]!.url, 1], [documents[0]!.url, 2],
    ]);
    expect((await h.batch([kept.linked_read.step], { page: '', target })).tabs).toHaveLength(2);
    detailTables = true;
    const unnamed = await h.batch([
      kept.linked_read.step,
      { do: 'data', source: 'latest', pipeline: [{ transform: 'count' }] },
    ], { page: '', target });
    detailTables = false;
    const [group] = unnamed.read_groups;
    expect(group).toMatchObject({ step: 1, row_count: 2, source_complete: true });
    expect(group).not.toHaveProperty('bound_as');
    expect(unnamed.tabs.at(-1).reads.at(-1).data.input_source.data_ref).toBe(unnamed.tabs.at(-1).reads[0].data_ref);
    const named = await h.batch([
      { ...kept.linked_read.step, url_field: 'Name', as: 'destinations' },
      { do: 'data', source: '$destinations', pipeline: [{ transform: 'slice', start: 0, end: 20 }], select: ['address_index', 'title', 'url'] },
    ], { page: '', target });
    expect(named.read_groups).toMatchObject([{ step: 1, bound_as: 'destinations', row_count: 2, source_complete: true }]);
    expect(named.tabs[1].reads[1].data.value).toEqual([
      { address_index: 1, title: 'Second', url: documents[1]!.url },
      { address_index: 2, title: 'First', url: documents[0]!.url },
    ]);
    await expect(h.batch([{ ...kept.linked_read.step, url_field: 'Rank' }], { page: '', target })).rejects.toThrow('linked_read.step');
    const projection = await h.batch([{ ...filter, source: kept.data_ref, pipeline: [
      { transform: 'map', expression: { title: '{{item.Name}}', priority: '{{item.order}}' } },
      { transform: 'sort', field: 'priority', direction: 'desc', value_type: 'number', id: 'projected' },
    ], return: ['projected'] }], { page: '', target });
    const projected = projection.data[0];
    expect(projected.value).toEqual({ projected: [{ title: 'First', priority: 2 }, { title: 'Second', priority: 1 }] });
    expect(projected.linked_read).toMatchObject({ rows: 2, column: 'Name', array_member: 'projected' });
    const projectedTabs = await h.batch([projected.linked_read.step], { page: '', target });
    expect(projectedTabs.tabs.map((tab: any) => tab.url)).toEqual([documents[0]!.url, documents[1]!.url]);
    await expect(h.batch([{ ...filter, source: kept.data_ref, pipeline: [
      { transform: 'map', expression: { title: 'Same title' } },
    ] }, steps[2]], { page: '', target })).rejects.toThrow('in every selected row');
    const ordered = { ...filter.pipeline[1]!, id: 'ordered' };
    const wrapped = { ...filter, pipeline: [filter.pipeline[0]!, ordered], return: ['ordered'] };
    const wrappedBatch = await h.batch([steps[0], wrapped, { ...steps[2], url_field: 'Name' }], { target });
    const wrappedValue = wrappedBatch.tabs[0].reads.find((entry: any) => entry.step === 2).data;
    expect(wrappedValue.value).toEqual({ ordered: kept.value });
    expect(wrappedValue.linked_read).toMatchObject({ rows: 2, column: 'Name', array_member: 'ordered',
      step: { do: 'read', urls_from: wrappedValue.data_ref } });
    expect(wrappedBatch.tabs.slice(1).map((tab: any) => tab.url)).toEqual([documents[1]!.url, documents[0]!.url]);
    const rerun = await h.batch([wrappedValue.linked_read.step], { page: '', target });
    expect(rerun.tabs.map((tab: any) => tab.url)).toEqual([documents[1]!.url, documents[0]!.url]);

    const counted = { ...wrapped, pipeline: [...wrapped.pipeline, { transform: 'count', input: '$ordered', id: 'count' }],
      return: ['count', 'ordered'] };
    const countedBatch = await h.batch([steps[0], counted], { target });
    const countedValue = countedBatch.tabs[0].reads.find((entry: any) => entry.step === 2).data;
    expect(countedValue.value).toEqual({ count: 2, ordered: kept.value });
    expect(countedValue.linked_read).toMatchObject({ rows: 2, column: 'Name', array_member: 'ordered' });
    const countedRead = await h.batch([{ ...countedValue.linked_read.step, url_field: 'Name' }], { page: '', target });
    expect(countedRead.tabs.map((tab: any) => tab.url)).toEqual([documents[1]!.url, documents[0]!.url]);

    const different = { transform: 'slice', end: 1, id: 'different' };
    const ambiguous = await h.batch([steps[0], { ...wrapped, pipeline: [...wrapped.pipeline, different], return: ['ordered', 'different'] }], { target });
    const multi = ambiguous.tabs[0].reads.find((entry: any) => entry.step === 2).data;
    expect(multi.linked_read).toBeUndefined();
    h.dispatch.mockClear();
    await expect(h.batch([{ ...steps[2], urls_from: multi.data_ref }], { page: '', target })).rejects.toThrow('needs one row array');
    await expect(h.batch([{ ...wrappedValue.linked_read.step, url_field: 'Rank' }], { page: '', target })).rejects.toThrow('linked_read.step');
    expect(h.dispatch).not.toHaveBeenCalled();

    const wrongField = { do: 'read', urls_from: '$listing', url_field: 'Name_url', form: 'text', as: 'details' };
    const args = { page: PAGE, steps: [{ do: 'table', as: 'listing' }, wrongField] };
    const stopped = await h.batch(args.steps, { target }).catch((error: unknown) => error);
    expect(stopped).toBeInstanceOf(IngredientError);
    const failure = readBrowserFailure(stopped)!;
    const { completed_data, linked_read_recovery: linked } = failure.details;
    expect(failure.details.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    expect(linked).toEqual({ failed_step: 2, requested_field: 'Name_url', link_field: 'Name', rows: 2,
      source: completed_data![0]!.data_ref, table_navigation: { url, links: [{ label: 'Next', url: 'https://example.com/items/2' }] } });
    expect(h.dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table']);
    const refused: ChatPriorToolCall = {
      tool_name: 'recued-core/act-on-web-page', args, tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      result: { success: false, recipe_id: 'act-on-web-page', errors: [{ code: 'DOM_CHECK_FAILED',
        source: { ingredient_slug: 'dom-act' }, details: failure.details }] },
    };
    const recovery = activeBrowserRecovery(refused);
    expect(recovery).toMatchObject({ state: 'retained_row_links_available',
      next_call: { args: { steps: [{ do: 'read', urls_from: linked!.source, form: 'text', as: 'details' }] } } });
    const recovered = await h.batch([{ do: 'read', urls_from: linked!.source, form: 'text', as: 'details' }], { page: '', target });
    expect(recovered.tabs.map((tab: any) => tab.url)).toEqual(documents.map(document => document.url));
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'read_table')).toHaveLength(1);
    const packet = JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: refused.tool_name }],
      content: { chat_tail: [], user_message: 'Compare the details for all listed items.' },
      prior_tool_calls: [refused, { tool_name: refused.tool_name, tier: 2, status: 'ok', args: {}, started_at: 3, completed_at: 4,
        result: { success: true, recipe_id: 'act-on-web-page', output: { render: [{ type: 'json', data: recovered }] } } }],
    }).body);
    expect(packet.browser_table_inputs.unread_links).toMatchObject([
      { source_url: url, label: 'Next', read: { do: 'read', url: 'https://example.com/items/2' } },
    ]);

    proof = false;
    await expect(h.batch(steps, { target })).rejects.toThrow('in every selected row');
  });

  it('reads the current selected addresses in order within the same Act data scope', async () => {
    const target = 'https://example.com/*';
    const first = { page: '12:DETAIL', url: 'https://example.com/first', title: 'First' };
    const second = { page: '13:DETAIL', url: 'https://example.com/second', title: 'Second' };
    const h = harness(request => {
      if (request.action === 'read_table') return { page: PAGE, url, title: 'Items', columns: ['Name', 'Rank'],
        rows: [['First', '2'], ['Second', '1']], truncated: false,
        cell_link_urls: [first, second].map((tab, index) => ({ row: index + 1, column: 1, url: tab.url })) };
      if (request.action === 'list_tabs') return { tabs: [first, second] };
      const tab = request.args.page === first.page ? first : second;
      return page('<h1>' + tab.title + '</h1>', tab);
    });
    const capture = await h.batch([{ do: 'table', link_column: 'Name' }], { target });
    const source = capture.tabs[0].reads[0].table.data_ref;
    const choose = { do: 'data', source, as: 'sorted', pipeline: [{ transform: 'sort', field: 'Rank', direction: 'asc', id: 'selected' }] };
    const read = { do: 'read', urls_from: '$selected', url_field: 'link_url', form: 'text' };
    const result = await h.batch([choose, read], { page: '', target });
    expect(result).toMatchObject({ done: 2, of: 2 });
    expect(result.tabs.map((tab: any) => [tab.url, tab.reads[0].address_index, tab.reads[0].step])).toEqual([
      [second.url, 1, 2], [first.url, 2, 2],
    ]);
    const commands = h.dispatch.mock.calls.map(([request]) => request)
      .filter(request => request.action !== 'read_table' && request.action !== 'list_tabs');
    expect(new Set(commands.map(command => command.step_id)).size).toBe(commands.length);

    h.dispatch.mockClear();
    await expect(h.batch([{ do: 'read', urls: [first.url, 'https://outside.test/path'] }], { page: '', target }))
      .rejects.toThrow('outside the current browser grant');
    await expect(h.batch([{ ...read, urls_from: source }], { page: '', target }, 'other-chat')).rejects.toThrow('caller scope');
    await expect(h.batch([choose, { ...read, url_field: 'Missing' }], { page: '', target })).rejects.toThrow('in every selected row');
    const empty = await h.batch([{ ...choose, pipeline: [{ transform: 'slice', start: 2, end: 2, id: 'selected' }] },
      { ...read, as: 'destinations' },
      { do: 'data', source: '$destinations', pipeline: [{ transform: 'slice', start: 0, end: 20 }], select: ['url'] },
    ], { page: '', target });
    expect(empty).toMatchObject({ done: 3, of: 3, tabs: [],
      read_groups: [{ bound_as: 'destinations', row_count: 0, source_complete: true }],
      data: [expect.anything(), { value: [], source_complete: true }],
    });
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  describe('tracked visits to collection links', () => {
    const options = { target: 'https://example.com/*', bridge_id: 'paired' };
    const collect = { do: 'collect', items: 'li', fields: { href: { selector: 'a', attribute: 'href' }, state: 'i' }, max_pages: 1 };
    const visit = (urls_from: string, limit: number, exclude?: { field: string; equals: string }) => ({
      do: 'read', form: 'text', urls_from, track_details: { limit, ...(exclude && { exclude }) },
    });
    const setup = (count: number, changes: Record<number, Record<string, unknown> | (() => Record<string, unknown>)> = {}, suffix = '') => {
      const tabs = Array.from({ length: count }, (_, i) => ({
        page: String(i + 100) + ':D', url: url + '/' + (i + 1), title: String(i + 1),
      }));
      const seen: number[] = [];
      const h = harness(request => {
        if (request.action === 'list_tabs') return { tabs };
        const evidence = { loading: false, settled: true, document_response_status: 200 };
        if (request.args.page === PAGE) return page('<ol>' + tabs.map((t, i) =>
          '<li><a href="/items/' + t.title + '">Entry ' + t.title + '</a><i>' + (i === 1 ? 'Old' : 'New') + '</i></li>').join('') + '</ol>' + suffix, evidence);
        const tab = tabs.find(t => t.page === request.args.page)!;
        seen.push(Number(tab.title));
        const change = changes[Number(tab.title)];
        return page('<p>Entry ' + tab.title + '</p>', { ...tab, ...evidence, ...(typeof change === 'function' ? change() : change) });
      });
      const listing = async (step = {}) => (await h.batch([{ ...collect, ...step }], options)).tabs[0].reads[0].collection;
      const check = async (step: unknown) => (await h.batch([step], { ...options, page: '' })).detail_progress;
      return { ...h, seen, listing, check };
    };

    const titles = { fields: { ...collect.fields, title: 'a' } };
    const verify = { region: 'article', identity: { selector: 'h1', field: 'title' }, fields: { text: 'p', date: 'time' } };
    const checked = (source: string, field = 'title') => ({ ...visit(source, 2), track_details: { limit: 2,
      exclude: { field: 'state', equals: 'Old' }, verify: { ...verify, identity: { selector: 'h1', field } } } });
    const article = (n: number, body = '<p>A <b>short</b> description</p><time>Today</time>') =>
      '<article><h1> Entry   ' + n + ' </h1>' + body + '</article>';

    it('keeps only verified fields on progress rows and never reopens rejected details on resume', async () => {
      const h = setup(7, { 1: { html: article(1) }, 3: { html: '<h1>Sign in</h1>' }, 4: { html: article(1) },
        5: { html: article(5, '<p>Private draft</p>') + '<time>Yesterday</time>' },
        6: { html: article(6), document_response_status: 403 }, 7: { html: article(7) } });
      const first = await h.check(checked((await h.listing(titles)).data_ref));
      expect(first).toMatchObject({ read: 1, excluded: 1, unverified: 1, pending: 4, complete: false });
      h.dispatch.mockClear();
      await expect(h.check({ ...visit(first.data_ref, 1), track_details: { limit: 1, verify } })).rejects.toThrow('verification rule');
      expect(h.dispatch).not.toHaveBeenCalled();
      const last = await h.check(visit(first.data_ref, 10));
      expect(last).toMatchObject({ read: 2, pending: 0, unverified: 3, excluded: 1, inaccessible: 1, complete: false,
        verification: { identity_field: 'title', required_fields: ['text', 'date'] } });
      expect(last.items.slice(0, 3)).toEqual(first.items.slice(0, 3));
      expect(last.items.slice(2)).toMatchObject([{ reason: 'record_ambiguous' }, { reason: 'identity_mismatch' },
        { reason: 'field_missing', field: 'date' }, { reason: 'http_error' }, { state: 'read' }]);
      const report = await h.batch([{ do: 'data', source: last.data_ref, pipeline: [{ transform: 'slice', end: 7 }] }], options);
      const { value, source_complete } = report.data[0];
      expect(source_complete).toBe(false);
      const fields = { text: 'A short description', date: 'Today' };
      expect(value).toEqual(last.items.map((item: { state: string }) => item.state === 'read' ? { ...item, fields } : item));
      expect(h.seen).toEqual([1, 3, 4, 5, 6, 7]);
      h.dispatch.mockClear();
      expect(await h.check(visit(last.data_ref, 1))).toEqual(last);
      expect(h.dispatch).not.toHaveBeenCalled();
    });

    it('requires visible, singular, complete text disjoint from the identity and every other field', async () => {
      const bodies = ['<p>One</p><p>Two</p>', '<p> </p>', '<form><p>Draft</p></form>', '<p role="status">Notice</p>',
        '<p>Cut…</p>', '<p hidden>Not visible</p>', '<p><time>Today</time></p>'];
      const h = setup(bodies.length + 1, Object.fromEntries(bodies.map((body, i) =>
        [i + 2, { html: article(i + 2, body + (body.includes('time') ? '' : '<time>Today</time>')) }])));
      const ref = (await h.listing(titles)).data_ref;
      const result = await h.check({ ...visit(ref, 8), track_details: { limit: 8, verify } });
      expect(result).toMatchObject({ complete: false, read: 0, pending: 0, unverified: 8 });
      expect(result.items.map((item: { reason: string }) => item.reason)).toEqual(['record_ambiguous', 'field_ambiguous',
        'field_empty', 'field_unreadable', 'field_unreadable', 'field_unreadable', 'field_unreadable', 'field_ambiguous']);
    });

    it('checks only the fresh capture after a readiness wait, in both directions', async () => {
      for (const valid of [true, false]) {
        let calls = 0;
        const h = setup(1, { 1: () => ({ loading: ++calls === 1, html: article((calls === 3) === valid ? 1 : 9) }) });
        const progress = await h.check(checked((await h.listing(titles)).data_ref));
        expect(progress).toMatchObject({ complete: valid, read: Number(valid), unverified: Number(!valid) });
        expect(calls).toBe(3);
      }
    });

    it('rejects missing, array and duplicate identities before opening the first detail', async () => {
      const h = setup(3);
      const ref = (await h.listing({ fields: { ...titles.fields, many: { selector: 'a', many: true } } })).data_ref;
      h.dispatch.mockClear();
      for (const field of ['absent', 'many', 'state']) await expect(h.check(checked(ref, field))).rejects.toThrow('identity field');
      expect(h.dispatch).not.toHaveBeenCalled();
    });

    it('continues a ten-link listing in order, carrying exclusions and successful reads across calls', async () => {
      const h = setup(10);
      const source = await h.listing();
      const first = await h.check(visit(source.data_ref, 2, { field: 'state', equals: 'Old' }));
      expect(first).toMatchObject({ total: 10, read: 2, pending: 7, excluded: 1, complete: false, listing_ref: source.data_ref });
      expect(first.items[1]).toMatchObject({ row: 2, state: 'excluded', evidence: { field: 'state', equals: 'Old' } });
      expect(h.seen).toEqual([1, 3]);
      const last = await h.check(visit(first.data_ref, 10));
      expect(last).toMatchObject({ read: 9, excluded: 1, pending: 0, complete: true });
      expect(last.items[0]).toEqual(first.items[0]);
      expect(last.items[9]).toMatchObject({ row: 10, url: url + '/10', state: 'read', status: 200, data_ref: expect.any(String) });
      expect(h.seen).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10]);
      h.dispatch.mockClear();
      expect(await h.check(visit(last.data_ref, 1))).toEqual(last);
      expect(h.dispatch).not.toHaveBeenCalled();
    });

    it('keeps errors, redirects and incomplete observations unresolved after all pending visits finish', async () => {
      let reads = 0;
      const h = setup(7, { 1: { document_response_status: 403, loading: true }, 2: { url: url + '/login', loading: true }, 3: () => ({ loading: ++reads !== 2 }),
        4: { truncated: true }, 5: { document_response_status: undefined }, 6: { settled: false } });
      const first = await h.check(visit((await h.listing()).data_ref, 6));
      const last = await h.check(visit(first.data_ref, 3));
      expect(last).toMatchObject({ total: 7, read: 1, inaccessible: 1, unverified: 5, pending: 0, complete: false });
      expect(last.items[0]).toMatchObject({ state: 'inaccessible', status: 403 });
      expect(last.items[1]).toMatchObject({ state: 'unverified', reason: 'unexpected_page' });
      expect(h.seen.filter(id => id !== 3 && id !== 6)).toEqual([1, 2, 4, 5, 7]);
      expect(reads).toBe(3);
      const report = await h.batch([{ do: 'data', source: last.data_ref, pipeline: [{ transform: 'count' }] }], options);
      expect(report.data[0]).toMatchObject({ value: 7, source_complete: false });
    });

    it('waits on a loading detail and only credits the fresh whole read of that same document', async () => {
      let count = 0;
      const h = setup(1, { 1: () => ({ loading: ++count === 1 }) });
      const step = visit((await h.listing()).data_ref, 1);
      h.dispatch.mockClear();
      const progress = await h.check(step);
      expect(progress).toMatchObject({ complete: true, pending: 0, read: 1 });
      const commands = h.dispatch.mock.calls.map(([r]) => r);
      expect(commands.map(r => r.action)).toEqual(['list_tabs', 'inspect', 'reread', 'reread']);
      expect(new Set(commands.map(r => r.idempotency_key)).size).toBe(commands.length);
      const declared = browserStepCommands('core.dom.act', { steps: [step] })!.map(c => c.action);
      expect(commands.every(r => declared.includes(r.action))).toBe(true);
    });

    it('requires an original complete collection and its caller, browser and exclusion rule', async () => {
      const h = setup(2, {}, '<a href="/more">Next</a>');
      const source = await h.listing();
      const clipped = await h.listing({ next: { text: 'Next' } });
      const copy = await h.batch([{ do: 'data', source: source.data_ref, pipeline: [{ transform: 'slice', start: 0, end: 2 }] }], options);
      const first = await h.check(visit(source.data_ref, 1));
      h.dispatch.mockClear();
      for (const ref of [clipped.data_ref, copy.data[0].data_ref]) await expect(h.check(visit(ref, 1))).rejects.toThrow('collection');
      await expect(h.check(visit(first.data_ref, 1, { field: 'state', equals: 'Old' }))).rejects.toThrow('exclusion');
      await expect(h.check(visit(source.data_ref, 1, { field: 'missing', equals: 'Old' }))).rejects.toThrow('field');
      await expect(h.batch([visit(first.data_ref, 1)], options, 'chat-b')).rejects.toThrow('caller scope');
      await expect(h.batch([visit(first.data_ref, 1)], { ...options, bridge_id: 'other' })).rejects.toThrow('browser');
      expect(h.dispatch).not.toHaveBeenCalled();
    });

    it('withholds the whole visit plan when listing destinations or coverage cannot be verified', async () => {
      for (const [href, status, filter] of [
        ['https://other.example/items/2', 200, false], ['/items/1', 200, false],
        ['/items/2', 403, false], ['/items/2', 200, true],
      ] as const) {
        const h = harness(() => page('<ol><li><a href="/items/1">1</a><i>New</i></li>'
          + '<li><a href="' + href + '">2</a><i>Old</i></li></ol>', { loading: false, document_response_status: status }));
        const listed = await h.batch([{ ...collect, ...(filter && { where: { field: 'state', equals: 'New' } }) }], options);
        const source = listed.tabs[0].reads[0].collection;
        h.dispatch.mockClear();
        await expect(h.batch([visit(source.data_ref, 1)], options)).rejects.toThrow('collection');
        expect(h.dispatch).not.toHaveBeenCalled();
      }
    });
  });

  it('reports each form capture’s completeness in a named shared read', async () => {
    const forms = [
      { page: '12:COMPLETE', url: 'https://example.com/first', title: 'First form' },
      { page: '13:PARTIAL', url: 'https://example.com/second', title: 'Second form' },
    ];
    const h = harness(request => {
      if (request.action === 'list_tabs') return { tabs: forms };
      const form = forms.find(tab => tab.page === request.args.page)!;
      return { ...form, form_data: { entries: [{ name: 'title', value: form.title }], complete: form === forms[0] } };
    });
    const result = await h.batch([
      { do: 'read', urls: forms.map(form => form.url), selector: 'form', data_format: 'form_data', as: 'forms' },
      { do: 'data', source: '$forms', pipeline: [{ transform: 'slice', start: 0, end: 2 }], select: ['title', 'complete'] },
    ], { page: '', target: 'https://example.com/*' });
    expect(result.read_groups).toMatchObject([{ bound_as: 'forms', row_count: 2, source_complete: false }]);
    expect(result.tabs[1].reads[1].data).toMatchObject({ source_complete: false, value: [
      { title: 'First form', complete: true }, { title: 'Second form', complete: false },
    ] });
  });

  it('assembles JSON from indexed and keyed retained rows without evaluating captured strings', async () => {
    const literal = '{{lookup($unavailable,0)}}';
    const h = harness(() => ({ page: PAGE, url, columns: ['Code', 'Raw', 'Note'],
      rows: [['A', '0', literal], ['B', '12', '']], truncated: false }));
    const [read] = (await h.batch([{ do: 'table', selector: '#registry' }])).tabs[0].reads;
    const source = read.table.data_ref as string;
    const pull = 'lookup(' + source + ',"Code","A").Note';
    const first = await h.batch([{ do: 'data', pipeline: [{ transform: 'json_stringify', input: {
      selected: '{{' + pull + '}}', raw: { data_ref: source },
    } }] }], { page: '' });
    expect(JSON.parse(first.data[0].value)).toEqual({
      selected: literal, raw: [{ Code: 'A', Raw: '0', Note: literal }, { Code: 'B', Raw: '12', Note: '' }],
    });
    expect(first.data[0].derived_from).toEqual([source]);

    const recorded = await h.batch([
      { do: 'data', source, as: 'registry', pipeline: [{ transform: 'map', expression: {
        Code: '{{item.Code}}', Number: '{{Number(item.Raw)}}', Note: '{{item.Note}}',
      }, id: 'typed' }] },
      { do: 'data', source: '$registry', pipeline: [
        { transform: 'slice', end: 1, id: 'first' },
        { transform: 'json_stringify', input: {
          last: '{{lookup($typed,1)}}', zero: '{{lookup($first,"Code","A").Number}}',
          empty: '{{lookup(data:$registry,"Code","B")["Note"]}}',
        } },
      ] },
    ], { page: '' });
    expect(JSON.parse(recorded.data[1].value)).toEqual({ last: { Code: 'B', Number: 12, Note: '' }, zero: 0, empty: '' });
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('assembles indexed cells and named fields from earlier data steps', async () => {
    const literal = '{{ $unavailable[0] }}';
    const h = harness(() => ({ page: PAGE, url, columns: ['Code', 'Raw', 'Note'],
      rows: [['A', '0', literal], ['B', '12', '']], truncated: false }));
    const [read] = (await h.batch([{ do: 'table', selector: '#registry' }])).tabs[0].reads;
    const source = read.table.data_ref as string;
    const ordered = { do: 'data', source, pipeline: [{ transform: 'table.rows', columns: ['Code', 'Note'], id: 'cells' }] };
    const typed = { do: 'data', source, pipeline: [{ transform: 'map', id: 'typed',
      expression: { Number: '{{Number(item.Raw)}}', Match: '{{item.Code === "B"}}' } }] };
    const assemble = (note: string) => ({ do: 'data', as: 'report', pipeline: [
      { transform: 'project', expression: { rows: [{ Code: '{{ $cells[0][0] }}',
        Count: '{{ $typed[0].Number }}', Match: '{{ $typed[0]["Match"] }}', Note: note, Empty: '{{ $cells[1][1] }}' }] } },
      { transform: 'json_stringify' },
    ] });
    const { data } = await h.batch([ordered, typed, assemble('{{ $cells[0][1] }}')], { page: '' });
    expect(JSON.parse(data[2].value)).toEqual({
      rows: [{ Code: 'A', Count: 0, Match: false, Note: literal, Empty: '' }],
    });
    expect(data[2].derived_from).toEqual(expect.arrayContaining([data[0].data_ref, data[1].data_ref]));

    const fill = { do: 'type', selector: '#report', value_from: '$report' };
    await expect(h.batch([ordered, typed, assemble('{{ $cells[2][1] }}'), fill])).rejects.toThrow('found no row');
    await expect(h.batch([ordered, typed, assemble('{{ $later[0] }}'), fill])).rejects.toThrow('needs a named earlier result');
    await expect(h.batch([ordered, typed, assemble('{{ $typed[0].constructor }}'), fill])).rejects.toThrow('bounded item paths');
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('stops a keyed JSON lookup on ambiguity or absence before a following write', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Code', 'Value'],
      rows: [['A', '00'], ['A', '02']], truncated: false }));
    const [read] = (await h.batch([{ do: 'table', selector: '#registry' }])).tabs[0].reads;
    const source = read.table.data_ref as string;
    const run = (call: string, session?: string) => h.batch([
      { do: 'data', source, as: 'draft', pipeline: [{ transform: 'json_stringify', input: { selected: call } }] },
      { do: 'type', selector: '#report', value_from: 'data:$draft' },
    ], {}, session);
    await expect(run('{{lookup($input,"Code","A").Value}}')).rejects.toThrow('duplicate source keys');
    await expect(run('{{lookup($input,2).Value}}')).rejects.toThrow('found no row');
    await expect(run('{{lookup($input,0).Absent}}')).rejects.toThrow('lacks the requested field');
    await expect(run('{{lookup($input,-1).Value}}')).rejects.toThrow('nonnegative row index');
    await expect(run('{{lookup($input,0).Value}}', 'another-session')).rejects.toThrow('reference is unavailable');
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'fill')).toBe(true);
  });

  it('decodes named JSON text during assembly and preserves templates inside captured values', async () => {
    const literal = '{{JSON.parse($unavailable)}}';
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, columns: ['Note'], rows: [[literal]], truncated: false }
      : { page: PAGE, url, filled: true });
    const source = (await h.batch([{ do: 'table' }])).tabs[0].reads[0].table.data_ref;
    const rows = { do: 'data', source, as: 'rows_json', pipeline: [{ transform: 'json_stringify' }] };
    const details = { do: 'data', as: 'details_json', pipeline: [{ transform: 'json_stringify', input: { count: 1 } }] };
    const prepare = { do: 'data', source: '$rows_json', as: 'report', pipeline: [
      { transform: 'project', object: { rows: '{{JSON.parse(input)}}', nested: { details: ' {{json_parse($details_json)}} ' } } },
      { transform: 'json_stringify' },
    ] };
    const fill = { do: 'type', selector: '#report', value_from: '$report' };
    await h.batch([rows, details, prepare, fill]);
    const [saved] = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(JSON.parse(saved![0].args.value as string)).toEqual({ rows: [{ Note: literal }], nested: { details: { count: 1 } } });

    const before = h.dispatch.mock.calls.length;
    const broken = { do: 'data', as: 'details_json', pipeline: [
      { transform: 'project', object: { text: '{' }, expression: '{{item.text}}' },
    ] };
    await expect(h.batch([rows, broken, prepare, fill])).rejects.toThrow('retained JSON text could not be decoded');
    const invalid = { ...prepare, pipeline: [{ transform: 'json_stringify', input: { rows: '{{JSON.parse(load())}}' } }] };
    await expect(h.batch([rows, invalid, fill])).rejects.toThrow('needs one named or retained JSON text input');
    expect(h.dispatch).toHaveBeenCalledTimes(before);
  });

  it('fills from namespaced batch names and refuses a forward reference before dispatch', async () => {
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : page('<label for="report">Report</label><textarea id="report" ref="e1"></textarea>', { loading: false }));
    const draft = { do: 'data', as: 'draft', pipeline: [{ transform: 'json_stringify', input: { Code: '0024' } }] };
    const fill = (value_from: string) => ({ do: 'type', selector: '#report', value_from });
    await expect(h.batch([fill('data:$draft'), draft])).rejects.toThrow(/draft/u);
    await expect(h.batch([draft, fill('data:$input')])).rejects.toThrow('$input names the input inside a pipeline');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.batch([draft, fill('data:$draft')]);
    await h.batch([draft, fill('data:draft')]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill').map(([request]) => request.args.value))
      .toEqual(['{"Code":"0024"}', '{"Code":"0024"}']);
  });

  it('binds operations to their named producer across lookups, pipeline inputs and fills', async () => {
    const literal = '{{lookup($unavailable,0)}}';
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, columns: ['Code', 'Note'], rows: [['A', literal], ['B', 'second']], truncated: false }
      : { page: PAGE, url, filled: true });
    const source = (await h.batch([{ do: 'table' }])).tabs[0].reads[0].table.data_ref;
    const select = (as: string, value: string) => ({ do: 'data', source, as, pipeline: [
      { transform: 'filter', field: 'Code', operator: 'equal', value, id: 'selected' },
      { transform: 'count' },
    ] });
    const draft = { do: 'data', as: 'draft', pipeline: [
      { transform: 'project', object: { rows: '$left.selected', note: '{{lookup($right.selected,0).Note}}',
        copied: '{{lookup(data:$left.selected,0)["Note"]}}' }, id: 'report' },
      { transform: 'json_stringify', input: '$report', id: 'text' },
      { transform: 'json_byte_length' },
    ] };
    const fill = { do: 'type', selector: '#report', value_from: 'data:$draft.text' };
    const left = select('left', 'A'), right = select('right', 'B');
    const bad = h.dispatch.mock.calls.length;
    await expect(h.batch([left, right, fill, draft])).rejects.toThrow('named earlier step');
    await expect(h.batch([left, { ...right, as: 'left' }, draft, fill])).rejects.toThrow('$left names more than one earlier step');
    await expect(h.batch([left, right, { ...fill, value_from: '$left.missing' }])).rejects.toThrow('$left.missing');
    expect(h.dispatch).toHaveBeenCalledTimes(bad);

    const completed = await h.batch([left, right, draft,
      { do: 'data', source: '$right.selected', pipeline: [{ transform: 'pluck', field: 'Code' }] }, fill]);
    const [first, second, assembled, plucked] = completed.data;
    expect(first.retained_data).toEqual({ selected: expect.stringMatching(/^data:/u) });
    expect(second.retained_data).toEqual({ selected: expect.stringMatching(/^data:/u) });
    expect(first.retained_data.selected).not.toBe(second.retained_data.selected);
    expect(assembled.derived_from).toEqual(expect.arrayContaining([first.retained_data.selected, second.retained_data.selected]));
    expect(plucked.value).toEqual(['B']);
    const [saved] = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(JSON.parse(saved![0].args.value as string)).toEqual({ rows: [{ Code: 'A', Note: literal }], note: 'second', copied: literal });
  });

  it('retains exact table rows alongside the primary text lines in the same document', async () => {
    const columns = ['Code', 'Amount'];
    const cells = [['0024', '1\u00a0234,56 €']];
    const html = '<h2>Current</h2><table id="rates" data-recued-table-layout="1"><thead><tr><th>Code</th><th>Amount</th></tr></thead>'
      + '<tbody><tr><td>0024</td><td>1&nbsp;234,56 €</td></tr></tbody></table>';
    let tablePage = PAGE;
    const h = harness(request => request.action === 'read_table'
      ? { page: tablePage, url, columns, rows: cells, truncated: false }
      : page(html, { loading: false, settled: true }), 'same-turn');
    const [read] = (await h.batch([{ do: 'read', form: 'text' }])).tabs[0].reads;
    expect(read.text).toContain('0024');
    expect(read.read_state).toMatchObject({ source: 'bridge_read', scope: { kind: 'page_text' }, complete: true, settled: true });
    expect(read.extraction_targets?.tables).toMatchObject([{ step: { selector: '#rates' }, columns, columns_complete: true }]);
    expect(read.table_data).toMatchObject({ page: PAGE, url, columns, rows: cells, data_source_complete: true });
    expect(read.data_ref).not.toBe(read.table_data.data_ref);
    expect(h.dispatch.mock.calls.map(([request]) => [request.action, request.args.page])).toEqual([
      ['inspect', PAGE], ['read_table', PAGE],
    ]);
    expect(h.dispatch.mock.calls[1]![0].args.selector).toBe('#rates');
    const result = await h.batch([{ do: 'data', source: read.table_data.data_ref,
      pipeline: [{ transform: 'slice', start: 0, end: 1 }] }], { page: '' });
    expect(result.data[0].value).toEqual([{ Code: '0024', Amount: '1\u00a0234,56 €' }]);

    tablePage = '8:Replaced';
    const [changed] = (await h.batch([{ do: 'read', form: 'text' }])).tabs[0].reads;
    expect(changed.text).toContain('0024');
    expect(changed.table_data).toBeUndefined();
  });

  it.each(['$input', 'retained'])('checks a read-only retry when enrichment bypasses converted rows via %s', async binding => {
    const h = harness(request => {
      if (request.args.selector === '#rates') return { page: PAGE, url, columns: ['Currency', 'USD per unit'],
        rows: [['EUR', '1.08']], truncated: false };
      return { page: PAGE, url, columns: ['Currency', 'Price'], rows: [['EUR', '1 234,56 €']], truncated: false };
    });
    const [quote, rate] = (await h.batch([{ do: 'table', selector: '#quote' }, { do: 'table', selector: '#rates' }]))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const converted = { transform: 'map', apply: 'to_number', field: 'Price', output_field: 'amount',
      format: { style: 'currency', unit: '€', group: ' ', decimal: ',' } };
    const enrich = { transform: 'enrich_by', with: { data_ref: rate }, key: 'Currency', match: 'unique', fields: { rate: 'USD per unit' } };
    const rounded = { transform: 'map', expression: {
      Price: '{{item.Price}}', cents: '{{Math.round(item.amount * Number(item.rate) * 100)}}',
    } };
    const wrongInput = binding === '$input' ? binding : { data_ref: rate };
    const rejected = { do: 'data', source: quote, pipeline: [converted, { ...enrich, array: wrongInput }, rounded] };
    const steps = [rejected, { do: 'click', selector: '#submit' }];
    const error = await h.batch(steps).catch(caught => caught);
    const failure = readBrowserFailure(error)?.details;
    const repair = { ...rejected, pipeline: [converted, enrich, rounded] };
    expect(failure?.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], effects: [] });
    expect(failure?.data_failure).toMatchObject({ operation: 3, converted_enrichment_field: 'amount', repair_step: repair });
    const tool_name = 'recued-core/act-on-web-page';
    const call: ChatPriorToolCall = { tool_name, tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
      result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: failure }] } };
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [],
      content: { chat_tail: [], user_message: 'Compute the quote in USD.' }, prior_tool_calls: [call],
    }).body);
    expect(packet.browser_recovery).toMatchObject({ state: 'enrichment_input_missing', field: 'amount',
      next_call: { tool: tool_name, args: { steps: [repair] } } });
    expect(checkedBrowserDataContinuation(call)).toEqual(
      binding === '$input' ? { tool: tool_name, args: { steps: [repair] } } : undefined);
    const answer = await h.batch(packet.browser_recovery.next_call.args.steps, { page: '' });
    expect(answer.data[0].value).toEqual([{ Price: '1 234,56 €', cents: 133332 }]);

    const wrongRate = { ...enrich, array: '$input', with: '$input',
      fields: { rate: 'Price' } };
    const noRepair = await h.batch([{ ...rejected, pipeline: [converted, wrongRate, rounded] }]).catch(caught => caught);
    expect(readBrowserFailure(noRepair)?.details.data_failure).toMatchObject({ operation: 3 });
    expect(readBrowserFailure(noRepair)?.details.data_failure).not.toHaveProperty('repair_step');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('recovers multiple enrichments that reset to the input before a converted field is used', async () => {
    const h = harness(request => {
      if (request.args.selector === '#eur') return { page: PAGE, url, columns: ['Currency', 'Rate'],
        rows: [['EUR', '1.0830']], truncated: false };
      if (request.args.selector === '#jpy') return { page: PAGE, url, columns: ['Currency', 'Rate'],
        rows: [['JPY', '0.0068']], truncated: false };
      return { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false,
        rows: [['EUR', '1\u202f234,56\u00a0€'], ['JPY', '￥1,234,567']] };
    });
    const [quote, eur, jpy] = (await h.batch(['#quotes', '#eur', '#jpy'].map(selector => ({ do: 'table', selector }))))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const converted = { transform: 'map', apply: 'to_number', field: 'Price', output_field: 'amount', format: { style: 'observed' } };
    const join = (rate: string, field: string) => ({ transform: 'enrich_by', array: '$input', with: { data_ref: rate },
      key: 'Currency', match: 'unique', fields: { [field]: 'Rate' } });
    const projection = { transform: 'map', expression: {
      Price: '{{item.Price}}', Cents: '{{if item.Currency === "EUR" then Math.round(item.amount * Number(item.eur) * 100) else Math.round(item.amount * Number(item.jpy) * 100)}}',
    } };
    const first = join(eur, 'eur'), second = join(jpy, 'jpy');
    const step = { do: 'data', source: quote, as: 'computed', pipeline: [converted, first, second, projection,
      { transform: 'table.rows', columns: ['Price', 'Cents'] }] };
    const steps = [step, { do: 'click', selector: '#submit' }];
    const err = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(err)?.details;
    const withoutArray = ({ array: _array, ...rest }: typeof first) => rest;
    const retry = { do: 'data', source: quote, pipeline: [converted, withoutArray(first), withoutArray(second), projection] };
    expect(details?.batch_progress).toMatchObject({ failed_step: 1, effects: [], completed_steps: [] });
    expect(details?.data_failure).toMatchObject({ operation: 4, converted_enrichment_field: 'amount', repair_step: retry });
    const tool_name = 'recued-core/act-on-web-page';
    const call: ChatPriorToolCall = { tool_name, tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
      result: { recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details },
      ] } };
    const continuation = checkedBrowserDataContinuation(call);
    expect(continuation).toEqual({ tool: tool_name, args: { steps: [retry] } });
    const answer = await h.batch(continuation!.args.steps, { page: '' });
    expect(answer.data[0].value).toEqual([{ Price: '1\u202f234,56\u00a0€', Cents: 133703 },
      { Price: '￥1,234,567', Cents: 839506 }]);

    const otherBranch = { ...step, pipeline: [converted, first, { ...second, array: { data_ref: jpy } }, projection] };
    const other = await h.batch([otherBranch]).catch(caught => caught);
    expect(readBrowserFailure(other)?.details.data_failure).toMatchObject({ operation: 4 });
    expect(readBrowserFailure(other)?.details.data_failure).not.toHaveProperty('repair_step');
    expect(checkedBrowserDataContinuation({ ...call, args: { steps: [otherBranch, steps[1]] } })).toBeUndefined();
    expect(h.dispatch).toHaveBeenCalledTimes(3);
  });

  it('binds an authored named return at an array operand and offers a read for an equivalent untagged object', async () => {
    const rows = [['EUR', '1.0800'], ['JPY', '0.0067']];
    const h = harness(() => ({ page: PAGE, url, columns: ['Currency', 'Rate'], rows, truncated: false }));
    const [{ table }] = (await h.batch([{ do: 'table', selector: '#rates' }])).tabs[0].reads;
    const select = { do: 'data', source: table.data_ref, pipeline: [
      { transform: 'slice', start: 0, end: 1, id: 'current' },
      { transform: 'slice', array: '$input', start: 1, id: 'other' },
    ], return: ['current'] };
    const [named] = (await h.batch([select], { page: '' })).data;
    expect(named).toMatchObject({ kind: 'object', value: { current: [{ Currency: 'EUR', Rate: '1.0800' }] } });
    const join = (withRef: string) => ({ do: 'data', source: table.data_ref, pipeline: [
      { transform: 'enrich_by', with: withRef, key: 'Currency', match: 'unique', fields: { verified: 'Rate' } },
    ] });
    const expected = [
      { Currency: 'EUR', Rate: '1.0800', verified: '1.0800' }, { Currency: 'JPY', Rate: '0.0067', verified: null },
    ];
    expect((await h.batch([join(named.data_ref)], { page: '' })).data[0].value).toEqual(expected);
    const [sameShape] = (await h.batch([{ do: 'data', source: table.data_ref, pipeline: [...select.pipeline,
      { transform: 'project', object: { current: '$current' }, expression: '{{item}}' },
    ] }], { page: '' })).data;
    expect(sameShape.value).toEqual(named.value);
    expect(sameShape.data_ref).not.toBe(named.data_ref);
    const stopped = [join(sameShape.data_ref), { do: 'click', selector: '#submit' }];
    const details = readBrowserFailure(await h.batch(stopped).catch(error => error))?.details;
    const step = { do: 'data', source: sameShape.data_ref, pipeline: [{ transform: 'project', expression: '{{item["current"]}}' }] };
    expect(details?.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], effects: [] });
    expect(details?.data_failure).toMatchObject({ operation: 1, stage: 'parameters', input_kind: 'object',
      array_member: { parameter: 'with', field: 'current', row_count: 1, step } });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      args: { steps: stopped }, started_at: 1, completed_at: 2, status: 'ok', result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'array_member_available', next_call: { args: { steps: [step] } } });
    const [array] = (await h.batch([step], { page: '' })).data;
    expect(array).toMatchObject({ kind: 'array', source_complete: true, derived_from: [sameShape.data_ref], value: named.value.current });
    expect((await h.batch([join(array.data_ref)], { page: '' })).data[0].value).toEqual(expected);
    await expect(h.batch([step], { page: '' }, 'other-chat')).rejects.toThrow('reference is unavailable');
    await expect(h.batch([join(named.data_ref)], { page: '' }, 'other-chat')).rejects.toThrow('reference is unavailable');
    const [ambiguous] = (await h.batch([{ ...select, return: ['current', 'other'] }], { page: '' })).data;
    const wrong = readBrowserFailure(await h.batch([join(ambiguous.data_ref)]).catch(error => error))?.details.data_failure;
    expect(wrong?.input_kind).toBe('object');
    expect(wrong).not.toHaveProperty('array_member');
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('offers the witnessed uncaptured table when a duplicate right source has zero matching keys', async () => {
    const columns = ['Site', 'Edition', 'Value'];
    const h = harness(request => request.args.selector === '#history'
      ? { page: PAGE, url, columns, rows: [['West', '2024', '05'], ['West', '2025', '07']], truncated: false }
      : { page: PAGE, url, columns: ['Site'], rows: [['East']], truncated: false });
    const captured = await h.batch([{ do: 'table', selector: '#left' }, { do: 'table', selector: '#history' }]);
    const [left, right] = captured.tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const steps = [{ do: 'data', source: left, pipeline: [
      { transform: 'enrich_by', key: 'Site', match: 'unique', with: { data_ref: right }, fields: { value: 'Value' } },
      { transform: 'filter', field: 'Edition', operator: 'equal', value: '2025' },
    ] }, { do: 'click', selector: '#apply' }];
    const details = readBrowserFailure(await h.batch(steps).catch(error => error))?.details;
    const keys = { left_key: 'Site', right_key: 'Site', left_rows: 1, matched_left_rows: 0, right_rows: 2 };
    expect(details?.data_failure).toMatchObject({ input_operand: { parameter: 'with', data_ref: right }, enrichment_keys: keys });
    expect(details?.batch_progress).toMatchObject({ completed_steps: [], effects: [] });
    const observed = (address: string, selector: string, status = 200): ChatPriorToolCall => ({
      tool_name: 'recued-core/read-web-text', tier: 2, status: 'ok', args: { page: '8:OBSERVED' },
      started_at: 1, completed_at: 2, result: { recipe_id: 'read-web-text', success: true, output: { render: [{ type: 'json',
        data: { page: '8:OBSERVED', url: address, text: 'Observed table', complete: true,
          read_state: { source: 'bridge_read', scope: { kind: 'page_text', form: 'text' }, complete: true,
            truncated: false, loading: false, document_response_status: status },
          extraction_targets: { source: 'captured_dom', scope: 'page', tables_complete: true, source_complete: true,
            tables: [{ step: { do: 'table', selector }, headers: columns, columns, columns_complete: true }] },
        },
      }] } },
    });
    const tool = 'recued-core/act-on-web-page';
    const receipt: ChatPriorToolCall = { tool_name: tool, tier: 2, status: 'ok', args: { steps: [] },
      started_at: 2, completed_at: 3, result: { recipe_id: 'act-on-web-page', success: true,
        output: { render: [{ type: 'json', data: captured }] } } };
    const refusal: ChatPriorToolCall = { tool_name: tool, tier: 2, status: 'ok', args: { steps },
      started_at: 3, completed_at: 4, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } };
    const context = (...reads: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [{ recipe_slug: tool }],
      content: { chat_tail: [], user_message: 'Compute values using the independent published record.' },
      prior_tool_calls: [...reads, receipt, refusal],
    }).body);
    const east = 'https://example.com/east';
    const capture = { do: 'table', url: east, selector: '#observed-history', expected_unique_headers: columns };
    expect(context(observed(east, '#observed-history')).browser_recovery).toMatchObject({
      state: 'enrichment_capture_needed', ...keys, next_call: { tool, args: { steps: [capture] } },
    });
    expect(context(observed(east, '#observed-history', 403)).browser_recovery?.state).not.toBe('enrichment_capture_needed');
    expect(context(observed(east, '#observed-history'), observed('https://example.com/duplicate', '#other')).browser_recovery?.state)
      .not.toBe('enrichment_capture_needed');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('completes a checked date-scoped enrichment and protects the shape of retained intermediates', async () => {
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Currency', 'Rate', 'As of'],
        rows: [['EUR', '1.08', '2025-10-20'], ['EUR', '1.17', '2025-10-21']], truncated: false }
      : { page: PAGE, url, columns: ['Currency', 'Price'], rows: [['EUR', '€1,234.56']], truncated: false });
    const [quotes, rates] = (await h.batch([{ do: 'table', selector: '#quotes' }, { do: 'table', selector: '#rates' }]))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const conversion = { transform: 'map', apply: 'to_number', field: 'Price', output_field: 'amount',
      format: { style: 'currency', unit: '€', group: ',', decimal: '.' }, id: 'quotes' };
    const join = { transform: 'enrich_by', array: '$input', with: { data_ref: rates }, key: 'Currency', match: 'unique',
      fields: { rate: 'Rate' }, id: 'joined' };
    const filter = { transform: 'filter', field: 'As of', operator: 'equal', value: '2025-10-20', id: 'dated' };
    const projection = { transform: 'map', expression: { Currency: '{{item.Currency}}',
      cents: '{{Math.round(item.amount * Number(item.rate) * 100)}}' } };
    const step = { do: 'data', source: quotes, pipeline: [conversion, join, filter, projection] };
    const done = await h.batch([{ ...step, as: 'priced' },
      { do: 'data', source: '$priced', pipeline: [{ transform: 'count' }] }], { page: '' });
    expect(done.data[0]).toMatchObject({ value: [{ Currency: 'EUR', cents: 133332 }],
      filtered_enrichment: { operation: 2, field: 'As of', right_field: 'As of', matched_left_rows: 1, converted_field: 'amount' } });
    expect(done.data[1].value).toBe(1);

    const steps = [{ ...step, retain: ['joined'] }, { do: 'click', selector: '#submit' }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    const repair = { ...step, pipeline: [conversion,
      { ...filter, id: 'filtered_right', array: { data_ref: rates } },
      { ...join, array: '$quotes', with: '$filtered_right', fields: { rate: 'Rate', 'As of': 'As of' } },
      filter, projection] };
    expect(details?.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], effects: [] });
    expect(details?.data_failure).toMatchObject({ operation: 2, input_operand: { parameter: 'with' },
      filtered_enrichment: { field: 'As of', right_field: 'As of', matched_left_rows: 1, converted_field: 'amount' },
      repair_step: repair });
    const tool = 'recued-core/act-on-web-page';
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [],
      content: { chat_tail: [], user_message: 'Compute the quote in USD at the requested rate date.' },
      prior_tool_calls: [{ tool_name: tool, tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
        result: { recipe_id: 'act-on-web-page', success: false,
          errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } }],
    }).body);
    expect(packet.browser_recovery).toMatchObject({ state: 'filtered_enrichment_needed', matched_left_rows: 1,
      next_call: { tool, args: { steps: [repair] } } });
    const recovered = await h.batch(packet.browser_recovery.next_call.args.steps, { page: '' });
    expect(recovered.data[0].value).toEqual([{ Currency: 'EUR', cents: 133332 }]);
    const embedded = { ...projection, expression: { ...projection.expression, source: '$joined' } };
    await expect(h.batch([{ ...step, pipeline: [conversion, join, filter, embedded] }], { page: '' }))
      .rejects.toThrow('duplicate right keys');
    expect(h.dispatch).toHaveBeenCalledTimes(2);

    const aliasJoin = { ...join, array: '$quotes', fields: { rate: 'Rate', rate_day: 'As of' } };
    const aliasFilter = { ...filter, array: '$joined', field: 'rate_day' };
    const aliased = await h.batch([{ ...step, pipeline: [conversion, aliasJoin, aliasFilter, projection] }], { page: '' });
    expect(aliased.data[0]).toMatchObject({ value: recovered.data[0].value,
      filtered_enrichment: { operation: 2, field: 'rate_day', right_field: 'As of', matched_left_rows: 1 } });
  });

  it.each(['unmatched date', 'ambiguous date', 'left-side date', 'partial right table'])('keeps a unique enrichment stopped for a %s', async guard => {
    const date = '2025-10-20';
    const right = [['EUR', '1.08', date], ['EUR', '1.17', guard === 'ambiguous date' ? date : '2025-10-21']];
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Currency', 'Rate', 'As of'], rows: right, truncated: guard === 'partial right table' }
      : { page: PAGE, url, columns: guard === 'left-side date' ? ['Currency', 'As of'] : ['Currency'],
        rows: [guard === 'left-side date' ? ['EUR', date] : ['EUR']], truncated: false });
    const [quotes, rates] = (await h.batch([{ do: 'table', selector: '#quotes' }, { do: 'table', selector: '#rates' }]))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const error = await h.batch([{ do: 'data', source: quotes, pipeline: [
      { transform: 'enrich_by', key: 'Currency', match: 'unique', with: { data_ref: rates }, fields: { rate: 'Rate' } },
      { transform: 'filter', field: 'As of', operator: 'equal', value: guard === 'unmatched date' ? '2025-09-01' : date },
    ] }, { do: 'click', selector: '#submit' }]).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], effects: [] });
    expect(details?.data_failure).toMatchObject({ operation: 1, transform: 'enrich_by', input_operand: { parameter: 'with' } });
    expect(details?.data_failure).not.toHaveProperty('repair_step');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('makes a checked filter branch available to the model after a browser batch completes or stops', async () => {
    const h = harness(request => {
      if (request.args.selector === '#absent') throw new IngredientError('DOM_SELECTOR_NOT_FOUND', 'No such table');
      return { page: PAGE, url, columns: ['Edition', 'Year'], rows: [['P', '2024'], ['Q', '2025']],
        truncated: false, loading: false };
    });
    const earlier = { field: 'Year', operator: 'equal', value: '2024' };
    const later = { ...earlier, value: '2025' };
    const steps = [{ do: 'table', selector: '#source' }, { do: 'data', pipeline: [earlier, later].map(condition =>
      ({ transform: 'filter', conditions: [condition] })) }];
    const packet = (result: Record<string, unknown>, authored: unknown[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], content: { chat_tail: [], user_message: 'Find the two reporting years.' },
      prior_tool_calls: [{ tool_name: 'recued-core/act-on-web-page', tier: 2, args: { page: PAGE, steps: authored },
        status: 'ok', started_at: 1, completed_at: 2, result }], deduplicate_browser_reads: true,
    }).body);
    const complete = await h.batch(steps);
    const good = packet({ recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: complete }] } }, steps);
    expect(good.browser_recovery).toMatchObject({ state: 'filter_branch_available',
      filter_branch: { operation: 2, result_step: 2, preceding_rows: 1, matching_input_rows: 1 } });

    const interrupted = [...steps, { do: 'table', selector: '#absent' }];
    const error = await h.batch(interrupted).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    const [source, empty] = details?.completed_data ?? [];
    expect(empty).toMatchObject({ step: 2, row_count: 0, value: [] });
    expect(details?.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2], effects: [] });
    const next = { do: 'data', source: source?.data_ref, pipeline: [{ transform: 'filter', ...later }] };
    expect(empty?.filter_branch?.step).toEqual(next);
    const stopped = packet({ recipe_id: 'act-on-web-page', success: false, errors: [
      { code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details },
    ] }, interrupted);
    expect(stopped.browser_recovery).toMatchObject({ state: 'filter_branch_available', next_call: { args: { steps: [next] } } });
    const recovered = await h.batch(stopped.browser_recovery.next_call.args.steps, { page: '' });
    expect(recovered.data[0].value).toEqual([{ Edition: 'Q', Year: '2025' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(3);

    const withinPipeline = [steps[0], { do: 'data', pipeline: [...steps[1]!.pipeline!,
      { transform: 'map', array: '$input', expression: '{{if item.Absent === "x" then "yes" else "no" end}}' }] }];
    const notComputed = await h.batch(withinPipeline).catch(caught => caught);
    const operationDetails = readBrowserFailure(notComputed)?.details;
    expect(operationDetails?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    expect(operationDetails?.data_failure).toMatchObject({ operation: 3,
      filter_branch: { operation: 2, preceding_rows: 1, matching_input_rows: 1 } });
    const checkpoint = packet({ recipe_id: 'act-on-web-page', success: false, errors: [
      { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: operationDetails },
    ] }, withinPipeline);
    expect(checkpoint.browser_recovery).toMatchObject({ state: 'filter_branch_available', stopped_step: 2, stopped_operation: 3,
      filter_branch: { result_step: 2, matching_input_rows: 1 } });
  });

  it('carries a checked branch through a data-only call and recognizes its explicit retry', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Line'], rows: [['Price: 31'], ['Fee: 7']],
      truncated: false, loading: false }));
    const source = (await h.batch([{ do: 'table' }])).tabs[0].reads[0].table.data_ref;
    const map = { transform: 'map', expression: { text: '{{item.Line}}' } };
    const price = { transform: 'filter', id: 'prices', field: 'text', operator: 'contains', value: 'Price:' };
    const fee = { transform: 'filter', id: 'fees', field: 'text', operator: 'contains', value: 'Fee:' };
    const authored = { do: 'data', source, pipeline: [map, price, fee], return: ['prices', 'fees'] };
    const first = await h.batch([authored], { page: '' });
    const observed = (steps: unknown[], data: Record<string, unknown>): ChatPriorToolCall => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data }] } },
    });
    const initial = observed([authored], first);
    const prompt = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], content: { chat_tail: [], user_message: 'Report the price and fee.' },
      prior_tool_calls, deduplicate_browser_reads: true,
    }).body);
    const next = { do: 'data', source, pipeline: [map, { transform: 'filter', field: 'text', operator: 'contains', value: 'Fee:' }] };
    expect(prompt([initial]).browser_recovery).toMatchObject({ state: 'filter_branch_available',
      filter_branch: { previous_filter_input: true, matching_input_rows: 1 }, next_call: { args: { steps: [next] } } });
    const retried = await h.batch([next], { page: '' });
    expect(retried.data[0].value).toEqual([{ text: 'Fee: 7' }]);
    expect(prompt([initial, observed([next], retried)]).browser_recovery).toMatchObject({ state: 'filter_branch_ready' });
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('offers and confirms a filter branch after a grouping removed its input column in a stopped batch', async () => {
    const h = harness(request => {
      if (request.args.selector === '#absent') throw new IngredientError('DOM_SELECTOR_NOT_FOUND', 'No such table');
      return { page: PAGE, url, columns: ['Metric', 'Year'], rows: [['Visits', '2024'], ['Visits', '2025']],
        truncated: false, loading: false };
    });
    const earlier = { transform: 'filter', field: 'Year', operator: 'equal', value: '2024' };
    const later = { ...earlier, value: '2025' };
    const group = { transform: 'group_by', field: 'Metric', aggregate: { count: { operator: 'count' } } };
    const steps = [{ do: 'table', selector: '#source' }, { do: 'data', pipeline: [earlier, group, later] },
      { do: 'table', selector: '#absent' }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    const [source, groupResult] = details?.completed_data ?? [];
    expect(groupResult).toMatchObject({ step: 2, row_count: 0, value: [],
      filter_branch: { operation: 3, preceding_rows: 1, matching_input_rows: 1, input_field_absent: true } });
    const tool_name = 'recued-core/act-on-web-page';
    const stopped: ChatPriorToolCall = { tool_name, tier: 2, args: { page: PAGE, steps }, status: 'ok',
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' }, details },
      ] } };
    const prompt = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], content: { chat_tail: [], user_message: 'Compare the reporting years.' },
      prior_tool_calls, deduplicate_browser_reads: true,
    }).body);
    const recovery = prompt([stopped]).browser_recovery;
    expect(recovery).toMatchObject({ state: 'filter_branch_available', filter_branch: { input_field_absent: true },
      next_call: { args: { steps: [{ do: 'data', source: source?.data_ref, pipeline: [later] }] } } });
    expect(recovery.note).toContain('absent from every preceding row');
    const args = recovery.next_call.args;
    const separate = await h.batch(args.steps, { page: '' });
    expect(separate.data[0].value).toEqual([{ Metric: 'Visits', Year: '2025' }]);
    const called: ChatPriorToolCall = { tool_name, tier: 2, args, status: 'ok', started_at: 3, completed_at: 4,
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: separate }] } } };
    expect(prompt([stopped, called]).browser_recovery).toMatchObject({
      state: 'filter_branch_ready', filter_branch: { input_field_absent: true },
      results: [{ data_ref: separate.data[0].data_ref, row_count: 1 }],
    });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('supplies checked complete group rows and resolved join inputs before using a representative result', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Metric', 'Year', 'Edition'], rows: [
      ['Traffic', '2024', 'early-a'], ['Traffic', '2024', 'early-b'], ['Traffic', '2025', 'late-a'],
    ], truncated: false, loading: false }));
    const source = (await h.batch([{ do: 'table' }])).tabs[0].reads[0].table.data_ref;
    const grouping = (value: string, id: string) => ({ do: 'data', source, pipeline: [
      { transform: 'filter', field: 'Year', operator: 'equal', value },
      { transform: 'group_by', field: 'Metric', aggregate: { edition: { operator: 'first', field: 'Edition' } }, id },
    ] });
    const steps = [grouping('2024', 'early'), grouping('2025', 'late'), { do: 'data', source: '$early',
      pipeline: [{ transform: 'enrich_by', array: '$late', with: '$input', key: 'Metric',
        fields: { other_edition: 'edition' }, match: 'unique' }] }];
    const result = await h.batch(steps, { page: '' });
    const toCall = (data: Record<string, unknown>, args: unknown[]) => ({
      tool_name: 'recued-core/act-on-web-page', tier: 2 as const, args: { steps: args },
      status: 'ok' as const, started_at: 1, completed_at: 2,
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data }] } },
    });
    const before = toCall(result, steps);
    const prompt = (prior_tool_calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      available_tools: [], content: { chat_tail: [], user_message: 'Compare the reporting periods.' },
      prior_tool_calls, deduplicate_browser_reads: true,
    }).body);
    const recovery = prompt([before]).browser_recovery;
    expect(recovery).toMatchObject({ state: 'group_members_available', group_members: [
      { result_step: 1, operation: 2, member_count: 2, members_field: 'members', source },
    ], join_inputs: [{ left_name: '$late', right_name: '$early' }] });
    const offered = recovery.next_call.args.steps;
    const actual = await h.batch(offered, { page: '' });
    expect(actual.data[0].value).toEqual([{ Metric: 'Traffic', edition: 'early-a',
      members: [{ Metric: 'Traffic', Year: '2024', Edition: 'early-a' }, { Metric: 'Traffic', Year: '2024', Edition: 'early-b' }] }]);
    expect(prompt([before, toCall(actual, offered)]).browser_recovery).toMatchObject({
      state: 'group_members_ready', group_members: [{ result_step: 1, from_step: 1, members_field: 'members' }],
      join_inputs: [{ left_name: '$late', right_name: '$early' }],
    });
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { swap: false, partial: false },
    { swap: true, partial: false },
    { swap: false, partial: true },
  ])('checks a mapping retry for reversed enrichment fields ($swap, $partial)', async ({ swap, partial }) => {
    const h = harness(request => request.args.selector === '#basis'
      ? { page: PAGE, url, columns: ['Unit', 'Scale'], rows: [['x', '2.50']], truncated: partial }
      : { page: PAGE, url, columns: ['Item', 'Name'], rows: [['x', 'first'], ['y', 'second']], truncated: false });
    const fields = { Scale: 'Reference' };
    const steps = [
      { do: 'table', selector: '#items', as: 'rows' },
      { do: 'table', selector: '#basis', as: 'basis' },
      { do: 'data', source: '$rows', pipeline: [{ transform: 'enrich_by', match: 'unique',
        array: swap ? '$basis' : '$rows', with: swap ? '$rows' : '$basis',
        key: swap ? 'Unit' : 'Item', with_key: swap ? 'Item' : 'Unit', fields }] },
      { do: 'click', selector: '#submit' },
    ];
    const rejected = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(rejected)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2], effects: [] });
    expect(details?.data_failure?.input_operand?.parameter).toBe('with');
    if (partial) {
      expect(details?.data_failure).not.toHaveProperty('enrichment_mapping');
      expect(details?.data_failure).not.toHaveProperty('repair_step');
    } else {
      const rows = details?.completed_data?.find(item => item.step === 1)?.data_ref;
      const basis = details?.completed_data?.find(item => item.step === 2)?.data_ref;
      expect(rows).toMatch(/^data:/u);
      expect(basis).toMatch(/^data:/u);
      expect(details?.data_failure).toMatchObject({
        operation: 1, enrichment_mapping: swap ? 'fields_and_operands' : 'fields',
      });
      const tool = 'recued-core/act-on-web-page';
      const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [],
        content: { chat_tail: [], user_message: 'Add the observed reference column to the item rows.' },
        prior_tool_calls: [{ tool_name: tool, tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
          result: { recipe_id: 'act-on-web-page', success: false,
            errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } }],
      }).body);
      expect(packet.browser_recovery).toMatchObject({ state: 'enrichment_mapping_available', failed_step: 3,
        next_call: { tool, args: { steps: [{ do: 'data', source: rows, pipeline: [{
          transform: 'enrich_by', with: { data_ref: basis }, key: 'Item', with_key: 'Unit', fields: { Reference: 'Scale' },
        }] }] } } });
      const result = await h.batch(packet.browser_recovery.next_call.args.steps, { page: '' });
      expect(result.data[0].value).toEqual([{ Item: 'x', Name: 'first', Reference: '2.50' },
        { Item: 'y', Name: 'second', Reference: null }]);
    }
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('reports the resolved enrichment operand and preserves the original pipeline source', async () => {
    const h = harness(request => {
      const earlier = request.args.selector === '#earlier';
      return { page: PAGE, url, columns: ['Record', earlier ? 'Earlier basis' : 'Later basis'],
        rows: [['001', earlier ? 'snapshot' : 'annual']], truncated: false };
    });
    const pair = { transform: 'enrich_by', key: 'Record', with: '$earlier', match: 'unique',
      fields: { later_basis: 'Later basis' } };
    const failed = await h.batch([
      { do: 'table', selector: '#earlier', as: 'earlier' },
      { do: 'table', selector: '#later', as: 'later' },
      { do: 'data', source: '$later', pipeline: [pair] },
      { do: 'click', selector: '#finish' },
    ]).catch(error => error);
    const details = readBrowserFailure(failed)?.details;
    const earlier = details?.completed_data?.find(item => item.step === 1)?.data_ref;
    const later = details?.completed_data?.find(item => item.step === 2)?.data_ref;
    expect(earlier).toMatch(/^data:/u);
    expect(later).toMatch(/^data:/u);
    const input_operand = { parameter: 'with', binding: '$earlier', data_ref: earlier };
    expect(details?.data_failure).toMatchObject({ source_ref: later, input_operand, fields_complete: true,
      input_fields: [{ name: 'Record', types: ['string'] }, { name: 'Earlier basis', types: ['string'] }] });
    expect(isBrowserDataFailure({ ...details?.data_failure, input_operand: { parameter: 'with', binding: url } })).toBe(false);
    const projected = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    });
    expect(projected).toMatchObject({ browser_guidance: { input_operand: { ...input_operand, source_ref: later,
      fields: ['Record', 'Earlier basis'], fields_complete: true } } });

    const invalidLeft = { ...pair, with: { data_ref: earlier }, array: [{ Record: ['001'] }] };
    const rejected = await h.batch([{ do: 'data', source: later, pipeline: [invalidLeft] }], { page: '' }).catch(error => error);
    expect(readBrowserFailure(rejected)?.details.data_failure).toMatchObject({
      source_ref: later, input_operand: { parameter: 'array' }, input_fields: [{ name: 'Record', types: ['array'] }],
    });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('checks the completed producer output of an invalid intermediate projection, with page action %s', async withAction => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Organization', 'ID'], rows: [['One', '17'], ['Two', '25']], truncated: false }));
    const source = (await h.batch([{ do: 'table', selector: '#results' }])).tabs[0].reads[0].table.data_ref;
    const producer = { do: 'data', source, pipeline: [
      { transform: 'map', expression: { key: '{{item.Organization}}|{{item.ID}}', row: '{{item}}' }, id: 'indexed' },
      { transform: 'group_by', field: 'key', aggregate: { first_row: { operator: 'first', field: 'row' } }, id: 'grouped' },
    ] };
    const projection = { do: 'data', source: '$indexed', pipeline: [{
      transform: 'map', expression: { ID: '{{item.first_row.ID}}', key: '{{item.key}}' }, id: 'projected',
    }] };
    const steps = [producer, projection, ...(withAction ? [{ do: 'click', selector: '#confirm' }] : [])];
    const refused = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(refused)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    const [grouped] = details?.completed_data ?? [];
    expect(grouped?.value).toEqual([{ key: 'One|17', first_row: { Organization: 'One', ID: '17' } },
      { key: 'Two|25', first_row: { Organization: 'Two', ID: '25' } }]);
    const step = { ...projection, source: grouped!.data_ref };
    expect(details?.data_failure?.source_repair).toEqual({ producer_step: 1, missing_fields: ['first_row'], step });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [
      { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details },
    ] });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      status: 'ok', args: { steps }, started_at: 1, completed_at: 2, result });
    expect(recovery).toMatchObject({ state: 'projection_refused', producer_step: 1, failed_step: 2,
      next_call: { args: { steps: [step] } } });
    const repaired = await h.batch([step]);
    expect(repaired.data[0].value).toEqual([{ ID: '17', key: 'One|17' }, { ID: '25', key: 'Two|25' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(1);

    const wrongOutput = { ...producer, pipeline: [producer.pipeline[0]!, { ...producer.pipeline[1]!, aggregate: {
      other_row: { operator: 'first', field: 'row' },
    }, id: 'separate' }] };
    const unrelated = { ...producer, pipeline: [{ ...producer.pipeline[0]!, id: 'different' }, producer.pipeline[1]!] };
    const different = await h.batch([wrongOutput, unrelated, projection]).catch(error => error);
    expect(readBrowserFailure(different)?.details.data_failure).toMatchObject({ problem: 'undefined' });
    expect(readBrowserFailure(different)?.details.data_failure?.source_repair).toBeUndefined();
  });

  it('reports independent retained inputs without treating an earlier computation as a fresh capture', async () => {
    const h = harness(request => ({
      page: PAGE, url, columns: ['Record'], rows: [[request.args.selector === '#first' ? 'Alpha' : 'Beta']], truncated: false,
    }));
    const first = (await h.batch([{ do: 'table', selector: '#first' }])).tabs[0].reads[0].table.data_ref;
    const second = (await h.batch([{ do: 'table', selector: '#second' }])).tabs[0].reads[0].table.data_ref;
    const project = (source: string) => ({ do: 'data', source, pipeline: [{ transform: 'map', expression: '{{item.Record}}' }] });
    const preview = await h.batch([project(first), project(second), { do: 'data', source: 'data:latest', pipeline: [{ transform: 'count' }] }]);
    expect(preview.data.map((result: Record<string, unknown>) => result.value)).toEqual([['Alpha'], ['Beta'], 1]);
    expect(preview.data[1].input_source).toMatchObject({ data_ref: second, selection: 'explicit' });
    expect(preview.data[1].input_source).not.toHaveProperty('latest_in_batch');
    expect(preview.data[2].input_source).toMatchObject({ data_ref: preview.data[1].data_ref, selection: 'latest_in_batch' });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('offers a checked retry for a chained default join and reports omitted rows', async () => {
    const h = harness(() => page('<main></main>'));
    const save = (as: string, rows: Array<Record<string, string>>) => ({ do: 'data', as, pipeline: [
      { transform: 'json_stringify', input: rows }, { transform: 'json_parse' },
    ] });
    const capture = [
      save('catalog', [{ Record: 'A', right_2_Record: 'literal' }]),
      save('registry', [{ Record: 'A', 'Registry state': 'open' }, { Record: 'B', 'Registry state': 'open' }]),
      save('directory', [{ Record: 'A', 'Directory state': 'closed' }, { Record: 'C', 'Directory state': 'open' }]),
    ];
    const joins = [
      { transform: 'table.join', on: 'Record', other: '$registry', id: 'registry_rows' },
      { transform: 'table.join', on: 'Record', other: '$directory', id: 'directory_rows' },
    ];
    const attempt = [...capture, { do: 'data', source: '$catalog', pipeline: joins }, { do: 'data', pipeline: [{ transform: 'count' }] }];
    const refused = await h.batch(attempt, { page: '' }).catch(reason => reason);
    expect(refused).toBeInstanceOf(IngredientError);
    const details = readBrowserFailure(refused)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 4, completed_steps: [1, 2, 3], effects: [] });
    const [, registry, directory] = details?.completed_data ?? [];
    expect(details?.data_failure).toMatchObject({ operation: 2, transform: 'table.join', stage: 'execution', repair_step: {
      do: 'data', source: details?.completed_data?.[0]?.data_ref,
      pipeline: [
        { ...joins[0], other: { data_ref: registry?.data_ref } },
        { ...joins[1], other: { data_ref: directory?.data_ref }, right_prefix: 'right_3_' },
      ],
    } });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      status: 'ok', args: { steps: attempt }, started_at: 1, completed_at: 2, result });
    const checked = { columns: ['Record', 'right_2_Record', 'right_Record', 'right_Registry state', 'right_3_Directory state', 'right_3_Record'],
      columns_complete: true, omissions: [
        { operation: 1, join_type: 'left', left_rows_omitted: 0, right_rows_omitted: 1 },
        { operation: 2, join_type: 'left', left_rows_omitted: 0, right_rows_omitted: 1 },
      ] };
    expect(recovery).toMatchObject({ state: 'join_prefix_refused', checked_join: checked });
    expect(isBrowserDataFailure({ ...details?.data_failure, repair_step: undefined })).toBe(false);
    expect(isBrowserDataFailure({ ...details?.data_failure, checked_join: {
      ...checked, omissions: [{ ...checked.omissions[0], operation: 3 }],
    } })).toBe(false);
    const repaired = (await h.batch(recovery!.next_call!.args.steps as unknown[], { page: '' })).data[0];
    expect(repaired.value).toEqual([{ Record: 'A', right_2_Record: 'literal', right_Record: 'A',
      'right_Registry state': 'open', right_3_Record: 'A', 'right_3_Directory state': 'closed' }]);
    expect(repaired.join_coverage).toEqual(checked.omissions);
    expect(new Set(Object.keys(repaired.value[0]))).toEqual(new Set(checked.columns));

    const projection = { transform: 'map', expression: {
      Record: '{{item.Record}}', Registry: '{{item["Registry state"] || ""}}', Directory: '{{item["Directory state"] ?? ""}}',
    } };
    const withProjection = [...capture, { do: 'data', source: '$catalog', pipeline: [...joins, projection] }];
    const withoutRows = await h.batch(withProjection, { page: '' }).catch(reason => reason);
    const checkedProjection = readBrowserFailure(withoutRows)?.details.data_failure;
    const prefixWithProjection = checkedProjection?.repair_step?.pipeline ?? [];
    expect(prefixWithProjection).toHaveLength(3);
    expect(checkedProjection?.checked_join?.projection_renames).toEqual([
      { from: 'Registry state', to: 'right_Registry state' }, { from: 'Directory state', to: 'right_3_Directory state' },
    ]);
    expect(prefixWithProjection[2]?.expression).toEqual({
      Record: '{{item.Record}}', Registry: '{{item["right_Registry state"] || ""}}', Directory: '{{item["right_3_Directory state"] ?? ""}}',
    });
    const projected = (await h.batch([checkedProjection!.repair_step], { page: '' })).data[0];
    expect(projected.value).toEqual([{ Record: 'A', Registry: 'open', Directory: 'closed' }]);
    expect(projected.join_coverage).toEqual(checked.omissions);

    const differentInput = { ...projection, array: '$registry_rows' };
    const mismatch = await h.batch([...capture, { do: 'data', source: '$catalog', pipeline: [...joins, differentInput] }], { page: '' })
      .catch(reason => reason);
    expect(readBrowserFailure(mismatch)?.details.data_failure?.repair_step?.pipeline).toHaveLength(2);
    expect(readBrowserFailure(mismatch)?.details.data_failure?.checked_join?.projection_renames).toBeUndefined();

    const explicit = [...capture, { do: 'data', source: '$catalog', pipeline: [joins[0], { ...joins[1], right_prefix: 'right_' }] }];
    const rejected = await h.batch(explicit, { page: '' }).catch(reason => reason);
    expect(rejected.message).toContain('right_prefix produces duplicate column names');
    expect(readBrowserFailure(rejected)?.details.data_failure?.repair_step).toBeUndefined();
    expect(readBrowserFailure(rejected)?.details.data_failure?.checked_join).toBeUndefined();
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('names an exact source without recapturing it and resolves a keyed join', async () => {
    const h = harness(request => request.args.selector === '#catalog'
      ? { page: PAGE, url, columns: ['Record', 'Name'], rows: [['B', 'Depot']], truncated: false }
      : { page: PAGE, url, columns: ['Record', 'Status'], rows: [['B', 'Current']], truncated: false });
    const result = await h.batch([
      { do: 'table', selector: '#catalog', as: 'catalog' },
      { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$registry', as: 'registry_raw' },
      { do: 'data', source: '$catalog', as: 'catalog_raw', pipeline: [] },
      { do: 'data', source: '$catalog_raw', pipeline: [{ transform: 'join', other: '$registry_raw', on: 'Record', how: 'inner' }] },
    ]);
    const reads = result.tabs[0].reads;
    expect(reads[2].data).toMatchObject({ bound_as: 'registry_raw', data_ref: reads[1].table.data_ref, value_omitted: true });
    expect(reads[3].data).toMatchObject({ bound_as: 'catalog_raw', data_ref: reads[0].table.data_ref, value_omitted: true });
    expect(reads[4].data.value).toEqual([{ Record: 'B', Name: 'Depot', right_Record: 'B', right_Status: 'Current' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    await expect(h.batch([{ do: 'data', as: 'missing_source' }])).rejects.toThrow('pipeline needs');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('looks up exact keys in retained rows and refuses ambiguous keys before an action', async () => {
    let duplicates = false;
    const h = harness(request => request.args.selector === '#catalog'
      ? { page: PAGE, url, columns: ['Record'], rows: [['001'], ['1']], truncated: false }
      : { page: PAGE, url, columns: ['Record', 'Registry state'],
        rows: duplicates ? [['001', ''], ['001', 'Current']] : [['001', '']], truncated: false });
    const capture = [{ do: 'table', selector: '#catalog', as: 'catalog' }, { do: 'table', selector: '#registry', as: 'registry' }];
    const lookup = (ref: string) => ({
      do: 'data', source: '$catalog', pipeline: [{ transform: 'map', expression: {
        Record: '{{item.Record}}',
        State: '  {{lookup(' + ref + ', "Record", item.Record)["Registry state"] ?? "unmatched"}}  ',
        Display: '{{lookup($registry, "Record", item.Record)["Registry state"] || "empty"}}',
        Plain: '{{lookup($registry, "Record", item.Record)["Registry state"]}}',
        Empty: '{{lookup($registry, "Record", item.Record)["Registry state"] === ""}}',
        Chosen: '{{item.Record === "001" && lookup($registry, "Record", item.Record)["Registry state"] === ""'
          + ' ? lookup($registry, "Record", item.Record)["Registry state"] : item.Record}}',
        Fallback: '{{lookup($registry, "Record", item.Record)["Registry state"] ?? item.Record}}',
      } }],
    });
    const captures = (await h.batch(capture)).tabs[0].reads;
    const scoped = captures[1].table.data_ref;
    const result = await h.batch([...capture, lookup(scoped)]);
    const reads = result.tabs[0].reads;
    expect(reads[2].data.value).toEqual([
      { Record: '001', State: '', Display: 'empty', Plain: '', Empty: true, Chosen: '', Fallback: '' },
      { Record: '1', State: 'unmatched', Display: 'empty', Plain: null, Empty: false, Chosen: '1', Fallback: '1' },
    ]);
    expect(reads[2].data.derived_from).toEqual([...new Set([reads[0].table.data_ref, scoped, reads[1].table.data_ref])]);
    await expect(h.batch([...capture, lookup(scoped)], {}, 'another-session')).rejects.toThrow('reference is unavailable');
    duplicates = true;
    const dispatched = h.dispatch.mock.calls.length;
    await expect(h.batch([...capture, lookup('$registry'), { do: 'click', selector: '#submit' }])).rejects.toThrow('duplicate source keys');
    expect(h.dispatch).toHaveBeenCalledTimes(dispatched + 2);
  });

  it('uses proven column positions for a compound lookup within a batch and across retained calls', async () => {
    const h = harness(request => ({
      page: PAGE, url, columns: ['Org', 'Ticket', 'Status'],
      rows: request.args.selector === '#seed' ? [['Depot', '001', 'pending'], ['Office', '001', 'pending']]
        : [['Office', '001', 'current'], ['Office', '1', 'archived']],
      truncated: false,
    }));
    const expression = (source: string) => ({
      Org: '{{item[1]}}',
      Result: '{{lookup(' + source + ', ["Org", "Ticket"], [item[1], item[0]])?.[2] ?? "unmatched"}}',
      ByTicket: '{{lookup(' + source + ', "Ticket", item[0])?.Status ?? "unmatched"}}',
    });
    const positions = ['Ticket', 'Org', 'Status'];
    const result = await h.batch([
      { do: 'table', selector: '#seed', as: 'seed' }, { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$seed', as: 'seed_cells', pipeline: [{ transform: 'table.rows', columns: positions }] },
      { do: 'data', source: '$registry', as: 'registry_cells', pipeline: [
        { transform: 'map', expression: positions.map(name => '{{item.' + name + '}}') },
        { transform: 'slice', start: 0, end: 2 },
      ] },
      { do: 'data', source: '$seed_cells', pipeline: [{ transform: 'map', expression: expression('$registry_cells') }] },
    ]);
    const reads = result.tabs[0].reads;
    expect(reads[2].data.positional_columns).toEqual(positions);
    expect(reads[3].data.positional_columns).toEqual(positions);
    const values = [
      { Org: 'Depot', Result: 'unmatched', ByTicket: 'current' },
      { Org: 'Office', Result: 'current', ByTicket: 'current' },
    ];
    expect(reads[4].data.value).toEqual(values);
    const replay = await h.call('dom-act', { steps: [{
      do: 'data', source: reads[2].data.data_ref,
      pipeline: [{ transform: 'map', expression: expression(reads[3].data.data_ref) }],
    }] });
    expect(replay.data[0].value).toEqual(values);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('looks up explicit array positions and tests for a match even when the result cell is empty', async () => {
    let duplicate = false;
    const h = harness(request => ({
      page: PAGE, url, columns: ['Org', 'Ticket', 'Status'],
      rows: request.args.selector === '#seed' ? [['Depot', '001', 'pending'], ['Office', '001', 'pending']]
        : duplicate ? [['Office', '001', ''], ['Office', '001', 'changed']] : [['Office', '001', '']],
      truncated: false,
    }));
    const start = [
      { do: 'table', selector: '#seed', as: 'seed' },
      { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$seed', as: 'seed_cells', pipeline: [{ transform: 'table.rows', columns: ['Org', 'Ticket'] }] },
      { do: 'data', source: '$registry', as: 'registry_cells',
        pipeline: [{ transform: 'table.rows', columns: ['Ticket', 'Org', 'Status'] }] },
    ];
    const check = (source: string, registry: string) => {
      const match = 'lookup(' + registry + ', [1, 0], [item[0], item[1]])';
      return { do: 'data', source, pipeline: [{ transform: 'map', expression: {
        Matched: '{{' + match + '}}',
        Status: '{{' + match + ' ? ' + match + '[2] : "unmatched"}}',
      } }] };
    };
    const result = await h.batch([...start, check('$seed_cells', '$registry_cells')]);
    const [, , seed, registry, checked] = result.tabs[0].reads;
    const values = [{ Matched: false, Status: 'unmatched' }, { Matched: true, Status: '' }];
    expect(checked.data.value).toEqual(values);
    expect((await h.batch([check(seed.data.data_ref, registry.data.data_ref)])).data[0].value).toEqual(values);
    await expect(h.batch([...start, check('$seed_cells', '$registry')])).rejects.toThrow('lookup position 1 requires array rows');
    duplicate = true;
    await expect(h.batch([...start, check('$seed_cells', '$registry_cells')])).rejects.toThrow('duplicate source keys');
  });

  it('matches a stored text key from exact row values and rejects a duplicate before clicking', async () => {
    let duplicate = false;
    const h = harness(request => ({
      page: PAGE, url, columns: ['Org', 'Ticket', 'Status'],
      rows: request.args.selector === '#requests' ? [['Depot', '001', 'request'], ['Office', '001', 'request'], ['Office', '1', 'request']]
        : duplicate ? [['Office', '001', 'current'], ['Office', '001', 'closed']] : [['Office', '001', 'current']],
      truncated: false,
    }));
    const capture = [{ do: 'table', selector: '#requests', as: 'requests' },
      { do: 'table', selector: '#registry', as: 'registry' }];
    const prepare = [
      { do: 'data', source: '$requests', as: 'cells', pipeline: [{ transform: 'table.rows', columns: ['Org', 'Ticket'] }] },
      { do: 'data', source: '$registry', as: 'index', pipeline: [{ transform: 'map',
        expression: { key: '{{item.Org}}|{{item.Ticket}}', state: '{{item.Status}}' } }] },
    ];
    const lookup = { do: 'data', source: '$cells', pipeline: [{ transform: 'map', expression: {
      State: '{{lookup($index,"key",item[0] + "|" + item[1]).state ?? "unmatched"}}',
      Condition: '{{lookup($index,"key",item.Org + "|" + item.Ticket).state === "current" ? "matched" : "none"}}',
      Missing: '{{lookup($index,"key",item[0] + "|" + item[9]).state ?? "unmatched"}}',
    } }] };
    const result = await h.batch([...capture, ...prepare, lookup]);
    expect(result.tabs[0].reads[4].data.value).toEqual([
      { State: 'unmatched', Condition: 'none', Missing: 'unmatched' },
      { State: 'current', Condition: 'matched', Missing: 'unmatched' },
      { State: 'unmatched', Condition: 'none', Missing: 'unmatched' },
    ]);
    duplicate = true;
    const before = h.dispatch.mock.calls.length;
    await expect(h.batch([...capture, ...prepare, lookup, { do: 'click', selector: '#submit' }])).rejects.toThrow('duplicate source keys');
    expect(h.dispatch).toHaveBeenCalledTimes(before + 2);
  });

  it('keeps positional layouts distinct and refuses unproven or duplicate lookup keys', async () => {
    let duplicate = false;
    const h = harness(() => ({ page: PAGE, url, columns: ['Org', 'Ticket'],
      rows: duplicate ? [['West', 'West'], ['West', 'West']] : [['West', 'West']], truncated: false }));
    const capture = { do: 'table', as: 'rows' };
    const positional = (columns: string[], as: string) => ({ do: 'data', source: '$rows', as,
      pipeline: [{ transform: 'table.rows', columns }] });
    const same = await h.batch([capture, positional(['Org', 'Ticket'], 'org_first'), positional(['Ticket', 'Org'], 'ticket_first')]);
    const [, left, right] = same.tabs[0].reads;
    expect(left.data.value).toEqual(right.data.value);
    expect(left.data.data_ref).not.toBe(right.data.data_ref);
    const lookup = { do: 'data', source: '$rows', pipeline: [{ transform: 'map',
      expression: '{{lookup($positions, ["Org", "Ticket"], [item.Org, item.Ticket])[0]}}' }] };
    await expect(h.batch([capture, { do: 'data', as: 'positions', pipeline: [
      { transform: 'json_stringify', input: same.tabs[0].reads[1].data.value }, { transform: 'json_parse' },
    ] }, lookup])).rejects.toThrow('has no proven position');
    duplicate = true;
    const before = h.dispatch.mock.calls.length;
    const error = await h.batch([capture, positional(['Org', 'Ticket'], 'positions'), lookup, { do: 'click', selector: '#submit' }])
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(IngredientError);
    expect((error as Error).message).toContain('duplicate source keys');
    expect(readBrowserFailure(error)?.details.completed_data).toEqual(expect.arrayContaining([
      expect.objectContaining({ step: 2, positional_columns: ['Org', 'Ticket'] }),
    ]));
    expect(h.dispatch).toHaveBeenCalledTimes(before + 1);
  });

  it('compares observed peer columns and requires a join for a different dataset', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Record', 'Catalog access', 'Registry.access', '$peer'],
      rows: [['A', 'Public', 'Public', 'Public'], ['B', 'Public', 'Members', 'Public'], ['C', 'Public', 'Public', 'Members']],
      truncated: false }));
    const table = (as: string) => ({ do: 'table', as });
    const source = [table('offers'), table('peer')];
    const compare = (value_from: string) => ({ do: 'data', source: '$offers', pipeline: [
      { transform: 'filter', field: 'Record', operator: 'is_not_null' },
      { transform: 'filter', mode: 'any', conditions: [
        { field: 'Catalog access', operator: 'not_equal', value_from },
        { field: 'Catalog access', operator: 'not_equal', value_from: '$input.$peer' },
      ] },
    ] });
    await expect(h.batch([...source, compare('$peer.Registry.access')])).rejects.toThrow('column of the current named input');
    expect(h.dispatch).not.toHaveBeenCalled();
    const result = await h.batch([...source, compare('$offers.Registry.access')]);
    expect(result.tabs[0].reads[2].data.value).toEqual([
      { Record: 'B', 'Catalog access': 'Public', 'Registry.access': 'Members', '$peer': 'Public' },
      { Record: 'C', 'Catalog access': 'Public', 'Registry.access': 'Public', '$peer': 'Members' },
    ]);
    await expect(h.batch([...source, compare('$input.absent'), { do: 'click', selector: '#submit' }]))
      .rejects.toThrow('filter comparison field "absent" is absent');
    expect(h.dispatch).toHaveBeenCalledTimes(4);
  });

  it('appends typed arrays and refuses conflicting records for explicit dedupe keys', async () => {
    const h = harness(() => ({}));
    const publish = (as: string, input: unknown[]) => ({
      do: 'data', as, pipeline: [{ transform: 'json_stringify', input }, { transform: 'json_parse' }],
    });
    const append = await h.call('dom-act', { steps: [
      publish('left', ['001', 0, false]),
      publish('right', [null, { key: 2 }]),
      { do: 'data', source: '$left', pipeline: [{ transform: 'concat', array: '$right' }] },
      { do: 'data', source: '$left', pipeline: [{ transform: 'concat', values: ['A', 2] }] },
    ] });
    expect(append.data[2].value).toEqual(['001', 0, false, null, { key: 2 }]);
    expect(append.data[3].value).toBe('A2');
    const merge = (status: string) => h.call('dom-act', { steps: [
      publish('left', [{ Record: 'B', status: 'open' }]),
      publish('right', [{ Record: 'B', status }, { Record: 'A', status: 'open' }]),
      { do: 'data', source: '$left', pipeline: [{ transform: 'merge', other: '$right', dedupe_by: ['Record'] }] },
    ] });
    expect((await merge('open')).data[2].value).toEqual([{ Record: 'B', status: 'open' }, { Record: 'A', status: 'open' }]);
    await expect(merge('closed')).rejects.toThrow('unique found conflicting records');
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('resolves a namespaced named join operand within its batch before dispatch', async () => {
    const h = harness(request => request.args.selector === '#catalog'
      ? { page: PAGE, url, columns: ['Record', 'Name'], rows: [['B', 'Depot']], truncated: false }
      : { page: PAGE, url, columns: ['Record', 'Status'], rows: [['B', 'Current']], truncated: false });
    const graph = [
      { do: 'table', selector: '#catalog', as: 'catalog' },
      { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$registry', pipeline: [{ transform: 'table.project', columns: ['Record', 'Status'], id: 'eligible' }] },
    ];
    const result = (name: string) => h.batch([...graph,
      { do: 'data', source: 'data:catalog', pipeline: [
        { transform: 'table.join', on: 'Record', other: { data_ref: 'data:' + name } },
      ] },
    ]);
    await expect(result('missing')).rejects.toThrow('$missing needs a named earlier result');
    await expect(h.batch([...graph, graph[2], { do: 'data', source: 'data:eligible',
      pipeline: [{ transform: 'count' }] }])).rejects.toThrow('$eligible names more than one earlier result');
    expect(h.dispatch).not.toHaveBeenCalled();
    const output = await result('eligible');
    const reads = output.tabs[0].reads;
    expect(reads[3].data.value).toEqual([{ Record: 'B', Name: 'Depot', right_Record: 'B', right_Status: 'Current' }]);
    expect(reads[3].data.derived_from).toEqual([reads[0].table.data_ref, reads[2].data.data_ref]);
  });

  it('binds wrapped inputs to their exact earlier pipeline result', async () => {
    const h = harness(request => ({ page: PAGE, url, columns: ['Record'],
      rows: [[String(request.args.selector)]], truncated: false }));
    const captures = ['anchor', 'registry', 'selected'].map(as => ({ do: 'table', selector: '#' + as, as }));
    const project = { transform: 'table.project', array: '$registry', columns: ['Record'], id: 'selected' };
    const append = { transform: 'table.concat', array: { data_ref: '$input' },
      other: { data_ref: '$selected' }, schema: 'strict' };
    const run = (pipeline: unknown[]) => h.batch([...captures,
      { do: 'data', source: '$anchor', pipeline },
    ]);

    await expect(run([append, project])).rejects.toThrow('earlier operation id in this same pipeline');
    await expect(run([project, { ...append, other: { data_ref: '$missing' } }]))
      .rejects.toThrow('$missing needs a named earlier result');
    expect(h.dispatch).not.toHaveBeenCalled();

    const result = await run([project, append]);
    const reads = result.tabs[0].reads;
    expect(reads[3].data.value).toEqual([{ Record: '#anchor' }, { Record: '#registry' }]);
    expect(reads[3].data.derived_from).toEqual([reads[0].table.data_ref, reads[1].table.data_ref]);
  });

  it.each(['data-only', 'before a write'])('appends the completed row extensions after a strict concat fails %s', async mode => {
    const h = harness(request => ({ page: PAGE, url, columns: ['Item', 'Reading'],
      rows: [[String(request.args.selector), '007']], truncated: false }));
    const raw = (await h.batch(['#first', '#second', '#third'].map(selector => ({ do: 'table', selector }))))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const computed = raw.map((source: string) => ({ do: 'data', source,
      pipeline: [{ transform: 'map', expression: { Item: '{{item.Item}}', Reading: '{{item.Reading}}',
        ReadingCount: '{{Number(item.Reading)}}' } }] }));
    const concat = { do: 'data', pipeline: raw.slice(1).map((data_ref: string) =>
      ({ transform: 'table.concat', other: { data_ref }, schema: 'strict' })) };
    const steps = [...computed, concat, ...(mode === 'before a write' ? [{ do: 'click', selector: '#submit' }] : [])];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 4, completed_steps: [1, 2, 3], effects: [] });
    const refs = details?.completed_data?.map(item => item.data_ref);
    expect(refs).toHaveLength(3);
    const repair = { do: 'data', source: refs![0], pipeline: refs!.slice(1).map(data_ref =>
      ({ transform: 'array.concat', other: { data_ref } })) };
    expect(details?.data_failure).toMatchObject({ transform: 'table.concat', operation: 1, source_ref: refs![2],
      checked_concat: { source_steps: [1, 2, 3], added_fields: ['ReadingCount'], row_count: 3, step: repair } });
    const tool = 'recued-core/act-on-web-page';
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [],
      content: { chat_tail: [], user_message: 'Append the computed readings in source order.' },
      prior_tool_calls: [{ tool_name: tool, tier: 2, status: 'ok', args: { steps }, started_at: 1, completed_at: 2,
        result: { recipe_id: 'act-on-web-page', success: false,
          errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } }],
    }).body);
    expect(packet.browser_recovery).toMatchObject({ state: 'computed_concat_available', failed_step: 4,
      next_call: { tool, args: { steps: [repair] } } });
    const actual = await h.batch(packet.browser_recovery.next_call.args.steps, { page: '' });
    expect(actual.data[0].value).toEqual(['#first', '#second', '#third'].map(Item => ({ Item, Reading: '007', ReadingCount: 7 })));
    expect(h.dispatch).toHaveBeenCalledTimes(3);
  });

  it.each(['listed latest row', 'unrelated latest rows'])('preserves the checked report group when a strict append starts with %s', async starting => {
    const unrelated = starting === 'unrelated latest rows';
    const h = harness(request => request.args.selector === '#other'
      ? { page: PAGE, url, columns: ['Edition'], rows: [['prior']], truncated: false }
      : { page: PAGE, url, columns: ['Item', 'Reading'], rows: [[request.args.selector, '007']], truncated: false });
    const captures = ['#first', '#second', '#third', '#other'].map(selector => ({ do: 'table', selector }));
    const refs = (await h.batch(captures)).tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const computed = refs.slice(0, 3).map((source: string, index: number) => ({ do: 'data', source, as: 'item_' + index,
      pipeline: [{ transform: 'map', expression: { Item: '{{item.Item}}', Reading: '{{item.Reading}}',
        ReadingCount: '{{Number(item.Reading)}}' } }] }));
    const more = unrelated ? [{ do: 'data', source: refs[3], pipeline: [
      { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current' },
      { transform: 'table.rows', columns: ['Edition'] },
    ] }] : [];
    const columns = ['Item', 'Reading', 'ReadingCount'];
    const projection = [
      { transform: 'table.rows', columns, id: 'rows' },
      { transform: 'json_stringify', input: { measurements: '$rows' } },
    ];
    const append = { do: 'data', ...(unrelated ? { source: 'latest' } : {}), as: 'report',
      pipeline: [...[1, 2].map(index => ({ transform: 'table.concat', schema: 'strict',
        other: { data_ref: unrelated ? refs[index] : '$item_' + index } })), ...projection] };
    const steps = [...computed, ...more, append, { do: 'click', selector: '#submit' }];
    const rejected = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(rejected)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: unrelated ? 5 : 4, effects: [] });
    const completed = details?.completed_data!.slice(0, 3).map(result => result.data_ref);
    expect(completed).toHaveLength(3);
    const repair = { do: 'data', source: completed![0], pipeline: [
      ...completed!.slice(1).map(data_ref => ({ transform: 'array.concat', other: { data_ref } })), ...projection,
    ] };
    expect(details?.data_failure?.checked_concat).toMatchObject({ source_steps: [1, 2, 3], row_count: 3, step: repair,
      ...(unrelated ? { incompatible_latest_step: 4 } : {}) });
    const tool = 'recued-core/act-on-web-page';
    const cue = activeBrowserRecovery({ tool_name: tool, tier: 2, status: 'ok', args: { steps },
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(cue).toMatchObject({ state: 'computed_concat_available', next_call: { tool, args: { steps: [repair] } } });
    const [actual] = (await h.batch([repair], { page: '' })).data;
    expect(JSON.parse(actual.value)).toEqual({ measurements: ['#first', '#second', '#third'].map(item => [item, '007', 7]) });
    expect(h.dispatch).toHaveBeenCalledTimes(4);
  });

  it.each(['positional', 'named'])('checks both matching selections when a %s append repeats the latest input', async representation => {
    const columns = ['Item', 'Edition', 'Reading'];
    const h = harness(request => ({ page: PAGE, url, columns, truncated: false,
      rows: [[request.args.selector, 'prior', '004'], [request.args.selector, 'current', '007']] }));
    const capture = await h.batch(['#first', '#second'].map(selector => ({ do: 'table', selector })));
    const refs = capture.tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const selected = refs.map((source: string, index: number) => {
      const id = index === 0 ? 'first_rows' : 'second_rows';
      const projection = representation === 'positional' ? { transform: 'table.rows', columns, id }
        : { transform: 'map', expression: { Item: '{{item.Item}}', Edition: '{{item.Edition}}', Reading: '{{item.Reading}}' }, id };
      return { do: 'data', source, pipeline: [
        { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current' }, projection,
      ] };
    });
    const suffix = [{ transform: 'table.rows', columns, id: 'rows' },
      { transform: 'json_stringify', input: { readings: '$rows' } }];
    const append = { do: 'data', pipeline: [{ transform: 'array.concat', other: { data_ref: '$second_rows' } }, ...suffix] };
    const steps = [...selected, append, { do: 'click', selector: '#submit' }];
    const failure = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(failure)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2], effects: [] });
    const [left, right] = details?.completed_data?.map(row => row.data_ref) ?? [];
    const repair = { do: 'data', source: left, pipeline: [
      { transform: 'table.concat', schema: 'strict', other: { data_ref: right } }, ...suffix,
    ] };
    expect(details?.data_failure).toMatchObject({ source_ref: right,
      checked_concat: { source_steps: [1, 2], row_count: 2, added_fields: [], step: repair } });
    const tool = 'recued-core/act-on-web-page';
    const recovery = activeBrowserRecovery({ tool_name: tool, tier: 2, status: 'ok', args: { steps },
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'computed_concat_available', next_call: { tool, args: { steps: [repair] } } });
    const [prepared] = (await h.batch([repair], { page: '' })).data;
    expect(JSON.parse(prepared.value)).toEqual({ readings: [['#first', 'current', '007'], ['#second', 'current', '007']] });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it.each(['array.concat', 'table.concat'])('continues a stopped %s over complete table captures without repeating navigation', async transform => {
    const pages = [
      [['A', '001'], ['Same', '007']], [['Same', '007'], ['B', '002']],
      [['C', '003'], ['D', '004']], [['E', '005']],
    ];
    let current = 0;
    const h = harness(request => {
      if (request.action === 'click') current++;
      return request.action === 'read_table'
        ? { page: PAGE, url, columns: ['Item', 'Reading'], rows: pages[current], truncated: false }
        : page('<button id="next" ref="e1">Next</button>');
    });
    const names = ['first', 'second', 'third', 'fourth'];
    const captures = names.flatMap((as, i) => [
      ...(i ? [{ do: 'click', selector: '#next' }] : []), { do: 'table', selector: '#grid', as },
    ]);
    const pipeline = names.map(name => ({ transform, other: '$' + name, ...(transform === 'table.concat' ? { schema: 'strict' } : {}) }));
    const steps = [...captures, { do: 'data', pipeline }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)!.details;
    const receipts = details.completed_data!;
    const tool_name = 'recued-core/act-on-web-page';
    const failed = (evidence = details, args: unknown = { page: PAGE, steps }): ChatPriorToolCall => ({
      tool_name, tier: 2, args, status: 'ok', started_at: 0, completed_at: 1,
      result: { recipe_id: 'act-on-web-page', success: false, browser_state: evidence.post_action, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: evidence },
      ] },
    });
    const continuation = (evidence = details, args?: unknown) => checkedBrowserDataContinuation(failed(evidence, args));
    const retry = continuation();
    expect(retry).toEqual({ tool: tool_name, args: { steps: [details.data_failure!.repeated_concat!.step] } });
    expect(current).toBe(3);
    h.dispatch.mockClear();
    const result = await h.batch(retry!.args.steps, { page: '' });
    expect(result.data[0].derived_from).toEqual(receipts.map(row => row.data_ref));
    expect(result.data[0].value).toEqual(pages.flat().map(([Item, Reading]) => ({ Item, Reading })));
    expect(h.dispatch).not.toHaveBeenCalled();

    // The model sees one copy of the page, but both the offer and its
    // completion must still match the original execution receipt.
    const packet = (...calls: ChatPriorToolCall[]) => JSON.parse(composeChatMainTurnPromptParts({
      content: { chat_tail: [], user_message: 'List the items from every page.' },
      available_tools: [], prior_tool_calls: calls, deduplicate_browser_reads: true,
    }).body);
    const before = packet(failed());
    expect(before.prior_tool_calls[0].result.errors[0].details.post_action.view_ref).toBeDefined();
    expect(before.browser_recovery.next_call).toEqual(retry);
    const completed: ChatPriorToolCall = { ...failed(), args: retry!.args, started_at: 2, completed_at: 3,
      result: { recipe_id: 'act-on-web-page', success: true, output: { render: [{ type: 'json', data: result }] } } };
    expect(packet(failed(), completed).browser_recovery).toMatchObject({ state: 'data_repair_completed',
      results: [{ data_ref: result.data[0].data_ref, row_count: 7, source_complete: true }] });
    expect(packet(failed(), { ...completed, args: { steps: [{ do: 'data', source: receipts[0]!.data_ref,
      pipeline: [{ transform: 'count' }] }] } }).browser_recovery).toBeUndefined();

    const progress = details.batch_progress!;
    expect(continuation({ ...details, batch_progress: { ...progress, effects: progress.effects.map(
      (effect, index) => index ? effect : { ...effect, acknowledged: 0 }) } })).toBeUndefined();
    expect(continuation({ ...details, completed_data_truncated: true })).toBeUndefined();
    for (const change of [{ source_complete: false }, { fields: [{ field: 'Other', types: ['string'] }] },
      { row_count: 1, value: [{ Item: 'A', Reading: '001' }] }]) {
      expect(continuation({ ...details, completed_data: [{ ...receipts[0]!, ...change }, ...receipts.slice(1)] })).toBeUndefined();
    }
    for (const last of [{ do: 'data', pipeline: [...pipeline].reverse() }, { do: 'data', pipeline, source: 'latest' },
      { do: 'data', pipeline: [...pipeline, { transform: 'count' }] }, { do: 'click', selector: '#submit' }]) {
      expect(continuation(details, { steps: [...captures, last] })).toBeUndefined();
    }
  });

  it('offers the missing first table before an ordered append without choosing a subset or replaying the page', async () => {
    let current = 0;
    const h = harness(request => {
      if (request.action === 'click') current++;
      return request.action === 'read_table'
        ? { page: PAGE, url, columns: ['Item'], rows: [[String(current)]], truncated: false }
        : page('<button id="next" ref="e1">Next</button>');
    });
    const names = ['first', 'middle', 'last'];
    const captures = names.flatMap((as, i) => [
      ...(i ? [{ do: 'click', selector: '#next' }] : []), { do: 'table', selector: '#grid', as },
    ]);
    const pipeline = names.slice(1).map(name => ({ transform: 'array.concat', other: '$' + name, id: name + '_rows' }));
    const steps = [...captures, { do: 'data', pipeline: [...pipeline, { transform: 'sort', field: 'Item', id: 'sorted' }],
      return: ['sorted'] }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)!.details;
    const tool_name = 'recued-core/act-on-web-page';
    const call: ChatPriorToolCall = { tool_name, tier: 2, args: { page: PAGE, steps }, status: 'ok', started_at: 0, completed_at: 1,
      result: { recipe_id: 'act-on-web-page', success: false, browser_state: details.post_action, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details },
      ] } };
    expect(checkedBrowserDataContinuation(call)).toBeUndefined();
    const packet = JSON.parse(composeChatMainTurnPromptParts({
      content: { chat_tail: [], user_message: 'List the items from each page.' },
      available_tools: [], prior_tool_calls: [call], deduplicate_browser_reads: true,
    }).body);
    const offer = packet.browser_recovery;
    const refs = details.completed_data!.map(r => r.data_ref);
    expect(offer).toMatchObject({ state: 'implicit_append_source_repeated', row_count: 3,
      next_call: { tool: tool_name, args: { steps: [{ do: 'data', source: refs[0] }] } } });
    h.dispatch.mockClear();
    const all = await h.batch(offer.next_call.args.steps, { page: '' });
    expect(all.data[0].value).toEqual([{ Item: '0' }, { Item: '1' }, { Item: '2' }]);
    const subset = await h.batch([details.data_failure!.repeated_concat!.step], { page: '' });
    expect(subset.data[0].value).toEqual([{ Item: '1' }, { Item: '2' }]);
    expect(h.dispatch).not.toHaveBeenCalled();
    const other = { ...call, args: { page: PAGE, steps: [{ ...captures[0], selector: '#different' }, ...steps.slice(1)] } };
    expect(activeBrowserRecovery(other)).toMatchObject({ row_count: 2, next_call: { args: { steps: [{ source: refs[1] }] } } });
  });

  it('requires an explicit source when distinct table captures share a dataset and latest would add another copy', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Item'], rows: [['Same']], truncated: false }));
    const tables = [{ do: 'table', as: 'left' }, { do: 'table', as: 'right' }];
    const append = (other: string) => ({ transform: 'array.concat', other });
    const ambiguous = { do: 'data', pipeline: [append('$left'), append('$right')] };
    const error = await h.batch([...tables, ambiguous]).catch(caught => caught);
    const details = readBrowserFailure(error)!.details;
    expect(details.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2] });
    const refs = details.completed_data!.map(row => row.data_ref);
    expect(refs).toEqual([expect.any(String), refs[0]]);
    expect(details.data_failure?.repeated_concat).toBeUndefined();
    h.dispatch.mockClear();
    const explicit = await h.batch([{ do: 'data', source: refs[0],
      pipeline: [{ transform: 'array.concat', other: { data_ref: refs[1] } }] }], { page: '' });
    expect(explicit.data[0].value).toEqual([{ Item: 'Same' }, { Item: 'Same' }]);
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it.each(['array.concat', 'table.concat'])('offers the listed operands when %s also picks one as its implicit source', async transform => {
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, columns: ['Item', 'Reading'], rows: [[request.args.selector, '007']], truncated: false }
      : page('<button id="submit" ref="e1">Submit</button>'));
    const reads = (await h.batch(['#first', '#second', '#third'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const refs = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref) as string[];
    const existing = { do: 'data', source: refs[2], as: 'latest_rows', pipeline: [
      { transform: 'filter', field: 'Reading', operator: 'equal', value: '007' },
    ] };
    const operation = (data_ref: string) => ({ transform, other: { data_ref },
      ...(transform === 'table.concat' ? { schema: 'strict' } : {}) });
    const append = { do: 'data', pipeline: [operation(refs[0]!), operation(refs[1]!), operation('data:$latest_rows')] };
    const steps = [existing, append, { do: 'click', selector: '#submit' }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    const latest = details?.completed_data?.find(item => item.step === 1)?.data_ref;
    const step = { do: 'data', source: refs[0], pipeline: [operation(refs[1]!), operation(latest!)] };
    expect(details?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    expect(details?.data_failure).toMatchObject({
      source_ref: latest, repeated_concat: { operand: 3, row_count: 3, step },
    });
    const tool = 'recued-core/act-on-web-page';
    const recovery = activeBrowserRecovery({ tool_name: tool, tier: 2, args: { steps }, status: 'ok',
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'implicit_append_source_repeated', failed_step: 2,
      next_call: { tool, args: { steps: [step] } } });
    const actual = (await h.batch([step], { page: '' })).data[0];
    expect(actual.value).toEqual(['#first', '#second', '#third'].map(Item => ({ Item, Reading: '007' })));
    expect(actual.derived_from).toEqual([refs[0], refs[1], latest]);
    const intentional = await h.batch([existing, { ...append, source: 'latest' }], { page: '' });
    expect(intentional.data[1].value.map((row: { Item: string }) => row.Item))
      .toEqual(['#third', '#first', '#second', '#third']);
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'click')).toBe(true);
  });

  it('converts retained currency rows from their declared basis in either direction', async () => {
    const h = harness(request => request.action === 'read_table' && request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Code', 'USD per unit', 'Edition'], truncated: false,
        rows: [['EUR', '1.0100', 'old'], ['EUR', '1.0830', 'current'], ['JPY', '0.0068', 'current']] }
      : { page: PAGE, url, columns: ['Currency', 'Amount'], truncated: false,
        rows: [['USD', '-12.345'], ['EUR', '1234.56'], ['JPY', '1234567']] });
    const reads = (await h.batch(['#quotes', '#rates'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [quotes, rates] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const filter = { transform: 'filter', array: { data_ref: rates }, id: 'selected_rates',
      field: 'Edition', operator: 'equal', value: 'current' };
    const basis = { rate_field: 'USD per unit', per_currency_field: 'Code', quote_currency: 'USD' };
    const convert = { transform: 'currency_convert', array: '$input', rates: '$selected_rates', rate_basis: basis, amount_field: 'Amount',
      currency_field: 'Currency', target_currency: 'USD', minor_digits: 2, output_field: 'Minor units' };
    const run = async (target_currency: string) => (await h.batch([{
      do: 'data', source: quotes, pipeline: [filter, { ...convert, target_currency }],
    }], { page: '' })).data[0];
    const usd = await run('USD');
    expect(usd.value).toEqual([
      { Currency: 'USD', Amount: '-12.345', 'Minor units': -1235 },
      { Currency: 'EUR', Amount: '1234.56', 'Minor units': 133703 },
      { Currency: 'JPY', Amount: '1234567', 'Minor units': 839506 },
    ]);
    expect(usd.derived_from).toEqual([quotes, rates]);
    const eur = await run('EUR');
    expect(eur.value.map((row: Record<string, unknown>) => row['Minor units'])).toEqual([-1140, 123456, 775167]);
    await expect(h.batch([{ do: 'data', source: quotes, pipeline: [{ ...convert, rates: { data_ref: rates } }] },
      { do: 'click', selector: '#submit' }])).rejects.toThrow('more than one rate for EUR');
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'click')).toBe(true);
  });

  it('checks the batch’s later rate selection and uses a witnessed normalized amount without running the fill', async () => {
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Currency', 'USD per unit', 'Edition'], truncated: false,
        rows: [['EUR', '1.0100', 'old'], ['EUR', '1.0830', 'current']] }
      : { page: PAGE, url, columns: ['Currency', 'Displayed price'], truncated: false, rows: [['EUR', '1 234,56 €']] });
    const capture = (await h.batch(['#amount', '#rates'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, rates] = capture.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const normalize = { transform: 'map', apply: 'to_number', field: 'Displayed price', output_field: 'Amount',
      format: { style: 'currency', unit: '€', decimal: ',', group: ' ' } };
    const convert = { transform: 'currency_convert', array: '$input', rates: [{ data_ref: rates }], amount_field: 'Amount',
      rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
      currency_field: 'Currency', target_currency: 'USD', minor_digits: 2, output_field: 'Minor units' };
    const conversion = { do: 'data', source: amounts, pipeline: [normalize, convert, {
      transform: 'map', expression: { Currency: '{{item.Currency}}', 'Minor units': '{{item["Minor units"]}}' },
    }] };
    const filter = { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current' };
    const selection = { do: 'data', source: rates, pipeline: [filter, {
      transform: 'map', expression: { Edition: '{{item.Edition}}', Currency: '{{item.Currency}}', 'USD per unit': '{{item["USD per unit"]}}' },
    }] };
    const submit = { do: 'click', selector: '#submit' };
    const refused = async (steps: unknown[]) => {
      const error = await h.batch(steps).catch(reason => reason);
      expect(error.message).toContain('more than one rate for EUR');
      const details = readBrowserFailure(error)?.details;
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
      const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args: { page: PAGE, steps },
        result, started_at: 1, completed_at: 2 };
      return { details, continuation: checkedBrowserDataContinuation(call) };
    };
    const { details, continuation } = await refused([conversion, selection, submit]);
    expect(details).toMatchObject({ batch_progress: { failed_step: 1, effects: [] }, data_failure: {
      operation: 2, rate_selection: { selection_step: 2, rate_source: rates, normalized_amount: true },
    } });
    const repaired = continuation?.args.steps;
    expect(repaired).toHaveLength(1);
    expect((await h.batch(repaired!, { page: '' })).data[0]).toMatchObject({ source_complete: true,
      value: [{ Currency: 'EUR', 'Minor units': 133703 }] });
    const firstData = await refused([conversion, selection]);
    expect(firstData.details?.batch_progress).toMatchObject({ failed_step: 1, completed_steps: [], effects: [] });
    expect(firstData.continuation).toEqual(continuation);
    const conflict = { ...selection, pipeline: [{ ...filter, value: 'old' }] };
    const projected = { ...selection, pipeline: [filter, { transform: 'map', expression: { Currency: '{{item.Currency}}' } }] };
    for (const steps of [[conversion, selection, conflict], [conversion, submit, selection], [conversion, projected]]) {
      expect((await refused(steps)).continuation).toBeUndefined();
    }
    expect(h.dispatch.mock.calls.every(([request]) => request.action === 'read_table')).toBe(true);
  });

  it('uses the unique completed selection of the rejected rate snapshot in a data-only batch', async () => {
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Currency', 'USD per unit', 'Edition'], truncated: false,
        rows: [['EUR', '1.0100', 'old'], ['EUR', '1.0830', 'current']] }
      : { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false, rows: [['EUR', '1 234,56 €']] });
    const reads = (await h.batch(['#amount', '#rates'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, rates] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const filter = { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current' };
    const selection = { do: 'data', source: rates, pipeline: [filter,
      { transform: 'table.rows', columns: ['Edition', 'USD per unit', 'Currency'], id: 'dated' }] };
    const conversion = { do: 'data', source: amounts, pipeline: [
      { transform: 'table.rows', columns: ['Price', 'Currency'], id: 'amount' },
      { transform: 'currency_convert', array: '$amount', rates: [{ data_ref: rates }],
        rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
        amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
        minor_digits: 2, format: { style: 'observed' }, id: 'converted' },
      { transform: 'table.rows', columns: ['Currency', 'Cents'], id: 'report' },
    ] };
    const report = { do: 'data', source: '$report', pipeline: [{ transform: 'json_stringify' }] };
    const [selected, converted, serialized] = (await h.batch([selection, conversion, report], { page: '' })).data;
    expect(converted).toMatchObject({
      source_complete: true, positional_columns: ['Currency', 'Cents'], value: [['EUR', 133703]],
      derived_from: [amounts, selected.data_ref],
      rate_selection: { operation: 2, selection_step: 1, rate_source: rates, selected_rate_ref: selected.data_ref },
    });
    expect(JSON.parse(serialized.value)).toEqual([['EUR', 133703]]);

    const submit = { do: 'click', selector: '#submit' };
    const acts = [selection, conversion, submit];
    const stopped = await h.batch(acts).catch(error => readBrowserFailure(error)?.details);
    expect(stopped?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    const selectedRate = stopped?.completed_data?.[0]?.data_ref;
    const retry = stopped?.data_failure?.repair_step;
    expect(retry?.pipeline?.[1]?.rates).toEqual({ data_ref: selectedRate });
    expect(stopped?.data_failure?.rate_selection).toEqual({ selection_step: 1, rate_source: rates, selected_rate_ref: selectedRate });
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args: { page: PAGE, steps: acts },
      result: projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: stopped },
      ] }), started_at: 1, completed_at: 2 };
    expect(activeBrowserRecovery(call)).toMatchObject({ state: 'currency_rate_selection_available', next_call: { args: { steps: [retry] } } });
    expect(checkedBrowserDataContinuation(call)).toEqual({ tool: call.tool_name, args: { steps: [retry] } });

    const conflict = { ...selection, pipeline: [{ ...filter, value: 'old' }] };
    const withoutProof = { ...selection, pipeline: [{ transform: 'slice', start: 1 }] };
    for (const steps of [[selection, conflict, conversion], [selection, conversion, conflict], [withoutProof, conversion]]) {
      const error = await h.batch(steps, { page: '' }).catch(reason => reason);
      expect(error.message).toContain('more than one rate for EUR');
      expect(readBrowserFailure(error)?.details.data_failure?.rate_selection).toBeUndefined();
    }
    expect(h.dispatch.mock.calls.every(([request]) => request.action === 'read_table')).toBe(true);
  });

  it('converts observed currency text without passing its decimal digits through a Number', async () => {
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Currency', 'USD per unit'], rows: [['EUR', '1.0830'], ['JPY', '0.0068']], truncated: false }
      : { page: PAGE, url, columns: ['Currency', 'Price'],
        rows: [['USD', 'USD 1.004999999999999999'], ['EUR', '1 234,56 €'], ['JPY', '￥1,234,567']], truncated: false });
    const captures = (await h.batch(['#amounts', '#rates'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [source, rates] = captures.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const result = await h.batch([{ do: 'data', source, pipeline: [{
      transform: 'currency_convert', rates: { data_ref: rates },
      rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
      amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
      minor_digits: 2, format: { style: 'observed' },
    }] }], { page: '' });
    expect(result.data[0].value).toEqual([
      { Currency: 'USD', Price: 'USD 1.004999999999999999', Cents: 100 },
      { Currency: 'EUR', Price: '1 234,56 €', Cents: 133703 },
      { Currency: 'JPY', Price: '￥1,234,567', Cents: 839506 },
    ]);
    expect(result.data[0].derived_from).toEqual([source, rates]);
  });

  it('converts independently ordered retained tables and keeps the amount positions for another call', async () => {
    const h = harness(request => request.args.selector === '#rates'
      ? { page: PAGE, url, columns: ['Code', 'Rate'], rows: [['EUR', '1.0830'], ['JPY', '0.0068']], truncated: false }
      : { page: PAGE, url, columns: ['Currency', 'Price'],
        rows: [['EUR', '1 234,56 €'], ['JPY', '￥1,234,567']], truncated: false });
    const reads = (await h.batch(['#amounts', '#rates'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, rates] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const order = (source: string, as: string, columns: string[]) =>
      ({ do: 'data', source, as, pipeline: [{ transform: 'table.rows', columns }] });
    const convert = { transform: 'currency_convert', rates: '$ordered_rates',
      rate_basis: { rate_field: 'Rate', per_currency_field: 'Code', quote_currency: 'USD' },
      amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
      minor_digits: 2, format: { style: 'observed' } };
    const first = await h.batch([
      order(amounts, 'ordered_amounts', ['Price', 'Currency']),
      order(rates, 'ordered_rates', ['Rate', 'Code']),
      { do: 'data', source: '$ordered_amounts', pipeline: [convert] },
    ], { page: '' });
    const [ordered, orderedRates, converted] = first.data;
    expect(converted.positional_columns).toEqual(['Price', 'Currency', 'Cents']);
    expect(converted.value).toEqual([['1 234,56 €', 'EUR', 133703], ['￥1,234,567', 'JPY', 839506]]);
    expect(ordered.value).toEqual([['1 234,56 €', 'EUR'], ['￥1,234,567', 'JPY']]);

    const reuse = { ...convert, rates: { data_ref: orderedRates.data_ref } };
    const projected = await h.batch([{ do: 'data', source: converted.data_ref,
      pipeline: [reuse, { transform: 'table.rows', columns: ['Cents', 'Currency'] }] }], { page: '' });
    expect(projected.data[0].value).toEqual([[133703, 'EUR'], [839506, 'JPY']]);
    await expect(h.batch([{ do: 'data', source: ordered.data_ref,
      pipeline: [{ ...reuse, array: ordered.value }] }], { page: '' })).rejects.toThrow('exact named column "Currency"');
  });

  it('converts using separate rate references and checks currency uniqueness across them', async () => {
    const h = harness(request => {
      const selector = request.args.selector;
      if (selector === '#eur' || selector === '#jpy') return { page: PAGE, url, columns: ['Code', 'Rate'], truncated: false,
        rows: [selector === '#eur' ? ['EUR', '1.0830'] : ['JPY', '0.0068']] };
      return { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false,
        rows: [['EUR', '1 234,56 €'], ['JPY', '￥1,234,567']] };
    });
    const reads = (await h.batch(['#amounts', '#eur', '#jpy'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, eur, jpy] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const order = (source: string, as: string, columns: string[]) =>
      ({ do: 'data', source, as, pipeline: [{ transform: 'table.rows', columns }] });
    const [yen] = (await h.batch([order(jpy, 'jpy_rate', ['Code', 'Rate'])], { page: '' })).data;
    const convert = { transform: 'currency_convert', rates: ['$eur_rate', { data_ref: yen.data_ref }],
      rate_basis: { rate_field: 'Rate', per_currency_field: 'Code', quote_currency: 'USD' },
      amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
      minor_digits: 2, format: { style: 'observed' } };
    const result = await h.batch([
      order(eur, 'eur_rate', ['Rate', 'Code']),
      order(amounts, 'ordered_amounts', ['Price', 'Currency']),
      { do: 'data', source: '$ordered_amounts', pipeline: [convert] },
    ], { page: '' });
    expect(result.data[2].positional_columns).toEqual(['Price', 'Currency', 'Cents']);
    expect(result.data[2].value).toEqual([['1 234,56 €', 'EUR', 133703], ['￥1,234,567', 'JPY', 839506]]);

    const first = { data_ref: result.data[0].data_ref };
    await expect(h.batch([{ do: 'data', source: amounts,
      pipeline: [{ ...convert, rates: [first, { data_ref: eur }] }] }], { page: '' })).rejects.toThrow('more than one rate for EUR');
    await expect(h.batch([{ do: 'data', source: amounts,
      pipeline: [{ ...convert, rates: [[['EUR', '1.0830']], [['JPY', '0.0068']]] }] }], { page: '' })).rejects.toThrow('exact named column "Code"');
  });

  it('applies each authored currency rate filter and checks an amount input that bypassed normalization', async () => {
    const h = harness(request => {
      const selector = request.args.selector;
      if (selector === '#eur' || selector === '#jpy') return { page: PAGE, url,
        columns: ['Currency', 'USD per unit', 'Edition'], truncated: false,
        rows: selector === '#eur' ? [['EUR', '1.01', 'old'], ['EUR', '1.08', '$current']]
          : [['JPY', '0.006', 'old'], ['JPY', '0.0067', '$current']] };
      return { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false,
        rows: selector === '#base' ? [['USD', '$5.00']] : [['EUR', '5,00 €'], ['JPY', '￥500']] };
    });
    const reads = (await h.batch(['#base', '#other', '#eur', '#jpy'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [base, other, eur, jpy] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const select = (data_ref: string, value = '$current', field = 'Edition') =>
      ({ data_ref, where: [{ field, operator: 'equal', value }] });
    const convert = { transform: 'currency_convert', rates: [select(eur), select(jpy)],
      rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
      amount_field: 'Amount', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents', minor_digits: 2 };
    const prefix = [{ transform: 'table.concat', other: { data_ref: other }, schema: 'strict' },
      { transform: 'map', apply: 'to_number', field: 'Price', output_field: 'Amount', format: { style: 'observed' } }];
    const step = { do: 'data', source: base, as: 'converted_report', pipeline: [...prefix, convert,
      { transform: 'table.rows', columns: ['Currency', 'Amount', 'Cents'] }] };
    const [success] = (await h.batch([step], { page: '' })).data;
    expect(success.value).toEqual([['USD', 5, 500], ['EUR', 5, 540], ['JPY', 500, 335]]);
    expect(success.derived_from).toEqual([base, other, eur, jpy]);

    const bypass = { ...step, pipeline: [...prefix, { ...convert, array: '$input' }, step.pipeline.at(-1)] };
    const error = await h.batch([bypass], { page: '' }).catch(reason => reason);
    expect(error.message).toContain('exact named column "Amount"');
    const repaired = readBrowserFailure(error)?.details.data_failure?.repair_step;
    expect(repaired).toBeDefined();
    expect((await h.batch([repaired], { page: '' })).data[0].value).toEqual(success.value);

    const positional = { do: 'data', source: eur, as: 'positioned', pipeline: [{ transform: 'table.rows',
      columns: ['Edition', 'USD per unit', 'Currency'] }] };
    const computed = (rates: unknown) => ({ ...step, pipeline: [...prefix, { ...convert, rates }, step.pipeline.at(-1)] });
    const result = await h.batch([positional, computed([select('$positioned'), select(jpy)])], { page: '' });
    expect(result.data[1].value).toEqual(success.value);
    await expect(h.batch([computed([select(eur), select(eur), select(jpy)])], { page: '' })).rejects.toThrow('more than one rate for EUR');
    await expect(h.batch([computed([select(eur, 'missing'), select(jpy)])], { page: '' })).rejects.toThrow('needs a retained rate for EUR');
    await expect(h.batch([computed([select(eur, '$current', 'Absent'), select(jpy)])], { page: '' })).rejects.toThrow('exact named column "Absent"');
    const before = h.dispatch.mock.calls.length;
    await expect(h.batch([{ do: 'click', selector: '#save' }, computed([{ data_ref: eur, where: [] }, select(jpy)])]))
      .rejects.toThrow('currency_convert.rates');
    expect(h.dispatch).toHaveBeenCalledTimes(before);
  });

  it('uses proven named array returns inside a list of currency rate references', async () => {
    const h = harness(request => {
      const selector = request.args.selector;
      if (selector === '#eur' || selector === '#jpy') return {
        page: PAGE, url, columns: ['Code', 'Rate', 'Edition'], truncated: false,
        rows: selector === '#eur' ? [['EUR', '1.0100', 'old'], ['EUR', '1.0830', 'current']]
          : [['JPY', '0.0068', 'current']],
      };
      return { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false,
        rows: [['EUR', '1 234,56 €'], ['JPY', '￥1,234,567']] };
    });
    const reads = (await h.batch(['#amounts', '#eur', '#jpy'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, eur, jpy] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const filter = { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current', id: 'current' };
    const [euro, yen, ambiguous] = (await h.batch([
      { do: 'data', source: eur, pipeline: [filter], return: ['current'] },
      { do: 'data', source: jpy, pipeline: [filter,
        { transform: 'table.rows', columns: ['Rate', 'Code'], id: 'ordered' }], return: ['ordered'] },
      { do: 'data', source: eur, pipeline: [filter, { ...filter, array: '$input', value: 'old', id: 'old' }],
        return: ['current', 'old'] },
    ], { page: '' })).data;
    const rate = (entry: { data_ref: string }) => ({ data_ref: entry.data_ref });
    const convert = (rates: { data_ref: string }[]) => h.batch([{ do: 'data', source: amounts, pipeline: [{
      transform: 'currency_convert', rates, rate_basis: { rate_field: 'Rate', per_currency_field: 'Code', quote_currency: 'USD' },
      amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
      minor_digits: 2, format: { style: 'observed' },
    }] }], { page: '' });
    const [result] = (await convert([rate(euro), rate(yen)])).data;
    expect(result.value).toEqual([
      { Currency: 'EUR', Price: '1 234,56 €', Cents: 133703 },
      { Currency: 'JPY', Price: '￥1,234,567', Cents: 839506 },
    ]);
    expect(result.derived_from).toEqual([amounts, euro.data_ref, yen.data_ref]);
    await expect(convert([rate(euro), rate(euro)])).rejects.toThrow('more than one rate for EUR');
    await expect(convert([rate(ambiguous), rate(yen)])).rejects.toThrow('exact named column "Code"');
  });

  it('offers a standalone currency retry using a unique rate from the same witnessed selection', async () => {
    const h = harness(request => {
      const selector = request.args.selector;
      if (selector === '#eur' || selector === '#jpy') return { page: PAGE, url,
        columns: ['Currency', 'USD per unit', 'Edition'], truncated: false,
        rows: selector === '#eur' ? [['EUR', '1.0830', 'current']]
          : [['JPY', '0.0068', 'current'], ['JPY', '0.0050', 'prior']] };
      return { page: PAGE, url, columns: ['Currency', 'Price'], truncated: false, rows: [['JPY', '￥1,234,567']] };
    });
    const reads = (await h.batch(['#amounts', '#eur', '#jpy'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [amounts, eur, jpy] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const selection = (source: string, name: string, value: string) => ({ do: 'data', source, as: name, pipeline: [
      { transform: 'filter', field: 'Edition', operator: 'equal', value },
      { transform: 'table.rows', columns: ['Currency', 'USD per unit', 'Edition'] },
    ] });
    const convert = { transform: 'currency_convert', array: '$quote_rows', rates: '$eur_rate',
      rate_basis: { rate_field: 'USD per unit', per_currency_field: 'Currency', quote_currency: 'USD' },
      amount_field: 'Price', currency_field: 'Currency', target_currency: 'USD', output_field: 'Cents',
      minor_digits: 2, format: { style: 'observed' } };
    const run = (edition: string) => h.batch([
      { do: 'data', source: amounts, as: 'quote_rows', pipeline: [{ transform: 'table.rows', columns: ['Currency', 'Price'] }] },
      selection(eur, 'eur_rate', 'current'), selection(jpy, 'jpy_rate', edition),
      { do: 'data', source: 'latest', pipeline: [convert, { transform: 'table.rows', columns: ['Cents'] }] },
    ], { page: '' }).catch(error => readBrowserFailure(error)?.details);
    const recovered = await run('current');
    if (!recovered?.data_failure?.repair_step || !recovered.completed_data) throw new Error('The currency retry was unavailable');
    expect(recovered.batch_progress).toMatchObject({ failed_step: 4, completed_steps: [1, 2, 3], effects: [] });
    const [quotes, first, second] = recovered.completed_data;
    const step = recovered.data_failure.repair_step;
    expect(step).toEqual({ do: 'data', source: quotes.data_ref, pipeline: [{
      ...convert, array: undefined, rates: [{ data_ref: first.data_ref }, { data_ref: second.data_ref }],
    }] });
    const result = (await h.batch([step], { page: '' })).data[0];
    expect(result.value).toEqual([['JPY', '￥1,234,567', 839506]]);
    expect(result.currency_output).toEqual({ field: 'Cents', currency: 'USD', minor_digits: 2, value_type: 'integer_minor_units' });
    expect((await run('prior'))?.data_failure?.repair_step).toBeUndefined();
  });

  it('identifies the earlier missing fields when latest repeats a computed positional append input', async () => {
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, columns: ['Item', 'Reading'], rows: [[request.args.selector, '007']], truncated: false }
      : page('<button id="submit" ref="e1">Submit</button>'));
    const reads = (await h.batch(['#first', '#second', '#third'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const refs = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const complete = (index: number, as: string) => ({ do: 'data', source: refs[index], as,
      pipeline: [{ transform: 'map', field: 'Reading', apply: 'to_number', output_field: 'Calculated' }] });
    const prior = [{ do: 'data', source: refs[0], as: 'first', pipeline: [] }, complete(1, 'second'), complete(2, 'third')];
    const append = { do: 'data', source: 'latest', pipeline: [
      { transform: 'table.concat', other: '$second', schema: 'strict' },
      { transform: 'table.concat', other: '$third', schema: 'strict' },
      { transform: 'table.rows', columns: ['Item', 'Reading', 'Calculated'] },
    ] };
    const steps = [...prior, append, { do: 'click', selector: '#submit' }];
    const failure = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(failure)?.details;
    const kept = details?.completed_data ?? [];
    const expected = { source_step: 1, data_ref: refs[0], fields: ['Calculated'], repeated_operand: 2,
      append_sources: kept.slice(1).map(row => row.data_ref) };
    expect(details?.data_failure?.concat_input_missing).toEqual(expected);
    expect(details?.batch_progress).toMatchObject({ failed_step: 4, completed_steps: [1, 2, 3], effects: [] });
    const tool = 'recued-core/act-on-web-page';
    const recovery = activeBrowserRecovery({ tool_name: tool, tier: 2, args: { steps }, status: 'ok',
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'append_input_needs_fields', ...expected, failed_step: 4 });

    const all = [complete(0, 'first'), ...prior.slice(1)];
    const readyFailure = await h.batch([...all, append], { page: '' }).catch(caught => caught);
    const retry = readBrowserFailure(readyFailure)?.details.data_failure?.checked_concat;
    expect(retry).toMatchObject({ source_steps: [1, 2, 3], row_count: 3 });
    const recovered = await h.batch([retry!.step], { page: '' });
    expect(recovered.data[0].value).toEqual(['#first', '#second', '#third'].map(Item => ({ Item, Reading: '007', Calculated: 7 })));
    const deliberate = await h.batch([...all, { ...append, source: '$third' }], { page: '' });
    expect(deliberate.data[3].value.map((row: unknown[]) => row[0])).toEqual(['#third', '#second', '#third']);
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'click')).toBe(true);
  });

  it('offers the distinct retained rows when a projected union appends its latest input twice', async () => {
    const columns = ['Item', 'Edition', 'Reading'];
    const h = harness(request => request.action === 'read_table' ? {
      page: PAGE, url, columns, truncated: false,
      rows: [[request.args.selector, 'prior', '004'], [request.args.selector, 'current', '007']],
    } : page('<button id="submit" ref="e1">Submit</button>'));
    const reads = (await h.batch(['#first', '#second', '#separate'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [first, second, separate] = reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const select = (source: string, id: string, value = 'current') => ({ do: 'data', source, pipeline: [
      { transform: 'filter', field: 'Edition', operator: 'equal', value },
      { transform: 'table.rows', columns, id },
    ] });
    const left = select(first, 'left_rows'), right = select(second, 'right_rows');
    const append = { do: 'data', source: 'latest', pipeline: [
      { transform: 'table.concat', other: '$right_rows', schema: 'union', id: 'combined' },
      { transform: 'table.rows', columns, id: 'rows' },
      { transform: 'json_stringify', input: { rows: '$rows' } },
    ] };
    const steps = [left, right, append, { do: 'click', selector: '#submit' }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 3, completed_steps: [1, 2], effects: [] });
    const [leftRef, rightRef] = details?.completed_data?.map(row => row.data_ref) ?? [];
    const repair = { do: 'data', source: leftRef, pipeline: [
      { transform: 'table.concat', schema: 'strict', other: { data_ref: rightRef } },
      { transform: 'table.rows', columns },
    ] };
    expect(details?.data_failure?.repeated_concat).toEqual({ operand: 2, row_count: 2, step: repair });
    const tool = 'recued-core/act-on-web-page';
    const recovery = activeBrowserRecovery({ tool_name: tool, tier: 2, args: { steps }, status: 'ok',
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'implicit_append_source_repeated', next_call: { tool, args: { steps: [repair] } } });
    const checked = (await h.batch([repair], { page: '' })).data[0];
    expect(checked.positional_columns).toEqual(columns);
    expect(checked.value).toEqual([['#first', 'current', '007'], ['#second', 'current', '007']]);
    expect(checked.derived_from).toEqual([leftRef, rightRef]);
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'click')).toBe(true);

    const explicit = await h.batch([left, right, { ...append, source: '$right_rows' }], { page: '' });
    const different = await h.batch([select(first, 'left_rows', 'prior'), right, append], { page: '' });
    const ambiguous = await h.batch([select(separate, 'other_rows'), left, right, append], { page: '' });
    for (const result of [explicit, different, ambiguous]) {
      expect(JSON.parse(result.data.at(-1).value).rows).toEqual([['#second', 'current', '007'], ['#second', 'current', '007']]);
    }
  });

  it('checks a repeated latest selection without dropping append filters or merging independent equal rows', async () => {
    const h = harness(request => request.action === 'read_table' ? {
      page: PAGE, url, columns: ['Item', 'Phase'],
      rows: request.args.selector === '#first' ? [['First', 'current']]
        : [['Second', request.args.selector === '#separate' ? 'archived' : 'old'], ['Second', 'current']],
      truncated: false,
    } : page('<button id="submit" ref="e1">Submit</button>'));
    const captures = (await h.batch(['#first', '#second', '#separate'].map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const [left, right, separate] = captures.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    expect(separate).not.toBe(right);
    const filter = { transform: 'filter', field: 'Phase', operator: 'equal', value: 'current', id: 'current_rows' };
    const subset = (source: string) => ({ do: 'data', source, as: 'selection', pipeline: [
      filter, { transform: 'slice', start: 0, end: 1 },
    ] });
    const append = (data_ref: string, id: string) => ({ transform: 'table.concat', other: { data_ref }, schema: 'strict', id });
    const combined = { do: 'data', source: 'latest', as: 'combined', pipeline: [
      append(left, 'first_append'), append(right, 'both_inputs'), filter,
    ] };
    const steps = [subset(right), combined, { do: 'click', selector: '#submit' }];
    const error = await h.batch(steps).catch(caught => caught);
    const details = readBrowserFailure(error)?.details;
    const repair = { ...combined, source: left, pipeline: combined.pipeline.slice(1) };
    expect(details?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    expect(details?.data_failure?.repeated_concat).toEqual({ operand: 2, covered_by: right, row_count: 2, step: repair });
    const tool = 'recued-core/act-on-web-page';
    const recovery = activeBrowserRecovery({ tool_name: tool, tier: 2, args: { steps }, status: 'ok',
      started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'implicit_append_source_repeated', next_call: { tool, args: { steps: [repair] } } });
    const repeated = [{ Item: 'Second', Phase: 'current' }, { Item: 'First', Phase: 'current' }, { Item: 'Second', Phase: 'current' }];
    const corrected = await h.batch([repair], { page: '' });
    expect(corrected.data[0].value).toEqual(repeated.slice(1));
    const independent = await h.batch([subset(separate), combined], { page: '' });
    expect(independent.data[1].value).toEqual(repeated);
    const explicit = await h.batch([subset(right), { ...combined, source: '$selection' }], { page: '' });
    expect(explicit.data[1].value).toEqual(repeated);
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'click')).toBe(true);
  });

  it('recovers a named append when an unrelated later result became its implicit source', async () => {
    const h = harness(request => {
      const selector = String(request.args.selector);
      return selector === '#support' ? { page: PAGE, url, columns: ['Publisher', 'Edition'],
        rows: [['Independent source', 'Current']], truncated: false }
        : { page: PAGE, url, columns: ['Item', 'Reading'], rows: [[selector, '007']], truncated: false };
    });
    const captures = (await h.batch(['#first', '#second', '#third', '#support', '#ambiguous']
      .map(selector => ({ do: 'table', selector })))).tabs[0].reads;
    const compute = (position: number, as: string) => ({ do: 'data', source: captures[position].table.data_ref, as,
      pipeline: [{ transform: 'map', expression: { Item: '{{item.Item}}', Reading: '{{item.Reading}}',
        ReadingCount: '{{Number(item.Reading)}}' } }] });
    const rows = ['first', 'second', 'third'].map((name, position) => compute(position, name));
    const support = { do: 'data', source: captures[3].table.data_ref,
      pipeline: [{ transform: 'filter', field: 'Edition', operator: 'equal', value: 'Current' }] };
    const append = { do: 'data', pipeline: ['second', 'third'].map(name =>
      ({ transform: 'table.concat', other: { data_ref: '$' + name }, schema: 'strict' })) };
    const run = (steps: unknown[]) => h.batch([...steps, { do: 'click', selector: '#submit' }]).catch(error => error);
    const steps = [...rows, support, append];
    const details = readBrowserFailure(await run(steps))?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 5, completed_steps: [1, 2, 3, 4], effects: [] });
    const refs = details?.completed_data?.map(item => item.data_ref);
    expect(refs).toHaveLength(4);
    const step = { do: 'data', source: refs![0], pipeline: refs!.slice(1, 3).map(data_ref =>
      ({ transform: 'array.concat', other: { data_ref } })) };
    expect(details?.data_failure).toMatchObject({ source_ref: refs![3], checked_concat: {
      source_steps: [1, 2, 3], incompatible_latest_step: 4, added_fields: ['ReadingCount'], row_count: 3, step,
    } });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      args: { steps }, started_at: 1, completed_at: 2, status: 'ok', result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'computed_concat_available', incompatible_latest_step: 4,
      next_call: { args: { steps: [step] } } });
    expect((await h.batch([step], { page: '' })).data[0].value).toEqual(['#first', '#second', '#third']
      .map(Item => ({ Item, Reading: '007', ReadingCount: 7 })));

    for (const refused of [
      [compute(4, 'alternative'), ...steps],
      [...rows, support, { ...append, source: 'latest' }],
    ]) {
      const failure = readBrowserFailure(await run(refused))?.details.data_failure;
      expect(failure?.transform).toBe('table.concat');
      expect(failure).not.toHaveProperty('checked_concat');
    }
    expect(h.dispatch).toHaveBeenCalledTimes(5);
  });

  it('checks the starting rows for independent append groups before filling their JSON report', async () => {
    const h = harness(request => {
      const name = String(request.args.selector);
      return name.startsWith('#measurement')
        ? { page: PAGE, url, columns: ['Item', 'Reading'], rows: [[name, '007']], truncated: false }
        : { page: PAGE, url, columns: ['Item', 'Edition'], rows: [[name, 'Current']], truncated: false };
    });
    const names = ['measurementA', 'measurementB', 'measurementC', 'sourceA', 'sourceB', 'measurementD'];
    const reads = (await h.batch(names.map(name => ({ do: 'table', selector: '#' + name })))).tabs[0].reads;
    const prepared = names.map((id, index) => ({ do: 'data', source: reads[index].table.data_ref,
      pipeline: [{ transform: 'slice', start: 0, end: 1, id }] }));
    const append = (id: string, other: string) => ({ transform: 'table.concat', schema: 'union', id, other: '$' + other });
    const report = { do: 'data', pipeline: [
      append('append_b', 'measurementB'),
      append('append_c', 'measurementC'),
      { transform: 'table.rows', columns: ['Item', 'Reading'], id: 'measurements' },
      append('append_source_b', 'sourceB'),
      { transform: 'table.rows', columns: ['Item', 'Edition'], id: 'sources' },
      { transform: 'project', object: { observed: '$measurements', publishers: '$sources' }, id: 'bundle' },
      { transform: 'json_stringify', input: '$bundle', id: 'draft' },
    ] };
    const fill = { do: 'type', selector: '#report', value_from: '$draft' };
    const steps = [...prepared.slice(0, 5), report, fill];
    const refused = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(refused)?.details;
    expect(details?.batch_progress).toMatchObject({ failed_step: 6, completed_steps: [1, 2, 3, 4, 5], effects: [] });
    expect(h.dispatch.mock.calls).toHaveLength(names.length);
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2, args: { steps },
      status: 'ok', started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    const repair = details?.data_failure?.repair_step;
    expect(recovery).toMatchObject({ state: 'report_append_inputs_available',
      groups: [{ name: 'observed', row_count: 3 }, { name: 'publishers', row_count: 2 }],
      next_call: { args: { steps: [repair] } } });
    const computed = await h.batch([repair], { page: '' });
    const exact = {
      observed: names.slice(0, 3).map(name => ['#' + name, '007']),
      publishers: names.slice(3, 5).map(name => ['#' + name, 'Current']),
    };
    expect(JSON.parse(computed.data[0].value)).toEqual(exact);

    // Union still accepts intentionally sparse output and explicit sources.
    const pure = await h.batch(steps.slice(0, -1), { page: '' });
    expect(JSON.parse(pure.data[5].value)).not.toEqual(exact);
    const explicit = { ...report, pipeline: report.pipeline.map((op, i) => i === 0 ? { ...op, array: '$measurementA' }
      : i === 3 ? { ...op, array: '$sourceA' } : op) };
    const manual = await h.batch([...steps.slice(0, 5), explicit], { page: '' });
    expect(JSON.parse(manual.data[5].value)).toEqual(exact);
    const competing = await h.batch([prepared[5], ...steps]).catch(error => error);
    expect(readBrowserFailure(competing)?.details.data_failure?.checked_report_append).toBeUndefined();
  });

  it('recovers the filtered inputs that supplied the completed enrichments', async () => {
    const h = harness(request => {
      const selector = String(request.args.selector);
      if (!selector.startsWith('#scale')) return { page: PAGE, url, columns: ['Item', 'Observation'],
        rows: [[selector.slice(1), '007']], truncated: false };
      const item = selector.at(-1)!;
      return { page: PAGE, url, columns: ['Item', 'Edition', 'Scale'],
        rows: [[item, 'earlier', '2.50'], [item, 'current', '1.20'],
          ...(selector === '#scale-extra-C' ? [['Other', 'current', '3.90']] : [])], truncated: false };
    });
    const [a, b, c, rateB, rateC, extra] = (await h.batch(['#A', '#B', '#C', '#scale-B', '#scale-C', '#scale-extra-C']
      .map(selector => ({ do: 'table', selector })))).tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref);
    const resolved = (source: string, rate: string, value = 'current') => ({ do: 'data', source, pipeline: [
      { transform: 'filter', array: { data_ref: rate }, field: 'Edition', operator: 'equal', value, id: 'selected' },
      { transform: 'enrich_by', array: '$input', with: '$selected', key: 'Item', match: 'unique', fields: { reading: 'Scale' } },
    ] });
    const appendWrong = { do: 'data', pipeline: [b, c].map(data_ref => ({ transform: 'table.concat', other: { data_ref }, schema: 'strict' })) };
    const first = { do: 'data', source: a, pipeline: [
      { transform: 'map', expression: { Item: '{{item.Item}}', Observation: '{{item.Observation}}', reading: '1.00' } },
    ] };
    const run = (last: ReturnType<typeof resolved>) => h.batch([first, resolved(b, rateB), last, appendWrong]).catch(error => error);
    const details = readBrowserFailure(await run(resolved(c, rateC)))?.details;
    const proof = details?.data_failure?.checked_concat;
    const inputs = { do: 'data', source: rateB, as: 'enrichment_inputs', pipeline: [
      { transform: 'flatten', depth: 1, array: [{ data_ref: rateB }, { data_ref: rateC }] },
      { transform: 'filter', field: 'Edition', operator: 'equal', value: 'current' },
    ] };
    expect(proof?.enrichment_inputs).toEqual({ step: inputs, row_count: 2 });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      args: {}, started_at: 1, completed_at: 2, status: 'ok', result: { recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] } });
    expect(recovery).toMatchObject({ state: 'computed_concat_available', next_call: { args: { steps: [inputs, proof!.step] } } });
    const data = (await h.batch([inputs, proof!.step], { page: '' })).data;
    expect(data[0]).toMatchObject({ step: 1, source_complete: true, value: [
      { Item: 'B', Edition: 'current', Scale: '1.20' }, { Item: 'C', Edition: 'current', Scale: '1.20' },
    ] });
    expect(data[1].value.map((row: { reading: string }) => row.reading)).toEqual(['1.00', '1.20', '1.20']);
    for (const last of [resolved(c, rateC, 'earlier'), resolved(c, extra)]) {
      const failure = readBrowserFailure(await run(last))?.details.data_failure;
      expect(failure?.checked_concat?.row_count).toBe(3);
      expect(failure?.checked_concat).not.toHaveProperty('enrichment_inputs');
    }
    expect(h.dispatch).toHaveBeenCalledTimes(6);
  });

  it('keeps the concat stopped when the recorded extensions would change source values or order', async () => {
    const h = harness(request => ({ page: PAGE, url, columns: ['Item'],
      rows: [[String(request.args.selector)]], truncated: false }));
    const raw = (await h.batch(['#first', '#second', '#third'].map(selector => ({ do: 'table', selector }))))
      .tabs[0].reads.map((read: { table: { data_ref: string } }) => read.table.data_ref) as string[];
    const prepare = (replacement: boolean) => raw.map((source, position) => ({ do: 'data', source,
      pipeline: [{ transform: 'map', expression: { Item: replacement && position === 1 ? 'Changed' : '{{item.Item}}', Derived: 0 } }] }));
    const concat = (right: string[]) => ({ do: 'data', pipeline: right.map(data_ref =>
      ({ transform: 'table.concat', other: { data_ref }, schema: 'strict' })) });
    for (const [computed, suffix] of [[prepare(true), concat(raw.slice(1))], [prepare(false), concat(raw.slice(1).reverse())]] as const) {
      const error = await h.batch([...computed, suffix]).catch(caught => caught);
      const details = readBrowserFailure(error)?.details;
      expect(details?.batch_progress).toMatchObject({ failed_step: 4, completed_steps: [1, 2, 3], effects: [] });
      expect(details?.data_failure).toMatchObject({ transform: 'table.concat', operation: 1 });
      expect(details?.data_failure).not.toHaveProperty('checked_concat');
    }
    expect(h.dispatch).toHaveBeenCalledTimes(3);
  });

  it('explains latest in a pipeline operand before dispatching the batch', async () => {
    const h = harness(request => ({ page: PAGE, url, columns: ['Record'],
      rows: [[String(request.args.selector)]], truncated: false }));
    const captures = ['anchor', 'registry', 'decoy'].map(as => ({ do: 'table', selector: '#' + as, as }));
    const append = (other: unknown) => ({ do: 'data', source: '$anchor',
      pipeline: [{ transform: 'table.concat', other, schema: 'strict' }] });
    for (const data_ref of ['latest', 'data:latest']) {
      await expect(h.batch([...captures, append({ data_ref }), { do: 'click', selector: '#submit' }]))
        .rejects.toThrow(/table\.concat operand uses .* as a data_ref\. Use \$name/u);
    }
    expect(h.dispatch).not.toHaveBeenCalled();

    const result = await h.batch([...captures, append('$registry'),
      { do: 'data', source: 'data:latest', pipeline: [{ transform: 'count' }] }]);
    const reads = result.tabs[0].reads;
    expect(reads[3].data.value).toEqual([{ Record: '#anchor' }, { Record: '#registry' }]);
    expect(reads[4].data.value).toBe(2);
    expect(h.dispatch).toHaveBeenCalledTimes(3);
  });

  it('retains a consumed intermediate with its original source and keeps the final result', async () => {
    const h = harness(request => request.args.selector === '#catalog'
      ? { page: PAGE, url, title: 'Catalog', columns: ['Record', 'Name'], rows: [['B', 'Depot']], truncated: false }
      : { page: PAGE, url, title: 'Registry', columns: ['Record', 'Status'], rows: [['B', 'Current']], truncated: false });
    const output = await h.batch([
      { do: 'table', selector: '#catalog', as: 'catalog' },
      { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$registry', pipeline: [
        { transform: 'table.project', columns: ['Record', 'Status'], id: 'eligible' },
        { transform: 'pluck', field: 'Record', id: 'unconsumed' },
        { transform: 'json_stringify', input: { catalog: '$catalog', keys: '$unconsumed' }, id: 'summary' },
      ] },
      { do: 'data', source: '$catalog', pipeline: [
        { transform: 'table.join', on: 'Record', other: { data_ref: 'data:$eligible' } },
      ] },
    ]);
    const reads = output.tabs[0].reads;
    const summary = reads[2].data;
    const intermediate = summary.retained_data.eligible;
    expect(summary.retained_data).toEqual({ eligible: intermediate });
    expect(summary.derived_from).toEqual([reads[1].table.data_ref, reads[0].table.data_ref]);
    expect(summary.sources.map((source: { title: string }) => source.title)).toEqual(['Registry', 'Catalog']);
    expect(JSON.parse(summary.value)).toEqual({ catalog: [{ Record: 'B', Name: 'Depot' }], keys: ['B'] });
    expect(reads[3].data.value).toEqual([{ Record: 'B', Name: 'Depot', right_Record: 'B', right_Status: 'Current' }]);
    expect(reads[3].data.derived_from).toEqual([reads[0].table.data_ref, intermediate]);
    const replay = await h.call('dom-act', { steps: [
      { do: 'data', source: intermediate, retain: ['projected'], pipeline: [
        { transform: 'table.project', columns: ['Status'], id: 'projected' },
        { transform: 'count' },
      ] },
      { do: 'data', source: '$projected', pipeline: [{ transform: 'pluck', field: 'Status' }] },
    ] });
    expect(replay.data[0].value).toBe(1);
    expect(replay.data[0].derived_from).toEqual([intermediate]);
    expect(replay.data[0].sources).toEqual([expect.objectContaining({ kind: 'table', page: PAGE, title: 'Registry' })]);
    expect(replay.data[1].value).toEqual(['Current']);
    expect(replay.data[1].derived_from).toEqual([replay.data[0].retained_data.projected]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('binds earlier captures and whole pipeline results by name within the batch', async () => {
    const h = harness(request => request.args.selector === '#catalog'
      ? { page: PAGE, url, columns: ['Record', 'Name'], rows: [['B', 'Depot']], truncated: false }
      : { page: PAGE, url, columns: ['Record', 'State'], rows: [['B', 'Current']], truncated: false });
    const answer = await h.batch([
      { do: 'table', selector: '#catalog', as: 'catalog' },
      { do: 'table', selector: '#registry', as: 'registry' },
      { do: 'data', source: '$catalog', pipeline: [
        { transform: 'table.join', on: 'Record', other: '$registry', suffixes: ['_c', '_r'], id: 'matched' },
      ] },
      { do: 'data', source: '$matched', pipeline: [
        { transform: 'table.rows', columns: ['Record', 'Name', 'State'], id: 'rows' },
      ] },
      { do: 'data', source: '$registry', pipeline: [{ transform: 'count', id: 'total' }] },
      { do: 'data', source: 'data:latest', pipeline: [
        { transform: 'json_stringify', input: { rows: '$rows', total: '$total' } },
      ] },
    ]);
    const reads = answer.tabs[0].reads;
    expect(JSON.parse(reads[5].data.value)).toEqual({ rows: [['B', 'Depot', 'Current']], total: 1 });
    expect(reads[2].data.derived_from).toEqual([reads[0].table.data_ref, reads[1].table.data_ref]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    await expect(h.batch([{ do: 'data', source: '$catalog', pipeline: [{ transform: 'count' }] }]))
      .rejects.toThrow(/named earlier result/u);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('refuses forward and ambiguous names before a browser call and keeps local operation IDs scoped', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Record'], rows: [['A']], truncated: false }));
    const read = { do: 'table', as: 'rows' };
    const count = { do: 'data', source: '$rows', pipeline: [{ transform: 'count' }] };
    await expect(h.batch([count, read])).rejects.toThrow(/named earlier result/u);
    await expect(h.batch([read, read, count])).rejects.toThrow(/more than one earlier result/u);
    await expect(h.batch([read, { do: 'data', pipeline: [
      { transform: 'count', array: '$rows' },
      { transform: 'count', id: 'rows' },
    ] }])).rejects.toThrow(/earlier operation id in this same pipeline/u);
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('keeps exact section labels and an empty-query receipt without changing selection or replaying the browser', async () => {
    const h = harness(() => page('<h2 id="See_also">See also</h2><ul><li>First article</li><li>Last article</li></ul>'));
    const steps = [{ do: 'read', data_format: 'entries' }, { do: 'data', source: 'latest', pipeline: [
      { transform: 'filter', field: 'section', operator: 'equal', value: 'See_also' }] }];
    const answer = await h.batch(steps);
    const capture = answer.tabs[0].reads[0], value = answer.tabs[0].reads[1].data;
    expect(capture).toMatchObject({ captured_sections: ['See also'], captured_sections_complete: true, data_source_complete: true });
    expect(capture).not.toHaveProperty('entry_view');
    expect(JSON.stringify(capture)).not.toContain('Last article');
    expect(value).toMatchObject({ value: [], source_complete: true });
    expect(value.query_diagnostics?.issues ?? []).toEqual([]);
    const calls: ChatPriorToolCall[] = [];
    const sent = (result: unknown, authored: unknown[]) => {
      calls.push({ tool_name: 'recued-core/act-on-web-page', tier: 2, args: { steps: authored }, status: 'ok', started_at: 1, completed_at: 2,
        result: { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: result }] } } });
      return JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: calls,
        content: { chat_tail: [], user_message: 'Give the last item in See also.' } }).body);
    };
    const empty = sent(answer, steps);
    expect(empty.browser_context).toMatchObject({ pages: [], latest_computation: { source_call: 1, step: 2,
      data_ref: value.data_ref, input_ref: capture.data_ref, result_kind: 'empty_array', item_facts_returned: false, source_complete: true } });
    const guidance = empty.prior_tool_calls[0].result.browser_guidance;
    expect(JSON.stringify(guidance).length).toBeLessThanOrEqual(1_800);
    expect(guidance.result_use).toMatchObject({ result_kind: 'empty_array', item_facts_returned: false });
    const preview = guidance.options.find((option: { kind: string }) => option.kind === 'inspect_query_source').step;
    expect(preview.source).toBe(capture.data_ref);
    expect((await h.batch([preview])).data[0].value).toMatchObject([{ text: 'First article' }, { text: 'Last article' }]);
    h.disconnect();
    const corrected = [{ do: 'data', source: capture.data_ref, pipeline: [
      { transform: 'filter', field: 'section', operator: 'equal', value: capture.captured_sections[0] },
      { transform: 'sort', field: 'position', direction: 'desc' }, { transform: 'slice', start: 0, end: 1 }] }];
    const fixed = await h.batch(corrected);
    expect(fixed.data[0].value).toMatchObject([{ text: 'Last article' }]);
    expect(sent(fixed, corrected).browser_context).toBeUndefined();
    const count = [{ do: 'data', source: value.data_ref, pipeline: [{ transform: 'count' }] }];
    const zero = await h.batch(count);
    expect(zero.data[0].value).toBe(0);
    expect(sent(zero, count).browser_context).toBeUndefined();
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('keeps alternate entry refs after a consumed line read and repairs a field query without another browser call', async () => {
    const h = harness(() => page('<h2>See also</h2><ul><li>First article</li><li>Middle article</li><li>Last article</li></ul>'));
    const answer = await h.batch([{ do: 'read', find: 'See also' }, { do: 'data', source: 'latest', pipeline: [
      { transform: 'filter', field: 'heading_path', operator: 'equal', value: ['See also'] }, { transform: 'slice', start: 0, end: 1 }] }]);
    const captured = answer.tabs[0].reads[0];
    expect(captured).toMatchObject({ data_format: 'lines', entry_data: { data_source_complete: true } });
    expect(captured).not.toHaveProperty('outline'); expect(captured).not.toHaveProperty('entry_view');
    expect(JSON.stringify(captured)).not.toContain('Last article');
    const computed = answer.tabs[0].reads[1].data;
    expect(computed).toMatchObject({ value: [], query_diagnostics: { issues: [{ kind: 'field_not_observed' }] } });
    const calls = h.dispatch.mock.calls.length;
    const fixed = await h.batch([{ do: 'data', source: captured.entry_data.data_ref, pipeline: [
      { transform: 'filter', field: 'section', operator: 'equal', value: 'See also' },
      { transform: 'sort', field: 'position', direction: 'desc' }, { transform: 'slice', start: 0, end: 1 }] }]);
    expect(fixed.data[0].value).toMatchObject([{ text: 'Last article' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });
  it('runs the section-specific entry hint returned by an Act read without recapturing or counting another section', async () => {
    const h = harness(() => page('<h2>Catalog</h2><h3>Group</h3><dl><dt>A</dt><dt>B</dt></dl>'
      + '<h2>Other</h2><h3>Group</h3><dl><dt>C</dt></dl>'));
    const answer = await h.batch([{ do: 'read', form: 'text', find: 'Catalog' }]);
    const hint = answer.tabs[0].reads[0].entry_data.data_hint;
    expect(hint.requested_section).toBe('Catalog');
    const calls = h.dispatch.mock.calls.length;
    const grouped = await h.batch([hint.step]);
    expect(grouped.data[0].value).toEqual([{ group: '["Catalog","Group"]', count: 2, last: 'B' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('preserves table captures and computed data after a later browser step fails, without replaying browser commands', async () => {
    const h = harness(request => {
      if (request.args.selector === '#missing') throw new IngredientError('DOM_SELECTOR_NOT_FOUND', 'No such table');
      return { page: PAGE, url, title: 'Items', columns: ['Name'], rows: [['Arden'], ['Blake']], truncated: false };
    });
    let error: unknown;
    try { await h.batch([{ do: 'table' }, { do: 'data', pipeline: [{ transform: 'count' }] }, { do: 'table', selector: '#missing' }]); }
    catch (caught) { error = caught; }
    const receipts = readBrowserFailure(error)?.details.completed_data;
    expect(receipts).toMatchObject([
      { step: 1, from: 'table', kind: 'array', row_count: 2, source_complete: true, value_omitted: false,
        value: [{ Name: 'Arden' }, { Name: 'Blake' }], fields: [{ field: 'Name', types: ['string'] }] },
      { step: 2, from: 'data', kind: 'number', source_complete: true, value_omitted: false, value: 2 },
    ]);
    h.disconnect();
    const calls = h.dispatch.mock.calls.length;
    const answer = await h.batch([{ do: 'data', source: receipts![0]!.data_ref, pipeline: [{ transform: 'pluck', field: 'Name' }] },
      { do: 'data', source: receipts![1]!.data_ref, pipeline: [{ transform: 'to_number' }] }]);
    expect(answer.data.map((item: any) => item.value)).toEqual([['Arden', 'Blake'], 2]);
    await expect(h.batch([{ do: 'data', source: receipts![0]!.data_ref, pipeline: [{ transform: 'count' }] }], {}, 'other-chat')).rejects.toThrow('unavailable');
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('retries an implicit projection with the only completed table containing all its exact columns', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      ...(request.args.selector === '#registry'
        ? { columns: ['Record', 'State'], rows: [['0024', 'Current']] }
        : { columns: ['Record', 'Display Name'], rows: [['0024', 'Depot']] }),
    }));
    const catalog = { do: 'table', selector: '#catalog' };
    const registry = { do: 'table', selector: '#registry' };
    const pipeline = [{ transform: 'map', expression: { id: '{{item.Record}}', name: '{{item["Display Name"]}}' } }];
    const projection = { do: 'data', source: 'latest', pipeline };
    const failureFor = async (steps: unknown[]) => {
      try { await h.batch(steps); }
      catch (error) { return readBrowserFailure(error); }
      throw new Error('Expected the projection to fail');
    };
    const failure = (await failureFor([catalog, registry, projection]))!;
    const [first, latest] = failure.details.completed_data!;
    const repair = failure.details.data_failure?.source_repair;
    expect(repair).toEqual({ capture_step: 1, missing_fields: ['Display Name'],
      step: { do: 'data', source: first!.data_ref, pipeline } });
    expect(failure.details.data_failure?.source_ref).toBe(latest!.data_ref);
    const projected = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: failure.details }],
    }) as Record<string, any>;
    expect(projected.browser_guidance.options[0]).toMatchObject({ kind: 'repair_data_source', step: repair!.step });
    expect(readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { ...failure, details: {
      ...failure.details, completed_data: [latest],
    } } })).toBeUndefined();
    const answer = await h.batch([repair!.step]);
    expect(answer.data[0]).toMatchObject({ value: [{ id: '0024', name: 'Depot' }],
      input_source: { selection: 'explicit', data_ref: first!.data_ref }, source_complete: true });
    expect(h.dispatch).toHaveBeenCalledTimes(2);

    const explicit = await failureFor([catalog, registry, { ...projection, source: latest!.data_ref }]);
    expect(explicit?.details.data_failure?.source_repair).toBeUndefined();
    const ambiguous = await failureFor([catalog, { ...catalog, selector: '#another-catalog' }, registry, projection]);
    expect(ambiguous?.details.data_failure?.source_repair).toBeUndefined();
  });


  it('offers a checked left input for a join after an implicit source lost a comparison column', async () => {
    const states = new Map([['#catalog', 'Draft'], ['#registry', 'Current'], ['#other-registry', 'Retired']]);
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      columns: ['Code', 'Status'],
      rows: [['01', states.get(String(request.args.selector))!]],
    }));
    const run = { run_id: 'checked-join', recipe_id: 'scoped-join', recipe_definition_sha256: 'definition' };
    const batch = (steps: unknown[]) => h.call('dom-act', { page: PAGE, steps }, 'chat-a', run);
    const capture = await batch([
      { do: 'table', selector: '#catalog' },
      { do: 'table', selector: '#registry' },
      { do: 'table', selector: '#other-registry' },
    ]);
    const [catalog, registry, alternate] = capture.tabs[0].reads.map((read: any) => read.table.data_ref);
    const bindings = [
      { do: 'data', source: catalog, as: 'catalog' },
      { do: 'data', source: registry, as: 'registry' },
    ];
    const projection = { do: 'data', source: '$registry', as: 'shaped',
      pipeline: [{ transform: 'map', expression: { Code: '{{item.Code}}', Label: '{{item.Status}}' } }] };
    const pipeline = [
      { transform: 'table.join', other: '$catalog', on: 'Code', how: 'left' },
      { transform: 'filter', field: 'Status', operator: 'not_equal', other_field: 'right_Status' },
      { transform: 'map', expression: { Code: '{{item.Code}}', Before: '{{item.right_Status}}', After: '{{item.Status}}' } },
    ];
    const branch = { do: 'data', pipeline };
    const refusal = async (steps: unknown[]) => {
      const error = await batch(steps).catch(reason => reason);
      const failure = readBrowserFailure(error);
      expect(error.message).toContain('filter comparison field "Status" is absent');
      expect(failure?.details.batch_progress?.effects).toEqual([]);
      return { error, failure: failure! };
    };
    const { error, failure } = await refusal([...bindings, projection, branch]);
    const actual = failure.details.data_failure;
    const repairedStep = { do: 'data', source: registry, pipeline: [
      { ...pipeline[0], other: { data_ref: catalog } }, ...pipeline.slice(1),
    ] };
    expect(actual?.join_input).toEqual({ operation: 1, left_source: actual?.source_ref,
      right_source: catalog, source_step: repairedStep });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: error.code, source: { ingredient_slug: 'dom-act' }, details: failure.details }],
    });
    expect(activeBrowserRecovery({ tier: 2, tool_name: 'recued-core/act-on-web-page',
      status: 'ok', args: { steps: [...bindings, projection, branch] }, result, started_at: 1, completed_at: 2,
    })).toMatchObject({ state: 'join_source_refused', next_call: { args: { steps: [repairedStep] } } });
    const recovered = await batch([repairedStep]);
    expect(recovered.data[0]).toMatchObject({ value: [{ Code: '01', Before: 'Draft', After: 'Current' }],
      input_source: { data_ref: registry, selection: 'explicit' } });

    const explicit = await refusal([...bindings, projection, { ...branch, source: '$shaped' }]);
    expect(explicit.failure.details.data_failure?.join_input).toBeUndefined();
    const ambiguous = await refusal([...bindings, { do: 'data', source: alternate, as: 'alternate' }, projection, branch]);
    expect(ambiguous.failure.details.data_failure?.join_input).toBeUndefined();
    const badOutput = { ...branch, pipeline: [...pipeline.slice(0, 2), {
      transform: 'map', expression: { Code: '{{item.Unknown}}' },
    }] };
    const failedCheck = await refusal([...bindings, projection, badOutput]);
    expect(failedCheck.failure.details.data_failure?.join_input).toBeUndefined();
    expect(h.dispatch).toHaveBeenCalledTimes(3);
  });

  it('offers a fresh table capture for a projection that selected outline lines and retains completed computations', async () => {
    const columns = ['Record', 'Name'];
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, title: 'Items', columns, rows: [['0024', 'Depot']], truncated: false, loading: false }
      : page('<table data-recued-table-layout="1"><thead><tr><th>Record</th><th>Name</th></tr></thead>'
        + '<tbody><tr><td>0024</td><td>Depot</td></tr></tbody></table>', { loading: false, settled: true }), 'same-turn');
    const outline = await h.batch([{ do: 'read', form: 'outline' }]);
    const input = outline.tabs[0].reads[0];
    expect(input.extraction_targets.tables[0]).toMatchObject({ columns, columns_complete: true });
    const completed = { do: 'data', pipeline: [{ transform: 'json_stringify', input: { checked: true } }] };
    const mapping = { transform: 'map', expression: { record: '{{item.Record}}', name: '{{item.Name}}' } };
    const project = { do: 'data', source: input.data_ref, pipeline: [mapping] };
    h.dispatch.mockClear();
    const error = await h.batch([completed, project], { page: '' }).catch(reason => reason);
    const details = readBrowserFailure(error)?.details;
    expect(h.dispatch).not.toHaveBeenCalled();
    expect(details?.batch_progress).toMatchObject({ failed_step: 2, completed_steps: [1], effects: [] });
    const retained = details?.completed_data?.[0]?.data_ref;
    expect(typeof retained).toBe('string');
    const capture = { do: 'table', page: PAGE, expected_unique_headers: columns };
    const retry = { do: 'data', source: 'data:latest', pipeline: [mapping] };
    expect(details?.data_failure?.source_repair).toEqual({
      capture, missing_fields: columns, same_document: true, step: retry,
    });
    const projected = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
      started_at: 1, completed_at: 2, args: { steps: [completed, project] }, result: projected });
    expect(recovery).toMatchObject({ state: 'observed_table_available', failed_step: 2,
      next_call: { args: { steps: [capture, retry] } } });
    const result = await h.batch([capture, retry], { page: '' });
    expect(result.tabs[0].reads.find((read: { step: number }) => read.step === 2)?.data?.value)
      .toEqual([{ record: '0024', name: 'Depot' }]);
    expect(h.dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table']);
    const earlier = await h.batch([{ do: 'data', source: retained, pipeline: [{ transform: 'json_parse' }] }], { page: '' });
    expect(earlier.data[0].value).toEqual({ checked: true });
    const again = readBrowserFailure(await h.batch([project], { page: '' }).catch(reason => reason));
    expect(again?.details.data_failure?.source_repair).toMatchObject({ same_document: true });
    expect(again?.details.data_failure?.source_repair).not.toHaveProperty('capture');
  });

  it('shows a repeated source refusal once with its checked continuation and kept rows', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      ...(request.args.selector === '#registry'
        ? { columns: ['Record', 'State'], rows: [['0024', 'Current']] }
        : { columns: ['Record', 'Name'], rows: [['0024', 'Depot']] }),
    }));
    const steps = [
      { do: 'table', page: PAGE, selector: '#catalog' },
      { do: 'table', page: PAGE, selector: '#registry' },
      { do: 'data', source: 'latest', pipeline: [{ transform: 'map', expression: { name: '{{item.Name}}' } }] },
    ];
    const error = await h.batch(steps).catch(reason => reason);
    const details = readBrowserFailure(error)?.details;
    const result = projectBrowserAgentEvidence({
      recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: error.code, message: error.message, source: { ingredient_slug: 'dom-act' }, details }],
    });
    const call = (time: number): ChatPriorToolCall => ({ tool_name: 'recued-core/act-on-web-page',
      tier: 2, status: 'ok', args: { steps }, result, started_at: time, completed_at: time + 1 });
    const original = [call(1), call(3), call(5)];
    const compacted = compactBrowserSourceRetries(original);
    expect(compacted.copies).toBe(2);
    expect(compacted.chars).toBeGreaterThan(0);
    expect(compacted.calls.slice(0, 2)).toEqual(original.slice(0, 2).map(prior => ({
      ...prior, args: {}, result: { recipe_id: 'act-on-web-page', success: false,
        browser_attention: { kind: 'duplicate_source_refusal', same_failure_as_call: 3 } },
    })));
    expect(compacted.calls[2]).toMatchObject({ args: {}, result: {
      errors: [{ details }], browser_attention: { kind: 'repeated_source_refusal', attempts: 3, failed_step: 3 },
      browser_guidance: { options: [{ kind: 'repair_data_source', step: details?.data_failure?.source_repair?.step }] },
    } });
    expect(original[0]?.args).toEqual({ steps });

    const different = { ...original[2]!, args: { steps: [{ ...steps[0], selector: '#elsewhere' }, ...steps.slice(1)] } };
    const differentPair = [original[1]!, different];
    expect(compactBrowserSourceRetries(differentPair).calls).toBe(differentPair);
    const effect = { ...original[2]!, args: { steps: [...steps, { do: 'click', page: PAGE, selector: 'button' }] } };
    const effectPair = [effect, effect];
    expect(compactBrowserSourceRetries(effectPair).calls).toBe(effectPair);
    const registry = await h.batch([...steps.slice(0, 2), {
      do: 'data', source: 'latest', pipeline: [{ transform: 'map', expression: { state: '{{item.State}}' } }],
    }]);
    expect(registry.tabs[0].reads.find((read: { step: number }) => read.step === 3)?.data?.value)
      .toEqual([{ state: 'Current' }]);
  });

  it('repairs exact join column references inside a projection and its conditional, retaining the filtered inputs', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Offers', truncated: false,
      ...(request.args.selector === '#registry'
        ? { columns: ['Record', 'Registry access', 'Registry capacity'], rows: [['01', 'Members', '12'], ['02', 'Members', '9']] }
        : { columns: ['Record', 'Catalog access', 'Catalog capacity'], rows: [['02', 'Public', '9'], ['01', 'Members', '12'], ['skip', 'Public', '5']] }),
    }));
    const captures = await h.batch([{ do: 'table', selector: '#catalog' }, { do: 'table', selector: '#registry' }]);
    const [left, right] = captures.tabs[0].reads.map((item: { table: { data_ref: string } }) => item.table.data_ref);
    const prior = [
      { transform: 'filter', field: 'Record', operator: 'not_equal', value: 'skip' },
      { transform: 'table.join', other: { data_ref: right }, on: 'Record', how: 'left', id: 'joined' },
      { transform: 'count' },
    ];
    const comparison = ` {{if item.Record != '' then (if item["Catalog access"] != item["Registry access"] or String(item["Catalog capacity"]) != String(item["Registry capacity"]) then 'changed' else 'item["Registry access"]' end) else '' end}} `;
    const projection = { transform: 'map', array: '$joined', id: 'compared', expression: { Record: '{{item.Record}}',
      'Registry access': '{{item["Registry access"]}}', Result: comparison } };
    let error: unknown;
    try { await h.batch([
      { do: 'data', source: right, pipeline: [{ transform: 'count' }] },
      { do: 'data', source: left, pipeline: [...prior, projection] },
    ]); }
    catch (caught) { error = caught; }
    const failure = readBrowserFailure(error)?.details.data_failure;
    expect(failure?.join_input).toMatchObject({ operation: 2, right_source: right,
      renamed_fields: [{ from: 'Registry access', to: 'right_Registry access' }, { from: 'Registry capacity', to: 'right_Registry capacity' }] });
    expect(failure?.repair_step).toMatchObject({ source: left, pipeline: [...prior, { ...projection, expression: {
      Record: '{{item.Record}}', 'Registry access': '{{item["right_Registry access"]}}',
      Result: comparison.replace('!= item["Registry access"]', '!= item["right_Registry access"]').replace('!= String(item["Registry capacity"])', '!= String(item["right_Registry capacity"])'),
    } }] });
    const projected = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: readBrowserFailure(error)?.details }],
    }) as Record<string, any>;
    expect(projected.browser_guidance.options[0]).toMatchObject({ kind: 'repair_join_columns', step: failure!.repair_step });
    expect(projected.browser_guidance.result_use.completed_values_returned).toBe(true);
    const result = await h.batch([failure!.repair_step]);
    expect(result.data[0].value).toEqual([
      { Record: '02', 'Registry access': 'Members', Result: 'changed' },
      { Record: '01', 'Registry access': 'Members', Result: 'item["Registry access"]' },
    ]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('offers exact joined rows for competing suffixes and preserves repeated-source evidence', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      columns: ['Record', 'Access'], rows: [['01', request.args.selector === '#first' ? 'Public' : 'Members']] }));
    const results = await h.batch([{ do: 'table', selector: '#first' }, { do: 'table', selector: '#second' }]);
    const [left, right] = results.tabs[0].reads.map((item: { table: { data_ref: string } }) => item.table.data_ref);
    expect(left).not.toBe(right);
    const projection = { transform: 'map', expression: { Access: '{{item.Access}}' } };
    const failureFor = async (other: string, last: unknown) => {
      try { await h.batch([{ do: 'data', source: left, pipeline: [
        { transform: 'table.join', other: { data_ref: other }, on: 'Record', suffixes: ['_left', '_right'] }, last,
      ] }]); } catch (caught) { return readBrowserFailure(caught); }
      throw new Error('Expected the projection to fail');
    };
    const failed = await failureFor(right!, projection);
    const ambiguous = failed?.details.data_failure;
    expect(ambiguous?.join_input).toMatchObject({ operation: 1, left_source: left, right_source: right });
    expect(ambiguous?.repair_step).toBeUndefined();
    const step = ambiguous?.join_input?.rows_step;
    expect(step).toEqual({ do: 'data', source: left, pipeline: [
      { transform: 'table.join', other: { data_ref: right }, on: 'Record', suffixes: ['_left', '_right'] },
    ] });
    const projected = projectBrowserAgentEvidence({
      recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: failed?.details }],
    });
    const observed: ChatPriorToolCall = { tier: 2, tool_name: 'recued-core/act-on-web-page', status: 'ok',
      args: {}, result: projected, started_at: 1, completed_at: 2 };
    expect(activeBrowserRecovery(observed)?.next_call?.args).toEqual({ steps: [step] });
    const joined = await h.batch([step]);
    expect(joined.data[0].value).toEqual([{ Record: '01', Access_left: 'Public', Access_right: 'Members' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    const self = (await failureFor(left!, projection))?.details.data_failure;
    expect(self?.join_input).toEqual({ operation: 1, left_source: left, right_source: left, same_snapshot: true });
    expect(self?.repair_step).toBeUndefined();
  });

  it.each([false, true])('checks the inputs of a failed conditional map when earlier rows differ=%s', async different => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['Record', 'State'],
      rows: [['011', 'open'], ['012', 'closed']], truncated: false }));
    const source = (await h.batch([{ do: 'table', selector: '#catalog' }])).tabs[0].reads[0].table.data_ref;
    const expression = { Record: '{{item.Record}}', Registry_state: '{{item.State}}' };
    const raw = { transform: 'map', id: 'registry_rows', expression };
    const alternative = { transform: 'map', array: '$input', id: 'different_rows',
      expression: { ...expression, Registry_state: 'closed' } };
    const summary = { transform: 'map', array: '$registry_rows', id: 'display_rows',
      expression: { Record: '{{item.Record}}', 'Registry state': '{{item.Registry_state}}' } };
    const classify = { transform: 'map', id: 'classifications', expression: {
      Record: '{{item.Record}}',
      State: "{{item.Registry_state === 'open' ? 'current' : 'closed'}}",
    } };
    const pipeline = [raw, ...(different ? [alternative] : []), summary, classify, { transform: 'json_stringify' }];
    const program = { do: 'data', source, pipeline };
    const failed = await h.batch([program, { do: 'click', selector: '#submit' }]).catch(error => error);
    const details = readBrowserFailure(failed)?.details;
    expect(details?.batch_progress?.effects).toEqual([]);
    expect(details?.data_failure).toMatchObject({ stage: 'execution', problem: 'undefined',
      projection_input: { previous: '$display_rows', missing_fields: ['Registry_state'],
        matches: different ? ['$registry_rows', '$different_rows'] : ['$registry_rows'] } });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    });
    const observed: ChatPriorToolCall = { tier: 2, tool_name: 'recued-core/act-on-web-page', status: 'ok',
      args: { steps: [program] }, result, started_at: 1, completed_at: 2 };
    const current = activeBrowserRecovery(observed);
    expect(current?.state).toBe('projection_input_missing');
    if (different) {
      expect(current).not.toHaveProperty('array');
      expect(current).not.toHaveProperty('next_call');
      expect(details?.data_failure?.repair_step).toBeUndefined();
    } else {
      const expected = { ...program, pipeline: [raw, summary, { ...classify, array: '$registry_rows' }, { transform: 'json_stringify' }] };
      expect(current).toMatchObject({ array: '$registry_rows', next_call: { args: { steps: [expected] } } });
      const answer = await h.batch(current!.next_call!.args.steps as unknown[], { page: '' });
      expect(JSON.parse(answer.data[0].value)).toEqual([{ Record: '011', State: 'current' }, { Record: '012', State: 'closed' }]);
    }
    const explicit = [...pipeline];
    explicit[explicit.indexOf(classify)] = { ...classify, array: '$display_rows' };
    const rejected = await h.batch([{ ...program, pipeline: explicit }], { page: '' }).catch(error => error);
    expect(readBrowserFailure(rejected)?.details.data_failure?.projection_input).toBeUndefined();
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('checks earlier inputs for a failed implicit projection when they differ=%s', async different => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['Record', 'Title', 'State'],
      rows: [['001', 'Depot', ''], ['002', 'Office', 'Current']], truncated: false }));
    const capture = (await h.batch([{ do: 'table', selector: '#catalog' }])).tabs[0].reads[0].table;
    const source = capture.data_ref;
    const earlier = { transform: 'map', id: 'titles', expression: {
      State: '{{item.State}}', Record: '{{item.Record}}', Title: different ? '{{item.Title}} annex' : '{{item.Title}}',
    } };
    const decision = { transform: 'map', id: 'decision_rows', expression: { Record: '{{item.Record}}' } };
    const projection = { transform: 'map', id: 'deliverable', expression: ['{{item.Record}}', '{{item.Title}}', '{{item["State"]}}'] };
    const program = { do: 'data', source, pipeline: [earlier, decision, projection,
      { transform: 'json_stringify', input: '$deliverable' },
    ] };
    const explicit = { ...program, pipeline: [earlier, decision, { ...projection, array: '$decision_rows' }] };
    const failure = await h.batch([program, { do: 'click', selector: '#submit' }]).catch(error => error);
    const detail = readBrowserFailure(failure)!.details;
    const expected = { previous: '$decision_rows', missing_fields: ['Title', 'State'], matches: ['$input', '$titles'],
      ...(different ? {} : { array: '$input', retained_array: { data_ref: source } }) };
    expect(failure.message).toContain(different ? 'give different projected rows' : 'Set array to ' + JSON.stringify({ data_ref: source }));
    expect(detail.data_failure).toMatchObject({ operation: 3, projection_input: expected });
    const { retained_array, ...binding } = expected;
    const recovery = retained_array ? { ...binding, array: retained_array } : binding;
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details: detail }],
    });
    const observed: ChatPriorToolCall = { tier: 2, tool_name: 'recued-core/act-on-web-page', status: 'ok',
      args: { steps: [program, { do: 'click', selector: '#submit' }] }, result, started_at: 1, completed_at: 2 };
    expect(activeBrowserRecovery(observed)).toMatchObject({ state: 'projection_input_missing', operation: 3, ...recovery });
    const packet = JSON.parse(composeChatMainTurnPromptParts({ content: { chat_tail: [], user_message: 'Read the original titles' },
      available_tools: [{ recipe_slug: observed.tool_name }], prior_tool_calls: [observed], deduplicate_browser_reads: true,
    }).body);
    expect(packet.browser_recovery).toMatchObject({ state: 'projection_input_missing', operation: 3, ...recovery });
    expect(readBrowserFailure(await h.batch([explicit]).catch(error => error))?.details.data_failure)
      .not.toHaveProperty('projection_input');
    expect(h.dispatch).toHaveBeenCalledTimes(1);

    const suggestion = detail.data_failure!.projection_input!;
    if (different) {
      expect(suggestion.array).toBeUndefined();
      return;
    }
    const retry = { ...program, pipeline: [{ ...projection, array: suggestion.retained_array }, program.pipeline.at(-1)] };
    const answer = await h.batch([retry]);
    expect(JSON.parse(answer.data[0].value)).toEqual([['001', 'Depot', ''], ['002', 'Office', 'Current']]);
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('keeps a filtered projection binding local when the capture has extra rows', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      ...(request.args.selector === '#catalog' ? { columns: ['Record', 'Title'], rows: [['001', 'Depot'], ['002', 'Office']] }
        : { columns: ['Record'], rows: [['001']] }),
    }));
    const reads = (await h.batch([{ do: 'table', selector: '#catalog' }, { do: 'table', selector: '#decisions' }])).tabs[0].reads;
    const pipeline = [
      { transform: 'filter', id: 'selected', array: { data_ref: reads[0].table.data_ref }, field: 'Record', operator: 'equal', value: '001' },
      { transform: 'map', id: 'decision_rows', expression: { Record: '{{item.Record}}' } },
      { transform: 'map', expression: ['{{item.Record}}', '{{item.Title}}'] },
    ];
    const program = { do: 'data', source: reads[1].table.data_ref, pipeline };
    const failure = await h.batch([program]).catch(error => error);
    const proof = readBrowserFailure(failure)?.details.data_failure?.projection_input;
    expect(proof).toEqual({ previous: '$decision_rows', matches: ['$selected'], missing_fields: ['Title'], array: '$selected' });
    await expect(h.batch([{ ...program, pipeline: [...pipeline.slice(0, 2), { ...pipeline[2], array: proof!.array }] }]))
      .resolves.toMatchObject({ data: [{ value: [['001', 'Depot']] }] });
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('records completed computations before a later data-only step fails', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Name'], rows: [['Depot']], truncated: false }));
    const table = await h.batch([{ do: 'table' }]);
    const source = table.tabs[0].reads[0].table.data_ref;
    const steps = [
      { do: 'data', source, pipeline: [{ transform: 'pluck', field: 'Name', id: 'names' }] },
      { do: 'data', source, pipeline: [{ transform: 'map', expression: { Missing: '{{item.Missing}}' } }] },
      { do: 'data', source: '$names', pipeline: [{ transform: 'count' }] },
    ];
    let error: unknown;
    try { await h.batch(steps, { page: '' }); }
    catch (caught) { error = caught; }
    const failure = readBrowserFailure(error)?.details;
    expect(failure?.batch_progress).toEqual({ total_steps: 3, failed_step: 2, completed_steps: [1], effects: [] });
    expect(failure?.completed_data).toMatchObject([{ step: 1, from: 'data', value: ['Depot'], source_complete: true }]);
    const result = await h.batch([{ do: 'data', source: failure!.completed_data![0]!.data_ref, pipeline: [{ transform: 'count' }] }]);
    expect(result.data[0].value).toBe(1);
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('keeps both small table captures available after data steps consume them', async () => {
    const catalog = { columns: ['Record', 'Name', 'Access'], rows: [['R2', 'Lake', 'Public'], ['R1', 'Elm', 'Public']] };
    const registry = { columns: ['Record', 'Access', 'State'], rows: [['R1', 'Public', 'Current'], ['R2', 'Members', 'Current']] };
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false,
      ...(request.args.selector === '#catalog' ? catalog : registry) }));
    const steps = [
      { do: 'table', selector: '#catalog' }, { do: 'data', pipeline: [{ transform: 'count' }] },
      { do: 'table', selector: '#registry' }, { do: 'data', pipeline: [{ transform: 'filter', field: 'Access', operator: 'equal', value: 'Public' }] },
    ];
    const answer = await h.batch(steps);
    expect(answer.tabs[0].reads).toMatchObject([
      { step: 1, table: { ...catalog, page: PAGE, url, title: 'Items', data_source_complete: true } },
      { step: 2, data: { value: 2 } },
      { step: 3, table: { ...registry, page: PAGE, url, title: 'Items', data_source_complete: true } },
      { step: 4, data: { value: [{ Record: 'R1', Access: 'Public', State: 'Current' }] } },
    ]);
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, args: { steps }, status: 'ok',
      started_at: 1, completed_at: 2,
      result: { recipe_id: 'act-on-web-page', success: true, errors: [], output: { render: [{ type: 'json', data: answer }] } } };
    const packet = JSON.parse(composeChatMainTurnPromptParts({ available_tools: [], prior_tool_calls: [call],
      content: { chat_tail: [], user_message: 'Compare the two tables.' } }).body);
    const option = packet.prior_tool_calls[0].result.browser_guidance.options.find((item: { kind: string }) => item.kind === 'join_tables');
    expect(option).toBeDefined();
    h.disconnect();
    const joined = await h.batch([option.step]);
    expect(joined.data[0].value).toMatchObject([
      { Record: 'R2', Name: 'Lake', second_Access: 'Members' },
      { Record: 'R1', Name: 'Elm', second_Access: 'Public' },
    ]);
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('keeps a consumed table compact when it stands alone or its rows exceed the preview budget', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', truncated: false, columns: ['Name'],
      rows: [[request.args.selector === '#large' ? 'large value '.repeat(120) : 'Elm']] }));
    const small = { do: 'table', selector: '#small' };
    const count = { do: 'data', pipeline: [{ transform: 'count' }] };
    const single = await h.batch([small, count]);
    expect(single.tabs[0].reads[0].table).not.toHaveProperty('rows');
    expect(single.tabs[0].reads[1].data.value).toBe(1);
    const pair = await h.batch([small, { do: 'table', selector: '#large' }, count]);
    expect(pair.tabs[0].reads[0].table.rows).toEqual([['Elm']]);
    expect(pair.tabs[0].reads[1].table).not.toHaveProperty('rows');
    expect(pair.tabs[0].reads[2].data.value).toBe(1);
  });

  it('suggests and executes the array projection repair with prior filtering/sorting and no browser replay', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['Full Name', 'Category'],
      rows: [['Blake', 'keep'], ['Arden', 'keep'], ['Cedar', 'skip']], truncated: false }));
    let caught: unknown;
    const pipeline = [{ transform: 'filter', field: 'Category', operator: 'equal', value: 'keep' },
      { transform: 'sort', field: 'Full Name' },
      { transform: 'project', expression: { name: '{{item["Full Name"]}}' } }];
    try { await h.batch([{ do: 'table' }, { do: 'data', source: 'latest', pipeline }]); }
    catch (error) { caught = error; }
    const failure = readBrowserFailure(caught)!.details;
    expect(failure.completed_data![0]).toMatchObject({ value_omitted: false, row_count: 3, source_complete: true });
    expect(failure.data_failure).toMatchObject({ operation: 3, input_kind: 'array', transform: 'project',
      repair_step: { do: 'data', source: failure.completed_data![0]!.data_ref,
        pipeline: [...pipeline.slice(0, 2), { transform: 'map', expression: { name: '{{item["Full Name"]}}' } }] } });
    h.disconnect();
    const calls = h.dispatch.mock.calls.length;
    const answer = await h.batch([failure.data_failure!.repair_step]);
    expect(answer.data[0].value).toEqual([{ name: 'Arden' }, { name: 'Blake' }]);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
    const original = await h.batch([{ do: 'data', source: failure.completed_data![0]!.data_ref, pipeline: [{ transform: 'count' }] }]);
    expect(original.data[0].value).toBe(3);
  });

  it('assembles named datasets once and keeps captured template text literal', async () => {
    const h = harness(request => ({ page: PAGE, url, title: 'Items', columns: ['Record'],
      rows: request.args.selector === '#first' ? [['001']] : [['002'], ['{{item.Record}}']], truncated: false }));
    const capture = [
      { do: 'table', selector: '#first', as: 'first' },
      { do: 'table', selector: '#second', as: 'second' },
    ];
    const prepare = { do: 'data', pipeline: [
      { transform: 'table.rows', input: '$first', columns: ['Record'], id: 'cells' },
      { transform: 'project', expression: { selected: '$cells', supporting: '$second' }, id: 'report' },
      { transform: 'json_stringify', input: '$report' },
    ] };
    const invalid = { do: 'data', pipeline: [
      { transform: 'project', expression: { selected: '$first', supporting: '$unknown' } },
    ] };
    await expect(h.batch([...capture, invalid, { do: 'type', selector: '#report', value_from: 'data:latest' }]))
      .rejects.toThrow('$unknown needs a named earlier result');
    expect(h.dispatch).not.toHaveBeenCalled();

    const reads = (await h.batch([...capture, prepare])).tabs[0].reads;
    expect(JSON.parse(reads[2].data.value)).toEqual({
      selected: [['001']], supporting: [{ Record: '002' }, { Record: '{{item.Record}}' }],
    });
    expect(reads[2].data.derived_from).toEqual(expect.arrayContaining(reads.slice(0, 2).map((read: { table: { data_ref: string } }) => read.table.data_ref)));
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('assembles captured and literal rows after a scalar result in either project form', async () => {
    const h = harness(() => ({ page: PAGE, url, columns: ['Record'],
      rows: [['001'], ['{{item.Record}}']], truncated: false }));
    const capture = { do: 'table', selector: '#records', as: 'records' };
    const entry = { rows: '$projected', sources: [['Local archive', '', 'shown']], seen: false };
    const prepare = (form: 'object' | 'expression', value: typeof entry) => ({
      do: 'data', source: '$records', pipeline: [
        { transform: 'table.rows', columns: ['Record'], id: 'projected' },
        { transform: 'count', id: 'row_count' },
        { transform: 'project', [form]: value, id: 'report' },
        { transform: 'json_stringify', input: '$report' },
      ],
    });
    await expect(h.batch([capture, prepare('object', { ...entry, rows: '$unknown' }),
      { do: 'type', selector: '#report', value_from: 'data:latest' }]))
      .rejects.toThrow('$unknown needs a named earlier result');
    expect(h.dispatch).not.toHaveBeenCalled();

    const expected = { ...entry, rows: [['001'], ['{{item.Record}}']] };
    for (const form of ['object', 'expression'] as const) {
      const value = form === 'object' ? { ...entry, sources: [['Local archive', '{{item.Record}}', 'shown']] } : entry;
      const reads = (await h.batch([capture, prepare(form, value)])).tabs[0].reads;
      expect(JSON.parse(reads[1].data.value)).toEqual({ ...expected, sources: value.sources });
      expect(reads[1].data.derived_from).toEqual([reads[0].table.data_ref]);
    }
    expect(h.dispatch).toHaveBeenCalledTimes(2);
  });

  it('keeps a large earlier value queryable without copying it into a later error', async () => {
    const h = harness(request => {
      if (request.args.selector === '#missing') throw new IngredientError('DOM_SELECTOR_NOT_FOUND', 'No such table');
      return { page: PAGE, url, title: 'Items', columns: ['Name'], rows: [['LARGE_ROW_VALUE'.repeat(1_000)]], truncated: false };
    });
    let caught: unknown;
    try { await h.batch([{ do: 'table' }, { do: 'table', selector: '#missing' }]); } catch (error) { caught = error; }
    const capture = readBrowserFailure(caught)!.details.completed_data![0]!;
    expect(capture).toMatchObject({ row_count: 1, source_complete: true, value_omitted: true });
    expect(capture).not.toHaveProperty('value');
    expect(JSON.stringify(caught)).not.toContain('LARGE_ROW_VALUE');
    h.disconnect();
    const answer = await h.batch([{ do: 'data', source: capture.data_ref, pipeline: [{ transform: 'count' }] }]);
    expect(answer.data[0].value).toBe(1);
  });

  it('preserves read and collection references with their capture coverage after a later data failure', async () => {
    const h = harness(request => page('<ul><li>Read entry</li></ul><article><b>Arden</b></article><article><b>Blake</b></article>', { truncated: request.action !== 'reread' }));
    let error: unknown;
    try { await h.batch([{ do: 'read', data_format: 'entries' },
      { do: 'collect', items: 'article', fields: { name: 'b' }, max_pages: 1 },
      { do: 'data', pipeline: [{ transform: 'count' }] },
      { do: 'data', pipeline: [{ transform: 'map', expression: { name: '{{item.name}}' } }] }]); }
    catch (caught) { error = caught; }
    const receipts = readBrowserFailure(error)?.details.completed_data;
    expect(receipts).toEqual(expect.arrayContaining([
      expect.objectContaining({ step: 1, from: 'read', source_complete: false }),
      expect.objectContaining({ step: 2, from: 'collection', source_complete: true }),
      expect.objectContaining({ step: 3, from: 'data', kind: 'number', source_complete: true }),
    ]));
    const collection = receipts!.find(item => item.from === 'collection')!;
    h.disconnect();
    const calls = h.dispatch.mock.calls.length;
    const answer = await h.batch([{ do: 'data', source: collection.data_ref, pipeline: [{ transform: 'pluck', field: 'name' }] }]);
    expect(answer.data[0]).toMatchObject({ value: ['Arden', 'Blake'], source_complete: true });
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('returns a queryable descriptor when table rows exceed the batch output limit', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['Name'],
      rows: Array.from({ length: 90 }, () => ['x'.repeat(1_000)]), truncated: false }));
    const answer = await h.batch([{ do: 'table' }]);
    const table = answer.tabs[0].reads[0].table;
    expect(table).toMatchObject({ kind: 'array', row_count: 90, value_omitted: true, source_complete: true, fields: [{ field: 'Name', types: ['string'] }] });
    expect(table).not.toHaveProperty('rows');
    expect(JSON.stringify(answer).length).toBeLessThan(4_000);
    h.disconnect();
    const calls = h.dispatch.mock.calls.length;
    const queried = await h.batch([{ do: 'data', source: table.data_ref, pipeline: [{ transform: 'count' }] }]);
    expect(queried.data[0].value).toBe(90);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('queries and reuses the observed columns of a complete empty table without another browser read', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Empty listings', columns: ['Provider', 'Status'], rows: [], truncated: false }));
    const captured = await h.batch([{ do: 'table' }]);
    const table = captured.tabs[0].reads[0].table;
    expect(table).toMatchObject({ rows: [], data_source_complete: true,
      data_fields: [{ field: 'Provider', types: ['string'] }, { field: 'Status', types: ['string'] }] });
    h.disconnect();
    const calls = h.dispatch.mock.calls.length;
    const output = await h.batch([{ do: 'data', source: table.data_ref, pipeline: [
      { transform: 'table.filter', conditions: [{ column: 'Status', operator: 'eq', value: 'Available' }] },
      { transform: 'table.project', columns: ['Provider'] },
    ] }]);
    expect(output.data[0]).toMatchObject({ value: [], source_complete: true, fields: [{ field: 'Provider', types: ['string'] }] });
    const projected = output.data[0].data_ref;
    const outputCount = await h.batch([{ do: 'data', source: projected, pipeline: [
      { transform: 'table.sort', by: [{ column: 'Provider' }] }, { transform: 'count' },
    ] }]);
    expect(outputCount.data[0]).toMatchObject({ value: 0, source_complete: true });
    await expect(h.batch([{ do: 'data', source: projected, pipeline: [{ transform: 'table.project', columns: ['Status'] }] }]))
      .rejects.toThrow(/column .*Status.* does not exist/u);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('diagnoses an invalid operation output and reuses its original capture for a corrected pipeline without browser I/O', async () => {
    const h = harness(() => page('<ul><li>Arden</li><li>Blake</li></ul>', { loading: false }));
    const group = { transform: 'group_by', field: 'kind', aggregate: { count: { operator: 'count' } } };
    let caught: unknown;
    try { await h.batch([{ do: 'read', data_format: 'entries' }, { do: 'data', pipeline: [group,
      { transform: 'map', expression: { kind: '{{item.kind}}', total: '{{item.not_a_field}}' } }] }]); }
    catch (error) { caught = error; }
    const detail = readBrowserFailure(caught)?.details.data_failure;
    expect(detail).toMatchObject({ operation: 2, transform: 'map', stage: 'output', problem: 'undefined', output_path: '$[0]["total"]',
      input_fields: expect.arrayContaining([{ name: 'count', types: ['number'] }]), schema_step: { do: 'data', describe: ['map'] } });
    const calls = h.dispatch.mock.calls.length;
    const corrected = await h.batch([{ do: 'data', source: detail!.source_ref, pipeline: [group,
      { transform: 'map', expression: { kind: '{{item.kind}}', total: '{{item.count}}' } }] }]);
    expect(corrected.data[0].value).toEqual([{ kind: 'list_item', total: 2 }]);
    expect(h.dispatch).toHaveBeenCalledTimes(calls);
  });

  it('keeps a scoped entry capture separate from the full page and preserves both datasets for reuse', async () => {
    const h = harness(request => page(request.args.selector === '#selected'
      ? '<ul id="selected"><li>Arden</li><li>Blake</li></ul><button ref="e2">Inside</button>'
      : '<h1>Full page</h1><ul><li>Arden</li><li>Blake</li><li>Outside</li></ul><a ref="e1" href="/elsewhere">Outside link</a>', { loading: false }));
    const full = await h.batch([{ do: 'read', data_format: 'entries' }]);
    const fullRef = full.tabs[0].reads[0].data_ref;
    const snapshot = h.pageReads.dataSnapshot(PAGE);
    const scope = await h.batch([{ do: 'read', selector: '#selected', data_format: 'entries' },
      { do: 'data', pipeline: [{ transform: 'count' }] }]);
    expect(scope.tabs[0].reads[0]).toMatchObject({ data_scope: 'captured_element_entries', data_source_complete: true,
      read_state: { scope: { kind: 'element', form: 'outline', selector: '#selected', first_match: true }, complete: true } });
    expect(scope.tabs[0].reads[1].data).toMatchObject({ value: 2, source_complete: true,
      sources: [{ coverage: { scope: { kind: 'element', selector: '#selected' }, representation: 'entries' } }] });
    expect(h.pageReads.dataSnapshot(PAGE)).toEqual(snapshot);
    expect(h.pageReads.controlOf(PAGE, 'e1')).toMatchObject({ ref: 'e1' });
    expect(h.pageReads.controlOf(PAGE, 'e2')).toMatchObject({ ref: 'e2' });
    const original = await h.batch([{ do: 'data', source: fullRef, pipeline: [{ transform: 'count' }] }]);
    expect(original.data[0].value).toBe(3);
  });

  it('refuses an ambiguous scoped read before an earlier mutation could run', async () => {
    const h = harness(() => page('Unused'));
    await expect(h.batch([{ do: 'click', selector: '#save' }, { do: 'read', ref: 'e1', selector: '#panel' }]))
      .rejects.toThrow('give one of ref and selector');
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it.each([false, true])('runs the suggested recovery read and reports actual coverage (settles=%s)', async settles => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      const h = harness(() => {
        reads++;
        return page(reads > 1 && settles ? '<ul><li>Ready</li></ul>' : '<p>Loading</p>', { loading: !(settles && reads > 1) });
      });
      const first = await h.batch([{ do: 'read', data_format: 'entries', form: 'text' }]);
      const steps = first.tabs[0].reads[0].loading_recovery.steps;
      expect(h.pageReads.age(PAGE)).toBe(Infinity); // loading evidence is still unavailable for ordinary action reuse
      expect(h.pageReads.readIdentity(PAGE)).toBeDefined();
      const started = Date.now();
      expect(steps).toEqual([{ do: 'read', page: PAGE, form: 'text', data_format: 'entries', ready_seconds: 10 }]);
      const pending = h.batch(steps);
      await vi.runAllTimersAsync();
      const out = await pending;
      const read = out.tabs[0].reads[0];
      expect(read).toMatchObject({ data_format: 'entries', complete: settles, data_source_complete: settles });
      expect(read.text).toContain(settles ? 'Ready' : 'Loading');
      expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
      expect(Date.now() - started).toBe(settles ? 0 : 10_000);
    } finally { vi.useRealTimers(); }
  });

  it('takes fresh captures while waiting for a saved action target in a card', async () => {
    vi.useFakeTimers();
    try {
      const shownAt = Date.now() + 600;
      const readCache = new Map<string, Record<string, unknown>>();
      const card = (name: string, ref: string) =>
        `<div data-testid="task-card"><h2>${name}</h2><button ref="${ref}">Edit</button></div>`;
      const h = harness(request => {
        if (request.action === 'click') return { page: PAGE, url, clicked: true };
        const cached = readCache.get(request.idempotency_key);
        if (cached) return cached;
        const captured = page(Date.now() < shownAt ? '<p>Loading the list</p>'
          : card('Dispatch review', 'e4') + card('Inventory review', 'e5'), { loading: false });
        readCache.set(request.idempotency_key, captured);
        return captured;
      });
      const pending = h.batch([{ do: 'click', text: 'Edit', role: 'button',
        within: { card: 'div[data-testid="task-card"]', text: ['Dispatch review'] } }]);
      const result = pending.catch(error => error);
      await vi.runAllTimersAsync();
      await expect(result).resolves.toMatchObject({ done: 1 });
      const clicks = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'click');
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.args.ref).toBe('e4');
      expect(readCache.size).toBeGreaterThan(1);
    } finally { vi.useRealTimers(); }
  });

  it.each([true, false])('uses the remaining post-submit wait for a full page read (ready=%s)', async ready => {
    vi.useFakeTimers();
    try {
      const started = Date.now();
      const h = harness(request => {
        if (request.action === 'click') return { page: PAGE, url, clicked: true, submit_attempted: true };
        if (request.args.wait_change_ms !== undefined) return page('<p>Saved</p>', { changed: true, settled: true, loading: true });
        const loading = !ready || Date.now() - started < 600;
        return page('<form><button id="save" type="submit">Save</button></form><p>Saved</p>', { loading });
      });
      const pending = h.batch([
        { do: 'click', selector: '#save' }, { do: 'wait', seconds: 1.2 }, { do: 'read', form: 'outline' },
      ]);
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.tabs[0].reads[0]).toMatchObject({ complete: ready, loading: !ready });
      expect(result.steps[1]).toContain(ready ? 'observed document readiness' : 'readiness was not established');
      expect(Date.now() - started).toBeLessThanOrEqual(1_200);
      const commands = h.dispatch.mock.calls.map(([request]) => request);
      expect(commands.filter(request => request.action === 'click')).toHaveLength(1);
      expect(commands.some(request => request.action === 'reread' && request.args.wait_change_ms === undefined
        && typeof request.timeout_ms === 'number' && request.timeout_ms <= 1_200)).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('omits a repeated capture only for the exact consumed ref, preserving a new read when an older snapshot is selected', async () => {
    let loading = true;
    const h = harness(() => page('<ul><li>Observed</li></ul>', { loading }));
    const first = await h.batch([{ do: 'read', data_format: 'entries' }]);
    expect(first.tabs[0].reads[0]).toMatchObject({ complete: false, loading_recovery: { steps: [
      { do: 'read', page: PAGE, form: 'outline', data_format: 'entries', ready_seconds: 10 },
    ] } });
    const older = first.tabs[0].reads[0].data_ref;
    loading = false;
    const mixed = await h.batch([{ do: 'read', data_format: 'entries' },
      { do: 'data', source: older, pipeline: [{ transform: 'count' }] }]);
    const fresh = mixed.tabs[0].reads[0].data_ref;
    expect(fresh).not.toBe(older);
    expect(mixed.tabs[0].reads[0]).toHaveProperty('outline');
    expect(mixed.tabs[0].reads[1].data).toMatchObject({ value: 1, source_complete: false,
      input_source: { data_ref: older, latest_in_batch: fresh } });
    const repeated = await h.batch([{ do: 'read', data_format: 'entries' },
      { do: 'data', source: fresh, pipeline: [{ transform: 'count' }] }]);
    expect(repeated.tabs[0].reads[0]).toMatchObject({ data_ref: fresh, data_source_complete: true });
    expect(repeated.tabs[0].reads[0]).not.toHaveProperty('outline');
    expect(repeated.tabs[0].reads[0]).not.toHaveProperty('entry_view');
    expect(repeated.tabs[0].reads[1].data).toMatchObject({ value: 1, input_source: { data_ref: fresh, selection: 'explicit' } });
    expect(h.dispatch).toHaveBeenCalledTimes(3); // all browser reads still run
  });

  it('finishes explicit readiness on unchanged text while a plain wait keeps its content-change contract', async () => {
    vi.useFakeTimers();
    try {
      for (const ready of [true, false]) {
        let captures = 0;
        const h = harness(() => page('<p>Already visible text.</p>', { loading: ++captures === 1 }));
        await h.batch([{ do: 'read' }]);
        const started = Date.now();
        const pending = h.batch([{ do: 'wait', seconds: 2, ...(ready ? { until: 'ready' } : {}) }, { do: 'read' }]);
        await vi.runAllTimersAsync();
        const result = await pending;
        expect(result.tabs[0].reads[0].read_state).toMatchObject({ source: 'bridge_read', loading: false, complete: true });
        expect(Date.now() - started).toBe(ready ? 0 : 2000);
      }
    } finally { vi.useRealTimers(); }
  });

  it('does not treat unknown document readiness as success or dispatch a following action', async () => {
    vi.useFakeTimers();
    try {
      const h = harness(() => page('<button ref="e1">Save</button>'));
      const pending = h.batch([{ do: 'wait', until: 'ready', seconds: 1 }, { do: 'click', ref: 'e1' }])
        .then(() => undefined, error => error);
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({ code: 'DOM_CHECK_FAILED' });
      expect(h.dispatch.mock.calls.some(([request]) => request.action === 'click')).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it('rejects contradictory readiness conditions before an earlier mutation can run', async () => {
    const h = harness(() => page('Unused'));
    await expect(h.batch([{ do: 'click', selector: '#save' }, { do: 'wait', until: 'ready', selector: '#result' }]))
      .rejects.toThrow('document readiness only');
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('validates code-shaped projections before any earlier browser action executes', async () => {
    const h = harness(() => page('<button>Continue</button>'));
    await expect(h.batch([{ do: 'click', text: 'Continue' }, { do: 'read' },
      { do: 'data', pipeline: [{ transform: 'map', expression: 'parseInt({{item.text}}.split(" ")[0])' }] }])).rejects.toThrow('JavaScript');
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('repairs a malformed wait before an earlier click can execute', async () => {
    const h = harness(() => page('<button>Start</button>'));
    await expect(h.batch([{ do: 'click', text: 'Start' }, { do: 'wait', gone: '.loading', seconds: 10 }, { do: 'read' }]))
      .rejects.toThrow('"until":"gone"');
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('selects observed entries as implicit batch data, including small/empty captures, without changing the default line input', async () => {
    const h = harness(() => page('<h2>Catalog</h2><h3>First</h3><dl><dt>99 Zulu</dt><dt>2 Alpha (annotation)</dt></dl>'
      + '<h2>Other</h2><h3>First</h3><dl><dt>3 Other</dt></dl>'));
    const answer = await h.batch([{ do: 'read', find: 'Catalog', data_format: 'entries' }, { do: 'data', pipeline: [
      { transform: 'filter', conditions: [{ field: 'kind', operator: 'equal', value: 'definition_term' },
        { field: 'section', operator: 'equal', value: 'Catalog' }] },
      { transform: 'group_by', field: 'group', aggregate: { count: { operator: 'count' }, last: { operator: 'last', field: 'text' } } }] }]);
    expect(answer.tabs[0].reads[0]).toMatchObject({ data_format: 'entries', data_scope: 'captured_entries' });
    expect(answer.tabs[0].reads[1].data).toMatchObject({ value: [{ group: '["Catalog","First"]', count: 2, last: '2 Alpha (annotation)' }], source_complete: true });
    expect(h.dispatch.mock.calls.map(([r]) => r.action)).toEqual(['inspect']);
    const paginated = harness(() => page('<ul>' + Array.from({ length: 30 }, (_, i) => `<li>Item ${i} ${'x'.repeat(200)}</li>`).join('') + '</ul>'));
    const part = await paginated.batch([{ do: 'read', data_format: 'entries', form: 'text', chars: 100 }]);
    expect(part.tabs[0].reads[0]).toMatchObject({ complete: false, data_source_complete: true,
      next_step: { do: 'read', data_format: 'entries' } });
    const lines = await h.batch([{ do: 'read' }, { do: 'data', pipeline: [{ transform: 'slice', end: 1 }] }]);
    expect(lines.tabs[0].reads[1].data.value[0]).toHaveProperty('line');
    for (const html of ['<ul><li>Only entry</li></ul>', '<p>No entries</p>']) {
      const small = harness(() => page(html));
      const out = await small.batch([{ do: 'read', data_format: 'entries' }, { do: 'data', pipeline: [{ transform: 'count' }] }]);
      expect(out.tabs[0].reads[1].data.value).toBe(html.includes('<li>') ? 1 : 0);
    }
  });

  it('keeps incomplete entry coverage and refuses an invalid representation before browser effects', async () => {
    const h = harness(() => page('<dl><dt>Observed term</dt></dl>', { loading: true, truncated: true }));
    const out = await h.batch([{ do: 'read', data_format: 'entries' }, { do: 'data', pipeline: [{ transform: 'count' }] }]);
    expect(out.tabs[0].reads[1].data).toMatchObject({ value: 1, source_complete: false, sources: [{ coverage: { representation: 'entries' } }] });
    const unused = harness(() => page('Unused'));
    await expect(unused.batch([{ do: 'click', selector: 'button' }, { do: 'read', data_format: 'guessed' }])).rejects.toThrow('data_format');
    expect(unused.dispatch).not.toHaveBeenCalled();
  });

  it('collects more than the legacy response budget and computes without sending raw rows to the model', async () => {
    const html = Array.from({ length: 60 }, (_, i) => `<article><b class="name">${i}</b><p>${'x'.repeat(1_000)}</p><i class="tag">${i % 2 ? 'other' : 'news'}</i></article>`).join('');
    const h = harness(() => page(html));
    const answer = await h.batch([{ do: 'collect', items: 'article', fields: { name: '.name', body: 'p', tags: { selector: '.tag', many: true } }, max_pages: 1 },
      { do: 'data', pipeline: [{ transform: 'filter', field: 'tags', operator: 'contains', value: 'news' }, { transform: 'reduce', operator: 'count' }] }]);
    expect(answer.tabs[0].reads[0].collection).toMatchObject({ count: 60, records_omitted: true, data_source_complete: true });
    expect(answer.tabs[0].reads[0].collection.records).toBeUndefined();
    expect(answer.tabs[0].reads[1].data).toMatchObject({ value: 30, source_complete: true });
    expect(JSON.stringify(answer).length).toBeLessThan(5_000);
    expect(h.dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread']);
  });

  it('retains a full oversized standalone collection and its continuation for a later data call', async () => {
    const html = Array.from({ length: 60 }, (_, i) => `<article><b>${i}</b><p>${'z'.repeat(1_000)}</p></article>`).join('')
      + '<a href="/items/2">Next</a>';
    const h = harness(() => page(html, { loading: false }));
    const out = await h.batch([{ do: 'collect', items: 'article', fields: { name: 'b', body: 'p' },
      max_pages: 1, next: { text: 'Next' } }]);
    const capture = out.tabs[0].reads[0].collection;
    expect(capture).toMatchObject({ count: 60, scanned: 60, complete: false, stop_reason: 'max_pages', records_omitted: true,
      coverage: { complete: true, items_processed: 60 }, data_source_complete: true,
      continuation: { kind: 'next_window', steps: [{ do: 'go', address: url + '/2' }, { do: 'collect' }, { do: 'data' }] } });
    expect(capture).not.toHaveProperty('records');
    expect(JSON.stringify(out).length).toBeLessThan(5_000);
    const result = await h.batch([{ do: 'data', source: capture.data_ref, pipeline: [{ transform: 'count' }] }], { page: '' });
    expect(result.data[0]).toMatchObject({ value: 60, collection_source_counts: { rows_processed_by_window: [60] } });
    expect(h.dispatch.mock.calls.map(([r]) => r.action)).toEqual(['reread']);
  });

  it('reuses the returned ref in the same session after disconnect, while rejecting a different session', async () => {
    const h = harness(() => page('<article><b>Ada</b></article>'));
    const capture = await h.batch([{ do: 'collect', items: 'article', fields: { name: 'b' }, max_pages: 1 }]);
    const source = capture.tabs[0].reads[0].collection.data_ref;
    const repeated = await h.batch([{ do: 'collect', items: 'article', fields: { name: 'b' }, max_pages: 1 },
      { do: 'data', source, pipeline: [{ transform: 'pluck', field: 'name' }] }]);
    expect(repeated.tabs[0].reads[0].collection).toMatchObject({ data_ref: source, records_omitted: true });
    expect(repeated.tabs[0].reads[0].collection).not.toHaveProperty('records');
    expect(repeated.tabs[0].reads[1].data.value).toEqual(['Ada']);
    h.disconnect();
    const steps = [{ do: 'data', source, pipeline: [{ transform: 'pluck', field: 'name' }] }];
    const answer = await h.batch(steps, { page: '' });
    expect(answer.data[0].value).toEqual(['Ada']);
    await expect(h.batch(steps, { page: '' }, 'chat-b')).rejects.toThrow('unavailable');
    expect(h.dispatch).toHaveBeenCalledTimes(2);
    expect(await browserBatchReadsOnly({ input: { target: '*://*/*', steps }, manifests, dispatcher: undefined, run_id: 'later' })).toBe(true);
  });

  it('captures full read lines for processing even when the ordinary text answer is paginated', async () => {
    const h = harness(() => page(Array.from({ length: 100 }, (_, i) => `<p>Row ${i}: ${'x'.repeat(200)}</p>`).join('')));
    const read = await h.call('dom-inspect', { page: PAGE, form: 'text' });
    expect(read.complete).toBe(false);
    expect(read.data_source_complete).toBe(true);
    const answer = await h.batch([{ do: 'data', source: read.data_ref, pipeline: [{ transform: 'filter', field: 'text', operator: 'contains', value: 'Row ' },
      { transform: 'reduce', operator: 'count' }] }], { page: '' });
    expect(answer.data[0].value).toBe(100);
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('does not turn a loading or truncated read into a complete data source', async () => {
    const h = harness(() => page('<p>Partial source</p>', { truncated: true, loading: true }));
    const read = await h.call('dom-inspect', { page: PAGE, form: 'text' });
    const answer = await h.batch([{ do: 'data', source: read.data_ref, pipeline: [{ transform: 'reduce', operator: 'count' }] }], { page: '' });
    expect(answer.data[0]).toMatchObject({ source_complete: false, sources: [{ complete: false, loading: true, truncated: true }] });
  });

  it('uses the existing table command and preserves every column when labels collide or are unsafe', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['!', 'column_1', '__proto__'], rows: [['A', 'B', 'C']], truncated: false }));
    const answer = await h.batch([{ do: 'table', selector: 'table' }, { do: 'data', pipeline: [{ transform: 'slice', end: 1 }] }]);
    expect(answer.tabs[0].reads[1].data.value).toEqual([{ '!': 'A', column_1: 'B', column_3: 'C' }]);
    expect(h.dispatch.mock.calls.map(([r]) => [r.action, r.args])).toEqual([['read_table', { page: PAGE, selector: 'table' }]]);
    const repeated = await h.batch([{ do: 'table', selector: 'table' },
      { do: 'data', source: answer.tabs[0].reads[0].table.data_ref, pipeline: [{ transform: 'slice', end: 1 }] }]);
    expect(repeated.tabs[0].reads[0].table).not.toHaveProperty('rows');
    expect(repeated.tabs[0].reads[1].data.value).toEqual(answer.tabs[0].reads[1].data.value);
  });

  it('hands off before a later table command when a saved heading is duplicated', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', columns: ['Price', 'Price'],
      rows: [['$76', '$110']], truncated: false }));
    const calculation = { do: 'data', source: 'latest', pipeline: [{ transform: 'pluck', field: 'Price' }] };
    await expect(h.batch([{ do: 'table', expected_unique_headers: '["Price"]' }, calculation,
      { do: 'table', selector: '#other' }])).rejects.toMatchObject({ code: 'RECIPE_HAND_OFF' });
    expect(h.dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table']);
  });

  it('retains Unicode and punctuation headers, resolves duplicates without shadowing original keys, and queries the exact columns', async () => {
    const h = harness(() => ({ page: PAGE, url, title: '多言語',
      columns: ['姓名', '姓名', '姓名_2', '金額.含税', '', '__proto__', '!', 'column_6'],
      rows: [['阿明', 'A', 'B', '¥12.00', 'empty', 'protected', 'punctuation', 'original'],
        ['王五', 'C', 'D', '¥3.00', '', '', '', '']], truncated: false }));
    const answer = await h.batch([{ do: 'table', selector: '#records' }]);
    const table = answer.tabs[0].reads[0].table;
    expect(table.data_columns.map((column: { field: string }) => column.field))
      .toEqual(['姓名', '姓名_3', '姓名_2', '金額.含税', 'column_5', 'column_6_2', '!', 'column_6']);
    expect(table.data_hint.note).toContain('Header rows are already excluded');
    h.disconnect();
    const result = await h.batch([{ do: 'data', source: table.data_ref,
      pipeline: [{ transform: 'min_by', field: '金額.含税', value_type: 'number', format: { style: 'currency', unit: '¥' } }],
      select: ['姓名', '金額.含税'] }], { page: '' });
    expect(result.data[0].value).toEqual({ 姓名: '王五', '金額.含税': '¥3.00' });
    expect(h.dispatch).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed transforms and foreign references before the first browser effect', async () => {
    const h = harness(() => page('<p>Unused</p>'));
    await expect(h.batch([{ do: 'click', selector: 'button' }, { do: 'data', pipeline: [{ transform: 'filter', field: 'name', operator: 'typo', value: 'x' }] }])).rejects.toThrow('choice');
    await expect(h.batch([{ do: 'click', selector: 'button' }, { do: 'data', source: 'data:00000000-0000-0000-0000-000000000000', pipeline: [{ transform: 'count' }] }])).rejects.toThrow('unavailable');
    await expect(h.batch([{ do: 'click', selector: 'button' }, { do: 'data', pipeline: [{ transform: 'group_by', field: 'section',
      aggregate: { last: { operator: 'last', field: 42 } } }] }])).rejects.toThrow('group_by.aggregate');
    expect(h.dispatch).not.toHaveBeenCalled();
    h.disconnect();
    expect(await h.batch([{ do: 'data', describe: ['table.join'] }], { page: '' })).toMatchObject({ done: 1, data: [{ schemas: expect.any(Object) }] });
  });

  it('clicks the exact computed label and refuses ambiguous or other-document targets', async () => {
    let duplicate = false;
    const h = harness(request => {
      if (request.action === 'read_table') return { page: PAGE, url, title: 'Items',
        columns: ['Label', 'Amount'], rows: [['First option', '33'], ['Cheapest option', '27']], truncated: false };
      if (request.action === 'click') return { page: PAGE, url, title: 'Items', clicked: true };
      const links = '<a ref="e1" href="/first">First option</a><a ref="e2" href="/cheap">Cheapest option</a>';
      return page(links + (duplicate ? '<a ref="e3" href="/duplicate">Cheapest option</a>' : ''));
    });
    const operands = [{ do: 'table', selector: 'table' }, { do: 'data', as: 'choice', pipeline: [
      { transform: 'min_by', field: 'Amount', value_type: 'number', id: 'winner' },
      { transform: 'coalesce', values: ['$winner.Label'] },
    ] }];
    const click = (value_from: string) => ({ do: 'click', role: 'link', value_from });
    const result = await h.batch([...operands, click('$choice')]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args.ref))
      .toEqual(['e2']);
    const source = result.tabs[0].reads.find((entry: { data?: { value?: string } }) => entry.data?.value === 'Cheapest option').data.data_ref;
    duplicate = true;
    await expect(h.batch([click(source)])).rejects.toThrow('exact matches');
    await expect(h.batch([click(source)], { page: '8:OTHER' })).rejects.toThrow('different browser document');
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'click')).toHaveLength(1);
  });

  it('clicks on the uniquely retained live document and refuses when its handle changed', async () => {
    const first = 'bridge:bridge:1:FIRST', second = 'bridge:bridge:2:SECOND', secondUrl = 'https://example.com/other';
    let currentSecond = second;
    let duplicate = false;
    const h = harness(request => {
      if (request.action === 'list_tabs') return { tabs: [{ page: first, url, title: 'First' },
        { page: currentSecond, url: secondUrl, title: 'Second' }] };
      const here = request.args.page === first ? { page: first, url, price: '70' } : { page: second, url: secondUrl, price: '29' };
      if (request.action === 'read_table') return { ...here, columns: ['Address', 'Price'],
        rows: [[new URL(here.url).pathname, here.price]], title: 'Offer', truncated: false };
      if (request.action === 'click') return { ...here, clicked: true, title: 'Offer' };
      return page('<a href="/details" ref="e1">Details</a>' + (duplicate ? '<button ref="e2">Details</button>' : ''),
        { ...here, title: 'Offer' });
    });
    const captured = await h.batch([{ do: 'table', page: first }, { do: 'table', page: second }], { page: '' });
    const refs = captured.tabs.map((tab: { reads: Array<{ table: { data_ref: string } }> }) => tab.reads[0]!.table.data_ref);
    const ranked = { do: 'data', as: 'winner', pipeline: [
      { transform: 'flatten', array: refs.map((data_ref: string) => ({ data_ref })), depth: 1 },
      { transform: 'min_by', field: 'Price', value_type: 'number' },
    ] };
    const destination = { do: 'click', page_from: '$winner', page_path: ['Address'] };
    const click = { ...destination, selector: 'a' };
    await h.batch([ranked, click], { page: '' });
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args.page)).toEqual([second]);
    const label = { do: 'click', page_from: '$winner.Address', text: 'Details' };
    await h.batch([ranked, label], { page: '' });
    const clicks = () => h.dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args);
    expect(clicks()).toHaveLength(2);
    expect(clicks()[1]).toMatchObject({ page: second, ref: 'e1' });
    duplicate = true;
    await expect(h.batch([ranked, label], { page: '' })).rejects.toThrow('has 2 exact matches');
    await expect(h.batch([ranked, { ...destination, text: 'Detail' }], { page: '' })).rejects.toThrow('has no exact match');
    await expect(h.batch([ranked, { ...label, page_from: '$winner.Missing' }], { page: '' }))
      .rejects.toThrow('one retained source address');
    await expect(h.batch([ranked, ranked, label], { page: '' })).rejects.toThrow('more than one earlier step');
    currentSecond = 'bridge:bridge:2:RELOADED';
    await expect(h.batch([ranked, label], { page: '' })).rejects.toThrow('selected document changed or closed');
    expect(clicks()).toHaveLength(2);
    expect(h.dispatch.mock.calls.some(([request]) => request.action === 'open_tab')).toBe(false);
  });

  it('types prepared JSON in column order without changing cell types or accepting foreign data refs', async () => {
    const h = harness(request => request.action === 'read_table'
      ? { page: PAGE, url, title: 'Items', columns: ['Year', '$amount'], rows: [['0024', '1,250.00'], ['2025', '']],
        truncated: false }
      : { page: PAGE, url, title: 'Items', filled: true });
    const captured = await h.batch([{ do: 'table', selector: 'table' }]);
    const source = captured.tabs[0].reads[0].table.data_ref;
    const prepared = await h.batch([{ do: 'data', source, pipeline: [
      { transform: 'table.rows', columns: ['$amount', 'Year'], id: 'rows' },
      { transform: 'json_stringify', input: { cells: '$rows', delta: 0 } },
    ] }], { page: '' });
    const expected = '{"cells":[["1,250.00","0024"],["","2025"]],"delta":0}';
    expect(prepared.data[0].value).toBe(expected);
    const type = { do: 'type', selector: 'textarea', value_from: prepared.data[0].data_ref };
    await expect(h.batch([{ do: 'click', selector: 'button' }, type], {}, 'other-chat')).rejects.toThrow('unavailable');
    await expect(h.batch([{ do: 'click', selector: 'button' }, { ...type, value_from: source }])).rejects.toThrow('bounded text');
    expect(h.dispatch).toHaveBeenCalledTimes(1);
    await h.batch([type]);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills).toHaveLength(1);
    expect(fills[0]?.args.value).toBe(expected);
  });

  it('fills a precise retained text path and refuses missing, non-text and inaccessible values before a pinned write', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Dates', filled: true }));
    const prepare = { do: 'data', as: 'period', pipeline: [
      { transform: 'json_stringify', input: { stays: [{ 'start.date': '2026-12-11', end: '2026-12-13', note: '', guests: 1 }] } },
      { transform: 'json_parse' },
    ] };
    const fill = (selector: string, value_from: string, field: string) => ({
      do: 'type', selector, value_from, value_path: ['stays', 0, field],
    });
    const retained = (await h.batch([prepare], { page: '' })).data[0].data_ref;
    const click = { do: 'click', selector: '#next' };
    await expect(h.batch([click, fill('#start', retained, 'start')])).rejects.toThrow('value_path must select bounded text');
    await expect(h.batch([click, fill('#guests', retained, 'guests')])).rejects.toThrow('value_path must select bounded text');
    await expect(h.batch([click, fill('#start', retained, 'start.date')], {}, 'other-chat')).rejects.toThrow('unavailable');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.batch([prepare, fill('#start', '$period', 'start.date'), fill('#end', 'data:latest', 'end')]);
    await h.batch([fill('#note', retained, 'note')]);
    const writes = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(writes.map(request => [request.args.selector, request.args.value])).toEqual([
      ['#start', '2026-12-11'], ['#end', '2026-12-13'], ['#note', ''],
    ]);
    expect(writes.some(request => 'value_path' in request.args)).toBe(false);
  });

  it('rejects a named path on a scalar before dispatch and keeps the original scalar for other consumers', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Dates', filled: true }));
    const captured = await h.batch([{ do: 'data', pipeline: [{ transform: 'json_stringify', input: ['seed'] }] }], { page: '' });
    const prepare = { do: 'data', source: captured.data[0].data_ref, pipeline: [
      { transform: 'trim', input: ' Start ', id: 'start' },
      { transform: 'trim', input: ' End ', id: 'end' },
    ] };
    const type = (selector: string, value_from: string) => ({ do: 'type', selector, value_from });
    const first = { do: 'type', selector: '#origin', value: 'Given' };
    const last = type('#end', 'data:latest');
    await expect(h.batch([first, prepare,
      { ...type('#start', 'data:latest'), value_path: ['start'] }, last]))
      .rejects.toThrow('Data step 2 returns only its final scalar');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.batch([first, prepare, type('#start', '$start'), last]);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills.map(fill => [fill.args.selector, fill.args.value])).toEqual([
      ['#origin', 'Given'], ['#start', 'Start'], ['#end', 'End'],
    ]);
  });

  it('fills a selected field across authorized targets in the same recipe run', async () => {
    const h = harness(() => ({ page: PAGE, url: 'https://tickets.example/widget', filled: true }));
    const run = { run_id: 'sailing-run', recipe_id: 'compare-sailings', recipe_definition_sha256: 'a'.repeat(64) };
    const captured = await h.call('dom-act', { target: 'https://park.example/*', steps: [{ do: 'data', pipeline: [
      { transform: 'project', object: { requested: '2027-05-30' }, expression: '{{item}}' },
    ] }] }, 'chat-a', run);
    const fill = { target: 'https://tickets.example/*', page: PAGE,
      steps: [{ do: 'type', selector: '#date', value_from: captured.data[0].data_ref, value_path: ['requested'] }] };
    await expect(h.call('dom-act', fill, 'chat-a', { ...run, run_id: 'other-run' })).rejects.toThrow('caller scope');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.call('dom-act', fill, 'chat-a', run);
    expect(h.dispatch).toHaveBeenCalledWith(expect.objectContaining({ action: 'fill',
      args: expect.objectContaining({ selector: '#date', value: '2027-05-30' }) }));
  });

  it('retains the link from the filtered row even when labels and the URL field name collide', async () => {
    const one = 'https://example.com/first', two = 'https://example.com/second';
    const destination = { page: '12:DETAIL', url: one, title: 'First' };
    const target = 'https://example.com/*';
    let links = [{ row: 1, column: 2, url: one }, { row: 2, column: 2, url: two }];
    let truncated = false;
    const h = harness(request => {
      if (request.action === 'list_tabs') return { tabs: [destination] };
      if (request.action !== 'read_table') return page('<h1>First option</h1>', destination);
      return { page: PAGE, url, title: 'Options', columns: ['Amount', 'Details', 'link_url'],
        rows: [['33', 'View', 'leave'], ['27', 'View', 'keep']], truncated, cell_link_urls: links };
    });
    const capture = { do: 'table', selector: 'table' };
    const old = (await h.batch([capture])).tabs[0].reads[0].table;
    expect(old.cell_link_urls).toEqual(links);
    const prior = (await h.batch([{ do: 'data', source: old.data_ref, pipeline: [{ transform: 'slice', end: 2 }] }], { page: '' })).data[0];
    expect(prior.value).toEqual([{ Amount: '33', Details: 'View', link_url: 'leave' }, { Amount: '27', Details: 'View', link_url: 'keep' }]);
    const project = { do: 'data', pipeline: [{ transform: 'filter', conditions: [{ field: 'Amount', operator: 'equal', value: '27' }] }] };
    const linked = { ...capture, link_column: 'Details' };
    const result = await h.batch([linked, project]);
    expect(result.tabs[0].reads[0].table).toMatchObject({
      link_field: { column: 'Details', field: 'link_url_2', missing_rows: 0 }, data_source_complete: true,
    });
    expect(result.tabs[0].reads[1].data).toMatchObject({
      source_complete: true, value: [{ Amount: '27', Details: 'View', link_url: 'keep', link_url_2: two }],
    });
    links = links.slice(0, 1);
    const partial = await h.batch([linked, project], { target });
    const sparse = partial.tabs[0].reads[0].table;
    expect(sparse).toMatchObject({ data_source_complete: true, link_field: { missing_rows: 1 } });
    const absent = partial.tabs[0].reads[1].data;
    expect(absent).toMatchObject({
      source_complete: true, value: [{ Amount: '27', Details: 'View', link_url: 'keep', link_url_2: null }],
      sources: [{ coverage: { link_field: { field: 'link_url_2', missing_rows: 1 } } }],
    });
    const read = { do: 'read', urls_from: sparse.data_ref, url_field: 'link_url_2', form: 'text' };
    await expect(h.batch([read], { page: '', target })).rejects.toThrow('in every selected row');
    await expect(h.batch([{ ...read, urls_from: absent.data_ref }], { page: '', target })).rejects.toThrow('in every selected row');
    const selected = await h.batch([
      { do: 'data', source: sparse.data_ref, as: 'selected', pipeline: [{ transform: 'filter', field: 'Amount', operator: 'equal', value: '33' }] },
      { ...read, urls_from: '$selected' },
    ], { page: '', target });
    expect(selected.tabs.map((tab: { url: string }) => tab.url)).toEqual([one]);

    truncated = true;
    const clipped = await h.batch([linked], { target });
    expect(clipped.tabs[0].reads[0].table).toMatchObject({ data_source_complete: false, truncated: true });
  });

  it('clicks a link field on the ranked row instead of the first displayed row', async () => {
    const h = harness(request => {
      if (request.action === 'read_table') return { page: PAGE, url, title: 'Options',
        columns: ['Amount', 'View option.v2'], rows: [['33', 'First option'], ['27', 'Cheapest option']], truncated: false,
        cell_links: [{ ref: 'e1', row: 1, column: 2, label: 'First option' },
          { ref: 'e2', row: 2, column: 2, label: 'Cheapest option' }] };
      if (request.action === 'click') return { page: PAGE, url, title: 'Options', clicked: true };
      return page('<a ref="e1" href="/first">First option</a><a ref="e2" href="/cheap">Cheapest option</a>');
    });
    const capture = await h.batch([{ do: 'table', selector: 'table' }]);
    const table = capture.tabs[0].reads[0].table;
    expect(table.cell_link_note).toContain('["View option.v2"] for the single row from min_by or max_by');
    expect(table.cell_link_note).toContain('For sort use value_path:[0,"View option.v2"]');
    const compute = { do: 'data', as: 'ranked', source: table.data_ref, pipeline: [
      { transform: 'sort', field: 'Amount', direction: 'asc' },
    ] };
    const click = { do: 'click', role: 'link', value_from: '$ranked', value_path: [0, 'View option.v2'] };
    await h.batch([compute, click]);
    const refs = () => h.dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args.ref);
    expect(refs()).toEqual(['e2']);
    await expect(h.batch([compute, { ...click, value_path: [0, 'View option'] }])).rejects.toThrow('bounded text label');
    expect(refs()).toEqual(['e2']);

    const minimum = { ...compute, pipeline: [{ transform: 'min_by', field: 'Amount', value_type: 'number' }] };
    const refused = await h.batch([minimum, click]).catch((error: unknown) => error);
    const details = readBrowserFailure(refused)?.details;
    const receipt = details?.completed_data?.[0];
    expect(receipt).toMatchObject({ step: 1, kind: 'object', source_complete: true });
    expect(String(refused)).toContain(`value_from:"${receipt?.data_ref}" and value_path:["View option.v2"]`);
    const anotherDocument = await h.batch([minimum, click], { page: '8:OTHER' }).catch((error: unknown) => error);
    expect(String(anotherDocument)).toContain('must name one bounded text label');
    expect(String(anotherDocument)).not.toContain('Retry the click');
    expect(refs()).toEqual(['e2']);
    await h.batch([{ ...click, value_from: receipt?.data_ref, value_path: ['View option.v2'] }]);
    expect(refs()).toEqual(['e2', 'e2']);
  });

  it('offers and opens the cheapest eligible linked row without ranking excluded cells', async () => {
    const rows = [['09:15', '$32.00', 'Earlier'], ['10:30', '$64.00', 'First'], ['10:55', '$48.00', 'Winner']];
    const cell_links = rows.map((row, index) => ({ ref: `e${index + 1}`, row: index + 1, column: 3, label: row[2] }));
    let links = cell_links;
    const h = harness(request => {
      if (request.action === 'read_table') return { page: PAGE, url, title: 'Options',
        columns: ['Opens', 'Cost', 'Details'], rows, truncated: false, cell_links: links };
      if (request.action === 'click') return { page: PAGE, url, title: 'Options', clicked: true };
      return page(rows.map((row, index) => `<a ref="e${index + 1}" href="/detail/${index}">${row[2]}</a>`).join(''));
    });
    const guidance = async () => {
      const result = await h.batch([{ do: 'table', selector: 'table' }]);
      const guide = browserAgentGuidance({ recipe_id: 'act-on-web-page', success: true,
        output: { render: [{ type: 'json', data: result }] } });
      expect(JSON.stringify(guide).length).toBeLessThanOrEqual(1_800);
      return (guide?.options as Array<{ kind: string; steps: Record<string, unknown>[] }>).find(option => option.kind === 'rank_linked_row');
    };
    const option = await guidance();
    expect(option?.steps[1]).toMatchObject({ do: 'click', role: 'link', value_from: '$winner', value_path: ['Details'] });
    const [compute, click] = option!.steps;
    const rank = (compute!.pipeline as Record<string, unknown>[])[0];
    const result = await h.batch([{ ...compute, pipeline: [{ ...rank,
      conditions: [{ field: 'Opens', operator: 'greater_or_equal', value: '10:00' }],
    }] }, click]);
    expect(result.data[0]).toMatchObject({
      value: { Opens: '10:55', Cost: '$48.00', Details: 'Winner' }, ranking: { compared_count: 2, match_count: 1, tied: false },
    });
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'click').map(([request]) => request.args.ref)).toEqual(['e3']);
    links = cell_links.slice(0, 2);
    expect(await guidance()).toBeUndefined();
  });

  it('types independently prepared JSON from the preceding computation in the same batch', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const input = { rows: [['0024', ''], [false, 0]], comparisons: [] };
    const compute = { do: 'data', source: 'latest', pipeline: [{ transform: 'json_stringify', input }] };
    const type = { do: 'type', selector: 'textarea', value_from: 'data:latest' };
    const schema = { do: 'data', describe: ['json_stringify'] };
    await expect(h.batch([schema, type])).rejects.toThrow('needs an earlier data computation');
    await expect(h.batch([{ ...compute, pipeline: [...compute.pipeline, { transform: 'json_parse' }] }, type]))
      .rejects.toThrow('bounded text');
    expect(h.dispatch).not.toHaveBeenCalled();
    await expect(h.batch([compute, type], { page: '' })).rejects.toThrow('first browser step');
    expect(h.dispatch).not.toHaveBeenCalled();
    const result = await h.batch([compute, schema, { ...type, page: PAGE }], { page: '' });
    const prepared = result.data[0];
    expect(prepared).toMatchObject({ step: 1, sources: [], source_complete: false });
    expect(JSON.parse(prepared.value)).toEqual(input);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills.map(fill => fill.args.value)).toEqual([prepared.value]);
    expect(result.tabs[0].page).toBe(PAGE);
  });

  it('binds nested latest in JSON assembly to the selected source before filling', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const rows = (id: string, value: unknown) => ({ do: 'data', pipeline: [
      { transform: 'json_stringify', input: value },
      { transform: 'json_parse', id },
    ] });
    const decisions = [['001', 'open']];
    const newer = [['002', 'closed']];
    const input = {
      decisions: { data_ref: 'data:latest' },
      nested: [{ data_ref: 'latest' }],
      other: '$verified',
      literal: 'data:latest',
      described: { data_ref: 'data:latest', note: 'plain object' },
    };
    const producers = [rows('decisions', decisions), rows('verified', newer)];
    const selected = { do: 'data', source: '$decisions', pipeline: [{ transform: 'json_stringify', input }] };
    const fill = { do: 'type', selector: 'textarea', value_from: 'data:latest' };
    const result = await h.batch([...producers, selected, fill]);
    const value = result.data[2].value;
    expect(JSON.parse(value)).toEqual({ ...input, decisions, nested: [decisions], other: newer });
    const delivered = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(delivered.map(([request]) => request.args.value)).toEqual([value]);

    const before = h.dispatch.mock.calls.length;
    await expect(h.batch([...producers, { do: 'data', pipeline: selected.pipeline }, fill])).rejects.toThrow('operand uses "data:latest"');
    await expect(h.batch([...producers, { ...selected, pipeline: [
      { transform: 'count' }, ...selected.pipeline,
    ] }, fill])).rejects.toThrow('operand uses "data:latest"');
    expect(h.dispatch).toHaveBeenCalledTimes(before);
  });

  it('binds a named fill to the exact earlier step or retained operation', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const type = (name: string) => ({ do: 'type', selector: 'textarea', value_from: '$' + name });
    const first = { do: 'data', as: 'first', pipeline: [
      { transform: 'json_stringify', input: { rows: [['001']] } },
    ] };
    const last = { do: 'data', source: '$first', pipeline: [
      { transform: 'json_stringify', input: { rows: [['002']] }, id: 'second' },
      { transform: 'json_byte_length' },
    ] };
    await expect(h.batch([{ do: 'click', selector: '#begin' }, type('first'), first])).rejects.toThrow('earlier result');
    await expect(h.batch([first, first, type('first')])).rejects.toThrow('more than one earlier result');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.batch([first, last, type('first'), type('second')]);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills.map(fill => fill.args.value)).toEqual(['{"rows":[["001"]]}', '{"rows":[["002"]]}']);
    await expect(h.batch([type('first')])).rejects.toThrow('earlier result');
  });

  it('keeps a prepared CSV out of an observed JSON row array field before any browser effects', async () => {
    const declaration = '<p>Enter an array of rows. Each row is an array of cells in the displayed order.</p>';
    const controls = '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<button ref="e2">Create report</button>';
    let declared = true;
    const rows = [['001', '0'], ['002', '']];
    const h = harness(request => {
      if (request.action === 'read_table') return { page: PAGE, url, columns: ['Code', 'Count'], rows, truncated: false };
      if (request.action === 'fill') return { page: PAGE, url, filled: true, pasted: true };
      // The current page can withdraw the shape requirement.
      const instructions = declared ? declaration : '<p>Do not enter an array of rows. Each row is an array of cells in the displayed order.</p>';
      return page(instructions + controls, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    const result = await h.batch([{ do: 'table', selector: '#inventory' }]);
    const source = result.tabs[0].reads[0].table.data_ref;
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest', delivery: 'paste' };
    const csv = { do: 'data', source, pipeline: [{ transform: 'to_csv' }] };
    const json = { do: 'data', source, pipeline: [
      { transform: 'table.rows', columns: ['Code', 'Count'] }, { transform: 'json_stringify' },
    ] };
    const failed = await h.batch([csv, fill, { do: 'click', ref: 'e2' }]).catch(error => error);
    expect(failed).toBeInstanceOf(IngredientError);
    expect(failed.message).toContain('one JSON array of row arrays');
    expect(readBrowserFailure(failed)?.details?.batch_progress).toMatchObject({
      failed_step: 2, completed_steps: [1], effects: [],
    });
    const writes = () => h.dispatch.mock.calls.map(([request]) => request)
      .filter(request => request.action === 'fill' || request.action === 'click');
    expect(writes()).toHaveLength(0);

    await h.batch([json, fill]);
    expect(JSON.parse(writes()[0]!.args.value as string)).toEqual(rows);
    declared = false;
    await h.batch([csv, fill]);
    expect(writes()[1]?.args.value).toContain('Code,Count');
  });

  it.each(['type', 'paste'] as const)('checks a prepared object-row payload before %s into an observed positional JSON field', async delivery => {
    const format = '<p>Enter a JSON object. Each row is an array of text cells.</p><p>Record | Access</p>';
    const controls = '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<button ref="e2">Send</button>';
    let stated = true;
    const h = harness(request => request.action === 'fill'
      ? { page: PAGE, url, filled: true, ...(request.args.delivery === 'paste' ? { pasted: true } : {}) }
      : page((stated ? format : '') + controls, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    expect(h.pageReads.controlOf(PAGE, 'e1')).toMatchObject({ tag: 'textarea' });
    const access = 'Public description. '.repeat(100);
    const input = { final: [{ Access: access, Record: '007' }], supporting: [] };
    const compute = { do: 'data', pipeline: [{ transform: 'json_stringify', input }] };
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest',
      ...(delivery === 'paste' ? { delivery } : {}) };
    const plan = [compute, fill, { do: 'click', ref: 'e2' }];
    const error = await h.batch(plan).catch(reason => reason);
    expect(error).toBeInstanceOf(IngredientError);
    const details = readBrowserFailure(error)?.details;
    expect(details).toMatchObject({
      batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
      json_rows_recovery: { page: PAGE, ref: 'e1', fill_step: 2, stage: 'before_fill' },
    });
    const source = details?.json_rows_recovery?.source;
    const evidence = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    }) as Record<string, any>;
    const option = evidence.browser_guidance.options[0];
    expect(option).toMatchObject({ kind: 'prepare_ordered_json_rows', stage: 'before_fill', step: { source } });
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    const ordered = (await h.batch([option.step], { page: '' })).data[0];
    expect(JSON.parse(ordered.value)).toEqual({ final: [['007', access]], supporting: [] });
    await h.batch([{ ...fill, value_from: ordered.data_ref }]);

    // The same JSON format remains usable when the current field lacks the
    // positional-row requirement, even after an earlier observed form asked for it.
    stated = false;
    await h.batch([{ ...fill, value_from: source }]);
    const delivered = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')
      .map(([request]) => JSON.parse(request.args.value as string));
    expect(delivered).toEqual([{ final: [['007', access]], supporting: [] }, input]);
  });

  it.each(['ref', 'selector'])('checks prepared row arrays on a JSON field reached by %s after the outline is shortened', async locator => {
    const html = '<section><p>Enter a JSON object with readings and changes. Each is an array of rows. '
      + 'Each row is an array in the displayed column order. Keep the measured values from the current display.</p>'
      + '<p>Reading columns are Name, Value.</p><p>Change columns are Name, Difference.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<button ref="e2">Build</button></section>';
    const selector = '#rows';
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.args.selector === selector) return page('', { loading: false, settled: true,
        html: '<textarea id="rows" ref="e1" data-recued-selector-root></textarea>',
        selector_matches: 1, selected_index: 1 });
      return page(html, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    const serialize = (input: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input }] });
    const fill = { do: 'type', ...(locator === 'ref' ? { ref: 'e1' } : { selector }), value_from: 'data:latest' };
    const readings = [['River', '0024']];
    for (const [payload, missing] of [[{ readings }, ['changes']], [readings, ['readings', 'changes']]] as const) {
      const steps = [serialize(payload), fill, { do: 'click', ref: 'e2' }];
      const stopped = await h.batch(steps).catch(reason => reason);
      const details = readBrowserFailure(stopped)?.details;
      expect(details).toMatchObject({ batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
        json_row_mismatch: { page: PAGE, ref: 'e1', fill_step: 2, groups: [],
          named_groups: { required: ['readings', 'changes'], missing } } });
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
      expect(activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
        status: 'ok', args: { steps }, result, started_at: 1, completed_at: 2 }))
        .toMatchObject({ state: 'prepared_json_shape_mismatch', named_groups: { missing } });
    }
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    const complete = { readings, changes: [['River', 0], ['Rain', null]] };
    await h.batch([serialize(complete), fill]);
    const writes = h.dispatch.mock.calls.filter(([request]) => ['fill', 'click'].includes(request.action));
    expect(writes.map(([request]) => request.action)).toEqual(['fill']);
    expect(JSON.parse(writes[0]![0].args.value as string)).toEqual(complete);
  });

  it('checks the declared column order without typing and projects the observed columns from retained records', async () => {
    const html = '<section><p>Enter a JSON object with readings and changes. Each is an array of rows. '
      + 'Each row is an array in the displayed column order.</p><p>Reading columns are Name, Value.</p>'
      + '<p>Change columns are Name, Difference.</p><label for="rows">Report rows JSON</label>'
      + '<textarea id="rows" ref="e1"></textarea><button ref="e2">Build</button></section>';
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : page(html, { loading: false, settled: true }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const serialize = (input: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input }] });
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const submit = { do: 'click', ref: 'e2' };
    const readings = [['River', '0024']];
    const steps = [serialize({ readings, changes: [{ Difference: 0, Name: 'River', Derived: 11 },
      { Name: 'Rain', Difference: null, Derived: 14 }] }), fill, submit];
    const stopped = await h.batch(steps).catch(reason => reason);
    const details = readBrowserFailure(stopped)?.details;
    expect(details).toMatchObject({ batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
      json_rows_recovery: { page: PAGE, ref: 'e1', stage: 'before_fill', groups: [
        { key: 'readings', columns: ['Name', 'Value'], preserve: true },
        { key: 'changes', columns: ['Name', 'Difference'], omitted_columns: ['Derived'] },
      ] } });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      status: 'ok', args: { steps }, result, started_at: 1, completed_at: 2 });
    expect(recovery).toMatchObject({ state: 'ordered_rows_needed', omitted_columns: [{ key: 'changes', columns: ['Derived'] }] });
    const repair = recovery && 'next_call' in recovery ? recovery.next_call?.args.steps : undefined;
    if (!Array.isArray(repair)) throw Error('Expected a data-only repair');
    const ordered = (await h.batch(repair, { page: '' })).data[0];
    expect(JSON.parse(ordered.value)).toEqual({ readings, changes: [['River', 0], ['Rain', null]] });

    const wrong = await h.batch([serialize({ readings, changes: [{ Name: 'River', Derived: 11 }] }), fill, submit]).catch(reason => reason);
    const unproved = readBrowserFailure(wrong)?.details;
    expect(unproved).toMatchObject({ batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
      json_row_mismatch: { groups: [{ key: 'changes', problem: 'object_rows', expected_cells: 2 }] } });
    expect(unproved?.json_rows_recovery).toBeUndefined();
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    await h.batch([{ ...fill, value_from: ordered.data_ref }]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(1);
  });

  it('checks later prepared rows against a rejection on the same observed field', async () => {
    let columns = 'Record, Change, Active';
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.action === 'click') return { page: PAGE, url, clicked: true, moved: false, problem: 'Check the row schema and try again.' };
      return page('<section><p>Enter one JSON object with observations and comparisons. Each is an array of rows. '
        + 'For observations use the columns Record, Label.</p><p>For comparisons use the columns ' + columns + '.</p>'
        + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
        + '<button ref="e2">Build</button></section>', { loading: false, settled: true });
    }, 'report-turn');
    await h.batch([{ do: 'read', form: 'outline' }]);
    const observations = [['007', 'First'], ['009', 'Second']];
    const serialize = (input: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input }] });
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const submit = { do: 'click', ref: 'e2' };
    const first = { observations, comparisons: [{ Active: false, Change: 11, Record: '007' }] };
    const rejected = await h.batch([serialize(first), fill, submit]).catch(error => error);
    const firstFailure = readBrowserFailure(rejected);
    expect(firstFailure?.details.json_rows_recovery, JSON.stringify(firstFailure ?? rejected)).toMatchObject({
      stage: 'after_schema_rejection', page: PAGE, ref: 'e1',
      groups: [{ key: 'observations', preserve: true }, { key: 'comparisons', columns: ['Record', 'Change', 'Active'] }],
    });
    const newDraft = { observations, comparisons: [
      { Active: true, Change: 0, Record: '007' }, { Record: '009', Active: false, Change: null },
    ] };
    const args = { page: PAGE, steps: [serialize(newDraft), fill, submit] };
    const stopped = await h.batch(args.steps).catch(error => error);
    const details = readBrowserFailure(stopped)?.details;
    expect(details).toMatchObject({
      batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
      json_rows_recovery: { stage: 'before_fill', page: PAGE, ref: 'e1' },
    });
    expect(details?.json_rows_recovery?.source).not.toBe(readBrowserFailure(rejected)?.details.json_rows_recovery?.source);
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
      args, result, started_at: 1, completed_at: 2 });
    expect(recovery?.state).toBe('ordered_rows_needed');
    const steps = recovery && 'next_call' in recovery ? recovery.next_call?.args.steps : undefined;
    if (!Array.isArray(steps)) throw Error('Expected the checked data-only projection');
    const ordered = (await h.batch(steps, { page: '' })).data[0];
    const fixed = { observations, comparisons: [['007', 0, true], ['009', null, false]] };
    expect(JSON.parse(ordered.value)).toEqual(fixed);
    await h.batch([{ ...fill, value_from: ordered.data_ref }]);
    const mutations = () => h.dispatch.mock.calls.map(([request]) => request).filter(request => ['fill', 'click'].includes(request.action));
    expect(mutations().map(request => request.action)).toEqual(['fill', 'click', 'fill']);
    expect(JSON.parse(mutations().at(-1)!.args.value as string)).toEqual(fixed);

    await h.batch([serialize(newDraft), fill], {}, 'another-chat');
    const differentGroups = { observations: [{ Record: '007', Label: 'First' }], comparisons: newDraft.comparisons };
    await h.batch([serialize(differentGroups), fill]);
    columns = 'Record, Active, Change';
    await h.batch([serialize(newDraft), fill]);
    expect(mutations().slice(3).map(request => JSON.parse(request.args.value as string)))
      .toEqual([newDraft, differentGroups, newDraft]);
  });

  it.each(['column order', 'text cells'])('combines row blocks and reports missing columns for %s', async schema => {
    const instructions = schema === 'column order'
      ? '<p>Enter a JSON object with records and sources. Each is an array of rows. Each row is an array in the displayed column order.</p>'
        + '<p>Record columns are Record, Access, Calculation.</p><p>Source columns are Site, Finding.</p>'
      : '<p>Enter a JSON object. Each row is an array of text cells.</p>'
        + '<dl><dt>records</dt><dd>Record | Access | Calculation</dd><dt>sources</dt><dd>Site | Finding</dd></dl>';
    const html = instructions
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : request.action === 'read_table' ? { page: PAGE, url, columns: ['Record', 'Access', 'Calculation'],
        rows: [['007', 'Open', '0030']], truncated: false } : page(html, { loading: false, settled: true }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const [capture] = (await h.batch([{ do: 'table', selector: '#records' }])).tabs[0].reads;
    const ordered = (columns: string[]) => ({ do: 'data', source: capture.table.data_ref,
      pipeline: [{ transform: 'table.rows', columns, id: 'records' }] });
    const rows = [['Registry', '001'], ['Archive', '200'], ['Registry', '001'], ['Bulletin', '004']];
    const serialize = (sources: unknown) => ({ do: 'data',
      pipeline: [{ transform: 'json_stringify', input: { records: '$records', sources } }] });
    const blocks = [rows.slice(0, 2), rows.slice(2)];
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const short = [ordered(['Record', 'Access']), serialize(blocks), fill];
    const error = await h.batch(short).catch(reason => reason);
    const details = readBrowserFailure(error)?.details;
    expect(details).toMatchObject({
      batch_progress: { failed_step: 3, completed_steps: [1, 2], effects: [] },
      json_row_mismatch: {
        groups: [{ key: 'records', problem: 'wrong_width', missing_columns: ['Calculation'] },
          { key: 'sources', problem: 'non_text_cell' }],
        nested_groups: [{ key: 'sources', columns: ['Site', 'Finding'], row_count: 4 }],
      },
    });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
    const recovery = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok',
      args: { page: PAGE, steps: short }, result, started_at: 1, completed_at: 2 });
    const proposed = recovery && 'next_call' in recovery ? recovery.next_call?.args.steps : undefined;
    if (!Array.isArray(proposed)) throw Error('Expected a read-only row preparation step');
    const [prepared] = (await h.batch(proposed, { page: '' })).data;
    expect(prepared.value).toEqual({ sources: rows });
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(0);

    const full = ordered(['Record', 'Access', 'Calculation']);
    await expect(h.batch([full, serialize([rows[0], rows.slice(2)]), fill])).rejects.toThrow(/named (?:row )?arrays/u);
    await h.batch([full, serialize(blocks), fill]);
    const writes = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]![0].args.value as string)).toEqual({ records: [['007', 'Open', '0030']], sources: rows });
  });

  it('combines retained record blocks in each declared form column order', async () => {
    const html = '<p>Enter a JSON object with readings and changes. Each is an array of rows. '
      + 'Each row is an array in the displayed column order.</p><p>Reading columns are Name, Value.</p>'
      + '<p>Change columns are Name, Difference, Active.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.action !== 'read_table') return page(html, { loading: false, settled: true });
      const selector = request.args.selector;
      if (selector === '#changes') return { page: PAGE, url, truncated: false, columns: ['Active', 'Difference', 'Name'],
        rows: [['no', '0', 'River'], ['yes', '', 'Rain']] };
      return { page: PAGE, url, truncated: false, columns: ['Value', 'Name'],
        rows: selector === '#first' ? [['0024', 'River'], ['0008', 'Rain']] : [['0024', 'River']] };
    });
    const captured = await h.batch([
      { do: 'read', form: 'outline' },
      ...['#first', '#second', '#changes'].map(selector => ({ do: 'table', selector })),
    ]);
    const [first, second, changes] = captured.tabs[0].reads.flatMap((item: { table?: { data_ref: string } }) => item.table?.data_ref ?? []);
    const block = (source: string, id: string, expression: unknown = '{{item}}') => ({ do: 'data', source,
      pipeline: [{ transform: 'map', expression, id }] });
    const assembly = { do: 'data', pipeline: [
      { transform: 'project', object: { readings: ['$first', '$second'], changes: ['$changes'] }, id: 'draft' },
      { transform: 'json_stringify', input: '$draft', id: 'report' },
    ] };
    const fill = { do: 'type', ref: 'e1', value_from: 'data:$report' };
    const program = (secondExpression?: Record<string, unknown>) => [
      block(first, 'first'), block(second, 'second', secondExpression),
      block(changes, 'changes', { Name: '{{item.Name}}', Active: '{{item.Active === "yes"}}',
        Difference: '{{item.Difference === "" ? null : Number(item.Difference)}}' }),
      assembly, fill,
    ];
    const writes = () => h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    await h.batch(program());
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(writes()[0]![0].args.value as string)).toEqual({
      readings: [['River', '0024'], ['Rain', '0008'], ['River', '0024']],
      changes: [['River', 0, false], ['Rain', null, true]],
    });
    for (const row of [{ Name: '{{item.Name}}' }, { Name: '{{item.Name}}', Value: '{{item.Value}}', Extra: 'retained' }]) {
      const stopped = await h.batch(program(row)).catch(reason => reason);
      expect(readBrowserFailure(stopped)?.details).toMatchObject({
        batch_progress: { failed_step: 5, completed_steps: [1, 2, 3, 4], effects: [] },
        json_row_mismatch: { groups: expect.arrayContaining([{ key: 'readings', expected_cells: 2, problem: 'wrong_width',
          rows: [{ row: 2, cells: 1 }] }]) },
      });
    }
    expect(writes()).toHaveLength(1);
  });

  it('concatenates referenced arrays and fills an exact declared row layout', async () => {
    const html = '<p>Enter a JSON object with records and sources. Each is an array of rows. '
      + 'Each row is an array in the displayed column order.</p>'
      + '<p>Record columns are Count, Record.</p><p>Source columns are Register, Active.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const records = [['007', '0'], ['008', '18']];
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : request.action === 'read_table' ? { page: PAGE, url, columns: ['Record', 'Count'], rows: records, truncated: false }
        : page(html, { loading: false, settled: true }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const [{ table }] = (await h.batch([{ do: 'table', selector: '#records' }])).tabs[0].reads;
    const source = table.data_ref;
    const prepared = [
      { do: 'data', source, pipeline: [{ transform: 'slice', start: 0, end: 1, id: 'first' }], return: ['first'] },
      { do: 'data', source, as: 'tail', pipeline: [{ transform: 'slice', start: 1, id: 'rest' }] },
    ];
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const sources = [['Registry', false]];
    const batch = (rows: string) => h.batch([...prepared, { do: 'data', pipeline: [
      { transform: 'json_stringify', input: { records: rows, sources } },
    ] }, fill]);
    await expect(batch('$first.first.concat($tail.missing)')).rejects.toThrow(/needs that operation ID/u);
    await expect(batch('$first.first.concat($tail.rest).slice(0)')).rejects.toThrow(/named row arrays/u);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(0);
    await batch('$first.first.concat($tail.rest).concat($first.first)');
    const writes = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]![0].args.value as string)).toEqual({
      records: [['0', '007'], ['18', '008'], ['0', '007']], sources,
    });
  });

  it('unwraps only complete prepared groups at a confirmed positional JSON field', async () => {
    const html = '<p>Enter a JSON object with records and sources. Each is an array of rows. '
      + 'Each row is an array in the displayed column order.</p>'
      + '<p>Record columns are Record, Count.</p><p>Source columns are Register, Active.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : page(html, { loading: false, settled: true }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const records = [['007', 0], ['007', 0], ['008', null]];
    const sources = [['Archive', false]];
    const wrapped = { records: { array: [records.slice(0, 2), records.slice(2)] }, sources: { array: sources } };
    const batch = (input: unknown) => h.batch([
      { do: 'data', pipeline: [{ transform: 'json_stringify', input }] },
      { do: 'type', ref: 'e1', value_from: 'data:latest' },
    ]);
    const writes = () => h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    await expect(batch({ ...wrapped, sources: { array: sources, extra: '' } })).rejects.toThrow(/named row arrays/u);
    await expect(batch({ ...wrapped, sources: { array: [[['Archive']]] } })).rejects.toThrow(/named row arrays/u);
    expect(writes()).toHaveLength(0);
    await batch(wrapped);
    expect(writes()).toHaveLength(1);
    expect(JSON.parse(writes()[0]![0].args.value as string)).toEqual({ records, sources });
  });

  it('retains a prepared draft with mixed row errors and stops its fill on the observed named schema', async () => {
    const html = '<p>Enter a JSON object. Each row is an array of text cells.</p>'
      + '<dl><dt>records</dt><dd>Record | Access</dd><dt>sources</dt><dd>Site | Finding</dd></dl>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<button ref="e2">Send</button>';
    const h = harness(request => request.action === 'fill' ? { filled: true } : page(html, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const access = 'Private source evidence. '.repeat(100);
    const input = { records: [{ Record: '007', Access: access }], sources: { Site: 'Registry', Finding: 'Open' } };
    const serialize = (input: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input }] });
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const args = { page: PAGE, steps: [serialize(input), fill, { do: 'click', ref: 'e2' }] };
    const error = await h.batch(args.steps).catch(reason => reason);
    expect(error).toBeInstanceOf(IngredientError);
    const details = readBrowserFailure(error)?.details;
    const mismatch = details?.json_row_mismatch;
    expect(mismatch).toMatchObject({
      page: PAGE, ref: 'e1', fill_step: 2,
      groups: [{ key: 'records', problem: 'object_rows', expected_cells: 2 },
        { key: 'sources', problem: 'not_array', expected_cells: 2 }],
    });
    expect(details?.batch_progress).toMatchObject({ completed_steps: [1], effects: [] });
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    });
    const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2,
      status: 'ok', args, result, started_at: 1, completed_at: 2 };
    expect(activeBrowserRecovery(call)).toMatchObject({ state: 'prepared_json_shape_mismatch', ...mismatch });
    expect(JSON.stringify(activeBrowserRecovery(call))).not.toContain('Private source evidence');
    expect(readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { slug: 'dom-act', details: {
      ...details, batch_progress: { ...details?.batch_progress, effects: [{ step: 2, attempted: 1, acknowledged: 1 }] },
    } } })).toBeUndefined();

    // Positional arrays can still fail width checks without any object rows.
    const wrongWidth = await h.batch([serialize({ records: [['007']], sources: [] }), fill]).catch(reason => reason);
    expect(readBrowserFailure(wrongWidth)?.details.json_row_mismatch?.groups).toEqual([
      { key: 'records', problem: 'wrong_width', expected_cells: 2, rows: [{ row: 1, cells: 1 }] },
    ]);
    const exact = { records: [['007', access]], sources: [['Registry', 'Open']] };
    await h.batch([serialize(exact), fill]);
    const withoutSources = { records: exact.records };
    await h.batch([serialize(withoutSources), fill]);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills.map(request => JSON.parse(request.args.value as string))).toEqual([exact, withoutSources]);
  });

  it('prepares complete separately serialized groups for the observed field without replaying its fill', async () => {
    const html = '<p>Enter a JSON object with records and sources. Each is an array of rows. Each row is an array in the displayed column order.</p>'
      + '<p>Record columns are Record, Access. Source columns are Site, Finding.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea><button ref="e2">Send</button>';
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.action === 'read_table') return request.args.selector === '#records'
        ? { page: PAGE, url, columns: ['Access', 'Record'], rows: [['0', '007']], truncated: false }
        : { page: PAGE, url, columns: ['Finding', 'Site'], rows: [['open', 'Registry']], truncated: false };
      return page(html, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    const captured = await h.batch([{ do: 'table', selector: '#records' }, { do: 'table', selector: '#sources' }]);
    const [recordSource, siteSource] = captured.tabs[0].reads.map((row: { table: { data_ref: string } }) => row.table.data_ref);
    const fragment = (key: string, source: string, id: string) => ({ do: 'data', source,
      pipeline: [{ transform: 'json_stringify', input: { [key]: '$input' }, id }] });
    const records = fragment('records', recordSource, 'record_text');
    const sources = fragment('sources', siteSource, 'source_text');
    const fill = { do: 'type', ref: 'e1', value_from: 'data:$record_text' };
    const submit = { do: 'click', ref: 'e2' };
    const refused = async (fragments: unknown[], current = fill, following: unknown[] = []) => {
      const args = { page: PAGE, steps: [...fragments, current, ...following, submit] };
      const failure = await h.batch(args.steps).catch(error => error);
      const details = readBrowserFailure(failure)?.details;
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
      const call: ChatPriorToolCall = { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', args, result,
        started_at: 1, completed_at: 2 };
      return { details, continuation: checkedBrowserDataContinuation(call), recovery: activeBrowserRecovery(call) };
    };
    const { details, continuation } = await refused([records, sources]);
    expect(details).toMatchObject({
      batch_progress: { failed_step: 3, completed_steps: [1, 2], effects: [] },
      json_row_mismatch: { named_groups: { missing: ['sources'] }, retained_groups: [
        { key: 'records', columns: ['Record', 'Access'] }, { key: 'sources', columns: ['Site', 'Finding'] },
      ] },
    });
    expect(continuation?.args.steps.map(step => step.do)).toEqual(['data']);
    const [prepared] = (await h.batch(continuation!.args.steps, { page: '' })).data;
    const expected = { records: [['007', '0']], sources: [['Registry', 'open']] };
    expect(JSON.parse(prepared.value)).toEqual(expected);

    const [savedRecords, savedSources] = (await h.batch([records, sources], { page: '' })).data;
    const carried = { ...fill, value_from: savedRecords.data_ref };
    const next = { ...fill, value_from: savedSources.data_ref };
    const earlier = [await refused([sources], carried), await refused([], carried, [next])];
    expect(earlier.map(item => item.recovery?.state)).toEqual(['prepared_json_fragments_available', 'prepared_json_fragments_available']);
    for (const failed of earlier) {
      const proof = failed.details?.json_row_mismatch?.retained_groups;
      expect(proof?.[0]).toMatchObject({ key: 'records', data_ref: savedRecords.data_ref });
      const action = failed.recovery && 'next_call' in failed.recovery ? failed.recovery.next_call : undefined;
      const parsed = parseBrowserActSteps(action?.args.steps);
      if (!parsed.ok) throw Error(parsed.error);
      expect(parsed.steps.map(step => step.do)).toEqual(['data']);
      const [merged] = (await h.batch([...parsed.steps], { page: '' })).data;
      expect(JSON.parse(merged.value)).toEqual(expected);
    }
    expect((await refused([], carried, [{ ...next, ref: 'e2' }])).recovery?.state).not.toBe('prepared_json_fragments_available');

    const ordered = (source: string, key: string, columns: string[]) => ({ do: 'data', source, pipeline: [
      { transform: 'table.rows', columns, id: 'ordered' },
      { transform: 'json_stringify', input: { [key]: '$ordered' } },
    ] });
    const [orderedRecords, orderedSources] = (await h.batch([
      ordered(recordSource, 'records', ['Record', 'Access']), ordered(siteSource, 'sources', ['Site', 'Finding']),
    ], { page: '' })).data;
    const paired = await refused([], { ...fill, value_from: orderedRecords.data_ref }, [{ ...fill, value_from: orderedSources.data_ref }]);
    expect(paired.details?.json_row_mismatch?.retained_groups).toEqual([
      { key: 'records', data_ref: orderedRecords.data_ref }, { key: 'sources', data_ref: orderedSources.data_ref },
    ]);
    expect(paired.recovery?.state).toBe('prepared_json_fragments_available');
    const duplicate = fragment('sources', siteSource, 'another_source');
    const incomplete = { ...sources, pipeline: [
      { transform: 'map', expression: { Site: '{{item.Site}}' }, id: 'projected' },
      { transform: 'json_stringify', input: { sources: '$projected' }, id: 'source_text' },
    ] };
    for (const fragments of [[records], [records, sources, duplicate], [records, incomplete]]) {
      const refusedPlan = await refused(fragments);
      expect(refusedPlan.details?.json_row_mismatch).toBeDefined();
      expect(refusedPlan.continuation).toBeUndefined();
    }
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread', 'read_table'].includes(request.action))).toBe(true);
    await h.batch([{ ...fill, value_from: prepared.data_ref }]);
    const writes = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(writes.map(request => JSON.parse(request.args.value as string))).toEqual([expected]);
  });

  it('recovers appended rows when the group serializers select the starting arrays', async () => {
    const html = '<p>Enter a JSON object with records and sources. Each is an array of rows. Each row is an array in the displayed column order.</p>'
      + '<p>Record columns are Record, Access. Source columns are Site, Finding.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea><button ref="e2">Send</button>';
    const rows = [['007', 'open'], ['008', 'closed'], ['009', 'pending'], ['East', 'confirmed'], ['West', 'delayed']];
    const recordColumns = ['Record', 'Access'], sourceColumns = ['Site', 'Finding'];
    const h = harness(request => {
      if (request.action === 'read_table') {
        const index = Number(String(request.args.selector).slice(2));
        return { page: PAGE, url, columns: index < 3 ? recordColumns : sourceColumns, rows: [rows[index]], truncated: false };
      }
      return page(html, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    const captured = await h.batch(rows.map((_, index) => ({ do: 'table', selector: '#t' + index })));
    const inputs = captured.tabs[0].reads.map((read: { table: { data_ref: string } }, index: number) => ({
      do: 'data', source: read.table.data_ref, as: 'input_' + index,
      pipeline: [{ transform: 'table.rows', columns: index < 3 ? recordColumns : sourceColumns }],
    }));
    const fragment = (key: string, start: number, others: number[]) => ({
      do: 'data', source: '$input_' + start, as: key + '_json',
      pipeline: [...others.map(index => ({ transform: 'concat', other: '$input_' + index })),
        { transform: 'json_stringify', input: { [key]: '$input' } }],
    });
    const records = fragment('records', 0, [1, 2]), sources = fragment('sources', 3, [4]);
    const fill = { do: 'type', ref: 'e1', value_from: '$records_json' };
    const submit = { do: 'click', ref: 'e2' };
    const refused = async (steps: unknown[], failed_step: number) => {
      const args = { page: PAGE, steps: [...steps, fill, submit] };
      const failure = await h.batch(args.steps).catch(error => error);
      const details = readBrowserFailure(failure)?.details;
      expect(details?.batch_progress).toMatchObject({ failed_step, effects: [],
        completed_steps: steps.map((_, index) => index + 1) });
      const call: ChatPriorToolCall = { tier: 2, tool_name: 'recued-core/act-on-web-page', status: 'ok', args,
        result: projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
          errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] }),
        started_at: 1, completed_at: 2 };
      return { details, continuation: checkedBrowserDataContinuation(call) };
    };
    const full = await refused([...inputs, records, sources], 8);
    const proof = full.details?.json_rows_recovery;
    const retained = full.details?.completed_data?.map(result => result.data_ref);
    expect(proof?.groups).toEqual([
      { key: 'records', columns: recordColumns, retained_rows: retained?.slice(0, 3) },
      { key: 'sources', columns: sourceColumns, retained_rows: retained?.slice(3, 5) },
    ]);
    expect(full.continuation?.args.steps.map(step => step.do)).toEqual(['data']);
    const [corrected] = (await h.batch(full.continuation!.args.steps, { page: '' })).data;
    expect(JSON.parse(corrected.value)).toEqual({ records: rows.slice(0, 3), sources: rows.slice(3) });

    const single = await refused([...inputs.slice(0, 4), records, fragment('sources', 3, [])], 7);
    expect(single.details?.json_rows_recovery?.groups).toMatchObject([
      { key: 'records', retained_rows: Array(3).fill(expect.stringMatching(/^data:/u)) },
      { key: 'sources', retained_rows: [expect.stringMatching(/^data:/u)] },
    ]);
    const [partial] = (await h.batch(single.continuation!.args.steps, { page: '' })).data;
    expect(JSON.parse(partial.value)).toEqual({ records: rows.slice(0, 3), sources: rows.slice(3, 4) });

    const distinctBranch = { ...records, pipeline: [records.pipeline[0],
      { ...records.pipeline[1], array: '$input' }, records.pipeline[2]] };
    const guarded = await refused([...inputs, distinctBranch, sources], 8);
    expect(guarded.details?.json_rows_recovery).toBeUndefined();
    expect(guarded.details?.json_row_mismatch).toBeDefined();
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread', 'read_table'].includes(request.action))).toBe(true);
  });

  it('types a retained row object only in the confirmed JSON field and repairs its original rows', async () => {
    const format = '<p>Enter one JSON object containing two named arrays of rows. Each row is an array of text cells.</p>'
      + '<dl><dt>records</dt><dd>Record | Access</dd><dt>sources</dt><dd>Site | Finding</dd></dl>';
    const controls = '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<label for="notes">Notes</label><textarea id="notes" ref="e2"></textarea>';
    let stated = true;
    const h = harness(request => request.action === 'fill' ? { page: PAGE, url, filled: true }
      : page((stated ? format : '') + controls, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const raw = (input: unknown) => ({ do: 'data', pipeline: [
      { transform: 'json_stringify', input }, { transform: 'json_parse', id: 'draft_object' },
    ] });
    const fill = { do: 'type', ref: 'e1', value_from: '$draft_object' };
    const records = [['007', '1,250.00']];
    const expected = { records, sources: [['Registry', 'Open']] };
    const proposed = { ...expected, records: [{ Access: records[0]![1], Record: records[0]![0] }] };
    const stopped = await h.batch([raw(proposed), fill]).catch(reason => reason);
    const details = readBrowserFailure(stopped)?.details;
    expect(details).toMatchObject({ batch_progress: { failed_step: 2, completed_steps: [1], effects: [] },
      json_rows_recovery: { page: PAGE, ref: 'e1', source_kind: 'object' },
      completed_data: [expect.objectContaining({ step: 1, kind: 'object' })] });
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
    }) as Record<string, any>;
    const step = result.browser_guidance.options[0].step;
    const fixed = (await h.batch([step], { page: '' })).data[0];
    expect(JSON.parse(fixed.value)).toEqual(expected);

    await h.batch([raw(expected), fill]);
    const kept = (await h.batch([raw(expected)], { page: '' })).data[0].data_ref;
    await expect(h.batch([{ ...fill, ref: 'e2', value_from: kept }])).rejects.toThrow('bounded text');
    stated = false;
    await expect(h.batch([{ ...fill, value_from: kept }])).rejects.toThrow('explicitly ask for named JSON arrays');
    const fills = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(fills.map(([request]) => JSON.parse(request.args.value as string))).toEqual([expected]);
  });

  it('checks a concat draft against all complete matching row blocks and its authored tail', async () => {
    const html = '<p>Enter a JSON object with records and sources. Each is an array of rows. Each row is an array in the displayed column order.</p>'
      + '<p>Record columns are Record, Access. Source columns are Site, Finding.</p>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea><button ref="e2">Send</button>';
    const observed = [
      { columns: ['Access', 'Record'], rows: [['Public', '007']] },
      { columns: ['Access', 'Record'], rows: [['Open', '008']] },
      { columns: ['Access', 'Record'], rows: [['Blocked', '009']] },
      { columns: ['Finding', 'Site'], rows: [['Found', 'Registry']] },
      { columns: ['Finding', 'Site'], rows: [['None', 'Index']] },
    ];
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.action === 'read_table') {
        const index = Number(String(request.args.selector).slice(5));
        return { page: PAGE, url, ...observed[index]!, truncated: false };
      }
      return page(html, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    const captured = await h.batch(observed.map((_, i) => ({ do: 'table', selector: '#part' + i })));
    const ids = ['row_one', 'row_two', 'row_three', 'source_one', 'source_two'];
    const ordered = captured.tabs[0].reads.map((row: { table: { data_ref: string } }, i: number) => ({ do: 'data',
      source: row.table.data_ref, as: ids[i], pipeline: [{ transform: 'table.rows',
        columns: i < 3 ? ['Record', 'Access'] : ['Site', 'Finding'] }] }));
    // Named rows are a second supported representation of the exact columns.
    ordered[1] = { ...ordered[1], pipeline: [{ transform: 'slice', start: 0, end: 1 }] };
    const concat = (other: unknown) => ({ transform: 'concat', other });
    const assemble = (recordTail: unknown = '$row_three') => ({ do: 'data', pipeline: [
      { transform: 'project', object: { records: concat(concat(recordTail)), sources: concat('$source_two') }, id: 'report' },
      { transform: 'json_stringify', input: '$report', id: 'submitted' },
    ] });
    const fill = { do: 'type', ref: 'e1', value_from: 'data:$submitted' };
    const submit = { do: 'click', ref: 'e2' };
    const refuse = async (prefix: unknown[], assembly = assemble()) => {
      const args = { page: PAGE, steps: [...prefix, assembly, fill, submit] };
      const error = await h.batch(args.steps).catch(reason => reason);
      expect(error).toBeInstanceOf(IngredientError);
      const details = readBrowserFailure(error)?.details;
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false, errors: [
        { code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details },
      ] });
      const call: ChatPriorToolCall = { tier: 2, tool_name: 'recued-core/act-on-web-page', args, status: 'ok', result,
        started_at: 1, completed_at: 2 };
      return { details, recovery: activeBrowserRecovery(call), continuation: checkedBrowserDataContinuation(call) };
    };
    const state = await refuse(ordered);
    const [a, b, c, d, e] = state.details?.completed_data ?? [];
    expect(state.details).toMatchObject({ batch_progress: { failed_step: 7, effects: [] }, json_rows_recovery: {
      stage: 'before_fill', groups: [
        { key: 'records', columns: ['Record', 'Access'], retained_rows: [a?.data_ref, b?.data_ref, c?.data_ref] },
        { key: 'sources', columns: ['Site', 'Finding'], retained_rows: [d?.data_ref, e?.data_ref] },
      ],
    } });
    const steps = state.continuation?.args.steps;
    expect(steps).toHaveLength(1);
    const [prepared] = (await h.batch(steps!, { page: '' })).data;
    const expected = { records: [['007', 'Public'], ['008', 'Open'], ['009', 'Blocked']],
      sources: [['Registry', 'Found'], ['Index', 'None']] };
    expect(JSON.parse(prepared.value)).toEqual(expected);

    const rejected = [
      await refuse(ordered.filter((_: unknown, index: number) => index !== 1)),
      await refuse(ordered, assemble('$row_one')),
      await refuse([{ ...ordered[0], pipeline: [{ transform: 'table.rows', columns: ['Access', 'Record'] }] }, ...ordered.slice(1)]),
      await refuse(ordered, assemble({ transform: 'map', array: '$row_three', expression: '{{item}}' })),
    ];
    for (const result of rejected) {
      expect(result.recovery).toMatchObject({ state: 'prepared_json_shape_mismatch', groups: [
        { key: 'records', problem: 'not_array', missing_concat_inputs: 2 },
        { key: 'sources', problem: 'not_array', missing_concat_inputs: 1 },
      ] });
      expect(result.continuation).toBeUndefined();
    }
    expect(h.dispatch.mock.calls.every(([request]) => request.action !== 'fill' && request.action !== 'click')).toBe(true);
    await h.batch([{ ...fill, value_from: prepared.data_ref }]);
    const writes = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(writes.map(([request]) => JSON.parse(request.args.value as string))).toEqual([expected]);
  });

  it('offers a data-only repair for mixed cell arrays, named rows, and nested concatenation', async () => {
    const html = '<p>Enter a JSON object. Each row is an array of text cells.</p>'
      + '<dl><dt>anchor</dt><dd>Record | Access</dd><dt>verified</dt><dd>Record | Access</dd>'
      + '<dt>sources</dt><dd>Site | Finding</dd></dl>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const h = harness(request => request.action === 'fill' ? { filled: true } : page(html, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const anchor = [['008', '{{item.literal}}'], ['007', '']];
    const first = [['Registry', '{{item.literal}}'], ['Registry', '{{item.literal}}']];
    const second = [['Index', 'Blocked']];
    const verified = [{ Access: 'Public', State: 'open', Record: '007' }];
    const capture = (name: string, input: unknown[]) => ({ do: 'data', as: name, pipeline: [
      { transform: 'json_stringify', input }, { transform: 'json_parse' },
    ] });
    const draft = (sources: unknown, rows: Record<string, string>[] = verified) => ({ do: 'data', source: '$first_rows', pipeline: [
      { transform: 'project', object: { anchor, verified: rows, sources }, expression: '{{item}}', id: 'draft' },
      { transform: 'json_stringify', input: '$draft' },
    ] });
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const prepare = [capture('first_rows', first), capture('second_rows', second)];
    const refused = async (sources: unknown, rows?: Record<string, string>[], inputs = prepare) => {
      const args = { page: PAGE, steps: [...inputs, draft(sources, rows), fill] };
      const error = await h.batch(args.steps).catch(reason => reason);
      expect(error).toBeInstanceOf(IngredientError);
      const details = readBrowserFailure(error)?.details;
      expect(details?.batch_progress, error.message).toMatchObject({ completed_steps: [1, 2, 3], effects: [] });
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
      });
      return { details, result, recovery: activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page',
        tier: 2, status: 'ok', args, result, started_at: 1, completed_at: 2 }) };
    };

    const concat = (input: unknown, other: unknown) => ({ transform: 'array.concat', input, other });
    const mixtures = [
      { sources: { transform: 'array.concat', other: ['$first_rows', '$second_rows'] }, ordered: [...first, ...second] },
      { sources: { transform: 'array.concat', array: '$first_rows', other: '$second_rows' }, ordered: [...first, ...second] },
      { sources: concat('$first_rows', concat('$second_rows', '$first_rows')), ordered: [...first, ...second, ...first] },
      { sources: concat(concat('$second_rows', ['$first_rows', '$second_rows']), '$first_rows'), ordered: [...second, ...first, ...second, ...first],
        inputs: [capture('first_rows', first.map(([Site, Finding]) => ({ Finding, Site }))), prepare[1]!] },
      { sources: concat('$first_rows', concat('$second_rows', '$first_rows')), ordered: [...first, ...second, ...first],
        inputs: [capture('first_rows', first.map(([Site, Finding]) => ({ Finding, Site }))),
          capture('second_rows', second.map(([Site, Finding]) => ({ Site, Finding })))] },
      { sources: { transform: 'array.concat', input: ['$first_rows', '$second_rows', '$first_rows'] }, ordered: [...first, ...second, ...first],
        inputs: [capture('first_rows', first.map(([Site, Finding]) => ({ Finding, Site }))),
          capture('second_rows', second.map(([Site, Finding]) => ({ Site, Finding })))] },
    ];
    for (const { sources, ordered, inputs } of mixtures) {
      const { details, result, recovery } = await refused(sources, undefined, inputs);
      expect(details?.json_rows_recovery?.stage).toBe('before_fill');
      expect(recovery, JSON.stringify(result)).toMatchObject({ state: 'ordered_rows_needed',
        omitted_columns: [{ key: 'verified', columns: ['State'] }] });
      const steps = recovery?.next_call?.args.steps;
      if (!Array.isArray(steps)) throw new Error('Expected a checked data-only recovery.');
      const fixed = (await h.batch(steps, { page: '' })).data[0];
      expect(JSON.parse(fixed.value)).toEqual({ anchor, verified: [['007', 'Public']], sources: ordered });
      await h.batch([{ ...fill, value_from: fixed.data_ref }]);
    }

    const invalid = [
      await refused({ transform: 'array.concat', other: ['$first_rows', '$second_rows'], dedupe_by: ['Site'] }),
      await refused({ transform: 'array.concat', other: ['$first_rows', [['Index']]] }),
      await refused({ transform: 'array.concat', other: ['$first_rows', '$second_rows'] },
        [{ ...verified[0]!, record: '008' }]),
      await refused(concat('$first_rows', concat('$second_rows', [['Index']]))),
      await refused(concat('$first_rows', { ...concat('$second_rows', '$first_rows'), dedupe_by: ['Site'] })),
      await refused({ transform: 'array.concat', input: ['$first_rows', { transform: 'map', array: '$second_rows', expression: '{{item}}' }] }),
      await refused({ transform: 'array.concat', input: ['$first_rows', [['Index']]] }),
    ];
    expect(invalid.map(result => result.recovery?.state)).toEqual(Array(invalid.length).fill('prepared_json_shape_mismatch'));
    const writes = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(writes.map(([request]) => JSON.parse(request.args.value as string)))
      .toEqual(mixtures.map(({ ordered }) => ({ anchor, verified: [['007', 'Public']], sources: ordered })));
  });

  it('projects overwide prepared rows using the exact retained member binding', async () => {
    const html = '<p>Enter a JSON object. Each row is an array of text cells.</p>'
      + '<dl><dt>records</dt><dd>Record | Access</dd></dl>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const h = harness(request => request.action === 'fill' ? { filled: true } : page(html, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const capture = (as: string, columns: string[], input: unknown) => ({ do: 'data', as, pipeline: [
      { transform: 'json_stringify', input }, { transform: 'json_parse' }, { transform: 'table.rows', columns },
      { transform: 'map', expression: ['Appendix', '{{item[0]}}', '{{item[1]}}'] },
    ] });
    const wide = capture('wide', ['Access', 'Record'], [{ Access: 'Public', Record: '007' }]);
    const conflicting = capture('other', ['Record', 'Access'], [{ Access: '007', Record: 'Public' }]);
    const fill = { do: 'type', ref: 'e1', value_from: 'data:latest' };
    const refuse = async (records: unknown, extra?: typeof conflicting) => {
      const cases = { do: 'data', ...(extra ? { source: '$other' } : {}), pipeline: [
        { transform: 'project', object: { original: records }, expression: { records: '{{item.original}}' } },
        { transform: 'json_stringify' },
      ] };
      const steps = [wide, ...(extra ? [extra] : []), cases, fill];
      const error = await h.batch(steps).catch(reason => reason);
      expect(error).toBeInstanceOf(IngredientError);
      const details = readBrowserFailure(error)?.details;
      expect(details?.batch_progress?.effects).toEqual([]);
      const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
        errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }],
      });
      return { details, recovery: activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
        status: 'ok', args: { page: PAGE, steps }, result, started_at: 1, completed_at: 2 }) };
    };

    const { details, recovery } = await refuse('$wide', conflicting);
    expect(recovery?.state).toBe('ordered_rows_needed');
    expect(details?.json_rows_recovery?.groups).toEqual([{ key: 'records', columns: ['Record', 'Access'],
      positional_source: details?.completed_data?.find(row => row.step === 1)?.data_ref }]);
    const steps = recovery?.next_call?.args.steps;
    if (!Array.isArray(steps)) throw new Error('Expected a checked data-only recovery.');
    const fixed = (await h.batch(steps, { page: '' })).data[0];
    expect(JSON.parse(fixed.value)).toEqual({ records: [['007', 'Public']] });

    expect((await refuse([['Appendix', 'Public', '007']])).recovery?.state).toBe('prepared_json_shape_mismatch');
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(0);
    await h.batch([{ ...fill, value_from: fixed.data_ref }]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(1);
  });

  it('checks a selector-based prepared draft against the exact matched JSON field', async () => {
    const html = '<p>Enter a JSON object. Each row is an array of text cells.</p>'
      + '<dl><dt>records</dt><dd>Record | Access</dd></dl>'
      + '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>';
    const selector = 'main > textarea#rows';
    const field = '<textarea id="rows" ref="e1" data-recued-selector-root></textarea>';
    let selected = { html: field, selector_matches: 1, selected_index: 1 };
    const h = harness(request => request.action === 'fill' ? { filled: true }
      : request.args.selector === selector ? { ...page('', { loading: false }), ...selected }
        : page(html, { loading: false }));
    await h.batch([{ do: 'read', form: 'outline' }]);
    const serialize = (records: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input: { records } }] });
    const fill = { do: 'type', selector, value_from: 'data:latest' };
    const bad = serialize('{{table.rows($records)}}');
    const error = await h.batch([bad, fill, { do: 'click', selector: '#send' }]).catch(reason => reason);
    expect(readBrowserFailure(error)?.details).toMatchObject({
      batch_progress: { completed_steps: [1], failed_step: 2, effects: [] },
      json_row_mismatch: { page: PAGE, ref: 'e1', fill_step: 2,
        groups: [{ key: 'records', problem: 'not_array', expected_cells: 2 }] },
    });
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    expect(h.dispatch.mock.calls.some(([request]) => request.args.selector === selector)).toBe(true);

    await h.batch([serialize([['007', 'Open']]), fill]);
    expect(h.dispatch.mock.calls.find(([request]) => request.action === 'fill')?.[0])
      .toMatchObject({ args: { selector, value: '{"records":[["007","Open"]]}' } });

    // An unrelated field or an ambiguous capture cannot supply this field's schema.
    selected = { ...selected, html: field.replace('ref="e1"', 'ref="e9"') };
    await h.batch([bad, fill]);
    selected = { ...selected, html: field, selector_matches: 2 };
    await h.batch([bad, fill]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(3);
  });

  it('checks the current selected JSON field after the kept controls expire and orders verified concat parts', async () => {
    const controls = '<label for="rows">Report rows JSON</label><textarea id="rows" ref="e1"></textarea>'
      + '<button id="send" ref="e2">Build</button>';
    const schema = '<p>Enter a JSON object with readings and changes. Each is an array of rows. '
      + 'Each row is an array in the displayed column order.</p>'
      + '<p>Reading columns are Name, Value.</p><p>Change columns are Name, Difference.</p>';
    let shown = false;
    const h = harness(request => {
      if (request.action === 'fill') return { page: PAGE, url, filled: true };
      if (request.args.selector === '#rows') return page('', { loading: false, settled: true,
        html: '<textarea id="rows" ref="e1" data-recued-selector-root></textarea>', selector_matches: 1, selected_index: 1 });
      return page((shown ? schema : '') + controls, { loading: false, settled: true });
    });
    await h.batch([{ do: 'read', form: 'outline' }]);
    h.pageReads.markChanged(PAGE);
    expect(h.pageReads.controls(PAGE)).toBeUndefined();
    shown = true;
    const capture = (as: string, input: unknown[]) => ({ do: 'data', as, pipeline: [
      { transform: 'json_stringify', input }, { transform: 'json_parse' },
    ] });
    const inputs = [capture('first', [{ Value: '007', Name: 'River' }]),
      capture('second', [['River', 0], ['River', 0]]), capture('change', [{ Difference: null, Name: 'Lake' }])];
    const fill = { do: 'type', selector: '#rows', value_from: '$draft' };
    const readings = { array: ['$first', '$second'], apply: 'array.concat' };
    const changes = { array: ['$change'], apply: 'array.concat' };
    const draft = (input: unknown) => ({ do: 'data', pipeline: [{ transform: 'json_stringify', input, id: 'draft' }] });
    const steps = [...inputs, draft({ readings, changes }), fill, { do: 'click', selector: '#send' }];
    const failed = await h.batch(steps).catch(error => error);
    const details = readBrowserFailure(failed)?.details;
    expect(details).toMatchObject({
      batch_progress: { failed_step: 5, completed_steps: [1, 2, 3, 4], effects: [] },
      json_rows_recovery: { ref: 'e1', stage: 'before_fill',
        groups: [{ key: 'readings', columns: ['Name', 'Value'], concatenate: { parts: [
          { path: '.array[0]', columns: ['Name', 'Value'] }, '.array[1]',
        ] } }, { key: 'changes', columns: ['Name', 'Difference'], concatenate: { parts: [
          { path: '.array[0]', columns: ['Name', 'Difference'] },
        ] } }] },
    });
    expect(h.dispatch.mock.calls.every(([request]) => ['inspect', 'reread'].includes(request.action))).toBe(true);
    const result = projectBrowserAgentEvidence({ recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: 'DOM_CHECK_FAILED', source: { ingredient_slug: 'dom-act' }, details }] });
    const offered = activeBrowserRecovery({ tool_name: 'recued-core/act-on-web-page', tier: 2,
      status: 'ok', args: { steps }, result, started_at: 1, completed_at: 2 });
    expect(offered).toMatchObject({ state: 'ordered_rows_needed' });
    const repair = (offered as { next_call: { args: { steps: unknown[] } } }).next_call.args.steps;
    const fixed = (await h.batch(repair, { page: '' })).data[0];
    const expected = { readings: [['River', '007'], ['River', 0], ['River', 0]], changes: [['Lake', null]] };
    expect(JSON.parse(fixed.value)).toEqual(expected);
    await h.batch([{ ...fill, value_from: fixed.data_ref }]);

    const invalid = await h.batch([...inputs,
      draft({ readings: { ...readings, dedupe_by: ['Name'] }, changes }), fill]).catch(error => error);
    expect(readBrowserFailure(invalid)?.details).toMatchObject({
      batch_progress: { failed_step: 5, effects: [] },
      json_row_mismatch: { groups: [{ key: 'readings', problem: 'not_array' }, { key: 'changes', problem: 'not_array' }] },
    });
    const writes = h.dispatch.mock.calls.filter(([request]) => request.action === 'fill');
    expect(writes.map(([request]) => JSON.parse(request.args.value as string))).toEqual([expected]);
  });

  it('offers a data-only projection of retained text before any fill is sent', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const input = { rows: [['007', ''], [false, 0]] };
    const compute = { do: 'data', pipeline: [
      { transform: 'json_stringify', input, id: 'serialized' },
      { transform: 'project', object: { outer: { 'report.text': '$serialized' } }, expression: '{{item}}', id: 'wrapper' },
    ], return: ['wrapper'] };
    const fill = { do: 'type', selector: 'textarea', value_from: 'data:latest' };
    const click = { do: 'click', selector: 'button' };
    const error = await h.batch([compute, fill, click]).catch(reason => reason);
    const details = readBrowserFailure(error)?.details;
    const kept = details?.completed_data?.[0];
    const repair = { failed_step: 2, source: kept?.data_ref, expression: '{{item["wrapper"]["outer"]["report.text"]}}' };
    expect(details).toMatchObject({ prepared_text_recovery: repair,
      batch_progress: { failed_step: 2, completed_steps: [1], effects: [] } });
    const result = projectBrowserAgentEvidence({
      recipe_id: 'act-on-web-page', success: false,
      errors: [{ code: error.code, message: error.message, source: { ingredient_slug: 'dom-act' }, details }],
    }) as Record<string, any>;
    const option = result.browser_guidance.options[0];
    expect(option).toMatchObject({ kind: 'extract_prepared_text', failed_step: 2, step: {
      do: 'data', source: repair.source, pipeline: [{ transform: 'project', expression: repair.expression }],
    } });
    expect(h.dispatch).not.toHaveBeenCalled();
    await expect(h.batch([option.step], { page: '' }, 'other-chat')).rejects.toThrow('unavailable');
    const extracted = await h.batch([option.step], { page: '' });
    expect(extracted.data[0]).toMatchObject({ kind: 'string', value: JSON.stringify(input) });
    expect(h.dispatch).not.toHaveBeenCalled();

    const earlier = { ...fill, value_from: repair.source };
    const refusedEarlier = await h.batch([click, earlier]).catch(reason => reason);
    expect(readBrowserFailure(refusedEarlier)?.details.prepared_text_recovery).toEqual(repair);
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.batch([{ ...fill, value_from: extracted.data[0].data_ref }]);
    expect(h.dispatch.mock.calls.filter(([request]) => request.action === 'fill').map(([request]) => request.args.value))
      .toEqual([JSON.stringify(input)]);
  });

  it('leaves a choice of retained text fields unresolved', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const prepared = await h.batch([{ do: 'data', pipeline: [
      { transform: 'json_stringify', input: { report: 1 }, id: 'report' },
      { transform: 'json_stringify', input: { ledger: 2 }, id: 'ledger' },
    ], return: ['report', 'ledger'] }], { page: '' });
    const error = await h.batch([{ do: 'type', selector: 'textarea',
      value_from: prepared.data[0].data_ref }]).catch(reason => reason);
    expect(error).toMatchObject({ code: 'DOM_CHECK_FAILED', message: expect.stringContaining('bounded text') });
    expect(readBrowserFailure(error)?.details.prepared_text_recovery).toBeUndefined();
    expect(h.dispatch).not.toHaveBeenCalled();
  });

  it('types prepared text at a separate site in the same recipe run and rejects another run before dispatch', async () => {
    const h = harness(() => ({ page: PAGE, url, title: 'Items', filled: true }));
    const run = { recipe_id: 'prepare-report', recipe_definition_sha256: 'definition-a', run_id: 'run-a' };
    const prepared = await h.call('dom-act', { target: 'https://source.example/*', page: '', steps: [{ do: 'data',
      pipeline: [{ transform: 'json_stringify', input: { rows: [['001', 'open']] } }] }] }, 'chat-a', run);
    const type = { do: 'type', selector: 'textarea', value_from: prepared.data[0].data_ref };
    const destination = { target: 'https://example.com/*', page: PAGE, steps: [type] };
    await expect(h.call('dom-act', destination, 'chat-a', { ...run, run_id: 'run-b' })).rejects.toThrow('unavailable');
    expect(h.dispatch).not.toHaveBeenCalled();
    await h.call('dom-act', destination, 'chat-a', run);
    const fills = h.dispatch.mock.calls.map(([request]) => request).filter(request => request.action === 'fill');
    expect(fills.map(fill => fill.args.value)).toEqual(['{"rows":[["001","open"]]}']);
  });

  it('bounds schema-only batch output without requiring a browser', async () => {
    const h = harness(() => page('Unused')); h.disconnect();
    const answer = await h.batch(new Array(20).fill({ do: 'data', describe: ['table.map', 'table.join', 'table.aggregate', 'table.sort', 'filter', 'map'] }), { page: '' });
    expect(JSON.stringify(answer).length).toBeLessThan(60_000);
    expect(answer.data.some((item: Record<string, unknown>) => item.value_omitted === true)).toBe(true);
    expect(h.dispatch).not.toHaveBeenCalled();
  });
});

it('keeps loading entries incomplete while showing the captured unchecked state', async () => {
  const h = harness(() => page('<main><input ref="e1" type="password">'
    + '<input ref="e2" type="checkbox" aria-label="Complete"><ul><li>Observed row</li></ul></main>', { loading: true }));
  const result = await h.batch([{ do: 'read', data_format: 'entries' }]);
  const first = result.tabs[0].reads[0];
  expect(first).toMatchObject({ complete: false, data_source_complete: false,
    interaction_targets: { source_complete: false, captured_editable_fields: 2 },
    loading_recovery: { observed_controls_usable: true } });
  expect(first.outline).toContain('Complete unchecked](e2)');
  expect(first.loading_recovery).not.toHaveProperty('steps');
  expect(first).not.toHaveProperty('next_step');
  expect(h.dispatch).toHaveBeenCalledTimes(1);
});

// 2026-12-20 — bench AR64, "Box 1517" in a 2,000-box list: a table capture holds the list's first rows, the filter
// matched none of them, and Qwen sent the same table and filter until the turn was stopped (0 of 8 right).
describe('a filter that matched nothing in a table capture cut short', () => {
  const capture = (truncated: boolean) => harness(() => ({ page: PAGE, url, title: 'Archive boxes', truncated,
    columns: ['Box', 'Code'], rows: [['Box 1', 'RQ-1001'], ['Box 2', 'RQ-1002'], ['Box 3', 'RQ-1003']] }));
  const find = (value: unknown) => [{ do: 'table' },
    { do: 'data', source: 'latest', pipeline: [{ transform: 'filter', field: 'Box', operator: 'equal', value }] }];
  const guideOf = (result: unknown) => browserAgentGuidance({ recipe_id: 'act-on-web-page', success: true,
    output: { render: [{ type: 'json', data: result }] } });
  const kinds = (guide: ReturnType<typeof browserAgentGuidance>) =>
    ((guide?.options ?? []) as Array<{ kind: string }>).map(option => option.kind);

  it('offers first a read that searches the whole page for the filter\'s text', async () => {
    const result = await capture(true).batch(find('Box 1517'));
    expect(result.tabs[0].reads[1].data).toMatchObject({ source_complete: false, value: [],
      capture_find: { page: PAGE, find: 'Box 1517' } });
    const guide = guideOf(result);
    expect(JSON.stringify(guide).length).toBeLessThanOrEqual(1_800);
    const [first] = guide!.options as Array<{ kind: string; step: unknown }>;
    expect(first).toEqual({ kind: 'find_past_capture', when: expect.stringContaining('the table has more'),
      step: { do: 'read', page: PAGE, form: 'outline', find: 'Box 1517' } });
    expect(parseBrowserActSteps([first!.step]).ok).toBe(true);
  });

  it('offers none for a complete capture, a row that matched, or text that reads as CSS', async () => {
    for (const [truncated, value] of [[false, 'Box 1517'], [true, 'Box 2'], [true, '#box-1517']] as const) {
      const result = await capture(truncated).batch(find(value));
      expect(result.tabs[0].reads[1].data).not.toHaveProperty('capture_find');
      expect(kinds(guideOf(result))).not.toContain('find_past_capture');
    }
  });
});
