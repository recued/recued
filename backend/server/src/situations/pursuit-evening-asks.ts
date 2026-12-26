/** 2026-11-30 (the owner: "yea build how often, it is a better way for user to see what to expect from model") — the
 *  evenings Close the day asks about a pursuit marked Ask me in the evening (D-343 §10.23).
 *
 *  2026-12-16 (D-342 §84) — on its step's days, by the morning's scale (`eveningAsks` in `scheduled-situations.ts`).
 *  Until then a daily pursuit was asked about every evening, and a weekly or monthly one once its How often had passed
 *  since the later of the day the owner last did it and the day an evening last asked. Asked, it is asked all that day,
 *  so a reply to that evening's notice closes what the notice listed. The evening notice notes what it asked
 *  (`note`); a close's record reads it (`asked`), to say which pursuit a record of that day leaves out, and the
 *  pursuit's page reads when the next evening asks. */
import type Database from 'better-sqlite3';

export interface PursuitEveningAsks {
  /** The last day an evening asked about a pursuit, if one has. */
  asked(id: string): string | undefined;
  /** The evening of `day` asked about these pursuits: kept unless a later day already is. */
  note(ids: readonly string[], day: string): void;
}

export const createPursuitEveningAsks = (db: Database.Database): PursuitEveningAsks => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_evening_asks (asset_id TEXT PRIMARY KEY, day TEXT NOT NULL)');
  const one = db.prepare('SELECT day FROM pursuit_evening_asks WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_evening_asks (asset_id, day) VALUES (?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET day=excluded.day WHERE excluded.day > pursuit_evening_asks.day`);
  return {
    asked: (id) => (one.get(id) as { day: string } | undefined)?.day,
    note: (ids, day) => db.transaction(() => { for (const id of ids) save.run(id, day); })(),
  };
};

/** 2026-12-02 (the owner: "go ahead with the order", of the year time-lapse's findings) — the evening that asked how a
 *  pursuit went once its target date came. The half marathon's race, 11 April, stayed an active pursuit for eight months
 *  after it, a long run offered most weeks; one morning in 33 mentioned the date, and nothing asked. Once a date: a new
 *  date the owner sets is asked about once it comes. Asked, it is asked all that day, as the evening asks. */
export interface PursuitDateAsks {
  /** The target date an evening last asked about a pursuit by, and the day it asked. */
  asked(id: string): { readonly target_on: string; readonly day: string } | undefined;
  /** The evening of `day` asked how these pursuits went, each by its target date. */
  note(asks: ReadonlyArray<{ readonly id: string; readonly target_on: string }>, day: string): void;
}

export const createPursuitDateAsks = (db: Database.Database): PursuitDateAsks => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_date_asks (asset_id TEXT PRIMARY KEY, target_on TEXT NOT NULL, day TEXT NOT NULL)');
  const one = db.prepare('SELECT target_on, day FROM pursuit_date_asks WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_date_asks (asset_id, target_on, day) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET target_on=excluded.target_on, day=excluded.day`);
  return {
    asked: (id) => one.get(id) as { target_on: string; day: string } | undefined,
    note: (asks, day) => db.transaction(() => { for (const ask of asks) save.run(ask.id, ask.target_on, day); })(),
  };
};

/** Whether the evening of `day` asks how a pursuit went by its target date: the date has come, and no evening asked by
 *  it yet, or one asked that same day. */
export const dateAskDue = (target_on: string | undefined, asked: { readonly target_on: string; readonly day: string } | undefined,
  day: string): boolean => target_on !== undefined && target_on <= day && (asked === undefined || asked.target_on !== target_on || asked.day === day);


/** 2026-12-16 (D-342 §84 slice 4; the spec: "Two noes running in the every-due-day stretch end it: the close asks once
 *  whether the date still stands (kept, moved, or let go), and the scale follows the answer") — the evening that asked
 *  whether a date still stands, by the pursuit or milestone it is the date of: its notice asks it, once a date, and the
 *  close of that evening acts on what the owner says of it. The ask is the answer kept: noes before it end its last
 *  weeks no more (`pursuitStepScale`'s `checked`). */
export interface PursuitDateChecks {
  /** The date an evening last asked whether it still stands, of this pursuit or milestone, and the day it asked. */
  asked(id: string): { readonly target_on: string; readonly day: string } | undefined;
  /** The evening of `day` asked whether these dates still stand. */
  note(asks: ReadonlyArray<{ readonly id: string; readonly target_on: string }>, day: string): void;
}

export const createPursuitDateChecks = (db: Database.Database): PursuitDateChecks => {
  db.exec('CREATE TABLE IF NOT EXISTS pursuit_date_checks (asset_id TEXT PRIMARY KEY, target_on TEXT NOT NULL, day TEXT NOT NULL)');
  const one = db.prepare('SELECT target_on, day FROM pursuit_date_checks WHERE asset_id=?');
  const save = db.prepare(`INSERT INTO pursuit_date_checks (asset_id, target_on, day) VALUES (?, ?, ?)
    ON CONFLICT(asset_id) DO UPDATE SET target_on=excluded.target_on, day=excluded.day`);
  return {
    asked: (id) => one.get(id) as { target_on: string; day: string } | undefined,
    note: (asks, day) => db.transaction(() => { for (const ask of asks) save.run(ask.id, ask.target_on, day); })(),
  };
};
