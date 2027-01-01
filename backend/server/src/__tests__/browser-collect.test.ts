import { describe, expect, it, vi } from 'vitest';
import { parseBrowserActSteps, parseBrowserCollectSpec, readBrowserFailure, type BrowserCollectSpec } from '@recued/contracts';
import { BROWSER_COLLECT_READY_WAIT_MS, collectBrowserPages, type BrowserCollectPage } from '../bridges/browser-collect.js';
import type { ResolvedCall } from '@recued/ingredients';
import type { BridgeResult } from '@recued/contracts';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { readCollectionCheckpoint, saveCollectionCheckpoint, type CollectionPrefix } from '../bridges/browser-collection-checkpoint.js';
import { BROWSER_DATA_LIMITS, createBrowserDataStore } from '../bridges/browser-data-store.js';
import type { DispatchRequest } from '../bridges/dispatcher.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { withRunAbortContext } from '../execution/run-abort-context.js';
import type { BrowserTrials } from '../bridges/browser-trials.js';

const row = (name: string, tags = 'news') => `<article class="item"><span class="name">${name}</span><a href="/${name}">Link</a><span class="tag">${tags}</span></article>`;
const page = (n: number, html: string): BrowserCollectPage => ({ page: `7:DOC${n}`, url: `https://example.com/list/${n}`,
  title: `Page ${n}`, html: `<main>${html}</main>`, truncated: false });
const next = (n: number) => `<a href="/list/${n}">Next →</a>`;
const spec = (change: Record<string, unknown> = {}): BrowserCollectSpec => {
  const parsed = parseBrowserCollectSpec({ items: 'article.item', fields: { name: '.name', tags: { selector: '.tag', many: true } },
    next: { text: 'Next' }, max_pages: 5, ...change });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.spec;
};
const run = (pages: BrowserCollectPage[], change: Record<string, unknown> = {}, maxChars?: number) => {
  const read = vi.fn(async (n: number) => pages[n - 1]!);
  const navigate = vi.fn(async (_address: string, n: number) => pages[n]!);
  return { read, navigate, result: collectBrowserPages({ spec: spec(change), read, navigate, assertActive() {}, maxChars }) };
};

describe('numeric inputs before calculation', () => {
  const check = { field: 'amount', count: 2, format: { style: 'currency', unit: '€', decimal: ',', group: '.' },
    min: 0, max: 1234.56, row_matches: [{ field: 'category', equals: 'Phone' }] };
  const options = { dedupe_by: ['name'], fields: { name: '.name', category: '.tag', amount: '.amount' }, verify_numbers: check };
  const offer = (name: string, amount: string, kind = 'Phone') =>
    row(name, kind).replace('</article>', '<span class="amount">' + amount + '</span></article>');
  const a = offer('A', '0,00 €'), b = offer('B', '1.234,56 €');

  it('keeps both endpoints and the original displayed text, with one identity per row across pages', async () => {
    const result = await run([settled(1, a + next(2)), settled(2, b)], options).result;
    expect(result).toMatchObject({ count: 2, complete: true, verified_numbers: check,
      records: [{ values: { amount: '0,00 €' } }, { values: { amount: '1.234,56 €' } }] });
  });

  it('rejects a bad last row without exposing the valid prefix or following an unnecessary link', async () => {
    for (const [bad, reason] of [
      [a, 'repeated_item'], [offer('B', '10 €', 'Case'), 'ineligible_row'], [offer('B', '1.234,57 €'), 'number_out_of_range'],
      [offer('B', '-0,01 €'), 'number_out_of_range'], [offer('B', '$12'), 'number_format_mismatch'],
      [offer('B', '1.234,56000000001 €'), 'number_format_mismatch'], [offer('B', '12 € 14 €'), 'number_format_mismatch'],
      [offer('B', '<s>12 €</s>'), 'field_unverified'], [b.replace('class="amount"', 'hidden class="amount"'), 'field_unverified'],
      [b.replace('class="amount"', 'class="amount" aria-busy="true"'), 'field_unverified'],
      [b.replace('</article>', '<span class="amount">10 €</span></article>'), 'field_unverified'],
    ] as const) {
      const t = run([settled(1, a + next(2)), settled(2, bad + next(3))], options);
      expect(await t.result, bad).toMatchObject({ records: [], complete: false,
        search_failure: { page: 2, scanned: 2, reason, automatic_retry: false } });
      expect(t.navigate).toHaveBeenCalledTimes(1);
    }
  });

  const choice = '<select class="color"><option selected>Black</option><option>Blue</option></select>';
  const storage = (name: string, slots = '11 game cards', control = choice) =>
    offer(name, '9,99 €', 'Black').replace('</article>', control + '<span class="slots">' + slots + '</span></article>');
  const variant = { field: 'category', equals: 'Black', selected_in: 'select.color' };
  const storageCheck = { ...check, capacity: { field: 'slots', min: 11, unit: 'game cards' }, row_matches: [variant] };
  const storageOptions = { ...options, fields: { ...options.fields, slots: '.slots' }, verify_numbers: storageCheck };

  it('checks every capacity in its own unit and rejects a bad final item without releasing the first', async () => {
    const first = storage('A', '24 game cards');
    expect(await run([settled(1, first + storage('B'))], storageOptions).result).toMatchObject({
      complete: true, verified_numbers: storageCheck, records: [{ values: { slots: '24 game cards' } }, { values: { slots: '11 game cards' } }] });
    for (const slots of ['10 game cards', '10 game cards and 24 SD cards', '24 SD cards', '11–20 game cards',
      '11.5 game cards', '9007199254740993 game cards', '<s>24 game cards</s>']) {
      const reason = slots.startsWith('<') ? 'field_unverified' : slots === '10 game cards' ? 'capacity_insufficient' : 'capacity_unverified';
      const t = run([settled(1, first + storage('B', slots) + next(2))], storageOptions);
      expect(await t.result, slots).toMatchObject({ records: [], complete: false, search_failure: { scanned: 2, reason, automatic_retry: false } });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  it('requires a live, unique choice inside each item and a separate matching display', async () => {
    const labeled = choice.replace('selected>Black', 'label="Black" selected>BK');
    expect(await run([settled(1, storage('A') + storage('B', undefined, labeled))], storageOptions).result).toMatchObject({ complete: true });
    for (const control of ['', choice + choice, choice.replace('selected', 'disabled selected'), choice.replace('Blue', 'Black'),
      choice.replace('selected', 'value="" selected'), choice.replace('selected', 'label="Blue" selected'),
      choice.replace('Blue', 'Black').replace('selected>Black', 'selected>Blue'), choice.replace('class=', 'multiple class='),
      '<fieldset disabled>' + choice + '</fieldset>', choice.replace('class=', 'aria-busy="true" class=')]) {
      const t = run([settled(1, choice + storage('A') + storage('B', undefined, control))], storageOptions);
      expect(await t.result, control).toMatchObject({ records: [], search_failure: { reason: 'selection_unverified', scanned: 2 } });
    }
    const fields = { ...storageOptions.fields, finish: '.finish' };
    const row_matches = [variant, { ...variant, field: 'finish', selected_in: '.color' }];
    const body = storage('A').replace('</article>', '<span class="finish">Black</span></article>');
    expect(await run([settled(1, body)], { ...storageOptions, fields, verify_numbers: { ...storageCheck, count: 1, row_matches } }).result)
      .toMatchObject({ records: [], search_failure: { reason: 'selection_unverified' } });
  });

  it('requires the exact population, settled documents and exhaustion even after the expected count', async () => {
    for (const [input, reason] of [
      [settled(1, a), 'number_count_mismatch'], [settled(1, a + b + offer('C', '14 €')), 'number_count_mismatch'],
      [settled(1, a + b + next(2)), 'max_pages'], [{ ...settled(1, a + b), settled: false }, 'not_settled'],
      [{ ...settled(1, a + b), document_response_status: 403 }, 'http_error'],
    ] as const) {
      expect(await run([input], { ...options, max_pages: 1 }).result)
        .toMatchObject({ records: [], complete: false, search_failure: { reason } });
    }
  });
});

const verify_empty = { region: 'main', applied: { selector: '.filters', text: 'Books only' },
  marker: { selector: '.empty', text: 'No results' }, blocked_by: '.denied' };
const applied = '<p class="filters">Books only</p>', empty = '<p class="empty">No results</p>';
const settled = (n: number, body: string) => ({ ...page(n, body), document_response_status: 200, loading: false, settled: true });
const filtered = { fields: { name: '.name', category: '.tag' }, dedupe_by: ['name'],
  verify_empty: { ...verify_empty, total: '.total', row_matches: [{ field: 'category', equals: 'books' }] } };
const listing = (n: number, total: number, html: string) => settled(n, applied + '<span class="total">' + total + '</span>' + html);

describe('one result per requested row', () => {
  const options = { next: undefined, max_pages: 1, fields: { name: '.name', guests: '.tag', rate: 'p' },
    dedupe_by: ['name', 'guests'], verify_rows: [{ name: 'Loft', guests: '2' }, { name: 'Loft', guests: '3' }] };
  const room = (guests: string, rate: string) => row('Loft', guests).replace('</article>', '<p>' + rate + '</p></article>');
  const a = room('2', '$95'), b = room('3', 'Unavailable');
  it('matches composite identities in any order and returns the observed outcome separately', async () => {
    expect(await run([settled(1, b + a)], options).result).toMatchObject({ complete: true, count: 2,
      verified_rows: { count: 2, checked_fields: ['name', 'guests'] },
      records: [{ values: { guests: '3', rate: 'Unavailable' } }, { values: { guests: '2', rate: '$95' } }] });
  });
  it('withholds the entire set on substitutions, ambiguous evidence or missing keys', async () => {
    for (const [html, reason] of [[a, 'row_count_mismatch'], [a + b + room('4', '$99'), 'row_count_mismatch'],
      [a + a, 'repeated_item'], [a + room('4', '$95'), 'row_identity_mismatch'], [a + room('3', '<s>$100</s>'), 'field_unverified'],
      [a + room('3', '<textarea>draft</textarea>'), 'field_unverified'], [a + b.replace('class="name"', 'class="name" hidden'), 'field_unverified']] as const) {
      const { read, result } = run([settled(1, html)], options);
      const stopped = await result;
      expect(stopped).toMatchObject({ complete: false, records: [], search_failure: { reason, automatic_retry: false } });
      expect(stopped.verified_rows).toBeUndefined();
      expect(read).toHaveBeenCalledTimes(1);
    }
    const alias = { ...options, fields: { ...options.fields, rate: 'span.name' } };
    expect(await run([settled(1, a + b)], alias).result).toMatchObject({ records: [], search_failure: { reason: 'field_unverified' } });
  });
});

describe('directions before comparison', () => {
  const fields = { start: { selector: '.start', attribute: 'value' }, end: '.end', mode: '.travel', name: 'h2', length: '.distance', time: 'time' };
  const verify_routes = { count: 2, url: 'https://example.com/list/1', from: { field: 'start', equals: 'Campus' },
    to: { field: 'end', equals: 'Station' }, mode: { field: 'mode', equals: 'Walk' }, distance: 'length', duration: 'time' };
  const options = { fields, verify_routes, next: undefined, max_pages: 1, dedupe_by: ['name'] };
  const trip = (name: string, length: string, duration: string) => '<article class="item"><h2>' + name + '</h2>'
    + '<input class="start" type="search" value="Campus"><b class="end">Station</b><span class="travel">Walk</span>'
    + '<span class="distance">' + length + '</span><time>' + duration + '</time></article>';
  const first = trip('A', '1.007 km', '0:22'), last = trip('B', '950m', '10:33');

  it('preserves original measures and converts without rounding distances or treating hours as decimals', async () => {
    const result = await run([settled(1, first + last)], options).result;
    expect(result).toMatchObject({ complete: true, count: 2, verified_routes: { count: 2, mode: 'Walk', distance_unit: 'm', duration_unit: 'min' },
      records: [{ values: { length: '1.007 km', time: '0:22', distance_m: '1007', duration_min: '22' } },
        { values: { length: '950m', time: '10:33', distance_m: '950', duration_min: '633' } }] });
  });

  it('rejects a bad final alternative without retaining a valid prefix or reusing another item’s fields', async () => {
    for (const [bad, reason] of [
      [last.replace('Campus', 'Station'), 'route_endpoints_unverified'], [last.replace('Walk', 'Bike'), 'route_mode_unverified'],
      [last.replace('type="search"', 'type="hidden"'), 'field_unverified'], [last.replace('class="end"', 'hidden class="end"'), 'field_unverified'],
      [last.replace('950m', '<s>950m</s>'), 'field_unverified'], [last.replace('<time>', '<time aria-busy="true">'), 'field_unverified'],
      [last.replace('<b class="end">Station</b>', ''), 'field_unverified'], [first, 'repeated_item'], ['', 'route_count_mismatch'],
    ] as const) {
      const t = run([settled(1, first + bad)], options);
      const result = await t.result;
      expect(result, bad).toMatchObject({ complete: false, records: [], search_failure: { reason, automatic_retry: false } });
      expect(result.verified_routes).toBeUndefined();
      expect(t.read).toHaveBeenCalledTimes(1);
    }
  });

  it('requires a single positive metric distance and complete hours and minutes in the resolved document', async () => {
    for (const [distance, duration] of [['1.2345km', '1:23'], ['1,500m', '2:30'], ['950m to 1km', '0:11'], ['-1km', '1:00'],
      ['0m', '0:00'], ['500m', '1:60'], ['500m', '0:7'], ['500m', '1:05:00'], ['500m', '15 min']]) {
      const result = await run([settled(1, first + trip('B', distance!, duration!))], options).result;
      expect(result).toMatchObject({ records: [], search_failure: { reason: 'route_measure_unverified' } });
    }
    expect(await run([{ ...settled(1, first + last), url: verify_routes.url + '?previous=1' }], options).result)
      .toMatchObject({ records: [], search_failure: { reason: 'route_not_applied' } });
  });
});

describe('checkpoints for complete pages', () => {
  const start = { ...filtered, fields: { ...filtered.fields, id: { selector: 'a', attribute: 'href' } },
    dedupe_by: ['id'], max_pages: 1, checkpoint: true, where: { field: 'name', equals: 'B' } };
  const ref = 'collection:' + 'a'.repeat(36);
  const collect = (pages: BrowserCollectPage[], prefix?: CollectionPrefix, change: Record<string, unknown> = {}) => {
    let paused: CollectionPrefix | undefined;
    const read = vi.fn(async () => pages.shift()!);
    const result = collectBrowserPages({ spec: spec({ ...start, ...(prefix && { resume_from: ref }), ...change }), prefix, read,
      assertActive() {}, pause: state => { paused = state; }, navigate: async url => ({ page: pages[0]!.page, url }) });
    return { result, read, paused: () => paused };
  };

  it('keeps the hidden identities, total, visited pages and one stale read across resumes', async () => {
    const initial = collect([listing(1, 2, row('A', 'music') + next(2)), listing(1, 3, row('A', 'books') + next(2))]);
    expect(await initial.result).toMatchObject({ complete: false, records: [], scanned: 1 });
    const prefix = initial.paused()!;
    expect(prefix).toMatchObject({ records: [], rechecked_page: 1, total: 3 });
    for (const [snapshot, reason] of [
      [listing(2, 3, row('A', 'books')), 'repeated_item'],
      [listing(2, 4, row('B', 'books')), 'inventory_mismatch'],
      [listing(2, 3, row('B', 'books') + next(1)), 'repeated_page'],
      [listing(2, 3, row('B', 'books') + next(3).replace('/3', '/3#other')), 'invalid_next_address'],
      [listing(2, 3, row('B', 'music')), 'row_filter_mismatch'],
      [{ ...listing(2, 3, row('B', 'books')), url: prefix.next_url + '#other' }, 'unexpected_page'],
      [{ ...listing(2, 3, row('B', 'books')), document_response_status: 403 }, 'http_error'],
    ] as const) {
      const resumed = collect([snapshot], prefix);
      expect(await resumed.result).toMatchObject({ complete: false, records: [], search_failure: { page: 2, reason, automatic_retry: false } });
      expect(resumed.read).toHaveBeenCalledTimes(1);
      expect(resumed.paused()).toBeUndefined();
    }
    const second = collect([listing(2, 3, row('B', 'books') + next(3))], prefix);
    expect(await second.result).toMatchObject({ complete: false, records: [], scanned: 2 });
    const end = collect([listing(3, 3, row('C', 'books'))], second.paused()!);
    expect(await end.result).toMatchObject({ complete: true, scanned: 3, count: 1, search: { reported_total: 3, rechecked_page: 1 },
      records: [{ values: { name: 'B' }, sources: [{ page: 2, item: 1 }] }], coverage: { complete: true, pages_processed: 3 } });
    expect(prefix.pages).toHaveLength(1);
  });

  it('stops at the combined page ceiling without offering a checkpoint that could never advance', async () => {
    let prefix: CollectionPrefix | undefined;
    for (let window = 0; window < 5; window++) {
      const pages = Array.from({ length: 20 }, (_, i) => {
        const n = window * 20 + i + 1;
        return listing(n, 101, row(String(n), 'books') + next(n + 1));
      });
      const scan = collect(pages, prefix, { max_pages: 20 });
      const result = await scan.result;
      expect(result.scanned).toBe((window + 1) * 20);
      prefix = scan.paused();
      if (window === 4) {
        expect(prefix).toBeUndefined();
        expect(result.search_failure).toMatchObject({ page: 100, reason: 'max_pages', automatic_retry: false });
      } else expect(prefix).toBeDefined();
    }
  });

  it('does not split a page at an item limit or accept an oversized first page as progress', async () => {
    const a = listing(1, 3, row('A', 'books') + next(2)), b = listing(2, 3, row('B', 'books') + row('C', 'books'));
    const start = collect([a, b], undefined, { max_pages: 2, max_items: 2 });
    expect(await start.result).toMatchObject({ stop_reason: 'max_items', scanned: 1, records: [] });
    const prefix = start.paused()!;
    expect(prefix.next_url).toBe(b.url);
    const tooSmall = collect([b], prefix, { max_items: 1 });
    expect(await tooSmall.result).toMatchObject({ search_failure: { reason: 'max_items' } });
    expect(tooSmall.paused()).toBeUndefined();
    expect(await collect([b], prefix, { max_items: 2 }).result).toMatchObject({ complete: true, scanned: 3, count: 1 });
  });

  it('does not let a checkpoint supply data or outlive its owner and expiry', async () => {
    let time = 0;
    const store = createBrowserDataStore(() => time);
    const a = collect([listing(1, 2, row('B', 'books') + next(2))]);
    await a.result;
    const prefix = a.paused()!;
    const token = saveCollectionCheckpoint(store, 'caller', spec(start), 'bridge', prefix);
    const step = { ...spec(start), resume_from: token, url: prefix.next_url };
    expect(() => store.read('caller', token.replace('collection:', 'data:'))).toThrow(/unavailable/);
    expect(() => readCollectionCheckpoint(store, 'other', step)).toThrow(/unavailable/);
    expect(readCollectionCheckpoint(store, 'caller', step).prefix.records).toHaveLength(1);
    time += BROWSER_DATA_LIMITS.ttl_ms;
    expect(() => readCollectionCheckpoint(store, 'caller', step)).toThrow(/expired/);
  });
});

describe('verified search results', () => {
  const check = { ...filtered, verify_empty: { ...filtered.verify_empty, fresh: { empty_for: '.returned' } } };
  const echo = '<span class="returned">Books only</span>';
  const pending = listing(1, 0, empty);
  it('discards a provisional zero and shares the single reread with mismatched rows in either order', async () => {
    const wrong = listing(1, 1, row('A', 'music'));
    for (const [first, second, expected] of [
      [pending, listing(1, 1, row('A', 'books')), { complete: true, count: 1, search: { basis: 'rows', reported_total: 1, rechecked_page: 1 } }],
      [pending, listing(1, 0, '<section>' + echo + empty + '</section>'), { complete: true, count: 0, search: { basis: 'empty_for_filter', rechecked_page: 1 } }],
      [pending, wrong, { complete: false, records: [], search_failure: { reason: 'row_filter_mismatch', rechecked_page: 1 } }],
      [wrong, pending, { complete: false, records: [], search_failure: { reason: 'empty_filter_unverified', rechecked_page: 1 } }],
    ] as const) {
      const read = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
      const navigate = vi.fn();
      expect(await collectBrowserPages({ spec: spec(check), read, navigate, assertActive() {} })).toMatchObject(expected);
      expect(read).toHaveBeenCalledTimes(2);
      expect(navigate).not.toHaveBeenCalled();
    }
  });

  it('requires one independent result label beside the marker, outside controls', async () => {
    for (const body of [echo + empty, echo + '<section>' + empty + '</section>',
      '<section hidden>' + echo + '</section><section>' + empty + '</section>',
      '<section><button class="returned">Books only</button>' + empty + '</section>',
      '<section>' + echo + echo + empty + '</section>', '<section>' + echo.replace('Books', 'Music') + empty + '</section>']) {
      const { result, read } = run([listing(1, 0, body)], check);
      expect(await result, body).toMatchObject({ complete: false, records: [], search_failure: {
        reason: 'empty_filter_unverified', page: 1, scanned: 0, rechecked_page: 1, automatic_retry: false } });
      expect(read).toHaveBeenCalledTimes(2);
    }
  });

  it('discards the entire stale page before accepting a changed total, a reused identity or a confirmed empty view', async () => {
    const stale = listing(1, 2, row('Old', 'books') + row('A', 'music') + next(2));
    for (const fresh of [listing(1, 1, row('A', 'books')), listing(1, 0, empty)]) {
      const read = vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce(fresh);
      const navigate = vi.fn();
      const out = await collectBrowserPages({ spec: spec(filtered), read, navigate, assertActive() {} });
      const count = fresh.html.includes(empty) ? 0 : 1;
      expect(out).toMatchObject({ complete: true, count, scanned: count, duplicates: 0,
        coverage: { pages_processed: 1, items_processed: count }, search: { reported_total: count, rechecked_page: 1,
          basis: count ? 'rows' : 'empty_marker' }, pages: [{ items: count }] });
      expect(out.records.map(r => r.values.name)).toEqual(count ? ['A'] : []);
      expect(read).toHaveBeenCalledTimes(2);
      expect(navigate).not.toHaveBeenCalled();
    }
  });

  it('keeps the verified prefix only if the later page recovers, with a single reread budget across all pages', async () => {
    const first = listing(1, 2, row('A', 'books') + next(2)), second = listing(2, 2, row('B', 'books'));
    const bad = listing(2, 2, row('B', 'music'));
    for (const prior of [false, true]) {
      const read = vi.fn(async (n: number, _ms: number, again?: boolean) =>
        n === 1 ? prior && !again ? listing(1, 2, row('A', 'music')) : first : again ? second : bad);
      const navigate = vi.fn(async () => second);
      const out = await collectBrowserPages({ spec: spec(filtered), read, navigate, assertActive() {} });
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(read.mock.calls.map(([n]) => n)).toEqual(prior ? [1, 1, 2] : [1, 2, 2]);
      if (prior) expect(out).toMatchObject({ complete: false, records: [], search_failure: {
        reason: 'row_filter_mismatch', page: 2, rechecked_page: 1, scanned: 1 } });
      else expect(out).toMatchObject({ complete: true, count: 2, scanned: 2, search: { checked_fields: ['category'], rechecked_page: 2 },
        records: [{ values: { name: 'A' } }, { values: { name: 'B' } }] });
    }
  });

  it('requires a fresh, settled result from the same document, URL and filter after disagreement', async () => {
    const stale = listing(1, 1, row('A', 'music')), fresh = listing(1, 1, row('A', 'books'));
    for (const [change, reason] of [
      [{ page: '7:OTHER' }, 'unexpected_page'], [{ url: fresh.url + '#changed' }, 'unexpected_page'],
      [{ document_response_status: 403 }, 'http_error'], [{ truncated: true }, 'page_truncated'],
      [{ loading: true }, 'page_loading'], [{ settled: false }, 'not_settled'],
      [{ html: fresh.html.replace('Books only', 'All') }, 'search_not_applied'],
      [{ html: fresh.html.replace('books', 'news') }, 'row_filter_mismatch'],
    ] as const) {
      const read = vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce({ ...fresh, ...change });
      const ready = vi.fn();
      const out = await collectBrowserPages({ spec: spec(filtered), read, ready, navigate: vi.fn(), assertActive() {} });
      expect(out).toMatchObject({ complete: false, records: [], search_failure: { reason, rechecked_page: 1 } });
      expect(read).toHaveBeenCalledTimes(2);
      expect(ready).not.toHaveBeenCalled();
    }
  });

  it('checks all requested row fields and keeps the original deadline even if a late reread would match', async () => {
    let time = 0;
    const rules = [...filtered.verify_empty.row_matches, { field: 'name', equals: 'A' }];
    const read = vi.fn(async (_n: number, ms: number, again?: boolean, wait?: number) => {
      if (!again) { time += 600; return listing(1, 1, row('B', 'books')); }
      expect(ms).toBe(400);
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(ms);
      time += ms;
      return listing(1, 1, row('A', 'books'));
    });
    const out = await collectBrowserPages({ read, navigate: vi.fn(), now: () => time, assertActive() {},
      spec: spec({ ...filtered, max_seconds: 1, verify_empty: { ...filtered.verify_empty, row_matches: rules } }) });
    expect(read).toHaveBeenCalledTimes(2);
    expect(out).toMatchObject({ complete: false, records: [], search_failure: { reason: 'max_seconds', rechecked_page: 1 } });
  });

  it('does not spend a reread on an unrelated local miss, inaccessible field or a denied view', async () => {
    const current = listing(1, 1, row('A', 'books'));
    const local = run([current], { ...filtered, where: { field: 'category', equals: 'music' } });
    expect(await local.result).toMatchObject({ complete: true, count: 0, search: { basis: 'inventory', checked_fields: ['category'] } });
    expect(local.read).toHaveBeenCalledTimes(1);
    for (const html of [row('A').replace('class="tag"', 'class="tag" hidden'), row('A').replace('tag', 'other'),
      row('A') + '<div class="denied">Sign in</div>']) {
      const t = run([listing(1, 1, html)], filtered);
      expect(await t.result).toMatchObject({ complete: false, search_failure: { reason: html.includes('denied') ? 'access_notice' : 'field_unverified' } });
      expect(t.read).toHaveBeenCalledTimes(1);
    }
  });

  it('requires a visible exact marker and applied query from a single ready region', async () => {
    const first = settled(1, applied + empty);
    expect(await run([first], { verify_empty }).result).toMatchObject({
      complete: true, count: 0, search: { status: 'empty', basis: 'empty_marker' } });
    for (const [body, reason] of [
      [applied, 'empty_unconfirmed'], [applied + empty + empty, 'empty_unconfirmed'],
      [applied + empty.replace('No results', 'Checking'), 'empty_unconfirmed'],
      [applied + '<div hidden>' + empty + '</div>', 'empty_unconfirmed'],
      [applied + '</main>' + empty + '<div>', 'empty_unconfirmed'],
      [applied + empty + next(2), 'conflicting_results'], [applied + row('A') + empty, 'conflicting_results'],
      ['<textarea class="filters">Books only</textarea>' + empty, 'search_not_applied'],
      [applied.replace('Books only', 'Books only in Paris') + empty, 'search_not_applied'],
      [applied + empty + '<div aria-busy="true"></div>', 'page_busy'],
      [applied + empty + '<div class="denied">Sign in</div>', 'access_notice'],
      [applied + empty + '<main></main>', 'scope_unverified'],
    ] as const) {
      const t = run([settled(1, body)], { verify_empty });
      expect(await t.result, body).toMatchObject({ complete: false, records: [], search_failure: { reason, automatic_retry: false } });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  it('rejects a draft URL, missing readiness or response evidence even with an empty message', async () => {
    const first = settled(1, empty);
    const options = { max_pages: 1, verify_empty: { ...verify_empty, applied: { url: first.url } } };
    expect(await run([first], options).result).toMatchObject({ complete: true, search: { status: 'empty' } });
    for (const [change, reason] of [
      [{ url: first.url + '#draft' }, 'search_not_applied'], [{ document_response_status: undefined }, 'response_unconfirmed'],
      [{ document_response_status: 206 }, 'response_unconfirmed'], [{ document_response_status: 429 }, 'http_error'],
      [{ settled: undefined }, 'not_settled'], [{ settled: false }, 'not_settled'], [{ loading: true }, 'page_loading'],
      [{ loading: undefined }, 'readiness_unknown'], [{ truncated: true }, 'page_truncated'],
    ] as const) {
      expect(await run([{ ...first, ...change }], options).result).toMatchObject({ complete: false, search_failure: { reason } });
    }
  });

  it('reconciles distinct identities before filtering and discards partial results on any later failure', async () => {
    const options = { verify_empty: { ...verify_empty, total: '.total' }, dedupe_by: ['name'], where: { field: 'tags', equals: 'books' } };
    const header = applied + '<span class="total">2</span>';
    const first = settled(1, header + row('A') + next(2)), last = settled(2, header + row('B'));
    expect(await run([first, last], options).result).toMatchObject({ count: 0, scanned: 2, complete: true,
      search: { status: 'empty', basis: 'inventory', reported_total: 2 } });
    expect(await run([first, settled(2, header + row('B', 'books'))], options).result)
      .toMatchObject({ count: 1, search: { status: 'found', basis: 'rows' } });
    for (const [pages, change, reason] of [
      [[first], { max_pages: 1 }, 'max_pages'], [[first], { max_items: 1 }, 'max_items'],
      [[settled(1, header + row('A'))], {}, 'inventory_mismatch'],
      [[first, settled(2, header + row('A'))], {}, 'repeated_item'],
      [[first, settled(2, header.replace('2', '3') + row('B'))], {}, 'inventory_mismatch'],
      [[first, settled(2, header.replace('Books', 'Films') + row('B'))], {}, 'search_not_applied'],
      [[settled(1, header + row('A', 'books') + next(2)), { ...last, document_response_status: 403 }], {}, 'http_error'],
    ] as const) {
      const out = await run([...pages], { ...options, ...change }).result;
      expect(out).toMatchObject({ complete: false, records: [], coverage: { complete: false }, search_failure: { reason } });
      expect(out.search ?? out.next_url ?? out.linked_targets).toBeUndefined();
    }
  });
});

describe('browser collection over fresh cleaned pages', () => {
  const lookup = { field: 'name', equals: 'Ada', stop_on_match: true, search_field: '#search' };
  const search = '<input type="search" id="search" ref="e5">';
  const readyPage = (n: number, html: string) => ({ ...page(n, html), loading: false });

  it('counts distinct retained matches and finishes checking the page before leaving Next alone', async () => {
    const pages = [readyPage(1, row('Ada') + row('Grace', 'books') + next(2)),
      readyPage(2, row('Ada') + row('Lin') + row('Eve') + next(3)), readyPage(3, row('Tim'))];
    const options = { dedupe_by: ['name'], where: { field: 'tags', equals: 'news' }, stop_after_records: 2 };
    const t = run(pages, options);
    expect(await t.result).toMatchObject({ count: 3, scanned: 5, duplicates: 1, complete: false,
      coverage: { pages_processed: 2, complete: false }, stop_reason: 'record_target_reached', next_url: pages[2]!.url,
      records: [{ values: { name: 'Ada' }, sources: [{ page: 1, item: 1 }, { page: 2, item: 1 }] },
        { values: { name: 'Lin' } }, { values: { name: 'Eve' } }] });
    expect(t.navigate).toHaveBeenCalledTimes(1);
    expect(t.read).toHaveBeenCalledTimes(2);
    expect(await run(pages, { ...options, stop_after_records: 4 }).result)
      .toMatchObject({ count: 4, stop_reason: 'next_not_found', complete: true });
  });

  it('does not mistake a partial scan, a conflict or an uncertain continuation for a reached record target', async () => {
    for (const [first, reason] of [
      [page(1, row('Ada') + next(2)), 'readiness_unknown'],
      [{ ...page(1, row('Ada') + next(2)), loading: true }, 'page_loading'],
      [readyPage(1, row('Ada') + row('Ada', 'books') + next(2)), 'conflicting_duplicate'],
      [readyPage(1, row('Ada') + next(2) + next(3)), 'ambiguous_next'],
      [readyPage(1, row('Ada') + row('Lin') + row('Eve') + next(2)), 'max_items'],
    ] as const) {
      const t = run([first], { stop_after_records: 1, max_items: 2, dedupe_by: ['name'] });
      expect(await t.result).toMatchObject({ complete: false, stop_reason: reason });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  it('checks the whole matching page, keeps all matches and leaves ordinary collection exhaustive', async () => {
    const pages = [readyPage(1, row('Grace') + next(2)),
      readyPage(2, search + row('Ada') + row('Ada', 'books') + next(3)), readyPage(3, row('Ada', 'sports'))];
    const found = run(pages, { where: lookup });
    expect(await found.result).toMatchObject({ stop_reason: 'match_found', count: 2, scanned: 3, complete: false,
      coverage: { pages_processed: 2, complete: false }, records: [
        { sources: [{ page: 2, item: 1 }] }, { sources: [{ page: 2, item: 2 }] }] });
    expect(found.navigate).toHaveBeenCalledTimes(1);
    const all = run(pages, { where: { field: 'name', equals: 'Ada' } });
    expect(await all.result).toMatchObject({ count: 3, complete: true });
    expect(all.navigate).toHaveBeenCalledTimes(2);
  });

  it('returns an observed search field after a miss without following Next or disclosing the target to the page', async () => {
    const t = run([readyPage(1, search + row('Ada Lovelace') + next(2))], { where: lookup });
    const out = await t.result;
    expect(out).toMatchObject({ count: 0, scanned: 1, stop_reason: 'search_available', complete: false,
      coverage: { complete: false }, search_field: { page: '7:DOC1', ref: 'e5' } });
    expect(out.next_url).toBeUndefined();
    expect(t.navigate).not.toHaveBeenCalled();
    expect(t.read).toHaveBeenCalledTimes(1);
  });

  it('does not redirect a lookup to a busy, ambiguous, unavailable or unrelated field', async () => {
    for (const field of [search + search.replace('e5', 'e6'), '<fieldset disabled>' + search + '</fieldset>',
      search.replace('type="search"', 'type="password"'), search.replace('ref=', 'value="Ada" ref='),
      search.replace('ref=', 'readonly ref='), '<iframe>' + search + '</iframe>']) {
      const t = run([readyPage(1, field + row('Grace') + next(2)), readyPage(2, row('Ada'))], { where: lookup });
      expect(await t.result).toMatchObject({ count: 1, complete: true });
      expect(t.navigate).toHaveBeenCalledTimes(1);
    }
  });

  it('never infers a miss or a settled match from a partial page', async () => {
    for (const [first, reason] of [
      [page(1, search + row('Ada') + next(2)), 'readiness_unknown'],
      [readyPage(1, search + row('Grace') + next(2) + next(3)), 'ambiguous_next'],
      [{ ...page(1, search + row('Grace') + next(2)), loading: true }, 'page_loading'],
      [{ ...readyPage(1, search + row('Ada') + next(2)), truncated: true }, 'page_truncated'],
      [readyPage(1, search + row('Ada') + '<article class="item"></article>' + next(2)), 'missing_field:name'],
    ] as const) {
      const t = run([first], { where: lookup });
      expect(await t.result).toMatchObject({ complete: false, stop_reason: reason });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  it('waits once for results even if Next appears before the matching item', async () => {
    const read = vi.fn(async (_n: number, _ms: number, fresh?: boolean) => fresh
      ? readyPage(1, search + row('Ada') + next(2))
      : { ...page(1, search + row('Grace') + next(2)), loading: true });
    const ready = vi.fn(async () => true);
    const navigate = vi.fn();
    const out = await collectBrowserPages({ spec: spec({ where: lookup }), read, ready, navigate, assertActive() {} });
    expect(out).toMatchObject({ stop_reason: 'match_found', count: 1, scanned: 1 });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('assigns a field from the closest matching previous sibling under the same parent', async () => {
    const html = '<iframe data-recued-structural-only data-recued-structure-incomplete></iframe>'
      + '<section><div><h2 class="tier">Premium</h2></div>' + row('P1')
      + '<div><h2 class="tier">Economy</h2></div><p>Catalog note</p>' + row('E1') + row('E2') + '</section>'
      + '<section>' + row('Unassigned') + '<div><h2 class="tier">Clearance</h2></div>' + row('C1') + '</section>';
    const snapshot = { ...page(1, html), structure_complete: false, structure_scoped: true, structure_root: '1,1,1,1' };
    const options = { max_pages: 1, next: undefined, fields: {
      tier: { selector: ':scope > .tier', from: 'preceding_sibling', required: false }, name: '.name',
    } };
    const result = await run([snapshot], options).result;
    expect(result).toMatchObject({ complete: true, count: 5 });
    expect(result.records.map(record => record.values)).toEqual([
      { tier: 'Premium', name: 'P1' }, { tier: 'Economy', name: 'E1' }, { tier: 'Economy', name: 'E2' },
      { tier: null, name: 'Unassigned' }, { tier: 'Clearance', name: 'C1' },
    ]);
    const incomplete = { ...snapshot, html: snapshot.html.replace('<p>Catalog note', '<p data-recued-structure-incomplete>Catalog note') };
    expect(await run([incomplete], options).result).toMatchObject({
      complete: false, count: 0, structural_failure: { cause: 'target_subtree_incomplete' },
    });
  });

  it('collects the selected input’s observed bounds and stops if a required bound is missing', async () => {
    const limits = {
      items: '#travel-date', next: undefined, max_pages: 1,
      fields: { minimum: { selector: ':scope', attribute: 'min' }, maximum: { selector: ':scope', attribute: 'max' } },
    };
    const html = '<input id="travel-date" type="date" min="2027-05-01" max="2027-05-31">'
      + '<input id="other-date" type="date" min="2027-06-01" max="2027-07-31">';
    const result = await run([page(1, html)], limits).result;
    expect(result).toMatchObject({ count: 1, complete: true,
      records: [{ values: { minimum: '2027-05-01', maximum: '2027-05-31' } }] });
    const missing = await run([page(1, html.replace(' max="2027-05-31"', ''))], limits).result;
    expect(missing).toMatchObject({ count: 0, complete: false, stop_reason: 'missing_field:maximum' });
  });

  it('returns an executable one-click recovery for an observed same-address Next without following it', async () => {
    const { result, navigate, read } = run([page(1, row('Ada') + '<a href="#page2" aria-label="Next page">Next →</a>')], { next: { text: 'Next page' } });
    const out = await result;
    expect(out).toMatchObject({ count: 1, complete: false, stop_reason: 'repeated_page', coverage: { complete: false },
      pagination_recovery: { reason: 'same_page_address', control: { tag: 'a', label: 'Next page', href: '#page2', submission_possible: false },
        steps: [{ do: 'click', page: '7:DOC1', text: 'Next page', role: 'link' }, { do: 'read' }] } });
    expect(parseBrowserActSteps(out.pagination_recovery!.steps)).toMatchObject({ ok: true });
    expect(read).toHaveBeenCalledTimes(1); expect(navigate).not.toHaveBeenCalled();
    const bounded = await run([page(1, row('Ada') + next(1))], { max_pages: 1 }).result;
    expect(bounded.pagination_recovery?.steps).toBeUndefined();
    const tiny = await run([page(1, row('Ada') + next(1))], {}, 512).result;
    expect(JSON.stringify(tiny).length).toBeLessThanOrEqual(512);
  });

  it('withholds action suggestions for form submissions, ambiguous controls and loading snapshots', async () => {
    for (const html of ['<form method="post"><button>Next</button></form>', '<input type="submit" value="Next" aria-label="Next">']) {
      const out = await run([page(1, row('Ada') + html)], { next: { selector: html.includes('<input') ? 'input' : 'button' } }).result;
      expect(out.pagination_recovery).toMatchObject({ control: { submission_possible: true }, read_step: { do: 'read', page: '7:DOC1' } });
      expect(out.pagination_recovery).not.toHaveProperty('steps');
    }
    expect((await run([page(1, row('Ada') + next(1) + next(1))]).result).pagination_recovery).toBeUndefined();
    const loading = await run([{ ...page(1, row('Ada') + next(1)), loading: true }]).result;
    expect(loading.pagination_recovery).not.toHaveProperty('steps');
    const button = await run([page(1, row('Ada') + '<button type="button">Next</button>')]).result;
    expect(button.pagination_recovery?.steps).toBeDefined();
  });

  it('distinguishes missing required lists from optional filtered coverage within a page bound', async () => {
    const noTags = '<article class="item"><span class="name">No tags</span></article>';
    const pages = [page(1, row('Ada') + noTags + next(2)), page(2, row('Grace') + next(3))];
    const required = await run(pages, { max_pages: 2 }).result;
    expect(required).toMatchObject({ complete: false, count: 1, scanned: 2, stop_reason: 'missing_field:tags',
      coverage: { page_limit: 2, pages_processed: 0, items_processed: 1, complete: false,
        stopped_at: { page: 1, item: 2, field: 'tags' } } });
    expect(required.note).toContain('required even with many:true');
    expect(required.field_failure).toMatchObject({ field: 'tags', required: true, many: true, matches: 0, empty_values: 0,
      page: 1, item: 2, restart_url: 'https://example.com/list/1', read_step: { do: 'read', page: '7:DOC1', form: 'outline' } });
    expect(parseBrowserActSteps([required.field_failure!.read_step])).toMatchObject({ ok: true });
    const input = { max_pages: 2, fields: { name: '.name', tags: { selector: '.tag', many: true, required: false } },
      where: { field: 'tags', equals: 'news' } };
    const optional = await run(pages, input).result;
    expect(optional).toMatchObject({ complete: false, stop_reason: 'max_pages', count: 2, scanned: 3,
      coverage: { page_limit: 2, pages_processed: 2, items_processed: 3, loading_pages: 0, complete: true } });
    expect(optional.records.map(record => record.values.name)).toEqual(['Ada', 'Grace']);
    expect(optional.field_failure).toBeUndefined();
    const loading = await run([pages[0]!, { ...pages[1]!, loading: true }], input).result;
    expect(loading.coverage).toMatchObject({ pages_processed: 2, items_processed: 3, loading_pages: 1, complete: false });
  });

  it('keeps available records but never claims a loading page without a next link is exhausted', async () => {
    const pending = run([{ ...page(1, row('Ada')), loading: true }]);
    expect(await pending.result).toMatchObject({ complete: false, stop_reason: 'page_loading', count: 1,
      records: [{ values: { name: 'Ada' } }] });
    expect(pending.navigate).not.toHaveBeenCalled();
  });

  it('returns bounded text from the same ready terminal snapshot without another browser read', async () => {
    const first = { ...page(1, '<h1>First window</h1>' + row('Ada') + next(2)), loading: false };
    const last = { ...page(2, '<h1>Current directory</h1><p>Available entries: 2</p><p>' + 'Long '.repeat(40) + '</p>'
      + row('Grace') + '<p>Last page of results.</p>'), loading: false };
    const { result, read, navigate } = run([first, last]);
    const completed = await result;
    expect(completed).toMatchObject({ complete: true, stop_reason: 'next_not_found',
      terminal_view: { opening_text: expect.arrayContaining(['# Current directory', 'Available entries: 2']),
        closing_text: expect.arrayContaining(['Last page of results.']) } });
    expect(JSON.stringify(completed.terminal_view)).not.toContain('First window');
    expect(JSON.stringify(completed.terminal_view)).not.toContain('Long');
    expect(read).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect((await run([first, last], { max_pages: 1 }).result).terminal_view).toBeUndefined();
    expect((await run([first, { ...last, loading: true }]).result).terminal_view).toBeUndefined();
  });

  // 2026-11-21 (D-402, benchmark task I, live) — a page read while it still loads, showing no Next link, is read again once the
  // page is ready, so a list with no Next link is known to be whole: Travel's one page was called partial in 14 of 57 runs.
  it('waits for a loading page with no Next link to be ready, and reads it again before saying whether it has one', async () => {
    const reads = [{ ...page(1, row('Ada')), loading: true }, page(1, row('Ada') + row('Grace'))];
    const read = vi.fn(async () => reads.shift()!);
    const ready = vi.fn(async (ms: number) => ms > 0 && ms <= BROWSER_COLLECT_READY_WAIT_MS);
    const out = await collectBrowserPages({ spec: spec(), read, navigate: vi.fn(), ready, assertActive() {} });
    expect(out).toMatchObject({ complete: true, stop_reason: 'next_not_found', count: 2, coverage: { loading_pages: 0, complete: true } });
    expect([read.mock.calls.length, ready.mock.calls.length]).toEqual([2, 1]);
    // A page still loading after the wait is partial, as before.
    const still = await collectBrowserPages({ spec: spec(), read: vi.fn(async () => ({ ...page(1, row('Ada')), loading: true })),
      navigate: vi.fn(), ready: vi.fn(async () => false), assertActive() {} });
    expect(still).toMatchObject({ complete: false, stop_reason: 'page_loading', count: 1 });
    // A loading page that shows its Next link is not waited for.
    const paged = [{ ...page(1, row('Ada') + next(2)), loading: true }, page(2, row('Grace'))];
    const notNeeded = vi.fn(async () => true);
    const turned = await collectBrowserPages({ spec: spec(), read: vi.fn(async (n: number) => paged[n - 1]!),
      navigate: vi.fn(async (_address: string, n: number) => paged[n]!),
      ready: notNeeded, assertActive() {} });
    expect(turned).toMatchObject({ count: 2, stop_reason: 'next_not_found' });
    expect(notNeeded).not.toHaveBeenCalled();
  });

  const single = spec({ next: undefined, max_pages: 1 });
  const loading = { ...page(1, row('Pending')), loading: true };

  it('replaces a loading single page with one fresh read, without mixing rows or following a link', async () => {
    const ready = vi.fn(async () => true), navigate = vi.fn();
    const read = vi.fn(async (_n: number, _ms: number, again?: boolean) => again
      ? readyPage(1, row('Final') + next(2)) : loading);
    const out = await collectBrowserPages({ spec: single, read, ready, navigate, assertActive() {} });
    expect(out).toMatchObject({ count: 1, scanned: 1, complete: true, stop_reason: 'single_page',
      records: [{ values: { name: 'Final' } }], coverage: { pages_processed: 1, loading_pages: 0, complete: true } });
    expect(ready).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(2);
    expect(navigate).not.toHaveBeenCalled();
  });

  // Task M had usable links but its ads kept the document loading. Leave
  // time to return those links as partial evidence even on a short budget.
  it('bounds single-page waits and preserves the first links when a page stays busy', async () => {
    for (const [seconds, expected] of [[2, 800], [60, 4_000]] as const) {
      let clock = 0;
      const ready = vi.fn(async (ms: number) => { clock += ms; return false; });
      const read = vi.fn(async () => { clock += 400; return loading; });
      const out = await collectBrowserPages({ spec: spec({ next: undefined, max_pages: 1, max_seconds: seconds,
        fields: { link: { selector: 'a', attribute: 'href' } } }), now: () => clock, read, ready, navigate: vi.fn(), assertActive() {} });
      expect(ready.mock.calls).toEqual([[expected]]);
      expect(read).toHaveBeenCalledTimes(1);
      expect(out).toMatchObject({ complete: false, count: 1, stop_reason: 'page_loading',
        records: [{ values: { link: '/Pending' } }], coverage: { loading_pages: 1, complete: false } });
      expect(out.linked_targets).toBeUndefined();
    }
  });

  it('requires the same document and explicit readiness on the fresh single-page read', async () => {
    const fresh = readyPage(1, row('Different'));
    for (const [changed, reason] of [
      [{ ...fresh, page: '7:OTHER' }, 'unexpected_page'],
      [{ ...fresh, url: fresh.url + '#another-route' }, 'unexpected_page'],
      [{ ...fresh, truncated: true }, 'page_truncated'],
      [{ ...fresh, loading: true }, 'page_loading'],
      [page(1, row('Unknown')), 'page_loading'],
    ] as const) {
      const read = vi.fn(async (_n: number, _ms: number, again?: boolean) => again ? changed : loading);
      const out = await collectBrowserPages({ spec: single, read, ready: async () => true, navigate: vi.fn(), assertActive() {} });
      expect(out).toMatchObject({ complete: false, stop_reason: reason, coverage: { complete: false } });
      expect(out.records.map(r => r.values.name)).toEqual(reason === 'page_loading' ? ['Pending'] : []);
      expect(read).toHaveBeenCalledTimes(2);
    }
  });

  it('distinguishes a busy empty view from an empty selector result and discards late reads', async () => {
    const pending = { ...loading, html: '<main>Loading</main>' };
    const out = await collectBrowserPages({ spec: single, ready: async () => false, read: async () => pending,
      navigate: vi.fn(), assertActive() {} });
    expect(out).toMatchObject({ stop_reason: 'page_loading', count: 0, complete: false,
      coverage: { loading_pages: 1, complete: false } });
    let clock = 0;
    const late = await collectBrowserPages({ spec: single, now: () => clock, ready: async () => true,
      navigate: vi.fn(), assertActive() {}, read: async (_n, ms, again) => {
        if (!again) return pending;
        clock += ms;
        return readyPage(1, row('Late'));
      } });
    expect(late).toMatchObject({ complete: false, stop_reason: 'max_seconds', count: 0 });
  });

  it('never polls a ready, unknown or truncated single page and respects cancellation during the wait', async () => {
    const ready = vi.fn(async () => true);
    for (const observed of [readyPage(1, row('Done')), page(1, row('Legacy')), { ...loading, truncated: true }]) {
      await collectBrowserPages({ spec: single, ready, read: async () => observed, navigate: vi.fn(), assertActive() {} });
    }
    expect(ready).not.toHaveBeenCalled();
    const read = vi.fn(async () => loading);
    const abort = new AbortController();
    await expect(collectBrowserPages({ spec: single, read, navigate: vi.fn(), assertActive: () => abort.signal.throwIfAborted(),
      ready: async () => { abort.abort(new Error('owner stopped')); return false; } })).rejects.toThrow('owner stopped');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reserves half the remaining time on a paginated read', async () => {
    let clock = 0;
    const waited: number[] = [];
    const halved = await collectBrowserPages({ spec: spec({ max_seconds: 10 }), now: () => clock, navigate: vi.fn(), assertActive() {},
      read: vi.fn(async () => ({ ...page(1, row('Ada')), loading: true })),
      ready: vi.fn(async (ms: number) => { waited.push(ms); clock += ms; return false; }) });
    expect(waited).toEqual([5_000]);
    expect(halved).toMatchObject({ stop_reason: 'page_loading', count: 1 });
  });

  it('says which bounds it read at their maxima', async () => {
    const out = await run([page(1, row('Ada'))], { max_pages: 50, max_items: 1000 }).result;
    expect(out.bounds).toEqual({ asked: { max_pages: 50, max_items: 1000 }, read_at_most: { max_pages: 20, max_items: 500 },
      note: 'A collection reads at most 20 pages, 500 items and 120 seconds; this one asked for more, so it read up to those.' });
    expect((await run([page(1, row('Ada'))]).result).bounds).toBeUndefined();
  });

  it('follows three pages, filters, deduplicates and retains every source without a model call', async () => {
    const { result, navigate, read } = run([page(1, row('Ada') + row('Skip', 'other') + next(2)),
      page(2, row('Ada') + row('Grace') + next(3)), page(3, row('Linus'))], { where: { field: 'tags', equals: 'news' } });
    const collected = await result;
    expect(collected).toMatchObject({ complete: true, stop_reason: 'next_not_found', count: 3, scanned: 5, duplicates: 1 });
    expect(collected.records.map(r => r.values.name)).toEqual(['Ada', 'Grace', 'Linus']);
    expect(collected.records[0]!.sources).toEqual([{ page: 1, item: 1 }, { page: 2, item: 1 }]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(navigate.mock.calls.map(c => c[0])).toEqual(['https://example.com/list/2', 'https://example.com/list/3']);
  });

  it('evaluates scoped child selectors, attributes and optional fields', async () => {
    const { result } = run([page(1, row('Ada'))], { max_pages: 1, fields: {
      name: '.name', link: { selector: ':scope > a', attribute: 'href' }, optional: { selector: '.missing', required: false },
    } });
    expect((await result).records[0]!.values).toEqual({ name: 'Ada', link: '/Ada', optional: null });
  });

  it('returns partial results at page/item bounds, counting filtered and duplicate source items', async () => {
    const pages = [page(1, row('Ada') + row('Ada') + next(2)), page(2, row('Grace'))];
    const bounded = run(pages, { max_pages: 1 });
    expect(await bounded.result).toMatchObject({ complete: false, count: 1, scanned: 2, stop_reason: 'max_pages', next_url: pages[1]!.url });
    expect(bounded.navigate).not.toHaveBeenCalled();
    const filtered = run(pages, { max_items: 1, where: { field: 'name', equals: 'Nobody' } });
    expect(await filtered.result).toMatchObject({ complete: false, count: 0, scanned: 1, stop_reason: 'max_items' });
    expect(filtered.navigate).not.toHaveBeenCalled();
  });

  it('stops on changed layouts, ambiguous fields, truncated input and conflicting keys', async () => {
    for (const [html, reason] of [
      ['<article class="item"><b>Different layout</b></article>', 'missing_field:name'],
      [row('Ada').replace('</article>', '<span class="name">Other</span></article>'), 'ambiguous_field:name'],
      [row('Ada', 'different'), 'conflicting_duplicate'],
      [row('x'.repeat(2_001)), 'field_truncated:name'],
    ]) {
      const { result, navigate } = run([page(1, row('Ada') + next(2)), page(2, html!)], { dedupe_by: ['name'] });
      expect(await result).toMatchObject({ complete: false, count: 1, stop_reason: reason });
      expect(navigate).toHaveBeenCalledTimes(1);
    }
    expect(await run([{ ...page(1, row('Ada')), truncated: true }]).result)
      .toMatchObject({ complete: false, count: 0, stop_reason: 'page_truncated' });
  });

  it('never follows ambiguous, cross-site, invalid, repeated or button next controls', async () => {
    for (const [links, reason] of [
      [next(2) + next(3), 'ambiguous_next'], ['<a href="https://other.example/x">Next</a>', 'different_site'],
      ['<a href="javascript:alert(1)">Next</a>', 'invalid_next_address'], [next(1), 'repeated_page'],
      ['<button>Next</button>', 'next_not_a_link'],
    ]) {
      const { result, navigate } = run([page(1, row('Ada') + links)]);
      expect(await result).toMatchObject({ complete: false, count: 1, stop_reason: reason });
      expect(navigate).not.toHaveBeenCalled();
    }
    expect(await run([page(1, row('Ada') + '<li class="disabled">' + next(2) + '</li>')]).result)
      .toMatchObject({ complete: true, count: 1 });
  });

  it('returns partial data on redirects and enforces the output bound', async () => {
    const redirect = run([page(1, row('Ada') + next(2)), { ...page(2, row('Grace')), url: 'https://example.com/login' }]);
    expect(await redirect.result).toMatchObject({ complete: false, count: 1, stop_reason: 'unexpected_page' });
    const bounded = await run([page(1, Array.from({ length: 100 }, (_, n) => row(`Name${n}`)).join(''))], {}, 1_000).result;
    expect(bounded).toMatchObject({ complete: false, stop_reason: 'output_limit' });
    expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(1_000);
  });

  it('honors the deadline and propagates cancellation or revoked authority before navigation', async () => {
    let clock = 0;
    const navigate = vi.fn();
    const read = vi.fn(async () => { clock = 61_000; return page(1, row('Ada') + next(2)); });
    expect(await collectBrowserPages({ spec: spec(), read, navigate, assertActive() {}, now: () => clock }))
      .toMatchObject({ complete: false, stop_reason: 'max_seconds' });
    expect(navigate).not.toHaveBeenCalled();
    let revoked = false;
    await expect(collectBrowserPages({ spec: spec(), navigate, read: async () => { revoked = true; return page(1, row('Ada') + next(2)); },
      assertActive() { if (revoked) throw new Error('revoked'); } })).rejects.toThrow('revoked');
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('verified first results', () => {
  const select = '<select id="sort"><option>Default</option><option selected>Lowest</option></select>';
  const check = '<input id="stock" type="checkbox" checked>';
  const order = { field: 'price', selector: '#sort', selected: 'Lowest', direction: 'ascending' };
  const options = { fields: { id: '.name', price: '.tag' }, dedupe_by: ['id'],
    verify_top: { count: 2, order, filters: [{ selector: '#stock', checked: true }] } };
  const catalog = (n: number, rows: string, controls = select + check) =>
    ({ ...page(n, controls + rows), loading: false, document_response_status: 200 });

  const ranged = { ...options, verify_top: { ...options.verify_top, range: '#range' } };
  const label = (text: string) => '<p id="range">' + text + '</p>';
  const start = settled(1, select + check + label('Items <span>1</span> – 2 of 6') + row('A', '$1') + row('B', '$2') + next(2));

  it('checks positions before local filtering and separates a verified prefix from full coverage', async () => {
    const second = settled(2, select + check + label('Showing 3 to 4 of 6 results') + row('C', '$3') + row('D', '$4') + next(3));
    const prefix = run([start, second], ranged);
    expect(await prefix.result).toMatchObject({ stop_reason: 'record_target_reached', complete: false,
      top: { verified: true, range: { first: 3, last: 4, total: 6 } } });
    expect(prefix.navigate).toHaveBeenCalledTimes(1);
    const last = settled(3, select + check + label('5-6 of 6') + row('E', '$5') + row('F', '$6'));
    const filtered = { ...ranged, fields: { ...options.fields, group: '.group' }, where: { field: 'group', equals: 'keep' } };
    const pages = [start, second, last].map((p, i) => ({ ...p, html: p.html.replaceAll('</article>',
      '<b class="group">' + (i === 1 ? 'keep' : 'drop') + '</b></article>') }));
    const result = await run(pages, filtered).result;
    expect(result).toMatchObject({ complete: true, scanned: 6, count: 2, top: { verified: true, range: { first: 5, last: 6, total: 6 } } });
    expect(result.records.map(r => r.values.id)).toEqual(['C', 'D']);
    pages[2]!.html = pages[2]!.html.replace('>E<', '>A<');
    expect(await run(pages, filtered).result).toMatchObject({ records: [], search_failure: { reason: 'repeated_item' } });
  });

  it('rejects gaps, overlaps, changing totals and inconsistent Next links before returning a prefix', async () => {
    const rows = row('C', '$3') + row('D', '$4');
    for (const [counter, more, reason] of [
      ['5–6 of 6', '', 'top_range_gap'], ['2–3 of 6', next(3), 'top_range_overlap'],
      ['3–4 of 7', next(3), 'top_range_total_changed'], ['3–5 of 6', next(3), 'top_range_size_mismatch'],
      ['3–4 of 6', '', 'top_range_next_mismatch'], ['3–4 of 6', next(3), 'top_sort_unverified'],
    ] as const) {
      const controls = reason === 'top_sort_unverified' ? check : select + check;
      const t = run([start, settled(2, controls + label(counter) + rows + more)], ranged);
      expect(await t.result, counter).toMatchObject({ records: [], count: 0, complete: false, coverage: { complete: false },
        top: { verified: false }, search_failure: { page: 2, scanned: reason === 'top_range_next_mismatch' ? 4 : 2, reason, automatic_retry: false } });
      expect(t.navigate).toHaveBeenCalledTimes(1);
    }
    const first = (counter: string) => settled(1, select + check + label(counter) + rows + next(2));
    expect(await run([first('13–14 of 6,444')], ranged).result).toMatchObject({ stop_reason: 'top_range_gap' });
    expect(await run([first('1–2 of 2')], ranged).result).toMatchObject({ stop_reason: 'top_range_next_mismatch' });
  });

  it('takes one displayed counter outside the rows, with exact positive numbers and no editable or hidden fragments', async () => {
    const rows = row('A', '$1') + row('B', '$2') + row('C', '$3');
    const scan = (counter: string, body = rows) => run([settled(1, select + check + counter + body + next(2))], ranged).result;
    const good = label('1–3 of 6,444');
    expect(await scan(good)).toMatchObject({ top: { verified: true, range: { total: 6444 } } });
    for (const bad of ['', good + good, label('1–3 of 6,44'), label('1–3 of 9007199254740993'), label('1–3 of 2'),
      label('1–3 of 6…'), label('1–3 of <span hidden>6</span>'), '<div aria-busy="true">' + good + '</div>',
      '<textarea id="range">1–3 of 6</textarea>']) {
      expect(await scan(bad), bad).toMatchObject({ records: [], search_failure: { reason: 'top_range_unverified' } });
    }
    expect(await scan('', rows.replace('</article>', good + '</article>'))).toMatchObject({ stop_reason: 'top_range_unverified' });
  });

  it('looks beyond the cutoff, skipping a duplicate and stopping after the first fully checked page with a strict gap', async () => {
    const first = catalog(1, row('A', '$1.00') + row('B', '$1.0') + next(2));
    const second = catalog(2, row('B', '$1.0') + row('C', '$1,000.57') + next(3));
    const t = run([first, second], options);
    expect(await t.result).toMatchObject({ complete: false, count: 3, duplicates: 1, stop_reason: 'record_target_reached',
      top: { verified: true, requested: 2, distinct: 3, controls_checked_on_pages: 2 }, coverage: { complete: false } });
    expect(t.navigate).toHaveBeenCalledTimes(1);
    const limited = run([first], { ...options, max_pages: 1 });
    expect(await limited.result).toMatchObject({ stop_reason: 'max_pages', complete: false, coverage: { complete: false },
      top: { verified: false }, records: [] });
    expect(limited.navigate).not.toHaveBeenCalled();
    expect(await run([catalog(1, row('A', '$1.00') + row('B', '$1.0'))], options).result)
      .toMatchObject({ top: { verified: true }, count: 2, complete: true });
  });

  it('withholds every row on a cross-page inversion or tie, a late invalid value, or changed controls', async () => {
    const first = catalog(1, row('A', '$1.57') + row('B', '$4.73') + next(2));
    for (const [bad, reason] of [
      [catalog(2, row('C', '$1.57')), 'top_order_mismatch'],
      [catalog(2, row('C', '$4.73')), 'top_cutoff_tied'],
      [catalog(2, row('C', '$5') + row('D', '€6')), 'top_unit_mismatch'],
      [catalog(2, row('C', '$5') + row('D', '$7–$8')), 'top_number_unverified'],
      [catalog(2, row('C', '$5'), select + check.replace(' checked', ' checked aria-checked="mixed"')), 'top_filter_unverified'],
      [catalog(2, row('C', '$5'), select.repeat(2) + check), 'top_sort_unverified'],
      [catalog(2, row('C', '$5'), select.replace(' selected', '') + check), 'top_sort_unverified'],
    ] as const) {
      const result = await run([first, bad], options).result;
      expect(result).toMatchObject({ stop_reason: reason, top: { verified: false, failure: { page: 2 } },
        records: [], count: 0, complete: false, coverage: { complete: false } });
      expect(result.linked_targets).toBeUndefined();
      if (reason === 'top_order_mismatch') expect(result.top?.failure).toEqual({ page: 2, item: 1, value: '$1.57',
        previous: { page: 1, item: 2, value: '$4.73' } });
    }
  });

  it('checks a selected filter against all source rows before local filtering, even without a numeric order', async () => {
    const year = '<select id="year"><option selected>2022</option></select>';
    const filter = { fields: { id: '.name', year: '.tag' }, dedupe_by: ['id'], where: { field: 'year', equals: '2022' },
      verify_top: { count: 1, filters: [{ selector: '#year', selected: '2022', field: 'year' }] } };
    const valid = catalog(1, row('A', '2022') + next(2), year);
    expect(await run([valid], filter).result).toMatchObject({ top: { verified: true }, count: 1 });
    const t = run([catalog(1, row('A', '2022') + row('B', '2023') + next(2), year)], filter);
    expect(await t.result).toMatchObject({ stop_reason: 'top_filter_mismatch', records: [],
      top: { failure: { filter: 1, page: 1, item: 2 } } });
    expect(t.navigate).not.toHaveBeenCalled();
  });

  it('binds the sorted header to the exact cells, even if a second column is ordered too', async () => {
    const html = '<table id="t" data-recued-table-layout="1"><thead><tr><th>Item</th><th aria-sort="descending">Price</th></tr></thead>'
      + '<tbody><tr><td class="id">8</td><td class="amount">$51</td></tr><tr><td class="id">7</td><td class="amount">$10</td></tr></tbody></table>';
    const table = (field: string) => ({ items: 'tbody tr', fields: { id: '.id', price: field }, dedupe_by: ['id'],
      verify_top: { count: 1, order: { field: 'price', selector: '#t', direction: 'descending', header: 'Price' } } });
    expect(await run([catalog(1, html)], table('.amount')).result).toMatchObject({ top: { verified: true } });
    expect(await run([catalog(1, html)], table('.id')).result).toMatchObject({ stop_reason: 'top_column_mismatch', records: [] });
    expect(await run([catalog(1, html.replace('<th>', '<th aria-sort="descending">'))], table('.amount')).result)
      .toMatchObject({ stop_reason: 'top_sort_unverified' });
  });

  it('does not certify a partial, redirected, blocked, visually reordered or short listing', async () => {
    const good = catalog(1, row('A', '0.01') + row('B', '2'));
    for (const [snapshot, reason] of [
      [{ ...good, truncated: true }, 'page_truncated'], [{ ...good, loading: true }, 'page_loading'],
      [{ ...good, document_response_status: 403 }, 'top_response_unverified'],
      [{ ...good, html: good.html.replace('<main>', '<main data-recued-display-order="top-to-bottom:2">') }, 'top_scope_unverified'],
      [catalog(1, row('A', '1')), 'top_too_few_records'],
    ] as const) expect(await run([snapshot], options).result)
      .toMatchObject({ stop_reason: reason, records: [], complete: false, top: { verified: false } });
    const read = vi.fn().mockResolvedValueOnce({ ...good, loading: true }).mockResolvedValueOnce({ ...good, url: good.url + '#other' });
    expect(await collectBrowserPages({ spec: spec(options), read, ready: async () => true, navigate: vi.fn(), assertActive() {} }))
      .toMatchObject({ stop_reason: 'unexpected_page', top: { verified: false } });
  });
});

describe('positional collection over preserved siblings', () => {
  const html = '<body><main><table><tbody><tr data-recued-structural-only></tr>'
    + '<tr id="r2"><td data-recued-structural-only></td><th>Label</th><script data-recued-structural-only></script>'
    + '<td>Ada</td><td data-recued-structural-only></td><td>CA</td></tr>'
    + '<tr id="r3"><td data-recued-structural-only></td><th>Label</th><script data-recued-structural-only></script>'
    + '<td>Grace</td><td data-recued-structural-only></td><td>NY</td></tr></tbody></table></main></body>';
  const structural = { ...page(1, ''), html, structure_complete: true, structure_root: '2,2,1,1' };
  const change = { items: 'body:nth-child(2) tr:nth-child(n+2)', max_pages: 1, next: undefined, fields: {
    name: 'td:nth-child(4)', same: 'td:nth-of-type(2)', state: 'td:nth-last-child(1)',
    row: { selector: ':scope:nth-child(2)', attribute: 'id', required: false },
    visible: ':scope', missing: { selector: 'td:first-child', required: false },
  } };
  it('counts hidden roots, omitted scripts and element types without exposing placeholders', async () => {
    const result = await run([structural], change).result;
    expect(result).toMatchObject({ complete: true, count: 2, scanned: 2 });
    expect(result.records.map(record => record.values)).toEqual([
      { name: 'Ada', same: 'Ada', state: 'CA', row: 'r2', visible: 'Label Ada CA', missing: null },
      { name: 'Grace', same: 'Grace', state: 'NY', row: null, visible: 'Label Grace NY', missing: null },
    ]);
    expect((await run([structural], { ...change, items: 'tr:nth-child(odd)',
      fields: { name: 'td:nth-last-of-type(3)' } }).result).records.map(record => record.values.name)).toEqual(['Grace']);
  });

  it('stops before extracting or navigating when original sibling fidelity is absent', async () => {
    for (const metadata of [{ structure_complete: undefined }, { structure_complete: false },
      { structure_root: undefined }, { structure_root: '2,1,1,1' }, { structure_root: '1,1,1,NaN' }]) {
      const t = run([{ ...structural, ...metadata }], change);
      expect(await t.result).toMatchObject({ count: 0, complete: false, stop_reason: 'structural_snapshot_required' });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  const scoped = { ...structural, structure_complete: false, structure_scoped: true,
    html: structural.html.replace('<main>', '<iframe data-recued-structure-incomplete></iframe><main>') };
  const scopedFields = { ...change, items: 'tr' };
  it('extracts positional fields from faithful items beside an unrelated transformed branch', async () => {
    const out = await run([scoped], scopedFields).result;
    expect(out).toMatchObject({ count: 2, complete: true });
    expect(out.records.map(r => r.values.name)).toEqual(['Ada', 'Grace']);
    expect(out.records.map(r => r.values.row)).toEqual(['r2', null]);
  });

  it('rejects incomplete item, containing and nested branches even for optional fields', async () => {
    for (const html of [scoped.html.replace('<main>', '<main data-recued-structure-incomplete>'),
      scoped.html.replace('<tr id="r2">', '<tr id="r2" data-recued-structure-incomplete>'),
      scoped.html.replace('<td>Ada</td>', '<td><iframe data-recued-structure-incomplete></iframe>Ada</td>')]) {
      const t = run([{ ...scoped, html }], { ...scopedFields, fields: { name: { selector: 'td:nth-child(4)', required: false } } });
      expect(await t.result).toMatchObject({ count: 0, complete: false, stop_reason: 'structural_snapshot_required' });
      expect(t.navigate).not.toHaveBeenCalled();
    }
  });

  it('keeps whole-page and legacy guards when scope cannot establish the requested positions', async () => {
    for (const [snapshot, query] of [
      [{ ...scoped, structure_scoped: undefined }, scopedFields],
      [{ ...scoped, structure_complete: undefined }, scopedFields],
      [{ ...scoped, html: structural.html }, scopedFields],
      [{ ...scoped, structure_root: '0,1,1,1' }, scopedFields],
      [scoped, change],
      [scoped, { ...scopedFields, next: { selector: 'a:last-child' } }],
    ] as const) {
      expect(await run([snapshot], query).result).toMatchObject({ count: 0, complete: false, stop_reason: 'structural_snapshot_required' });
    }
    expect(await run([{ ...scoped, truncated: true }], scopedFields).result)
      .toMatchObject({ count: 0, complete: false, stop_reason: 'page_truncated' });
  });

  it('returns specific structural causes and ordinary read recovery without inventing loading', async () => {
    const fields = { ...scopedFields, fields: { name: 'td:nth-child(4)' } };
    for (const [snapshot, query, cause, required_for] of [
      [{ ...scoped, structure_complete: undefined }, fields, 'missing_structure_evidence', 'field_positions'],
      [{ ...scoped, structure_scoped: undefined }, fields, 'missing_scope_evidence', 'field_positions'],
      [scoped, change, 'whole_page_required', 'item_positions'],
      [{ ...scoped, structure_root: '0,0,0,0' }, fields, 'invalid_root_evidence', 'field_positions'],
      [{ ...scoped, html: scoped.html.replace('<main>', '<main data-recued-structure-incomplete>') }, fields, 'target_subtree_incomplete', 'field_positions'],
    ] as const) {
      const t = run([snapshot], query);
      expect(await t.result).toMatchObject({ count: 0, complete: false, stop_reason: 'structural_snapshot_required',
        structural_failure: { cause, required_for, loading: 'unknown', read_step: { do: 'read', page: structural.page } } });
      expect(t.navigate).not.toHaveBeenCalled();
    }
    const ready = await run([{ ...scoped, structure_scoped: undefined, loading: false }], fields).result;
    expect(ready.structural_failure?.loading).toBe(false);
    const small = await run([{ ...scoped, structure_scoped: undefined }], fields, 512).result;
    expect(JSON.stringify(small).length).toBeLessThanOrEqual(512);
  });
});

describe('collection through the existing browser batch dispatcher', () => {
  it('binds a private checkpoint before browser I/O and publishes combined rows only after the observed Next', async () => {
    const actions: string[] = [];
    const pages = [settled(1, row('First') + next(2)), settled(2, row('Last'))];
    const adapter = createBridgeDomAdapter({
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ cancel: vi.fn(), canResolve: vi.fn(() => true), dispatch: async request => {
        actions.push(request.action);
        const outputs = request.action === 'list_tabs' ? { tabs: pages } : pages.find(p => p.page === request.args.page);
        return { kind: 'completed' as const, bridge_client_token_id: 'one', attempts: 1,
          result: { command_id: 'command', duration_ms: 1, bridge_version: '0.0.19', idempotency_key_seen: false,
            status: 'ok', outputs } as BridgeResult };
      } }),
    });
    const step = { do: 'collect', ...spec({ checkpoint: true, dedupe_by: ['name'], max_pages: 1 }) };
    const execute = (change: Record<string, unknown>, bridge_id = 'one') => adapter({ slug: 'dom-act', risk_tier: 'write', output: {},
      input: { target: 'https://example.com/*', bridge_id, steps: [{ ...step, ...change }] },
      stepMeta: { recipe_id: 'act-on-web-page', step_id: 'scan', run_id: 'job' } });
    const start = await execute({ page: pages[0]!.page }) as { tabs: { reads: { collection: { checkpoint: string; next_url: string } }[] }[] };
    const progress = start.tabs[0]!.reads[0]!.collection;
    expect(progress).toMatchObject({ complete: false, checkpoint: expect.stringMatching(/^collection:/), next_url: pages[1]!.url });
    for (const key of ['records', 'count', 'data_ref']) expect(progress).not.toHaveProperty(key);
    const resume = { resume_from: progress.checkpoint, url: progress.next_url };
    await expect(execute({ ...resume, url: progress.next_url + '?changed' })).rejects.toThrow(/next_url/);
    await expect(execute({ ...resume, fields: { name: '.changed' } })).rejects.toThrow(/same plan/);
    await expect(execute(resume, 'another')).rejects.toThrow(/browser/);
    expect(actions).toEqual(['reread']);
    expect(await execute({ ...resume, max_pages: 2 })).toMatchObject({ tabs: [{ reads: [{ collection: {
      complete: true, data_source_complete: true, count: 2, data_ref: expect.stringMatching(/^data:/),
      records: [{ values: { name: 'First' } }, { values: { name: 'Last' } }],
    } }] }] });
    expect(actions).toEqual(['reread', 'list_tabs', 'reread']);
  });

  const batch = (afterRead?: () => void, positional = false, scoped = false, trials?: Pick<BrowserTrials, 'isTrial' | 'ask'>) => {
    const requests: DispatchRequest[] = [];
    let current = 1;
    const adapter = createBridgeDomAdapter({
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ cancel: vi.fn(), canResolve: vi.fn(() => true), dispatch: async request => {
        requests.push(request);
        if (request.action === 'navigate') current++;
        else if (request.action !== 'reread') throw new Error(`Unexpected ${request.action}`);
        const outputs = page(current, row(`Name${current}`) + (current < 3 ? next(current + 1) : ''));
        if (scoped) outputs.html = `<body><iframe data-recued-structure-incomplete></iframe>${outputs.html}</body>`;
        if (request.action === 'reread') afterRead?.();
        return { kind: 'completed' as const, bridge_client_token_id: 'bridge', attempts: 1,
          result: { command_id: 'command', duration_ms: 1, bridge_version: '0.0.8', idempotency_key_seen: false,
            status: 'ok', outputs: { ...outputs, ...(positional ? { structure_complete: !scoped, structure_root: '1,1,1,1',
              ...(scoped ? { structure_scoped: true } : {}) } : {}) } } as BridgeResult };
      } }),
      ...(trials !== undefined ? { trials } : {}),
    });
    const call: ResolvedCall = { slug: 'dom-act', risk_tier: 'write', output: {}, input: { target: '*://*/*', page: '7:DOC1',
      steps: [{ do: 'collect', ...spec(positional ? { max_pages: 1, ...(scoped ? { fields: { name: 'span:nth-child(1)' } }
        : { items: 'article:nth-child(1)' }) } : {}) }] }, stepMeta: { recipe_id: 'act-on-web-page', step_id: 'act', run_id: 'collect-run' } };
    return { requests, run: () => adapter(call) };
  };

  it('uses only 0.0.8 reread/navigation commands with distinct keys per iteration and bounded model output', async () => {
    const t = batch();
    const result = await t.run() as { tabs: Array<{ reads: Array<{ collection: { count: number; complete: boolean } }> }> };
    expect(result.tabs[0]!.reads[0]!.collection).toMatchObject({ count: 3, complete: true });
    expect(t.requests.map(r => r.action)).toEqual(['reread', 'navigate', 'reread', 'navigate', 'reread']);
    expect(new Set(t.requests.map(r => r.idempotency_key)).size).toBe(5);
    expect(t.requests.filter(r => r.action === 'reread').map(r => r.step_id))
      .toEqual(['act#collect1.page1', 'act#collect1.page2', 'act#collect1.page3']);
    expect(t.requests.every(r => r.timeout_ms! > 0 && r.timeout_ms! <= 60_000)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('<article');
  });

  // 2026-11-23 (the owner: "make Collects that turn pages read too", then "ditch that ask for try it") — a collect reads
  //   across pages, so a trial of a draft, which asks before each change, asks nothing before one. D-402 slice C asked here.
  it('a trial asks nothing before a collect turns pages', async () => {
    const asked: string[] = [];
    const t = batch(undefined, false, false, { isTrial: run_id => run_id === 'collect-run',
      ask: async ({ prompt }) => { asked.push(prompt.action); return { done: true }; } });
    await t.run();
    expect(asked).toEqual([]);
    expect(t.requests.map(r => r.action)).toEqual(['reread', 'navigate', 'reread', 'navigate', 'reread']);
  });

  it('requests structural reads only for positional selectors and consumes their metadata', async () => {
    const t = batch(undefined, true);
    const result = await t.run() as { tabs: Array<{ reads: Array<{ collection: { count: number } }> }> };
    expect(result.tabs[0]!.reads[0]!.collection.count).toBe(1);
    expect(t.requests[0]!.args.preserve_structure).toBe(true);
    expect(t.requests.map(request => request.action)).toEqual(['reread']);
  });

  it('carries scoped Bridge metadata through the adapter without weakening the legacy flag', async () => {
    const t = batch(undefined, true, true);
    expect(await t.run()).toMatchObject({ tabs: [{ reads: [{ collection: { count: 1, complete: false,
      stop_reason: 'max_pages', records: [{ values: { name: 'Name1' } }] } }] }] });
    expect(t.requests[0]!.args.preserve_structure).toBe(true);
    expect(t.requests.map(request => request.action)).toEqual(['reread']);
  });

  // 2026-11-21 (D-402, benchmark task I, live) — the adapter gives the collect its readiness wait: a page read while it still
  // loads, with no Next link, is read again once the Bridge says it is ready, and comes back whole.
  // ⚠ The double answers a key it has seen from its cache, as the Bridge does (`idempotency_key_seen`). A double that read
  //   afresh on every request passed this while, live, every poll after the first got the first poll's "still loading"
  //   back, and the read after the wait got the collect's first read back: the page was never seen ready.
  const replaying = (snapshot = page(1, row('Ada')), afterFilter?: BrowserCollectPage) => {
    const requests: DispatchRequest[] = [];
    const answered = new Map<string, BridgeResult>();
    let reads = 0;
    const adapter = createBridgeDomAdapter({
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ cancel: vi.fn(), canResolve: vi.fn(() => true), dispatch: async request => {
        requests.push(request);
        const prior = answered.get(request.idempotency_key);
        if (prior !== undefined) {
          return { kind: 'completed' as const, bridge_client_token_id: 'bridge', attempts: 1, result: { ...prior, idempotency_key_seen: true } };
        }
        if (request.action !== 'reread' && request.action !== 'inspect') throw new Error(`Unexpected ${request.action}`);
        reads += 1;
        // The collect's read, and the first of the readiness reads, see the page still loading.
        const result = { command_id: `command${reads}`, duration_ms: 1, bridge_version: '0.0.14', idempotency_key_seen: false,
          status: 'ok', outputs: { ...(request.args.wait_change_ms && afterFilter ? afterFilter : snapshot), loading: reads <= 2 } } as BridgeResult;
        answered.set(request.idempotency_key, result);
        return { kind: 'completed' as const, bridge_client_token_id: 'bridge', attempts: 1, result };
      } }),
    });
    return { requests, run: (steps: unknown[]) => adapter({ slug: 'dom-act', risk_tier: 'write', output: {},
      input: { target: '*://*/*', page: '7:DOC1', steps }, stepMeta: { recipe_id: 'act-on-web-page', step_id: 'act', run_id: 'collect-ready' } }) };
  };

  it('uses distinct keys for readiness and the filter check and refuses a stale zero before the data step', async () => {
    const stale = listing(1, 1, row('A', 'music'));
    const steps = [{ do: 'collect', ...spec({ ...filtered, where: { field: 'category', equals: 'books' } }) },
      { do: 'data', pipeline: [{ transform: 'count' }] }];
    const recovered = replaying(stale, listing(1, 1, row('A', 'books')));
    expect(await recovered.run(steps)).toMatchObject({ tabs: [{ reads: [
      { collection: { search: { status: 'found', rechecked_page: 1 } } }, { data: { value: 1, source_complete: true } },
    ] }] });
    const stuck = replaying(stale, { ...stale, settled: false, changed: false });
    const error = await stuck.run(steps).catch((e: unknown) => e);
    const failure = readBrowserFailure(error)!;
    expect(failure.details.search_failure).toMatchObject({ reason: 'row_filter_mismatch', status: 'unverified',
      step: 1, rechecked_page: 1, automatic_retry: false });
    expect(failure.details.completed_data).toBeUndefined();
    for (const t of [recovered, stuck]) {
      expect(t.requests.filter(req => req.args.wait_change_ms)).toHaveLength(1);
      expect(new Set(t.requests.map(r => r.idempotency_key)).size).toBe(t.requests.length);
      expect(t.requests.every(req => req.action === 'reread')).toBe(true);
    }
  });

  it('allows downstream zero only on confirmation and returns a typed stop without retry or retained data on denial', async () => {
    const steps = [{ do: 'collect', ...spec({ verify_empty }) }, { do: 'data', pipeline: [{ transform: 'count' }] }];
    const first = settled(1, applied + empty);
    expect(await replaying(first).run(steps)).toMatchObject({ tabs: [{ reads: [
      { collection: { data_source_complete: true, search: { status: 'empty', basis: 'empty_marker' } } },
      { data: { value: 0, source_complete: true } },
    ] }] });
    const blocked = replaying({ ...first, document_response_status: 403 });
    const error = await blocked.run(steps).catch((e: unknown) => e);
    expect(blocked.requests.map(r => r.action)).toEqual(['reread']);
    expect(error).toMatchObject({ code: 'DOM_CHECK_FAILED', message: expect.stringContaining('Do not report zero') });
    const failure = readBrowserFailure(error)!;
    expect(failure.details.search_failure).toEqual({ step: 1, status: 'blocked', reason: 'http_error', page: 1,
      scanned: 0, http_status: 403, automatic_retry: false });
    expect(failure.details.completed_data).toBeUndefined();
    for (const change of [{ step: 2 }, { http_status: 200 }, { automatic_retry: true }, { reason: 'other' }]) {
      expect(readBrowserFailure({ code: 'DOM_CHECK_FAILED', browser_failure: { ...failure, details: { ...failure.details,
        search_failure: { ...failure.details.search_failure, ...change } } } })).toBeUndefined();
    }
  });

  it('reads a loading page with no Next link again once it is ready, through the adapter', async () => {
    const t = replaying();
    const result = await t.run([{ do: 'collect', ...spec({ max_seconds: 4 }) }]) as {
      tabs: Array<{ reads: Array<{ collection: Record<string, unknown> }> }> };
    expect(result.tabs[0]!.reads[0]!.collection).toMatchObject({ complete: true, stop_reason: 'next_not_found', count: 1 });
    expect(new Set(t.requests.map(r => r.idempotency_key)).size).toBe(t.requests.length);
  });

  it('retains a complete single-page source after recovery with fresh read keys in the same batch', async () => {
    const t = replaying();
    const result = await t.run([{ do: 'collect', ...spec({ max_seconds: 4, next: undefined, max_pages: 1 }) },
      { do: 'data', pipeline: [{ transform: 'count' }] }]);
    expect(result).toMatchObject({ tabs: [{ reads: [
      { collection: { stop_reason: 'single_page', data_source_complete: true } }, { data: { value: 1 } },
    ] }] });
    expect(t.requests.every(r => r.action === 'reread')).toBe(true);
    expect(new Set(t.requests.map(r => r.idempotency_key)).size).toBe(t.requests.length);
  });

  it('withholds an inverted prefix from a later slice and reports why the retained data is incomplete', async () => {
    const t = replaying({ ...page(1, '<select id="sort"><option selected>Lowest</option></select>'
      + row('A', '$4.73') + row('B', '$1.57')), document_response_status: 200 });
    const result = await t.run([{ do: 'collect', items: 'article', fields: { id: '.name', price: '.tag' },
      max_pages: 1, dedupe_by: ['id'], verify_top: { count: 1, order: { field: 'price', direction: 'ascending',
        selector: '#sort', selected: 'Lowest' } } }, { do: 'data', pipeline: [{ transform: 'slice', start: 0, end: 1 }] }]);
    expect(result).toMatchObject({ tabs: [{ reads: [
      { collection: { count: 0, stop_reason: 'top_order_mismatch', data_source_complete: false, top: { verified: false } } },
      { data: { value: [], source_complete: false, source_issues: [{ stop_reason: 'top_order_mismatch' }] } },
    ] }] });
  });

  // The bounds note reaches the batch's answer: a collect asked for 50 pages and 1,000 items in every run of task I.
  it('says, through the adapter, which bounds a collect read at their maxima', async () => {
    const t = replaying();
    const result = await t.run([{ do: 'collect', items: 'article.item', fields: { name: '.name' }, next: { text: 'Next' },
      max_pages: 50, max_items: 1000 }]) as { tabs: Array<{ reads: Array<{ collection: Record<string, unknown> }> }> };
    expect(result.tabs[0]!.reads[0]!.collection).toMatchObject({ bounds: { asked: { max_pages: 50, max_items: 1000 },
      read_at_most: { max_pages: 20, max_items: 500 }, note: expect.stringContaining('this one asked for more') } });
  });

  it('sees a loading page become ready in a wait for readiness, through the adapter', async () => {
    const t = replaying();
    const result = await t.run([{ do: 'wait', until: 'ready', seconds: 4 }, { do: 'read', form: 'outline' }]);
    expect(JSON.stringify(result)).toContain('observed document readiness');
    expect(new Set(t.requests.map(r => r.idempotency_key)).size).toBe(t.requests.length);
  });

  it('sends no navigation after the run is cancelled during a read', async () => {
    const abort = new AbortController();
    const t = batch(() => abort.abort(new Error('owner stopped')));
    await expect(withRunAbortContext({ run_id: 'collect-run', signal: abort.signal }, t.run)).rejects.toThrow();
    expect(t.requests.map(r => r.action)).toEqual(['reread']);
  });
});
