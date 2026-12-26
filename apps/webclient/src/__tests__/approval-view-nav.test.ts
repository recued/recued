/** 2026-12-25 — the tabs of Approvals. The third one was called "Atomic local changes". */
import { describe, expect, it } from 'vitest';

import { createApprovalViewNav } from '../approvals/review-layout.js';
import { allOf, fakeDocument, type FakeEl } from '../kitchen/__tests__/kitchen-fake-dom.js';

describe('the tabs of Approvals', () => {
  it('are named for a person, and the open one is marked', () => {
    const nav = createApprovalViewNav(fakeDocument(), 'changes') as unknown as FakeEl;
    expect(allOf(nav).filter((el) => el.tag === 'a').map((link) => [link.textContent, link.getAttribute('aria-current')])).toEqual([
      ['Pending', null], ['Runs you have looked at', null], ['Changes made together', 'page'],
    ]);
  });
});
