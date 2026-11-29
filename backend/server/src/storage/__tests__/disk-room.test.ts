/** D-403 — the room the disk has left, and the floor Recued keeps free (`../disk-room.ts`).
 *
 *  The owner, 2026-11-27: *"the mail quota should be lifted too, the storage should be as much as
 *  the user or system allows"*. These pin what "the system allows" means: the floor, the levels,
 *  and that a disk resting on a line does not flap. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DISK_ROOM_DATABASE_SLACK_BYTES,
  DISK_ROOM_DEFAULT_FLOOR_BYTES,
  DISK_ROOM_HYSTERESIS_BYTES,
  DISK_ROOM_WARNING_BAND_BYTES,
  createDiskRoomMonitor,
  diskFloorBytes,
  diskRoomLevel,
} from '../disk-room.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;

afterEach(() => { vi.useRealTimers(); });

describe('the floor', () => {
  it('is the owner\'s setting, or the database plus room to snapshot and compact it when that is more', () => {
    expect(diskFloorBytes(2 * GB, 100 * MB)).toBe(2 * GB);
    // A 10 GB database: an update's snapshot and a compaction each need about that much free.
    expect(diskFloorBytes(2 * GB, 10 * GB)).toBe(10 * GB + DISK_ROOM_DATABASE_SLACK_BYTES);
    expect(diskFloorBytes(0, 0)).toBe(DISK_ROOM_DATABASE_SLACK_BYTES);
  });
});

describe('the levels', () => {
  const floor = 2 * GB;

  it('full at the floor, low within the warning band, ok above', () => {
    expect(diskRoomLevel(floor, floor, 'ok')).toBe('full');
    expect(diskRoomLevel(floor + 1, floor, 'ok')).toBe('low');
    expect(diskRoomLevel(floor + DISK_ROOM_WARNING_BAND_BYTES - 1, floor, 'ok')).toBe('low');
    expect(diskRoomLevel(floor + DISK_ROOM_WARNING_BAND_BYTES, floor, 'ok')).toBe('ok');
  });

  it('⛔ leaving a level takes a margin past its line, so a disk resting on it does not flap', () => {
    // A held mailbox must not resume the moment one byte frees, then hold again at the next message.
    expect(diskRoomLevel(floor + MB, floor, 'full')).toBe('full');
    expect(diskRoomLevel(floor + DISK_ROOM_HYSTERESIS_BYTES + 1, floor, 'full')).toBe('low');
    expect(diskRoomLevel(floor + DISK_ROOM_WARNING_BAND_BYTES + MB, floor, 'low')).toBe('low');
    expect(diskRoomLevel(floor + DISK_ROOM_WARNING_BAND_BYTES + DISK_ROOM_HYSTERESIS_BYTES, floor, 'low')).toBe('ok');
  });

  it('an unmeasured disk is ok: the probe failing is not the disk filling', () => {
    expect(diskRoomLevel(null, floor, 'full')).toBe('ok');
  });
});

describe('createDiskRoomMonitor', () => {
  const monitor = (free: { value: number }, extra: Partial<Parameters<typeof createDiskRoomMonitor>[0]> = {}) => {
    let at = 1_000;
    const probe = vi.fn((_path: string) => free.value);
    const m = createDiskRoomMonitor({ path: '/data', freeBytes: probe, floorBytes: () => 2 * GB,
      databaseBytes: () => 100 * MB, now: () => at, ...extra });
    return { m, probe, tick: (ms: number) => { at += ms; } };
  };

  it('reads the room above the floor, and the floor it used', () => {
    const { m, probe } = monitor({ value: 50 * GB });
    expect(m.read()).toMatchObject({ level: 'ok', headroom: 48 * GB, free_bytes: 50 * GB, floor_bytes: 2 * GB });
    expect(probe).toHaveBeenCalledWith('/data');
  });

  it('answers from one probe for its time, and probes again after', () => {
    const { m, probe, tick } = monitor({ value: 50 * GB }, { ttlMs: 30_000 });
    m.read(); m.read(); m.read();
    expect(probe).toHaveBeenCalledTimes(1);
    tick(30_000);
    m.read();
    expect(probe).toHaveBeenCalledTimes(2);
    m.check();
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('tells its listeners when the level moves, and only then, with the reading already readable', () => {
    const free = { value: 50 * GB };
    const { m } = monitor(free);
    const seen: string[] = [];
    m.onLevelChange((reading, previous) => {
      // A listener that reads the room again (a gate refreshing) gets the new reading, not a re-probe.
      seen.push(`${previous}->${reading.level}:${m.read().level}`);
    });
    m.check();
    free.value = 3 * GB; m.check(); m.check();
    free.value = 2 * GB; m.check();
    free.value = 40 * GB; m.check();
    expect(seen).toEqual(['ok->low:low', 'low->full:full', 'full->ok:ok']);
  });

  it('a probe that throws reads as unmeasured: ok, with no headroom', () => {
    const m = createDiskRoomMonitor({ path: '/data', freeBytes: () => { throw new Error('ENOSYS'); } });
    expect(m.read()).toMatchObject({ level: 'ok', headroom: null, free_bytes: null });
  });

  it('falls back to the default floor when the setting cannot be read, and a database it cannot size counts 0', () => {
    const m = createDiskRoomMonitor({ path: '/data', freeBytes: () => 50 * GB,
      floorBytes: () => { throw new Error('no config'); }, databaseBytes: () => Number.NaN });
    expect(m.read().floor_bytes).toBe(DISK_ROOM_DEFAULT_FLOOR_BYTES);
  });

  it('a listener that throws does not stop the others', () => {
    const free = { value: 50 * GB };
    const { m } = monitor(free);
    const later = vi.fn();
    m.onLevelChange(() => { throw new Error('boom'); });
    m.onLevelChange(later);
    m.check();
    free.value = 2 * GB;
    expect(() => m.check()).not.toThrow();
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('checks on its own timer until stopped', () => {
    vi.useFakeTimers();
    const free = { value: 50 * GB };
    const { m, probe } = monitor(free);
    m.start(60_000);
    m.start(60_000); // a second start keeps one timer
    vi.advanceTimersByTime(180_000);
    expect(probe).toHaveBeenCalledTimes(3);
    m.stop();
    vi.advanceTimersByTime(180_000);
    expect(probe).toHaveBeenCalledTimes(3);
  });
});
