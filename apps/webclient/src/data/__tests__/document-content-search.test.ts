import { expect, it, vi } from 'vitest';
import type { DocumentContentSearchResult, OwnerDocumentSearchReply, OwnerDocumentSearchRequest } from '@recued/contracts';
import { createDocumentContentSearch, renderDocumentContentSearch } from '../document-content-search.js';

const file = (n: number) => ({ file_ref: `file:${String(n).padStart(32, '0')}`, filename: `terms-${n}.txt`,
  content_hash: String(n).repeat(64), converter: 'text', extraction_complete: true, excerpt: 'Renewal needs notice.', excerpt_offset: 0 });
const result = (patch: Partial<DocumentContentSearchResult> = {}): DocumentContentSearchResult => ({ status: 'searched', query: 'renewal', scope: 'all', scope_version: 'scope-1',
  matches: [file(1)], coverage: { files_in_scope: 6, indexed: 6, pending: 0, unreadable: 0, missing_converter: 0, too_large: 0,
    empty_extraction: 0, unsupported_encoding: 0, converted: 0, scope_limited: false, scope_changed: false },
  partial: false, matches_truncated: false, hint: '', ...patch });
const ready = (request: OwnerDocumentSearchRequest, value = result()): OwnerDocumentSearchReply => ({ request_id: request.request_id, state: 'ready', result: value });

const button = (label: string) => new RegExp(`<button[^>]*>${label}</button>`, 'u');

it('goes through the files after one press, deduplicates repeated hits and discards older-scope excerpts when files change', async () => {
  const search = vi.fn(async (request: OwnerDocumentSearchRequest) => ready(request));
  search.mockImplementationOnce(async request => ready(request, result({ next_cursor: 'prepare-next', partial: true,
    coverage: { ...result().coverage, indexed: 1, pending: 5 } })));
  let release!: (reply: OwnerDocumentSearchReply) => void;
  search.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  search.mockImplementationOnce(async request => ready(request, result({ matches: [file(3)], scope_version: 'scope-2' })));
  const surface = createDocumentContentSearch({ search, result: vi.fn() }, vi.fn());
  surface.setQuery('renewal'); expect(search).not.toHaveBeenCalled();
  await surface.start();
  // 2026-12-24 — the next files are read without another press, and the page says how far it is.
  expect(search.mock.calls[1]![0]).toMatchObject({ query: 'renewal', cursor: 'prepare-next' });
  const during = renderDocumentContentSearch(surface.state(), 'data-action');
  expect(during).toContain('1 of 6 saved files prepared · 5 pending'); expect(during).toMatch(button('Stop'));
  expect(during).toContain(file(1).excerpt); expect(during).not.toMatch(button('Search more files'));
  release(ready(search.mock.calls[1]![0], result({ matches: [file(1), file(2)], next_offset: 10 })));
  await vi.waitFor(() => { expect(surface.state().phase).toBe('ready'); });
  expect(surface.state().matches.map(hit => hit.file_ref)).toEqual([file(1).file_ref, file(2).file_ref]);
  expect(renderDocumentContentSearch(surface.state(), 'data-action')).not.toMatch(button('Stop'));
  await surface.start('offset');
  expect(search.mock.calls[2]![0]).toMatchObject({ offset: 10 });
  expect(surface.state().matches.map(hit => hit.file_ref)).toEqual([file(3).file_ref]);
  expect(search).toHaveBeenCalledTimes(3);
  surface.dispose();
});

it('stops at the owner\'s word, goes on with one more press, and waits while they are on another page', async () => {
  const more = (n: number) => result({ next_cursor: `after-${n}`, coverage: { ...result().coverage, files_in_scope: 60, indexed: n, pending: 60 - n } });
  let release!: (reply: OwnerDocumentSearchReply) => void;
  const search = vi.fn((_request: OwnerDocumentSearchRequest) => new Promise<OwnerDocumentSearchReply>(resolve => { release = resolve; }));
  const get = vi.fn(async ({ request_id }: { request_id: string }) => ({ request_id, state: 'ready' as const, result: more(15) }));
  const surface = createDocumentContentSearch({ search, result: get }, vi.fn());
  const answered = async (n: number, calls: number) => {
    release(ready(search.mock.calls.at(-1)![0], more(n)));
    await vi.waitFor(() => { expect(surface.state().result?.coverage.indexed).toBe(n); });
    expect(search).toHaveBeenCalledTimes(calls);
  };
  surface.setQuery('renewal'); void surface.start(); await answered(5, 2);
  surface.stop();
  expect(renderDocumentContentSearch(surface.state(), 'data-action')).not.toMatch(button('Stop'));
  await answered(10, 2);
  expect(surface.state().phase).toBe('ready');
  expect(renderDocumentContentSearch(surface.state(), 'data-action')).toMatch(button('Search more files'));
  // One more press goes on to the end, not for one step.
  void surface.start('cursor'); expect(search.mock.calls[2]![0]).toMatchObject({ cursor: 'after-10' });
  surface.setActive(false); await answered(15, 3);
  surface.setActive(true);
  await vi.waitFor(() => { expect(search).toHaveBeenCalledTimes(4); });
  expect(search.mock.calls[3]![0]).toMatchObject({ cursor: 'after-15' });
  surface.dispose();
});

it('shows that the text around a hit is cut where it does not start the file', () => {
  const hits = (excerpt_offset: number) => renderDocumentContentSearch({ query: 'renewal', phase: 'ready', matches: [{ ...file(1), excerpt_offset }] }, 'data-action');
  expect(hits(0)).toContain('>Renewal needs notice.<'); expect(hits(12)).toContain('>… Renewal needs notice.<');
});

it('retires late-query replies and checks a timed-out request without submitting the search again', async () => {
  let release!: (reply: OwnerDocumentSearchReply) => void;
  const search = vi.fn(async (request: OwnerDocumentSearchRequest) => ready(request, result({ query: request.query })));
  search.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  search.mockRejectedValueOnce({ code: 'timeout', message: 'Reply lost' });
  const get = vi.fn(async ({ request_id }: { request_id: string }) => ({ request_id, state: 'ready' as const, result: result({ query: 'notice', matches: [file(2)] }) }));
  const surface = createDocumentContentSearch({ search, result: get }, vi.fn());
  surface.setQuery('renewal'); const first = surface.start();
  surface.setQuery('notice'); release(ready(search.mock.calls[0]![0])); await first;
  expect(surface.state()).toMatchObject({ query: 'notice', phase: 'idle', matches: [] });
  await surface.start(); expect(surface.state().phase).toBe('error');
  const request = search.mock.calls[1]![0]; await surface.retry();
  expect(get).toHaveBeenCalledWith({ request_id: request.request_id }); expect(search).toHaveBeenCalledTimes(2);
  expect(surface.state()).toMatchObject({ phase: 'ready', matches: [file(2)] });
  search.mockRejectedValueOnce({ code: 'invalid_args', message: 'Enter a search word.' });
  await surface.start(); expect(surface.state().request).toBeUndefined();
  await surface.retry(); expect(surface.state().phase).toBe('ready');
  expect(search).toHaveBeenCalledTimes(4); expect(get).toHaveBeenCalledTimes(1);
  surface.dispose();
});

it('clears partial excerpts when a waiting search ends without a usable result', async () => {
  const search = vi.fn(async (request: OwnerDocumentSearchRequest): Promise<OwnerDocumentSearchReply> => ({
    request_id: request.request_id, state: 'held', run_id: 'waiting-reader', result: result({ partial: true }),
  }));
  const get = vi.fn(async ({ request_id }: { request_id: string }): Promise<OwnerDocumentSearchReply> => ({
    request_id, state: 'unavailable', message: 'This search was declined or stopped. Start a new search to try again.',
  }));
  const surface = createDocumentContentSearch({ search, result: get }, vi.fn());
  surface.setQuery('renewal'); await surface.start();
  expect(surface.state()).toMatchObject({ phase: 'held', matches: [file(1)] });
  await surface.check();
  expect(surface.state()).toMatchObject({ phase: 'error', matches: [] });
  expect(surface.state().request).toBeUndefined();
  expect(surface.state().result).toBeUndefined();
  expect(renderDocumentContentSearch(surface.state(), 'data-action')).not.toContain(file(1).excerpt);
  expect(search).toHaveBeenCalledTimes(1);
  surface.dispose();
});
