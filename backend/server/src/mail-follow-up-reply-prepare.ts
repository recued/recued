/** D-408 slice 4 — a reply watch that prepares the answer in the thread's Chat.
 *
 *  The owner turns it on per watch (`prepare_in_chat`). When a recipient replies, one read-only turn runs in that
 *  thread's Chat with the reply attached: it reads the thread and proposes an answer, which the owner can save as a
 *  reply draft. It cannot save, send or change anything (the owner's ruling: read and propose only), and the reply's
 *  text reaches the model only as the email it reads. Then an alert links to that Chat and names that reply by its ids,
 *  so the owner's Telegram or Slack reply to the alert reads the same email (slice 7b), as slice 8's alert does.
 *
 *  Each watch is prepared once, claimed before the turn is sent. Nothing runs while the server is paused or locked, or
 *  once the paired owner who turned it on is revoked. The alert waits out quiet hours; the preparation does not. */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { MailFollowUp, ReminderMailReference } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type { MailFollowUpService } from './mail-follow-up-service.js';
import { handleSend, type ChatRpcDeps } from './chat-handler.js';
import { STOP_GRACE_MS, settleWithin } from './lifecycle/settle-within.js';

type PreparationState = 'claimed' | 'sent' | 'answered' | 'notified' | 'skipped' | 'failed';
interface Preparation {
  watch_id: string; reply_key: string; state: PreparationState; chat_session_id: string | null; turn_id: string | null;
  created_at: number; updated_at: number;
  /** The reply the turn reads, kept when it is claimed, for the alert. Null on one claimed by 26.11.28, which kept none. */
  reply_slug: string | null; reply_record_id: string | null;
}
/** A turn still unanswered after this is given up: the owner was told about the reply by its own alert, if wanted. */
export const MAIL_REPLY_PREPARE_ANSWER_MAX_MS = 60 * 60 * 1000;
/** At most this many new turns start per pass, so a burst of replies cannot run many models at once. */
const STARTS_PER_PASS = 3;

export const MAIL_REPLY_PREPARE_MESSAGE = 'A reply arrived in this conversation. Read it and propose my answer for me to review.'
  + ' (Started by the reply watch I set to prepare replies in Chat.)';

/** The preparation's turn: the thread's Chat (made if Mail linked it but it was never opened), through the same
 *  `chat.send` path the owner's messages take, READ-ONLY, with the reply attached so the turn reads it first. */
export const sendReplyPreparationTurn = async (
  chat: ChatRpcDeps, args: { session_id: string; title: string; message: string; reply: ReminderMailReference }, now = Date.now,
): Promise<{ turn_id: string }> => {
  if (!chat.store.getSession(args.session_id)) chat.store.createSession({ id: args.session_id, title: args.title, now: now() });
  const accepted = await handleSend(chat, { session_id: args.session_id, message: args.message, picker_state: { current: 'self' },
    read_only: true, mail_refs: [{ slug: args.reply.slug, record_id: args.reply.record_id }] });
  return { turn_id: accepted.turn_id };
};

export const createMailFollowUpReplyPrepareStore = (db: Database.Database) => {
  db.exec(`CREATE TABLE IF NOT EXISTS mail_follow_up_reply_preparations (
    watch_id TEXT PRIMARY KEY REFERENCES mail_follow_ups(id) ON DELETE CASCADE,
    reply_key TEXT NOT NULL, state TEXT NOT NULL, chat_session_id TEXT, turn_id TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, reply_slug TEXT, reply_record_id TEXT
  )`);
  // 26.11.28 made the table without the reply's ids. Added last, as above, so an upgraded table is a new one's.
  const columns = new Set((db.prepare('PRAGMA table_info(mail_follow_up_reply_preparations)').all() as { name: string }[])
    .map(column => column.name));
  for (const column of ['reply_slug', 'reply_record_id']) {
    if (!columns.has(column)) db.exec(`ALTER TABLE mail_follow_up_reply_preparations ADD COLUMN ${column} TEXT`);
  }
  const get = (id: string) => db.prepare('SELECT * FROM mail_follow_up_reply_preparations WHERE watch_id=?').get(id) as Preparation | undefined;
  return {
    get,
    /** Replied watches set to prepare that have no preparation yet. */
    candidates(): string[] {
      return (db.prepare(`SELECT w.id FROM mail_follow_ups w LEFT JOIN mail_follow_up_reply_preparations p ON p.watch_id=w.id
        WHERE w.state='replied' AND w.prepare_in_chat=1 AND p.watch_id IS NULL ORDER BY w.updated_at,w.id`).all() as { id: string }[])
        .map(row => row.id);
    },
    pending(): Preparation[] {
      return db.prepare(`SELECT * FROM mail_follow_up_reply_preparations WHERE state IN ('sent','answered') ORDER BY updated_at,watch_id`)
        .all() as Preparation[];
    },
    /** Once per watch: false when another pass already claimed it. Keeps the reply the turn will read, for its alert. */
    claim(watchId: string, replyKey: string, at: number, reply: Pick<ReminderMailReference, 'slug' | 'record_id'>): boolean {
      return db.prepare(`INSERT OR IGNORE INTO mail_follow_up_reply_preparations
        (watch_id,reply_key,state,created_at,updated_at,reply_slug,reply_record_id) VALUES (?,?,'claimed',?,?,?,?)`)
        .run(watchId, replyKey, at, at, reply.slug, reply.record_id).changes === 1;
    },
    set(watchId: string, state: PreparationState, at: number, fields: { chat_session_id?: string; turn_id?: string } = {}): void {
      db.prepare(`UPDATE mail_follow_up_reply_preparations SET state=?, updated_at=?,
        chat_session_id=COALESCE(?, chat_session_id), turn_id=COALESCE(?, turn_id) WHERE watch_id=?`)
        .run(state, at, fields.chat_session_id ?? null, fields.turn_id ?? null, watchId);
    },
  };
};
export type MailFollowUpReplyPrepareStore = ReturnType<typeof createMailFollowUpReplyPrepareStore>;

export const replyPreparationKey = (watch: MailFollowUp): string =>
  createHash('sha256').update(JSON.stringify([watch.id, watch.reply_ref ?? null])).digest('hex');

const alert = (chatSessionId: string, reply: { slug: string; record_id: string } | null, base?: string | null): NotificationMessage => {
  const hash = `#chat/session/${encodeURIComponent(chatSessionId)}`;
  return { title: 'Reply ready to review',
    text: 'A recipient replied to your watched email. Chat read the reply and proposed an answer. Nothing was sent.',
    ...(base ? { link_url: base.replace(/\/+$/, '') + '/' + hash } : {}),
    // Slice 7b: the owner's Telegram or Slack reply to this alert reads that email.
    ...(reply ? { mail_ref: { slug: reply.slug, record_id: reply.record_id } } : {}) };
};

export const createMailFollowUpReplyPrepareRuntime = (deps: {
  store: MailFollowUpReplyPrepareStore;
  service: Pick<MailFollowUpService, 'check' | 'replyGuard'>;
  /** Checks the paired owner who turned preparing on is still paired; the returned check runs again before sending. */
  validateOwner(watch: MailFollowUp): Promise<() => void>;
  /** The reply's thread Chat (linked if the thread has none yet). Null: the reply cannot be followed to a Chat. */
  threadChat(reply: ReminderMailReference): Promise<{ chat_session_id: string; title: string } | null>;
  /** Start the read-only turn with the reply attached. */
  send(args: { session_id: string; title: string; message: string; reply: ReminderMailReference }): Promise<{ turn_id: string }>;
  /** Whether the turn has an answer with text. */
  answered(sessionId: string, turnId: string): Promise<boolean>;
  /** D-410 slice 3 — an AI automation works the reply's thread: the preparation stands down, never to start (§7, §15.4).
   *  Absent ⇒ none does. */
  threadHeld?(reply: ReminderMailReference): boolean;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  canRun?: () => boolean; isQuiet(at: number): boolean;
  getPublicBaseUrl?: () => string | null; now?: () => number; intervalMs?: number;
}) => {
  const now = deps.now ?? Date.now;
  let stopped = false, timer: ReturnType<typeof setInterval> | undefined, running: Promise<void> | undefined;
  const available = () => !stopped && deps.canRun?.() !== false;

  const start = async (id: string): Promise<boolean> => {
    let watch = await deps.service.check(id);
    if (!available() || !watch.prepare_in_chat || watch.state !== 'replied') return false;
    const authorized = await deps.validateOwner(watch);
    let reply: ReminderMailReference;
    try { const guard = await deps.service.replyGuard(id); ({ watch, mail_ref: reply } = guard()); }
    catch { return false; } // A reply that cannot be confirmed is never handed to a model.
    if (!available() || !deps.store.claim(id, replyPreparationKey(watch), now(), reply)) return false;
    try {
      if (deps.threadHeld?.(reply) === true) { deps.store.set(id, 'skipped', now()); return false; }
      const chat = await deps.threadChat(reply);
      if (!chat) { deps.store.set(id, 'skipped', now()); return false; }
      authorized();
      if (!available()) { deps.store.set(id, 'skipped', now()); return false; }
      const { turn_id } = await deps.send({ session_id: chat.chat_session_id, title: chat.title, message: MAIL_REPLY_PREPARE_MESSAGE, reply });
      deps.store.set(id, 'sent', now(), { chat_session_id: chat.chat_session_id, turn_id });
      return true;
    } catch {
      // Claimed and not sent: never retried, so a failure cannot start a second turn later.
      deps.store.set(id, 'failed', now());
      return false;
    }
  };

  const follow = async (row: Preparation): Promise<void> => {
    if (!row.chat_session_id || !row.turn_id) { deps.store.set(row.watch_id, 'failed', now()); return; }
    if (row.state === 'sent') {
      if (await deps.answered(row.chat_session_id, row.turn_id)) deps.store.set(row.watch_id, 'answered', now());
      else if (now() - row.updated_at > MAIL_REPLY_PREPARE_ANSWER_MAX_MS) { deps.store.set(row.watch_id, 'failed', now()); return; }
      else return;
    }
    if (deps.isQuiet(now()) || !available()) return;
    const reply = row.reply_slug && row.reply_record_id ? { slug: row.reply_slug, record_id: row.reply_record_id } : null;
    const body = alert(row.chat_session_id, reply, deps.getPublicBaseUrl?.());
    const activity_id = 'mail-reply-prepared:' + createHash('sha256').update(JSON.stringify([row.watch_id, row.reply_key])).digest('hex');
    deps.store.set(row.watch_id, 'notified', now());
    await deps.auditLog.logActivity({ activity_id, timestamp: now(), action: 'notification_fired', target: row.watch_id,
      detail: JSON.stringify({ ...body, link_url: body.link_url ?? `#chat/session/${row.chat_session_id}` }) }).catch(() => undefined);
    try {
      await deps.notifier.notify(body, undefined, { persisted_activity_id: activity_id, ui_link_url: `#chat/session/${encodeURIComponent(row.chat_session_id)}` });
    } catch { /* Best effort, like the reply alert: the Chat holds the proposal either way. */ }
  };

  const tick = (): Promise<void> => {
    if (!available()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      let started = 0;
      for (const id of deps.store.candidates()) {
        if (!available() || started >= STARTS_PER_PASS) break;
        try { if (await start(id)) started++; } catch { /* One unavailable watch or owner must not block the others. */ }
      }
      for (const row of deps.store.pending()) {
        if (!available()) break;
        try { await follow(row); } catch { /* Retried on the next pass. */ }
      }
    })().catch(() => undefined).finally(() => { running = undefined; });
    return running;
  };
  return {
    tick,
    start() { if (timer || stopped) return; timer = setInterval(() => void tick(), deps.intervalMs ?? 30_000); timer.unref?.(); void tick(); },
    async stop() { stopped = true; if (timer) clearInterval(timer); timer = undefined; if (running) await settleWithin(running, STOP_GRACE_MS); },
  };
};
