/** D-410 ruling 16, part 5c-2 — a colleague's ask, by email (§3.8): sent from the owner's notification mailbox to each
 *  colleague the check names, once each, saying the action in words, carrying the ask's tag so their reply comes back to
 *  it, and listing the two answers their reply is matched against exactly. A failure is kept on the ask for the next
 *  try; an ask no longer open is not emailed. */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OWNER_CHECK_PERSON_OPTIONS, isMailReconciliationId, type OwnerCheckPersonHold } from '@recued/contracts';
import type { MailRpcDep } from '@recued/ingredients';
import { extractAskId, parseEmailReply } from '@recued/notification';

import {
  OWNER_CHECK_PERSON_REPLACED_LINE, OWNER_CHECK_PERSON_REPLACES_LINE, createOwnerCheckPersonMailer, ownerCheckPersonEmail,
  ownerCheckPersonReconciliationId, ownerCheckPersonReplacedEmail,
} from '../owner-check-person-mail.js';
import { createOwnerCheckPersonAskStore } from '../storage/owner-check-person-store.js';

const NOW = Date.UTC(2026, 11, 4, 9, 30);
const dbs: Database.Database[] = [];
afterEach(() => { while (dbs.length > 0) dbs.pop()?.close(); });

const HOLD: OwnerCheckPersonHold = {
  ingredient_id: 'acme-payouts', operation_id: 'acme-payouts.payout.create', connection_name: 'acme-payouts',
  check_id: 'boss', name: 'The boss\'s yes', from: ['boss@acme.test', 'cfo@acme.test'], within_hours: 24,
  action: 'run_1|pay|acme-payouts|payout.create|h1', counterparty: ['acct_ana'],
  details: [
    { label: 'What', value: 'Pay out: acme-payouts.payout.create, in Acme payouts' },
    { label: 'To', value: 'acct_ana' },
    { label: 'Amount', value: '125.00 USD' },
    { label: 'For', value: 'bill b1' },
    { label: 'Account', value: 'acme-payouts' },
  ],
};
const CONNECTION = { name: 'email', config_json: JSON.stringify({ sender_mail_instance: 'alerts', default_recipient: 'owner@example.com' }) };

const world = (opts: { connection?: Awaited<ReturnType<Parameters<typeof createOwnerCheckPersonMailer>[0]['ownerConnection']>>;
  send?: MailRpcDep['send'] } = {}) => {
  const db = new Database(':memory:');
  dbs.push(db);
  const store = createOwnerCheckPersonAskStore(db, { now: () => NOW });
  const ask = store.hold({ ...HOLD, run_id: 'run_1', gated_step_id: 'pay', checkpoint_id: 'cp_1' });
  const send = vi.fn<MailRpcDep['send']>(opts.send ?? (async () => ({ source_id: 'alerts', message_id: '<m@acme>', sent_at: NOW })));
  const mailer = createOwnerCheckPersonMailer({ mailRpc: { send }, store,
    ownerConnection: async () => opts.connection ?? CONNECTION, problem: (reason) => `No email connection: ${reason}.` });
  return { store, ask, send, mailer };
};

describe('D-410 ruling 16, part 5c-2 — the colleague\'s email', () => {
  it('says the action in words, carries the ask\'s tag, lists the two answers, and says when it lapses', () => {
    const { ask } = world();
    const email = ownerCheckPersonEmail(ask);
    expect(email.subject).toBe(`Your approval is needed: Pay out [#${ask.ask_id}]`);
    // The tag the owner's asks use, so a reply's `Re:` subject still names this ask.
    expect(extractAskId(`Re: ${email.subject}`)).toBe(ask.ask_id);
    expect(email.body_text).toContain('What: Pay out: acme-payouts.payout.create, in Acme payouts\nTo: acct_ana\n'
      + 'Amount: 125.00 USD\nFor: bill b1\nAccount: acme-payouts');
    expect(email.body_text).toContain('reply to this email with just one of these options:\n- Approve\n- Do not approve');
    expect(email.body_text).toContain('If no one replies by 2026-12-05 09:30 UTC, the action does not run.');
  });

  it('says a question is passed on and the action waits; once one of them wrote back it names no time limit (2026-12-25)', () => {
    const { ask } = world();
    const asks = 'If you want to ask something first, reply with your question: it is passed on, and the action waits until you answer. ';
    expect(ownerCheckPersonEmail(ask).body_text).toContain(`${asks}If no one replies by 2026-12-05 09:30 UTC`);
    const reminder = ownerCheckPersonEmail({ ...ask, wrote_back_at: ask.asked_at + 1 }, { reminder: true });
    expect(reminder.body_text).toContain(`${asks}It has no time limit now.`);
    expect(reminder.body_text).not.toContain('UTC');
  });

  it('a reply is matched to an answer exactly: "Do not approve" is never a yes, and anything more is no answer', () => {
    const { ask } = world();
    const reply = (body_text: string) => parseEmailReply({ subject: `Re: ${ownerCheckPersonEmail(ask).subject}`, body_text },
      OWNER_CHECK_PERSON_OPTIONS);
    expect(reply('Approve\n\nOn Thu, Recued wrote:\n> What: Pay out')?.option).toBe('approve');
    expect(reply('do not approve')?.option).toBe('do_not_approve');
    expect(reply('Approve it, thanks')).toBeNull();
    expect(reply('yes')).toBeNull();
  });

  it('a reply from Outlook on the web is read: its rule of underscores starts the original (found live, 2026-12-05)', () => {
    const { ask } = world();
    const email = ownerCheckPersonEmail(ask);
    // The shape a colleague's reply had live: what they typed, a rule, the original's headers, the original unquoted.
    const outlook = (typed: string): string => [typed, '_'.repeat(32), 'From: Acme alerts <alerts@acme.test>',
      'Sent: Saturday, December 5, 2026 9:21 AM', 'To: boss@acme.test <boss@acme.test>', `Subject: ${email.subject}`, '',
      email.body_text].join('\n');
    const reply = (body_text: string) => parseEmailReply({ subject: `Re: ${email.subject}`, body_text },
      OWNER_CHECK_PERSON_OPTIONS);
    expect(reply(outlook('approve'))?.option).toBe('approve');
    expect(reply(outlook('Do not approve'))?.option).toBe('do_not_approve');
    expect(reply(outlook('Approve it, thanks'))).toBeNull();
  });

  it('goes from the owner\'s notification mailbox to each colleague, once each, each send its own', async () => {
    const { ask, send, mailer, store } = world();
    expect(await mailer.deliver(ask.ask_id)).toEqual({ sent: 2 });
    expect(send.mock.calls.map(([mail]) => ({ instance: mail.instance, to: mail.to }))).toEqual([
      { instance: 'alerts', to: ['boss@acme.test'] }, { instance: 'alerts', to: ['cfo@acme.test'] },
    ]);
    const ids = send.mock.calls.map(([mail]) => mail.reconciliation_id);
    expect(ids).toEqual([ownerCheckPersonReconciliationId(ask.ask_id, 'boss@acme.test'),
      ownerCheckPersonReconciliationId(ask.ask_id, 'cfo@acme.test')]);
    expect(ids.every((id) => isMailReconciliationId(id))).toBe(true);
    expect(new Set(ids).size).toBe(2);
    expect(send.mock.calls[0]![0].subject).toBe(ownerCheckPersonEmail(ask).subject);
    expect(store.get(ask.ask_id)?.delivered).toEqual(['boss@acme.test', 'cfo@acme.test']);
    // Sent: a second try sends nothing.
    expect(await mailer.deliver(ask.ask_id)).toEqual({ sent: 0 });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a send that fails is kept on the ask and the others still go; the next try sends only what failed', async () => {
    let refuse = true;
    const { ask, send, mailer, store } = world({ send: async (mail) => {
      if (refuse && mail.to[0] === 'cfo@acme.test') throw new Error('the mailbox could not send');
      return { source_id: 'alerts', message_id: '<m@acme>', sent_at: NOW };
    } });
    expect(await mailer.deliver(ask.ask_id)).toEqual({ sent: 1, failed: 'the mailbox could not send' });
    expect(store.get(ask.ask_id)).toMatchObject({ delivered: ['boss@acme.test'], delivery_error: 'the mailbox could not send' });
    refuse = false;
    expect(await mailer.deliver(ask.ask_id)).toEqual({ sent: 1 });
    expect(send.mock.calls.map(([mail]) => mail.to[0])).toEqual(['boss@acme.test', 'cfo@acme.test', 'cfo@acme.test']);
    expect(store.get(ask.ask_id)?.delivery_error).toBeUndefined();
  });

  it('with no email connection, or one naming no mailbox to send from, nothing is sent and why is kept', async () => {
    const none = world({ connection: { reason: 'none' } });
    expect(await none.mailer.deliver(none.ask.ask_id)).toEqual({ sent: 0, failed: 'No email connection: none.' });
    expect(none.store.get(none.ask.ask_id)?.delivery_error).toBe('No email connection: none.');
    const blank = world({ connection: { name: 'email', config_json: '{}' } });
    expect((await blank.mailer.deliver(blank.ask.ask_id)).failed).toBe('The email connection \'email\' names no mailbox to send from.');
    expect(none.send).not.toHaveBeenCalled();
    expect(blank.send).not.toHaveBeenCalled();
  });

  it('an ask that is no longer open is not emailed', async () => {
    const { ask, send, mailer, store } = world();
    store.answer({ ask_id: ask.ask_id, by: 'boss@acme.test', answer: 'no' });
    expect(await mailer.deliver(ask.ask_id)).toEqual({ sent: 0 });
    expect(await mailer.deliver('ask-person-unknown')).toEqual({ sent: 0 });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('D-410 ruling 23, step 23f — a colleague told that a newer version replaced their request', () => {
  /** Emailed to both, each email's Message-ID as the mailbox gave it; then a newer version replaced its hold. */
  const replacedWorld = async (ids: readonly string[] = ['<first-boss@acme>', '<first-cfo@acme>']) => {
    let n = 0;
    const w = world({ send: async () => ({ source_id: 'alerts', message_id: ids[n++] ?? `<other-${String(n)}@acme>`, sent_at: NOW }) });
    await w.mailer.deliver(w.ask.ask_id);
    w.store.replaceForCheckpoint('cp_1', 'run_new');
    w.send.mockClear();
    return w;
  };

  it('the newer version\'s request says it replaces the earlier one; a first request does not', () => {
    const { ask } = world();
    expect(ownerCheckPersonEmail({ ...ask, replaces_at: NOW - 1 }).body_text)
      .toContain(`It runs only with your yes.\n\n${OWNER_CHECK_PERSON_REPLACES_LINE}\n\nWhat: Pay out`);
    expect(ownerCheckPersonEmail(ask).body_text).not.toContain(OWNER_CHECK_PERSON_REPLACES_LINE);
    // The reminder of one says it too.
    expect(ownerCheckPersonEmail({ ...ask, replaces_at: NOW - 1 }, { reminder: true }).body_text).toContain(OWNER_CHECK_PERSON_REPLACES_LINE);
  });

  it('each colleague it reached is told in its thread, once each, its tag kept so a reply still names it', async () => {
    const { ask, send, mailer } = await replacedWorld();
    const email = ownerCheckPersonReplacedEmail(ask);
    expect(email.subject).toBe(`Re: ${ownerCheckPersonEmail(ask).subject}`);
    expect(extractAskId(email.subject)).toBe(ask.ask_id);
    expect(email.body_text).toBe(`${OWNER_CHECK_PERSON_REPLACED_LINE}\n\nThe request was:\nWhat: Pay out: `
      + 'acme-payouts.payout.create, in Acme payouts\nTo: acct_ana\nAmount: 125.00 USD\nFor: bill b1\nAccount: acme-payouts');
    expect(await mailer.replaced(ask.ask_id)).toEqual({ sent: 2 });
    expect(send.mock.calls.map(([mail]) => [mail.to, mail.in_reply_to, mail.references])).toEqual([
      [['boss@acme.test'], '<first-boss@acme>', ['<first-boss@acme>']],
      [['cfo@acme.test'], '<first-cfo@acme>', ['<first-cfo@acme>']]]);
    expect(send.mock.calls.every(([mail]) => mail.instance === 'alerts' && mail.subject === email.subject
      && mail.body_text === email.body_text)).toBe(true);
    const ids = send.mock.calls.map(([mail]) => mail.reconciliation_id);
    expect(ids).toEqual([`${ownerCheckPersonReconciliationId(ask.ask_id, 'boss@acme.test')}:replaced`,
      `${ownerCheckPersonReconciliationId(ask.ask_id, 'cfo@acme.test')}:replaced`]);
    expect(ids.every(isMailReconciliationId)).toBe(true);
    // The fence answering for an earlier send counts as nothing sent now.
    send.mockResolvedValue({ source_id: 'alerts', message_id: '<x@acme>', sent_at: NOW, already_sent: true });
    expect(await mailer.replaced(ask.ask_id)).toEqual({ sent: 0 });
  });

  it('a mailbox that gave its own id instead of a Message-ID (Gmail): its "Re:" subject alone keeps it with the request', async () => {
    const { ask, send, mailer } = await replacedWorld(['18c2f0a9b7e4d1aa', '18c2f0a9b7e4d1ab']);
    expect(await mailer.replaced(ask.ask_id)).toEqual({ sent: 2 });
    expect(send.mock.calls.map(([mail]) => [mail.in_reply_to, mail.references])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  it('a reply after it: only that colleague, in answer to it, once; nobody not named; nothing for one not replaced', async () => {
    const { ask, send, mailer } = await replacedWorld();
    expect(await mailer.replaced(ask.ask_id, { to: 'BOSS@acme.test', in_reply_to: 'late-1@acme.test' })).toEqual({ sent: 1 });
    expect(send.mock.calls[0]![0]).toMatchObject({ to: ['boss@acme.test'], in_reply_to: '<late-1@acme.test>',
      references: ['<first-boss@acme>', '<late-1@acme.test>'],
      reconciliation_id: `${ownerCheckPersonReconciliationId(ask.ask_id, 'boss@acme.test')}:replaced:reply` });
    expect(await mailer.replaced(ask.ask_id, { to: 'boss@acme.test', in_reply_to: 'late-2@acme.test' })).toEqual({ sent: 0 });
    expect(await mailer.replaced(ask.ask_id, { to: 'mallory@evil.test' })).toEqual({ sent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const open = world();
    expect(await open.mailer.replaced(open.ask.ask_id)).toEqual({ sent: 0 });
    expect(await open.mailer.replaced(open.ask.ask_id, { to: 'boss@acme.test' })).toEqual({ sent: 0 });
    expect(await open.mailer.replaced('ask-person-unknown')).toEqual({ sent: 0 });
    expect(open.send).not.toHaveBeenCalled();
  });

  it('with no mailbox, nothing is sent and why is said; a send that fails is said, the others still go', async () => {
    const none = await replacedWorld();
    const bare = createOwnerCheckPersonMailer({ mailRpc: { send: none.send }, store: none.store,
      ownerConnection: async () => ({ reason: 'NO_CONNECTION_BOUND' }), problem: (reason) => `No email connection: ${reason}.` });
    expect(await bare.replaced(none.ask.ask_id)).toEqual({ sent: 0, failed: 'No email connection: NO_CONNECTION_BOUND.' });
    expect(none.send).not.toHaveBeenCalled();
    const { ask, send, mailer } = await replacedWorld();
    send.mockRejectedValueOnce(new Error('the mailbox could not send'));
    expect(await mailer.replaced(ask.ask_id)).toEqual({ sent: 1, failed: 'the mailbox could not send' });
  });
});
