import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AssetValidationError, BODY_CLASS_ID, PURSUIT_CLASS_ID, RpcError, YOURS_LENDING_BLOCK_REASON_LIMIT, isAssetDate,
  type Asset, type AssetWriteSource, type YoursAssetLendingAvailability, type YoursAssetLoan, type YoursAssetReservation,
  type YoursReturnDateReview, type YoursReturnWindow, type YoursPickup, type YoursPickupReview, type YoursPickupResolution,
  type YoursAssetReservationDates, type YoursAssetReservationMove, type YoursClosedAssetLoan,
  type YoursMoveDestination, type YoursReservationMoveResolution, type YoursReservationMoveReview, type YoursReservationMoveReviewRequest,
  type YoursLoanResolutionRequest, type YoursReservationResolution, type YoursReservationResolutionRequest,
  type YoursAssetLendingBlock, type YoursAssetLendingBlockClear, type YoursAssetLendingBlockReview,
  type YoursAssetLendingBlockReviewRequest, type YoursAssetLendingBlockSave, type YoursAssetLendingDates,
  type YoursAssetLendingBlockResolve, type YoursLendingBlockResolution,
  type YoursAssetLendingPause, type YoursAssetLendingPauseReview, type YoursAssetLendingPauseReviewRequest,
  type YoursAssetLendingPauseSave, type YoursAssetLendingResume, type AssetContentsCheck,
  type YoursAssetLoanTransfer, type YoursAssetLoanTransferReview, type YoursAssetLoanTransferReviewRequest,
  type YoursReturnCheck, type YoursReturnSave, type YoursReturnReview,
  type YoursRepairCheck, type YoursRepairReview, type YoursRepairSave,
  type YoursAssetDamageReport, type YoursAssetRepairs, type YoursAssetRepairRecheck,
  type YoursCheckedKitReturn, type YoursCommand, type YoursKitReturnReview, type YoursOpenAssetLoan, type YoursSnapshot,
  type YoursKitPartHold, type YoursKitReservationPart, type YoursKitReservationReview, type YoursKitReservationReviewRequest,
} from '@recued/contracts';
import { createRepairRequests, repairChanged } from './asset-repair-requests.js';
import { createReturnRequests, ensureReturnSchema } from './asset-return-requests.js';
import { createPickupStore, ensurePickupSchema } from './asset-pickup-store.js';
import { createReturnDateStore, ensureReturnDateSchema } from './asset-return-date-store.js';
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
  due_revision: number;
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
      due_revision INTEGER NOT NULL DEFAULT 1,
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
    CREATE TABLE IF NOT EXISTS asset_loan_stopped_request (
      request_id TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      asset_created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS asset_reservation_stopped_request (
      request_id TEXT NOT NULL PRIMARY KEY,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS asset_reservation_move (
      request_id TEXT PRIMARY KEY NOT NULL,
      reservation_id TEXT NOT NULL REFERENCES asset_loan_reservation(id) ON DELETE CASCADE,
      request_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asset_reservation_move_reservation ON asset_reservation_move(reservation_id);
    -- A null result explicitly stops an undelivered request. Keep the outcome
    -- independent of the booking so a cascade cannot make a saved move look stopped.
    CREATE TABLE IF NOT EXISTS asset_reservation_move_check (
      operation TEXT PRIMARY KEY NOT NULL,
      result TEXT
    );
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
    CREATE TABLE IF NOT EXISTS asset_lending_block_request (
      operation TEXT PRIMARY KEY NOT NULL,
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      result TEXT
    );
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
  ensurePickupSchema(db);
  ensureReturnSchema(db);
  ensureReturnDateSchema(db);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('asset_loan') WHERE name='requested_due_on'").get()) {
    db.transaction(() => {
      if (db.prepare("SELECT 1 FROM pragma_table_info('asset_loan') WHERE name='requested_due_on'").get()) return;
      db.exec('ALTER TABLE asset_loan ADD COLUMN requested_due_on TEXT');
      db.exec('UPDATE asset_loan SET requested_due_on=due_on');
    }).immediate();
  }
};

/** 2026-12-25 — the things lent out with a day to come back: those due by a day, those one person has, and all. */
export const assetsLentOut = (db: Database.Database) => {
  const DATED = 'SELECT asset_id FROM asset_loan WHERE closed_at IS NULL AND due_on IS NOT NULL';
  const ids = (sql: string) => db.prepare<unknown[], string>(sql).pluck();
  const by = ids(`${DATED} AND due_on<=?`), to = ids(`${DATED} AND borrower_id=?`), all = ids(DATED);
  return { dueBy: (day: string) => by.all(day), to: (borrower_id: string) => to.all(borrower_id), all: () => all.all() };
};

export const openAssetLoan = (db: Database.Database, assetId: string): LoanRow | undefined =>
  db.prepare('SELECT * FROM asset_loan WHERE asset_id=? AND closed_at IS NULL').get(assetId) as LoanRow | undefined;

/** The loan an asset is out on, as a reader beside the page is told it. `kit_id` is the kit it went out with. */
export type AssetLoanNow = Pick<LoanRow, 'borrower_id' | 'lent_at' | 'due_on'> & { kit_id?: string };

/** The loan an asset is out on now: its own, or that of the kit it went out with. */
export const currentAssetLoan = (
  db: Database.Database, kits: Pick<ReturnType<typeof createAssetKitReservationStore>, 'openPartLoan'>, asset: Pick<Asset, 'id' | 'created_at'>,
): LoanRow | undefined => {
  const kit = kits.openPartLoan(asset);
  return openAssetLoan(db, asset.id) ?? (kit && db.prepare('SELECT * FROM asset_loan WHERE id=?').get(kit.id) as LoanRow | undefined);
};

export const openAssetLendingPause = (db: Database.Database, asset: Pick<Asset, 'id' | 'created_at'>): PauseRow | undefined =>
  db.prepare('SELECT * FROM asset_lending_pause WHERE asset_id=? AND asset_created_at=? AND resumed_at IS NULL')
    .get(asset.id, asset.created_at) as PauseRow | undefined;

/** Its own loan; that its return is recorded with a check of its `parts`; or the `kit` it went out with, whose return is recorded. None
 *  of the three: it is only marked as lent. */
export interface LentOut { readonly borrower: string | null; readonly loan_id?: string; readonly parts?: true; readonly kit?: string }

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
const transferChanged = (message = 'The loan, reservation or equipment changed. Check Lending for the current transfer options.') =>
  new RpcError('resource_changed', message, 409);
const reservationMoveChanged = () =>
  new RpcError('resource_changed', 'The reservation or asset changed. Reopen the reservation to move it.', 409);
const missingParts = (check: AssetContentsCheck): YoursAssetLendingPause['missing_parts'] =>
  check.parts.filter(part => part.outcome === 'missing').map(({ id, name, serial_number }) =>
    ({ id, name, ...(serial_number && { serial_number }) }));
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
  db: Database.Database, work: WorkEntityStore, lookupBorrower: (id: string) => (Borrower & { email?: string }) | null,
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
  const findBorrower = (id: string): Borrower | null => {
    const person = lookupBorrower(id);
    return person && { contact_id: person.contact_id, name: person.name };
  };
  const describeBorrower = (id: string, borrowers: Map<string, Borrower>): Borrower => {
    const saved = borrowers.get(id);
    if (saved) return saved;
    const borrower = findBorrower(id) ?? { contact_id: id, name: null };
    borrowers.set(id, borrower);
    return borrower;
  };
  const readPart = (part: YoursKitReservationPart): Asset | undefined => {
    const current = work.readAsset(part.id);
    return current && current.created_at === part.created_at && writable(current) ? current : undefined;
  };
  const duplicateSerial = db.prepare('SELECT 1 FROM data_asset WHERE serial_number=? AND id<>? AND deleted_at IS NULL LIMIT 1');
  const equipmentIdentity = ({ id, name, created_at, serial_number }: Asset): YoursKitReservationPart => ({
    id, name, created_at, ...(serial_number && { serial_number }),
    ...(serial_number && duplicateSerial.get(serial_number, id) ? { shared_serial: true } : {}),
  });
  // Follow the allocation, even if the part has since been removed from the kit.
  const bookedPart = (part: YoursKitReservationPart) => {
    const current = readPart(part);
    return current ? equipmentIdentity(current) : part;
  };
  const describe = (row: LoanRow, borrowers: Map<string, Borrower>): YoursAssetLoan => {
    const parts = kits.loanParts(row.id);
    const included_parts = row.closed_at === null ? parts?.map(bookedPart) : parts;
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
    const included_parts = kits.reservationParts(row.id)?.map(bookedPart);
    return { id: row.id, borrower: describeBorrower(row.borrower_id, borrowers), pickup_on: row.pickup_on, due_on: row.due_on, revision: row.revision,
      ...(included_parts ? { included_parts } : {}) };
  };
  const pauseById = db.prepare('SELECT * FROM asset_lending_pause WHERE id=?');
  const checkedReturnByLoan = db.prepare('SELECT asset_created_at,request_hash,paused FROM asset_loan_return_check WHERE loan_id=?');
  const checkedReturnInsert = db.prepare(`INSERT INTO asset_loan_return_check
    (loan_id, asset_created_at, check_id, request_hash, paused) VALUES(?,?,?,?,?)`);
  const recordTransfer = db.prepare(`INSERT INTO asset_loan_transfer
    (to_loan_id,from_loan_id,reservation_id,asset_created_at,request_hash) VALUES(?,?,?,?,?)`);
  const pauseIssue = (asset: Asset, describeRepair = false, clearing?: string): string | undefined => {
    if (describeRepair) {
      const { hold } = repairs.inventoryState(asset);
      if (hold) return `Lending is paused for repair. ${hold.description}`;
    } else if (asset.id !== clearing && repairs.held(asset)) return REPAIR_HOLD_COPY;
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
  const blockReason = (block: YoursAssetLendingDates & { reason?: string | null }) =>
    `Lending is blocked from ${block.from_on} through ${block.through_on}.${block.reason ? ' ' + block.reason : ''}`;
  const lendingBlockIssue = (asset: Asset, start: string, end: string | null): string | undefined => {
    const block = conflictingBlock.get({ asset_id: asset.id, asset_created_at: asset.created_at, start, end }) as BlockRow | undefined;
    return block && blockReason(block);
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
  const assessReservation = (asset: Asset, dates: ReservationDates, today: string, previous?: ReservationRow,
    blockIssue = lendingBlockIssue): YoursAssetLendingAvailability => {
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
    const issue = blockIssue(asset, start, dates.due_on) ?? reservationIssue(asset, start, dates.due_on, previous?.id);
    if (issue) return blocked(issue);
    const due = loan?.due_on ?? kitLoan?.due_on;
    return due ? { asset_id, status: 'due_back', due_on: due } : { asset_id, status: 'available' };
  };
  const requireReservationDates = (asset: Asset, dates: ReservationDates, today: string, previous?: ReservationRow): void => {
    const review = assessReservation(asset, dates, today, previous);
    if (review.status === 'blocked') throw new AssetValidationError(review.reason);
  };
  const reservationPartsIssue = (reservation: ReservationRow, dates: ReservationDates, today: string,
    action: 'edit' | 'move' | 'checkout' = 'edit', blockIssue = lendingBlockIssue): string | undefined => {
    for (const part of kits.reservationParts(reservation.id) ?? []) {
      const current = readPart(part);
      if (!current) return `${part.name} is no longer available. Review the booked parts.`;
      const paused = action === 'edit' ? undefined : pauseIssue(current, action === 'move');
      if (paused) return `${current.name}${current.serial_number ? ' · ' + current.serial_number : ''} — ${paused}`;
      const availability = assessReservation(current, dates, today, reservation, blockIssue);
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
    if (!row || row.asset_id !== ref.id) throw new RpcError('resource_changed', 'This reservation is no longer on this asset.', 409);
    if (!Number.isSafeInteger(ref.expected_revision) || ref.expected_revision < 1)
      throw new AssetValidationError('Refresh the asset before changing this reservation.');
    return row;
  };
  const requireUnchangedReservation = (row: ReservationRow, revision: number): void => {
    if (row.state !== 'reserved' || row.revision !== revision)
      throw new RpcError('resource_changed', 'This reservation changed. Refresh the asset and review it again.', 409);
  };
  const reservationMatches = (row: ReservationRow, dates: ReservationDates, borrower: Borrower): boolean =>
    row.borrower_id === borrower.contact_id && row.pickup_on === dates.pickup_on && row.due_on === dates.due_on;
  const reviewReservations = db.prepare(`SELECT * FROM asset_loan_reservation
    WHERE asset_id=@asset_id AND state='reserved' AND due_on>=@start AND (@end IS NULL OR pickup_on<=@end)
    ORDER BY pickup_on, due_on, id`);
  const reservationsInRange = (asset: Asset, start: string, end: string | null): ReservationRow[] => [
    ...reviewReservations.all({ asset_id: asset.id, start, end }) as ReservationRow[],
    ...kits.partReservations(asset, start, end),
  ].sort((a, b) => a.pickup_on.localeCompare(b.pickup_on) || a.due_on.localeCompare(b.due_on) || a.id.localeCompare(b.id));
  const currentLoanOf = (asset: Asset): LoanRow | undefined => currentAssetLoan(db, kits, asset);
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
  // Review and checkout use the same constraints. A preview substitutes only the
  // selected item's blocks, including when it was booked as part of a different kit.
  const pickupAssetIssue = (asset: Asset, row: ReservationRow, today: string, blockIssue = lendingBlockIssue, clearing?: string) => {
    if (!lendable(asset)) return 'Choose a local asset that can be lent.';
    const paused = pauseIssue(asset, false, clearing);
    if (paused) return paused;
    const pickup_on = row.pickup_on > today ? row.pickup_on : today;
    const dates = { pickup_on, due_on: row.due_on };
    if (pickup_on > today) {
      const availability = assessReservation(asset, dates, today, row, blockIssue);
      if (availability.status === 'blocked') return availability.reason;
    } else {
      if (asset.status !== 'active' || openAssetLoan(db, asset.id))
        return 'Record the return of this asset before checking out the reservation.';
      const issue = blockIssue(asset, today, row.due_on) ?? reservationIssue(asset, today, row.due_on, row.id);
      if (issue) return issue;
      const kit = kits.openPartLoan(asset);
      if (kit) return `This part is out on loan with ${kitName(kit.asset_id)}.`;
    }
  };
  const pickupIssue = (asset: Asset, row: ReservationRow, today: string, blockIssue = lendingBlockIssue) =>
    pickupAssetIssue(asset, row, today, blockIssue) ?? reservationPartsIssue(row,
      { pickup_on: row.pickup_on > today ? row.pickup_on : today, due_on: row.due_on }, today, 'checkout', blockIssue);

  const pickupRequests = createPickupStore(db, digest, validLoanId);
  const pickupReservation = (row: ReservationRow, borrowers: Map<string, Borrower>) => {
    const reservation = describeReservation(row, borrowers);
    const email = lookupBorrower(row.borrower_id)?.email;
    return { ...reservation, ...(email && { borrower_email: email }) };
  };
  // A transfer closes the main item's loan in the same transaction. Booked parts
  // and service windows have exactly the same constraints as an ordinary pickup.
  const noBlock = () => undefined;
  const equipmentIssues = (asset: Asset, row: ReservationRow, reservation: YoursAssetReservation, today: string,
    reason?: string, clearing?: string) => {
    const booked = reservation.included_parts ?? [];
    const pickup_on = row.pickup_on > today ? row.pickup_on : today;
    const issues: YoursPickupReview['issues'] = [];
    const inspect = (item: Asset, reason?: string) => {
      const asset_id = item.id;
      if (reason) issues.push({ asset_id, reason });
      for (const block of activeBlocks.all(asset_id, item.created_at, pickup_on) as BlockRow[]) {
        if (block.from_on <= row.due_on) issues.push({ asset_id, reason: block.reason || 'Lending blocked',
          from_on: block.from_on, through_on: block.through_on });
      }
    };
    inspect(asset, reason);
    for (const part of booked) {
      const item = readPart(part);
      if (!item) { issues.push({ asset_id: part.id, reason: 'This booked part is no longer available.' }); continue; }
      const availability = assessReservation(item, { pickup_on, due_on: row.due_on }, today, row, noBlock);
      inspect(item, pauseIssue(item, false, clearing) ?? (availability.status === 'blocked' ? availability.reason : undefined));
    }
    return issues;
  };
  const pickupIssues = (asset: Asset, row: ReservationRow, reservation: YoursAssetReservation, today: string, clearing?: string) => {
    const issues: YoursPickupReview['issues'] = [];
    if (!reservation.borrower.name) issues.push({ asset_id: asset.id, reason: 'The borrower is no longer on file. Change the reservation first.' });
    if (!clearing && !readyForPickup(row, today)) issues.push({ asset_id: asset.id, reason: 'The reservation dates no longer include today.' });
    else issues.push(...equipmentIssues(asset, row, reservation, today, pickupAssetIssue(asset, row, today, noBlock, clearing), clearing));
    issues.sort((a, b) => (a.from_on ?? '').localeCompare(b.from_on ?? '') || (a.through_on ?? '').localeCompare(b.through_on ?? ''));
    return issues;
  };
  const transferPlan = (asset: Asset, input: YoursAssetLoanTransferReviewRequest, today: string, owner: string) => {
    if (asset.created_at !== input.asset_created_at) throw transferChanged();
    const reservationRow = readReservation(input);
    if (reservationRow.state === 'checked_out') throw transferChanged('This reservation was already checked out. Check Lending for the current loan.');
    if (reservationRow.state === 'cancelled') throw transferChanged('This reservation was cancelled.');
    if (!transferable(asset)) throw transferChanged();
    const loan = openAssetLoan(db, asset.id);
    const next = reservationsForAsset.get(asset.id, today) as ReservationRow | undefined;
    // Show edits to this same booking for a fresh decision. Never substitute a different loan or booking.
    if (!loan || kits.loanParts(loan.id) || loan.id !== input.loan_id || !next || next.id !== input.reservation_id
      || !readyForPickup(next, today)) throw transferChanged();
    const blocks = (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[])
      .filter(block => block.from_on <= next.due_on).map(describeBlock);
    const borrowers = new Map<string, Borrower>();
    const outgoing = describe(loan, borrowers);
    const outgoing_email = lookupBorrower(loan.borrower_id)?.email;
    const reservation = pickupReservation(next, borrowers);
    const reason = pauseIssue(asset)
      ?? (!reservation.borrower.name ? 'The reservation’s borrower is no longer on file.' : undefined)
      ?? (reservation.borrower.contact_id === outgoing.borrower.contact_id ? 'The reservation is for the current borrower.' : undefined)
      ?? reservationIssue(asset, today, next.due_on, next.id);
    const issues = equipmentIssues(asset, next, reservation, today, reason);
    const unavailable = reason ?? (blocks.length ? 'Blocked lending dates overlap this reservation.' : issues[0]?.reason);
    const review = { asset: equipmentIdentity(asset), asset_name: asset.name, today, outgoing, outgoing_email,
      reservation, blocks, issues, ...(unavailable ? { unavailable } : {}) };
    const revision = digest([owner, loan, next, review]);
    return { loan, next, review: { ...review, revision } satisfies YoursAssetLoanTransferReview };
  };
  const reviewTransfer = db.transaction((input: YoursAssetLoanTransferReviewRequest, now: number, owner: string) =>
    transferPlan(readAsset(input?.id), input, dayAt(now), owner).review);
  const pickupPlan = (asset: Asset, row: ReservationRow, today: string, owner: string): YoursPickupReview => {
    const reservation = pickupReservation(row, new Map());
    const booked = reservation.included_parts ?? [];
    const children = listCurrentKitParts(work, asset.id);
    const detached = booked.filter(part => !children.some(child => child.id === part.id && child.created_at === part.created_at));
    const staying = children.filter(child => !booked.some(part => part.id === child.id && part.created_at === child.created_at));
    const issues = pickupIssues(asset, row, reservation, today);
    const data = { asset: equipmentIdentity(asset), reservation, today, detached: detached.map(p => p.id),
      staying: staying.map(equipmentIdentity), issues };
    return { ...data, revision: digest([owner, data]) };
  };
  const reviewPickup = (asset: Asset, id: string, today: string, owner: string): YoursSnapshot['pickup_review'] => {
    const row = validLoanId(id) ? reservationById.get(id) as ReservationRow | undefined : undefined;
    if (!row || row.asset_id !== asset.id || !writable(asset)) return 'unavailable';
    return row.state === 'reserved' ? pickupPlan(asset, row, today, owner) : row.state;
  };

  const blockImpact = (asset: Asset, today: string, before: YoursAssetLendingBlock | undefined,
    after: YoursAssetLendingBlockReview['after'], exclude = before?.id): YoursAssetLendingBlockReview => {
    const ranges = [before, after].filter((x): x is YoursAssetLendingDates => !!x && x.through_on >= today);
    const overlaps = (dates: YoursAssetLendingDates, start: string, end: string | null) =>
      dates.through_on >= start && (!end || dates.from_on <= end);
    const others = (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[])
      .filter(block => block.id !== exclude).map(describeBlock);
    const project = (dates: typeof after, mark?: (block: NonNullable<typeof after>) => void): typeof lendingBlockIssue =>
      (item, start, end) => {
        if (item.id !== asset.id) return lendingBlockIssue(item, start, end);
        const remaining = others.find(block => overlaps(block, start, end));
        const block = remaining ?? (dates && overlaps(dates, start, end) ? dates : undefined);
        if (block) {
          mark?.(block);
          return blockReason(block);
        }
      };
    const borrowers = new Map<string, Borrower>();
    // Query the two windows independently. Bookings in the gap are unaffected.
    const rows = new Map<string, ReservationRow>();
    for (const range of ranges) {
      const start = range.from_on > today ? range.from_on : today;
      for (const row of reservationsInRange(asset, start, range.through_on)) rows.set(row.id, row);
    }
    const reservations = [...rows.values()].sort((a, b) => a.pickup_on.localeCompare(b.pickup_on) || a.id.localeCompare(b.id))
      .map(row => {
        const booked = readAsset(row.asset_id);
        const before_issue = pickupIssue(booked, row, today, project(before));
        let after_block: typeof after;
        const after_issue = pickupIssue(booked, row, today, project(after, block => { after_block = block; }));
        return { ...describeReservation(row, borrowers), asset: equipmentIdentity(booked),
          ...(before_issue && { before_issue }), ...(after_issue && { after_issue }), ...(after_block && { after_block }) };
      });
    const open = currentLoanOf(asset);
    const current = open && describe(open, borrowers);
    const affected = (dates: typeof after) => !!current && !!dates && overlaps(dates, today, expectedLoanEnd(current, today));
    const loan = open && current && { ...current, asset: equipmentIdentity(readAsset(open.asset_id)),
      overlaps_before: affected(before), overlaps_after: affected(after), other_block: others.find(affected) };
    const other_blocks = others.filter(block => ranges.some(range => overlaps(block, range.from_on, range.through_on))
      || reservations.some(row => overlaps(block, row.pickup_on, row.due_on)));
    const data = { asset: equipmentIdentity(asset), today, ...(before && { before }), ...(after && { after }),
      other_blocks, ...(loan && { loan }), reservations };
    return { ...data, revision: digest(data) };
  };
  const reviewPlan = (asset: Asset, input: YoursAssetLendingBlockReviewRequest, today: string) => {
    if (input.block !== undefined && (!input.block || !validRevision(input.block.revision))) throw blockChanged();
    const current = input.block && readBlock(asset, input.block.id);
    if (current && (current.cleared || current.revision !== input.block!.revision)) throw blockChanged();
    const { from_on, through_on } = input;
    if (input.clear !== undefined) {
      if (input.clear !== true || !current || from_on !== current.from_on || through_on !== current.through_on) throw blockChanged();
      return blockImpact(asset, today, describeBlock(current), undefined);
    }
    if (!lendable(asset)) throw new AssetValidationError('Choose a local asset that can be lent.');
    if (!isAssetDate(from_on) || !isAssetDate(through_on) || through_on < from_on
      || through_on < today || (from_on < today && from_on !== current?.from_on)) {
      throw new AssetValidationError('Choose a start day and a last blocked day on or after it.');
    }
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > YOURS_LENDING_BLOCK_REASON_LIMIT)) {
      throw new AssetValidationError(`Enter a reason up to ${YOURS_LENDING_BLOCK_REASON_LIMIT} characters.`);
    }
    const reason = input.reason?.trim();
    return blockImpact(asset, today, current && describeBlock(current), { from_on, through_on, ...(reason && { reason }) });
  };
  const reviewBlock = db.transaction((input: YoursAssetLendingBlockReviewRequest, now: number) =>
    reviewPlan(blockAsset(input), input, dayAt(now)));

  type BlockWrite = YoursAssetLendingBlockSave | YoursAssetLendingBlockClear;
  type BlockRecord = {
    id: string; revision: number; hash: string; kind: 'created' | 'updated' | 'cleared';
    previous?: YoursAssetLendingDates;
  };
  const findBlockRequest = db.prepare<[string], { result: string | null }>('SELECT result FROM asset_lending_block_request WHERE operation=?');
  const recordBlockRequest = db.prepare('INSERT INTO asset_lending_block_request(operation,asset_id,result) VALUES (?,?,?)');
  const blockOperation = (asset: Asset, user: string, request: string) => {
    if (!validLoanId(request)) throw new AssetValidationError('Review the blocked dates before saving.');
    return digest([user, asset.id, asset.created_at, request]);
  };
  // A retry acknowledges the original request but reports the block as it stands now.
  // Never store contact details, the impact list or the reason in the request log.
  const blockReceipt = (asset: Asset, today: string, request_id: string, record: BlockRecord): YoursLendingBlockResolution => {
    const row = readBlock(asset, record.id);
    const state = row.cleared ? record.kind === 'cleared' ? 'cleared' : 'later_cleared'
      : row.through_on < today ? 'ended' : row.revision !== record.revision ? 'later_changed' : record.kind;
    const before = row.cleared ? describeBlock(row) : record.previous &&
      { ...record.previous, id: record.id, revision: record.revision - 1 };
    const after = row.cleared || state === 'ended' ? undefined
      : { from_on: row.from_on, through_on: row.through_on, ...(row.reason && { reason: row.reason }) };
    return { request_id, state, block_id: row.id, review: blockImpact(asset, today, before, after, row.id) };
  };
  // Checking a missing request and committing it compete for the same SQLite write lock.
  const resolveBlock = db.transaction((input: YoursAssetLendingBlockResolve, now: number, user: string): YoursLendingBlockResolution => {
    const asset = blockAsset(input);
    const key = blockOperation(asset, user, input.request_id);
    const prior = findBlockRequest.get(key);
    if (prior?.result) return blockReceipt(asset, dayAt(now), input.request_id, JSON.parse(prior.result));
    if (!prior) recordBlockRequest.run(key, asset.id, null);
    return { request_id: input.request_id, state: 'stopped' };
  });
  const commitBlock = db.transaction((input: BlockWrite, now: number, user = ''): YoursLendingBlockResolution => {
    const asset = blockAsset(input);
    const key = blockOperation(asset, user, input.request_id);
    if (typeof input.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(input.review_revision))
      throw blockChanged('Review the blocked dates again before saving.');
    const clearing = input.action === 'asset.lending_block.clear';
    const id = clearing ? input.block_id : input.block?.id ?? input.request_id;
    const hash = digest([input.action, id, input.review_revision, ...(clearing ? [input.expected_revision]
      : [input.block?.revision, input.from_on, input.through_on, input.reason])]);
    const today = dayAt(now);
    const prior = findBlockRequest.get(key);
    if (prior) {
      if (!prior.result) throw blockChanged('This request was stopped. Review the dates again.');
      const record: BlockRecord = JSON.parse(prior.result);
      if (record.hash !== hash) throw blockChanged('This request has already been used. Review the dates again.');
      return blockReceipt(asset, today, input.request_id, record);
    }
    let review: YoursAssetLendingBlockReview;
    if (clearing) {
      const row = readBlock(asset, id);
      review = reviewPlan(asset, { ...input, clear: true, block: { id, revision: input.expected_revision },
        from_on: row.from_on, through_on: row.through_on }, today);
    } else {
      if (input.clear !== undefined || (!input.block && blockById.get(id))) throw blockChanged();
      review = reviewPlan(asset, input, today);
    }
    if (review.revision !== input.review_revision)
      throw blockChanged('Equipment or bookings changed. Review the blocked dates again.');
    const before = review.before;
    const kind = clearing ? 'cleared' : before ? 'updated' : 'created';
    if (clearing) {
      db.prepare('UPDATE asset_lending_block SET cleared=1, revision=revision+1 WHERE id=?').run(id);
    } else if (before) {
      db.prepare(`UPDATE asset_lending_block SET from_on=?, through_on=?, reason=?, revision=revision+1, last_request_id=?, last_request_hash=? WHERE id=?`)
        .run(input.from_on, input.through_on, review.after?.reason ?? null, input.request_id, hash, id);
    } else {
      db.prepare(`INSERT INTO asset_lending_block
        (id, asset_id, asset_created_at, from_on, through_on, reason, last_request_id, last_request_hash) VALUES(?,?,?,?,?,?,?,?)`)
        .run(id, asset.id, asset.created_at, input.from_on, input.through_on, review.after?.reason ?? null, input.request_id, hash);
    }
    const record: BlockRecord = { id, revision: (before?.revision ?? 0) + 1, hash, kind,
      ...(before && { previous: { from_on: before.from_on, through_on: before.through_on } }) };
    recordBlockRequest.run(key, asset.id, JSON.stringify(record));
    return { request_id: input.request_id, state: kind, block_id: id, review };
  });
  const affectedReservations = (asset: Asset, today: string, borrowers: Map<string, Borrower>): YoursAssetReservation[] =>
    reservationsInRange(asset, today, null).map(row => describeReservation(row, borrowers));

  const assetIdentity = ({ id, created_at, name }: Asset): YoursKitReservationPart => ({ id, created_at, name });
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
        ? [{ asset: assetIdentity(booked), reservation: describeReservation(row, borrowers) }] : [];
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
    const borrowers = new Map<string, Borrower>();
    const reservations = affectedReservations(asset, today, borrowers);
    const paused = openAssetLendingPause(db, asset);
    const available = new Set(review.parts.filter(part => !part.loan).map(part => part.id));
    const repair_targets = [asset, ...(booked ?? listCurrentKitParts(work, asset.id)).flatMap(part => {
      const current = available.has(part.id) ? readPart(part) : undefined;
      return current ? [current] : [];
    })].filter(target => repairable(target) && !repairs.held(target)).map(target => ({
      ...assetIdentity(target), ...(target.serial_number && { serial_number: target.serial_number }),
      // A part can have reservations of its own or be included in another booking.
      bookings: reservationsInRange(target, today, null).map(row => ({
        id: row.id, revision: row.revision, asset_name: kitName(row.asset_id), borrower: describeBorrower(row.borrower_id, borrowers),
        pickup_on: row.pickup_on, due_on: row.due_on,
      })),
    }));
    const kitUnderRepair = repairs.held(asset);
    return {
      revision: digest([asset.id, asset.created_at, asset.status, describe(loan, borrowers), review.revision, today,
        reservations, repair_targets, kitUnderRepair, paused?.id ?? null, paused?.missing_parts_json ?? null]),
      loan_id: loan.id, contents: review, reservations, repair_targets,
      ...(kitUnderRepair && { kit_under_repair: true as const }), ...(paused && { lending_paused: true as const }),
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
  const partHolds = (asset: Asset, today: string): YoursKitPartHold[] => {
    const kitLoan = kits.openPartLoan(asset);
    const kitHolds: YoursKitPartHold[] = kits.partReservations(asset, today, null).map(row => ({
      kind: 'reservation', kit_id: row.asset_id, kit_name: kitName(row.asset_id), pickup_on: row.pickup_on, due_on: row.due_on,
    }));
    if (kitLoan) kitHolds.unshift({ kind: 'loan', kit_id: kitLoan.asset_id, kit_name: kitName(kitLoan.asset_id), due_on: kitLoan.due_on });
    return kitHolds;
  };
  // A separately listed part can still be held by a kit even after it changes parent.
  const deletionLending = (asset: Asset, today: string) => {
    const borrowers = new Map<string, Borrower>();
    const kit = (id: string) => {
      const item = id !== asset.id && work.readAsset(id);
      return item ? { kit: equipmentIdentity(item) } : {};
    };
    const loan = currentLoanOf(asset);
    const reservations = reservationsInRange(asset, today, null).map(row => ({
      ...pickupReservation(row, borrowers), ...kit(row.asset_id),
    }));
    return {
      asset: equipmentIdentity(asset), today, reservations,
      ...(loan && { loan: { ...describe(loan, borrowers), email: lookupBorrower(loan.borrower_id)?.email, ...kit(loan.asset_id) } }),
      blocks: (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[]).map(describeBlock),
      repair: repairs.inventoryState(asset).hold?.description, paused: !!openAssetLendingPause(db, asset),
    };
  };
  // Keep the replacement review bounded to current custody and unexpired bookings.
  const replacementLending = (asset: Asset, today: string) => {
    const borrowers = new Map<string, Borrower>();
    const loan = openAssetLoan(db, asset.id);
    const reservations = (reservationsForAsset.all(asset.id, today) as ReservationRow[])
      .filter(row => row.due_on >= today)
      .map(row => ({ id: row.id, pickup_on: row.pickup_on, due_on: row.due_on, revision: row.revision,
        borrower: describeBorrower(row.borrower_id, borrowers) }));
    const holds = partHolds(asset, today);
    return {
      ...(loan ? { loan: { id: loan.id, borrower: describeBorrower(loan.borrower_id, borrowers), due_on: loan.due_on } } : {}),
      ...(reservations.length ? { reservations } : {}),
      ...(holds.length ? { kit_holds: holds } : {}),
    };
  };
  // Count past loans too. A loan and return can leave every visible asset field unchanged.
  const loanCount = db.prepare<[string], { count: number }>('SELECT count(*) AS count FROM asset_loan WHERE asset_id=?');
  const lendRevision = (asset: Asset, count: number) =>
    digest([asset.id, asset.created_at, asset.name, asset.serial_number, asset.status, count]);
  const reviewDate = (asset: Asset, row: LoanRow, today: string, owner: string): YoursReturnDateReview => {
    const loan = describe(row, new Map());
    const windows: YoursReturnWindow[] = [];
    const unavailable_parts: string[] = [];
    const collect = (item: Asset) => {
      const asset_id = item.id;
      for (const block of activeBlocks.all(asset_id, item.created_at, today) as BlockRow[]) {
        windows.push({ asset_id, kind: 'block', from_on: block.from_on, through_on: block.through_on,
          ...(block.reason && { reason: block.reason }) });
      }
      for (const booking of reservationsForAsset.all(asset_id, today) as ReservationRow[]) {
        if (booking.due_on >= today) windows.push({ asset_id, kind: 'reservation',
          from_on: booking.pickup_on, through_on: booking.due_on });
      }
      for (const booking of kits.partReservations(item, today, null)) {
        windows.push({ asset_id, kind: 'reservation', from_on: booking.pickup_on, through_on: booking.due_on,
          reason: 'Reserved with ' + kitName(booking.asset_id) });
      }
    };
    collect(asset);
    // The checkout, not today's kit membership, determines which parts are out.
    for (const part of loan.included_parts ?? []) {
      const item = readPart(part);
      if (item) collect(item); else unavailable_parts.push(part.id);
    }
    windows.sort((a, b) => a.from_on.localeCompare(b.from_on) || a.through_on.localeCompare(b.through_on));
    const data = { today, asset: equipmentIdentity(asset), loan, borrower_email: lookupBorrower(row.borrower_id)?.email,
      windows, unavailable_parts };
    return { ...data, revision: digest([owner, row.due_revision, data]) };
  };
  const returnDates = createReturnDateStore(db, { digest, validLoanId, readAsset, byId, dayAt, review: reviewDate });
  const snapshot = (asset: Asset, today: string, reviewOwner?: string): YoursSnapshot['asset_loans'] => {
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
    const kitHolds = partHolds(asset, today);
    if (!rows.length && !canLend && !reservations.length && !blocks.length && !lending_pause && !kitHolds.length) return undefined;
    const borrowers = new Map<string, Borrower>();
    const history: YoursClosedAssetLoan[] = [];
    let current: YoursAssetLoan | null = null;
    let return_date_review: YoursReturnDateReview | undefined;
    let return_review: YoursKitReturnReview | undefined;
    for (const row of rows) {
      const loan = describe(row, borrowers);
      if (row.closed_at === null) {
        current = loan;
        if (reviewOwner !== undefined && asset.status === 'lent' && writable(asset))
          return_date_review = reviewDate(asset, row, today, reviewOwner);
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
    const can_lend = canLend && !paused && !underRepair && !kitHolds.some(hold => hold.kind === 'loan') && current === null;
    const address = current && lookupBorrower(current.borrower.contact_id)?.email;
    return { asset_id: asset.id, can_lend, current, history,
      ...(can_lend ? { lend_revision: lendRevision(asset, rows.length) } : {}),
      ...(address ? { current_borrower_email: address } : {}),
      ...(kitHolds.length ? { kit_holds: kitHolds } : {}),
      ...(return_date_review ? { return_date_review } : {}),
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
          return { ...pickupReservation(row, borrowers), ...(block ? { blocked_by: block.id } : {}), ...(part_conflict ? { part_conflict } : {}) };
        }),
      } } : {}),
      ...(canLend || blocks.length ? { lending_blocks: { today, can_block: canLend, entries: blocks,
        ...(currentBlock ? { current_loan_block_id: currentBlock.id } : {}) } } : {}),
      ...(current && asset.status === 'lent' && writable(asset) ? { can_change_return_date: true as const } : {}) };
  };
  const stoppedLoan = db.prepare<[string], { asset_id: string; asset_created_at: number }>(
    'SELECT asset_id,asset_created_at FROM asset_loan_stopped_request WHERE request_id=?');
  const stopLoan = db.prepare('INSERT INTO asset_loan_stopped_request(request_id,asset_id,asset_created_at) VALUES (?,?,?)');
  // Check and stop share the writer lock with lend. An absent row alone is never proof of failure.
  const resolveLoan = db.transaction((input: YoursLoanResolutionRequest) => {
    const asset = readAsset(input.id);
    if (asset.created_at !== input.asset_created_at || !validLoanId(input.request_id))
      throw new RpcError('resource_changed', 'Reopen the equipment to check this loan.', 409);
    const saved = byId(input.request_id);
    const stopped = stoppedLoan.get(input.request_id);
    if ((saved && saved.asset_id !== asset.id) ||
      (stopped && (stopped.asset_id !== asset.id || stopped.asset_created_at !== asset.created_at)))
      throw new AssetValidationError('This loan request belongs to different equipment.');
    if (saved) return saved.closed_at === null ? 'current' as const : 'closed' as const;
    if (!stopped) stopLoan.run(input.request_id, asset.id, asset.created_at);
    return 'stopped' as const;
  });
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
    if (stoppedLoan.get(command.request_id))
      throw new RpcError('resource_changed', 'This loan request was stopped. Review Lending before trying again.', 409);
    if (command.expected !== undefined) {
      const expected = command.expected;
      if (!expected || expected.revision !== lendRevision(before, loanCount.get(before.id)!.count))
        throw new RpcError('resource_changed', 'The equipment or its loan history changed. Review the current details.', 409);
      const person = lookupBorrower(command.borrower_id);
      if (!person || person.contact_id !== command.borrower_id || person.name !== expected.borrower_label ||
          (person.email ?? null) !== expected.borrower_email)
        throw new RpcError('resource_changed', 'The borrower changed. Choose the contact again.', 409);
    }
    if (!lendable(before)) throw new AssetValidationError('Choose an available asset to lend.');
    requireUnpaused(before);
    if (openAssetLoan(db, before.id)) throw new AssetValidationError('This asset is already lent. Record its return before lending it again.');
    const today = dayAt(now);
    requireFreeDates(before, today, loanEnd(today, dueOn));
    return recordLoan(before, { ...command, due_on: dueOn }, source, now);
  });
  const completeReturn = (asset: Asset, loan: LoanRow, source: AssetWriteSource, now: number): NonNullable<LoanChange> => {
    closeLoan(db, loan.id, 'returned', now);
    const after = work.writeAsset({ id: asset.id, source_id: asset.source_id, source, status: 'active' }, now);
    return { before: asset, after };
  };
  const reviewRepair = (asset: Asset, today: string, owner: string): YoursRepairReview | undefined => {
    if (!repairable(asset)) return;
    const current = currentLoanOf(asset);
    const parent = asset.belongs_to ? work.readAsset(asset.belongs_to) : undefined;
    const borrowers = new Map<string, Borrower>();
    const hold = repairs.page(asset, 0).active;
    const bookings = reservationsInRange(asset, today, null).flatMap(row => {
      const item = work.readAsset(row.asset_id);
      if (!item || !writable(item)) return [];
      const reservation = pickupReservation(row, borrowers);
      return [{ asset: equipmentIdentity(item), reservation, remaining: pickupIssues(item, row, reservation, today, asset.id) }];
    });
    const loan = current && { ...describe(current, borrowers), asset: equipmentIdentity(readAsset(current.asset_id)),
      email: lookupBorrower(current.borrower_id)?.email,
      can_return: current.asset_id === asset.id && !kits.loanParts(current.id) && !reviewReturn(asset, current, today) };
    const data = { asset: equipmentIdentity(asset), today, hold, bookings, loan, can_attach_photo: repairs.canAttachPhoto(),
      ...(parent && writable(parent) && { parent: equipmentIdentity(parent) }) };
    return { ...data, revision: digest([owner, data, asset.status, inventoryCustody(asset).movement]) };
  };
  const repairRequests = createRepairRequests(db, digest);
  const changeRepair = (input: YoursRepairSave | YoursRepairCheck, source: AssetWriteSource, now: number, owner: string) =>
    repairRequests.run<LoanChange>(input, owner, save => {
      const asset = repairAsset(save);
      const plan = reviewRepair(asset, dayAt(now), owner);
      if (!plan || plan.revision !== save.review_revision) throw repairChanged();
      if (save.mode === 'recheck') {
        if (!plan.hold || plan.hold.id !== save.hold_id || 'loan_id' in save || 'photo' in save) throw repairChanged();
        repairs.recheck(asset, { ...save, action: 'asset.repair.recheck' }, now);
        return { hold_id: save.hold_id };
      }
      if (plan.hold || 'hold_id' in save) throw repairChanged();
      if (save.mode === 'return' || save.mode === 'keep') {
        if (!plan.loan?.can_return || save.loan_id !== plan.loan.id) throw repairChanged();
      } else if (save.mode !== 'report' || plan.loan?.can_return || 'loan_id' in save) throw repairChanged();
      const hold_id = randomUUID();
      repairs.report(asset, { asset_id: asset.id, asset_created_at: asset.created_at, request_id: hold_id,
        description: save.note, photo: save.photo }, save.mode === 'return' ? save.loan_id : null, now);
      return { hold_id, change: save.mode === 'return' ? completeReturn(asset, byId(save.loan_id)!, source, now) : undefined };
    });
  // Rebuild this decision under the write lock. Parts added after lending have no
  // allocation row, but they still require the checked kit return.
  const singleReturn = (asset: Asset, loan: LoanRow) => !kits.loanParts(loan.id) && !listCurrentKitParts(work, asset.id).length;
  const returnPlan = (asset: Asset, today: string, owner: string): YoursReturnReview | undefined => {
    if (!lendable(asset) || asset.status !== 'lent' || asset.pending_write) return;
    const loan = openAssetLoan(db, asset.id);
    if (!loan || !singleReturn(asset, loan)) return;
    const borrowers = new Map<string, Borrower>();
    const outgoing = describe(loan, borrowers);
    const outgoing_email = lookupBorrower(loan.borrower_id)?.email;
    const next = reviewReservations.get({ asset_id: asset.id, start: today, end: null }) as ReservationRow | undefined;
    const reservation = next && pickupReservation(next, borrowers);
    const pause = pauseIssue(asset, true);
    const issues = next && reservation ? equipmentIssues(asset, next, reservation, today,
      !reservation.borrower.name ? 'The reserved contact is no longer on file.' : reservationIssue(asset, today, next.due_on, next.id)) : [];
    const blocks = (activeBlocks.all(asset.id, asset.created_at, today) as BlockRow[])
      .filter(row => row.from_on <= today || next && row.from_on <= next.due_on && row.through_on >= next.pickup_on);
    for (const block of blocks) {
      if (block.from_on <= today && (!next || block.through_on < next.pickup_on)) {
        issues.push({ asset_id: asset.id, from_on: block.from_on, through_on: block.through_on, reason: block.reason || 'Lending blocked' });
      }
    }
    const can_transfer = !!next && readyForPickup(next, today) && !pause && !issues.length
      && reservation?.borrower.contact_id !== outgoing.borrower.contact_id;
    const plan = { asset: equipmentIdentity(asset), today, outgoing, outgoing_email, reservation, issues, pause, can_transfer,
      can_report: !repairs.held(asset) };
    return { ...plan, revision: digest([owner, loan, next, blocks, inventoryCustody(asset), plan]) };
  };
  const returns = createReturnRequests(db, digest, validLoanId);
  const changeReturn = (input: YoursReturnSave | YoursReturnCheck, source: AssetWriteSource, now: number, owner: string) => {
    const result = returns<LoanChange>(input, owner, now, save => {
      const asset = work.readAsset(save.id);
      const plan = asset && asset.created_at === save.asset_created_at && returnPlan(asset, dayAt(now), owner);
      if (!asset || !plan || plan.outgoing.id !== save.loan_id || plan.revision !== save.review_revision) throw returnChanged();
      return completeReturn(asset, byId(save.loan_id)!, source, now);
    });
    // Resolve the contact at read time. The durable receipt contains no contact details.
    const receipt = result.resolution;
    if (receipt.state === 'saved') {
      const loan = byId(receipt.loan_id);
      if (loan?.asset_id === input.id && loan.closed_at === receipt.returned_at)
        receipt.borrower_email = lookupBorrower(loan.borrower_id)?.email;
    }
    return result;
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
      if (kits.loanParts(loan.id) || loan.closed_at === null && listCurrentKitParts(work, before.id).length) {
        throw new AssetValidationError('Check the kit’s parts as you record its return and damage.');
      }
      const target = repairAsset(command.repair);
      if (target.id !== before.id) throw new AssetValidationError('Report damage to the item being returned.');
      repairs.report(target, command.repair, loan.id, now, loan.closed_at !== null);
    }
    if (loan.outcome === 'returned') return;
    if (kits.loanParts(loan.id)) throw new AssetValidationError('Check the booked parts when recording this kit’s return.');
    if (listCurrentKitParts(work, before.id).length) throw new AssetValidationError('Check the kit’s parts before recording the return.');
    return completeReturn(before, loan, source, now);
  });
  const recordCheckedReturn = (command: YoursCheckedKitReturn, source: AssetWriteSource, now: number, user = ''):
  { change?: LoanChange; paused: boolean; check: AssetContentsCheck } => commitLocalTransaction(db, () => {
    if (!validLoanId(command.loan_id) || !validLoanId(command.request_id) || typeof command.review_revision !== 'string'
      || !/^[a-f0-9]{64}$/u.test(command.review_revision) || !Array.isArray(command.findings)) {
      throw new AssetValidationError('Review the loan and check the kit’s parts before returning it.');
    }
    const asset = typeof command.id === 'string' ? work.readAsset(command.id) : null;
    const loan = byId(command.loan_id);
    if (!asset || asset.deleted_at != null || !loan || loan.asset_id !== asset.id || !contents) throw returnChanged();
    const requestHash = digest([asset.id, asset.created_at, loan.id, command.request_id, command.review_revision, command.findings,
      ...(command.repair === undefined ? [] : [command.repair]), ...(command.reviewed_repair ? [command.reviewed_repair] : [])]);
    const prior = checkedReturnByLoan.get(loan.id) as CheckedReturnRow | undefined;
    if (prior) {
      if (prior.asset_created_at !== asset.created_at) throw returnChanged();
      if (prior.request_hash !== requestHash) {
        throw new RpcError('conflict', 'This loan already has a saved return check.', 409);
      }
      const check = contents.get(asset, command.request_id, user);
      if (!check) throw returnChanged();
      return { paused: !!prior.paused, check };
    }
    const today = dayAt(now);
    const review = reviewReturn(asset, loan, today);
    if (!review || review.revision !== command.review_revision) throw returnChanged();
    if (contents.get(asset, command.request_id)) {
      throw new RpcError('conflict', 'This check ID has already been used. Open the return again.', 409);
    }
    const damage = command.repair;
    const target = damage && repairAsset(damage);
    if (target && (!review.repair_targets?.some(part => part.id === target.id && part.created_at === target.created_at) ||
      (target.id !== asset.id && !command.findings.some(part => part?.part_id === target.id && part.outcome === 'found')))) {
      throw new AssetValidationError('Report damage to the kit or to a part marked Found in this return.');
    }
    const confirmed = command.reviewed_repair;
    if (confirmed && (!target || confirmed.id !== target.id || confirmed.created_at !== target.created_at
      || confirmed.name !== target.name || confirmed.serial_number !== target.serial_number)) throw returnChanged();
    const check = contents.save({ asset_id: asset.id, expected_revision: review.contents.revision,
      request_id: command.request_id, findings: command.findings }, now, kits.loanParts(loan.id), user, {
        loan_id: loan.id, lending_paused: !!review.lending_paused || command.findings.some(part => part?.outcome === 'missing'),
        ...(target && { repair: { ...assetIdentity(target), ...(target.serial_number && { serial_number: target.serial_number }) } }),
      });
    if (target && damage) repairs.report(target, damage, loan.id, now);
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
    return { change, paused: missing.length > 0, check };
  });
  // Resolve and write take the same SQLite write lock. A request still in transit
  // cannot acquire a hold after we tell the owner it is safe to start again.
  const stopped = db.prepare('SELECT 1 FROM asset_reservation_stopped_request WHERE request_id=?');
  const stopRequest = db.prepare('INSERT INTO asset_reservation_stopped_request(request_id, asset_id) VALUES (?, ?) ON CONFLICT DO NOTHING');
  const requireLiveRequest = (id: string) => {
    if (!validLoanId(id)) throw new AssetValidationError('A stable reservation request is required.');
    if (stopped.get(id)) throw new RpcError('resource_changed', 'This reservation request was stopped. Review the current booking.', 409);
  };
  const resolveReservation = db.transaction((input: YoursReservationResolutionRequest, now: number): YoursReservationResolution => {
    const asset = readAsset(input.id);
    if (asset.created_at !== input.asset_created_at)
      throw new RpcError('resource_changed', 'The asset changed. Reopen it to check its reservations.', 409);
    if (!validLoanId(input.request_id) || (input.reservation_id !== undefined && !validLoanId(input.reservation_id)))
      throw new AssetValidationError('Choose a reservation request to check.');
    const row = reservationById.get(input.reservation_id ?? input.request_id) as ReservationRow | undefined;
    if (!row || input.reservation_id !== undefined) stopRequest.run(input.request_id, asset.id);
    if (!row) return { state: 'stopped' };
    const reservation = describeReservation(row, new Map());
    if (row.state === 'reserved' && row.asset_id !== asset.id) {
      return { state: 'moved', asset: assetIdentity(readAsset(row.asset_id)), reservation };
    }
    if (row.state === 'reserved' && input.proposed_dates) {
      // Judge the draft against the parts this booking actually holds. The kit
      // may have gained or lost members since pickup was first arranged.
      const today = dayAt(now);
      const dates = input.proposed_dates;
      try {
        const check = assessReservation(asset, dates, today, row);
        const unavailable = check.status === 'blocked' ? check.reason : reservationPartsIssue(row, dates, today);
        if (unavailable) return { state: 'reserved', reservation, unavailable };
      } catch (error) {
        if (!(error instanceof AssetValidationError)) throw error;
        return { state: 'reserved', reservation, unavailable: error.message };
      }
    }
    return { state: row.state, reservation };
  });
  const reserve = db.transaction((command: Extract<YoursCommand, { action: 'asset.reserve' }>, now: number): void => {
    const asset = readAsset(command.id);
    if (command.expected_asset_created_at !== undefined && command.expected_asset_created_at !== asset.created_at)
      throw new AssetValidationError('This asset changed. Refresh to check lending dates again.');
    requireLiveRequest(command.request_id);
    const kitRevision = command.kit_review_revision;
    if (kitRevision !== undefined && (typeof kitRevision !== 'string' || !/^[a-f0-9]{64}$/u.test(kitRevision)))
      throw new AssetValidationError('Review the kit parts before reserving them.');
    const borrower = requireBorrower(command.borrower_id);
    const existing = reservationById.get(command.request_id) as ReservationRow | undefined;
    if (existing) {
      if (existing.asset_id !== asset.id || !reservationMatches(existing, command, borrower)
        || kits.reservationRevision(existing.id) !== kitRevision)
        throw new AssetValidationError('This reservation request has already been used.');
      if (existing.state !== 'reserved') throw new RpcError('resource_changed', existing.state === 'cancelled'
        ? 'This reservation was cancelled.' : 'This reservation was checked out.', 409);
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
    if (command.request_id !== undefined) requireLiveRequest(command.request_id);
    if (command.expected_asset_created_at !== undefined && asset.created_at !== command.expected_asset_created_at)
      throw new RpcError('resource_changed', 'The asset changed. Reopen it to check its reservations.', 409);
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
  const moveContext = (original: Asset, row: ReservationRow, today: string) => {
    if (row.due_on < today) throw new RpcError('resource_changed', 'This reservation’s dates have passed.', 409);
    // A missed pickup keeps its dates. Only the remaining days have to be free.
    const dates = { pickup_on: row.pickup_on < today ? today : row.pickup_on, due_on: row.due_on };
    const review = { source: equipmentIdentity(original), reservation: describeReservation(row, new Map()), today,
      source_issue: pauseIssue(original, true) ?? lendingBlockIssue(original, dates.pickup_on, dates.due_on),
      keep_issue: reservationPartsIssue(row, dates, today, 'move') };
    return { dates, review, basis: digest(review) };
  };
  const destination = (target: Asset, availability: YoursAssetLendingAvailability,
    { dates, review, basis }: ReturnType<typeof moveContext>): YoursMoveDestination => {
    const asset = equipmentIdentity(target);
    const parts = listCurrentKitParts(work, target.id).map(part =>
      ({ ...equipmentIdentity(part), availability: assessReservation(part, dates, review.today) }));
    return { asset, availability, parts, revision: digest([basis, asset, availability, parts]) };
  };
  const reviewMove = db.transaction((input: YoursReservationMoveReviewRequest, now: number): YoursReservationMoveReview => {
    const original = readAsset(input?.id);
    const row = readReservation(input);
    requireUnchangedReservation(row, input.expected_revision);
    if (original.created_at !== input.asset_created_at) throw reservationMoveChanged();
    const { offset = 0, search = '' } = input;
    if (typeof search !== 'string' || search.length > 256 || !Number.isSafeInteger(offset) || offset < 0)
      throw new AssetValidationError('Check the search and try again.');
    const term = search.trim().toLowerCase();
    const matches = (item: Asset) => [item.name, item.serial_number, item.id].some(value => value?.toLowerCase().includes(term));
    const context = moveContext(original, row, dayAt(now));
    const excluded = new Set([original.id, ...(context.review.reservation.included_parts ?? []).map(part => part.id)]);
    const candidates: { asset: Asset; availability: YoursAssetLendingAvailability }[] = [];
    for (let start = 0; ; start += 200) {
      const batch = work.listAssets({ asset_class: { id: PURSUIT_CLASS_ID, match: 'except' }, limit: 200, offset: start });
      for (const asset of batch) {
        if (excluded.has(asset.id) || !lendingCandidate(asset)) continue;
        if (term && !matches(asset) && !listCurrentKitParts(work, asset.id).some(matches)) continue;
        candidates.push({ asset, availability: assessReservation(asset, context.dates, context.review.today) });
      }
      if (batch.length < 200) break;
    }
    const order = { available: 0, due_back: 1, blocked: 2 };
    // A part serial should lead a kit borrower to the kit before its individual part.
    const rank = ({ asset, availability }: typeof candidates[number]) =>
      (context.review.reservation.included_parts?.length && asset.belongs_to && asset.retirement === 'part' ? 3 : 0)
      + order[availability.status];
    candidates.sort((a, b) => rank(a) - rank(b));
    const choices = candidates.slice(offset, offset + 24).map(({ asset, availability }) => destination(asset, availability, context));
    return { ...context.review, total: candidates.length, choices };
  });

  type MoveRecord = { reservation_id: string; moved_revision: number; destination: YoursKitReservationPart; request_hash: string };
  const findAttempt = db.prepare<[string], { result: string | null }>('SELECT result FROM asset_reservation_move_check WHERE operation=?');
  const recordAttempt = db.prepare('INSERT INTO asset_reservation_move_check(operation,result) VALUES (?,?)');
  const currentMove = (request_id: string, record: MoveRecord): YoursReservationMoveResolution => {
    const { destination, moved_revision, reservation_id } = record;
    const row = reservationById.get(reservation_id) as ReservationRow | undefined;
    const asset = row && work.readAsset(row.asset_id);
    if (!row || !asset || !writable(asset) || row.revision < moved_revision)
      return { request_id, state: 'unavailable', destination };
    return { request_id, state: row.state, destination, moved_revision,
      asset: equipmentIdentity(asset), reservation: describeReservation(row, new Map()) };
  };
  // The stop and the write take the same immediate lock. Whichever arrives first wins.
  const resolveMove = db.transaction((request_id: string, owner: string): YoursReservationMoveResolution => {
    if (!validLoanId(request_id)) throw new AssetValidationError('Choose a move to check.');
    const operation = digest([owner, request_id]);
    const prior = findAttempt.get(operation);
    if (prior?.result) return currentMove(request_id, JSON.parse(prior.result));
    if (!prior) recordAttempt.run(operation, null);
    return { request_id, state: 'stopped' };
  });

  const moveReservation = db.transaction((command: YoursAssetReservationMove, now: number, owner: string,
    requireReview = false): YoursReservationMoveResolution | undefined => {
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
    const reviewed = command.review_revision !== undefined;
    if ((requireReview || reviewed || command.parts_action !== undefined) &&
      (!reviewed || command.replacement_kit_revision !== undefined || !command.parts_action))
      throw new RpcError('resource_changed', 'Reload the webclient and review the reservation before moving it.', 409);
    const requestHash = digest([command.reservation_id, command.expected_revision, command.id, command.asset_created_at,
      command.target_asset_id, command.target_asset_created_at,
      ...(reviewed ? [command.review_revision, command.parts_action] : []),
      ...(command.replacement_kit_revision === undefined ? [] : [command.replacement_kit_revision])]);
    const operation = digest([owner, command.request_id]);
    const attempt = findAttempt.get(operation);
    if (attempt) {
      if (!attempt.result) throw new RpcError('resource_changed', 'This move request was stopped.', 409);
      const record: MoveRecord = JSON.parse(attempt.result);
      if (record.request_hash !== requestHash) throw reservationMoveChanged();
      return currentMove(command.request_id, record);
    }
    const prior = reservationMoveByRequest.get(command.request_id);
    if (prior) {
      if (reviewed || prior.request_hash !== requestHash) throw reservationMoveChanged();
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
    const context = moveContext(original, reservation, today);
    const { dates, review } = context;
    const booked = review.reservation.included_parts;
    if (booked?.some(part => part.id === target.id))
      throw new AssetValidationError('Choose a destination outside the booked parts.');
    const availability = assessReservation(target, dates, today);
    if (availability.status === 'blocked') throw new RpcError('conflict', availability.reason, 409);
    if (reviewed) {
      const action = command.parts_action;
      const valid = booked?.length ? action === 'keep' || action === 'replace' : action === 'none';
      if (!valid || destination(target, availability, context).revision !== command.review_revision)
        throw new RpcError('resource_changed', 'The equipment, dates or borrower changed. Review the move again.', 409);
    }
    const replace = command.parts_action === 'replace' || command.replacement_kit_revision !== undefined;
    const replacement = replace ? kitReservationPlan(target, dates, today) : undefined;
    if (replace) {
      if (!kits.reservationRevision(reservation.id) || !replacement || (!reviewed && replacement.revision !== command.replacement_kit_revision)) {
        throw new RpcError('conflict', 'The replacement kit or its availability changed. Review its parts again.', 409);
      }
      const blockedPart = replacement.parts.find(part => part.availability.status === 'blocked');
      if (blockedPart) throw new RpcError('conflict', `${blockedPart.name} is unavailable for this reservation.`, 409);
    } else if (review.keep_issue) {
      throw new RpcError('conflict', review.keep_issue, 409);
    }
    const changed = updateReservationAsset.run(target.id, reservation.id, original.id, reservation.revision);
    if (changed.changes !== 1) throw reservationMoveChanged();
    if (replacement) kits.replace(reservation.id, replacement.revision, replacement.parts);
    recordReservationMove.run(command.request_id, reservation.id, requestHash);
    if (!reviewed) return;
    const record = { reservation_id: reservation.id, destination: equipmentIdentity(target),
      moved_revision: reservation.revision + 1, request_hash: requestHash };
    recordAttempt.run(operation, JSON.stringify(record));
    return currentMove(command.request_id, record);
  });
  const finishReservation = db.prepare('UPDATE asset_loan_reservation SET state=?, revision=revision+1 WHERE id=?');
  const cancelReservation = db.transaction((command: Extract<YoursCommand, { action: 'asset.reservation.cancel' }>): void => {
    readAsset(command.id);
    const row = readReservation(command);
    if (row.state === 'cancelled' && row.revision === command.expected_revision + 1) return;
    requireUnchangedReservation(row, command.expected_revision);
    finishReservation.run('cancelled', row.id);
  });
  const checkoutReservation = (command: YoursPickup, source: AssetWriteSource, now: number, owner?: string):
    { change?: LoanChange; resolution?: YoursPickupResolution } => {
    const reviewed = owner !== undefined || command.request_id !== undefined || command.review_revision !== undefined;
    const apply = () => {
      const asset = readAsset(command.id);
      if (command.asset_created_at !== undefined && asset.created_at !== command.asset_created_at)
        throw new RpcError('resource_changed', 'The equipment changed. Review this pickup again.', 409);
      const row = readReservation(command);
      requireUnchangedReservation(row, command.expected_revision);
      const today = dayAt(now);
      if (reviewed) {
        const plan = pickupPlan(asset, row, today, owner ?? 'local');
        if (plan.revision !== command.review_revision)
          throw new RpcError('resource_changed', 'The pickup changed. Review the borrower, equipment and dates again.', 409);
        if (plan.issues.length) throw new AssetValidationError(plan.issues[0]!.reason);
      }
      if (!readyForPickup(row, today)) throw new AssetValidationError('Change the reservation dates to include today before checking out.');
      const issue = pickupIssue(asset, row, today);
      if (issue) throw new AssetValidationError(issue);
      const loan_id = randomUUID();
      const change = recordLoan(asset, { request_id: loan_id, borrower_id: row.borrower_id, due_on: row.due_on }, source, now);
      kits.checkout(row.id, loan_id);
      finishReservation.run('checked_out', row.id);
      return { change, loan_id };
    };
    if (reviewed) return pickupRequests.commit(command, owner ?? 'local', apply);
    return commitLocalTransaction(db, () => {
      const row = readReservation(command);
      if (row.state === 'checked_out' && row.revision === command.expected_revision + 1) return {};
      return apply();
    });
  };
  const transferReservation = (command: YoursAssetLoanTransfer, source: AssetWriteSource, now: number, owner: string) => {
    if (!validLoanId(command.request_id) || !validLoanId(command.loan_id) || !validLoanId(command.reservation_id)
      || !validRevision(command.expected_revision) || typeof command.review_revision !== 'string' || !/^[a-f0-9]{64}$/u.test(command.review_revision)) {
      throw new AssetValidationError('Review the current loan and the next reservation before transferring it.');
    }
    if (!Array.isArray(command.confirmed_parts))
      throw new RpcError('resource_changed', 'Reload the webclient to confirm the equipment before transferring.', 409);
    return pickupRequests.commit(command, owner, requestHash => {
      const asset = readAsset(command.id);
      if (byId(command.request_id)) throw transferChanged();
      const { loan, next, review } = transferPlan(asset, command, dayAt(now), owner);
      if (next.revision !== command.expected_revision || review.revision !== command.review_revision) throw transferChanged();
      if (review.unavailable) throw new AssetValidationError(review.unavailable);
      const parts = review.reservation.included_parts ?? [];
      if (parts.length !== command.confirmed_parts.length || parts.some((part, i) => part.id !== command.confirmed_parts[i]))
        throw new AssetValidationError('Confirm each booked part that is going with the equipment.');
      closeLoan(db, loan.id, 'returned', now);
      const change = recordLoan(asset, { request_id: command.request_id, borrower_id: next.borrower_id, due_on: next.due_on }, source, now);
      kits.checkout(next.id, command.request_id);
      finishReservation.run('checked_out', next.id);
      recordTransfer.run(command.request_id, loan.id, next.id, asset.created_at, requestHash);
      return { change, loan_id: command.request_id };
    });
  };
  return { snapshot, equipmentIdentity, deletionLending, replacementLending, partHolds, openForAssets, inventoryCustody, repairSnapshot, reportRepair, recheckRepair: recheckRepair.immediate,
    reservationAvailability: (asset: Asset, dates: ReservationDates, today: string) =>
      lendingCandidate(asset) ? assessReservation(asset, dates, today) : undefined,
    lend: lend.immediate, resolveLoan: resolveLoan.immediate, changeReturnDate: returnDates.change, resolveReturnDate: returnDates.resolve, recordReturn,
    resolveReservation: resolveReservation.immediate,
    reserve: reserve.immediate, editReservation: editReservation.immediate, moveReservation: moveReservation.immediate,
    cancelReservation: cancelReservation.immediate,
    changeReturn, returnPlan, changeRepair, reviewRepair, checkoutReservation, reviewPickup, resolvePickup: pickupRequests.resolve, recordCheckedReturn,
    reviewMove: reviewMove.deferred, resolveMove: resolveMove.immediate,
    reviewKitReservation: reviewKitReservation.deferred,
    reviewTransfer: reviewTransfer.deferred, transferReservation,
    reviewBlock: reviewBlock.deferred, saveBlock: commitBlock.immediate, clearBlock: commitBlock.immediate, resolveBlock: resolveBlock.immediate,
    reviewPause: reviewPause.deferred, savePause: savePause.immediate, resume: resume.immediate,
    hasUpcomingReservations: (asset: Asset, today: string) =>
      !!conflict(asset.id, today, null) || kits.partReservations(asset, today, null).length > 0,
    hasOpenKitLoan: (asset: Asset) => kits.openPartLoan(asset) !== undefined,
    /** 2026-12-25 — a thing that is out, as Chat needs it to record that it came back. `undefined`: it is not lent. */
    lentOut: (asset: Asset): LentOut | undefined => {
      const own = openAssetLoan(db, asset.id);
      if (own) return { loan_id: own.id, borrower: findBorrower(own.borrower_id)?.name ?? null, ...(singleReturn(asset, own) ? {} : { parts: true as const }) };
      const kit = kits.openPartLoan(asset);
      const loan = kit && byId(kit.id);
      return loan ? { kit: kitName(loan.asset_id), borrower: findBorrower(loan.borrower_id)?.name ?? null } : asset.status === 'lent' ? { borrower: null } : undefined;
    } };
};
