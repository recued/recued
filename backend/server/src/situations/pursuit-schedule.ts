/** 2026-11-30 (the owner: "it is a better way for user to see what to expect from model") — when a pursuit next comes up,
 *  for its page: a step in the morning suggestions, Ask me in the evening, and a milestone idea, each by the rule that
 *  decides it (`stepDueOn`, `eveningDueOn`, `milestoneDue`), so the page says what the morning and the evening
 *  will do. Its How often said only the rule ("Weekly: a step after a week without it"): the owner worked out the day,
 *  and half of what decides it, when a pursuit last came up, was the server's alone.
 *
 *  It says too when none can come: a step and a milestone come only in a stream's suggestions, and a private pursuit
 *  only in a stream that names private items; Ask me in the evening asks only while Close the day is on. */
import { assetDateAt, nextPursuitDay, PURSUIT_CLASS_ID, PURSUIT_HOW_OFTEN_DAYS, pursuitDays, pursuitCadence, pursuitIsMilestone, type Asset, type Episode,
  type SituationRef, type Task, type YoursPursuitSchedule } from '@recued/contracts';
import { eveningDueOn } from './pursuit-evening-asks.js';
import type { MilestoneDue } from './pursuit-milestones.js';
import { stepComesOn } from './pursuit-steps.js';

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
  /** 2026-12-11 (D-342 §56) — its progress is at or past its target (`pursuitTargetStanding`). */
  readonly target_reached?: true;
}

/** A day as `calendarDayMs` gives it (its start, UTC), as YYYY-MM-DD. */
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export const pursuitSchedule = (facts: PursuitScheduleFacts): YoursPursuitSchedule => {
  const { asset, time_zone: zone } = facts;
  const today = assetDateAt(facts.now, zone);
  // 2026-12-08 (D-342 §47) — none at all while its How often is Off (`how` undefined): `every` is then not read.
  const how = pursuitCadence(asset.settings); const every = PURSUIT_HOW_OFTEN_DAYS[how ?? 'weekly'];
  // 2026-12-05 — and its Days of week: each comes on the first of them from the day its How often is up.
  const days = pursuitDays(asset.settings);
  const lastDone = facts.last_done !== undefined ? assetDateAt(facts.last_done, zone) : undefined;
  const later = (day: string): string => (day > today ? day : today);
  // The step: the morning's own rule, from the same facts.
  const comes = stepComesOn({ id: asset.id, every_days: every, days, ...(facts.last_done !== undefined ? { last_done: facts.last_done } : {}) },
    facts.offered, zone, facts.now);
  // 2026-12-06 (D-342 §39) — a milestone has no step of its own: it is a date on the path.
  const step: YoursPursuitSchedule['step'] = pursuitIsMilestone(asset) ? { off: 'milestone' } : how === undefined ? { off: 'how_often_off' }
    : facts.suggestions === 'off' ? { off: 'no_suggestions' }
    : facts.suggestions === 'private_off' ? { off: 'private' }
      // 2026-12-08 (D-342 §51) — paused, from the day the no names at the earliest.
      : { from: facts.paused_until !== undefined && facts.paused_until > dayOf(comes) ? facts.paused_until : dayOf(comes),
        ...(facts.paused_until !== undefined ? { paused_until: facts.paused_until } : {}),
        ...(facts.offered !== undefined ? { last_on: assetDateAt(facts.offered, zone) } : {}) };
  // The evening, as the notice goes by (`eveningAsks`): a daily one every evening of its days; another its How often after
  // the later of the last evening that asked and the last session, on the first of its days from then.
  let evening: YoursPursuitSchedule['evening'];
  if (asset.settings.evening === true) {
    if (how === undefined) evening = { off: 'how_often_off' };
    else if (!facts.close_day) evening = { off: 'close_day_off' };
    else if (facts.paused_until !== undefined) evening = { from: nextPursuitDay(days, facts.paused_until), paused_until: facts.paused_until };
    else if (how === 'daily') evening = { every_evening: true };
    else {
      // Asked today already (`last_on`), it next asks its How often on.
      const next = eveningDueOn(facts.asked, lastDone, every);
      evening = { from: nextPursuitDay(days, next === undefined ? today : later(next)), ...(facts.asked !== undefined ? { last_on: facts.asked } : {}) };
    }
  }
  const milestone = facts.milestone && facts.suggestions === 'on'
    ? { from: [later(assetDateAt(facts.milestone.at, zone)), facts.paused_until ?? ''].sort().at(-1)!,
      ...(facts.milestone.once_moved ? { once_moved: true as const } : {}) } : undefined;
  return { pursuit_id: asset.id, today, ...(lastDone !== undefined ? { last_done_on: lastDone } : {}), step,
    ...(evening !== undefined ? { evening } : {}), ...(milestone !== undefined ? { milestone } : {}),
    ...(facts.pace !== undefined ? { pace: facts.pace } : {}), ...(facts.target_reached ? { target_reached: true as const } : {}) };
};
