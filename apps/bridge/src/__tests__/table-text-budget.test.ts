import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAGE_TABLE_LIMITS, readPageTable, tableOutcome, type PageTableLimits } from '../actions/page-table.js';

afterEach(() => { vi.unstubAllGlobals(); });

interface FixtureNode {
  nodeType: number;
  localName?: string;
  nodeValue?: string;
  childNodes?: FixtureNode[];
  type?: string;
  value?: string;
}

const text = (value: string): FixtureNode => ({ nodeType: 3, nodeValue: value });
const element = (localName: string, attrs: Record<string, string> = {}, childNodes: FixtureNode[] = []) => ({
  nodeType: 1, localName, childNodes,
  parentElement: null,
  getRootNode: () => ({ host: null }),
  getAttribute: (name: string) => attrs[name] ?? null,
  hasAttribute: (name: string) => Object.hasOwn(attrs, name),
  checkVisibility: () => !('hidden' in attrs),
  // This fixture has no modal, popover, or fullscreen elements.
  matches: () => false,
});

type Cell = string | { text?: string; attrs?: Record<string, string>; children?: FixtureNode[] };

// The real reader and layout run against a small HTML table/visibility adapter.
// Native DOM behavior is also qualified separately with local browser fixtures.
const table = (headers: Cell[][], rows: Cell[][], limits: PageTableLimits = PAGE_TABLE_LIMITS) => {
  const group = (tag: 'thead' | 'tbody', cells: Cell[][]) => {
    const parentElement = element(tag);
    const cellTag = tag === 'thead' ? 'th' : 'td';
    return cells.map(row => ({
      ...element('tr'), parentElement,
      cells: row.map(cell => typeof cell === 'string' ? element(cellTag, {}, [text(cell)])
        : element(cellTag, cell.attrs, cell.children ?? [text(cell.text ?? '')])),
    }));
  };
  const fixture = { ...element('table'), children: [], rows: [...group('thead', headers), ...group('tbody', rows)] };
  vi.stubGlobal('document', {
    title: 'Fixture', documentElement: { hasAttribute: () => false }, childNodes: [fixture],
  });
  vi.stubGlobal('location', { href: 'https://example.test/table' });
  vi.stubGlobal('Node', { ELEMENT_NODE: 1, TEXT_NODE: 3 });
  vi.stubGlobal('getComputedStyle', () => ({ display: 'table-cell' }));
  const answer = readPageTable({}, limits);
  if (!('outputs' in answer)) throw new Error('fixture returned no table');
  return answer.outputs;
};

const bounded = (out: ReturnType<typeof table>, max = PAGE_TABLE_LIMITS.max_chars) => {
  const chars = [...out.columns, ...out.rows.flat()].reduce((sum, value) => sum + value.length, 0);
  expect(chars).toBeLessThanOrEqual(max);
  expect(out.rows.every(row => row.length === out.columns.length)).toBe(true);
};

it('keeps a sorted table readable by callers that request the legacy output keys', () => {
  const outputs = table([[{ text: 'Queue', attrs: { 'aria-sort': 'descending' } }]], [['Ready']]);
  const document = { tab_id: 1, document_id: 'fixture' };
  const older = tableOutcome({ outputs }, document, {});
  expect(older).toMatchObject({ status: 'ok', outputs: { columns: ['Queue'], rows: [['Ready']] } });
  expect(older.outputs).not.toHaveProperty('sort');
  expect(tableOutcome({ outputs }, document, { sort: true }).outputs?.sort)
    .toEqual({ header: 'Queue', direction: 'descending' });
});

it('negotiates explicit cell headers without changing the cell value', () => {
  const outputs = { ...table([['Queue']], [['Ready']]), cell_headers: [{ row: 1, column: 1, headers: ['Review'] }] };
  const document = { tab_id: 1, document_id: 'fixture' };
  const legacy = tableOutcome({ outputs }, document, {});
  expect(legacy).toMatchObject({ status: 'ok', outputs: { rows: [['Ready']] } });
  expect(legacy.outputs).not.toHaveProperty('cell_headers');
  expect(tableOutcome({ outputs }, document, { cellHeaders: true }).outputs?.cell_headers).toEqual(outputs.cell_headers);
});

it('keeps observed link refs aligned with the displayed cells', () => {
  const link = (name: string, href: string) => ({
    ...element('a', { href }, [text(name)]),
    namespaceURI: 'http://www.w3.org/1999/xhtml', baseURI: 'https://example.test/table', isConnected: true,
  });
  const first = link('View trip', '/first');
  const second = link('View trip', '/second');
  const changed = link('View trip', '/changed');
  const unobserved = link('View trip', '/unobserved');
  vi.stubGlobal('recuedPageRefs', {
    byRef: new Map([['e2', first], ['e7', second], ['e8', changed]]),
    byElement: new WeakMap([[first, 'e2'], [second, 'e7'], [changed, 'e8']]),
    seen: new WeakMap([[first, { href: '/first' }], [second, { href: '/second' }], [changed, { href: '/retired' }]]),
    print: (anchor: typeof first) => ({ href: anchor.getAttribute('href') }),
  });
  const rows = [['14:00', { children: [first] }], ['16:35', { children: [second] }],
    ['18:00', { children: [changed] }], ['19:30', { children: [unobserved] }]];
  const limits = { ...PAGE_TABLE_LIMITS, cellLinks: { links: 16, label_chars: 120, json_chars: 1_600 } };
  const result = table([['Departure', 'Option']], rows, limits);
  expect(result.rows).toEqual(rows.map(([departure]) => [departure, 'View trip']));
  expect(result.cell_links).toEqual([
    { row: 1, column: 2, label: 'View trip', ref: 'e2' },
    { row: 2, column: 2, label: 'View trip', ref: 'e7' },
  ]);
  expect(table([['Departure', 'Option']], rows, { ...limits, max_rows: 1 }).cell_links).toEqual([
    { row: 1, column: 2, label: 'View trip', ref: 'e2' },
  ]);
  const document = { tab_id: 1, document_id: 'fixture' };
  expect(tableOutcome({ outputs: result }, document, {}).outputs?.cell_links).toBeUndefined();
  expect(tableOutcome({ outputs: result }, document, { cellLinks: true }).outputs?.cell_links).toEqual(result.cell_links);
  expect(tableOutcome({ outputs: { ...result, cell_links: [{ row: 5, column: 2, label: 'View trip', ref: 'e2' }] } },
    document, { cellLinks: true }).status).toBe('error');
});

it('reads one distinct destination per cell without requiring a prior element ref', () => {
  const anchor = (name: string, href: string, attrs = {}) => ({
    ...element('a', { href, ...attrs }, [text(name)]),
    namespaceURI: 'http://www.w3.org/1999/xhtml', baseURI: 'https://example.test/table', isConnected: true,
  });
  const rows = [
    [{ children: [anchor('View', '/first')] }],
    [{ children: [anchor('View', '/second')] }],
    [{ children: [anchor('Two', '/one'), anchor('destinations', '/two')] }],
    [{ children: [anchor('In this document', '#local')] }],
    [{ children: [anchor('File', '/export', { download: '' })] }],
    [{ children: [anchor('Credentials', 'https://user:secret@example.test/details')] }],
  ];
  const result = table([['Option']], rows, { ...PAGE_TABLE_LIMITS,
    cellLinkUrls: { links: 16, url_chars: 640, json_chars: 2_400 } });
  expect(result.cell_links).toBeUndefined();
  expect(result.cell_link_urls).toEqual([
    { row: 1, column: 1, url: 'https://example.test/first' },
    { row: 2, column: 1, url: 'https://example.test/second' },
  ]);
  const document = { tab_id: 1, document_id: 'fixture' };
  expect(tableOutcome({ outputs: result }, document, {}).outputs?.cell_link_urls).toBeUndefined();
  expect(tableOutcome({ outputs: result }, document, { cellLinkUrls: true }).outputs?.cell_link_urls).toEqual(result.cell_link_urls);
  expect(tableOutcome({ outputs: { ...result, cell_link_urls: [{ row: 7, column: 1, url: 'https://example.test/absent' }] } },
    document, { cellLinkUrls: true }).status).toBe('error');
});

it('certifies a complete row-link column only after examining all displayed cells', () => {
  const link = (href: string) => ({
    ...element('a', { href }, [text('Details')]),
    namespaceURI: 'http://www.w3.org/1999/xhtml', baseURI: 'https://example.test/table', isConnected: true,
  });
  const limits = { ...PAGE_TABLE_LIMITS, cellLinkUrls: { links: 2, url_chars: 640, json_chars: 2_400 } };
  const rows = [[{ children: [link('/first')] }, 'A'], [{ children: [link('/second')] }, 'B']];
  const result = table([['Destination', 'Label']], rows, limits);
  expect(result.cell_link_url_column).toBe(1);
  const document = { tab_id: 1, document_id: 'fixture' };
  expect(tableOutcome({ outputs: result }, document, { cellLinkUrls: true }).outputs?.cell_link_url_column).toBe(1);
  expect(tableOutcome({ outputs: { ...result, cell_link_url_column: 2 } }, document, { cellLinkUrls: true }).status).toBe('error');
  const additional = [rows[0]!, [rows[1]![0], { children: [link('/alternative')] }]];
  const ambiguous = table([['Destination', 'Label']], additional, limits);
  expect(ambiguous.cell_link_urls).toEqual(result.cell_link_urls);
  expect(ambiguous.cell_link_url_column).toBeUndefined();
  expect(table([['Destination', 'Label']], rows, { ...limits, max_rows: 1 }).cell_link_url_column).toBeUndefined();
});

it('preserves rendered separators in data cells while folding collapsible whitespace', () => {
  const quote = { children: [text('\u00a0  1'), text('\u202f'), text('250,00'), text('\u00a0€\u202f ')] };
  const outputs = table([['Displayed\u00a0price', 'Status']], [[quote, '\n \u00a0Quote\t ready\u00a0  ']]);
  expect(outputs.columns).toEqual(['Displayed price', 'Status']);
  expect(outputs.rows).toEqual([['1\u202f250,00\u00a0€', 'Quote ready']]);
});

describe('table column labels and cells share one text budget', () => {
  it('bounds header-heavy output and marks omitted columns and rows', () => {
    const labels = Array.from({ length: 50 }, (_, i) => `${String(i).padStart(2, '0')}${'H'.repeat(998)}`);
    const out = table([labels], [Array(50).fill('x')]);
    bounded(out);
    expect(out.truncated).toBe(true);
    expect(out.columns).toEqual(labels.slice(0, 40));
    expect(out.rows).toEqual([]);
  });

  it('reserves header text before accepting whole body rows', () => {
    const labels = Array(20).fill('H'.repeat(1000));
    const first = Array(20).fill('a'.repeat(750));
    const second = Array(20).fill('b'.repeat(750));
    const out = table([labels], [first, second]);
    bounded(out);
    expect(out.truncated).toBe(true);
    expect(out.columns).toEqual(labels);
    expect(out.rows).toEqual([first]);
  });

  it('counts generated column names against a body that already fills the budget', () => {
    const out = table([], [Array(20).fill('x'.repeat(2000))]);
    bounded(out);
    expect(out.truncated).toBe(true);
    expect(out.columns).toEqual(Array.from({ length: 20 }, (_, i) => `column ${i + 1}`));
    expect(out.rows).toEqual([]);
  });

  it('counts multi-row header separators as returned text', () => {
    const limits = { ...PAGE_TABLE_LIMITS, max_chars: 15 };
    const out = table([['AA', 'CC'], ['BB', 'DD']], [['x', 'y']], limits);
    bounded(out, limits.max_chars);
    expect(out).toMatchObject({ columns: ['AA / BB', 'CC / DD'], rows: [], truncated: true });
  });

  it('returns no rows when not even the first complete column label fits', () => {
    const limits = { ...PAGE_TABLE_LIMITS, max_chars: 5 };
    const out = table([['0123456789']], [['x']], limits);
    bounded(out, limits.max_chars);
    expect(out).toMatchObject({ columns: [], rows: [], truncated: true });
  });

  it('keeps retained columns and body cells aligned when the label prefix is cut', () => {
    const limits = { ...PAGE_TABLE_LIMITS, max_chars: 8 };
    const out = table([['AA', 'BBBB', 'CCCC']], [['x', 'y', 'z']], limits);
    bounded(out, limits.max_chars);
    expect(out).toMatchObject({ columns: ['AA', 'BBBB'], rows: [['x', 'y']], truncated: true });
  });

  it('keeps absolute columns aligned with the retained prefix and negotiates their output', () => {
    const cells = (values: string[]) => values.map((text, index) => ({ text, attrs: { 'aria-colindex': String(index * 2 + 4) } }));
    const out = table([cells(['AA', 'BBBB', 'CCCC'])], [cells(['x', 'y', 'z'])],
      { ...PAGE_TABLE_LIMITS, max_chars: 8 });
    expect(out).toMatchObject({ columns: ['AA', 'BBBB'], rows: [['x', 'y']], truncated: true,
      positions: { column_indices: [4, 6] } });
    const document = { tab_id: 1, document_id: 'fixture' };
    const old = tableOutcome({ outputs: out }, document, {});
    expect(old.status).toBe('ok');
    expect(old.outputs).not.toHaveProperty('positions');
    expect(tableOutcome({ outputs: out }, document, { positions: true }).outputs?.positions).toEqual(out.positions);
    expect(tableOutcome({ outputs: { ...out, positions: { column_indices: [4] } } },
      document, { positions: true }).status).toBe('error');
  });

  it('retains unambiguous text labels for the observed column positions', () => {
    const at = (index: number, value: string, label?: string) => ({
      text: value, attrs: { 'aria-colindex': String(index), ...(label ? { 'aria-colindextext': label } : {}) },
    });
    const outputs = table([], [
      [at(2, 'Count slips', 'Before review'), at(3, 'Depot inspection'), at(4, 'Seal register', 'Final review')],
      [at(2, 'Count sheets', 'Intake'), at(3, 'Yard inspection'), at(4, 'Parts register')],
    ]);
    expect(outputs.positions).toEqual({
      column_indices: [2, 3, 4], column_index_texts: [null, null, 'Final review'],
    });
    const document = { tab_id: 1, document_id: 'fixture' };
    expect(tableOutcome({ outputs }, document, { positions: true }).outputs?.positions).toEqual(outputs.positions);
    expect(tableOutcome({ outputs: { ...outputs, positions: { ...outputs.positions, column_index_texts: ['Unaligned'] } } },
      document, { positions: true }).status).toBe('error');
  });

  it('preserves an ordinary table whose labels and cells exactly fill the budget', () => {
    const out = table([['Deal', 'Amount']], [['Acme', '$1,200']], { ...PAGE_TABLE_LIMITS, max_chars: 20 });
    bounded(out, 20);
    expect(out).toEqual({ url: 'https://example.test/table', title: 'Fixture',
      columns: ['Deal', 'Amount'], rows: [['Acme', '$1,200']], truncated: false });
  });

  it('preserves multi-row headers, colspan and rowspan alignment within the budget', () => {
    const out = table([[{ text: 'Group', attrs: { colspan: '2' } }], ['Name', 'Value']],
      [[{ text: 'Acme', attrs: { rowspan: '2' } }, 'one'], ['two']]);
    bounded(out);
    expect(out).toMatchObject({ columns: ['Group / Name', 'Group / Value'],
      rows: [['Acme', 'one'], ['Acme', 'two']], truncated: false });
  });

  it('keeps hidden text and protected field values out of the returned cells', () => {
    const out = table([['Visible']], [[{ children: [text('public '),
      element('span', { hidden: '' }, [text('hidden secret')]),
      element('span', { 'aria-hidden': 'true' }, [text('aria secret')]),
      { ...element('input'), type: 'password', value: 'password secret' },
      { ...element('input', { autocomplete: 'one-time-code' }), type: 'text', value: 'code secret' },
      text('tail')] }]]);
    bounded(out);
    expect(out).toMatchObject({ columns: ['Visible'], rows: [['public tail']], truncated: false });
  });

  it('preserves the existing row limit and truncation flag', () => {
    const out = table([['Name']], [['First'], ['Second']], { ...PAGE_TABLE_LIMITS, max_rows: 1 });
    bounded(out);
    expect(out).toMatchObject({ columns: ['Name'], rows: [['First']], truncated: true });
  });

  it('preserves generated column names for an ordinary headerless table', () => {
    const out = table([], [['one', 'two'], ['three', 'four']]);
    bounded(out);
    expect(out).toMatchObject({ columns: ['column 1', 'column 2'], rows: [['one', 'two'], ['three', 'four']], truncated: false });
  });
});
