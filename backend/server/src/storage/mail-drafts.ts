/** Encrypted local drafts with per-origin ownership and revision CAS. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { RpcError, readStoredMailDraftContent, parseMailDraftCreate, parseMailDraftUpdate, parseMailDraftDelete,
  parseMailDraftGet, parseMailDraftList, normalizeMailReplyMessageId, canonicalizeEmail, parseAddress,
  type MailDraft, type MailDraftSource, type MailDraftSummary } from '@recued/contracts';
import type { PreapprovalCodec } from './preapproval-codec.js';
import { initializePreapprovalLifecycle, synchronizePreapprovalIdentity } from './preapproval-lifecycle.js';
import { preapprovalHash } from '../preapproval-invocations.js';
import type { PreapprovalDependency } from '../preapproval-model.js';

/** Host-derived principal. The owner can manage drafts from every contract;
 * contract callers can access only their own drafts. Never a wire argument. */
export interface MailDraftPrincipal {
  owner_id: string; contract_id: string | null;
  validate(): void;
}
interface Row {
  draft_id: string; incarnation: string; revision: number; owner_id: string; contract_id: string | null;
  principal: string; idempotency_key: string; request_hash: string; content_hash: string; ciphertext: string | null;
  created_at: number; updated_at: number; deleted_at: number | null;
  /** D-264 — the provider-side id of the last successful export of this draft,
   *  or NULL. Handed back as `prior` on a re-export so the mailbox is updated
   *  rather than accumulating copies. */
  mailbox_copy_id: string | null;
  /** D-264 — the mail instance that id belongs to.
   *
   *  ⛔ A provider id is only meaningful inside the account that issued it. The
   *  draft's `sender_mail_instance` is editable, so a draft saved to mailbox
   *  A and then re-pointed at B would otherwise hand A's id to B, where it can
   *  name an unrelated message. Stored and compared, never assumed. */
  mailbox_copy_instance: string | null;
  /** When an email written from this draft last went out, and the revision it was written from. NULL = never. */
  sent_at: number | null; sent_revision: number | null;
  /** The run last started to send it, and the revision that email is written from. A run keeps its id while it waits
   *  for the owner's yes and through a restart, so its email finds this draft whenever it goes out. */
  send_run_id: string | null; send_revision: number | null;
}
/** An email that has gone out, as far as a draft can be told by it. */
export interface SentDraftEmail {
  /** Everybody it went to: To, Cc and Bcc. */
  recipients: readonly string[];
  /** The hash of a draft that holds exactly this email, or null when no draft could. */
  content_hash: string | null;
  sent_at: number;
}
const missing = (): never => { throw new RpcError('mail_draft_not_found', 'The saved draft is unavailable.', 404); };
const stale = (): never => { throw new RpcError('mail_draft_stale', 'The draft changed. Reload before saving or scheduling.', 409); };
export const createMailDraftStore = (db: Database.Database, codec: PreapprovalCodec, now: () => number = Date.now) => {
  initializePreapprovalLifecycle(db);
  db.exec(`CREATE TABLE IF NOT EXISTS mail_drafts (
    draft_id TEXT PRIMARY KEY, incarnation TEXT NOT NULL, revision INTEGER NOT NULL,
    owner_id TEXT NOT NULL, contract_id TEXT, principal TEXT NOT NULL, idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL, content_hash TEXT NOT NULL, ciphertext TEXT, created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, deleted_at INTEGER, UNIQUE(principal,idempotency_key))`);
  // D-264 — additive, nullable, migrated in place. `CREATE TABLE IF NOT EXISTS`
  // is a no-op on a database that already has this table, so a shipped server
  // needs the ALTER to ever see the column. Nullable with no default: a draft
  // that has never been exported has no provider id, and `NULL` says exactly
  // that where `''` would be a value the re-export path had to special-case.
  {
    const columns = (db.prepare('PRAGMA table_info(mail_drafts)').all() as Array<{ name: string }>)
      .map((column) => column.name);
    for (const [name, type] of [['mailbox_copy_id', 'TEXT'], ['mailbox_copy_instance', 'TEXT'],
      ['sent_at', 'INTEGER'], ['sent_revision', 'INTEGER'], ['send_run_id', 'TEXT'], ['send_revision', 'INTEGER']] as const) {
      if (!columns.includes(name)) db.exec(`ALTER TABLE mail_drafts ADD COLUMN ${name} ${type}`);
    }
  }
  const principalKey = (principal: Pick<MailDraftPrincipal, 'owner_id' | 'contract_id'>): string => preapprovalHash([principal.owner_id, principal.contract_id]);
  const authorize = (principal: MailDraftPrincipal): void => { codec.assertUnlocked(); principal.validate(); };
  const read = (id: string, principal: MailDraftPrincipal): Row => {
    authorize(principal);
    const row = db.prepare('SELECT * FROM mail_drafts WHERE draft_id=?').get(id) as Row | undefined;
    if (!row || row.deleted_at !== null || row.owner_id !== principal.owner_id
      || (principal.contract_id !== null && row.contract_id !== principal.contract_id)) return missing();
    return row;
  };
  const pin = (row: Row): PreapprovalDependency => {
    const identity = synchronizePreapprovalIdentity(db, 'mail_draft', row.draft_id,
      { incarnation: row.incarnation, revision: row.revision, content_hash: row.content_hash, contract_id: row.contract_id })!;
    return { kind: identity.kind, key: identity.key, incarnation: identity.incarnation, revision: identity.revision,
      content_hash: identity.content_hash, until_phase: 'decision' };
  };
  const insert = (ownerId: string, contractId: string | null, key: string, hash: string, ciphertext: string): string => {
    const timestamp = now();
    const row: Row = { draft_id: `mad_${randomUUID()}`, incarnation: randomUUID(), revision: 1,
      owner_id: ownerId, contract_id: contractId, principal: principalKey({ owner_id: ownerId, contract_id: contractId }),
      idempotency_key: key, request_hash: hash, content_hash: hash, ciphertext,
      created_at: timestamp, updated_at: timestamp, deleted_at: null,
      mailbox_copy_id: null, mailbox_copy_instance: null, sent_at: null, sent_revision: null, send_run_id: null, send_revision: null };
    db.prepare(`INSERT INTO mail_drafts (draft_id,incarnation,revision,owner_id,contract_id,principal,
      idempotency_key,request_hash,content_hash,ciphertext,created_at,updated_at,deleted_at,mailbox_copy_id,mailbox_copy_instance)
      VALUES(@draft_id,@incarnation,@revision,@owner_id,@contract_id,@principal,
      @idempotency_key,@request_hash,@content_hash,@ciphertext,@created_at,@updated_at,@deleted_at,@mailbox_copy_id,@mailbox_copy_instance)`).run(row);
    pin(row);
    return row.draft_id;
  };
  const get = async (raw: unknown, principal: MailDraftPrincipal): Promise<MailDraft> => {
    const { draft_id } = parseMailDraftGet(raw); const row = read(draft_id, principal);
    // As it was saved: a recipient rule newer than the draft must not lock the owner out of it.
    const content = readStoredMailDraftContent(await codec.open(row.ciphertext!));
    const fresh = read(draft_id, principal);
    if (fresh.revision !== row.revision || fresh.incarnation !== row.incarnation || preapprovalHash(content) !== row.content_hash) stale();
    const source = /^mail-follow-up:(mfw_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(row.idempotency_key);
    const replacement = /^mail-follow-up-replacement:(mfw_[0-9a-f-]{36}):[0-9a-f-]{36}$/.exec(row.idempotency_key);
    return { draft_id, incarnation: row.incarnation, revision: row.revision, content,
      sent: fresh.sent_at === null ? null : { at: new Date(fresh.sent_at).toISOString(), revision: fresh.sent_revision! },
      ...(replacement ? { reply_watch_id: replacement[1]!, delivery_replacement: true as const } : {}), ...(source ? { reply_watch_id: source[1]! } : {}),
      origin_contract_id: row.contract_id, created_at: row.created_at, updated_at: row.updated_at };
  };
  return {
    get,
    /** Read through the same ownership, revision and content checks as get/update. No dependency is pinned by a preview. */
    contentForUpdate(draftId: string, revision: number, principal: MailDraftPrincipal) {
      const row = read(draftId, principal);
      if (row.revision !== revision || !codec.openSync) return undefined;
      const content = readStoredMailDraftContent(codec.openSync(row.ciphertext!));
      return preapprovalHash(content) === row.content_hash ? content : undefined;
    },
    /** D-264 — the provider id of this draft's last export INTO `instance`, or
     *  `null` when it was never exported there.
     *
     *  ⛔ Scoped on purpose. A caller that asked "what id does this draft have"
     *  without naming the account would get A's id for a draft now pointed at B,
     *  and B would resolve it against its own mailbox. The instance is part of
     *  the question, so it is part of the signature. */
    mailboxCopyId(draftId: string, instance: string, principal: MailDraftPrincipal): string | null {
      const row = read(draftId, principal);
      return row.mailbox_copy_instance === instance ? row.mailbox_copy_id : null;
    },
    /** D-264 — record what the provider returned.
     *
     *  ⛔ Its own column, NOT a field on the content. The content hash is pinned
     *  as a pre-approval dependency (`pin` above); folding an export id into it
     *  would bump the revision and invalidate a pending review of the SAME
     *  message, because the message did not change — only where a copy of it now
     *  lives. So this write touches neither `revision` nor `content_hash`, and a
     *  reviewed draft survives being exported. */
    /** Returns the id this export SUPERSEDED, or `null` when it did not
     *  supersede one — including when a concurrent export won the race.
     *
     *  ⚠ Compare-and-set on `expected`, not a blind UPDATE. Two authorized
     *  callers exporting the same draft concurrently both read a `null` prior,
     *  both create a mailbox copy, and a blind write would let the second
     *  silently overwrite the first's id — leaving one copy untracked in the
     *  owner's mailbox forever, with neither result mentioning it. The loser now
     *  learns it lost and can say so. */
    recordMailboxCopy(
      draftId: string, instance: string, sourceId: string,
      expected: string | null, principal: MailDraftPrincipal,
    ): { recorded: boolean } {
      const row = read(draftId, principal);
      const result = expected === null
        ? db.prepare(`UPDATE mail_drafts SET mailbox_copy_id=?, mailbox_copy_instance=?, updated_at=?
            WHERE draft_id=? AND mailbox_copy_id IS NULL`)
          .run(sourceId, instance, now(), row.draft_id)
        : db.prepare(`UPDATE mail_drafts SET mailbox_copy_id=?, mailbox_copy_instance=?, updated_at=?
            WHERE draft_id=? AND mailbox_copy_id=? AND mailbox_copy_instance=?`)
          .run(sourceId, instance, now(), row.draft_id, expected, instance);
      return { recorded: result.changes > 0 };
    },
    /** Host only, before a run starts that sends an email written from this draft.
     *  ⛔ Like the mailbox copy above, neither this nor `markSent` touches `revision` or `content_hash`: the message did
     *  not change, so a review of it stands. Nor `updated_at`, which the owner reads as "Edited". */
    bindSend(runId: string, source: MailDraftSource, ownerId: string): void {
      db.prepare('UPDATE mail_drafts SET send_run_id=?, send_revision=? WHERE draft_id=? AND owner_id=? AND deleted_at IS NULL')
        .run(runId, source.revision, source.draft_id, ownerId);
    },
    /** Host only, once an email has gone out: marks the draft it was written from, and any draft that holds exactly this
     *  email, whoever sent it.
     *  ⛔ A draft counts as sent only when the email went to everyone its To names. The owner can open the draft to Tom,
     *  put Dana in its place and send that: "Sent" on the draft would say that Tom has it. */
    async markSent(email: SentDraftEmail, from: { run_id?: string; source?: MailDraftSource }, ownerId: string): Promise<void> {
      codec.assertUnlocked();
      const rows = db.prepare(`SELECT * FROM mail_drafts WHERE owner_id=? AND deleted_at IS NULL
        AND (content_hash=? OR draft_id=? OR send_run_id=?)`)
        .all(ownerId, email.content_hash, from.source?.draft_id ?? null, from.run_id ?? null) as Row[];
      const address = (raw: string): string => canonicalizeEmail(parseAddress(raw)?.email ?? '');
      const reached = new Set(email.recipients.map(address).filter(Boolean));
      for (const row of rows) {
        const whole = row.content_hash === email.content_hash;
        if (!whole && !readStoredMailDraftContent(await codec.open(row.ciphertext!)).to.every(to => reached.has(address(to)))) continue;
        const revision = whole ? row.revision : row.draft_id === from.source?.draft_id ? from.source.revision : row.send_revision;
        db.prepare(`UPDATE mail_drafts SET sent_at=?, sent_revision=?, send_run_id=NULL, send_revision=NULL
          WHERE draft_id=? AND deleted_at IS NULL`).run(email.sent_at, revision, row.draft_id);
      }
    },
    assertRevision(draftId: string, revision: number, principal: MailDraftPrincipal): PreapprovalDependency {
      const row = read(draftId, principal); if (row.revision !== revision) stale();
      return db.transaction(() => pin(row)).immediate();
    },
    async prepareUndoRestore(draft: MailDraft, ownerId: string): Promise<() => string> {
      const hash = preapprovalHash(draft.content);
      const ciphertext = await codec.seal(draft.content);
      return () => {
        if (!db.inTransaction) throw new Error('Draft restoration must commit with cancellation.');
        codec.assertUnlocked();
        const original = db.prepare(`SELECT 1 FROM mail_drafts WHERE draft_id=? AND owner_id=?
          AND incarnation=? AND revision=? AND content_hash=? AND deleted_at IS NULL`)
          .get(draft.draft_id, ownerId, draft.incarnation, draft.revision, hash);
        return original ? draft.draft_id : insert(ownerId, null, randomUUID(), hash, ciphertext);
      };
    },
    async create(raw: unknown, principal: MailDraftPrincipal): Promise<MailDraft> {
      const request = parseMailDraftCreate(raw); authorize(principal);
      const key = principalKey(principal); const hash = preapprovalHash(request.content);
      const prior = (): Row | undefined => db.prepare('SELECT * FROM mail_drafts WHERE principal=? AND idempotency_key=?')
        .get(key, request.idempotency_key) as Row | undefined;
      const reuse = (row: Row): string => {
        if (row.request_hash !== hash) throw new RpcError('mail_draft_conflict', 'Use a new save request key for different content.', 409);
        return row.draft_id;
      };
      const existing = prior(); if (existing) return get({ draft_id: reuse(existing) }, principal);
      const ciphertext = await codec.seal(request.content);
      const id = db.transaction(() => {
        authorize(principal); const concurrent = prior(); if (concurrent) return reuse(concurrent);
        return insert(principal.owner_id, principal.contract_id, request.idempotency_key, hash, ciphertext);
      }).immediate();
      return get({ draft_id: id }, principal);
    },
    async update(raw: unknown, principal: MailDraftPrincipal): Promise<MailDraft> {
      const request = parseMailDraftUpdate(raw); const current = read(request.draft_id, principal);
      if (current.revision !== request.expected_revision) stale();
      const ciphertext = await codec.seal(request.content); const hash = preapprovalHash(request.content);
      db.transaction(() => {
        const row = read(request.draft_id, principal); if (row.revision !== request.expected_revision || row.incarnation !== current.incarnation) stale();
        db.prepare('UPDATE mail_drafts SET revision=revision+1, content_hash=?, ciphertext=?, updated_at=? WHERE draft_id=? AND revision=?')
          .run(hash, ciphertext, now(), row.draft_id, row.revision);
        pin(read(request.draft_id, principal));
      }).immediate();
      return get({ draft_id: request.draft_id }, principal);
    },
    delete(raw: unknown, principal: MailDraftPrincipal): { deleted: true } {
      const request = parseMailDraftDelete(raw);
      return db.transaction(() => {
        const row = read(request.draft_id, principal); if (row.revision !== request.expected_revision) stale();
        synchronizePreapprovalIdentity(db, 'mail_draft', row.draft_id, null);
        db.prepare('UPDATE mail_drafts SET deleted_at=?, updated_at=?, revision=revision+1, ciphertext=NULL WHERE draft_id=?')
          .run(now(), now(), row.draft_id);
        return { deleted: true as const };
      }).immediate();
    },
    async list(raw: unknown, principal: MailDraftPrincipal): Promise<{ drafts: MailDraftSummary[]; next_cursor: string | null }> {
      const { cursor, limit, query, sender_mail_instance, in_reply_to } = parseMailDraftList(raw); authorize(principal);
      const fold = (text: string): string => text.normalize('NFKC').toLowerCase();
      const term = fold(query);
      // Subjects and recipients stay encrypted. Bound each scan and advance
      // past examined nonmatches too; an empty page can still have a cursor.
      const scanLimit = term || sender_mail_instance ? 100 : limit;
      const rows = db.prepare(`SELECT draft_id FROM mail_drafts WHERE deleted_at IS NULL AND owner_id=?
        AND (? IS NULL OR contract_id=?) AND draft_id > ? ORDER BY draft_id LIMIT ?`)
        .all(principal.owner_id, principal.contract_id, principal.contract_id, cursor, scanLimit + 1) as Array<{ draft_id: string }>;
      const drafts: MailDraftSummary[] = [];
      let examined = 0;
      for (const row of rows.slice(0, scanLimit)) {
        const { content, ...draft } = await get({ draft_id: row.draft_id }, principal);
        examined++;
        const to = content.to, cc = content.cc as string[] | undefined, bcc = content.bcc as string[] | undefined;
        if (sender_mail_instance && content.sender_mail_instance !== sender_mail_instance) continue;
        if (in_reply_to && normalizeMailReplyMessageId(content.in_reply_to) !== in_reply_to) continue;
        if (term && ![content.subject, ...to, ...(cc ?? []), ...(bcc ?? [])].some(text => fold(text).includes(term))) continue;
        drafts.push({ ...draft, subject: content.subject, sender_mail_instance: content.sender_mail_instance,
          to, ...(cc ? { cc } : {}), ...(bcc ? { bcc } : {}) });
        if (drafts.length === limit) break;
      }
      // A later decrypt may yield to a revoke, delete or edit of an earlier
      // match. Confirm returned identities again before exposing their labels.
      authorize(principal);
      for (const draft of drafts) {
        const current = read(draft.draft_id, principal);
        if (current.revision !== draft.revision || current.incarnation !== draft.incarnation) stale();
      }
      return { drafts, next_cursor: rows.length > examined ? rows[examined - 1]!.draft_id : null };
    },
  };
};
export type MailDraftStore = ReturnType<typeof createMailDraftStore>;
