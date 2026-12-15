/** D-410 slice 11 — the AI automation case behind a run that is no case's turn (ruling 17; §3.4, 11): a rule the owner
 *  set on a new task runs for the stranger whose message made the task, so a refund it makes is held to that case's
 *  sender, as the case's own call is. Read from the ledger: the record whose event started the run, and who made it.
 *  A record a rule's run made is followed back to the record that started that run, as far back as
 *  `AI_AUTOMATION_RUN_CASE_HOPS`: a bound on the walk's reads, deeper than any chain What it does names
 *  (`AI_AUTOMATION_RECORD_START_STEPS`), since a refund four recipes from a stranger's message is still theirs.
 *
 *  ⚠ The automation's ledger entry for a record it made is written just after the write that sends the record's event
 *  (`stampAiAutomationCreate`), so a check as the run starts could miss it; this is read at a call's record check, which
 *  comes after the run has started and gone through the trigger's queue. */
import { AI_AUTOMATION_RECORD_START_STEPS } from '@recued/contracts';

import type { RunRecordLedgerStore } from '../storage/run-record-ledger-store.js';

/** How many runs back the walk reads at most: the run itself and the runs before it. */
export const AI_AUTOMATION_RUN_CASE_HOPS = AI_AUTOMATION_RECORD_START_STEPS * 3;

/** The case whose record started the run, directly or through rules' runs; undefined when none did. */
export const aiAutomationCaseOfRun = (
  ledger: Pick<RunRecordLedgerStore, 'startOf'>,
  run_id: string,
): string | undefined => {
  let run = run_id;
  // The run itself, then each run whose record started the one after it.
  for (let step = 0; step < AI_AUTOMATION_RUN_CASE_HOPS; step += 1) {
    const made = ledger.startOf(run)?.made;
    if (made === undefined) return undefined;
    // An automation's entry names its case as its run (`RunLedgerEntry.run_id`); with no case, the automation's own id,
    // which no case is.
    if (made.run_kind === 'ai_automation') return made.run_id === made.dish_id ? undefined : made.run_id;
    if (made.run_kind !== 'rule') return undefined;
    run = made.run_id;
  }
  return undefined;
};
