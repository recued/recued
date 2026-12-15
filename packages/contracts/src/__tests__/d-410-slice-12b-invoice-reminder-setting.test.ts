/** D-410 slice 12b, its fourth part — what the owner sees of an automation's invoice reminders (§7.5): what its setting
 *  shows a client reads (each reminder as it goes, each part its invoice gives it named), whether reminders may go from a
 *  mailbox (the check the reminders make before each goes, and the setting offers), and its What it does line. */
import { describe, expect, it } from 'vitest';

import { AI_AUTOMATION_GETTING_PAID_WORDS } from '../ai-automation.js';
import {
  AI_AUTOMATION_PAYMENT_REMINDER_PARTS, aiAutomationPaymentReminderEmail, aiAutomationPaymentReminderSample,
  aiAutomationReminderMailboxHold, type AiAutomationInvoiceFacts,
} from '../ai-automation-invoice.js';
import { aiAutomationWhatItDoes, type AiAutomationWhatFacts } from '../ai-automation-what-it-does.js';

const FACTS: AiAutomationInvoiceFacts = {
  invoice_key: 'invoice-book:inv_12', ref: 'INV-12', client_name: 'Ana Lima', client_email: 'ana@example.test', currency: 'GBP',
  outstanding: '400.0000', due_on: '2026-12-15', status: 'open',
};

describe('D-410 slice 12b, its fourth part — a reminder as its setting shows it', () => {
  it('each reminder\'s words, each part its invoice gives it in brackets', () => {
    expect(aiAutomationPaymentReminderSample(1)).toEqual({
      subject: 'Payment reminder: invoice [number]',
      body: 'Hello [their name],\n\nThis is a reminder that invoice [number] for [what is owed] is due on [due date].\n\n'
        + 'If you have already paid it, thank you, and please reply to let us know.',
    });
    expect(aiAutomationPaymentReminderSample(3, 'owner').body).toContain('or reply to let me know when it will be paid.');
  });

  it('is what a client reads, word for word, once its invoice gives the parts: for each reminder and either voice', () => {
    const given = (text: string): string => text
      .replaceAll(AI_AUTOMATION_PAYMENT_REMINDER_PARTS.name, 'Ana Lima').replaceAll(AI_AUTOMATION_PAYMENT_REMINDER_PARTS.ref, 'INV-12')
      .replaceAll(AI_AUTOMATION_PAYMENT_REMINDER_PARTS.amount, '£400.00')
      .replaceAll(AI_AUTOMATION_PAYMENT_REMINDER_PARTS.due, '15 December 2026');
    for (const reminder of [1, 2, 3]) {
      for (const voice of [undefined, 'business', 'owner'] as const) {
        const sample = aiAutomationPaymentReminderSample(reminder, voice);
        expect({ subject: given(sample.subject), body: given(sample.body) })
          .toEqual(aiAutomationPaymentReminderEmail({ facts: FACTS, reminder, ...(voice !== undefined ? { voice } : {}) }));
      }
    }
  });
});

describe('D-410 slice 12b, its fourth part — whether reminders may go from a mailbox', () => {
  it('one that can send, receives and that the automation reads; else why not', () => {
    expect(aiAutomationReminderMailboxHold({ send_capable: true, receives: true }, true)).toBeUndefined();
    expect(aiAutomationReminderMailboxHold(undefined, true)).toBe('cannot_send');
    expect(aiAutomationReminderMailboxHold({ send_capable: false, receives: true }, true)).toBe('cannot_send');
    // A send-only account receives nothing: a client's reply to it never arrives.
    expect(aiAutomationReminderMailboxHold({ send_capable: true, receives: false }, true)).toBe('not_read');
    expect(aiAutomationReminderMailboxHold({ send_capable: true, receives: true }, false)).toBe('not_read');
    // Cannot send says it first: nothing goes from it at all.
    expect(aiAutomationReminderMailboxHold({ send_capable: false, receives: false }, false)).toBe('cannot_send');
  });

  it('the words of its setting', () => {
    expect(AI_AUTOMATION_GETTING_PAID_WORDS.on_from('shop@example.com')).toBe('On, from shop@example.com');
    expect(AI_AUTOMATION_GETTING_PAID_WORDS.reminded_by('Front desk')).toBe('“Front desk” reminds clients already. Only one '
      + 'automation reminds them, so this one reminds nobody while that one does.');
  });
});

describe('D-410 slice 12b, its fourth part — What it does', () => {
  const facts = (reminds?: true): AiAutomationWhatFacts => ({
    automation_id: 'dsh_desk', name: 'Support desk',
    settings: { switched_over: true, grid: { preset: 'balanced' }, ...(reminds ? { reminds_invoices: { from: 'gmail' } } : {}) },
    dish_on: true, sources: 'unreadable', knowledge: 'unreadable', lookups: [], data_apps: [], model_set_up: undefined,
    calls: 'unreadable', ask_channels: ['ui'], paused_all: { ai: false, server: false }, others: [], starts: 'unreadable',
    now: Date.UTC(2026, 11, 12, 9), time_zone: 'UTC',
  });
  const line = (reminds?: true) => aiAutomationWhatItDoes(facts(reminds)).sections
    .flatMap((section) => section.lines).find((each) => each.key === 'reminds_invoices');

  it('says it reminds clients about their unpaid invoices, only while its reminders are on, and where to change it', () => {
    expect(line(true)).toMatchObject({ text: AI_AUTOMATION_GETTING_PAID_WORDS.does, where: { kind: 'automation_line' } });
    expect(line()).toBeUndefined();
  });
});
