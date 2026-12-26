import type Database from 'better-sqlite3';
import { RpcError, type AutomationStart } from '@recued/contracts';
import { fields, reference } from './resolve-request.js';

const retention = 30 * 86_400_000;
export const createReportSuggestions = (
  db: Database.Database, workspace: string, allowed: () => boolean, clock: () => number,
  bookPattern: () => string | undefined,
) => {
  // These rows only link two original Chat messages to a keyed digest of
  // the verified query. No copied titles, messages, model calls or grants.
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_offer_opt_in (workspace TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS automation_offer_book (workspace TEXT PRIMARY KEY, pattern TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS automation_request_sources (
      start_id TEXT PRIMARY KEY REFERENCES automation_chat_starts(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL REFERENCES chat_messages(message_id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS automation_withdraw_request AFTER DELETE ON automation_request_sources BEGIN
      DELETE FROM automation_chat_starts WHERE id=OLD.start_id;
    END;
    CREATE TABLE IF NOT EXISTS automation_offer_evidence (
      workspace TEXT NOT NULL, pattern TEXT NOT NULL, at INTEGER NOT NULL, local_day TEXT NOT NULL,
      start_id TEXT UNIQUE NOT NULL, request_id TEXT PRIMARY KEY REFERENCES chat_messages(message_id) ON DELETE CASCADE,
      answer_id TEXT UNIQUE NOT NULL REFERENCES chat_messages(message_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS automation_offer_recent ON automation_offer_evidence(workspace,pattern,at);
    CREATE TABLE IF NOT EXISTS automation_offer_hide (
      workspace TEXT NOT NULL, pattern TEXT NOT NULL, through INTEGER NOT NULL, PRIMARY KEY(workspace,pattern)
    );
    CREATE TABLE IF NOT EXISTS automation_review_evidence (
      review_id TEXT PRIMARY KEY REFERENCES automation_proposals(id) ON DELETE CASCADE,
      answer_id TEXT NOT NULL REFERENCES chat_messages(message_id) ON DELETE CASCADE,
      request_id TEXT REFERENCES chat_messages(message_id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS automation_withdraw_evidence AFTER DELETE ON automation_review_evidence BEGIN
      UPDATE automation_proposals SET state='discarded',payload='' WHERE id=OLD.review_id AND state='review';
    END;
  `);
  const optedIn = () => !!db.prepare('SELECT 1 FROM automation_offer_opt_in WHERE workspace=?').get(workspace);
  const bookIncluded = (pattern:string) => !!db.prepare('SELECT 1 FROM automation_offer_book WHERE workspace=? AND pattern=?')
    .get(workspace,pattern);
  const excludeBook = () => {
    db.prepare('DELETE FROM automation_offer_evidence WHERE workspace=? AND pattern IN (SELECT pattern FROM automation_offer_book WHERE workspace=?)')
      .run(workspace,workspace);
    db.prepare('DELETE FROM automation_offer_book WHERE workspace=?').run(workspace);
  };
  const collect = (now: number) => {
    db.prepare('DELETE FROM automation_offer_evidence WHERE workspace=? AND at<=?').run(workspace, now - retention);
    db.prepare('DELETE FROM automation_offer_hide WHERE workspace=? AND through<=?').run(workspace, now);
  };
  const record = (start: AutomationStart, request: string, pattern: string, date: string) => {
    if (!allowed() || !optedIn()) return;
    if (start.monitor && (start.monitor.kind !== 'invoices' || pattern !== bookPattern() || !bookIncluded(pattern))) return;
    db.prepare(`INSERT OR IGNORE INTO automation_offer_evidence
      SELECT ?,?,?,?,?,?,? FROM chat_messages WHERE session_id=? AND message_id=? AND role='user'`)
      .run(workspace, pattern, clock(), date, start.id, request, start.message_id, start.session_id, request);
  };
  const status = (starts: AutomationStart[], active: string[], key: (start: AutomationStart) => string | undefined) => {
    const offers: string[] = [];
    const enabled = allowed() && optedIn();
    const now = clock();
    const suppressed = !!db.prepare('SELECT 1 FROM automation_offer_hide WHERE workspace=? AND through>?').get(workspace, now);
    if (!enabled) return { enabled, suppressed, offers };
    const qualified = db.prepare(`SELECT pattern FROM automation_offer_evidence e
      WHERE workspace=? AND at>? AND NOT EXISTS (SELECT 1 FROM automation_offer_hide h
        WHERE h.workspace=e.workspace AND h.pattern=e.pattern AND h.through>?)
      GROUP BY pattern HAVING count(DISTINCT local_day)>=3`).pluck().all(workspace, now - retention, now) as string[];
    for (const pattern of active) {
      const index = qualified.indexOf(pattern);
      if (index >= 0) qualified.splice(index, 1);
    }
    for (const pattern of qualified) {
      const latest = db.prepare(`SELECT start_id FROM automation_offer_evidence WHERE workspace=? AND pattern=?
        ORDER BY at DESC,rowid DESC LIMIT 1`).pluck().get(workspace, pattern);
      if (typeof latest === 'string' && starts.some(start => start.id === latest && key(start) === pattern))
        offers.push(latest);
    }
    const pattern = bookPattern();
    return { enabled, suppressed, offers, ...(pattern && {invoices:bookIncluded(pattern)}) };
  };
  const preferences = db.transaction((raw: unknown) => {
    const { action, start_id } = fields(raw, ['action', 'start_id']);
    if (action === 'disable') {
      excludeBook();
      db.prepare('DELETE FROM automation_offer_opt_in WHERE workspace=?').run(workspace);
      db.prepare('DELETE FROM automation_offer_evidence WHERE workspace=?').run(workspace);
    } else if (action === 'enable' && allowed()) {
      db.prepare('INSERT OR IGNORE INTO automation_offer_opt_in VALUES (?)').run(workspace);
    } else if (action === 'include_invoices' && allowed() && optedIn()) {
      const pattern = bookPattern();
      if (!pattern) throw new RpcError('unavailable','Check your Invoice Book access first.',409);
      if (bookIncluded(pattern)) return;
      excludeBook();
      db.prepare('INSERT INTO automation_offer_book VALUES (?,?)').run(workspace,pattern);
    } else if (action === 'exclude_invoices') {
      excludeBook();
    } else if (action === 'reset') {
      db.prepare('DELETE FROM automation_offer_hide WHERE workspace=?').run(workspace);
    } else if (action === 'dismiss' || action === 'suppress' || action === 'forget') {
      const id = reference(start_id);
      const pattern = db.prepare('SELECT pattern FROM automation_offer_evidence WHERE workspace=? AND start_id=?')
        .pluck().get(workspace, id);
      if (action === 'forget') {
        db.prepare('DELETE FROM automation_offer_evidence WHERE workspace=? AND start_id=?').run(workspace, id);
      } else if (typeof pattern === 'string') {
        db.prepare('INSERT OR REPLACE INTO automation_offer_hide VALUES (?,?,?)')
          .run(workspace, pattern, action === 'dismiss' ? clock() + retention : Number.MAX_SAFE_INTEGER);
        db.prepare('DELETE FROM automation_offer_evidence WHERE workspace=? AND pattern=?').run(workspace, pattern);
      }
    } else throw new RpcError('bad_request', 'Choose a suggestion setting.', 400);
  }).immediate;
  return { record, status, collect, preferences };
};
