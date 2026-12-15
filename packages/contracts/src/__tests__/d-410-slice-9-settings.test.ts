/** D-410 slice 9, the Automation page's half — an AI automation's own settings (ruling 27): its grid's words, what a
 *  change loosens, what each loosened cell allows, and what each preset would have done in rehearsal. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_GRID_CELL_WORDS, AI_AUTOMATION_GRID_CHOICES, AI_AUTOMATION_GRID_COLUMN_WORDS, AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS,
  AI_AUTOMATION_KNOWS_WORDS, GRID_CELLS, GRID_PRESETS,
  aiAutomationCellAllows, aiAutomationGridLoosened, aiAutomationKnowsLoosened, aiAutomationListEntry, aiAutomationPresetRehearsalWords,
  aiAutomationSendersLoosened, parseDishAiAutomation,
  type AiAutomationGrid, type AiAutomationPresetCounts, type GridCells,
} from '../index.js';

const custom = (cells: GridCells): AiAutomationGrid => ({ preset: 'custom', cells });

describe('D-410 slice 9 — an automation\'s grid, on its own page (ruling 27)', () => {
  it('names every cell and column, and offers the three presets then Custom', () => {
    expect(GRID_CELLS.map((cell) => AI_AUTOMATION_GRID_CELL_WORDS[cell]))
      .toEqual(['Auto', 'Notify first', 'Ask until learned', 'Ask every time', 'Not allowed']);
    expect([1, 2, 3, 4, 5].map((rank) => AI_AUTOMATION_GRID_COLUMN_WORDS[rank as 1]))
      .toEqual(['Look, draft', 'Create inside', 'Change records', 'Send outside', 'Pay, delete']);
    expect(AI_AUTOMATION_GRID_CHOICES).toEqual(['balanced', 'cautious', 'hands_off', 'custom']);
  });

  it('a change loosens only the cells that let it do more on its own; tightening loosens nothing', () => {
    // Balanced → Cautious only tightens.
    expect(aiAutomationGridLoosened({ preset: 'balanced' }, { preset: 'cautious' })).toEqual([]);
    expect(aiAutomationGridLoosened({ preset: 'cautious' }, { preset: 'cautious' })).toEqual([]);
    // Balanced → Hands-off loosens, row by row, column by column.
    expect(aiAutomationGridLoosened({ preset: 'balanced' }, { preset: 'hands_off' })).toEqual([
      { incident: 'routine', action: 4, from: 'ask_until_learned', to: 'auto' },
      { incident: 'routine', action: 5, from: 'ask_every_time', to: 'ask_until_learned' },
      { incident: 'normal', action: 3, from: 'ask_until_learned', to: 'auto' },
      { incident: 'normal', action: 4, from: 'ask_until_learned', to: 'notify_first' },
      { incident: 'important', action: 3, from: 'ask_every_time', to: 'ask_until_learned' },
      { incident: 'critical', action: 5, from: 'not_allowed', to: 'ask_every_time' },
    ]);
    // Custom, one cell moved each way: only the looser one counts.
    const cells = { ...GRID_PRESETS.balanced, critical: ['auto', 'auto', 'ask_every_time', 'ask_every_time', 'not_allowed'] } as GridCells;
    const tighter = { ...cells, routine: ['auto', 'auto', 'ask_every_time', 'ask_until_learned', 'ask_every_time'] } as GridCells;
    expect(aiAutomationGridLoosened({ preset: 'balanced' }, custom(tighter)))
      .toEqual([{ incident: 'critical', action: 2, from: 'ask_every_time', to: 'auto' }]);
  });

  it('says what each loosened cell allows, with what still holds in its column', () => {
    expect(aiAutomationCellAllows({ incident: 'routine', action: 4, to: 'auto' }))
      .toBe('It sends outside on its own in Routine cases. Only a reply in the case goes, and only while its reach is limited.');
    expect(aiAutomationCellAllows({ incident: 'normal', action: 4, to: 'notify_first' })).toBe('It sends outside in Normal'
      + ' cases after telling you first, unless you stop it. Only a reply in the case goes, and only while its reach is limited.');
    expect(aiAutomationCellAllows({ incident: 'routine', action: 5, to: 'auto' })).toBe('It pays and deletes on its own in'
      + ' Routine cases. Only an op whose terms are complete and in pattern goes, and Pay out, Buy and Refund only once you lift'
      + ' them.');
    expect(aiAutomationCellAllows({ incident: 'routine', action: 5, to: 'ask_until_learned' })).toBe('It learns paying and'
      + ' deleting in Routine cases: once you approve the same kind of action 3 times, the next goes on its own for 30 days.'
      + ' Only an op whose terms are complete and in pattern goes, and Pay out, Buy and Refund only once you lift them.');
    expect(aiAutomationCellAllows({ incident: 'normal', action: 3, to: 'auto' })).toBe('It changes records on its own in Normal cases.');
    expect(aiAutomationCellAllows({ incident: 'important', action: 3, to: 'ask_until_learned' })).toBe('It learns changing'
      + ' records in Important cases: once you approve the same kind of action 3 times, the next goes on its own for 30 days.');
    expect(aiAutomationCellAllows({ incident: 'critical', action: 5, to: 'ask_every_time' }))
      .toBe('It may pay or delete in Critical cases, asking you each time, where it was not allowed to.');
    expect(aiAutomationCellAllows({ incident: 'critical', action: 2, to: 'not_allowed' })).toBe('It may never create inside Recued in Critical cases.');
  });

  it('says what each preset would have done in rehearsal, and plainly when there is nothing to count', () => {
    const counts = (over: Partial<AiAutomationPresetCounts>): AiAutomationPresetCounts =>
      ({ read: 40, total: 40, more: false, on_its_own: { balanced: 12, cautious: 4, hands_off: 30 }, ...over });
    expect(aiAutomationPresetRehearsalWords(counts({}), 'balanced'))
      .toBe('In rehearsal it would have made 12 of its 40 calls without waiting for your yes.');
    expect(aiAutomationPresetRehearsalWords(counts({ more: true, total: 200 }), 'hands_off'))
      .toBe('In rehearsal it would have made 30 of its last 200 calls without waiting for your yes.');
    expect(aiAutomationPresetRehearsalWords(counts({ total: 1, read: 1, on_its_own: { balanced: 1, cautious: 0, hands_off: 1 } }), 'cautious'))
      .toBe('In rehearsal it would have made 0 of its 1 call without waiting for your yes.');
    expect(aiAutomationPresetRehearsalWords(counts({ read: 0, total: 0 }), 'balanced'))
      .toBe('It has made no call yet, so there is nothing to compare.');
    expect(aiAutomationPresetRehearsalWords(counts({ read: 3, total: 0 }), 'balanced'))
      .toBe('Its log kept no preset\'s choice for its calls, so there is nothing to compare.');
  });
});

describe('D-410 slice 9, part 2 — who it serves (§2; ruling 27)', () => {
  it('reads a list\'s entry as its settings keep it: an address or an @domain, trimmed and lower-cased', () => {
    expect(aiAutomationListEntry(' Ana@Shop.Example ')).toBe('ana@shop.example');
    expect(aiAutomationListEntry('@VIP.example')).toBe('@vip.example');
    for (const bad of ['ana at shop', '@', 'a@b@c', '@a@b', '', '   ', 7, null]) expect(aiAutomationListEntry(bad), String(bad)).toBeNull();
    // The rule the settings are kept by: what it reads is what the dish's parse keeps.
    const parsed = parseDishAiAutomation({ switched_over: true, grid: { preset: 'balanced' }, important: [' Ana@Shop.Example '] });
    expect(parsed).toMatchObject({ ok: true, value: { important: [aiAutomationListEntry(' Ana@Shop.Example ')] } });
  });

  it('says what a change lets its AI do that it could not before; one that only tightens says nothing', () => {
    const before = { new_sender_floor: true, important: ['@vip.example', 'ana@shop.example'], blocked: ['@spam.example'] };
    expect(aiAutomationSendersLoosened(before, { ...before, important: [...before.important, 'bo@shop.example'] })).toEqual([]);
    expect(aiAutomationSendersLoosened(before, { ...before, blocked: [...before.blocked, '@junk.example'] })).toEqual([]);
    expect(aiAutomationSendersLoosened({}, { new_sender_floor: true })).toEqual([]);
    expect(aiAutomationSendersLoosened(before, { ...before, new_sender_floor: false })).toEqual([
      'A new sender\'s case is no longer at least Normal: it is ranked by what they write, so Routine\'s row of its grid can'
        + ' decide for them.',
    ]);
    expect(aiAutomationSendersLoosened(before, { ...before, important: ['ana@shop.example'] }))
      .toEqual(['No longer at least Important: @vip.example. Their cases are ranked by what they write.']);
    expect(aiAutomationSendersLoosened(before, { ...before, blocked: [] }))
      .toEqual(['No longer blocked: @spam.example. Its AI works their mail as anyone\'s.']);
    const many = Array.from({ length: 7 }, (_, i) => `p${String(i)}@shop.example`);
    expect(aiAutomationSendersLoosened({ important: many }, {})).toEqual(['No longer at least Important: p0@shop.example,'
      + ' p1@shop.example, p2@shop.example, p3@shop.example, p4@shop.example and 2 more. Their cases are ranked by what they write.']);
  });
});

describe('D-410 slice 9, part 3 — what it knows and reads (§6; ruling 27)', () => {
  const ORDERS = 'recued-core/shopify.order.search';
  const CUSTOMER = 'recued-core/shopify.customer.search';
  const named = {
    note: (memory_id: string): string => ({ umem_prices: 'Prices 2026', umem_hours: 'Opening hours', umem_ship: 'Shipping' })[memory_id] ?? '?',
    lookup: (op_id: string): string => (op_id === ORDERS ? 'their Shopify orders' : 'their Shopify customer record'),
  };

  it('says what a change lets its AI do that it could not before: a note it may quote to anyone, a lookup it reads', () => {
    const before = { notes: ['umem_prices'], lookups: [ORDERS] };
    expect(aiAutomationKnowsLoosened(before, { notes: ['umem_prices', 'umem_hours'], lookups: [ORDERS] }, named))
      .toEqual(['It may quote “Opening hours” to anyone who writes.']);
    expect(aiAutomationKnowsLoosened({ notes: [], lookups: [] }, { notes: ['umem_prices', 'umem_hours', 'umem_ship'], lookups: [] }, named))
      .toEqual(['It may quote “Prices 2026”, “Opening hours” and “Shipping” to anyone who writes.']);
    expect(aiAutomationKnowsLoosened(before, { notes: ['umem_prices'], lookups: [ORDERS, CUSTOMER] }, named))
      .toEqual(['It reads their Shopify customer record for a sender whose mail passed its check.']);
    expect(aiAutomationKnowsLoosened(before, { notes: ['umem_hours'], lookups: [CUSTOMER] }, named)).toEqual([
      'It may quote “Opening hours” to anyone who writes.',
      'It reads their Shopify customer record for a sender whose mail passed its check.',
    ]);
  });

  it('a change that only takes notes or lookups off, or reorders them, says nothing', () => {
    const before = { notes: ['umem_prices', 'umem_hours'], lookups: [ORDERS, CUSTOMER] };
    expect(aiAutomationKnowsLoosened(before, { notes: ['umem_hours'], lookups: [CUSTOMER] }, named)).toEqual([]);
    expect(aiAutomationKnowsLoosened(before, { notes: ['umem_hours', 'umem_prices'], lookups: [CUSTOMER, ORDERS] }, named)).toEqual([]);
    expect(aiAutomationKnowsLoosened(before, { notes: [], lookups: [] }, named)).toEqual([]);
  });

  it('says when its notes were reviewed, and how long they count as current, in the words What it does uses', () => {
    const K = AI_AUTOMATION_KNOWS_WORDS;
    expect(K.gone(1)).toBe('One note it was given can no longer be read, so it reads the rest.');
    expect(K.gone(3)).toBe('3 notes it was given can no longer be read, so it reads the rest.');
    expect(K.reviewedOn('1 September 2026')).toBe('They were last reviewed on 1 September 2026.');
    expect(K.reviewedNote).toContain(`out of date ${String(AI_AUTOMATION_KNOWLEDGE_REVIEW_DAYS)} days after their last review`);
    expect(K.lookup('their Shopify orders')).toBe('Read their Shopify orders');
    expect(K.notInstalled('Shopify')).toBe('Shopify is not installed, so it finds nothing there yet.');
  });
});
