/**
 * D-342 §51 (2026-12-08; the owner: "is the dated pause just like a bad day or dont feel like doing on closing just more
 * specific so it can ride along with those?", then "go with the chat slice and dated pause") — a pursuit the owner said no
 * to until a day. It rides along with their other noes: a record, in their words, in its History. What a model reads each
 * morning cannot hold it off for weeks and bring it back on its day (a date it must count from is not read as how long),
 * so the host keeps it: no step, evening question or milestone idea until the day the no names.
 */
import { isAssetDate, shiftAssetDate, type Episode } from '@recued/contracts';

/** 2026-12-11 (D-342 §53) — the day a no can pause its pursuit until, by the chat's `episode.record` or on the pursuit's page
 *  in Yours alike: a YYYY-MM-DD after the day of the no (`on`), within a year of it. Longer is How often's Off (§47). */
export const pauseUntilFits = (on: string, until: unknown): until is string =>
  typeof until === 'string' && isAssetDate(until) && until > on && until <= shiftAssetDate(on, { amount: 12, unit: 'months' });

/** The day a pursuit may come up again, when it is paused: the latest no of it that names one (`Episode.until`; `episodes`
 *  newest first, as `listedEpisodes` gives them), still after `today`, with no session of it since the day of that no
 *  (`lastDone`, the day it was last done, its parts' and tasks' counted). `undefined` when it is not paused: a session after
 *  the no, or the no deleted from its History, ends it. */
export const pursuitPausedUntil = (episodes: readonly Episode[], today: string, dayOf: (at: number) => string, lastDone?: string,
  liftedAt?: number): string | undefined => {
  const pause = episodes.find((episode) => episode.declined === true && typeof episode.until === 'string');
  if (pause === undefined || pause.until! <= today) return undefined;
  // 2026-12-11 (D-342 §52; the owner: "yes do the pause lift") — nor one the owner brought back before its day
  //   (`pursuitPauseLiftedAt`): a no written after that holds it off again.
  if (liftedAt !== undefined && pause.updated_at <= liftedAt) return undefined;
  return lastDone !== undefined && lastDone > dayOf(pause.when.from) ? undefined : pause.until;
};
