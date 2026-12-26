/** D-428 §5.3 — an ask of a run that an email started says so when nothing confirms who sent it: once, on a line of its own
 *  that the card reads, before a `Reason:`, whose text is carried raw; in the app's text and in a message's. */
import { describe, expect, it } from 'vitest';
import { UNCONFIRMED_SENDER_NOTES, type Checkpoint } from '@recued/contracts';
import { buildPreflightAsk } from '../preflight-reconciliation.js';

const ask = (starting_email: unknown, recipe_title?: string) => buildPreflightAsk({
  checkpoint: {
    checkpoint_id: 'checkpoint-1', run_id: 'run-1', recipe_id: 'file-the-invoice', gated_step_id: 'send',
    step_state: { send: { input: { to: ['anna@example.com'], subject: 'Invoice 17', body: 'It is filed.' } } },
    created_at: Date.parse('2026-12-25T12:00:00.000Z'),
    preflight_context: { ...(recipe_title !== undefined ? { recipe_title } : {}) },
    ...(starting_email !== undefined ? { starting_email } : {}),
  } as Checkpoint,
  context: { recipe_id: 'file-the-invoice', gated_step_id: 'send', tool_slug: 'mail-send', risk_tier: 'write',
    reason: 'This mailbox asks for every send.' },
}).message;

describe('D-428 §5.3 — the ask says that nothing confirms who sent the email', () => {
  it.each(Object.entries(UNCONFIRMED_SENDER_NOTES))('%s', (doubt, note) => {
    // With the recipe's name, and without one, whose message is worded another way.
    for (const message of [ask(doubt, 'File the invoice'), ask(doubt)]) {
      expect(message.text.split('\n').filter((line) => line === note)).toHaveLength(1);
      expect(message.text.indexOf(note)).toBeLessThan(message.text.indexOf('Reason: '));
      expect(message.plain!.text.split(note)).toHaveLength(2);
    }
  });

  it('says nothing for a confirmed sender, a run no email started, or a field it does not know', () => {
    const plain = ask(undefined, 'File the invoice');
    for (const other of ['confirmed', 'toString', 7, null]) expect(ask(other, 'File the invoice'), String(other)).toEqual(plain);
  });
});
