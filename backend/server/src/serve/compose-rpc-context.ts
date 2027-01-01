import { createAssetClassStore } from '../situations/asset-classes.js';
import type { ContactMergeScanMode } from '@recued/contracts';
import { createTrustStateStore, type TrustStateStore } from '@recued/approvals';
import { describeCommitCall, describeCommitChange } from '@recued/gateway';
import { createApprovalRecovery } from '../approval-recovery.js';

import type {
  AutoRunSettingsStore,
  CircuitBreakerStore,
  ServerAutoRunHandle,
} from '../auto-run-scheduler.js';
import { isConnectionSetUpIn } from '../pack-connections-handler.js';
import type { AutoRunRpcDeps } from '../auto-run-handler.js';
import type { SavedDataViewStore } from '../saved-data-view-store.js';
import {
  composeContactMergeRpcDeps,
  type ComposeContactMergeRpcDepsInput,
} from '../composition/bin/wire-contact-merge-rpc-deps.js';
import {
  composeEngagementHealthRpcDeps,
  type ComposeEngagementHealthRpcDepsInput,
} from '../composition/bin/wire-engagement-health-rpc-deps.js';
import { liveVendorRegistry } from '../connection-convention-families.js';
import {
  composeHousekeepingRpcDeps,
} from '../composition/bin/wire-housekeeping-substrate.js';
import {
  composeNotificationsRpcDeps,
} from '../composition/bin/wire-notifications-rpc-deps.js';
import {
  composeObservabilityRpcDeps,
  type ObservabilityRpcBundle,
} from '../composition/bin/wire-observability-rpc-deps.js';
import {
  composePackInstallRpcDeps,
} from '../composition/bin/wire-pack-install-rpc-deps.js';
import {
  composePackListRpcDeps,
} from '../composition/bin/wire-pack-list-rpc-deps.js';
import { createThingTypeQueries } from '../next-steps/thing-steps.js';
import {
  composePackUninstallRpcDeps,
} from '../composition/bin/wire-pack-uninstall-rpc-deps.js';
import {
  composeUpstreamMergeRpcDeps,
  type UpstreamMergeRegistry,
} from '../composition/bin/wire-upstream-merge-rpc-deps.js';
import type { ContactMergeRpcDeps } from '../contact-merge-handler.js';
import type { EngagementHealthDeps } from '../engagement-health-handler.js';
import type { HousekeepingRpcDeps } from '../housekeeping-handler.js';
import { checkAgreementKeyGrant } from '../key-agreement.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import type { NotificationRpcDeps } from '../notifications-handler.js';
import type { PackInstallRpcDeps } from '../pack-install-handler.js';
import type { PackListRpcDeps } from '../pack-list-handler.js';
import type { PackUninstallRpcDeps } from '../pack-uninstall-handler.js';
import type { UpstreamMergeRpcDeps } from '../upstream-merge-handler.js';
import type { AppContext } from './compose-app-context.js';
import type { ExecutionContext } from './compose-execution-context.js';
import type { StorageContext } from './compose-storage-context.js';
import type { CollectionRegistry } from '../collections/registry.js';
import { createSQLiteCollection } from '../sqlite-collection.js';
import { forgetUnusedRetirements } from '../retired-settings.js';
import { buildPackOpResolution } from '../pack-inventory.js';
import { serverPackOperations } from '../pack-operation-source.js';
import { handleExecute } from '../execute-handler.js';
import { replayBranch } from '../workflow-replay.js';
import { createWorkflowViews } from '../workflow-views.js';

export interface ComposeRpcContextOptions {
  collectionRegistry?: CollectionRegistry;
  storage: Pick<
    StorageContext,
    | 'db'
    | 'recipeStore'
    | 'recordsStore'
    | 'approvalStore'
    | 'eventBus'
    | 'serverInstanceId'
    | 'pairing'
    | 'auditLog'
    | 'checkpointStore'
    | 'commitStore'
    | 'gatedActionStore'
    | 'settledRunResults'
    | 'triggerPreapprovalStore'
    | 'runRecordLedgerStore'
    | 'workEntityStoreRef'
    | 'ownerCheckPersonAskStore'
    | 'runDecisionStore'
    | 'mcpBodyVisibilityStore'
    | 'browserReminders'
    | 'browserApprovals'
  >;
  app: Pick<
    AppContext,
    | 'housekeepingConfigRef'
    | 'housekeepingStateRef'
    | 'housekeepingTrustRef'
    | 'housekeepingTunableParamsRef'
    | 'housekeepingLlmResultCacheRef'
    | 'enrichmentStoreRef'
    // D-205 — the D-136 cascade engine. It has been on the AppContext since D-136 and was
    // simply never in this Pick, so the contact-merge composer could not reach it — which
    // is the entire reason `onIdentityChanged` had no supplier and a merge never
    // invalidated the loser's contact-scoped enrichment.
    | 'enrichmentCascadeRef'
    | 'llmConfig'
    | 'resolveLlmConfig'
    | 'llmQuota'
    | 'upstreamMergeStoreRef'
    | 'contactStoreRef'
    | 'connectionStoreRef'
    | 'annotationStoreRef'
    | 'remergePromptStoreRef'
    | 'engagementRateControlStoreRef'
    | 'engagementCapabilityStoreRef'
    | 'contractStoreRef'
    | 'sellerStoreRef'
    | 'webhookConsumerStoreRef'
    | 'webhookIngressStoreRef'
    | 'chatInboundTokenStoreRef'
    | 'chatDeps'
  >;
  /** D-163 Slice C — execution-context handle for the
   *  `@recued/notification` block. The block instance lives in
   *  `ExecutionContext` (it threads onto `executeDeps.preflightNotifier`
   *  at compose-execute-deps time); the rpc context reads it here to
   *  build `notificationsDeps` for the three `notifications.*` rpcs.
   *  Absent block ⇒ the bundle drops + every rpc returns
   *  `not_configured`. */
  execution: Pick<ExecutionContext, 'notificationBlock' | 'executeDeps'>;
  schedulerRegistry: ComposeContactMergeRpcDepsInput['schedulerRegistry'];
  upstreamMergeRegistry: UpstreamMergeRegistry | undefined;
  setActiveContactMergeScanMode: (mode: ContactMergeScanMode) => void;
  getApiConnectionLookup: ComposeEngagementHealthRpcDepsInput['getApiConnectionLookup'];
  getRefreshAuth: ComposeEngagementHealthRpcDepsInput['getRefreshAuth'];
  getRegisterSalesforceCallEntity:
    ComposeEngagementHealthRpcDepsInput['getRegisterSalesforceCallEntity'];
  circuitStore: CircuitBreakerStore | undefined;
  /** Reactive-substrate slice 1 — the SAME settings-store instance the
   *  scheduler boot consults, so `auto_run.update` writes land where
   *  `refreshRoster` reads. Absent (dbless) → `auto_run.*` surfaces
   *  `not_configured`. */
  autoRunSettingsStore: AutoRunSettingsStore | undefined;
  getAutoRunHandle: () => ServerAutoRunHandle | undefined;
  serverStartedAt?: number;
}

export interface RpcContext {
  housekeepingRpcDeps: HousekeepingRpcDeps | undefined;
  upstreamMergeDeps: UpstreamMergeRpcDeps | undefined;
  upstreamMergeRegistry: UpstreamMergeRegistry | undefined;
  contactMergeDeps: ContactMergeRpcDeps | undefined;
  engagementHealthDeps: EngagementHealthDeps | undefined;
  notificationsDeps: NotificationRpcDeps | undefined;
  /** D-145 PA10 follow-on — `packs.install` rpc deps. Composed off the
   *  per-pair `RecipeStore` (required) + the Standing Instructions
   *  store (optional — engine silently skips manifest SI rules when
   *  absent); undefined → `packs.install` surfaces `not_configured`. */
  /** D-289 — hand the saved-view store to the pack install/uninstall deps.
   *  Called ONCE, by the stage that builds it (`compose-listeners`). */
  publishSavedDataViewStore: (store: SavedDataViewStore) => void;
  /** D-296 — hand the trigger store + vendor registry to the pack install
   *  preview. Called ONCE, by the stage that composes triggers. */
  publishTriggerPreview: (deps: import('../pack-trigger-preview.js').TriggerPreviewDeps) => void;
  /** D-299 — hand the Reception pair substrate to the pack install (carry) and its
   *  preview (warning). Called ONCE, by the stage that holds the Reception rpc deps. */
  publishReceptionPairs: (
    get: () => import('../reception-pair-carry.js').ReceptionPairCarryDeps | undefined,
  ) => void;
  /** D-304 — hand the stores a recipe's own state lives in to the pack uninstall
   *  preview ("also removes …"). Called ONCE, by the stage that composes triggers. */
  publishRecipeOwnedState: (
    get: () => import('../recipe-owned-state.js').RecipeOwnedStateDeps | undefined,
  ) => void;
  /** D-315 §5.2 — hand the templates recipes bring to the pack install and its
   *  preview. Called ONCE, by the stage that composes triggers and dishes. */
  publishRecipeMailTemplates: (
    get: () => import('../mail-facts/recipe-templates.js').RecipeMailTemplates | undefined,
  ) => void;
  packInstallDeps: PackInstallRpcDeps | undefined;
  /** D-145 PA10 follow-on — `packs.list` rpc deps. Composed off the
   *  per-pair `RecipeStore` (required for the `installed` join);
   *  undefined → `packs.list` surfaces `not_configured`. Shares no
   *  state with `packInstallDeps` apart from the recipe store handle. */
  packListDeps: PackListRpcDeps | undefined;
  /** D-145 PA10 follow-on Slice B — `packs.uninstall` rpc deps. Composed
   *  off the per-pair `RecipeStore` (required for recipe deletes) + the
   *  Standing Instructions store (optional — engine silently skips SI
   *  prefix delete when absent); undefined → `packs.uninstall` surfaces
   *  `not_configured`. Reuses the same recipe store + SI store handles
   *  as the install + list deps so all three rpcs see the same per-pair
   *  state. */
  packUninstallDeps: PackUninstallRpcDeps | undefined;
  observabilityBundle: ObservabilityRpcBundle;
  /** D-170 N.18 — persisted staged-trust state for recipes installed at runtime. */
  recipeTrustStore: TrustStateStore;
  /** Reactive-substrate slice 1 — `auto_run.{list,update}` rpc deps.
   *  Undefined in dbless harnesses → `not_configured`. */
  autoRunDeps: AutoRunRpcDeps | undefined;
}

export const composeRpcContext = (
  options: ComposeRpcContextOptions,
): RpcContext => {
  const {
    storage,
    app,
    execution,
    schedulerRegistry,
    upstreamMergeRegistry,
    setActiveContactMergeScanMode,
    getApiConnectionLookup,
    getRefreshAuth,
    getRegisterSalesforceCallEntity,
    circuitStore,
    autoRunSettingsStore,
    getAutoRunHandle,
    serverStartedAt = Date.now(),
  } = options;

  // Reactive-substrate slice 1 — `auto_run.*` rpc deps. Gated on the
  // settings + circuit stores (both db-backed); the live handle stays
  // late-bound exactly like the `/status` page's `buildSummary`.
  const autoRunDeps: AutoRunRpcDeps | undefined =
    autoRunSettingsStore && circuitStore
      ? {
          recipeStore: storage.recipeStore,
          settingsStore: autoRunSettingsStore,
          circuitStore,
          getHandle: getAutoRunHandle,
          eventBus: storage.eventBus,
          // D-319 — one timer per dish: the SAME dish store the scheduler
          // rosters from, so a row listed here is a timer that ticks.
          ...(execution.executeDeps.dishStore
            ? { dishStore: execution.executeDeps.dishStore }
            : {}),
        }
      : undefined;

  const housekeepingRpcDeps = composeHousekeepingRpcDeps({
    db: storage.db,
    ...(options.collectionRegistry ? { collectionRegistry: options.collectionRegistry } : {}),
    stores: {
      configStore: app.housekeepingConfigRef,
      stateStore: app.housekeepingStateRef,
      trustStore: app.housekeepingTrustRef,
      tunableParamsStore: app.housekeepingTunableParamsRef,
      llmResultCacheStore: app.housekeepingLlmResultCacheRef,
    },
    enrichmentStore: app.enrichmentStoreRef,
    auditLog: storage.auditLog,
    eventBus: storage.eventBus,
    llmConfig: app.llmConfig,
    resolveLlmConfig: app.resolveLlmConfig,
    llmQuota: app.llmQuota,
    enrichmentProducers: schedulerRegistry.producers(),
    getScheduler: () => schedulerRegistry.getScheduler(),
    // D-187 AMENDMENT — the owner panel's effective-policy display resolves against the
    // OWNER contract's `enrichment.<topic>` grant rows via the unified grant store
    // (stateless wrap of the shared contract store). Absent contract store → omit
    // → registry author defaults.
    ...(app.contractStoreRef
      ? {
          grantEntryStore: createContractGrantEntryStore(
            app.contractStoreRef,
          ),
        }
      : {}),
  });

  const upstreamMergeBundle = composeUpstreamMergeRpcDeps({
    upstreamMergeStore: app.upstreamMergeStoreRef,
    contactStore: app.contactStoreRef,
    connectionStore: app.connectionStoreRef,
    existingRegistry: upstreamMergeRegistry,
    approvalStore: storage.approvalStore,
    eventBus: storage.eventBus,
    serverInstanceId: storage.serverInstanceId,
  });

  const contactMergeBundle = composeContactMergeRpcDeps({
    contactStore: app.contactStoreRef,
    annotationStore: app.annotationStoreRef,
    promptStore: app.remergePromptStoreRef,
    housekeepingState: app.housekeepingStateRef,
    db: storage.db,
    eventBus: storage.eventBus,
    schedulerRegistry,
    setActiveScanMode: setActiveContactMergeScanMode,
    // D-205 — the engine has been on the AppContext all along; it was simply never
    // handed to this composer, which is why `onIdentityChanged` had no supplier and a
    // merge never invalidated the loser's enrichment.
    enrichmentCascade: app.enrichmentCascadeRef,
  });

  const recipeTrustStore = createTrustStateStore(
    createSQLiteCollection(storage.db, 'recipe_trust'),
  );

  const notificationsBundle = composeNotificationsRpcDeps({
    block: options.execution.notificationBlock,
    // D-169 P2 Slice 4 — thread the D-121 bus so a successful
    // `set_bridge_mode` fans out a `notification.bridge_mode_changed`
    // event to the affected bridge's side panel. Optional on the
    // composer: dbless / pre-bus harness omits it + the handler skips
    // the emit.
    eventBus: storage.eventBus,
  });

  // D-145 PA10 follow-on — `packs.install` rpc.
  // D-289 — the saved-view store is built a STAGE LATER (`compose-listeners`
  // needs `execution.notificationBlock` for its alert runtime), so the pack
  // composers below take a getter over this ref rather than the store itself.
  // Resolved at install/uninstall time, which is always after boot.
  let savedDataViewStoreRef: SavedDataViewStore | undefined;
  const getSavedDataViewStore = (): SavedDataViewStore | undefined => savedDataViewStoreRef;
  // D-296 — same late binding for the trigger substrate (composed with the
  // listeners), which the install preview reads to warn of switched-off automations.
  let triggerPreviewRef: import('../pack-trigger-preview.js').TriggerPreviewDeps | undefined;
  const getTriggerPreview = () => triggerPreviewRef;
  // D-299 — and for the Reception pair substrate (composed with the ingress stage).
  let receptionPairsRef: (() => import('../reception-pair-carry.js').ReceptionPairCarryDeps | undefined) | undefined;
  const getReceptionPairs = () => receptionPairsRef?.();
  // D-304 — and for the stores a recipe's own state lives in (triggers compose with
  // the listeners), which the uninstall preview counts.
  let recipeOwnedStateRef: (() => import('../recipe-owned-state.js').RecipeOwnedStateDeps | undefined) | undefined;
  const getRecipeOwnedState = () => recipeOwnedStateRef?.();
  // D-315 §5.2 — and for the templates recipes bring (their settings live on
  // dishes, their triggers with the listeners).
  let recipeMailTemplatesRef: (() => import('../mail-facts/recipe-templates.js').RecipeMailTemplates | undefined) | undefined;
  const getRecipeMailTemplates = () => recipeMailTemplatesRef?.();

  // D-303 — where the owner's settings are saved (every dish, and the groups they
  // share), so the update preview can name the saved ones an update stops using.
  const getSavedSettings = () => (execution.executeDeps.dishStore
    ? {
      dishes: execution.executeDeps.dishStore,
      ...(execution.executeDeps.dishGroupStore ? { groups: execution.executeDeps.dishGroupStore } : {}),
    }
    : undefined);
  // D-303 — at boot, forget each retired list nothing needs any more: its recipe is
  // gone and no setting is saved for it. Since D-304 an uninstall removes a recipe's
  // list with its settings, so this finds only lists left by a pack deleted before
  // then. Best effort: a list left behind drops nothing a run reads.
  if (execution.executeDeps.dishStore) {
    try {
      forgetUnusedRetirements({ recipeStore: storage.recipeStore, dishes: execution.executeDeps.dishStore });
    } catch (error) {
      console.warn('[boot] forgetting unused retired settings failed', error);
    }
  }

  const packInstallBundle = composePackInstallRpcDeps({
    getSavedDataViewStore,
    getTriggerPreview,
    getRecipeMailTemplates,
    getReceptionPairs,
    getSavedSettings,
    ...(storage.db ? { getAssetClasses: () => createAssetClassStore(storage.db!) } : {}),
    recipeStore: storage.recipeStore,
    recordsStore: storage.recordsStore,
    webhookConsumerStore: app.webhookConsumerStoreRef,
    // D-295 — the owner's webhooks, for the install dialog's webhook choices.
    webhookIngressStore: app.webhookIngressStoreRef,
    // D-139 P6.B — the body-content visibility grant store (created in
    // compose-storage-context over `storage.db`, shared with the foundation
    // pre-install path). A pack declaring `mcp_body_visibility_grants[]`
    // persists them here on install.
    mcpBodyVisibilityStore: storage.mcpBodyVisibilityStore,
    // D-165 P3.1 — thread the gateway-read-only contract store so a
    // successful install records `installed_pack` + `installed_ingredient`
    // inventory. Optional: dbless boots leave it undefined + the handler
    // skips the inventory write.
    contractStore: app.contractStoreRef,
    // D-196 install grant audiences — lets `all_customers` and
    // `all_other_contracts` fan out against the current seller customer rows.
    sellerStore: app.sellerStoreRef,
    inboundTokenStore: app.chatInboundTokenStoreRef,
    // D-145 PA10 follow-on — thread the D-121 bus so successful
    // installs fan out a `pack_installed` event to every paired
    // client's Settings → Packs panel. Optional on the composer:
    // dbless / pre-bus harnesses pass nothing + the handler skips
    // emit.
    eventBus: storage.eventBus,
    recipeTrustStore,
    // D-247 D15 — the preview resolves a recipe's ops to a risk tier through the
    // SAME manifest registry the executor runs against, so the tier the consent
    // surface shows and the tier the gate enforces cannot diverge.
    // ⚠ Conditional because a dbless / partial harness composes an EMPTY
    // `executeDeps`: absent ⇒ the documented `grant_class: 'unknown'` degrade,
    // never a throw from inside a consent surface.
    ...(execution.executeDeps.executorConfig !== undefined
      ? {
          getManifest: (slug: string) =>
            execution.executeDeps.executorConfig.manifests.get(slug) ?? undefined,
        }
      : {}),
    // D-247 D15.1 — the owner's grant rows, so the install applies the access
    // ceiling the owner picked to each recipe's seeded row. Absent (dbless) ⇒
    // the mutation hook's `chat_exposed` seed stands.
    ...(app.contractStoreRef
      ? {
          grantEntryStore: createContractGrantEntryStore(app.contractStoreRef),
          // The check `contract.grant.write` makes, for the recipes a shared pack turns on for apps.
          checkKeyGrant: (contract_id: string, entry_key: string) => checkAgreementKeyGrant({
            definitions: createContractDefinitionStore(app.contractStoreRef!),
            preflight: app.chatDeps?.preflightExternalToolGrant,
          }, contract_id, entry_key),
        }
      : {}),
  });

  // D-145 PA10 follow-on — `packs.list` rpc. Read counterpart to
  // `packs.install`; reuses the same recipe store handle so the
  // `installed` join sees the same per-pair stored rows the install
  // transaction writes against.
  const packListBundle = composePackListRpcDeps({
    recipeStore: storage.recipeStore,
    recordsStore: storage.recordsStore,
    // Packs-route delta 1 — same contract-store handle threaded into
    // `packs.install` / `packs.uninstall` (above/below) so the `installed`
    // join reads the `installed_pack` rows install writes (the canonical
    // signal for empty-`recipes[]` composition / CLI / workflow packs).
    contractStore: app.contractStoreRef,
    // D-320 audit — an update's Connect starts at the connection the pack's runs
    // use, so a deleted connection's dormant binding must not count.
    ...(app.connectionStoreRef ? { isConnectionSetUp: isConnectionSetUpIn(app.connectionStoreRef) } : {}),
    // D-404 slice E — the types an installed pack ships that the owner has none of in Yours.
    ...(storage.db ? { missingThings: createThingTypeQueries(storage.db).packMissingThings } : {}),
    // D-321 W2 / S8 — the packs a run resolves through: the SAME
    // `buildPackOpResolution` the run path lowers with and the runnability
    // read discloses from, so a row's missing packs are the ones a run refuses.
    ...(app.contractStoreRef !== undefined && execution.executeDeps.executorConfig !== undefined
      ? {
          installedPackRefs: () => new Set(
            buildPackOpResolution(
              () => app.contractStoreRef!.scan('installed_pack', []),
              (slug: string) => execution.executeDeps.executorConfig.manifests.get(slug) ?? null,
            ).keys(),
          ),
          // D-247 D15.1 — what an installed pack's recipes call, so its update starts at the level they are at.
          getManifest: (slug: string) => execution.executeDeps.executorConfig.manifests.get(slug) ?? undefined,
        }
      : {}),
  });

  // D-145 PA10 follow-on Slice B — `packs.uninstall` rpc. Reverses the
  // install transaction; reuses the same recipe store handle so recipe
  // deletes target the same per-pair rows the install transaction wrote.
  const packUninstallBundle = composePackUninstallRpcDeps({
    getSavedDataViewStore,
    // D-304 — the uninstall preview counts what goes with the pack's recipes.
    getRecipeOwnedState,
    ...(storage.db ? { getAssetClasses: () => createAssetClassStore(storage.db!) } : {}),
    recipeStore: storage.recipeStore,
    recordsStore: storage.recordsStore,
    webhookConsumerStore: app.webhookConsumerStoreRef,
    // D-139 P6.B — same body-visibility store as install above so an
    // uninstall revokes the pack's body grants.
    mcpBodyVisibilityStore: storage.mcpBodyVisibilityStore,
    // D-165 P3.1 — same contract-store threading as install above so a
    // successful uninstall drops the pack's inventory rows.
    contractStore: app.contractStoreRef,
    // D-196 — remove pack rollout grants from existing customer bearer
    // snapshots together with the contract rows.
    sellerStore: app.sellerStoreRef,
    inboundTokenStore: app.chatInboundTokenStoreRef,
    // D-145 PA10 follow-on — same bus threading as install above so
    // successful uninstalls fan out `pack_uninstalled` to every
    // subscribed client.
    eventBus: storage.eventBus,
  });

  const engagementHealthBundle = composeEngagementHealthRpcDeps({
    connectionStore: app.connectionStoreRef,
    housekeepingState: app.housekeepingStateRef,
    rateControlStore: app.engagementRateControlStoreRef,
    capabilityStore: app.engagementCapabilityStoreRef,
    getApiConnectionLookup,
    getRefreshAuth,
    getRegisterSalesforceCallEntity,
    // D-192 — live merged registry (built-ins + installed packs), read per rpc so
    // a pack-declared engagement CRM's health surface works with no code edit.
    resolveVendorRegistry: () =>
      liveVendorRegistry(options.execution.executeDeps.localManifestStore),
  });

  const approvalNotifier = options.execution.notificationBlock;
  const approvalRecovery = storage.auditLog && storage.checkpointStore && storage.gatedActionStore && approvalNotifier
    ? createApprovalRecovery({
        auditLog: storage.auditLog,
        checkpointStore: storage.checkpointStore,
        actions: storage.gatedActionStore,
        notifier: approvalNotifier,
        execute: options.execution.executeDeps,
      })
    : undefined;
  const manifestOf = (slug: string) => options.execution.executeDeps.executorConfig.manifests.get(slug) ?? undefined;
  const observabilityBundle = composeObservabilityRpcDeps({
    recipeStore: storage.recipeStore,
    packOperations: serverPackOperations(options.execution.executeDeps),
    retryDishStore: options.execution.executeDeps.dishStore,
    approvalStore: storage.approvalStore,
    eventBus: storage.eventBus,
    serverStartedAt,
    db: storage.db,
    auditLog: storage.auditLog,
    checkpointStore: storage.checkpointStore,
    commitStore: storage.commitStore,
    recordsUpdateOf: options.execution.executeDeps.localMutations?.recordsUpdateOf,
    callOf: (commit) => describeCommitCall(commit, manifestOf),
    changeOf: (commit) => describeCommitChange(commit, manifestOf),
    gatedActionStore: storage.gatedActionStore,
    ...(approvalRecovery ? { approvalRecovery } : {}),
    settledRunResults: storage.settledRunResults,
    triggerPreapprovals: storage.triggerPreapprovalStore,
    // D-410 slice 2 — a run's page lists which records it made or changed when nobody watched it.
    runLedger: storage.runRecordLedgerStore,
    // D-410 slice 4b — and names the work record that started it, by its title.
    ...(storage.workEntityStoreRef !== undefined ? { workEntityStore: storage.workEntityStoreRef } : {}),
    // D-410 ruling 16, part 5c-3 — and the colleague a held run waits for, not a peer server.
    ...(storage.ownerCheckPersonAskStore !== undefined ? { personWaits: storage.ownerCheckPersonAskStore } : {}),
    // D-410 ruling 22, step 3a — and who let each of a chain's held actions through.
    ...(storage.runDecisionStore !== undefined ? { runDecisions: storage.runDecisionStore } : {}),
    // D-410 ruling 23, step 23c — and each workflow's state: Needs you's stalled ones, and the owner's Close.
    ...(options.execution.executeDeps.workflowStates !== undefined
      ? { workflowStates: options.execution.executeDeps.workflowStates } : {}),
    // D-410 ruling 23, step 23d — and a branch's replay, run as the server runs any recipe.
    ...(options.execution.executeDeps.workflows !== undefined
      ? { replayWorkflowBranch: (input: { workflow_id: string; branch_id: string }) => replayBranch({
        workflows: options.execution.executeDeps.workflows!,
        ...(options.execution.executeDeps.workflowStates !== undefined ? { states: options.execution.executeDeps.workflowStates } : {}),
        run: (request, internal) => handleExecute(options.execution.executeDeps, request, internal) }, input) } : {}),
    // D-410 ruling 23, step 23e — and what the workflow pages read: one workflow's page, and the open ones.
    ...(options.execution.executeDeps.workflows !== undefined
      ? { workflowViews: createWorkflowViews({ workflows: options.execution.executeDeps.workflows,
        ...(options.execution.executeDeps.workflowStates !== undefined ? { states: options.execution.executeDeps.workflowStates } : {}),
        ...(storage.runDecisionStore !== undefined ? { runDecisions: storage.runDecisionStore } : {}),
        ...(storage.auditLog !== undefined ? { auditLog: storage.auditLog } : {}),
        ...(storage.ownerCheckPersonAskStore !== undefined ? { personWaits: storage.ownerCheckPersonAskStore } : {}) }) } : {}),
    // D-402 slice F5 — a run's page names the AI app whose "Always" let its writes through.
    ...(options.execution.executeDeps.aiAppNameOf !== undefined ? { aiAppNameOf: options.execution.executeDeps.aiAppNameOf } : {}),
    serverInstanceId: storage.serverInstanceId,
    pairing: storage.pairing,
    circuitStore,
    getAutoRunHandle,
    // D-181 §12 — the `/status` lanes line reads live governor occupancy off
    // the SAME in-flight registry the execute deps + `execution.*` rpcs use.
    // Absent registry (dbless / unwired) ⇒ the lanes section is omitted.
    ...(options.execution.executeDeps.inFlightRegistry
      ? {
          getLaneStatus: () =>
            options.execution.executeDeps.inFlightRegistry!.laneStatus(),
        }
      : {}),
  });

  return {
    housekeepingRpcDeps,
    upstreamMergeDeps: upstreamMergeBundle.upstreamMergeDeps,
    upstreamMergeRegistry: upstreamMergeBundle.vendorMergers,
    contactMergeDeps: contactMergeBundle.contactMergeDeps,
    engagementHealthDeps: engagementHealthBundle.engagementHealthDeps,
    notificationsDeps: notificationsBundle.notificationsDeps && {
      ...notificationsBundle.notificationsDeps, browserReminders: storage.browserReminders,
      browserApprovals: options.execution.notificationBlock ? storage.browserApprovals : undefined,
    },
    /** D-289 — called ONCE by `compose-listeners`, which owns the store's
     *  construction. Publishing rather than returning it keeps the ordering
     *  explicit: this context cannot build the store, and the later stage
     *  cannot rebuild these deps. */
    publishSavedDataViewStore: (store: SavedDataViewStore): void => {
      savedDataViewStoreRef = store;
    },
    publishTriggerPreview: (deps): void => {
      triggerPreviewRef = deps;
    },
    publishReceptionPairs: (get): void => {
      receptionPairsRef = get;
    },
    publishRecipeOwnedState: (get): void => {
      recipeOwnedStateRef = get;
    },
    publishRecipeMailTemplates: (get): void => {
      recipeMailTemplatesRef = get;
    },
    packInstallDeps: packInstallBundle.packInstallDeps,
    packListDeps: packListBundle.packListDeps,
    packUninstallDeps: packUninstallBundle.packUninstallDeps,
    observabilityBundle,
    recipeTrustStore,
    autoRunDeps,
  };
};
