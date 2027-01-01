import { describe, expect, it, vi } from 'vitest';
import { isBrowserExtractionTargets, parseBrowserCollectSpec, type BridgeResult } from '@recued/contracts';
import { browserAgentGuidance } from '../browser-agent-guidance.js';
import { browserCollectHint, collectBrowserPages } from '../bridges/browser-collect.js';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { browserExtractionTargets } from '../bridges/browser-extraction-targets.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { createPageReadStore } from '../bridges/page-outline.js';

const url = 'https://example.com/list/1';
const row = (name: string, tag: string) => `<div class="entry"><span class="name">${name}</span>`
  + `<div class="labels"><a class="tag">${tag}</a><a class="tag">shared</a></div></div>`;
const rows = row('Ada', 'love') + row('Grace', 'news') + row('Linus', 'love');
const html = `<main>${rows}<a href="/list/2">Next →</a></main>`;

describe('a collector hint grounded in the cleaned page', () => {
  it('provides a valid conservative step whose fields collect the actual rows', async () => {
    const hint = browserCollectHint(html, url)!;
    expect(hint).toMatchObject({ rows_in_snapshot: 3, step: { do: 'collect', items: 'div.entry', max_pages: 1 } });
    expect(hint.step.fields).toEqual({ name: { selector: 'span.name' }, tags: { selector: 'a.tag', many: true, required: false } });
    // The core parser takes the spec alone; `do` belongs to its batch step.
    const { do: _do, ...spec } = hint.step;
    const accepted = parseBrowserCollectSpec({ ...spec, where: { field: 'tags', equals: 'love' } });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error(accepted.error);
    const result = await collectBrowserPages({ spec: accepted.spec,
      read: async () => ({ page: '7:DOC1', url, title: 'Rows', html, truncated: false }),
      navigate: vi.fn(), assertActive() {} });
    expect(result.records.map(r => r.values.name)).toEqual(['Ada', 'Linus']);
    expect(result).toMatchObject({ complete: false, stop_reason: 'max_pages', count: 2 });
  });

  it('allows an empty list on later rows while retaining a required identity field', async () => {
    const { do: _do, ...suggested } = browserCollectHint(html, url)!.step;
    const parsed = parseBrowserCollectSpec({ ...suggested, max_pages: 2, where: { field: 'tags', equals: 'love' } });
    if (!parsed.ok) throw new Error(parsed.error);
    const later = '<main>' + row('Nora', 'love')
      + '<div class="entry"><span class="name">Untagged</span></div>'
      + '<div class="entry"><span class="name">Also untagged</span></div></main>';
    const result = await collectBrowserPages({ spec: parsed.spec,
      read: async n => ({ page: `7:DOC${n}`, url: n === 1 ? url : 'https://example.com/list/2',
        title: 'Rows', html: n === 1 ? html : later, truncated: false }),
      navigate: async () => ({ page: '7:DOC2', url: 'https://example.com/list/2' }), assertActive() {} });
    expect(result).toMatchObject({ complete: true, count: 3, scanned: 6 });
    expect(result.records.map(r => r.values.name)).toEqual(['Ada', 'Linus', 'Nora']);
  });

  it('keeps the observed destination alongside a repeated row link label', async () => {
    const listing = ['entry-one', 'entry-two', 'entry-three'].map((slug, i) =>
      `<li class="result"><b class="record-id">A-${String(i)}</b><a class="detail" href="/archive/${slug}">Notice</a></li>`).join('');
    const html = '<ol>' + listing + '</ol>';
    const hint = browserCollectHint(html, url)!;
    const { do: _do, ...suggested } = hint.step;
    expect(suggested.fields).toMatchObject({ detail: { selector: 'a.detail' },
      detail_href: { selector: 'a.detail[href]', attribute: 'href' } });
    const targets = browserExtractionTargets(html, { url, whole: true, complete: true, collection: hint });
    expect(isBrowserExtractionTargets(targets)).toBe(true);
    expect(targets.collection?.linked_rows).toEqual(['entry-one', 'entry-two', 'entry-three'].map((slug, index) => ({
      text: `A-${index} Notice`, url: 'https://example.com/archive/' + slug, path: '/archive/' + slug,
    })));
    expect(browserExtractionTargets(html, { url, whole: true, complete: false, collection: hint }).collection?.linked_rows).toBeUndefined();
    const external = html.replace('/archive/entry-two', 'https://outside.example/archive/entry-two');
    expect(browserCollectHint(external, url)?.linked_rows).toBeUndefined();
    const incomplete = browserCollectHint(html.replace(' href="/archive/entry-two"', ''), url)!;
    expect(incomplete.step.fields).not.toHaveProperty('detail_href');
    const parsed = parseBrowserCollectSpec(suggested);
    if (!parsed.ok) throw new Error(parsed.error);
    const collected = await collectBrowserPages({ spec: parsed.spec,
      read: async () => ({ page: '7:DOC1', url, title: 'Public notices', html, truncated: false }),
      navigate: vi.fn(), assertActive() {} });
    expect(collected.records.map(row => row.values.detail_href)).toEqual(['/archive/entry-one', '/archive/entry-two', '/archive/entry-three']);
  });

  it('keeps unique same-origin destinations for a native list without styled rows', async () => {
    const archive = '<nav><ol><li><a href="/home">Home</a></li></ol></nav>'
      + '<main><section id="archive"><ol>'
      + ['morning', 'afternoon', 'evening'].map(label =>
        `<li><a href="/logs/${label}">Open log</a> ${label}</li>`).join('')
      + '</ol></section></main>';
    const hint = browserCollectHint(archive, url)!;
    expect(hint).toMatchObject({ rows_in_snapshot: 3, step: { items: '#archive > ol > li' } });
    expect(hint.linked_rows).toEqual(['morning', 'afternoon', 'evening'].map(label => ({
      text: `Open log ${label}`, path: '/logs/' + label, url: 'https://example.com/logs/' + label,
    })));
    const { do: _do, ...spec } = hint.step;
    expect(parseBrowserCollectSpec(spec).ok).toBe(true);
    const duplicate = archive.replace('/logs/evening', '/logs/morning');
    const crossSite = archive.replace('/logs/evening', 'https://outside.example/logs/evening');
    expect(browserCollectHint(duplicate, url)?.linked_rows).toBeUndefined();
    expect(browserCollectHint(crossSite, url)?.linked_rows).toBeUndefined();
  });

  it('exposes native table-row destinations without including header links or choosing between row links', async () => {
    const keys = ['prior', 'revised', 'current'];
    const html = '<table id="register"><thead><tr><th><a href="/sort">Edition</a></th></tr></thead><tbody>'
      + keys.map(key => `<tr><td><a href="/editions/${key}">${key}</a></td></tr>`).join('')
      + '</tbody></table>';
    const hint = browserCollectHint(html, url)!;
    expect(hint.step.items).toBe('#register > tbody > tr');
    expect(hint.linked_rows?.map(row => row.url)).toEqual(keys.map(key => 'https://example.com/editions/' + key));
    const withNext = html + '<a rel="next" href="/editions/page-2">Next</a>';
    expect(browserCollectHint(withNext, url)?.linked_rows).toBeUndefined();
    const current = browserCollectHint(withNext, url, { minimumLinkedRows: 2, currentPageOnly: true });
    expect(current?.linked_rows).toEqual(hint.linked_rows);
    expect(current?.step.next).toBeUndefined();
    const { do: _do, ...spec } = hint.step;
    const parsed = parseBrowserCollectSpec(spec);
    if (!parsed.ok) throw new Error(parsed.error);
    const collected = await collectBrowserPages({ spec: parsed.spec,
      read: async () => ({ page: '7:DOC1', url, title: 'Editions', html, truncated: false }), navigate: vi.fn(), assertActive() {} });
    expect(collected.records.map(row => row.values.link_href)).toEqual(keys.map(key => '/editions/' + key));
    const ambiguous = html.replace('>prior</a>', '>prior</a><a href="/editions/alternate">Alternate</a>');
    expect(browserCollectHint(ambiguous, url)?.linked_rows).toBeUndefined();
  });

  it('offers to capture independent table links as row data under the current page', async () => {
    const destinations = ['https://registry.example/records/17', 'https://registry.example/records/23', 'https://registry.example/records/38'];
    const listing = '<table id="listings" data-recued-table-layout="1"><thead><tr><th>Listing</th><th>Details</th><th>Region</th><th>Unit</th></tr></thead><tbody>'
      + destinations.map((href, index) => `<tr><td>Listing ${index + 1}</td><td><a href="${href}">Look up</a></td><td>North</td><td>${index + 1}</td></tr>`).join('')
      + '</tbody></table>';
    const hint = browserCollectHint(listing, url)!;
    expect(hint.linked_rows).toBeUndefined();
    const page = 'bridge:owner:7:LISTING';
    const guidanceFor = (complete: boolean) => browserAgentGuidance({
      recipe_id: 'inspect-web-page', success: true,
      output: { render: [{ type: 'json', data: { page, collection_hint: hint,
        extraction_targets: browserExtractionTargets(listing, { url, whole: true, complete, collection: hint }) } }] },
    });
    const options = guidanceFor(true)?.options as Array<{ kind: string; step: Record<string, unknown> }>;
    expect(options.map(option => option.kind)).toEqual(['collect_table_links', 'table']);
    const { do: _do, page: capturePage, ...spec } = options[0]!.step;
    expect(capturePage).toBe(page);
    const parsed = parseBrowserCollectSpec(spec);
    if (!parsed.ok) throw new Error(parsed.error);
    const navigate = vi.fn();
    const captured = await collectBrowserPages({ spec: parsed.spec, navigate,
      read: async () => ({ page, url, title: 'Listings', html: listing, truncated: false,
        structure_complete: true, structure_root: '1,1,1,1' }), assertActive() {} });
    expect(captured.records.map(record => record.values)).toEqual(destinations.map((link_href, index) => ({
      listing: `Listing ${String(index + 1)}`, region: 'North', unit: String(index + 1), link_href,
    })));
    expect(captured.linked_targets).toBeUndefined();
    expect(navigate).not.toHaveBeenCalled();
    const partial = guidanceFor(false)?.options as Array<{ kind: string }>;
    expect(partial.some(option => option.kind === 'collect_table_links')).toBe(false);
  });

  it('collects linked records and their displayed times across short pages with a semantic continuation', async () => {
    const item = (id: string, time: string) => '<li class="brief"><a class="headline" href="/bulletin/'
      + id + '">Notice</a><time datetime="2025-02-01T' + time + ':00Z">' + time + ' UTC</time></li>';
    const first = '<ol>' + item('early', '08:30') + item('late', '09:15') + '</ol>'
      + '<a rel="next" href="/list/2">Older notices</a>';
    const second = '<ol>' + item('night', '22:40') + '</ol>';
    const hint = browserCollectHint(first, url)!;
    const { do: _do, ...suggested } = hint.step;
    const parsed = parseBrowserCollectSpec({ ...suggested, max_pages: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    const later = 'https://example.com/list/2';
    const page = (address: string) => ({
      page: address === url ? '7:DOC1' : '7:DOC2', url: address, title: 'Notices',
      html: address === url ? first : second, truncated: false,
    });
    const result = await collectBrowserPages({ spec: parsed.spec, read: async n => page(n === 1 ? url : later),
      navigate: async address => page(address), assertActive() {} });
    expect(result.complete).toBe(true);
    expect(result.records.map(record => record.values)).toEqual([
      { headline: 'Notice', time: '08:30 UTC', datetime_attribute: '2025-02-01T08:30:00Z', headline_href: '/bulletin/early' },
      { headline: 'Notice', time: '09:15 UTC', datetime_attribute: '2025-02-01T09:15:00Z', headline_href: '/bulletin/late' },
      { headline: 'Notice', time: '22:40 UTC', datetime_attribute: '2025-02-01T22:40:00Z', headline_href: '/bulletin/night' },
    ]);
    expect(result.linked_targets).toEqual({ field: 'headline_href', urls: [
      'https://example.com/bulletin/early', 'https://example.com/bulletin/late', 'https://example.com/bulletin/night',
    ] });
    expect(result.records.map(record => [record.values.headline_href, record.link_url])).toEqual([
      ['/bulletin/early', 'https://example.com/bulletin/early'],
      ['/bulletin/late', 'https://example.com/bulletin/late'],
      ['/bulletin/night', 'https://example.com/bulletin/night'],
    ]);
    const unresolved = await collectBrowserPages({ spec: parsed.spec, read: async n => {
      const captured = page(n === 1 ? url : later);
      return { ...captured, html: captured.html.replace('href="/bulletin/night"',
        'href="/bulletin/night" data-recued-resolved-href="https://outside.example/bulletin/night"') };
    }, navigate: async address => page(address), assertActive() {} });
    expect(unresolved.complete).toBe(true);
    expect(unresolved.linked_targets).toBeUndefined();
    expect(unresolved.records.every(record => record.link_url === undefined)).toBe(true);
  });

  it('keeps the authored offset and requires an explicit choice between publication and edit times', async () => {
    const listing = ['A', 'B', 'C'].map(id => '<article><span class="name">' + id + '</span>'
      + '<time class="posted" datetime="2026-03-04T23:30:00-08:00">Yesterday</time>'
      + '<time class="edited" datetime="2026-03-05T09:00:00Z">Today</time></article>').join('');
    const hint = browserCollectHint(listing, url)!;
    expect(Object.values(hint.step.fields).some(field => field.attribute === 'datetime')).toBe(false);
    const read = (html: string) => {
      const parsed = parseBrowserCollectSpec({ items: 'article', max_pages: 1,
        fields: { name: '.name', published: { selector: 'time.posted', attribute: 'datetime' } } });
      if (!parsed.ok) throw new Error(parsed.error);
      return collectBrowserPages({ spec: parsed.spec, assertActive() {}, navigate: vi.fn(),
        read: async () => ({ page: '7:DOC1', url, title: 'News', html, truncated: false }) });
    };
    const result = await read(listing);
    expect(result.records[0]?.values).toEqual({ name: 'A', published: '2026-03-04T23:30:00-08:00' });
    expect(await read(listing.replace(' datetime="2026-03-04T23:30:00-08:00"', '')))
      .toMatchObject({ complete: false, count: 0, stop_reason: 'missing_field:published' });
  });

  it('collects the text of a paginated native list using its observed item scope', async () => {
    const menu = '<nav><ul id="menu"><li>Home</li><li>About</li></ul></nav>';
    const first = menu + '<ul id="results"><li>Cedar</li><li>Elm</li></ul><a href="/list/2">Next page</a>';
    const second = menu + '<ul id="results"><li>Oak</li></ul>';
    const hint = browserCollectHint(first, url)!;
    expect(hint).toMatchObject({ rows_in_snapshot: 2, step: { items: '#results > li', max_pages: 1,
      next: { text: 'next page' }, fields: { text: { selector: ':scope' } } } });
    const { do: _do, ...suggested } = hint.step;
    const parsed = parseBrowserCollectSpec({ ...suggested, max_pages: 2 });
    if (!parsed.ok) throw new Error(parsed.error);
    const secondUrl = 'https://example.com/list/2';
    const result = await collectBrowserPages({ spec: parsed.spec,
      read: async n => ({ page: `7:DOC${n}`, url: n === 1 ? url : secondUrl,
        title: 'Results', html: n === 1 ? first : second, truncated: false }),
      navigate: async () => ({ page: '7:DOC2', url: secondUrl }), assertActive() {} });
    expect(result).toMatchObject({ complete: true, count: 3, scanned: 3 });
    expect(result.records.map(record => record.values.text)).toEqual(['Cedar', 'Elm', 'Oak']);
  });

  it('omits a text-list hint for ambiguous or out-of-document scopes', () => {
    const list = '<ul id="results"><li>Cedar</li><li>Elm</li></ul>';
    const next = '<a href="/list/2">Next page</a>';
    for (const changed of [list, list + list.replace('results', 'related') + next,
      list + '<div id="results"></div>' + next,
      list.replace('id="results"', 'id="results" data-recued-id-unaddressable') + next,
      `<iframe>${list}</iframe>${next}`,
    ]) expect(browserCollectHint(changed, url)).toBeUndefined();
  });

  it('offers full title attributes for one-page repeated cards instead of inventing full text from an abbreviated label', async () => {
    const cards = '<main>' + ['North', 'West', 'East'].map((name, i) => `<article class="card">`
      + `<h3><a title="A complete title for ${name}">${name} ...</a></h3><p class="price">£${i + 20}.00</p></article>`).join('') + '</main>';
    const hint = browserCollectHint(cards, url)!;
    expect(hint.step.next).toBeUndefined();
    expect(hint.step.fields.title_attribute).toEqual({ selector: 'a[title]', attribute: 'title' });
    const { do: _do, ...raw } = hint.step;
    const spec = parseBrowserCollectSpec(raw);
    if (!spec.ok) throw new Error(spec.error);
    const navigate = vi.fn();
    const collected = await collectBrowserPages({ spec: spec.spec,
      read: async () => ({ page: '7:DOC1', url, title: 'Cards', html: cards, truncated: false }), navigate, assertActive() {} });
    expect(collected).toMatchObject({ complete: true, stop_reason: 'single_page', count: 3 });
    expect(collected.records.map(r => r.values.title_attribute)).toEqual(['A complete title for North', 'A complete title for West', 'A complete title for East']);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('collects the direct headings and fields of a captured article group outside neighboring cards', async () => {
    const cards = '<main id="current"><section>' + ['North', 'West', 'East'].map((name, i) =>
      `<article><h3>${name}</h3><p class="fee">$${i + 18}</p></article>`).join('') + '</section></main>'
      + '<aside><article><h3>Old entry</h3><p class="fee">$3</p></article></aside>';
    const hint = browserCollectHint(cards, url)!;
    const { do: _do, ...suggested } = hint.step;
    expect(suggested.items).toBe('#current > section > article');
    const parsed = parseBrowserCollectSpec(suggested);
    if (!parsed.ok) throw new Error(parsed.error);
    const result = await collectBrowserPages({ spec: parsed.spec,
      read: async () => ({ page: '7:DOC1', url, title: 'Current', html: cards, truncated: false }),
      navigate: vi.fn(), assertActive() {} });
    expect(result.records.map(row => row.values)).toEqual([
      { heading: 'North', fee: '$18' }, { heading: 'West', fee: '$19' }, { heading: 'East', fee: '$20' },
    ]);
    expect(browserCollectHint(cards + '<main id="current"><section></section></main>', url)).toBeUndefined();
  });

  it('does not guess across ambiguous pagination, other sites, menus or inconsistent fields', () => {
    for (const changed of [
      html.replace('</main>', '<a href="/list/3">Next</a></main>'),
      html.replace('/list/2', 'https://other.example/list/2'),
      `<nav>${rows}</nav><a href="/list/2">Next</a>`,
      html.replace('<span class="name">Grace</span>', '<b>Grace</b>'),
      html.replace('href="/list/2"', 'href="/list/1"'),
    ]) expect(browserCollectHint(changed, url)).toBeUndefined();
  });

  it('declines oversized pages and keeps long values out of the suggested fields', () => {
    expect(browserCollectHint(html + '<i></i>'.repeat(5_001), url)).toBeUndefined();
    const hint = browserCollectHint(html.replace('Ada', 'x'.repeat(2_001)), url);
    expect(hint).toBeUndefined();
  });

  it('keeps grounded hints on loading captures without claiming full coverage, never on cut or scoped reads', async () => {
    let conditions: Record<string, unknown> = {};
    const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(),
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ cancel: vi.fn(), canResolve: vi.fn(() => true), dispatch: async () => ({
        kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
        result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.8', idempotency_key_seen: false, status: 'ok',
          outputs: { page: '7:DOC1', url, title: 'Rows', html, truncated: false, ...conditions } } as BridgeResult,
      }) }),
    });
    const read = (extra: Record<string, unknown> = {}) => adapter({ slug: 'dom-inspect', risk_tier: 'read', output: {},
      input: { target: '*://*/*', page: '7:DOC1', form: 'outline', ...extra } });
    expect(await read()).toHaveProperty('collection_hint.rows_in_snapshot', 3);
    conditions = { loading: true };
    const loading = await read();
    expect(loading).toHaveProperty('collection_hint.rows_in_snapshot', 3);
    expect(loading).toMatchObject({ loading: true, read_state: { complete: false },
      extraction_targets: { source_complete: false } });
    conditions = { truncated: true }; expect(await read()).not.toHaveProperty('collection_hint');
    conditions = {}; expect(await read({ selector: '#region' })).not.toHaveProperty('collection_hint');
  });
});
