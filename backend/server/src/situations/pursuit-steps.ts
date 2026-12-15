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
import { assetDateAt, calendarDayMs, nextPursuitDay, PURSUIT_DAYS, type PursuitDay } from '@recued/contracts';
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

/** A pursuit the suggestions read: when the owner last did it (a session or a progress entered, ms), if ever, and how many
 *  days its How often waits after that or after its last offer. */
export interface StepCandidate {
  readonly id: string;
  readonly last_done?: number;
  readonly every_days: number;
  /** 2026-12-05 — its Days of week (`pursuitDays`): a step comes only on one of them. Every day when absent. */
  readonly days?: readonly PursuitDay[];
  /** 2026-12-06 (D-342 §38) — the sessions and finished tasks of its whole tree (the pursuit at its top and every pursuit
   *  under that) in the last {@link STEP_BALANCE_DAYS} days. Of those due the same morning, the tree worked on least goes
   *  first, then the one left longest. 0 when absent. */
  readonly load?: number;
  /** 2026-12-06 (D-342 §39) — the day (ms) of the nearest milestone in its tree within {@link MILESTONE_URGENT_DAYS}:
   *  such pursuits come first, the nearest milestone first, before the tree worked on least. */
  readonly urgent_on?: number;
  /** 2026-12-11 (D-342 §54; the owner: "deal with this in the list of order", of "a pursuit and one of its parts can both
   *  get a step the same morning") — the parts under it whose work counts as work on it (`pursuitPartsCounted`, §34): of
   *  a pursuit and such a part, a morning offers a step to one. None when absent. */
  readonly counted_parts?: readonly string[];
}

/** The start of the owner's day an instant falls on (`calendarDayMs` of its date on `timeZone`'s clock). */
export const pursuitDayMs = (instant: number, timeZone: string): number => calendarDayMs(assetDateAt(instant, timeZone)) ?? instant;
/** The day a pursuit was last done or last offered a step, whichever was later (`pursuitDayMs`); never either, never. */
const lastOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string): number =>
  Math.max(candidate.last_done !== undefined ? pursuitDayMs(candidate.last_done, timeZone) : -Infinity,
    offered !== undefined ? pursuitDayMs(offered, timeZone) : -Infinity);
/** 2026-11-30 — the first day a pursuit's next step may come (`pursuitDayMs`): its How often after the later of the day
 *  it was last done and the day it was last offered one (`offered`, ms). One never done nor offered may have one any day
 *  (`-Infinity`). The morning's offer and the pursuit's page both read it, so the page says what the morning will do. */
export const stepDueOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string): number =>
  lastOn(candidate, offered, timeZone) + candidate.every_days * DAY;
/** 2026-12-05 (the owner: "is it better to use weekday range instead, eg: mon-fri, fri-sat?") — the day from today on
 *  (`pursuitDayMs`) a pursuit's next step comes: the later of today and the day its How often is up ({@link stepDueOn}),
 *  and from that day on, the first of its Days of week. The morning offers one only on that day, and the pursuit's page
 *  names it, so the page says what the morning will do. */
export const stepComesOn = (candidate: StepCandidate, offered: number | undefined, timeZone: string, now: number): number => {
  const from = Math.max(pursuitDayMs(now, timeZone), stepDueOn(candidate, offered, timeZone));
  return calendarDayMs(nextPursuitDay(candidate.days ?? PURSUIT_DAYS, new Date(from).toISOString().slice(0, 10))) ?? from;
};

/** Two words the same for a step's line: equal as `telling` stems them, or one a longer form of the other when both are
 *  long enough to tell anything by ("meditat" in "meditation"). Only here: linking a record keeps to equal words. */
const sameWord = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));
/** 2026-12-01 — whether suggestions that went out carry a step on a pursuit: a line that names it by a word of its own
 *  name ("- Piano practice at 11:00" for Learn piano, "- Meditation at 08:00" for Meditate daily; the words `namedIn`
 *  tells things apart by), or that says how many days since it was last done, as its mark said (`days_since`: "8 days
 *  since your last session"). 2026-12-12 (D-342 §57): a line that gives it at its time ({@link stepLineIn}). */
export const stepNamedIn = (text: string, name: string, days_since?: number, others: readonly string[] = []): boolean =>
  stepLineIn(text, name, days_since, others) !== undefined;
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
/** 2026-12-06 (D-342 §36) — the line of `text` that gives a pursuit's step (`stepNamedIn` is whether there is one).
 *  2026-12-12 (D-342 §57; the owner: "the role of recued is to be the glue, and leave the decisions to the model &
 *  user") — the model chooses which marked step fits the day, or none, so a line counts only when it GIVES the step: it
 *  has the step's time of day ({@link stepTimeIn}), and the clause ending at that time names the pursuit
 *  ({@link stepHead}), or the line says the day count its mark gave and that clause names no other marked pursuit
 *  (`others`, their names: two last done the same day share a count). Before, any line naming the pursuit counted. Over
 *  the 135 answers replayed for §57 it read all 215 steps given, and recorded 6 pursuits left out as given. 3 were put
 *  off by name ("Leave climbing for another day to let your body recover."). 3 were named by "back" or "into", as Get
 *  back into climbing was by "consider turning the 15:00 strength session into light mobility" and by "… to get back
 *  into it". "Your body is running low", "half an hour of scales" and "Run through your pieces" name Run a half
 *  marathon the same way. Read this way: 215 of 215, none recorded wrongly. ⚠ A step given with no time of its own is
 *  read as left out, so it comes again the next morning: "Today is a good day for an easy recovery jog, 20–30 minutes
 *  at a relaxed pace … Free from 09:45", the day after a race, 1 of the 27 marked steps in 14 saved seasons (the other
 *  26 read as before). */
export const stepLineIn = (text: string, name: string, days_since?: number, others: readonly string[] = []): string | undefined => {
  const days = days_since !== undefined && days_since >= 2 ? new RegExp(`(?<![\\p{N}])${String(days_since)}\\s*-?\\s*days?\\b`, 'iu') : undefined;
  return text.split('\n').map((line) => line.trim()).find((line) => {
    const time = stepTimeIn(line);
    if (time === null) return false;
    const head = stepHead(line, time);
    return lineNamesPursuit(head, name) || (days !== undefined && days.test(line) && !others.some((other) => lineNamesPursuit(head, other)));
  });
};
/** 2026-12-06 (D-342 §36) — the longest step line kept. */
export const STEP_LINE_CHARS = 240;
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
   *  stands). */
  settle(text: string, name: (id: string) => string | undefined, from: number, to: number): StepOfferSettled[];
  /** 2026-12-06 (D-342 §36; the owner: "No answer isn't a no. That suggestion can come back.") — the step the suggestions
   *  that went out last gave a pursuit, in their words (`line`), and when it was taken (`at`, ms). */
  lastGiven(id: string): { at: number; line: string } | undefined;
}

export const createPursuitStepOffers = (db: Database.Database): PursuitStepOffers => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_offers (asset_id TEXT PRIMARY KEY, offered_at INTEGER NOT NULL)');
  // 2026-12-01 — each pursuit's latest offer until its suggestions settle it: when it was taken, the offer it replaced
  // (`prior_at`, to go back to when the step was left out), the day count its mark gave, and whether the offer before it
  // was left out too (`missed`: read and written until 2026-12-12, D-342 §57; the column stays for the databases that
  // have it).
  db.exec(`CREATE TABLE IF NOT EXISTS pursuit_step_holds (asset_id TEXT PRIMARY KEY, held_at INTEGER NOT NULL, prior_at INTEGER,
    days_since INTEGER, missed INTEGER NOT NULL DEFAULT 0, settled INTEGER NOT NULL DEFAULT 0)`);
  const all = db.prepare('SELECT asset_id, offered_at FROM pursuit_step_offers');
  const one = db.prepare('SELECT offered_at FROM pursuit_step_offers WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_step_offers (asset_id, offered_at) VALUES (?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET offered_at=excluded.offered_at`);
  const hold = db.prepare(`INSERT INTO pursuit_step_holds (asset_id, held_at, prior_at, days_since) VALUES (?, ?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET held_at=excluded.held_at, prior_at=excluded.prior_at, days_since=excluded.days_since, settled=0`);
  const unsettled = db.prepare('SELECT asset_id, held_at, prior_at, days_since FROM pursuit_step_holds WHERE settled=0 AND held_at>=? AND held_at<=?');
  const settled = db.prepare('UPDATE pursuit_step_holds SET settled=1 WHERE asset_id=? AND held_at=?');
  // 2026-12-06 (D-342 §36) — each pursuit's last step given, in the line that gave it.
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_step_lines (asset_id TEXT PRIMARY KEY, held_at INTEGER NOT NULL, line TEXT NOT NULL)');
  const gave = db.prepare(`INSERT INTO pursuit_step_lines (asset_id, held_at, line) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET held_at=excluded.held_at, line=excluded.line`);
  const given = db.prepare('SELECT held_at, line FROM pursuit_step_lines WHERE asset_id=?');
  // Back to the offer before it, only while the offer is still this one.
  const restore = db.prepare('UPDATE pursuit_step_offers SET offered_at=? WHERE asset_id=? AND offered_at=?');
  const drop = db.prepare('DELETE FROM pursuit_step_offers WHERE asset_id=? AND offered_at=?');
  /** What a read at `at` gets: the pursuits held for the run that took them, or else up to `most` of those due today, in
   *  the order a morning takes them (`fresh`: to record as offered). 2026-12-12 (D-342 §64) — one rule for the take and
   *  the peek. */
  const choose = (candidates: readonly StepCandidate[], at: number, timeZone: string, most: number):
    { held: string[] } | { fresh: StepCandidate[]; offered: ReadonlyMap<string, number>; today: number } => {
    const offered = new Map((all.all() as Array<{ asset_id: string; offered_at: number }>).map((row) => [row.asset_id, row.offered_at]));
    // The run that took offers reads again: the same pursuits, in the order taken, while they are still among them.
    const held = [...offered].filter(([, offered_at]) => at - offered_at < STEP_OFFER_HOLD_MS).sort((a, b) => a[1] - b[1]);
    if (held.length > 0) return { held: held.map(([id]) => id).filter((id) => candidates.some((candidate) => candidate.id === id)).slice(0, most) };
    const today = pursuitDayMs(at, timeZone);
    // The ones left longest first: by the day each was last done or last asked about, whichever was later.
    const last = (candidate: StepCandidate): number => lastOn(candidate, offered.get(candidate.id), timeZone);
    const ordered = candidates.filter((candidate) => stepComesOn(candidate, offered.get(candidate.id), timeZone, at) === today)
      // 2026-12-06 (D-342 §38) — the tree worked on least first: a pursuit with five parts takes no more of the mornings
      //   than one standing alone; then the one left longest.
      // 2026-12-06 (D-342 §39) — a tree with a milestone near goes before them all, the nearest first.
      .sort((a, b) => (a.urgent_on ?? Infinity) - (b.urgent_on ?? Infinity) || (a.load ?? 0) - (b.load ?? 0) || last(a) - last(b)
        || a.id.localeCompare(b.id));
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
    return { fresh: chosen, offered, today };
  };
  const takeUpTo = (candidates: readonly StepCandidate[], at: number, timeZone: string, most: number): string[] => db.transaction((): string[] => {
    const choice = choose(candidates, at, timeZone, most);
    if ('held' in choice) return choice.held;
    choice.fresh.forEach((candidate, k) => {
      const days_since = candidate.last_done !== undefined ? Math.round((choice.today - pursuitDayMs(candidate.last_done, timeZone)) / DAY) : null;
      hold.run(candidate.id, at + k, choice.offered.get(candidate.id) ?? null, days_since);
      save.run(candidate.id, at + k);
    });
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
    settle: (text, name, from, to) => db.transaction((): StepOfferSettled[] => {
      const rows = unsettled.all(from, to) as Array<{ asset_id: string; held_at: number; prior_at: number | null; days_since: number | null }>;
      const names = new Map(rows.map((row) => [row.asset_id, name(row.asset_id)] as const));
      return rows.map((row): StepOfferSettled => {
        const named = names.get(row.asset_id);
        // The run's other marked pursuits: a day count they share is theirs in a line whose step clause names one.
        const others = rows.flatMap((other) => {
          const otherName = names.get(other.asset_id);
          return other.asset_id !== row.asset_id && otherName !== undefined ? [otherName] : [];
        });
        const line = named === undefined ? undefined : stepLineIn(text, named, row.days_since ?? undefined, others);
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
        return { id: row.asset_id, outcome: 'again' };
      });
    })(),
  };
};
