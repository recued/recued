import type Database from 'better-sqlite3';
import type { RetainerCloseReceipt, RetainerMonthReview, RetainerTerms } from '@recued/contracts';

export interface RetainerIdentity { id: string; incarnation: string }
export interface RetainerSettlement {
  request_revision: string;
  review: RetainerMonthReview;
  receipt: RetainerCloseReceipt;
}

/** The owner workflow and recipe writes read this companion data under the
 * same Records write lock. The keys belong to one lifetime of an engagement. */
export function createRetainerLedger(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS core_retainer_terms (
      engagement_id TEXT NOT NULL,
      incarnation TEXT NOT NULL,
      starts_month TEXT NOT NULL,
      included_minutes INTEGER NOT NULL,
      overage_rate_cents INTEGER NOT NULL,
      currency TEXT NOT NULL,
      alert_percent INTEGER NOT NULL,
      PRIMARY KEY (incarnation, starts_month)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS core_retainer_months (
      incarnation TEXT NOT NULL,
      month TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (incarnation, month)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS core_retainer_reminders_seen (
      incarnation TEXT NOT NULL,
      month TEXT NOT NULL,
      PRIMARY KEY (incarnation, month)
    ) WITHOUT ROWID;
  `);
  const termsAt = db.prepare<[string, string], RetainerTerms>(`SELECT starts_month, included_minutes, overage_rate_cents, currency, alert_percent
    FROM core_retainer_terms WHERE incarnation=? AND starts_month<=? ORDER BY starts_month DESC LIMIT 1`);
  const firstTerms = db.prepare<[string], { starts_month: string }>(
    'SELECT starts_month FROM core_retainer_terms WHERE incarnation=? ORDER BY starts_month LIMIT 1');
  const lastClose = db.prepare<[string], { month: string }>(
    'SELECT month FROM core_retainer_months WHERE incarnation=? ORDER BY month DESC LIMIT 1');
  const writeTerms = db.prepare(`INSERT INTO core_retainer_terms
    (engagement_id, incarnation, starts_month, included_minutes, overage_rate_cents, currency, alert_percent)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(incarnation, starts_month) DO UPDATE SET
    included_minutes=excluded.included_minutes, overage_rate_cents=excluded.overage_rate_cents,
    currency=excluded.currency, alert_percent=excluded.alert_percent`);
  const readClose = db.prepare<[string, string], { payload: string }>(
    'SELECT payload FROM core_retainer_months WHERE incarnation=? AND month=?');
  const closed = db.prepare('SELECT 1 FROM core_retainer_months WHERE incarnation=? AND month=?');
  const writeClose = db.prepare('INSERT INTO core_retainer_months (incarnation, month, payload) VALUES (?,?,?)');
  const active = db.prepare<[string, string, string], RetainerIdentity>(`SELECT DISTINCT engagement_id AS id, terms.incarnation
    FROM core_retainer_terms terms WHERE starts_month<=?
    AND NOT EXISTS (SELECT 1 FROM core_retainer_months closed WHERE closed.incarnation=terms.incarnation AND closed.month=?)
    AND NOT EXISTS (SELECT 1 FROM core_retainer_reminders_seen seen WHERE seen.incarnation=terms.incarnation AND seen.month=?)
    ORDER BY engagement_id, terms.incarnation`);
  const dismiss = db.prepare('INSERT OR IGNORE INTO core_retainer_reminders_seen (incarnation, month) VALUES (?,?)');
  return {
    clear() {
      db.exec('DELETE FROM core_retainer_reminders_seen; DELETE FROM core_retainer_months; DELETE FROM core_retainer_terms;');
    },
    firstMonth: (incarnation: string) => firstTerms.get(incarnation)?.starts_month,
    terms: (incarnation: string, month: string) => termsAt.get(incarnation, month),
    lastClosedMonth: (incarnation: string) => lastClose.get(incarnation)?.month,
    isClosed: (incarnation: string, month: string) => closed.get(incarnation, month) !== undefined,
    readSettlement(incarnation: string, month: string) {
      const saved = readClose.get(incarnation, month);
      return saved ? JSON.parse(saved.payload) as RetainerSettlement : undefined;
    },
    saveTerms({ id, incarnation }: RetainerIdentity, terms: RetainerTerms) {
      writeTerms.run(id, incarnation, terms.starts_month, terms.included_minutes, terms.overage_rate_cents, terms.currency, terms.alert_percent);
    },
    settle(incarnation: string, month: string, settled: RetainerSettlement) {
      writeClose.run(incarnation, month, JSON.stringify(settled));
    },
    reminderCandidates: (month: string) => active.all(month, month, month),
    dismissReminder: (incarnation: string, month: string) => { dismiss.run(incarnation, month); },
  };
}
export type RetainerLedger = ReturnType<typeof createRetainerLedger>;
