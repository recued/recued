import { expect, it, vi } from 'vitest';
import { BRIDGE_PAGE_GONE_MESSAGE, readBrowserFailure, type ExecutionSource } from '@recued/contracts';
import { createBoundExecutor, createNamespaceStores, createServerExecutor } from '../server-executor.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import type { DispatchOutcome, DispatchRequest } from '../bridges/dispatcher.js';

const root = 'https://example.org/app/', login = root + 'login';
const source: ExecutionSource = { channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'chat', turn_id: 'turn' };
const ok = (outputs: Record<string, unknown>): Extract<DispatchOutcome, { kind: 'completed' }> => ({ kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
  result: { command_id: 'c', status: 'ok', bridge_version: '0.0.12', duration_ms: 1, idempotency_key_seen: false, outputs } });
const fixture = (bound: boolean) => {
  const manifests = createManifestRegistry('/nonexistent');
  for (const manifest of KERNEL_MANIFESTS) manifests.register(manifest);
  let current = { page: '7:ROOT', url: root }, runs = 0;
  const dispatch = vi.fn(async (request: DispatchRequest) => {
    if (request.action === 'list_tabs') return ok({ tabs: [{ ...current, title: 'App' }], truncated: false });
    if (request.action === 'open_tab') { current = { page: '8:ROOT', url: root }; return ok({ ...current, title: 'App' }); }
    if (request.action === 'click') { current = { page: '7:LOGIN', url: login }; return ok({ ...current, clicked: true, moved: true }); }
    if (request.action === 'wait_for_element') return ok({ ...current, found: false });
    if (request.action === 'fill') return ok({ ...current, filled: true });
    return ok({ ...current, title: 'App', loading: false, truncated: false,
      html: current.url === login ? '<main><h1>Login</h1><input id="email" ref="e2"><button ref="e3">Login</button></main>'
        : '<main><a ref="e1" href="/app/login">Login</a></main>' });
  });
  const dispatcher = { dispatch, cancel: vi.fn(), canResolve: () => true };
  const getDispatcher = () => dispatcher;
  const run = (slug: string, input: Record<string, unknown>, execution_source = source, runtime = getDispatcher) => {
    // handleExecute makes this fresh config/executor for each recipe run.
    const config = { manifests, bridgeDispatcherRef: runtime };
    const executor = bound ? createBoundExecutor(config, createNamespaceStores({}, {}, {})) : createServerExecutor(config);
    return executor(slug, { target: '*://*/*', ...input }, undefined, undefined,
      { run_id: `recipe-${++runs}`, recipe_id: 'browser-test', step_id: 'browser', execution_source });
  };
  return { run, dispatch, dispatcher };
};

it.each([false, true])('retains URL lineage across real executor recreation and failed checks (bound=%s)', async bound => {
  const { run, dispatch } = fixture(bound);
  await run('dom-inspect', { page: '7:ROOT', form: 'outline' });
  const stopped = await run('dom-act', { page: root, steps: [{ do: 'click', selector: 'a' },
    { do: 'wait', selector: '.guessed-login', seconds: 0.1 }] }).catch(error => error);
  expect(readBrowserFailure(stopped)?.details.post_action).toMatchObject({ action_status: 'acknowledged', view_status: 'fresh', current_page: '7:LOGIN' });
  dispatch.mockClear();
  const read = await run('dom-act', { page: root, steps: [{ do: 'read' }] }) as any;
  expect(read.page).toBe('7:LOGIN');
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['inspect']);
  dispatch.mockClear();
  await expect(run('dom-act', { page: root, steps: [{ do: 'type', selector: '#email', value: 'fixture@example.org' },
    { do: 'click', ref: 'e3' }] })).rejects.toMatchObject({ code: 'DOM_SELECTOR_MISSING', details: { executed: false } });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['reread']);
  await run('dom-act', { page: '7:LOGIN', steps: [{ do: 'type', ref: 'e2', value: 'fixture@example.org' }] });
  expect(dispatch.mock.calls.filter(([request]) => request.action === 'fill')).toHaveLength(1);
});

it.each(['caller', 'turn', 'runtime'] as const)('does not inherit URL lineage across a different %s', async boundary => {
  const { run, dispatch, dispatcher } = fixture(true);
  await run('dom-inspect', { page: '7:ROOT', form: 'outline' });
  await run('dom-act', { page: root, steps: [{ do: 'click', selector: 'a' }] });
  dispatch.mockClear();
  await run('dom-act', { page: root, steps: [{ do: 'read' }] },
    boundary === 'caller' ? { ...source, user_id: 'other' } : boundary === 'turn' ? { ...source, turn_id: 'other' } : source,
    boundary === 'runtime' ? () => dispatcher : undefined);
  expect(dispatch.mock.calls.filter(([request]) => request.action === 'open_tab')).toHaveLength(1);
});

it('keeps delivery uncertainty across executor recreation until an explicit read, with no action replay', async () => {
  const { run, dispatch } = fixture(true);
  await run('dom-inspect', { page: '7:ROOT', form: 'outline' });
  dispatch.mockResolvedValueOnce({ ...ok({}), result: { command_id: 'c', status: 'error', bridge_version: '0.0.12', duration_ms: 1,
    idempotency_key_seen: false, error: { code: 'delivery_uncertain', message: 'Missing receipt' } } });
  await expect(run('dom-act', { page: root, steps: [{ do: 'click', selector: 'a' }] })).rejects.toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  dispatch.mockClear();
  await expect(run('dom-act', { page: root, steps: [{ do: 'read' }] })).rejects.toMatchObject({ code: 'DOM_PAGE_NOT_MATCHING' });
  expect(dispatch).not.toHaveBeenCalled();
  await run('dom-inspect', { page: '7:ROOT', form: 'outline' });
  await run('dom-act', { page: root, steps: [{ do: 'read' }] });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['inspect', 'inspect']);
});

it('recovers a proven retired table and keeps a separate receipt for the live table in that tab', async () => {
  const { run, dispatch } = fixture(true);
  const before = { page: 'bridge:bridge:7:SOURCE', url: root, title: 'Results' };
  const after = { page: 'bridge:bridge:7:NEXT', url: login, title: 'Next page' };
  const restored = { ...before, page: 'bridge:bridge:8:RESTORED' };
  const rows = [['Oak']];
  const currentRows = [['Bay']];
  let current = before, open = false, columns = ['Name'];
  dispatch.mockImplementation(async request => {
    if (request.action === 'click') { current = after; return ok({ ...current, clicked: true, moved: true }); }
    if (request.action === 'list_tabs') return ok({ tabs: [current, ...(open ? [restored] : [])], truncated: false });
    if (request.action === 'open_tab') { open = true; return ok(restored); }
    if (request.action === 'read_table') {
      if (request.args.page === restored.page) return ok({ ...restored, columns, rows, truncated: false });
      if (request.args.page === after.page) return ok({ ...after, columns, rows: currentRows, truncated: false });
      return { ...ok({}), result: { ...ok({}).result, status: 'error',
        error: { code: 'selector_not_found', message: BRIDGE_PAGE_GONE_MESSAGE } } };
    }
    const html = current.page === before.page
      ? '<table data-recued-table-layout="1"><tr><th>Name</th></tr><tr><td>Oak</td></tr></table>'
        + '<a ref="e1" href="login">Next</a>'
      : '<p>No further results</p>';
    return ok({ ...current, html, loading: false, settled: true, truncated: false });
  });
  await run('dom-inspect', { page: before.page, form: 'outline' });
  await run('dom-act', { page: before.page, steps: [{ do: 'click', ref: 'e1' }] });
  const bare = { page: before.page, steps: [{ do: 'table' }] };
  dispatch.mockClear();
  await expect(run('dom-act', bare, { ...source, turn_id: 'another-turn' })).rejects.toMatchObject({ code: 'DOM_SELECTOR_NOT_FOUND' });
  await expect(run('dom-act', { ...bare, steps: [{ do: 'table', selector: 'table' }] })).rejects.toMatchObject({ code: 'DOM_SELECTOR_NOT_FOUND' });
  await expect(run('dom-act', { ...bare, steps: [{ do: 'table' }, { do: 'table' }] })).rejects.toMatchObject({ code: 'DOM_SELECTOR_NOT_FOUND' });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table', 'read_table', 'read_table']);
  dispatch.mockClear();
  await expect(run('dom-act', bare)).resolves.toMatchObject({ page: restored.page, url: root, done: 1,
    tabs: [{ page: restored.page, opened: true, reads: [{ table: { rows, data_source_complete: true } }] }] });
  expect(current).toBe(after);
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table', 'list_tabs', 'open_tab', 'read_table']);
  expect(dispatch.mock.calls[2]?.[0].args).toEqual({ url: root });
  dispatch.mockClear();
  await expect(run('dom-act', { steps: [
    { do: 'table', page: after.page, ref: 'e1' }, { do: 'table', page: before.page },
  ] })).resolves.toMatchObject({ done: 2, page: restored.page, tabs: [
    { page: after.page, url: after.url, reads: [{ step: 1, table: { page: after.page, rows: currentRows } }] },
    { page: restored.page, url: restored.url, reads: [{ step: 2, table: { page: restored.page, rows } }] },
  ] });
  expect(current).toBe(after);
  expect(dispatch.mock.calls.map(([request]) => [request.action, request.args.page])).toEqual([
    ['read_table', after.page], ['read_table', before.page], ['list_tabs', undefined], ['read_table', restored.page],
  ]);
  dispatch.mockClear();
  columns = ['Different column'];
  await expect(run('dom-act', bare)).rejects.toMatchObject({ code: 'DOM_PAGE_NOT_MATCHING' });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table', 'list_tabs', 'read_table']);
});

it('recovers two observed table selectors from a retired page in one separate tab', async () => {
  const { run, dispatch } = fixture(true);
  const before = { page: 'bridge:bridge:7:SOURCE', url: root, title: 'Results' };
  const after = { page: 'bridge:bridge:7:NEXT', url: login, title: 'Next page' };
  const reopened = { ...before, page: 'bridge:bridge:8:RESTORED' };
  let current = before;
  let opened = false, changed = false;
  dispatch.mockImplementation(async request => {
    if (request.action === 'click') { current = after; return ok({ ...current, clicked: true, moved: true }); }
    if (request.action === 'list_tabs') return ok({ tabs: [current, ...(opened ? [reopened] : [])], truncated: false });
    if (request.action === 'open_tab') { opened = true; return ok(reopened); }
    if (request.action === 'read_table') {
      if (request.args.page === reopened.page) {
        const total = request.args.selector === '#total';
        return ok({ ...reopened, columns: [total ? changed ? 'Different' : 'Amount' : 'Name'],
          rows: [[total ? '$24' : 'Oak']], truncated: false });
      }
      return { ...ok({}), result: { ...ok({}).result, status: 'error',
        error: { code: 'selector_not_found', message: BRIDGE_PAGE_GONE_MESSAGE } } };
    }
    const html = current.page === before.page
      ? '<table id="name" data-recued-table-layout="1"><tr><th>Name</th></tr><tr><td>Oak</td></tr></table>'
        + '<table id="total" data-recued-table-layout="1"><tr><th>Amount</th></tr><tr><td>$22</td></tr></table>'
        + '<a ref="e1" href="login">Next</a>'
      : '<p>Directory</p>';
    return ok({ ...current, html, loading: false, settled: true, truncated: false });
  });
  await run('dom-inspect', { page: before.page, form: 'outline' });
  await run('dom-act', { page: before.page, steps: [{ do: 'click', ref: 'e1' }] });
  const read = (selector: string) => ({ do: 'table', selector });
  const batch = (steps: unknown[]) => run('dom-act', { page: before.page, steps });
  dispatch.mockClear();
  await expect(batch([read('#name'), read('#unseen')])).rejects.toMatchObject({ code: 'DOM_SELECTOR_NOT_FOUND' });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table']);
  dispatch.mockClear();
  await expect(batch([read('#name'), read('#total')])).resolves.toMatchObject({
    done: 2, tabs: [{ page: reopened.page, reads: [
      { table: { rows: [['Oak']], data_source_complete: true } },
      { table: { rows: [['$24']], data_source_complete: true } },
    ] }],
  });
  expect(current).toBe(after);
  expect(dispatch.mock.calls.map(([request]) => [request.action, request.args.page, request.args.selector])).toEqual([
    ['read_table', before.page, '#name'], ['list_tabs', undefined, undefined], ['open_tab', undefined, undefined],
    ['read_table', reopened.page, '#name'], ['read_table', reopened.page, '#total'],
  ]);
  changed = true;
  dispatch.mockClear();
  await expect(batch([read('#name'), read('#total')])).rejects.toMatchObject({ code: 'DOM_PAGE_NOT_MATCHING' });
  expect(dispatch.mock.calls.map(([request]) => request.action)).toEqual(['read_table', 'list_tabs', 'read_table', 'read_table']);
});
