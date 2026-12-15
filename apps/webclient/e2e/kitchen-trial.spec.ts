import { expect, test, type Locator, type Page } from '@playwright/test';
import { HARNESS_URL } from './helpers/full-app.js';
import { TRIAL_ANSWER_KEY, TRIAL_RUN_ID, TRIAL_TRIES_KEY } from './fixtures/kitchen-import.js';

/** D-402 slice C5 — "Try it" in Kitchen, through the real app: a draft with settings asks for this
 *  trial's first, its browser setting a choice of the owner's browsers by name; held at a change, the
 *  trial is followed to its end once the owner answers elsewhere, and says whether it is the recipe's
 *  saved test. The server's answers are `fixtures/kitchen-import.ts` (`trial`); what the server does is
 *  `backend/server/src/__tests__/d-402-trial-run.test.ts`. */
const url = `${HARNESS_URL}?kitchen_import=trial&settle_reads=1#kitchen/import/import-fixture`;
const launch = (page: Page) => page.locator('[data-recued-recipe-editor-try]');
const trial = (page: Page) => page.locator('[data-recued-recipe-trial]');
const status = (page: Page) => page.locator('[data-recued-recipe-trial-status]');
const captureLine = (page: Page) => page.locator('[data-recued-recipe-trial-capture]');
const tries = (page: Page) => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as
  Array<{ recipe: { recipe_id: string }; config: Record<string, unknown> }>, TRIAL_TRIES_KEY);
const HELD = 'It waits for your answer in your approvals. Its result shows here once you answer.';
/** The owner answers in their approvals, on another device; the server broadcasts the run's event. */
const answerElsewhere = async (page: Page, answer: 'approved' | 'denied', op: 'complete' | 'action_changed') => {
  await page.evaluate(({ key, answer, op, run_id }) => {
    sessionStorage.setItem(key, answer);
    window.__app.fireMessage({ type: 'server_event',
      event: { kind: 'execution', recipe_id: 'shop-search-draft', run_id, op, cursor: 9_000 } });
  }, { key: TRIAL_ANSWER_KEY, answer, op, run_id: TRIAL_RUN_ID });
};
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const reachable = (control: Locator) => control.evaluate(node => {
  const { left, width, top, bottom } = node.getBoundingClientRect();
  return [top + 1, bottom - 1].every(y => node.contains(document.elementFromPoint(left + width / 2, y)));
});

const pageErrors = new Map<Page, Error[]>();
test.beforeEach(({ page }) => {
  const seen: Error[] = [];
  pageErrors.set(page, seen);
  page.on('pageerror', (error) => seen.push(error));
});
test.afterEach(({ page }) => { expect(pageErrors.get(page)).toEqual([]); });

test('a draft with settings asks for this trial\'s, then shows the held trial\'s result once it is approved elsewhere', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(url);
  await page.waitForFunction(() => window.__app?.ready === true);

  const form = page.getByRole('dialog');
  await launch(page).press('Enter');
  await expect(form).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form).toBeHidden();
  await expect(launch(page)).toBeFocused();
  await expect(status(page)).toBeHidden();
  expect(await tries(page)).toEqual([]);

  await page.setViewportSize({ width: 1120, height: 220 });
  await launch(page).press('Enter');
  await expect(form.getByRole('heading', { name: 'Try “Shop search”' })).toBeVisible();
  await expect(form).toContainText('Settings for this trial only. They do not change the recipe.');
  const query = form.getByRole('textbox', { name: 'Search for' });
  await expect(query).toHaveValue('Grace Hopper');
  await query.fill('Ada Lovelace');
  // The browser the job ran in, offered by the names the owner gave their browsers.
  const browser = form.getByRole('combobox', { name: 'Browser' });
  await expect(browser.locator('option:checked')).toHaveText('Home');
  await expect(browser.locator('option')).toHaveText(['Home', 'Work']);
  const confirm = form.getByRole('button', { name: 'Try it', exact: true });
  const close = form.getByRole('button', { name: 'Close', exact: true });
  await expect.poll(() => Promise.all([reachable(query), reachable(browser), reachable(confirm), reachable(close)]))
    .toEqual([true, true, true, true]);
  await browser.selectOption({ label: 'Work' });
  expect(await fits(page)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.evaluate(() => window.__app.holdRpcResponses!('recipe.try'));
  await confirm.click();
  await expect(form).toBeHidden();
  await expect(status(page)).toContainText('Trying…');
  await expect(status(page)).toBeFocused();
  await expect(status(page)).toBeInViewport({ ratio: 1 });
  await expect(trial(page).locator('summary')).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('recipe.try'))).toBe(1);
  await page.evaluate(() => window.__app.releaseRpcResponses!('recipe.try'));

  await expect(status(page)).toHaveText(HELD);
  await expect(status(page)).toBeFocused();
  await expect(status(page)).toBeInViewport({ ratio: 1 });
  expect((await tries(page)).map((one) => [one.recipe.recipe_id, one.config]))
    .toEqual([['shop-search-draft', { query: 'Ada Lovelace', browser: 'b-work' }]]);
  await expect(captureLine(page)).toHaveText('Kept for its saved test as it goes, while it waits for you.');

  await answerElsewhere(page, 'approved', 'complete');
  await expect(status(page)).toHaveText('It worked.');
  await expect(captureLine(page))
    .toHaveText('Kept as this recipe\'s saved test for 10 minutes: save the recipe, then keep it under Captured runs on its page.');
  await expect(status(page)).toBeFocused();
  await expect(status(page)).toBeInViewport({ ratio: 1 });
  expect(await fits(page)).toBe(true);

  // The next trial starts from the settings this one ran with.
  await launch(page).click();
  await expect(form.getByRole('textbox', { name: 'Search for' })).toHaveValue('Ada Lovelace');
  await expect(form.getByRole('combobox', { name: 'Browser' }).locator('option:checked')).toHaveText('Work');
});

test('long desktop trial settings keep both actions reachable while editing and recovering from validation', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1120, height: 220 });
  await page.goto(url.replace('kitchen_import=trial', 'kitchen_import=trial-many-settings'));
  await page.waitForFunction(() => window.__app?.ready === true);
  await launch(page).press('Enter');

  const form = page.getByRole('dialog');
  const first = form.getByRole('textbox', { name: 'Search for', exact: true });
  const last = form.getByRole('textbox', { name: 'Book edition', exact: true });
  const confirm = form.getByRole('button', { name: 'Try it', exact: true });
  const close = form.getByRole('button', { name: 'Close', exact: true });
  const actionsReachable = () => Promise.all([reachable(confirm), reachable(close)]);
  await expect.poll(actionsReachable).toEqual([true, true]);
  await expect.poll(() => reachable(last)).toBe(false);

  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await form.getByRole('spinbutton', { name: 'Results to show', exact: true }).focus();
  await page.keyboard.press(nextControl);
  await expect(last).toBeFocused();
  await expect.poll(() => reachable(last)).toBe(true);
  await last.fill('');
  await expect.poll(actionsReachable).toEqual([true, true]);
  await first.focus();
  await expect.poll(() => reachable(first)).toBe(true);
  await confirm.click();
  const error = form.getByRole('alert');
  await expect(error).toHaveText('Book edition: Required');
  await expect.poll(() => reachable(error)).toBe(true);
  expect(await tries(page)).toEqual([]);

  await last.fill('Hardcover');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(last).toBeFocused();
  await page.setViewportSize({ width: 1120, height: 220 });
  await expect(last).toBeFocused();
  await expect(last).toHaveValue('Hardcover');
  await expect.poll(actionsReachable).toEqual([true, true]);
  await close.click();
  await expect(form).toBeHidden();
  await expect(launch(page)).toBeFocused();
  expect(await tries(page)).toEqual([]);

  await launch(page).press('Enter');
  await expect(last).toHaveValue('Any edition');
  await last.fill('Paperback');
  await page.keyboard.press(nextControl);
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(form).toBeHidden();
  await expect(status(page)).toHaveText(HELD);
  expect((await tries(page)).map(one => one.config)).toEqual([{ edition: 'Paperback' }]);
});

test('a desktop trial without settings reveals progress and a late reply leaves the name editor focused', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto(url);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.locator('[data-recued-recipe-settings] summary').click();
  await page.getByRole('button', { name: 'Remove variable query', exact: true }).click();
  await page.getByRole('button', { name: 'Remove variable browser', exact: true }).click();
  await page.evaluate(() => window.__app.holdRpcResponses!('recipe.try'));
  await launch(page).press('Enter');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(status(page)).toContainText('Trying…');
  await expect(status(page)).toBeFocused();
  await expect(status(page)).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('recipe.try'))).toBe(1);

  const workspace = page.locator('[data-recued-webclient-content]');
  await workspace.evaluate((node) => { node.scrollTop = 0; });
  const name = page.getByRole('textbox', { name: 'Recipe name', exact: true });
  await name.fill('Shop search draft');
  await name.evaluate((node: HTMLInputElement) => node.setSelectionRange(0, 4, 'backward'));
  await page.evaluate(() => window.__app.releaseRpcResponses!('recipe.try'));
  await expect(status(page)).toHaveText(HELD + ' You changed the recipe since.');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Shop search draft');
  expect(await name.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd, node.selectionDirection]))
    .toEqual([0, 4, 'backward']);
  expect(await workspace.evaluate((node) => node.scrollTop)).toBe(0);
  expect((await tries(page)).map((one) => one.config)).toEqual([{}]);
});

test('a short desktop reveals and selects the recorded trial selector in the matching draft', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 380 });
  await page.goto(url.replace('#', '&trial_failure=ambiguous#'));
  await page.waitForFunction(() => window.__app?.ready === true);

  await launch(page).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Try it', exact: true }).press('Enter');
  await expect(status(page)).toHaveText('It stopped.');
  await expect(status(page)).toBeFocused();

  const error = trial(page).locator('[data-recued-recipe-trial-error]');
  await expect(error).toContainText('Step search');
  const fix = error.getByText('To fix: name this element so that only one on the page matches it');
  await expect(fix).toBeInViewport({ ratio: 1 });
  const repair = error.getByRole('button', { name: 'Go to step', exact: true });
  await expect(repair).toBeInViewport({ ratio: 1 });

  await page.setViewportSize({ width: 1120, height: 220 });
  await expect(status(page)).toBeFocused();
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(repair).toBeFocused();
  await expect.poll(() => Promise.all([reachable(fix), reachable(repair)])).toEqual([true, true]);
  const actions = page.getByRole('textbox', {
    name: 'Argument steps value for step search', exact: true, includeHidden: true,
  });
  const original = await actions.inputValue();
  await page.keyboard.press('Enter');
  await expect(actions).toBeFocused();
  await expect(actions).toBeEditable();
  const back = page.getByRole('button', { name: 'Back to trial error', exact: true });
  await expect.poll(() => Promise.all([reachable(actions), reachable(back)])).toEqual([true, true]);
  const selected = () => actions.evaluate((node: HTMLTextAreaElement) =>
    node.value.slice(node.selectionStart, node.selectionEnd));
  await expect.poll(selected).toBe('button[type=submit]');
  await expect.poll(() => actions.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(actions).toHaveValue(original);

  const [first, second, third] = JSON.parse(original) as unknown[];
  const reordered = JSON.stringify([first, third, second], null, 2);
  await actions.fill(reordered);
  await actions.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(0, 0));
  await page.keyboard.press(nextControl);
  await expect(back).toBeFocused();
  await expect.poll(() => reachable(back)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(repair).toBeFocused();
  await expect.poll(() => Promise.all([reachable(fix), reachable(repair)])).toEqual([true, true]);
  await expect(back).toHaveCount(0);
  await expect(actions).toHaveValue(reordered);
  await page.keyboard.press('Enter');
  await expect(actions).toBeFocused();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await selected()).toBe('');
  await expect(actions).toHaveValue(reordered);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.try'))).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('recipe.save'))).toBe(0);
});

test('a trial check failure reaches the failed step overview', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 380 });
  await page.goto(url.replace('#', '&trial_failure=check#'));
  await page.waitForFunction(() => window.__app?.ready === true);

  await launch(page).press('Enter');
  await page.getByRole('dialog').getByRole('button', { name: 'Try it', exact: true }).press('Enter');
  const error = trial(page).locator('[data-recued-recipe-trial-error]');
  await expect(error).toContainText('The page did not show the expected confirmation.');
  await error.getByRole('button', { name: 'Go to step', exact: true }).press('Enter');
  const stepId = page.getByRole('textbox', { name: 'Step id (search)', exact: true });
  await expect(stepId).toBeFocused();
  await expect(stepId).toBeInViewport({ ratio: 1 });
});

test('declined elsewhere, the trial says so and that it is no saved test, on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await page.waitForFunction(() => window.__app?.ready === true);
  await launch(page).click();
  const form = page.getByRole('dialog');
  await expect(form.getByRole('heading', { name: 'Try “Shop search”' })).toBeVisible();
  expect(await fits(page)).toBe(true);
  await form.getByRole('button', { name: 'Try it' }).click();
  await expect(status(page)).toHaveText(HELD);
  await expect(status(page)).not.toBeFocused();
  expect((await tries(page)).map((one) => one.config)).toEqual([{}]);

  await answerElsewhere(page, 'denied', 'action_changed');
  await expect(status(page)).toHaveText('It stopped.');
  await expect(page.locator('[data-recued-recipe-trial-error]')).toHaveText('You declined this, so it did not go ahead.');
  await expect(captureLine(page))
    .toHaveText('No saved test from this run: The trial did not finish, so it is no saved test. Try the recipe again once it works.');
  expect(await fits(page)).toBe(true);
});
