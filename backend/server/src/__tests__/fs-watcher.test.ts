/** The fs adapter's watcher (`fs-adapter.ts`): its ignore globs, its honest
 *  watch mode, and the walk that settles it after attaching. The production
 *  `fs` adapter (`adapters/fs/index.ts`) runs one per enrolled folder.
 *
 *  Moved here 2026-10-10 from `file-collection.test.ts`, when the Phase D
 *  collection it tested was removed; what a watched folder records from these
 *  events is `watched-folders.test.ts`. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdtempSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync, unlinkSync, type FSWatcher } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

import {
  createFsWatcher,
  globToRegExp,
  matchesAnyIgnore,
} from '../collections/file/fs-adapter.js';

interface Harness {
  root: string;
  close(): void;
}

const newHarness = (): Harness => {
  const base = mkdtempSync(join(tmpdir(), 'fs-watcher-'));
  const root = join(base, 'watched');
  mkdirSync(root, { recursive: true });
  return {
    root,
    close() {
      rmSync(base, { recursive: true, force: true });
    },
  };
};

// ────────────────────────────────────────────────────────────────
// Glob matcher unit tests
// ────────────────────────────────────────────────────────────────

describe('globToRegExp + matchesAnyIgnore', () => {
  it('matches a literal filename anywhere in the tree', () => {
    const re = [globToRegExp('.DS_Store')];
    expect(matchesAnyIgnore(re, '.DS_Store')).toBe(true);
    expect(matchesAnyIgnore(re, 'sub/.DS_Store')).toBe(true);
    expect(matchesAnyIgnore(re, 'sub/other.txt')).toBe(false);
  });

  it('double-star matches nested segments', () => {
    const re = [globToRegExp('**/node_modules/**')];
    expect(matchesAnyIgnore(re, 'node_modules/a.js')).toBe(true);
    expect(matchesAnyIgnore(re, 'a/node_modules/b.js')).toBe(true);
    expect(matchesAnyIgnore(re, 'a/b/node_modules/c/d.js')).toBe(true);
    expect(matchesAnyIgnore(re, 'src/app.ts')).toBe(false);
  });

  it('single-star does not cross path separators', () => {
    const re = [globToRegExp('*.log')];
    expect(matchesAnyIgnore(re, 'a.log')).toBe(true);
    expect(matchesAnyIgnore(re, 'logs/a.log')).toBe(true);
    expect(matchesAnyIgnore(re, 'a.log/something')).toBe(false);
  });

  it('anchored pattern matches only from root', () => {
    const re = [globToRegExp('/top.txt')];
    expect(matchesAnyIgnore(re, 'top.txt')).toBe(true);
    expect(matchesAnyIgnore(re, 'sub/top.txt')).toBe(false);
  });
});

describe('createFsWatcher — honest watch mode', () => {
  let h: Harness;
  beforeEach(() => { h = newHarness(); });
  afterEach(() => { h.close(); });

  it('watch:none completes a one-shot scan without attaching a watcher', async () => {
    writeFileSync(join(h.root, 'seed.txt'), 'seed');
    const events: string[] = [];
    let attachCalls = 0;
    const watcher = createFsWatcher({
      root: h.root,
      ignore: [],
      watchMode: 'none',
      onEvent: (event) => { events.push(`${event.type}:${event.path}`); },
      watchFactory: () => {
        attachCalls++;
        throw new Error('must not attach');
      },
    });

    await watcher.start();
    expect(events).toEqual([`present:${join(h.root, 'seed.txt')}`]);
    expect(attachCalls).toBe(0);
    await watcher.stop();
  });

  it('rejects when realtime was promised but attachment fails', async () => {
    const watcher = createFsWatcher({
      root: h.root,
      ignore: [],
      watchMode: 'realtime',
      onEvent: () => {},
      watchFactory: () => { throw new Error('recursive watch unsupported'); },
    });

    await expect(watcher.start()).rejects.toMatchObject({
      name: 'FsWatchUnavailableError',
      code: 'FS_WATCH_UNAVAILABLE',
    });
    await watcher.stop();
  });

  it('reports an asynchronous watcher failure after a healthy start', async () => {
    const fakeWatcher = Object.assign(new EventEmitter(), { close: vi.fn() });
    const onUnavailable = vi.fn();
    const watcher = createFsWatcher({
      root: h.root,
      ignore: [],
      watchMode: 'realtime',
      onEvent: () => {},
      onUnavailable,
      watchFactory: () => fakeWatcher as unknown as FSWatcher,
    });

    await watcher.start();
    fakeWatcher.emit('error', new Error('watch handle lost'));

    await vi.waitFor(() => expect(onUnavailable).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'FS_WATCH_UNAVAILABLE' }),
    ));
    expect(fakeWatcher.close).toHaveBeenCalledOnce();
    await watcher.stop();
  });

  it('waits for a debounced event already inside onEvent before stopping', async () => {
    const fakeWatcher = Object.assign(new EventEmitter(), { close: vi.fn() });
    let watchListener: ((eventType: string, filename: string | null) => void) | undefined;
    let releaseEvent: () => void = () => {};
    let markEventStarted: () => void = () => {};
    const eventStarted = new Promise<void>((resolve) => { markEventStarted = resolve; });
    const watcher = createFsWatcher({
      root: h.root,
      ignore: [],
      debounceMs: 1,
      watchMode: 'realtime',
      onEvent: (event) => {
        if (event.type !== 'change') return;
        markEventStarted();
        return new Promise<void>((resolve) => { releaseEvent = resolve; });
      },
      watchFactory: (_root, listener) => {
        watchListener = listener;
        return fakeWatcher as unknown as FSWatcher;
      },
    });
    await watcher.start();
    writeFileSync(join(h.root, 'late.txt'), 'late');
    watchListener?.('change', 'late.txt');
    await eventStarted;

    let stopped = false;
    const stopping = watcher.stop().then(() => { stopped = true; });
    await Promise.resolve();
    expect(stopped).toBe(false);

    releaseEvent();
    await stopping;
    expect(stopped).toBe(true);
    expect(fakeWatcher.close).toHaveBeenCalledOnce();
  });
});

describe('createFsWatcher — the settle walk after attaching', () => {
  // ⛔ An attached watcher is not yet a delivering one. On macOS under disk churn a write in the
  // first milliseconds after `fs.watch` returns was lost 19 times in 20 (2026-10-09), and the
  // initial walk had already run, so the file was never indexed. Here the fake watcher delivers
  // NOTHING: everything below must come from the walk that runs `settleMs` after attaching.
  let h: Harness;
  beforeEach(() => { h = newHarness(); });
  afterEach(() => { h.close(); });

  const deafWatcher = (): FSWatcher => Object.assign(new EventEmitter(), { close: vi.fn() }) as unknown as FSWatcher;
  const start = async (extra: Partial<Parameters<typeof createFsWatcher>[0]> = {}) => {
    const events: string[] = [];
    const watcher = createFsWatcher({
      root: h.root, ignore: [], debounceMs: 1, settleMs: 40,
      onEvent: (event) => { events.push(`${event.type}:${relative(h.root, event.path)}`); },
      watchFactory: () => deafWatcher(),
      ...extra,
    });
    await watcher.start();
    return { watcher, events };
  };

  it('reports a file created, one changed and one removed while the watcher was not yet live', async () => {
    writeFileSync(join(h.root, 'kept.txt'), 'v1');
    writeFileSync(join(h.root, 'gone.txt'), 'x');
    const { watcher, events } = await start();
    writeFileSync(join(h.root, 'new.txt'), 'created live');
    writeFileSync(join(h.root, 'kept.txt'), 'v2-longer');
    unlinkSync(join(h.root, 'gone.txt'));
    await vi.waitFor(() => expect(events).toEqual(expect.arrayContaining([
      'change:new.txt', 'change:kept.txt', 'remove:gone.txt',
    ])), { timeout: 3_000 });
    await watcher.stop();
  });

  it('does not report again what an event already handled', async () => {
    let listener: ((eventType: string, filename: string | null) => void) | undefined;
    const { watcher, events } = await start({
      watchFactory: (_root, l) => { listener = l; return deafWatcher(); },
    });
    writeFileSync(join(h.root, 'seen.txt'), 'live');
    listener?.('rename', 'seen.txt');                     // the watcher did see this one
    await vi.waitFor(() => expect(events).toContain('change:seen.txt'));
    await new Promise((r) => setTimeout(r, 150));         // past the settle walk
    expect(events.filter((e) => e === 'change:seen.txt')).toHaveLength(1);
    await watcher.stop();
  });

  // What protects these files is the stat each candidate gets before a removal is reported
  // (only ENOENT removes), not the walk: it cannot read the folder at all.
  it.skipIf(process.getuid?.() === 0)('takes nothing out when it cannot read a folder: its files may all be there', async () => {
    mkdirSync(join(h.root, 'sub'));
    writeFileSync(join(h.root, 'sub', 'inside.txt'), 'x');
    const { watcher, events } = await start({ settleMs: 80 });
    chmodSync(join(h.root, 'sub'), 0o000);
    try {
      await new Promise((r) => setTimeout(r, 250));
      expect(events.filter((e) => e.startsWith('remove:'))).toEqual([]);
    } finally {
      chmodSync(join(h.root, 'sub'), 0o755);
      await watcher.stop();
    }
  });

  it('a stop before the walk cancels it', async () => {
    const { watcher, events } = await start({ settleMs: 60 });
    await watcher.stop();
    writeFileSync(join(h.root, 'after-stop.txt'), 'x');
    await new Promise((r) => setTimeout(r, 150));
    expect(events.filter((e) => e.includes('after-stop'))).toEqual([]);
  });
});

describe('createFsWatcher — a folder the watch names alone', () => {
  // ⛔ A folder moved in or out can be reported as the folder alone, none of its files:
  // macOS and Windows do both ways, Linux for a folder moved out (measured 2026-10-20). Here the
  // stand-in watch reports exactly what the platform would; everything else comes from
  // the watcher. And Windows reports a file's folder, and that folder's folder, on every
  // write to the file, so a folder a walk has shown must not be walked again.
  let h: Harness;
  beforeEach(() => { h = newHarness(); });
  afterEach(() => { h.close(); });

  const start = async () => {
    let listener: ((eventType: string, filename: string | null) => void) | undefined;
    const events: string[] = [];
    const watcher = createFsWatcher({
      root: h.root, ignore: ['*.log'], debounceMs: 1, settleMs: -1,
      onEvent: (event) => { events.push(`${event.type}:${relative(h.root, event.path).split(sep).join('/')}`); },
      watchFactory: (_root, l) => {
        listener = l;
        return Object.assign(new EventEmitter(), { close: vi.fn() }) as unknown as FSWatcher;
      },
    });
    await watcher.start();
    events.length = 0;   // the start's walk
    return { watcher, events, report: (name: string) => listener!('rename', name) };
  };
  /** A folder beside the watched one, on the same disk, to move in. */
  const outside = (name: string): string => {
    const dir = join(h.root, '..', name);
    mkdirSync(join(dir, 'sub'), { recursive: true });
    writeFileSync(join(dir, 'a.txt'), 'a');
    writeFileSync(join(dir, 'sub', 'b.txt'), 'b');
    writeFileSync(join(dir, 'sub', 'skip.log'), 'the ignore patterns still apply');
    return dir;
  };
  const sorted = (events: string[]) => [...events].sort();

  it('reports every file of a folder moved in, though the watch names only the folder', async () => {
    const { watcher, events, report } = await start();
    renameSync(outside('Projects'), join(h.root, 'Projects'));
    report('Projects');
    await vi.waitFor(() => expect(sorted(events)).toEqual(['change:Projects/a.txt', 'change:Projects/sub/b.txt']));
    await watcher.stop();
  });

  it('reports a folder moved out as the folder gone', async () => {
    renameSync(outside('Projects'), join(h.root, 'Projects'));
    const { watcher, events, report } = await start();
    renameSync(join(h.root, 'Projects'), join(h.root, '..', 'Away'));
    report('Projects');
    await vi.waitFor(() => expect(events).toEqual(['remove:Projects']));
    await watcher.stop();
  });

  it('walks a folder that went and came back again', async () => {
    renameSync(outside('Projects'), join(h.root, 'Projects'));
    const { watcher, events, report } = await start();
    renameSync(join(h.root, 'Projects'), join(h.root, '..', 'Away'));
    report('Projects');
    await vi.waitFor(() => expect(events).toEqual(['remove:Projects']));
    renameSync(join(h.root, '..', 'Away'), join(h.root, 'Projects'));
    report('Projects');
    await vi.waitFor(() => expect(sorted(events)).toEqual([
      'change:Projects/a.txt', 'change:Projects/sub/b.txt', 'remove:Projects',
    ]));
    await watcher.stop();
  });

  it('does not walk a folder a walk has shown, however often the watch names it', async () => {
    renameSync(outside('Projects'), join(h.root, 'Projects'));
    const { watcher, events, report } = await start();
    writeFileSync(join(h.root, 'Projects', 'sub', 'b.txt'), 'b, edited');
    // What Windows reports for that one write.
    report('Projects');
    report('Projects/sub');
    report('Projects/sub/b.txt');
    // A folder moved in at the same moment shows the folder events were handled.
    renameSync(outside('Fresh'), join(h.root, 'Fresh'));
    report('Fresh');
    await vi.waitFor(() => expect(events).toEqual(expect.arrayContaining(['change:Fresh/a.txt', 'change:Fresh/sub/b.txt'])));
    await new Promise((r) => setTimeout(r, 100));
    expect(sorted(events)).toEqual(['change:Fresh/a.txt', 'change:Fresh/sub/b.txt', 'change:Projects/sub/b.txt']);
    await watcher.stop();
  });

  /** What a save finds a folder in (`foldersInside`): one the owner made a moment ago holds no file yet. */
  it('tells every folder there is now, an empty one too', async () => {
    renameSync(outside('Projects'), join(h.root, 'Projects'));
    mkdirSync(join(h.root, 'Empty'));
    mkdirSync(join(h.root, 'Logs.log'));
    const { watcher, events, report } = await start();
    const folders = () => sorted(watcher.folders());
    expect(folders()).toEqual(['Empty', 'Projects', 'Projects/sub']);
    mkdirSync(join(h.root, 'Statements'));
    report('Statements');
    await vi.waitFor(() => expect(folders()).toEqual(['Empty', 'Projects', 'Projects/sub', 'Statements']));
    renameSync(join(h.root, 'Projects'), join(h.root, '..', 'Away'));
    report('Projects');
    await vi.waitFor(() => expect(events).toContain('remove:Projects'));
    expect(folders()).toEqual(['Empty', 'Statements']);
    // One that went, and one made, while the watch missed it: the walk it asks for sets both right.
    rmSync(join(h.root, 'Empty'), { recursive: true });
    mkdirSync(join(h.root, 'Taxes', '2026'), { recursive: true });
    expect(folders()).toEqual(['Empty', 'Statements']);
    await expect(watcher.rescan()).resolves.toEqual({ complete: true });
    expect(folders()).toEqual(['Statements', 'Taxes', 'Taxes/2026']);
    await watcher.stop();
  });

  it.skipIf(process.platform === 'win32')('does not walk into a link to a folder, as no walk does', async () => {
    symlinkSync(outside('Elsewhere'), join(h.root, 'link'));
    const { watcher, events, report } = await start();
    renameSync(outside('Fresh'), join(h.root, 'Fresh'));
    report('link');
    report('Fresh');
    await vi.waitFor(() => expect(events).toEqual(expect.arrayContaining(['change:Fresh/a.txt', 'change:Fresh/sub/b.txt'])));
    await new Promise((r) => setTimeout(r, 100));
    expect(sorted(events)).toEqual(['change:Fresh/a.txt', 'change:Fresh/sub/b.txt']);
    await watcher.stop();
  });
});
