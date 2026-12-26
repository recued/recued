/** D-269 — the reminders of tasks, promises and bookings, sent on the minute (`wireWorkReminders`). Calendar events have theirs in
 *  `collections/calendar/event-alerts.ts`.
 *
 *  The owner sets how early each kind comes (Settings, What you are notified about). A task or promise is told of before it is due and
 *  again once it is; set to "When it is due", once, at that time. A booking is told of once, before it starts. One due on a day
 *  without a time is due for the whole of that day where the owner is (`due-day.ts`), and is told of at 9 in the morning.
 *
 *  ⛔ Until 2026-12-24 housekeeping ran this while the server was idle, 15 minutes apart by default, over the 100 rows of each kind
 *  that had changed last. A reminder for the time itself had one millisecond to be sent in, so none was, and a deadline outside those
 *  100 was never told of.
 *
 *  ⛔ It delivers (`notify`). The due-status sweep emits, on the bus that drives recipes: that tells nobody by itself.
 *
 *  A date the owner has just set, in the app or by saying so in a chat, is no news to them (`markOwnerDue`, 2026-12-25).
 *
 *  Quiet hours hold every kind (REV 15). When they end, the deadlines come as one card, made of the rows as they are then, so one
 *  cancelled at 03:00 is not in it. A booking that started in them is not told of: the owner set the window.
 *
 *  Spec: internal design notes D-269 REV 2 Q2/Q4, REV 12 and its amendment of 2026-12-24. */

import {
  buildQuietHoursDigest, DAY_MS, dueSpan, formatReminderAt, formatReminderDay, isDateOnlyDue, zonedWallClockToEpochMs, type QuietHoursDigest,
} from '@recued/contracts';
import type { WorkDue } from './storage/work-entity-store.js';

/** The kinds a reminder is marked by. */
export type ReminderKind = 'booking' | 'calendar' | 'task' | 'commitment';
export type WorkReminderKind = Exclude<ReminderKind, 'calendar'>;
/** Which of its two messages, for a task or promise. */
export type ReminderState = 'due_soon' | 'overdue';

/** ⛔ The mark carries the TIME as well as the id, so one that is moved is told of again at its new time; and for a task or promise
 *  which message it was, or "due soon" would swallow "overdue". Marks outlive an update: a changed form sends everything twice. */
export const reminderMarkKey = (
  c: { readonly kind: ReminderKind; readonly id: string; readonly anchor_at: number; readonly state?: ReminderState },
): string => `${c.kind}:${c.id}:${c.anchor_at}${c.state === undefined ? '' : `:${c.state}`}`;

export interface ReminderLedger {
  has(key: string): boolean;
  set(key: string, anchor_at: number): void;
  /** Drop marks whose anchor is far enough past that no reminder can be owed. */
  prune(before: number): void;
}

export interface WorkReminderDeps {
  /** What is open and due in `[from, until]`, soonest first (`WorkEntityStore.listDueBetween`). */
  readonly due: (kind: WorkReminderKind, from: number, until: number) => readonly WorkDue[];
  readonly policy: (kind: WorkReminderKind) => { readonly enabled: boolean; readonly offset_ms: number };
  readonly timeZone: () => string;
  /** The one window that holds every kind, and since when it is on: kept, so a restart in the night still ends it with its card. */
  readonly quiet: {
    readonly isActive: (at: number) => boolean;
    readonly since: () => number | null;
    readonly mark: (since: number | null) => void;
    /** Once each time it ends, with nothing to say as well: approvals held in it go out then. */
    readonly ended: (digest: QuietHoursDigest) => void;
  };
  readonly ledger: ReminderLedger;
  readonly notify: (message: { title: string; text: string }) => void;
  readonly now?: () => number;
}

const NOUN: Readonly<Record<WorkReminderKind, string>> = { booking: 'booking', task: 'task', commitment: 'promise' };
/** How long after its time a thing is still due, or starting, now. */
const AT_ITS_TIME_MS = 5 * 60_000;
/** How many one message names. */
const NAMED_MAX = 10;

/** ⛔ How long a task or promise is still told of once its time has passed: a computer that was asleep then, or a reminder set for the
 *  time itself, is told of late rather than never. It ends, or last year's would come back each time their marks are cleared. */
const lateFor = (offset_ms: number): number => Math.max(offset_ms, DAY_MS);

/** Nine in the morning where the owner is, `days` from the day of a due date without a time. */
const nineOn = (due: number, days: number, zone: string): number => {
  const day = due + days * DAY_MS;
  return zonedWallClockToEpochMs(`${new Date(day).toISOString().slice(0, 10)}T09:00`, zone) ?? day + 9 * 60 * 60_000;
};

/** What is owed for a row now, in the words of its title, or null. */
const owedNow = (
  kind: WorkReminderKind, at: number, now: number, offset_ms: number, zone: string,
): { readonly state?: ReminderState; readonly says: string } | null => {
  if (kind === 'booking') {
    if (now >= at) return offset_ms === 0 && now < at + AT_ITS_TIME_MS ? { says: 'starting now' } : null;
    return now >= at - offset_ms ? { says: 'coming up' } : null;
  }
  const { start, end } = dueSpan(at, zone), onDay = isDateOnlyDue(at);
  // ⛔ Counted back from midnight, a due date without a time was told of at midnight, or at 11 PM for "1 hour before". It is counted in
  // whole days, and told of in the morning.
  const first = onDay ? nineOn(at, -Math.floor(offset_ms / DAY_MS), zone) : at - offset_ms;
  if (now < end) return now < first ? null : { state: 'due_soon', says: now >= start ? 'due today' : kind === 'task' ? 'due soon' : 'coming due' };
  const again = onDay ? nineOn(at, 1, zone) : at;
  if (now < again || now - again > lateFor(offset_ms)) return null;
  return { state: 'overdue', says: !onDay && now < at + AT_ITS_TIME_MS ? 'due now' : 'overdue' };
};

/** The owner has just set this date themself: what would be said of it at this minute counts as told. "Call the dentist, tomorrow
 *  please", said in the evening, was answered a minute later by "Task due soon: Call the dentist", since the hour for telling of
 *  tomorrow had passed that morning. Its other message still comes, and a date set by anybody else, an automation or a workflow, is
 *  told of as before. */
export const markOwnerDue = (
  deps: Pick<WorkReminderDeps, 'policy' | 'timeZone' | 'ledger' | 'now'>, kind: 'task' | 'commitment', id: string, anchor_at: number,
): void => {
  const owes = owedNow(kind, anchor_at, (deps.now ?? Date.now)(), deps.policy(kind).offset_ms, deps.timeZone());
  if (owes) deps.ledger.set(reminderMarkKey({ kind, id, anchor_at, state: owes.state }), anchor_at);
};

/** Send what is owed now, once each: one message for each kind and what is said of it, however many are due at that minute. */
export const sendWorkReminders = (deps: WorkReminderDeps): void => {
  const now = (deps.now ?? Date.now)(), zone = deps.timeZone(), quietSince = deps.quiet.since();
  // ⛔ Held, not marked: what is still owed when they end goes out then.
  if (deps.quiet.isActive(now)) {
    if (quietSince === null) deps.quiet.mark(now);
    return;
  }
  let late = 0;
  const owed = (['booking', 'task', 'commitment'] as const).flatMap(kind => {
    const { enabled, offset_ms } = deps.policy(kind);
    late = Math.max(late, lateFor(offset_ms));
    // A due date without a time is stored at its day's UTC midnight: its reminders are due up to 5 hours before that and 45 after, by
    // the owner's zone.
    return !enabled ? [] : deps.due(kind, now - lateFor(offset_ms) - 2 * DAY_MS, now + offset_ms + DAY_MS).flatMap(row => {
      const owes = owedNow(kind, row.anchor_at, now, offset_ms, zone);
      if (!owes) return [];
      const mark = reminderMarkKey({ ...row, kind, state: owes.state });
      // "When it is due" is one message: a day told of is not told of again once it is over.
      const toldOnItsDay = offset_ms === 0 && owes.state === 'overdue' && isDateOnlyDue(row.anchor_at)
        && deps.ledger.has(reminderMarkKey({ ...row, kind, state: 'due_soon' }));
      return toldOnItsDay || deps.ledger.has(mark) ? [] : [{ ...row, kind, says: owes.says, mark }];
    });
  });

  // One due at the minute the quiet hours end is told of as at any other; the rest of the deadlines are the card's.
  const card = quietSince === null ? [] : owed.filter(row => row.kind !== 'booking' && row.says !== 'due now');
  if (quietSince !== null) {
    deps.quiet.mark(null);
    deps.quiet.ended(buildQuietHoursDigest(card, { from: quietSince, to: now }, now, zone));
  }
  const messages = new Map<string, typeof owed>();
  for (const row of owed) {
    if (card.includes(row)) continue;
    const key = `${NOUN[row.kind]} ${row.says}`;
    messages.set(key, [...messages.get(key) ?? [], row]);
  }
  for (const [key, rows] of messages) {
    const [first] = rows, noun = NOUN[first!.kind];
    const lines = rows.slice(0, NAMED_MAX).map(({ title, kind, anchor_at }) => `${title} — ${
      // On the owner's clock. A due date without a time names its day: its stored instant is the evening before, west of UTC.
      kind !== 'booking' && isDateOnlyDue(anchor_at) ? formatReminderDay(anchor_at, zone, now) : formatReminderAt(anchor_at, zone, now)}`);
    deps.notify(rows.length === 1
      ? { title: `${key[0]!.toUpperCase()}${key.slice(1)}`, text: lines[0]! }
      : { title: `${rows.length} ${noun}s ${first!.says}`,
        text: [...lines.map(line => `· ${line}`), ...rows.length > NAMED_MAX ? [`and ${rows.length - NAMED_MAX} more`] : []].join('\n') });
  }
  for (const row of owed) deps.ledger.set(row.mark, row.anchor_at);
  // The calendar alerts' marks are cleared here too. Each is kept for as long as its row can be owed.
  deps.ledger.prune(now - late - 2 * DAY_MS);
};
