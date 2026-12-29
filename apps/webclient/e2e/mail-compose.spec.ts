import { expect, test, type Page } from '@playwright/test';
import { openMailActions, openMailAi, openMailOptions } from './helpers/mail-compose.js';
import type { CalendarAvailabilityResult, CalendarOverlapRequest, CollectionListQuery, MailAttachmentVersionRequest, MailConversationAttachmentsRequest, MailDraft, MailDraftSource,
  MailMessageSnapshot, MailMessageStateChange, MailMessageAttachmentsSnapshot } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installSearchEverywhereFixture } from './helpers/search-everywhere-fixture.js';
import type { MailRecoveryEntry } from '../src/mail/compose-recovery.js';

installFullAppHooks();
const field = (page: Page, name: string) => page.locator(`[data-form-field="${name}"]`);
const brief = (page: Page) => page.locator('[data-mail-compose-ai-brief]');
const dialog = (page: Page) => page.getByRole('dialog', { name: /Reply|Forward|New mail/ });
const mailFilters = (page: Page) => page.getByRole('button', { name: 'Mail filters', exact: true });

const boot = async (page: Page, opts: { sending?: boolean; thread?: boolean; historyFails?: boolean; messageCount?: number; group?: boolean; forwarding?: boolean; triage?: 'writable' | 'read_only'; attachments?: boolean; attachmentVersions?: boolean; conversationFiles?: boolean; durableProfile?: boolean; inbox?: boolean; archive?: boolean; draftDiscovery?: boolean; draftModels?: 'available' | 'legacy' } = {}): Promise<void> => {
  const { sending = true, thread = false, historyFails = false, messageCount = 3, group = false, forwarding = true, attachments = false } = opts;
  await page.addInitScript(({ sending, thread, historyFails, messageCount, group, forwarding, triage, attachments, attachmentVersions, conversationFiles, inbox, archive, draftDiscovery, draftModels }) => {
    let canSend = sending, held = false, fail = false, sendHeld = false;
    let groupReply = group, copyRecipient = 'copy@example.test', replyMailbox = 'owner@example.test';
    let senderMailbox = 'owner@example.test';
    let sendOutcome: 'held' | 'sent' | 'lost' | 'incomplete' = 'held';
    let forwardAvailable = forwarding, partialBody = false, originalAttachments = attachments;
    let originalMissing = false;
    let originalBody = 'Please review the revised scope. Can you confirm the delivery date?';
    const recipients = () => groupReply ? ['owner@example.test', 'colleague@example.test', 'DESK@example.test'] : ['owner@example.test'];
    const copies = () => groupReply ? [copyRecipient, 'COLLEAGUE@example.test', 'OWNER@example.test'] : ['copy@example.test'];
    let release: (() => void) | undefined;
    let releaseSend: (() => void) | undefined;
    let holdMailbox = false, mailboxReplies = 0, releaseMailbox: (() => void) | undefined;
    let saved: MailDraft | null = null;
    const seedDraft = (index: number, subject: string, mailbox: string, messageId: string): MailDraft => ({
      draft_id: `mad_00000000-0000-4000-8000-00000000000${index}`, incarnation: `draft-${index}`, revision: 1,
      content: { sender_mail_instance: mailbox, in_reply_to: messageId, to: ['lead@example.test'], subject,
        body: `Draft text for ${subject}.`, body_format: 'text' },
      origin_contract_id: null, created_at: 1_700_000_000_000, updated_at: 1_700_000_000_000 + index,
    });
    const seeded = draftDiscovery ? [
      seedDraft(2, 'First reply draft', 'work', '<mail-64@example.test>'),
      seedDraft(3, 'Updated reply draft', 'work', '<mail-64@example.test>'),
      seedDraft(4, 'Other mailbox draft', 'other', '<mail-64@example.test>'),
    ] : [];
    const executions: Array<{ recipe_id: string; config: Record<string, unknown> }> = [];
    const modelDrafts: Array<{ model_slot: string; config: Record<string, unknown> }> = [];
    const stateChanges: MailMessageStateChange[] = [];
    type MessageFlags = { is_read: boolean; is_flagged: boolean; folder?: string };
    const remoteFlags = new Map<string, MessageFlags>();
    const confirmedFlags = new Map<string, MessageFlags>();
    const messageAccess = new Map<string, { mark: boolean; star: boolean }>();
    const messageIdentities = new Map<string, string>();
    let stateReadFails = false, holdState = false;
    let loseStateResponse: boolean | string = false;
    let releaseState: (() => void) | undefined;
    const flags = (id: string) => remoteFlags.get(id) ?? { is_read: false, is_flagged: false };
    const messageState = (id: string) => {
      if (!stateReadFails) confirmedFlags.set(id, { ...flags(id) });
      return { identity: messageIdentities.get(id) ?? 'a'.repeat(64), ...(confirmedFlags.get(id) ?? { is_read: false, is_flagged: false }),
        verified: !stateReadFails, can_mark: triage === 'writable' && !stateReadFails && (messageAccess.get(id)?.mark ?? true),
        can_flag: triage === 'writable' && !stateReadFails && (messageAccess.get(id)?.star ?? true),
        ...(archive ? { can_change_inbox: triage === 'writable' && !stateReadFails } : {}),
        ...(triage === 'read_only' ? { unavailable_reason: 'This mailbox is read-only. Mail editing access can be changed in Connections.' }
          : stateReadFails ? { unavailable_reason: 'Email status could not be checked. Refresh this email before changing it.' } : {}) };
    };
    const anchorSnapshot = (): MailMessageSnapshot => ({ slug: 'work', record_id: 'mail-1',
      from: 'lead@example.test', to: recipients(), cc: copies(), subject: 'Delivery date',
      received_at: 1_700_000_000_000,
      body: originalBody, body_truncated: partialBody, read: 'provider',
      reply: canSend ? { original_source_id: 'work', ...(groupReply ? { mailbox_address: replyMailbox } : {}), original_message: {
        id: '<request@example.test>', from: 'lead@example.test', subject: 'Delivery date',
        reply_to: ['desk@example.test'], references: ['<root@example.test>'],
        ...(groupReply ? { to: recipients(), cc: copies() } : {}),
        body: originalBody, body_truncated: partialBody,
      } } : null,
      ...(!canSend ? { reply_unavailable_reason: 'Sending is unavailable for this mailbox. Enable sending in Connections to reply.' } : {}),
    });
    const snapshot = (id = 'mail-1'): MailMessageSnapshot => {
      const base = anchorSnapshot();
      const sent = id === 'mail-2';
      const body = sent ? 'I have reviewed the scope and sent a proposed date.' : id === 'mail-0' ? 'Original conversation context.' : Number(id.slice(5)) >= 4 ? `Update from message ${id.slice(5)}.` : 'The revised date is Friday. Please confirm.';
      let selected: MailMessageSnapshot = id === 'mail-1' ? base : { ...base, record_id: id, body, received_at: base.received_at + (id === 'mail-0' ? -1 : Number(id.slice(5))),
        from: sent ? 'owner@example.test' : id === 'mail-0' ? 'Customer operations and project delivery <delivery-coordination@example.test>' : 'lead@example.test',
        subject: id === 'mail-0' ? 'Delivery date and review of the revised scope, dependencies, and final confirmation for Friday' : base.subject, to: sent ? ['lead@example.test'] : ['owner@example.test'],
        reply: sent || !canSend ? null : { original_source_id: 'work', original_message: {
          id: `<${id}@example.test>`, from: 'lead@example.test', subject: 'Delivery date', body,
          reply_to: ['lead@example.test'], references: ['<request@example.test>'],
        } }, ...(sent ? { reply_unavailable_reason: 'Reply is available on received email.' } : {}),
      };
      if (inbox) selected = { ...selected, subject: `Inbox message ${Number(id.slice(5))}`,
        received_at: base.received_at + Math.floor(Number(id.slice(5)) / 4) };
      return { ...selected, ...(draftDiscovery ? { reply_draft_message_id: `<${id}@example.test>` } : {}),
        ...(triage ? { state: messageState(id) } : {}), ...(forwardAvailable ? {
        forward: canSend && !partialBody ? { original_source_id: 'work', mailbox_address: replyMailbox,
          original_message: { from: selected.from, to: selected.to, cc: selected.cc, subject: selected.subject,
            received_at: selected.received_at, body: selected.body!, body_truncated: false, has_attachments: originalAttachments },
        } : null,
        ...(!canSend ? { forward_unavailable_reason: 'Sending is unavailable for this mailbox.' }
          : partialBody ? { forward_unavailable_reason: 'Forward requires the full email text. This long email is only partially loaded.' } : {}),
      } : {}) };
    };
    const record = { record_id: 'mail-1', source_id: 'provider-mail-1', received_at: 1_700_000_000_000,
      modified_at: 1_700_000_000_000, size_bytes: 80, body_inline: snapshot().body,
      hot_fields: { subject: 'Delivery date', from: 'lead@example.test', to: ['owner@example.test'], cc: [],
        direction: 'inbound', folder: 'INBOX', is_read: true, has_attachments: attachments, message_id: 'provider-mail-1', rfc_message_id: 'request@example.test' } };
    const threadRecord = (id: string) => {
      const message = snapshot(id);
      return { ...record, record_id: id, source_id: `provider-${id}`, received_at: message.received_at,
        body_inline: message.body, hot_fields: { ...record.hot_fields, from: message.from, to: message.to, subject: message.subject,
          direction: id === 'mail-2' ? 'outbound' : 'inbound', folder: id === 'mail-2' ? 'Sent' : 'INBOX',
          thread_id: 'delivery-thread', is_read: id !== 'mail-3', rfc_message_id: `${id}@example.test` } };
    };
    const records = inbox ? Array.from({ length: 65 }, (_, index) => {
      const n = index + 1, id = `mail-${n}`;
      const flags = { is_read: n % 3 === 0, is_flagged: n % 7 === 0, ...(archive ? { folder: 'INBOX' } : {}) };
      remoteFlags.set(id, flags); confirmedFlags.set(id, flags);
      return { ...record, record_id: id, source_id: `provider-${id}`,
        received_at: record.received_at + Math.floor(n / 4), hot_fields: { ...record.hot_fields, ...flags,
          subject: `Inbox message ${n}`, direction: n % 5 === 0 ? 'outbound' : 'inbound', has_attachments: n % 4 === 0,
          ...(draftDiscovery ? { rfc_message_id: `${id}@example.test` } : {}) } };
    }) : [record, ...(thread ? [...Array.from({ length: messageCount - 1 }, (_, index) => `mail-${index + 2}`), 'mail-0'].map(threadRecord) : [])];
    const listRequests: CollectionListQuery[] = [];
    let listFail = false, listHold = false, ignoredPaging = false;
    let releaseList: (() => void) | undefined;
    Object.assign(window, { __mailInbox: { requests: listRequests,
      failNext() { listFail = true; }, holdNext() { listHold = true; }, ignorePaging() { ignoredPaging = true; },
      pending() { return releaseList !== undefined; },
      release() { if (!releaseList) throw new Error('No list is waiting'); const done = releaseList; releaseList = undefined; done(); },
    } });
    const reads: Array<{ record_id: string; conversation?: unknown; rfc_message_id?: string; slug?: string }> = [];
    const heldReads = new Set<string>();
    const releases = new Map<string, () => void>();
    let failOlder = false, historyFailure = historyFails, holdConversation = false;
    let releaseConversation: (() => void) | undefined;
    const recordWithFlags = (row: typeof record) => triage ? { ...row,
      hot_fields: { ...row.hot_fields, ...(confirmedFlags.get(row.record_id) ?? { is_read: false, is_flagged: false }) } } : row;
    const conversationItem = (row: typeof record) => ({ ...row, ...recordWithFlags(row).hot_fields, snippet: row.body_inline?.slice(0, 160) ?? '', has_attachments: inbox ? row.hot_fields.has_attachments : attachments && row.record_id === 'mail-1' });
    const attachmentReads: string[] = [], previewReads: string[] = [];
    let attachmentHold = false, attachmentRelease: (() => void) | undefined, attachmentFailure = false, attachmentName = 'Invoice.txt', attachmentIncarnation = 'work-v1';
    const primaryFile = 'file:' + '1'.repeat(32), officeFile = 'file:' + '2'.repeat(32), missingFile = 'file:' + '3'.repeat(32), laterFile = 'file:' + '4'.repeat(32);
    const content = (id: string) => id === officeFile ? 'Office document.' : id === laterFile ? 'Later message attachment.' : 'Invoice INV-42\nTotal: 25 EUR';
    const digest = async (value: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const destinationId = 'file:' + '5'.repeat(32);
    const versionRequests: MailAttachmentVersionRequest[] = [];
    const conversationFileRequests: MailConversationAttachmentsRequest[] = [];
    const proposal = (earlier: boolean) => ({
      record_id: earlier ? 'mail-0' : 'mail-1', file_id: earlier ? laterFile : primaryFile,
      filename: 'proposal.pdf', mime_type: 'application/pdf', size: 26,
      selection_revision: (earlier ? 'a' : 'b').repeat(64), content_hash: (earlier ? 'c' : 'd').repeat(64),
      version_id: 'file:' + (earlier ? '6' : '7').repeat(32),
      from: earlier ? 'first@example.test' : 'lead@example.test',
      received_at: earlier ? 1_695_000_000_000 : record.received_at,
    });
    let destinationRenamed = false, loseVersionReply = false, savedVersion: string | undefined;
    const destinationRevision = () => (destinationRenamed ? 'e' : 'd').repeat(64);
    const attachmentSelection = (id: string, filename: string, selection_revision: string, size: number) =>
      ({ file_id: id, filename, selection_revision, size, mime_type: 'text/plain', media_class: 'document' });
    const destination = () => attachmentSelection(destinationId,
      destinationRenamed ? 'Agreement renamed.txt' : 'Agreement.txt', destinationRevision(), 25);
    const attachmentControls = { reads: attachmentReads, previewReads,
      holdNext() { attachmentHold = true; }, pending() { return attachmentRelease !== undefined; },
      release() { if (!attachmentRelease) throw new Error('No attachment read is waiting.'); const done = attachmentRelease; attachmentRelease = undefined; done(); },
      fail(value: boolean) { attachmentFailure = value; }, rename() { attachmentName = 'Revised.txt'; }, replaceMailbox() { attachmentIncarnation = 'work-v2'; },
      versionRequests, conversationFileRequests, renameDestination() { destinationRenamed = true; }, loseVersionReply() { loseVersionReply = true; },
    };
    Object.assign(window, { __mailAttachments: attachmentControls, __mailCompose: { executions, modelDrafts, reads, stateChanges,
      failStateRead(value: boolean) { stateReadFails = value; },
      setMessageAccess(id: string, value: { mark: boolean; star: boolean }) { messageAccess.set(id, value); },
      setMessageIdentity(id: string, value: string) { messageIdentities.set(id, value); },
      setRemoteFlags(id: string, value: { is_read: boolean; is_flagged: boolean }) { remoteFlags.set(id, value); },
      loseStateResponse(id?: string) { loseStateResponse = id ?? true; },
      holdState() { holdState = true; },
      releaseState() { if (!releaseState) throw new Error('No email change is waiting.'); const done = releaseState; releaseState = undefined; done(); },
      holdMessage(id: string) { heldReads.add(id); },
      releaseMessage(id: string) { const done = releases.get(id); if (!done) throw new Error('No email read is waiting.'); releases.delete(id); done(); },
      failOlder() { failOlder = true; },
      receiveReply(id: string) { records.push(threadRecord(id)); },
      failHistory() { historyFailure = true; },
      recoverHistory() { historyFailure = false; },
      holdConversation() { holdConversation = true; },
      releaseConversation() { if (!releaseConversation) throw new Error('No conversation read is waiting.'); const done = releaseConversation; releaseConversation = undefined; done(); },
      setSending(value: boolean) { canSend = value; },
      setGroup(value: boolean) { groupReply = value; },
      setCopyRecipient(value: string) { copyRecipient = value; },
      setReplyMailbox(value: string) { replyMailbox = value; },
      setSenderMailbox(value: string) { senderMailbox = value; },
      setSendOutcome(value: typeof sendOutcome) { sendOutcome = value; },
      reviseSaved() { if (!saved) throw new Error('No saved draft'); saved.revision++; saved.content.body = 'A newer server edit.'; },
      setForwarding(value: boolean) { forwardAvailable = value; },
      setPartialBody(value: boolean) { partialBody = value; },
      setOriginalBody(value: string) { originalBody = value; },
      setOriginalMissing(value: boolean) { originalMissing = value; },
      setOriginalAttachments(value: boolean) { originalAttachments = value; },
      holdAI() { held = true; },
      holdSend() { sendHeld = true; },
      holdMailbox() { holdMailbox = true; }, mailboxPending: () => releaseMailbox !== undefined,
      mailboxReplies: () => mailboxReplies,
      releaseMailbox() { const done = releaseMailbox; releaseMailbox = undefined; done?.(); },
      releaseSend() { if (!releaseSend) throw new Error('No send is waiting.'); const done = releaseSend; releaseSend = undefined; done(); },
      releaseAI() { if (!release) throw new Error('No AI call is waiting.'); const done = release; release = undefined; done(); },
      failAI() { fail = true; }, saved: () => structuredClone(saved),
    }, __connectionsFixture: async (method: string, raw: unknown) => {
      const args = raw as Record<string, unknown> | undefined;
      if (method === 'collection.listInstances') return { result: { instances: [{ platform: 'mail', slug: 'work',
        adapter_type: 'gmail', auth_state: 'healthy', caps: {}, last_synced_at: 1_700_000_000_000 },
        ...(inbox ? [{ platform: 'mail', slug: 'other', adapter_type: 'gmail', auth_state: 'healthy', caps: {}, last_synced_at: 1_700_000_000_000 }] : [])] } };
      if (method === 'collection.list' && args?.platform === 'mail') {
        const query = structuredClone(args) as unknown as CollectionListQuery; listRequests.push(query);
        const before = ignoredPaging ? undefined : query.before;
        const rows = records.filter(row => row.record_id !== 'mail-0').map(recordWithFlags)
          .filter(row => Object.entries(query.filters ?? {}).every(([key, value]) => row.hot_fields[key as keyof typeof row.hot_fields] === value))
          .filter(row => !before || row.received_at < before.received_at || row.received_at === before.received_at && row.record_id < before.record_id)
          .sort((a, b) => b.received_at - a.received_at || (a.record_id < b.record_id ? 1 : -1))
          .slice(0, query.limit);
        if (listHold) { listHold = false; await new Promise<void>(done => { releaseList = done; }); }
        if (listFail) { listFail = false; return { error: { code: 'unavailable', message: 'Mail list is temporarily unavailable.' } }; }
        return { result: { records: structuredClone(rows) } };
      }
      if (method === 'collection.get' && args?.platform === 'mail') {
        const row = records.find(row => row.record_id === args.record_id);
        return { result: { record: row ? structuredClone(recordWithFlags(row)) : null } };
      }
      if (method === 'collection.mail.message.attachments') {
        const id = String(args?.record_id); attachmentReads.push(id);
        if (args?.expected_incarnation && args.expected_incarnation !== attachmentIncarnation) return { error: { code: 'resource_changed', message: 'This email or mailbox changed. Reopen it from Mail.' } };
        const item = async (file_id: string, filename: string, mime_type: string) => ({ file_id, filename, mime_type,
          size: new TextEncoder().encode(content(file_id)).length, content_hash: await digest(content(file_id)),
          selection_revision: (filename === 'Revised.txt' ? 'c' : 'b').repeat(64) });
        const value: MailMessageAttachmentsSnapshot = { slug: 'work', record_id: id, incarnation: attachmentIncarnation, warnings: [], truncated: false,
          ...(attachmentVersions ? { can_save_as_version: true } : {}),
          items: !attachments ? [] : id === 'mail-1' ? [await item(primaryFile, attachmentName, 'text/plain'),
            await item(officeFile, 'Terms.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
            { file_id: missingFile, filename: 'Missing.pdf', mime_type: 'application/pdf', size: null, unavailable_reason: 'This linked attachment is no longer retained.' }]
            : [await item(laterFile, 'Later.txt', 'text/plain')] };
        if (attachmentHold) { attachmentHold = false; await new Promise<void>(done => { attachmentRelease = done; }); }
        if (attachmentFailure) return { error: { code: 'unavailable', message: 'Saved attachments are temporarily unavailable.' } };
        return { result: value };
      }
      if (conversationFiles && method === 'collection.mail.conversation.attachments') {
        const input = raw as MailConversationAttachmentsRequest;
        conversationFileRequests.push(structuredClone(input));
        const scope = { thread_id: 'delivery-thread', incarnation: 'work-v1' };
        if (input.action === 'list') return { result: { action: 'list', scope, incomplete: false, items: [proposal(!!input.before)],
          ...(!input.before ? { next_before: { received_at: record.received_at, record_id: 'mail-1' } } : {}) } };
        return { result: { action: 'retain', files: input.selections.map(source => {
          const item = proposal(source.record_id === 'mail-0');
          return { ...attachmentSelection(item.version_id, item.filename, item.selection_revision, item.size), mime_type: item.mime_type };
        }) } };
      }
      if (conversationFiles && method === 'data.file.attachments.get' && args?.record_id === proposal(true).version_id) {
        const item = proposal(true);
        return { result: { ...attachmentSelection(item.version_id, item.filename, item.selection_revision, item.size), mime_type: item.mime_type } };
      }
      if (attachmentVersions && method === 'data.file.attachments.list' && args?.version_destinations === true) {
        const choice = destination(), query = typeof args.query === 'string' ? args.query.toLowerCase() : '';
        return { result: { files: choice.filename.toLowerCase().includes(query) ? [choice] : [] } };
      }
      if (attachmentVersions && method === 'collection.mail.message.attachment.version') {
        const input = raw as MailAttachmentVersionRequest;
        versionRequests.push(structuredClone(input));
        const error = { error: { code: 'resource_changed', message: 'One of the selected files changed.' } };
        if (input.source.file_id !== primaryFile || input.source.record_id !== 'mail-1'
          || input.source.content_hash !== await digest(content(primaryFile))
          || input.source.expected_incarnation !== attachmentIncarnation
          || input.destination.record_id !== destinationId) return error;
        if (input.action === 'review') {
          if (input.destination.selection_revision !== destinationRevision()) return error;
          return { result: { action: 'review', destination: destination(), revision: destinationRevision(),
            attachment: attachmentSelection(primaryFile, attachmentName, input.source.selection_revision, content(primaryFile).length) } };
        }
        const request = JSON.stringify(input);
        if (savedVersion !== request) {
          if (input.destination.revision !== destinationRevision()) return error;
          savedVersion = request;
          if (loseVersionReply) return { error: { code: 'unavailable', message: 'The save reply was interrupted.' } };
        }
        return { result: { action: 'save', record_id: destinationId, version_key: 'f'.repeat(64) } };
      }
      if (method === 'data.file.attachments.preview' || method === 'data.file.read') {
        const id = String(args?.record_id); previewReads.push(id);
        const data = content(id), filename = id === officeFile ? 'Terms.docx' : id === laterFile ? 'Later.txt' : attachmentName;
        const mime_type = id === officeFile ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'text/plain';
        if (method === 'data.file.read') return { result: { record_id: id, filename, mime_type, bytes_b64: btoa(data), size_bytes: data.length, blob_hash: await digest(data) } };
        return { result: { record_id: id, filename, mime_type, transient: false, can_download: true, size_bytes: data.length,
          ...(id === officeFile ? { unavailable_reason: 'This file format has no preview yet. You can download it.' }
            : { content: { kind: 'text', bytes_b64: btoa(data) } }) } };
      }
      if (method === 'collection.mail.message.updateState') {
        const input = structuredClone(args) as unknown as MailMessageStateChange;
        stateChanges.push(input);
        if (input.expected_identity !== (messageIdentities.get(input.record_id) ?? 'a'.repeat(64))) return { error: { code: 'resource_changed', message: 'This mailbox changed.' } };
        const allowed = input.change.kind === 'inbox' ? archive
          : input.change.kind === 'read' ? messageAccess.get(input.record_id)?.mark ?? true : messageAccess.get(input.record_id)?.star ?? true;
        if (triage !== 'writable' || !allowed) return { error: { code: 'forbidden', message: 'This mailbox is read-only.' } };
        if (holdState) { holdState = false; await new Promise<void>(done => { releaseState = done; }); }
        const update = input.change.kind === 'inbox' ? { folder: input.change.value ? 'INBOX' : '' }
          : { [input.change.kind === 'read' ? 'is_read' : 'is_flagged']: input.change.value };
        remoteFlags.set(input.record_id, { ...flags(input.record_id), ...update });
        if (loseStateResponse === true || loseStateResponse === input.record_id) {
          loseStateResponse = false;
          return { error: { code: 'upstream_error', message: 'The response was lost. The change may have been applied.' } };
        }
        confirmedFlags.set(input.record_id, { ...flags(input.record_id) });
        const row = records.find(row => row.record_id === input.record_id)!;
        return { result: { slug: input.slug, record_id: input.record_id, state: messageState(input.record_id), record: recordWithFlags(row) } };
      }
      if (method === 'collection.mail.conversation.get') {
        if (historyFailure) return { error: { code: 'unavailable', message: 'Conversation history is temporarily unavailable.' } };
        if (holdConversation) { holdConversation = false; await new Promise<void>(done => { releaseConversation = done; }); }
        const anchor = records.find(row => row.record_id === args?.record_id)!;
        if (args?.before && failOlder) { failOlder = false; return { error: { code: 'unavailable', message: 'Earlier mail is temporarily unavailable. Try again.' } }; }
        return { result: { slug: 'work', anchor: conversationItem(anchor), thread_id: thread ? 'delivery-thread' : null,
          incarnation: 'work-v1', mailbox_address: 'owner@example.test',
          messages: records.filter(row => inbox ? row.record_id === args?.record_id : args?.before ? row.record_id === 'mail-0' : row.record_id !== 'mail-0').map(conversationItem),
          ...(thread && !args?.before ? { next_before: { received_at: record.received_at, record_id: 'mail-1' } } : {}),
        } };
      }
      if (method === 'collection.mail.message.get') {
        const rfcId = args?.rfc_message_id;
        let id = args?.record_id as string;
        if (typeof rfcId === 'string') {
          const matches = records.filter(row => row.hot_fields.rfc_message_id === rfcId.replace(/^<|>$/g, ''));
          if (originalMissing || args?.slug !== 'work' || matches.length !== 1) {
            return { error: { code: 'not_found', message: 'The original email is unavailable in this mailbox.' } };
          }
          id = matches[0]!.record_id;
        }
        reads.push({ ...structuredClone(args), record_id: id });
        if (heldReads.delete(id)) await new Promise<void>(done => { releases.set(id, done); });
        const selected = snapshot(id);
        if (rfcId && selected.reply) selected.reply = { ...selected.reply, mailbox_address: replyMailbox };
        return { result: selected };
      }
      if (method === 'collection.mail.list') {
        if (holdMailbox) { holdMailbox = false; await new Promise<void>(done => { releaseMailbox = done; }); }
        mailboxReplies++;
        return { result: { instances: [
        { slug: 'work', adapter_type: 'gmail', account_email: senderMailbox, send_capable: canSend,
          draft_capable: true, receive_capable: true, sent_lookup_capable: true, auth_state: 'healthy', caps: {} },
        { slug: 'other', adapter_type: 'smtp', account_email: 'other@example.test', send_capable: true,
          draft_capable: false, receive_capable: false, sent_lookup_capable: false, auth_state: 'healthy', caps: {} },
      ] } }; }
      if (method === 'mail_fact.email.get') return { result: { fact_count: 0, security_notice: false } };
      if (method === 'data.timeline') return { result: { entries: [] } };
      if (method === 'mail.drafts.list') return { result: { drafts: [...seeded, ...(saved ? [saved] : [])]
        .filter(draft => (!args?.sender_mail_instance || draft.content.sender_mail_instance === args.sender_mail_instance)
          && (!args?.in_reply_to || draft.content.in_reply_to === args.in_reply_to)
          && (!args?.query || [draft.content.subject, ...draft.content.to].some(text => text.toLowerCase().includes(String(args.query).toLowerCase()))))
        .map(({ content, ...draft }) => ({ ...draft, subject: content.subject, sender_mail_instance: content.sender_mail_instance })),
      next_cursor: null } };
      if (method === 'mail.drafts.create' || method === 'mail.drafts.update') {
        saved = { draft_id: 'mad_00000000-0000-4000-8000-000000000001', incarnation: 'draft-incarnation',
          revision: (saved?.revision ?? 0) + 1, content: structuredClone(args?.content) as MailDraft['content'],
          sent: null, origin_contract_id: null, created_at: 1_700_000_000_000, updated_at: 1_700_000_000_001 };
        return { result: structuredClone(saved) };
      }
      if (method === 'mail.drafts.get') return { result: structuredClone(seeded.find(draft => draft.draft_id === args?.draft_id) ?? saved) };
      if (method === 'server.getLLMConfig' && draftModels) return { result: {
        config: {
          slot_1: { provider: 'openai', model: 'everyday', speed: 'fast', has_key: true },
          slot_2: { provider: 'openai-compatible', model: 'deliberate', speed: 'thinking', has_key: true },
        },
        ...(draftModels === 'available' ? { supports: { mail_compose_model_slots: true } } : {}),
      } };
      if (method === 'mail.compose.draft' && draftModels === 'available') {
        const request = structuredClone(args) as typeof modelDrafts[number];
        modelDrafts.push(request);
        if (fail) { fail = false; return { result: { success: false } }; }
        return { result: { success: true, output: { render: [{ type: 'text', data: 'Draft from ' + request.model_slot }] } } };
      }
      if (method === 'data.mirror.search' && args?.kind === 'files') return { result: { results: [
        { entity_id: 'file:file:' + '1'.repeat(32), label: 'Scope notes.txt' },
      ] } };
      if (method === 'execute') {
        const request = structuredClone(args) as { recipe_id: string; config: Record<string, unknown>; mail_draft?: MailDraftSource };
        executions.push(request);
        if (request.recipe_id === 'send-composed-mail') {
          if (sendHeld) { sendHeld = false; await new Promise<void>(done => { releaseSend = done; }); }
          if (sendOutcome === 'lost') return { error: { code: 'unavailable', message: 'The send response was lost.' } };
          if (sendOutcome === 'sent') {
            // As the server does: the draft named by the composer is marked once its email has gone out.
            if (saved && request.mail_draft?.draft_id === saved.draft_id) saved.sent = { at: '2023-11-14T22:13:20.002Z', revision: request.mail_draft.revision };
            return { result: { success: true } };
          }
          if (sendOutcome === 'incomplete') return { result: { success: false } };
          return { result: { success: false, awaiting_approval: true } };
        }
        if (held) { held = false; await new Promise<void>(done => { release = done; }); }
        if (fail) { fail = false; return { error: { code: 'unavailable', message: 'The AI model is unavailable.' } }; }
        const body = request.recipe_id === 'draft-composed-mail' ? 'I will review the revised scope before confirming a delivery date.' : 'Polished draft body.';
        return { result: { success: true, output: { render: [{ type: 'text', data: body }] } } };
      }
      return undefined;
    } });
  }, { sending, thread, historyFails, messageCount, group, forwarding, triage: opts.triage, attachments,
    attachmentVersions: opts.attachmentVersions, conversationFiles: opts.conversationFiles, inbox: opts.inbox, archive: opts.archive,
    draftDiscovery: opts.draftDiscovery, draftModels: opts.draftModels });
  await page.goto(`${HARNESS_URL}?connection=source-answer&recipes=installed${opts.durableProfile ? '&server_profiles=multiple' : ''}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#data/mail'));
  if (opts.inbox) {
    await page.locator('[data-collection-slug="work"]').click();
    await expect(page.locator('[data-mail-inbox-status]')).toContainText('30 saved messages'); return;
  }
  await page.locator('[data-collection-record="mail-1"]').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Can you confirm the delivery date?');
};

const openThreadMessages = async (page: Page) => {
  const picker = page.getByRole('button', { name: /^Messages \(\d+\)$/u });
  if (await picker.count() && await picker.getAttribute('aria-expanded') !== 'true') await picker.click();
  return page.getByRole('navigation', { name: 'Messages in this conversation', exact: true });
};

test.describe('available times in replies', () => {
  test.use({ timezoneId: 'America/Los_Angeles', locale: 'en-US' });

  const installAvailability = (page: Page, options: { holdFirst?: boolean; free?: boolean } = {}) => page.evaluate(({ holdFirst, free }) => {
    const original = window.__connectionsFixture!;
    const reads: CalendarOverlapRequest[] = [];
    let release: (() => void) | undefined;
    Object.assign(window, { __replyAvailability: { reads, release: () => release?.() } });
    window.__connectionsFixture = async (method, raw) => {
      if (method !== 'collection.calendar.event.availability') return original(method, raw);
      const request = raw as CalendarOverlapRequest;
      reads.push(request);
      if (holdFirst && reads.length === 1) await new Promise<void>(resolve => { release = resolve; });
      const minute = 60_000;
      // The first hour is busy and the half hour after the first opening is booked.
      const result: CalendarAvailabilityResult = {
        ...request,
        checked_at: Date.now(),
        busy: free ? [] : [
          { start_at: request.start_at, end_at: request.start_at + 60 * minute },
          { start_at: request.start_at + 90 * minute, end_at: request.start_at + 120 * minute },
        ],
        sources: [
          { slug: 'local', name: 'Recued Calendar', status: 'local', last_synced_at: null },
          { slug: 'work', name: 'Work calendar', status: 'stale', last_synced_at: null },
          { slug: 'other', name: 'Other calendar', status: 'unavailable', last_synced_at: null },
        ],
        truncated: false,
        ...(request.include_bookings ? { bookings: { status: 'checked', truncated: false } } : {}),
      };
      return { result };
    };
  }, options);
  const picker = (page: Page) => page.getByRole('dialog', { name: 'Insert available times', exact: true });
  const chooseDate = async (page: Page, date: string) => {
    await picker(page).getByLabel('From date').fill(date);
    await picker(page).getByLabel('Through date').fill(date);
  };

  test('inserts available times at the caret and saves the original reply target', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 620 });
    await boot(page, { thread: true });
    await installAvailability(page);
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const body = field(page, 'body');
    const before = 'Hi Sam,\n', after = '\nThank you,\nTaylor';
    await body.fill(before + after);
    await body.evaluate((area, caret) => (area as HTMLTextAreaElement).setSelectionRange(caret, caret), before.length);
    await dialog(page).getByRole('button', { name: 'Insert available times…', exact: true }).press('Enter');
    const modal = picker(page);
    await expect(modal.getByLabel('Duration (minutes)')).toBeFocused();
    await chooseDate(page, '2032-06-08');
    await modal.getByRole('button', { name: 'Find times', exact: true }).click();
    const warnings = modal.getByRole('list', { name: 'Calendar source warnings' });
    await expect(warnings).toContainText('Work calendar: sync is incomplete or out of date');
    await expect(warnings).toContainText('Other calendar: could not be checked');
    const slots = modal.getByRole('group', { name: 'Suggested times' }).getByRole('checkbox');
    await expect(slots).toHaveCount(3);
    await expect(slots.nth(0)).toHaveAccessibleName(/10:00.*10:30/);
    await expect(slots.nth(1)).toHaveAccessibleName(/11:00.*11:30/);
    await slots.nth(0).check();
    await slots.nth(1).check();
    const insert = modal.getByRole('button', { name: 'Insert 2 times', exact: true });
    await expect(insert).toBeInViewport();
    await expect(modal.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await insert.click();
    await expect(modal).toHaveCount(0);
    await expect(body).toBeFocused();
    const draft = await body.inputValue();
    expect(draft.startsWith(before + 'Times in America/Los_Angeles\n')).toBe(true);
    expect(draft.endsWith(after)).toBe(true);
    const choices = draft.split('\n').filter(line => line.startsWith('- '));
    expect(choices).toHaveLength(2);
    expect(choices[0]).toMatch(/10:00.*10:30/);
    expect(choices[1]).toMatch(/11:00.*11:30/);
    expect(await body.evaluate(area => (area as HTMLTextAreaElement).selectionEnd)).toBe(draft.length - after.length);
    const calendar = await page.evaluate(() => (window as Window & { __replyAvailability?: { reads: CalendarOverlapRequest[] } }).__replyAvailability?.reads);
    expect(calendar).toEqual([{ start_at: Date.parse('2032-06-08T09:00:00-07:00'), end_at: Date.parse('2032-06-08T17:00:00-07:00'),
      is_all_day: false, timezone: 'America/Los_Angeles', include_bookings: true }]);
    await dialog(page).getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(dialog(page).locator('[data-mail-draft-status]')).toHaveText('Draft saved.');
    const saved = await page.evaluate(() => window.__mailCompose.saved()?.content);
    expect(saved).toMatchObject({ sender_mail_instance: 'work', in_reply_to: '<request@example.test>',
      references: ['<root@example.test>', '<request@example.test>'], body: draft });
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('ignores late available times after changing dates and leaves the reply open on Escape', async ({ page }) => {
    await boot(page);
    await installAvailability(page, { holdFirst: true });
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    const body = field(page, 'body');
    await body.fill('Checking my calendar.');
    const opener = dialog(page).getByRole('button', { name: 'Insert available times…', exact: true });
    await opener.press('Enter');
    const modal = picker(page);
    const find = modal.getByRole('button', { name: 'Find times', exact: true });
    const group = modal.getByRole('group', { name: 'Suggested times' });
    await chooseDate(page, '2032-06-08');
    await find.click();
    await expect(modal.getByRole('status')).toHaveText('Checking saved calendars…');
    await chooseDate(page, '2032-06-09');
    await find.click();
    await expect(group.getByRole('checkbox').first()).toHaveAccessibleName(/Jun 9/);
    await page.evaluate(async () => {
      (window as Window & { __replyAvailability?: { release(): void } }).__replyAvailability?.release();
      await new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    });
    await expect(group.getByRole('checkbox').first()).toHaveAccessibleName(/Jun 9/);
    await modal.getByRole('checkbox', { name: /Jun 9/ }).first().press('Escape');
    await expect(modal).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(body).toHaveValue('Checking my calendar.');
  });

  test('includes both offsets when an available time spans a clock change', async ({ page }) => {
    await boot(page);
    await installAvailability(page, { free: true });
    await page.getByRole('button', { name: 'Reply', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Insert available times…', exact: true }).click();
    const modal = picker(page);
    await chooseDate(page, '2032-11-07');
    await modal.getByLabel('Duration (minutes)').fill('60');
    await modal.getByText('Working hours', { exact: true }).click();
    await modal.getByLabel('Working day starts').fill('01:30');
    await modal.getByLabel('Working day ends').fill('03:00');
    await modal.getByLabel('Weekdays only').uncheck();
    await modal.getByRole('button', { name: 'Find times', exact: true }).click();
    const slot = modal.getByRole('group', { name: 'Suggested times' }).getByRole('checkbox').first();
    const offsets = /1:30.*GMT.?7.*1:30.*GMT.?8/;
    await expect(slot).toHaveAccessibleName(offsets);
    await slot.check();
    await modal.getByRole('button', { name: 'Insert 1 time', exact: true }).click();
    await expect(field(page, 'body')).toHaveValue(/Times in America\/Los_Angeles\n- .*1:30.*GMT.?7.*1:30.*GMT.?8/);
  });
});

for (const mode of ['Reply', 'Forward'] as const) {
  test(`${mode} attaches the earlier proposal from the conversation and keeps its version in a saved draft`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 720 });
    await boot(page, { thread: true, conversationFiles: true, group: true });
    if (mode === 'Forward') await openMailActions(page);
    await page.getByRole('button', { name: mode, exact: true }).click();
    const composer = page.getByRole('dialog', { name: mode, exact: true });
    if (mode === 'Forward') {
      await composer.locator('[data-form-array-add="to"]').click();
      await composer.locator('[data-form-array-item="to"]').fill('reviewer@example.test');
    }
    await field(page, 'body').fill('The earlier proposal is attached.');
    const attachButton = composer.getByRole('button', { name: 'Attach a file', exact: true });
    const chooser = page.getByRole('dialog', { name: 'Attach files', exact: true });
    await attachButton.click();
    await chooser.getByRole('combobox', { name: 'File source' }).selectOption({ label: 'This conversation' });
    const first = chooser.getByRole('checkbox', { name: /proposal\.pdf.*first@example\.test/ });
    const later = chooser.getByRole('checkbox', { name: /proposal\.pdf.*lead@example\.test/ });
    await expect(later).toBeVisible();
    await chooser.getByRole('button', { name: 'Load earlier attachments' }).click();
    await expect(first).toBeVisible();
    await expect(chooser.locator('label').filter({ hasText: 'first@example.test' })).toContainText('2023');
    await first.check();
    await expect(later).not.toBeChecked();
    await chooser.getByRole('button', { name: 'Attach', exact: true }).click();
    await expect(chooser).toHaveCount(0);
    await expect(composer).toContainText('proposal.pdf');
    await expect(attachButton).toBeFocused();
    const requests = await page.evaluate(() => window.__mailAttachments.conversationFileRequests);
    expect(requests.at(-1)).toEqual({ action: 'retain', anchor: { slug: 'work', record_id: 'mail-1',
      conversation: { incarnation: 'work-v1', thread_id: 'delivery-thread' } }, selections: [
      { record_id: 'mail-0', file_id: 'file:' + '4'.repeat(32), content_hash: 'c'.repeat(64), selection_revision: 'a'.repeat(64) },
    ] });
    const exact = 'file:' + '6'.repeat(32);
    await composer.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
    const saved = await page.evaluate(() => window.__mailCompose.saved()?.content);
    expect(saved?.attachments).toEqual([exact]);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
    await page.evaluate(() => window.__app.setHash('#mail'));
    await page.getByRole('button', { name: saved!.subject, exact: true }).click();
    await expect(dialog(page)).toContainText('proposal.pdf');
    await dialog(page).getByRole('button', { name: 'Send', exact: true }).click();
    if (mode === 'Reply') {
      await expect(dialog(page).getByRole('region', { name: 'New replies in this conversation' })).toContainText('The revised date is Friday.');
      expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
      await dialog(page).getByRole('button', { name: 'Send this draft', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => window.__mailCompose.executions.at(-1))).toMatchObject({
      recipe_id: 'send-composed-mail', config: { attachments: [exact] },
    });
  });
}

test('reviews new replies again before queuing an edited reply to the original email', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await boot(page, { thread: true });
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  const composer = dialog(page);
  const review = composer.getByRole('region', { name: 'New replies in this conversation' });
  const confirm = composer.getByRole('button', { name: 'Send this draft', exact: true });
  await field(page, 'body').fill('I can deliver on Thursday.');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(review).toBeFocused();
  await expect(review.getByRole('listitem')).toHaveCount(1);
  await expect(review).toContainText('lead@example.test');
  await expect(review).toContainText('The revised date is Friday.');
  await expect(review.locator('time')).toHaveAttribute('datetime', '2023-11-14T22:13:20.003Z');
  await expect(field(page, 'body')).toHaveValue('I can deliver on Thursday.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);

  await page.evaluate(() => {
    window.__mailCompose.receiveReply('mail-4');
    window.__mailCompose.failHistory();
  });
  await confirm.click();
  await expect(composer.getByRole('alert')).toContainText('Conversation history is temporarily unavailable.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.evaluate(() => window.__mailCompose.recoverHistory());
  await confirm.click();
  await expect(review).toBeFocused();
  await expect(review.getByRole('listitem')).toHaveCount(2);
  await expect(review).toContainText('Update from message 4.');
  await expect(field(page, 'body')).toHaveValue('I can deliver on Thursday.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);

  await field(page, 'body').fill('Friday works. Thanks for the update.');
  await confirm.click();
  await expect(composer).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('waiting for approval');
  const sent = await page.evaluate(() => window.__mailCompose.executions);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ recipe_id: 'send-composed-mail', config: {
    sender_mail_instance: 'work', in_reply_to: '<request@example.test>', body: 'Friday works. Thanks for the update.',
  } });
});

test('mailbox Drafts and the exact email open the same saved replies', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { inbox: true, draftDiscovery: true });
  const navigation = page.getByRole('navigation', { name: 'Mailbox navigation', exact: true });
  await navigation.getByRole('link', { name: 'Drafts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Drafts', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search saved drafts', exact: true }).fill('Updated');
  await expect(page.getByRole('button', { name: 'First reply draft', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(page.getByRole('button', { name: 'First reply draft', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Other mailbox draft', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Updated reply draft', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Draft text for Updated reply draft.');
  await expect(brief(page)).toBeHidden();
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('link', { name: 'Back to mailbox', exact: true }).click();

  await page.locator('[data-collection-record="mail-64"]').click();
  const email = page.getByRole('article', { name: 'Email message', exact: true });
  await expect(email.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await expect(email.getByRole('link', { name: 'Follow this work', exact: true })).toHaveCount(0);
  await openMailActions(page);
  await expect(email.getByRole('link', { name: 'Follow this work', exact: true })).toBeVisible();
  await expect(email.getByRole('button', { name: 'Start another reply', exact: true })).toBeVisible();
  await email.getByRole('button', { name: 'Open draft', exact: true }).click();
  const choices = email.getByRole('group', { name: 'Saved replies to this email', exact: true });
  await expect(choices.getByRole('button')).toHaveCount(2);
  await choices.getByRole('button', { name: /Updated reply draft/ }).click();
  await expect(field(page, 'body')).toHaveValue('Draft text for Updated reply draft.');
  await openMailAi(dialog(page));
  await expect(dialog(page).getByRole('button', { name: 'Revise with AI', exact: true })).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(email.getByRole('button', { name: 'Open draft', exact: true })).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#data/mail/record/work/mail-63'));
  await expect(email.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
  await expect(email.getByRole('button', { name: 'Open draft', exact: true })).toHaveCount(0);
  await email.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Saved from this message.');
  await dialog(page).getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog(page).locator('[data-mail-draft-status]')).toHaveText('Draft saved.');
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await email.getByRole('button', { name: 'Open draft', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Saved from this message.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);

  // Once that reply has gone out, the email offers a new one, not the draft to send a second time.
  await page.evaluate(() => window.__mailCompose.setSendOutcome('sent'));
  await dialog(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(email.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
  await expect(email.getByRole('button', { name: 'Open draft', exact: true })).toHaveCount(0);
});

test.describe('Bulk inbox triage', () => {
  const selection = (page: Page) => page.getByRole('region', { name: 'Email selection', exact: true });
  const results = (page: Page) => page.getByRole('region', { name: 'Email batch results', exact: true });
  const select = (page: Page) => page.getByRole('button', { name: 'Select', exact: true });
  const choose = async (page: Page, ids: string[]) => {
    await select(page).click();
    for (const id of ids) await page.locator(`[data-mail-bulk-id="${id}"]`).check();
    await expect(selection(page).getByRole('button', { name: 'Mark read', exact: true })).toBeEnabled();
  };

  test('Select shown marks only the displayed unread page and keeps results after those rows leave the filter', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 }); await boot(page, { inbox: true, triage: 'writable' });
    await expect(page.locator('[data-mail-bulk-id]')).toHaveCount(0);
    await mailFilters(page).click();
    const statusFilter = page.getByLabel('Message status', { exact: true });
    await statusFilter.selectOption('unread');
    await expect(page.locator('[data-mail-inbox-status]')).toContainText('30 saved messages');
    await statusFilter.press('Escape');
    await expect(mailFilters(page)).toBeFocused();
    await expect(mailFilters(page)).toHaveAttribute('aria-expanded', 'false');
    await select(page).press('Enter');
    await expect(select(page)).toHaveAttribute('aria-pressed', 'true');
    await selection(page).getByRole('button', { name: 'Select shown', exact: true }).click();
    await expect(selection(page).getByRole('button', { name: 'Mark read', exact: true })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('bulk-triage-phone.png'), animations: 'disabled' });
    const chosen = await page.locator('[data-mail-bulk-id]:checked').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-mail-bulk-id')));
    expect(chosen).toHaveLength(30);
    await selection(page).getByRole('button', { name: 'Mark read', exact: true }).click();
    await expect(results(page).getByRole('status')).toHaveText('30 confirmed · 0 failed · 0 unconfirmed');
    await expect(page.locator('[data-collection-record]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(input => input.record_id))).toEqual(chosen);
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.every(input => input.change.kind === 'read' && input.change.value === true))).toBe(true);
    await results(page).getByRole('button', { name: 'Back to inbox', exact: true }).click();
    await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
    await page.getByRole('button', { name: 'Refresh messages', exact: true }).click();
    await expect(page.locator('[data-mail-inbox-status]')).toContainText('14 saved messages');
    await expect(page.locator('[data-mail-bulk-id]:checked')).toHaveCount(0);
  });

  test('sets read, unread, star and unstar for checked rows without opening the reader', async ({ page }, testInfo) => {
    await boot(page, { inbox: true, triage: 'writable' });
    const ids = ['mail-65', 'mail-64'];
    for (const action of ['Mark read', 'Mark unread', 'Star', 'Remove stars']) {
      await choose(page, ids);
      if (action === 'Mark read') await page.screenshot({ path: testInfo.outputPath('bulk-triage-desktop.png'), animations: 'disabled' });
      await selection(page).getByRole('button', { name: action, exact: true }).click();
      await expect(results(page).getByRole('status')).toHaveText('2 confirmed · 0 failed · 0 unconfirmed');
      await results(page).getByRole('button', { name: 'Back to inbox', exact: true }).click();
    }
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(input => ({ id: input.record_id, ...input.change })))).toEqual([
      ...ids.map(id => ({ id, kind: 'read', value: true })), ...ids.map(id => ({ id, kind: 'read', value: false })),
      ...ids.map(id => ({ id, kind: 'star', value: true })), ...ids.map(id => ({ id, kind: 'star', value: false })),
    ]);
    await expect(page.getByRole('article', { name: 'Email message', exact: true })).toHaveCount(0);
  });

  test('checks a lost response without replaying its write', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' }); await choose(page, ['mail-65', 'mail-64']);
    await page.evaluate(() => window.__mailCompose.loseStateResponse());
    await selection(page).getByRole('button', { name: 'Star', exact: true }).click();
    await expect(results(page).getByRole('status')).toHaveText('1 confirmed · 0 failed · 1 unconfirmed');
    await expect(results(page).getByRole('button', { name: 'Retry failed' })).toHaveCount(0);
    await results(page).getByRole('button', { name: 'Check unconfirmed' }).click();
    await expect(results(page).getByRole('status')).toHaveText('2 confirmed · 0 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(input => input.record_id))).toEqual(['mail-65', 'mail-64']);
    await expect(results(page)).toBeFocused();
    await results(page).getByRole('button', { name: 'Back to inbox', exact: true }).click();
    await expect(page.locator('[data-collection-record="mail-65"]')).toBeVisible();
    await expect(page.locator('[data-collection-record="mail-65"]')).toContainText('Starred');
  });

  test('puts both exceptions and their actions in reach, then returns to the same unread inbox', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 620 });
    await boot(page, { inbox: true, triage: 'writable' });
    await mailFilters(page).click();
    const statusFilter = page.getByLabel('Message status', { exact: true });
    await statusFilter.selectOption('unread');
    await select(page).click();
    await selection(page).getByRole('button', { name: 'Select shown', exact: true }).click();
    const mark = selection(page).getByRole('button', { name: 'Mark read', exact: true });
    await expect(mark).toBeEnabled();
    const selected = await page.locator('[data-mail-bulk-id]:checked').evaluateAll(nodes => nodes.map(
      node => node.getAttribute('data-mail-bulk-id')!,
    ));
    expect(selected).toHaveLength(30);
    const failed = selected.at(-2)!;
    const unconfirmed = selected.at(-1)!;
    const inboxAddress = new URL(page.url()).hash;
    await page.evaluate(({ failed, unconfirmed }) => {
      window.__mailCompose.setMessageAccess(failed, { mark: false, star: true });
      window.__mailCompose.loseStateResponse(unconfirmed);
    }, { failed, unconfirmed });
    await mark.click();

    const batch = results(page);
    await expect(batch.getByRole('status')).toHaveText('28 confirmed · 1 failed · 1 unconfirmed');
    await expect(batch).toBeFocused();
    await expect(statusFilter).toBeHidden();
    await expect(page.getByRole('button', { name: 'Load more messages', exact: true })).toBeHidden();
    const failedGroup = batch.getByRole('region', { name: 'Failed emails', exact: true });
    const unconfirmedGroup = batch.getByRole('region', { name: 'Unconfirmed emails', exact: true });
    const retry = failedGroup.getByRole('button', { name: 'Retry failed', exact: true });
    const check = unconfirmedGroup.getByRole('button', { name: 'Check unconfirmed', exact: true });
    await expect(failedGroup.getByRole('listitem')).toContainText(`Inbox message ${failed.slice(5)}`);
    await expect(unconfirmedGroup.getByRole('listitem')).toContainText(`Inbox message ${unconfirmed.slice(5)}`);
    await expect(unconfirmedGroup.getByRole('listitem')).toContainText('The response was lost.');
    await expect(failedGroup.getByRole('listitem')).toBeInViewport({ ratio: 0.98 });
    await expect(unconfirmedGroup.getByRole('listitem')).toBeInViewport({ ratio: 0.98 });
    await expect(retry).toBeInViewport({ ratio: 0.98 });
    await expect(check).toBeInViewport({ ratio: 0.98 });

    const confirmed = batch.getByRole('button', { name: /^Confirmed emails/ });
    await expect(confirmed).toHaveAttribute('aria-expanded', 'false');
    await expect(batch.getByRole('listitem')).toHaveCount(2);
    await confirmed.press('Enter');
    await expect(confirmed).toHaveAttribute('aria-expanded', 'true');
    await expect(confirmed).toBeFocused();
    await expect(batch.getByRole('listitem')).toHaveCount(30);

    const writes = () => page.evaluate(() => window.__mailCompose.stateChanges.map(input => input.record_id));
    expect(await writes()).toEqual(selected.filter(id => id !== failed));
    await check.click();
    await expect(batch.getByRole('status')).toHaveText('29 confirmed · 1 failed · 0 unconfirmed');
    await expect(unconfirmedGroup).toHaveCount(0);
    await expect(confirmed).toHaveAttribute('aria-expanded', 'true');
    expect(await writes()).toEqual(selected.filter(id => id !== failed));
    await page.evaluate(id => window.__mailCompose.setMessageAccess(id, { mark: true, star: true }), failed);
    await retry.click();
    await expect(batch.getByRole('status')).toHaveText('30 confirmed · 0 failed · 0 unconfirmed');
    expect(await writes()).toEqual([...selected.filter(id => id !== failed), failed]);

    const inboxReads = await page.evaluate(() => window.__mailInbox.requests.length);
    await batch.getByRole('button', { name: 'Back to inbox', exact: true }).press('Enter');
    await expect(batch).toHaveCount(0);
    await expect(page.locator('[data-mail-inbox-status]')).toBeFocused();
    await expect(statusFilter).toHaveValue('unread');
    await expect(page.locator('[data-collection-record]')).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe(inboxAddress);
    expect(await page.evaluate(() => window.__mailInbox.requests.length)).toBe(inboxReads);
  });

  test('rechecks withdrawn permission and retries only the failed email', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' }); await choose(page, ['mail-65', 'mail-64']);
    await page.evaluate(() => window.__mailCompose.setMessageAccess('mail-65', { mark: false, star: true }));
    await selection(page).getByRole('button', { name: 'Mark read', exact: true }).click();
    await expect(results(page).getByRole('status')).toHaveText('1 confirmed · 1 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(input => input.record_id))).toEqual(['mail-64']);
    await page.evaluate(() => window.__mailCompose.setMessageAccess('mail-65', { mark: true, star: true }));
    await results(page).getByRole('button', { name: 'Retry failed' }).click();
    await expect(results(page).getByRole('status')).toHaveText('2 confirmed · 0 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(input => input.record_id))).toEqual(['mail-64', 'mail-65']);
  });

  test('blocks browsing during a write and stops before the next email', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' }); await choose(page, ['mail-65', 'mail-64']);
    await page.evaluate(() => window.__mailCompose.holdState());
    await selection(page).getByRole('button', { name: 'Mark read', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(1);
    await expect(page.getByLabel('Message status', { exact: true })).toBeDisabled();
    await expect(page.locator('[data-collection-slug="other"]')).toBeDisabled();
    await expect(page.locator('[data-collection-record="mail-64"]')).toBeDisabled();
    await results(page).getByRole('button', { name: 'Stop after current email' }).click();
    await page.evaluate(() => window.__mailCompose.releaseState());
    await expect(results(page).getByRole('status')).toHaveText('1 confirmed · 1 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(1);
    await results(page).getByRole('button', { name: 'Retry failed' }).click();
    await expect(results(page).getByRole('status')).toHaveText('2 confirmed · 0 failed · 0 unconfirmed');
  });

  test('rejects a changed mailbox identity until the owner starts a new selection', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' }); await choose(page, ['mail-65']);
    await page.evaluate(() => window.__mailCompose.setMessageIdentity('mail-65', 'b'.repeat(64)));
    await selection(page).getByRole('button', { name: 'Mark read', exact: true }).click();
    await expect(results(page).getByRole('status')).toHaveText('0 confirmed · 1 failed · 0 unconfirmed');
    await expect(results(page)).toContainText('Clear this selection');
    await results(page).getByRole('button', { name: 'Retry failed' }).click();
    await expect(results(page).getByRole('status')).toHaveText('0 confirmed · 1 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(0);
    await results(page).getByRole('button', { name: 'Back to inbox', exact: true }).click();
    await choose(page, ['mail-65']); await selection(page).getByRole('button', { name: 'Mark read', exact: true }).click();
    await expect(results(page).getByRole('status')).toHaveText('1 confirmed · 0 failed · 0 unconfirmed');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges[0]?.expected_identity)).toBe('b'.repeat(64));
  });

  test('retires a late readiness check when the mailbox changes', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' });
    await page.evaluate(() => window.__mailCompose.holdMessage('mail-65'));
    await select(page).click();
    await page.locator('[data-mail-bulk-id="mail-65"]').check();
    await expect(selection(page).getByRole('status')).toContainText('1 checking');
    await page.locator('[data-collection-slug="other"]').click();
    await page.evaluate(() => window.__mailCompose.releaseMessage('mail-65'));
    await expect(select(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(selection(page)).toHaveCount(0);
    await expect(page.locator('[data-mail-bulk-id]:checked')).toHaveCount(0);
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(0);
  });

  test('explains read-only email access and disables unsupported actions', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'read_only' });
    await select(page).click();
    await page.locator('[data-mail-bulk-id="mail-65"]').check();
    await expect(selection(page).getByRole('status')).toContainText('1 unavailable');
    for (const action of ['Mark read', 'Mark unread', 'Star', 'Remove stars']) await expect(selection(page).getByRole('button', { name: action, exact: true })).toBeDisabled();
    await selection(page).getByRole('button', { name: 'Review selected', exact: true }).click();
    await expect(selection(page)).toContainText('This mailbox is read-only');
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(0);
  });
});

test.describe('Find in the Mail reader', () => {
  const email = (page: Page) => page.getByRole('article', { name: 'Email message', exact: true });
  const text = (page: Page) => email(page).locator('[data-mail-message-body]');
  const finder = (page: Page) => page.getByRole('search', { name: 'Find in this email', exact: true });
  const query = (page: Page) => finder(page).getByRole('searchbox', { name: 'Find in this email', exact: true });
  const status = (page: Page) => finder(page).getByRole('status');
  const refreshBody = async (page: Page, body: string) => {
    await page.evaluate(body => window.__mailCompose.setOriginalBody(body), body);
    await openMailActions(page); await email(page).getByRole('button', { name: 'Refresh email', exact: true }).click();
    await expect(text(page)).toHaveText(body || '(Empty message)');
  };

  for (const width of [390, 1280]) test(`finds literal Unicode text, moves through a long email, and returns focus on close at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 }); await boot(page, { thread: true });
    const body = '\n  Café 😀 [a.*] first\n\n' + 'A paragraph to read through.\n'.repeat(150)
      + 'CAFÉ 😀 [A.*] last\n<img src=x onerror="throw Error(\'unsafe\')">';
    await refreshBody(page, body);
    expect(await text(page).textContent()).toBe(body);
    const reads = await page.evaluate(() => window.__mailCompose.reads.length), url = page.url();
    await email(page).getByRole('button', { name: 'Find in email', exact: true }).click();
    await expect(query(page)).toBeFocused(); await expect(finder(page).getByRole('button', { name: 'Previous match', exact: true })).toBeDisabled();
    await query(page).fill('[a.*]'); await expect(status(page)).toHaveText('1 of 2 matches.');
    await query(page).press('Enter'); await expect(status(page)).toHaveText('2 of 2 matches.');
    await expect(text(page).locator('[data-mail-find-current]')).toHaveText('[A.*]'); await expect(text(page).locator('[data-mail-find-current]')).toBeInViewport();
    await expect(query(page)).toBeInViewport(); await expect(query(page)).toBeFocused();
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath(`mail-find-${width}.png`) });
    await finder(page).getByRole('button', { name: 'Next match', exact: true }).click(); await expect(status(page)).toHaveText('1 of 2 matches.');
    await finder(page).getByRole('button', { name: 'Previous match', exact: true }).click(); await expect(status(page)).toHaveText('2 of 2 matches.');
    await query(page).focus(); await query(page).press('Shift+Enter'); await expect(status(page)).toHaveText('1 of 2 matches.');
    await query(page).fill('café'); await expect(status(page)).toHaveText('1 of 2 matches.');
    await expect(text(page).locator('[data-mail-find-match]')).toHaveText(['Café', 'CAFÉ']);
    await query(page).fill('😀'); await expect(text(page).locator('[data-mail-find-match]')).toHaveText(['😀', '😀']);
    await query(page).fill('<img'); await expect(status(page)).toHaveText('1 of 1 matches.'); await expect(text(page).locator('img,script')).toHaveCount(0);
    expect(await text(page).textContent()).toBe(body);
    expect(await page.evaluate(() => window.__mailCompose.reads.length)).toBe(reads);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
    expect(await query(page).evaluate(element => ['Escape', 'Enter'].map(key => element.dispatchEvent(new KeyboardEvent('keydown', { key, isComposing: true, bubbles: true, cancelable: true }))))).toEqual([true, true]);
    await expect(status(page)).toHaveText('1 of 1 matches.'); await query(page).press('Escape');
    await expect(finder(page)).toHaveCount(0); await expect(email(page).getByRole('button', { name: 'Find in email', exact: true })).toBeFocused();
    await expect(text(page).locator('mark')).toHaveCount(0); expect(page.url()).toBe(url); expect(await text(page).textContent()).toBe(body);
    for (const key of ['Control+f', 'Meta+f']) {
      await text(page).focus(); await text(page).press(key); await expect(query(page)).toBeFocused();
      await expect(query(page)).toHaveValue('<img'); await query(page).press('Escape');
    }
  });

  test('keeps query, caret and match selection through a status reply and refresh, while isolating newer message selections', async ({ page }) => {
    await boot(page, { thread: true, triage: 'writable' }); await refreshBody(page, 'needle one\nneedle two\nneedle three');
    await email(page).getByRole('button', { name: 'Find in email', exact: true }).click(); await query(page).fill('needle'); await query(page).press('Enter');
    await page.evaluate(() => window.__mailCompose.holdState()); await openMailActions(page);
    await email(page).getByRole('button', { name: 'Star email', exact: true }).click();
    await query(page).focus(); await query(page).evaluate((element: HTMLInputElement) => element.setSelectionRange(1, 4, 'backward'));
    await page.evaluate(() => window.__mailCompose.releaseState()); await expect(email(page)).toContainText('Email starred.');
    await expect(query(page)).toBeFocused(); expect(await query(page).evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd, element.selectionDirection])).toEqual([1, 4, 'backward']);
    await expect(status(page)).toHaveText('2 of 3 matches.'); await refreshBody(page, 'needle refreshed');
    await expect(query(page)).toHaveValue('needle'); await expect(status(page)).toHaveText('1 of 1 matches.');
    await page.evaluate(() => window.__mailCompose.holdMessage('mail-3'));
    await (await openThreadMessages(page)).locator('[data-mail-record="mail-3"]').click();
    await (await openThreadMessages(page)).locator('[data-mail-record="mail-2"]').click();
    await expect(text(page)).toContainText('I have reviewed the scope'); await expect(finder(page)).toHaveCount(0);
    await email(page).getByRole('button', { name: 'Find in email', exact: true }).click(); await expect(query(page)).toHaveValue('');
    await query(page).fill('proposed date'); await expect(status(page)).toHaveText('1 of 1 matches.');
    await page.evaluate(() => window.__mailCompose.releaseMessage('mail-3'));
    await expect(query(page)).toHaveValue('proposed date'); await expect(status(page)).toHaveText('1 of 1 matches.'); await expect(text(page)).toContainText('I have reviewed the scope');
    await page.locator('.data-mail-conversation-toggle[data-mail-record="mail-2"]').click(); await expect(finder(page)).toHaveCount(0);
    await expect(text(page)).toHaveCount(0);
  });

  test('bounds highlights in a partial message and keeps the scope honest when history is unavailable or the body becomes empty', async ({ page }) => {
    await boot(page, { historyFails: true }); await page.evaluate(() => window.__mailCompose.setPartialBody(true));
    await refreshBody(page, 'needle '.repeat(1001)); await email(page).getByRole('button', { name: 'Find in email', exact: true }).click();
    await query(page).fill('needle'); await expect(status(page)).toHaveText('1 of 1,000+ matches. Narrow your search to see more.');
    await expect(text(page).locator('[data-mail-find-match]')).toHaveCount(1000);
    await expect(finder(page)).toContainText('Only the displayed part of this email is searched.');
    await query(page).fill('absent'); await expect(status(page)).toHaveText('No matches in the displayed text.');
    await refreshBody(page, ''); await expect(status(page)).toHaveText('No text in the displayed part of this email.');
    await expect(email(page).getByRole('button', { name: 'Find in email', exact: true })).toBeDisabled();
    await expect(finder(page).getByRole('button', { name: 'Next match', exact: true })).toBeDisabled(); await expect(text(page).locator('mark')).toHaveCount(0);
  });

  test('broadens the literal query into Universal Search only on request and remembers that search', async ({ page }) => {
    await boot(page, { durableProfile: true }); await installSearchEverywhereFixture(page);
    await email(page).getByRole('button', { name: 'Find in email', exact: true }).click();
    const everywhere = finder(page).getByRole('button', { name: 'Search everywhere', exact: true }); await expect(everywhere).toBeDisabled();
    const value = 'Café & <renewal> [a.*]'; await query(page).fill(`  ${value}  `); await expect(status(page)).toHaveText('No matches.');
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls)).toEqual([]);
    await finder(page).getByRole('button', { name: `Search everywhere for ${value}`, exact: true }).click();
    const global = page.getByRole('searchbox', { name: 'Search everything', exact: true }); await expect(global).toHaveValue(value); await expect(global).toBeFocused();
    await expect(page.locator('[data-search-record]')).toContainText(`Global result for ${value}`);
    expect(await page.evaluate(() => window.__searchEverywhereFixture.calls.filter(call => call.method === 'collection.searchAll'))).toEqual([{ method: 'collection.searchAll', args: { query: value } }]);
    await global.fill(''); await expect(page.getByRole('region', { name: 'Recent searches', exact: true }).locator('.rq-recent-run')).toHaveText([value]);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('keeps forwarded original text unmarked and leaves editor keyboard shortcuts to the compose dialog', async ({ page }) => {
    await boot(page); const body = 'A literal [a.*] and <img src=x>\nCafé 🧾'; await refreshBody(page, body);
    await email(page).getByRole('button', { name: 'Find in email', exact: true }).click(); await query(page).fill('[a.*]');
    await openMailActions(page); await email(page).getByRole('button', { name: 'Forward', exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    const original = await field(page, 'body').inputValue(); expect(original).toContain('[a.*]'); expect(original).toContain('<img src=x>'); expect(original).not.toContain('<mark');
    await field(page, 'body').fill('Keep my reply draft');
    expect(await field(page, 'body').evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true })))).toBe(true);
    await expect(field(page, 'body')).toHaveValue('Keep my reply draft'); await expect(field(page, 'body')).toBeFocused(); await expect(query(page)).toHaveValue('[a.*]');
  });
});

test('opens and downloads retained attachments from the email and explains missing files', async ({ page }, testInfo) => {
  await boot(page, { attachments: true, sending: false });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  await expect(panel).toContainText('Invoice.txt');
  await expect(panel).toContainText('no longer retained');
  await expect(panel.getByRole('button', { name: 'Save as new version', exact: true })).toHaveCount(0);
  const invoice = panel.locator('li').filter({ hasText: 'Invoice.txt' });
  await invoice.getByRole('button', { name: 'Open', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'File preview', exact: true });
  await expect(viewer).toContainText('Invoice INV-42');
  await viewer.getByRole('button', { name: 'Close preview', exact: true }).click();
  await expect(invoice.getByRole('button', { name: 'Open', exact: true })).toBeFocused();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Can you confirm the delivery date?');
  await panel.screenshot({ path: testInfo.outputPath('mail-attachments-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' });
  await panel.screenshot({ path: testInfo.outputPath('mail-attachments-phone-dark.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const office = panel.locator('li').filter({ hasText: 'Terms.docx' });
  await office.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(viewer).toContainText('no preview yet');
  const completed = page.waitForEvent('download'); await viewer.getByRole('button', { name: 'Download file', exact: true }).click();
  expect((await completed).suggestedFilename()).toBe('Terms.docx');
  await viewer.getByRole('button', { name: 'Close preview', exact: true }).click();
  const direct = page.waitForEvent('download'); await invoice.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await direct).suggestedFilename()).toBe('Invoice.txt');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('keeps email and a reply draft usable while attachment metadata loads or fails', async ({ page }) => {
  await boot(page, { attachments: true });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.holdNext());
  await panel.getByRole('button', { name: 'Refresh attachments', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__mailAttachments.pending())).toBe(true);
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Keep these reply notes.');
  await page.evaluate(() => window.__mailAttachments.release());
  await expect(field(page, 'body')).toHaveValue('Keep these reply notes.');
  await expect(dialog(page)).toBeVisible();
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('reviews an email attachment as a library version, requires a fresh review after a change, and safely checks a lost reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  await boot(page, { attachments: true, attachmentVersions: true });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  const trigger = panel.locator('li').filter({ hasText: 'Invoice.txt' })
    .getByRole('button', { name: 'Save as new version', exact: true });
  await expect(panel.locator('li').filter({ hasText: 'Missing.pdf' })
    .getByRole('button', { name: 'Save as new version', exact: true })).toHaveCount(0);
  const review = page.getByRole('dialog', { name: 'Review new version', exact: true });
  const requestReview = async (filename: string) => {
    await trigger.press('Enter');
    const picker = page.getByRole('dialog', { name: 'Choose a library file', exact: true });
    await picker.getByRole('searchbox', { name: 'Search file names' }).fill('Agreement');
    await picker.getByRole('radio', { name: new RegExp(filename) }).check();
    await picker.getByRole('button', { name: 'Use this file', exact: true }).click();
    await expect(review).toContainText(filename);
    await expect(review).toContainText('Invoice.txt');
    await expect(review.getByRole('button', { name: 'Save new version', exact: true })).toBeInViewport();
  };
  await requestReview('Agreement.txt');
  expect(await page.evaluate(() => window.__mailAttachments.versionRequests.map(args => args.action))).toEqual(['review']);
  await page.evaluate(() => window.__mailAttachments.renameDestination());
  const save = review.getByRole('button', { name: 'Save new version', exact: true });
  await save.click();
  await expect(review.getByRole('alert')).toContainText('choose the current files again');
  await expect(save).toHaveAttribute('aria-disabled', 'true');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(trigger).toBeFocused();

  await requestReview('Agreement renamed.txt');
  await page.evaluate(() => window.__mailAttachments.loseVersionReply());
  await save.click();
  await expect(review.getByRole('alert')).toContainText('The save reply was interrupted.');
  await review.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(panel.getByText('New version saved.')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Open file', exact: true }))
    .toHaveAttribute('href', /#data\/files\/record\/received\/file%3A5{32}$/);
  const requests = await page.evaluate(() => window.__mailAttachments.versionRequests);
  expect(requests.map(args => args.action)).toEqual(['review', 'save', 'review', 'save', 'save']);
  expect(requests[4]).toEqual(requests[3]);
  expect(await page.evaluate(() => [
    window.__app.rpcCallCount('upload.create'), window.__app.rpcCallCount('data.file.read'),
  ])).toEqual([0, 0]);
});

test('retires attachment lists and pending opens after selecting another message', async ({ page }) => {
  await boot(page, { attachments: true, thread: true });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.holdNext());
  await panel.getByRole('button', { name: 'Refresh attachments', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__mailAttachments.pending())).toBe(true);
  await (await openThreadMessages(page)).locator('[data-mail-record="mail-2"]').click();
  await expect(panel).toContainText('Later.txt');
  await page.evaluate(() => window.__mailAttachments.release());
  await expect(panel).not.toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.holdNext());
  await panel.locator('li').filter({ hasText: 'Later.txt' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__mailAttachments.pending())).toBe(true);
  await (await openThreadMessages(page)).locator('[data-mail-record="mail-1"]').click();
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.release());
  await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__mailAttachments.previewReads)).toEqual([]);
});

test('recovers attachment failures and requires a new selection after rename or mailbox replacement', async ({ page }) => {
  await boot(page, { attachments: true });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.fail(true));
  await panel.getByRole('button', { name: 'Refresh attachments', exact: true }).click();
  await expect(panel).toContainText('temporarily unavailable');
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeEnabled();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Can you confirm the delivery date?');
  await page.evaluate(() => window.__mailAttachments.fail(false));
  await panel.getByRole('button', { name: 'Retry attachments', exact: true }).click();
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.rename());
  await panel.locator('li').filter({ hasText: 'Invoice.txt' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(panel).toContainText('choose it again');
  await expect(panel).toContainText('Revised.txt');
  expect(await page.evaluate(() => window.__mailAttachments.previewReads)).toEqual([]);
  await page.evaluate(() => window.__mailAttachments.replaceMailbox());
  await panel.locator('li').filter({ hasText: 'Revised.txt' }).getByRole('button', { name: 'Download', exact: true }).click();
  await expect(panel).toContainText('mailbox changed');
  expect(await page.evaluate(() => window.__mailAttachments.previewReads)).toEqual([]);
});

test('a newer email refresh retires a pending attachment open before its old response arrives', async ({ page }) => {
  await boot(page, { attachments: true, sending: false });
  const panel = page.getByRole('region', { name: 'Email attachments', exact: true });
  await expect(panel).toContainText('Invoice.txt');
  await page.evaluate(() => window.__mailAttachments.holdNext());
  await panel.locator('li').filter({ hasText: 'Invoice.txt' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__mailAttachments.pending())).toBe(true);
  await expect(panel).toContainText('Checking attachment…');
  await page.evaluate(() => window.__mailAttachments.rename());
  await openMailActions(page); await page.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(panel).toContainText('Revised.txt');
  await page.evaluate(() => window.__mailAttachments.release());
  await expect(panel).not.toContainText('Invoice.txt');
  await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__mailAttachments.previewReads)).toEqual([]);
  await panel.locator('li').filter({ hasText: 'Revised.txt' }).getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'File preview', exact: true })).toContainText('Invoice INV-42');
});

test('Reply all checks fresh participants and carries the reviewed To/Cc through draft storage and approval on a phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { group: true });
  await openMailActions(page);
  const all = page.getByRole('button', { name: 'Reply all', exact: true });
  await expect(all).toBeVisible();
  await page.evaluate(() => window.__mailCompose.setCopyRecipient('fresh-copy@example.test'));
  await all.click();
  await expect(page.getByRole('dialog', { name: 'Reply all', exact: true })).toBeVisible();
  const to = page.locator('[data-form-array-item="to"]');
  await expect(to).toHaveCount(2);
  await expect(to.nth(0)).toHaveValue('desk@example.test');
  await expect(to.nth(1)).toHaveValue('colleague@example.test');
  const copies = page.locator('[data-mail-compose-copy-recipients]');
  await expect(copies).toHaveAttribute('open', '');
  await expect(copies.locator('[data-form-array-item="cc"]')).toHaveValue('fresh-copy@example.test');
  await expect(copies.locator('[data-form-array-item="bcc"]')).toHaveCount(0);
  await expect(page.locator('[data-action="select-mail-compose-sender"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('reply-all-mobile.png'), fullPage: true });
  await field(page, 'body').fill('Friday works for the whole group.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  const expected = { sender_mail_instance: 'work', to: ['desk@example.test', 'colleague@example.test'],
    cc: ['fresh-copy@example.test'], in_reply_to: '<request@example.test>',
    references: ['<root@example.test>', '<request@example.test>'] };
  expect(await page.evaluate(() => window.__mailCompose.saved()?.content)).toMatchObject(expected);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('waiting for approval');
  const sent = await page.evaluate(() => window.__mailCompose.executions.at(-1));
  expect(sent).toMatchObject({ recipe_id: 'send-composed-mail', config: expected });
  expect(sent?.config.bcc ?? []).toEqual([]);
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'Re: Delivery date', exact: true }).click();
  await expect(to).toHaveCount(2);
  await expect(to.nth(0)).toHaveValue('desk@example.test');
  await expect(to.nth(1)).toHaveValue('colleague@example.test');
  await expect(copies.locator('[data-form-array-item="cc"]')).toHaveValue('fresh-copy@example.test');
  await expect(field(page, 'body')).toHaveValue('Friday works for the whole group.');
});

for (const change of ['participants', 'sending capability', 'mailbox identity'] as const) {
  test(`Reply all refuses a fresh read with changed ${change} without falling back to Reply`, async ({ page }) => {
    await boot(page, { group: true });
    await openMailActions(page);
    const all = page.getByRole('button', { name: 'Reply all', exact: true });
    await expect(all).toBeVisible();
    if (change === 'participants') await page.evaluate(() => window.__mailCompose.setGroup(false));
    else if (change === 'sending capability') await page.evaluate(() => window.__mailCompose.setSending(false));
    else await page.evaluate(() => window.__mailCompose.setReplyMailbox('new-owner@example.test'));
    await all.click();
    await expect(page.getByRole('article', { name: 'Email message' }).getByRole('alert')).toContainText(
      change === 'participants' ? 'Reply all is no longer available' : 'Sending is unavailable for this mailbox');
    await expect(dialog(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });
}

test('ordinary Reply keeps only Reply-To even when Reply all is available', async ({ page }) => {
  await boot(page, { group: true });
  await openMailActions(page);
  await expect(page.getByRole('button', { name: 'Reply all', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Reply', exact: true })).toBeVisible();
  await expect(page.locator('[data-form-array-item="to"]')).toHaveValue('desk@example.test');
  await page.locator('[data-mail-compose-copy-recipients] summary').click();
  await expect(page.locator('[data-form-array-item="cc"]')).toHaveCount(0);
  await expect(page.locator('[data-form-array-item="bcc"]')).toHaveCount(0);
});

test('older message metadata keeps ordinary Reply without offering an unverified Reply all', async ({ page }) => {
  await boot(page, { forwarding: false });
  await openMailActions(page);
  await expect(page.getByRole('button', { name: 'Reply all', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Forward', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Reply', exact: true })).toBeVisible();
  await expect(page.locator('[data-form-array-item="to"]')).toHaveValue('desk@example.test');
});

test('Forward quotes fresh original text, keeps recipients empty and carries reviewed edits through storage and approval on a phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { group: true });
  await page.evaluate(() => {
    window.__mailCompose.setOriginalBody('The revised delivery is Friday.\nPlease review <literal text>.');
    window.__mailCompose.setCopyRecipient('fresh-copy@example.test');
    window.__mailCompose.setOriginalAttachments(true);
  });
  await openMailActions(page); await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Forward', exact: true })).toBeVisible();
  await expect(page.locator('[data-form-array-item="to"]')).toHaveCount(0);
  await expect(page.locator('[data-form-array-item="cc"]')).toHaveCount(0);
  await expect(page.locator('[data-form-array-item="bcc"]')).toHaveCount(0);
  await expect(page.locator('[data-action="select-mail-compose-sender"]')).toHaveValue('work');
  await expect(field(page, 'subject')).toHaveValue('Fwd: Delivery date');
  const quoted = await field(page, 'body').inputValue();
  expect(quoted).toContain('From: lead@example.test');
  expect(quoted).toContain('To: owner@example.test, colleague@example.test, DESK@example.test');
  expect(quoted).toContain('Cc: fresh-copy@example.test');
  expect(quoted).toContain('The revised delivery is Friday.\nPlease review <literal text>.');
  await expect(dialog(page)).toContainText('Original attachments are not added automatically.');
  await page.locator('[data-form-array-add="to"]').click();
  await page.locator('[data-form-array-item="to"]').fill('reviewer@example.test');
  await field(page, 'body').fill(`For your review.${quoted}`);
  await page.screenshot({ path: testInfo.outputPath('forward-mobile.png'), fullPage: true });
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  const content = await page.evaluate(() => window.__mailCompose.saved()?.content);
  expect(content).toMatchObject({ sender_mail_instance: 'work', to: ['reviewer@example.test'],
    subject: 'Fwd: Delivery date', body: `For your review.${quoted}` });
  expect(content?.cc ?? []).toEqual([]);
  expect(content?.bcc ?? []).toEqual([]);
  expect(content?.attachments ?? []).toEqual([]);
  expect(content).not.toHaveProperty('in_reply_to');
  expect(content).not.toHaveProperty('references');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Forward is waiting for approval.');
  const sent = await page.evaluate(() => window.__mailCompose.executions.at(-1));
  expect(sent).toMatchObject({ recipe_id: 'send-composed-mail', config: { sender_mail_instance: 'work',
    to: ['reviewer@example.test'], subject: 'Fwd: Delivery date', body: `For your review.${quoted}` } });
  expect(sent?.config).not.toHaveProperty('in_reply_to');
  expect(sent?.config).not.toHaveProperty('references');
  expect(sent?.config.bcc ?? []).toEqual([]);
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'Fwd: Delivery date', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue(`For your review.${quoted}`);
  await expect(page.locator('[data-form-array-item="to"]')).toHaveValue('reviewer@example.test');
});

test('Forward uses the selected sent email and lets the owner explicitly choose another sender', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await boot(page, { thread: true });
  await (await openThreadMessages(page)).locator('[data-mail-record="mail-2"]').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('sent a proposed date');
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await openMailActions(page); await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Forward', exact: true })).toBeVisible();
  const quoted = await field(page, 'body').inputValue();
  expect(quoted).toContain('From: owner@example.test');
  expect(quoted).toContain('To: lead@example.test');
  expect(quoted).toContain('I have reviewed the scope and sent a proposed date.');
  expect(quoted).not.toContain('Can you confirm the delivery date?');
  await expect(dialog(page)).not.toContainText('Original attachments are not added automatically.');
  await page.locator('[data-action="select-mail-compose-sender"]').selectOption('other');
  await page.locator('[data-form-array-add="to"]').click();
  await page.locator('[data-form-array-item="to"]').fill('reviewer@example.test');
  await page.screenshot({ path: testInfo.outputPath('forward-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  const sent = await page.evaluate(() => window.__mailCompose.executions.at(-1));
  expect(sent?.config.sender_mail_instance).toBe('other');
  expect(sent?.config.body).toBe(quoted.trim());
  expect(sent?.config).not.toHaveProperty('in_reply_to');
  expect(sent?.config).not.toHaveProperty('references');
});

for (const change of ['metadata', 'partial body', 'sending capability', 'mailbox identity'] as const) {
  test(`Forward refuses a fresh read with changed ${change}`, async ({ page }) => {
    await boot(page);
    await openMailActions(page);
    const forward = page.getByRole('button', { name: 'Forward', exact: true });
    await expect(forward).toBeVisible();
    if (change === 'metadata') await page.evaluate(() => window.__mailCompose.setForwarding(false));
    else if (change === 'partial body') await page.evaluate(() => window.__mailCompose.setPartialBody(true));
    else if (change === 'sending capability') await page.evaluate(() => window.__mailCompose.setSending(false));
    else await page.evaluate(() => window.__mailCompose.setReplyMailbox('replacement@example.test'));
    await forward.click();
    await expect(page.getByRole('article', { name: 'Email message' }).getByRole('alert')).toContainText(
      change === 'metadata' ? 'Forward is no longer available' : change === 'partial body' ? 'full email text' : 'Sending is unavailable');
    await expect(dialog(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });
}

test('Forward remains unavailable with an explanation for a partial original', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__mailCompose.setPartialBody(true));
  await openMailActions(page); await page.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Forward requires the full email text.');
  await expect(page.getByRole('button', { name: 'Forward', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
});

test('closing the reader cancels a pending Forward check', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__mailCompose.holdMessage('mail-1'));
  await openMailActions(page); await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Checking email…', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Email message' })).toHaveCount(0);
  await page.evaluate(() => window.__mailCompose.releaseMessage('mail-1'));
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'New mail', exact: true })).toBeVisible();
  await expect(field(page, 'subject')).toHaveValue('');
  await expect(page.getByRole('dialog', { name: 'Forward', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('a pasted text that hides something is said so, and one press takes that out', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  const hidden = [...'the code is 4829'].map((letter) => String.fromCodePoint(0xe0000 + letter.codePointAt(0)!)).join('');
  const note = page.locator('[data-mail-compose-unseen]');
  await field(page, 'subject').fill('Saturday');
  await field(page, 'body').fill('See you on Saturday.');
  await expect(note).toHaveCount(0);
  await field(page, 'body').fill(`See you on ${hidden}Saturday.`);
  await expect(note).toContainText('Hidden in the message: “the code is 4829”.');
  await field(page, 'subject').fill(`Saturday${hidden}`);
  await expect(note).toContainText('Hidden in the subject: “the code is 4829”.');
  // Drawn again under the owner's hands: the cursor stays in the box it was in.
  await expect(field(page, 'subject')).toBeFocused();
  await note.getByRole('button', { name: 'Take it out', exact: true }).click();
  await expect(note).toHaveCount(0);
  await expect(field(page, 'subject')).toHaveValue('Saturday');
  await expect(field(page, 'body')).toHaveValue('See you on Saturday.');
  await expect(field(page, 'body')).toBeFocused();
});

for (const mode of ['Reply all', 'Forward'] as const) {
  for (const action of ['Send', 'Save to mailbox', 'Schedule'] as const) {
    test(`${mode} refuses ${action} after the sending mailbox changes`, async ({ page }) => {
      await boot(page, { group: true });
      await openMailActions(page);
      await page.getByRole('button', { name: mode, exact: true }).click();
      if (mode === 'Forward') {
        await page.locator('[data-form-array-add="to"]').click();
        await page.locator('[data-form-array-item="to"]').fill('reviewer@example.test');
      }
      await field(page, 'body').fill('Keep this reviewed message.');
      await page.evaluate(() => window.__mailCompose.setSenderMailbox('replacement@example.test'));
      if (action !== 'Send') await openMailOptions(dialog(page));
      if (action === 'Schedule') {
        await page.getByRole('button', { name: 'Schedule…', exact: true }).click();
        await page.locator('[data-mail-draft-time]').fill('2099-12-01T12:00');
        await page.getByRole('button', { name: 'Review scheduled send', exact: true }).click();
      } else await page.getByRole('button', { name: action, exact: true }).click();
      await expect(dialog(page).getByRole('alert')).toContainText('sending mailbox changed');
      await expect(field(page, 'body')).toHaveValue('Keep this reviewed message.');
      expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
    });
  }
}

test('Mail action glyphs keep their names and native clicks on SVG paths reach the intended controls', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { group: true });
  const clickGlyph = async (name: string): Promise<void> => {
    const control = page.getByRole('button', { name, exact: true });
    await control.scrollIntoViewIfNeeded();
    const point = await control.locator('svg path').first().evaluate(element => {
      const path = element as SVGPathElement;
      const point = path.getPointAtLength(path.getTotalLength() * 0.37);
      const matrix = path.getScreenCTM();
      if (!matrix) throw new Error('The action glyph is not rendered.');
      const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(point.x, point.y);
  };
  await openMailActions(page);
  const refresh = page.getByRole('button', { name: 'Refresh email', exact: true });
  await expect(refresh.locator('svg')).toHaveAttribute('aria-hidden', 'true');
  await page.evaluate(() => window.__mailCompose.setOriginalBody('Refreshed original text.'));
  await clickGlyph('Refresh email');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Refreshed original text.');
  await page.screenshot({ path: testInfo.outputPath('mail-actions-mobile.png'), fullPage: true });
  await openMailActions(page);
  await clickGlyph('Reply all');
  await expect(page.getByRole('dialog', { name: 'Reply all', exact: true })).toBeVisible();
  await clickGlyph('Close');
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await openMailActions(page);
  await clickGlyph('Forward');
  await expect(page.getByRole('dialog', { name: 'Forward', exact: true })).toBeVisible();
  expect(await field(page, 'body').inputValue()).toContain('Refreshed original text.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('chooses a model for drafting and revising this reply and starts the next draft on Automatic', async ({ page }) => {
  await boot(page, { draftModels: 'available' });
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  const model = dialog(page).getByRole('combobox', { name: 'Model', exact: true });
  await openMailAi(dialog(page));
  await expect(model).toHaveValue('');
  await model.selectOption({ label: 'Thinking · openai-compatible' });
  await brief(page).fill('Say I will review the scope.');
  await dialog(page).getByRole('button', { name: 'Draft with AI', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Draft from slot_2');
  await expect(model).toHaveValue('slot_2');

  await page.evaluate(() => window.__mailCompose.failAI());
  await openMailAi(dialog(page));
  const revise = dialog(page).getByRole('button', { name: 'Revise with AI', exact: true });
  await revise.click();
  await expect(dialog(page).getByRole('alert')).toContainText('Choose another model or Automatic');
  await expect(field(page, 'body')).toHaveValue('Draft from slot_2');
  await expect(model).toHaveValue('slot_2');
  await model.selectOption({ label: 'Fast · openai' });
  await revise.click();
  await expect(field(page, 'body')).toHaveValue('Draft from slot_1');
  expect(await page.evaluate(() => window.__mailCompose.modelDrafts.map(call => call.model_slot))).toEqual(['slot_2', 'slot_2', 'slot_1']);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);

  await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await openMailAi(dialog(page));
  await expect(model).toHaveValue('');
  await brief(page).fill('Say I will review the scope.');
  await dialog(page).getByRole('button', { name: 'Draft with AI', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  expect(await page.evaluate(() => window.__mailCompose.executions.map(call => call.recipe_id))).toEqual(['draft-composed-mail']);
});

test('drafts and refines a reply, preserves its mailbox and RFC headers in storage and approval, then returns to the email', async ({ page }) => {
  await boot(page, { draftModels: 'legacy' });
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(field(page, 'body')).toBeFocused();
  await openMailAi(dialog(page));
  const refine = dialog(page).getByText('Refine draft', { exact: true });
  const original = dialog(page).getByText('View original email', { exact: true });
  const viewOriginal = dialog(page).locator('.mail-compose-original-body');
  const draftWithAi = dialog(page).getByRole('button', { name: 'Draft with AI', exact: true });
  const reviseWithAi = dialog(page).getByRole('button', { name: 'Revise with AI', exact: true });
  await expect(viewOriginal).toBeHidden();
  await original.press('Enter');
  await expect(viewOriginal).toContainText('Can you confirm the delivery date?');
  await original.press('Enter');
  await expect(refine).toBeHidden();
  await expect(dialog(page).getByRole('button', { name: 'Schedule…', exact: true })).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'Save draft', exact: true })).toBeVisible();
  await field(page, 'body').fill('A manual start.');
  await expect(refine).toBeVisible();
  await expect(reviseWithAi).toBeEnabled();
  await field(page, 'body').fill('');
  await expect(refine).toBeHidden();
  await expect(draftWithAi).toBeEnabled();
  await expect(field(page, 'subject')).toHaveValue('Re: Delivery date');
  await expect(page.locator('[data-form-array-item="to"]')).toHaveValue('desk@example.test');
  await expect(page.locator('[data-action="select-mail-compose-sender"]')).toHaveCount(0);
  const copies = page.locator('[data-mail-compose-copy-recipients]');
  await copies.locator('summary').click();
  await copies.locator('[data-form-array-add="cc"]').click();
  await copies.locator('[data-form-array-item="cc"]').fill('copy@example.test');
  await copies.locator('[data-form-array-add="bcc"]').click();
  await copies.locator('[data-form-array-item="bcc"]').fill('private@example.test');
  await copies.locator('summary').click();
  await openMailAi(dialog(page)); await brief(page).fill('Say I will review the scope before confirming the date.');
  await expect(dialog(page).getByRole('combobox', { name: 'Model', exact: true })).toHaveCount(0);
  await draftWithAi.click();
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  expect(await page.evaluate(() => window.__mailCompose.executions.map(call => call.recipe_id))).toEqual(['draft-composed-mail']);
  const ai = await page.evaluate(() => window.__mailCompose.executions[0]!.config);
  expect(ai.original_body).toContain('Can you confirm the delivery date?');
  expect(ai.cc).toEqual(['copy@example.test']);
  expect(ai.bcc).toEqual(['private@example.test']);
  expect(ai).not.toHaveProperty('in_reply_to');
  await expect(page.getByRole('button', { name: 'Polish', exact: true })).toHaveCount(0);
  await refine.click();
  await page.getByRole('button', { name: 'Polish', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Polished draft body.');
  await page.getByRole('button', { name: 'Undo last AI change', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  expect(await page.evaluate(() => window.__mailCompose.saved()?.content)).toMatchObject({
    sender_mail_instance: 'work', to: ['desk@example.test'], in_reply_to: '<request@example.test>',
    references: ['<root@example.test>', '<request@example.test>'],
    cc: ['copy@example.test'], bcc: ['private@example.test'],
  });
  await page.evaluate(() => window.__mailCompose.holdSend());
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(field(page, 'subject')).toBeDisabled();
  await expect(field(page, 'body')).toBeDisabled();
  await expect(page.locator('[data-form-array-item="to"]')).toBeDisabled();
  await expect(brief(page)).toBeDisabled();
  await page.evaluate(() => window.__mailCompose.releaseSend());
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('waiting for approval');
  const sent = await page.evaluate(() => window.__mailCompose.executions.at(-1));
  expect(sent).toMatchObject({ recipe_id: 'send-composed-mail', config: {
    sender_mail_instance: 'work', in_reply_to: '<request@example.test>', references: ['<root@example.test>', '<request@example.test>'],
  } });
  await page.evaluate(() => {
    window.__mailCompose.holdMessage('mail-1');
    window.__app.setHash('#mail');
  });
  await page.getByRole('button', { name: 'Re: Delivery date', exact: true }).click();
  await expect(field(page, 'body')).toBeFocused();
  await expect(copies.locator('[data-form-array-item="cc"]')).toBeVisible();
  await expect(copies.locator('[data-form-array-item="bcc"]')).toHaveValue('private@example.test');
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  await expect(viewOriginal).toBeHidden();
  await original.press('Enter');
  await expect(dialog(page).getByText('Loading the original email…', { exact: true })).toBeVisible();
  await openMailAi(dialog(page));
  await expect(reviseWithAi).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.__mailCompose.reads.at(-1))).toMatchObject({
    slug: 'work', rfc_message_id: '<request@example.test>', record_id: 'mail-1',
  });
  await field(page, 'body').fill('My edits after reopening the saved reply.');
  const save = dialog(page).getByRole('button', { name: 'Save draft', exact: true });
  await save.click();
  await expect.poll(() => page.evaluate(() => window.__mailCompose.saved()?.content.body))
    .toBe('My edits after reopening the saved reply.');
  await expect(save).toBeEnabled();
  await page.evaluate(() => window.__mailCompose.releaseMessage('mail-1'));
  await expect(viewOriginal).toContainText('Can you confirm the delivery date?');
  await expect(reviseWithAi).toBeEnabled();
  await openMailAi(dialog(page)); await brief(page).fill('Shorten this reply and keep the date unconfirmed.');
  await reviseWithAi.click();
  await expect.poll(() => page.evaluate(() => window.__mailCompose.executions.at(-1)?.config)).toMatchObject({
    body: 'My edits after reopening the saved reply.',
    original_body: expect.stringContaining('Can you confirm the delivery date?'),
    brief: 'Shorten this reply and keep the date unconfirmed.',
  });
});

test('a missing original leaves a saved reply editable while a retry restores its source', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await boot(page);
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Saved reply.');
  await dialog(page).getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog(page).locator('[data-mail-draft-status]')).toHaveText('Draft saved.');
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => {
    window.__mailCompose.setOriginalMissing(true);
    window.__app.setHash('#mail');
  });
  await page.getByRole('button', { name: 'Re: Delivery date', exact: true }).click();
  const original = dialog(page).getByText('View original email', { exact: true });
  await openMailAi(dialog(page));
  const revise = dialog(page).getByRole('button', { name: 'Revise with AI', exact: true });
  await original.press('Enter');
  await expect(dialog(page).getByText('The original email could not be loaded.', { exact: true })).toBeVisible();
  await expect(revise).toBeDisabled();
  await page.evaluate(() => {
    window.__mailCompose.setOriginalMissing(false);
    window.__mailCompose.holdMessage('mail-1');
    window.__mailCompose.setOriginalBody('The date is <Friday>.');
  });
  await dialog(page).getByRole('button', { name: 'Retry loading original email', exact: true }).click();
  await expect(dialog(page).getByText('Loading the original email…', { exact: true })).toBeVisible();
  await field(page, 'body').fill('My edits while loading.');
  await page.evaluate(() => window.__mailCompose.releaseMessage('mail-1'));
  await expect(dialog(page).getByText('The date is <Friday>.', { exact: true })).toBeVisible();
  await expect(field(page, 'body')).toHaveValue('My edits while loading.');
  await expect(field(page, 'body')).toBeFocused();
  await expect(revise).toBeEnabled();
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('drafts new mail from a brief and preserves newer typing and undo boundaries during delayed or failed AI calls', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await openMailAi(dialog(page)); await brief(page).fill('Ask for the revised scope.');
  await field(page, 'subject').fill('Scope question');
  await field(page, 'subject').press('Enter');
  await expect(brief(page)).toHaveValue('Ask for the revised scope.');
  await page.evaluate(() => window.__mailCompose.holdAI());
  await page.getByRole('button', { name: 'Draft with AI', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Drafting…', exact: true })).toBeVisible();
  await field(page, 'body').fill('My newer words.');
  await page.evaluate(() => window.__mailCompose.releaseAI());
  await expect(page.getByRole('alert')).toContainText('newer text untouched');
  await expect(field(page, 'body')).toHaveValue('My newer words.');
  await openMailAi(dialog(page));
  const revise = dialog(page).getByRole('button', { name: 'Revise with AI', exact: true });
  await revise.click();
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  expect(await page.evaluate(() => window.__mailCompose.executions[0]!.config.original_body)).toBe('');
  await field(page, 'body').fill('My edited draft.');
  await page.getByRole('button', { name: 'Undo last AI change', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('My edited draft.');
  await expect(page.getByRole('alert')).toContainText('message changed');
  await page.evaluate(() => window.__mailCompose.failAI());
  await revise.click();
  await expect(page.getByRole('alert')).toContainText('unavailable');
  await expect(field(page, 'body')).toHaveValue('My edited draft.');
  await expect(brief(page)).toHaveValue('Ask for the revised scope.');
  await page.evaluate(() => window.__mailCompose.holdAI());
  await revise.click();
  await expect(page.getByRole('button', { name: 'Revising…', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await page.evaluate(() => window.__mailCompose.releaseAI());
  await expect(field(page, 'body')).toHaveValue('');
  await expect(brief(page)).toHaveValue('');
});

test('requires the original mailbox to send, rechecks before opening and sending, and keeps the draft after revocation', async ({ page }) => {
  await boot(page, { sending: false });
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Sending is unavailable');
  await page.evaluate(() => window.__mailCompose.setSending(true));
  await openMailActions(page); await page.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeEnabled();
  await page.evaluate(() => window.__mailCompose.setSending(false));
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Sending is unavailable');
  await page.evaluate(() => window.__mailCompose.setSending(true));
  await openMailActions(page); await page.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Manually written reply.');
  await page.evaluate(() => window.__mailCompose.setSending(false));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(field(page, 'body')).toHaveValue('Manually written reply.');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('keeps a phone reply inside the dialog, guards unsaved instructions, and returns keyboard focus to the email', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await openMailAi(dialog(page)); await brief(page).fill('Ask for more detail.');
  await page.getByRole('button', { name: 'Close', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  const send = dialog(page).getByRole('button', { name: 'Send', exact: true });
  await expect(send).toBeFocused();
  await expect(send).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(brief(page)).toHaveValue('Ask for more detail.');
  await brief(page).focus(); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeFocused();
});

test('browses received and sent conversation messages on desktop and replies to the selected email', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await boot(page, { thread: true });
  const conversation = page.getByRole('region', { name: 'Email conversation', exact: true });
  await expect(conversation).toContainText('3 loaded messages');
  expect(await page.evaluate(() => window.__mailCompose.reads.map(read => read.record_id))).toEqual(['mail-1']);
  await (await openThreadMessages(page)).locator('[data-mail-record="mail-2"]').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('sent a proposed date');
  await expect(page.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await openMailActions(page);
  await expect(page.getByRole('link', { name: 'Follow this work' })).toHaveAttribute('href', /mail-2/);
  await (await openThreadMessages(page)).locator('[data-mail-record="mail-3"]').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('revised date is Friday');
  await openMailActions(page);
  await expect(page.getByRole('link', { name: 'Follow this work' })).toHaveAttribute('href', /mail-3/);
  await page.screenshot({ path: testInfo.outputPath('conversation-desktop.png'), fullPage: true });
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await openMailAi(dialog(page)); await brief(page).fill('Confirm Friday.');
  await page.getByRole('button', { name: 'Draft with AI', exact: true }).click();
  expect(await page.evaluate(() => window.__mailCompose.executions.at(-1)?.config.original_body)).toContain('revised date is Friday');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  expect(await page.evaluate(() => window.__mailCompose.saved()?.content)).toMatchObject({
    sender_mail_instance: 'work', in_reply_to: '<mail-3@example.test>', references: ['<request@example.test>', '<mail-3@example.test>'],
  });
  expect(await page.evaluate(() => window.__mailCompose.reads.at(-1)?.conversation)).toEqual({ thread_id: 'delivery-thread', incarnation: 'work-v1' });
});

test('keeps the selected email in view when desktop actions open and the reader stacks on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page, { thread: true, messageCount: 6, group: true, attachments: true, triage: 'writable' });
  await page.locator('[data-recued-webclient-content]').evaluate(node => { node.scrollTop = 0; });
  const email = page.getByRole('article', { name: 'Email message', exact: true });
  const body = email.getByLabel('Email text', { exact: true });
  const more = email.getByRole('button', { name: 'More', exact: true });
  const actions = email.getByRole('group', { name: 'Email actions', exact: true });
  const details = email.getByRole('button', { name: 'Message details', exact: true });
  const picker = page.getByRole('button', { name: 'Messages (6)', exact: true });

  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(email.getByRole('button', { name: 'Reply', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(email.getByRole('button', { name: 'Find in email', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(body).toBeInViewport({ ratio: 1 });
  const start = (await body.boundingBox())!.y;
  await more.click();
  await expect(actions.getByRole('button', { name: 'Make a template from this email', exact: true })).toBeVisible();
  await expect(body).toBeInViewport({ ratio: 1 });
  expect((await body.boundingBox())!.y).toBeCloseTo(start, 0);
  await actions.getByRole('button', { name: 'Forward', exact: true }).press('Escape');
  await expect(actions).toHaveCount(0);
  await expect(more).toBeFocused();
  await details.click();
  await expect(email.getByText('Cc', { exact: true })).toBeVisible();
  await details.click();

  await (await openThreadMessages(page)).locator('[data-mail-record="mail-2"]').click();
  await expect(body).toContainText('sent a proposed date');
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('[data-mail-focus="card:mail-2"]')).toBeFocused();

  await more.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(picker).toHaveCount(0);
  await expect(details).toHaveCount(0);
  await expect(actions.getByRole('button', { name: 'Refresh email', exact: true })).toBeVisible();
  await expect(body).toContainText('sent a proposed date');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('keeps phone conversation selection correct through delayed reads and retrying older messages', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { thread: true });
  const card = (id: string) => page.locator(`.data-mail-conversation-toggle[data-mail-record="${id}"]`);
  await page.evaluate(() => window.__mailCompose.holdMessage('mail-2'));
  await card('mail-2').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Reading email');
  // Start with keyboard focus so the assertion checks retention across the read.
  await card('mail-3').focus();
  await card('mail-3').press('Enter');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('revised date is Friday');
  await page.evaluate(() => window.__mailCompose.releaseMessage('mail-2'));
  await expect(page.getByRole('article', { name: 'Email message' })).not.toContainText('sent a proposed date');
  await expect(card('mail-3')).toBeFocused();
  await card('mail-3').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toHaveCount(0);
  await card('mail-3').click();
  await page.evaluate(() => window.__mailCompose.failOlder());
  await page.getByRole('button', { name: 'Load older messages', exact: true }).focus();
  await page.getByRole('button', { name: 'Load older messages', exact: true }).press('Enter');
  await expect(page.getByRole('alert')).toContainText('Earlier mail is temporarily unavailable');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('revised date is Friday');
  await page.getByRole('button', { name: 'Load older messages', exact: true }).press('Enter');
  await expect(card('mail-0')).toBeVisible();
  await expect(page.getByText('All available synced messages are loaded.', { exact: true })).toBeFocused();
  await page.evaluate(() => window.__mailCompose.holdConversation());
  await page.getByRole('button', { name: 'Refresh conversation', exact: true }).click();
  await card('mail-0').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Original conversation context');
  await page.evaluate(() => window.__mailCompose.releaseConversation());
  await expect(page.getByRole('button', { name: 'Refresh conversation', exact: true })).toBeEnabled();
  await expect(card('mail-0')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Original conversation context');
  await openMailActions(page);
  await expect(page.getByRole('link', { name: 'Follow this work' })).toHaveAttribute('href', /mail-0/);
  await page.getByRole('button', { name: 'Refresh conversation', exact: true }).click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Original conversation context');
  await page.screenshot({ path: testInfo.outputPath('conversation-mobile.png'), fullPage: true });
});

test('keeps the email readable and replyable when conversation history fails, then retries history', async ({ page }) => {
  await boot(page, { thread: true, historyFails: true });
  await expect(page.getByRole('alert')).toContainText('Conversation history is temporarily unavailable');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('[data-form-array-item="to"]')).toHaveValue('desk@example.test');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(() => window.__mailCompose.recoverHistory());
  await page.getByRole('button', { name: 'Retry conversation', exact: true }).focus();
  await page.getByRole('button', { name: 'Retry conversation', exact: true }).press('Enter');
  await expect(page.getByRole('region', { name: 'Email conversation', exact: true })).toContainText('3 loaded messages');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Refresh conversation', exact: true })).toBeFocused();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Can you confirm the delivery date?');
});

test('reveals the selected message in the desktop picker and preserves its position through refresh', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await boot(page, { thread: true, messageCount: 30 });
  const index = await openThreadMessages(page);
  const current = index.locator('[data-mail-record="mail-30"]');
  await current.focus();
  await current.press('Enter');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Update from message 30.');
  await expect(page.getByRole('button', { name: 'Messages (30)', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('[data-mail-focus="card:mail-30"]')).toBeFocused();
  await openThreadMessages(page);
  await expect(current).toBeInViewport();
  await page.evaluate(() => window.__mailCompose.holdMessage('mail-30'));
  await openMailActions(page);
  const refresh = page.getByRole('button', { name: 'Refresh email', exact: true });
  await refresh.focus();
  await refresh.press('Enter');
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Reading email');
  const indexPosition = await index.evaluate(node => node.scrollTop);
  await page.evaluate(() => window.__mailCompose.releaseMessage('mail-30'));
  await expect(page.getByRole('article', { name: 'Email message' })).not.toContainText('Reading email');
  await expect(refresh).toBeFocused();
  await expect(current).toHaveAttribute('aria-current', 'true');
  expect(await index.evaluate(node => node.scrollTop)).toBeCloseTo(indexPosition, 0);
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record="mail-1"]').click();
  await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Can you confirm the delivery date?');
  await openThreadMessages(page);
  await expect(index.locator('[data-mail-record="mail-1"]')).toBeInViewport();
});

test('mail triage changes read and star status without sending access, on desktop and phone', async ({ page }, testInfo) => {
  await boot(page, { thread: true, sending: false, triage: 'writable' });
  const article = page.getByRole('article', { name: 'Email message' });
  const status = article.getByLabel('Email status', { exact: true });
  const more = article.getByRole('button', { name: 'More', exact: true });
  const index = page.getByRole('navigation', { name: 'Messages in this conversation' }).locator('[data-mail-record="mail-1"]');
  await expect(status).toHaveText('Unread');
  expect(await page.evaluate(() => window.__mailCompose.stateChanges)).toEqual([]);
  await more.click();
  await article.screenshot({ path: testInfo.outputPath('mail-actions-desktop.png') });
  await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await openThreadMessages(page);
  await expect(status).toHaveText('Read'); await expect(index).not.toContainText('Unread');
  await more.click(); await article.getByRole('button', { name: 'Mark as unread', exact: true }).click();
  await expect(status).toHaveText('Unread'); await expect(index).toContainText('Unread');
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' });
  await more.click();
  await page.screenshot({ path: testInfo.outputPath('mail-actions-phone-dark.png'), fullPage: true });
  await article.getByRole('button', { name: 'Star email', exact: true }).click();
  await expect(status).toHaveText('Unread · Starred');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await page.locator('[data-collection-record="mail-1"]').click();
  await expect(status).toHaveText('Unread · Starred');
  await more.click(); await article.getByRole('button', { name: 'Remove star', exact: true }).click();
  await expect(status).toHaveText('Unread');
  const actions = await page.evaluate(() => window.__mailCompose.stateChanges);
  expect(actions.map(input => input.change)).toEqual([{ kind: 'read', value: true }, { kind: 'read', value: false },
    { kind: 'star', value: true }, { kind: 'star', value: false }]);
  expect(actions.every(input => input.slug === 'work' && input.record_id === 'mail-1'
    && input.conversation?.incarnation === 'work-v1')).toBe(true);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('mail triage holds navigation and duplicate actions until the provider confirms', async ({ page }) => {
  await boot(page, { thread: true, triage: 'writable' });
  const article = page.getByRole('article', { name: 'Email message' });
  await page.evaluate(() => window.__mailCompose.holdState());
  await article.getByRole('button', { name: 'More', exact: true }).click();
  await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await expect(article).toContainText('Updating email…');
  await expect(article.getByLabel('Email status', { exact: true })).toHaveText('Unread');
  await article.getByRole('button', { name: 'More', exact: true }).click({ force: true });
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(article).toBeVisible();
  expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(1);
  await page.evaluate(() => window.__mailCompose.releaseState());
  await expect(article.getByLabel('Email status', { exact: true })).toHaveText('Read');
});

test('mail triage requires a successful check after a lost response and reconciles the conversation', async ({ page }) => {
  await boot(page, { thread: true, triage: 'writable' });
  const article = page.getByRole('article', { name: 'Email message' });
  const more = article.getByRole('button', { name: 'More', exact: true });
  await page.evaluate(() => window.__mailCompose.loseStateResponse());
  await more.click(); await article.getByRole('button', { name: 'Star email', exact: true }).click();
  await expect(article.getByRole('alert')).toContainText('Refresh this email before trying another change.');
  await more.click(); await expect(article.getByRole('button', { name: 'Star email', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__mailCompose.failStateRead(true));
  await openMailActions(page); await article.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(article.getByRole('button', { name: 'Star email', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__mailCompose.failStateRead(false));
  await openMailActions(page); await article.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(article.getByRole('button', { name: 'Remove star', exact: true })).toBeEnabled();
  await openThreadMessages(page);
  await expect(page.getByRole('navigation', { name: 'Messages in this conversation' }).locator('[data-mail-record="mail-1"]')).toContainText('Starred');
  expect(await page.evaluate(() => window.__mailCompose.stateChanges.length)).toBe(1);
});

test('mail triage checks keep the mailbox list current when conversation history is unavailable', async ({ page }) => {
  await boot(page, { sending: false, historyFails: true, triage: 'writable' });
  const article = page.getByRole('article', { name: 'Email message' });
  const status = article.getByLabel('Email status', { exact: true });
  const more = article.getByRole('button', { name: 'More', exact: true });
  await more.click(); await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await expect(article).toContainText('Marked as read.');
  await page.evaluate(() => window.__mailCompose.setRemoteFlags('mail-1', { is_read: false, is_flagged: false }));
  await openMailActions(page); await article.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(status).toHaveText('Unread');
  await expect(article).not.toContainText('Marked as read.');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.locator('[data-collection-record="mail-1"] .col-explorer-mail-status')).toContainText('Unread');
  await page.locator('[data-collection-record="mail-1"]').click();
  await expect(article).not.toContainText('Marked as read.');
  await page.evaluate(() => window.__mailCompose.loseStateResponse());
  await more.click(); await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await expect(article.getByRole('alert')).toContainText('Refresh this email');
  await expect(status).toHaveText('Last confirmed: Unread');
  await openMailActions(page); await article.getByRole('button', { name: 'Refresh email', exact: true }).click();
  await expect(status).toHaveText('Read');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(page.locator('[data-collection-record="mail-1"] .col-explorer-mail-status')).not.toContainText('Unread');
});

test('mail triage explains a read-only mailbox without offering an executable action', async ({ page }) => {
  await boot(page, { triage: 'read_only' });
  const article = page.getByRole('article', { name: 'Email message' });
  await article.getByRole('button', { name: 'More', exact: true }).click();
  await expect(article.getByRole('button', { name: 'Mark as read', exact: true })).toBeDisabled();
  await expect(article.getByRole('button', { name: 'Star email', exact: true })).toBeDisabled();
  await expect(article.getByRole('group', { name: 'Email actions' })).toContainText('This mailbox is read-only.');
  expect(await page.evaluate(() => window.__mailCompose.stateChanges)).toEqual([]);
});

const recoveries = (page: Page) => page.locator('[data-mail-compose-recoveries]');
const recoveryEntries = (page: Page) => page.evaluate(() => Object.keys(sessionStorage)
  .filter(key => key.startsWith('recued.mail.compose-recovery.v1:'))
  .flatMap(key => JSON.parse(sessionStorage.getItem(key)!) as MailRecoveryEntry[]));
const reopenMail = async (page: Page, reload = false): Promise<void> => {
  if (reload) {
    const accept = (prompt: import('@playwright/test').Dialog) => { void prompt.accept(); };
    page.on('dialog', accept);
    await page.reload();
    page.off('dialog', accept);
    await page.waitForFunction(() => window.__app?.ready === true);
  }
  await page.evaluate(() => { window.confirm = () => true; window.__app.setHash('#mail'); });
  await expect(recoveries(page).getByRole('heading', { name: 'Unfinished messages in this tab' })).toBeVisible();
};

test('recovery restores incomplete reply fields, instructions, attachments and RFC context after reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { group: true, durableProfile: true });
  await openMailActions(page); await page.getByRole('button', { name: 'Reply all', exact: true }).click();
  await page.locator('[data-form-array-item="to"]').first().fill('  unfinished@');
  await page.locator('[data-form-array-add="to"]').click();
  const copies = page.locator('[data-mail-compose-copy-recipients]');
  if (!(await copies.evaluate(node => (node as HTMLDetailsElement).open))) await copies.locator('summary').click();
  await page.locator('[data-form-array-add="bcc"]').click();
  await page.locator('[data-form-array-item="bcc"]').fill('private@');
  await field(page, 'subject').fill('Unfinished scope question');
  await field(page, 'body').fill('My reply 👋\nStill in progress.\n');
  await openMailAi(dialog(page)); await brief(page).fill('Ask about the revised scope.');
  await page.getByRole('button', { name: 'Attach a file', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Attach files', exact: true });
  await picker.getByRole('checkbox', { name: 'Scope notes.txt' }).check();
  await picker.getByRole('button', { name: 'Attach', exact: true }).click();
  await reopenMail(page, true);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Reply all', exact: true })).toBeVisible();
  await expect(field(page, 'body')).toBeFocused();
  await expect(field(page, 'subject')).toHaveValue('Unfinished scope question');
  await expect(field(page, 'body')).toHaveValue('My reply 👋\nStill in progress.\n');
  await expect(brief(page)).toHaveValue('Ask about the revised scope.');
  expect(await page.locator('[data-form-array-item="to"]').evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value)))
    .toEqual(['  unfinished@', 'colleague@example.test', '']);
  await expect(page.locator('[data-form-array-item="cc"]')).toHaveValue('copy@example.test');
  await expect(page.locator('[data-form-array-item="bcc"]')).toHaveValue('private@');
  await expect(dialog(page)).toContainText('Scope notes.txt');
  await expect(page.locator('[data-action="select-mail-compose-sender"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.locator('[data-form-array-item="to"]').first().fill('desk@example.test');
  await page.locator('[data-form-array-item="bcc"]').fill('private@example.test');
  await openMailAi(dialog(page));
  await page.getByRole('button', { name: 'Revise with AI', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
  expect(await page.evaluate(() => window.__mailCompose.executions[0]!.config.original_body)).toContain('Can you confirm the delivery date?');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__mailCompose.executions.at(-1)?.config)).toMatchObject({
    sender_mail_instance: 'work', in_reply_to: '<request@example.test>', references: ['<root@example.test>', '<request@example.test>'],
    attachments: ['file:' + '1'.repeat(32)], to: ['desk@example.test', 'colleague@example.test'], bcc: ['private@example.test'],
  });
  await expect(recoveries(page)).toContainText('Waiting for your approval');
  await recoveries(page).getByRole('button', { name: 'View submitted message', exact: true }).click();
  await expect(field(page, 'body')).toBeDisabled();
});

test('recovery preserves native typing undo, survives leaving Mail, and respects explicit discard', async ({ page }) => {
  await boot(page, { durableProfile: true });
  await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await field(page, 'body').focus(); await field(page, 'body').press('x');
  await expect.poll(async () => (await recoveryEntries(page))[0]?.dialog.values.body).toBe('x');
  await expect(field(page, 'body')).toBeFocused();
  await field(page, 'body').press('ControlOrMeta+z'); await expect(field(page, 'body')).toHaveValue('');
  await field(page, 'body').fill('Before');
  await page.evaluate(() => { window.confirm = () => true; window.__app.setHash('#chat'); });
  await reopenMail(page);
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Before');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Before');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0); expect(await recoveryEntries(page)).toEqual([]);
});

test('recovery rechecks the original mailbox account instead of choosing another available sender', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('For my original account.');
  await reopenMail(page);
  await page.evaluate(() => window.__mailCompose.setSenderMailbox('replacement@example.test'));
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(recoveries(page).getByRole('alert')).toContainText('Reconnect the original mailbox');
  await expect(recoveries(page).getByRole('button', { name: 'Restore message', exact: true })).toBeFocused();
  await expect(dialog(page)).toHaveCount(0); expect(await recoveryEntries(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.evaluate(() => window.__mailCompose.setSenderMailbox('owner@example.test'));
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('For my original account.');
});

test('recovery after a reload during Send is readonly and cannot submit a second copy', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('One submitted copy.'); await page.evaluate(() => window.__mailCompose.holdSend());
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(async () => (await recoveryEntries(page))[0]?.status).toBe('pending');
  await reopenMail(page, true);
  await recoveries(page).getByRole('button', { name: 'View submitted message', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('One submitted copy.');
  await expect(field(page, 'body')).toBeDisabled(); await expect(brief(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  await expect(dialog(page)).toContainText('Send outcome not confirmed');
  await expect(dialog(page).getByRole('link', { name: 'Open Approvals' })).toHaveAttribute('href', '#approvals');
  await page.locator('[data-action="submit-mail-compose"]').dispatchEvent('click');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await recoveries(page).getByRole('button', { name: 'Discard recovery', exact: true }).click();
  await expect(recoveries(page).getByRole('button', { name: 'Keep recovery', exact: true })).toBeFocused();
  await expect(recoveries(page)).toContainText('does not cancel any submitted mail run');
  await recoveries(page).getByRole('button', { name: 'Keep recovery', exact: true }).click();
  await expect(recoveries(page).getByRole('button', { name: 'Discard recovery', exact: true })).toBeFocused();
  expect(await recoveryEntries(page)).toHaveLength(1);
  await recoveries(page).getByRole('button', { name: 'Discard recovery', exact: true }).click();
  await recoveries(page).getByRole('button', { name: 'Remove recovery copy', exact: true }).click();
  expect(await recoveryEntries(page)).toEqual([]);
  await expect(page.getByRole('button', { name: 'New mail', exact: true })).toBeFocused();
});

for (const response of ['lost', 'incomplete'] as const) {
  test(`recovery locks a ${response} send response until the owner checks its outcome`, async ({ page }) => {
    await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
    await field(page, 'body').fill('Outcome must be checked.'); await page.evaluate(value => window.__mailCompose.setSendOutcome(value), response);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await expect(dialog(page)).toContainText('Send outcome not confirmed');
    await page.locator('[data-action="submit-mail-compose"]').dispatchEvent('click');
    expect(await page.evaluate(() => window.__mailCompose.executions.length)).toBe(1);
    await reopenMail(page, true);
    await recoveries(page).getByRole('button', { name: 'View submitted message', exact: true }).click();
    await expect(field(page, 'body')).toBeDisabled();
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });
}

test('recovery settles a late accepted send after leaving Data without removing a newer draft', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Earlier send.');
  await page.evaluate(() => { window.__mailCompose.setSendOutcome('sent'); window.__mailCompose.holdSend(); });
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(async () => (await recoveryEntries(page))[0]?.status).toBe('pending');
  await reopenMail(page);
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await field(page, 'body').fill('A different unfinished message.');
  await expect.poll(async () => (await recoveryEntries(page)).length).toBe(2);
  await page.evaluate(() => window.__mailCompose.releaseSend());
  await expect.poll(async () => (await recoveryEntries(page)).length).toBe(1);
  expect((await recoveryEntries(page))[0]?.dialog.values.body).toBe('A different unfinished message.');
  expect(await page.evaluate(() => window.__mailCompose.executions.length)).toBe(1);
});

test('recovery copies edits to a new draft when the saved revision changed elsewhere', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('First saved version.'); await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  await field(page, 'body').fill('My newer unfinished version.'); await reopenMail(page);
  await page.evaluate(() => window.__mailCompose.reviseSaved());
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('My newer unfinished version.');
  await expect(dialog(page)).toContainText('opened as a new draft');
  expect(await page.evaluate(() => window.__mailCompose.saved()?.content.body)).toBe('A newer server edit.');
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
  expect(await page.evaluate(() => window.__app.rpcCallCount('mail.drafts.update'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('mail.drafts.create'))).toBe(2);
});

test('recovery also keeps unfinished mail created from Chat', async ({ page }) => {
  await boot(page, { durableProfile: true });
  await page.goto(`${HARNESS_URL}?recipes=installed&server_profiles=multiple&chat=session#chat/session/chat_1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await field(page, 'body').fill('Started from Chat.'); await openMailAi(dialog(page)); await brief(page).fill('An unfinished Chat instruction.');
  await reopenMail(page, true);
  await recoveries(page).getByRole('button', { name: 'Restore message', exact: true }).click();
  await expect(field(page, 'body')).toHaveValue('Started from Chat.');
  await expect(brief(page)).toHaveValue('An unfinished Chat instruction.');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('recovery reports blocked storage, keeps typed work and prevents an untracked send', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await field(page, 'body').fill('Preserve these exact edits.');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('recued.mail.compose-recovery.v1:')) throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
    window.dispatchEvent(new Event('pagehide'));
  });
  await expect(dialog(page)).toContainText('Latest edits could not be kept in this tab');
  await expect(field(page, 'body')).toHaveValue('Preserve these exact edits.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('send status could not be kept');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await expect(field(page, 'body')).toHaveValue('Preserve these exact edits.');
  await expect(field(page, 'body')).toBeEnabled();
});

test('recovery binds a new message to its chosen account and permits an explicit From change', async ({ page }) => {
  await boot(page, { durableProfile: true }); await page.evaluate(() => window.__app.setHash('#mail'));
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  await page.locator('[data-form-array-add="to"]').click();
  await page.locator('[data-form-array-item="to"]').fill('lead@example.test');
  await field(page, 'subject').fill('Account choice'); await field(page, 'body').fill('My chosen sender matters.');
  await page.evaluate(() => window.__mailCompose.setSenderMailbox('replacement@example.test'));
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page).getByRole('alert')).toContainText('mailbox changed');
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  await page.locator('[data-action="select-mail-compose-sender"]').selectOption('other');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__mailCompose.executions.at(-1)?.config.sender_mail_instance)).toBe('other');
});

const inboxRows = (page: Page) => page.locator('.col-explorer-mail-row');
const inboxIds = (page: Page) => inboxRows(page).evaluateAll(nodes => nodes.map(node => node.getAttribute('data-collection-record')));

test('Gmail Archive clears Inbox and Move to Inbox restores the same linked message', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, { inbox: true, triage: 'writable', archive: true });
  const view = page.getByRole('combobox', { name: 'Mailbox view', exact: true });
  const row = page.locator('[data-collection-record="mail-65"]');
  const back = page.getByRole('button', { name: '← Back', exact: true });
  const article = page.getByRole('article', { name: 'Email message' });
  const more = article.getByRole('button', { name: 'More', exact: true });
  await view.selectOption({ label: 'Inbox' });
  await row.click();
  await expect(article).toContainText('Update from message 65.');
  await expect(page).toHaveURL(/mail-65/);
  const link = await page.evaluate(() => location.hash);
  await more.click();
  await article.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(article.getByRole('status').filter({ hasText: /^Archived\.$/ })).toBeVisible();
  expect(await page.evaluate(() => location.hash)).toBe(link);
  await back.click();
  await expect(view).toHaveValue('INBOX');
  await expect(row).toHaveCount(0);
  await view.selectOption({ label: 'All saved mail' });
  await expect(row).toBeVisible();

  await page.evaluate(hash => window.__app.setHash(hash), link);
  await expect(article).toContainText('Update from message 65.');
  await more.click();
  await article.getByRole('button', { name: 'Move to Inbox', exact: true }).click();
  await expect(article.getByRole('status').filter({ hasText: /^Moved to Inbox\.$/ })).toBeVisible();
  await back.click();
  await view.selectOption({ label: 'Inbox' });
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(({ record_id, change }) => ({ record_id, change })))).toEqual([
    { record_id: 'mail-65', change: { kind: 'inbox', value: false } },
    { record_id: 'mail-65', change: { kind: 'inbox', value: true } },
  ]);
});

test('inbox filters combine on the server, show stars, and reset to all saved messages on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 }); await boot(page, { inbox: true, triage: 'writable' });
  await expect(inboxRows(page).nth(1)).toBeInViewport({ ratio: 1 });
  await mailFilters(page).click();
  await page.getByLabel('Message status', { exact: true }).selectOption('unread');
  await page.getByLabel('Mail direction', { exact: true }).selectOption('received');
  await page.getByRole('checkbox', { name: 'Has attachments', exact: true }).check();
  await expect(inboxRows(page)).toHaveCount(9);
  expect(await inboxIds(page)).toEqual(['mail-64', 'mail-56', 'mail-52', 'mail-44', 'mail-32', 'mail-28', 'mail-16', 'mail-8', 'mail-4']);
  expect(await page.evaluate(() => window.__mailInbox.requests.at(-1))).toMatchObject({ platform: 'mail', slug: 'work',
    filters: { is_read: false, direction: 'inbound', has_attachments: true }, limit: 31 });
  await page.getByLabel('Message status', { exact: true }).selectOption('starred');
  await page.getByLabel('Mail direction', { exact: true }).selectOption('sent');
  await expect(inboxRows(page)).toHaveCount(0); await expect(page.locator('.col-explorer-empty')).toContainText('No saved messages match these filters');
  await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
  await expect(inboxRows(page)).toHaveCount(30); await expect(page.getByRole('checkbox', { name: 'Has attachments', exact: true })).not.toBeChecked();
  await page.getByLabel('Message status', { exact: true }).selectOption('starred');
  await expect(inboxRows(page)).toHaveCount(9); await expect(inboxRows(page).first()).toContainText('Starred');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
});

test('inbox paging crosses timestamp ties, retries the same failed page and blocks duplicate loads', async ({ page }) => {
  await boot(page, { inbox: true });
  const initial = await inboxIds(page), boundary = initial.at(-1);
  await page.evaluate(() => { window.__mailInbox.holdNext(); window.__mailInbox.failNext(); });
  await page.getByRole('button', { name: 'Load more messages', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__mailInbox.pending())).toBe(true);
  const pendingCount = await page.evaluate(() => window.__mailInbox.requests.length);
  await page.locator('[data-recued-data-action="mail-inbox-more"]').dispatchEvent('click');
  expect(await page.evaluate(() => window.__mailInbox.requests.length)).toBe(pendingCount);
  await page.evaluate(() => window.__mailInbox.release());
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable'); expect(await inboxIds(page)).toEqual(initial);
  await expect(page.getByRole('button', { name: 'Retry messages', exact: true })).toBeFocused();
  const failed = await page.evaluate(() => window.__mailInbox.requests.at(-1)); expect(failed?.before?.record_id).toBe(boundary);
  await page.getByRole('button', { name: 'Retry messages', exact: true }).click();
  await expect(inboxRows(page)).toHaveCount(60); expect(await page.evaluate(() => window.__mailInbox.requests.at(-1))).toEqual(failed);
  await page.getByRole('button', { name: 'Load more messages', exact: true }).click();
  await expect(inboxRows(page)).toHaveCount(65); await expect(page.getByRole('button', { name: 'Load more messages', exact: true })).toHaveCount(0);
  const ids = await inboxIds(page); expect(new Set(ids).size).toBe(65);
  expect([...ids].sort()).toEqual(Array.from({ length: 65 }, (_, index) => `mail-${index + 1}`).sort());
});

test('inbox return keeps filters, loaded pages, scroll and focus through Back and browser history', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 }); await boot(page, { inbox: true, triage: 'writable' });
  await mailFilters(page).click();
  await page.getByLabel('Message status', { exact: true }).selectOption('unread');
  await mailFilters(page).click();
  await expect(inboxRows(page)).toHaveCount(30); await page.getByRole('button', { name: 'Load more messages', exact: true }).click();
  await expect(inboxRows(page)).toHaveCount(44);
  const row = page.locator('[data-collection-record="mail-7"]'), scroll = page.locator('[data-recued-webclient-content]');
  await row.scrollIntoViewIfNeeded(); const position = await scroll.evaluate(node => node.scrollTop); expect(position).toBeGreaterThan(0);
  await row.click(); await expect(page.getByRole('article', { name: 'Email message' })).toContainText('Update from message 7');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(row).toBeFocused(); await expect(inboxRows(page)).toHaveCount(44);
  await expect(mailFilters(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.mail-inbox-applied')).toHaveText('Unread');
  await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
  expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
  await row.click(); await expect(page.getByRole('article', { name: 'Email message' })).toBeVisible();
  await page.goBack(); await expect(row).toBeFocused(); await expect(inboxRows(page)).toHaveCount(44);
  expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
  await page.goForward(); await expect(page.getByRole('article', { name: 'Email message' })).toBeVisible();
  await page.goBack(); await expect(row).toBeFocused(); await expect(inboxRows(page)).toHaveCount(44);
  await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
  expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
});

test('inbox returning after marking a message read removes it from Unread and focuses the next result', async ({ page }) => {
  await boot(page, { inbox: true, triage: 'writable' });
  await mailFilters(page).click();
  await page.getByLabel('Message status', { exact: true }).selectOption('unread');
  await page.getByLabel('Mail direction', { exact: true }).selectOption('received');
  await page.getByRole('checkbox', { name: 'Has attachments', exact: true }).check(); await expect(inboxRows(page)).toHaveCount(9);
  await page.locator('[data-collection-record="mail-64"]').click();
  const article = page.getByRole('article', { name: 'Email message' });
  await article.getByRole('button', { name: 'More', exact: true }).click();
  await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
  await expect(article.getByLabel('Email status', { exact: true })).toHaveText('Read');
  await page.getByRole('button', { name: '← Back', exact: true }).click();
  await expect(inboxRows(page)).toHaveCount(8); await expect(page.locator('[data-collection-record="mail-64"]')).toHaveCount(0);
  await expect(page.locator('[data-collection-record="mail-56"]')).toBeFocused();
  await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
  expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(change => change.change))).toEqual([{ kind: 'read', value: true }]);
});

test('inbox retires old filter and mailbox reads while keeping each mailbox’s own filters', async ({ page }) => {
  await boot(page, { inbox: true }); await page.evaluate(() => window.__mailInbox.holdNext());
  await mailFilters(page).click();
  await page.getByLabel('Message status', { exact: true }).selectOption('unread');
  await expect.poll(() => page.evaluate(() => window.__mailInbox.pending())).toBe(true);
  await page.getByLabel('Message status', { exact: true }).selectOption('starred'); await expect(inboxRows(page)).toHaveCount(9);
  await page.evaluate(() => window.__mailInbox.release()); await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('starred');
  await expect(inboxRows(page)).toHaveCount(9);
  await page.evaluate(() => window.__mailInbox.holdNext());
  await page.getByLabel('Mail direction', { exact: true }).selectOption('sent');
  await expect.poll(() => page.evaluate(() => window.__mailInbox.pending())).toBe(true);
  await page.locator('[data-collection-slug="other"]').click(); await expect(inboxRows(page)).toHaveCount(30);
  await page.evaluate(() => window.__mailInbox.release());
  await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('all');
  await page.locator('[data-collection-slug="work"]').click();
  await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('starred');
  await expect(page.getByLabel('Mail direction', { exact: true })).toHaveValue('sent');
  expect(await inboxIds(page)).toEqual(['mail-35']);
});

test('inbox rejects a server that ignores paging and retains the confirmed page', async ({ page }) => {
  await boot(page, { inbox: true }); const before = await inboxIds(page);
  await page.evaluate(() => window.__mailInbox.ignorePaging()); await page.getByRole('button', { name: 'Load more messages', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('page did not advance'); expect(await inboxIds(page)).toEqual(before);
  expect(await page.evaluate(() => window.__mailInbox.requests.length)).toBe(2);
});

test.describe('Mail reader navigation', () => {
  const readingInbox = (page: Page) => page.getByRole('complementary', { name: 'Inbox messages', exact: true });
  const navigation = (page: Page) => page.getByRole('navigation', { name: 'Browse inbox emails', exact: true });
  const next = (page: Page) => navigation(page).getByRole('button', { name: 'Next email', exact: true });
  const previous = (page: Page) => navigation(page).getByRole('button', { name: 'Previous email', exact: true });
  const opened = async (page: Page, id: string) => {
    await expect(page.getByRole('heading', { name: `Inbox message ${id.slice(5)}`, exact: true })).toBeVisible();
    await expect(page.getByRole('article', { name: 'Email message', exact: true })).toHaveAttribute('aria-busy', 'false');
  };
  const filtered = async (page: Page) => {
    await mailFilters(page).click();
    await page.getByLabel('Message status', { exact: true }).selectOption('unread');
    await page.getByLabel('Mail direction', { exact: true }).selectOption('received');
    await page.getByRole('checkbox', { name: 'Has attachments', exact: true }).check();
    await expect(inboxRows(page)).toHaveCount(9);
  };

  test('switches directly between filtered messages while keeping the desktop inbox in place', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await boot(page, { inbox: true, triage: 'writable' });
    await filtered(page);
    const ids = await inboxIds(page), first = ids[0]!, later = ids[7]!;
    const origin = page.locator(`[data-collection-record="${first}"]`);
    const content = page.locator('[data-recued-webclient-content]');
    await origin.scrollIntoViewIfNeeded();
    const inboxPosition = await content.evaluate(node => node.scrollTop);
    await origin.press('Enter');
    await opened(page, first);

    const inbox = readingInbox(page);
    await expect(inbox.getByRole('heading')).toHaveText('Inbox work');
    await expect(inbox).toContainText('Unread · Received · Has attachments');
    await expect(inbox.locator('[data-collection-record]')).toHaveCount(ids.length);
    const selected = inbox.locator(`[data-collection-record="${first}"]`);
    await expect(selected).toHaveAttribute('aria-current', 'true');
    await expect(inbox.locator('[data-collection-record][tabindex="0"]')).toHaveCount(1);
    const target = inbox.locator(`[data-collection-record="${later}"]`);
    const scroll = inbox.locator('[data-mail-reader-inbox-scroll]');
    await selected.press('End');
    await page.keyboard.press('ArrowUp');
    await expect(target).toBeFocused();
    const position = await scroll.evaluate(node => node.scrollTop);
    expect(position).toBeGreaterThan(0);
    await page.keyboard.press('Enter');
    await opened(page, later);
    await expect(page).toHaveURL(new RegExp(`#data/mail/record/work/${later}$`));
    await expect(target).toHaveAttribute('aria-current', 'true');
    await expect(target).toBeFocused();
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);

    await page.setViewportSize({ width: 1279, height: 800 });
    await expect(inbox).toHaveCount(0);
    await expect(next(page)).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(target).toHaveAttribute('aria-current', 'true');
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);

    await page.goBack();
    await expect(origin).toBeFocused();
    expect(await inboxIds(page)).toEqual(ids);
    expect(await content.evaluate(node => node.scrollTop)).toBe(inboxPosition);
    await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
    await page.goForward();
    await opened(page, later);
    await expect(inbox).toHaveCount(0);
  });

  test('steps through the filtered inbox from the keyboard and returns to the same list position', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, { inbox: true, triage: 'writable' }); await filtered(page);
    const ids = await inboxIds(page), anchor = ids[3]!;
    const row = page.locator(`[data-collection-record="${anchor}"]`), scroll = page.locator('[data-recued-webclient-content]');
    await row.scrollIntoViewIfNeeded(); const position = await scroll.evaluate(node => node.scrollTop);
    await row.click(); await opened(page, anchor);
    await next(page).focus(); await next(page).press('Enter'); await opened(page, ids[4]!);
    await expect(next(page)).toBeFocused();
    await previous(page).press('Enter'); await opened(page, anchor); await expect(previous(page)).toBeFocused();
    expect(await page.evaluate(() => window.__mailCompose.reads.at(-1)?.record_id)).toBe(anchor);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ animations: 'disabled', path: testInfo.outputPath('mail-reader-navigation-phone-dark.png') });

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.goBack();
    await expect(row).toBeFocused(); expect(await inboxIds(page)).toEqual(ids);
    expect(await scroll.evaluate(node => node.scrollTop)).toBe(position);
    await expect(page.getByLabel('Message status', { exact: true })).toHaveValue('unread');
    await expect(page.getByLabel('Mail direction', { exact: true })).toHaveValue('received');
    await expect(page.getByRole('checkbox', { name: 'Has attachments', exact: true })).toBeChecked();
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
    expect(await page.evaluate(() => window.__mailCompose.stateChanges)).toEqual([]);
  });

  test('loads the next inbox page once, retries a failed cursor, and keeps loaded pages on return', async ({ page }) => {
    await boot(page, { inbox: true });
    await page.locator('[data-collection-record="mail-36"]').click(); await opened(page, 'mail-36');
    await page.evaluate(() => { window.__mailInbox.holdNext(); window.__mailInbox.failNext(); });
    await next(page).click(); await expect.poll(() => page.evaluate(() => window.__mailInbox.pending())).toBe(true);
    await expect(next(page)).toHaveAttribute('aria-disabled', 'true');
    const count = await page.evaluate(() => window.__mailInbox.requests.length);
    await next(page).dispatchEvent('click'); expect(await page.evaluate(() => window.__mailInbox.requests.length)).toBe(count);
    await page.evaluate(() => window.__mailInbox.release());
    await expect(navigation(page).getByRole('alert')).toContainText('temporarily unavailable'); await opened(page, 'mail-36');
    const failed = await page.evaluate(() => window.__mailInbox.requests.at(-1));
    expect(failed?.before?.record_id).toBe('mail-36');
    await next(page).click(); await opened(page, 'mail-35'); await expect(next(page)).toBeFocused();
    expect(await page.evaluate(() => window.__mailInbox.requests.at(-1))).toEqual(failed);
    await expect(readingInbox(page).locator('[data-collection-record]')).toHaveCount(60);
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(inboxRows(page)).toHaveCount(60); await expect(page.locator('[data-collection-record="mail-36"]')).toBeFocused();
  });

  test('keeps navigating after the current email leaves Unread and holds navigation during a status write', async ({ page }) => {
    await boot(page, { inbox: true, triage: 'writable' }); await filtered(page);
    await page.locator('[data-collection-record="mail-64"]').click(); await opened(page, 'mail-64');
    await page.evaluate(() => window.__mailCompose.holdState());
    const article = page.getByRole('article', { name: 'Email message', exact: true });
    await article.getByRole('button', { name: 'More', exact: true }).click();
    await article.getByRole('button', { name: 'Mark as read', exact: true }).click();
    await expect(next(page)).toHaveAttribute('aria-disabled', 'true');
    await next(page).dispatchEvent('click'); await opened(page, 'mail-64');
    await page.evaluate(() => window.__mailCompose.releaseState());
    await expect(article.getByLabel('Email status', { exact: true })).toHaveText('Read');
    await expect(readingInbox(page).getByRole('status')).toHaveText('The open message is outside this inbox view.');
    await expect(readingInbox(page).locator('[data-collection-record="mail-64"]')).toHaveCount(0);
    await next(page).click(); await opened(page, 'mail-56');
    await previous(page).click(); await opened(page, 'mail-64');
    await next(page).click(); await opened(page, 'mail-56');
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await expect(inboxRows(page)).toHaveCount(8); await expect(page.locator('[data-collection-record="mail-56"]')).toBeFocused();
    expect(await page.evaluate(() => window.__mailCompose.stateChanges.map(change => change.change))).toEqual([{ kind: 'read', value: true }]);
  });

  test('keeps an unfinished reply and its source email until the owner closes the draft', async ({ page }) => {
    await boot(page, { inbox: true });
    await page.locator('[data-collection-record="mail-64"]').click(); await opened(page, 'mail-64');
    await page.getByRole('article', { name: 'Email message', exact: true }).getByRole('button', { name: 'Reply', exact: true }).click();
    await field(page, 'body').fill('Keep this unfinished reply.');
    // The modal owns pointer/keyboard input; the route also guards a dispatched navigation action.
    await next(page).dispatchEvent('click');
    await readingInbox(page).locator('[data-collection-record="mail-63"]').dispatchEvent('click');
    await expect(field(page, 'body')).toHaveValue('Keep this unfinished reply.'); await opened(page, 'mail-64');
    await dialog(page).getByRole('button', { name: 'Close', exact: true }).click();
    await dialog(page).getByRole('button', { name: 'Discard draft', exact: true }).click();
    await next(page).click(); await opened(page, 'mail-63');
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('retires an in-flight next page when returning to the list and choosing another mailbox', async ({ page }) => {
    await boot(page, { inbox: true });
    await page.locator('[data-collection-record="mail-36"]').click(); await opened(page, 'mail-36');
    await page.evaluate(() => window.__mailInbox.holdNext()); await next(page).click();
    await expect.poll(() => page.evaluate(() => window.__mailInbox.pending())).toBe(true);
    await page.getByRole('button', { name: '← Back', exact: true }).click();
    await page.locator('[data-collection-slug="other"]').click(); await expect(inboxRows(page)).toHaveCount(30);
    await page.evaluate(() => window.__mailInbox.release());
    await expect(navigation(page)).toHaveCount(0); await expect(inboxRows(page)).toHaveCount(30);
    await expect(page.locator('[data-collection-slug="other"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('article', { name: 'Email message', exact: true })).toHaveCount(0);
  });

  test('respects the sphere filter over loaded rows and leaves direct email links outside an inbox visit', async ({ page }) => {
    await boot(page, { inbox: true });
    await page.evaluate(() => {
      const fixture = window as Window & { __connectionsFixture?: (method: string, args: unknown) => Promise<unknown> };
      const original = fixture.__connectionsFixture;
      fixture.__connectionsFixture = async (method, raw) => {
        if (method === 'yours.spheres') {
          const refs = (raw as { refs: { collection: string; id: string }[] }).refs;
          return { result: { placements: refs.map(ref => ({ ref, sphere: Number(ref.id.split('mail-')[1]) % 2 ? 'professional' : 'personal', origin: 'manual' })) } };
        }
        return original?.(method, raw);
      };
    });
    await mailFilters(page).click();
    const sphere = page.getByLabel('Data sphere', { exact: true });
    await sphere.selectOption('professional');
    await expect(inboxRows(page)).toHaveCount(15);
    await sphere.press('Escape');
    await expect(mailFilters(page)).toBeFocused();
    await expect(page.locator('.mail-inbox-applied')).toHaveText('Work');
    await page.locator('[data-collection-record="mail-37"]').click(); await opened(page, 'mail-37');
    await expect(next(page)).toBeDisabled();
    await previous(page).click(); await opened(page, 'mail-39');
    expect(await page.evaluate(() => window.__mailInbox.requests.length)).toBe(1);
    await page.reload(); await page.waitForFunction(() => window.__app?.ready === true);
    await opened(page, 'mail-39'); await expect(navigation(page)).toHaveCount(0);
  });
});

declare global { interface Window { __mailInbox: {
  requests: CollectionListQuery[]; failNext(): void; holdNext(): void; pending(): boolean; release(): void; ignorePaging(): void;
} } }

declare global { interface Window { __mailCompose: {
  executions: Array<{ recipe_id: string; config: Record<string, unknown> }>;
  modelDrafts: Array<{ model_slot: string; config: Record<string, unknown> }>;
  setSending(value: boolean): void; holdAI(): void; releaseAI(): void; failAI(): void; saved(): MailDraft | null;
  setGroup(value: boolean): void; setCopyRecipient(value: string): void; setReplyMailbox(value: string): void;
  setSenderMailbox(value: string): void;
  setSendOutcome(value: 'held' | 'sent' | 'lost' | 'incomplete'): void; reviseSaved(): void;
  setForwarding(value: boolean): void; setPartialBody(value: boolean): void;
  setOriginalBody(value: string): void; setOriginalMissing(value: boolean): void; setOriginalAttachments(value: boolean): void;
  holdSend(): void; releaseSend(): void;
  holdMailbox(): void; mailboxPending(): boolean; mailboxReplies(): number; releaseMailbox(): void;
  reads: Array<{ record_id: string; conversation?: unknown; rfc_message_id?: string; slug?: string }>;
  stateChanges: MailMessageStateChange[];
  setMessageAccess(id: string, value: { mark: boolean; star: boolean }): void;
  setMessageIdentity(id: string, value: string): void;
  setRemoteFlags(id: string, value: { is_read: boolean; is_flagged: boolean }): void;
  failStateRead(value: boolean): void; loseStateResponse(id?: string): void; holdState(): void; releaseState(): void;
  holdMessage(id: string): void; releaseMessage(id: string): void; failOlder(): void;
  receiveReply(id: string): void; failHistory(): void; recoverHistory(): void; holdConversation(): void; releaseConversation(): void;
} } }

declare global { interface Window { __mailAttachments: {
  reads: string[]; previewReads: string[]; holdNext(): void; pending(): boolean; release(): void;
  fail(value: boolean): void; rename(): void; replaceMailbox(): void;
  versionRequests: MailAttachmentVersionRequest[]; renameDestination(): void; loseVersionReply(): void;
  conversationFileRequests: MailConversationAttachmentsRequest[];
} } }

test.describe('Keep and find unfinished mail', () => {
  const leave = (page: Page) => page.getByRole('alertdialog', { name: 'Keep this email for later?', exact: true });
  const later = (page: Page) => page.getByRole('button', { name: 'Keep draft for later', exact: true });
  const found = (page: Page) => page.getByRole('region', { name: 'Unfinished work search results', exact: true });
  const search = async (page: Page, query: string, type: 'all' | 'draft' = 'all') => {
    await page.evaluate(() => window.__app.setHash('#data/search'));
    const input = page.getByRole('searchbox', { name: 'Search everything', exact: true });
    await input.fill(query);
    if (type !== 'all') await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption(type);
    await expect(found(page)).toHaveAttribute('aria-busy', 'false');
    return input;
  };
  const result = (page: Page) => found(page).locator('[data-recovery-draft-key]');
  const releaseMailbox = async (page: Page) => {
    const replies = await page.evaluate(() => window.__mailCompose.mailboxReplies());
    await page.evaluate(() => window.__mailCompose.releaseMailbox());
    await expect.poll(() => page.evaluate(() => window.__mailCompose.mailboxReplies())).toBe(replies + 1);
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  };
  const newMail = async (page: Page, subject: string) => {
    await page.evaluate(() => window.__app.setHash('#mail')); await page.getByRole('button', { name: 'New mail', exact: true }).click();
    await field(page, 'subject').fill(subject); await page.locator('[data-form-array-add="to"]').click();
    await page.locator('[data-form-array-item="to"]').fill('alex@example.test');
    await field(page, 'body').fill('Kestrel unfinished body.');
  };
  const keep = async (page: Page) => {
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await later(page).click(); await expect(dialog(page)).toHaveCount(0);
  };
  const rewriteCopy = (page: Page, body: string) => page.evaluate(body => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith('recued.mail.compose-recovery.v1:'))!;
    const entries = JSON.parse(sessionStorage.getItem(key)!) as MailRecoveryEntry[];
    entries[0]!.dialog.values.body = body; sessionStorage.setItem(key, JSON.stringify(entries));
  }, body);

  test('keeps a reply with unfinished recipients, files, AI instructions and RFC context, traverses every leave choice and resumes from search', async ({ page }) => {
    await boot(page, { group: true, durableProfile: true }); await openMailActions(page); await page.getByRole('button', { name: 'Reply all', exact: true }).click();
    await page.locator('[data-form-array-item="to"]').first().fill('  unfinished@');
    await page.locator('[data-form-array-add="to"]').click();
    const copies = page.locator('[data-mail-compose-copy-recipients]');
    if (!(await copies.evaluate(node => (node as HTMLDetailsElement).open))) await copies.locator('summary').click();
    await page.locator('[data-form-array-add="bcc"]').click(); await page.locator('[data-form-array-item="bcc"]').fill('private@');
    await field(page, 'subject').fill('Kestrel reply'); await field(page, 'body').fill('Café 👋\nLatest reply notes.\n');
    await openMailAi(dialog(page)); await brief(page).fill('Kestrel AI instructions'); await page.getByRole('button', { name: 'Attach a file', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Attach files', exact: true });
    await picker.getByRole('checkbox', { name: 'Scope notes.txt' }).check(); await picker.getByRole('button', { name: 'Attach', exact: true }).click();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    const editing = leave(page).getByRole('button', { name: 'Keep editing', exact: true }), discard = leave(page).getByRole('button', { name: 'Discard draft', exact: true });
    await expect(editing).toBeFocused(); await page.keyboard.press('Tab'); await expect(later(page)).toBeFocused();
    await page.keyboard.press('Tab'); await expect(discard).toBeFocused(); await page.keyboard.press('Tab'); await expect(editing).toBeFocused();
    await page.keyboard.press('Shift+Tab'); await expect(discard).toBeFocused(); await page.keyboard.press('Escape'); await expect(brief(page)).toBeFocused();
    await keep(page); const entry = (await recoveryEntries(page))[0]!;
    expect(entry.dialog.values).toMatchObject({ to: ['  unfinished@', 'colleague@example.test', ''], cc: ['copy@example.test'], bcc: ['private@'],
      in_reply_to: '<request@example.test>', references: ['<root@example.test>', '<request@example.test>'], attachments: ['file:' + '1'.repeat(32)] });
    const input = await search(page, 'Kestrel AI instructions'); await result(page).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Reply all', exact: true })).toBeVisible(); await expect(field(page, 'body')).toHaveValue(entry.dialog.values.body);
    await expect(brief(page)).toHaveValue(entry.brief); await expect(dialog(page)).toContainText('Scope notes.txt');
    await expect(page.locator('[data-form-array-item="to"]').first()).toHaveValue('  unfinished@');
    await expect(page.locator('[data-form-array-item="bcc"]')).toHaveValue('private@'); expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
    await page.locator('[data-form-array-item="to"]').first().fill('desk@example.test'); await page.locator('[data-form-array-item="bcc"]').fill('private@example.test');
    await openMailAi(dialog(page));
  await page.getByRole('button', { name: 'Revise with AI', exact: true }).click(); await expect(field(page, 'body')).toHaveValue('I will review the revised scope before confirming a delivery date.');
    expect(await page.evaluate(() => window.__mailCompose.executions[0]?.config.original_body)).toContain('Can you confirm the delivery date?');
    await keep(page); await expect(input).toHaveValue('Kestrel AI instructions'); await expect(result(page)).toBeFocused();
  });

  test('keeps a new message on a phone, finds local and saved drafts together and preserves the saved revision while editing', async ({ page }, info) => {
    await boot(page, { durableProfile: true }); await newMail(page, 'Kestrel saved edits');
    await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(leave(page)).toBeVisible(); await page.screenshot({ path: info.outputPath('keep-mail-phone.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await later(page).click();
    await expect(dialog(page)).toHaveCount(0); await page.setViewportSize({ width: 1280, height: 900 });
    const input = await search(page, 'Kestrel'); await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('draft');
    await result(page).click(); await expect(field(page, 'subject')).toHaveValue('Kestrel saved edits');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
    await field(page, 'body').fill('Kestrel newer local edits.'); await keep(page);
    await expect(result(page)).toBeFocused(); const local = (await recoveryEntries(page))[0]!; expect(local.saved?.revision).toBe(1);
    await expect(page.getByRole('region', { name: 'Saved draft search results', exact: true })).toContainText('Kestrel saved edits');
    await result(page).click(); await expect(field(page, 'body')).toHaveValue('Kestrel newer local edits.');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click(); await expect(page.locator('[data-mail-draft-status]')).toContainText('Draft saved.');
    expect(await page.evaluate(() => window.__mailCompose.saved()?.revision)).toBe(2);
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await expect(input).toHaveValue('Kestrel'); expect(await recoveryEntries(page)).toEqual([]);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('keeps a forward with its quoted original and attachment warning without sending or copying original recipients', async ({ page }) => {
    await boot(page, { durableProfile: true, attachments: true }); await openMailActions(page); await page.getByRole('button', { name: 'Forward', exact: true }).click();
    await field(page, 'subject').fill('Kestrel forwarded context'); const body = await field(page, 'body').inputValue(); await keep(page);
    await search(page, 'Kestrel'); await result(page).click(); await expect(page.getByRole('dialog', { name: 'Forward', exact: true })).toBeVisible();
    await expect(field(page, 'body')).toHaveValue(body); await expect(dialog(page)).toContainText('Original attachments are not added automatically');
    await expect(page.locator('[data-form-array-item="to"]')).toHaveCount(0);
    const entry = (await recoveryEntries(page))[0]!; expect(entry.dialog.values.in_reply_to).toBeNull(); expect(entry.dialog.values.attachments).toEqual([]);
    expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('stays open after failed persistence or read-back and exposes unreadable mail recovery in search', async ({ page }) => {
    await page.addInitScript(() => {
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
      Storage.prototype.getItem = function(key) { if (key.startsWith('recued.mail.compose-recovery.v1:') && document.documentElement.dataset.mailReadBlocked === '1') throw new DOMException('Unavailable', 'SecurityError'); return get.call(this, key); };
      Storage.prototype.setItem = function(key, value) { if (key.startsWith('recued.mail.compose-recovery.v1:') && document.documentElement.dataset.mailWriteBlocked === '1') throw new DOMException('Full', 'QuotaExceededError'); set.call(this, key, value); };
    });
    await boot(page, { durableProfile: true }); await newMail(page, 'Kestrel blocked storage');
    await page.evaluate(() => { document.documentElement.dataset.mailWriteBlocked = '1'; }); await field(page, 'body').fill('Kestrel latest blocked details.');
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await later(page).click(); await expect(leave(page).getByRole('alert')).toContainText('could not be confirmed');
    await page.evaluate(() => { document.documentElement.dataset.mailWriteBlocked = '0'; }); await page.getByRole('button', { name: 'Keep editing', exact: true }).click();
    await expect(field(page, 'body')).toHaveValue('Kestrel latest blocked details.'); await expect(page.locator('[data-mail-compose-recovery-status]')).toHaveText('Changes kept in this tab.');
    await page.evaluate(() => { document.documentElement.dataset.mailReadBlocked = '1'; }); await page.getByRole('button', { name: 'Close', exact: true }).click(); await later(page).click();
    await expect(leave(page).getByRole('alert')).toContainText('could not be confirmed');
    await page.evaluate(() => { document.documentElement.dataset.mailReadBlocked = '0'; }); await later(page).click(); await expect(dialog(page)).toHaveCount(0);
    await page.evaluate(() => { document.documentElement.dataset.mailReadBlocked = '1'; }); await search(page, 'Kestrel', 'draft');
    await expect(found(page).getByRole('alert')).toContainText('Email recovery copies could not be read');
    await page.evaluate(() => { document.documentElement.dataset.mailReadBlocked = '0'; }); await found(page).getByRole('button', { name: 'Refresh drafts', exact: true }).click();
    await result(page).click(); await expect(field(page, 'body')).toHaveValue('Kestrel latest blocked details.'); expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  for (const outcome of ['held', 'lost'] as const) test(`reviews a ${outcome} send from search without permitting another submission`, async ({ page }) => {
    await boot(page, { durableProfile: true }); await newMail(page, 'Kestrel send status');
    await page.evaluate(outcome => window.__mailCompose.setSendOutcome(outcome), outcome); await page.getByRole('button', { name: 'Send', exact: true }).click();
    if (outcome === 'lost') { await expect(field(page, 'body')).toBeDisabled(); await page.getByRole('button', { name: 'Close', exact: true }).click(); }
    await expect(dialog(page)).toHaveCount(0); const before = await recoveryEntries(page);
    await search(page, 'Kestrel'); await expect(found(page)).toContainText(outcome === 'held' ? 'Waiting for your approval' : 'Send outcome not confirmed');
    await result(page).click(); await expect(field(page, 'body')).toBeDisabled(); await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
    await page.locator('[data-action="submit-mail-compose"]').evaluate(element => (element as HTMLElement).click());
    expect(await page.evaluate(() => window.__mailCompose.executions)).toHaveLength(1);
    await page.getByRole('button', { name: 'Close', exact: true }).click(); await expect(result(page)).toBeFocused(); expect(await recoveryEntries(page)).toEqual(before);
  });

  test('rejects changed recovery content and mailbox identity during a pending search open', async ({ page }) => {
    await boot(page, { durableProfile: true }); await newMail(page, 'Kestrel changing copy'); await keep(page); await search(page, 'Kestrel');
    await page.evaluate(() => window.__mailCompose.holdMailbox()); await result(page).click(); await expect.poll(() => page.evaluate(() => window.__mailCompose.mailboxPending())).toBe(true);
    await rewriteCopy(page, 'Kestrel newer same-timestamp text'); await releaseMailbox(page);
    await expect(found(page).getByRole('alert')).toContainText('recovery changed'); await expect(dialog(page)).toHaveCount(0);
    await found(page).getByRole('button', { name: 'Refresh drafts', exact: true }).click();
    await page.evaluate(() => window.__mailCompose.setSenderMailbox('replacement@example.test')); await result(page).click();
    await expect(found(page).getByRole('alert')).toContainText('Reconnect the original mailbox'); await expect(dialog(page)).toHaveCount(0);
    await page.evaluate(() => window.__mailCompose.setSenderMailbox('owner@example.test')); await found(page).getByRole('button', { name: 'Refresh drafts', exact: true }).click(); await result(page).click();
    await expect(field(page, 'body')).toHaveValue('Kestrel newer same-timestamp text'); expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });

  test('cancels an old open at a query or result-type change and protects a newer open from its late mailbox reply', async ({ page }) => {
    await boot(page, { durableProfile: true }); await newMail(page, 'Kestrel cancelled open'); await keep(page); const input = await search(page, 'Kestrel');
    await page.evaluate(() => window.__mailCompose.holdMailbox()); await result(page).click(); await expect.poll(() => page.evaluate(() => window.__mailCompose.mailboxPending())).toBe(true);
    await input.fill('No such unfinished mail'); await input.fill('Kestrel'); await expect(result(page)).toBeVisible();
    await result(page).click(); await expect(field(page, 'subject')).toHaveValue('Kestrel cancelled open'); await field(page, 'body').fill('Kestrel typed in the newer open');
    await releaseMailbox(page); await expect(field(page, 'body')).toHaveValue('Kestrel typed in the newer open'); await keep(page);
    await page.evaluate(() => window.__mailCompose.holdMailbox()); await result(page).click(); await expect.poll(() => page.evaluate(() => window.__mailCompose.mailboxPending())).toBe(true);
    await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('mail'); await releaseMailbox(page);
    await expect(dialog(page)).toHaveCount(0); await page.getByRole('combobox', { name: 'Result type', exact: true }).selectOption('draft');
    await result(page).click(); await expect(field(page, 'body')).toHaveValue('Kestrel typed in the newer open'); expect(await page.evaluate(() => window.__mailCompose.executions)).toEqual([]);
  });
});
