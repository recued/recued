/** 2026-12-24 — the values of a held call that no person can read, and the calls of one approval as a message lists them.
 *  The question that releases a quote carried "Signoff ID: 82e274b9-…" and "Expected plan hash: fd49764a…", the one for a
 *  meeting's tasks "idempotency_key: meeting-outcomes-task:6fb0…", "(empty)" and "due_at: 15 Jan 2027, 00:00 UTC", and an
 *  email's "Reconciliation ID: fsdp.hold.rec_…". */
import { describe, expect, it } from 'vitest';

import { internalReferencesLine, isInternalReference, isRetryKey, MAIL_SOURCE_LABEL, renderBatchItemsBlock, renderBatchItemsPlainly } from '../index.js';

const UUID = '82e274b9-09b4-497b-b528-5d960084ba24';
const HASH = 'fd49764ac5e32d80b257480e9de25fccda8f65ff6ec9ebf1d87c7f3dbd842522';

describe('a value no person can read', () => {
  it('is an id or a hash Recued gave one of its records, or a check that a record is unchanged', () => {
    for (const [key, value] of [
      ['signoff_id', UUID], ['patch.task_id', `task_${UUID}`], ['source_extension_blob.thing_id', `mthing_${UUID.toUpperCase()}`],
      ['source_record_hash', HASH], ['expected_plan_hash', HASH], ['expected_revision', 4], ['body.expected_version', '7'],
      ['expected_hash', 'v1:abc'],
    ] as const) expect(isInternalReference(key, value), key).toBe(true);
  });

  it('is no value a person can read, whatever its field is called, and no such value under a field that is no id', () => {
    for (const [key, value] of [
      ['assigned_contact_id', 'leo@marsh.example'], ['deal_id', '9001'], ['invoice_id', 'INV-51'], ['form_id', 'fd_foundation_client_inquiry_v1'],
      ['order_ref', 'Q-41'], ['title', UUID], ['body', HASH], ['ids', [UUID]], ['signoff_id', null], ['signoff_id', ''],
      ['expected_revision', null], ['expected_sender_email', 'ana@shop.example'], ['expected_body_contains_any', 'quote'],
      ['quote_id', `${UUID} and more`],
    ] as const) expect(isInternalReference(key, value), key).toBe(false);
  });

  it('a retry key: what keeps a call from counting twice', () => {
    for (const key of ['idempotency_key', 'Idempotency-Key', 'headers.Klarna-Idempotency-Key', 'idempotencyKey', 'reconciliation_id', 'mail.reconciliation_id']) {
      expect(isRetryKey(key), key).toBe(true);
    }
    for (const key of ['reconciliation_ids_seen', 'bank_reconciliation_id', 'request_id', 'title']) expect(isRetryKey(key), key).toBe(false);
  });
});

const task = (title: string, due_at: number | null, over: Record<string, unknown> = {}) => ({ summary: title, args_preview: {
  title, idempotency_key: `meeting-outcomes-task:${HASH}`, body: `${title}, for the summer fair`, due_at,
  assigned_contact_id: 'leo@marsh.example', priority: 'medium', parent_project_id: UUID, container_names: [], notes: null, ...over,
} });
const DAY = Date.UTC(2027, 0, 15);
const OWN = { leave_out: isRetryKey, internal: isInternalReference };

describe('the calls of one approval, as a message lists them', () => {
  it('in words: no retry key, an empty field said so, a due day as its day, an id by its name alone', () => {
    const calls = [task('Ask the baker', DAY), task('Book the castle', Date.UTC(2027, 0, 31)), task('Buy tape', null)];
    expect(renderBatchItemsPlainly(calls, OWN).split('\n')).toEqual([
      '  For all 3: Assigned to: leo@marsh.example · Priority: medium',
      '  1. Title: Ask the baker · Body: Ask the baker, for the summer fair · Due: 15 Jan 2027',
      '  2. Title: Book the castle · Body: Book the castle, for the summer fair · Due: 31 Jan 2027',
      '  3. Title: Buy tape · Body: Buy tape, for the summer fair · Due at: not set',
      '  Not set: Notes',
      '  Empty: Where it goes',
      '  and 1 internal reference in Recued: Project',
    ]);
    // The app's card reads the block it always did, each value under its own key.
    const block = renderBatchItemsBlock(calls);
    for (const raw of ['idempotency_key: ', 'parent_project_id: 82e274b9…', 'container_names: (empty)', 'due_at: 15 Jan 2027\n']) expect(block).toContain(raw);
  });

  it('2026-12-25 — by the names their own card gives them: a booking starts and ends, a commitment is due', () => {
    const HALF_TEN = DAY + 10.5 * 3_600_000;
    const made = (title: string, over: Record<string, unknown>) => ({ summary: title, args_preview: { title, lifecycle_state: 'confirmed',
      monetary_value: { amount: '320.00', currency: 'USD' }, ...over } });
    expect(renderBatchItemsPlainly([made('A stay', { slot_start_at: HALF_TEN }), made('A bill', { promised_for_at: DAY })], OWN).split('\n')).toEqual([
      '  For all 2: Status: confirmed · Amount: 320.00 · Currency: USD',
      '  1. Title: A stay · Starts: 15 Jan 2027, 10:30 UTC',
      '  2. Title: A bill · Due: 15 Jan 2027',
    ]);
  });

  it('names a value it was told to leave out or fold only where it was told, and never drops one', () => {
    const vendor = renderBatchItemsPlainly([task('One', DAY), task('Two', DAY)], {});
    expect(vendor).toContain('Idempotency key: ');
    expect(vendor).toContain('Project: 82e274b9…');
    // A known name is what the owner reads, not an id.
    expect(renderBatchItemsPlainly([task('One', DAY), task('Two', DAY)], { ...OWN, labels: { parent_project_id: { [UUID]: 'Summer fair' } } }))
      .toContain('Project: Summer fair');
    // An id that differs is named once, whichever call carries it.
    expect(renderBatchItemsPlainly([task('One', DAY), task('Two', DAY, { parent_project_id: `prj_${UUID}`, task_id: UUID })], OWN).split('\n').at(-1))
      .toBe('  and 2 internal references in Recued: Project, Task ID');
  });

  it('2026-12-25 — the source of an email written in HTML is folded with them and is no reference', () => {
    expect(internalReferencesLine([MAIL_SOURCE_LABEL])).toBe('and in Recued: Body, exactly as it is sent (HTML)');
    expect(internalReferencesLine(['Signoff ID', `Send an email · ${MAIL_SOURCE_LABEL}`]))
      .toBe('and 1 internal reference in Recued: Signoff ID; also there: Send an email · Body, exactly as it is sent (HTML)');
  });

  it('shows the ids of calls that say nothing else', () => {
    expect(renderBatchItemsPlainly([{ summary: 'a', args_preview: { id: UUID } }, { summary: 'b', args_preview: { id: `x_${UUID}` } }], OWN).split('\n'))
      .toEqual(['  1. ID: 82e274b9…', '  2. ID: x_82e274b9…']);
    // One call that says more does not hide the other's only word.
    expect(renderBatchItemsPlainly([{ summary: 'a', args_preview: { id: UUID, title: 'Tape' } }, { summary: 'b', args_preview: { id: `x_${UUID}` } }], OWN))
      .toContain('2. ID: x_82e274b9…');
  });

  it('one call, the same call several times, more than it lists, and a call it cannot read', () => {
    const one = { summary: 'x', args_preview: { subject: 'New time', cc: null, signoff_id: UUID } };
    expect(renderBatchItemsPlainly([one], OWN).split('\n'))
      .toEqual(['  Subject: New time', '  Not set: CC', '  and 1 internal reference in Recued: Signoff ID']);
    expect(renderBatchItemsPlainly([one, one], OWN).split('\n')[0]).toBe('  All 2 are the same: Subject: New time');
    const many = Array.from({ length: 14 }, (_, n) => ({ summary: 'x', args_preview: { subject: `S${String(n)}` } }));
    expect(renderBatchItemsPlainly(many, { answering: 'your answer' }).split('\n').slice(-2)).toEqual(['  12. Subject: S11', '  …and 2 more (your answer covers all 14)']);
    expect(renderBatchItemsPlainly([one, { summary: 'contact_id: 52' }], OWN)).toBe(renderBatchItemsBlock([one, { summary: 'contact_id: 52' }]));
  });

  it('a due with a time keeps its time', () => {
    expect(renderBatchItemsPlainly([task('One', DAY + 3_600_000)], OWN)).toContain('Due: 15 Jan 2027, 01:00 UTC');
  });
});
