/** `kernelWriteStaysInRecued` — the proof behind the approval ask's "in Recued"
 *  sentence. A `true` here tells the owner their yes changes nothing outside
 *  Recued, so every arm is pinned from BOTH sides: what it proves, and the
 *  near-miss it must not. */

import { describe, expect, it } from 'vitest';

import {
  getKernelOp,
  KERNEL_OP_REGISTRY,
  kernelOpForBackingSlug,
  kernelWriteKeepsHistory,
  kernelWriteStaysInRecued,
  packWriteStaysInRecued,
  qualifyWorkEntityId,
  RECUED_BUILTIN_SOURCE_ID,
  RESERVED_LOCAL_CALENDAR_SLUG,
} from '../index.js';

describe('packWriteStaysInRecued — a pack\'s own records', () => {
  const stamped = { kind: 'core.records', action: 'create', entity: 'payment', owner: { publisher: 'recued-core', pack_slug: 'invoice-book' },
    pack_version: 10, storage_schema_hash: 'a', declaration_hash: 'b', operation_digest: 'c' } as const;
  const records = (binding: unknown) => ({ executes: { create_payment: binding }, schema: { decimal_scale: 4, entities: {} } });
  const ID = 'recued-core.invoice-book.payment.create';
  const manifest = (surfaces: unknown, more: Record<string, unknown> = {}) => ({ surfaces, operations: {
    create_payment: { operation_id: ID }, delete_payment: { operation_id: 'recued-core.invoice-book.payment.delete' }, ...more } }) as never;
  it('is local when the installer bound the operation to the pack\'s Records, by its key or the full id a held call carries', () => {
    for (const operation of ['create_payment', ID]) {
      expect(packWriteStaysInRecued(manifest({ records: records(stamped) }), operation), operation).toBe(true);
    }
  });
  it('⛔ is not proven by an authored binding, another operation, a vendor\'s API or a connector, or a missing manifest', () => {
    const { owner: _owner, ...authored } = stamped;
    expect(packWriteStaysInRecued(manifest({ records: records(authored) }), 'create_payment')).toBe(false);
    expect(packWriteStaysInRecued(manifest({ records: records(stamped) }), 'delete_payment')).toBe(false);
    expect(packWriteStaysInRecued(manifest({ records: records(stamped) }), undefined)).toBe(false);
    for (const outside of ['api', 'connector']) {
      expect(packWriteStaysInRecued(manifest({ records: records(stamped), [outside]: { executes: { create_payment: {} } } }), 'create_payment'), outside).toBe(false);
      expect(packWriteStaysInRecued(manifest({ [outside]: { executes: { create_payment: {} } } }), 'create_payment'), outside).toBe(false);
    }
    // Another operation whose key is this one's full id, with nothing to prove it.
    expect(packWriteStaysInRecued(manifest({ records: records(stamped) }, { [ID]: { operation_id: 'other' } }), ID)).toBe(false);
    for (const none of [undefined, null, {}]) expect(packWriteStaysInRecued(none as never, 'create_payment')).toBe(false);
  });
});

describe('kernelWriteStaysInRecued', () => {
  it('D-434 identifies only the private review as a local write, under either name', () => {
    expect(kernelWriteStaysInRecued('core.webhook.conversation.track', [])).toBe(true);
    expect(kernelWriteStaysInRecued('webhook-conversation-track', [{ project: 'maple/shop' }])).toBe(true);
    expect(kernelWriteStaysInRecued('webhook-event-get', [])).toBe(false);
  });

  it('bookings, commitments and campaign decisions stay local whatever their arguments', () => {
    for (const id of [
      'booking-create', 'core.work-entity.booking.update', 'commitment-create',
      'campaign-decide', 'core.work-entity.campaign.decide',
      'core.work-entity.commitment.fulfill', 'commitment-cancel', 'commitment-propose',
    ]) {
      expect(kernelWriteStaysInRecued(id, []), id).toBe(true);
      expect(kernelWriteStaysInRecued(id, [{ id: 'row-1' }]), id).toBe(true);
    }
  });

  it('2026-12-24 — a quote\'s release and its completion review are local, by id or slug; a workflow that may start a recipe is not', () => {
    for (const id of ['core.work-entity.quote-signoff.release', 'quote-signoff-release', 'core.work-entity.quote-completion.review', 'quote-completion-review']) {
      expect(kernelWriteStaysInRecued(id, [{ signoff_id: 's-1' }]), id).toBe(true);
    }
    for (const id of ['core.work-entity.approval-workflow.continue', 'approval-workflow-continue']) {
      expect(getKernelOp(id) !== undefined || kernelOpForBackingSlug(id) !== undefined, id).toBe(true);
      expect(kernelWriteStaysInRecued(id, [{}]), id).toBe(false);
    }
  });

  it('2026-12-25 — what changes the money a customer\'s invoices record is local and keeps its history, by id or slug', () => {
    const money = KERNEL_OP_REGISTRY.filter((op) => op.op.startsWith('core.work-entity.customer-') && op.risk === 'destructive');
    expect(money.map((op) => op.op).sort()).toEqual([
      'core.work-entity.customer-account-payment.apply', 'core.work-entity.customer-account-payment.correct',
      'core.work-entity.customer-invoice.credit', 'core.work-entity.customer-invoice.credit.correct',
      'core.work-entity.customer-payment.correct', 'core.work-entity.customer-refund.apply', 'core.work-entity.customer-refund.correct',
    ]);
    for (const op of money) for (const id of [op.op, op.backing_slug!]) {
      expect([id, kernelWriteStaysInRecued(id, [{}]), kernelWriteKeepsHistory(id)]).toEqual([id, true, true]);
    }
    // What removes something says so, and what only stays in Recued has no history to keep.
    for (const id of ['core.work-entity.booking.delete', 'commitment-delete', 'shared-delete', 'quote-signoff-release', 'not-a-thing']) {
      expect(kernelWriteKeepsHistory(id), id).toBe(false);
    }
  });

  it('a task is local only when the call pins it to the built-in Source', () => {
    const builtin = RECUED_BUILTIN_SOURCE_ID('task');
    expect(kernelWriteStaysInRecued('task-create', [{ title: 'x' }])).toBe(true);
    expect(kernelWriteStaysInRecued('task-create', [{ title: 'x', source_id: builtin }])).toBe(true);
    expect(kernelWriteStaysInRecued('task-create', [{ title: 'x', source_id: null }])).toBe(true);
    // A vendor Source is outside.
    expect(kernelWriteStaysInRecued('task-create', [{ title: 'x', source_id: 'todoist.c1.task' }]))
      .toBe(false);
    // Unknown args prove nothing for a kind a pack CAN back outside.
    expect(kernelWriteStaysInRecued('task-create', [])).toBe(false);
    // Every call must be pinned: one vendor task spoils the set.
    expect(kernelWriteStaysInRecued('task-create', [
      { title: 'x' }, { title: 'y', source_id: 'todoist.c1.task' },
    ])).toBe(false);
  });

  it('an id-based task write needs a qualified id naming the built-in Source', () => {
    const local = qualifyWorkEntityId({
      kind: 'task', source_id: RECUED_BUILTIN_SOURCE_ID('task'), local_id: 'abc',
    });
    const vendor = qualifyWorkEntityId({
      kind: 'task', source_id: 'todoist.c1.task', source_record_id: '99', local_id: 'abc',
    });
    expect(kernelWriteStaysInRecued('task-update', [{ id: local }])).toBe(true);
    expect(kernelWriteStaysInRecued('core.work-entity.task.mark-done', [{ id: local }])).toBe(true);
    expect(kernelWriteStaysInRecued('task-update', [{ id: vendor }])).toBe(false);
    // A bare row id does not say which Source the row is on.
    expect(kernelWriteStaysInRecued('task-update', [{ id: 'abc' }])).toBe(false);
    // A malformed qualified id is not proof (and does not throw).
    expect(kernelWriteStaysInRecued('task-update', [{ id: 'we1:task:broken' }])).toBe(false);
    // A qualified id of ANOTHER kind is not proof for this one.
    const note = qualifyWorkEntityId({
      kind: 'note', source_id: RECUED_BUILTIN_SOURCE_ID('note'), local_id: 'abc',
    });
    expect(kernelWriteStaysInRecued('task-update', [{ id: note }])).toBe(false);
    // Even one that names the task Source: the id's own kind must match.
    const crossed = qualifyWorkEntityId({
      kind: 'note', source_id: RECUED_BUILTIN_SOURCE_ID('task'), local_id: 'abc',
    });
    expect(kernelWriteStaysInRecued('task-update', [{ id: crossed }])).toBe(false);
  });

  it('a calendar write is local only on the reserved local calendar', () => {
    const local = { slug: RESERVED_LOCAL_CALENDAR_SLUG };
    expect(kernelWriteStaysInRecued('calendar-create', [local])).toBe(true);
    expect(kernelWriteStaysInRecued('core.data.calendar.update', [local])).toBe(true);
    expect(kernelWriteStaysInRecued('calendar-create', [{ slug: 'work-google' }])).toBe(false);
    expect(kernelWriteStaysInRecued('calendar-create', [])).toBe(false);
    // An RSVP is addressed to the organizer, even from the local calendar.
    expect(kernelWriteStaysInRecued('calendar-rsvp', [local])).toBe(false);
  });

  it('every covered call must be local — one Google event spoils a batch', () => {
    expect(kernelWriteStaysInRecued('calendar-create', [
      { slug: RESERVED_LOCAL_CALENDAR_SLUG }, { slug: RESERVED_LOCAL_CALENDAR_SLUG },
    ])).toBe(true);
    expect(kernelWriteStaysInRecued('calendar-create', [
      { slug: RESERVED_LOCAL_CALENDAR_SLUG }, { slug: 'work-google' },
    ])).toBe(false);
  });

  it('stores with no outside half, and saved drafts, are local', () => {
    for (const id of ['shared-write', 'shared-patch', 'annotation-create', 'link-delete',
      'enrichment-upsert', 'mail-draft-create', 'core.mail.draft.update']) {
      expect(kernelWriteStaysInRecued(id, []), id).toBe(true);
    }
  });

  it('anything that reaches outside, or that it cannot classify, is not', () => {
    for (const id of ['mail-send', 'mail-draft-save-to-mailbox', 'mail-move', 'peer-ask',
      'dom-write', 'contact-upsert', 'file-write', 'notify-booking-visitor',
      'acme/hubspot.deals.update', 'not-a-thing']) {
      expect(kernelWriteStaysInRecued(id, [{ slug: RESERVED_LOCAL_CALENDAR_SLUG }]), id).toBe(false);
    }
  });
});
