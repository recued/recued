import { expect, type Locator, type Page } from '@playwright/test';
export const jobCards = (page: Page) => page.locator('[data-job-list]:visible>article');
export const jobTitleLink = (card: Locator) => card.getByRole('heading', { level: 3 }).getByRole('link');
export const openJob = async (page: Page, tab = 'overview', index = 0) => {
    if (!await page.getByRole('navigation', { name: 'Job sections', exact: true }).count())
        await jobTitleLink(jobCards(page).nth(index)).click();
    await expect(page.locator('[data-customer-job-header] h2')).not.toHaveText('Customer job');
    await page.getByRole('navigation', { name: 'Job sections', exact: true }).getByRole('link', { name: { overview: 'Overview', activity: 'Activity', billing: 'Billing', followups: 'Follow-ups', closeout: 'Closeout' }[tab], exact: true }).click();
    await expect(page.getByRole('navigation',{name:'Job sections',exact:true}).getByRole('link',{name:{overview:'Overview',activity:'Activity',billing:'Billing',followups:'Follow-ups',closeout:'Closeout'}[tab],exact:true})).toHaveAttribute('aria-current','page');
    await expect(page.locator('[data-customer-job-header] h2')).not.toHaveText('Customer job');
};
/** A job's status (Work, Customer reply, Payment) shows on its Overview only. Until 69cea0359 the
 *  Billing and Follow-ups sections kept a hidden copy of it, and `toContainText` reads hidden text,
 *  so specs on those sections passed on status the owner could not see there. This opens the
 *  Overview and expects each text where the owner reads it, rendered. */
export const expectJobStatus = async (page: Page, ...texts: string[]) => {
    await openJob(page, 'overview');
    const status = page.locator('[data-job-list] [data-job-overview] .job-statuses');
    await expect(status).toBeVisible();
    for (const text of texts)
        await expect(status).toContainText(text, { useInnerText: true });
    return status;
};
export const boardFilters = async (page: Page) => {
    const toggle = page.getByRole('button', { name: 'Filters', exact: true });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
};
export const accountCards = (page: Page) => page.locator('[data-customer-account-list] > article');
export const accountTab = (page: Page, name: 'Work' | 'Payments' | 'Statement') =>
    page.getByRole('tab', { name, exact: true });
export const accountBack = (page: Page) => page.getByRole('link', { name: 'Back to customer accounts', exact: true });

export const openCustomerAccount = async (page: Page, index = 0) => {
    const link = accountCards(page).nth(index).getByRole('link', { includeHidden: true });
    await expect(link).toHaveCount(1);
    if (await link.getAttribute('aria-current') === 'page') return;
    if (!await link.isVisible() && await accountBack(page).isVisible()) await accountBack(page).click();
    await link.click();
    await expect(accountTab(page, 'Work')).toHaveAttribute('aria-selected', 'true');
};

export const accountMenuAction = async (page: Page, name: 'Edit account and linked jobs' | 'Edit contact defaults') => {
    const menu = page.locator('[data-account-more]:visible');
    if (await menu.getAttribute('open') === null) await menu.locator('summary').click();
    return menu.getByRole('button', { name, exact: true });
};
export const invoiceSection = async (page: Page, name: 'Credits' | 'Refunds' | 'Documents' | 'Payments') => { await page.getByRole('navigation', { name: 'Invoice billing sections' }).getByRole('button', { name, exact: true }).click(); };

const followupQueueNames = {
    signoff: 'Sign-offs',
    completion: 'Completions',
    payment: 'Invoice payments',
    'account-payment': 'Account payments',
} as const;
type FollowupQueue = keyof typeof followupQueueNames;
export const followupTab = (page: Page, queue: FollowupQueue) =>
    page.getByRole('tab', { name: followupQueueNames[queue], exact: true });
export const followupPanel = (page: Page, queue: FollowupQueue) =>
    page.locator('[data-customer-followup-group="' + queue + '"]');
export const selectFollowupQueue = async (page: Page, queue: FollowupQueue) => {
    const tab = followupTab(page, queue);
    if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    const panel = followupPanel(page, queue);
    await expect(panel).toBeVisible();
    return panel;
};
export const followupRowAction = async (row: Locator, name: string) => {
    await expect(row).toBeVisible();
    const action = row.getByRole('button', { name, exact: true });
    if (!await action.isVisible()) {
        const menu = row.locator('[data-followup-row-menu]');
        if (await menu.getAttribute('open') === null) await menu.locator('summary').click();
    }
    await expect(action).toBeVisible();
    return action;
};
