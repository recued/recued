import { TIER1_CLASSIFICATIONS, addDays, episodeRecordOnlyLeavesOut, parseQualifiedWorkEntityId, zonedWallClockToEpochMs } from '@recued/contracts';
import type { StatementMark } from './chat-rolling-brief.js';
/** D-343 slice 3 (§3.3, rulings 5, 6 and 12) — the closing instructions. The owner closes a day by
 *  replying to their Agenda (D-338) or their daily stream (D-340), or to their evening notice (slice 4),
 *  quoting it. That turn
 *  carries how to close the day the notice is about, which may be days ago (ruling 5): record what
 *  they report in one `episode.record` call for that day (ruling 18), tick off what has its own
 *  done, ask once about each item they left out (ruling 6; ruling 24: then record, leaving out what
 *  they still did not mention), and say what was recorded.
 *
 *  ⛔ ONLY ON THE TURN THAT QUOTES ONE. In the system prompt it would ride every turn of every
 *  conversation for a ritual many owners never use; here it rides the reply that closes a day and
 *  costs nothing otherwise (ruling 3). The notice's title says which day: the host reads it on the
 *  turn's clock, so the model is given the date rather than left to work out a year.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** The notices a day is closed from, as their first line names them: the Agenda, the evening notice,
 *  and since D-340 slice 2 the daily and weekly streams (ruling 12: "Your day", "Your week"). */
const TITLE = /^(?:Agenda|Close the day|Your day|Your week) · (.+)$/u;
/** A day as their titles write it (`Intl` en-GB: "Thu 6 Nov"; September is "Sept" in newer ICU). */
const DAY_NAME = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) (\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)$/u;

const pad = (value: number): string => String(value).padStart(2, '0');

/** The JSON object a quoted reply leads the model's message with (`{"reply_to": …, "message": …}`).
 *  A file's marker may follow it, so it is read up to its own closing brace. */
const leadingObject = (text: string): Record<string, unknown> | undefined => leadingJson(text)?.value;
/** The same, with what follows it. */
const leadingJson = (text: string): { readonly value: Record<string, unknown>; readonly rest: string } | undefined => {
  if (!text.startsWith('{')) return undefined;
  let depth = 0; let quoted = false; let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) { if (escaped) escaped = false; else if (ch === '\\') escaped = true; else if (ch === '"') quoted = false; continue; }
    if (ch === '"') quoted = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}' && (depth -= 1) === 0) {
      try {
        const value: unknown = JSON.parse(text.slice(0, i + 1));
        return value !== null && typeof value === 'object' ? { value: value as Record<string, unknown>, rest: text.slice(i + 1) } : undefined;
      } catch { return undefined; }
    }
  }
  return undefined;
};

/** A day named as the notices name it ("Thu 6 Nov"): the one, in today's year or either beside it,
 *  that falls on its weekday. A date moves a weekday or two a year, so at most one does;
 *  `undefined` for a name no day fits. */
const dayNamed = (name: string, today: string): string | undefined => {
  const parts = DAY_NAME.exec(name.trim());
  if (parts === null) return undefined;
  const month = MONTHS.indexOf(parts[3]!.slice(0, 3)) + 1; const date = Number(parts[2]);
  const year = Number(today.slice(0, 4));
  return [year - 1, year, year + 1].map((y) => `${y}-${pad(month)}-${pad(date)}`).find((day) => {
    const time = Date.parse(`${day}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day && WEEKDAYS[new Date(time).getUTCDay()] === parts[1];
  });
};

/** `Re:` as mail clients write it (English, German, Nordic, Dutch, Portuguese; a count like `Re[2]:`). */
const REPLY_PREFIX = /^\s*(?:re|aw|sv|antw|res)\s*(?:\[\d+\])?\s*:\s*/iu;

/** The notice an email reply answers, read off its subject ("Re: Your day · Fri 13 Nov [#ask-…]"):
 *  the title of an Agenda, an evening notice or a stream, as `quotedClosingDay` reads it, or
 *  `undefined`. Only a reply counts: a subject with no reply prefix is the owner writing to
 *  themselves, not answering a notice. A repeat's "Repeat:" and a reminder ask's tag are dropped. */
export const repliedClosingTitle = (subject: string): string | undefined => {
  let rest = subject; let replied = false;
  while (REPLY_PREFIX.test(rest)) { rest = rest.replace(REPLY_PREFIX, ''); replied = true; }
  if (!replied) return undefined;
  const title = rest.replace(/^Repeat:\s*/u, '').replace(/\s*\[#ask-[^\]\s]+\]\s*$/u, '').trim();
  return TITLE.test(title) ? title : undefined;
};

/** A quoted notice a day is closed from: its title, and the days it is about. D-340 slice 3 —
 *  `reminders`: a daily stream that carried reminders, which the owner answers separately. */
export interface ClosingQuote { readonly title: string; readonly from: string; readonly to: string; readonly reminders?: true }
/** D-343 slice 4 — the evening notice ("Close the day · …"), which also asks about the pursuits the
 *  owner marked "Ask me in the evening"; the Agenda does not. */
export const isEveningNotice = (quote: Pick<ClosingQuote, 'title'>): boolean => quote.title.startsWith('Close the day · ');

/** The Agenda or evening notice a turn's message quotes, with its days on the turn's clock
 *  (`today`); `undefined` when the message quotes no such notice. */
export const quotedClosingDay = (userMessage: string, today: string): ClosingQuote | undefined => {
  const quote = leadingObject(userMessage)?.reply_to;
  if (quote === null || typeof quote !== 'object' || (quote as { role?: unknown }).role !== 'notice') return undefined;
  const text = (quote as { text?: unknown }).text;
  if (typeof text !== 'string') return undefined;
  const title = text.split('\n', 1)[0]!.trim();
  const named = TITLE.exec(title);
  if (named === null) return undefined;
  const [first, last = first] = named[1]!.split(' to ');
  const from = dayNamed(first!, today); const to = dayNamed(last!, today);
  // D-340 slice 3 — the stream's "Reminders" heading, a line of its own: an item's line has its time.
  const reminders = text.split('\n').slice(1).some((line) => line.trim() === 'Reminders');
  return from !== undefined && to !== undefined && from <= to ? { title, from, to, ...(reminders ? { reminders: true as const } : {}) } : undefined;
};

/** An item on the quoted day's agenda, as the note lists it: what the owner saw it called, and the
 *  ref a record cites it by. */
export interface ClosingItem {
  readonly title: string; readonly ref: { readonly collection: string; readonly id: string; readonly field?: string };
  /** D-343 (2026-11-15) — already recorded for the day, from any conversation, as done or skipped. */
  readonly recorded?: 'done' | 'skipped';
  /** 2026-11-30 — a pursuit's progress and Where I am as they stand, so a new best is seen as one
   *  ("Long run, 15 km!" past 13 km). */
  readonly progress?: string;
  /** 2026-12-02 (the year time-lapse) — a pursuit's target date, come by the close's day: the close asks how it went. */
  readonly past_date?: string;
  /** 2026-12-02 — a pursuit with a number it works toward (`attributes.target`, in its `progress`): a number the owner says
   *  that reaches it is asked about as reaching the pursuit. */
  readonly has_target?: true;
  /** 2026-12-20 (D-342 §92) — a pursuit with a number it works toward and a target date still to come (its `progress`
   *  names both): a number the owner says that reaches it before then is asked about as reached early, unless the day
   *  itself is the goal (a race, an exam). */
  readonly early_target?: true;
  /** 2026-12-07 (D-343 §10.43) — an open task listed for a record to cite (`cite_tasks`): the day it is due, as
   *  YYYY-MM-DD; none for a task with no date. */
  readonly due?: string;
  /** 2026-12-13 (D-342 §77) — a pursuit the close listed that ended while it was open, and how (`keptClosingItems`). */
  readonly ended?: 'reached' | 'let_go';
  /** 2026-12-15 (D-342 §80) — a milestone (`pursuitIsMilestone`): the pursuit it is a checkpoint on the path of, as the
   *  close names it ("Pursuit in Yours" for a private one). Reached or done on the owner's word, it ends as reached, and
   *  that pursuit goes on. */
  readonly milestone_of?: string;
  /** 2026-12-16 (D-342 §84 slice 4) — the date the evening notice asked whether it still stands (YYYY-MM-DD), two noes
   *  running having ended its last weeks: the close acts on what the owner says of it ({@link DATE_STANDS_STEP}). */
  readonly date_asked?: string;
  /** D-342 §109 — the slower choice the evening offered this pursuit, for a reply to that notice. */
  readonly rhythm_asked?: 'weekly' | 'slowly';
  /** 2026-12-22 (D-343 §10.54; the owner chose "Both") — the step this morning gave this pursuit, from its
   *  time on ("at 09:00: write and send the email asking your tutor …"), so a record of what the owner did "as this
   *  morning said" goes on the pursuit it was for. Case 1's year 2: "At 09:00, as this morning said, I asked my tutor
   *  … for a reference", the degree application's step, was recorded under Work that helps people, the day's other
   *  pursuit, and the application's next morning read it as untouched for two weeks. */
  readonly morning_step?: string;
}
/** D-343 (2026-11-15) — a record already kept for the day that cites none of its items ("Went for a
 *  walk"), from any conversation. */
export interface RecordedLine { readonly title: string; readonly outcome: 'done' | 'skipped' }
/** A day's items as a closing note lists them: each item, and what was already recorded without one.
 *  2026-11-30 — `cite_only`: the owner's other pursuits, not asked about in the evening, listed so a
 *  record about one cites it (a pursuit the chat had just made, "Meditate ten minutes a day", was recorded
 *  with no item every evening of the season drive).
 *  2026-12-07 (D-343 §10.43) — `cite_tasks`: the owner's open tasks that are not the day's, not asked about either, so a
 *  record of one they did on a day it was not due cites it, and its record as done ticks it off. */
export type ClosingDay = readonly ClosingItem[] & { readonly recorded_other?: readonly RecordedLine[]; readonly cite_only?: readonly ClosingItem[];
  readonly cite_tasks?: readonly ClosingItem[] };
/** The most pursuits a note lists beside the day's items. */
const CITE_ONLY_MAX = 12;
/** 2026-12-24 (D-343 §10.61; the owner: "if it is closable now, the item itself should already carry a close method, so what
 *  remain is how the close action is recorded?", then "yes go ahead, close bills and bookings too") — what the record's call
 *  does to what it records as done. It ticked off tasks alone, so an evening told of a paid bill was answered "the Acme Power
 *  bill is marked paid" with the bill still open (live, 5 of 5 evenings, two models).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const CLOSES_STEP = 'That call also closes what it records as done (a task is ticked off, a bill or other commitment marked done, a booking '
  + 'completed): do not call work.update for it.';
/** 2026-12-07 (D-343 §10.43) — the most open tasks a note lists beside the day's items (`cite_tasks`). */
export const CITE_TASKS_MAX = 12;
/** 2026-12-24 (D-343 §10.61) — how far past its days a close looks for a bill or another commitment they may have seen to
 *  before its day, as far as it looks for a task due soon. */
export const CITE_AHEAD_DAYS = 14;
/** 2026-12-24 (D-343 §10.61; the owner: "yes go ahead, close bills and bookings too") — whether an item of the days after is
 *  one they can have done already, so `cite_tasks` lists it: a commitment, or what an email told of (a bill, a parcel). Not a
 *  booking or a reservation, which takes place on its day. Live, "Paid the City Water bill" three days before it was due had
 *  no ref to cite: recorded with no item, the bill still open. */
export const doneBeforeItsDay = (item: { readonly ref: { readonly collection: string }; readonly kind: string }): boolean =>
  item.ref.collection === 'commitment' || (item.ref.collection === 'mail_fact' && item.kind !== 'reservation');
/** The open tasks a close lists, with what else is due after its days put among them by day: before the first with no day,
 *  or a later one. At most {@link CITE_TASKS_MAX}. 2026-12-27 (D-343 §10.67) — the ones nearest its day, then those with no
 *  day: with what is overdue among them, a long list of it left no room for a task due tomorrow. */
export const withDueAhead = (tasks: readonly ClosingItem[], ahead: readonly ClosingItem[], day: string): ClosingItem[] => {
  const listed = [...tasks];
  for (const item of ahead) {
    const at = listed.findIndex((other) => other.due === undefined || (item.due !== undefined && other.due > item.due));
    listed.splice(at < 0 ? listed.length : at, 0, item);
  }
  const away = (item: ClosingItem): number => item.due === undefined ? CITE_AHEAD_DAYS + 0.5 : Math.abs(Date.parse(item.due) - Date.parse(day)) / 86_400_000;
  const nearest = new Set([...listed].sort((a, b) => away(a) - away(b)).slice(0, CITE_TASKS_MAX));
  return listed.filter((item) => nearest.has(item));
};

/** D-343 (2026-11-15) — a day's items with what is already recorded for it, whichever conversation
 *  recorded it (two channels closing one day): an item a record cites is marked, and a record that
 *  cites no item is listed beside them. */
export const withRecorded = (items: readonly ClosingItem[],
  recorded: ReadonlyArray<{ title: string; outcome: 'done' | 'skipped'; ref?: { collection: string; id: string; field?: string };
    /** 2026-11-30 — the pursuit the record served beside its item: that pursuit is recorded too. */
    pursuit?: { collection: string; id: string } }>): ClosingDay => {
  const key = (ref: { collection: string; id: string; field?: string }): string => JSON.stringify([ref.collection, ref.id, ref.field ?? null]);
  const byItem = new Map<string, 'done' | 'skipped'>();
  const other: RecordedLine[] = [];
  const cite = (items as ClosingDay).cite_only ?? [];
  const tasks = (items as ClosingDay).cite_tasks ?? [];
  const known = new Set([...items, ...cite, ...tasks].map(item => key(item.ref)));
  for (const record of recorded) {
    const refs = [record.ref, record.pursuit].filter((ref): ref is NonNullable<typeof ref> => ref !== undefined && known.has(key(ref)));
    for (const ref of refs) if (!byItem.has(key(ref)) || record.outcome === 'done') byItem.set(key(ref), record.outcome);
    if (refs.length === 0) other.push({ title: record.title, outcome: record.outcome });
  }
  const mark = (item: ClosingItem): ClosingItem => byItem.has(key(item.ref)) ? { ...item, recorded: byItem.get(key(item.ref))! } : item;
  const marked = items.map(mark);
  return Object.assign(marked, { ...(other.length > 0 ? { recorded_other: other } : {}), ...(cite.length > 0 ? { cite_only: cite.map(mark) } : {}),
    ...(tasks.length > 0 ? { cite_tasks: tasks.map(mark) } : {}) });
};
/** 2026-12-22 (D-343 §10.54; the owner chose "Both") — at most `CITE_ONLY_MAX` pursuits to cite, in their
 *  order: each this morning gave a step kept, the others up to the room left. */
const citeKept = (cite: readonly ClosingItem[]): ClosingItem[] => {
  let room = CITE_ONLY_MAX - cite.filter((item) => item.morning_step !== undefined).length;
  return cite.filter((item) => item.morning_step !== undefined || room-- > 0);
};
/** 2026-12-22 (D-343 §10.54) — a morning step that opens with its time's word ("at 09:00: …"). */
const STEP_AT = /^(?:at|from|around|about) /iu;
/** At most `CLOSING_ITEMS_MAX` items, keeping what is recorded with no item. */
const capItems = (items: readonly ClosingItem[] | undefined): ClosingDay | undefined => {
  if (items === undefined) return undefined;
  const other = (items as ClosingDay).recorded_other;
  const cite = (items as ClosingDay).cite_only;
  const tasks = (items as ClosingDay).cite_tasks;
  const capped = items.slice(0, CLOSING_ITEMS_MAX);
  // Even on a full day, keep the ref the owner can answer with just a yes.
  const offered = items.findIndex(item => item.rhythm_asked !== undefined);
  if (offered >= CLOSING_ITEMS_MAX) capped[CLOSING_ITEMS_MAX - 1] = items[offered]!;
  return Object.assign(capped, { ...(other !== undefined && other.length > 0 ? { recorded_other: other } : {}),
    ...(cite !== undefined && cite.length > 0 ? { cite_only: citeKept(cite) } : {}),
    ...(tasks !== undefined && tasks.length > 0 ? { cite_tasks: tasks.slice(0, CITE_TASKS_MAX) } : {}) });
};
/** 2026-12-13 (D-342 §77; the owner: "do #3") — a close's items as a note after its first lists them again (the answer to
 *  what it asked, the turn carrying on after a yes): the ones its first turn listed (`kept`), in that order and under those
 *  names, each with its details as they stand (`fresh`, the day read again): a pursuit's progress once its update's yes
 *  made it, a task's day once it moved. A pursuit ended since stays, marked ended (`endings`, by its id), with nothing it
 *  was working toward: the read lists only the pursuits still worked toward. An item the read no longer lists, and not
 *  ended, stays as it was. What is recorded is marked after this (`withRecorded`), against these items. Kept as first
 *  read, the §75 season W's evening answer, after the yes to the half marathon's 15 km and the yes to letting Spanish go,
 *  listed the half marathon at 12 km and Spanish as still worked toward. */
export const keptClosingItems = (kept: readonly ClosingItem[], fresh: readonly ClosingItem[],
  endings: ReadonlyMap<string, 'reached' | 'let_go'>): ClosingDay => {
  const key = (ref: ClosingItem['ref']): string => JSON.stringify([ref.collection, ref.id, ref.field ?? null]);
  const standing = new Map<string, ClosingItem>();
  for (const item of [...fresh, ...((fresh as ClosingDay).cite_only ?? []), ...((fresh as ClosingDay).cite_tasks ?? [])]) {
    if (!standing.has(key(item.ref))) standing.set(key(item.ref), item);
  }
  const current = (item: ClosingItem): ClosingItem => {
    const found = standing.get(key(item.ref));
    if (found !== undefined) {
      const { title: _title, ref: _ref, recorded: _recorded, ended: _ended, ...details } = found;
      return { title: item.title, ref: item.ref, ...details };
    }
    const ended = item.ref.collection === 'asset' && item.ref.field === undefined ? endings.get(item.ref.id) : undefined;
    if (ended !== undefined) return { title: item.title, ref: item.ref, ended };
    const { recorded: _recorded, ...rest } = item;
    return rest;
  };
  const cite = (kept as ClosingDay).cite_only ?? [];
  const tasks = (kept as ClosingDay).cite_tasks ?? [];
  return Object.assign(kept.map(current), { ...(cite.length > 0 ? { cite_only: cite.map(current) } : {}),
    ...(tasks.length > 0 ? { cite_tasks: tasks.map(current) } : {}) });
};
/** 2026-12-02 — whether a close's items hold a pursuit with a target number. 2026-12-20 (D-342 §92) — one its date is
 *  still to come for too: the turns after its record are told what reaching it early brings. */
const anyTarget = (items: readonly ClosingItem[] | undefined): boolean => targetsOf(items).length > 0 || earlyOf(items).length > 0;
/** 2026-12-04 — the pursuits of a close's items a number they say can reach, by the name their line has: the step that
 *  asks whether one is reached names them. Told "a pursuit's target", the year's pilot asked it of the half marathon after
 *  a 21.1 km long run, its race still to come, its line naming the date and its own record (prefetched) the number. */
const targetsOf = (items: readonly ClosingItem[] | undefined): string[] => items === undefined ? []
  : [...new Set([...items, ...((items as ClosingDay).cite_only ?? [])].filter(item => item.has_target === true).map(item => item.title))];
/** 2026-12-20 (D-342 §92) — the pursuits of a close's items with a number their target date is still to come for, by name. */
const earlyOf = (items: readonly ClosingItem[] | undefined): string[] => items === undefined ? []
  : [...new Set([...items, ...((items as ClosingDay).cite_only ?? [])].filter(item => item.early_target === true).map(item => item.title))];
/** Names as a sentence lists them: "A", "A or B", "A, B or C". */
const eitherOf = (names: readonly string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)!}`;
/** 2026-12-02 — whether a close's items hold a pursuit whose target date has come. */
const anyPastDate = (items: readonly ClosingItem[] | undefined): boolean => items !== undefined && items.some(item => item.past_date !== undefined);
/** 2026-12-15 (D-342 §80) — whether one of them is a milestone. */
const anyPastMilestone = (items: readonly ClosingItem[] | undefined): boolean =>
  items !== undefined && items.some(item => item.past_date !== undefined && item.milestone_of !== undefined);
/** 2026-12-25 (D-342 §107) — whether one of them, or of those it cites, is a milestone whose date is still to come. */
const anyMilestoneAhead = (items: readonly ClosingItem[] | undefined): boolean => items !== undefined
  && [...items, ...((items as ClosingDay).cite_only ?? [])].some(item => item.milestone_of !== undefined
    && item.past_date === undefined && item.ended === undefined);
/** 2026-12-16 (D-342 §84 slice 4) — whether one of them, or of those it cites, has a date the notice asked whether it
 *  still stands. */
const anyDateAsked = (items: readonly ClosingItem[] | undefined): boolean =>
  items !== undefined && [...items, ...((items as ClosingDay).cite_only ?? [])].some(item => item.date_asked !== undefined);
/** 2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it: the close asks once whether
 *  the date still stands (kept, moved, or let go), and the scale follows the answer") — what the close does with what the
 *  owner says of a date the evening notice asked about: the notice asks, once, so the close asks nothing of it. A milestone
 *  let go is ended "in this turn", and "they approve it before it ends": without them a let-go was promised with no call
 *  in 2 of 6 draws of one row ("I'll let the milestone … go"), with them in 0 of 18. "In this turn" said of every answer
 *  let a move take the wedding's calendar event along (3 of 6 on one row; 0 of 6 with "sent alone" as here). */
export const DATE_STANDS_STEP = 'If they say whether a date the notice asked about still stands (marked so): if they keep it, change nothing; if they '
  + 'move it, set the new date first, with work.update on that pursuit or milestone (`dates`: {"target_on": "YYYY-MM-DD"}), sent alone; if they let '
  + 'a milestone go, end it first, in this turn, with work.update and `ended_as` (`let_go`), sent alone: they approve it before it ends (a pursuit '
  + 'ends only once they say they are done with it). The day\'s record comes after their yes. If they say nothing of it, do not ask: the notice asked.';
/** 2026-12-25 (D-342 §107) — §80's rule for a milestone reached before its date, which had only the ending step's "are done
 *  with one they reached": the pursuits demo's hundred hours, told as reached nine weeks early, went into the pursuit's
 *  progress and where I am, was called "noted", and stayed ahead. Replayed on the turns of ten such evenings that change
 *  the pursuit itself (deepseek-flash): ended in 2 of 15, with this in 15 of 15; on 54 evenings that reached none, never. */
export const MILESTONE_AHEAD_STEP = ' A milestone (marked "a milestone of" its pursuit) they say they reached, or call done, ends the same way, '
  + 'by its own ref, even before its date: the pursuit it is a milestone of goes on, and noting it in that pursuit\'s where I am does not end it.';
/** 2026-12-27 — how the evening's answer mentions a pursuit, besides by its name.
 *  The step a morning suggested is no appointment: its reply was "swam 20 min, knee ok", the chat asked whether they had done
 *  the walk too, and with no answer the swim was never kept (thirty evenings played). And a plain "yes" to "Pursuit: Get back
 *  in shape. Reply to this with what you did." was "I can't tell from a plain yes".
 *  Replayed (deepseek-flash, `chat-prompt-optimization-log.md`): anything but the step itself was asked about first 22 of 24
 *  times, now 0 of 30; "yes" 6 of 6, now 0 of 11, and for two pursuits' steps 6 of 6, now 0 of 11. A dentist's appointment, or
 *  a second pursuit with no step, that they said nothing of is asked about as before, 35 of 37, after "yes" as well.
 *  ⛔ A yes is that only where the notice asked nothing else. Under "Would once a week be better?" it answers that
 *  ({@link rhythmReply}), as it does one that asks whether a date still stands, or how a race went. */
export const MENTIONED_BY_ANYTHING = 'A pursuit is mentioned by anything they did for it, or by why they did not: this morning\'s step was only an idea, so '
  + 'never ask whether they did that step. ';
export const MENTIONED_BY_YES = 'A pursuit is mentioned by anything they did for it, by why they did not, or by a plain "yes" (they did this morning\'s step) '
  + 'or "no" (they did not). That step was only an idea: when they tell you of something else they did for the pursuit, never ask whether they did that '
  + 'step too. ';
/** …and where no morning gave a step, for a pursuit asked about alone: of two, a plain "yes" does not say which. */
export const YES_WITHOUT_A_STEP = 'A plain "yes" says that they did something for the pursuit, a plain "no" that they did not. ';
/** …and beside anything else. 2026-12-27 — "one they do not name is left out" held for the pursuits too: "walked 30 min", on the
 *  first evening of two, was asked about again ("was that walk toward Get back in shape?", 28 of 48), and a "nope" to that
 *  recorded the pursuit as skipped. "called the plumber, walked 30 min" was recorded at once 1 time in 12, and is now 11. */
export const MENTIONED_WITHOUT_A_STEP = 'But a pursuit is mentioned by anything they did for it, or by why they did not. ';
/** …and once the chat has asked about the rest, of what they said before that. 2026-12-27 — five evenings with a task on the
 *  list: "sick" was asked about the passport, "no" answered that, and the pursuit went into `left_out`, as if they had said
 *  nothing of it. Only the reply that asks was told what mentions a pursuit. Replayed on that turn (deepseek-flash): "sick",
 *  "yes", "no" and "did it" kept for the pursuit in 29 of 60, and with these words in 71 of 72.
 *  ⛔ "in their first reply": a plain "no" now answers what they were asked, the passport. */
export const MENTIONED_BEFORE = ' A pursuit is mentioned by anything they did for it, or by why they did not (being ill, no time), in their first reply too, '
  + 'whatever that reply was about.';
export const MENTIONED_BEFORE_BY_YES = ' A pursuit is mentioned by anything they did for it, by why they did not (being ill, no time), or by a plain "yes" '
  + '(they did this morning\'s step) or "no" (they did not), in their first reply, whatever that reply was about.';
/** `first`: this turn asks about what they left out; without it, the chat has asked. */
const mentionedBy = (quote: ClosingQuote, items: readonly ClosingItem[] | undefined, first: boolean): string => {
  if (items === undefined) return '';
  const asksMore = !isEveningNotice(quote) || [...items, ...((items as ClosingDay).cite_only ?? [])]
    .some(item => item.rhythm_asked !== undefined || item.date_asked !== undefined || item.past_date !== undefined);
  if (items.some(item => item.morning_step !== undefined)) {
    return first ? (asksMore ? MENTIONED_BY_ANYTHING : MENTIONED_BY_YES) : asksMore ? MENTIONED_BEFORE : MENTIONED_BEFORE_BY_YES;
  }
  // A pursuit itself: a date of one, or of another thing they own, is cited by its `field`.
  if (!items.some(item => item.ref.collection === 'asset' && item.ref.field === undefined)) return '';
  if (!first) return MENTIONED_BEFORE;
  return !asksMore && items.length === 1 ? YES_WITHOUT_A_STEP : MENTIONED_WITHOUT_A_STEP;
};
const anyRecorded = (items: readonly ClosingItem[] | undefined): boolean =>
  items !== undefined && (items.some(item => item.recorded !== undefined) || ((items as ClosingDay).recorded_other?.length ?? 0) > 0
    || [...((items as ClosingDay).cite_only ?? []), ...((items as ClosingDay).cite_tasks ?? [])].some(item => item.recorded !== undefined));
/** The most items a note lists; the Agenda shows at most a dozen a day. */
export const CLOSING_ITEMS_MAX = 20;

/** How each closing note opens: the note rides on the end of the model's copy of the owner's message,
 *  and `withoutClosingNotes` finds it by these, so the two cannot drift apart. */
const CLOSING_NOTE_OPENINGS = {
  reply: '\n[This replies to their notice “',
  followUp: '\n[This may answer what you asked about their notice “',
  proposed: '\n[The record of their notice “',
  continued: '\n[Carrying on the close of their notice “',
  recorded: '\n[The close of their notice “',
  maybe: '\n[If this tells you how the day of their notice “',
  goesOn: '\n[Their notice “',
  typed: '\n[Recued asked them this evening how their day went: “',
} as const;

/** The owner's message without Recued's closing note on its end: what they said, as the waiting
 *  statements keep it (`appendUnfoldedUserMessage`). 2026-11-30 (the season drive) — kept with the
 *  note, a day's "which is not recorded yet … Close it now" rode into every later turn of "Your day"
 *  as something the owner had said, and the chat asked again about days long recorded (day 12 asked
 *  about Tuesday 1 December). A message without one is returned as it is. */
export const withoutClosingNotes = (message: string): string => {
  let at = -1;
  for (const opening of Object.values(CLOSING_NOTE_OPENINGS)) at = Math.max(at, message.lastIndexOf(opening));
  return at >= 0 && message.endsWith(']') ? message.slice(0, at) : message;
};

/** 2026-12-24 (D-347 §18) — what the owner wrote in a reply that quotes a day's notice, without the notice: Recued wrote
 *  that, and the record of the day holds it. A reply to anything else stays whole: what it quotes is what it is about. */
export const withoutDayNotice = (statement: string): string => {
  const reply = leadingJson(statement); const quote = reply?.value.reply_to; const message = reply?.value.message;
  if (typeof message !== 'string' || quote === null || typeof quote !== 'object' || (quote as { role?: unknown }).role !== 'notice') return statement;
  const { text } = quote as { text?: unknown };
  return typeof text === 'string' && TITLE.test(text.split('\n', 1)[0]!.trim()) ? `${message}${reply!.rest}` : statement;
};

/** D-342 §109 — the notice already asked. Even a reply that says nothing about the day can
 *  answer it. Keep the change on its own approval, ahead of any record. */
const rhythmReply = (items: readonly ClosingItem[] | undefined, followUp = false): string => {
  const item = items?.find(p => p.rhythm_asked !== undefined);
  if (!item) return '';
  const args = JSON.stringify({ kind: 'asset', id: item.ref.id, how_often: item.rhythm_asked });
  return 'The notice asked whether to bring up one pursuit less often. Do not ask it again. '
    + (followUp ? 'Act only if they clearly answer it now. A yes to something else does not count. ' : '')
    + 'If a yes could answer two questions, name both in one short sentence asking which they meant. Change nothing until they clarify. '
    + `For a clear yes or a request for less ("yes please", "yes, no time today either", "too much at the moment"), send work.update with ${args} alone for their approval before the day's record. `
    + 'If they name another schedule, use that instead ("only Sundays" changes just "days":["sun"]). If it cannot be set exactly, ask what would suit. '
    // 2026-12-27 — "yes! 25 min", the first evening done after three that were not, was taken as a yes to once a week.
    + 'On a no or a report of the day alone, leave the schedule as it is. "yes! 25 min", "yes, did it" and "yes, both" say what they did, not how often: that is the day alone, '
    + `and do not ask what the yes meant. "yes, ${item.rhythm_asked === 'weekly' ? 'once a week' : 'every other week'}. walked 25 min" says both. Never count or mention missed days. `
    + 'A reply about how often alone says nothing about doing or skipping anything. Record nothing for it.\n';
};

/** How to close the day, or days, a quoted notice is about: a line for the model's copy of the
 *  message, as the email door's note is (`mailChatMailNote`). Given the day's items, it lists each
 *  with its ref, so the model cites them and sees what was left out without reading the day
 *  itself; without them, it reads the day first (not an evening's, 2026-12-27: with none of its own, its notice says so,
 *  and the read held only what had been due before it, asked about again). `endsDay`: a close that ends its days (§10.47), whose last step asks
 *  for what was left undone (§10.48). */
export const closingDayNote = (quote: ClosingQuote, items?: readonly ClosingItem[], endsDay = false, goesOn = false): string => {
  const one = quote.from === quote.to;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  const listed = items !== undefined && items.length > 0;
  const known = listed || (items !== undefined && (isEveningNotice(quote) || (goesOn && one)));
  return `${CLOSING_NOTE_OPENINGS.reply}${quote.title}”, about ${days}.`
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + rhythmReply(items)
    + (goesOn ? 'If the message tells you of something they did, or will not do:\n'
      : `If the message tells you how ${one ? 'that day' : 'those days'} went, close ${one ? 'it' : 'each'}:\n`)
    + numbered([
      ...(known ? [] : [`Read ${one ? 'the day' : 'each day'} with situation.query (time ${one ? quote.from : 'that day'}) for each item's ref.`]),
      ...closingSteps(quote, listed, goesOn ? 'goes_on' : true, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay, false, anyPastMilestone(items), anyDateAsked(items), earlyOf(items), anyMilestoneAhead(items), mentionedBy(quote, items, true)),
    ])
    + ']';
};

/** D-343 (the owner, 2026-11-14: "it can ask about the missing pieces first, then propose the
 *  approval all together") — the turn after the one that asked about what they left out. Their
 *  answer quotes no notice, so it carries the notice and its items again. */
export const closingFollowUpNote = (quote: ClosingQuote, items?: readonly ClosingItem[], proposed = false, endsDay = false): string => {
  const one = quote.from === quote.to;
  const listed = items !== undefined && items.length > 0;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  // D-343 — the record is proposed and waits for their yes: a change to it is the whole day again,
  // which replaces the one waiting. Without the items here, a changed record lost its refs (live).
  if (proposed) {
    return `${CLOSING_NOTE_OPENINGS.proposed}${quote.title}”, about ${days}, waits for their approval. If this changes what to record, `
      + `propose the whole day again in one episode.record call${one ? ` with day ${quote.from}` : ' per day'}: it replaces the one waiting.`
      + (listed ? ` ${itemList(items)}\n` : ' ')
      + citeBlock(items)
      + rhythmReply(items, true)
      // 2026-11-30 — a day proposed again keeps the pursuit each item served.
      + 'Each item done or skipped, in their words, with its ref and, for one that served a pursuit, that pursuit\'s ref as `pursuit`; '
      // 2026-12-13 (D-342 §78) — never one of their other pursuits, though what they said of one is recorded, as the
      //   record step says. 2026-12-23 (D-343 §10.56) — and one they said to leave out, as the record step says.
      + `anything else they did, with no item; a pursuit among the items they said nothing of${anyRecorded(items) ? NOT_ONE_RECORDED : ''}, or said to leave out, in`
      + ' `left_out`, by its ref (their '
      + 'other pursuits were not asked about and never go in it, though what they said of one is still recorded, citing it); '
      // 2026-12-04 — and something done on another day, kept on it again; 2026-12-23 (D-343 §10.55), or something that
      //   happened then, as the record step says.
      + 'something they did, or that happened, on another day, with that day as its record\'s `day`. '
      + `${CLOSES_STEP}]`;
  }
  return `${CLOSING_NOTE_OPENINGS.followUp}${quote.title}”, about ${days}, `
    + 'which is not recorded yet.'
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + rhythmReply(items, true)
    // D-343 ruling 24 — asked once, it closes now; an item still not mentioned is left out.
    + `Close ${one ? 'it' : 'each day'} now${items?.some(item => item.rhythm_asked !== undefined) ? ' only if they also told you how the day went' : ''}:\n`
    + `${numbered(closingSteps(quote, listed, false, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay, false, anyPastMilestone(items), anyDateAsked(items), earlyOf(items), anyMilestoneAhead(items), mentionedBy(quote, items, false)))}]`;
};

/** 2026-12-27 (D-343 §10.68) — the evening's question a linked chat still holds unanswered (`standingEveningOf`), and whether
 *  another notice reached them after it: a bare "done" may answer that one. */
export interface StandingEvening { readonly quote: ClosingQuote; readonly another_since?: true }
/** 2026-12-27 (D-343 §10.68) — the note of a message the owner typed on the evening its question went out, quoting nothing: it
 *  may be the answer, or about something else. Played for thirty evenings, "did it", "no, work was crazy" and "sick" were put
 *  on the day before (5 of 6), on today with no question asked, or nowhere: the model does not see a notice (D-338), so it
 *  went by the last day the conversation speaks of. Said to be the evening's, with the day and its items, 203 of 208 were kept
 *  on the right day at once (19 of 60 without), and a message about milk, the weather or a reminder was left as it is.
 *  `said`: what they typed since the question that no record holds. Without it, "walked 30 min", then "nope" to "And the
 *  book?", recorded the book alone (walk kept 1 of 16), and a turn carrying on after the milk's yes said only that the milk
 *  is on the list (0 of 4 for "did my walk. also add milk"). `asked`: the turn before changed nothing, so what they left out
 *  was asked for. `continued`: the turn that carries on after they answered an approval.
 *  2026-12-27 — an English verb can be the same told and ordered: "put up the shelf in the hall", typed as the answer, was looked
 *  up or made a task (7 of 8), and so were 38 of 48 such answers. Told how to read them, 12 of 48, none of them made a task, and
 *  what they asked for stayed a request (32 of 32). "Say what they did", without "that day", did less. Quoted, the question
 *  itself says it (54 of 56 without the sentence).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
export const closingTypedNote = ({ quote, another_since }: StandingEvening, items: readonly ClosingItem[] | undefined,
  { said = [], asked = false, continued = false }: { readonly said?: readonly string[]; readonly asked?: boolean; readonly continued?: boolean } = {}): string => {
  const day = quote.to; const listed = items !== undefined && items.length > 0;
  const typed = said.map((words) => `“${words}”`).join(', ');
  return `${CLOSING_NOTE_OPENINGS.typed}${quote.title}”, about ${day}. `
    + (continued ? `It is not recorded yet. They typed since: ${typed}. If that says how the day went, record it now, in this turn. If it does not, this turn is `
      + 'not about the day: do not mention it or ask about it. '
      : `${typed === '' ? 'They have not answered it yet' : 'It is not recorded yet'}, and they did not quote it, so this message may be their answer${typed === '' ? '' : ' or the rest of it'}, `
        + 'however short ("did it", "no", "nothing", "sick"), or it is about something else: then do only that, and say nothing of the question. '
        + (typed === '' ? '' : `They typed this evening, before this message: ${typed}. What that says of how their day went is about ${day} too, and goes in the `
          + 'same record, but nothing they only asked for. '))
    + (another_since === true ? 'Another notice of Recued\'s reached them after it, which you do not see: when the message could just as well '
      + 'answer that one ("done", "did it", "ok"), ask in one short line which they mean, and record nothing until they say. ' : '')
    + `An answer is about ${day}, never about an earlier day.`
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + rhythmReply(items)
    // Quoted, the question is read right there. Typed, a plain "yes" was asked back every time ("the walk, or once a week?", 12 of 12).
    + (items?.some((item) => item.rhythm_asked !== undefined) === true ? 'That question was the notice\'s last, so a plain "yes", "ok" or "no" answers it alone. ' : '')
    + 'They were asked what they did, so words that could be an order ("put the bins out", "cut the report to one page", "set up the tent for the '
    + 'weekend") say what they did that day. A request asks for it or names what is kept here ("can you …", "put milk on my list", "set a reminder for 8").\n'
    + 'If the message tells you how that day went, close it:\n'
    + numbered([
      ...(items !== undefined ? [] : [`Read the day with situation.query (time ${day}) for each item's ref.`]),
      ...closingSteps(quote, listed, !asked, anyRecorded(items), anyPastDate(items), targetsOf(items), true, continued, anyPastMilestone(items), anyDateAsked(items), earlyOf(items), anyMilestoneAhead(items), mentionedBy(quote, items, !asked)),
    ])
    + ']';
};

/** 2026-12-02 (the owner: "go ahead with 1 and 2") — a close with a pursuit's target, once its day is recorded: the turns
 *  after the record's yes (the one carrying on, the owner's answer to whether they reached it, the one after an ending's
 *  yes) carried no note, the close being over. Live, one recorded the day again (1 of 6), and one never made the progress
 *  update it had been told to make after the record (1 of 3). `owner`: a turn the owner's own message opened. A turn
 *  that carries on after an approval is told to end a pursuit only once they said so: told there to end one when they
 *  say they reached it, the model ended it unasked in such a turn (live, 4 of 17), the owner not having answered yet. */
export const closingRecordedNote = (quote: ClosingQuote, owner: boolean,
  { target = true, sentBack = [] }: { readonly target?: boolean; readonly sentBack?: readonly ClosingSentBack[] } = {}): string => {
  const one = quote.from === quote.to;
  return `${CLOSING_NOTE_OPENINGS.recorded}${quote.title}”, about ${one ? quote.from : `${quote.from} to ${quote.to}`}, is recorded: `
    + `do not record ${one ? 'that day' : 'those days'} again${owner
      // 2026-12-25 (D-343 §10.66) — or something to leave out of it: read as forbidden, "leave it out" was looked up in the
      //   tools for two rounds, then the day sent again without it.
      ? ', only something new they tell you of it, or one they now want left out (`left_out`)' : ''}.`
    + sentBackSentence(sentBack)
    // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped, and user may
    //   want to keep the pursuit even after the goal is reached, such as long term habits") — ended only once they are done
    //   with it: was "When they say they reached what a pursuit was working toward, end it".
    // 2026-12-20 (D-342 §91) — and a next target they name for one is its own (`NEXT_TARGET_STEP`): what next is often asked
    //   beside the record, and answered in the turn after its yes.
    + (!target ? ']' : owner ? ' When they say they are done with a pursuit they reached, end it with work.update and `ended_as` '
      + `(\`reached\`), sent alone; reaching its target alone does not end it. ${NEXT_TARGET_STEP}]` : ' End a pursuit only once they have said they are done with it.]');
};

/** 2026-12-05 (the owner: "do the still open items") — the answer to a reply to the morning's notice that asked about the
 *  day and changed nothing (`tentative`): its items' refs, for a record the answer may bring, and nothing more. The
 *  closing-day drive's "I didn't call the plumber, leave it out." came with no note, so its record cited no task and
 *  ticked none off, unless the model read the day again first (HEAD right 1 of 3). Not the close's steps: a reply to the
 *  morning's notice is most often a plan, and told to close the day the chat asked at 9:00 whether the plumber call had
 *  happened (2026-11-15). One day's notice only. */
export const closingTentativeNote = (quote: ClosingQuote, items: readonly ClosingItem[] | undefined): string =>
  items === undefined || items.length === 0 || quote.from !== quote.to ? ''
    : `${CLOSING_NOTE_OPENINGS.maybe}${quote.title}” went (${quote.from}), and you record it: one episode.record call with day `
      + `${quote.from}, each item done or skipped in their words with its ref, anything else they did as a record of its own with no item, `
      + `nothing for one they said to leave out; that call also closes what it records as done (a task, a bill or other commitment, a booking). ${itemList(items)}]`;
/** 2026-12-27 (D-343 §10.67) — the turn after the yes to a record of a day that goes on. The evening before, the chat had said
 *  "That's your day closed", and it said so again at ten past nine in the morning: 21 of 24 replayed, and with this 0 of 24.
 *  `recorded`: what that turn is told as well ({@link closingRecordedNote}), kept as one note. */
export const closingGoesOnNote = (quote: ClosingQuote, recorded = ''): string => {
  const one = quote.from === quote.to; const over = `not over: do not say that ${one ? 'it is' : 'they are'} closed or done.]`;
  return recorded === '' ? `${CLOSING_NOTE_OPENINGS.goesOn}${quote.title}” is about ${one ? 'a day that is' : 'days that are'} ${over}`
    : `${recorded.slice(0, -1)} ${one ? 'That day is' : 'Those days are'} ${over}`;
};
/** Whether a turn changed something (a write, held or made): a reply to the morning's notice that did was a plan. */
const changedSomething = (toolNames: readonly string[]): boolean => toolNames.some((name) => name !== 'episode.record'
  && (TIER1_CLASSIFICATIONS as Readonly<Record<string, string>>)[name] === 'write');

/** 2026-12-04 (the owner: "fix the remaining case") — a pursuit's update a close's turn sent back as not asked yet (D-337
 *  slice K: another write of the turn already waited for the owner), kept until a later call makes it. The turn carrying on
 *  after the owner's answer reads only the calls they answered: told in general to make it ("If a pursuit's progress they
 *  gave is not updated yet … update it now"), the model asked whether the pursuit was reached instead, and the number the
 *  owner gave was never kept (live, 1 of 8). Named by its call, it is made as it was. */
export interface ClosingSentBack { readonly tool_name: string; readonly args: Readonly<Record<string, unknown>> }
/** 2026-12-05 (the owner: "do the still open items") — and a pursuit's ending sent back, named on its condition: whether the
 *  owner said so is the conversation's, which the close cannot read. The six-week year's pilot: on the owner's "Yes, that
 *  was the whole course", the turn called the progress, the ending and the record in one round; the progress went to the
 *  owner, the ending and the record were sent back (an ending goes alone, §10.32). The turn after the progress's yes made
 *  the record, and the one after the record's yes told the owner "the Learn Spanish pursuit is now marked as reached", with
 *  nothing ending it (1 of 1). Its card is still the owner's yes. */
const sentBackSentence = (sentBack: readonly ClosingSentBack[]): string => {
  const changes = sentBack.filter((call) => call.args.ended_as === undefined);
  const endings = sentBack.filter((call) => call.args.ended_as !== undefined);
  return (changes.length === 0 ? ''
    : ` ${changes.length === 1 ? 'This change was' : 'These changes were'} sent back as not asked yet and not made since: `
      + `${changes.map((call) => `${call.tool_name} ${JSON.stringify(call.args)}`).join('; ')}. Make ${changes.length === 1 ? 'it' : 'them'} now, `
      + `as ${changes.length === 1 ? 'it was' : 'they were'}.`)
    + endings.map((call) => ` This ending was sent back as not asked yet and not made since: ${call.tool_name} ${JSON.stringify(call.args)}. `
      + `If they said ${call.args.ended_as === 'let_go' ? 'they are letting it go' : 'they are done with it, having reached it'}, propose it now, as it was, sent alone; `
      + 'if they did not, leave it.').join('');
};
/** A pursuit's change a close keeps when it is sent back: its update (readings, attributes), or (2026-12-05) its ending, by
 *  its id and `ended_as` alone (an ending goes alone: its handler refuses another field beside it). */
const pursuitChange = (call: { readonly tool_name: string; readonly args: unknown }): Readonly<Record<string, unknown>> | undefined => {
  const { args } = call;
  if (call.tool_name !== 'work.update' || args === null || typeof args !== 'object' || Array.isArray(args)) return undefined;
  const fields = args as Record<string, unknown>;
  if (fields.kind !== 'asset' || typeof fields.id !== 'string') return undefined;
  if (fields.ended_as === 'reached' || fields.ended_as === 'let_go') return { kind: 'asset', id: fields.id, ended_as: fields.ended_as };
  return fields.ended_as === undefined && (fields.readings !== undefined || fields.attributes !== undefined) ? fields : undefined;
};
/** A row's own id, whichever way a call names it: `p1`, or the long `we1:asset:recued.asset:local:p1` that a read hands out. */
const ownId = (id: unknown): unknown => {
  try { return typeof id === 'string' ? parseQualifiedWorkEntityId(id)?.record_id ?? id : id; } catch { return id; }
};
/** Does a later call make a sent-back one: the same thing, and every field the sent-back one changed. 2026-12-27 — the same
 *  thing in either form of its id: sent back by one and made by the other (10 of 36 calls), "that's 4 sessions now" was still
 *  "not made since" on the next evening, and a plain "yes" there brought a second approval for it. */
const makes = (later: Readonly<Record<string, unknown>>, sent: ClosingSentBack): boolean => ownId(later.id) === ownId(sent.args.id)
  && Object.keys(sent.args).every((field) => field === 'kind' || field === 'id' || later[field] !== undefined);

/** D-343 (2026-12-02, the year time-lapse) — the turn that carries on after the owner answered a write the close held
 *  (`held_results`): the close's steps again, as the turn it continues had them (`first`: that turn was the reply to
 *  the notice, so the question about what they left out was never asked). Without them, 2 evenings of 52 whose first
 *  call was the progress update alone, held for the owner's yes, ended "Day recorded." with nothing recorded.
 *  2026-12-13 (D-342 §75) — but the reply can hold a write and ask in the same answer: then the question was asked, and
 *  a yes to the write is no answer to it (`CONTINUED_NOT_AN_ANSWER`). */
export const closingContinuedNote = (quote: ClosingQuote, items: readonly ClosingItem[] | undefined, first: boolean,
  sentBack: readonly ClosingSentBack[] = [], endsDay = false, offered = items?.some(item => item.rhythm_asked !== undefined)): string => {
  const one = quote.from === quote.to;
  const listed = items !== undefined && items.length > 0;
  const days = one ? quote.from : `${quote.from} to ${quote.to}`;
  return `${CLOSING_NOTE_OPENINGS.continued}${quote.title}”, about ${days}: it is not recorded yet, and what they said of it is above.`
    // 2026-12-04 — and a pursuit's update the close sent back, by its call.
    + sentBackSentence(sentBack)
    + (listed ? ` ${itemList(items)}\n` : ' ')
    + citeBlock(items)
    + `Carry on closing ${one ? 'it' : 'each day'}${offered ? ' only if they also told you how the day went' : ''}:\n`
    + `${numbered(closingSteps(quote, listed, first, anyRecorded(items), anyPastDate(items), targetsOf(items), endsDay, true, anyPastMilestone(items), anyDateAsked(items), earlyOf(items), anyMilestoneAhead(items), mentionedBy(quote, items, first)))}]`;
};

/** 2026-12-02 — the tools a turn's calls proposed or ran, for `end`: a call sent back proposed nothing. Live, the record
 *  the model made beside the progress update came back "Not asked: an earlier call in this turn (work.update) is waiting
 *  for the user's approval", counted as proposed all the same, and the turn after the owner's yes carried no note. A call
 *  waiting for the owner is `awaiting_approval`. 2026-12-25 (D-343 §10.66) — nor is one that only takes something off the
 *  day its record: named here, it would end the close with nothing of the evening recorded. */
export const closingToolNames = (calls: ReadonlyArray<{ readonly tool_name: string; readonly status: string; readonly reason?: string;
  readonly args?: unknown }>): string[] =>
  calls.filter((call) => (call.status !== 'error' || call.reason === 'awaiting_approval')
    && (call.tool_name !== 'episode.record' || recordsADay(call))).map((call) => call.tool_name);
/** 2026-12-25 (D-343 §10.66) — whether a call, held or made, is the record of a day: not one that only takes something off it. */
export const recordsADay = (call: { readonly tool_name: string; readonly args?: unknown }): boolean =>
  call.tool_name === 'episode.record' && !episodeRecordOnlyLeavesOut(call.args);
/** D-343 (2026-11-14) — whether a record of that day still waits for the owner among a conversation's plans. */
export const dayRecordWaits = (plans: ReadonlyArray<{ readonly tool: string; readonly args: unknown; readonly status: string }>,
  day: string): boolean =>
  plans.some(({ tool, args, status }) => status === 'proposed' && recordsADay({ tool_name: tool, args })
    && args !== null && typeof args === 'object' && (args as { day?: unknown }).day === day);

const itemLine = (item: ClosingItem): string => `- ${item.title} ${JSON.stringify({
  collection: item.ref.collection, id: item.ref.id, ...(item.ref.field !== undefined ? { field: item.ref.field } : {}) })}`
  + (item.progress !== undefined ? ` (${item.progress})` : '')
  // 2026-12-22 (D-343 §10.54) — the step this morning gave it.
  + (item.morning_step !== undefined
    ? ` (this morning's step${STEP_AT.test(item.morning_step) ? ' ' : ': '}${item.morning_step})` : '')
  // 2026-12-15 (D-342 §80) — a milestone, by the pursuit it is one of.
  + (item.milestone_of !== undefined ? ` (a milestone of ${item.milestone_of})` : '')
  + (item.past_date !== undefined ? ` (its target date, ${item.past_date}, has come)` : '')
  // 2026-12-16 (D-342 §84 slice 4) — a date the notice asked whether it still stands.
  + (item.date_asked !== undefined ? ` (the notice asked whether its date, ${item.date_asked}, still stands)` : '')
  + (item.rhythm_asked !== undefined ? ` (the notice offered ${item.rhythm_asked === 'weekly' ? 'once a week' : 'every other week'})` : '')
  + (item.due !== undefined ? ` (due ${item.due})` : '')
  // 2026-12-13 (D-342 §77) — a pursuit ended while the close was open, as the app names its ending.
  + (item.ended !== undefined ? ` (ended: ${item.ended === 'let_go' ? 'let go' : 'reached'})` : '')
  + (item.recorded !== undefined ? ` (already recorded: ${item.recorded})` : '');
/** 2026-11-30 — the owner's other pursuits, for a record about one; never asked about.
 *  2026-12-07 (D-343 §10.43; the owner: "go ahead", to "Close the day ticks off only tasks on that day's list") — and their
 *  open tasks that are not the day's, for a record of one they did all the same: the §36 season drive's podcast, due on
 *  the Sunday and listened to on the Saturday, was recorded with no item and stayed open, the Sunday asked about it again,
 *  and the Monday's "Spanish done" ticked it off. 2026-12-24 (D-343 §10.61) — and the bills and other commitments due soon,
 *  when there are any. */
const citeBlock = (items: readonly ClosingItem[] | undefined): string => {
  const cite = (items as ClosingDay | undefined)?.cite_only ?? [];
  const tasks = (items as ClosingDay | undefined)?.cite_tasks ?? [];
  return (cite.length > 0 ? `Not asked about, but cite one when what they say is about it — their other pursuits, each with its ref:\n${cite.map(itemLine).join('\n')}\n` : '')
    + (tasks.length > 0 ? 'Not asked about, but cite one as done when they say they did it — their open tasks'
      + `${tasks.some((item) => item.ref.collection !== 'task') ? ', bills and other commitments' : ''} due another day or with no date, `
      + `each with its ref:\n${tasks.map(itemLine).join('\n')}\n` : '');
};
const itemList = (items: readonly ClosingItem[]): string => `Its items, each with its ref:\n${items.map(itemLine).join('\n')}`
  + (((items as ClosingDay).recorded_other?.length ?? 0) > 0
    ? `\nAlready recorded with no item: ${(items as ClosingDay).recorded_other!.map(line => `${line.title} (${line.outcome})`).join('; ')}` : '');
/** D-343 (2026-11-15) — the step a day already partly recorded (from another conversation) adds. */
const RECORDED_STEP = 'What is already recorded (marked so, or listed as already_recorded) was recorded earlier, maybe from another conversation: do not ask about it, '
  + 'and record it again only if they now say something different (a record of the same item replaces it). '
  + 'Do not record again what they already said in other words.';
/** 2026-12-27 (D-343 §10.67) — and in the record step, of a pursuit: `left_out` takes a record off its day. Their morning said
 *  "not today, knee hurts", the evening "read a bit, that was all", and the evening's record took the knee off again: 19 of
 *  72 replayed (deepseek-flash). With the same said in {@link RECORDED_STEP} alone it still did, 3 of 42; said here, 0 of 54. */
const NOT_ONE_RECORDED = ' (unless it is already recorded)';
const numbered = (steps: readonly string[]): string => steps.map((step, n) => `${n + 1}. ${step}`).join('\n');
/** 2026-12-11 (D-343 §10.48; the owner: "go ahead", to the evening close saying what it did not do) — the last step of
 *  a close that ends its days: its record, made, takes what was said before they ended off the waiting list, done or
 *  not (§10.47), so a request still undone is said once, with why, before it goes. Replayed on the D-342 §36 seasons'
 *  closes (Qwen, 8 draws a row): the morning's move, asked about and never answered, went unmentioned in 4 of 16 as
 *  captured and in 0 of 15 with this; no close called a done move undone or made it again, and each still recorded.
 *  Not "offer once to remember a rule" beside it: the close already saved one said that day with memory.write (6 of 7),
 *  and told to offer, it asked instead (0 of 8 saved). */
const NOT_DONE_STEP = 'Then, if something they asked you to do in pending_user_statements is still not done and you are not doing it '
  + 'now, say so in one line, with the reason.';
/** 2026-12-13 (D-342 §75; the owner: "do next", the second ask after a record) — a turn carrying on the reply's close
 *  (`closingContinuedNote`, `first`) after the owner answered an approval. The reply had held a write and, in the same
 *  answer, asked about the items they left out; the turns after each yes recorded the day with no answer ("The user did
 *  not answer my previous question … so per the instructions I will leave them out"), and the one after the record's
 *  yes asked again (P and S: 2 of the 148 saved evenings with a record; the reply held a write and asked on 4 of 147).
 *  Replayed on the six turns of P, Q and S in that state: recorded 17 of 48 as is, 0 of 48 with this; asked again 47 of
 *  48 (the 48th: "I'm still waiting for your answer about …"); the let-go proposed as often (20 of 24); a turn whose
 *  reply never showed the question still asked it (T, 8 of 8).
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const CONTINUED_NOT_AN_ANSWER = 'Answering an approval does not answer your question: if you asked it and they have only answered '
  + 'approvals since, record nothing yet. ';
/** 2026-12-20 (D-342 §91; the owner: "fix and build yes", to "a next goal for a reached pursuit goes on the same pursuit,
 *  number and date together") — a next target the owner names is the pursuit's own. Live (flash, the closing-day drive's
 *  reached_next): told "That's the 5 km goal done! Next: 10 km, by … 10 June 2028.", the evening proposed a new "Run 10 km"
 *  pursuit 6 of 6, linked to nothing, and ended the run as reached 3 of 6 (two running pursuits, or the run's history left
 *  on an ended one). The same pursuit with a new target keeps its history and its line: a new target replaces a reached
 *  one (§61), and its date goes with it (§90). In the close's steps beside "Anything else they ask for (a new pursuit …)",
 *  which the new pursuit followed, and after the record's yes, where the owner answers what next.
 *  ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const NEXT_TARGET_STEP = 'A next target they give for one of their pursuits, even one they say they reached or are done with, is that '
  + 'pursuit\'s new target, not a new pursuit and not its end: set it on that pursuit with work.update, the number as `attributes.target` '
  + 'and its day, if they give one, as `dates` ({"target_on": "YYYY-MM-DD"}), both in the one call, with `title`, its new name, if its '
  + 'name says the old target.';
/** 2026-12-27 (D-343 §10.67) — whether today goes on, on the owner's clock, for a reply to a notice about it: until its evening
 *  asks (`asksAt`, `HH:MM`), or until six where no evening does. See {@link goesOnStep}. */
export const todayGoesOn = (at: number, zone: string, asksAt = '18:00'): boolean =>
  new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at) < asksAt;
/** …and the first step of a reply to a notice about a day, or a week, that goes on. Told to ask about what they left out,
 *  "done! 25 min", at ten past nine under the morning's "Your day", was asked whether the passport and the plants were done,
 *  skipped or to be left out (32 of 32 replayed), and "not today, knee hurts" recorded both as skipped for the knee (33 of
 *  40). A bare "done!" ticked off the passport and the plants and lost the walk (17 of 24): it is asked which. The evening
 *  asks about the rest, or nobody does. */
const goesOnStep = (one: boolean): string => `${one ? 'That day is' : 'Those days are'} not over. Record at once only what they say they did, or say they `
  + 'will not do, and nothing else: what they did, or a no, is about the item that their words fit, and never ask about the other items, there is still '
  + 'time for them. If their words fit several alike, ask which, and record nothing yet. What they plan, ask about or want moved is no record.';
/** 2026-12-27 (D-343 §10.67) — that a day's read lists what is due another day apart (`not_asked_about`), beside the day's own
 *  (`clusters`) and, if the evening asks about any, its `pursuits`. */
export interface ClosingApart { readonly pursuits: boolean }
/** Ask first, then one record that also ticks off what they did: the day is one approval. Before
 *  2026-11-14 it was record first, tick off after, then ask, so a partial reply cost the owner a
 *  record, a tick-off and a second record to approve. `continued`: the turn carrying on after a yes
 *  (`closingContinuedNote`). */
const closingSteps = (quote: ClosingQuote, listed: boolean | 'result', first: boolean | 'goes_on', recorded = false, pastDate = false,
  targets: readonly string[] = [], endsDay = false, continued = false, pastMilestone = false, dateAsked = false,
  early: readonly string[] = [], milestoneAhead = false, mentioned = '', apart?: ClosingApart): string[] => {
  const one = quote.from === quote.to;
  // 2026-12-27 (D-343 §10.67) — "every one of its items", as their heading calls them: told "every item above", 11 of 184
  //   replies were asked about the open tasks listed above too, under "Not asked about"; told this, 0 of 184.
  const every = apart !== undefined ? `every item in \`clusters\`${apart.pursuits ? ' and `pursuits`' : ''}`
    : listed === 'result' ? 'every item in this result' : listed ? 'every one of its items' : 'every item on the notice';
  return [
    ...(recorded ? [RECORDED_STEP] : []),
    // D-340 slice 3 — a stream's reminders are not the day's items: each has its own answers. Without
    // this, 3 of 3 live closes asked whether to record a reminder due next month as skipped.
    // D-343 ruling 24 (the owner, 2026-11-30): "allow user not to mention certain items and it is simply
    // skipped on recording ... it is also OK to ask once". "Change nothing until they answer" lost 5 of
    // 14 evenings in the season drive: asked again after "That's everything for today", the day was
    // never recorded, and what the owner had asked for alongside it ("start meditating") waited on it.
    // 2026-12-02 — and a pursuit whose target date has come, asked how it went before the record: told it as a step after
    //   the record (live), the model recorded "No run today" for the half marathon and never asked about the race.
    ...(first === 'goes_on' ? [goesOnStep(one)] : first ? [`If they did not mention ${every}${quote.reminders ? ' (not the notice\'s Reminders, which they answer separately)' : ''}`
      + `${pastDate ? ', or did not say how a pursuit went whose target date has come (marked so)' : ''}, `
      + `ask once about the ones they left out (did they do it, skip it, or should it be left out?)${pastDate ? ' and how that pursuit went' : ''} `
      + 'and record nothing until they answer. '
      // 2026-12-16 (D-342 §82; the owner: "do redundant-question fix and commit") — an item named in words said of another is mentioned.
      //   Told "I played at the New Year concert at Mum's today … That's the concert milestone done.", the turn after the
      //   milestone's yes asked whether they went to the concert: "The calendar event is 'New Year concert at Mum's'. The
      //   milestone is 'Play at New Year concert at Mum's'. They are distinct items." (its reasoning, live); the pursuits
      //   demo's wedding asked "how did 'Play the piano again' go today?" of the owner who had just played at it.
      + 'An item they name is mentioned, even in words they said of another ("we ran the parkrun" mentions the parkrun); one they '
      + 'do not name is left out, however likely it is that they did it. '
      + mentioned
      + (continued ? CONTINUED_NOT_AN_ANSWER : '')
      + 'When they answer, record without asking again, leaving out any item they still did not mention.'
      + (apart !== undefined ? ' `not_asked_about` is due another day: never ask about it, but cite one as done when they say they did it.' : '')]
      // 2026-12-23 (D-343 §10.59; the owner: "Fix it, then rerun") — from their first reply as much as the answer.
      //   Case 1's year 2, part 3, run 6: "We're off to Connemara next Saturday for a week, so no running until we're
      //   back on Friday the 6th of October", held for the record by the close's first two turns; the answer "I
      //   skipped Feel well again today. The rest went as planned." was recorded alone, the pause lost, and the
      //   morning they drove to Connemara suggested a 22.4 km run. Replayed on that turn (deepseek-flash, 48 draws):
      //   the pause kept 20 of 47; "since the notice, in their first reply as in this answer" 41 of 46; with "about
      //   the day and the days ahead" 46 of 46, the rest of its record as before. On six other such turns, 16 draws
      //   each, the records as before. A turn carrying on after a held write has no answer of its own: "their
      //   answer".
      : ['Do not ask about the items again: record now, from everything they said about the day and the days ahead, in '
        + `their first reply as in ${continued ? 'their' : 'this'} answer, `
        + `leaving out any item they did not mention.${mentioned}`]),
    // 2026-12-02 (the year time-lapse) — the half marathon's race came and went, the pursuit active 33 weeks after, a
    //   long run offered most mornings, and no evening asked. First, before the record: told it after the record, the end
    //   was proposed beside it, sent back "not asked yet", and the turn after the record's yes (no longer the close's)
    //   asked "Would you like me to mark the pursuit as reached?" or said nothing of it (live, 2 of 5). Before it, the
    //   turn after the end's yes carries the close on (§10.27) and records.
    //   Asked with what was left out until they say: told only what to do once they had, a model read "No run today" as
    //   all there was and recorded (live, 1 of 2).
    // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — a race run
    //   ends nothing: asked how it went and what next together, ended first only when they are done with it (was "if they
    //   reached it"), and asked what next when they say only how it went. Replayed, 6 answers an arm, on the drive's first
    //   rounds: "No run today. Did my Spanish lesson." asked how the race went 6 of 6 with these words, recorded at once 0
    //   (the words before: 2 to 5 of 6 by capture); told "what they want next" alone it asked that instead 5 of 6, told "when
    //   they have not said which, record the day and ask …" it recorded at once 6 of 6. "Ran the half marathon on Sunday,
    //   finished in 2 hours 5 minutes!" ended it 2 of 6 before, 0 of 6 with these words; the turn after "I ran it on Sunday,
    //   finished in 2 hours 5 minutes." ended it 4 of 5 before, 0 of 6 with these words, what next asked 6 of 6, the day
    //   recorded 6 of 6 (told only to ask what next "before anything ends", 1 of 6 recorded, and live the day went unrecorded
    //   3 of 3). "only once they say they are done with it … (running it or finishing it is not saying so)": live, a first
    //   answer that asked only what next, given "I ran it on Sunday …", ended it 1 of 3 on "if they are done with it"; that
    //   turn re-sent, 0 of 6 with either.
    // 2026-12-12 (D-342 §63; the owner: "go ahead") — how it went in a question of its own: told only "how it went first", the
    //   first answer asked what next alone in 3 of 7 live evenings (slice 2's 2 of 3, 1 of 4 at 8c61a3bc36), and an owner who
    //   answered "I'll keep going with it as it is" was never asked how the race went: it went unrecorded (4 of 4). Replayed on
    //   the four first answers of that baseline, 4 answers each: how it went asked 8 of 16, with these words 15 of 16 ("How did
    //   the half marathon go? And what would you like to do next with it …"); what next 16 of 16 either way. A sentence for the
    //   turn after ("If you asked them only what they want next …, ask how it went, once") asked it 0 of 4 where it had not
    //   been asked and again 7 of 12 where it had: not built.
    // 2026-12-20 (D-342 §91; the owner: "fix and build yes") — a new target among what next, set with its date in one call.
    //   The pursuits demo's year 1: on the birthday "Run 5 km without stopping" came to its date, reached, and the owner said
    //   "That's the 5 km goal done! Next: 10 km, by the 10 km race in the Phoenix Park next June, Saturday the 10th of June
    //   2028." Told "if they give it a new date, set that first", the close moved the date alone, and the run read "5 km by
    //   June 2028", reached, the rest of the year (§90 refuses that call now).
    ...(pastDate ? [`A pursuit whose target date has come (so marked)${first ? ' is asked about with the ones they left out until they say how it '
      + 'went and what they want next with it: ask both together, how it went first, in a question of its own ("How did it go?"), then whether '
      + 'they want a new target or date, to keep on with it '
      + 'as it is, or to end it (its day coming does not end it). Once they say' : ''}: only once they say they are done with it, or are `
      + 'letting it go (running it or finishing it is not saying so), end it first, '
      + 'with work.update and `ended_as` (`reached` or `let_go`), sent alone; if they give it a new target or date, set that first, with '
      + 'work.update (`attributes.target` for a target, `dates`: {"target_on": "YYYY-MM-DD"} for a date, both in the one call when they '
      + 'give both). The day\'s record comes after their yes.'
      + (first ? '' : ' If they say only how it went, record the day now and, beside it, ask in a few words what they want next with it: '
        + 'a new target or date, keeping on with it as it is, or ending it; running it does not end it.')] : []),
    // 2026-12-15 (D-342 §80; the owner: "go with #1", to "Close the day would tell the AI that a milestone the owner calls
    //   reached or done is ended as reached with their approval, not just recorded, and that the piano goes on") — a
    //   milestone is a checkpoint on its pursuit's path, not a pursuit to keep on with: the pursuits demo's third year
    //   recorded "That's the Christmas milestone done." as the day's outcome for the milestone, said "That is a beautiful
    //   milestone to reach", and neither ended it nor asked (1 of 3 years; the other two asked).
    ...(pastDate && pastMilestone ? ['A milestone (marked "a milestone of" its pursuit) is a checkpoint on that pursuit\'s path, not a pursuit '
      + 'to keep on with: for it, saying they reached it or did it ("done" says so too) is saying they are done with it, so end the '
      + 'milestone first, as reached, with work.update and `ended_as` (`reached`), sent alone, without asking what next with it; the day\'s '
      + 'record comes after their yes. The pursuit it is a milestone of goes on: never end it, or ask whether to, because a milestone of '
      + 'it was reached.'
      // 2026-12-21 (D-342 §93; the owner: "fix the milestone date question too") — one not reached by its date is no
      //   checkpoint to keep as it is: the pursuits demo's case 1 answered "Not yet: climbing the stairs at work without
      //   getting out of breath is still ahead of me." on its day, and the close recorded it "as not done yet — still
      //   ahead of you", asking nothing; it stayed "ahead" at 6 March for the rest of the year.
      + ' One they have not reached by its date ("not yet", "still ahead") is not one to keep as it is, its date gone: beside the day\'s '
      + 'record, ask whether to give it a new date or let it go; when they leave the date to you, propose one that fits how they are '
      + 'getting on, with work.update (`dates`: {"target_on": "YYYY-MM-DD"}), sent alone, for their yes.'] : []),
    // 2026-12-16 (D-342 §84 slice 4) — a date the notice asked whether it still stands: acted on as they answer, before the
    //   record; never asked again.
    ...(dateAsked ? [DATE_STANDS_STEP] : []),
    // 2026-12-17 (D-342 §36; the owner: "take on the still open check-in 8's case") — a cause said first, in a sentence of
    //   its own ("Still catching up at work. No piano today either."), went in as something else they did and the skip
    //   kept no reason: replayed, 5 of 8; made the same way from three other days, 6 of 24. With "…, and as the `reason`
    //   of what it kept them from": 8 of 8, and each made day 8 of 8, "Christmas shopping all day" beside the big shop
    //   included. "Lovely sunny day today." beside a skip becomes its reason 7 of 24 (2 of 24 before), which the owner
    //   keeps: "lets keep the 'Lovely sunny day' for the time being, as long as the pursuit progress is heathly, a small
    //   surprise may make user feel better" (the morning reads a reason about the day as the same step another day).
    //   Not kept: "something they did that kept them from what they skipped or said no to is also its `reason`" (shipped
    //   first, the same day): the sunny day 0 of 24, but the shopping went in as the big shop with no reason 11 of 24;
    //   "(what they did, not what the day was like)" after this one: the sunny day 6 of 23; "…or is said in a sentence of
    //   its own beside the skip" in the reason clause: 4 of 8, and the shopping 0 of 8.
    // 2026-12-17 (D-342 §36; the owner: "go ahead", after the eighth piano year) — the eighth year recorded check-in 34's
    //   "Four weeks to the wedding, and the nerves have got to me." as the no's reason and also as done, citing the
    //   wedding: a session that did not happen, so its two noes never counted. Replayed on that turn and two made like it,
    //   2 of 40; with "how they felt or how the day went is never a record of its own", 0 of 40, and no feeling filed as
    //   done in 200 draws (the rows whose why was kept as before; a sunny day the reason 1 of 8).
    `Then record ${one ? 'the day' : 'each day'} in one episode.record call ${one ? `with day ${quote.from}` : 'per day (ask which day if they do not say)'}: `
      + `each item done or skipped, in their words without "did" or "didn't" (the outcome says it), with its ref${listed === true ? ' above' : listed === 'result' ? ' from this result' : ''}; anything else they did, with no item, `
      + 'and as the `reason` of what it kept them from; how they felt or how the day went is never a record of its own; nothing for an item they said to leave out or did not mention'
      // 2026-12-11 (D-343 §10.50; the owner: "attend to the still open one") — asked about the items they left out and
      //   answered "That's everything for today.", a close recorded the ones it had asked about as done: live in 3 of the
      //   63 such answers in eight seasons (F's Tuesday, C's and H's Sunday); replayed on seven such turns, 7 of 51. Said
      //   here, after the ask: 0 of 24 on the three that did, and an answer naming the items still recorded as said (8 of
      //   8). First said as a step of its own ("leaves it out of the record"), it also held back a move they had asked for
      //   of one of those items (made 2 of 8; 5 of 8 without it, 4 of 8 with this).
      + (first ? '' : ' (an answer that says nothing of the items you asked about, like "That\'s everything for today", mentions none of them)')
      // 2026-11-30 (the season drive's day 2) — "no run today" said in passing, the record after the ask-once
      //   question left the run out. A pursuit the evening asked about is now one the record says something of.
      // 2026-12-13 (D-342 §78; the owner: "fix the wording") — and only one it asked about. A pursuit the close lists as
      //   not asked about (its evening ask off) went in `left_out` in 39 of 46 live records, and the reply told them so, 7
      //   times as theirs ("Piano was left out as you requested"); nothing is stored of it. Replayed on nine such closes, 8
      //   each: in `left_out` 48 of 72 as it was, 0 of 72 with these words; in the reply 41 and 0. "never go in `left_out`"
      //   alone dropped "no run today" from 4 of 24 day-2 records; "though … citing it" alone left it in `left_out` 7 of 72;
      //   together the run was kept 72 of 72, and one the evening asked about and they said nothing of still went in
      //   `left_out` (16 of 16).
      // 2026-12-23 (D-343 §10.56; the owner: "Fix, then rerun") — or said to leave out: "Leave Work that helps
      //   people out: we're away" went in as skipped on case 1's away day in both runs that had it, one reply
      //   then saying it was left out. Replayed (deepseek-flash): first records with it in `left_out` 8 of 16 as
      //   it was (the rest refused), 15 of 15; the holidays' skips (Easter, New Year) 16 of 16, none moved there.
      // 2026-12-27 (D-343 §10.67) — none of it while the day goes on: its notice asked about no pursuit, and "watered the
      //   plants" still left one out, 4 of 10.
      + (first === 'goes_on' ? '; what they said of one of their pursuits is recorded, citing it.'
        : `, but a pursuit among the items they said nothing of${recorded ? NOT_ONE_RECORDED : ''}, or said to leave out, goes in \`left_out\`, by its ref;`
          + ' their other pursuits were not asked about and never go in `left_out`, though what they said of one is still'
          + ' recorded, citing it.')
      // 2026-12-04 (the owner: "go ahead with the order of the fixes") — the year time-lapse's race, run on a Sunday and
      //   told the Saturday after, was kept on the Saturday, its words naming the Sunday (2 of 2).
      // 2026-12-23 (D-343 §10.55; the owner: "Fix the close") — or that happened: "The listening line rang during the
      //   week, and I had a chat with two of their volunteers on Thursday evening" went into no record of its day, and
      //   the mornings after readied the owner for that chat. Replayed (deepseek-flash): that chat kept 16 of 20 as it
      //   was, 13 of 13 so; "The interview for the degree was on Thursday" 1 of 8, 7 of 8; nothing on another day where
      //   the evening told of none (24 of 24). With ", citing the pursuit it was for" after it, the interview 2 of 8.
      + ' Something they say they did, or that happened, on another day ("I ran the race on Sunday", "I heard back from'
      + ' the club on Thursday") goes in that call too, with that day as its record\'s `day`.'
      // 2026-12-12 (D-342 §71; the owner: "go ahead") — told the race of a date that had come ("I ran it on Sunday")
      //   after "No run today.", the close kept the race on its Sunday and gave its own day nothing of the run: sent back
      //   (`checkEpisodeRecord`) 10 of 10 live, two thirds of the wait for its answer. Said here, for one day's close:
      //   through 9 of 10 replayed (1 of 10 as it was), the race on its day 10 of 10 (8 of 10); said in the `day`
      //   description instead, 0 of 10.
      + (one ? ` That record is not one of ${quote.from}: what they said of the item today still goes in, done or skipped `
        + `("no run today" is skipped)${first === 'goes_on' ? '' : ', or the item goes in `left_out`'}.` : '')
      // 2026-12-06 (D-342 §36; the owner: "so how should a refusal be part of it, recorded and shown as it? (along with
      //   reason if have) so if the reason is I dont have the time/mood today, model can suggest again, but I hated it,
      //   model will suggest something else?") — a no is its own outcome, and why is kept in their words.
      // 2026-12-21 (the owner: "fix the holiday pause too") — and so is a pursuit put aside until a day, which only a no
      //   with `until` holds off (case 1's holiday, kept as a skip: the walk came on the holiday). 2026-12-27 — all of it:
      //   beside the piano, "no gym until the 12th" was read as one, and held off a pursuit to run.
      + ' Something they turned down rather than meant to do and did not ("I don\'t want to", "I hated it") is `said_no`, not `skipped`,'
      + ' and so is one of their pursuits they put aside until a day, all of it or the very thing it is about ("no piano until we\'re back from'
      + ' Portugal on the 3rd"), with `until`; a no to something else ("no swimming until May", of a running pursuit) has no `until`, and the'
      + ' pursuit goes on;'
      // 2026-12-13 (D-342 §73; the owner: "should it be "did not do" for the skipped/let gone Spanish?", then "go ahead
      //   with the said-no wording change") — told "No Spanish — I'm going to let Spanish go for now, there's too much
      //   on.", the close recorded Spanish's day as a no in every season whose let-go went through (N, P, Q). Letting a
      //   pursuit go is its ending, not a no. Replayed on P's and Q's record calls: `skipped` 10 of 11 (as it was,
      //   `said_no` 10 of 11), the why kept 11 of 11 (2 of 13 lost without "with why they let it go"); a no meant as one
      //   ("I hated the last ones") stays a no, and the evening's first call still proposes the ending.
      + ' a pursuit they are letting go is ended, not said no to: what they did not do for it that day is `skipped`,'
      + ' with why they let it go as that record\'s `reason`;'
      // 2026-12-17 (D-342 §36; the owner: "do next steps", after §84's seventh piano year) — told a cause and their no
      //   in their own words ("Slept badly, nerves about the wedding again. No piano tonight either: I don't want to play
      //   it right now."), the close kept the no as why: replayed as sent, the cause 5 of 16; "the cause they give …, not
      //   their no itself", 8 of 8. Without "also when … something else they did that day", a cause said earlier and
      //   recorded as an item of its own ("Christmas shopping all day", as the big shop) went with no reason: 5 of 8;
      //   with it 6 of 8 (7 of 8 as sent), and seven rows whose why was kept hold 54 of 56 (52 as sent); a bare no keeps
      //   its words, never the day's other items. A cause said first, in a sentence of its own: the record step's "…, and as
      //   the `reason` of what it kept them from" (2026-12-17, above). No example: one can be copied
      //   into a reason the owner did not give (2026-12-06).
      // 2026-12-17 (D-342 §36; the owner: "go ahead") — "Packing all day, no piano. We fly to Portugal tomorrow for two
      //   weeks, so no piano until we are back…" kept "packing all day" for its no until then, not the trip: replayed, the
      //   trip 2 of 8 under the record step's "…, and as the `reason` of what it kept them from" (8 of 8 before it), 1 of 8
      //   on the eighth year's own turn. With ", and for a no until a date, why it lasts until then": 22 of 24 and 18 of
      //   24. Not kept: "…, and, if they gave no other why, as the `reason` …" in the record step: 5 of 8 and 3 of 8.
      + ' when they say why they skipped something or said no, keep the cause they give as its record\'s `reason`, in their words ("no time today"), not their no itself, also when the cause is something else they did that day, and for a no until a date, why it lasts until then.'
      + ' When they skip or say no to a pursuit\'s step and give no reason, you may ask once, in a few words, whether there is anything'
      + ' to know for next time; never ask twice, and record it as they said it.',
    CLOSES_STEP,
    // D-342 ruling 12 (the owner, 2026-11-30): "progress can be updated if provided by user and if the
    // tool allows". The chat's work.update keeps a pursuit's progress and Where I am (D-342 slice 2).
    // 2026-11-30 — a record of an item that served a pursuit counts in its days too (`pursuit`).
    'A record of an item that served one of their pursuits (a class for a language they are learning, a parkrun for a running pursuit) also gives that pursuit\'s ref as `pursuit`.',
    // 2026-11-30 — the reading, by name: day 5's update kept Where I am and left the number at 12 km.
    // 2026-11-30 (the owner: "fix the still open items") — in this turn: told it after "Then record the day", the model
    //   took it for part of the record, which waits for the answer, said "I will wait to update the running pursuit's
    //   progress until the episode is recorded", and never did. Once a record is proposed the close is over, and no
    //   later turn carries these steps.
    // 2026-12-01 (the owner: "yes", to updating progress only with a number they said) — the year time-lapse: "Ran 6 km.
    //   Did my Spanish lesson." became the half marathon at 18 km (its 12 km best plus the run) and Spanish at unit 7 (a
    //   lesson read as a unit finished). The approval card showed both; a quick yes would have kept them.
    'If they say a number that takes a pursuit past its progress (a new best, "13 km, my longest"; "finished unit 7"; a level reached), '
      + 'also update it with work.update in this turn, without waiting for the record: its `readings` ({"progress": {"value": …, "unit": …}}) '
      + 'set to the number they said, and its `attributes.where_i_am`. Only a number they said, never one you work out: a run is not '
      + 'added to a pursuit\'s distance, and a lesson is not a unit finished.'
      // 2026-12-02 (the owner: "go ahead with all those still open items") — a pursuit's target number (`attributes.target`).
      //   Here, beside the number they said: asked with what was left out, before the record, as a target date is, the
      //   end and the progress went first, one held write after the other, and the day was never recorded (live, 2 of 2;
      //   one ended it unasked). Here it was recorded 6 of 6, ended on their yes, and kept active on "not yet" 6 of 6.
      // 2026-12-04 — by name: told "a pursuit's target", the year's pilot asked it of the half marathon after a 21.1 km long
      //   run, three weeks before its race (its line named the date; its prefetched record had the number).
      // 2026-12-11 (D-342 §56 slice 2; the owner: "reaching the goal does not mean that the pursuit is stopped") — reaching
      //   it ends nothing: what next is asked, and it ends only when they are done with it. Was "also ask whether they have
      //   reached what they were working toward: if they say so, end it as reached" (replayed: "have you reached" 5 of 5;
      //   with these words what next 6 of 6, the number kept 6 of 6, ended 0 of 6).
      + (targets.length > 0 ? ` When the number they say reaches the target in the line of ${eitherOf(targets)}, reaching it does not end the `
        + 'pursuit: also ask, in a few words, what they want next with it: a new target, keeping on with it as it is, or ending it. '
        + 'End it only when they say they are done with it, as below.' : '')
      // 2026-12-20 (D-342 §92; the owner: "for something simple like 5km … the goal is reachable in a month rather than the set
      //   5 months … current may not really allow natural early completion?", then "go ahead with the early finish fix too")
      //   — a number reached before its target date. Its line named the date alone and nothing was asked (2026-12-04,
      //   for the race: a 21.1 km long run three weeks before it was asked "Have you reached what you were working
      //   toward?"): "Run 5 km without stopping" by a birthday six weeks off, reached, was asked nothing (0 of 133
      //   requests). The day itself as the goal stays the race's, said first and with a race's distances: told the goal
      //   itself was "a distance run without stopping" and the event after it, flash took the half marathon's 21.1 km
      //   long run three weeks before its race for one ("since that's the whole distance before your 11 January date,
      //   what would you like next with it", 2 of 2); told the event first, it asked which it was once in 5 ("Is that
      //   the race itself, or is 21.1 km what you set out to reach?"), so it is told not to. Told instead to take one
      //   it cannot tell for an event ("is, or may be, for an event"), it asked nothing of the race 5 of 5, but two of
      //   three evenings of the run ended in no answer that could be read (5 of their 30 outputs not JSON). As written,
      //   the race was asked nothing 5 of 5 and the run and the course what next 6 of 6, every answer read.
      + (early.length > 0 ? ` When the number they say reaches the target in the line of ${eitherOf(early)} before its target date: `
        + 'if the pursuit is for an event on that date, such as a race (a marathon, a half marathon, a 10 km), an exam or a show, it is '
        + 'reached on that day, and a number before then is practice for it: ask nothing of it, as the evening of its date asks how it '
        + 'went. Otherwise, when that number is what it works toward (5 km without stopping, the last unit of a course, a sum saved), it '
        + 'is reached early, which does not end the pursuit: also ask, in a few words, what they want next with it: a new target, keeping '
        + 'on with it as it is, or ending it. End it only when they say they are done with it. Do not ask them whether a pursuit is for '
        + 'an event: tell it from its name and its line.' : '')
      // 2026-12-23 (D-343 §10.57; the owner: "Build it, then rerun") — where they now stand, with no number. Case 1's
      //   year 2, part 3: "I'm on the autumn training, from Tuesday the 3rd of October" went in as the day's chat,
      //   and Work that helps people's Where I am kept the year before's "No idea where to start": the mornings after
      //   asked when the chat would be and suggested looking up a course already won. Replayed (deepseek-flash):
      //   mornings with it stale 21 of 61, updated 6 of 55, only its milestone's 14 of 32. The close, 8 draws a turn:
      //   news evenings 34 of 40 on the pursuit, quiet ones 0 of 40, never the milestone. Told only "where they now
      //   stand", 8 of 8 went on the milestone; "keeping what it says" kept stale words; without "the dates it means"
      //   the evening was copied.
      + ' If they say where they now stand with a pursuit or one of its milestones (a place won on a course, an '
      + 'application in, a training or a role they are on or start) and the pursuit\'s where I am does not say '
      + 'it, also update the pursuit with work.update in this turn, without waiting for the record: its '
      + '`attributes.where_i_am` alone, set to where they stand now, from their words and with the dates it '
      + 'means (Accepted onto the night course, from 6 March 2028), not the story of their day; a milestone\'s '
      + 'news goes in the where I am of the pursuit it is a milestone of. A step they did, a day\'s practice or '
      + 'a lesson is not where they stand.'
      // 2026-12-23 (D-343 §10.58; the owner: "Fix the milestone date, rerun") — a milestone their news leaves out of
      //   reach by its date. Case 1's year 2, part 3, run 5: with Where I am "… on the autumn training from Tuesday 3
      //   October 2028", the milestone "A volunteer listening role at a helpline" kept 1 September until that day had
      //   come, and the three mornings before it said "confirm your autumn training form is on file … before the 1
      //   September deadline". Replayed (deepseek-flash), 19 and 26 August with Where I am updated: form and deadline
      //   lines 17 of 24; with the date moved too, 0 of 19. The close: asked on the news evening 14 of 16, naming the
      //   milestone and a date; on a quiet evening and where the date still fits 0 of 16; never moved unasked. Told
      //   only to ask whether to give it a new date, it asked 6 of 8, mostly "Would you like to give it a new date?",
      //   a yes to which names no date. "By its date": "its target date" put "target date" in every close, which says
      //   it only of a date that has come.
      + ' If where they now stand means a milestone of that pursuit can no longer be reached by its date (a role '
      + 'that only comes after a training starting later), also ask, beside the day\'s record and even before '
      + 'that date comes, whether to move it to a date you propose that fits, naming the milestone and the date; '
      + 'on their yes, move it with work.update (`dates`: {"target_on": "YYYY-MM-DD"}), sent alone.',
    `Anything else they ask for (a new pursuit, moving an item) is not part of the record: do it in this turn, as in any reply. ${NEXT_TARGET_STEP}`,
    // 2026-11-30 (the season drive) — "I'm going to let Spanish go" was taken as a day off. Then pointed to Yours, a
    //   pursuit's status being the owner's own control; the owner, the same day: "allow the pursuit to be ended on
    //   owner's request in chat too" (`ended_as`, D-343 ruling 16's one exception, `endsPursuit`).
    // 2026-12-11 (D-342 §56 slice 2) — or are done with one they reached: was "or have reached it".
    'When they say they are letting a pursuit go, or are done with one they reached, end it with work.update and `ended_as` (`let_go` or `reached`), '
      + 'sent alone: they approve it before it ends.'
      + (milestoneAhead ? MILESTONE_AHEAD_STEP : ''),
    endsDay ? `Say what you recorded. ${NOT_DONE_STEP}` : 'Say what you recorded.',
  ];
};

/** D-343 (the owner, 2026-11-14: "there should be a way for model to trigger the day closing") — how
 *  to close a day the user brings up without replying to its notice, as `situation.query` with
 *  `close: true` returns it beside the day's items. */
export const closingToolSteps = (day: string, recorded = false, apart?: ClosingApart): string =>
  `To close ${day} with the user: ${numbered(closingSteps({ title: '', from: day, to: day }, 'result', true, recorded, false, [], false, false, false, false, [], false, '', apart))}`;

/** D-343 (2026-11-14) — the days whose closing a conversation is in the middle of: its notice was
 *  quoted, and no record was proposed yet (the owner was asked what they left out). Kept in memory
 *  for a day; after a restart the next answer gets no note, and the model has the conversation. */
export const CLOSING_OPEN_MS = 24 * 3_600_000;
export interface OpenClosing {
  readonly quote: ClosingQuote; readonly items?: readonly ClosingItem[]; readonly follow_ups?: number;
  /** Its record is proposed: it stays open only while that record waits for the owner. */
  readonly proposed?: true;
  /** D-343 (2026-11-15) — a reply to today's morning notice ("Your day", the Agenda), most often a
   *  plan for the day: it stays a closing only once a record is proposed. */
  readonly tentative?: true;
  /** 2026-12-27 (D-343 §10.67) — its day went on when it was replied to (`goesOnStep`). */
  readonly goes_on?: true;
  /** 2026-12-27 (D-343 §10.68) — begun by a message that quotes nothing (`closingTypedNote`), which may be about something else:
   *  each such message is looked at anew, until a turn records the day or one of its items as done. Then it is a close like any
   *  other. `said`: what they typed since the question ({@link typedSince}). `asked`: the turn before changed nothing. */
  readonly typed?: { readonly said: readonly string[]; readonly asked?: true };
  /** 2026-12-02 — the owner's messages since its record was kept that carried `closingRecordedNote`. */
  readonly after_record?: number;
  /** 2026-12-04 — a pursuit's update one of its turns sent back as not asked yet, until a call makes it (`noteCalls`). */
  readonly sent_back?: readonly ClosingSentBack[];
  /** 2026-12-05 (the owner: "build together") — where the conversation's waiting statements stood just before its first
   *  turn's own statement joined (`statementMark`, taken by that turn and kept here after it): the ones after it are its
   *  reply and the answers to its questions, which its record holds once made (`ClosingStatements`). */
  readonly statements_from?: StatementMark;
  /** 2026-12-27 (D-343 §10.67) — the chat's messages in it (`answered`): a reply that quotes one of them belongs to it. */
  readonly answers?: readonly string[];
}
/** 2026-12-05 — a close's statements, for the turn that may make its record: those after `from` on the conversation's
 *  waiting list, about the days `quote` names. No `from` yet: the turn marks the list itself, before its statement joins.
 *  `recorded`: its record is made already, and the turn is one the owner sent the close after it (the answer to whether
 *  they reached a pursuit, the message that ends the close): it takes them as it begins, its own among them. */
export interface ClosingStatements { readonly from?: StatementMark; readonly quote: ClosingQuote; readonly recorded?: true;
  /** 2026-12-11 (D-343 §10.47) — a close that ends its days: when they end ({@link closingSaidUntil}). Its record, made,
   *  also takes off the waiting list what was said before then. */
  readonly said_until?: number;
  /** 2026-12-27 (D-343 §10.68) — the message may be about something else ({@link OpenClosing.typed}). */
  readonly typed?: true }
/** 2026-12-11 (D-343 §10.47; the owner: "go ahead with the proposed approaches") — when a close's days end on the owner's
 *  clock, for a close that ends them: the evening's ("Close the day · …"), or one of days already over. Its record, made,
 *  ends the requests said on them, served or not. None for a reply to the morning's notice of today or later: a record
 *  may come there before the day is done, while a request said earlier that day is still open. */
export const closingSaidUntil = (quote: ClosingQuote, zone: string, today: string): number | undefined => {
  if (!isEveningNotice(quote) && quote.to >= today) return undefined;
  const next = addDays(quote.to, 1);
  return next === null ? undefined : zonedWallClockToEpochMs(next, zone) ?? undefined;
};
/** 2026-12-21 (D-343 §10.52; case 1's part 2, check-in 33: the centre's interview, five days off, was among the
 *  evening's items, so the close asked whether it was done and recorded it done) — whether an item of the quoted days'
 *  read is theirs to account for: one on them, or one before them (overdue). The read also holds what a reminder brought
 *  in ahead of its day (an occasion reminds a week before it by default), which the notice itself leaves off. A notice
 *  that lists its reminders (`reminders`) keeps them: they are answered apart. An item with no time stays. */
export const closingItemDue = (
  item: { readonly when?: { readonly value: { readonly from: number } | null }; readonly when_day?: string },
  quote: ClosingQuote, zone: string): boolean => {
  if (quote.reminders === true) return true;
  if (item.when_day !== undefined) return item.when_day <= quote.to;
  const from = item.when?.value?.from;
  if (from === undefined) return true;
  const next = addDays(quote.to, 1);
  const end = next === null ? null : zonedWallClockToEpochMs(next, zone);
  return end === null || from < end;
};
/** 2026-12-27 (D-343 §10.67) — whether an item of the evening's read was over, or due, before the day it closes. The notice
 *  lists its own day alone, while the read reaches back for whatever is overdue: asked about too, an overdue passport came up
 *  after every evening's answer until it was done (47 of 48 replies), under a notice that said "Nothing was on your agenda.",
 *  and "did everything" recorded it as done (8 of 8). One that runs into the day stays, as the notice shows it. */
export const closingItemBefore = (
  item: { readonly when?: { readonly value: { readonly from: number; readonly to?: number } | null }; readonly when_day?: string },
  quote: ClosingQuote, zone: string): boolean => {
  const when = item.when?.value ?? undefined; const length = (when?.to ?? 0) - (when?.from ?? 0);
  // A day of its own, and how many whole ones it lasts (give or take a clock change), on no clock. A trip's check, labelled
  //   with its entry day, has the trip's hours.
  const days = Math.max(1, Math.round(length / 86_400_000));
  if (item.when_day !== undefined && (days === 1 || Math.abs(length - days * 86_400_000) <= 90 * 60_000)) {
    return (addDays(item.when_day, days - 1) ?? item.when_day) < quote.from;
  }
  const start = when === undefined ? null : zonedWallClockToEpochMs(quote.from, zone);
  return start !== null && when !== undefined && (when.to !== undefined && when.to > when.from ? when.to <= start : when.from < start);
};
/** A turn's close statements, from what `begin` returned: its close's own, or the close the turn after its record's yes
 *  carries on. Given the turn's zone and day, with when its days end (`said_until`, {@link closingSaidUntil}). */
export const closingStatementsOf = (begun: { readonly closing?: OpenClosing; readonly statements?: ClosingStatements },
  clock?: { readonly zone: string; readonly today: string }): ClosingStatements | undefined => {
  const statements = begun.closing !== undefined
    ? { ...(begun.closing.statements_from !== undefined ? { from: begun.closing.statements_from } : {}), quote: begun.closing.quote,
      ...(begun.closing.typed !== undefined ? { typed: true as const } : {}) }
    : begun.statements;
  if (statements === undefined || clock === undefined) return statements;
  const until = closingSaidUntil(statements.quote, clock.zone, clock.today);
  return until === undefined ? statements : { ...statements, said_until: until };
};
/** 2026-12-05 — a close with the mark its first turn took of the waiting statements (the turn's `closing_statements_from`),
 *  unless it holds one already. */
export const withStatementsMark = (closing: OpenClosing | undefined, mark: StatementMark | undefined): OpenClosing | undefined =>
  closing === undefined || mark === undefined || closing.statements_from !== undefined ? closing : { ...closing, statements_from: mark };
/** 2026-12-02 (D-342 §27 item 4, the year time-lapse) — where a close's request records start: its first day, from midnight
 *  in the owner's zone (`requestEvidenceSince`), so an earlier close's completed record does not ride into every later
 *  evening. For a close's turns, and the turn after its record's yes (`records_from`), which carries no note but was the
 *  one that carried them all (6.4k characters at the year run's fourth check-in, every other close turn none). None for a
 *  reply to the morning's notice that closed nothing yet (`tentative`), most often a plan for the day, whose records stay
 *  as any turn's, nor for a message that may be about something else (`typed`). */
export const closingRecordsSince = (begun: { readonly closing?: OpenClosing; readonly records_from?: ClosingQuote }, zone: string): number | undefined => {
  const quote = begun.closing !== undefined ? (begun.closing.tentative === true || begun.closing.typed !== undefined ? undefined : begun.closing.quote) : begun.records_from;
  return quote === undefined ? undefined : zonedWallClockToEpochMs(quote.from, zone) ?? undefined;
};
/** 2026-12-27 (D-343 §10.68) — what they typed since the evening's question, with one more message: the last few, each as far as
 *  an answer goes (the conversation holds them whole). */
const TYPED_KEPT = 4; const TYPED_CHARS = 300;
const typedSince = (said: readonly string[], message: string): readonly string[] => {
  // In a reply (to the chat's own question), what they wrote, without what it quotes.
  const own = leadingObject(message)?.message;
  const words = (typeof own === 'string' ? own : message).replace(/\s+/gu, ' ').trim();
  return (words === '' ? said : [...said, words.length > TYPED_CHARS ? `${words.slice(0, TYPED_CHARS)}…` : words]).slice(-TYPED_KEPT);
};
/** 2026-12-27 (D-343 §10.68) — how far back in a conversation its evening's question is looked for, and how far into the night a
 *  typed message still answers it: past five in the morning it is the new day's. */
export const EVENING_LOOKBACK = 60;
export const EVENING_ENDS_MS = 5 * 3_600_000;
/** 2026-12-27 (D-343 §10.68) — the evening's question that still stands unanswered in a conversation, from the notices among its
 *  last messages (oldest first, each as a reply quotes it): the last "Close the day · …", when it is about `evening` (the day it
 *  was {@link EVENING_ENDS_MS} ago) and nothing was recorded for that day since it went out. */
export const standingEveningOf = (notices: ReadonlyArray<{ readonly text: string; readonly ts: number }>, evening: string,
  recordedSince: (day: string, since: number) => boolean): StandingEvening | undefined => {
  const at = notices.map(({ text }) => isEveningNotice({ title: text })).lastIndexOf(true);
  if (at < 0) return undefined;
  const { text, ts } = notices[at]!;
  const quote = quotedClosingDay(JSON.stringify({ reply_to: { role: 'notice', text } }), evening);
  if (quote === undefined || quote.to !== evening || recordedSince(quote.to, ts)) return undefined;
  return { quote, ...(at < notices.length - 1 ? { another_since: true as const } : {}) };
};
/** 2026-12-27 (D-343 §10.68) — whether a call of a typed message's turn says that the message told of the day: its record, sent
 *  back as not asked yet, or one of its items changed as something done (a pursuit's number, a task ticked off), held or made. */
const tellsOfTheDay = (call: { readonly tool_name: string; readonly args: unknown; readonly status?: string; readonly reason?: string },
  items: readonly ClosingItem[] | undefined): boolean => {
  if (recordsADay(call)) return true;
  if (call.tool_name !== 'work.update' || call.args === null || typeof call.args !== 'object') return false;
  if (call.status === 'error' && call.reason !== 'awaiting_approval' && call.reason !== 'not_asked_yet') return false;
  const { id, done } = call.args as { id?: unknown; done?: unknown };
  return items?.some((item) => item.ref.id === ownId(id) && (item.ref.collection === 'asset' || done === true)) === true;
};
/** The turns after the ask a note rides on: their answer, and one more if they asked something back. */
export const CLOSING_FOLLOW_UPS = 2;
export const createOpenClosings = (now: () => number = Date.now,
  /** Whether a record of the closing's day still waits for the owner in that conversation. */
  recordWaits?: (session_id: string, quote: ClosingQuote) => Promise<boolean>,
  /** 2026-12-02 — whether the closing's day is recorded (from any conversation): what `closingRecordedNote` says. */
  dayRecorded?: (quote: ClosingQuote) => boolean) => {
  const open = new Map<string, OpenClosing & { at: number }>();
  /** 2026-12-27 (D-343 §10.68) — the day whose record the owner answered last in a conversation: refused, it is not looked for
   *  again in what they type. The morning's, whose day went on, is none of these: its evening still asks. */
  const settled = new Map<string, string>();
  /** The note a turn after a close's record's yes reads, once its day is recorded: a close with a pursuit's target, or one
   *  with a pursuit's update it sent back and has not made (2026-12-04). None otherwise, as before. */
  const recordedNoteFor = (closing: OpenClosing, owner: boolean): string => {
    const target = anyTarget(closing.items); const sentBack = closing.sent_back ?? [];
    if (!target && sentBack.length === 0) return '';
    let recorded = false;
    try { recorded = dayRecorded?.(closing.quote) === true; } catch { recorded = false; }
    return recorded ? closingRecordedNote(closing.quote, owner, { target, sentBack }) : '';
  };
  /** 2026-12-05 (the owner: "go ahead", the year on `ff288013de`) — what the owner sends a close after its record is made
   *  is the close's too: the answer to whether they reached a pursuit, and the message that ends the close. It leaves the
   *  waiting list with the close's other statements (`recorded`), as the turn holding the record took those. Left on it,
   *  week 30's "Yes, that was the whole course. I have done what I set out to do." (Spanish, its last unit) rode into every
   *  later evening, and from week 33 the model took it for the piano, the one pursuit left: ended as reached 10 times on 7
   *  evenings, each declined. A record refused holds nothing: its statements stay, as before. */
  const recordedStatements = (closing: OpenClosing): { statements?: ClosingStatements } => {
    if (closing.statements_from === undefined) return {};
    let recorded = false;
    try { recorded = dayRecorded?.(closing.quote) === true; } catch { recorded = false; }
    return recorded ? { statements: { from: closing.statements_from, quote: closing.quote, recorded: true } } : {};
  };
  type Begun = { line: string; closing?: OpenClosing; records_from?: ClosingQuote; statements?: ClosingStatements };
  /** 2026-12-27 (D-343 §10.68) — what a message that quotes nothing begins with while the evening's question stands unanswered. */
  const typedBegun = async (session_id: string, message: string, before: OpenClosing | undefined,
    itemsOf: ((quote: ClosingQuote) => Promise<readonly ClosingItem[] | undefined>) | undefined,
    standingEvening: (() => Promise<StandingEvening | undefined>) | undefined): Promise<Begun | undefined> => {
    const evening = await standingEvening?.().catch(() => undefined);
    if (evening === undefined || settled.get(session_id) === evening.quote.to) return undefined;
    const items = capItems(itemsOf ? await itemsOf(evening.quote).catch(() => undefined) : undefined);
    const listed = { quote: evening.quote, ...(items !== undefined ? { items } : {}) };
    // Its record waits for them already (after a restart): this may change it.
    if (await (recordWaits?.(session_id, evening.quote) ?? Promise.resolve(false)).catch(() => false)) {
      return { line: closingFollowUpNote(evening.quote, items, true, true), closing: { ...listed, proposed: true } };
    }
    const same = before?.typed !== undefined && before.quote.title === evening.quote.title ? before : undefined;
    const said = same?.typed?.said ?? [];
    return { line: closingTypedNote(evening, items, { said, asked: same?.typed?.asked === true }), closing: { ...listed, typed: { said: typedSince(said, message) },
      ...(same?.statements_from !== undefined ? { statements_from: same.statements_from } : {}), ...(same?.answers !== undefined ? { answers: same.answers } : {}) } };
  };
  return {
    /** The note for a turn's message: a reply to a notice, or the turn after one that asked. `continuation`: a turn
     *  that carries on after the owner answered a write the conversation held (`held_results`); `answersRecord`: that
     *  write is a record itself, which says of itself whether it was made. `goesOnToday`: {@link todayGoesOn}, for a reply to
     *  a notice about today. */
    async begin(session_id: string, userMessage: string, today: string,
      itemsOf?: (quote: ClosingQuote, kept?: readonly ClosingItem[]) => Promise<readonly ClosingItem[] | undefined>, continuation = false,
      answersRecord = true, goesOnToday = false,
      /** 2026-12-27 (D-343 §10.68) — the evening's question that stands unanswered here ({@link standingEveningOf}); given for a
       *  message the owner typed. */
      standingEvening?: () => Promise<StandingEvening | undefined>)
      : Promise<Begun> {
      for (const [key, value] of open) if (now() - value.at > CLOSING_OPEN_MS) open.delete(key);
      // 2026-12-13 (D-342 §77) — the items a close's first turn listed, as they stand now (`keptClosingItems`), for a note
      //   that lists them again; as they were, when the read fails.
      const standing = async <C extends OpenClosing>(closing: C): Promise<C> => {
        if (itemsOf === undefined || closing.items === undefined) return closing;
        const items = capItems(await itemsOf(closing.quote, closing.items).catch(() => undefined));
        return items === undefined ? closing : { ...closing, items };
      };
      // D-343 (2026-12-02, the year time-lapse) — the same close, carried on: its steps as the turn it continues had
      //   them, and not one of its follow-ups, since nothing was asked. A held write ends its turn, so a progress
      //   update made first, alone, ended the evening's turn before the record, and the turn after the owner's yes ran
      //   with no note ("Day recorded.", nothing recorded, 2 of 52 evenings). A record proposed (waiting, or settled)
      //   needs nothing more from it.
      if (continuation) {
        const held = open.get(session_id);
        // 2026-12-05 — a reply to the morning's notice kept for its answer is no close a write carries on.
        if (held === undefined || held.tentative === true) return { line: '' };
        // 2026-12-27 (D-343 §10.68) — "did my walk. also add milk": the milk was held first, and the walk is not recorded yet.
        if (held.typed !== undefined) {
          const carried = await standing(held);
          return { line: closingTypedNote({ quote: carried.quote }, carried.items, { said: held.typed.said, continued: true }), closing: carried };
        }
        // 2026-12-02 (D-342 §27 item 4) — the turn after the record's yes: no note, and the close's own records. With a
        //   pursuit's target, the note that the day is recorded (`closingRecordedNote`).
        if (held.proposed === true) {
          // 2026-12-24 (D-347 §18) — and that its day is recorded, for the turn after another of the evening's yeses (a task
          //   moved, once the record was made): it belongs to a recorded evening as much, and holds no record to say so.
          const after = answersRecord || await (recordWaits?.(session_id, held.quote) ?? Promise.resolve(false)).catch(() => false)
            ? {} : recordedStatements(held);
          const note = recordedNoteFor(held, false);
          return { line: held.goes_on === true && held.quote.to >= today ? closingGoesOnNote(held.quote, note) : note, records_from: held.quote,
            ...(held.statements_from !== undefined ? { statements: { from: held.statements_from, quote: held.quote } } : {}), ...after };
        }
        // Not the morning's (above): a close that ends its days, whose steps ask for what was left undone (§10.48).
        const carried = await standing(held);
        // After approval the pursuit already has the new choice, so read what the notice asked before refreshing it.
        const offered = held.items?.some(item => item.rhythm_asked !== undefined);
        return { line: closingContinuedNote(carried.quote, carried.items, (carried.follow_ups ?? 0) === 0, carried.sent_back, true, offered), closing: carried };
      }
      const quote = quotedClosingDay(userMessage, today);
      if (quote !== undefined) {
        const items = capItems(itemsOf ? await itemsOf(quote).catch(() => undefined) : undefined);
        const tentative = !isEveningNotice(quote) && quote.to >= today;
        const goesOn = tentative && (quote.to > today || goesOnToday);
        return { line: closingDayNote(quote, items, !tentative, goesOn), closing: { quote, ...(items !== undefined ? { items } : {}), ...(tentative ? { tentative: true as const } : {}),
          ...(goesOn ? { goes_on: true as const } : {}) } };
      }
      const asked = open.get(session_id);
      // A reply that quotes something else is about that, not the day: the closing ends there. 2026-12-27 (§10.67) — one of the
      //   chat's own messages in it is no such thing: "And Write my book?", answered "nope" with Telegram's own "reply", went
      //   without the note, and the walk told of just before was left out of the record in half the tries (20 of 40).
      const quoted = leadingObject(userMessage)?.reply_to as { readonly message_id?: unknown } | undefined;
      const elsewhere = quoted !== undefined && asked?.answers?.some((id) => id === quoted.message_id) !== true;
      // 2026-12-27 (D-343 §10.68) — the evening's question, once typed to, stands beside it. Nor does a turn Recued sends in answer or
      //   end that one, or somebody else's message: what the owner typed since the question stays for their next message.
      if (asked?.typed !== undefined && (elsewhere || standingEvening === undefined)) return { line: '' };
      if (elsewhere) { open.delete(session_id); return { line: '' }; }
      // No close is being answered, unless it is the evening's question, typed.
      if (asked === undefined || asked.typed !== undefined || asked.tentative === true) {
        const typed = await typedBegun(session_id, userMessage, asked, itemsOf, standingEvening);
        if (typed !== undefined) return typed;
        if (asked?.tentative !== true) { open.delete(session_id); return { line: '' }; }
      }
      // 2026-12-05 — the answer to a reply to the morning's notice that asked about the day: its items' refs, and no steps.
      if (asked.tentative === true) {
        const answered = await standing(asked);
        return { line: closingTentativeNote(answered.quote, answered.items), closing: { ...answered, follow_ups: (answered.follow_ups ?? 0) + 1 } };
      }
      // Proposed, then approved or refused: the day is settled, and the conversation moves on.
      if (asked.proposed === true && !(await (recordWaits?.(session_id, asked.quote) ?? Promise.resolve(false)).catch(() => false))) {
        // 2026-12-02 — but a close with a pursuit's target, its day recorded, tells its next messages so: the owner's answer
        //   to whether they reached it, and what it brings. As many as a close's follow-ups.
        const line = (asked.after_record ?? 0) < CLOSING_FOLLOW_UPS && anyTarget(asked.items) ? recordedNoteFor(asked, true) : '';
        if (line !== '') {
          open.set(session_id, { ...asked, after_record: (asked.after_record ?? 0) + 1, at: now() });
          return { line, records_from: asked.quote, ...recordedStatements(asked) };
        }
        // Played: "done! 25 min" to the morning's message, and "nope, forgot both", typed that evening, went without the note.
        if (asked.goes_on !== true) settled.set(session_id, asked.quote.to);
        open.delete(session_id);
        // 2026-12-27 (D-343 §10.68) — another day's question may stand: yesterday closed by a quote, "and 20 min today" typed.
        return await typedBegun(session_id, userMessage, undefined, itemsOf, standingEvening) ?? { line: '', ...recordedStatements(asked) };
      }
      // Not the morning's (above): a close that ends its days (§10.48).
      const answered = await standing(asked);
      return { line: closingFollowUpNote(answered.quote, answered.items, answered.proposed === true, true),
        closing: { ...answered, follow_ups: (answered.follow_ups ?? 0) + 1 } };
    },
    /** After the turn: a record proposed closes it; otherwise the next turn carries it on. */
    end(session_id: string, closing: OpenClosing | undefined, toolNames: readonly string[]): void {
      if (closing === undefined) return;
      const proposed = closing.proposed === true || toolNames.includes('episode.record');
      // D-343 (the owner's app day, 2026-11-15) — "I'll do the Spanish lesson at lunch, move the plumber
      // call to 5 pm" quoted the morning's "Your day": the turns after it were told to ask about each
      // item left out, and the chat asked at 9:00 whether the plumber call had happened.
      // 2026-12-05 (the owner: "do the still open items") — unless it asked about the day and changed nothing: then its
      //   answer, the one turn after it, has the items' refs (`closingTentativeNote`).
      if (closing.tentative === true && !proposed) {
        if (changedSomething(toolNames) || (closing.follow_ups ?? 0) >= 1) { open.delete(session_id); return; }
        open.set(session_id, { ...closing, at: now() });
        return;
      }
      // 2026-12-27 (D-343 §10.68) — a message that quoted nothing and recorded nothing: the next one is looked at anew.
      if (closing.typed !== undefined && !proposed) {
        open.set(session_id, { ...closing, typed: { said: closing.typed.said, ...(changedSomething(toolNames) ? {} : { asked: true as const }) }, at: now() });
        return;
      }
      // Its record proposed, it stays open while that waits (a change replaces it); the follow-ups
      // count from the record, so talking it over is not cut short.
      if (!proposed && (closing.follow_ups ?? 0) >= CLOSING_FOLLOW_UPS) { open.delete(session_id); return; }
      // 2026-12-04 — what it sent back stays until a call makes it (`noteCalls`, after this).
      const sentBack = open.get(session_id)?.sent_back;
      open.set(session_id, { quote: closing.quote, ...(closing.items !== undefined ? { items: closing.items } : {}),
        ...(proposed && toolNames.includes('episode.record') ? {} : closing.follow_ups !== undefined ? { follow_ups: closing.follow_ups } : {}),
        ...(proposed ? { proposed: true as const } : {}), ...(sentBack !== undefined ? { sent_back: sentBack } : {}),
        ...(closing.statements_from !== undefined ? { statements_from: closing.statements_from } : {}),
        ...(closing.answers !== undefined ? { answers: closing.answers } : {}), ...(closing.goes_on ? { goes_on: true as const } : {}), at: now() });
    },
    /** 2026-12-27 (D-343 §10.67) — after `end`, for a turn that carried a close's note (`line`): the message the chat answers
     *  with, which the owner may reply to. */
    answered(session_id: string, line: string, message_id: string): void {
      const entry = open.get(session_id);
      if (entry !== undefined && line !== '') open.set(session_id, { ...entry, answers: [...(entry.answers ?? []), message_id] });
    },
    /** 2026-12-04 — after any turn of the conversation, the close still open: a pursuit's update the turn sent back as not
     *  asked yet is kept for the close's next notes, and one a call made (or proposed) is let go. 2026-12-05 — and its
     *  ending, named on its condition. */
    noteCalls(session_id: string, calls: ReadonlyArray<{ readonly tool_name: string; readonly args: unknown; readonly status?: string;
      readonly reason?: string }>): void {
      const entry = open.get(session_id);
      if (entry === undefined) return;
      let sentBack = [...(entry.sent_back ?? [])];
      for (const call of calls) {
        const args = pursuitChange(call);
        if (args === undefined) continue;
        if (call.status === 'error' && call.reason === 'not_asked_yet') {
          if (!sentBack.some((sent) => makes(args, sent) && makes(sent.args, { tool_name: call.tool_name, args }))) {
            sentBack.push({ tool_name: call.tool_name, args });
          }
        } else sentBack = sentBack.filter((sent) => !makes(args, sent));
      }
      // 2026-12-27 (D-343 §10.68) — what they typed told of the day: from here it is a close like any other.
      const { sent_back: _was, typed, ...rest } = entry;
      open.set(session_id, { ...rest, ...(typed !== undefined && !calls.some((call) => tellsOfTheDay(call, entry.items)) ? { typed } : {}),
        ...(sentBack.length > 0 ? { sent_back: sentBack } : {}) });
    },
  };
};

/** The note for a turn's message, or nothing when it quotes no Agenda or evening notice. The day's
 *  items come from `itemsOf`; a read that fails leaves the model to read the day. */
export const closingDayLine = async (userMessage: string, today: string,
  itemsOf?: (quote: ClosingQuote) => Promise<readonly ClosingItem[] | undefined>): Promise<string> => {
  const quote = quotedClosingDay(userMessage, today);
  if (quote === undefined) return '';
  const items = itemsOf ? await itemsOf(quote).catch(() => undefined) : undefined;
  return closingDayNote(quote, capItems(items), isEveningNotice(quote) || quote.to < today);
};
