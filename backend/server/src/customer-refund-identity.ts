import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { RecordsFriendlyRecord } from '@recued/contracts';
import type { RecordsStore } from './records/store.js';

const OWNER = { publisher: 'recued-core',pack_slug: 'invoice-book' };
export interface RefundIdentityDeps { db: Database.Database;records: RecordsStore }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const evidence = (deps: RefundIdentityDeps,entity: string,id: string) => ({
  record: deps.records.ownerGet(OWNER,entity,id),
  changes: deps.db.prepare('SELECT count(*) AS n,max(event_id) AS event_id FROM core_record_outbox WHERE publisher=? AND pack_slug=? AND kind=? AND pk=?')
    .get(OWNER.publisher,OWNER.pack_slug,entity,id),
});
export const customerRefundRecordIdentity = (deps: RefundIdentityDeps,entity: string,id: string) => hash(evidence(deps,entity,id));
/** The first version whose rows an identity here was saved from: refunds, paid credits
 *  and the payments they cite arrived in 8, a refund's reversal in 9. */
const IDENTITY_SINCE: ReadonlyMap<string,number> = new Map([['payment',8],['paid_credit',8],['refund',8],['refund_reversal',9]]);
/** Version 9 adds refund ancestry and a reversal entity. Keep the durable event
 * identity when comparing unchanged rows created under an earlier version: a migration
 * re-stamps a row with the version it reaches and leaves its content, so try each
 * earlier version, newest first, down to the entity's first, a refund at 8 as it was
 * before ancestry. A release cut raises the version with no schema change
 * (`bump-changed-since-publish.mjs`), so this names no newest version: `=== 9` refused
 * every refund once invoice-book went to 10, and a reversal (new in 9, so never
 * re-stamped while 9 was newest) was not tried at all. */
export const matchesCustomerRefundIdentity = (deps: RefundIdentityDeps,entity: string,id: string,expected: string | null) => {
  const current = evidence(deps,entity,id);
  if (hash(current) === expected) return true;
  const since = IDENTITY_SINCE.get(entity);
  if (!current.record || since === undefined) return false;
  for (let version = current.record._record.version - 1; version >= since; version -= 1) {
    const record: RecordsFriendlyRecord = { ...current.record,_record: { ...current.record._record,version } };
    if (version === 8 && entity === 'refund') {
      if (current.record.replaces_refund_ref != null) continue;
      delete record.replaces_refund_ref;
    }
    if (hash({ record,changes: current.changes }) === expected) return true;
  }
  return false;
};
export interface IssuedCustomerRefund {
  action_id: string;signoff_id: string;kind: 'credit' | 'refund';credit_id: string;payment_id: string;
  payment_identity: string;plan_hash: string;applied_record_hash: string | null;applied_at: number | null;
}
export const issuedCustomerRefund = (deps: RefundIdentityDeps,signoff_id: string,id: string): IssuedCustomerRefund | undefined => {
  const original = deps.db.prepare('SELECT action_id,signoff_id,kind,credit_id,payment_id,payment_identity,plan_hash,applied_record_hash,applied_at FROM customer_refund_actions WHERE action_id=? AND signoff_id=?')
    .get(id,signoff_id) as IssuedCustomerRefund | undefined;
  if (original) return original;
  if (!deps.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customer_refund_corrections'").get()) return;
  const row = deps.db.prepare('SELECT replacement_id AS action_id,signoff_id,credit_id,payment_id,payment_identity,plan_hash,replacement_record_hash AS applied_record_hash,applied_at FROM customer_refund_corrections WHERE replacement_id=? AND signoff_id=? AND applied_at IS NOT NULL')
    .get(id,signoff_id) as Omit<IssuedCustomerRefund,'kind'> | undefined;
  return row ? { ...row,kind: 'refund' } : undefined;
};
