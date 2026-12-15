import { expect, test, type Page } from '@playwright/test';
import type { RecordsOwnerSearchRequest, SavedDataView, SavedDataViewDefinition } from '@recued/contracts';
import { openRecordsFilters, openRecordsManagement, recordsResultRows as rows } from './helpers/records.js';
const URL = '/full-app-harness.html?data=records-navigation&records_browse=1';
const KEY = 'recued-test-saved-data-views';
const ID = 'view_00000000-0000-4000-8000-000000000001';
const definition = { tab: 'records' as const, owner: { publisher: 'publisher-a', pack_slug: 'same-board' }, entity: 'job' };
const toolbar = (page: Page) => page.locator('[data-saved-data-views]');
const requests = (page: Page): Promise<RecordsOwnerSearchRequest[]> => page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-records-searches') ?? '[]'));
const stored = (page: Page) => page.evaluate(key => JSON.parse(sessionStorage.getItem(key) ?? '[]'), KEY);
const ready = async (page: Page) => {
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-data-route]')).toBeVisible();
};
const bootSaved = async (page: Page, view: SavedDataViewDefinition = definition, url = URL) => {
  await page.addInitScript(({ key, id, definition }) => {
    if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, JSON.stringify([
      { id, name: 'Jobs', definition, revision: 1, created_at: 1, updated_at: 1 },
    ]));
  }, { key: KEY, id: ID, definition: view });
  await page.goto(`${url}#views/${ID}`);
  await ready(page);
};
const addFilter = async (page: Page, index: number, field: string, op: string, value: string) => {
  await openRecordsFilters(page);
  await page.getByRole('button', { name: 'Add filter', exact: true }).click();
  await page.getByLabel(`Filter ${index} field`, { exact: true }).selectOption(field);
  await page.getByLabel(`Filter ${index} condition`, { exact: true }).selectOption(op);
  await page.getByLabel(`Filter ${index} value`, { exact: true }).fill(value);
};
const apply = async (page: Page) => {
  await page.getByRole('button', { name: 'Apply view', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Apply view', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
};

test('a saved Records view keeps unselected changes pending after reopening', async ({ page }) => {
  await bootSaved(page, definition, `${URL}&records_review=1`);
  const summary = page.getByText(/^What changed ·/);
  const panel = page.locator('.records-changes');
  const change = (id: string) => panel.getByRole('checkbox', { name: new RegExp(`change to job/${id},`) });
  const first = change('job-010');
  const middle = change('job-011');
  const last = change('job-012');
  await openRecordsManagement(page);
  await summary.click();
  await expect(panel.getByRole('checkbox')).toHaveCount(3);
  await middle.press('Space');
  await expect(middle).toBeChecked();
  await expect(middle).toBeFocused();
  await panel.getByRole('button', { name: 'Mark selected reviewed', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Mark page reviewed', exact: true })).toBeEnabled();
  await expect(first).toBeVisible();
  await expect(middle).toHaveCount(0);
  await expect(last).toBeVisible();

  const alerts = toolbar(page).locator('[data-opened-view-alert]');
  await alerts.getByRole('button', { name: 'Notify me for Jobs', exact: true }).click();
  await expect(alerts.getByRole('button', { name: 'Pause alerts for Jobs', exact: true })).toBeVisible();
  await page.reload();
  await ready(page);
  await openRecordsManagement(page);
  await summary.click();
  await expect(first).toBeVisible();
  await expect(middle).toHaveCount(0);
  await expect(last).toBeVisible();
});

test('a Records change links the watcher that ran and labels the skipped watcher', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 });
  await bootSaved(page, definition, `${URL}&records_review=1&records_triggered_runs=1&journey=verification`);
  await openRecordsManagement(page);
  await page.getByText(/^What changed ·/).click();
  const change = page.locator('.records-change-events > li').filter({ hasText: 'job-010' });
  await change.getByText('Triggered runs', { exact: true }).click();
  const ran = change.getByRole('listitem').filter({ hasText: 'calendar/schedule-review' });
  const skipped = change.getByRole('listitem').filter({ hasText: 'notify-job-owner' });
  await expect(ran).toContainText('Succeeded');
  await expect(skipped).toContainText('Skipped');
  await expect(skipped.getByRole('link', { name: 'Open run' })).toHaveCount(0);
  await ran.getByRole('link', { name: 'Open run' }).click();
  await expect(page).toHaveURL(/#logs\/run-verify$/u);
  await expect(page.locator('[data-recued-logs-detail="run-verify"]')).toBeVisible();
});

test('Records applies filters and sorting before paging and saves settings without cursors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${URL}#data/records`);
  await ready(page);
  await page.getByRole('tab', { name: 'job', exact: false }).click();
  await expect(rows(page)).toHaveCount(100);
  await addFilter(page, 1, 'title', 'prefix', 'Open');
  await addFilter(page, 2, 'amount', 'gte', '10.2500');
  await page.getByLabel('Sort records', { exact: true }).selectOption('-amount');
  await expect(toolbar(page).getByRole('button', { name: 'Save current view', exact: true })).toBeDisabled();
  await apply(page);
  await expect(rows(page).first()).toContainText('Open 238');
  expect((await requests(page)).at(-1)).toMatchObject({ entity: 'job', filters: {
    title: { op: 'prefix', value: 'Open' }, amount: { op: 'gte', value: '10.2500' },
  }, sort: '-amount' });
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(14);
  await expect(rows(page).first()).toContainText('Open 38');
  expect((await requests(page)).at(-1)?.cursor).toBeTruthy();
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(rows(page).first()).toContainText('Open 238');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(14);
  await toolbar(page).getByRole('button', { name: 'Save current view', exact: true }).click();
  await toolbar(page).getByLabel('View name', { exact: true }).fill('Open jobs');
  await toolbar(page).getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(toolbar(page).locator('[data-view-notice]')).toContainText('Saved');
  const saved = (await stored(page))[0];
  expect(Object.keys(saved.definition).sort()).toEqual(['entity', 'filters', 'owner', 'sort', 'tab']);
  // D-291 — the saved-view list is its own route; `#data` only saves and links.
  await page.evaluate(() => window.__app.setHash('#views'));
  await toolbar(page).getByRole('link', { name: 'Open jobs', exact: true }).click();
  await expect(rows(page).first()).toContainText('Open 238');
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(14);
  await expect(page).toHaveURL(new RegExp(`#views/${saved.id}$`));
  await expect(toolbar(page).locator('[data-view-modified]')).toHaveCount(0);
  const savedRow = page.getByRole('button', { name: 'Open record job-038', exact: true });
  await savedRow.press('Enter');
  await expect(page.locator('#records-detail-title')).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#views/${saved.id}$`));
  await expect(savedRow).toBeFocused();
  await expect(rows(page)).toHaveCount(14);
  await page.reload();
  await ready(page);
  await expect(rows(page).first()).toContainText('Open 238');
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
  expect(errors).toEqual([]);
});

test('counts groups across pages and reopens the saved grouping without the selected group or page', async ({ page }) => {
  await page.goto(`${URL}#data/records`);
  await ready(page);
  await page.getByRole('tab', { name: 'job', exact: false }).click();
  await addFilter(page, 1, 'amount', 'gte', '10.0000');
  await page.getByLabel('Sort records', { exact: true }).selectOption('-amount');
  const groupBy = page.getByRole('combobox', { name: 'Group by', exact: true });
  await groupBy.selectOption('status');
  await apply(page);
  const groups = page.getByRole('region', { name: 'Record groups', exact: true });
  const open = groups.getByRole('button', { name: 'open 115 records', exact: true });
  await expect(open).toBeVisible();
  await expect(groups.getByRole('button', { name: 'closed 115 records', exact: true })).toBeVisible();
  await open.press('Enter');
  const back = page.getByRole('button', { name: 'Back to groups', exact: true });
  await expect(back).toBeFocused();
  await expect(rows(page).first()).toContainText('Open 238');
  await expect(rows(page)).toHaveCount(100);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(15);
  await expect(rows(page).last()).toContainText('Open 10');
  expect((await requests(page)).at(-1)).toMatchObject({
    group_by: 'status', group_key: 'open', filters: { amount: { op: 'gte', value: '10.0000' } },
  });
  await toolbar(page).getByRole('button', { name: 'Save current view', exact: true }).click();
  await toolbar(page).getByLabel('View name', { exact: true }).fill('Jobs by status');
  await toolbar(page).getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(toolbar(page).locator('[data-view-notice]')).toContainText('Saved');
  const saved = (await stored(page))[0];
  expect(saved.definition).toEqual({
    ...definition, group_by: 'status', sort: '-amount', filters: { amount: { op: 'gte', value: '10.0000' } },
  });
  await back.press('Enter');
  await expect(open).toBeFocused();
  await page.evaluate(() => window.__app.setHash('#views'));
  await toolbar(page).getByRole('link', { name: 'Jobs by status', exact: true }).click();
  await expect(open).toBeVisible();
  await openRecordsFilters(page);
  await expect(groupBy).toHaveValue('status');
  expect((await requests(page)).at(-1)).toMatchObject({ group_by: 'status' });
  expect((await requests(page)).at(-1)).not.toHaveProperty('group_key');
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
});

test('Desktop Saved views switches by keyboard and restores the previous filtered Records view on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const closedId = 'view_00000000-0000-4000-8000-000000000002';
  const hiddenId = 'view_00000000-0000-4000-8000-000000000003';
  const pack = { publisher: 'publisher-a', slug: 'same-board' };
  const makeView = (id: string, name: string, prefix: string): SavedDataView => ({
    id, name, revision: 1, created_at: 1, updated_at: 1,
    definition: { ...definition, filters: { title: { op: 'prefix', value: prefix } }, sort: '-amount' },
  });
  const views = [
    makeView(ID, 'Open jobs', 'Open'),
    { ...makeView(closedId, 'Closed jobs', 'Closed'), pack },
    { id: hiddenId, name: 'All jobs', definition, revision: 1, created_at: 1, updated_at: 1, pack, hidden: true },
  ];
  await page.addInitScript(({ key, views }) => sessionStorage.setItem(key, JSON.stringify(views)), { key: KEY, views });
  await page.goto(`${URL}#views/${ID}`);
  await ready(page);
  await expect(rows(page).first()).toContainText('Open 238');

  const switcher = toolbar(page).locator('[data-view-switcher]');
  const trigger = switcher.locator('summary');
  const openJobs = switcher.getByRole('link', { name: 'Open jobs', exact: true });
  const closedJobs = switcher.getByRole('link', { name: 'Closed jobs From same-board', exact: true });
  await expect(trigger).toHaveText('Open jobs');
  await trigger.press('Enter');
  await expect(openJobs).toHaveAttribute('aria-current', 'page');
  await expect(switcher.getByRole('link', { name: /All jobs/ })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(openJobs).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(switcher).not.toHaveAttribute('open');
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(closedJobs).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`#views/${closedId}$`));
  await expect(rows(page).first()).toContainText('Closed 239');
  await expect(trigger).toHaveText('Closed jobs');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  await expect(rows(page).first()).toContainText('Open 238');
  await expect(trigger).toHaveText('Open jobs');

  await trigger.press('Enter');
  await page.keyboard.press('Tab');
  await expect(openJobs).toBeFocused();
  await page.setViewportSize({ width: 1279, height: 900 });
  await expect(toolbar(page).locator('[data-view-library] summary')).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(trigger).toBeFocused();

  await toolbar(page).getByRole('link', { name: 'Manage views', exact: true }).click();
  await expect(page).toHaveURL(/#views$/);
  await toolbar(page).getByRole('button', { name: 'Actions for Open jobs', exact: true }).press('Enter');
  await expect(toolbar(page).getByRole('button', { name: 'Rename Open jobs', exact: true })).toBeVisible();
  await toolbar(page).getByRole('button', { name: 'Actions for All jobs', exact: true }).press('Enter');
  await expect(toolbar(page).getByRole('button', { name: 'Show All jobs', exact: true })).toBeVisible();
});

test('Records updates old bookmarks, reviews competing filters and saves copies', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await bootSaved(page);
  await expect(rows(page).first()).toContainText('Open 0');
  expect((await requests(page)).at(-1)).not.toHaveProperty('filters');
  expect((await requests(page)).at(-1)).not.toHaveProperty('sort');
  await openRecordsFilters(page);
  await page.getByLabel('Sort records', { exact: true }).selectOption('-amount');
  await apply(page);
  await toolbar(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(toolbar(page).locator('[data-view-notice]')).toContainText('Updated');
  expect((await stored(page))[0]).toMatchObject({ id: ID, revision: 2, definition: { ...definition, sort: '-amount' } });
  await addFilter(page, 1, 'title', 'prefix', 'Open');
  await apply(page);
  await page.evaluate(key => {
    const views = JSON.parse(sessionStorage.getItem(key)!);
    views[0].definition.filters = { title: { op: 'prefix', value: 'Closed <other>' } };
    views[0].definition.sort = 'amount';
    views[0].revision += 1;
    sessionStorage.setItem(key, JSON.stringify(views));
  }, KEY);
  await toolbar(page).getByRole('button', { name: 'Update view', exact: true }).click();
  const review = toolbar(page).getByRole('button', { name: 'Review changes', exact: true });
  await expect(review).toBeEnabled();
  await expect(page.getByLabel('Filter 1 value', { exact: true })).toHaveValue('Open');
  await review.click();
  const dialog = page.getByRole('dialog', { name: 'Review saved view changes', exact: true });
  const current = dialog.getByRole('region', { name: 'Currently saved', exact: true });
  const changes = dialog.getByRole('region', { name: 'Your changes', exact: true });
  await expect(current).toContainText('Closed <other>');
  await expect(current).toContainText('Sort: amount ascending');
  await expect(changes).toContainText('Sort: amount descending');
  await dialog.getByRole('button', { name: 'Replace saved settings', exact: true }).click();
  await expect(toolbar(page).locator('[data-view-notice]')).toContainText('Updated');
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  expect((await stored(page))[0]).toMatchObject({ revision: 4, definition: { filters: { title: { value: 'Open' } }, sort: '-amount' } });
  await page.getByLabel('Filter 1 value', { exact: true }).fill('Closed');
  await apply(page);
  await toolbar(page).getByRole('button', { name: 'Save as new', exact: true }).click();
  await toolbar(page).getByLabel('View name', { exact: true }).fill('Closed jobs');
  await toolbar(page).getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(toolbar(page).locator('[data-view-notice]')).toContainText('Saved');
  const views = await stored(page);
  expect(views[0]).toMatchObject({ id: ID, revision: 4, definition: { filters: { title: { value: 'Open' } } } });
  expect(views[1]).toMatchObject({ name: 'Closed jobs', definition: { filters: { title: { value: 'Closed' } }, sort: '-amount' } });
});

test('Records restarts paging for query, kind, pack and refresh changes', async ({ page }) => {
  await bootSaved(page, { ...definition, filters: { title: { op: 'prefix', value: 'Open' } }, sort: '-amount' });
  await expect(rows(page)).toHaveCount(100);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(20);
  await openRecordsFilters(page);
  await page.getByLabel('Sort records', { exact: true }).selectOption('amount');
  await apply(page);
  await expect(rows(page).first()).toContainText('Open 0');
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(20);
  await page.getByRole('button', { name: 'Refresh results', exact: true }).click();
  await expect(rows(page)).toHaveCount(100);
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
  await page.getByRole('tab', { name: 'invoice', exact: false }).click();
  await expect(rows(page).first()).toContainText('invoice-000');
  expect((await requests(page)).at(-1)).toEqual(expect.objectContaining({ entity: 'invoice' }));
  expect((await requests(page)).at(-1)).not.toHaveProperty('filters');
  expect((await requests(page)).at(-1)).not.toHaveProperty('sort');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page).first()).toContainText('invoice-100');
  const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
  await pack.focus();
  const kindsBefore = await page.evaluate(() => window.__app.rpcCallCount('records.kind.list'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('records.kind.list'));
  await pack.selectOption('publisher-b/same-board');
  await expect(pack).toHaveAttribute('aria-busy', 'true');
  await expect(pack).toHaveAttribute('aria-disabled', 'true');
  await pack.evaluate(node => {
    const select = node as HTMLSelectElement;
    select.value = 'publisher-a/same-board';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(pack).toHaveValue('publisher-b/same-board');
  expect(await page.evaluate(() => window.__app.rpcCallCount('records.kind.list'))).toBe(kindsBefore + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.kind.list'))).toBe(1);
  await expect(rows(page).first()).toContainText('invoice-000');
  await expect(pack).toBeFocused();
  expect((await requests(page)).at(-1)).toMatchObject({ owner: { publisher: 'publisher-b' } });
  expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
});

test('the desktop Records inspector keeps filtered results and restores the table on Close and browser Back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${URL}#data/records`);
  await ready(page);

  const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
  const kind = page.getByRole('tab', { name: /^job\b/i });
  const row = page.getByRole('button', { name: 'Open record job-014', exact: true });
  const next = page.getByRole('button', { name: 'Open record job-012', exact: true });
  const index = page.getByRole('list', { name: 'Records results', exact: true });
  const heading = page.locator('#records-detail-title');
  const filterToggle = page.locator('summary').filter({ hasText: /^Filters and sort/ });
  const filters = page.getByRole('form', { name: 'Records view options' });
  const filterValue = filters.getByLabel('Filter 1 value', { exact: true });
  const applied = page.getByRole('region', { name: 'Applied filters and sorting' });
  await expect(rows(page)).toHaveCount(100);
  await pack.selectOption('publisher-b/same-board');
  await kind.click();
  await addFilter(page, 1, 'title', 'prefix', 'Open');
  await page.getByLabel('Sort records', { exact: true }).selectOption('-amount');
  await apply(page);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows(page)).toHaveCount(20);
  await expect(rows(page).first()).toContainText('Open 38');
  await filterToggle.click();
  const queryCount = (await requests(page)).length;
  const scroll = page.locator('[data-recued-webclient-content]');
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  const scrollTop = await scroll.evaluate(node => node.scrollTop);
  expect(scrollTop).toBeGreaterThan(0);

  const open = async () => {
    await row.press('Enter');
    await expect(heading).toBeFocused();
    await expect(page).toHaveURL(/#data\/records\/publisher-b\/same-board\/job\/job-014$/);
    await expect(index.getByRole('listitem')).toHaveCount(20);
    await expect(index.getByRole('listitem').first()).toContainText('Open 38');
    await expect(index).not.toContainText('publisher-b@example.test');
    await expect(row).toHaveAttribute('aria-current', 'true');
    await expect(filters).toBeHidden();
    await expect(applied).toContainText('Title starts with "Open"');
    await expect(applied).toContainText('Amount — descending');
  };
  const expectList = async (selection: typeof row) => {
    await expect(page).toHaveURL(/#data\/records$/);
    await expect(index).toHaveCount(0);
    await expect(pack).toHaveValue('publisher-b/same-board');
    await expect(kind).toHaveAttribute('aria-selected', 'true');
    await expect(filters).toBeHidden();
    await expect(applied).toContainText('Title starts with "Open"');
    await expect(applied).toContainText('Amount — descending');
    await expect(page.getByRole('navigation', { name: 'Records pages' })).toContainText('Page 2');
    await expect(rows(page).first()).toContainText('Open 38');
    await expect(selection).toBeFocused();
    await expect(selection).toBeInViewport();
    expect(await requests(page)).toHaveLength(queryCount);
  };

  await open();
  const pane = page.getByRole('region', { name: 'Open 14', exact: true });
  await expect(pane.locator('header')).toContainText('publisher-b/same-board / job / job-014');
  const listBox = (await index.boundingBox())!;
  expect(listBox.x + listBox.width).toBeLessThan((await pane.boundingBox())!.x);
  await pane.getByRole('button', { name: 'Close inspector', exact: true }).press('Enter');
  await expectList(row);
  expect(Math.abs(await scroll.evaluate(node => node.scrollTop) - scrollTop)).toBeLessThanOrEqual(1);
  await open();
  await next.click();
  await expect(heading).toHaveText('Open 12');
  await expect(heading).toBeInViewport();
  await expect(next).toHaveAttribute('aria-current', 'true');
  await expect(row).not.toHaveAttribute('aria-current');
  await expect(page).toHaveURL(/#data\/records\/publisher-b\/same-board\/job\/job-012$/);
  await page.goBack();
  await expectList(next);

  await next.click();
  await page.getByRole('region', { name: 'Open 12', exact: true })
    .getByRole('button', { name: 'job/job-058', exact: true }).click();
  const related = page.getByRole('region', { name: 'Open 58', exact: true });
  await expect(related).toBeVisible();
  await expect(index.getByRole('listitem')).toHaveCount(20);
  await page.goBack();
  await expectList(next);

  await next.click();
  await expect(heading).toHaveText('Open 12');
  await filterToggle.press('Enter');
  await filterValue.fill('Closed');
  await filters.getByLabel('Sort records', { exact: true }).selectOption('amount');
  await expect(filterValue).toHaveValue('Closed');
  await expect(applied).toContainText('Title starts with "Open"');
  await expect(applied).toContainText('Amount — descending');
  await filterValue.press('Escape');
  await expect(filters).toBeHidden();
  await expect(filterToggle).toBeFocused();
  await expect(filterToggle.getByText('· Unapplied changes', { exact: true })).toBeVisible();
  expect(await requests(page)).toHaveLength(queryCount);
  await filterToggle.press('Enter');
  await expect(filterValue).toHaveValue('Closed');
  await filterValue.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(index).toHaveCount(0);
  await expect(heading).toBeFocused();
  await expect(heading).toHaveText('job-012');
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(filterValue).toHaveValue('Closed');
  await filterValue.press('Enter');
  await expect(index).toHaveCount(0);
  await expect(rows(page).first()).toContainText('Closed 1');
  expect(await requests(page)).toHaveLength(queryCount + 1);
  expect((await requests(page)).at(-1)).toMatchObject({ filters: { title: { op: 'prefix', value: 'Closed' } }, sort: 'amount' });
});

test('the desktop Records inspector keeps the latest selection and drops reads that settle after closing', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await bootSaved(page);
  const row = (id: string) => page.getByRole('button', { name: `Open record ${id}`, exact: true });
  const heading = page.locator('#records-detail-title');
  await row('job-004').click();
  await expect(heading).toHaveText('Open 4');

  await page.evaluate(() => window.__app.holdRpcResponses!('records.get'));
  await row('job-005').click();
  await expect(row('job-005')).toHaveAttribute('aria-busy', 'true');
  await expect(row('job-004')).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'Delete record…', exact: true })).toHaveAttribute('aria-disabled', 'true');
  await row('job-006').click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('records.get'))).toBe(3);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('records.get', 1))).toBe(1);
  await expect(heading).toHaveText('Open 6');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('records.get'))).toBe(1);
  await expect(row('job-006')).toHaveAttribute('aria-current', 'true');

  await page.evaluate(() => window.__app.holdRpcResponses!('records.get'));
  await row('job-007').click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('records.get'))).toBe(4);
  await row('job-007').press('Escape');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses!('records.get'))).toBe(1);
  await expect(heading).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  await expect(row('job-006')).toBeFocused();
});

test('direct Records links and phone row taps use the full record view', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${URL}#data/records/publisher-b/same-board/job/job-014`);
  await ready(page);
  const detail = page.getByRole('region', { name: 'job-014', exact: true });
  await expect(detail.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  const index = page.getByRole('list', { name: 'Records results', exact: true });
  await expect(index).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await detail.getByRole('button', { name: 'Back', exact: true }).click();
  await page.getByRole('button', { name: 'Open record job-032', exact: true }).click();
  const phoneHeading = page.getByRole('heading', { name: 'job-032', exact: true });
  await expect(phoneHeading).toBeFocused();
  await expect(phoneHeading).toBeInViewport();
  await expect(page.getByRole('region', { name: 'job-032', exact: true }).getByText('Open 32', { exact: true })).toBeInViewport();
  await expect(index).toHaveCount(0);
});

test.describe('Pack records on a short phone', () => {
  test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true });

  test('keeps paging in reach and restores the exact list after either Back path', async ({ page }) => {
    await page.goto(`${URL}#data/records`);
    await ready(page);
    const next = page.getByRole('button', { name: 'Next page', exact: true });
    const pager = page.getByRole('navigation', { name: 'Records pages', exact: true });
    const filters = page.locator('[data-records-filters]');
    const applied = page.getByRole('region', { name: 'Applied filters and sorting' });
    const pack = page.getByRole('combobox', { name: 'Pack', exact: true });
    await pack.selectOption('publisher-b/same-board');
    await page.getByRole('tab', { name: /^job\b/i }).tap();
    const results = page.getByRole('list', { name: 'Records results', exact: true });
    await expect(rows(page)).toHaveCount(100);
    await expect(rows(page).first()).toContainText('Open 0');
    await expect(rows(page).first()).toContainText('job-000');
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
    await expect(next).toBeInViewport({ ratio: 1 });
    await expect(results).not.toContainText('publisher-b@example.test');

    await addFilter(page, 1, 'title', 'prefix', 'Open');
    await page.getByLabel('Sort records', { exact: true }).selectOption('-amount');
    await apply(page);
    await filters.locator('summary').tap();
    await expect(filters).not.toHaveAttribute('open');
    await next.tap();
    await expect(rows(page)).toHaveCount(20);
    await expect(rows(page).first()).toContainText('Open 38');
    await expect(pager).toContainText('Page 2 · 20 records');

    const row = page.getByRole('button', { name: 'Open record job-030', exact: true });
    const content = page.locator('[data-recued-webclient-content]');
    const listReads = await requests(page);
    const open = async (): Promise<number> => {
      await row.evaluate(node => node.scrollIntoView({ block: 'center' }));
      await expect(row).toBeInViewport({ ratio: 1 });
      await expect(next).toBeInViewport({ ratio: 1 });
      const top = await content.evaluate(node => node.scrollTop);
      expect(top).toBeGreaterThan(0);
      await row.tap();
      await expect(page.locator('#records-detail-title')).toHaveText('job-030');
      await expect(page).toHaveURL(/#data\/records\/publisher-b\/same-board\/job\/job-030$/);
      return top;
    };
    const expectList = async (top: number) => {
      await expect(page).toHaveURL(/#data\/records$/);
      await expect(row).toBeFocused();
      await expect(row).toBeInViewport({ ratio: 1 });
      expect(await content.evaluate(node => node.scrollTop)).toBe(top);
      await expect(rows(page)).toHaveCount(20);
      await expect(pager).toContainText('Page 2 · 20 records');
      await expect(applied).toContainText('Title starts with "Open"');
      await expect(pack).toHaveValue('publisher-b/same-board');
      expect(await requests(page)).toEqual(listReads);
    };

    const beforeButton = await open();
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await expectList(beforeButton);
    const beforeHistory = await open();
    await page.goBack();
    await expectList(beforeHistory);
  });
});

test('Records keeps a missing saved field explicit until corrected', async ({ page }) => {
  await bootSaved(page, { ...definition, filters: { retired: { op: 'eq', value: 'keep' } }, sort: '-amount' });
  await expect(page.getByRole('alert')).toContainText('cannot be used');
  expect(await requests(page)).toEqual([]);
  await openRecordsFilters(page);
  await expect(page.getByLabel('Filter 1 field', { exact: true })).toHaveValue('retired');
  await page.getByRole('button', { name: 'Refresh results', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('cannot be used');
  expect(await requests(page)).toEqual([]);
  await page.getByRole('button', { name: 'Reset view', exact: true }).click();
  await expect(rows(page)).toHaveCount(100);
  expect((await requests(page)).at(-1)).not.toHaveProperty('filters');
  await expect(toolbar(page).locator('[data-view-modified]')).toBeVisible();
});

test('Records filter controls support keyboard apply and fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await bootSaved(page);
  await expect(rows(page)).toHaveCount(100);
  await addFilter(page, 1, 'amount', 'gte', 'not a number');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Type an amount');
  expect(await requests(page)).toHaveLength(1);
  await page.getByLabel('Filter 1 value', { exact: true }).fill('230.0000');
  await page.keyboard.press('Enter');
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByRole('button', { name: 'Apply view', exact: true })).toBeFocused();
  expect((await requests(page)).at(-1)?.filters).toEqual({ amount: { op: 'gte', value: '230.0000' } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('records-filters.png'), fullPage: true });
});

test('Records disables filter editing while an export owns the reader', async ({ page }) => {
  await page.goto(`${URL}&hold_rpc=records.export#data/records`);
  await ready(page);
  await addFilter(page, 1, 'status', 'eq', 'open');
  await apply(page);
  const value = page.getByLabel('Filter 1 value', { exact: true });
  await openRecordsManagement(page);
  await page.getByRole('button', { name: 'Export kind JSON', exact: true }).click();
  await expect(value).toBeDisabled();
  await expect(page.getByLabel('Sort records', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next page', exact: true })).toHaveAttribute('aria-disabled', 'true');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.export'))).toBe(1);
  await expect(value).toBeEnabled();
  await expect(value).toHaveValue('open');
});

test('Records uses authored field labels safely in both the list and detail', async ({ page }) => {
  await page.goto('/full-app-harness.html?data=records-navigation&records_labels=1#data/records');
  await ready(page);
  await page.getByRole('tab', { name: 'job', exact: false }).click();
  await expect(page.getByRole('columnheader', { name: 'Job name <primary>', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Record ID', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Amount', exact: true })).toBeVisible();
  await expect(page.locator('.records-table')).not.toContainText('alice@example.test');
  await rows(page).getByRole('button', { name: 'Open record job-1', exact: true }).click();
  await expect(page.locator('.records-detail dt').filter({ hasText: 'Job name <primary>' })).toBeVisible();
  await page.getByText('Advanced raw-slot diagnostics', { exact: true }).click();
  await expect(page.locator('.records-detail pre')).toContainText('"key": "title"');
});

for (const width of [375, 1280]) {
  test(`Records clears an empty filtered view by keyboard at ${width}px while preserving sort and the saved view`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const value = `Unmatched <&>${'query'.repeat(60)}`;
    const view: SavedDataViewDefinition = { ...definition,
      filters: { title: { op: 'prefix', value } }, sort: '-amount' };
    await bootSaved(page, view);
    const summary = page.getByRole('region', { name: 'Applied filters and sorting', exact: true });
    await expect(summary).toContainText(`Title starts with "${value}"`);
    await expect(summary).toContainText('Sort: Amount — descending');
    await expect(page.locator('.records-empty-state')).toContainText('No records match the applied filters.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await summary.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('empty-filtered-records.png') });
    const before = await stored(page);
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(rows(page)).toHaveCount(100);
    await expect(rows(page).first()).toContainText('Closed 239');
    expect((await requests(page)).at(-1)).toMatchObject({ sort: '-amount' });
    expect((await requests(page)).at(-1)).not.toHaveProperty('filters');
    expect((await requests(page)).at(-1)).not.toHaveProperty('cursor');
    await expect(summary).toContainText('Applied filters: none');
    await expect(page.locator('[data-records-filters] > summary')).toBeFocused();
    expect(await stored(page)).toEqual(before);
    await expect(toolbar(page).locator('[data-view-modified]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('Records keeps applied summaries separate from edits and retains an unapplied sort when clearing filters', async ({ page }) => {
  await bootSaved(page, { ...definition, filters: { title: { op: 'prefix', value: 'No match' } }, sort: '-amount' });
  const summary = page.getByRole('region', { name: 'Applied filters and sorting', exact: true });
  await openRecordsFilters(page);
  await page.getByLabel('Filter 1 value', { exact: true }).fill('unfinished draft');
  await expect(summary).toContainText('Title starts with "No match"');
  await expect(summary).not.toContainText('unfinished draft');
  await page.getByLabel('Sort records', { exact: true }).selectOption('amount');
  await expect(summary).toContainText('Sort: Amount — descending');
  expect(await requests(page)).toHaveLength(1);
  await page.getByRole('button', { name: 'Clear filters', exact: true }).click();
  await expect(rows(page)).toHaveCount(100);
  expect((await requests(page)).at(-1)).toMatchObject({ sort: '-amount' });
  await expect(page.getByLabel('Sort records', { exact: true })).toHaveValue('amount');
  await expect(page.locator('[data-records-draft-status]')).toBeVisible();
  await expect(summary).toContainText('Applied filters: none');
  await expect(summary).toContainText('Sort: Amount — descending');
  await apply(page);
  await expect(summary).toContainText('Sort: Amount — ascending');
  await expect(rows(page).first()).toContainText('Open 0');
});

for (const focusTarget of ['clear-filters', 'account-menu'] as const) {
  test(`Records blocks filter clearing during export and preserves ${focusTarget} focus afterward`, async ({ page }) => {
    await bootSaved(page, { ...definition, filters: { title: { op: 'prefix', value: 'No match' } }, sort: '-amount' });
    await page.goto(`${URL}&hold_rpc=records.export#views/${ID}`);
    await ready(page);
    const clear = page.getByRole('button', { name: 'Clear filters', exact: true });
    await expect(clear).toBeVisible();
    const before = await requests(page);
    await openRecordsManagement(page);
    await page.getByRole('button', { name: 'Export kind JSON', exact: true }).click();
    await expect(clear).toHaveAttribute('aria-disabled', 'true');
    await clear.focus();
    await page.keyboard.press('Enter');
    expect(await requests(page)).toEqual(before);
    await expect(page.getByRole('region', { name: 'Applied filters and sorting', exact: true }))
      .toContainText('Title starts with "No match"');
    const settledFocus = focusTarget === 'clear-filters' ? clear
      : page.getByRole('button', { name: 'Your account and servers', exact: true });
    await settledFocus.focus();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.export'))).toBe(1);
    await expect(clear).not.toHaveAttribute('aria-disabled', 'true');
    await expect(settledFocus).toBeFocused();
    await clear.focus();
    await page.keyboard.press('Enter');
    await expect(rows(page)).toHaveCount(100);
    expect(await requests(page)).toHaveLength(before.length + 1);
    expect((await requests(page)).at(-1)).not.toHaveProperty('filters');
    expect((await requests(page)).at(-1)).toMatchObject({ sort: '-amount' });
  });
}

test('reviews a Records change in place and refreshes the restored value after approval', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  const currentEvent = '00000000-0000-4000-8000-000000000002';
  const olderEvent = '00000000-0000-4000-8000-000000000001';
  const revisedTitle = 'Held for review <img src=x>';
  const restoredTitle = 'Ready for dispatch';
  await page.addInitScript(({ currentEvent, olderEvent, revisedTitle, restoredTitle, owner }) => {
    const receipt_id = 'lmr_77777777-7777-4777-8777-777777777777';
    const undo_id = 'undo_88888888-8888-4888-8888-888888888888';
    const review_hash = 'sha256:' + 'a'.repeat(64);
    let undone = false;
    const finished = { undo_id, predecessor_receipt_id: receipt_id, status: 'completed',
      local_receipt: { receipt_id: 'lmr_99999999-9999-4999-8999-999999999999', kind: 'records', committed_at: Date.now() } };
    const entity = 'job', id = 'job-010';
    const event = (event_id: string, revision: number) => ({
      event_id, revision, owner, entity, id, changed_fields: ['title'], activation_generation: 1,
      cause: 'recipe', subscriber_digest: 'fixture', type: 'record.updated', created_at: Date.now(), review_available: true,
    });
    Object.assign(window, {
      __connectionsFixture: (method: string, args: { event_id?: string; entity?: string; owner?: typeof owner }) => {
        if (method === 'records.changes.list') return { result: { changes: [event(olderEvent, 1), event(currentEvent, 2)], has_more: false } };
        if (method === 'records.changes.review' && args.owner?.publisher === owner.publisher && args.owner.pack_slug === owner.pack_slug) {
          if (args.event_id === olderEvent) return { result: { event_id: olderEvent, revision: 1, entity, id,
            fields: [{ field: 'title', before: 'Queued', after: restoredTitle }],
            undo: { unavailable: 'The record changed or was replaced after this update.' } } };
          if (args.event_id === currentEvent) return { result: { event_id: currentEvent, revision: 2, entity, id,
            fields: [{ field: 'title', before: restoredTitle, after: revisedTitle }],
            undo: undone ? { unavailable: 'This change was already undone.' } : { receipt_id } } };
        }
        if (method === 'records.search' && args.entity === entity && args.owner?.publisher === owner.publisher) {
          return { result: { records: [{ id, title: undone ? restoredTitle : revisedTitle,
            _record: { entity, version: 3, revision: undone ? 3 : 2, created_at: 1, updated_at: Date.now() } }] } };
        }
        return undefined;
      },
      __localChangeFixture: (method: string, args: { receipt_id?: string; undo_id?: string; review_hash?: string; decision?: string }) => {
        if (method === 'local_undo.get' && args.receipt_id === receipt_id) return { result: undone ? finished : null };
        if (method === 'local_undo.review' && args.receipt_id === receipt_id) return { result: {
          undo_id, predecessor_receipt_id: receipt_id, review_hash, expires_at: Date.now() + 60_000,
          resource_review: { schema_version: 1, operation: 'records-update', input_hash: 'b'.repeat(64), captured_at: Date.now(), resources: [{
            kind: 'records', key: id, label: 'Job', binding: 'binding', version: 'v2',
            precondition: { kind: 'records_revision', value: 2, incarnation: 'incarnation' },
            before: { title: revisedTitle }, after: { title: restoredTitle },
          }] },
        } };
        if (method === 'local_undo.decide' && args.undo_id === undo_id && args.review_hash === review_hash && args.decision === 'approve') {
          undone = true;
          return { result: finished };
        }
        return undefined;
      },
    });
  }, { currentEvent, olderEvent, revisedTitle, restoredTitle, owner: definition.owner });
  await page.goto(`${URL}#data/records`);
  await ready(page);
  await page.getByRole('tab', { name: /^job\b/i }).click();
  await expect(rows(page).first()).toContainText(revisedTitle);
  await openRecordsManagement(page);
  await page.getByText(/^What changed ·/).click();
  const trigger = (event: string) => page.locator(`button[data-action="records-review-change"][data-records-event-id="${event}"]`);
  const change = page.getByRole('dialog', { name: 'Review change', exact: true });

  await trigger(olderEvent).press('Enter');
  await expect(change.getByRole('cell', { name: 'Queued', exact: true })).toBeVisible();
  await expect(change.getByText('The record changed or was replaced after this update.')).toBeVisible();
  await expect(change.getByRole('button', { name: 'Review undo', exact: true })).toHaveCount(0);
  await change.getByRole('button', { name: 'Close', exact: true }).press('Escape');
  await expect(trigger(olderEvent)).toBeFocused();

  await trigger(currentEvent).press('Enter');
  const values = change.getByRole('table', { name: 'Changed values' });
  await expect(values.getByRole('cell', { name: restoredTitle, exact: true })).toBeVisible();
  await expect(values.getByRole('cell', { name: revisedTitle, exact: true })).toBeVisible();
  await expect(values.locator('img')).toHaveCount(0);
  await expect(change.getByRole('button', { name: 'Close', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.__app.rpcCallCount('local_undo.review'))).toBe(0);
  await change.getByRole('button', { name: 'Review undo', exact: true }).click();
  await expect(change.getByRole('heading', { name: 'Undo this change?' })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('local_undo.decide'))).toBe(0);
  await change.getByRole('button', { name: 'Approve undo', exact: true }).press('Enter');
  await expect(change.getByText('Undone. The change was reversed.')).toBeVisible();
  await change.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(rows(page).first()).toContainText(restoredTitle);
  await expect(trigger(currentEvent)).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('local_undo.decide'))).toBe(1);
});
