import { subscriberContractSnapshot } from '../../situations/subscriber-snapshot.js';
/** Event-trigger substrate composer (reactive-substrate slice 1).
 *
 *  The D-109 Phase G substrate (store + dispatcher + `triggers.*` rpc
 *  handlers) shipped as modules but was never wired into cmdServe —
 *  `ws-server.ts` accepted `triggersDeps` optionally and nothing in the
 *  production composition constructed it, so the whole event-trigger
 *  surface was silently dead (the D-167 P5 Slice 2b trap, one layer
 *  earlier). This composer is the production boot:
 *
 *    1. `createEventTriggersStore(db)` — SQLite `event_triggers` rows.
 *    2. `createEventTriggerDispatcher` — subscribes every enabled
 *       trigger's pattern on the warehouse bus, dispatches matches
 *       through `handleExecute` with the D-153 P2.C
 *       `(channel: 'reactive', actor: 'system')` execution source so
 *       the policy gate evaluates event-trigger fires against the same
 *       matrix cell auto-run fires use.
 *    3. Returns `triggersDeps` for `createServerHandlerSet` (the
 *       `triggers.*` rpc slice) + the dispatcher handle so the
 *       post-listener runtime can register its stop closure with the
 *       background-services registry (`kind: 'scheduler'` — triggers
 *       stop firing during migration maintenance alongside cron +
 *       auto-run; like housekeeping they stay stopped until daemon
 *       restart per the D-123 P7 precedent).
 *
 *  Backfill suppression (D-124 Phase 2.2) rides a fresh
 *  `createInstanceStore({ db })` handle — instance stores are cheap
 *  prepared-statement wrappers over the shared db (same posture as
 *  housekeeping's own instance store).
 *
 *  Boot ordering: collection adapters start in
 *  `startBootRecoveryAndAdapters`, BEFORE the listener composition
 *  this composer runs in — warehouse events emitted in that window
 *  are not dispatched. Deliberate: initial-sync events are backfill-
 *  suppressed anyway, trigger delivery is at-most-once by design (no
 *  replay), and the window is the same one every listener-time bus
 *  subscriber has.
 *
 *  Absent `db` → returns undefined and the rpc surface stays
 *  `not_configured`, mirroring every other db-gated handler family. */

import type Database from 'better-sqlite3';
import { configFilledBy, deriveRunYield, ledgerRecordOfEvent, preapprovalEndReason, RpcError, runYieldIsTotalRefusal } from '@recued/contracts';
import type { AuditLogStore } from '@recued/storage';
import type { WarehouseEvent, WarehouseEventBus } from '@recued/warehouse-events';
import { selectTriggerEvent, triggerEventRejection } from '../../automation-start-decisions.js';
import type { FolderFileSettleDeps } from '../../collections/file/folder-file-settle.js';

import type { LocalManifestStore } from '../../ingredient-authoring/local-manifest-store.js';
import { liveVendorRegistry } from '../../recipe-runnability-handler.js';
import { createInstanceStore } from '../../collections/instance-store.js';
import type { EventBus } from '../../events/bus.js';
import { emitAutomationRule, emitReactiveFire } from '../../events/emit-sites.js';
import { automatedMailSkipReason, automationNameOf, describeFileShortfallNotice, filesUnsavedOf, firstErrorOf } from '../../automation-failure-reporter.js';
import { handleExecute, type ExecuteHandlerDeps } from '../../execute-handler.js';
import type { ExecuteResponse, InternalExecuteOverrides } from '../../types.js';
import type { TriggersRpcDeps } from '../../triggers/handler.js';
import { createBackfillStateLookup, triggerSourceReady } from '../../triggers/backfill-state.js';
import { createAutomationTrace, type AutomationTrace } from '../../triggers/trace.js';
import { createDealTriggerPauses, type DealTriggerPauses } from '../../triggers/deal-pauses.js';
import { dishTriggerSettings, reconcileDeclarativeTriggers, type ReconcilerDish } from '../../triggers/declarative-reconciler.js';
import {
  createEventTriggerDispatcher,
  type EventTriggerDispatcher,
  type EventTriggerDispatcherDeps,
  type TriggerRunOutcome,
} from '../../triggers/dispatcher.js';
import { createArrivedFiles } from '../../triggers/arrived-files.js';
import { triggerEventContext } from '../../triggers/event-context.js';
import { createEventTriggersStore, type EventTriggersStore } from '../../triggers/store.js';
import { joinWorkflow } from '../../workflow-knots.js';

export interface ComposeEventTriggersInput {
  readContextForSubscriber?: EventTriggerDispatcherDeps['readContextForSubscriber'];
  traceSources?: Pick<Parameters<typeof createAutomationTrace>[0], 'connections' | 'mirror'>;
  /** SQLite handle. Absent (dbless harness) → substrate stays unwired. */
  db: Database.Database | undefined;
  /** Warehouse-events bus the dispatcher subscribes patterns on. */
  warehouseBus: WarehouseEventBus;
  /** Shared execute deps — the dispatcher's `runRecipe` runtime routes
   *  through the same `handleExecute` composition the schedulers use,
   *  so gating / audit / approvals apply uniformly. */
  executeDeps: ExecuteHandlerDeps;
  auditLog: AuditLogStore | undefined;
  /** D-121 broadcast bus — trigger fires emit `reactive_fire`; the
   *  error-cap auto-disable emits `automation_rule_changed`. */
  eventBus: EventBus | undefined;
  /** Authoring sugar — the reconciler compiles `on:` alias forms
   *  against the live merged vendor registry (built-ins + installed
   *  3rd-party packs), the SAME source install / runnability / watch
   *  use. Absent (manifest-less boots) → `liveVendorRegistry` still
   *  yields the built-ins, so `on: deal.changed` fans across
   *  HubSpot + Salesforce regardless. */
  localManifestStore:
    | Pick<LocalManifestStore, 'listManifests' | 'getEntitySchemas'>
    | undefined;
  /** R21.1 — live vault-unlocked predicate. The dispatcher drops the
   *  reactive fan-out while sealed. Absent → un-gated. */
  isVaultUnlocked?: () => boolean;
  /** D-318 step 1 — is this mailbox the email chat door's chat mailbox, used
   *  for chat alone (not one of the owner's own too, §8.18)? A mail event from
   *  it starts no recipe. Absent ⇒ none is. */
  isChatOnlyMailbox?: (slug: string) => boolean;
  /** D-318 step 5 — is this stored message the conversation with the chat
   *  mailbox, in another mailbox? It starts no recipe either. Absent ⇒ none is. */
  isChatConversationRecord?: (slug: string, record_id: string) => boolean;
  /** D-410 slice 3 — one worker per thread (§7, §15.4): the AI automation service's check for a rule and a mail event,
   *  given the enabled rules that would take the event, oldest first. Absent ⇒ every rule works every thread. */
  aiAutomationThreadWorker?: (
    trigger_id: string, ref: { slug: string; record_id: string }, rulesTaking: () => readonly string[],
  ) => boolean;
  /** D-268 — deliver one owner notice about a failed fire. Absent ⇒ failures
   *  reach the trigger row and nobody else. */
  onAutomationFailure?: EventTriggerDispatcherDeps['onAutomationFailure'];
  /** D-315 §6.4 — told of every fire the dispatcher records. */
  onFired?: EventTriggerDispatcherDeps['onFired'];
  /** D-427 §3.5 — the connected folders' files, for a start that hands its recipe the one that arrived. Absent ⇒ taken as
   *  it is. */
  folderFiles?: Omit<FolderFileSettleDeps, 'stopping'>;
  situations?: EventTriggerDispatcherDeps['situations'];
  /** D-315 §5.1 — the kinds of email the owner made on this server, which
   *  the rows `triggers.create` / `update` make are checked against. */
  mailFactTypes?: TriggersRpcDeps['mailFactTypes'];
}

export interface EventTriggersBundle {
  triggersDeps: TriggersRpcDeps;
  trace?: AutomationTrace;
  dealPauses?: DealTriggerPauses;
  /** Live dispatcher — the post-listener runtime registers its stop
   *  closure with the background-services registry. */
  dispatcher: EventTriggerDispatcher;
  /** The trigger store — the watch poll-manager derives its demand
   *  from enabled rows (G6). */
  store: EventTriggersStore;
  /** G6 — re-run the declarative reconcile (installed recipes'
   *  `event_triggers` ⇆ `origin: 'recipe'` store rows) and, when the
   *  row set changed, rebuild the dispatcher + emit
   *  `automation_rule_changed`. Returns true when rows changed (the
   *  caller chains a watch recompute). Hooked to recipe-store
   *  mutations + maintenance exit by the composition. */
  reconcile: () => boolean;
  /** D-296 — the vendor registry the reconcile compiles sugar against, so the
   *  pack install preview compiles the SAME declarations. */
  getVendorEntities: () => ReturnType<typeof liveVendorRegistry>;
  /** D-319 — the dishes a recipe is switched on as, which the reconcile makes
   *  its rows for (each narrowed by its own template setting — D-315 §5.1).
   *  Absent without dishes. */
  dishesOf?: (recipe_id: string) => ReadonlyArray<ReconcilerDish>;
  /** D-315 §6.4 — a reviewed trigger's sealed event the pre-approval recovery
   *  clock runs itself: the run is kept on the dispatcher's books, as a fire
   *  it queued is. */
  settleRecovered: SettleRecoveredTrigger;
}

/** Run a reviewed trigger's sealed event outside the queue, on the
 *  dispatcher's books. `run` is the reviewed execution; null = it did not run. */
export type SettleRecoveredTrigger = (
  trigger_id: string,
  event: WarehouseEvent,
  run: (observe: Pick<InternalExecuteOverrides, 'onRunMinted' | 'beforeRunStart'>) => Promise<ExecuteResponse | null>,
) => Promise<void>;

/** D-410 slice 3 — the dispatcher's thread check over the store: the enabled rules that would take a mail event (its
 *  pattern and the rule's own filter), oldest first, worked out once per event for every rule that receives it. */
const threadWorkerOver = (
  store: EventTriggersStore,
  check: NonNullable<ComposeEventTriggersInput['aiAutomationThreadWorker']>,
): ((trigger_id: string, event: WarehouseEvent) => boolean) => {
  const rulesFor = new WeakMap<WarehouseEvent, readonly string[]>();
  return (trigger_id, event) => {
    if (typeof event.record_id !== 'string') return true;
    const rulesTaking = (): readonly string[] => {
      let rules = rulesFor.get(event);
      if (rules === undefined) {
        rules = store.listEnabled()
          .filter((rule) => triggerEventRejection(rule, event) === null)
          .sort((a, b) => a.created_at - b.created_at || (a.trigger_id < b.trigger_id ? -1 : 1))
          .map((rule) => rule.trigger_id);
        rulesFor.set(event, rules);
      }
      return rules;
    };
    return check(trigger_id, { slug: event.slug, record_id: event.record_id }, rulesTaking);
  };
};

/** D-410 slice 4b — a rule's run keeps the work record whose event started it, as its id is made (§17.1): its page
 *  names the record and, when an AI automation made it, the automation. Kept as the run starts, so a run still going
 *  is named too, and one a stop cut off; kept only while its record is (the work schema's `keep_run_start_<kind>`),
 *  since a fire can wait. A run is never touched by it. 9d — with the rule that fired: an automation's What it does
 *  names the pre-approved recipes the records it made start (§17.3). */
const keepRunStart = (
  ledger: ExecuteHandlerDeps['runRecordLedger'],
  run_id: string,
  event: Parameters<typeof ledgerRecordOfEvent>[0],
  trigger_id: string,
): void => {
  const record = ledgerRecordOfEvent(event);
  if (record === undefined) return;
  try { ledger?.keepStart(run_id, record, Date.now(), trigger_id); } catch { /* the ledger never touches a run */ }
};

export const composeEventTriggers = (
  input: ComposeEventTriggersInput,
): EventTriggersBundle | undefined => {
  const {
    db, warehouseBus, executeDeps, auditLog, eventBus, localManifestStore, isVaultUnlocked,
    isChatOnlyMailbox, isChatConversationRecord, onAutomationFailure, onFired, aiAutomationThreadWorker,
  } = input;
  if (!db) return undefined;

  const store = createEventTriggersStore(db);
  const backfillState = createBackfillStateLookup({
    instances: createInstanceStore({ db }),
  });
  const isDealPaused = (triggerId: string, event: WarehouseEvent): boolean =>
    dealPauses?.blocks(triggerId, event) === true;
  const trace = input.traceSources ? createAutomationTrace({
    ...input.traceSources,
    bus: warehouseBus,
    triggers: store,
    sourceReady: event => triggerSourceReady(event, backfillState),
    isPaused: () => executeDeps.isServerPaused?.() === true,
    isDealPaused,
    ...(isVaultUnlocked ? { isVaultUnlocked } : {}),
  }) : undefined;
  const dealPauses = trace ? createDealTriggerPauses(db, store, trace) : undefined;

  /** What an executed fire came to, for the dispatcher's books: a failure is
   *  thrown with its code and run, as the dispatcher reads it. */
  const outcomeOf = (
    recipe_id: string,
    result: ExecuteResponse | null,
    run_id: string | undefined,
    /** D-427 §3.5 — of the file it was handed, whose name may have changed since its event. */
    filename?: unknown,
  ): TriggerRunOutcome => {
    if (!result) return { skipped: true };
    emitReactiveFire(eventBus, recipe_id);
    const ran = run_id !== undefined ? { run_id } : {};
    // Approved in advance, and nobody can tell how it ended, whatever its recipe made of that: the trigger is off by now (`retire`),
    // and a run that went well would take the reason off its page.
    if (executeDeps.preapprovalEnds?.unclear(run_id) === true) {
      throw Object.assign(new Error(preapprovalEndReason('preapproval_in_doubt', true)), { code: 'ACTION_DELIVERY_UNCERTAIN', ...ran });
    }
    if (automatedMailSkipReason(result) !== undefined) return { mail_paused: true, ...ran };
    // A trigger-gate skip is a successful evaluation, not a
    // failure — only real execution errors feed the dispatcher's
    // 24h error cap.
    if (!result.success && !result.trigger_skipped && !result.awaiting_approval && !result.awaiting_peer) {
      const first = firstErrorOf(result);
      // ⛔⛔ D-268 — THE CODE HAS TO SURVIVE THE THROW. This raised a bare
      // `new Error(message)`, which was harmless while the only consumer
      // COUNTED failures — and became a live defect the moment the count
      // depended on the KIND. An unclassified failure stops at the first
      // occurrence (fail closed), so discarding the code here would disarm
      // every trigger on its first transient network blip. The code is the
      // whole difference between "wait, it may pass" and "waiting buys
      // nothing".
      const error = new Error(first?.message ?? 'execution failed') as Error & {
        code?: string; run_id?: string; run_needs?: ExecuteResponse['run_needs']; filename?: unknown;
      };
      if (filename !== undefined) error.filename = filename;
      if (typeof first?.code === 'string') error.code = first.code;
      if (run_id !== undefined) error.run_id = run_id;
      // D-346 follow-up — what the run needed, so the failure notice says how to fix it.
      if (result.run_needs !== undefined && result.run_needs.length > 0) error.run_needs = result.run_needs;
      throw error;
    }
    // D-268 — the success-shaped failure: a `foreach` is continue-on-error,
    // so a run whose every item was refused arrives here reporting success.
    // REPORTED, never thrown — the run did complete, and throwing would make
    // the dispatcher write a `last_error` for a run that had none.
    if (result.success && runYieldIsTotalRefusal(deriveRunYield(result.steps))) {
      return { total_refusal: true, ...ran, filename };
    }
    if (result.awaiting_approval || result.awaiting_peer) return { held: true, ...ran };
    if (result.trigger_skipped) return { declined: true, ...ran };
    // D-348 §8.7 — completed with some of its files unsaved: the dispatcher tells the owner, once for this run.
    const files_unsaved = filesUnsavedOf(result);
    return files_unsaved > 0 ? { ...ran, files_unsaved } : ran;
  };

  /** Of a run approved in advance, the approvals' queue then says nothing more (`preapproval-ends.ts`). */
  const tellOwner: typeof onAutomationFailure = onAutomationFailure && ((notice, unit, run_id) => {
    if (executeDeps.preapprovalEnds?.unclear(run_id)) return;
    onAutomationFailure(notice, unit);
    executeDeps.preapprovalEnds?.told(run_id);
  });
  const arrivedFile = input.folderFiles === undefined ? undefined : createArrivedFiles({ bus: warehouseBus, ...input.folderFiles });
  const dispatcher = createEventTriggerDispatcher({
    bus: warehouseBus,
    store,
    ...(trace ? { trace } : {}),
    isDealPaused,
    getPreapprovalDriver: () => executeDeps.preapprovalDriver,
    // Read per event: the restart drain sets it after this composes.
    isDraining: () => executeDeps.isDraining?.() === true,
    // D-188 — read per rebuild, late-bound the same way: a rebuild during the owner's pause
    // leaves the triggers stopped.
    isPaused: () => executeDeps.isServerPaused?.() === true,
    ...(input.situations ? { situations: input.situations } : {}),
    ...(input.readContextForSubscriber ? { readContextForSubscriber: input.readContextForSubscriber } : {}),
    readGrantsForSubscriber: (trigger) => executeDeps.contractOverlay?.resolveReadGrantChecker?.({
      channel: 'reactive', actor: 'system', event_kind: trigger.pattern, source_recipe: trigger.recipe_id,
      ...(trigger.read_contract_id ? { contract_id: trigger.read_contract_id } : {}),
    }),
    runtime: {
      runRecipe: async ({ recipe_id, context: started, dish_id, trigger_id, candidate, origin, beforeRunStart, subscriber_contract_id, stopping }) => {
        type Event = { topic?: string[]; kind?: string; payload?: Parameters<typeof ledgerRecordOfEvent>[0] };
        let context = started;
        const own = store.get(trigger_id);
        if (own?.fills !== undefined) {
          // D-427 §3.5 — first of all, the whole file, under the name it has now: what is checked below is what holds once
          // it is there.
          const { event: { payload } } = started as { event: { payload: Omit<WarehouseEvent, 'event_kind'> } };
          const arrival: WarehouseEvent = { ...payload, event_kind: 'created' };
          const file = arrivedFile === undefined ? arrival : await arrivedFile(arrival, (event) => selectTriggerEvent(own, event), stopping);
          // Refused before its event is claimed below: one claimed would start nothing when it is handed back.
          if (stopping?.() === true) throw new RpcError('draining', 'The server is restarting; try again in a moment.', 503);
          if (file === null) return { skipped: true };
          if (file !== arrival) context = triggerEventContext(trigger_id, file);
        }
        const event = (context as { event?: Event }).event;
        const filled = configFilledBy(own?.fills, event?.payload);
        if ((store.get(trigger_id)?.read_contract_id ?? null) !== (subscriber_contract_id ?? null)) throw new Error('Subscriber contract changed before dispatch');
        const driver = executeDeps.preapprovalDriver;
        // A queued legacy event cannot acquire a newly composed/accepted
        // reviewed execution. Live rows are reread even without the driver.
        if (driver && !candidate) return { skipped: true, skip_reason: 'not_admitted' };
        if (!driver && !store.get(trigger_id)?.enabled) return { skipped: true, skip_reason: 'rule_off' };
        // D-179 P2 — fire-time dish gate. A disabled (or vanished)
        // standing dish SKIPS the fire silently: the attachment stays
        // armed, the trigger records a clean fire, and no failed-run
        // noise lands in audit. Lookup is best-effort — an unwired
        // dish store (dbless) degrades to a dishless dispatch.
        if (dish_id !== null && executeDeps.dishStore) {
          const dish = executeDeps.dishStore.get(dish_id);
          if (!dish || !dish.enabled) {
            console.warn(
              `[event-triggers] skipping fire for recipe ${recipe_id}: dish ${dish_id} `
                + (dish ? 'is disabled' : 'no longer exists'),
            );
            return { skipped: true, skip_reason: 'dish_off' };
          }
        }
        // D-427 §3.5 — the recipe still takes a file there, and has what else its form asks for: either may have changed
        // since the trigger was added, in its settings, its group's or the recipe itself.
        if (own?.fills !== undefined) triggersDeps.unattendedSettings?.assertStart({ recipe_id, dish_id, fills: own.fills });
        // The dispatcher built `context.event` with the canonical
        // topic path — surface it as the execution source's
        // `event_kind` so audit rows say WHICH event fired the run,
        // not just "an event did".
        const event_kind =
          event?.topic?.join('.') ?? event?.kind ?? 'event_trigger';
        const request: Parameters<typeof handleExecute>[1] = {
          recipe_id,
          // D-315 §6.3 — a backfill's fire is stamped `run_mode: backfill`.
          trigger_source: origin === 'backfill' ? 'backfill' : 'event_trigger',
          execution_source: {
            channel: 'reactive',
            actor: 'system',
            event_kind,
            source_recipe: recipe_id,
            // D-341 slice B1 — which trigger fired, for that trigger's own pre-approval.
            trigger_id,
            ...(store.get(trigger_id)?.read_contract_id ? { contract_id: store.get(trigger_id)!.read_contract_id! } : {}),
            // D-215 slice 1a — background automation is contract-free.
            // The `(reactive, system)` channel already resolves to the `read`
            // ceiling, so writes still HOLD without turning the owner sentinel
            // into a bound door that would require an impossible snapshot.
          },
          context,
          // D-427 §3.5 — the file that arrived, over the dish's own.
          ...(filled !== undefined ? { config: filled } : {}),
          // D-179 P2 / D-319 — the trigger fires as its dish, with its
          // settings (resolved inside handleExecute).
          ...(dish_id !== null ? { dish_id } : {}),
        };
        const readContract = store.get(trigger_id)?.read_contract_id;
        if (readContract) {
          if (!executeDeps.situationAccess) throw new Error('Subscriber contract reads are unavailable');
          request.contract_snapshot = subscriberContractSnapshot({ access: executeDeps.situationAccess,
            source: request.execution_source!, contract_id: readContract, slugs: executeDeps.executorConfig.manifests.slugs(),
            scope_restrictions: executeDeps.contractOverlay?.resolveContractScopeRestrictions?.(request.execution_source!) ?? [], now: Date.now() });
        }
        // D-315 §6.4 — learn the run's id the moment it exists, so the
        // dispatcher's `trigger_fired` names the run whatever becomes of it.
        // D-410 slice 4b — and the run keeps the work record whose event started it.
        // D-410 ruling 23, step 23b — and joins its workflow: the one of the run whose outcome started it, or of the
        // record whose event did.
        let run_id: string | undefined;
        const observe = {
          onRunMinted: (id: string) => {
            run_id = id; keepRunStart(executeDeps.runRecordLedger, id, event?.payload, trigger_id);
            const knot = joinWorkflow({
              ...(executeDeps.workflows !== undefined ? { workflows: executeDeps.workflows } : {}),
              ...(executeDeps.dishStore !== undefined ? { dishes: executeDeps.dishStore } : {}),
              ...(executeDeps.dishGroupStore !== undefined ? { groups: executeDeps.dishGroupStore } : {}),
            }, { run_id: id, recipe_id, dish_id, event: event?.payload, given: event });
            // D-410 ruling 23, step 23d — a newer version withdraws an earlier one's held run of the same automation.
            if (knot !== undefined) void executeDeps.workflowStates?.knotJoined(knot);
          },
          ...(beforeRunStart ? { beforeRunStart } : {}),
        };
        const result = driver
          ? await driver.executeTrigger(request, candidate!, observe)
          : await handleExecute(executeDeps, request, observe);
        return outcomeOf(recipe_id, result, run_id, (event?.payload as WarehouseEvent | undefined)?.record?.filename);
      },
    },
    ...(auditLog ? { auditLog } : {}),
    ...(eventBus ? { eventBus } : {}),
    backfillState,
    ...(isVaultUnlocked ? { isVaultUnlocked } : {}),
    ...(isChatOnlyMailbox ? { isChatOnlyMailbox } : {}),
    ...(isChatConversationRecord ? { isChatConversationRecord } : {}),
    ...(aiAutomationThreadWorker ? { threadWorker: threadWorkerOver(store, aiAutomationThreadWorker) } : {}),
    ...(tellOwner ? { onAutomationFailure: tellOwner } : {}),
    // D-268 — its notices name the automation as the app does, not by its recipe id.
    automationName: (trigger) => automationNameOf(() => ({
      recipe: executeDeps.recipeStore.get(trigger.recipe_id),
      dish: trigger.dish_id !== undefined ? executeDeps.dishStore?.get(trigger.dish_id) : undefined,
    })),
    ...(onFired ? { onFired } : {}),
  });
  const triggersDeps: TriggersRpcDeps = {
    store,
    dispatcher,
    ...(eventBus ? { eventBus } : {}),
    // D-319 — the dish a trigger belongs to: create/update-time binding
    // validation, and the recipe's main dish for a trigger that names none.
    ...(executeDeps.dishStore ? { dishStore: executeDeps.dishStore } : {}),
    ...(input.mailFactTypes ? { mailFactTypes: input.mailFactTypes } : {}),
  };
  // D-427 §3.5 — an import that left out part of the file whose arrival started it.
  executeDeps.onImportShortfall = (trigger_id, filename, shortfall, went_through) => {
    const trigger = store.get(trigger_id);
    if (trigger?.fills === undefined) return;
    dispatcher.tellOwner(trigger_id, (unit) => describeFileShortfallNotice({ unit, filename, shortfall, still_on: trigger.enabled && went_through }));
  };
  // D-268 amendment 4 — how a run ended that had waited for the owner's yes or for a peer.
  (executeDeps.waitedRunEnded ??= {}).trigger = dispatcher.waitedRunEnded;
  // G6 — materialize installed recipes' declarative `event_triggers`
  // into store rows BEFORE the first rebuild, so boot subscribes them
  // in the same pass. Reconcile-then-rebuild is the same closure the
  // recipe-store mutation hook + maintenance exit call later.
  const groupOverlay = (group_id: string) => executeDeps.dishGroupStore?.get(group_id)?.config_overlay;
  const reconcilerDeps = {
    store,
    listStored: () => executeDeps.recipeStore.listStored(),
    // Authoring sugar — alias-form fan source. The thunk re-reads the
    // manifest store per reconcile, so a 3rd-party CRM pack installed
    // mid-process widens `on: deal.changed` on the very reconcile its
    // install triggers (pack install mutates the recipe store).
    // Throw-contained to the BUILT-IN registry: this runs at boot
    // composition — a broken/partial manifest store must degrade the
    // alias fan to HubSpot + Salesforce, never kill trigger
    // materialization (and with it the whole listener composition).
    getVendorEntities: () => {
      try {
        return liveVendorRegistry(localManifestStore);
      } catch (e) {
        console.warn('[triggers] live vendor registry unavailable — alias sugar fans built-ins only', e);
        return liveVendorRegistry(undefined);
      }
    },
    // D-319 — a recipe's declared triggers are made once per dish of it, and
    // a `template_variable` trigger narrows to the template THAT dish's
    // setting holds (D-315 §5.1), as a raw pattern's setting part does. Read
    // as a run of the dish reads them, its group's settings under its own.
    ...(executeDeps.dishStore
      ? { listDishes: () => executeDeps.dishStore!.list().map((dish) => dishTriggerSettings(dish, groupOverlay)) }
      : {}),
  };
  const reconcile = (): boolean => {
    const result = reconcileDeclarativeTriggers(reconcilerDeps);
    if (result.changed) {
      dispatcher.rebuild();
      emitAutomationRule(eventBus, 'event_trigger');
    }
    return result.changed;
  };
  reconcileDeclarativeTriggers(reconcilerDeps);
  dispatcher.rebuild();

  return {
    getVendorEntities: reconcilerDeps.getVendorEntities,
    ...(trace ? { trace } : {}),
    ...(dealPauses ? { dealPauses } : {}),
    ...(executeDeps.dishStore
      ? { dishesOf: (recipe_id: string) => executeDeps.dishStore!.listByRecipe(recipe_id).map((dish) => dishTriggerSettings(dish, groupOverlay)) }
      : {}),
    triggersDeps,
    dispatcher,
    store,
    reconcile,
    settleRecovered: (trigger_id, event, run) => dispatcher.settleFire(trigger_id, event, async (trigger) => {
      let run_id: string | undefined;
      const result = await run({ onRunMinted: (id) => {
        run_id = id;
        keepRunStart(executeDeps.runRecordLedger, id, event, trigger_id);
      } });
      return trigger === null ? undefined : outcomeOf(trigger.recipe_id, result, run_id);
    }),
  };
};
