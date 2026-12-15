/** D-342 §43 (2026-12-07; the owner, of a summary on each pursuit: "I do have concerns that it will backfire and steer model
 *  in unexpected way", then "go") — how a pursuit has gone, for its own page alone: nothing a model reads carries it. It is
 *  counted from what the page's History is made of (§37): the records of the pursuit and of the parts counted in it, each
 *  once, and the tasks for any of them that were done. A record reads as the morning reads it (`sources.ts`): a no is a
 *  no, a skip a skip, the rest done; a day with a record of each is a day it was done; a task finished is a day done. */
import { assetDateAt, shiftAssetDate, YOURS_PURSUIT_OUTLINE_RECENT_DAYS, type Episode, type Task, type YoursPursuitOutline } from '@recued/contracts';

/** The most records of a pursuit, or of one of its parts, read to count. */
export const PURSUIT_OUTLINE_READ = 5_000;

/** How `episodes` (each once) and `tasks` add up on the owner's clock; none when nothing is recorded. */
export const pursuitOutline = (input: { readonly pursuit_id: string; readonly episodes: readonly Episode[]; readonly tasks: readonly Task[]; readonly now: number;
  readonly timeZone: string }): YoursPursuitOutline | undefined => {
  const day = (at: number): string => assetDateAt(at, input.timeZone);
  const days = new Map<string, 'done' | 'skipped'>(); let declined = 0;
  for (const episode of input.episodes) {
    if (episode.declined === true) { declined += 1; continue; }
    const on = day(episode.when.from);
    if (days.get(on) !== 'done') days.set(on, episode.outcome === 'skipped' ? 'skipped' : 'done');
  }
  for (const task of input.tasks) if (task.done && task.completed_at !== undefined) days.set(day(task.completed_at), 'done');
  const done = [...days].flatMap(([on, outcome]) => (outcome === 'done' ? [on] : [])).sort();
  const skipped = [...days.values()].filter((outcome) => outcome === 'skipped').length;
  if (done.length === 0 && skipped === 0 && declined === 0) return undefined;
  const from = shiftAssetDate(day(input.now), { amount: YOURS_PURSUIT_OUTLINE_RECENT_DAYS - 1, unit: 'days' }, -1);
  return { pursuit_id: input.pursuit_id, sessions: done.length, ...(done.length > 0 ? { since: done[0] } : {}), recent: done.filter((on) => on >= from).length, declined, skipped };
};
