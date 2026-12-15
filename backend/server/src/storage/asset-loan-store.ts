import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AssetValidationError, BODY_CLASS_ID, PURSUIT_CLASS_ID, RpcError, YOURS_LENDING_BLOCK_REASON_LIMIT, isAssetDate,
  type Asset, type AssetWriteSource, type YoursAssetLendingAvailability, type YoursAssetLoan, type YoursAssetReservation,
  type YoursAssetReservationDates, type YoursAssetReservationMove, type YoursClosedAssetLoan,
  type YoursAssetLendingBlock, type YoursAssetLendingBlockClear, type YoursAssetLendingBlockReview,
  type YoursAssetLendingBlockReviewRequest, type YoursAssetLendingBlockSave,
  type YoursAssetLendingPause, type YoursAssetLendingPauseReview, type YoursAssetLendingPauseReviewRequest,
  type YoursAssetLendingPauseSave, type YoursAssetLendingResume, type AssetContentsCheck,
  type YoursAssetLoanTransfer, type YoursAssetLoanTransferReview, type YoursAssetLoanTransferReviewRequest,
  type YoursAssetDamageReport, type YoursAssetRepairs, type YoursAssetRepairRecheck,
  type YoursCheckedKitReturn, type YoursCommand, type YoursKitReturnReview, type YoursOpenAssetLoan, type YoursSnapshot,
  type YoursKitPartHold, type YoursKitReservationPart, type YoursKitReservationReview, type YoursKitReservationReviewRequest,
} from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import { createAssetKitReservationStore, ensureAssetKitReservationSchema } from './asset-kit-reservation-store.js';
import type { createAssetContentsCheckStore } from './asset-contents-check-store.js';
import { createAssetRepairHoldStore, ensureAssetRepairHoldSchema, hasAssetRepairHold, REPAIR_HOLD_COPY } from './asset-repair-hold-store.js';
import type { WorkEntityStore } from './work-entity-store.js';

type LoanOutcome = YoursClosedAssetLoan['outcome'];
type LoanRow = {
  id: string;
  asset_id: string;
  borrower_id: string;
  requested_borrower_id: string;
  lent_at: number;
  due_on: string | null;
  requested_due_on: string | null;
} & ({ closed_at: null; outcome: null } | { closed_at: number; outcome: LoanOutcome });
type ReservationRow = Omit<YoursAssetReservation, 'borrower' | 'blocked_by' | 'included_parts' | 'part_conflict'> & {
  asset_id: string;
  borrower_id: string;
  state: 'reserved' | 'cancelled' | 'checked_out';
};
type ReservationRef = Pick<Extract<YoursCommand, { action: 'asset.reservation.edit' }>, 'id' | 'reservation_id' | 'expected_revision'>;
type ReservationDates = YoursAssetReservationDates;
type BlockRow = Omit<YoursAssetLendingBlock, 'reason'> & {
  asset_id: string;
  asset_created_at: number;
  reason: string | null;
  cleared: 0 | 1;
  last_request_id: string;
  last_request_hash: string;
};

type CheckedReturnRow = { asset_created_at: number; request_hash: string; paused: number };
type TransferReceipt = { asset_created_at: number; request_hash: string };

type PauseRow = {
  id: string; asset_id: string; asset_created_at: number; source_check_id: string;
  missing_parts_json: string; paused_at: number; request_hash: string;
  resumed_at: number | null; resume_check_id: string | null;
};

export const ensureAssetLoanSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_loan (
      id TEXT NOT NULL PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      borrower_id TEXT NOT NULL,
      requested_borrower_id TEXT NOT NULL,
      lent_at INTEGER NOT NULL,
      due_on TEXT,
      requested_due_on TEXT,
      closed_at INTEGER,
      outcome TEXT CHECK(outcome IN ('returned','sold','lost','retired')),
      CHECK((closed_at IS NULL) = (outcome IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_loan_open ON asset_loan(asset_id) WHERE closed_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_asset_loan_due ON asset_loan((due_on IS NULL), due_on, asset_id) WHERE closed_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_asset_loan_latest_close ON asset_loan(asset_id, closed_at DESC, id DESC) WHERE closed_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_asset_loan_history ON asset_loan(asset_id, closed_at DESC);
    CREATE TABLE IF NOT EXISTS asset_loan_transfer (
      to_loan_id TEXT PRIMARY KEY NOT NULL REFERENCES asset_loan(id) ON DELETE CASCADE,
      from_loan_id TEXT NOT NULL UNIQUE REFERENCES asset_loan(id) ON DELETE CASCADE,
      reservation_id TEXT NOT NULL,
      asset_created_at INTEGER NOT NULL,
      request_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_loan_return_check (
      loan_id TEXT PRIMARY KEY NOT NULL REFERENCES asset_loan(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL,
      check_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      paused INTEGER NOT NULL CHECK(paused IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS asset_loan_reservation (
      id TEXT NOT NULL PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      borrower_id TEXT NOT NULL,
      pickup_on TEXT NOT NULL,
      due_on TEXT NOT NULL CHECK(pickup_on <= due_on),
      revision INTEGER NOT NULL DEFAULT 1,
      state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','cancelled','checked_out'))
    );
    CREATE INDEX IF NOT EXISTS idx_asset_loan_reservation_days
      ON asset_loan_reservation(asset_id, pickup_on, due_on) WHERE state = 'reserved';
    CREATE TABLE IF NOT EXISTS asset_reservation_move (
      request_id TEXT PRIMARY KEY NOT NULL,
      reservation_id TEXT NOT NULL REFERENCES asset_loan_reservation(id) ON DELETE CASCADE,
      request_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_reservation_move_reservation ON asset_reservation_move(reservation_id);
    CREATE TABLE IF NOT EXISTS asset_lending_block (
      id TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL,
      from_on TEXT NOT NULL,
      through_on TEXT NOT NULL CHECK(from_on <= through_on),
      reason TEXT,
      revision INTEGER NOT NULL DEFAULT 1,
      cleared INTEGER NOT NULL DEFAULT 0 CHECK(cleared IN (0, 1)),
      last_request_id TEXT NOT NULL,
      last_request_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_lending_block_days
      ON asset_lending_block(asset_id, asset_created_at, from_on, through_on) WHERE cleared = 0;
    CREATE TABLE IF NOT EXISTS asset_lending_pause (
      id TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL,
      source_check_id TEXT NOT NULL,
      missing_parts_json TEXT NOT NULL,
      paused_at INTEGER NOT NULL,
      request_hash TEXT NOT NULL,
      resumed_at INTEGER,
      resume_check_id TEXT,
      CHECK((resumed_at IS NULL) = (resume_check_id IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_lending_pause_active
      ON asset_lending_pause(asset_id, asset_created_at) WHERE resumed_at IS NULL;
  `);
  ensureAssetKitReservationSchema(db);
  ensureAssetRepairHoldSchema(db);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('asset_loan') WHERE name='requested_due_on'").get()) {
    db.transaction(() => {
      if (db.prepare("SELECT 1 FROM pragma_table_info('asset_loan') WHERE name='requested_due_on'").get()) return;
      db.exec('ALTER TABLE asset_loan ADD COLUMN requested_due_on TEXT');
      db.exec('UPDATE asset_loan SET requested_due_on=due_on');
    }).immediate();
  }
};

export const openAssetLoan = (db: Database.Database, assetId: string): LoanRow | undefined =>
  db.prepare('SELECT * FROM asset_loan WHERE asset_id=? AND closed_at IS NULL').get(assetId) as LoanRow | undefined;

export const openAssetLendingPause = (db: Database.Database, asset: Pick<Asset, 'id' | 'created_at'>): PauseRow | undefined =>
  db.prepare('SELECT * FROM asset_lending_pause WHERE asset_id=? AND asset_created_at=? AND resumed_at IS NULL')
    .get(asset.id, asset.created_at) as PauseRow | undefined;

const closeLoan = (db: Database.Database, loanId: string, outcome: LoanOutcome, now: number): void => {
  db.prepare('UPDATE asset_loan SET closed_at=?,outcome=? WHERE id=?').run(now, outcome, loanId);
};

/** Called within the asset write transaction. Retirement and return record separate outcomes. */
export const settleAssetLoanOnStatusChange = (db: Database.Database, asset: Asset, now: number): void => {
  if (asset.status === 'lent') {
    if (hasAssetRepairHold(db, asset)) throw new AssetValidationError(REPAIR_HOLD_COPY, 'status');
    return;
  }
  const loan = openAssetLoan(db, asset.id);
  if (!loan) return;
  if (asset.status === 'active') throw new AssetValidationError('Use Record return on this asset to close its open loan.', 'status');
  closeLoan(db, loan.id, asset.status, now);
};

type Borrower = YoursAssetLoan['borrower'];
type LoanChange = { before: Asset; after: Asset } | undefined;
const validLoanId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9:_-]{16,160}$/u.test(id);
const validRevision = (revision: number): boolean => Number.isSafeInteger(revision) && revision >= 1;
const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const blockChanged = (message = 'This date block changed. Reopen it to review the current dates.') =>
  new RpcError('resource_changed', message, 409);
const pauseChanged = (message = 'The kit changed. Check its contents again before changing lending.') =>
  new RpcError('resource_changed', message, 409);
const transferChanged = () => new RpcError('resource_changed', 'The loan, reservation, or lending dates changed. Reopen the asset to review the transfer.', 409);
const reservationMoveChanged = () =>
  new RpcError('resource_changed', 'The reservation or asset changed. Reopen the reservation to move it.', 409);
const missingParts = (check: AssetContentsCheck): YoursAssetLendingPause['missing_parts'] =>
  check.parts.filter(part => part.outcome === 'missing').map(({ id, name }) => ({ id, name }));
const describeBlock = ({ id, from_on, through_on, reason, revision }: BlockRow): YoursAssetLendingBlock =>
  ({ id, from_on, through_on, revision, ...(reason ? { reason } : {}) });
const loanEnd = (today: string, due: string | null) => due !== null && due < today ? today : due;
const expectedLoanEnd = (loan: YoursAssetLoan, today: string): string | null =>
  loan.due_on && loan.due_on >= today ? loan.due_on : null;

export const listCurrentKitParts = (work: Pick<WorkEntityStore, 'listAssetChildren'>, id: string): Asset[] =>
  work.listAssetChildren(id).filter(part => part.retirement === 'part' && part.status !== 'sold' && part.status !== 'retired');

export const validateAssetReservationDates = (dates: ReservationDates, today: string, previousPickup?: string): void => {
  if (!isAssetDate(dates?.pickup_on) || !isAssetDate(dates.due_on) || dates.due_on < dates.pickup_on)
    throw new AssetValidationError('Choose a pickup date and a return date on or after it.');
  if (dates.due_on < today || dates.pickup_on < today && dates.pickup_on !== previousPickup)
    throw new AssetValidationError('Choose today or a later day for pickup.');
};

export const createAssetLoanStore = (
  db: Database.Database, work: WorkEntityStore, findBorrower: (id: string) => Borrower | null,
  dayAt: (time: number) => string,
  contents?: Pick<ReturnType<typeof createAssetContentsCheckStore>, 'review' | 'get' | 'save' | 'latestCurrent'>,
  evidence?: Parameters<typeof createAssetRepairHoldStore>[1],
) => {
  const kits = createAssetKitReservationStore(db);
  const repairs = createAssetRepairHoldStore(db, evidence);
  const kitName = (id: string) => work.readAsset(id)?.name ?? 'a kit';
  const writable = (asset: Asset): boolean => {
    const source = work.getSource(asset.source_id);
    return asset.deleted_at == null && asset.sync_state === 'live' && source?.source_kind === 'builtin' && source.write_capable;
  };
  const lendingCandidate = (asset: Asset): boolean => asset.class_id !== BODY_CLASS_ID && asset.class_id !== PURSUIT_CLASS_ID
    && (asset.status === 'active' || asset.status === 'lent');
  const lendable = (asset: Asset): boolean => writable(asset) && lendingCandidate(asset);
  const transferable = (asset: Asset): boolean => lendable(asset) && asset.status === 'lent' && !asset.pending_write
    && listCurrentKitParts(work, asset.id).length === 0;
  const readAsset = (id: string): Asset => {
    const asset = typeof id === 'string' ? work.readAsset(id) : null;
    if (!asset || !writable(asset)) throw new AssetValidationError('Choose a local asset to record its loan or return.');
    return asset;
  };
  const byId = (id: string): LoanRow | undefined =>
    db.prepare('SELECT * FROM asset_loan WHERE id=?').get(id) as LoanRow | undefined;
  const describeBorrower = (id: string, borrowers: Map<string, Borrower>): Borrower => {
    const saved = borrowers.get(id);
    if (saved) return saved;
    const borrower = findBorrower(id) ?? { contact_id: id, name: null };
    borrowers.set(id, borrower);
    return borrower;
  };
  const describe = (row: LoanRow, borrowers: Map<string, Borrower>): YoursAssetLoan => {
    const included_parts = kits.loanParts(row.id);
    return { id: row.id, borrower: describeBorrower(row.borrower_id, borrowers), lent_at: row.lent_at, due_on: row.due_on,
      ...(included_parts ? { included_parts } : {}) };
  };
  const requireBorrower = (id: string): Borrower => {
    if (typeof id !== 'string' || !id.trim()) throw new AssetValidationError('Choose a saved contact.');
    const borrower = findBorrower(id);
    if (!borrower) throw new AssetValidationError('Choose a contact that is still saved.');
    return borrower;
  };
  const describeReservation = (row: ReservationRow, borrowers: Map<string, Borrower>): YoursAssetReservation => {
    const included_parts = kits.reservationParts(row.id);
    return { id: row.id, borrower: describeBorrower(row.borrower_id, borrowers), pickup_on: row.pickup_on, due_on: row.due_on, revision: row.revision,
      ...(included_parts ? { included_parts } : {}) };
  };
  const pauseById = db.prepare('SELECT * FROM asset_lending_pause WHERE id=?');
  const checkedReturnByLoan = db.prepare('SELECT asset_created_at,request_hash,paused FROM asset_loan_return_check WHERE loan_id=?');
  const checkedReturnInsert = db.prepare(`INSERT INTO asset_loan_return_check
    (loan_id, asset_created_at, check_id, request_hash, paused) VALUES(?,?,?,?,?)`);
  const transferByRequest = db.prepare<[string], TransferReceipt>('SELECT asset_created_at,request_hash FROM asset_loan_transfer WHERE to_loan_id=?');
  const recordTransfer = db.prepare(`INSERT INTO asset_loan_transfer
    (to_loan_id,from_loan_id,reservation_id,asset_created_at,request_hash) VALUES(?,?,?,?,?)`);
  const pauseIssue = (asset: Asset): string | undefined => {
    if (repairs.held(asset)) return REPAIR_HOLD_COPY;
    if (openAssetLendingPause(db, asset)) return 'Lending is paused. Check the kit and resume lending first.';
  };
  const requireUnpaused = (asset: Asset): void => {
    const issue = pauseIssue(asset);
    if (issue) throw new AssetValidationError(issue);
  };
  const blockById = db.prepare('SELECT * FROM asset_lending_block WHERE id=?');
  const activeBlocks = db.prepare(`SELECT * FROM asset_lending_block
    WHERE asset_id=? AND asset_created_at=? AND cleared=0 AND through_on>=? ORDER BY from_on, id`);
  const conflictingBlock = db.prepare(`SELECT * FROM asset_lending_block
    WHERE asset_id=@asset_id AND asset_created_at=@asset_created_at AND cleared=0
      AND through_on>=@start AND (@end IS NULL OR from_on<=@end)
    ORDER BY from_on, id LIMIT 1`);
  const lendingBlockIssue = (asset: Asset, start: string, end: string | null): string | undefined => {
    const block = conflictingBlock.get({ asset_id: asset.id, asset_created_at: asset.created_at, start, end }) as BlockRow | undefined;
    return block && `Lending is blocked from ${block.from_on} through ${block.through_on}.${block.reason ? ' ' + block.reason : ''}`;
  };
  const requireFreeBlockDates = (asset: Asset, start: string, end: string | null): void => {
    const issue = lendingBlockIssue(asset, start, end);
    if (issue) throw new AssetValidationError(issue);
  };
  const reservationById = db.prepare('SELECT * FROM asset_loan_reservation WHERE id=?');
  const reservationMoveByRequest = db.prepare<[string], { request_hash: string }>(
    'SELECT request_hash FROM asset_reservation_move WHERE request_id=?',
  );
  const recordReservationMove = db.prepare('INSERT INTO asset_reservation_move(request_id,reservation_id,request_hash) VALUES (?,?,?)');
  const updateReservationAsset = db.prepare(`UPDATE asset_loan_reservation SET asset_id=?, revision=revision+1
    WHERE id=? AND asset_id=? AND revision=? AND state='reserved'`);
  const reservationsForAsset = db.prepare(`SELECT * FROM asset_loan_reservation
    WHERE asset_id=? AND state='reserved' ORDER BY due_on < ?, pickup_on, due_on, id`);
  const readyForPickup = (row: ReservationRow, today: string): boolean => row.pickup_on <= today && row.due_on >= today;
  // Both dates are held. An undated loan has no upper bound.
  const conflictingReservation = db.prepare(`SELECT pickup_on, due_on FROM asset_loan_reservation
    WHERE asset_id=@asset_id AND state='reserved' AND id IS NOT @except
      AND due_on >= @start AND (@end IS NULL OR pickup_on <= @end)
    ORDER BY pickup_on, id LIMIT 1`);
  const conflict = (asset_id: string, start: string, end: string | null, except: string | null = null) =>
    conflictingReservation.get({ asset_id, start, end, except }) as ReservationDates | undefined;
  const reservationIssue = (asset: Asset, start: string, end: string | null, except?: string): string | undefined => {
    const reserved = conflict(asset.id, start, end, except);
    if (reserved) return `This asset is reserved from ${reserved.pickup_on} through ${reserved.due_on}.`;
    const kit = kits.partReservations(asset, start, end, except)[0];
    if (kit) return `This part is reserved with ${kitName(kit.asset_id)} from ${kit.pickup_on} through ${kit.due_on}.`;
  };
  const requireFreeReservationDates = (asset: Asset, start: string, end: string | null, except?: string): void => {
    const issue = reservationIssue(asset, start, end, except);
    if (issue) throw new AssetValidationError(issue);
  };
  const requireFreeDates = (asset: Asset, start: string, end: string | null, except?: string): void => {
    requireFreeBlockDates(asset, start, end);
    requireFreeReservationDates(asset, start, end, except);
    const kit = kits.openPartLoan(asset);
    if (kit) throw new AssetValidationError(`This part is out on loan with ${kitName(kit.asset_id)}.`);
  };
  const assessReservation = (asset: Asset, dates: ReservationDates, today: string, previous?: ReservationRow): YoursAssetLendingAvailability => {
    const asset_id = asset.id;
    const blocked = (reason: string): YoursAssetLendingAvailability => ({ asset_id, status: 'blocked', reason });
    const paused = !previous ? pauseIssue(asset) : undefined;
    if (paused) return blocked(paused);
    if (!lendable(asset)) return blocked('Choose a local asset that can be lent.');
    validateAssetReservationDates(dates, today, previous?.pickup_on);
    const kitLoan = kits.openPartLoan(asset);
    if (kitLoan && (!kitLoan.due_on || kitLoan.due_on < today || kitLoan.due_on >= dates.pickup_on)) {
      return blocked(`This part is out on loan with ${kitName(kitLoan.asset_id)}`
        + (kitLoan.due_on && kitLoan.due_on >= today ? ` through ${kitLoan.due_on}.` : '. Record its return first.'));
    }
    const loan = openAssetLoan(db, asset_id);
    if (loan || asset.status === 'lent') {
      if (!loan?.due_on || loan.due_on < today)
        return blocked('Record the return or set a current return date on the open loan first.');
      if (loan.due_on >= dates.pickup_on)
        return blocked(`The current loan is due back ${loan.due_on}. Choose a later pickup.`);
    }
    const start = dates.pickup_on < today ? today : dates.pickup_on;
    const issue = lendingBlockIssue(asset, start, dates.due_on) ?? reservationIssue(asset, start, dates.due_on, previous?.id);
    if (issue) return blocked(issue);
    const due = loan?.due_on ?? kitLoan?.due_on;
    return due ? { asset_id, status: 'due_back', due_on: due } : { asset_id, status: 'available' };
  };
  const requireReservationDates = (asset: Asset, dates: ReservationDates, today: string, previous?: ReservationRow): void => {
    const review = assessReservation(asset, dates, today, previous);
    if (review.status === 'blocked') throw new AssetValidationError(review.reason);
  };
  const readPart = (part: YoursKitReservationPart): Asset | undefined => {
    const current = work.readAsset(part.id);
    return current && current.created_at === part.created_at && writable(current) ? current : undefined;
  };
  const reservationPartsIssue = (reservation: ReservationRow, dates: ReservationDates, today: string,
    action: 'edit' | 'move' | 'checkout' = 'edit'): string | undefined => {
    for (const part of kits.reservationParts(reservation.id) ?? []) {
      const current = readPart(part);
      if (!current) return `${part.name} is no longer available. Review the booked parts.`;
      const paused = action === 'checkout' ? pauseIssue(current)
        : action === 'move' && repairs.held(current) ? REPAIR_HOLD_COPY : undefined;
      if (paused) return `${part.name} — ${paused}`;
      const availability = assessReservation(current, dates, today, reservation);
      if (availability.status === 'blocked') return `${part.name} — ${availability.reason}`;
    }
  };
  const kitReservationPlan = (asset: Asset, dates: ReservationDates, today: string): YoursKitReservationReview | undefined => {
    validateAssetReservationDates(dates, today);
    const kit = assessReservation(asset, dates, today);
    const parts = listCurrentKitParts(work, asset.id).map(part => ({
      id: part.id, name: part.name, created_at: part.created_at, availability: assessReservation(part, dates, today),
    }));
    if (!parts.length) return;
    return { kit, parts, revision: digest([asset.id, asset.created_at, dates.pickup_on, dates.due_on, kit, parts]) };
  };
  const reviewKitReservation = db.transaction((input: YoursKitReservationReviewRequest, now: number) => {
    const asset = readAsset(input?.asset_id);
    if (asset.created_at !== input.asset_created_at)
      throw new RpcError('resource_changed', 'The kit changed. Reopen it before reviewing the parts.', 409);
    const review = kitReservationPlan(asset, input, dayAt(now));
    if (!review) throw new AssetValidationError('This kit has no current parts to include.');
    return review;
  });
  const readReservation = (ref: ReservationRef): ReservationRow => {
    const row = validLoanId(ref.reservation_id) ? reservationById.get(ref.reservation_id) as ReservationRow | undefined : undefined;
    if (!row || row.asset_id !== ref.id) throw new AssetValidationError('This reservation is no longer on this asset.');
    if (!Number.isSafeInteger(ref.expected_revision) || ref.expected_revision < 1)
      throw new AssetValidationError('Refresh the asset before changing this reservation.');
    return row;
  };
  const requireUnchangedReservation = (row: ReservationRow, revision: number): void => {
    if (row.state !== 'reserved' || row.revision !== revision)
      throw new AssetValidationError('This reservation changed. Refresh the asset and review it again.');
  };
  const transferPlan = (asset: Asset, input: YoursAssetLoanTransferReviewRequest, today: string) => {
    if (asset.created_at !== input.asset_created_at || !transferable(asset)) throw transferChanged();
    const loan = openAssetLoan(db, asset.id);
    const next = reservationsForAsset.get(asset.id, today) as ReservationRow | undefined;
    if (!loan || kits.loanParts(loan.id) || loan.id !== input.loan_id || !next || next.id !== input.reservation_id
      || next.revision !== input.expected_revision || !readyForPickup(next, today)) throw transferChanged();
    const blocks = (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[])
      .filter(block => block.from_on <= next.due_on).map(describeBlock);
    const borrowers = new Map<string, Borrower>();
    const outgoing = describe(loan, borrowers);
    const incoming = findBorrower(next.borrower_id);
    if (incoming) borrowers.set(next.borrower_id, incoming);
    const reservation = describeReservation(next, borrowers);
    const unavailable = pauseIssue(asset)
      ?? (!incoming ? 'The reservation’s borrower is no longer on file.' : undefined)
      ?? (incoming?.contact_id === outgoing.borrower.contact_id ? 'The reservation is for the current borrower.' : undefined)
      ?? (blocks.length ? 'Blocked lending dates overlap this reservation.' : undefined)
      ?? reservationIssue(asset, today, next.due_on, next.id)
      ?? reservationPartsIssue(next, { pickup_on: today, due_on: next.due_on }, today, 'checkout');
    const review = { asset_name: asset.name, today, outgoing, reservation, blocks, ...(unavailable ? { unavailable } : {}) };
    const revision = digest([asset.id, asset.created_at, loan, next, review]);
    return { loan, next, review: { ...review, revision } satisfies YoursAssetLoanTransferReview };
  };
  const reviewTransfer = db.transaction((input: YoursAssetLoanTransferReviewRequest, now: number) =>
    transferPlan(readAsset(input?.id), input, dayAt(now)).review);
  const reservationMatches = (row: ReservationRow, dates: ReservationDates, borrower: Borrower): boolean =>
    row.borrower_id === borrower.contact_id && row.pickup_on === dates.pickup_on && row.due_on === dates.due_on;
  const reviewReservations = db.prepare(`SELECT * FROM asset_loan_reservation
    WHERE asset_id=@asset_id AND state='reserved' AND due_on>=@start AND (@end IS NULL OR pickup_on<=@end)
    ORDER BY pickup_on, due_on, id`);
  const reservationsInRange = (asset: Asset, start: string, end: string | null): ReservationRow[] => [
    ...reviewReservations.all({ asset_id: asset.id, start, end }) as ReservationRow[],
    ...kits.partReservations(asset, start, end),
  ].sort((a, b) => a.pickup_on.localeCompare(b.pickup_on) || a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id));
  const currentLoanOf = (asset: Asset): LoanRow | undefined => {
    const kit = kits.openPartLoan(asset);
    return openAssetLoan(db, asset.id) ?? (kit && byId(kit.id));
  };
  const latestClosedLoan = db.prepare<[string], { id: string; closed_at: number }>(`
    SELECT id,closed_at FROM asset_loan WHERE asset_id=? AND closed_at IS NOT NULL ORDER BY closed_at DESC,id DESC LIMIT 1`);
  const inventoryCustody = (asset: Asset) => {
    const loan = currentLoanOf(asset);
    const { hold, lastRecheck } = repairs.inventoryState(asset);
    return {
      custody: {
        ...(loan ? { loan: { id: loan.id, due_on: loan.due_on, borrower: findBorrower(loan.borrower_id)?.name ?? null,
          ...(loan.asset_id !== asset.id ? { kit: kitName(loan.asset_id) } : {}) } } : {}),
        ...(hold ? { repair: hold } : {}),
      },
      movement: [latestClosedLoan.get(asset.id), kits.latestClosedPartLoan(asset), lastRecheck],
    };
  };
  const blockAsset = (input: Pick<YoursAssetLendingBlockReviewRequest, 'asset_id' | 'asset_created_at'>): Asset => {
    const asset = readAsset(input?.asset_id);
    if (asset.created_at !== input.asset_created_at) throw blockChanged('This asset changed. Reopen it to manage lending dates.');
    return asset;
  };
  const readBlock = (asset: Asset, id: string): BlockRow => {
    const row = validLoanId(id) ? blockById.get(id) as BlockRow | undefined : undefined;
    if (!row || row.asset_id !== asset.id || row.asset_created_at !== asset.created_at) throw blockChanged();
    return row;
  };
  const reviewPlan = (asset: Asset, input: YoursAssetLendingBlockReviewRequest, today: string) => {
    if (!lendable(asset)) throw new AssetValidationError('Choose a local asset that can be lent.');
    if (input.block !== undefined && (!input.block || !validRevision(input.block.revision))) throw blockChanged();
    const current = input.block && readBlock(asset, input.block.id);
    if (current && (current.cleared || current.revision !== input.block!.revision)) throw blockChanged();
    const { from_on, through_on } = input;
    if (!isAssetDate(from_on) || !isAssetDate(through_on) || through_on < from_on
      || through_on < today || (from_on < today && from_on !== current?.from_on)) {
      throw new AssetValidationError('Choose a start day and a last blocked day on or after it.');
    }
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > YOURS_LENDING_BLOCK_REASON_LIMIT)) {
      throw new AssetValidationError(`Enter a reason up to ${YOURS_LENDING_BLOCK_REASON_LIMIT} characters.`);
    }
    const reason = input.reason?.trim() || null;
    const start = from_on < today ? today : from_on;
    const borrowers = new Map<string, Borrower>();
    const openRow = currentLoanOf(asset);
    const open = openRow && describe(openRow, borrowers);
    const due = open ? expectedLoanEnd(open, today) : null;
    const loan = open && (due === null || due >= start) ? open : undefined;
    const reservations = reservationsInRange(asset, start, through_on).map(row => describeReservation(row, borrowers));
    const revision = digest([asset.id, asset.created_at, current?.id, current?.revision, from_on, through_on, reason, loan, reservations]);
    const review: YoursAssetLendingBlockReview = { revision, ...(loan ? { loan } : {}), reservations };
    return { review, current, reason };
  };
  const reviewBlock = db.transaction((input: YoursAssetLendingBlockReviewRequest, now: number) =>
    reviewPlan(blockAsset(input), input, dayAt(now)).review);
  const saveBlock = db.transaction((input: YoursAssetLendingBlockSave, now: number): void => {
    const asset = blockAsset(input);
    if (!validLoanId(input.request_id) || typeof input.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.review_revision)) {
      throw new AssetValidationError('Review the blocked dates before saving.');
    }
    const id = input.block?.id ?? input.request_id;
    // A retry of the confirmed write uses the same request and reviewed input.
    const requestHash = digest([input.from_on, input.through_on, input.reason, input.block?.revision, input.review_revision]);
    const prior = blockById.get(id) as BlockRow | undefined;
    if (prior && prior.last_request_id === input.request_id) {
      if (prior.asset_id === asset.id && prior.asset_created_at === asset.created_at && prior.last_request_hash === requestHash) return;
      throw blockChanged('This save request has already been used. Review the dates again.');
    }
    const { review, current, reason } = reviewPlan(asset, input, dayAt(now));
    if (review.revision !== input.review_revision) throw blockChanged('Bookings changed while you were reviewing. Review the blocked dates again.');
    if (current) {
      db.prepare(`UPDATE asset_lending_block SET from_on=?, through_on=?, reason=?, revision=revision+1, last_request_id=?, last_request_hash=? WHERE id=?`)
        .run(input.from_on, input.through_on, reason, input.request_id, requestHash, current.id);
      return;
    }
    if (prior) throw blockChanged('This save request has already been used. Review the dates again.');
    db.prepare(`INSERT INTO asset_lending_block
      (id, asset_id, asset_created_at, from_on, through_on, reason, last_request_id, last_request_hash) VALUES(?,?,?,?,?,?,?,?)`)
      .run(id, asset.id, asset.created_at, input.from_on, input.through_on, reason, input.request_id, requestHash);
  });
  const clearBlock = db.transaction((input: YoursAssetLendingBlockClear): void => {
    const row = readBlock(blockAsset(input), input.block_id);
    if (!validRevision(input.expected_revision)) throw blockChanged();
    if (row.cleared && row.revision === input.expected_revision + 1) return;
    if (row.cleared || row.revision !== input.expected_revision) throw blockChanged();
    db.prepare('UPDATE asset_lending_block SET cleared=1, revision=revision+1 WHERE id=?').run(row.id);
  });
  const affectedReservations = (asset: Asset, today: string, borrowers: Map<string, Borrower>): YoursAssetReservation[] =>
    reservationsInRange(asset, today, null).map(row => describeReservation(row, borrowers));

  const repairTarget = ({ id, created_at, name }: Asset): YoursKitReservationPart => ({ id, created_at, name });
  const repairable = (asset: Asset) => lendable(asset) && !asset.pending_write;
  const repairAsset = (input: Pick<YoursAssetDamageReport, 'asset_id' | 'asset_created_at'>): Asset => {
    const asset = readAsset(input?.asset_id);
    if (!repairable(asset) || input.asset_created_at !== asset.created_at) {
      throw new RpcError('resource_changed', 'Choose the current local asset to manage its repair hold.', 409);
    }
    return asset;
  };
  const repairSnapshot = (asset: Asset, today: string, offset: number): YoursAssetRepairs | undefined => {
    if (!writable(asset)) return;
    const page = repairs.page(asset, offset);
    const canRepair = repairable(asset);
    if (!canRepair && !page.active && !page.history.length) return;
    const borrowers = new Map<string, Borrower>();
    const affected_reservations = page.active ? reservationsInRange(asset, today, null).flatMap(row => {
      const booked = work.readAsset(row.asset_id);
      return booked && writable(booked)
        ? [{ asset: repairTarget(booked), reservation: describeReservation(row, borrowers) }] : [];
    }) : [];
    return { asset_id: asset.id, today, can_report: canRepair, can_attach_photo: repairs.canAttachPhoto(),
      affected_reservations, ...page };
  };
  const reportRepair = (input: YoursAssetDamageReport, now: number): void => commitLocalTransaction(db, () => {
    repairs.report(repairAsset(input), input, null, now);
  });
  const recheckRepair = db.transaction((input: YoursAssetRepairRecheck, now: number): void => {
    repairs.recheck(repairAsset(input), input, now);
  });

  const returnChanged = () => new RpcError('resource_changed', 'The loan, kit contents, or reservations changed. Review the return again.', 409);
  const reviewReturn = (asset: Asset, loan: LoanRow, today: string): YoursKitReturnReview | undefined => {
    if (loan.closed_at !== null || loan.asset_id !== asset.id || !lendable(asset)) return;
    const booked = kits.loanParts(loan.id);
    const review = contents?.review(asset, booked);
    if (!review?.parts.length) return;
    const reservations = affectedReservations(asset, today, new Map());
    const paused = openAssetLendingPause(db, asset);
    const available = new Set(review.parts.filter(part => !part.loan).map(part => part.id));
    const repair_targets = [asset, ...(booked ?? listCurrentKitParts(work, asset.id)).flatMap(part => {
      const current = available.has(part.id) ? readPart(part) : undefined;
      return current ? [current] : [];
    })].filter(target => repairable(target) && !repairs.held(target)).map(repairTarget);
    return {
      revision: digest([asset.id, asset.created_at, asset.status, loan.id, loan.borrower_id, loan.lent_at, loan.due_on,
        review.revision, today, reservations, paused?.id ?? null, paused?.missing_parts_json ?? null]),
      loan_id: loan.id, contents: review, reservations, repair_targets, ...(paused ? { lending_paused: true as const } : {}),
    };
  };

  const pauseAsset = (input: YoursAssetLendingPauseReviewRequest): Asset => {
    const asset = readAsset(input?.asset_id);
    if (!lendable(asset) || input.asset_created_at !== asset.created_at) throw pauseChanged();
    return asset;
  };
  const pausePlan = (asset: Asset, checkId: string, today: string): YoursAssetLendingPauseReview => {
    if (openAssetLendingPause(db, asset)) throw pauseChanged('Lending is already paused for this kit.');
    const check = contents?.latestCurrent(asset);
    if (!check || check.id !== checkId) throw pauseChanged();
    const missing_parts = missingParts(check);
    if (!missing_parts.length) throw pauseChanged('The current contents check has no missing parts.');
    const borrowers = new Map<string, Borrower>();
    const row = currentLoanOf(asset);
    const loan = row && describe(row, borrowers);
    const reservations = affectedReservations(asset, today, borrowers);
    const revision = digest([asset.id, asset.created_at, check.id, missing_parts, loan, reservations]);
    return { revision, missing_parts, ...(loan ? { loan } : {}), reservations };
  };
  const reviewPause = db.transaction((input: YoursAssetLendingPauseReviewRequest, now: number) =>
    pausePlan(pauseAsset(input), input.check_id, dayAt(now)));
  const insertPause = (id: string, asset: Asset, checkId: string, parts: YoursAssetLendingPause['missing_parts'], now: number, requestHash: string) => {
    db.prepare(`INSERT INTO asset_lending_pause (id, asset_id, asset_created_at, source_check_id, missing_parts_json, paused_at, request_hash)
      VALUES (?,?,?,?,?,?,?)`).run(id, asset.id, asset.created_at, checkId, JSON.stringify(parts), now, requestHash);
  };
  const savePause = db.transaction((input: YoursAssetLendingPauseSave, now: number): void => {
    const asset = pauseAsset(input);
    if (!validLoanId(input.request_id) || typeof input.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.review_revision)) {
      throw new AssetValidationError('Review affected bookings before pausing lending.');
    }
    const requestHash = digest([asset.id, asset.created_at, input.check_id, input.review_revision]);
    const prior = pauseById.get(input.request_id) as PauseRow | undefined;
    if (prior) {
      if (prior.request_hash === requestHash) return;
      throw pauseChanged('This pause request was already used. Review the kit again.');
    }
    const plan = pausePlan(asset, input.check_id, dayAt(now));
    if (plan.revision !== input.review_revision) throw pauseChanged('Bookings changed. Review them again before pausing lending.');
    insertPause(input.request_id, asset, input.check_id, plan.missing_parts, now, requestHash);
  });
  const pauseMissingParts = (paused: PauseRow): YoursAssetLendingPause['missing_parts'] => JSON.parse(paused.missing_parts_json);
  const resumeCheck = (paused: PauseRow, missing: YoursAssetLendingPause['missing_parts'], check: AssetContentsCheck | undefined): check is AssetContentsCheck => {
    if (!check || check.id === paused.source_check_id) return false;
    const missingIds = new Set(missing.map(part => part.id));
    // A later check covers the current list, including any replacement parts.
    return check.parts.every(part => part.outcome === 'found' || (part.outcome === 'on_loan' && !missingIds.has(part.id)));
  };
  const resume = db.transaction((input: YoursAssetLendingResume, now: number): void => {
    const asset = pauseAsset(input);
    const paused = validLoanId(input.pause_id) ? pauseById.get(input.pause_id) as PauseRow | undefined : undefined;
    if (!paused || paused.asset_id !== asset.id || paused.asset_created_at !== asset.created_at) throw pauseChanged();
    if (paused.resumed_at !== null) {
      if (paused.resume_check_id === input.check_id) return;
      throw pauseChanged();
    }
    const check = contents?.latestCurrent(asset);
    if (!resumeCheck(paused, pauseMissingParts(paused), check) || check.id !== input.check_id) {
      throw pauseChanged('Verify the kit with a new contents check before resuming lending.');
    }
    db.prepare('UPDATE asset_lending_pause SET resumed_at=?, resume_check_id=? WHERE id=?')
      .run(now, check.id, paused.id);
  });

  const overlappingBlock = (blocks: readonly YoursAssetLendingBlock[], start: string, end: string | null) =>
    blocks.find(block => block.through_on >= start && (end === null || block.from_on <= end));

  const openForAssets = (ids: readonly string[], today: string): YoursOpenAssetLoan[] => {
    if (!ids.length) return [];
    const rows = db.prepare(`SELECT * FROM asset_loan WHERE closed_at IS NULL
      AND asset_id IN (SELECT value FROM json_each(?))
      ORDER BY due_on IS NULL, due_on, asset_id`).all(JSON.stringify(ids)) as LoanRow[];
    const borrowers = new Map<string, Borrower>();
    return rows.map(row => ({ ...describe(row, borrowers), asset_id: row.asset_id,
      due_state: row.due_on === null ? 'undated' : row.due_on < today ? 'overdue' : row.due_on === today ? 'today' : 'upcoming' }));
  };
  const snapshot = (asset: Asset, today: string): YoursSnapshot['asset_loans'] => {
    const rows = db.prepare(`SELECT loan.*, checked.check_id AS return_check_id,
        successor.id AS transferred_loan_id, successor.borrower_id AS transferred_borrower_id
      FROM asset_loan loan LEFT JOIN asset_loan_return_check checked
        ON checked.loan_id=loan.id AND checked.asset_created_at=?
      LEFT JOIN asset_loan_transfer transfer ON transfer.from_loan_id=loan.id AND transfer.asset_created_at=?
      LEFT JOIN asset_loan successor ON successor.id=transfer.to_loan_id AND successor.asset_id=loan.asset_id
      WHERE loan.asset_id=? ORDER BY loan.closed_at DESC, loan.lent_at DESC, loan.id DESC`)
      .all(asset.created_at, asset.created_at, asset.id) as Array<LoanRow & {
        return_check_id: string | null; transferred_loan_id: string | null; transferred_borrower_id: string | null;
      }>;
    const canLend = lendable(asset);
    const paused = writable(asset) ? openAssetLendingPause(db, asset) : undefined;
    const underRepair = canLend && repairs.held(asset);
    const check = canLend ? contents?.latestCurrent(asset) : undefined;
    let lending_pause: YoursAssetLendingPause | undefined;
    if (paused) {
      const missing_parts = pauseMissingParts(paused);
      lending_pause = { id: paused.id, paused_at: paused.paused_at, missing_parts,
        ...(resumeCheck(paused, missing_parts, check) ? { resume_check_id: check.id } : {}) };
    }
    const reservations = writable(asset) ? reservationsForAsset.all(asset.id, today) as ReservationRow[] : [];
    const blocks = writable(asset) ? (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[]).map(describeBlock) : [];
    const kitLoan = kits.openPartLoan(asset);
    const kitHolds: YoursKitPartHold[] = kits.partReservations(asset, today, null).map(row => ({
      kind: 'reservation', kit_id: row.asset_id, kit_name: kitName(row.asset_id), pickup_on: row.pickup_on, due_on: row.due_on,
    }));
    if (kitLoan) kitHolds.unshift({ kind: 'loan', kit_id: kitLoan.asset_id, kit_name: kitName(kitLoan.asset_id), due_on: kitLoan.due_on });
    if (!rows.length && !canLend && !reservations.length && !blocks.length && !lending_pause && !kitHolds.length) return undefined;
    const borrowers = new Map<string, Borrower>();
    const history: YoursClosedAssetLoan[] = [];
    let current: YoursAssetLoan | null = null;
    let return_review: YoursKitReturnReview | undefined;
    for (const row of rows) {
      const loan = describe(row, borrowers);
      if (row.closed_at === null) {
        current = loan;
        return_review = reviewReturn(asset, row, today);
      } else {
        history.push({ ...loan, closed_at: row.closed_at, outcome: row.outcome,
          ...(row.return_check_id ? { return_check_id: row.return_check_id } : {}),
          ...(row.transferred_loan_id && row.transferred_borrower_id ? { transfer_to: {
            id: row.transferred_loan_id, borrower: describeBorrower(row.transferred_borrower_id, borrowers),
          } } : {}) });
      }
    }
    const currentBlock = current ? overlappingBlock(blocks, today, expectedLoanEnd(current, today)) : undefined;
    const next = reservations.find(row => row.due_on >= today);
    const transfer_reservation_id = current && next && readyForPickup(next, today) && !underRepair && !return_review && transferable(asset)
      ? next.id : undefined;
    return { asset_id: asset.id, can_lend: canLend && !paused && !underRepair && !kitLoan && current === null, current, history,
      ...(kitHolds.length ? { kit_holds: kitHolds } : {}),
      ...(return_review ? { return_review } : {}),
      ...(transfer_reservation_id ? { transfer_reservation_id } : {}),
      ...(lending_pause ? { lending_pause } : {}),
      ...(!paused && check?.parts.some(part => part.outcome === 'missing') ? { pause_from_check_id: check.id } : {}),
      ...(canLend || reservations.length ? { reservations: { today, can_reserve: canLend && !paused && !underRepair,
        ...(canLend && listCurrentKitParts(work, asset.id).length ? { can_include_parts: true as const } : {}),
        ...(canLend && (paused || underRepair) ? { can_edit: true as const } : {}),
        ...(next ? { can_move: true as const } : {}),
        entries: reservations.map(row => {
          const block = row.due_on >= today ? overlappingBlock(blocks, row.pickup_on < today ? today : row.pickup_on, row.due_on) : undefined;
          const part_conflict = row.due_on >= today
            ? reservationPartsIssue(row, { pickup_on: row.pickup_on < today ? today : row.pickup_on, due_on: row.due_on }, today, 'checkout')
            : undefined;
          return { ...describeReservation(row, borrowers), ...(block ? { blocked_by: block.id } : {}), ...(part_conflict ? { part_conflict } : {}) };
        }),
      } } : {}),
      ...(canLend || blocks.length ? { lending_blocks: { today, can_block: canLend, entries: blocks,
        ...(currentBlock ? { current_loan_block_id: currentBlock.id } : {}) } } : {}),
      ...(current && asset.status === 'lent' && writable(asset) ? { can_change_return_date: true as const } : {}) };
  };
  const recordLoan = (before: Asset, input: { request_id: string; borrower_id: string; due_on: string | null },
    source: AssetWriteSource, now: number): NonNullable<LoanChange> => {
    const borrower = requireBorrower(input.borrower_id);
    db.prepare('INSERT INTO asset_loan(id,asset_id,borrower_id,requested_borrower_id,lent_at,due_on,requested_due_on) VALUES(?,?,?,?,?,?,?)')
      .run(input.request_id, before.id, borrower.contact_id, input.borrower_id, now, input.due_on, input.due_on);
    const after = work.writeAsset({ id: before.id, source_id: before.source_id, source, status: 'lent' }, now);
    return { before, after };
  };
  const lend = db.transaction((
    command: Extract<YoursCommand, { action: 'asset.lend' }>, source: AssetWriteSource, now: number,
  ): LoanChange => {
    if (!validLoanId(command.request_id)) throw new AssetValidationError('A stable loan request is required.');
    if (typeof command.borrower_id !== 'string' || !command.borrower_id.trim()) throw new AssetValidationError('Choose a saved contact.');
    if (command.due_on !== undefined && !isAssetDate(command.due_on)) throw new AssetValidationError('Choose a valid return date.');
    const before = readAsset(command.id);
    const dueOn = command.due_on ?? null;
    const existing = byId(command.request_id);
    if (existing) {
      if (existing.asset_id !== before.id || existing.requested_borrower_id !== command.borrower_id || existing.requested_due_on !== dueOn)
        throw new AssetValidationError('This loan request has already been used. Open the asset to start another loan.');
      return;
    }
    if (!lendable(before)) throw new AssetValidationError('Choose an available asset to lend.');
    requireUnpaused(before);
    if (openAssetLoan(db, before.id)) throw new AssetValidationError('This asset is already lent. Record its return before lending it again.');
    const today = dayAt(now);
    requireFreeDates(before, today, loanEnd(today, dueOn));
    return recordLoan(before, { ...command, due_on: dueOn }, source, now);
  });
  const changeReturnDate = db.transaction((command: Extract<YoursCommand, { action: 'asset.change_return_date' }>, now: number): void => {
    const asset = readAsset(command.id);
    const loan = validLoanId(command.loan_id) ? byId(command.loan_id) : undefined;
    if (!loan || loan.asset_id !== asset.id || loan.closed_at !== null || asset.status !== 'lent')
      throw new AssetValidationError('This loan is no longer open. Refresh the asset before changing its return date.');
    for (const value of [command.due_on, command.expected_due_on]) {
      if (value !== null && !isAssetDate(value)) throw new AssetValidationError('Choose a valid return date.');
    }
    if (loan.due_on === command.due_on) return;
    if (loan.due_on !== command.expected_due_on)
      throw new AssetValidationError('The return date changed. Refresh the asset to review the current date.');
    const today = dayAt(now), end = loanEnd(today, command.due_on);
    // The owner can shorten a conflicting loan toward the blocked dates.
    const extending = loan.due_on !== null && (command.due_on === null || command.due_on > loan.due_on);
    if (extending) requireFreeBlockDates(asset, today, end);
    requireFreeReservationDates(asset, today, end);
    for (const part of kits.loanParts(loan.id) ?? []) {
      const current = readPart(part);
      if (!current) continue;
      const issue = (extending ? lendingBlockIssue(current, today, end) : undefined) ?? reservationIssue(current, today, end);
      if (issue) throw new AssetValidationError(`${part.name} — ${issue}`);
    }
    db.prepare('UPDATE asset_loan SET due_on=? WHERE id=?').run(command.due_on, loan.id);
  });
  const completeReturn = (asset: Asset, loan: LoanRow, source: AssetWriteSource, now: number): NonNullable<LoanChange> => {
    closeLoan(db, loan.id, 'returned', now);
    const after = work.writeAsset({ id: asset.id, source_id: asset.source_id, source, status: 'active' }, now);
    return { before: asset, after };
  };
  const recordReturn = (
    command: Extract<YoursCommand, { action: 'asset.return' }>, source: AssetWriteSource, now: number,
  ): LoanChange => commitLocalTransaction(db, () => {
    const before = readAsset(command.id);
    const loan = validLoanId(command.loan_id) ? byId(command.loan_id) : undefined;
    if (!loan || loan.asset_id !== before.id) throw new AssetValidationError('This loan is no longer on file. Refresh the asset.');
    if (loan.closed_at !== null && loan.outcome !== 'returned') {
      throw new AssetValidationError('This loan has ended. Refresh the asset to see its status.');
    }
    if (command.repair !== undefined) {
      if (kits.loanParts(loan.id) || loan.closed_at === null && reviewReturn(before, loan, dayAt(now))) {
        throw new AssetValidationError('Check the kit’s parts as you record its return and damage.');
      }
      const target = repairAsset(command.repair);
      if (target.id !== before.id) throw new AssetValidationError('Report damage to the item being returned.');
      repairs.report(target, command.repair, loan.id, now, loan.closed_at !== null);
    }
    if (loan.outcome === 'returned') return;
    if (kits.loanParts(loan.id)) throw new AssetValidationError('Check the booked parts when recording this kit’s return.');
    return completeReturn(before, loan, source, now);
  });
  const recordCheckedReturn = (command: YoursCheckedKitReturn, source: AssetWriteSource, now: number):
  { change?: LoanChange; paused: boolean } => commitLocalTransaction(db, () => {
    if (!validLoanId(command.loan_id) || !validLoanId(command.request_id) || typeof command.review_revision !== 'string'
      || !/^[a-f0-9]{64}$/u.test(command.review_revision) || !Array.isArray(command.findings)) {
      throw new AssetValidationError('Review the loan and check the kit’s parts before returning it.');
    }
    const asset = typeof command.id === 'string' ? work.readAsset(command.id) : null;
    const loan = byId(command.loan_id);
    if (!asset || asset.deleted_at != null || !loan || loan.asset_id !== asset.id || !contents) throw returnChanged();
    const requestHash = digest([asset.id, asset.created_at, loan.id, command.request_id, command.review_revision, command.findings,
      ...(command.repair === undefined ? [] : [command.repair])]);
    const prior = checkedReturnByLoan.get(loan.id) as CheckedReturnRow | undefined;
    if (prior) {
      if (prior.asset_created_at !== asset.created_at) throw returnChanged();
      if (prior.request_hash !== requestHash) {
        throw new RpcError('conflict', 'This loan already has a saved return check.', 409);
      }
      return { paused: !!prior.paused };
    }
    const today = dayAt(now);
    const review = reviewReturn(asset, loan, today);
    if (!review || review.revision !== command.review_revision) throw returnChanged();
    if (contents.get(asset, command.request_id)) {
      throw new RpcError('conflict', 'This check ID has already been used. Open the return again.', 409);
    }
    const check = contents.save({ asset_id: asset.id, expected_revision: review.contents.revision,
      request_id: command.request_id, findings: command.findings }, now, kits.loanParts(loan.id));
    if (command.repair !== undefined) {
      const damage = command.repair;
      const target = repairAsset(damage);
      if (!review.repair_targets?.some(part => part.id === target.id && part.created_at === target.created_at) ||
        (target.id !== asset.id && !check.parts.some(part => part.id === target.id && part.outcome === 'found'))) {
        throw new AssetValidationError('Report damage to the kit or to a part marked Found in this return.');
      }
      repairs.report(target, damage, loan.id, now);
    }
    const missing = missingParts(check);
    if (missing.length) {
      const existing = openAssetLendingPause(db, asset);
      if (existing) {
        // The next resume check must also account for any newly missing parts.
        const held = new Map(pauseMissingParts(existing).map(part => [part.id, part]));
        for (const part of missing) held.set(part.id, part);
        db.prepare('UPDATE asset_lending_pause SET missing_parts_json=? WHERE id=?')
          .run(JSON.stringify([...held.values()]), existing.id);
      } else {
        insertPause(`kit-return:${command.request_id}`, asset, check.id, missing, now, requestHash);
      }
    }
    const change = completeReturn(asset, loan, source, now);
    checkedReturnInsert.run(loan.id, asset.created_at, check.id, requestHash, missing.length ? 1 : 0);
    return { change, paused: missing.length > 0 };
  });
  const reserve = db.transaction((command: Extract<YoursCommand, { action: 'asset.reserve' }>, now: number): void => {
    const asset = readAsset(command.id);
    if (command.expected_asset_created_at !== undefined && command.expected_asset_created_at !== asset.created_at)
      throw new AssetValidationError('This asset changed. Refresh to check lending dates again.');
    if (!validLoanId(command.request_id)) throw new AssetValidationError('A stable reservation request is required.');
    const kitRevision = command.kit_review_revision;
    if (kitRevision !== undefined && (typeof kitRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(kitRevision)))
      throw new AssetValidationError('Review the kit parts before reserving them.');
    const borrower = requireBorrower(command.borrower_id);
    const existing = reservationById.get(command.request_id) as ReservationRow | undefined;
    if (existing) {
      if (existing.asset_id !== asset.id || !reservationMatches(existing, command, borrower)
        || kits.reservationRevision(existing.id) !== kitRevision)
        throw new AssetValidationError('This reservation request has already been used.');
      return;
    }
    const today = dayAt(now);
    let plan: YoursKitReservationReview | undefined;
    if (kitRevision) {
      plan = kitReservationPlan(asset, command, today);
      if (!plan || kitRevision !== plan.revision)
        throw new RpcError('resource_changed', 'The kit or its availability changed. Review the parts again.', 409);
      if (plan.kit.status === 'blocked') throw new AssetValidationError(plan.kit.reason);
      for (const part of plan.parts) {
        if (part.availability.status === 'blocked') throw new AssetValidationError(`${part.name} — ${part.availability.reason}`);
      }
    } else requireReservationDates(asset, command, today);
    db.prepare('INSERT INTO asset_loan_reservation(id, asset_id, borrower_id, pickup_on, due_on) VALUES(?,?,?,?,?)')
      .run(command.request_id, asset.id, borrower.contact_id, command.pickup_on, command.due_on);
    if (plan) kits.save(command.request_id, plan.revision, plan.parts);
  });
  const editReservation = db.transaction((command: Extract<YoursCommand, { action: 'asset.reservation.edit' }>, now: number): void => {
    const asset = readAsset(command.id);
    const row = readReservation(command);
    const borrower = requireBorrower(command.borrower_id);
    if (row.state === 'reserved' && row.revision === command.expected_revision + 1 && reservationMatches(row, command, borrower)) return;
    requireUnchangedReservation(row, command.expected_revision);
    if (reservationMatches(row, command, borrower)) return;
    const today = dayAt(now);
    requireReservationDates(asset, command, today, row);
    const issue = reservationPartsIssue(row, command, today);
    if (issue) throw new AssetValidationError(issue);
    db.prepare('UPDATE asset_loan_reservation SET borrower_id=?, pickup_on=?, due_on=?, revision=revision+1 WHERE id=?')
      .run(borrower.contact_id, command.pickup_on, command.due_on, row.id);
  });
  const moveReservation = db.transaction((command: YoursAssetReservationMove, now: number): void => {
    if (!validLoanId(command?.request_id) || !validLoanId(command.reservation_id) || !validRevision(command.expected_revision)
      || typeof command.id !== 'string' || typeof command.target_asset_id !== 'string'
      || !Number.isSafeInteger(command.asset_created_at) || !Number.isSafeInteger(command.target_asset_created_at)) {
      throw new AssetValidationError('Review a reservation and choose another asset to move it.');
    }
    if (command.id === command.target_asset_id) throw new AssetValidationError('Choose a different asset for this reservation.');
    if (command.replacement_kit_revision !== undefined && (typeof command.replacement_kit_revision !== 'string'
      || !/^[a-f0-9]{64}$/u.test(command.replacement_kit_revision))) {
      throw new AssetValidationError('Review the replacement kit’s parts before moving the reservation.');
    }
    const requestHash = digest([command.reservation_id, command.expected_revision, command.id, command.asset_created_at,
      command.target_asset_id, command.target_asset_created_at,
      ...(command.replacement_kit_revision === undefined ? [] : [command.replacement_kit_revision])]);
    const prior = reservationMoveByRequest.get(command.request_id);
    if (prior) {
      if (prior.request_hash !== requestHash) throw reservationMoveChanged();
      return;
    }
    const original = work.readAsset(command.id);
    const target = work.readAsset(command.target_asset_id);
    if (!original || !writable(original) || original.created_at !== command.asset_created_at
      || !target || !writable(target) || target.created_at !== command.target_asset_created_at) throw reservationMoveChanged();
    const reservation = reservationById.get(command.reservation_id) as ReservationRow | undefined;
    if (!reservation || reservation.asset_id !== original.id || reservation.state !== 'reserved'
      || reservation.revision !== command.expected_revision) throw reservationMoveChanged();
    const today = dayAt(now);
    if (reservation.due_on < today) throw new RpcError('resource_changed', 'This reservation’s dates have passed.', 409);
    // A missed pickup keeps the recorded booking dates and requires a free destination from today onward.
    if (kits.reservationParts(reservation.id)?.some(part => part.id === target.id))
      throw new AssetValidationError('Choose a destination outside the booked parts.');
    const dates = { pickup_on: reservation.pickup_on < today ? today : reservation.pickup_on, due_on: reservation.due_on };
    const availability = assessReservation(target, dates, today);
    if (availability.status === 'blocked') throw new RpcError('conflict', availability.reason, 409);
    const replacement = command.replacement_kit_revision === undefined ? undefined : kitReservationPlan(target, dates, today);
    if (command.replacement_kit_revision !== undefined) {
      if (!kits.reservationRevision(reservation.id) || !replacement || replacement.revision !== command.replacement_kit_revision) {
        throw new RpcError('conflict', 'The replacement kit or its availability changed. Review its parts again.', 409);
      }
      const blockedPart = replacement.parts.find(part => part.availability.status === 'blocked');
      if (blockedPart) throw new RpcError('conflict', `${blockedPart.name} is unavailable for this reservation.`, 409);
    } else {
      const partIssue = reservationPartsIssue(reservation, dates, today, 'move');
      if (partIssue) throw new RpcError('conflict', partIssue, 409);
    }
    const changed = updateReservationAsset.run(target.id, reservation.id, original.id, reservation.revision);
    if (changed.changes !== 1) throw reservationMoveChanged();
    if (replacement) kits.replace(reservation.id, replacement.revision, replacement.parts);
    recordReservationMove.run(command.request_id, reservation.id, requestHash);
  });
  const finishReservation = db.prepare('UPDATE asset_loan_reservation SET state=?, revision=revision+1 WHERE id=?');
  const cancelReservation = db.transaction((command: Extract<YoursCommand, { action: 'asset.reservation.cancel' }>): void => {
    readAsset(command.id);
    const row = readReservation(command);
    if (row.state === 'cancelled' && row.revision === command.expected_revision + 1) return;
    requireUnchangedReservation(row, command.expected_revision);
    finishReservation.run('cancelled', row.id);
  });
  const checkoutReservation = db.transaction((command: Extract<YoursCommand, { action: 'asset.reservation.checkout' }>,
    source: AssetWriteSource, now: number): LoanChange => {
    const asset = readAsset(command.id);
    const row = readReservation(command);
    if (row.state === 'checked_out' && row.revision === command.expected_revision + 1) return;
    requireUnchangedReservation(row, command.expected_revision);
    if (!lendable(asset)) throw new AssetValidationError('Choose a local asset that can be lent.');
    requireUnpaused(asset);
    if (asset.status !== 'active' || openAssetLoan(db, asset.id))
      throw new AssetValidationError('Record the return of this asset before checking out the reservation.');
    const today = dayAt(now);
    if (!readyForPickup(row, today))
      throw new AssetValidationError('Change the reservation dates to include today before checking out.');
    requireFreeDates(asset, today, row.due_on, row.id);
    const issue = reservationPartsIssue(row, { pickup_on: today, due_on: row.due_on }, today, 'checkout');
    if (issue) throw new AssetValidationError(issue);
    const loanId = randomUUID();
    const change = recordLoan(asset, { request_id: loanId, borrower_id: row.borrower_id, due_on: row.due_on }, source, now);
    kits.checkout(row.id, loanId);
    finishReservation.run('checked_out', row.id);
    return change;
  });
  const transferReservation = (command: YoursAssetLoanTransfer, source: AssetWriteSource, now: number): LoanChange => {
    if (!validLoanId(command.request_id) || !validLoanId(command.loan_id) || !validLoanId(command.reservation_id)
      || !validRevision(command.expected_revision) || typeof command.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(command.review_revision)) {
      throw new AssetValidationError('Review the current loan and the next reservation before transferring it.');
    }
    return commitLocalTransaction(db, () => {
      const asset = readAsset(command.id);
      if (asset.created_at !== command.asset_created_at) throw transferChanged();
      const requestHash = digest([asset.id, asset.created_at, command.loan_id, command.reservation_id,
        command.expected_revision, command.review_revision]);
      const prior = transferByRequest.get(command.request_id);
      if (prior) {
        if (prior.asset_created_at !== asset.created_at || prior.request_hash !== requestHash) throw transferChanged();
        return;
      }
      if (byId(command.request_id)) throw transferChanged();
      const { loan, next, review } = transferPlan(asset, command, dayAt(now));
      if (review.revision !== command.review_revision) throw transferChanged();
      if (review.unavailable) throw new AssetValidationError(review.unavailable);
      closeLoan(db, loan.id, 'returned', now);
      const change = recordLoan(asset, { request_id: command.request_id, borrower_id: next.borrower_id, due_on: next.due_on }, source, now);
      kits.checkout(next.id, command.request_id);
      finishReservation.run('checked_out', next.id);
      recordTransfer.run(command.request_id, loan.id, next.id, asset.created_at, requestHash);
      return change;
    });
  };
  return { snapshot, openForAssets, inventoryCustody, repairSnapshot, reportRepair, recheckRepair: recheckRepair.immediate,
    reservationAvailability: (asset: Asset, dates: ReservationDates, today: string) =>
      lendingCandidate(asset) ? assessReservation(asset, dates, today) : undefined,
    lend: lend.immediate, changeReturnDate: changeReturnDate.immediate, recordReturn,
    reserve: reserve.immediate, editReservation: editReservation.immediate, moveReservation: moveReservation.immediate,
    cancelReservation: cancelReservation.immediate,
    checkoutReservation: checkoutReservation.immediate, recordCheckedReturn,
    reviewKitReservation: reviewKitReservation.deferred,
    reviewTransfer: reviewTransfer.deferred, transferReservation,
    reviewBlock: reviewBlock.deferred, saveBlock: saveBlock.immediate, clearBlock: clearBlock.immediate,
    reviewPause: reviewPause.deferred, savePause: savePause.immediate, resume: resume.immediate,
    hasUpcomingReservations: (asset: Asset, today: string) =>
      !!conflict(asset.id, today, null) || kits.partReservations(asset, today, null).length > 0,
    hasOpenKitLoan: (asset: Asset) => kits.openPartLoan(asset) !== undefined };
};
