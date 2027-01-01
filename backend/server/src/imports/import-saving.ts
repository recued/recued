/** D-437 §4.4, §4.5 — an import's list held against the pack's records, and saved, a few records at a time. What a step did and
 *  how far it came are kept together or not at all, so one that is interrupted is simply done again. */
import type Database from 'better-sqlite3';
import { RecordsContractError, type ImportExample, type RecordsErrorCode } from '@recued/contracts';
import { commitLocalTransaction } from '../local-transaction.js';
import type { RecordsImportComparison, RecordsStore } from '../records/store.js';
import { examplesOf, numbersOf, type ImportRow, type ImportStore, type ListedRecord } from './import-store.js';
import type { SaveTarget } from './import-target.js';

/** Few enough that nobody else waits: 500 compared or 50 saved took 5 to 14 ms (D-437 §3). */
const COMPARED_AT_ONCE = 500, SAVED_AT_ONCE = 50;
const EXAMPLES = 5, CHANGES_SHOWN = 5, PROBLEMS = 20;


/** What stops the whole import, not one record. The first three pass by themselves: the pack is being updated. */
const FOR_NOW: ReadonlySet<RecordsErrorCode> = new Set(['records_not_ready', 'records_backpressure', 'records_stale_operation']);
const FOR_ALL: ReadonlySet<RecordsErrorCode> = new Set(['records_quota_exceeded', 'records_incoherent', 'records_unauthorized']);
export type SavingProblem = { said: string; for_now: boolean };
export const savingProblem = (error: unknown): SavingProblem | undefined =>
  error instanceof RecordsContractError && (FOR_NOW.has(error.code) || FOR_ALL.has(error.code))
    ? { said: error.message, for_now: FOR_NOW.has(error.code) } : undefined;

const labelOf = (values: Record<string, unknown>): string | undefined => {
  const text = Object.values(values).find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return text?.trim().slice(0, 120);
};
const exampleOf = (row: ListedRecord, now: Exclude<RecordsImportComparison, { state: 'same' }>): ImportExample => {
  const label = labelOf(row.values);
  return { id: row.id, entity: row.entity, ...(label !== undefined ? { label } : {}), state: now.state,
    ...(now.state === 'changed' ? { changes: now.changes.slice(0, CHANGES_SHOWN) } : {}),
    ...(now.state === 'refused' ? { reason: now.reason } : {}) };
};

export const createImportSaving = (deps: {
  db: Database.Database;
  store: ImportStore;
  records: Pick<RecordsStore, 'compareImport' | 'execute'>;
}) => {
  const { store, records } = deps;
  /** One step through the list, in one transaction. `each` says what became of a record. */
  const through = (job: ImportRow, limit: number, apply: (rows: ListedRecord[], tally: ReturnType<typeof numbersOf>,
    note: (into: 'examples' | 'problems', example: ImportExample) => void) => void): boolean => {
    const rows = store.take(job.list!, job.place, limit);
    if (rows.length === 0) return false;
    commitLocalTransaction(deps.db, () => {
      const tally = numbersOf(job), notes = { examples: examplesOf(job.examples), problems: examplesOf(job.problems) };
      apply(rows, tally, (into, example) => {
        const alike = into === 'problems' ? notes.problems.length : notes.examples.filter(({ state }) => state === example.state).length;
        if (alike < (into === 'problems' ? PROBLEMS : EXAMPLES)) notes[into].push(example);
      });
      store.update(job.import_id, { place: rows.at(-1)!.seq, numbers: JSON.stringify(tally),
        examples: JSON.stringify(notes.examples), problems: JSON.stringify(notes.problems), turn: store.nextTurn(), tries: 0, reason: null });
    });
    return true;
  };

  return {
    /** Compare the next records. False: all of them have been. */
    compare: (job: ImportRow, target: SaveTarget): boolean => through(job, COMPARED_AT_ONCE, (rows, tally, note) => {
      const found = records.compareImport(target.binding, rows);
      rows.forEach((row, i) => {
        const now = found[i]!;
        if (now.state === 'new' || now.state === 'changed') {
          tally[now.state] += 1;
          store.mark(job.list!, row.seq, now.state, now.state === 'changed' ? now.seen : null);
          note('examples', exampleOf(row, now));
          return;
        }
        store.drop(job.list!, row.seq);
        if (now.state === 'same') { tally.same += 1; tally.same_now += 1; return; }
        tally.refused += 1; tally.refused_now += 1;
        note('problems', exampleOf(row, now));
      });
    }),

    /** Save the next records. False: all of them have been gone through.
     *  ⛔ Each is compared again: one that is not as it was in the review is left alone and stays in the list, for a review of
     *  its own. */
    save: (job: ImportRow, target: SaveTarget, principal: string): boolean => through(job, SAVED_AT_ONCE, (rows, tally, note) => {
      const found = records.compareImport(target.binding, rows);
      const settle = (row: ListedRecord, as: 'saved' | 'updated' | 'same' | 'left' | 'refused'): void => { tally[as] += 1; store.drop(job.list!, row.seq); };
      const setAside = (row: ListedRecord): void => { tally.aside += 1; store.mark(job.list!, row.seq, row.state ?? 'new', row.seen); };
      const write = (some: typeof saving): void => {
        deps.db.transaction(() => { records.execute({ binding: target.binding, principal, cause: 'import', args: { ops: some.map(({ op }) => op) } }); })();
        for (const { row, op } of some) settle(row, op.action === 'create' ? 'saved' : 'updated');
      };
      const saving: Array<{ row: ListedRecord; op: { entity: string; action: 'create' | 'update'; args: Record<string, unknown> } }> = [];
      tally.done += rows.length;
      rows.forEach((row, i) => {
        const now = found[i]!;
        if (now.state === 'same') return settle(row, 'same');
        if (now.state === 'refused') { note('problems', exampleOf(row, now)); return settle(row, 'refused'); }
        if (now.state !== row.state || (now.state === 'changed' ? now.seen : null) !== row.seen) return setAside(row);
        if (now.state === 'changed' && (job.on_changed !== 'take' || !target.changes.has(row.entity))) return settle(row, 'left');
        saving.push({ row, op: now.op });
      });
      if (saving.length === 0) return;
      /** Why the store refused what it was given; anything else that went wrong ends the step. */
      const refused = (some: typeof saving): RecordsContractError | undefined => {
        try { write(some); return undefined; } catch (error) {
          if (!(error instanceof RecordsContractError) || savingProblem(error) !== undefined) throw error;
          return error;
        }
      };
      // It takes a batch whole or not at all, and does not say which record it refused: then one by one.
      if (refused(saving) === undefined) return;
      for (const one of saving) {
        const why = refused([one]);
        if (why?.code === 'records_conflict') setAside(one.row);
        else if (why !== undefined) { note('problems', exampleOf(one.row, { state: 'refused', reason: why.message })); settle(one.row, 'refused'); }
      }
    }),
  };
};
