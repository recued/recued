/** D-419 — goals as `recued serve` composes them: what a goal's automations are at now bound to the stores that hold it,
 *  its number to the owner's recipes, its notices and its questions to the owner's own channels, and its own work
 *  (slice 3) to its Chat, the owner's mailboxes and their task list. */

import {
  aiAutomationAddressOf, defaultQuietHoursPolicy, goalAutomationKey, goalModelIssue, isEphemeralDishId, resolveServerTimeZone,
  MAIL_FACT_EVENT_PLATFORM, goalWakeOf, isExecutionSource, recipeGrantEntry,
  type AiAutomationPlaybookId, type Checkpoint, type Dish, type ExecutionSource, type Goal, type GoalAutomationRef, type PromptModelOptions, type RecipeDefinition,
  type RecordsPackRef, type ServerSchedule,
} from '@recued/contracts';
import { isPreflightApprovalKind, preflightAskHolds } from '@recued/gateway';
import type { AskOption, NotificationBlock, PendingAsk } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import { RUN_OUTCOME_PLATFORM, type WarehouseEventBus } from '@recued/warehouse-events';

import type { AiAutomationService } from '../ai-automation/ai-automation-service.js';
import type { AutoRunSettingsStore, CircuitBreakerStore } from '../auto-run-scheduler.js';
import { deleteChatSession } from '../chat-handler.js';
import { isUnansweredText } from '../chat-turn-executor.js';
import { cancelHeldWrite, createHeldWriteWithdrawal } from '../chat-held-writes.js';
import { storedReplyTo, type MailCollection } from '../collections/mail/mail-collection.js';
import type { DishHandlerDeps } from '../dish-handler.js';
import type { EventBus } from '../events/bus.js';
import type { ExecuteHandlerDeps } from '../execute-handler.js';
import { typedNumber } from '../goals/goal-answer.js';
import { createGoalAutomations } from '../goals/goal-automations.js';
import type { GoalMail } from '../goals/goal-email.js';
import { readPromptAnswers, type GoalFindingsDeps } from '../goals/goal-findings.js';
import { createGoalFacts, goalRecipeWords, type GoalAutomationStart, type GoalFactsDeps } from '../goals/goal-facts.js';
import { goalMeasureText, goalQuiet } from '../goals/goal-look.js';
import { createGoalMailNumbers, type GoalMailNumbers } from '../goals/goal-mail-number.js';
import { goalFirstDaySetting, listGoalNumbers, proveGoalNumber, readGoalNumber, type GoalNumberDeps } from '../goals/goal-number.js';
import { readGoalOpportunities, type ReadGoalOpportunities } from '../goals/goal-opportunities.js';
import { goalPageLink } from '../goals/goal-page-link.js';
import { createGoalAnswers, createGoalReplies, createGoalSilence, type GoalRepliesDeps } from '../goals/goal-replies.js';
import { createGoalService, type GoalService } from '../goals/goal-service.js';
import type { GoalStore } from '../goals/goal-store.js';
import { createGoalSuggestions } from '../goals/goal-suggest.js';
import { createGoalTools, type GoalsInChat, type GoalToolsDeps } from '../goals/goal-tools.js';
import type { GoalTurns } from '../goals/goal-turns.js';
import type { GoalWorkDeps } from '../goals/goal-work.js';
import { goalActionPaths, goalPackNames, goalPacks, goalReads, goalWeb, recipeUsesReader, type GoalPacksDeps } from '../goals/goal-uses.js';
import { isAiPaused } from '../housekeeping/trust-store.js';
import { raiseMailSendOutcomeAsk } from '../mail-send-outcome-ask.js';
import { effectiveSlotDefault } from '../pack-connection-outcomes.js';
import { bundledPackManifestOf } from '../pack-connection-slots.js';
import { catalogsByVendor, isConnectionSetUpIn } from '../pack-connections-handler.js';
import type { PreflightRunSettled } from '../preflight-resumer.js';
import { resolveRecipePublisher } from '../recipe-grant-identity.js';
import { runShownText } from '../run-shown-text.js';
import { bindingsForCatalogs, createConnectionCatalogBindingStore } from '../storage/connection-catalog-binding-store.js';
import type { ScheduleHandlerDeps } from '../schedule-handler.js';
import { createMailSendClaimStore } from '../storage/mail-send-claim-store.js';
import type { RunDecisionStore } from '../storage/run-decision-store.js';
import type { WorkflowStore } from '../storage/workflow-store.js';
import type { EventTriggersStore } from '../triggers/store.js';
import type { WorkflowStates } from '../workflow-states.js';
import { aiAutomationNoticeInputs, sendAiAutomationNotice, type AiAutomationNoticeDeps } from './compose-ai-automation.js';
import type { AppContext } from './compose-app-context.js';
import type { CollectionContext } from './compose-collection-context.js';
import type { ExecutionContext } from './compose-execution-context.js';
import { goalAutomationsOnServer, type GoalAutomationsOnServer } from './compose-goal-automations.js';
import type { StorageContext } from './compose-storage-context.js';

/** The question of a goal only the owner can answer. */
export const GOAL_QUESTION_ASK_KIND = 'goal.question';
const YES_NO: readonly AskOption[] = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'Not yet' }];
const NUMBER: readonly AskOption[] = [{ id: 'answer', label: 'Send' }];
/** Whether a goal goes on today, past its AI turns (§5.9). */
export const GOAL_QUOTA_ASK_KIND = 'goal.quota';
const GO_ON: readonly AskOption[] = [{ id: 'yes', label: 'Go on today' }, { id: 'no', label: 'Not today' }];

/** What starts a dish on its own, from its triggers, its schedules and its recipe's timer, each as its owner has it. */
export const dishStartsReader = (stores: {
  readonly triggers?: Pick<EventTriggersStore, 'list' | 'ownerEnabled'>;
  readonly schedules?: () => readonly Pick<ServerSchedule, 'schedule_id' | 'dish_id' | 'enabled' | 'mode' | 'last_status' | 'last_error' | 'consecutive_failures' | 'last_run_at'>[];
  readonly timers?: Pick<AutoRunSettingsStore, 'get' | 'ownerEnabled'>;
  readonly circuits?: Pick<CircuitBreakerStore, 'get'>;
}) => (): ((dish_id: string) => GoalAutomationStart[]) => {
  const allTriggers = stores.triggers?.list() ?? []; const allSchedules = stores.schedules?.() ?? [];
  const start = (trigger: GoalAutomationStart['trigger'], on: boolean, failed: string | null | undefined): GoalAutomationStart =>
    ({ trigger, on, ...(failed !== null && failed !== undefined ? { failed } : {}) });
  return (dish_id) => {
    const triggers = allTriggers.filter((trigger) => trigger.dish_id === dish_id)
      .map(({ trigger_id, last_error }) => start({ kind: 'event_trigger', trigger_id }, stores.triggers!.ownerEnabled(trigger_id), last_error));
    const schedules = allSchedules.filter((schedule) => schedule.dish_id === dish_id
      // A one-off that ran is done: nothing starts the dish by it any more.
      && !(schedule.mode === 'one_shot' && !schedule.enabled && schedule.last_run_at !== null && schedule.last_status !== 'error'))
      .map((schedule) => start({ kind: 'schedule', schedule_id: schedule.schedule_id }, schedule.enabled,
        (schedule.consecutive_failures ?? 0) > 0 ? schedule.last_error ?? '' : undefined));
    if ((stores.timers?.get(dish_id) ?? null) === null) return [...triggers, ...schedules];
    const circuit = stores.circuits?.get(dish_id) ?? null;
    const failed = circuit !== null && (circuit.auto_disabled || circuit.consecutive_failures > 0) ? circuit.last_failure_reason ?? '' : undefined;
    return [...triggers, ...schedules, start({ kind: 'auto_run', dish_id }, stores.timers!.ownerEnabled(dish_id) && circuit?.auto_disabled !== true, failed)];
  };
};

/** What a goal's own work needs of the server (slice 3). */
export interface GoalWorkOnServer {
  /** Its turns in its Chat, read when used: goals and the Chat are composed apart. */
  readonly turns: () => GoalTurns | undefined;
  /** The owner's AI accounts as they stand; nothing where the server has no Chat. */
  readonly models: () => PromptModelOptions | undefined;
  readonly aiPaused: () => boolean;
  readonly packs: GoalPacksDeps;
  readonly mail: GoalMail;
  readonly addTask: GoalToolsDeps['addTask'];
  readonly taskAt: (id: string) => 'open' | 'done' | 'gone';
  /** Takes back an approval nobody answered, by the run it holds. */
  readonly withdraw: (run_id: string, because: Parameters<GoalWorkDeps['withdraw']>[1]) => ReturnType<GoalWorkDeps['withdraw']>;
  readonly takeTask: GoalWorkDeps['takeTask'];
  readonly forgetChat: (chat_session_id: string) => Promise<void>;
  /** Told of each call that ended after its owner's answer. */
  readonly runSettled?: (listener: (settled: PreflightRunSettled) => void) => () => void;
}

export interface ComposeGoalsInput {
  readonly store: GoalStore;
  readonly number: GoalNumberDeps;
  readonly records?: StorageContext['recordsStore'];
  /** How often the records a pack keeps here have changed so far; nothing for a pack that keeps none. */
  readonly recordsChanged: (owner: RecordsPackRef) => number | undefined;
  readonly executeDeps: ExecuteHandlerDeps;
  readonly dishes: { readonly list: () => Dish[]; readonly get: (dish_id: string) => Dish | null };
  readonly recipeOf: (recipe_id: string) => RecipeDefinition | null;
  readonly startsNow: GoalFactsDeps['startsNow'];
  readonly prompts: NonNullable<GoalFactsDeps['prompts']>;
  /** What the last runs of a scheduled prompt answered, read in its Chat. */
  readonly promptAnswers: GoalFindingsDeps['answers'];
  readonly block: Pick<NotificationBlock, 'ask' | 'cancelAsk' | 'getAsk' | 'listOpenAsks' | 'registerAskHandler'>;
  readonly notices: AiAutomationNoticeDeps;
  readonly auditLog: Pick<AuditLogStore, 'get'>;
  readonly checkpointOf?: (checkpoint_id: string) => Promise<Checkpoint | null>;
  readonly workflows?: { readonly states: Pick<WorkflowStates, 'stalled'>; readonly store: Pick<WorkflowStore, 'get'> };
  readonly decisions?: Pick<RunDecisionStore, 'exitsFor' | 'forChains'>;
  readonly preapprovals?: GoalFactsDeps['preapprovals'];
  readonly stepsOf?: GoalFactsDeps['stepsOf'];
  /** The AI automations' cases, read when used: the service is composed beside this. */
  readonly aiAutomation: () => Pick<AiAutomationService, 'caseOf' | 'caseKinds' | 'whatItDoes'> | undefined;
  readonly chatTitleOf?: (chat_session_id: string) => string | undefined;
  readonly timeZone: () => string;
  readonly unlocked: () => boolean;
  readonly paused: () => boolean;
  readonly quiet: (at: number) => boolean;
  readonly eventBus: Pick<EventBus, 'emit' | 'subscribe' | 'unsubscribe'>;
  readonly warehouseBus?: Pick<WarehouseEventBus, 'subscribe'>;
  readonly work: GoalWorkOnServer;
  /** The emails a goal can count, and be woken by (D-444). */
  readonly mail: GoalMailNumbers;
  /** What a goal is told of the owner's automations, and what their yes to a suggestion changes (slice 4). */
  readonly automations: GoalAutomationsOnServer;
  readonly now?: () => number;
  readonly soonMs?: number;
  readonly log?: (message: string, detail?: Record<string, unknown>) => void;
}

export interface ComposedGoals {
  readonly opportunities: ReadGoalOpportunities;
  readonly service: GoalService;
  /** What the owner's Chat reads and starts goals through (slice 2), and what a goal's own turn may do there (slice 3). */
  readonly chat: GoalsInChat;
  /** The running goals an approval's automation serves, for its card (§5.11). */
  readonly goalsOfAsk: (ask: PendingAsk) => Promise<{ readonly goal_id: string; readonly words: string }[]>;
  readonly dispose: () => Promise<void>;
}

/** What {@link composeGoals} takes, from the server's own contexts. Undefined where the server keeps no goals, or has no
 *  way to tell its owner anything. */
export const goalInputs = (from: {
  readonly storage: Partial<Pick<StorageContext, 'db' | 'goalStore' | 'auditLog' | 'workflowStore' | 'runDecisionStore' | 'quietHoursStore'
    | 'recordsStore' | 'serverTimeZoneStore' | 'workEntityStoreRef' | 'mailFactStoreRef'>> & Pick<StorageContext, 'publicAddress' | 'eventBus'>;
  readonly app: Partial<Pick<AppContext, 'chatOrchestratorRef' | 'chatDeps' | 'isVaultUnlocked' | 'keys' | 'serverState' | 'warehouseBus'
    | 'connectionStoreRef' | 'contractStoreRef' | 'contactStoreRef' | 'onChatRunSettled' | 'installOfferCatalogue'>>;
  readonly execution: Pick<ExecutionContext, 'executeDeps' | 'executorConfig' | 'notificationBlock'>;
  readonly collection: Pick<CollectionContext, 'collectionRegistry' | 'workEntityDispatchers'>;
  readonly number: GoalNumberDeps;
  readonly startsNow: GoalFactsDeps['startsNow'];
  /** What the pages of the owner's automations change them through. */
  readonly dishDeps: DishHandlerDeps | undefined;
  readonly scheduleDeps: ScheduleHandlerDeps | undefined;
  readonly aiAutomation: ComposeGoalsInput['aiAutomation'];
  readonly preapprovals: NonNullable<ComposeGoalsInput['preapprovals']>;
  readonly stepsOf: NonNullable<ComposeGoalsInput['stepsOf']>;
  /** What a pack made from an MCP server's tools is called. */
  readonly madePackName?: (pack_slug: string) => Promise<string | undefined>;
}): ComposeGoalsInput | undefined => {
  const { storage, app, execution } = from;
  const { checkpointStore, workflowStates, dishStore, recipeStore } = execution.executeDeps;
  const { goalStore, auditLog, workflowStore, runDecisionStore } = storage;
  const block = execution.notificationBlock;
  const notices = aiAutomationNoticeInputs({ block, auditLog, publicAddress: storage.publicAddress });
  if (goalStore === undefined || auditLog === undefined || dishStore === undefined || block === undefined || notices.notify === undefined
    || storage.db === undefined || from.dishDeps === undefined) return undefined;
  const timeZone = (): string => resolveServerTimeZone(storage.serverTimeZoneStore?.read(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  return {
    records: storage.recordsStore, store: goalStore, number: from.number, recordsChanged: (owner) => storage.recordsStore?.getNamespace(owner)?.quota.data_generation, executeDeps: execution.executeDeps, dishes: dishStore, recipeOf: (recipe_id) => recipeStore.get(recipe_id),
    startsNow: from.startsNow, prompts: () => app.chatOrchestratorRef?.promptSchedules, promptAnswers: readPromptAnswers({ schedules: () => app.chatOrchestratorRef?.promptSchedules, chat: () => app.chatDeps?.store, unanswered: isUnansweredText }),
    block, notices: { ...notices, notify: notices.notify }, auditLog,
    ...(checkpointStore !== undefined ? { checkpointOf: (id) => checkpointStore.get(id) } : {}),
    ...(workflowStates !== undefined && workflowStore !== undefined ? { workflows: { states: workflowStates, store: workflowStore } } : {}),
    ...(runDecisionStore !== undefined ? { decisions: runDecisionStore } : {}),
    aiAutomation: from.aiAutomation, preapprovals: from.preapprovals, stepsOf: from.stepsOf, chatTitleOf: (chat_session_id) => app.chatDeps?.store.getSession(chat_session_id)?.title,
    timeZone, unlocked: () => app.isVaultUnlocked?.() ?? !app.keys, paused: () => app.serverState?.isPaused() ?? false,
    quiet: (at) => goalQuiet(storage.quietHoursStore?.read() ?? defaultQuietHoursPolicy(), at, timeZone()),
    eventBus: storage.eventBus, ...(app.warehouseBus !== undefined ? { warehouseBus: app.warehouseBus } : {}),
    work: goalWorkOnServer({ ...from, db: storage.db }),
    mail: createGoalMailNumbers({ facts: () => storage.mailFactStoreRef, mailboxes: mailboxesOf(from.collection), timeZone, now: Date.now }),
    automations: goalAutomationsOnServer({
      db: storage.db, execution, collection: from.collection, sourceLabel: (id) => storage.workEntityStoreRef?.getSource(id)?.source_label, dishes: from.dishDeps, schedules: from.scheduleDeps, prompts: () => app.chatOrchestratorRef?.promptSchedules,
      catalogue: app.installOfferCatalogue, suggestsPacks: () => app.chatDeps?.store.getInstallOffersEnabled?.() ?? true,
      ...(from.madePackName !== undefined ? { madePackName: from.madePackName } : {}), whatItDoes: async (dish_id) => await from.aiAutomation()?.whatItDoes(dish_id) ?? null,
    }),
    log: (message, detail) => console.warn(`[goals] ${message}`, detail ?? ''),
  };
};

const mailboxesOf = ({ collectionRegistry }: Pick<CollectionContext, 'collectionRegistry'>) => (): MailCollection[] =>
  collectionRegistry.list().filter((entry): entry is MailCollection => entry.platform === 'mail');

/** A goal's own work on the server's own contexts (slice 3): its turns in its Chat, the accounts they may use, the packs it
 *  can be let use, the owner's mailboxes and task list, and the approvals it takes back when it is over. */
const goalWorkOnServer = (from: Parameters<typeof goalInputs>[0] & { readonly db: NonNullable<StorageContext['db']> }): GoalWorkOnServer => {
  const { db, app, execution, collection, storage } = from;
  const { checkpointStore, gatedActionStore, contractScan, opAdmissionGate, recipeStore } = execution.executeDeps;
  const block = execution.notificationBlock!;
  const bindings = app.contractStoreRef === undefined ? undefined : createConnectionCatalogBindingStore(app.contractStoreRef);
  const connections = app.connectionStoreRef;
  const mailboxes = mailboxesOf(collection);
  const claims = createMailSendClaimStore(db);
  const replies: GoalRepliesDeps = { mailboxes, claimOf: (reconciliation_id) => claims.get(reconciliation_id), now: Date.now };
  return {
    turns: () => app.chatOrchestratorRef?.goalTurns,
    models: () => app.chatDeps?.scheduleModelOptions?.(),
    aiPaused: () => isAiPaused(db, Date.now()),
    packs: {
      installed: () => contractScan?.('installed_pack', []) ?? [], manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? null,
      granted: (source, operation) => opAdmissionGate?.isOpGranted(source, operation) ?? true,
      proof: from.number, recipesOf: (slug) => recipeStore.listForPack(slug), publisherOf: (recipe_id) => resolveRecipePublisher(recipeStore, recipe_id),
      runs: (publisher, recipe_id) => opAdmissionGate?.isOwnerRecipeGranted(OWNERS_CHAT, recipeGrantEntry(publisher, recipe_id)) ?? true,
      account: (catalog) => {
        if (bindings === undefined || connections === undefined || contractScan === undefined) return 'none';
        const setUp = bindings.connectionsForCatalog(catalog).filter(isConnectionSetUpIn(connections));
        // Accounts of that app that the pack was given none of: its owner chooses there which one it uses.
        if (setUp.length === 0) return [...catalogsByVendor(connections.list()).values()].includes(catalog) ? 'pick' : 'none';
        return effectiveSlotDefault(contractScan, [catalog], bindingsForCatalogs(contractScan, [catalog]), new Set(setUp)) === undefined ? 'pick' : 'one';
      },
      nameOf: async (slug) => {
        const name = await from.madePackName?.(slug) ?? (execution.executeDeps.packManifestOf ?? bundledPackManifestOf)(slug)?.name;
        return typeof name === 'string' && name.trim() !== '' ? name.trim() : undefined;
      },
    },
    mail: {
      mailboxes: () => mailboxes().map((box) => ({ slug: box.slug, address: box.accountEmail.trim(), sends: box.sendCapable })),
      email: ({ slug, record_id }) => {
        const row = mailboxes().find((box) => box.slug === slug)?.get(record_id) ?? null;
        if (row === null) return undefined;
        const text = (field: string): string | undefined => {
          const value = row.hot_fields[field];
          return typeof value === 'string' && value !== '' ? value : undefined;
        };
        const rfc_message_id = text('rfc_message_id'); const in_reply_to = text('in_reply_to'); const thread_id = text('thread_id');
        const people = [...new Set([row.hot_fields.from, row.hot_fields.to, row.hot_fields.cc].flat().map(aiAutomationAddressOf))].filter((one) => one !== '');
        return {
          subject: text('subject') ?? '', ...(storedReplyTo(row.hot_fields.reply_to_kind) === 'from' ? { people } : {}), ...(rfc_message_id !== undefined ? { rfc_message_id } : {}),
          ...(in_reply_to !== undefined ? { in_reply_to } : {}), ...(thread_id !== undefined ? { thread_id } : {}),
        };
      },
      newestFrom: (address) => mailboxes().flatMap(({ slug, newestFrom }) => {
        const row = newestFrom(address);
        return row === null ? [] : [{ slug, record_id: row.record_id, from: address, received_at: row.received_at, subject: typeof row.hot_fields.subject === 'string' ? row.hot_fields.subject : '' }];
      }).sort((a, b) => b.received_at - a.received_at)[0],
      cameBack: createGoalReplies(replies), answers: createGoalAnswers(replies), silentSince: createGoalSilence(replies),
      nameOf: (address) => app.contactStoreRef?.getByAnyEmail(address)?.name,
      send: (slug, mail) => {
        const box = mailboxes().find((entry) => entry.slug === slug);
        if (box === undefined) return Promise.reject(new Error('Its mailbox is not connected any more.'));
        // Only Gmail keeps an email in a conversation by the conversation's own id; elsewhere its headers do.
        const { thread_id, ...rest } = mail;
        return box.send(box.provider?.kind === 'gmail' && thread_id !== undefined ? { ...rest, thread_id } : rest);
      },
      claim: (reconciliation_id) => claims.get(reconciliation_id)?.status ?? null,
      unsure: async (reconciliation_id) => { await raiseMailSendOutcomeAsk({ notifier: block, claims, reconciliation_id, now: Date.now() }); },
    },
    addTask: async ({ key, ...task }, source) => {
      if (collection.workEntityDispatchers === undefined) throw new Error('This server keeps no tasks.');
      return (await collection.workEntityDispatchers.taskCreate({ ...task, idempotency_key: key, origin_execution_source: source })).task;
    },
    taskAt: (id) => {
      const task = storage.workEntityStoreRef?.readTask(id) ?? null;
      return task === null || task.sync_state === 'tombstoned' ? 'gone' : task.done ? 'done' : 'open';
    },
    takeTask: async (id) => {
      const task = storage.workEntityStoreRef?.readTask(id) ?? null;
      if (task === null || task.sync_state === 'tombstoned' || task.done || collection.workEntityDispatchers === undefined) return 'raced';
      const { created_at, updated_at } = task;
      // One its owner changed has their own words in it.
      if (updated_at !== created_at) return 'theirs';
      collection.workEntityDispatchers.moveWorkToDeleted('task', id, { created_at, updated_at });
      return 'withdrawn';
    },
    withdraw: async (run_id, because) => {
      const plans = app.chatDeps?.planApprovalStore;
      if (checkpointStore === undefined || gatedActionStore === undefined) return 'raced';
      const plan = await plans?.findByHoldRun?.(run_id);
      if (plans !== undefined && plan !== undefined) {
        return createHeldWriteWithdrawal({ block, checkpointStore, gatedActionStore, plans, emit: (event) => { storage.eventBus.emit(event as never); } })(plan, because);
      }
      // A pack's action is held at its own gate, and its Chat keeps no plan of it.
      const ask = (await block.listUnresolvedAsks()).find((one) => isPreflightApprovalKind(one.handler_kind) && preflightAskHolds(one).some((hold) => hold.run_id === run_id));
      // One with no approval open is answered already, and may be running.
      if (ask?.status !== 'open' || !await cancelHeldWrite({ block, gatedActionStore }, run_id, ask.ask_id, because)) return 'raced';
      for (const { checkpoint_id } of await checkpointStore.listByRun(run_id).catch(() => [])) await checkpointStore.delete(checkpoint_id).catch(() => { /* retention collects it */ });
      return 'withdrawn';
    },
    forgetChat: async (chat_session_id) => { if (app.chatDeps !== undefined) await deleteChatSession(app.chatDeps, chat_session_id); },
    ...(app.onChatRunSettled !== undefined ? { runSettled: app.onChatRunSettled } : {}),
  };
};

/** The owner's own Chat, whose switches say what their AI may run. */
const OWNERS_CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'goals', user_id: 'local' };

const SUBSCRIBER = 'goals';

export const composeGoals = (input: ComposeGoalsInput): ComposedGoals => {
  const { block, work } = input;
  const chatTitle = (session: string | null | undefined): string | undefined =>
    typeof session === 'string' && session !== '' ? input.chatTitleOf?.(session)?.replace(/\s+/gu, ' ').trim() : undefined;
  const facts = createGoalFacts({
    dishes: input.dishes, recipeOf: input.recipeOf, startsNow: input.startsNow, prompts: input.prompts,
    asks: { listOpen: () => block.listOpenAsks(), get: (ask_id) => block.getAsk(ask_id) },
    ...(input.checkpointOf !== undefined ? { checkpointOf: input.checkpointOf } : {}),
    runOf: (run_id) => input.auditLog.get(run_id),
    ...(input.workflows !== undefined ? { stalled: () => input.workflows!.states.stalled().flatMap((one) => {
      const kept = input.workflows!.store.get(one.workflow_id);
      return kept === undefined ? [] : [{ workflow_id: one.workflow_id, container: kept.container, stall: one.stall,
        ...(one.title !== undefined ? { title: one.title } : {}) }];
    }) } : {}),
    cases: {
      get: (case_id) => {
        const held = input.aiAutomation()?.caseOf(case_id) ?? null;
        const name = held === null ? undefined : chatTitle(held.chat_session_id);
        return held === null ? null : { dish_id: held.dish_id, playbook: held.life.playbook, ...(name !== undefined ? { name } : {}) };
      },
      count: (dish_id, playbook) => {
        const kinds = (input.aiAutomation()?.caseKinds(dish_id) ?? []).filter((kind) => playbook === undefined || kind.playbook === playbook);
        const last = Math.max(0, ...kinds.map((kind) => kind.last_at));
        return { open: kinds.reduce((sum, kind) => sum + kind.open, 0), ...(last > 0 ? { last_at: last } : {}) };
      },
      kinds: (dish_id): AiAutomationPlaybookId[] => (input.aiAutomation()?.caseKinds(dish_id) ?? []).map((kind) => kind.playbook),
    },
    ...(input.decisions !== undefined ? { decisions: input.decisions } : {}),
    ...(input.preapprovals !== undefined ? { preapprovals: input.preapprovals } : {}),
    ...(input.stepsOf !== undefined ? { stepsOf: input.stepsOf } : {}),
    usesOf: () => recipeUsesReader(work.packs),
  });

  /** Its question still open: at most one, whatever restarts there were between asking it and now. */
  const questionsOf = async (goal_id: string): Promise<PendingAsk[]> => (await block.listOpenAsks())
    .filter((open) => open.handler_kind === GOAL_QUESTION_ASK_KIND && open.handler_payload.goal_id === goal_id);
  const ask = async (goal: Goal, before?: string): Promise<void> => {
    if (goal.number.kind !== 'owner' || (await questionsOf(goal.goal_id)).length > 0) return;
    const handler = { kind: GOAL_QUESTION_ASK_KIND, payload: { goal_id: goal.goal_id } };
    const message = { title: goal.words, text: `${before ?? ''}${goalMeasureText(goal)}` };
    if (goal.number.answer === 'yes_no') { await block.ask(message, YES_NO, handler); return; }
    // A messenger's buttons carry no text, so a number is asked in the app's own list, and every channel is told where.
    await block.ask(message, NUMBER, handler, undefined, { note_prompt: 'required', listed_only: true });
    await sendAiAutomationNotice(input.notices, { target: goal.goal_id, place: goalPageLink(goal.goal_id), message });
  };

  /** Its questions whether it goes on today that are still open. */
  const quotaAsksOf = async (goal_id: string): Promise<PendingAsk[]> => (await block.listOpenAsks())
    .filter((open) => open.handler_kind === GOAL_QUOTA_ASK_KIND && open.handler_payload.goal_id === goal_id);

  const reads: GoalToolsDeps['reads'] = async ({ packs }) => (packs.length === 0 ? [] : (await goalReads(work.packs))(packs));
  const web: GoalToolsDeps['web'] = () => goalWeb(work.packs);
  const service = createGoalService({
    store: input.store, facts, promptAnswers: input.promptAnswers, cameBack: work.mail.cameBack, answers: work.mail.answers, switchOff: (ref) => suggestions.switchOff(ref),
    work: {
      reads, web,
      runTurn: async (turn) => await work.turns()?.run(turn) ?? { kind: 'refused' },
      silentSince: work.mail.silentSince,
      stopTurn: async (session_id, turn_id) => { await work.turns()?.stop(session_id, turn_id); },
      modelIssue: (model) => {
        const models = work.models();
        return models === undefined ? 'unavailable' : goalModelIssue(models, model);
      },
      aiPaused: work.aiPaused,
      question: {
        ask: async (goal, day) => {
          if ((await quotaAsksOf(goal.goal_id)).some((open) => open.handler_payload.day === day)) return;
          const turns = goal.work?.quota.turns ?? 0;
          await block.ask({ title: goal.words, text: `It used its AI turns for today. Let it go on? It gets ${String(turns)} more for today. Without an answer it goes on tomorrow.` },
            GO_ON, { kind: GOAL_QUOTA_ASK_KIND, payload: { goal_id: goal.goal_id, day } });
        },
        close: async (goal_id) => { for (const open of await quotaAsksOf(goal_id)) await block.cancelAsk(open.ask_id); },
      },
      withdraw: (act, because) => work.withdraw(act.ref, because), takeTask: work.takeTask,
    },
    tasks: (ids) => new Map(ids.map((id) => [id, work.taskAt(id)])), packHere: (slug) => automations.packHere(slug),
    packs: () => goalPacks(work.packs), packNames: (packs) => Promise.all(packs.map(goalPackNames(work.packs))), models: work.models,
    forgetChat: work.forgetChat,
    numbers: {
      list: async () => {
        const usesOf = recipeUsesReader(work.packs);
        return (await listGoalNumbers(input.number)).map((option) => {
          const uses = usesOf(input.recipeOf(option.recipe_id));
          return uses === undefined ? option : { ...option, uses };
        });
      },
      problem: async (recipe_id) => {
        const verdict = await proveGoalNumber(input.number, recipe_id);
        return 'proof' in verdict ? undefined : verdict.problems.join(' ');
      },
      firstDay: (number) => goalFirstDaySetting(input.number, number),
      read: (number) => readGoalNumber({ number: input.number, execute: input.executeDeps }, number),
      records: (recipe_id) => Object.fromEntries((recipeUsesReader(work.packs)(input.recipeOf(recipe_id))?.packs ?? []).flatMap((pack) => {
        const dot = pack.indexOf('.'); const times = input.recordsChanged({ publisher: pack.slice(0, dot), pack_slug: pack.slice(dot + 1) });
        return times === undefined ? [] : [[pack, times]];
      })),
    },
    mail: input.mail, timeZone: input.timeZone, unlocked: input.unlocked, mayRun: () => !input.paused(), quiet: input.quiet,
    tell: (goal_id, message) => sendAiAutomationNotice(input.notices, { target: goal_id, place: goalPageLink(goal_id), message })
      .catch((error: unknown) => { input.log?.('a goal\'s notice was not sent', { goal_id, error: error instanceof Error ? error.message : String(error) }); }),
    question: {
      ask: (goal) => ask(goal),
      close: async (goal_id) => { for (const open of await questionsOf(goal_id)) await block.cancelAsk(open.ask_id); },
    },
    changed: (goal_id) => { input.eventBus.emit({ kind: 'goals_changed', goal_id }); },
    ...(input.now !== undefined ? { now: input.now } : {}), ...(input.soonMs !== undefined ? { soonMs: input.soonMs } : {}),
    ...(input.log !== undefined ? { log: input.log } : {}),
  });

  const automations = createGoalAutomations({ ...input.automations.reads, dishes: input.dishes, recipeOf: input.recipeOf, startsNow: input.startsNow, prompts: input.prompts, facts,
    timeZone: input.timeZone });
  const suggestions = createGoalSuggestions({ store: input.store, service, automations, host: input.automations.host, timeZone: input.timeZone,
    ...(input.now !== undefined ? { now: input.now } : {}), ...(input.log !== undefined ? { log: input.log } : {}) });

  block.registerAskHandler(GOAL_QUESTION_ASK_KIND, async (payload, given) => {
    const { goal_id } = payload;
    const goal = typeof goal_id === 'string' ? input.store.get(goal_id) : undefined;
    // Ended, deleted or measured another way since it was asked: the answer has nowhere to go.
    if (goal === undefined || goal.state !== 'running' || goal.number.kind !== 'owner') return;
    if (goal.number.answer === 'yes_no') {
      if (given.option === 'yes' || given.option === 'no') await service.answer(goal.goal_id, given.option === 'yes' ? 1 : 0);
      return;
    }
    const value = typedNumber(given.note ?? '');
    if (value !== undefined) { await service.answer(goal.goal_id, value); return; }
    await ask(goal, `Recued could not read “${(given.note ?? '').trim().slice(0, 60)}” as a number. Write it like 1200 or 1200.50. `);
  });

  block.registerAskHandler(GOAL_QUOTA_ASK_KIND, async (payload, given) => {
    const { goal_id, day } = payload;
    if (typeof goal_id !== 'string' || typeof day !== 'string' || input.store.get(goal_id) === undefined) return;
    if (given.option === 'yes' || given.option === 'no') await service.goOn(goal_id, given.option === 'yes', day);
  });

  // What it asked for, once its owner's yes ran it: whether it went through, and why not.
  const stopSettled = work.runSettled?.(({ execution_source: source, run_id, result, state }) => {
    const goal = isExecutionSource(source) ? goalWakeOf(source) : undefined;
    if (goal === undefined) return;
    const { success, denied, message } = (result ?? {}) as { success?: unknown; denied?: unknown; message?: unknown };
    try {
      const ended = denied === true ? undefined : success === true ? 'done' : state === 'interrupted' ? 'unsure' : 'failed';
      service.callEnded(goal.goal_id, run_id, { ...(ended !== undefined ? { ended } : {}),
        ...(ended === 'failed' && typeof message === 'string' && message.trim() !== '' ? { why: message.trim().slice(0, 300) } : {}) });
    } catch (error) {
      input.log?.('what a goal asked for was not noted as ended', { goal_id: goal.goal_id, error: error instanceof Error ? error.message : String(error) });
    }
  });

  // The ends of its automations' runs, as they are announced: counted, and a failure looked at soon.
  const stopRuns = input.warehouseBus?.subscribe(`${RUN_OUTCOME_PLATFORM}.**`, (event) => {
    const run = event.record as { dish_id?: unknown; outcome?: unknown; reason?: unknown } | undefined;
    if (typeof run?.dish_id !== 'string' || isEphemeralDishId(run.dish_id)) return;
    const ref: GoalAutomationRef = { kind: 'dish', dish_id: run.dish_id };
    try {
      // One the owner refused, a check stopped or nobody answered is announced as failed too, with why: none is a failure.
      const failed = run.outcome === 'failed' && (run.reason === undefined || run.reason === 'failed');
      service.runEnded(goalAutomationKey(ref), failed, event.at ?? (input.now ?? Date.now)());
    } catch (error) {
      input.log?.('a run\'s end was not noted for its goals', { dish_id: run.dish_id, error: error instanceof Error ? error.message : String(error) });
    }
  });
  // What one of them showed, for the next turn of its goals. Not kept, the run is as good as it was.
  (input.executeDeps.runShown ??= {}).goals = (dish_id, sections, at) => {
    if (isEphemeralDishId(dish_id) || input.dishes.get(dish_id)?.ai_automation?.switched_over === true) return;
    try { service.runShown(dish_id, at, () => runShownText(sections, input.timeZone())); } catch (error) {
      input.log?.('what an automation found was not kept for its goals', { dish_id, error: error instanceof Error ? error.message : String(error) });
    }
  };
  // An email that came in may answer one a goal sent. What a mailbox reads for the first time is old: the hourly look has it.
  const stopMail = input.warehouseBus?.subscribe('data.mail.**', (event) => {
    if (event.event_kind === 'created' && event.in_drain !== true) service.mailCame();
  });
  // An email of a kind that somebody named came to say something: a goal can wait for that.
  const stopFacts = input.warehouseBus?.subscribe(`data.${MAIL_FACT_EVENT_PLATFORM}.**`, (event) => { service.mailFact(event); });
  // A task it gave its owner, ticked off or taken away from whatever page, Chat or app.
  const stopTasks = input.warehouseBus?.subscribe('data.work.task.**', (event) => { service.taskChanged(event.record_id); });
  // Each approval as it is raised, and then as it closes: whose step it holds can only be told while it waits, and the
  // owner may answer within the second. And each change of a pack's records, which a goal's number may be read from, and each
  // pack that is added, which a goal may have asked for.
  let asks: Promise<void> = Promise.resolve();
  input.eventBus.subscribe(SUBSCRIBER, { kinds: ['notification.ask', 'notification.ask_listed', 'notification.ask_closed', 'records', 'pack_installed', 'mail_fact', 'chat.session_changed'] }, (event) => {
    // Each run of a scheduled prompt is a turn in its own Chat.
    if (event.kind === 'chat.session_changed') { if (event.field === 'queue') service.chatMoved(event.session_id); return; }
    if (event.kind === 'mail_fact') { if (event.subkind === 'facts') service.mailRead(); return; }
    if (event.kind === 'records') { service.recordsChanged(`${event.publisher}.${event.pack_slug}`); return; }
    if (event.kind === 'pack_installed') { service.packAdded(event.pack_slug); return; }
    if (event.kind !== 'notification.ask' && event.kind !== 'notification.ask_listed' && event.kind !== 'notification.ask_closed') return;
    const { kind, ask_id } = event;
    asks = asks.then(async () => {
      if (!service.anyRunning()) return;
      if (kind === 'notification.ask_closed') { service.askClosed(ask_id); return; }
      const raised = await block.getAsk(ask_id);
      const step = raised === null ? undefined : await facts.stepOf(raised);
      if (step !== undefined) service.askRaised(step);
    }).catch((error: unknown) => {
      input.log?.('an approval was not noted for its goals', { ask_id, error: error instanceof Error ? error.message : String(error) });
    });
  });

  return {
    service,
    opportunities: view => readGoalOpportunities(input, view),
    chat: { service, facts, recipeWords: (recipe_id) => goalRecipeWords(input.recipeOf(recipe_id)), timeZone: input.timeZone,
      tools: createGoalTools({ store: input.store, service, reads, web, pathOf: goalActionPaths(work.packs), mail: work.mail, automations, suggestions, addTask: work.addTask, timeZone: input.timeZone,
        ...(input.now !== undefined ? { now: input.now } : {}) }),
      ...(input.now !== undefined ? { now: input.now } : {}) },
    goalsOfAsk: async (pending) => {
      const step = await facts.stepOf(pending);
      return step === undefined ? [] : service.namedOn(step.automation, step.playbook);
    },
    dispose: async () => {
      delete input.executeDeps.runShown?.goals;
      stopRuns?.(); stopMail?.(); stopFacts?.(); stopTasks?.(); stopSettled?.();
      input.eventBus.unsubscribe(SUBSCRIBER);
      await service.dispose();
    },
  };
};
