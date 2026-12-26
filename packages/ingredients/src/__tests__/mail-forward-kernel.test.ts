/** D-348 slice 1 — the kernel adapter's two reads of one email, for a recipe that
 *  forwards it or saves its files: both need the email's mailbox and id, and a
 *  forward's note is text or nothing, never dropped without a word. */

import { MAIL_FORWARD_NOTE_MAX } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createKernelAdapter } from '../kernel.js';

const call = (slug: string, input: Record<string, unknown>) => ({
  slug,
  risk_tier: 'read' as const,
  input,
  output: {},
});

const forward = {
  subject: 'Fwd: Invoice', body: 'body', attachments: ['file:1'], files: [], reconciliation_id: null, already_sent: false,
};
const files = {
  found: true, attachments: [], file_ids: [], unavailable: [], warnings: [], truncated: false,
};

describe('kernel adapter — mail-forward-compose', () => {
  it('routes the email and a trimmed note, and returns what the server wrote', async () => {
    const mailForwardCompose = vi.fn(async () => forward);
    const adapter = createKernelAdapter({ mailForwardCompose });
    await expect(adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', note: '  See below.  ' })))
      .resolves.toEqual(forward);
    expect(mailForwardCompose).toHaveBeenCalledWith({ slug: 'work', record_id: 'mail:1', note: 'See below.' });
  });

  it('sends no note for an empty or absent one', async () => {
    const mailForwardCompose = vi.fn(async () => forward);
    const adapter = createKernelAdapter({ mailForwardCompose });
    await adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', note: '   ' }));
    await adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', note: null }));
    await adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1' }));
    for (const [input] of mailForwardCompose.mock.calls as unknown as Array<[Record<string, unknown>]>) {
      expect(input).toEqual({ slug: 'work', record_id: 'mail:1' });
    }
  });

  it('refuses a note that is not text, or too long to carry', async () => {
    const mailForwardCompose = vi.fn(async () => forward);
    const adapter = createKernelAdapter({ mailForwardCompose });
    await expect(adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', note: 3 })))
      .rejects.toMatchObject({ code: 'BAD_INPUT', message: 'mail-forward-compose: note must be text' });
    await expect(adapter(call('mail-forward-compose', {
      slug: 'work', record_id: 'mail:1', note: 'x'.repeat(MAIL_FORWARD_NOTE_MAX + 1),
    }))).rejects.toMatchObject({ code: 'BAD_INPUT' });
    expect(mailForwardCompose).not.toHaveBeenCalled();
  });

  it('passes the one address a forward goes to, trimmed, and refuses one that is not an address', async () => {
    const mailForwardCompose = vi.fn(async () => forward);
    const adapter = createKernelAdapter({ mailForwardCompose });
    await adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', recipient: ' books@example.test ' }));
    await adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', recipient: null }));
    expect(mailForwardCompose.mock.calls).toEqual([
      [{ slug: 'work', record_id: 'mail:1', recipient: 'books@example.test' }],
      [{ slug: 'work', record_id: 'mail:1' }],
    ]);
    for (const recipient of ['  ', ['books@example.test'], 3]) {
      await expect(adapter(call('mail-forward-compose', { slug: 'work', record_id: 'mail:1', recipient })))
        .rejects.toMatchObject({ code: 'BAD_INPUT', message: 'mail-forward-compose: recipient must be one address' });
    }
    expect(mailForwardCompose).toHaveBeenCalledTimes(2);
  });
});

describe('kernel adapter — mail-attachments-read', () => {
  it('routes the email and returns what the server listed', async () => {
    const mailAttachmentsRead = vi.fn(async () => files);
    const adapter = createKernelAdapter({ mailAttachmentsRead });
    await expect(adapter(call('mail-attachments-read', { slug: 'work', record_id: 'mail:1', note: 'ignored' })))
      .resolves.toEqual(files);
    expect(mailAttachmentsRead).toHaveBeenCalledWith({ slug: 'work', record_id: 'mail:1' });
  });
});

/** D-348 §8.7, ruled 2026-12-20 — a recipe whose whole job is one email asks its read to refuse when the email is
 *  gone, so an automation is heard of: `MAIL_MESSAGE_GONE`, never a `fail_on`'s unreported stop. */
describe('kernel adapter — missing: refuse on a read of one email', () => {
  const GONE = { code: 'MAIL_MESSAGE_GONE', message: 'That mailbox holds no such email now: it may have been deleted or moved.' };

  it('mail-attachments-read refuses an email the mailbox does not hold, and lists one it does', async () => {
    const gone = { ...files, found: false };
    const read = (answer: typeof files) => createKernelAdapter({ mailAttachmentsRead: async () => answer });
    await expect(read(gone)(call('mail-attachments-read', { slug: 'work', record_id: 'mail:1', missing: 'refuse' })))
      .rejects.toMatchObject(GONE);
    await expect(read(files)(call('mail-attachments-read', { slug: 'work', record_id: 'mail:1', missing: 'refuse' })))
      .resolves.toEqual(files);
    // Left out, it answers as it always has, for a recipe that decides for itself.
    await expect(read(gone)(call('mail-attachments-read', { slug: 'work', record_id: 'mail:1' }))).resolves.toEqual(gone);
  });

  it('mail-get refuses an email the mailbox does not hold, and reads one it does', async () => {
    const record = { record_id: 'mail:1', hot_fields: { subject: 'Invoice' } };
    const read = (answer: { record: unknown }) => createKernelAdapter({ mailGet: async () => answer });
    await expect(read({ record: null })(call('mail-get', { slug: 'work', record_id: 'mail:1', missing: 'refuse' })))
      .rejects.toMatchObject(GONE);
    await expect(read({ record })(call('mail-get', { slug: 'work', record_id: 'mail:1', missing: 'refuse' })))
      .resolves.toEqual({ record });
    await expect(read({ record: null })(call('mail-get', { slug: 'work', record_id: 'mail:1' })))
      .resolves.toEqual({ record: null });
  });

  it.each(['mail-get', 'mail-attachments-read'])('%s takes refuse or nothing, before it reads', async (slug) => {
    const mailGet = vi.fn(async () => ({ record: null }));
    const mailAttachmentsRead = vi.fn(async () => files);
    const adapter = createKernelAdapter({ mailGet, mailAttachmentsRead });
    await expect(adapter(call(slug, { slug: 'work', record_id: 'mail:1', missing: 'skip' }))).rejects.toMatchObject({
      code: 'BAD_INPUT', message: `${slug}: missing is 'refuse', or left out`,
    });
    expect(mailGet).not.toHaveBeenCalled();
    expect(mailAttachmentsRead).not.toHaveBeenCalled();
  });
});

describe('kernel adapter — both reads of one email', () => {
  it.each(['mail-forward-compose', 'mail-attachments-read'])('%s needs the mailbox and the email', async (slug) => {
    const adapter = createKernelAdapter({ mailForwardCompose: async () => forward, mailAttachmentsRead: async () => files });
    await expect(adapter(call(slug, { record_id: 'mail:1' }))).rejects.toMatchObject({
      code: 'BAD_INPUT', message: `${slug}: slug (the email's mailbox) is required`,
    });
    await expect(adapter(call(slug, { slug: 'work', record_id: '' }))).rejects.toMatchObject({
      code: 'BAD_INPUT', message: `${slug}: record_id (the email) is required`,
    });
  });

  it.each(['mail-forward-compose', 'mail-attachments-read'])('%s fails closed without a server', async (slug) => {
    await expect(createKernelAdapter({})(call(slug, { slug: 'work', record_id: 'mail:1' }))).rejects.toMatchObject({
      code: 'SERVER_NOT_REACHABLE',
    });
  });
});
