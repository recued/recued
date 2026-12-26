/** D-318 follow-up 11 — chat files an emailed attachment into a folder the
 *  owner names: *"ask: put this in my Receipts folder"*.
 *
 *  Through the kernel adapter, the dispatcher and the REAL folder adapter over
 *  temporary folders on disk, with the real instance store: what lands is a
 *  file on disk, and what is refused writes nothing.
 *
 *  ⛔ What matters most here is what is NOT done. A taken name never replaces
 *  the owner's file; a folder name that fits two folders, or none, saves
 *  nothing; a read-only folder is never written. Each is checked on disk. */

import Database from 'better-sqlite3';
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcError, classifyAutomationFailure, recipeCodeForRpcRefusal } from '@recued/contracts';
import { createKernelAdapter } from '@recued/ingredients';

import { createInstanceStore } from '../collections/instance-store.js';
import { handleFileFolders, handleFileSaveToFolder, type FileFolderDeps } from '../collections/file/dispatcher.js';
import { fsAdapterFactory } from '../collections/file/adapters/fs/index.js';
import { foldersOfStoredFiles, watchedFileRecordId } from '../collections/file/watched-folder-collection.js';
import { createCollectionTable } from '../collections/table.js';
import type { FileAdapterInstance, FileMutationCapable } from '../collections/file/adapter-registry.js';
import {
  folderRefusal,
  foldersInside,
  listedFolders,
  numberedName,
  resolveFolder,
  safeFileName,
  type FileFolderView,
} from '../collections/file/folder-save.js';

const ATTACHMENT = `file:${'a'.repeat(32)}`;
const PDF = Buffer.from('%PDF-1.4 a scanned receipt\n');

const caps = (write: 'yes' | 'no') => ({
  read: 'yes' as const, write, delete: write, watch: 'realtime' as const, mirror: 'optional' as const,
  auth: 'none' as const, path_style: 'posix' as const,
});

/** Every file under `root`, as paths from it. */
const filesUnder = (root: string): string[] => {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else out.push(relative(root, abs).split('\\').join('/'));
    }
  };
  walk(root);
  return out.sort();
};

const opened: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of opened.splice(0).reverse()) await close();
});

/** Connected folders on disk: `documents` (from …/Documents), `archive`, and a
 *  read-only `photos`. The folders their stored files lie in are, as on a
 *  server, those of the files in them. */
const harness = async (
  setup: (dirs: { documents: string; archive: string; photos: string }) => void = () => {},
) => {
  const base = mkdtempSync(join(tmpdir(), 'd318-save-to-folder-'));
  const dirs = { documents: join(base, 'Documents'), archive: join(base, 'Archive'), photos: join(base, 'Photos') };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  setup(dirs);
  const db = new Database(':memory:');
  const instances = createInstanceStore({ db });
  const adapters = new Map<string, FileAdapterInstance>();
  for (const [slug, root, write] of [
    ['documents', dirs.documents, 'yes'], ['archive', dirs.archive, 'yes'], ['photos', dirs.photos, 'no'],
  ] as const) {
    instances.upsert({
      platform: 'file', slug, adapter_type: 'fs', config: { path: root }, caps: caps(write),
      auth_state: 'healthy', last_synced_at: null,
    });
    // Walked once, never watched: no test here reads a live event, and on macOS a
    // recursive watcher's close blocks the event loop for seconds under disk load.
    // Live watching is tested in `watched-folders.test.ts`.
    const adapter = fsAdapterFactory.create({
      slug, config: { path: root }, caps: { ...caps(write), watch: 'none' }, onEvent: () => {},
    }) as FileMutationCapable;
    await adapter.start();
    adapters.set(slug, adapter);
  }
  opened.push(async () => {
    for (const adapter of adapters.values()) await (adapter as FileMutationCapable).stop();
    db.close();
    rmSync(base, { recursive: true, force: true });
  });
  const reads: string[] = [];
  const deps: FileFolderDeps & Parameters<typeof handleFileSaveToFolder>[0] = {
    instances,
    getAdapter: (slug) => adapters.get(slug),
    foldersOfFiles: (slug, max) => {
      const root = dirs[slug as keyof typeof dirs];
      return root === undefined ? [] : [...new Set(filesUnder(root).filter((path) => path.includes('/')).map(posix.dirname))].slice(0, max);
    },
    readFile: async ({ record_id }) => {
      reads.push(record_id);
      if (record_id !== ATTACHMENT) throw new Error(`no file ${record_id}`);
      return { bytes_b64: PDF.toString('base64'), mime_type: 'application/pdf' };
    },
    fileName: (record_id) => (record_id === ATTACHMENT ? 'scan.pdf' : null),
  };
  const kernel = createKernelAdapter({
    fileFolders: async () => handleFileFolders(deps),
    fileSaveToFolder: (input) => handleFileSaveToFolder(deps, input),
  });
  const call = (slug: string, input: Record<string, unknown>) =>
    kernel({ slug, risk_tier: slug === 'file-folders' ? 'read' : 'write', input, output: {} } as never);
  const save = (input: Record<string, unknown>) => call('file-save-to-folder', { file_id: ATTACHMENT, ...input });
  return { dirs, deps, reads, call, save };
};

describe('D-318 follow-up 11 — the folders a file can be saved into', () => {
  it('lists each connected folder, whether it takes a file now, and the folders inside it, an empty one too', async () => {
    const h = await harness(({ documents }) => {
      mkdirSync(join(documents, 'Receipts', '2026'), { recursive: true });
      writeFileSync(join(documents, 'Receipts', '2026', 'march.pdf'), 'x');
      writeFileSync(join(documents, 'notes.txt'), 'x');
      mkdirSync(join(documents, 'Statements'));
    });
    const { folders } = await h.call('file-folders', {}) as { folders: FileFolderView[] };
    expect(folders.map((folder) => [folder.folder, folder.adapter, folder.root_name, folder.writable])).toEqual([
      ['documents', 'fs', 'Documents', true],
      ['archive', 'fs', 'Archive', true],
      ['photos', 'fs', 'Photos', false],
    ]);
    expect(folders[0]!.subfolders).toEqual(['Receipts', 'Receipts/2026', 'Statements']);
    expect(folders[0]!.inside).toBe('Receipts, Receipts/2026, Statements');
    expect(folders[1]!.subfolders).toEqual([]);
  });

  /** A folder of photos hid every other: the paths of 5,000 files were read, not the folders they lie in. */
  it('reads the folders stored files lie in as folders, so one with many files hides no other', () => {
    const db = new Database(':memory:');
    opened.push(async () => { db.close(); });
    expect(foldersOfStoredFiles(db, 'documents', 5)).toEqual([]);
    const table = createCollectionTable({ db, platform: 'file', slug: 'documents' });
    const paths = [...Array.from({ length: 20 }, (_, i) => `Photos/2026/${String(i)}.jpg`), 'Statements/July.pdf', 'top.pdf'];
    for (const path of paths) {
      table.upsert({ record_id: watchedFileRecordId('documents', path), received_at: 1, modified_at: 1, source_id: path,
        hot_fields: { filename: posix.basename(path), path, mime_type: 'application/pdf', size: 1, mtime: 1 }, size_bytes: 1 } as never);
    }
    expect(foldersInside(foldersOfStoredFiles(db, 'documents', 5))).toEqual(['Photos', 'Photos/2026', 'Statements']);
    expect(foldersOfStoredFiles(db, 'documents', 1)).toHaveLength(1);
  });
});

describe('D-318 follow-up 11 — a file saved into the folder the owner named', () => {
  it('into a folder inside a connected one, by its own name, any case', async () => {
    const h = await harness(({ documents }) => {
      mkdirSync(join(documents, 'Receipts'), { recursive: true });
      writeFileSync(join(documents, 'Receipts', 'old.pdf'), 'old');
    });
    await expect(h.save({ folder: 'my receipts'.replace('my ', '') })).resolves.toMatchObject({
      ok: true, folder: 'documents', path: 'Receipts/scan.pdf', name: 'scan.pdf', renamed: false,
      bytes_written: PDF.length, message: 'Saved scan.pdf in documents/Receipts.',
    });
    expect(readFileSync(join(h.dirs.documents, 'Receipts', 'scan.pdf'))).toEqual(PDF);
    await expect(h.save({ folder: 'RECEIPTS', name: 'lunch.pdf' })).resolves.toMatchObject({ path: 'Receipts/lunch.pdf' });
  });

  /** Live (2026-12-22): an owner made a folder, asked for a file to go into it, and read that there was no such folder. */
  it('into an empty folder inside a connected one, by its own name', async () => {
    const h = await harness(({ documents }) => { mkdirSync(join(documents, 'Statements')); });
    await expect(h.save({ folder: 'statements' })).resolves.toMatchObject({
      folder: 'documents', path: 'Statements/scan.pdf', message: 'Saved scan.pdf in documents/Statements.',
    });
    expect(filesUnder(h.dirs.documents)).toEqual(['Statements/scan.pdf']);
  });

  it('into a folder inside a connected one, however many others there are; the list says how many it leaves out', async () => {
    const h = await harness(({ documents }) => {
      for (let i = 1; i <= 60; i++) mkdirSync(join(documents, `Client ${String(i).padStart(2, '0')}`, 'Old'), { recursive: true });
      mkdirSync(join(documents, 'Statements'));
      writeFileSync(join(documents, 'Statements', 'July.pdf'), 'x');
    });
    await expect(h.save({ folder: 'Statements' })).resolves.toMatchObject({ path: 'Statements/scan.pdf' });
    const { folders } = await h.call('file-folders', {}) as { folders: FileFolderView[] };
    expect(folders[0]!.subfolders).toHaveLength(50);
    // 121 folders: the fifty nearest the top, none of them an `Old`.
    expect(folders[0]!.subfolders.every((dir) => !dir.includes('/'))).toBe(true);
    expect(folders[0]!.inside).toMatch(/^Client 01, Client 02, .*, Client 50, and 71 more$/u);
  });

  it('into a connected folder by its name or its own name on disk, at its top', async () => {
    const h = await harness();
    await expect(h.save({ folder: 'archive' })).resolves.toMatchObject({ folder: 'archive', path: 'scan.pdf' });
    await expect(h.save({ folder: 'Documents', name: 'b.pdf' })).resolves.toMatchObject({ folder: 'documents', path: 'b.pdf' });
    expect(filesUnder(h.dirs.archive)).toEqual(['scan.pdf']);
    expect(filesUnder(h.dirs.documents)).toEqual(['b.pdf']);
  });

  it('into a path from a connected folder, which is made when it is not there yet', async () => {
    const h = await harness();
    await expect(h.save({ folder: 'documents/Receipts/2026' })).resolves.toMatchObject({
      folder: 'documents', path: 'Receipts/2026/scan.pdf', message: 'Saved scan.pdf in documents/Receipts/2026.',
    });
    expect(statSync(join(h.dirs.documents, 'Receipts', '2026', 'scan.pdf')).isFile()).toBe(true);
  });

  it('⛔ never over another file: a taken name gets a number, and the owner’s file is untouched', async () => {
    const h = await harness(({ documents }) => {
      mkdirSync(join(documents, 'Receipts'), { recursive: true });
      writeFileSync(join(documents, 'Receipts', 'scan.pdf'), 'the owner’s own scan');
    });
    await expect(h.save({ folder: 'Receipts' })).resolves.toMatchObject({
      path: 'Receipts/scan (2).pdf', name: 'scan (2).pdf', renamed: true,
      message: 'Saved as scan (2).pdf in documents/Receipts: scan.pdf was already there.',
    });
    await expect(h.save({ folder: 'Receipts' })).resolves.toMatchObject({ path: 'Receipts/scan (3).pdf' });
    expect(readFileSync(join(h.dirs.documents, 'Receipts', 'scan.pdf'), 'utf8')).toBe('the owner’s own scan');
    expect(filesUnder(h.dirs.documents)).toEqual(['Receipts/scan (2).pdf', 'Receipts/scan (3).pdf', 'Receipts/scan.pdf']);
  });

  it('⛔ a name that fits two folders saves nothing, and names both', async () => {
    const h = await harness(({ documents, archive }) => {
      for (const root of [documents, archive]) {
        mkdirSync(join(root, 'Receipts'), { recursive: true });
        writeFileSync(join(root, 'Receipts', 'old.pdf'), 'old');
      }
    });
    await expect(h.save({ folder: 'Receipts' })).rejects.toThrow(
      'FOLDER_NOT_FOUND: "Receipts" fits more than one folder: documents/Receipts, archive/Receipts. Ask the owner which.',
    );
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.documents)).toEqual(['Receipts/old.pdf']);
    expect(filesUnder(h.dirs.archive)).toEqual(['Receipts/old.pdf']);
    // Said as a path, it is one folder.
    await expect(h.save({ folder: 'archive/Receipts' })).resolves.toMatchObject({ folder: 'archive', path: 'Receipts/scan.pdf' });
  });

  it('⛔ an empty folder counts too: last year’s Statements does not get what was meant for the new one', async () => {
    const h = await harness(({ documents }) => {
      mkdirSync(join(documents, '2025', 'Statements'), { recursive: true });
      writeFileSync(join(documents, '2025', 'Statements', 'July.pdf'), 'x');
      mkdirSync(join(documents, 'Statements'));
    });
    await expect(h.save({ folder: 'Statements' })).rejects.toThrow(
      '"Statements" fits more than one folder: documents/2025/Statements, documents/Statements. Ask the owner which.',
    );
    expect(filesUnder(h.dirs.documents)).toEqual(['2025/Statements/July.pdf']);
  });

  it('⛔ a name that fits none saves nothing, and names the folders Recued can save into', async () => {
    const h = await harness();
    await expect(h.save({ folder: 'Receipts' })).rejects.toThrow(
      'FOLDER_NOT_FOUND: There is no folder called "Receipts". The folders Recued can save into: documents, archive.',
    );
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.documents)).toEqual([]);
  });

  it('⛔ a read-only folder is never written, and its file is not even read', async () => {
    const h = await harness(({ photos }) => {
      mkdirSync(join(photos, 'Receipts'), { recursive: true });
      writeFileSync(join(photos, 'Receipts', 'old.jpg'), 'old');
    });
    await expect(h.save({ folder: 'photos' })).rejects.toThrow('FOLDER_NOT_WRITABLE');
    await expect(h.save({ folder: 'Receipts' })).rejects.toThrow('FOLDER_NOT_WRITABLE');
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.photos)).toEqual(['Receipts/old.jpg']);
  });

  it('⛔ a name with a folder in it, or a folder name with "..", saves nothing', async () => {
    const h = await harness();
    await expect(h.save({ folder: 'documents', name: '../escape.pdf' })).rejects.toThrow('FILE_NAME_INVALID');
    await expect(h.save({ folder: 'documents/../..' })).rejects.toThrow('may not hold "." or ".."');
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.documents)).toEqual([]);
  });

  it('asks for the file and the folder, and says when the file is not there', async () => {
    const h = await harness();
    await expect(h.call('file-save-to-folder', { folder: 'documents' })).rejects.toThrow("'file_id' is required");
    await expect(h.call('file-save-to-folder', { file_id: ATTACHMENT })).rejects.toThrow("'folder' is required");
    await expect(h.call('file-save-to-folder', { file_id: 'file:missing', folder: 'documents' })).rejects.toThrow('no file');
    expect(filesUnder(h.dirs.documents)).toEqual([]);
  });

  it('a file too large is refused before anything is written', async () => {
    const h = await harness();
    await expect(handleFileSaveToFolder({ ...h.deps, maxBytes: 4 }, { file_id: ATTACHMENT, folder: 'documents' }))
      .rejects.toMatchObject({ code: 'file_unavailable', message: expect.stringContaining('more than one save takes, so it was not saved') });
    expect(filesUnder(h.dirs.documents)).toEqual([]);
  });

  /** D-417 slice 2 — an automation a file starts tells the owner and keeps running: the next file is another. */
  it('a file gone, damaged or too big to read is refused as that one file; the folder and the store keep their own codes', async () => {
    const h = await harness();
    const failing = (error: Error) =>
      handleFileSaveToFolder({ ...h.deps, readFile: async () => { throw error; } }, { file_id: ATTACHMENT, folder: 'documents' });
    for (const [code, words] of [
      ['file_not_found', 'No such file is on this server now'], ['file_blob_missing', 'no longer holds what was in this file'],
      ['file_blob_hash_mismatch', 'is damaged'], ['file_too_large', 'too big to read here'],
    ] as const) {
      await expect(failing(new RpcError(code, 'internal words', 404)))
        .rejects.toMatchObject({ code: 'file_unavailable', message: expect.stringContaining(words) });
    }
    expect(recipeCodeForRpcRefusal('file_unavailable', 404)).toBe('FILE_UNAVAILABLE');
    expect(classifyAutomationFailure({ code: 'FILE_UNAVAILABLE' })).toMatchObject({ kind: 'failure', stop: 'breaker' });
    const store = new RpcError('file_storage_missing', 'no store', 500);
    await expect(failing(store)).rejects.toBe(store);
    await expect(handleFileSaveToFolder(h.deps, { file_id: ATTACHMENT, folder: 'photos' })).rejects.toMatchObject({ code: 'forbidden' });
    expect(filesUnder(h.dirs.documents)).toEqual([]);
  });
});

describe('D-417 slice 2 — a folder\'s own file, saved', () => {
  const PATH = 'Receipts/scan.pdf';
  const inReceipts = watchedFileRecordId('documents', PATH);
  /** `documents` holds Receipts/scan.pdf, and any id reads as the same scan. */
  const withScan = async (path = PATH) => {
    const h = await harness(({ documents }) => {
      mkdirSync(join(documents, 'Receipts'), { recursive: true });
      writeFileSync(join(documents, path), PDF);
    });
    const deps = { ...h.deps, fileName: () => path.split('/').pop()!,
      readFile: async ({ record_id }: { record_id: string }) => { h.reads.push(record_id); return { bytes_b64: PDF.toString('base64') }; } };
    return { ...h, saveFrom: (file_id: string, input: { folder: string; name?: string }, more: Partial<typeof deps> & { settle?: () => Promise<'still' | 'changing'> } = {}) =>
      handleFileSaveToFolder({ ...deps, ...more }, { file_id, ...input }) };
  };

  /** Each copy is a new file of that folder, which starts the automation again: one more each round. */
  it('⛔ is not saved again into the folder it is in, however that folder is named', async () => {
    const h = await withScan();
    for (const folder of ['Receipts', 'documents/receipts', 'Documents/Receipts']) {
      await expect(h.saveFrom(inReceipts, { folder })).resolves.toEqual({
        ok: true, folder: 'documents', path: PATH, name: 'scan.pdf', renamed: false, bytes_written: 0,
        message: 'scan.pdf is already in documents/Receipts, so nothing was saved.',
      });
    }
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.documents)).toEqual([PATH]);
  });

  it('is saved into another folder, the top of its own, and beside itself under a name it does not have', async () => {
    const h = await withScan();
    await expect(h.saveFrom(inReceipts, { folder: 'archive' })).resolves.toMatchObject({ folder: 'archive', path: 'scan.pdf' });
    await expect(h.saveFrom(inReceipts, { folder: 'documents' })).resolves.toMatchObject({ folder: 'documents', path: 'scan.pdf' });
    await expect(h.saveFrom(inReceipts, { folder: 'Receipts', name: 'March.pdf' })).resolves.toMatchObject({ path: 'Receipts/March.pdf' });
    expect(filesUnder(h.dirs.documents)).toEqual(['Receipts/March.pdf', PATH, 'scan.pdf']);
  });

  it('is saved into a folder of the same name inside another connected folder', async () => {
    const h = await harness(({ documents, archive }) => {
      for (const root of [documents, archive]) mkdirSync(join(root, 'Receipts'), { recursive: true });
      writeFileSync(join(documents, PATH), PDF);
    });
    await expect(handleFileSaveToFolder({ ...h.deps, fileName: () => 'scan.pdf', readFile: async () => ({ bytes_b64: PDF.toString('base64') }) },
      { file_id: inReceipts, folder: 'archive/Receipts' })).resolves.toMatchObject({ folder: 'archive', path: PATH, bytes_written: PDF.length });
    expect(filesUnder(h.dirs.archive)).toEqual([PATH]);
  });

  it('⛔ a name given to every file makes one copy, not one a round: that copy starts the automation once more, and it stops', async () => {
    const h = await withScan();
    for (const saved of ['Receipts/March.pdf', 'Receipts/March (2).pdf']) {
      await expect(h.saveFrom(watchedFileRecordId('documents', saved), { folder: 'Receipts', name: 'March.pdf' }))
        .resolves.toMatchObject({ bytes_written: 0 });
    }
    // The same name, its accent stored as two characters, as macOS may hand it back.
    await expect(h.saveFrom(watchedFileRecordId('documents', 'Receipts/Cafe\u0301.pdf'), { folder: 'Receipts', name: 'Caf\u00e9.pdf' }))
      .resolves.toMatchObject({ bytes_written: 0 });
    expect(filesUnder(h.dirs.documents)).toEqual([PATH]);
  });

  it('⛔ is not read while it is still being written, and is waited for otherwise', async () => {
    const h = await withScan();
    await expect(h.saveFrom(inReceipts, { folder: 'archive' }, { settle: async () => 'changing' }))
      .rejects.toMatchObject({ code: 'file_unavailable', message: expect.stringContaining('still being written after 90 seconds') });
    expect(h.reads).toEqual([]);
    expect(filesUnder(h.dirs.archive)).toEqual([]);
    const order: string[] = [];
    await h.saveFrom(inReceipts, { folder: 'archive' }, {
      settle: async () => { order.push(`settled, ${String(h.reads.length)} read`); return 'still'; },
    });
    expect(order).toEqual(['settled, 0 read']);
    expect(filesUnder(h.dirs.archive)).toEqual(['scan.pdf']);
  });
});

describe('folder-save — finding the folder, and the name', () => {
  const view = (folder: string, subfolders: string[], over: Partial<FileFolderView> = {}): FileFolderView => ({
    folder, adapter: 'fs', root_name: null, writable: true, subfolders, inside: subfolders.join(', '), ...over,
  });

  it('a connected folder of that name wins over a folder inside another; its last parts find a folder inside', () => {
    const folders = [view('receipts', []), view('documents', ['Finance', 'Finance/Receipts'])];
    expect(resolveFolder(folders, 'Receipts')).toEqual({ kind: 'found', folder: 'receipts', dir: '' });
    expect(resolveFolder([folders[1]!], 'Receipts')).toEqual({ kind: 'found', folder: 'documents', dir: 'Finance/Receipts' });
    expect(resolveFolder([folders[1]!], 'finance/receipts')).toEqual({ kind: 'found', folder: 'documents', dir: 'Finance/Receipts' });
    // A path keeps the folder's own spelling when it is there.
    expect(resolveFolder([folders[1]!], 'Documents/finance')).toEqual({ kind: 'found', folder: 'documents', dir: 'Finance' });
    expect(resolveFolder(folders, '  ')).toEqual({ kind: 'none' });
  });

  it('the folders inside come with those above them, sorted, and never cut short; a hidden one is left out, with what is in it', () => {
    expect(foldersInside(['a/b/', 'z\\y', 'a'])).toEqual(['a', 'a/b', 'z', 'z/y']);
    expect(foldersInside(Array.from({ length: 80 }, (_, i) => `f${String(i)}`))).toHaveLength(80);
    expect(foldersInside(['.git/refs/tags', 'Notes/.trash/old'])).toEqual(['Notes']);
    // Its path still names it.
    expect(resolveFolder([view('documents', ['Notes'])], 'documents/.trash')).toEqual({ kind: 'found', folder: 'documents', dir: '.trash' });
    expect(listedFolders(['a', 'a/b'])).toEqual({ subfolders: ['a', 'a/b'], inside: 'a, a/b' });
  });

  /** The Finder stores "Nóminas" with its accent as a character of its own; a model writes it as one letter. */
  it('finds a folder however its accent is stored, and saves under the folder’s own spelling', () => {
    const stored = 'Nóminas'.normalize('NFD');
    expect(resolveFolder([view('documents', [stored])], 'nóminas'.normalize('NFC'))).toEqual({ kind: 'found', folder: 'documents', dir: stored });
  });

  it('names ten of the folders a name fits, and how many more there are', () => {
    const matches = Array.from({ length: 12 }, (_, i) => `documents/${String(2015 + i)}/Taxes`);
    expect(folderRefusal('Taxes', { kind: 'ambiguous', matches }, []))
      .toBe(`"Taxes" fits more than one folder: ${matches.slice(0, 10).join(', ')} and 2 more. Ask the owner which.`);
  });

  it('a name is a plain name: no path, no "." or "..", control characters dropped, a long one keeps its extension', () => {
    expect(safeFileName('  scan.pdf ')).toBe('scan.pdf');
    expect(safeFileName('a/b.pdf')).toBeNull();
    expect(safeFileName('a\\b.pdf')).toBeNull();
    expect(safeFileName('..')).toBeNull();
    expect(safeFileName('bad\u0000name.pdf')).toBe('badname.pdf');
    const long = safeFileName(`${'x'.repeat(300)}.pdf`)!;
    expect(long).toHaveLength(200);
    expect(long.endsWith('.pdf')).toBe(true);
    expect(numberedName('scan.pdf', 2)).toBe('scan (2).pdf');
    expect(numberedName('README', 3)).toBe('README (3)');
    expect(numberedName('.env', 2)).toBe('.env (2)');
  });

  it('with no writable folder, the refusal says where to connect one', () => {
    expect(folderRefusal('Receipts', { kind: 'none' }, [view('photos', [], { writable: false })]))
      .toBe('There is no folder called "Receipts", and no connected folder Recued can save into.'
        + ' The owner can connect one in Connections, under Files.');
  });
});
