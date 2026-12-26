// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-part-5b-lead-crm-shipped.test.ts so the other tests can ship.
import { describe, expect, it } from 'vitest';
import { aiAutomationLeadAskMessage, type AiAutomationLeadWhy } from '../ai-automation/lead.js';
import { aiAutomationLeadSaid } from '../ai-automation/lead-crm.js';

describe('D-410 part 5b, step 2 — the ask\'s words for a CRM (§7.3)', () => {
  const ask = { title: 'Oak desks', variables: { need: 'oak desks', scope: '20 units' } };
  const close = { kind: 'crm', vendor: 'Close', record: 'lead', emails_new_leads: true, has_lead: false } as const;

  it('says where, and whether the CRM emails the person', () => {
    expect(aiAutomationLeadAskMessage(ask, close, 'Ana Ruiz').text.split('\n').at(-1))
      .toBe('Create the lead makes a lead in Close for Ana Ruiz; Close emails new leads, so Ana Ruiz gets an email.');
    expect(aiAutomationLeadAskMessage(ask, close).text.split('\n').at(-1))
      .toBe('Create the lead makes a lead in Close for them; Close emails new leads, so they get an email.');
    expect(aiAutomationLeadAskMessage(ask, { ...close, emails_new_leads: false }, 'Ana Ruiz').text.split('\n').at(-1))
      .toBe('Create the lead makes a lead in Close for Ana Ruiz.');
    expect(aiAutomationLeadAskMessage(ask, { ...close, has_lead: true, emails_new_leads: false }).text.split('\n').at(-1))
      .toBe('They have a lead in Close already: Create the lead keeps this conversation with it, or makes a new one if it '
        + 'is gone from Close.');
  });

  it('an ask that comes again says why first, under its own title', () => {
    const failed = aiAutomationLeadAskMessage(ask, close, 'Ana Ruiz',
      { kind: 'failed', vendor: 'Close', record: 'lead', why: { kind: 'other', said: 'Invalid email.  ' } });
    expect(failed.title).toBe('AI automation: the lead was not made');
    expect(failed.text.split('\n')[0]).toBe('Close did not make the lead: Invalid email.');
    const unread = aiAutomationLeadAskMessage(ask, close, 'Ana Ruiz', {
      kind: 'unread', vendor: 'Close', record: 'lead', why: { kind: 'held' },
    });
    expect(unread.title).toBe('AI automation: the lead was not made');
    expect(unread.text.split('\n')[0])
      .toBe('Recued could not read Ana Ruiz\'s lead in Close, so it made no other: reading it asks you first.');
    const unknown = aiAutomationLeadAskMessage(ask, close, 'Ana Ruiz', { kind: 'unknown', vendor: 'Close', record: 'lead' });
    expect(unknown.title).toBe('AI automation: check a lead');
    expect(unknown.text.split('\n')[0])
      .toBe('Recued cannot tell whether Close made the lead: look in Close before you create it again.');
    // The rest reads as the first ask did.
    expect(failed.text.split('\n').slice(1)).toEqual(aiAutomationLeadAskMessage(ask, close, 'Ana Ruiz').text.split('\n'));
  });

  it('says why in the owner\'s words, and what to do where there is something to do', () => {
    const line = (why: AiAutomationLeadWhy, kind: 'failed' | 'unread' = 'failed') =>
      aiAutomationLeadAskMessage(ask, close, undefined, { kind, vendor: 'Close', record: 'lead', why }).text.split('\n')[0];
    expect(line({ kind: 'not_installed' }))
      .toBe('Close did not make the lead: the Close pack is not installed; install it, then create the lead again.');
    expect(line({ kind: 'sign_in' }))
      .toBe('Close did not make the lead: Close refused your connection\'s sign-in; check it in Settings, then create the lead again.');
    expect(line({ kind: 'busy' }))
      .toBe('Close did not make the lead: Close asked Recued to slow down; create the lead again in a few minutes.');
    expect(line({ kind: 'refused' })).toBe('Close did not make the lead: Close refused it.');
    expect(line({ kind: 'unreachable' }, 'unread')).toBe('Recued could not read their lead in Close, so it made no other: '
      + 'Close did not answer, or answered with an error; create the lead again in a while.');
    expect(line({ kind: 'unclear' }, 'unread')).toBe('Recued could not read their lead in Close, so it made no other: '
      + 'Close\'s answer did not hold it, nor say it is gone; create the lead again in a while.');
    // Words cut short keep their "…", with no full stop after it.
    expect(line({ kind: 'other', said: 'The run said a great deal…' })).toBe('Close did not make the lead: The run said a great deal…');
  });

  it('a run\'s own words are cut at a word, never inside one', () => {
    expect(aiAutomationLeadSaid('  Invalid\n  email.  ')).toBe('Invalid email.');
    const long = aiAutomationLeadSaid(`${'word '.repeat(80)}end`);
    expect(long).toMatch(/^(word )+word…$/u);
    expect(long.length).toBeLessThanOrEqual(301);
    // One word longer than the bound is cut where the bound is.
    expect(aiAutomationLeadSaid('x'.repeat(400))).toBe(`${'x'.repeat(300)}…`);
    // Text the bound ends inside a clause loses the clause's dangling marks.
    expect(aiAutomationLeadSaid(`${'a'.repeat(250)} (b, ${'c'.repeat(60)}`)).toBe(`${'a'.repeat(250)} (b…`);
  });
});
