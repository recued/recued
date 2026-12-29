import { expect, test, type Page } from '@playwright/test';
import type { YoursSnapshot } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const openEditor = async (page: Page, rhythms: boolean) => {
  // A saved date one day ahead on the owner's calendar, already past on this device.
  await page.clock.setFixedTime(new Date('2032-01-03T12:00:00Z'));
  const snapshot: YoursSnapshot = {
    assets: [{ id: 'guitar', name: 'Play guitar', class_id: 'pursuit', status: 'active', source_id: 'recued.asset',
      last_seen_at: 1, sync_state: 'live', conflict_policy: 'recued_wins', created_at: 1, updated_at: 1, dates: { target_on: '2032-01-01' },
      readings: {}, observations: {}, values: [], anchors: [], attributes: {}, settings: {}, rules: [], field_sources: {},
      retirement: 'part', audience: 'owner', sphere: 'personal' }],
    pursuits: 'only', ...(rhythms ? { pursuit_rhythms: true as const } : {}), asset_lending_availability: { today: '2031-12-31' },
    related_assets: [], total_assets: 1, classes: [], proposals: [], total_proposals: 0, occurrences: [], occasions: [], episodes: [],
    sources: [], suppressions: [], unmatched_replies: [], phone_ready: false, sphere_placements: [],
    intake: { emails_read: 0, receipts_found: 0, likely_assets: 0, last_scan_at: null },
    settings: { digest: 'off', last_time: 'off', measures: false },
  };
  await page.addInitScript(result => Object.assign(window, {
    __connectionsFixture: (method: string) => method === 'yours.read' ? { result } : undefined,
  }), snapshot);
  await page.goto(`${HARNESS_URL}?yours=demo#yours/pursuits`);
  await page.getByRole('button', { name: 'Play guitar', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Play guitar', exact: true }).click();
  const form = page.locator('[data-yours-pursuit-editor]');
  const target = form.getByLabel('Target date (optional)', { exact: true });
  const hint = form.getByRole('status').filter({ hasText: 'Name each one after this pursuit' });
  await expect(target).toHaveValue('2032-01-01');
  return { target, hint };
};

test('a server with the older pursuit form gets no calendar hint', async ({ page }) => {
  const { hint } = await openEditor(page, false);
  await expect(hint).toHaveCount(0);
});

test('the calendar hint follows the target day without replacing the input or repeating an announcement', async ({ page }) => {
  const { target, hint } = await openEditor(page, true);
  await expect(hint).toBeVisible();
  await target.fill('2032-01-28');
  await expect(hint).toHaveCount(0);
  await target.focus();
  await target.fill('2032-01-27');
  await expect(hint).toBeVisible();
  await expect(target).toBeFocused();
  await expect(target).toHaveValue('2032-01-27');
  const updates = await hint.evaluate(status => {
    const input = document.activeElement;
    if (!(input instanceof HTMLInputElement)) throw new Error('The date lost focus.');
    const changes = new MutationObserver(() => {});
    changes.observe(status, { childList: true, subtree: true, characterData: true });
    input.value = '2031-12-31';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const edits = changes.takeRecords().length;
    changes.disconnect();
    // In the wide form the count sits beside the date. Its fields must not push this note below the whole column.
    const field = input.getBoundingClientRect();
    const note = status.getBoundingClientRect();
    const underDate = note.top >= field.bottom && note.left >= field.left && note.right <= field.right;
    // It stands in the date's bold label, and is a note like the others.
    const plain = getComputedStyle(status).fontWeight === '400';
    return { edits, sameInput: document.activeElement === input, sameHint: status.isConnected, underDate, plain };
  });
  expect(updates).toEqual({ edits: 0, sameInput: true, sameHint: true, underDate: true, plain: true });
  await expect(hint).toBeVisible();
  await target.fill('');
  await expect(hint).toHaveCount(0);
});
