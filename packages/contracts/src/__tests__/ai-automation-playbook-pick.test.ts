/** D-410 part 5a, step 2 — the playbook an automation's cases follow, in its dish's settings (`ai-automation.ts`, §7.4),
 *  the lead's required variables (§7.3), and a lead's line as its notice reads it (`ai-automation-playbook.ts`). Each
 *  value the parse keeps is paired with one it refuses, so neither can pass by keeping or refusing everything. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_PLAYBOOK_PICKS, SALES_LEAD_VARIABLES, SALES_REQUIRED_DEFAULT, aiAutomationPlaybookPickOf,
  aiAutomationSalesRequired, isAiAutomationDiscountLimit, isAiAutomationPlaybookPick, parseDishAiAutomation,
} from '../ai-automation.js';
import {
  AI_AUTOMATION_PLAYBOOKS, AI_AUTOMATION_PLAYBOOK_PICK_WORDS, AI_AUTOMATION_PLAYBOOK_VARIABLES, SALES_LEAD_NEED_WORDS,
  SALES_VARIABLES, SUPPORT_VARIABLES, aiAutomationLeadLine, aiAutomationLeadNeedsWords,
} from '../ai-automation-playbook.js';

const BASE = { switched_over: true, grid: { preset: 'balanced' } };
const parse = (extra: Record<string, unknown>) => parseDishAiAutomation({ ...BASE, ...extra });

describe('D-410 part 5a — the playbook an automation\'s cases follow (§7.4)', () => {
  it('keeps each of the picks, and an automation made before keeps Support', () => {
    // Part 5c — and Booking.
    expect(AI_AUTOMATION_PLAYBOOK_PICKS).toEqual(['support', 'sales', 'booking', 'per_case']);
    for (const playbook of AI_AUTOMATION_PLAYBOOK_PICKS) {
      const parsed = parse({ playbook });
      expect(parsed).toMatchObject({ ok: true, value: { playbook } });
      expect(parsed.ok && aiAutomationPlaybookPickOf(parsed.value)).toBe(playbook);
    }
    const before = parse({});
    expect(before.ok && 'playbook' in before.value).toBe(false);
    expect(before.ok && aiAutomationPlaybookPickOf(before.value)).toBe('support');
  });

  it('refuses a pick that is not one, saying which are', () => {
    for (const playbook of ['triage', 'Sales', '', null, 1, ['sales']]) {
      expect(parse({ playbook })).toEqual({ ok: false, reason: 'ai_automation.playbook must be one of support, sales, booking, per_case' });
      expect(isAiAutomationPlaybookPick(playbook)).toBe(false);
    }
    for (const playbook of AI_AUTOMATION_PLAYBOOK_PICKS) expect(isAiAutomationPlaybookPick(playbook)).toBe(true);
  });

  it('keeps the owner\'s required readings in the lead\'s order, each once', () => {
    expect(parse({ sales: { required: ['budget', 'need', 'budget'] } }))
      .toMatchObject({ ok: true, value: { sales: { required: ['need', 'budget'] } } });
    expect(parse({ sales: { required: [...SALES_LEAD_VARIABLES].reverse() } }))
      .toMatchObject({ ok: true, value: { sales: { required: ['need', 'scope', 'timeframe', 'budget'] } } });
    const owner = parse({ sales: { required: ['timeframe'] } });
    expect(owner.ok && aiAutomationSalesRequired(owner.value)).toEqual(['timeframe']);
    // None set: *recommended*, the need and the quantity or scope.
    const unset = parse({});
    expect(unset.ok && aiAutomationSalesRequired(unset.value)).toEqual(['need', 'scope']);
    expect(SALES_REQUIRED_DEFAULT).toEqual(['need', 'scope']);
  });

  it('refuses required readings that name none, name one a lead is not made of, or come with another setting', () => {
    const reason = 'ai_automation.sales.required must name at least one of need, scope, timeframe, budget';
    for (const sales of [{ required: [] }, { required: ['need', 'off_terms'] }, { required: ['problem'] }, { required: 'need' }]) {
      expect(parse({ sales })).toEqual({ ok: false, reason });
    }
    // Part 5b — the readings, the CRM and the discount limit (part 5e: the price source and the largest total) are all it
    // holds, and one that sets none says nothing.
    for (const sales of [{ required: ['need'], timing: 30 }, { discount_limit: 10, discount: 10 }, {}, null, ['need']]) {
      expect(parse({ sales })).toEqual({
        ok: false, reason: 'ai_automation.sales holds one or more of required, crm, discount_limit, price_source, largest_total',
      });
    }
  });

  it('part 5b, step 3 — keeps the owner\'s discount limit: a share of the listed prices, to one decimal place', () => {
    for (const discount_limit of [10, 12.5, 0.5, 1, 99.9]) {
      const parsed = parse({ sales: { discount_limit } });
      expect(parsed.ok && parsed.value.sales).toEqual({ discount_limit });
      expect(isAiAutomationDiscountLimit(discount_limit)).toBe(true);
    }
    // Beside the lead's readings and its CRM.
    const all = parse({ sales: { required: ['need'], crm: { create: 'recued-core/close.lead.create', emails_new_leads: false }, discount_limit: 15 } });
    expect(all.ok && all.value.sales).toEqual({
      required: ['need'], crm: { create: 'recued-core/close.lead.create', emails_new_leads: false }, discount_limit: 15,
    });
    // None set: none offered, so every discount is off the terms.
    const unset = parse({ sales: { required: ['need'] } });
    expect(unset.ok && 'discount_limit' in unset.value.sales!).toBe(false);
  });

  it('part 5b, step 3 — refuses a limit of none, all of the price or more, past one decimal place, or not a number', () => {
    const reason = 'ai_automation.sales.discount_limit is the largest discount offered, in percent of the listed prices: '
      + 'above 0 and below 100, to one decimal place';
    for (const discount_limit of [0, -5, 100, 150, 12.25, 0.05, 1e-7, Number.NaN, Number.POSITIVE_INFINITY, '10', '10%', null, true, [10]]) {
      expect(parse({ sales: { discount_limit } })).toEqual({ ok: false, reason });
      expect(isAiAutomationDiscountLimit(discount_limit)).toBe(false);
    }
  });
});

describe('D-410 part 5a — each playbook\'s variables, and a lead\'s line (§7.2, §7.3)', () => {
  it('each playbook reads its own variables', () => {
    expect(Object.keys(AI_AUTOMATION_PLAYBOOK_VARIABLES)).toEqual([...AI_AUTOMATION_PLAYBOOKS]);
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.support).toBe(SUPPORT_VARIABLES);
    expect(AI_AUTOMATION_PLAYBOOK_VARIABLES.sales).toBe(SALES_VARIABLES);
    // A lead is made of sales' text readings.
    expect(SALES_LEAD_VARIABLES.every((name) => SALES_VARIABLES.some((v) => v.name === name && v.kind === 'text'))).toBe(true);
  });

  it('a lead\'s line reads the lead\'s readings in the lead\'s order, whatever order they were read in', () => {
    expect(aiAutomationLeadLine({ budget: 'about $5k', timeframe: 'by March', scope: '20 units', need: 'oak desks' }))
      .toBe('oak desks, 20 units, by March, about $5k');
    expect(aiAutomationLeadLine({ scope: '20 units', need: 'oak desks' })).toBe('oak desks, 20 units');
  });

  it('leaves out a reading that is empty, not text, or not the lead\'s; an empty lead has an empty line', () => {
    expect(aiAutomationLeadLine({
      need: '  oak desks ', scope: '   ', timeframe: '', budget: 'about $5k', off_terms: true, problem: 'a broken leg',
    })).toBe('oak desks, about $5k');
    expect(aiAutomationLeadLine({ off_terms: false, problem: 'late parcel' })).toBe('');
    expect(aiAutomationLeadLine({})).toBe('');
  });
});

describe('D-410 part 5a, step 3 — the owner\'s words for the pick and for what a lead needs', () => {
  it('names each pick, each differently, and says what it does', () => {
    expect(Object.keys(AI_AUTOMATION_PLAYBOOK_PICK_WORDS)).toEqual([...AI_AUTOMATION_PLAYBOOK_PICKS]);
    const labels = AI_AUTOMATION_PLAYBOOK_PICKS.map((pick) => AI_AUTOMATION_PLAYBOOK_PICK_WORDS[pick].label);
    expect(labels).toEqual(['Support', 'Sales', 'Booking', 'Both: its AI picks for each email']);
    for (const pick of AI_AUTOMATION_PLAYBOOK_PICKS) expect(AI_AUTOMATION_PLAYBOOK_PICK_WORDS[pick].does).toMatch(/^[A-Z].+\.$/u);
  });

  it('says what a lead needs in the lead\'s order, whatever order it was given in', () => {
    expect(Object.keys(SALES_LEAD_NEED_WORDS)).toEqual([...SALES_LEAD_VARIABLES]);
    expect(aiAutomationLeadNeedsWords(['need'])).toBe('what they want');
    expect(aiAutomationLeadNeedsWords(['budget', 'need'])).toBe('what they want and their budget');
    expect(aiAutomationLeadNeedsWords(['budget', 'timeframe', 'scope', 'need']))
      .toBe('what they want, how many or how much, when they want it and their budget');
    expect(aiAutomationLeadNeedsWords([])).toBe('');
  });
});
