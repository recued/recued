import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test, type Locator, type Page } from '@playwright/test';

const url = `${HARNESS_ORIGIN}/kitchen-harness.html?surface=recipe&fixture=editor`;
const open = async (page: Page, extra = ''): Promise<void> => {
  await page.goto(url + extra);
  await page.waitForFunction(() => window.__harness?.mounted === true);
};
const step = (page: Page, id: string) => page.locator(`[data-recued-recipe-editor-step="${id}"]`);
const field = (page: Page, id: string, key: string) => step(page, id).locator(`[data-recued-recipe-editor-field="${key}"]`);
const save = async (page: Page): Promise<void> => {
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect(page.locator('[data-recued-recipe-editor-status]')).toContainText('Saved');
};

test('new transform fields, references, and structured values can be authored and saved', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.locator('[data-recued-recipe-editor-add-name]').selectOption('filter');
  await page.locator('[data-recued-recipe-editor-add]').click();
  await field(page, 'filter_1', 'param:array').fill('[{"amount":12}]');
  await field(page, 'filter_1', 'param:field').fill('amount');
  await field(page, 'filter_1', 'param:value').fill('5');
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps.at(-1)))
    .toMatchObject({ array: [{ amount: 12 }], field: 'amount', value: 5 });
  const picker = step(page, 'filter_1').locator('[data-recued-recipe-reference="param:array"]');
  await picker.focus(); await picker.selectOption('{{step.read}}');
  await expect(field(page, 'filter_1', 'param:array')).toHaveValue('{{step.read}}');
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps.at(-1)))
    .toMatchObject({ array: '{{step.read}}' });
});

test('desktop transform reference search keeps the value reachable and preserves unfinished edits', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const revealStep = async (id: string): Promise<void> => {
    const card = step(page, id);
    if (await card.getAttribute('open') === null) await card.locator(':scope > summary').press('Enter');
    await expect(card).toHaveAttribute('open', '');
  };
  await revealStep('now');
  const amount = field(page, 'now', 'param:amount');
  await amount.fill('-');
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  const valueEditor = amount.locator('..');
  await expect(valueEditor.locator('.recipe-editor-field-error')).toBeVisible();
  expect(await valueEditor.evaluate(row => {
    const input = row.querySelector('input')!.getBoundingClientRect();
    const picker = row.querySelector('button[aria-haspopup="dialog"]')!.getBoundingClientRect();
    const error = row.querySelector('.recipe-editor-field-error')!.getBoundingClientRect();
    return error.top >= Math.max(input.bottom, picker.bottom)
      && error.width >= row.getBoundingClientRect().width - 1;
  })).toBe(true);

  await page.setViewportSize(phone);
  await expect(amount).toHaveValue('-');
  await expect(amount).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(amount).toBeFocused();

  const lateStep = 'refreshed_batch_rows';
  await revealStep(lateStep);
  const input = field(page, lateStep, 'param:field');
  const picker = input.locator('..').getByRole('button', { name: /^Point at something else/ });
  const originalValue = await input.inputValue();
  const columns = () => picker.evaluate(node => {
    const value = node.parentElement!.querySelector('[data-recued-recipe-editor-field]')!.getBoundingClientRect();
    const reference = node.getBoundingClientRect();
    return {
      valueWidth: value.width,
      referenceWidth: reference.width,
      sideBySide: reference.left >= value.right - 1 && reference.top < value.bottom,
    };
  });
  const before = await columns();
  expect(before.sideBySide).toBe(true);
  await input.focus();
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(picker).toBeFocused();
  expect(await columns()).toEqual(before);

  const dialog = page.getByRole('dialog', { name: /^Choose a reference for/ });
  const search = dialog.getByRole('combobox', { name: 'Search references' });
  await picker.press('Enter');
  await expect(search).toBeFocused();
  for (const name of ['Step outputs', 'Recipe variables', 'Trigger']) {
    await expect(dialog.getByRole('group', { name, exact: true })).toBeVisible();
  }
  await search.fill('no-such-reference-xyz');
  await expect(dialog.getByRole('status')).toHaveText('No matching references.');
  await search.press('Enter');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(picker).toBeFocused();
  await expect(input).toHaveValue(originalValue);

  await picker.press('Enter');
  await page.setViewportSize(phone);
  await expect(dialog).toBeHidden();
  const native = step(page, lateStep).locator('[data-recued-recipe-reference="param:field"]');
  await expect(native).toBeFocused();
  await page.setViewportSize({ width: 1120, height: 220 });
  await expect(picker).toBeFocused();

  const results = dialog.getByRole('listbox', { name: 'Matching references' });
  const choices = results.getByRole('option');
  await picker.press('Enter');
  await search.fill(' CLOSED_STATUS ');
  const exact = results.getByRole('option', { name: 'closed_status, Step outputs', exact: true });
  const related = results.getByRole('option', { name: 'non_terminal_closed_status', exact: true });
  const exactId = (await exact.getAttribute('id'))!;
  const relatedId = (await related.getAttribute('id'))!;
  await expect(choices.first()).toHaveAccessibleName('closed_status, Step outputs');
  await expect(exact.getByText('Step outputs', { exact: true })).toBeVisible();
  await expect(exact).toBeInViewport({ ratio: 1 });
  await expect(results.getByRole('option', { name: 'now', exact: true })).toHaveCount(0);

  const scrollPosition = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);
  const editorScroll = await scrollPosition();
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', exactId);
  await search.press('ArrowDown');
  await expect(search).toHaveAttribute('aria-activedescendant', relatedId);
  await expect.poll(() => results.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(related).toBeInViewport({ ratio: 1 });
  await search.press('ArrowUp');
  await expect(search).toHaveAttribute('aria-activedescendant', exactId);
  await expect(exact).toBeInViewport({ ratio: 1 });
  await search.press('ArrowDown');
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
  await expect.poll(scrollPosition).toBe(editorScroll);
  await expect(input).toHaveValue(originalValue);
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(input).toHaveValue('{{step.non_terminal_closed_status}}');
  await expectStepJumpFieldVisible(input);

  await picker.press('Enter');
  await search.fill(' {{STEP.CLOSED_STATUS}} ');
  await expect(dialog.getByRole('status')).toHaveText('1 matching reference');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(input).toHaveValue('{{step.closed_status}}');
  await expectStepJumpFieldVisible(input);
  await expect(amount).toHaveValue('-');
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
});

test('reference search requires a choice when a step and variable share an exact name', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await open(page);

  const settings = page.locator('[data-recued-recipe-settings]');
  await settings.locator(':scope > summary').press('Enter');
  await settings.getByRole('textbox', { name: 'New input name', exact: true }).fill('read');
  await settings.getByRole('button', { name: 'Add input', exact: true }).press('Enter');

  const value = field(page, 'filter', 'param:field');
  await value.locator('..').getByRole('button', { name: /^Point at something else/ }).press('Enter');
  const dialog = page.getByRole('dialog', { name: /^Choose a reference for/ });
  const search = dialog.getByRole('combobox', { name: 'Search references' });
  await search.fill('read');
  const options = dialog.getByRole('option');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAccessibleName('read, Step outputs');
  await expect(options.last()).toHaveAccessibleName('read, Recipe variables');
  await search.press('Enter');
  await expect(search).toBeFocused();
  await expect(value).toHaveValue('amount');

  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(value).toHaveValue('{{config.read}}');
  await expectStepJumpFieldVisible(value);
});

test('unfinished JSON survives repaint and validation links focus the exact field', async ({ page }) => {
  await open(page);
  const array = field(page, 'filter', 'param:array');
  await array.fill('[1,');
  await page.locator('[data-recued-recipe-editor-validate]').click();
  await expect(array).toHaveValue('[1,');
  await expect(array).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Fix steps[1].array', exact: true }).click();
  await expect(array).toBeFocused();
  expect(await page.evaluate(() => window.__harness.recipeValidateCalls)).toBe(0);
  await array.fill('[{"amount":12}]');
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps[1]))
    .toMatchObject({ array: [{ amount: 12 }] });
});

test('outline search opens a collapsed match and focuses its step', async ({ page }) => {
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);
  const last = await page.locator('[data-recued-recipe-editor-step]').last().getAttribute('data-recued-recipe-editor-step');
  await expect(page.locator('[data-recued-recipe-editor-step][open]')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search the steps' }).fill(last!);
  await page.locator(`[data-recued-recipe-outline-step="${last}"]`).click();
  await expect(step(page, last!)).toHaveAttribute('open', '');
  await expect(field(page, last!, 'step_id')).toBeFocused();
});

const expectStepJumpFieldVisible = async (target: Locator): Promise<void> => {
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
  await expect.poll(() => target.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 1));
  })).toBe(true);
};

test('short desktop outline jumps keep the focused step ID visible', async ({ page }) => {
  // Match the space available below the full app's navigation.
  await page.setViewportSize({ width: 1120, height: 160 });
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const id = 'should_notify_page_terminal_batch_context_envelopes';
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const search = outline.getByRole('searchbox', { name: 'Search the steps' });
  const result = outline.locator(`[data-recued-recipe-outline-step="${id}"]`);
  await search.fill(id);
  await search.press('Enter');

  await expect(step(page, id)).toHaveAttribute('open', '');
  await expectStepJumpFieldVisible(field(page, id, 'step_id'));
  await expect(search).toHaveValue(id);
  await expect(result).toHaveAttribute('aria-current', 'step');
});

test('short desktop Find step keeps the outline search reachable between jumps', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 320 });
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const outlineSearch = outline.getByRole('searchbox', { name: 'Search the steps' });
  const trigger = page.getByRole('region', { name: 'Recipe editor buttons' })
    .getByRole('button', { name: 'Find step', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Find step', exact: true });
  const search = dialog.getByRole('combobox', { name: 'Search the steps' });
  const first = 'refreshed_batch_rows';
  const second = 'should_notify_page_terminal_batch_context_envelopes';
  const workspace = page.locator('[data-recued-webclient-content]');
  const scrollPosition = () => workspace.evaluate(node => Math.round(node.scrollTop));

  await outlineSearch.fill(first);
  await outlineSearch.press('Enter');
  await expectStepJumpFieldVisible(field(page, first, 'step_id'));
  await expect(outlineSearch).not.toBeInViewport();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  const deepScroll = await scrollPosition();

  await trigger.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue(first);
  await expect(dialog.locator('[aria-current="step"]')).toHaveAttribute('data-recued-recipe-outline-step', first);
  await expect.poll(scrollPosition).toBe(deepScroll);
  await search.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(scrollPosition).toBe(deepScroll);

  await trigger.click();
  await search.fill(second);
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expectStepJumpFieldVisible(field(page, second, 'step_id'));
  await expect(outlineSearch).toHaveValue(second);
  await expect(outline.locator('[aria-current="step"]')).toHaveAttribute('data-recued-recipe-outline-step', second);

  await trigger.click();
  await expect(search).toHaveValue(second);
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeHidden();
  await expect(outlineSearch).toBeFocused();
  await expect(outlineSearch).toBeInViewport({ ratio: 1 });
});

test('short desktop Find step arrow keys reveal the highlighted result without leaving search', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 220 });
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  await page.getByRole('region', { name: 'Recipe editor buttons' })
    .getByRole('button', { name: 'Find step', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Find step', exact: true });
  const search = dialog.getByRole('combobox', { name: 'Search the steps' });
  const results = dialog.getByRole('listbox', { name: 'Matching steps' });
  const first = results.getByRole('option').and(results.locator('[data-recued-recipe-outline-step="batch_context_envelopes"]'));
  const second = results.getByRole('option').and(results.locator('[data-recued-recipe-outline-step="batch_contexts"]'));
  const highlightedStep = () => search.evaluate(input =>
    document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.getAttribute('data-recued-recipe-outline-step'));
  const scrollPosition = () => page.locator('[data-recued-webclient-content]').evaluate(node => node.scrollTop);

  await search.fill('batch_context_envelopes');
  const editorScroll = await scrollPosition();
  await expect(second).not.toBeInViewport({ ratio: 1 });
  await search.dispatchEvent('keydown', { key: 'ArrowDown', isComposing: true });
  await expect(search).not.toHaveAttribute('aria-activedescendant', /.+/);
  await search.press('ArrowDown');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await search.press('ArrowDown');
  await expect(second).toHaveAttribute('aria-selected', 'true');
  await expect.poll(highlightedStep).toBe('batch_contexts');
  await expect(search).toBeFocused();
  await expect(second).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
  await expect.poll(scrollPosition).toBe(editorScroll);
  await search.press('ArrowUp');
  await expect.poll(highlightedStep).toBe('batch_context_envelopes');
  await expect(first).toBeInViewport({ ratio: 1 });

  await search.fill('no-matching-step-xyz');
  await expect(search).toHaveAttribute('aria-expanded', 'false');
  await expect(search).not.toHaveAttribute('aria-activedescendant', /.+/);
  await search.press('Enter');
  await expect(search).toBeFocused();

  await search.fill('batch_context_envelopes');
  await search.press('ArrowDown');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expectStepJumpFieldVisible(field(page, 'batch_contexts', 'step_id'));
});

test('desktop step searches put exact IDs first and Enter opens the matching step', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const id = 'should_notify';
  const query = '  SHOULD_NOTIFY  ';
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const outlineSearch = outline.getByRole('searchbox', { name: 'Search the steps' });
  const results = (scope: Locator) => scope.locator('[data-recued-recipe-outline-step]');
  const resultIds = (scope: Locator) => results(scope).evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-recued-recipe-outline-step')));
  const exactId = field(page, id, 'step_id');

  await outlineSearch.fill(query);
  await expect(results(outline).first()).toHaveAttribute('data-recued-recipe-outline-step', id);
  const desktopOrder = await resultIds(outline);
  expect(desktopOrder).toContain('notify_owner');
  await outlineSearch.press('Enter');
  await expectStepJumpFieldVisible(exactId);

  await page.setViewportSize({ width: 1280, height: 320 });
  await page.getByRole('region', { name: 'Recipe editor buttons' })
    .getByRole('button', { name: 'Find step', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Find step', exact: true });
  const search = dialog.getByRole('combobox', { name: 'Search the steps' });
  await expect(search).toHaveValue(query);
  expect(await resultIds(dialog)).toEqual(desktopOrder);
  await search.press('Enter');
  await expect(dialog).toBeHidden();
  await expectStepJumpFieldVisible(exactId);

  const related = outline.locator('[data-recued-recipe-outline-step="should_notify_resolved"]');
  await related.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(related).toBeFocused();
  await expect(results(outline).first()).toHaveAttribute('data-recued-recipe-outline-step', 'should_notify_resolved');
  expect((await resultIds(outline)).filter(result => result !== id)).toEqual(desktopOrder.slice(1));
});

test('short desktop validation Fix keeps the focused step argument visible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 220 });
  const path = 'steps[43].args.cloud_id';
  await page.goto(url.replace('fixture=editor', 'fixture=largest') + '&validation_path=' + encodeURIComponent(path));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  await page.locator('[data-recued-recipe-editor-validate]').press('Enter');
  const report = page.getByRole('region', { name: 'Validation issues' });
  await report.getByRole('button', { name: `Fix ${path}`, exact: true }).press('Enter');

  const target = field(page, 'comments_raw', 'arg:cloud_id');
  await expect(step(page, 'comments_raw')).toHaveAttribute('open', '');
  await expect(target).toHaveAttribute('aria-invalid', 'true');
  await expectStepJumpFieldVisible(target);
});

test('desktop validation keeps the report and Fix links reachable through editing and resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const short = { width: 1120, height: 220 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await page.goto(url.replace('fixture=editor', 'fixture=largest') + '&validation=report');
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const validate = page.locator('[data-recued-recipe-editor-validate]');
  const report = page.getByRole('region', { name: 'Validation issues' });
  const more = report.locator('summary');
  const compactToggle = report.getByRole('button', { name: /^(Show 10 more issues|Hide 10 issues)$/ });
  const links = report.getByRole('button', { name: /^Fix / });
  const deepFix = report.getByRole('button', { name: 'Fix steps[149].id', exact: true });
  const topbar = page.locator('.recipe-editor-topbar');
  const viewIssues = topbar.getByRole('button', { name: 'View issues', exact: true });
  await expect(viewIssues).toHaveCount(0);
  await validate.press('Enter');
  await expect(validate).toBeFocused();
  await expect(report.getByText('9 errors · 3 warnings', { exact: true })).toBeVisible();
  await expect(more).toContainText('Show 10 more issues');
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAccessibleName('Fix steps[7].id');
  await expect(links.last()).toHaveAccessibleName('Fix steps[13].id');

  await viewIssues.press('Enter');
  await expect(report).toBeFocused();
  await expect(links).toHaveCount(2);
  await more.press('Enter');
  await expect(more).toBeFocused();
  await expect(links).toHaveCount(12);
  await deepFix.focus();
  await page.setViewportSize(phone);
  await expect(deepFix).toBeFocused();
  await expect(deepFix).toBeInViewport({ ratio: 1 });
  await expect(more).toHaveCount(0);
  await expect(links).toHaveCount(12);
  await expect(links.first()).toHaveAccessibleName('Fix steps[3].id');

  await page.setViewportSize(desktop);
  await expect(more).toContainText('Hide 10 issues');
  await expect(deepFix).toBeFocused();
  await deepFix.press('Enter');
  const id = field(page, 'should_notify_page_terminal_batch_context_envelopes', 'step_id');
  await expect(id).toBeFocused();
  await expect(id).toHaveAttribute('aria-invalid', 'true');
  await expect(id.locator('..').getByText('Use a unique identifier for this step.', { exact: true })).toBeVisible();
  await expect(links.first()).not.toBeInViewport();
  await page.setViewportSize(short);
  await expect(viewIssues).toBeInViewport({ ratio: 1 });
  await viewIssues.press('Enter');
  await expect(report).toBeFocused();
  const expectReportControlReachable = async (control: Locator): Promise<void> => {
    await expect(control).toBeInViewport({ ratio: 1 });
    await expect.poll(() => control.evaluate(node => {
      const { left, width, top, bottom } = node.getBoundingClientRect();
      return [top + 1, bottom - 1].every(y => node.contains(document.elementFromPoint(left + width / 2, y)));
    })).toBe(true);
  };
  await expect(compactToggle).toHaveAttribute('aria-expanded', 'true');
  await expectReportControlReachable(compactToggle);
  await expectReportControlReachable(links.first());
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(compactToggle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(compactToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(links).toHaveCount(2);
  await page.keyboard.press('Enter');
  await expect(compactToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(links).toHaveCount(12);
  await page.setViewportSize(desktop);
  await expect(more).toBeFocused();
  await page.setViewportSize(short);
  await expect(compactToggle).toBeFocused();
  await expectReportControlReachable(compactToggle);
  await page.keyboard.press(nextControl);
  await expect(links.first()).toBeFocused();
  await expectReportControlReachable(links.first());
  await page.keyboard.press(nextControl);
  await expect(links.nth(1)).toBeFocused();
  await expectReportControlReachable(links.nth(1));
  await page.keyboard.press('Enter');
  await expectStepJumpFieldVisible(field(page, 'candidate_count', 'step_id'));
  expect(await page.evaluate(() => window.__harness.recipeValidateCalls)).toBe(1);

  await viewIssues.focus();
  await page.setViewportSize(phone);
  await expect(topbar.locator('[data-recued-recipe-editor-status]')).toBeFocused();
  await expect(viewIssues).toBeHidden();
  await page.setViewportSize(short);
  await compactToggle.focus();
  await page.setViewportSize(phone);
  await expect(report).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(more).toContainText('Hide 10 issues');
  await validate.press('Enter');
  await expect(more).toContainText('Show 10 more issues');
  await expect(links).toHaveCount(2);
  await page.getByRole('textbox', { name: 'Recipe name', exact: true }).fill('New draft name');
  await expect(viewIssues).toHaveCount(0);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
});

test('desktop Steps controls stay reachable without covering the focused step', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const section = page.locator('.recipe-editor-section--steps');
  const toolbar = section.locator(':scope > .recipe-editor-section-header');
  const add = toolbar.getByRole('button', { name: 'Add step', exact: true });
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const search = outline.getByRole('searchbox', { name: 'Search the steps' });
  const deepStep = 'should_notify_page_terminal_batch_context_envelopes';
  const id = field(page, deepStep, 'step_id');
  const summary = step(page, deepStep).locator(':scope > summary');
  const reachable = (control: Locator) => control.evaluate(node => {
    const { left, top, width, height, bottom } = node.getBoundingClientRect();
    const workspace = node.closest('[data-recued-webclient-content]')!.getBoundingClientRect();
    return top >= workspace.top && bottom <= workspace.bottom
      && node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });

  await search.fill(deepStep);
  await search.press('Enter');
  await expect(id).toBeFocused();
  await expect.poll(() => reachable(add)).toBe(true);
  await expect.poll(() => reachable(id)).toBe(true);

  // The preceding control can be inside the viewport and still sit behind
  // the pinned row. A backward Tab must bring it below the row.
  await summary.evaluate(node => {
    const workspace = node.closest('[data-recued-webclient-content]')!;
    const bar = node.closest('.recipe-editor-section--steps')!.querySelector('.recipe-editor-section-header')!;
    workspace.scrollTop += node.getBoundingClientRect().top - bar.getBoundingClientRect().top;
  });
  const previous = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await page.keyboard.press(previous);
  await expect(summary).toBeFocused();
  await expect.poll(() => summary.evaluate(node => {
    const bar = node.closest('.recipe-editor-section--steps')!.querySelector('.recipe-editor-section-header')!;
    return node.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom;
  })).toBe(true);

  const kind = toolbar.getByRole('combobox', { name: 'Step kind' });
  await kind.selectOption('op');
  const name = toolbar.getByRole('textbox', { name: 'Step name' });
  await name.fill('core.data.record.get');
  await name.evaluate((node: HTMLInputElement) => node.setSelectionRange(5, 16, 'backward'));
  await page.setViewportSize({ width: 1280, height: 520 });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('core.data.record.get');
  expect(await name.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd, node.selectionDirection]))
    .toEqual([5, 16, 'backward']);
  await expect.poll(() => reachable(name)).toBe(true);

  await page.setViewportSize(desktop);
  await search.press('Enter');
  await expect(id).toBeFocused();
  const rows = section.locator(':scope > [data-recued-recipe-editor-step]');
  const count = await rows.count();
  await expect.poll(() => reachable(add)).toBe(true);
  await add.press('Enter');
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.last()).toContainText('core.data.record.get');
  const newId = rows.last().locator('[data-recued-recipe-editor-field="step_id"]');
  await expect(newId).toBeFocused();
  await expect.poll(() => reachable(newId)).toBe(true);

  await outline.getByRole('button', { name: 'Sample test', exact: true }).press('Enter');
  await expect(page.locator('[data-recued-recipe-test] > summary')).toBeFocused();
  await expect.poll(() => add.evaluate(node => {
    const topbar = node.closest('[data-recued-recipe-editor-route]')!.querySelector('.recipe-editor-topbar')!;
    return node.getBoundingClientRect().bottom <= topbar.getBoundingClientRect().bottom;
  })).toBe(true);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
});

test('short desktop Steps reveal keyboard focus below the Recipe header', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 220 });
  await page.goto(url.replace('fixture=editor', 'fixture=largest'));
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const stepId = 'refresh_active_watch';
  const header = page.getByRole('region', { name: 'Recipe editor buttons' });
  await header.getByRole('button', { name: 'Find step', exact: true }).click();
  const search = page.getByRole('dialog', { name: 'Find step', exact: true })
    .getByRole('combobox', { name: 'Search the steps' });
  await search.fill(stepId);
  await search.press('Enter');

  const op = field(page, stepId, 'op');
  const forEach = field(page, stepId, 'foreach');
  const reachable = (control: Locator) => control.evaluate(node => {
    const { left, width, top, bottom } = node.getBoundingClientRect();
    return [top + 1, bottom - 1].every(y => document.elementFromPoint(left + width / 2, y) === node);
  });

  await forEach.focus();
  // Both inputs are in the viewport, with Op directly behind the sticky header.
  await op.evaluate(node => {
    const workspace = node.closest('[data-recued-webclient-content]')!;
    const topbar = node.closest('[data-recued-recipe-editor-route]')!.querySelector('.recipe-editor-topbar')!;
    workspace.scrollTop += node.getBoundingClientRect().bottom - topbar.getBoundingClientRect().bottom + 5;
  });
  await expect(op).toBeInViewport({ ratio: 1 });
  await expect.poll(() => reachable(op)).toBe(false);
  await expect.poll(() => reachable(forEach)).toBe(true);

  await page.keyboard.press('Shift+Tab');
  await expect(op).toBeFocused();
  await expect.poll(() => reachable(op)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(forEach).toBeFocused();
  await expect.poll(() => reachable(forEach)).toBe(true);
});

test('outline supports search clearing, Enter navigation, and section shortcuts', async ({ page }) => {
  await open(page);
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const search = outline.getByRole('searchbox', { name: 'Search the steps' });
  await search.fill('no-match-xyz');
  await expect(outline).toContainText('No steps match');
  await search.press('Escape');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await expect(outline.locator('[data-recued-recipe-outline-step]')).toHaveCount(3);
  await search.fill('count');
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(search).toBeFocused();
  await search.press('Enter');
  await expect(field(page, 'count', 'step_id')).toBeFocused();
  await expect(outline.locator('[data-recued-recipe-outline-step="count"]')).toHaveAttribute('aria-current', 'step');
  await outline.getByRole('button', { name: 'Clear the step search' }).click();
  await expect(search).toBeFocused();
  await outline.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('[data-recued-recipe-settings] > summary')).toBeFocused();
  await expect(page.locator('[data-recued-recipe-settings]')).toHaveAttribute('open', '');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
});

test('desktop outline shortcuts reveal the focused heading below the sticky header', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${url.replace('fixture=editor', 'fixture=largest')}&validation=long`);
  await page.waitForFunction(() => window.__harness?.mounted === true);

  const workspace = page.locator('[data-recued-webclient-content]');
  const topbar = workspace.locator('.recipe-editor-topbar');
  const outline = workspace.getByRole('navigation', { name: 'The steps in this Recipe' });
  const reveal = async (shortcut: string, section: string): Promise<void> => {
    await workspace.evaluate(node => { node.scrollTop = 950; });
    await outline.getByRole('button', { name: shortcut, exact: true }).press('Enter');
    const heading = workspace.locator(section).locator('summary, h2').first();
    await expect(heading).toBeFocused();
    await expect.poll(() => heading.evaluate(node => {
      const { left, top, width, height, bottom } = node.getBoundingClientRect();
      const header = node.closest('[data-recued-recipe-editor-route]')!
        .querySelector('.recipe-editor-topbar')!.getBoundingClientRect();
      const visible = node.closest('[data-recued-webclient-content]')!.getBoundingClientRect();
      return top >= header.bottom && bottom <= visible.bottom
        && node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    })).toBe(true);
  };

  const settings = '[data-recued-recipe-settings]';
  const sample = '[data-recued-recipe-test]';
  await reveal('Settings', settings);
  await expect(workspace.locator(settings)).toHaveAttribute('open', '');
  await reveal('Runs when', '[data-recued-recipe-editor-triggers]');
  await reveal('Connections', '[data-recued-recipe-editor-bindings]');
  await reveal('Sample test', sample);
  await expect(workspace.locator(sample)).toHaveAttribute('open', '');

  const height = await topbar.evaluate(node => node.getBoundingClientRect().height);
  await workspace.locator('[data-recued-recipe-editor-validate]').press('Enter');
  await expect(topbar.locator(':scope > .recipe-editor-statusbar [data-recued-recipe-editor-status]'))
    .toHaveText('Check failed: 1 issue');
  await expect(workspace.locator('[data-recued-recipe-editor-issue]')).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => topbar.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(height);
  await page.setViewportSize({ width: 1101, height: 620 });
  await reveal('Settings', settings);
  await reveal('Sample test', sample);
});

test('phone outline stays collapsed across edits and opens the sample panel by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const disclosure = page.locator('[data-recued-recipe-outline]');
  await expect(disclosure).not.toHaveAttribute('open');
  await disclosure.locator('summary').press('Enter');
  await expect(disclosure).toHaveAttribute('open', '');
  await disclosure.locator('summary').press('Enter');
  await page.locator('[data-recued-recipe-duplicate="filter"]').click();
  await expect(disclosure).not.toHaveAttribute('open');
  await disclosure.locator('summary').press('Enter');
  await disclosure.getByRole('button', { name: 'Sample test', exact: true }).press('Enter');
  await expect(page.locator('[data-recued-recipe-test]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-recued-recipe-test] > summary')).toBeFocused();
  await page.setViewportSize({ width: 280, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(280);
});

test('duplicate, undo, redo and deletion preserve the recipe through save', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-recipe-duplicate="filter"]').click();
  await expect(step(page, 'filter_copy')).toHaveCount(1);
  await page.locator('[data-recued-recipe-undo]').click();
  await expect(step(page, 'filter_copy')).toHaveCount(0);
  await page.locator('[data-recued-recipe-redo]').click();
  await expect(step(page, 'filter_copy')).toHaveCount(1);
  await step(page, 'filter_copy').locator('[data-recued-recipe-editor-remove]').click();
  await page.keyboard.press('Control+z');
  await expect(step(page, 'filter_copy')).toHaveCount(1);
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps.map(item => item.id)))
    .toEqual(['read', 'filter', 'filter_copy', 'count']);
});

test('settings author variables, output and automatic runs through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await open(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  const settings = page.locator('[data-recued-recipe-settings]');
  const automaticRuns = settings.locator('[data-recued-recipe-auto-run]');
  const threshold = settings.locator('[data-recued-recipe-editor-field="variables.threshold"]');
  const precedesThreshold = (control: Locator) => control.evaluate(node => {
    const input = node.closest('[data-recued-recipe-settings]')!
      .querySelector('[data-recued-recipe-editor-field="variables.threshold"]')!;
    return Boolean(node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  await expect.poll(() => precedesThreshold(automaticRuns)).toBe(true);
  await expect(automaticRuns).toBeInViewport();

  await threshold.fill('20');
  const inputName = settings.getByRole('textbox', { name: 'New input name', exact: true });
  const addInput = settings.getByRole('button', { name: 'Add input', exact: true });
  await expect.poll(() => precedesThreshold(inputName)).toBe(true);
  await inputName.fill('bad name');
  await addInput.press('Enter');
  const error = settings.getByText('Use letters, numbers and underscores. Start with a letter.', { exact: true });
  await expect(error).toBeVisible();
  await inputName.fill('label');
  await inputName.evaluate(node => (node as HTMLInputElement).setSelectionRange(1, 4, 'backward'));
  for (const [viewport, beforeInputs] of [[phone, false], [desktop, true]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(() => precedesThreshold(inputName)).toBe(beforeInputs);
    await expect(inputName).toBeFocused();
    await expect(inputName).toHaveValue('label');
    await expect(inputName).toBeInViewport();
    await expect(error).toBeVisible();
    const selection = await inputName.evaluate(node => {
      const input = node as HTMLInputElement;
      return [input.selectionStart, input.selectionEnd, input.selectionDirection];
    });
    expect(selection).toEqual([1, 4, 'backward']);
  }
  await page.keyboard.press(nextControl);
  await expect(addInput).toBeFocused();
  await page.keyboard.press('Enter');
  const label = settings.locator('[data-recued-recipe-editor-field="variables.label"]');
  await expect(label).toBeFocused();
  await expect(error).toHaveCount(0);
  await label.fill('"Total"');
  await settings.locator('[data-recued-recipe-editor-field="ttl"]').focus();
  await page.keyboard.press(nextControl);
  await expect(automaticRuns).toBeFocused();
  await page.keyboard.press('Space');
  const interval = settings.locator('[data-recued-recipe-editor-field="auto_run.interval_ms"]');
  await expect(automaticRuns).toBeChecked();
  await expect(automaticRuns).toBeFocused();
  await page.keyboard.press(nextControl);
  await expect(interval).toBeFocused();
  await interval.fill('120000');
  for (const [viewport, beforeInputs] of [[phone, false], [desktop, true]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(() => precedesThreshold(automaticRuns)).toBe(beforeInputs);
    await expect(automaticRuns).toBeChecked();
    await expect(interval).toBeFocused();
    await expect(interval).toHaveValue('120000');
    await expect(interval).toBeInViewport();
  }
  await page.locator('[data-recued-recipe-editor-field="output"]').fill('{"render":[{"type":"text","source":"step.count"}]}');
  await save(page);
  const saved = await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1));
  expect(saved?.variables).toEqual({ threshold: 20, label: 'Total' });
  // D-319 — `default_enabled` is retired: nothing starts at install, so the
  // editor no longer writes it.
  expect(saved?.auto_run).toEqual({ interval_ms: 120000 });
  expect(saved?.output).toEqual({ render: [{ type: 'text', source: 'step.count' }] });
});

test('desktop Recipe input selection keeps unfinished edits and reveals the input that needs fixing', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await open(page, '&validation_path=variables.threshold.default');
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter');
  const settings = page.locator('[data-recued-recipe-settings]');
  const picker = settings.getByRole('combobox', { name: 'Input to edit' });
  const threshold = settings.getByRole('textbox', { name: 'threshold', exact: true });
  const label = settings.getByRole('textbox', { name: 'label', exact: true });
  const saveButton = page.locator('[data-recued-recipe-editor-save]');

  await settings.getByRole('textbox', { name: 'New input name' }).fill('label');
  await settings.getByRole('button', { name: 'Add input', exact: true }).press('Enter');
  await expect(picker).toHaveValue('label');
  await expect(label).toBeFocused();
  await picker.selectOption('threshold');
  await threshold.fill('{');
  await expect(picker.locator('option[value="threshold"]')).toHaveText('Error in threshold');
  await picker.selectOption('label');
  await expect(threshold).toBeHidden();
  await label.fill('"Total"');
  await expect(picker.locator('option[value="threshold"]')).toHaveText('Error in threshold');

  await saveButton.press('Enter');
  await expect(picker).toHaveValue('label');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies)).toEqual([]);
  await page.getByRole('button', { name: 'Fix variables.threshold', exact: true }).press('Enter');
  await expect(picker).toHaveValue('threshold');
  await expect(threshold).toBeFocused();
  await expect(threshold).toHaveValue('{');
  await expect(threshold).toHaveAttribute('aria-invalid', 'true');

  await picker.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(picker).toBeHidden();
  await expect(threshold).toBeFocused();
  await expect(label).toBeVisible();
  await label.focus();
  await label.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(1, 5, 'backward'));
  await page.setViewportSize(desktop);
  await expect(picker).toHaveValue('label');
  await expect(label).toBeFocused();
  expect(await label.evaluate((input: HTMLTextAreaElement) => [
    input.selectionStart, input.selectionEnd, input.selectionDirection,
  ])).toEqual([1, 5, 'backward']);

  await picker.selectOption('threshold');
  await threshold.fill('25');
  await expect(picker.locator('option[value="threshold"]')).toHaveText('threshold');
  await picker.selectOption('label');
  await page.locator('[data-recued-recipe-editor-validate]').press('Enter');
  await expect(picker.locator('option[value="threshold"]')).toHaveText('Error in threshold');
  await page.getByRole('button', { name: 'Fix variables.threshold.default', exact: true }).press('Enter');
  await expect(threshold).toBeFocused();
  await threshold.fill('26');
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.map(body => body.variables)))
    .toEqual([{ threshold: 26, label: 'Total' }]);

  await settings.getByRole('button', { name: 'Remove variable threshold', exact: true }).press('Enter');
  await expect(picker).toBeHidden();
  await expect(label).toBeFocused();
  await expect(label).toHaveValue('"Total"');
});

test('pack dependencies keep their draft, selection and validation through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  await open(page, '&validation_path=depends_on');
  const packs = page.getByRole('textbox', { name: 'Packs it needs', exact: true });
  const newConnection = page.getByRole('textbox', { name: 'New connection input', exact: true });
  const dependencies = ['recued-core.calendar', 'recued-core.mail', 'recued-core.documents'];
  const text = dependencies.join(', ');
  await packs.fill(dependencies.join(',\n '));
  await expect(packs).toHaveValue(text);
  await page.locator('[data-recued-recipe-editor-validate]').press('Enter');
  await page.getByRole('button', { name: 'Fix depends_on', exact: true }).press('Enter');
  await expect(packs).toBeFocused();
  await expect(packs).toHaveAttribute('aria-invalid', 'true');
  await packs.evaluate((field: HTMLInputElement | HTMLTextAreaElement) => field.setSelectionRange(3, 19, 'backward'));

  for (const [viewport, packsFirst] of [[phone, false], [desktop, true]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(() => packs.evaluate(field => {
      const connection = field.closest('[data-recued-recipe-editor-bindings]')!
        .querySelector('[data-recued-recipe-editor-conn-var-name]')!;
      return Boolean(field.compareDocumentPosition(connection) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(packsFirst);
    await expect(packs).toBeFocused();
    await expect(packs).toBeInViewport();
    await expect(packs).toHaveValue(text);
    await expect(packs).toHaveAttribute('aria-invalid', 'true');
    expect(await packs.evaluate((field: HTMLInputElement | HTMLTextAreaElement) => [
      field.selectionStart, field.selectionEnd, field.selectionDirection,
    ])).toEqual([3, 19, 'backward']);
  }

  await packs.fill(text + ', recued-core.records');
  await expect(packs).not.toHaveAttribute('aria-invalid', 'true');
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(nextControl);
  await expect(newConnection).toBeFocused();
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.map(body => body.depends_on)))
    .toEqual([[...dependencies, 'recued-core.records']]);
});

test('adding a second connection input preserves its draft and keyboard order through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const phone = { width: 390, height: 844 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await open(page);

  const name = page.getByRole('textbox', { name: 'New connection input', exact: true });
  const kind = page.getByRole('combobox', { name: 'Connection kind', exact: true });
  const add = page.getByRole('button', { name: 'Add connection input', exact: true });
  await name.fill('mail_sender');
  await add.press('Enter');
  await expect(page.locator('[data-recued-recipe-editor-conn-var="mail_sender"]')).toBeVisible();

  await kind.selectOption('mcp');
  await name.fill('review_workspace');
  await name.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 6, 'backward'));
  for (const [viewport, formFirst] of [[desktop, true], [phone, false], [desktop, true]] as const) {
    await page.setViewportSize(viewport);
    await expect.poll(() => name.evaluate(input => {
      const existing = input.closest('[data-recued-recipe-editor-bindings]')!
        .querySelector('[data-recued-recipe-editor-conn-var="mail_sender"]')!;
      return Boolean(input.compareDocumentPosition(existing) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(formFirst);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('review_workspace');
    await expect(kind).toHaveValue('mcp');
    expect(await name.evaluate((input: HTMLInputElement) => [
      input.selectionStart, input.selectionEnd, input.selectionDirection,
    ])).toEqual([1, 6, 'backward']);
  }

  await page.keyboard.press(nextControl);
  await expect(kind).toBeFocused();
  await page.keyboard.press(nextControl);
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-recipe-editor-field="conn_var_label:review_workspace"]')).toBeFocused();
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.variables)).toMatchObject({
    mail_sender: { connection_kind: 'notification' },
    review_workspace: { connection_kind: 'mcp' },
  });
});

test('draft recovery restores incomplete edits after refresh and isolates profiles', async ({ page }) => {
  await open(page, '&recovery&profile=a');
  await field(page, 'filter', 'param:array').fill('[1,');
  await page.waitForFunction(() => Object.keys(sessionStorage).some(key => key.startsWith('recued.kitchen.draft.v1:')));
  await open(page, '&recovery&profile=b');
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(0);
  await open(page, '&recovery&profile=a');
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(1);
  await page.reload();
  await page.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(field(page, 'filter', 'param:array')).toHaveValue('[1,');
  await field(page, 'filter', 'param:array').fill('[]');
  await save(page);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Restore draft', exact: true })).toHaveCount(0);
});

test('sample testing reports real intermediate values, missing mocks, and stale results', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-recipe-test] > summary').click();
  await page.locator('[data-recued-recipe-test-run]').click();
  await expect(page.locator('[data-recued-recipe-test-status]')).toHaveText('Test failed');
  await page.locator('[data-recued-recipe-editor-field="test_sample"]').fill(JSON.stringify({
    config: { threshold: 10 }, mocks: { read: { result: [{ amount: 5 }, { amount: 20 }] } },
  }));
  await page.locator('[data-recued-recipe-test-run]').click();
  await expect(page.locator('[data-recued-recipe-test-status]')).toHaveText('Test passed');
  await expect(page.locator('[data-recued-recipe-test-status]')).toHaveAttribute('data-state', 'passed');
  await expect(page.locator('.recipe-editor-test-totals')).toHaveText('3 passed');
  await page.locator('[data-recued-recipe-test-step="count"]').click();
  await expect(page.locator('[data-recued-recipe-test-step="count"]').locator('..').locator('pre').last()).toHaveText('1');
  await page.locator('[data-recued-recipe-test-step="count"]').locator('..').getByRole('button', { name: 'Go to step' }).click();
  await expect(field(page, 'count', 'step_id')).toBeFocused();
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
  await field(page, 'filter', 'param:value').fill('25');
  await page.locator('[data-recued-recipe-editor-validate]').click();
  await expect(page.locator('[data-recued-recipe-test-status]')).toContainText('recipe changed');
  await expect(page.locator('[data-recued-recipe-test-status]')).toHaveAttribute('data-state', 'stale');
});

test('desktop Pack searches filter rows and lead to the Add actions', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const nextControl = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_ORIGIN}/kitchen-harness.html?surface=pack&fixture=largest`);
  await page.waitForFunction(() => window.__harness?.mounted === true);
  await page.locator('[data-recued-ingredient-builder-section-nav="operations"]').click();
  const operationSearch = page.getByRole('searchbox', { name: 'Search the operations' });
  const addOperation = page.getByRole('button', { name: 'Add operation', exact: true });
  await operationSearch.fill('no-such-operation-xyz');
  await expect(page.locator('[data-recued-ingredient-operation-row]:visible')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear the operation search' }).click();
  await expect(operationSearch).toBeFocused();
  expect(await page.locator('[data-recued-ingredient-operation-row]:visible').count()).toBeGreaterThan(0);
  await page.keyboard.press(nextControl);
  await expect(addOperation).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(addOperation).toBeFocused();
  await page.setViewportSize(desktop);

  await page.locator('[data-recued-ingredient-builder-section-nav="data"]').click();
  const fieldSearch = page.getByRole('searchbox', { name: 'Search the data fields' });
  await fieldSearch.fill('no-such-field-xyz');
  await expect(page.locator('[data-recued-ingredient-entity-field-row]:visible')).toHaveCount(0);
  await fieldSearch.press('Escape');
  await expect(fieldSearch).toHaveValue('');
  expect(await page.locator('[data-recued-ingredient-entity-field-row]:visible').count()).toBeGreaterThan(0);
  await page.keyboard.press(nextControl);
  await expect(page.getByRole('button', { name: 'Add field', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__harness.packSaveBodies)).toHaveLength(0);
});

test('automatic trigger steps can be added and saved from the workbench', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-recipe-settings] > summary').click();
  await page.locator('[data-recued-recipe-auto-run]').check();
  await page.locator('[data-recued-recipe-trigger-add-name]').selectOption('coalesce');
  await page.locator('[data-recued-recipe-trigger-add]').click();
  await field(page, 'coalesce', 'param:values').fill('[{"should_run":true,"reason":"sample"}]');
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.trigger_steps))
    .toEqual([{ id: 'coalesce', transform: 'coalesce', values: [{ should_run: true, reason: 'sample' }] }]);
  await page.locator('[data-recued-recipe-trigger-add-kind]').selectOption('op');
  await page.locator('[data-recued-recipe-trigger-add-name]').fill('core.records.list');
  await page.locator('[data-recued-recipe-trigger-add]').click();
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.trigger_steps?.at(-1)))
    .toMatchObject({ id: 'list', op: 'core.records.list' });
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps.map(item => item.id)))
    .toEqual(['read', 'filter', 'count']);
});

test('removing unfinished settings clears hidden errors and undo restores their drafts', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-recipe-settings] > summary').click();
  const threshold = page.locator('[data-recued-recipe-editor-field="variables.threshold"]');
  await threshold.fill('{');
  await page.getByRole('button', { name: 'Remove variable threshold', exact: true }).click();
  await page.locator('[data-recued-recipe-undo]').click();
  await expect(threshold).toHaveValue('{');
  await page.locator('[data-recued-recipe-redo]').click();
  await page.locator('[data-recued-recipe-auto-run]').check();
  await page.locator('[data-recued-recipe-editor-field="auto_run.interval_ms"]').fill('');
  await page.locator('[data-recued-recipe-auto-run]').uncheck();
  await save(page);
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.variables)).toEqual({});
});

test('undo in sample text does not undo recipe edits', async ({ page }) => {
  await open(page);
  await page.locator('[data-recued-recipe-duplicate="filter"]').click();
  await page.locator('[data-recued-recipe-test] > summary').click();
  const sample = page.locator('[data-recued-recipe-editor-field="test_sample"]');
  await sample.fill('{"config":{}}');
  await page.keyboard.press('Control+z');
  await expect(step(page, 'filter_copy')).toHaveCount(1);
});

test('settings, value editors and test results stay usable on narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 900 });
  await open(page);
  await page.locator('[data-recued-recipe-settings] > summary').click();
  await page.locator('[data-recued-recipe-test] > summary').click();
  await page.locator('[data-recued-recipe-test-run]').click();
  await expect(page.locator('[data-recued-recipe-test-status]')).toHaveText('Test failed');
  await page.locator('[data-recued-recipe-test-step="read"]').click();
  const widths = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(widths.width).toBeLessThanOrEqual(widths.viewport);
  await page.screenshot({ path: test.info().outputPath('kitchen-workbench-phone.png'), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: test.info().outputPath('kitchen-workbench-desktop.png') });
});
