import { describe, expect, it } from 'vitest';
import { listPage } from '../index.js';
import { wholeAnswerText } from '../text.js';

const MORE = 'This is one page of the list. There is more.';
const MAY = 'This is one page of the list. There may be more.';
const items = [{ name: 'Main' }];

describe('a list in pages', () => {
  it.each([
    { has_more: true, first_id: 'abc', last_id: 'def' },
    { additional_data: { pagination: { more_items_in_collection: true, start: 50, limit: 50 } } },
    { '@odata.nextLink': 'https://example.com/items?$skip=1' },
    { next_page: 2, current_page: 1, per_page: 1, previous_page: null },
    { next_page_uri: '/calls?Page=2', first_page_uri: '/calls', start: 0, end: 49, uri: '/calls' },
    { metadata: { next: 'api.example.com/v2/items?page=2&per_page=50', self: '/items' } },
    { _links: { next: { href: '?page=2' }, prev: null } },
    { links: [{ rel: 'self', href: '/items' }, { rel: 'next', href: 'https://example.com/items?page=2' }] },
  ])('a forward flag, number or address is definite, %j', (marks) => {
    expect(listPage({ items, ...marks })).toEqual({ value: { items }, note: MORE });
  });

  it.each([{ link: 'https://example.com/contacts?after=100' }, { after: '100' }])('paging.next promises another page with %j', (next) => {
    expect(listPage({ results: items, paging: { next } })).toEqual({ value: { results: items }, note: MORE });
  });

  it.each([
    { response_metadata: { next_cursor: 'eyJsYXN0X2lkIjo5' } },
    { pagination: { next_page: 'a-token', previous_page: 'another' } },
    { meta: { cursors: { before: 'here', after: 'there' } } },
    { next: { page: 'after-27' } },
    { continuationToken: 'continue' },
  ])('a forward token can still lead to an empty page, %j', (marks) => {
    expect(listPage({ items: [], ...marks })).toEqual({ value: { items: [] }, note: MAY });
  });

  it.each([
    { pagination: { hasNextPage: false, endCursor: 'after' }, nextPageToken: 'after' },
    { has_next: false, next_page_url: '/items?page=2' },
    { isLast: true, nextPageToken: 'after' },
    { page: 2, total_pages: 2, next_cursor: 'after' },
    { has_more: true, pageInfo: { hasNextPage: false } },
    { next_page: null, nextPageToken: '  ', next_page_url: '' },
    { paging: { next: { after: ' ', link: null } } },
  ])('an explicit end rules out even a tentative warning, %j', (marks) => {
    expect(listPage({ items, ...marks })).toEqual({ value: { items }, note: null });
  });

  it('draws no conclusion from position, size or a backward link alone', () => {
    const position = { cursor: 'here', endCursor: 'here', page: 1, pageSize: 1, previous_page_url: '/items' };
    expect(listPage({ items, ...position })).toEqual({ value: { items }, note: undefined });
    expect(listPage({ items, previous: '/items?page=1' })).toEqual({ value: { items }, note: undefined });
    expect(listPage({ items, start: 0, end: 1, last_id: 'last' }).note).toBeUndefined();
  });

  it.each([
    [{ page: 0, total_pages: 2 }, MORE],
    [{ page: 1, total_pages: 3 }, MORE],
    [{ page: 1, total_pages: 2 }, MAY],
    [{ current_page: '2', possible_pages: '3' }, MAY],
    [{ page: 3, totalPages: 2 }, null],
  ] as const)('allows for counting from zero or one, %j', (marks, note) => {
    expect(listPage({ items, total: 81, ...marks })).toEqual({ value: { items, total: 81 }, note });
  });

  it('keeps item totals and lets an explicit flag settle an ambiguous page number', () => {
    const pagination = { pageNumber: 1, pageCount: 2, itemCount: 81 };
    const value = { items, pagination: { itemCount: 81 } };
    expect(listPage({ items, pagination })).toEqual({ value, note: MAY });
    expect(listPage({ items, pagination, has_more: true })).toEqual({ value, note: MORE });
    expect(listPage({ items, pagination, has_more: false })).toEqual({ value, note: null });
  });

  it('keeps the list, zero and other fields inside paging records, without changing the answer', () => {
    const answer = { data: { items: ['Main'], next_cursor: 'token' }, pagination: { totalItems: 0, unit: 'routes', pageNumber: 1 } };
    const before = structuredClone(answer);
    expect(wholeAnswerText(answer)).toBe(['Items: Main', 'Total items: 0', 'Unit: routes', MAY].join('\n'));
    expect(answer).toEqual(before);
  });

  it('hides technical links even on a single record and keeps named results in a mixed list', () => {
    const self = { rel: 'self', href: '/cluster' };
    const next = { rel: 'next', href: '/clusters?page=2', type: 'application/json', method: 'GET' };
    const links = [{ rel: 'next', href: '/guide', title: 'Guide' }, { rel: 'help', href: '/manual', name: 'Manual' }];
    expect(wholeAnswerText({ name: 'Cluster 1', links: [self] })).toBe('Name: Cluster 1');
    expect(listPage({ name: 'Cluster 1', links: [next] })).toEqual({ value: { name: 'Cluster 1' }, note: undefined });
    expect(listPage({ items, links })).toEqual({ value: { items, links }, note: undefined });
    expect(listPage({ items, links: [self, ...links, next] })).toEqual({ value: { items, links }, note: MORE });
    expect(listPage([self, ...links]).value).toEqual(links);
  });

  it('leaves records without lists, the rows themselves and lookalikes alone', () => {
    const result = { items: [{ page: 3, cursor: 'I-beam' }], next_payment: 3, pageViews: 27, next: 'Call Pat', pages: ['Home'] };
    const instructions = { data: items, total: 240, next: 'Call the new customer' };
    for (const answer of [{ next_cursor: 'example' }, result, instructions]) expect(listPage(answer).value).toEqual(answer);
  });
});
