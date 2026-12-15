/** D-410 slice 11 — the case behind a run that is no case's turn (`aiAutomationCaseOfRun`), read from the ledger as the
 *  server keeps it: the record whose event started the run, and the automation's case that made it, followed back
 *  through records that rules' runs made (ruling 17). Its gate holds the run's calls for a person to that case's sender
 *  (`catalog-gateway.ts`, `d-410-slice-8-someone-elses-record.test.ts`). */
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';

import { createRunRecordLedgerStore } from '../../storage/run-record-ledger-store.js';
import { AI_AUTOMATION_RUN_CASE_HOPS, aiAutomationCaseOfRun } from '../run-case.js';

const dbs: Database.Database[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const task = (id: string) => ({ kind: 'work', entity: 'task', id }) as const;

const ledgerOf = () => {
  const db = new Database(':memory:');
  dbs.push(db);
  const ledger = createRunRecordLedgerStore(db);
  /** A task made: by an automation's case (its run is the case), or by a run of a rule. */
  const made = (id: string, by: { readonly case_id: string } | { readonly rule_run: string } | { readonly automation: string }
    | { readonly schedule_run: string }) => {
    const run = 'case_id' in by ? { run_id: by.case_id, run_kind: 'ai_automation' as const, dish_id: 'dsh_desk' }
      : 'automation' in by ? { run_id: by.automation, run_kind: 'ai_automation' as const, dish_id: by.automation }
        : 'rule_run' in by ? { run_id: by.rule_run, run_kind: 'rule' as const }
          : { run_id: by.schedule_run, run_kind: 'schedule' as const };
    ledger.stamp([{ action: 'made', record: task(id), operation_id: 'work.create' }], { ...run, at: 1 });
  };
  /** A rule's run, started by a task's event. */
  const started = (run_id: string, id: string) => { ledger.keepStart(run_id, task(id), 2, 't_rule'); };
  return { ledger, made, started };
};

describe('D-410 slice 11 — the case behind a run its record started', () => {
  it('a run the task of Ana\'s case started is hers; so is one a record of that run started in turn', () => {
    const { ledger, made, started } = ledgerOf();
    made('t1', { case_id: 'case_ana' });
    started('run_a', 't1');
    expect(aiAutomationCaseOfRun(ledger, 'run_a')).toBe('case_ana');
    // The rule's run made a task of its own, which started another rule.
    made('t2', { rule_run: 'run_a' });
    started('run_b', 't2');
    expect(aiAutomationCaseOfRun(ledger, 'run_b')).toBe('case_ana');
  });

  it('a run nothing started, one a record no automation made started, and an automation with no case are none', () => {
    const { ledger, made, started } = ledgerOf();
    expect(aiAutomationCaseOfRun(ledger, 'run_none')).toBeUndefined();
    made('t_sched', { schedule_run: 'run_s' });
    started('run_c', 't_sched');
    expect(aiAutomationCaseOfRun(ledger, 'run_c')).toBeUndefined();
    // The owner's own task keeps no ledger entry: the run it started names no maker.
    started('run_d', 't_owner');
    expect(aiAutomationCaseOfRun(ledger, 'run_d')).toBeUndefined();
    // An automation's entry with no case names the automation itself as its run, which no case is.
    made('t_auto', { automation: 'dsh_desk' });
    started('run_e', 't_auto');
    expect(aiAutomationCaseOfRun(ledger, 'run_e')).toBeUndefined();
  });

  it('follows rules\' runs back as far as its bound, and no further', () => {
    const { ledger, made, started } = ledgerOf();
    made('t0', { case_id: 'case_ana' });
    started('run_0', 't0');
    for (let i = 1; i <= AI_AUTOMATION_RUN_CASE_HOPS; i += 1) {
      made(`t${String(i)}`, { rule_run: `run_${String(i - 1)}` });
      started(`run_${String(i)}`, `t${String(i)}`);
    }
    // The last run within the bound is still hers; the one past it is read no further.
    expect(aiAutomationCaseOfRun(ledger, `run_${String(AI_AUTOMATION_RUN_CASE_HOPS - 1)}`)).toBe('case_ana');
    expect(aiAutomationCaseOfRun(ledger, `run_${String(AI_AUTOMATION_RUN_CASE_HOPS)}`)).toBeUndefined();
  });
});
