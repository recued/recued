/** D-443 — which of a buyer's accesses a request means. */
import type { SellerCustomer } from '@recued/contracts';
import { describe, expect, it } from 'vitest';

import { pickCustomerRecord } from '../customer-record-pick.js';

/** The newest first, as the store lists them: `new:sub_2:open`, `old:-:closed`. */
const held = (...rows: readonly string[]): SellerCustomer[] => rows.map((row) => {
  const [customer_id, subscription, state] = row.split(':');
  return {
    customer_id, external_subscription_id: subscription === '-' ? null : subscription,
    access_state: state === 'open' ? 'active' : state,
  } as SellerCustomer;
});

const pick = (rows: SellerCustomer[], external_subscription_id: string | null, ending = false): string => {
  const found = pickCustomerRecord(rows, { external_subscription_id, ending });
  return found.found === 'one' ? found.customer.customer_id : found.found === 'none' ? 'none' : found.reason;
};

describe('a request that names the subscription', () => {
  it.each([
    ['its own access', held('new:sub_2:open', 'old:sub_1:open'), 'sub_1', 'old'],
    ['its own, closed as it is, never a newer open one', held('new:sub_2:open', 'old:sub_1:closed'), 'sub_1', 'old'],
    ['nothing, when only other subscriptions have one', held('old:sub_1:open'), 'sub_2', 'none'],
    ['the access that names none, the open one before a closed one', held('b:-:closed', 'a:-:open'), 'sub_1', 'a'],
    ['a closed one that names none, when there is no other', held('new:sub_2:open', 'a:-:closed'), 'sub_1', 'a'],
    ['nothing, for a buyer without any', [], 'sub_1', 'none'],
  ])('means %s', (_name, rows, subscription, expected) => {
    // Whether it ends the access or not makes no difference: it has said which.
    expect([pick(rows, subscription), pick(rows, subscription, true)]).toEqual([expected, expected]);
  });
});

describe('a request that names none', () => {
  it.each([
    ['the only open access', held('new:-:open', 'old:-:closed'), 'new'],
    ['the newest, when all are closed', held('new:sub_2:closed', 'old:sub_1:closed'), 'new'],
    ['nothing, for a buyer without any', [], 'none'],
    ['nobody knows which, with two open', held('b:-:open', 'a:-:grace'), 'has 2 open accesses here'],
  ])('means %s', (_name, rows, expected) => {
    expect([pick(rows, null), pick(rows, null, true)]).toEqual([expected, expected]);
  });

  it('⛔ ends nothing once the buyer has had another subscription: it may be the old one’s late echo', () => {
    const returned = held('new:sub_2:open', 'old:sub_1:closed');
    expect(pick(returned, null)).toBe('new');
    expect(pick(returned, null, true)).toBe('has had more than one subscription here');
    // …also when the open one names none, and never for a buyer with one subscription.
    expect(pick(held('new:-:open', 'old:sub_1:closed'), null, true)).toBe('has had more than one subscription here');
    expect(pick(held('new:sub_1:open', 'old:-:closed'), null, true)).toBe('new');
  });
});
