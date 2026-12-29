/** 2026-11-30 — which pursuit, if any, this morning's suggestions offer a step on.
 *
 *  The owner, shown that the suggestions offered a Spanish step on 14 of 14 mornings of a season and a piano step on 5 of
 *  5 of a later run: *"I think for pursuits there should be a colddown of how long since last ask, minimum weekly makes
 *  sense for most pursuits"*, then *"so it is a combination of last perform and last ask"*, and *"yea build how often, it
 *  is a better way for user to see what to expect from model"*. Told "a step on one of my pursuits" wherever the day had
 *  room, every morning filled its free time with them, and the run opens fresh each morning (D-340 §8), so it cannot know
 *  what it asked yesterday. The host decides instead, and the model offers a step only on the pursuit it marks
 *  (`suggest_step`):
 *  - a pursuit is due once its How often (`PURSUIT_HOW_OFTEN_DAYS`: a day, a week or a month, weekly when unset) has
 *    passed since the later of the last time the owner did it (a recorded session, or a progress entered) and the last
 *    time it was offered, counted in days on the owner's clock: one kept up with is never asked about, and one let slide
 *    is asked once in its How often ({@link stepDueOn}); 2026-12-05, and then on the next of its Days of week
 *    (`settings.days`, every day when unset; {@link stepComesOn}, which the pursuit's page reads too);
 *  - one pursuit a run, the one left longest first (2026-12-05: up to {@link STEPS_A_MORNING});
 *  - an offer holds for the run that took it ({@link STEP_OFFER_HOLD_MS}), so each read of that run marks the same one.
 *  Offered, it counted as asked whether or not the morning had room for it, until 2026-12-01: a Weekly pursuit left out
 *  of a full morning then waited a week, and a Monthly one a month, its page saying "Next step from …" as though the step
 *  had come. Now the suggestions that went out settle it ({@link PursuitStepOffers.settle}): a step they carry stands as
 *  asked; one they left out is asked again the next morning it is due. Until 2026-12-12 it counted as asked the second
 *  time it was left out, so that a step the check could not see came at most twice running. Now (D-342 §57) which of the
 *  marked ones fits the day, or none, is the model's, so a step left out is its "not today" and never an offer, and the
 *  check reads a step only from a line that gives it at its time ({@link stepLineIn}). An offer nothing settles stands,
 *  as every offer did before. */
import type Database from 'better-sqlite3';
import { assetDateAt, calendarDayMs, MILESTONE_URGENT_DAYS, nextPursuitDay, PURSUIT_DAYS, type PursuitDay } from '@recued/contracts';
import { telling } from './record-links.js';

const DAY = 86_400_000;
/** An offer stays on its pursuit this long, so every read of the run that took it marks the same one. */
export const STEP_OFFER_HOLD_MS = 60 * 60_000;
/** 2026-12-05 (the owner: "go ahead add and after item 5", of many pursuits due on one day) — the most pursuits a morning
 *  offers a step on: the ones left longest first, the morning giving the second only where the day has room for it in a
 *  free part of its own (`agendaSuggestionsPrompt`). With one a morning, pursuits due together took turns: two kept to
 *  Saturdays came every other Saturday, and five Daily ones that slipped about every fifth day. */
export const STEPS_A_MORNING = 2;
/** 2026-12-06 (D-342 §38; the owner: "if [law, guitar] -> history of [law, guitar] -> law is too much lately, guitar win
 *  this time?") — the days a pursuit's tree's work is counted over, to weigh it against the others due the same morning. */
export const STEP_BALANCE_DAYS = 14;
/** 2026-12-16 (D-342 §84; the owner: *"20% a bar, at the earliest 20%, only suggest at 20% of the free time"*) — the share
 *  of its due days a pursuit with no date near comes up on: every fifth, counted, never drawn. */
export const STEP_FLOOR_SHARE = 0.2;
/** 2026-12-16 (D-342 §84; the owner: *"check for backfire: would it become useless for example: once a week, once a month
 *  task"*) — the most days a pursuit goes without a step, or one How often where that is longer: a weekly one comes at
 *  least every other week, a monthly one every month. */
export const STEP_QUIETEST_DAYS = 14;
/** 2026-12-16 (D-342 §84; the owner: "we probably need a better restart policy in this case") — a break: no session for
 *  more than two weeks, or twice the days from its last session (`last`) to the step due after it where that is longer,
 *  paused or not, as of `today` (both `pursuitDayMs`). Its step is a return after one, an easy one; the next session
 *  ends it, and it moves nothing on the scale. 2026-12-21 (D-342 §95; the owner chose to change it) — until then twice
 *  its How often: a weekly one, stepped every other week (§84's floor), was on a break the day after its step was due,
 *  so a step passed over made its next an easy return. Now twice its own rhythm: 28 days for a weekly one with its date
 *  far off, 14 in its date's last stretch, where its steps come every week; a daily or a monthly one as before. */
export const STEP_BREAK_DAYS = 14;
export const stepAfterBreak = (candidate: StepRhythm, last: number,
  today: number): boolean =>
  (today - last) / DAY > Math.max(STEP_BREAK_DAYS, 2 * (stepAfter(candidate, last) - last) / DAY);
/** 2026-12-16 (D-342 §84; the owner: *"at 80+% towards deadline, mention everytime"*) — how far along the way to a date,
 *  from the day it counts from, every due day brings its step; or for the last {@link MILESTONE_URGENT_DAYS} days, where
 *  those are fewer. */
export const STEP_EVERY_DAY_FROM = 0.8;

/** 2026-12-16 (D-342 §84) — what moves a pursuit's steps off its floor: the dates it works toward (`dates`), each from the
 *  day it counts from (`since`, a `pursuitDayMs`) to the date (`on`): a milestone still ahead under it, from the day the
 *  milestone was made, and its own target date when its number is not judged, from the day that date was first seen
 *  (`PursuitStepOffers.dateSince`); and being behind or far behind on a total with numbers (`behind`, §42). */
export interface StepScale {
  readonly dates?: ReadonlyArray<{ readonly since: number; readonly on: number }>;
  readonly behind?: boolean;
  /** 2026-12-16 (D-342 §84 slice 4) — the dates two noes running in their last weeks took off it ({@link stepInStretch}),
   *  each by the pursuit or milestone it is the date of (`of`), for the evening that asks whether it still stands. */
  readonly ended?: ReadonlyArray<{ readonly of: string; readonly target_on: string }>;
}

/** A pursuit the suggestions read: when the owner last did it (a session or a progress entered, ms), if ever, and how many
 *  days its How often waits after that or after its last offer. */
export interface StepCandidate {
  readonly id: string;
  readonly last_done?: number;
  readonly every_days: number;
  /** 2026-12-05 — its Days of week (`pursuitDays`): a step comes only on one of them. Every day when absent. */
  readonly days?: readonly PursuitDay[];
  /** 2026-12-26 (D-342 §109; the owner: "maybe that should be user's option to start slow, as much as possible or average
   *  pace?") — each of its due days brings a step, the owner having chosen Steadily or As much as possible
   *  (`pursuitStepRhythm`): its floor is every one of them, so no date and no pace has more to give. Slowly when absent. */
  readonly every_time?: true;
  /** 2026-12-06 (D-342 §38) — the sessions and finished tasks of its whole tree (the pursuit at its top and every pursuit
   *  under that) in the last {@link STEP_BALANCE_DAYS} days. Of those due the same morning, the tree worked on least goes
   *  first, then the one left longest. 0 when absent. */
  readonly load?: number;
  /** 2026-12-06 (D-342 §39) — the day (ms) of the nearest milestone in its tree within {@link MILESTONE_URGENT_DAYS}:
   *  such pursuits come first, the nearest milestone first, before the tree worked on least. 2026-12-22 (§39 amended
   *  again) — or of its own date there, where that is nearer. */
  readonly urgent_on?: number;
  /** 2026-12-22 (D-342 §39 amended again; the owner chose "Near date first") — the day (ms) of its own date, within
   *  {@link MILESTONE_URGENT_DAYS} and still ahead: of those due, the one whose own date is nearest goes before
   *  them all, one passed over (§95) too. Its date is its own to meet; a milestone's is a checkpoint its tree steps
   *  toward. */
  readonly own_on?: number;
  /** 2026-12-11 (D-342 §54; the owner: "deal with this in the list of order", of "a pursuit and one of its parts can both
   *  get a step the same morning") — the parts under it whose work counts as work on it (`pursuitPartsCounted`, §34): of
   *  a pursuit and such a part, a morning offers a step to one. None when absent. */
  readonly counted_parts?: readonly string[];
  /** 2026-12-16 (D-342 §84) — what moves it off its floor ({@link stepShareOn}); its floor alone when absent. */
  readonly scale?: StepScale;
  /** 2026-12-16 (D-342 §84) — the day an evening last asked about it (a `pursuitDayMs`), counted as an ask for the
   *  evening's own count: with the suggestions off, nothing else would move it, and once due it would be asked every
   *  evening. The morning leaves it out, so a step its suggestions left out still comes the next morning (§57). */
  readonly asked_on?: number;
  /** 2026-12-24 (D-342 §103) — the day (a `pursuitDayMs`) of its own date, for a best near enough to do the whole of it
   *  then (`pursuitWholeOn`): a step comes on that day too, one of its Days of week, however few days after the last. */
  readonly whole_on?: number;
}

/** What a pursuit's steps are counted by: its rhythm (`pursuitStepRhythm`) and what moves it off its floor. */
export type StepRhythm = Pick<StepCandidate, 'every_days' | 'days' | 'every_time' | 'scale'>;

/** The start of the owner's day an instant falls on (`calendarDayMs` of its date on `timeZone`'s clock). */
export const pursuitDayMs = (instant: number, timeZone: string): number => calendarDayMs(assetDateAt(instant, timeZone)) ?? instant;
/** Ascending, two equal values (two Infinity among them) even. */
const before = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);
/** The day a pursuit was last done or last offered a step, whichever was later (`pursuitDayMs`); never either, never.
 *  2026-12-16 (D-342 §84) — or last asked about in an evening, for the evening's count (`asked_on`). */
const lastOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string): number =>
  Math.max(candidate.last_done !== undefined ? pursuitDayMs(candidate.last_done, timeZone) : -Infinity,
    offered !== undefined ? pursuitDayMs(offered, timeZone) : -Infinity, candidate.asked_on ?? -Infinity);
/** 2026-12-16 (D-342 §84) — a pursuit's floor: {@link STEP_FLOOR_SHARE} of its due days, or more where that would leave
 *  it longer than {@link STEP_QUIETEST_DAYS} days (or one How often) without a step: a weekly one every other week, a
 *  monthly one every month, a daily one kept to one day of the week every other week. 2026-12-26 (D-342 §109) — every due
 *  day where the owner chose it (`every_time`). */
export const stepFloorShare = (candidate: Pick<StepRhythm, 'every_days' | 'days' | 'every_time'>): number =>
  candidate.every_time === true ? 1 : Math.min(1,
    Math.max(STEP_FLOOR_SHARE, stepApartDays(candidate) / Math.max(STEP_QUIETEST_DAYS, candidate.every_days)));
/** The days between a pursuit's due days: its How often, or for a daily one a week over its Days of week. */
const stepApartDays = (candidate: Pick<StepCandidate, 'every_days' | 'days'>): number =>
  candidate.every_days > 1 ? candidate.every_days : 7 / Math.max(1, (candidate.days ?? PURSUIT_DAYS).length);
/** 2026-12-16 (D-342 §84) — the share of its due days a pursuit comes up on as of `day` (a `pursuitDayMs`), the highest
 *  of: its floor; twice that while it is behind; and for each date still ahead, its floor on the day the date counts from,
 *  rising to every due day at {@link STEP_EVERY_DAY_FROM} of the way (or {@link MILESTONE_URGENT_DAYS} days before it,
 *  where that is later), and every due day from then to the date itself. A date gone by moves nothing. */
export const stepShareOn = (candidate: StepRhythm, day: number): number => {
  const floor = stepFloorShare(candidate);
  let share = candidate.scale?.behind === true ? Math.min(1, 2 * floor) : floor;
  for (const { since, on } of candidate.scale?.dates ?? []) {
    if (day > on) continue;
    const span = (on - since) / DAY;
    const full = span > 0 ? 1 - Math.min((1 - STEP_EVERY_DAY_FROM) * span, MILESTONE_URGENT_DAYS) / span : 0;
    const way = span > 0 ? Math.max(0, (day - since) / DAY / span) : 1;
    share = Math.max(share, way >= full ? 1 : floor + (1 - floor) * way / full);
  }
  return share;
};
/** 2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it") — whether `day` (a
 *  `pursuitDayMs`) is in a date's every-due-day stretch: from {@link STEP_EVERY_DAY_FROM} of its way, or its last
 *  {@link MILESTONE_URGENT_DAYS} days where those are fewer, to the date itself, the days {@link stepShareOn} brings
 *  every due day for it. */
export const stepInStretch = (date: { readonly since: number; readonly on: number }, day: number): boolean =>
  day <= date.on && stepShareOn({ every_days: 1, scale: { dates: [date] } }, day) >= 1;
/** 2026-12-16 (D-342 §84) — every how many due days a share comes to: every one only at a whole share (a date's last
 *  stretch, from {@link STEP_EVERY_DAY_FROM}; a weekly one behind; a monthly one), as the owner put it (*"at 80+% towards
 *  deadline, mention everytime"*); below that the whole number from two whose share is nearest it (every other from
 *  5⁄12, every third from 7⁄24, every fourth from 9⁄40, else every fifth), so a share is kept to, never drawn. Rounded to
 *  the nearest from ¾ as well, a daily step came every day for the last 31 days to a date ten weeks off, not 14. */
export const stepEveryNth = (share: number): number => {
  if (share >= 1) return 1;
  const kept = Math.max(share, STEP_FLOOR_SHARE);
  let every = 2;
  while (kept < (2 * every + 1) / (2 * every * (every + 1))) every += 1;
  return every;
};
/** 2026-11-30 — the first day a pursuit's next step may come (`pursuitDayMs`), counted from the later of the day it was
 *  last done and the day it was last offered one (`offered`, ms): one kept up with is never asked about. One never done
 *  nor offered may have one any day (`-Infinity`). The morning's offer and the pursuit's page both read it, so the page
 *  says what the morning will do. 2026-12-16 (D-342 §84) — until then, its How often on: now its due days, each How often
 *  on from then on the first of its Days of week, counted to every how many its share comes to that day
 *  ({@link stepShareOn}, {@link stepEveryNth}): the step comes on the due day the count reaches it, or on the first due
 *  day {@link STEP_QUIETEST_DAYS} days on (one How often where that is longer), whichever comes first. */
export const stepDueOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string): number => {
  const from = lastOn(candidate, offered, timeZone);
  return from === -Infinity ? -Infinity : stepAfter(candidate, from);
};
/** 2026-12-26 (D-342 §109) — the one of its Days of week nearest `day`, the earlier of two as near: the day a session on
 *  `day` was for. */
const nearestOwnDay = (days: readonly PursuitDay[], day: number): number => {
  for (let away = 0; away < 7; away += 1) {
    for (const near of [day - away * DAY, day + away * DAY]) {
      if (calendarDayMs(nextPursuitDay(days, new Date(near).toISOString().slice(0, 10))) === near) return near;
    }
  }
  return day;
};
/** The due day of the step after one on `from` (a `pursuitDayMs`), by {@link stepDueOn}'s count. 2026-12-26 (D-342 §109) —
 *  every week is counted from the day of the week a session was for: Saturday's, done on the Sunday, was followed by a
 *  step 13 days later, the first Saturday a whole week on. */
const stepAfter = (candidate: StepRhythm, from: number): number => {
  const days = candidate.days ?? PURSUIT_DAYS;
  const quietest = from + Math.max(STEP_QUIETEST_DAYS, candidate.every_days) * DAY;
  const start = candidate.every_time === true && candidate.every_days === 7 ? nearestOwnDay(days, from) : from;
  for (let count = 1, due = start; ; count += 1) {
    const next = due + candidate.every_days * DAY;
    due = calendarDayMs(nextPursuitDay(days, new Date(next).toISOString().slice(0, 10))) ?? next;
    if (count >= stepEveryNth(stepShareOn(candidate, due)) || due >= quietest) return due;
  }
};
/** 2026-12-21 (D-342 §95; the owner chose to change it) — how many steps come after one on `from` up to `to` (both
 *  `pursuitDayMs`, `to` counted), each on the due day {@link stepDueOn} gives once the one before it is taken: what
 *  §89's even share is spread over. A weekly one with a date months off comes every other week until its last stretch,
 *  then every week, where §89 counted every week throughout and so sized each step at about half what the date
 *  needs. 2026-12-25 (D-342 §105) — with `apart`, only those that many days or more after the last one counted, `from`
 *  the first: a long race's long runs, whose steps between are easier ones. */
export const stepsBetween = (candidate: StepRhythm, from: number,
  to: number, apart = 0): number => {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  let steps = 0; let counted = from;
  for (let due = stepAfter(candidate, from); due <= to; due = stepAfter(candidate, due)) {
    if (due - counted >= apart * DAY) { steps += 1; counted = due; }
  }
  return steps;
};
/** 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat?") — the day from today on
 *  (`pursuitDayMs`) a pursuit's next step comes: the later of today and the day its How often is up ({@link stepDueOn}),
 *  and from that day on, the first of its Days of week. The morning offers one only on that day, and the pursuit's page
 *  names it, so the page says what the morning will do. 2026-12-24 (D-342 §103) — or the day of its own date, where that
 *  comes first and is due whole (`whole_on`): with a step a week and one offered the day before a race, the race's own
 *  morning had none. */
export const stepComesOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string, now: number): number => {
  const today = pursuitDayMs(now, timeZone); const days = candidate.days ?? PURSUIT_DAYS;
  const from = Math.max(today, stepDueOn(candidate, offered, timeZone));
  const comes = calendarDayMs(nextPursuitDay(days, new Date(from).toISOString().slice(0, 10))) ?? from;
  const whole = candidate.whole_on;
  return whole !== undefined && whole >= today && whole < comes && lastOn(candidate, offered, timeZone) < whole
    && calendarDayMs(nextPursuitDay(days, new Date(whole).toISOString().slice(0, 10))) === whole ? whole : comes;
};

/** Two words the same for a step's line: equal as `telling` stems them, or one a longer form of the other when both are
 *  long enough to tell anything by ("meditat" in "meditation"). Only here: linking a record keeps to equal words. */
const sameWord = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));
/** 2026-12-01 — whether suggestions that went out carry a step on a pursuit: a line that names it by a word of its own
 *  name ("- Piano practice at 11:00" for Learn piano, "- Meditation at 08:00" for Meditate daily; the words `namedIn`
 *  tells things apart by). 2026-12-12 (D-342 §57): a line that gives it at its time ({@link stepLineIn}). 2026-12-16
 *  (D-342 §84): or that names a milestone ahead on its path, never by a day count. */
export const stepNamedIn = (text: string, name: string, milestones: readonly string[] = [], others: readonly string[] = []): boolean =>
  stepLineIn(text, name, milestones, others) !== undefined;
/** 2026-12-12 (D-342 §57) — a time of day: "07:30", "9:05", "7pm", "7.30 a.m.". Never a race time's "1:58:00". */
const STEP_TIME = /(?<![\p{N}:.])(?:(?:[01]?\d|2[0-3]):[0-5]\d(?![\p{N}]|:\p{N})|(?:1[0-2]|0?[1-9])(?:[:.][0-5]\d)?\s?[ap]\.?m\b\.?)/giu;
/** 2026-12-12 (D-342 §57) — what stands right before a step's own time: the line's start, "at" (the request's own
 *  "- Piano practice at 11:00: …", and every one of the 215 steps replayed), "from", "around", "about", "@", or a mark
 *  (": 12:30", "— 12:30", "(12:30)"). Any other word makes it another thing's time: "consider lightening the 15:00
 *  strength session", "your 15:00 strength session", "Head to … by 12:30 for the family lunch". */
const STEP_TIME_BEFORE = /(?:(?:^|[\s\p{P}])(?:at|from|around|about)|^|[@:—–\-(])\s*$/iu;
/** The step's own time in a line ({@link STEP_TIME_BEFORE}), the first there is. */
const stepTimeIn = (line: string): RegExpExecArray | null => {
  const times = new RegExp(STEP_TIME.source, STEP_TIME.flags);
  for (let time = times.exec(line); time !== null; time = times.exec(line)) {
    if (STEP_TIME_BEFORE.test(line.slice(0, time.index))) return time;
  }
  return null;
};
/** A break between two clauses of a line: "; ", ": ", ". ", " — ", or a comma before "so", "and", "but", "then" or "or". */
const CLAUSE_BREAK = /[;:.!?](?=\s)|\s[—–-]\s|,\s*(?=(?:so|and|but|then|or)\b)/iu;
/** 2026-12-12 (D-342 §57) — the words that name a step line's pursuit: the clause that ends at its time ("- Piano
 *  practice at 11:00: …", "- Short night: go easy — Climbing at 13:00 …"), or, in a line that opens with its time
 *  ("- 12:30 — Climbing, gently: …"), the words after it up to the first break. A word elsewhere in the line is about
 *  something else. "Consider turning the 15:00 strength session into light mobility" named Get back into climbing by
 *  "into". "Read more books at 19:00: … to get back into it" did too. "Your body is running low on recovery after a
 *  short night — consider turning the 15:00 strength session …" names Run a half marathon by "running". */
const stepHead = (line: string, time: RegExpExecArray): string => {
  const before = line.slice(0, time.index).replace(/(?:(?:^|[\s\p{P}])(?:at|from|around|about))?[\s@:—–\-(]*$/iu, '');
  const clause = before.split(CLAUSE_BREAK).pop() ?? '';
  if (telling(clause).size > 0) return clause;
  return line.slice(time.index + time[0].length).replace(/^[\s\p{P}]+/u, '').split(/[:;,(]|\s[—–-]\s/u)[0] ?? '';
};
/** A milestone idea's line, as the morning request asks for one ("- <the pursuit>: look into <the milestone> by <its day>,
 *  at <HH:MM>: …") and `milestoneIdeaIn` reads it. */
const STEP_IDEA = /\blook(?:ing)? into\s/iu;
/** 2026-12-06 (D-342 §36) — the line of `text` that gives a pursuit's step (`stepNamedIn` is whether there is one).
 *  2026-12-12 (D-342 §57; the owner: "the role of recued is to be the glue, and leave the decisions to the model &
 *  user") — the model chooses which marked step fits the day, or none, so a line counts only when it GIVES the step: it
 *  has the step's time of day ({@link stepTimeIn}), and the clause ending at that time names the pursuit
 *  ({@link stepHead}). Before, any line naming the pursuit counted. Over
 *  the 135 answers replayed for §57 it read all 215 steps given, and recorded 6 pursuits left out as given. 3 were put
 *  off by name ("Leave climbing for another day to let your body recover."). 3 were named by "back" or "into", as Get
 *  back into climbing was by "consider turning the 15:00 strength session into light mobility" and by "… to get back
 *  into it". "Your body is running low", "half an hour of scales" and "Run through your pieces" name Run a half
 *  marathon the same way. Read this way: 215 of 215, none recorded wrongly. ⚠ A step given with no time of its own is
 *  read as left out, so it comes again the next morning: "Today is a good day for an easy recovery jog, 20–30 minutes
 *  at a relaxed pace … Free from 09:45", the day after a race, 1 of the 27 marked steps in 14 saved seasons (the other
 *  26 read as before).
 *  2026-12-16 (D-342 §84; the owner: "maybe we can simplify to without needing a day count") — a line was found by the day
 *  count its mark gave, too, when that clause named no other marked pursuit (`others`): the mark gives none now. With no
 *  line naming the pursuit, its line is the first whose clause names a milestone ahead on its path (`milestones`) and no
 *  other marked pursuit. Of the six recorded years' 294 step lines with a time and a count, all named the piano before
 *  their time but five, the Christmas milestone's ("- Carols for the family at 14:00: …", "- Carols practice at 14:00:
 *  …"), found by their count alone. Its name first: in the 312 mornings' suggestions the piano's name found its step
 *  in 285, where a milestone's name alone would have found another line in 11 (7 milestone ideas, "- Play the piano
 *  again: look into a piece for Ciara's wedding by 15 May, at 12:15: …", "- Christmas dinner at 14:00: …", and 3
 *  mornings that gave a second step under the carols); where the piano's found none, it found 2, both its step. A line
 *  suggesting a milestone to look into (`milestoneIdeaIn`'s) comes after every other: on the carols' idea morning,
 *  "- Play the piano again: look into playing carols for the family by 25 December, at 18:00: …" came before its step
 *  once in the recorded years' 18 idea mornings and once in 5 replays of one, and was read as the step. */
export const stepLineIn = (text: string, name: string, milestones: readonly string[] = [], others: readonly string[] = []): string | undefined => {
  const lines = text.split('\n').map((line) => line.trim()).flatMap((line) => {
    const time = stepTimeIn(line);
    return time === null ? [] : [{ line, head: stepHead(line, time) }];
  });
  const pick = (from: typeof lines): string | undefined => from.find(({ head }) => lineNamesPursuit(head, name))?.line
    ?? from.find(({ head }) => milestones.some((milestone) => lineNamesPursuit(head, milestone)) && !others.some((other) => lineNamesPursuit(head, other)))?.line;
  return pick(lines.filter(({ line }) => !STEP_IDEA.test(line))) ?? pick(lines.filter(({ line }) => STEP_IDEA.test(line)));
};
/** 2026-12-06 (D-342 §36) — the longest step line kept. */
export const STEP_LINE_CHARS = 240;
/** 2026-12-22 (D-343 §10.54; the owner chose "Both") — a step's line from its time on, its pursuit's name
 *  before it cut ("at 09:00: write and send the email …"), for the evening's close to give beside that pursuit; a line
 *  that opens with its time ("12:30 — Climbing, gently: …") whole, but for its bullet. */
export const stepClauseOf = (line: string): string => {
  const time = stepTimeIn(line);
  if (time === null) return line.replace(/^[-•*]\s*/u, '');
  const word = /\b(?:at|from|around|about)\s+$/iu.exec(line.slice(0, time.index));
  return line.slice(word?.index ?? time.index);
};
/** Whether one line names a pursuit by a word of its name, or a longer form of one (`sameWord`). 2026-12-02: the
 *  milestone idea a morning gave is found by it too (`milestoneIdeaIn`). */
export const lineNamesPursuit = (line: string, name: string): boolean => {
  const words = [...telling(line)];
  return [...telling(name)].some((word) => words.some((said) => sameWord(word, said)));
};

/** How a run's offer settled (`PursuitStepOffers.settle`): carried by its suggestions (`carried`), or left out and to be
 *  asked again (`again`). 2026-12-12 (D-342 §57): `counted` (left out a second time running, counted as asked) went. A
 *  step left out is the model's choice for the day, not one the check missed. */
export interface StepOfferSettled { readonly id: string; readonly outcome: 'carried' | 'again' }

export interface PursuitStepOffers {
  /** The pursuit to offer a step on now, if any, recorded as offered at `at`; days are counted on `timeZone`'s clock. */
  take(candidates: readonly StepCandidate[], at: number, timeZone: string): string | undefined;
  /** 2026-12-05 — as `take`, up to `most` pursuits, the one left longest first, each recorded as offered at `at` (the
   *  second a millisecond after, so a read of the same run gets them in that order). */
  takeUpTo(candidates: readonly StepCandidate[], at: number, timeZone: string, most: number): string[];
  /** 2026-12-12 (D-342 §64; the owner: "do the latter") — the pursuits `takeUpTo` would take now, recording nothing: whether
   *  a run's read would offer a step, asked before the run goes. A day the Agenda lists nothing for runs the suggestions
   *  only when it would. */
  peekUpTo(candidates: readonly StepCandidate[], at: number, timeZone: string, most: number): string[];
  /** When a pursuit was last offered a step (ms), if it ever was. */
  offered(id: string): number | undefined;
  /** 2026-12-01 — what a run's suggestions that went out (`text`) say of the offers it took: those taken from `from` to
   *  `to` (ms) and not settled yet. One they carry stands; one they left out is offered again the next morning it is
   *  due, however often it is left out (2026-12-12, D-342 §57). `name` reads a pursuit's name (none for one gone: it
   *  stands). 2026-12-16 (D-342 §84) — `milestones`, the names of the milestones ahead on its path
   *  (`pursuitMilestonesAhead`), by which a line naming no word of its own gives its step ({@link stepLineIn}). */
  settle(text: string, name: (id: string) => string | undefined, from: number, to: number, milestones?: (id: string) => readonly string[]): StepOfferSettled[];
  /** 2026-12-06 (D-342 §36; the owner: "No answer isn't a no. That suggestion can come back.") — the step the suggestions
   *  that went out last gave a pursuit, in their words (`line`), and when it was taken (`at`, ms). */
  lastGiven(id: string): { at: number; line: string } | undefined;
  /** 2026-12-16 (D-342 §84) — the day (a `pursuitDayMs`) a pursuit's own target date (`target_on`) counts from on its
   *  scale: the day it was first seen set, `today`, kept while the date moves. Nothing records when a pursuit's date was
   *  set, so one first seen with its date already there counts from the day the pursuit was made (`made`): never sooner
   *  on its way than before this was kept. None while it has no date. Each read keeps what it saw. */
  dateSince(id: string, target_on: string | undefined, made: number, today: number): number | undefined;
}

/** The days after which a morning that passed a pursuit over counts half toward its turn. */
const PASS_HALVES = 7;
export const createPursuitStepOffers = (db: Database.Database): PursuitStepOffers => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_offers (asset_id TEXT PRIMARY KEY, offered_at INTEGER NOT NULL)');
  // 2026-12-01 — each pursuit's latest offer until its suggestions settle it: when it was taken, the offer it replaced
  // (`prior_at`, to go back to when the step was left out), the day count its mark gave (`days_since`: read and written
  // until 2026-12-16, D-342 §84), and whether the offer before it was left out too (`missed`: until 2026-12-12, D-342
  // §57). Both columns stay for the databases that have them.
  db.exec(`CREATE TABLE IF NOT EXISTS pursuit_step_holds (asset_id TEXT PRIMARY KEY, held_at INTEGER NOT NULL, prior_at INTEGER,
    days_since INTEGER, missed INTEGER NOT NULL DEFAULT 0, settled INTEGER NOT NULL DEFAULT 0)`);
  const all = db.prepare('SELECT asset_id, offered_at FROM pursuit_step_offers');
  const one = db.prepare('SELECT offered_at FROM pursuit_step_offers WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_step_offers (asset_id, offered_at) VALUES (?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET offered_at=excluded.offered_at`);
  const hold = db.prepare(`INSERT INTO pursuit_step_holds (asset_id, held_at, prior_at) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET held_at=excluded.held_at, prior_at=excluded.prior_at, days_since=NULL, settled=0`);
  const unsettled = db.prepare('SELECT asset_id, held_at, prior_at FROM pursuit_step_holds WHERE settled=0 AND held_at>=? AND held_at<=?');
  const settled = db.prepare('UPDATE pursuit_step_holds SET settled=1 WHERE asset_id=? AND held_at=?');
  // 2026-12-06 (D-342 §36) — each pursuit's last step given, in the line that gave it.
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_lines (asset_id TEXT PRIMARY KEY, held_at INTEGER NOT NULL, line TEXT NOT NULL)');
  const gave = db.prepare(`INSERT INTO pursuit_step_lines (asset_id, held_at, line) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET held_at=excluded.held_at, line=excluded.line`);
  const given = db.prepare('SELECT held_at, line FROM pursuit_step_lines WHERE asset_id=?');
  // Back to the offer before it, only while the offer is still this one.
  const restore = db.prepare('UPDATE pursuit_step_offers SET offered_at=? WHERE asset_id=? AND offered_at=?');
  const drop = db.prepare('DELETE FROM pursuit_step_offers WHERE asset_id=? AND offered_at=?');
  // 2026-12-16 (D-342 §84) — each pursuit's own target date as last seen, and the day it counts from.
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_dates (asset_id TEXT PRIMARY KEY, target_on TEXT, since INTEGER NOT NULL)');
  const dateSeen = db.prepare('SELECT target_on, since FROM pursuit_step_dates WHERE asset_id=?');
  const dateKeep = db.prepare(`INSERT INTO pursuit_step_dates (asset_id, target_on, since) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET target_on=excluded.target_on, since=excluded.since`);
  // 2026-12-21 (D-342 §95; the owner chose "a goal passed over on a due morning goes first the next time, so none loses
  //   two in a row") — when each pursuit was first passed over since it was last marked: due on a morning that marked
  //   others ahead of it, or marked and left out of its suggestions (§57's "not today").
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_passed (asset_id TEXT PRIMARY KEY, passed_at INTEGER NOT NULL)');
  const passedAll = db.prepare('SELECT asset_id, passed_at FROM pursuit_step_passed');
  const passedDrop = db.prepare('DELETE FROM pursuit_step_passed WHERE asset_id=?');
  const passedKeep = db.prepare(`INSERT INTO pursuit_step_passed (asset_id, passed_at) VALUES (?, ?)
    ON CONFLICT(asset_id) DO NOTHING`);
  // 2026-12-26 (D-342 §109) — and how much each was passed over lately (a pass counts half a week later), kept once it is
  //   marked again: pursuits that come every day take turns by it. By id, one of three came every morning and the other two
  //   every second one; of five, two half the mornings and three a third of them (a year replayed).
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_turns (asset_id TEXT PRIMARY KEY, passes REAL NOT NULL, passed_at INTEGER NOT NULL)');
  const turnsAll = db.prepare('SELECT asset_id, passes, passed_at FROM pursuit_step_turns');
  const turnKeep = db.prepare(`INSERT INTO pursuit_step_turns (asset_id, passes, passed_at) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET passes=excluded.passes, passed_at=excluded.passed_at`);
  const passes = (at: number): Map<string, number> => new Map((turnsAll.all() as Array<{ asset_id: string; passes: number; passed_at: number }>)
    .map((row) => [row.asset_id, row.passes * 2 ** (-Math.max(0, at - row.passed_at) / (PASS_HALVES * 86_400_000))]));
  const passOver = (id: string, at: number): void => {
    passedKeep.run(id, at);
    turnKeep.run(id, (passes(at).get(id) ?? 0) + 1, at);
  };
  /** What a read at `at` gets: the pursuits held for the run that took them, or else up to `most` of those due today, in
   *  the order a morning takes them (`fresh`: to record as offered). 2026-12-12 (D-342 §64) — one rule for the take and
   *  the peek. */
  const choose = (candidates: readonly StepCandidate[], at: number, timeZone: string, most: number):
    { held: string[] } | { fresh: StepCandidate[]; due: StepCandidate[]; offered: ReadonlyMap<string, number>;
      today: number } => {
    const offered = new Map((all.all() as Array<{ asset_id: string; offered_at: number }>).map((row) => [row.asset_id, row.offered_at]));
    // The run that took offers reads again: the same pursuits, in the order taken, while they are still among them.
    const held = [...offered].filter(([, offered_at]) => at - offered_at < STEP_OFFER_HOLD_MS).sort((a, b) => a[1] - b[1]);
    if (held.length > 0) return { held: held.map(([id]) => id).filter((id) => candidates.some((candidate) => candidate.id === id)).slice(0, most) };
    const today = pursuitDayMs(at, timeZone);
    // The ones left longest first: by the day each was last done or last asked about, whichever was later.
    const last = (candidate: StepCandidate): number => lastOn(candidate, offered.get(candidate.id), timeZone);
    // 2026-12-21 (D-342 §95) — one passed over on an earlier morning and not done since goes before them all, the one
    //   passed over first ahead, so none loses two running: with two a morning and milestones near on others, case 1's
    //   half marathon, due, lost three mornings running (year 2's third run, check-ins 58 to 60).
    const passed = new Map((passedAll.all() as Array<{ asset_id: string; passed_at: number }>)
      .map((row) => [row.asset_id, row.passed_at]));
    const waited = (candidate: StepCandidate): number => {
      const at = passed.get(candidate.id);
      if (at === undefined || pursuitDayMs(at, timeZone) >= today) return Infinity;
      return (candidate.last_done ?? -Infinity) > at ? Infinity : at;
    };
    const turns = passes(at);
    // Only one whose every due day brings a step: the turns of a pursuit from before stay as they were.
    const turn = (candidate: StepCandidate): number => (candidate.every_time === true ? turns.get(candidate.id) ?? 0 : 0);
    const due = candidates
      .filter((candidate) => stepComesOn(candidate, offered.get(candidate.id), timeZone, at) === today);
    // 2026-12-22 (D-342 §39 amended again; the owner chose "Near date first") — the one whose own date is nearest
    //   first, before one passed over: case 1's degree application, due on 30 April, lost the 29th to the course and
    //   the half marathon, both passed over the week before, and closed unsent (year 2's part 2, check-in 70). One
    //   only, so the morning's other step still goes to one passed over.
    const nearest = due.filter((candidate) => candidate.own_on !== undefined)
      .sort((a, b) => a.own_on! - b.own_on! || a.id.localeCompare(b.id))[0];
    const ordered = due
      // 2026-12-06 (D-342 §38) — the tree worked on least first: a pursuit with five parts takes no more of the mornings
      //   than one standing alone; then the one left longest.
      // 2026-12-06 (D-342 §39) — a tree with a milestone near goes before them all, the nearest first.
      .sort((a, b) => Number(b === nearest) - Number(a === nearest) || before(waited(a), waited(b))
        || (a.urgent_on ?? Infinity) - (b.urgent_on ?? Infinity)
        // 2026-12-26 (D-342 §109) — then the one passed over most lately.
        || (a.load ?? 0) - (b.load ?? 0) || last(a) - last(b) || turn(b) - turn(a) || a.id.localeCompare(b.id));
    // 2026-12-11 (D-342 §54) — never a pursuit beside a part counted in it: a session on the part is one on the pursuit
    //   (§34), so a step for each asked for the same work twice. The first of the two in that order takes the morning, and
    //   the other, still due, comes on a later one as the one left longest. Two parts side by side count for neither, so
    //   both may come.
    const counts = (a: StepCandidate, b: StepCandidate): boolean => a.counted_parts?.includes(b.id) === true || b.counted_parts?.includes(a.id) === true;
    const chosen: StepCandidate[] = [];
    for (const candidate of ordered) {
      if (chosen.length >= most) break;
      if (!chosen.some((other) => counts(other, candidate))) chosen.push(candidate);
    }
    return { fresh: chosen, due: ordered, offered, today };
  };
  const takeUpTo = (candidates: readonly StepCandidate[], at: number, timeZone: string, most: number): string[] => db.transaction((): string[] => {
    const choice = choose(candidates, at, timeZone, most);
    if ('held' in choice) return choice.held;
    choice.fresh.forEach((candidate, k) => {
      hold.run(candidate.id, at + k, choice.offered.get(candidate.id) ?? null);
      save.run(candidate.id, at + k);
    });
    // 2026-12-21 (D-342 §95) — the ones due today it did not mark: passed over, first the next morning they are due.
    for (const candidate of choice.due) {
      if (choice.fresh.includes(candidate)) passedDrop.run(candidate.id);
      else passOver(candidate.id, at);
    }
    return choice.fresh.map((candidate) => candidate.id);
  })();
  return {
    take: (candidates, at, timeZone) => takeUpTo(candidates, at, timeZone, 1)[0],
    takeUpTo,
    peekUpTo: (candidates, at, timeZone, most) => {
      const choice = choose(candidates, at, timeZone, most);
      return 'held' in choice ? choice.held : choice.fresh.map((candidate) => candidate.id);
    },
    offered: (id) => (one.get(id) as { offered_at: number } | undefined)?.offered_at,
    lastGiven: (id) => { const row = given.get(id) as { held_at: number; line: string } | undefined; return row ? { at: row.held_at, line: row.line } : undefined; },
    dateSince: (id, target_on, made, today) => {
      const row = dateSeen.get(id) as { target_on: string | null; since: number } | undefined;
      const on = target_on ?? null;
      if (row === undefined) { dateKeep.run(id, on, made); return on === null ? undefined : made; }
      if (row.target_on === on) return on === null ? undefined : row.since;
      // Set where there was none: from today. Moved, or taken off: the day it counts from stays.
      const since = row.target_on === null ? today : row.since;
      dateKeep.run(id, on, since);
      return on === null ? undefined : since;
    },
    settle: (text, name, from, to, milestones = () => []) => db.transaction((): StepOfferSettled[] => {
      const rows = unsettled.all(from, to) as Array<{ asset_id: string; held_at: number; prior_at: number | null }>;
      const names = new Map(rows.map((row) => [row.asset_id, name(row.asset_id)] as const));
      return rows.map((row): StepOfferSettled => {
        const named = names.get(row.asset_id);
        // The run's other marked pursuits: a line whose step clause names one of them is theirs, whatever milestone it names.
        const others = rows.flatMap((other) => {
          const otherName = names.get(other.asset_id);
          return other.asset_id !== row.asset_id && otherName !== undefined ? [otherName] : [];
        });
        const line = named === undefined ? undefined : stepLineIn(text, named, milestones(row.asset_id), others);
        if (named === undefined || line !== undefined) {
          settled.run(row.asset_id, row.held_at);
          if (line !== undefined) gave.run(row.asset_id, row.held_at, line.length > STEP_LINE_CHARS ? `${line.slice(0, STEP_LINE_CHARS - 1)}…` : line);
          return { id: row.asset_id, outcome: 'carried' };
        }
        // 2026-12-12 (D-342 §57) — left out, back to the offer before it, however often: it is the model's "not today"
        //   (which marked step fits the day, or none, is its to choose), never an offer.
        if (row.prior_at === null) drop.run(row.asset_id, row.held_at);
        else restore.run(row.prior_at, row.asset_id, row.held_at);
        settled.run(row.asset_id, row.held_at);
        // 2026-12-21 (D-342 §95) — and passed over by it: first the next morning it is due.
        passOver(row.asset_id, row.held_at);
        return { id: row.asset_id, outcome: 'again' };
      });
    })(),
  };
};
