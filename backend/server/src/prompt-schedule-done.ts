/** D-338 slice 2 — a scheduled prompt that notifies when it is done.
 *
 *  A scheduled prompt's answer used to stay in its conversation; only a failure was pushed, and the
 *  failure notice carries no result (`prompt-schedule-health.ts`). With "Notify me when it's done"
 *  on, a run that finished sends its answer to the owner's notification channels: the schedule's
 *  title, the answer (cut at {@link DONE_TEXT_MAX_CHARS}) and a link to it in its conversation. On a
 *  messenger the owner chats with Recued on, that is a notice they can quote (D-338 slice 1).
 *
 *  - Once per run, claimed before the push, never replayed: a push that fails is not sent again.
 *  - Only runs due since notifying was turned on (`chat_prompt_done_watch.since`), and never a Run
 *    now, which the owner started in the app and is watching.
 *  - A run that asked the owner goes on in a turn of its own once they answer (D-337 slice F): what goes is that turn's
 *    answer, once nothing of the run waits any more, never the earlier one, which says that it waits.
 *  - It goes as the turn ends: the chat says when one of its turns changed (`events`). The timer catches what that missed.
 *  - Quiet hours hold it; a sealed vault or a paused server checks nothing.
 *  - The audit trail records that it went, and where it links; the answer stays in the encrypted
 *    conversation, as a failure notice's request and results do.
 *  - A schedule's owner may hold or drop a run's notice (`gate`): the Agenda's suggestions say
 *    nothing on a day the Agenda itself sent nothing.
 *
 *  Spec: D-338 § 4. */
import type Database from 'better-sqlite3';
import type { ChatMessage, PromptSchedule } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import type { EventBus } from './events/bus.js';
import { heldCallJustAnswered, promptRanToItsEnd } from './prompt-schedule-outcome.js';
import type { PromptSchedules } from './prompt-schedules.js';
import { PUSH_GRACE_MS, settleWithin, STOP_GRACE_MS } from './lifecycle/settle-within.js';
import { isToolBudgetExhaustedAnswer } from './chat-turn-budget.js';
import { answerOutsideApp } from './chat-answer-outside-app.js';

/** Which schedules notify, from when; and which runs have had their notice. */
export const ensurePromptScheduleDoneTables = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_prompt_done_watch (
      schedule_id TEXT PRIMARY KEY REFERENCES chat_prompt_schedules(schedule_id) ON DELETE CASCADE,
      since INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_prompt_done_notices (
      schedule_id TEXT NOT NULL REFERENCES chat_prompt_schedules(schedule_id) ON DELETE CASCADE,
      turn_id TEXT NOT NULL,
      outcome TEXT NOT NULL,
      at INTEGER NOT NULL,
      PRIMARY KEY (schedule_id, turn_id)
    );
  `);
};

/** D-340 slice 4 — a run a daily or weekly stream carried inside its message (`included`), or one it
 *  let go (`skipped`): marked as a notice is once it went, so it never goes twice. */
export const claimPromptScheduleDone = (db: Database.Database, schedule_id: string, turn_id: string, outcome: 'included' | 'skipped', at: number): boolean =>
  db.prepare('INSERT OR IGNORE INTO chat_prompt_done_notices (schedule_id, turn_id, outcome, at) VALUES (?, ?, ?, ?)')
    .run(schedule_id, turn_id, outcome, at).changes === 1;
/** Whether a run's notice went, or was carried or let go. */
export const promptScheduleDoneClaimed = (db: Database.Database, schedule_id: string, turn_id: string): boolean =>
  db.prepare('SELECT 1 FROM chat_prompt_done_notices WHERE schedule_id=? AND turn_id=?').get(schedule_id, turn_id) !== undefined;

/** The run of turn `turn_id`, when its answer is one its schedule sends: due after notifying was turned on, and never a Run
 *  now. */
const runToTell = (db: Database.Database, schedule_id: string, turn_id: string): { due_at: number } | undefined =>
  db.prepare(`SELECT o.due_at FROM chat_prompt_occurrences o JOIN chat_prompt_done_watch w ON w.schedule_id=o.schedule_id
    WHERE o.schedule_id=@schedule_id AND o.turn_id=@turn_id AND o.due_at>w.since AND instr(o.occurrence_id, @manual)<>1`)
    .get({ schedule_id, turn_id, manual: `${schedule_id}:manual:` }) as { due_at: number } | undefined;

/** 2026-12-24 — whether a run's answer reaches its owner by this notice: it will, or did. Then the answer tells what a lookup
 *  of its could not find, and the failure notice does not (`prompt-schedule-alert-runtime.ts`). */
export const promptScheduleTellsRun = (db: Database.Database, schedule_id: string, turn_id: string): boolean =>
  promptScheduleDoneClaimed(db, schedule_id, turn_id) || runToTell(db, schedule_id, turn_id) !== undefined;

/** How much of an answer a notice carries; the rest is a tap away. */
export const DONE_TEXT_MAX_CHARS = 1_500;

export const promptScheduleDoneMessage = (
  schedule: Pick<PromptSchedule, 'title' | 'session_id'>,
  answer: Pick<ChatMessage, 'id' | 'content'>,
  publicBaseUrl?: string | null,
): { message: NotificationMessage; hash: string } => {
  const title = schedule.title.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160) || 'Scheduled prompt';
  // Its sources and the app's other links as words, before the cut, which could end in the middle of one.
  const chars = Array.from(answerOutsideApp(answer.content).trim());
  const text = chars.length > DONE_TEXT_MAX_CHARS
    ? `${chars.slice(0, DONE_TEXT_MAX_CHARS).join('')}…\n\nOpen the conversation for the rest.`
    : chars.join('');
  const hash = `#chat/session/${encodeURIComponent(schedule.session_id)}/answer/${encodeURIComponent(answer.id)}`;
  return { hash, message: { title, text,
    ...(publicBaseUrl ? { link_url: `${publicBaseUrl.replace(/\/+$/, '')}/${hash}` } : {}) } };
};

/** How long after the owner's answer the turn that carries a run on may take to be queued. It is queued at once; where none
 *  comes, the run's own answer goes. */
export const CARRY_ON_GRACE_MS = 60_000;
/** How soon after one of a schedule's turns changed its run is looked at: a turn's end says so more than once. */
const SOON_MS = 1_000;

/** What a schedule's owner says of one finished run: send it, wait, or let it go unsent. */
export type PromptScheduleDoneGate = (schedule: PromptSchedule, run: { due_at: number }) => 'notify' | 'wait' | 'skip';

export const createPromptScheduleDoneRuntime = (deps: {
  db: Database.Database;
  schedules: Pick<PromptSchedules, 'get' | 'runOutcome'>;
  /** The run's answer, from its conversation. */
  readAnswer: (session_id: string, message_id: string) => Promise<ChatMessage | undefined>;
  auditLog: Pick<AuditLogStore, 'logActivity'>;
  notifier: Pick<NotificationBlock, 'notify'>;
  events?: Pick<EventBus, 'subscribe' | 'unsubscribe'>;
  canRun?: () => boolean;
  isQuiet: (at: number) => boolean;
  getPublicBaseUrl?: () => string | null;
  gate?: PromptScheduleDoneGate;
  now?: () => number;
  intervalMs?: number;
}) => {
  ensurePromptScheduleDoneTables(deps.db);
  const now = deps.now ?? Date.now;
  let timer: ReturnType<typeof setInterval> | undefined, soon: ReturnType<typeof setTimeout> | undefined;
  /** The conversations of the schedules that notify, as the last check read them. */
  let sessions: ReadonlySet<string> = new Set();
  let running: Promise<void> | undefined, pushing: Promise<void> | undefined;
  let stopped = false;
  const available = () => !stopped && deps.canRun?.() !== false;
  const watched = deps.db.prepare(`SELECT w.schedule_id, s.session_id FROM chat_prompt_done_watch w
    JOIN chat_prompt_schedules s ON s.schedule_id=w.schedule_id ORDER BY w.schedule_id`);
  const noticed = deps.db.prepare('SELECT 1 FROM chat_prompt_done_notices WHERE schedule_id=? AND turn_id=?');
  const claim = deps.db.prepare('INSERT OR IGNORE INTO chat_prompt_done_notices (schedule_id, turn_id, outcome, at) VALUES (?, ?, ?, ?)');

  const tick = (): Promise<void> => {
    if (!available()) return Promise.resolve();
    if (running) return running;
    running = (async () => {
      let delivered = 0;
      const rows = watched.all() as Array<{ schedule_id: string; session_id: string }>;
      sessions = new Set(rows.map(row => row.session_id));
      for (const { schedule_id } of rows) {
        if (!available() || delivered >= 10) return;
        try {
          const schedule = await deps.schedules.get(schedule_id);
          const turn = schedule.last_turn_id;
          // A run whose own turn did not finish is the failure notice's to tell.
          if (schedule.notify_on_done !== true || schedule.last_outcome?.status !== 'finished' || !turn) continue;
          if (noticed.get(schedule_id, turn)) continue;
          const { outcome, turn_id } = await deps.schedules.runOutcome(schedule, turn);
          if (!promptRanToItsEnd(outcome) || !outcome.message_id
            || heldCallJustAnswered(deps.db, schedule.session_id, turn_id, now() - CARRY_ON_GRACE_MS)) continue;
          const run = runToTell(deps.db, schedule_id, turn);
          if (!run) continue;
          const verdict = deps.gate?.(schedule, run) ?? 'notify';
          if (verdict === 'wait') continue;
          if (verdict === 'skip') { claim.run(schedule_id, turn, 'skipped', now()); continue; }
          if (deps.isQuiet(now())) continue;
          const answer = await deps.readAnswer(schedule.session_id, outcome.message_id);
          if (!answer || answer.role !== 'assistant' || !answer.content.trim() || !available()) continue;
          // D-340 slice 4 — a managed run that ran out of its rounds has no answer worth a notice.
          if (schedule.managed_by !== undefined && isToolBudgetExhaustedAnswer(answer.content)) { claim.run(schedule_id, turn, 'skipped', now()); continue; }
          // Claimed before the push: a run's notice goes at most once, a failed push included.
          if (claim.run(schedule_id, turn, 'sent', now()).changes !== 1) continue;
          const { message, hash } = promptScheduleDoneMessage(schedule, answer, deps.getPublicBaseUrl?.());
          const activity_id = `prompt-done:${schedule_id}:${turn}`;
          try {
            await deps.auditLog.logActivity({ activity_id, timestamp: now(), action: 'notification_fired', target: schedule_id,
              detail: JSON.stringify({ title: message.title, link_url: message.link_url ?? hash }) });
          } catch { /* The notice still goes; only its history entry is missing. */ }
          delivered += 1;
          const push = (async () => deps.notifier.notify(message, undefined, { persisted_activity_id: activity_id, ui_link_url: hash }))();
          pushing = push;
          try { await push; } catch { /* Claimed: a failed push is not sent again. */ }
          finally { pushing = undefined; }
        } catch { /* One schedule that cannot be read must not hold up the next. */ }
      }
    })().catch(() => { if (!stopped) console.warn('[scheduled prompt done notices] local state is unavailable; checking again later'); })
      .finally(() => { running = undefined; });
    return running;
  };
  const subscriber = {};
  deps.events?.subscribe(subscriber, { kinds: ['chat.session_changed'] }, event => {
    if (stopped || soon || event.kind !== 'chat.session_changed' || event.field !== 'queue' || !sessions.has(event.session_id)) return;
    soon = setTimeout(() => { soon = undefined; void (running ?? Promise.resolve()).then(tick); }, SOON_MS);
    soon.unref();
  });
  return {
    tick,
    start(): void {
      if (timer || stopped) return;
      timer = setInterval(() => { void tick(); }, deps.intervalMs ?? 60_000); timer.unref(); void tick();
    },
    async stop(): Promise<void> {
      stopped = true; if (timer) clearInterval(timer); timer = undefined;
      deps.events?.unsubscribe(subscriber); if (soon) clearTimeout(soon); soon = undefined;
      if (running) await settleWithin(running, pushing ? PUSH_GRACE_MS : STOP_GRACE_MS);
    },
  };
};
