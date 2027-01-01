/** D-419 slice 3 (§5.7, §5.8) — the email a goal writes for its owner: what is settled before they read it, and that it goes
 *  once. The mailbox's own part, the claim before it sends, is run through Gmail's in
 *  `../../__tests__/d-419-goal-turns-composed.test.ts`. */
import type { MailSendClaimStatus } from '@recued/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { MailSendInput } from '../../collections/mail/mail-collection.js';
import { namesAddress, prepareGoalEmail, sendGoalEmail, type GoalEmailArgs, type GoalMail, type GoalMailbox, type GoalStoredEmail } from '../goal-email.js';

const ME: GoalMailbox = { slug: 'gmail', address: 'me@studio.example', sends: true };
const WORK: GoalMailbox = { slug: 'work', address: 'Desk@Studio.example', sends: true };
const READS: GoalMailbox = { slug: 'old', address: 'old@studio.example', sends: false };
const ASKED: GoalStoredEmail = { subject: 'Your invoice', rfc_message_id: 'm1@acme.example', in_reply_to: 'm0@studio.example', thread_id: 'th1' };

const mail = (over: Partial<GoalMail> = {}, boxes: readonly GoalMailbox[] = [ME]) => {
  const sent: [string, MailSendInput][] = []; const unsure: string[] = [];
  const it: GoalMail = {
    mailboxes: () => boxes, email: ({ record_id }) => (record_id === 'r1' ? ASKED : undefined), newestFrom: () => undefined, cameBack: () => undefined, answers: () => false, silentSince: () => undefined, nameOf: (address) => (address === 'billing@acme.example' ? 'Acme Billing' : undefined),
    send: async (slug, message) => { sent.push([slug, message]); return { message_id: 'x' } as never; }, claim: () => null, unsure: async (id) => { unsure.push(id); }, ...over,
  };
  return { mail: it, sent, unsure };
};
const EMAIL = { to: 'billing@acme.example', subject: 'Invoice 2031', text: 'Hello,\n\nInvoice 2031 is open.' };
const prepared = async (raw: Record<string, unknown> = EMAIL, with_: GoalMail = mail().mail, goal_id = 'g1') => {
  const ready = await prepareGoalEmail(with_, goal_id, raw);
  if ('problem' in ready) throw new Error(ready.problem);
  return ready;
};
const problem = async (raw: Record<string, unknown>, with_: GoalMail = mail().mail): Promise<string | undefined> => {
  const ready = await prepareGoalEmail(with_, 'g1', raw); return 'problem' in ready ? ready.problem : undefined;
};

describe('what its owner is asked about', () => {
  it('is the whole email: to whom, from which mailbox, what it answers, and every word of it, marked as the AI\'s', async () => {
    const { args, rows } = await prepared({ ...EMAIL, to: 'Billing@Acme.example', subject: ' Invoice \n 2031 ', answers: { slug: 'gmail', record_id: 'r1' } });
    expect(args).toMatchObject({ ...EMAIL, from: 'me@studio.example', answers: { slug: 'gmail', record_id: 'r1' } });
    expect(rows).toEqual([{ label: 'To', value: 'billing@acme.example (Acme Billing)' }, { label: 'From', value: 'me@studio.example' }, { label: 'Answers', value: 'Your invoice' },
      { label: 'Subject', value: 'Invoice 2031' }, { label: 'Email', value: EMAIL.text, ai_written: true }]);
  });

  it('§5.8 — an amount its AI read nowhere is named right above the email, in its subject or its text: a message that is cut still has it', async () => {
    const rows = async (read?: readonly unknown[]): Promise<string[]> => {
      const ready = await prepareGoalEmail(mail().mail, 'g1', { ...EMAIL, subject: 'It is $92', text: 'Or $80 this week.' }, undefined, read);
      return 'problem' in ready ? [] : ready.rows.slice(2).map(({ label, value, ai_written }) => `${label}: ${value.split('.')[0]!}${ai_written === true ? ' (AI)' : ''}`);
    };
    expect(await rows([{ body: 'How much is it?' }])).toEqual(['Subject: It is $92', 'Amounts to check: $92 and $80', 'Email: Or $80 this week (AI)']);
    expect(await rows([{ body: 'It is $92.' }])).toEqual(['Subject: It is $92', 'Amount to check: $80', 'Email: Or $80 this week (AI)']);
    expect(await rows([{ body: '$92, or $80 if they pay this week' }])).toEqual(['Subject: It is $92', 'Email: Or $80 this week (AI)']);
    // Nobody said what was read: nothing is said of it either.
    expect(await rows()).toEqual(['Subject: It is $92', 'Email: Or $80 this week (AI)']);
  });

  it('⛔ its address first, whatever a contact is called: strangers name themselves', async () => {
    const to = async (name: string | undefined) => (await prepared(EMAIL, mail({ nameOf: () => name }).mail)).rows[0]!.value;
    expect(await to('ceo@acme.example')).toBe('billing@acme.example'); expect(await to('Ana <ceo@acme.example>')).toBe('billing@acme.example');
    expect(await to(undefined)).toBe('billing@acme.example'); expect(await to(' ')).toBe('billing@acme.example');
    expect(await to('Ana\nFrom: me')).toBe('billing@acme.example (Ana From: me)');
    expect(await to('A'.repeat(500))).toBe(`billing@acme.example (${'A'.repeat(59)}…)`);
  });

  it('§5.13 — an address nobody here knows comes with who found it; one its owner knows is not even asked about', async () => {
    const asked: string[] = []; const answers = { slug: 'gmail', record_id: 'r1' };
    const rows = async (over: Partial<GoalMail>, more: Record<string, unknown> = {}, by: string | null = 'Your automation “Morning search”, on 1 January') => {
      const ready = await prepareGoalEmail(mail({ nameOf: () => undefined, ...over }).mail, 'g1', { ...EMAIL, ...more }, async (address) => { asked.push(address); return by ?? undefined; });
      return 'problem' in ready ? [] : ready.rows.slice(0, 3).map(({ label, value }) => `${label}: ${value}`);
    };
    expect(await rows({}, { to: 'Billing@Acme.example' })).toEqual(['To: billing@acme.example', 'Address found by: Your automation “Morning search”, on 1 January', 'From: me@studio.example']);
    expect(await rows({}, {}, null)).toEqual(['To: billing@acme.example', 'From: me@studio.example', 'Subject: Invoice 2031']); expect(asked).toEqual(['billing@acme.example', 'billing@acme.example']);
    asked.length = 0; const plain = expect.not.arrayContaining([expect.stringContaining('Address found by')]);
    expect(await rows({ nameOf: () => 'Acme Billing' })).toEqual(plain); expect(await rows({ newestFrom: () => ({ slug: 'gmail', record_id: 'r9', from: 'billing@acme.example', subject: 'Hi', received_at: 1 }) })).toEqual(plain);
    expect(await rows({}, { answers })).toEqual(plain); expect(asked).toEqual([]);
  });

  it('§5.13 — a text names an address only where it stands whole', () => {
    const named = (text: string): boolean => namesAddress(text, 'ann@acme.example');
    for (const text of ['ann@acme.example', 'Write to Ann@Acme.Example.', '[Ann](mailto:ann@acme.example)', '<ann@acme.example>', 'joann@acme.example or ann@acme.example, both']) expect([text, named(text)]).toEqual([text, true]);
    for (const text of ['', 'joann@acme.example', 'mary-ann@acme.example', 'x.ann@acme.example', 'ann@acme.example.org', 'ann@acme.example-shop.test', 'ann at acme.example']) expect([text, named(text)]).toEqual([text, false]);
    expect(namesAddress('anything', '')).toBe(false);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['no address', { ...EMAIL, to: 'Acme' }, /one address it goes to/u],
    ['two addresses', { ...EMAIL, to: 'a@x.example, b@x.example' }, /one address it goes to/u],
    ['no subject', { ...EMAIL, subject: ' ' }, /its subject/u],
    ['no text', { ...EMAIL, text: '' }, /its whole text/u],
    ['the owner themself', { ...EMAIL, to: 'ME@studio.example' }, /user's own address\. Keep it as a result/u],
    ['an answer to an email that is not there', { ...EMAIL, answers: { slug: 'gmail', record_id: 'gone' } }, /is not there/u],
    ['an answer that names none', { ...EMAIL, answers: { record_id: 'r1' } }, /is not there/u],
    ['an id of the app\'s', { ...EMAIL, text: 'Hello, you wrote [on 18 December](#data/mail/record/work/mail%3A0123456789abcdef0123456789abcdef) that you had paid.' },
      /^Whoever gets it can do nothing with #data\/mail\/record\/work\/mail%3A0123456789abcdef0123456789abcdef\. Say in words what it is, or leave it out\.$/u],
    ['an unfinished signature', { ...EMAIL, text: 'See you then,\n[Owner]' }, /nobody fills in \[Owner\]/u],
    ['a gap for someone to fill in', { ...EMAIL, subject: 'For [Company]', text: 'Hello,\n\nInvoice 2031 is open.\n\nThanks,\n[Your Name]' },
      /^The email goes as it is, and nobody fills in \[Company\], \[Your Name\]\. Write what belongs there, or leave it out: a sign-off needs no name\.$/u],
    ['a mailbox that is not the owner\'s', { ...EMAIL, from: 'ceo@acme.example' }, /No mailbox of the user's sends as ceo@acme\.example\. Those that can send: me@studio\.example\./u],
  ])('⛔ %s: nobody is asked, and the turn is told what to put right', async (_name, raw, says) => { expect(await problem(raw)).toMatch(says); });

  it('a bracket in the subject it answers is no gap', async () => {
    const team = mail({ email: () => ({ ...ASKED, subject: '[Studio list] Your invoice' }) }).mail; const answers = { slug: 'gmail', record_id: 'r1' };
    expect((await prepared({ ...EMAIL, subject: 'Re: [Studio list] Your invoice', answers }, team)).args.subject).toBe('Re: [Studio list] Your invoice');
    expect(await problem({ ...EMAIL, subject: 'Re: [Studio list] Your invoice', text: 'Thanks, [Name]', answers }, team)).toContain('nobody fills in [Name].');
  });

  // Live, 2026-12-23: a client wrote from a new address, and the answer went to the one in the books, which does not exist.
  it('⛔ answers somebody who is in that email: whoever wrote it, or got it; anybody else is written to anew', async () => {
    const world = (people?: readonly string[]) => mail({ email: () => ({ ...ASKED, ...(people !== undefined ? { people } : {}) }) }).mail; const answers = { slug: 'gmail', record_id: 'r1' };
    expect(await problem({ ...EMAIL, answers }, world(['ana@acme.example', 'me@studio.example', 'tim@acme.example'])))
      .toBe('billing@acme.example has no part in the email it answers, which is with ana@acme.example, tim@acme.example. Answer whoever is in it, or leave answers out to write to billing@acme.example anew.');
    expect(await problem({ ...EMAIL, answers }, world(['me@studio.example']))).toMatch(/^billing@acme\.example has no part in the email it answers\. Answer/u);
    // A colleague who got it, the owner's own email to them, one that asks for its answers elsewhere, and a new email.
    expect(await problem({ ...EMAIL, answers }, world(['ana@acme.example', 'billing@acme.example']))).toBeUndefined();
    expect(await problem({ ...EMAIL, answers }, world(['me@studio.example', 'billing@acme.example']))).toBeUndefined();
    expect(await problem({ ...EMAIL, answers }, world())).toBeUndefined(); expect(await problem(EMAIL, world(['ana@acme.example']))).toBeUndefined();
  });

  it('leaves from the mailbox it names, the one it answers in, or the only one that can send; else it has to say which', async () => {
    const two = mail({}, [READS, ME, WORK]).mail;
    expect(await problem(EMAIL, two)).toMatch(/from which mailbox it leaves from: me@studio\.example, Desk@Studio\.example\./u);
    expect((await prepared({ ...EMAIL, from: 'desk@studio.example' }, two)).args.from).toBe('Desk@Studio.example');
    expect((await prepared({ ...EMAIL, answers: { slug: 'work', record_id: 'r1' } }, two)).args.from).toBe('Desk@Studio.example');
    // It answers one in a mailbox that only reads: the one that can send does.
    expect((await prepared({ ...EMAIL, answers: { slug: 'old', record_id: 'r1' } }, mail({}, [READS, ME]).mail)).args.from).toBe('me@studio.example');
    expect(await problem(EMAIL, mail({}, [READS]).mail)).toMatch(/None of the user's mailboxes can send/u);
  });
});

describe('⛔ it goes once', () => {
  it('the same words to the same person are the same email, whichever mailbox; another word, person or goal is another', async () => {
    const id = async (raw: Record<string, unknown>, goal_id?: string) => (await prepared(raw, mail({}, [ME, WORK]).mail, goal_id)).args.reconciliation_id;
    const first = await id({ ...EMAIL, from: 'me@studio.example' });
    expect(first).toMatch(/^goal:[0-9a-f]{64}$/u); expect(await id({ ...EMAIL, to: 'BILLING@acme.example', from: 'desk@studio.example' })).toBe(first);
    const others = await Promise.all([id({ ...EMAIL, text: 'Hello.', from: ME.address }), id({ ...EMAIL, to: 'x@acme.example', from: ME.address }), id({ ...EMAIL, from: ME.address }, 'g2')]);
    expect(new Set([first, ...others]).size).toBe(4);
  });

  it('one that went is not asked for again; one nobody can tell of is asked about, not sent again', async () => {
    const asked = async (claim: MailSendClaimStatus) => { const world = mail({ claim: () => claim }); return [await problem(EMAIL, world.mail), world.unsure.length] as const; };
    expect(await asked('sent')).toEqual([expect.stringMatching(/was sent to them already/u), 0]);
    for (const claim of ['claimed', 'unknown', 'ambiguous'] as const) expect(await asked(claim), claim).toEqual([expect.stringMatching(/does not know yet whether/u), 1]);
    // Proof that it did not go: it may be asked for again.
    for (const claim of ['not_sent', 'released'] as const) expect((await asked(claim))[0], claim).toBeUndefined();
  });

  it('on their yes it goes from the mailbox they read, as an answer in its thread, under its id', async () => {
    const world = mail(); const { args } = await prepared({ ...EMAIL, answers: { slug: 'gmail', record_id: 'r1' } }, world.mail);
    expect(await sendGoalEmail(world.mail, args)).toEqual({ ok: true, result: { sent: true, to: EMAIL.to, from: 'me@studio.example' } });
    expect(world.sent).toEqual([['gmail', { to: [EMAIL.to], subject: 'Re: Invoice 2031', body_text: EMAIL.text, reconciliation_id: args.reconciliation_id,
      in_reply_to: '<m1@acme.example>', references: ['<m0@studio.example>', '<m1@acme.example>'], thread_id: 'th1' }]]);
    // From another of their mailboxes it is still an answer, in no thread of that one's.
    const two = mail({}, [ME, WORK]); const { args: from_work } = await prepared({ ...EMAIL, from: WORK.address, answers: { slug: 'gmail', record_id: 'r1' } }, two.mail);
    await sendGoalEmail(two.mail, from_work); expect(two.sent[0]).toEqual(['work', expect.not.objectContaining({ thread_id: expect.anything() })]);
    expect(two.sent[0]![1]).toMatchObject({ in_reply_to: '<m1@acme.example>' });
  });

  it('"not sent" is only said on proof; any other end asks the owner', async () => {
    const send = vi.fn(async () => { throw new Error('The connection was reset.'); });
    const after = async (claim: MailSendClaimStatus | null) => {
      const world = mail({ send, claim: () => claim }); const { args } = await prepared(EMAIL, mail().mail);
      const result = await sendGoalEmail(world.mail, args); return [result.ok ? '' : result.detail, world.unsure] as const;
    };
    for (const claim of [null, 'not_sent', 'released'] as const) expect(await after(claim), String(claim)).toEqual(['The email was not sent: The connection was reset.', []]);
    for (const claim of ['claimed', 'unknown', 'ambiguous'] as const) {
      expect(await after(claim), claim).toEqual([expect.stringMatching(/^Recued could not tell whether the email went out/u), [expect.stringMatching(/^goal:/u)]]);
    }
  });

  it('a mailbox that is gone by their yes, or half an email, sends nothing', async () => {
    const world = mail({}, [READS]); const { args } = await prepared();
    expect(await sendGoalEmail(world.mail, args)).toMatchObject({ ok: false, reason: 'connection_unavailable' });
    expect(await sendGoalEmail(mail().mail, { ...args, text: undefined } as Partial<GoalEmailArgs>)).toMatchObject({ ok: false, reason: 'invalid_args' });
    expect(world.sent).toEqual([]);
  });
});
