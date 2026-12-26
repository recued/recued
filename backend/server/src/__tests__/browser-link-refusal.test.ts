import { bridgeElementChangedMessage } from '@recued/contracts';
import { expect, it } from 'vitest';
import { projectBrowserAgentEvidence } from '../browser-agent-evidence.js';

const source = { recipe_id: 'act-on-web-page', step_id: 'act', ingredient_slug: 'dom-act' };
const destination = bridgeElementChangedMessage('e2', 'a different link destination', 'the original one');
const explanation = 'The destination of link e2 changed. Nothing was clicked in this step.';

it('explains a stopped click in both copies of a batch error without changing its evidence or audit', () => {
  const prefix = 'Stopped at step 2 of 3: ';
  const suffix = ' Step 1 was confirmed complete.';
  const details = { batch_progress: { total_steps: 3, failed_step: 2, completed_steps: [1] } };
  const error = { error_id: 'refused', source, code: 'DOM_SELECTOR_NOT_FOUND', message: prefix + destination + suffix, details };
  const input = { recipe_id: source.recipe_id, success: false, errors: [error], steps: [{ id: 'act', error: { ...error } }] };
  const saved = structuredClone(input);
  const projected = projectBrowserAgentEvidence(input);
  const expected = { ...saved.errors[0], message: prefix + explanation + suffix };
  expect(projected.errors).toEqual([expected]);
  expect(projected.steps).toEqual([{ id: 'act', error: expected }]);
  expect(input).toEqual(saved);
});

it('keeps a plain step error consistent and never infers a destination change from matching labels', () => {
  const project = (message: string) => projectBrowserAgentEvidence({
    recipe_id: source.recipe_id, success: false, errors: [{ code: 'DOM_SELECTOR_NOT_FOUND', source, message }], steps: [{ error: message }],
  });
  expect(project(destination)).toMatchObject({ errors: [{ message: explanation }], steps: [{ error: explanation }] });
  const legacy = bridgeElementChangedMessage('e2', '“Open list”', '“Open list”');
  expect(project(legacy).errors[0]?.message).toBe(legacy.replace(' Inspect it again.', ''));
});
