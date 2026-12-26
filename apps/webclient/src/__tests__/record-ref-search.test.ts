/** The `record_ref` picker's inventory read.
 *
 *  ⛔⛔ NONE OF THIS WAS TESTABLE BEFORE. The caller was a closure inside
 *  `webclient-bootstrap`, so the picker's own tests saw a stub and the real
 *  reader was unreachable from anywhere — which is how it shipped reading 50
 *  rows and reporting a truncated answer as an empty one.
 *
 *  ⛔ These assert the REQUEST and the DISCLOSURE, not just that something came
 *  back: the defect was entirely in what was asked for and what was said about
 *  the answer, both of which a "returns options" test would have passed.
 */
import { describe, expect, it, vi } from 'vitest';

import { RECORDS_MAX_PAGE_SIZE } from '@recued/contracts';

import {
  bindRecordRefSearchToRecipe,
  createRecordRefSearchCaller,
} from '../record-ref-search.js';

const OWNER = { publisher: 'recued-core', pack_slug: 'ledger-book' } as const;
const row = (id: string, name?: string) => ({ id, ...(name === undefined ? {} : { name }) });

/** ⚠ A stub that IGNORES `filters` models a server that does not exist, and the
 *  code under test would pass while asking for something the real store refuses
 *  or answers differently. This applies `prefix` the way the store does —
 *  byte-exact and CASE-SENSITIVE (it compiles to a COLLATE BINARY range), and
 *  one page holds what the store's does. */
const prefixAwareStub = (records: Array<Record<string, unknown>>) =>
  async (args: { filters?: Record<string, { op: string; value: string | string[] }> }) => {
    if (args.filters === undefined) return { records: records.slice(0, RECORDS_MAX_PAGE_SIZE) };
    const [field, pred] = Object.entries(args.filters)[0]!;
    return { records: records.filter((r) => typeof r[field] === 'string'
      && [pred.value].flat().some((start) => (r[field] as string).startsWith(start))) };
  };

describe('record_ref search — recipe owner binding', () => {
  it('binds entity + scope to the exact publisher/pack bundle', () => {
    const caller = vi.fn(async () => []);
    const build = vi.fn(() => caller);
    const bound = bindRecordRefSearchToRecipe(build, {
      metadata: { recipe_bundle: 'recued-core/ledger-book' },
    });
    expect(bound).toBeDefined();
    expect(bound!('tag', { root_ref: 'tag/departments' })).toBe(caller);
    expect(build).toHaveBeenCalledWith(
      OWNER,
      'tag',
      { root_ref: 'tag/departments' },
    );
  });

  it('asks another pack for its own records where the setting names them', () => {
    const build = vi.fn(() => vi.fn(async () => []));
    const bound = bindRecordRefSearchToRecipe(build, { metadata: { recipe_bundle: 'recued-core/month-end-closer' } });
    bound!('recued-core.ledger-book.account', { kind: 'asset' });
    expect(build).toHaveBeenCalledWith(OWNER, 'account', { kind: 'asset' });
  });

  it('keeps standalone and malformed bundles on the raw-id fallback', () => {
    const build = vi.fn(() => vi.fn(async () => []));
    expect(bindRecordRefSearchToRecipe(build, undefined)).toBeUndefined();
    expect(bindRecordRefSearchToRecipe(build, { metadata: {} })).toBeUndefined();
    expect(bindRecordRefSearchToRecipe(build, {
      metadata: { recipe_bundle: 'publisher/pack/extra' },
    })).toBeUndefined();
    expect(build).not.toHaveBeenCalled();
  });
});

describe('record_ref search — what it asks for', () => {
  it('⛔⛔ asks for a FULL page, not the 50 it used to', async () => {
    const search = vi.fn().mockResolvedValue({ records: [row('a', 'Alpha')] });
    await createRecordRefSearchCaller({ search })(OWNER, 'account')('');
    expect(search).toHaveBeenCalledWith({
      owner: OWNER, entity: 'account', limit: RECORDS_MAX_PAGE_SIZE,
    });
    // pinned against the shipped value, so a silent shrink back is a red
    expect(search.mock.calls[0]![0].limit).toBe(200);
  });

  it('⛔ reads ONCE per picker, not once per keystroke', async () => {
    const search = vi.fn().mockResolvedValue({ records: [row('a', 'Alpha'), row('b', 'Beta')] });
    const caller = createRecordRefSearchCaller({ search })(OWNER, 'account');
    await caller('a'); await caller('al'); await caller('alp');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('⚠ a FAILED read is not latched — the next keystroke retries', async () => {
    const search = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ records: [row('a', 'Alpha')] });
    const caller = createRecordRefSearchCaller({ search })(OWNER, 'account');
    await expect(caller('a')).rejects.toThrow('offline');
    expect((await caller('a')).options).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(2);
  });
});

describe('record_ref search — what it says about the answer', () => {
  const callerFor = (records: Array<Record<string, unknown>>) =>
    createRecordRefSearchCaller({ search: prefixAwareStub(records) })(OWNER, 'account');

  it('⛔⛔ a FULL page reports truncated — even when the filter matches nothing', async () => {
    // The case the whole change exists for: "no matches" over a capped read is
    // the reading that misleads, because it reads as a fact about the data.
    const full = Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) => row(`r${i}`, `Row ${i}`));
    const out = await callerFor(full)('nothing-matches-this');
    expect(out.options).toHaveLength(0);
    expect(out.truncated).toBe(true);
  });

  it('⛔ a SHORT page reports complete — or the disclosure means nothing', async () => {
    const out = await callerFor([row('a', 'Alpha'), row('b', 'Beta')])('zzz');
    expect(out.options).toHaveLength(0);
    expect(out.truncated).toBe(false);
  });

  it('⛔ one row short of the cap is still complete', async () => {
    const nearly = Array.from({ length: RECORDS_MAX_PAGE_SIZE - 1 }, (_, i) => row(`r${i}`));
    expect((await callerFor(nearly)('')).truncated).toBe(false);
  });
});

describe('record_ref search — how it labels and filters', () => {
  const callerFor = (records: Array<Record<string, unknown>>) =>
    createRecordRefSearchCaller({ search: prefixAwareStub(records) })(OWNER, 'account');

  it('prefers a name field, falls back to another string, then to the id', async () => {
    const out = await callerFor([
      row('a', 'Alpha'),
      { id: 'b', kind: 'asset' },
      { id: 'c' },
    ])('');
    expect(out.options.map(o => o.label)).toEqual(['Alpha', 'asset', 'c']);
    // the id rides along so two rows sharing a label stay distinguishable —
    // except where the label IS the id, which would just print it twice
    expect(out.options.map(o => o.sublabel)).toEqual(['a', 'b', undefined]);
  });

  /** ⛔⛔ A REF IS NOT A LABEL. The fallback took the first non-id string, and
   *  refs are declared first in most warehouse schemas — so 13 of 21
   *  label-less entities would have shown `contract/abc` as the row's NAME. */
  it('⛔⛔ skips a `_ref` field and labels with the real string behind it', async () => {
    // expense-ledger.expense, exactly as it ships: source_ref first, merchant real
    const out = await callerFor([
      { id: 'e1', source_ref: 'receipt/xyz', filename: 'aldi.pdf', merchant: 'Aldi' },
    ])('');
    // …and the shop says more than the name of the photo of its receipt.
    expect(out.options[0]!.label).toBe('Aldi');
  });

  it('⛔ skips a `_ref` field holding a BARE id — no slash to recognise', async () => {
    // The discriminator the value-shape test alone cannot see. A `_ref` field in
    // a STRING slot (not a ref slot) is unconstrained: `expense.source_ref` is
    // declared s-family, so it can hold `xyz` with no `kind/` prefix at all.
    const out = await callerFor([{ id: 'e1', source_ref: 'xyz', merchant: 'Aldi' }])('');
    expect(out.options[0]!.label).toBe('Aldi');
  });

  it('⛔ skips a ref-SHAPED value even when the key says nothing', async () => {
    // ledger-book.tag_closure: `ancestor`/`descendant` carry `tag/x` and do not
    // end in _ref, so the name test alone would have missed them.
    const out = await callerFor([{ id: 'c1', ancestor: 'tag/home', descendant: 'tag/kitchen' }])('');
    expect(out.options[0]!.label).toBe('c1');
    expect(out.options[0]!.sublabel).toBeUndefined();
  });

  it('⛔ falls back to the row OWN id, never to a ref pointing elsewhere', async () => {
    const out = await callerFor([{ id: 'r1', contract_ref: 'contract/abc', unit_ref: 'unit/9' }])('');
    // `contract/abc` reads as this row's identity and is not
    expect(out.options[0]!.label).toBe('r1');
  });

  it('⚠ a real string wins over a ref even when the ref is declared first', async () => {
    const out = await callerFor([{ id: 'l1', batch_ref: 'batch/J-1', memo: 'August rent' }])('');
    expect(out.options[0]!.label).toBe('August rent');
  });

  it('⛔ drops a row with no usable id rather than offering an unselectable option', async () => {
    const out = await callerFor([row('a', 'Alpha'), { name: 'no id here' }])('');
    expect(out.options.map(o => o.id)).toEqual(['a']);
  });

  it('matches on the label OR the id, case-insensitively', async () => {
    const caller = callerFor([row('bank-01', 'Business bank'), row('card-02', 'Company card')]);
    expect((await caller('BUSINESS')).options.map(o => o.id)).toEqual(['bank-01']);
    expect((await caller('card-0')).options.map(o => o.id)).toEqual(['card-02']);
    // ⚠ substring, because the filter runs HERE. A server-side `prefix` filter
    // would NOT find 'Business bank' from 'bank' — the day the query is pushed
    // down, this assertion is the one that has to be re-decided.
    expect((await caller('bank')).options.map(o => o.id)).toEqual(['bank-01']);
  });
});

/** 2026-12-25 — "two requests of one client look alike in the list": both said "Ana Ruiz", with a long id under each. A
 *  picked field shows the label alone, so the difference has to stand in the label. */
describe('record_ref search — rows with the same name', () => {
  const request = (id: string, client_name: string, matter: string, opened_at: string) => ({ id, endpoint_ref: `no-drop-link-${id}`,
    client_name, client_email: 'ana@client.example', matter, status: 'open', opened_at, due_at: '2027-01-07T09:00:00.000Z', _record: { version: 1 } });
  const DEC_3 = '2026-12-03T12:00:00.000Z', DEC_20 = '2026-12-20T12:00:00.000Z';
  const day = (at: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(at));
  const labels = async (records: Array<Record<string, unknown>>, query = '') =>
    (await createRecordRefSearchCaller({ search: prefixAwareStub(records) })(OWNER, 'request')(query)).options.map((o) => o.label);

  it('⛔ say what tells them apart, and a name of its own stays as it is', async () => {
    const three = [request('r1', 'Ana Ruiz', 'Mortgage', DEC_3), request('r2', 'Ana Ruiz', 'Tax return 2025', DEC_3), request('r3', 'Ben Ito', 'Mortgage', DEC_3)];
    expect(await labels(three)).toEqual(['Ana Ruiz · Mortgage', 'Ana Ruiz · Tax return 2025', 'Ben Ito']);
    // What tells them apart can be typed, and the one a form holds already is named the same way (it is looked up by its id).
    expect(await labels(three, 'tax ret')).toEqual(['Ana Ruiz · Tax return 2025']);
    expect(await labels(three, 'r2')).toEqual(['Ana Ruiz · Tax return 2025']);
  });

  it('⛔ go on to the next difference for those that are still alike: a text before a day, and a day with its name', async () => {
    expect(await labels([request('r1', 'Ana Ruiz', 'Mortgage', DEC_3), request('r2', 'Ana Ruiz', 'Mortgage', DEC_20), request('r3', 'Ana Ruiz', '', DEC_3)]))
      .toEqual([`Ana Ruiz · Mortgage · opened ${day(DEC_3)}`, `Ana Ruiz · Mortgage · opened ${day(DEC_20)}`, 'Ana Ruiz']);
    // A plain date is kept as midnight UTC, and is that day wherever it is read.
    const from = (id: string, start_date: string) => ({ id, name: 'Flat 2', start_date });
    const plain = (at: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(at));
    expect(await labels([from('a', '2026-01-01T00:00:00.000Z'), from('b', '2027-01-01')]))
      .toEqual([`Flat 2 · start date ${plain('2026-01-01')}`, `Flat 2 · start date ${plain('2027-01-01')}`]);
  });

  it('⛔ never tell them apart by what nobody can read: a ref, a bare number or an own id', async () => {
    const leg = (id: string, account_ref: string, amount: string) => ({ id, account_ref, memo: 'August rent', amount, tag_count: 1 });
    const caller = createRecordRefSearchCaller({ search: prefixAwareStub([leg('l1', 'account/bank', '-900.00'), leg('l2', 'account/cash', '900.00')]) })(OWNER, 'leg');
    expect((await caller('')).options).toEqual([{ id: 'l1', label: 'August rent', sublabel: 'l1' }, { id: 'l2', label: 'August rent', sublabel: 'l2' }]);
  });

  it('⛔ stand without the id that a machine gave them, unless nothing else tells them apart', async () => {
    const made = '1f0c9f0e-6b1f-4c7e-9d55-0a4b6f9d2c11', other = 'cus_9f8a7b6c5d4e3f2a1b0c';
    const at = async (records: Array<Record<string, unknown>>) => (await createRecordRefSearchCaller({ search: prefixAwareStub(records) })(OWNER, 'customer')('')).options;
    expect(await at([row(made, 'Ana Ruiz'), row(other, 'Ben Ito'), row('bank', 'Business account')]))
      .toEqual([{ id: made, label: 'Ana Ruiz' }, { id: other, label: 'Ben Ito' }, { id: 'bank', label: 'Business account', sublabel: 'bank' }]);
    expect(await at([row(made, 'Ana Ruiz'), row(other, 'Ana Ruiz')]))
      .toEqual([{ id: made, label: 'Ana Ruiz', sublabel: made }, { id: other, label: 'Ana Ruiz', sublabel: other }]);
  });

  it('⛔ a row past the page is told apart from the one on it', async () => {
    const page = [request('r1', 'Ana Ruiz', 'Mortgage', DEC_3), ...Array.from({ length: RECORDS_MAX_PAGE_SIZE - 1 }, (_, i) => request(`x${i}`, `Client ${i}`, '', DEC_3))];
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      ({ records: args.filters === undefined ? page : [page[0]!, request('late', 'Ana Ruiz', 'Tax return 2025', DEC_3)] }));
    const caller = createRecordRefSearchCaller({ search })(OWNER, 'request');
    expect((await caller('Ana')).options.map((o) => o.label)).toEqual(['Ana Ruiz · Mortgage', 'Ana Ruiz · Tax return 2025']);
    expect(search.mock.calls[1]![0]).toMatchObject({ filters: { client_name: { op: 'prefix', value: 'Ana' } } });
  });
});

/** ⛔⛔ THE SERVER READ ADDS REACH; IT DOES NOT REPLACE THE LOCAL FILTER.
 *
 *  `prefix` is the only text predicate and compiles to a COLLATE BINARY range,
 *  so it is byte-exact and case-SENSITIVE. Swapping the local filter for it
 *  would lose matches the user can already see. These pin the union. */
describe('record_ref search — reaching past the page', () => {
  const full = (n: number) => Array.from({ length: n }, (_, i) => row(`r${i}`, `Row ${i}`));

  it('⛔⛔ finds a record BEYOND the page — the whole point of the widening', async () => {
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined
        ? { records: full(RECORDS_MAX_PAGE_SIZE) }               // the capped page
        : { records: [row('zz-late', 'Zebra Ltd')] });           // only the server has it
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('Zebra');
    expect(out.options.map(o => o.id)).toContain('zz-late');
    // and it asked with a PREFIX filter on the label the rows actually carry
    expect(search.mock.calls[1]![0]).toMatchObject({
      entity: 'account', filters: { name: { op: 'prefix', value: 'Zebra' } },
    });
  });

  it('a name past the page is found as people type it: in small letters', async () => {
    const past = [...full(RECORDS_MAX_PAGE_SIZE), row('late', 'Ana Ruiz'), row('later', "Maeve O'Connor")];
    for (const [query, id] of [['ana ru', 'late'], ['ana Ruiz', 'late'], ["maeve o'c", 'later']] as const) {
      const found = await createRecordRefSearchCaller({ search: prefixAwareStub(past) })(OWNER, 'account')(query);
      expect(found.options.map((option) => option.id), query).toEqual([id]);
    }
  });

  it('⛔ keeps LOCAL matches the server-side prefix would have lost', async () => {
    // 'bank' is mid-string, so a prefix query cannot find it — but it is on the
    // page and the user can see it. Replacing the local filter would drop it.
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined
        ? { records: [row('a', 'Business bank'), ...full(RECORDS_MAX_PAGE_SIZE - 1)] }
        : { records: [] });
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('bank');
    expect(out.options.map(o => o.id)).toEqual(['a']);
  });

  it('⛔⛔ UNIONS both reads — each finds a record the other cannot', async () => {
    // The discriminator the previous test lacked: BOTH sides must return a
    // DIFFERENT match, or "replace the local with the remote" passes unnoticed.
    //   'My Zebra'   — substring, on the page, invisible to a prefix query
    //   'Zebra Corp' — prefix, past the page, invisible to the local filter
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined
        ? { records: [row('on-page', 'My Zebra'), ...full(RECORDS_MAX_PAGE_SIZE - 1)] }
        : { records: [row('past-page', 'Zebra Corp')] });
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('Zebra');
    expect(out.options.map(o => o.id)).toEqual(['on-page', 'past-page']);
  });

  it('⛔ does not double-list a record both reads returned', async () => {
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined
        ? { records: [row('dup', 'Zebra Ltd'), ...full(RECORDS_MAX_PAGE_SIZE - 1)] }
        : { records: [row('dup', 'Zebra Ltd')] });
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('Zebra');
    expect(out.options.filter(o => o.id === 'dup')).toHaveLength(1);
  });

  it('⛔⛔ a binding that REFUSES the filter degrades to the local answer, once', async () => {
    // 21 of 37 search bindings have no label to declare. An unusable server read
    // must not surface as an error, and must not be retried every keystroke.
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) => {
      if (args.filters !== undefined) throw Object.assign(
        new Error("filter field 'name' is not admitted"), { code: 'records_invalid' },
      );
      return { records: [row('a', 'Alpha'), ...full(RECORDS_MAX_PAGE_SIZE - 1)] };
    });
    const caller = createRecordRefSearchCaller({ search: search as never })(OWNER, 'account');
    expect((await caller('Alpha')).options.map(o => o.id)).toEqual(['a']);
    await caller('Alph'); await caller('Al');
    // one page read + exactly ONE failed probe, never repeated
    expect(search.mock.calls.filter(c => c[0].filters !== undefined)).toHaveLength(1);
  });

  it('retries a temporary remote failure while retaining cached matches and the equality scope', async () => {
    let available = false;
    const search = vi.fn(async (args: { filters?: Record<string, { op: string; value: string | string[] }> }) => {
      if (args.filters?.name === undefined) {
        return { records: [row('local', 'My Zebra'), ...full(RECORDS_MAX_PAGE_SIZE - 1)] };
      }
      if (!available) throw Object.assign(new Error('Request timed out'), { code: 'timeout' });
      return { records: [row('past-page', 'Zebra Corp')] };
    });
    const caller = createRecordRefSearchCaller({ search })(OWNER, 'account', { status: 'active' });
    const failed = await caller('Zebra');
    expect(failed.options.map(option => option.id)).toEqual(['local']);
    expect(failed.truncated).toBe(true);
    expect(failed.retryableError).toBeTruthy();
    available = true;
    const recovered = await caller('Zebra');
    expect(recovered.options.map(option => option.id)).toEqual(['local', 'past-page']);
    expect(recovered.retryableError).toBeUndefined();
    expect(search.mock.calls.filter(([args]) => args.filters?.name === undefined)).toHaveLength(1);
    expect(search.mock.calls.at(-1)?.[0].filters).toEqual({
      status: { op: 'eq', value: 'active' }, name: { op: 'prefix', value: 'Zebra' },
    });
  });

  it('does not mistake an unrelated validation failure for an unsupported label filter', async () => {
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) => {
      if (args.filters !== undefined) throw Object.assign(
        new Error("filter field 'other' is not admitted"), { code: 'records_invalid' },
      );
      return { records: full(RECORDS_MAX_PAGE_SIZE) };
    });
    const caller = createRecordRefSearchCaller({ search })(OWNER, 'account');
    expect((await caller('Zebra')).retryableError).toBeTruthy();
    await caller('Zeb');
    expect(search.mock.calls.filter(([args]) => args.filters !== undefined)).toHaveLength(2);
  });

  it('⛔⛔ asks the server about the field it DISPLAYS, not literally `name`', async () => {
    // ledger-book.leg is found by its memo. Asking about `name` would answer a
    // question nobody asked — and leave every entity whose handle is not
    // called "name" unsearchable, which is most of them.
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined
        ? { records: Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) =>
            ({ id: `l${i}`, batch_ref: 'batch/J-1', memo: `Line ${i}` })) }
        : { records: [{ id: 'late', batch_ref: 'batch/J-9', memo: 'August rent' }] });
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'leg')('August');
    expect(search.mock.calls[1]![0]).toMatchObject({
      filters: { memo: { op: 'prefix', value: 'August' } },
    });
    expect(out.options.map(o => o.id)).toContain('late');
  });

  it('⛔ an entity with only REF strings gets no server reach at all', async () => {
    // tag_closure: ancestor/descendant are refs, so there is nothing to ask about.
    const search = vi.fn(async ({ entity }: { entity: string }) => ({ records: entity === 'tag' ? [row('a', 'Home')] : Array.from(
      { length: RECORDS_MAX_PAGE_SIZE }, (_, i) => ({ id: `c${i}`, ancestor: 'tag/a', descendant: `tag/d${i}` })) }));
    await createRecordRefSearchCaller({ search: search as never })(OWNER, 'tag_closure')('tag');
    // the page, and the names of the tags it points at: no question with a text in it
    expect(search.mock.calls.map(([args]) => args)).toEqual([
      { owner: OWNER, entity: 'tag_closure', limit: RECORDS_MAX_PAGE_SIZE }, { owner: OWNER, entity: 'tag', limit: RECORDS_MAX_PAGE_SIZE },
    ]);
  });

  it('⛔ an entity with NO label field never attempts a server read', async () => {
    const search = vi.fn(async () => ({ records: [{ id: 'x', amount: '1.00' }] }));
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'leg')('x');
    expect(search).toHaveBeenCalledTimes(1);
    expect(out.options.map(o => o.id)).toEqual(['x']);
  });

  it('⚠ an EMPTY query never reaches the server — that is the page, by definition', async () => {
    const search = vi.fn(async () => ({ records: full(RECORDS_MAX_PAGE_SIZE) }));
    await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('');
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('applies an editable-cell equality scope to both the page and server reach', async () => {
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters?.name === undefined
        ? { records: full(RECORDS_MAX_PAGE_SIZE) }
        : { records: [row('late', 'Zebra')] });
    const caller = createRecordRefSearchCaller({ search: search as never })(
      OWNER,
      'tag',
      { root_ref: 'tag/department' },
    );
    await caller('Zebra');
    expect(search).toHaveBeenNthCalledWith(1, expect.objectContaining({
      filters: { root_ref: { op: 'eq', value: 'tag/department' } },
    }));
    expect(search).toHaveBeenNthCalledWith(2, expect.objectContaining({
      filters: {
        root_ref: { op: 'eq', value: 'tag/department' },
        name: { op: 'prefix', value: 'Zebra' },
      },
    }));
  });

  it('⛔ truncated STAYS true after a successful server read — misses remain possible', async () => {
    // The server read is prefix + case-sensitive, so a case-variant or
    // mid-string match beyond the page is still unreachable. Clearing the flag
    // here would be the original bug wearing a new hat.
    const search = vi.fn(async (args: { filters?: Record<string, unknown> }) =>
      args.filters === undefined ? { records: full(RECORDS_MAX_PAGE_SIZE) }
        : { records: [row('zz', 'Zebra')] });
    const out = await createRecordRefSearchCaller({ search: search as never })(OWNER, 'account')('Zebra');
    expect(out.options.map(o => o.id)).toContain('zz');
    expect(out.truncated).toBe(true);
  });
});

/** A rental contract has no name, so three workflows asked for its id. It is called after its tenant and its unit. */
describe('record_ref search — a row without a name of its own', () => {
  const BOOK: Record<string, Array<Record<string, unknown>>> = {
    customer: [{ id: 'ana', name: 'Ana Ruiz' }, { id: 'ben', name: 'Ben Ito' }],
    unit: [{ id: 'f2b', building_ref: 'building/main', label: 'Flat 2B' }, { id: 'f3a', building_ref: 'building/main', label: 'Flat 3A' }],
    rental_contract: [
      { id: 'c1', customer_ref: 'customer/ana', unit_ref: 'unit/f2b', start_date: '2025-01-01', end_date: '2025-12-31', rent: '1100', status: 'ended' },
      { id: 'c2', customer_ref: 'customer/ana', unit_ref: 'unit/f2b', start_date: '2026-01-01', end_date: '2026-12-31', rent: '1200', status: 'active' },
      { id: 'c3', customer_ref: 'customer/ben', unit_ref: 'unit/f3a', start_date: '2026-03-01', rent: '900', status: 'active' },
    ],
    site: [{ id: 's1', label: 'Casa Limón' }],
    visit: [{ id: 'v1', site_ref: 'site/s1', visit_date: '2026-10-05', window_label: 'Morning', job_ref: 'job/of-another-pack' }],
    worker: [{ id: 'w1', name: 'Ben Ito' }],
    job: [{ id: 'j1', assignee_ref: 'worker/w1', state: 'scheduled', money_state: 'unpaid', customer: 'Ana Ruiz', address: '12 High Street' }],
    settlement: [{ id: 'p1', assignee_ref: 'worker/w1', status: 'settled', currency: 'GBP', cutoff_at: '2026-10-05T10:00:00.000Z' }],
    ticket: [{ id: 't1', queue_ref: 'queue/cash', session_key: '2026-12-25', status: 'waiting', code: 'A012', visitor_name: '' }],
    counted: [{ id: 'n1', counted_on: '2026-10-05', state: 'open', remark: 'second shelf' }],
    request: [{ id: 'q1', client_name: 'Ana Ruiz' }, { id: 'q2', client_name: 'Ben Ito' }],
    required_doc: [
      { id: 'd1', request_ref: 'request/q1', label: 'Passport', status: 'missing' }, { id: 'd2', request_ref: 'request/q2', label: 'Passport', status: 'missing' },
      { id: 'd3', request_ref: 'request/q2', label: 'Payslip', status: 'missing' },
    ],
  };
  /** The tables of one pack. Another pack's are refused, as the server refuses them. */
  const search = vi.fn(async ({ entity }: { entity: string }) => {
    if (BOOK[entity] === undefined) throw Object.assign(new Error(`No table '${entity}'`), { code: 'records_not_found' });
    return { records: BOOK[entity] };
  });
  const options = async (entity: string, query = '') => {
    search.mockClear();
    return (await createRecordRefSearchCaller({ search: search as never })(OWNER, entity)(query)).options;
  };
  const labels = async (entity: string) => (await options(entity)).map((option) => option.label);

  it('is called after the rows it points at, and two of the same say in what they differ', async () => {
    expect(await labels('rental_contract')).toEqual(['Ana Ruiz · Flat 2B · ended', 'Ana Ruiz · Flat 2B · active', 'Ben Ito · Flat 3A']);
    // one read of the contracts, one of the tenants, one of the units, however many contracts there are
    expect(search).toHaveBeenCalledTimes(3);
  });

  it('is found by the name of its tenant', async () => {
    expect((await options('rental_contract', 'ben')).map((option) => option.id)).toEqual(['c3']);
  });

  it('leaves out a row of another pack that cannot be read', async () => {
    expect(await labels('visit')).toEqual(['Casa Limón']);
  });

  it('is never called by the state it is in, while anything else says who or what it is', async () => {
    expect([await labels('job'), await labels('settlement'), await labels('ticket'), await labels('counted')])
      .toEqual([['Ana Ruiz'], ['Ben Ito'], ['A012'], ['second shelf']]);
  });

  it('tells two rows of one name apart by the row that each belongs to', async () => {
    expect(await labels('required_doc')).toEqual(['Passport · Ana Ruiz', 'Passport · Ben Ito', 'Payslip']);
  });

  it('⛔ is found past the page by the name of its tenant, typed in small letters', async () => {
    const page = Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) => ({ id: `c${i}`, customer_ref: 'customer/ben', unit_ref: 'unit/f3a', rent: '900' }));
    const late = { id: 'late', customer_ref: 'customer/ana', unit_ref: 'unit/f2b', rent: '1100' };
    const asked = vi.fn(async ({ entity, filters }: { entity: string; filters?: Record<string, { op: string; value: string | string[] }> }) =>
      ({ records: entity !== 'rental_contract' ? BOOK[entity]! : filters === undefined ? page
        : [late].filter((record) => Object.entries(filters).every(([key, { op, value }]) => op === 'in' && value.includes(String(record[key as keyof typeof late])))) }));
    const found = await createRecordRefSearchCaller({ search: asked as never })(OWNER, 'rental_contract')('ana ru');
    expect(found.options.map(({ id, label }) => [id, label])).toEqual([['late', 'Ana Ruiz · Flat 2B']]);
    expect(asked.mock.calls.map(([args]) => args).at(-1)).toMatchObject({ entity: 'rental_contract', filters: { customer_ref: { op: 'in', value: ['customer/ana'] } } });
  });

  it('⛔ is called after a tenant who stands past the first 200, and no table is read twice', async () => {
    const many = Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) => ({ id: `t${i}`, name: `Tenant ${i}` }));
    const asked = vi.fn(async ({ entity, cursor }: { entity: string; cursor?: string }) => entity === 'rental_contract'
      ? { records: [{ id: 'c9', customer_ref: 'customer/zoe', rent: '700' }] }
      : cursor === undefined ? { records: many, next_cursor: 'second' } : { records: [{ id: 'zoe', name: 'Zoe Adler' }], next_cursor: null });
    const search = createRecordRefSearchCaller({ search: asked as never })(OWNER, 'rental_contract');
    expect((await search('')).options.map((option) => option.label)).toEqual(['Zoe Adler']);
    expect((await search('zoe')).options.map((option) => option.id)).toEqual(['c9']);
    expect(asked.mock.calls.map(([args]) => [args.entity, args.cursor])).toEqual([['rental_contract', undefined], ['customer', undefined], ['customer', 'second']]);
  });

  it('⛔ finds what belongs to a tenant whom no row on the page points at, and who stands past the first 200 tenants', async () => {
    const page = Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) => ({ id: `c${i}`, customer_ref: 'customer/t1', rent: '900' }));
    const many = Array.from({ length: RECORDS_MAX_PAGE_SIZE }, (_, i) => ({ id: `t${i}`, name: `Tenant ${i}` }));
    const asked = vi.fn(async ({ entity, cursor, filters }: { entity: string; cursor?: string; filters?: Record<string, { value: string[] }> }) => entity === 'rental_contract'
      ? { records: filters === undefined ? page : filters.customer_ref?.value.includes('customer/zoe') ? [{ id: 'late', customer_ref: 'customer/zoe', rent: '700' }] : [] }
      : cursor === undefined ? { records: many, next_cursor: 'second' } : { records: [{ id: 'zoe', name: 'Zoe Adler' }], next_cursor: null });
    const search = createRecordRefSearchCaller({ search: asked as never })(OWNER, 'rental_contract');
    await search('');
    expect(asked.mock.calls.filter(([args]) => args.entity === 'customer')).toHaveLength(1);
    expect((await search('zoe')).options).toEqual([{ id: 'late', label: 'Zoe Adler', sublabel: 'late' }]);
    await search('zoe a');
    expect(asked.mock.calls.filter(([args]) => args.entity === 'customer')).toHaveLength(2);
  });

  it('asks for no other table when every row has a name of its own', async () => {
    expect(await labels('unit')).toEqual(['Flat 2B', 'Flat 3A']);
    expect(search).toHaveBeenCalledTimes(1);
  });
});
