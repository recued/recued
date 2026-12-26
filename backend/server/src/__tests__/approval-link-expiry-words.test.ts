/** How long a link still works, as its visitor reads it on the page. The owner's own view of the same link
 *  rounds to the nearest day (`customer-request-expiry.ts`); both have to say the same. */
import { expect, it } from 'vitest';
import type { ApprovalLinkConfig } from '@recued/contracts';

import { buildApprovalLinkSourceView } from '../ports/reception/transformations/approval-link.js';

const NOW = Date.UTC(2026, 11, 24, 13, 20), MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const config: ApprovalLinkConfig = {
  display_name: 'Robin Reid, Tiling', action_kind: 'approve_wording', prompt: 'Do you accept this quote?',
  visitor_field_constraints: { name: 'optional', email: 'optional' }, expiry_days: 7,
  context_raw: { summary: 'Quote Q-12' }, on_action: { target_id: 'quote-12', on_approve_action: 'fire_recipe' },
};
const says = (left: number | null) => buildApprovalLinkSourceView(config, left === null ? null : NOW + left, NOW).expiry_display;

it.each([
  ['the minute after a 7-day link is made', 7 * DAY - MINUTE, 'This link expires in about 7 days.'],
  ['the next day', 6 * DAY - HOUR, 'This link expires in about 6 days.'],
  ['two days before it ends', 2 * DAY, 'This link expires in about 2 days.'],
  ['in its last two days', 2 * DAY - MINUTE, 'This link expires in about 48 hours.'],
  ['on its last day', 20 * HOUR + 10 * MINUTE, 'This link expires in about 20 hours.'],
  ['with an hour left', HOUR, 'This link expires in about an hour.'],
  ['with less than an hour left', 59 * MINUTE, 'This link expires within the hour.'],
  ['once it has ended', 0, 'This link has expired.'],
  ['when it has no end', null, 'This link does not expire.'],
] as const)('says how long the link still works: %s', (_when, left, words) => {
  expect(says(left)).toBe(words);
});
