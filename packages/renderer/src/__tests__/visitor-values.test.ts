/** What a visitor's page does with values that came as a program writes them. In the app the owner's own panel does it. */
import { describe, expect, it } from 'vitest';
import { renderSection } from '../index.js';

const visitor = { audience: 'public', interactive: false, timeZone: 'Europe/Madrid' } as const;
const card = (value: unknown, context = {}): string => renderSection({ kind: 'summary', data: { fields: [{ label: 'Value', value }] } }, context);
const cell = (value: unknown, context = {}): string => renderSection({ kind: 'table', data: { columns: [{ field: 'v', label: 'Value' }], rows: [{ v: value }] } }, context);

describe('on a visitor’s page', () => {
  it.each([['a card', card], ['a table', cell]])('%s opens an address and gives a time on the named clock', (_where, draw) => {
    expect(draw('https://docs.google.com/document/d/1a/edit', visitor)).toContain('href="https://docs.google.com/document/d/1a/edit" target="_blank" rel="noopener noreferrer"');
    expect(draw('2026-12-22T09:12:44Z', visitor)).toContain('>Dec 22, 2026, 10:12 AM GMT+1<');
    expect(draw('2026-12-22', visitor)).toContain('>2026-12-22<');
  });

  it.each(['http://example.com', 'javascript:alert(1)', 'https://bank.example@evil.example/x', 'See https://example.com', '//example.com'])('%s is no link', (text) => {
    for (const draw of [card, cell]) expect(draw(text, visitor)).not.toContain('<a ');
    expect(renderSection({ kind: 'text', data: text }, visitor)).not.toContain('<a ');
  });

  it.each([['a card', card], ['a table', cell]])('for the owner %s stays as it was: the panel in the app writes its own', (_where, draw) => {
    expect(draw('https://example.com/a')).not.toContain('<a ');
    expect(draw('2026-12-22T09:12:44Z')).toContain('>2026-12-22T09:12:44Z<');
  });

  it('a whole answer keeps every column, the codes last, and a list in a cell is written out', () => {
    const rows = [1, 2].map((n) => ({ id: `0f8fad5b-d9cb-469f-a165-7086772895${n}0`, name: `Order ${n}`, a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, tags: ['oak', 'walnut', 'ash', 'elm'] }));
    const html = renderSection({ kind: 'text', data: rows }, visitor);
    expect([...html.matchAll(/<th[^>]*>([^<]*)<\/th>/gu)].map(([, name]) => name)).toEqual(['Name', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Tags', 'ID']);
    expect(html).toContain('oak, walnut, ash, elm');
  });

  it('a list in a card is complete too, as there is no raw data to look it up in', () => {
    const lines = Array.from({ length: 12 }, (_, n) => ({ name: `Part ${n + 1}`, made_of: [`oak ${n}`, 'glue'] }));
    const html = renderSection({ kind: 'text', data: { number: 'W-2041', tags: Array.from({ length: 30 }, (_, n) => `tag ${n + 1}`), nested: { lines } } }, visitor);
    for (const said of ['tag 1', 'tag 30', 'Part 12', 'oak 11']) expect(html).toContain(said);
  });

  it('two lists called items keep the names of what they are in, in their order', () => {
    const html = renderSection({ kind: 'text', data: { available: { items: [{ name: 'Walnut', price: 15 }] }, sold: { items: [{ name: 'Oak', price: 10 }] } } }, visitor);
    const said = ['Available items', 'Walnut', 'Sold items', 'Oak'].map((word) => html.indexOf(word));
    expect(said).toEqual([...said].sort((a, b) => a - b));
    expect(said).not.toContain(-1);
    // The list that was asked for, with nothing around it but "data", needs no heading.
    expect(renderSection({ kind: 'text', data: { data: { items: [{ name: 'Walnut', price: 15 }] } } }, visitor)).not.toContain('Items');
  });

  it('an empty entry among records costs nobody a field', () => {
    const casey = { name: 'Casey Lee', city: 'Seattle', team: 'Front', company: 'Alder', role: 'Lead', email: 'casey@example.com' };
    const html = renderSection({ kind: 'text', data: { results: [casey, null, { ...casey, name: 'Sam', email: 'sam@example.com' }, {}] } }, visitor);
    expect(html).toContain('<table');
    expect(html.match(/<tr>/gu)).toHaveLength(3);
    for (const said of ['Casey Lee', 'casey@example.com', 'Sam', 'sam@example.com']) expect(html).toContain(said);
    // Beside another kind of entry it is a list of sentences, whole as well.
    expect(renderSection({ kind: 'text', data: { results: [casey, 'more'] } }, visitor)).toContain('casey@example.com');
  });

  it('an amount keeps what else is said of it', () => {
    const html = renderSection({ kind: 'text', data: { total_money: { amount: 1250, currency: 'USD', tip_included: false }, paid_money: { amount: 500, currency: 'USD' } } }, visitor).replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ');
    expect(html).toContain('Total money amount $12.50 Total money tip included no Paid money $5.00');
  });

  it('a cell of a visitor’s table names every entry of a list, and of a record still only the name', () => {
    const jobs = ['Take the old table away', 'Carry the new one upstairs', 'Oil the top twice', 'Leave the key with the neighbour'];
    const people = Array.from({ length: 12 }, (_, n) => ({ name: `Helper number ${n + 1}`, email: `helper${n + 1}@example.com` }));
    const html = renderSection({ kind: 'table', data: { columns: [{ field: 'jobs', label: 'Jobs' }, { field: 'people', label: 'People' }], rows: [{ jobs, people }] } }, visitor);
    for (const said of [...jobs, 'Helper number 12']) expect(html).toContain(said);
    expect(html).not.toMatch(/more\)|helper12@example\.com/u);
    // In the app the raw data has the rest.
    expect(renderSection({ kind: 'table', data: { columns: [{ field: 'jobs', label: 'Jobs' }], rows: [{ jobs }] } })).toContain('(+1 more)');
  });

  it('a time or an address that stands alone is read as one too', () => {
    const at = '2026-12-22T09:12:44Z', when = 'Dec 22, 2026, 10:12 AM GMT+1';
    expect(renderSection({ kind: 'text', data: at }, visitor)).toContain(`<p>${when}</p>`);
    expect(renderSection({ kind: 'text', data: [at] }, visitor)).toContain(when);
    expect(renderSection({ kind: 'text', data: `Ready at ${at}` }, visitor)).toContain(`Ready at ${at}`);
    expect(renderSection({ kind: 'text', data: ' https://example.com/orders/2041 ' }, visitor)).toContain('<a class="web-link" href="https://example.com/orders/2041"');
  });

  it('a file that is not there is named under its heading', () => {
    const html = renderSection({ kind: 'file_artifact', label: 'Your ticket', data: null }, visitor);
    expect(html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ').trim()).toBe('Your ticket There is no file here.');
  });

  it('a group’s heading gives its time on the clock as well', () => {
    const table = { columns: [{ field: 'n', label: 'Order' }], rows: [{ n: 'W-2041', at: '2026-12-22T09:12:44Z' }] };
    expect(renderSection({ kind: 'table', data: table, group_by: 'at' }, visitor)).toContain('>Dec 22, 2026, 10:12 AM GMT+1 <');
  });

  it('on a phone the texts of a table that scrolls get some width, and codes and links none', () => {
    const names = ['a', 'b', 'c', 'd', 'e'], row = { a: '2026-12-22T09:12:44Z', b: 'https://example.com/orders/2041/drawing', c: 'He asked for a drawing of the table before he signs the offer.', d: 'W-2041', e: 3 };
    const widths = (columns: string[]): string[] => [...renderSection({ kind: 'table', data: { columns: columns.map((field) => ({ field, label: field })), rows: [row] } }, visitor).matchAll(/<td(?: class="([^"]*)")?>/gu)].map(([, name]) => name ?? '');
    expect(widths(names)).toEqual(['is-text', '', 'is-long-text', '', '']);
    expect(widths(['a', 'd'])).toEqual(['', '']);
  });

  it('markup in a service’s answer stays text', () => {
    expect(renderSection({ kind: 'text', data: { note: '<img src=x onerror=alert(1)>', list: [{ a: '<script>1</script>' }] } }, visitor)).not.toMatch(/<(?:img|script)/u);
  });
});
