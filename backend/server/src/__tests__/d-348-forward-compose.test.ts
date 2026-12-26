/** D-348 slice 1 — `core.mail.forward-compose`: a recipe's forward is the app's
 *  Forward, whole or not at all. The original is checked at its mailbox the way
 *  the app checks it; what it writes is `deriveForwardValues`' subject and
 *  quotation under the recipe's note; and each refusal keeps what it is about, so
 *  an armed forward stops for a mailbox that cannot send and only reports an
 *  email it could not carry (`automation-failure-policy.ts`). */

import {
  classifyAutomationFailure, isMailReconciliationId, type CollectionRecord, type MailSendClaim, type MailSendClaimStatus,
} from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { CanonicalMessage } from '../collections/mail/provider.js';
import type { MailMessageAttachmentDeps } from '../collections/mail/message-attachments.js';
import { MAIL_MESSAGE_UNAVAILABLE, type MailMessageReadDeps } from '../collections/mail/message-read.js';
import type { CollectionRegistry } from '../collections/registry.js';
import {
  composeMailForward,
  FORWARD_FILES_MISSING_REASON,
  FORWARD_NOT_FOUND_REASON,
  type MailForwardDeps,
} from '../mail-recipe-reads.js';

const RECEIVED = Date.UTC(2026, 11, 18, 9, 30);

const fixture = (
  over: Partial<CanonicalMessage> = {},
  hot: Record<string, unknown> = {},
  where: { record_id: string; source_id: string } = { record_id: 'mail:1', source_id: 'uid-1@INBOX' },
) => {
  const record: CollectionRecord = {
    ...where, received_at: RECEIVED, modified_at: RECEIVED, size_bytes: 20,
    body_inline: 'Stored copy', hot_fields: {
      from: 'billing@vendor.example', to: ['owner@example.test'], cc: [], subject: 'Invoice 42',
      direction: 'inbound', rfc_message_id: 'invoice-42@vendor.example', thread_id: 't-1', has_attachments: false, ...hot,
    },
  };
  const message: CanonicalMessage = {
    source_id: record.source_id, rfc_message_id: `<${String(record.hot_fields.rfc_message_id)}>`, from: 'Billing <billing@vendor.example>',
    to: ['owner@example.test'], cc: ['books@example.test'], subject: 'Invoice 42', thread_id: 't-1',
    folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false, has_attachments: false,
    received_at: RECEIVED, body_text: 'Your invoice is below.\nThank you.', ...over,
  };
  const fetchMessage = vi.fn(async (): Promise<CanonicalMessage | null> => message);
  let sending = true, paused = false;
  const collection: Record<string, unknown> = {
    get: (id: string) => (id === record.record_id ? record : null),
    accountEmail: 'owner@example.test',
    provider: { fetchMessage },
    legacyAttachmentsAmbiguous: () => false,
  };
  const mailbox = (slug: string) => (slug === 'work' ? collection : undefined);
  const message_deps: MailMessageReadDeps = {
    getCollection: mailbox as MailMessageReadDeps['getCollection'],
    listMailInstances: async () => ({ instances: [{ slug: 'work', send_capable: sending, auth_state: 'healthy' }] }),
    isPaused: () => paused,
  };
  const attachments: MailMessageAttachmentDeps = {
    registry: { get: (platform: string, slug: string) => (platform === 'mail' ? mailbox(slug) : undefined) } as unknown as CollectionRegistry,
    annotations: { outboundLinksSync: () => [] },
    getIncarnation: () => 'incarnation-1',
  };
  const claims = new Map<string, MailSendClaimStatus>();
  const deps: MailForwardDeps = {
    message: message_deps, attachments,
    claims: { get: (id) => (claims.has(id) ? { status: claims.get(id)! } as MailSendClaim : null) },
  };
  return {
    deps, fetchMessage, collection, claims,
    setSending(value: boolean) { sending = value; },
    pause() { paused = true; },
  };
};

const email = { slug: 'work', record_id: 'mail:1' };

/** How an armed forward that failed this way is handled. */
const disposition = async (promise: Promise<unknown>) => {
  const error = await promise.then(() => undefined, (caught: unknown) => caught as { code: string; message: string });
  expect(error).toBeDefined();
  return { code: error!.code, message: error!.message, policy: classifyAutomationFailure({ code: error!.code }) };
};

describe('D-348 slice 1 — a recipe forward is the app’s Forward', () => {
  it('quotes the original as checked at its mailbox, under the note, with Fwd: on the subject', async () => {
    const f = fixture();
    await expect(composeMailForward(f.deps, { ...email, note: 'For the books.' })).resolves.toEqual({
      subject: 'Fwd: Invoice 42',
      body: [
        'For the books.',
        '',
        '---------- Forwarded message ----------',
        'From: Billing <billing@vendor.example>',
        `Date: ${new Date(RECEIVED).toUTCString()}`,
        'Subject: Invoice 42',
        'To: owner@example.test',
        'Cc: books@example.test',
        '',
        // The mailbox's copy, not the stored one: the app's Forward reads the same.
        'Your invoice is below.\nThank you.',
      ].join('\n'),
      attachments: [],
      files: [],
      // No recipient: nothing to send it once to.
      reconciliation_id: null,
      already_sent: false,
    });
    expect(f.fetchMessage).toHaveBeenCalledWith('uid-1@INBOX');
  });

  it('opens on the header line without a note, and keeps a subject that is already a forward', async () => {
    const forward = await composeMailForward(fixture({ subject: 'FW: Invoice 42' }).deps, email);
    expect(forward.subject).toBe('FW: Invoice 42');
    expect(forward.body.startsWith('---------- Forwarded message ----------\n')).toBe(true);
  });

  it('names the send that delivers it once: the same for the email read again or moved, another for someone else', async () => {
    const f = fixture();
    const first = await composeMailForward(f.deps, { ...email, recipient: 'books@example.test' });
    expect(first.reconciliation_id).toMatch(/^forward:[0-9a-f]{40}$/u);
    expect(isMailReconciliationId(first.reconciliation_id)).toBe(true);
    expect(first.already_sent).toBe(false);
    // Moved to Archive: another record in the same mailbox, the same Message-ID.
    const moved = fixture({}, {}, { record_id: 'mail:9', source_id: 'uid-9@Archive' });
    expect((await composeMailForward(moved.deps, { slug: 'work', record_id: 'mail:9', recipient: 'Books@Example.test' }))
      .reconciliation_id).toBe(first.reconciliation_id);
    expect((await composeMailForward(f.deps, { ...email, recipient: 'audit@example.test' })).reconciliation_id)
      .not.toBe(first.reconciliation_id);
    // Another email, or the same one's copy in another mailbox, is another forward.
    expect((await composeMailForward(fixture({}, { rfc_message_id: 'invoice-43@vendor.example' }).deps,
      { ...email, recipient: 'books@example.test' })).reconciliation_id).not.toBe(first.reconciliation_id);
  });

  it('says a forward went only once its send is known delivered', async () => {
    const f = fixture();
    const { reconciliation_id } = await composeMailForward(f.deps, { ...email, recipient: 'books@example.test' });
    f.claims.set(reconciliation_id!, 'claimed');
    expect((await composeMailForward(f.deps, { ...email, recipient: 'books@example.test' })).already_sent).toBe(false);
    for (const status of ['sent', 'reconciled', 'confirmed'] as const) {
      f.claims.set(reconciliation_id!, status);
      expect((await composeMailForward(f.deps, { ...email, recipient: 'books@example.test' })).already_sent).toBe(true);
    }
  });

  it('reads each of the app’s reasons by name, and no two reasons share words', () => {
    const reasons = Object.values(MAIL_MESSAGE_UNAVAILABLE);
    expect(new Set(reasons).size).toBe(reasons.length);
  });
});

describe('D-348 slice 1 — what an armed forward does when one cannot go', () => {
  it('reports an email no mailbox holds now, and keeps the automation running', async () => {
    const f = fixture();
    for (const ref of [{ slug: 'work', record_id: 'mail:2' }, { slug: 'home', record_id: 'mail:1' }]) {
      await expect(disposition(composeMailForward(f.deps, ref))).resolves.toEqual({
        code: 'MAIL_FORWARD_UNAVAILABLE', message: FORWARD_NOT_FOUND_REASON,
        policy: { kind: 'failure', stop: 'breaker', basis: 'environment_transient' },
      });
    }
  });

  it('reports one too long to quote whole, or gone from its mailbox, and keeps running', async () => {
    await expect(disposition(composeMailForward(fixture({ body_text: 'x'.repeat(70_000) }).deps, email))).resolves
      .toMatchObject({ code: 'MAIL_FORWARD_UNAVAILABLE', message: MAIL_MESSAGE_UNAVAILABLE.too_long, policy: { stop: 'breaker' } });
    const gone = fixture();
    gone.fetchMessage.mockResolvedValue(null);
    await expect(disposition(composeMailForward(gone.deps, email))).resolves
      .toMatchObject({ code: 'MAIL_FORWARD_UNAVAILABLE', message: MAIL_MESSAGE_UNAVAILABLE.original_unverified });
  });

  it('never thins an email: one whose files are not all saved is not forwarded without them', async () => {
    const f = fixture({ has_attachments: true }, { has_attachments: true });
    await expect(disposition(composeMailForward(f.deps, email))).resolves.toMatchObject({
      code: 'MAIL_FORWARD_UNAVAILABLE', message: FORWARD_FILES_MISSING_REASON, policy: { stop: 'breaker' },
    });
  });

  it('stops the automation at once for a mailbox that cannot send or cannot check an email', async () => {
    const readOnly = fixture();
    readOnly.setSending(false);
    await expect(disposition(composeMailForward(readOnly.deps, email))).resolves.toMatchObject({
      code: 'MAIL_SEND_NOT_CAPABLE', message: MAIL_MESSAGE_UNAVAILABLE.sending_off, policy: { stop: 'first_failure' },
    });
    const unverifiable = fixture();
    unverifiable.collection.provider = {};
    await expect(disposition(composeMailForward(unverifiable.deps, email))).resolves.toMatchObject({
      code: 'NOT_CONFIGURED', message: MAIL_MESSAGE_UNAVAILABLE.cannot_verify, policy: { stop: 'first_failure' },
    });
  });

  it('retries a mailbox it could not reach, and reaches none while the server is paused', async () => {
    const down = fixture();
    down.fetchMessage.mockRejectedValue(new Error('IMAP timeout'));
    await expect(disposition(composeMailForward(down.deps, email))).resolves.toMatchObject({
      code: 'NETWORK_ERROR', message: MAIL_MESSAGE_UNAVAILABLE.unchecked, policy: { stop: 'breaker' },
    });
    const paused = fixture();
    paused.pause();
    await expect(disposition(composeMailForward(paused.deps, email))).resolves.toMatchObject({
      code: 'MAIL_FORWARD_UNAVAILABLE', message: MAIL_MESSAGE_UNAVAILABLE.paused,
    });
    expect(paused.fetchMessage).not.toHaveBeenCalled();
  });
});
