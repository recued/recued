import { expect, it } from 'vitest';
import { isBrowserExtractionTargets, isBrowserInteractionTargets, isBrowserRecordBlock, type BrowserReadState, type ChatPriorToolCall } from '@recued/contracts';
import { projectBrowserObservationOrder } from '../browser-read-context.js';
import { observedRowChange } from '../browser-row-change.js';
import { outlinePage } from '../bridges/page-outline.js';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { browserCollectHint } from '../bridges/browser-collect.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { browserPostActionState } from '../bridges/browser-post-action.js';

const page = 'bridge:owner:7:LIST', url = 'https://example.org/list';
const filters = '<table data-recued-table-layout="1"><thead><tr><th></th><th><a>City</a></th><th>Region</th></tr></thead>'
  + '<tbody><tr><td></td><td><input ref="e1" aria-label="Filter"></td><td><input ref="e2"></td></tr></tbody></table>';

it('identifies adjacent filter fields by observed column without renaming either field', () => {
  const out = browserInteractionTargets(filters, { whole: true, truncated: false });
  expect(out.items).toMatchObject([
    { ref: 'e1', label: 'Filter', table_column: { index: 2, header: 'City' } },
    { ref: 'e2', label: '', table_column: { index: 3, header: 'Region' } },
  ]);
  expect(isBrowserInteractionTargets(out)).toBe(true);
  const scoped = browserInteractionTargets(filters, { whole: false, truncated: false });
  expect(scoped.scope).toBe('region');
  expect(scoped.items.map(item => item.table_column)).toEqual(out.items.map(item => item.table_column));
  expect(isBrowserInteractionTargets(scoped)).toBe(true);
  for (const invalid of [{ index: 0, header: 'City' }, { index: 2, header: ' ' }, { index: 2, header: 'City', value: 'private' }]) {
    expect(isBrowserInteractionTargets({ ...out, items: [{ ...out.items[0], table_column: invalid }] })).toBe(false);
  }
});

it('withholds column hints on incomplete reads, ambiguous headers and unsupported layouts', () => {
  const check = (html: string, options = {}) => {
    const out = browserInteractionTargets(html, { whole: true, truncated: false, ...options });
    expect(out.items).toHaveLength(2);
    expect(out.items.every(item => item.table_column === undefined)).toBe(true);
  };
  for (const change of [{ truncated: true }, { loading: true }]) check(filters, change);
  check(filters, { whole: false, truncated: true });
  check('<section>' + filters + '</section>', { whole: false });
  check(filters + '<input disabled>', { whole: false });
  check(filters.slice(filters.indexOf('<tbody>')), { whole: false });
  for (const html of [filters.replace('layout="1"', 'layout="0"'), filters.replace('Region', 'City'),
    filters.replace('<th>', '<th colspan="2">'), filters.replace('<td></td>', ''),
    filters.replace('<tbody>', '<tbody><tr><td rowspan="2"></td></tr>'),
    filters.replace('<tr>', '<tr data-recued-display-order="columns:left-to-right:3">'),
    filters.replace('<td>', '<td aria-colindex="2">'), filters.replace('<table ', '<table aria-owns="rows" '),
    filters.replace('<th>Region', '<th scope="row">Region')]) check(html);
});
const card = (n: number) => '<div class="card"><div class="header"><a href="#" ref="e' + (n + 10) + '">Options</a></div>'
  + '<div class="card-title"><a ref="e' + n + '" href="/item/' + n + '">Report number ' + n + '</a></div></div>';
const board = (items: string) => '<table><tr><td><div>' + items + '</div></td></tr></table>';
const source = board([1, 2, 3, 4, 5, 6].map(card).join(''));
const ready: BrowserReadState = { source: 'bridge_read', scope: { kind: 'page', form: 'outline' }, complete: true,
  loading: false, truncated: false, settled: true };

it('indexes hidden sibling titles with their own refs while retaining every menu and the original block', () => {
  const view = outlinePage(source, { url });
  const block = view.record_block!;
  expect(isBrowserRecordBlock(block)).toBe(true);
  expect(block.titles).toEqual([1, 2, 3, 4, 5, 6].map(n => ({ ref: 'e' + n, title: 'Report number ' + n })));
  expect(view.text).toContain('…(' + block.block + ')');
  expect(view.blocks.get(block.block)).toContain('[link: Options](e13)');
  const input = { page, outline: view.text, read_state: ready, record_block: block };
  const state = { action_status: 'refused', before_page: page, current_page: page, transition: 'same_document',
    after_step: 1, check_status: 'not_requested', application_outcome: 'unverified' } as const;
  expect(browserPostActionState(state, input).view?.record_block).toEqual(block);
  const long = browserPostActionState(state, { ...input, outline: 'x'.repeat(3050) + view.text });
  expect(long.view?.record_block).toBeUndefined();
  expect(long.view?.outline).toHaveLength(3000);
  expect(long.view?.read_state.complete).toBe(false);
  expect(outlinePage(source.replace('/item/3', '/item/2'), { url }).record_block).toBeUndefined();
  expect(outlinePage(source.replace('Report number 3', '<input value="private">'), { url }).record_block).toBeUndefined();
  expect(outlinePage(source + source, { url }).record_block).toBeUndefined();
});

const listing = (quantity = '2', variant = 'M') => '<table data-recued-table-layout="1"><thead><tr><th>Item</th><th>Count</th><th></th></tr></thead><tbody>'
  + ['Blue', 'Green', 'Gold'].map((name, i) => '<tr><th>Jacket<small>' + name + ' · ' + (i ? 'S' : variant) + '</small></th><td>'
    + (i ? '1' : quantity) + '</td><td><a ref="e' + (i + 1) + '" href="/edit/' + name + '" aria-label="Edit ' + name + ' Jacket">Edit</a></td></tr>').join('')
  + '</tbody></table>';
const extraction = (html: string) => browserExtractionTargets(html, { url, whole: true, complete: true,
  collection: browserCollectHint(html, url) });

it('separates corroborated subtitles across display surfaces without changing raw data or arbitrary inline identifiers', () => {
  const html = listing(), view = outlinePage(html, { url });
  expect(view.text).toContain('| Jacket Blue · M | 2 |');
  expect(view.lines.some(line => line.plain.includes('JacketBlue'))).toBe(true);
  expect(browserInteractionTargets(html, { whole: true, truncated: false, url }).contexts?.[0]?.label).toBe('Jacket Blue · M');
  const target = extraction(html);
  expect(isBrowserExtractionTargets(target)).toBe(true);
  expect(target.collection?.table_fields?.display?.rows[0]).toEqual(['Jacket Blue · M', '2']);
  expect(extraction(html.replace('<td>', '<td colspan="2">')).collection?.table_fields?.display).toBeUndefined();
  expect(outlinePage(html.replace('Edit Blue Jacket', 'Edit entry'), { url }).text).toContain('JacketBlue');
});

it('describes only the adjacent pager when the interval matches the visible body', () => {
  const footer = '<div><small>1–3 of 8 results</small><a ref="e20" href="/more">Next page</a></div>';
  const html = listing() + footer;
  expect(outlinePage(html, { url }).page_range).toEqual({ first: 1, last: 3, total: 8, all_records_on_this_page: false });
  expect(outlinePage(html.replace('1–3', '1–4'), { url }).page_range).toBeUndefined();
  expect(outlinePage(listing() + html, { url }).page_range).toBeUndefined();
});

it('keeps a confirmation question distinct from a modal and from a reported result', () => {
  const choices = '<p>Close this item?</p><button ref="e4">Yes</button><a ref="e5" href="#">Cancel</a>';
  const question = '<div class="confirm">' + choices + '</div>';
  const dialog = '<dialog modal>' + choices + '</dialog>';
  expect(outlinePage(question).confirmation).toMatchObject({ kind: 'confirmation_question',
    choices: [{ ref: 'e4', label: 'Yes' }, { ref: 'e5', label: 'Cancel' }] });
  expect(outlinePage(dialog).confirmation?.kind).toBe('active_dialog');
  expect(outlinePage(dialog + dialog).confirmation).toBeUndefined();
  expect(outlinePage(question.replace('e4"', 'e4" disabled')).confirmation).toBeUndefined();
  const toast = '<div role="status">Updated</div>';
  expect(outlinePage(toast).page_message).toEqual({ text: 'Updated', application_outcome: 'unverified' });
  expect(outlinePage(toast + question).page_message).toBeUndefined();
  expect(outlinePage(toast + toast).page_message).toBeUndefined();
});

it('offers a single retained block read only for a clean refusal on this fresh document', () => {
  const view = outlinePage(source, { url });
  const refused = (ref: string, status: 'refused' | 'uncertain' = 'refused'): ChatPriorToolCall => {
    const state = browserPostActionState({ after_step: 1, action_status: status, before_page: page, current_page: page,
      transition: 'same_document', check_status: 'not_requested', application_outcome: 'unverified',
      target: { source: 'kept_read', tag: 'a', ref, label: 'Report number 3' } },
    { page, url, outline: view.text, read_state: ready, record_block: view.record_block });
    const progress = { total_steps: 2, failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }],
      page_state: 'ready', current_page: page };
    return { tool_name: 'recued-core/act-on-web-page', tier: 2, status: 'ok', started_at: 1, completed_at: 2,
      args: { page, steps: [{ do: 'click', ref }, { do: 'read' }] }, result: { recipe_id: 'act-on-web-page', success: false,
        browser_state: state, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source: { ingredient_slug: 'dom-act' },
          details: { batch_progress: progress, post_action: state } }] } };
  };
  const hint = (...calls: ChatPriorToolCall[]) => (projectBrowserObservationOrder(calls).at(-1)?.result as {
    browser_attention?: { record_read?: unknown } }).browser_attention?.record_read;
  const failure = refused('e43');
  expect(hint(failure)).toMatchObject({ block: view.record_block!.block });
  expect(hint(failure)).not.toHaveProperty('next_call');
  expect(hint(failure, refused('e44'))).toBeUndefined();
  expect(hint(refused('e3'))).toBeUndefined();
  expect(hint(refused('e43', 'uncertain'))).toBeUndefined();
  expect(hint({ ...failure, args: { page: 'other', steps: [{ do: 'click', ref: 'e43' }, { do: 'read' }] } })).toBeUndefined();
  expect(failure.result).not.toHaveProperty('browser_attention');
});

it('compares only one uniquely linked row across an acknowledged edit and return to the same list', () => {
  const editor = 'bridge:owner:7:EDITOR', returned = 'bridge:owner:7:RETURN', edit = 'https://example.org/edit/Blue';
  const table = (html: string) => ({ page, url, observation: 'c1:r1', outline: outlinePage(html, { url }).text,
    targets: browserInteractionTargets(html, { whole: true, truncated: false, url }), extraction: extraction(html) });
  const common = { action_status: 'acknowledged', check_status: 'not_requested', view_status: 'fresh', transition: 'new_document' };
  const first = table(listing());
  const form = { page: editor, url: edit, observation: 'c2:r2', targets: undefined, extraction: undefined,
    outline: '[button: Save](e8) [Form route: POST /edit/Blue] [submits its form]',
    steps: [{ do: 'click', ref: 'e1' }, { do: 'read' }],
    action: { ...common, after_step: 1, before_page: page, current_page: editor,
      target: { source: 'kept_read', ref: 'e1', tag: 'a', href: edit } } } as const;
  const last = { ...table(listing('2', 'L')), page: returned, observation: 'c3:r2',
    steps: [{ do: 'type', ref: 'e7', value: 'L' }, { do: 'click', ref: 'e8' }, { do: 'read' }],
    action: { ...common, after_step: 2, before_page: editor, current_page: returned,
      target: { source: 'kept_read', ref: 'e8', tag: 'button' } } } as const;
  expect(observedRowChange([first, form, last])).toMatchObject({
    changed: [{ column: 'Item', before: 'Jacket Blue · M', after: 'Jacket Blue · L' }],
    unchanged: [{ column: 'Count', value: '2' }],
  });
  const other = table(listing('2', 'L').replace('Green · S', 'Green · M'));
  for (const changed of [
    { ...last, ...other, page: returned },
    { ...last, url: url + '?filter=mine' },
    { ...last, action: { ...last.action, action_status: 'uncertain' } },
    { ...last, targets: { ...last.targets, items_complete: false } },
    { ...last, extraction: extraction(listing('2', 'L').replace('edit/Green', 'edit/Blue')) },
  ]) expect(observedRowChange([first, form, changed])).toBeUndefined();
});
