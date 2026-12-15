import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test, type Page } from '@playwright/test';
import type { SavedDataView, SavedDataViewDefinition } from '@recued/contracts';
import { openSavedViewList } from './helpers/saved-data-views.js';

const BASE = `${HARNESS_ORIGIN}/full-app-harness.html`;
const ID = 'view_00000000-0000-4000-8000-000000000002';
const KEY = 'recued-test-saved-data-views';
const tools = (page: Page) => page.locator('[data-saved-data-views]');
const query = (page: Page) => page.locator('[data-recued-data-contact-search]');
const stored = (page: Page): Promise<SavedDataView[]> => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key)!), KEY);
const boot = async (page: Page, definition: SavedDataViewDefinition = { tab: 'contact', query: 'Acme' }, holdUpdate = false): Promise<void> => {
  await page.addInitScript(({ key, view }) => {
    if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, JSON.stringify([view]));
  }, { key: KEY, view: { id: ID, name: 'My view', definition, revision: 1, created_at: 1, updated_at: 1 } });
  await page.goto(`${BASE}?data=${definition.tab === 'task' ? 'work-entities-paged&task_filters=1' : 'contacts'}${holdUpdate ? '&hold_rpc=data_views.update' : ''}#views/${ID}`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toBeVisible();
};
// A search repaint can detach a locator's resolved element before evaluate runs.
// Set selection on the live focus owner in one browser operation.
const selectDraftText = async (page: Page, start: number, end: number, direction: 'forward' | 'backward' | 'none' = 'none'): Promise<void> => {
  await page.evaluate(({ start, end, direction }) => {
    const input = document.activeElement;
    if (!(input instanceof HTMLInputElement) || input.closest('[role="dialog"]') === null) {
      throw new Error('The draft input must own keyboard focus before setting selection.');
    }
    input.setSelectionRange(start, end, direction);
  }, { start, end, direction });
};
const releaseUpdate = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.update'))).toBe(1);
};
const peerUpdate = async (page: Page, queryText: string): Promise<void> => {
  await page.evaluate(({ key, text }) => {
    const views = JSON.parse(sessionStorage.getItem(key)!);
    views[0].definition = { ...views[0].definition, query: text };
    views[0].name = 'Other browser'; views[0].revision += 1;
    sessionStorage.setItem(key, JSON.stringify(views));
  }, { key: KEY, text: queryText });
};

test('Saved view updates show Modified immediately and keep the bookmark and mounted reader', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await boot(page);
  await expect(query(page)).toHaveValue('Acme');
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toBeDisabled();
  await query(page).fill('Changed');
  await expect(tools(page).locator('[data-view-modified]')).toHaveText('Modified');
  await expect(query(page)).toBeFocused();
  await query(page).fill('Acme');
  await expect(tools(page).locator('[data-view-modified]')).toHaveCount(0);
  await query(page).fill('Updated search');
  await page.locator('[data-recued-data-route]').evaluate((element) => element.setAttribute('data-reader-kept', 'yes'));
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('bookmark stays the same');
  await expect(page.locator('[data-recued-data-route]')).toHaveAttribute('data-reader-kept', 'yes');
  await expect(tools(page).locator('[data-view-modified]')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  expect(await stored(page)).toEqual([expect.objectContaining({ id: ID, name: 'My view', revision: 2,
    created_at: 1, definition: { tab: 'contact', query: 'Updated search' } })]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.get'))).toBe(1);
  await page.reload();
  await expect(query(page)).toHaveValue('Updated search');
  await expect(tools(page).locator('[data-view-modified]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Saved view updates replace Overdue with Next seven days at the same task bookmark', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(new Date('2026-09-07T14:00:00-07:00'));
  await boot(page, { tab: 'task', query: 'Task', source_id: null, booking_lifecycle: 'all',
    task_filters: { completion: 'open', due: 'overdue', sort: 'due_asc' } });
  const filters = page.getByRole('button', { name: 'Task filters', exact: true });
  await filters.click();
  const due = page.getByLabel('Due date', { exact: true });
  await expect(due).toHaveValue('overdue');
  await due.selectOption('next_7_days');
  await expect(tools(page).locator('[data-view-modified]')).toBeVisible();
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated');
  await page.reload();
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.work-entity-task-active-filters')).toContainText('Open tasks · Next seven days · Sorted by due date');
  await filters.click();
  await expect(due).toHaveValue('next_7_days');
  await expect(page.getByLabel('Task status', { exact: true })).toHaveValue('open');
  await expect(page.getByLabel('Sort tasks', { exact: true })).toHaveValue('due_asc');
  await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toHaveValue('Task');
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('recued-saved-view-update.png'), fullPage: true });
});

test('desktop Save as new keeps the reader in place and saves the reviewed settings as a separate bookmark', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const definition: SavedDataViewDefinition = { tab: 'task', query: '', source_id: null, booking_lifecycle: 'all',
    task_filters: { completion: 'open', due: 'all', sort: 'due_asc' } };
  await page.setViewportSize(desktop);
  await page.clock.setFixedTime(new Date('2026-09-07T14:00:00-07:00'));
  await boot(page, definition);
  const draft = page.getByRole('searchbox', { name: 'Search tasks' });
  const copy = tools(page).getByRole('button', { name: 'Save as new', exact: true });
  const dialog = tools(page).getByRole('dialog', { name: 'Save as new', exact: true });
  const settings = dialog.getByRole('region', { name: 'View settings' });
  const name = tools(page).getByLabel('View name', { exact: true });
  const firstTask = page.locator('.work-entity-list-row-button[data-kind="task"]').first();
  const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);

  await draft.fill('Task');
  await expect(firstTask).toBeInViewport({ ratio: 0.95 });
  const initialScroll = await scrollTop();
  await expect(copy).toHaveAttribute('aria-haspopup', 'dialog');
  await copy.press('Enter');
  await expect(settings).toContainText('Search: “Task”');
  await expect(name).toBeFocused();
  await expect(firstTask).toBeInViewport({ ratio: 0.95 });
  expect(await scrollTop()).toBe(initialScroll);
  await name.fill('Unused name');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(copy).toBeFocused();
  await copy.press('Enter');
  await expect(name).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(copy).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);
  await expect(draft).toHaveValue('Task');
  expect(await stored(page)).toHaveLength(1);

  await copy.press('Enter');
  await name.fill('A separate view');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('A separate view');
  await draft.fill('Task 0');
  await page.setViewportSize(desktop);
  await expect(page).toHaveURL(/#data\/task$/);
  const readerAddress = page.url();
  await expect(settings).toContainText('Search: “Task”');
  await name.press('Enter');
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Saved “A separate view”');
  const views = await stored(page);
  expect(views).toHaveLength(2);
  expect(views[0]).toMatchObject({ id: ID, revision: 1, definition });
  expect(views[1]).toMatchObject({ name: 'A separate view', revision: 1, definition: { ...definition, query: 'Task' } });
  expect(views[1]!.id).not.toBe(ID);
  await expect(page).toHaveURL(readerAddress);
  await expect(copy).toBeFocused();
  await expect(draft).toHaveValue('Task 0');
  await expect(tools(page).locator('[data-view-modified]')).toBeVisible();
  await openSavedViewList(page);
  await tools(page).locator('details').getByRole('link', { name: 'A separate view', exact: true }).click();
  await expect(draft).toHaveValue('Task');
  await expect(page).toHaveURL(new RegExp(`#views/${views[1]!.id}$`));
  await expect(tools(page).locator('[data-view-modified]')).toHaveCount(0);
});

test('Saved view updates require review after each competing revision and preserve local settings', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await boot(page);
  await query(page).fill('My settings');
  await peerUpdate(page, 'Their <first> settings');
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  const review = tools(page).getByRole('group', { name: 'Review saved view changes' });
  await expect(review).toContainText('Their <first> settings');
  await expect(review).toContainText('My settings');
  await expect(query(page)).toHaveValue('My settings');
  expect((await stored(page))[0]).toMatchObject({ revision: 2, definition: { query: 'Their <first> settings' } });
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(1);
  // A second peer write invalidates even the explicitly reviewed replacement.
  await peerUpdate(page, 'Their second settings');
  await review.getByRole('button', { name: 'Replace saved settings' }).click();
  await expect(review).toContainText('Their second settings');
  expect((await stored(page))[0]!.revision).toBe(3);
  await review.getByRole('button', { name: 'Replace saved settings' }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated “Other browser”');
  expect((await stored(page))[0]).toMatchObject({ revision: 4, definition: { tab: 'contact', query: 'My settings' } });
  await expect(review).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('desktop conflict review preserves the task list and closes when a newer Refresh arrives', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.clock.setFixedTime(new Date('2026-09-07T14:00:00-07:00'));
  await boot(page, { tab: 'task', query: '', source_id: null, booking_lifecycle: 'all',
    task_filters: { completion: 'open', due: 'all', sort: 'due_asc' } });
  const draft = page.getByRole('searchbox', { name: 'Search tasks' });
  const refresh = tools(page).getByRole('button', { name: 'Refresh saved views', exact: true });
  const review = tools(page).getByRole('button', { name: 'Review changes', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Review saved view changes', exact: true });
  const current = dialog.getByRole('region', { name: 'Currently saved', exact: true });
  const firstTask = page.locator('.work-entity-list-row-button[data-kind="task"]').first();
  const scrollTop = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);

  await draft.fill('Task');
  await expect(tools(page).getByText('Modified', { exact: true })).toBeVisible();
  await peerUpdate(page, 'Their <first> filters');
  await refresh.press('Enter');
  await expect(review).toBeEnabled();
  await expect(dialog).toHaveCount(0);
  await expect(tools(page).getByText(/Your unsaved filter changes are not monitored/)).toBeVisible();
  await expect(firstTask).toBeInViewport({ ratio: 0.95 });
  const initialScroll = await scrollTop();
  await review.press('Enter');
  await expect(current).toContainText('Their <first> filters');
  await expect(dialog.getByRole('region', { name: 'Your changes', exact: true })).toContainText('Search: “Task”');
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(review).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);

  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  await peerUpdate(page, 'Their second filters');
  await refresh.press('Enter');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await review.press('Enter');
  await expect(current).toContainText('Their <first> filters');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(dialog).toHaveCount(0);
  await expect(review).toBeFocused();
  await expect(draft).toHaveValue('Task');
  await review.press('Enter');
  await expect(current).toContainText('Their second filters');

  await page.setViewportSize({ width: 1100, height: 620 });
  const inline = tools(page).getByRole('group', { name: 'Review saved view changes', exact: true });
  await expect(dialog).toHaveCount(0);
  await expect(inline).toBeFocused();
  await expect(inline).toContainText('Their second filters');
  await page.setViewportSize(desktop);
  await expect(review).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await expect(draft).toHaveValue('Task');
  await review.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(review).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(0);
});

test('desktop replacement retries only after a fresh read and another explicit review', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page);
  await query(page).fill('My settings');
  await peerUpdate(page, 'Their first settings');
  const refresh = tools(page).getByRole('button', { name: 'Refresh saved views', exact: true });
  const review = tools(page).getByRole('button', { name: 'Review changes', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Review saved view changes', exact: true });
  const replace = dialog.getByRole('button', { name: 'Replace saved settings', exact: true });
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).press('Enter');
  await expect(review).toBeFocused();
  await expect(dialog).toHaveCount(0);
  await review.press('Enter');
  await expect(dialog).toContainText('Their first settings');
  await peerUpdate(page, 'Their newer settings');
  await page.evaluate(() => {
    let fail = true;
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method !== 'data_views.list' || !fail) return undefined;
      fail = false;
      return { error: { code: 'unavailable', message: 'Saved views are temporarily unavailable.' } };
    } });
  });
  await replace.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(tools(page).getByText('Saved views are temporarily unavailable.', { exact: true })).toBeVisible();
  await expect(review).toBeDisabled();
  await review.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect((await stored(page))[0]).toMatchObject({ revision: 3, definition: { query: 'Their newer settings' } });
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(2);

  await refresh.press('Enter');
  await expect(review).toBeEnabled();
  await review.press('Enter');
  await expect(dialog.getByRole('region', { name: 'Currently saved', exact: true })).toContainText('Their newer settings');
  await expect(dialog.getByRole('region', { name: 'Your changes', exact: true })).toContainText('My settings');
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.update'));
  await replace.press('Enter');
  const replacing = dialog.getByRole('button', { name: 'Replacing…', exact: true });
  await expect(replacing).toBeFocused();
  await expect(replacing).toBeDisabled();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(3);
  await releaseUpdate(page);
  await expect(dialog).toHaveCount(0);
  await expect(tools(page).locator('[data-view-notice]')).toContainText('bookmark stays the same');
  expect((await stored(page))[0]).toMatchObject({ id: ID, revision: 4, definition: { tab: 'contact', query: 'My settings' } });
  await expect(query(page)).toHaveValue('My settings');
  await expect(page).toHaveURL(new RegExp(`#views/${ID}$`));
});

test('Saved view updates do not silently adopt a newer revision after list refresh or rename', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await boot(page);
  await query(page).fill('My settings');
  await peerUpdate(page, 'Their settings');
  await openSavedViewList(page);
  await tools(page).getByRole('button', { name: 'Refresh saved views' }).click();
  const review = tools(page).getByRole('group', { name: 'Review saved view changes' });
  await expect(review).toContainText('Their settings');
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toBeDisabled();
  await tools(page).getByRole('button', { name: 'Rename Other browser', exact: true }).press('Enter');
  await tools(page).getByLabel('View name', { exact: true }).fill('Renamed here');
  await page.keyboard.press('Enter');
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Saved “Renamed here”');
  await expect(review).toContainText('Currently saved as “Renamed here”');
  await expect(review).toContainText('Their settings');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(0);
});

test('Saved view updates preserve a draft and keyboard focus started during the save', async ({ page }) => {
  await boot(page, { tab: 'contact', query: 'Acme' }, true);
  await query(page).fill('Saved before draft');
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Email').fill('keep-this@example.test');
  await selectDraftText(page, 2, 6, 'backward');
  await releaseUpdate(page);
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Email')).toHaveValue('keep-this@example.test');
  await expect(dialog.getByLabel('Email')).toBeFocused();
  expect(await dialog.getByLabel('Email').evaluate((element: HTMLInputElement) =>
    [element.selectionStart, element.selectionEnd, element.selectionDirection])).toEqual([2, 6, 'backward']);
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toBeDisabled();
  await expect(tools(page).getByRole('button', { name: 'Save as new', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
  expect((await stored(page))[0]).toMatchObject({ revision: 2, definition: { query: 'Saved before draft' } });
});

test('Saved view updates preserve task draft text and selection across a pending search repaint', async ({ page }) => {
  await boot(page, { tab: 'task', query: '', source_id: null, booking_lifecycle: 'all' }, true);
  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  // Held from here on, not from boot: the harness reads `hold_rpc` once (d15ba945d).
  const initialSearches = await page.evaluate(() => {
    window.__app.holdRpcResponses?.('work_entity.list');
    return window.__app.rpcCallCount('work_entity.list');
  });
  await search.fill('Task');
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await page.getByRole('button', { name: '+ New Task', exact: true }).click();
  const title = page.getByRole('dialog', { name: 'New Task' }).getByLabel('Title');
  await title.fill('Keep this task draft');
  await selectDraftText(page, 1, 4);
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBe(initialSearches + 1);
  await title.evaluate((element) => element.setAttribute('data-before-search-reply', 'yes'));
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('work_entity.list'))).toBe(1);
  await expect(title).not.toHaveAttribute('data-before-search-reply', 'yes');
  await expect(title).toHaveValue('Keep this task draft');
  await expect(title).toBeFocused();
  expect(await title.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([1, 4]);
  await releaseUpdate(page);
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated');
  await expect(title).toHaveValue('Keep this task draft');
  await expect(title).toBeFocused();
  expect(await title.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])).toEqual([1, 4]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('Saved view updates freeze submitted settings while later filter edits remain Modified', async ({ page }) => {
  await boot(page, { tab: 'contact', query: 'Acme' }, true);
  await query(page).fill('Submitted settings');
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await tools(page).locator('[data-view-action="update"]').dispatchEvent('click');
  await query(page).fill('Later settings');
  await releaseUpdate(page);
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(1);
  expect((await stored(page))[0]).toMatchObject({ revision: 2, definition: { query: 'Submitted settings' } });
  await expect(query(page)).toHaveValue('Later settings');
  await expect(query(page)).toBeFocused();
  await expect(tools(page).locator('[data-view-modified]')).toBeVisible();
  await expect(page).toHaveURL(/#data\/contact$/);
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await releaseUpdate(page);
  await expect(tools(page).locator('[data-view-modified]')).toHaveCount(0);
  expect((await stored(page))[0]).toMatchObject({ revision: 3, definition: { query: 'Later settings' } });
});

test('Saved view updates detach a deleted bookmark and allow saving local settings as new', async ({ page }) => {
  await boot(page);
  await query(page).fill('Keep after deletion');
  await page.evaluate((key) => sessionStorage.setItem(key, '[]'), KEY);
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('deleted in another browser');
  await expect(query(page)).toHaveValue('Keep after deletion');
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toHaveCount(0);
  await tools(page).getByRole('button', { name: 'Save current view', exact: true }).click();
  await tools(page).getByLabel('View name', { exact: true }).fill('Recovered settings');
  await page.keyboard.press('Enter');
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Saved');
  const views = await stored(page);
  expect(views).toHaveLength(1);
  expect(views[0]!.id).not.toBe(ID);
  expect(views[0]!.definition).toEqual({ tab: 'contact', query: 'Keep after deletion' });
});

test('Saved view updates retain local changes after a failed write and allow an explicit retry', async ({ page }) => {
  await boot(page);
  await query(page).fill('Retry these settings');
  await page.evaluate(() => {
    const url = new URL(location.href); url.searchParams.set('saved_views_update', 'fail');
    history.replaceState(null, '', url);
  });
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(tools(page).getByRole('alert')).toContainText('temporarily unavailable');
  await expect(tools(page).locator('[data-view-modified]')).toBeVisible();
  await expect(query(page)).toHaveValue('Retry these settings');
  expect((await stored(page))[0]).toMatchObject({ revision: 1, definition: { query: 'Acme' } });
  await page.evaluate(() => {
    const url = new URL(location.href); url.searchParams.delete('saved_views_update');
    history.replaceState(null, '', url);
  });
  await tools(page).getByRole('button', { name: 'Update view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Updated');
  expect((await stored(page))[0]).toMatchObject({ revision: 2, definition: { query: 'Retry these settings' } });
});
