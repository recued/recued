/** 2026-11-27 — a native disclosure, as the server reads it from the Bridge's capture, passes the contract it is
 *  checked against. `6af5b315fc` made a `details` with no `summary` its own target (`browserInteractionTargets`), while
 *  the contract's check (`isBrowserInteractionTargets`) still allowed a disclosure's state, and its click, only on a
 *  `summary`. So every capture holding one was refused, and with it the page's targets, everywhere they are checked
 *  (`browser-current-context.ts`, `browser-post-action.ts`, `browser-read-continuation.ts`). Each half read right
 *  alone; only the real-Chrome test, which checks the pair, failed. */
import { describe, expect, it } from 'vitest';
import { isBrowserInteractionTargets, type BrowserInteractionTargets } from '@recued/contracts';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';

/** One capture as the Bridge sends it: refs on what can be acted on, a disclosure's state on its toggle. */
const capture = (body: string): BrowserInteractionTargets =>
  browserInteractionTargets(`<main>${body}</main>`, { whole: true, truncated: false });
const ownToggle = '<details ref="e1" data-recued-summary-expanded="false"><p>Stamp AT-618</p></details>';

describe('a native disclosure, as the server reads it, passes the contract', () => {
  it('a details with no summary is its own toggle, labelled as Chrome draws it', () => {
    const targets = capture(ownToggle);
    expect(targets.items).toEqual([expect.objectContaining({ ref: 'e1', tag: 'details', label: 'Details', actions: ['click'],
      expanded: false })]);
    expect(isBrowserInteractionTargets(targets)).toBe(true);
  });

  it('a summary keeps its own words and its state', () => {
    const targets = capture('<details open><summary ref="e1" data-recued-summary-expanded="true">Remote schedule</summary>'
      + '<p>Other stamp</p></details>');
    expect(targets.items).toEqual([expect.objectContaining({ ref: 'e1', tag: 'summary', label: 'Remote schedule',
      actions: ['click'], expanded: true })]);
    expect(isBrowserInteractionTargets(targets)).toBe(true);
  });

  it('no other tag carries a state, and a details without one is no toggle', () => {
    const targets = capture(ownToggle);
    const item = targets.items[0]!;
    expect(isBrowserInteractionTargets({ ...targets, items: [{ ...item, tag: 'section' }] })).toBe(false);
    expect(isBrowserInteractionTargets({ ...targets, items: [{ ...item, tag: 'button', label: 'Change stamp' }] })).toBe(false);
    const { expanded: _expanded, ...stateless } = item;
    expect(isBrowserInteractionTargets({ ...targets, items: [stateless] })).toBe(false);
  });
});
