/** D-410 slice 2 — what one call made or changed, as the gate stamps it for the ledger (spec §8, §15.6): a Records op
 *  from its binding, any other op from its Record piece; a read, an import, or an op that points at no record stamps
 *  nothing. And what started the run, as a record's page says it. */
import { describe, expect, it } from 'vitest';
import {
  isLedgerRecordRef, ledgerRecordKey, ledgerRecordOfEvent, ledgerRunKindOf, ledgerStampsFor, ledgerWorkKeyPrefix,
  WORK_ENTITY_BUS_PLATFORM, WORK_ENTITY_KINDS,
  type ExecutionSource, type IngredientManifest, type OpTermDeclaration,
} from '../index.js';

const OWNER = { publisher: 'recued-core', pack_slug: 'invoice-book' };
const records = (bindings: Record<string, Record<string, unknown>>): IngredientManifest => ({
  slug: 'records-abc',
  operations: Object.fromEntries(Object.keys(bindings).map((op) => [op, { operation_id: `recued-core/invoice-book.${op}`, risk_tier: 'write' }])),
  surfaces: { records: { executes: Object.fromEntries(Object.entries(bindings).map(([op, binding]) => [op, { kind: 'core.records', owner: OWNER, ...binding }])) } },
}) as unknown as IngredientManifest;
const manifest = records({
  'invoice.create': { action: 'create', entity: 'invoice' },
  'invoice.update': { action: 'update', entity: 'invoice' },
  'invoice.delete': { action: 'delete', entity: 'invoice' },
  'invoice.get': { action: 'get', entity: 'invoice' },
  'invoice.import': { action: 'import', entity: 'invoice' },
  'invoice.post': { action: 'batch', entity: 'invoice', allow: [{ entity: 'invoice', action: 'create' }, { entity: 'payment', action: 'update' }] },
});
const invoice = (id: string) => ({ kind: 'records', ...OWNER, entity: 'invoice', id });

describe('a Records op, from its binding', () => {
  it('a create made the row it returns; an update changed the row it names; a delete deleted it', () => {
    expect(ledgerStampsFor({ manifest, operation: 'invoice.create', args: { values: {} }, result: { record: { id: 'inv_1' } } }))
      .toEqual([{ action: 'made', record: invoice('inv_1'), operation_id: 'recued-core/invoice-book.invoice.create' }]);
    expect(ledgerStampsFor({ manifest, operation: 'invoice.update', args: { id: 'inv_1', set: {} }, result: { record: { id: 'inv_1' } } }))
      .toEqual([{ action: 'changed', record: invoice('inv_1'), operation_id: 'recued-core/invoice-book.invoice.update' }]);
    expect(ledgerStampsFor({ manifest, operation: 'invoice.delete', args: { id: 'inv_1' }, result: { deleted: true, id: 'inv_1' } }))
      .toEqual([{ action: 'deleted', record: invoice('inv_1'), operation_id: 'recued-core/invoice-book.invoice.delete' }]);
  });

  it('a batch stamps each write it applied, with its own entity', () => {
    const stamps = ledgerStampsFor({
      manifest, operation: 'invoice.post',
      args: { ops: [{ entity: 'invoice', action: 'create', args: { values: {} } }, { entity: 'payment', action: 'update', args: { id: 'pay_1' } }] },
      result: { batch: true, count: 2, results: [{ record: { id: 'inv_9' } }, { record: { id: 'pay_1' } }] },
    });
    expect(stamps.map((stamp) => `${stamp.action} ${stamp.record.kind === 'records' ? `${stamp.record.entity}/${stamp.record.id}` : ''}`))
      .toEqual(['made invoice/inv_9', 'changed payment/pay_1']);
  });

  it('a read, an import (which names no row it wrote), and a create that returned no row stamp nothing', () => {
    expect(ledgerStampsFor({ manifest, operation: 'invoice.get', args: { id: 'inv_1' }, result: { record: { id: 'inv_1' } } })).toEqual([]);
    expect(ledgerStampsFor({ manifest, operation: 'invoice.import', args: {}, result: { written: 3 } })).toEqual([]);
    expect(ledgerStampsFor({ manifest, operation: 'invoice.create', args: {}, result: { record: null } })).toEqual([]);
  });
});

describe('any other op, from its Record piece', () => {
  const vendor = {
    slug: 'xero', operations: { 'bill.update': { operation_id: 'recued-core/xero.bill.update', risk_tier: 'write' },
      'bill.delete': { operation_id: 'recued-core/xero.bill.delete', risk_tier: 'destructive' } },
  } as unknown as IngredientManifest;
  const CHANGE: OpTermDeclaration = { term: 'change_record', record: { from: [{ arg: 'bill_id' }] } };

  it('changed the record its argument names, on its connection, once however many terms point at it', () => {
    expect(ledgerStampsFor({ manifest: vendor, operation: 'bill.update', args: { bill_id: 'B-7' }, result: {}, terms: [CHANGE, CHANGE],
      connection: 'xero-main' })).toEqual([{ action: 'changed', operation_id: 'recued-core/xero.bill.update',
      record: { kind: 'op', catalog_slug: 'xero', resource: 'bill', connection: 'xero-main', id: 'B-7' } }]);
    expect(ledgerStampsFor({ manifest: vendor, operation: 'bill.delete', args: { bill_id: 'B-7' }, result: {},
      terms: [{ term: 'delete', record: { from: [{ arg: 'bill_id' }] } }] })[0]?.action).toBe('deleted');
  });

  it('an op whose terms point at no record, or whose call leaves the argument out, stamps nothing', () => {
    expect(ledgerStampsFor({ manifest: vendor, operation: 'bill.update', args: { bill_id: 'B-7' }, result: {} })).toEqual([]);
    expect(ledgerStampsFor({ manifest: vendor, operation: 'bill.update', args: {}, result: {}, terms: [CHANGE] })).toEqual([]);
  });
});

describe('the record\'s key, and what started the run', () => {
  it('one key per record, whatever stamped it; a malformed reference is refused', () => {
    expect(ledgerRecordKey(invoice('inv_1') as never)).toBe('records:recued-core/invoice-book/invoice/inv_1');
    expect(ledgerRecordKey({ kind: 'op', catalog_slug: 'xero', resource: 'bill', id: 'B-7' })).toBe('op:xero::bill:B-7');
    expect(isLedgerRecordRef(invoice('inv_1'))).toBe(true);
    expect(isLedgerRecordRef({ kind: 'records', publisher: 'recued-core', entity: 'invoice', id: 'inv_1' })).toBe(false);
  });

  it('D-410 slice 4b — a work record by its kind and id, its key starting as the work store\'s trigger forgets it', () => {
    expect(ledgerRecordKey({ kind: 'work', entity: 'task', id: 't-1' })).toBe('work:task:t-1');
    for (const entity of WORK_ENTITY_KINDS) {
      const ref = { kind: 'work', entity, id: 'x-1' } as const;
      expect(isLedgerRecordRef(ref), entity).toBe(true);
      expect(ledgerRecordKey(ref)).toBe(`${ledgerWorkKeyPrefix(entity)}x-1`);
    }
    // Each kind its own key: a task and a note may share an id.
    expect(ledgerRecordKey({ kind: 'work', entity: 'note', id: 't-1' })).not.toBe(ledgerRecordKey({ kind: 'work', entity: 'task', id: 't-1' }));
    for (const bad of [{ kind: 'work', entity: 'contact', id: 'x' }, { kind: 'work', entity: 'task', id: '' }, { kind: 'work', entity: 'task' },
      { kind: 'work', id: 'x' }]) expect(isLedgerRecordRef(bad), JSON.stringify(bad)).toBe(false);
  });

  it('D-410 slice 4b — the work record an event is about, as a rule\'s run keeps it; none for any other event', () => {
    for (const entity of WORK_ENTITY_KINDS) {
      const ref = ledgerRecordOfEvent({ platform: WORK_ENTITY_BUS_PLATFORM, slug: entity, record_id: 'x-1' });
      expect(ref, entity).toEqual({ kind: 'work', entity, id: 'x-1' });
      expect(isLedgerRecordRef(ref), entity).toBe(true);
    }
    // As the work store's events carry it: the platform `work`, the kind as the slug.
    expect(WORK_ENTITY_BUS_PLATFORM).toBe('work');
    for (const event of [
      { platform: 'mail', slug: 'task', record_id: 'x-1' }, { platform: 'mail_fact', slug: 'bill', record_id: 'x-1' },
      { platform: 'work', slug: 'contact', record_id: 'x-1' }, { platform: 'work', slug: 'task', record_id: '' },
      { platform: 'work', slug: 'task', record_id: 7 }, { platform: 'work', slug: 'task' }, { slug: 'task', record_id: 'x-1' },
      {}, null, undefined,
    ]) expect(ledgerRecordOfEvent(event), JSON.stringify(event)).toBeUndefined();
  });

  it('a schedule, a scheduled prompt, a rule, an AI automation, a webhook, a form; nothing for a run someone watched', () => {
    const schedule = { channel: 'schedule', actor: 'system', cron: '* * * * *', source_recipe: 'r' } as ExecutionSource;
    expect(ledgerRunKindOf(schedule)).toBe('schedule');
    expect(ledgerRunKindOf({ ...schedule, source_recipe: undefined, prompt_schedule: {} } as unknown as ExecutionSource)).toBe('scheduled_prompt');
    expect(ledgerRunKindOf({ channel: 'reactive', actor: 'system', event_kind: 'e', source_recipe: 'r' })).toBe('rule');
    expect(ledgerRunKindOf({ channel: 'reactive', actor: 'system', event_kind: 'e', source_recipe: 'r',
      ai_automation: { automation_id: 'd', incident_rank: 'routine', grid: { preset: 'balanced' } } } as ExecutionSource)).toBe('ai_automation');
    expect(ledgerRunKindOf({ channel: 'webhook', actor: 'anonymous', vendor: 'v', webhook_secret_id: 'w' })).toBe('webhook');
    expect(ledgerRunKindOf({ channel: 'reception', actor: 'anonymous', reception_id: 'f' })).toBe('form');
    expect(ledgerRunKindOf({ channel: 'user', actor: 'user_self', user_id: 'u', client_token_id: 't' })).toBeUndefined();
    expect(ledgerRunKindOf(undefined)).toBeUndefined();
  });
});
