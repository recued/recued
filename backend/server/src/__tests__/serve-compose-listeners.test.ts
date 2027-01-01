import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { createInstanceStore } from '../collections/instance-store.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuditLogStore, createInMemoryCollection, type ActivityEntry, type AuditEntry } from '@recued/storage';
import { createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk, type RemoteChannel, type UiNotificationEvent } from '@recued/notification';

import { mcpGeneratedPackSlug } from '@recued/ingredient-authoring';
import type { ResolvedLanAddress } from '../network/resolve-lan-address.js';
import type { MailUpsertContext } from '../collections/mail/mail-collection.js';
import { mailHeaderMap, type CanonicalMessage } from '../collections/mail/provider.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { createDiskRoomMonitor } from '../storage/disk-room.js';
import { handleWorkEntityCommitmentReopen, type WorkEntityCrudRpcDeps } from '../work-entity-crud-handler.js';

const listenerMocks = vi.hoisted(() => {
  const coordinator = {
    apply: vi.fn(),
    status: vi.fn(() => [
      {
        listener: 'lan',
        listening: true,
        port: 4711,
        bind_address: '192.168.1.10',
      },
    ]),
    stop: vi.fn(async () => undefined),
  };
  const handlerSet = {
    handlers: { health: vi.fn() },
    upgradeHandlers: { ws: vi.fn() },
    legacyAliases: [{ kind: 'exact', path: '/auth/pair', role: 'ws' }],
    rootHandler: vi.fn(),
    // Offline-pairing convenience — the LAN bare-`/` handler. Present on the
    // real `ServerHandlerSet` when a webclient bundle loaded; `composeListeners`
    // threads it onto the coordinator via a conditional spread. (Replaces the
    // stale `webclientHandler` field — R26.2 Delta 3 moved the webclient bundle
    // handler into `handlers.webclient`; it is no longer a top-level slot.)
    lanRootHandler: vi.fn(),
    wsHandle: {
      clientCount: vi.fn(() => 3),
      bridgeDispatcher: { tag: 'live-bridge-dispatcher' },
    },
    close: vi.fn(),
  };
  const certChain = { kind: 'cert-chain' };
  return {
    coordinator,
    handlerSet,
    certChain,
    connectionWebhookListener: vi.fn(),
    composeWebhookListeners: vi.fn(async () => ({
      connectionWebhookListener: vi.fn(),
    })),
    createServerHandlerSet: vi.fn(() => handlerSet),
    // Annotated with the real return type so an OPTIONAL field (today
    // `override_ignored`) can be supplied by a test without the inferred
    // literal type rejecting it.
    resolveLanAddress: vi.fn((): ResolvedLanAddress => ({
      address: '192.168.1.10',
      bind_address: '0.0.0.0',
      source: 'detected',
      candidates: [{ address: '192.168.1.10', iface: 'en0' }],
    })),
    // Mocked so unit tests neither read this host's routing table nor spawn
    // a `route` subprocess — and so the hint's arrival at the resolver is an
    // assertion rather than whatever the machine happens to answer.
    readDefaultRouteGateway: vi.fn(() => '192.168.1.1'),
    createCertChainHolder: vi.fn(() => certChain),
    createProductionPathListenerCoordinator: vi.fn(() => coordinator),
    reconcileInstalledPacksOnBoot: vi.fn(async () => ({ entries: [], updated: 0, held: 0 })),
    checkInstalledManifestsOnBoot: vi.fn(() => []),
    notifyUnrunnablePacks: vi.fn(async () => true),
  };
});

vi.mock('../composition/bin/wire-webhook-listeners.js', () => ({
  composeWebhookListeners:
    listenerMocks.composeWebhookListeners,
}));

vi.mock('../server.js', () => ({
  createServerHandlerSet: listenerMocks.createServerHandlerSet,
}));

/** D-201 Slice 10Z — the sweep of unsettled webhook creates, as composed. */
const sweepMocks = vi.hoisted(() => {
  const runtime = {
    start: vi.fn(),
    stop: vi.fn(async () => undefined),
    runOnce: vi.fn(async () => undefined),
  };
  return { runtime, create: vi.fn(() => runtime) };
});
vi.mock('../webhook-unsettled-create-sweep.js', () => ({
  createWebhookUnsettledCreateSweepRuntime: sweepMocks.create,
}));
// D-201 Slice 10AN — what the sweep's pass is given.
const refusalMocks = vi.hoisted(() => ({ setAgain: vi.fn(async () => 0) }));
vi.mock('../webhook-refusal-run.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../webhook-refusal-run.js')>()),
  setRefusedSecretsAgain: refusalMocks.setAgain,
}));

vi.mock('../network/resolve-lan-address.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../network/resolve-lan-address.js')>()),
  resolveLanAddress: listenerMocks.resolveLanAddress,
}));

vi.mock('../network/read-default-route-gateway.js', () => ({
  readDefaultRouteGateway: listenerMocks.readDefaultRouteGateway,
}));

vi.mock('@recued/server-tls', () => ({
  createCertChainHolder: listenerMocks.createCertChainHolder,
  DEFAULT_PUBLIC_PORT: 443,
}));

vi.mock('../network/path-listener-coordinator.js', () => ({
  createProductionPathListenerCoordinator:
    listenerMocks.createProductionPathListenerCoordinator,
}));

vi.mock('../pack-reconciliation.js', () => ({
  reconcileInstalledPacksOnBoot: listenerMocks.reconcileInstalledPacksOnBoot,
}));

// The real dispatcher, recorded, so a case can drive the one composition built.
vi.mock('../composition/bin/wire-inbound-answer-dispatcher.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../composition/bin/wire-inbound-answer-dispatcher.js')>();
  return { ...actual, composeInboundAnswerDispatcher: vi.fn(actual.composeInboundAnswerDispatcher) };
});

vi.mock('../ingredient-authoring/installed-manifest-boot-check.js', () => ({
  checkInstalledManifestsOnBoot: listenerMocks.checkInstalledManifestsOnBoot,
  notifyUnrunnablePacks: listenerMocks.notifyUnrunnablePacks,
}));

import {
  composeListeners,
  type ComposeListenersOptions,
} from '../serve/compose-listeners.js';
import { composeInboundAnswerDispatcher } from '../composition/bin/wire-inbound-answer-dispatcher.js';
import { makeReceptionHandlers, type ReceptionRpcDeps } from '../reception-rpc-handler.js';
import { browserSecrets } from '../bridges/browser-secrets.js';
import { D165_CONTRACT_SCHEMA, RECUED_BUILTIN_SOURCE_ID, type RecipeDefinition } from '@recued/contracts';
import { createContractStore } from '../storage/contract-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { recordPackInventory } from '../pack-inventory.js';
import { createWebhookIngressStore } from '../storage/webhook-ingress-store.js';
import { createWebhookDeliveryStore } from '../storage/webhook-delivery-store.js';
import { createWebhookConsumerStore } from '../storage/webhook-consumer-store.js';
import { createConnectionStore } from '../storage/connection-store.js';
import { createOwnerCheckPersonAskStore } from '../storage/owner-check-person-store.js';
import { createOwnerCheckTestStore } from '../storage/owner-check-test-store.js';
import { createChatStore, ensureChatSchema } from '../storage/chat-store.js';
import { ensureHousekeepingSchema } from '../housekeeping/schema.js';
import { createChatTurnQueueStore } from '../storage/chat-turn-queue-store.js';
import { createNoticeConversationOpener } from '../chat-notices.js';
import { createEmailCloseDay } from '../email-close-day.js';
import { createVaultStateBus } from '../vault-state-bus.js';
import { createChatOrchestrator } from '../chat-orchestrator.js';
import type { Lifecycle } from '../lifecycle/index.js';
import { createLifecycleStateMachine, type LifecycleStateMachine } from '../lifecycle/lifecycle-state.js';
import type { ChatRpcDeps } from '../chat-handler.js';
import type { CalendarWriteDeps } from '../chat-tool-handlers.js';
import { encodeAuthForStorage } from '../connection-handler.js';
import {
  createWebhookPrefixedPositiveDecimalIdCodec,
} from '../webhook-prefixed-positive-decimal-id-codec.js';
import {
  webhookPrefixedPositiveDecimalRegistrationRemoteIdProfilePreset,
} from '../webhook-shared-profile-parser-presets.js';
import { webhookProfile } from '@recued/contracts';
import { ownerCheckDefinitionHash, type OwnerCheck, type StoredOwnerCheckTest } from '@recued/contracts';
import { createRuntimeConfigStore } from '@recued/config';
import { createRecipeStore } from '../recipe-store.js';
import { createDishStore } from '../dish-store.js';
import { createDish, type DishHandlerDeps } from '../dish-handler.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { createEventTriggersStore } from '../triggers/store.js';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { createMailWorkStore } from '../storage/mail-work-store.js';
import { createPreapprovalCodec } from '../storage/preapproval-codec.js';
import type { AiAutomationAsksApproval } from '../ai-automation/asks-rpc-handler.js';
import { createPayoutLedgerStore } from '../storage/payout-ledger-store.js';
import { createSchedule, type ScheduleHandlerDeps } from '../schedule-handler.js';
import { createScheduleStore } from '../schedule-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../storage/work-entity-store.js';
import { createWorkEntityDispatchers } from '../work-entity-ingredients.js';
import { createWorkEntityResolver } from '../work-entity-resolver.js';
import { createMailChatDoorStore } from '../storage/mail-chat-door-store.js';
import { createMailChatConversations } from '../mail-chat-door/conversations.js';
import { bundledPacksShippingRecipe } from '../bundled-pack-source.js';
import {
  createPublicAddressService,
  createSqlitePublicAddressStore,
  type PublicHostnameRow,
} from '../public-address.js';
import { createHostnameRegistryStore } from '../storage/hostname-registry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..', '..', '..', '..');
const telegramRemoteIdPreset =
  webhookPrefixedPositiveDecimalRegistrationRemoteIdProfilePreset(
    'telegram.bot-webhook.v1',
  );
if (telegramRemoteIdPreset === null) {
  throw new Error('Telegram registration remote-id test preset is unavailable');
}
const telegramRemoteIdCodec = createWebhookPrefixedPositiveDecimalIdCodec(
  telegramRemoteIdPreset.codec,
);
const telegramTestRemoteId = telegramRemoteIdCodec.format('123456');
if (telegramTestRemoteId === null) {
  throw new Error('Telegram registration remote-id test fixture is invalid');
}
const listenerContextPath = join(
  repoRoot,
  'backend/server/src/serve/compose-listeners.ts',
);

const resetListenerMocks = (): void => {
  listenerMocks.coordinator.apply.mockReset();
  listenerMocks.coordinator.status.mockReset();
  listenerMocks.coordinator.status.mockReturnValue([
    {
      listener: 'lan',
      listening: true,
      port: 4711,
      bind_address: '192.168.1.10',
    },
  ]);
  listenerMocks.coordinator.stop.mockReset();
  listenerMocks.coordinator.stop.mockResolvedValue(undefined);
  listenerMocks.handlerSet.close.mockReset();
  listenerMocks.handlerSet.wsHandle.clientCount.mockReset();
  listenerMocks.handlerSet.wsHandle.clientCount.mockReturnValue(3);
  listenerMocks.composeWebhookListeners.mockReset();
  listenerMocks.composeWebhookListeners.mockResolvedValue({
    connectionWebhookListener: listenerMocks.connectionWebhookListener,
  });
  listenerMocks.createServerHandlerSet.mockReset();
  listenerMocks.createServerHandlerSet.mockReturnValue(listenerMocks.handlerSet);
  listenerMocks.resolveLanAddress.mockReset();
  listenerMocks.resolveLanAddress.mockReturnValue({
    address: '192.168.1.10',
    bind_address: '0.0.0.0',
    source: 'detected',
    candidates: [{ address: '192.168.1.10', iface: 'en0' }],
  });
  listenerMocks.readDefaultRouteGateway.mockReset();
  listenerMocks.readDefaultRouteGateway.mockReturnValue('192.168.1.1');
  listenerMocks.createCertChainHolder.mockReset();
  listenerMocks.createCertChainHolder.mockReturnValue(listenerMocks.certChain);
  listenerMocks.createProductionPathListenerCoordinator.mockReset();
  listenerMocks.createProductionPathListenerCoordinator.mockReturnValue(
    listenerMocks.coordinator,
  );
  listenerMocks.reconcileInstalledPacksOnBoot.mockReset();
  listenerMocks.reconcileInstalledPacksOnBoot.mockResolvedValue({
    entries: [],
    updated: 0,
    held: 0,
  });
  listenerMocks.checkInstalledManifestsOnBoot.mockReset();
  listenerMocks.checkInstalledManifestsOnBoot.mockReturnValue([]);
  listenerMocks.notifyUnrunnablePacks.mockReset();
  listenerMocks.notifyUnrunnablePacks.mockResolvedValue(true);
};

// D-173 INT-3 — `composeListeners` eagerly builds the SQLite-backed
// reception-inbox subview store off `storage.db` (compose-listeners.ts:398),
// so the harness must supply a REAL per-pair db (production always opens one —
// `compose-storage-context.ts` types `db: Database.Database`, non-optional —
// so a real in-memory handle matches prod and the eager `ensureSchema` runs as
// it does at boot). A bare `undefined` mock was the test-harness gap that broke
// these once the eager build landed. One handle per test, closed in afterEach.
let storageDb: Database.Database;

beforeEach(() => {
  resetListenerMocks();
  storageDb = new Database(':memory:');
});

afterEach(() => {
  storageDb.close();
});

const makeOptions = (
  overrides: Record<string, unknown> = {},
): ComposeListenersOptions => ({
  port: 1234,
  webhooksEnabled: true,
  storage: {
    db: storageDb,
    // D-403 — a disk with room, so nothing here is held; its timer is started and stopped with the listeners.
    diskRoom: createDiskRoomMonitor({ path: '/data', freeBytes: () => 50 * 1024 ** 3 }),
    pairing: { tag: 'pairing' },
    serverInstanceId: 'server-instance-1',
    pairedInstances: { tag: 'paired-instances' },
    recoveryKeyCheck: { tag: 'recovery-key-check' },
    auditLog: undefined,
    fileStack: undefined,
    workEntityStoreRef: undefined,
    formResponseStoreRef: undefined,
    s2sPreviewStoreRef: undefined,
    // Every compose reads the installed manifests (the triggers' vendor registry, the boot pack check): none.
    localManifestStore: { tag: 'local-manifest-store', listManifests: () => [] },
    draftStore: { tag: 'draft-store' },
    recipeStore: { tag: 'recipe-store' },
    hostnameRegistryStore: { tag: 'hostname-registry-store' },
    // Always present in a real boot (`StorageContext.recordsStore` is required). Composing reads only
    // `retainerLedger` from it (Billable Hours' retainers); every other use is a call made later.
    recordsStore: { tag: 'records-store' },
    // Real, over no hostnames: every link reads `RECUED_PUBLIC_BASE_URL` live
    // through it, as in production.
    publicAddress: createPublicAddressService({
      configured: () => process.env.RECUED_PUBLIC_BASE_URL,
      hostnames: { list: () => [] },
      store: createSqlitePublicAddressStore(storageDb),
    }),
    checkpointStore: undefined,
    eventBus: undefined,
    // D-348 — the rule store whose changes composition fans onto the bus for Live control.
    // Recording, as above: composition registers its listener once.
    // D-409 slice 3 — an automation's "Turn off" also ends the rule the learner made for its runs.
    chainRuleStore: { onChange: vi.fn(() => () => undefined), endForTurnOff: vi.fn(() => undefined) },
  },
  app: {
    // Always present in a real boot: what a file's arrival starts listens to it from the first moment (D-427 § 3.5).
    warehouseBus: createWarehouseEventBus(),
    authDeps: undefined,
    llmManager: undefined,
    cacheDeps: undefined,
    sharedDeps: undefined,
    annotationDeps: undefined,
    annotationStoreRef: undefined,
    enrichmentStoreRef: undefined,
    enrichmentCascadeRef: undefined,
    connectionStoreRef: undefined,
    contactStoreRef: undefined,
    chatDeps: undefined,
    workEntityCrudDepsRef: { current: null },
    calendarWriteDepsRef: { current: null },
    keys: undefined,
  },
  collection: {
    collectionRegistry: { tag: 'collection-registry' },
    watcherDispatcher: { tag: 'watcher-dispatcher' },
    calendarStack: undefined,
    mailStack: undefined,
    // D-315 §5 — the fact events held since the mailboxes started, which
    // composition opens once the triggers can hear them. ⚠ It RECORDS: an
    // opener that no-ops cannot tell "opened" from "never opened".
    mailFactEvents: { open: vi.fn(async () => {}) },
    // D-124 — the new mail's events a boot scan emitted before the dispatcher
    // subscribed: sealed as it composes, replayed once. Recording, as above.
    bootEvents: { seal: vi.fn(), replay: vi.fn(async () => {}) },
    // D-318 P23 — the email-approval reply check's holder, bound once the
    // notification block exists. Recording, as above.
    emailAnswerHook: { run: vi.fn(), bind: vi.fn() },
    // D-318 step 2 — the Sent-record proof, started once the notice is bound
    // and stopped at close. Recording, as above.
    mailChatProof: { bindNotify: vi.fn(), bindAdmit: vi.fn(), start: vi.fn(), dispose: vi.fn(async () => undefined) },
    channelDispatchers: undefined,
    oauthClientConfigDeps: undefined,
  },
  execution: {
    // G6 — the boot reconcile + mutation hook read these two members
    // (`recipeStore` is REQUIRED on ExecuteHandlerDeps in production); the
    // watch-manager composer reads `executeDeps.executorConfig.connectionMcp`
    // (mcp-resource poll source), so executeDeps carries its own executorConfig.
    executeDeps: {
      tag: 'execute-deps',
      recipeStore: { listStored: () => [], setOnMutated: () => {} },
      executorConfig: { connectionMcp: undefined },
    },
    executorConfig: {
      connectionApi: undefined,
      manifests: {
        get: vi.fn(() => null),
        slugs: vi.fn(() => []),
      },
    },
  },
  rpc: {
    // D-289 — `composeListeners` publishes the saved-view store into the rpc
    // context BEFORE the listeners start, so a pack installed by the very
    // first request has somewhere to put its views. A double without it threw
    // `publishSavedDataViewStore is not a function` out of composition, which
    // failed 39 of this file's 43 cases at once — none of them about saved
    // views. ⚠ It RECORDS rather than no-ops: a setter whose double forgets
    // the value cannot tell "published the store" from "published nothing".
    publishedSavedDataViewStore: undefined as unknown,
    publishSavedDataViewStore: vi.fn(function (
      this: { publishedSavedDataViewStore: unknown },
      store: unknown,
    ): void {
      // `this` is the rpc object — composition calls it as
      // `rpc.publishSavedDataViewStore(store)`. The literal cannot name itself
      // while it is still being built.
      this.publishedSavedDataViewStore = store;
    }),
    // D-296 — same publish-before-listen shape, for the trigger preview.
    publishTriggerPreview: vi.fn(),
    publishReceptionPairs: vi.fn(),
    // D-304 — the stores a recipe's own state lives in, for the uninstall preview.
    publishRecipeOwnedState: vi.fn(),
    housekeepingRpcDeps: undefined,
    upstreamMergeDeps: undefined,
    contactMergeDeps: undefined,
    engagementHealthDeps: undefined,
    observabilityBundle: {
      recipeListDeps: { tag: 'recipe-list-deps' },
      approvalDeps: { tag: 'approval-deps' },
      eventsDeps: { tag: 'events-deps' },
      auditExportDeps: undefined,
      executionFeedDeps: undefined,
      statusPageDeps: undefined,
    },
  },
  runtimeConfig: undefined,
  bootstrapDeps: undefined,
  scheduleDeps: undefined,
  migrateDeps: undefined,
  pressureDeps: undefined,
  lifecycle: undefined,
  clientTokens: undefined,
  exposureDeps: undefined,
  tlsDomainDeps: undefined,
  tokenRotationEmitter: undefined,
  rotationEngine: undefined,
  passportFetchDeps: undefined,
  proAuthMachine: undefined,
  receptionRpcDeps: undefined,
  receptionPortDeps: undefined,
  mcpHttpDeps: undefined,
  llmGatewayDeps: undefined,
  ...overrides,
}) as unknown as ComposeListenersOptions;

/** A notification block for a test that only needs one to exist. Composing with a block arms the boot sweep
 *  (`recoverPendingAsksOnceRunning`), which calls `recoverPendingAsks` at once when there is no lifecycle.
 *  Five hand-built doubles lacked it, so their tests logged "the sweep after boot failed", a real failure's
 *  words, and passed; a local run shows no console output, so nobody saw it. */
const stubNotificationBlock = (extra: Record<string, unknown> = {}) => ({
  ask: vi.fn(async () => ({ ask_id: 'ask-1' })),
  listOpenAsks: vi.fn(async () => []),
  recoverPendingAsks: vi.fn(async () => undefined),
  ...extra,
});

describe('composeListeners', () => {
  it('starts authentication alerts from the real owner inventory and notification block, honors lock, and stops them with listeners', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const base = makeOptions(); const connections = createConnectionStore(storageDb);
    connections.upsert({ kind: 'api', name: 'work-api', display_name: 'Work API', config_json: '{"base_url":"https://vendor.example.test"}',
      auth_ciphertext: await encodeAuthForStorage({ type: 'bearer', token: 'fixture-token' }, { kind: 'api', name: 'work-api' }),
      enrolled_at: 1, updated_at: 2, health_json: JSON.stringify({ status: 'auth_failed', last_probed_at: Date.now() - 1 }) });
    const events: UiNotificationEvent[] = []; let locked = true;
    const log = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: event => { events.push(event); } })] });
    const result = await composeListeners(makeOptions({ storage: { ...base.storage, auditLog: log },
      app: { ...base.app, connectionStoreRef: connections, isVaultUnlocked: () => !locked },
      execution: { ...base.execution, notificationBlock: block } }));
    try {
      await vi.advanceTimersByTimeAsync(60_000); expect(events).toEqual([]);
      locked = false; await vi.advanceTimersByTimeAsync(60_000);
      expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ kind: 'notification.notify',
        message: expect.objectContaining({ title: expect.stringMatching(/^Recued can't sign in to /), link_url: '#connections/others/review-access/api/work-api' }) });
      const config = listenerMocks.createServerHandlerSet.mock.calls[0] as unknown as [{ connectionDeps: import('../connection-handler.js').ConnectionRpcDeps }];
      const history = await config[0].connectionDeps.authenticationHistory!({ scope: { kind: 'connection', name: 'work-api' } });
      expect(history.incidents).toHaveLength(1); expect(history.incidents[0]).toMatchObject({ status: 'open', group: { connection_names: ['work-api'] } });
      expect(JSON.stringify(history)).not.toContain('fixture-token');
      const worklist = await config[0].connectionDeps.authenticationRepairs!();
      const group = worklist.groups.find(g => g.connection_names.includes('work-api'))!;
      const access = await config[0].connectionDeps.authenticationAccess!.handle({ action: 'authentication_access_preview', selection: { kind: 'group', id: group.id } });
      expect(access).toMatchObject({ action: 'authentication_access_preview', preview: { targets: [{ target: { kind: 'connection', name: 'work-api' }, check: 'api_read' }] } });
      expect(JSON.stringify(access)).not.toContain('fixture-token');
      const instances = createInstanceStore({ db: storageDb });
      instances.upsert({ platform: 'mail', slug: 'borrowed', adapter_type: 'gmail',
        config: { oauth_connection: { type: 'direct_oauth', connection_name: 'work-api' } }, auth_state: 'healthy', last_synced_at: null,
        caps: { read: 'yes', write: 'no', delete: 'no', watch: 'realtime', mirror: 'required', auth: 'oauth', path_style: 'uri' } });
      expect(config[0].connectionDeps.authenticationRepairTargets!('work-api')).toEqual([{ kind: 'collection', platform: 'mail', slug: 'borrowed' }]);
      expect(config[0].connectionDeps.authenticationRepairTargets!('other')).toEqual([]);
      await result.server.close(); connections.upsert({ ...connections.get('api', 'work-api')!, enrolled_at: 3 });
      await vi.advanceTimersByTimeAsync(60_000); expect(events).toHaveLength(1);
    } finally { await result.server.close(); vi.useRealTimers(); }
  });

  it('D-410 slice 8 — a payout that read back different pauses the AI automation that made it and tells the owner', async () => {
    const base = makeOptions();
    const events: UiNotificationEvent[] = [];
    const log = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: (event) => { events.push(event); } })] });
    const dishDeps: DishHandlerDeps = { store: createDishStore(storageDb) };
    const dish = createDish({ store: dishDeps.store }, { recipe_id: 'reply-desk' }).dish;
    dishDeps.store.set({ ...dish, name: 'Front desk', ai_automation: { switched_over: true, grid: { preset: 'balanced' } } });
    const ledger = createPayoutLedgerStore(storageDb);
    const result = await composeListeners(makeOptions({ dishDeps,
      storage: { ...base.storage, auditLog: log, payoutLedgerStore: ledger },
      execution: { ...base.execution, notificationBlock: block } }));
    try {
      const payout_id = ledger.record({ operation_id: 'recued-core/stripe-connect-platform.stripe_api.post_transfers',
        catalog_slug: 'stripe-connect-platform', connection: 'stripe', term: 'pay_out', amount_minor: '99999', currency: 'USD',
        status: 'differs', differs: ['amount'], automation_id: dish.dish_id, actor: 'system', channel: 'reactive' });
      expect(dishDeps.store.get(dish.dish_id)?.ai_automation).toMatchObject({ paused: true, paused_why: { payout_id } });
      await vi.waitFor(() => { expect(events).toHaveLength(1); });
      expect(events[0]).toMatchObject({ kind: 'notification.notify', message: expect.objectContaining({
        title: 'Front desk is paused: a payout read back different', link_url: '#automation/reply-desk' }) });
    } finally { await result.server.close(); }
  });

  it('D-410 slice 4a — hands the server an AI automation\'s asks: their case and kind, and the approval of every ask of one kind', async () => {
    const base = makeOptions();
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: () => undefined })],
      // Every channel ready, so the owner's own setting decides where asks go (slice 4b's What it does reads it).
      readinessProbe: () => true });
    ensureChatSchema(storageDb);
    // What it does reads the server's pauses from a table every server has.
    ensureHousekeepingSchema(storageDb);
    const store = createChatStore(storageDb);
    const selfSignature = { server_kind: 'recued' as const, version: '1', instance_id: 'ask-kind-composition' };
    const orchestrator = createChatOrchestrator({ chatStore: store, selfSignature,
      registry: { list: () => [], listByTier: () => [], getByName: () => null,
        dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} } });
    const chatDeps: ChatRpcDeps = { store, orchestrator, selfSignature };
    const key = new Uint8Array(32).fill(7);
    const blobsRoot = mkdtempSync(join(tmpdir(), 'ask-kind-blobs-'));
    // What the AI automation is composed with (`composeAiAutomation`): the vault key, the Chat, the mail work service's
    // store and blobs, the warehouse's events, and the dishes the execution reads; and what an ask's case is read from:
    // its checkpoint.
    const composedWith = {
      // The mailboxes What it does reads: none.
      collection: { ...base.collection, collectionRegistry: { list: () => [] } },
      storage: { ...base.storage, mailWorkStore: createMailWorkStore(storageDb, createPreapprovalCodec(() => key)) },
      app: { ...base.app, chatDeps, keys: { keyProvider: () => () => key, getSubDEK: () => key }, cacheBlobs: { root: blobsRoot },
        warehouseBus: createWarehouseEventBus() },
      execution: { ...base.execution, notificationBlock: block,
        executeDeps: { ...base.execution.executeDeps, dishStore: createDishStore(storageDb), checkpointStore: { get: () => undefined },
          // A recipe by its id, as the server's store reads it: an automation whose dish has no name is named by its recipe,
          // and the Set up page has a line for each recipe that declares one (slice 4b), a kernel recipe's left out as the
          // recipe list leaves it out.
          recipeStore: { ...base.execution.executeDeps.recipeStore, ids: () => ['reply-desk', 'mail-log', 'kernel-desk'],
            get: (recipe_id: string) => (recipe_id === 'reply-desk' || recipe_id === 'kernel-desk' ? {
              recipe_id, version: 1, ttl: 60, variables: {}, prefetch_steps: [], steps: [],
              metadata: {
                name: recipe_id === 'reply-desk' ? 'Reply Desk' : 'Kernel desk', description: 'Answers customers.',
                author: recipe_id === 'reply-desk' ? 'recued-core' : 'recued', ai_automation: { version: 1 },
              },
              output: { render: [], sidebar: [] },
            } as never : null) } } },
    };
    type ServerConfig = {
      aiAutomationAsks?: AiAutomationAsksApproval; historyDeps?: { findAskAiAutomation?: unknown; findHeldBatchCalls?: unknown };
      aiAutomationCases?: {
        whatItDoes(automation_id: string): Promise<import('@recued/contracts').AiAutomationWhatItDoes | null>;
        setup(): Promise<import('@recued/contracts').AiAutomationSetup>;
      };
    };
    const configOf = (): ServerConfig | undefined =>
      (listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[ServerConfig]>).at(-1)?.[0];
    const result = await composeListeners(makeOptions(composedWith));
    try {
      const config = configOf();
      // Each pending ask is read for its case and kind (`notification.pending_asks`).
      expect(typeof config?.historyDeps?.findAskAiAutomation).toBe('function');
      // D-410 slice 10, part 3 — and a held batch's for each of its calls' cases.
      expect(typeof config?.historyDeps?.findHeldBatchCalls).toBe('function');
      // The approval, over the server's own block and the automation's own log: no ask waits, one the block never
      // made is not approved, and no write is marked.
      const approval = config?.aiAutomationAsks;
      expect(approval).toBeDefined();
      expect(await approval!.waitingAsks()).toEqual([]);
      expect(await approval!.approve('ask-never-made')).not.toBe('answered');
      expect(approval!.markApprovedTogether(['run-never-held'], approval!.groupId())).toBe(0);
      // D-410 slice 4b — and an automation's What it does, read through what the server composes it with (§17.3): the
      // catalogs installed (a lookup whose app is not says so, never that Recued could not read it) and the owner's
      // notification settings (where its asks wait).
      const dishStore = composedWith.execution.executeDeps.dishStore;
      const desk = createDish({ store: dishStore }, { recipe_id: 'reply-desk' }).dish;
      dishStore.set({ ...desk, ai_automation: { switched_over: true, grid: { preset: 'balanced' },
        reach: { lookups: ['recued-core/shopify.order.search'] } } });
      expect((await block.setNotificationChannelMode('email', { approval: true })).ok).toBe(true);
      const what = await config?.aiAutomationCases?.whatItDoes(desk.dish_id);
      const lineOf = (key: string) => what?.sections.flatMap((section) => section.lines).find((each) => each.key === key);
      expect(lineOf('lookups_app')?.text).toBe('It may look up their Shopify orders, but Shopify is not installed, so it cannot.');
      expect(lineOf('lookups_unread')).toBeUndefined();
      expect(lineOf('asks')?.text).toBe('Its asks wait in Approvals and the tray, and reach you by email.');
      expect(lineOf('asks')?.unreadable).toBeUndefined();
      // …and its line on the Set up page, for each recipe the server's store holds that declares one, under its name; the
      // kernel's has none.
      const setup = await config?.aiAutomationCases?.setup();
      expect(setup?.automations.map((line) => [line.recipe_id, line.automation_id, line.name, line.text])).toEqual([
        ['reply-desk', desk.dish_id, 'Reply Desk', '“Reply Desk” is switched on, in rehearsal.'],
      ]);
    } finally {
      await result.server.close();
      rmSync(blobsRoot, { recursive: true, force: true });
    }
    // Without an AI automation the server is handed neither: the method answers that it is not served.
    const bare = await composeListeners(makeOptions());
    try {
      expect(configOf()?.aiAutomationAsks).toBeUndefined();
    } finally { await bare.server.close(); }
  });

  it('reads Chat receive health from the live supervisor and overrides it when paused or locked', async () => {
    const base = makeOptions(); const connectionStore = createConnectionStore(storageDb);
    connectionStore.upsert({ kind: 'notification', name: 'telegram', subtype: 'telegram', display_name: 'Telegram',
      config_json: JSON.stringify({ chat_id: '1', webhook_secret: 'fixture-secret' }),
      auth_ciphertext: Buffer.from(JSON.stringify({ type: 'bearer', token: 'fixture-token' })).toString('base64'),
      enrolled_at: 1, updated_at: 1 });
    ensureChatSchema(storageDb); const store = createChatStore(storageDb);
    const selfSignature = { server_kind: 'recued' as const, version: '1', instance_id: 'health-composition' };
    const orchestrator = createChatOrchestrator({ chatStore: store, selfSignature,
      registry: { list: () => [], listByTier: () => [], getByName: () => null,
        dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} } });
    const chatDeps: ChatRpcDeps = { store, orchestrator, selfSignature };
    let locked = false; let paused = false;
    const result = await composeListeners(makeOptions({ app: { ...base.app, chatDeps, connectionStoreRef: connectionStore,
      isVaultUnlocked: () => !locked, serverState: { isPaused: () => paused } } }));
    try {
      expect(result.messengerIngressSupervisor?.status('telegram', 'telegram')?.state).toBe('webhook');
      expect(chatDeps.messengerReceiveStatus?.('telegram')).toBe('webhook');
      paused = true; expect(chatDeps.messengerReceiveStatus?.('telegram')).toBe('paused');
      locked = true; expect(chatDeps.messengerReceiveStatus?.('telegram')).toBe('locked');
      paused = false; locked = false;
      connectionStore.upsert({ ...connectionStore.get('notification', 'telegram')!, config_json: '{broken', updated_at: 2 });
      await vi.waitFor(() => expect(chatDeps.messengerReceiveStatus?.('telegram')).toBe('invalid'));
      expect(chatDeps.messengerReceiveStatus?.('slack')).toBe('unknown');
    } finally { await result.server.close(); }
  });

  it('D-188 — holds each messenger at the owner\'s pause and lets it run again at Resume, through the pause\'s own hook', async () => {
    // The emergency stop: nothing comes in. The supervisor reads the pause when it reconciles;
    // the hook the toggle calls runs that reconcile beside the work the hook already did. A
    // polled Telegram, so there is a runner to hold. ⚠ It never reaches Telegram: it starts
    // paused, and Resume finds the vault locked (which the reconcile reads first).
    const base = makeOptions(); const connectionStore = createConnectionStore(storageDb);
    connectionStore.upsert({ kind: 'notification', name: 'telegram', subtype: 'telegram', display_name: 'Telegram',
      config_json: JSON.stringify({ chat_id: '1', ingress_mode: 'poll' }),
      auth_ciphertext: Buffer.from(JSON.stringify({ type: 'bearer', token: 'fixture-token' })).toString('base64'),
      enrolled_at: 1, updated_at: 1 });
    let paused = true; let locked = false;
    const applied: boolean[] = [];
    const bootstrapDeps: { onPauseChanged?: (paused: boolean) => Promise<void> } = {
      onPauseChanged: async (next) => { applied.push(next); },
    };
    const result = await composeListeners(makeOptions({ bootstrapDeps,
      app: { ...base.app, connectionStoreRef: connectionStore, isVaultUnlocked: () => !locked,
        serverState: { isPaused: () => paused } } }));
    const state = () => result.messengerIngressSupervisor?.status('telegram', 'telegram')?.state;
    try {
      await vi.waitFor(() => expect(state()).toBe('paused'));
      paused = false; locked = true;
      await bootstrapDeps.onPauseChanged!(false);
      expect(state()).toBe('locked');
      paused = true; locked = false;
      await bootstrapDeps.onPauseChanged!(true);
      expect(state()).toBe('paused');
      expect(applied).toEqual([false, true]);
    } finally { await result.server.close(); }
  });

  it('starts the messengers only once the boot completes, and never when the listeners close first', async () => {
    // A Slack or Telegram message goes into the chat, which the rest of the boot is still wiring.
    const base = makeOptions(); const connectionStore = createConnectionStore(storageDb);
    connectionStore.upsert({ kind: 'notification', name: 'telegram', subtype: 'telegram', display_name: 'Telegram',
      config_json: JSON.stringify({ chat_id: '1', webhook_secret: 'fixture-secret' }),
      auth_ciphertext: Buffer.from(JSON.stringify({ type: 'bearer', token: 'fixture-token' })).toString('base64'),
      enrolled_at: 1, updated_at: 1 });
    ensureChatSchema(storageDb); const store = createChatStore(storageDb);
    const selfSignature = { server_kind: 'recued' as const, version: '1', instance_id: 'boot-hold' };
    const orchestrator = createChatOrchestrator({ chatStore: store, selfSignature,
      registry: { list: () => [], listByTier: () => [], getByName: () => null,
        dispatch: async () => ({ ok: true, result: {} }), subscribeRefresh: () => () => {} } });
    const chatDeps: ChatRpcDeps = { store, orchestrator, selfSignature };
    const compose = (machine: LifecycleStateMachine) => composeListeners(makeOptions({
      app: { ...base.app, chatDeps, connectionStoreRef: connectionStore },
      lifecycle: { machine, handlerSlice: undefined, supervisor: { mode: 'none' } } as unknown as Lifecycle }));
    const booting = createLifecycleStateMachine('booting');
    const held = await compose(booting);
    try {
      expect(held.messengerIngressSupervisor?.status('telegram', 'telegram')).toBeNull();
      booting.transition('running');
      await vi.waitFor(() => expect(held.messengerIngressSupervisor?.status('telegram', 'telegram')?.state).toBe('webhook'));
    } finally { await held.server.close(); }
    const ending = createLifecycleStateMachine('booting');
    const closed = await compose(ending);
    await closed.server.close();
    const start = vi.spyOn(closed.messengerIngressSupervisor!, 'start');
    ending.transition('running');
    expect(start).not.toHaveBeenCalled();
    expect(closed.messengerIngressSupervisor?.status('telegram', 'telegram')).toBeNull();
  });

  it('sweeps the notification asks once the boot completes, and never when the listeners close first', async () => {
    // D-158 P3 — an open ask's email and an approved run reach the mailboxes and calendars that
    // `startCollectionAdapters` registers after the boot's recovery step.
    const base = makeOptions();
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: () => undefined })] });
    const sweep = vi.spyOn(block, 'recoverPendingAsks');
    const compose = (machine: LifecycleStateMachine) => composeListeners(makeOptions({
      execution: { ...base.execution, notificationBlock: block },
      lifecycle: { machine, handlerSlice: undefined, supervisor: { mode: 'none' } } as unknown as Lifecycle }));
    const booting = createLifecycleStateMachine('booting');
    const held = await compose(booting);
    try {
      expect(sweep).not.toHaveBeenCalled();
      booting.transition('running');
      expect(sweep).toHaveBeenCalledTimes(1);
    } finally { await held.server.close(); }
    sweep.mockClear();
    const ending = createLifecycleStateMachine('booting');
    const closed = await compose(ending);
    await closed.server.close();
    ending.transition('running');
    expect(sweep).not.toHaveBeenCalled();
  });

  it('sweeps the notification asks as it composes when there is no lifecycle to wait for', async () => {
    // D-158 P3 — composition hands the sweep a lifecycle only when it has one. The sweep's own branches are
    // pinned in `d-157-server-wiring-notification-composition.test.ts`; this pins the composition's half.
    const base = makeOptions();
    const block = stubNotificationBlock();
    const result = await composeListeners(makeOptions({
      execution: { ...(base.execution as unknown as Record<string, unknown>), notificationBlock: block },
    }));
    try {
      expect(block.recoverPendingAsks).toHaveBeenCalledTimes(1);
    } finally { await result.server.close(); }
  });

  it('rolls due task repeats after boot and stops admitting them when listeners close', async () => {
    const now = Date.parse('2026-11-26T19:00:00Z');
    ensureWorkEntitySchema(storageDb);
    const store = createWorkEntityStore(storageDb);
    const source = RECUED_BUILTIN_SOURCE_ID('task');
    store.registerSource({ id: source, top_tier_kind: 'task', source_kind: 'builtin',
      source_label: 'Recued', write_capable: true, registered_at: now });
    const seed = (id: string) => store.writeTask({ id, title: id, source_id: source, due_at: Date.parse('2026-11-25T19:00:00Z'),
      repeat: { frequency: 'weekly', mode: 'on_schedule', time_zone: 'UTC' } }, now);
    const workEntityDispatchers = createWorkEntityDispatchers({ store, resolver: createWorkEntityResolver(store), now: () => now });
    const base = makeOptions();
    const compose = (machine: LifecycleStateMachine) => composeListeners(makeOptions({
      collection: { ...base.collection, workEntityDispatchers },
      lifecycle: { machine, handlerSlice: undefined, supervisor: { mode: 'none' } } as unknown as Lifecycle,
    }));

    const first = seed('Weekly pickup');
    const starting = createLifecycleStateMachine('booting');
    const started = await compose(starting);
    try {
      expect(store.taskRepeats.read(first.id)?.head_task_id).toBe(first.id);
      starting.transition('running');
      const next = store.taskRepeats.read(first.id)!.head_task_id;
      expect(next).not.toBe(first.id);
      expect(store.readTask(next)).toMatchObject({ due_at: Date.parse('2026-12-02T19:00:00Z'), done: false });
    } finally { await started.server.close(); }

    const second = seed('Weekly review');
    const ending = createLifecycleStateMachine('booting');
    const closed = await compose(ending);
    await closed.server.close();
    ending.transition('running');
    expect(store.taskRepeats.read(second.id)?.head_task_id).toBe(second.id);
  });

  it('reconciles installed packs before composing any intake surface, then validates the result', async () => {
    const contractStore = createContractStore(storageDb, { now: () => 1 });
    contractStore.seedSchema(D165_CONTRACT_SCHEMA);
    const base = makeOptions();
    const localManifestStore = {
      listManifests: vi.fn(() => []),
    };

    await composeListeners(makeOptions({
      storage: {
        ...(base.storage as unknown as Record<string, unknown>),
        localManifestStore,
      },
      app: {
        ...(base.app as unknown as Record<string, unknown>),
        contractStoreRef: contractStore,
      },
    }));

    expect(listenerMocks.reconcileInstalledPacksOnBoot).toHaveBeenCalledWith(
      expect.objectContaining({ contractStore, localManifestStore }),
    );
    expect(listenerMocks.checkInstalledManifestsOnBoot).toHaveBeenCalledOnce();
    expect(listenerMocks.reconcileInstalledPacksOnBoot.mock.invocationCallOrder[0])
      .toBeLessThan(listenerMocks.checkInstalledManifestsOnBoot.mock.invocationCallOrder[0]!);
    expect(listenerMocks.checkInstalledManifestsOnBoot.mock.invocationCallOrder[0])
      .toBeLessThan(listenerMocks.composeWebhookListeners.mock.invocationCallOrder[0]!);
    expect(listenerMocks.composeWebhookListeners.mock.invocationCallOrder[0])
      .toBeLessThan(listenerMocks.createServerHandlerSet.mock.invocationCallOrder[0]!);
  });

  // ⛔ THE DELIVERY, NOT THE MESSAGE. A boot finding that only reaches
  //    `console.warn` does not reach the unattended owner it exists for, and
  //    this tree already carries two owner-ping producers marked "ready-to-wire,
  //    boot wiring DEFERRED" that nothing calls. So what is pinned here is that
  //    composeListeners INVOKES the ping — the half those two are missing.

  it('notifies the owner when the boot check finds packs that no longer run', async () => {
    const found = [{ slug: 'codex-pack', version: 1, codes: ['CLI_LEGACY_UNSUPERVISED_DETACH'], detail: 'x' }];
    // ⚠ The hoisted `vi.fn(() => [])` infers `never[]`, so both the override and
    //   the call-arg read need the real row shape named rather than inferred.
    (listenerMocks.checkInstalledManifestsOnBoot as unknown as {
      mockReturnValueOnce: (v: typeof found) => void;
    }).mockReturnValueOnce(found);
    const base = makeOptions();

    await composeListeners(makeOptions({
      storage: {
        ...(base.storage as unknown as Record<string, unknown>),
        localManifestStore: { listManifests: vi.fn(() => []) },
      },
      execution: {
        ...(base.execution as unknown as Record<string, unknown>),
        notificationBlock: stubNotificationBlock(),
      },
    }));

    expect(listenerMocks.notifyUnrunnablePacks).toHaveBeenCalledOnce();
    expect(
      (listenerMocks.notifyUnrunnablePacks.mock.calls as unknown as ReadonlyArray<ReadonlyArray<unknown>>)[0]![0],
    ).toEqual(found);
  });

  /** The third argument — the page the notice opens. Pinned HERE and not only in the builder's own unit test, because the
   *  composition root is where the "one pack or many?" choice is made; the builder alone cannot be wrong about it. Which
   *  channel gets it behind the server's address is one rule for every notice (`a-notice-opens-its-page.test.ts`). */
  it('opens the page of the one pack that cannot run', async () => {
    // The validator sees the persisted decomposed catalog (`codex`), not the
    // owner-facing pack (`codex-pack`). The inventory join must cross that
    // identity seam before constructing the detail route.
    const found = [{ slug: 'codex', version: 1, codes: ['CLI_LEGACY_SUPERVISION'], detail: 'x' }];
    (listenerMocks.checkInstalledManifestsOnBoot as unknown as {
      mockReturnValueOnce: (v: typeof found) => void;
    }).mockReturnValueOnce(found);
    const contractStore = createContractStore(storageDb, { now: () => 1 });
    contractStore.seedSchema(D165_CONTRACT_SCHEMA);
    recordPackInventory(contractStore, {
      pack_slug: 'codex-pack',
      publisher: 'recued-core',
      pack_version: 1,
      contents: [],
      local_catalogs: [{
        ingredient_id: 'codex',
        version: 1,
        catalog_kind: 'official',
      }],
      installed_at: 1,
    });
    const base = makeOptions();
    await composeListeners(makeOptions({
      storage: {
        ...(base.storage as unknown as Record<string, unknown>),
        localManifestStore: { listManifests: vi.fn(() => []) },
      },
      app: {
        ...(base.app as unknown as Record<string, unknown>),
        contractStoreRef: contractStore,
      },
      execution: {
        ...(base.execution as unknown as Record<string, unknown>),
        notificationBlock: stubNotificationBlock(),
      },
    }));
    expect(
      (listenerMocks.notifyUnrunnablePacks.mock.calls as unknown as ReadonlyArray<ReadonlyArray<unknown>>)[0]![0],
    ).toEqual([{ ...found[0], slug: 'codex-pack' }]);
    expect(
      (listenerMocks.notifyUnrunnablePacks.mock.calls as unknown as ReadonlyArray<ReadonlyArray<unknown>>)[0]![2],
    ).toBe('#packs/codex-pack');
  });

  const CODEX = { slug: 'codex-pack', version: 1, codes: ['CLI_LEGACY_SUPERVISION'], detail: 'x' };
  it.each([
    ['several packs are unrunnable — no single destination', [CODEX, { slug: 'rental-book', version: 1, codes: ['CLI_LEGACY_PROGRESS'], detail: 'y' }]],
    ['which pack the one belongs to cannot be proved', [CODEX]],
  ])('opens the LIST when %s', async (_case, found) => {
    (listenerMocks.checkInstalledManifestsOnBoot as unknown as {
      mockReturnValueOnce: (v: typeof found) => void;
    }).mockReturnValueOnce(found);
    const base = makeOptions();
    await composeListeners(makeOptions({
      storage: {
        ...(base.storage as unknown as Record<string, unknown>),
        localManifestStore: { listManifests: vi.fn(() => []) },
      },
      execution: {
        ...(base.execution as unknown as Record<string, unknown>),
        notificationBlock: stubNotificationBlock(),
      },
    }));
    expect(
      (listenerMocks.notifyUnrunnablePacks.mock.calls as unknown as ReadonlyArray<ReadonlyArray<unknown>>)[0]![2],
    ).toBe('#packs');
  });

  it('stays silent on a healthy boot — an ask every start is an ask nobody reads', async () => {
    const base = makeOptions();
    await composeListeners(makeOptions({
      storage: {
        ...(base.storage as unknown as Record<string, unknown>),
        localManifestStore: { listManifests: vi.fn(() => []) },
      },
    }));
    expect(listenerMocks.notifyUnrunnablePacks).not.toHaveBeenCalled();
  });

  it('removes a retired shipped recipe at boot, through the store whose deletion hooks it registered', async () => {
    // D-193 amendment (owner: "yes remove the dead schedule-recipe at boot").
    // The removal is pinned in `retired-recipe-removal.test.ts`; this pins that
    // the REAL composition runs it, on the store the hooks are on.
    const dir = mkdtempSync(join(tmpdir(), 'compose-listeners-retired-'));
    try {
      const recipes = createRecipeStore(dir, storageDb);
      const shipped = (recipe_id: string, steps: unknown[]) => ({
        recipe_id, version: 1, steps,
        metadata: { name: recipe_id, description: 'fixture', author: 'recued-core', tags: [] },
      }) as never;
      recipes.save(shipped('schedule-recipe', [{ id: 'schedule', op: 'core.schedule.recipe', args: {} }]),
        'recued-core', 'bundled', 1, 'personal-organizer-foundation');
      recipes.save(shipped('today', []), 'recued-core', 'bundled', 1, 'personal-organizer-foundation');
      const base = makeOptions();
      const execution = base.execution as unknown as { executeDeps: Record<string, unknown> };
      await composeListeners(makeOptions({
        execution: { ...execution, executeDeps: { ...execution.executeDeps, recipeStore: recipes } },
      }));
      expect(recipes.getStored('schedule-recipe')).toBeNull();
      expect(recipes.getStored('today')).not.toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('stops listeners despite a sibling teardown failure and coalesces close', async () => {
    const failure = new Error('synthetic handler drain failure');
    listenerMocks.handlerSet.close.mockRejectedValueOnce(failure);
    const result = await composeListeners(makeOptions());

    const first = result.server.close();
    const second = result.server.close();
    expect(second).toBe(first);
    await expect(first).rejects.toSatisfy((error: unknown) =>
      error instanceof AggregateError && error.errors.includes(failure));
    expect(listenerMocks.handlerSet.close).toHaveBeenCalledTimes(1);
    expect(listenerMocks.coordinator.stop).toHaveBeenCalledTimes(1);
  });

  it('opens the mail-fact events held since the mailboxes started, once', async () => {
    const options = makeOptions();
    const result = await composeListeners(options);
    const { open } = (options.collection as unknown as { mailFactEvents: { open: ReturnType<typeof vi.fn> } }).mailFactEvents;
    try {
      // Live facts open asynchronously, after replaying the older parked events.
      await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    } finally { await result.server.close(); }
  });

  it('D-336 (spec §48) — hands the chat the calendar stack\'s own writes, their checks and its default calendar', async () => {
    const repeating = { check: vi.fn(), create: vi.fn() }, clashes = vi.fn();
    const stack = {
      enrollDeps: { tag: 'calendar-enroll' },
      listLive: () => [],
      instances: { tag: 'calendar-instances' },
      kernelDispatchers: { calendarCreate: vi.fn(), calendarUpdate: vi.fn() },
      writeChecks: { create: vi.fn(), update: vi.fn() },
      defaultCalendar: vi.fn(),
      repeatingEvents: vi.fn(() => repeating),
      clashes: vi.fn(() => clashes),
      seriesAlerts: { dates: vi.fn(), set: vi.fn() },
    };
    const base = makeOptions();
    const options = makeOptions({ collection: { ...(base.collection as unknown as object), calendarStack: stack,
      occasionEvents: { usualAlert: (_slug: string, source_id: string) => source_id !== 'muted' } },
      storage: { ...base.storage, notificationKindPolicyStore: { get: (kind: string) => ({ enabled: kind === 'calendar', offset_ms: 10 * 60_000 }) } },
      execution: { ...base.execution, notificationBlock: stubNotificationBlock() } });
    const result = await composeListeners(options);
    try {
      const write = (options.app as unknown as { calendarWriteDepsRef: { current: CalendarWriteDeps } }).calendarWriteDepsRef.current;
      expect(write).toEqual({
        calendarCreate: stack.kernelDispatchers.calendarCreate,
        calendarUpdate: stack.kernelDispatchers.calendarUpdate,
        checkCalendarCreate: stack.writeChecks.create,
        checkCalendarUpdate: stack.writeChecks.update,
        defaultCalendar: stack.defaultCalendar,
        clashes,
        repeating,
        seriesAlerts: stack.seriesAlerts,
        usualAlertMinutes: expect.any(Function),
      });
      // 2026-12-24 — the owner's usual alert, and none for an event whose occasion is muted.
      expect([write.usualAlertMinutes!(), ...['dentist', 'muted'].map(source_id => write.usualAlertMinutes!({ slug: 'local', source_id }))]).toEqual([10, 10, null]);
      // With the receipts New event writes, so a save is never sent twice.
      expect(stack.repeatingEvents).toHaveBeenCalledWith(expect.objectContaining({ saveLocalSeries: expect.any(Function) }));
    } finally { await result.server.close(); }
  });

  it('D-149 § A.5.4 — hands a saved file\'s page the word that a new version somebody sent waits for a look', async () => {
    const hasArrived = vi.fn(() => true);
    const result = await composeListeners(makeOptions({ receptionRpcDeps: { getStore: () => ({}), fileVersionRequests: { hasArrived } } }));
    try {
      expect(listenerMocks.createServerHandlerSet.mock.calls[0]).toMatchObject([{ fileReadRpcDeps: { versionArrived: hasArrived } }]);
    } finally { await result.server.close(); }
  });

  it('D-343 §10.64 — a bill opened again in the app corrects the day through the server\'s own records, a private one\'s in the words it had', async () => {
    ensureWorkEntitySchema(storageDb); const store = createWorkEntityStore(storageDb), source_id = RECUED_BUILTIN_SOURCE_ID('commitment'), now = Date.now();
    store.registerSource({ id: source_id, top_tier_kind: 'commitment', source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
    for (const id of ['bill', 'clinic', 'unsaid']) store.writeCommitment({ id, statement: `Pay the ${id}`, direction: 'outbound', promised_at: now, source_id, derivation: 'user_declared', lifecycle_state: 'fulfilled' }, now);
    const workEntityDispatchers = createWorkEntityDispatchers({ store, resolver: createWorkEntityResolver(store) }), takeBack = vi.fn(), base = makeOptions();
    const options = makeOptions({ storage: { ...base.storage, workEntityStoreRef: store }, collection: { ...base.collection, workEntityDispatchers }, app: { ...base.app,
      closingRecordsRef: { current: { doneOn: ({ id }: { id: string }) => id === 'unsaid' ? [] : [{ day: '2026-12-23' }], takeBack } },
      situationAccessRef: { current: { isPrivate: ({ ref }: { ref: { id: string } }) => ref.id === 'clinic' } } } } as never);
    const result = await composeListeners(options);
    try {
      const deps = (options.app as unknown as { workEntityCrudDepsRef: { current: WorkEntityCrudRpcDeps } }).workEntityCrudDepsRef.current;
      for (const id of ['bill', 'clinic']) expect(await handleWorkEntityCommitmentReopen(deps, { id })).toMatchObject({ entity: { id, lifecycle_state: 'pending' }, days_corrected: ['2026-12-23'] });
      expect(await handleWorkEntityCommitmentReopen(deps, { id: 'unsaid' })).not.toHaveProperty('days_corrected');
      expect(takeBack.mock.calls).toEqual([[{ collection: 'commitment', id: 'bill' }, 'Pay the bill'], [{ collection: 'commitment', id: 'clinic' }, undefined]]);
    } finally { await result.server.close(); }
  });

  it('D-418 — the pack list and a pack\'s page know a pack made from an MCP server\'s tools', async () => {
    const base = makeOptions();
    const connections = createConnectionStore(storageDb);
    connections.upsert({ kind: 'mcp', name: 'notes', display_name: 'My notes', config_json: '{}', auth_ciphertext: '', enrolled_at: 1, updated_at: 1 } as never);
    const slug = await mcpGeneratedPackSlug({ kind: 'mcp', name: 'notes' });
    const getManifest = (id: string) => (id === slug ? { slug, author: 'recued-local', operations: {}, surfaces: { api: { executes: {} } } } : null);
    const result = await composeListeners(makeOptions({
      storage: { ...base.storage, localManifestStore: { ...base.storage.localManifestStore, getManifest } },
      app: { ...base.app, connectionStoreRef: connections, contractStoreRef: { scan: () => [] } },
      rpc: { ...base.rpc, packInstallDeps: { recipeStore: {} }, packListDeps: { recipeStore: {} } },
    } as never));
    try {
      const config = (listenerMocks.createServerHandlerSet.mock.calls as unknown as
        Array<[Record<'packInstallDeps' | 'packListDeps' | 'contractDeps', {
          madePackSource?: (slug: string) => Promise<{ name: string } | null>; hasMcpConnection?: (name: string) => boolean;
        }>]>).at(-1)![0];
      for (const deps of [config.packInstallDeps, config.packListDeps, config.contractDeps]) {
        expect(await deps.madePackSource?.(slug)).toMatchObject({ slug, name: 'My notes' });
      }
      expect(['notes', 'other'].map((name) => config.packInstallDeps.hasMcpConnection?.(name))).toEqual([true, false]);
    } finally { await result.server.close(); }
  });

  it('D-318 P23 — binds the email-approval reply check, once', async () => {
    const options = makeOptions();
    await composeListeners(options);
    const { bind } = (options.collection as unknown as {
      emailAnswerHook: { bind: ReturnType<typeof vi.fn> };
    }).emailAnswerHook;
    expect(bind).toHaveBeenCalledTimes(1);
    expect(bind.mock.calls[0]![0]).toBeTypeOf('function');
  });

  it('D-158 amendment 2026-10-19 — checks a plain ask’s emailed reply against the email connection the owner chose', async () => {
    // ⛔ The funnel's unit tests hand it the owner's connection themselves; this
    // is the composition that must. `alerts` sends for the connection named
    // `email`; the owner chose `home-mail`, the `home` mailbox's, so a plain ask
    // went out from `home` and only a reply there answers it.
    const base = makeOptions(); const connections = createConnectionStore(storageDb);
    const mailboxes: Record<string, string> = { alerts: 'alerts@recued-owner.example', home: 'home@recued-owner.example' };
    for (const [name, enrolled_at, slug] of [['email', 1, 'alerts'], ['home-mail', 2, 'home']] as const) {
      connections.upsert({ kind: 'notification', name, subtype: 'email', display_name: name, auth_ciphertext: '',
        config_json: JSON.stringify({ sender_mail_instance: slug, default_recipient: 'owner@example.com' }), enrolled_at, updated_at: enrolled_at });
      // An email connection carries plain notifications only from a receiving
      // mailbox (`emailConnectionHasMailbox`, SMTP-only accounts 7798c708f).
      createInstanceStore({ db: storageDb }).upsert({ platform: 'mail', slug, adapter_type: 'imap',
        config: { username: mailboxes[slug], smtp: { host: 'smtp.example.test' } },
        caps: {} as never, auth_state: 'healthy', last_synced_at: null });
    }
    await createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(storageDb, 'notification_settings'))
      .setChannelMode('email', { connection: { name: 'home-mail', enrolled_at: 2 } });
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: () => {} })] });
    vi.spyOn(block, 'getAsk').mockResolvedValue({ ask_id: 'ask-deploy', message: { text: 'Approve the deploy?' },
      options: [{ id: 'approve', label: 'Approve' }, { id: 'reject', label: 'Reject' }], handler_kind: 'test.handler', handler_payload: {},
      fanout_channels: ['email'], status: 'open', created_at: 0 });
    const submitAnswer = vi.spyOn(block, 'submitAnswer').mockResolvedValue({ outcome: 'accepted' } as never);
    const options = makeOptions({ app: { ...base.app, connectionStoreRef: connections },
      collection: { ...base.collection, collectionRegistry: {
        get: (platform: string, slug: string) => (platform === 'mail' && mailboxes[slug] ? { accountEmail: mailboxes[slug] } : undefined),
        list: () => [],
      } },
      execution: { ...base.execution, notificationBlock: block } });
    // The owner's DMARC-passed reply, as it lands in a notification mailbox.
    const reply = (slug: string, option: string): [CanonicalMessage, MailUpsertContext] => [{
      source_id: `reply-${slug}`, rfc_message_id: `<reply-${slug}@example.com>`, from: 'Owner <owner@example.com>',
      to: [mailboxes[slug]!], cc: [], subject: 'Re: Recued — your input is needed [#ask-deploy]', thread_id: `thread-${slug}`,
      folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false, has_attachments: false,
      received_at: Date.now() - 60_000, body_text: option,
      headers: mailHeaderMap([['Authentication-Results', 'mx.google.com; dkim=pass header.i=@example.com header.s=s1; '
        + 'dmarc=pass (p=NONE sp=QUARANTINE dis=NONE) header.from=example.com']]),
    }, { slug, record_id: `${slug}:1`, account_email: mailboxes[slug]!, first_seen: true, backfill_complete: true,
      backfill_days: 30, attachments: [] }];
    const result = await composeListeners(options);
    try {
      const hook = (options.collection as unknown as { emailAnswerHook: { bind: ReturnType<typeof vi.fn> } })
        .emailAnswerHook.bind.mock.calls[0]![0] as (msg: CanonicalMessage, ctx: MailUpsertContext) => void;
      // Each says another option, so the answer shows which reply counted.
      hook(...reply('alerts', 'reject'));
      hook(...reply('home', 'approve'));
    } finally { await result.server.close(); }
    // Closing waits for the answers in flight.
    expect(submitAnswer).toHaveBeenCalledTimes(1);
    expect(submitAnswer.mock.calls[0]![0]).toMatchObject({ ask_id: 'ask-deploy', option: 'approve', via: 'email' });
  });

  it('D-410 ruling 19 — the AI\'s advice on the owner\'s asks: published for the block, and the list reads that advisor', async () => {
    const publishAskAdvisor = vi.fn();
    const base = makeOptions();
    const options = makeOptions({ execution: { ...base.execution, publishAskAdvisor,
      executeDeps: { ...base.execution.executeDeps, checkpointStore: { get: async () => null, listByRun: async () => [] } } } as never });
    const result = await composeListeners(options);
    try {
      expect(publishAskAdvisor).toHaveBeenCalledTimes(1);
      const advisor = publishAskAdvisor.mock.calls[0]![0] as { onAsk: unknown; adviceOf: (ask: unknown) => unknown; decided: unknown };
      expect(typeof advisor.onAsk).toBe('function');
      expect(typeof advisor.decided).toBe('function');
      const read = vi.spyOn(advisor, 'adviceOf');
      const config = (listenerMocks.createServerHandlerSet.mock.calls as unknown as
        Array<[{ historyDeps?: { askAdviceOf?: (ask: unknown) => unknown } }]>).at(-1)?.[0];
      const ask = { ask_id: 'a1', handler_kind: 'gateway.preflight', handler_payload: { checkpoint_id: 'cp-none' } };
      // An ask it has no advice for shows none, read from the very advisor the block was given.
      expect(config?.historyDeps?.askAdviceOf?.(ask)).toBeNull();
      expect(read).toHaveBeenCalledWith(ask);
    } finally { await result.server.close(); }
  });

  it('D-410 ruling 16, part 5c-2 — a colleague\'s emailed reply answers their ask, and the owner\'s own address never does', async () => {
    // ⛔ The funnel's unit tests hand it the colleague's asks and the owner's addresses themselves; this is the
    // composition that must: the asks from storage, the owner's addresses from the mailboxes Recued reads.
    const base = makeOptions(); const connections = createConnectionStore(storageDb);
    connections.upsert({ kind: 'notification', name: 'email', subtype: 'email', display_name: 'email', auth_ciphertext: '',
      config_json: JSON.stringify({ sender_mail_instance: 'alerts', default_recipient: 'owner@example.com' }), enrolled_at: 1, updated_at: 1 });
    const mailboxes: Record<string, string> = { alerts: 'alerts@recued-owner.example', home: 'home@recued-owner.example' };
    const asks = createOwnerCheckPersonAskStore(storageDb);
    const hold = (action: string, from: string[]) => asks.hold({ ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create',
      connection_name: 'acme-payouts', check_id: 'boss', name: 'The boss\'s yes', from, within_hours: 24, action,
      counterparty: ['acct_ana'], details: [], run_id: `run-${action}`, gated_step_id: 'pay', checkpoint_id: `cp-${action}` });
    const boss = hold('one', ['boss@acme.test']);
    // Named by a check written before the owner's own address was refused: still never the owner's answer.
    const own = hold('two', ['home@recued-owner.example']);
    // 2026-12-05 — a proven reply that names no answer is kept for the owner, through the same composition.
    const unread = hold('three', ['boss@acme.test']);
    const away = hold('four', ['boss@acme.test']);
    const logActivity = vi.fn(async () => {});
    const notify = vi.fn(async (..._args: unknown[]) => undefined);
    const options = makeOptions({ app: { ...base.app, connectionStoreRef: connections },
      storage: { ...base.storage, auditLog: { get: vi.fn(async () => null), append: vi.fn(async () => {}), logActivity } as never,
        ownerCheckPersonAskStore: asks },
      collection: { ...base.collection, collectionRegistry: {
        get: (platform: string, slug: string) => (platform === 'mail' && mailboxes[slug] ? { accountEmail: mailboxes[slug] } : undefined),
        list: () => Object.values(mailboxes).map((accountEmail) => ({ platform: 'mail', accountEmail })),
      } },
      execution: { ...base.execution, notificationBlock: stubNotificationBlock({ notify, getAsk: vi.fn(async () => null) }),
        executeDeps: { ...base.execution.executeDeps, checkpointStore: { listByRun: async () => [] } } } });
    const reply = (ask_id: string, from: string, domain: string, body_text = 'Approve', automatic = false): [CanonicalMessage, MailUpsertContext] => [{
      source_id: `reply-${ask_id}`, rfc_message_id: `<reply-${ask_id}@${domain}>`, from, to: [mailboxes.alerts!], cc: [],
      subject: `Re: Your approval is needed: Pay out [#${ask_id}]`, thread_id: `thread-${ask_id}`, folder_or_label: 'INBOX',
      direction: 'inbound', is_read: false, is_flagged: false, has_attachments: false, received_at: Date.now() - 60_000,
      body_text,
      headers: mailHeaderMap([['Authentication-Results', `mx.google.com; dkim=pass header.i=@${domain} header.s=s1; `
        + `dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`],
        ...(automatic ? [['Auto-Submitted', 'auto-replied'] as [string, string]] : [])]),
    }, { slug: 'alerts', record_id: `alerts:${ask_id}`, account_email: mailboxes.alerts!, first_seen: true, backfill_complete: true,
      backfill_days: 30, attachments: [] }];
    const result = await composeListeners(options);
    try {
      const hook = (options.collection as unknown as { emailAnswerHook: { bind: ReturnType<typeof vi.fn> } })
        .emailAnswerHook.bind.mock.calls[0]![0] as (msg: CanonicalMessage, ctx: MailUpsertContext) => void;
      hook(...reply(boss.ask_id, 'The Boss <boss@acme.test>', 'acme.test'));
      hook(...reply(own.ask_id, 'Me <home@recued-owner.example>', 'recued-owner.example'));
      hook(...reply(unread.ask_id, 'The Boss <boss@acme.test>', 'acme.test', 'Approve it, thanks'));
      hook(...reply(away.ask_id, 'The Boss <boss@acme.test>', 'acme.test', 'I am away until Monday.', true));
    } finally { await result.server.close(); }
    expect(asks.get(boss.ask_id)).toMatchObject({ state: 'yes', answered_by: 'boss@acme.test' });
    expect(asks.get(own.ask_id)?.state).toBe('pending');
    expect(asks.get(own.ask_id)?.unread_reply).toBeUndefined();
    expect(asks.get(unread.ask_id)).toMatchObject({ state: 'pending',
      unread_reply: { by: 'boss@acme.test', text: 'Approve it, thanks' } });
    // 2026-12-25 — and told, kept first as every notice is, opening Approvals; an out-of-office reply is not.
    expect(asks.get(unread.ask_id)?.wrote_back_at).toBeTypeOf('number');
    expect(asks.get(away.ask_id)).toMatchObject({ state: 'pending', unread_reply: { text: 'I am away until Monday.' } });
    expect(asks.get(away.ask_id)?.wrote_back_at).toBeUndefined();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    const [message, , extras] = notify.mock.calls[0] as unknown as [{ title: string; text: string }, undefined, Record<string, string>];
    expect(message).toMatchObject({ title: 'boss@acme.test wrote back about an approval', text: expect.stringContaining('“Approve it, thanks”') });
    expect(extras).toEqual({ persisted_activity_id: expect.any(String), ui_link_url: '#approvals' });
    expect(logActivity).toHaveBeenCalledWith(expect.objectContaining({ activity_id: extras.persisted_activity_id,
      action: 'notification_fired', target: unread.ask_id }));
  });

  describe('D-410 ruling 16, part 5c-3 — a colleague\'s yes, tested by a test ask', () => {
    const BOSS: OwnerCheck = { ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', check_id: 'boss',
      name: 'The boss\'s yes', terms_hash: 'h', source: { kind: 'person', from: ['boss@acme.test'], within_hours: 24 } };
    type Composed = { ownerChecks?: {
      personTests?: { start(check: OwnerCheck): Promise<StoredOwnerCheckTest> };
      personWaits?: { store: { waiting(): Array<{ ask_id: string }> }; cancel(ask_id: string): Promise<{ cancelled: boolean }>;
        remind?: (ask_id: string) => Promise<unknown>;
        conversationOf?: (ask: { checkpoint_id: string }) => Promise<{ session_id?: string } | undefined> };
    } };
    const composedWith = (deliver?: (ask_id: string) => Promise<{ sent: number }>,
      remind?: (ask_id: string) => Promise<{ reminded: true; sent: number }>,
      tell?: (ask_id: string, reply?: { to: string; in_reply_to?: string }) => Promise<{ sent: number }>) => {
      const base = makeOptions(); const connections = createConnectionStore(storageDb);
      connections.upsert({ kind: 'notification', name: 'email', subtype: 'email', display_name: 'email', auth_ciphertext: '',
        config_json: JSON.stringify({ sender_mail_instance: 'alerts', default_recipient: 'owner@example.com' }), enrolled_at: 1, updated_at: 1 });
      const asks = createOwnerCheckPersonAskStore(storageDb);
      const tests = createOwnerCheckTestStore(storageDb);
      const executeDeps = base.execution.executeDeps as unknown as { executorConfig: Record<string, unknown> };
      const options = makeOptions({
        app: { ...base.app, connectionStoreRef: connections, contractStoreRef: createContractStore(storageDb, { now: () => 1 }) },
        storage: { ...base.storage, auditLog: { get: vi.fn(async () => null), append: vi.fn(async () => {}),
          logActivity: vi.fn(async () => {}) } as never, ownerCheckPersonAskStore: asks, ownerCheckTestStore: tests },
        collection: { ...base.collection, collectionRegistry: {
          get: (platform: string, slug: string) => (platform === 'mail' && slug === 'alerts' ? { accountEmail: 'alerts@recued-owner.example' } : undefined),
          list: () => [{ platform: 'mail', accountEmail: 'alerts@recued-owner.example' }],
        } },
        execution: { ...base.execution, executeDeps: { ...base.execution.executeDeps, checkpointStore: { listByRun: async () => [],
          // D-410 ruling 22 — a held call of the owner's chat, which a colleague's wait reads its chat from.
          get: async (checkpoint_id: string) => (checkpoint_id === 'cp-chat' ? { checkpoint_id, run_id: 'hold-1', step_state: {},
            created_at: 1, raw_op: { op_id: 'acme.pay', catalog_slug: 'acme', operation: 'pay', connection_name: 'acme', op_args: {},
              execution_source: { channel: 'chat', actor: 'user_self', user_id: 'u1', chat_session_id: 's1' }, risk_tier: 'write',
              waiting_for: 'colleague' } } : null) },
          executorConfig: { ...executeDeps.executorConfig, manifests: new Map() },
          ...(deliver !== undefined ? { deliverOwnerCheckPersonAsk: deliver } : {}),
          ...(remind !== undefined ? { remindOwnerCheckPersonAsk: remind } : {}),
          ...(tell !== undefined ? { tellOwnerCheckPersonReplaced: tell } : {}) } } });
      return { asks, tests, options };
    };
    const composedConfig = (): Composed | undefined =>
      (listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[Composed]>).at(-1)?.[0];

    it('D-410 ruling 22, slice 1c — Approvals reminds through the composed mailer, and names a chat call\'s chat', async () => {
      const remind = vi.fn(async (_ask_id: string) => ({ reminded: true as const, sent: 1 }));
      const world = composedWith(undefined, remind);
      const result = await composeListeners(world.options);
      try {
        const personWaits = composedConfig()?.ownerChecks?.personWaits;
        expect(personWaits?.remind).toBe(remind);
        expect(await personWaits?.conversationOf?.({ checkpoint_id: 'cp-chat' })).toEqual({ session_id: 's1' });
        expect(await personWaits?.conversationOf?.({ checkpoint_id: 'cp-gone' })).toEqual({});
      } finally { await result.server.close(); }
      // A server with no mailbox to remind from offers no Remind.
      const bare = await composeListeners(composedWith().options);
      try {
        expect(composedConfig()?.ownerChecks?.personWaits).toBeDefined();
        expect(composedConfig()?.ownerChecks?.personWaits?.remind).toBeUndefined();
      } finally { await bare.server.close(); }
    });

    it('the page\'s test ask goes out through the composed mailer, and the colleague\'s emailed Approve passes it', async () => {
      // ⛔ The composition hands the owner's checks a way to send one, and the funnel the test's recorder: the answer
      // reaches the check's test, not a run.
      let asks!: ReturnType<typeof composedWith>['asks'];
      const deliver = vi.fn(async (ask_id: string) => { asks.markDelivered(ask_id, asks.get(ask_id)!.from[0]!); return { sent: 1 }; });
      const world = composedWith(deliver);
      asks = world.asks;
      const result = await composeListeners(world.options);
      try {
        const personTests = composedConfig()?.ownerChecks?.personTests;
        expect(personTests).toBeDefined();
        const started = await personTests!.start(BOSS);
        const [ask] = asks.testRound(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id, started.result.round!);
        expect(deliver).toHaveBeenCalledWith(ask!.ask_id);
        const hook = (world.options.collection as unknown as { emailAnswerHook: { bind: ReturnType<typeof vi.fn> } })
          .emailAnswerHook.bind.mock.calls[0]![0] as (msg: CanonicalMessage, ctx: MailUpsertContext) => void;
        hook({ source_id: 'reply-test', rfc_message_id: '<reply-test@acme.test>', from: 'The Boss <boss@acme.test>',
          to: ['alerts@recued-owner.example'], cc: [], subject: `Re: A test: will you approve these? Pay out [#${ask!.ask_id}]`,
          thread_id: 'thread-test', folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false,
          has_attachments: false, received_at: Date.now() - 60_000, body_text: 'Approve',
          headers: mailHeaderMap([['Authentication-Results', 'mx.google.com; dkim=pass header.i=@acme.test header.s=s1; '
            + 'dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=acme.test']]),
        }, { slug: 'alerts', record_id: 'alerts:test', account_email: 'alerts@recued-owner.example', first_seen: true,
          backfill_complete: true, backfill_days: 30, attachments: [] });
      } finally { await result.server.close(); }
      expect(world.tests.get(BOSS.ingredient_id, BOSS.operation_id, BOSS.check_id)).toMatchObject({ proven: true,
        definition_hash: ownerCheckDefinitionHash(BOSS), result: { colleagues: [{ address: 'boss@acme.test', answer: 'yes' }] } });
    });

    it('D-410 ruling 23, step 23f — a colleague\'s reply to a request a newer version replaced is answered through the composed mailer', async () => {
      const tell = vi.fn(async (_ask_id: string, _reply?: { to: string; in_reply_to?: string }) => ({ sent: 1 }));
      const replyTo = (ask_id: string, from: string, tag = ''): [CanonicalMessage, MailUpsertContext] => [{
        source_id: `reply-${ask_id}${tag}`, rfc_message_id: `<reply-${ask_id}${tag}@acme.test>`, from, to: ['alerts@recued-owner.example'], cc: [],
        subject: `Re: Your approval is needed: Pay out [#${ask_id}]`, thread_id: `thread-${ask_id}`, folder_or_label: 'INBOX',
        direction: 'inbound', is_read: false, is_flagged: false, has_attachments: false, received_at: Date.now() - 60_000,
        body_text: 'Approve', headers: mailHeaderMap([['Authentication-Results', 'mx.google.com; dkim=pass header.i=@acme.test '
          + 'header.s=s1; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=acme.test']]),
      }, { slug: 'alerts', record_id: `alerts:${ask_id}${tag}`, account_email: 'alerts@recued-owner.example', first_seen: true,
        backfill_complete: true, backfill_days: 30, attachments: [] }];
      const hold = (asks: ReturnType<typeof composedWith>['asks'], n: string) => asks.hold({ ingredient_id: BOSS.ingredient_id,
        operation_id: BOSS.operation_id, connection_name: 'acct', check_id: 'boss', name: BOSS.name, from: ['boss@acme.test'],
        within_hours: 24, action: `run_${n}|pay`, counterparty: [], details: [], run_id: `run_${n}`, gated_step_id: 'pay',
        checkpoint_id: `cp_${n}` });
      const world = composedWith(undefined, undefined, tell);
      const replaced = hold(world.asks, '1');
      world.asks.replaceForCheckpoint('cp_1', 'run_new');
      const answered = hold(world.asks, '2');
      world.asks.answer({ ask_id: answered.ask_id, by: 'boss@acme.test', answer: 'no' });
      const result = await composeListeners(world.options);
      try {
        const hook = (world.options.collection as unknown as { emailAnswerHook: { bind: ReturnType<typeof vi.fn> } })
          .emailAnswerHook.bind.mock.calls[0]![0] as (msg: CanonicalMessage, ctx: MailUpsertContext) => void;
        hook(...replyTo(replaced.ask_id, 'The Boss <boss@acme.test>'));
        // An answered one is not replaced: its later reply changes nothing and is told nothing. Nor is anyone the check
        // does not name, whose reply proves nothing.
        hook(...replyTo(answered.ask_id, 'The Boss <boss@acme.test>'));
        hook(...replyTo(replaced.ask_id, 'Mallory <mallory@acme.test>', '-mallory'));
        await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
      } finally { await result.server.close(); }
      expect(tell).toHaveBeenCalledTimes(1);
      expect(tell).toHaveBeenCalledWith(replaced.ask_id, { to: 'boss@acme.test', in_reply_to: `reply-${replaced.ask_id}@acme.test` });
      expect(world.asks.get(replaced.ask_id)?.state).toBe('cancelled');
      expect(world.asks.get(answered.ask_id)?.state).toBe('no');
      // A server with no mailbox to tell them from answers nothing, and the reply still changes nothing.
      const bare = composedWith();
      const alone = hold(bare.asks, '3');
      bare.asks.replaceForCheckpoint('cp_3', 'run_new');
      const quiet = await composeListeners(bare.options);
      try {
        const hook = (bare.options.collection as unknown as { emailAnswerHook: { bind: ReturnType<typeof vi.fn> } })
          .emailAnswerHook.bind.mock.calls[0]![0] as (msg: CanonicalMessage, ctx: MailUpsertContext) => void;
        hook(...replyTo(alone.ask_id, 'The Boss <boss@acme.test>'));
      } finally { await quiet.server.close(); }
      expect(bare.asks.get(alone.ask_id)?.state).toBe('cancelled');
    });

    it('the owner\'s checks list the runs waiting for a colleague, and stop one through the composed answers', async () => {
      // ⛔ Approvals' Cancel must continue the run through the answers the reply and the sweep use, not a copy.
      const world = composedWith(vi.fn(async () => ({ sent: 1 })));
      const ask = world.asks.hold({ ingredient_id: BOSS.ingredient_id, operation_id: BOSS.operation_id, connection_name: 'acct',
        check_id: 'boss', name: BOSS.name, from: ['boss@acme.test'], within_hours: 24, action: 'run_1|pay|acme-payouts|pay|h',
        counterparty: [], details: [], run_id: 'run_1', gated_step_id: 'pay', checkpoint_id: 'cp_1' });
      const result = await composeListeners(world.options);
      try {
        const waits = composedConfig()?.ownerChecks?.personWaits;
        expect(waits?.store.waiting().map((wait) => wait.ask_id)).toEqual([ask.ask_id]);
        expect((await waits!.cancel(ask.ask_id)).cancelled).toBe(true);
      } finally { await result.server.close(); }
      expect(world.asks.get(ask.ask_id)?.state).toBe('withdrawn');
    });

    it('a server that cannot email one offers no test ask, so the page is refused, saying why', async () => {
      const world = composedWith(undefined);
      const result = await composeListeners(world.options);
      try {
        expect(composedConfig()?.ownerChecks).toBeDefined();
        expect(composedConfig()?.ownerChecks?.personTests).toBeUndefined();
      } finally { await result.server.close(); }
    });
  });

  it('D-158 amendment 2026-10-20 — takes an answer to a plain ask only from the Telegram connection the owner chose', async () => {
    // ⛔ The dispatcher's own tests hand it the owner's connection; this is the
    // composition that must. `telegram` is the row named after the channel; the
    // owner chose `private`, so a plain ask went out there and only a press there
    // answers it.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, result: true }))));
    try {
      const base = makeOptions(); const connections = createConnectionStore(storageDb);
      for (const [name, enrolled_at] of [['telegram', 1], ['private', 2]] as const) {
        connections.upsert({ kind: 'notification', name, subtype: 'telegram', display_name: name, auth_ciphertext: '',
          config_json: JSON.stringify({ chat_id: `${name}-chat` }), enrolled_at, updated_at: enrolled_at });
      }
      await createNotificationSettingsStore(createSQLiteCollection<NotificationSettings>(storageDb, 'notification_settings'))
        .setChannelMode('telegram', { connection: { name: 'private', enrolled_at: 2 } });
      const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
        settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
        channels: [createUiChannel({ busSink: () => {} })] });
      vi.spyOn(block, 'getAsk').mockResolvedValue({ ask_id: 'ask-deploy', status: 'open' } as never);
      const submitAnswer = vi.spyOn(block, 'submitAnswer').mockResolvedValue({ outcome: 'accepted' } as never);
      const telegram = { name: 'telegram', capability: 'inline', parseInboundMessage: () => null,
        parseInboundReply: () => ({ ask_id: 'ask-deploy', option: 'approve', via: 'telegram' }) } as unknown as RemoteChannel;
      const result = await composeListeners(makeOptions({ app: { ...base.app, connectionStoreRef: connections },
        execution: { ...base.execution, notificationBlock: block, messengerChannels: { telegram } } }));
      try {
        const { messengerDispatchers } = vi.mocked(composeInboundAnswerDispatcher).mock.results.at(-1)!
          .value as ReturnType<typeof composeInboundAnswerDispatcher>;
        const pressOn = (connection_name: string) => messengerDispatchers.telegram!({ connection_name, update_id: '1',
          payload: { update_id: 1, callback_query: { id: 'cb', from: { id: 1001 }, data: 'x', message: { message_id: 1, chat: { id: 1 } } } } } as never);
        await pressOn('telegram');
        expect(submitAnswer).not.toHaveBeenCalled();
        await pressOn('private');
        expect(submitAnswer).toHaveBeenCalledTimes(1);
      } finally { await result.server.close(); }
    } finally { vi.unstubAllGlobals(); }
  });

  it('D-177 N.10 — tells whoever answers in the app or the Bridge that the approval was replaced meanwhile', async () => {
    const base = makeOptions();
    const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
      settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
      channels: [createUiChannel({ busSink: () => {} })] });
    const { ask_id } = await block.ask({ title: 'Approve: Add a note', text: 'Approve?' }, [{ id: 'approve', label: 'Approve' }],
      { kind: 'gateway.preflight', payload: {} });
    expect(await block.replaceAsk(ask_id, async () => true)).toBe('replaced');
    const result = await composeListeners(makeOptions({ execution: { ...base.execution, notificationBlock: block } }));
    try {
      const config = (listenerMocks.createServerHandlerSet.mock.calls as unknown as
        Array<[{ historyDeps?: { submitAnswer?: (ask_id: string, option: string) => Promise<string | void> } }]>).at(-1)?.[0];
      expect(await config?.historyDeps?.submitAnswer?.(ask_id, 'approve')).toContain('A newer approval has replaced this one');
    } finally { await result.server.close(); }
  });

  it.each([
    { vendor: 'slack', payload: { type: 'block_actions', user: { id: 'U-owner' }, response_url: 'https://hooks.slack.com/actions/T1/1/press',
      actions: [{ type: 'button', value: 'ask-passport|done' }] },
      url: 'https://hooks.slack.com/actions/T1/1/press', body: { response_type: 'ephemeral', replace_original: false, text: 'This reminder is already closed.' } },
    { vendor: 'discord', payload: { id: 'I-1', type: 3, application_id: '900', token: 'press', user: { id: 'owner' }, data: { custom_id: 'ask-passport|done' } },
      url: 'https://discord.com/api/v10/webhooks/900/press', body: { content: 'This reminder is already closed.', flags: 64 } },
  ])('D-325 §5.1, D-177 N.10 — tells whoever pressed in $vendor, through the press, that a reminder already closed', async ({ vendor, payload, url, body }) => {
    // ⛔ The dispatcher's own tests hand it the reply functions; this is the
    // composition that must. They read `fetch` when they are composed.
    const sent: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init?: RequestInit) => {
      sent.push({ url: String(url), body: init?.body }); return new Response('ok');
    }));
    try {
      const base = makeOptions();
      const block = createNotificationBlock({ askStore: createAskStore(createInMemoryCollection<PendingAsk>()),
        settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()),
        channels: [createUiChannel({ busSink: () => {} })] });
      // A reminder already closed elsewhere: the press changes nothing, and the block says so.
      vi.spyOn(block, 'submitAnswer').mockResolvedValue('closed');
      vi.spyOn(block, 'getAsk').mockResolvedValue({ delivery_group_id: 'group' } as never);
      const channel = { name: vendor, capability: 'inline', parseInboundMessage: () => null,
        parseInboundReply: () => ({ ask_id: 'ask-passport', option: 'done', via: vendor }) } as unknown as RemoteChannel;
      const result = await composeListeners(makeOptions({ execution: { ...base.execution, notificationBlock: block, messengerChannels: { [vendor]: channel } } }));
      try {
        const { messengerDispatchers } = vi.mocked(composeInboundAnswerDispatcher).mock.results.at(-1)!
          .value as ReturnType<typeof composeInboundAnswerDispatcher>;
        await messengerDispatchers[vendor]!({ connection_name: vendor, payload });
      } finally { await result.server.close(); }
    } finally { vi.unstubAllGlobals(); }
    expect(sent.filter(post => post.url.startsWith(new URL(url).origin)).map(post => ({ url: post.url, body: JSON.parse(String(post.body)) })))
      .toEqual([{ url, body }]);
  });

  it('D-335 slice Z — hands the dispatcher the browser\'s waiting secrets, so a sign-in code typed in a chat app is taken', async () => {
    // ⛔ The dispatcher's own tests hand it the secrets; this is the composition that must. Without them
    // a code typed in Telegram is a chat message, kept and handed to the model.
    const result = await composeListeners(makeOptions());
    try {
      expect(vi.mocked(composeInboundAnswerDispatcher).mock.calls.at(-1)![0].typedSecrets).toBe(browserSecrets);
    } finally { await result.server.close(); }
  });

  it('D-318 step 2 — starts the Sent-record proof after binding the owner’s notice, and stops it at close', async () => {
    const notify = vi.fn(async () => undefined);
    const base = makeOptions();
    const options = makeOptions({
      execution: {
        ...(base.execution as unknown as Record<string, unknown>),
        notificationBlock: stubNotificationBlock({ notify }),
      },
    });
    const result = await composeListeners(options);
    const proof = (options.collection as unknown as {
      mailChatProof: { bindNotify: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn>; dispose: ReturnType<typeof vi.fn> };
    }).mailChatProof;
    expect(proof.bindNotify).toHaveBeenCalledTimes(1);
    expect(proof.start).toHaveBeenCalledTimes(1);
    expect(proof.bindNotify.mock.invocationCallOrder[0]!).toBeLessThan(proof.start.mock.invocationCallOrder[0]!);

    // The bound notice is the block's, with the history row the proof wrote.
    const message = { title: 'An email to your chat mailbox was not answered', text: 'x' };
    await (proof.bindNotify.mock.calls[0]![0] as (m: unknown, e?: unknown) => Promise<void>)(
      message, { persisted_activity_id: 'mail-chat-proof:1' },
    );
    expect(notify).toHaveBeenCalledWith(message, undefined, { persisted_activity_id: 'mail-chat-proof:1' });

    expect(proof.dispose).not.toHaveBeenCalled();
    await result.server.close().catch(() => undefined);
    expect(proof.dispose).toHaveBeenCalledTimes(1);
  });

  it('D-318 step 3 — registers the `mail` turn family and binds the hand-over before the proof starts', async () => {
    const base = makeOptions();
    const register = vi.fn();
    const options = makeOptions({
      app: {
        ...(base.app as unknown as Record<string, unknown>),
        chatOrchestratorRef: { turnQueue: { register }, runMessengerTurn: vi.fn(), sessionStore: {} },
      },
      collection: {
        ...(base.collection as unknown as Record<string, unknown>),
        mailChatDoor: createMailChatDoorStore(storageDb),
        mailChatConversations: createMailChatConversations(storageDb),
      },
    });
    const result = await composeListeners(options);
    try {
      const proof = (options.collection as unknown as {
        mailChatProof: { bindAdmit: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> };
      }).mailChatProof;
      expect(register).toHaveBeenCalledWith('mail', expect.any(Function));
      expect(proof.bindAdmit).toHaveBeenCalledTimes(1);
      expect(proof.bindAdmit.mock.calls[0]![0]).toBeTypeOf('function');
      expect(proof.bindAdmit.mock.invocationCallOrder[0]!).toBeLessThan(proof.start.mock.invocationCallOrder[0]!);
    } finally {
      await result.server.close().catch(() => undefined);
    }
  });

  it('D-343 — starts email handoff recovery from the saved local mailbox reference and binds its owner controls', async () => {
    ensureChatSchema(storageDb);
    const store = createChatStore(storageDb), journal = createChatTurnQueueStore(storageDb);
    const opener = createNoticeConversationOpener({ chatStore: store, signature: { server_kind: 'recued', version: '1', instance_id: 'server-instance-1' } });
    const queue = { submit: journal.admit, routing: () => undefined, close: vi.fn() };
    const earlier = createEmailCloseDay({ db: storageDb, openNoticeConversation: () => opener, queue: () => queue,
      canRun: () => false, readReply: async () => null });
    await earlier({ title: 'Your day · Fri 13 Nov', text: 'Did the run.', quoted: 'Your day · Fri 13 Nov\n07:00 Run 5 km',
      rfc_message_id: '<closing@example.test>', source: { slug: 'alerts', record_id: 'alerts:1' } });
    await earlier.stop();
    const base = makeOptions(), bus = createVaultStateBus();
    const bindEmailCloseDay = vi.fn();
    const get = vi.fn(() => ({ get: () => ({ hot_fields: { rfc_message_id: 'closing@example.test', subject: 'Re: Your day · Fri 13 Nov' },
      body_inline: 'Did the run.\n\n> Your day · Fri 13 Nov\n> 07:00 Run 5 km' }) }));
    const result = await composeListeners(makeOptions({
      app: { ...base.app, chatOrchestratorRef: { turnQueue: queue }, chatStoreRef: store,
        openNoticeConversationRef: opener, isVaultUnlocked: () => true, vaultStateBus: bus },
      collection: { ...base.collection, collectionRegistry: { get, list: () => [] },
        yours: { bindEmailCloseDay, bindRecipes: vi.fn(), bindWriters: vi.fn(), isHouseholdConnection: () => false } },
    }));
    try {
      await vi.waitFor(() => expect(storageDb.prepare('SELECT count(*) AS n FROM chat_turn_queue').get()).toEqual({ n: 1 }));
      expect(get).toHaveBeenCalledWith('mail', 'alerts');
      expect(bindEmailCloseDay).toHaveBeenCalledOnce();
      expect(storageDb.prepare('SELECT state,payload FROM email_close_day_replies').get()).toEqual({ state: 'accepted', payload: null });
    } finally { await result.server.close(); }
    bus.emit('unlocked', 'locked');
    expect(storageDb.prepare('SELECT count(*) AS n FROM chat_turn_queue').get()).toEqual({ n: 1 });
  });

  it('D-318 step 5 — owes each email turn’s answer by email, over the server’s own database', async () => {
    const stopListening = vi.fn();
    const onChatRunSettled = vi.fn((_listener: (settled: unknown) => void) => stopListening);
    const stopContinued = vi.fn();
    const onChatHeldResultTurnEnded = vi.fn((_listener: (ended: unknown) => void) => stopContinued);
    ensureChatSchema(storageDb);
    createChatTurnQueueStore(storageDb);
    const base = makeOptions();
    const options = makeOptions({
      app: {
        ...(base.app as unknown as Record<string, unknown>),
        chatOrchestratorRef: { turnQueue: { register: vi.fn() }, runMessengerTurn: vi.fn(), sessionStore: {} },
        chatStoreRef: createChatStore(storageDb),
        onChatRunSettled,
        onChatHeldResultTurnEnded,
      },
      collection: {
        ...(base.collection as unknown as Record<string, unknown>),
        mailChatDoor: createMailChatDoorStore(storageDb),
        mailChatConversations: createMailChatConversations(storageDb),
      },
    });
    const result = await composeListeners(options);
    try {
      expect(storageDb.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'mail_chat_answer_owed'").get())
        .toEqual({ name: 'mail_chat_answer_owed' });
      // Part 2 — it hears of each run that settles after its turn.
      expect(onChatRunSettled).toHaveBeenCalledTimes(1);
      expect(onChatRunSettled.mock.calls[0]![0]).toBeTypeOf('function');
      // D-337 — and of each continuation's turn ending, to send an email chat's answer then.
      expect(onChatHeldResultTurnEnded).toHaveBeenCalledTimes(1);
      expect(onChatHeldResultTurnEnded.mock.calls[0]![0]).toBeTypeOf('function');
    } finally {
      await result.server.close().catch(() => undefined);
    }
    expect(stopListening).toHaveBeenCalledTimes(1);
    expect(stopContinued).toHaveBeenCalledTimes(1);
  });

  it('D-340 slice 4 — hands the streams what reads a scheduled run\'s answer, and the server\'s public address', async () => {
    ensureChatSchema(storageDb);
    const store = createChatStore(storageDb);
    const bindSuggestionAnswers = vi.fn();
    const base = makeOptions();
    const options = makeOptions({
      app: {
        ...(base.app as unknown as Record<string, unknown>),
        chatOrchestratorRef: { turnQueue: { register: vi.fn() }, runMessengerTurn: vi.fn(), sessionStore: {}, promptSchedules: { heldNoticeIds: () => new Set() } },
        chatStoreRef: store,
      },
      collection: { ...(base.collection as unknown as Record<string, unknown>), scheduledSituations: { bindSuggestionAnswers, agendaDoneGate: () => 'notify' } },
    });
    const result = await composeListeners(options);
    try {
      expect(bindSuggestionAnswers).toHaveBeenCalledTimes(1);
      const [reader] = bindSuggestionAnswers.mock.calls[0]! as [{ readAnswer: (session_id: string, message_id: string) => Promise<unknown>; publicBaseUrl: () => string | null }];
      store.createSession({ id: 'suggestions' });
      await store.appendMessage({ id: 'answer:1', session_id: 'suggestions', role: 'assistant', content: 'Leave at 08:10.', turn_id: 'turn-1', target_server: 'self', ts: 1,
        picker_at_send: { display_name: 'Self', signature: { server_kind: 'recued', version: '1', instance_id: 'listeners' } }, model_used: { provider: 'fixture', model_id: 'fixture' } });
      expect(await reader.readAnswer('suggestions', 'answer:1')).toMatchObject({ role: 'assistant', content: 'Leave at 08:10.' });
      expect(reader.publicBaseUrl()).toBe(options.storage.publicAddress.baseUrl('root'));
    } finally {
      await result.server.close().catch(() => undefined);
    }
  });

  it('D-318 step 3 — without chat, nothing is bound and the proof still starts', async () => {
    const options = makeOptions();
    await composeListeners(options);
    const proof = (options.collection as unknown as {
      mailChatProof: { bindAdmit: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> };
    }).mailChatProof;
    expect(proof.bindAdmit).not.toHaveBeenCalled();
    expect(proof.start).toHaveBeenCalledTimes(1);
  });

  it('seals the boot scan’s recorded mail events as the dispatcher composes, and replays them once, after', async () => {
    const options = makeOptions();
    await composeListeners(options);
    const { seal, replay } = (options.collection as unknown as {
      bootEvents: { seal: ReturnType<typeof vi.fn>; replay: ReturnType<typeof vi.fn> };
    }).bootEvents;
    expect(seal).toHaveBeenCalledTimes(1);
    expect(replay).toHaveBeenCalledTimes(1);
    expect(seal.mock.invocationCallOrder[0]!).toBeLessThan(replay.mock.invocationCallOrder[0]!);
  });

  it('publishes the live bridge dispatcher after handler assembly and before listener coordination', async () => {
    const publishBridgeDispatcher = vi.fn();

    await composeListeners(makeOptions({ publishBridgeDispatcher }));

    expect(publishBridgeDispatcher).toHaveBeenCalledOnce();
    expect(publishBridgeDispatcher).toHaveBeenCalledWith(
      listenerMocks.handlerSet.wsHandle.bridgeDispatcher,
    );
    expect(listenerMocks.createServerHandlerSet.mock.invocationCallOrder[0])
      .toBeLessThan(publishBridgeDispatcher.mock.invocationCallOrder[0]);
    expect(publishBridgeDispatcher.mock.invocationCallOrder[0])
      .toBeLessThan(
        listenerMocks.createProductionPathListenerCoordinator.mock.invocationCallOrder[0],
      );
  });

  it('D-201 Slice 10Z — sweeps unsettled webhook creates with the registration service it gives Settings: started, stopped at close, only while it can', async () => {
    sweepMocks.create.mockClear();
    sweepMocks.runtime.start.mockClear();
    sweepMocks.runtime.stop.mockClear();
    const base = makeOptions();
    let locked = false;
    let paused = false;
    const options = {
      ...base,
      app: {
        ...base.app,
        webhookIngressStoreRef: { tag: 'webhook-ingress-store' },
        webhookDeliveryStoreRef: { tag: 'webhook-delivery-store' },
        // The start finishes replacements a crash left unfinished: none.
        webhookConsumerStoreRef: { listBindings: vi.fn(() => []), pendingReplacements: vi.fn(() => []) },
        connectionStoreRef: { get: vi.fn(() => null) },
        keys: {
          state: vi.fn(() => 'uninitialized'),
          keyProvider: vi.fn(() => () => new Uint8Array(32).fill(9)),
        },
        isVaultUnlocked: () => !locked,
        serverState: { isPaused: () => paused },
      },
    } as unknown as typeof base;
    const result = await composeListeners(options);
    try {
      const serverConfig = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[{
          webhookIngressDeps?: { managedRegistration?: unknown };
        }]>
      ).at(-1)?.[0];
      const managedRegistration = serverConfig?.webhookIngressDeps?.managedRegistration;
      expect(managedRegistration).toBeDefined();
      expect(sweepMocks.create).toHaveBeenCalledTimes(1);
      const deps = (sweepMocks.create.mock.calls as unknown as Array<[{
        service: unknown;
        canRun: () => boolean;
        afterSweep?: (options: { isStopping: () => boolean; canRun: () => boolean }) => Promise<unknown>;
      }]>)[0]![0];
      expect(deps.service).toBe(managedRegistration);
      // D-201 Slice 10AN — and after each, the webhooks whose messages are
      // refused, over the stores and the service the server runs.
      refusalMocks.setAgain.mockClear();
      const isStopping = () => false;
      // D-201 Slice 10AR (10AM finding 29) — and what the sweep reads before
      // each ingress, before each webhook.
      const canRun = () => true;
      await deps.afterSweep!({ isStopping, canRun });
      expect(refusalMocks.setAgain).toHaveBeenCalledWith(expect.objectContaining({
        ingresses: options.app.webhookIngressStoreRef,
        deliveries: options.app.webhookDeliveryStoreRef,
        service: managedRegistration,
        isStopping,
        canRun,
      }));
      expect(sweepMocks.runtime.start).toHaveBeenCalledTimes(1);
      expect(deps.canRun()).toBe(true);
      locked = true;
      expect(deps.canRun()).toBe(false);
      locked = false;
      paused = true;
      expect(deps.canRun()).toBe(false);
      expect(sweepMocks.runtime.stop).not.toHaveBeenCalled();
    } finally {
      await result.server.close();
    }
    expect(sweepMocks.runtime.stop).toHaveBeenCalledTimes(1);
  });

  it('threads live D-201 stores and binding-count retirement authority into WS', async () => {
    const options = makeOptions();
    const store = { tag: 'webhook-ingress-store' };
    const deliveryStore = { tag: 'webhook-delivery-store' };
    const consumerStore = {
      pendingReplacements: vi.fn(() => []), // the start's unfinished replacements: none
      listBindings: vi.fn(() => [
        { ingress_id: 'whi_targettargettargettargettargettarget12' },
        { ingress_id: 'whi_otherotherotherotherotherother123' },
      ]),
    };
    (options.app as unknown as Record<string, unknown>).webhookIngressStoreRef = store;
    (options.app as unknown as Record<string, unknown>).webhookDeliveryStoreRef = deliveryStore;
    (options.app as unknown as Record<string, unknown>).webhookConsumerStoreRef = consumerStore;
    (options.app as unknown as Record<string, unknown>).connectionStoreRef = {
      get: vi.fn(() => null),
    };
    (options.app as unknown as Record<string, unknown>).keys = {
      state: vi.fn(() => 'uninitialized'),
      keyProvider: vi.fn(() => () => new Uint8Array(32).fill(9)),
    };

    await composeListeners(options);

    expect(listenerMocks.createServerHandlerSet).toHaveBeenCalledWith(
      expect.objectContaining({
        webhookIngressDeps: expect.objectContaining({
          store,
          deliveryStore,
          runtimeReadiness: expect.any(Function),
          managedRegistration: expect.objectContaining({
            reconcile: expect.any(Function),
            cleanup: expect.any(Function),
            rebind: expect.any(Function),
          }),
          countConsumerBindings: expect.any(Function),
        }),
      }),
    );
    const serverConfig = (
      listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[unknown]>
    )[0]?.[0];
    const webhookIngressDeps = (serverConfig as {
      webhookIngressDeps?: { countConsumerBindings?: (ingressId: string) => number };
    }).webhookIngressDeps;
    expect(webhookIngressDeps?.countConsumerBindings?.(
      'whi_targettargettargettargettargettarget12',
    )).toBe(1);
    expect((options.execution.executeDeps as {
      operationBoundWebhook?: unknown;
    }).operationBoundWebhook).toEqual(expect.any(Function));
    expect(serverConfig).not.toHaveProperty('webhookProfileListener');
  });

  it('composes managed Stripe registration through the encrypted paired connection', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalFetch = globalThis.fetch;
    const connectionKey = new Uint8Array(32).fill(8);
    const webhookKey = new Uint8Array(32).fill(4);
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => webhookKey,
      newIngressId: () => 'whi_0123456789abcdef0123456789abcdef',
      newPublicId: () => 'opaquePublicId_0123456789abcdef',
      newCredentialSetRef: () => 'whc_0123456789abcdef0123456789abcdef',
    });
    const connectionStore = createConnectionStore(storageDb);
    const authCiphertext = await encodeAuthForStorage({
      type: 'basic',
      username: 'sk_test_COMPOSEDKEY123',
      password: '',
    }, { kind: 'api', name: 'stripe-test' }, () => connectionKey);
    connectionStore.upsert({
      kind: 'api',
      name: 'stripe-test',
      display_name: 'Stripe test account',
      config_json: JSON.stringify({
        vendor: 'stripe',
        base_url: 'https://api.stripe.com',
      }),
      auth_ciphertext: authCiphertext,
      enrolled_at: 1,
      updated_at: 1,
    });
    const rotatedAuthCiphertext = await encodeAuthForStorage({
      type: 'basic',
      username: 'sk_test_COMPOSEDKEY123',
      password: '',
    }, { kind: 'api', name: 'stripe-test-rotated' }, () => connectionKey);
    connectionStore.upsert({
      kind: 'api',
      name: 'stripe-test-rotated',
      display_name: 'Stripe test account rotated key',
      config_json: JSON.stringify({
        vendor: 'stripe',
        base_url: 'https://api.stripe.com',
      }),
      auth_ciphertext: rotatedAuthCiphertext,
      enrolled_at: 2,
      updated_at: 2,
    });
    const ingress = ingressStore.create({
      display_name: 'Managed Stripe events',
      profile_id: 'stripe.event.v1',
      environment: 'test',
      paired_connection_id: 'stripe-test',
      registration_mode: 'managed_endpoint',
      selected_event_types: ['invoice.paid'],
    });
    const endpointUrl = `https://hooks.example.test/v1/webhooks/${ingress.public_id}`;
    const stripeEndpoint = (withSecret: boolean): Record<string, unknown> => ({
      id: 'we_composed123456789',
      object: 'webhook_endpoint',
      livemode: false,
      status: 'enabled',
      url: endpointUrl,
      enabled_events: ['invoice.paid'],
      metadata: {
        recued_ingress_id: ingress.ingress_id,
        recued_profile_id: 'stripe.event.v1',
        recued_environment: 'test',
      },
      ...(withSecret ? { secret: 'whsec_ComposedSecret123' } : {}),
    });
    let deleted = false;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      if (init?.method === 'GET' && value.includes('?')) {
        return new Response(JSON.stringify({
          object: 'list',
          has_more: false,
          data: [],
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (init?.method === 'DELETE') {
        deleted = true;
        return new Response(JSON.stringify({
          id: 'we_composed123456789',
          object: 'webhook_endpoint',
          deleted: true,
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (init?.method === 'GET' && deleted) {
        return new Response(JSON.stringify({ error: { type: 'invalid_request_error' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(stripeEndpoint(init?.method === 'POST')), {
        headers: { 'Content-Type': 'application/json' },
      });
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    globalThis.fetch = fetchImpl as unknown as typeof fetch;
    try {
      const options = makeOptions();
      (options.app as unknown as Record<string, unknown>).webhookIngressStoreRef = ingressStore;
      (options.app as unknown as Record<string, unknown>).connectionStoreRef = connectionStore;
      (options.app as unknown as Record<string, unknown>).keys = {
        state: vi.fn(() => 'unlocked'),
        keyProvider: vi.fn((subkey: string) => () =>
          subkey === 'connection' ? connectionKey : webhookKey),
      };

      await composeListeners(options);
      const serverConfig = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[unknown]>
      )[0]?.[0] as {
        webhookIngressDeps?: {
          managedRegistration?: {
            reconcile(ingressId: string): Promise<unknown>;
            cleanup(ingressId: string, intent: 'disable' | 'retire'): Promise<unknown>;
            rebind(ingressId: string, pairedConnectionId: string): Promise<unknown>;
          };
        };
      };
      await expect(serverConfig.webhookIngressDeps?.managedRegistration?.reconcile(
        ingress.ingress_id,
      )).resolves.toMatchObject({
        remote_endpoint_id: 'we_composed123456789',
        registration_state: 'registered',
        intake_state: 'ready',
      });
      expect(JSON.stringify(await ingressStore.readActiveCredentialVersions(
        ingress.ingress_id,
      ))).toContain('whsec_ComposedSecret123');
      await expect(serverConfig.webhookIngressDeps?.managedRegistration?.rebind(
        ingress.ingress_id,
        'stripe-test-rotated',
      )).resolves.toMatchObject({
        paired_connection_id: 'stripe-test-rotated',
        remote_endpoint_id: 'we_composed123456789',
        registration_state: 'registered',
        intake_state: 'ready',
      });
      await expect(serverConfig.webhookIngressDeps?.managedRegistration?.cleanup(
        ingress.ingress_id,
        'disable',
      )).resolves.toMatchObject({
        remote_endpoint_id: null,
        registration_state: 'managed_pending',
        intake_state: 'disabled',
      });
      expect(fetchImpl).toHaveBeenCalledTimes(6);
      for (const [, init] of fetchImpl.mock.calls) {
        const headers = init?.headers as Headers;
        expect(Buffer.from(
          headers.get('Authorization')!.slice('Basic '.length),
          'base64',
        ).toString('utf8')).toBe('sk_test_COMPOSEDKEY123:');
      }
      await expect(ingressStore.readActiveCredentialVersions(ingress.ingress_id))
        .resolves.toEqual([]);
      expect(ingressStore.listCredentialVersions(ingress.ingress_id))
        .toEqual([expect.objectContaining({ active: false })]);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
    }
  });

  it('composes Telegram singleton registration and preserves its generated secret on update', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalFetch = globalThis.fetch;
    const connectionKey = new Uint8Array(32).fill(8);
    const webhookKey = new Uint8Array(32).fill(4);
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => webhookKey,
      newIngressId: () => 'whi_abcdef0123456789abcdef0123456789',
      newPublicId: () => 'opaqueTelegram_0123456789abcdef',
      newCredentialSetRef: () => 'whc_abcdef0123456789abcdef0123456789',
    });
    const connectionStore = createConnectionStore(storageDb);
    const botToken = '123456:ComposedTelegramBotToken_123456789';
    const authCiphertext = await encodeAuthForStorage({
      type: 'bearer',
      token: botToken,
    }, { kind: 'notification', name: 'telegram-bot' }, () => connectionKey);
    connectionStore.upsert({
      kind: 'notification',
      subtype: 'telegram',
      name: 'telegram-bot',
      display_name: 'Telegram bot',
      config_json: JSON.stringify({ vendor: 'telegram' }),
      auth_ciphertext: authCiphertext,
      enrolled_at: 1,
      updated_at: 1,
    });
    const ingress = ingressStore.create({
      display_name: 'Managed Telegram updates',
      profile_id: 'telegram.bot-webhook.v1',
      environment: 'custom',
      paired_connection_id: 'telegram-bot',
      registration_mode: 'managed_endpoint',
      selected_event_types: ['message'],
    });
    const endpointUrl = `https://hooks.example.test/v1/webhooks/${ingress.public_id}`;
    let remoteUrl = '';
    let remoteEvents: string[] = [];
    let remoteSecret: string | null = null;
    const setSecrets: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      expect(value).toContain(
        `https://api.telegram.org/bot${encodeURIComponent(botToken)}/`,
      );
      if (value.endsWith('/getMe')) {
        return new Response(JSON.stringify({
          ok: true,
          result: {
            id: 123456,
            is_bot: true,
            first_name: 'Recued test bot',
          },
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (value.endsWith('/getWebhookInfo')) {
        return new Response(JSON.stringify({
          ok: true,
          result: {
            url: remoteUrl,
            has_custom_certificate: false,
            pending_update_count: 0,
            ...(remoteUrl.length > 0 ? { allowed_updates: remoteEvents } : {}),
          },
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      if (value.endsWith('/setWebhook')) {
        const body = JSON.parse(String(init?.body)) as {
          url: string;
          allowed_updates: string[];
          secret_token: string;
          drop_pending_updates: boolean;
        };
        expect(body.drop_pending_updates).toBe(false);
        remoteUrl = body.url;
        remoteEvents = body.allowed_updates.slice();
        remoteSecret = body.secret_token;
        setSecrets.push(body.secret_token);
        return new Response(JSON.stringify({ ok: true, result: true }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (value.endsWith('/deleteWebhook')) {
        expect(JSON.parse(String(init?.body))).toEqual({ drop_pending_updates: false });
        remoteUrl = '';
        remoteEvents = [];
        remoteSecret = null;
        return new Response(JSON.stringify({ ok: true, result: true }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error('unexpected Telegram Bot API method');
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    globalThis.fetch = fetchImpl as unknown as typeof fetch;
    try {
      const options = makeOptions();
      (options.app as unknown as Record<string, unknown>).webhookIngressStoreRef = ingressStore;
      (options.app as unknown as Record<string, unknown>).connectionStoreRef = connectionStore;
      (options.app as unknown as Record<string, unknown>).keys = {
        state: vi.fn(() => 'unlocked'),
        keyProvider: vi.fn((subkey: string) => () =>
          subkey === 'connection' ? connectionKey : webhookKey),
      };

      await composeListeners(options);
      const serverConfig = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[unknown]>
      )[0]?.[0] as {
        webhookIngressDeps?: {
          managedRegistration?: {
            reconcile(ingressId: string): Promise<unknown>;
            cleanup(ingressId: string, intent: 'disable' | 'retire'): Promise<unknown>;
          };
        };
      };
      const managed = serverConfig.webhookIngressDeps?.managedRegistration;
      await expect(managed?.reconcile(ingress.ingress_id)).resolves.toMatchObject({
        remote_endpoint_id: telegramTestRemoteId,
        registration_state: 'registered',
        intake_state: 'ready',
      });
      const firstSecret = remoteSecret;
      expect(firstSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await expect(ingressStore.readActiveCredentialVersions(ingress.ingress_id))
        .resolves.toEqual([
          expect.objectContaining({ credentials: { secret_token: firstSecret } }),
        ]);

      ingressStore.update(ingress.ingress_id, {
        selected_event_types: ['callback_query'],
      });
      await expect(managed?.reconcile(ingress.ingress_id)).resolves.toMatchObject({
        registration_state: 'registered',
        selected_event_types: ['callback_query'],
      });
      expect(remoteEvents).toEqual(['callback_query']);
      expect(remoteSecret).toBe(firstSecret);
      expect(setSecrets).toEqual([firstSecret, firstSecret]);

      await expect(managed?.cleanup(ingress.ingress_id, 'disable'))
        .resolves.toMatchObject({
          remote_endpoint_id: null,
          registration_state: 'managed_pending',
          intake_state: 'disabled',
        });
      expect(remoteUrl).toBe('');
      expect(remoteSecret).toBeNull();
      await expect(ingressStore.readActiveCredentialVersions(ingress.ingress_id))
        .resolves.toEqual([]);
      // D-201 Slice 10G — 14 before, plus one read-back of what Telegram kept
      // after each of the create's and the update's setWebhook.
      expect(fetchImpl).toHaveBeenCalledTimes(16);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
    }
  });

  it('composes target-scoped GitHub registration only through personal access tokens', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalFetch = globalThis.fetch;
    const connectionKey = new Uint8Array(32).fill(8);
    const webhookKey = new Uint8Array(32).fill(4);
    const ingressIds = [
      'whi_11111111111111111111111111111111',
      'whi_22222222222222222222222222222222',
    ];
    const publicIds = [
      'opaqueGithubRepo_0123456789abcdef',
      'opaqueGithubOrg_0123456789abcdef',
    ];
    const credentialRefs = [
      'whc_11111111111111111111111111111111',
      'whc_22222222222222222222222222222222',
    ];
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => webhookKey,
      newIngressId: () => ingressIds.shift()!,
      newPublicId: () => publicIds.shift()!,
      newCredentialSetRef: () => credentialRefs.shift()!,
    });
    const connectionStore = createConnectionStore(storageDb);
    const pat = 'github_pat_ComposedPersonalAccessToken_123456789';
    const patCiphertext = await encodeAuthForStorage({
      type: 'bearer',
      token: pat,
    }, { kind: 'api', name: 'github-pat' }, () => connectionKey);
    connectionStore.upsert({
      kind: 'api',
      name: 'github-pat',
      display_name: 'GitHub personal token',
      config_json: JSON.stringify({
        vendor: 'github',
        base_url: 'https://api.github.com',
      }),
      auth_ciphertext: patCiphertext,
      enrolled_at: 1,
      updated_at: 1,
    });
    const oauthCiphertext = await encodeAuthForStorage({
      type: 'bearer',
      token: 'gho_ComposedOAuthAccessToken_123456789',
    }, { kind: 'api', name: 'github-oauth' }, () => connectionKey);
    connectionStore.upsert({
      kind: 'api',
      name: 'github-oauth',
      display_name: 'GitHub OAuth token',
      config_json: JSON.stringify({
        vendor: 'github',
        base_url: 'https://api.github.com',
      }),
      auth_ciphertext: oauthCiphertext,
      enrolled_at: 2,
      updated_at: 2,
    });
    const repositoryIngress = ingressStore.create({
      display_name: 'Managed GitHub repository events',
      profile_id: 'github.webhook.v1',
      environment: 'live',
      paired_connection_id: 'github-pat',
      registration_target: { kind: 'repository', key: 'openai/example' },
      registration_mode: 'managed_endpoint',
      selected_event_types: ['issues'],
    });
    const organizationIngress = ingressStore.create({
      display_name: 'Managed GitHub organization events',
      profile_id: 'github.webhook.v1',
      environment: 'live',
      paired_connection_id: 'github-oauth',
      registration_target: { kind: 'organization', key: 'openai' },
      registration_mode: 'managed_endpoint',
      selected_event_types: ['repository'],
    });
    const endpointUrl =
      `https://hooks.example.test/v1/webhooks/${repositoryIngress.public_id}`;
    let remoteEvents = ['issues'];
    let remoteSecret: string | null = null;
    const sentSecrets: string[] = [];
    const githubHook = (): Record<string, unknown> => ({
      id: 987,
      name: 'web',
      type: 'Repository',
      active: true,
      events: remoteEvents.slice(),
      config: {
        url: endpointUrl,
        content_type: 'json',
        insecure_ssl: '0',
      },
    });
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const value = String(url);
      expect(value.startsWith('https://api.github.com/')).toBe(true);
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${pat}`);
      if (value.startsWith('https://api.github.com/orgs/openai/hooks')) {
        return new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'GET' && value.includes('?')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          name: string;
          active: boolean;
          events: string[];
          config: { url: string; secret: string };
        };
        expect(body).toMatchObject({ name: 'web', active: true });
        expect(body.config.url).toBe(endpointUrl);
        remoteEvents = body.events.slice();
        remoteSecret = body.config.secret;
        sentSecrets.push(body.config.secret);
        return new Response(JSON.stringify(githubHook()), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as {
          active: boolean;
          events: string[];
          config: { url: string; secret: string };
          name?: unknown;
        };
        expect(body.name).toBeUndefined();
        expect(body.config.url).toBe(endpointUrl);
        remoteEvents = body.events.slice();
        remoteSecret = body.config.secret;
        sentSecrets.push(body.config.secret);
        return new Response(JSON.stringify(githubHook()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'GET' && value.endsWith('/hooks/987')) {
        return new Response(JSON.stringify(githubHook()), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`unexpected GitHub API request: ${init?.method} ${value}`);
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    globalThis.fetch = fetchImpl as unknown as typeof fetch;
    try {
      const options = makeOptions();
      (options.app as unknown as Record<string, unknown>).webhookIngressStoreRef = ingressStore;
      (options.app as unknown as Record<string, unknown>).connectionStoreRef = connectionStore;
      (options.app as unknown as Record<string, unknown>).keys = {
        state: vi.fn(() => 'unlocked'),
        keyProvider: vi.fn((subkey: string) => () =>
          subkey === 'connection' ? connectionKey : webhookKey),
      };

      await composeListeners(options);
      const serverConfig = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[unknown]>
      )[0]?.[0] as {
        webhookIngressDeps?: {
          managedRegistration?: {
            reconcile(ingressId: string): Promise<unknown>;
          };
        };
      };
      const managed = serverConfig.webhookIngressDeps?.managedRegistration;
      await expect(managed?.reconcile(repositoryIngress.ingress_id))
        .resolves.toMatchObject({
          remote_endpoint_id: '987',
          registration_state: 'registered',
          intake_state: 'ready',
        });
      expect(remoteSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      await expect(ingressStore.readActiveCredentialVersions(
        repositoryIngress.ingress_id,
      )).resolves.toEqual([
        expect.objectContaining({ credentials: { webhook_secret: remoteSecret } }),
      ]);

      ingressStore.update(repositoryIngress.ingress_id, {
        selected_event_types: ['pull_request'],
      });
      await expect(managed?.reconcile(repositoryIngress.ingress_id))
        .resolves.toMatchObject({
          registration_state: 'registered',
          selected_event_types: ['pull_request'],
        });
      expect(remoteEvents).toEqual(['pull_request']);
      expect(sentSecrets).toEqual([remoteSecret, remoteSecret]);

      const requestsBeforeOAuth = fetchImpl.mock.calls.length;
      await expect(managed?.reconcile(organizationIngress.ingress_id))
        .rejects.toMatchObject({ code: 'connection_unavailable' });
      expect(fetchImpl).toHaveBeenCalledTimes(requestsBeforeOAuth);

      const replacementCiphertext = await encodeAuthForStorage({
        type: 'bearer',
        token: pat,
      }, { kind: 'api', name: 'github-oauth' }, () => connectionKey);
      connectionStore.upsert({
        kind: 'api',
        name: 'github-oauth',
        display_name: 'GitHub replacement personal token',
        config_json: JSON.stringify({
          vendor: 'github',
          base_url: 'https://api.github.com',
        }),
        auth_ciphertext: replacementCiphertext,
        enrolled_at: 2,
        updated_at: 3,
      });
      await expect(managed?.reconcile(organizationIngress.ingress_id))
        .rejects.toMatchObject({ code: 'upstream_rejected' });
      expect(fetchImpl).toHaveBeenCalledTimes(requestsBeforeOAuth + 1);
      expect(String(fetchImpl.mock.calls.at(-1)?.[0])).toBe(
        'https://api.github.com/orgs/openai/hooks?per_page=100&page=1',
      );
      expect(fetchImpl.mock.calls.at(-1)?.[1]?.method).toBe('GET');
      expect(ingressStore.get(organizationIngress.ingress_id)).toMatchObject({
        remote_endpoint_id: null,
        registration_state: 'managed_pending',
        intake_state: 'draft',
      });
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
    }
  });

  it('composes Paddle registration through modern environment-bound API keys', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalFetch = globalThis.fetch;
    const connectionKey = new Uint8Array(32).fill(8);
    const webhookKey = new Uint8Array(32).fill(4);
    const ingressIds = [
      'whi_33333333333333333333333333333333',
      'whi_44444444444444444444444444444444',
    ];
    const publicIds = [
      'opaquePaddleManaged_0123456789abcdef',
      'opaquePaddleLegacy_0123456789abcdef',
    ];
    const credentialRefs = [
      'whc_33333333333333333333333333333333',
      'whc_44444444444444444444444444444444',
    ];
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => webhookKey,
      newIngressId: () => ingressIds.shift()!,
      newPublicId: () => publicIds.shift()!,
      newCredentialSetRef: () => credentialRefs.shift()!,
    });
    const connectionStore = createConnectionStore(storageDb);
    const apiKey =
      `pdl_sdbx_apikey_${'a'.repeat(26)}_${'B'.repeat(22)}_${'C'.repeat(3)}`;
    const enrollBearer = async (name: string, token: string, updatedAt: number) => {
      const ciphertext = await encodeAuthForStorage({
        type: 'bearer',
        token,
      }, { kind: 'api', name }, () => connectionKey);
      connectionStore.upsert({
        kind: 'api',
        name,
        display_name: name,
        config_json: JSON.stringify({
          vendor: 'paddle',
          base_url: 'https://sandbox-api.paddle.com',
        }),
        auth_ciphertext: ciphertext,
        enrolled_at: 1,
        updated_at: updatedAt,
      });
    };
    await enrollBearer('paddle-sandbox', apiKey, 1);
    await enrollBearer('paddle-sandbox-alias', apiKey, 2);
    await enrollBearer('paddle-legacy', 'a'.repeat(50), 3);

    const ingress = ingressStore.create({
      display_name: 'Managed Paddle sandbox events',
      profile_id: 'paddle.notification.v1',
      environment: 'test',
      paired_connection_id: 'paddle-sandbox',
      registration_mode: 'managed_endpoint',
      selected_event_types: ['subscription.updated'],
    });
    const legacyIngress = ingressStore.create({
      display_name: 'Rejected legacy Paddle key',
      profile_id: 'paddle.notification.v1',
      environment: 'test',
      paired_connection_id: 'paddle-legacy',
      registration_mode: 'managed_endpoint',
      selected_event_types: ['transaction.completed'],
    });
    const endpointUrl =
      `https://hooks.example.test/v1/webhooks/${ingress.public_id}`;
    const remoteId = `ntfset_${'a'.repeat(26)}`;
    const endpointSecret = `pdl_${remoteId}_${'S'.repeat(32)}`;
    const expectedDescription =
      `Recued managed webhook | paddle.notification.v1 | test | ${ingress.ingress_id}`;
    let remoteExists = false;
    let remoteDescription = expectedDescription;
    let remoteDestination = endpointUrl;
    let remoteActive = true;
    let remoteApiVersion = 1;
    let remoteSensitive = false;
    let remoteEvents = ['subscription.updated'];
    let remoteTraffic: 'all' | 'platform' | 'simulation' = 'all';
    let searchesBeforeCreate = 0;
    const setting = (): Record<string, unknown> => ({
      id: remoteId,
      description: remoteDescription,
      type: 'url',
      destination: remoteDestination,
      active: remoteActive,
      api_version: remoteApiVersion,
      include_sensitive_fields: remoteSensitive,
      subscribed_events: remoteEvents.map((name) => ({
        name,
        description: `Fixture for ${name}`,
        group: 'Fixture',
        available_versions: [1],
      })),
      endpoint_secret_key: endpointSecret,
      traffic_source: remoteTraffic,
    });
    const responseMeta = { request_id: 'paddle-composition-fixture' };
    const json = (body: unknown, status = 200): Response =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const headers = new Headers(init?.headers);
      expect(url.origin).toBe('https://sandbox-api.paddle.com');
      expect(headers.get('Authorization')).toBe(`Bearer ${apiKey}`);
      expect(headers.get('Paddle-Version')).toBe('1');
      if (url.pathname === '/notification-settings' && init?.method === 'GET') {
        if (!remoteExists) searchesBeforeCreate += 1;
        expect(url.searchParams.get('per_page')).toBe('25');
        expect(url.searchParams.get('order_by')).toBe('id[ASC]');
        expect(headers.get('Skip-Count')).toBe('true');
        return json({
          data: remoteExists ? [setting()] : [],
          meta: {
            ...responseMeta,
            pagination: {
              per_page: 25,
              estimated_total: -1,
              next: `https://sandbox-api.paddle.com/notification-settings?after=${remoteId}`,
              has_more: false,
            },
          },
        });
      }
      if (url.pathname === '/notification-settings' && init?.method === 'POST') {
        expect(searchesBeforeCreate).toBe(2);
        expect(headers.has('Idempotency-Key')).toBe(false);
        expect(JSON.parse(String(init.body))).toEqual({
          type: 'url',
          description: expectedDescription,
          destination: endpointUrl,
          api_version: 1,
          include_sensitive_fields: false,
          subscribed_events: ['subscription.updated'],
          traffic_source: 'all',
        });
        remoteExists = true;
        remoteDescription = expectedDescription;
        remoteDestination = endpointUrl;
        remoteActive = true;
        remoteApiVersion = 1;
        remoteSensitive = false;
        remoteEvents = ['subscription.updated'];
        remoteTraffic = 'all';
        return json({ data: setting(), meta: responseMeta }, 201);
      }
      if (url.pathname === `/notification-settings/${remoteId}`
        && init?.method === 'GET') {
        return remoteExists
          ? json({ data: setting(), meta: responseMeta })
          : json({ error: { code: 'not_found' }, meta: responseMeta }, 404);
      }
      if (url.pathname === `/notification-settings/${remoteId}`
        && init?.method === 'PATCH') {
        expect(headers.has('Idempotency-Key')).toBe(false);
        expect(JSON.parse(String(init.body))).toEqual({
          description: expectedDescription,
          destination: endpointUrl,
          active: true,
          api_version: 1,
          include_sensitive_fields: false,
          subscribed_events: ['subscription.updated'],
          traffic_source: 'all',
        });
        remoteDescription = expectedDescription;
        remoteDestination = endpointUrl;
        remoteActive = true;
        remoteApiVersion = 1;
        remoteSensitive = false;
        remoteEvents = ['subscription.updated'];
        remoteTraffic = 'all';
        return json({ data: setting(), meta: responseMeta });
      }
      if (url.pathname === `/notification-settings/${remoteId}`
        && init?.method === 'DELETE') {
        remoteExists = false;
        return new Response(null, { status: 204 });
      }
      throw new Error(`unexpected Paddle API request: ${init?.method} ${url.href}`);
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    globalThis.fetch = fetchImpl as unknown as typeof fetch;
    try {
      const options = makeOptions();
      (options.app as unknown as Record<string, unknown>).webhookIngressStoreRef = ingressStore;
      (options.app as unknown as Record<string, unknown>).connectionStoreRef = connectionStore;
      (options.app as unknown as Record<string, unknown>).keys = {
        state: vi.fn(() => 'unlocked'),
        keyProvider: vi.fn((subkey: string) => () =>
          subkey === 'connection' ? connectionKey : webhookKey),
      };

      await composeListeners(options);
      const serverConfig = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[unknown]>
      )[0]?.[0] as {
        webhookIngressDeps?: {
          managedRegistration?: {
            reconcile(ingressId: string): Promise<unknown>;
            rebind(ingressId: string, connectionId: string): Promise<unknown>;
            cleanup(ingressId: string, intent: 'disable' | 'retire'): Promise<unknown>;
          };
        };
      };
      const managed = serverConfig.webhookIngressDeps?.managedRegistration;
      await expect(managed?.reconcile(ingress.ingress_id)).resolves.toMatchObject({
        remote_endpoint_id: remoteId,
        registration_state: 'registered',
        intake_state: 'ready',
      });
      await expect(ingressStore.readActiveCredentialVersions(ingress.ingress_id))
        .resolves.toEqual([
          expect.objectContaining({
            credentials: { endpoint_secret_key: endpointSecret },
          }),
        ]);

      remoteDescription = 'Drifted Paddle destination';
      remoteActive = false;
      remoteApiVersion = 2;
      remoteSensitive = true;
      remoteEvents = [];
      remoteTraffic = 'simulation';
      await expect(managed?.reconcile(ingress.ingress_id)).resolves.toMatchObject({
        remote_endpoint_id: remoteId,
        registration_state: 'registered',
      });
      expect(remoteDescription).toBe(expectedDescription);
      expect(remoteActive).toBe(true);
      expect(remoteApiVersion).toBe(1);
      expect(remoteSensitive).toBe(false);
      expect(remoteEvents).toEqual(['subscription.updated']);
      expect(remoteTraffic).toBe('all');

      await expect(managed?.rebind(
        ingress.ingress_id,
        'paddle-sandbox-alias',
      )).resolves.toMatchObject({
        paired_connection_id: 'paddle-sandbox-alias',
        remote_endpoint_id: remoteId,
        registration_state: 'registered',
      });
      expect(remoteExists).toBe(true);

      await expect(managed?.cleanup(ingress.ingress_id, 'disable'))
        .resolves.toMatchObject({
          paired_connection_id: 'paddle-sandbox-alias',
          remote_endpoint_id: null,
          registration_state: 'managed_pending',
          intake_state: 'disabled',
        });
      expect(remoteExists).toBe(false);
      await expect(ingressStore.readActiveCredentialVersions(ingress.ingress_id))
        .resolves.toEqual([]);

      const callsBeforeLegacy = fetchImpl.mock.calls.length;
      await expect(managed?.reconcile(legacyIngress.ingress_id))
        .rejects.toMatchObject({ code: 'connection_unavailable' });
      expect(fetchImpl).toHaveBeenCalledTimes(callsBeforeLegacy);
      expect(ingressStore.get(legacyIngress.ingress_id)).toMatchObject({
        remote_endpoint_id: null,
        registration_state: 'managed_pending',
        intake_state: 'draft',
      });
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
    }
  });

  it('leaves webhooks that check the time off when the clock it names can not be used, and reports trusted readiness', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const originalClockAuthority = process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: (ingressId, eventType) =>
        consumerStore.hasDispatchTarget(ingressId, eventType),
    });
    const auditLog = { get: vi.fn(async () => null) };
    const availableConnections = new Set<string>();
    // D-201 Slice 10AW — and the notification connections (a Telegram bot).
    const notificationConnections = new Set<string>();
    const connectionStore = {
      get: vi.fn((kind: string, name: string) =>
        (kind === 'api' && availableConnections.has(name))
          || (kind === 'notification' && notificationConnections.has(name)) ? { kind, name } : null),
    };
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    process.env.RECUED_PUBLIC_REACHABLE = 'true';
    process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL = 'http://clock.example.test/current-time';
    try {
      listenerMocks.coordinator.status.mockReturnValue([
        {
          listener: 'lan',
          listening: true,
          port: 4711,
          bind_address: '192.168.1.10',
        },
        {
          listener: 'public',
          listening: true,
          port: 443,
          bind_address: '0.0.0.0',
        },
      ]);
      const result = await composeListeners(makeOptions({
        storage: { ...base.storage, auditLog },
        app: {
          ...base.app,
          webhookIngressStoreRef: ingressStore,
          webhookDeliveryStoreRef: deliveryStore,
          webhookConsumerStoreRef: consumerStore,
          connectionStoreRef: connectionStore,
          isVaultUnlocked: () => true,
        },
        exposureDeps: {
          getMachine: () => ({
            current: async () => ({
              resolution: { webhooks: { lan: true, public: true } },
            }),
          }),
        },
      }));
      const config = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
          Record<string, unknown>,
        ]>
      )[0]![0];
      expect(config.webhookProfileListener).toEqual(expect.any(Function));
      expect(config.recipeSaveDeps).toMatchObject({
        webhookConsumerStore: consumerStore,
      });
      expect(config.webhookIngressDeps).toMatchObject({
        profileCapabilities: [
          {
            profile_id: 'generic.static-header-token.v1',
            registration_modes: ['manual', 'operation_bound'],
          },
          {
            profile_id: 'generic.http-basic.v1',
            registration_modes: ['manual'],
          },
          {
            profile_id: 'generic.raw-body-hmac-sha256.v1',
            registration_modes: ['manual'],
          },
          // ⚠ ORDER IS THE ASSERTION HERE — `toMatchObject` matches an array
          // POSITIONALLY, so this list mirrors the mount order in
          // `createBuiltinWebhookDeliveryProfileAdapters`: the always-mounted
          // primitives, then cal, then telegram / github / lemonsqueezy.
          //
          // ⛔ THIS ENTRY WAS MISSING FOR THREE WEEKS AND THE SUITE WAS RED
          // THE WHOLE TIME. `cal.webhook.v1` landed with the Cal.com meeting
          // pack (`0cb353072`) and this inventory was never updated, so the
          // file failed on every run — training everyone to skim past it,
          // which is the expensive part, not the missing line.
          {
            profile_id: 'cal.webhook.v1',
            registration_modes: ['manual'],
          },
          {
            profile_id: 'telegram.bot-webhook.v1',
            registration_modes: ['manual'],
          },
          {
            profile_id: 'github.webhook.v1',
            registration_modes: ['manual'],
          },
          {
            profile_id: 'lemonsqueezy.webhook.v1',
            registration_modes: ['manual'],
          },
        ],
        testDelivery: {
          supports: expect.any(Function),
          deliver: expect.any(Function),
        },
      });
      const runtimeReadiness = (
        config.webhookIngressDeps as {
          runtimeReadiness: (
            ingress: ReturnType<typeof ingressStore.create>,
            profile: NonNullable<ReturnType<typeof webhookProfile>>,
          ) => Promise<Record<string, unknown>>;
        }
      ).runtimeReadiness;
      const raw = ingressStore.create({
        display_name: 'Raw HMAC',
        profile_id: 'generic.raw-body-hmac-sha256.v1',
        environment: 'live',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      await expect(runtimeReadiness(
        raw,
        webhookProfile(raw.profile_id)!,
      )).resolves.toMatchObject({
        endpoint_url: `https://hooks.example.test/v1/webhooks/${raw.public_id}`,
        profile_runtime_available: true,
        paired_connection_available: true,
        listener_available: true,
        public_reachability_enabled: true,
        tls_ready: true,
        clock_ready: true,
        test_delivery_supported: false,
        vault_unlocked: true,
        server_unpaused: true,
      });
      const operationBound = ingressStore.create({
        display_name: 'Operation-bound provider callback',
        profile_id: 'generic.static-header-token.v1',
        environment: 'test',
        paired_connection_id: 'provider-api',
        registration_mode: 'operation_bound',
        selected_event_types: ['delivery'],
      });
      await expect(runtimeReadiness(
        operationBound,
        webhookProfile(operationBound.profile_id)!,
      )).resolves.toMatchObject({ paired_connection_available: false });
      availableConnections.add('provider-api');
      await expect(runtimeReadiness(
        operationBound,
        webhookProfile(operationBound.profile_id)!,
      )).resolves.toMatchObject({ paired_connection_available: true });
      // D-201 Slice 10AW (10AS finding 8) — a managed Telegram webhook's bot is
      // a notification connection, which readiness looked up as an API one:
      // it registered at Telegram and could never be switched on
      // (`paired_connection_unavailable`), unless an API connection of the
      // bot's name happened to stand, which its registration never reads.
      const managedTelegram = ingressStore.create({
        display_name: 'Managed Telegram webhook',
        profile_id: 'telegram.bot-webhook.v1',
        environment: 'live',
        paired_connection_id: 'telegram-bot',
        registration_mode: 'managed_endpoint',
        selected_event_types: ['message'],
      });
      availableConnections.add('telegram-bot');
      await expect(runtimeReadiness(
        managedTelegram,
        webhookProfile(managedTelegram.profile_id)!,
      )).resolves.toMatchObject({ paired_connection_available: false });
      availableConnections.delete('telegram-bot');
      notificationConnections.add('telegram-bot');
      await expect(runtimeReadiness(
        managedTelegram,
        webhookProfile(managedTelegram.profile_id)!,
      )).resolves.toMatchObject({ paired_connection_available: true });
      notificationConnections.add('provider-api');
      availableConnections.delete('provider-api');
      await expect(runtimeReadiness(
        operationBound,
        webhookProfile(operationBound.profile_id)!,
      )).resolves.toMatchObject({ paired_connection_available: false });
      availableConnections.add('provider-api');
      // And the operation-bound recovery's own lookup, handed to the handler.
      const pairedConnectionAvailable = (
        config.webhookIngressDeps as { pairedConnectionAvailable: (id: string, kind: string) => boolean }
      ).pairedConnectionAvailable;
      expect(pairedConnectionAvailable('telegram-bot', 'notification')).toBe(true);
      expect(pairedConnectionAvailable('telegram-bot', 'api')).toBe(false);
      expect(pairedConnectionAvailable('provider-api', 'api')).toBe(true);
      await expect(runtimeReadiness(
        { ...raw, environment: 'test' },
        webhookProfile(raw.profile_id)!,
      )).resolves.toMatchObject({
        test_delivery_supported: true,
      });
      process.env.RECUED_PUBLIC_BASE_URL =
        'https://operator:secret@hooks.example.test/base?leak=true';
      await expect(runtimeReadiness(
        raw,
        webhookProfile(raw.profile_id)!,
      )).resolves.toMatchObject({
        endpoint_url: null,
        tls_ready: false,
      });
      process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test/?';
      await expect(runtimeReadiness(
        raw,
        webhookProfile(raw.profile_id)!,
      )).resolves.toMatchObject({
        endpoint_url: null,
        tls_ready: false,
      });
      process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
      const timestamped = {
        ...raw,
        profile_id: 'generic.timestamped-raw-body-hmac-sha256.v1' as const,
      };
      await expect(runtimeReadiness(
        timestamped,
        webhookProfile(timestamped.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: false,
        clock_ready: false,
        test_delivery_supported: false,
      });
      const stripe = {
        ...raw,
        profile_id: 'stripe.event.v1' as const,
      };
      await expect(runtimeReadiness(
        stripe,
        webhookProfile(stripe.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: false,
        clock_ready: false,
        test_delivery_supported: false,
      });
      const paddle = {
        ...raw,
        profile_id: 'paddle.notification.v1' as const,
        selected_event_types: ['subscription.updated'],
      };
      await expect(runtimeReadiness(
        paddle,
        webhookProfile(paddle.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: false,
        clock_ready: false,
        test_delivery_supported: false,
      });
      const slack = {
        ...raw,
        profile_id: 'slack.request.v0' as const,
      };
      await expect(runtimeReadiness(
        slack,
        webhookProfile(slack.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: false,
        clock_ready: false,
        test_delivery_supported: false,
      });
      const telegram = {
        ...raw,
        profile_id: 'telegram.bot-webhook.v1' as const,
      };
      await expect(runtimeReadiness(
        telegram,
        webhookProfile(telegram.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: false,
      });
      const github = {
        ...raw,
        profile_id: 'github.webhook.v1' as const,
        selected_event_types: ['issues'],
      };
      await expect(runtimeReadiness(
        github,
        webhookProfile(github.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: false,
      });
      await expect(runtimeReadiness(
        { ...github, environment: 'test' },
        webhookProfile(github.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: true,
      });
      process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test:9443';
      await expect(runtimeReadiness(
        telegram,
        webhookProfile(telegram.profile_id)!,
      )).resolves.toMatchObject({
        endpoint_url:
          `https://hooks.example.test:9443/v1/webhooks/${telegram.public_id}`,
        profile_runtime_available: true,
        tls_ready: false,
      });
      await result.server.close();
    } finally {
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
      if (originalClockAuthority === undefined) {
        delete process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL;
      } else {
        process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL = originalClockAuthority;
      }
    }
  });

  /** ⛔ A vendor keeps this address and a confirmed registration is matched
   *  against it, so it must not follow the probe: a Pro server without
   *  `RECUED_PUBLIC_BASE_URL` gets its own name, and keeps it through a probe
   *  that found nothing answering. */
  it('gives a webhook the server\'s own name, whatever the probe says', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: (ingressId, eventType) =>
        consumerStore.hasDispatchTarget(ingressId, eventType),
    });
    const addressStore = createSqlitePublicAddressStore(storageDb);
    const publicAddress = createPublicAddressService({
      configured: () => process.env.RECUED_PUBLIC_BASE_URL,
      hostnames: {
        list: () => [{
          hostname: 'alice.recued.net', listener_ports: [443], enabled: true,
          ownership_status: 'verified', tls_topology: 'server_terminated',
          cert_source: 'recued_acme', cert_fingerprint: 'sha256:ab',
        }],
      },
      store: addressStore,
    });
    delete process.env.RECUED_PUBLIC_BASE_URL;
    process.env.RECUED_PUBLIC_REACHABLE = 'true';
    try {
      const result = await composeListeners(makeOptions({
        storage: { ...base.storage, auditLog: { get: vi.fn(async () => null) }, publicAddress },
        app: {
          ...base.app,
          webhookIngressStoreRef: ingressStore,
          webhookDeliveryStoreRef: deliveryStore,
          webhookConsumerStoreRef: consumerStore,
          connectionStoreRef: { get: vi.fn(() => null) },
          isVaultUnlocked: () => true,
        },
      }));
      const config = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
          Record<string, unknown>,
        ]>
      )[0]![0];
      const runtimeReadiness = (
        config.webhookIngressDeps as {
          runtimeReadiness: (
            ingress: ReturnType<typeof ingressStore.create>,
            profile: NonNullable<ReturnType<typeof webhookProfile>>,
          ) => Promise<Record<string, unknown>>;
        }
      ).runtimeReadiness;
      const raw = ingressStore.create({
        display_name: 'Raw HMAC',
        profile_id: 'generic.raw-body-hmac-sha256.v1',
        environment: 'live',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      const endpoint = `https://alice.recued.net/v1/webhooks/${raw.public_id}`;
      await expect(runtimeReadiness(raw, webhookProfile(raw.profile_id)!))
        .resolves.toMatchObject({ endpoint_url: endpoint });
      // Handing it out keeps it: a name added later moves nothing.
      expect(publicAddress.addressUse('webhooks'))
        .toMatchObject({ source: 'first_use', hostname: 'alice.recued.net' });

      addressStore.putVerdict({
        hostname: 'alice.recued.net', port: 443, probed_at: Date.now(),
        port_open: false, https_ok: false, last_error: 'timeout',
      });
      expect(publicAddress.ownBaseUrls()).toEqual(['https://alice.recued.net']);
      await expect(runtimeReadiness(raw, webhookProfile(raw.profile_id)!))
        .resolves.toMatchObject({ endpoint_url: endpoint });

      // A configured address a vendor may not be given is skipped, not fatal.
      process.env.RECUED_PUBLIC_BASE_URL = 'https://operator:secret@hooks.example.test';
      await expect(runtimeReadiness(raw, webhookProfile(raw.profile_id)!))
        .resolves.toMatchObject({ endpoint_url: endpoint });
      await result.server.close();
    } finally {
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
    }
  });

  /** ⛔ `collection.webhook.public_reachable` was read by NOTHING until
   *  2026-10-10, though both docker-compose files and the Homebrew caveats told
   *  operators to set it: only `RECUED_PUBLIC_REACHABLE` opened the gate. This
   *  drives the REAL composer with the key alone (environment unset) and checks
   *  both webhook surfaces answer to it: the switch the composer hands the
   *  D-128 vendor receiver, and D-201's readiness. */
  /** D-201 Slice 10CC (the owner's ruling of 2026-12-24: a webhook may be
   *  public, and "internal should also work too"). ⛔ The intake was composed
   *  only with `webhooks_enabled` on, so a server with nothing public answered
   *  a Home Assistant in the same house with 404. */
  it('takes a webhook from the own network with webhooks_enabled off and nothing public', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: () => false,
    });
    let lan = true;
    let unlocked = true;
    delete process.env.RECUED_PUBLIC_BASE_URL;
    delete process.env.RECUED_PUBLIC_REACHABLE;
    try {
      listenerMocks.coordinator.status.mockReturnValue([
        { listener: 'lan', listening: true, port: 4711, bind_address: '0.0.0.0' },
        { listener: 'public', listening: false, port: 443, bind_address: '0.0.0.0' },
      ]);
      const result = await composeListeners(makeOptions({
        webhooksEnabled: false,
        storage: { ...base.storage, auditLog: { get: vi.fn(async () => null) } },
        app: {
          ...base.app,
          webhookIngressStoreRef: ingressStore,
          webhookDeliveryStoreRef: deliveryStore,
          webhookConsumerStoreRef: consumerStore,
          connectionStoreRef: { get: vi.fn(() => null) },
          isVaultUnlocked: () => unlocked,
        },
        exposureDeps: {
          getMachine: () => ({
            current: async () => ({ resolution: { webhooks: { lan, public: false } } }),
          }),
        },
      }));
      const config = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
          Record<string, unknown>,
        ]>
      )[0]![0];
      const { runtimeReadiness } = config.webhookIngressDeps as {
        runtimeReadiness: (
          ingress: ReturnType<typeof ingressStore.create>,
          profile: NonNullable<ReturnType<typeof webhookProfile>>,
        ) => Promise<Record<string, unknown>>;
      };
      const camera = ingressStore.create({
        display_name: 'Front door camera',
        profile_id: 'generic.static-header-token.v1',
        environment: 'live',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      const home = `http://192.168.1.10:4711/v1/webhooks/${camera.public_id}`;
      const readiness = await runtimeReadiness(camera, webhookProfile(camera.profile_id)!);
      expect(readiness).toMatchObject({
        endpoint_url: null,
        switched_on: false,
        public_reachability_enabled: false,
        own_network: {
          confirmed_stands: true,
          listener_available: true,
          enabled: true,
          in_container: false,
        },
      });
      const offered = (readiness.own_network as {
        addresses: Array<{ url: string; kind: string }>;
      }).addresses;
      expect(offered[0]).toEqual({ url: home, kind: 'network' });
      expect(offered.at(-1)).toEqual({
        url: `http://127.0.0.1:4711/v1/webhooks/${camera.public_id}`,
        kind: 'computer',
      });
      // Stripe is always on the internet, so it is offered none.
      expect(await runtimeReadiness(
        { ...camera, profile_id: 'stripe.event.v1' },
        webhookProfile('stripe.event.v1')!,
      )).not.toHaveProperty('own_network');

      await ingressStore.writeCredentialVersion(camera.ingress_id, {
        header_name: 'x-camera',
        header_token: 'camera-secret',
      });
      ingressStore.confirmManualRegistration(camera.ingress_id, {
        requires_handshake: false,
        endpoint_url: home,
      });
      ingressStore.enable(camera.ingress_id);
      const intake = config.webhookProfileListener as (
        request: IncomingMessage,
        response: ServerResponse,
        publicId: string,
        listener?: 'lan' | 'public',
      ) => Promise<void>;
      expect(intake).toEqual(expect.any(Function));
      const post = async (
        listener: 'lan' | 'public',
        headers: Record<string, string> = {},
      ): Promise<number> => {
        const server = createHttpServer((req, res) => {
          void intake(req, res, camera.public_id, listener);
        });
        await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
        try {
          const { port } = server.address() as { port: number };
          return (await fetch(`http://127.0.0.1:${port}/v1/webhooks/${camera.public_id}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-camera': 'camera-secret', ...headers },
            body: '{"motion":true}',
          })).status;
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolve) => { server.close(() => resolve()); });
        }
      };
      expect(await post('lan')).toBe(202);
      expect(deliveryStore.listDeliveries(camera.ingress_id)).toHaveLength(1);
      // Nothing from the internet, by either door.
      expect(await post('public')).toBe(404);
      expect(await post('lan', { 'x-forwarded-for': '203.0.113.9' })).toBe(404);
      // The owner's switches, read at every message.
      lan = false;
      expect(await post('lan')).toBe(404);
      lan = true;
      unlocked = false;
      expect(await post('lan')).toBe(404);
      unlocked = true;
      expect(await post('lan', { 'x-camera': 'wrong' })).toBe(401);
      expect(deliveryStore.listDeliveries(camera.ingress_id)).toHaveLength(1);
      await result.server.close();
    } finally {
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
    }
  });

  /** D-201 Slice 10CC. The intake is composed without `webhooks_enabled` now, so
   *  that switch has to close the internet's side by itself. */
  it('⛔ takes nothing from the internet while webhooks_enabled is off, with all else open', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: () => false,
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    process.env.RECUED_PUBLIC_REACHABLE = 'true';
    try {
      listenerMocks.coordinator.status.mockReturnValue([
        { listener: 'lan', listening: true, port: 4711, bind_address: '0.0.0.0' },
        { listener: 'public', listening: true, port: 443, bind_address: '0.0.0.0' },
      ]);
      const shop = ingressStore.create({
        display_name: 'Shop orders',
        profile_id: 'generic.static-header-token.v1',
        environment: 'live',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      await ingressStore.writeCredentialVersion(shop.ingress_id, {
        header_name: 'x-shop',
        header_token: 'shop-secret',
      });
      ingressStore.confirmManualRegistration(shop.ingress_id, {
        requires_handshake: false,
        endpoint_url: `https://hooks.example.test/v1/webhooks/${shop.public_id}`,
      });
      ingressStore.enable(shop.ingress_id);
      const answers: number[] = [];
      for (const webhooksEnabled of [false, true]) {
        const result = await composeListeners(makeOptions({
          webhooksEnabled,
          storage: { ...base.storage, auditLog: { get: vi.fn(async () => null) } },
          app: {
            ...base.app,
            webhookIngressStoreRef: ingressStore,
            webhookDeliveryStoreRef: deliveryStore,
            webhookConsumerStoreRef: consumerStore,
            connectionStoreRef: { get: vi.fn(() => null) },
            isVaultUnlocked: () => true,
          },
          exposureDeps: {
            getMachine: () => ({
              current: async () => ({ resolution: { webhooks: { lan: true, public: true } } }),
            }),
          },
        }));
        const intake = (
          listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
            Record<string, unknown>,
          ]>
        ).at(-1)![0].webhookProfileListener as (
          request: IncomingMessage,
          response: ServerResponse,
          publicId: string,
          listener?: 'lan' | 'public',
        ) => Promise<void>;
        for (const listener of ['public', 'lan'] as const) {
          const server = createHttpServer((req, res) => {
            void intake(req, res, shop.public_id, listener);
          });
          await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
          const { port } = server.address() as { port: number };
          answers.push((await fetch(`http://127.0.0.1:${port}/v1/webhooks/${shop.public_id}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-shop': 'shop-secret' },
            body: `{"order":${String(answers.length)}}`,
          })).status);
          server.closeAllConnections();
          await new Promise<void>((resolve) => { server.close(() => resolve()); });
        }
        await result.server.close();
      }
      expect(answers).toEqual([404, 404, 202, 202]);
    } finally {
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
    }
  });

  it('opens both webhook surfaces on collection.webhook.public_reachable alone, live', async () => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: (ingressId, eventType) =>
        consumerStore.hasDispatchTarget(ingressId, eventType),
    });
    const runtimeConfig = createRuntimeConfigStore({});
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    delete process.env.RECUED_PUBLIC_REACHABLE;
    try {
      const result = await composeListeners(makeOptions({
        runtimeConfig,
        storage: { ...base.storage, auditLog: { get: vi.fn(async () => null) } },
        app: {
          ...base.app,
          webhookIngressStoreRef: ingressStore,
          webhookDeliveryStoreRef: deliveryStore,
          webhookConsumerStoreRef: consumerStore,
          connectionStoreRef: { get: vi.fn(() => null) },
          isVaultUnlocked: () => true,
        },
        exposureDeps: {
          getMachine: () => ({
            current: async () => ({
              resolution: { webhooks: { lan: true, public: true } },
            }),
          }),
        },
      }));
      const receiverSwitch = (
        listenerMocks.composeWebhookListeners.mock.calls as unknown as Array<[
          { publicReachable?: () => boolean },
        ]>
      )[0]![0].publicReachable;
      const config = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
          Record<string, unknown>,
        ]>
      )[0]![0];
      const runtimeReadiness = (
        config.webhookIngressDeps as {
          runtimeReadiness: (
            ingress: ReturnType<typeof ingressStore.create>,
            profile: NonNullable<ReturnType<typeof webhookProfile>>,
          ) => Promise<Record<string, unknown>>;
        }
      ).runtimeReadiness;
      const raw = ingressStore.create({
        display_name: 'Raw HMAC',
        profile_id: 'generic.raw-body-hmac-sha256.v1',
        environment: 'live',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      const d201Open = async (): Promise<unknown> =>
        (await runtimeReadiness(raw, webhookProfile(raw.profile_id)!))
          .public_reachability_enabled;

      expect(receiverSwitch?.()).toBe(false);
      await expect(d201Open()).resolves.toBe(false);

      runtimeConfig.set('collection.webhook.public_reachable', true);
      expect(receiverSwitch?.()).toBe(true);
      await expect(d201Open()).resolves.toBe(true);

      runtimeConfig.set('collection.webhook.public_reachable', false);
      expect(receiverSwitch?.()).toBe(false);
      await expect(d201Open()).resolves.toBe(false);
      await result.server.close();
    } finally {
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
    }
  });

  it.each([
    ['the outside clock it names', 'https://clock.example.test/current-time'],
    ['its own clock when it names none', undefined],
  ])('mounts webhooks that check the time with %s', async (_which, outsideClock) => {
    const originalBase = process.env.RECUED_PUBLIC_BASE_URL;
    const originalReachable = process.env.RECUED_PUBLIC_REACHABLE;
    const originalClockAuthority = process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL;
    const base = makeOptions();
    const ingressStore = createWebhookIngressStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(4),
    });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore });
    const deliveryStore = createWebhookDeliveryStore(storageDb, {
      getEncryptionKey: () => new Uint8Array(32).fill(5),
      hasDispatchTarget: (ingressId, eventType) =>
        consumerStore.hasDispatchTarget(ingressId, eventType),
    });
    const fetchImpl = vi.fn(async (
      input: string | URL | Request,
      _init?: RequestInit,
    ) => {
      const nonce = new URL(String(input)).searchParams.get('_recued_clock_probe')!;
      return new Response(null, {
        status: 204,
        headers: {
          Date: new Date(Date.now()).toUTCString(),
          'X-Recued-Clock-Nonce': nonce,
        },
      });
    });
    process.env.RECUED_PUBLIC_BASE_URL = 'https://hooks.example.test';
    process.env.RECUED_PUBLIC_REACHABLE = 'true';
    if (outsideClock === undefined) delete process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL;
    else process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL = outsideClock;
    const probes = outsideClock === undefined ? 0 : 1;
    vi.stubGlobal('fetch', fetchImpl);
    try {
      listenerMocks.coordinator.status.mockReturnValue([
        {
          listener: 'lan',
          listening: true,
          port: 4711,
          bind_address: '192.168.1.10',
        },
        {
          listener: 'public',
          listening: true,
          port: 443,
          bind_address: '0.0.0.0',
        },
      ]);
      const result = await composeListeners(makeOptions({
        storage: { ...base.storage, auditLog: { get: vi.fn(async () => null) } },
        app: {
          ...base.app,
          webhookIngressStoreRef: ingressStore,
          webhookDeliveryStoreRef: deliveryStore,
          webhookConsumerStoreRef: consumerStore,
          isVaultUnlocked: () => true,
        },
        exposureDeps: {
          getMachine: () => ({
            current: async () => ({
              resolution: { webhooks: { lan: true, public: true } },
            }),
          }),
        },
      }));
      expect(fetchImpl).not.toHaveBeenCalled();
      const config = (
        listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
          Record<string, unknown>,
        ]>
      )[0]![0];
      const runtimeReadiness = (
        config.webhookIngressDeps as {
          runtimeReadiness: (
            ingress: ReturnType<typeof ingressStore.create>,
            profile: NonNullable<ReturnType<typeof webhookProfile>>,
          ) => Promise<Record<string, unknown>>;
        }
      ).runtimeReadiness;
      const timestamped = ingressStore.create({
        display_name: 'Timestamped test ingress',
        profile_id: 'generic.timestamped-raw-body-hmac-sha256.v1',
        environment: 'test',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['delivery'],
      });
      await expect(runtimeReadiness(
        timestamped,
        webhookProfile(timestamped.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: true,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(probes);
      if (outsideClock !== undefined) {
        const requestUrl = new URL(String(fetchImpl.mock.calls[0]![0]));
        expect(requestUrl.origin + requestUrl.pathname)
          .toBe('https://clock.example.test/current-time');
        expect(requestUrl.searchParams.get('_recued_clock_probe'))
          .toMatch(/^[0-9a-f]{32}$/);
        expect(fetchImpl.mock.calls[0]![1]).toMatchObject({
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
        });
        expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers)
          .get('x-recued-clock-nonce')).toBe(
          requestUrl.searchParams.get('_recued_clock_probe'),
        );
      }
      await expect(runtimeReadiness(
        timestamped,
        webhookProfile(timestamped.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
      });
      expect(fetchImpl).toHaveBeenCalledTimes(probes);
      const stripe = ingressStore.create({
        display_name: 'Stripe profile runtime proof',
        profile_id: 'stripe.event.v1',
        environment: 'test',
        paired_connection_id: 'stripe-test',
        registration_mode: 'managed_endpoint',
        selected_event_types: ['invoice.paid'],
      });
      await expect(runtimeReadiness(
        stripe,
        webhookProfile(stripe.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: true,
      });
      const paddle = ingressStore.create({
        display_name: 'Paddle profile runtime proof',
        profile_id: 'paddle.notification.v1',
        environment: 'test',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['subscription.updated'],
      });
      await expect(runtimeReadiness(
        paddle,
        webhookProfile(paddle.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: false,
      });
      const slack = ingressStore.create({
        display_name: 'Slack profile runtime proof',
        profile_id: 'slack.request.v0',
        environment: 'test',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['event_callback'],
      });
      await expect(runtimeReadiness(
        slack,
        webhookProfile(slack.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: false,
      });
      const slackSlashCommand = ingressStore.create({
        display_name: 'Slack slash-command runtime proof',
        profile_id: 'slack.slash-command.v1',
        environment: 'test',
        paired_connection_id: null,
        registration_mode: 'manual',
        selected_event_types: ['slash_command'],
      });
      await expect(runtimeReadiness(
        slackSlashCommand,
        webhookProfile(slackSlashCommand.profile_id)!,
      )).resolves.toMatchObject({
        profile_runtime_available: true,
        clock_ready: true,
        test_delivery_supported: false,
      });
      // All timestamped adapters share the same bounded authority evidence;
      // composing Stripe, Paddle, and either Slack profile does not add
      // another clock path, and the server's own clock asks nobody.
      expect(fetchImpl).toHaveBeenCalledTimes(probes);
      await result.server.close();
    } finally {
      vi.unstubAllGlobals();
      if (originalBase === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = originalBase;
      if (originalReachable === undefined) delete process.env.RECUED_PUBLIC_REACHABLE;
      else process.env.RECUED_PUBLIC_REACHABLE = originalReachable;
      if (originalClockAuthority === undefined) {
        delete process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL;
      } else {
        process.env.RECUED_WEBHOOK_CLOCK_AUTHORITY_URL = originalClockAuthority;
      }
    }
  });

  // D-425 § 3 — the public port asks the stores of names and certificates at
  // every handshake. Its certificate holder stays empty (asserted below), so
  // without these three no name is ever served over https.
  it('hands the public port the names and certificates the server holds', async () => {
    const lookup = vi.fn(() => null);
    const prepare = vi.fn(async () => undefined);
    const names = { get: vi.fn(() => null), list: () => [] };
    const base = makeOptions();
    const result = await composeListeners(makeOptions({
      storage: { ...base.storage, hostnameRegistryStore: names },
      tlsDomainDeps: { getStore: () => ({ lookup, prepare }) },
    }));
    const [composed] = listenerMocks.createProductionPathListenerCoordinator.mock.lastCall as unknown as [{
      hostname_binding_lookup(name: string): unknown;
      tls_domain_lookup(name: string): unknown;
      tls_domain_prepare(name: string): Promise<void>;
    }];
    expect(composed.hostname_binding_lookup('shop.example.test')).toBeNull();
    expect(names.get).toHaveBeenCalledWith('shop.example.test');
    expect(composed.tls_domain_lookup('shop.example.test')).toBeNull();
    expect(lookup).toHaveBeenCalledWith('shop.example.test');
    await composed.tls_domain_prepare('shop.example.test');
    expect(prepare).toHaveBeenCalledWith('shop.example.test');
    await result.server.close();
  });

  // D-426 § 5 — saving retries the public port, reading only reports how it is.
  it('reports the Reception switch independently of a failed bind, pause or another public path', async () => {
    const lan = { listener: 'lan', listening: true, port: 4711, bind_address: '0.0.0.0' };
    const failed = { ...lan, listener: 'public', listening: false, port: 443, failure: 'port_in_use' };
    const open = { ...lan, listener: 'public', port: 8443 };
    let reception = true;
    let paused = true;
    const rebind = vi.fn(async () => undefined);
    const current = async () => ({ resolution: { reception: { public: reception } } });
    const base = makeOptions();
    const result = await composeListeners(makeOptions({
      app: { ...base.app, serverState: { isPaused: () => paused } },
      exposureDeps: { getMachine: () => ({ rebind, current }) },
      receptionRpcDeps: { now: () => 100 },
      receptionPortDeps: {},
    }));
    try {
      const [config] = listenerMocks.createServerHandlerSet.mock.lastCall as unknown as [{ receptionRpcDeps: ReceptionRpcDeps }];
      const [{ reception_programs: paths }] = listenerMocks.createProductionPathListenerCoordinator.mock.lastCall as unknown as [{
        reception_programs: import('@recued/server-tls').ReceptionPrograms;
      }];
      const { handlers } = makeReceptionHandlers(config.receptionRpcDeps)!;
      const client = { ws: {}, instance_id: 'paired', realm: 'owner', display_name: 'owner', connected_at: 1 };
      const set = (port: number) => handlers['reception.program.set']({ word: 'shop', port }, client);
      const list = () => handlers['reception.program.list']({}, client);
      listenerMocks.coordinator.status.mockReturnValue([lan, failed]);
      const down = { reception_public: true, public_port: { port: 443, listening: false, failure: 'port_in_use' } };
      expect(await list()).toEqual({ ...down, programs: [] });
      for (const port of [4711, 443]) await expect(set(port)).rejects.toMatchObject({ code: 'port_is_recueds' });
      expect(rebind).not.toHaveBeenCalled();
      const saved = await set(8080);
      expect(saved).toMatchObject({ ...down, program: { word: 'shop', port: 8080 } });
      expect(paths.portFor('shop')).toBe(8080);
      expect(paths.isPaused()).toBe(true);
      paused = false;
      expect(paths.isPaused()).toBe(false);
      expect((await list()).programs).toEqual([saved.program]);
      expect(rebind).toHaveBeenCalledOnce();
      rebind.mockImplementationOnce(async () => { listenerMocks.coordinator.status.mockReturnValue([lan, open]); });
      const up = { port: 8443, listening: true };
      expect(await set(8080)).toMatchObject({ reception_public: true, public_port: up });
      reception = false;
      expect(await list()).toEqual({ reception_public: false, public_port: up, programs: [saved.program] });
      await expect(set(8443)).rejects.toMatchObject({ code: 'port_is_recueds' });
      await handlers['reception.program.remove']({ word: 'shop' }, client);
      expect(paths.portFor('shop')).toBeNull();
      expect(rebind).toHaveBeenCalledTimes(2);
    } finally {
      await result.server.close();
    }
  });

  // D-425 § 2 — a name that opens another program needs the public port open,
  // whoever changes the name, and the answer to the owner says how it went.
  it('lets the public port follow the names until the server stops', async () => {
    const names = createHostnameRegistryStore(storageDb);
    const rebind = vi.fn(async () => undefined);
    const base = makeOptions();
    const result = await composeListeners(makeOptions({
      storage: { ...base.storage, hostnameRegistryStore: names },
      exposureDeps: { getMachine: () => ({ rebind }) },
    }));
    const [composed] = listenerMocks.createProductionPathListenerCoordinator.mock.lastCall as unknown as [{
      named_programs: { portFor(name: string): number | null; any(): boolean };
    }];
    const { publicPort } = (listenerMocks.createServerHandlerSet.mock.lastCall as unknown as [{
      hostnameDeps: { publicPort: { settle(): Promise<unknown>; ownPorts(): number[] } };
    }])[0].hostnameDeps;

    // As the services do that verify names and follow the subscription.
    const elsewhere = createHostnameRegistryStore(storageDb);
    elsewhere.upsert({ hostname: 'shop.example.test', server_identity_id: 's', cert_source: 'byo_uploaded', enabled: true });
    elsewhere.setProgramPort('shop.example.test', 8791);
    rebind.mockClear();
    elsewhere.setOwnership({ hostname: 'shop.example.test', status: 'verified' });
    expect(rebind).toHaveBeenCalledTimes(1);
    expect(composed.named_programs.portFor('shop.example.test')).toBe(8791);
    elsewhere.setProgramPort('shop.example.test', 8792);
    expect(rebind).toHaveBeenCalledTimes(1);
    elsewhere.setEnabled('shop.example.test', false);
    expect(rebind).toHaveBeenCalledTimes(2);
    expect(composed.named_programs.any()).toBe(false);

    const lan = { listener: 'lan', listening: true, port: 4711, bind_address: '0.0.0.0', tls: false };
    const open = { ...lan, listener: 'public', port: 8443 };
    const closed = { ...open, listening: false, port: 443, failure: 'port_in_use' };
    listenerMocks.coordinator.status.mockReturnValue([lan, open]);
    expect(await publicPort.settle()).toEqual({ port: 8443, listening: true });
    expect(rebind).toHaveBeenCalledTimes(3);
    expect(publicPort.ownPorts()).toEqual(expect.arrayContaining([4711, 8443, 443]));
    listenerMocks.coordinator.status.mockReturnValue([lan, closed]);
    expect(await publicPort.settle()).toEqual({ port: 443, listening: false, failure: 'port_in_use' });

    await result.server.close();
    rebind.mockClear();
    elsewhere.setEnabled('shop.example.test', true);
    expect(rebind).not.toHaveBeenCalled();
  });

  it('returns the handler set, path listener coordinator, LAN bind address, and server facade', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      const result = await composeListeners(makeOptions());

      expect(result.serverHandlerSet).toBe(listenerMocks.handlerSet);
      expect(result.listenerCoordinator).toBe(listenerMocks.coordinator);
      // Bind and advertised are DIFFERENT values now, deliberately: binding a
      // single LAN address stops serving loopback, which is the one origin the
      // bundled webclient can boot from. `0.0.0.0` serves both; the LAN IP is
      // what the pairing address hints publish.
      expect(result.lanBindAddress).toBe('0.0.0.0');
      expect(result.lanAdvertisedAddress).toBe('192.168.1.10');
      expect(result.server.wsServer).toBe(listenerMocks.handlerSet.wsHandle);
      expect(result.server.port).toBe(4711);
      // ⚠⚠ THIS ASSERTED `1` AND THEREBY PINNED A DEFECT (audit P2-14). Resolving
      // ONCE is right for the BIND — the listener's address must not move under
      // a running socket — and wrong for the port mapping, which closed over the
      // same boot-time value and kept naming a host we may no longer be after a
      // DHCP renewal. The planner's DHCP-move branch could never fire because
      // production never supplied a changed address.
      // ⇒ What must hold is that the BIND is resolved once and the value it
      // produced is the one the listener got; the additional reads are the
      // mapping asking "where am I now".
      expect(listenerMocks.resolveLanAddress.mock.calls.length).toBeGreaterThanOrEqual(1);
      expect(listenerMocks.createCertChainHolder).toHaveBeenCalledWith(null);
      expect(
        listenerMocks.createProductionPathListenerCoordinator,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          handlers: listenerMocks.handlerSet.handlers,
          upgradeHandlers: listenerMocks.handlerSet.upgradeHandlers,
          legacyAliases: listenerMocks.handlerSet.legacyAliases,
          rootHandler: listenerMocks.handlerSet.rootHandler,
          lanRootHandler: listenerMocks.handlerSet.lanRootHandler,
          cert_chain: listenerMocks.certChain,
          lan_port: 1234,
          public_port: 443,
          log: expect.any(Function),
        }),
      );

      await result.server.close();

      expect(listenerMocks.handlerSet.close).toHaveBeenCalledTimes(1);
      expect(listenerMocks.coordinator.stop).toHaveBeenCalledTimes(1);
      expect(logSpy).toHaveBeenCalledWith(
        '[network] LAN bind: 0.0.0.0 (reachable at 127.0.0.1 + 192.168.1.10;'
        + ' source=detected; candidates=1)',
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  // ── LAN bind override + default-route hint ──────────────────────────
  //
  // `resolveLanAddress` has accepted both inputs since the W3.5 P2 fold and
  // the boot path supplied NEITHER — it called `resolveLanAddress()` bare, so
  // the documented "Settings → Server → Network override" reached nothing and
  // every multi-homed host resolved ambiguously and bound loopback.

  it('threads the owner override AND the default-route hint into the resolver', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const runtimeConfig = {
      get: vi.fn((key: string) => {
        if (key === 'network.lan_bind_address') return '192.168.1.121';
        if (key === 'public_port') return 443;
        // D-273 — the composer now also reads the port-mapping toggle.
        if (key === 'network.auto_port_mapping') return false;
        if (key === 'network.trusted_proxies') return 'own network';
        throw new Error(`unexpected key ${key}`);
      }),
    };

    try {
      await composeListeners(makeOptions({ runtimeConfig }));

      expect(runtimeConfig.get).toHaveBeenCalledWith('network.lan_bind_address');
      expect(listenerMocks.resolveLanAddress).toHaveBeenCalledWith({
        override: '192.168.1.121',
        defaultRouteGateway: '192.168.1.1',
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('names what it cannot read in network.trusted_proxies, at the start and when it changes', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runtimeConfig = createRuntimeConfigStore({ 'network.auto_port_mapping': false });
    const passedOver = () => warnSpy.mock.calls.map(([said]) => String(said)).filter((said) => said.includes('network.trusted_proxies'));
    try {
      await composeListeners(makeOptions({ runtimeConfig }));
      expect(passedOver()).toEqual([]);
      runtimeConfig.set('network.trusted_proxies', 'own network, my proxy');
      expect(passedOver()).toEqual([expect.stringContaining("passed over 'my proxy'")]);
      warnSpy.mockClear();
      await composeListeners(makeOptions({ runtimeConfig }));
      expect(passedOver()).toEqual([expect.stringContaining("passed over 'my proxy'")]);
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it('the page that asks the owner and the programs that Recued opens go by network.trusted_proxies', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const runtimeConfig = createRuntimeConfigStore({ 'network.auto_port_mapping': false });
    const base = makeOptions(), stub = {};
    try {
      await composeListeners(makeOptions({
        runtimeConfig, execution: { ...base.execution, notificationBlock: stubNotificationBlock() }, app: { ...base.app, keys: { keyProvider: () => () => undefined } },
        storage: { ...base.storage, publicEndpointRegistryStoreRef: stub, receptionRateLimiterRef: stub, ipBlockStoreRef: stub },
      }));
      const [config] = (listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[import('../server.js').ServerConfig]>).at(-1)!;
      const [{ program_visitor }] = listenerMocks.createProductionPathListenerCoordinator.mock.lastCall as unknown as [{ program_visitor: import('@recued/server-tls').ProgramVisitor }];
      const request = { headers: { 'x-forwarded-for': '8.8.8.8' }, socket: { remoteAddress: '192.168.1.2' } } as never;
      const visitor = () => [config.askLandingPortDeps!.abuse.visitorOf(request).address, program_visitor(request)];
      expect(visitor()).toEqual(['8.8.8.8', '8.8.8.8']);
      runtimeConfig.set('network.trusted_proxies', 'none');
      expect(visitor()).toEqual(['192.168.1.2', null]);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('passes an undefined override when there is no config store (dbless boot)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await composeListeners(makeOptions());
      expect(listenerMocks.resolveLanAddress).toHaveBeenCalledWith({
        override: undefined,
        defaultRouteGateway: '192.168.1.1',
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('WARNS loudly when the resolver rejected the override, naming the alternatives', async () => {
    // A dropped override reads exactly like one that was never saved. The
    // owner set this value precisely because the server was unreachable, so
    // silence here sends them looking in the wrong place.
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    listenerMocks.resolveLanAddress.mockReturnValue({
      address: '10.0.0.5',
      bind_address: '0.0.0.0',
      source: 'detected',
      candidates: [{ address: '10.0.0.5', iface: 'en0' }],
      override_ignored: { value: '192.168.1.121', reason: 'not_bindable_on_this_host' },
    });

    try {
      await composeListeners(makeOptions());

      const warning = String(warnSpy.mock.calls.at(-1)?.[0] ?? '');
      expect(warning).toContain('192.168.1.121'); // the value that lost
      expect(warning).toContain('not_bindable_on_this_host'); // why
      expect(warning).toContain('10.0.0.5'); // what bound instead
      expect(warning).toContain('en0'); // what the machine does offer
    } finally {
      warnSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('stays quiet when the override was honoured', async () => {
    // Without this, an unconditional warning would satisfy the assertion
    // above and stand as a permanent false alarm on every healthy boot.
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    listenerMocks.resolveLanAddress.mockReturnValue({
      address: '192.168.1.121',
      bind_address: '192.168.1.121',
      source: 'override',
      candidates: [{ address: '192.168.1.121', iface: 'en0' }],
    });

    try {
      await composeListeners(makeOptions());
      const warnings = warnSpy.mock.calls
        .map((c) => String(c[0] ?? ''))
        .filter((m) => m.includes('lan_bind_address'));
      expect(warnings).toEqual([]);
    } finally {
      warnSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('threads the configured public_port into the path listener coordinator', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const runtimeConfig = {
      get: vi.fn((key: string) => {
        if (key === 'public_port') return 8443;
        if (key === 'network.lan_bind_address') return '';
        if (key === 'network.trusted_proxies') return 'own network';
        throw new Error(`unexpected key ${key}`);
      }),
    };

    try {
      await composeListeners(makeOptions({ runtimeConfig }));

      expect(runtimeConfig.get).toHaveBeenCalledWith('public_port');
      expect(
        listenerMocks.createProductionPathListenerCoordinator,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          lan_port: 1234,
          public_port: 8443,
        }),
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  it('threads the canonical form-response store into the owner read RPC deps', async () => {
    const base = makeOptions();
    const formResponseStore = { tag: 'form-response-store' };

    await composeListeners(makeOptions({
      storage: {
        ...base.storage,
        formResponseStoreRef: formResponseStore,
      },
    }));

    expect(listenerMocks.createServerHandlerSet).toHaveBeenCalledWith(
      expect.objectContaining({
        formResponseDeps: { store: formResponseStore },
      }),
    );
  });

  it('threads the sealed seller claim store and Reception URL authority into the server handler set', async () => {
    const base = makeOptions();
    const sellerClaimStore = { tag: 'seller-claim-store' };
    const receptionRpcDeps = { getShareBaseUrl: () => 'https://seller.example' };

    await composeListeners(makeOptions({
      app: {
        ...base.app,
        sellerClaimStoreRef: sellerClaimStore,
      },
      receptionRpcDeps,
    }));

    expect(listenerMocks.createServerHandlerSet).toHaveBeenCalledWith(
      expect.objectContaining({
        sellerClaimStore,
        receptionRpcDeps,
      }),
    );
  });
});

describe('composeListeners — D-299 the Reception pair carry reaches the pack install', () => {
  it('publishes an accessor that reads the Reception substrate at call time', async () => {
    const endpoints = { tag: 'endpoints' };
    const pairs = { tag: 'pairs' };
    const door = { tag: 'door' };
    let pairStore: unknown = pairs;
    const options = makeOptions({
      receptionRpcDeps: {
        getStore: () => endpoints,
        getIntakeRecipePairStore: () => pairStore,
        getDoorBindDeps: () => door,
      },
    });
    await composeListeners(options);
    const publish = (options as unknown as { rpc: { publishReceptionPairs: ReturnType<typeof vi.fn> } })
      .rpc.publishReceptionPairs;
    expect(publish).toHaveBeenCalledTimes(1);
    const get = publish.mock.calls[0]![0] as () => Record<string, unknown> | undefined;
    expect(get()).toMatchObject({ endpoints, pairs, door });
    // No pair store (yet) ⇒ nothing to carry, and the install proceeds as before.
    pairStore = undefined;
    expect(get()).toBeUndefined();
  });

  it('publishes nothing on a server with no Reception substrate', async () => {
    const options = makeOptions();
    await composeListeners(options);
    expect((options as unknown as { rpc: { publishReceptionPairs: ReturnType<typeof vi.fn> } })
      .rpc.publishReceptionPairs).not.toHaveBeenCalled();
  });
});

describe('composeListeners — D-165 vendor OAuth wiring (slice 2b Piece W)', () => {
  const SIGNING_IDENTITY = { identity: { tag: 'server-identity' } };

  const appWith = (
    over: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    ...makeOptions().app,
    ...over,
  });

  const configFromCall = (): Record<string, unknown> => {
    const calls = listenerMocks.createServerHandlerSet.mock
      .calls as unknown as Array<[Record<string, unknown>]>;
    return calls[0]![0];
  };

  it('hands the connection rpc deps the key provider even while keys are uninitialized', async () => {
    // ⛔ A new server composes with keys 'uninitialized' and its first pairing
    // unlocks the vault IN-PROCESS. Gating `getEncryptionKey` on the compose-time
    // state left that whole first session key-less: connections were stored as
    // base64 JSON, probes said `unknown` with no reason, and after a restart the
    // rows failed AEAD (driven live against HubSpot 2026-10-08). The provider's
    // closure re-reads the state per call, so it is always safe to hand over.
    const provider = vi.fn(() => null);
    const keyProvider = vi.fn(() => provider);
    await composeListeners(
      makeOptions({
        app: appWith({
          connectionStoreRef: { tag: 'connection-store' },
          keys: { state: vi.fn(() => 'uninitialized'), keyProvider },
        }),
      }),
    );

    const connectionDeps = configFromCall().connectionDeps as
      | { getEncryptionKey?: () => Uint8Array | null }
      | undefined;
    expect(keyProvider).toHaveBeenCalledWith('connection');
    expect(connectionDeps?.getEncryptionKey).toBe(provider);
  });

  it('wires both the start rpc deps + the /oauth/complete port deps off ONE shared flow + result store when signing identity + connection store are present', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await composeListeners(
        makeOptions({
          signingIdentity: SIGNING_IDENTITY,
          app: appWith({ connectionStoreRef: { tag: 'connection-store' } }),
        }),
      );

      const config = configFromCall();
      const connectionDeps = config.connectionDeps as
        | {
            vendorOAuthStart?: Record<string, unknown>;
            vendorOAuthResult?: Record<string, unknown>;
          }
        | undefined;
      const oauthCompletePortDeps = config.oauthCompletePortDeps as
        | Record<string, unknown>
        | undefined;

      // start-side deps (under connectionDeps, gated on the connection store)
      expect(connectionDeps?.vendorOAuthStart).toBeDefined();
      expect(connectionDeps?.vendorOAuthStart?.identity).toBe(
        SIGNING_IDENTITY.identity,
      );
      expect(connectionDeps?.vendorOAuthStart?.flowStore).toBeDefined();
      expect(typeof connectionDeps?.vendorOAuthStart?.serverPublicUrl).toBe(
        'function',
      );
      // result-claim deps (slice 3 — under connectionDeps, same gate)
      expect(connectionDeps?.vendorOAuthResult?.resultStore).toBeDefined();

      // complete-side deps (independent mount seam)
      expect(oauthCompletePortDeps).toBeDefined();
      expect(oauthCompletePortDeps?.identity).toBe(SIGNING_IDENTITY.identity);
      expect(oauthCompletePortDeps?.resultStore).toBeDefined();
      expect(typeof oauthCompletePortDeps?.onCompleted).toBe('function');

      // The start handler and the complete handler MUST share the SAME flow
      // store instance — that's the start↔complete handoff (put then take).
      expect(oauthCompletePortDeps?.flowStore).toBe(
        connectionDeps?.vendorOAuthStart?.flowStore,
      );
      // ...and the complete handler + the result-claim rpc MUST share the SAME
      // result store — that's the owner-bound handoff (complete put → claim
      // take). Without this, the claim rpc would read a different empty map.
      expect(oauthCompletePortDeps?.resultStore).toBe(
        connectionDeps?.vendorOAuthResult?.resultStore,
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  it('onCompleted fans a { flow_id }-only completion broadcast (never the token)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const emit = vi.fn();
    try {
      await composeListeners(
        makeOptions({
          signingIdentity: SIGNING_IDENTITY,
          app: appWith({ connectionStoreRef: { tag: 'connection-store' } }),
          rpc: {
            // ⚠ This literal hand-copies `base.rpc` instead of spreading it,
            // which is why it needed the D-289 method separately from the 38
            // cases that share the base. A copied double drifts from the
            // original exactly when the original gains something.
            publishSavedDataViewStore: vi.fn(),
            publishTriggerPreview: vi.fn(),
            publishReceptionPairs: vi.fn(),
            publishRecipeOwnedState: vi.fn(),
            housekeepingRpcDeps: undefined,
            upstreamMergeDeps: undefined,
            contactMergeDeps: undefined,
            engagementHealthDeps: undefined,
            observabilityBundle: {
              recipeListDeps: { tag: 'recipe-list-deps' },
              approvalDeps: { tag: 'approval-deps' },
              eventsDeps: { bus: { emit } },
              auditExportDeps: undefined,
              executionFeedDeps: undefined,
              statusPageDeps: undefined,
            },
          },
        }),
      );

      const oauthCompletePortDeps = configFromCall().oauthCompletePortDeps as {
        onCompleted: (flow_id: string) => void;
      };
      oauthCompletePortDeps.onCompleted('flow-xyz');

      expect(emit).toHaveBeenCalledWith({
        kind: 'connection.vendor_oauth_completed',
        flow_id: 'flow-xyz',
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  /** ⛔ It read ONLY the variable, so a Pro server that never set it — the
   *  variable is terminal-only, and Pro exists so nobody needs one — refused
   *  every vendor sign-in "server public URL not configured". */
  it('serverPublicUrl reads RECUED_PUBLIC_BASE_URL live, then every own verified name', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const original = process.env.RECUED_PUBLIC_BASE_URL;
    const rows: PublicHostnameRow[] = [];
    const base = makeOptions();
    try {
      await composeListeners(
        makeOptions({
          signingIdentity: SIGNING_IDENTITY,
          app: appWith({ connectionStoreRef: { tag: 'connection-store' } }),
          storage: {
            ...base.storage,
            publicAddress: createPublicAddressService({
              configured: () => process.env.RECUED_PUBLIC_BASE_URL,
              hostnames: { list: () => rows },
              store: createSqlitePublicAddressStore(storageDb),
            }),
          },
        }),
      );
      const serverPublicUrl = (
        configFromCall().oauthCompletePortDeps as {
          serverPublicUrl: () => readonly string[];
        }
      ).serverPublicUrl;

      process.env.RECUED_PUBLIC_BASE_URL = '  https://mary.recued.cloud  ';
      expect(serverPublicUrl()).toEqual(['https://mary.recued.cloud']);
      delete process.env.RECUED_PUBLIC_BASE_URL;
      expect(serverPublicUrl()).toEqual([]);

      // A Pro server with no variable: its verified hostname answers, read
      // live; a name not yet verified does not.
      rows.push(
        { hostname: 'alice.recued.net', listener_ports: [443], enabled: true, ownership_status: 'verified', tls_topology: 'server_terminated', cert_source: 'recued_acme', cert_fingerprint: 'sha256:ab' },
        { hostname: 'pending.example.com', listener_ports: [443], enabled: true, ownership_status: 'pending', tls_topology: 'server_terminated', cert_source: 'byo_uploaded', cert_fingerprint: 'sha256:cd' },
      );
      expect(serverPublicUrl()).toEqual(['https://alice.recued.net']);
      // The variable still comes first.
      process.env.RECUED_PUBLIC_BASE_URL = 'https://mary.recued.cloud';
      expect(serverPublicUrl()).toEqual(['https://mary.recued.cloud', 'https://alice.recued.net']);
    } finally {
      if (original === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = original;
      logSpy.mockRestore();
    }
  });

  /** ⛔ THE JOIN: the resolver's suite binds its own facts, so it stays green
   *  whether or not the listener ever binds the real ones — and unbound, no
   *  hostname reaches a live link. */
  it('binds the listener\'s facts to the public address: grid on a round, pushed on change', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const original = process.env.RECUED_PUBLIC_BASE_URL;
    delete process.env.RECUED_PUBLIC_BASE_URL;
    listenerMocks.coordinator.status.mockReturnValue([
      { listener: 'lan', listening: true, port: 4711, bind_address: '192.168.1.10' },
      { listener: 'public', listening: true, port: 443, bind_address: '0.0.0.0' },
    ]);
    const publicAll = { lan: true, public: true };
    const resolution = {
      health: publicAll, ws: publicAll, mcp: publicAll, llm_gateway: publicAll, webhooks: publicAll,
      reception: publicAll, oauth: publicAll, ask: publicAll, webclient: publicAll,
    };
    let push: ((event: Record<string, unknown>) => void) | undefined;
    const eventBus = {
      subscribe: vi.fn((_id: unknown, _req: unknown, onEvent: (event: Record<string, unknown>) => void) => {
        push = onEvent;
        return { cursor: 0, replayed: 0 };
      }),
      unsubscribe: vi.fn(),
      emit: vi.fn(),
    };
    const publicAddress = createPublicAddressService({
      configured: () => process.env.RECUED_PUBLIC_BASE_URL,
      hostnames: {
        list: () => [{
          hostname: 'alice.recued.net', listener_ports: [443], enabled: true,
          ownership_status: 'verified', tls_topology: 'server_terminated',
          cert_source: 'recued_acme', cert_fingerprint: 'sha256:ab',
        }],
      },
      store: createSqlitePublicAddressStore(storageDb),
    });
    const base = makeOptions();
    try {
      const composed = await composeListeners(makeOptions({
        storage: { ...base.storage, publicAddress, eventBus },
        exposureDeps: { getMachine: () => ({ current: async () => ({ resolution }) }) },
      }));
      // The grid is not read at compose (the machine is published later).
      expect(publicAddress.baseUrl('ask')).toBeNull();
      await publicAddress.probeDue();
      expect(publicAddress.baseUrl('ask')).toBe('https://alice.recued.net');
      // `redirect` apex: a Pro address's root lands on the webclient.
      expect(publicAddress.baseUrl('root')).toBe('https://alice.recued.net');

      expect(eventBus.subscribe).toHaveBeenCalledWith(
        expect.anything(), { kinds: ['exposure_changed'] }, expect.any(Function),
      );
      push?.({ kind: 'exposure_changed', resolution: { ...resolution, ask: { lan: true, public: false } } });
      expect(publicAddress.baseUrl('ask')).toBeNull();

      await composed.server.close();
      expect(eventBus.unsubscribe).toHaveBeenCalledWith(eventBus.subscribe.mock.calls[0]![0]);
    } finally {
      if (original === undefined) delete process.env.RECUED_PUBLIC_BASE_URL;
      else process.env.RECUED_PUBLIC_BASE_URL = original;
      logSpy.mockRestore();
    }
  });

  it('D-348 — fans each change to a rule for a request onto the bus, for Live control', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    let changed: ((change: { op: 'mint' | 'revoke' | 'use'; rule_id: string }) => void) | undefined;
    const chainRuleStore = {
      onChange: vi.fn((listener: (change: { op: 'mint' | 'revoke' | 'use'; rule_id: string }) => void) => {
        changed = listener;
        return () => undefined;
      }),
    };
    const eventBus = { subscribe: vi.fn(() => ({ cursor: 0, replayed: 0 })), unsubscribe: vi.fn(), emit: vi.fn() };
    const base = makeOptions();
    try {
      const composed = await composeListeners(makeOptions({ storage: { ...base.storage, chainRuleStore, eventBus } }));
      expect(chainRuleStore.onChange).toHaveBeenCalledTimes(1);
      changed!({ op: 'use', rule_id: 'cr_1' });
      changed!({ op: 'revoke', rule_id: 'cr_1' });
      expect(eventBus.emit.mock.calls.map(([event]) => event)
        .filter((event: { kind?: string }) => event.kind === 'contract.chain_rule_changed')).toEqual([
        { kind: 'contract.chain_rule_changed', op: 'use', rule_id: 'cr_1' },
        { kind: 'contract.chain_rule_changed', op: 'revoke', rule_id: 'cr_1' },
      ]);
      await composed.server.close();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('D-402 slice F5 — fans each change to a pre-approval onto the bus, for the owner\'s pages', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    type Change = { change: 'granted' | 'used' | 'ended'; id: string; holder: 'trigger' | 'caller' };
    let changed: ((change: Change) => void) | undefined;
    const triggerPreapprovalStore = {
      onChange: vi.fn((listener: (change: Change) => void) => { changed = listener; return () => undefined; }),
    };
    const eventBus = { subscribe: vi.fn(() => ({ cursor: 0, replayed: 0 })), unsubscribe: vi.fn(), emit: vi.fn() };
    const base = makeOptions();
    try {
      const composed = await composeListeners(makeOptions({ storage: { ...base.storage, triggerPreapprovalStore, eventBus } }));
      expect(triggerPreapprovalStore.onChange).toHaveBeenCalledTimes(1);
      changed!({ change: 'granted', id: 'p1', holder: 'caller' });
      changed!({ change: 'used', id: 'p1', holder: 'caller' });
      changed!({ change: 'ended', id: 't1', holder: 'trigger' });
      expect(eventBus.emit.mock.calls.map(([event]) => event)
        .filter((event: { kind?: string }) => event.kind === 'contract.preapproval_changed')).toEqual([
        { kind: 'contract.preapproval_changed', change: 'granted', id: 'p1', holder: 'caller' },
        { kind: 'contract.preapproval_changed', change: 'used', id: 'p1', holder: 'caller' },
        { kind: 'contract.preapproval_changed', change: 'ended', id: 't1', holder: 'trigger' },
      ]);
      await composed.server.close();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('counts the webhooks a move of the webhooks address would stop', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const base = makeOptions();
    const list = vi.fn(() => [
      { confirmed_endpoint_url: 'https://alice.recued.net/v1/webhooks/a', registration_mode: 'manual' },
      { confirmed_endpoint_url: 'https://alice.recued.net/v1/webhooks/b', registration_mode: 'managed_endpoint' },
      // Carries its address per call, so a move cannot stop it.
      { confirmed_endpoint_url: 'https://alice.recued.net/v1/webhooks/c', registration_mode: 'operation_bound' },
      // Never set up at a vendor.
      { confirmed_endpoint_url: null, registration_mode: 'manual' },
      // Its sender has an address in the owner's own network, which is none of
      // the server's names (D-201 Slice 10CC).
      { confirmed_endpoint_url: 'http://192.168.1.10:7777/v1/webhooks/d', registration_mode: 'manual' },
    ]);
    try {
      const options = makeOptions({
        app: { ...base.app, webhookIngressStoreRef: { list } },
      });
      await composeListeners(options);
      const hostnameDeps = configFromCall().hostnameDeps as {
        countRegisteredWebhooks: () => number;
        publicAddress: unknown;
      };
      expect(hostnameDeps.publicAddress).toBe(options.storage.publicAddress);
      expect(hostnameDeps.countRegisteredWebhooks()).toBe(2);
      expect(list).toHaveBeenCalledWith();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('leaves the entire vendor OAuth substrate unwired when no signing identity is booted', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      // connection store present, but NO signing identity → start-side absent
      // (the state signer is missing) AND complete-side absent.
      await composeListeners(
        makeOptions({
          app: appWith({ connectionStoreRef: { tag: 'connection-store' } }),
        }),
      );
      const config = configFromCall();
      const connectionDeps = config.connectionDeps as
        | { vendorOAuthStart?: unknown }
        | undefined;
      expect(connectionDeps).toBeDefined();
      expect(connectionDeps?.vendorOAuthStart).toBeUndefined();
      expect(config.oauthCompletePortDeps).toBeUndefined();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('mounts the complete-side port deps even without a connection store, but not the start-side (gating asymmetry)', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      // signing identity present, connection store absent → the complete
      // handler only needs the identity (it verifies the echoed state), so it
      // mounts; the start rpc lives under connectionDeps, which is gated on
      // the store, so it stays unwired.
      await composeListeners(makeOptions({ signingIdentity: SIGNING_IDENTITY }));
      const config = configFromCall();
      expect(config.connectionDeps).toBeUndefined();
      expect(config.oauthCompletePortDeps).toBeDefined();
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('composeListeners — D-319 a recipe the server only ships cannot be switched on', () => {
  // ⚠ Through the composition's own binding of the REAL recipe store: a
  // handler test that supplies `recipeInstall` itself proves the refusal, not
  // that a server has it. Pack counts are read from the roster, never
  // hard-coded — a checkout ships ~1,000 packs, a release only its foundation.
  it('refuses a shipped recipe that starts on its own until it is installed, and nothing else', async () => {
    const recipeStore = createRecipeStore(undefined, storageDb);
    // A Personal Organizer view that refreshes on its own (D-324 took the hidden
    // reminder notifier, the example here before, out of the pack).
    const shipped = 'today';
    expect(recipeStore.get(shipped)?.auto_run).toBeDefined();
    expect(recipeStore.getStored(shipped)).toBeNull();
    const dishDeps: DishHandlerDeps = { store: createDishStore(storageDb) };
    const base = makeOptions() as unknown as {
      execution: { executeDeps: Record<string, unknown> } & Record<string, unknown>;
    };
    await composeListeners(makeOptions({
      dishDeps,
      execution: { ...base.execution, executeDeps: { ...base.execution.executeDeps, recipeStore } },
    }));

    const packs = bundledPacksShippingRecipe(shipped);
    expect(packs.map((pack) => pack.ref)).toContain('recued-core.personal-organizer-foundation');
    let refused: unknown;
    try {
      createDish(dishDeps, { recipe_id: shipped });
    } catch (error) {
      refused = error;
    }
    expect(refused).toMatchObject({
      code: 'pack_not_installed',
      message: expect.stringContaining(`'${recipeStore.get(shipped)!.metadata!.name}' comes with`),
      details: packs.length === 1 ? { missing_packs: [packs[0]!.ref] } : undefined,
    });
    expect(dishDeps.store.listByRecipe(shipped)).toEqual([]);

    // A shipped recipe that runs only when the owner runs it saves settings.
    expect(recipeStore.getStored('remind-me-of')).toBeNull();
    expect(createDish(dishDeps, { recipe_id: 'remind-me-of' }).dish.enabled).toBe(true);

    // Installed, the same switch goes ahead.
    recipeStore.save(recipeStore.get(shipped)!, 'recued-core', 'pair-sync');
    expect(createDish(dishDeps, { recipe_id: shipped }).dish).toMatchObject({ recipe_id: shipped, enabled: true });
  });
});

describe('composeListeners — D-319 amendment: nothing that starts on its own is armed without its settings', () => {
  // ⚠ Through the composition's own late binding of the gate over the REAL recipe
  // store: the handler suite (`d-319-unattended-settings-arming.test.ts`) supplies
  // the gate itself, which proves the refusal, not that a server has it.
  // ⛔ The recipes are inline and saved into that store, not read from the bundled
  // ones: a release's public tree carries only the foundation recipes, so a shipped
  // marketplace recipe read through the store's default folder is absent there, and
  // the export cannot see a default folder to omit this file (step 5, 26.10.12).
  // What the shipped recipes need is `unattended-settings.test.ts`'s.
  const recipeOf = (recipe_id: string, extra: Record<string, unknown>): RecipeDefinition => ({
    recipe_id, version: 1, ttl: 0,
    metadata: { name: recipe_id, description: 'test', author: 'test', supported_platforms: [] },
    prefetch_steps: [], output: { render: [] }, ...extra,
  }) as unknown as RecipeDefinition;
  it('refuses switching on a timer dish, and arming a schedule, without what the recipe needs', async () => {
    const recipeStore = createRecipeStore(undefined, storageDb);
    const timer = 'compose-audience-digest';
    const manual = 'compose-thank-you';
    recipeStore.save(recipeOf(timer, {
      auto_run: { interval_ms: 3_600_000 },
      variables: { list_id: { label: 'Audience', type: 'string' } },
      steps: [{ id: 'line', transform: 'template', template: '{{config.list_id}}' }],
    }), 'local', 'pair-sync');
    recipeStore.save(recipeOf(manual, {
      variables: { sender_mail_instance: { label: 'Send from', type: 'string', default: '' } },
      steps: [{ id: 'send', op: 'core.mail.send', fail_on: '{{config.sender_mail_instance}} is_empty',
        args: { sender_mail_instance: '{{config.sender_mail_instance}}' } }],
    }), 'local', 'pair-sync');
    const dishDeps: DishHandlerDeps = { store: createDishStore(storageDb) };
    const scheduleDeps = { store: createScheduleStore(storageDb), instanceId: 'compose-test' } as ScheduleHandlerDeps;
    const base = makeOptions() as unknown as {
      execution: { executeDeps: Record<string, unknown> } & Record<string, unknown>;
    };
    await composeListeners(makeOptions({
      dishDeps,
      scheduleDeps,
      execution: { ...base.execution, executeDeps: { ...base.execution.executeDeps, recipeStore } },
    } as never));

    expect(() => createDish(dishDeps, { recipe_id: timer })).toThrow(expect.objectContaining({
      code: 'dish_settings_missing',
      details: expect.objectContaining({ missing: ['list_id'] }),
    }));
    expect(dishDeps.store.listByRecipe(timer)).toEqual([]);
    expect(createDish(dishDeps, { recipe_id: timer, config_overlay: { list_id: 'l-1' } }).dish.enabled).toBe(true);

    // A recipe run by hand makes its dish without a sender; scheduling it does not.
    const { dish } = createDish(dishDeps, { recipe_id: manual });
    expect(() => createSchedule(scheduleDeps, { recipe_id: manual, cron_expression: '0 9 * * *', dish_id: dish.dish_id }))
      .toThrow(expect.objectContaining({ code: 'dish_settings_missing', details: expect.objectContaining({ missing: ['sender_mail_instance'] }) }));

    // Nor one whose run would be refused for a connection: a CRM write with no CRM
    // connected is refused before its first step (`applyKernelOpRunnability`).
    const writes = {
      recipe_id: 'compose-crm-write', version: 1, ttl: 0,
      metadata: { name: 'CRM write', description: 'test', author: 'test', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'make', op: 'core.crm.deal.create', args: { values: { dealname: 'x' } } }],
      output: { render: [] },
    } as unknown as RecipeDefinition;
    recipeStore.register(writes);
    const { dish: writer } = createDish(dishDeps, { recipe_id: writes.recipe_id });
    expect(() => createSchedule(scheduleDeps, { recipe_id: writes.recipe_id, cron_expression: '0 9 * * *', dish_id: writer.dish_id }))
      .toThrow(expect.objectContaining({ code: 'dish_connection_missing' }));
  });
});

describe('composeListeners — D-209 a webhook door follows the main dish', () => {
  // ⚠ Through the composition's own late binding of `dishDeps.webhookDoors`: the
  // handler suite (`d-209-webhook-door-follows-main-dish.test.ts`) wires the hook
  // by hand, which proves the hook, not that a server has it. The dish store the
  // rpc writes and the one the door reads (`executeDeps.dishStore`) are separate
  // instances over one database, as in production.
  it('a main dish made with the account opens the door a fresh install could not', async () => {
    let stamp = 2_099_999_999_999;
    const ingressStore = createWebhookIngressStore(storageDb, {
      now: () => stamp,
      getEncryptionKey: () => new Uint8Array(32).fill(5),
    });
    const ingress = ingressStore.create({
      display_name: 'Acme order events',
      profile_id: 'generic.static-header-token.v1',
      environment: 'test',
      paired_connection_id: null,
      registration_mode: 'manual',
      selected_event_types: ['delivery'],
    });
    await ingressStore.writeCredentialVersion(ingress.ingress_id, {
      header_name: 'x-fixture-token',
      header_token: 'fixture-token',
    });
    ingressStore.confirmManualRegistration(ingress.ingress_id, {
      requires_handshake: false,
      endpoint_url: `https://home.example.test/v1/webhooks/${ingress.public_id}`,
    });
    ingressStore.enable(ingress.ingress_id);
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore, now: () => ++stamp });
    const contractStore = createContractStore(storageDb, { now: () => ++stamp });
    const definitionStore = createContractDefinitionStore(contractStore);
    const recipeStore = createRecipeStore('/path/that/does/not/exist', storageDb);
    // A vendor webhook recipe: its account is a dish setting with a blank default.
    recipeStore.save({
      recipe_id: 'acme-order-paid',
      version: 1,
      ttl: 60,
      metadata: {
        name: 'Acme order paid',
        description: 'D-209 composition fixture',
        author: 'fixture-publisher',
        supported_platforms: [],
        tags: [],
      },
      variables: { acme: { type: 'connection', label: 'Acme account', default: '' } },
      prefetch_steps: [],
      steps: [{
        id: 'order',
        ingredient: 'acme-widgets',
        input: { operation: 'order.read' },
        connection: '{{config.acme}}',
      }],
      output: { sidebar: [] },
      webhook_triggers: [{ binding: 'generic_delivery', event_types: ['delivery'] }],
    } as never, 'fixture-publisher', 'pair-sync');
    // A fresh install's trigger rows: door-less, since no dish names the account yet.
    consumerStore.replaceConsumer({
      consumer_kind: 'pack_install',
      consumer_id: 'acme-webhook-pack',
      requirements: [{
        binding: 'generic_delivery',
        profile_ids: ['generic.static-header-token.v1'],
        required_event_types: ['delivery'],
        registration_modes: ['manual'],
        environment_policy: 'any',
        decoded_payload_access: 'metadata_only',
        source_truth_policy: 'delivery_payload_allowed',
      }],
      selections: [{ binding: 'generic_delivery', ingress_id: ingress.ingress_id }],
      recipes: [{
        recipe_id: 'acme-order-paid',
        publisher_id: 'fixture-publisher',
        webhook_triggers: [{ binding: 'generic_delivery', event_types: ['delivery'] }],
      }],
    });
    const doorId = () => consumerStore.doorContractIdForRecipe(
      'pack_install', 'acme-webhook-pack', 'acme-order-paid', 'fixture-publisher',
    );
    expect(doorId()).toBeNull();

    const dishDeps: DishHandlerDeps = { store: createDishStore(storageDb) };
    const base = makeOptions() as unknown as {
      storage: Record<string, unknown>;
      app: Record<string, unknown>;
      execution: { executeDeps: Record<string, unknown> } & Record<string, unknown>;
    };
    await composeListeners(makeOptions({
      dishDeps,
      // The door's Records exposure preflight reads these: no Records pack installed.
      storage: {
        ...base.storage,
        recordsStore: { isInstalledOperationId: () => false, isInstalledCatalogOperation: () => false },
      },
      app: { ...base.app, webhookConsumerStoreRef: consumerStore },
      execution: {
        ...base.execution,
        contractDefinitionStore: definitionStore,
        grantEntryStore: createContractGrantEntryStore(contractStore),
        executeDeps: {
          ...base.execution.executeDeps,
          recipeStore,
          dishStore: createDishStore(storageDb),
        },
      },
    }));

    const made = createDish(dishDeps, { recipe_id: 'acme-order-paid', config_overlay: { acme: 'acme-prod' } });

    expect(made.webhook_doors).toEqual([expect.objectContaining({
      recipe_id: 'acme-order-paid',
      state: 'opened',
    })]);
    // Stamped on the rows the dispatcher reads, and held in the store the Gateway reads.
    expect(doorId()).not.toBeNull();
    expect(definitionStore.get(doorId()!)?.scope.connection_names).toEqual(['acme-prod']);
  });

  // D-320 phase 3 (3b) — a door also follows its pack's connections: the server
  // hands the pack-connection rpcs and the connection delete one re-derivation of
  // every webhook recipe's door (`d-320-door-follows-pack.test.ts` drives it).
  it("hands the pack-connection rpcs and the connection delete the same re-derivation", async () => {
    let stamp = 2_099_999_999_999;
    const ingressStore = createWebhookIngressStore(storageDb, { now: () => stamp, getEncryptionKey: () => new Uint8Array(32).fill(5) });
    const consumerStore = createWebhookConsumerStore(storageDb, { ingressStore, now: () => ++stamp });
    const contractStore = createContractStore(storageDb, { now: () => ++stamp });
    const base = makeOptions() as unknown as {
      storage: Record<string, unknown>;
      app: Record<string, unknown>;
      rpc: Record<string, unknown>;
      execution: { executeDeps: Record<string, unknown> } & Record<string, unknown>;
    };
    await composeListeners(makeOptions({
      storage: {
        ...base.storage,
        recordsStore: { isInstalledOperationId: () => false, isInstalledCatalogOperation: () => false },
      },
      app: { ...base.app, webhookConsumerStoreRef: consumerStore, connectionStoreRef: { tag: 'connection-store' } },
      rpc: { ...base.rpc, packInstallDeps: { tag: 'pack-install' } },
      execution: {
        ...base.execution,
        contractDefinitionStore: createContractDefinitionStore(contractStore),
        grantEntryStore: createContractGrantEntryStore(contractStore),
        executeDeps: {
          ...base.execution.executeDeps,
          recipeStore: createRecipeStore('/path/that/does/not/exist', storageDb),
          dishStore: createDishStore(storageDb),
        },
      },
    }));
    const calls = listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[Record<string, unknown>]>;
    const options = calls.at(-1)![0];
    const follow = (options.packInstallDeps as { packConnectionWebhookDoors?: () => unknown }).packConnectionWebhookDoors;
    expect(typeof follow).toBe('function');
    expect((options.connectionDeps as { webhookDoorsMoved?: unknown }).webhookDoorsMoved).toBe(follow);
    // No webhook recipe has trigger rows here, so nothing moves.
    expect(follow!()).toEqual([]);
  });
});

describe('composeListeners — MCP manual-probe transport wiring', () => {
  it('reuses the websocket and stdio capabilities composed for live execution', async () => {
    const options = makeOptions();
    const wsConnect = vi.fn();
    const spawnStdioMcp = vi.fn();
    (options.app as unknown as Record<string, unknown>).connectionStoreRef = {
      tag: 'connection-store',
    };
    (options.execution.executorConfig as unknown as Record<string, unknown>)
      .connectionMcp = { wsConnect, spawnStdioMcp };
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await composeListeners(options);
      const calls = listenerMocks.createServerHandlerSet.mock
        .calls as unknown as Array<[Record<string, unknown>]>;
      const connectionDeps = calls[0]![0].connectionDeps as {
        wsConnect?: unknown;
        spawnStdioMcp?: unknown;
      };

      expect(connectionDeps.wsConnect).toBe(wsConnect);
      expect(connectionDeps.spawnStdioMcp).toBe(spawnStdioMcp);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('compose-listeners source boundary', () => {
  it('owns webhook listeners, handler-set assembly, and path listener coordinator construction', () => {
    const source = readFileSync(listenerContextPath, 'utf8');

    expect(source).toMatch(/composeWebhookListeners/);
    expect(source).toMatch(/createServerHandlerSet/);
    expect(source).toMatch(/resolveLanAddress/);
    expect(source).toMatch(/createCertChainHolder/);
    expect(source).toMatch(/createProductionPathListenerCoordinator/);
    // D-148 P9 § A.13 — vendor webhook port is composed at this layer.
    expect(source).toMatch(/composeVendorWebhookPort/);
    // D-165 slice 2b Piece W — the shared start↔complete OAuth stores are
    // constructed here so the start rpc + /oauth/complete handler share them.
    expect(source).toMatch(/createVendorOAuthFlowStore/);
    expect(source).toMatch(/createVendorOAuthResultStore/);
    expect(source).not.toMatch(/composeExposureSubstrate|finalizeExposure|reapply/);
    expect(source).not.toMatch(/composeSchedulers|composeHousekeepingScheduler/);
    expect(source).not.toMatch(/createLifecycle|LockHeldError|process\.on|process\.exit/);
    expect(source).not.toMatch(/backgroundServices|stopAll|shutdown/);
    // This layer may thread the already-composed MCP stream capabilities into
    // connection probing, but it must not construct an MCP server/client
    // transport itself.
    expect(source).not.toMatch(/mcp-server|StdioClientTransport/);
  });
});

describe('composeListeners — computeWouldWorsen wiring (R1 registry-shrink)', () => {
  it('binds the uninstall walk over the REAL contract store + manifest store into the thunk', async () => {
    // The unit suites cover the walk with injected fakes; THIS pins the compose
    // seam — `recipeRunnabilityDeps` must carry the connection store, recipe store,
    // local-manifest store AND the privateByoDropIds-backed drop-ids callback into
    // `packUninstallDeps.computeWouldWorsen`. Dropping any one (e.g. the contract
    // store the drop-ids callback closes over, or the manifest store) silently
    // shrinks the disclosure while every unit test stays green.
    const contractStore = createContractStore(storageDb, { now: () => 1 });
    contractStore.seedSchema(D165_CONTRACT_SCHEMA);
    // `the-pack` owns a LOCAL composition catalog `acme-pack` (private_byo) — its
    // uninstall deletes that catalog, so `privateByoDropIds('the-pack')` = ['acme-pack'].
    recordPackInventory(contractStore, {
      pack_slug: 'the-pack',
      pack_version: 1,
      installed_at: 1,
      contents: [],
      local_catalogs: [{ ingredient_id: 'acme-pack', version: 1, catalog_kind: 'private_byo' }],
    });
    // The local manifest store lifts vendor `acme` → the crm family from that catalog.
    const acmeSchema = {
      ingredient_id: 'acme-crm',
      wraps_vendor: 'acme',
      entity_id: 'acmedeal',
      scope: 'connection.api.acme.acmedeal',
      projection_mode: 'platform_reference',
      schema_mode: 'static',
      crm_alias: 'deal',
      target_id: { fields: ['id'], template: 'acmedeal_{id}' },
      meta_fields: [{ key: 'id', type: 'string', source_path: 'id' }],
      source_operations: {},
    };
    const localManifestStore = {
      listManifests: () => [{ slug: 'acme-pack' }],
      getEntitySchemas: (slug: string) => (slug === 'acme-pack' ? [acmeSchema] : []),
    };
    const acmeRow = {
      pk: 'api:acme',
      kind: 'api',
      name: 'acme',
      display_name: 'acme',
      config_json: JSON.stringify({ vendor: 'acme' }),
      auth_ciphertext: '',
      enrolled_at: 0,
      updated_at: 0,
    };
    const connectionStoreRef = {
      list: (q?: { kind?: string }) => (!q?.kind || q.kind === 'api' ? [acmeRow] : []),
    };
    // A canonical WRITE recipe: crm bound → runnable; after `acme` leaves the
    // registry → unbound → fail closed (blocked).
    const recipe = {
      recipe_id: 'r',
      version: 1,
      ttl: 300,
      metadata: { name: 'r', description: 'unit', author: 'test', supported_platforms: [] },
      variables: {},
      steps: [{ id: 's0', op: 'core.crm.deal.create' }],
      output: { sidebar: [] },
    };
    const recipeStore = { ids: () => ['r'], get: (id: string) => (id === 'r' ? recipe : null) };

    const base = makeOptions();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await composeListeners(
        makeOptions({
          storage: {
            ...(base.storage as unknown as Record<string, unknown>),
            recipeStore,
            localManifestStore,
          },
          app: {
            ...(base.app as unknown as Record<string, unknown>),
            connectionStoreRef,
            contractStoreRef: contractStore,
          },
          execution: {
            executeDeps: {
              tag: 'execute-deps',
              recipeStore: { listStored: () => [], setOnMutated: () => {} },
              executorConfig: { connectionMcp: undefined },
            },
            connectionOperationProfileStore: undefined,
            executorConfig: {
              connectionApi: undefined,
              manifests: { get: vi.fn(() => null), slugs: vi.fn(() => []) },
            },
          },
          rpc: {
            ...(base.rpc as unknown as Record<string, unknown>),
            packUninstallDeps: { recipeStore },
          },
        }),
      );
    } finally {
      logSpy.mockRestore();
    }

    const calls = listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<
      [{ packUninstallDeps?: { computeWouldWorsen?: (slug: string) => unknown } }]
    >;
    const worsen = calls[0]![0].packUninstallDeps?.computeWouldWorsen;
    expect(typeof worsen).toBe('function');
    // The thunk runs the REAL walk over the composed stores: uninstalling `the-pack`
    // deletes the `acme-pack` catalog → `acme` leaves the merged registry → the crm
    // family unbinds → the canonical WRITE recipe blocks. A transition can only
    // surface if the connection store, recipe store, local-manifest store AND the
    // contract-store-backed drop-ids callback all reached the walk.
    expect(worsen!('the-pack')).toEqual([
      { recipe_id: 'r', before: 'runnable', after: 'blocked' },
    ]);
    // An unrelated pack drops no local catalog → the registry is unchanged → [].
    expect(worsen!('some-other-pack')).toEqual([]);
  });
});

/** D-220 Slice A2b — the composition WIRING, not the gate's logic.
 *
 *  ⚠ This test exists because a mutation deleting `formDefinitionReader` from
 *  `compose-listeners.ts` broke NOTHING: the gate's own unit suite
 *  (`d-220-save-form-contract.test.ts`) injects its own reader, so it proves the
 *  logic while being structurally blind to whether production ever passes one.
 *  A dep that no composition supplies is a gate that silently never runs — the
 *  declared-not-backed shape. So this drives the real `composeListeners` and
 *  asserts the reader arrives on `recipeSaveDeps` AND resolves a seeded form.
 */
describe('D-220 A2b — recipeSaveDeps carries a live form-definition reader', () => {
  const intakeConfig = (fields: Array<Record<string, unknown>>) => ({
    display_name: 'Drop-off',
    form_definition: { form_definition_id: 'wired-form-v1', fields },
    submission_processing_rule: {
      target_kind: 'form_response',
      fields_to_include_in_target: [],
      fields_to_attach_as_metadata: [],
    },
    anti_spam: {
      honeypot_fields: [],
      rate_limit_per_ip: 5,
      require_proof_of_work: false,
      require_captcha: false,
    },
    required_visitor_fields: { email: 'required' },
  });

  it('resolves a live intake form and returns null for an unknown id', async () => {
    const endpointStore = {
      list: (filter?: { kind?: string }) => (filter?.kind === 'intake_form'
        ? [{
            endpoint_id: 'ep-wired',
            kind: 'intake_form',
            revoked_at: null,
            metadata: intakeConfig([
              { name: 'item_description', type: 'textarea', label: 'Item', required: true },
            ]),
          }]
        : []),
    };
    const base = makeOptions();
    await composeListeners(makeOptions({
      storage: { ...base.storage, publicEndpointRegistryStoreRef: endpointStore },
    }));
    const config = (
      listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
        Record<string, unknown>,
      ]>
    )[0]![0];
    const deps = config.recipeSaveDeps as {
      formDefinitionReader?: (id: string) => { fields: Array<{ name: string }> } | null;
    };
    // The wiring exists…
    expect(deps.formDefinitionReader).toEqual(expect.any(Function));
    // …and it reads the real registry rather than being a stub that returns null.
    expect(deps.formDefinitionReader!('wired-form-v1')?.fields.map((f) => f.name))
      .toEqual(['item_description']);
    expect(deps.formDefinitionReader!('no-such-form')).toBeNull();
  });

  it('omits the reader when there is no endpoint registry to read', async () => {
    const base = makeOptions();
    await composeListeners(makeOptions({
      storage: { ...base.storage },
    }));
    const config = (
      listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
        Record<string, unknown>,
      ]>
    )[0]![0];
    expect(
      (config.recipeSaveDeps as Record<string, unknown>).formDefinitionReader,
    ).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// D-228 slice 3 — the generated-pack install closure, driven for real
// ════════════════════════════════════════════════════════════════════

/** ⛔⛔ THE TEST THAT WAS MISSING, and the defect it would have caught.
 *
 *  `installGeneratedPack` passed `{ manifest, install_scope? }` to
 *  `handlePacksInstall` and OMITTED `granted_permissions`, which
 *  `parsePacksInstallArgs` requires to be an array. Every generated-pack
 *  install therefore threw `bad_request` and `install_scope` never reached
 *  provisioning — slice 3 was inert in production while its own table entry
 *  said "covered by typecheck and by reading". A whole-object `as` cast was
 *  hiding it from the compiler, and read-verification demonstrably missed it.
 *
 *  ⚠ THIS DRIVES THE REAL CLOSURE against the REAL `handlePacksInstall`. Earlier
 *  attempts tried to reach it through `handleMcpPackCommit`, which first runs a
 *  live `handleConnectionProbe` (module-level `probeMcpStreamTools`, not
 *  injectable) — but the defect was never in the probe. It was in what
 *  `compose-listeners` builds, so that is where this drives.
 *
 *  🔑 `parsePacksInstallArgs` validates `granted_permissions` BEFORE the
 *  manifest, so a deliberately thin manifest still exercises the check: the
 *  assertion is about WHICH failure, not whether one happens. */
describe('D-228 slice 3 — installGeneratedPack builds a valid packs.install call', () => {
  const composeWithPackInstall = async () => {
    const base = makeOptions();
    // ⚠ BOTH are required: `connectionDeps` is spread only when a connection
    // store exists, and the closure inside it only when a pack installer does.
    // Omitting either yields no closure and a test that proves nothing.
    await composeListeners(makeOptions({
      rpc: { ...(base.rpc as Record<string, unknown>), packInstallDeps: { tag: 'pack-install' } },
      app: { ...(base.app as Record<string, unknown>), connectionStoreRef: { get: () => null } },
    }));
    const config = (
      listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
        Record<string, unknown>,
      ]>
    ).at(-1)![0];
    const connectionDeps = config.connectionDeps as Record<string, unknown>;
    return connectionDeps.installGeneratedPack as
      ((m: unknown, s?: unknown) => Promise<void>) | undefined;
  };

  const errorOf = async (fn: () => Promise<unknown>): Promise<string> => {
    try { await fn(); return ''; } catch (e) { return (e as Error).message ?? String(e); }
  };

  it('the closure exists once a pack installer is wired', async () => {
    expect(await composeWithPackInstall()).toBeTypeOf('function');
  });

  /** ⛔⛔ THE REGRESSION GUARD. Before the fix this failed with
   *  `granted_permissions must be an array of strings`, every single time. */
  it('does NOT fail on missing granted_permissions', async () => {
    const install = await composeWithPackInstall();
    const msg = await errorOf(() => install!({ slug: 'generated-x', schema_version: 1 }));
    expect(msg).not.toContain('granted_permissions');
  });

  /** ⚠ THE KNOWN POSITIVE — without it, "does not contain granted_permissions"
   *  passes just as well when the call never reaches `parsePacksInstallArgs` at
   *  all. This proves the probe can SEE the defect: hand the same handler an
   *  args object missing the field and it says so. */
  it('…and the same handler DOES say so when the field is absent', async () => {
    const { handlePacksInstall } = await import('../pack-install-handler.js');
    const msg = await errorOf(() => handlePacksInstall(
      { tag: 'pack-install' } as never,
      { manifest: { slug: 'generated-x', schema_version: 1 } } as never,
      'recued-generated',
    ));
    expect(msg).toContain('granted_permissions must be an array of strings');
  });

  /** An absent selection must stay ABSENT rather than becoming an explicit
   *  `undefined` — the parser reads the two differently (`install_scope !==
   *  undefined` gates a shape check whose failure is a loud `bad_request`). */
  it('an absent install_scope does not become an explicit undefined', async () => {
    const install = await composeWithPackInstall();
    const msg = await errorOf(() => install!({ slug: 'generated-x', schema_version: 1 }));
    expect(msg).not.toContain('install_scope');
  });
});

// ──────────────────────────────────────────────────────────────────
// Audit P2-14 / P2-15 — the composition root's own obligations.
//
// Shutdown is exercised through the composed server. The source checks below
// cover the remaining composition callbacks, where the lower layers alone
// cannot prove that their live inputs were supplied.
// ──────────────────────────────────────────────────────────────────
describe('composeListeners — the port-mapping supervisor is wired to teardown', () => {
  const SRC = readFileSync(
    resolve(import.meta.dirname, '..', 'serve', 'compose-listeners.ts'),
    'utf-8',
  );

  it('closeServer stops the started supervisor once and waits for its drain', async () => {
    // Its renewal timer and config subscription outlived listener teardown, so a
    // reconcile could be writing its record while the database closed underneath.
    const module = await import('../network/port-mapping-supervisor.js');
    let release!: () => void;
    const draining = new Promise<void>(done => { release = done; });
    const supervisor = { start: vi.fn(), stop: vi.fn(() => draining), reconcile: vi.fn(async () => {}),
      status: () => ({ last: null, unavailable: null, checkedAt: null, support: null }) };
    const create = vi.spyOn(module, 'createPortMappingSupervisor').mockReturnValue(supervisor);
    let result: Awaited<ReturnType<typeof composeListeners>> | undefined;
    let closing: Promise<void> | undefined;
    try {
      result = await composeListeners(makeOptions());
      expect(supervisor.start).toHaveBeenCalledTimes(1);
      closing = result.server.close();
      expect(result.server.close()).toBe(closing);
      expect(supervisor.stop).toHaveBeenCalledTimes(1);
      let closed = false; void closing.then(() => { closed = true; });
      await Promise.resolve(); await Promise.resolve(); expect(closed).toBe(false);
      release(); await closing; expect(closed).toBe(true);
    } finally { release(); await (closing ?? result?.server.close()); create.mockRestore(); }
  });

  it('⛔ the mapping resolves THIS MACHINE’S ADDRESS PER RECONCILE, not at boot', () => {
    // It closed over the boot-time value, so a DHCP move left the mapping naming
    // a host we no longer are — and the planner's DHCP-move branch could never
    // fire, because production never supplied a changed address.
    expect(SRC).toMatch(/const readLanAddressNow = \(\): string =>/);
    // ⚠ Both consumers: the desired mapping AND the actuator resolution (which
    // is also the interface SSDP leaves by).
    expect(SRC.match(/lanAddress: readLanAddressNow\(\)/g) ?? []).toHaveLength(2);
    // ...and the BIND still uses the once-resolved value: a listener's address
    // must not move under a running socket.
    expect(SRC).toMatch(/const lanBindAddress = lanResolution\.bind_address;/);
  });

  /** D-273 — the LIVE `public_port` move, driven through the seam production
   *  actually uses.
   *
   *  ⛔⛔ THIS HANDLER WAS THE COMPOSITION ROOT NOBODY DROVE. The coordinator's
   *  own move is covered (`d-273-coordinator-port-move.test.ts` calls
   *  `apply({ports})` directly), and compose is covered for THREADING the
   *  configured port at boot — but nothing fired `runtimeConfig.onChange`, so
   *  neither branch of the handler that decides WHETHER to move, and what to do
   *  when the move fails, had ever run.
   *
   *  ⚠ THE READBACK IS THE HANDLER'S OWN GUARD. `boundPublicPort` is a closure
   *  local with no accessor from out here, but `if (wanted === boundPublicPort)
   *  return` makes it observable: re-firing with the SAME port re-applies iff
   *  the port was NOT adopted. That distinguishes the two branches without
   *  reaching inside, and it is the exact invariant the code's own comment says
   *  must never come back. */
  describe('D-273 — a live public_port edit moves the listener', () => {
    const composeWithConfigWatcher = async (opts: {
      initialPort: number;
      applyResult: (ports: unknown) => { public: { listening: boolean; failure?: string } };
    }) => {
      let port = opts.initialPort;
      const listeners: Array<() => void> = [];
      const runtimeConfig = {
        get: vi.fn((key: string) => {
          if (key === 'public_port') return port;
          if (key === 'network.lan_bind_address') return '';
          return undefined;
        }),
        onChange: vi.fn((fn: () => void) => {
          listeners.push(fn);
          return () => undefined;
        }),
      };
      listenerMocks.coordinator.apply.mockImplementation(
        async (args: { ports?: unknown }) => opts.applyResult(args.ports),
      );
      await composeListeners(makeOptions({
        runtimeConfig,
        exposureDeps: {
          getMachine: () => ({
            current: async () => ({ resolution: { ws: { lan: true, public: true } } }),
          }),
        },
      }));
      return {
        /** Set the config key and fire every subscriber, as a real write does. */
        setPort: async (next: number) => {
          port = next;
          for (const fn of listeners) fn();
          // the handler's work is a detached async IIFE — let it settle
          await new Promise((r) => setTimeout(r, 0));
        },
        applyCalls: () => listenerMocks.coordinator.apply.mock.calls.filter(
          (c: unknown[]) => (c[0] as { ports?: unknown })?.ports !== undefined,
        ),
        /** What the coordinator reports after an apply someone else made (an exposure flip). */
        reportApplied: (pub: { listening: boolean; port: number }) => {
          const options = (listenerMocks.createProductionPathListenerCoordinator.mock.calls.at(-1) as unknown as [
            { on_applied?: (statuses: unknown[]) => void },
          ])[0];
          options.on_applied?.([
            { listener: 'lan', listening: true, port: 4711, bind_address: '192.168.1.10', tls: false },
            { listener: 'public', bind_address: pub.listening ? '0.0.0.0' : null, tls: false, ...pub },
          ]);
        },
        /** What `network.local_urls` would hand a client, via networkDeps. */
        advertisedPort: () => {
          const cfg = (
            listenerMocks.createServerHandlerSet.mock.calls as unknown as Array<[
              Record<string, unknown>,
            ]>
          )[0]![0];
          return (cfg.networkDeps as { getPublicPort: () => number }).getPublicPort();
        },
      };
    };

    afterEach(() => {
      listenerMocks.coordinator.apply.mockReset();
    });

    it('⛔ a successful rebind ADOPTS the new port, and downstream follows', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: () => ({ public: { listening: true } }),
        });
        expect(h.advertisedPort()).toBe(443);

        await h.setPort(8443);
        expect(h.applyCalls()).toHaveLength(1);
        expect(h.applyCalls()[0]![0]).toMatchObject({
          ports: { public: 8443 },
          // As the exposure machine binds it: another address would rebuild both listeners.
          bind_addresses: { public: '0.0.0.0' },
        });
        expect(
          h.advertisedPort(),
          'the move succeeded but clients are still told the old port',
        ).toBe(8443);

        // Re-firing with the SAME port must be a no-op — proof it was adopted.
        await h.setPort(8443);
        expect(
          h.applyCalls(),
          'an unchanged port re-bound the listener, dropping live connections for nothing',
        ).toHaveLength(1);
      } finally {
        logSpy.mockRestore();
      }
    });

    it('⛔⛔ a FAILED rebind keeps serving the old port and never advertises the new one', async () => {
      // ⛔ THE ONE THING THAT MUST NOT COME BACK, per the code's own comment:
      // "a failed rebind must not make three surfaces start advertising a port
      // nothing is listening on. That was the original bug."
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: () => ({ public: { listening: false, failure: 'EADDRINUSE' } }),
        });

        await h.setPort(8443);
        expect(h.applyCalls()).toHaveLength(1);
        expect(
          h.advertisedPort(),
          'a failed rebind advertised a port nothing is listening on',
        ).toBe(443);

        // Re-firing with the same port MUST retry — the port was not adopted,
        // so the guard must not mistake the wish for the bind.
        await h.setPort(8443);
        expect(
          h.applyCalls(),
          'a failed move was remembered as done; the owner has no way to retry',
        ).toHaveLength(2);

        // ⚠ THE ONLY REPORT THE OWNER GETS IS THIS LINE, ON THE SERVER'S STDOUT.
        // `server.setConfigField` already resolved OK and the settings field now
        // reads 8443, so the config and the bind diverge with nothing on any
        // client surface saying so. Pinned because it is currently the whole of
        // "and says so" that the schema copy promises.
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('did not bind'),
        );
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('443'));
      } finally {
        warnSpy.mockRestore();
        logSpy.mockRestore();
      }
    });

    it('⛔ a port an exposure flip binds is advertised, and only a bound one (D-341 drive, 2026-11-08)', async () => {
      // A flip binds the port last asked for, which the advertised one may not be yet: asked for
      // while no path was public, or after a move that failed. The coordinator reports every apply.
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: () => ({ public: { listening: false } }),
        });
        h.reportApplied({ listening: true, port: 8443 });
        expect(h.advertisedPort(), 'a port an exposure flip bound was never advertised').toBe(8443);
        h.reportApplied({ listening: false, port: 9443 });
        expect(h.advertisedPort(), 'a listener that did not bind moved the advertised port').toBe(8443);
      } finally {
        logSpy.mockRestore();
      }
    });

    it('⛔ setting the port back after a failed move asks for it again', async () => {
      // The listener is down after the failed move. The port set back is the one advertised, which
      // used to read as "nothing to do": the old port was never asked for again.
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: (ports) => ({ public: (ports as { public: number }).public === 8443
            ? { listening: false, failure: 'EADDRINUSE' } : { listening: true } }),
        });
        await h.setPort(8443);
        await h.setPort(443);
        expect(h.applyCalls().map((c) => (c[0] as { ports: unknown }).ports)).toEqual([{ public: 8443 }, { public: 443 }]);
        expect(h.advertisedPort()).toBe(443);
        // And once it is both asked for and bound, an unrelated write rebinds nothing.
        await h.setPort(443);
        expect(h.applyCalls()).toHaveLength(2);
      } finally {
        warnSpy.mockRestore();
        logSpy.mockRestore();
      }
    });

    it('a port set while no path is public waits for one, and says so rather than that it failed', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: () => ({ public: { listening: false } }),
        });
        await h.setPort(8443);
        expect(h.applyCalls()).toHaveLength(1);
        expect(h.advertisedPort()).toBe(443);
        expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('binds it once a path is public'));
        expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('did not bind'));
      } finally {
        warnSpy.mockRestore();
        logSpy.mockRestore();
      }
    });

    it('⚠ a config change that does not touch the port rebinds nothing', async () => {
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const h = await composeWithConfigWatcher({
          initialPort: 443,
          applyResult: () => ({ public: { listening: true } }),
        });
        // Every subscriber is called on ANY key's write — the supervisor shares
        // this seam — so the port handler must decide for itself.
        await h.setPort(443);
        expect(
          h.applyCalls(),
          'an unrelated config write rebound the public listener',
        ).toHaveLength(0);
      } finally {
        logSpy.mockRestore();
      }
    });
  });
});

// D-409 ruling 13 (the owner: "Turn off both") — the server's own granter reaches the contract definitions, so an
// automation's "Turn off" ends its "Allow this session" too. The rpc's tests hand it a store; this checks the
// composition hands it the one the gate reads.
describe('composeListeners — an automation\'s "Turn off" reaches its "Allow this session"', () => {
  it('the granter it composes ends a schedule\'s session grant when its "Always allow" is turned off', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const now = Date.now();
    const row = {
      id: 'tp1', trigger: { kind: 'schedule', schedule_id: 'sch_1' }, recipe_id: 'file-bill', recipe_sha256: 'a'.repeat(64),
      writes: ['save-bill'], max_per_run: 1, uses: 0, created_at: now - 10, revoked_at: now,
    };
    const triggerPreapprovalStore = { onChange: vi.fn(() => () => undefined), revoke: vi.fn(() => row) };
    const real = createContractDefinitionStore(createContractStore(storageDb, { now: () => now }));
    const sessionGrant = {
      contract_id: 'g-schedule', display_name: 'g-schedule', grant_kind: 'session', channel_session_id: 'schedule:file-bill',
      bound_recipe: { recipe_id: 'file-bill', recipe_hash: 'h' }, scope: {}, minted_at: now - 1_000, minted_by: 'owner',
      expiry_at: now + 86_400_000,
    };
    const revokeSessionGrant = vi.fn(() => sessionGrant);
    const contractDefinitionStore = { ...real, list: () => [...real.list(), sessionGrant], revokeSessionGrant };
    const base = makeOptions() as unknown as {
      storage: Record<string, unknown>;
      execution: { executeDeps: Record<string, unknown> } & Record<string, unknown>;
    };
    // The answer names the recipe it was for: a store that knows none says its id.
    const executeDeps: Record<string, unknown> = {
      ...base.execution.executeDeps,
      recipeStore: { ...(base.execution.executeDeps.recipeStore as Record<string, unknown>), get: () => null },
    };
    try {
      await composeListeners(makeOptions({
        storage: { ...base.storage, triggerPreapprovalStore },
        execution: { ...base.execution, contractDefinitionStore, executeDeps },
      }));
      const granter = executeDeps.triggerPreapprovalGranter as { revoke(args: unknown, method: string): Promise<unknown> };
      expect(granter).toBeDefined();
      await granter.revoke({ id: 'tp1' }, 'collection.contract.revokeTriggerPreapproval');
      expect(triggerPreapprovalStore.revoke).toHaveBeenCalledWith('tp1', expect.any(Number));
      expect(revokeSessionGrant).toHaveBeenCalledWith('g-schedule');
    } finally {
      logSpy.mockRestore();
    }
  });
});

// D-432 — `dishes.conflicts` answers from the rules, schedules and timers this stage composes. The comparison's own
// tests make the reader themselves; this checks that a server has one, over its own rules.
describe('composeListeners — D-432 the owner\'s automations are compared over the rules it composes', () => {
  it('two that keep a value under one name are said on each other\'s page, while a rule starts them', async () => {
    const recipeStore = createRecipeStore('/path/that/does/not/exist', storageDb);
    for (const recipe_id of ['d432-one', 'd432-two']) {
      recipeStore.save({
        recipe_id, version: 1, ttl: 60, metadata: { name: recipe_id, description: 'Keeps a count.', author: 'recued-core', supported_platforms: [] },
        variables: {}, prefetch_steps: [], steps: [{ id: 'keep', op: 'core.storage.shared.write', args: { key: 'data.shared.d432.count', value: 1 } }], output: { render: [] },
      } as unknown as RecipeDefinition, 'recued-core', 'inline');
    }
    const dishDeps: DishHandlerDeps = { store: createDishStore(storageDb) };
    const base = makeOptions() as unknown as { execution: { executeDeps: Record<string, unknown>; executorConfig: Record<string, unknown> } };
    const kernel = new Map(KERNEL_MANIFESTS.map((manifest) => [manifest.slug, manifest]));
    await composeListeners(makeOptions({
      dishDeps,
      execution: {
        ...base.execution, executorConfig: { ...base.execution.executorConfig, manifests: { get: (slug: string) => kernel.get(slug) ?? null, slugs: () => [...kernel.keys()] } },
        executeDeps: { ...base.execution.executeDeps, recipeStore, dishStore: dishDeps.store },
      },
    }));
    const [one, two] = ['d432-one', 'd432-two'].map((recipe_id) => createDish(dishDeps, { recipe_id }).dish);
    const met = () => dishDeps.conflicts!.of(one!.dish_id)!.conflicts.map(({ kind, step_id, others }) => [kind, step_id, others.map(({ dish_id }) => dish_id)]);
    expect(met()).toEqual([]);
    createEventTriggersStore(storageDb).create({
      trigger_id: 'trg-d432', recipe_id: 'd432-two', publisher_id: 'recued-core', pattern: 'data.work.task.item.created', enabled: true, dish_id: two!.dish_id, created_at: 1,
    });
    expect(met()).toEqual([['same_value', 'keep', [two!.dish_id]]]);
  });
});
