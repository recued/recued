import { expect, it } from 'vitest';
import { type AIOutput, type ChatPriorToolCall } from '@recued/contracts';
import { browserDocumentComparison, nextBrowserDocumentAssessment, preparedBrowserDocumentAssessment } from '../browser-document-comparison.js';
import { createBrowserDataStore } from '../bridges/browser-data-store.js';
import { runBrowserDataPipeline } from '../bridges/browser-data-pipeline.js';

const tool = 'recued-core/act-on-web-page';
const request = 'Choose the cheapest eligible shared studio whose policy allows a late start. Open its details.';
const call = (data: Record<string, unknown>): ChatPriorToolCall => ({ tool_name: tool, args: {},
  tier: 2, status: 'ok', started_at: 1, completed_at: 2, result: { recipe_id: 'act-on-web-page', success: true,
    output: { render: [{ type: 'json', data }] } } });
const state = { source: 'bridge_read', loading: false, complete: true, truncated: false };
type Comparison = ReturnType<typeof browserDocumentComparison>;
const rankedComparison = (comparison: Comparison) => {
  if (!comparison || !('assessed_data_ref' in comparison)) throw new Error('Expected an assessed comparison');
  return comparison;
};

it('assembles retained option and policy rows on their original document before an assessed choice', () => {
  const store = createBrowserDataStore();
  const scope = 'workspace';
  const pages = ['North', 'South'].map((title, i) => ({
    page: `bridge:owner:${i + 1}:DOC`, url: `https://example.test/${i + 1}`, title, address_index: i + 1,
  }));
  const entries = pages.map((page, i) => {
    const source = { page: page.page, url: page.url, title: page.title, complete: true, loading: false, truncated: false };
    const table = [{ Space: 'Shared studio', Rate: String(i + 1), Availability: 'Available' }];
    const text = [{ line: 1, text: i ? 'Late starts accepted.' : 'Arrive before noon.' }];
    return { ...page, table, text, tableRef: store.keep(scope, table, [{ kind: 'table', ...source }]).descriptor.data_ref,
      textRef: store.keep(scope, text, [{ kind: 'read', ...source }]).descriptor.data_ref };
  });
  const group = store.keep(scope, pages, pages.map(page => ({ kind: 'read', page: page.page, url: page.url,
    title: page.title, complete: true, loading: false, truncated: false })));
  const captureWithLinks = (duplicate = false) => call({ read_groups: [{ step: 1, kind: 'array', source_complete: true, row_count: 2,
    data_ref: group.descriptor.data_ref }], tabs: entries.map(entry => {
    const link = { ref: 'e2', tag: 'a', label: 'Details Shared studio', href: entry.url + '/details', actions: ['click'] };
    const items = duplicate && entry.title === 'South' ? [link, { ...link, ref: 'e3' }] : [link];
    return { page: entry.page, url: entry.url, reads: [{
      step: 1, address_index: entry.address_index, read_state: { ...state, settled: true, scope: { kind: 'page_text', form: 'text' } },
      table_data: { rows: [[entry.table[0]!.Rate]], data_ref: entry.tableRef, data_source_complete: true, page: entry.page, url: entry.url },
      interaction_targets: { source: 'captured_dom', scope: 'page', source_complete: true, items_complete: true,
        captured_editable_fields: 0, captured_clickable_controls: items.length, items },
    }] };
  }) });
  const capture = captureWithLinks();
  const panels = entries.map(entry => call({ tabs: [{ page: entry.page, url: entry.url, reads: [{
    then_read_controlled: true, data_ref: entry.textRef, data_source_complete: true, text: entry.text[0]!.text,
    read_state: { ...state, scope: { kind: 'element', form: 'text', ref: 'e1' } },
  }] }] }));

  const offer = browserDocumentComparison([capture, ...panels], request, tool);
  if (!offer?.next_call) throw new Error('Expected a document assessment call');
  const [prepare] = offer.next_call.args.steps;
  const prepared = runBrowserDataPipeline({ step: prepare!, store, scope, assertActive() {} });
  expect(prepared.descriptor.source_complete).toBe(true);
  expect(prepared.value).toEqual(entries.map(({ table, text, page, title, url, address_index }) =>
    ({ page, title, url, address_index, options: table, policy_lines: text })));
  expect(prepared.descriptor.derived_from).toEqual(expect.arrayContaining(entries.flatMap(entry => [entry.tableRef, entry.textRef])));
  expect(browserDocumentComparison([capture, panels[0]!], request, tool)).toBeUndefined();
  expect(browserDocumentComparison([capture, ...panels], 'Read the two policies.', tool)).toBeUndefined();
  const carried = [capture, ...panels];
  expect(preparedBrowserDocumentAssessment(carried, 1, request, tool, new Set())?.call).toEqual(offer?.next_call);
  expect(preparedBrowserDocumentAssessment(carried, 2, request, tool, new Set())?.call).toEqual(offer?.next_call);
  expect(preparedBrowserDocumentAssessment(carried.slice(0, 2), 1, request, tool, new Set())).toBeUndefined();
  expect(preparedBrowserDocumentAssessment([...carried, panels[1]!], 3, request, tool, new Set())).toBeUndefined();
  expect(preparedBrowserDocumentAssessment(carried, 1, request, tool, new Set([group.descriptor.data_ref]))).toBeUndefined();

  const packet = JSON.stringify({ browser_document_comparison: offer,
    browser_context: { pages: [{ page: 'p-valid', document_handle: pages[0]!.page }] } });
  const reply = (page: string, disclosure = false): AIOutput => ({ response: '', events: [], tool_calls: [
    { tool, args: { page, steps: [{ do: 'click', ref: 'e5', ...(disclosure ? { then_read_controlled: true } : {}) }] } },
  ] });
  expect(nextBrowserDocumentAssessment(packet, reply('p-valid'), new Set())?.call).toEqual(offer?.next_call);
  expect(nextBrowserDocumentAssessment(packet, reply('p-other'), new Set())).toBeUndefined();
  expect(nextBrowserDocumentAssessment(packet, reply('p-valid', true), new Set())).toBeUndefined();
  expect(nextBrowserDocumentAssessment(packet, reply('p-valid'), new Set([group.descriptor.data_ref]))).toBeUndefined();

  const assessed = store.keep(scope, (prepared.value as Record<string, unknown>[]).map((row, i) => ({
    ...row, eligibility: i ? 'eligible' : 'ineligible',
  })), prepared.descriptor.sources, [prepared.descriptor.data_ref]);
  const assessedHistory = [capture, ...panels, call({ data: [
    { data_ref: prepared.descriptor.data_ref, input_source: { data_ref: group.descriptor.data_ref } },
    { ...assessed.descriptor, value: assessed.value, input_source: { data_ref: prepared.descriptor.data_ref },
      classification: { field: 'eligibility', method: 'model' } },
  ] })];
  const complete = rankedComparison(browserDocumentComparison(assessedHistory, request, tool));
  expect(complete.next_call).toBeUndefined();
  expect(complete.rank_options?.map(option => option.field)).toEqual(['Rate']);
  expect(complete.candidate_values).toEqual([
    { title: 'North', values: { Rate: '1' }, numbers: { Rate: 1 }, availability: 'Available' },
    { title: 'South', values: { Rate: '2' }, numbers: { Rate: 2 }, availability: 'Available' },
  ]);
  expect(complete.candidate_eligibility).toEqual([
    { title: 'North', eligibility: 'ineligible' }, { title: 'South', eligibility: 'eligible' },
  ]);
  expect(complete.rank_and_open).toEqual([{
    field: 'Rate', call: { tool, args: { steps: [
      { ...complete.rank_options?.[0]?.step, as: 'ranked_option' },
      { do: 'click', page_from: '$ranked_option', page_path: ['url'], role: 'link', text: 'Details Shared studio', exact: true },
      { do: 'read', form: 'outline' },
    ] } },
  }]);
  const duplicate = rankedComparison(browserDocumentComparison([captureWithLinks(true), ...assessedHistory.slice(1)], request, tool));
  expect(duplicate.rank_options).toEqual(complete.rank_options);
  expect(duplicate.rank_and_open).toBeUndefined();
  const noOpen = rankedComparison(browserDocumentComparison(assessedHistory, request.replace(' Open its details.', ''), tool));
  expect(noOpen.rank_and_open).toBeUndefined();
  const choicePacket = JSON.stringify({ browser_document_comparison: complete });
  expect(nextBrowserDocumentAssessment(choicePacket, reply(pages[0]!.page), new Set([group.descriptor.data_ref]))?.call)
    .toEqual(complete.rank_call);
  const chosen = runBrowserDataPipeline({ step: complete.rank_options![0]!.step, store, scope, assertActive() {} });
  expect(chosen.value).toMatchObject({ title: 'South', score: 2 });
  const ranked = rankedComparison(browserDocumentComparison([...assessedHistory, call({ data: [{
    ...chosen.descriptor, ranking: chosen.ranking, input_source: { data_ref: assessed.descriptor.data_ref },
  }] })], request, tool));
  expect(ranked.rank_call).toBeUndefined();
  expect(ranked.rank_and_open).toBeUndefined();
  expect(ranked.candidate_values).toEqual(complete.candidate_values);
});
