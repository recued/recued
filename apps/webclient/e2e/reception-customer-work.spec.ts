import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { installCustomerWorkFixture } from './fixtures/customer-work.js';
import { accountMenuAction, accountTab, jobTitleLink, openCustomerAccount, selectFollowupQueue } from './customer-work-driver.js';
const BASE = `${HARNESS_ORIGIN}/full-app-harness.html`;
const pane = (page: Page) => page.locator('[data-recued-webclient-content]');
const jobNav = (page: Page) => page.getByRole('navigation', { name: 'Job sections', exact: true });
const board = (page: Page) => page.locator('[data-jobs-board]:visible');
const go = async (page: Page, hash = '#reception/jobs', count = 63) => {
    await page.goto(`${BASE}?jobs=${count}${hash}`);
    await page.locator('[data-recued-reception-route-tabs]').waitFor();
};
const calls = (page: Page) => page.evaluate(() => (window as any).__customerUxCalls as Array<{
    method: string;
    args: Record<string, unknown>;
}>);
const inViewport = async (page: Page, selector: string) => {
    const box = await page.locator(selector).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
};
test.beforeEach(async ({ page }) => {
    await page.addInitScript(installCustomerWorkFixture);
    const headers = await readFile(resolve(import.meta.dirname, '../public/_headers'), 'utf8');
    const policy = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m)![1]!;
    await page.route('**/full-app-harness.html*', async (route) => { const response = await route.fetch(); await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } }); });
});
test('keeps a fifty-job board compact and separates working navigation from setup', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 620 });
    await go(page);
    const cards = board(page).getByRole('article');
    await expect(cards).toHaveCount(50);
    const first = cards.first();
    await expect(first.locator('button,a,summary')).toHaveCount(2);
    await expect(jobTitleLink(first)).toHaveAttribute('href', '#reception/jobs/job-1/overview');
    await expect(first).toContainText('Due 10 October 2026');
    await expect(page.getByRole('navigation', { name: 'Customer work', exact: true })).toBeVisible();
    await expect(page.locator('[data-recued-reception-route-tabs] a')).toHaveText(['Inbox', 'Replies due', 'Customer work', 'Records', 'Manage']);
    await expect(board(page).getByRole('button', { name: 'Older jobs', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(first).toBeInViewport({ ratio: 1 });
    await expect(cards.nth(1)).toBeInViewport({ ratio: 1 });
    expect((await calls(page)).some(c => c.method === 'execute' || c.method.endsWith('.reminders.list'))).toBe(false);
    const filters = board(page).getByRole('button', { name: 'Filters', exact: true });
    await filters.click();
    await board(page).getByLabel('Show jobs', { exact: true }).selectOption('owner_review');
    await board(page).getByRole('button', { name: 'Apply filters', exact: true }).click();
    await expect(cards).toHaveCount(1);
    await expect(board(page).getByRole('status').getByText('Needs owner review', { exact: true })).toBeVisible();
    await expect(filters).toHaveAttribute('aria-expanded', 'false');
    await expect(filters).toBeFocused();
    await expect(cards.first().getByRole('link', { name: 'Review reply', exact: true })).toBeVisible();
});
test('hydrates the exact job on reload and gives an honest missing-job state', async ({ page }) => {
    await go(page, '#reception/jobs/job-55/billing');
    await expect(jobNav(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Morgan Studio — Drawings 55', exact: true })).toBeVisible();
    expect((await calls(page)).filter(c => c.method === 'reception.jobs.list')).toHaveLength(0);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Documents — INV-55', exact: true })).toBeVisible();
    await go(page, '#reception/jobs/missing/billing');
    await expect(page.getByText('This job is unavailable.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Record payment/ })).toHaveCount(0);
});
test('keeps the job action and purchase controls in reach with a populated purchase list', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.goto(`${BASE}?jobs=6&job-purchases=8&journey=verification#reception/jobs/job-1/overview`);
    const purchases = page.getByRole('region', { name: 'Purchase requests', exact: true });
    const manage = purchases.getByRole('button', { name: 'Manage purchases…', exact: true });
    const more = purchases.getByText('5 more purchase requests', { exact: true });
    const payment = page.getByText('Payment', { exact: true });
    await expect(purchases.getByText('Awaiting approval', { exact: true })).toBeVisible();
    await expect(payment).toBeInViewport({ ratio: 1 });
    await expect(manage).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Request completion', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(purchases.getByText('Supplier 4', { exact: true })).toBeHidden();
    await more.click();
    await expect(purchases.getByText('Supplier 8', { exact: true })).toBeVisible();
    await more.focus();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(more).toBeFocused();
    await expect(purchases.getByText('Supplier 8', { exact: true })).toBeVisible();
    expect((await purchases.boundingBox())!.y).toBeGreaterThan((await payment.boundingBox())!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await manage.click();
    const dialog = page.getByRole('dialog', { name: 'Purchase requests', exact: true });
    await expect(dialog.getByRole('heading', { name: 'Drawings 1', exact: true })).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Purchase requests', exact: true }).getByRole('listitem')).toHaveCount(8);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(manage).toBeFocused();
    const jobsRead = new Set((await calls(page)).filter(c => c.method === 'reception.jobs.purchase.list').map(c => c.args.job_id));
    expect([...jobsRead]).toEqual(['job-1']);
});
test('native Back restores the captured board page, row and scroll position', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 620 });
    await go(page);
    const search = board(page).getByLabel('Search customer, quote or invoice');
    const cards = board(page).getByRole('article');
    await search.fill('Drawings');
    await board(page).getByRole('button', { name: 'Search jobs', exact: true }).click();
    await expect(board(page).getByText('“Drawings”', { exact: true })).toBeVisible();
    await board(page).getByRole('button', { name: 'Older jobs', exact: true }).press('Enter');
    await expect(cards).toHaveCount(13);
    await expect(jobTitleLink(cards.first())).toBeFocused();
    await expect(cards.first()).toBeInViewport({ ratio: 1 });
    const target = jobTitleLink(cards.nth(8));
    await target.scrollIntoViewIfNeeded();
    const saved = await pane(page).evaluate(n => n.scrollTop);
    await target.click();
    await expect(jobNav(page)).toBeVisible();
    await jobNav(page).getByRole('link', { name: 'Activity', exact: true }).click();
    await expect(page.locator('[data-job-timeline]:visible h3').first()).toBeFocused();
    await page.goBack();
    await expect(jobNav(page).getByRole('link', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    await page.goBack();
    await expect(target).toBeFocused();
    await expect(cards).toHaveCount(13);
    expect(await pane(page).evaluate(n => n.scrollTop)).toBeCloseTo(saved, 0);
    await page.reload();
    await expect(cards).toHaveCount(13);
    await expect(search).toHaveValue('Drawings');
    await expect(target).toBeFocused();
    expect(await pane(page).evaluate(n => n.scrollTop)).toBeCloseTo(saved, 0);
});
test('mobile job identity and selected section remain accessible above long activity', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '#reception/jobs/job-1/closeout');
    const active = jobNav(page).getByRole('link', { name: 'Closeout', exact: true });
    await expect(active).toHaveAttribute('aria-current', 'page');
    const box = await active.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    await expect(page.locator('[data-closeout-checklist] li')).toHaveCount(2);
    await expect(page.getByRole('link', { name: 'Check email outcome', exact: true })).toBeVisible();
    await jobNav(page).getByRole('link', { name: 'Activity', exact: true }).click();
    await expect(page.locator('[data-job-timeline]:visible h3').first()).toBeFocused();
    const heading = await page.locator('[data-job-timeline]:visible h3').first().boundingBox();
    const header = await page.locator('[data-customer-job-header]').boundingBox();
    expect(heading!.y).toBeGreaterThanOrEqual(header!.y + header!.height - 1);
    expect(heading!.y).toBeLessThan(600);
    await pane(page).evaluate(n => { n.scrollTop += 1000; });
    await expect(page.getByRole('heading', { name: 'Morgan Studio — Drawings 1', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: info.outputPath('persistent-job-header.png') });
});
test('account editing loads and enables choices before focusing the visible name field', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '#reception/accounts');
    await openCustomerAccount(page);
    await page.evaluate(() => { (window as any).__customerUxHold = 'reception.jobs.list'; });
    await (await accountMenuAction(page, 'Edit account and linked jobs')).click();
    const name = page.getByRole('form', { name: 'Edit customer account', exact: true }).getByLabel('Customer account name');
    await expect(name).toBeDisabled();
    await page.evaluate(() => { (window as any).__customerUxRelease(); });
    await expect(name).toBeEnabled();
    await expect(name).toBeFocused();
    await inViewport(page, 'input[name=customer_account_name]');
    await expect(page.locator('[data-customer-account-list]')).toBeHidden();
});
test('Billing exposes credit, refund and document actions without opening payment history', async ({ page }) => {
    await go(page, '#reception/jobs/job-1/billing');
    await page.getByRole('button', { name: 'Issue credit — INV-1', exact: true }).click();
    await expect(page.getByRole('form', { name: 'Issue invoice credit', exact: true })).toBeVisible();
    await expect(page.locator('[data-invoice-section=payments]')).toBeHidden();
    await page.getByRole('button', { name: 'Close invoice credit', exact: true }).click();
    await page.getByRole('navigation', { name: 'Invoice billing sections' }).getByRole('button', { name: 'Refunds', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Manage refunds and receipts', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: 'Invoice billing sections' }).getByRole('button', { name: 'Documents', exact: true }).click();
    await expect(page.getByRole('button', { name: /Payment receipt —/ })).toBeVisible();
});
test('a loaded payment receipt reveals and focuses its heading, then returns to its entry', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '#reception/jobs/job-1/billing');
    await page.getByRole('button', { name: 'View payment history — INV-1', exact: true }).click();
    const source = page.getByRole('button', { name: 'View payment receipt', exact: true });
    await source.click();
    await expect(page.locator('[data-payment-receipt] h3')).toBeFocused();
    await inViewport(page, '[data-payment-receipt] h3');
    await page.getByRole('button', { name: 'Back to payment history', exact: true }).click();
    await expect(source).toBeFocused();
});
test('account statements lead with precise summaries and an aligned ledger with collapsed detail', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '#reception/accounts');
    await openCustomerAccount(page);
    await accountTab(page, 'Statement').click();
    const copy = page.locator('[data-account-statement-copy]');
    await expect(copy.locator('table tbody tr')).toHaveCount(2);
    expect((await copy.locator('th').first().boundingBox())!.height).toBeLessThan(45);
    expect(await copy.locator('.financial-table').evaluate(n=>n.scrollWidth>n.clientWidth)).toBe(true);
    await expect(copy.locator('dd')).toContainText(['£240.00', '£40.2468', '£0.00', '£199.7532', '£0.00']);
    await expect(copy.locator('details')).toHaveJSProperty('open', false);
    expect((await copy.boundingBox())!.height).toBeLessThan(900);
    await copy.getByText('Full statement and transaction history', { exact: true }).click();
    await expect(copy).toContainText('20.1234');
    await page.screenshot({ path: info.outputPath('account-statement-mobile.png') });
});
test('empty work has a direct quote creation action and existing sign-offs lead with history', async ({ page }) => {
    await go(page, '#reception/jobs', 0);
    await page.getByRole('link', { name: 'Start a customer quote', exact: true }).click();
    await expect(page.locator('[data-signoff-create]')).toHaveJSProperty('open', true);
    await go(page, '#reception/signoffs', 6);
    await expect(page.locator('[data-signoff-create]')).toHaveJSProperty('open', false);
    await expect(page.locator('[data-signoff-history]')).toBeVisible();
});


test('selects empty follow-up queues without showing unused paging controls', async ({ page }) => {
 await go(page, '#reception/followups');
 await expect.poll(async () => (await calls(page)).filter(c => c.method.endsWith('.reminders.list')).length).toBe(4);
 for (const id of ['signoff', 'completion', 'payment', 'account-payment'] as const) {
   const group = await selectFollowupQueue(page, id);
   await expect(page.locator('[data-customer-followup-group]:visible')).toHaveCount(1);
   await expect(group.getByRole('button', { name: /^(Next|Previous) page of .*follow-ups$/ })).toHaveCount(0);
   await expect(group).toContainText(/No .*follow-ups on this page/);
 }
});

test('a due follow-up’s notice opens its own queue', async ({ page }) => {
 await go(page, '#reception/followups/payment');
 await expect(page.getByRole('tab', { name: 'Invoice payments' })).toHaveAttribute('aria-selected', 'true');
 await expect(page.locator('[data-customer-followup-group]:visible')).toHaveAttribute('data-customer-followup-group', 'payment');
 await go(page, '#reception/followups/account-payment');
 await expect(page.getByRole('tab', { name: 'Account payments' })).toHaveAttribute('aria-selected', 'true');
});

test('shows the selected follow-up queue read error beside its retry', async ({ page }) => {
 await page.goto(BASE + '?customer_fail=reception.signoff.reminders.list#reception/followups');
 const group = await selectFollowupQueue(page, 'signoff');
 await expect(group).toContainText('Could not load follow-ups');
 await expect(group.getByRole('button', { name: 'Retry follow-ups', exact: true })).toBeVisible();
});

test('reveals sign-off requests after a handoff from a scrolled workspace',async({page})=>{
 await page.setViewportSize({width:390,height:844});await go(page,'#reception/jobs/job-1/activity');await page.locator('[data-job-timeline]:visible h3').waitFor();await pane(page).evaluate(n=>{n.scrollTop+=2000;});await page.evaluate(()=>{location.hash='#reception/signoffs';});await expect(page.getByRole('heading',{name:'Customer sign-offs',exact:true})).toBeFocused();const first=page.locator('[data-signoff-history] article').first();expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(0);expect((await first.boundingBox())!.y).toBeLessThan(700);
});

for (const action of ['archive', 'restore'] as const) {
    test(`keeps a pending job ${action} owned by its server after leaving Customer work`, async ({ page }) => {
        const method = `reception.jobs.${action}`;
        await page.goto(`${BASE}?jobs=6&server_profiles=multiple&closeout=${action === 'archive' ? 'ready' : 'archived'}#reception/jobs/job-1/closeout`);
        const closeout = page.locator('[data-job-closeout]:visible');
        const submit = closeout.getByRole('button', { name: action === 'archive' ? 'Archive job' : 'Restore job', exact: true });
        if (action === 'archive') await closeout.getByRole('checkbox').check();
        await expect(submit).toBeEnabled();
        await page.evaluate(method => { (window as any).__customerUxHold = method; }, method);
        await submit.click();
        await expect.poll(async () => (await calls(page)).filter(c => c.method === method).length).toBe(1);
        const request = (await calls(page)).find(c => c.method === method)!;
        expect(request.args).toEqual({ job_id: 'job-1', expected_revision: 0, ...(action === 'archive' ? { expected_snapshot_hash: 'a'.repeat(64), confirmed: true } : {}) });
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('link', { name: 'Records', exact: true }).click();
        await expect(page.locator('[data-customer-work]')).toHaveCount(0);
        await page.locator('[data-recued-account-menu-trigger]').click();
        const account = page.locator('[data-recued-account-menu-popover]');
        const office = account.locator('[data-recued-server-switcher-item]').filter({ hasText: 'Office server' });
        await office.click();
        const review = account.locator('[data-recued-server-switcher-switch-confirm]');
        await expect(review).toContainText('Work is still finishing on');
        await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch, and check later');
        await page.evaluate(() => (window as any).__customerUxRelease?.());
        await review.locator('[data-recued-server-switcher-switch-cancel]').click();
        await office.click();
        await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch server');
        expect((await calls(page)).filter(c => c.method === method)).toHaveLength(1);
        await review.locator('[data-recued-server-switcher-switch-cancel]').click();
        await expect(office).toBeFocused();
    });
}

for (const profile of [
    { name: 'desktop', viewport: { width: 1280, height: 620 }, touch: false },
    { name: 'phone', viewport: { width: 390, height: 620 }, touch: true },
]) {
    test.describe(profile.name, () => {
        test.use({ viewport: profile.viewport, hasTouch: profile.touch, isMobile: profile.touch });
        test('shows a refused archive beside Recheck and leads with the refreshed blocker', async ({ page }) => {
            await page.goto(BASE + '?jobs=6&journey=verification&closeout=stale#reception/jobs/job-1/closeout');
            const closeout = page.getByRole('region', { name: 'Job closeout', exact: true });
            const decision = closeout.getByRole('complementary', { name: 'Closeout decision', exact: true });
            const status = decision.getByRole('status');
            const confirm = decision.getByRole('checkbox');
            const archive = decision.getByRole('button', { name: 'Archive job', exact: true });
            const recheck = decision.getByRole('button', { name: 'Recheck closeout', exact: true });
            const activate = (control: Locator) => profile.touch ? control.tap() : control.click();
            await expect(status).toHaveText('This job is ready for your closeout review.');
            await expect(archive).toBeDisabled();
            await expect(closeout.getByRole('table', { name: 'Job invoices', exact: true }).locator('tbody tr')).toHaveCount(8);
            await confirm.check();
            await activate(archive);
            await expect(status).toHaveText('This job changed. Recheck closeout before archiving.');
            await expect(status).toBeInViewport({ ratio: 1 });
            // A 44 px button can sit a fraction of a pixel outside the viewport after scroll rounding.
            await expect(recheck).toBeInViewport({ ratio: 0.98 });
            await expect(recheck).toBeFocused();
            await expect(confirm).not.toBeChecked();
            await expect(confirm).toBeDisabled();
            await expect(archive).toBeDisabled();
            await expect(closeout.getByRole('region', { name: 'Balances' })).toContainText('£0.00');
            const writes = async () => (await calls(page)).filter(call => call.method === 'reception.jobs.archive');
            expect(await writes()).toEqual([{
                method: 'reception.jobs.archive',
                args: { job_id: 'job-1', expected_revision: 0, expected_snapshot_hash: 'a'.repeat(64), confirmed: true },
            }]);
            await activate(recheck);
            const blockers = closeout.getByRole('region', { name: 'Before you archive', exact: true });
            await expect(blockers.getByRole('heading')).toBeFocused();
            const reviewInvoice = blockers.getByRole('link', { name: 'Review invoice INV-M08', exact: true });
            await expect(reviewInvoice).toBeInViewport({ ratio: 1 });
            await expect(blockers.getByRole('link', { name: /^Review invoice/u })).toHaveCount(1);
            await expect(closeout.getByRole('table', { name: 'Job invoices' }).getByRole('link', { name: 'INV-M01', exact: true })).toBeVisible();
            await expect(closeout.getByRole('region', { name: 'Balances' })).toContainText('£35.00');
            await expect(archive).toBeDisabled();
            expect(await writes()).toHaveLength(1);
        });
    });
}
