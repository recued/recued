/** An email's row keeps its sender's name for the app's lists. An AI's mail tools go on giving the address only: the privacy
 *  layer hides the addresses it knows, and a name beside them would reach a model in clear.
 *
 *  Through a real mail collection and the handlers' own wrappers. */

import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

import { createWarehouseEventBus } from '@recued/warehouse-events';

import { buildChatTier1Handlers } from '../chat-tool-handlers.js';
import { buildRecord, createMailCollection } from '../collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../collections/registry.js';
import type { Collection } from '../collections/types.js';
import { createBlobStore } from '../storage/blob-store.js';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const done of cleanups.splice(0).reverse()) done(); });

it('gives an AI the sender\'s address, never the name, in a search, a list, a conversation and an email it reads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mail-sender-name-'));
  const db = new Database(':memory:');
  cleanups.push(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const mail = createMailCollection({
    db, blobs: createBlobStore(dir), gate: { addUsed: () => {}, getUsed: () => 0 } as never,
    bus: createWarehouseEventBus(), slug: 'inbox',
    provider: { start: async () => {}, stop: async () => {} } as never,
    config: () => ({ backfill_days: 3650, retention_days: 3650, quota_bytes: 1 << 26 }),
  });
  const { record } = buildRecord({
    source_id: 'car', from: 'riverside@garage.example', from_name: 'Riverside Garage', to: ['robin@example.test'], cc: [],
    subject: 'Your car is ready', thread_id: 'T-1', folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false,
    has_attachments: false, received_at: 1_800_000_000_000, body_text: 'It is ready to collect.',
  }, () => 1_800_000_000_000);
  expect(record.hot_fields.sender_name).toBe('Riverside Garage');
  mail.upsert({ ...record, body_inline: 'It is ready to collect.' });
  // Its sender's name stands nowhere but in the email's own "From".
  const { record: quote } = buildRecord({
    source_id: 'quote', from: 'office@kx-services.example', from_name: 'Grace Miller', to: ['robin@example.test'], cc: [],
    subject: 'Your quote', thread_id: 'T-2', folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false,
    has_attachments: false, received_at: 1_800_000_000_001, body_text: 'It is attached.',
  }, () => 1_800_000_000_001);
  mail.upsert({ ...quote, body_inline: 'It is attached.' });
  const registry = createCollectionRegistry();
  registry.register(mail as unknown as Collection as never);
  const handlers = buildChatTier1Handlers({
    getContactStore: () => undefined, getCollectionRegistry: () => registry, getAuditLog: () => undefined, getEnrichmentStore: () => undefined,
    getRecipeStore: () => ({ ids: () => [], get: () => null, getStored: () => null, listStored: () => [] }) as never,
    getExecutorConfig: () => ({ manifests: { get: () => null } }) as never, getExecuteRecipe: () => undefined,
  } as never) as Record<string, (a: unknown, c: unknown) => Promise<unknown>>;
  for (const [tool, args] of [
    ['mail.search', { query: 'collect' }], ['mail.search', {}], ['mail.search', { near_id: record.record_id }],
    ['mail.read', { slug: 'inbox', record_id: record.record_id }],
  ] as const) {
    const answer = await handlers[tool]!(args, { channel: 'internal_function_call', session_id: 'S', turn_id: 'T' }) as { ok: boolean; result: unknown };
    const text = JSON.stringify(answer.result);
    expect(text, `${tool} ${JSON.stringify(args)}`).toContain('riverside@garage.example');
    expect(text, `${tool} ${JSON.stringify(args)}`).not.toContain('Riverside Garage');
  }
  // Asked for the person by name, it is found, and the answer says no more than its address.
  const byName = await handlers['mail.search']!({ query: 'Grace' }, { channel: 'internal_function_call', session_id: 'S', turn_id: 'T' }) as { ok: boolean; result: unknown };
  expect(JSON.stringify(byName.result)).toContain('office@kx-services.example');
  expect(JSON.stringify(byName.result)).not.toContain('riverside@garage.example');
  expect(JSON.stringify(byName.result)).not.toContain('Miller');
});
