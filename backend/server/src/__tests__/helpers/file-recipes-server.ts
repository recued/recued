/** D-417 — a composed server for the recipes a file can start (`mail-facts-live-server.ts`'s, with the shipped recipes):
 *  its received files are those the mail sync saved, and its connected folder, `documents`, is connected as Settings
 *  connects one, on a real disk, each change reported as the watch reports it (the watch itself is
 *  `watched-folders.test.ts`'s). */

import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { simpleParser } from 'mailparser';
import { expect, vi } from 'vitest';
import { MAIL_RECONCILIATION_ID_HEADER, type ExecutionSource, type RecipeDefinition } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import type { WarehouseEvent } from '@recued/warehouse-events';

import { createAdapterRegistry } from '../../collections/file/adapter-registry.js';
import { fsAdapterFactory } from '../../collections/file/adapters/fs/index.js';
import { probeFsCaps } from '../../collections/file/adapters/fs/probe.js';
import { handleFileEnroll } from '../../collections/file/enroll.js';
import type { InboundFileCollection } from '../../collections/file/inbound-file-collection.js';
import { watchedFileRecordId, type WatchedFolderCollection } from '../../collections/file/watched-folder-collection.js';
import { handleExecute } from '../../execute-handler.js';
import { handleTriggersCreate } from '../../triggers/handler.js';
import { foundationRecipe } from './foundation-recipe.js';
import { bootMailFactsServer, OWNER, senderPassed, type GmailMessage, type GmailSent } from './mail-facts-live-server.js';

export const SEND = 'send-file-by-mail';
export const SAVE = 'save-file-to-folder';
export const TASK = 'make-task-from-file';
export const ACCOUNTANT = 'books@accountant.example';
/** The owner's own run from the app: a write runs as they asked. */
export const FROM_THE_APP: ExecutionSource = { channel: 'user', actor: 'user_self', user_id: 'owner', client_token_id: 'client-1' };
export const PDF = Buffer.from('%PDF-1.4 Acme Power invoice INV-12\n');
export const RECEIVED = 'data.file.received.file.created';
export const FOLDER = 'data.file.documents.file.created';

/** An email with one PDF. */
export const mailWithPdf = (id: string, at: number, filename = 'invoice.pdf', content: string | Buffer = PDF): GmailMessage => ({
  id,
  at,
  raw: [
    ...senderPassed('billing@acme-power.example'),
    'From: "Acme Power" <billing@acme-power.example>', `To: ${OWNER}`, 'Subject: Your invoice', `Message-ID: <${id}@acme-power.example>`,
    `Date: ${new Date(at).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="m1"', '',
    '--m1', 'Content-Type: text/plain; charset=utf-8', '', 'The invoice is attached.',
    '--m1', `Content-Type: application/pdf; name="${filename}"`, `Content-Disposition: attachment; filename="${filename}"`,
    'Content-Transfer-Encoding: base64', '', Buffer.from(content).toString('base64'), '--m1--', '',
  ].join('\r\n'),
});

export type Live = Awaited<ReturnType<typeof bootMailFactsServer>>;

export interface FileServerOptions {
  /** Slice 3's offers, over a rehearsal store. */
  readonly arrivalOffers?: boolean;
  /** The recipes stay as Recued ships them, their pack not installed: how a new server has them, and Chat runs them. */
  readonly onlyShipped?: boolean;
}
export const boot = (scans: readonly RecipeDefinition[] = [], { onlyShipped, ...opts }: FileServerOptions = {}) =>
  bootMailFactsServer([], {
    installed: [...(onlyShipped === true ? [] : [foundationRecipe(SAVE), foundationRecipe(TASK)]), ...scans],
    sendCapable: true, ...opts,
  });

/** A virus scan whose own automation runs beside the check, and needs no program: it goes by the file's name. */
export const SCAN = 'scan-by-name';
export const scanByName = {
  recipe_id: SCAN, version: 1, ttl: 0,
  metadata: { name: 'Scan by name', description: 'Flags a file named eicar.', author: 'recued-core', supported_platforms: [] },
  variables: {},
  event_triggers: [{ event: 'data.file.received.*.created' }],
  steps: [
    { id: 'file', op: 'core.storage.file.describe', args: { file_id: '{{context.event.payload.record_id}}' } },
    { id: 'bad', transform: 'compare', left: '{{step.file.filename}}', operator: 'contains', right: 'eicar' },
    { id: 'verdict', transform: 'ternary', if: '{{step.bad}}', then: 'flagged', else: 'clean' },
    { id: 'write', op: 'core.storage.file.set-scan-status',
      args: { record_id: '{{context.event.payload.record_id}}', status: '{{step.verdict}}' } },
    { id: 'card', transform: 'to_summary', fields: [{ label: 'Scan verdict', value: '{{step.verdict}}' }] },
  ],
  output: { render: [{ type: 'summary', source: 'step.card' }] },
} as unknown as RecipeDefinition;

export const run = (live: Live, recipe_id: string, config: Record<string, unknown>) =>
  handleExecute(live.execution.executeDeps, { recipe_id, config, trigger_source: 'manual', execution_source: FROM_THE_APP } as never);

export const summaryOf = (result: unknown): Record<string, unknown> => {
  const render = (result as { output?: { render?: Array<{ data?: { fields?: Array<{ label: string; value: unknown }> } }> } })
    .output?.render ?? [];
  return Object.fromEntries((render[0]?.data?.fields ?? []).map((field) => [field.label, field.value]));
};

/** How each fire of `recipe_id` ended, oldest first. */
export const fires = async (live: Live, recipe_id: string): Promise<string[]> =>
  (await live.fired()).filter((f) => f.recipe_id === recipe_id).sort((a, b) => a.timestamp - b.timestamp).map((f) => f.detail ?? '');

/** Armed on a file's arrival, as slice 3's offer will arm it: the settings on the recipe's dish. */
export const arm = (
  live: Live, recipe_id: string, pattern: string, settings: Record<string, unknown>,
  more: { filter?: Record<string, string>; fills?: string } = {},
) => {
  const dishes = live.execution.executeDeps.dishStore!;
  const dish = dishes.getDefault(recipe_id);
  const row = { recipe_id, publisher_id: 'recued-core', pattern, ...more };
  if (dish === null) return handleTriggersCreate(live.triggers.triggersDeps, { ...row, config_overlay: settings });
  dishes.set({ ...dish, config_overlay: { ...dish.config_overlay, ...settings } });
  return handleTriggersCreate(live.triggers.triggersDeps, { ...row, dish_id: dish.dish_id });
};

export const received = (live: Live) => live.collection.collectionRegistry.get('file', 'received') as unknown as InboundFileCollection;
/** The file the mail sync saved from the email. */
export const attachment = (live: Live): string =>
  received(live).list({ platform: 'file', slug: 'received', limit: 50 }).find((row) => row.hot_fields.origin === 'mail_attachment')!.record_id;

export const emailOf = async (out: GmailSent) => {
  const parsed = await simpleParser(Buffer.from(out.raw));
  return {
    to: parsed.to && !Array.isArray(parsed.to) ? parsed.to.text : null,
    subject: parsed.subject,
    text: (parsed.text ?? '').trim(),
    files: parsed.attachments.map((file) => ({ filename: file.filename, content: file.content.toString() })),
    reconciliation_id: parsed.headers.get(MAIL_RECONCILIATION_ID_HEADER) ?? null,
  };
};

/** The `fs` adapter with no live watch (`d-318-save-to-folder-live.test.ts` says why). */
export const foldersWalkedOnce = createAdapterRegistry();
foldersWalkedOnce.register({
  ...fsAdapterFactory,
  probeCaps: (config) => probeFsCaps({ path: String(config.path) }, { probeRealtimeWatch: async () => false }),
});

/** A connected folder, `documents`, its files' events on the server's own bus. */
export const connectFolder = async (live: Live) => {
  const root = mkdtempSync(join(tmpdir(), 'd417-file-recipes-'));
  mkdirSync(join(root, 'Receipts'), { recursive: true });
  writeFileSync(join(root, 'Receipts', 'march.pdf'), 'an older receipt');
  live.storage.fileStack!.attachWatchedFolders({
    registry: live.collection.collectionRegistry,
    bus: live.app.warehouseBus,
    gates: {
      get: (slug) => createStorageGate({ quota: 512 * 1024 * 1024, reservePct: 1, surface: `collection:file:${slug}` }),
      release: () => {},
    },
  });
  await handleFileEnroll({ ...live.storage.fileStack!.enrollDeps, adapters: foldersWalkedOnce },
    { slug: 'documents', adapter_type: 'fs', config: { path: root } });
  await vi.waitFor(() => {
    expect(live.collection.collectionRegistry.get('file', 'documents')?.get(watchedFileRecordId('documents', 'Receipts/march.pdf'))).toBeTruthy();
  }, { timeout: 10_000, interval: 50 });
  /** The watch reports what is on disk at `path` now. */
  const report = async (path: string): Promise<void> => {
    await (live.collection.collectionRegistry.get('file', 'documents') as unknown as WatchedFolderCollection)
      .ingest({ type: 'change', path: join(root, path) });
  };
  const put = async (path: string, text: string): Promise<void> => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    await report(path);
  };
  return { root, report, put, receipts: () => readdirSync(join(root, 'Receipts')).sort() };
};
export type Folder = Awaited<ReturnType<typeof connectFolder>>;

export const withServer = async (
  test: (live: Live, folder: () => Promise<Folder>) => Promise<void>, scans: readonly RecipeDefinition[] = [],
  opts: FileServerOptions = {},
): Promise<void> => {
  const live = await boot(scans, opts);
  let folder: Folder | undefined;
  try {
    await test(live, async () => (folder ??= await connectFolder(live)));
  } finally {
    await live.storage.fileStack!.disposeAll();
    await live.close();
    if (folder) rmSync(folder.root, { recursive: true, force: true });
  }
};

/** Every event a file's arrival published, to publish one again as a restart may. */
export const arrivals = (live: Live): WarehouseEvent[] => {
  const seen: WarehouseEvent[] = [];
  live.app.warehouseBus.subscribe('data.file.*.file.created', (event) => { seen.push(event); });
  return seen;
};
export const again = async (live: Live, event: WarehouseEvent): Promise<void> => {
  live.app.warehouseBus.emit({ ...event, at: event.at + 1 });
  await live.triggers.dispatcher.drained();
};
