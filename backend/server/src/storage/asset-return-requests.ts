import type Database from 'better-sqlite3';
import { AssetValidationError, RpcError, type YoursReturnCheck, type YoursReturnResolution, type YoursReturnSave } from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';

export function ensureReturnSchema(db: Database.Database) {
  // A check that wins the race leaves a durable stop. Keep both outcomes across asset deletion.
  db.exec(`CREATE TABLE IF NOT EXISTS asset_return_request (
    operation TEXT PRIMARY KEY NOT NULL, asset_key TEXT NOT NULL,
    request_hash TEXT, loan_id TEXT, returned_at INTEGER
  )`);
}

export function createReturnRequests(db: Database.Database, digest: (value: unknown) => string, validId: (id: unknown) => boolean) {
  const find = db.prepare<[string], { asset_key: string; request_hash: string | null; loan_id: string | null; returned_at: number | null }>(
    'SELECT asset_key,request_hash,loan_id,returned_at FROM asset_return_request WHERE operation=?');
  const store = db.prepare('INSERT INTO asset_return_request(operation,asset_key,request_hash,loan_id,returned_at) VALUES (?,?,?,?,?)');
  const changed = () => new RpcError('resource_changed', 'This request belongs to a different return. Review the loan again.', 409);

  return function run<T>(input: YoursReturnCheck | YoursReturnSave, owner: string, now: number, apply: (save: YoursReturnSave) => T):
    { change?: T; resolution: YoursReturnResolution } {
    const { request_id, asset_created_at, id } = input;
    if (typeof id !== 'string' || !id || !Number.isSafeInteger(asset_created_at) || !validId(request_id))
      throw new AssetValidationError('Choose the original return request.');
    const ref = { request_id, asset_created_at };
    const operation = digest([owner, request_id]);
    const key = digest([id, asset_created_at]);
    return commitLocalTransaction(db, () => {
      const prior = find.get(operation);
      if (prior && prior.asset_key !== key) throw changed();
      const hash = input.action === 'asset.return.save' ? digest([input.loan_id, input.review_revision]) : null;
      if (prior?.loan_id && prior.returned_at !== null) {
        if (hash && prior.request_hash !== hash) throw changed();
        return { resolution: { ...ref, state: 'saved', loan_id: prior.loan_id, returned_at: prior.returned_at } };
      }
      if (input.action === 'asset.return.resolve') {
        if (!prior) store.run(operation, key, null, null, null);
        return { resolution: { ...ref, state: 'stopped' } };
      }
      if (prior) throw new RpcError('resource_changed', 'This return request was stopped. Review the loan again.', 409);
      const change = apply(input);
      store.run(operation, key, hash, input.loan_id, now);
      return { change, resolution: { ...ref, state: 'saved', loan_id: input.loan_id, returned_at: now } };
    });
  };
}
