import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test } from '@playwright/test';
import { openMailOptions } from './helpers/mail-compose.js';

const BASE = `${HARNESS_ORIGIN}/full-app-harness.html?preapproval=1`;
const PARENT = 'pap_11111111-1111-4111-8111-111111111111';
const CHILD = 'pap_33333333-3333-4333-8333-333333333333';
for (const width of [280, 1280]) {
  test(`a confirmed local change keeps its proof after refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation') + '&local_receipt=1#approvals/preapproval/' + PARENT);
    const route = page.locator('[data-recued-preapproval-route]');
    await expect(route.locator('[data-local-mutation-receipt]')).toContainText('Records change confirmed');
    await expect(route).toContainText('Completed first row: done');
    await page.reload();
    await expect(route.locator('[data-local-mutation-receipt]')).toContainText('Records change confirmed');
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.continue'))).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
for (const width of [280, 1280]) {
  test(`unfinished changes get a new review with original receipts at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation') + '#approvals/preapproval/' + PARENT);
    const route = page.locator('[data-recued-preapproval-route]');
    await expect(route).toContainText('Partly done');
    const prepare = route.getByRole('button', { name: 'Prepare continuation review', exact: true });
    await expect(prepare).toBeEnabled(); await prepare.focus(); await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(CHILD + '$'));
    await expect(route).toContainText('Waits for your answer');
    await expect(route.locator('[data-preapproval-completed]')).toContainText('Completed first row');
    await expect(route.locator('[data-preapproval-completed]')).toContainText('original-commit');
    await expect(route.locator('[data-preapproval-resource-review]')).toHaveCount(1);
    await expect(route.locator('[data-preapproval-resource-review]')).toContainText('Concurrent row value');
    await expect(route).toContainText('Original assistant');
    await expect(route.locator('input[type=checkbox]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload(); await expect(route.locator('[data-preapproval-completed]')).toContainText('original-commit');
  });
}
test('lost continuation preparation recovers its saved review after reload without creating another', async ({ page }) => {
  await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation') + '&continuation_reply=lost#approvals/preapproval/' + PARENT);
  const route = page.locator('[data-recued-preapproval-route]');
  await route.getByRole('button', { name: 'Prepare continuation review', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('Continuation response was lost');
  await page.reload();
  await route.getByRole('link', { name: 'Open continuation review', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(CHILD + '$'));
  await expect(route).toContainText('Waits for your answer');
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-preapproval-continuation-attempts')!).length)).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});
test('an uncertain attempt explains why continuation is blocked', async ({ page }) => {
  await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation-uncertain') + '#approvals/preapproval/' + PARENT);
  const route = page.locator('[data-recued-preapproval-route]');
  await expect(route).toContainText('Verified reconciliation is required');
  await expect(route.getByRole('button', { name: 'Prepare continuation review', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.continue'))).toBe(0);
});
test('retrying a lost continuation response retains the same request and execution window', async ({ page }) => {
  await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation') + '&continuation_reply=lost#approvals/preapproval/' + PARENT);
  const route = page.locator('[data-recued-preapproval-route]');
  const prepare = route.getByRole('button', { name: 'Prepare continuation review', exact: true });
  await prepare.click(); await expect(route.getByRole('alert')).toContainText('Continuation response was lost');
  await prepare.click(); await expect(page).toHaveURL(new RegExp(CHILD + '$'));
  const attempts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-preapproval-continuation-attempts')!));
  expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});
test.describe('D-269 — a continuation runs on the server', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('it carries the server\'s zone, not the zone of the browser that prepared it', async ({ page }) => {
    await page.goto(BASE.replace('preapproval=1', 'preapproval=continuation') + '&server_zone=Asia/Hong_Kong#approvals/preapproval/' + PARENT);
    const route = page.locator('[data-recued-preapproval-route]');
    await route.getByRole('button', { name: 'Prepare continuation review', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(CHILD + '$'));
    const attempts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-preapproval-continuation-attempts')!));
    expect(attempts.map((attempt: { activation: { time_zone: string } }) => attempt.activation.time_zone)).toEqual(['Asia/Hong_Kong']);
  });
});
for (const width of [280, 1280]) {
  test(`resource versions and full changes survive preapproval refresh at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(BASE.replace('preapproval=1', 'preapproval=resources') + '#approvals/preapproval/pap_browser');
    const records = page.locator('[data-preapproval-resource-review="pam_records"]');
    const calendar = page.locator('[data-preapproval-resource-review="pam_calendar"]');
    await expect(records).toContainText('Intermediate edit');
    await expect(records).toContainText('Recreated final note');
    await expect(records).toContainText('New note (new)');
    await expect(records).toContainText('<script>window.reviewInjected = true</script>');
    expect(await page.evaluate(() => 'reviewInjected' in window)).toBe(false);
    await expect(calendar).toContainText('Original meeting');
    await expect(calendar).toContainText('Moved meeting');
    // A moment in the viewer's own words and zone, never an ISO stamp.
    await expect(calendar).toContainText(/Starts: .*2027.* → .*2027/);
    await expect(calendar).not.toContainText('2027-01-15T');
    await records.focus(); await expect(records).toBeFocused();
    await page.keyboard.press('End');
    await expect.poll(() => records.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.reload();
    await expect(records).toContainText('Intermediate edit');
    await expect(calendar).toContainText('Moved meeting');
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
  });
}
for (const [route, activation, approveButton] of [
  ['recipes/autorun-live-1', { kind: 'next_auto_run', recipe_id: 'autorun-live-1', publisher_id: 'recued-core', dish_id: 'dsh_autorun-live-1', expected_revision: 7 }, 'Say yes and set it up'],
  ['automation/auto-run/dsh_autorun-live-1', { kind: 'next_auto_run', recipe_id: 'autorun-live-1', publisher_id: 'recued-core', dish_id: 'dsh_autorun-live-1', expected_revision: 7 }, 'Say yes and set it up'],
  ['automation/triggers/browser-trigger', { kind: 'next_trigger', trigger_id: 'browser-trigger', expected_revision: 7 }, 'Say yes and set it up'],
  ['automation/schedules/browser-schedule', { kind: 'next_schedule', schedule_id: 'browser-schedule', expected_revision: 7 }, 'Say yes and schedule it'],
] as const) {
  test(`manual review from ${route} retains its request on response loss`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${BASE}&recipes=installed&automation=rules&run_palette=autorun&preapproval_automation=1&preapproval_prepare_reply=lost#${route}`);
    await expect(page.locator('html')).toHaveAttribute('data-recued-owner-surface', '');
    await page.getByRole('button', { name: 'Look at the next run', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Look at the next run' });
    await expect(dialog).toContainText('look at the next run that qualifies');
    await dialog.getByRole('button', { name: 'Look at this run', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Preparation response was lost');
    await dialog.getByRole('button', { name: 'Look at this run', exact: true }).click();
    const review = page.locator('[data-recued-preapproval-route]');
    await expect(review.getByRole('button', { name: approveButton })).toBeEnabled();
    await expect(review).toContainText('yes to the next run only. Later runs still ask you as usual. If you decline, the next run still comes, and asks you then if it has to.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('auto_run.update'))).toBe(0);
    expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
    const attempts = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-preapproval-prepare-attempts')!));
    expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[0]).toMatchObject({ subject: { recipe_id: 'autorun-live-1', config: {} }, activation });
    if (activation.kind === 'next_schedule') expect(attempts[0].dispatch_deadline).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    await review.getByRole('button', { name: approveButton }).click();
    await expect(review).toContainText('Approved, not run yet');
    await page.goto(`${BASE}&recipes=installed&automation=rules&run_palette=autorun&preapproval_automation=1#${route}`);
    await page.getByRole('link', { name: 'Look at this run', exact: true }).click();
    await expect(review).toContainText('Approved, not run yet');
    await review.getByRole('button', { name: 'Take back this yes' }).click();
    await expect(review).toContainText('Cancelled');
    expect(errors).toEqual([]);
  });
}
test('a saved mail draft reopens, updates and schedules through the same owner review', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${BASE}&mail_drafts=1#mail`);
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New mail' });
  await dialog.locator('[data-form-array-add="to"]').click();
  await dialog.locator('[data-form-array-item="to"]').fill('alex@example.test');
  await dialog.locator('[data-form-field="subject"]').fill('Saved <img src=x> report');
  await dialog.locator('[data-form-field="body"]').fill('The complete reviewed message.');
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog.locator('[data-mail-draft-status]')).toHaveText('Draft saved.');
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.prepare'))).toBe(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Saved <img src=x> report', exact: true }).click();
  await expect(dialog.locator('[data-form-field="body"]')).toHaveValue('The complete reviewed message.');
  await dialog.locator('[data-form-field="body"]').fill('The revised message.');
  await openMailOptions(dialog);
  await dialog.getByRole('button', { name: 'Schedule…', exact: true }).click();
  await dialog.locator('[data-mail-draft-time]').fill('2030-01-02T09:30');
  await dialog.getByRole('button', { name: 'Review scheduled send', exact: true }).click();
  const review = page.locator('[data-recued-preapproval-route]');
  await expect(review).toContainText('The revised message.');
  await expect(review).toContainText('Saved <img src=x> report');
  await expect(review.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('mail.drafts.update'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.create'))).toBe(0);
  await review.getByRole('button', { name: 'Say yes and schedule it' }).click();
  await expect(review).toContainText('Approved, not run yet');
  expect(errors).toEqual([]);
});

test('retrying a lost draft save retains one draft and does not prepare a send', async ({ page }) => {
  await page.goto(`${BASE}&mail_drafts=1&draft_reply=lost#mail`);
  await page.getByRole('button', { name: 'New mail', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New mail' });
  await dialog.locator('[data-form-array-add="to"]').click();
  await dialog.locator('[data-form-array-item="to"]').fill('alex@example.test');
  await dialog.locator('[data-form-field="subject"]').fill('Retried draft');
  await dialog.locator('[data-form-field="body"]').fill('Retained body.');
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Draft response was lost');
  await expect(dialog.locator('[data-form-field="body"]')).toHaveValue('Retained body.');
  await dialog.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(dialog.locator('[data-mail-draft-status]')).toHaveText('Draft saved.');
  await expect(page.locator('[data-mail-draft-id]')).toHaveCount(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.prepare'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});
test('manual recipe scheduling prepares one review before any activation or approval', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${BASE}&recipes=installed#recipes`);
  await page.locator('[data-recued-recipes-card="autorun-live-1"]').click();
  await page.locator('[data-recued-recipes-run-button]').first().click();
  const dialog = page.getByRole('dialog', { name: 'Run a Recipe' });
  await dialog.getByRole('tab', { name: 'Schedule' }).click();
  await dialog.getByRole('checkbox', { name: 'Repeat' }).uncheck();
  const runAt = dialog.getByRole('textbox', { name: 'Run once at' });
  const scheduleOnce = dialog.getByRole('button', { name: 'Schedule once', exact: true });
  const reviewButton = dialog.getByRole('button', { name: 'Review and pre-approve', exact: true });
  const saveActions = dialog.getByRole('button', { name: /^(Schedule once|Review and pre-approve)$/ });
  await runAt.fill('2030-01-02T09:30');
  await scheduleOnce.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(reviewButton).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(saveActions).toHaveText(['Schedule once', 'Review and pre-approve']);
  await expect(reviewButton).toBeFocused();
  await expect(runAt).toHaveValue('2030-01-02T09:30');
  await page.keyboard.press('Shift+Tab');
  await expect(scheduleOnce).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reviewButton).toBeFocused();

  await page.setViewportSize({ width: 1120, height: 620 });
  await expect(saveActions).toHaveText(['Review and pre-approve', 'Schedule once']);
  await expect(reviewButton).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(scheduleOnce).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(reviewButton).toBeFocused();
  await page.keyboard.press('Enter');
  const review = page.locator('[data-recued-preapproval-route]');
  await expect(review.getByRole('button', { name: 'Say yes and schedule it' })).toBeEnabled();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.prepare'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.create'))).toBe(0);
  await page.goBack(); await expect(page.locator('[data-recued-recipes-route]')).toBeVisible();
  await page.goForward(); await expect(review).toBeVisible();
});
// 2026-12-25 — "Decline" stood beside "Cancel action", which did the same, and nothing said that the automation's run still comes.
test('a no to the next run of an automation says that the run still comes', async ({ page }) => {
  await page.goto(`${BASE}&recipes=installed&automation=rules&preapproval_automation=1#automation/schedules/browser-schedule`);
  await page.getByRole('button', { name: 'Look at the next run', exact: true }).click();
  await page.getByRole('dialog', { name: 'Look at the next run' }).getByRole('button', { name: 'Look at this run', exact: true }).click();
  const review = page.locator('[data-recued-preapproval-route]');
  await expect(review.getByRole('button', { name: /^(Say yes and schedule it|Decline|Cancel.*)$/ })).toHaveText(['Say yes and schedule it', 'Decline']);
  await expect(review).toContainText('Decide by');
  await expect(review).not.toContainText(/\d:\d\d:\d\d/);
  await review.getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(review.locator('[data-review-status]')).toHaveText('Declined');
  await expect(review).toContainText('The run itself comes as usual, and asks you then if it has to.');
  await expect(review).toContainText('You declined ·');
  await expect(review.getByRole('heading', { name: 'What happened' })).toHaveCount(0);
  await expect(review).not.toContainText('not done yet');
  await expect(review.getByRole('button', { name: /Decline|Say yes/ })).toHaveCount(0);
});
test('expired review content retains its outcome without reopening an approval', async ({ page }) => {
  await page.goto(`${BASE}&preapproval_retired=1#approvals/preapproval/pap_browser`);
  const review = page.locator('[data-recued-preapproval-route]');
  await expect(review).toContainText('Its time has passed');
  await expect(review).toContainText('This stopped being valid');
  await expect(review).toContainText('What you decided and what was done stay here');
  await expect(review.getByRole('checkbox')).toHaveCount(0);
  await expect(review.getByRole('button', { name: /Approve|Schedule|Revoke/ })).toHaveCount(0);
});

test('the phone bell opens the saved review and drops it after the decision without a new ask', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}#approvals`);
  const bell = page.locator('[data-recued-attention-topbar] .top-bar-attention-bell');
  const row = page.locator('[data-recued-attention-gateway-ask="ask_browser"]');
  await bell.click();
  await expect(row).toContainText('saved email');
  await expect(row.getByRole('button')).toHaveCount(0);
  await row.getByRole('link', { name: 'Read and decide' }).click();
  await expect(page).toHaveURL(/#approvals\/preapproval\/pap_browser$/);
  await page.locator('[data-recued-preapproval-route]').getByRole('button', { name: 'Decline', exact: true }).click();
  await expect(page.locator('[data-review-status]')).toHaveText('Declined');
  await bell.click();
  await expect(row).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('notification.submitAnswer'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
});

test('one protected ask opens the complete review, schedules once, survives reload and revokes unused approval', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${BASE}#approvals`);
  const card = page.locator('[data-recued-preapproval-ask]');
  await expect(card).toBeVisible(); await expect(card.getByRole('button')).toHaveCount(0);
  await card.getByRole('link', { name: 'Read and decide' }).click();
  const review = page.locator('[data-recued-preapproval-route]');
  await expect(review).toContainText('Scheduling assistant');
  await expect(review).toContainText('Office MCP client');
  await expect(review).toContainText('Reviewed <img src=x onerror=alert(1)> content');
  await expect(review.locator('img')).toHaveCount(0);
  await expect(review).toContainText('report.pdf'); await expect(review).toContainText('test/crm.record');
  for (const [op, riskText] of [
    ['core.mail.send', 'Makes changes'],
    ['core.storage.data-file-read', 'Read only'],
    ['test/crm.record', 'Makes changes'],
  ]) {
    await expect(review.locator('article').filter({ hasText: op }).locator('[data-preapproval-risk]'))
      .toHaveText(riskText);
  }
  await expect(review.getByRole('checkbox')).toHaveCount(2);
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
  await review.getByRole('button', { name: 'Say yes and schedule it' }).evaluate(button => {
    (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click();
  });
  await expect(review).toContainText('Approved, not run yet');
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('notification.submitAnswer'))).toBe(0);
  await page.reload(); await expect(review).toContainText('Approved, not run yet');
  await expect(review).toContainText('Quarterly report'); await expect(review).toContainText('report.pdf');
  await expect(review.getByRole('button', { name: 'Say yes and schedule it' })).toHaveCount(0);
  await review.getByRole('button', { name: 'Take back this yes' }).click();
  await expect(review).toContainText('Cancelled');
  expect(errors).toEqual([]);
});

test('changing scope requires a refreshed review and retains the required child', async ({ page }) => {
  await page.goto(`${BASE}#approvals/preapproval/pap_browser`);
  const review = page.locator('[data-recued-preapproval-route]');
  await review.getByRole('checkbox', { name: 'Record delivery' }).uncheck();
  await expect(review.getByRole('button', { name: 'Say yes and schedule it' })).toBeDisabled();
  await review.getByRole('button', { name: 'Save selection' }).click();
  await expect(review).toContainText('This does not cover everything');
  await expect(review.getByRole('checkbox', { name: 'Send reviewed email' })).toBeChecked();
  await expect(review.getByRole('article', { name: 'report.pdf' })).toContainText('Required by');
  await expect(review.getByRole('button', { name: 'Say yes and schedule it' })).toBeEnabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(0);
});

test('a lost decision response can be reconciled without another approval', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await page.goto(`${BASE.replace('preapproval=1', 'preapproval=resources')}&preapproval_reply=lost#approvals/preapproval/pap_browser`);
  const review = page.locator('[data-recued-preapproval-route]');
  await review.getByRole('button', { name: 'Say yes and schedule it' }).click();
  await expect(review.getByRole('alert')).toContainText('Decision response was lost');
  const check = review.getByRole('button', { name: 'Check status', exact: true });
  await expect(check).toBeFocused();
  await expect(check).toBeInViewport({ ratio: 1 });
  await expect(review.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(review.getByRole('button', { name: 'Say yes and schedule it' })).toBeDisabled();
  await expect(review.getByRole('button', { name: 'Decline' })).toBeDisabled();
  await expect(review.getByRole('checkbox').first()).toBeDisabled();
  await check.press('Enter');
  await expect(review).toContainText('Approved, not run yet');
  expect(await page.evaluate(() => window.__app.rpcCallCount('preapproval.decide'))).toBe(1);
});

// 2027-01-01, the owner: *"yes fix"*. Until then the page said "Approved, not run yet" until "Refresh" was pressed, and "Open" in a message
// about its run did nothing there. When it reads, and when a message closes: `run-follow.test.ts` and `notify-toasts.test.ts`.
test('the open page follows its run, and "Open" in a message about it leads to how it stands', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto(`${BASE}#approvals/preapproval/pap_browser`);
  const review = page.locator('[data-recued-preapproval-route]'), status = review.locator('[data-review-status]');
  const reads = () => page.evaluate(() => window.__app.rpcCallCount('preapproval.get'));
  const goesOn = (execution_status: string) => page.evaluate(value => {
    const key = 'recued-test-preapproval', state = JSON.parse(sessionStorage.getItem(key)!);
    state.decision.execution_status = value; sessionStorage.setItem(key, JSON.stringify(state));
  }, execution_status);
  const say = (event: object) => page.evaluate(value => window.__app.fireMessage({ type: 'server_event', event: { ...value, cursor: Date.now() } } as never), event);
  const changed = { kind: 'reviewed_run_changed', proposal_id: 'pap_browser' };
  // While it waits for their answer, what they have ticked stays as it is.
  const box = review.getByRole('checkbox', { name: 'Record delivery' });
  await box.uncheck();
  const before = await reads(); await say(changed);
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(box).not.toBeChecked(); await expect(box).toBeFocused();
  await box.check(); await review.getByRole('button', { name: 'Say yes and schedule it' }).click();
  await expect(status).toHaveText('Approved, not run yet');
  await goesOn('running'); await say(changed);
  await expect(status).toHaveText('Running now');
  await goesOn('held');
  await review.locator('article').last().scrollIntoViewIfNeeded(); await expect(status).not.toBeInViewport();
  await say({ kind: 'notification.notify', title: 'It asks again', text: 'One more action needs your answer.', link_url: '#approvals/preapproval/pap_browser' });
  const message = page.locator('[data-recued-notify-toast]');
  await message.getByRole('link', { name: 'Open', exact: true }).click();
  await expect(message).toHaveCount(0);
  await expect(status).toHaveText('Waits for another answer');
  await expect(status).toBeFocused(); await expect(status).toBeInViewport();
  // What is said while the connection is lost never comes.
  await goesOn('partial');
  await page.evaluate(() => { window.__app.fireState('reconnecting'); window.__app.fireState('connected'); });
  await expect(status).toHaveText('Partly done');
});
