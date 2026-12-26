import { AsyncLocalStorage } from 'node:async_hooks';
import type { ScheduledRecipeBudgetOrigin } from '../storage/llm-work-usage.js';

/** Host-owned execution lineage. Never constructed from recipe or wire data. */
export interface RunAbortContext {
  readonly run_id?: string;
  readonly signal?: AbortSignal;
  /** Manual owner stops, including ancestors; excludes recipe deadlines. */
  readonly owner_signal?: AbortSignal;
  /** Delivery policy follows the original run when it resumes after approval. */
  readonly unattended_mail?: boolean;
  /** The schedule that started this recipe and any nested recipe work. */
  readonly budget_schedule?: ScheduledRecipeBudgetOrigin | undefined;
  /** D-335 slice Z — adds time to the run's budget (the engine's D-116 hook), for a step that waits
   *  for the owner: a browser step asking for a secret. Absent for a run with no budget. */
  readonly extend_budget?: (ms: number) => void;
  /** D-423 — what the emails read in this run and in the recipes it starts brought, for an app that is told of it. */
  readonly sign_in_mail?: import('../mail-sign-in-line.js').BroughtIn[] | undefined;
  /** D-423 P3c — the step the owner said yes to, in a run that goes on after its question. The gateway keeps its own mark of
   *  that yes from every adapter (`stripPreflightMarker`); this one admits nothing: with it, a sign-in code that question
   *  showed is not asked about again. */
  readonly approved_step?: string;
  /** D-423 P3c — the owner's standing yes to a sender's sign-in codes on a site, for the step of this run that needs one. */
  readonly sign_in_codes?: ((site: string, input: unknown) => import('../bridges/browser-secrets.js').StandingCodes | undefined) | undefined;
  readonly before_ai_dispatch?: (source: {
    recipe_id?: string;
    step_id?: string;
    ingredient_slug: string;
  }) => void;
}

const contexts = new AsyncLocalStorage<RunAbortContext>();

export const currentRunAbortContext = (): RunAbortContext | undefined => contexts.getStore();

/** A root entry can be launched by a timer/event retaining another run's
 * asynchronous context. It owns its cancellation independently of that run. */
export const withoutRunAbortContext = <T>(run: () => T): T => contexts.exit(run);

/** A nested run retains ancestor deadlines while keeping its own stop handle.
 * Returning from the callback restores the caller's asynchronous context. */
export const withRunAbortContext = <T>(context: RunAbortContext, run: () => T): T => {
  const parentSignal = contexts.getStore()?.signal;
  const signal = context.signal && parentSignal && context.signal !== parentSignal
    ? AbortSignal.any([parentSignal, context.signal])
    : context.signal ?? parentSignal;
  return contexts.run({ ...context, signal }, run);
};
