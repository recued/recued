import { expect, test, type Dialog } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

/** Kitchen browser journeys against the deterministic full-app harness. */
installFullAppHooks();

test('Kitchen keeps discard focus through cancel, resize, and removal of recipe and pack drafts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 650 });
  await page.goto(`${HARNESS_URL}?kitchen_import=home&settle_reads=1#kitchen`);
  const home = page.locator('[data-recued-kitchen-home]');
  const row = (key: string) => home.locator(`[data-recued-kitchen-home-item="${key}"]`);
  const discard = (key: string) => row(key).getByRole('button', { name: /^Discard / });
  const resume = (key: string) => row(key).getByRole('link', { name: /^Continue / });
  const renewals = discard('work:renewals');
  const discardMethod = 'kitchen.draft.discard';
  const discardCalls = () => page.evaluate(method => window.__app.rpcCallCount(method), discardMethod);
  const acceptDiscard = (dialog: Dialog) => { void dialog.accept(); };

  page.once('dialog', dialog => { void dialog.dismiss(); });
  await renewals.press('Enter');
  await expect(renewals).toBeFocused();
  expect(await discardCalls()).toBe(0);

  await page.evaluate(method => window.__app.holdRpcResponses?.(method), discardMethod);
  page.once('dialog', acceptDiscard);
  await renewals.press('Enter');
  await expect(renewals).toHaveAttribute('aria-busy', 'true');
  await expect(row('work:renewals').locator('a[href]')).toHaveCount(0);
  await expect(resume('pack:bookings')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(renewals).toBeFocused();
  let duplicatePrompts = 0;
  const acceptDuplicate = (dialog: Dialog) => { duplicatePrompts++; void dialog.accept(); };
  page.on('dialog', acceptDuplicate);
  await page.keyboard.press('Enter');
  page.off('dialog', acceptDuplicate);
  expect(duplicatePrompts).toBe(0);
  await expect.poll(discardCalls).toBe(1);
  const releaseDiscard = () => page.evaluate(method => window.__app.releaseRpcResponses?.(method), discardMethod);
  await expect.poll(releaseDiscard).toBe(1);
  await expect(row('work:renewals')).toHaveCount(0);
  await expect(resume('pack:bookings')).toBeFocused();

  page.once('dialog', acceptDiscard);
  await discard('pack:bookings').press('Enter');
  await expect(resume('work:briefing')).toBeFocused();

  page.once('dialog', acceptDiscard);
  await discard('work:briefing').press('Enter');
  await expect.poll(releaseDiscard).toBe(1);
  await expect(home.getByRole('status')).toHaveText('Nothing in progress.');
  await expect(home.getByRole('link', { name: 'New recipe', exact: true })).toBeFocused();
  expect(await discardCalls()).toBe(2);
});

test('Kitchen recipe editor contains mobile authoring controls', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`${HARNESS_URL}?recipes=installed`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(
    () => window.__app.setHash('#kitchen/recipe/autorun-live-1'),
  );

  const editor = page.locator('[data-recued-recipe-editor-route]');
  await expect(editor).toBeVisible();
  await expect(editor.getByRole('heading', { name: 'Recipe editor' }))
    .toBeFocused();
  // The editor waits for the release read before it renders, and its answer
  // adds this section, which the measurements below then cover.
  await expect(editor.locator('[data-recipe-release] > summary'))
    .toHaveText('Reviewed releases');
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('webhook.ingress.list'),
  )).toBe(1);
  await expect.poll(() => page.evaluate(
    () => window.__app.rpcCallCount('recipe.webhook.status'),
  )).toBe(1);

  const contained = await editor.evaluate((node) => (
    node.scrollWidth <= node.clientWidth
    && [...node.querySelectorAll<HTMLElement>('.recipe-editor-section')]
      .every((section) => section.scrollWidth <= section.clientWidth)
  ));
  expect(contained).toBe(true);

  const targets = editor.locator(
    'button:visible, input:visible, select:visible, textarea:visible, summary:visible',
  );
  const sizes = await targets.evaluateAll((nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  expect(sizes.length).toBeGreaterThan(10);
  expect(Math.min(...sizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...sizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(36);
});

test('Kitchen opens the first step from the phone header and outline without losing the draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(
    `${HARNESS_URL}?recipes=installed&settle_reads=1&kitchen_import=saved-recipe#kitchen/recipe/autorun-live-1`,
  );
  const editor = page.locator('[data-recued-recipe-editor-route]');
  const shortcut = editor.getByRole('button', { name: 'Add step…', exact: true });
  const kind = editor.locator('[data-recued-recipe-editor-add-kind]');
  const name = editor.locator('[data-recued-recipe-editor-add-name]');
  const add = editor.locator('[data-recued-recipe-editor-add]');
  const steps = editor.locator('[data-recued-recipe-editor-step]');
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await shortcut.click();
  await expect(kind).toBeFocused();
  await expect(kind).toBeInViewport({ ratio: 1 });
  await expect(add).toBeInViewport({ ratio: 1 });
  await kind.selectOption('op');
  await name.fill('core.records.list');

  const outline = editor.locator('[data-recued-recipe-outline]');
  await outline.locator('summary').press('Enter');
  await outline.getByRole('button', { name: 'Add first step' }).press('Enter');
  await expect(kind).toBeFocused();
  await expect(kind).toHaveValue('op');
  await expect(name).toHaveValue('core.records.list');
  await expect(steps).toHaveCount(0);
  await add.press('Enter');
  await expect(steps).toHaveCount(1);
  const id = steps.getByRole('textbox', { name: 'Step id (list)', exact: true });
  await expect(id).toBeFocused();
  await expect(id).toBeInViewport({ ratio: 1 });
  await expect(outline.getByRole('searchbox', { name: 'Search the steps' })).toBeVisible();
});

test('Kitchen lets a phone user collapse and duplicate a step in a narrow new draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?kitchen_import=new&settle_reads=1#kitchen/new/recipe`);
  await page.locator('[data-recued-recipe-editor-add]').click();
  const steps = page.locator('[data-recued-recipe-editor-step]');
  // The step type toggles the card. Its hit target used to sit behind the move buttons.
  await steps.locator('summary').getByText('TRANSFORM', { exact: true }).click();
  await expect(steps).toHaveJSProperty('open', false);
  await page.setViewportSize({ width: 280, height: 620 });
  await steps.getByRole('button', { name: /Duplicate step/ }).click();
  await expect(steps).toHaveCount(2);
  await expect(steps.last().getByRole('textbox', { name: /Step id/ })).toBeFocused();
});

test('Kitchen keeps unfinished setup when the desktop shortcut adds a step', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto(
    `${HARNESS_URL}?recipes=installed&settle_reads=1&kitchen_import=saved-recipe#kitchen/recipe/autorun-live-1`,
  );
  const trigger = page.getByRole('button', { name: 'New trigger', exact: true });
  await trigger.press('Enter');
  const type = page.getByRole('combobox', { name: 'Trigger type' });
  await expect(type).toBeFocused();
  await type.selectOption({ label: 'Your own event pattern' });
  const event = page.getByRole('textbox', { name: 'Event pattern' });
  await event.fill('run.local.recipe.*.completed');
  await trigger.press('Enter');
  await expect(event).toBeHidden();

  // Return to the top with the inline form below the viewport.
  await page.locator('[data-recued-webclient-content]').evaluate(pane => { pane.scrollTop = 0; });
  const shortcut = page.getByRole('button', { name: 'Add step…', exact: true });
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await shortcut.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Add step', exact: true });
  await expect(dialog.getByRole('combobox', { name: 'Step kind' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Add step', exact: true }).press('Enter');
  await expect(page.locator('[data-recued-recipe-editor-step]')).toHaveCount(1);
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.press('Enter');
  await expect(event).toHaveValue('run.local.recipe.*.completed');
  await expect(page.locator('[data-recued-recipe-editor-trigger]')).toHaveCount(0);
});

test('Kitchen recipe steps keep desktop row actions full-sized', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(
    `${HARNESS_URL}?recipes=installed&settle_reads=1`
      + '#kitchen/recipe/autorun-live-1',
  );
  await page.waitForFunction(() => window.__app?.ready === true);

  const editor = page.locator('[data-recued-recipe-editor-route]');
  await expect(editor.getByRole('heading', { name: 'Recipe editor' }))
    .toBeFocused();
  const add = editor.getByRole('button', { name: 'Add step', exact: true });
  await add.click();

  const rowActions = editor.locator('.recipe-editor-step-actions .rx-btn');
  const sizes = await rowActions.evaluateAll((buttons) => buttons.map((button) => {
    const rect = button.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }));
  // ⚠ This pinned `3` and went red on 2026-09-09 when `ce3dca96d` added a
  // Duplicate action — a stale COUNT, while the thing the test is actually for
  // (every row action stays a full-sized target) passed the whole time. Assert
  // the floor and NAME the actions, so a button that disappears still fails
  // while one that is added is simply measured like the rest.
  expect(sizes.length).toBeGreaterThanOrEqual(3);
  for (const name of ['Duplicate', 'Remove']) {
    await expect(
      editor.locator('.recipe-editor-step-actions').getByRole('button', { name }),
    ).toHaveCount(1);
  }
  expect(Math.min(...sizes.map(({ width }) => width)))
    .toBeGreaterThanOrEqual(36);
  expect(Math.min(...sizes.map(({ height }) => height)))
    .toBeGreaterThanOrEqual(36);

  const remove = editor.getByRole('button', { name: 'Remove step filter' });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(editor.locator('.recipe-editor-step-card')).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('Kitchen pack data fields keep wide editing inside their scroller', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(`${HARNESS_URL}?settle_reads=1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => window.__app.setHash('#kitchen/pack'));

  const builder = page.locator('[data-recued-ingredient-builder-route]');
  await expect(builder.getByRole('combobox', { name: 'In progress' })).toBeEnabled();
  await builder.getByRole('tab', { name: 'Data fields' }).click();

  const groups = builder.locator('[data-recued-ingredient-entity-field-table]');
  await expect(groups).toContainText('No entity fields');
  expect(await builder.evaluate((node) => node.scrollWidth <= node.clientWidth))
    .toBe(true);

  await builder.getByRole('button', { name: 'Add field' }).click();
  const entity = builder.getByRole('textbox', { name: 'Entity for data field 1' });
  await expect(entity).toBeFocused();
  const table = builder.getByRole('table', { name: 'Ungrouped data fields' });
  await expect(table).toBeVisible();

  const containment = await builder.evaluate((node) => {
    const wrap = node.querySelector<HTMLElement>('.ingredient-builder-table-wrap');
    if (wrap === null) return null;
    const rect = wrap.getBoundingClientRect();
    return {
      routeContained: node.scrollWidth <= node.clientWidth,
      wrapContained: rect.left >= 0 && rect.right <= window.innerWidth,
      locallyScrollable: wrap.scrollWidth > wrap.clientWidth,
      overflowX: getComputedStyle(wrap).overflowX,
    };
  });
  expect(containment).toEqual({
    routeContained: true,
    wrapContained: true,
    locallyScrollable: true,
    overflowX: 'auto',
  });
});

test('Kitchen pack review keeps its desktop checkbox row full-sized', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${HARNESS_URL}?settle_reads=1#kitchen/pack`);
  await page.waitForFunction(() => window.__app?.ready === true);

  const builder = page.locator('[data-recued-ingredient-builder-route]');
  await expect(builder.getByRole('combobox', { name: 'In progress' })).toBeEnabled();
  await builder.getByRole('tab', { name: 'Operations' }).click();
  const reviewed = builder.getByRole('checkbox', {
    name: 'Reviewed for operation untitled',
  });
  await expect(reviewed).not.toBeChecked();
  const targetBox = await reviewed.locator('..').boundingBox();
  expect(targetBox?.height).toBeGreaterThanOrEqual(36);

  await reviewed.focus();
  await page.keyboard.press('Space');
  const reviewedField = builder.locator(
    '[data-recued-ingredient-operation-field="reviewed"]',
  );
  await expect(reviewedField).toBeChecked();
  const operationRow = builder.locator(
    '[data-recued-ingredient-operation-row="row-0"]',
  );
  await expect(operationRow).not.toHaveAttribute('open', '');
  await expect(operationRow.locator(':scope > summary')).toBeFocused();
});
