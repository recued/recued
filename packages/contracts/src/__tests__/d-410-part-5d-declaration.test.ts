// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-part-5d-declaration-shipped.test.ts so the other tests can ship.
/** D-410 part 5d, step 2 — what a recipe's AI automation works: email, as version 1 always meant, or paid documents,
 *  declared as version 2 so a server that knows only version 1 ignores it, the safe way round (§15.7). And a
 *  paid-documents automation's setting: the offer it works. */
import { describe, expect, it } from 'vitest';
import {
  AI_AUTOMATION_PROTOCOL_VERSION, AI_AUTOMATION_WORKS_PROTOCOL_VERSION, parseAiAutomationPaidDocumentsSetting,
  parseDishAiAutomation, recipeAiAutomationDeclaration, recipeAiAutomationWorks, recipeDeclaresAiAutomation, paidDocumentAutomationFor, paidDocumentClaimShared,
} from '../index.js';

const recipe = (ai_automation: unknown) => ({ metadata: { ai_automation } });

describe('D-410 part 5d, step 2 — what an automation works', () => {
  it('version 1 works email; version 2 names what it works; anything else declares nothing', () => {
    expect(recipeAiAutomationWorks(recipe({ version: 1 }))).toBe('mail');
    expect(recipeAiAutomationWorks(recipe({ version: 2, works: 'paid_documents' }))).toBe('paid_documents');
    expect(recipeAiAutomationWorks(recipe({ version: 2, works: 'mail' }))).toBe('mail');
    for (const declared of [{ version: 2 }, { version: 2, works: 'orders' }, { version: 3, works: 'paid_documents' }, { version: '1' }, null]) {
      expect(recipeAiAutomationWorks(recipe(declared)), JSON.stringify(declared)).toBeUndefined();
      expect(recipeDeclaresAiAutomation(recipe(declared)), JSON.stringify(declared)).toBe(false);
    }
    expect(recipeDeclaresAiAutomation(recipe({ version: 1 }))).toBe(true);
    expect(recipeDeclaresAiAutomation(recipe({ version: 2, works: 'paid_documents' }))).toBe(true);
    expect(recipeAiAutomationWorks({})).toBeUndefined();
  });

  it('a server that knows only version 1 reads a paid-documents declaration as none: it compares the version alone', () => {
    // Before part 5d, a recipe declared support exactly when its version was this one.
    const olderReading = (value: unknown) => recipeAiAutomationDeclaration(value)?.version === AI_AUTOMATION_PROTOCOL_VERSION;
    expect(olderReading(recipe({ version: AI_AUTOMATION_WORKS_PROTOCOL_VERSION, works: 'paid_documents' }))).toBe(false);
    expect(olderReading(recipe({ version: 1 }))).toBe(true);
    expect(recipeAiAutomationDeclaration(recipe({ version: 2, works: 'paid_documents', extra: 1 })))
      .toEqual({ version: 2, works: 'paid_documents' });
  });
});

describe('D-410 part 5d, step 2 — a paid-documents automation\'s offer', () => {
  it('names one offer by its id, or none', () => {
    expect(parseAiAutomationPaidDocumentsSetting({ offer_id: ' brief-1 ' })).toEqual({ setting: { offer_id: 'brief-1' } });
    expect(parseAiAutomationPaidDocumentsSetting({})).toEqual({ setting: {} });
    for (const [value, error] of [
      [null, 'paid_documents must be an object'],
      [{ offer_id: 'x', template: 'y' }, 'paid_documents does not take template'],
      [{ offer_id: '' }, 'paid_documents.offer_id must be an offer\'s id'],
      [{ offer_id: 7 }, 'paid_documents.offer_id must be an offer\'s id'],
      [{ offer_id: 'x'.repeat(129) }, 'paid_documents.offer_id must be an offer\'s id'],
    ] as const) {
      expect(parseAiAutomationPaidDocumentsSetting(value), JSON.stringify(value)).toEqual({ error });
    }
  });

  it('is kept on the dish when it names one, and refused in the dish\'s own words when it is not one', () => {
    const base = { switched_over: true, grid: { preset: 'balanced' } };
    expect(parseDishAiAutomation({ ...base, paid_documents: { offer_id: 'brief-1' } }))
      .toEqual({ ok: true, value: { ...base, paid_documents: { offer_id: 'brief-1' } } });
    expect(parseDishAiAutomation({ ...base, paid_documents: {} })).toEqual({ ok: true, value: base });
    expect(parseDishAiAutomation({ ...base, paid_documents: { offer_id: '' } }))
      .toEqual({ ok: false, reason: 'ai_automation.paid_documents.offer_id must be an offer\'s id' });
  });
});

describe('D-410 part 5d, step 4c — whom an automation shares its orders with', () => {
  const a = { dish_id: 'a' };
  const b = { dish_id: 'b' };
  const brief = { dish_id: 'c', offer_id: 'brief' };
  const brief2 = { dish_id: 'd', offer_id: 'brief' };
  const audit = { dish_id: 'e', offer_id: 'audit' };

  it('the others naming the same offer, or, naming none, the others naming none: never itself, never another offer', () => {
    expect(paidDocumentClaimShared(a, [a, b, brief, audit])).toEqual([b]);
    expect(paidDocumentClaimShared(brief, [a, brief, brief2, audit])).toEqual([brief2]);
    expect(paidDocumentClaimShared(audit, [a, brief, audit])).toEqual([]);
    expect(paidDocumentClaimShared(a, [a, brief])).toEqual([]);
  });

  it('agrees with the rule that routes an order: a shared claim is an order no automation works', () => {
    expect(paidDocumentAutomationFor('other', [a, b])).toEqual({ none: 'several_automations' });
    expect(paidDocumentAutomationFor('brief', [a, brief, brief2])).toEqual({ none: 'several_automations' });
    expect(paidDocumentAutomationFor('brief', [a, brief])).toEqual({ dish_id: 'c' });
    expect(paidDocumentAutomationFor('other', [a, brief])).toEqual({ dish_id: 'a' });
  });
});
