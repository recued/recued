/** 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — when a pursuit next comes up,
 *  for its page: a step in the morning suggestions, Ask me in the evening, and a milestone idea, each by the rule that
 *  decides it (`stepDueOn`, `eveningAsks`, `milestoneDue`), so the page says what the morning and the evening
 *  will do. Its How often said only the rule ("Weekly: a step after a week without it"): the owner worked out the day,
 *  and half of what decides it, when a pursuit last came up, was the server's alone.
 *
 *  It says too when none can come: a step and a milestone come only in a stream's suggestions, and a private pursuit
 *  only in a stream that names private items; Ask me in the evening asks only while Close the day is on. */
import { assetDateAt, calendarDayMs, nextPursuitDay, PURSUIT_CLASS_ID, pursuitCadence, pursuitIsMilestone, pursuitStepRhythm, type Asset,
  type Episode, type SituationRef, type Task, type YoursPursuitSchedule } from '@recued/contracts';
import type { MilestoneDue, MilestoneFacts } from './pursuit-milestones.js';
import type { PaceSession } from './pursuit-pace.js';
import { pursuitDayMs, stepAfterBreak, stepComesOn, stepInStretch, type StepScale } from './pursuit-steps.js';

/** The episodes recorded about a pursuit, newest first (the proactive history's `listedEpisodes`). */
export type PursuitEpisodes = (scope: { subject: SituationRef }, limit: number) => Episode[];
/** 2026-12-05 — the things that are part of a pursuit (`belongs_to` it), whatever their status (`listAssetChildren`). */
export type PursuitParts = (id: string) => readonly Asset[];
/** 2026-12-06 — the tasks for any of these pursuits (`pursuit_ids`), done or not (`listPursuitTasks`). */
export type PursuitTasks = (ids: readonly string[]) => readonly Task[];
/** 2026-12-05 (the owner: "go ahead with 1 and 2", of a teen's "Become a lawyer" set in grade 10) — the parts under a
 *  pursuit, at every depth, whose work counts as work on it: a session on "Debate club" is one on "Become a lawyer".
 *  Before, a pursuit worked on only through its parts was never done: due again every How often, its step "a good day to
 *  start" in year one and in year nine, and never a Last worked on. A part counts whatever its status, since what was
 *  done on one that later ended was still done; one marked private only for a pursuit marked private too, so private
 *  work never moves one that is not (the parts under it still count, each by its own setting). Only pursuits, each once. */
export const pursuitPartsCounted = (asset: Asset, parts: PursuitParts | undefined): Asset[] => {
  if (!parts) return [];
  const counted: Asset[] = []; const seen = new Set([asset.id]); const next = [asset.id];
  while (next.length > 0) {
    for (const part of parts(next.shift()!)) {
      if (part.class_id !== PURSUIT_CLASS_ID || seen.has(part.id)) continue;
      seen.add(part.id); next.push(part.id);
      if (part.settings.sensitive !== true || asset.settings.sensitive === true) counted.push(part);
    }
  }
  return counted;
};
/** 2026-12-16 (D-342 §84) — the milestones ahead on a pursuit's path: those counted in it ({@link pursuitPartsCounted})
 *  that are still open. Its scale reads their dates; a morning's step given under one of their names is its step. */
export const pursuitMilestonesAhead = (asset: Asset, parts: PursuitParts | undefined): Asset[] => pursuitPartsCounted(asset, parts)
  .filter((part) => pursuitIsMilestone(part) && part.deleted_at == null && (part.status === 'active' || part.status === 'lent'));
/** When the owner last did a pursuit (ms): its newest session recorded done, or the progress they last entered, on it or,
 *  given its parts, on one counted in it (`pursuitPartsCounted`). A session they skipped is not one they did. The
 *  morning's step and milestone idea, the evening's ask and the page all read it. 2026-12-06 (the owner: "a completed
 *  tasks contribute to the pursuit"; D-342 §35) — and, given its tasks, a task for it or for a part counted in it that
 *  they marked done, when they did: the task is the session. */
export const pursuitLastDone = (episodes: PursuitEpisodes, asset: Asset, parts?: PursuitParts, tasks?: PursuitTasks): number | undefined => {
  const counted = [asset, ...pursuitPartsCounted(asset, parts)];
  const times = counted.flatMap((each) => {
    const session = episodes({ subject: { collection: 'asset', id: each.id } }, 100).find((episode) => episode.outcome !== 'skipped');
    return [session?.when.from, each.readings.progress?.as_of].filter((at): at is number => typeof at === 'number');
  });
  for (const task of tasks?.(counted.map((each) => each.id)) ?? []) if (task.done && task.completed_at !== undefined) times.push(task.completed_at);
  return times.length > 0 ? Math.max(...times) : undefined;
};

/** 2026-12-24 (D-342 §102) — what is on record done for a pursuit or a part counted in it, as {@link pursuitLastDone} reads
 *  it: each session's day on the owner's clock and its words, and each finished task's. The progress entered on it is the
 *  pace's own read. */
export const pursuitSessions = (episodes: PursuitEpisodes, asset: Asset, timeZone: string, parts?: PursuitParts,
  tasks?: PursuitTasks): PaceSession[] => {
  const counted = [asset, ...pursuitPartsCounted(asset, parts)].map((each) => each.id);
  const sessions = counted.flatMap((id) => episodes({ subject: { collection: 'asset', id } }, 100)
    .filter((episode) => episode.outcome !== 'skipped')
    .map((episode) => ({ day: pursuitDayMs(episode.when.from, timeZone), said: episode.title })));
  const finished = (tasks?.(counted) ?? []).flatMap((task) => task.done && task.completed_at !== undefined
    ? [{ day: pursuitDayMs(task.completed_at, timeZone), said: task.title }] : []);
  return [...sessions, ...finished];
};

const WEEK_MS = 7 * 86_400_000;
/** 2026-12-16 (D-342 §84 slice 3; the owner: "wait until a few weeks of sessions are in, or unless user set it manually")
 *  — the different weeks a pursuit's sessions on record fall in, counted in 7-day spans from the first, on the owner's
 *  clock: each session done (not a skip, not a no), progress entered (`progress`, its history) and task done, on it or
 *  on a part counted in it, as {@link pursuitLastDone} reads them. Its first milestone idea waits for three. */
export const pursuitSessionWeeks = (episodes: PursuitEpisodes, asset: Asset, timeZone: string, parts?: PursuitParts, tasks?: PursuitTasks,
  progress?: (id: string) => readonly { readonly as_of: number }[]): number => {
  const counted = [asset, ...pursuitPartsCounted(asset, parts)];
  const times = counted.flatMap((each) => [
    ...episodes({ subject: { collection: 'asset', id: each.id } }, 100).filter((episode) => episode.outcome !== 'skipped')
      .map((episode) => episode.when.from),
    // The progress on file too, which a history from before it was kept may not hold.
    ...[...(progress?.(each.id) ?? []), ...(each.readings.progress ? [each.readings.progress] : [])].map((reading) => reading.as_of)]);
  for (const task of tasks?.(counted.map((each) => each.id)) ?? []) if (task.done && task.completed_at !== undefined) times.push(task.completed_at);
  const days = times.filter((at): at is number => typeof at === 'number').map((at) => pursuitDayMs(at, timeZone));
  if (days.length === 0) return 0;
  const first = Math.min(...days);
  return new Set(days.map((day) => Math.floor((day - first) / WEEK_MS))).size;
};
/** 2026-12-16 (D-342 §84 slice 3) — what a pursuit's next milestone idea waits for, as the morning and its page read it
 *  (`MilestoneFacts`): its weeks of sessions, a milestone ahead on its path, when the newest one on it was made (ended
 *  or not, never one deleted), when its last idea was given (`last_idea_at`), and a break (`stepAfterBreak`, by its How
 *  often, weekly when Off; 2026-12-21, D-342 §95: and its scale, where given). */
export const pursuitMilestoneFacts = (asset: Asset, read: {
  readonly episodes: PursuitEpisodes;
  readonly parts?: PursuitParts;
  readonly tasks?: PursuitTasks;
  readonly progress?: (id: string) => readonly { readonly as_of: number }[];
  readonly last_done?: number;
  readonly last_idea_at?: number;
  /** 2026-12-21 (D-342 §95) — its step scale (`pursuitStepScale`), for the break against the steps as they come. */
  readonly scale?: StepScale;
  readonly now: number;
  readonly time_zone: string;
}): MilestoneFacts => {
  const made = pursuitPartsCounted(asset, read.parts).filter((part) => pursuitIsMilestone(part) && part.deleted_at == null).map((part) => part.created_at);
  // 2026-12-21 (D-342 §95) — a break against its steps as they come, by its scale where given.
  const rhythm = { ...pursuitStepRhythm(asset.settings), ...(read.scale !== undefined ? { scale: read.scale } : {}) };
  const on_break = read.last_done !== undefined
    && stepAfterBreak(rhythm, pursuitDayMs(read.last_done, read.time_zone), pursuitDayMs(read.now, read.time_zone));
  return { session_weeks: pursuitSessionWeeks(read.episodes, asset, read.time_zone, read.parts, read.tasks, read.progress),
    ...(pursuitMilestonesAhead(asset, read.parts).length > 0 ? { milestone_ahead: true } : {}),
    ...(made.length > 0 ? { milestone_set_at: Math.max(...made) } : {}),
    ...(read.last_idea_at !== undefined ? { last_idea_at: read.last_idea_at } : {}),
    ...(on_break ? { on_break: true } : {}) };
};

/** 2026-12-16 (D-342 §84 slice 4) — the days the owner said no to a pursuit (`said_no`, kept `declined`), once each, on
 *  their clock (`pursuitDayMs`), from its last 100 records: two of them running end a date's last weeks
 *  ({@link pursuitStepScale}). */
export const pursuitNoDays = (episodes: PursuitEpisodes, asset: Asset, timeZone: string): number[] =>
  [...new Set(episodes({ subject: { collection: 'asset', id: asset.id } }, 100).filter((episode) => episode.declined === true)
    .map((episode) => pursuitDayMs(episode.when.from, timeZone)))];

/** 2026-12-16 (D-342 §84) — what moves a pursuit's steps off its floor (`StepScale`), as the morning, the evening and its
 *  page all read it: each milestone still ahead among the parts counted in it (`pursuitPartsCounted`), from the day the
 *  milestone was made; its own target date, from the day that counts from (`date_since`), unless its number is judged
 *  (`pace`: on track, behind or far behind: a total with numbers goes by them) or its target is reached; and whether it
 *  is behind or far behind. None: its floor.
 *
 *  2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it: the close asks once
 *  whether the date still stands … and the scale follows the answer") — less a date two of its noes (`noes`,
 *  {@link pursuitNoDays}) fell in the last weeks of ({@link stepInStretch}), each after the day it was last done
 *  (`last_done`), the day the date's pursuit or milestone was last written (a date set or moved counts afresh), and the
 *  day an evening before today asked whether that date stands (`checked`, by the one it is the date of): listed as
 *  `ended`, for the evening to ask. The ask is the answer kept: from the next day, the stretch is back unless the date
 *  moved or ended. */
export const pursuitStepScale = (asset: Asset, facts: {
  readonly parts?: PursuitParts;
  readonly pace?: { readonly state: string };
  readonly target_reached?: boolean;
  readonly date_since?: number;
  readonly noes?: readonly number[];
  readonly last_done?: number;
  readonly checked?: (of: string) => number | undefined;
  readonly now: number;
  readonly time_zone: string;
}): StepScale | undefined => {
  const today = calendarDayMs(assetDateAt(facts.now, facts.time_zone)) ?? facts.now;
  const dayOn = (on: unknown): number | undefined => (typeof on === 'string' ? calendarDayMs(on) ?? undefined : undefined);
  const dates: Array<{ since: number; on: number }> = [];
  const ended: Array<{ of: string; target_on: string }> = [];
  const done = facts.last_done !== undefined ? pursuitDayMs(facts.last_done, facts.time_zone) : -Infinity;
  const add = (of: Asset, date: { since: number; on: number }): void => {
    const checked = facts.checked?.(of.id);
    const after = Math.max(done, pursuitDayMs(of.updated_at, facts.time_zone), checked !== undefined && checked < today ? checked : -Infinity);
    const running = (facts.noes ?? []).filter((no) => no > after && stepInStretch(date, no));
    if (running.length >= 2) ended.push({ of: of.id, target_on: of.dates.target_on as string });
    else dates.push(date);
  };
  for (const part of pursuitMilestonesAhead(asset, facts.parts)) {
    const on = dayOn(part.dates.target_on);
    if (on !== undefined && on >= today) add(part, { since: calendarDayMs(assetDateAt(part.created_at, facts.time_zone)) ?? part.created_at, on });
  }
  const state = facts.pace?.state;
  const judged = state === 'on_track' || state === 'behind' || state === 'far_behind';
  const own = dayOn(asset.dates.target_on);
  if (!judged && facts.target_reached !== true && own !== undefined && own >= today && facts.date_since !== undefined) {
    add(asset, { since: facts.date_since, on: own });
  }
  const behind = state === 'behind' || state === 'far_behind';
  return dates.length > 0 || behind || ended.length > 0
    ? { ...(dates.length > 0 ? { dates } : {}), ...(behind ? { behind: true } : {}), ...(ended.length > 0 ? { ended } : {}) } : undefined;
};

/** What a pursuit's page is told from: the pursuit, now and the owner's zone, when it was last done (`last_done`), last
 *  offered a step (`offered`) and last asked about in an evening (`asked`), when a milestone idea can next come
 *  (`milestone`: `undefined` for one that has nothing to judge one from, `null` for one that never gets one), whether the
 *  suggestions can offer it a step (`suggestions`), and whether Close the day is on (`close_day`). */
export interface PursuitScheduleFacts {
  readonly asset: Asset;
  readonly now: number;
  readonly time_zone: string;
  readonly last_done?: number;
  readonly offered?: number;
  readonly asked?: string;
  readonly milestone?: MilestoneDue | null;
  readonly suggestions: 'on' | 'off' | 'private_off';
  readonly close_day: boolean;
  /** 2026-12-07 (D-342 §42 slice 3) — where it stands against its number by its date (`pursuitPace`), if it has one. */
  readonly pace?: YoursPursuitSchedule['pace'];
  /** 2026-12-08 (D-342 §51) — the day it comes up again, when the owner said no to it until then. */
  readonly paused_until?: string;
  /** 2026-12-11 (D-342 §56) — its progress is at or past its target (`pursuitTargetDone`). */
  readonly target_reached?: true;
  /** 2026-12-16 (D-342 §84) — what moves its steps off their floor (`pursuitStepScale`), as the morning reads it. */
  readonly scale?: StepScale;
  /** 2026-12-24 (D-342 §103) — the day of its own date, where a step for the whole of it comes then (`pursuitWholeOn`). */
  readonly whole_on?: number;
}

/** A day as `calendarDayMs` gives it (its start, UTC), as YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const pursuitSchedule = (facts: PursuitScheduleFacts): YoursPursuitSchedule => {
  const { asset, time_zone: zone } = facts;
  const today = assetDateAt(facts.now, zone);
  // 2026-12-08 (D-342 §47) — none at all while its How often is Off (`how` undefined): its rhythm is then not read.
  const how = pursuitCadence(asset.settings);
  // 2026-12-05 — and its Days of week: each comes on the first of them from the day its How often is up.
  const rhythm = pursuitStepRhythm(asset.settings); const days = rhythm.days;
  const lastDone = facts.last_done !== undefined ? assetDateAt(facts.last_done, zone) : undefined;
  const later = (day: string): string => (day > today ? day : today);
  // The step: the morning's own rule, from the same facts.
  const candidate = { id: asset.id, ...rhythm, ...(facts.last_done !== undefined ? { last_done: facts.last_done } : {}),
    ...(facts.scale !== undefined ? { scale: facts.scale } : {}), ...(facts.whole_on !== undefined ? { whole_on: facts.whole_on } : {}) };
  const comes = stepComesOn(candidate, facts.offered, zone, facts.now);
  // 2026-12-26 — the first of its days once a pause is over, as the morning has it: paused until a Sunday and brought up
  // only on Saturdays, it comes that Saturday, not on the Sunday its page named.
  const back = facts.paused_until !== undefined ? nextPursuitDay(days, facts.paused_until) : undefined;
  // 2026-12-06 (D-342 §39) — a milestone has no step of its own: it is a date on the path.
  const step: YoursPursuitSchedule['step'] = pursuitIsMilestone(asset) ? { off: 'milestone' } : how === undefined ? { off: 'how_often_off' }
    : facts.suggestions === 'off' ? { off: 'no_suggestions' }
    : facts.suggestions === 'private_off' ? { off: 'private' }
      // 2026-12-08 (D-342 §51) — paused, from the day the no names at the earliest.
      : { from: back !== undefined && back > dayOf(comes) ? back : dayOf(comes),
        ...(facts.paused_until !== undefined ? { paused_until: facts.paused_until } : {}),
        ...(facts.offered !== undefined ? { last_on: assetDateAt(facts.offered, zone) } : {}) };
  // The evening, as the notice goes by (`eveningAsks`). 2026-12-16 (D-342 §84; the owner: "go with your proposal") — on
  // its step's days, an evening's ask counted as one: tonight where this morning offered it one and no evening has asked
  // yet, else the day its step next comes after the last evening that asked (`last_on`). Until then a daily one was
  // asked every evening of its days, whatever the morning did.
  let evening: YoursPursuitSchedule['evening'];
  if (asset.settings.evening === true) {
    if (how === undefined) evening = { off: 'how_often_off' };
    else if (!facts.close_day) evening = { off: 'close_day_off' };
    else {
      const asked_on = facts.asked !== undefined ? calendarDayMs(facts.asked) ?? undefined : undefined;
      const tonight = facts.asked !== today && facts.offered !== undefined && assetDateAt(facts.offered, zone) === today;
      const next = stepComesOn({ ...candidate, ...(asked_on !== undefined ? { asked_on } : {}) }, facts.offered, zone, facts.now);
      evening = back !== undefined && facts.paused_until !== undefined
        ? { from: back > dayOf(next) ? back : dayOf(next), paused_until: facts.paused_until }
        : { from: tonight ? today : later(dayOf(next)), ...(facts.asked !== undefined ? { last_on: facts.asked } : {}) };
    }
  }
  const milestone = facts.milestone && facts.suggestions === 'on'
    ? { from: [later(assetDateAt(facts.milestone.at, zone)), facts.paused_until ?? ''].sort().at(-1)!,
      ...(facts.milestone.once_moved ? { once_moved: true as const } : {}),
      ...(facts.milestone.waits !== undefined ? { waits: facts.milestone.waits } : {}) } : undefined;
  return { pursuit_id: asset.id, today, ...(lastDone !== undefined ? { last_done_on: lastDone } : {}), step,
    ...(evening !== undefined ? { evening } : {}), ...(milestone !== undefined ? { milestone } : {}),
    ...(facts.pace !== undefined ? { pace: facts.pace } : {}), ...(facts.target_reached ? { target_reached: true as const } : {}) };
};
