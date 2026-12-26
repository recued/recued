import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type {
  CollectionListQuery, CollectionRecord, MailConversationRequest, MailInboxListRequest, MailSnoozeChangeRequest,
} from '@recued/contracts';
import { getMailConversation } from '../../../backend/server/src/collections/mail/conversation-read.js';
import { createMailInboxSnooze } from '../../../backend/server/src/collections/mail/inbox-snooze.js';
import { createCollectionTable } from '../../../backend/server/src/collections/table.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 640 }, timezoneId: 'UTC', locale: 'en-US' });

for (const provider of ['gmail', 'graph'] as const) test(`snoozes ${provider} conversations in the mailbox and All inboxes`, async ({ page }) => {
  let now = Date.parse('2026-12-03T09:00:00Z');
  const until = Date.parse('2026-12-03T09:01:00Z');
  await page.clock.install({ time: new Date(now) });
  const db = new Database(':memory:');
  const slug = 'work', incarnation = 'work-v1';
  const folder = provider === 'graph' ? 'AAMk-opaque-inbox' : 'INBOX';
  const table = createCollectionTable({ db, platform: 'mail', slug });
  const snooze = createMailInboxSnooze({ db, table, slug, incarnation, provider, getIncarnation: () => incarnation, now: () => now });
  const record = (record_id: string, subject: string, received_at: number): CollectionRecord => ({
    record_id, source_id: record_id, received_at, modified_at: received_at,
    size_bytes: subject.length, body_inline: subject,
    hot_fields: { thread_id: `thread-${record_id}`, subject, from: 'supplier@example.test', to: ['owner@example.test'],
      direction: 'inbound', folder, is_read: false, is_flagged: false, has_attachments: false },
  });
  const original = record('quote', 'Supplier quote', now - 120_000);
  table.upsert(original);
  table.upsert(record('later', 'Newer email', now - 60_000));
  try {
    await page.exposeFunction('__mailSnoozeRpc', (method: string, params: Record<string, unknown>) => {
      if (method === 'collection.listInstances') return { result: { instances: [
        { platform: 'mail', slug, adapter_type: provider, mail_snooze_available: true, mail_all_inboxes_available: true,
          auth_state: 'healthy', caps: {}, last_synced_at: now },
      ] } };
      if (method === 'collection.list' && params.platform === 'mail') return { result: { records: table.list(params as unknown as CollectionListQuery)
        .map(row => ({ ...row, snoozed_until: snooze.until(row.hot_fields.thread_id) })) } };
      if (method === 'collection.get' && params.platform === 'mail') return { result: { record: table.get(String(params.record_id)) } };
      if (method === 'collection.mail.inbox.list') return { result: snooze.list(params as unknown as MailInboxListRequest, folder) };
      if (method === 'collection.mail.conversation.snooze') return { result: snooze.change(params as unknown as MailSnoozeChangeRequest, folder) };
      if (method === 'collection.mail.inbox.all') {
        const { records, next_wake_at } = snooze.list({
          slug, view: 'inbox', status: 'all', direction: 'all', attachments: false, limit: 30,
        }, folder, {});
        return { result: { now, next_wake_at, sources: [{ slug, account: 'owner@example.test', status: 'current' }],
          rows: records.map(({ record_id, received_at, hot_fields }) => ({
            slug, record_id, received_at, subject: hot_fields.subject, from: hot_fields.from, is_read: hot_fields.is_read,
          })),
        } };
      }
      if (method === 'collection.mail.conversation.get') {
        const conversation = getMailConversation({
          getCollection: () => ({ get: table.get, list: table.list, accountEmail: 'owner@example.test' }),
          getIncarnation: () => incarnation,
        }, params as unknown as MailConversationRequest);
        return { result: { ...conversation, snooze: snooze.read(conversation.thread_id, folder) } };
      }
      if (method === 'collection.mail.message.get') {
        const row = table.get(String(params.record_id))!;
        return { result: { slug, record_id: row.record_id, received_at: row.received_at,
          subject: row.hot_fields.subject, from: row.hot_fields.from, to: row.hot_fields.to, cc: [],
          body: row.body_inline, body_truncated: false, read: 'stored', reply: null } };
      }
      return undefined;
    });
    await page.addInitScript(() => {
      const host = window as unknown as { __mailSnoozeRpc: (method: string, params: unknown) => Promise<unknown> };
      Object.assign(window, { __connectionsFixture: (method: string, params: unknown) => host.__mailSnoozeRpc(method, params) });
    });
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/mail`);
    const view = page.getByRole('combobox', { name: 'Mailbox view', exact: true });
    const quote = page.locator('[data-collection-record="quote"]');
    const reader = page.getByRole('article', { name: 'Email message', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Snooze conversation', exact: true });
    const back = page.getByRole('button', { name: '← Back', exact: true });
    const putAside = async (returnAt = '2026-12-03T09:01') => {
      await quote.click();
      await reader.getByRole('button', { name: 'More', exact: true }).click();
      await reader.getByRole('button', { name: 'Snooze until…', exact: true }).click();
      await expect(dialog.getByLabel('Return at', { exact: true })).toBeFocused();
      await dialog.getByLabel('Return at', { exact: true }).fill(returnAt);
      await dialog.getByRole('button', { name: 'Snooze', exact: true }).click();
      await expect(reader.getByRole('status').filter({ hasText: 'Conversation snoozed.' })).toBeVisible();
      await back.click();
      await expect(quote).toHaveCount(0);
    };
    await view.selectOption('INBOX');
    await page.evaluate(() => {
      const heartbeat = () => window.__app.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
      heartbeat();
      setInterval(heartbeat, 10_000);
    });
    await putAside();
    // "All saved mail", the view a mailbox opens on, keeps the conversation and says when it comes back.
    await view.selectOption('all');
    await expect(quote).toContainText('Snoozed until');
    await view.selectOption('snoozed');
    await expect(quote).toContainText('Snoozed until');
    await page.getByRole('button', { name: 'Return now', exact: true }).click();
    await expect(quote).toHaveCount(0);
    await view.selectOption('INBOX');
    await expect(page.locator('.col-explorer-mail-row').first()).toHaveAttribute('data-collection-record', 'quote');
    await putAside();
    now = until;
    await page.clock.runFor(60_001);
    await expect(page.locator('.col-explorer-mail-row').first()).toHaveAttribute('data-collection-record', 'quote');

    await putAside('2026-12-03T09:02');
    await page.getByRole('link', { name: 'All inboxes', exact: true }).click();
    const combined = page.getByRole('region', { name: 'All inboxes', exact: true });
    await expect(combined.getByRole('link', { name: /Newer email/ })).toBeVisible();
    const combinedQuote = combined.getByRole('link', { name: /Supplier quote/ });
    await expect(combinedQuote).toHaveCount(0);
    now += 60_000;
    await page.clock.runFor(60_001);
    await expect(combinedQuote).toBeVisible();
    expect(table.get(original.record_id)).toMatchObject({ received_at: original.received_at, hot_fields: original.hot_fields });
  } finally { db.close(); }
});
