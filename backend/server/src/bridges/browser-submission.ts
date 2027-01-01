import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { BridgeFormGuard, BrowserFailureDetails, BrowserSavedCheck, BrowserSubmission } from '@recued/contracts';

// A Chat turn shares only opaque attempt ids across its tool calls. Page
// handles and selectors can both change without the actual form changing.
const stoppedForms = new AsyncLocalStorage<Set<string>>();
export function withBrowserSubmissionGuard<T>(blocked: Set<string>, execute: () => T): T {
  return stoppedForms.run(blocked, execute);
}
export function browserFormGuard(action: string, observe = false): BridgeFormGuard | undefined {
  const blocked = stoppedForms.getStore();
  if (!blocked || (!observe && !blocked.size) || !['click', 'press', 'submit'].includes(action)) return;
  return { attempt: randomUUID(), blocked: [...blocked] };
}
export function stopBrowserForm(attempt: string | undefined): void {
  if (attempt) stoppedForms.getStore()?.add(attempt);
}

/** The parser has bound the literal directory to the editor's origin.
 * Never turn a page-supplied link, query, fragment or arbitrary path into a GET. */
export function matchesCreatedRecord(base: string, shape: NonNullable<BrowserSavedCheck['from_navigation']>,
  editor: string, landed: string): boolean {
  if (landed.length > 2_048 || !landed.startsWith(base) || landed === editor.split(/[?#]/)[0]) return false;
  const suffix = landed.slice(base.length);
  return shape === 'id' ? /^[1-9][0-9]{0,19}$/.test(suffix)
    : /^[1-9][0-9]{0,19}\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,159}$/.test(suffix);
}

export function recordStop(reason: NonNullable<BrowserFailureDetails['record_failure']>): string {
  return `I could not verify the current record (${reason}). No edit was requested. Check the record before resuming.`;
}

export function beforeChangeStop(reason: NonNullable<BrowserFailureDetails['before_change']>): string {
  return reason === 'already_present'
    ? 'A requested change was already present. I stopped before editing or submitting the form.'
    : 'I could not verify the original record. I stopped before editing or submitting the form.';
}

/** The same short verdict goes into the recipe error and the agent's header.
 * Only the separately bounded error/view carries any page-supplied text. */
export function submissionStop(submission: BrowserSubmission): string {
  const script = submission.observation?.script_error ? ' The page raised a JavaScript error during submission.' : '';
  switch (submission.reason) {
    case 'confirmation_observed':
    case 'saved_state_observed': return '';
    case 'saved_state_unverified': {
      const issue = {
        read_failed: 'the record could not be read',
        destination_unverified: 'the submission did not establish an address for the new record within the expected path',
        unexpected_document: 'the browser reached a different document',
        response_unverified: 'the record page lacked a successful HTTP response',
        page_incomplete: 'the record page was incomplete or still loading',
        record_ambiguous: 'the record and its fields could not be identified uniquely',
        identity_mismatch: 'the record identity did not match',
        value_mismatch: 'a displayed field differed from the expected value',
        control_unverified: 'the reopened form did not establish the requested controls and their current state',
        control_mismatch: 'a control in the reopened form differed from the expected state',
        append_count_mismatch: 'the list did not grow by exactly one item',
        unexpected_change: 'other content in the selected record also changed',
      }[submission.issue];
      return `A new confirmation appeared, but ${issue}. The save is unverified. Do not resubmit until you have checked the record.`;
    }
    case 'native_validation': return 'Browser validation blocked the form. Correct the invalid input before trying again.';
    case 'failure_condition': return 'The submission matched the failure condition.' + script + ' Do not resubmit automatically.';
    default: return 'Form submission unverified.' + script + ' Do not resubmit. Report the uncertainty and ask for human verification.';
  }
}
