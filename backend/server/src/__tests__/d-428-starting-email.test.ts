/** D-428 §5.3 (2026-12-25) — a run an email started: no standing yes of the owner's counts in it until Recued can confirm
 *  who sent the email.
 *
 *  The owner, told that a forged email could start a recipe they allowed to run without asking: *"fix the findings"*.
 *
 *  First which email a run goes back to and what is known of its sender, from real mailboxes, files and ledger
 *  (`starting-email.ts`). Then the runs themselves, through `handleExecute`, a real ask and its real answer: each standing
 *  yes there is (a trigger's "Always allow", "Allow this session", a learned rule, a quality delegation) lets the write
 *  through for a confirmed sender, and asks, saying why, for any other. */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  D165_CONTRACT_SCHEMA, TRIGGER_PREAPPROVAL_ALL_WRITES, TRIGGER_PREAPPROVAL_WHOLE_RECIPE, UNCONFIRMED_SENDER_NOTES,
  type Checkpoint, type Commit, type ExecutionSource, type IngredientManifest, type LedgerRecordRef, type RecipeDefinition,
  type RecordsExecutionBinding, type RecordsSchemaSnapshot, type StartingEmail,
} from '@recued/contracts';
import { registerPreflightHandler } from '@recued/gateway';
import {
  createAskStore, createNotificationBlock, createNotificationSettingsStore, createUiChannel,
  type NotificationSettings, type PendingAsk,
} from '@recued/notification';
import {
  createAuditLogStore, createCommitStore, createInMemoryCollection,
  type ActivityEntry, type AuditEntry, type CheckpointStore,
} from '@recued/storage';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { createInboundFileCollection } from '../collections/file/inbound-file-collection.js';
import { createMailCollection, type MailCollection } from '../collections/mail/mail-collection.js';
import { legacyMailAttachmentSourceId, scopedMailAttachmentSourceId } from '../collections/mail/mail-attachment-source-id.js';
import type { MailProvider } from '../collections/mail/provider.js';
import { createCollectionRegistry } from '../collections/registry.js';
import { handleExecute, resumeReviewedParent, type ExecuteHandlerDeps } from '../execute-handler.js';
import { createManifestRegistry } from '../manifest-loader.js';
import { createOpAdmissionGate } from '../op-admission-gate.js';
import { createContractOverlayResolver } from '../policy-contract-overlay.js';
import { createPreflightResumer } from '../preflight-resumer.js';
import { createRecipeStore } from '../recipe-store.js';
import { createRecordsStore } from '../records/store.js';
import { createSessionGrantResolver } from '../session-grant-resolver.js';
import { createStartingEmailReader } from '../starting-email.js';
import { createBlobStore } from '../storage/blob-store.js';
import { createChainEvidenceStore } from '../storage/chain-evidence-store.js';
import { createChainRuleStore } from '../storage/chain-rule-store.js';
import { createContractDefinitionStore } from '../storage/contract-definition-store.js';
import { createContractGrantEntryStore } from '../storage/contract-grant-entry-store.js';
import { createContractScanFn, createContractStore } from '../storage/contract-store.js';
import { createMailCheckerPinStore } from '../storage/mail-checker-pin-store.js';
import { createRunRecordLedgerStore } from '../storage/run-record-ledger-store.js';
import { createTriggerPreapprovalStore } from '../storage/trigger-preapproval-store.js';
import { triggerEventContext } from '../triggers/event-context.js';
import {
  createTriggerPreapprovalGranter, createTriggerPreapprovalRpcHandlers, createTriggerPreapprovalTargets, triggerPreapprovalRecipeSha256,
} from '../trigger-preapproval-rpc.js';

const NOW = Date.parse('2026-12-25T09:00:00Z');
const cleanups: Array<() => void> = [];
afterEach(() => { for (const done of cleanups.splice(0).reverse()) done(); });

/** Two mailboxes (Gmail, and IMAP, whose checker the owner may pin), the files their emails brought, the ledger. */
const mailWorld = () => {
  const dir = mkdtempSync(join(tmpdir(), 'd-428-')), db = new Database(join(dir, 'realm.db'));
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const blobs = createBlobStore(join(dir, 'blobs')), bus = createWarehouseEventBus(), registry = createCollectionRegistry();
  const gate = createStorageGate({ quota: 1 << 26, reservePct: 10, surface: 'd-428' });
  const pins = createMailCheckerPinStore(db, () => NOW), ledger = createRunRecordLedgerStore(db);
  const mailbox = (slug: string, kind: MailProvider['kind']) => {
    const mail = createMailCollection({
      db, blobs, bus, slug, gate, now: () => NOW,
      provider: { kind, slug, accountEmail: `${slug}@example.com`, sendCapable: true, mutationCapable: false } as never,
      config: () => ({ backfill_days: 3650, retention_days: 3650, quota_bytes: 1 << 26 }),
    });
    registry.register(mail);
    return mail;
  };
  const boxes = { work: mailbox('work', 'gmail'), shop: mailbox('shop', 'imap') };
  const files = createInboundFileCollection({ db, blobs, bus, slug: 'received', gate, now: () => NOW });
  registry.register(files);
  /** An email the mailbox holds, with what its server said of the sender. */
  const email = (slug: keyof typeof boxes, id: string, check?: 'pass' | 'fail' | 'unknown', hot: Record<string, unknown> = {}) => {
    boxes[slug].upsert({
      record_id: `mail:${id}`, source_id: id, received_at: NOW, modified_at: NOW, body_inline: 'The invoice is attached.', size_bytes: 24,
      hot_fields: { subject: 'Invoice 17', from: 'bills@supplier.example', to: [`${slug}@example.com`], cc: [], thread_id: `t-${id}`,
        direction: 'inbound', ...(check !== undefined ? { sender_check: `v1:${check}` } : {}), ...hot },
    } as never);
    return { slug, record_id: `mail:${id}` };
  };
  const cases = new Map<string, { forged: boolean; email: { slug: string; record_id: string } }>();
  const caseRuns = new Map<string, string>();
  const reader = createStartingEmailReader({
    registry,
    checkerPin: (address) => pins.get(address).state,
    caseEmail: (case_id) => cases.get(case_id),
    caseOfRun: (run_id) => caseRuns.get(run_id),
    writesOf: (record) => ledger.forRecord(record),
  });
  const pin = (state: 'pinned' | 'no_stamp') => db.prepare(`INSERT OR REPLACE INTO mail_checker_pin (address, slug, state, checker, at)
    VALUES ('shop@example.com', 'shop', ?, ?, ?)`).run(state, state === 'pinned' ? 'mx.example.com' : null, NOW);
  return { db, bus, registry, boxes, files, ledger, cases, caseRuns, reader, email, pins, pin };
};

/** The event a trigger hands its run, as the server hands it. */
const contextOf = (event: Partial<WarehouseEvent> & Pick<WarehouseEvent, 'platform' | 'slug' | 'record_id'>) =>
  triggerEventContext('trg_1', { entity_type: 'message', event_kind: 'created', at: NOW, ...event } as WarehouseEvent);
const mailEvent = (ref: { slug: string; record_id: string }) => contextOf({ platform: 'mail', ...ref });

describe('the email a run goes back to, and whether its sender is confirmed', () => {
  it('says what the mailbox\'s server said; the owner\'s own email needs no check; one that is gone confirms nothing', () => {
    const w = mailWorld();
    const read = (ref: { slug: string; record_id: string }) => w.reader.ofEvent(mailEvent(ref));
    expect(read(w.email('work', 'ok', 'pass'))).toBe('confirmed');
    expect(read(w.email('work', 'forged', 'fail'))).toBe('failed');
    expect(read(w.email('work', 'undecided', 'unknown'))).toBe('unknown');
    // Stored before Recued kept the check.
    expect(read(w.email('work', 'old'))).toBe('unknown');
    expect(read(w.email('work', 'sent', undefined, { direction: 'outbound' }))).toBe('confirmed');
    expect(read(w.email('work', 'draft', undefined, { direction: 'draft' }))).toBe('confirmed');
    // ⛔ One that came in under the owner's own address is not the owner's.
    expect(read(w.email('work', 'as-owner', 'fail', { direction: 'outbound', came_in: true }))).toBe('failed');
    expect(read({ slug: 'work', record_id: 'mail:gone' })).toBe('unknown');
    expect(read({ slug: 'closed', record_id: 'mail:ok' })).toBe('unknown');
  });

  it('an IMAP mailbox says so while the owner can still pin its check, but a failed check is a failed check', () => {
    const w = mailWorld();
    const undecided = mailEvent(w.email('shop', 'one', 'unknown')), forged = mailEvent(w.email('shop', 'two', 'fail'));
    expect([w.reader.ofEvent(undecided), w.reader.ofEvent(forged)]).toEqual(['not_pinned', 'failed']);
    w.pins.start('shop@example.com', 'shop');
    expect(w.reader.ofEvent(undecided)).toBe('not_pinned');
    // Pinned, or its server was found to check nobody: nothing is left to do there.
    for (const state of ['pinned', 'no_stamp'] as const) {
      w.pin(state);
      expect(w.reader.ofEvent(undecided), state).toBe('unknown');
    }
  });

  it('follows what Recued read in the email, and the file that came with it', async () => {
    const w = mailWorld();
    const forged = w.email('work', 'forged', 'fail'), ok = w.email('shop', 'ok', 'pass');
    const fact = (email: unknown) => contextOf({ platform: 'mail_fact', slug: 'bill', record_id: 'thing-1', entity_type: 'thing',
      record: { fact: { email } } });
    expect([w.reader.ofEvent(fact(forged)), w.reader.ofEvent(fact(ok)), w.reader.ofEvent(fact(undefined))])
      .toEqual(['failed', 'confirmed', 'unknown']);
    // ⛔ A mailbox's event that names no email is still an email's.
    expect(w.reader.ofEvent({ event: { payload: { platform: 'mail', slug: 'work' } } })).toBe('unknown');
    const file = async (source_id: string, origin = 'mail_attachment') => {
      const stored = await w.files.ingest({ bytes: Buffer.from(source_id), filename: 'invoice.pdf', mime_type: 'application/pdf',
        origin, source_id } as never);
      return w.reader.ofEvent(contextOf({ platform: 'file', slug: 'received', record_id: stored.record_id, entity_type: 'file' }));
    };
    expect(await file(legacyMailAttachmentSourceId(forged.record_id, '2'))).toBe('failed');
    expect(await file(scopedMailAttachmentSourceId('shop', ok.record_id, '2'))).toBe('confirmed');
    // Its email is gone.
    expect(await file(legacyMailAttachmentSourceId('mail:gone', '2'))).toBe('unknown');
    // The owner put it there.
    expect(await file('upload-1', 'upload')).toBeUndefined();
  });

  it('follows an AI automation\'s case, by its milestone or its record; a comment\'s case has no email', () => {
    const w = mailWorld();
    const milestone = contextOf({ platform: 'case', slug: 'dsh_1', record_id: 'case_1', entity_type: 'offer_accepted' });
    expect(w.reader.ofEvent(milestone)).toBeUndefined();
    w.cases.set('case_1', { forged: false, email: w.email('work', 'ok', 'pass') });
    expect(w.reader.ofEvent(milestone)).toBe('confirmed');
    // ⛔ One forged message in the case is enough, though its newest is confirmed.
    w.cases.set('case_1', { forged: true, email: w.email('work', 'ok', 'pass') });
    expect(w.reader.ofEvent(milestone)).toBe('failed');
    expect(w.reader.ofRecord('run-1', {})).toBeUndefined();
    w.caseRuns.set('run-1', 'case_1');
    expect(w.reader.ofRecord('run-1', {})).toBe('failed');
  });

  it('follows a record that such a run wrote, until someone else changes it: a work record, and a pack\'s record', () => {
    const w = mailWorld();
    const task: LedgerRecordRef = { kind: 'work', entity: 'task', id: 'task-1' };
    const bill: LedgerRecordRef = { kind: 'records', publisher: 'core', pack_slug: 'books', entity: 'bill', id: 'b-1' };
    const wrote = (run_id: string, at: number, starting_email?: 'failed' | 'unknown') => w.ledger.stamp(
      [task, bill].map((record) => ({ action: 'changed' as const, record, operation_id: 'core.work.write' })),
      { run_id, run_kind: 'rule', at, ...(starting_email !== undefined ? { starting_email } : {}) });
    const ofTask = (event_kind: string, at: number) => w.reader.ofRecord('run-2', contextOf({ platform: 'work', slug: 'task',
      record_id: 'task-1', entity_type: 'item', event_kind: event_kind as WarehouseEvent['event_kind'], at }));
    const ofBill = (cause: string) => w.reader.ofRecord('run-2', { event: { type: 'record.updated', event_id: 'e1',
      pack_ref: 'core/books', kind: 'bill', id: 'b-1', cause } });
    expect([ofTask('created', 10), ofBill('recipe')]).toEqual([undefined, undefined]);
    // Entered in the ledger at the moment of the write or just after.
    wrote('run-1', 10, 'failed');
    expect([ofTask('created', 10), ofTask('updated', 9), ofBill('recipe')]).toEqual(['failed', 'failed', 'failed']);
    // Changed since by hand, or from a chat or an app: no run nobody watched wrote it then.
    expect([ofTask('updated', 11), ofTask('completed', 11), ofBill('owner_field_edit')]).toEqual([undefined, undefined, undefined]);
    // ⛔ A day that came changed nothing.
    expect([ofTask('overdue', 99), ofTask('due_soon', 99), ofTask('state_changed', 99)]).toEqual(['failed', 'failed', 'failed']);
    // A run that no email started wrote it next. The first change is still the email's, however late its run starts.
    wrote('run-0', 20);
    expect([ofTask('updated', 20), ofTask('created', 10)]).toEqual([undefined, 'failed']);
  });

  it('follows a run\'s end by what that run wrote down, and nothing else is an email', () => {
    const w = mailWorld();
    const ended = (starting_email?: unknown) => w.reader.ofEvent(contextOf({ platform: 'run', slug: 'first', record_id: 'run-1',
      entity_type: 'dsh_1', record: { outcome: 'completed', ...(starting_email !== undefined ? { starting_email } : {}) } }));
    expect([ended('failed'), ended('not_pinned'), ended(), ended('forged by hand')]).toEqual(['failed', 'not_pinned', undefined, undefined]);
    for (const platform of ['calendar', 'contact', 'work', 'webhook']) {
      expect(w.reader.ofEvent(contextOf({ platform, slug: 'work', record_id: 'mail:ok' })), platform).toBeUndefined();
    }
    expect([w.reader.ofEvent(undefined), w.reader.ofEvent({}), w.reader.ofEvent({ event: { payload: null } })])
      .toEqual([undefined, undefined, undefined]);
  });
});

// ── The runs ─────────────────────────────────────────────────────────────────────────────────────

const NOTES = { publisher: 'core', pack_slug: 'd428-notes' };
const NOTE_BINDING: RecordsExecutionBinding = { kind: 'core.records', action: 'create', entity: 'note', owner: NOTES, pack_version: 1,
  storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: 'create' };
const NOTE_SCHEMA: RecordsSchemaSnapshot = { decimal_scale: 4, entities: { note: { kind: 'note', fields: [
  { key: 'id', kind: 'id', slot: 'pk', required: true }, { key: 'title', kind: 'string', slot: 's1', required: true },
] } } };
/** A pack's records: each `create` leaves a note to count. */
const notesManifest = {
  slug: 'd428-notes', name: 'Notes', description: 'Notes', author: 'core', kind: 'storage', version: 1, category: 'data',
  risk_tier: 'read', input: { operation: null, args: null }, output: { result: 'result' },
  operations: { create: { operation_id: 'core.d428-notes.note.create', risk_tier: 'write', groups: ['notes.write'] } },
  operation_groups: { 'notes.write': { group_id: 'notes.write', operations: ['create'], risk_floor: 'write' } },
  surfaces: { records: { executes: { create: NOTE_BINDING }, schema: NOTE_SCHEMA } },
} as unknown as IngredientManifest;
/** A pack whose actions run another recipe here: one reads, so it asks nothing itself; one writes, the same each time. */
const deskManifest = {
  slug: 'd428-desk', name: 'Desk', description: 'Desk', author: 'core', kind: 'connection', version: 1, category: 'action',
  risk_tier: 'read', input: {}, output: {},
  operations: {
    hand_on: { operation_id: 'd428-desk.hand_on', risk_tier: 'read', groups: ['desk'] },
    stamp: { operation_id: 'd428-desk.stamp', risk_tier: 'write', groups: ['desk'] },
  },
  operation_groups: { desk: { group_id: 'desk', operations: ['hand_on', 'stamp'], risk_floor: 'read' } },
  surfaces: { api: { transport: 'rest', default_base_url: 'https://desk.invalid', auth: { kind: 'none' }, executes: {
    hand_on: { kind: 'mcp', tool: 'test/file-the-invoice' }, stamp: { kind: 'mcp', tool: 'test/leaf' },
  } } },
} as unknown as IngredientManifest;

const recipeOf = (recipe_id: string, name: string, steps: unknown[]): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 0, metadata: { name, description: name, author: 'test', supported_platforms: ['test'], tags: ['test'] },
  variables: { note: { label: 'Note', type: 'string', default: 'n1' } }, prefetch_steps: [], steps, output: { sidebar: [] },
} as unknown as RecipeDefinition);
const desk = (operation: string, ingredient = 'd428-desk') =>
  ({ id: 'desk', ingredient, input: { operation, args: { note: '{{config.note}}' } } });
const note = (id: string) => ({ id, ingredient: 'd428-notes',
  input: { operation: 'create', args: { id: `{{config.note}}-${id}`, values: { title: 'Invoice 17' } } } });
const RECIPES = [
  // Two writes, so that what the first answer lets on is seen at the second.
  recipeOf('file-the-invoice', 'File the invoice', [note('a'), note('b')]),
  recipeOf('hand-it-on', 'Hand it on', [desk('hand_on')]),
  recipeOf('stamp-it', 'Stamp it', [desk('stamp')]),
  { ...recipeOf('answer-with-it', 'Answer with it', []), output: { exchange: { ref: 'd428', deliver_to: 'test/file-the-invoice' } } } as never,
  // Its pack is gone, so its run is refused before it begins.
  recipeOf('not-allowed', 'Not allowed', [desk('stamp', 'd428-gone')]),
  recipeOf('leaf', 'Leaf', [{ id: 'echo', transform: 'template', template: '{{config.note}}' }]),
  recipeOf('tell-the-boss', 'Tell the boss', [{ id: 'send', op: 'core.mail.send', args: { sender_mail_instance: 'work',
    to: ['boss@example.com'], subject: 'An invoice came', body: 'It is filed.', body_format: 'text' } }]),
];

const server = (more: Partial<ExecuteHandlerDeps> = {}) => {
  const w = mailWorld();
  const records = createRecordsStore(w.db, { now: () => NOW });
  records.installNamespace({ owner: NOTES, version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64),
    artifact_digest: 'd428', schema: NOTE_SCHEMA, bindings: { create: NOTE_BINDING } });
  const manifests = createManifestRegistry();
  for (const manifest of [notesManifest, deskManifest]) manifests.register(manifest);
  const contractStore = createContractStore(w.db, { now: () => NOW });
  contractStore.seedSchema(D165_CONTRACT_SCHEMA);
  contractStore.put('grant', ['d428-notes', 'd428-notes', 'd428-notes', 'notes.write'], { allowed: true });
  contractStore.put('grant', ['d428-desk', 'd428-desk', 'd428-desk', 'desk'], { allowed: true });
  const definitionStore = createContractDefinitionStore(contractStore, { now: () => NOW });
  const grantEntryStore = createContractGrantEntryStore(contractStore);
  const recipeStore = createRecipeStore('/nonexistent');
  for (const recipe of RECIPES) recipeStore.register(recipe);
  const triggerPreapprovals = createTriggerPreapprovalStore(w.db);
  const auditLog = createAuditLogStore(createInMemoryCollection<AuditEntry>(), createInMemoryCollection<ActivityEntry>());
  const askStore = createAskStore(createInMemoryCollection<PendingAsk>());
  const block = createNotificationBlock({ askStore, channels: [createUiChannel({ busSink: () => undefined })],
    settingsStore: createNotificationSettingsStore(createInMemoryCollection<NotificationSettings>()) });
  const rows = new Map<string, Checkpoint>();
  const checkpointStore = {
    write: async (c: Checkpoint) => { rows.set(c.checkpoint_id, JSON.parse(JSON.stringify(c)) as Checkpoint); },
    get: async (id: string) => rows.get(id) ?? null,
    delete: async (id: string) => { rows.delete(id); },
    listByRun: async (run: string) => [...rows.values()].filter((c) => c.run_id === run),
    list: async () => [...rows.values()],
    size: async () => rows.size,
  } as unknown as CheckpointStore;
  // An email that moves the moment the run has started: an IMAP server gives it another id then.
  let moves: { slug: string; record_id: string } | undefined;
  const startingEmail = { ...w.reader, ofEvent: (context: unknown): StartingEmail | undefined => {
    const read = w.reader.ofEvent(context);
    if (moves !== undefined) (w.registry.get('mail', moves.slug) as MailCollection).delete(moves.record_id);
    return read;
  } };
  const sent: string[] = [], registerHold = vi.fn(async () => ({ kind: 'fallback' as const }));
  const chainEvidence = createChainEvidenceStore(w.db), chainRules = createChainRuleStore(w.db, chainEvidence);
  const deps = {
    recipeStore, baseVault: {}, recordsStore: records, instanceId: 'd-428', now: () => NOW,
    executorConfig: { manifests, kernelDispatchers: { mailSend: async ({ to }: { to: string[] }) => {
      sent.push(...to);
      return { source_id: 's', message_id: `m${String(sent.length)}`, sent_at: NOW, _id: null, _collection: 'data.mail' as const };
    } } },
    opAdmissionGate: createOpAdmissionGate({ grantEntryStore, definitionStore }),
    contractOverlay: createContractOverlayResolver({ definitionStore, grantEntryStore }), contractScan: createContractScanFn(contractStore),
    commitStore: createCommitStore(createInMemoryCollection<Commit>()), checkpointStore, auditLog, preflightNotifier: block,
    triggerPreapprovals, triggerPreapprovalGranter: createTriggerPreapprovalGranter({ store: triggerPreapprovals, recipeStore, auditLog,
      manifestOf: (slug) => manifests.get(slug), targets: createTriggerPreapprovalTargets({ triggers: { get: () => ({
        recipe_id: 'file-the-invoice', pattern: 'data.mail.**' }) } }) }),
    warehouseBus: w.bus, runRecordLedger: w.ledger, startingEmail, batchApprovals: { registerHold }, ...more,
  } as unknown as ExecuteHandlerDeps;
  const resumer = createPreflightResumer({ getExecuteDeps: () => deps, auditLog });
  registerPreflightHandler(block, { checkpointStore, resumer });
  const ended: WarehouseEvent[] = [];
  w.bus.subscribe('run.**', (event) => { ended.push(event); });
  /** What the owner is asked now: its words, and its answers. */
  const asked = async () => (await askStore.listByStatus('open')).map((ask) => ({ ask_id: ask.ask_id, text: ask.message.text,
    options: ask.options.map((option) => option.id) }));
  return {
    ...w, deps, sent, ended, asked, registerHold, triggerPreapprovals, chainRules, chainEvidence, definitionStore, resumer,
    /** What the runs that wait for an answer are kept by. */
    held: () => [...rows.values()],
    /** The owner's "Always allow" for this trigger and recipe. */
    allow: (recipe_id: string, trigger_id = 'trg_1') => triggerPreapprovals.grant({ trigger: { kind: 'event_trigger', trigger_id }, recipe_id,
      recipe_sha256: triggerPreapprovalRecipeSha256(recipeStore.get(recipe_id)!), writes: [TRIGGER_PREAPPROVAL_ALL_WRITES],
      max_per_run: TRIGGER_PREAPPROVAL_WHOLE_RECIPE, now: NOW }),
    movesOnceRead: (ref: { slug: string; record_id: string }) => { moves = ref; return ref; },
    run: (recipe_id: string, context: unknown, opts: { note?: string; trigger_id?: string; source?: ExecutionSource } = {}) => handleExecute(deps, {
      recipe_id, config: { note: opts.note ?? 'n1' }, context, trigger_source: opts.source !== undefined ? 'schedule' : 'event_trigger',
      execution_source: opts.source ?? { channel: 'reactive', actor: 'system', event_kind: 'data.mail.work.message.created',
        source_recipe: recipe_id, trigger_id: opts.trigger_id ?? 'trg_1' },
    } as never),
    answer: async (option: string) => { await block.submitAnswer({ ask_id: (await askStore.listByStatus('open'))[0]!.ask_id, option, via: 'ui' }); },
    notes: () => records.ownerSearch({ owner: NOTES, entity: 'note', filters: {}, limit: 20 }).records.map((row) => row.id).sort(),
  };
};

describe('a recipe allowed to run without asking, started by an email', () => {
  it('goes on for a confirmed sender, though a step may move the email, and says nothing of it at its end', async () => {
    const s = server(), always = s.allow('file-the-invoice');
    const response = await s.run('file-the-invoice', mailEvent(s.movesOnceRead(s.email('work', 'ok', 'pass'))));
    expect(response.awaiting_approval, JSON.stringify(response.errors)).toBeFalsy();
    expect([s.notes(), await s.asked(), s.triggerPreapprovals.get(always.id)?.uses]).toEqual([['n1-a', 'n1-b'], [], 2]);
    expect(s.ended.map((event) => [event.event_kind, event.record?.starting_email])).toEqual([['completed', undefined]]);
  });

  it.each([
    ['failed', 'work', 'fail'], ['unknown', 'work', 'unknown'], ['not_pinned', 'shop', 'unknown'],
  ] as const)('⛔ asks about each write, and says why, when the sender is %s', async (doubt, slug, check) => {
    const s = server(), always = s.allow('file-the-invoice');
    expect((await s.run('file-the-invoice', mailEvent(s.movesOnceRead(s.email(slug, 'one', check))))).awaiting_approval).toBe(true);
    const [first] = await s.asked();
    expect(first!.text).toContain(UNCONFIRMED_SENDER_NOTES[doubt]);
    // No "Always allow": one would not count here. And it asks on its own: a batch ask would not say why.
    expect([first!.options, s.registerHold.mock.calls.length, s.notes()]).toEqual([['approve', 'deny'], 0, []]);
    await s.answer('approve');
    // The yes was for that one write. The run that goes on knows what it knew, though the email has moved since.
    const [second, ...rest] = await s.asked();
    expect([rest, s.notes(), second!.text.includes(UNCONFIRMED_SENDER_NOTES[doubt])]).toEqual([[], ['n1-a'], true]);
    await s.answer('approve');
    expect([s.notes(), await s.asked(), s.triggerPreapprovals.get(always.id)?.uses]).toEqual([['n1-a', 'n1-b'], [], 0]);
    expect(s.ended.map((event) => event.record?.starting_email)).toEqual([doubt]);
  });

  it('"Always allow for this trigger", pressed for a confirmed sender, lets the rest of that run through', async () => {
    const s = server();
    expect((await s.run('file-the-invoice', mailEvent(s.movesOnceRead(s.email('work', 'ok', 'pass'))))).awaiting_approval).toBe(true);
    const [ask] = await s.asked();
    expect([ask!.options, ask!.text.includes('Recued could not confirm')]).toEqual([['approve', 'allow_trigger', 'deny'], false]);
    await s.answer('allow_trigger');
    expect([s.notes(), await s.asked()]).toEqual([['n1-a', 'n1-b'], []]);
  });

  it('a run no event started goes by its own yes, whatever its context says of an email or of a record', async () => {
    const s = server();
    const source = { channel: 'schedule', actor: 'system', schedule_id: 'sch_1', cron: '0 7 * * *', source_recipe: 'file-the-invoice' };
    s.triggerPreapprovals.grant({ trigger: { kind: 'schedule', schedule_id: 'sch_1' }, recipe_id: 'file-the-invoice',
      recipe_sha256: triggerPreapprovalRecipeSha256(RECIPES[0]!), writes: [TRIGGER_PREAPPROVAL_ALL_WRITES],
      max_per_run: TRIGGER_PREAPPROVAL_WHOLE_RECIPE, now: NOW });
    s.ledger.stamp([{ action: 'made', record: { kind: 'records', ...NOTES, entity: 'note', id: 'n0' }, operation_id: 'core.records.create' }],
      { run_id: 'run-0', run_kind: 'rule', at: NOW, starting_email: 'failed' });
    const ofRecord = { event: { type: 'record.created', event_id: 'e', pack_ref: 'core/d428-notes', kind: 'note', id: 'n0' } };
    for (const [note, context] of [['n1', mailEvent(s.email('work', 'forged', 'fail'))], ['n2', ofRecord]] as const) {
      const response = await s.run('file-the-invoice', context, { source: source as ExecutionSource, note });
      expect([response.awaiting_approval ?? false, s.notes().slice(-2)]).toEqual([false, [`${note}-a`, `${note}-b`]]);
    }
  });
});

describe('what such a run sets off knows it too', () => {
  it('the recipe it hands on to: asked for a forged email; let through for a confirmed one that has moved', async () => {
    const forged = server();
    forged.allow('file-the-invoice');
    await forged.run('hand-it-on', mailEvent(forged.email('work', 'forged', 'fail')));
    expect([(await forged.asked()).map((ask) => ask.text.includes(UNCONFIRMED_SENDER_NOTES.failed)), forged.notes()]).toEqual([[true], []]);

    const ok = server();
    ok.allow('file-the-invoice');
    const response = await ok.run('hand-it-on', mailEvent(ok.movesOnceRead(ok.email('work', 'ok', 'pass'))));
    expect([response.success, ok.notes()], JSON.stringify(response.errors)).toEqual([true, ['n1-a', 'n1-b']]);
  });

  it('the recipe its answer is handed to', async () => {
    const forged = server(), ok = server();
    for (const s of [forged, ok]) s.allow('file-the-invoice');
    await forged.run('answer-with-it', mailEvent(forged.email('work', 'forged', 'fail')));
    expect((await forged.asked()).map((ask) => ask.text.includes(UNCONFIRMED_SENDER_NOTES.failed))).toEqual([true]);
    await ok.run('answer-with-it', mailEvent(ok.movesOnceRead(ok.email('work', 'ok', 'pass'))));
    expect([await ok.asked(), ok.notes()]).toEqual([[], ['n1-a', 'n1-b']]);
  });

  it('the recipe its end starts, whichever way it ended', async () => {
    const next = async (s: ReturnType<typeof server>) => {
      s.allow('file-the-invoice', 'trg_2');
      await s.run('file-the-invoice', triggerEventContext('trg_2', s.ended.at(-1)!), { trigger_id: 'trg_2', note: 'n2' });
      return (await s.asked()).map((ask) => ask.text.includes(UNCONFIRMED_SENDER_NOTES.failed));
    };
    // The owner approved it, then denied it.
    for (const answers of [['approve', 'approve'], ['deny']]) {
      const s = server();
      await s.run('file-the-invoice', mailEvent(s.email('work', 'forged', 'fail')));
      for (const answer of answers) await s.answer(answer);
      expect([await next(s), s.notes().filter((id) => id.startsWith('n2'))], answers.join()).toEqual([[true], []]);
    }
    // A newer version of its record replaced it while it waited.
    const replaced = server();
    await replaced.run('file-the-invoice', mailEvent(replaced.email('work', 'forged', 'fail')));
    expect(await replaced.resumer.withdrawHeldRun(replaced.held()[0]!, { replaced_by: 'run-newer' })).toBe('withdrawn');
    expect(replaced.ended.map((event) => [event.record?.reason, event.record?.starting_email])).toEqual([['replaced', 'failed']]);
    expect((await next(replaced)).at(-1)).toBe(true);
    // A run its contract refused before it began.
    const refused = server();
    const refusal = await refused.run('not-allowed', mailEvent(refused.email('work', 'forged', 'fail')));
    expect([refusal.success, refused.ended.length], JSON.stringify(refusal.errors)).toEqual([false, 1]);
    expect(await next(refused)).toEqual([true]);
    // And after a confirmed one the next goes on.
    const ok = server();
    ok.allow('file-the-invoice');
    await ok.run('file-the-invoice', mailEvent(ok.email('work', 'ok', 'pass')));
    expect([await next(ok), ok.notes()]).toEqual([[], ['n1-a', 'n1-b', 'n2-a', 'n2-b']]);
  });

  it('itself, when it goes on after a run it had started and waited for, though the email has moved', async () => {
    const s = server(), { auditLog } = s.deps;
    Object.assign(s.deps, {
      auditLog: { ...auditLog, get: async (id: string) => (id === 'run-parent'
        ? { run_id: id, recipe_id: 'leaf', checkpoint_id: 'paused', commit_status: 'awaiting_approval' } : auditLog!.get(id)) },
      preapprovalRuntime: { resolveOrigin: () => ({}), execute: async (_handle: unknown, run: () => Promise<unknown>) => run(),
        continuationRecipe: () => undefined, assertEntry: async () => undefined, forExecution: () => undefined },
    });
    await resumeReviewedParent(s.deps, {
      run_id: 'run-parent', handle: {}, config: { note: 'n1' }, snapshot: { recipe_id: 'leaf', invocation_path: [{ kind: 'recipe', recipe_id: 'leaf' }] },
      plan: { origin: { source: { channel: 'reactive', actor: 'system', event_kind: 'data.mail.work.message.created', source_recipe: 'leaf',
        trigger_id: 'trg_1' } } },
    } as never, { checkpoint_id: 'paused', run_id: 'run-parent', recipe_id: 'leaf', gated_step_id: 'echo', step_state: {}, created_at: NOW,
      starting_email: 'failed' });
    expect(s.ended.map((event) => [event.event_kind, event.record?.starting_email])).toEqual([['completed', 'failed']]);
  });

  it('the recipe that a record it wrote starts', async () => {
    const s = server();
    await s.run('file-the-invoice', mailEvent(s.email('work', 'forged', 'fail')));
    await s.answer('approve');
    s.allow('file-the-invoice', 'trg_2');
    const watched = (id: string) => ({ event: { type: 'record.created', event_id: 'e', pack_ref: 'core/d428-notes', kind: 'note', id } });
    await s.run('file-the-invoice', watched('n1-a'), { trigger_id: 'trg_2', note: 'n2' });
    expect([(await s.asked()).map((ask) => ask.text.includes(UNCONFIRMED_SENDER_NOTES.failed)), s.notes()]).toEqual([[true, true], ['n1-a']]);
    // One about a note that no such run wrote.
    await s.run('file-the-invoice', watched('by-hand'), { trigger_id: 'trg_2', note: 'n3' });
    expect(s.notes()).toEqual(['n1-a', 'n3-a', 'n3-b']);
    // A recipe that hands on in its first step tells the next one.
    await s.run('hand-it-on', watched('n1-a'), { trigger_id: 'trg_2', note: 'n4' });
    expect(s.notes().filter((id) => id.startsWith('n4'))).toEqual([]);
  });
});

describe('the trigger\'s page', () => {
  it('is told of an email only where one may start the recipe', async () => {
    const s = server(), patterns: Record<string, string> = { mail: 'data.mail.**', fact: 'data.mail_fact.bill.**', other: 'data.contact.*' };
    const rpc = createTriggerPreapprovalRpcHandlers({ store: s.triggerPreapprovals, recipeStore: s.deps.recipeStore,
      manifestOf: (slug: string) => s.deps.executorConfig.manifests.get(slug), now: () => NOW,
      targets: createTriggerPreapprovalTargets({ triggers: { get: (id) => ({ recipe_id: 'file-the-invoice', pattern: patterns[id]! }) },
        schedules: { get: () => ({ recipe_id: 'file-the-invoice' }) } }) });
    const told = async (trigger: object) => (await rpc['collection.contract.triggerPreapprovalChoices']({ trigger })).recipes[0]!.email_starts_it;
    expect(await Promise.all(['mail', 'fact', 'other'].map((trigger_id) => told({ kind: 'event_trigger', trigger_id }))))
      .toEqual([true, true, undefined]);
    expect(await told({ kind: 'schedule', schedule_id: 'sch_1' })).toBeUndefined();
  });
});

describe('the other standing yeses', () => {
  /** The owner says yes for good to a confirmed sender's run; then the same run for a confirmed and for a forged email. */
  const afterwards = async (s: ReturnType<typeof server>, recipe_id: string, option: string) => {
    const run = (id: string, check: 'pass' | 'fail') => s.run(recipe_id, mailEvent(s.email('work', id, check)));
    await run('first', 'pass');
    expect((await s.asked())[0]!.options).toContain(option);
    await s.answer(option);
    expect(await s.asked()).toEqual([]);
    expect((await run('second', 'pass')).awaiting_approval ?? false).toBe(false);
    expect((await run('forged', 'fail')).awaiting_approval).toBe(true);
    const [ask] = await s.asked();
    expect([ask!.options, ask!.text.includes(UNCONFIRMED_SENDER_NOTES.failed)]).toEqual([['approve', 'deny'], true]);
  };
  const passes = (s: { definitionStore: ReturnType<typeof createContractDefinitionStore> }) =>
    createSessionGrantResolver({ definitionStore: s.definitionStore, now: () => NOW });

  it.each([['a pack\'s action', 'stamp-it'], ['a send', 'tell-the-boss']])('"Allow this session", for %s', async (_what, recipe_id) => {
    const s = server({ triggerPreapprovals: undefined });
    s.deps.sessionGrantResolver = passes(s);
    await afterwards(s, recipe_id, 'allow_session');
  });

  it('a learned rule', async () => {
    const s = server({ triggerPreapprovals: undefined });
    Object.assign(s.deps, { chainRules: s.chainRules, chainEvidence: s.chainEvidence });
    for (const id of ['one', 'two', 'three']) {
      await s.run('tell-the-boss', mailEvent(s.email('work', id, 'pass')));
      await s.answer('approve');
    }
    // Recued has seen its three and would offer the rule, but not on a question that a forged email set off.
    await s.run('tell-the-boss', mailEvent(s.email('work', 'forged-before', 'fail')));
    expect((await s.asked())[0]!.options).toEqual(['approve', 'deny']);
    await s.answer('approve');
    await afterwards(s, 'tell-the-boss', 'allow_learned');
    expect(s.sent).toHaveLength(6);
  });

  it('a quality delegation is not asked for one', async () => {
    const match = vi.fn(() => false), s = server({ triggerPreapprovals: undefined,
      qualityGateResolver: { match, switches: () => ({ paused: false }) } as never });
    await s.run('tell-the-boss', mailEvent(s.email('work', 'forged', 'fail')));
    expect(match).not.toHaveBeenCalled();
    await s.run('tell-the-boss', mailEvent(s.email('work', 'ok', 'pass')));
    expect(match).toHaveBeenCalled();
  });
});
