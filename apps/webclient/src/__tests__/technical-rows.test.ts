/** A result starts with what came out. How its recipe works, "Mutation: None", stands closed below it.
 *
 *  Which shipped recipe still starts otherwise is `test/result-pages-start-with-the-result.test.ts`. */
import { describe, expect, it } from 'vitest';

import { readToolResult } from '../chat/tool-rows.js';
import { createResultActionRegistry, renderRecipeResultPanel, type RecipesResultPanelSnapshot } from '../recipes/recipe-result-panel.js';
import { withoutTechnicalRows } from '@recued/renderer';

type Section = Readonly<Record<string, unknown>> & { readonly type: string; readonly data: unknown };
/** The page from its first card, or the line that there is none, without what every page has below. */
const draw = (...render: readonly Section[]): string => /<(?:article|p class="recipes-detail-note")[\s\S]*?(?=<[^>]+run-summary|$)/.exec(renderRecipeResultPanel({
  route_recipe_id: 'list-things', source_recipe_id: null, render_recipe_id: 'list-things', origin: 'run',
  result: { recipe_id: 'list-things', recipe_hash: 'h', success: true, duration_ms: 1, steps: [], errors: [], output: { render, sidebar: [] } },
} as unknown as RecipesResultPanelSnapshot, [], createResultActionRegistry([], new Map(), false, new Set(), new Map(), new Set()), new Map(), new Map(), false))?.[0] ?? '';
/** What is to be seen without opening anything, and what a fold has in it. */
const closed = (html: string): string => [...html.matchAll(/<details[^>]*>([\s\S]*?)<\/details>/g)].map(([, inside]) => inside).join('');
const originals = (html: string) => [...closed(html).matchAll(/<pre[^>]*>([\s\S]*?)<\/pre>/g)]
  .map(([, text]) => JSON.parse(text!.replaceAll('&quot;', '"')));
const words = (html: string): string[] => html.split(/<[^>]+>/).map((text) => text.trim()).filter(Boolean);
const open = (html: string): string[] => words(html.replace(/<details[\s\S]*?<\/details>/g, ''));
const inChat = (...render: readonly Section[]) => readToolResult(`recued-core/list-things: ${JSON.stringify({ output: { render, sidebar: [] } })}`).summary;

const card = (...rows: ReadonlyArray<readonly [label: string, value: unknown]>): Section => ({ type: 'summary', source: 'step.scope', data: { fields: rows.map(([label, value]) => ({ label, value })) } });
const SAMSARA = card(['Mutation', 'None'], ['Provider cache', 'Disabled'], ['Permission', 'Read Routes'], ['Release stage', 'stable'], ['Failure behavior', 'Non-2xx Samsara responses fail the step']);
const ROUTES: Section = { type: 'text', source: 'step.rows.result', data: { data: [{ name: 'North loop', stops: 4 }, { name: 'Harbour', stops: 9 }] } };

describe('a card with nothing but rows about its recipe', () => {
  it('⛔ is not there, and its rows are closed below the result', () => {
    const html = draw(SAMSARA, ROUTES);
    expect(open(html).slice(0, 7)).toEqual(['Details', 'Name', 'Stops', 'North loop', '4', 'Harbour', '9']);
    expect(open(html).join()).not.toMatch(/Mutation|Provider cache|Samsara/);
    expect(words(closed(html)).join()).toContain('Technical details,Mutation,None,Provider cache,Disabled,Permission,Read Routes,Release stage,stable,Failure behavior,Non-2xx Samsara responses fail the step');
    expect(html.indexOf('North loop')).toBeLessThan(html.indexOf('Technical details'));
  });

  it('leaves the result in its place in the chat, where the rows are in the details', () => {
    expect(inChat(SAMSARA, ROUTES)).toEqual([{ label: 'Result', value: 'North loop (Stops: 4), Harbour (Stops: 9)' }]);
    expect(inChat(SAMSARA, { type: 'table', label: 'Routes', data: { columns: [{ field: 'name', label: 'Name' }], rows: [{ name: 'North loop' }, { name: 'Harbour' }] } }))
      .toEqual([{ label: 'Routes', value: 'North loop, Harbour' }]);
  });

  it('⛔ and with raw data below it alone, that is the result: written in words, Square’s amounts in dollars', () => {
    const square = card(['Risk', 'read'], ['Approval', 'never'], ['Operation cache', '60 seconds'], ['Square API version', '2026-07-15'], ['OAuth scopes', 'PAYMENTS_READ'], ['Failure behavior', 'Non-2xx Square responses fail the step']);
    const payments: Section = { type: 'json', label: 'Square payment ledger result', data: { payments: [
      { status: 'COMPLETED', total_money: { amount: 1250, currency: 'USD' } }, { status: 'FAILED', total_money: { amount: 640, currency: 'JPY' } }] } };
    expect(open(draw(square, payments))).toEqual(['Square payment ledger result', 'Payments', 'Status', 'Total money', 'COMPLETED', '$12.50', 'FAILED', '¥640']);
    expect(words(closed(draw(square, payments)))[1]).toContain('&quot;amount&quot;: 1250');
    expect(inChat(square, payments)).toEqual([{ label: 'Square payment ledger result', value: 'Payments:\n• Status: COMPLETED, Total money: $12.50\n• Status: FAILED, Total money: ¥640' }]);
    // Beside a card that says something, raw data stays closed.
    expect(open(draw(card(['Payments', 2]), payments))).toEqual(['Summary', 'Payments', '2', 'Square payment ledger result']);
  });

  it('⛔ stays when there is nothing else, and an empty answer is said to be empty', () => {
    expect(open(draw(SAMSARA)).slice(0, 3)).toEqual(['Summary', 'Mutation', 'None']);
    expect(open(draw(SAMSARA, { ...ROUTES, data: null }))).toEqual(['There is nothing to show for this run.']);
    expect(open(draw(SAMSARA, { ...ROUTES, data: {} }))).toEqual(['Details', 'Nothing came back.']);
  });
});

describe('when raw data is all there is to show', () => {
  const answer = { type: 'json', label: 'Answer', data: { answer: 'Open until 6 pm', note: null } };

  it('writes an answer once under its title, even beside a skipped step, keeping the exact data', () => {
    const skipped = { type: 'text', data: null };
    const html = draw(skipped, answer);
    expect(open(html)).toEqual(['Answer', 'Open until 6 pm']);
    expect(originals(html)).toEqual([answer.data]);
    expect(inChat(skipped, answer)).toEqual([{ label: 'Answer', value: 'Open until 6 pm' }]);
  });

  it('puts discussions in a table, keeping the HTTP headers and cursor in the closed data', () => {
    const data = { url: 'https://example.com/topics', status: 200, headers: { 'content-type': 'application/json' },
      json: { topics: [{ title: 'Summer hours', replies: 3 }], next_cursor: 'after-3' } };
    const topics = { type: 'json', label: 'Public results', data };
    const html = draw(topics);
    expect(open(html)).toEqual(['Public results', 'Topics', 'Title', 'Replies', 'Summer hours', '3', 'This is one page of the list. There may be more.']);
    expect(html).toContain('<table');
    expect(originals(html)).toEqual([data]);
    const body = { output: { render: [topics] } };
    const { summary, raw } = readToolResult(JSON.stringify(body));
    expect(summary[0]?.value).toContain('Summer hours');
    expect(summary[0]?.value).not.toMatch(/application\/json|after-3/);
    expect(JSON.parse(raw)).toEqual(body);
    expect(open(draw({ ...topics, data: { ...data, status: 403, json: { message: 'Access denied' } } }))).toContain('403');
  });

  it.each([
    [{ truncated: true }, 'Truncated', 'yes'],
    [{ note: 'Only the first replies arrived.' }, 'Note', 'Only the first replies arrived.'],
    [{ error: 'Reading stopped early.' }, 'Error', 'Reading stopped early.'],
  ] as const)('keeps the warning beside a partial HTTP answer, %j', (warning, field, message) => {
    const data = { url: 'https://example.com/topics', status: 200, headers: {}, json: { title: 'Summer hours' }, ...warning };
    const section = { type: 'json', label: 'Discussions', data };
    const visible = open(draw(section));
    expect(visible).toContain('Summer hours');
    expect(visible[visible.indexOf(field) + 1]).toBe(message);
    expect(inChat(section)[0]?.value).toContain(field + ': ' + message);
  });

  it('draws a web table by position, even with repeated headings and commas in cells', () => {
    const data = { page: 'tab-1', url: 'https://example.com/timber', title: 'Timber', columns: ['Wood', 'Size', 'Price', 'Price'],
      rows: [['Walnut', '180 x 90', '1,240', '1,340'], ['Oak', '160 x 80', '890', '980']], truncated: false };
    const section = { type: 'json', label: 'Table', data };
    const html = draw(section);
    const table = html.match(/<table\b[\s\S]*?<\/table>/)?.[0] ?? '';
    expect([...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].map(([, row]) => words(row!)))
      .toEqual([data.columns, ...data.rows]);
    expect(open(html)).toContain('Timber');
    expect(open(html)).not.toContain('Columns');
    expect(originals(html)).toEqual([data]);
    expect(inChat(section)[0]?.value).toContain('Wood, Size, Price, Price');
  });

  it('opens each answer when there are several, including values and empty lists', () => {
    const list = { type: 'json', label: 'Areas', data: ['North', 'East'] };
    const none = { type: 'json', label: 'Issues', data: [] };
    const paid = { type: 'json', label: 'Paid', data: false };
    const html = draw(list, none, paid);
    expect(open(html)).toEqual(['Areas', 'North, East', 'Issues', 'Nothing came back.', 'Paid', 'no']);
    expect(originals(html)).toEqual([list.data, none.data, paid.data]);
    expect(inChat(list, none, paid).map(({ label }) => label)).toEqual(['Areas', 'Issues', 'Paid']);
    expect(inChat({ type: 'json', label: 'Reply', data: {} })).toEqual([{ label: 'Reply', value: 'Nothing came back.' }]);
  });

  it('keeps raw data closed beside a real result even after removing a technical card', () => {
    const html = draw(SAMSARA, ROUTES, answer);
    expect(open(html)).not.toContain('Open until 6 pm');
    expect(closed(html)).toContain('Open until 6 pm');
    expect(inChat(SAMSARA, ROUTES, answer)).toEqual(inChat(SAMSARA, ROUTES));
  });
});

describe('a card with both', () => {
  const reply = card(['Ticket', '4711'], ['Risk', 'high'], ['Approval path', 'recued-core.zendesk.ticket.reply'], ['Approval', 'always'], ['Skipped', false]);

  it('keeps what came out of the run, here and in the chat', () => {
    expect(open(draw(reply))).toEqual(['Summary', 'Ticket', '4711', 'Risk', 'high', 'Skipped', 'no']);
    expect(words(closed(draw(reply)))).toEqual(['Technical details', 'Approval path', 'recued-core.zendesk.ticket.reply', 'Approval', 'always']);
    expect(inChat(reply)).toEqual([{ label: 'Ticket', value: '4711' }, { label: 'Risk', value: 'high' }, { label: 'Skipped', value: 'no' }]);
  });

  it('⛔ a result of that name stays where no row tells of the recipe', () => {
    const order = card(['Approval', 'Not required'], ['Endpoint', 'GET /v1/orders'], ['Permission', 'admin'], ['Completeness', '87%'], ['Risk', 'read'], ['Mutation', 'BRCA1 c.68_69del'], ['Model calls', 0]);
    expect(withoutTechnicalRows([order])).toEqual({ sections: [order], notes: [], technical: [] });
  });

  it('two cards with the same rows have them once below', () => {
    expect(withoutTechnicalRows([reply, SAMSARA, reply]).technical.filter(({ label }) => label === 'Approval path')).toHaveLength(1);
  });
});

describe('what a reader has to know all the same', () => {
  const read = (...row: readonly [string, string]): Section => card(['Mutation', 'None'], ['Provider cache', 'Disabled'], row);

  it('keeps every line of a long text section and the answer after it', () => {
    const text = 'Open weekdays from 10 am to 6 pm.\n'.repeat(400) + 'Closed on holidays.';
    const html = draw({ type: 'text', data: { text, truncated: false } });
    expect(open(html)).toEqual(['Details', 'Text', text, 'Truncated', 'no']);
  });

  it('a list stands whole on the page, and only a very long one gets a window, which says how long it is', () => {
    const listOf = (count: number): string => draw({ type: 'text', data: { data: Array.from({ length: count }, (_, i) => ({ name: `Order ${i + 1}`, status: 'Open' })), has_more: true } });
    for (const count of [1, 11, 25, 100]) {
      expect(listOf(count)).not.toMatch(/class="recipes-result-table-wrap is-long"|Scroll inside/);
      expect(open(listOf(count)).at(-1)).toBe('This is one page of the list. There is more.');
    }
    expect(listOf(500)).toMatch(/class="recipes-result-table-wrap is-long" role="region" aria-label="Details" tabindex="0"/);
    expect(open(listOf(500)).slice(-4)).toEqual(['Order 500', 'Open', '500 rows. Scroll inside the table to see the rows here.', 'This is one page of the list. There is more.']);
  });

  it('keeps the headings and every cell as text when the rows do not fit the headings', () => {
    const data = { columns: ['Wood'], rows: [['Oak', 'Small']] };
    expect(open(draw({ type: 'text', data }))).toEqual(['Details', 'Columns', 'Wood', 'Rows', 'Oak, Small']);
  });

  it.each([
    ['One current page; the official response links have no official request continuation parameter', 'This is one page of the list. There may be more.'],
    ['One caller-selected page; the operation description explains why automatic merging would be dishonest', 'This is one page of the list. There may be more.'],
    ['One provider response; paging controls remain explicit because no lossless loop is claimed', 'This is one page of the list. There may be more.'],
  ])('⛔ says that there may be more: %s', (completeness, note) => {
    expect(open(draw(read('Completeness', completeness), ROUTES)).at(-1)).toBe(note);
    expect(inChat(read('Completeness', completeness), ROUTES).at(-1)).toEqual({ label: 'Note', value: note });
  });

  it('and that fields may be missing', () => {
    expect(open(draw(read('Permission behavior', 'HiBob may silently omit fields outside the service user permission set'), ROUTES)).at(-1))
      .toBe('HiBob may silently omit fields outside the service user permission set');
  });

  it.each([
    [{ hasNextPage: true, endCursor: 'opaque' }, 'This is one page of the list. There is more.'],
    [{ nextCursor: 'opaque' }, 'This is one page of the list. There may be more.'],
    [{ hasNextPage: false, endCursor: 'opaque' }, ''],
  ] as const)('takes the answer over Completeness once, even for promoted raw data, %j', (pagination, note) => {
    const permission = 'Some fields can be missing';
    const scope = card(['Permission behavior', permission], ['Completeness', 'One current page']);
    const result = { type: 'json', data: { items: [{ name: 'Bay' }], pagination } };
    const html = draw(scope, result);
    expect(open(html)).toEqual(['Details', 'Name', 'Bay', note, permission].filter(Boolean));
    expect(closed(html)).toContain('opaque');
    if (note) expect(html.indexOf(note)).toBeLessThan(html.indexOf('Raw data'));
    const body = { output: { render: [scope, result], sidebar: [] } };
    const { summary, raw } = readToolResult(JSON.stringify(body));
    expect(summary.map(({ value }) => value)).toEqual([['Bay', note].filter(Boolean).join('\n'), permission]);
    expect(JSON.parse(raw)).toEqual(body);
  });

  it('adds only a Note to the existing chat summary, even where there is no card', () => {
    const result = { type: 'text', data: { items: [{ name: 'Bay' }], next_page: 2 } };
    const note = 'This is one page of the list. There is more.';
    expect(inChat(card(['Routes found', 1]), result)).toEqual([{ label: 'Routes found', value: '1' }, { label: 'Note', value: note }]);
    expect(inChat(result)).toEqual([{ label: 'Note', value: note }]);
    expect(inChat({ type: 'text', data: { items: ['Bay'], next_cursor: 'opaque' } }))
      .toEqual([{ label: 'Note', value: 'This is one page of the list. There may be more.' }]);
    for (const marks of [{}, { cursor: 'here' }, { has_more: false, next_cursor: 'opaque' }]) {
      expect(inChat({ type: 'text', data: { items: ['Bay'], ...marks } })).toEqual([]);
    }
  });

  it.each([true, false])('keeps next_cursor and has_more=%s in Raw data for a paged text answer', (has_more) => {
    const data = { items: [{ name: 'Bay' }], next_cursor: 'after-100', has_more };
    const html = draw({ type: 'text', source: 'step.rows.result', data: structuredClone(data) });
    expect(open(html)).toEqual(['Details', 'Name', 'Bay', ...(has_more ? ['This is one page of the list. There is more.'] : [])]);
    expect(words(closed(html))[0]).toBe('Raw data');
    expect(originals(html)).toEqual([data]);
  });

  it('keeps the whole answer in the fold even when the list and next token are empty', () => {
    const html = draw({ type: 'text', data: { items: [], next_cursor: null } });
    expect(open(html)).toEqual(['Details', 'Nothing came back.']);
    expect(closed(html)).toContain('&quot;next_cursor&quot;: null');
  });

  it.each(['Automatic across numbered pages within gateway safety ceilings', 'One provider response; no multi-page completeness certification is claimed', 'One complete response according to the selected Fivetran endpoint'])(
    'but nothing where the answer is whole, or no list: %s', (completeness) => {
      expect(withoutTechnicalRows([read('Completeness', completeness), ROUTES]).notes).toEqual([]);
    });
});
