/** D-407 slice 2 (2026-12-24) — the appointments whose time was kept on UTC.
 *
 *  From 26.12.14 to this release a time said in Chat was kept on UTC once its owner had said yes: the run after the yes
 *  had no clock (`RawOpCheckpoint.tier1_time_zone`), and neither did an AI app's call. "At eight" read 09:00 in a Dublin
 *  summer and 03:00 in New York. Each goes to the owner's own zone, where the form would have kept it.
 *
 *  ⛔ Only one unchanged since it was added. Its event may have been moved in the phone to where it belongs, and the
 *  occasion follows it on the zone it has (slice 4b): eight in New York is then kept as 13:00 UTC, which is right. Those
 *  are left as they are, and named to the owner.
 *
 *  Once per server, in D-308's order (`work-entity-date-repair-notice.ts`): the rows and the ledger in one transaction,
 *  then the history row under a fixed id, `noticed_at`, and the live push, best-effort. */
import type Database from 'better-sqlite3';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';
import { assetDateAt, isOccasionTimeZone, occasionNextDate, occasionWaitingForNext, zoneOffsetMsAt, type Occasion } from '@recued/contracts';

import type { DataRepairLedger } from '../storage/data-repair-ledger.js';
import type { createProactiveHistoryStore } from '../storage/proactive-history-store.js';
import { occasionEventLink } from './occasion-calendar-sync.js';

export const OCCASION_TIMES_ON_UTC_REPAIR_ID = 'occasion-times-on-utc-v1';

interface OccasionTime { readonly id: string; readonly title: string; readonly time: string }
export interface OccasionTimesOnUtcSummary {
  /** The owner's zone, which each of `moved` is on now. */
  readonly zone: string;
  readonly moved: readonly OccasionTime[];
  /** On UTC still: changed since they were added. */
  readonly left: readonly OccasionTime[];
}

export interface OccasionTimesOnUtcDeps {
  readonly db: Database.Database;
  readonly ledger: DataRepairLedger;
  readonly history: Pick<ReturnType<typeof createProactiveHistoryStore>, 'walkOccasions' | 'saveOccasion'>;
  readonly timeZone: () => string;
  readonly now: () => number;
}

/** A clock that reads as UTC all year: there is nothing to put right on it. */
const readsAsUtc = (zone: string, now: number): boolean => {
  const year = new Date(now).getUTCFullYear();
  return [0, 6].every(month => zoneOffsetMsAt(Date.UTC(year, month, 1), zone) === 0);
};

/** The rows put right, or null when this server has done it before. */
export const repairOccasionTimesOnUtc = (deps: OccasionTimesOnUtcDeps): OccasionTimesOnUtcSummary | null => {
  if (deps.ledger.get(OCCASION_TIMES_ON_UTC_REPAIR_ID) !== null) return null;
  const at = deps.now(); const zone = deps.timeZone();
  const today = assetDateAt(at, zone); const link = occasionEventLink(deps.db);
  const wrong = (occasion: Occasion): occasion is Occasion & { time: string } => occasion.time !== undefined && occasion.time_zone === 'UTC'
    && occasion.source === undefined
    // An appointment in the owner's calendar says itself when it is, and the occasion follows it.
    && link(occasion.id)?.adopted !== true
    // One that is over is left alone, and not named.
    && (occasionNextDate(occasion, today) !== null || occasionWaitingForNext(occasion, today) !== undefined);
  return deps.db.transaction(() => {
    const moved: OccasionTime[] = []; const left: OccasionTime[] = [];
    if (isOccasionTimeZone(zone) && !readsAsUtc(zone, at)) for (let after = ''; ;) {
      const page = deps.history.walkOccasions(after);
      if (!page.length) break;
      after = page.at(-1)!.id;
      for (const occasion of page.filter(wrong)) {
        const { id, title, time } = occasion; const row = { id, title, time };
        if (occasion.updated_at !== occasion.created_at) { left.push(row); continue; }
        // One an older server kept in a shape this one refuses stays, and holds up no other.
        try { deps.history.saveOccasion({ ...occasion, time_zone: zone }, at); moved.push(row); } catch { left.push(row); }
      }
    }
    const summary: OccasionTimesOnUtcSummary = { zone, moved, left };
    deps.ledger.record({ repair_id: OCCASION_TIMES_ON_UTC_REPAIR_ID, applied_at: at, summary });
    return summary;
  })();
};

const LISTED = 25;
const listed = (rows: readonly OccasionTime[], after = ''): string => rows.slice(0, LISTED).map(row => `\n• “${row.title}” at ${row.time}${after}`).join('')
  + (rows.length > LISTED ? `\n• …and ${rows.length - LISTED} more` : '');

/** The owner's notice, or null with nothing to say. */
export const occasionTimesOnUtcNotice = ({ zone, moved, left }: OccasionTimesOnUtcSummary): NotificationMessage | null => {
  if (!moved.length && !left.length) return null;
  const parts = ['An appointment added in Chat or by an AI app had its time kept on UTC, not on your own clock '
    + `(${zone}), so it could show, and alert you, at the wrong hour.`];
  if (moved.length) parts.push(`${moved.length === 1 ? 'This one now says' : 'These now say'} the time you gave:${listed(moved)}`);
  if (left.length) parts.push(`${left.length === 1 ? 'This one was changed since, so Recued left it' : 'These were changed since, so Recued left them'} on UTC. `
    + `If a time is wrong, open the occasion in Yours, clear its time and save, then set the time again:${listed(left, ' UTC')}`);
  const n = moved.length || left.length;
  return { title: moved.length ? `${n} appointment${n === 1 ? ' is' : 's are'} back on your own clock`
    : `Check the time of ${n} appointment${n === 1 ? '' : 's'}`, text: parts.join('\n\n') };
};

export interface OccasionTimesOnUtcBootDeps extends OccasionTimesOnUtcDeps {
  readonly auditLog: Pick<AuditLogStore, 'logActivity'>;
  readonly notifier: Pick<NotificationBlock, 'notify'>;
}
export interface OccasionTimesOnUtcBootResult { readonly applied: boolean; readonly moved: number; readonly left: number; readonly noticed: boolean }

/** Put right once, and told once. A crash before the notice is recorded tells it at the next boot. */
export const runOccasionTimesOnUtcRepairAtBoot = async (deps: OccasionTimesOnUtcBootDeps): Promise<OccasionTimesOnUtcBootResult> => {
  const applied = repairOccasionTimesOnUtc(deps) !== null;
  const record = deps.ledger.get(OCCASION_TIMES_ON_UTC_REPAIR_ID)!;
  const summary = record.summary as OccasionTimesOnUtcSummary;
  const counts = { applied, moved: summary.moved.length, left: summary.left.length };
  if (record.noticed_at !== null) return { ...counts, noticed: false };
  const message = occasionTimesOnUtcNotice(summary);
  const persisted_activity_id = `data-repair:${OCCASION_TIMES_ON_UTC_REPAIR_ID}`;
  if (message !== null) await deps.auditLog.logActivity({ activity_id: persisted_activity_id, timestamp: record.applied_at,
    action: 'notification_fired', target: OCCASION_TIMES_ON_UTC_REPAIR_ID, detail: JSON.stringify(message) });
  deps.ledger.markNoticed(OCCASION_TIMES_ON_UTC_REPAIR_ID, deps.now());
  if (message === null) return { ...counts, noticed: false };
  await deps.notifier.notify(message, undefined, { persisted_activity_id }).catch(() => undefined);
  return { ...counts, noticed: true };
};
