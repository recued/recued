/** D-403 — the room the disk has left, and the floor Recued keeps free.
 *
 *  The owner, 2026-11-27: *"the mail quota should be lifted too, the storage should be as much as
 *  the user or system allows"*. So the owner's copies (mail, calendar) have no quota of their own
 *  and grow as far as the disk allows; this module says how far that is. Below the floor, new
 *  copies are held and the owner is told; nothing is deleted on its own (D-403 ruling 1).
 *
 *  - **The floor** is the larger of the owner's setting (`storage.disk_floor_bytes`) and the
 *    database's size plus {@link DISK_ROOM_DATABASE_SLACK_BYTES}: an update snapshots the database
 *    onto this volume and compacting it writes a second copy, so a floor below that would leave
 *    the owner unable to do either once the disk filled.
 *  - **The levels:** `full` at the floor, `low` within {@link DISK_ROOM_WARNING_BAND_BYTES} of it,
 *    `ok` above. Leaving a level takes {@link DISK_ROOM_HYSTERESIS_BYTES} more, so a disk resting on
 *    a line (a held mailbox resuming the moment one byte frees) does not flap.
 *  - **Unmeasured** (a volume `statfs` cannot read): `ok` with no headroom, which leaves every gate
 *    open, as the update's own disk check does.
 *
 *  The probe is cached ({@link DISK_ROOM_PROBE_TTL_MS}), since gates read it on every `info()`. */
import type { DiskRoom } from '@recued/storage-gate';
import { osFreeBytes } from './disk-free.js';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** The least free space Recued keeps when the owner set none: the schema's default for
 *  `storage.disk_floor_bytes`. */
export const DISK_ROOM_DEFAULT_FLOOR_BYTES = 2 * GiB;
/** Kept free on top of the database's own size: an update's snapshot and a compaction each write
 *  about one database, and the update wants 256 MB of its own besides. */
export const DISK_ROOM_DATABASE_SLACK_BYTES = 512 * MiB;
/** Within this much of the floor the disk is `low`: the owner is told before anything is held. */
export const DISK_ROOM_WARNING_BAND_BYTES = 2 * GiB;
/** How far past a line the disk must move to leave its level. */
export const DISK_ROOM_HYSTERESIS_BYTES = 256 * MiB;
/** How long one probe answers for. */
export const DISK_ROOM_PROBE_TTL_MS = 30_000;
/** How often the server looks at the disk on its own. */
export const DISK_ROOM_CHECK_INTERVAL_MS = 60_000;

export type DiskRoomLevel = DiskRoom['level'];

export interface DiskRoomReading extends DiskRoom {
  /** Free bytes on the volume, or `null` when it could not be measured. */
  free_bytes: number | null;
  /** The floor in force: the owner's setting or the database plus its slack, whichever is more. */
  floor_bytes: number;
  measured_at: number;
}

export interface DiskRoomDeps {
  /** The data directory: the volume the database lives on. */
  path: string;
  /** Free bytes at `path`; throws when the volume cannot be measured. */
  freeBytes?: (path: string) => number;
  /** The database file's size. */
  databaseBytes?: () => number;
  /** The owner's floor (`storage.disk_floor_bytes`). */
  floorBytes?: () => number;
  now?: () => number;
  ttlMs?: number;
}

export type DiskRoomListener = (reading: DiskRoomReading, previous: DiskRoomLevel) => void;

export interface DiskRoomMonitor {
  /** The room now, from a probe at most `ttlMs` old. A probe that moves the level tells the
   *  listeners, wherever it was read from. */
  read(): DiskRoomReading;
  /** Probe now, whatever the cache holds. */
  check(): DiskRoomReading;
  /** Hear each change of level. Returns the unsubscribe. */
  onLevelChange(listener: DiskRoomListener): () => void;
  /** Probe every `intervalMs` on an unref'd timer, until `stop()`. */
  start(intervalMs?: number): void;
  stop(): void;
}

/** The floor in force: the owner's setting, or the database plus its slack when that is more. */
export const diskFloorBytes = (ownerFloor: number, databaseBytes: number): number =>
  Math.max(ownerFloor, databaseBytes + DISK_ROOM_DATABASE_SLACK_BYTES);

/** The level a measurement means, coming from `previous`. */
export const diskRoomLevel = (free: number | null, floor: number, previous: DiskRoomLevel): DiskRoomLevel => {
  if (free === null) return 'ok';
  const headroom = free - floor;
  if (headroom <= (previous === 'full' ? DISK_ROOM_HYSTERESIS_BYTES : 0)) return 'full';
  const lowLine = DISK_ROOM_WARNING_BAND_BYTES + (previous === 'ok' ? 0 : DISK_ROOM_HYSTERESIS_BYTES);
  return headroom < lowLine ? 'low' : 'ok';
};

const nonNegative = (read: (() => number) | undefined, fallback: number): number => {
  try {
    const value = read?.();
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  } catch {
    return fallback;
  }
};

export const createDiskRoomMonitor = (deps: DiskRoomDeps): DiskRoomMonitor => {
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? DISK_ROOM_PROBE_TTL_MS;
  const probe = deps.freeBytes ?? osFreeBytes;
  const listeners = new Set<DiskRoomListener>();
  let last: DiskRoomReading | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const check = (): DiskRoomReading => {
    let free: number | null;
    try {
      const value = probe(deps.path);
      free = Number.isFinite(value) && value >= 0 ? value : null;
    } catch {
      free = null;
    }
    const floor = diskFloorBytes(nonNegative(deps.floorBytes, DISK_ROOM_DEFAULT_FLOOR_BYTES), nonNegative(deps.databaseBytes, 0));
    const previous = last?.level ?? 'ok';
    const level = diskRoomLevel(free, floor, previous);
    const reading: DiskRoomReading = {
      headroom: free === null ? null : Math.max(0, free - floor),
      level,
      free_bytes: free,
      floor_bytes: floor,
      measured_at: now(),
    };
    // Stored before anyone hears of it: a listener that reads the room again gets this reading.
    last = reading;
    if (level !== previous) {
      for (const listener of listeners) {
        try { listener(reading, previous); } catch { /* one listener never stops the others */ }
      }
    }
    return reading;
  };

  return {
    read: () => (last && now() - last.measured_at < ttlMs ? last : check()),
    check,
    onLevelChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    start(intervalMs = DISK_ROOM_CHECK_INTERVAL_MS) {
      if (timer) return;
      timer = setInterval(() => { check(); }, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = undefined;
    },
  };
};
