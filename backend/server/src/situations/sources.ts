import { setImmediate } from 'node:timers/promises';
import {
  assetDateAt, assetServiceDueReason, calendarDayMs, dueSpan, eventSpanIn, evaluateAssetRuleClock, getMailFactBuiltinType, nextAnnualDate, occasionNextDate, occasionTimeOn, occasionWaitingForNext, isDateOnlyDue, contactExcludedFromProactive, isContactAnnualDate,
  shiftAssetDate, type Asset, type ContactRecord, type MailFactThing, type Occasion, type SituationFact, type SituationPlace, type SituationQuery, type SituationRef, type SituationResult, type Sphere,
  type WorkEntity, type AssetReading, type BodyGoal, type BodyGoalProgress, isAssetDate, pursuitIsMilestone,
  MILESTONE_URGENT_DAYS, readBodyGoal, dueDayIso } from '@recued/contracts';
import { pursuitTargetNumber } from './asset-types.js';
import { ASSET_TABLE, BOOKING_TABLE, COMMITMENT_TABLE, NOTE_TABLE, TASK_TABLE, type WorkEntityStore } from '../storage/work-entity-store.js';
import { createAssetOccurrenceStore } from '../storage/asset-occurrence-store.js';
import { createPursuitMilestoneReviews, milestoneCandidate, milestoneIdeaWithoutDay, pursuitFirstProgress } from './pursuit-milestones.js';
import { pursuitPausedUntil } from './pursuit-pause.js';
import { pursuitLastDone, pursuitMilestoneFacts, pursuitNoDays, pursuitPartsCounted, pursuitSessions, pursuitStepScale } from './pursuit-schedule.js';
import { createPursuitDateChecks } from './pursuit-evening-asks.js';
import { createPursuitStepOffers, pursuitDayMs, STEP_BALANCE_DAYS, stepAfterBreak, STEPS_A_MORNING, stepsBetween,
  type StepCandidate, type StepScale } from './pursuit-steps.js';
import { createPursuitPaceOffers, paceOfferSignature, pursuitPace, type PursuitPaceInput, pursuitTargetDone,
  pursuitWholeOn } from './pursuit-pace.js';
import { createAssetClockStore } from '../storage/asset-clock-store.js';
import { assetsLentOut, openAssetLoan } from '../storage/asset-loan-store.js';
import type { ReminderStore } from '../storage/reminder-store.js';
import type { MailFactStore } from '../storage/mail-fact-store.js';
import type { ContactStore } from '../storage/contact-store.js';
import type { CalendarCollectionTable, CalendarRowSnapshot } from '../collections/calendar/calendar-table.js';
import type Database from 'better-sqlite3';
import { SituationScanBoundError, situationText, type SituationSource, type SituationSourceIndex } from './query.js';
import { situationSourceReadOp } from './event-visibility.js';
import { createTripDetailsStore, tripFromSource } from '../storage/trip-details-store.js';
import { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { createProactiveProposalStore } from '../storage/proactive-proposal-store.js';
import { declaredOccasionId } from './declared-occasions.js';
/** D-407 slice 2 — the kind of an occasion's "When is the next one?" item. Today asks it in a section of its own. */
export const OCCASION_NEXT_KIND = 'occasion_next';
/** 2026-12-05 — the most bigger pursuits a pursuit's `part_of` names: a lifelong one, a degree, a year, a course. */
export const PURSUIT_PART_OF_MAX = 4;
import { assetRuleTimings, isTravelDocument, isVisa } from './asset-rule-timing.js';
import { situationAssetDetails } from './asset-details.js';
import { bodyGoalProgress } from './body-goals.js';
import { bodyAsksEasy, bodyRangeStates, bodyRangeStateTitle } from './body-range-states.js';
import { rememberAssetDetailsRead } from './asset-projection-provenance.js';
import { placeCountry } from './country-place.js';
import { ruleStatement } from './rule-titles.js';
import { bookingInviteUid, occasionOwningEvent, occasionOwningInvite } from './occasion-calendar-sync.js';
import { ASSET_LOAN_KIND, ASSET_SEARCH_TERMS, BODY_CLASS_ID, BODY_RANGES_SETTING, PURSUIT_CLASS_ID, PURSUIT_HOW_OFTEN_DAYS, pursuitCadence, pursuitDays, pursuitMilestoneIdeas, pursuitPauseLiftedAt } from '@recued/contracts';
import { assetSearchTermsFromJson, readAssetTypeSearchTerms } from '../asset-search-terms.js';

const PAGE = 500;
const DATED: Record<string, string> = { bill: 'due_at', statement: 'due_at', shipment: 'expected_at', reservation: 'starts_at' };
const BOUND = 20_000;
const DAY = 86_400_000;
/** A day's weekday as a model reads it beside the date ("Sat" for 2026-11-28). */
const weekdayOf = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
/** The last instant a read lists tasks by their due day, as the day's own: a day after the last day it reads (a day's due
 *  starts at local midnight, up to a day from its stored instant), the overdue too; none for a chat message
 *  (`prefetch`), which keeps only what it names. 2026-12-23 (D-342 §96) — a pursuit's open tasks are those after it. */
const tasksListedTo = (query: SituationQuery): number | undefined => query.surface === 'prefetch' ? undefined
  : (typeof query.time === 'number' ? query.time : query.time.to) + DAY;
/** A pursuit's recorded day carries what was recorded in the owner's words: each record's title, at
 *  most this long, and at most this many a day (D-343 slice 5, amended 2026-11-30). */
const RECORDED_TITLE_CHARS = 80;
/** 2026-12-22 (D-342 §39 amended again) — and while a date is near (its own or a milestone's in its tree), this long:
 *  what it still needs is often after the first 80 ("…wrote the whole personal statement in one go: w…"). */
const RECORDED_NEAR_TITLE_CHARS = 300;
const RECORDED_TITLES_A_DAY = 3;
/** 2026-12-23 (D-342 §96) — the most open tasks with a due day a listed pursuit carries for the morning. */
export const PURSUIT_OPEN_TASKS_MAX = 3;
/** 2026-12-23 (D-342 §97) — the most of the owner's dated tasks ahead the morning's read lists (`tasks_ahead`), and how
 *  many days off at most: as near as a milestone counts near ({@link MILESTONE_URGENT_DAYS}). */
export const TASKS_AHEAD_MAX = 3;
export const TASKS_AHEAD_DAYS = MILESTONE_URGENT_DAYS;
/** 2026-12-06 (D-342 §36) — the most days of a pursuit's records the morning reads, whatever their age; the episodes read to
 *  find them and its noes; how far back a no stays its answer; and the most noes read. */
export const RECORDED_DAYS_MAX = 10;
const RECORDED_EPISODES_READ = 500;
export const RECORDED_SAID_NO_DAYS = 365;
const RECORDED_SAID_NO_MAX = 10;
const tagged = <K extends WorkEntity['_kind'], T>(kind: K, row: T | null): (T & { _kind: K }) | null => row ? { _kind: kind, ...row } : null;
const fact = (ref: SituationRef, title: string, kind: string, updated_at: number): SituationFact => ({
  ref, title, kind, updated_at, basis: 'declared', people: [], subjects: [], related: [],
  evidence: [{ ...ref }], consequence: 'routine',
});
const timeOf = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return calendarDayMs(value) ?? undefined;
  if (!/^\d{4}-\d{2}-\d{2}T/u.test(value) || calendarDayMs(value.slice(0, 10)) === null) return undefined;
  const at = Date.parse(value); return Number.isFinite(at) ? at : undefined;
};
export interface SituationSourcesDeps {
  db: Database.Database;
  work: WorkEntityStore;
  reminders: ReminderStore;
  mailFacts?: MailFactStore;
  contacts?: ContactStore;
  calendars: () => ReadonlyArray<{ slug: string; table: Pick<CalendarCollectionTable, 'listSnapshots' | 'getByRecordId' | 'situationLines'> }>;
  timeZone: () => string;
  now?: () => number;
  /** A resolved place identity from the owner's aliases or a geocoder; the
   * fallback is an exact normalized label, never an invented city. */
  place?: (value: string) => SituationPlace | undefined;
  sphere?: (ref: SituationRef, source_key: string) => Sphere | undefined;
  /** D-339 slice 15 — a Body reading's days in Records (`asset-reading-days.ts`), as Yours reads them, so
   *  a body goal's progress here is the one its page shows. Absent: the reading's own history. */
  readingDays?(asset: Asset, field: string, limit: number, since: number): ReadonlyArray<AssetReading & { day: string }> | undefined;
}
/** 2026-12-25 — what each source brings to a question about a day, in words for a model (`SituationSource.covers`). Each
 *  says what its reader below leaves out: a finished task, a kept promise, a closed booking and a reminder already sent are
 *  in no read, so a day gone by must not read as if they were looked for. A note is on no day and an episode is put
 *  together from the rest, so neither is named. ⛔ Nor pursuits: one has no rule (D-342 ruling 3), so its target date is in
 *  no read but the suggestions' own (`include_pursuits`). ⚠ Model-facing — `chat-prompt-optimization-log.md`. */
const COVERS: Readonly<Record<string, string>> = {
  calendar: 'calendar events', task: 'open tasks', reminder: 'reminders still to come', commitment: 'open promises',
  booking: 'open bookings', contact: 'birthdays and anniversaries', occasion: 'other occasions',
  asset: 'renewals, expiries and other dates of what the owner holds, lent things due back, and pursuits\' target days', mail_fact: 'bills, deliveries and reservations from email',
};
/** D-339 slice 17 — a range state holds while it holds: re-read each time, it has no end of its own. */
const RANGE_STATE_OPEN_END = 8.64e15;
/** The last day a date on file can name. A question with an open end reaches past it. */
const LAST_DATE = Date.parse('9999-12-31');
export const buildSituationSources = (deps: SituationSourcesDeps): SituationSource[] => {
  const now = deps.now ?? Date.now;
  const occurrences = createAssetOccurrenceStore(deps.db);
  const clocks = createAssetClockStore(deps.db);
  const trips = createTripDetailsStore(deps.db);
  const proposals = createProactiveProposalStore(deps.db);
  const history = createProactiveHistoryStore(deps.db, proposals);
  // D-407 slice 4c — an occasion's own event names its occasion, so the two are one situation, one line in Today.
  const ownerOf = occasionOwningEvent(deps.db);
  // D-407 slice 5 (§10.2, U2) — the booking an emailed invite made joins the occasion holding the invite's event.
  const ownerOfInvite = occasionOwningInvite(deps.db);
  /** D-343 slice 5 (§5) — the days of the last week, on the owner's clock, that they recorded doing or
   * skipping a pursuit, newest first, as its weekday and date ("Thu 2026-11-05"); a day with both is
   * done. None recorded: nothing, since a day they did not record is unknown, never one they missed. */
  /** D-339 slice 15 — a body goal's progress from its Body, for the pursuit's details. A Body that cannot
   *  be read leaves the goal showing what it keeps. */
  const goalProgressOf = (pursuit: Asset) => (goal: BodyGoal): BodyGoalProgress | undefined => {
    try {
      const body = deps.work.readAsset(goal.asset_id);
      return bodyGoalProgress(pursuit, goal, body, (field, limit, since) => (body ? deps.readingDays?.(body, field, limit, since) : undefined)
        ?? deps.work.assetReadingHistory(goal.asset_id, field, limit, since), now(), deps.timeZone());
    } catch { return undefined; }
  };
  // 2026-11-30 — which pursuit, if any, this morning's suggestions look at for a milestone (`pursuit-milestones.ts`), and
  //   which they offer a step on (`pursuit-steps.ts`).
  const milestones = createPursuitMilestoneReviews(deps.db);
  const steps = createPursuitStepOffers(deps.db);
  // 2026-12-16 (D-342 §84 slice 4) — the evening that asked whether a date still stands, by the pursuit or milestone it is
  //   the date of: two noes before it end that date's last weeks no more.
  const dateChecks = createPursuitDateChecks(deps.db);
  // 2026-12-07 (D-342 §42) — and, of a far-behind pursuit, whether this morning offers a smaller goal (`pursuit-pace.ts`).
  const paceOffers = createPursuitPaceOffers(deps.db);
  /** 2026-11-30 (the owner: "100 lessons in two years would be nice") — a pursuit's first progress on file. */
  const firstProgress = (asset: Asset): AssetReading | undefined => pursuitFirstProgress(deps.work, asset);
  /** When the owner last did a pursuit: its newest session recorded done, or the progress they last entered, on it or on a
   *  part counted in it (2026-12-05, `pursuitPartsCounted`), or a task for either they marked done (2026-12-06). */
  const lastDone = (asset: Asset): number | undefined => pursuitLastDone((scope, limit) => history.listedEpisodes(scope, limit), asset,
    (id) => deps.work.listAssetChildren(id), (ids) => deps.work.listPursuitTasks(ids));
  /** D-343 slice 5 — what the owner recorded of a pursuit, for the morning. 2026-12-06 (D-342 §36; the owner: "so how should
   *  a refusal be part of it, recorded and shown as it? (along with reason if have)", then "yes go ahead") — the latest
   *  {@link RECORDED_DAYS_MAX} days they recorded doing or skipping it, whatever their age (was: the last week), each in
   *  their words with their reason when they gave one; the tasks for it they finished (§35) as days they did it; every no
   *  they gave it in the last {@link RECORDED_SAID_NO_DAYS} days, with why (`said_no`); and the step a morning last gave
   *  it, when nothing came of it from that day (`no_answer`). */
  const recordedDays = (id: string, liftedAt?: number, near = false): SituationFact['recorded'] => {
    const zone = deps.timeZone(); const today = assetDateAt(now(), zone);
    const yearAgo = shiftAssetDate(today, { amount: RECORDED_SAID_NO_DAYS, unit: 'days' }, -1);
    const most = near ? RECORDED_NEAR_TITLE_CHARS : RECORDED_TITLE_CHARS;
    const words = (text: string): string => {
      const said = text.trim().replace(/\s+/gu, ' ');
      return said.length > most ? `${said.slice(0, most - 1)}…` : said;
    };
    const withReason = (title: string, reason?: string): string => (reason?.trim() ? `${words(title)} (${words(reason)})` : words(title));
    // Each day's outcome, and what the owner recorded for it in their own words.
    const days = new Map<string, { outcome: 'done' | 'skipped'; titles: string[] }>();
    const add = (day: string, outcome: 'done' | 'skipped', said: string) => {
      const seen = days.get(day);
      // A day with a record of each is a day it was done, in the words of what was done.
      if (seen === undefined || (seen.outcome === 'skipped' && outcome === 'done')) days.set(day, { outcome, titles: said ? [said] : [] });
      else if (seen.outcome === outcome && said && !seen.titles.includes(said) && seen.titles.length < RECORDED_TITLES_A_DAY) seen.titles.push(said);
    };
    const saidNo: Array<[string, string]> = [];
    // Newest first.
    for (const episode of history.listedEpisodes({ subject: { collection: 'asset', id } }, RECORDED_EPISODES_READ)) {
      const day = assetDateAt(episode.when.from, zone);
      // 2026-12-08 (D-342 §51) — a no until a day says the day.
      // 2026-12-11 (D-342 §52) — and one the owner brought back before that day is a no as any other: its day, still to
      //   come, would read as a pursuit still paused.
      const until = episode.until && !(liftedAt !== undefined && episode.updated_at <= liftedAt) ? `, until ${episode.until}` : '';
      if (episode.declined === true) { if (day >= yearAgo) saidNo.push([day, `${withReason(episode.title, episode.reason)}${until}`]); continue; }
      add(day, episode.outcome === 'skipped' ? 'skipped' : 'done', withReason(episode.title, episode.reason));
    }
    // 2026-12-06 (D-342 §35) — a task for it the owner finished is a day they did it, in the task's words.
    for (const task of deps.work.listPursuitTasks([id])) {
      if (task.done && task.completed_at !== undefined && task.pursuit_ids?.includes(id)) add(assetDateAt(task.completed_at, zone), 'done', `${words(task.title)} (a task)`);
    }
    // The step a morning last gave it, when nothing was recorded or finished for it from that day: not a no, and it can come
    // back, but the run that gave it keeps nothing of it.
    const given = steps.lastGiven(id); const givenOn = given ? assetDateAt(given.at, zone) : undefined;
    const answered = givenOn !== undefined && ([...days.keys()].some((day) => day >= givenOn) || saidNo.some(([day]) => day >= givenOn));
    const noAnswer = given && givenOn !== undefined && givenOn < today && !answered ? [`${weekdayOf(givenOn)} ${givenOn}: ${given.line}`] : [];
    const newest = [...days].sort(([a], [b]) => b.localeCompare(a)).slice(0, RECORDED_DAYS_MAX);
    if (!newest.length && !saidNo.length && !noAnswer.length) return undefined;
    // 2026-11-30 (the season drive) — the day alone let a model take a pursuit's Where I am for what was
    // done: "after yesterday's 12 km long run" when the owner had recorded an easy 6 km. Their words go too.
    const label = (day: string, titles: readonly string[]): string =>
      `${weekdayOf(day)} ${day}${titles.length ? `: ${titles.join('; ')}` : ''}`;
    return { done: newest.flatMap(([day, seen]) => seen.outcome === 'done' ? [label(day, seen.titles)] : []),
      skipped: newest.flatMap(([day, seen]) => seen.outcome === 'skipped' ? [label(day, seen.titles)] : []),
      ...(saidNo.length ? { said_no: saidNo.slice(0, RECORDED_SAID_NO_MAX).map(([day, said]) => label(day, [said])) } : {}),
      ...(noAnswer.length ? { no_answer: noAnswer } : {}) };
  };
  /** A task's title as the morning reads it, on a pursuit (§96) or ahead (§97): its words, to `recorded`'s length. */
  const taskTitle = (text: string): string => {
    const said = text.trim().replace(/\s+/gu, ' ');
    return said.length > RECORDED_TITLE_CHARS ? `${said.slice(0, RECORDED_TITLE_CHARS - 1)}…` : said;
  };
  /** 2026-12-23 (D-342 §96; the owner chose "Fix it, rerun part 1") — a pursuit's open tasks with a due day, for the
   *  morning: those after the day's own (`tasksListedTo`), the soonest first, at most {@link PURSUIT_OPEN_TASKS_MAX},
   *  each by its title, its due day and the days left to it on the owner's clock. Case 1's year 3 made the first-year
   *  essay a task for its pursuit, due 5 March: no morning read it until five days after. */
  const pursuitOpenTasks = (id: string, after: number | undefined): NonNullable<SituationFact['open_tasks']> => {
    const zone = deps.timeZone(); const today = calendarDayMs(assetDateAt(now(), zone)) ?? 0;
    return deps.work.listPursuitTasks([id]).flatMap((task) => !task.done && task.deleted_at == null && task.due_at !== undefined
      && task.pursuit_ids?.includes(id) === true && (after === undefined || task.due_at > after)
      ? [{ task, due: dueDayIso(task.due_at) ?? assetDateAt(task.due_at, zone) }] : [])
      .sort((a, b) => a.due.localeCompare(b.due) || a.task.created_at - b.task.created_at || a.task.id.localeCompare(b.task.id))
      .slice(0, PURSUIT_OPEN_TASKS_MAX)
      .map(({ task, due }) => ({ title: taskTitle(task.title), due, days_left: Math.round(((calendarDayMs(due) ?? today) - today) / DAY) }));
  };
  /** 2026-12-23 (D-342 §97; the owner chose "Mornings see all dated tasks") — the owner's open tasks with a due day after
   *  the day's own (`tasksListedTo`) and at most {@link TASKS_AHEAD_DAYS} days off, for none of the pursuits the read lists
   *  (a listed one carries its own, §96), the soonest first, at most {@link TASKS_AHEAD_MAX}. In case 1's year 3 the close
   *  made the first-year essay a task twice in three, due 5 March, for no pursuit: no morning read it. */
  type TaskAhead = NonNullable<SituationResult['tasks_ahead']>[number] & { ref: SituationRef };
  const tasksAhead = (query: SituationQuery, listed: ReadonlySet<string>): TaskAhead[] => {
    const after = tasksListedTo(query); if (after === undefined) return [];
    const zone = deps.timeZone(); const today = calendarDayMs(assetDateAt(now(), zone)) ?? 0;
    return openIds('task', 'due_at>? AND due_at<?', after, today + (TASKS_AHEAD_DAYS + 2) * DAY).flatMap((id) => {
      const task = readOpen('task', id);
      if (task?._kind !== 'task' || task.due_at === undefined || task.pursuit_ids?.some((each) => listed.has(each)) === true) return [];
      const due = dueDayIso(task.due_at) ?? assetDateAt(task.due_at, zone);
      const days_left = Math.round(((calendarDayMs(due) ?? today) - today) / DAY);
      return days_left <= TASKS_AHEAD_DAYS ? [{ task, due, days_left }] : [];
    }).sort((a, b) => a.due.localeCompare(b.due) || a.task.created_at - b.task.created_at || a.task.id.localeCompare(b.task.id))
      .slice(0, TASKS_AHEAD_MAX)
      .map(({ task, due, days_left }) => ({ ref: { collection: 'task', id: task.id }, title: taskTitle(task.title), due, days_left }));
  };
  const place = (value: string | undefined): SituationPlace | undefined => value?.trim()
    ? deps.place?.(value) ?? { key: `label:${value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en')}`, name: value.trim() } : undefined;
  const scope = (item: SituationFact, source_key: string, own?: Sphere): SituationFact => {
    const sphere = deps.sphere?.(item.ref, source_key) ?? own; return sphere ? { ...item, sphere } : item;
  };
  const span = (date: number) => { const due = dueSpan(date, deps.timeZone()); return { from: due.start, to: due.end }; };
  /** Who has a lent thing. One the owner keeps out of what Recued brings up, or who is no longer on file, is not named. */
  const borrowerOf = (id: string): { id: string; name: string } | undefined => {
    const contact = deps.contacts?.getByContactIdResolved(id) ?? deps.contacts?.get(id);
    return contact && !contactExcludedFromProactive(contact) ? { id, name: contact.name ?? contact.email } : undefined;
  };
  /** Chat's own block (`prefetch`) takes in every line that has a word of the message, and "back" is an everyday word. */
  const loanTitle = (query: SituationQuery, thing: string, borrower?: string): string => query.surface === 'prefetch'
    ? `Lent ${borrower === undefined ? 'out' : `to ${borrower}`} · ${thing}` : `Due back${borrower === undefined ? '' : ` from ${borrower}`} · ${thing}`;
  // §6.3 — a place names an item by its resolved key, or a chat message by the
  // resolved name's every word. Each distinct label resolves once per read.
  const placeNamed = (query: SituationQuery): ((label: unknown) => boolean) | null => {
    const mentions = query.surface === 'prefetch' && Boolean(query.text?.trim());
    if (!query.place && !mentions) return null;
    const text = situationText(query); const seen = new Map<string, boolean>();
    return label => {
      if (typeof label !== 'string' || !label.trim()) return false;
      let hit = seen.get(label);
      if (hit === undefined) { const resolved = place(label)!; hit = query.place?.key === resolved.key || mentions && text.place(resolved.name); seen.set(label, hit); }
      return hit;
    };
  };
  const check = async (count: number, signal?: AbortSignal): Promise<void> => {
    if (count > BOUND) throw new SituationScanBoundError('Situation source exceeds its scan bound');
    await setImmediate(); signal?.throwIfAborted();
  };
  // Only open rows are read: a long history of done tasks or closed obligations
  // never counts against the bound, and the facts below drop them anyway.
  const OPEN = { task: { task_filter: { completion: 'open', due: { kind: 'all' }, sort: 'default' } },
    commitment: { commitment_lifecycle_states: ['pending'] }, booking: { booking_lifecycle_states: ['pending', 'confirmed'] }, note: {} } as const;
  const rowsOf = async (kind: 'task' | 'note' | 'commitment' | 'booking', signal?: AbortSignal): Promise<WorkEntity[]> => {
    const rows: WorkEntity[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = deps.work.listByKind(kind, { limit: PAGE, offset, sync_states: ['live', 'stale_unreachable'], ...OPEN[kind] });
      rows.push(...page); await check(rows.length, signal); if (page.length < PAGE) break;
    }
    return rows;
  };
  const source = (collection: string, read: SituationSource['read'], grant_collection?: string): SituationSource => ({
    id: collection, collection, verb_op: situationSourceReadOp(collection)!, ...(grant_collection ? { grant_collection } : {}), read,
    ...(COVERS[collection] !== undefined ? { covers: COVERS[collection] } : {}),
  });
  const workFacts = (rows: WorkEntity[], query: SituationQuery): SituationFact[] => {
    // Only commitments carry questions, so the other work sources skip the read.
    const questions = new Set(rows.some(row => row._kind === 'commitment') ? occurrences.questionCommitments() : []);
    // Read once for the rows, when an occasion's commitment first needs them.
    let suppressions: ReturnType<typeof proposals.suppressions> | undefined;
    return rows.flatMap(row => {
      const ref = { collection: row._kind, id: row.id };
      let item: SituationFact;
      if (row._kind === 'task') {
        if (row.done) return [];
        item = fact(ref, row.title, 'task', row.updated_at);
        if (row.due_at !== undefined) { item.when = span(row.due_at); item.act_by = item.when.from; if (isDateOnlyDue(row.due_at)) item.when_day = assetDateAt(row.due_at, 'UTC'); }
        if (row.parent_project_id) item.subjects.push({ collection: 'project', id: row.parent_project_id });
        if (row.assigned_contact_id) item.people.push(row.assigned_contact_id);
      } else if (row._kind === 'commitment') {
        if (row.lifecycle_state !== 'pending') return [];
        const occurrenceId = row.source_extension_blob?.occurrence_id;
        const occurrence = typeof occurrenceId === 'string' ? occurrences.get(occurrenceId) : null;
        if (occurrence?.subject_kind === 'occasion') {
          const occasion = history.occasion(occurrence.asset_id); const date = calendarDayMs(occurrence.cycle);
          if (!occasion || date === null || occasion.source_active === false || occasion.people.some(id => {
            const contact = deps.contacts?.getByContactIdResolved(id) ?? deps.contacts?.get(id); return contact && contactExcludedFromProactive(contact);
          }) || history.suppressed({ ...occasion, when: span(date) }, suppressions ??= proposals.suppressions())) return [];
        }
        if (questions.has(row.id) && ['today', 'digest', 'push'].includes(query.surface ?? 'tool')) return [];
        item = fact(ref, row.statement, 'commitment', row.updated_at);
        if (row.promised_for_at !== undefined) { item.when = span(row.promised_for_at); item.act_by = item.when.from; if (isDateOnlyDue(row.promised_for_at)) item.when_day = assetDateAt(row.promised_for_at, 'UTC'); }
        if (questions.has(row.id)) { item.missing = true; item.act_by = row.created_at; }
        if (row.counterparty_contact_id) item.people.push(row.counterparty_contact_id);
      } else if (row._kind === 'booking') {
        if (!['pending', 'confirmed'].includes(row.lifecycle_state)) return [];
        item = fact(ref, row.title, 'booking', row.updated_at);
        if (row.slot_start_at !== undefined && row.slot_end_at !== undefined) {
          item.when = { from: row.slot_start_at, to: row.slot_end_at }; item.act_by = row.slot_start_at; item.valid_until = row.slot_end_at;
        }
        if (row.counterparty_contact_id) item.people.push(row.counterparty_contact_id);
        // D-407 slice 5 (U2) — one appointment with the occasion that holds the same invite's event.
        const invite = bookingInviteUid(row.source_extension_blob);
        const inviteOwner = invite === undefined ? undefined : ownerOfInvite(invite);
        if (inviteOwner) item.subjects.push({ collection: 'occasion', id: inviteOwner });
        item.trip = trips.get(ref) ?? tripFromSource(ref, row.source_extension_blob);
        if (item.trip?.travellers.length) item.people = item.trip.travellers;
      } else if (row._kind === 'note') {
        item = fact(ref, row.title ?? row.body.slice(0, 200), 'note', row.updated_at);
        item.people = [...row.related_contact_ids];
        item.related = row.related_project_ids.map(id => ({ collection: 'project', id }));
      } else return [];
      return [scope(item, `work:${row.source_id}`)];
    });
  };
  // §6.3 — open rows by id, through the same filters as the pages above.
  type WorkKind = 'task' | 'note' | 'commitment' | 'booking';
  const LIVE = `deleted_at IS NULL AND sync_state IN ('live','stale_unreachable')`;
  const OPEN_SQL: Record<WorkKind, string> = { task: `done=0 AND ${LIVE}`, note: LIVE,
    commitment: `lifecycle_state='pending' AND ${LIVE}`, booking: `lifecycle_state IN ('pending','confirmed') AND ${LIVE}` };
  const TABLE: Record<WorkKind, string> = { task: TASK_TABLE, note: NOTE_TABLE, commitment: COMMITMENT_TABLE, booking: BOOKING_TABLE };
  const openIds = (kind: WorkKind, where: string, ...params: unknown[]): string[] =>
    (deps.db.prepare(`SELECT id FROM ${TABLE[kind]} WHERE ${OPEN_SQL[kind]} AND (${where})`).all(...params) as { id: string }[]).map(row => row.id);
  const readOpen = (kind: WorkKind, id: string): WorkEntity | null => {
    const row: WorkEntity | null = kind === 'task' ? tagged('task', deps.work.readTask(id)) : kind === 'note' ? tagged('note', deps.work.readNote(id))
      : kind === 'commitment' ? tagged('commitment', deps.work.readCommitment(id)) : tagged('booking', deps.work.readBooking(id));
    if (!row || row.deleted_at != null || !['live', 'stale_unreachable'].includes(row.sync_state)) return null;
    if (row._kind === 'task' && row.done || row._kind === 'commitment' && row.lifecycle_state !== 'pending'
      || row._kind === 'booking' && !['pending', 'confirmed'].includes(row.lifecycle_state)) return null;
    return row;
  };
  const ids = (refs: readonly SituationRef[], collection: string): string => JSON.stringify([...new Set(refs.filter(ref => ref.collection === collection).map(ref => ref.id))]);
  const IN = (column: string) => `${column} IN (SELECT value FROM json_each(?))`;
  const TITLE: Record<WorkKind, string> = { task: 'title', note: 'title,substr(body,1,200) AS head', commitment: 'statement AS title', booking: 'title' };
  const titled = (kind: WorkKind, query: SituationQuery): string[] => {
    if (!query.text?.trim()) return [];
    const text = situationText(query);
    return (deps.db.prepare(`SELECT id,${TITLE[kind]} FROM ${TABLE[kind]} WHERE ${OPEN_SQL[kind]}`).all() as Array<{ id: string; title: string | null; head?: string | null }>)
      .filter(row => text.title(row.title ?? (kind === 'note' ? (row.head ?? '').slice(0, 200) : ''))).map(row => row.id);
  };
  const workIndex = (kind: WorkKind): SituationSourceIndex => ({
    seed: (query, people) => {
      const window = typeof query.time === 'number' ? { from: query.time, to: query.time } : query.time;
      const persons = JSON.stringify([...people]);
      const found = new Set([...(query.subjects ?? []).filter(ref => ref.collection === kind).map(ref => ref.id), ...titled(kind, query)]);
      const add = (where: string, ...params: unknown[]): void => { for (const id of openIds(kind, where, ...params)) found.add(id); };
      if (query.changed_since !== undefined) add('updated_at>?', query.changed_since);
      // A day's due starts at local midnight, up to a day from its stored instant.
      // A chat message keeps only what it names, so it seeds nothing by date.
      const timed = query.surface !== 'prefetch'; const tasksTo = tasksListedTo(query);
      if (kind === 'task') { if (tasksTo !== undefined) add('due_at<=?', tasksTo); add(IN('assigned_contact_id'), persons); add(IN('parent_project_id'), ids(query.subjects ?? [], 'project')); }
      else if (kind === 'note') add(`EXISTS (SELECT 1 FROM json_each(related_contact_ids) WHERE ${IN('value')})`, persons);
      else if (kind === 'commitment') {
        add(IN('counterparty_contact_id'), persons);
        if (timed) { add('promised_for_at<=?', window.to + DAY); for (const id of occurrences.questionCommitments()) found.add(id); }
      } else { if (timed) add('slot_start_at<=?', window.to); add(IN('counterparty_contact_id'), persons); }
      return found;
    },
    find: ({ refs, subjects, related }) => {
      const found = new Set(refs.filter(ref => ref.collection === kind).map(ref => ref.id));
      if (kind === 'task') for (const id of openIds(kind, IN('parent_project_id'), ids(subjects, 'project'))) found.add(id);
      if (kind === 'note') for (const id of openIds(kind, `EXISTS (SELECT 1 FROM json_each(related_project_ids) WHERE ${IN('value')})`, ids(related, 'project'))) found.add(id);
      return found;
    },
    // A booking is a trip by its own fields (`tripFromSource`) or by details the owner gave.
    ...(kind === 'booking' ? { relations: () => [...trips.subjects('booking'), ...openIds(kind, `CASE WHEN json_valid(source_extension_blob) THEN
      json_type(source_extension_blob,'$.trip') IS NOT NULL OR json_type(source_extension_blob,'$.destination_country') IS NOT NULL
      OR json_extract(source_extension_blob,'$.is_trip')=1 OR json_extract(source_extension_blob,'$.kind') IN ('lodging','transport')
      OR (json_extract(source_extension_blob,'$.fact_type')='reservation' AND json_extract(source_extension_blob,'$.reservation_kind') IN ('lodging','transport'))
      ELSE 0 END`)] } : {}),
  });
  const sources: SituationSource[] = (['task', 'note', 'commitment', 'booking'] as const).map(kind => ({
    ...source(kind, async (query, signal, _context, only) => workFacts(only ? [...only].flatMap(id => readOpen(kind, id) ?? []) : await rowsOf(kind, signal), query)),
    index: workIndex(kind), ...(kind === 'task' ? { ahead: tasksAhead } : {}) }));
  const pendingReminders = deps.db.prepare("SELECT reminder_id FROM reminders WHERE state='pending' AND (at<=? OR updated_at>?)");
  const reminderTexts = deps.db.prepare("SELECT reminder_id,text FROM reminders WHERE state='pending'");
  sources.push({ ...source('reminder', (_query, _signal, _context, only) => (only ? [...only].flatMap(id => deps.reminders.get(id) ?? []).filter(row => row.state === 'pending')
    : deps.reminders.listPending(20_000)).filter(row => !row.clock).map(row => {
    const item = fact({ collection: 'reminder', id: row.reminder_id }, row.text, 'reminder', row.updated_at);
    item.when = { from: row.at, to: row.at }; item.act_by = row.at; return scope(item, 'reminders');
  })), index: {
    seed: query => {
      const text = situationText(query);
      return [...(query.subjects ?? []).filter(ref => ref.collection === 'reminder').map(ref => ref.id),
        ...(pendingReminders.all(query.surface === 'prefetch' ? -8.64e15 : typeof query.time === 'number' ? query.time : query.time.to,
          query.changed_since ?? 8.64e15) as { reminder_id: string }[]).map(row => row.reminder_id),
        ...(query.text?.trim() ? (reminderTexts.all() as { reminder_id: string; text: string }[]).filter(row => text.title(row.text)).map(row => row.reminder_id) : [])];
    },
    find: ({ refs }) => refs.filter(ref => ref.collection === 'reminder').map(ref => ref.id),
  } });
  const occasions = source('occasion', async (query, signal, context, only) => {
    const result: SituationFact[] = [];
    const start = typeof query.time === 'number' ? query.time : query.time.from;
    const today = assetDateAt(start, deps.timeZone());
    // Once for the pass, not once for each occasion.
    const suppressions = proposals.suppressions();
    const add = (occasion: Occasion): void => {
      if (occasion.muted || occasion.source_active === false || occasion.people.some(id => {
        const contact = deps.contacts?.getByContactIdResolved(id) ?? deps.contacts?.get(id); return contact && contactExcludedFromProactive(contact);
      })) return;
      // D-407 slice 2 — one that comes back whenever the last one says, past and with no next date: asked "When is the
      // next one?" on each day read until it is answered. Its privacy is the occasion's (`privateRecord`).
      const waiting = occasionWaitingForNext(occasion, today);
      if (waiting !== undefined) {
        const next = fact({ collection: 'occasion', id: occasion.id, field: 'next' }, `When is the next one? · ${occasion.title}`, OCCASION_NEXT_KIND, occasion.updated_at);
        next.when = span(calendarDayMs(today)!); next.when_day = today; next.act_by = next.when.from;
        next.subjects = [{ collection: 'occasion', id: occasion.id }]; next.people = occasion.people; next.place = occasion.where;
        next.evidence = [{ collection: 'occasion', id: occasion.id }];
        result.push(scope(next, `occasion:${occasion.id}`, occasion.sphere));
        return;
      }
      const on = occasionNextDate(occasion, today); if (!on) return;
      const when = span(calendarDayMs(on)!);
      if (history.suppressed({ ...occasion, when }, suppressions)) return;
      // A persisted source-derived date never bypasses the original source's
      // own verb/data grants when the private occasion store is granted.
      if (occasion.source) {
        const access = situationSourceAccess(occasion.source.collection);
        if (!access || !context?.grants.isVerbOpGranted(access.verb_op) || !context.grants.isCollectionReadGranted(access.collection)) return;
      }
      const ref = { collection: 'occasion', id: occasion.id };
      for (const rule of occasion.rules.filter(rule => rule.enabled && !rule.muted)) {
        const clock = evaluateAssetRuleClock({ status: 'active', dates: { next_on: on }, readings: {}, observations: {} }, rule, { now: now(), timeZone: deps.timeZone() });
        const row = occurrences.byOccasion(occasion.id).find(row => row.rule_id === rule.id && row.cycle === on && Boolean(row.commitment_id) === (rule.reaction.occurrence === 'action'));
        const canReadCommitment = context?.grants.isVerbOpGranted('core.work-entity.read') && context.grants.isCollectionReadGranted('commitment');
        const commitment = row?.commitment_id && canReadCommitment ? deps.work.readCommitment(row.commitment_id) : null;
        if (commitment && commitment.lifecycle_state !== 'pending') continue;
        const item = fact({ ...ref, field: `rules.${rule.id}` }, rule.reaction.occurrence === 'action' ? ruleStatement(rule, occasion.title) : occasion.title,
          'occasion', occasion.updated_at);
        item.subjects = [ref]; item.people = occasion.people; item.place = occasion.where; item.consequence = rule.consequence;
        // A trip the owner repeats has its country as its place. Egress aliases a place,
        // so the country is also given as the trip's destination, which it leaves readable.
        const country = placeCountry(occasion.where);
        if (country) item.trip = { subject: ref, travellers: [], destination_country: country };
        item.evidence = [{ ...ref, field: `rules.${rule.id}` }, ...(occasion.source ? [occasion.source] : [])];
        if (clock.due_on) {
          // D-407 slice 2 (Q2) — on its own day, one with a time of day is at that time ("10:30 Dr. Lee"), for an hour.
          const at = clock.due_on === on ? occasionTimeOn(occasion, on) : undefined;
          if (at !== undefined) item.when = { from: at, to: at + 3_600_000 };
          else { item.when = span(calendarDayMs(clock.due_on)!); item.when_day = clock.due_on; }
        }
        if (clock.act_by) item.act_by = span(calendarDayMs(clock.act_by)!).from;
        if (commitment && context?.grants.isVerbOpGranted('core.work-entity.read') && context.grants.isCollectionReadGranted('commitment')) item.represents = { collection: 'commitment', id: commitment.id };
        else if (rule.id === 'date' && occasion.source) item.represents = occasion.source;
        result.push(scope(item, `occasion:${occasion.id}`, occasion.sphere));
      }
    };
    if (only) {
      for (const id of only) { const occasion = history.occasion(id); if (occasion) add(occasion); }
      await check(result.length, signal);
    } else for (let cursor = ''; ;) {
      const page = history.walkOccasions(cursor, PAGE); if (!page.length) break;
      for (const occasion of page) add(occasion);
      cursor = page.at(-1)!.id; await check(result.length, signal);
    }
    return result;
  });
  const everyOccasion = function* (): Generator<Occasion> {
    for (let cursor = ''; ;) {
      const page = history.walkOccasions(cursor, PAGE); if (!page.length) return;
      yield* page; cursor = page.at(-1)!.id;
    }
  };
  // §6.3 — what a window holds turns on each occasion's next date and its rules'
  // lead times, so every surface but a chat message reads them all. A message keeps
  // only what it names (`query.ts`): the occasions it names by a person, a title word
  // or a place, the trips a travel check relates, and what a kept fact points at.
  // Read whole, 300 birthdays took 76 of a prefetch's 88 ms on a fast machine.
  occasions.index = {
    seed: (query, people) => {
      if (query.surface !== 'prefetch') return 'all';
      const text = situationText(query); const said = Boolean(query.text?.trim());
      const ids = new Set((query.subjects ?? []).filter(ref => ref.collection === 'occasion').map(ref => ref.id));
      for (const occasion of everyOccasion()) {
        if (occasion.people.some(id => people.has(id))
          || said && [occasion.title, ...occasion.rules.map(rule => ruleStatement(rule, occasion.title))].some(title => text.title(title))
          || occasion.where && (query.place?.key === occasion.where.key || said && text.place(occasion.where.name))) ids.add(occasion.id);
      }
      return ids;
    },
    // A trip the owner repeats is a trip for a travel check whatever the window.
    relations: () => [...everyOccasion()].filter(occasion => placeCountry(occasion.where)).map(occasion => occasion.id),
    find: ({ refs, subjects }) => [...refs, ...subjects].filter(ref => ref.collection === 'occasion').map(ref => ref.id),
    // A clock stands for the commitment its occurrence opened, or for the record its date came from.
    representedBy: refs => {
      const ids = new Set(refs.flatMap(ref => {
        const row = ref.collection === 'commitment' ? occurrences.byCommitment(ref.id) : null;
        return row?.subject_kind === 'occasion' ? [row.asset_id] : [];
      }));
      const records = new Set(refs.filter(ref => ref.collection !== 'commitment').map(ref => JSON.stringify([ref.collection, ref.id])));
      if (records.size) for (const occasion of everyOccasion()) {
        if (occasion.source && records.has(JSON.stringify([occasion.source.collection, occasion.source.id]))) ids.add(occasion.id);
      }
      return ids;
    },
  };
  sources.push(occasions);
  const linked = () => Boolean(deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='asset_identity_links'").get());
  const identities = (id: string): string[] => linked() ? (deps.db.prepare('SELECT left_id,right_id FROM asset_identity_links WHERE left_id=? OR right_id=?')
    .all(id, id) as { left_id: string; right_id: string }[]).map(row => row.left_id === id ? row.right_id : row.left_id) : [];
  const assets = source('asset', async (query, signal, context, only) => {
    const result: SituationFact[] = [];
    // 2026-11-30 — the read that lists pursuits (the suggestions' own run) offers at most one for a milestone review,
    //   and one a step. A private one only when the run names private items: the suggestions leave it out otherwise,
    //   and the offer would go to a pursuit nothing may be said of.
    const offerable = query.include_pursuits !== true ? [] : (pursuits.all(PURSUIT_CLASS_ID) as { id: string }[])
      .flatMap((row) => { const asset = deps.work.readAsset(row.id);
        return asset && (asset.settings.sensitive !== true || query.pursuits_name_private === true) ? [asset] : []; });
    const lastDoneOf = new Map(offerable.map((asset) => [asset.id, lastDone(asset)]));
    // 2026-12-08 (D-342 §51; the owner: "go with the chat slice and dated pause") — a pursuit the owner said no to until a
    //   day: no step and no milestone idea until then (`pursuitPausedUntil`).
    const pausedOf = new Map(offerable.map((asset): [string, string | undefined] => {
      const zone = deps.timeZone(); const done = lastDoneOf.get(asset.id);
      return [asset.id, pursuitPausedUntil(history.listedEpisodes({ subject: { collection: 'asset', id: asset.id } }, RECORDED_EPISODES_READ),
        assetDateAt(now(), zone), (at) => assetDateAt(at, zone), done !== undefined ? assetDateAt(done, zone) : undefined,
        pursuitPauseLiftedAt(asset.settings))];
    }));
    // 2026-12-06 (D-342 §39) — a milestone is a date on a path: no idea of its own, and no step.
    // 2026-12-08 (D-342 §47) — nor one whose Milestone ideas the owner turned off.
    // 2026-12-12 (D-342 §64) — a peek (`peekPursuitSteps`) marks the steps this read would and takes nothing: no review, no
    //   step offered, no smaller goal. It asks only whether a step is due.
    const peek = context?.peekPursuitSteps === true;
    // 2026-12-16 (D-342 §84; the owner: "yes go ahead") — what moves a pursuit's steps off their floor: its milestones
    //   ahead, its own date, and where it stands against its number (`pursuitStepScale`), as its page and the evening
    //   read them. 2026-12-21 (D-342 §95) — read once a pursuit, for its step, its break, its milestone idea's and its
    //   step's size.
    const scales = new Map<string, StepScale | undefined>();
    const scaleOf = (asset: Asset): StepScale | undefined => {
      if (scales.has(asset.id)) return scales.get(asset.id);
      const last_done = lastDoneOf.get(asset.id); const at = now();
      const zone = deps.timeZone(); const progress = deps.work.assetReadingHistory(asset.id, 'progress', 10_000);
      const pace = pursuitPace(asset, { history: progress, ...(last_done !== undefined ? { lastDone: last_done } : {}),
        now: at, timeZone: zone, unjudged: true });
      const target_on = typeof asset.dates.target_on === 'string' ? asset.dates.target_on : undefined;
      // 2026-12-16 (D-342 §84 slice 4) — less a date two noes running ended the last weeks of, as the evening reads it.
      const scale = pursuitStepScale(asset, { parts: (id) => deps.work.listAssetChildren(id), ...(pace ? { pace } : {}),
        target_reached: pursuitTargetDone(asset, progress, pursuitDayMs(at, zone)),
        date_since: steps.dateSince(asset.id, target_on, pursuitDayMs(asset.created_at, zone), pursuitDayMs(at, zone)),
        noes: pursuitNoDays((scope, limit) => history.listedEpisodes(scope, limit), asset, zone),
        ...(last_done !== undefined ? { last_done } : {}),
        checked: (of) => {
          const check = dateChecks.asked(of);
          return check ? calendarDayMs(check.day) ?? undefined : undefined;
        },
        now: at, time_zone: zone });
      scales.set(asset.id, scale);
      return scale;
    };
    // Each pursuit offered a step's rhythm, as the morning took it, and the steps it brings from one day to another.
    const stepCandidates = new Map<string, StepCandidate>();
    const stepsOf = (id: string): Pick<PursuitPaceInput, 'steps'> => {
      const candidate = stepCandidates.get(id);
      return candidate !== undefined ? { steps: (from, to, apart) => stepsBetween(candidate, from, to, apart) } : {};
    };
    /** 2026-12-24 (D-342 §102) — what is on record done for a pursuit offered a step, and what makes a break for it. */
    const sessionsOf = (asset: Asset): Pick<PursuitPaceInput, 'sessions' | 'isBreak'> => {
      const candidate = stepCandidates.get(asset.id);
      return candidate === undefined ? {} : { isBreak: (last, next) => stepAfterBreak(candidate, last, next),
        sessions: pursuitSessions((scope, limit) => history.listedEpisodes(scope, limit), asset, deps.timeZone(),
          (id) => deps.work.listAssetChildren(id), (ids) => deps.work.listPursuitTasks(ids)) };
    };
    const review = query.include_pursuits === true && !peek ? milestones.take(offerable.flatMap((asset) => {
      if (pursuitIsMilestone(asset) || !pursuitMilestoneIdeas(asset.settings) || pausedOf.get(asset.id) !== undefined) return [];
      // 2026-12-06 (D-342 §40) — its age, from the first sign of it: when it was made, or its first progress if earlier (one
      //   brought in with years of lessons is no week old). The first idea comes a week after that.
      // 2026-12-16 (D-342 §84 slice 3) — and what its next idea waits for: a few weeks of sessions, no milestone ahead on its
      //   path, one set or taken since its last idea, and no break (`pursuitMilestoneFacts`).
      const last_done = lastDoneOf.get(asset.id); const last_idea = milestones.lastIdea(asset.id);
      // 2026-12-21 (D-342 §95) — and, on one that comes up, its step scale, for its break as its step reads it.
      const scale = pursuitCadence(asset.settings) !== undefined ? scaleOf(asset) : undefined;
      const facts = pursuitMilestoneFacts(asset, { episodes: (scope, limit) => history.listedEpisodes(scope, limit),
        parts: (id) => deps.work.listAssetChildren(id), tasks: (ids) => deps.work.listPursuitTasks(ids),
        progress: (id) => deps.work.assetReadingHistory(id, 'progress', 100), ...(last_done !== undefined ? { last_done } : {}),
        ...(last_idea !== undefined ? { last_idea_at: last_idea.said_at } : {}),
        ...(scale !== undefined ? { scale } : {}), now: now(), time_zone: deps.timeZone() });
      const candidate = milestoneCandidate(asset, Math.min(asset.created_at, firstProgress(asset)?.as_of ?? asset.created_at), (day) => calendarDayMs(day) ?? undefined,
        last_done, facts);
      return candidate ? [candidate] : [];
    }), now()) : undefined;
    // Each after its own How often (weekly when unset), in days on the owner's clock; 2026-12-05, on one of its Days of week.
    // 2026-12-05 (the owner: "go ahead add and after item 5") — up to two a morning, the ones left longest first.
    // 2026-12-06 (D-342 §38; the owner: "if [law, guitar] -> history of [law, guitar] -> law is too much lately, guitar win
    //   this time?") — and of those, the tree worked on least these two weeks first: each part of "Become a lawyer" has its
    //   own How often, so the tree could fill the mornings while "Learn guitar", standing alone, waited its turn.
    const since = now() - STEP_BALANCE_DAYS * DAY;
    /** Each pursuit's tree: the pursuit at its top, through pursuits only, and every pursuit under it, each once,
     *  whatever its status or setting (the owner's time, not what a run may name). */
    const trees = new Map<string, Asset[]>();
    const treeOf = (asset: Asset): { top: string; members: Asset[] } => {
      let top = asset; const climbed = new Set([asset.id]);
      for (let id = asset.belongs_to; id && !climbed.has(id);) {
        climbed.add(id);
        const parent = deps.work.readAsset(id);
        if (!parent || parent.class_id !== PURSUIT_CLASS_ID || parent.deleted_at != null) break;
        top = parent; id = parent.belongs_to;
      }
      const known = trees.get(top.id); if (known) return { top: top.id, members: known };
      const members = [top]; const next = [top.id];
      while (next.length > 0) {
        for (const part of deps.work.listAssetChildren(next.shift()!)) {
          if (part.class_id === PURSUIT_CLASS_ID && !members.some((member) => member.id === part.id)) { members.push(part); next.push(part.id); }
        }
      }
      trees.set(top.id, members);
      return { top: top.id, members };
    };
    const loads = new Map<string, number>();
    const loadOf = (asset: Asset): number => {
      const { top, members } = treeOf(asset);
      const known = loads.get(top); if (known !== undefined) return known;
      const tree = members.map((member) => member.id);
      const sessions = new Set<string>();
      for (const id of tree) {
        for (const episode of history.listedEpisodes({ subject: { collection: 'asset', id } }, 200)) {
          if (episode.outcome !== 'skipped' && episode.when.from >= since) sessions.add(episode.id);
        }
      }
      const tasks = deps.work.listPursuitTasks(tree).filter((task) => task.done && task.completed_at !== undefined && task.completed_at >= since).length;
      const load = sessions.size + tasks; loads.set(top, load);
      return load;
    };
    // 2026-12-06 (D-342 §39; the owner: "yes go ahead") — the day of the nearest milestone still ahead in a pursuit's tree,
    //   within MILESTONE_URGENT_DAYS: the steps toward it come first.
    const today = calendarDayMs(assetDateAt(now(), deps.timeZone())) ?? now();
    const urgentOf = (asset: Asset): number | undefined => {
      const days = treeOf(asset).members.flatMap((member) => {
        if (!pursuitIsMilestone(member) || member.deleted_at != null || !['active', 'lent'].includes(member.status)) return [];
        const on = typeof member.dates.target_on === 'string' ? calendarDayMs(member.dates.target_on) : null;
        return on !== null && on !== undefined && on >= today && on - today <= MILESTONE_URGENT_DAYS * DAY ? [on] : [];
      });
      return days.length > 0 ? Math.min(...days) : undefined;
    };
    // 2026-12-22 (D-342 §39 amended again; the owner chose "Near date first") — its own date, within
    //   MILESTONE_URGENT_DAYS and still ahead: the date it is to be done by, not a checkpoint on its path.
    const ownNearOf = (asset: Asset): number | undefined => {
      const on = typeof asset.dates.target_on === 'string' ? calendarDayMs(asset.dates.target_on) : null;
      return on !== null && on !== undefined && on >= today && on - today <= MILESTONE_URGENT_DAYS * DAY
        ? on : undefined;
    };
    // 2026-12-22 (D-342 §39 amended a third time; the owner chose "Fix day-before step") — its own date today or
    //   tomorrow, and not before the first day the run lists (a "tomorrow" Agenda's), for one with no number to
    //   reach: a race's day is the race, not a date to have it done by.
    const firstDay = calendarDayMs(assetDateAt(typeof query.time === 'number' ? query.time : query.time.from,
      deps.timeZone())) ?? today;
    const lastDayOf = (asset: Asset): 'today' | 'tomorrow' | undefined => {
      if (typeof asset.dates.target_on !== 'string' || pursuitTargetNumber(asset.attributes) !== undefined
        || readBodyGoal(asset.settings) !== undefined) return undefined;
      const on = calendarDayMs(asset.dates.target_on);
      if (on === null || on === undefined || on < firstDay) return undefined;
      return on === today ? 'today' : on === today + DAY ? 'tomorrow' : undefined;
    };
    // 2026-12-08 (D-342 §47) — none with How often Off: the owner took it off.
    const stepIds = query.include_pursuits === true ? (peek ? steps.peekUpTo : steps.takeUpTo)(offerable.flatMap((asset) => {
      const cadence = pursuitCadence(asset.settings);
      if (pursuitIsMilestone(asset) || cadence === undefined || pausedOf.get(asset.id) !== undefined) return [];
      const last_done = lastDoneOf.get(asset.id); const own_on = ownNearOf(asset);
      const near = [urgentOf(asset), own_on].filter((on): on is number => on !== undefined);
      const urgent_on = near.length > 0 ? Math.min(...near) : undefined;
      // 2026-12-11 (D-342 §54) — and the parts counted in it: of it and one of them, the morning offers one a step.
      const counted_parts = pursuitPartsCounted(asset, (id) => deps.work.listAssetChildren(id)).map((part) => part.id);
      // 2026-12-16 (D-342 §84) — and what moves its steps off their floor (`scaleOf`).
      const scale = scaleOf(asset);
      const candidate: StepCandidate = { id: asset.id, every_days: PURSUIT_HOW_OFTEN_DAYS[cadence],
        days: pursuitDays(asset.settings),
        ...(last_done !== undefined ? { last_done } : {}), load: loadOf(asset), ...(urgent_on !== undefined ? { urgent_on } : {}),
        ...(own_on !== undefined ? { own_on } : {}),
        ...(counted_parts.length > 0 ? { counted_parts } : {}), ...(scale !== undefined ? { scale } : {}) };
      stepCandidates.set(asset.id, candidate);
      // 2026-12-24 (D-342 §103) — and the day of its own date, for a best near enough to do the whole of it then.
      const whole_on = pursuitWholeOn(asset, { history: deps.work.assetReadingHistory(asset.id, 'progress', 10_000), now: now(),
        timeZone: deps.timeZone(), ...sessionsOf(asset) });
      return [{ ...candidate, ...(whole_on !== undefined ? { whole_on } : {}) }];
    }), now(), deps.timeZone(), STEPS_A_MORNING) : [];
    /** 2026-12-02 (the year time-lapse) — the review mark, with the idea the pursuit's last review gave and its day on the
     *  owner's clock, so the morning gives a different one: the piano had "Look into a Grade 2 piano exam" four times. */
    const reviewMark = (id: string): NonNullable<SituationFact['review_milestone']> => {
      const last = milestones.lastIdea(id);
      // 2026-12-06 (D-342 §40) — and the milestones on its path already reached, the latest first.
      const reached: Array<[string, string]> = []; const walk = [id]; const seen = new Set([id]);
      while (walk.length > 0) {
        for (const part of deps.work.listAssetChildren(walk.shift()!)) {
          if (part.class_id !== PURSUIT_CLASS_ID || seen.has(part.id)) continue;
          seen.add(part.id); walk.push(part.id);
          if (pursuitIsMilestone(part) && part.attributes.ended_as === 'reached') {
            const on = typeof part.dates.target_on === 'string' ? part.dates.target_on : assetDateAt(part.updated_at, deps.timeZone());
            reached.push([on, `${part.name} (${on})`]);
          }
        }
      }
      reached.sort((a, b) => b[0].localeCompare(a[0]));
      // 2026-12-16 (D-342 §84 slice 3) — the idea without its day: the day was the model's, never the owner's ("the May date
      //   has passed", year 6 c28, of an idea not taken).
      const mark = { ...(last !== undefined ? { last_idea: milestoneIdeaWithoutDay(last.idea), last_on: assetDateAt(last.said_at, deps.timeZone()) } : {}),
        ...(reached.length > 0 ? { reached: reached.slice(0, 10).map(([, words]) => words) } : {}) };
      return Object.keys(mark).length > 0 ? mark : true;
    };
    /** 2026-11-30 (the owner: "or should there be a spanish (last lesson 1d ago)?") — why the pursuit offered a step is
     *  due: the How often they chose, and the day they last did it, on their clock. 2026-12-16 (D-342 §84; the owner:
     *  "maybe we can simplify to without needing a day count") — no longer how many days ago; after a break
     *  (`stepAfterBreak`: "we probably need a better restart policy"), that it is a return after one. 2026-12-24 (D-342
     *  §102) — or by the sizes on record, as its pace reads them (`returning`): what else was kept for it is no session. */
    const stepDue = (asset: Asset, returning = false): NonNullable<SituationFact['suggest_step']> => {
      const zone = deps.timeZone(); const done = lastDoneOf.get(asset.id);
      // A marked pursuit is never Off: the step candidates leave those out.
      const how = pursuitCadence(asset.settings) ?? 'weekly';
      const last_day = lastDayOf(asset); const lastDay = last_day !== undefined ? { last_day } : {};
      if (done === undefined) return { how_often: how, ...lastDay };
      const day = assetDateAt(done, zone);
      // 2026-12-21 (D-342 §95) — a break against the days from its last session to the step due after it.
      const candidate = stepCandidates.get(asset.id)
        ?? { every_days: PURSUIT_HOW_OFTEN_DAYS[how], days: pursuitDays(asset.settings) };
      const back = returning || stepAfterBreak(candidate, pursuitDayMs(done, zone), pursuitDayMs(now(), zone));
      return { how_often: how, last_done: `${weekdayOf(day)} ${day}`, ...(back ? { after_break: true as const } : {}),
        ...lastDay };
    };
    /** Whether this reader may be told a person's name: the rule an item's `people` are kept by (`personAllowed`, `query.ts`). */
    const mayName = (id: string): boolean => {
      const verb = situationSourceReadOp('contact')!;
      if (!context?.grants.isVerbOpGranted(verb) || !context.grants.isCollectionReadGranted('contact')) return false;
      if (context.owner || context.all_spheres) return true;
      const sphere = context.referenceSphere?.({ collection: 'contact', id }); return sphere !== undefined && context.spheres?.includes(sphere) === true;
    };
    const canReadParent = (parent: Asset): boolean => {
      const sphere = deps.sphere?.({ collection: 'asset', id: parent.id }, `work:${parent.source_id}`) ?? parent.sphere_override ?? parent.sphere;
      return context?.owner === true || context?.all_spheres === true || (sphere !== undefined && context?.spheres?.includes(sphere) === true);
    };
    /** 2026-12-05 (the owner: "go ahead with 1 and 2", of a teen's "Become a lawyer" set in grade 10) — the bigger pursuits
     *  a pursuit is part of (`belongs_to`), by name, the nearest first, so a step on it can say which one it serves: the
     *  morning was never told what Part of means. Each one the run may name: a pursuit still worked toward, in a sphere the
     *  run reads, and a private one only to a run that names private items; the chain stops at the first it may not name,
     *  and after {@link PURSUIT_PART_OF_MAX}. */
    const partOf = (asset: Asset): string[] => {
      const names: string[] = []; const seen = new Set([asset.id]);
      for (let id = asset.belongs_to; id && !seen.has(id) && names.length < PURSUIT_PART_OF_MAX;) {
        seen.add(id);
        const parent = deps.work.readAsset(id);
        if (!parent || parent.class_id !== PURSUIT_CLASS_ID || parent.deleted_at != null || !['active', 'lent'].includes(parent.status)
          || !canReadParent(parent) || parent.settings.sensitive === true && query.pursuits_name_private !== true) break;
        names.push(parent.name); id = parent.belongs_to;
      }
      return names;
    };
    /** 2026-12-24 (D-342 §39 amended a fourth time) — how many steps a near milestone has left, this morning's one of them,
     *  up to its day: those of the nearest pursuit it is part of that has a step this morning. None with no such step, or
     *  with its day gone by or more than {@link MILESTONE_URGENT_DAYS} off. The request had left near to the model, which
     *  took a form due in 41 days as "not near", and in 27, with four and three weekly steps left: it closed unsent. */
    const stepsLeftTo = (asset: Asset, daysLeft: number): number | undefined => {
      if (daysLeft < 0 || daysLeft > MILESTONE_URGENT_DAYS) return undefined;
      const seen = new Set([asset.id]);
      for (let id = asset.belongs_to; id && !seen.has(id);) {
        seen.add(id);
        const candidate = stepIds.includes(id) ? stepCandidates.get(id) : undefined;
        if (candidate !== undefined) return 1 + stepsBetween(candidate, today, today + daysLeft * DAY);
        const parent = deps.work.readAsset(id);
        if (!parent || parent.class_id !== PURSUIT_CLASS_ID || parent.deleted_at != null) return undefined;
        id = parent.belongs_to;
      }
      return undefined;
    };
    const offers: Array<{ asset: Asset; item: SituationFact; offer: { later_date: string } | { offer_smaller: true } }> = [];
    /** 2026-12-24 (D-342 §102) — the offers this morning makes, once it is read: each target and date's one offer. After a
     *  bad night, a state of the body the read lists (`bodyAsksEasy`), the request gives none ("one gentle step … and no
     *  offer"), so none is taken: until then such a morning used it up. */
    const settleOffers = (): void => {
      if (result.some(bodyAsksEasy)) return;
      for (const { asset, item, offer } of offers) {
        if (item.pace !== undefined && paceOffers.take(asset.id, paceOfferSignature(asset), now())) item.pace = { ...item.pace, ...offer };
      }
    };
    const add = (asset: Asset): void => {
      if (!['active', 'lent'].includes(asset.status)) return;
      const subject = { collection: 'asset', id: asset.id };
      const base = fact(subject, asset.name, 'asset', asset.updated_at);
      base.subjects = [subject]; base.people = asset.holder_contact ? [asset.holder_contact] : [];
      // Every item this asset produces carries its own fields, whatever its class.
      // 2026-12-24 (D-342 §39 amended a fourth time) — a pursuit's texts in full where this morning asks something of it, a
      //   step or a milestone idea, or a date is near. Cut at 200 characters, Where I am hid "Still to do: page, reference,
      //   form, sending it" 13 days before the form was due, and "No running until Saturday 11 May" after a sprain: its
      //   step on 6 April was "a slow jog or a brisk walk".
      base.details = situationAssetDetails(asset, goalProgressOf(asset),
        stepIds.includes(asset.id) || asset.id === review || stepCandidates.get(asset.id)?.urgent_on !== undefined);
      if (query.surface === 'tool' || query.surface === 'prefetch' && context?.citeAssetDetails === true) rememberAssetDetailsRead(asset, base.details, now());
      if (isTravelDocument(asset)) base.travel_document = {
        ...(asset.holder_contact ? { holder: asset.holder_contact } : {}), issued_on: asset.dates.issued_on, expires_on: asset.dates.expires_on,
        ...(typeof asset.settings.nationality === 'string' && /^[A-Z]{2}$/u.test(asset.settings.nationality) ? { nationality: asset.settings.nationality } : {}),
      };
      if (isVisa(asset)) base.visa = { name: asset.name,
        ...(typeof asset.settings.valid_for === 'string' && /^[A-Z]{2}$/u.test(asset.settings.valid_for) ? { valid_for: asset.settings.valid_for } : {}),
        ...(typeof asset.dates.expires_on === 'string' ? { expires_on: asset.dates.expires_on } : {}) };
      base.related = [...(asset.belongs_to ? [{ collection: 'asset', id: asset.belongs_to }] : []),
        ...deps.work.listAssetChildren(asset.id).map(child => ({ collection: 'asset', id: child.id })),
        ...identities(asset.id).map(id => ({ collection: 'asset', id }))];
      const anchor = asset.anchors.find(anchor => anchor.kind === 'place');
      if (anchor?.kind === 'place' && anchor.name) base.place = place(anchor.name);
      const beforeRules = result.length;
      const at = now();
      const timings = assetRuleTimings(asset, { work: deps.work, occurrences: occurrences.byAsset(asset.id), now: at, timeZone: deps.timeZone(),
        commitments: context?.grants.isVerbOpGranted('core.work-entity.read') === true && context.grants.isCollectionReadGranted('commitment') });
      for (const { rule, clock, ...timing } of timings) {
        if (timing.settled || (clock.question && ['today', 'digest', 'push'].includes(query.surface ?? 'tool'))) continue;
        // D-340 §4 — a state is its own kind: shown while it holds, over its window, never
        // due (no act-by) and never news. A condition its rule's certainty doesn't accept shows nothing.
        if (rule.reaction.state) {
          if (!clock.active || !timing.when) continue;
          result.push(scope({ ...base, ref: { ...subject, field: `rules.${rule.id}` }, kind: 'asset_state', title: `${rule.title} · ${asset.name}`,
            context: { root: { kind: 'rule' as const, asset_id: asset.id, rule_id: rule.id } }, when: timing.when,
            consequence: rule.consequence, evidence: [{ ...subject, field: `rules.${rule.id}` }, ...clock.evidence] },
          `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere));
          continue;
        }
        const reason = assetServiceDueReason(clock.mileage);
        const item = { ...base, ref: { ...subject, field: `rules.${rule.id}` }, kind: 'asset_rule',
          title: `${rule.title} · ${asset.name}${reason ? ` · ${reason}` : ''}`,
          context: { root: { kind: 'rule' as const, asset_id: asset.id, rule_id: rule.id } },
          consequence: rule.consequence, evidence: [{ ...subject, field: `rules.${rule.id}` }, ...clock.evidence] };
        if (timing.represents) item.represents = { collection: 'commitment', id: timing.represents };
        if (timing.when) { item.when = timing.when; item.when_day = clock.due_on!; }
        if (timing.act_by !== undefined && (timing.lapses_at === undefined || timing.lapses_at >= at)) item.act_by = timing.act_by;
        if (clock.question) item.missing = true;
        result.push(scope(item, `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere));
      }
      // 2026-12-25 — what is lent out has a day of its own: the one it is due back, and until its return is recorded. What
      //   went out with its kit is due back with it, on the kit's line. Nothing had said so on the day.
      const loan = asset.status === 'lent' ? openAssetLoan(deps.db, asset.id) : undefined;
      const back = loan?.due_on ? calendarDayMs(loan.due_on) : null;
      if (loan?.due_on && back !== null) {
        // Named by the loan: "Not needed" to this one leaves the next one of the same thing in Today.
        const person = borrowerOf(loan.borrower_id); const when = span(back); const ref = { ...subject, field: `loan.${loan.id}` };
        result.push(scope({ ...base, ref, kind: ASSET_LOAN_KIND,
          title: loanTitle(query, asset.name, person && mayName(person.id) ? person.name : undefined),
          people: person ? [person.id] : [], when, when_day: loan.due_on, act_by: when.from, evidence: [ref] },
        `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere));
      }
      // D-339 slice 17 — a reading outside the owner's own range is a state, as the summary's are: shown while
      // it holds, at the top of Today and in the daily stream. Worked out on this read, never written.
      if (asset.class_id === BODY_CLASS_ID) {
        const history = (field: string, limit: number, since: number) => deps.readingDays?.(asset, field, limit, since)
          ?? deps.work.assetReadingHistory(asset.id, field, limit, since);
        for (const state of bodyRangeStates(asset, history, now(), deps.timeZone())) {
          const field = `readings.${state.field}`;
          result.push(scope({ ...base, ref: { ...subject, field }, kind: 'asset_state', title: bodyRangeStateTitle(state, asset.name),
            context: { root: { kind: 'field' as const, asset_id: asset.id, group: 'readings' as const, field: state.field } },
            when: { from: state.reading.as_of, to: RANGE_STATE_OPEN_END }, consequence: 'routine',
            evidence: [{ ...subject, field }, { ...subject, field: `settings.${BODY_RANGES_SETTING}` }] },
          `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere));
        }
      }
      // D-342 §5 — for the read that asks for them, a pursuit is itself an item: what the owner is
      // working toward, with its own fields, beside the window. Nothing else reads it so.
      // D-343 slice 5 — with the days of the last week the owner recorded it, done or skipped.
      if (query.include_pursuits === true && asset.class_id === PURSUIT_CLASS_ID) {
        // 2026-12-12 (D-342 §68; the owner, asked with the numbers: "Replay: list no pursuits") — none on a morning that
        //   offers no pursuit a step or a milestone idea: the pursuits are listed for those. Listed on such a morning, an
        //   unmarked one drew a step whatever the request said ("only the marked ones are due"): Season N's Thursday and
        //   Friday gave the piano one, "Christmas is in 8 days", in answers of 244 s and 188 s. Replayed, 8 answers a day:
        //   4 and 4 such steps listed, 0 and 0 not, with as many lines for the day's own items and shorter answers.
        if (stepIds.length === 0 && review === undefined) return;
        // 2026-12-22 (D-342 §39 amended again) — in full while a date is near: replayed on case 1's mornings
        //   (deepseek-flash), the degree's step asked the tutor for the reference 0 of 3 → 6 of 6 on 22 April, and 4
        //   of 4 on the 29th.
        const recorded = recordedDays(asset.id, pursuitPauseLiftedAt(asset.settings),
          stepCandidates.get(asset.id)?.urgent_on !== undefined);
        // 2026-11-30 — with its first progress on file, when that is not the progress now: how far, and how fast.
        const first = firstProgress(asset); const progress = asset.readings.progress;
        const since = first && progress && first.as_of < progress.as_of && (first.value !== progress.value || first.unit !== progress.unit)
          ? { value: first.value, unit: first.unit, on: assetDateAt(first.as_of, deps.timeZone()) } : undefined;
        const chain = partOf(asset);
        // 2026-12-23 (D-342 §96) — its open tasks with a due day, as the owner's switches for reading work and tasks allow.
        const openTasks = context?.grants.isVerbOpGranted('core.work-entity.read') === true && context.grants.isCollectionReadGranted('task')
          ? pursuitOpenTasks(asset.id, tasksListedTo(query)) : [];
        // 2026-12-06 (D-342 §39) — a milestone's date, and the days left to it on the owner's clock.
        const milestoneOn = pursuitIsMilestone(asset) && typeof asset.dates.target_on === 'string' && isAssetDate(asset.dates.target_on)
          ? asset.dates.target_on : undefined;
        const daysLeft = milestoneOn === undefined ? undefined
          : Math.round(((calendarDayMs(milestoneOn) ?? 0) - (calendarDayMs(assetDateAt(now(), deps.timeZone())) ?? 0)) / DAY);
        const stepsLeft = daysLeft === undefined ? undefined : stepsLeftTo(asset, daysLeft);
        // 2026-12-07 (D-342 §42) — on a pursuit offered a step: where it stands against a number to reach by a day, and,
        //   far behind, whether this morning offers a smaller goal or a later date.
        //   2026-12-07 (§42 slice 2) — none the morning it is offered a milestone idea (a goal over a year out can be): replayed,
        //   the idea called the owner far behind whatever the words said, beside the step and the offer.
        // 2026-12-11 (D-342 §56 slice 4, decision 4) — and a best's: what is left and the days left, marked `best`, never judged
        //   or offered smaller. Replayed on a morning of the current build, 6 answers an arm: the step named it 5 of 6 ("0.55 s to
        //   go in 120 days"), never "behind" and no offer, as told by the words for `unknown`; with words of its own, 4 of 6.
        // 2026-12-18 (D-342 §86) — and, behind or far behind, the size of the bigger step its line asks for (`size`).
        const read = !peek && stepIds.includes(asset.id) && asset.id !== review ? pursuitPace(asset, { history: deps.work.assetReadingHistory(asset.id, 'progress', 10_000),
          lastDone: lastDoneOf.get(asset.id), now: now(), timeZone: deps.timeZone(), unjudged: true, size: true,
          // 2026-12-21 (D-342 §95) — over the steps that come before its date, as the morning brings them.
          ...stepsOf(asset.id),
          // 2026-12-24 (D-342 §102) — and what is on record of it, for the way back after a long break.
          ...sessionsOf(asset) }) : undefined;
        const { returning, later_date, ...pace } = read ?? {};
        // 2026-12-24 (D-342 §103) — on a goal's own day, a return after a break has its mark alone: given what was left, 2
        //   of 7 replayed mornings asked for that much.
        const paced = read !== undefined && !(returning === true && read.days_left === 0);
        const step = stepIds.includes(asset.id) ? stepDue(asset, returning) : undefined;
        const item = scope({ ...base, kind: 'pursuit', ...(recorded ? { recorded } : {}), ...(since ? { progress_since: since } : {}),
          ...(asset.id === review ? { review_milestone: reviewMark(asset.id) } : {}),
          // 2026-12-12 (D-342 §57; the owner: "the role of recued is to be the glue, and leave the decisions to the model &
          //   user") — the marks carry no order. The host keeps the turns (which two are due); which fits the day, or
          //   none, is the model's. With an order, the order won: after a short night it gave the climb marked 1 in 6 of 8
          //   mornings and the book marked 2 in none, and 4 of 8 even when told to give "the one that best suits a tired
          //   day, whatever its order". With none, the book in 16 of 16, whichever was listed first.
          ...(step ? { suggest_step: step } : {}),
          ...(paced ? { pace: pace as NonNullable<SituationFact['pace']> } : {}),
          ...(chain.length > 0 ? { part_of: chain } : {}),
          ...(milestoneOn !== undefined && daysLeft !== undefined
            ? { milestone: { on: milestoneOn, days_left: daysLeft, ...(stepsLeft !== undefined ? { steps_left: stepsLeft } : {}) } }
            : {}),
          ...(openTasks.length > 0 ? { open_tasks: openTasks } : {}) },
          `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere);
        result.push(item);
        // 2026-12-24 (D-342 §102) — a later date where its own no longer fits a pursuit coming back from a break, or §42's
        //   offer; none on a return after a break, when the request gives none.
        const offer = later_date !== undefined ? { later_date } : read?.state === 'far_behind' ? { offer_smaller: true as const } : undefined;
        if (offer !== undefined && step?.after_break !== true) offers.push({ asset, item, offer });
      }
      else if (result.length === beforeRules) result.push(scope(base, `work:${asset.source_id}`, asset.sphere_override ?? asset.sphere));
    };
    if (only) {
      let count = 0;
      for (const id of only) {
        const asset = deps.work.readAssetEffective(id, canReadParent);
        if (asset && asset.deleted_at == null && ['live', 'stale_unreachable'].includes(asset.sync_state)) add(asset);
        if (++count % PAGE === 0) await check(result.length, signal);
      }
      await check(result.length, signal);
    } else for (let cursor = ''; ;) {
      const page = deps.work.walkByAssetId(cursor, PAGE); if (!page.length) break;
      for (const raw of page) add(deps.work.readAssetEffective(raw.id, canReadParent)!);
      cursor = page.at(-1)!.id; await check(result.length, signal);
    }
    settleOffers();
    return result;
  });
  // §6.3 — the stored act-by finds what is due; names, holders and changes
  // come by index. A title is the asset's name or a rule's title with it, and
  // a child takes its parent's place, so a named place brings its descendants.
  // Rule titles and own place labels come from the clock index, current for
  // every evaluated asset; the unevaluated ones are read whatever they say.
  const holders = deps.db.prepare(`SELECT id FROM ${ASSET_TABLE} WHERE holder_contact=?`);
  const lentOut = assetsLentOut(deps.db);
  const pursuits = deps.db.prepare(`SELECT id FROM ${ASSET_TABLE} WHERE class_id=? AND status IN ('active','lent')
    AND deleted_at IS NULL AND sync_state IN ('live','stale_unreachable')`);
  const changed = deps.db.prepare(`SELECT id FROM ${ASSET_TABLE} WHERE updated_at>?`);
  // D-339 slice 17 — a Body with the owner's own ranges: its range states are worked out on read, so no clock finds it.
  const rangedBodies = deps.db.prepare(`SELECT id FROM ${ASSET_TABLE} WHERE class_id=? AND status IN ('active','lent')
    AND deleted_at IS NULL AND sync_state IN ('live','stale_unreachable') AND json_extract(data_blob,'$.settings.${BODY_RANGES_SETTING}') IS NOT NULL`);
  const assetNames = deps.db.prepare(`SELECT id,name,class_id,json_quote(json_extract(data_blob,'$.attributes.${ASSET_SEARCH_TERMS}')) AS terms
    FROM ${ASSET_TABLE} WHERE deleted_at IS NULL AND sync_state IN ('live','stale_unreachable')`);
  assets.textMatcher = query => {
    const text = situationText(query); const types = readAssetTypeSearchTerms(deps.db); const rules = clocks.ruleTitles();
    const terms = new Map<string, string>(); const hits = new Map<string, number>(); const candidates = new Set<string>();
    const lent = new Set(lentOut.all());
    for (const row of assetNames.all() as Array<{ id: string; name: string; class_id: string | null; terms: string }>) {
      const hints = [...(types.get(row.class_id ?? '') ?? []), ...assetSearchTermsFromJson(row.terms)].join(' ');
      terms.set(row.id, hints);
      hits.set(row.id, text.hits(hints));
      if (text.title(`${row.name} ${hints}`) || rules.get(row.id)?.some(title => text.title(`${title} · ${row.name} ${hints}`))
        || lent.has(row.id) && text.title(`${loanTitle(query, row.name, borrowerOf(openAssetLoan(deps.db, row.id)!.borrower_id)?.name)} ${hints}`)) candidates.add(row.id);
    }
    // Search metadata must remain usable when the bounded model projection
    // omits an array, a long string, or all of an asset's details.
    return { candidates, matches: item => text.title(`${item.title} ${terms.get(item.ref.id) ?? ''}`), keywordHits: item => hits.get(item.ref.id) ?? 0 };
  };
  const descendants = deps.db.prepare(`WITH RECURSIVE tree(id) AS (SELECT value FROM json_each(?)
    UNION SELECT a.id FROM ${ASSET_TABLE} a JOIN tree ON a.belongs_to=tree.id WHERE a.deleted_at IS NULL) SELECT id FROM tree`);
  assets.index = {
    seed: (query, people) => {
      const window = typeof query.time === 'number' ? { from: query.time, to: query.time } : query.time;
      const unevaluated = clocks.unevaluated(deps.timeZone());
      const ids = new Set(query.surface === 'prefetch' ? unevaluated : [...clocks.candidates({ ...window, now: now(), zone: deps.timeZone() }),
        // A day past the window: no zone is further from UTC, and one named too many is left out by its own day.
        ...lentOut.dueBy(new Date(Math.min(window.to + 86_400_000, LAST_DATE)).toISOString().slice(0, 10))]);
      const named = placeNamed(query);
      if (named) {
        const roots = [...clocks.places().filter(row => row.places.some(named)).map(row => row.asset_id), ...unevaluated];
        if (roots.length) for (const row of descendants.all(JSON.stringify([...new Set(roots)])) as { id: string }[]) ids.add(row.id);
      }
      for (const ref of query.subjects ?? []) if (ref.collection === 'asset') ids.add(ref.id);
      for (const person of people) for (const id of [...(holders.all(person) as { id: string }[]).map(row => row.id), ...lentOut.to(person)]) ids.add(id);
      if (query.changed_since !== undefined) for (const row of changed.all(query.changed_since) as { id: string }[]) ids.add(row.id);
      // D-342 §5 — the owner's active pursuits, whatever the window: they have no clock to find them by.
      if (query.include_pursuits === true) for (const row of pursuits.all(PURSUIT_CLASS_ID) as { id: string }[]) ids.add(row.id);
      // D-339 slice 17 — and every Body with ranges, whatever the window; the prefetch finds a Body by its name.
      if (query.surface !== 'prefetch') for (const row of rangedBodies.all(BODY_CLASS_ID) as { id: string }[]) ids.add(row.id);
      return ids;
    },
    // A trip check lists its travellers' visas, so they are read whatever the window.
    relations: (_context, classes) => clocks.relations([...classes, ...clocks.classes().filter(class_id => isVisa({ class_id }))]),
    find: ({ refs, subjects, related }) => {
      const ids = new Set([...refs, ...subjects].filter(ref => ref.collection === 'asset').map(ref => ref.id));
      // An asset relates to its parent, its children and its linked identities.
      for (const id of new Set(related.filter(ref => ref.collection === 'asset').map(ref => ref.id))) {
        const parent = deps.work.readAsset(id)?.belongs_to; if (parent) ids.add(parent);
        for (const child of deps.work.listAssetChildren(id)) ids.add(child.id);
        for (const linked of identities(id)) ids.add(linked);
      }
      return ids;
    },
    representedBy: refs => refs.flatMap(ref => {
      const row = ref.collection === 'commitment' ? occurrences.byCommitment(ref.id) : null;
      return row && row.subject_kind !== 'occasion' ? [row.asset_id] : [];
    }),
  };
  /** 2026-12-25 — the pursuits still worked toward whose own date is one of these days (`SituationSource.targetDays`). */
  assets.targetDays = ({ first, last }) => (pursuits.all(PURSUIT_CLASS_ID) as { id: string }[]).flatMap(({ id }) => {
    const asset = deps.work.readAsset(id); const on = asset?.dates.target_on;
    if (!asset || typeof on !== 'string' || !isAssetDate(on) || on < first || on > last) return [];
    const parent = pursuitIsMilestone(asset) && asset.belongs_to !== undefined ? deps.work.readAsset(asset.belongs_to) : undefined;
    const of = parent && parent.deleted_at == null ? parent : undefined;
    return [{ ref: { collection: 'asset', id }, pursuit: asset.name, on, ...(of ? { of: { ref: { collection: 'asset', id: of.id }, name: of.name } } : {}),
      ...(asset.settings.sensitive === true || of?.settings.sensitive === true ? { private: true as const } : {}) }];
  }).sort((a, b) => a.on.localeCompare(b.on) || a.pursuit.localeCompare(b.pursuit) || a.ref.id.localeCompare(b.ref.id));
  sources.push(assets);
  /** How long ago an event may have ended and still be read: a day, or back to the first day the tool asks about.
   *  ⛔ Until 2026-12-25 always a day, whatever was asked: "what was on last Tuesday" came back empty, and "yesterday"
   *  without its morning, though this read said a past span returns what ended in it (2026-10-23e). */
  const eventsEndedAfter = (query: SituationQuery): number => {
    const from = typeof query.time === 'number' ? query.time : query.time.from;
    return ((query.surface ?? 'tool') === 'tool' ? Math.min(now(), from) : now()) - DAY;
  };
  const calendar = source('calendar', async (query, signal, _context, only) => {
    const endedAfter = eventsEndedAfter(query);
    const result: SituationFact[] = [];
    const add = (slug: string, row: CalendarRowSnapshot): void => {
      if (row.hot.status === 'cancelled') return;
      const item = fact({ collection: 'calendar', id: `${slug}:${row.record_id}` }, row.hot.summary, 'calendar', row.modified_at);
      const local = eventSpanIn(row.hot, deps.timeZone());
      item.when = { from: local.start, to: local.end }; item.act_by = local.start; item.valid_until = local.end;
      if (row.hot.is_all_day) item.when_day = assetDateAt(row.hot.start_at, 'UTC');
      item.place = place(row.hot.location);
      item.people = row.event.attendees?.flatMap(person => person.email ? [person.email] : []) ?? [];
      item.trip = trips.get(item.ref) ?? undefined;
      if (item.trip?.travellers.length) item.people = item.trip.travellers;
      const owner = ownerOf(slug, row.event.source_id);
      if (owner) item.subjects.push({ collection: 'occasion', id: owner });
      result.push(scope(item, `calendar:${slug}:${row.hot.calendar_id}`));
    };
    if (only) {
      const tables = new Map(deps.calendars().map(source => [source.slug, source.table]));
      for (const id of only) {
        const colon = id.indexOf(':'); const row = colon > 0 ? tables.get(id.slice(0, colon))?.getByRecordId(id.slice(colon + 1)) : null;
        if (row && row.hot.end_at > endedAfter) add(id.slice(0, colon), row);
      }
      await check(result.length, signal);
    } else for (const source of deps.calendars()) for (let offset = 0; ; offset += PAGE) {
      const page = source.table.listSnapshots({ end_after: endedAfter, order_by: 'start_at', offset, limit: PAGE });
      for (const row of page) add(source.slug, row);
      await check(result.length, signal); if (page.length < PAGE) break;
    }
    return result;
  });
  // §6.3 — a local day starts up to a day from its stored start. A summary,
  // location or attendee is matched on each event's lines, never decoded.
  calendar.index = {
    seed: (query, people) => {
      const window = typeof query.time === 'number' ? { from: query.time, to: query.time } : query.time;
      const found = new Set((query.subjects ?? []).filter(ref => ref.collection === 'calendar').map(ref => ref.id));
      const text = situationText(query); const named = placeNamed(query); const endedAfter = eventsEndedAfter(query);
      for (const source of deps.calendars()) {
        for (const filter of [...(query.surface !== 'prefetch' ? [{ start_until: window.to + DAY + 1 }] : []),
          ...(query.changed_since !== undefined ? [{ modified_since: query.changed_since }] : [])]) {
          for (let offset = 0; ; offset += PAGE) {
            const page = source.table.listSnapshots({ end_after: endedAfter, ...filter, order_by: 'start_at', offset, limit: PAGE });
            for (const row of page) found.add(`${source.slug}:${row.record_id}`);
            if (page.length < PAGE) break;
          }
        }
        if (query.text?.trim() || named || people.size) for (const line of source.table.situationLines(endedAfter, people.size > 0)) {
          if (query.text?.trim() && text.title(line.summary) || named?.(line.location) || line.attendees.some(email => people.has(email))) found.add(`${source.slug}:${line.record_id}`);
        }
      }
      return found;
    },
    relations: () => trips.subjects('calendar'),
    find: ({ refs }) => refs.filter(ref => ref.collection === 'calendar').map(ref => ref.id),
  };
  sources.push(calendar);
  if (deps.contacts) {
    const contacts = deps.contacts;
    const contact = source('contact', async (query, signal, _context, only) => {
      const start = typeof query.time === 'number' ? query.time : query.time.from;
      const from = assetDateAt(start, deps.timeZone());
      const result: SituationFact[] = [];
      const add = (contact: ContactRecord): void => {
        if (contactExcludedFromProactive(contact)) return;
        for (const field of ['birthday', 'anniversary'] as const) {
          const value = contact[field]; if (!isContactAnnualDate(value)) continue;
          if (history.occasionDeleted(declaredOccasionId({ collection: 'contact', id: contact.contact_id ?? contact.email, field }))) continue;
          const on = nextAnnualDate(value.slice(-5), from); if (!on) continue;
          const item = fact({ collection: 'contact', id: contact.contact_id ?? contact.email, field },
            `${contact.name ?? contact.email} · ${field}`, field, contact.projection_provenance?.[field]?.as_of ?? 0);
          item.when = span(calendarDayMs(on)!); item.act_by = item.when.from; item.people = [contact.contact_id ?? contact.email];
          item.when_day = on; item.valid_until = item.when.to;
          result.push(scope(item, `contact:${contact.contact_id ?? contact.email}`));
        }
      };
      if (only) {
        for (const id of only) {
          const email = (contactEmail.get(id, id) as { email: string } | undefined)?.email;
          const row = email ? contacts.get(email) : null; if (row) add(row);
        }
        await check(result.length, signal);
      } else for (let cursor = ''; ;) {
        const page = contacts.walkByEmail(cursor, PAGE); if (!page.length) break;
        for (const row of page) add(row);
        cursor = page.at(-1)!.email; await check(result.length, signal);
      }
      return result;
    });
    // §6.3 — a yearly date is due when its month and day fall in the window.
    const contactEmail = deps.db.prepare('SELECT email FROM contacts WHERE contact_id=? OR (contact_id IS NULL AND email=?)');
    const dated = (where: string, ...params: unknown[]): string[] => (deps.db.prepare(`SELECT COALESCE(contact_id,email) AS id FROM contacts
      WHERE (birthday IS NOT NULL OR anniversary IS NOT NULL) AND (${where})`).all(...params) as { id: string }[]).map(row => row.id);
    const contactTitles = deps.db.prepare(`SELECT COALESCE(contact_id,email) AS id,name,email,birthday IS NOT NULL AS birthday,anniversary IS NOT NULL AS anniversary
      FROM contacts WHERE birthday IS NOT NULL OR anniversary IS NOT NULL`);
    contact.index = {
      seed: (query, people) => {
        const window = typeof query.time === 'number' ? { from: query.time, to: query.time } : query.time;
        const found = new Set([...(query.subjects ?? []).filter(ref => ref.collection === 'contact').map(ref => ref.id), ...people]);
        if (query.text?.trim()) {
          const text = situationText(query);
          for (const row of contactTitles.all() as Array<{ id: string; name: string | null; email: string; birthday: number; anniversary: number }>) {
            for (const field of ['birthday', 'anniversary'] as const) if (row[field] && text.title(`${row.name ?? row.email} · ${field}`)) found.add(row.id);
          }
        }
        let days: string[] | null = query.surface === 'prefetch' ? [] : null;
        if (days === null && window.to - window.from < 366 * DAY) {
          days = []; const last = assetDateAt(window.to, deps.timeZone());
          for (let on = assetDateAt(window.from, deps.timeZone()); on <= last && days.length <= 366; on = shiftAssetDate(on, { amount: 1, unit: 'days' })) days.push(on.slice(5));
          // A 29 February date falls on the 28th in a common year.
          if (days.includes('02-28')) days.push('02-29');
        }
        for (const id of days === null ? dated('1') : dated(`substr(birthday,-5) IN (SELECT value FROM json_each(?)) OR substr(anniversary,-5) IN (SELECT value FROM json_each(?))`,
          JSON.stringify(days), JSON.stringify(days))) found.add(id);
        if (query.changed_since !== undefined) for (const id of dated(`json_extract(projection_provenance,'$.birthday.as_of')>? OR json_extract(projection_provenance,'$.anniversary.as_of')>?`,
          query.changed_since, query.changed_since)) found.add(id);
        return found;
      },
      find: ({ refs }) => refs.filter(ref => ref.collection === 'contact').map(ref => ref.id),
    };
    sources.push(contact);
  }
  if (deps.mailFacts) {
    const mailFacts = deps.mailFacts;
    const LABELS = ['issuer', 'merchant', 'provider', 'carrier'];
    // A kind as the owner names it, read once per query: a type of theirs can be renamed.
    const typeNames = (): ((type: string) => string) => {
      const names = new Map<string, string>();
      return type => {
        let name = names.get(type);
        if (name === undefined) {
          const spaced = type.replace(/^custom_/u, '').replaceAll('_', ' ').trim();
          name = getMailFactBuiltinType(type)?.name ?? mailFacts.getCustomType(type)?.name ?? (spaced ? spaced[0]!.toUpperCase() + spaced.slice(1) : type);
          names.set(type, name);
        }
        return name;
      };
    };
    // D-343 ruling 15 — a fact a record was made from shows through that record, once: a pack's
    // commitment to pay a bill or its booking of a reservation, linked by `thing_id`. It closes by
    // the record's own rules; a deleted record gives the fact back.
    const madeFrom = deps.db.prepare([TASK_TABLE, NOTE_TABLE, COMMITMENT_TABLE, BOOKING_TABLE].map(table =>
      `SELECT json_extract(source_extension_blob,'$.thing_id') AS thing_id FROM ${table}
        WHERE deleted_at IS NULL AND json_valid(source_extension_blob) AND json_extract(source_extension_blob,'$.kind')='mail_fact'`).join(' UNION '));
    const things = source('mail_fact', async (_query, signal, _context, only) => {
      const result: SituationFact[] = []; const typeName = typeNames();
      // Read once, when the first fact is: one scan of the four tables, 12 ms at 66,000 records.
      let recorded: Set<string> | undefined;
      const add = (row: MailFactThing): void => {
        // A request the owner mailed their own server is an instruction its trigger carries
        // out (D-315 §7.4), not something to recall; what it makes, a task or a note, is an
        // item of its own. It has no date and no closing state, so it would stay forever.
        if (row.type === 'owner_request') return;
        recorded ??= new Set((madeFrom.all() as Array<{ thing_id: unknown }>).flatMap(made => typeof made.thing_id === 'string' ? [made.thing_id] : []));
        if (recorded.has(row.thing_id)) return;
        const variables = row.variables; const state = variables.state;
        if (typeof state === 'string' && ['cancelled', 'paid', 'delivered', 'returned', 'refund_issued'].includes(state)) return;
        const field = DATED[row.type]; const at = field ? timeOf(variables[field]) : undefined;
        // Titled as its own page heads it ("Bill: Acme Power"); its kind stays the stored type.
        const label = LABELS.map(name => variables[name]).find((value): value is string => typeof value === 'string' && value.length > 0);
        const item = fact({ collection: 'mail_fact', id: row.thing_id }, `${typeName(row.type)}${label !== undefined ? `: ${label}` : ''}`, row.type, row.updated_at);
        item.basis = 'derived';
        if (at !== undefined) { item.when = span(at); item.act_by = item.when.from;
          if (typeof variables[field!] === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(variables[field!] as string)) item.when_day = variables[field!] as string; }
        if (row.type === 'reservation') {
          const end = timeOf(variables.ends_at);
          if (at !== undefined) { item.when = { from: at, to: end ?? at }; item.act_by = at; }
          item.valid_until = end; item.place = typeof variables.location === 'string' ? place(variables.location) : undefined;
          item.trip = trips.get(item.ref) ?? tripFromSource(item.ref, variables);
          if (item.trip?.travellers.length) item.people = item.trip.travellers;
        }
        const sourceFacts = mailFacts.factsForThing(row.thing_id);
        const mailboxes = [...new Set(sourceFacts.map(fact => fact.email.slug))];
        const known = mailboxes.map(slug => deps.sphere?.({ collection: 'mail', id: `${slug}:source` }, `mail:${slug}`));
        const derived = known.length && known.every(value => value !== undefined && value === known[0]) ? known[0] : undefined;
        result.push(scope(item, mailboxes.length === 1 ? `mail:${mailboxes[0]}` : `mail-fact:${row.type}`, derived));
      };
      if (only) {
        for (const id of only) { const row = mailFacts.getThing(id); if (row) add(row); }
        await check(result.length, signal);
      } else for (let cursor: { updated_at: number; thing_id: string } | undefined; ;) {
        const page = mailFacts.listThings({ limit: PAGE, ...(cursor ? { cursor_before: cursor } : {}) });
        for (const row of page) add(row);
        await check(result.length, signal); if (page.length < PAGE) break;
        const last = page.at(-1)!; cursor = { updated_at: last.updated_at, thing_id: last.thing_id };
      }
      return result;
    }, 'mail');
    // §6.3 — a dated thing by its own date, at most a day from the instant it
    // starts. Only a reservation carries people or a place, and every
    // reservation is read as a possible trip.
    const due = deps.db.prepare(`SELECT thing_id FROM (SELECT thing_id, json_type(variables_blob,path) AS kind, json_extract(variables_blob,path) AS at
      FROM (SELECT thing_id, variables_blob, CASE type WHEN 'shipment' THEN '$.expected_at' WHEN 'reservation' THEN '$.starts_at' ELSE '$.due_at' END AS path
        FROM mail_fact_thing WHERE type IN ('bill','statement','shipment','reservation') AND json_valid(variables_blob)))
      WHERE (kind IN ('integer','real') AND at<=?) OR (kind='text' AND substr(at,1,10)<=?)`);
    const changed = deps.db.prepare('SELECT thing_id FROM mail_fact_thing WHERE updated_at>?');
    const reservations = deps.db.prepare("SELECT thing_id FROM mail_fact_thing WHERE type='reservation'");
    // A title is the kind's name and a label. Matching every label field reads more
    // than a title holds, never less.
    const thingTitles = deps.db.prepare(`SELECT thing_id,type,${LABELS.map(field => `json_extract(variables_blob,'$.${field}') AS ${field}`).join(',')}
      FROM mail_fact_thing WHERE json_valid(variables_blob)`);
    const titledThings = (query: SituationQuery): string[] => {
      if (!query.text?.trim()) return [];
      const text = situationText(query); const typeName = typeNames();
      return (thingTitles.all() as Array<Record<string, unknown> & { thing_id: string; type: string }>)
        .filter(row => text.title([typeName(row.type), ...LABELS.map(field => row[field]).filter(value => typeof value === 'string')].join(' · '))).map(row => row.thing_id);
    };
    things.index = {
      seed: query => {
        const window = typeof query.time === 'number' ? { from: query.time, to: query.time } : query.time;
        const day = window.to + 2 * DAY <= 253_402_214_400_000 ? new Date(window.to + 2 * DAY).toISOString().slice(0, 10) : '9999-12-31';
        return [...(query.subjects ?? []).filter(ref => ref.collection === 'mail_fact').map(ref => ref.id), ...titledThings(query),
          ...(query.surface !== 'prefetch' ? due.all(window.to + DAY, day) as { thing_id: string }[] : []).map(row => row.thing_id),
          ...(query.changed_since !== undefined ? changed.all(query.changed_since) as { thing_id: string }[] : []).map(row => row.thing_id)];
      },
      relations: () => (reservations.all() as { thing_id: string }[]).map(row => row.thing_id),
      find: ({ refs }) => refs.filter(ref => ref.collection === 'mail_fact').map(ref => ref.id),
    };
    sources.push(things);
  }
  return sources;
};

export const situationSourceAccess = (collection: string): { verb_op: string; collection: string } | undefined => {
  const verb_op = situationSourceReadOp(collection);
  return verb_op ? { verb_op, collection: collection === 'mail_fact' ? 'mail' : collection === 'history_trace' ? 'episode' : collection } : undefined;
};
