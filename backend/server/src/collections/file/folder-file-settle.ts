/** D-417 slice 2 — a file in a connected folder may still be being written when its arrival starts a run.
 *
 *  The watch reports a new file once its writes pause for half a second (`fs-adapter.ts`). A scanner that sends a page
 *  at a time, or a copy over a slow network, pauses for longer, so a run could take the first page for the file; the
 *  rest arrives as a change, which starts nothing. So before a save or an email takes its bytes, a file that changed
 *  lately is watched until it has stayed the same for {@link FILE_QUIET_MS}.
 *
 *  ⚠ NEITHER ITS DATE NOR ITS CLOCK SAYS IT IS WHOLE. A copy in progress may carry an old modified date (its
 *  original's, or the 1984 the Finder gives one it is still copying). With a date set to 1984 at its start, a file
 *  that grew for six seconds kept that date, and only the disk's own change time moved (macOS, 2026-12-22), so that
 *  time (`changed_at_ms`) decides. And a network drive's clock may be minutes off ours, so it only says which files to
 *  watch; how long one stayed the same is counted here. */

import type { WarehouseEvent } from '@recued/warehouse-events';

import { parseWatchedFileRecordId } from './watched-folder-collection.js';
import { isMutationCapable, type AdapterRecordStat, type FileAdapterInstance } from './adapter-registry.js';

/** How long a file must stay the same to count as whole. */
export const FILE_QUIET_MS = 10_000;
/** How long a file that keeps changing is waited for. */
export const FILE_SETTLE_MAX_MS = 90_000;
/** A file its disk says last changed longer ago than this is whole. */
export const FILE_RECENT_MS = 10 * 60_000;
export const FILE_LOOK_EVERY_MS = 500;

export interface FolderFileSettleDeps {
  /** A folder's file as it is on its disk now. */
  readonly stat: (slug: string, path: string) => Promise<AdapterRecordStat | undefined>;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The server is stopping: wait no longer. The run that follows is refused, and its event kept for the next start. */
  readonly stopping?: () => boolean;
}

/** `still`: it can be read whole, or the read that follows says why it cannot (gone, or its folder is away). */
export type FolderFileSettled = 'still' | 'changing';

/** Wait for a folder's file to be whole. Any other file is: it was stored in one piece. `told`: the event its folder told
 *  of it with; unchanged since then, it has stayed the same that long already. */
export const settleFolderFile = async (
  deps: FolderFileSettleDeps, file_id: string, told?: Pick<WarehouseEvent, 'at' | 'record'>,
): Promise<FolderFileSettled> => {
  const at = parseWatchedFileRecordId(file_id);
  if (at === null) return 'still';
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const look = async (): Promise<{ readonly key: string; readonly changed: number; readonly as_told: boolean } | null> => {
    const stat = await deps.stat(at.slug, at.path).catch(() => undefined);
    if (stat?.exists !== true) return null;
    const changed = Math.max(stat.changed_at_ms ?? 0, stat.modified_at_ms ?? 0);
    const { size, mtime } = told?.record ?? {};
    return { key: `${stat.size_bytes}:${changed}`, changed,
      as_told: told !== undefined && changed <= told.at && stat.size_bytes === size && stat.modified_at_ms === mtime };
  };
  const started = now();
  let seen = await look();
  if (seen === null || started - seen.changed > FILE_RECENT_MS) return 'still';
  let since = seen.as_told ? told!.at : started;
  while (now() - since < FILE_QUIET_MS && deps.stopping?.() !== true) {
    if (now() - started >= FILE_SETTLE_MAX_MS) return 'changing';
    await sleep(FILE_LOOK_EVERY_MS);
    const next = await look();
    if (next === null) return 'still';
    if (next.key !== seen.key) since = now();
    seen = next;
  }
  return 'still';
};

type FolderStack = { readonly getLiveAdapter: (slug: string) => FileAdapterInstance | undefined } | undefined;

/** A file as it is in the folders connected now. */
export const folderFileStat = (stack: FolderStack): FolderFileSettleDeps['stat'] => async (slug, path) => {
  const adapter = stack?.getLiveAdapter(slug);
  return adapter && isMutationCapable(adapter) ? adapter.statRecord(path) : undefined;
};

/** That wait, over the folders connected now. */
export const folderFileSettler = (stack: FolderStack) => (file_id: string): Promise<FolderFileSettled> =>
  settleFolderFile({ stat: folderFileStat(stack) }, file_id);
