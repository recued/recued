import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL } from './helpers/full-app.js';

/** D-420 §10 — on a contract's page, "Always" for the recipes turned on for a person, before that person has run them. The
 *  page is the real one; the owner's rpcs answer from `harness/approval-ahead.ts`. */

const BAR = '[data-recued-approval-ahead-bar]';
const DIALOG = '[data-recued-approval-ahead-dialog]';
const recipe = (id: string): string => `[data-recued-approval-ahead-recipe="${id}"]`;

const open = async (page: Page, scenario = '1', size = { width: 320, height: 700 }): Promise<string[]> => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize(size);
  await page.goto(`${HARNESS_URL}?approvals_ahead=${scenario}#contracts/k-anna/recipes`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.getByRole('tab', { name: 'Recipes', exact: true })).toHaveAttribute('aria-selected', 'true');
  return errors;
};
/** A recipe's switch in the tab's list. */
const toggle = (page: Page, id: string) => page.locator(`[data-recued-contract-grants-cell-toggle][data-entry="recipe.recued-core/${id}"]`);
const turn = async (page: Page, id: string, on: boolean): Promise<void> => {
  await toggle(page, id).setChecked(on);
  await expect(toggle(page, id)).toHaveAttribute('data-effective', on ? 'on' : 'off');
};
/** What each yes named, in order. */
const given = (page: Page) => page.evaluate(() =>
  ((JSON.parse(sessionStorage.getItem('recued-test-approvals-ahead') ?? 'null')?.calls ?? []) as Array<{ method: string; args: { recipes: unknown } }>)
    .filter((call) => call.method === 'collection.contract.allowAhead').map((call) => call.args.recipes));
const inView = (page: Page, selector: string) => page.locator(selector).evaluate((node) => {
  const box = node.getBoundingClientRect();
  return box.top >= 0 && box.bottom <= window.innerHeight + 1 && node.scrollWidth <= node.clientWidth;
});

test('turned on for a person, recipes are allowed ahead in one question; one left out asks the first time', async ({ page }) => {
  const errors = await open(page);
  const bar = page.locator(BAR), dialog = page.locator(DIALOG);
  await expect(toggle(page, 'move-car')).toBeVisible();
  await expect(bar).toBeHidden();
  // One that only reads never asks.
  await turn(page, 'see-cars', true);
  await turn(page, 'move-car', true);
  await expect(bar).toContainText('“Move a car” asks you the first time Anna runs it.');
  await turn(page, 'receive-car', true);
  await turn(page, 'close-month', true);
  await expect(bar).toContainText('3 recipes ask you the first time Anna runs them.');
  expect(await inView(page, BAR)).toBe(true);

  await bar.getByRole('button', { name: 'Decide now' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Let Anna run these without asking you?' })).toBeVisible();
  await expect(dialog.locator(recipe('move-car'))).toContainText('Runs without asking');
  await expect(dialog.locator(recipe('move-car'))).toContainText('Change a car’s visit; write down who did it.');
  await expect(dialog.locator(recipe('close-month'))).toContainText('It also runs “Send the reminders”.');
  await expect(dialog.locator(recipe('close-month'))).toContainText('It still asks you before: delete a draft.');
  expect(await inView(page, DIALOG)).toBe(true);
  await dialog.getByRole('checkbox', { name: /Close the month/u }).uncheck();
  await expect(dialog.locator(recipe('close-month'))).toContainText('Asks you the first time');
  await dialog.getByRole('button', { name: 'Always, for these 2 recipes' }).click();

  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('From now on Anna runs 2 recipes without asking you. You can stop that for each under “Runs without asking”. '
    + '“Close the month” asks you the first time Anna runs it.');
  expect(await given(page)).toEqual([[{ recipe_id: 'move-car', review_id: 'first' }, { recipe_id: 'receive-car', review_id: 'first' }]]);

  // Stopped on the same page, it asks again, and the bar says so.
  const allowed = page.locator('[data-recued-caller-preapproval-row="ai_app:k-anna|move-car"]');
  await allowed.getByRole('button', { name: 'Stop allowing' }).click();
  await allowed.getByRole('button', { name: 'Stop allowing' }).click();
  await expect(bar).toContainText('2 recipes ask you the first time Anna runs them.');
  await expect(bar).not.toContainText('From now on');
  expect(errors).toEqual([]);
});

test('closing the question changes nothing, and gives the focus back', async ({ page }) => {
  await open(page);
  await turn(page, 'move-car', true);
  const decide = page.locator(BAR).getByRole('button', { name: 'Decide now' });
  await decide.press('Enter');
  const dialog = page.locator(DIALOG);
  // One recipe: nothing to tick.
  await expect(dialog.getByRole('heading', { name: 'Let Anna run “Move a car” without asking you?' })).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(decide).toBeFocused();
  await decide.press('Enter');
  await dialog.getByRole('button', { name: 'Ask me the first time' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(BAR)).toContainText('“Move a car” asks you the first time Anna runs it.');
  expect(await given(page)).toEqual([]);

  // Allowed, nothing is left to decide: the words say what now holds, and keep the focus.
  await decide.press('Enter');
  await dialog.getByRole('button', { name: 'Always, for this recipe' }).press('Enter');
  const words = page.locator(BAR).getByRole('status');
  await expect(words).toHaveText('From now on Anna runs “Move a car” without asking you. You can stop that under “Runs without asking”.');
  await expect(words).toBeFocused();
  await expect(decide).toBeHidden();
  // Turned off, it keeps no "Always": turned on again, it asks.
  await turn(page, 'move-car', false);
  await turn(page, 'move-car', true);
  await expect(words).toHaveText('“Move a car” asks you the first time Anna runs it.');
});

test('a recipe that changed while the owner read it is read again, and nothing was allowed', async ({ page }) => {
  await open(page, 'changed');
  await turn(page, 'move-car', true);
  await turn(page, 'receive-car', true);
  await turn(page, 'save-check', true);
  await page.locator(BAR).getByRole('button', { name: 'Decide now' }).click();
  const dialog = page.locator(DIALOG);
  await dialog.getByRole('checkbox', { name: /Save a check/u }).uncheck();
  await dialog.getByRole('button', { name: 'Always, for these 2 recipes' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('“Move a car” has changed since you read it. Look at the list again.');
  await expect(dialog.locator(recipe('move-car'))).toContainText('Change a car’s visit; write down who did it; send an email.');
  // What was left out stays out.
  await expect(dialog.getByRole('checkbox', { name: /Save a check/u })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Always, for these 2 recipes' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await given(page))[1]).toEqual([{ recipe_id: 'move-car', review_id: 'second' }, { recipe_id: 'receive-car', review_id: 'first' }]);
});

test('a read that failed says so and can be tried again; a server from before it shows nothing', async ({ page }) => {
  await open(page, 'down');
  const bar = page.locator(BAR);
  await expect(bar).toContainText('Recued could not read which recipes ask you first: Your server isn\'t responding right now.');
  await bar.getByRole('button', { name: 'Try again' }).click();
  await expect(bar).toBeHidden();
  await turn(page, 'move-car', true);
  await expect(bar).toContainText('“Move a car” asks you the first time Anna runs it.');

  await page.evaluate(() => sessionStorage.clear());
  await open(page, 'older');
  await turn(page, 'move-car', true);
  await expect(bar).toBeHidden();
});

test('at a desk the bar stays in view under a long list', async ({ page }) => {
  await open(page, '1', { width: 1280, height: 620 });
  await turn(page, 'move-car', true);
  await turn(page, 'set-up-shop-phone', true);
  await expect(page.locator(BAR)).toContainText('2 recipes ask you the first time Anna runs them.');
  expect(await inView(page, BAR)).toBe(true);
  await page.locator(BAR).getByRole('button', { name: 'Decide now' }).click();
  expect(await inView(page, DIALOG)).toBe(true);
});
