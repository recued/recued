import { describe, expect, it } from 'vitest';
import { browserActReadsOnly, browserActStepMayMove, browserActStepWrites, parseBrowserActSteps } from '../browser-act.js';
import { BROWSER_COLLECT_MAX_VIOLATIONS, parseBrowserCollectSelector } from '../browser-collect.js';

const collect = { do: 'collect', items: '.item', fields: { name: '.name', link: { selector: 'a', attribute: 'href' } },
  next: { text: 'Next' }, max_pages: 3 };

it('binds saved fields to a terminal same-origin read after a target-checked fresh submission', () => {
  const url = 'https://example.com/profile/edit';
  const click = { do: 'click', selector: 'button', require_target: { url }, success_when: { shows: '.receipt', fresh: true } };
  const identity = { selector: 'h1', text: 'Ada' };
  const verify_saved = { region: 'main', identity, fields: [{ selector: '.bio', text: 'Ski   instructor' }] };
  const read = { do: 'read', url: 'https://example.com/profile', verify_saved };
  const parsed = parseBrowserActSteps([click, read]);
  expect(parsed.ok && parsed.steps[1]).toMatchObject({ verify_saved: { fields: [{ text: 'Ski instructor' }] } });
  expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(false);
  const discover = (path: string, from_navigation = 'id') => parseBrowserActSteps([click,
    { ...read, url: 'https://example.com' + path, verify_saved: { ...verify_saved, from_navigation } }]);
  expect(discover('/org/repo/-/issues/').ok).toBe(true);
  expect(discover('/f/books/', 'id/slug').ok).toBe(true);
  for (const path of ['/', '/notes', '/notes/?', '/notes/#', '/notes/*/', '/a/../notes/', '/a/%2Fnotes/', '/a//notes/']) {
    expect(discover(path).ok, path).toBe(false);
  }
  expect(discover('/notes/', 'any').ok).toBe(false);
  for (const steps of [[read], [click, read, click], [{ ...click, require_target: undefined }, read],
    [{ ...click, success_when: { shows: '.receipt' } }, read],
    ...[url + '#receipt', 'https://other.org/profile', 'https://user@example.com/profile'].map(url => [click, { ...read, url }]),
    [click, { ...read, form: 'text' }], ...[[], [identity], [{ selector: 'p:nth-child(2)', text: 'Ada' }],
      [{ selector: '.bio', text: 'part…' }]].map(fields => [click, { ...read, verify_saved: { ...verify_saved, fields } }])]) {
    expect(parseBrowserActSteps(steps).ok).toBe(false);
  }
});

it('reopens an editor only for a distinct, bounded set of native controls after fresh confirmation', () => {
  const url = 'https://example.com/product/7';
  const click = { do: 'click', selector: 'button', require_target: { url }, success_when: { shows: '#receipt', fresh: true } };
  const check = { region: 'main', identity: { selector: 'h1', text: 'Product 7' }, form: 'form#editor',
    fields: [{ selector: '#title', value: '  Blue  ' }, { selector: '#enabled', checked: false }, { selector: '#stock', selected: '1' }] };
  const read = { do: 'read', url, verify_saved: check };
  const result = parseBrowserActSteps([click, read]);
  expect(result.ok && result.steps[1]).toEqual(read);
  expect(result.ok && browserActReadsOnly(result.steps)).toBe(false);
  const choices = (selected: unknown) => ({ ...read, verify_saved: { ...check, fields: [{ selector: '#audience', selected }] } });
  const values = Array.from({ length: 16 }, (_, i) => String(16 - i));
  for (const list of [['1'], values]) {
    const parsed = parseBrowserActSteps([click, choices(list)]);
    expect(parsed.ok && parsed.steps[1]).toEqual(choices(list));
  }
  for (const list of [[], ['1', '1'], ['1', ''], ['1', 2], ['•••'], ['cut…'], [...values, '17']]) {
    expect(parseBrowserActSteps([click, choices(list)]).ok).toBe(false);
  }
  for (const steps of [[{ do: 'read', url, capture_before: true }, click, read], [click, { ...read, url: url + '#saved' }],
    [click, { ...read, url: 'https://other.org/7' }], [click, { ...read, verify_saved: { ...check, form: 'form' } }],
    ...[[...check.fields, check.fields[0]], [{ selector: '#x', value: '1', checked: true }], [{ selector: '#x', checked: 'false' }],
      [{ selector: 'input', value: 'a' }], [{ selector: '#x', text: 'a' }], [{ selector: '#x', selected: 'a…' }],
      Array.from({ length: 9 }, (_, i) => ({ selector: '#s' + i, value: 'a' }))].map(fields =>
      [click, { ...read, verify_saved: { ...check, fields } }])]) expect(parseBrowserActSteps(steps).ok).toBe(false);
});

it('keeps the record probe read-only and binds an edit to the same fields with distinct starting values', () => {
  const url = 'https://example.org/notes/7', key = { selector: '.text', text: 'Final' };
  const check = { region: 'main', identity: { selector: 'h1', text: 'Note 7' }, fields: [key] };
  const probe = (pending?: unknown) => ({ do: 'read', url, check_record: { ...check, pending } });
  const change = (fields: unknown) => [{ do: 'read', url, capture_before: { fields } },
    { do: 'click', selector: 'button', require_target: { url }, success_when: { shows: '#saved', fresh: true } },
    { do: 'read', url, verify_saved: check }];
  const before = [{ ...key, text: 'Draft' }];
  for (const pending of [before, undefined]) {
    const read = parseBrowserActSteps([probe(pending)]);
    expect(read.ok && browserActReadsOnly(read.steps)).toBe(true);
  }
  const write = parseBrowserActSteps(change(before));
  expect(write.ok && !browserActReadsOnly(write.steps)).toBe(true);
  expect(parseBrowserActSteps([probe(before), ...change(before)]).ok).toBe(false);
  for (const invalid of [[], [{ ...key, text: ' Final  ' }], [{ selector: '.other', text: 'Draft' }],
    [{ ...key, text: 'Old…' }], [...before, ...before], true]) {
    expect(parseBrowserActSteps([probe(invalid)]).ok).toBe(false);
    expect(parseBrowserActSteps(change(invalid)).ok).toBe(false);
  }
});

it('binds an original record to one edit and a fresh check of that same record', () => {
  const url = 'https://example.com/thread';
  const before = { do: 'read', url, capture_before: true };
  const type = { do: 'type', selector: 'textarea', value: 'Thanks' };
  const click = { do: 'click', selector: 'button', require_target: { url }, success_when: { shows: '#saved', fresh: true } };
  const check = { region: 'main', identity: { selector: 'h1', text: 'Topic' }, fields: [{ selector: ':scope', text: 'Thanks' }] };
  const after = { do: 'read', url, verify_saved: { ...check, append_to: { selector: '.notes', item: 'p' } } };
  const editor = { do: 'read', url: url + '/edit' };
  const submit = { ...click, require_target: { url: editor.url } };
  expect(parseBrowserActSteps([before, type, click, after]).ok).toBe(true);
  expect(parseBrowserActSteps([before, editor, type, submit, after]).ok).toBe(true);
  for (const steps of [[before, type, click], [submit, after], [before, click, click, after],
    [before, { ...type, submit: true }, click, after], [before, type, submit, after],
    [before, { ...editor, url: url + '/other' }, submit, after], [{ ...before, url: url + '/other' }, click, after],
    [before, click, { ...after, verify_saved: { ...check, append_to: { selector: '.notes', item: 'p:last-child' } } }],
    [before, click, { ...after, verify_saved: { ...check, from_navigation: 'id' } }]]) {
    expect(parseBrowserActSteps(steps).ok, JSON.stringify(steps)).toBe(false);
  }
});

describe('bounded browser collection contract', () => {
  it('keeps checkpoints standalone, identity-bound and distinct from data references', () => {
    const head = { ...collect, checkpoint: true, dedupe_by: ['name'] };
    const resume = { ...head, url: 'https://example.com/next', resume_from: 'collection:' + 'a'.repeat(36) };
    const parsed = parseBrowserActSteps([resume]);
    expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
    for (const change of [{ checkpoint: undefined }, { url: undefined }, { resume_from: 'data:' + 'a'.repeat(36) },
      { next: undefined, max_pages: 1 }, { dedupe_by: [] }, { fields: { name: { selector: '.name', required: false } } },
      { fields: { name: { selector: '.name', many: true } } }, { stop_after_records: 1 }, { as: 'rows' }]) {
      expect(parseBrowserActSteps([{ ...resume, ...change }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([head, { do: 'data', pipeline: [{ transform: 'count' }] }]).ok).toBe(false);
  });

  it('binds a checked numeric population to distinct keys and required single fields without early stops', () => {
    const fields = { id: '.id', price: '.price', kind: '.kind' };
    const verify_numbers = { field: 'price', count: 2, min: 0, format: { style: 'currency', unit: '$' },
      row_matches: [{ field: 'kind', equals: 'Phone' }] };
    const step = { ...collect, fields, dedupe_by: ['id'], verify_numbers };
    expect(parseBrowserActSteps([step])).toMatchObject({ ok: true, steps: [{ verify_numbers }] });
    for (const check of [{ min: 2, max: 1 }, { max: Infinity }, { count: 0 }, { count: 201 }, { field: 'unknown' },
      { format: { style: 'observed' } }, { format: { style: 'currency' } }, { on_invalid: 'exclude' },
      { row_matches: [{ field: 'price', equals: '1' }] }]) {
      expect(parseBrowserActSteps([{ ...step, verify_numbers: { ...verify_numbers, ...check } }]))
        .toMatchObject({ ok: false, violations: [{ path: 'steps[0].verify_numbers' }] });
    }
    for (const change of [{ dedupe_by: ['price'] }, { dedupe_by: ['kind'] }, { dedupe_by: undefined },
      { where: { field: 'kind', equals: 'Phone' } }, { checkpoint: true }, { stop_after_records: 1 },
      ...[{ many: true }, { required: false }, { attribute: 'value' }].map(flag => ({ fields: { ...fields, price: { selector: '.price', ...flag } } }))]) {
      expect(parseBrowserActSteps([{ ...step, ...change }]).ok).toBe(false);
    }
  });

  it('requires an independent capacity field and unambiguous selection rules for an offer', () => {
    const capacity = { field: 'slots', min: 11, unit: 'game cards' };
    const variant = { field: 'color', equals: 'Black', selected_in: 'select.color' };
    const verify_numbers = { field: 'price', count: 1, format: { style: 'currency', unit: '$' }, capacity, row_matches: [variant] };
    const fields = { id: '.id', price: '.price', slots: '.slots', color: '.color', size: '.size' };
    const step = { ...collect, fields, dedupe_by: ['id'], verify_numbers };
    expect(parseBrowserActSteps([step])).toMatchObject({ ok: true, steps: [{ verify_numbers }] });
    for (const change of [
      ...[{ field: 'price' }, { field: 'id' }, { field: 'color' }, { unit: '' }, { unit: '.*' }, { min: 0 }, { min: 1.5 },
        { min: 2 ** 53 }].map(part => ({ capacity: { ...capacity, ...part } })),
      { row_matches: [{ ...variant, selected_in: 'select:first-child' }] },
      { row_matches: [variant, { ...variant, field: 'size' }] },
    ]) expect(parseBrowserActSteps([{ ...step, verify_numbers: { ...verify_numbers, ...change } }]).ok).toBe(false);
    for (const flag of [{ many: true }, { required: false }, { attribute: 'title' }]) {
      expect(parseBrowserActSteps([{ ...step, fields: { ...fields, slots: { selector: '.slots', ...flag } } }]).ok).toBe(false);
    }
  });

  it('requires a unique known key per requested row and a common set of text fields', () => {
    const fields = { product: 'b', qty: 'span', price: 'p' };
    const first = { product: 'Oak', qty: '2' }, last = { qty: '1', product: 'Slate' };
    const step = { do: 'collect', items: 'article', max_pages: 1, fields, dedupe_by: ['product'], verify_rows: [first, last] };
    expect(parseBrowserActSteps([step])).toMatchObject({ ok: true, steps: [{ verify_rows: [first, last] }] });
    for (const verify_rows of [[], [first, { ...last, product: ' Oak ' }], [first, { product: 'Slate' }], [{ qty: '1' }],
      [{ ...first, code: '1' }], [{ product: 'Oak', qty: 2 }], [{ product: 'Oak…' }], Array.from({ length: 33 }, (_, i) => ({ product: String(i) }))]) {
      expect(parseBrowserActSteps([{ ...step, verify_rows }]).ok).toBe(false);
    }
    for (const change of [{ dedupe_by: undefined }, { items: 'article:first-child' }, { max_items: 1 }, { next: { text: 'Next' } },
      { where: { field: 'product', equals: 'Oak' } }, { verify_numbers: { count: 1, field: 'qty', format: { style: 'number' } } },
      ...[{ required: false }, { attribute: 'value' }, { from: 'preceding_sibling' }, { many: true }]
        .map(flag => ({ fields: { ...fields, price: { selector: 'p', ...flag } } }))]) {
      expect(parseBrowserActSteps([{ ...step, ...change }]).ok).toBe(false);
    }
  });

  it('binds a complete set of route alternatives to one trip without accepting ambiguous measures or identity', () => {
    const fields = { name: 'h2', start: { selector: '.from', attribute: 'value' }, end: '.end', summary: 'p', length: '.km', time: 'time' };
    const verify_routes = { count: 2, url: 'https://example.com/trip?route=A-B', from: { field: 'start', equals: 'A' },
      to: { field: 'end', equals: 'B' }, mode: { selector: 'select', selected: 'Walk' }, summary: 'summary' };
    const step = { do: 'collect', items: 'article', fields, dedupe_by: ['name'], max_pages: 1, verify_routes };
    const result = parseBrowserActSteps([step]);
    expect(result).toMatchObject({ ok: true, steps: [{ verify_routes }] });
    expect(result.ok && browserActReadsOnly(result.steps)).toBe(true);
    for (const rule of [{ count: 0 }, { count: 201 }, { url: '/trip' }, { url: 'https://user@example.com/' },
      { to: { field: 'end', equals: 'A' } }, { to: { field: 'start', equals: 'B' } }, { mode: { selector: 'select:nth-child(2)', selected: 'Walk' } },
      { mode: { field: 'end', equals: 'Walk' } }, { summary: 'name' }, { summary: undefined, distance: 'length', duration: 'length' },
      { distance: 'length', duration: 'time' }, { summary: undefined, distance: 'length' }]) {
      expect(parseBrowserActSteps([{ ...step, verify_routes: { ...verify_routes, ...rule } }]).ok).toBe(false);
    }
    for (const change of [{ dedupe_by: undefined }, { fields: { ...fields, distance_m: '.meters' } },
      { fields: { ...fields, summary: { selector: 'p', required: false } } }, { next: { text: 'Next' } },
      { where: { field: 'name', equals: 'A' } }, { stop_after_records: 1 }, { items: 'article:first-child' }]) {
      expect(parseBrowserActSteps([{ ...step, ...change }]).ok).toBe(false);
    }
  });

  it('binds site filters to required text inside each row, independently of the local predicate', () => {
    const base = { ...collect, fields: { ...collect.fields, status: '.status' }, where: { field: 'name', equals: 'Ada' }, dedupe_by: ['link'] };
    const verify = { region: 'main', applied: { selector: '.filters', text: 'Payment Review' },
      marker: { selector: '.empty', text: 'No results' }, total: '.total' };
    const rule = { field: 'status', equals: 'Payment Review' };
    const check = (row_matches: unknown, status: unknown = '.status') => parseBrowserActSteps([{ ...base,
      fields: { ...base.fields, status }, verify_empty: { ...verify, row_matches } }]);
    const plan = check([{ ...rule, equals: ' Payment   Review ' }]);
    expect(plan).toMatchObject({ ok: true, steps: [{ verify_empty: { row_matches: [rule] } }] });
    expect(plan.ok && browserActReadsOnly(plan.steps)).toBe(true);
    for (const invalid of [[], [rule, rule], [{ ...rule, field: 'missing' }], [{ ...rule, equals: '' }],
      [{ ...rule, equals: 'Payment…' }], [{ ...rule, field: 'link' }], [{ ...rule, contains: true }], [{ ...rule, selected_in: 'select' }]]) {
      expect(check(invalid)).toMatchObject({ ok: false, violations: [{ path: 'steps[0].verify_empty' }] });
    }
    for (const flag of [{ required: false }, { many: true }, { from: 'preceding_sibling' }]) {
      expect(check([rule], { selector: '.status', ...flag }).ok).toBe(false);
    }
  });

  it('allows a result label for a named filter only and never silently disables a fresh check', () => {
    const text = { selector: '.filter', text: 'Books' }, url = { url: 'https://example.org/books' };
    const check = (fresh: unknown, applied: object = text) => parseBrowserActSteps([{ ...collect, max_pages: 1,
      verify_empty: { region: 'main', marker: { selector: '.empty', text: 'No results' }, applied, fresh } }]);
    expect(check(true, url)).toMatchObject({ ok: true, steps: [{ verify_empty: { fresh: true } }] });
    expect(check({ empty_for: ' .returned ' })).toMatchObject({ ok: true, steps: [{ verify_empty: { fresh: { empty_for: '.returned' } } }] });
    expect(check({ empty_for: '.returned' }, url).ok).toBe(false);
    for (const fresh of [false, {}, { empty_for: '.empty' }, { empty_for: '.filter' }, { empty_for: 'li:nth-child(1)' },
      { empty_for: '.returned', retries: 2 }]) expect(check(fresh).ok).toBe(false);
  });

  it('requires applied search evidence, an empty marker and a complete inventory for local filtering', () => {
    const marker = { selector: '.empty', text: 'No results' }, applied = { selector: '.filters', text: 'All orders' };
    const verify_empty = { region: 'main', marker, applied };
    const where = { field: 'name', equals: 'Ada' };
    const inventory = { ...collect, where, dedupe_by: ['link'], verify_empty: { ...verify_empty, total: '.count' } };
    const appliedUrl = { ...verify_empty, applied: { url: 'https://example.org/search?q=orders' } };
    for (const step of [{ ...collect, verify_empty }, inventory, { ...collect, max_pages: 1, verify_empty: appliedUrl }]) {
      const parsed = parseBrowserActSteps([step]);
      expect(parsed).toMatchObject({ ok: true, steps: [{ verify_empty: step.verify_empty }] });
      expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
    }
    for (const bad of [appliedUrl, { ...verify_empty, marker: undefined }, { ...verify_empty, region: 'main:first-child' },
      { ...verify_empty, applied: { ...applied, text: '' } }, { ...verify_empty, marker: { ...marker, script: 'run()' } },
      { ...verify_empty, applied: { url: 'javascript:void(0)' } }, { ...verify_empty, applied: { url: 'https://u:p@example.org/' } }]) {
      expect(parseBrowserActSteps([{ ...collect, verify_empty: bad }]).ok).toBe(false);
    }
    for (const change of [{ verify_empty }, { where: { ...where, stop_on_match: true } }, { stop_after_records: 1 },
      { dedupe_by: ['name'] }, { dedupe_by: undefined }, { fields: { ...collect.fields, name: { selector: '.name', required: false } } },
      { verify_top: { count: 1, filters: [{ selector: '#books', checked: true }] } }]) {
      expect(parseBrowserActSteps([{ ...inventory, ...change }])).toMatchObject({ ok: false, violations: [{ path: 'steps[0].verify_empty' }] });
    }
  });

  it('requires an independent identity, observable controls and single text values to verify the first results', () => {
    const order = { field: 'price', direction: 'ascending', selector: '#sort', selected: 'Price low to high' };
    const filters = [{ selector: '#category', selected: 'Books', field: 'name' }, { selector: '#available', checked: true }];
    const base = { ...collect, fields: { ...collect.fields, price: '.price' }, dedupe_by: ['link'] };
    for (const verify_top of [{ count: 3, order }, { count: 1, filters }, { count: 4, filters, order },
      { count: 3, order, range: '#toolbar .count' },
      { count: 1, order: { field: 'price', direction: 'descending', selector: '#products', header: 'Cost' } }]) {
      const parsed = parseBrowserActSteps([{ ...base, verify_top }]);
      expect(parsed).toMatchObject({ ok: true, steps: [{ verify_top }] });
      expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
    }
    for (const verify_top of [{ count: 2 }, { count: 201, order }, { count: 0, filters }, { count: 1, filters: [] },
      { count: 1, order, range: 'p:first-child' }, { count: 1, order, range: { first: 1, last: 12 } },
      { count: 1, filters: [{ selector: '#status', checked: false }] },
      { count: 1, filters: [{ selector: '#year', selected: '2022', field: 'missing' }] },
      ...[{ field: 'link' }, { direction: 'desc' }, { header: 'Price' }, { selected: '' }, { selector: 'select:first-child' },
        { script: 'sort()' }].map(change => ({ count: 1, order: { ...order, ...change } }))]) {
      expect(parseBrowserActSteps([{ ...base, verify_top }])).toMatchObject({ ok: false, violations: [{ path: 'steps[0].verify_top' }] });
    }
    for (const change of [{ dedupe_by: undefined }, { dedupe_by: ['price'] }, { stop_after_records: 1 },
      { fields: { ...base.fields, price: { selector: '.price', many: true } } },
      { fields: { ...base.fields, link: { selector: 'a', required: false } } },
      { where: { field: 'name', equals: 'Ada', stop_on_match: true } }]) {
      expect(parseBrowserActSteps([{ ...base, verify_top: { count: 1, order }, ...change }]).ok).toBe(false);
    }
  });

  it('keeps a distinct record target separate from scan limits and a first-match lookup', () => {
    const count = { ...collect, max_items: 8, stop_after_records: 5, dedupe_by: ['link'] };
    const parsed = parseBrowserActSteps([count]);
    expect(parsed).toMatchObject({ ok: true, steps: [{ stop_after_records: 5, max_items: 8 }] });
    expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
    const where = { field: 'name', equals: 'Ada' };
    for (const change of [{ stop_after_records: 0 }, { stop_after_records: 1.5 }, { stop_after_records: 9 },
      { max_items: 800, stop_after_records: 501 }, { max_pages: 1, next: undefined },
      { where: { ...where, stop_on_match: true } },
      { where, fields: { ...collect.fields, name: { selector: '.name', required: false } } },
      { fields: { ...collect.fields, link: { ...collect.fields.link, required: false } } }]) {
      expect(parseBrowserActSteps([{ ...count, ...change }])).toMatchObject({ ok: false,
        violations: [{ path: 'steps[0].stop_after_records' }] });
    }
  });

  it('keeps an exact lookup read-only and rejects incomplete search instructions before acting', () => {
    const where = { field: 'name', equals: 'Blue mug', stop_on_match: true, search_field: '#search' };
    const parsed = parseBrowserActSteps([{ ...collect, where }]);
    expect(parsed).toMatchObject({ ok: true, steps: [{ where }] });
    expect(parsed.ok && browserActReadsOnly(parsed.steps)).toBe(true);
    for (const change of [{ stop_on_match: false }, { stop_on_match: undefined }, { search_field: '.box:hover' },
      { search_field: { ref: 'e7' } }, { search_field: 'input:first-child' }]) {
      expect(parseBrowserActSteps([{ ...collect, where: { ...where, ...change } }]).ok).toBe(false);
    }
    expect(parseBrowserActSteps([{ ...collect, fields: { name: { selector: '.name', required: false } }, where }]).ok).toBe(false);
  });

  it('normalizes fields and bounds and classifies navigation for existing admission', () => {
    const parsed = parseBrowserActSteps([collect]);
    expect(parsed).toEqual({ ok: true, steps: [{ ...collect, fields: { name: { selector: '.name' },
      link: { selector: 'a', attribute: 'href' } }, max_items: 200, max_seconds: 60 }] });
    if (!parsed.ok) return;
    // It may move its tab, so a step after it could not be read first; but it reads (2026-11-23, the owner: "make
    // Collects that turn pages read too"), on one page or across its Next pages, and a change before it still asks.
    expect(browserActStepMayMove(parsed.steps[0]!)).toBe(true);
    expect(browserActStepWrites(parsed.steps[0]!)).toBe(false);
    expect(browserActReadsOnly(parsed.steps)).toBe(true);
    const single = parseBrowserActSteps([{ ...collect, max_pages: 1 }]);
    expect(single.ok && browserActReadsOnly(single.steps)).toBe(true);
    const behindClick = parseBrowserActSteps([{ do: 'click', text: 'Show all' }, collect]);
    expect(behindClick.ok && browserActReadsOnly(behindClick.steps)).toBe(false);
  });

  it('accepts separate single-page captures in one read-only batch and keeps the navigation boundary', () => {
    const single = (url: string) => ({ do: 'collect', url, items: 'main',
      fields: { name: 'h1', term: { selector: 'td:nth-child(4)', required: false } }, max_pages: 1 });
    const first = single('https://example.test/detail/first');
    const second = single('https://example.test/detail/second');
    const data = { do: 'data', pipeline: [{ transform: 'count' }] };
    const parsed = parseBrowserActSteps([first, second, data]);
    if (!parsed.ok) throw Error(parsed.error);
    expect(browserActReadsOnly(parsed.steps)).toBe(true);
    expect(parsed.steps).toMatchObject([
      { ...first, fields: { name: { selector: 'h1' }, term: first.fields.term } },
      { ...second, fields: { name: { selector: 'h1' }, term: second.fields.term } },
      data,
    ]);
    for (const steps of [
      [collect, second, data], [first, collect, data],
      [{ ...first, next: { text: 'Next' } }, second], [first, second, { do: 'click', ref: 'e1' }],
    ]) expect(parseBrowserActSteps(steps)).toMatchObject({ ok: false, error: expect.stringContaining('last browser step') });
  });

  it('refuses actions after collection and malformed or unbounded requests before dispatch', () => {
    expect(parseBrowserActSteps([collect, { do: 'click', text: 'Buy' }])).toMatchObject({ ok: false, error: expect.stringContaining('last browser step') });
    for (const change of [{ max_pages: 0 }, { max_pages: undefined }, { max_items: 0 }, { max_seconds: 1.5 },
      { next: undefined }, { fields: {} }, { fields: { name: { selector: '.name', script: 'x' } } },
      { dedupe_by: ['unknown'] }, { where: { field: 'unknown', equals: 'x' } }, { items: 'a:hover' },
      { next: { text: 'Next', selector: 'a' } }, { script: 'return document.body' }]) {
      expect(parseBrowserActSteps([{ ...collect, ...change }]), JSON.stringify(change)).toMatchObject({ ok: false });
    }
  });

  it('identifies document-local refs as unsupported pagination arguments with accepted alternatives', () => {
    const parsed = parseBrowserActSteps([{ ...collect, next: { ref: 'PRIVATE_REF' } }]);
    expect(parsed).toMatchObject({ ok: false, violations: [{ path: 'steps[0].next.ref',
      message: expect.stringContaining('next.ref is unsupported') }] });
    if (parsed.ok) return;
    expect(parsed.error).toContain('next:{"text":"Next"}');
    expect(parsed.error).toContain('next:{"selector":"a.next"}');
    expect(JSON.stringify(parsed)).not.toContain('PRIVATE_REF');
  });

  it('accepts the documented selector subset and rejects syntax it cannot interpret', () => {
    for (const selector of ['.item > span.name', ':scope > a[href="/next page"]', '#list .row, [data-testid=x]', '[id="123"]']) {
      expect(parseBrowserCollectSelector(selector), selector).toBeDefined();
    }
    for (const selector of ['.item >> a', 'a:nth-child(2 of .visible)', 'a + span', 'a[href^="/"]', 'a,', '> a', 'a >', 'a\\:b', '[href="x]']) {
      expect(parseBrowserCollectSelector(selector), selector).toBeUndefined();
    }
  });

  it('parses bounded CSS sibling formulas and refuses unsupported or malformed variants', () => {
    for (const selector of ['td:nth-child(4)', 'td:nth-of-type(2)', 'li:nth-child(2n + 1)',
      'li:nth-last-child(-n+3)', 'p:nth-last-of-type(even)', ':scope:first-child', '*:only-of-type',
      'a:last-child:first-of-type', 'span:nth-child(+3)', 'li:nth-child(0n-1)']) {
      expect(parseBrowserCollectSelector(selector), selector).toBeDefined();
    }
    for (const selector of ['li:nth-child()', 'li:nth-child(2n + -1)', 'li:nth-child(n 2)',
      'li:nth-child(2 n)', 'li:nth-child(n of .item)', 'li:nth-child(1000001)',
      'li:nth-child(nth-child(2))', 'li:first-child()', 'li:not(.hidden)', 'li:has(a)']) {
      expect(parseBrowserCollectSelector(selector), selector).toBeUndefined();
    }
    expect(parseBrowserActSteps([{ ...collect, fields: { name: 'td:hover' } }])).toMatchObject({ ok: false,
      violations: [{ path: 'steps[0].fields.name.selector', message: expect.stringContaining('unsupported selector') }] });
  });

  it('reports the actual number of selector alternatives and ignores commas inside attributes', () => {
    const alternatives = '[data-title="one,two"], .title, h2, td:nth-child(3)';
    expect(parseBrowserCollectSelector(alternatives)).toHaveLength(4);
    const attempted = parseBrowserActSteps([{ ...collect, fields: { name: alternatives + ', h3' } }]);
    expect(attempted).toMatchObject({ ok: false, violations: [
      { path: 'steps[0].fields.name.selector', message: expect.stringMatching(/5 comma-separated alternatives.*at most 4/u) },
    ] });
    expect(parseBrowserActSteps([{ ...collect, fields: { name: alternatives } }]).ok).toBe(true);
  });

  it('keeps legacy then_read and validates opt-in text results', () => {
    expect(parseBrowserActSteps([{ do: 'click', ref: 'e1', then_read: '#result', then_read_form: 'text' }]))
      .toEqual({ ok: true, steps: [{ do: 'click', ref: 'e1', then_read: '#result', then_read_form: 'text' }] });
    expect(parseBrowserActSteps([{ do: 'click', ref: 'e1', then_read_form: 'text' }])).toMatchObject({ ok: false });
  });

  it('reports all independent collection limits together with their original step and legacy first error', () => {
    const parsed = parseBrowserActSteps([{ do: 'click', text: 'Travel' },
      { ...collect, max_pages: 0, max_items: 0, max_seconds: 0 }]);
    expect(parsed).toEqual({ ok: false, error: 'step 2: max_pages must be an integer from 1 to 20', violations: [
      { path: 'steps[1].max_pages', code: 'out_of_range', message: 'max_pages must be an integer from 1 to 20', expected_type: 'integer', min: 1, max: 20, received: 0 },
      { path: 'steps[1].max_items', code: 'out_of_range', message: 'max_items is from 1 to 500, counting source items including duplicates', expected_type: 'integer', min: 1, max: 500, received: 0 },
      { path: 'steps[1].max_seconds', code: 'out_of_range', message: 'max_seconds is from 1 to 120', expected_type: 'integer', min: 1, max: 120, received: 0 },
    ] });
    // 2026-11-21 (D-402, benchmark task I, live) — a whole number above a bound is read at the bound, and the step keeps what
    // it asked for, rather than refused (asked for 50 pages and 1,000 items in 37 of 57 runs of task I).
    const over = parseBrowserActSteps([{ do: 'click', text: 'Travel' }, { ...collect, max_pages: 50, max_items: 1000, max_seconds: 121 }]);
    expect(over.ok && over.steps[1]).toMatchObject({ do: 'collect', max_pages: 20, max_items: 500, max_seconds: 120,
      asked: { max_pages: 50, max_items: 1000, max_seconds: 121 } });
    const within = parseBrowserActSteps([collect]);
    expect(within.ok).toBe(true);
    expect(within.ok && 'asked' in within.steps[0]!).toBe(false);
    const missing = parseBrowserActSteps([{ ...collect, max_pages: undefined }]);
    expect(missing).toMatchObject({ ok: false, violations: [{ path: 'steps[0].max_pages', code: 'required', min: 1, max: 20 }] });
    expect(parseBrowserActSteps([{ ...collect, max_pages: 1.5 }])).toMatchObject({ ok: false,
      violations: [{ path: 'steps[0].max_pages', code: 'invalid_type', expected_type: 'integer', received: 1.5 }] });
  });

  it('bounds malformed-field corrections, marks omitted violations and never echoes argument values', () => {
    const fields = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`field${i}`, {
      selector: 'a', attribute: 'SECRET_ATTRIBUTE', many: 'SECRET_MANY', required: 'SECRET_REQUIRED',
    }]));
    const parsed = parseBrowserActSteps([{ ...collect, fields, max_pages: 'SECRET_BOUND' }]);
    expect(parsed).toMatchObject({ ok: false, violations_truncated: true });
    if (parsed.ok) return;
    expect(parsed.violations).toHaveLength(BROWSER_COLLECT_MAX_VIOLATIONS);
    expect(JSON.stringify(parsed)).not.toContain('SECRET');
  });
});
