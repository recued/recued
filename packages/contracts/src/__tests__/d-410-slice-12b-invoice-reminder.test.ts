/** D-410 slice 12b, the server's part (the owner's ruling, 2026-12-12: "go with A") — each payment reminder is Recued's
 *  own text, made from the invoice's number, what is owed on it and its due date, never the AI's: its words, the call it
 *  is decided as (its terms, its key, its rows, and the rule that asks when its client's email changed), the ask the
 *  owner answers, the notice of a case that needs them, how it is learned, and, its third part, what a client's reply
 *  about their invoice does to its case. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_PAYMENT_REMIND, AI_AUTOMATION_REPLY_TOOL, aiAutomationPaymentReminderSettles, aiAutomationReplyTerms,
  parseAiAutomationInvoiceReminders,
} from '../ai-automation.js';
import { aiAutomationActionWords } from '../ai-automation-playbook.js';
import {
  AI_AUTOMATION_INVOICE_ASK_KIND, AI_AUTOMATION_INVOICE_ASK_OPTIONS, AI_AUTOMATION_PAYMENT_REMINDER_ATOM,
  AI_AUTOMATION_PAYMENT_REMINDER_WORDS, aiAutomationInvoiceAmountWords, aiAutomationInvoiceAskMessage, aiAutomationInvoiceCaseKey,
  aiAutomationInvoiceClientOf, aiAutomationInvoiceDayWords, aiAutomationInvoiceNotice, aiAutomationInvoiceOwes,
  aiAutomationPaymentReminderCall, aiAutomationPaymentReminderEmail, isAiAutomationInvoiceCaseKey, isAiAutomationInvoiceKey,
  parseAiAutomationInvoiceAskPayload, type AiAutomationInvoiceFacts,
} from '../ai-automation-invoice.js';
import { aiAutomationLearnedWhat } from '../ai-automation-learning.js';
import { newGettingPaidCaseLife, stepGettingPaidCase, type GettingPaidCaseLife } from '../ai-automation-playbook.js';

const FACTS: AiAutomationInvoiceFacts = {
  invoice_key: 'invoice-book:inv_12', ref: 'INV-12', client_name: 'Ana Lima', client_email: 'Ana@Example.test', currency: 'GBP',
  outstanding: '400.0000', due_on: '2026-12-15', status: 'open',
};
const DUE = Date.UTC(2026, 11, 15, 9);

describe('D-410 slice 12b — the reminder\'s words, Recued\'s own', () => {
  it('says the invoice, what is owed and its due date: on the day, then still unpaid, then asking for a date', () => {
    expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 1 })).toEqual({
      subject: 'Payment reminder: invoice INV-12',
      body: 'Hello Ana Lima,\n\nThis is a reminder that invoice INV-12 for £400.00 is due on 15 December 2026.\n\n'
        + 'If you have already paid it, thank you, and please reply to say so.',
    });
    expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 2 })?.body).toBe('Hello Ana Lima,\n\n'
      + 'This is a reminder that invoice INV-12 for £400.00 was due on 15 December 2026 and is still unpaid. Could you'
      + ' reply with the day it will be paid?\n\nIf you have already paid it, thank you, and please reply to say so.');
    expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 3 })?.body).toBe('Hello Ana Lima,\n\n'
      + 'This is a reminder that invoice INV-12 for £400.00 was due on 15 December 2026 and is still unpaid. Please pay it as'
      + ' soon as you can, or reply with the day it will be paid.\n\nIf you have already paid it, thank you, and please'
      + ' reply to say so.');
    // Every reminder of an invoice keeps one subject: the later ones go in its thread, as its ask shows them.
    expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 3 })?.subject).toBe('Payment reminder: invoice INV-12');
  });

  it('speaks for neither a company nor one person, greets nobody by name it does not have, and reads no clock', () => {
    // 2026-12-24 — "let us know" came from someone who works alone, until they changed whom it speaks for.
    for (const reminder of [1, 2, 3]) {
      expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder })?.body).not.toMatch(/\b(?:us|me|our|my|we|I)\b/u);
    }
    expect(aiAutomationPaymentReminderEmail({ facts: { ...FACTS, client_name: '  ' }, reminder: 1 })?.body).toMatch(/^Hello,\n\n/u);
    // The same invoice and reminder say the same thing whenever they are made: an ask answered the next day sends the
    // text its owner read.
    expect(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 1 })).toEqual(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 1 }));
  });

  it('says what is owed in its currency\'s form, and a day the same wherever it is read', () => {
    expect(aiAutomationInvoiceAmountWords('400.0000', 'GBP')).toBe('£400.00');
    expect(aiAutomationInvoiceAmountWords('1234.5', 'usd')).toBe('$1,234.50');
    expect(aiAutomationInvoiceAmountWords('400', 'XYZ')).toBe('XYZ 400.00');
    expect(aiAutomationInvoiceAmountWords('400', 'EURO')).toBe('400.00 EURO');
    expect(aiAutomationInvoiceAmountWords('', 'GBP')).toBeUndefined();
    expect(aiAutomationInvoiceAmountWords('four hundred', 'GBP')).toBeUndefined();
    expect(aiAutomationInvoiceDayWords('2026-12-15')).toBe('15 December 2026');
    expect(aiAutomationInvoiceDayWords('2026-02-30')).toBeUndefined();
    expect(aiAutomationInvoiceDayWords('15/12/2026')).toBeUndefined();
    expect(aiAutomationPaymentReminderEmail({ facts: { ...FACTS, due_on: undefined }, reminder: 1 })).toBeUndefined();
    expect(aiAutomationPaymentReminderEmail({ facts: { ...FACTS, outstanding: 'n/a' }, reminder: 1 })).toBeUndefined();
  });

  it('owes only an amount above zero, and reminds only an address an email can go to', () => {
    expect(aiAutomationInvoiceOwes(FACTS)).toBe(true);
    for (const outstanding of ['0', '0.0000', '-5', '', 'x']) expect(aiAutomationInvoiceOwes({ outstanding })).toBe(false);
    expect(aiAutomationInvoiceClientOf(FACTS)).toBe('ana@example.test');
    expect(aiAutomationInvoiceClientOf({ client_email: 'Ana Lima <ana@example.test>' })).toBe('ana@example.test');
    for (const client_email of [undefined, '', 'ana', 'ana@', 'a b@example.test']) {
      expect(aiAutomationInvoiceClientOf({ client_email })).toBeUndefined();
    }
  });
});

describe('D-410 slice 12b — the reminder as a call decided at its case', () => {
  const input = { facts: FACTS, reminder: 1, from: 'gmail-main' };

  it('goes to the client on the invoice, from the mailbox the setting names, as a notice settled once per reminder', () => {
    const call = aiAutomationPaymentReminderCall(input);
    expect(call).toEqual({
      ok: true,
      args: { invoice_key: 'invoice-book:inv_12', reminder: 1, to: 'ana@example.test', from: 'gmail-main',
        subject: 'Payment reminder: invoice INV-12', body: aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 1 })!.body },
      terms: aiAutomationReplyTerms('payment_reminder'),
      settles: aiAutomationPaymentReminderSettles('invoice-book:inv_12', 1),
      rows: [
        { label: 'Reminder', value: aiAutomationPaymentReminderEmail({ facts: FACTS, reminder: 1 })!.body },
        { label: 'To', value: 'ana@example.test' },
        { label: 'Subject', value: 'Payment reminder: invoice INV-12' },
        { label: 'Invoice', value: 'INV-12, Ana Lima' },
        { label: 'Which', value: 'Reminder 1 of 3' },
      ],
    });
    // Each reminder its own key: the second is not the first sent again.
    expect(aiAutomationPaymentReminderCall({ ...input, reminder: 2 })).toMatchObject({ settles: 'payment_reminder:invoice-book:inv_12#2' });
  });

  it('shows the AI line it goes with, and asks every time once its client\'s email changed since a reminder went', () => {
    const lined = aiAutomationPaymentReminderCall({ ...input, ai_line: 'Sent by an AI assistant.' });
    expect(lined.ok && lined.rows?.[1]).toEqual({ label: 'Ends with', value: 'Sent by an AI assistant.' });
    // The same client, written another way: nothing changed.
    const same = aiAutomationPaymentReminderCall({ ...input, reminder: 2, sent_to: 'ANA@example.test' });
    expect(same).toMatchObject({ ok: true });
    expect(same).not.toHaveProperty('send_rule');
    const moved = aiAutomationPaymentReminderCall({ ...input, reminder: 2, sent_to: 'old@example.test' });
    expect(moved).toMatchObject({ ok: true, send_rule: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.client_changed });
    expect(moved.ok && moved.rows).toContainEqual({ label: 'Earlier reminders went to', value: 'old@example.test' });
  });

  it('is refused before anything is asked with no one to send it to, nothing owed, or nothing to say', () => {
    expect(aiAutomationPaymentReminderCall({ ...input, facts: { ...FACTS, client_email: 'nobody' } }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.no_client });
    expect(aiAutomationPaymentReminderCall({ ...input, facts: { ...FACTS, outstanding: '0.00' } }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.nothing_owed });
    for (const reminder of [0, 4, 1.5]) {
      expect(aiAutomationPaymentReminderCall({ ...input, reminder }))
        .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.no_text });
    }
    expect(aiAutomationPaymentReminderCall({ ...input, facts: { ...FACTS, due_on: undefined } }))
      .toEqual({ ok: false, reason: 'invalid_args', detail: AI_AUTOMATION_PAYMENT_REMINDER_WORDS.no_text });
  });

  it('is learned as the reminder, never its client, and its rule says so', () => {
    expect(AI_AUTOMATION_PAYMENT_REMINDER_ATOM).toEqual({ op: AI_AUTOMATION_PAYMENT_REMIND });
    expect(aiAutomationLearnedWhat(AI_AUTOMATION_PAYMENT_REMINDER_ATOM, { note: () => undefined }))
      .toBe('Payment reminders for your unpaid invoices');
  });
});

describe('D-410 slice 12b — what the owner answers and is told', () => {
  it('asks Send it or Not this one, naming the invoice, the reminder as it will go, and why it asks', () => {
    const call = aiAutomationPaymentReminderCall({ facts: FACTS, reminder: 1, from: 'gmail-main' });
    const message = aiAutomationInvoiceAskMessage(FACTS, call.ok ? call.rows ?? [] : [], [{ label: 'Why', value: 'Auto is off' }]);
    expect(message.title).toBe('Send a payment reminder for invoice INV-12?');
    expect(message.text.split('\n').at(-1)).toBe('Why: Auto is off');
    expect(message.text).toContain('To: ana@example.test');
    expect(AI_AUTOMATION_INVOICE_ASK_OPTIONS).toEqual([{ id: 'yes', label: 'Send it' }, { id: 'no', label: 'Not this one' }]);
    expect(AI_AUTOMATION_INVOICE_ASK_KIND).toBe('ai_automation.invoice_reminder');
  });

  it('carries back its case, its action and which reminder, and nothing else read as one', () => {
    expect(parseAiAutomationInvoiceAskPayload({ case_id: 'case_1', action_id: 'act_1', reminder: 2, extra: true }))
      .toEqual({ case_id: 'case_1', action_id: 'act_1', reminder: 2 });
    for (const payload of [null, [], {}, { case_id: 'case_1', action_id: 'act_1' }, { case_id: '', action_id: 'act_1', reminder: 1 },
      { case_id: 'case_1', action_id: 'act_1', reminder: 4 }, { case_id: 'case_1', action_id: 'act_1', reminder: '1' }]) {
      expect(parseAiAutomationInvoiceAskPayload(payload)).toBeNull();
    }
  });

  it('tells the owner which invoice needs them and why, and that the case is theirs when it was handed over', () => {
    expect(aiAutomationInvoiceNotice(FACTS, 'they dispute the invoice', true)).toEqual({
      title: 'AI automation: an invoice needs you',
      text: 'Invoice INV-12 (Ana Lima, £400.00) needs you: they dispute the invoice. The case is yours now: the automation'
        + ' sends it no more reminders until you hand it back.',
    });
    expect(aiAutomationInvoiceNotice(undefined, 'its promised date is more than 30 days away', false).text)
      .toBe('An invoice needs you: its promised date is more than 30 days away.');
  });

  it('keys a case by itself until its reminder lands, never as a thread or an order is keyed', () => {
    expect(aiAutomationInvoiceCaseKey('case_9')).toBe('invoice:case_9');
    expect(isAiAutomationInvoiceCaseKey('invoice:case_9')).toBe(true);
    expect(isAiAutomationInvoiceCaseKey('order:oh_1')).toBe(false);
    expect(isAiAutomationInvoiceKey('invoice-book:inv_12')).toBe(true);
    expect(isAiAutomationInvoiceKey('invoice:case_9')).toBe(false);
  });

  it('names the mailbox the reminders go from by its slug', () => {
    expect(parseAiAutomationInvoiceReminders({ from: 'outlook.work-2' })).toEqual({ setting: { from: 'outlook.work-2' } });
    expect(parseAiAutomationInvoiceReminders(['gmail-main'])).toEqual({ error: 'reminds_invoices must be an object naming the mailbox they go from' });
  });
});

describe('D-410 slice 12b — a reminder in its case\'s log', () => {
  it('is named in the owner\'s words; one withdrawn with no why kept was withdrawn by the automation', () => {
    const entry = { tool_name: AI_AUTOMATION_PAYMENT_REMIND, decision: 'ask', outcome: 'withdrawn' } as const;
    expect(aiAutomationActionWords(entry)).toEqual({ what: 'A payment reminder to the client', became: 'Withdrawn by the automation' });
    expect(aiAutomationActionWords({ ...entry, withdrawn_because: 'owner_answered' }).became).toBe('Withdrawn: you answered in the thread');
    expect(aiAutomationActionWords({ ...entry, withdrawn_because: 'taken_over' }).became).toBe('Withdrawn: you took the case over');
    expect(aiAutomationActionWords({ ...entry, outcome: undefined }).became).toBe('Waiting for your answer');
    // A reply's entry with no why kept was withdrawn before why was kept, by the owner: it says so, as it did.
    expect(aiAutomationActionWords({ ...entry, tool_name: AI_AUTOMATION_REPLY_TOOL }).became)
      .toBe('Withdrawn: you answered in the thread or took the case over');
  });
});

describe('D-410 slice 12b, its third part — a client\'s reply, read for their invoice', () => {
  const sent = (): GettingPaidCaseLife => {
    const opened = newGettingPaidCaseLife('invoice-book:inv_12', '2026-12-15', DUE - 86_400_000)!;
    return stepGettingPaidCase(opened, { kind: 'timer', at: DUE }).life;
  };
  const message = (read: Record<string, string | boolean>, unread = false) => ({ kind: 'message' as const, at: DUE + 60_000,
    read, authenticated: true, ...(unread ? { unread: true } : {}) });

  it('a reply its pass could not read is the owner\'s: handed over, told, and a reminder waiting withdrawn', () => {
    const waiting = sent();
    expect(waiting.reminded).toBe(true);
    expect(stepGettingPaidCase(waiting, message({}, true))).toEqual({
      life: { ...waiting, handed_over: true, reminded: false }, effects: ['withdraw', 'surface', 'hand_over'],
      because: 'they wrote about the invoice, and Recued could not read it: yours to read',
    });
    const quiet = stepGettingPaidCase(waiting, { kind: 'reply_sent', at: DUE, by: 'automation', offers_fix: false, reminder: true }).life;
    expect(stepGettingPaidCase(quiet, message({}, true)).effects).toEqual(['surface', 'hand_over']);
  });

  it('a reply its pass read, saying none of the three, leaves its reminders as they are', () => {
    const waiting = sent();
    expect(stepGettingPaidCase(waiting, message({})))
      .toEqual({ life: waiting, effects: ['keep_going'], because: 'a new message from the client' });
    expect(stepGettingPaidCase(waiting, message({ says_paid: false, disputes: false })))
      .toEqual({ life: waiting, effects: ['keep_going'], because: 'a new message from the client' });
    const quiet = stepGettingPaidCase(waiting, { kind: 'reply_sent', at: DUE, by: 'automation', offers_fix: false, reminder: true }).life;
    expect(stepGettingPaidCase(quiet, message({})))
      .toEqual({ life: quiet, effects: ['keep_going'], because: 'a new message from the client' });
  });

  it('one who says they paid, or disputes it, while a reminder waits withdraws the reminder as it hands the case over', () => {
    const waiting = sent();
    expect(stepGettingPaidCase(waiting, message({ says_paid: true }))).toEqual({
      life: { ...waiting, state: 'says_paid', handed_over: true, reminded: false },
      effects: ['withdraw', 'surface', 'hand_over'], because: 'they say they paid: yours to check and record',
    });
    expect(stepGettingPaidCase(waiting, message({ disputes: true }))).toEqual({
      life: { ...waiting, state: 'disputed', handed_over: true, reminded: false },
      effects: ['withdraw', 'raise', 'surface', 'hand_over'], because: 'they dispute the invoice',
    });
  });

  it('one read for its invoice is stepped as it reads: a dispute, a payment, a promise, or nothing of the three', () => {
    const waiting = sent();
    expect(stepGettingPaidCase(waiting, message({ disputes: true })).because).toBe('they dispute the invoice');
    expect(stepGettingPaidCase(waiting, message({ says_paid: true })).because).toBe('they say they paid: yours to check and record');
    expect(stepGettingPaidCase(waiting, message({ promised_date: '2026-12-20' })).because).toBe('they promised to pay by 2026-12-20');
    expect(stepGettingPaidCase(waiting, message({ promised_date: '' })))
      .toEqual({ life: waiting, effects: ['keep_going'], because: 'a new message from the client' });
  });
});
