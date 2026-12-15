import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test, type Page } from '@playwright/test';
import { openSavedViewList } from './helpers/saved-data-views.js';

const URL_BASE = `${HARNESS_ORIGIN}/full-app-harness.html`;
const pageErrors: string[] = [];
test.beforeEach(({ page }) => {
  pageErrors.length = 0; page.on('pageerror', error => pageErrors.push(error.message));
});
test.afterEach(() => { expect(pageErrors, 'uncaught page errors').toEqual([]); });
const tools = (page: Page) => page.locator('[data-saved-data-views]');
const query = (page: Page) => page.locator('[data-recued-data-contact-search]');
const ready = async (page: Page): Promise<void> => {
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.locator('[data-recued-data-route]')).toBeVisible();
};
/** D-291 — the LIST lives on `#views` now; `#data` keeps only "Save current
 *  view". So a flow that saves and then manages crosses surfaces, exactly as
 *  the owner's does. Once a view is OPEN (`#views/<id>`) the rail carries the
 *  list again, so this is only needed on the first hop out of `#data`. */
const openViewsList = async (page: Page): Promise<void> => {
  await page.evaluate(() => window.__app.setHash('#views'));
  await expect(tools(page).getByRole('searchbox', { name: 'Search saved views', exact: true })).toBeVisible();
};

const directoryLinks = (page: Page) => tools(page).locator('[data-view-library]').getByRole('link');
const rowActions = (page: Page, name: string) => tools(page).getByRole('button', { name: `Actions for ${name}`, exact: true });

const saveView = async (page: Page, name: string): Promise<void> => {
  await tools(page).getByRole('button', { name: 'Save current view', exact: true }).click();
  await tools(page).getByLabel('View name', { exact: true }).fill(name);
  await tools(page).getByRole('button', { name: 'Save view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText(`Saved “${name}”`);
};

const openManagedViews = async (page: Page, names = ['First', 'Chosen', 'Last']) => {
  const dialogs: string[] = [], popups: string[] = [];
  page.on('dialog', dialog => { dialogs.push(dialog.type()); void dialog.dismiss(); });
  page.on('popup', popup => { popups.push(popup.url()); void popup.close(); });
  await page.addInitScript((viewNames) => {
    sessionStorage.setItem('recued-test-saved-data-views', JSON.stringify(viewNames.map((name, index) => ({
      id: `view_00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`, name,
      definition: { tab: 'contact', query: name }, revision: 1, created_at: 1, updated_at: 1,
    }))));
  }, names);
  await page.goto(`${URL_BASE}?data=contacts#views`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(directoryLinks(page)).toHaveCount(names.length);
  return { dialogs, popups };
};

test('narrow Saved views returns Cancel and Escape to their exact row from inline management', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  const f = await openManagedViews(page);
  await rowActions(page, 'Chosen').press('Enter');
  for (const [action, escape] of [['rename', true], ['rename', false], ['delete', true], ['delete', false]] as const) {
    const origin = tools(page).locator(`[data-view-action="${action}"][data-view-id="view_00000000-0000-4000-8000-000000000002"]`);
    await origin.focus(); await origin.press('Enter');
    if (action === 'rename') await tools(page).getByLabel('View name', { exact: true }).fill('Unfinished rename');
    if (escape) await page.keyboard.press('Escape');
    else {
      const cancel = tools(page).getByRole('button', { name: 'Cancel', exact: true });
      await cancel.focus(); await cancel.press('Enter');
    }
    await expect(origin).toBeFocused(); await expect(origin).toBeInViewport();
    await expect(tools(page).locator('[data-view-editor], .saved-data-confirm')).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.rename'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.delete'))).toBe(0);
  expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('desktop Saved view dialogs hold the library position and return focus after cancel or deletion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const f = await openManagedViews(page, ['First', 'Chosen', ...Array.from({ length: 10 }, (_, index) => `Other view ${index + 1}`)]);
  const scroller = page.locator('[data-recued-webclient-content]');
  const scrollTop = () => scroller.evaluate(element => element.scrollTop);
  const rename = tools(page).getByRole('button', { name: 'Rename First', exact: true });
  const remove = tools(page).getByRole('button', { name: 'Delete First', exact: true });
  await rowActions(page, 'First').press('Enter');
  await expect(rename).toBeInViewport();
  const initialScroll = await scrollTop();

  await rename.press('Enter');
  const renameDialog = page.getByRole('dialog', { name: 'Rename saved view', exact: true });
  const name = renameDialog.getByLabel('View name', { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('First');
  expect(await scrollTop()).toBe(initialScroll);
  await name.fill('Unfinished rename');
  await page.keyboard.press('Escape');
  await expect(renameDialog).toHaveCount(0);
  await expect(rename).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.rename'))).toBe(0);

  await remove.press('Enter');
  const deleteDialog = page.getByRole('dialog', { name: 'Delete saved view', exact: true });
  await expect(deleteDialog).toHaveAccessibleDescription('Delete “First”? Its records will stay.');
  await expect(deleteDialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);
  await page.keyboard.press('Enter');
  await expect(deleteDialog).toHaveCount(0);
  await expect(remove).toBeFocused();
  expect(await scrollTop()).toBe(initialScroll);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.delete'))).toBe(0);

  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.delete'));
  await remove.press('Enter');
  await deleteDialog.getByRole('button', { name: 'Delete view', exact: true }).press('Enter');
  const deleting = deleteDialog.getByRole('button', { name: 'Deleting…', exact: true });
  await expect(deleting).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(deleteDialog).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.delete'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.delete'))).toBe(1);
  await expect(deleteDialog).toHaveCount(0);
  await expect(tools(page).getByRole('link', { name: 'First', exact: true })).toHaveCount(0);
  const nearby = tools(page).getByRole('link', { name: 'Chosen', exact: true });
  await expect(nearby).toBeFocused();
  await expect(nearby).toBeInViewport();
  expect(await scrollTop()).toBe(initialScroll);
  expect(f.dialogs).toEqual([]);
  expect(f.popups).toEqual([]);
});

test('Saved views keeps Refresh focused and single-flight until its read settles', async ({ page }) => {
  const f = await openManagedViews(page);
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const before = await page.evaluate(() => window.__app.rpcCallCount('data_views.list'));
  const refresh = tools(page).locator('[data-view-action="refresh"]');
  await refresh.focus(); await refresh.press('Enter');
  await expect(refresh).toHaveAttribute('aria-disabled', 'true'); await expect(refresh).toHaveAttribute('aria-busy', 'true');
  await expect(refresh).not.toHaveAttribute('disabled'); await expect(refresh).toBeFocused();
  await refresh.dispatchEvent('click'); await refresh.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBe(before + 1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(refresh).not.toHaveAttribute('aria-busy'); await expect(refresh).toBeFocused();
  expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('alert')).toHaveCount(0);
});

test('desktop Saved views uses a nearby row or list landmark when the edited view disappears', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const f = await openManagedViews(page);
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const refresh = tools(page).getByRole('button', { name: 'Refresh saved views', exact: true });
  const dialog = tools(page).getByRole('dialog', { name: 'Rename saved view', exact: true });
  const rename = tools(page).getByRole('button', { name: 'Rename Chosen', exact: true });
  await page.evaluate(() => {
    const key = 'recued-test-saved-data-views';
    const views = JSON.parse(sessionStorage.getItem(key)!);
    sessionStorage.setItem(key, JSON.stringify(views.filter((view: { name: string }) => view.name !== 'Chosen')));
  });
  await refresh.press('Enter');
  await rowActions(page, 'Chosen').press('Enter');
  await rename.press('Enter');
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(tools(page).getByRole('link', { name: 'Last', exact: true })).toBeFocused();
  await page.evaluate(() => sessionStorage.setItem('recued-test-saved-data-views', '[]'));
  await refresh.press('Enter');
  await rowActions(page, 'Last').press('Enter');
  await tools(page).getByRole('button', { name: 'Rename Last', exact: true }).press('Enter');
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(tools(page).getByRole('searchbox', { name: 'Search saved views', exact: true })).toBeFocused();
  await expect(tools(page).locator('[data-view-editor]')).toHaveCount(0);
  expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]);
});

const openPackDirectory = async (page: Page, extraPacks: string[] = []): Promise<void> => {
  await page.addInitScript((extraNames) => {
    const personal = Array.from({ length: 12 }, (_, index) => ({ name: `Personal view ${index + 1}` }));
    const fromPacks = ['Follow-up tasks', 'Invoice follow-ups', 'My open tasks', 'Tasks due today', 'Weekly review', ...extraNames].map(name => ({
      name, pack: { publisher: 'fixture', slug: 'work-review' },
    }));
    sessionStorage.setItem('recued-test-saved-data-views', JSON.stringify([...personal, ...fromPacks].map((view, index) => ({
      ...view, id: `view_00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      definition: { tab: 'task', query: '', source_id: null, booking_lifecycle: 'all' },
      revision: 1, created_at: 1, updated_at: 1,
    }))));
  }, extraPacks);
  await page.goto(`${URL_BASE}?data=contacts&settle_reads=1#views`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

test('phone Saved views opens pack views from the top and restores the filtered directory on Back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await openPackDirectory(page, Array.from({ length: 8 }, (_, index) => `Pack view ${index + 1}`));
  const packs = tools(page).getByRole('button', { name: 'From packs', exact: true });
  const search = tools(page).getByRole('searchbox', { name: 'Search saved views', exact: true });
  const scroller = page.locator('[data-recued-webclient-content]');
  await expect(packs).toBeInViewport({ ratio: 1 });
  await packs.press('Enter');
  await expect(packs).toBeFocused();
  await expect(tools(page).getByRole('link', { name: 'Follow-up tasks', exact: true })).toBeInViewport({ ratio: 1 });
  await search.fill('Missing pack');
  await expect(tools(page).getByRole('status')).toHaveText('No saved views match your search.');
  await search.fill('WORK-REVIEW');
  const link = tools(page).getByRole('link', { name: 'Pack view 8', exact: true });
  await link.scrollIntoViewIfNeeded();
  const before = await scroller.evaluate(element => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  const href = await link.getAttribute('href');
  await link.press('Enter');
  await expect(page).toHaveURL(url => url.hash === href);
  await expect(page.locator('[data-recued-data-route]')).toBeVisible();

  const reads = await page.evaluate(() => {
    window.__app.holdRpcResponses?.('data_views.list');
    return window.__app.rpcCallCount('data_views.list');
  });
  await page.goBack();
  await expect(page).toHaveURL(url => url.hash === '#views');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBeGreaterThan(reads);
  await expect(search).toHaveValue('WORK-REVIEW');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBeGreaterThan(0);
  await expect(packs).toHaveAttribute('aria-pressed', 'true');
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport({ ratio: 1 });
  expect(await scroller.evaluate(element => element.scrollTop)).toBe(before);
});

test('desktop Saved views keeps focus through pack visibility and alert changes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await openPackDirectory(page);
  const personal = tools(page).getByRole('region', { name: 'Your views', exact: true });
  const packs = tools(page).getByRole('region', { name: 'From packs', exact: true });
  const hide = packs.getByRole('button', { name: 'Hide Follow-up tasks', exact: true });
  const show = packs.getByRole('button', { name: 'Show Follow-up tasks', exact: true });
  const open = packs.getByRole('link', { name: 'Follow-up tasks', exact: true });
  const actions = rowActions(page, 'Follow-up tasks');
  const notify = packs.getByRole('button', { name: 'Notify me for Follow-up tasks', exact: true });
  const refresh = tools(page).getByRole('button', { name: 'Refresh saved views', exact: true });
  await expect(personal.getByRole('link', { name: 'Personal view 1', exact: true })).toBeInViewport();
  await expect(open).toBeInViewport({ ratio: 1 });
  await actions.press('Enter');
  await expect(hide).toBeInViewport({ ratio: 1 });
  await expect(notify).toBeInViewport({ ratio: 1 });
  const before = await page.evaluate(() => {
    window.__app.holdRpcResponses?.('data_views.list');
    window.__app.holdRpcResponses?.('data_views.update');
    return window.__app.rpcCallCount('data_views.list');
  });
  await refresh.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBe(before + 1);

  await hide.press('Enter');
  await expect(hide).toHaveAttribute('aria-busy', 'true');
  await expect(hide).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.update'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.update'))).toBe(1);
  await expect(show).toBeFocused();
  await expect(show).toBeInViewport({ ratio: 1 });
  await expect(open).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(show).toBeFocused();
  await expect(open).toHaveCount(0);

  await page.keyboard.press('Enter');
  await expect(show).toHaveAttribute('aria-busy', 'true');
  await expect(show).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.update'))).toBe(1);
  await expect(hide).toBeFocused();
  await expect(hide).toBeInViewport({ ratio: 1 });
  await expect(open).toBeVisible();

  await refresh.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBe(before + 2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(refresh).not.toHaveAttribute('aria-busy');
  await expect(refresh).toBeFocused();
  await expect(open).toBeVisible();

  const row = packs.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Follow-up tasks', exact: true }) });
  await notify.press('Enter');
  await expect(row.getByText('Alerts off', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Turning on alerts… for Follow-up tasks', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.update'))).toBe(1);
  await expect(row.getByText('Alerts on', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Pause alerts for Follow-up tasks', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  await expect(actions).toHaveAttribute('aria-expanded', 'false');
  await expect(row.getByText('Alerts on', { exact: true })).toBeVisible();
});

test('Saved views keeps a failed Refresh focused for a quiet retry', async ({ page }) => {
  const f = await openManagedViews(page);
  await page.evaluate(() => {
    let fail = true;
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method === 'data_views.list' && fail) {
        fail = false; return { error: { code: 'unavailable', message: 'Saved views are temporarily unavailable.' } };
      }
      return undefined;
    } });
  });
  const refresh = tools(page).locator('[data-view-action="refresh"]');
  await refresh.focus(); await refresh.press('Enter');
  await expect(tools(page).getByRole('alert')).toContainText('temporarily unavailable'); await expect(refresh).toBeFocused();
  await refresh.press('Enter'); await expect(tools(page).getByRole('alert')).toHaveCount(0); await expect(refresh).toBeFocused();
  await expect(directoryLinks(page)).toHaveCount(3);
  expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]); await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a completed Saved views refresh keeps the later group and search with its focus', async ({ page }) => {
  const f = await openManagedViews(page);
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const refresh = tools(page).locator('[data-view-action="refresh"]');
  await refresh.focus(); await refresh.press('Enter');
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  const group = tools(page).getByRole('button', { name: 'Your views', exact: true });
  await group.press('Space');
  await expect(group).toBeFocused();
  const search = tools(page).getByRole('searchbox', { name: 'Search saved views', exact: true });
  await search.fill('Chosen');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(refresh).not.toHaveAttribute('aria-busy');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('Chosen');
  await expect(group).toHaveAttribute('aria-pressed', 'true');
  await expect(directoryLinks(page)).toHaveText(['Chosen']);
  expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]);
});

test('a completed Saved views refresh keeps the desktop rename draft, caret and native Undo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await openManagedViews(page);
  const before = await page.evaluate(() => window.__app.rpcCallCount('data_views.list'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const refresh = tools(page).locator('[data-view-action="refresh"]');
  await refresh.focus(); await refresh.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBe(before + 1);
  await rowActions(page, 'Chosen').press('Enter');
  await tools(page).getByRole('button', { name: 'Rename Chosen', exact: true }).click();
  const dialog = tools(page).getByRole('dialog', { name: 'Rename saved view', exact: true });
  const name = tools(page).getByLabel('View name', { exact: true });
  await expect(dialog).toBeVisible();
  await expect(name).toBeFocused();
  await name.fill('Keep this new name');
  await name.press('End'); await name.pressSequentially('!');
  await name.press('ControlOrMeta+z');
  const undone = await name.inputValue(); expect(undone).not.toBe('Keep this new name!');
  await name.press('ControlOrMeta+Shift+z'); await expect(name).toHaveValue('Keep this new name!');
  await name.evaluate((input: HTMLInputElement) => input.setSelectionRange(5, 9, 'backward'));
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(refresh).not.toHaveAttribute('aria-busy'); await expect(name).toBeFocused(); await expect(name).toHaveValue('Keep this new name!');
  expect(await name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd, input.selectionDirection])).toEqual([5, 9, 'backward']);
  await name.press('ControlOrMeta+z'); await expect(name).toHaveValue(undone);
  await name.press('ControlOrMeta+Shift+z'); await expect(name).toHaveValue('Keep this new name!');
  await name.evaluate((input: HTMLInputElement) => input.setSelectionRange(6, 10));
  await page.setViewportSize({ width: 1100, height: 620 });
  await expect(dialog).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(dialog).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Keep this new name!');
  expect(await name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([6, 10]);
});

test('a pending Saved views refresh adds no navigation blocker and cannot reclaim the next page', async ({ page }) => {
  const f = await openManagedViews(page);
  const before = await page.evaluate(() => window.__app.rpcCallCount('data_views.list'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const refresh = tools(page).locator('[data-view-action="refresh"]'); await refresh.focus(); await refresh.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.list'))).toBe(before + 1);
  await page.evaluate(() => window.__app.setHash('#chat'));
  const input = page.locator('[data-recued-chat-route-input]'); await input.fill('Keep this question');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  await expect(input).toBeFocused(); await expect(input).toHaveValue('Keep this question');
  await expect(tools(page)).toHaveCount(0); expect(f.dialogs).toEqual([]); expect(f.popups).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a Data refresh during a Save view click keeps its pressed control connected and saves once', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${URL_BASE}?data=contacts#data/contact`);
  await ready(page);
  await page.evaluate(() => window.__app.holdRpcResponses?.('contact.search.local'));
  const before = await page.evaluate(() => window.__app.rpcCallCount('contact.search.local'));
  await query(page).fill('Acme');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('contact.search.local'))).toBeGreaterThan(before);
  const searchTop = (await query(page).boundingBox())!.y;
  await tools(page).getByRole('button', { name: 'Save current view', exact: true }).click();
  const dialog = tools(page).getByRole('dialog', { name: 'Save current view', exact: true });
  await expect(dialog.locator('[data-view-create-settings]')).toHaveText('Contacts · Search: “Acme”');
  await expect(dialog.getByLabel('View name', { exact: true })).toBeFocused();
  expect((await query(page).boundingBox())!.y).toBeCloseTo(searchTop, 0);
  await dialog.getByLabel('View name', { exact: true }).fill('Keep the pressed save');
  const save = dialog.getByRole('button', { name: 'Save view', exact: true });
  await save.hover(); await page.mouse.down();
  const pressed = await save.elementHandle();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('contact.search.local'))).toBeGreaterThan(0);
  await expect(page.getByText('No contacts match your search.', { exact: true })).toBeVisible();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await pressed!.evaluate(node => node.isConnected)).toBe(true);
  await page.mouse.up();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Saved “Keep the pressed save”');
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-test-saved-data-views') ?? '[]'));
  expect(stored).toHaveLength(1); expect(stored[0]).toMatchObject({ name: 'Keep the pressed save', definition: { tab: 'contact', query: 'Acme' } });
});

test('Saved views persist search settings through reload, rename, Back, and deletion', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${URL_BASE}?data=contacts#data/contact`);
  await ready(page);
  await query(page).fill('Acme');
  await saveView(page, 'Acme <Team>');
  await openViewsList(page);
  let link = tools(page).getByRole('link', { name: 'Acme <Team>', exact: true });
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^#views\/view_/);
  await link.click();
  await expect(query(page)).toHaveValue('Acme');
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await page.reload();
  await ready(page);
  await expect(query(page)).toHaveValue('Acme');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.create_once'))).toBe(0);

  await query(page).fill('Changed search');
  await expect(page).toHaveURL(/#data\/contact$/);
  await tools(page).getByRole('link', { name: 'Acme <Team>', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(query(page)).toHaveValue('Acme');

  await openSavedViewList(page);
  await tools(page).getByRole('button', { name: 'Rename Acme <Team>', exact: true }).click();
  await tools(page).getByLabel('View name', { exact: true }).fill('Customers');
  await tools(page).getByRole('button', { name: 'Save view', exact: true }).click();
  link = tools(page).locator('details').getByRole('link', { name: 'Customers', exact: true });
  await expect(link).toHaveAttribute('href', href!);
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(page).toHaveURL(/#chat$/);
  await page.goBack();
  await expect(query(page)).toHaveValue('Acme');
  await expect(tools(page)).toContainText('Customers');

  await openSavedViewList(page);
  await tools(page).getByRole('button', { name: 'Delete Customers', exact: true }).click();
  await expect(tools(page).getByRole('group', { name: 'Delete saved view' })).toContainText('Its records will stay');
  await tools(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(tools(page).locator('details').getByRole('link', { name: 'Customers', exact: true })).toBeVisible();
  await tools(page).getByRole('button', { name: 'Delete Customers', exact: true }).click();
  await tools(page).getByRole('button', { name: 'Delete view', exact: true }).click();
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Deleted');
  await expect(query(page)).toHaveValue('Acme');
  await page.evaluate((hash) => window.__app.setHash(hash!), href);
  await page.reload();
  await ready(page);
  await expect(page.getByRole('alert')).toContainText('does not have that saved view any more');
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.list'))).toBe(0);
  expect(errors).toEqual([]);
});

/** D-291 — the OLD address still opens the view.
 *
 *  ⛔ THIS IS NOT NOSTALGIA, IT IS THE COMPATIBILITY SURFACE. Alert
 *  notifications already delivered carry `#data/view/<id>` — in inboxes and OS
 *  notification centres no server can reach — and browsers keep bookmarks. The
 *  parser re-points that address, and this is the only test that says so; every
 *  other spec was switched to the canonical `#views/<id>` when it moved.
 *
 *  ⚠ The address BAR is not rewritten on arrival, deliberately: the route only
 *  writes an address when it navigates. So this asserts the VIEW opened, not
 *  that the URL changed. */
test('Saved views still open from a pre-D-291 #data/view bookmark', async ({ page }) => {
  await page.goto(`${URL_BASE}?data=contacts#data/contact`);
  await ready(page);
  await query(page).fill('Acme');
  await saveView(page, 'Acme');
  await openViewsList(page);
  const href = await directoryLinks(page).getAttribute('href');
  const id = href!.replace('#views/', '');

  await page.evaluate((legacy) => window.__app.setHash(legacy), `#data/view/${id}`);
  await expect(query(page)).toHaveValue('Acme');
  await expect(tools(page).getByRole('button', { name: 'Update view', exact: true })).toBeVisible();
});

test('Saved views keep a missing or unavailable bookmark explicit and retryable', async ({ page }) => {
  await page.goto(`${URL_BASE}?data=contacts&saved_views_get=fail#views/view_00000000-0000-4000-8000-000000000001`);
  await ready(page);
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.list'))).toBe(0);
  await page.getByRole('button', { name: 'Retry saved view' }).click();
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data_views.get'))).toBe(2);
  await page.getByRole('link', { name: 'Browse Data', exact: true }).click();
  // ⚠ The escape link is a bare `#data`, and a tabless address lands on
  // Contacts again (D-290 — Today is its own route; D-267 had made this
  // Today). Name the destination rather than proxy for "somewhere usable".
  await expect(page.getByRole('tab', { name: 'Contacts', exact: true }))
    .toHaveAttribute('aria-selected', 'true');
  // The escape must also clear the saved-view error rather than carry it along.
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Saved views discard a delayed bookmark load after navigation', async ({ page }) => {
  const id = 'view_00000000-0000-4000-8000-000000000001';
  await page.addInitScript((viewId) => {
    sessionStorage.setItem('recued-test-saved-data-views', JSON.stringify([{
      id: viewId, name: 'Old route', definition: { tab: 'contact', query: 'Acme' }, revision: 1, created_at: 1, updated_at: 1,
    }]));
  }, id);
  await page.goto(`${URL_BASE}?data=contacts&hold_rpc=data_views.get#views/${id}`);
  await ready(page);
  await expect(page.getByRole('status').filter({ hasText: 'Loading saved view…' })).toBeVisible();
  await page.evaluate(() => window.__app.setHash('#data/task'));
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.get'))).toBe(1);
  // Deliver the obsolete reply after the new route owns the page.
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.get')))
    .toBe(1);
  await expect(page).toHaveURL(/#data\/task$/);
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(query(page)).toHaveCount(0);
});

test('Saved views keep a save single-flight and remain usable on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${URL_BASE}?data=contacts&hold_rpc=data_views.create_once#data/contact`);
  await ready(page);
  await query(page).fill('Acme');
  await tools(page).getByRole('button', { name: 'Save current view' }).click();
  await tools(page).getByLabel('View name', { exact: true }).fill('Customer '.repeat(11).trim());
  await tools(page).locator('[data-view-editor]').dispatchEvent('submit');
  await tools(page).locator('[data-view-editor]').dispatchEvent('submit');
  await expect(tools(page).getByRole('button', { name: /^(Saving|Checking)…$/u })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data_views.create_once'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.create_once'))).toBe(1);
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Saved');
  await openViewsList(page);
  await expect(directoryLinks(page)).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('recued-saved-data-views.png'), fullPage: true });
});

test('Saved views retain the exact Records publisher, pack, and kind', async ({ page }) => {
  await page.goto(`${URL_BASE}?data=records-navigation#data/records`);
  await ready(page);
  await expect(page.getByRole('button', { name: 'Open record invoice-1', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Pack', exact: true }).selectOption('publisher-b/same-board');
  await page.locator('[data-action="records-select-kind"][data-records-kind="job"]').click();
  await expect(page.getByRole('button', { name: 'Open record job-b', exact: true })).toBeVisible();
  await saveView(page, 'Publisher B jobs');
  // D-291 — the list is its own route now; `#data` only saves and links there.
  await openViewsList(page);
  await directoryLinks(page).click();
  await page.reload();
  await ready(page);
  await expect(page.getByRole('button', { name: 'Open record job-b', exact: true })).toBeVisible();
  await expect(page.locator('[data-action="records-select-kind"][data-records-kind="job"]')).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => window.__app.rpcCallCount('records.search'))).toBe(1);
});

for (const missing of ['pack', 'kind'] as const) {
  test(`Saved views do not fall back when a Records ${missing} disappears`, async ({ page }) => {
    const id = 'view_00000000-0000-4000-8000-000000000001';
    await page.addInitScript(({ viewId, absent }) => {
      sessionStorage.setItem('recued-test-saved-data-views', JSON.stringify([{
        id: viewId, name: 'Unavailable records', revision: 1, created_at: 1, updated_at: 1,
        definition: { tab: 'records', owner: { publisher: absent === 'pack' ? 'missing' : 'publisher-b', pack_slug: 'same-board' }, entity: absent === 'kind' ? 'missing' : 'job' },
      }]));
    }, { viewId: id, absent: missing });
    await page.goto(`${URL_BASE}?data=records-navigation#views/${id}`);
    await ready(page);
    await expect(page.locator('[data-recued-data-route]')).toContainText(`The ${missing === 'kind' ? 'kind' : 'Pack'} you picked is gone`);
    expect(await page.evaluate(() => window.__app.rpcCallCount('records.search'))).toBe(0);
    await expect(page).toHaveURL(new RegExp(`#views/${id}$`));
  });
}

test('the desktop Data toolbar preserves lens focus and a saved Memory view through resize', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${URL_BASE}?data=memory-rows&settle_reads=1#data/contact`);
  await ready(page);
  const toolbarLens = tools(page).getByRole('group', { name: 'Data or Memory' });
  const memory = page.getByRole('group', { name: 'Data or Memory' }).getByRole('button', { name: 'Memory', exact: true });
  await toolbarLens.getByRole('button', { name: 'Memory', exact: true }).press('Enter');
  await expect(page).toHaveURL(/#data\/memory$/);
  await expect(memory).toHaveAttribute('aria-pressed', 'true');
  await expect(memory).toBeFocused();
  await page.setViewportSize({ width: 1279, height: 620 });
  await expect(toolbarLens).toHaveCount(0);
  await expect(memory).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(toolbarLens).toBeVisible();
  await expect(memory).toBeFocused();

  await page.locator('[data-memory-filter="user_self"]').click();
  await expect(page.locator('.memory-row')).toHaveCount(1);
  const saveCurrent = tools(page).getByRole('button', { name: 'Save current view', exact: true });
  const dialog = tools(page).getByRole('dialog', { name: 'Save current view', exact: true });
  const name = tools(page).getByLabel('View name', { exact: true });
  await saveCurrent.press('Enter');
  await expect(dialog.locator('[data-view-create-settings]')).toHaveText('Memory · You');
  await expect(name).toBeFocused();
  await name.fill('Draft memory view');
  await name.evaluate((input: HTMLInputElement) => input.setSelectionRange(6, 12));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(toolbarLens).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Draft memory view');
  expect(await name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([6, 12]);
  await page.setViewportSize(desktop);
  await expect(toolbarLens).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(name).toBeFocused();
  expect(await name.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([6, 12]);
  await page.keyboard.press('Escape');
  await expect(name).toHaveCount(0);
  await expect(saveCurrent).toBeFocused();
  await saveView(page, 'My memories');
  await openViewsList(page);
  await directoryLinks(page).click();
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-memory-filter="user_self"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.memory-row')).toHaveCount(1);
  await expect(page.locator('.memory-row')).toContainText('Concise answers');
  expect(await page.evaluate(() => window.__app.rpcCallCount('memory.list'))).toBe(1);
});

test('desktop Saved views can refresh a conflicting rename inside the dialog and retry the same draft', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${URL_BASE}?data=contacts#data/contact`);
  await ready(page);
  await saveView(page, 'Original');
  await openViewsList(page);
  await rowActions(page, 'Original').press('Enter');
  await page.evaluate(() => window.__app.holdRpcResponses?.('data_views.list'));
  const pageRefresh = tools(page).getByRole('button', { name: 'Refresh saved views', exact: true });
  await pageRefresh.press('Enter');
  await expect(pageRefresh).toHaveAttribute('aria-busy', 'true');
  await tools(page).getByRole('button', { name: 'Rename Original', exact: true }).click();
  const dialog = tools(page).getByRole('dialog', { name: 'Rename saved view', exact: true });
  const draft = dialog.getByLabel('View name', { exact: true });
  const save = dialog.getByRole('button', { name: 'Save view', exact: true });
  await draft.fill('My edit');
  await page.evaluate(() => {
    const key = 'recued-test-saved-data-views';
    const views = JSON.parse(sessionStorage.getItem(key)!);
    views[0].name = 'Other browser'; views[0].revision += 1;
    sessionStorage.setItem(key, JSON.stringify(views));
  });
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('another browser');
  await expect(draft).toHaveValue('My edit');
  await expect(save).toBeDisabled();
  const refresh = dialog.getByRole('button', { name: 'Refresh saved views', exact: true });
  await expect(refresh).toBeDisabled();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(refresh).toBeEnabled();
  await expect(save).toBeDisabled();
  await page.evaluate(() => {
    let unavailable = true;
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method !== 'data_views.list' || !unavailable) return undefined;
      unavailable = false;
      return { error: { code: 'unavailable', message: 'Saved views are temporarily unavailable.' } };
    } });
  });
  await refresh.click();
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(dialog.getByRole('alert')).toContainText('temporarily unavailable');
  await expect(draft).toHaveValue('My edit');
  await expect(save).toBeDisabled();
  await refresh.click();
  await expect(refresh).toHaveAttribute('aria-busy', 'true');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'))).toBe(1);
  await expect(dialog.getByRole('alert')).toContainText('current name is “Other browser”');
  await expect(draft).toHaveValue('My edit');
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(directoryLinks(page)).toHaveText('My edit');
  await expect(tools(page).getByRole('button', { name: 'Rename My edit', exact: true })).toBeFocused();
});

test('Saved views can be deleted without discarding an open Data draft', async ({ page }) => {
  // The narrow layout offers in-place management beside the mounted reader.
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(`${URL_BASE}?data=contacts&saved_views_write=slow#data/contact`);
  await ready(page);
  await saveView(page, 'Contacts');
  await openViewsList(page);
  const href = await directoryLinks(page).getAttribute('href');
  await directoryLinks(page).click();
  // Opening the view rebuilds this panel with its list folded. Unfolding it
  // before then would read the open list it replaces.
  await expect(tools(page).locator('.saved-data-opened')).toContainText('Opened from Contacts');
  await openSavedViewList(page);
  await tools(page).getByRole('button', { name: 'Delete Contacts', exact: true }).click();
  await tools(page).getByRole('button', { name: 'Delete view', exact: true }).click();
  // A Data action can start while the independent view deletion is settling.
  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New contact' });
  await dialog.getByLabel('Email').fill('keep-this@example.test');
  await expect(tools(page).locator('[data-view-notice]')).toContainText('Deleted');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Email')).toHaveValue('keep-this@example.test');
  await expect(dialog.getByLabel('Email')).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('contact.upsert'))).toBe(0);
  await page.reload();
  await ready(page);
  await expect(query(page)).toBeVisible();
  await page.evaluate((hash) => window.__app.setHash(hash!), href);
  await expect(page.getByRole('alert')).toContainText('does not have that saved view any more');
});
