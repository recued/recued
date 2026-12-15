import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RpcError, type CollectionListQuery, type CollectionRecord, type MailConversationRequest,
  type MailMessageLabelsChange, type MailMessageRef } from '@recued/contracts';
import { createStorageGate } from '@recued/storage-gate';
import { createWarehouseEventBus } from '@recued/warehouse-events';
import { makeCollectionHandlers } from '../../../backend/server/src/collections/collection-handler.js';
import { createInstanceStore } from '../../../backend/server/src/collections/instance-store.js';
import { createGmailProvider, GMAIL_MODIFY_SCOPE } from '../../../backend/server/src/collections/mail/gmail-provider.js';
import { createMailCollection, mailRecordIdForSource } from '../../../backend/server/src/collections/mail/mail-collection.js';
import { createCollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { createBlobStore } from '../../../backend/server/src/storage/blob-store.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 640 } });

test('adds and removes a Gmail label on the selected email and browses it from the mailbox', async ({ page }, testInfo) => {
  const db = new Database(':memory:');
  const slug = 'work', incarnation = 'work-v1', label = 'Label_42';
  const account = 'owner@example.test', sender = 'supplier@example.test', thread = 'quote-thread';
  const remote = new Map([
    ['latest', { subject: 'Supplier quote', at: 1_795_000_000_000, labels: ['INBOX', 'UNREAD'] }],
    ['previous', { subject: 'Earlier quote', at: 1_794_000_000_000, labels: ['INBOX'] }],
  ]);
  const writes: Array<{ sourceId: string; addLabelIds?: string[]; removeLabelIds?: string[] }> = [];
  const credentials = new Map([
    ['gmail.work.access_token', 'fixture-token'], ['gmail.work.expires_at', String(Date.now() + 3_600_000)],
  ]);
  const accountStore = {
    get: async (key: string) => credentials.get(key) ?? null,
    set: async (key: string, value: string) => { credentials.set(key, value); },
    delete: async (key: string) => { credentials.delete(key); },
  };
  const provider = createGmailProvider({
    slug, accountStore,
    providerConfig: { tokenUrl: 'https://oauth2.googleapis.com/token', clientId: 'fixture', clientSecret: 'fixture' },
    config: () => ({ account_slug: slug, account_email: account, backfill_days: 30, poll_seconds: 30, granted_scopes: [GMAIL_MODIFY_SCOPE] }),
    fetcher: async (url, init) => {
      const path = new URL(url).pathname;
      if (path.endsWith('/labels')) return Response.json({ labels: [
        { id: 'INBOX', name: 'Inbox', type: 'system' }, { id: label, name: 'Projects', type: 'user' },
      ] });
      const match = /\/messages\/([^/]+)(\/modify)?$/u.exec(path);
      const sourceId = match?.[1] ?? '';
      const message = remote.get(sourceId);
      if (!message) throw new Error(`Unexpected Gmail fixture request ${path}`);
      if (match?.[2]) {
        if (init?.method !== 'POST') throw new Error('Label updates must use POST.');
        const delta = JSON.parse(init.body ?? '{}') as { addLabelIds?: string[]; removeLabelIds?: string[] };
        writes.push({ sourceId, ...delta });
        message.labels = [...new Set([...message.labels, ...(delta.addLabelIds ?? [])])]
          .filter(id => !delta.removeLabelIds?.includes(id));
        // Some responses omit labelIds. The provider must fetch them before
        // confirming the removal and reflecting the Inbox membership.
        if (delta.removeLabelIds?.length) return Response.json({ id: sourceId });
      }
      const raw = Buffer.from([
        `From: ${sender}`, `To: ${account}`, `Subject: ${message.subject}`,
        `Message-ID: <${sourceId}@example.test>`, 'Content-Type: text/plain', '', message.subject,
      ].join('\r\n')).toString('base64url');
      return Response.json({ id: sourceId, threadId: thread, internalDate: String(message.at), labelIds: message.labels, raw });
    },
  });
  const collection = createMailCollection({
    db, slug, provider, bus: createWarehouseEventBus(), blobs: createBlobStore(testInfo.outputPath('cas')),
    gate: createStorageGate({ quota: 1_000_000, reservePct: 0, surface: 'gmail-label-test' }),
    config: () => ({ backfill_days: 30, retention_days: 365, quota_bytes: 1_000_000 }),
  });
  const registry = createCollectionRegistry(); registry.register(collection);
  const instances = { ...createInstanceStore({ db }), getIncarnation: () => incarnation };
  const handlers = makeCollectionHandlers({ registry, mailEnroll: { instances, accountStore } })!.handlers;
  const client: WsClient = { ws: null, realm: 'test', instance_id: 'owner', client_kind: 'webclient', display_name: 'Owner', connected_at: 0 };
  try {
    for (const [source_id, message] of remote) {
      const record: CollectionRecord = {
        record_id: mailRecordIdForSource(source_id), source_id, received_at: message.at, modified_at: message.at,
        body_inline: message.subject, size_bytes: message.subject.length,
        hot_fields: { thread_id: thread, subject: message.subject, from: sender, to: [account],
          direction: 'inbound', folder: 'INBOX', is_read: !message.labels.includes('UNREAD'), is_flagged: false,
          rfc_message_id: `<${source_id}@example.test>`, labels: message.labels, has_attachments: false },
      };
      collection.upsert(record);
    }
    await page.exposeFunction('__gmailLabelsRpc', async (method: string, args: Record<string, unknown>) => {
      try {
        if (method === 'collection.listInstances') return { result: { instances: [
          { platform: 'mail', slug, adapter_type: 'gmail', account_email: account, auth_state: 'healthy', caps: {} },
        ] } };
        if (method === 'collection.list' && args.platform === 'mail')
          return { result: await handlers[method](args as unknown as CollectionListQuery, client) };
        if (method === 'collection.get' && args.platform === 'mail')
          return { result: await handlers[method]({ platform: 'mail', slug, record_id: String(args.record_id) }, client) };
        if (method === 'collection.mail.labels.list') return { result: await handlers[method]({ slug: String(args.slug) }, client) };
        if (method === 'collection.mail.message.updateLabels') return { result: await handlers[method](args as unknown as MailMessageLabelsChange, client) };
        if (method === 'collection.mail.message.get') return { result: await handlers[method](args as unknown as MailMessageRef, client) };
        if (method === 'collection.mail.conversation.get') return { result: await handlers[method](args as unknown as MailConversationRequest, client) };
        return undefined;
      } catch (error) {
        if (error instanceof RpcError) return { error: { code: error.code, message: error.message } };
        throw error;
      }
    });
    await page.addInitScript(() => {
      const host = window as unknown as { __gmailLabelsRpc: (method: string, args: unknown) => Promise<unknown> };
      Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => host.__gmailLabelsRpc(method, args) });
    });
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/mail`);
    const view = page.getByRole('combobox', { name: 'Mailbox view', exact: true });
    const latest = page.locator(`[data-collection-record="${mailRecordIdForSource('latest')}"]`);
    const older = page.locator(`[data-collection-record="${mailRecordIdForSource('previous')}"]`);
    const reader = page.getByRole('article', { name: 'Email message', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Labels', exact: true });
    const projects = dialog.getByRole('checkbox', { name: 'Projects', exact: true });
    const back = page.getByRole('button', { name: '← Back', exact: true });
    const openLabels = async () => {
      await latest.click();
      await reader.getByRole('button', { name: 'More', exact: true }).click();
      await reader.getByRole('button', { name: 'Labels', exact: true }).click();
    };
    const save = async () => {
      await dialog.getByRole('button', { name: 'Save labels', exact: true }).click();
      await expect(reader.getByText('Labels updated.', { exact: true })).toBeVisible();
      await back.click();
    };

    await view.selectOption('INBOX');
    await openLabels();
    await expect(dialog.getByRole('checkbox', { name: 'Inbox', exact: true })).toHaveCount(0);
    await projects.check();
    await save();
    await expect(latest).toBeVisible();
    await view.selectOption({ label: 'Projects' });
    await expect(latest).toBeVisible();
    await expect(older).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh messages', exact: true }).click();
    await expect(page.locator('[data-mail-inbox-status]')).toHaveText('1 saved message shown matching these filters.');
    await openLabels();
    await expect(projects).toBeChecked();
    await projects.uncheck();
    await save();
    await expect(view).toHaveValue(`label:${label}`);
    await expect(latest).toHaveCount(0);
    await view.selectOption('INBOX');
    await expect(latest).toBeVisible();
    await expect(older).toBeVisible();
    expect(writes).toEqual([{ sourceId: 'latest', addLabelIds: [label] }, { sourceId: 'latest', removeLabelIds: [label] }]);
    expect(remote.get('latest')?.labels).toEqual(['INBOX', 'UNREAD']);
  } finally {
    await collection.close();
    db.close();
  }
});
