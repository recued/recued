/** D-410 ruling 23, step 23b — the record a workflow is the life of, named from the event that starts a run, and the
 *  entry a workflow follows when the owner set none (spec §20.1, §20.7). The events are built by the emitters' own
 *  helpers where there are some, so a change to their shape shows here. */
import { describe, expect, it } from 'vitest';

import {
  MAIL_FACT_EVENT_ENTITY_TYPE, MAIL_FACT_EVENT_PLATFORM, WORK_ENTITY_BUS_PLATFORM, composePlatformRecordTargetId,
  composeVendorEntityScope, defaultWorkflowEntry, isWorkflowEntry, isWorkflowRecordRef, ledgerRecordKey,
  triggerStartsOnARecord, workflowRecordKey, workflowRecordOfEvent,
} from '../index.js';

describe('D-410 ruling 23, step 23b — the record an event is about', () => {
  it('a work record, a vendor\'s record, a mail fact\'s thing and a pack\'s Records row each name theirs', () => {
    expect(workflowRecordOfEvent({ platform: WORK_ENTITY_BUS_PLATFORM, slug: 'task', entity_type: 'item',
      event_kind: 'updated', record_id: 't-1', at: 1 })).toEqual({ kind: 'work', entity: 'task', id: 't-1' });
    const dealId = composePlatformRecordTargetId('hubspot', 'deal', 'acme', '42');
    expect(workflowRecordOfEvent({ platform: composeVendorEntityScope('hubspot', 'deal'), slug: 'acme', entity_type: 'deal',
      event_kind: 'updated', record_id: dealId, at: 1 }))
      .toEqual({ kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: dealId });
    expect(workflowRecordOfEvent({ platform: MAIL_FACT_EVENT_PLATFORM, slug: 'order', entity_type: MAIL_FACT_EVENT_ENTITY_TYPE,
      event_kind: 'created', record_id: 'thing-7', at: 1 })).toEqual({ kind: 'mail_fact', type: 'order', id: 'thing-7' });
    // As the Records watcher hands its event to the run (`wire-records-outbox.ts`).
    expect(workflowRecordOfEvent({ type: 'record.updated', event_id: 'e-1', pack_ref: 'publisher-a/jobs', pack_version: 1,
      kind: 'job', id: 'job-3', revision: 2, changed_fields: ['title'], cause: 'owner' }))
      .toEqual({ kind: 'records', publisher: 'publisher-a', pack_slug: 'jobs', entity: 'job', id: 'job-3' });
  });

  it('anything else names none: mail, a file, a run\'s outcome, a webhook, a mail fact\'s other news, a broken event', () => {
    for (const event of [
      { platform: 'mail', slug: 'work', entity_type: 'message', event_kind: 'created', record_id: 'm-1' },
      { platform: 'file', slug: 'inbox', entity_type: 'file', event_kind: 'created', record_id: 'f-1' },
      { platform: 'run', slug: 'pay-bills', entity_type: 'dsh_pay', event_kind: 'failed', record_id: 'run-1' },
      { platform: 'webhook', slug: 'task', entity_type: 'message', event_kind: 'created', record_id: 't-1' },
      { platform: MAIL_FACT_EVENT_PLATFORM, slug: 'order', entity_type: 'other', event_kind: 'created', record_id: 'x' },
      { platform: 'connection.api.hubspot', slug: 'acme', entity_type: 'deal', event_kind: 'created', record_id: 'd' },
      { platform: composeVendorEntityScope('hubspot', 'deal'), slug: '', entity_type: 'deal', event_kind: 'created', record_id: 'd' },
      { platform: WORK_ENTITY_BUS_PLATFORM, slug: 'invoice', entity_type: 'item', event_kind: 'created', record_id: 'i' },
      { type: 'record.created', pack_ref: 'no-publisher', kind: 'job', id: 'j' },
      { type: 'record.created', pack_ref: '/jobs', kind: 'job', id: 'j' },
      { type: 'record.created', pack_ref: 'publisher-a/jobs', kind: 'job', id: '' },
      null, 'data.work.task', 7,
    ]) {
      expect(workflowRecordOfEvent(event)).toBeUndefined();
    }
  });

  it('one key per record: the run ledger\'s for its own kinds, each kind apart; a malformed ref is none', () => {
    const work = { kind: 'work', entity: 'task', id: 't-1' } as const;
    const row = { kind: 'records', publisher: 'p', pack_slug: 'jobs', entity: 'job', id: 'j-1' } as const;
    expect(workflowRecordKey(work)).toBe(ledgerRecordKey(work));
    expect(workflowRecordKey(row)).toBe(ledgerRecordKey(row));
    const keys = [work, row, { kind: 'vendor', vendor: 'hubspot', entity: 'deal', connection: 'acme', id: 't-1' },
      { kind: 'mail_fact', type: 'task', id: 't-1' }].map((ref) => workflowRecordKey(ref as never));
    expect(new Set(keys).size).toBe(4);
    expect([work, row, { kind: 'mail_fact', type: 'order', id: 'x' }].every(isWorkflowRecordRef)).toBe(true);
    expect([{ kind: 'vendor', vendor: 'hubspot', entity: 'deal', id: 'd' }, { kind: 'op', catalog_slug: 'xero', resource: 'bill', id: 'b' },
      { kind: 'work', entity: 'invoice', id: 'i' }, null].some(isWorkflowRecordRef)).toBe(false);
    expect([isWorkflowEntry('record'), isWorkflowEntry('occurrence'), isWorkflowEntry('each'), isWorkflowEntry(null)])
      .toEqual([true, true, false, false]);
  });
});

describe('D-410 ruling 23, step 23b — a workflow\'s entry when the owner set none', () => {
  it('a trigger on a record\'s event, raw or sugar; never mail, a file, a run\'s outcome, a message or a page', () => {
    for (const entry of [
      { event: 'data.work.task.**' }, { event: 'data.connection.api.hubspot.deal.**.updated' },
      { event: 'data.mail_fact.order.thing.*' }, { event: 'record.created' }, { event: 'record.*' },
      { on: 'deal.changed' }, { on: 'hubspot.deal.changed' }, { on: 'quickbooks.bill.created' },
      { on: 'mail_fact' }, { on: 'mail_fact.order' },
    ]) {
      expect(triggerStartsOnARecord(entry)).toBe(true);
    }
    for (const entry of [
      { event: 'data.mail.work.**' }, { event: 'data.file.inbox.*.created' }, { event: 'run.pay-bills.*.failed' },
      { event: 'data.webhook.**' }, { on: 'message.received' }, { on: 'reception.request' },
      { on: 'form_response.accepted' }, { on: 'element.changed' }, { on: 'deal.received' }, { on: 'task.changed' }, {},
    ]) {
      expect(triggerStartsOnARecord(entry)).toBe(false);
    }
  });

  it('a record\'s workflow when a recipe of it starts on a record\'s event; else one per start', () => {
    expect(defaultWorkflowEntry([{ event_triggers: [{ event: 'run.record-bill.*.completed' }] },
      { event_triggers: [{ event: 'data.mail.work.**' }, { on: 'deal.changed' }] }])).toBe('record');
    expect(defaultWorkflowEntry([{ event_triggers: [{ event: 'run.record-bill.*.completed' }] }, {}, null])).toBe('occurrence');
    expect(defaultWorkflowEntry([])).toBe('occurrence');
  });
});
