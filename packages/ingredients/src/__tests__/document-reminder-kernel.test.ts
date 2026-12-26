/** 2026-12-24 — the two steps of a reminder about missing documents: what a recipe gives them reaches the server's service
 *  (`backend/server/src/document-reminders.ts`) as it was given, and nothing stands in for what is missing. */
import { describe, expect, it, vi } from 'vitest';

import { createKernelAdapter, type KernelDispatchers } from '../kernel.js';
import { IngredientError, type ResolvedCall } from '../types.js';

const LOOK = { request: 'request-1', documents: ['document-1', 'document-2'] };
const EMAIL = { to: 'ana@client.example', sender_mail_instance: 'work', subject: 'Still needed: 2 documents', body: 'Here: [new upload link]' };
const call = (slug: string, input: Record<string, unknown>, stepMeta?: ResolvedCall['stepMeta']): ResolvedCall =>
  ({ slug, risk_tier: 'write', input, output: {}, ...(stepMeta ? { stepMeta } : {}) });
const SEND = 'mail-document-reminder-send';
const STATUS = 'mail-document-reminder-status';

const kernel = (fails?: Error) => {
  const mailDocumentReminderSend = vi.fn<NonNullable<KernelDispatchers['mailDocumentReminderSend']>>(async () => {
    if (fails) throw fails;
    return { message_id: 'email-1', sent_at: 1, already_sent: false, link_ends_at: 2 };
  });
  const mailDocumentReminderStatus = vi.fn<NonNullable<KernelDispatchers['mailDocumentReminderStatus']>>(async () =>
    ({ already_sent: false, handed_in: [], message_id: null, sent_at: null, link_ends_at: null }));
  return { run: createKernelAdapter({ mailDocumentReminderSend, mailDocumentReminderStatus }), mailDocumentReminderSend, mailDocumentReminderStatus };
};

describe('a document reminder\'s steps', () => {
  it('a new link is the server\'s to make, and an address in its place is the owner\'s own', async () => {
    const { run, mailDocumentReminderSend, mailDocumentReminderStatus } = kernel();
    for (const [upload_link, link] of [['new', {}], [undefined, {}], ['https://files.owner.example/x', { link: 'https://files.owner.example/x' }]] as const) {
      await run(call(SEND, { ...LOOK, ...EMAIL, upload_link }));
      expect(mailDocumentReminderSend.mock.lastCall).toEqual([{ ...LOOK, ...EMAIL, ...link }]);
      await run(call(STATUS, { ...LOOK, upload_link }));
      expect(mailDocumentReminderStatus.mock.lastCall).toEqual([{ ...LOOK, ...link }]);
    }
  });

  it('the run it belongs to is told by the engine, never by the recipe', async () => {
    const { run, mailDocumentReminderSend } = kernel();
    const told = { recipe_id: 'chase-missing-documents', step_id: 'chase_send', run_id: 'run-1' };
    await run(call(SEND, { ...LOOK, ...EMAIL, recipe_id: 'another', step_id: 'another', run_id: 'another', asked_at: 1 }, told));
    expect(mailDocumentReminderSend.mock.lastCall).toEqual([{ ...LOOK, ...EMAIL, ...told }]);
  });

  it('⛔ a part that is missing is refused before anything is sent', async () => {
    const { run, mailDocumentReminderSend, mailDocumentReminderStatus } = kernel();
    for (const part of [...Object.keys(LOOK), ...Object.keys(EMAIL)]) {
      await expect(run(call(SEND, { ...LOOK, ...EMAIL, [part]: undefined })), part).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    for (const documents of [[], [''], [{ id: 'document-1' }], 'document-1']) {
      await expect(run(call(STATUS, { ...LOOK, documents }))).rejects.toMatchObject({ code: 'BAD_INPUT' });
    }
    expect(mailDocumentReminderSend).not.toHaveBeenCalled();
    expect(mailDocumentReminderStatus).not.toHaveBeenCalled();
  });

  it('⛔ an email nobody knows the end of is said to be one, as for any other send, and is never tried again', async () => {
    const lost = kernel(new IngredientError('MAIL_SEND_NETWORK_FAILED', 'The mailbox did not answer.'));
    await expect(lost.run(call(SEND, { ...LOOK, ...EMAIL }))).rejects.toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN', message: 'The mailbox did not answer.' });
    expect(lost.mailDocumentReminderSend).toHaveBeenCalledTimes(1);
    const signIn = new IngredientError('MAIL_SEND_AUTH_FAILED', 'Sign in again.', { not_sent: true });
    await expect(kernel(signIn).run(call(SEND, { ...LOOK, ...EMAIL }))).rejects.toMatchObject({ code: 'MAIL_SEND_AUTH_FAILED' });
  });

  it('⛔ a request that is gone is not taken for a mailbox that is', async () => {
    const missing = (message: string) => kernel(Object.assign(new Error(message), { code: 'not_found' })).run(call(SEND, { ...LOOK, ...EMAIL }));
    await expect(missing('That document request is no longer there, so nothing was sent.')).rejects.toThrow('That document request is no longer there, so nothing was sent.');
    await expect(missing('COLLECTION_NOT_FOUND: work')).rejects.toMatchObject({ code: 'MAIL_INSTANCE_NOT_FOUND' });
  });

  it('a server that has no such service says so', async () => {
    for (const slug of [SEND, STATUS]) {
      await expect(createKernelAdapter({})(call(slug, { ...LOOK, ...EMAIL }))).rejects.toMatchObject({ code: 'SERVER_NOT_REACHABLE' });
    }
  });
});
