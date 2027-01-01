/** 2026-11-20 (the owner: "go ahead") — whether a failed recipe run's actions are all accounted for, so the answer
 *  needs no "did not confirm completion" notice (`presentAnswer`, `chat-turn-executor.ts`, from `9fbd4deb4`).
 *
 *  The notice is for an action whose outcome is unknown: it may have taken effect or not. A browser batch keeps its
 *  own record of that (`batch_progress`, `bridges/dom-adapter.ts`). For each action step it counts the times the
 *  action was attempted and acknowledged. It calls the batch unconfirmed when a code says delivery was uncertain, the
 *  page was not the one asked for, or an attempted action went unacknowledged, and then it reports the page state
 *  as `unknown`. Outside those cases the outcome is known:
 *  - nothing was attempted: a refusal before any action (the binding mismatch "No batch steps ran"; a target that is
 *    not an editable field; no control by that name), whatever the page's last state;
 *  - every attempted action was acknowledged, and what failed was a check: a wait whose condition did not show;
 *  - the failed step was sent once and the page answered that its target was not there (`DOM_SELECTOR_NOT_FOUND`,
 *    "The page changed since it was inspected"): the Bridge found nothing to act on;
 *  - 2026-11-20, later: the failed step was a click sent once that the Bridge did not carry out because something
 *    covered its element (`click_obstruction`, `executed: false`: "Something else on the page covers it … so it was
 *    not clicked"). A P run on `a5c8a9dcf` failed on the notice alone after one, its note saved correctly
 *    (`…-P-plain-wait-a5c8a9dcf`, r3).
 *  - 2026-11-20, later still (the owner: "go ahead, fix the DOM_WRITE_FAILED notice too"): the failed step was text sent
 *    once to an element that takes none. The page refused it, and the host's fresh, whole read of the same document
 *    shows a control that only clicks (`control_correction`: a link, a button), which the Bridge's write has nothing to
 *    type into. A P run on `2c22c26b9` saved its note correctly and failed on the notice alone after typing into a link
 *    (`…-P-brief-windows-2c22c26b9`, D64-r3).
 *  - 2026-11-21 (the owner: "c yes"): the failed step was text sent once to a field behind the dialog open on the page.
 *    The page refused it, and the host's fresh, whole read after the refusal shows the target outside the open dialog
 *    (`control_blocked`); the Bridge types into nothing there. Two P runs on `e1258fbca` (T64-r3 and r4).
 *  - 2026-11-21: one of these with the page gone since it was read, which leaves the page's state unknown but not the
 *    step's: it found nothing to act on. Two P runs (A128-r2 and r4).
 *  - 2026-12-24: no step reached anything: every step that ran only computes (a transform or a guard), so the run
 *    stopped at a check of its own (`onlyComputed`). And a run refused for a pack that is not installed, which never
 *    started (`refusedForPack`). A repair shop's owner asked "Whom should we contact today?"; the AI also tried the
 *    staff's own list, which refuses everybody else at its first step, and a right answer opened with the notice.
 *  A later read then shows the state. The host counts an action as attempted when it sends it and acknowledged when
 *  the page confirms it, so a refusal and a lost answer have the same counts; the code tells them apart, and only
 *  for one attempt (a second could follow a first whose answer was lost).
 *
 *  Measured on browser task P (2026-11-20). Six runs failed on the notice alone, each with a correct answer behind
 *  it, and every one was raised by one of those kinds (`recued-bridge-vs-browser-use/results/analysis/`):
 *  - three on the release candidate `8913dedde` (`2026-11-20-P-release-candidate-8913dedde`);
 *  - one with the navigation rules (`…-P-navigation-rules-pj86u2m8`);
 *  - two on `6eb71cdae`, after the first cut of this rule left the last two kinds out
 *    (`…-P-release-candidate-6eb71cdae`).
 *
 *  ⚠ A run with no such record keeps the notice. That covers a dispatch failure, a run in which an ingredient ran that
 *  is not a browser batch, a step error without `batch_progress`, and anything unreadable. Unknown is the default. */

import { isOpTermRefusal, readBrowserFailure, type ChatDispatchResult, type RecipeErrorCode } from '@recued/contracts';
import { appChangeNotice } from './app-change-error.js';

/** What a failure says of itself when it says nothing. */
const SAYS_NOTHING = /^(the )?(run|call|action) (failed|did not complete)\.?$/iu;
const WHY_MAX = 200;

/** 2026-12-25 — the error inside a run's result that came back as text: a run the owner approved hands the conversation its whole
 *  result as JSON, cut to a length (`returned`, `chat-held-results.ts`), and the line above the answer read
 *  "ended with an error: {"recipe_id":"send-composed-mail",…". The first error's message, or nothing: never the data. Any other
 *  text is the error's own words already. */
export const errorWordsIn = (detail: string): string => {
  if (!/^\s*\{/u.test(detail)) return detail;
  const from = detail.search(/"(?:error|errors|run_failed)"\s*:\s*[[{]/u);
  const said = from < 0 ? null : /"(?:message|detail)"\s*:\s*("(?:[^"\\]|\\.)*")/u.exec(detail.slice(from));
  try { return said === null ? '' : JSON.parse(said[1]!) as string; } catch { return ''; }
};

/** 2026-12-25 — an error's own words as a sentence of a message: one line, at most 200 characters, closed. Undefined when it
 *  only repeats that something failed. The caller takes keys and addresses' queries out first (`failureDetailForRecord`). */
export const failedActionWhy = (detail: string | undefined): string | undefined => {
  const line = detail?.replace(/\s+/gu, ' ').trim() ?? '';
  if (line === '' || SAYS_NOTHING.test(line)) return undefined;
  const chars = Array.from(line);
  if (chars.length > WHY_MAX) return `${chars.slice(0, WHY_MAX - 1).join('').trimEnd()}…`;
  return /[.!?…]["”’)]?$/u.test(line) ? line : `${line}.`;
};

export interface UnconfirmedAction {
  /** What was tried, as its owner reads it (`calledActionTitle`). */
  readonly title?: string | undefined;
  readonly why?: string | undefined;
  /** A change the app answered with an error has its own notice, including the caution. */
  readonly app_error?: string | undefined;
  /** The same tool also ran without an error in the turn: what is to check is whether it was done twice. */
  readonly ran_too?: boolean;
  /** It was an email, and its error proves that it did not go out (`emailNotSent`). */
  readonly not_sent?: EmailNotSent | undefined;
}

/** 2026-12-25 — what stands above an answer whose turn tried an action that ended with an error: which action, and why. It said
 *  "An action attempt returned an error and did not confirm completion", which names neither, on the page and on a phone. The
 *  action may have taken effect all the same, so it still says to check. ⚠ Part of the stored answer, which the AI reads in its
 *  next turn. */
export const unconfirmedActionNotice = (actions: ReadonlyArray<UnconfirmedAction>): string => {
  // A call can appear both among the turn's earlier calls and on its final answer. Say it once.
  const said = [...new Map(actions.map(action => [JSON.stringify([action.title, action.app_error ?? action.why]), action] as const)).values()];
  const notices = said.flatMap(action => action.app_error === undefined ? []
    : [appChangeNotice(action.app_error, action.title, action.ran_too === true)]);
  if (notices.length > 0) {
    const others = said.filter(action => action.app_error === undefined);
    if (others.length > 0) notices.push(unconfirmedActionNotice(others));
    return notices.join('\n');
  }
  const named = ({ title }: UnconfirmedAction): string => title === undefined ? 'An action' : `“${title}”`;
  const only = said.length === 1 ? said[0] : undefined;
  if (only !== undefined) {
    const why = only.why === undefined ? '.' : `: ${only.why}`;
    const again = only.ran_too === true;
    const failed = again ? `One try of ${only.title === undefined ? 'an action' : named(only)} ended with an error${why}`
      : `${named(only)} ended with an error${only.not_sent === undefined ? ', so it may not have gone through' : ''}${why}`;
    // Nothing else ran and the email did not go: there is nothing to check.
    if (only.not_sent === 'alone') return failed;
    return `${failed} ${again ? 'Check that it was not done twice.'
      : only.not_sent === 'after_other_steps' ? 'Check what it had done before that, before you ask for it again.'
        : 'Check before you ask for it again.'}`;
  }
  return [said.every(({ not_sent }) => not_sent === 'alone') ? 'These ended with an error:'
    : 'These ended with an error, so they may not have gone through. Check before you ask for them again:',
    ...said.map(action => `- ${named(action)}${action.why === undefined ? '' : `: ${action.why}`}`)].join('\n');
};

/** The codes the batch itself calls unconfirmed, whatever its counts say. */
const UNCERTAIN_DELIVERY: ReadonlySet<string> = new Set(['ACTION_DELIVERY_UNCERTAIN', 'DOM_PAGE_NOT_MATCHING']);

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Text the page refused for an element that takes none: refused (`post_action.action_status`), with the correction
 *  the host attaches only when a fresh, whole read of the same document shows the element as a control that clicks
 *  (`fillTargetCorrection`, `bridges/dom-adapter.ts`). A text an editor did not take is refused too, but carries no
 *  correction: the field was typed into, so it stays unknown. */
const typingRefusedByControl = (error: Record<string, unknown>): boolean => {
  if (error.code !== 'DOM_WRITE_FAILED') return false;
  const details = record(error.details);
  const correction = record(details?.control_correction);
  const supported = correction?.supported_actions;
  return record(details?.post_action)?.action_status === 'refused' && correction?.requested_action === 'type'
    && Array.isArray(supported) && !supported.includes('type');
};

/** 2026-11-21 (the owner: "c yes") — text the page refused for a field behind the dialog open on it: refused, with the
 *  host's record that a fresh, whole read after the refusal shows the target outside the open dialog
 *  (`control_blocked`, `fillTargetBlocked`). The Bridge's write types into nothing outside an open dialog. On browser
 *  task P two runs saved and checked their note and failed on the notice alone after one
 *  (`recued-bridge-vs-browser-use/results/analysis/2026-11-21-P-calibration-F-ec66850f1`, T64-r3 and r4). */
const typingRefusedForDialog = (error: Record<string, unknown>): boolean => {
  if (error.code !== 'DOM_WRITE_FAILED') return false;
  const details = record(error.details);
  const blocked = record(details?.control_blocked);
  return record(details?.post_action)?.action_status === 'refused' && blocked?.requested_action === 'type'
    && blocked.blocked_by === 'dialog';
};

/** The failed step's own answer says it was not carried out: its target was not there, a click its element was
 *  covered for was not made, or text was refused by an element that takes none or one behind an open dialog. */
const notCarriedOut = (error: Record<string, unknown>): boolean => error.code === 'DOM_SELECTOR_NOT_FOUND'
  || record(record(error.details)?.click_obstruction)?.executed === false
  || (record(error.details)?.target_mismatch !== undefined && record(error.source)?.ingredient_slug === 'dom-act'
    && readBrowserFailure({ code: error.code, browser_failure: { slug: 'dom-act', details: error.details } })?.details.target_mismatch !== undefined)
  || typingRefusedByControl(error) || typingRefusedForDialog(error);

/** D-410 slice 1c — a call refused because it contradicts the record it settles. The gate refused it before it
 *  dispatched anything (§3.4, 11), so nothing was attempted. Read from the refusal's carrier, never its message.
 *  Found by the slice's live drive: the owner's chat answered a refused run, and a refused direct call, with "did
 *  not confirm completion" above the refusal's own words. */
const refusedAtRecord = (error: Record<string, unknown>): boolean =>
  error.code === 'REFUSED_BY_RECORD' && isOpTermRefusal(record(error.details)?.refusal);

/** One step's error: known only when its batch says what ran, and every attempted action was acknowledged, or when the
 *  gate refused it at its record before anything ran. */
const knownStepError = (error: Record<string, unknown>): boolean => {
  if (refusedAtRecord(error)) return true;
  if (typeof error.code === 'string' && UNCERTAIN_DELIVERY.has(error.code)) return false;
  const progress = record(record(error.details)?.batch_progress);
  if (progress === undefined || !Array.isArray(progress.effects)) return false;
  // Nothing attempted: what the page showed last cannot make an action's outcome unknown.
  if (progress.effects.length === 0) return true;
  // 2026-11-21 — nor does a page the failed step itself found gone ("The page has reloaded, gone to another address or
  //   closed since it was read"), which leaves the page's state unknown: that step did nothing, and the effects below
  //   still have to account for every other action. On P two runs failed on the notice alone after one
  //   (`…-P-brief-windows-2c22c26b9`, A128-r2 and r4).
  if (progress.page_state === 'unknown' && !notCarriedOut(error)) return false;
  return progress.effects.every((entry) => {
    const effect = record(entry);
    if (effect === undefined || typeof effect.attempted !== 'number' || effect.attempted < 1) return false;
    if (effect.acknowledged === effect.attempted) return true;
    // The failed step, sent once, was not carried out: nothing to act on, covered and not clicked, or nothing to type
    // into. Nothing done.
    return notCarriedOut(error) && effect.step === progress.failed_step && effect.attempted === 1 && effect.acknowledged === 0;
  });
};

/** 2026-12-24 — no step reached anything outside the run. The engine logs every step it ran, with its kind
 *  (`StepLog.type`); a transform and a guard only compute, and a skipped step did not run. ⛔ A closed list: an ingredient
 *  that ran, a prefetch (an ingredient too) or a kind added later leaves the outcome unknown. */
const ONLY_COMPUTES: ReadonlySet<unknown> = new Set(['transform', 'guard']);
const onlyComputed = (steps: readonly unknown[]): boolean => steps.every((step) => {
  const ran = record(step);
  return ran !== undefined && (ran.skipped === true || ONLY_COMPUTES.has(ran.type));
});

/** Whether a failed run's result (`ChatDispatchResult.result` beside `run_failed`) accounts for every action it
 *  attempted: each step error carries its batch record, and none leaves an action's outcome unknown. Or no step that
 *  ran could act at all. */
export const failedRunEffectsKnown = (result: unknown): boolean => {
  const steps = record(result)?.steps;
  if (!Array.isArray(steps)) return false;
  const errors = steps.map((step) => record(record(step)?.error)).filter((error) => error !== undefined);
  return errors.length > 0 && (onlyComputed(steps) || errors.every(knownStepError));
};

/** 2026-12-25 — the codes of an email that certainly did not go out: its account refused it, never reached its server or was never
 *  asked. A send nobody can be sure of has a code of its own, `ACTION_DELIVERY_UNCERTAIN` (`mailSendFailure`,
 *  `packages/ingredients/src/kernel.ts`), and one whose copy for the Sent folder failed did go (`MAIL_SEND_APPEND_FAILED`). */
const EMAIL_NOT_SENT: ReadonlySet<unknown> = new Set<RecipeErrorCode>(['MAIL_SEND_NETWORK_FAILED', 'MAIL_SEND_AUTH_FAILED',
  'MAIL_SEND_RECIPIENT_INVALID', 'MAIL_SEND_MESSAGE_REFUSED', 'MAIL_SEND_NOT_CAPABLE', 'MAIL_SEND_SELF_LOOP_TO',
  'MAIL_SEND_ATTACHMENT_UNRESOLVABLE']);

/** `alone`: the run did nothing but try that email. `after_other_steps`: something ran before it, and may have acted. */
export type EmailNotSent = 'alone' | 'after_other_steps';

/** 2026-12-25 — whether a failed run ended at an email that certainly did not go out. On a real server, with the mail server switched
 *  off, the line above the answer read "ended with an error, so it may not have gone through: The outgoing mail server could not be
 *  reached, so nothing was sent. Check before you ask for it again." The result is the run's, or its text as an approved run hands
 *  it back (`errorWordsIn`); a text cut short says nothing. */
export const emailNotSent = (result: unknown): EmailNotSent | undefined => {
  let run: unknown = result;
  if (typeof result === 'string') { try { run = JSON.parse(result) as unknown; } catch { return undefined; } }
  const steps = record(run)?.steps;
  if (!Array.isArray(steps)) return undefined;
  const failed = steps.filter((step) => record(record(step)?.error) !== undefined);
  if (failed.length === 0 || !failed.every((step) => EMAIL_NOT_SENT.has(record(record(step)?.error)?.code))) return undefined;
  return onlyComputed(steps.filter((step) => !failed.includes(step))) ? 'alone' : 'after_other_steps';
};

/** 2026-12-24 — a run or a schedule refused for a pack that is not installed: refused whole, before its first step
 *  (`pack_not_installed`, `execute-handler.ts`). It carries the packs as data, whether it comes back as the refusal or,
 *  offered to the owner, as a result (`install-offers/needed-packs.ts`). */
const refusedForPack = (dispatched: ChatDispatchResult): boolean => (dispatched.missing_packs?.length ?? 0) > 0;

/** D-410 slice 1c — a direct call the gate refused at its record: its result carries the record to fix
 *  (`refusedAtRecord`, `chat-tool-handlers.ts`), which only such a refusal makes. Nothing was attempted.
 *  2026-12-22 — nor did a pack's action that only reads change anything, whatever became of it: a web search refused for one
 *  wrong field put the notice before an answer that had nothing to do with it.
 *  2026-12-24 — nor did a run refused for a pack that is not installed (`refusedForPack`), nor a recipe whose every step
 *  only reads, refused or failed: a web search that timed out put the notice before a scheduled request's answer. */
export const refusedCallEffectsKnown = (dispatched: ChatDispatchResult): boolean =>
  refusedForPack(dispatched) || dispatched.only_read === true || (!dispatched.ok && (dispatched.fixes ?? []).some((fix) => {
    const need = record(record(fix)?.need);
    return record(fix)?.kind === 'run_need' && need?.kind === 'record' && isOpTermRefusal(need.refusal);
  }));
