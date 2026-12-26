// These tests run in the public tree. Keep tests that read Marketplace files
// in d-410-slice-6-reach-shipped.test.ts so the other tests can ship.
/** D-410 slice 6 — an AI automation's reach (spec §6, §15.4): what the owner may allow, what limits it, what the gate
 *  decides for one read, and which of a lookup's records are the sender's. Each refusal is paired with the read its
 *  reach allows. */
import { describe, expect, it } from 'vitest';

import {
  AI_AUTOMATION_REACH_MAX, AI_AUTOMATION_REACH_REFUSALS, SENDER_LOOKUPS, aiAutomationReachLimited, aiAutomationTurnReachOf,
  decideAiAutomationRead, parseAiAutomationReach, reachAddress, senderRecordsOnly,
} from '../ai-automation-reach.js';
import type { ExecutionSource } from '../commits.js';
import { aiAutomationOnlyToolEntriesFor, aiAutomationTurnSource, parseDishAiAutomation } from '../ai-automation.js';

const ORDERS = 'recued-core/shopify.order.search';
const CUSTOMERS = 'recued-core/shopify.customer.search';
const BOOKINGS = 'recued-core/booking-book.booking.search';

describe('the reach an owner may allow on a dish', () => {
  it('two lists of op ids: lookups Recued can point at a sender, and data granted by name', () => {
    expect(parseAiAutomationReach({ lookups: [ORDERS, CUSTOMERS], data: [BOOKINGS] }))
      .toEqual({ reach: { lookups: [ORDERS, CUSTOMERS], data: [BOOKINGS] } });
    expect(parseAiAutomationReach({})).toEqual({ reach: {} });
    expect(parseAiAutomationReach({ lookups: [], data: [] })).toEqual({ reach: {} });
  });

  it('refuses a lookup Recued cannot point at a sender, saying so, and anything that is not a reach', () => {
    expect(parseAiAutomationReach({ lookups: [BOOKINGS] }))
      .toEqual({ error: `Recued cannot point ${BOOKINGS} at the sender, so it cannot be a lookup` });
    expect(parseAiAutomationReach({ lookups: [ORDERS], everything: true })).toEqual({ error: 'reach does not take everything' });
    expect(parseAiAutomationReach({ lookups: ORDERS })).toEqual({ error: 'reach.lookups must be a list of operation ids' });
    expect(parseAiAutomationReach({ data: [BOOKINGS, BOOKINGS] })).toEqual({ error: 'reach.data names an op twice' });
    expect(parseAiAutomationReach({ lookups: [ORDERS], data: [ORDERS] })).toEqual({ error: `${ORDERS} is both a lookup and data` });
    expect(parseAiAutomationReach({ data: Array.from({ length: AI_AUTOMATION_REACH_MAX + 1 }, (_, i) => `pub/pack.op${String(i)}`) }))
      .toEqual({ error: `reach.data takes at most ${String(AI_AUTOMATION_REACH_MAX)}` });
    expect(parseAiAutomationReach(null)).toEqual({ error: 'reach must be an object' });
  });

  it('is limited while it holds the case, the knowledge set and the sender\'s own records, and no data by name', () => {
    expect(aiAutomationReachLimited(undefined)).toBe(true);
    expect(aiAutomationReachLimited({ lookups: [ORDERS] })).toBe(true);
    expect(aiAutomationReachLimited({ lookups: [ORDERS], data: [BOOKINGS] })).toBe(false);
  });
});

describe('what the gate decides for one read inside an AI automation', () => {
  const reach = { lookups: [ORDERS], data: [BOOKINGS] };

  it('data granted by name is read as it is; a lookup is pointed at the sender who passed the sender check', () => {
    expect(decideAiAutomationRead({ operation_id: BOOKINGS, reach, sender_passed: false })).toEqual({ verdict: 'data' });
    expect(decideAiAutomationRead({ operation_id: ORDERS, reach, sender_passed: true, sender: ' Ana@Example.com ' }))
      .toEqual({ verdict: 'lookup', lookup: SENDER_LOOKUPS[ORDERS], sender: 'ana@example.com' });
  });

  it('refuses what is outside the reach, a lookup Recued cannot point, and the records of a sender not checked', () => {
    expect(decideAiAutomationRead({ operation_id: CUSTOMERS, reach, sender_passed: true, sender: 'ana@example.com' }))
      .toEqual({ verdict: 'refused', cause: 'not_in_reach' });
    expect(decideAiAutomationRead({ operation_id: 'pub/crm.deal.search', reach: { lookups: ['pub/crm.deal.search'] },
      sender_passed: true, sender: 'ana@example.com' })).toEqual({ verdict: 'refused', cause: 'not_a_sender_lookup' });
    expect(decideAiAutomationRead({ operation_id: ORDERS, reach, sender_passed: false, sender: 'ana@example.com' }))
      .toEqual({ verdict: 'refused', cause: 'sender_not_checked' });
    expect(decideAiAutomationRead({ operation_id: ORDERS, reach, sender_passed: true }))
      .toEqual({ verdict: 'refused', cause: 'sender_not_checked' });
    // An address Recued cannot quote names no one.
    expect(decideAiAutomationRead({ operation_id: ORDERS, reach, sender_passed: true, sender: 'ana"@example.com' }))
      .toEqual({ verdict: 'refused', cause: 'sender_not_checked' });
    expect(AI_AUTOMATION_REACH_REFUSALS.not_in_reach).toBe('This automation does not read that: the owner chooses what it may look up.');
  });
});

describe('the sender\'s own records', () => {
  const order = (email: unknown, customer?: unknown) => ({ cursor: 'c', node: { id: 'gid://shopify/Order/1', email,
    ...(customer !== undefined ? { customer: { id: 'gid://shopify/Customer/1', email: customer } } : {}) } });

  it('Recued writes the query from the sender, in the vendor\'s syntax', () => {
    expect(SENDER_LOOKUPS[ORDERS]!.query('ana@example.com')).toBe('email:"ana@example.com"');
    expect(SENDER_LOOKUPS[ORDERS]!.query_arg).toBe('query');
  });

  it('keeps an order whose own address or customer\'s is the sender\'s, whatever its case; drops the rest', () => {
    const rows = [order('ANA@example.com'), order('bob@example.com', 'ana@example.com'), order('bob@example.com', 'bob@example.com'),
      order(null), order(undefined, null), { cursor: 'c' }];
    expect(senderRecordsOnly(rows, SENDER_LOOKUPS[ORDERS]!, 'ana@example.com')).toEqual([rows[0], rows[1]]);
    // A customer search keeps the sender's own customer only.
    const customers = [{ node: { email: 'ana@example.com' } }, { node: { email: 'ana@example.com.evil' } }];
    expect(senderRecordsOnly(customers, SENDER_LOOKUPS[CUSTOMERS]!, 'ana@example.com')).toEqual([customers[0]]);
    expect(senderRecordsOnly(rows, SENDER_LOOKUPS[ORDERS]!, 'not an address')).toEqual([]);
    expect(reachAddress(' Ana@Example.COM ')).toBe('ana@example.com');
  });
});

describe('what the host put on the turn', () => {
  const grid = { preset: 'balanced' } as const;
  const turn = (extra: Record<string, unknown>) => ({ channel: 'reactive', actor: 'system', event_kind: 'ai_automation.turn',
    source_recipe: 'r', ai_automation: { automation_id: 'dsh_1', case_id: 'case_1', incident_rank: 'routine', grid, ...extra } }) as ExecutionSource;

  it('the reach it started with and whether the sender passed its check; nothing outside an AI automation', () => {
    expect(aiAutomationTurnReachOf(turn({ reach: { lookups: [ORDERS] }, sender_passed: true })))
      .toEqual({ reach: { lookups: [ORDERS] }, sender_passed: true, case_id: 'case_1' });
    expect(aiAutomationTurnReachOf(turn({}))).toEqual({ reach: {}, sender_passed: false, case_id: 'case_1' });
    expect(aiAutomationTurnReachOf({ channel: 'user', actor: 'user_self', user_id: 'u', client_token_id: 't' })).toBeUndefined();
  });

  it('a reach that is not one reads as none: it only narrows', () => {
    expect(aiAutomationTurnReachOf(turn({ reach: { lookups: ['pub/anything.search'] }, sender_passed: 'yes' })))
      .toEqual({ reach: {}, sender_passed: false, case_id: 'case_1' });
  });
});

// ── Part 2: the dish holds the reach, the turn carries it, and offers its lookup only with lookups ─────────────────
describe('D-410 slice 6, part 2 — the dish\'s reach, and what its turn carries', () => {
  const settings = { switched_over: true, grid: { preset: 'balanced' as const }, model_source_id: 'free_pool' as const };

  it('the dish holds a reach the owner may allow, refuses one that is not, and keeps none that allows nothing', () => {
    expect(parseDishAiAutomation({ ...settings, reach: { lookups: [ORDERS] } }))
      .toMatchObject({ ok: true, value: { reach: { lookups: [ORDERS] } } });
    expect(parseDishAiAutomation({ ...settings, reach: { lookups: [BOOKINGS] } }))
      .toEqual({ ok: false, reason: `ai_automation.Recued cannot point ${BOOKINGS} at the sender, so it cannot be a lookup` });
    const none = parseDishAiAutomation({ ...settings, reach: {} });
    expect(none.ok === true && 'reach' in none.value).toBe(false);
  });

  it('the turn\'s source carries the dish\'s reach, and the sender check only when it passed', () => {
    const turn = (sender_check?: 'pass' | 'fail' | 'unknown') => aiAutomationTurnSource({ dish_id: 'dsh_1', recipe_id: 'desk',
      case_id: 'case_1', incident_rank: 'routine', settings: { ...settings, reach: { lookups: [ORDERS] } },
      ...(sender_check !== undefined ? { sender_check } : {}) });
    expect(aiAutomationTurnReachOf(turn('pass'))).toEqual({ reach: { lookups: [ORDERS] }, sender_passed: true, case_id: 'case_1' });
    for (const check of ['fail', 'unknown', undefined] as const) expect(aiAutomationTurnReachOf(turn(check))?.sender_passed).toBe(false);
  });

  it('the turn is offered its lookup only when its reach allows one, naming those alone', () => {
    const turn = (reach?: object) => aiAutomationTurnSource({ dish_id: 'dsh_1', recipe_id: 'desk', case_id: 'case_1',
      incident_rank: 'routine', settings: { ...settings, ...(reach !== undefined ? { reach } : {}) } });
    expect(aiAutomationOnlyToolEntriesFor(turn()).map((entry) => entry.name)).toEqual(['case.reply']);
    expect(aiAutomationOnlyToolEntriesFor(turn({ data: [BOOKINGS] })).map((entry) => entry.name)).toEqual(['case.reply']);
    const offered = aiAutomationOnlyToolEntriesFor(turn({ lookups: [CUSTOMERS, ORDERS] }));
    expect(offered.map((entry) => entry.name)).toEqual(['case.reply', 'case.lookup']);
    const lookup = offered[1]!.arg_schema as { required: string[]; properties: Record<string, { enum?: string[] }> };
    expect(lookup.properties.lookup?.enum).toEqual(['shopify_customer', 'shopify_orders']);
    // No query to write: the gate writes it. No field the argument check reads as an id.
    expect(Object.keys(lookup.properties)).toEqual(['lookup', 'cursor']);
  });
});
