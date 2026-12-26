/** A result page and a chat card write a list and a record in words, and a service's whole answer is tables and a card.
 *
 *  ⛔ Until 2026-12-25 they printed `["in_app","slack"]`, and 628 shipped recipes had an answer on their page as one long line
 *  of JSON. How a list reads is `plain-words.test.ts` in `packages/renderer`; which shipped recipe still shows one is
 *  `test/result-pages-write-lists.test.ts`. */
import { answerParts, displayText, readableTime } from '@recued/renderer';
import { describe, expect, it } from 'vitest';

import { readToolResult } from '../chat/tool-rows.js';
import { createResultActionRegistry, renderRecipeResultPanel, type RecipesResultPanelSnapshot } from '../recipes/recipe-result-panel.js';

const outputOf = (section: Record<string, unknown>) => ({ render: [section], sidebar: [] });
const draw = (section: Record<string, unknown>): string => renderRecipeResultPanel({
  route_recipe_id: 'list-things', source_recipe_id: null, render_recipe_id: 'list-things', origin: 'run',
  result: { recipe_id: 'list-things', recipe_hash: 'h', success: true, duration_ms: 1, steps: [], errors: [], output: outputOf(section) },
} as unknown as RecipesResultPanelSnapshot, [], createResultActionRegistry([], new Map(), false, new Set(), new Map(), new Set()), new Map(), new Map(), false);
const inner = (html: string, tag: string): string[] => [...html.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(([, text]) => text!.trim());

const NOTIFIED = { type: 'summary', source: 'step.card', data: { fields: [{ label: 'Notified', value: ['in_app', 'slack'] }, { label: 'Warnings', value: [] }] } };

describe('a card', () => {
  it('says where a notice went, and that a list is empty', () => {
    expect(inner(draw(NOTIFIED), 'dd')).toEqual(['In-app, Slack', 'None']);
  });

  it('says the same in the chat', () => {
    expect(readToolResult(`recued-core/list-things: ${JSON.stringify({ output: outputOf(NOTIFIED) })}`).summary)
      .toEqual([{ label: 'Notified', value: 'In-app, Slack' }, { label: 'Warnings', value: 'None' }]);
  });

  it.each([[true, 'yes'], [false, 'no'], ['true', 'true']])('says %j as “%s”, here and in the chat', (value, shown) => {
    const card = { type: 'summary', source: 'step.card', data: { fields: [{ label: 'Skipped', value }] } };
    expect(inner(draw(card), 'dd')).toEqual([shown]);
    expect(readToolResult(`recued-core/list-things: ${JSON.stringify({ output: outputOf(card) })}`).summary).toEqual([{ label: 'Skipped', value: shown }]);
  });

  // "Filtered by status" stood there with nothing behind it.
  it('⛔ a label never stands alone: an empty value is a dash, and the chat leaves its line out', () => {
    const card = { type: 'summary', source: 'step.card', data: { fields: [{ label: 'Shown', value: 0 }, { label: 'Status', value: '' }, { label: 'Owner' }] } };
    expect(inner(draw(card), 'dd')).toEqual(['0', '—', '—']);
    expect(readToolResult(`recued-core/list-things: ${JSON.stringify({ output: outputOf(card) })}`).summary).toEqual([{ label: 'Shown', value: '0' }]);
  });

  it('a step’s answer in the place of a card is one', () => {
    const html = draw({ type: 'summary', source: 'step.sent', data: { message_id: 'm-1', accepted: ['ana@example.com'], error: null } });
    expect([inner(html, 'dt'), inner(html, 'dd')]).toEqual([['Message ID', 'Accepted'], ['m-1', 'ana@example.com']]);
  });
});

describe('the heading of a section', () => {
  const table = { type: 'table', source: 'step.t', data: { columns: [{ field: 'name', label: 'Name' }], rows: [{ name: 'Kitchen' }] } };

  it('⛔ is not the word for how it is drawn: a list without a heading was called “Table”', () => {
    for (const section of [table, { type: 'text', source: 'step.x', data: 'All read.' }, { type: 'copyable', source: 'step.x', data: 'Hi Ana' }]) {
      expect(inner(draw(section), 'h3')).toEqual([]);
      expect(inner(draw({ ...section, label: 'Photo sets' }), 'h3')).toEqual(['Photo sets']);
    }
  });

  it('is what it is to a reader where that says something', () => {
    expect(inner(draw(NOTIFIED), 'h3')).toEqual(['Summary']);
    expect(inner(draw({ type: 'ai_analysis', source: 'step.x', data: 'Late.' }), 'h3')).toEqual(['What the AI found']);
  });
});

it('a table cell and a line of a checklist say it too', () => {
  const table = { type: 'table', source: 'step.t', data: { columns: [{ field: 'labels', label: 'Labels' }, { field: 'owner', label: 'Owner' }], rows: [{ labels: ['bug', 'ui'], owner: { id: 7, name: 'Ana <b>' } }] } };
  expect(inner(draw(table), 'td')).toEqual(['bug, ui', 'Ana &lt;b&gt;']);
  expect(draw({ type: 'checklist', source: 'step.c', data: { items: [{ label: 'Reviewers', status: 'issue', detail: ['ana', 'tom'] }] } })).toContain('— ana, tom</span>');
});

describe('a table’s texts on a phone', () => {
  const TITLE = 'Replace the walnut dining table and six chairs', NOTE = 'Customer asked twice when the table arrives; please call back before Friday';
  const widths = (...cells: string[]) => [...draw({ type: 'table', source: 'step.t', data: { columns: cells.map((_, i) => ({ field: `f${i}`, label: `Column ${i}` })),
    rows: [Object.fromEntries(cells.map((cell, i) => [`f${i}`, cell]))] } }).matchAll(/<td(?: class="([^"]*)")?>/g)].map(([, name]) => name);

  it('get a wider column where the table scrolls: a day with its time, a title, a comment, and no link', () => {
    expect(widths('Open', '2026-12-18T09:30:00Z', TITLE, NOTE, 'https://example.com/orders-of-this-year/2026-0412/invoices'))
      .toEqual([undefined, 'is-text', 'is-text', 'is-long-text', undefined]);
    expect(widths('1', '2', '3', '4', '客户已经两次询问桌子何时送到请在星期五之前回电谢谢')).toEqual([undefined, undefined, undefined, undefined, 'is-text']);
  });

  it('⛔ stay as they are in a small table, which fits, unless one of them is so long that its row would fill the screen', () => {
    expect(widths('Open', TITLE, NOTE)).toEqual([undefined, undefined, undefined]);
    expect(widths('Open', TITLE, `${NOTE}. ${NOTE}`)).toEqual([undefined, 'is-text', 'is-long-text']);
    expect(widths('Open', TITLE, `https://example.com/orders/${'0123456789'.repeat(10)}`)).toEqual([undefined, undefined, undefined]);
  });
});

describe('a web address', () => {
  const ORDER = 'https://shop.example/orders/2026-0412';
  const card = (value: unknown) => ({ type: 'summary', source: 'step.card', data: { fields: [{ label: 'Order', value }] } });
  const opens = (section: Record<string, unknown>) => [...draw(section).matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, href]) => href);

  it.each([
    ['in a table', { type: 'table', source: 'step.t', data: { columns: [{ field: 'url', label: 'Order' }], rows: [{ url: ORDER }] } }],
    ['on a card', card(ORDER)],
    ['alone in its section', { type: 'text', source: 'step.order_url', data: ORDER }],
    ['in a service’s whole answer', { type: 'text', source: 'step.order.result', data: { orders: [{ name: 'Table', url: ORDER }] } }],
  ])('%s is a link', (_where, section) => { expect(opens(section)).toEqual([ORDER]); });

  it('⛔ in a sentence, in an AI’s answer and in the chat stays text', () => {
    expect(opens(card(`See ${ORDER}`))).toEqual([]);
    expect(opens({ type: 'ai_analysis', source: 'step.brief', data: { summary: ORDER, key_points: [ORDER], action: ORDER } })).toEqual([]);
    expect(readToolResult(`recued-core/list-things: ${JSON.stringify({ output: outputOf(card(ORDER)) })}`).summary).toEqual([{ label: 'Order', value: ORDER }]);
  });
});

it('an AI’s answer of another shape has a line for each field, its times on the reader’s clock', () => {
  const html = draw({ type: 'ai_analysis', source: 'step.next', data: { action: 'Call Ana', due: '2027-01-01T09:30:00Z', reasons: ['No reply', 'Quote ends'] } });
  expect(inner(html, 'p')).toContain(`Action: Call Ana\nDue: ${readableTime('2027-01-01T09:30:00Z')}\nReasons: No reply, Quote ends`);
});

describe('a service’s whole answer in a text section', () => {
  /** Without the columns of codes, which are left out until a person ticks them. */
  const text = (data: unknown) => draw({ type: 'text', source: 'step.rows.result', data }).replace(/<(t[hd])[^>]*\bis-code\b[^>]*>[\s\S]*?<\/\1>/g, '');
  const APPS = { page: 1, total: 240, data: [{ id: '8f14e45f-ceea-467f-a1b2-000000000001', url: 'https://example.com/1', name: 'Web <1>', created: 1798795807 }, { id: '8f14e45f-ceea-467f-a1b2-000000000002', url: 'https://example.com/2', name: 'API', created: 1798795900 }] };

  it('is a table with its other fields below, and the raw data in a closed fold', () => {
    const html = text(APPS);
    expect(inner(html, 'h3')).toEqual(['Details']);
    expect(inner(html, 'th')).toEqual(['Name', 'URL', 'Created']);
    expect(inner(html, 'td')[0]).toBe('Web &lt;1&gt;');
    expect(inner(html, 'td')[2]).toMatch(/^(?:Dec 31, 2026|Jan 1, 2027), /);
    expect([inner(html, 'dt'), inner(html, 'dd')]).toEqual([['Total'], ['240']]);
    expect(html).toContain('&quot;page&quot;: 1');
    expect(html).toContain('Show codes: ID');
    expect(html).toMatch(/<details(?![^>]*\bopen\b)[^>]*>\s*<summary[^>]*>Raw data/);
  });

  it('keeps technical links in raw data without drawing a Links table', () => {
    const links = [{ href: 'https://example.com/clusters/1', rel: 'self' }];
    const html = text({ name: 'Cluster 1', links });
    expect(inner(html, 'dd')).toEqual(['Cluster 1']);
    expect(inner(html, 'th')).toEqual([]);
    for (const data of [links, ['Cluster 1', ...links], { name: 'Cluster 1', links }]) {
      const [visible, raw] = text(data).split('Raw data');
      expect(visible).not.toContain(links[0]!.href);
      expect(raw).toContain(links[0]!.href);
    }
  });

  it.each([
    ['nothing', {}, 'Nothing came back.'],
    ['a list of nothing', [], 'Nothing came back.'],
    ['plain values', ['web', 'api'], '<p class="recipes-result-value">web, api</p>'],
    ['a text, as it came', 'Line 1\n  line 2', '<pre class="recipes-result-pre">Line 1\n  line 2</pre>'],
  ])('of %s', (_what, data, shown) => { expect(text(data)).toContain(shown); });
});

describe('the parts of an answer', () => {
  const parts = (answer: object) => answerParts(answer).map((part) => {
    if ('note' in part) return part.note;
    if ('rows' in part) return `${part.label || '(no heading)'}: ${part.columns.map(({ label }) => label).join(', ')}`;
    return part.fields.map(({ label, value }) => `${label} = ${displayText(value)}`).join(', ');
  });

  it.each([
    ['a list that is what was asked for comes first', { has_more: false, total: 1, data: [{ name: 'Web' }] }, ['(no heading): Name', 'Total = 1']],
    ['any other list where the service has it', { name: 'Web', disks: [{ size: 5 }], region: 'eu' }, ['Name = Web', 'Disks: Size', 'Region = eu']],
    ['a list that is all there is', [{ name: 'Web' }], ['(no heading): Name']],
    ['a list with nothing in it is a field', { name: 'Web', disks: [], errors: [{}] }, ['Name = Web, Disks = None, Errors = None']],
    ['a record in a row by its name', [{ title: 'Fix', owner: { id: 7, name: 'Ana' }, size: { width: 5 } }], ['(no heading): Title, Owner, Size width']],
    ['a field that is empty in all rows is no column', [{ name: 'Web', note: null }, { name: 'API', note: '' }], ['(no heading): Name']],
  ])('%s', (_what, answer, shown) => { expect(parts(answer)).toEqual(shown); });

  it('⛔ a table has eight columns, codes not counted: all of them are in the raw data', () => {
    const row = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`field_${String(i + 1)}`, `word ${String(i)}`]));
    const [table] = answerParts([{ ...row, id: '8f14e45f-ceea-467f-a1b2-000000000001' }]);
    expect('columns' in table! && table.columns.map(({ field }) => field)).toEqual([...Array.from({ length: 8 }, (_, i) => `field_${String(i + 1)}`), 'id']);
  });
});
