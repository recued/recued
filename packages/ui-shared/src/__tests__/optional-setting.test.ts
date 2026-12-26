/** A box that may stay blank: its page says so once. */
import type { VariableDefault } from '@recued/contracts';
import { expect, it } from 'vitest';

import { renderVariableWidget, toWidgetShape } from '../variable-widgets.js';

it.each([
  ['Owner', true, 1],
  ['Owner (optional)', true, 1],
  ['Owner', false, 0],
])('the label "%s" of a setting that is optional: %s says so %i times', (label, optional, times) => {
  const shown = renderVariableWidget(toWidgetShape('owner', { label, type: 'string', optional } as unknown as VariableDefault));
  expect(shown.replace(/<[^>]*>/g, '').match(/optional/gi) ?? []).toHaveLength(times);
});
