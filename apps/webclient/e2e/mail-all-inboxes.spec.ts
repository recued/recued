import { expect, test } from '@playwright/test';
import type {
  CollectionListQuery, CollectionRecord, MailAllInboxesCursor, MailAllInboxesResult, MailConversationRequest, MailMessageRef,
  MailMessageMoveRequest, MailMutationResult,
} from '@recued/contracts';
import { getMailConversation } from '../../../backend/server/src/collections/mail/conversation-read.js';
import { getMailMessage } from '../../../backend/server/src/collections/mail/message-read.js';
import type { CanonicalMessage } from '../../../backend/server/src/collections/mail/provider.js';
import { moveOutlookMessage } from '../../../backend/server/src/collections/mail/message-state.js';
import type { CollectionRegistry } from '../../../backend/server/src/collections/registry.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 } });

test('opens each inbox message with its own sending grant and returns to the filtered list', async ({ page }) => {
  const now = 1_800_000_000_000;
  const mailboxes = [
    { slug: 'personal', adapter_type: 'gmail', account_email: 'personal@example.test', send_capable: false },
    { slug: 'work', adapter_type: 'graph', account_email: 'work@example.test', send_capable: true },
  ].map(mailbox => ({ ...mailbox, auth_state: 'healthy', receive_capable: true, sent_lookup_capable: true, caps: {} }));
  const saved = (id: string, subject: string, account: string, read: boolean, at: number): CollectionRecord => ({
    record_id: id, source_id: id, received_at: at, modified_at: at,
    body_inline: subject, size_bytes: subject.length,
    hot_fields: { from: 'customer@example.test', to: [account], subject, is_read: read, is_flagged: false,
      direction: 'inbound', thread_id: id, folder: account.startsWith('work') ? 'opaque-inbox-id' : 'INBOX',
      rfc_message_id: `<${id}@example.test>`,
    },
  });
  const records = new Map([
    ['personal', [saved('same-id', 'Personal copy', 'personal@example.test', false, now - 1),
      saved('older', 'Older inbox message', 'personal@example.test', false, now - 3)]],
    ['work', [saved('same-id', 'Work copy', 'work@example.test', false, now),
      saved('read', 'Already read', 'work@example.test', true, now - 2)]],
  ]);
  const get = (slug: string, id: string) => records.get(slug)?.find(row => row.record_id === id) ?? null;
  const getIncarnation = (slug: string) => `${slug}-v1`;
  const folders = [{ id: 'opaque-inbox-id', name: 'Inbox', has_children: false },
    { id: 'clients-id', name: 'Clients', has_children: true }, { id: 'acme-id', name: 'Acme', has_children: false }];
  const moveRequests: MailMessageMoveRequest[] = [];
  let writes = 0;
  let loseReply = true;
  const collections = new Map(mailboxes.map(mailbox => {
    const { slug } = mailbox;
    return [slug, {
      get: (id: string) => get(slug, id),
      list: (query: CollectionListQuery) => (records.get(slug) ?? []).filter(row => row.hot_fields.thread_id === query.filters?.thread_id),
      accountEmail: mailbox.account_email,
      mutationCapable: slug === 'work',
      applyVerifiedMutation: (id: string, value: MailMutationResult): CollectionRecord | null => {
        const old = get(slug, id);
        if (!old) return null;
        const updated = { ...old, record_id: value.source_id, source_id: value.source_id, modified_at: now + 1,
          hot_fields: { ...old.hot_fields, folder: value.folder_or_label, is_read: value.is_read, is_flagged: value.is_flagged } };
        records.set(slug, (records.get(slug) ?? []).map(record => record.record_id === id ? updated : record));
        return updated;
      },
      provider: {
        kind: slug === 'work' ? 'graph' as const : 'gmail' as const,
        readMovePlacement: async (id: string) => {
          const row = get(slug, id);
          return row ? { source_id: row.source_id, folder_id: String(row.hot_fields.folder),
            rfc_message_id: String(row.hot_fields.rfc_message_id).replace(/^<|>$/g, '') } : null;
        },
        listMoveFolders: async (parent?: string) => parent === 'clients-id' ? folders.slice(2) : folders.slice(0, 2),
        getMoveFolder: async (id: string) => folders.find(folder => folder.id === id) ?? null,
        moveMessage: async (): Promise<MailMutationResult> => {
          writes++;
          return { source_id: 'work-moved', folder_or_label: 'acme-id', is_read: false, is_flagged: false };
        },
        fetchMessage: async (id: string): Promise<CanonicalMessage | null> => {
        const row = get(slug, id);
        return row ? {
          source_id: row.source_id, from: String(row.hot_fields.from), to: [mailbox.account_email], cc: [],
          subject: String(row.hot_fields.subject), thread_id: String(row.hot_fields.thread_id), direction: 'inbound',
          folder_or_label: String(row.hot_fields.folder), is_read: row.hot_fields.is_read === true, is_flagged: false,
          has_attachments: false, received_at: row.received_at, body_text: row.body_inline ?? '',
          rfc_message_id: String(row.hot_fields.rfc_message_id),
        } : null;
      } },
    }] as const;
  }));
  const collection = (slug: string) => collections.get(slug);
  let behind = true;
  const firstPage = [['work', 'same-id'], ['personal', 'same-id'], ['work', 'read']] as const;
  const olderPage = [['personal', 'older']] as const;
  const next: MailAllInboxesCursor = { slug: 'personal', record_id: 'same-id', received_at: now - 1, scope: '0'.repeat(64) };
  const pageFor = (unread: boolean, before: unknown): MailAllInboxesResult => ({
    rows: (before ? olderPage : firstPage).flatMap(([slug, id]) => {
      const row = get(slug, id);
      if (!row || unread && row.hot_fields.is_read === true) return [];
      return [{ slug, record_id: row.record_id, received_at: row.received_at, subject: String(row.hot_fields.subject),
        from: String(row.hot_fields.from), is_read: row.hot_fields.is_read === true }];
    }),
    sources: mailboxes.map(box => ({ slug: box.slug, account: box.account_email,
      status: box.slug === 'work' && behind ? 'behind' : 'current' })),
    ...(!before ? { next } : {}),
  });
  const reads: MailMessageRef[] = [];
  const registry = { get: (_platform: string, slug: string) => collection(slug) } as unknown as CollectionRegistry;
  await page.exposeFunction('__allInboxesRpc', async (method: string, args?: Record<string, unknown>) => {
    if (method === 'collection.listInstances') return { result: { instances: mailboxes.map(box => ({
      ...box, platform: 'mail', mail_all_inboxes_available: true, last_synced_at: now,
    })) } };
    if (method === 'collection.mail.list') return { result: { instances: mailboxes } };
    if (method === 'collection.mail.inbox.all') {
      const result = pageFor(args?.unread === true, args?.before);
      behind = false;
      return { result };
    }
    if (method === 'collection.list' && args?.platform === 'mail') return { result: { records: records.get(String(args.slug)) ?? [] } };
    if (method === 'collection.get' && args?.platform === 'mail') return { result: { record: get(String(args.slug), String(args.record_id)) } };
    if (method === 'collection.mail.conversation.get') {
      return { result: getMailConversation({ getCollection: collection, getIncarnation }, args as unknown as MailConversationRequest) };
    }
    if (method === 'collection.mail.message.get') {
      const ref = args as unknown as MailMessageRef;
      reads.push(ref);
      return { result: await getMailMessage({ getCollection: collection, getIncarnation,
        listMailInstances: async () => ({ instances: mailboxes }) }, ref) };
    }
    if (method === 'collection.mail.message.move') {
      const request = args as unknown as MailMessageMoveRequest;
      moveRequests.push(request);
      const result = await moveOutlookMessage({ registry, getCollection: collection, getIncarnation,
        deleteLocalRecord: async () => { throw new Error('Expected the new Outlook identity.'); } }, request);
      if (result.kind === 'moved' && loseReply) {
        loseReply = false;
        return { error: { code: 'unavailable', message: 'The move reply was interrupted.' } };
      }
      return { result };
    }
    if (method === 'mail.drafts.list') return { result: { drafts: [], next_cursor: null } };
    if (method === 'mail_fact.email.get') return { result: { fact_count: 0, security_notice: false } };
    return undefined;
  });
  await page.addInitScript(() => {
    const host = window as unknown as { __allInboxesRpc: (method: string, args: unknown) => Promise<unknown> };
    Object.assign(window, { __connectionsFixture: (method: string, args: unknown) => host.__allInboxesRpc(method, args) });
  });
  await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/mail`);
  await page.getByRole('group', { name: 'Mailboxes', exact: true }).getByRole('link', { name: 'All inboxes', exact: true }).click();
  await expect(page).toHaveURL(/#data\/mail\/inboxes$/);

  const inboxes = page.getByRole('region', { name: 'All inboxes', exact: true });
  const links = inboxes.getByRole('list', { name: 'Inbox messages', exact: true }).getByRole('link');
  const warnings = inboxes.getByRole('list', { name: 'Inbox sync warnings', exact: true });
  await expect(warnings).toContainText('work@example.test');
  await expect(warnings).not.toContainText('personal@example.test');
  await expect(links.first()).toContainText('Work copy');
  await expect(links.first()).toContainText('Mailbox · work@example.test');
  await expect(links.nth(1)).toContainText('Mailbox · personal@example.test');
  await inboxes.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(warnings).toHaveCount(0);

  const unread = inboxes.getByRole('button', { name: 'Unread only', exact: true });
  await unread.click();
  await expect(links).toHaveCount(2);
  await expect(inboxes.getByText('Already read', { exact: true })).toHaveCount(0);
  await inboxes.getByRole('button', { name: 'Load older messages', exact: true }).click();
  await expect(links.nth(2)).toContainText('Older inbox message');

  const personal = links.filter({ hasText: 'Personal copy' });
  await personal.click();
  await expect(page).toHaveURL(/#data\/mail\/record\/personal\/same-id$/);
  const email = page.getByRole('article', { name: 'Email message', exact: true });
  await expect(email).toContainText('Sending is unavailable for this mailbox.');
  await expect(email.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await email.getByRole('button', { name: 'More', exact: true }).click();
  await expect(email.getByRole('button', { name: 'Move to folder', exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(unread).toHaveAttribute('aria-pressed', 'true');
  await expect(links).toHaveCount(3);
  await expect(personal).toBeFocused();

  const work = links.filter({ hasText: 'Work copy' });
  await work.click();
  await expect(page).toHaveURL(/#data\/mail\/record\/work\/same-id$/);
  await email.getByRole('button', { name: 'Reply', exact: true }).click();
  const composer = page.getByRole('dialog', { name: 'Reply', exact: true });
  await expect(composer).toContainText('work@example.test');
  await composer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Keep this email for later?', exact: true })
    .getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(composer).toBeHidden();
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page).toHaveURL(/#data\/mail\/inboxes$/);
  await expect(work).toBeFocused();
  await work.click();
  await email.getByRole('button', { name: 'More', exact: true }).click();
  await email.getByRole('button', { name: 'Move to folder', exact: true }).click();
  const foldersDialog = page.getByRole('dialog', { name: 'Move to folder' });
  await expect(foldersDialog).toContainText('Current folder Inbox');
  await expect(foldersDialog.getByRole('radio', { name: 'Inbox (current folder)' })).toBeDisabled();
  await foldersDialog.getByRole('button', { name: 'Open Clients' }).click();
  await expect(foldersDialog.getByRole('heading', { name: 'Clients' })).toBeVisible();
  await foldersDialog.getByRole('radio', { name: 'Acme', exact: true }).check();
  await foldersDialog.getByRole('button', { name: 'Move email' }).click();
  await expect(foldersDialog.getByRole('alert')).toBeVisible();
  await foldersDialog.getByRole('button', { name: 'Retry move' }).click();
  await expect(foldersDialog).toBeHidden();
  await expect(page).toHaveURL(/#data\/mail\/record\/work\/work-moved$/u);
  await expect(email).toContainText('Moved to Acme.');
  await expect(email).toContainText('Work copy');
  expect(writes).toBe(1);
  const attempts = moveRequests.filter(request => request.action === 'move');
  expect(attempts).toHaveLength(2);
  expect(attempts[0]).toEqual(attempts[1]);
  expect(attempts[0]).toMatchObject({ slug: 'work', record_id: 'same-id', source_folder_id: 'opaque-inbox-id',
    destination_folder_id: 'acme-id' });
  await page.goBack();
  await expect(page).toHaveURL(/#data\/mail\/inboxes$/u);
  await expect(work).toHaveCount(0);
  await expect(personal).toBeVisible();
  await expect(unread).toHaveAttribute('aria-pressed', 'true');
  expect(reads.map(({ slug, record_id }) => [slug, record_id])).toEqual(
    expect.arrayContaining([['personal', 'same-id'], ['work', 'same-id'], ['work', 'work-moved']]),
  );
});
