/** D-443 (2026-12-31) — once per server: the passwords and keys in what runs of before kept of their calls.
 *
 *  Since then the gateway hides them as it writes a call down (`callWithoutSecrets`, `projectCommitOutput`). The entries of before stay
 *  as long as their run does, which is until the owner deletes it or the history grows past its size.
 *
 *  From the oldest to the newest, a batch at a time with the event loop free between, as the other passes go. A server that stops
 *  begins again: an entry already done has nothing left to hide. When it has come to the end, the ledger says so.
 *
 *  ⛔ Where an undo may ask whether its entry is unchanged (`commitMutationIdentity`), what was sent stays: a change of the owner's own
 *  records or calendar, and nobody's key. */
import type Database from 'better-sqlite3';
import { answerWithoutSecrets, callWithoutSecrets, type Commit } from '@recued/contracts';
import { createDataRepairLedger } from './data-repair-ledger.js';

export const COMMIT_SECRETS_ID = 'commit-secrets-v1';
/** An answer can be a megabyte, and most are a few kilobytes: a batch ends at either. */
export const COMMIT_SECRETS_BATCH_BYTES = 1_000_000;

export interface CommitSecretsPass {
  /** Reads at most `limit` entries. `more`: there may be others. */
  hideBatch(now: number, limit: number): { hidden: number; more: boolean };
}

const hasTable = (db: Database.Database, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

const actionOf = ({ ingredient, sent_by }: Commit): string =>
  sent_by?.operation === undefined ? ingredient : `${ingredient.replace('/', '.')}.${sent_by.operation}`;

export const createCommitSecretsPass = (db: Database.Database): CommitSecretsPass => {
  let through = 0, read = 0, hidden = 0, done = false;
  return {
    hideBatch(now, limit) {
      const none = { hidden: 0, more: false };
      if (done || !hasTable(db, 'commits')) return none;
      const ledger = createDataRepairLedger(db);
      return db.transaction(() => {
        // Done at an earlier start, or by another process on this database since.
        if (ledger.get(COMMIT_SECRETS_ID) !== null) { done = true; return none; }
        const undone = hasTable(db, 'ordinary_local_mutation_attempts')
          ? db.prepare("SELECT 1 FROM ordinary_local_mutation_attempts WHERE owner = 'ordinary_commit' AND owner_ref = ?") : undefined;
        const write = db.prepare('UPDATE commits SET data = ? WHERE rowid = ?');
        const rows = db.prepare('SELECT rowid AS at, key, length(data) AS size FROM commits WHERE rowid > ? ORDER BY rowid LIMIT ?')
          .all(through, limit) as Array<{ at: number; key: string; size: number }>;
        const one = db.prepare('SELECT data FROM commits WHERE rowid = ?');
        let bytes = 0, changed = 0, last = 0;
        for (const { at, key, size } of rows) {
          if (last > 0 && bytes + size > COMMIT_SECRETS_BATCH_BYTES) break;
          bytes += size; last = at; read += 1;
          const saved = commitIn((one.get(at) as { data: string }).data);
          if (saved === null) continue;
          const action = actionOf(saved);
          const kept: Commit = { ...saved,
            args: undone?.get(key) === undefined ? callWithoutSecrets(saved.args, action) : saved.args,
            ...(saved.output !== undefined ? { output: answerWithoutSecrets(saved.output, action) } : {}) };
          if (kept.args === saved.args && kept.output === saved.output) continue;
          write.run(JSON.stringify(kept), at);
          changed += 1;
        }
        if (last > 0) through = last;
        hidden += changed;
        const more = last > 0 && !(rows.length < limit && last === rows[rows.length - 1]!.at);
        if (!more) { ledger.record({ repair_id: COMMIT_SECRETS_ID, applied_at: now, summary: { entries: read, hidden } }); done = true; }
        return { hidden: changed, more };
      }).immediate();
    },
  };
};

/** ⛔ Not by `isCommit`: an entry of years ago can lack what one has to have today, and its password is as good. */
const commitIn = (data: string): Commit | null => {
  try {
    const saved = JSON.parse(data) as Partial<Commit> | null;
    return typeof saved?.ingredient === 'string' && saved.args !== null && typeof saved.args === 'object' ? saved as Commit : null;
  } catch { return null; }
};
