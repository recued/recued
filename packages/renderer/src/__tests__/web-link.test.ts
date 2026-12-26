/** Which texts of a result page are links, and what a link is called. Where the app shows one is
 *  `apps/webclient/src/__tests__/result-lists-for-people.test.ts`. */
import { describe, expect, it } from 'vitest';

import { renderSummaryBlock } from '../summary.js';
import { renderTableBlock } from '../table.js';
import { renderWebLink } from '../web-link.js';

const SHEET = 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0';
const words = (address: string): string | undefined => renderWebLink(address)?.replace(/<[^>]*>/gu, '');

describe('a web address', () => {
  it('opens in a tab of its own, which learns nothing of this one', () => {
    expect(renderWebLink('https://example.com/a?b=1&c="d"')).toBe('<a class="web-link" href="https://example.com/a?b=1&amp;c=%22d%22" target="_blank"'
      + ' rel="noopener noreferrer" title="https://example.com/a?b=1&amp;c=%22d%22">example.com<wbr>/a?b=1&amp;c=&quot;d&quot;</a>');
  });

  it.each([
    ['its site and its end', SHEET, 'docs.google.com/…/edit'],
    ['all of it when it is short', 'https://github.com/acme/app/issues/12', 'github.com/acme/app/issues/12'],
    ['its site alone', 'https://www.example.com/', 'example.com'],
    ['its site with a port', 'https://nas.local:5001/photos/', 'nas.local:5001/photos/'],
    ['the start of a long end', 'https://example.com/news/2026/12/18/northwind-opens-a-second-warehouse/', 'example.com/…/northwind-opens-a-second-w…'],
    ['a page without its long question', `https://example.com/callback?code=${'a'.repeat(40)}`, 'example.com/callback…'],
    ['a site without its long question', `https://example.com?code=${'a'.repeat(40)}`, 'example.com/…'],
    ['the letters that its codes stand for', 'https://files.example/2026/12/exports/Angebot%20M%C3%BCller.pdf', 'files.example/…/Angebot Müller.pdf'],
    ['codes that stand for nothing', 'https://example.com/100%/%E4', 'example.com/100%/%E4'],
  ])('is called by %s', (_what, address, name) => { expect(words(address)).toBe(name); });

  it('⛔ names the site that opens, in full, whatever the address looks like', () => {
    const long = `${'a-long-name-'.repeat(5)}of-a-site.example`;
    expect(words(`https://${long}/2026/12/18/the-page-that-it-opens`)).toBe(`${long}/…/the-page-that-it-opens`);
    // The first letter is a Cyrillic one, and `\` is a `/` to every browser.
    expect([words('https://аpple.com/'), words('https://bank.example\\@other.example')]).toEqual(['xn--pple-43d.com', 'bank.example/@other.example']);
    // U+202E writes what follows it from right to left: "invoice.exe.pdf".
    expect(words('https://files.example/invoice%E2%80%AEfdp.exe')).toBe('files.example/invoice%E2%80%AEfdp.exe');
    expect(words('https://files.example/invoice\u202Efdp.exe')).toBe('files.example/invoice%E2%80%AEfdp.exe');
  });

  it.each([
    'http://example.com/a', 'javascript:alert(1)', 'mailto:ana@example.com', '//example.com/a', 'example.com/a', '#data/contact/ana',
    'https://', 'https:example.com', 'https:///example.com', 'https://[::1', 'https://bank.example@other.example/', 'https://:secret@example.com/',
    'See https://example.com/a', 'https://example.com/a, https://example.com/b', ' https://example.com/a', '', '—',
  ])('⛔ is no other text: %j', (text) => { expect(renderWebLink(text)).toBeNull(); });

  it('⛔ stays text on a visitor’s page, where a recipe gives a link button for what may be opened', () => {
    const table = renderTableBlock({ columns: [{ field: 'sheet', label: 'Sheet' }], rows: [{ sheet: SHEET }] });
    const card = renderSummaryBlock({ fields: [{ label: 'Sheet', value: SHEET }] });
    for (const html of [table, card]) { expect(html).toContain(SHEET); expect(html).not.toContain('<a'); }
  });
});
