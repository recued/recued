/** D-410 ruling 16, part 2 — the host's reader of mail fact evidence (§3.8): the call's thing's facts, newest first,
 *  from the people the check names only, each saying why it cannot vouch when it cannot: an unauthenticated sender,
 *  the owner's own mailbox, mail sent automatically, the one the action is for, a value the AI read. */
import { describe, expect, it } from 'vitest';
import type { MailFact, MailFactEmailRef, OwnerCheckMailFactSource, OwnerCheckRecipeSource } from '@recued/contracts';

import { createOwnerCheckSourceReader, type OwnerCheckMailSeen, type OwnerCheckRecipeRun } from '../owner-check-sources.js';

const SOURCE: OwnerCheckMailFactSource = {
  kind: 'mail_fact', type: 'bill', from: ['super@ownercompany.example', 'cfo@ownercompany.example'],
  identity: { issuer: { value: 'Acme Supplies' }, invoice_number: 'body.bill_id' },
};
const fact = (fact_id: string, email: string, email_at: number, extra: Partial<MailFact> = {}): MailFact => ({
  fact_id, type: 'bill', template_id: 't1', email: { slug: 'gmail', record_id: email }, email_at, position: 0,
  identity_keys: [], thing_id: 'th1',
  variables: { issuer: 'Acme Supplies', invoice_number: 'INV-7', amount_due: { amount: '125.00', currency: 'USD' } },
  passes: { issuer: 'rule', invoice_number: 'rule', amount_due: 'rule' }, data: {}, missing: [], refused: [], complete: true,
  source_hash: 'h', revision: 1, created_at: email_at, ...extra,
} as MailFact);
const mail = (from: string, extra: Partial<OwnerCheckMailSeen> = {}): OwnerCheckMailSeen => ({
  from, sender_check: 'pass', mailbox_address: 'owner@ownercompany.example', ...extra });

const reader = (facts: MailFact[], mails: Record<string, OwnerCheckMailSeen>) => {
  const asked: Array<{ type: string; identity: Readonly<Record<string, string>> }> = [];
  const read = createOwnerCheckSourceReader({
    findFacts: (type, identity) => { asked.push({ type, identity }); return facts; },
    readMail: (ref: MailFactEmailRef) => mails[ref.record_id] ?? null,
  });
  return { asked, read };
};
const call = { 'body.bill_id': 'INV-7', 'body.payee': 'acct_ana' };
const ask = { source: SOURCE, args: call, counterparty: ['acct_ana'], compares: ['invoice_number', 'amount_due', 'issuer'] };

describe('D-410 ruling 16, part 2 — reading a check\'s emailed evidence', () => {
  it('finds the call\'s thing by its identity, and gives its facts from the people named, newest first', async () => {
    const { asked, read } = reader(
      [fact('f_old', 'm1', 1_000), fact('f_new', 'm2', 3_000), fact('f_stranger', 'm3', 2_000)],
      { m1: mail('"Super" <Super@OwnerCompany.example>'), m2: mail('cfo@ownercompany.example'), m3: mail('mallory@elsewhere.example') },
    );
    const out = await read(ask);
    expect(asked).toEqual([{ type: 'bill', identity: { issuer: 'Acme Supplies', invoice_number: 'INV-7' } }]);
    // A stranger's email about the same bill is not this check's evidence at all.
    expect(out).toEqual({ pieces: [
      { evidence_id: 'f_new', record: fact('f_new', 'm2', 3_000).variables },
      { evidence_id: 'f_old', record: fact('f_old', 'm1', 1_000).variables },
    ] });
  });

  it('says why each that cannot vouch cannot, whatever it says', async () => {
    const facts = [
      fact('f_forged', 'm1', 6_000), fact('f_own', 'm2', 5_000), fact('f_auto', 'm3', 4_000),
      fact('f_self', 'm4', 3_000), fact('f_ai', 'm5', 2_000, { passes: { issuer: 'rule', invoice_number: 'rule', amount_due: 'ai' } }),
      fact('f_waiting', 'm6', 1_000, { ai: { state: 'waiting', since: 1 } } as Partial<MailFact>),
    ];
    const { read } = reader(facts, {
      m1: mail('super@ownercompany.example', { sender_check: 'unknown' }),
      m2: mail('owner@ownercompany.example'),
      m3: mail('super@ownercompany.example', { automatic: true }),
      m4: mail('cfo@ownercompany.example'),
      m5: mail('super@ownercompany.example'),
      m6: mail('super@ownercompany.example'),
    });
    const out = await read({ ...ask, source: { ...SOURCE, from: [...SOURCE.from, 'owner@ownercompany.example'] },
      counterparty: ['CFO@ownercompany.example'] });
    if (!('pieces' in out)) throw new Error('expected pieces');
    expect(out.pieces.map((piece) => [piece.evidence_id, piece.cannot])).toEqual([
      ['f_forged', 'its email\'s sender did not pass authentication'],
      ['f_own', 'it came from your own mailbox, which Recued sends as'],
      ['f_auto', 'it was sent automatically, not by a person'],
      ['f_self', 'it came from the one the action is for'],
      ['f_ai', 'the AI read a value it compares'],
    ]);
  });

  it('a call that does not name its thing has no email about it; a server with no facts cannot read one', async () => {
    const { asked, read } = reader([fact('f1', 'm1', 1)], { m1: mail('super@ownercompany.example') });
    expect(await read({ ...ask, args: {} })).toEqual({ pieces: [] });
    expect(asked).toEqual([]);
    const none = createOwnerCheckSourceReader({ readMail: () => null });
    expect(await none(ask)).toEqual({ unreadable: 'this server keeps no mail facts' });
    // An email no longer kept vouches for nothing.
    expect(await reader([fact('f1', 'gone', 1)], {}).read(ask)).toEqual({ pieces: [] });
  });
});

describe('D-410 ruling 16, part 5 — reading a recipe\'s output as a check\'s evidence', () => {
  const RECIPE: OwnerCheckRecipeSource = {
    kind: 'recipe', recipe_id: 'approval-of-bill', config: { bill: 'body.bill_id', region: { value: 'eu' } }, section: 'Approval',
    recipe_hash: 'a'.repeat(64),
  };
  const running = (run: OwnerCheckRecipeRun) => {
    const asked: Array<{ recipe_id: string; config: Readonly<Record<string, unknown>>; recipe_hash: string }> = [];
    const read = createOwnerCheckSourceReader({ readMail: () => null, runRecipe: async (input) => { asked.push(input); return run; } });
    return { asked, read: (args: Record<string, unknown>, source: OwnerCheckRecipeSource = RECIPE) =>
      read({ source, args, counterparty: [], compares: [] }) };
  };
  const approval = { id: 'ap_1', payee: 'acct_ana', approved: '125.00' };

  it('runs it as it was proven, its settings from the call\'s values or written, and gives the output the check names', async () => {
    const { asked, read } = running({ sections: [{ label: 'Note', data: 'x' }, { label: 'Approval', data: approval }] });
    expect(await read({ 'body.bill_id': 'b1' })).toEqual({ pieces: [{ record: approval }] });
    expect(asked).toEqual([{ recipe_id: 'approval-of-bill', config: { bill: 'b1', region: 'eu' }, recipe_hash: 'a'.repeat(64) }]);
  });

  it('cannot read it for a call that gives no value it needs, an output it does not show once, or one holding no record', async () => {
    const { asked, read } = running({ sections: [{ label: 'Approval', data: approval }] });
    expect(await read({})).toEqual({ unreadable: 'the call gives no "body.bill_id" for its recipe\'s bill' });
    expect(await read({ 'body.bill_id': { nested: true } })).toEqual({ unreadable: 'the call gives no "body.bill_id" for its recipe\'s bill' });
    expect(asked).toEqual([]);
    expect(await running({ sections: [] }).read({ 'body.bill_id': 'b1' })).toEqual({ unreadable: 'its recipe showed no "Approval"' });
    expect(await running({ sections: [{ label: 'Approval', data: approval }, { label: 'Approval', data: approval }] })
      .read({ 'body.bill_id': 'b1' })).toEqual({ unreadable: 'its recipe showed "Approval" 2 times' });
    expect(await running({ sections: [{ label: 'Approval', data: 'approved' }] }).read({ 'body.bill_id': 'b1' }))
      .toEqual({ unreadable: 'its recipe\'s "Approval" holds no record' });
    expect(await running({ unreadable: 'its recipe waits for your approval' }).read({ 'body.bill_id': 'b1' }))
      .toEqual({ unreadable: 'its recipe waits for your approval' });
  });

  it('a check never proven for its recipe runs nothing, and a server with no runner reads none', async () => {
    const { asked, read } = running({ sections: [{ label: 'Approval', data: approval }] });
    const { recipe_hash: _, ...unproven } = RECIPE;
    expect(await read({ 'body.bill_id': 'b1' }, unproven)).toEqual({ unreadable: 'its recipe was never proven for it: write the check again' });
    expect(asked).toEqual([]);
    const bare = createOwnerCheckSourceReader({ readMail: () => null });
    expect(await bare({ source: RECIPE, args: { 'body.bill_id': 'b1' }, counterparty: [], compares: [] }))
      .toEqual({ unreadable: 'this server runs no recipe for a check' });
  });
});
