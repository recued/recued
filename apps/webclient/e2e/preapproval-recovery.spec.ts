import { test, expect } from '@playwright/test';
import { PREAPPROVAL_LIMITS, PREAPPROVAL_PROTOCOL_VERSION, type PreapprovalInspection,
  type PreapprovalReview } from '@recued/contracts';
import { FIXED_NOW, HARNESS_URL } from './helpers/full-app.js';
import { approveReview, openPreapproval, preapproval, refreshReview } from './helpers/preapproval-recovery-fixture.js';
const unloadGuarded = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true }); dispatchEvent(event); return event.defaultPrevented;
});
let pageErrors: string[];
test.beforeEach(({ page }) => { pageErrors = []; page.on('pageerror', error => pageErrors.push(error.message)); });
test.afterEach(() => { expect(pageErrors).toEqual([]); });

test('refresh preserves a scope draft until its reviewed context changes', async ({ page }) => {
  await openPreapproval(page);
  const http = preapproval(page).locator('[data-preapproval-member="pam_http"]'); await http.uncheck();
  await refreshReview(page).click(); await expect(http).not.toBeChecked(); await expect(approveReview(page)).toBeDisabled();
  expect(await unloadGuarded(page)).toBe(true);
  const dialogs: string[] = []; page.once('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await page.evaluate(() => window.__app.setHash('#yours')); await expect.poll(() => dialogs.length).toBe(1);
  await expect(page).toHaveURL(/#approvals\/preapproval\/pap_browser$/u);
  await page.evaluate(() => {
    const state = JSON.parse(sessionStorage.getItem('recued-test-preapproval')!);
    state.review.revision++; state.review.review_digest = 'changed-review'; state.review.members[0].arguments.subject = 'Changed quarterly report';
    sessionStorage.setItem('recued-test-preapproval', JSON.stringify(state));
  });
  await refreshReview(page).click(); await expect(http).toBeChecked(); await expect(preapproval(page)).toContainText('Changed quarterly report');
  expect(await unloadGuarded(page)).toBe(false); await http.uncheck();
  await preapproval(page).getByRole('button', { name: 'Save selection', exact: true }).click();
  await expect(approveReview(page)).toBeEnabled(); expect(await unloadGuarded(page)).toBe(false);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('the selection counts required reads, restores an empty draft and saves only independent choices', async ({ page }) => {
  await openPreapproval(page, { resources: true });
  await page.setViewportSize({ width: 390, height: 480 });
  const review = preapproval(page);
  const panel = review.getByRole('region', { name: 'Run controls' });
  const send = review.getByRole('checkbox', { name: 'Send reviewed email' });
  const read = review.getByRole('article', { name: 'report.pdf' });
  const save = panel.getByRole('button', { name: 'Save selection' });
  await expect(panel).toContainText('4 of 4 selected');
  await expect(panel).toContainText('1 required step');
  await send.uncheck();
  await expect(panel).toContainText('3 of 4 selected');
  await expect(panel).not.toContainText('1 required step');
  await expect(read).toContainText('Excluded with its parent');
  await expect(panel).not.toContainText('One yes covers everything');
  for (const check of await review.getByRole('checkbox').all()) await check.uncheck();
  await expect(panel).toContainText('0 of 4 selected');
  await expect(panel).toContainText('Select at least one');
  await expect(save).toBeDisabled();
  await expect(approveReview(page)).toBeDisabled();
  await expect(panel).not.toContainText('permanent changes');
  await panel.getByRole('button', { name: 'Restore saved selection' }).click();
  await expect(send).toBeChecked();
  await expect(read).toContainText('Required by');
  await expect(panel).toContainText('permanent changes');
  expect(await unloadGuarded(page)).toBe(false);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.select'))).toBe(0);
  await send.uncheck();
  await save.click();
  await expect(panel.getByText(/Selection saved/)).toBeFocused();
  await expect(panel.getByText(/Selection saved/)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.__preapprovalRecovery.calls.filter(call => call.method === 'preapproval.select')
    .map(call => call.args.member_ids))).toEqual([['pam_http', 'pam_records', 'pam_calendar']]);
  await send.check();
  await expect(read).toContainText('Required by');
  await expect(read).not.toContainText('Excluded');
  await expect(panel).toContainText('Unsaved changes');
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('an interrupted decision uses a fresh review after expiry, and never decides on refresh', async ({ page }) => {
  const start = Date.UTC(2026, 11, 16, 12);
  await page.clock.setFixedTime(start);
  await openPreapproval(page, { interruptDecision: true, browserClock: true });
  const review = preapproval(page);
  await page.evaluate(now => {
    const state = JSON.parse(sessionStorage.getItem('recued-test-preapproval')!);
    state.review.challenge_expires_at = now + 60_000;
    sessionStorage.setItem('recued-test-preapproval', JSON.stringify(state));
  }, start);
  await refreshReview(page).click();
  await approveReview(page).click();
  await expect(review.getByRole('alert')).toBeVisible();
  await page.clock.setFixedTime(start + 61_000);
  await page.evaluate(now => {
    const state = JSON.parse(sessionStorage.getItem('recued-test-preapproval')!);
    state.review.challenge = 'new-owner-review';
    state.review.challenge_expires_at = now + 240_000;
    sessionStorage.setItem('recued-test-preapproval', JSON.stringify(state));
  }, start);
  await review.getByRole('button', { name: 'Check status' }).click();
  await expect(approveReview(page)).toBeEnabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
  await approveReview(page).click();
  await expect(review).toContainText('Approved, not run yet');
  await expect(review).not.toContainText('Decide by');
  await expect(review).not.toContainText('One yes covers');
  const attempts = await page.evaluate(() => window.__preapprovalRecovery.calls.filter(call => call.method === 'preapproval.decide').map(call => call.args));
  expect(attempts).toHaveLength(2);
  expect(attempts[1]!.challenge).toBe('new-owner-review');
  expect(attempts[1]!.request_id).not.toBe(attempts[0]!.request_id);
});

test('review expiry offers a read-only refresh while a passed deadline stays final', async ({ page }) => {
  const start = Date.UTC(2026, 11, 16, 12);
  await page.clock.setFixedTime(start);
  await openPreapproval(page, { browserClock: true });
  const review = preapproval(page);
  await page.evaluate(now => {
    const state = JSON.parse(sessionStorage.getItem('recued-test-preapproval')!);
    state.review.challenge_expires_at = now + 1000;
    sessionStorage.setItem('recued-test-preapproval', JSON.stringify(state));
  }, start);
  await refreshReview(page).click();
  await expect(refreshReview(page)).toBeEnabled();
  await page.clock.setFixedTime(start + 2000);
  await expect(review.getByRole('button', { name: 'Refresh review' })).toBeVisible();
  await expect(approveReview(page)).toBeDisabled();
  await page.clock.setFixedTime(start + 301_000);
  await expect(review).toContainText('The decision deadline has passed');
  await expect(review.getByRole('button', { name: 'Refresh review' })).toHaveCount(0);
  await expect(approveReview(page)).toBeDisabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('a pending decision guards departure and keeps the exact retry without stealing later shell focus', async ({ page }) => {
  await openPreapproval(page, { held: ['preapproval.decide'], interruptDecision: true });
  await approveReview(page).focus(); await approveReview(page).press('Enter');
  await expect(preapproval(page).locator('[data-preapproval-progress]')).toBeFocused();
  expect(await unloadGuarded(page)).toBe(true);
  const dialogs: string[] = []; page.once('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  await page.evaluate(() => window.__app.setHash('#yours')); await expect.poll(() => dialogs.length).toBe(1);
  await expect(page).toHaveURL(/#approvals\/preapproval\/pap_browser$/u);
  const outside = page.locator('[data-recued-account-menu-trigger]'); await outside.focus();
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.decide'));
  await expect(preapproval(page).getByRole('alert')).toContainText('Review request unavailable'); await expect(outside).toBeFocused();
  await expect(approveReview(page)).toBeDisabled();
  await page.evaluate(() => { window.__preapprovalRecovery.held = []; });
  await preapproval(page).getByRole('button', { name: 'Check status' }).click();
  await approveReview(page).click();
  await expect(preapproval(page)).toContainText('Approved, not run yet');
  const requests = await page.evaluate(() => window.__preapprovalRecovery.calls.filter(call => call.method === 'preapproval.decide'));
  expect(requests).toHaveLength(2); expect(requests[1]).toEqual(requests[0]); expect(await unloadGuarded(page)).toBe(false);
});

test('a saved decision followed by a failed read offers status recovery without another decision', async ({ page }) => {
  await openPreapproval(page, { failAfterDecision: true }); await approveReview(page).click();
  await expect(preapproval(page).getByRole('alert')).toContainText('Current status unavailable.');
  await expect(preapproval(page)).toContainText('Your decision was saved. Refresh to load its current status.');
  const check = preapproval(page).getByRole('button', { name: 'Check status' });
  await expect(approveReview(page)).toBeDisabled(); await expect(check).toBeFocused();
  await expect(check).toBeInViewport({ ratio: 1 });
  await expect(preapproval(page).getByRole('alert')).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => { window.__preapprovalRecovery.failAfterDecision = false; });
  await check.press('Enter'); await expect(preapproval(page)).toContainText('Approved, not run yet');
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
});

test('an empty continuation date stays connected and remains a draft across refresh', async ({ page }) => {
  await openPreapproval(page, { continuation: true });
  const date = preapproval(page).locator('[data-preapproval-continuation-time]'); const original = await date.elementHandle();
  await date.fill(''); await refreshReview(page).click(); await expect(date).toHaveValue('');
  expect(await original!.evaluate(input => input.isConnected)).toBe(true); expect(await unloadGuarded(page)).toBe(true);
  await page.evaluate(() => { window.__preapprovalRecovery.held = ['preapproval.get']; });
  await date.focus(); await refreshReview(page).evaluate(button => (button as HTMLButtonElement).click());
  await expect.poll(() => page.evaluate(() => window.__preapprovalRecovery.pending('preapproval.get'))).toBe(1);
  await expect(date).toBeEnabled(); await expect(date).toBeFocused();
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.get'));
  await expect(refreshReview(page)).toHaveText('Refresh'); await expect(date).toBeFocused(); await expect(date).toHaveValue('');
  expect(await original!.evaluate(input => input.isConnected)).toBe(true);
  await preapproval(page).getByRole('button', { name: 'Prepare continuation review', exact: true }).click();
  await expect(date).toBeFocused(); expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.continue'))).toBe(0);
});

test('departing a pending read does not start the next review read or steal focus', async ({ page }) => {
  await openPreapproval(page, { held: ['preapproval.get'] });
  await expect.poll(() => page.evaluate(() => window.__preapprovalRecovery.pending('preapproval.get'))).toBe(1);
  expect(await unloadGuarded(page)).toBe(false); await page.evaluate(() => window.__app.setHash('#yours'));
  await expect(page).toHaveURL(/#yours$/u);
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.get'));
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('preapproval.get'))).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.review'))).toBe(0);
  await expect(preapproval(page)).toHaveCount(0);
});

test('manual activation keeps its date, pending focus and exact request through a failed reply', async ({ page }) => {
  await openPreapproval(page, { activation: true, held: ['preapproval.prepare'] });
  await page.getByRole('button', { name: 'Look at the next run', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Look at the next run', exact: true });
  const date = dialog.locator('input[type="datetime-local"]'); const original = await date.elementHandle(); const value = await date.inputValue();
  const submit = dialog.getByRole('button', { name: 'Look at this run', exact: true });
  await submit.focus(); await submit.press('Enter'); await expect(dialog.getByRole('status')).toBeFocused();
  await expect(date).toBeDisabled(); await expect.poll(() => page.evaluate(() => window.__preapprovalRecovery.pending('preapproval.prepare'))).toBe(1);
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.prepare', true));
  await expect(dialog.getByRole('alert')).toContainText('Review request unavailable'); await expect(submit).toBeFocused();
  await expect(date).toHaveValue(value); expect(await original!.evaluate(input => input.isConnected)).toBe(true);
  await page.evaluate(() => { window.__preapprovalRecovery.held = []; }); await submit.press('Enter');
  await expect(preapproval(page)).toContainText('yes to the next run only');
  const requests = await page.evaluate(() => window.__preapprovalRecovery.calls.filter(call => call.method === 'preapproval.prepare'));
  expect(requests).toHaveLength(2); expect(requests[1]).toEqual(requests[0]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('closing a pending activation fences its late reply and does not approve a run', async ({ page }) => {
  await openPreapproval(page, { activation: true, held: ['preapproval.prepare'] });
  const opener = page.getByRole('button', { name: 'Look at the next run', exact: true }); await opener.focus(); await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Look at the next run', exact: true });
  await dialog.getByRole('button', { name: 'Look at this run', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__preapprovalRecovery.pending('preapproval.prepare'))).toBe(1);
  await dialog.getByRole('button', { name: 'Close', exact: true }).press('Escape'); await expect(dialog).toHaveCount(0); await expect(opener).toBeFocused();
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.prepare'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page).toHaveURL(/#automation\/auto-run\/dsh_autorun-live-1$/u); await expect(preapproval(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});


test('a detached decision control cannot approve a changed local selection', async ({ page }) => {
  await openPreapproval(page); const oldApprove = await approveReview(page).elementHandle();
  await preapproval(page).locator('[data-preapproval-member="pam_http"]').uncheck();
  expect(await oldApprove!.evaluate(button => button.isConnected)).toBe(false);
  await oldApprove!.evaluate(button => (button as HTMLButtonElement).click());
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
  await expect(approveReview(page)).toBeDisabled();
});

test('refresh retains the reading position and focus inside a long resource review', async ({ page }) => {
  await openPreapproval(page, { resources: true });
  const region = preapproval(page).getByRole('region', { name: 'Reviewed changes for Change reviewed Records', exact: true });
  await region.focus(); await region.press('End');
  await expect.poll(() => region.evaluate(element => element.scrollTop >= element.scrollHeight - element.clientHeight - 1)).toBe(true);
  const top = await region.evaluate(element => element.scrollTop); expect(top).toBeGreaterThan(0);
  await refreshReview(page).evaluate(button => (button as HTMLButtonElement).click());
  await expect(refreshReview(page)).toHaveText('Refresh'); await expect(region).toBeFocused();
  expect(await region.evaluate(element => element.scrollTop)).toBe(top);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('an accepted departure retains the pending decision in server-switch review and fences late reads', async ({ page }) => {
  await openPreapproval(page, { held: ['preapproval.decide'], serverProfiles: true });
  await approveReview(page).click(); await expect.poll(() => page.evaluate(() => window.__preapprovalRecovery.pending('preapproval.decide'))).toBe(1);
  page.once('dialog', dialog => dialog.accept()); await page.evaluate(() => window.__app.setHash('#yours'));
  await expect(preapproval(page)).toHaveCount(0);
  await page.locator('[data-recued-account-menu-trigger]').click();
  const menu = page.locator('[data-recued-account-menu-popover]');
  await menu.locator('[data-recued-server-switcher-item]').filter({ hasText: 'Office server' }).click();
  const confirm = menu.locator('[data-recued-server-switcher-switch-confirm]'); await expect(confirm).toContainText('Resolving an approval');
  await confirm.locator('[data-recued-server-switcher-switch-cancel]').click(); await page.locator('[data-recued-account-menu-trigger]').click();
  const reads = await page.evaluate(() => window.__app.rpcCallCount('preapproval.get'));
  await page.evaluate(() => window.__preapprovalRecovery.release('preapproval.decide'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.get'))).toBe(reads);
  await expect(preapproval(page)).toHaveCount(0); await expect(page).toHaveURL(/#yours$/u);
  await page.evaluate(() => window.__app.setHash('#approvals/preapproval/pap_browser'));
  await expect(preapproval(page)).toContainText('Approved, not run yet'); expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
});

test('review-list pagination retains keyboard ownership through an error and the final page', async ({ page }) => {
  await openPreapproval(page);
  await page.evaluate(() => {
    let cursorAttempts = 0;
    Object.assign(window, { __connectionsFixture: async (method: string, args: Record<string, unknown>) => {
      if (method !== 'preapproval.list') return undefined;
      window.__preapprovalRecovery.calls.push({ method, args });
      if (args.cursor && ++cursorAttempts === 1) return { error: { code: 'UNAVAILABLE', message: 'Next reviewed runs unavailable. Try again.' } };
      const next = !!args.cursor;
      const result: import('@recued/contracts').PreapprovalInspection = {
        proposal_id: next ? 'pap_second' : 'pap_first', future_execution_ref: 'paf_browser', revision: 1,
        status: 'awaiting_owner', execution_status: 'prepared', coverage: 'complete', eligible_members: 1, uncovered_calls: 0,
        status_reason: null, grant: null, decision: null,
        members: [{ member_id: next ? 'pam_second' : 'pam_first', parent_member_id: null, op_id: 'core.mail.send',
          label: next ? 'Second reviewed run' : 'First reviewed run', status: 'available', action_ref: null, commit_id: null,
          status_message: null, reconciled_outcome: null }], created_at: Date.now(), updated_at: Date.now(),
      };
      return { result: { proposals: [result], next_cursor: next ? null : 'review-next' } };
    } });
    window.__app.setHash('#approvals/preapproval');
  });
  const more = preapproval(page).getByRole('button', { name: 'Load more', exact: true });
  await more.focus(); await more.press('Enter');
  await expect(preapproval(page).getByRole('alert')).toContainText('Next reviewed runs unavailable'); await expect(more).toBeFocused();
  await more.press('Enter');
  const second = preapproval(page).getByRole('link', { name: 'Second reviewed run', exact: true });
  await expect(second).toBeFocused(); await expect(more).toHaveCount(0);
  await expect(preapproval(page).getByRole('link', { name: 'First reviewed run', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__preapprovalRecovery.calls.filter(call => call.method === 'preapproval.list').map(call => call.args)))
    .toEqual([{}, { cursor: 'review-next' }, { cursor: 'review-next' }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

for (const width of [360, 1280]) {
  test(`reviewed runs keeps its history scope, loaded pages and exact row through both Back paths at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 620 });
    await page.clock.setFixedTime(FIXED_NOW);
    await page.goto(`${HARNESS_URL}?preapproval=1&settle_reads=1#approvals/preapproval/pap_browser`);
    await expect(preapproval(page).getByRole('heading', { name: 'Send the quarterly report', exact: true })).toBeVisible();
    await page.evaluate(({ now, limits, version }) => {
      const { review } = JSON.parse(sessionStorage.getItem('recued-test-preapproval')!) as { review: PreapprovalReview };
      const { challenge: _challenge, challenge_expires_at: _expires, ...material } = review;
      const calls: Array<{ method: string; args: Record<string, unknown> }> = [];
      const runs = Array.from({ length: 35 }, (_, index): PreapprovalInspection => {
        const proposal_id = `pap_history_${index}`;
        const created_at = now - (35 - index) * 60_000;
        const uncertain = index < 28;
        return {
          proposal_id, future_execution_ref: `paf_history_${index}`, revision: 2,
          status: 'approved', execution_status: uncertain ? 'in_doubt' : 'succeeded',
          coverage: 'complete', eligible_members: 1, uncovered_calls: 0,
          status_reason: null, grant: null, created_at, updated_at: created_at + 10_000,
          run_title: `Delivery review ${index}`,
          decision: { decision_id: `decision-${index}`, proposal_id, future_execution_ref: `paf_history_${index}`,
            grant_id: null, proposal_revision: 1, review_digest: 'fixture-review', decision: 'approve',
            decided_at: created_at, execution_status: 'active' },
          members: [{ member_id: 'pam_send', parent_member_id: null, op_id: 'core.mail.send',
            label: 'Send reviewed email', status: uncertain ? 'in_doubt' : 'succeeded',
            action_ref: null, commit_id: null, status_message: null,
            reconciled_outcome: index === 5 ? 'succeeded' : null, ...(uncertain ? { provider_verification: 'mail' } : {}) }],
        };
      }).reverse();
      Object.assign(window, {
        __reviewedRunsCalls: calls,
        __connectionsFixture: async (method: string, args: Record<string, unknown>) => {
          if (method === 'preapproval.capabilities') return { result: {
            protocol_version: version, activation_kinds: [], bindings: [], child_calls: [],
            decision_channels: ['webclient'], limits, reviewed_run_history: true,
          } };
          if (!['preapproval.list', 'preapproval.get', 'preapproval.reconcile'].includes(method)) return undefined;
          calls.push({ method, args });
          if (method === 'preapproval.list') {
            if (args.history !== 'recent' && args.history !== 'needs_checking') {
              return { error: { code: 'bad_request', message: 'Expected a history view.' } };
            }
            const visible = args.history === 'needs_checking'
              ? runs.filter(run => run.execution_status === 'in_doubt' && run.members[0]?.reconciled_outcome === null) : runs;
            const start = args.cursor ? visible.findIndex(run => run.proposal_id === args.cursor) + 1 : 0;
            const proposals = visible.slice(start, start + 25);
            return { result: { proposals, next_cursor: start + proposals.length < visible.length ? proposals.at(-1)!.proposal_id : null } };
          }
          const run = runs.find(row => row.proposal_id === args.proposal_id);
          if (!run) return undefined;
          if (method === 'preapproval.reconcile') {
            run.members[0]!.reconciled_outcome = 'succeeded';
            return { result: { status: 'verified', message: 'The original email was sent.', checked_at: now } };
          }
          return { result: { ...run, reviewed: { ...material, proposal_id: run.proposal_id,
            recipe: { ...material.recipe, display_name: run.run_title! } } } };
        },
      });
      window.__app.setHash('#approvals/preapproval');
    }, { now: FIXED_NOW, limits: PREAPPROVAL_LIMITS, version: PREAPPROVAL_PROTOCOL_VERSION });

    const history = page.locator('[data-recued-reviewed-runs]');
    const rows = history.getByRole('listitem');
    const titles = history.locator('[data-preapproval-entry]');
    const outcome = history.getByLabel('Outcome', { exact: true });
    const more = history.getByRole('button', { name: 'Load more', exact: true });
    await expect(titles.first()).toHaveText('Delivery review 34');
    await expect(rows).toHaveCount(25);
    await expect(more).toBeInViewport({ ratio: 1 });
    await outcome.focus();
    await outcome.selectOption({ label: 'Needs checking' });
    await expect(titles.first()).toHaveText('Delivery review 27');
    await expect(rows).toHaveCount(25);
    await expect(history.getByRole('link', { name: 'Delivery review 5', exact: true })).toHaveCount(0);
    await expect(outcome).toBeFocused();
    await more.press('Enter');
    await expect(rows).toHaveCount(27);
    const target = history.getByRole('link', { name: 'Delivery review 0', exact: true });
    const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
    await target.scrollIntoViewIfNeeded();
    const listTop = await scroll();
    expect(listTop).toBeGreaterThan(0);

    const exactReturn = async () => {
      await expect(outcome).toHaveValue('needs_checking');
      await expect(rows).toHaveCount(27);
      await expect(target).toBeFocused();
      await expect.poll(scroll).toBe(listTop);
    };
    const reviewHeading = preapproval(page).getByRole('heading', { name: 'Delivery review 0', exact: true });
    const back = preapproval(page).getByRole('link', { name: 'Back to the runs', exact: true });
    await target.press('Enter');
    await expect(reviewHeading).toBeVisible();
    await page.goBack();
    await exactReturn();
    await page.goForward();
    await back.press('Enter');
    await exactReturn();

    await target.press('Enter');
    await preapproval(page).getByRole('button', { name: 'Verify mail outcome', exact: true }).click();
    await expect(preapproval(page).getByText('Checked: done')).toBeVisible();
    await back.press('Enter');
    await expect(outcome).toHaveValue('needs_checking');
    await expect(target).toHaveCount(0);
    await expect(history.getByRole('link', { name: 'Delivery review 1', exact: true })).toBeFocused();
    await expect(rows).toHaveCount(26);
    const calls = await page.evaluate(() => (window as Window & {
      __reviewedRunsCalls?: Array<{ method: string; args: Record<string, unknown> }>;
    }).__reviewedRunsCalls ?? []);
    expect(calls.filter(call => call.method === 'preapproval.list').map(call => call.args)).toEqual([
      { history: 'recent' }, { history: 'needs_checking' }, { history: 'needs_checking', cursor: 'pap_history_2' },
    ]);
    expect(calls.filter(call => call.method === 'preapproval.reconcile')).toEqual([
      { method: 'preapproval.reconcile', args: { proposal_id: 'pap_history_0', member_id: 'pam_send' } },
    ]);
  });
}
