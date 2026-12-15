import { expect, test, type Locator, type Page } from '@playwright/test';
import { textContrast } from './helpers/text-contrast.js';

const BASE = '/full-app-harness.html?settle_reads=1';
const boot = async (page: Page, query: string, hash: string): Promise<void> => {
  await page.goto(`${BASE}${query}${hash}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};
const noPageOverflow = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
};
const withinViewport = async (page: Page, control: Locator): Promise<void> => {
  const box = await control.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1);
  const clips = await control.evaluate(element => {
    const clips: { top: number; bottom: number }[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'visible') continue;
      const rect = parent.getBoundingClientRect();
      clips.push({ top: rect.top, bottom: rect.bottom });
    }
    return clips;
  });
  for (const clip of clips) {
    expect(box!.y).toBeGreaterThanOrEqual(clip.top - 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(clip.bottom + 1);
  }
};

test('mobile Chat switches history without losing an unsent draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, '&chat=session', '#chat/new');
  const input = page.getByRole('textbox', { name: 'Message to Recued' });
  const history = page.locator('[data-recued-chat-route-session-list]');
  const toggle = page.locator('[data-recued-chat-route-history-toggle]');
  await expect(history).toBeHidden();
  await withinViewport(page, input);
  await input.fill('Keep my private draft.');
  await toggle.click();
  await expect(history).toBeVisible();
  await expect(input).toBeHidden();
  await expect(history.getByRole('searchbox', { name: 'Search chats and messages' })).toBeFocused();
  const filters = history.getByRole('button', { name: 'Filters', exact: true });
  await expect(filters).toHaveAttribute('aria-expanded', 'false');
  await filters.click();
  const sheet = page.getByRole('dialog', { name: 'Chat filters', exact: true });
  await expect(sheet.getByRole('combobox', { name: 'Chats from', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(filters).toBeFocused();
  await toggle.click();
  await expect(input).toHaveValue('Keep my private draft.');
  await expect(input).toBeFocused();
  await toggle.click();
  // Since 04844efda a typed draft stays with the chat it was written in, so opening another chat asks nothing.
  await history.locator('[data-recued-chat-route-session-row]').first().click();
  await expect(history.locator('[data-recued-chat-route-history-draft-guard]')).toHaveCount(0);
  await expect(history).toBeHidden();
  await expect(input).toHaveValue('');
  await toggle.click();
  await history.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(history).toBeHidden();
  await expect(input).toHaveValue('Keep my private draft.');
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(history).toBeVisible();
  await expect(toggle).toBeHidden();
  await expect(input).toHaveValue('Keep my private draft.');
  await filters.press('Enter');
  const source = sheet.getByRole('combobox', { name: 'Chats from', exact: true });
  await expect(source).toBeFocused();
  await page.setViewportSize({ width: 390, height: 620 });
  await expect.poll(() => sheet.evaluate(element => element.matches(':modal'))).toBe(true);
  await expect(source).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(filters).toBeFocused();
  await toggle.click();
  await expect(input).toHaveValue('Keep my private draft.');
  await noPageOverflow(page);
});

test('Chat composer keeps a consistent keyboard order on phone and desktop', async ({ page, browserName }) => {
  // macOS WebKit uses Option-Tab to include buttons in keyboard navigation.
  // https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await boot(page, '', '#chat/new');
    const composer = page.locator('[data-recued-chat-route-composer]');
    const input = composer.getByRole('textbox', { name: 'Message to Recued' });
    const controls = [
      composer.getByRole('combobox', { name: 'Model', exact: true }),
      composer.getByRole('button', { name: 'Add records', exact: true }),
      composer.getByRole('button', { name: 'Attach a file', exact: true }),
      composer.getByRole('button', { name: 'Send', exact: true }),
    ];
    await expect(controls[0]!).toBeEnabled();
    await input.fill('Keep this as an unsent draft.');
    await input.focus();
    for (const control of controls) {
      await page.keyboard.press(nextControl);
      await expect(control).toBeFocused();
      await withinViewport(page, control);
    }
    expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  }
});

test('mobile Data exposes records before the fold and retains keyboard focus through collection changes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, '&data=work-entities-paged', '#data/task');
  const picker = page.getByRole('combobox', { name: 'Collection', exact: true });
  await expect(picker).toHaveValue('task');
  expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const filters = page.getByRole('button', { name: 'Task filters', exact: true });
  await filters.click();
  expect((await page.getByRole('combobox', { name: 'Source', exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await filters.press('Escape');
  await expect(page.getByRole('tablist', { name: 'Data collections' })).toBeHidden();
  await withinViewport(page, page.getByText('Task 0', { exact: true }));
  await picker.focus();
  await picker.selectOption('contact');
  await expect(page).toHaveURL(/#data\/contact$/);
  await expect(page.locator('[data-recued-data-contact-search]')).toBeVisible();
  await expect(picker).toBeFocused();
  await picker.selectOption('search');
  await expect(page).toHaveURL(/#data\/search$/);
  await expect(picker).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(picker).toBeHidden();
  const tabs = page.getByRole('tablist', { name: 'Data collections' });
  await expect(tabs).toBeVisible();
  await tabs.getByRole('tab', { name: 'Tasks', exact: true }).click();
  await expect(page).toHaveURL(/#data\/task$/);
  await noPageOverflow(page);
});

test('compact Tasks keeps records visible and preserves native navigation and filter focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await boot(page, '&data=work-entities-paged', '#data/task');
  const rows = page.locator('.work-entity-list-row-button');
  await page.getByRole('button', { name: 'Load more', exact: true }).click();
  await withinViewport(page, rows.nth(0));
  await withinViewport(page, rows.nth(1));
  const picker = page.getByRole('combobox', { name: 'Collection', exact: true });
  const original = await picker.elementHandle();
  await picker.focus();
  const before = await page.evaluate(() => window.__app.rpcCallCount('work_entity.list'));
  await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
    kind: 'warehouse', collection: 'task', op: 'update', id: 'task-0', cursor: Date.now() + 10_000,
  } }));
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBeGreaterThan(before);
  expect(await original!.evaluate(element => element.isConnected)).toBe(true);
  await expect(picker).toBeFocused();
  const toggle = page.getByRole('button', { name: 'Task filters', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const source = page.getByRole('combobox', { name: 'Source', exact: true });
  await expect(source).toBeHidden();
  await toggle.click();
  await expect(source).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Sort tasks', exact: true })).toBeVisible();
  const status = page.getByRole('combobox', { name: 'Task status', exact: true });
  await status.focus();
  await status.selectOption('open');
  await expect(status).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await withinViewport(page, rows.first());
  await status.press('Escape');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.work-entity-task-active-filters')).toContainText('Open tasks');
  await toggle.click();
  await expect(status).toHaveValue('open');
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
  await noPageOverflow(page);
});

test('informative search placeholders meet text contrast in both themes', async ({ page }) => {
  await boot(page, '&data=work-entities-paged', '#data/task');
  const input = page.getByRole('searchbox', { name: 'Search tasks' });
  await expect(input).toBeEnabled();
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    const contrast = await textContrast(input, true);
    expect(contrast, theme).toBeGreaterThanOrEqual(4.5);
  }
});

test('Chat Files and the portaled Create dialog share mobile control sizing and return focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, '&chat=session', '#chat/session/chat_1');
  const files = page.getByRole('button', { name: 'Files', exact: true });
  await expect(files).toBeVisible();
  expect((await files.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const create = page.getByRole('button', { name: 'Create', exact: true });
  await create.click();
  const dialog = page.getByRole('dialog', { name: 'Create', exact: true });
  await expect(dialog).toBeVisible();
  const heights = await dialog.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
  expect(heights.every(height => height >= 44)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
  await noPageOverflow(page);
});

test('first-run Capture restores focus after closing Create', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, '&ai=empty', '#chat');
  const capture = page.locator('[data-recued-chat-route-activation-action="capture"]');
  await capture.click();
  const dialog = page.getByRole('dialog', { name: 'Create', exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(capture).toBeFocused();
});

test('Saved views keeps Refresh and the path to save a first view visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, '&hold_rpc=data_views.list', '#views');
  const tools = page.locator('[data-saved-data-views]');
  await expect(tools.getByText('Loading saved views…', { exact: true })).toBeVisible();
  const refresh = tools.getByRole('button', { name: 'Refresh saved views', exact: true });
  await expect(refresh).toBeInViewport();
  await page.evaluate(() => window.__app.releaseRpcResponses?.('data_views.list'));
  await expect(tools.getByText(/No saved views yet/)).toBeVisible();
  await expect(refresh).toBeEnabled();
  await tools.getByRole('link', { name: 'Browse Data to save a view', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Collection', exact: true })).toHaveValue('contact');
  await expect(page.getByRole('button', { name: 'Save current view', exact: true })).toBeVisible();
  await noPageOverflow(page);
});
