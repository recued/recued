/** The errors a mailbox, a calendar or a folder met in the last 24 hours, as its health tells them.
 *
 *  ⛔ Each provider used to add to a number that nothing took from. One request that failed made a mailbox "behind" until the
 *  server was started again: every read of it told an AI so, and a follow-up that sends itself was held for review. ⛔ LIVE,
 *  2026-12-23: a goal told its owner so over a mailbox that had synced seven seconds before. */
import type { CollectionHealth } from '@recued/contracts';

const DAY_MS = 86_400_000;
/** More than these in a day are counted as these. */
const KEPT = 1_000;

export interface RecentErrors {
  readonly error_count_24h: number;
  /** When the last of them was. Absent when there is none, or nobody can say. */
  readonly last_error_at?: number;
}

export const createRecentErrors = (now: () => number): { readonly add: () => void; readonly health: () => RecentErrors } => {
  let times: number[] = [];
  const recent = (): number[] => { const from = now() - DAY_MS; times = times.filter((at) => at > from); return times; };
  return {
    add: () => { times = [...recent(), now()].slice(-KEPT); },
    health: () => { const kept = recent(); return { error_count_24h: kept.length, ...(kept.length > 0 ? { last_error_at: Math.max(...kept) } : {}) }; },
  };
};

/** A provider's errors and those met here, as one. `synced_at`: when a whole sync last succeeded and none has failed since.
 *  Such a sync read all that waited, an email that had failed before included, so errors from before it say nothing of now. */
export const errorsHealth = (all: readonly RecentErrors[], synced_at: number | null): Pick<CollectionHealth, 'error_count_24h' | 'synced_since_errors'> => {
  const some = all.filter((one) => one.error_count_24h > 0);
  const healed = some.length > 0 && synced_at !== null && some.every((one) => one.last_error_at !== undefined && one.last_error_at <= synced_at);
  return { error_count_24h: some.reduce((sum, one) => sum + one.error_count_24h, 0), ...(healed ? { synced_since_errors: true as const } : {}) };
};
