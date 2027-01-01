/** D-444 §10 — an answer that is one word (`word-alone.ts`): what counts, what never does, and how signatures are learned. */

import { describe, expect, it } from 'vitest';

import { canonicalMailFactText, type MailFactTypeSpec, type MailTemplateDefinition } from '@recued/contracts';

import { runRulesPass, type MailFactSourceEmail, type SignatureSeen } from '../mail-facts/rules-pass.js';
import { readWordAlone, signatureLineDigest, type WordCase } from '../mail-facts/word-alone.js';

const CASES: readonly WordCase[] = [
  { word: 'Approved', value: 'approved' }, { word: 'Approve', value: 'approved' }, { word: 'Rejected', value: 'rejected' },
];
const ANA = { name: 'Ana Silva', address: 'ana.silva@northwind.example' };
const read = (own: string, cases = CASES, sender = ANA) => {
  const found = readWordAlone(canonicalMailFactText(own), cases, sender);
  return found.kind === 'word' ? found.value : found.kind;
};
const words = (...list: string[]): WordCase[] => list.map((word) => ({ word, value: word }));

const COUNTS = [
  'Approved', 'approved', 'APPROVED', 'Approved.', 'approved!!', '*Approved*', '"Approved"', '“Approved”', '- approved', '• Approved', 'Approved 👍', '✅ Approved', 'Approve',
  'Approved, thanks!', 'Thanks, approved.', 'Approved - thank you', 'Approved. Ana', 'Approved – Ana Silva', 'Hi Ben, approved', 'Hi Ben,\n\nApproved\n\nAna',
  'Dear Ms Ortega,\n\nApproved.\n\nKind regards,\nAna Silva', 'Good morning Ben!\nApproved\nHave a nice day\nA. Silva', 'Approved\n\nThanks and best regards\nDr. Ana Silva',
  'Yes, approved.', 'OK\nApproved', 'Approved.\nApproved.', 'Approved\nAS', 'Approved\n---\nAna', 'Approved :)', 'Approved\n\nSent from my iPhone', 'Approved\nSendt fra min iPhone',
  'Approved\nObtenir Outlook pour iOS<https://aka.ms/o0ukef>', 'Approved\niPhoneから送信', 'Approved\n发自我的iPhone', 'Approved\niPhone\'umdan gönderildi', 'Sorry for the delay, approved.', 'Approved / approve',
  '[cid:image001.png@01DB5A] Approved', 'Approved\n\nMany thanks Ben,\nAna',
];

/** Each says something beside the word, or not the word. */
const NEVER = [
  'Not approved', 'not Approved.', 'Approved?', 'Approved once finance agrees', 'Approved, once finance agrees', 'Approved. But only one.', 'Approved\nbut please ask for a discount', 'Rejected - too expensive',
  'Approved or rejected, I do not mind', 'Approved/Rejected', 'Approved\nRejected', 'Approved, not rejected', '~~Approved~~', 'Aproved', 'Fine by me', 'Ok', 'Yes', '👍', 'I will tell you on Monday', '',
  'Approved 2 of 3', 'Approved: 1, 3', 'Approved up to 500', 'Approved (tentatively)', 'Approved ❌', 'Approved 🤔', 'Approved…?', 'Un-approved', 'Unapproved', 'Pre-approved', 'Approved by whom', 'Consider it approved',
  'Approved\n> wait for finance', 'Approved\nFor iPad', 'Approved\niPad not yet', 'Approved\nSent it to finance first', 'Approved\nhttps://docs.example/conditions', 'Approved Ben?', 'Is it approved', 'Thanks Approved', 'Approved\nDo not order yet',
  'Approved\nNOT', 'Approved\nno', 'No\nApproved', 'Approved, no', 'Hi Ben, WAIT\nApproved', 'Approved\n\nAna\nPS only if the price holds', 'Approved\nRegards\nAna\nPlease wait until Friday',
];

describe('D-444 §10 — one word and nothing else', () => {
  it.each(COUNTS)('counts: %j', (said) => { expect(read(said)).toBe('approved'); });
  it.each(NEVER)('does not count: %j', (said) => { expect(['other', 'signed']).toContain(read(said)); });

  it('passes over nothing else, wherever it stands', () => {
    const more = ['not', 'no', 'wait', 'if the price holds', 'only two', 'but', 'later', 'tbc', '?', '50%', '❌', 'nicht', 'pas encore', '但是', 'ただし', 'не'];
    const slipped: string[] = [];
    for (const said of COUNTS) {
      const lines = said.split('\n');
      for (const extra of more) {
        for (let at = 0; at <= lines.length; at++) slipped.push([...lines.slice(0, at), extra, ...lines.slice(at)].join('\n'));
        lines.forEach((line, at) => {
          const parts = line.split(' ');
          for (let i = 0; i <= parts.length; i++) {
            slipped.push([...lines.slice(0, at), [...parts.slice(0, i), extra, ...parts.slice(i)].join(' '), ...lines.slice(at + 1)].join('\n'));
          }
        });
      }
    }
    expect(slipped.length).toBeGreaterThan(3000);
    expect(slipped.filter((said) => read(said) === 'approved')).toEqual([]);
  });

  it.each([
    [['Genehmigt', 'Abgelehnt'], 'Hallo Ben,\n\ngenehmigt.\n\nMit freundlichen Grüßen\ni. A. Ana Silva', 'Genehmigt'],
    [['Genehmigt', 'Abgelehnt'], 'nicht genehmigt', 'other'],
    [['Approuvé', 'Refusé'], 'Bonjour,\nApprouve\nCordialement,\nAna', 'Approuvé'],
    [['Aprobado', 'Rechazado'], 'Buenos días Ben: aprobado. ¡Gracias!', 'Aprobado'],
    [['Onaylandı', 'Reddedildi'], 'Merhaba,\nONAYLANDI\nTeşekkürler', 'Onaylandı'],
    [['Утверждено', 'Отклонено'], 'Добрый день!\nУтверждено.\nС уважением,\nAna', 'Утверждено'],
    [['同意', '不同意'], '您好，同意。谢谢！', '同意'],
    [['同意', '不同意'], '不同意', '不同意'],
    [['同意'], '不同意', 'other'],
    [['同意'], '同意，但是要等财务', 'other'],
    [['承認', '却下'], 'お疲れ様です。\n承認\nよろしくお願いします。', '承認'],
    [['승인', '반려'], '안녕하세요\n승인\n감사합니다', '승인'],
    [['موافق', 'مرفوض'], 'مرحبا،\nموافق\nشكرا', 'موافق'],
    [['Εγκρίθηκε', 'Απορρίφθηκε'], 'Καλημέρα,\nεγκριθηκε;', 'other'],
    [['Εγκρίθηκε', 'Απορρίφθηκε'], 'Καλημέρα,\nΕΓΚΡΙΘΗΚΕ\nΕυχαριστώ', 'Εγκρίθηκε'],
    [['Not now', 'Go ahead'], 'Hi Ben, not now. Thanks', 'Not now'],
    [['O.K.', 'No'], 'ok', 'other'],
    [['O.K.', 'No'], 'O.K.', 'O.K.'],
    [['Yes', 'No'], 'Yes please', 'other'],
    [['Yes', 'No'], 'No, thanks', 'No'],
  ])('reads any language: %j %j', (list, said, value) => { expect(read(said, words(...list))).toBe(value); });

  it('keeps two words apart that only an accent parts, and joins them otherwise', () => {
    const pair = words('Sì', 'Si');
    expect([read('sì', pair), read('SI', pair), read('Sí', pair)]).toEqual(['Sì', 'Si', 'other']);
    expect(read('REFUSE', words('Refusé'))).toBe('Refusé');
  });

  it('tells a thank-you from an answer', () => {
    expect(['Thanks!', 'Hi Ben, many thanks. Ana', 'Danke\nAna Silva', '谢谢'].map((said) => read(said))).toEqual(Array(4).fill('only_thanks'));
    expect(['Yes, thanks', 'Thanks 👍', '🙂', 'Ana', 'Hi Ben', 'Thanks, will look at it', 'Thanks\nbut no'].map((said) => read(said))).toEqual(Array(7).fill('other'));
  });
});

describe('D-444 §10 — a signature is known once the owner has seen it', () => {
  const SIGNED = 'Hi Ben,\n\nApproved\n\nKind regards\nAna Silva\nHead of Purchasing | Northwind Ltd\n+44 20 7946 0000\nwww.northwind.example<https://www.northwind.example/?t=81>';
  const NOTICE = 'This email and any attachment are confidential and meant for the person named above. If you are not that person, tell the sender and delete it.';
  const signature = (said: string, seen: readonly string[] = []) => readWordAlone(said, CASES, ANA, (digest) => seen.includes(digest));

  it('asks about lines it has not seen, and no longer about those it has', () => {
    const first = signature(SIGNED);
    expect(first).toEqual({ kind: 'signed', value: 'approved', signature: ['Head of Purchasing | Northwind Ltd', '+44 20 7946 0000', 'www.northwind.example'].map(signatureLineDigest) });
    const seen = first.kind === 'signed' ? first.signature : [];
    // A new address behind the same link, and the other answer: still the same signature.
    expect(signature(SIGNED.replace('t=81', 't=82').replace('Approved', 'rejected.'), seen)).toEqual({ kind: 'word', value: 'rejected' });
    expect(signature(`${SIGNED}\nPlease wait for finance.`, seen)).toEqual({ kind: 'signed', value: 'approved', signature: [signatureLineDigest('Please wait for finance.')] });
    // Known below the answer is not known in place of one, nor above it.
    expect(signature('Approved once finance agrees\nAna Silva\nHead of Purchasing | Northwind Ltd', seen)).toEqual({ kind: 'other' });
  });

  it('knows a signature without a name by the company, a number or an address in it', () => {
    for (const line of ['Northwind Ltd, London', 'Tel. 020 7946 0000', 'ana@silva.example']) {
      expect(signature(`Approved\n${line}\nMon to Thu`)).toMatchObject({ kind: 'signed', value: 'approved' });
    }
    expect(signature('Approved\nMon to Thu')).toEqual({ kind: 'other' });
  });

  it('takes a long notice or a company\'s warning for one, above the answer too', () => {
    for (const said of [`Approved\n\n${NOTICE}`, `CAUTION: this email is from outside.\n\nApproved`, `[EXTERNAL]\nApproved`]) {
      const first = signature(said);
      expect(first).toMatchObject({ kind: 'signed', value: 'approved' });
      expect(signature(said, first.kind === 'signed' ? first.signature : [])).toEqual({ kind: 'word', value: 'approved' });
    }
    expect(signature(`Not approved\n\n${NOTICE}`)).toEqual({ kind: 'other' });
  });

  it('never learns from an endless email', () => {
    expect(signature(`Approved\nAna\n${Array.from({ length: 80 }, (_, i) => `line ${String(i)}`).join('\n')}`)).toEqual({ kind: 'other' });
    expect(signature(`Approved\nAna\n${'x'.repeat(20_000)}`)).toEqual({ kind: 'other' });
  });
});

describe('D-444 §10 — read from an email', () => {
  const KIND: MailFactTypeSpec = {
    id: 'custom_answers_purchase_request', name: 'Answers to Purchase request', description: '', states: [], notices: [], identity: [['answered_email']],
    variables: [{ name: 'answer', kind: 'enum', values: ['approved', 'rejected'], required: true, description: '' }, { name: 'answered_email', kind: 'id', required: false, description: '' }],
  };
  const template: MailTemplateDefinition = {
    name: 'Answers', type: KIND.id, entrance: { conditions: [{ field: 'from', op: 'is', value: ANA.address }, { field: 'subject', op: 'contains', value: 'Purchase request' }], variables: [] },
    rules: [
      { target: { variable: 'answer' }, source: 'body', find: { kind: 'word_alone', cases: CASES } },
      { target: { variable: 'answered_email' }, source: 'header', header: 'In-Reply-To', find: { kind: 'pattern', pattern: '([^<>\\s]+@[^<>\\s]+)' } },
    ], html: false, ai: { enabled: false }, ask_owner: 'answer',
  };
  const email = (body_text: string, subject = 'Re: Purchase request 47'): MailFactSourceEmail => ({
    subject, body_text, html: null, from_address: ANA.address, from_name: ANA.name, headers: { 'in-reply-to': '<q47@owner.example>' }, labels: [], relationships: [], attachments: [],
  });
  const fact = (body: string, subject?: string, seen?: SignatureSeen) => {
    const outcome = runRulesPass(template, KIND, email(body, subject), seen);
    return outcome.kind === 'facts' ? outcome.facts[0]! : null;
  };
  const ASKED = ['Two chairs, 420 EUR.', '', 'Please reply with one word:', 'Approved', 'Rejected', '', 'Tom'];
  const quoted = ASKED.map((line) => `> ${line}`);
  const SHAPES: Readonly<Record<string, (said: string) => readonly string[]>> = {
    alone: (said) => [said],
    Gmail: (said) => [said, '', 'On Wed, 30 Dec 2026 at 09:12, Tom <tom@owner.example> wrote:', '', ...quoted],
    iPhone: (said) => [said, '', 'Sent from my iPhone', '', '> On Dec 30, 2026, at 9:12 AM, Tom <tom@owner.example> wrote:', '> ', ...quoted],
    'below the quote': (said) => ['On Wed, 30 Dec 2026 at 09:12, Tom <tom@owner.example> wrote:', '', ...quoted, '', said],
    'Outlook on the web': (said) => [said, '', '________________________________', 'From: Tom <tom@owner.example>', 'Sent: Wednesday, December 30, 2026 9:12 AM', 'To: Ana <ana.silva@northwind.example>', 'Subject: Purchase request 47', '', ...ASKED],
    'German Outlook': (said) => [said, '', 'Von: Tom <tom@owner.example>', 'Gesendet: Mittwoch, 30. Dezember 2026 09:12', 'An: Ana <ana.silva@northwind.example>', 'Betreff: Purchase request 47', '', ...ASKED],
    'Chinese Outlook': (said) => [said, '', '发件人: Tom <tom@owner.example>', '发送时间: 2026年12月30日 9:12', '收件人: Ana <ana.silva@northwind.example>', '主题: Purchase request 47', '', ...ASKED],
  };
  it.each(Object.entries(SHAPES))('without the question it answers: %s', (_name, shape) => {
    const answer = (said: string) => fact(shape(said).join('\n'))!.variables.answer;
    expect(['Approved', 'REJECTED.', 'Hello Tom,\n\napproved\n\nThanks, Ana'].map(answer)).toEqual(['approved', 'rejected', 'approved']);
    expect(['Rejected, too expensive.', 'Let me check first.', 'Not approved', 'Approved\n\nBut please ask for a discount.', ''].map(answer)).toEqual(Array(5).fill(null));
  });

  it('says what there was in place of an answer, and belongs to the email it answers', () => {
    expect(fact('Approved')).toMatchObject({ variables: { answer: 'approved', answered_email: 'q47@owner.example' }, complete: true });
    expect(fact('Approved')).not.toHaveProperty('unread_answer');
    expect(fact('Approved once finance agrees')).toMatchObject({ variables: { answer: null }, missing: ['answer'], unread_answer: {} });
    expect(fact('Thanks!')!.unread_answer).toEqual({ only_thanks: true });
    const signed = fact('Approved\nAna Silva\nHead of Purchasing')!;
    expect(signed).toMatchObject({ variables: { answer: null }, unread_answer: { value: 'approved', signature: [signatureLineDigest('Head of Purchasing')] } });
    const asked: string[] = [];
    expect(fact('Approved\nAna Silva\nHead of Purchasing', undefined, (address, digest) => { asked.push(address); return digest === signatureLineDigest('Head of Purchasing'); })!.variables.answer).toBe('approved');
    expect(new Set(asked)).toEqual(new Set([ANA.address]));
  });

  it('knows what Outlook says the email answers, which is no header there', () => {
    const outlook = { ...email('Approved'), headers: {}, in_reply_to: '<AM0PR@owner.example>' };
    const outcome = runRulesPass(template, KIND, outlook);
    expect(outcome.kind === 'facts' ? outcome.facts[0]!.variables.answered_email : null).toBe('AM0PR@owner.example');
  });

  it('reads an email that is no reply the same way', () => {
    expect([fact('Approved', 'Purchase request 47')!.variables.answer, fact('The status is: Approved', 'Purchase request 47')!.variables.answer]).toEqual(['approved', null]);
  });
});
