/** D-403 slice 6 — the owner is told when the disk runs low or fills, and which kind grew most
 *  (`../disk-room-notice.ts`). A notification, never an ask: nothing is deleted. */
import { describe, expect, it, vi } from 'vitest';

import type { NotificationMessage } from '@recued/notification';
import type { DiskRoomListener, DiskRoomReading } from '../disk-room.js';
import { buildStorageSurfaceLink, createDiskRoomNotifier, describeDiskRoomNotice } from '../disk-room-notice.js';

const GB = 1024 ** 3;
const reading = (level: DiskRoomReading['level'], free: number | null): DiskRoomReading => ({
  level, free_bytes: free, floor_bytes: 2 * GB, headroom: free === null ? null : Math.max(0, free - 2 * GB), measured_at: 1,
});
const growing = { kind: 'mail:work', label: 'Mail copies · work', added_bytes_30d: 1.5 * GB };

describe('describeDiskRoomNotice', () => {
  it('nearly full: what is free, the floor, what happens there, and what grew most', () => {
    const message = describeDiskRoomNotice({ reading: reading('low', 3 * GB), previous: 'ok', growing, link: 'https://me.example/#settings/server/storage' });
    expect(message).toEqual({
      title: 'Storage nearly full',
      text: "Your server's disk has 3.00 GB free. Recued keeps 2.00 GB free, and at that point new mail and calendar copies "
        + 'wait for room. Nothing is deleted on its own. Mail copies · work grew most in the last 30 days (+1.50 GB). '
        + "Settings → Server → Storage shows what takes space, and deletes a kind's older items when you choose.",
      link_url: 'https://me.example/#settings/server/storage',
    });
  });

  it('full: copies wait, nothing was deleted', () => {
    const message = describeDiskRoomNotice({ reading: reading('full', 2 * GB), previous: 'low', growing });
    expect(message?.title).toBe('Storage full: new mail and calendar copies are waiting');
    expect(message?.text).toContain('New mail and calendar copies wait until there is room. Nothing has been deleted.');
    expect(message?.text).toContain('Mail copies · work grew most in the last 30 days (+1.50 GB).');
    expect(message?.link_url).toBeUndefined();
  });

  it('room again after full, saying when the disk is still nearly full', () => {
    expect(describeDiskRoomNotice({ reading: reading('ok', 40 * GB), previous: 'full' })).toEqual({
      title: 'Storage has room again', text: "Your server's disk has 40.00 GB free. Mail and calendar copies are being stored again.",
    });
    expect(describeDiskRoomNotice({ reading: reading('low', 2.5 * GB), previous: 'full' })?.text)
      .toContain('The disk is still nearly full: Recued keeps 2.00 GB free.');
  });

  it('says nothing when the disk only recovers from nearly full', () => {
    expect(describeDiskRoomNotice({ reading: reading('ok', 40 * GB), previous: 'low' })).toBeUndefined();
  });

  it('an unmeasured disk never reads as a number it did not measure', () => {
    expect(describeDiskRoomNotice({ reading: reading('full', null), previous: 'ok' })?.text).toContain('has an unknown amount free');
  });

  it('links to Settings → Server → Storage only where the server has an address', () => {
    expect(buildStorageSurfaceLink('https://me.example')).toBe('https://me.example/#settings/server/storage');
    expect(buildStorageSurfaceLink(null)).toBeNull();
  });
});

describe('createDiskRoomNotifier', () => {
  const harness = () => {
    const listeners: DiskRoomListener[] = [];
    const monitor = { onLevelChange: (listener: DiskRoomListener) => { listeners.push(listener); return () => { listeners.splice(listeners.indexOf(listener), 1); }; } };
    return { monitor, fire: (r: DiskRoomReading, previous: DiskRoomReading['level']) => { for (const l of [...listeners]) l(r, previous); } };
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it('sends a message on a change that warrants one, after the write that moved the level', async () => {
    const h = harness();
    const notify = vi.fn(async (_message: NotificationMessage) => undefined);
    createDiskRoomNotifier({ monitor: h.monitor, notify, growing: () => growing, link: () => 'https://me.example/#settings/server/storage' });
    h.fire(reading('full', 2 * GB), 'low');
    // Not inside the listener: a gate write may be the caller.
    expect(notify).not.toHaveBeenCalled();
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toMatchObject({ title: 'Storage full: new mail and calendar copies are waiting', link_url: 'https://me.example/#settings/server/storage' });
    h.fire(reading('ok', 40 * GB), 'low');
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('a failing channel or a failing growth read is logged, never thrown', async () => {
    const h = harness();
    const log = vi.fn();
    createDiskRoomNotifier({ monitor: h.monitor, notify: async () => { throw new Error('offline'); }, growing: () => { throw new Error('db'); }, log });
    h.fire(reading('low', 3 * GB), 'ok');
    await flush(); await flush();
    expect(log).toHaveBeenCalledWith('storage: the disk notice was not sent', expect.any(Error));
  });

  it('stops when unsubscribed', async () => {
    const h = harness();
    const notify = vi.fn();
    const stop = createDiskRoomNotifier({ monitor: h.monitor, notify });
    stop();
    h.fire(reading('full', 2 * GB), 'ok');
    await flush();
    expect(notify).not.toHaveBeenCalled();
  });
});
