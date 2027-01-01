/** D-446 — after an update, the owner sees what concerns them, once, and ticks it off in their own time.
 *
 *  The server keeps which points it has seen, so a version that was skipped is made up, and a start without new ones reads
 *  nothing more. Whom a point concerns is asked once, at that start: what an owner sets up later came with the new version. */

import type Database from 'better-sqlite3';

import type { AfterUpdateList } from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { AuditLogStore } from '@recued/storage';

import { UPDATES_PLACE } from '../ask-landing-answer-link.js';
import type { OwnerSetup } from './owner-setup.js';
import { AFTER_UPDATE_POINTS, type AfterUpdatePoint } from './points.js';

/** How many titles the message names. The card in the app covers half a phone at ten, and runs lines together: so one paragraph. */
const NAMED = 3;

interface PointRow {
  readonly point_id: string;
  readonly seen_at: number;
  /** The names it was about, as JSON; NULL where it did not concern the owner. */
  readonly names: string | null;
  readonly done_at: number | null;
}

/** What was asked of a point, and whom it concerned: null is nobody here. */
interface Asked {
  readonly point: AfterUpdatePoint;
  readonly names: readonly string[] | null;
}

export interface AfterUpdateStore {
  unseen(): readonly AfterUpdatePoint[];
  keep(asked: readonly Asked[], at: number): void;
  list(): AfterUpdateList;
  /** False for a point that never concerned this owner. */
  setDone(id: string, done: boolean, at: number): boolean;
}

export const createAfterUpdateStore = (
  db: Database.Database,
  points: readonly AfterUpdatePoint[] = AFTER_UPDATE_POINTS,
): AfterUpdateStore => {
  db.exec(`CREATE TABLE IF NOT EXISTS after_update_points (
    point_id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, names TEXT, done_at INTEGER)`);
  const all = db.prepare('SELECT * FROM after_update_points');
  const insert = db.prepare('INSERT OR IGNORE INTO after_update_points (point_id, seen_at, names) VALUES (?, ?, ?)');
  const mark = db.prepare('UPDATE after_update_points SET done_at = ? WHERE point_id = ? AND names IS NOT NULL');
  const rows = (): Map<string, PointRow> => new Map((all.all() as PointRow[]).map((row) => [row.point_id, row]));
  return {
    unseen: () => {
      const seen = rows();
      return points.filter(({ id }) => !seen.has(id));
    },
    keep: db.transaction((asked: readonly Asked[], at: number) => {
      for (const { point, names } of asked) insert.run(point.id, at, names === null ? null : JSON.stringify(names));
    }),
    list: () => {
      const seen = rows();
      return {
        points: points
          .flatMap(({ id, title, text, open }) => {
            const row = seen.get(id);
            if (row === undefined || row.names === null) return [];
            return [{ at: row.seen_at, view: {
              id, title, text, names: JSON.parse(row.names) as string[], ...(open !== undefined ? { open } : {}), done: row.done_at !== null,
            } }];
          })
          .sort((a, b) => b.at - a.at)
          .map(({ view }) => view),
      };
    },
    setDone: (id, done, at) => mark.run(done ? at : null, id).changes === 1,
  };
};

export const afterUpdateMessage = (titles: readonly string[], publicBaseUrl: string | null): NotificationMessage => ({
  title: titles.length === 1 ? 'After the update: 1 thing to look at' : `After the update: ${titles.length} things to look at`,
  text: [
    ...titles.slice(0, NAMED),
    ...(titles.length > NAMED ? [`And ${titles.length - NAMED} more`] : []),
    'Settings → Updates says why, and where to do it',
  ].map((sentence) => `${sentence}.`).join(' '),
  ...(publicBaseUrl === null ? {} : { link_url: `${publicBaseUrl}/${UPDATES_PLACE}` }),
});

export interface AfterUpdateDeps {
  readonly store: Pick<AfterUpdateStore, 'unseen' | 'keep'>;
  readonly owner: () => OwnerSetup;
  readonly auditLog: Pick<AuditLogStore, 'logActivity'>;
  /** Absent: this start cannot tell the owner. It keeps nothing, so that a later one does. */
  readonly notifier: Pick<NotificationBlock, 'notify'> | undefined;
  readonly publicBaseUrl: string | null;
  readonly now: () => number;
  readonly warn: (line: string) => void;
}

/** ⛔ A question that fails shows its point: one too many is seen and ticked off, one too few is never missed. */
const ask = (point: AfterUpdatePoint, owner: OwnerSetup, warn: (line: string) => void): Asked => {
  try {
    const concerned = point.concerns(owner);
    if (typeof concerned === 'boolean') return { point, names: concerned ? [] : null };
    return { point, names: concerned.length === 0 ? null : [...new Set(concerned)] };
  } catch (error) {
    warn(`[after-update] ${point.id}: whom it concerns could not be read, so it is shown: `
      + (error instanceof Error ? error.message : String(error)));
    return { point, names: [] };
  }
};

/** At the start: the points that came with this version, and a message about those that concern the owner. Answers how many. */
export const tellAfterUpdateAtBoot = async (deps: AfterUpdateDeps): Promise<number> => {
  const { notifier } = deps;
  if (notifier === undefined) return 0;
  const unseen = deps.store.unseen();
  if (unseen.length === 0) return 0;
  const owner = deps.owner();
  const asked = unseen.map((point) => ask(point, owner, deps.warn));
  const theirs = asked.filter(({ names }) => names !== null).map(({ point }) => point);
  const now = deps.now();
  if (theirs.length === 0) {
    deps.store.keep(asked, now);
    return 0;
  }
  const message = afterUpdateMessage(theirs.map(({ title }) => title), deps.publicBaseUrl);
  // The history first, under a name that a second try writes over; then what was seen; then the live message.
  const persisted_activity_id = `after-update:${theirs[0]!.id}`;
  await deps.auditLog.logActivity({
    activity_id: persisted_activity_id,
    timestamp: now,
    action: 'notification_fired',
    target: 'after-update',
    detail: JSON.stringify({ ...message, link_url: message.link_url ?? UPDATES_PLACE }),
  });
  deps.store.keep(asked, now);
  try {
    await notifier.notify(message, undefined, { persisted_activity_id, ui_link_url: UPDATES_PLACE });
  } catch {
    // The message is in the history and the points are in Settings → Updates.
  }
  return theirs.length;
};
