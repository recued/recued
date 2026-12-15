import { createHmac, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DAY_MS, NOTE_PROCEDURE_RECIPIENT_LIMIT, RECEPTION_PROCEDURE_ACKNOWLEDGMENT_PATH, RpcError,
  canonicalizeEmail, isMailboxAddress, isNoteProcedureApprovalId, isProcedureNoteId,
  type NoteProcedureAcknowledgment, type NoteProcedureAcknowledgments, type NoteProcedureAcknowledgmentSend,
  type NoteProcedureRef, type NoteProcedureSnapshot,
} from '@recued/contracts';
import {
  createReceptionRecipientAccess, ensureRecipientVerificationSchema, isRecipientBrowserToken,
  openReceptionRecipient, sealReceptionRecipient, type ReceptionRecipient, type ReceptionRecipientMailer,
} from './reception-recipient-verification.js';
import type { NoteProcedureStore } from './storage/note-procedure-store.js';
import { generateEndpointId, verifyBearerSecret } from './ports/reception/token-primitives.js';
import { computeBearerHmac } from './ports/reception/server-secret-pepper.js';

const PURPOSE = 'procedure-acknowledgment';
const TABLE = 'reception_procedure_acknowledgment_link';
const REQUESTS = 'note_procedure_acknowledgment_request';
const LINK_ID = /^[A-Za-z0-9_-]{22}$/;
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const INVITE_WINDOW = 14 * DAY_MS;
type Delivery = NoteProcedureAcknowledgment['delivery'];
interface InviteRow {
  link_id: string;
  approval_id: string;
  note_id: string;
  recipient_sealed: string;
  bearer_hmac: Buffer;
  requested_at: number;
  acknowledged_at: number | null;
  expires_at: number;
  delivery: Delivery;
  attempt_id: string;
}

interface ProcedureMailer extends ReceptionRecipientMailer {
  senders(): NoteProcedureAcknowledgments['senders'];
  sendInvitation(recipient: ReceptionRecipient, url: string, attemptId: string, beforeDispatch: () => void): Promise<void>;
}

const bad = (message: string): never => { throw new RpcError('bad_request', message, 400); };
const changed = (message: string): never => { throw new RpcError('resource_changed', message, 409); };
const digest = (pepper: Buffer, domain: string, text: string) =>
  createHmac('sha256', pepper).update(`reception:${PURPOSE}-${domain}:v1\0`).update(text).digest('base64url');
const bearerFor = (id: string, pepper: Buffer) => digest(pepper, 'invite', id);

export function createProcedureAcknowledgments(deps: {
  db: Database.Database;
  procedures: Pick<NoteProcedureStore, 'review'>;
  mailer: ProcedureMailer;
  getPepper: () => Buffer;
  getShareBaseUrl: () => string;
  isPaused: () => boolean;
  now: () => number;
}) {
  const { db, procedures, mailer, getPepper, isPaused, now } = deps;
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${TABLE} (
      link_id TEXT PRIMARY KEY,
      approval_id TEXT NOT NULL REFERENCES data_note_procedure(approval_id) ON DELETE CASCADE,
      note_id TEXT NOT NULL,
      recipient_digest TEXT NOT NULL,
      recipient_sealed TEXT NOT NULL,
      bearer_hmac BLOB NOT NULL,
      requested_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      recipient_verified_at INTEGER,
      acknowledged_at INTEGER,
      delivery TEXT NOT NULL CHECK(delivery IN ('queued','sending','sent','failed','unconfirmed')),
      attempt_id TEXT NOT NULL,
      UNIQUE (approval_id, recipient_digest)
    );
    CREATE INDEX IF NOT EXISTS idx_procedure_acknowledgment_queue
      ON ${TABLE}(requested_at, link_id) WHERE delivery='queued';
    CREATE INDEX IF NOT EXISTS idx_procedure_acknowledgment_note ON ${TABLE}(note_id, approval_id);
    CREATE TABLE IF NOT EXISTS ${REQUESTS} (
      request_id TEXT PRIMARY KEY,
      approval_id TEXT NOT NULL REFERENCES data_note_procedure(approval_id) ON DELETE CASCADE,
      input_hash TEXT NOT NULL
    );
  `);
  ensureRecipientVerificationSchema(db, PURPOSE);
  const verification = createReceptionRecipientAccess(db, getPepper, now, PURPOSE);
  const byId = db.prepare<[string], InviteRow>(`SELECT * FROM ${TABLE} WHERE link_id=?`);
  const forApproval = db.prepare<[string], InviteRow>(`SELECT * FROM ${TABLE} WHERE approval_id=? ORDER BY requested_at, link_id`);
  const byDigest = db.prepare<[string, string], InviteRow>(`SELECT * FROM ${TABLE} WHERE approval_id=? AND recipient_digest=?`);
  const history = db.prepare<[string], NoteProcedureAcknowledgments['history'][number]>(`
    SELECT p.approval_id, p.approved_at, count(*) AS requested, count(r.acknowledged_at) AS acknowledged
      FROM ${TABLE} r JOIN data_note_procedure p ON p.approval_id=r.approval_id
      WHERE r.note_id=? GROUP BY p.approval_id ORDER BY p.approved_at DESC, p.approval_id`);
  const byRequest = db.prepare<[string], { input_hash: string }>(`SELECT input_hash FROM ${REQUESTS} WHERE request_id=?`);
  const saveRequest = db.prepare(`INSERT INTO ${REQUESTS} VALUES (?,?,?)`);
  const insert = db.prepare(`INSERT INTO ${TABLE}
    (link_id,approval_id,note_id,recipient_digest,recipient_sealed,bearer_hmac,requested_at,expires_at,delivery,attempt_id)
    VALUES (?,?,?,?,?,?,?,?,'queued',?)`);
  const requeue = db.prepare(`UPDATE ${TABLE}
    SET recipient_sealed=?, requested_at=?, expires_at=?, delivery='queued', attempt_id=? WHERE link_id=?`);
  const queued = db.prepare<[number], InviteRow>(`
    SELECT * FROM ${TABLE} WHERE delivery='queued' AND acknowledged_at IS NULL AND expires_at>?
      ORDER BY requested_at, link_id LIMIT 20`);
  const claim = db.prepare(`UPDATE ${TABLE} SET delivery='sending'
    WHERE link_id=? AND attempt_id=? AND delivery='queued' AND acknowledged_at IS NULL AND expires_at>?`);
  const finish = db.prepare(`UPDATE ${TABLE} SET delivery=? WHERE link_id=? AND attempt_id=? AND delivery='sending'`);
  const recover = db.prepare(`UPDATE ${TABLE} SET delivery='unconfirmed' WHERE delivery='sending'`);
  const confirm = db.prepare(`UPDATE ${TABLE} SET acknowledged_at=COALESCE(acknowledged_at,?) WHERE link_id=?`);

  const approval = (ref: NoteProcedureRef): NoteProcedureSnapshot => {
    if (!ref || !isProcedureNoteId(ref.note_id) || !isNoteProcedureApprovalId(ref.approval_id))
      return bad('Choose an approved procedure revision.');
    const snapshot = procedures.review({ note_id: ref.note_id, approval_id: ref.approval_id }, now()).approval;
    if (!snapshot) throw new RpcError('not_found', 'This approved procedure is unavailable.', 404);
    return snapshot;
  };
  const baseUrl = (): string | null => {
    try {
      const base = new URL(deps.getShareBaseUrl());
      return base.protocol === 'https:' || (base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
        ? base.origin : null;
    } catch {
      return null;
    }
  };
  const openRecipient = (row: InviteRow) => openReceptionRecipient(row.link_id, row.recipient_sealed, getPepper(), PURPOSE);
  const view = (snapshot: NoteProcedureSnapshot): NoteProcedureAcknowledgments => ({
    recipients: forApproval.all(snapshot.approval_id).map(row => {
      let email: string | null = null;
      try { email = openRecipient(row).email; } catch { /* An old key may no longer be available. */ }
      return { id: row.link_id, email, requested_at: row.requested_at, acknowledged_at: row.acknowledged_at,
        expires_at: row.expires_at, delivery: row.delivery };
    }),
    history: history.all(snapshot.note_id),
    senders: mailer.senders(),
    revision_state: snapshot.state,
    can_send: snapshot.state === 'current' && baseUrl() !== null,
  });
  const send = db.transaction((input: NoteProcedureAcknowledgmentSend, actor: string): NoteProcedureAcknowledgments => {
    const snapshot = approval(input);
    if (typeof input.request_id !== 'string' || !REQUEST_ID.test(input.request_id)
      || typeof input.sender !== 'string' || input.sender.length > 128 || !input.sender)
      return bad('Choose a sending mailbox and the recipients.');
    const entries = input.action === 'invite' ? input.emails : input.action === 'resend' ? input.ids : undefined;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > NOTE_PROCEDURE_RECIPIENT_LIMIT)
      return bad(`Choose between 1 and ${NOTE_PROCEDURE_RECIPIENT_LIMIT} recipients.`);
    const selected = Array.from(entries, entry => {
      if (typeof entry !== 'string') return bad('Choose valid recipients.');
      if (input.action === 'resend') {
        if (!LINK_ID.test(entry)) return bad('Choose valid pending requests.');
        return entry;
      }
      const email = entry.trim();
      if (!isMailboxAddress(email)) return bad('Enter one valid email address per recipient.');
      return canonicalizeEmail(email);
    }).sort();
    if (new Set(selected).size !== selected.length) return bad('Include each recipient once.');
    const pepper = getPepper();
    const hash = digest(pepper, 'request', JSON.stringify([actor, snapshot.approval_id, input.sender, input.action, selected]));
    const prior = byRequest.get(input.request_id);
    if (prior) {
      if (prior.input_hash !== hash) return changed('That send request changed. Review the recipients again.');
      return view(snapshot);
    }
    if (snapshot.state !== 'current') return changed('Approve the current procedure before sending requests.');
    if (!baseUrl()) return bad('Set up a secure Reception address before emailing requests.');
    const senderIdentity = mailer.senderIdentity(input.sender);
    if (!senderIdentity) return bad('Choose a connected mailbox that can send email.');
    const at = now();
    const expires = Math.min(snapshot.expires_at, at + INVITE_WINDOW);
    if (expires <= at) return changed('Review this procedure before sending requests.');
    const seal = (id: string, email: string) =>
      sealReceptionRecipient(id, { email, sender: input.sender, sender_identity: senderIdentity }, pepper, PURPOSE);
    if (input.action === 'invite') {
      if (forApproval.all(snapshot.approval_id).length + selected.length > NOTE_PROCEDURE_RECIPIENT_LIMIT)
        return bad(`This revision can have up to ${NOTE_PROCEDURE_RECIPIENT_LIMIT} recipients.`);
      for (const email of selected) {
        const recipientDigest = digest(pepper, 'email', email);
        if (byDigest.get(snapshot.approval_id, recipientDigest))
          return changed('A recipient already has a request for this revision. Select pending requests to resend.');
        const id = generateEndpointId();
        insert.run(id, snapshot.approval_id, snapshot.note_id, recipientDigest, seal(id, email),
          computeBearerHmac(bearerFor(id, pepper), pepper), at, expires, randomUUID());
      }
    } else {
      for (const id of selected) {
        const row = byId.get(id);
        if (!row || row.approval_id !== snapshot.approval_id || row.acknowledged_at !== null
          || (row.expires_at > at && (row.delivery === 'queued' || row.delivery === 'sending')))
          return changed('A request changed or is already sending. Refresh the pending list.');
        const secret = bearerFor(row.link_id, pepper);
        if (!verifyBearerSecret({ submitted_secret: secret, stored_hmac: row.bearer_hmac, pepper }))
          return changed('The original request is unavailable.');
        const recipient = openRecipient(row);
        requeue.run(seal(id, recipient.email), at, expires, randomUUID(), id);
      }
    }
    saveRequest.run(input.request_id, snapshot.approval_id, hash);
    return view(snapshot);
  }).immediate;

  const publicGrant = (id: string, bearer: string) => {
    if (!LINK_ID.test(id) || !isRecipientBrowserToken(bearer)) return undefined;
    const row = byId.get(id);
    if (!row || row.expires_at <= now()
      || !verifyBearerSecret({ submitted_secret: bearer, stored_hmac: row.bearer_hmac, pepper: getPepper() })) return undefined;
    try {
      return { row, snapshot: approval(row) };
    } catch {
      // A removed or replaced local note cannot supply the original revision.
      return undefined;
    }
  };
  const verified = (id: string, bearer: string, browser?: string) => {
    const grant = publicGrant(id, bearer);
    return grant && verification.authorized(id, browser) ? grant : undefined;
  };
  let delivering = false;
  let recovered = false;

  return {
    list: (ref: NoteProcedureRef) => view(approval(ref)),
    send,
    recipientState(id: string, bearer: string, browser: string) {
      return publicGrant(id, bearer) ? { waiting: verification.waiting(id, browser) } : undefined;
    },
    async requestCode(id: string, bearer: string, browser: string) {
      const grant = publicGrant(id, bearer);
      if (!grant || isPaused()) return undefined;
      const recipient = openRecipient(grant.row);
      if (mailer.senderIdentity(recipient.sender) !== recipient.sender_identity) return undefined;
      const issued = verification.issue(grant.row, browser);
      if (!issued || 'retryAfter' in issued) return issued;
      try {
        await mailer.sendCode(recipient, issued.code, () => {
          if (isPaused() || !publicGrant(id, bearer) || !verification.canDispatch(id, browser, issued.code)
            || mailer.senderIdentity(recipient.sender) !== recipient.sender_identity)
            throw new RpcError('resource_changed', 'This verification request changed.', 409);
        });
        return { deliveryConfirmed: true };
      } catch {
        return { deliveryConfirmed: false };
      }
    },
    verifyCode(id: string, bearer: string, browser: string, code: string) {
      const grant = publicGrant(id, bearer);
      return grant && !isPaused() ? verification.verify(grant.row, browser, code) : undefined;
    },
    readPublic(id: string, bearer: string, browser?: string) {
      const grant = verified(id, bearer, browser);
      return grant ? { snapshot: grant.snapshot, acknowledged_at: grant.row.acknowledged_at } : undefined;
    },
    acknowledge: db.transaction((id: string, bearer: string, browser: string) => {
      const grant = verified(id, bearer, browser);
      if (!grant || isPaused()) return undefined;
      const at = grant.row.acknowledged_at ?? now();
      confirm.run(at, id);
      return at;
    }).immediate,
    async deliver() {
      if (delivering || isPaused()) return;
      delivering = true;
      try {
        if (!recovered) { recover.run(); recovered = true; }
        for (const row of queued.all(now())) {
          if (isPaused()) return;
          if (claim.run(row.link_id, row.attempt_id, now()).changes !== 1) continue;
          try {
            const recipient = openRecipient(row);
            const secret = bearerFor(row.link_id, getPepper());
            const base = baseUrl();
            const current = () => {
              const grant = publicGrant(row.link_id, secret);
              return !isPaused() && grant?.row.acknowledged_at === null && grant.row.attempt_id === row.attempt_id
                && grant.row.delivery === 'sending' && grant.snapshot.state === 'current'
                && mailer.senderIdentity(recipient.sender) === recipient.sender_identity && base === baseUrl();
            };
            if (!base || !current()) {
              finish.run('failed', row.link_id, row.attempt_id);
              continue;
            }
            const url = `${base}${RECEPTION_PROCEDURE_ACKNOWLEDGMENT_PATH}/${row.link_id}?t=${secret}`;
            await mailer.sendInvitation(recipient, url, row.attempt_id, () => {
              if (!current()) throw new RpcError('resource_changed', 'This acknowledgment request changed.', 409);
            });
            finish.run('sent', row.link_id, row.attempt_id);
          } catch {
            // A provider may have accepted the message before the response was lost.
            finish.run('unconfirmed', row.link_id, row.attempt_id);
          }
        }
      } finally {
        delivering = false;
      }
    },
  };
}

export type ProcedureAcknowledgments = ReturnType<typeof createProcedureAcknowledgments>;
