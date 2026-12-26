/** D-343 §10.64 (2026-12-24) — a closed commitment's page offers Reopen where Mark fulfilled was, to whoever may use it. */
import { describe, expect, it } from 'vitest';
import type { Commitment } from '@recued/contracts';
import { renderCommitmentReader } from '../work-entity-page/commitment-reader.js';

const commitment = { id: 'bill', source_id: 'recued.commitment', statement: 'Pay Acme Power', direction: 'outbound', promised_at: 100, lifecycle_state: 'fulfilled',
  due_status: 'no_deadline', expiry_policy: 'indefinite', derivation: 'user_declared', state_changed_at: 100, lifecycle_changed_at: 100, due_status_changed_at: 100,
  created_at: 100, updated_at: 100, last_seen_at: 100, sync_state: 'live', conflict_policy: 'recued_wins', blocks_task_ids: [], blocks_project_ids: [] } as Commitment;
const page = (can: { can_reopen?: boolean; busy?: boolean }, inline: boolean) => renderCommitmentReader({ entity: commitment, mode: 'read', can_edit: false, counterparty_label: 'No contact linked' },
  { source_label: 'Recued', can_fulfill: false, can_cancel: false, ...can, inline });
const reopen = (html: string) => [...html.matchAll(/<button[^>]*data-action="reopen-work-entity-commitment"[^>]*>Reopen<\/button>/gu)].map(([button]) => button);

describe('Reopen on a closed commitment', () => {
  it.each([true, false])('once, beside its other actions (beside the list: %s)', inline => {
    const html = page({ can_reopen: true }, inline); expect(reopen(html)).toHaveLength(1); expect(html).not.toContain('read-only here');
    // In the first row, not under "More actions".
    expect(html.split('<details')[0]!.includes('Reopen</button>')).toBe(inline ? true : !html.includes('<details'));
    expect(reopen(page({ can_reopen: true, busy: true }, inline))[0]).toContain('aria-disabled="true"');
  });
  it.each([true, false])('not where it cannot be used, which says so (beside the list: %s)', inline => {
    for (const html of [page({}, inline), page({ can_reopen: false }, inline)]) { expect(reopen(html)).toEqual([]); expect(html).toContain('This promise is read-only here.'); }
  });
});
