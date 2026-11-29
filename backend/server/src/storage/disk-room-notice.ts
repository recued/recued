/** D-403 slice 6 — telling the owner when the disk runs low or fills, and which kind of data grew
 *  most in the last 30 days.
 *
 *  A NOTIFICATION, never an ask: nothing is decided here and nothing is deleted. The owner,
 *  2026-11-27: *"the storage should be as much as the user or system allows"*, and, confirmed the
 *  same day, at a limit Recued stops storing new copies and tells them; it never deletes on its own.
 *  The levels come from `disk-room.ts`, whose margin keeps a disk resting on a line from sending a
 *  message each time it crosses it. */
import { formatPressureBytes, type StorageGrowingKind } from '@recued/contracts';
import type { NotificationMessage } from '@recued/notification';
import type { DiskRoomLevel, DiskRoomMonitor, DiskRoomReading } from './disk-room.js';

/** Where the owner sees what takes space and deletes a kind's older items. */
export const buildStorageSurfaceLink = (baseUrl: string | null): string | null =>
  baseUrl === null ? null : `${baseUrl}/#settings/server/storage`;

export interface DiskRoomNoticeInput {
  reading: DiskRoomReading;
  previous: DiskRoomLevel;
  growing?: StorageGrowingKind;
  link?: string;
}

/** The message a change of level sends, or `undefined` when it sends none (low → ok). */
export const describeDiskRoomNotice = (input: DiskRoomNoticeInput): NotificationMessage | undefined => {
  const { reading, previous, growing, link } = input;
  const free = reading.free_bytes === null ? 'an unknown amount' : formatPressureBytes(reading.free_bytes);
  const floor = formatPressureBytes(reading.floor_bytes);
  const grew = growing ? ` ${growing.label} grew most in the last 30 days (+${formatPressureBytes(growing.added_bytes_30d)}).` : '';
  const where = ' Settings → Server → Storage shows what takes space, and deletes a kind\'s older items when you choose.';
  const withLink = (message: NotificationMessage): NotificationMessage => (link ? { ...message, link_url: link } : message);
  if (reading.level === 'full') {
    return withLink({
      title: 'Storage full: new mail and calendar copies are waiting',
      text: `Your server's disk has ${free} free, at the ${floor} Recued keeps free. New mail and calendar copies `
        + `wait until there is room. Nothing has been deleted.${grew}${where}`,
    });
  }
  if (previous === 'full') {
    return withLink({
      title: 'Storage has room again',
      text: `Your server's disk has ${free} free. Mail and calendar copies are being stored again.`
        + (reading.level === 'low' ? ` The disk is still nearly full: Recued keeps ${floor} free.${grew}${where}` : ''),
    });
  }
  if (reading.level === 'low') {
    return withLink({
      title: 'Storage nearly full',
      text: `Your server's disk has ${free} free. Recued keeps ${floor} free, and at that point new mail and `
        + `calendar copies wait for room. Nothing is deleted on its own.${grew}${where}`,
    });
  }
  return undefined;
};

export interface DiskRoomNotifierDeps {
  monitor: Pick<DiskRoomMonitor, 'onLevelChange'>;
  /** The owner's notification channel (the block's `notify`). */
  notify: (message: NotificationMessage) => Promise<unknown> | unknown;
  /** The kind that grew most in the last 30 days, read when a message is sent. */
  growing?: () => StorageGrowingKind | undefined;
  link?: () => string | null | undefined;
  log?: (message: string, error: unknown) => void;
}

/** Send a message on each change of level that warrants one. Returns the unsubscribe. */
export const createDiskRoomNotifier = (deps: DiskRoomNotifierDeps): (() => void) =>
  deps.monitor.onLevelChange((reading, previous) => {
    // Deferred: the level can change inside a write (a stored message reads the disk through its
    // gate), and the message is built from reads that must not run inside it.
    setImmediate(() => {
      try {
        let growing: StorageGrowingKind | undefined;
        try { growing = deps.growing?.(); } catch { growing = undefined; }
        const link = deps.link?.() ?? undefined;
        const message = describeDiskRoomNotice({ reading, previous, ...(growing ? { growing } : {}), ...(link ? { link } : {}) });
        if (!message) return;
        void Promise.resolve(deps.notify(message)).catch((error: unknown) => deps.log?.('storage: the disk notice was not sent', error));
      } catch (error) {
        deps.log?.('storage: the disk notice was not built', error);
      }
    });
  });
