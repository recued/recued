/** D-410 ruling 16, part 5c-2 — a colleague's emailed reply to the ask a check put to them (§3.8).
 *
 *  It answers only when it is the colleague's own: it arrived in a notification mailbox, its From is one of the people
 *  the check names, and the receiving provider's own stamp says `dmarc=pass` for that address's domain (D-318 P23's
 *  (b), for the colleague's address). Never the owner's own address, never one the action is for, never Recued's own
 *  mail, a draft or a Sent copy; news only. The answer is matched exactly ("Do not approve" is never a yes), and it never
 *  reaches the owner's asks: the notification block is not consulted for it at all.
 *
 *  Driven at the mail upsert hook, with real `mailHeaderMap` headers, as D-158's own proofs are. */
import { describe, expect, it, vi } from 'vitest';
import type { NotificationBlock } from '@recued/notification';

import type { MailUpsertContext } from '../collections/mail/mail-collection.js';
import { mailHeaderMap, type CanonicalMessage } from '../collections/mail/provider.js';
import {
  composeInboundEmailAnswer, personAnswerProof, type EmailAnswerAccounts,
} from '../composition/bin/wire-inbound-email-answer.js';

const ASK_ID = 'ask-person-0b5e8f1c-2c3d-4e5f-8a9b-0c1d2e3f4a5b';
const NOW = 1_800_000_000_000;
/** Asks go out from the `alerts` mailbox; the owner reads `owner@example.com`. */
const ACCOUNTS: EmailAnswerAccounts = {
  sender_slug: 'alerts', sender_address: 'alerts@recued-owner.example', recipient_address: 'owner@example.com',
};
const ASK = { from: ['boss@acme.test', 'cfo@acme.test'], counterparty: ['ana@payee.test'], state: 'pending' };
const PASS = (domain: string): string => `mx.google.com; dkim=pass header.i=@${domain} header.s=s1; `
  + `spf=pass (google.com: domain of boss@${domain} designates 1.2.3.4) smtp.mailfrom=boss@${domain}; `
  + `dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${domain}`;

const colleagueReply = (over: Partial<CanonicalMessage> = {}): CanonicalMessage => ({
  source_id: 'reply-1', rfc_message_id: '<reply-1@acme.test>', from: 'The Boss <Boss@Acme.test>',
  to: ['Recued alerts <alerts@recued-owner.example>'], cc: [], subject: `Re: Your approval is needed: Pay out [#${ASK_ID}]`,
  thread_id: 'thread-1', folder_or_label: 'INBOX', direction: 'inbound', is_read: false, is_flagged: false,
  has_attachments: false, received_at: NOW - 60_000, body_text: 'Approve\n\nOn Thu, Recued wrote:\n> What: Pay out',
  headers: mailHeaderMap([['Authentication-Results', PASS('acme.test')]]),
  ...over,
});
const ctxIn = (slug = 'alerts', over: Partial<MailUpsertContext> = {}): MailUpsertContext => ({
  slug, record_id: `${slug}:1`, account_email: slug === 'alerts' ? ACCOUNTS.sender_address : 'owner@example.com',
  first_seen: true, backfill_complete: true, backfill_days: 30, attachments: [], ...over,
});
const proof = (msg: CanonicalMessage, ctx = ctxIn(), ask = ASK, ownerAddresses: readonly string[] = ['me@personal.example']) =>
  personAnswerProof(msg, ctx, { accounts: [ACCOUNTS], ask, ownerAddresses });

describe('D-410 ruling 16, part 5c-2 — whose reply answers a colleague\'s ask', () => {
  it('a colleague it names, in the notification mailbox, with the receiver\'s dmarc=pass for their domain', () => {
    expect(proof(colleagueReply())).toEqual({ by: 'boss@acme.test' });
  });

  it('⛔ no stamp, a stamp for another domain, or a failing one, proves nothing', () => {
    expect(proof(colleagueReply({ headers: {} }))).toEqual({ refused: 'not_authenticated' });
    expect(proof(colleagueReply({ headers: mailHeaderMap([['Authentication-Results', PASS('evil.test')]]) })))
      .toEqual({ refused: 'not_authenticated' });
    expect(proof(colleagueReply({ headers: mailHeaderMap([['Authentication-Results',
      'mx.google.com; dmarc=fail (p=REJECT) header.from=acme.test']]) }))).toEqual({ refused: 'not_authenticated' });
    // The receiver's stamp is the first; a sender's planted pass further down is never the one read.
    expect(proof(colleagueReply({ headers: mailHeaderMap([
      ['Authentication-Results', 'mx.google.com; dmarc=fail header.from=acme.test'],
      ['Authentication-Results', PASS('acme.test')],
    ]) }))).toEqual({ refused: 'not_authenticated' });
  });

  it('⛔ only the people it names; never the owner, never the one the action is for', () => {
    expect(proof(colleagueReply({ from: 'someone@acme.test' }))).toEqual({ refused: 'not_named' });
    // Named, but the owner's own: the owner cannot answer in a colleague's place.
    const asOwner = { ...ASK, from: [...ASK.from, 'me@personal.example', 'owner@example.com'] };
    expect(proof(colleagueReply({ from: 'me@personal.example' }), ctxIn(), asOwner)).toEqual({ refused: 'owner' });
    expect(proof(colleagueReply({ from: 'owner@example.com' }), ctxIn(), asOwner)).toEqual({ refused: 'owner' });
    // Named, but the payee: nobody vouches for an action toward themselves.
    const asPayee = { ...ASK, from: [...ASK.from, 'ana@payee.test'] };
    expect(proof(colleagueReply({ from: 'ana@payee.test' }), ctxIn(), asPayee)).toEqual({ refused: 'counterparty' });
  });

  it('⛔ never another mailbox, a Sent copy, a draft, or Recued\'s own mail', () => {
    expect(proof(colleagueReply(), ctxIn('owner'))).toEqual({ refused: 'not_notification_mailbox' });
    expect(proof(colleagueReply({ direction: 'outbound' }))).toEqual({ refused: 'not_inbound' });
    expect(proof(colleagueReply({ direction: 'draft' }))).toEqual({ refused: 'own_mail' });
    expect(proof(colleagueReply({ reconciliation_id: 'owner-check-person:ask-person-1:abc' }))).toEqual({ refused: 'own_mail' });
  });
});

const funnelOf = (opts: { ask?: typeof ASK | undefined; withPersons?: boolean } = {}) => {
  const getAsk = vi.fn(async () => null);
  const block = { getAsk, submitAnswer: vi.fn(), restoreAskDeliveries: async () => {} } as unknown as NotificationBlock;
  const answer = vi.fn(async () => ({ outcome: { kind: 'answered' } }));
  const unread = vi.fn(() => true);
  const get = vi.fn(() => ('ask' in opts ? opts.ask : ASK));
  const log = vi.fn();
  const funnel = composeInboundEmailAnswer({ block, resolveAccounts: () => ACCOUNTS, now: () => NOW, log,
    ...(opts.withPersons === false ? {} : { personAsks: { get, answer, unread } }), ownerAddresses: () => ['me@personal.example'] });
  return { funnel, answer, unread, get, getAsk, log };
};

describe('D-410 ruling 16, part 5c-2 — the reply answers, through the inbound funnel', () => {
  it('a proven "Approve" is their yes, and "Do not approve" their no; the owner\'s asks are never consulted', async () => {
    const yes = funnelOf();
    yes.funnel.onMessageUpserted(colleagueReply(), ctxIn());
    await yes.funnel.dispose();
    expect(yes.answer).toHaveBeenCalledWith({ ask_id: ASK_ID, by: 'boss@acme.test', answer: 'yes' });
    expect(yes.getAsk).not.toHaveBeenCalled();
    const no = funnelOf();
    no.funnel.onMessageUpserted(colleagueReply({ body_text: 'Do not approve\n\n> What: Pay out' }), ctxIn());
    await no.funnel.dispose();
    expect(no.answer).toHaveBeenCalledWith({ ask_id: ASK_ID, by: 'boss@acme.test', answer: 'no' });
  });

  it('an answer is read from the email\'s HTML when it has one, as the email chat reads a request (2026-12-05)', async () => {
    // A mail app whose plain text ran the original into one line; its HTML marks the quote and the signature.
    const html = '<div dir="ltr">Approve</div><div><br></div><span class="gmail_signature_prefix">-- </span><br>'
      + '<div dir="ltr" class="gmail_signature">The Boss<br>+1 555 0100</div><br><div class="gmail_quote">'
      + '<div dir="ltr" class="gmail_attr">On Sat, Dec 5, 2026 at 9:21 AM Recued &lt;alerts@recued-owner.example&gt; wrote:'
      + '<br></div><blockquote class="gmail_quote">What: Pay out<br>- Approve<br>- Do not approve</blockquote></div>';
    const run = funnelOf();
    run.funnel.onMessageUpserted(colleagueReply({ body_html: html,
      body_text: 'Approve -- The Boss +1 555 0100 On Sat, Dec 5, 2026 Recued wrote: What: Pay out - Approve - Do not approve' }), ctxIn());
    await run.funnel.dispose();
    expect(run.answer).toHaveBeenCalledWith({ ask_id: ASK_ID, by: 'boss@acme.test', answer: 'yes' });
  });

  it('a proven reply that names no answer is kept for the owner, with what was read as theirs (2026-12-05)', async () => {
    const run = funnelOf();
    run.funnel.onMessageUpserted(colleagueReply({ body_text: 'Approve it, thanks\n\nSent from my iPhone' }), ctxIn());
    await run.funnel.dispose();
    expect(run.answer).not.toHaveBeenCalled();
    expect(run.unread).toHaveBeenCalledWith({ ask_id: ASK_ID, by: 'boss@acme.test', text: 'Approve it, thanks' });
    // Not proven theirs: not kept, as it answers nothing.
    for (const msg of [colleagueReply({ body_text: 'ok', headers: {} }), colleagueReply({ body_text: 'ok', from: 'someone@acme.test' })]) {
      const other = funnelOf();
      other.funnel.onMessageUpserted(msg, ctxIn());
      await other.funnel.dispose();
      expect(other.unread).not.toHaveBeenCalled();
    }
  });

  it('a reply that names no answer exactly, or is not proven, answers nothing', async () => {
    for (const msg of [colleagueReply({ body_text: 'Approve it, thanks' }), colleagueReply({ body_text: 'ok' }),
      colleagueReply({ headers: {} }), colleagueReply({ from: 'someone@acme.test' })]) {
      const run = funnelOf();
      run.funnel.onMessageUpserted(msg, ctxIn());
      await run.funnel.dispose();
      expect(run.answer).not.toHaveBeenCalled();
      expect(run.getAsk).not.toHaveBeenCalled();
    }
  });

  it('news only: a backfill, a re-list, or mail older than its window answers nothing', async () => {
    for (const ctx of [ctxIn('alerts', { first_seen: false }), ctxIn('alerts', { backfill_complete: false }),
      ctxIn('alerts', { backfill_days: 1 })]) {
      const run = funnelOf();
      run.funnel.onMessageUpserted(colleagueReply({ received_at: NOW - 2 * 86_400_000 }), ctx);
      await run.funnel.dispose();
      expect(run.answer).not.toHaveBeenCalled();
    }
  });

  it('an ask no longer open, or unknown, takes no answer; with no record of colleagues\' asks, a reply goes nowhere', async () => {
    for (const ask of [{ ...ASK, state: 'yes' }, undefined]) {
      const run = funnelOf({ ask });
      run.funnel.onMessageUpserted(colleagueReply(), ctxIn());
      await run.funnel.dispose();
      expect(run.answer).not.toHaveBeenCalled();
    }
    const unwired = funnelOf({ withPersons: false });
    unwired.funnel.onMessageUpserted(colleagueReply(), ctxIn());
    await unwired.funnel.dispose();
    expect(unwired.getAsk).not.toHaveBeenCalled();
  });
});
