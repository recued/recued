/** D-419 §5.5 — the look, with no AI. It compares what the goal's automations, its number and its owner are at now with
 *  what the last look saw, writes the trail in words for the owner, and says which moments would have started a turn
 *  (slice 1 only counts them). Pure: `goal-service.ts` reads the facts and keeps the answer.
 *
 *  ⛔ A turn starts only when something needs deciding. A mail automation can finish a hundred times a day, so a run
 *  that ended well is counted and no reason, unless the goal's owner let what it finds start its work (§5.13). */

import { assetDateAt, calendarDayMs, goalAmountText, localMinuteOfDay, shouldSuppressForQuietHours, zonedWallClockToEpochMs, type Goal, type GoalEndedWhy, type GoalEntry, type GoalEntryKind,
  type GoalOutOfReach, type GoalPointer, type GoalReading, type GoalStanding, type GoalStandingKind, type GoalTurnReason, type QuietHoursPolicy } from '@recued/contracts';

import { cameAfterAll } from './goal-reach.js';
import { goalDayOf, type GoalStill } from './goal-standing.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A goal is never silent: its next check is at most this far on (§5.4). */
export const GOAL_CHECK_EVERY_MS = 7 * DAY;
/** How long a step waits for the owner before the goal reminds them (§5.11). */
export const GOAL_REMIND_AFTER_MS = DAY;
/** How often a day a number that could not be read is tried again. */
export const GOAL_READ_TRIES_A_DAY = 3;
/** The least between two turns that only what its automations found starts. One that runs more often than its owner thought
 *  leaves the goal its turns for the rest of the day: what it finds meanwhile comes together. */
export const GOAL_FOUND_EVERY_MS = HOUR;
/** The findings kept as said, of each automation: more than it has unread at once (`GOAL_FINDINGS_KEPT`). */
const FOUND_SAID_KEPT = 50;
/** The moments kept for the count: the quota of the slice that runs turns starts from them. */
const TURNS_KEPT = 500;
/** The hour a new day begins for a goal, by its owner's clock (§5.5). */
export const GOAL_MORNING_HOUR = 8;

/** When a goal keeps still: in its owner's quiet hours, and where they set none, before 8 in the morning. What a new day
 *  brings comes after that: its number, a reminder, the owner's question, its end. What happened just now does not wait for it.
 *  ⛔ LIVE, 2026-12-24: quiet hours ship off, and "once a day" is over at midnight, so a goal wrote to its owner's phone at
 *  00:00:04 about a page of the afternoon before. */
export const goalQuiet = (policy: QuietHoursPolicy, at: number, timeZone: string): boolean =>
  (policy.enabled && policy.applies_to.includes('notification') ? shouldSuppressForQuietHours({ policy, instant: at, timeZone })
    : localMinuteOfDay(at, timeZone) < GOAL_MORNING_HOUR * 60);
/** The first morning after a moment: for one in the night, the morning that ends it. By the calendar, since a day on which the
 *  clocks change is not 24 hours. */
export const goalMorningAfter = (at: number, timeZone: string): number => {
  const day = calendarDayMs(assetDateAt(at, timeZone))!;
  const morning = (days: number): number => zonedWallClockToEpochMs(`${assetDateAt(day + days * DAY, 'UTC')}T0${String(GOAL_MORNING_HOUR)}:00`, timeZone) ?? at + days * DAY;
  const today = morning(0);
  return at < today ? today : morning(1);
};
/** When a goal is over at the latest, whatever comes of it: the morning after its last day, or after that day the next one,
 *  since a number its owner gives is waited for that long. No turn has anything to do past it. */
export const goalOverBy = (goal: Pick<Goal, 'target_on'>, at: number, timeZone: string): number =>
  goalMorningAfter(Math.max(zonedWallClockToEpochMs(`${goal.target_on}T12:00`, timeZone) ?? at, at), timeZone);

/** A step of an automation that waits for the owner's yes. */
export interface GoalWait {
  /** The paused run it holds, or an AI automation's ask. */
  readonly id: string;
  /** The approval that answers it. One raised again for the same run is another ask. */
  readonly ask_id: string;
  /** What would be done, as its approval says it. */
  readonly text: string;
  readonly since: number;
  /** Whom and what it would reach (`goal-targets.ts`), where its approval says. */
  readonly targets?: readonly string[];
}
/** What became of a step that waited. `answered`: the owner chose something that is neither a yes nor a no ("Keep it").
 *  `unknown`: it waits no more, and nothing kept says why. A yes says how the step ended and when, once it has. */
export type GoalWaitOutcome =
  | { readonly outcome: 'yes'; readonly ended?: 'done' | 'failed'; readonly ended_at?: number; readonly at?: number; readonly note?: string }
  | { readonly outcome: 'expired' | 'replaced' | 'unknown' }
  | { readonly outcome: 'no'; readonly note?: string }
  | { readonly outcome: 'answered'; readonly answer: string; readonly note?: string };

/** What one of its automations is at now, from where the server keeps it. */
export interface GoalAutomationFacts {
  readonly key: string;
  /** Its name as the app writes it; absent once it was deleted. */
  readonly name?: string;
  readonly on: boolean;
  /** What there is to say of why it is off, a sentence, when it was not the owner's own switch. */
  readonly stopped?: string;
  /** Its latest runs failed, and why, counted as the owner's failure notices are. */
  readonly failing?: string;
  /** The work it left stuck; `failed` where a failed run is why. */
  readonly stuck: readonly { readonly id: string; readonly text: string; readonly failed?: true }[];
  readonly waiting: readonly GoalWait[];
  /** What the owner let it do without asking (§5.11), by its pre-approvals; `changed` where a change to the automation
   *  ended one that no other took the place of. Absent when they could not be read. */
  readonly allowed?: readonly { readonly id: string; readonly changed?: true }[];
  /** What it found that no turn has read, by its ids. Only of one whose finds start the goal's work. */
  readonly found?: readonly string[];
}

export interface GoalAutomationSeen {
  readonly name: string;
  readonly on: boolean;
  /** It was deleted. */
  readonly gone?: true;
  readonly failing: boolean;
  readonly stuck: readonly string[];
  /** Each step that waited, by its id, with its words: they are gone from the approvals once it is answered. */
  readonly waiting: Readonly<Record<string, { readonly text: string; readonly ask_id: string; readonly since: number;
    readonly targets?: readonly string[] }>>;
  /** The pre-approvals that counted. */
  readonly allowed?: readonly string[];
  /** What it found that was said, or that was there already when its owner let it start the goal's work. */
  readonly found?: readonly string[];
}
/** What the last look saw, kept with the goal, so a restart starts nothing again. */
export interface GoalWatch {
  readonly looked_at: number;
  readonly automations: Readonly<Record<string, GoalAutomationSeen>>;
  readonly standing?: GoalStandingKind;
  /** How near the goal could still come, where that was not all the way: what `standing` was held to. */
  readonly at_best?: number;
  readonly check_at: number;
  /** When something its automations found last started a turn. */
  readonly found_at?: number;
  /** Its owner answered something with nothing in it to decide, and no turn has read it yet: when one starts for it. */
  readonly answers_by?: number;
  /** The owner's day of its last reminder: one a day at most. */
  readonly reminded_on?: string;
  /** How often the records its number is read from had changed when it was last tried, by the pack that keeps them; for one
   *  that counts emails, what was read from them by then (`GoalMailNumbers.state`). */
  readonly records?: Readonly<Record<string, number>>;
  readonly turns: readonly { readonly at: number; readonly reasons: readonly GoalTurnReason[] }[];
}

export interface GoalLine {
  readonly kind: GoalEntryKind;
  readonly text: string;
  readonly automation?: string;
  readonly would_start?: GoalTurnReason;
  /** An answer of its owner's with nothing in it to decide: whatever turn comes next reads it. Not kept in the trail. */
  readonly later?: true;
  readonly email?: GoalEntry['email'];
  readonly turn?: GoalEntry['turn'];
}
/** What its owner told it, on its page or, `in_chat`, with their yes to a call of Chat's. */
export const goalToldLine = (text: string, in_chat: boolean): GoalLine => ({ kind: 'told', text: `You told it${in_chat ? ' in Chat' : ''}: “${text}”` });

export interface GoalLookInput {
  readonly goal: Goal;
  /** Absent on its first look, when it is started. */
  readonly watch?: GoalWatch;
  readonly now: number;
  readonly time_zone: string;
  readonly automations: readonly GoalAutomationFacts[];
  readonly outcomes: Readonly<Record<string, GoalWaitOutcome>>;
  /** Every reading so far, this look's included. */
  readonly readings: readonly GoalReading[];
  /** The one this look took or the owner gave, when there is one. */
  readonly reading?: GoalReading;
  /** What those records were at just before it was tried. */
  readonly records?: GoalWatch['records'];
  readonly standing: GoalStanding;
  /** The owner changed the goal since the last look. */
  readonly changed?: boolean;
  /** Its date passed, and its last reading is still to come: it does not end yet. */
  readonly awaits_last?: boolean;
  /** It keeps still now (`goalQuiet`): a reminder, its check and its end wait for a later look. */
  readonly quiet?: boolean;
  /** A turn starts from this look, and reads whatever its owner answered. */
  readonly for_turn?: boolean;
  /** What became of what the goal itself asked and gave its owner to do (slice 3), and what of it still waits. */
  readonly own?: { readonly lines: readonly GoalLine[]; readonly reasons: readonly GoalTurnReason[]; readonly waiting: readonly GoalWait[] };
  /** The pointer its work left: its next check comes when that one's time does. */
  readonly pointer?: GoalPointer;
  /** What its work said cannot come in time. */
  readonly out_of_reach?: readonly GoalOutOfReach[];
}
export interface GoalLookResult {
  readonly watch: GoalWatch;
  readonly lines: readonly GoalLine[];
  /** Why it would have started a turn, had it one: one turn a look, whatever its reasons. */
  readonly turn: readonly GoalTurnReason[];
  /** One of its automations found something too soon after the last turn for that: a look once it may start one says so. */
  readonly found_waits?: true;
  /** Its pointer was written for another goal, or for automations it no longer has: the next turn plans again (§5.7). */
  readonly replan: boolean;
  /** What its owner refused in its automations since the last look, and whom or what it would have reached. */
  readonly refused: readonly { readonly text: string; readonly targets: readonly string[] }[];
  /** It is over, and why (§5.3). */
  readonly end?: Extract<GoalEndedWhy, 'reached' | 'date'>;
  /** The one message a day for the steps that have waited a day. */
  readonly remind?: { readonly count: number; readonly since: number };
}

export const goalDayText = (at: number, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'long' }).format(at);
/** A calendar day (YYYY-MM-DD) as its trail writes it: with its year, when that is not the one of `today`, or of the day it is
 *  said `beside`. */
export const goalDateText = (date: string, today: string, beside = today): string => {
  const year = date.slice(0, 4);
  return `${goalDayText(Date.parse(`${date}T00:00:00Z`), 'UTC')}${[today, beside].every((one) => one.startsWith(year)) ? '' : ` ${year}`}`;
};

const isRead = (reading: GoalReading): reading is Extract<GoalReading, { state: 'read' }> => reading.state === 'read';

/** Whether its number is to be read now (§5.2): once on each of the owner's days, and when, since the last try, a run that
 *  counts has ended (`endedAt`) or the records it is read from changed, whoever changed them (`moved`). One that could not
 *  be read is tried again on the next looks, a few times a day.
 *  ⛔ A new day's waits while it is `quiet`. Its pace is judged by the day of its last number, so read at midnight it fell
 *  behind at midnight, and the turn that started could ask its owner for a yes at 0:03. One read in the night for something
 *  that happened then is of the day before ({@link goalDayOf}), so the morning reads the new day's all the same. */
export const goalReadingDue = (goal: Goal, readings: readonly GoalReading[], now: number, timeZone: string,
  { endedAt, moved, quiet = () => false }: { readonly endedAt?: number | undefined; readonly moved?: boolean; readonly quiet?: GoalStill } = {}): boolean => {
  if (goal.number.kind === 'owner') return false;
  const since = goal.paced_from ?? goal.started_at ?? 0;
  const own = readings.filter((reading) => reading.at >= since);
  const last = own.reduce<GoalReading | undefined>((latest, reading) => (latest === undefined || reading.at > latest.at ? reading : latest), undefined);
  if (last === undefined || moved === true) return true;
  if (endedAt !== undefined && endedAt > last.at) return true;
  if (quiet(now) && own.some(isRead)) return false;
  const today = goalDayOf(now, timeZone, quiet);
  // No day of its goes further back, night and all.
  const tried = own.filter((reading) => now - reading.at < 2 * DAY && goalDayOf(reading.at, timeZone, quiet) === today);
  return tried.length === 0 || (!isRead(last) && tried.filter((reading) => !isRead(reading)).length < GOAL_READ_TRIES_A_DAY);
};

/** The readings to let go, by their times: a day that is over is told by its last number, so a goal of years stays a few
 *  hundred readings. Its first number and its latest reading stay, and its trail has every change of the number. */
export const supersededReadings = (readings: readonly GoalReading[], now: number, timeZone: string): number[] => {
  const today = assetDateAt(now, timeZone);
  const kept = new Set<number | undefined>([readings.find(isRead)?.at, readings.at(-1)?.at]);
  const days = new Map<string, number>();
  const past = readings.map((reading) => ({ reading, day: assetDateAt(reading.at, timeZone) })).filter(({ day }) => day !== today);
  for (const { reading, day } of past) if (isRead(reading)) days.set(day, reading.at);
  for (const at of days.values()) kept.add(at);
  return past.flatMap(({ reading }) => (kept.has(reading.at) ? [] : [reading.at]));
};

/** Since which day the owner's answer is due, for a number only they can give: the latest of the days they chose, or
 *  the goal's own last day, with no answer since. One they missed stays asked. */
export const goalAnswerDueSince = (goal: Goal, readings: readonly GoalReading[], now: number, timeZone: string): string | undefined => {
  if (goal.number.kind !== 'owner' || goal.state !== 'running') return undefined;
  const today = calendarDayMs(assetDateAt(now, timeZone))!; const last = calendarDayMs(goal.target_on)!;
  const started = calendarDayMs(assetDateAt(goal.paced_from ?? goal.started_at ?? now, timeZone))!;
  const answered = Math.max(started, ...readings.filter(isRead).map((reading) => calendarDayMs(assetDateAt(reading.at, timeZone))!));
  for (let day = today; day > answered; day -= DAY) {
    const weekday = new Date(day).getUTCDay();
    if (day === last || (day < last && goal.number.ask_on.includes(weekday === 0 ? 7 : weekday))) return new Date(day).toISOString().slice(0, 10);
  }
  return undefined;
};

/** Whether its date has passed and its last reading is still to come. The last day is the goal's to the end, so what
 *  counts is read the day after, or answered since that last day; past that one day, it ends with what it has. */
export const goalAwaitsLast = (goal: Goal, readings: readonly GoalReading[], now: number, timeZone: string): boolean => {
  const last = calendarDayMs(goal.target_on)!;
  const past = Math.round((calendarDayMs(assetDateAt(now, timeZone))! - last) / DAY);
  const counts = goal.number.kind === 'owner' ? last : last + DAY;
  return past === 1 && !readings.some((reading) => isRead(reading) && calendarDayMs(assetDateAt(reading.at, timeZone))! >= counts);
};

/** What its number is called: its recipe's label for it, the emails it counts, or the owner's question. */
export const goalMeasureText = (goal: Pick<Goal, 'number'>): string => (goal.number.kind === 'owner' ? goal.number.question : goal.number.measure);

/** Its number's name and what it is, as a sentence: "Still owed: from 3 to 2.", or after an owner's question as they
 *  wrote it, "How many have signed? From 2 to 3." */
const measured = (goal: Pick<Goal, 'number'>, what: string): string => {
  const name = goalMeasureText(goal);
  return /[?!.…]$/u.test(name) ? `${name} ${what.charAt(0).toUpperCase()}${what.slice(1)}` : `${name}: ${what}`;
};

/** How it ended, for its trail and its notice (§5.3). */
export const goalEndText = (goal: Goal, standing: GoalStanding, why: GoalEndedWhy): string => {
  const { now } = standing;
  const yesNo = goal.number.kind === 'owner' && goal.number.answer === 'yes_no';
  const at = now === undefined ? 'Its number was never read.' : yesNo ? measured(goal, now.value === 1 ? 'yes.' : 'not yet.')
    : measured(goal, `${goalAmountText(now.value, now.unit)}, and the goal was ${goalAmountText(goal.target.value, now.unit)}.`);
  return `${why === 'reached' ? 'Reached.' : why === 'date' ? 'Its date has passed.' : 'You ended it.'} ${at}${now?.not_counted === undefined ? '' : ` ${now.not_counted}`}`;
};

const steps = (count: number): string => (count === 1 ? '1 step' : `${String(count)} steps`);
const sentence = (text: string): string => (/[.!?…]$/u.test(text) ? text : `${text}.`);

const automationLines = (facts: GoalAutomationFacts, seen: GoalAutomationSeen, outcomes: GoalLookInput['outcomes']): GoalLine[] => {
  const lines: GoalLine[] = []; const automation = facts.key;
  const line = (text: string, would_start?: GoalTurnReason | 'later', kind: GoalEntryKind = 'automation'): void => {
    lines.push({ kind, text, automation, ...(would_start === 'later' ? { later: true } : would_start !== undefined ? { would_start } : {}) });
  };
  const name = `“${facts.name ?? seen.name}”`;
  if (facts.name === undefined) {
    if (seen.on) line(`${name} was deleted.`, 'switched_off');
  } else if (seen.on && !facts.on) {
    line(`${name} was switched off.${facts.stopped !== undefined ? ` ${sentence(facts.stopped)}` : ''}`, 'switched_off');
  } else {
    if (!seen.on && facts.on) line(`${name} is on again.`);
    if (facts.failing !== undefined && !seen.failing) line(`${name} failed: ${sentence(facts.failing)}`, 'failing');
    if (facts.failing === undefined && seen.failing && facts.on) {
      const left = facts.stuck.filter((one) => one.failed === true).length;
      if (left === 0) line(`${name} works again.`);
      else line(`${name} works again. ${left === 1 ? 'One thing' : `${String(left)} things`} it failed at ${left === 1 ? 'is' : 'are'} still stuck.`, 'stuck');
    }
  }
  // While it fails, or was switched off for it, what it failed at is the same news: its page lists it.
  const failing = facts.failing !== undefined || facts.stopped !== undefined;
  const stuck = facts.stuck.filter((one) => !seen.stuck.includes(one.id) && !(failing && one.failed === true));
  if (stuck.length === 1) line(`${name} got stuck: ${sentence(stuck[0]!.text)}`, 'stuck');
  if (stuck.length > 1) line(`${name} got stuck in ${String(stuck.length)} places.`, 'stuck');
  if (facts.stuck.length === 0 && seen.stuck.length > 0) line(`${name} is no longer stuck.`);
  if (facts.name !== undefined && facts.allowed?.some((one) => one.changed === true && seen.allowed?.includes(one.id) === true) === true) {
    line(`${name} changed, so it asks you again before the steps you had allowed.`, undefined, 'approval');
  }
  for (const [id, { text }] of Object.entries(seen.waiting)) {
    if (facts.waiting.some((wait) => wait.id === id)) continue;
    const became = outcomes[id] ?? { outcome: 'unknown' as const };
    const what = sentence(text);
    const note = 'note' in became && became.note !== undefined ? ` Your note: ${sentence(became.note)}` : '';
    // ⛔ LIVE, 2026-12-26: five turns in three days for a yes or a no to its automation, and all any of them did was to write
    // the owner's own answer on its page. The step is the automation's. Only what they wrote beside it is for the goal.
    const news = note === '' ? 'later' : 'answered';
    if (became.outcome === 'yes') line(`You said yes: ${what}${note}`, news, 'approval');
    else if (became.outcome === 'no') line(`You said no: ${what}${note}`, news, 'approval');
    else if (became.outcome === 'answered') line(`You answered “${became.answer}”: ${what}${note}`, news, 'approval');
    else if (became.outcome === 'expired') line(`Nobody answered in time, so it was not done: ${what}`, 'answered', 'approval');
    else if (became.outcome === 'replaced') line(`A newer one took its place: ${what}`, undefined, 'approval');
    else line(`It waits for you no more: ${what}`, undefined, 'approval');
  }
  const waits = facts.waiting.filter((wait) => !Object.hasOwn(seen.waiting, wait.id));
  if (waits.length === 1) line(`${name} waits for your yes: ${sentence(waits[0]!.text)}`, undefined, 'approval');
  if (waits.length > 1) line(`${name} waits for your yes on ${steps(waits.length)}.`, undefined, 'approval');
  return lines;
};

/** What one of them found since a look last said so. ⛔ Nothing of what was there when its owner let it start the goal's work: the
 *  turn that starts for that change has it in its record. */
const newlyFound = (facts: GoalAutomationFacts, seen: GoalAutomationSeen | undefined): readonly string[] =>
  (seen?.found === undefined ? [] : (facts.found ?? []).filter((id) => seen.found?.includes(id) !== true));

const numberLine = (input: GoalLookInput): GoalLine | undefined => {
  const { goal, reading } = input;
  if (reading === undefined) return undefined;
  const since = goal.paced_from ?? goal.started_at ?? 0;
  const before = input.readings.filter((one) => one.at < reading.at && one.at >= since).sort((a, b) => b.at - a.at);
  if (!isRead(reading)) {
    if (before[0] !== undefined && before[0].state === reading.state) return undefined;
    return { kind: 'number', text: reading.state === 'failed' ? `Its number could not be read: ${sentence(reading.why)}`
      : `Its number could not be read in full, so it does not count: ${sentence(reading.why)}` };
  }
  const last = before.find(isRead);
  if (goal.number.kind === 'owner' && goal.number.answer === 'yes_no') {
    return { kind: 'number', text: measured(goal, `you answered ${reading.value === 1 ? 'yes' : 'not yet'}.`) };
  }
  if (last === undefined) return { kind: 'number', text: measured(goal, `${goalAmountText(reading.value, reading.unit)}.`) };
  if (last.value !== reading.value) {
    // A number that moves waits for the next check, unless a yes could still set off what no longer holds: a reminder to a
    // client who has paid (live, 2026-12-22).
    return { kind: 'number', text: measured(goal, `from ${goalAmountText(last.value, last.unit)} to ${goalAmountText(reading.value, reading.unit)}.`),
      ...(cameAfterAll(goal, input.out_of_reach, last.value, reading.value) ? { would_start: 'came_after_all' as const }
        : (input.own?.waiting.length ?? 0) > 0 && reading.by !== 'owner' ? { would_start: 'moved' as const } : {}) };
  }
  return before[0] !== undefined && !isRead(before[0]) ? { kind: 'number', text: `Its number is read again: ${goalAmountText(reading.value, reading.unit)}.` } : undefined;
};

const standingLine = (input: GoalLookInput): GoalLine | undefined => {
  const { standing, watch } = input;
  const best = standing.at_best?.value;
  // Held to something else than at the last look, it neither fell behind nor caught up.
  if (standing.now === undefined || standing.kind === watch?.standing || (watch !== undefined && best !== watch.at_best)) return undefined;
  const { value, unit } = standing.now; const at = goalAmountText(value, unit);
  const even = standing.expected === undefined ? '' : `, and an even pace${best === undefined ? '' : ` to ${goalAmountText(best, unit)}`} would be at ${goalAmountText(standing.expected, unit)}`;
  if (standing.kind === 'behind') return { kind: 'standing', text: `Behind: it is at ${at}${even}.`, would_start: 'behind' };
  if (standing.kind === 'on_track' && watch?.standing === 'behind') return { kind: 'standing', text: `It caught up: it is at ${at}${even}.`, would_start: 'caught_up' };
  return undefined;
};

export const lookAtGoal = (input: GoalLookInput): GoalLookResult => {
  const { goal, watch, now, standing } = input;
  const lines: GoalLine[] = []; const turn = new Set<GoalTurnReason>();
  if (watch === undefined) turn.add('started');
  if (input.changed === true) turn.add('changed');
  // A turn that starts now has all they found in its record, so all of it is said. Else what came too soon waits for a later look.
  const says_found = input.for_turn === true || now - (watch?.found_at ?? 0) >= GOAL_FOUND_EVERY_MS; let found_waits = false;
  for (const facts of input.automations) {
    // One added since is taken as it is: only what happens from here on is news.
    const seen = watch?.automations[facts.key];
    if (seen === undefined) continue;
    lines.push(...automationLines(facts, seen, input.outcomes));
    const found = newlyFound(facts, seen).length;
    if (found > 0 && !says_found) found_waits = true;
    else if (found > 0) {
      lines.push({ kind: 'automation', automation: facts.key, would_start: 'found',
        text: `“${facts.name ?? seen.name}” found something${found === 1 ? '' : ` in ${String(found)} runs`}.` });
    }
  }
  const number = numberLine(input);
  if (number !== undefined) lines.push(number);
  const stands = standingLine(input);
  if (stands !== undefined) lines.push(stands);
  lines.push(...input.own?.lines ?? []);
  for (const reason of input.own?.reasons ?? []) turn.add(reason);
  if (input.reading?.state === 'read' && input.reading.by === 'owner' && watch !== undefined) turn.add('answered');
  for (const line of lines) if (line.would_start !== undefined) turn.add(line.would_start);

  const over = standing.kind === 'reached' ? 'reached' as const
    : standing.days_left === 0 && input.awaits_last !== true ? 'date' as const : undefined;
  // Its owner hears of its end as it ends. Until then nothing more is decided for it.
  const end = input.quiet === true ? undefined : over;
  // Once its last day is over it only waits for its last number, and nothing a check could find changes that any more.
  if (watch !== undefined && turn.size === 0 && over === undefined && standing.days_left > 0 && input.quiet !== true && now >= watch.check_at) {
    turn.add('check');
    const until = input.pointer?.next === 'wait' ? input.pointer.until : undefined;
    lines.push({ kind: 'check', would_start: 'check', text: until === undefined ? 'A week with nothing to decide. It still looks every hour.'
      : `It waited until ${goalDayText(until, input.time_zone)}, and now looks again.` });
  }
  // An answer that waits for its next turn waits until the next morning at the longest, and not at all on the goal's last day,
  // which has no next morning. A goal that only watches has no turn to take it up in.
  const morning = goalMorningAfter(now, input.time_zone);
  const answers_by = goal.work === undefined ? undefined
    : watch?.answers_by ?? (!lines.some((line) => line.later === true) ? undefined : assetDateAt(morning, input.time_zone) > goal.target_on ? now : morning);
  if (answers_by !== undefined && now >= answers_by && over === undefined && input.quiet !== true) turn.add('answered');

  const waiting = [...input.automations.flatMap((facts) => facts.waiting), ...input.own?.waiting ?? []];
  const late = waiting.filter((wait) => now - wait.since >= GOAL_REMIND_AFTER_MS);
  const today = assetDateAt(now, input.time_zone);
  const remind = over === undefined && input.quiet !== true && late.length > 0 && watch?.reminded_on !== today
    ? { count: waiting.length, since: Math.min(...late.map((wait) => wait.since)) } : undefined;

  const reasons = over !== undefined && end === undefined ? [] : [...turn];
  const reminded_on = remind !== undefined ? today : watch?.reminded_on;
  const records = input.records ?? watch?.records;
  const allowed = (facts: GoalAutomationFacts): Pick<GoalAutomationSeen, 'allowed'> => {
    const counts = facts.allowed?.filter((one) => one.changed !== true).map((one) => one.id) ?? watch?.automations[facts.key]?.allowed;
    return counts === undefined || counts.length === 0 ? {} : { allowed: counts };
  };
  const found_at = turn.has('found') && input.for_turn !== true ? now : watch?.found_at;
  const found = (facts: GoalAutomationFacts): Pick<GoalAutomationSeen, 'found'> => {
    if (facts.found === undefined) return {};
    const before = watch?.automations[facts.key]?.found;
    // What was said stays said, also once a turn has read it, and while it cannot be read.
    return { found: before !== undefined && !says_found ? before : [...new Set([...facts.found, ...before ?? []])].slice(0, FOUND_SAID_KEPT) };
  };
  return {
    watch: {
      looked_at: now,
      automations: Object.fromEntries(input.automations.map((facts): [string, GoalAutomationSeen] => [facts.key, {
        name: facts.name ?? watch?.automations[facts.key]?.name ?? '', on: facts.name !== undefined && facts.on,
        ...(facts.name === undefined ? { gone: true as const } : {}),
        failing: facts.failing !== undefined, stuck: facts.stuck.map((one) => one.id),
        waiting: Object.fromEntries(facts.waiting.map((wait) => [wait.id, { text: wait.text, ask_id: wait.ask_id, since: wait.since,
          ...(wait.targets !== undefined && wait.targets.length > 0 ? { targets: wait.targets } : {}) }])),
        ...allowed(facts), ...found(facts),
      }])),
      standing: standing.kind, ...(standing.at_best?.value !== undefined ? { at_best: standing.at_best.value } : {}),
      check_at: reasons.length > 0 || watch === undefined ? now + GOAL_CHECK_EVERY_MS : watch.check_at,
      ...(answers_by === undefined || reasons.length > 0 || input.for_turn === true ? {} : { answers_by }),
      ...(reminded_on !== undefined ? { reminded_on } : {}), ...(records !== undefined ? { records } : {}), ...(found_at !== undefined ? { found_at } : {}),
      turns: [...(watch?.turns ?? []), ...(reasons.length > 0 ? [{ at: now, reasons }] : [])].slice(-TURNS_KEPT),
    },
    lines: lines.map(({ later: _later, ...line }) => line), turn: reasons, ...(found_waits ? { found_waits } : {}),
    replan: input.changed === true || input.automations.some((facts) => facts.name === undefined && (watch?.automations[facts.key]?.name ?? '') !== ''
      && watch?.automations[facts.key]?.gone !== true),
    refused: Object.values(watch?.automations ?? {}).flatMap((seen) => Object.entries(seen.waiting))
      .flatMap(([id, { text, targets }]) => (input.outcomes[id]?.outcome === 'no' && targets !== undefined ? [{ text, targets }] : [])),
    ...(end !== undefined ? { end } : {}),
    ...(remind !== undefined ? { remind } : {}),
  };
};

/** The reminder's words: one message with all that wait, not one for each. */
export const goalRemindText = (remind: { readonly count: number; readonly since: number }, timeZone: string): string =>
  remind.count === 1 ? `1 step waits for your yes, since ${goalDayText(remind.since, timeZone)}.`
    : `${String(remind.count)} steps wait for your yes, the oldest since ${goalDayText(remind.since, timeZone)}.`;
