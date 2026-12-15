/** D-410 slice 12a, step 1 — the stop list's rule (Purpose, §3.2; `outreach-stop-list.ts`): whom a message declared
 *  outreach reaches, and the refusal it gives for anyone on the list. Each refusal is paired with the call it lets go. */
import { describe, expect, it } from 'vitest';

import type { ContactStopListEntry } from '../contact.js';
import { isAiAutomationDigestRefusalCause } from '../ai-automation-settings.js';
import { kernelOpTerms } from '../kernel-op-terms.js';
import { KERNEL_OP_REGISTRY } from '../kernel-op-registry.js';
import type { OpTermDeclaration } from '../op-terms.js';
import {
  STOP_LIST_READ, STOP_LIST_WORDS, outreachRecipientsOf, stopListRefusalOf, stopListSays,
} from '../outreach-stop-list.js';

const pieces = {
  discloses: { from: [{ arg: 'body' }] }, measure: { kind: 'count' }, promises: { from: [{ arg: 'body' }] },
} as const;
const send = (purpose: 'answer' | 'notice' | 'outreach', kind: 'person' | 'list' = 'person'): OpTermDeclaration => ({
  term: 'send', ...pieces, purpose: { is: purpose },
  counterparty: { kind, from: kind === 'person' ? [{ arg: 'to' }, { arg: 'cc' }] : [{ arg: 'list_id' }] },
});
const OUTREACH = send('outreach');

const asked: ContactStopListEntry = { added_at: 1, added_by: 'automation', dish_id: 'dsh_1', case_id: 'case-1',
  message: { record_id: 'mail-9', subject: 'Re: your quote' } };
const listed = (...emails: string[]) => (email: string): ContactStopListEntry | undefined =>
  (emails.includes(email) ? asked : undefined);

describe('D-410 slice 12a — whom a message reaches, read as addresses', () => {
  it('reads display names, lists in one string, arrays and objects, each address once, canonical', () => {
    expect(outreachRecipientsOf(OUTREACH, { to: 'Ana Ruiz <Ana@Example.test>, bo@example.test; "Cy, Jr" <cy@example.test>' }))
      .toEqual(['ana@example.test', 'bo@example.test', 'cy@example.test']);
    expect(outreachRecipientsOf(OUTREACH, { to: ['ana@example.test', { email: 'BO@example.test' }], cc: { address: 'ana@example.test' } }))
      .toEqual(['ana@example.test', 'bo@example.test']);
    expect(outreachRecipientsOf(OUTREACH, { to: 'ana@example.test' })).toEqual(['ana@example.test']);
    expect(outreachRecipientsOf(OUTREACH, {})).toEqual([]);
  });

  it('cannot read a name with no address, an object with none, or a number: none of them is checked', () => {
    expect(outreachRecipientsOf(OUTREACH, { to: 'Ana Ruiz' })).toBeUndefined();
    expect(outreachRecipientsOf(OUTREACH, { to: 'ana@example.test', cc: { name: 'Bo' } })).toBeUndefined();
    expect(outreachRecipientsOf(OUTREACH, { to: 42 })).toBeUndefined();
  });

  it('reads a counterparty the Prepared read names, and cannot read one it was not given', () => {
    const fromRead: OpTermDeclaration = { ...OUTREACH, counterparty: { kind: 'person', from: [{ read: 'customer.email' }] } };
    expect(outreachRecipientsOf(fromRead, {}, { customer: { email: 'ana@example.test' } })).toEqual(['ana@example.test']);
    expect(outreachRecipientsOf(fromRead, {})).toBeUndefined();
  });
});

describe('D-410 slice 12a — the stop list holds outreach back, and only outreach', () => {
  it('refuses outreach to anyone on the list, naming them and the owner\'s fix; lets it go to anyone else', () => {
    const refusal = stopListRefusalOf([OUTREACH], { to: 'bo@example.test', cc: ['Ana <ana@example.test>'] }, listed('ana@example.test'));
    expect(refusal).toEqual({
      cause: 'stop_list', term: 'send', record: { kind: 'contact', id: 'ana@example.test', read_op: STOP_LIST_READ },
      words: 'ana@example.test asked to stop getting messages they did not ask for, so this one was not sent.',
      fix: STOP_LIST_WORDS.fix,
    });
    expect(stopListRefusalOf([OUTREACH], { to: 'bo@example.test' }, listed('ana@example.test'))).toBeUndefined();
  });

  it('says whose word put a person on it: theirs, through an automation, or the owner\'s', () => {
    expect(stopListSays('ana@example.test', { added_by: 'automation' })).toContain('asked to stop');
    expect(stopListSays('ana@example.test', { added_by: 'owner' }))
      .toBe('ana@example.test is on your stop list, so this message nobody asked for was not sent.');
  });

  it('does not hold back an answer or a notice, nor a message to a list, which names no person', () => {
    const everyone = () => asked;
    expect(stopListRefusalOf([send('answer')], { to: 'ana@example.test' }, everyone)).toBeUndefined();
    expect(stopListRefusalOf([send('notice')], { to: 'ana@example.test' }, everyone)).toBeUndefined();
    expect(stopListRefusalOf([send('outreach', 'list')], { list_id: 'all-customers' }, everyone)).toBeUndefined();
    expect(stopListRefusalOf([{ term: 'send', ...pieces, counterparty: { kind: 'person', from: [{ arg: 'to' }] } }],
      { to: 'ana@example.test' }, everyone)).toBeUndefined();
    expect(stopListRefusalOf(undefined, { to: 'ana@example.test' }, everyone)).toBeUndefined();
  });

  it('fails closed: no list to read, a lookup that throws, or a recipient it cannot read refuses outreach', () => {
    const args = { to: 'ana@example.test' };
    expect(stopListRefusalOf([OUTREACH], args, undefined)).toMatchObject({
      cause: 'stop_list', words: STOP_LIST_WORDS.unreadable_list.says, fix: STOP_LIST_WORDS.unreadable_list.fix,
    });
    expect(stopListRefusalOf([OUTREACH], args, () => { throw new Error('database is locked'); }))
      .toMatchObject({ cause: 'stop_list', record: { id: 'ana@example.test' }, words: STOP_LIST_WORDS.unreadable_list.says });
    expect(stopListRefusalOf([OUTREACH], { to: 'Ana Ruiz' }, listed()))
      .toMatchObject({ cause: 'stop_list', words: STOP_LIST_WORDS.unreadable_recipient.says });
    // A notice is not checked, so nothing has to be read for it.
    expect(stopListRefusalOf([send('notice')], args, undefined)).toBeUndefined();
  });

  it('reads the Prepared read a term was given', () => {
    const fromRead: OpTermDeclaration = { ...OUTREACH, counterparty: { kind: 'person', from: [{ read: 'customer.email' }] } };
    const prepared = () => ({ customer: { email: 'ana@example.test' } });
    expect(stopListRefusalOf([fromRead], {}, listed('ana@example.test'), prepared)).toMatchObject({ cause: 'stop_list' });
    expect(stopListRefusalOf([fromRead], {}, listed('bo@example.test'), prepared)).toBeUndefined();
  });

  it('the digest counts it, in words that name neither the call nor the person', () => {
    expect(isAiAutomationDigestRefusalCause('stop_list')).toBe(true);
  });
});

describe('D-410 slice 12a — the stop list is checked where outreach can be sent', () => {
  // The catalog gateway checks every pack op's terms; a kernel op's admission does not run the check. No kernel op
  // declares outreach, so none can pass unchecked: one that does must be checked on the kernel path first.
  it('no kernel op declares outreach', () => {
    const outreach = KERNEL_OP_REGISTRY.map((entry) => entry.op)
      .filter((op) => (kernelOpTerms(op) ?? []).some((declaration) => declaration.purpose?.is === 'outreach'));
    expect(outreach).toEqual([]);
    expect(KERNEL_OP_REGISTRY.length).toBeGreaterThan(50);
  });
});
