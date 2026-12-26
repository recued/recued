/** D-318 follow-up 11 — "Save a file to a folder" and "My folders" on the
 *  composed server.
 *
 *  ⚠ Driven through `handleExecute` on the composed execution context, with the
 *  shipped recipe files, so the ops' lowering, their admission and their
 *  dispatchers are the server's own: the folders inside a connected folder come
 *  from its collection table and its disk, as the folder's walk found them, the attachment
 *  is read through the gated file read, and its name from the files people
 *  send. The folder is connected as Settings connects one (`handleFileEnroll`),
 *  as a folder with no live watch (`foldersWalkedOnce`), and the attachment
 *  stored as the mail sync stores one. */

import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { askDetailLabel, type ExecutionSource } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';

import { createAdapterRegistry } from '../collections/file/adapter-registry.js';
import { fsAdapterFactory } from '../collections/file/adapters/fs/index.js';
import { probeFsCaps } from '../collections/file/adapters/fs/probe.js';
import { handleFileEnroll } from '../collections/file/enroll.js';
import { handleExecute } from '../execute-handler.js';
import { bootMailFactsServer } from './helpers/mail-facts-live-server.js';
import { foundationRecipe } from './helpers/foundation-recipe.js';

const CHAT: ExecutionSource = { channel: 'chat', actor: 'user_self', chat_session_id: 'chat-1', user_id: 'owner' };
/** The owner's own run from the app, where a write runs as they asked; in their chat it asks by its
 *  approval first (D-177 §N.15.6–7). */
const FROM_THE_APP: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'client-1' };
/** As the auto-run scheduler starts a recipe: unattended, so a write asks. */
const ON_ITS_OWN: ExecutionSource = {
  channel: 'reactive', actor: 'system', event_kind: 'auto_run_tick', source_recipe: 'save-file-to-folder',
} as never;
const PDF = Buffer.from('%PDF-1.4 a scanned receipt\n');

/** The `fs` adapter, its probe reporting no live watch: a folder is walked once
 *  when it is connected and never watched.
 *
 *  ⚠ The live watch was where these tests spent their time under load, and
 *  nothing here reads it. The probe opens a recursive `fs.watch` and closes it;
 *  on macOS the close blocks the event loop on FSEvents, and with four copies
 *  of this file running at once it took up to 91 s per connect. The folders
 *  inside come from the walk that connecting finishes, and a save checks the
 *  disk for a taken name. */
const foldersWalkedOnce = createAdapterRegistry();
foldersWalkedOnce.register({
  ...fsAdapterFactory,
  probeCaps: (config) => probeFsCaps({ path: String(config.path) }, { probeRealtimeWatch: async () => false }),
});

type Live = Awaited<ReturnType<typeof bootMailFactsServer>>;

const run = (live: Live, recipe_id: string, config: Record<string, unknown>, execution_source: ExecutionSource = CHAT) =>
  handleExecute(live.execution.executeDeps, { recipe_id, config, trigger_source: 'manual', execution_source } as never);

const renderOf = (result: unknown): Array<{ type?: string; data?: unknown }> =>
  ((result as { output?: { render?: Array<{ type?: string; data?: unknown }> } }).output?.render ?? []);

const summaryOf = (result: unknown): Record<string, unknown> =>
  Object.fromEntries(((renderOf(result)[0]?.data as { fields?: Array<{ label: string; value: unknown }> })?.fields ?? [])
    .map((field) => [field.label, field.value]));

const boot = async (emptyFolders: readonly string[] = []) => {
  const live = await bootMailFactsServer([], {
    installed: [foundationRecipe('list-folders'), foundationRecipe('save-file-to-folder')],
  });
  const root = mkdtempSync(join(tmpdir(), 'd318-save-to-folder-live-'));
  mkdirSync(join(root, 'Receipts'), { recursive: true });
  writeFileSync(join(root, 'Receipts', 'march.pdf'), 'an older receipt');
  for (const name of emptyFolders) mkdirSync(join(root, name));
  // As the server's boot attaches them before its folders start
  // (`start-boot-recovery-and-adapters`): a folder's records join the registry.
  live.storage.fileStack!.attachWatchedFolders({
    registry: live.collection.collectionRegistry,
    bus: createWarehouseEventBus(),
    gates: {
      get: (slug) => createStorageGate({ quota: 512 * 1024 * 1024, reservePct: 1, surface: `collection:file:${slug}` }),
      release: () => {},
    },
  });
  await handleFileEnroll({ ...live.storage.fileStack!.enrollDeps, adapters: foldersWalkedOnce },
    { slug: 'documents', adapter_type: 'fs', config: { path: root } });
  // An emailed attachment, stored as the mail sync stores one.
  const received = live.collection.collectionRegistry.get('file', 'received') as unknown as {
    ingest(input: Record<string, unknown>): Promise<{ record_id: string }>;
  };
  const stored = await received.ingest({
    bytes: PDF, filename: 'scan.pdf', mime_type: 'application/pdf', origin: 'mail_attachment',
    source_id: 'req-1@owner.example:0', now: Date.now(),
  });
  const close = async (): Promise<void> => {
    // As the server's drain does: the folder's adapter stops before its database closes.
    await live.storage.fileStack!.disposeAll();
    await live.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { live, root, file_id: stored.record_id, close };
};

describe('D-318 follow-up 11 — saving an emailed attachment into a folder, on the composed server', () => {
  it('lists the connected folder and the folder inside it, then saves into it by name, never over a file', async () => {
    const { live, root, file_id, close } = await boot();
    try {
      // Connecting walks the folder; "My folders" then knows Receipts.
      await vi.waitFor(async () => {
        const folders = await run(live, 'list-folders', {});
        expect(folders).toMatchObject({ success: true });
        const table = renderOf(folders)[0]?.data as { rows?: Array<Record<string, unknown>> };
        expect(table.rows).toHaveLength(1);
        expect(table.rows![0]).toMatchObject({ folder: 'documents', writable: true, inside: 'Receipts' });
      }, { timeout: 10_000, interval: 100 });

      // In the owner's chat the save asks first, by its approval, and writes nothing until then.
      const asked = await run(live, 'save-file-to-folder', { file_id, folder: 'Receipts' }, CHAT);
      expect(asked).toMatchObject({ awaiting_approval: true });
      expect(readdirSync(join(root, 'Receipts'))).toEqual(['march.pdf']);
      // The question names the file and the folder, though the recipe picks its file in a step first (a file can start it).
      const [hold] = await live.execution.executeDeps.checkpointStore!.list();
      const { question } = hold!.run_question!;
      expect(question.unseen).toBeUndefined();
      expect(question.calls!.flatMap((call) => call.rows).map(({ label, value }) => [askDetailLabel(label), value]))
        .toEqual(expect.arrayContaining([['File', 'scan.pdf (Saved files)'], ['Folder', 'Receipts']]));
      // Asked to save nothing, it ends at once: a yes would have been for a save that cannot happen.
      const nothing = await run(live, 'save-file-to-folder', { folder: 'Receipts' }, CHAT);
      expect(nothing.awaiting_approval).toBeUndefined();
      expect(nothing).toMatchObject({ errors: [{ message: 'Choose the file to save.' }] });

      const saved = await run(live, 'save-file-to-folder', { file_id, folder: 'Receipts' }, FROM_THE_APP);
      expect(saved).toMatchObject({ success: true });
      // The owner ran it from the app: a write the owner runs asks nothing.
      expect(saved).not.toHaveProperty('awaiting_approval');
      expect(summaryOf(saved)).toMatchObject({
        Result: 'Saved scan.pdf in documents/Receipts.', Folder: 'documents', 'Saved as': 'Receipts/scan.pdf',
      });
      expect(readFileSync(join(root, 'Receipts', 'scan.pdf'))).toEqual(PDF);

      const again = await run(live, 'save-file-to-folder', { file_id, folder: 'receipts' }, FROM_THE_APP);
      expect(summaryOf(again).Result).toBe('Saved as scan (2).pdf in documents/Receipts: scan.pdf was already there.');
      expect(readdirSync(join(root, 'Receipts')).sort()).toEqual(['march.pdf', 'scan (2).pdf', 'scan.pdf']);
      expect(readFileSync(join(root, 'Receipts', 'march.pdf'), 'utf8')).toBe('an older receipt');
    } finally {
      await close();
    }
  }, 60_000);

  /** The owner's new folder holds nothing yet, so no stored file says it is there. */
  it('lists an empty folder inside the connected one, and saves into it by its name', async () => {
    const { live, root, file_id, close } = await boot(['Statements']);
    try {
      await vi.waitFor(async () => {
        const table = renderOf(await run(live, 'list-folders', {}))[0]?.data as { rows?: Array<Record<string, unknown>> };
        expect(table.rows?.[0]).toMatchObject({ folder: 'documents', inside: 'Receipts, Statements' });
      }, { timeout: 10_000, interval: 100 });
      const saved = await run(live, 'save-file-to-folder', { file_id, folder: 'Statements' }, FROM_THE_APP);
      expect(summaryOf(saved).Result).toBe('Saved scan.pdf in documents/Statements.');
      expect(readFileSync(join(root, 'Statements', 'scan.pdf'))).toEqual(PDF);
    } finally {
      await close();
    }
  }, 60_000);

  it('⛔ a folder that is not there saves nothing, and says which folders there are', async () => {
    const { live, root, file_id, close } = await boot();
    try {
      const refused = await run(live, 'save-file-to-folder', { file_id, folder: 'Taxes' }, FROM_THE_APP);
      expect(refused).toMatchObject({ success: false });
      expect(JSON.stringify(refused)).toContain('There is no folder called \\"Taxes\\". The folders Recued can save into: documents.');
      expect(readdirSync(root).sort()).toEqual(['Receipts']);
    } finally {
      await close();
    }
  }, 60_000);

  it('⛔ a run that started on its own asks before it saves, and nothing is written until then', async () => {
    const { live, root, file_id, close } = await boot();
    try {
      const held = await run(live, 'save-file-to-folder', { file_id, folder: 'documents' }, ON_ITS_OWN);
      expect(held).toMatchObject({ awaiting_approval: true });
      expect(readdirSync(root).sort()).toEqual(['Receipts']);
    } finally {
      await close();
    }
  }, 60_000);
});
