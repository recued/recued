/** D-403 — each source of `../file-usage.ts` read against the tables and the stores the server really
 *  builds. ⛔ Every table here is made by its own store's factory or schema function, never by a
 *  CREATE TABLE in this file, so a column, a state or a JSON path a source names that its store does
 *  not have fails here. Each source's deps are wired as `serve/compose-listeners.ts` wires them, and
 *  rows are written through each store's own write API; a raw write only where a store has no practical
 *  path to the state a case needs, said where it happens.
 *
 *  The walk, the merge and fail-closed across sources are `file-usage.test.ts`'s. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCheckpointStore } from '@recued/storage';
import type {
  Checkpoint, Dish, MailDraftContent, MailFact, MailFactThing, ProactiveProposalInput, RecipeDefinition,
  RecordsExecutionBinding,
} from '@recued/contracts';

import {
  assetFileUses, dishFileUses, downloadLinkFileUses, draftFileUses, linkFileUses, mailFactFileUses, pausedRunFileUses,
  recipeTemplateFileUses, recordsFileUses, replyWatchSendFileUses, reviewedSendFileUses, suggestionFileUses,
  type FileUsageSource, type FileUseFound,
} from '../file-usage.js';
import { createAnnotationStore } from '../annotation-store.js';
import { createBlobStore } from '../blob-store.js';
import { createContactStore } from '../contact-store.js';
import { createMailFactStore } from '../mail-fact-store.js';
import { createMailFollowUpSendStore, type StoredFollowUpSend } from '../mail-follow-up-send-store.js';
import type { MailDraftPrincipal } from '../mail-drafts.js';
import { createPreapprovalCodec } from '../preapproval-codec.js';
import { synchronizePreapprovalIdentity } from '../preapproval-lifecycle.js';
import { createPreapprovalStorage, type PreapprovalStorage } from '../preapproval-storage.js';
import { createProactiveProposalStore } from '../proactive-proposal-store.js';
import { ensureReceptionSchema } from '../reception-store.js';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../work-entity-store.js';
import { ATTACH_FILE_AUTHOR_ID, ATTACHMENT_LINK_ROLE } from '../../collections/file/attach-file.js';
import { mailAttachmentFileId, scopedMailAttachmentSourceId } from '../../collections/mail/mail-attachment-source-id.js';
import { mailRecordIdForSource } from '../../collections/mail/mail-collection.js';
import { createCollectionTable } from '../../collections/table.js';
import { createDishGroupStore } from '../../dish-group-store.js';
import { createDishStore } from '../../dish-store.js';
import {
  GATED_ACTION_TABLE, createGatedActionStore, createSqliteGatedActionChangeClock, createSqliteGatedActionCompareAndSet,
  type GatedActionRecord,
} from '../../gated-action-store.js';
import { ensureCheckpointSchema } from '../../memory-schema.js';
import { createRecipeStore, type RecipeStore } from '../../recipe-store.js';
import { createRecordsStore } from '../../records/store.js';
import { createSQLiteCollection } from '../../sqlite-collection.js';
import { autoRegisterRecuedBuiltinSources } from '../../work-entity-source-boot.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const database = (): Database.Database => {
  const db = new Database(':memory:');
  cleanups.push(() => db.close());
  return db;
};
const scratchDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'file-usage-sources-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** A received file's id: `file:` and 32 lowercase hex. */
const fileId = (hex: string): string => `file:${hex.repeat(32 / hex.length)}`;
/** Strings that only look like one: none is a use. */
const LOOKALIKES = { short: 'file:report', remote: `file:remote:${'a'.repeat(32)}`, upper: `file:${'A'.repeat(32)}` };
const KEY = new Uint8Array(32).fill(7);
const NOW = Date.UTC(2026, 10, 27, 12, 0, 0);
const DAY = 86_400_000;

const byEntry = (a: FileUseFound, b: FileUseFound): number =>
  `${a.file_id} ${a.use.label}`.localeCompare(`${b.file_id} ${b.use.label}`);
const sorted = (entries: FileUseFound[]): FileUseFound[] => [...entries].sort(byEntry);
/** What a source's scan finds, in a stable order (SQL without ORDER BY promises none). */
const found = async (source: FileUsageSource): Promise<FileUseFound[]> => sorted([...await source.scan()]);

/** A local recipe, the shape `recipe-store.test.ts` saves. */
const recipe = (recipe_id: string, name: string, metadata: Partial<RecipeDefinition['metadata']> = {}): RecipeDefinition => ({
  recipe_id, version: 1, ttl: 60,
  metadata: { name, description: '', author: 'test', supported_platforms: [], ...metadata },
  variables: {}, prefetch_steps: [], steps: [{ id: 's', transform: 'template', template: 'ok' }], output: { sidebar: [] },
});
/** A recipe store over this database and no bundled recipes. */
const recipeStore = (db: Database.Database): RecipeStore => createRecipeStore(join(scratchDir(), 'no-bundled-recipes'), db);
/** As `serve/compose-listeners.ts`'s `recipeNameOf`. */
const recipeNameOf = (store: RecipeStore) => (id: string): string | undefined => {
  const name = (store.get(id) as { metadata?: { name?: unknown } } | null)?.metadata?.name;
  return typeof name === 'string' && name ? name : undefined;
};

describe('dishFileUses — the dish and dish-group stores', () => {
  const dish = (over: Pick<Dish, 'dish_id' | 'recipe_id' | 'name' | 'config_overlay'> & Partial<Dish>): Dish => ({
    publisher_id: 'local', is_default: false, enabled: true, created_at: NOW, ...over,
  });

  it("names a dish by its own name, a recipe's only dish by the recipe's, and a dish group by its own", async () => {
    const db = database();
    const recipes = recipeStore(db);
    recipes.save(recipe('weekly-invoice', 'Weekly invoice'), 'local', 'inline', NOW);
    const dishes = createDishStore(db);
    const groups = createDishGroupStore(db);
    const TEMPLATE = fileId('1'), FRONT = fileId('2'), BACK = fileId('3'), ORPHAN = fileId('4'), LETTERHEAD = fileId('5');
    // A `file_ref` setting on the recipe's only dish, which has no name of its own (D-319).
    dishes.set(dish({ dish_id: 'dsh_main', recipe_id: 'weekly-invoice', name: '', is_default: true,
      config_overlay: { template: TEMPLATE, copies: 2 } }));
    // A `file_ref[]` setting: every file in it.
    dishes.set(dish({ dish_id: 'dsh_garden', recipe_id: 'photo-board', name: 'Garden\n  photos', is_default: true,
      config_overlay: { photos: [FRONT, BACK], caption: 'Spring' } }));
    // No name, and a recipe the store no longer has: the recipe's id.
    dishes.set(dish({ dish_id: 'dsh_orphan', recipe_id: 'gone-recipe', name: '', is_default: true,
      config_overlay: { template: ORPHAN } }));
    dishes.set(dish({ dish_id: 'dsh_plain', recipe_id: 'weekly-invoice', name: 'Plain', config_overlay: { ...LOOKALIKES, copies: 1 } }));
    groups.set({ group_id: 'dgrp_office', name: 'Office paperwork', config_overlay: { letterhead: LETTERHEAD }, created_at: NOW });
    groups.set({ group_id: 'dgrp_plain', name: 'No files', config_overlay: { cadence: 'weekly', ...LOOKALIKES }, created_at: NOW });

    expect(await found(dishFileUses({ dishes, groups, recipeName: recipeNameOf(recipes) }))).toEqual(sorted([
      { file_id: TEMPLATE, use: { kind: 'dish', label: 'Dish "Weekly invoice"' } },
      { file_id: FRONT, use: { kind: 'dish', label: 'Dish "Garden photos"' } },
      { file_id: BACK, use: { kind: 'dish', label: 'Dish "Garden photos"' } },
      { file_id: ORPHAN, use: { kind: 'dish', label: 'Dish "gone-recipe"' } },
      { file_id: LETTERHEAD, use: { kind: 'dish', label: 'Dish group "Office paperwork"' } },
    ]));
  });
});

describe('draftFileUses — the encrypted draft store', () => {
  const principal = (owner_id: string, contract_id: string | null = null): MailDraftPrincipal => ({ owner_id, contract_id, validate() {} });
  const OWNER = principal('realm');
  const content = (subject: string, attachments: string[]): MailDraftContent => ({
    sender_mail_instance: 'work', to: ['client@example.test'], subject, body: 'Attached.', body_format: 'text', attachments,
  });
  /** As the composition: this server's drafts, each opened as the owner. */
  const source = (db: Database.Database, storage: PreapprovalStorage, log?: (message: string, err: unknown) => void) =>
    draftFileUses({ db, ownerId: 'realm',
      get: (draft_id) => storage.drafts.get({ draft_id }, { owner_id: 'realm', contract_id: null, validate: () => {} }),
      ...(log ? { log } : {}) });

  it("opens every saved draft of this server, a contract's too, and none deleted or another owner's", async () => {
    const db = database();
    const storage = createPreapprovalStorage(db, createSqliteGatedActionChangeClock(db), () => KEY);
    const QUOTE = fileId('1'), PLAN = fileId('2'), PHOTO = fileId('3'), RECEIPT = fileId('4'), OLD = fileId('5'), THEIRS = fileId('6');
    await storage.drafts.create({ idempotency_key: 'quote', content: content('Quote for the\n  kitchen', [QUOTE, PLAN]) }, OWNER);
    await storage.drafts.create({ idempotency_key: 'photo', content: content('  ', [PHOTO]) }, OWNER);
    await storage.drafts.create({ idempotency_key: 'receipt', content: content('Receipt', [RECEIPT]) }, principal('realm', 'contract-a'));
    await storage.drafts.create({ idempotency_key: 'bare', content: content('No attachment', []) }, OWNER);
    const old = await storage.drafts.create({ idempotency_key: 'old', content: content('Old', [OLD]) }, OWNER);
    storage.drafts.delete({ draft_id: old.draft_id, expected_revision: old.revision }, OWNER);
    await storage.drafts.create({ idempotency_key: 'theirs', content: content('Not ours', [THEIRS]) }, principal('other-realm'));
    const log = vi.fn();

    expect(await found(source(db, storage, log))).toEqual(sorted([
      { file_id: QUOTE, use: { kind: 'mail_draft', label: 'Mail draft "Quote for the kitchen"' } },
      { file_id: PLAN, use: { kind: 'mail_draft', label: 'Mail draft "Quote for the kitchen"' } },
      { file_id: PHOTO, use: { kind: 'mail_draft', label: 'Mail draft "with no subject"' } },
      { file_id: RECEIPT, use: { kind: 'mail_draft', label: 'Mail draft "Receipt"' } },
    ]));
    // The deleted draft and the other owner's were never opened: the query left them out.
    expect(log).not.toHaveBeenCalled();
  });

  it('⛔ a locked vault fails the whole check; one draft that cannot be opened is skipped, and said', async () => {
    const db = database();
    let key: Uint8Array | null = KEY;
    const storage = createPreapprovalStorage(db, createSqliteGatedActionChangeClock(db), () => key);
    const KEPT = fileId('7'), LOST = fileId('8');
    await storage.drafts.create({ idempotency_key: 'kept', content: content('Kept', [KEPT]) }, OWNER);
    const lost = await storage.drafts.create({ idempotency_key: 'lost', content: content('Lost', [LOST]) }, OWNER);
    // ⚠ RAW WRITE: no store path saves a draft that does not open. An envelope sealed under another key stands for one.
    db.prepare('UPDATE mail_drafts SET ciphertext = ? WHERE draft_id = ?')
      .run(await createPreapprovalCodec(() => new Uint8Array(32).fill(9)).seal({ subject: 'Lost' }), lost.draft_id);
    const log = vi.fn();

    expect(await found(source(db, storage, log))).toEqual([{ file_id: KEPT, use: { kind: 'mail_draft', label: 'Mail draft "Kept"' } }]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(`file usage: mail draft ${lost.draft_id} could not be read`, expect.anything());

    key = null;
    await expect(source(db, storage, log).scan()).rejects.toMatchObject({ code: 'server_locked' });
  });
});

describe('replyWatchSendFileUses — the reply-watch send store', () => {
  const watchId = (n: number): string => `mfw_00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const send = (id: string, state: StoredFollowUpSend['intent']['state'], subject: string, attachments: string[]): StoredFollowUpSend => ({
    intent: { id, revision: 1, subject, mailbox: 'work', after_ms: 3_600_000, state, created_at: NOW, updated_at: NOW },
    content: { sender_mail_instance: 'work', to: ['alex@example.test'], subject, body: 'Please confirm.', body_format: 'text', attachments },
    request_hash: 'request', owner_token_id: 'owner-token', incarnation: 'incarnation', account: 'me@example.test',
  });
  /** As the composition wires it. */
  const source = (store: ReturnType<typeof createMailFollowUpSendStore>) =>
    replyWatchSendFileUses({ activeIds: () => store.activeIds(), get: (id) => store.get(id) });

  it('lists the attachments of a send not done yet, blocking, and none of an armed or a cancelled watch', async () => {
    const db = database();
    const store = createMailFollowUpSendStore(db, createPreapprovalCodec(() => KEY, 'Unlock Recued to use reply watches.'));
    const TERMS = fileId('1'), INVOICE = fileId('2'), SENT = fileId('3'), DROPPED = fileId('4');
    await store.put(send(watchId(1), 'awaiting_approval', 'Renewal  terms', [TERMS]), null);
    await store.put(send(watchId(2), 'needs_attention', '', [INVOICE]), null);
    await store.put(send(watchId(3), 'armed', 'Sent already', [SENT]), null);
    await store.put(send(watchId(4), 'cancelled', 'Dropped', [DROPPED]), null);
    await store.put(send(watchId(5), 'awaiting_send', 'Nothing attached', []), null);

    expect(await found(source(store))).toEqual(sorted([
      { file_id: TERMS, use: { kind: 'mail_send', label: 'Reply watch email "Renewal terms", not sent yet', blocks: true } },
      { file_id: INVOICE, use: { kind: 'mail_send', label: 'Reply watch email "with no subject", not sent yet', blocks: true } },
    ]));
  });

  it('⛔ a locked vault fails the check instead of reading as no send', async () => {
    const db = database();
    let key: Uint8Array | null = KEY;
    const store = createMailFollowUpSendStore(db, createPreapprovalCodec(() => key, 'Unlock Recued to use reply watches.'));
    await store.put(send(watchId(1), 'awaiting_approval', 'Renewal terms', [fileId('1')]), null);
    key = null;
    await expect(source(store).scan()).rejects.toMatchObject({ code: 'server_locked' });
  });
});

describe('reviewedSendFileUses — the pre-approval repository', () => {
  // ⚠ RAW WRITES: an execution is born only from a whole reviewed plan (`repository.prepare`, with its proposal,
  // grant and members). The source reads these two tables alone, so each case writes only them, into the tables
  // the repository made. The pin is the one `preapproval-mail.ts` writes for an attachment: kind `file_source`,
  // key `received:<file id>`, its identity minted by the pre-approval lifecycle.
  const execution = (db: Database.Database, future_ref: string, state: string): void => {
    db.prepare(`INSERT INTO preapproval_executions (future_ref, proposal_id, origin_key, target_kind, target_key,
      target_incarnation, target_revision, selector_sequence, snapshot_hash, snapshot_ciphertext, state, revision,
      lineage, not_before, dispatch_deadline, created_at, updated_at)
      VALUES (?, ?, 'origin', 'recipe', 'send-composed-mail', 'incarnation', 1, 0, 'snapshot', 'sealed', ?, 1,
      'lineage', 0, 0, ?, ?)`).run(future_ref, `proposal-${future_ref}`, state, NOW, NOW);
  };
  const pin = (db: Database.Database, future_ref: string, kind: string, key: string, until_phase: 'decision' | 'terminal'): void => {
    const identity = synchronizePreapprovalIdentity(db, kind, key, { pinned: key })!;
    db.prepare(`INSERT INTO preapproval_dependencies (future_ref, kind, key, incarnation, revision, content_hash, until_phase)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(future_ref, identity.kind, identity.key, identity.incarnation, identity.revision, identity.content_hash, until_phase);
  };
  const sendOf = (db: Database.Database, future_ref: string, state: string, file: string, until: 'decision' | 'terminal'): void => {
    execution(db, future_ref, state);
    pin(db, future_ref, 'file_source', `received:${file}`, until);
  };

  it('lists a file a send waiting for review pins, or one a send still going needs to its end, once, blocking', async () => {
    const db = database();
    createPreapprovalStorage(db, createSqliteGatedActionChangeClock(db), () => KEY);
    const REVIEWING = fileId('1'), RUNNING = fileId('2'), HELD = fileId('3'), IN_DOUBT = fileId('4'), ACTIVE = fileId('5');
    // Waiting for the owner's review: the file is still what will be sent. Two sends of one file: one use.
    sendOf(db, 'fr_prepared', 'prepared', REVIEWING, 'decision');
    sendOf(db, 'fr_prepared_2', 'prepared', REVIEWING, 'decision');
    // Still going, with the file pinned to its end.
    sendOf(db, 'fr_running', 'running', RUNNING, 'terminal');
    sendOf(db, 'fr_held', 'held', HELD, 'terminal');
    sendOf(db, 'fr_in_doubt', 'in_doubt', IN_DOUBT, 'terminal');
    sendOf(db, 'fr_active', 'active', ACTIVE, 'terminal');
    // Approved: the decision kept its own copy, and the pin lasted only until then.
    sendOf(db, 'fr_approved', 'active', fileId('6'), 'decision');
    // Finished or stopped: nothing left to send.
    const ended = ['succeeded', 'partial', 'failed', 'cancelled', 'expired', 'invalidated'];
    ended.forEach((state, n) => sendOf(db, `fr_${state}`, state, fileId(`a${n}`), 'terminal'));
    // Pins that are not of a received file.
    execution(db, 'fr_other', 'prepared');
    pin(db, 'fr_other', 'mail_draft', 'mad_00000000-0000-4000-8000-000000000001', 'decision');
    pin(db, 'fr_other', 'file_source', `remote:drive:${'a'.repeat(32)}`, 'decision');
    pin(db, 'fr_other', 'file_source', `received:${LOOKALIKES.short}`, 'decision');

    const use = { kind: 'mail_send' as const, label: 'A reviewed send not finished yet', blocks: true as const };
    expect(await found(reviewedSendFileUses({ db }))).toEqual(
      sorted([REVIEWING, RUNNING, HELD, IN_DOUBT, ACTIVE].map((file_id) => ({ file_id, use }))));
  });
});

describe('mailFactFileUses — the mail fact store', () => {
  const email = { slug: 'work', record_id: mailRecordIdForSource('<bill-1@example.test>') };
  const fact = (fact_id: string, type: MailFact['type'], variables: MailFact['variables']): MailFact => ({
    fact_id, type, template_id: null, email, email_at: NOW, position: 0, identity_keys: [], thing_id: null, variables,
    passes: {}, data: null, missing: [], refused: [], complete: true, source_hash: `source-${fact_id}`, revision: 1, created_at: NOW,
  });
  const thing = (thing_id: string, type: MailFactThing['type'], variables: MailFactThing['variables']): MailFactThing => ({
    thing_id, type, identity_keys: [`${thing_id}:key`], variables, passes: {}, variable_email_at: {}, last_email_at: NOW,
    missing: [], complete: true, created_at: NOW, updated_at: NOW,
  });

  it("lists a document a fact, or the thing it folds into, holds, by its kind's name", async () => {
    const db = database();
    const facts = createMailFactStore(db, { now: () => NOW });
    const BILL = fileId('1'), STATEMENT = fileId('2'), PAYSLIP = fileId('3');
    facts.insertFact(fact('mf_bill', 'bill', { document: BILL, amount: { amount: '42.00', currency: 'USD' } }));
    facts.saveThing(thing('mft_bill', 'bill', { document: BILL, payee: 'City water' }));
    facts.insertFact(fact('mf_statement', 'statement', { document: STATEMENT }));
    facts.saveThing(thing('mft_payslip', 'pay_tax_document', { document: PAYSLIP }));
    // Read nothing, or something that only looks like a file.
    facts.insertFact(fact('mf_unread', 'bill', { document: null, amount: { amount: '9.99', currency: 'USD' } }));
    facts.insertFact(fact('mf_lookalikes', 'statement', { ...LOOKALIKES, note: 'file: attached' }));
    facts.saveThing(thing('mft_shipment', 'shipment', { tracking_number: '1Z999AA10123456784' }));

    expect(await found(mailFactFileUses({ db }))).toEqual(sorted([
      { file_id: BILL, use: { kind: 'mail_fact', label: 'Bill read from an email' } },
      { file_id: BILL, use: { kind: 'mail_fact', label: 'Bill read from an email' } },
      { file_id: STATEMENT, use: { kind: 'mail_fact', label: 'Statement read from an email' } },
      { file_id: PAYSLIP, use: { kind: 'mail_fact', label: 'Payslip or tax form read from an email' } },
    ]));
  });
});

describe('linkFileUses — the link table, the mailbox tables, contacts and work', () => {
  it("lists an email's attachment while Recued holds the email, and a contact's, a task's and a project's, by name", async () => {
    const db = database();
    const annotations = createAnnotationStore({ db, blobs: createBlobStore(join(scratchDir(), 'blobs')), now: () => NOW });
    const work = createCollectionTable({ db, platform: 'mail', slug: 'work' });
    const home = createCollectionTable({ db, platform: 'mail', slug: 'home' });
    const contacts = createContactStore(db);
    ensureWorkEntitySchema(db);
    const entities = createWorkEntityStore(db);
    autoRegisterRecuedBuiltinSources(entities);

    const email = (table: ReturnType<typeof createCollectionTable>, source_id: string, hot_fields: Record<string, unknown>): string => {
      const record_id = mailRecordIdForSource(source_id);
      table.upsert({ record_id, received_at: NOW, modified_at: NOW, hot_fields, size_bytes: 100, source_id });
      return record_id;
    };
    const INVOICE_MAIL = email(work, '<invoice-42@example.test>', { subject: 'Invoice  #42\n for March', from: 'billing@example.test' });
    const PHOTO_MAIL = email(home, '<photos@example.test>', { from: 'mum@example.test' });
    const PURGED_MAIL = email(work, '<old@example.test>', { subject: 'Old statement' });
    // The purge took the email's copy and left its link behind.
    expect(work.delete(PURGED_MAIL)).not.toBeNull();
    const attachment = (slug: string, mail: string): string => mailAttachmentFileId(scopedMailAttachmentSourceId(slug, mail, '2'));
    const INVOICE = attachment('work', INVOICE_MAIL), PHOTO = attachment('home', PHOTO_MAIL), PURGED = attachment('work', PURGED_MAIL);

    contacts.upsertManual({ email: 'ana@example.test', name: 'Ana Ruiz' }, NOW);
    const task = entities.writeTask({ source_id: 'recued.task', title: 'Renew the\n passport' }, NOW);
    const project = entities.writeProject({ source_id: 'recued.project', title: 'Kitchen remodel' }, NOW);
    const PASSPORT = fileId('1'), STRANGER = fileId('2'), SCAN = fileId('3'), PLAN = fileId('4'), VERSION = fileId('5');

    const link = (from_collection: string, from_id: string, to_collection: string, to_id: string) => annotations.link({
      from_collection, from_id, to_collection, to_id, role: ATTACHMENT_LINK_ROLE, authored_by_recipe_id: ATTACH_FILE_AUTHOR_ID,
    });
    await link('mail', INVOICE_MAIL, 'file', INVOICE);
    await link('mail', PHOTO_MAIL, 'file', PHOTO);
    await link('mail', PURGED_MAIL, 'file', PURGED);
    await link('contact', 'ana@example.test', 'file', PASSPORT);
    await link('contact', 'nobody@example.test', 'file', STRANGER);
    await link('task', task.id, 'file', SCAN);
    await link('project', project.id, 'file', PLAN);
    // Not a use: a file's link to another file, a link to something that is not a file, a non-file target.
    await link('file', PLAN, 'file', VERSION);
    await link('file', PASSPORT, 'contact', 'ana@example.test');
    await link('task', task.id, 'file', LOOKALIKES.remote);

    // As the composition.
    const source = linkFileUses({ db,
      contactName: (address) => contacts.get(address)?.name ?? undefined,
      entityTitle: (kind, id) => (kind === 'task' ? entities.readTask(id)?.title
        : kind === 'project' ? entities.readProject(id)?.title : undefined) ?? undefined });
    // Each email's link names the email, so a purge of that email's copy can leave its own links out.
    expect(await found(source)).toEqual(sorted([
      { file_id: INVOICE, use: { kind: 'linked', label: 'Email "Invoice #42 for March"' },
        email: { table: work.tableName, record_id: INVOICE_MAIL, received_at: NOW } },
      { file_id: PHOTO, use: { kind: 'linked', label: 'Email "with no subject"' },
        email: { table: home.tableName, record_id: PHOTO_MAIL, received_at: NOW } },
      { file_id: PASSPORT, use: { kind: 'linked', label: 'Contact Ana Ruiz' } },
      { file_id: STRANGER, use: { kind: 'linked', label: 'Contact nobody@example.test' } },
      { file_id: SCAN, use: { kind: 'linked', label: 'Task "Renew the passport"' } },
      { file_id: PLAN, use: { kind: 'linked', label: 'Project "Kitchen remodel"' } },
    ]));
  });
});

describe('assetFileUses — the work entity store', () => {
  it("lists a document an asset keeps details for, and a file a reading cites, by the asset's name", async () => {
    const db = database();
    ensureWorkEntitySchema(db);
    const work = createWorkEntityStore(db);
    autoRegisterRecuedBuiltinSources(work);
    const owner = { source_id: 'recued.asset', source: { kind: 'owner' as const, ref: 'owner' } };
    const MANUAL = fileId('1'), WARRANTY = fileId('2'), METER = fileId('3');
    work.writeAsset({ ...owner, name: 'Dishwasher',
      attributes: { document_details: { [MANUAL]: { purpose: 'Manual' }, [WARRANTY]: { purpose: 'Warranty', revision: '2' } } } }, NOW);
    work.writeAsset({ ...owner, name: 'Heat pump',
      readings: { watts: { value: 900, unit: 'W', as_of: NOW, evidence: [{ collection: 'file', id: METER }] } } }, NOW);
    work.writeAsset({ ...owner, name: 'Bicycle', attributes: { serial: LOOKALIKES.short, frame: LOOKALIKES.upper } }, NOW);

    // As the composition.
    expect(await found(assetFileUses({ listAssets: (query) => work.listAssets(query) }))).toEqual(sorted([
      { file_id: MANUAL, use: { kind: 'asset', label: 'Asset "Dishwasher"' } },
      { file_id: WARRANTY, use: { kind: 'asset', label: 'Asset "Dishwasher"' } },
      { file_id: METER, use: { kind: 'asset', label: 'Asset "Heat pump"' } },
    ]));
  });
});

/** A suggestion made from a document, as the asset document rules make one. */
const fromDocument = (key: string, title: string, file: string): ProactiveProposalInput => ({
  key, kind: 'close', title, explanation: 'A bound source reports a date. Open the attached document and confirm it.',
  payload: { asset_id: 'asset-1', rule_id: 'rule-1', on: '2027-01-31', evidence_file: file, proposal_class: 'document-close' },
  sources: [{ collection: 'file', id: file, field: 'dates.warranty_ends_on' }], subject: { collection: 'asset', id: 'asset-1' },
  confidence: 'medium', origin: 'pack',
});

describe('suggestionFileUses — the proactive proposal store', () => {
  /** The shape `situations/yours-service.ts` offers from a document: the file is the payload's `evidence_file`. */

  it('lists a file a suggestion still waiting for the owner was made from, and none an answered one was', async () => {
    const db = database();
    const proposals = createProactiveProposalStore(db);
    const WAITING = fileId('1'), ACCEPTED = fileId('2'), DISMISSED = fileId('3');
    proposals.ensure(fromDocument('document-close:1', 'Warranty  ends · evidence for Dishwasher', WAITING), NOW);
    const accepted = proposals.ensure(fromDocument('document-close:2', 'Accepted', ACCEPTED), NOW);
    proposals.save({ ...accepted, state: 'accepted', updated_at: NOW + 1 });
    const dismissed = proposals.ensure(fromDocument('document-close:3', 'Dismissed', DISMISSED), NOW);
    proposals.save({ ...dismissed, state: 'dismissed', updated_at: NOW + 1 });

    // As the composition.
    expect(await found(suggestionFileUses({ listProposed: (query) => proposals.list({ state: 'proposed', ...query }) }))).toEqual([
      { file_id: WAITING, use: { kind: 'suggestion', label: 'Suggestion "Warranty ends · evidence for Dishwasher"' } },
    ]);
  });
});

describe('recordsFileUses — the Records store', () => {
  const PHOTOS = { publisher: 'recued-core', pack_slug: 'job-photo-delivery' } as const;
  const binding = (action: RecordsExecutionBinding['action']): RecordsExecutionBinding => ({
    kind: 'core.records', action, entity: 'photo', owner: PHOTOS, pack_version: 1,
    storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64), operation_digest: `photos:${action}`,
  });

  it('lists a row whose string or text slot holds a file id, named by its pack and its kind', async () => {
    const db = database();
    db.pragma('foreign_keys = ON');
    const records = createRecordsStore(db, { now: () => NOW });
    records.installNamespace({ owner: PHOTOS, version: 1, storage_schema_hash: 'a'.repeat(64), declaration_hash: 'b'.repeat(64),
      artifact_digest: 'artifact:photos', schema: { decimal_scale: 4, entities: { photo: { kind: 'photo', fields: [
        { key: 'id', slot: 'pk', kind: 'id', required: true },
        { key: 'source_record_id', slot: 's1', kind: 'string', required: true },
        { key: 'filename', slot: 's2', kind: 'string', required: false },
        { key: 'notes', slot: 't1', kind: 'text', required: false }] } } },
      bindings: { create: binding('create') } });
    const save = (id: string, values: Record<string, unknown>): void => {
      records.execute({ binding: binding('create'), args: { id, values }, principal: 'owner' });
    };
    const KITCHEN = fileId('1'), PORCH = fileId('2');
    save('photo-1', { source_record_id: KITCHEN, filename: 'kitchen.jpg' });
    save('photo-2', { source_record_id: 'remote:drive:porch', filename: 'porch.jpg', notes: PORCH });
    // A slot whose string is not a file's id.
    save('photo-3', { source_record_id: 'not-a-file', filename: LOOKALIKES.remote, notes: LOOKALIKES.short });
    save('photo-4', { source_record_id: LOOKALIKES.upper });

    const named = recordsFileUses({ db, packName: (owner) => (owner.pack_slug === 'job-photo-delivery' ? 'Photos for clients' : null) });
    expect(await found(named)).toEqual(sorted([
      { file_id: KITCHEN, use: { kind: 'record', label: 'Records: Photos for clients · Photo' } },
      { file_id: PORCH, use: { kind: 'record', label: 'Records: Photos for clients · Photo' } },
    ]));
    // A pack with no name of its own goes by its slug, in words.
    expect((await found(recordsFileUses({ db }))).map((entry) => entry.use.label))
      .toEqual(['Records: Job photo delivery · Photo', 'Records: Job photo delivery · Photo']);
  });
});

describe('recipeTemplateFileUses — the recipe store', () => {
  const checkout = (template_file_ref: string) => ({
    version: 1 as const, stripe_connection_name: 'stripe-primary', success_url: 'https://owner.example/success',
    cancel_url: 'https://owner.example/cancel', expiry_window_ms: 30 * 60 * 1_000, template_file_ref,
  });

  it("lists the template a recipe's paid document is made from, by the recipe's name, and none of a block it refuses", async () => {
    const db = database();
    const recipes = recipeStore(db);
    const TAX = fileId('1'), UNNAMED = fileId('2');
    recipes.save(recipe('tax-summary', 'Paid tax summary', { paid_document_direct_checkout: checkout(TAX) }), 'local', 'inline', NOW);
    recipes.save(recipe('unnamed-doc', '', { paid_document_direct_checkout: checkout(UNNAMED) }), 'local', 'inline', NOW);
    recipes.save(recipe('plain', 'No paid document'), 'local', 'inline', NOW);
    recipes.save(recipe('short-ref', 'Short ref', { paid_document_direct_checkout: checkout(LOOKALIKES.short) }), 'local', 'inline', NOW);
    // A block with a key it does not know is refused whole ('invalid'), so it sells nothing.
    const extra = recipe('extra-key', 'Extra key');
    Object.assign(extra.metadata, { paid_document_direct_checkout: { ...checkout(fileId('3')), note: 'unknown' } });
    recipes.save(extra, 'local', 'inline', NOW);

    // As the composition.
    expect(await found(recipeTemplateFileUses({ ids: () => recipes.ids(), get: (id) => recipes.get(id) }))).toEqual(sorted([
      { file_id: TAX, use: { kind: 'recipe', label: 'Recipe "Paid tax summary": its document template' } },
      { file_id: UNNAMED, use: { kind: 'recipe', label: 'Recipe "unnamed-doc": its document template' } },
    ]));
  });
});

describe('downloadLinkFileUses — the reception schema', () => {
  // ⚠ RAW WRITES: a link is made only by `createFileDownloadLinks().create`, which needs a stored file version and
  // the server's pepper. The source reads this table alone, so each case writes its row into the table the
  // reception schema made.
  const link = (db: Database.Database, link_id: string, record_id: string, expires_at: number, revoked_at: number | null = null): void => {
    db.prepare(`INSERT INTO reception_file_download_link (link_id, request_id, input_hash, record_id, version_key, blob_hash,
      filename, version_saved_at, bearer_hmac, created_at, expires_at, revoked_at) VALUES (?, ?, 'input', ?, 'version', ?,
      'report.pdf', ?, ?, ?, ?, ?)`)
      .run(link_id, `request-${link_id}`, record_id, 'c'.repeat(64), NOW - DAY, Buffer.alloc(32), NOW - DAY, expires_at, revoked_at);
  };

  /** The table comes with download links' own schema (`ensureReceptionSchema`); a server built before that
   *  feature has none, and the source then finds nothing (the last block). */
  const hasDownloadLinks = (() => {
    const probe = new Database(':memory:');
    try { ensureReceptionSchema(probe); return !!probe.prepare("SELECT 1 FROM sqlite_master WHERE name = 'reception_file_download_link'").get(); }
    finally { probe.close(); }
  })();
  it.runIf(hasDownloadLinks)('lists a link someone may still open, and none revoked or expired', async () => {
    const db = database();
    ensureReceptionSchema(db);
    const DAY_LINK = fileId('1'), WEEK_LINK = fileId('2');
    link(db, 'link-day', DAY_LINK, NOW + DAY);
    link(db, 'link-week', WEEK_LINK, NOW + 7 * DAY);
    link(db, 'link-revoked', fileId('3'), NOW + DAY, NOW - 60_000);
    link(db, 'link-expired', fileId('4'), NOW - 1);
    link(db, 'link-ends-now', fileId('5'), NOW);
    link(db, 'link-not-a-file', LOOKALIKES.short, NOW + DAY);

    expect(await found(downloadLinkFileUses({ db, now: () => NOW }))).toEqual(sorted([
      { file_id: DAY_LINK, use: { kind: 'download_link', label: 'A download link someone can still open' } },
      { file_id: WEEK_LINK, use: { kind: 'download_link', label: 'A download link someone can still open' } },
    ]));
  });
});

describe('pausedRunFileUses — the gated action and checkpoint stores', () => {
  it("lists a file a run waiting for the owner's approval saved, blocking, and none a claimed or decided run's", async () => {
    const db = database();
    // As `serve/compose-storage-context.ts` builds both.
    const clock = createSqliteGatedActionChangeClock(db);
    const gated = createGatedActionStore(createSQLiteCollection<GatedActionRecord>(db, GATED_ACTION_TABLE), {
      compareAndSet: createSqliteGatedActionCompareAndSet(db), nextChangeSeq: clock.nextChangeSeq, changeClock: clock.snapshot,
    });
    const checkpoints = createCheckpointStore(createSQLiteCollection<Checkpoint>(db, 'checkpoints'));
    ensureCheckpointSchema(db);
    const hold = async (n: number, recipe_id: string, step_state: Record<string, unknown>, extra: Partial<Checkpoint> = {}) => {
      await checkpoints.write({ checkpoint_id: `cp-${n}`, run_id: `run-${n}`, recipe_id, gated_step_id: 'file-it', step_state,
        created_at: NOW + n, ...extra });
      return gated.createHeld({ run_id: `run-${n}`, recipe_id, gated_step_id: 'file-it', checkpoint_id: `cp-${n}` });
    };
    const DROP = fileId('1'), EVENT = fileId('2'), EDITED = fileId('3'), ORPHAN = fileId('4');
    await hold(1, 'drop-intake', { classify: { file_id: DROP, label: 'invoice' }, note: LOOKALIKES.short },
      { trigger_state: { event: { payload: { record_id: EVENT } } } });
    await checkpoints.setArgOverrides('cp-1', { arg_overrides: { attachment: EDITED } });
    await hold(2, 'gone-recipe', { pick: [ORPHAN] });
    // Approved and dispatching: the run took its file.
    const claimed = await hold(3, 'drop-intake', { classify: { file_id: fileId('5') } });
    expect((await gated.claimDispatch(claimed.action_ref, { checkpoint_id: 'cp-3', attempt_id: 'attempt-3' })).kind).toBe('claimed');
    // Denied: it will never run.
    const denied = await hold(4, 'drop-intake', { classify: { file_id: fileId('6') } });
    expect(await gated.finish(denied.action_ref, { status: 'denied', status_message: 'Denied by the owner.', result: null }))
      .toMatchObject({ status: 'denied' });
    // Waiting, but its checkpoint is gone: nothing is left to resume.
    await hold(5, 'drop-intake', { classify: { file_id: fileId('7') } });
    await checkpoints.delete('cp-5');

    const names = new Map([['drop-intake', 'Drop intake']]);
    const waiting = (file_id: string, name: string): FileUseFound =>
      ({ file_id, use: { kind: 'paused_run', label: `A run of "${name}" waiting for your approval`, blocks: true } });
    expect(await found(pausedRunFileUses({ gated, checkpoints, recipeName: (id) => names.get(id) }))).toEqual(sorted([
      waiting(DROP, 'Drop intake'), waiting(EVENT, 'Drop intake'), waiting(EDITED, 'Drop intake'), waiting(ORPHAN, 'gone-recipe'),
    ]));
  });
});

describe('⛔ what a first version missed, found against the real stores', () => {
  it("a held AI action's file: its frozen arguments are on the checkpoint's raw op, its step state empty", async () => {
    const db = database();
    const clock = createSqliteGatedActionChangeClock(db);
    const gated = createGatedActionStore(createSQLiteCollection<GatedActionRecord>(db, GATED_ACTION_TABLE), {
      compareAndSet: createSqliteGatedActionCompareAndSet(db), nextChangeSeq: clock.nextChangeSeq, changeClock: clock.snapshot,
    });
    const checkpoints = createCheckpointStore(createSQLiteCollection<Checkpoint>(db, 'checkpoints'));
    ensureCheckpointSchema(db);
    const ATTACHMENT = fileId('1');
    // As `raw-op-dispatch.ts` holds one: no recipe, the call's arguments frozen in `raw_op.op_args`.
    await checkpoints.write({ checkpoint_id: 'cp-raw', run_id: 'run-raw', step_state: {},
      preflight_context: { tool_slug: 'core.mail.send', connection_name: '', risk_tier: 'write' },
      raw_op: { op_id: 'core.mail.send', catalog_slug: 'mail-send', operation: 'core.mail.send', connection_name: '',
        op_args: { sender_mail_instance: 'work', to: ['client@example.test'], subject: 'Quote', body: 'Attached.', attachments: [ATTACHMENT] },
        execution_source: { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' }, risk_tier: 'write' },
      created_at: NOW });
    await gated.createHeld({ run_id: 'run-raw', gated_step_id: 'raw_op', checkpoint_id: 'cp-raw',
      ingredient_slug: 'mail-send', operation_id: 'core.mail.send', settlement_mode: 'returned_result' });
    expect(await found(pausedRunFileUses({ gated, checkpoints }))).toEqual([
      { file_id: ATTACHMENT, use: { kind: 'paused_run', label: 'An action waiting for your approval (Send an email)', blocks: true } },
    ]);
  });

  it('an asset or a suggestion past the first hundred: every page is read', async () => {
    const OLDEST = fileId('9');
    const assets = Array.from({ length: 1_250 }, (_, n) => ({ name: `Asset ${String(n)}`,
      attributes: n === 1_249 ? { document_details: { [OLDEST]: { purpose: 'Warranty' } } } : {}, readings: {}, observations: {} }));
    const pages: Array<{ offset: number; limit: number }> = [];
    const listAssets = (query: { offset: number; limit: number }) => { pages.push(query); return assets.slice(query.offset, query.offset + query.limit); };
    expect((await found(assetFileUses({ listAssets: listAssets as never }))).map((entry) => entry.file_id)).toEqual([OLDEST]);
    expect(pages.map((page) => page.offset)).toEqual([0, 500, 1_000]);
    const db = database();
    const proposals = createProactiveProposalStore(db);
    // The oldest made from the file: listed newest first, it is the last of 101.
    for (let n = 0; n < 101; n += 1) {
      proposals.ensure(fromDocument(`document-close:${String(n)}`, `Warranty ends · ${String(n)}`, n === 0 ? OLDEST : fileId('8')), NOW + n);
    }
    expect((await found(suggestionFileUses({ listProposed: (query) => proposals.list({ state: 'proposed', ...query }) })))
      .map((entry) => entry.file_id).filter((id) => id === OLDEST)).toEqual([OLDEST]);
  });
});

describe('a database where a store never ran', () => {
  it('every source that reads a table answers nothing, and throws nothing', async () => {
    const db = database();
    const open = vi.fn(async (): Promise<never> => { throw new Error('no draft to open'); });
    for (const source of [draftFileUses({ db, ownerId: 'realm', get: open }), reviewedSendFileUses({ db }), mailFactFileUses({ db }),
      linkFileUses({ db }), recordsFileUses({ db }), downloadLinkFileUses({ db })]) {
      expect(await found(source)).toEqual([]);
    }
    expect(open).not.toHaveBeenCalled();
  });
});
