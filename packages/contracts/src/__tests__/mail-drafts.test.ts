/** A saved draft holds the email and two choices of the owner's own window that are no part of the email:
 *  the reply watch (`follow_up`) and "Give me 20 seconds to undo sending" (`undo_send`). */
import { describe, expect, it } from 'vitest';
import { mailDraftRecipeConfig, parseMailDraftContent, readStoredMailDraftContent } from '../mail-drafts.js';

const email = { sender_mail_instance: 'work', to: ['ella@parker.example'], subject: 'Party', body: 'It starts at 3 pm.', body_format: 'text' };

describe('"Give me 20 seconds to undo sending" in a saved draft', () => {
  it('is kept when it is ticked, and leaves no trace when it is not', () => {
    expect(parseMailDraftContent({ ...email, undo_send: true })).toEqual({ ...email, undo_send: true });
    expect(readStoredMailDraftContent({ ...email, undo_send: true }).undo_send).toBe(true);
    expect(parseMailDraftContent({ ...email, undo_send: false })).toEqual(email);
    expect(parseMailDraftContent(email)).toEqual(email);
    expect(() => parseMailDraftContent({ ...email, undo_send: 'yes' })).toThrow('Undo Send must be on or off.');
  });

  it('never reaches the workflow that sends the email', () => {
    expect(mailDraftRecipeConfig(parseMailDraftContent({ ...email, undo_send: true, follow_up: { after_ms: 3_600_000 } }))).toEqual(email);
  });
});
