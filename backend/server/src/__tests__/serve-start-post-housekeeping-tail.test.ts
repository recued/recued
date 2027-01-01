import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { stripSourceComments } from './helpers/source-guards.js';

const tailMocks = vi.hoisted(() => ({
  startRetentionPruners: vi.fn(),
  startDdnsUpdatePoller: vi.fn(),
  startHostnameReconciliationRunner: vi.fn(),
  logBootBanner: vi.fn(),
  installShutdown: vi.fn(),
}));

vi.mock('../serve/start-retention-pruners.js', () => ({
  startRetentionPruners: tailMocks.startRetentionPruners,
}));

vi.mock('../serve/start-ddns-update-poller.js', () => ({
  startDdnsUpdatePoller: tailMocks.startDdnsUpdatePoller,
}));

vi.mock('../serve/start-hostname-reconciliation-runner.js', () => ({
  startHostnameReconciliationRunner: tailMocks.startHostnameReconciliationRunner,
}));

vi.mock('../serve/log-boot-banner.js', () => ({
  logBootBanner: tailMocks.logBootBanner,
}));

vi.mock('../serve/install-shutdown.js', () => ({
  installShutdown: tailMocks.installShutdown,
}));

import {
  startPostHousekeepingTail,
  type StartPostHousekeepingTailOptions,
} from '../serve/start-post-housekeeping-tail.js';
import { SERVER_VERSION } from '../server-version.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..', '..', '..');
const startPostHousekeepingTailPath = join(
  repoRoot,
  'backend/server/src/serve/start-post-housekeeping-tail.ts',
);
const startPostListenerRuntimePath = join(
  repoRoot,
  'backend/server/src/serve/start-post-listener-runtime.ts',
);
const startListenerExposureRuntimePath = join(
  repoRoot,
  'backend/server/src/serve/start-listener-exposure-runtime.ts',
);

beforeEach(() => {
  tailMocks.startRetentionPruners.mockReset();
  tailMocks.startDdnsUpdatePoller.mockReset();
  tailMocks.startHostnameReconciliationRunner.mockReset();
  tailMocks.logBootBanner.mockReset();
  tailMocks.installShutdown.mockReset();
  tailMocks.installShutdown.mockReturnValue({ tag: 'installed-shutdown' });
});

const makeOptions = (
  overrides: Partial<StartPostHousekeepingTailOptions> = {},
): StartPostHousekeepingTailOptions =>
  ({
    dbPath: '/tmp/server.db',
    runtimeConfig: { get: vi.fn() },
    backgroundServices: { register: vi.fn(), stopAll: vi.fn() },
    storage: {
      db: { tag: 'db' },
      manifests: { size: vi.fn(() => 34) },
      recipeStore: { size: vi.fn(() => 12) },
      // ⚠ Mirrors the real PairingManager surface the banner reads. A stub
      // narrower than its subject makes the caller look safe: this one had
      // only getCode(), so adding the TTL read crashed here rather than in
      // a type error.
      pairing: { getCode: vi.fn(() => 'PAIR-CODE'), timeRemaining: vi.fn(() => 900_000) },
      recoveryKeyCheck: { exists: vi.fn(() => false) },
      auditRetention: { tag: 'audit-retention' },
      s2sPreviewStoreRef: { tag: 's2s-preview-store' },
      correctionEventsStoreRef: { tag: 'correction-events-store' },
      fileStack: { disposeAll: vi.fn() },
    },
    app: {
      llmConfig: { slot_1: { provider: 'openai', model: 'gpt-4.1' } },
      executionCaseLifecycle: { finalizeTurn: vi.fn() },
      sharedStoreRef: { tag: 'shared-store' },
      chatInboundTokenStoreRef: { tag: 'inbound-token-store' },
    },
    collection: {
      calendarStack: { disposeAll: vi.fn() },
    },
    cloudBaseUrl: 'https://cloud.test',
    getSigningIdentity: vi.fn(() => ({ tag: 'identity' })),
    lifecycle: { install: vi.fn(), markBooted: vi.fn() },
    cascade: { close: vi.fn() },
    server: { port: 4747, close: vi.fn(async () => undefined) },
    webclientServed: true,
    ...overrides,
  }) as unknown as StartPostHousekeepingTailOptions;

describe('startPostHousekeepingTail', () => {
  it('D-173 D10 — passes the Reception inbox cleanup when its stores are there, and none otherwise', () => {
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, storage: { ...options.storage, intakeFormSubmissionStoreRef: { deleteUnresolved: () => false },
      checkpointStore: { list: async () => [] }, db: { exec: () => undefined, prepare: () => ({ run: () => ({ changes: 0 }), all: () => [], get: () => undefined }),
        transaction: (fn: () => unknown) => fn } } } as unknown as StartPostHousekeepingTailOptions);
    const args = tailMocks.startRetentionPruners.mock.calls.at(-1)![0] as { receptionInboxCleanup?: unknown };
    expect(typeof args.receptionInboxCleanup).toBe('function');
    tailMocks.startRetentionPruners.mockClear();
    startPostHousekeepingTail(makeOptions());
    expect(tailMocks.startRetentionPruners.mock.calls.at(-1)![0]).not.toHaveProperty('receptionInboxCleanup');
  });

  it('D-410 ruling 23, step 23a — passes the decisions store and the warehouse bus: an expired approval ends its knot', () => {
    const runDecisionStore = { tag: 'run-decision-store' };
    const warehouseBus = { tag: 'warehouse-bus' };
    // Step 23b — and the workflow store, whose workflow the expired run's outcome names.
    const workflowStore = { tag: 'workflow-store' };
    // Step 23c — and the workflows' states, for the expired run's knot and the hourly sweep.
    const workflowStates = { tag: 'workflow-states' };
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, app: { ...options.app, warehouseBus }, workflowStates,
      storage: { ...options.storage, runDecisionStore, workflowStore } } as unknown as StartPostHousekeepingTailOptions);
    expect(tailMocks.startRetentionPruners).toHaveBeenCalledWith(expect.objectContaining({
      runDecisions: runDecisionStore, warehouseBus, workflows: workflowStore, workflowStates }));
  });

  it('passes the colleagues\' asks: a call held for one who wrote back is kept while their ask is open (2026-12-25)', () => {
    const ownerCheckPersonAskStore = { tag: 'colleague-asks' };
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, storage: { ...options.storage, ownerCheckPersonAskStore } } as unknown as StartPostHousekeepingTailOptions);
    expect(tailMocks.startRetentionPruners).toHaveBeenCalledWith(expect.objectContaining({ colleagueAsks: ownerCheckPersonAskStore }));
  });

  it('passes the engagement store and the plan store, whose cleanups had no caller', () => {
    const engagementStoreRef = { tag: 'engagement-store' };
    const recuedPlanStore = { tag: 'plan-store' };
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, app: { ...options.app, engagementStoreRef },
      storage: { ...options.storage, recuedPlanStore } } as unknown as StartPostHousekeepingTailOptions);
    expect(tailMocks.startRetentionPruners).toHaveBeenCalledWith(expect.objectContaining({
      engagementLedger: engagementStoreRef, recuedPlanStore }));
  });

  it('D-403 — passes the Records receipts\' and the occurrence ledgers\' passes over the database, and none without one', () => {
    startPostHousekeepingTail(makeOptions());
    const args = tailMocks.startRetentionPruners.mock.calls.at(-1)![0] as Record<string, { pruneBatch?: unknown } | undefined>;
    expect(typeof args.recordsReceipts?.pruneBatch).toBe('function');
    expect(typeof args.occurrenceLedgers?.pruneBatch).toBe('function');
    // D-443 (2026-12-31) — and the one over the passwords and keys in the run log's older entries.
    expect(typeof (args.commitSecrets as { hideBatch?: unknown } | undefined)?.hideBatch).toBe('function');
    tailMocks.startRetentionPruners.mockClear();
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, storage: { ...options.storage, db: undefined } } as unknown as StartPostHousekeepingTailOptions);
    const without = tailMocks.startRetentionPruners.mock.calls.at(-1)![0];
    expect(without).not.toHaveProperty('recordsReceipts');
    expect(without).not.toHaveProperty('occurrenceLedgers');
    expect(without).not.toHaveProperty('commitSecrets');
  });

  it('D-201 — passes the webhook delivery store, whose retention had no caller', () => {
    const webhookDeliveryStoreRef = { tag: 'webhook-delivery-store' };
    const options = makeOptions();
    startPostHousekeepingTail({ ...options, app: { ...options.app, webhookDeliveryStoreRef } } as unknown as StartPostHousekeepingTailOptions);
    expect(tailMocks.startRetentionPruners).toHaveBeenCalledWith(expect.objectContaining({ webhookDeliveryStore: webhookDeliveryStoreRef }));
  });

  it('runs retention, DDNS, hostname reconciliation, banner, then shutdown with the preserved live handles', () => {
    const order: string[] = [];
    tailMocks.startRetentionPruners.mockImplementation(() => {
      order.push('retention');
    });
    tailMocks.startDdnsUpdatePoller.mockImplementation(() => {
      order.push('ddns');
    });
    tailMocks.startHostnameReconciliationRunner.mockImplementation(() => {
      order.push('hostname');
    });
    tailMocks.logBootBanner.mockImplementation(() => {
      order.push('banner');
    });
    tailMocks.installShutdown.mockImplementation(() => {
      order.push('shutdown');
      return { tag: 'installed-shutdown' };
    });
    const options = makeOptions();

    const result = startPostHousekeepingTail(options);

    expect(result).toEqual({ tag: 'installed-shutdown' });
    expect(order).toEqual(['retention', 'ddns', 'hostname', 'banner', 'shutdown']);
    expect(tailMocks.startRetentionPruners).toHaveBeenCalledWith({
      backgroundServices: options.backgroundServices,
      runtimeConfig: options.runtimeConfig,
      auditRetention: options.storage.auditRetention,
      s2sPreviewStore: options.storage.s2sPreviewStoreRef,
      correctionEventsStore: options.storage.correctionEventsStoreRef,
      mcpRecipeCallbackStore: options.app.sharedStoreRef,
      mcpRecipeCallbackTokenStore: options.app.chatInboundTokenStoreRef,
      checkpointStore: options.storage.checkpointStore,
      auditLog: options.storage.auditLog,
      executionCaseLifecycle: options.app.executionCaseLifecycle,
      notificationBlock: options.notificationBlock,
      // D-403 (2026-11-28) — with a database, the two ledgers' passes.
      recordsReceipts: expect.objectContaining({ pruneBatch: expect.any(Function) }),
      occurrenceLedgers: expect.objectContaining({ pruneBatch: expect.any(Function) }),
      commitSecrets: { hideBatch: expect.any(Function) },
    });
    expect(tailMocks.startDdnsUpdatePoller).toHaveBeenCalledWith({
      db: options.storage.db,
      backgroundServices: options.backgroundServices,
      cloudBaseUrl: options.cloudBaseUrl,
      getSigningIdentity: options.getSigningIdentity,
    });
    expect(tailMocks.startHostnameReconciliationRunner).toHaveBeenCalledWith({
      db: options.storage.db,
      backgroundServices: options.backgroundServices,
    });
    expect(tailMocks.logBootBanner).toHaveBeenCalledWith({
      version: SERVER_VERSION,
      port: 4747,
      webclientServed: true,
      dbPath: '/tmp/server.db',
      recipeCount: 12,
      llmConfig: options.app.llmConfig,
      pairingCode: 'PAIR-CODE',
      // Formatted by the CALLER: log-boot-banner imports nothing, and a local
      // copy of this formatter is what let it hard-code '15 min' while
      // `recued pair` printed the real window on the same machine.
      pairingTtlLabel: '15 min',
      notEnrolled: true,
      // Read from the dispatch seam's own `isAutoPiiDisabled()` so the banner
      // cannot disagree with what execution actually does. `false` here because
      // the suite runs without `RECUED_AUTO_PII` set — the exact-object
      // assertion is what makes a silently-dropped field fail rather than pass.
      autoPiiDisabled: false,
    });
    expect(tailMocks.installShutdown).toHaveBeenCalledWith({
      lifecycle: options.lifecycle,
      backgroundServices: options.backgroundServices,
      fileStack: options.storage.fileStack,
      calendarStack: options.collection.calendarStack,
      cascade: options.cascade,
      server: options.server,
      db: options.storage.db,
    });
  });

  it('clears a recorded failed start once the server is listening', async () => {
    // `recued status` shows the last failed start until a start gets this far
    // (`cli/last-start-error.ts`); a stale one would blame a server that is up.
    const { mkdtempSync, rmSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const lastStart = await import('../cli/last-start-error.js');
    const realm = mkdtempSync(join(tmpdir(), 'tail-last-start-'));
    try {
      const dbPath = join(realm, 'recued-server.db');
      lastStart.resetLastStartErrorForTests();
      lastStart.recordLastStartError(dbPath, { at: 1, version: 'v', message: 'an earlier start failed' });
      expect(lastStart.readLastStartError(dbPath)).not.toBeNull();

      startPostHousekeepingTail(makeOptions({ dbPath }));

      expect(lastStart.readLastStartError(dbPath)).toBeNull();
    } finally {
      lastStart.resetLastStartErrorForTests();
      rmSync(realm, { recursive: true, force: true });
    }
  });

  it('keeps banner enrollment status false without a recovery-key store', () => {
    const options = makeOptions({
      storage: {
        ...makeOptions().storage,
        recoveryKeyCheck: undefined,
      },
    });

    startPostHousekeepingTail(options);

    expect(tailMocks.logBootBanner).toHaveBeenCalledWith(
      expect.objectContaining({ notEnrolled: false }),
    );
  });

  it('registers update boot reconciliation so shutdown drains its persistence work', async () => {
    let releaseReconcile: (() => void) | undefined;
    const reconcileDone = new Promise<void>((resolve) => {
      releaseReconcile = resolve;
    });
    const register = vi.fn();
    const runUpdateBootReconcile = vi.fn(() => reconcileDone);
    const options = makeOptions({
      backgroundServices: {
        register,
        stopAll: vi.fn(),
      } as unknown as StartPostHousekeepingTailOptions['backgroundServices'],
      runUpdateBootReconcile,
    });

    startPostHousekeepingTail(options);

    expect(runUpdateBootReconcile).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledOnce();
    const service = register.mock.calls[0]?.[0] as {
      name: string;
      kind: string;
      stop: () => Promise<void> | void;
    };
    expect(service).toMatchObject({
      name: 'update-boot-reconcile',
      kind: 'emitter',
    });

    let stopped = false;
    const stopping = Promise.resolve(service.stop()).then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);

    releaseReconcile?.();
    await stopping;
    expect(stopped).toBe(true);
  });

  it('contains a failed best-effort update boot reconciliation during drain', async () => {
    const register = vi.fn();
    const options = makeOptions({
      backgroundServices: {
        register,
        stopAll: vi.fn(),
      } as unknown as StartPostHousekeepingTailOptions['backgroundServices'],
      runUpdateBootReconcile: vi.fn(async () => {
        throw new Error('reconcile failed');
      }),
    });

    startPostHousekeepingTail(options);

    const service = register.mock.calls[0]?.[0] as {
      stop: () => Promise<void> | void;
    };
    await expect(service.stop()).resolves.toBeUndefined();
  });
});

describe('start-post-housekeeping-tail source boundary', () => {
  it('keeps post-housekeeping tail orchestration behind post-listener runtime', () => {
    const bridgeSource = readFileSync(startListenerExposureRuntimePath, 'utf8');
    const runtimeSource = readFileSync(startPostListenerRuntimePath, 'utf8');

    expect(bridgeSource).toMatch(/start-post-listener-runtime\.js/);
    expect(runtimeSource).toMatch(/start-post-housekeeping-tail\.js/);
    expect(runtimeSource).toMatch(/startPostHousekeepingTail\(\{/);
  });

  it('keeps retention, DDNS, hostname reconciliation, banner, and shutdown ordered in the tail helper', () => {
    const source = readFileSync(startPostHousekeepingTailPath, 'utf8');
    const retentionIndex = source.indexOf('startRetentionPruners({');
    const ddnsIndex = source.indexOf('startDdnsUpdatePoller({');
    const hostnameIndex = source.indexOf('startHostnameReconciliationRunner({');
    const bannerIndex = source.indexOf('logBootBanner({');
    const shutdownIndex = source.indexOf('installShutdown({');

    expect(retentionIndex).toBeGreaterThanOrEqual(0);
    expect(ddnsIndex).toBeGreaterThan(retentionIndex);
    expect(hostnameIndex).toBeGreaterThan(ddnsIndex);
    expect(bannerIndex).toBeGreaterThan(hostnameIndex);
    expect(shutdownIndex).toBeGreaterThan(bannerIndex);
  });

  it('keeps the tail helper focused after housekeeping startup', () => {
    const source = readFileSync(startPostHousekeepingTailPath, 'utf8');

    expect(source).toMatch(/startRetentionPruners/);
    expect(source).toMatch(/startDdnsUpdatePoller/);
    expect(source).toMatch(/startHostnameReconciliationRunner/);
    expect(source).toMatch(/logBootBanner/);
    expect(source).toMatch(/installShutdown/);
    expect(stripSourceComments(source)).not.toMatch(/startHousekeepingStartup/);
    expect(stripSourceComments(source)).not.toMatch(/composeServeExposure|composeServeLifecycle/);
    expect(stripSourceComments(source)).not.toMatch(/startBootRecoveryAndAdapters/);
    expect(stripSourceComments(source)).not.toMatch(/composeSchedulers|composeHousekeepingScheduler/);
    expect(stripSourceComments(source)).not.toMatch(/createServerHandlerSet|createProductionPathListenerCoordinator/);
  });
});
