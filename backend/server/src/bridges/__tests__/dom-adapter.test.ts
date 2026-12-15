/** D-169 P0 - DOM-ingredient bridge runner consumer adapter tests. */

import { describe, expect, it, vi } from 'vitest';
import { BRIDGE_CLICK_OUTPUT_KEYS, BRIDGE_FILL_OUTPUT_KEYS, BRIDGE_PRESS_OUTPUT_KEYS, BRIDGE_TABLE_OUTPUT_KEYS } from '@recued/contracts';
import type {
  BridgeErrorCode,
  BridgeResult,
  IngredientManifest,
} from '@recued/contracts';
import { IngredientError, type ResolvedCall } from '@recued/ingredients';
import { withRunAbortContext } from '../../execution/run-abort-context.js';
import { withPreapprovalIo, type PreapprovalIoContext } from '../../preapproval-io-context.js';

import { createBrowserImageStore, type BrowserImageStore } from '../browser-images.js';
import {
  classifyDomAction,
  classifyEntryAction,
  createBridgeDomAdapter,
  translateDispatchOutcome,
  PRESS_NOT_REVIEWABLE_MESSAGE,
} from '../dom-adapter.js';
import type {
  BridgeDispatcher,
  DispatchOutcome,
  DispatchRequest,
} from '../dispatcher.js';

const SLUG = 'dom.adapter.test';
const TARGET_A = '*://app.example.com/*';
const TARGET_B = '*://second.example.com/*';

const entry = (
  marker: string,
  selector = '#field',
  index = 1,
) => ({ selector, marker, index });

const manifest = (
  overrides: Partial<IngredientManifest> = {},
): IngredientManifest => ({
  slug: SLUG,
  name: 'DOM adapter test',
  description: 'DOM adapter test fixture',
  author: 'recued-core',
  kind: 'dom',
  version: 2,
  category: 'action',
  risk_tier: 'write',
  input: {},
  output: {},
  surface_kind: 'authoring',
  ...overrides,
});

const resolved = (overrides: Partial<ResolvedCall> = {}): ResolvedCall => ({
  slug: SLUG,
  risk_tier: 'write',
  input: {},
  output: {
    [TARGET_A]: 'trigger',
    '#title': 'title',
  },
  stepMeta: {
    run_id: 'run-1',
    recipe_id: 'recipe-1',
    step_id: 'step-1',
  },
  ...overrides,
});

const resultBase = (
  overrides: Pick<BridgeResult, 'status'> & Partial<Omit<BridgeResult, 'status'>>,
): BridgeResult => ({
  command_id: 'cmd-1',
  duration_ms: 7,
  bridge_version: 'bridge-test',
  idempotency_key_seen: false,
  ...overrides,
});

const okResult = (outputs?: Record<string, unknown>): BridgeResult =>
  resultBase({
    status: 'ok',
    ...(outputs !== undefined ? { outputs } : {}),
  });

const errorResult = (
  code: BridgeErrorCode,
  message: string = code,
): BridgeResult =>
  resultBase({
    status: 'error',
    error: { code, message },
  });

const completed = (result: BridgeResult): DispatchOutcome => ({
  kind: 'completed',
  result,
  bridge_client_token_id: 'bridge-token-1',
  attempts: 1,
});

const captureIngredientError = async (
  run: () => unknown | Promise<unknown>,
): Promise<IngredientError> => {
  let err: unknown;
  try {
    await run();
  } catch (caught) {
    err = caught;
  }
  expect(err).toBeInstanceOf(IngredientError);
  return err as IngredientError;
};

const expectIngredientCode = async (
  run: () => unknown | Promise<unknown>,
  code: string,
): Promise<IngredientError> => {
  const err = await captureIngredientError(run);
  expect(err.code).toBe(code);
  return err;
};

const setupAdapter = (options: {
  manifest?: IngredientManifest | null;
  dispatch?: BridgeDispatcher['dispatch'];
  getDispatcher?: () => BridgeDispatcher | undefined;
  defaultTimeoutMs?: number;
  images?: BrowserImageStore;
} = {}) => {
  const activeManifest = options.manifest === undefined
    ? manifest()
    : options.manifest;
  const dispatch = vi.fn<BridgeDispatcher['dispatch']>(
    options.dispatch ?? (async () => completed(okResult({}))),
  );
  const dispatcher: BridgeDispatcher = {
    dispatch,
    cancel: vi.fn(async () => ({ ok: true })),
    canResolve: vi.fn(() => false),
  };
  const manifests = {
    get: vi.fn((slug: string) =>
      activeManifest && slug === activeManifest.slug ? activeManifest : null,
    ),
  };
  const adapter = createBridgeDomAdapter({
    manifests,
    getDispatcher: options.getDispatcher ?? (() => dispatcher),
    ...(options.defaultTimeoutMs !== undefined
      ? { defaultTimeoutMs: options.defaultTimeoutMs }
      : {}),
    ...(options.images !== undefined ? { images: options.images } : {}),
  });
  return { adapter, dispatch, dispatcher, manifests };
};

const requestAt = (
  dispatch: ReturnType<typeof vi.fn>,
  index: number,
): DispatchRequest => dispatch.mock.calls[index]?.[0] as DispatchRequest;

const requests = (
  dispatch: ReturnType<typeof vi.fn>,
): DispatchRequest[] =>
  dispatch.mock.calls.map(([request]) => request as DispatchRequest);

describe('D-169 P0 - DOM action classification', () => {
  it('classifies a read marker as read_dom', () => {
    expect(classifyEntryAction(entry('company_name'))).toBe('read_dom');
  });

  it('classifies a dom.* marker as fill', () => {
    expect(classifyEntryAction(entry('dom.subject'))).toBe('fill');
  });

  it('classifies click as click', () => {
    expect(classifyEntryAction(entry('click'))).toBe('click');
  });

  it('classifies enter as click', () => {
    expect(classifyEntryAction(entry('enter'))).toBe('click');
  });

  it('gives fill precedence for a mixed read and write DOM step', () => {
    expect(classifyDomAction({
      [TARGET_A]: 'trigger',
      '#read': 'headline',
      '#write': 'dom.headline',
    })).toBe('fill');
  });

  it('keeps a reads-only DOM step as read_dom', () => {
    expect(classifyDomAction({
      [TARGET_A]: 'trigger',
      '#read': 'headline',
      '#other': 'owner',
    })).toBe('read_dom');
  });
});

describe('D-169 P0 - translateDispatchOutcome', () => {
  it.each(['error', 'ok'] as const)('preserves delivery uncertainty even with an %s result status', async status => {
    await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status,
      outputs: { text: 'must not be used' }, error: { code: 'delivery_uncertain', message: 'Check the page before retrying.' } })),
    SLUG, entry('click', '#save')), 'ACTION_DELIVERY_UNCERTAIN');
  });

  it('preserves explicit scroll uncertainty even though scrolling is classified as a read', async () => {
    await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status: 'error',
      outputs: { screen: 2 }, error: { code: 'delivery_uncertain', message: 'Check the page before retrying.' } })),
    'dom-scroll', { ...entry('screen'), action: 'scroll' }), 'ACTION_DELIVERY_UNCERTAIN');
  });

  it.each(['error', 'ok'] as const)('treats a worker lifecycle interruption as uncertain despite an %s write status', async status => {
    await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status,
      error: { code: 'mv3_lifecycle_killed', message: 'The worker stopped before completion was confirmed.' } })),
    SLUG, entry('dom.value', '#save')), 'ACTION_DELIVERY_UNCERTAIN');
  });

  it('returns bridge outputs for a completed ok result', () => {
    expect(translateDispatchOutcome(
      completed(okResult({ text: 'Hello' })),
      SLUG,
      entry('title'),
    )).toEqual({ text: 'Hello' });
  });

  it('returns an empty object for a completed ok result with no outputs', () => {
    expect(translateDispatchOutcome(
      completed(okResult()),
      SLUG,
      entry('title'),
    )).toEqual({});
  });

  it.each([
    ['selector_not_found', 'DOM_SELECTOR_NOT_FOUND'],
    ['tab_navigation_blocked', 'DOM_CROSS_ORIGIN'],
    ['capacity_gap_logged_in', 'ROLE_RESTRICTION'],
    ['authority_invalid', 'INGREDIENT_SCOPE_INSUFFICIENT'],
    ['mv3_lifecycle_killed', 'INGREDIENT_ADAPTER_ALL_FAILED'],
    ['value_not_applied', 'DOM_WRITE_FAILED'],
    ['field_protected', 'NOT_AUTHORIZED'],
  ] as const)('maps bridge error code %s to %s', async (bridgeCode, recipeCode) => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        completed(errorResult(bridgeCode, `message for ${bridgeCode}`)),
        SLUG,
        entry('title', '#title'),
      ),
      recipeCode,
    );
    expect(err.message).toBe(`message for ${bridgeCode}`);
    expect(err.details).toMatchObject({
      bridge_error_code: bridgeCode,
      selector: '#title',
    });
  });

  it('reports a cancelled click as an uncertain effect', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        completed(resultBase({ status: 'cancelled' })),
        SLUG,
        entry('click', '#save'),
      ),
      'ACTION_DELIVERY_UNCERTAIN',
    );
    expect(err.details).toMatchObject({ status: 'cancelled', selector: '#save' });
  });

  // The bridge read the field back, so this is a known failure: retryable, not
  // the uncertain effect a lost acknowledgement is.
  it('reports a fill the page did not take as DOM_WRITE_FAILED, never uncertain', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        completed(errorResult('value_not_applied', 'The editor did not take the text.')),
        SLUG,
        entry('dom.body', '#composer'),
      ),
      'DOM_WRITE_FAILED',
    );
    expect(err.message).toBe('The editor did not take the text.');
    expect(err.details).toMatchObject({ bridge_error_code: 'value_not_applied', selector: '#composer' });
  });

  it('keeps a cancelled read as ROLE_RESTRICTION', async () => {
    await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status: 'cancelled' })),
      SLUG, entry('title', '#title')), 'ROLE_RESTRICTION');
  });

  it('maps bridge rejected status to INGREDIENT_SCOPE_INSUFFICIENT', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        completed(resultBase({ status: 'rejected' })),
        SLUG,
        entry('click', '#save'),
      ),
      'INGREDIENT_SCOPE_INSUFFICIENT',
    );
    expect(err.details).toMatchObject({ selector: '#save' });
  });

  it('maps bridge-side timeout status to INGREDIENT_ADAPTER_ALL_FAILED', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        completed(resultBase({ status: 'timeout' })),
        SLUG,
        entry('title', '#slow'),
      ),
      'INGREDIENT_ADAPTER_ALL_FAILED',
    );
    expect(err.message).toContain('timed out');
    expect(err.details).toMatchObject({ selector: '#slow' });
  });

  it('maps dispatcher timeout outcome to INGREDIENT_ADAPTER_ALL_FAILED', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        { kind: 'timeout', command_id: 'cmd-timeout', attempts: 2 },
        SLUG,
        entry('title', '#slow'),
      ),
      'INGREDIENT_ADAPTER_ALL_FAILED',
    );
    expect(err.message).toContain('timed out');
    expect(err.details).toMatchObject({
      command_id: 'cmd-timeout',
      attempts: 2,
      selector: '#slow',
    });
  });

  it.each(['dom.value', 'click'])('reports an uncertain %s effect when the bridge times out', async marker => {
    await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status: 'timeout' })),
      SLUG, entry(marker, '#save')), 'ACTION_DELIVERY_UNCERTAIN');
  });

  it.each(['dom.value', 'click'])('reports an uncertain %s effect when the worker never replies', async marker => {
    await expectIngredientCode(() => translateDispatchOutcome({ kind: 'timeout', command_id: 'lost', attempts: 1 },
      SLUG, entry(marker, '#save')), 'ACTION_DELIVERY_UNCERTAIN');
  });

  it('maps dispatcher capacity_gap outcome to ROLE_RESTRICTION', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        {
          kind: 'capacity_gap',
          capacity_gap: { kind: 'bridge_online' },
          reason: 'bridge_online',
          attempts: 0,
        },
        SLUG,
        entry('title', '#title'),
      ),
      'ROLE_RESTRICTION',
    );
    expect(err.details).toMatchObject({
      reason: 'bridge_online',
      capacity_gap: { kind: 'bridge_online' },
    });
  });

  // D-335 slice G — what a step no Bridge could take says, in words an AI can
  // pass on: no Bridge, or a Bridge not allowed on the site, and how to allow it.
  it.each([
    ['*://*/*', 'The Browser Bridge is not allowed on every site.'],
    ['*://mail.google.com/*', 'No connected Browser Bridge is allowed on mail.google.com.'],
  ])('a Bridge not allowed on %s says so, and how the owner allows it', async (permission, head) => {
    const err = await expectIngredientCode(() => translateDispatchOutcome({ kind: 'capacity_gap',
      capacity_gap: { kind: 'permission_missing', permission }, reason: 'site_not_granted', attempts: 0 },
    SLUG, entry('title', '#title')), 'ROLE_RESTRICTION');
    expect(err.message).toBe(`${head} To allow it, open the Browser Bridge's side panel in Chrome and choose “Allow every site”.`);
  });

  it('no Bridge connected says so, never the internal reason', async () => {
    const err = await expectIngredientCode(() => translateDispatchOutcome({ kind: 'capacity_gap',
      capacity_gap: { kind: 'bridge_online' }, reason: 'bridge_online', attempts: 0 },
    SLUG, entry('title', '#title')), 'ROLE_RESTRICTION');
    expect(err.message).toBe('No Browser Bridge is connected to this server: open Chrome with the Recued Browser Bridge paired to it.');
  });

  it('a step the Bridge refused for its grant says the Bridge is not allowed on the site', async () => {
    const err = await expectIngredientCode(() => translateDispatchOutcome(completed(resultBase({ status: 'rejected' })),
      SLUG, entry('click', '#save')), 'INGREDIENT_SCOPE_INSUFFICIENT');
    expect(err.message).toBe('The Browser Bridge refused this step: it is not allowed on this site. '
      + 'To allow it, open the Browser Bridge\'s side panel in Chrome and choose “Allow every site”.');
  });

  it('maps aggregate capacity gaps to ROLE_RESTRICTION with bridge details', async () => {
    const err = await expectIngredientCode(
      () => translateDispatchOutcome(
        {
          kind: 'aggregate_capacity_gap',
          aggregate: {
            kind: 'aggregate_capacity_gap',
            bridges: [
              {
                bridge_id: 'bridge-a',
                bridge_label: 'Laptop A',
                gap_reason: { kind: 'logged_in', site: TARGET_A },
              },
              {
                bridge_id: 'bridge-b',
                bridge_label: 'Laptop B',
                gap_reason: { kind: 'tab_unavailable', url_pattern: TARGET_A },
              },
            ],
          },
          attempts: 2,
        },
        SLUG,
        entry('title', '#title'),
      ),
      'ROLE_RESTRICTION',
    );
    expect(err.details).toMatchObject({
      bridges: [
        {
          bridge_id: 'bridge-a',
          bridge_label: 'Laptop A',
          gap_reason: { kind: 'logged_in', site: TARGET_A },
        },
        {
          bridge_id: 'bridge-b',
          bridge_label: 'Laptop B',
          gap_reason: { kind: 'tab_unavailable', url_pattern: TARGET_A },
        },
      ],
    });
    // Neither Bridge said anything, so the old line stands.
    expect(err.message).toBe(`DOM ingredient '${SLUG}' cannot run — every paired bridge reported a capacity gap (selector '#title')`);
  });

  // D-335 slice H — the Bridge words a gap for the AI to pass on, and the
  // aggregate used to drop it, so "turn on Allow screenshots" never reached
  // the AI.
  describe('what the Bridges said reaches the AI', () => {
    const OFF = 'Screenshots are off: turn on “Allow screenshots” in the Browser Bridge\'s side panel in Chrome.';
    const MINIMIZED = 'Chrome\'s window with this page is minimized, so it cannot be pictured: restore the window and try again.';
    const gap = (bridges: Array<{ id: string; label?: string; message?: string }>) => translateDispatchOutcome({
      kind: 'aggregate_capacity_gap',
      aggregate: { kind: 'aggregate_capacity_gap', bridges: bridges.map(bridge => ({
        bridge_id: bridge.id, bridge_label: bridge.label ?? bridge.id,
        gap_reason: { kind: 'permission_missing', permission: TARGET_A },
        ...(bridge.message === undefined ? {} : { message: bridge.message }),
      })) },
      attempts: bridges.length,
    }, SLUG, entry('screenshot', 'the page'));

    it('one Bridge\'s words, as it said them', async () => {
      const err = await expectIngredientCode(() => gap([{ id: 'token-a', label: 'Laptop', message: OFF }]), 'ROLE_RESTRICTION');
      expect(err.message).toBe(OFF);
    });

    it('Bridges that say the same thing say it once', async () => {
      const err = await expectIngredientCode(() => gap([{ id: 'token-a', label: 'Laptop', message: OFF },
        { id: 'token-b', label: 'Desktop', message: OFF }]), 'ROLE_RESTRICTION');
      expect(err.message).toBe(OFF);
    });

    it('Bridges that differ are named, and one with no label is not named by its token id', async () => {
      const err = await expectIngredientCode(() => gap([{ id: 'token-a', label: 'Laptop', message: OFF },
        { id: 'token-b', message: MINIMIZED }, { id: 'token-c', label: 'Desktop', message: 'bridge: no open tab matches the page' },
        { id: 'token-d', label: 'Old one' }]), 'ROLE_RESTRICTION');
      expect(err.message).toBe(`Browser Bridge “Laptop”: ${OFF} A Browser Bridge: ${MINIMIZED} `
        + 'Browser Bridge “Desktop”: bridge: no open tab matches the page. Browser Bridge “Old one”: it could not take this step.');
      expect(err.message).not.toContain('token-');
    });
  });
});

describe('D-169 P0 - bridge DOM adapter dispatch', () => {
  it('throws ROLE_RESTRICTION when getDispatcher returns undefined', async () => {
    const { adapter, dispatch } = setupAdapter({
      getDispatcher: () => undefined,
    });

    await expectIngredientCode(
      () => adapter(resolved()),
      'ROLE_RESTRICTION',
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('throws INGREDIENT_NOT_FOUND when the manifest source misses the slug', async () => {
    const { adapter, dispatch, manifests } = setupAdapter({ manifest: null });

    await expectIngredientCode(
      () => adapter(resolved()),
      'INGREDIENT_NOT_FOUND',
    );
    expect(manifests.get).toHaveBeenCalledWith(SLUG);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('throws DOM_PAGE_NOT_MATCHING when the resolved output has no trigger entries', async () => {
    const { adapter, dispatch } = setupAdapter();

    await expectIngredientCode(
      () => adapter(resolved({ output: { '#title': 'title' } })),
      'DOM_PAGE_NOT_MATCHING',
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('returns empty output for a trigger-only declaration without dispatching', async () => {
    const { adapter, dispatch } = setupAdapter();

    await expect(adapter(resolved({ output: { [TARGET_A]: 'trigger' } })))
      .resolves.toEqual({});
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('dispatches one read_dom command and keys output by field name', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'Acme' })),
    });

    await expect(adapter(resolved({
      output: {
        [TARGET_A]: 'trigger',
        '#company': 'company',
      },
    }))).resolves.toEqual({ company: 'Acme' });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(requestAt(dispatch, 0)).toMatchObject({
      recipe_run_id: 'run-1',
      step_id: 'step-1',
      action: 'read_dom',
      args: { selector: '#company' },
      expects_output_keys: ['text'],
    });
  });

  it('dispatches multiple reads sequentially', async () => {
    const { adapter, dispatch } = setupAdapter();
    dispatch
      .mockResolvedValueOnce(completed(okResult({ text: 'Acme' })))
      .mockResolvedValueOnce(completed(okResult({ text: 'Ada' })));

    await expect(adapter(resolved({
      output: {
        [TARGET_A]: 'trigger',
        '#company': 'company',
        '#owner': 'owner',
      },
    }))).resolves.toEqual({ company: 'Acme', owner: 'Ada' });

    expect(requests(dispatch).map((request) => request.args.selector))
      .toEqual(['#company', '#owner']);
    expect(requests(dispatch).map((request) => request.action))
      .toEqual(['read_dom', 'read_dom']);
  });

  it('dispatches one fill command with value from input', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ filled: true })),
    });

    await expect(adapter(resolved({
      input: { subject: 12345 },
      output: {
        [TARGET_A]: 'trigger',
        '#subject': 'dom.subject',
      },
    }))).resolves.toEqual({
      written: 1,
      fields: ['subject'],
      failed: [],
    });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(requestAt(dispatch, 0)).toMatchObject({
      action: 'fill',
      args: { selector: '#subject', value: '12345' },
      expects_output_keys: [...BRIDGE_FILL_OUTPUT_KEYS],
    });
  });

  it('throws DOM_WRITE_FAILED before dispatch when fill input is missing', async () => {
    const { adapter, dispatch } = setupAdapter();

    const err = await expectIngredientCode(
      () => adapter(resolved({
        input: {},
        output: {
          [TARGET_A]: 'trigger',
          '#subject': 'dom.subject',
        },
      })),
      'DOM_WRITE_FAILED',
    );
    expect(err.details).toMatchObject({ field: 'subject', selector: '#subject' });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('dispatches one click command', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ clicked: true })),
    });

    await expect(adapter(resolved({
      output: {
        [TARGET_A]: 'trigger',
        '#send': 'click',
      },
    }))).resolves.toEqual({ clicked: 1 });

    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(requestAt(dispatch, 0)).toMatchObject({
      action: 'click',
      args: { selector: '#send' },
      expects_output_keys: BRIDGE_CLICK_OUTPUT_KEYS,
    });
  });

  it('dispatches mixed read, write, and click entries and assembles mixed output', async () => {
    const { adapter, dispatch } = setupAdapter();
    dispatch
      .mockResolvedValueOnce(completed(okResult({ text: 'Draft' })))
      .mockResolvedValueOnce(completed(okResult({ filled: true })))
      .mockResolvedValueOnce(completed(okResult({ clicked: true })));

    await expect(adapter(resolved({
      input: { subject: 'Hello' },
      output: {
        [TARGET_A]: 'trigger',
        '#title': 'title',
        '#subject': 'dom.subject',
        '#send': 'click',
      },
    }))).resolves.toEqual({
      reads: { title: 'Draft' },
      writes: {
        written: 1,
        fields: ['subject'],
        failed: [],
      },
      clicked: 1,
    });

    expect(requests(dispatch).map((request) => request.action))
      .toEqual(['read_dom', 'fill', 'click']);
    expect(requests(dispatch).map((request) => request.args))
      .toEqual([
        { selector: '#title' },
        { selector: '#subject', value: 'Hello' },
        { selector: '#send' },
      ]);
  });
});

// D-335 slice A — `core.dom.inspect` is one `inspect` command built from its
// args, and the Bridge's answer is the step's output.
describe('D-335 - core.dom.inspect', () => {
  const INSPECT = 'dom-inspect';
  const inspectManifest = manifest({ slug: INSPECT, risk_tier: 'read', surface_kind: 'reading' });
  const call = (input: Record<string, unknown>) => resolved({ slug: INSPECT, risk_tier: 'read', input, output: {} });
  const answer = { page: '7:ABC123', url: 'https://app.example.com/deals', title: 'Deals', html: '<body></body>',
    truncated: false };

  it('sends one inspect for the target with only the args given, and answers what the Bridge read', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: inspectManifest,
      dispatch: async () => completed(okResult(answer)) });
    await expect(adapter(call({ target: TARGET_A, page: '7:ABC123', ref: 'e3', selector: null })))
      .resolves.toEqual({ ...answer, interaction_targets: { source: 'captured_dom', scope: 'region', source_complete: true,
        items_complete: true, captured_editable_fields: 0, captured_clickable_controls: 0, items: [] } });
    expect(requests(dispatch)).toEqual([expect.objectContaining({
      // D-335 slice P — and how much to read: HTML goes to a model as it is, so 40,000 as before.
      action: 'inspect', args: { page: '7:ABC123', ref: 'e3', max_chars: 40_000, max_value_chars: 2_000 },
      expects_output_keys: ['page', 'url', 'title', 'html', 'truncated', 'selector_matches', 'selected_index', 'document_response_status'],
      ingredient: expect.objectContaining({ slug: INSPECT, domain_allowlist: [TARGET_A] }),
    })]);
  });

  it.each([
    [{ target: TARGET_A, ref: 'e3' }, 'a ref needs the page it came from'],
    [{ target: TARGET_A, page: '7:ABC123', ref: 'e3', selector: '#x' }, 'give a ref or a selector, not both'],
    [{ page: '7:ABC123' }, "requires a non-empty 'target' arg"],
  ])('refuses %j before any Bridge is asked', async (input, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: inspectManifest });
    const err = await expectIngredientCode(() => adapter(call(input)), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  // A read changes nothing on the page, so a lost answer is a failed read.
  it('reports a timed-out inspect as a failed read, never as an uncertain effect', async () => {
    const { adapter } = setupAdapter({ manifest: inspectManifest,
      dispatch: async () => ({ kind: 'timeout', command_id: 'cmd-1', attempts: 1 }) });
    await expectIngredientCode(() => adapter(call({ target: TARGET_A })), 'INGREDIENT_ADAPTER_ALL_FAILED');
  });

  it('tells the owner to update a Bridge that cannot inspect', async () => {
    const { adapter } = setupAdapter({ manifest: inspectManifest, dispatch: async () => ({ kind: 'capacity_gap',
      capacity_gap: { kind: 'bridge_online' }, reason: 'bridge_update_required', attempts: 0 }) });
    const err = await expectIngredientCode(() => adapter(call({ target: TARGET_A })), 'ROLE_RESTRICTION');
    expect(err.message).toBe("Update the Browser Bridge: the connected one cannot run 'inspect'.");
  });

  // Only an op sets an entry's action: a recipe's own DOM field named
  // `inspect` is still read as text.
  it('keeps a manifest field called inspect a read', () => {
    expect(classifyEntryAction(entry('inspect'))).toBe('read_dom');
  });
});

// D-335 slice B — `core.dom.click`, and `core.dom.write` by page handle and ref.
describe('D-335 - core.dom.click and core.dom.write by ref', () => {
  const op = (slug: string, risk: 'write') => ({
    manifest: manifest({ slug, risk_tier: risk, surface_kind: 'authoring' }),
    call: (input: Record<string, unknown>) => resolved({ slug, risk_tier: risk, input, output: {} }),
  });
  const click = op('dom-click', 'write');
  const write = op('dom-write', 'write');

  it('sends one click bound to the page, naming the ref', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest,
      dispatch: async () => completed(okResult({ clicked: true })) });
    await expect(adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3' }))).resolves.toEqual({ clicked: 1,
      page_observation: { state: 'unavailable', requested_page: '7:ABC123', reason: 'missing_html' } });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'click', args: { page: '7:ABC123', ref: 'e3' },
      expects_output_keys: BRIDGE_CLICK_OUTPUT_KEYS })]);
  });

  it('slice J — a CAPTCHA the page shows after a click or typing is in the step\'s output; whether it moved is not', async () => {
    const landed = { page: '7:DEF456', url: 'https://mail.example.com/login', title: 'Sign in' };
    const clicked = setupAdapter({ manifest: click.manifest,
      dispatch: async () => completed(okResult({ clicked: true, moved: true, ...landed, challenge: 'reCAPTCHA' })) });
    await expect(clicked.adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3' })))
      .resolves.toEqual({ clicked: 1, ...landed, challenge: 'reCAPTCHA',
        page_observation: { state: 'unavailable', requested_page: landed.page, reason: 'missing_html' } });
    const typed = setupAdapter({ manifest: write.manifest,
      dispatch: async () => completed(okResult({ filled: true, challenge: 'hCaptcha' })) });
    await expect(typed.adapter(write.call({ target: TARGET_A, page: '7:ABC123', ref: 'e5', value: 'Grace' })))
      .resolves.toMatchObject({ written: 1, challenge: 'hCaptcha' });
  });

  it('2026-11-04 — a click that answers the page its tab then shows puts it in the step\'s output', async () => {
    const landed = { page: '7:DEF456', url: 'https://mail.example.com/results', title: 'Results' };
    const { adapter } = setupAdapter({ manifest: click.manifest,
      dispatch: async () => completed(okResult({ clicked: true, ...landed })) });
    await expect(adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3' })))
      .resolves.toEqual({ clicked: 1, ...landed,
        page_observation: { state: 'unavailable', requested_page: landed.page, reason: 'missing_html' } });
  });

  // D-335 slice U — with a key, the click op presses it in the element instead: the Bridge's `press`.
  it('slice U — a key is pressed instead of a click, and answers the key with the page its tab then shows', async () => {
    const landed = { page: '7:DEF456', url: 'https://mail.example.com/results', title: 'Results' };
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest,
      dispatch: async () => completed(okResult({ pressed: 'Enter', sent: true, moved: true, ...landed })) });
    await expect(adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3', key: 'enter' })))
      .resolves.toEqual({ pressed: 'Enter', sent: true, moved: true, ...landed,
        page_observation: { state: 'unavailable', requested_page: landed.page, reason: 'missing_html' } });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'press', args: { page: '7:ABC123', ref: 'e3', key: 'Enter' },
      expects_output_keys: BRIDGE_PRESS_OUTPUT_KEYS })]);
  });

  it('slice U — a key by selector, as Press a key on a web page passes body for a shortcut of the whole page', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest,
      dispatch: async () => completed(okResult({ pressed: 'Control+k', page: '7:ABC123', url: 'https://mail.example.com/', title: 'Inbox' })) });
    // The recipe passes what the model left empty as empty text.
    await adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: '', selector: 'body', key: 'ctrl+k' }));
    expect(requests(dispatch)[0]).toMatchObject({ action: 'press', args: { page: '7:ABC123', selector: 'body', key: 'Control+k' } });
  });

  it.each([
    [{ target: TARGET_A, page: '7:ABC123', ref: 'e3', key: 'Hyper+a' }, "'key' is a key to press"],
    [{ target: TARGET_A, selector: '#q', key: 'Enter' }, 'presses a key only on a page named by its handle'],
    [{ target: TARGET_A, page: '7:ABC123', ref: '', selector: '' }, "needs the element: a 'selector', or a 'ref' with its 'page'"],
  ])('refuses unsupported keys, unbound presses and clicks without a target before asking the Bridge (%#)', async (input, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest });
    const err = await expectIngredientCode(() => adapter(click.call(input)), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('slice U — a Bridge before 0.0.8, which does not run press, says to update it, and clicks nothing', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest, dispatch: async () => ({ kind: 'capacity_gap',
      capacity_gap: { kind: 'bridge_online' }, reason: 'bridge_update_required', attempts: 0 }) });
    const err = await expectIngredientCode(() => adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3', key: 'Escape' })),
      'ROLE_RESTRICTION');
    expect(err.message).toBe("Update the Browser Bridge: the connected one cannot run 'press'.");
    expect(requests(dispatch).map(request => request.action)).toEqual(['press']);
  });

  it('slice U — a run reviewed before it starts presses no key', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: click.manifest });
    const reviewed = { prepareDomCommand: async () => ({}) } as unknown as PreapprovalIoContext;
    const err = await expectIngredientCode(() => withPreapprovalIo(reviewed,
      () => adapter(click.call({ target: TARGET_A, page: '7:ABC123', ref: 'e3', key: 'Enter' }))), 'ROLE_RESTRICTION');
    expect(err.message).toBe(PRESS_NOT_REVIEWABLE_MESSAGE);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('types by ref, and presses the submit on the same page', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: write.manifest,
      dispatch: async request => completed(okResult(request.action === 'fill' ? { filled: true } : { clicked: true })) });
    await adapter(write.call({ target: TARGET_A, page: '7:ABC123', ref: 'e5', value: 'Grace', submit_selector: '#send' }));
    expect(requests(dispatch).map(request => [request.action, request.args])).toEqual([
      ['fill', { page: '7:ABC123', ref: 'e5', value: 'Grace' }],
      ['click', { page: '7:ABC123', selector: '#send' }],
    ]);
  });

  // An unbound write is what every Bridge has always run.
  it('keeps a selector-only write the shape it always had', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: write.manifest,
      dispatch: async () => completed(okResult({ filled: true })) });
    await adapter(write.call({ target: TARGET_A, selector: '#name', value: 'Grace' }));
    expect(requests(dispatch)[0]!.args).toEqual({ selector: '#name', value: 'Grace' });
  });

  it.each([
    [click, { target: TARGET_A, ref: 'e3' }, 'a ref needs the page it came from'],
    [click, { target: TARGET_A, page: '7:ABC123' }, "needs the element: a 'selector', or a 'ref' with its 'page'"],
    [write, { target: TARGET_A, page: '7:ABC123', ref: 'e5', selector: '#name', value: 'x' }, 'give a ref or a selector, not both'],
  ])('refuses %#: %j before any Bridge is asked', async (subject, input, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: subject.manifest });
    const err = await expectIngredientCode(() => adapter(subject.call(input)), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

// D-335 slice C — `core.dom.tabs` and `core.dom.open`, one command each.
describe('D-335 - core.dom.tabs and core.dom.open', () => {
  const tabs = { manifest: manifest({ slug: 'dom-tabs', risk_tier: 'read', surface_kind: 'reading' }),
    call: (input: Record<string, unknown>) => resolved({ slug: 'dom-tabs', risk_tier: 'read', input, output: {} }) };
  const open = { manifest: manifest({ slug: 'dom-open', risk_tier: 'write', surface_kind: 'reading' }),
    call: (input: Record<string, unknown>) => resolved({ slug: 'dom-open', risk_tier: 'write', input, output: {} }) };
  const listed = { tabs: [{ page: '7:ABC123', url: 'https://app.example.com/deals', title: 'Deals' }], truncated: false };

  it('lists the tabs on the target in one command, and answers the list', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: tabs.manifest, dispatch: async () => completed(okResult(listed)) });
    await expect(adapter(tabs.call({ target: TARGET_A }))).resolves.toEqual(listed);
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'list_tabs', args: {},
      expects_output_keys: ['tabs', 'truncated'], ingredient: expect.objectContaining({ domain_allowlist: [TARGET_A] }) })]);
  });

  it('opens one address on the target, and answers its page', async () => {
    const page = { page: '8:DEF456', url: 'https://app.example.com/deals/1', title: 'Deal 1' };
    const { adapter, dispatch } = setupAdapter({ manifest: open.manifest, dispatch: async () => completed(okResult(page)) });
    await expect(adapter(open.call({ target: TARGET_A, address: 'https://app.example.com/deals/1' }))).resolves.toEqual(page);
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'open_tab',
      args: { url: 'https://app.example.com/deals/1' }, expects_output_keys: ['page', 'url', 'title'] })]);
  });

  it.each([
    ['javascript:alert(1)', 'only an http or https address'],
    ['https://user:pw@app.example.com/', 'only an http or https address'],
    ['https://elsewhere.example.com/', 'is not on *://app.example.com/*'],
    ['not an address', 'is not a web address'],
  ])('refuses to open %s before any Bridge is asked', async (address, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: open.manifest });
    const err = await expectIngredientCode(() => adapter(open.call({ target: TARGET_A, address })), 'DOM_PAGE_NOT_MATCHING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  // Opening asked for the address: a lost answer may mean an open tab.
  it('reports a timed-out open as uncertain, and a timed-out list as a failed read', async () => {
    const timedOut = async () => ({ kind: 'timeout' as const, command_id: 'cmd-1', attempts: 1 });
    await expectIngredientCode(() => setupAdapter({ manifest: open.manifest, dispatch: timedOut }).adapter(
      open.call({ target: TARGET_A, address: 'https://app.example.com/' })), 'ACTION_DELIVERY_UNCERTAIN');
    await expectIngredientCode(() => setupAdapter({ manifest: tabs.manifest, dispatch: timedOut }).adapter(
      tabs.call({ target: TARGET_A })), 'INGREDIENT_ADAPTER_ALL_FAILED');
  });
});

// D-335 slice H — waiting, a table and a picture, each one command on a page
// handle, each a read: a lost answer is a failed read, never an uncertain effect.
describe('D-335 slice H - core.dom.wait, core.dom.table and core.dom.screenshot', () => {
  const op = (slug: string) => ({ manifest: manifest({ slug, risk_tier: 'read', surface_kind: 'reading' }),
    call: (input: Record<string, unknown>) => resolved({ slug, risk_tier: 'read', input, output: {} }) });
  const wait = op('dom-wait');
  const table = op('dom-table');
  const shot = op('dom-screenshot');
  const PAGE = '7:ABC123';

  it('a wait sends what to wait for and for how long, with a command budget that outlasts it', async () => {
    const answer = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', found: true, waited_ms: 640 };
    const { adapter, dispatch } = setupAdapter({ manifest: wait.manifest, dispatch: async () => completed(okResult(answer)) });
    await expect(adapter(wait.call({ target: TARGET_A, page: PAGE, selector: '#saved', until: '', text: 'Saved',
      timeout_seconds: 12 }))).resolves.toEqual({ ...answer,
        page_observation: { state: 'unavailable', requested_page: PAGE, reason: 'missing_html' } });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'wait_for_element',
      args: { page: PAGE, selector: '#saved', until: 'shown', text: 'Saved', timeout_ms: 12_000 },
      expects_output_keys: ['page', 'url', 'title', 'found', 'waited_ms', 'failed', 'problem', 'match_counts'], timeout_ms: 22_000 })]);
  });

  it('a wait is at most 30 seconds, and ten by default; its budget stays within the most a command may take', async () => {
    const { adapter, dispatch } = setupAdapter({ manifest: wait.manifest,
      dispatch: async () => completed(okResult({ page: PAGE, url: 'u', title: 't', found: false, waited_ms: 1 })) });
    await adapter(wait.call({ target: TARGET_A, page: PAGE, selector: '#x', timeout_seconds: 600 }));
    await adapter(wait.call({ target: TARGET_A, page: PAGE, selector: '#x', until: 'gone', timeout_seconds: '' }));
    expect(requests(dispatch).map(r => [r.args.timeout_ms, r.args.until, r.timeout_ms]))
      .toEqual([[30_000, 'shown', 40_000], [10_000, 'gone', 20_000]]);
  });

  it.each([
    [{ target: TARGET_A, selector: '#x' }, "requires a non-empty 'page' arg"],
    [{ target: TARGET_A, page: PAGE }, "requires a non-empty 'selector' arg"],
    [{ target: TARGET_A, page: PAGE, selector: '#x', until: 'soon' }, "'until' is shown or gone"],
    [{ target: TARGET_A, page: PAGE, selector: '#x', timeout_seconds: 'later' }, "'timeout_seconds' is a number of seconds"],
  ])('refuses the wait %j before any Bridge is asked', async (input, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: wait.manifest });
    const err = await expectIngredientCode(() => adapter(wait.call(input)), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a table is read by page handle, with the ref or selector given, and answers the Bridge\'s rows', async () => {
    const answer = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', columns: ['Deal'], rows: [['Acme']],
      truncated: false };
    const { adapter, dispatch } = setupAdapter({ manifest: table.manifest, dispatch: async () => completed(okResult(answer)) });
    await expect(adapter(table.call({ target: TARGET_A, page: PAGE, selector: '#deals', ref: '' }))).resolves.toEqual({ ...answer,
      data_ref: expect.stringMatching(/^data:[a-f0-9-]{36}$/), data_source_complete: true,
      data_hint: expect.any(Object),
      data_columns: [{ field: 'Deal', label: 'Deal' }], data_fields: [{ field: 'Deal', types: ['string'] }] });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'read_table', args: { page: PAGE, selector: '#deals' },
      expects_output_keys: [...BRIDGE_TABLE_OUTPUT_KEYS] })]);
  });

  it('keeps the grid available when the additional declared cells would exhaust the read budget', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => [`Batch ${index + 1} ${'ready '.repeat(150).trim()}`]);
    const cell_headers = rows.map((_, index) => ({ row: index + 1, column: 1, headers: ['Release schedule '.repeat(55).trim()] }));
    const answer = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', columns: ['Deal'], rows,
      truncated: false, cell_headers };
    const { adapter } = setupAdapter({ manifest: table.manifest, dispatch: async () => completed(okResult(answer)) });
    const result = await adapter(table.call({ target: TARGET_A, page: PAGE, selector: '#deals' }));
    expect(result).toMatchObject({ ...answer, data_source_complete: true, data_hint: { select_step: { select: ['Deal'] } } });
    expect(result).not.toHaveProperty('declared_cells');
  });

  it('keeps declared cell headers when optional link evidence would exhaust the read budget', async () => {
    const rows = Array.from({ length: 20 }, () => ['Available '.repeat(88).trim()]);
    const headers = ['Layout '.repeat(78).trim()];
    const cell_headers = rows.map((_, index) => ({ row: index + 1, column: 1, headers }));
    const cell_links = rows.slice(0, 12).map((_, index) => ({
      row: index + 1, column: 1, label: 'Show trip details '.repeat(4).trim(), ref: `e${index + 1}`,
    }));
    const answer = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', columns: ['Deal'], rows,
      truncated: false, cell_headers, cell_links };
    const { adapter } = setupAdapter({ manifest: table.manifest, dispatch: async () => completed(okResult(answer)) });
    const result = await adapter(table.call({ target: TARGET_A, page: PAGE, selector: '#deals' }));
    expect(result).toMatchObject({ rows, declared_cells: rows.map(([value]) => ({ headers, value })) });
    expect(result).not.toHaveProperty('cell_links');
  });

  it.each([
    [table, 'core.dom.table: pass the page handle'], [shot, 'core.dom.screenshot: pass the page handle'],
  ])('a table or a picture without a page handle is refused before any Bridge is asked (%#)', async (which, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: which.manifest });
    const err = await expectIngredientCode(() => adapter(which.call({ target: TARGET_A, selector: '#x' })), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('keeps a screenshot\'s picture on the server, and its output refers to it', async () => {
    const images = createBrowserImageStore();
    const picture = Buffer.from('a jpeg, honestly').toString('base64');
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest, images, dispatch: async () => completed(okResult({
      page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', image: picture, mime_type: 'image/jpeg', width: 800, height: 600 })) });
    const output = await adapter(shot.call({ target: TARGET_A, page: PAGE, ref: 'e4' })) as Record<string, unknown>;
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'screenshot_page', args: { page: PAGE, ref: 'e4' },
      expects_output_keys: ['page', 'url', 'title', 'image', 'mime_type', 'width', 'height', 'screen', 'screens', 'viewport', 'crop'] })]);
    expect(output).toEqual({ page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', width: 800, height: 600,
      image: { type: 'image', image_id: expect.stringMatching(/^[\w-]{8,64}$/), mime_type: 'image/jpeg', width: 800, height: 600 } });
    // The output holds no picture; the store does.
    expect(JSON.stringify(output)).not.toContain(picture);
    expect(images.get((output.image as { image_id: string }).image_id)).toEqual({ mime_type: 'image/jpeg', data: picture, width: 800, height: 600 });
  });

  it('renders an explicit element screenshot and refuses it without a scope', async () => {
    const picture = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', image: 'QUJD',
      mime_type: 'image/jpeg', width: 320, height: 180 };
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest,
      dispatch: async () => completed(okResult(picture)) });
    const input = { target: TARGET_A, page: PAGE, capture: 'element' };
    await expectIngredientCode(() => adapter(shot.call(input)), 'DOM_SELECTOR_MISSING');
    expect(dispatch).not.toHaveBeenCalled();
    await expect(adapter(shot.call({ ...input, ref: 'e4' }))).resolves.toMatchObject({ width: 320, height: 180 });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'screenshot_page', args: { page: PAGE, ref: 'e4' } })]);
  });

  it('validates a screenshot crop and requires the requested crop receipt', async () => {
    const crop = { x: 0.25, y: 0.5, width: 0.5, height: 0.25 };
    const input = { target: TARGET_A, page: PAGE, crop };
    const picture = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', image: 'QUJD',
      mime_type: 'image/jpeg', width: 400, height: 150 };
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest,
      dispatch: async () => completed(okResult({ ...picture, crop })) });
    await expectIngredientCode(() => adapter(shot.call({ ...input, crop: { ...crop, y: 0.8 } })), 'DOM_SELECTOR_MISSING');
    expect(requests(dispatch)).toHaveLength(0);
    await expect(adapter(shot.call(input))).resolves.toMatchObject({ crop, width: 400, height: 150 });
    expect(requests(dispatch)).toEqual([expect.objectContaining({ action: 'screenshot_page', args: { page: PAGE, crop } })]);
    for (const receipt of [{}, { crop: { ...crop, x: 0.1 } }]) {
      const unconfirmed = setupAdapter({ manifest: shot.manifest, dispatch: async () => completed(okResult({ ...picture, ...receipt })) });
      await expectIngredientCode(() => unconfirmed.adapter(shot.call(input)), 'ROLE_RESTRICTION');
    }
  });

  it('dispatches a decoded frame by capability and requires its position receipt', async () => {
    const url = 'https://app.example.com/deals';
    const position = { source_url: 'https://app.example.com/briefing.webm', time_seconds: 4 };
    const payload = { page: PAGE, url, title: 'Deals', image: 'QUJD', mime_type: 'image/jpeg', width: 480, height: 288 };
    const input = { target: TARGET_A, page: PAGE, selector: '#briefing', capture: 'video_frame' };
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest,
      dispatch: async () => completed(okResult({ ...payload, video_frame: position })) });
    await expect(adapter(shot.call(input))).resolves.toMatchObject({
      video_frame: position, image: { type: 'image', mime_type: 'image/jpeg', width: 480, height: 288 },
    });
    expect(requests(dispatch)).toEqual([expect.objectContaining({
      action: 'capture_video_frame', args: { page: PAGE, selector: '#briefing' },
      expects_output_keys: expect.arrayContaining(['video_frame']),
    })]);
    const plain = setupAdapter({ manifest: shot.manifest, dispatch: async () => completed(okResult(payload)) });
    await expectIngredientCode(() => plain.adapter(shot.call(input)), 'INGREDIENT_ADAPTER_ALL_FAILED');
    await expectIngredientCode(() => adapter(shot.call({ ...input, screen: 2 })), 'DOM_SELECTOR_MISSING');
    expect(requests(dispatch)).toHaveLength(1);
  });

  it('requires a preparation receipt for a frame saved for OCR', async () => {
    const url = 'https://app.example.com/deals';
    const payload = { page: PAGE, url, title: 'Deals', image: 'QUJD', mime_type: 'image/jpeg', width: 480, height: 288,
      video_frame: { source_url: 'https://app.example.com/briefing.webm', time_seconds: 4 } };
    const input = { target: TARGET_A, page: PAGE, selector: '#briefing', capture: 'video_frame_ocr' };
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest,
      dispatch: async () => completed(okResult({ ...payload, ocr_regions: 2 })) });
    await expect(adapter(shot.call(input))).resolves.toMatchObject({ video_frame: payload.video_frame, ocr_regions: 2 });
    expect(requests(dispatch)).toEqual([expect.objectContaining({
      action: 'capture_video_frame_ocr', expects_output_keys: expect.arrayContaining(['video_frame', 'ocr_regions']),
    })]);
    const beforeOcr = setupAdapter({ manifest: shot.manifest, dispatch: async () => completed(okResult(payload)) });
    await expectIngredientCode(() => beforeOcr.adapter(shot.call(input)), 'INGREDIENT_ADAPTER_ALL_FAILED');
  });

  it.each([
    [{ image: '', mime_type: 'image/jpeg', width: 800, height: 600 }],
    [{ image: 'not base64!', mime_type: 'image/jpeg', width: 800, height: 600 }],
    [{ image: 'QUJD', mime_type: 'image/gif', width: 800, height: 600 }],
    [{ image: 'QUJD', mime_type: 'image/jpeg', width: 0, height: 600 }],
    [{ image: 'QUJD', mime_type: 'image/jpeg', width: 9000, height: 600 }],
  ])('a picture the server cannot read is a failed step, not an empty one (%j)', async (picture) => {
    const images = createBrowserImageStore();
    const { adapter } = setupAdapter({ manifest: shot.manifest, images,
      dispatch: async () => completed(okResult({ page: PAGE, url: 'u', title: 't', ...picture })) });
    await expectIngredientCode(() => adapter(shot.call({ target: TARGET_A, page: PAGE })), 'INGREDIENT_ADAPTER_ALL_FAILED');
  });

  it.each([[wait, { page: PAGE, selector: '#x' }], [table, { page: PAGE }], [shot, { page: PAGE }]])(
    'a lost answer is a failed read (%#)', async (which, input) => {
      const { adapter } = setupAdapter({ manifest: which.manifest,
        dispatch: async () => ({ kind: 'timeout', command_id: 'cmd-1', attempts: 1 }) });
      await expectIngredientCode(() => adapter(which.call({ target: TARGET_A, ...input })), 'INGREDIENT_ADAPTER_ALL_FAILED');
    });

  // D-335 slice S — one screen of a long page, counted from 1 at its top.
  it('sends the screen asked for, and answers which screen the picture shows of how many', async () => {
    const picture = Buffer.from('a jpeg, honestly').toString('base64');
    const answer = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', image: picture, mime_type: 'image/jpeg',
      width: 800, height: 600, screen: 3, screens: 7 };
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest, dispatch: async () => completed(okResult(answer)) });
    expect(await adapter(shot.call({ target: TARGET_A, page: PAGE, screen: 3 }))).toMatchObject({ screen: 3, screens: 7 });
    // A recipe's 0 (and nothing) is the page as shown: no screen is sent.
    await adapter(shot.call({ target: TARGET_A, page: PAGE, screen: 0 }));
    await adapter(shot.call({ target: TARGET_A, page: PAGE, screen: '2' }));
    expect(requests(dispatch).map(request => request.args)).toEqual([{ page: PAGE, screen: 3 }, { page: PAGE }, { page: PAGE, screen: 2 }]);
  });

  it.each([[-1], [1.5], ['next']])('refuses a screen that is not one, %j, before any Bridge is asked', async (screen) => {
    const { adapter, dispatch } = setupAdapter({ manifest: shot.manifest });
    const err = await expectIngredientCode(() => adapter(shot.call({ target: TARGET_A, page: PAGE, screen })), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain("'screen' is a screen of the page counted from 1 at its top");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a Bridge before 0.0.8 pictures the page as shown whatever screen was asked: not answered as that screen', async () => {
    const picture = Buffer.from('a jpeg, honestly').toString('base64');
    const old = { page: PAGE, url: 'https://app.example.com/deals', title: 'Deals', image: picture, mime_type: 'image/jpeg',
      width: 800, height: 600 };
    const images = createBrowserImageStore();
    const { adapter } = setupAdapter({ manifest: shot.manifest, images, dispatch: async () => completed(okResult(old)) });
    const err = await expectIngredientCode(() => adapter(shot.call({ target: TARGET_A, page: PAGE, screen: 2 })), 'ROLE_RESTRICTION');
    expect(err.message).toBe('Update the Browser Bridge: the connected one pictures only the page as it is shown, not a '
      + 'screen of it. Take the screenshot without screen, or update the Bridge to 0.0.8.');
    // Without a screen, its picture is the one asked for.
    expect(await adapter(shot.call({ target: TARGET_A, page: PAGE }))).not.toHaveProperty('screen');
  });

  it('tells the owner to update a Bridge that cannot take a screenshot by page', async () => {
    const { adapter } = setupAdapter({ manifest: shot.manifest, dispatch: async () => ({ kind: 'capacity_gap',
      capacity_gap: { kind: 'bridge_online' }, reason: 'bridge_update_required', attempts: 0 }) });
    const err = await expectIngredientCode(() => adapter(shot.call({ target: TARGET_A, page: PAGE })), 'ROLE_RESTRICTION');
    expect(err.message).toBe("Update the Browser Bridge: the connected one cannot run 'screenshot_page'.");
  });
});

// D-335 slice U — `core.dom.scroll`: a page (or a panel, or an element) a screen at a time, a read.
describe('D-335 slice U - core.dom.scroll', () => {
  const scroll = { manifest: manifest({ slug: 'dom-scroll', risk_tier: 'read', surface_kind: 'reading' }),
    call: (input: Record<string, unknown>) => resolved({ slug: 'dom-scroll', risk_tier: 'read', input, output: {} }) };
  const PAGE = '7:ABC123';

  it('sends the screen asked for, else where to go, and answers the page and its screen of how many', async () => {
    const answer = { page: PAGE, url: 'https://app.example.com/feed', title: 'Feed', screen: 2, screens: 9 };
    const { adapter, dispatch } = setupAdapter({ manifest: scroll.manifest, dispatch: async () => completed(okResult(answer)) });
    await expect(adapter(scroll.call({ target: TARGET_A, page: PAGE, to: 'next', screen: 0 }))).resolves.toEqual({ ...answer,
      page_observation: { state: 'unavailable', requested_page: PAGE, reason: 'missing_html' } });
    // A recipe always passes `to`: a screen it names wins.
    await adapter(scroll.call({ target: TARGET_A, page: PAGE, to: 'next', screen: 4 }));
    await adapter(scroll.call({ target: TARGET_A, page: PAGE, selector: '#inbox', to: 'bottom' }));
    await adapter(scroll.call({ target: TARGET_A, page: PAGE, selector: '#grid', to: 'right' }));
    expect(requests(dispatch).map(request => [request.action, request.args])).toEqual([['scroll', { page: PAGE, to: 'next' }],
      ['scroll', { page: PAGE, screen: 4 }], ['scroll', { page: PAGE, selector: '#inbox', to: 'bottom' }],
      ['scroll', { page: PAGE, selector: '#grid', to: 'right' }]]);
    expect(requests(dispatch)[0]!.expects_output_keys).toEqual(['page', 'url', 'title', 'screen', 'screens']);
  });

  it.each([
    [{ target: TARGET_A, selector: '#x' }, 'core.dom.scroll: pass the page handle'],
    [{ target: TARGET_A, page: PAGE, to: 'sideways' }, "core.dom.scroll: 'to' is next, previous, top, bottom, left, right"],
    [{ target: TARGET_A, page: PAGE, screen: -2 }, "core.dom.scroll: 'screen' is a screen of the page counted from 1"],
  ])('refuses %j before any Bridge is asked', async (input, message) => {
    const { adapter, dispatch } = setupAdapter({ manifest: scroll.manifest });
    const err = await expectIngredientCode(() => adapter(scroll.call(input)), 'DOM_SELECTOR_MISSING');
    expect(err.message).toContain(message);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('a lost answer is a failed read; a Bridge before 0.0.8 says to update it', async () => {
    await expectIngredientCode(() => setupAdapter({ manifest: scroll.manifest,
      dispatch: async () => ({ kind: 'timeout', command_id: 'cmd-1', attempts: 1 }) }).adapter(scroll.call({ target: TARGET_A, page: PAGE })),
    'INGREDIENT_ADAPTER_ALL_FAILED');
    const err = await expectIngredientCode(() => setupAdapter({ manifest: scroll.manifest, dispatch: async () => ({ kind: 'capacity_gap',
      capacity_gap: { kind: 'bridge_online' }, reason: 'bridge_update_required', attempts: 0 }) }).adapter(scroll.call({ target: TARGET_A, page: PAGE })),
    'ROLE_RESTRICTION');
    expect(err.message).toBe("Update the Browser Bridge: the connected one cannot run 'scroll'.");
  });
});

describe('D-169 P0 - DOM adapter idempotency keys', () => {
  it('produces the same idempotency_key for the same ResolvedCall', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'same' })),
    });
    const call = resolved({
      input: { q: 'same' },
      output: {
        [TARGET_A]: 'trigger',
        '#title': 'title',
      },
    });

    await adapter(call);
    await adapter(call);

    const keys = requests(dispatch).map((request) => request.idempotency_key);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toMatch(/^run-1:1:[0-9a-f]{16}$/);
  });

  it.each([false, true])('separates identical calls belonging to different runs (write: %s)', async write => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'fresh', filled: true })),
    });
    const call = resolved({ input: { value: 'same' },
      output: { [TARGET_A]: 'trigger', '#field': write ? 'dom.value' : 'text' } });
    await adapter(call);
    await adapter({ ...call, stepMeta: { ...call.stepMeta!, run_id: 'run-2' } });
    const [first, second] = requests(dispatch);
    expect(first!.recipe_run_id).toBe('run-1'); expect(second!.recipe_run_id).toBe('run-2');
    expect(second!.idempotency_key).not.toBe(first!.idempotency_key);
  });

  it.each([undefined, { recipe_id: 'legacy-recipe', step_id: 'legacy-step' }])(
    'gives unanchored invocations separate identities (metadata: %s)', async stepMeta => {
      const { adapter, dispatch } = setupAdapter({ dispatch: async () => completed(okResult({ text: 'fresh' })) });
      const call = resolved({ stepMeta, input: { run_id: 'authored-run-id' },
        output: { [TARGET_A]: 'trigger', '#one': 'one', '#two': 'two' } });
      await adapter(call); await adapter(call);
      const sent = requests(dispatch);
      expect(sent[0]!.recipe_run_id).toBe(sent[1]!.recipe_run_id);
      expect(sent[2]!.recipe_run_id).toBe(sent[3]!.recipe_run_id);
      expect(sent[2]!.recipe_run_id).not.toBe(sent[0]!.recipe_run_id);
      expect(sent[0]!.recipe_run_id).not.toContain('authored-run-id');
      expect(sent[2]!.idempotency_key).not.toBe(sent[0]!.idempotency_key);
    },
  );

  it('retains a host context run id when step metadata has none, and prefers explicit child metadata', async () => {
    const { adapter, dispatch } = setupAdapter({ dispatch: async () => completed(okResult({ text: 'fresh' })) });
    const call = resolved({ stepMeta: { recipe_id: 'recipe-1', step_id: 'step-1' } });
    await withRunAbortContext({ run_id: 'parent-run' }, async () => {
      await adapter(call); await adapter(structuredClone(call));
      await adapter({ ...call, stepMeta: { ...call.stepMeta!, run_id: 'child-run' } });
    });
    const [first, retry, child] = requests(dispatch);
    expect(first!.recipe_run_id).toBe('parent-run'); expect(retry!.idempotency_key).toBe(first!.idempotency_key);
    expect(child!.recipe_run_id).toBe('child-run'); expect(child!.idempotency_key).not.toBe(first!.idempotency_key);
  });

  it.each([undefined, ''])('requires explicit run metadata for reviewed calls despite an ambient run (run id: %s)', async run_id => {
    const unavailable = vi.fn((): never => { throw new Error('A provider hook must not run without reviewed metadata'); });
    const scope: PreapprovalIoContext = { prepareDomCommand: unavailable, aiSlot: unavailable,
      coversAiFileAsk: unavailable, readAiFile: unavailable, readHttpFile: unavailable, beforeAiProvider: unavailable,
      recheckAiProvider: unavailable, markAiProviderEntered: unavailable, beforeCliProvider: unavailable,
      validateProvider: unavailable, beforeProvider: unavailable, recheckProvider: unavailable,
      coversMailAttachmentAsks: unavailable, validateMail: unavailable, readMailAttachment: unavailable,
      fileAccess: unavailable, beforeMailProvider: unavailable };
    const { adapter, dispatch } = setupAdapter();
    await expect(withRunAbortContext({ run_id: 'ambient-run' }, () => withPreapprovalIo(scope, () => adapter(resolved({
      stepMeta: { recipe_id: 'recipe-1', step_id: 'step-1', run_id },
    }))))).rejects.toMatchObject({ code: 'DOM_WRITE_FAILED' });
    expect(unavailable).not.toHaveBeenCalled(); expect(dispatch).not.toHaveBeenCalled();
  });

  it('produces distinct idempotency_key values when input changes', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved({ input: { q: 'first' } }));
    await adapter(resolved({ input: { q: 'second' } }));

    const keys = requests(dispatch).map((request) => request.idempotency_key);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('produces distinct per-entry keys that remain stable across retries', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });
    const call = resolved({
      input: { q: 'stable' },
      output: {
        [TARGET_A]: 'trigger',
        '#one': 'one',
        '#two': 'two',
        '#three': 'three',
      },
    });

    await adapter(call);
    await adapter(call);

    const firstRun = requests(dispatch).slice(0, 3).map((request) => request.idempotency_key);
    const secondRun = requests(dispatch).slice(3, 6).map((request) => request.idempotency_key);
    expect(new Set(firstRun).size).toBe(3);
    expect(secondRun).toEqual(firstRun);
    expect(firstRun).toEqual([
      expect.stringMatching(/^run-1:1:[0-9a-f]{16}$/),
      expect.stringMatching(/^run-1:2:[0-9a-f]{16}$/),
      expect.stringMatching(/^run-1:3:[0-9a-f]{16}$/),
    ]);
  });
});

describe('D-169 P0 - DOM adapter step output assembly', () => {
  it('assembles successful writes into the write-only shape', async () => {
    const { adapter, dispatch } = setupAdapter();
    dispatch
      .mockResolvedValueOnce(completed(okResult({ filled: true })))
      .mockResolvedValueOnce(completed(okResult({ filled: true })));

    await expect(adapter(resolved({
      input: { first: 'Ada', last: 'Lovelace' },
      output: {
        [TARGET_A]: 'trigger',
        '#first': 'dom.first',
        '#last': 'dom.last',
      },
    }))).resolves.toEqual({
      written: 2,
      fields: ['first', 'last'],
      failed: [],
    });
  });

  it('throws on the first failing entry without dispatching later entries', async () => {
    const { adapter, dispatch } = setupAdapter();
    dispatch
      .mockResolvedValueOnce(completed(okResult({ text: 'before failure' })))
      .mockResolvedValueOnce(completed(errorResult('selector_not_found', 'missing second')))
      .mockResolvedValueOnce(completed(okResult({ text: 'should not run' })));

    await expectIngredientCode(
      () => adapter(resolved({
        output: {
          [TARGET_A]: 'trigger',
          '#first': 'first',
          '#missing': 'missing',
          '#third': 'third',
        },
      })),
      'DOM_SELECTOR_NOT_FOUND',
    );
    expect(requests(dispatch).map((request) => request.args.selector))
      .toEqual(['#first', '#missing']);
  });

  it('maps null text output to null instead of undefined', async () => {
    const { adapter } = setupAdapter({
      dispatch: async () => completed(okResult({ text: null })),
    });

    await expect(adapter(resolved({
      output: {
        [TARGET_A]: 'trigger',
        '#maybe': 'maybe',
      },
    }))).resolves.toEqual({ maybe: null });
  });

  it('places filled=false in failed instead of written', async () => {
    const { adapter } = setupAdapter({
      dispatch: async () => completed(okResult({ filled: false })),
    });

    await expect(adapter(resolved({
      input: { subject: 'Hello' },
      output: {
        [TARGET_A]: 'trigger',
        '#subject': 'dom.subject',
      },
    }))).resolves.toEqual({
      written: 0,
      fields: [],
      failed: ['subject'],
    });
  });
});

describe('D-169 P0 - BridgeIngredientRef construction', () => {
  it('carries manifest version and surface_kind into the dispatch request', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ version: 7, surface_kind: 'publishing' }),
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved());

    expect(requestAt(dispatch, 0).ingredient).toMatchObject({
      slug: SLUG,
      publisher_id: 'recued-core',
      version: '7',
      surface_kind: 'publishing',
      domain_allowlist_signature: '',
    });
  });

  it('defaults missing manifest version to 1', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ version: undefined }),
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved());

    expect(requestAt(dispatch, 0).ingredient.version).toBe('1');
  });

  it('defaults missing surface_kind to reading', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ surface_kind: undefined }),
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved());

    expect(requestAt(dispatch, 0).ingredient.surface_kind).toBe('reading');
  });
});

describe('D-169 P0 - DOM adapter domain allowlist resolution', () => {
  it('uses a single trigger entry as the bridge ingredient allowlist', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved({
      output: {
        [TARGET_A]: 'trigger',
        '#title': 'title',
      },
    }));

    expect(requestAt(dispatch, 0).ingredient.domain_allowlist).toEqual([TARGET_A]);
  });

  it('preserves multiple trigger entries in declaration order', async () => {
    const { adapter, dispatch } = setupAdapter({
      dispatch: async () => completed(okResult({ text: 'ok' })),
    });

    await adapter(resolved({
      output: {
        [TARGET_B]: 'trigger',
        [TARGET_A]: 'trigger',
        '#title': 'title',
      },
    }));

    expect(requestAt(dispatch, 0).ingredient.domain_allowlist)
      .toEqual([TARGET_B, TARGET_A]);
  });
});

describe('D-169 P0 - publishBridgeDispatcher boot-race fix', () => {
  it('reads the late-bound dispatcher again after it is published', async () => {
    let liveDispatcher: BridgeDispatcher | undefined;
    const { adapter, dispatch, dispatcher } = setupAdapter({
      getDispatcher: () => liveDispatcher,
      dispatch: async () => completed(okResult({ text: 'live' })),
    });

    await expectIngredientCode(() => adapter(resolved()), 'ROLE_RESTRICTION');
    expect(dispatch).not.toHaveBeenCalled();

    liveDispatcher = dispatcher;
    await expect(adapter(resolved())).resolves.toEqual({ title: 'live' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});

// ── D-182 "core.dom" — arg-driven dispatch. `core.dom.{read,write}` lower to the
//    `dom-read` / `dom-write` backing slugs and carry selectors/target/value as op
//    ARGS (no manifest selector map). The adapter synthesizes the per-entry
//    dispatch from those args, reusing the same per-entry loop + assembly.
describe('D-182 core.dom - arg-driven dispatch', () => {
  const GEMINI = 'gemini.google.com/*';
  const READ_SEL = '.conversation-container:last-child .markdown';
  const WRITE_SEL = "div.ql-editor[contenteditable='true']";

  const coreDomResolved = (
    slug: 'dom-read' | 'dom-write',
    input: Record<string, unknown>,
  ): ResolvedCall => ({
    slug,
    risk_tier: slug === 'dom-read' ? 'read' : 'write',
    input,
    output: {}, // ignored on the core.dom path — args drive the call
    stepMeta: { recipe_id: 'analyze-deal-gemini', step_id: slug === 'dom-read' ? 'gemini_response' : 'send_prompt' },
  });

  it('core.dom.read builds one read_dom command from args and returns { text }', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ slug: 'dom-read', kind: 'dom', risk_tier: 'read', surface_kind: 'reading' }),
      dispatch: async () => completed(okResult({ text: 'Three next steps: ...' })),
    });
    const out = await adapter(coreDomResolved('dom-read', { target: GEMINI, selector: READ_SEL }));
    expect(out).toEqual({ text: 'Three next steps: ...' });
    const reqs = requests(dispatch);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]?.action).toBe('read_dom');
    expect(reqs[0]?.args).toEqual({ selector: READ_SEL });
    // the `target` arg becomes the Bridge actuation domain (allowlist).
    expect(reqs[0]?.ingredient.domain_allowlist).toEqual([GEMINI]);
  });

  it('core.dom.write fills the value into the selector and returns the write result', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ slug: 'dom-write', kind: 'dom', risk_tier: 'write' }),
      dispatch: async () => completed(okResult({ filled: true })),
    });
    const out = await adapter(coreDomResolved('dom-write', {
      target: GEMINI, selector: WRITE_SEL, value: 'Analyze this deal',
    }));
    expect(out).toEqual({ written: 1, fields: ['__core_dom_value'], failed: [] });
    const reqs = requests(dispatch);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]?.action).toBe('fill');
    expect(reqs[0]?.args).toEqual({ selector: WRITE_SEL, value: 'Analyze this deal' });
    expect(reqs[0]?.ingredient.domain_allowlist).toEqual([GEMINI]);
  });

  it('core.dom.write with submit_selector fires a second click (Enter) command', async () => {
    const { adapter, dispatch } = setupAdapter({
      manifest: manifest({ slug: 'dom-write', kind: 'dom', risk_tier: 'write' }),
      dispatch: async (req) =>
        completed(okResult(req.action === 'fill' ? { filled: true } : { clicked: true })),
    });
    const out = await adapter(coreDomResolved('dom-write', {
      target: GEMINI, selector: WRITE_SEL, value: 'hi', submit_selector: 'div.ql-editor',
    }));
    expect(out).toEqual({ writes: { written: 1, fields: ['__core_dom_value'], failed: [] }, clicked: 1 });
    const reqs = requests(dispatch);
    expect(reqs).toHaveLength(2);
    expect(reqs.map((r) => r.action)).toEqual(['fill', 'click']);
    expect(reqs[1]?.args).toEqual({ selector: 'div.ql-editor' });
    // distinct idempotency cells per entry.
    expect(reqs[0]?.idempotency_key).not.toBe(reqs[1]?.idempotency_key);
  });

  it('rejects a core.dom call missing a required arg with DOM_SELECTOR_MISSING', async () => {
    const readAdapter = setupAdapter({
      manifest: manifest({ slug: 'dom-read', kind: 'dom', risk_tier: 'read', surface_kind: 'reading' }),
    });
    await expectIngredientCode(
      () => readAdapter.adapter(coreDomResolved('dom-read', { target: GEMINI })), // no selector
      'DOM_SELECTOR_MISSING',
    );
    const writeAdapter = setupAdapter({
      manifest: manifest({ slug: 'dom-write', kind: 'dom', risk_tier: 'write' }),
    });
    await expectIngredientCode(
      () => writeAdapter.adapter(coreDomResolved('dom-write', { target: GEMINI, selector: WRITE_SEL })), // no value
      'DOM_SELECTOR_MISSING',
    );
  });
});
