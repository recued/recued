// This server runs with local fixtures in the public tree. Load Marketplace files
// in the tests that use them, through helpers/shipped-recipe.ts.
/** The server's real contexts over one SQLite file, with a Gmail account
 *  connected, for proving recipes that start on mail facts (D-315) end to end.
 *
 *  The same composition `d-315-mail-facts-live.test.ts` proves the substrate
 *  with, here for SHIPPED recipes: a recipe from `community/recipes` is stored
 *  under its publisher and switched on (a dish, D-319), so its own
 *  `mail_fact.*` trigger is compiled by the real reconciler and armed by the
 *  real dish automation. Only the network is scripted — `globalThis.fetch`,
 *  behind the production default fetcher, answers as Gmail:
 *
 *      Gmail (scripted) → real provider → real mail collection → fact writer
 *        → warehouse bus → the recipe's trigger → dispatcher → handleExecute
 *        → the real kernel (`core.work-entity.*`, `core.mail.*`) → the
 *        server's own work-entity store
 *
 *  So what a test reads back — a commitment, a task, a note — is what the
 *  owner's Work screens would show, written by the run the trigger made. */

import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createRuntimeConfigStore } from '@recued/config';
import { canonicalizeEmail, recipeAiAutomationWorks, recipeDeclaresAiAutomation, setVendorAliasRegistryResolver, type MailTemplateDefinition, type RecipeDefinition } from '@recued/contracts';
import type { NotificationMessage } from '@recued/notification';
import type { AutomationUnitRef } from '../../automation-failure-reporter.js';
import { simpleParser } from 'mailparser';
import { expect, vi } from 'vitest';

import { createBootTrace } from '../../cli/boot-trace.js';
import { composeEventTriggers } from '../../composition/bin/wire-event-triggers.js';
import { composePackInstallRpcDeps } from '../../composition/bin/wire-pack-install-rpc-deps.js';
import { composePreapproval } from '../../composition/bin/wire-preapproval.js';
import { createDishAutomation } from '../../dish-automation.js';
import { createDish, dishDefaults, mainDishFor, setDishAuto, setDishPriceSource, type DishHandlerDeps } from '../../dish-handler.js';
import { createContactStopListStore } from '../../storage/contact-stop-list-store.js';
import { makeMailFactRpcHandlers } from '../../mail-facts/mail-fact-rpc-handler.js';
import { wireRecipeMailTemplates } from '../../mail-facts/recipe-templates-wiring.js';
import { linkMailFactRuns, mailFactScreensRpcDeps, wireMailFactOwnerAsks } from '../../mail-facts/screens-wiring.js';
import { installRecipeBySlug, packInstallWrites, recipeInstallBySlugRow } from '../../pack-install-handler.js';
import { createOAuthAppConfigStore } from '../../oauth-app-config-store.js';
import { materializeMailBody } from '../../mail-body-read-handler.js';
import { createMailWorkService } from '../../mail-work-service.js';
import {
  aiAutomationNoticeInputs, aiAutomationNotifyFirstInputs, composeAiAutomation, type ComposedAiAutomation, aiAutomationPaidDocumentsInputs,
  aiAutomationOwnerSettingsInput, aiAutomationInvoiceRemindersInputs, aiAutomationTenantRequestsInputs, aiAutomationErrandsInputs,
  // D-410 slice 12d — a store's orders.
  aiAutomationStoreOrdersInputs, aiAutomationHiringInputs,
  // D-410 slice 12g — the comments on the owner's YouTube channel.
  aiAutomationCommentsInputs,
} from '../../serve/compose-ai-automation.js';
import { createChatCardAnswerer } from '../../chat-held-writes.js';
import { createHeldPlanEditor } from '../../chat-plan-edits.js';
import { composeAppContext } from '../../serve/compose-app-context.js';
import { composeCollectionContext } from '../../serve/compose-collection-context.js';
import { composeExecutionContext, createExecutionLateBoundRefs } from '../../serve/compose-execution-context.js';
import { composeStorageContext } from '../../serve/compose-storage-context.js';
import { createWorkEntityResolver } from '../../work-entity-resolver.js';
import { aiAutomationAskDeps } from '../../history-handler.js';
import { composeAskKindLine } from '../../ai-automation/ask-kind-line.js';
import { createTaskUpdates, type TaskUpdates } from '../../work-entity-task-updates.js';
import { folderFileStat } from '../../collections/file/folder-file-settle.js';
import type { MailCollection } from '../../collections/mail/mail-collection.js';
import { recipeDefinitionMakesOf, recipeMakesOf } from '../../ai-automation/record-starts.js';
import { askAlwaysAllowsRulesOf, previewShorthand } from '../../ai-automation/record-starts-preview.js';
import { createAiAutomationLeadCrmRunner } from '../../ai-automation/lead-crm.js';
import { createAiAutomationPrices } from '../../ai-automation/price-source.js';
import { serverPackOperations } from '../../pack-operation-source.js';
import { ownRecipeIdsOf, runOwnerCheckRecipe } from '../../owner-check-recipe.js';
import { buildPackOpResolution } from '../../pack-inventory.js';
import { handleExecute } from '../../execute-handler.js';
import { createTriggerPreapprovalGranter, createTriggerPreapprovalTargets } from '../../trigger-preapproval-rpc.js';
import { unlockServerVault } from './unlocked-vault.js';
import { createAutomationRehearsalHost } from '../../automation-rehearsal-host.js';
import { createAutoRunSettingsStore, createCircuitBreakerStore } from '../../auto-run-scheduler.js';
import { createScheduleStore } from '../../schedule-store.js';
import { createDishGroupStore } from '../../dish-group-store.js';
import { arrivalOpDepsOf, composeArrivalOffers } from '../../serve/compose-arrival-offers.js';
import { composeArrivalSuggestions } from '../../serve/compose-arrival-suggestions.js';
import { createAutomationRehearsalStore } from '../../storage/automation-rehearsal-store.js';
import { createPreapprovalCodec } from '../../storage/preapproval-codec.js';

export const OWNER = 'me@owner.example';
export const DAY = 86_400_000;

export interface GmailMessage {
  readonly id: string;
  /** Gmail's thread: its own id when unsaid. */
  readonly threadId?: string;
  readonly at: number;
  /** Gmail's labels for it; INBOX when unsaid. */
  readonly labels?: readonly string[];
  /** The raw RFC 822 message. */
  readonly raw: string;
}

/** The line Gmail writes on an email whose sender passed its check, for a raw message. Without it no "Always allow" counts
 *  in a run that the email starts (D-341 § 4.14). None for the owner's own address: what they send has no such line. */
export const senderPassed = (from: string): readonly string[] => {
  const domain = /@([^\s>]+)/u.exec(from)?.[1] ?? '';
  return from.includes(OWNER) ? [] : [`Authentication-Results: mx.google.com; dkim=pass header.i=@${domain}; dmarc=pass header.from=${domain}`];
};

/** D-410 slice 4a — a message Recued sent through the scripted Gmail: the thread it named, and the raw message. */
export interface GmailSent {
  readonly id: string;
  readonly threadId?: string;
  readonly raw: string;
}

/** D-410 slice 12b — Gmail's Sent copy of a message Recued sent, as Gmail keeps it. Recued leaves `From:` and
 *  `Message-ID:` to Gmail (`gmail-provider.ts`), which writes the account's address and an id of its own; the raw as
 *  sent, delivered back, is a copy from nobody, which the automation's listener passes over as no email of the owner's. */
export const gmailSentCopy = (out: GmailSent, at: number, from: string = OWNER): GmailMessage => {
  const end = out.raw.search(/\r?\n\r?\n/u);
  const head = end === -1 ? out.raw : out.raw.slice(0, end);
  const added = [
    ...(/^From:/imu.test(head) ? [] : [`From: ${from}`]),
    ...(/^Message-ID:/imu.test(head) ? [] : [`Message-ID: <${out.id}@mail.gmail.com>`]),
  ];
  return { id: out.id, threadId: out.threadId ?? out.id, at, labels: ['SENT'], raw: [...added, out.raw].join('\r\n') };
};

/** D-348 — the message with no Message-ID: once it has left the mailbox, nothing knows it again (the stamp an email
 *  read here keeps is its Message-ID's), so back, it is news, and what it starts must find what it did itself. */
export const withoutMessageId = (message: GmailMessage): GmailMessage => ({
  ...message,
  raw: message.raw.replace(/^Message-ID:[^\r\n]*\r?\n/imu, ''),
});

/** The mailbox's current messages, served as the Gmail REST API would. A send is kept in `sent`, answered as Gmail
 *  answers it; it reaches the mailbox only when a test delivers it there, as Gmail's Sent copy (`gmailSentCopy`). */
export const scriptGmail = (mailbox: GmailMessage[], sent: GmailSent[] = []): void => {
  const json = (body: unknown): Response =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace('/gmail/v1/users/me', '');
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (path === '/messages/send' && method === 'POST') {
      const body = JSON.parse(init?.body !== undefined ? String(init.body) : await (input as Request).text()) as {
        raw: string; threadId?: string;
      };
      const id = `sent-${sent.length + 1}`;
      sent.push({ id, ...(body.threadId !== undefined ? { threadId: body.threadId } : {}), raw: Buffer.from(body.raw, 'base64url').toString('utf8') });
      return json({ id, threadId: body.threadId ?? id, labelIds: ['SENT'] });
    }
    // A message with files goes up to the upload address instead, `multipart`: its metadata (`threadId`) as JSON, then
    // the message itself as `message/rfc822` (`gmail-provider.ts`). It is kept as the metadata address's send is.
    if (path === '/upload/messages/send' && method === 'POST') {
      const body = init?.body !== undefined ? String(init.body) : await (input as Request).text();
      const delimiter = body.slice(0, body.indexOf('\r\n'));
      const parts = body.split(delimiter).slice(1, -1).map((part) => {
        const at = part.indexOf('\r\n\r\n');
        return { head: part.slice(0, at), content: part.slice(at + 4).replace(/\r\n$/u, '') };
      });
      const metadata = JSON.parse(parts.find((part) => part.head.includes('application/json'))?.content ?? '{}') as { threadId?: string };
      const raw = parts.find((part) => part.head.includes('message/rfc822'))?.content;
      if (raw === undefined) return new Response('no message part', { status: 400 });
      const id = `sent-${sent.length + 1}`;
      sent.push({ id, ...(metadata.threadId !== undefined ? { threadId: metadata.threadId } : {}), raw });
      return json({ id, threadId: metadata.threadId ?? id, labelIds: ['SENT'] });
    }
    if (path === '/profile') return json({ emailAddress: OWNER, historyId: '100' });
    if (path === '/history') return json({ historyId: '100' });
    if (path === '/messages') {
      return json({ messages: mailbox.map((m) => ({ id: m.id, threadId: m.threadId ?? m.id })), resultSizeEstimate: mailbox.length });
    }
    const one = /^\/messages\/([^/]+)$/.exec(path);
    const message = one ? mailbox.find((m) => m.id === decodeURIComponent(one[1]!)) : undefined;
    if (message !== undefined && url.searchParams.get('format') === 'raw') {
      return json({
        id: message.id,
        threadId: message.threadId ?? message.id,
        labelIds: message.labels ?? ['INBOX'],
        raw: Buffer.from(message.raw).toString('base64url'),
        internalDate: String(message.at),
      });
    }
    // A message with attachments is read twice: raw, then `format=full` for
    // its parts. The parts are the raw message's own, as Gmail lists them —
    // a part with no filename keeps none (an invite's inline calendar).
    if (message !== undefined && url.searchParams.get('format') === 'full') {
      const parsed = await simpleParser(Buffer.from(message.raw));
      return json({
        id: message.id,
        threadId: message.threadId ?? message.id,
        labelIds: message.labels ?? ['INBOX'],
        payload: {
          partId: '',
          mimeType: 'multipart/mixed',
          parts: parsed.attachments.map((a, i) => ({
            partId: String(i),
            mimeType: a.contentType,
            filename: a.filename ?? '',
            body: { data: Buffer.from(a.content).toString('base64url'), size: a.size },
          })),
        },
      });
    }
    return new Response(JSON.stringify({ error: `unscripted ${url.href}` }), { status: 404 });
  });
};

/** The mail collection's record id for a Gmail message id. */
export const mailRecordId = (sourceId: string): string =>
  `mail:${createHash('sha256').update(sourceId).digest('hex').slice(0, 32)}`;

/** The server, composed, with the given recipes stored under `publisher` and
 *  switched on — each a dish, its triggers made for it (D-319). */
export const bootMailFactsServer = async (
  recipes: readonly RecipeDefinition[],
  opts: {
    readonly publisher?: string;
    readonly templates?: readonly MailTemplateDefinition[];
    /** A setting per recipe for the dish switching it on makes. */
    readonly settings?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    /** Recipes installed as an owner installs one — by slug, from the
     *  marketplace (scripted) — so the starter template a recipe brings is
     *  created (§5.2); each is then switched on with the settings the install
     *  chose. Installed before `recipes` are switched on. */
    readonly installed?: readonly RecipeDefinition[];
    /** D-410 slice 3 — the AI automation on a dish: the settings each recipe's dish holds (the recipe declares the
     *  protocol). Given, the server's AI automation is composed as the listeners compose it (`composeAiAutomation`),
     *  over D-408's thread Chats, and the dispatcher checks its threads' claims. */
    readonly aiAutomation?: Readonly<Record<string, unknown>>;
    /** D-410 slice 4a — the owner's Gmail grant includes sending (`gmail.send`). */
    readonly sendCapable?: boolean;
    /** D-348 §8 slice 2 — path 1's offers, composed as compose-listeners composes them, over a rehearsal store. */
    readonly arrivalOffers?: boolean;
    /** D-348 §8.8 slices 4c, 4d — path 2's suggestions, composed as compose-listeners composes them, made an
     *  automation over the same rehearsal store. */
    readonly arrivalSuggestions?: boolean;
    /** D-410 slice 12b — the records the invoice reminders read Invoice Book's invoices from: the server's own unless
     *  given, as when a drive issues its invoices through Invoice Book's own recipes in a records harness of its own. */
    readonly invoiceRecords?: Parameters<typeof aiAutomationInvoiceRemindersInputs>[0]['records'];
    /** D-410 slice 12e, its second part — the records tenants' requests read Rental Book from: the server's own unless
     *  given, as when a drive keeps its tenants through Rental Book's own recipes in a records harness of its own. */
    readonly tenantRecords?: Parameters<typeof aiAutomationTenantRequestsInputs>[0]['records'];
  } = {},
) => {
  const publisher = opts.publisher ?? 'recued-core';
  const tmp = mkdtempSync(join(tmpdir(), 'mail-facts-live-'));
  const dbPath = join(tmp, 'server.db');
  const runtimeConfig = createRuntimeConfigStore({});
  // As the server's runtime passes it (`start-post-storage-app-collection-execution-runtime.ts`): the vault key, for
  // the stores that seal with it (D-408's followed work and the pre-approvals among them).
  let keysRef: { keyProvider(purpose: 'vault'): () => Uint8Array | null } | undefined;
  const storage = await composeStorageContext({
    dbPath,
    bootTrace: createBootTrace({ entrypoint: 'serve-entry', profile: 'serve', command: 'serve', env: {} }),
    runtimeConfig,
    vaultQuotas: { perPublisherBytes: 1_000_000, totalBytes: 5_000_000 },
    getVaultKey: () => keysRef?.keyProvider('vault')() ?? null,
  });
  const lateBound = createExecutionLateBoundRefs();
  const app = composeAppContext({
    db: storage.db,
    dbPath,
    envLlmConfig: storage.envLlmConfig,
    gateRegistry: storage.gateRegistry,
    auditLog: storage.auditLog,
    eventBus: storage.eventBus,
    serverInstanceId: storage.serverInstanceId,
    recipeStore: storage.recipeStore,
    pairedInstances: storage.pairedInstances,
    workEntityStore: storage.workEntityStoreRef,
    chatLateBound: lateBound,
  });
  // D-212 — the server's secrets and the CAS need an unlocked vault.
  await unlockServerVault(app.keys!);
  keysRef = app.keys as typeof keysRef;
  const collection = composeCollectionContext({
    db: storage.db,
    dbPath,
    runtimeConfig,
    manifests: storage.manifests,
    baseVault: storage.baseVault,
    auditLog: storage.auditLog,
    cacheBlobs: app.cacheBlobs,
    warehouseBus: app.warehouseBus,
    contactStore: app.contactStoreRef,
    mailFactStore: storage.mailFactStoreRef,
    ...(app.mailFactsRef ? { mailFactsRef: app.mailFactsRef } : {}),
    gateRegistry: storage.gateRegistry,
    accountStore: storage.accountStore,
    eventBus: storage.eventBus,
    keys: app.keys,
    connectionStore: app.connectionStoreRef,
    workEntityStore: storage.workEntityStoreRef,
    enrichmentCascade: app.enrichmentCascadeRef,
    // As production composes it (`start-post-storage-app-collection-execution-
    // runtime.ts`): without it an email's attachments are not stored at all —
    // the mail collection logs "inbound attachment deps not wired" and moves on.
    annotationDeps: app.annotationDeps,
    ...(app.privateAiCall ? { privateAiCall: app.privateAiCall } : {}),
    // As production passes it: the owner's turns, which D-348's housekeeping scan reads (`arrivalMeasure`).
    ...(app.chatStoreRef ? { chatStore: app.chatStoreRef } : {}),
  });
  // As production publishes it (`start-post-storage-app-collection-execution-runtime.ts`): without it a held
  // write's settlement never reaches the chat, so its card, its reply and an automation's log never hear the answer.
  lateBound.publishRunSettledSink(app.chatRunSettledSink);
  const execution = await composeExecutionContext({
    storage,
    app,
    collection,
    baseVault: storage.baseVault,
    lateBound,
    env: {},
  });
  const facts = storage.mailFactStoreRef!;
  // D-329 / D-336 slice E — a held write's card answers its ask, and the owner may change what it allows, as
  // compose-listeners wires them: its answerer is the server's own (`createChatCardAnswerer`).
  if (app.chatDeps && execution.notificationBlock) {
    app.chatDeps.answerHeldPlanAsk = createChatCardAnswerer(execution.notificationBlock, {
      ...(execution.executeDeps.checkpointStore !== undefined ? { checkpointStore: execution.executeDeps.checkpointStore } : {}),
      ...(execution.executeDeps.gatedActionStore !== undefined ? { gatedActionStore: execution.executeDeps.gatedActionStore } : {}),
    }, () => automation?.service, app.onChatRunSettled);
    if (execution.executeDeps.checkpointStore !== undefined && app.chatDeps.planApprovalStore !== undefined) {
      app.chatDeps.editHeldPlan = createHeldPlanEditor({
        checkpointStore: execution.executeDeps.checkpointStore, plans: app.chatDeps.planApprovalStore,
      });
    }
  }
  // The screens' rpc, wired as the server wires it (compose-listeners).
  const screens = makeMailFactRpcHandlers(mailFactScreensRpcDeps({
    store: facts,
    mail: {
      registry: collection.collectionRegistry,
      instances: collection.mailStack!.instances,
      blobs: app.cacheBlobs!,
    },
    auditLog: storage.auditLog!,
    recipeStore: storage.recipeStore,
    eventBus: storage.eventBus,
    ...(collection.mailFactWriter ? { writer: collection.mailFactWriter } : {}),
    aiSettled: collection.mailFactAiSettled,
    ...(app.privateAiCall ? { privateAiCall: app.privateAiCall } : {}),
  }))!.handlers;
  // D-444 §10.2 — and the questions about emails with no clear answer.
  const ownerAsks = wireMailFactOwnerAsks({
    store: facts,
    writer: collection.mailFactWriter!,
    notifier: execution.notificationBlock!,
    mail: { registry: collection.collectionRegistry, blobs: app.cacheBlobs! },
    eventBus: storage.eventBus,
  });
  const client = { instance_id: 'webclient', client_kind: 'webclient' } as never;

  // The owner connected a Gmail account (the app's credentials, the grant).
  createOAuthAppConfigStore(storage.db!, { getEncryptionKey: app.keys!.keyProvider('server-data') })
    .setIssuer('google', 'client-id', 'client-secret');
  await storage.accountStore!.set('gmail.work.access_token', 'at');
  await storage.accountStore!.set('gmail.work.refresh_token', 'rt');
  await storage.accountStore!.set('gmail.work.expires_at', String(Date.now() + 3_600_000));
  if (opts.sendCapable === true) {
    await storage.accountStore!.set('gmail.work.granted_scopes',
      'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send');
  }
  collection.mailStack!.instances.upsert({
    platform: 'mail',
    slug: 'work',
    adapter_type: 'gmail',
    config: { account_email: OWNER },
    caps: {},
    auth_state: 'healthy',
    last_synced_at: null,
  } as never);

  for (const definition of opts.templates ?? []) {
    await screens['mail_fact.template.create']({ definition }, client);
  }

  // Installed: nothing of a recipe runs until the owner switches it on (D-319).
  for (const recipe of recipes) storage.recipeStore.save(recipe, publisher, 'inline');
  let automation: ComposedAiAutomation | undefined;
  // D-410 part 5b — the dated updates on the owner's tasks, as compose-listeners makes them.
  let taskUpdates: TaskUpdates | undefined;
  /** D-268 — each notice a failed fire sent the owner (the first of an episode, and a disarm), as the server
   *  hands it to the owner's notifications. */
  const automationNotices: { readonly notice: NotificationMessage; readonly unit: AutomationUnitRef }[] = [];
  const triggers = composeEventTriggers({
    db: storage.db,
    warehouseBus: app.warehouseBus,
    onAutomationFailure: (notice, unit) => { automationNotices.push({ notice, unit }); },
    ...(opts.aiAutomation !== undefined
      ? { aiAutomationThreadWorker: (trigger_id: string, ref: { slug: string; record_id: string }, rules: () => readonly string[]) =>
        automation?.service.dispatchWorks(trigger_id, ref, rules) ?? true }
      : {}),
    executeDeps: execution.executeDeps,
    auditLog: storage.auditLog,
    eventBus: storage.eventBus,
    localManifestStore: undefined,
    onFired: linkMailFactRuns(facts),
    folderFiles: { stat: folderFileStat(storage.fileStack) },
    mailFactTypes: () => facts.listCustomTypes(),
  })!;
  const dishDeps: DishHandlerDeps = {
    store: execution.executeDeps.dishStore!,
    ...(execution.executeDeps.dishContextStore ? { contextStore: execution.executeDeps.dishContextStore } : {}),
    publisherOf: (recipe_id) => execution.executeDeps.recipeStore.getStored(recipe_id)?.publisher_id ?? null,
  };
  dishDeps.automation = createDishAutomation({
    triggers: { store: triggers.store, reconcile: triggers.reconcile, rebuild: () => triggers.dispatcher.rebuild() },
    ...(storage.eventBus ? { eventBus: storage.eventBus } : {}),
  });
  triggers.triggersDeps.mainDish = (input) => mainDishFor(dishDeps, input);
  // D-410 slice 4b (9d) — the pre-approvals as the Contracts page lists them, over this server's stores, as
  // compose-listeners makes its granter (the owner's rules among the targets).
  const triggerPreapprovals = createTriggerPreapprovalGranter({
    store: storage.triggerPreapprovalStore, recipeStore: execution.executeDeps.recipeStore,
    manifestOf: (slug) => execution.executorConfig.manifests.get(slug),
    targets: createTriggerPreapprovalTargets({ triggers: triggers.store }),
  });
  // ...and handed to the runs, as compose-listeners hands its granter: an ask answered "Always allow for this
  // trigger" grants through it. (Without it, that answer was only a plain approve here, as on no real server.)
  execution.executeDeps.triggerPreapprovalGranter = triggerPreapprovals;
  // The reviewed pre-approvals, as compose-listeners composes them: on every server, each event a trigger takes goes
  // through their driver first. Without it here, an order whose shop gave no quantity passed every test of this server
  // while the released one refused its event and started nothing (2026-12-24).
  const preapproval = composePreapproval({
    ownerId: storage.serverInstanceId, storage: storage.preapprovalStorage,
    sources: { db: storage.db, recipes: storage.recipeStore, dishes: execution.executeDeps.dishStore!, groups: createDishGroupStore(storage.db),
      schedules: createScheduleStore(storage.db), autoRun: createAutoRunSettingsStore(storage.db), triggers: triggers.store },
    circuits: createCircuitBreakerStore(storage.db), execution: execution.executeDeps,
    profiles: { connectionStore: app.connectionStoreRef!, getManifest: (slug) => execution.executorConfig.manifests.get(slug),
      contractGrantStore: app.contractGrantStoreRef, connectionCatalogBindingStore: app.connectionCatalogBindingStoreRef },
    clientTokens: app.clientTokensRef!, definitions: execution.contractDefinitionStore!, inboundTokens: app.chatInboundTokenStoreRef,
    notifications: execution.notificationBlock!, keys: app.keys, serverTimeZone: () => 'UTC',
    settleRecoveredTrigger: triggers.settleRecovered,
    ...(triggers.dealPauses ? { isDealPaused: triggers.dealPauses.blocks } : {}),
    mail: { registry: collection.collectionRegistry, instances: collection.mailStack!.instances, blobs: app.cacheBlobs! },
    reviewLink: () => null,
  });
  triggers.triggersDeps.preapprovalStatus = preapproval.triggerStatus;
  await storage.preapprovalStorage.recover();
  // D-348 §8 slice 2 — path 1's offers, through the composition the listeners call (`composeArrivalOffers`). The
  // rehearsal store is made as compose-listeners makes its own; this server composes no schedules or timers, so the
  // host reads stores of its own over the same realm, as the rehearsal fixture does.
  const rehearsal = opts.arrivalOffers === true || opts.arrivalSuggestions === true
    ? createAutomationRehearsalStore(storage.db!,
        createPreapprovalCodec(app.keys!.keyProvider('vault'), 'Unlock Recued before rehearsing automation.'),
        createAutomationRehearsalHost({
          db: storage.db!, recipes: execution.executeDeps.recipeStore, dishes: execution.executeDeps.dishStore!,
          schedules: { store: createScheduleStore(storage.db!), instanceId: 'mail-facts-live', serverTimeZone: () => 'UTC',
            missingPackDepsForRecipe: () => [] },
          triggers: triggers.triggersDeps,
          timers: { recipeStore: execution.executeDeps.recipeStore, settingsStore: createAutoRunSettingsStore(storage.db!),
            circuitStore: createCircuitBreakerStore(storage.db!), getHandle: () => undefined,
            dishStore: execution.executeDeps.dishStore! },
        }))
    : undefined;
  const arrivalOffers = rehearsal !== undefined && collection.arrivalOfferSources !== undefined
    ? composeArrivalOffers({
        sources: collection.arrivalOfferSources,
        recipes: execution.executeDeps.recipeStore,
        manifestOf: (slug) => execution.executorConfig.manifests.get(slug),
        ...(execution.executeDeps.contractScan ? { contractScan: execution.executeDeps.contractScan } : {}),
        arming: { dishes: dishDeps, dishStore: execution.executeDeps.dishStore!, triggers: triggers.triggersDeps, rehearsal },
        timeZone: () => 'UTC',
      })
    : undefined;
  // D-348 §8.8 slice 4c — path 2's suggestions, through the composition the listeners call.
  const arrivalSuggestions = opts.arrivalSuggestions === true && collection.arrivalOfferSources !== undefined
    && execution.notificationBlock !== undefined && execution.executeDeps.checkpointStore !== undefined
    ? composeArrivalSuggestions({
        sources: collection.arrivalOfferSources,
        audit: storage.auditLog!,
        recipes: execution.executeDeps.recipeStore,
        writes: arrivalOpDepsOf((slug) => execution.executorConfig.manifests.get(slug), execution.executeDeps.contractScan),
        executeDeps: execution.executeDeps,
        checkpoints: execution.executeDeps.checkpointStore,
        notificationBlock: execution.notificationBlock,
        vaultKey: app.keys!.keyProvider('vault'),
        ...(app.chatStoreRef ? { chat: app.chatStoreRef } : {}),
        bus: app.warehouseBus,
        ...(rehearsal !== undefined ? { arming: { dishes: dishDeps, dishStore: execution.executeDeps.dishStore!,
          triggers: triggers.triggersDeps, rehearsal, recipeSave: { store: storage.recipeStore } } } : {}),
        timeZone: () => 'UTC',
      })
    : undefined;
  if (opts.aiAutomation !== undefined) {
    dishDeps.recipeAiAutomation = (recipe_id) => recipeDeclaresAiAutomation(execution.executeDeps.recipeStore.get(recipe_id));
    dishDeps.recipeDiscordMessages = (recipe_id) => recipeAiAutomationWorks(execution.executeDeps.recipeStore.get(recipe_id)) === 'discord';
    const mailWork = createMailWorkService({
      store: storage.mailWorkStore!,
      registry: collection.collectionRegistry,
      mailboxAddress: (slug) => {
        const address = (collection.collectionRegistry.get('mail', slug) as { accountEmail?: unknown } | undefined)?.accountEmail;
        return typeof address === 'string' ? address : null;
      },
      mailboxIncarnation: (slug) => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null,
      body: (record) => materializeMailBody(record, app.cacheBlobs!),
    });
    // D-410 part 5b — as compose-listeners makes them: the mail and the enrollment the composed mail reads.
    taskUpdates = storage.workEntityStoreRef !== undefined && collection.workEntityDispatchers !== undefined
      ? createTaskUpdates({
          db: storage.db!, work: storage.workEntityStoreRef,
          getIncarnation: (slug) => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null,
          getMail: (slug, id) => (collection.collectionRegistry.get('mail', slug) as MailCollection | undefined)?.get(id) ?? null,
        })
      : undefined;
    const updates = taskUpdates;
    automation = composeAiAutomation({
      db: storage.db!, app, registry: collection.collectionRegistry,
      ...(collection.mailCheckerPins ? { checkerPins: collection.mailCheckerPins } : {}),
      dishes: execution.executeDeps.dishStore!, recipes: execution.executeDeps.recipeStore, triggers: triggers.store,
      // D-410 slice 12a — as compose-listeners passes them: the reply watches the owner gives it to follow up, and the stop list.
      ...(storage.mailFollowUpStore ? { mailFollowUps: storage.mailFollowUpStore } : {}),
      ...((list) => ({ stopListed: (email: string) => list.entryOf(email),
        stopListAdd: (email: string, by: Parameters<typeof list.addByAutomation>[1]) => {
          const address = canonicalizeEmail(email);
          if (address) list.addByAutomation(address, by, Date.now());
        } }))(
        createContactStopListStore(storage.db!)),
      // As compose-listeners passes them: an automation's What it does reads the installed catalogs and where asks go.
      manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
      // D-410 slice 10 — and what the gate kept of each automation's calls, for its digest, and how many of the owner's
      // own settings stand apart from Recued's proposals.
      automationGate: storage.automationGateLedgerStore,
      ...aiAutomationOwnerSettingsInput(app.contractStoreRef, (slug) => execution.executorConfig.manifests.get(slug)),
      ...(execution.notificationBlock !== undefined ? { askSettings: execution.notificationBlock } : {}),
      // ...and (ruling 17) the owner's recipes its records can start: what a recipe's steps make, the Contracts page's
      // list, the ledger's starts, as compose-listeners reads them.
      recordStarts: {
        makes: recipeMakesOf({
          recipes: execution.executeDeps.recipeStore,
          manifestOf: (slug) => execution.executorConfig.manifests.get(slug),
        }),
        preapprovals: () => triggerPreapprovals.list('ai_automation.what_it_does'),
        ledger: storage.runRecordLedgerStore,
      },
      // ...and (part 4c's second step) what a change's preview reads, as compose-listeners hands it.
      recordStartsPreview: {
        stored: () => execution.executeDeps.recipeStore.listStored(),
        vendorEntities: triggers.getVendorEntities,
        groupOverlay: (group_id) => execution.executeDeps.dishGroupStore?.get(group_id)?.config_overlay,
        recipeAiAutomation: (recipe_id) => recipeDeclaresAiAutomation(execution.executeDeps.recipeStore.get(recipe_id)),
        shorthand: previewShorthand(triggers.triggersDeps.mailFactTypes !== undefined
          ? { mailFactTypes: triggers.triggersDeps.mailFactTypes } : {}),
        // Slice 2b — the rules an ask's "Always allow for this trigger" names, as compose-listeners reads them. (This
        // server composes no rehearsal store: an activation's preview says it cannot be read here.)
        ...(execution.notificationBlock !== undefined && execution.executeDeps.checkpointStore !== undefined ? {
          askAlwaysAllowsRules: askAlwaysAllowsRulesOf({
            getAsk: (ask_id) => execution.notificationBlock!.getAsk(ask_id),
            getCheckpoint: (checkpoint_id) => execution.executeDeps.checkpointStore!.get(checkpoint_id),
          }),
        } : {}),
        // Slice 2c — what a recipe written would make, read as What it does reads one installed. (No release store
        // here either: a release's activation previews as one this server cannot read.)
        recipeMakes: recipeDefinitionMakesOf({ manifestOf: (slug) => execution.executorConfig.manifests.get(slug) }),
        // Slice 2d — the recipe Discover's install would save, read as the install reads it, from the deps the rpc
        // context composes, unmarked (the marketplace is whatever `fetch` answers: a test scripts it).
        recipeInstallBySlug: (slug) => recipeInstallBySlugRow(
          composePackInstallRpcDeps({ recipeStore: storage.recipeStore }).packInstallDeps!, slug, { install: false }),
        // ...and a pack's install, by its own walk run as a plan, from the same deps: nothing written, nothing counted.
        packInstalled: (method, raw) => packInstallWrites(
          composePackInstallRpcDeps({ recipeStore: storage.recipeStore }).packInstallDeps!, method, raw),
      },
      // D-410 part 5d — paid documents, through the server's own wiring (`aiAutomationPaidDocumentsInputs`).
      ...aiAutomationPaidDocumentsInputs({
        orders: app.sellerOrderStoreRef, offers: app.sellerStoreRef, responses: storage.formResponseStoreRef,
        block: execution.notificationBlock, executeDeps: () => execution.executeDeps,
        manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
        collections: collection.collectionRegistry,
      }),
      // D-410 slice 12f — hiring tracker membership.
      ...aiAutomationHiringInputs({
        executeDeps: () => execution.executeDeps,
        manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
      }),
      // D-410 slice 12d — a store's orders, through the server's own wiring (`aiAutomationStoreOrdersInputs`).
      ...aiAutomationStoreOrdersInputs({
        executeDeps: () => execution.executeDeps,
        manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
      }),
      // D-410 slice 12g — the comments on the owner's YouTube channel, through the server's own wiring
      // (`aiAutomationCommentsInputs`).
      ...aiAutomationCommentsInputs({
        executeDeps: () => execution.executeDeps,
        manifestOf: (slug) => execution.executorConfig.manifests.get(slug) ?? undefined,
      }),
      // D-410 slice 12b — getting paid, through the server's own wiring (`aiAutomationInvoiceRemindersInputs`).
      ...aiAutomationInvoiceRemindersInputs({
        records: opts.invoiceRecords ?? storage.recordsStore, eventBus: storage.eventBus, block: execution.notificationBlock,
        executeDeps: () => execution.executeDeps,
      }),
      // D-410 slice 12e, its second part — tenants' requests, through the server's own wiring
      // (`aiAutomationTenantRequestsInputs`): Rental Book's tenants and tenancies.
      ...aiAutomationTenantRequestsInputs({
        records: opts.tenantRecords ?? storage.recordsStore, eventBus: storage.eventBus, block: execution.notificationBlock,
        executeDeps: () => execution.executeDeps,
      }),
      // D-410 slice 12c — errands, through the server's own wiring (`aiAutomationErrandsInputs`): the owner's bills and
      // renewals from the work-entity store, Keep it and Paid closed as the owner's own close closes one.
      ...aiAutomationErrandsInputs({
        work: storage.workEntityStoreRef, dispatchers: collection.workEntityDispatchers, facts: storage.mailFactStoreRef,
        block: execution.notificationBlock,
      }),
      // D-410 slice 4b — the notices, through the server's own wiring: kept first, their place linked.
      ...aiAutomationNoticeInputs({
        block: execution.notificationBlock, auditLog: storage.auditLog, publicAddress: storage.publicAddress,
      }),
      threadChat: (request) => mailWork.threadChat(request),
      // D-410 part 5b — as compose-listeners passes them: a lead's ask in the owner's asks, and what its answer makes.
      ...(execution.notificationBlock !== undefined && collection.workEntityDispatchers !== undefined
        && storage.workEntityStoreRef !== undefined
        ? {
            leads: {
              block: execution.notificationBlock,
              createTask: (input) => collection.workEntityDispatchers!.taskCreate(input),
              readTask: (id) => storage.workEntityStoreRef!.readTask(id),
              ...(updates !== undefined ? { addTaskUpdate: (input) => updates.add(input) } : {}),
              // Part 5b, step 2 — a lead in the owner's CRM, as compose-listeners makes it.
              ...(storage.auditLog !== undefined ? {
                crm: createAiAutomationLeadCrmRunner({
                  execute: (request, internal) => handleExecute(execution.executeDeps, request, internal),
                  anchor: (run_id) => storage.auditLog!.get(run_id),
                }),
              } : {}),
            },
          }
        : {}),
      // As compose-listeners passes them: a case's asks are withdrawn through the real held writes.
      ...(execution.notificationBlock !== undefined && execution.executeDeps.checkpointStore !== undefined
        && execution.executeDeps.gatedActionStore !== undefined
        ? {
            heldWrites: {
              block: execution.notificationBlock,
              checkpointStore: execution.executeDeps.checkpointStore,
              gatedActionStore: execution.executeDeps.gatedActionStore,
            },
          }
        : {}),
      // D-410 slice 10, part 2 — Notify first's items, through the server's own wiring (`aiAutomationNotifyFirstInputs`).
      ...aiAutomationNotifyFirstInputs({
        block: execution.notificationBlock, checkpointStore: execution.executeDeps.checkpointStore,
        gatedActionStore: execution.executeDeps.gatedActionStore, resumer: execution.preflightResumer,
        goUnstopped: execution.goUnstopped, quietHoursStore: storage.quietHoursStore,
        serverTimeZoneStore: storage.serverTimeZoneStore,
        dayMessage: collection.scheduledSituations,
      }),
      // As compose-listeners passes them: a case's changes and its kept drafts are told on the server's bus.
      ...(storage.eventBus ? { bus: storage.eventBus } : {}),
      mailboxIncarnation: (slug) => collection.mailStack?.instances?.getIncarnation?.('mail', slug) ?? null,
      signature: { server_kind: 'recued', version: '0.0.0', instance_id: storage.serverInstanceId },
      // D-410 part 5e — as compose-listeners passes them: a sales price's recipe, proven as a check's recipe is and run
      // as the owner's own; and the dish's one write for it.
      prices: {
        prices: createAiAutomationPrices({
          recipeCheck: {
            recipeOf: (recipe_id) => execution.executeDeps.recipeStore.get(recipe_id),
            ownRecipeIds: () => ownRecipeIdsOf(execution.executeDeps.recipeStore),
            packOperations: serverPackOperations(execution.executeDeps),
            opDeps: () => ({
              manifestOf: (slug: string) => execution.executorConfig.manifests.get(slug),
              ...(execution.executeDeps.contractScan
                ? { packs: buildPackOpResolution(() => execution.executeDeps.contractScan!('installed_pack', []),
                  (slug) => execution.executorConfig.manifests.get(slug) ?? null) }
                : {}),
            }),
          },
          runRecipe: (run) => runOwnerCheckRecipe(execution.executeDeps, run),
        }),
        keepPriceSource: (dish_id, source) => setDishPriceSource(dishDeps, dish_id, source) !== null,
      },
      // D-410 slice 10, part 4 — as compose-listeners passes it: the dish's one write for its Auto.
      keepAuto: (dish_id, auto) => setDishAuto(dishDeps, dish_id, auto) !== null,
      log: () => {},
    });
    dishDeps.forgetAiAutomation = (dish_id) => automation?.service.forgetDish(dish_id);
    // ...and as it binds it: a save that switched an automation back to today's rules turned its Auto off.
    dishDeps.aiAutomationAutoEnded = (dish_id) => automation?.service.autoEnded(dish_id);
    // As compose-listeners publishes them for the chat's work tools: a case's turn may ask for a task (D-410 slice 4a).
    if (storage.workEntityStoreRef !== undefined && collection.workEntityDispatchers !== undefined) {
      app.workEntityCrudDepsRef.current = {
        store: storage.workEntityStoreRef,
        resolver: createWorkEntityResolver(storage.workEntityStoreRef, {}),
        dispatchers: collection.workEntityDispatchers,
        // D-410 slice 4b — and the ledger a task the turn makes goes into, as compose-listeners passes it.
        runRecordLedger: storage.runRecordLedgerStore,
      };
    }
    // D-410 §15.5 (2026-12-17) — as compose-listeners publishes it: the line a messenger's ask carries, how many more of
    // its kind wait in Approvals, by the same function.
    execution.publishAskMessengerLine?.(composeAskKindLine({
      block: execution.notificationBlock,
      askDeps: execution.executeDeps.checkpointStore !== undefined ? aiAutomationAskDeps({
        getCheckpoint: (id: string) => execution.executeDeps.checkpointStore!.get(id),
        service: () => automation?.service,
        dishOf: (dish_id: string) => dishDeps.store.get(dish_id),
        recipeNameOf: (recipe_id: string) => execution.executeDeps.recipeStore.get(recipe_id)?.metadata.name,
        chatTitleOf: (chat_session_id: string) => app.chatDeps?.store.getSession(chat_session_id)?.title,
      }) : undefined,
      heldCallOf: (hold_run_id) => automation?.service.heldCallOf(hold_run_id),
    }));
  }
  const rows = new Map<string, string>();
  if (opts.installed !== undefined && opts.installed.length > 0) {
    // As compose-listeners wires the templates recipes bring, and as the rpc
    // context hands them to the install.
    const templates = wireRecipeMailTemplates({
      store: facts,
      recipeStore: execution.executeDeps.recipeStore,
      dishDeps,
      triggers: { reconcile: triggers.reconcile, triggersDeps: triggers.triggersDeps },
      eventBus: storage.eventBus,
    });
    const installDeps = composePackInstallRpcDeps({
      recipeStore: storage.recipeStore,
      getRecipeMailTemplates: () => templates,
    }).packInstallDeps!;
    // The marketplace, serving each recipe as the apex serves it.
    vi.stubGlobal('fetch', async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const recipe = opts.installed!.find((r) => url.endsWith(`/recipes/${r.recipe_id}.json`));
      if (recipe === undefined) return new Response(JSON.stringify({ error: `unscripted ${url}` }), { status: 404 });
      return new Response(JSON.stringify({
        data: { recipe_id: recipe.recipe_id, publisher_id: publisher, version: recipe.version, recipe_hash: 'sha256:x', recipe },
        meta: {},
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    for (const recipe of opts.installed) {
      const { result } = await installRecipeBySlug(installDeps, { slug: recipe.recipe_id });
      expect(result.ok).toBe(true);
      const defaults = dishDefaults(dishDeps, { recipe_id: recipe.recipe_id }).config_overlay;
      const { dish } = createDish(dishDeps, {
        recipe_id: recipe.recipe_id,
        config_overlay: { ...defaults, ...(opts.settings?.[recipe.recipe_id] ?? {}) },
      });
      const row = triggers.store.list().find((t) => t.recipe_id === recipe.recipe_id && t.dish_id === dish.dish_id);
      if (row !== undefined) rows.set(recipe.recipe_id, row.trigger_id);
    }
    vi.unstubAllGlobals();
  }
  for (const recipe of recipes) {
    expect(triggers.store.list().some((t) => t.recipe_id === recipe.recipe_id)).toBe(false);
    const settings = opts.settings?.[recipe.recipe_id];
    const aiAutomation = opts.aiAutomation?.[recipe.recipe_id];
    const { dish } = createDish(dishDeps, {
      recipe_id: recipe.recipe_id,
      publisher_id: publisher,
      ...(settings !== undefined ? { config_overlay: { ...settings } } : {}),
      ...(aiAutomation !== undefined ? { ai_automation: aiAutomation } : {}),
    });
    const row = triggers.store.list().find((t) => t.recipe_id === recipe.recipe_id);
    expect(row).toMatchObject({ enabled: true, dish_id: dish.dish_id });
    rows.set(recipe.recipe_id, row!.trigger_id);
  }
  // As compose-listeners does once the dispatcher is there: the fact events
  // held until then go out.
  await collection.mailFactEvents.open(() => triggers.dispatcher.room());

  const mailStack = collection.mailStack!;
  /** The first sync, which reads the mailbox as it is — past mail, which
   *  starts nothing. */
  const firstSync = async (mailbox: GmailMessage[], sent?: GmailSent[]): Promise<void> => {
    scriptGmail(mailbox, sent);
    await mailStack.startAll();
    await triggers.dispatcher.drained();
  };
  /** New mail, read as news: what it changes starts the recipes on it. */
  const receive = async (mailbox: GmailMessage[], ...messages: GmailMessage[]): Promise<void> => {
    await mailStack.pauseSync();
    mailbox.push(...messages);
    await mailStack.resumeSync();
    await triggers.dispatcher.drained();
  };
  const fired = async () =>
    (await storage.auditLog!.listActivities()).filter((a) => a.action === 'trigger_fired');
  /** The runs of `recipe_id` its triggers started that hold for the owner. A
   *  run a trigger starts is unattended, so a write in it asks first
   *  (`op-risk-admission.ts`: a `system` dispatch takes the `read` ceiling). */
  const heldRuns = async (recipe_id: string) => {
    const runs = [];
    for (const activity of await fired()) {
      if (activity.recipe_id !== recipe_id || activity.detail !== 'held' || activity.run_id === undefined) continue;
      const run = await storage.auditLog!.get(activity.run_id);
      if (run?.commit_status === 'awaiting_approval' && typeof run.ask_id === 'string') runs.push(run);
    }
    return runs;
  };
  /** The owner answers each held run of `recipe_id` as the approval card
   *  does — `approve` resumes the run from its checkpoint; `allow_trigger`
   *  ("Always allow for this trigger") too, and later runs of its trigger act
   *  without asking; `deny` ends it — and this returns once each has settled, or asks again. */
  const answerHeld = async (recipe_id: string, option: 'approve' | 'allow_trigger' | 'deny'): Promise<number> => {
    const held = await heldRuns(recipe_id);
    for (const run of held) {
      await execution.notificationBlock!.submitAnswer({ ask_id: run.ask_id!, option, via: 'ui' });
      await vi.waitFor(async () => {
        const now = await storage.auditLog!.get(run.run_id);
        expect(now?.commit_status === 'awaiting_approval' && now.ask_id === run.ask_id).toBe(false);
      });
    }
    return held.length;
  };
  const approveHeld = (recipe_id: string): Promise<number> => answerHeld(recipe_id, 'approve');
  const allowHeldForTrigger = (recipe_id: string): Promise<number> => answerHeld(recipe_id, 'allow_trigger');
  const denyHeld = (recipe_id: string): Promise<number> => answerHeld(recipe_id, 'deny');
  const work = storage.workEntityStoreRef!;
  const close = async (): Promise<void> => {
    arrivalSuggestions?.dispose();
    await automation?.dispose();
    triggers.dispatcher.dispose();
    await mailStack.disposeAll();
    await ownerAsks.dispose();
    storage.db?.close();
    // ⛔ The vendor-alias resolver this boot installed process-wide (`compose-app-context.ts`) reads the database just
    // closed. `shared-worker-reset.ts` puts it back after each FILE; a second boot in the same file validated its
    // pre-installed packs through it before its own app step replaced it ("The database connection is not open"), so
    // it came up without the five that need it, `mail-compose-foundation`'s "Forward an email" among them.
    setVendorAliasRegistryResolver(null);
    rmSync(tmp, { recursive: true, force: true });
  };
  return {
    storage, app, collection, execution, facts, screens, ownerAsks, client, triggers, triggerPreapprovals, dishDeps, mailStack, rows,
    work, automation, taskUpdates, arrivalOffers, rehearsal, arrivalSuggestions, automationNotices,
    firstSync, receive, fired, heldRuns, approveHeld, allowHeldForTrigger, denyHeld, close,
  };
};
