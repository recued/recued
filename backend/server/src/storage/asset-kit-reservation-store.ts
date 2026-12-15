import type Database from 'better-sqlite3';
import type { Asset, YoursKitReservationPart } from '@recued/contracts';

export const ensureAssetKitReservationSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_kit_reservation (
      reservation_id TEXT PRIMARY KEY REFERENCES asset_loan_reservation(id) ON DELETE CASCADE,
      review_revision TEXT NOT NULL,
      loan_id TEXT UNIQUE REFERENCES asset_loan(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS asset_kit_reservation_part (
      reservation_id TEXT NOT NULL REFERENCES asset_kit_reservation(reservation_id) ON DELETE CASCADE,
      part_id TEXT NOT NULL,
      part_created_at INTEGER NOT NULL,
      part_name TEXT NOT NULL,
      PRIMARY KEY (reservation_id, part_id)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_asset_kit_part_hold
      ON asset_kit_reservation_part(part_id, part_created_at, reservation_id);
  `);
};

type PartIdentity = Pick<Asset, 'id' | 'created_at'>;
interface KitPartReservation {
  id: string;
  asset_id: string;
  borrower_id: string;
  pickup_on: string;
  due_on: string;
  revision: number;
  state: 'reserved';
}
interface KitPartLoan {
  id: string;
  asset_id: string;
  due_on: string | null;
}

/** A booked part stays attached to a single reservation. Checkout moves its
 * occupancy onto that reservation's real loan and closing the loan releases it. */
export const createAssetKitReservationStore = (db: Database.Database) => {
  const saveKit = db.prepare('INSERT INTO asset_kit_reservation(reservation_id, review_revision) VALUES (?,?)');
  const savePart = db.prepare(`INSERT INTO asset_kit_reservation_part
    (reservation_id, part_id, part_created_at, part_name) VALUES (?,?,?,?)`);
  const getKit = db.prepare<[string], { review_revision: string }>(
    'SELECT review_revision FROM asset_kit_reservation WHERE reservation_id=?',
  );
  const getParts = db.prepare<[string], YoursKitReservationPart>(`SELECT part_id AS id, part_created_at AS created_at, part_name AS name
    FROM asset_kit_reservation_part WHERE reservation_id=? ORDER BY part_id`);
  const getByLoan = db.prepare<[string], { reservation_id: string }>(
    'SELECT reservation_id FROM asset_kit_reservation WHERE loan_id=?',
  );
  const partsReservations = db.prepare<{
    asset_id: string; created_at: number; start: string; end: string | null; except: string | null;
  }, KitPartReservation>(`
    SELECT r.* FROM asset_kit_reservation_part p JOIN asset_loan_reservation r ON r.id=p.reservation_id
    WHERE p.part_id=@asset_id AND p.part_created_at=@created_at AND r.state='reserved' AND r.id IS NOT @except
      AND r.due_on>=@start AND (@end IS NULL OR r.pickup_on<=@end)
    ORDER BY r.pickup_on, r.id`);
  const partLoan = db.prepare<[string, number], KitPartLoan>(`
    SELECT loan.id, loan.asset_id, loan.due_on FROM asset_kit_reservation_part part
    JOIN asset_kit_reservation kit ON kit.reservation_id=part.reservation_id
    JOIN asset_loan loan ON loan.id=kit.loan_id
    WHERE part.part_id=? AND part.part_created_at=? AND loan.closed_at IS NULL
    LIMIT 1`);
  const latestClosedPartLoan = db.prepare<[string, number], { id: string; closed_at: number }>(`
    SELECT loan.id, loan.closed_at FROM asset_kit_reservation_part part
    JOIN asset_kit_reservation kit ON kit.reservation_id=part.reservation_id
    JOIN asset_loan loan ON loan.id=kit.loan_id
    WHERE part.part_id=? AND part.part_created_at=? AND loan.closed_at IS NOT NULL
    ORDER BY loan.closed_at DESC, loan.id DESC LIMIT 1`);
  const checkout = db.prepare('UPDATE asset_kit_reservation SET loan_id=? WHERE reservation_id=? AND loan_id IS NULL');

  const save = (id: string, revision: string, parts: readonly YoursKitReservationPart[]): void => {
    saveKit.run(id, revision);
    for (const part of parts) savePart.run(id, part.id, part.created_at, part.name);
  };
  const removeReserved = db.prepare('DELETE FROM asset_kit_reservation WHERE reservation_id=? AND loan_id IS NULL');
  return {
    save,
    replace(id: string, revision: string, parts: readonly YoursKitReservationPart[]): void {
      if (removeReserved.run(id).changes !== 1) throw new Error('Replacement requires a kit reservation awaiting checkout.');
      save(id, revision, parts);
    },
    reservationRevision: (id: string) => getKit.get(id)?.review_revision,
    reservationParts: (id: string) => getKit.get(id) ? getParts.all(id) : undefined,
    loanParts(id: string): YoursKitReservationPart[] | undefined {
      const kit = getByLoan.get(id);
      return kit && getParts.all(kit.reservation_id);
    },
    partReservations(part: PartIdentity, start: string, end: string | null, except: string | null = null) {
      return partsReservations.all({ asset_id: part.id, created_at: part.created_at, start, end, except });
    },
    openPartLoan: (part: PartIdentity) => partLoan.get(part.id, part.created_at),
    latestClosedPartLoan: (part: PartIdentity) => latestClosedPartLoan.get(part.id, part.created_at),
    checkout: (reservationId: string, loanId: string) => { checkout.run(loanId, reservationId); },
  };
};
