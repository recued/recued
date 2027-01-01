/** Why a run the owner had approved in advance did not do it, 2026-12-31: one sentence for the message about it and for its schedule's row. */
import { expect, it } from 'vitest';

import { preapprovalEndReason } from '../index.js';

it.each([
  ['its time passed before it began', 'preapproval_expired', false, undefined, 'Recued could not start it in time, for example because the computer was asleep.'],
  ['its time ran out on the way', 'preapproval_expired', true, undefined, 'Its time ran out before it was done.'],
  ['something changed before it began', 'preapproval_stale', false, undefined, 'Something it depends on changed after it was shown, so it did not run.'],
  ['something changed on the way', 'preapproval_stale', true, 'This run was stopped.', 'Something it depends on changed after it was shown, so it was stopped there.'],
  ['taken back on the way', 'preapproval_cancelled', true, undefined, 'It was taken back before it was done.'],
  ['it failed and said why', 'member_failed', true, 'The invoice is closed.', 'The invoice is closed.'],
  ['it failed and nothing is left of why', 'member_failed', true, undefined, 'One of its actions failed, so it was stopped there.'],
  ['no rule of an approval stopped it', null, true, 'The recipe is not installed.', 'The recipe is not installed.'],
  ['nothing at all is known', null, true, undefined, 'It was stopped before it was done.'],
  ['an approval stopped it, whatever the run said', 'preapproval_limit_exceeded', true, 'The run failed.', 'It came to more than the yes covered, so it was stopped.'],
  ['the server has no sentence for it', 'some_new_code', true, undefined, 'It was stopped before it was done.'],
] as const)('%s', (_what, reason, begun, said, text) => {
  expect(preapprovalEndReason(reason, begun, said)).toBe(text);
});
