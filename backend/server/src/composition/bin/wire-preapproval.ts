/** Live realm composition. Public owner requests and kernel requests share
 * one preparation service, repository, notification queue and owned driver. */
import type { NotificationBlock } from '@recued/notification';
import { settleDoorConnections } from '../../recipe-capability-wiring.js';
import type { ExecuteHandlerDeps } from '../../execute-handler.js';
import { requirePreapprovalOwner, type PreapprovalHandlerDeps } from '../../preapproval-handler.js';
import { createPreapprovalActivations, type PreapprovalAutomationDeps } from '../../storage/preapproval-activations.js';
import { createPreapprovalService, type PreapprovalServiceDeps } from '../../preapproval-service.js';
import { createPreapprovalOriginAuthority } from '../../preapproval-origin-authority.js';
import { createPreapprovalRequestOrigin } from '../../preapproval-request-origin.js';
import { createPreapprovalExecutionRuntime } from '../../preapproval-execution.js';
import { createPreapprovalDriver } from '../../preapproval-driver.js';
import { createPreapprovalNotifications } from '../../preapproval-notifications.js';
import { createPreapprovalTelegramDelivery } from '../../preapproval-telegram-delivery.js';
import { createPreapprovalOutbox } from '../../preapproval-outbox.js';
import { createPreapprovalEnds } from '../../preapproval-ends.js';
import type { PreapprovalStorage } from '../../storage/preapproval-storage.js';
import type { ClientTokenStore } from '../../pairing/client-tokens.js';
import type { ContractDefinitionStore } from '../../storage/contract-definition-store.js';
import type { ChatInboundTokenStore } from '../../storage/chat-inbound-token-store.js';
import { createPreapprovalMail } from '../../preapproval-mail.js';
import { createPreapprovalCalendar } from '../../preapproval-calendar-create.js';
import { createMailDraftSends } from '../../mail-draft-sends.js';
import { createMailDraftService } from '../../mail-draft-service.js';
import { createLocalUpdateUndo } from '../../local-update-undo.js';
import { createLocalChangeSets } from '../../local-change-sets.js';
import type { LocalUpdateCall } from '../../local-update-operation.js';
import type { PreapprovalOrigin } from '../../preapproval-model.js';
import { createSingleOperationAdmission } from '../../single-operation-admission.js';
import { RpcError } from '@recued/contracts';
import { createPreapprovalReconciliation } from '../../preapproval-reconciliation.js';

export const composePreapproval = (deps: {
  ownerId: string; storage: PreapprovalStorage; sources: PreapprovalServiceDeps['sources'];
  circuits: PreapprovalAutomationDeps['circuits']; execution: ExecuteHandlerDeps;
  profiles: PreapprovalServiceDeps['profiles']; clientTokens: ClientTokenStore;
  definitions: ContractDefinitionStore; inboundTokens?: ChatInboundTokenStore;
  notifications: NotificationBlock; reviewLink(proposalId: string): string | null;
  keys?: Parameters<typeof createPreapprovalTelegramDelivery>[0]['keys'];
  mail?: Pick<Parameters<typeof createPreapprovalMail>[0], 'registry' | 'instances' | 'blobs'>;
  calendar?: Omit<Parameters<typeof createPreapprovalCalendar>[0], 'db'>;
  now?: () => number;
  /** D-269 — the server's declared zone, for an approved schedule's next run.
   *  ⛔ REQUIRED, so no composition can leave it out: optional, the approved
   *  run silently fell back to the host's hour. */
  serverTimeZone: () => string | undefined;
  onActivationChanged?: () => void | Promise<void>;
  /** D-315 §6.4 — the recovery clock's runs go on the trigger dispatcher's books. */
  settleRecoveredTrigger?: Parameters<typeof createPreapprovalDriver>[0]['settleRecovered'];
  isDealPaused?: Parameters<typeof createPreapprovalDriver>[0]['isDealPaused'];
}) => {
  if (!deps.execution.opAdmissionGate || !deps.execution.approvalResumeAuthority
    || !deps.execution.commitStore || !deps.execution.checkpointStore || !deps.execution.gatedActionStore) {
    throw new Error('The reviewed execution requires live authority, Commit, receipt and checkpoint services.');
  }
  const authority = createPreapprovalOriginAuthority({ realm: deps.ownerId, clientTokens: deps.clientTokens,
    resumeAuthority: deps.execution.approvalResumeAuthority, opAdmissionGate: deps.execution.opAdmissionGate,
    connections: deps.profiles.connectionStore });
  // `isDraining` is bound late, where the lifecycle exists, so it is read on
  // every check rather than captured here.
  const isStopping = (): boolean => deps.execution.isDraining?.() === true;
  const ends = createPreapprovalEnds({ db: deps.sources.db, repository: deps.storage.repository,
    asked: deps.execution.gatedActionStore, notify: message => deps.notifications.notify(message), isStopping, now: deps.now });
  const activations = createPreapprovalActivations({ ...deps.sources, circuits: deps.circuits, now: deps.now,
    serverTimeZone: deps.serverTimeZone, reasonOf: futureRef => deps.storage.repository.runSaid(futureRef)?.reason,
    announce: futureRef => deps.storage.repository.announce(futureRef) });
  const mail = deps.mail ? createPreapprovalMail({ ...deps.mail, db: deps.sources.db,
    manifest: slug => deps.execution.executorConfig.manifests.get(slug) }) : undefined;
  const calendar = deps.calendar ? createPreapprovalCalendar({ ...deps.calendar, db: deps.sources.db }) : undefined;
  const drafts = createMailDraftService({ store: deps.storage.drafts, authority, gate: deps.execution.opAdmissionGate,
    serverTimeZone: deps.serverTimeZone,
    origin: { ownerId: deps.ownerId, recipes: deps.sources.recipes, definitions: deps.definitions,
      clientTokens: deps.clientTokens, inboundTokens: deps.inboundTokens } });
  const validateLocalCall = (origin: PreapprovalOrigin, call: LocalUpdateCall): void => {
      const resolved = authority.resolve(origin);
      const decision = createSingleOperationAdmission({ source: origin.source, ...resolved,
        manifest: slug => deps.execution.executorConfig.manifests.get(slug),
        contractScan: deps.execution.contractScan, contractOverlay: deps.execution.contractOverlay,
        opAdmissionGate: deps.execution.opAdmissionGate, granted_recipe_steps: false, recipeCoversOp: () => false })
        (call.slug, call.input, call.operation);
      if (!decision || decision.verdict === 'deny') throw new RpcError('local_undo_authority_changed',
        decision?.verdict === 'deny' ? decision.detail : 'The reverse operation is unavailable.', 403);
    };
  const localUndo = deps.storage.localUndo ? createLocalUpdateUndo({ db: deps.sources.db, store: deps.storage.localUndo,
    workers: deps.storage.workers, execution: deps.execution, now: deps.now, validate: validateLocalCall }) : undefined;
  const localChanges = deps.storage.localUndo ? createLocalChangeSets({ db: deps.sources.db, undo: deps.storage.localUndo,
    repository: deps.storage.repository, workers: deps.storage.workers, execution: deps.execution, now: deps.now,
    undoFeedback: localUndo?.undoFeedback,
    validateOwner: origin => { authority.resolve(origin); }, validate: validateLocalCall }) : undefined;
  let composed = false;
  const service = createPreapprovalService({ storage: deps.storage, sources: deps.sources,
    activations, authority, execution: deps.execution, profiles: deps.profiles, now: deps.now, drafts,
    // D-320 audit — the reviewed snapshot settles each slot's connection as the run will.
    settleConnections: (recipe, config, dish, packs) => settleDoorConnections(recipe, config, {
      ...deps.execution, ...(packs !== undefined ? { packs } : {}), dishChoices: dish,
    }),
    ...(mail ? { mail } : {}),
    ...(calendar ? { calendar } : {}),
    executionCapabilities: () => composed ? {
      activation_kinds: ['one_shot', 'next_schedule', 'next_auto_run', 'next_trigger', ...(mail ? ['mail_undo_send' as const] : [])],
      bindings: [{ family: 'http', identity_version: 1 }, { family: 'graphql', identity_version: 1 },
        ...(deps.execution.executorConfig.bridgeDispatcherRef?.()?.describeDocument
          ? [{ family: 'dom' as const, identity_version: 1 }] : []),
        ...(deps.execution.executorConfig.resolveLlmConfig || deps.execution.executorConfig.llmConfig
          ? [{ family: 'ai' as const, identity_version: 1 }] : []),
        ...(deps.execution.cliReachabilityResolver ? [{ family: 'cli' as const, identity_version: 1 }] : []),
        ...(deps.execution.executorConfig.connectionMcp ? [{ family: 'mcp' as const, identity_version: 1 }] : []),
        ...(mail || calendar || (deps.execution.executorConfig.resourceReview && (deps.execution.recordsStore
          || deps.execution.executorConfig.kernelDispatchers?.calendarUpdate))
          ? [{ family: 'kernel' as const, identity_version: 1 }] : [])],
      child_calls: mail ? ['mail_attachments', 'ai_input', 'http_upload'] : [], decision_channels: deps.keys ? ['webclient', 'telegram'] : ['webclient'],
    } : { activation_kinds: [], bindings: [], child_calls: [], decision_channels: [] },
  });
  const runtime = createPreapprovalExecutionRuntime({ storage: deps.storage, service, isStopping });
  const notifications = createPreapprovalNotifications({ repository: deps.storage.repository,
    block: deps.notifications, gatedActions: deps.execution.gatedActionStore, reviewLink: deps.reviewLink });
  const telegram = deps.keys ? createPreapprovalTelegramDelivery({ repository: deps.storage.repository,
    connectionStore: deps.profiles.connectionStore, block: deps.notifications, keys: deps.keys,
    reviewLink: deps.reviewLink }) : undefined;
  const outbox = createPreapprovalOutbox({ storage: deps.storage, activations, notifications, ends, ...(telegram ? { telegram } : {}),
    ...(deps.onActivationChanged ? { onActivationChanged: deps.onActivationChanged } : {}),
    maintain: async () => { mail?.releaseExpired(deps.now?.() ?? Date.now()); localUndo?.prune(); localChanges?.prune(); await runtime.maintain(); } });
  const driver = createPreapprovalDriver({ storage: deps.storage, activations, runtime,
    execution: deps.execution, pumpOutbox: () => outbox.drain(),
    ...(deps.isDealPaused ? { isDealPaused: deps.isDealPaused } : {}),
    ...(deps.settleRecoveredTrigger ? { settleRecovered: deps.settleRecoveredTrigger } : {}) });
  deps.execution.preapprovalRuntime = runtime;
  deps.execution.preapprovalEnds = ends;
  deps.execution.mailDraftForApproval = drafts.contentForUpdate;
  deps.execution.mailDraft = async (method, raw, meta) => drafts.kernel(method, raw, meta);
  deps.execution.mailDraftSends = createMailDraftSends({ store: deps.storage.drafts, ownerId: deps.ownerId });
  // D-264 — wired only when the mail stack is up, because the export needs a
  // live collection registry to reach the mailbox. Absent ⇒ the kernel case
  // raises SERVER_NOT_REACHABLE like any unwired dispatcher, which is the
  // honest answer for a server with no mail enrolled.
  if (deps.mail) {
    const registry = deps.mail.registry;
    deps.execution.mailDraftSaveToMailbox = async (input, meta) => {
      const { handleMailDraftSaveToMailbox } = await import('../../collections/mail/draft-save-to-mailbox.js');
      const origin = createPreapprovalRequestOrigin({ ownerId: deps.ownerId, recipes: deps.sources.recipes,
        definitions: deps.definitions, clientTokens: deps.clientTokens, inboundTokens: deps.inboundTokens }, meta);
      return handleMailDraftSaveToMailbox({ registry, drafts: deps.storage.drafts },
        input, drafts.saveToMailboxPrincipal(origin));
    };
  }
  deps.execution.preapprovalDriver = driver;
  deps.execution.preapprovalRequest = async (request, meta) => {
    const origin = createPreapprovalRequestOrigin({ ownerId: deps.ownerId, recipes: deps.sources.recipes,
      definitions: deps.definitions, clientTokens: deps.clientTokens, inboundTokens: deps.inboundTokens }, meta);
    const pending = await service.prepare(request, origin);
    await outbox.drain();
    return pending;
  };
  const handlers: PreapprovalHandlerDeps = { ownerId: deps.ownerId, repository: deps.storage.repository,
    clientTokens: deps.clientTokens, prepare: service.prepare, continuePlan: service.continuePlan, capabilities: service.capabilities, drafts,
    onApproved: () => deps.execution.refreshReviewedScheduleWake?.(),
    reconcile: createPreapprovalReconciliation({ db: deps.sources.db, repository: deps.storage.repository,
      registry: deps.mail?.registry, validateRead: service.validateReconciliationRead, now: deps.now,
      ...(calendar ? { calendar } : {}) }),
    ...(localUndo ? { localUndo } : {}), ...(localChanges ? { localChanges } : {}) };
  // The paired Bridge reads the same title and locator as the owner. It
  // never acquires a webclient identity or the ability to open or decide a review.
  const waitingReviews = async (client?: import('../../ws-server.js').WsClient) => {
    if (!client) return [];
    try {
      if (client.client_kind === 'bridge') {
        const token = client.client_token_id ? deps.clientTokens.get(client.client_token_id) : null;
        if (!token || token.client_kind !== 'bridge' || token.revoked_at !== null
          || !client.token_instance_id || token.metadata?.instance_id !== client.token_instance_id) return [];
      } else {
        requirePreapprovalOwner(client, deps.clientTokens, deps.ownerId);
      }
      return await deps.storage.repository.waitingReviews();
    } catch { return []; } // Leave ordinary prompts available when locked or unpaired.
  };
  composed = true;
  return { service, runtime, driver, outbox, handlers, waitingReviews, autoRunStatus: activations.describeAutoRun,
    triggerStatus: activations.describeTrigger, scheduleStatus: activations.describeSchedule,
    releaseScheduleReview: (futureRef: string) => activations.releaseScheduleReview(futureRef,
      (ref, reason) => deps.storage.repository.cancelExecution(ref, reason)),
  };
};
