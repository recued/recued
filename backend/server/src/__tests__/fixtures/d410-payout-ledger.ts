import Database from 'better-sqlite3';
import { afterEach } from 'vitest';

export const payoutLedgerFixture = () => {
  const dbs: Database.Database[] = [];
  afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
  return () => {
    const db = new Database(':memory:');
    dbs.push(db);
    return db;
  };
};
