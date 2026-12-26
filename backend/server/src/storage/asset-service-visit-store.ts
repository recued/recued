import type Database from 'better-sqlite3';
import type { AssetOdometer, YoursAssetServiceCost, YoursAssetServiceVisit, YoursServiceAppointmentRef } from '@recued/contracts';

export const ensureAssetServiceVisitSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS asset_service_visit (
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      serviced_on TEXT NOT NULL,
      work_performed TEXT NOT NULL,
      recorded_at INTEGER NOT NULL,
      request_digest TEXT NOT NULL,
      receipt_id TEXT,
      receipt_name TEXT,
      advanced INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      cost_json TEXT,
      odometer_json TEXT,
      PRIMARY KEY (asset_id, id),
      CHECK ((receipt_id IS NULL) = (receipt_name IS NULL))
    );
    CREATE INDEX IF NOT EXISTS idx_asset_service_visit_history
      ON asset_service_visit (asset_id, serviced_on DESC, recorded_at DESC, id DESC);
    CREATE TABLE IF NOT EXISTS asset_service_visit_correction (
      asset_id TEXT NOT NULL,
      visit_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      request_id TEXT NOT NULL,
      request_digest TEXT NOT NULL,
      corrected_at INTEGER NOT NULL,
      serviced_on TEXT NOT NULL,
      work_performed TEXT NOT NULL,
      anchor_visit_id TEXT,
      cost_json TEXT,
      odometer_json TEXT,
      PRIMARY KEY (asset_id, visit_id, revision),
      UNIQUE (asset_id, request_id),
      FOREIGN KEY (asset_id, visit_id) REFERENCES asset_service_visit(asset_id, id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS asset_service_appointment (
      asset_id TEXT NOT NULL REFERENCES data_asset(id) ON DELETE CASCADE,
      rule_id TEXT NOT NULL,
      cycle TEXT NOT NULL,
      revision TEXT NOT NULL,
      event_ref TEXT,
      PRIMARY KEY (asset_id, rule_id)
    );
  `);
  const columns = db.prepare('PRAGMA table_info(asset_service_visit)').all() as { name: string }[];
  if (!columns.some(column => column.name === 'revision')) db.exec('ALTER TABLE asset_service_visit ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  if (!columns.some(column => column.name === 'cost_json')) db.exec('ALTER TABLE asset_service_visit ADD COLUMN cost_json TEXT');
  if (!columns.some(column => column.name === 'odometer_json')) db.exec('ALTER TABLE asset_service_visit ADD COLUMN odometer_json TEXT');
  const correctionColumns = db.prepare('PRAGMA table_info(asset_service_visit_correction)').all() as { name: string }[];
  if (!correctionColumns.some(column => column.name === 'cost_json')) db.exec('ALTER TABLE asset_service_visit_correction ADD COLUMN cost_json TEXT');
  if (!correctionColumns.some(column => column.name === 'odometer_json')) db.exec('ALTER TABLE asset_service_visit_correction ADD COLUMN odometer_json TEXT');
};

type VisitRow = {
  id: string;
  serviced_on: string;
  work_performed: string;
  request_digest: string;
  receipt_id: string | null;
  receipt_name: string | null;
  advanced: number;
  revision: number;
  cost_json: string | null;
  odometer_json: string | null;
};

type CorrectionRow = {
  corrected_at: number;
  serviced_on: string;
  work_performed: string;
  request_digest: string;
  anchor_visit_id: string | null;
};

/** An asset's recorded services: the newest visits, how many there are, and over all of them what they cost per
 *  currency and how many have no cost recorded. */
export interface AssetServices {
  visits: YoursAssetServiceVisit[];
  recorded: number;
  totals: YoursAssetServiceCost[];
  missing_count: number;
}

const PAGE_SIZE = 20;
const readCost = (json: string | null): YoursAssetServiceCost | null => json === null ? null : JSON.parse(json) as YoursAssetServiceCost;
const readOdometer = (json: string | null): AssetOdometer | null => json === null ? null : JSON.parse(json) as AssetOdometer;

const historySelect = `SELECT v.*, c.corrected_at, c.serviced_on AS previous_date,
    c.work_performed AS previous_work, c.cost_json AS previous_cost, c.odometer_json AS previous_odometer
  FROM asset_service_visit v LEFT JOIN asset_service_visit_correction c
    ON c.asset_id=v.asset_id AND c.visit_id=v.id AND c.revision=v.revision`;
type HistoryRow = VisitRow & {
  corrected_at: number | null; previous_date: string | null; previous_work: string | null; previous_cost: string | null;
  previous_odometer: string | null;
};
const historyVisit = ({ id, serviced_on, work_performed, receipt_id, receipt_name,
  revision, cost_json, odometer_json, corrected_at, previous_date, previous_work, previous_cost, previous_odometer }: HistoryRow): YoursAssetServiceVisit => {
  const cost = readCost(cost_json);
  const previousCost = readCost(previous_cost);
  const odometer = readOdometer(odometer_json);
  const previousOdometer = readOdometer(previous_odometer);
  return {
    id, serviced_on, work_performed, revision,
    ...(receipt_id && receipt_name ? { receipt: { file_id: receipt_id, filename: receipt_name } } : {}),
    ...(cost ? { cost } : {}),
    ...(odometer ? { odometer } : {}),
    ...(corrected_at !== null && previous_date !== null && previous_work !== null ? { last_correction: {
      corrected_at, serviced_on: previous_date, work_performed: previous_work, ...(previousCost ? { cost: previousCost } : {}),
      ...(previousOdometer ? { odometer: previousOdometer } : {}),
    } } : {}),
  };
};

export const createAssetServiceVisitStore = (db: Database.Database) => ({
  appointment(assetId: string, ruleId: string, cycle: string): { revision: string; event: YoursServiceAppointmentRef | null } | undefined {
    const row = db.prepare('SELECT revision, event_ref FROM asset_service_appointment WHERE asset_id=? AND rule_id=? AND cycle=?')
      .get(assetId, ruleId, cycle) as { revision: string; event_ref: string | null } | undefined;
    if (row) return { revision: row.revision, event: row.event_ref === null ? null : JSON.parse(row.event_ref) as YoursServiceAppointmentRef };
  },
  setAppointment(assetId: string, ruleId: string, cycle: string, revision: string, event: YoursServiceAppointmentRef | null): void {
    db.prepare(`INSERT INTO asset_service_appointment(asset_id,rule_id,cycle,revision,event_ref) VALUES(?,?,?,?,?)
      ON CONFLICT(asset_id,rule_id) DO UPDATE SET cycle=excluded.cycle, revision=excluded.revision, event_ref=excluded.event_ref`)
      .run(assetId, ruleId, cycle, revision, event === null ? null : JSON.stringify(event));
  },
  clearAppointments: (assetId: string) => db.prepare('DELETE FROM asset_service_appointment WHERE asset_id=?').run(assetId),
  get(assetId: string, id: string) {
    const row = db.prepare('SELECT * FROM asset_service_visit WHERE asset_id=? AND id=?').get(assetId, id) as VisitRow | undefined;
    if (row) {
      const { cost_json, odometer_json, ...visit } = row;
      return { ...visit, cost: readCost(cost_json), odometer: readOdometer(odometer_json) };
    }
  },
  latestDate: (assetId: string) => (db.prepare('SELECT MAX(serviced_on) AS day FROM asset_service_visit WHERE asset_id=?')
    .get(assetId) as { day: string | null }).day,
  latestOther: (assetId: string, visitId: string) => db.prepare(`SELECT id, serviced_on FROM asset_service_visit
    WHERE asset_id=? AND id<>? ORDER BY serviced_on DESC, recorded_at DESC, id DESC LIMIT 1`)
    .get(assetId, visitId) as Pick<VisitRow, 'id' | 'serviced_on'> | undefined,
  correction: (assetId: string, requestId: string) => db.prepare('SELECT * FROM asset_service_visit_correction WHERE asset_id=? AND request_id=?')
    .get(assetId, requestId) as CorrectionRow | undefined,
  page(assetId: string, offset: number, visitId?: string) {
    const rows = db.prepare(`${historySelect}
      WHERE v.asset_id=? ORDER BY v.serviced_on DESC, v.recorded_at DESC, v.id DESC LIMIT ? OFFSET ?`)
      .all(assetId, PAGE_SIZE + 1, offset) as HistoryRow[];
    const visits = rows.slice(0, PAGE_SIZE).map(historyVisit);
    // Never infer the result of a save from the first page or from similar work on the same date.
    const requested = visitId === undefined ? undefined : rows.find(row => row.id === visitId)
      ?? db.prepare(`${historySelect} WHERE v.asset_id=? AND v.id=?`).get(assetId, visitId) as HistoryRow | undefined;
    return { visits, ...(rows.length > PAGE_SIZE ? { next_offset: offset + PAGE_SIZE } : {}),
      ...(visitId !== undefined ? { requested_visit: requested ? historyVisit(requested) : null } : {}) };
  },
  /** Its newest visits, and how many are recorded. */
  latest(assetId: string, limit: number): { visits: YoursAssetServiceVisit[]; recorded: number } {
    const rows = db.prepare(`${historySelect}
      WHERE v.asset_id=? ORDER BY v.serviced_on DESC, v.recorded_at DESC, v.id DESC LIMIT ?`).all(assetId, limit) as HistoryRow[];
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM asset_service_visit WHERE asset_id=?').get(assetId) as { n: number };
    return { visits: rows.map(historyVisit), recorded: n };
  },
  costSummary(assetId: string) {
    const sums = new Map<string, bigint>();
    let missing_count = 0;
    const rows = db.prepare('SELECT cost_json FROM asset_service_visit WHERE asset_id=?').iterate(assetId) as Iterable<Pick<VisitRow, 'cost_json'>>;
    for (const row of rows) {
      const cost = readCost(row.cost_json);
      if (cost) sums.set(cost.currency, (sums.get(cost.currency) ?? 0n) + BigInt(cost.amount_minor));
      else missing_count++;
    }
    const totals = [...sums.keys()].sort().map(currency => ({ currency, amount_minor: String(sums.get(currency)!) }));
    return { totals, missing_count };
  },
  insert(assetId: string, visit: YoursAssetServiceVisit, requestDigest: string, advanced: boolean, at: number): void {
    db.prepare(`INSERT INTO asset_service_visit(asset_id,id,serviced_on,work_performed,recorded_at,request_digest,receipt_id,receipt_name,advanced,cost_json,odometer_json)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(assetId, visit.id, visit.serviced_on, visit.work_performed, at, requestDigest,
      visit.receipt?.file_id ?? null, visit.receipt?.filename ?? null, Number(advanced), visit.cost ? JSON.stringify(visit.cost) : null,
      visit.odometer ? JSON.stringify(visit.odometer) : null);
  },
  correct(assetId: string, before: Pick<VisitRow, 'id' | 'revision' | 'serviced_on' | 'work_performed'> & { cost: YoursAssetServiceCost | null; odometer: AssetOdometer | null },
    input: { request_id: string; serviced_on: string; work_performed: string; cost?: YoursAssetServiceCost | null; odometer?: AssetOdometer | null },
    digest: string, anchorVisitId: string | null, at: number): void {
    const revision = before.revision + 1;
    const cost = input.cost === undefined ? before.cost : input.cost;
    const odometer = input.odometer === undefined ? before.odometer : input.odometer;
    db.prepare(`INSERT INTO asset_service_visit_correction
      (asset_id,visit_id,revision,request_id,request_digest,corrected_at,serviced_on,work_performed,anchor_visit_id,cost_json,odometer_json)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(assetId, before.id, revision, input.request_id, digest, at, before.serviced_on, before.work_performed,
      anchorVisitId, before.cost ? JSON.stringify(before.cost) : null, before.odometer ? JSON.stringify(before.odometer) : null);
    db.prepare('UPDATE asset_service_visit SET serviced_on=?, work_performed=?, revision=?, cost_json=?, odometer_json=? WHERE asset_id=? AND id=?')
      .run(input.serviced_on, input.work_performed, revision, cost ? JSON.stringify(cost) : null,
        odometer ? JSON.stringify(odometer) : null, assetId, before.id);
  },
});
