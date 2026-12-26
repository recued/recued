import type Database from 'better-sqlite3';
import { AssetValidationError, RpcError, type YoursAssetLoanTransfer, type YoursPickup, type YoursPickupCheck,
  type YoursPickupResolution, type YoursTransferCheck } from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';

export function ensurePickupSchema(db: Database.Database) {
  // Keep outcomes even if the asset is deleted. A missing result is a durable stop.
  db.exec(`CREATE TABLE IF NOT EXISTS asset_pickup_request (
    operation TEXT PRIMARY KEY NOT NULL, asset_key TEXT NOT NULL, result TEXT
  )`);
}

type Receipt = { hash: string; reservation_id: string; loan_id: string };
type Check = Omit<YoursPickupCheck, 'action'>;

export function createPickupStore(db: Database.Database, digest: (value: unknown) => string, validId: (value: string) => boolean) {
  const find = db.prepare<[string], { asset_key: string; result: string | null }>(
    'SELECT asset_key,result FROM asset_pickup_request WHERE operation=?');
  const record = db.prepare('INSERT INTO asset_pickup_request(operation,asset_key,result) VALUES (?,?,?)');
  const loan = db.prepare<[string, string, number], { due_on: string | null; outcome: string | null; transferred: number }>(
    `SELECT l.due_on, l.outcome, t.to_loan_id IS NOT NULL AS transferred
     FROM asset_loan l JOIN data_asset a ON a.id=l.asset_id
     LEFT JOIN asset_loan_transfer t ON t.from_loan_id=l.id
     WHERE l.id=? AND a.id=? AND a.created_at=? AND a.deleted_at IS NULL`);
  const changed = () => new RpcError('resource_changed', 'This request belongs to a different checkout. Review the reservation again.', 409);
  const attempt = ({ id, asset_created_at, request_id }: Check, owner: string, transfer: boolean) => {
    if (typeof id !== 'string' || !id || !Number.isSafeInteger(asset_created_at) || !validId(request_id))
      throw new AssetValidationError('Choose a checkout to check.');
    // Existing pickup keys must keep resolving. A transfer check can only stop a transfer.
    const operation = digest(transfer ? [owner, 'transfer', request_id] : [owner, request_id]);
    const key = digest([id, asset_created_at]);
    const prior = find.get(operation);
    if (prior && prior.asset_key !== key) throw changed();
    return { operation, key, prior };
  };
  const outcome = (ref: Check, saved: Receipt): YoursPickupResolution => {
    const { request_id, asset_created_at } = ref;
    const { loan_id, reservation_id } = saved;
    const base = { request_id, asset_created_at, loan_id, reservation_id };
    const current = loan.get(loan_id, ref.id, asset_created_at);
    if (!current) return { ...base, state: 'unavailable' };
    if (!current.outcome) return { ...base, state: 'current', due_on: current.due_on };
    return { ...base, state: current.transferred ? 'transferred' : current.outcome === 'returned' ? 'returned' : 'closed' };
  };

  // A check and delivery serialize on the same database. Neither path repeats a checkout.
  const resolve = db.transaction((ref: YoursPickupCheck | YoursTransferCheck, owner: string): YoursPickupResolution => {
    const { operation, key, prior } = attempt(ref, owner, ref.action === 'asset.transfer.resolve');
    if (prior?.result) return outcome(ref, JSON.parse(prior.result));
    if (!prior) record.run(operation, key, null);
    return { state: 'stopped', request_id: ref.request_id, asset_created_at: ref.asset_created_at };
  });

  function commit<T>(input: YoursPickup | YoursAssetLoanTransfer, owner: string, apply: (hash: string) => { change: T; loan_id: string }):
    { change?: T; resolution: YoursPickupResolution } {
    const { id, request_id, asset_created_at, reservation_id, review_revision, expected_revision } = input;
    if (!request_id || asset_created_at === undefined || typeof review_revision !== 'string' || !review_revision)
      throw new RpcError('resource_changed', 'Reload the webclient to review the pickup before checking out.', 409);
    const ref = { id, request_id, asset_created_at };
    return commitLocalTransaction(db, () => {
      const transfer = input.action === 'asset.reservation.transfer';
      const { operation, key, prior } = attempt(ref, owner, transfer);
      const hash = digest(transfer ? [input.loan_id, reservation_id, expected_revision, review_revision, input.confirmed_parts]
        : [reservation_id, expected_revision, review_revision]);
      if (prior) {
        if (!prior.result) throw new RpcError('resource_changed', transfer ? 'This transfer request was stopped.' : 'This pickup request was stopped.', 409);
        const receipt: Receipt = JSON.parse(prior.result);
        if (receipt.hash !== hash) throw changed();
        return { resolution: outcome(ref, receipt) };
      }
      const { change, loan_id } = apply(hash);
      const receipt = { hash, reservation_id, loan_id };
      record.run(operation, key, JSON.stringify(receipt));
      return { change, resolution: outcome(ref, receipt) };
    });
  }
  return { commit, resolve: resolve.immediate };
}
