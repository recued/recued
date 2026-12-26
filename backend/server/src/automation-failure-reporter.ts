/** D-268 — the seam that turns a recorded unattended failure into something the
 *  owner actually hears, and decides when the automation disarms itself.
 *
 *  🔑 THE WHOLE ENTRY IN ONE LINE: every unattended failure was ALREADY
 *  recorded and NONE of them was ever reported. All three paths — cron
 *  (`scheduler.ts`), auto-run (`auto-run-scheduler.ts`) and event triggers
 *  (`triggers/dispatcher.ts`) — already call `presentAutomationFailure` and
 *  write `last_status` / `last_error`. Not one of them holds a notifier. The row
 *  is a PULL surface you must already suspect something to open, which is how a
 *  broken automation stays broken for weeks while reporting success.
 *
 *  ⛔ NOTIFY EARLY, STOP LATE — and they are two decisions, not one. A
 *  notification is cheap and reversible, so it fires on the FIRST failure of an
 *  episode; waiting for the breaker leaves a daily schedule dead for five days
 *  before anyone hears. Disarming is costly and re-arming is manual, so a
 *  transient blip must not switch off an automation the owner then has to notice
 *  — which is the same silent loss this entry exists to end, arriving from the
 *  other side. {@link classifyAutomationFailure} decides which failures earn the
 *  wait.
 *
 *  ⛔⛔ ONE NOTIFICATION PER EPISODE, NOT PER FAILURE. An episode opens on the
 *  first failure after a success and closes on the next success or on the
 *  disarm; failures in between are silent. Without this a five-minute reactive
 *  rule pages the owner 288 times a day, and the feature becomes the thing
 *  people turn off first.
 *
 *  ⚠ RECOVERY IS SILENT, DELIBERATELY. A successful run closes the episode and
 *  sends nothing. The owner who reconnected the account performed the fix;
 *  telling them it worked is a notification whose only subject is themselves.
 *
 *  Gate posture: `core.notification.send` is `read`-tier (`c64baa25d`) on the
 *  standing ruling that one must never make the owner authorize an act whose
 *  only subject is themselves — and the approval ask would arrive on the same
 *  channel as the notice it gates. Nothing here asks.
 *
 *  Modelled on `update/owner-alert.ts`: a pure describe + a thin best-effort
 *  deliver, bound through `notify` alone so a slow owner channel can never delay
 *  a scheduler tick.
 *
 *  Spec: D-268. */

import {
  classifyAutomationFailure,
  deriveRunYield,
  runFilesUnsaved,
  runYieldIsTotalRefusal,
  type AutomationFailureBasis,
  type RunNeed,
} from '@recued/contracts';
import type { NotificationBlock, NotificationMessage } from '@recued/notification';
import type { ExecuteResponse } from './types.js';

/** A continue-on-error loop still completes when every send was paused.
 *  Only an exact, all-paused tally is a skip for the automation's breaker. */
export const automatedMailSkipReason = (result: Pick<ExecuteResponse, 'success' | 'errors' | 'steps'>): string | undefined => {
  if (!result.success) {
    const first = result.errors[0] as { code?: string; message?: string } | undefined;
    return first?.code === 'MAIL_AUTOMATION_PAUSED' ? first.message : undefined;
  }
  let found = false;
  for (const { foreach } of result.steps) {
    if (!foreach || foreach.items === 0) continue;
    if (foreach.failed !== foreach.items || foreach.mail_paused !== foreach.items) return undefined;
    found = true;
  }
  return found ? 'Email skipped. Automated email is paused for the recipients in Contacts.' : undefined;
};

/** Which automation kind failed. The three unattended dispatch paths. */
export type AutomationUnitKind = 'schedule' | 'auto_run' | 'trigger';

export interface AutomationUnitRef {
  readonly kind: AutomationUnitKind;
  /** `schedule_id` / `recipe_id` / `trigger_id` — the row that disarms. */
  readonly id: string;
  /** Always present: every unit runs exactly one recipe, and the deep link is
   *  built from this rather than from a section token. */
  readonly recipe_id: string;
  /** Display name when the caller could resolve one; falls back to `recipe_id`. */
  readonly name?: string | undefined;
}

/** What the caller must do after a failed unattended run. */
export interface AutomationFailureReport {
  /** The unit's failure counter AFTER this run. Unchanged when the run was not
   *  a failure at all. The caller persists it in whichever store it already
   *  owns — this module holds no state. */
  readonly consecutive_failures: number;
  /** Disarm the unit now (`enabled: false` / `auto_disabled: true`). */
  readonly disarm: boolean;
  /** Present ⇒ deliver exactly this. Absent ⇒ stay silent. */
  readonly notice?: NotificationMessage;
  /** Which classification rule produced this. Carried so a surface, an audit row
   *  or a test can say WHY rather than re-derive it. Absent for a non-failure. */
  readonly basis?: AutomationFailureBasis;
  /** ⛔ True ⇒ the run was NOT a failure (a guard tripped and was right to). The
   *  caller must not increment anything, must not disarm, and must not treat the
   *  run as an error on its status row. */
  readonly not_a_failure: boolean;
}

/** `#automation/<recipe-id>` — the legacy deep link the Recipes detail already
 *  uses, which narrows the Automation view to that recipe's rules.
 *
 *  🔑 DELIBERATELY NOT `#automation/<section>/<id>`. The richer form needs a
 *  section token (`auto-run` / `triggers` / `schedules` / `dishes`) whose closed
 *  list lives in the WEBCLIENT, which `backend/` cannot import. Mirroring it
 *  here would be a hand-copied constant that rots silently the day someone
 *  renames a token — the link would 404 with nothing red. The recipe form needs
 *  no mirror and lands on the same rules. */
export const automationRuleLink = (unit: AutomationUnitRef): string =>
  `#automation/${encodeURIComponent(unit.recipe_id)}`;
/** D-402 slice E4b — `#chat/carry-on/<run_id>`: the chat that carries on a run a hand-off stopped
 *  (`chat.execution.carry_on`). The webclient's notice links admit it (`notify-toasts.ts`). */
export const carryOnLink = (run_id: string): string => `#chat/carry-on/${encodeURIComponent(run_id)}`;
/** D-402 slice E4b — what a hand-off's notice offers: its run carried on in Chat, the owner's
 *  ruling (2026-11-17). Its link holds once the automation has stopped too, since re-arming it
 *  without the way the page now needs would only hand off again. */
const handOffFix = (code: string | undefined, run_id: string | undefined): AutomationFix | undefined =>
  code === 'RECIPE_HAND_OFF' && run_id !== undefined && run_id !== ''
    ? { text: 'Open it to carry on in Chat.', link_url: carryOnLink(run_id), stopped_too: true }
    : undefined;

const unitLabel = (unit: AutomationUnitRef): string =>
  unit.name !== undefined && unit.name !== '' ? unit.name : unit.recipe_id;

/** The automation's name as the app writes it outside its recipe's group (`by-recipe.ts`): its recipe's name, after
 *  its dish's own name when it has one (`repo: recued-dev · Watch a repo`; a recipe's only dish has none, D-319).
 *  The owner, of notices titled with a recipe id (`save-mail-attachments failed`), 2026-12-21: *"fix it"*.
 *
 *  ⚠ Takes the lookups as a thunk and swallows their throw: a notice whose name could not be read still goes, under
 *  the recipe id, as before. Undefined when neither name is known. */
export const automationNameOf = (
  lookup: () => {
    readonly recipe?: { readonly metadata?: { readonly name?: unknown } } | null;
    readonly dish?: { readonly name?: unknown } | null;
  },
): string | undefined => {
  let found: ReturnType<typeof lookup>;
  try {
    found = lookup();
  } catch {
    return undefined;
  }
  const words = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  const recipe = words(found.recipe?.metadata?.name);
  const dish = words(found.dish?.name);
  return dish !== undefined && recipe !== undefined ? `${dish} · ${recipe}` : dish ?? recipe;
};

/** The one-line reason, trimmed so a phone notification stays readable. A long
 *  provider message is a document and belongs behind the link. */
const REASON_MAX = 240;
const trimReason = (message: string): string => {
  const flat = message.replace(/\s+/g, ' ').trim();
  if (flat.length <= REASON_MAX) return flat;
  return `${flat.slice(0, REASON_MAX - 1)}…`;
};

/** ⛔ THE NOTICE STATES A FACT AND NEVER A DIAGNOSIS. This module knows that a
 *  run failed and what the failure said; it does not know that a token expired,
 *  that a provider is down, or what the owner should do about it. An
 *  assurance-shaped guess reads as authoritative and is worse than the fact. */
/** D-346 follow-up (2026-11-08) — what a failed run needed, said in its notice with where to
 *  fix it: the pack's page (its sign-in, its programs, its Access tab). The first need that
 *  names its pack; none ⇒ undefined, and the notice keeps the rules link alone. The owner's
 *  ruling: the notice should carry the fix, not only the automation's rules. */
export interface AutomationFix {
  readonly text: string;
  readonly link_url: string;
  /** Link it on the stopped notice too, in place of the automation's rules (a hand-off). */
  readonly stopped_too?: true;
}
export const automationFixFor = (
  needs: readonly RunNeed[] | undefined,
): AutomationFix | undefined => {
  for (const need of needs ?? []) {
    // D-402 slice H3c — a browser to use instead is chosen in the dish's settings, which the notice's own
    // link opens (`automationRuleLink`), and its reason says so: no second link to the same page.
    if (need.kind === 'browser') continue;
    if (need.pack_slug === undefined || need.pack_slug === '') continue;
    const link_url = `#packs/${encodeURIComponent(need.pack_slug)}`;
    switch (need.kind) {
      case 'switch':
        return {
          text: need.entry_keys !== undefined
            ? `What it does in ${need.label ?? 'its pack'} is switched off for you: turn it on under Self (you) on that pack’s Access tab.`
            : `${need.label ?? 'Its pack'} runs a program on your server that is switched off for you: `
              + 'turn it on under Self (you) on its Access tab.',
          link_url,
        };
      case 'program':
        return {
          text: `${need.tool ?? 'A program it runs'} is ${need.problem === 'not_found' ? 'not installed on your server' : 'not ready on your server'}: `
            + 'its pack’s page says what to do.',
          link_url,
        };
      case 'connection':
        return {
          text: need.problem === 'reconnect'
            ? `${need.label ?? need.slot} did not accept its sign-in: reconnect it from its pack’s page.`
            : `${need.label ?? need.slot} is not set up: set it up from its pack’s page.`,
          link_url,
        };
    }
  }
  return undefined;
};

export const describeAutomationFailureNotice = (input: {
  readonly unit: AutomationUnitRef;
  readonly reason: string;
  readonly consecutive_failures: number;
  readonly stopped: boolean;
  readonly threshold: number;
  /** What the run needed and where to fix it (`automationFixFor`), when it named one; for a
   *  hand-off, its run carried on in Chat. */
  readonly fix?: AutomationFix | undefined;
}): NotificationMessage => {
  const label = unitLabel(input.unit);
  const reason = trimReason(input.reason);
  const fix = input.fix === undefined ? '' : `${input.fix.text} `;
  if (input.stopped) {
    const times = input.consecutive_failures === 1
      ? 'after one failure'
      : `after ${input.consecutive_failures} failures`;
    // Stopped, it has to be re-armed from its rules, so the link stays there; the fix is said.
    return {
      title: `${label} has stopped`,
      text:
        `Recued turned this automation off ${times}. ${reason} ${fix}`
        + 'It will not run again until you re-arm it.',
      link_url: input.fix?.stopped_too === true ? input.fix.link_url : automationRuleLink(input.unit),
    };
  }
  return {
    title: `${label} failed`,
    text: `${reason} ${fix}Recued will stop this automation if it fails ${input.threshold} times.`,
    link_url: input.fix?.link_url ?? automationRuleLink(input.unit),
  };
};

/** D-348 §8.7 (ruled 2026-12-20) — how many files an unattended run left unsaved when it completed: the failed
 *  items of its file-saving loops (`runFilesUnsaved`). 0 for a run that failed, was held or skipped its mail, and
 *  for one whose every item failed, which is a total refusal the breaker handles. */
export const filesUnsavedOf = (result: Pick<ExecuteResponse, 'success' | 'errors' | 'steps'>): number => {
  if (!result.success || automatedMailSkipReason(result) !== undefined) return 0;
  if (runYieldIsTotalRefusal(deriveRunYield(result.steps))) return 0;
  return runFilesUnsaved(result.steps);
};

/** `#logs/<run-id>`: the run's own page, whose card says which files were not saved and why. */
export const runLogLink = (run_id: string): string => `#logs/${encodeURIComponent(run_id)}`;

/** D-348 §8.7 (ruled 2026-12-20) — the notice for an unattended run that saved some of its files and not others.
 *  The owner, of an armed save that kept some of an email's files: tell them, and keep it running.
 *
 *  ⛔ NOT A FAILURE: no counter moves and nothing stops, since the run did the rest of its job. One per run, never
 *  one per episode: each run's unsaved files are other files, and the owner saves each by hand. */
export const describeFilesUnsavedNotice = (input: {
  readonly unit: AutomationUnitRef;
  readonly unsaved: number;
  readonly run_id?: string | undefined;
}): NotificationMessage => ({
  title: `${unitLabel(input.unit)} did not save every file`,
  text: `${input.unsaved === 1 ? 'One file' : `${input.unsaved} files`} could not be saved. `
    + 'The run says which and why. The automation keeps running.',
  link_url: input.run_id !== undefined && input.run_id !== '' ? runLogLink(input.run_id) : automationRuleLink(input.unit),
});

/** Decide what a just-failed unattended run means. Pure.
 *
 *  ⚠ `prior_consecutive_failures` is the count BEFORE this run — each caller
 *  reads it from the store it already owns (`circuitStore` for auto-run, the
 *  24h error counter for triggers, a new column for schedules), so this module
 *  never becomes a fourth place failure state lives. */
export const decideAutomationFailure = (input: {
  readonly unit: AutomationUnitRef;
  /** The failing run's first error code, when it reported one. */
  readonly code?: string | undefined;
  /** D-237 — `items_failed === items_total > 0` on a run reporting success. */
  readonly total_refusal?: boolean | undefined;
  /** `presentAutomationFailure(...).userMessage` — already redaction-safe.
   *  ⛔ The notice must carry the PRESENTED text, never the internal one: the
   *  presenter exists to keep server-defect detail out of owner-facing surfaces,
   *  and a notification is the most owner-facing surface there is. */
  readonly reason: string;
  readonly prior_consecutive_failures: number;
  readonly threshold: number;
  /** D-346 follow-up — what the run needed (`ServerExecuteResponse.run_needs`), so its
   *  notice says how to fix it. */
  readonly needs?: readonly RunNeed[] | undefined;
  /** D-402 slice E4b — the failing run's id (`ServerExecuteResponse.run_id`, or a thrown failure's),
   *  so a hand-off's notice can carry that run on in Chat. */
  readonly run_id?: string | undefined;
}): AutomationFailureReport => {
  const disposition = classifyAutomationFailure({
    code: input.code,
    total_refusal: input.total_refusal,
  });
  if (disposition.kind === 'not_a_failure') {
    return {
      consecutive_failures: input.prior_consecutive_failures,
      disarm: false,
      not_a_failure: true,
    };
  }
  const consecutive_failures = input.prior_consecutive_failures + 1;
  const disarm = disposition.stop === 'first_failure'
    || consecutive_failures >= input.threshold;
  // One per episode: the first failure after a success opens it, the disarm
  // closes it. A `first_failure` disposition is both at once and must send ONE
  // notice — the stopped one, which is the more informative of the two.
  const notify = disarm || consecutive_failures === 1;
  return {
    consecutive_failures,
    disarm,
    basis: disposition.basis,
    not_a_failure: false,
    ...(notify
      ? {
        notice: describeAutomationFailureNotice({
          unit: input.unit,
          reason: input.reason,
          consecutive_failures,
          stopped: disarm,
          threshold: input.threshold,
          fix: handOffFix(input.code, input.run_id) ?? automationFixFor(input.needs),
        }),
      }
      : {}),
  };
};

/** Deliver one best-effort notice. Returns false only when the transport itself
 *  refused; a scheduler tick must never depend on this result, and an owner
 *  channel that is down must never turn a recorded failure into an unhandled
 *  rejection. */
export const deliverAutomationFailureNotice = async (
  notice: NotificationMessage,
  notify: Pick<NotificationBlock, 'notify'>['notify'],
): Promise<boolean> => {
  try {
    await notify(notice);
    return true;
  } catch {
    return false;
  }
};
