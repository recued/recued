/** D-427 §3.5 — a file that arrived in a connected folder, until the run it starts takes it.
 *
 *  A folder tells its files by their names alone: one that is renamed, moved or saved anew inside it leaves and arrives.
 *  People do all three. They give a file its name right after they saved it, and tidy a statement away once it is
 *  imported. So a run goes on with the file under the name it has now, and only a file that is new to the folder starts
 *  one. Told by the folder's own events, in memory: what left before the server started is no longer known.
 *
 *  A file that cannot be used is `FILE_UNAVAILABLE`, D-417's rule: the owner hears of it, and the start stays on, since
 *  the next file is another. */

import type { WarehouseEvent, WarehouseEventBus } from '@recued/warehouse-events';

import { arrivalFileShapesOf } from '../arrival-file-key.js';
import { LOCAL_FILE_READ_MAX_BYTES } from '../collections/file/file-read-handler.js';
import { FILE_LOOK_EVERY_MS, FILE_SETTLE_MAX_MS, settleFolderFile, type FolderFileSettleDeps } from '../collections/file/folder-file-settle.js';
import { parseWatchedFileRecordId } from '../collections/file/watched-folder-collection.js';

/** How long a folder may take to tell both halves of a move. */
const MOVE_MS = 10_000;
/** What left or came is remembered this long, and this many of them: a run may wait its turn behind many others. */
const KEPT_MS = 60 * 60_000;
const KEPT = 5_000;

export interface ArrivedFilesDeps extends Omit<FolderFileSettleDeps, 'stopping'> {
  readonly bus: Pick<WarehouseEventBus, 'subscribe'>;
}

/** Whether `came` may be the file that `left`: saved anew under its name, or with its size and date under another. */
const mayBe = (left: WarehouseEvent, came: WarehouseEvent): boolean =>
  left.slug === came.slug && Math.abs(came.at - left.at) <= MOVE_MS
  && (left.record_id === came.record_id
    || (typeof left.prev?.mtime === 'number' && left.prev.mtime === came.record?.mtime && left.prev.size === came.record?.size));

/** The arrival of a file that has left, as its folder told it: what left is told by its fields alone. */
const asItCame = (left: WarehouseEvent): WarehouseEvent =>
  ({ ...left, event_kind: 'created', record: { ...left.prev, ...arrivalFileShapesOf(left.prev ?? {}) } });

/** Hands a run its file: waits until the arrival's is whole, and answers the event to run on, its own or the one the file
 *  has moved to. `null`: nothing is to run. `starts`: whether an arrival would start this run. Once `stopping`, it waits
 *  no longer, and its answer counts for nothing. */
export const createArrivedFiles = (deps: ArrivedFilesDeps) => {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  /** The files that came and left, in the order the folders told it. */
  const lately: WarehouseEvent[] = [];
  for (const kind of ['created', 'deleted']) {
    deps.bus.subscribe(`data.file.*.file.${kind}`, (event) => {
      while (lately.length >= KEPT || (lately[0]?.at ?? Infinity) < now() - KEPT_MS) lately.shift();
      lately.push(event);
    });
  }
  /** Told as unusable: under another name, one may be whole by now (a download given its name at the end). */
  const refused = new Set<string>();

  /** Where the file that left at `gone` in that order is now. Its other name goes first: a new file may have taken the one
   *  it had. Never from before it came itself, so that following a file ends. */
  const wentTo = (gone: number): WarehouseEvent | undefined => {
    const left = lately[gone]!;
    const came = lately.slice(0, gone).map((one) => one.event_kind === 'created' && one.record_id === left.record_id).lastIndexOf(true);
    const moves = lately.filter((one, place) => place > came && one.event_kind === 'created' && mayBe(left, one));
    return moves.find((one) => one.record_id !== left.record_id) ?? moves[0];
  };
  const isArrival = (one: WarehouseEvent | undefined, file: WarehouseEvent): boolean =>
    one?.event_kind === 'created' && one.record_id === file.record_id && one.at === file.at;

  return async (
    arrival: WarehouseEvent, starts: (event: WarehouseEvent) => boolean, stopping: () => boolean = () => false,
  ): Promise<WarehouseEvent | null> => {
    const refuse = (file: WarehouseEvent, why: string): never => {
      refused.add(file.record_id);
      throw Object.assign(new Error(`“${String(file.record?.filename ?? 'A file')}” ${why}, so nothing was done with it.`), { code: 'FILE_UNAVAILABLE' });
    };
    let file = arrival;
    let missed: number | undefined;
    for (let first = true; ; first = false) {
      const at = parseWatchedFileRecordId(file.record_id);
      // Any other file was stored in one piece, and stays where it is.
      if (at === null) return file;
      const settled = await settleFolderFile({ ...deps, stopping }, file.record_id, file);
      if (first) {
        while (now() < arrival.at + MOVE_MS && !stopping()) await sleep(FILE_LOOK_EVERY_MS);
        const before = lately.find((one, place) => one.event_kind === 'deleted' && mayBe(one, arrival) && isArrival(wentTo(place), arrival));
        if (before !== undefined && !refused.has(before.record_id) && starts(asItCame(before))) return null;
      }
      if (stopping()) return file;
      const came = lately.findIndex((one) => isArrival(one, file));
      const gone = lately.findIndex((one, place) => place > came && one.event_kind === 'deleted' && one.record_id === file.record_id);
      const next = gone < 0 ? undefined : wentTo(gone);
      if (next !== undefined) {
        if (!starts(next)) return null;
        file = next;
        missed = undefined;
        continue;
      }
      if (gone < 0) {
        if (settled === 'changing') refuse(file, `was still being written after ${FILE_SETTLE_MAX_MS / 1000} seconds`);
        const stat = await deps.stat(at.slug, at.path).catch(() => undefined);
        if (stat?.exists === true) {
          if ((stat.size_bytes ?? 0) > LOCAL_FILE_READ_MAX_BYTES) refuse(file, `is over ${LOCAL_FILE_READ_MAX_BYTES / (1024 * 1024)} MB, more than a recipe reads`);
          refused.delete(file.record_id);
          return file;
        }
      }
      // It is not there. Its folder may tell in a moment that it left, or where it is now.
      missed ??= now();
      if (now() >= missed + MOVE_MS) {
        if (gone >= 0) return null;
        refuse(file, 'could not be read in its folder');
      }
      await sleep(FILE_LOOK_EVERY_MS);
    }
  };
};
