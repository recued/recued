import type Database from 'better-sqlite3';
import { AssetValidationError, RpcError, type YoursRepairSave, type YoursRepairCheck, type YoursRepairResolution } from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';

type Receipt = { hash: string; hold_id: string; mode: YoursRepairSave['mode']; loan_id?: string };
type Request = YoursRepairSave | YoursRepairCheck;
export const repairChanged = () => new RpcError('resource_changed', 'The equipment, loan or bookings changed. Review the repair again.', 409);

export function createRepairRequests(db: Database.Database, digest: (input: unknown) => string) {
  const lookup = db.prepare<[string], { asset_key: string; result: string | null }>(
    'SELECT asset_key,result FROM asset_repair_request WHERE operation=?');
  const store = db.prepare('INSERT INTO asset_repair_request(operation,asset_key,result) VALUES (?,?,?)');
  const holds = db.prepare<[string, string, number], { rechecked_at: number | null; active: string | null }>(`
    SELECT h.rechecked_at, latest.id AS active FROM asset_repair_hold h
    JOIN data_asset a ON a.id=h.asset_id AND a.created_at=h.asset_created_at AND a.deleted_at IS NULL
    LEFT JOIN asset_repair_hold latest ON latest.asset_id=a.id AND latest.asset_created_at=a.created_at AND latest.rechecked_at IS NULL
    WHERE h.id=? AND h.asset_id=? AND h.asset_created_at=?`);
  const loan = db.prepare<[string, string], { outcome: string | null }>('SELECT outcome FROM asset_loan WHERE id=? AND asset_id=?');

  function describe(input: Request, saved?: Receipt): YoursRepairResolution {
    const { request_id, asset_created_at, asset_id } = input;
    const base = { request_id, asset_created_at };
    if (!saved) return { ...base, state: 'stopped' };
    const { hold_id, mode, loan_id } = saved;
    // An old receipt identifies the original hold, not the current lending decision.
    const current = holds.get(hold_id, asset_id, asset_created_at);
    const state = !current ? 'unavailable' : current.active === hold_id ? 'held' : current.active ? 'superseded' : 'cleared';
    if (!loan_id) return { ...base, hold_id, mode, state };
    const original = current && loan.get(loan_id, asset_id);
    return { ...base, hold_id, mode, state, loan: { id: loan_id,
      state: !original ? 'unavailable' : !original.outcome ? 'open' : original.outcome === 'returned' ? 'returned' : 'closed' } };
  }

  // A check and a save serialize before looking for the same owner-scoped receipt.
  function run<T>(input: Request, owner: string, apply: (save: YoursRepairSave) => { hold_id: string; change?: T }):
    { resolution: YoursRepairResolution; change?: T } {
    const { asset_id, asset_created_at, request_id } = input;
    if (typeof asset_id !== 'string' || !asset_id || !Number.isSafeInteger(asset_created_at)
        || typeof request_id !== 'string' || !/^repair:[a-zA-Z0-9_-]{16,120}$/u.test(request_id))
      throw new AssetValidationError('Choose the original repair request.');
    const operation = digest([owner, request_id]);
    const key = digest([asset_id, asset_created_at]);
    return commitLocalTransaction(db, () => {
      const prior = lookup.get(operation);
      if (prior && prior.asset_key !== key) throw repairChanged();
      const saved: Receipt | undefined = prior?.result ? JSON.parse(prior.result) : undefined;
      if (input.action === 'asset.repair.resolve') {
        if (!prior) store.run(operation, key, null);
        return { resolution: describe(input, saved) };
      }
      const { mode, note, review_revision } = input;
      const photo = 'photo' in input ? input.photo : undefined;
      const loan_id = 'loan_id' in input ? input.loan_id : undefined;
      const hash = digest([mode, review_revision, 'hold_id' in input && input.hold_id, loan_id, note, photo?.file_id, photo?.selection_revision]);
      if (prior) {
        if (!saved) throw new RpcError('resource_changed', 'This repair request was stopped.', 409);
        if (saved.hash !== hash) throw repairChanged();
        return { resolution: describe(input, saved) };
      }
      const { change, hold_id } = apply(input);
      const receipt: Receipt = { mode, hold_id, hash, loan_id };
      store.run(operation, key, JSON.stringify(receipt));
      return { resolution: describe(input, receipt), change };
    });
  }
  return { run };
}
