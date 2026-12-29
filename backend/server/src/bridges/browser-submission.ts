import type { BrowserSubmission } from '@recued/contracts';

/** The same short verdict goes into the recipe error and the agent's header.
 * Only the separately bounded error/view carries any page-supplied text. */
export function submissionStop(submission: BrowserSubmission): string {
  const script = submission.observation?.script_error ? ' The page raised a JavaScript error during submission.' : '';
  switch (submission.reason) {
    case 'confirmation_observed': return '';
    case 'native_validation': return 'Browser validation blocked the form. Correct the invalid input before trying again.';
    case 'failure_condition': return 'The submission matched the failure condition.' + script + ' Do not resubmit automatically.';
    default: return 'Form submission unverified.' + script + ' Do not resubmit. Report the uncertainty and ask for human verification.';
  }
}
