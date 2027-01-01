/** D-427 §3.5 — which file a run works on when a file's arrival in a folder started it (`triggers/arrived-files.ts`): over a
 *  made-up folder that tells what the real one does, on a clock the test moves. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWarehouseEventBus, type WarehouseEvent } from '@recued/warehouse-events';

import { arrivalFileShapesOf } from '../arrival-file-key.js';
import { watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createArrivedFiles } from '../triggers/arrived-files.js';

beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

interface OnDisk { readonly size: number; readonly mtime: number; readonly changed: number }

/** A folder, and a start on every `.csv` that arrives in it, by the shape of its name as the owner's example gives it. */
const folder = () => {
  const bus = createWarehouseEventBus();
  const disk = new Map<string, OnDisk>();
  const tell = (event_kind: 'created' | 'deleted', path: string, { size, mtime }: OnDisk): void => {
    const fields = { filename: path.split('/').at(-1), path, size, mtime };
    bus.emit({ platform: 'file', slug: 'bank', entity_type: 'file', event_kind, at: Date.now(), record_id: watchedFileRecordId('bank', path),
      ...(event_kind === 'created' ? { record: { ...fields, ...arrivalFileShapesOf(fields) } } : { prev: fields }) });
  };
  const arrivedFile = createArrivedFiles({ bus, stat: async (_slug, path) => {
    const file = disk.get(path);
    return file ? { exists: true, size_bytes: file.size, modified_at_ms: file.mtime, changed_at_ms: file.changed } : { exists: false };
  } });
  const [ran, told]: [string[], string[]] = [[], []];
  let waiting = 0;
  const starts = (event: WarehouseEvent): boolean => String(event.record?.name_shape).endsWith('.csv');
  bus.subscribe('data.file.*.file.created', (event) => {
    if (!starts(event)) return;
    waiting += 1;
    arrivedFile(event, starts).then((file) => { if (file) ran.push(String(file.record?.path)); },
      (error: Error & { code?: string }) => { told.push(`${error.code}: ${error.message}`); }).finally(() => { waiting -= 1; });
  });
  const put = (path: string, file: Partial<OnDisk> = {}): void => {
    const now = Date.now();
    disk.set(path, { size: 5, mtime: now, changed: now, ...file });
    tell('created', path, disk.get(path)!);
  };
  const remove = (path: string): OnDisk => {
    const file = disk.get(path)!;
    disk.delete(path);
    tell('deleted', path, file);
    return file;
  };
  return {
    ran, told, put, remove, waiting: () => waiting,
    /** Written to, which a folder tells as a change and starts nothing. */
    grow: (path: string) => { const file = disk.get(path)!; disk.set(path, { size: file.size + 1, mtime: Date.now(), changed: Date.now() }); },
    /** Told in either order, as the folder's own watch does: `late` after it happened, its halves `apart`. Some network
     *  drives leave a moved file's `changed` as it was. */
    move: (from: string, to: string, first: 'deleted' | 'created' = 'deleted', { late = 0, apart = 0, changed = Date.now() } = {}) => {
      const file = disk.get(from)!;
      disk.delete(from);
      disk.set(to, { ...file, changed });
      const half = (kind: 'deleted' | 'created') => () => { tell(kind, kind === 'deleted' ? from : to, file); };
      setTimeout(half(first), late);
      setTimeout(half(first === 'deleted' ? 'created' : 'deleted'), late + apart);
    },
    after: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000),
  };
};

describe('the file a run works on', () => {
  it('is the one that arrived, once it stayed the same for ten seconds', async () => {
    const w = folder();
    w.put('january.csv');
    await w.after(6);
    w.grow('january.csv');
    await w.after(9);
    expect(w.ran).toEqual([]);
    await w.after(2);
    expect(w.ran).toEqual(['january.csv']);
  });

  for (const first of ['deleted', 'created'] as const) {
    // A look at the file may fall between the two halves of a move.
    it(`goes on under the name it was given meanwhile, once (${first} told first)`, async () => {
      const w = folder();
      w.put('download.csv');
      await w.after(8);
      w.grow('download.csv');
      await w.after(3);
      w.move('download.csv', 'january.csv', first, { late: 1_500, apart: 220 });
      await w.after(1);
      // A slow folder tells of the second move long after the first look that missed the file.
      w.move('january.csv', '2026/january.csv', first, { late: 9_900 });
      await w.after(60);
      expect(w.ran).toEqual(['2026/january.csv']);
      expect(w.told).toEqual([]);
    });

    it(`is found again when it was renamed and back (${first} told first)`, async () => {
      const w = folder();
      w.put('january.csv');
      await w.after(2);
      w.move('january.csv', 'jan.csv', first);
      w.move('jan.csv', 'january.csv', first);
      w.put('download.csv');
      await w.after(8);
      w.grow('download.csv');
      await w.after(3);
      for (const [from, to] of [['download.csv', 'may.csv'], ['may.csv', 'maybe.csv'], ['maybe.csv', 'may.csv']] as const) {
        w.move(from, to, first);
        await w.after(1);
      }
      await w.after(60);
      expect(w.ran).toEqual(['january.csv', 'may.csv']);
      expect(w.waiting()).toBe(0);
    });

    it(`is not one the owner only renames or tidies away afterwards (${first} told first)`, async () => {
      const w = folder();
      w.put('january.csv');
      await w.after(60);
      w.move('january.csv', 'done/january.csv', first);
      await w.after(60);
      expect(w.ran).toEqual(['january.csv']);
      // On a drive whose clock says it is an old file, which is whole at once.
      const old = Date.now() - 86_400_000;
      w.put('february.csv', { mtime: old, changed: old });
      await w.after(60);
      w.move('february.csv', 'done/february.csv', first, { apart: 220, changed: old });
      await w.after(60);
      expect(w.ran).toEqual(['january.csv', 'february.csv']);
    });
  }

  it('is a new one of the same name when the old one was moved out of its way, and not one saved anew', async () => {
    const w = folder();
    w.put('statement.csv');
    await w.after(60);
    // The folder may tell of the new one before it tells where the old one went.
    w.move('statement.csv', 'november/statement.csv', 'deleted', { apart: 500 });
    await w.after(0.2);
    w.put('statement.csv', { size: 9 });
    await w.after(60);
    expect(w.ran).toEqual(['statement.csv', 'statement.csv']);
    // A program that saves by deleting and writing again.
    w.remove('statement.csv');
    w.put('statement.csv', { size: 11 });
    await w.after(60);
    expect(w.ran).toHaveLength(2);
    // While it is waited for, that is the file to work on.
    w.put('payroll.csv');
    await w.after(3);
    w.remove('payroll.csv');
    w.put('payroll.csv', { size: 7 });
    await w.after(60);
    expect(w.ran).toEqual(['statement.csv', 'statement.csv', 'payroll.csv']);
  });

  it('is another file put where one was just deleted, or under its name a while later', async () => {
    const w = folder();
    const [size, mtime] = [5, Date.now()];
    w.put('october.csv', { size, mtime });
    await w.after(60);
    for (const [name, file] of [['november.csv', { size, mtime: mtime + 1 }], ['december.csv', { size: 6, mtime: mtime + 1 }]] as const) {
      w.remove([...w.ran].pop()!);
      w.put(name, file);
      await w.after(60);
    }
    w.remove('december.csv');
    await w.after(30);
    w.put('december.csv');
    await w.after(60);
    expect(w.ran).toEqual(['october.csv', 'november.csv', 'december.csv', 'december.csv']);
  });

  it('is a copy beside the first, one named so that the start takes it, and none that is gone or no longer taken', async () => {
    const w = folder();
    const old = { size: 5, mtime: Date.now() - 86_400_000 };
    w.put('january.csv', old);
    w.put('copy.csv', old);
    w.put('scan.tmp', { size: 8 });
    await w.after(60);
    expect(w.ran).toEqual(['january.csv', 'copy.csv']);
    w.move('scan.tmp', 'scan.csv');
    w.put('mistake.csv', { size: 7 });
    w.put('notes.csv', { size: 9 });
    await w.after(3);
    w.remove('mistake.csv');
    w.move('notes.csv', 'notes.txt');
    await w.after(60);
    expect(w.ran).toEqual(['january.csv', 'copy.csv', 'scan.csv']);
    expect(w.told).toEqual([]);
  });

  it('is refused by name when it cannot be used, and may run under another name once it can', async () => {
    const w = folder();
    w.put('film.csv', { size: 26 * 1024 * 1024 });
    w.put('away.csv');
    w.put('endless.csv');
    for (let second = 0; second < 120; second += 5) {
      w.grow('endless.csv');
      await w.after(5);
    }
    expect(w.told.sort()).toEqual([
      'FILE_UNAVAILABLE: “endless.csv” was still being written after 90 seconds, so nothing was done with it.',
      'FILE_UNAVAILABLE: “film.csv” is over 25 MB, more than a recipe reads, so nothing was done with it.',
    ]);
    expect(w.ran).toEqual(['away.csv']);
    w.move('endless.csv', 'whole.csv');
    await w.after(60);
    expect(w.ran).toEqual(['away.csv', 'whole.csv']);
    w.move('whole.csv', 'done/whole.csv');
    // A smaller one under the refused one's name, tidied away in its turn.
    w.remove('film.csv');
    await w.after(30);
    w.put('film.csv');
    await w.after(60);
    w.move('film.csv', 'done/film.csv');
    await w.after(60);
    expect(w.ran).toEqual(['away.csv', 'whole.csv', 'film.csv']);
  });

  it('is taken at once after a wait behind other runs, if it is as its folder told of it', async () => {
    const bus = createWarehouseEventBus();
    const [size, mtime, at] = [5, Date.now() - 500, Date.now()];
    const disk = { exists: true, size_bytes: size, modified_at_ms: mtime, changed_at_ms: mtime };
    const file: WarehouseEvent = { platform: 'file', slug: 'bank', entity_type: 'file', event_kind: 'created', at,
      record_id: watchedFileRecordId('bank', 'january.csv'), record: { filename: 'january.csv', size, mtime } };
    const arrivedFile = createArrivedFiles({ bus, stat: async () => disk });
    await vi.advanceTimersByTimeAsync(30_000);
    const waited = async (): Promise<number> => {
      const since = Date.now();
      const done = arrivedFile(file, () => true).then(() => Date.now() - since);
      await vi.advanceTimersByTimeAsync(20_000);
      return done;
    };
    expect(await waited()).toBe(0);
    for (const change of [{ size_bytes: 6 }, { modified_at_ms: mtime + 1 }, { changed_at_ms: at + 1 }]) {
      const as = { ...disk };
      Object.assign(disk, change);
      expect(await waited(), JSON.stringify(change)).toBe(10_000);
      Object.assign(disk, as);
    }
  });

  it('is refused when its folder is away; waits for nothing once the server stops, nor for a file that came by email', async () => {
    const bus = createWarehouseEventBus();
    const event = (record_id: string): WarehouseEvent => ({ platform: 'file', slug: 'bank', entity_type: 'file', event_kind: 'created',
      at: Date.now(), record_id, record: { filename: 'january.csv' } });
    const inFolder = event(watchedFileRecordId('bank', 'january.csv'));
    const unplugged = createArrivedFiles({ bus, stat: async () => { throw new Error('unplugged'); } });
    const gone = unplugged(inFolder, () => true);
    const said = expect(gone).rejects.toMatchObject({ code: 'FILE_UNAVAILABLE', message: '“january.csv” could not be read in its folder, so nothing was done with it.' });
    await vi.advanceTimersByTimeAsync(30_000);
    await said;
    // A stopping server lets go of its folders too: no fault of the file's.
    await expect(unplugged(inFolder, () => true, () => true)).resolves.toBe(inFolder);
    const stat = vi.fn(async () => ({ exists: true, changed_at_ms: Date.now() }));
    const mailed = event('file:mail:1');
    await expect(createArrivedFiles({ bus, stat })(mailed, () => true)).resolves.toBe(mailed);
    expect(stat).not.toHaveBeenCalled();
  });
});
