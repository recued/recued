import type Database from 'better-sqlite3';
import {
  AssetValidationError, RpcError, assessReturnDate, isAssetDate,
  type Asset, type YoursChangeReturnDate, type YoursCheckReturnDate, type YoursReturnDateReview, type YoursReturnDateResolution,
} from '@recued/contracts';

export function ensureReturnDateSchema(db: Database.Database) {
  // An old request must stay resolved even when the equipment and loan are removed.
  db.exec(`CREATE TABLE IF NOT EXISTS asset_return_date_request (
    operation TEXT PRIMARY KEY NOT NULL, asset_key TEXT NOT NULL, result TEXT
  )`);
  const migrated = () => db.prepare("SELECT 1 FROM pragma_table_info('asset_loan') WHERE name='due_revision'").get();
  if (!migrated()) db.transaction(() => {
    if (!migrated()) db.exec('ALTER TABLE asset_loan ADD COLUMN due_revision INTEGER NOT NULL DEFAULT 1');
  }).immediate();
}

type Receipt = { hash: string; loan_id: string; revision: number; requested_due_on: string | null };
type Loan = { id: string; asset_id: string; closed_at: number | null; due_on: string | null; due_revision: number };
type Ref = Omit<YoursCheckReturnDate, 'action'>;

export function createReturnDateStore<L extends Loan>(db: Database.Database, deps: {
  digest(value: unknown): string;
  validLoanId(value: unknown): boolean;
  readAsset(id: string): Asset;
  byId(id: string): L | undefined;
  dayAt(now: number): string;
  review(asset: Asset, loan: L, today: string, owner: string): YoursReturnDateReview;
}) {
  const { digest, validLoanId, readAsset, byId, review, dayAt } = deps;
  const find = db.prepare<[string], { asset_key: string; result: string | null }>(
    'SELECT asset_key,result FROM asset_return_date_request WHERE operation=?');
  const record = db.prepare('INSERT INTO asset_return_date_request(operation,asset_key,result) VALUES (?,?,?)');
  const update = db.prepare('UPDATE asset_loan SET due_on=?, due_revision=due_revision+1 WHERE id=?');
  const changed = () => new RpcError('resource_changed', 'The loan, equipment or schedule changed. Review the return date again.', 409);
  const attempt = ({ id, asset_created_at, request_id }: Ref, owner: string) => {
    if (typeof id !== 'string' || !Number.isSafeInteger(asset_created_at) || !validLoanId(request_id))
      throw new AssetValidationError('Choose a return date change to check.');
    const operation = digest([owner, request_id]);
    const key = digest([id, asset_created_at]);
    const prior = find.get(operation);
    if (prior && prior.asset_key !== key) throw changed();
    return { operation, key, prior };
  };
  const outcome = (ref: Ref, saved: Receipt): YoursReturnDateResolution => {
    const loan = byId(saved.loan_id);
    const base = { request_id: ref.request_id, asset_created_at: ref.asset_created_at,
      loan_id: saved.loan_id, requested_due_on: saved.requested_due_on };
    if (!loan || loan.asset_id !== ref.id || loan.closed_at !== null || readAsset(ref.id).created_at !== ref.asset_created_at)
      return { ...base, state: 'closed' };
    return { ...base, state: loan.due_revision === saved.revision ? 'saved' : 'later_changed', current_due_on: loan.due_on };
  };

  // Check and write take the same lock. A missing receipt becomes a durable stop before the reply.
  const resolve = db.transaction((ref: YoursCheckReturnDate, owner: string): YoursReturnDateResolution => {
    const { operation, key, prior } = attempt(ref, owner);
    if (prior?.result) return outcome(ref, JSON.parse(prior.result));
    if (!prior) record.run(operation, key, null);
    return { state: 'stopped', request_id: ref.request_id, asset_created_at: ref.asset_created_at };
  });

  const change = db.transaction((input: YoursChangeReturnDate, now: number, owner = 'local',
    requireReview = false): YoursReturnDateResolution | undefined => {
    const { id, loan_id, expected_due_on, due_on, request_id, asset_created_at, review_revision } = input;
    for (const date of [due_on, expected_due_on]) {
      if (date !== null && !isAssetDate(date)) throw new AssetValidationError('Choose a valid return date.');
    }
    let save: ((revision: number) => YoursReturnDateResolution) | undefined;
    if (requireReview || request_id !== undefined || asset_created_at !== undefined || review_revision !== undefined) {
      if (!request_id || asset_created_at === undefined || typeof review_revision !== 'string' || !review_revision)
        throw new RpcError('resource_changed', 'Reload the webclient to review the loan before changing its return date.', 409);
      const ref = { id, asset_created_at, request_id };
      const { operation, key, prior } = attempt(ref, owner);
      const hash = digest([loan_id, expected_due_on, due_on, review_revision]);
      if (prior) {
        if (!prior.result) throw new RpcError('resource_changed', 'This return date request was stopped.', 409);
        const receipt: Receipt = JSON.parse(prior.result);
        if (receipt.hash !== hash) throw changed();
        return outcome(ref, receipt);
      }
      save = revision => {
        const receipt = { hash, loan_id, revision, requested_due_on: due_on };
        record.run(operation, key, JSON.stringify(receipt));
        return outcome(ref, receipt);
      };
    }
    const asset = readAsset(id);
    const loan = validLoanId(loan_id) ? byId(loan_id) : undefined;
    if (!loan || loan.asset_id !== id || loan.closed_at !== null || asset.status !== 'lent')
      throw new AssetValidationError('This loan is no longer open. Refresh the asset before changing its return date.');
    if (!save && loan.due_on === due_on) return;
    if (loan.due_on !== expected_due_on)
      throw new AssetValidationError('The return date changed. Refresh the asset to review the current date.');
    const plan = review(asset, loan, dayAt(now), owner);
    if (save && (asset.created_at !== asset_created_at || plan.revision !== review_revision)) throw changed();
    if (loan.due_on === due_on) return save?.(loan.due_revision);
    const { blocker, unverified } = assessReturnDate(plan, due_on);
    if (unverified) throw new AssetValidationError('One of the loaned parts is unavailable. Review the kit before extending.');
    if (blocker) {
      const part = plan.loan.included_parts?.find(item => item.id === blocker.asset_id);
      const prefix = part ? `${part.name} · ${part.serial_number || part.id} — ` : '';
      const reason = blocker.kind === 'block' ? 'Lending is blocked' : 'This asset is reserved';
      throw new AssetValidationError(`${prefix}${reason} from ${blocker.from_on} through ${blocker.through_on}.`
        + (blocker.reason ? ' ' + blocker.reason : ''));
    }
    update.run(due_on, loan.id);
    return save?.(loan.due_revision + 1);
  });
  return { change: change.immediate, resolve: resolve.immediate };
}
