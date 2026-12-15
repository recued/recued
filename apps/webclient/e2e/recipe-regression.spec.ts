import { expect,test,type Locator,type Page } from '@playwright/test';
import type { RecipeRegressionSuite } from '@recued/contracts';
const open = async (page: Page,scenario = '1') => {
  await page.goto(`/kitchen-harness.html?surface=recipe&fixture=regression&regression=${scenario}`);
  const panel = page.locator('[data-recipe-regression]'); await panel.locator('summary').first().click();
  await expect(panel.locator('[data-regression-status]')).toContainText('No saved tests yet.'); return panel;
};
const saveCase = async (page: Page) => {
  const panel = page.locator('[data-recipe-regression]');
  await panel.getByRole('textbox',{ name: 'Case name',exact: true }).fill('Empty input');
  await panel.getByRole('button',{ name: 'Add check',exact: true }).click();
  await panel.getByRole('textbox',{ name: 'Expected value (JSON)',exact: true }).fill('0');
  await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
  await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 1.'); return panel;
};
const workingInput = (page: Page) => page.locator('[data-recued-recipe-editor-step="count"] [data-recued-recipe-editor-field="param:input"]');
const evidenceValue = (evidence: Locator, label: 'Expected' | 'Actual') =>
  evidence.getByText(label, { exact: true }).locator('..').locator('code');

test('case switching keeps the editor focused and the draft through responsive layout', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const panel = await open(page);
  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const editor = panel.getByRole('group', { name: 'Edit test case', exact: true });
  const name = editor.getByRole('textbox', { name: 'Case name', exact: true });
  const add = cases.getByRole('button', { name: 'Add case', exact: true });
  const duplicate = panel.getByRole('button', { name: 'Duplicate case', exact: true });
  const firstCase = await name.inputValue();

  await add.press('Enter');
  await add.press('Enter');
  await cases.getByRole('button', { name: 'Case 2', exact: true }).press('Enter');
  await expect(name).toHaveValue('Case 2');
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();

  const draft = 'Calendar invitation with a corrected location';
  await name.fill(draft);
  await name.evaluate(input => (input as HTMLInputElement).setSelectionRange(3, 13, 'backward'));
  const placement = () => cases.evaluate(list => {
    const left = list.getBoundingClientRect();
    const right = list.nextElementSibling!.getBoundingClientRect();
    if (right.top >= left.bottom) return 'stacked';
    if (right.left >= left.right && right.bottom > left.top) return 'beside';
    return 'overlapping';
  });
  await expect.poll(placement).toBe('beside');
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 620 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(placement).toBe(viewport.width === 390 ? 'stacked' : 'beside');
    await expect(name).toHaveValue(draft);
    await expect(name).toBeFocused();
    expect(await name.evaluate(element => {
      const input = element as HTMLInputElement;
      return [input.selectionStart, input.selectionEnd, input.selectionDirection];
    })).toEqual([3, 13, 'backward']);
  }

  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const duplicateInList = () => duplicate.evaluate(button => !!button.closest('[aria-label="Test cases"]'));
  await expect.poll(duplicateInList).toBe(true);
  await add.focus();
  await page.keyboard.press(next);
  await expect(duplicate).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(duplicateInList).toBe(false);
  await expect(duplicate).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect.poll(duplicateInList).toBe(true);
  await expect(duplicate).toBeFocused();
  await page.keyboard.press(next);
  await expect(cases.getByRole('button', { name: firstCase, exact: true })).toBeFocused();
  await cases.getByRole('button', { name: 'Case 3', exact: true }).press('Enter');
  await expect(name).toHaveValue('Case 3');
  const edited = cases.getByRole('button', { name: draft, exact: true });
  await edited.press('Enter');
  await expect(edited).toHaveAttribute('aria-pressed', 'true');
  await expect(name).toHaveValue(draft);
  await expect(name).toBeFocused();
  await duplicate.press('Enter');
  await expect(name).toHaveValue(draft + ' copy');
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport({ ratio: 1 });
});

test('desktop cases and suite actions stay reachable while editing a deep check', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  await page.setViewportSize(desktop);
  const panel = await open(page);
  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const name = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const firstName = await name.inputValue();
  await cases.getByRole('button', { name: 'Add case', exact: true }).press('Enter');
  const addCheck = panel.getByRole('button', { name: 'Add check', exact: true });
  for (let index = 0; index < 4; index++) await addCheck.press('Enter');

  const expected = panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true }).last();
  await expected.fill('314');
  await expected.scrollIntoViewIfNeeded();
  await expect(expected).toBeInViewport();
  const suite = panel.getByRole('group', { name: 'Test suite actions', exact: true });
  const save = panel.getByRole('button', { name: 'Save test version', exact: true });
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  const first = cases.getByRole('button', { name: firstName, exact: true });
  for (const item of [suite, first]) {
    await expect.poll(() => item.evaluate(element => {
      const topbar = document.querySelector('.recipe-editor-topbar')!;
      const rect = element.getBoundingClientRect();
      return rect.top >= topbar.getBoundingClientRect().bottom && rect.bottom <= innerHeight;
    })).toBe(true);
  }
  await expect(suite.getByRole('status')).toContainText('Test edits are unsaved.');
  await expect(run).toBeDisabled();
  await first.press('Enter');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue(firstName);
  await cases.getByRole('button', { name: 'Case 2', exact: true }).press('Enter');
  await expect(name).toBeFocused();
  await expect(expected).toHaveValue('314');

  await save.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(suite).toBeHidden();
  await expect(save).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 0.95 });
  await page.setViewportSize(desktop);
  await expect(suite.getByRole('button', { name: 'Save test version', exact: true })).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(expected).toHaveValue('314');

  await save.press('Enter');
  const status = suite.getByRole('status');
  await expect(status).toContainText('Saved test version 1.');
  await expect(status).toBeFocused();
  await expect(panel.locator('[data-regression-results]')).toHaveCount(0);
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(run).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.locator('[data-regression-result-note]')).toContainText('Test version 1.');
});

test('the desktop case picker distinguishes duplicate names and preserves the draft', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const panel = await open(page);
  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const name = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const addCase = cases.getByRole('button', { name: 'Add case', exact: true });
  await name.fill('Repeated case');
  for (let index = 1; index < 25; index++) await addCase.press('Enter');
  await name.fill('Repeated case');
  const addCheck = panel.getByRole('button', { name: 'Add check', exact: true });
  for (let index = 0; index < 4; index++) await addCheck.press('Enter');

  const expected = panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true }).last();
  await expected.fill('314');
  const picker = cases.getByRole('combobox', { name: 'Test case', exact: true });
  await expect(picker).toBeInViewport({ ratio: 1 });
  await expect(addCase).toBeDisabled();
  const lastId = await picker.inputValue();
  await picker.selectOption({ label: 'Repeated case (case 1)' });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Repeated case');
  await expect(picker).not.toHaveValue(lastId);
  await expect(expected).toHaveCount(0);
  await picker.selectOption({ label: 'Repeated case (case 25)' });
  await expect(name).toBeFocused();
  await expect(picker).toHaveValue(lastId);
  await expect(expected).toHaveValue('314');

  await picker.focus();
  await page.setViewportSize({ ...desktop, height: 1050 });
  await expect(picker).toBeHidden();
  await expect(cases.getByRole('button', { name: 'Repeated case', exact: true, pressed: true })).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(picker).toBeFocused();
  await expect(picker).toHaveValue(lastId);
  await expect(expected).toHaveValue('314');
});

test('desktop check summaries preserve case drafts and focus through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  const panel = await open(page);
  const name = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const add = panel.getByRole('button', { name: 'Add check', exact: true });
  const kind = panel.getByRole('combobox', { name: 'Check type', exact: true });
  await name.fill('Mixed checks');
  await add.press('Enter');
  await kind.selectOption('step_status');
  await add.press('Enter');
  await expect(kind.last()).toBeFocused();
  await panel.getByRole('combobox', { name: 'Value to check', exact: true }).selectOption('input');
  await panel.getByRole('button', { name: 'Duplicate case', exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'Save test version', exact: true }).press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 1.');

  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const original = cases.getByRole('button', { name: 'Mixed checks', exact: true });
  const copy = cases.getByRole('button', { name: 'Mixed checks copy', exact: true });
  await original.press('Enter');

  const first = panel.locator('summary').filter({ hasText: 'Check 1 · count · Step status' });
  const second = panel.locator('summary').filter({ hasText: 'Check 2 · count · input value' });
  const expected = panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await expect(kind).toHaveCount(0);
  await second.press('Enter');
  await expect(second).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(kind).toBeFocused();
  const draft = '{"count":314}';
  await expected.fill(draft);
  await second.press('Enter');
  await expect(expected).toBeHidden();
  await second.press('Enter');
  await expect(expected).toHaveValue(draft);

  await copy.press('Enter');
  await expect(kind).toHaveCount(0);
  await first.press('Enter');
  await expect(kind).toHaveValue('step_status');
  await original.press('Enter');
  await expect(kind).toHaveCount(1);
  await expect(expected).toHaveValue(draft);

  await expected.focus();
  await expected.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(2, 7, 'backward'));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(first).toBeHidden();
  await expect(kind).toHaveCount(2);
  await expect(expected).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(first).toBeVisible();
  await expect(kind).toHaveCount(1);
  await expect(expected).toBeFocused();
  await expect(expected).toHaveValue(draft);
  expect(await expected.evaluate((field: HTMLTextAreaElement) =>
    [field.selectionStart, field.selectionEnd, field.selectionDirection])).toEqual([2, 7, 'backward']);

  await first.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(first).toBeHidden();
  await expect(kind.first()).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(first).toBeVisible();
  await expect(kind).toHaveCount(2);
  await expect(kind.first()).toBeFocused();
  await expect(expected).toHaveValue(draft);
  await copy.press('Enter');
  await expect(kind).toHaveCount(1);
  await expect(kind).toHaveValue('step_status');
});

test('desktop suite results put failures and changes first and keep evidence focused through resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const phone = { width: 390, height: 844 };
  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  const samples: Array<{ name: string; baselineCount: number; expected?: number; baselineOnlyExpected?: number }> = [
    { name: 'First unchanged pass', baselineCount: 0, expected: 0 },
    { name: 'Changed pass', baselineCount: 2 },
    { name: 'First working failure', baselineCount: 3, expected: 3, baselineOnlyExpected: 0 },
    { name: 'Second unchanged pass', baselineCount: 0, expected: 0 },
    { name: 'Fixed baseline failure', baselineCount: 1, expected: 0 },
    { name: 'Second working failure', baselineCount: 2, expected: 2 },
  ];
  const suite: RecipeRegressionSuite = {
    title: 'Review count comparisons',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count baseline', description: 'Compare saved counts for example input lists.', author: 'owner', supported_platforms: [] },
      variables: { items: null }, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: '{{config.items}}' }], output: { render: [] },
    },
    cases: samples.map(({ name, baselineCount, expected, baselineOnlyExpected }, index) => ({
      id: `count-case-${index}`, name,
      sample: { config: { items: Array.from({ length: baselineCount }, (_, item) => item) } },
      assertions: [
        { kind: 'run_status', expected: 'passed' },
        ...[baselineOnlyExpected, expected].filter(value => value !== undefined).map(value => ({
          kind: 'value' as const, phase: 'sequential' as const,
          step_id: 'count', field: 'output' as const, path: [], expected: value,
        })),
      ],
    })),
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  await run.press('Enter');
  const results = panel.locator('[data-regression-results]');
  const heading = results.getByRole('heading', { level: 3 });
  await expect(heading).toHaveText('Working recipe: 4 passed, 2 failed. 4 cases changed.');
  const topRows = results.locator(':scope > details > summary');
  const priorityRows = [
    'First working failure · failed · changed', 'Second working failure · failed · changed',
    'Changed pass · passed · changed', 'Fixed baseline failure · passed · changed', '2 unchanged passing cases',
  ];
  await expect(topRows).toHaveText(priorityRows);
  const group = results.getByText('2 unchanged passing cases', { exact: true });
  const quietFirst = results.getByText('First unchanged pass · passed · unchanged', { exact: true });
  await expect(group.locator('..')).toHaveJSProperty('open', false);

  const viewResults = panel.getByRole('button', { name: 'View results', exact: true });
  await viewResults.press('Enter');
  await expect(heading).toBeFocused();
  await page.keyboard.press(next);
  await expect(results.getByRole('combobox', { name: 'Failed case', exact: true })).toBeFocused();
  await page.keyboard.press(next);
  const failure = results.getByText(priorityRows[0]!, { exact: true });
  await expect(failure).toBeFocused();
  await page.keyboard.press('Enter');
  const failureCase = failure.locator('..');
  const checks = failureCase.getByRole('table', { name: 'Check results', exact: true });
  const checkLabels = checks.getByRole('rowheader');
  await expect(checkLabels).toHaveCount(2);
  await expect(checkLabels.first()).toHaveAccessibleName('Check 3');
  await expect(checkLabels.last()).toHaveAccessibleName('Check 2');
  const evidence = failureCase.locator('pre').filter({ hasText: /Actual\s+0|"actual": 0/ });
  await expect(evidence).toBeVisible();
  const passedChecks = failureCase.getByText('1 check passed on both sides', { exact: true });
  await expect(passedChecks.locator('..')).toHaveJSProperty('open', false);
  await passedChecks.press('Enter');
  await expect(failureCase.getByRole('table', { name: 'Passed checks' }).getByRole('rowheader')).toHaveText(['Check 1']);

  await failure.press('Enter');
  await expect(failureCase).toHaveJSProperty('open', false);
  await viewResults.press('Enter');
  await expect(failure).toBeInViewport({ ratio: 1 });
  const caseName = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const selectedCase = await caseName.inputValue();
  const bounds = (await failure.boundingBox())!;
  // Click the disclosure marker without Playwright scrolling around any cover.
  await page.mouse.click(bounds.x + 12, bounds.y + bounds.height / 2);
  await expect(failureCase).toHaveJSProperty('open', true);
  await expect(caseName).toHaveValue(selectedCase);
  await expect(panel.getByRole('button', { name: 'Save test version', exact: true })).toBeDisabled();

  await evidence.focus();
  await page.setViewportSize(phone);
  await expect(topRows).toHaveText([
    'First unchanged pass · passed · unchanged', priorityRows[2]!, priorityRows[0]!,
    'Second unchanged pass · passed · unchanged', priorityRows[3]!, priorityRows[1]!,
  ]);
  await expect(evidence).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(topRows).toHaveText(priorityRows);
  await expect(evidence).toBeFocused();

  await passedChecks.focus();
  await page.setViewportSize(phone);
  await expect(passedChecks).toHaveCount(0);
  await expect(failure).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(passedChecks.locator('..')).toHaveJSProperty('open', true);

  await group.focus();
  await page.setViewportSize(phone);
  await expect(group).toBeHidden();
  await expect(quietFirst).toBeFocused();
  await quietFirst.press('Enter');
  await page.setViewportSize(desktop);
  await expect(topRows).toHaveText(priorityRows);
  await expect(quietFirst).toBeFocused();
  await expect(quietFirst.locator('..')).toHaveJSProperty('open', true);
  await expect(evidence).toBeVisible();
  await expect(group.locator('..').locator(':scope > details > summary')).toHaveText([
    'First unchanged pass · passed · unchanged', 'Second unchanged pass · passed · unchanged',
  ]);

  await failureCase.getByRole('button', { name: 'Go to check 3', exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'First unchanged pass', exact: true }).press('Enter');
  const resume = results.getByRole('button', { name: 'Resume comparison', exact: true });
  await expect(resume).toBeVisible();

  await run.press('Enter');
  await expect(heading).toHaveText('Working recipe: 4 passed, 2 failed. 4 cases changed.');
  await expect(resume).toHaveCount(0);
  await expect(failureCase).toHaveJSProperty('open', false);
  await expect(group.locator('..')).toHaveJSProperty('open', false);
  await failure.press('Enter');
  await expect(passedChecks.locator('..')).toHaveJSProperty('open', false);

  await workingInput(page).fill('[1]');
  await workingInput(page).press('Tab');
  await expect(panel.locator('[data-regression-result-note]')).toHaveText(
    'Test version 1. Baseline: 2 failed. Recipe or tests changed since this run.',
  );

  const back = panel.getByRole('button', { name: 'Back to comparison', exact: true });
  const lastRun = panel.getByRole('complementary', { name: 'Last run evidence', exact: true });
  const earlierCheck = panel.getByText('Check 1 · count · output value', { exact: true });
  const baselineJump = failureCase.getByRole('button', { name: 'Go to check 2', exact: true });
  await baselineJump.press('Enter');
  await expect(lastRun).toContainText('Last run · Baseline');
  await expect(evidenceValue(lastRun, 'Expected')).toHaveText('0');
  await expect(evidenceValue(lastRun, 'Actual')).toHaveText('3');
  await earlierCheck.press('Enter');
  await expect(back).toBeVisible();
  await expect(lastRun).toBeHidden();
  await back.press('Enter');
  await expect(baselineJump).toBeFocused();

  const jump = failureCase.getByRole('button', { name: 'Go to check 3', exact: true });
  await jump.press('Enter');
  await expect(caseName).toHaveValue('First working failure');
  const expected = panel.locator('[data-regression-check]').last().getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
  await expect(expected).toHaveValue('3');
  await expect(expected).toBeFocused();
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(lastRun).toContainText('Last run · Working recipe');
  await expected.fill('999');
  await expect(evidenceValue(lastRun, 'Expected')).toHaveText('3');
  await expect(evidenceValue(lastRun, 'Actual')).toHaveText('0');
  await page.keyboard.press(next);
  await expect(back).toBeFocused();
  await page.setViewportSize(phone);
  await expect(back).toBeHidden();
  await expect(lastRun).toBeHidden();
  await expect(expected).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(back).toBeVisible();
  await expect(lastRun).toBeVisible();

  await earlierCheck.press('Enter');
  await earlierCheck.locator('..').getByRole('button', { name: 'Remove check', exact: true }).press('Enter');
  await expected.focus();
  await page.keyboard.press(next);
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(jump).toBeFocused();
  await expect(baselineJump).toHaveCount(0);
  await jump.press('Enter');
  await expect(expected).toHaveValue('999');
  await expect(expected).toBeFocused();

  await panel.getByRole('button', { name: 'Remove check', exact: true }).press('Enter');
  await expect(lastRun).toBeHidden();
  await back.press('Enter');
  await expect(jump).toHaveCount(0);
  const savedFailure = checks.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Check 3', exact: true }) });
  const savedEvidence = savedFailure.getByRole('cell').last().locator('pre');
  await expect(savedEvidence).toBeFocused();
  await expect(evidenceValue(savedEvidence, 'Expected')).toHaveText('3');
});

test('matching failed checks share evidence and keep focus through layout changes', async ({ page }) => {
  const desktop = { width: 1280, height: 760 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  const order = { reference: 'OR-1048', warehouse: 'North distribution center' };
  const workingOrder = { warehouse: order.warehouse, reference: order.reference };
  const suite: RecipeRegressionSuite = {
    title: 'Review imported orders',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count orders', description: 'Check a sample order list.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: [order, 'Awaiting dispatch'] }], output: { render: [] },
    },
    cases: [{ id: 'orders', name: 'Imported orders', sample: {}, assertions: [
      { kind: 'run_status', expected: 'passed' },
      ...['Address confirmed', 'Dispatched', 'Scheduled'].map((expected, index) => ({
        kind: 'value' as const, phase: 'sequential' as const, step_id: 'count', field: 'input' as const, path: [String(index)], expected,
      })),
    ] }],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  await workingInput(page).fill(JSON.stringify([workingOrder, 'Ready for dispatch', null]));
  await workingInput(page).press('Tab');
  await panel.getByRole('button', { name: 'Run test suite', exact: true }).press('Enter');
  const results = panel.locator('[data-regression-results]');
  await expect(results.getByRole('heading', { level: 3 })).toContainText('0 passed, 1 failed');
  const summary = results.getByText('Imported orders · failed · changed', { exact: true });
  await summary.press('Enter');
  const detail = summary.locator('..');
  const table = detail.getByRole('table', { name: 'Check results', exact: true });
  const row = (name: string) => table.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  const shared = row('Check 2');
  const both = shared.getByRole('cell');
  await expect(both).toHaveCount(1);
  await expect(both).toHaveAttribute('colspan', '2');
  await expect(both).toContainText('Both runs');
  await expect(evidenceValue(both, 'Expected')).toHaveText('"Address confirmed"');
  expect(JSON.parse(await evidenceValue(both, 'Actual').innerText())).toEqual(order);
  await expect(evidenceValue(row('Check 3'), 'Actual')).toHaveText(['"Awaiting dispatch"', '"Ready for dispatch"']);
  await expect(evidenceValue(row('Check 4'), 'Actual')).toHaveText(['Missing', 'null']);

  const sharedEvidence = shared.locator('pre');
  const stackedEvidence = detail.locator(':scope > ul').getByRole('listitem').filter({ hasText: /^Check 2:/ }).locator('pre');
  await sharedEvidence.focus();
  await page.setViewportSize(phone);
  await expect(stackedEvidence).toHaveCount(2);
  await expect(stackedEvidence.last()).toBeFocused();
  await stackedEvidence.first().focus();
  await page.setViewportSize(desktop);
  await expect(sharedEvidence).toBeFocused();
  await page.setViewportSize(phone);
  await expect(stackedEvidence.first()).toBeFocused();

  await page.setViewportSize(desktop);
  await shared.getByRole('button', { name: 'Go to check 2', exact: true }).press('Enter');
  const editedCheck = panel.locator('[data-regression-check]').first();
  await expect(editedCheck.getByRole('textbox', { name: 'Expected value (JSON)', exact: true })).toBeFocused();
  await editedCheck.getByRole('button', { name: 'Remove check', exact: true }).press('Enter');
  await panel.getByRole('button', { name: 'Back to comparison', exact: true }).press('Enter');
  await expect(sharedEvidence).toBeFocused();
  await expect(shared).toContainText('Both runs');
});

test('desktop failed case picker reveals another failure while keeping the draft and open results', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 380 });
  const name = 'Order count';
  const suite: RecipeRegressionSuite = {
    title: 'Review order counts',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Count the sample orders.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: [] }], output: { render: [] },
    },
    cases: [
      { id: 'first', name, sample: {}, assertions: [
        { kind: 'run_status', expected: 'passed' },
        ...Array.from({ length: 8 }, (_, index) => ({
          kind: 'value' as const, phase: 'sequential' as const, step_id: 'count', field: 'output' as const, path: [],
          expected: index + 1,
        })),
      ] },
      { id: 'passing', name: 'Empty orders', sample: {}, assertions: [{ kind: 'run_status', expected: 'passed' }] },
      { id: 'second', name, sample: {}, assertions: [
        { kind: 'run_status', expected: 'passed' },
        { kind: 'value', phase: 'sequential', step_id: 'count', field: 'output', path: [], expected: 1 },
      ] },
    ],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.evaluate((element: HTMLElement) => {
    element.style.width = '700px';
    element.style.maxWidth = 'none';
    element.style.boxSizing = 'content-box';
  });
  const results = panel.locator('[data-regression-results]');
  const heading = results.getByRole('heading', { level: 3 });
  const picker = results.getByRole('combobox', { name: 'Failed case', exact: true });
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  const expectReachable = (control: Locator) => expect.poll(() => control.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const toolbar = document.querySelector('.recipe-editor-topbar')!.getBoundingClientRect();
    const viewport = element.closest('[data-recued-webclient-content]')!.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return rect.top >= Math.max(toolbar.bottom, viewport.top) && rect.bottom <= Math.min(innerHeight, viewport.bottom)
      && element.contains(hit);
  })).toBe(true);

  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  await run.press('Enter');
  await expect(heading).toContainText('1 passed, 2 failed');
  await expect(picker.getByRole('option')).toHaveText(['Choose a case', 'Order count (case 1)', 'Order count (case 3)']);
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');
  const failures = results.getByText(`${name} · failed · unchanged`, { exact: true });
  const first = failures.first();
  const second = failures.last();
  await first.press('Enter');
  const check = first.locator('..').getByRole('button', { name: 'Go to check 4', exact: true });
  await check.press('Enter');
  const nameField = panel.getByRole('textbox', { name: 'Case name', exact: true });
  await nameField.fill('Order count draft');
  await panel.getByRole('button', { name: 'Back to comparison', exact: true }).press('Enter');
  await expect(check).toBeFocused();
  await expectReachable(check);
  await expectReachable(picker);
  await expect(second).not.toBeInViewport();

  await picker.selectOption({ label: 'Order count (case 3)' });
  await expect(second).toBeFocused();
  await expectReachable(second);
  await expect(first.locator('..')).toHaveJSProperty('open', true);
  await expect(second.locator('..')).toHaveJSProperty('open', true);
  await expect(nameField).toHaveValue('Order count draft');
  await expect(run).toBeDisabled();
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  const editCase = second.locator('..').getByRole('button', { name: 'Go to test case', exact: true });
  await expect(editCase).toBeFocused();
  await expectReachable(editCase);

  await picker.selectOption({ label: 'Order count (case 1)' });
  await expect(first).toBeFocused();
  await expectReachable(first);
  await expect(picker).toHaveValue('');
  await picker.focus();
  await panel.evaluate((element: HTMLElement) => { element.style.removeProperty('width'); });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(picker).toBeHidden();
  await expect(heading).toBeFocused();
  await expect(nameField).toHaveValue('Order count draft');
});

test('desktop save and rerun return to the edited check after an earlier check was removed', async ({ page, browserName }) => {
  await page.setViewportSize(browserName === 'webkit' ? { width: 1536, height: 520 } : { width: 1280, height: 380 });
  const name = 'Correct this count';
  const suite: RecipeRegressionSuite = {
    title: 'Verify saved count edits',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Count the entries in a sample list.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: [] }], output: { render: [] },
    },
    cases: [
      { id: 'passing', name: 'First case', sample: {}, assertions: [{ kind: 'run_status', expected: 'passed' }] },
      { id: 'corrected', name, sample: {}, assertions: [
        { kind: 'run_status', expected: 'passed' },
        ...[0, 0, 1].map(expected => ({
          kind: 'value' as const, phase: 'sequential' as const, step_id: 'count', field: 'output' as const, path: [], expected,
        })),
      ] },
    ],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  // Match the paired workspace's focusable scrollport for native mouse dispatch.
  await page.locator('[data-recued-webclient-content]').evaluate((scroller: HTMLElement) => { scroller.tabIndex = -1; });
  const panel = page.locator('[data-recipe-regression]');
  const status = panel.locator('[data-regression-status]');
  const results = panel.locator('[data-regression-results]');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  await panel.locator(':scope > summary').press('Enter');
  await expect(status).toHaveText('Loaded test version 1.');
  await run.press('Enter');
  await expect(results.getByRole('heading', { level: 3 })).toContainText('1 passed, 1 failed');
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');
  const failure = results.getByText(`${name} · failed · unchanged`, { exact: true });
  await failure.press('Enter');
  await failure.locator('..').getByRole('button', { name: 'Go to check 4', exact: true }).press('Enter');

  const expected = panel.locator('[data-regression-check]').last().getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
  await expect(expected).toHaveValue('1');
  await expect(expected).toBeFocused();
  const earlier = panel.getByText('Check 1 · count · output value', { exact: true });
  await earlier.press('Enter');
  await earlier.locator('..').getByRole('button', { name: 'Remove check', exact: true }).press('Enter');
  await expected.fill('2');
  const save = panel.getByRole('button', { name: 'Save test version', exact: true });
  if (browserName === 'webkit') await save.click();
  else await save.press('Enter');

  await expect(status).toHaveText('Saved test version 2.');
  await expect(page.locator('.recipe-editor-sr-announcer')).toHaveText('Saved test version 2.');
  await expect(panel.getByRole('textbox', { name: 'Case name', exact: true })).toHaveValue(name);
  await expect(panel.locator('[data-regression-check]')).toHaveCount(2);
  await expect(expected).toHaveValue('2');
  await expect(expected).toBeFocused();
  await expect(expected).toBeInViewport({ ratio: 1 });
  await expect(results).toHaveCount(0);
  await expect(run).toBeEnabled();

  await run.press('Enter');
  await expect(results.getByRole('heading', { level: 3 })).toContainText('1 passed, 1 failed');
  await expect(results.locator('[data-regression-result-note]')).toContainText('Test version 2.');
  const evidence = panel.getByRole('complementary', { name: 'Last run evidence', exact: true });
  await expect(expected).toBeFocused();
  await expect(expected).toBeInViewport({ ratio: 1 });
  await expect(evidence).toBeInViewport({ ratio: 1 });
  await expect(evidenceValue(evidence, 'Expected')).toHaveText('2');
  await expect(evidenceValue(evidence, 'Actual')).toHaveText('0');
  await panel.getByRole('button', { name: 'Back to comparison', exact: true }).press('Enter');
  await expect(failure.locator('..').getByRole('button', { name: 'Go to check 3', exact: true })).toBeFocused();
});

test('a held rerun shows fresh evidence without moving focus from another control', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  const panel = await open(page, 'hold-rerun');
  const status = panel.locator('[data-regression-status]');
  const results = panel.locator('[data-regression-results]');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  const save = panel.getByRole('button', { name: 'Save test version', exact: true });
  const expected = panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
  await panel.getByRole('button', { name: 'Add check', exact: true }).press('Enter');
  await expected.fill('1');
  await save.press('Enter');
  await expect(status).toHaveText('Saved test version 1.');
  await run.press('Enter');
  await expect(results.getByRole('heading', { level: 3 })).toContainText('0 passed, 1 failed');
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');
  const failure = results.getByText('New case · failed · unchanged', { exact: true });
  await failure.press('Enter');
  await failure.locator('..').getByRole('button', { name: 'Go to check 2', exact: true }).press('Enter');
  await expected.fill('2');
  await save.press('Enter');
  await expect(status).toHaveText('Saved test version 2.');
  await expect(expected).toBeFocused();
  await run.press('Enter');

  const cancel = panel.getByRole('button', { name: 'Cancel suite', exact: true });
  await expect(cancel).toBeFocused();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  const recipeId = page.getByRole('textbox', { name: 'Recipe id', exact: true });
  await recipeId.focus();
  await expect(recipeId).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event('recued-e2e-release-regression-run')));
  await expect(results.locator('[data-regression-result-note]')).toContainText('Test version 2.');
  const evidence = panel.getByRole('complementary', { name: 'Last run evidence', exact: true });
  await expect(evidenceValue(evidence, 'Expected')).toHaveText('2');
  await expect(recipeId).toBeFocused();
});

test('short desktop keeps the edited check reachable through a save retry and a rerun', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 1280, height: 380 });
  const name = 'Correct this count';
  const suite: RecipeRegressionSuite = {
    title: 'Verify saved counts',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Count the entries in a sample list.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: [] }], output: { render: [] },
    },
    cases: [
      ...Array.from({ length: 24 }, (_, index) => ({
        id: `count-case-${index}`, name: index === 0 ? 'Unfixed count' : `Passing count ${index + 1}`, sample: {},
        assertions: [{ kind: 'run_status' as const, expected: index === 0 ? 'failed' as const : 'passed' as const }],
      })),
      { id: 'corrected', name, sample: {}, assertions: [
        { kind: 'run_status', expected: 'passed' },
        ...[0, 0, 0, 0, 0, 1].map(expected => ({
          kind: 'value' as const, phase: 'sequential' as const, step_id: 'count', field: 'output' as const, path: [], expected,
        })),
      ] },
    ],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=lost-update');
  await page.locator('[data-recued-webclient-content]').evaluate((scroller: HTMLElement) => { scroller.tabIndex = -1; });
  const panel = page.locator('[data-recipe-regression]');
  // Exercise the narrowest split layout, where the sidebar labels can wrap.
  await panel.evaluate((element: HTMLElement) => {
    element.style.width = '700px';
    element.style.maxWidth = 'none';
    element.style.boxSizing = 'content-box';
  });
  const status = panel.locator('[data-regression-status]');
  const results = panel.locator('[data-regression-results]');
  const heading = results.getByRole('heading', { level: 3 });
  const viewResults = panel.getByRole('button', { name: 'View results', exact: true });
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  const save = panel.getByRole('button', { name: 'Save test version', exact: true });
  const picker = panel.getByRole('combobox', { name: 'Test case', exact: true });
  const expectReachable = async (control: Locator) => {
    await expect.poll(() => control.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      const scrollport = element.closest('[data-recued-webclient-content]')!.getBoundingClientRect();
      const topbar = document.querySelector('.recipe-editor-topbar')!.getBoundingClientRect();
      return bounds.height > 0 && bounds.top >= Math.max(topbar.bottom, scrollport.top)
        && bounds.bottom <= Math.min(innerHeight, scrollport.bottom);
    })).toBe(true);
  };

  await panel.locator(':scope > summary').press('Enter');
  await expect(status).toHaveText('Loaded test version 1.');
  await run.press('Enter');
  await expect(heading).toContainText('23 passed, 2 failed');
  await viewResults.press('Enter');
  const failure = results.getByText(`${name} · failed · unchanged`, { exact: true });
  await failure.press('Enter');
  const jump = failure.locator('..').getByRole('button', { name: 'Go to check 7', exact: true });
  await jump.press('Enter');
  const expected = panel.locator('[data-regression-check]').last().getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
  await expect(expected).toBeFocused();

  await picker.selectOption('count-case-0');
  const sample = panel.getByRole('textbox', { name: 'Sample data (JSON)', exact: true });
  const otherDraft = '{"data":{"fixture":"another case draft"}}';
  await sample.fill(otherDraft);
  await viewResults.press('Enter');
  const resume = results.getByRole('button', { name: 'Resume comparison', exact: true });
  await expect(heading).toBeFocused();
  await expectReachable(resume);
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(resume).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(jump).toBeFocused();
  await expectReachable(jump);
  await expect(picker).toHaveValue('count-case-0');
  await expect(sample).toHaveValue(otherDraft);
  await expect(run).toBeDisabled();
  await jump.press('Enter');
  await expect(expected).toBeFocused();

  const incomplete = '{"amount":';
  await expected.fill(incomplete);

  await expect(picker).toHaveValue('corrected');
  await expect(run).toBeDisabled();
  await expectReachable(expected);
  await expectReachable(save);
  await expectReachable(picker);
  await save.click();

  const feedback = panel.getByRole('alert');
  const evidence = panel.getByRole('complementary', { name: 'Last run evidence', exact: true });
  await expect(expected).toBeFocused();
  await expect(expected).toHaveValue(incomplete);
  await expect(expected).toHaveAttribute('aria-invalid', 'true');
  await expect(expected).toHaveAccessibleDescription('Enter valid JSON.');
  await expect(picker).toHaveValue('corrected');
  await expectReachable(expected);
  await expectReachable(feedback);
  await expectReachable(evidence);
  await expect(evidenceValue(evidence, 'Expected')).toHaveText('1');
  await expect(evidenceValue(evidence, 'Actual')).toHaveText('0');
  await expect(results.locator('[data-regression-result-note]')).toContainText('Recipe or tests changed since this run.');
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-regression-browser')!).head)).toBe(1);
  await expect(run).toBeDisabled();

  await panel.evaluate((element: HTMLElement) => { element.style.removeProperty('width'); });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(evidence).toBeHidden();
  await expect(expected).toBeFocused();
  await expect(expected).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 380 });
  await panel.evaluate((element: HTMLElement) => { element.style.width = '700px'; });
  await expect(evidence).toBeVisible();
  await expect(expected).toBeFocused();
  await expectReachable(expected);
  await expectReachable(feedback);

  await expected.fill('{"amount":1');
  await expect(expected).toHaveAttribute('aria-invalid', 'true');
  await expected.fill('0');
  await expect(expected).not.toHaveAttribute('aria-invalid');
  await expect(feedback).toHaveCount(0);
  await save.click();

  const retry = panel.getByRole('button', { name: 'Retry saving version', exact: true });
  const back = panel.getByRole('button', { name: 'Back to comparison', exact: true });
  await expect(feedback).toContainText('Save reply lost.');
  await expect(expected).toBeFocused();
  await expect(expected).toHaveValue('0');
  for (const control of [expected, feedback, evidence, retry, back]) await expectReachable(control);
  await expect(evidenceValue(evidence, 'Expected')).toHaveText('1');
  await expect(results.locator('[data-regression-result-note]')).toContainText('Test version 1.');
  await expect(run).toBeDisabled();
  await back.press('Enter');
  await expect(jump).toBeFocused();
  await jump.press('Enter');
  await expect(expected).toBeFocused();
  await retry.click();

  await expect(status).toHaveText('Saved test version 2.');
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-regression-browser')!).head)).toBe(2);
  await expect(expected).toHaveValue('0');
  await expect(expected).toBeFocused();
  await expect(picker).toHaveValue('corrected');
  await expect(results).toHaveCount(0);
  await expectReachable(expected);
  await expectReachable(run);
  await run.click();
  await expect(results.getByRole('heading', { level: 3 })).toContainText('24 passed, 1 failed');
  await expect(results.locator('[data-regression-result-note]')).toContainText('Test version 2.');
  await expect(expected).toBeFocused();
  await expectReachable(expected);
  await expectReachable(evidence);
  await expect(evidence).toContainText('Last run · Working recipe · Passed');
  await expect(evidenceValue(evidence, 'Expected')).toHaveText('0');
  await expect(evidenceValue(evidence, 'Actual')).toHaveText('0');
  await expect(page.locator('.recipe-editor-sr-announcer')).toContainText('Edited check passed.');

  await expectReachable(back);
  await back.press('Enter');
  const passed = results.getByText(`${name} · passed · unchanged`, { exact: true });
  await expect(passed).toBeFocused();
  await expect(passed.locator('..')).toHaveJSProperty('open', true);
});

test('desktop save opens the closed check with the malformed path in another case', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  const panel = await open(page);
  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const name = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const addCheck = panel.getByRole('button', { name: 'Add check', exact: true });
  const save = panel.getByRole('button', { name: 'Save test version', exact: true });
  await name.fill('Count with a nested path');
  await addCheck.press('Enter');
  await addCheck.press('Enter');

  const summary = panel.getByText('Check 2 · count · output value', { exact: true });
  const path = summary.locator('..').getByRole('textbox', { name: 'Value path (JSON array)', exact: true });
  await path.fill('["amount"');
  await summary.press('Enter');
  await expect(path).toBeHidden();

  await cases.getByRole('button', { name: 'Add case', exact: true }).press('Enter');
  await expect(name).toHaveValue('Case 2');
  await name.press('Control+s');
  await expect(name).toHaveValue('Count with a nested path');
  await expect(path).toHaveValue('["amount"');
  await expect(path).toBeFocused();
  await expect(path).toHaveAccessibleDescription('Enter valid JSON.');
  await expect(path).toBeInViewport();

  await path.fill('[]');
  await expect(path).not.toHaveAttribute('aria-invalid');
  await save.press('Enter');
  await expect(panel.locator('[data-regression-status]')).toHaveText('Saved test version 1.');
  await expect(name).toHaveValue('Count with a nested path');
  await cases.getByRole('button', { name: 'Case 2', exact: true }).press('Enter');
  await expect(name).toHaveValue('Case 2');
});

test('saved results and cases keep their drafts and disclosures on a keyboard round trip', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const phone = { width: 390, height: 844 };
  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  const panel = await open(page);
  const name = panel.getByRole('textbox', { name: 'Case name', exact: true });
  const sample = panel.getByRole('textbox', { name: 'Sample data (JSON)', exact: true });
  const cases = panel.getByRole('group', { name: 'Test cases', exact: true });
  const caseName = 'Count after refresh';
  await name.fill(caseName);
  await cases.getByRole('button', { name: 'Add case', exact: true }).press('Enter');
  await name.fill(caseName);
  const failedSample = { context: { fixture: 'failed case' } };
  await sample.fill(JSON.stringify(failedSample));
  await panel.getByRole('button', { name: 'Add check', exact: true }).press('Enter');
  await panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true }).fill('2');
  await panel.getByRole('button', { name: 'Save test version', exact: true }).press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 1.');
  await panel.getByRole('button', { name: 'Run test suite', exact: true }).press('Enter');
  const results = panel.locator('[data-regression-results]');
  await expect(results.getByRole('heading', { level: 3 })).toHaveText('Working recipe: 1 passed, 1 failed. 0 cases changed.');
  const back = panel.getByRole('button', { name: 'Back to comparison', exact: true });
  await expect(back).toHaveCount(0);

  const firstDraft = '{"data":{"fixture":"unsaved sample"}}';
  await cases.getByRole('button', { name: caseName, exact: true }).first().press('Enter');
  await sample.fill(firstDraft);
  const note = results.locator('[data-regression-result-note]');
  await expect(note).toContainText('Recipe or tests changed since this run.');
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');
  const failure = results.getByText(`${caseName} · failed · unchanged`, { exact: true });
  await failure.press('Enter');
  const failedResult = failure.locator('..');
  const jump = failedResult.getByRole('button', { name: 'Go to test case', exact: true });
  const passedChecks = failedResult.getByText('1 check passed on both sides', { exact: true });
  await passedChecks.press('Enter');
  const unchanged = results.getByText('1 unchanged passing case', { exact: true });
  await unchanged.press('Enter');
  const passed = results.getByText(`${caseName} · passed · unchanged`, { exact: true });
  await passed.press('Enter');

  await jump.focus();
  await page.setViewportSize(phone);
  await expect(jump).toBeHidden();
  await expect(failure).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(jump).toBeVisible();
  await page.keyboard.press(next);
  await expect(jump).toBeFocused();
  await page.keyboard.press('Enter');

  const matches = cases.getByRole('button', { name: caseName, exact: true });
  await expect(matches.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(name).toBeFocused();
  await expect(name).toBeInViewport();
  expect(JSON.parse(await sample.inputValue())).toEqual(failedSample);
  await expect(failedResult).toHaveJSProperty('open', true);
  await expect(passedChecks.locator('..')).toHaveJSProperty('open', true);
  await expect(unchanged.locator('..')).toHaveJSProperty('open', true);
  await expect(passed.locator('..')).toHaveJSProperty('open', true);
  await expect(note).toContainText('Recipe or tests changed since this run.');

  const failedDraft = JSON.stringify({ ...failedSample, data: { fixture: 'edited after the jump' } });
  await sample.fill(failedDraft);
  await panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true }).fill('999');
  await panel.getByRole('button', { name: 'Add check', exact: true }).press('Enter');
  await back.focus();
  await page.setViewportSize(phone);
  await expect(back).toBeHidden();
  await expect(name).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(back).toBeVisible();
  await page.keyboard.press(next);
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(failure).toBeFocused();
  await expect(failedResult).toHaveJSProperty('open', true);
  await expect(passed.locator('..')).toHaveJSProperty('open', true);
  await expect(sample).toHaveValue(failedDraft);
  await expect(note).toContainText('Recipe or tests changed since this run.');
  const failedChecks = failedResult.getByRole('table', { name: 'Check results', exact: true });
  await expect(failedChecks.getByText(/^Both runs/)).toBeVisible();
  await expect(evidenceValue(failedChecks, 'Expected')).toHaveText('2');

  await passed.locator('..').getByRole('button', { name: 'Go to test case', exact: true }).press('Enter');
  await expect(sample).toHaveValue(firstDraft);
  await unchanged.press('Enter');
  await back.press('Enter');
  await expect(passed).toBeFocused();
  await expect(unchanged.locator('..')).toHaveJSProperty('open', true);

  await unchanged.press('Enter');
  await matches.nth(1).press('Enter');
  await expect(name).toBeFocused();
  await expect(sample).toHaveValue(failedDraft);
  await expect(back).toHaveCount(0);
  await expect(failedResult).toHaveJSProperty('open', true);
  await expect(passedChecks.locator('..')).toHaveJSProperty('open', true);
  await expect(unchanged.locator('..')).toHaveJSProperty('open', false);
  await panel.getByRole('button', { name: 'View results', exact: true }).press('Enter');
  const resume = results.getByRole('button', { name: 'Resume comparison', exact: true });
  await resume.focus();
  await page.setViewportSize(phone);
  await expect(resume).toBeHidden();
  await expect(results.getByRole('heading', { level: 3 })).toBeFocused();
  await page.setViewportSize(desktop);
  await resume.press('Enter');
  await expect(passed).toBeFocused();
  await expect(unchanged.locator('..')).toHaveJSProperty('open', true);
  await expect(passed.locator('..')).toHaveJSProperty('open', true);
  await expect(sample).toHaveValue(failedDraft);

  await panel.getByRole('button', { name: 'Remove case', exact: true }).press('Enter');
  await expect(sample).toHaveValue(firstDraft);
  await expect(failedResult).toHaveJSProperty('open', true);
  await expect(jump).toHaveCount(0);
});

test('desktop step comparisons expand independently and preserve snapshots and focus', async ({ page }) => {
  const desktop = { width: 1280, height: 760 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  const items = Array.from({ length: 80 }, (_, index) => index + 1);
  const suite: RecipeRegressionSuite = {
    title: 'Check reordered steps',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Compare the positions of the steps.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [
        { id: 'prelude', transform: 'count', input: [] },
        { id: 'count', transform: 'count', input: items },
      ],
      output: { render: [] },
    },
    cases: ['First sample', 'Second sample'].map((name, index) => ({
      id: 'sample-' + index, name, sample: {},
      assertions: [{ kind: 'run_status' as const, expected: 'passed' as const }],
    })),
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  await workingInput(page).fill(JSON.stringify(items));
  await workingInput(page).press('Tab');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  await run.press('Enter');
  const results = panel.locator('[data-regression-results]');
  await expect(results.getByRole('heading', { level: 3 })).toContainText('2 passed, 0 failed. 2 cases changed.');
  const summary = results.getByText('First sample · passed · changed', { exact: true });
  await summary.press('Enter');
  const detail = summary.locator('..');
  const countTitle = 'sequential · count · changed: position';
  const removedTitle = /^sequential · prelude · removed:/;
  const countSummary = detail.locator('summary').filter({ hasText: countTitle });
  const removedSummary = detail.locator('summary').filter({ hasText: removedTitle });
  const countStep = countSummary.locator('..');
  const removedStep = removedSummary.locator('..');
  const fields = countStep.getByRole('table', { name: 'Changed step values', exact: true });
  const missingStep = removedStep.locator('.recipe-editor-regression-comparison').filter({ hasText: 'After · step missing' });
  await expect(fields).toBeHidden();
  await expect(missingStep).toBeHidden();

  await countSummary.press('Enter');
  await expect(fields.getByRole('rowheader')).toHaveText(['Position']);
  await expect(fields.getByRole('cell')).toHaveText(['2', '1']);
  await removedSummary.press('Enter');
  await expect(missingStep).toBeVisible();
  await expect(fields).toBeVisible();

  const full = countStep.getByText('Full step details', { exact: true });
  const disclosure = full.locator('..');
  const snapshots = disclosure.locator('pre');
  await expect(snapshots.first()).toBeHidden();
  await full.press('Enter');
  await expect(snapshots.last()).toBeVisible();
  for (const snapshot of await snapshots.all()) {
    expect(JSON.parse(await snapshot.innerText()).input).toEqual(items);
  }

  await panel.getByRole('button', { name: 'Second sample', exact: true }).press('Enter');
  await expect(countStep).toHaveJSProperty('open', true);
  await expect(removedStep).toHaveJSProperty('open', true);
  await expect(disclosure).toHaveJSProperty('open', true);
  const secondResult = results.getByText('Second sample · passed · changed', { exact: true });
  await secondResult.press('Enter');
  await expect(secondResult.locator('..').locator('summary').filter({ hasText: countTitle }).locator('..'))
    .toHaveJSProperty('open', false);

  await removedSummary.press('Enter');
  await page.setViewportSize(phone);
  await expect(removedSummary).toBeHidden();
  await expect(detail.getByRole('heading', { name: removedTitle })).toBeFocused();
  await expect(missingStep).toBeVisible();
  await page.setViewportSize(desktop);
  await expect(removedSummary).toBeFocused();
  await expect(missingStep).toBeHidden();

  await full.press('Enter');
  await page.setViewportSize(phone);
  await expect(fields).toBeHidden();
  await expect(full).toBeHidden();
  await expect(detail.getByRole('heading', { name: countTitle, exact: true })).toBeFocused();
  await expect(snapshots.first()).toBeVisible();
  await page.setViewportSize(desktop);
  await expect(countSummary).toBeFocused();
  await expect(fields).toBeVisible();
  await expect(disclosure).toHaveJSProperty('open', false);

  await page.setViewportSize(phone);
  const removedSnapshot = missingStep.locator('pre').first();
  await expect(removedSnapshot).toBeVisible();
  await removedSnapshot.focus();
  await expect(removedSnapshot).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(removedSnapshot).toBeFocused();
  await expect(removedStep).toHaveJSProperty('open', true);

  await expect(full).toBeVisible();
  await expect(disclosure).toHaveJSProperty('open', false);
  await full.press('Enter');
  await expect(snapshots.first()).toBeVisible();
  await run.press('Enter');
  await expect(summary).toBeVisible();
  await summary.press('Enter');
  await expect(countStep).toHaveJSProperty('open', false);
  await expect(disclosure).toHaveJSProperty('open', false);
});

test('failed check step links open the matching comparison and return focus to the check', async ({ page }) => {
  const desktop = { width: 1280, height: 520 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  const stepStatus = { kind: 'step_status', phase: 'sequential', step_id: 'count', expected: 'failed' } as const;
  const suite: RecipeRegressionSuite = {
    title: 'Check the shipment count',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Compare the shipment count.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [
        { id: 'prelude', transform: 'count', input: [] },
        { id: 'count', transform: 'count', input: [] },
      ],
      output: { render: [] },
    },
    cases: [{
      id: 'inbound', name: 'Inbound order', sample: {},
      assertions: [
        { kind: 'run_status', expected: 'passed' },
        { kind: 'value', phase: 'sequential', step_id: 'count', field: 'output', path: [], expected: 0 },
        stepStatus,
        { kind: 'step_status', phase: 'sequential', step_id: 'unrecorded', expected: 'passed' },
      ],
    }, {
      id: 'replacement', name: 'Replacement order', sample: {},
      assertions: [{ kind: 'run_status', expected: 'passed' }, stepStatus],
    }],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  await workingInput(page).fill('[1,2]');
  await workingInput(page).press('Tab');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  await run.press('Enter');
  const results = panel.locator('[data-regression-results]');
  const inbound = results.getByText('Inbound order · failed · changed', { exact: true });
  const replacement = results.getByText('Replacement order · failed · changed', { exact: true });
  await replacement.press('Enter');
  await inbound.press('Enter');

  const detail = inbound.locator('..');
  const checks = detail.getByRole('table', { name: 'Check results', exact: true });
  const row = (name: string) => checks.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
  const stepJump = (index: number) => row(`Check ${index}`).getByRole('button', {
    name: `View step change for Check ${index} · count`, exact: true,
  });
  const stackedEvidence = (index: number) => detail.locator(':scope > ul').getByRole('listitem')
    .filter({ hasText: new RegExp(`^Check ${index}:`) }).locator('pre');
  const stepSummary = (testCase: Locator) => testCase.locator('summary').filter({ hasText: /^sequential · count · changed:/ });
  const destination = stepSummary(detail);
  const back = detail.getByRole('button', { name: 'Back to check result', exact: true });
  await expect(row('Check 4').getByRole('button', { name: /View step change/ })).toHaveCount(0);
  await expect(stepJump(3)).toHaveCount(1);
  await expect(back).toHaveCount(0);

  await stepJump(2).press('Enter');
  await expect(destination).toBeFocused();
  const values = destination.locator('..').getByRole('table', { name: 'Changed step values', exact: true });
  const output = values.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Output', exact: true }) });
  await expect(output.getByRole('cell')).toHaveText(['0', '2']);
  await expect(stepSummary(replacement.locator('..')).locator('..')).toHaveJSProperty('open', false);
  await panel.getByRole('button', { name: 'Replacement order', exact: true }).press('Enter');
  await back.press('Enter');
  await expect(stepJump(2)).toBeFocused();

  await page.setViewportSize(phone);
  await expect(stackedEvidence(2)).toBeFocused();
  await expect(stepJump(2)).toBeHidden();
  await expect(stackedEvidence(3)).toHaveCount(2);
  await stackedEvidence(3).first().focus();
  await page.setViewportSize(desktop);
  await stepJump(3).press('Enter');
  await expect(destination).toBeFocused();
  await back.focus();
  await page.setViewportSize(phone);
  await expect(detail.getByRole('heading', { name: /^sequential · count · changed:/ })).toBeFocused();
  await expect(back).toBeHidden();
  await page.setViewportSize(desktop);
  await expect(destination).toBeFocused();
  await back.press('Enter');
  await expect(stepJump(3)).toBeFocused();

  await run.press('Enter');
  await expect(inbound).toBeVisible();
  await expect(results.getByRole('button', { name: 'Back to check result', exact: true })).toHaveCount(0);
});

test('desktop step comparisons return after a draft edit and reopen on a fresh rerun', async ({ page }) => {
  const desktop = { width: 1280, height: 380 };
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(desktop);
  const suite: RecipeRegressionSuite = {
    title: 'Verify shipment count',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Compare shipment counts.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [
        { id: 'prelude', transform: 'count', input: [] },
        { id: 'count', transform: 'count', input: [] },
      ],
      output: { render: [] },
    },
    cases: ['Inbound shipment', 'Outbound shipment'].map((name, index) => ({
      id: 'shipment-' + index, name, sample: {},
      assertions: [
        { kind: 'run_status', expected: 'passed' },
        { kind: 'value', phase: 'sequential', step_id: 'count', field: 'output', path: [], expected: 0 },
      ],
    })),
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  const card = page.locator('[data-recued-recipe-editor-step="count"]');
  const cardSummary = card.locator(':scope > summary');
  const input = workingInput(page);
  await input.fill('[1,2]');
  await input.press('Tab');
  await cardSummary.press('Enter');
  await expect(card).toHaveJSProperty('open', false);

  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  await run.press('Enter');
  const results = panel.locator('[data-regression-results]');
  const inbound = results.getByText('Inbound shipment · failed · changed', { exact: true });
  const outbound = results.getByText('Outbound shipment · failed · changed', { exact: true });
  await outbound.press('Enter');
  await inbound.press('Enter');
  const detail = inbound.locator('..');
  const countSummary = (testCase: Locator) => testCase.locator('summary').filter({ hasText: /^sequential · count · changed:/ });
  const destination = countSummary(detail);
  const removed = detail.locator('summary').filter({ hasText: /^sequential · prelude · removed:/ });
  await removed.press('Enter');
  await expect(removed.locator('..').getByRole('button', { name: 'Go to working step', exact: true })).toHaveCount(0);
  await detail.getByRole('button', { name: 'View step change for Check 2 · count', exact: true }).press('Enter');
  const comparison = destination.locator('..');
  const rerun = comparison.getByRole('button', { name: 'Rerun test suite', exact: true });
  await expect(rerun).toHaveCount(0);
  const full = comparison.getByText('Full step details', { exact: true });
  await full.press('Enter');
  await expect(full.locator('..')).toHaveJSProperty('open', true);
  await comparison.getByRole('button', { name: 'Go to working step', exact: true }).press('Enter');
  await expect(card).toHaveJSProperty('open', true);
  await expect(input).toBeFocused();
  await expect(input).toBeInViewport();
  const back = card.getByRole('button', { name: 'Back to step comparison', exact: true });
  await expect(back).toBeInViewport();

  await back.focus();
  await page.setViewportSize(phone);
  await expect(back).toBeHidden();
  await expect(cardSummary).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(back).toBeVisible();
  await input.fill('[1,2,3]');
  await input.press('Tab');
  await card.getByRole('button', { name: 'Add Skip when condition for step count', exact: true }).press('Enter');
  await expect(results.locator('[data-regression-result-note]')).toContainText('Recipe or tests changed since this run.');
  await back.press('Enter');
  await expect(destination).toBeFocused();
  await expect(destination).toBeInViewport();
  const output = comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Output', exact: true }) });
  await expect(output.getByRole('cell')).toHaveText(['0', '2']);
  expect(JSON.parse(await input.inputValue())).toEqual([1, 2, 3]);
  await expect(countSummary(outbound.locator('..')).locator('..')).toHaveJSProperty('open', false);
  await expect(removed.locator('..')).toHaveJSProperty('open', true);

  await expect(rerun).toBeInViewport();
  await rerun.focus();
  await page.setViewportSize(phone);
  await expect(rerun).toBeHidden();
  await expect(detail.getByRole('heading', { name: /^sequential · count · changed:/ })).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(destination).toBeFocused();
  await rerun.press('Enter');
  await expect(destination).toBeFocused();
  await expect(destination).toBeInViewport();
  await expect(output.getByRole('cell')).toHaveText(['0', '3']);
  await expect(full.locator('..')).toHaveJSProperty('open', true);
  await expect(removed.locator('..')).toHaveJSProperty('open', true);
  await expect(outbound.locator('..')).toHaveJSProperty('open', true);
  await expect(countSummary(outbound.locator('..')).locator('..')).toHaveJSProperty('open', false);
  await expect(rerun).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Back to step comparison', exact: true, includeHidden: true })).toHaveCount(0);
});

test('desktop Undo and Redo keep an open test comparison in view', async ({ page }) => {
  const shortDesktop = { width: 1280, height: 380 };
  await page.setViewportSize(shortDesktop);
  const panel = await open(page);
  await saveCase(page);
  await workingInput(page).fill('[1,2]');
  await workingInput(page).press('Tab');
  await panel.getByRole('button', { name: 'Run test suite', exact: true }).press('Enter');

  const result = panel.locator('[data-regression-results]').getByText('Empty input · failed · changed', { exact: true });
  await result.press('Enter');
  const details = result.locator('..').getByText('Full step details', { exact: true });
  await expect(details).toBeVisible();
  await details.press('Enter');
  const snapshot = details.locator('..').locator('pre').last();

  const recipeName = page.getByRole('textbox', { name: 'Recipe name', exact: true });
  const originalName = await recipeName.inputValue();
  const editedName = 'Review the shipment count';
  await recipeName.fill(editedName);
  await snapshot.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await expect(snapshot).toBeInViewport();
  const scrollport = page.locator('[data-recued-webclient-content]');
  expect(await scrollport.evaluate(node => node.scrollTop)).toBeGreaterThan(500);
  const snapshotTop = () => snapshot.evaluate(node => node.getBoundingClientRect().top);
  const readingPosition = await snapshotTop();

  const topbar = page.getByRole('region', { name: 'Recipe editor buttons' });
  const announcement = page.locator('.recipe-editor-sr-announcer');
  const status = '[data-recued-recipe-editor-status]';
  const inlineConfirmation = topbar.locator(`.recipe-editor-heading ${status}`);
  for (const [label, confirmation, name] of [
    ['Undo', 'Undid last edit', originalName],
    ['Redo', 'Redid edit', editedName],
  ] as const) {
    const action = topbar.getByRole('button', { name: label, exact: true });
    await expect(action).toBeInViewport({ ratio: 1 });
    await action.evaluate((node: HTMLButtonElement) => node.focus({ preventScroll: true }));
    await page.keyboard.press('Enter');
    await expect(announcement).toHaveText(confirmation);
    await expect(inlineConfirmation).toHaveText(confirmation);
    await expect(inlineConfirmation).toBeInViewport({ ratio: 1 });
    await expect(recipeName).toHaveValue(name);
    await expect(action).toBeFocused();
    await expect.poll(async () => Math.abs(await snapshotTop() - readingPosition)).toBeLessThanOrEqual(2);
  }

  await page.setViewportSize({ ...shortDesktop, height: 560 });
  await expect(topbar.locator(`:scope > .recipe-editor-statusbar ${status}`)).toHaveText('Redid edit');
  await expect(topbar.getByRole('button', { name: 'Redo', exact: true })).toBeFocused();
  await page.setViewportSize(shortDesktop);
  await expect(inlineConfirmation).toHaveText('Redid edit');
});

for (const [outcome, name] of [
  ['complete', 'a step rerun opens the resolved case in unchanged passing cases'],
  ['move focus', 'a pending step rerun preserves focus when the user moves away'],
  ['read snapshot', 'a step rerun keeps focus on the refreshed snapshot'],
  ['resolve snapshot', 'a step rerun focuses the case when the focused snapshot resolves'],
  ['cancel', 'a cancelled step rerun keeps its comparison and focuses Retry suite'],
  ['error', 'a step rerun error keeps its comparison retryable without taking focus'],
] as const) {
  test(name, async ({ page }) => {
    const desktop = { width: 1280, height: 380 };
    await page.setViewportSize(desktop);
    const suite: RecipeRegressionSuite = {
      title: 'Check shipments',
      baseline: {
        recipe_id: 'regression-browser', version: 1, ttl: 60,
        metadata: { name: 'Count', description: 'Check shipment counts.', author: 'owner', supported_platforms: [] },
        variables: {}, prefetch_steps: [], steps: [{ id: 'count', transform: 'count', input: [] }],
        output: { render: [] },
      },
      cases: ['Corrected shipment', 'Other shipment'].map((name, index) => ({
        id: 'shipment-' + index, name, sample: {},
        assertions: [
          { kind: 'run_status', expected: 'passed' },
          { kind: 'value', phase: 'sequential', step_id: 'count', field: 'output', path: [], expected: index === 0 ? 0 : 9 },
        ],
      })),
    };
    const savedState = JSON.stringify({
      head: 2, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 2,
        digest: 'sha256:' + '2'.padStart(64, '0'), created_at: 0, suite }], requests: {},
    });
    await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
    await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=hold-rerun');
    const panel = page.locator('[data-recipe-regression]');
    await panel.locator(':scope > summary').press('Enter');
    await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 2.');
    const input = workingInput(page);
    await input.fill('[1,2]');
    await input.press('Tab');
    await panel.getByRole('button', { name: 'Run test suite', exact: true }).press('Enter');
    const cancel = panel.getByRole('button', { name: 'Cancel suite', exact: true });
    const release = (error = false) => page.evaluate(error => {
      window.dispatchEvent(new CustomEvent('recued-e2e-release-regression-run', { detail: error ? 'error' : undefined }));
    }, error);
    await expect(cancel).toBeFocused();
    await release();

    const results = panel.locator('[data-regression-results]');
    const failure = results.getByText('Corrected shipment · failed · changed', { exact: true });
    await failure.press('Enter');
    const comparison = failure.locator('..');
    await comparison.getByRole('button', { name: 'Go to working step', exact: true }).press('Enter');
    await input.fill(outcome === 'read snapshot' ? '[1,2,3]' : '[]');
    await input.press('Tab');
    await page.getByRole('button', { name: 'Back to step comparison', exact: true }).press('Enter');
    await comparison.getByRole('button', { name: 'Rerun test suite', exact: true }).press('Enter');

    const inlineCancel = comparison.getByRole('button', { name: 'Cancel suite', exact: true });
    await expect(inlineCancel).toBeFocused();
    await expect(inlineCancel).toBeInViewport({ ratio: 1 });
    await expect(results.getByRole('heading', { level: 3 })).toHaveText(/^Last run · Working recipe:/);
    await expect(comparison.getByText('Rerunning… · Showing last run', { exact: true })).toBeVisible();
    const output = comparison.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Output', exact: true }) });
    await expect(output.getByRole('cell')).toHaveText(['0', '2']);

    const recipeId = page.getByRole('textbox', { name: 'Recipe id', exact: true });
    if (outcome === 'cancel') {
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(inlineCancel).toBeHidden();
      await expect(cancel).toBeFocused();
      await page.setViewportSize(desktop);
      await inlineCancel.click();
      await release();
    } else if (outcome === 'error') {
      await recipeId.focus();
      await release(true);
    }

    if (outcome === 'cancel' || outcome === 'error') {
      const message = outcome === 'cancel' ? 'Rerun cancelled.' : 'Test service unavailable.';
      await expect(comparison.getByText(`${message} · Showing last run`, { exact: true })).toBeVisible();
      await expect(results.getByRole('heading', { level: 3 })).toHaveText(/^Last run · Working recipe:/);
      await expect(output.getByRole('cell')).toHaveText(['0', '2']);
      const retry = comparison.getByRole('button', { name: 'Retry suite', exact: true });
      if (outcome === 'cancel') {
        await expect(retry).toBeFocused();
        await expect(retry).toBeInViewport({ ratio: 1 });
      } else await expect(recipeId).toBeFocused();
      await retry.press('Enter');
      await expect(inlineCancel).toBeFocused();
    }

    const moveFocus = outcome === 'move focus';
    if (moveFocus) await recipeId.focus();
    const full = comparison.getByText('Full step details', { exact: true });
    const after = full.locator('..').locator('pre').last();
    if (outcome === 'read snapshot' || outcome === 'resolve snapshot') {
      await full.press('Enter');
      await after.focus();
      await expect(after).toBeFocused();
    }
    await release();
    if (outcome === 'read snapshot') {
      await expect(output.getByRole('cell')).toHaveText(['0', '3']);
      await expect(after).toContainText('"output": 3');
      await expect(after).toBeFocused();
      await expect(after).toBeInViewport();
      return;
    }

    const group = results.getByText('1 unchanged passing case', { exact: true });
    const corrected = results.getByText('Corrected shipment · passed · unchanged', { exact: true });
    await expect(group.locator('..')).toHaveJSProperty('open', !moveFocus);
    await expect(results.getByRole('heading', { name: /^Last run · Working recipe:/ })).toHaveCount(0);
    await expect(corrected.locator('..')).toHaveJSProperty('open', true);
    if (moveFocus) {
      await expect(recipeId).toBeFocused();
    } else {
      await expect(corrected).toBeFocused();
      await expect(corrected).toBeInViewport();
    }
  });
}

test('desktop step comparisons show sparse object edits and keep the original snapshots', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  const shared = { order_id: 'A-123', subtotal: 18, currency: 'USD', quantity: 4, region: 'West', channel: 'store' };
  const before = { ...shared, address: { city: 'Oxnard', state: 'CA' }, delivery_priority: 'standard', verification_code: 'warehouse-a' };
  const after = { ...shared, address: { state: 'CA', city: 'Oxnard' }, delivery_priority: 'expedited', dispatch_note: null };
  const suite: RecipeRegressionSuite = {
    title: 'Check imported order details',
    baseline: {
      recipe_id: 'regression-browser', version: 1, ttl: 60,
      metadata: { name: 'Count', description: 'Check edits to an imported order.', author: 'owner', supported_platforms: [] },
      variables: {}, prefetch_steps: [],
      steps: [{ id: 'count', transform: 'count', input: before }],
      output: { render: [] },
    },
    cases: [{ id: 'imported-order', name: 'Imported order', sample: {}, assertions: [{ kind: 'run_status', expected: 'passed' }] }],
  };
  const savedState = JSON.stringify({
    head: 1, versions: [{ recipe_id: suite.baseline.recipe_id, revision: 1,
      digest: 'sha256:' + '1'.padStart(64, '0'), created_at: 0, suite }], requests: {},
  });
  await page.addInitScript(state => sessionStorage.setItem('recued-regression-browser', state), savedState);
  await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=1');
  const panel = page.locator('[data-recipe-regression]');
  await panel.locator(':scope > summary').press('Enter');
  await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
  const run = panel.getByRole('button', { name: 'Run test suite', exact: true });
  const results = panel.locator('[data-regression-results]');
  const summary = results.getByText('Imported order · passed · changed', { exact: true });
  const fields = summary.locator('..').getByRole('table', { name: 'Changed step values', exact: true });
  const compare = async (value: object) => {
    await workingInput(page).fill(JSON.stringify(value));
    await workingInput(page).press('Tab');
    await run.press('Enter');
    await summary.press('Enter');
  };
  await compare(after);
  await expect(fields.getByRole('rowheader')).toHaveText(['Input · delivery_priority', 'Input · verification_code', 'Input · dispatch_note']);
  await expect(fields.getByRole('cell')).toHaveText(['"standard"', '"expedited"', '"warehouse-a"', 'No value', 'No value', 'null']);

  const full = summary.locator('..').getByText('Full step details', { exact: true });
  const snapshots = full.locator('..').locator('pre');
  await expect(snapshots.first()).toBeHidden();
  await full.press('Enter');
  await expect(snapshots.last()).toBeVisible();
  const snapshotValues = (await snapshots.allTextContents()).map(value => JSON.parse(value).input);
  expect(snapshotValues).toEqual([before, after]);

  const replacement = { invoice_id: 'I-123', amount: 18 };
  await compare(replacement);
  await expect(fields.getByRole('rowheader')).toHaveText(['Input', 'Output']);
  const values = (await fields.getByRole('cell').allTextContents()).map(value => JSON.parse(value));
  expect(values).toEqual([before, replacement, Object.keys(before).length, Object.keys(replacement).length]);
});

for (const width of [280,1280]) {
  test(`saved assertions survive reload and expose changed step inputs and outputs at ${width}px`,async ({ page, browserName }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await saveCase(page);
    const status = panel.locator('[data-regression-status]');
    const view = panel.getByRole('button', { name: 'View results', exact: true });
    const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await expect(view).toBeHidden();
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('Working recipe: 1 passed, 0 failed. 0 cases changed.');
    await expect(status).toHaveText(width === 1280 ? '1 passed · 0 failed · 0 changed' : 'Suite finished. Review each case below.');
    if (width === 1280) await expect(view).toBeInViewport();
    else await expect(view).toBeHidden();
    await workingInput(page).fill('[1,2]'); await workingInput(page).press('Tab');
    await expect(status).toHaveAttribute('data-state','stale');
    await expect(status).toContainText('Recipe changed since this suite ran.');
    if (width === 1280) await expect(view).toBeVisible();
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('Working recipe: 0 passed, 1 failed. 1 cases changed.');
    const result = panel.locator('[data-regression-results] > details');
    const resultSummary = result.locator(':scope > summary');
    if (width === 1280) {
      await expect(status).toHaveText('0 passed · 1 failed · 1 changed');
      await view.focus();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(view).toBeHidden();
      await expect(status).toBeFocused();
      await page.setViewportSize({ width, height: 900 });
      await expect(view).toBeVisible();
      await status.focus();
      await page.keyboard.press(next);
      await expect(view).toBeFocused();
      await page.keyboard.press('Enter');
      const heading = panel.locator('[data-regression-results] > h3');
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await page.keyboard.press(next);
      await expect(resultSummary).toBeFocused();
      await page.keyboard.press('Enter');
    } else await resultSummary.click();
    const checks = result.getByRole('table', { name: 'Check results' });
    const stackedHeading = result.getByRole('heading', { name: 'Working recipe checks', exact: true });
    if (width === 1280) {
      await expect(checks.getByRole('columnheader')).toHaveText(['Check', 'Baseline', 'Working recipe']);
      await expect(checks.getByRole('rowheader')).toHaveAccessibleName('Check 2');
      const row = (name: string) => checks.getByRole('row').filter({ has: page.getByRole('rowheader', { name, exact: true }) });
      const outcomes = row('Check 2').getByRole('cell');
      await expect(outcomes.first()).toHaveText('passed');
      await expect(outcomes.last()).toContainText('The value differs from the expected value.');
      await expect(outcomes.last()).toContainText('sequential · count · output');
      await expect(evidenceValue(outcomes.last(), 'Expected')).toHaveText('0');
      await expect(evidenceValue(outcomes.last(), 'Actual')).toHaveText('2');

      await result.getByRole('button', { name: 'Go to test case', exact: true }).focus();
      await page.keyboard.press(next);
      await expect(result.getByRole('button', { name: 'Go to check 2', exact: true })).toBeFocused();
      await page.keyboard.press(next);
      const evidence = result.locator('pre').first();
      await expect(evidence).toBeFocused();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(stackedHeading).toBeVisible();
      await expect(checks).toHaveCount(0);
      await expect(evidence).toBeFocused();
      expect(JSON.parse(await evidence.innerText())).toEqual({ present: true, actual: 2 });
      await page.setViewportSize({ width, height: 900 });
      await expect(checks).toBeVisible();
      await expect(evidence).toBeFocused();
      const stepJump = outcomes.last().getByRole('button', { name: 'View step change for Check 2 · count', exact: true });
      await stepJump.press('Enter');
      await expect(result.getByRole('heading', { name: 'sequential · count · changed: input, output', exact: true })).toBeFocused();
      await result.getByRole('button', { name: 'Back to check result', exact: true }).press('Enter');
      await expect(stepJump).toBeFocused();
    } else {
      await expect(stackedHeading).toBeVisible();
      await expect(checks).toHaveCount(0);
    }
    await expect(result).toContainText('changed: input, output');
    const comparison = result.locator('.recipe-editor-regression-comparison');
    const fields = result.getByRole('table', { name: 'Changed step values', exact: true });
    const full = result.getByText('Full step details', { exact: true });
    if (width === 1280) {
      await expect(fields.getByRole('rowheader', { name: 'Input', exact: true })).toBeVisible();
      const output = fields.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Output', exact: true }) });
      await expect(output.getByRole('cell')).toHaveText(['0', '2']);
      await expect(comparison).toBeHidden();
      await full.press('Enter');
    } else {
      await expect(fields).toBeHidden();
      await expect(full).toBeHidden();
    }
    await expect(comparison).toBeVisible();
    await expect(comparison).toContainText('Before · position 1');
    await expect(comparison).toContainText('After · position 1');
    const payloads = comparison.locator('pre');
    await expect(payloads).toHaveCount(2);
    await expect(payloads.first()).toContainText('"output": 0');
    await expect(payloads.last()).toContainText('"output": 2');
    const sideBySide = () => payloads.evaluateAll(([before, after]) => {
      const first = before.getBoundingClientRect();
      const second = after.getBoundingClientRect();
      return first.right <= second.left && first.top < second.bottom && second.top < first.bottom;
    });
    await expect.poll(sideBySide).toBe(width === 1280);
    if (width === 1280) {
      await payloads.first().focus();
      await page.keyboard.press(next);
      for (const viewport of [{ width: 390, height: 844 }, { width, height: 900 }]) {
        await expect(payloads.last()).toBeFocused();
        await page.setViewportSize(viewport);
        await expect.poll(sideBySide).toBe(viewport.width === 1280);
        await expect(payloads.last()).toBeFocused();
        await expect(result).toHaveJSProperty('open', true);
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.reload(); await panel.locator('summary').first().click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toHaveValue('Empty input');
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('Working recipe: 1 passed, 0 failed.');
  });
  test(`historical suites keep their own baseline and assertions at ${width}px`,async ({ page, browserName }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await saveCase(page);
    await workingInput(page).fill('[1,2]'); await workingInput(page).press('Tab');
    await panel.getByRole('button',{ name: 'Use working recipe as baseline',exact: true }).click();
    await panel.getByRole('textbox',{ name: 'Expected value (JSON)',exact: true }).fill('2');
    await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 2.');
    const version = panel.getByRole('combobox', { name: 'Saved test version', exact: true });
    await version.selectOption('1');
    await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
    await expect(panel.getByText(/^Viewing version 1\. Latest version: 2\./)).toBeVisible();
    await version.focus();
    await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
    await expect(panel.getByRole('textbox', { name: 'Test suite name', exact: true })).toBeFocused();
    await expect(panel.getByRole('textbox',{ name: 'Expected value (JSON)',exact: true })).toHaveValue('0');
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('0 passed, 1 failed');
    if (width === 1280) {
      const result = panel.locator('[data-regression-results] > details');
      await result.locator(':scope > summary').press('Enter');
      await expect(evidenceValue(result.getByRole('table', { name: 'Check results', exact: true }), 'Expected')).toHaveText('0');
    }
    await version.selectOption('2');
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('1 passed, 0 failed. 0 cases changed.');
  });
  test(`save retry reuses its request and unfinished JSON never reports a passing suite at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page,'lost');
    await panel.getByRole('textbox',{ name: 'Case name',exact: true }).fill('Keep my case');
    await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('Save reply lost.');
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toHaveValue('Keep my case');
    await panel.getByRole('button',{ name: 'Retry saving version',exact: true }).click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 1.');
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-regression-browser')!).head)).toBe(1);
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('1 passed');
    const sample = panel.getByRole('textbox',{ name: 'Sample data (JSON)',exact: true });
    await sample.fill('{');
    await expect(panel.getByRole('button',{ name: 'Run test suite',exact: true })).toBeDisabled();
    await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(sample).toHaveValue('{');
    const results = panel.locator('[data-regression-results]');
    if (width === 1280) {
      await expect(sample).toBeFocused();
      await expect(sample).toHaveAccessibleDescription('Enter valid JSON.');
      await expect(results.locator('[data-regression-result-note]')).toContainText('Recipe or tests changed since this run.');
    } else await expect(results).toHaveCount(0);
  });
  test(`cancellation clears the result and working edits during a run mark it stale at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page,'slow'); let panel = await saveCase(page);
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    const actions = width === 1280 ? panel.getByRole('group', { name: 'Test suite actions', exact: true }) : panel;
    const cancel = actions.getByRole('button',{ name: 'Cancel suite',exact: true });
    if (width === 1280) {
      await expect(cancel).toBeFocused();
      await expect(cancel).toBeInViewport({ ratio: 1 });
    }
    await cancel.press('Enter');
    await expect(panel.getByRole('alert')).toContainText('Test suite cancelled.'); await expect(panel.locator('[data-regression-results]')).toHaveCount(0);
    await page.goto('/kitchen-harness.html?surface=recipe&fixture=regression&regression=defer');
    panel = page.locator('[data-recipe-regression]'); await panel.locator('summary').first().click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Loaded test version 1.');
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await workingInput(page).fill('[1]'); await workingInput(page).press('Tab');
    await expect(panel.locator('[data-regression-status]')).toHaveAttribute('data-state','stale');
    await expect(panel.locator('[data-regression-status]')).toContainText('Recipe changed since this suite started.');
  });
  test(`check editing retains keyboard focus and test-save shortcuts do not save the recipe at ${width}px`,async ({ page, browserName }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page);
    await panel.getByRole('button',{ name: 'Duplicate case',exact: true }).press('Enter');
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toBeFocused();
    await panel.getByRole('button',{ name: 'Remove case',exact: true }).press('Enter');
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toBeFocused();
    const add = panel.getByRole('button', { name: 'Add check', exact: true });
    const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    if (width === 1280) {
      await page.keyboard.press(next);
      await expect(add).toBeFocused();
      const addBeforeSample = () => add.evaluate(button => {
        const sample = button.closest('fieldset')!.querySelector('[aria-label="Sample data (JSON)"]')!;
        return Boolean(button.compareDocumentPosition(sample) & Node.DOCUMENT_POSITION_FOLLOWING);
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect.poll(addBeforeSample).toBe(false);
      await expect(add).toBeFocused();
      await page.keyboard.press(`Shift+${next}`);
      await expect(panel.getByRole('combobox', { name: 'Expected recipe status', exact: true })).toBeFocused();
      await page.keyboard.press(next);
      await expect(add).toBeFocused();
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(addBeforeSample).toBe(true);
      await expect(add).toBeFocused();
    }
    await add.press('Enter');
    await expect(panel.getByRole('combobox',{ name: 'Check type',exact: true })).toBeFocused();
    await panel.getByRole('button',{ name: 'Add check',exact: true }).press('Enter');
    await expect(panel.getByRole('combobox',{ name: 'Check type',exact: true }).last()).toBeFocused();
    await panel.getByRole('button',{ name: 'Remove check',exact: true }).last().press('Enter');
    await expect(panel.getByRole('combobox',{ name: 'Check type',exact: true })).toBeFocused();
    await panel.getByRole('button',{ name: 'Remove check',exact: true }).press('Enter');
    await expect(panel.getByRole('button',{ name: 'Add check',exact: true })).toBeFocused();
    await panel.getByRole('button',{ name: 'Add check',exact: true }).press('Enter');
    const kind = panel.getByRole('combobox', { name: 'Check type', exact: true });
    if (width === 1280) {
      const expected = panel.getByRole('textbox', { name: 'Expected value (JSON)', exact: true });
      for (const control of [
        panel.getByRole('combobox', { name: 'Step phase', exact: true }),
        panel.getByRole('textbox', { name: 'Step id', exact: true }),
        panel.getByRole('combobox', { name: 'Value to check', exact: true }),
        panel.getByRole('textbox', { name: 'Value path (JSON array)', exact: true }),
        expected,
      ]) {
        await page.keyboard.press(next);
        await expect(control).toBeFocused();
      }
      const value = '{"count":3}';
      await expected.fill(value);
      await expected.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(2, 7, 'backward'));
      for (const viewport of [{ width: 390, height: 844 }, { width, height: 620 }]) {
        await page.setViewportSize(viewport);
        await expect(expected).toBeFocused();
        await expect(expected).toHaveValue(value);
        expect(await expected.evaluate((field: HTMLTextAreaElement) =>
          [field.selectionStart, field.selectionEnd, field.selectionDirection],
        )).toEqual([2, 7, 'backward']);
      }
    }
    await kind.focus();
    await kind.selectOption('step_status');
    await expect(kind).toBeFocused();
    await panel.getByRole('textbox',{ name: 'Case name',exact: true }).fill('Keyboard case');
    await panel.getByRole('textbox',{ name: 'Case name',exact: true }).press('ControlOrMeta+s');
    await expect(panel.locator('[data-regression-status]')).toContainText('Saved test version 1.');
    expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
    await panel.getByRole('button',{ name: 'Run test suite',exact: true }).click();
    await expect(panel.locator('[data-regression-results]')).toContainText('1 passed, 0 failed');
    page.once('dialog',dialog => dialog.accept()); await panel.getByRole('button',{ name: 'Delete saved tests',exact: true }).click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Saved tests deleted.');
    expect(await page.evaluate(() => window.__harness.recipeSaveBodies.length)).toBe(0);
  });
  test(`a late save reply cannot authorize overwriting a newer tab at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page,'superseded');
    await panel.getByRole('textbox',{ name: 'Case name',exact: true }).fill('My case');
    await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
    await expect(panel.locator('[data-regression-status]')).toContainText('Newer tests exist');
    await panel.getByRole('textbox',{ name: 'Case name',exact: true }).fill('Keep my edits');
    await panel.getByRole('button',{ name: 'Save test version',exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('Tests changed in another tab');
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toHaveValue('Keep my edits');
    page.once('dialog',dialog => dialog.accept()); await panel.getByRole('button',{ name: 'Load saved tests',exact: true }).click();
    await expect(panel.getByRole('textbox',{ name: 'Case name',exact: true })).toHaveValue('Other tab case');
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('recued-regression-browser')!).head)).toBe(2);
  });
}
