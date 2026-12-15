/** D-410 slice 12e, its fifth part — what the owner sees of tenants' requests and rent (rulings 32 and 34): each field of
 *  a contractor and rent's currency, checked as the form and a caller both check them; the day rent falls due, in words;
 *  and What it does, while it takes tenants' requests: the requests, the rent it chases, and Rental Book when nothing can
 *  find a tenant. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_TENANT_WORDS, TENANT_CONTRACTOR_EMAIL_MAX, TENANT_CONTRACTOR_NAME_MAX, TENANT_CONTRACTOR_PHONE_MAX,
  isTenantContractorEmail, isTenantContractorName, isTenantContractorPhone, isTenantRentCurrency,
  parseAiAutomationTenantRequestsSetting, tenantRentDayWords,
} from '../ai-automation-tenant-request.js';
import { aiAutomationWhatItDoes, type AiAutomationWhatFacts } from '../ai-automation-what-it-does.js';

describe('D-410 slice 12e, its fifth part — a contractor\'s fields and rent\'s currency, one check for the form and a caller', () => {
  it('a name: 1 to 80 characters, trimmed, no control character', () => {
    expect(isTenantContractorName('Joe\'s Plumbing')).toBe(true);
    expect(isTenantContractorName('  Joe  ')).toBe(true);
    expect(isTenantContractorName('x'.repeat(TENANT_CONTRACTOR_NAME_MAX))).toBe(true);
    expect(isTenantContractorName('x'.repeat(TENANT_CONTRACTOR_NAME_MAX + 1))).toBe(false);
    expect(isTenantContractorName('   ')).toBe(false);
    expect(isTenantContractorName('Joe\nBloggs')).toBe(false);
  });

  it('a phone number: digits, spaces and + ( ) - ., at least 3 digits, at most 40 characters', () => {
    expect(isTenantContractorPhone('+44 (0)20 7946-0958')).toBe(true);
    expect(isTenantContractorPhone('020.7946.0958')).toBe(true);
    expect(isTenantContractorPhone('12')).toBe(false);
    expect(isTenantContractorPhone('call me')).toBe(false);
    expect(isTenantContractorPhone('1'.repeat(TENANT_CONTRACTOR_PHONE_MAX))).toBe(true);
    expect(isTenantContractorPhone('1'.repeat(TENANT_CONTRACTOR_PHONE_MAX + 1))).toBe(false);
  });

  it('an email address: one, whatever its letters\' case, at most 254 characters', () => {
    expect(isTenantContractorEmail('Joe@Plumbing.Example')).toBe(true);
    expect(isTenantContractorEmail('joe@plumbing')).toBe(false);
    expect(isTenantContractorEmail('joe@plumbing.example, ann@plumbing.example')).toBe(false);
    expect(isTenantContractorEmail('Joe <joe@plumbing.example>')).toBe(false);
    expect(isTenantContractorEmail(`${'j'.repeat(TENANT_CONTRACTOR_EMAIL_MAX - '@plumbing.example'.length)}@plumbing.example`)).toBe(true);
    expect(isTenantContractorEmail(`${'j'.repeat(TENANT_CONTRACTOR_EMAIL_MAX)}@plumbing.example`)).toBe(false);
  });

  it('rent\'s currency: three letters, whatever their case', () => {
    expect(isTenantRentCurrency('GBP')).toBe(true);
    expect(isTenantRentCurrency(' gbp ')).toBe(true);
    expect(isTenantRentCurrency('£')).toBe(false);
    expect(isTenantRentCurrency('POUND')).toBe(false);
    expect(isTenantRentCurrency('')).toBe(false);
  });

  it('a caller is held to the same checks: what the form refuses, the setting refuses too', () => {
    for (const [contractor, ok] of [
      [{ name: 'Joe', phone: '+44 20 7946 0958', email: 'Joe@Plumbing.Example' }, true],
      [{ name: '' }, false], [{ name: 'Joe', phone: '12' }, false], [{ name: 'Joe', email: 'joe@plumbing' }, false],
    ] as const) {
      expect('setting' in parseAiAutomationTenantRequestsSetting({ contractors: { plumbing: contractor } })).toBe(ok);
    }
    expect(parseAiAutomationTenantRequestsSetting({ rent: { from: 'gmail-main', currency: 'gbp' } }))
      .toEqual({ setting: { rent: { from: 'gmail-main', currency: 'GBP' } } });
    expect(parseAiAutomationTenantRequestsSetting({ rent: { from: 'gmail-main', currency: '£' } })).toHaveProperty('error');
  });
});

describe('the day rent falls due, as the owner reads it', () => {
  it('1st, 2nd, 3rd, then th, the teens included, then 21st, 22nd and 23rd', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 24, 28].map(tenantRentDayWords))
      .toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '24th', '28th']);
  });
});

describe('What it does, while it takes tenants\' requests', () => {
  const facts = (over: Partial<AiAutomationWhatFacts> & { readonly tenants?: Record<string, unknown> } = {}): AiAutomationWhatFacts => {
    const { tenants, ...rest } = over;
    return {
      automation_id: 'dsh_desk', name: 'Lettings desk',
      settings: { switched_over: true, grid: { preset: 'balanced' }, ...(tenants !== undefined ? { tenant_requests: tenants } : {}) },
      dish_on: true, sources: 'unreadable', knowledge: 'unreadable', lookups: [], data_apps: [], model_set_up: undefined,
      calls: 'unreadable', ask_channels: ['ui'], paused_all: { ai: false, server: false }, others: [], starts: 'unreadable',
      now: Date.UTC(2026, 11, 12, 9), time_zone: 'UTC', ...rest,
    } as AiAutomationWhatFacts;
  };
  const lines = (read: AiAutomationWhatFacts) => Object.fromEntries(aiAutomationWhatItDoes(read).sections
    .flatMap((section) => section.lines).map((line) => [line.key, line]));

  it('says the requests it takes, and where to change it; nothing while it takes none', () => {
    expect(lines(facts({ tenants: {} })).tenant_requests).toMatchObject({ text: AI_AUTOMATION_TENANT_WORDS.does,
      where: { kind: 'automation_line' } });
    const none = lines(facts());
    expect(none).not.toHaveProperty('tenant_requests');
    expect(none).not.toHaveProperty('rent');
    expect(none).not.toHaveProperty('rental_book');
  });

  it('says the rent it chases, on the day it falls due: the 1st unless the owner chose another', () => {
    expect(lines(facts({ tenants: { rent: { from: 'gmail-main', currency: 'GBP' } } })).rent)
      .toMatchObject({ text: AI_AUTOMATION_TENANT_WORDS.rent_does(1) });
    expect(lines(facts({ tenants: { rent: { from: 'gmail-main', currency: 'GBP', due_day: 22 } } })).rent!.text)
      .toContain('rent due on the 22nd of each month');
    expect(lines(facts({ tenants: {} }))).not.toHaveProperty('rent');
  });

  it('says Rental Book is missing when it is not installed; that it could not be read; and nothing when it is there', () => {
    const missing = aiAutomationWhatItDoes(facts({ tenants: {}, rental_book: 'not_installed' }));
    expect(missing.sections.flatMap((section) => section.lines).find((line) => line.key === 'rental_book'))
      .toMatchObject({ text: AI_AUTOMATION_TENANT_WORDS.no_rental_book });
    expect(lines(facts({ tenants: {}, rental_book: 'unreadable' })).rental_book)
      .toMatchObject({ text: 'Recued could not read whether Rental Book is installed.', unreadable: true });
    expect(lines(facts({ tenants: {}, rental_book: 'installed' }))).not.toHaveProperty('rental_book');
    // Not ready to read now: each email looks again, so nothing is missing.
    expect(lines(facts({ tenants: {}, rental_book: 'not_ready' }))).not.toHaveProperty('rental_book');
  });
});
