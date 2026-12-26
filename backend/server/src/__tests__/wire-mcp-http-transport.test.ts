import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MCP_INBOUND_TOKEN_PREFIX,
  type McpInboundTokenRecord,
} from '@recued/contracts';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import type {
  ClientTokenRecord,
  ClientTokenStore,
} from '../pairing/client-tokens.js';
import type { ChatInboundTokenStore } from '../storage/chat-inbound-token-store.js';

const mcpServerMocks = vi.hoisted(() => ({
  createMcpHttpDispatch: vi.fn(),
}));

vi.mock('../mcp-server.js', () => ({
  createMcpHttpDispatch: mcpServerMocks.createMcpHttpDispatch,
}));

import { composeMcpHttpTransport } from '../composition/bin/wire-mcp-http-transport.js';

type CapturedMcpDeps = Record<string, any>;
type CapturedDispatcher = ReturnType<typeof vi.fn>;

const TOKEN_ID = 'A'.repeat(16);
const BEARER = 'B'.repeat(44);
const STRUCTURED = `${TOKEN_ID}.${BEARER}`;
const INBOUND_BEARER = `${MCP_INBOUND_TOKEN_PREFIX}customerBearer123`;

const dispatchSpies: CapturedDispatcher[] = [];

const makeExecuteDeps = (
  overrides: Partial<ExecuteHandlerDeps> = {},
): ExecuteHandlerDeps =>
  ({
    recipeStore: { kind: 'recipe-store' } as any,
    executorConfig: { kind: 'executor-config' } as any,
    baseVault: {},
    instanceId: 'test-instance',
    serverName: 'test-server',
    ...overrides,
  }) as ExecuteHandlerDeps;

const makeClientTokenRecord = (
  overrides: Partial<ClientTokenRecord> = {},
): ClientTokenRecord => ({
  token_id: TOKEN_ID,
  client_kind: 'cli',
  client_label: 'CLI',
  issued_at: 1_000,
  last_used_at: null,
  revoked_at: null,
  revocation_reason: null,
  metadata: null,
  ...overrides,
});

const makeClientTokens = (
  verify: ClientTokenStore['verify'] = vi.fn(async () => ({
    ok: false,
    record: null,
  })),
): Pick<ClientTokenStore, 'verify' | 'touch'> =>
  ({
    verify,
    touch: vi.fn(),
  }) as unknown as Pick<ClientTokenStore, 'verify' | 'touch'>;

const makeInboundTokenRecord = (
  overrides: Partial<McpInboundTokenRecord> = {},
): McpInboundTokenRecord => ({
  token_id: 'inbound-customer-1',
  bearer_hash: 'hash',
  label: 'Customer door',
  created_at: 1_000,
  revoked_at: null,
  grants: { recued_getAudit: true },
  concurrency_tier: 3,
  chat_mode: null,
  contract_id: 'ct_customer_1',
  updated_at: 1_000,
  ...overrides,
});

const makeInboundTokenStore = (
  record: McpInboundTokenRecord,
): Pick<ChatInboundTokenStore, 'verifyBearer'> => ({
  verifyBearer: vi.fn(() => record),
});

const makeEmptySellerStore = () => ({
  getSettings: vi.fn(),
  getTier: vi.fn(() => null),
  listCustomers: vi.fn(() => []),
  getUsageRollup: vi.fn(() => null),
  recordUsage: vi.fn(),
}) as unknown as NonNullable<Parameters<typeof composeMcpHttpTransport>[0]['sellerStore']>;

const makeDeps = (
  overrides: Partial<Parameters<typeof composeMcpHttpTransport>[0]> = {},
): Parameters<typeof composeMcpHttpTransport>[0] => ({
  executeDeps: makeExecuteDeps(),
  vaultStore: undefined,
  housekeepingStateStore: undefined,
  internalRegistry: undefined,
  clientTokens: undefined,
  inboundTokenStore: undefined,
  ...overrides,
});

const composeDefined = (
  overrides: Partial<Parameters<typeof composeMcpHttpTransport>[0]> = {},
) => {
  const bundle = composeMcpHttpTransport(makeDeps(overrides));

  expect(bundle).toBeDefined();

  return bundle!;
};

const lastCapturedDeps = (): CapturedMcpDeps => {
  const calls = mcpServerMocks.createMcpHttpDispatch.mock.calls;

  expect(calls.length).toBeGreaterThan(0);

  return calls[calls.length - 1][0] as CapturedMcpDeps;
};

const lastDispatcher = (): CapturedDispatcher => {
  expect(dispatchSpies.length).toBeGreaterThan(0);

  return dispatchSpies[dispatchSpies.length - 1];
};

const resetMcpDispatchMock = () => {
  dispatchSpies.length = 0;
  mcpServerMocks.createMcpHttpDispatch.mockImplementation(
    (_deps: CapturedMcpDeps) => {
      const dispatcher = vi.fn(async (envelope: unknown, token?: string) => ({
        ok: true,
        envelope,
        token,
      }));
      dispatchSpies.push(dispatcher);
      return dispatcher;
    },
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  resetMcpDispatchMock();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('composeMcpHttpTransport gate matrix', () => {
  it('returns undefined when both bearer stores are absent', () => {
    const bundle = composeMcpHttpTransport(makeDeps());

    expect(bundle).toBeUndefined();
  });

  it('returns a canonical client-token bundle when clientTokens is present', () => {
    const bundle = composeDefined({ clientTokens: makeClientTokens() });

    expect(bundle.mcpHttpDeps.verifier).toBeTypeOf('function');
    expect(bundle.mcpHttpDeps.dispatch).toBeTypeOf('function');
    expect(bundle.logBootBanner).toBeTypeOf('function');
  });
});

describe('composeMcpHttpTransport verifier', () => {
  it('returns true for a valid structured cli client token', async () => {
    const record = makeClientTokenRecord();
    const verify = vi.fn(async () => ({ ok: true, record }));
    const clientTokens = makeClientTokens(verify);
    const bundle = composeDefined({ clientTokens });

    expect(await bundle.mcpHttpDeps.verifier(STRUCTURED)).toBe(true);
    expect(verify).toHaveBeenCalledWith(TOKEN_ID, BEARER);
    expect(clientTokens.touch).toHaveBeenCalledWith(TOKEN_ID);
    expect(bundle.mcpHttpDeps.resolveConcurrencyLimit(STRUCTURED)).toBeUndefined();
    // ⛔ It costs an Argon2id, and so does one that only begins like a door key.
    expect(bundle.mcpHttpDeps.cheapToVerify?.(STRUCTURED)).toBe(false);
    expect(bundle.mcpHttpDeps.cheapToVerify?.(`${MCP_INBOUND_TOKEN_PREFIX}${'A'.repeat(16 - MCP_INBOUND_TOKEN_PREFIX.length)}.${BEARER}`)).toBe(false);
  });

  it('projects an inbound door token authored concurrency tier', async () => {
    const record = makeInboundTokenRecord({ concurrency_tier: 5 });
    const inboundTokenStore = makeInboundTokenStore(record);
    const bundle = composeDefined({ inboundTokenStore });

    expect(await bundle.mcpHttpDeps.verifier(INBOUND_BEARER)).toBe(true);
    expect(bundle.mcpHttpDeps.resolveConcurrencyLimit(INBOUND_BEARER)).toBe(5);
    expect(bundle.mcpHttpDeps.cheapToVerify?.(INBOUND_BEARER)).toBe(true);
    expect(inboundTokenStore.verifyBearer).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['webclient', makeClientTokenRecord({ client_kind: 'webclient' })],
    ['bridge', makeClientTokenRecord({ client_kind: 'bridge' })],
  ] as const)('rejects a structured %s client token on the MCP port', async (_label, record) => {
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({ ok: true, record }))),
    });

    expect(await bundle.mcpHttpDeps.verifier(STRUCTURED)).toBe(false);
  });

  it.each([
    ['env-var bearer', 'env-token'],
    ['opaque store bearer', 'recued_opaque_mcp_token'],
    ['off-shape structured probe', 'a.b'],
    ['empty string', ''],
  ] as const)('rejects non-canonical %s without consulting clientTokens.verify', async (_label, token) => {
    const verify = vi.fn(async () => ({ ok: true, record: makeClientTokenRecord() }));
    const bundle = composeDefined({ clientTokens: makeClientTokens(verify) });

    expect(await bundle.mcpHttpDeps.verifier(token)).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it('returns false when clientTokens.verify rejects the structured bearer', async () => {
    const verify = vi.fn(async () => ({ ok: false, record: null }));
    const bundle = composeDefined({ clientTokens: makeClientTokens(verify) });

    expect(await bundle.mcpHttpDeps.verifier(STRUCTURED)).toBe(false);
    expect(verify).toHaveBeenCalledWith(TOKEN_ID, BEARER);
  });
});

describe('composeMcpHttpTransport base MCP deps', () => {
  it.each([
    ['vaultStore'],
    ['housekeepingStateStore'],
    ['internalRegistry'],
  ] as const)('omits %s when the ref is absent', async (key) => {
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({
        ok: true,
        record: makeClientTokenRecord(),
      }))),
    });

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: key, method: 'tools/list' },
      STRUCTURED,
    );

    expect(key in lastCapturedDeps()).toBe(false);
  });

  it.each([
    ['vaultStore'],
    ['housekeepingStateStore'],
    ['internalRegistry'],
  ] as const)('spreads %s with identity preserved when the ref is present', async (key) => {
    const ref = { kind: key };
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({
        ok: true,
        record: makeClientTokenRecord(),
      }))),
      [key]: ref,
    } as Partial<Parameters<typeof composeMcpHttpTransport>[0]>);

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: key, method: 'tools/list' },
      STRUCTURED,
    );

    expect(lastCapturedDeps()[key]).toBe(ref);
  });

  it('spreads executeDeps fields into the per-call MCP deps', async () => {
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({
        ok: true,
        record: makeClientTokenRecord(),
      }))),
      executeDeps: makeExecuteDeps({ instanceId: 'test-instance' }),
    });

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: 'execute-deps', method: 'tools/list' },
      STRUCTURED,
    );

    expect(lastCapturedDeps().instanceId).toBe('test-instance');
  });
});

describe('composeMcpHttpTransport dispatch routing', () => {
  it('threads the canonical client token id and positive owner claim into MCP deps', async () => {
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({
        ok: true,
        record: makeClientTokenRecord({ token_id: TOKEN_ID }),
      }))),
    });
    const envelope = { jsonrpc: '2.0', id: 'route', method: 'tools/list' };

    await bundle.mcpHttpDeps.dispatch(envelope, STRUCTURED);

    expect(lastCapturedDeps().mcpTokenId).toBe(TOKEN_ID);
    expect(lastCapturedDeps().ownerAdmitAll).toBe(true);
    expect(lastCapturedDeps()).not.toHaveProperty('inboundTokenAuthorize');
    expect(lastDispatcher()).toHaveBeenCalledWith(envelope, undefined);
  });

  it.each([
    ['undefined bearer', undefined],
    ['empty-string bearer', ''],
  ] as const)('does not return -32001 for dispatch with %s', async (_label, token) => {
    const verify = vi.fn(async () => ({ ok: true, record: makeClientTokenRecord() }));
    const bundle = composeDefined({ clientTokens: makeClientTokens(verify) });
    const envelope = { jsonrpc: '2.0', id: 'no-bearer', method: 'tools/list' };

    const result = await bundle.mcpHttpDeps.dispatch(envelope, token);

    expect(result).toMatchObject({ ok: true });
    expect(verify).not.toHaveBeenCalled();
    expect('mcpTokenId' in lastCapturedDeps()).toBe(false);
    expect(lastCapturedDeps()).not.toHaveProperty('ownerAdmitAll');
    expect(lastDispatcher()).toHaveBeenCalledWith(envelope, undefined);
  });
});

describe('composeMcpHttpTransport customer-instance authority', () => {
  it('marks a live customer-instance contract inactive when its Seller row is missing', async () => {
    const record = makeInboundTokenRecord();
    const sellerStore = makeEmptySellerStore();
    const resolveBoundContractKind = vi.fn(() => 'customer_instance' as const);
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({
        contractOverlay: {
          isContractLive: vi.fn(() => true),
          resolveBoundContractKind,
        } as any,
      }),
      inboundTokenStore: makeInboundTokenStore(record),
      sellerStore,
    });

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: 'orphan-customer', method: 'tools/call' },
      INBOUND_BEARER,
    );

    expect(resolveBoundContractKind).toHaveBeenCalledWith('ct_customer_1');
    expect(sellerStore.listCustomers).toHaveBeenCalledWith({
      contract_id: 'ct_customer_1',
    });
    expect(lastCapturedDeps().boundContractActive).toBe(false);
    expect(lastCapturedDeps()).not.toHaveProperty('customerUsage');
    expect(sellerStore.recordUsage).not.toHaveBeenCalled();
  });

  it('keeps an authoritative ordinary standing contract neutral without a Seller row', async () => {
    const record = makeInboundTokenRecord({ contract_id: 'ct_standing_1' });
    const sellerStore = makeEmptySellerStore();
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({
        contractOverlay: {
          isContractLive: vi.fn(() => true),
          resolveBoundContractKind: vi.fn(() => 'standing'),
        } as any,
      }),
      inboundTokenStore: makeInboundTokenStore(record),
      sellerStore,
    });

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: 'ordinary-standing', method: 'tools/list' },
      INBOUND_BEARER,
    );

    expect(lastCapturedDeps().boundContractActive).toBe(true);
    expect(sellerStore.listCustomers).not.toHaveBeenCalled();
    expect(lastCapturedDeps()).not.toHaveProperty('customerUsage');
  });
});

describe('composeMcpHttpTransport revoked-mid-flight handling', () => {
  it.each([
    ['number id', { jsonrpc: '2.0', id: 42, method: 'tools/list' }, 42],
    ['string id', { jsonrpc: '2.0', id: 'abc-1', method: 'tools/list' }, 'abc-1'],
    ['null id', { jsonrpc: '2.0', id: null, method: 'tools/list' }, null],
    ['array envelope', [], null],
    ['non-object envelope', 'not-an-object', null],
  ] as const)('returns -32001 with %s preserved as expected', async (_label, envelope, expectedId) => {
    const record = makeClientTokenRecord();
    const verify = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, record })
      .mockResolvedValueOnce({ ok: false, record: null });
    const bundle = composeDefined({ clientTokens: makeClientTokens(verify) });

    expect(await bundle.mcpHttpDeps.verifier(STRUCTURED)).toBe(true);

    const result = await bundle.mcpHttpDeps.dispatch(envelope, STRUCTURED);

    expect(result).toEqual({
      jsonrpc: '2.0',
      id: expectedId,
      error: {
        code: -32001,
        message: expect.stringMatching(/revoked|Token state changed/),
      },
    });
    expect(mcpServerMocks.createMcpHttpDispatch).not.toHaveBeenCalled();
  });
});

describe('composeMcpHttpTransport logBootBanner', () => {
  it('logs the canonical-token banner only when invoked', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const bundle = composeDefined({ clientTokens: makeClientTokens() });

    expect(logSpy).not.toHaveBeenCalled();

    bundle.logBootBanner();

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).toHaveBeenCalledWith(
      '[mcp] HTTP transport enabled — canonical client_tokens (client_kind=cli)',
    );
  });
});

describe('composeMcpHttpTransport vault-lock gate (tools/call refused while locked)', () => {
  const resolvingClientTokens = () =>
    makeClientTokens(vi.fn(async () => ({ ok: true, record: makeClientTokenRecord() })));

  const toolsCall = {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'recued_runRecipe' },
  };

  it('refuses tools/call while the vault is LOCKED (−32002; execution never reached)', async () => {
    const bundle = composeDefined({
      clientTokens: resolvingClientTokens(),
      isVaultUnlocked: () => false,
    });

    const res = (await bundle.mcpHttpDeps.dispatch(toolsCall, STRUCTURED)) as {
      jsonrpc: string;
      id: unknown;
      error: { code: number; message: string };
    };

    expect(res.error.code).toBe(-32002);
    expect(res.error.message).toMatch(/locked/i);
    expect(res.id).toBe(7);
    // The per-call dispatcher (which reaches handleExecute) is never even
    // constructed — the gate short-circuits before any execution.
    expect(dispatchSpies).toHaveLength(0);
  });

  it('allows tools/call once the vault is UNLOCKED (reaches execution)', async () => {
    const bundle = composeDefined({
      clientTokens: resolvingClientTokens(),
      isVaultUnlocked: () => true,
    });

    await bundle.mcpHttpDeps.dispatch(toolsCall, STRUCTURED);

    expect(dispatchSpies).toHaveLength(1);
    expect(lastDispatcher()).toHaveBeenCalledTimes(1);
  });

  it('does NOT gate tools/list while locked — connect + discover stays open', async () => {
    const bundle = composeDefined({
      clientTokens: resolvingClientTokens(),
      isVaultUnlocked: () => false,
    });

    await bundle.mcpHttpDeps.dispatch(
      { jsonrpc: '2.0', id: 8, method: 'tools/list' },
      STRUCTURED,
    );

    expect(dispatchSpies).toHaveLength(1);
  });

  it('absent predicate (dbless / no vault to seal) leaves tools/call open', async () => {
    const bundle = composeDefined({ clientTokens: resolvingClientTokens() });

    await bundle.mcpHttpDeps.dispatch(toolsCall, STRUCTURED);

    expect(dispatchSpies).toHaveLength(1);
  });
});

/** ⛔ D-411 slice 2 — the local door serves a key the owner SAVED for an app, of
 *  which only the id is stored, so the local deps resolve a principal by id. The
 *  network door's deps must never read that form. */
describe('composeMcpHttpTransport local door deps (D-411 slice 2)', () => {
  const storeWith = (record: McpInboundTokenRecord) => ({
    verifyBearer: vi.fn(() => record),
    getTokenById: vi.fn((token_id: string) => (token_id === record.token_id ? record : null)),
  });

  it('resolves a saved key by its principal on the local door, and never on the network door', async () => {
    const record = makeInboundTokenRecord({ token_id: 'saved-1', concurrency_tier: 10 });
    const bundle = composeDefined({ inboundTokenStore: storeWith(record) });
    const principal = bundle.localMcpDeps.principalForSavedKey('saved-1');

    expect(bundle.localMcpDeps.isSavedKeyPrincipal(principal)).toBe(true);
    expect(await bundle.localMcpDeps.verifier(principal)).toBe(true);
    expect(bundle.localMcpDeps.resolveConcurrencyLimit(principal)).toBe(10);
    expect(await bundle.mcpHttpDeps.verifier(principal)).toBe(false);
    expect(bundle.mcpHttpDeps.resolveConcurrencyLimit(principal)).toBeUndefined();
  });

  it('refuses another nonce, an unknown id, a revoked key, and another transport\'s principal', async () => {
    const record = makeInboundTokenRecord({ token_id: 'saved-1' });
    const bundle = composeDefined({ inboundTokenStore: storeWith(record) });
    const principal = bundle.localMcpDeps.principalForSavedKey('saved-1');
    const [prefix, nonce] = principal.split(':');
    const forged = `${prefix}:${'x'.repeat(nonce!.length)}:saved-1`;

    expect(await bundle.localMcpDeps.verifier(forged)).toBe(false);
    expect(await bundle.localMcpDeps.verifier(bundle.localMcpDeps.principalForSavedKey('other'))).toBe(false);
    const revoked = composeDefined({ inboundTokenStore: storeWith(makeInboundTokenRecord({ token_id: 'saved-1', revoked_at: 5 })) });
    expect(await revoked.localMcpDeps.verifier(revoked.localMcpDeps.principalForSavedKey('saved-1'))).toBe(false);
    // Each transport draws its own nonce at boot.
    const other = composeDefined({ inboundTokenStore: storeWith(record) });
    expect(await other.localMcpDeps.verifier(principal)).toBe(false);
  });

  it('dispatches a saved key as the inbound key it names, under its contract', async () => {
    const record = makeInboundTokenRecord({ token_id: 'saved-1', contract_id: 'ct_saved' });
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({ contractOverlay: { isContractLive: vi.fn(() => true) } as any }),
      inboundTokenStore: storeWith(record),
    });

    await bundle.localMcpDeps.dispatch(
      { jsonrpc: '2.0', id: 'saved', method: 'tools/list' },
      bundle.localMcpDeps.principalForSavedKey('saved-1'),
    );

    const captured = lastCapturedDeps();
    expect(captured.mcpTokenId).toBe('saved-1');
    expect(captured.boundContractId).toBe('ct_saved');
    expect(captured.boundContractActive).toBe(true);
    expect(typeof captured.inboundTokenAuthorize).toBe('function');
    expect(captured).not.toHaveProperty('ownerAdmitAll');
  });

  it('serves bearers as the network door does, and no saved key without getTokenById', async () => {
    const record = makeInboundTokenRecord();
    const bundle = composeDefined({ inboundTokenStore: makeInboundTokenStore(record) });

    expect(await bundle.localMcpDeps.verifier(INBOUND_BEARER)).toBe(true);
    expect(await bundle.localMcpDeps.verifier(bundle.localMcpDeps.principalForSavedKey(record.token_id))).toBe(false);
  });
});

/** ⛔ D-411 slice 3 — the door's 2025-era stream carries Recued's action-status and
 *  recipe-callback notices, and a 2025-era call is told so. A 2026-07-28 call is
 *  not: its feed's filter is closed, so the notices cannot reach it. */
describe('composeMcpHttpTransport notices on the 2025-era stream (D-411 slice 3)', () => {
  const GRANTED_TOOL = 'recued-core/mail-action-required-query';
  const doorRecord = () => makeInboundTokenRecord({
    token_id: '0123456789abcdef',
    contract_id: 'ct_notices',
    grants: { [GRANTED_TOOL]: true },
  });
  const storeWith = (record: McpInboundTokenRecord) => ({
    verifyBearer: vi.fn(() => record),
    getTokenById: vi.fn((token_id: string) => (token_id === record.token_id ? record : null)),
  });
  const modernParams = {
    _meta: {
      'io.modelcontextprotocol/protocolVersion': '2026-07-28',
      'io.modelcontextprotocol/clientCapabilities': {},
    },
  };

  it('tells a 2025-era call of both notices, and a 2026-07-28 call of neither', async () => {
    const record = doorRecord();
    const live = { value: true };
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({ contractOverlay: { isContractLive: vi.fn(() => live.value) } as any }),
      inboundTokenStore: storeWith(record),
    });

    await bundle.mcpHttpDeps.dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, INBOUND_BEARER);
    const handshake = lastCapturedDeps();
    expect(handshake.mcpActionNotifications).toBe(true);
    expect(handshake.mcpRecipeCallbackNotifications).toBe(true);
    const authorize = handshake.mcpRecipeCallbackAuthorize as (pointer: Record<string, unknown>) => boolean;
    const pointer = { target_token_id: record.token_id, target_contract_id: 'ct_notices', query_tool: GRANTED_TOOL };
    expect(authorize(pointer)).toBe(true);
    expect(authorize({ ...pointer, target_token_id: 'fedcba9876543210' })).toBe(false);
    expect(authorize({ ...pointer, target_contract_id: 'ct_other' })).toBe(false);
    expect(authorize({ ...pointer, query_tool: 'recued-core/not-granted' })).toBe(false);
    live.value = false;
    expect(authorize(pointer)).toBe(false);

    await bundle.mcpHttpDeps.dispatch({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: modernParams }, INBOUND_BEARER);
    const modern = lastCapturedDeps();
    expect(modern).not.toHaveProperty('mcpActionNotifications');
    expect(modern).not.toHaveProperty('mcpRecipeCallbackNotifications');
    expect(modern).not.toHaveProperty('mcpRecipeCallbackAuthorize');
  });

  it('tells an owner CLI key of action notices only', async () => {
    const bundle = composeDefined({
      clientTokens: makeClientTokens(vi.fn(async () => ({ ok: true, record: makeClientTokenRecord() }))),
    });
    await bundle.mcpHttpDeps.dispatch({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, STRUCTURED);
    const owner = lastCapturedDeps();
    expect(owner.mcpActionNotifications).toBe(true);
    expect(owner).not.toHaveProperty('mcpRecipeCallbackNotifications');
  });

  it("carries a moved action of the key's on each door's 2025-era stream", async () => {
    const record = doorRecord();
    const listeners = new Set<(event: { kind: 'created' | 'updated'; record: Record<string, unknown> }) => void>();
    const mcpActionStore = {
      subscribe: vi.fn((listener: (event: { kind: 'created' | 'updated'; record: Record<string, unknown> }) => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      }),
      listOwned: vi.fn(async () => []),
    };
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({
        contractOverlay: { isContractLive: vi.fn(() => true) } as any,
        mcpActionStore: mcpActionStore as any,
      }),
      inboundTokenStore: storeWith(record),
    });
    const moved = {
      schema_version: 1, action_ref: 'mcpact_moved', run_id: 'run-1', principal_id: record.token_id,
      tool_name: 'work.create', kind: 'raw_op', status: 'completed', status_message: 'Done.',
      approval_round: 1, created_at: 1, updated_at: 2, revision: 2,
    };

    for (const [door, token] of [
      ['network', INBOUND_BEARER],
      ['local', bundle.localMcpDeps.principalForSavedKey(record.token_id)],
    ] as const) {
      const frames: Array<{ method: string; params?: Record<string, unknown> }> = [];
      const deps = door === 'network' ? bundle.mcpHttpDeps : bundle.localMcpDeps;
      const stream = deps.subscriptions.openLegacy({ token, send: (frame) => { frames.push(frame); } });
      for (let i = 0; i < 50 && listeners.size === 0; i += 1) await new Promise((tick) => setTimeout(tick, 5));
      expect(listeners.size, door).toBe(1);
      for (const listener of listeners) listener({ kind: 'updated', record: moved });
      for (let i = 0; i < 50 && frames.length === 0; i += 1) await new Promise((tick) => setTimeout(tick, 5));
      expect(frames.find((frame) => frame.method === 'notifications/recued/action-status'), door).toMatchObject({
        params: { action_ref: 'mcpact_moved', status: 'completed', query_tool: 'recued_actionStatus' },
      });
      stream.close();
      expect(listeners.size, door).toBe(0);
    }
  });
  /** ⛔ D-411 — a stream that comes back (`Last-Event-ID` this door wrote) is told
   *  the tool list may have changed, then each action of its key that moved while
   *  it was away, from the store: through either door. */
  it("tells a resumed 2025-era stream what moved while it was away, on each door", async () => {
    const record = doorRecord();
    const moved = {
      schema_version: 1, action_ref: 'mcpact_moved', run_id: 'run-1', principal_id: record.token_id,
      tool_name: 'work.create', kind: 'raw_op', status: 'completed', status_message: 'Done.',
      approval_round: 1, created_at: 1_000, updated_at: 2_000, revision: 3,
    };
    const mcpActionStore = {
      subscribe: vi.fn(() => () => undefined),
      listOwned: vi.fn(async (principal_id: string) => (principal_id === record.token_id ? [moved] : [])),
    };
    const bundle = composeDefined({
      executeDeps: makeExecuteDeps({
        contractOverlay: { isContractLive: vi.fn(() => true) } as any,
        mcpActionStore: mcpActionStore as any,
      }),
      inboundTokenStore: storeWith(record),
    });
    for (const [door, token] of [
      ['network', INBOUND_BEARER],
      ['local', bundle.localMcpDeps.principalForSavedKey(record.token_id)],
    ] as const) {
      const frames: Array<{ frame: { method: string; params?: Record<string, unknown> }; id: string | undefined }> = [];
      const deps = door === 'network' ? bundle.mcpHttpDeps : bundle.localMcpDeps;
      const stream = deps.subscriptions.openLegacy({
        token, lastEventId: 'r1.1500', send: (frame, id) => { frames.push({ frame, id }); },
      });
      expect(stream.cursor, door).toMatch(/^r1\.\d+$/);
      for (let i = 0; i < 50 && frames.length < 2; i += 1) await new Promise((tick) => setTimeout(tick, 5));
      expect(frames.map(({ frame, id }) => [frame.method, frame.params?.action_ref, id]), door).toEqual([
        ['notifications/tools/list_changed', undefined, undefined],
        ['notifications/recued/action-status', 'mcpact_moved', 'r1.2000.3.mcpact_moved'],
      ]);
      stream.close();
    }
    // A fresh stream is not told the list changed.
    const fresh: string[] = [];
    bundle.mcpHttpDeps.subscriptions.openLegacy({ token: INBOUND_BEARER, send: (frame) => { fresh.push(frame.method); } }).close();
    expect(fresh).toEqual([]);
  });
});
