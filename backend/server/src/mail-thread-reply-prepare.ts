/** D-408 slice 8 — an answer prepared for each new reply in a thread's Chat, once the owner turns it on there.
 *
 *  The owner (2026-11-27): "a mall feature for any new replies from that thread (which will be pricy for those has a
 *  lot of participants), to trigger an AI response (eg: here's a new reply, how should I respond) present back to
 *  user", then "both". Each prepared answer is a Chat turn on the owner's own model, whether or not they look at it,
 *  so it is bounded:
 *  - only a reply that asks for the owner: incoming, addressed to the mailbox (To, not only Cc), from someone else,
 *    with no automatic-reply, list or delivery-report marks (`newRepliesForChat`);
 *  - one turn per burst: it starts once the newest reply is `MAIL_THREAD_REPLY_PREPARE_QUIET_MS` old, and reads every
 *    reply since the Chat's last answer;
 *  - at most `MAIL_THREAD_REPLY_PREPARE_DAILY_MAX` turns a day for a Chat. Past that nothing runs; the Chat's header
 *    still counts what is new, for free;
 *  - the turn is read-only (slice 4's ruling: read and propose only), and its alert waits out quiet hours.
 *  Each burst is claimed before its turn is sent and never retried, so a failure cannot start a second turn. Nothing
 *  runs while the server is paused or locked, or once the paired owner who turned it on is revoked. */
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ReminderMailReference } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';

import { STOP_GRACE_MS, settleWithin } from './lifecycle/settle-within.js';
import { MAIL_REPLY_PREPARE_ANSWER_MAX_MS } from './mail-follow-up-reply-prepare.js';

/** How long a thread stays quiet before its replies get one turn. */
export const MAIL_THREAD_REPLY_PREPARE_QUIET_MS = 10 * 60 * 1000;
/** Prepared answers a Chat may start in a day. */
export const MAIL_THREAD_REPLY_PREPARE_DAILY_MAX = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const STARTS_PER_PASS = 3;

/** ⚠ Model-facing string, see `chat-prompt-optimization-log.md`. It says the owner did not type it. */
export const MAIL_THREAD_REPLY_PREPARE_MESSAGE = 'A new reply arrived in this conversation. Read the replies since your'
  + ' last answer and propose my answer for me to review. (Started by the setting I turned on to prepare an answer when'
  + ' a reply arrives.)';

interface Row {
  session_id: string;
  enabled_by: string;
  enabled_at: number;
  handled_until: number;
  state: 'idle' | 'sent';
  turn_id: string | null;
  started_at: number | null;
  day_start: number;
  day_count: number;
  reply_slug: string | null;
  reply_record_id: string | null;
  updated_at: number;
}

/** What a Chat's header shows: whether it is on, and how many of today's answers are used. */
export interface MailThreadReplyPrepareState {
  readonly enabled: boolean;
  readonly today: number;
  readonly limit: number;
}

export const createMailThreadReplyPrepareStore = (db: Database.Database, now: () => number = Date.now) => {
  db.exec(`CREATE TABLE IF NOT EXISTS mail_thread_reply_prepare (
    session_id TEXT PRIMARY KEY, enabled_by TEXT NOT NULL, enabled_at INTEGER NOT NULL, handled_until INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'idle' CHECK (state IN ('idle', 'sent')), turn_id TEXT, started_at INTEGER,
    day_start INTEGER NOT NULL, day_count INTEGER NOT NULL DEFAULT 0, reply_slug TEXT, reply_record_id TEXT,
    updated_at INTEGER NOT NULL
  )`);
  const get = (sessionId: string): Row | undefined =>
    db.prepare('SELECT * FROM mail_thread_reply_prepare WHERE session_id = ?').get(sessionId) as Row | undefined;
  const usedToday = (row: Row, at: number): number => (at - row.day_start >= DAY_MS ? 0 : row.day_count);
  return {
    get,
    list: (): Row[] => db.prepare('SELECT * FROM mail_thread_reply_prepare ORDER BY updated_at, session_id').all() as Row[],
    state(sessionId: string): MailThreadReplyPrepareState {
      const row = get(sessionId);
      return { enabled: row !== undefined, today: row ? usedToday(row, now()) : 0, limit: MAIL_THREAD_REPLY_PREPARE_DAILY_MAX };
    },
    usedToday,
    /** On from now: replies already in the thread are not answered. Turning it on again keeps its count and place. */
    enable(sessionId: string, by: string): void {
      const at = now();
      db.prepare(`INSERT INTO mail_thread_reply_prepare (session_id, enabled_by, enabled_at, handled_until, day_start, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET enabled_by = excluded.enabled_by, updated_at = excluded.updated_at`)
        .run(sessionId, by, at, at, at, at);
    },
    disable(sessionId: string): void { db.prepare('DELETE FROM mail_thread_reply_prepare WHERE session_id = ?').run(sessionId); },
    /** Claims the burst whose newest reply arrived at `newestAt`, once: only while idle, only for replies newer than
     *  any handled, and only under the day's cap. The claim moves past them before any turn is sent. */
    claim(sessionId: string, newestAt: number, reply: Pick<ReminderMailReference, 'slug' | 'record_id'>): boolean {
      return db.transaction((): boolean => {
        const row = get(sessionId), at = now();
        if (!row || row.state !== 'idle' || newestAt <= row.handled_until) return false;
        const fresh = at - row.day_start >= DAY_MS;
        if ((fresh ? 0 : row.day_count) >= MAIL_THREAD_REPLY_PREPARE_DAILY_MAX) return false;
        db.prepare(`UPDATE mail_thread_reply_prepare SET handled_until = ?, state = 'sent', turn_id = NULL, started_at = ?,
          day_start = ?, day_count = ?, reply_slug = ?, reply_record_id = ?, updated_at = ? WHERE session_id = ?`)
          .run(newestAt, at, fresh ? at : row.day_start, (fresh ? 0 : row.day_count) + 1, reply.slug, reply.record_id, at, sessionId);
        return true;
      }).immediate();
    },
    sent(sessionId: string, turnId: string): void {
      db.prepare("UPDATE mail_thread_reply_prepare SET turn_id = ?, updated_at = ? WHERE session_id = ? AND state = 'sent'")
        .run(turnId, now(), sessionId);
    },
    idle(sessionId: string): void {
      db.prepare("UPDATE mail_thread_reply_prepare SET state = 'idle', turn_id = NULL, updated_at = ? WHERE session_id = ?")
        .run(now(), sessionId);
    },
    /** D-410 slice 3 — the burst whose newest reply arrived at `newestAt` is an AI automation's to answer: moved past
     *  with no turn, and not counted against the day's cap, which bounds what the Chat's own turns cost. */
    pass(sessionId: string, newestAt: number): void {
      db.prepare(`UPDATE mail_thread_reply_prepare SET handled_until = ?, updated_at = ?
        WHERE session_id = ? AND state = 'idle' AND handled_until < ?`).run(newestAt, now(), sessionId, newestAt);
    },
  };
};
export type MailThreadReplyPrepareStore = ReturnType<typeof createMailThreadReplyPrepareStore>;

const alert = (sessionId: string, reply: { slug: string; record_id: string } | null, base?: string | null): NotificationMessage => {
  const hash = `#chat/session/${encodeURIComponent(sessionId)}`;
  return { title: 'Reply ready to review',
    text: 'A new reply arrived in a conversation you follow in Chat. Chat read it and proposed an answer. Nothing was sent.',
    ...(base ? { link_url: base.replace(/\/+$/, '') + '/' + hash } : {}),
    // Slice 7b: the owner's Telegram or Slack reply to this alert reads that email.
    ...(reply ? { mail_ref: { slug: reply.slug, record_id: reply.record_id } } : {}) };
};

export const createMailThreadReplyPrepareRuntime = (deps: {
  store: MailThreadReplyPrepareStore;
  /** The replies a Chat's linked threads received after `after` that ask for the owner's answer, newest first. */
  newReplies(sessionId: string, after: number): Promise<readonly ReminderMailReference[]>;
  /** Throws when the paired owner who turned it on is no longer paired; the returned check runs again before sending. */
  validateOwner(tokenId: string): () => void;
  /** The Chat's title, for the turn. */
  title(sessionId: string): string | undefined;
  /** Start the read-only turn with the newest reply attached. */
  send(args: { session_id: string; title: string; message: string; reply: ReminderMailReference }): Promise<{ turn_id: string }>;
  /** D-410 slice 3 — an AI automation works the reply's thread: the Chat's preparation stands down for it, the burst
   *  passed over without a turn and without counting against the day (§7, §15.4). Absent ⇒ none does. */
  threadHeld?(reply: ReminderMailReference): boolean;
  /** Whether the turn has an answer with text. */
  answered(sessionId: string, turnId: string): Promise<boolean>;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  canRun?: () => boolean; isQuiet(at: number): boolean;
  getPublicBaseUrl?: () => string | null; now?: () => number; intervalMs?: number;
}) => {
  const now = deps.now ?? Date.now;
  let stopped = false, timer: ReturnType<typeof setInterval> | undefined, running: Promise<void> | undefined;
  const available = () => !stopped && deps.canRun?.() !== false;

  const follow = async (row: Row): Promise<void> => {
    // Claimed and never sent (a crash between the two): nothing to wait for, and the burst is not retried.
    if (!row.turn_id) { if (now() - (row.started_at ?? 0) > MAIL_REPLY_PREPARE_ANSWER_MAX_MS) deps.store.idle(row.session_id); return; }
    if (!(await deps.answered(row.session_id, row.turn_id))) {
      if (now() - (row.started_at ?? 0) > MAIL_REPLY_PREPARE_ANSWER_MAX_MS) deps.store.idle(row.session_id);
      return;
    }
    if (deps.isQuiet(now()) || !available()) return;
    const reply = row.reply_slug && row.reply_record_id ? { slug: row.reply_slug, record_id: row.reply_record_id } : null;
    const body = alert(row.session_id, reply, deps.getPublicBaseUrl?.());
    const activity_id = 'mail-thread-reply-prepared:' + createHash('sha256').update(JSON.stringify([row.session_id, row.turn_id])).digest('hex');
    deps.store.idle(row.session_id);
    await deps.auditLog.logActivity({ activity_id, timestamp: now(), action: 'notification_fired', target: row.session_id,
      detail: JSON.stringify({ ...body, link_url: body.link_url ?? `#chat/session/${row.session_id}` }) }).catch(() => undefined);
    try {
      await deps.notifier.notify(body, undefined, { persisted_activity_id: activity_id,
        ui_link_url: `#chat/session/${encodeURIComponent(row.session_id)}` });
    } catch { /* Best effort, like the reply alert: the Chat holds the proposal either way. */ }
  };

  const tick = async (): Promise<void> => {
    let starts = 0;
    for (const row of deps.store.list()) {
      if (!available()) return;
      if (row.state === 'sent') { await follow(row).catch(() => undefined); continue; }
      if (starts >= STARTS_PER_PASS || deps.store.usedToday(row, now()) >= MAIL_THREAD_REPLY_PREPARE_DAILY_MAX) continue;
      const replies = await deps.newReplies(row.session_id, row.handled_until).catch(() => []);
      const newest = replies[0];
      // The burst is over once its newest reply has been quiet a while; one turn then reads all of it.
      if (!newest || now() - newest.received_at < MAIL_THREAD_REPLY_PREPARE_QUIET_MS) continue;
      let authorized: () => void;
      try { authorized = deps.validateOwner(row.enabled_by); } catch { continue; }
      if (!available()) continue;
      // D-410 slice 3 — an AI automation works the thread: the burst is its to answer, and costs the Chat's day nothing.
      if (deps.threadHeld?.(newest) === true) { deps.store.pass(row.session_id, newest.received_at); continue; }
      if (!deps.store.claim(row.session_id, newest.received_at, newest)) continue;
      starts += 1;
      try {
        authorized();
        if (!available()) { deps.store.idle(row.session_id); continue; }
        const { turn_id } = await deps.send({ session_id: row.session_id, title: deps.title(row.session_id) ?? 'Chat',
          message: MAIL_THREAD_REPLY_PREPARE_MESSAGE, reply: newest });
        deps.store.sent(row.session_id, turn_id);
      } catch {
        // Claimed and not sent: the burst stays handled, so a failure cannot start a second turn for it.
        deps.store.idle(row.session_id);
      }
    }
  };

  const once = (): Promise<void> => {
    if (!available()) return Promise.resolve();
    if (running) return running;
    running = tick().catch(() => undefined).finally(() => { running = undefined; });
    return running;
  };
  return {
    tick: once,
    start(): void {
      if (timer || stopped) return;
      timer = setInterval(() => void once(), deps.intervalMs ?? 60_000); timer.unref?.(); void once();
    },
    async stop(): Promise<void> { stopped = true; if (timer) clearInterval(timer); timer = undefined; if (running) await settleWithin(running, STOP_GRACE_MS); },
  };
};
