/** D-410 ruling 16, part 5c — the colleague's-yes sweep: an ask nobody answered in time expires, every run an answer or
 *  an expiry left waiting is continued, so the gate reads the answer or refuses the action, and (5c-2) an ask that
 *  could not be emailed is emailed again. Each minute, held while the owner's pause holds (D-188), as the peer-ask sweep
 *  is: nothing is continued or sent while it holds. Silent on a quiet tick. */
import type { AuditLogStore } from '@recued/storage';
import type { Checkpoint } from '@recued/contracts';

import type { ExecuteHandlerDeps } from '../../execute-handler.js';
import {
  createOwnerCheckPersonAnswers,
  type OwnerCheckPersonAnswers,
  type OwnerCheckPersonNotice,
} from '../../owner-check-person-answers.js';
import {
  colleagueDecisionOf, continueColleagueChatCall, isChatCallPersonAsk, withColleagueAnswer,
} from '../../owner-check-person-chat-call.js';
import { createOwnerCheckPersonTests } from '../../owner-check-person-tests.js';
import type { OwnerCheckPersonAskStore } from '../../storage/owner-check-person-store.js';
import type { OwnerCheckTestStore } from '../../storage/owner-check-test-store.js';

export const OWNER_CHECK_PERSON_SWEEP_INTERVAL_MS = 60_000;

export interface OwnerCheckPersonSweepWiringDeps {
  readonly registry: {
    registerInterval: (spec: {
      name: string;
      intervalMs: number;
      tick: () => Promise<void> | void;
      fireImmediate?: boolean;
    }) => () => void;
  };
  readonly store: OwnerCheckPersonAskStore;
  readonly auditLog: Pick<AuditLogStore, 'get' | 'append'>;
  readonly checkpoints: { listByRun(run_id: string): Promise<Checkpoint[]> };
  readonly getExecuteDeps: () => ExecuteHandlerDeps | undefined;
  /** Part 5c-2 — email an ask the colleague has not had (`owner-check-person-mail.ts`). */
  readonly deliver?: (ask_id: string) => Promise<{ readonly sent: number; readonly failed?: string }>;
  /** The store's clock, by which an ask is a minute old. Absent: `Date.now`, as the store's own. */
  readonly now?: () => number;
  /** Part 5c-3 — the checks' tests: a test ask's answer, its lapse, or its email going at last is recorded there as
   *  the check's test (`owner-check-person-tests.ts`). Absent: a test ask's answer is only kept on the ask. */
  readonly tests?: Pick<OwnerCheckTestStore, 'keep' | 'get'>;
  /** 2026-12-25 — tell the owner what a colleague wrote back instead of an answer. Absent: only Approvals shows it. */
  readonly tellOwner?: (notice: OwnerCheckPersonNotice) => unknown;
  readonly isPaused?: () => boolean;
  readonly intervalMs?: number;
  readonly log?: (line: string) => void;
}

/** The answers, each continuing its run as a peer's answer does (`resumePeerHold`, the ask its journal). Shared by the
 *  sweep and the reply that brings an answer (`wire-inbound-email-answer.ts`): one way to continue, whoever answers. */
export const createOwnerCheckPersonAnswersFor = (
  deps: Pick<OwnerCheckPersonSweepWiringDeps, 'store' | 'auditLog' | 'checkpoints' | 'getExecuteDeps' | 'deliver' | 'now'
    | 'tests' | 'tellOwner'>,
): OwnerCheckPersonAnswers => createOwnerCheckPersonAnswers({
  store: deps.store,
  // D-410 ruling 22, step 3a — how each hold's ask ended, kept as a decision of the chain it held.
  decided: (ask) => {
    const decision = colleagueDecisionOf(ask);
    if (decision !== undefined) deps.getExecuteDeps()?.runDecisions?.record(decision);
  },
  ...(deps.deliver !== undefined ? { deliver: deps.deliver } : {}),
  ...(deps.now !== undefined ? { now: deps.now } : {}),
  ...(deps.tellOwner !== undefined ? { tellOwner: deps.tellOwner } : {}),
  ...(deps.tests !== undefined ? { onTestAsk: createOwnerCheckPersonTests({ store: deps.store, tests: deps.tests,
    ...(deps.now !== undefined ? { now: deps.now } : {}) }).record } : {}),
  continueHold: async (ask) => {
    // D-410 ruling 22 — a call of the owner's own conversation held for this answer: it re-runs, and its conversation
    // is told what came of it.
    if (isChatCallPersonAsk(ask)) {
      const executeDeps = deps.getExecuteDeps();
      if (executeDeps === undefined) throw new Error('the server is still starting');
      const { continueColleagueRawOpHold } = await import('../../raw-op-dispatch.js');
      return continueColleagueChatCall({
        continueHold: (checkpoint_id) => continueColleagueRawOpHold(executeDeps, checkpoint_id),
        settled: (settled) => executeDeps.getRunSettledSink?.()?.(settled),
        ...(executeDeps.runDecisions !== undefined ? { runDecisions: executeDeps.runDecisions } : {}),
        ...(deps.now !== undefined ? { now: deps.now } : {}),
      }, ask);
    }
    const { resumePeerHold } = await import('../../peer-hold-resumer.js');
    return resumePeerHold(
      { run_id: ask.run_id, gated_step_id: ask.gated_step_id, exchange_ref: ask.ask_id },
      { getExecuteDeps: deps.getExecuteDeps, auditLog: deps.auditLog, checkpoints: deps.checkpoints, outbox: deps.store,
        // D-410 ruling 22, slice 1d — a run its colleague's answer ended: its chat hears how, and whose answer it was.
        settled: (settled) => {
          deps.getExecuteDeps()?.getRunSettledSink?.()?.({ ...settled, result: withColleagueAnswer(settled.result, ask) });
        } },
    );
  },
});

/** The answers, and the sweep registered. Returns the answers. */
export const composeOwnerCheckPersonSweep = (deps: OwnerCheckPersonSweepWiringDeps): OwnerCheckPersonAnswers => {
  const log = deps.log ?? ((line: string) => { console.info(line); });
  const answers = createOwnerCheckPersonAnswersFor(deps);
  let inFlight = false;
  deps.registry.registerInterval({
    name: 'owner-check-person-sweep',
    intervalMs: deps.intervalMs ?? OWNER_CHECK_PERSON_SWEEP_INTERVAL_MS,
    tick: async () => {
      if (inFlight || deps.isPaused?.() === true) return;
      inFlight = true;
      try {
        const swept = await answers.sweep();
        if (swept.expired > 0 || swept.continued > 0 || swept.emailed > 0) {
          log(`[owner-check-person] expired=${String(swept.expired)} continued=${String(swept.continued)}`
            + ` emailed=${String(swept.emailed)}`);
        }
      } catch (error) {
        log(`[owner-check-person] sweep failed: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        inFlight = false;
      }
    },
  });
  return answers;
};
