import { expect,test,type Page } from '@playwright/test';
const open = async (page: Page,scenario = '') => {
  await page.goto('/recipe-run-capture-harness.html?scenario=' + scenario);
  const panel = page.locator('[data-recipe-run-capture]'); await panel.locator('summary').first().click();
  await expect(panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true })).toBeEnabled();
  await panel.getByRole('textbox',{ name: 'Run settings and event context (JSON)',exact: true }).fill(JSON.stringify({ config: { rows: [1,2],api_key: 'private-token' },context: {} })); return panel;
};
const capture = async (page: Page) => {
  const panel = page.locator('[data-recipe-run-capture]'); await panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true }).click();
  await expect(panel.getByRole('textbox',{ name: 'Captured test case (JSON)',exact: true })).toBeVisible(); return panel;
};
const saved = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('recipe-capture-fixture')!));

test('the desktop tests and releases menu keeps focus on navigation and first reads', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  await page.setViewportSize(desktop);
  await page.goto('/recipe-run-capture-harness.html?scenario=outline-navigation');
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const search = outline.getByRole('searchbox', { name: 'Search the steps' });
  const trigger = outline.getByRole('button', { name: 'Tests & releases', exact: true });
  const menu = outline.getByRole('group', { name: 'Tests & releases', exact: true });
  const releaseRead = (kind: 'captures' | 'tests') => page.evaluate(key => {
    const fixture = (window as unknown as { captureFixture: { releaseRead(kind: 'captures' | 'tests'): boolean } }).captureFixture;
    return fixture.releaseRead(key);
  }, kind);

  await search.fill('count');
  await trigger.press('Enter');
  await expect(menu.getByRole('button')).toHaveText(['Sample test', 'Saved recipe tests', 'Capture a run']);
  await expect(menu.getByRole('button', { name: 'Sample test', exact: true })).toBeFocused();
  await page.keyboard.press(browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab');
  await expect(menu.getByRole('button', { name: 'Saved recipe tests', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  await trigger.press('Enter');
  await expect(menu.getByRole('button').first()).toBeFocused();
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(menu).toBeHidden();
  await expect(outline.getByRole('button', { name: 'Sample test', exact: true })).toBeFocused();
  await expect(search).toHaveValue('count');
  await page.setViewportSize(desktop);
  await expect(trigger).toBeFocused();

  await trigger.press('Enter');
  await menu.getByRole('button', { name: 'Capture a run', exact: true }).press('Enter');
  const capture = page.locator('[data-recipe-run-capture]');
  const heading = capture.locator(':scope > summary');
  await expect(heading).toBeFocused();
  await expect(capture.locator('[data-capture-status]')).toContainText('Working on the captured run');
  expect(await releaseRead('captures')).toBe(true);
  await expect(capture.locator('[data-capture-status]')).toContainText('Captured runs reloaded');
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect.poll(() => heading.evaluate(node => {
    const topbar = document.querySelector('.recipe-editor-topbar')!;
    return node.getBoundingClientRect().top >= topbar.getBoundingClientRect().bottom;
  })).toBe(true);

  await trigger.press('Enter');
  await menu.getByRole('button', { name: 'Saved recipe tests', exact: true }).press('Enter');
  const tests = page.locator('[data-recipe-regression]');
  await expect(tests.locator(':scope > summary')).toBeFocused();
  await expect(tests.locator('[data-regression-status]')).toContainText('Loading or saving tests');
  const name = page.getByRole('textbox', { name: 'Recipe name', exact: true });
  await name.fill('Captured fixture draft');
  await name.evaluate((node: HTMLInputElement) => node.setSelectionRange(0, 8, 'backward'));
  expect(await releaseRead('tests')).toBe(true);
  await expect(tests.locator('[data-regression-status]')).toContainText('No saved tests yet');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Captured fixture draft');
  expect(await name.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd, node.selectionDirection]))
    .toEqual([0, 8, 'backward']);
  expect(await saved(page)).toBeNull();
});

test('short desktop Tests & releases keeps test panels reachable from the sticky header', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 220 });
  await page.goto('/recipe-run-capture-harness.html?scenario=outline-navigation');

  const header = page.getByRole('region', { name: 'Recipe editor buttons' });
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const headerTrigger = header.getByRole('button', { name: 'Tests & releases', exact: true });
  const outlineTrigger = outline.getByRole('button', { name: 'Tests & releases', exact: true });
  const menu = page.getByRole('group', { name: 'Tests & releases', exact: true });
  const sample = menu.getByRole('button', { name: 'Sample test', exact: true });
  const captureLink = menu.getByRole('button', { name: 'Capture a run', exact: true });

  await expect(header.getByRole('button', { name: 'Find step', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(headerTrigger).toBeInViewport({ ratio: 1 });
  await expect(outlineTrigger).toHaveCount(0);
  await headerTrigger.press('Enter');
  await expect(sample).toBeFocused();
  await expect(captureLink).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(headerTrigger).toBeFocused();

  await headerTrigger.press('Enter');
  await captureLink.click();
  const heading = page.locator('[data-recipe-run-capture] > summary');
  await expect(menu).toBeHidden();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect.poll(() => heading.evaluate(node => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 1));
  })).toBe(true);

  await headerTrigger.press('Enter');
  await expect(sample).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(menu).toBeHidden();
  await expect(headerTrigger).toHaveCount(0);
  await expect(outlineTrigger).toBeFocused();
  await expect(outlineTrigger).toBeInViewport({ ratio: 1 });
});

test('the desktop capture setup keeps Run in view and submits the settings after resize', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await page.goto('/recipe-run-capture-harness.html');
  const outline = page.getByRole('navigation', { name: 'The steps in this Recipe' });
  const menuName = 'Tests & releases';
  const revealCapture = async () => {
    await outline.getByRole('button', { name: menuName, exact: true }).press('Enter');
    await outline.getByRole('group', { name: menuName, exact: true })
      .getByRole('button', { name: 'Capture a run', exact: true }).press('Enter');
  };
  await revealCapture();

  const panel = page.locator('[data-recipe-run-capture]');
  const run = panel.getByRole('button', { name: 'Run installed recipe and capture', exact: true });
  const reload = panel.getByRole('button', { name: 'Reload captured runs', exact: true });
  const settings = panel.getByRole('textbox', { name: 'Run settings and event context (JSON)', exact: true });
  await expect(panel.locator('[data-capture-status]')).toContainText('Captured runs reloaded');
  // Revisit the loaded panel to align its setup below the editor toolbar.
  await revealCapture();
  await expect(panel.locator(':scope > summary')).toBeFocused();
  await expect(run).toBeInViewport({ ratio: 1 });

  const request = { config: { rows: [2, 4, 6] }, context: { event: { source: 'fixture' } } };
  const draft = JSON.stringify(request, null, 2);
  await settings.fill(draft);
  await settings.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(4, 19, 'backward'));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(settings).toBeFocused();
    await expect(settings).toHaveValue(draft);
    expect(await settings.evaluate((input: HTMLTextAreaElement) =>
      [input.selectionStart, input.selectionEnd, input.selectionDirection])).toEqual([4, 19, 'backward']);
  }

  await page.keyboard.press(next);
  await expect(run).toBeFocused();
  await page.keyboard.press(next);
  await expect(reload).toBeFocused();
  await page.keyboard.press(`Shift+${next}`);
  await expect(run).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('textbox', { name: 'Captured test case (JSON)', exact: true })).toBeVisible();
  const state = await saved(page);
  expect(state.runs).toBe(1);
  expect(Object.values(state.requests)).toEqual([{ recipe_id: 'capture-fixture', ...request }]);
});

test('a desktop capture review follows the selected capture and respects movement during the read', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  await open(page);
  await capture(page);
  await page.reload();

  const panel = page.locator('[data-recipe-run-capture]');
  await panel.locator(':scope > summary').press('Enter');
  const review = panel.getByRole('button', { name: 'Review capture', exact: true });
  const status = panel.locator('[data-capture-status]');
  const metadata = panel.locator('[data-capture-review-start]');
  const definition = panel.getByText('Captured recipe definition', { exact: true });
  const name = page.getByRole('textbox', { name: 'Recipe name', exact: true });
  const scrollTop = () => page.evaluate(() => document.scrollingElement!.scrollTop);
  const startRead = async () => {
    await review.scrollIntoViewIfNeeded();
    await review.evaluate(button => button.focus({ preventScroll: true }));
    await page.evaluate(() => {
      const fixture = (window as unknown as { captureFixture: { holdNextRead(kind: 'capture'): void } }).captureFixture;
      fixture.holdNextRead('capture');
    });
    await page.keyboard.press('Enter');
    await expect(status).toContainText('Working on the captured run');
    await expect(status).toBeFocused();
  };
  const finishRead = async () => {
    expect(await page.evaluate(() => {
      const fixture = (window as unknown as { captureFixture: { releaseRead(kind: 'capture'): boolean } }).captureFixture;
      return fixture.releaseRead('capture');
    })).toBe(true);
    await expect(status).toContainText('Review the captured case');
  };

  await startRead();
  await finishRead();
  await expect(metadata).toBeFocused();
  await expect(metadata).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText(/^Live run outcome: passed\./)).toBeInViewport({ ratio: 1 });
  await expect(definition).toBeInViewport({ ratio: 1 });
  await expect.poll(() => metadata.evaluate(node =>
    node.getBoundingClientRect().top >= document.querySelector('.recipe-editor-topbar')!.getBoundingClientRect().bottom,
  )).toBe(true);
  const importButton = panel.getByRole('button', { name: 'Import into saved tests', exact: true });
  await expect(importButton).toBeDisabled();
  await expect(panel.getByRole('textbox', { name: 'Captured test case (JSON)', exact: true })).toBeInViewport({ ratio: 0.4 });
  await page.setViewportSize({ ...desktop, height: 620 });
  await expect(panel.locator('[data-capture-ack]').locator('..')).toBeInViewport({ ratio: 1 });
  await expect(importButton).toBeInViewport({ ratio: 1 });
  await expect(importButton).toBeDisabled();
  await page.setViewportSize(desktop);

  await page.keyboard.press(next);
  await expect(panel.getByRole('link', { name: 'Open Logs for run details', exact: true })).toBeFocused();
  await page.keyboard.press(next);
  await expect(definition).toBeFocused();
  await page.keyboard.press('Enter');
  const capturedRecipe = definition.locator('..');
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(capturedRecipe).toHaveAttribute('open', '');
    await expect(definition).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(capturedRecipe).not.toHaveAttribute('open', '');

  for (const move of ['focus', 'scroll']) {
    await startRead();
    if (move === 'focus') {
      await name.evaluate((field: HTMLInputElement) => {
        field.focus({ preventScroll: true });
        field.setSelectionRange(0, 8, 'backward');
      });
    } else {
      expect(await scrollTop()).toBeGreaterThan(0);
      await page.evaluate(() => { document.scrollingElement!.scrollTop = 0; });
      await expect(status).toBeFocused();
    }
    const readingPosition = await scrollTop();
    await finishRead();
    await expect(metadata).not.toBeFocused();
    await expect.poll(async () => Math.abs(await scrollTop() - readingPosition)).toBeLessThan(2);
    if (move === 'focus') {
      await expect(name).toBeFocused();
      expect(await name.evaluate((field: HTMLInputElement) =>
        [field.selectionStart, field.selectionEnd, field.selectionDirection],
      )).toEqual([0, 8, 'backward']);
    } else {
      await expect(status).toBeFocused();
      await expect(metadata).not.toBeInViewport();
    }
  }
  expect((await saved(page)).runs).toBe(1);
  expect((await saved(page)).imports).toBe(0);
});

test('the desktop import confirmation opens the saved case among identically named cases', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 520 };
  const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.setViewportSize(desktop);
  const panel = await open(page);
  const tests = page.locator('[data-recipe-regression]');
  const heading = tests.locator(':scope > summary');
  const caseName = 'Recorded count';
  await heading.press('Enter');
  await expect(tests.locator('[data-regression-status]')).toContainText('No saved tests yet');
  await tests.getByRole('textbox', { name: 'Case name', exact: true }).fill(caseName);
  await tests.getByRole('button', { name: 'Save test version', exact: true }).click();
  await expect(tests.locator('[data-regression-status]')).toContainText('Saved test version 1');
  await heading.press('Enter');

  await capture(page);
  const field = panel.getByRole('textbox', { name: 'Captured test case (JSON)', exact: true });
  const draft = JSON.parse(await field.inputValue());
  draft.name = caseName;
  await field.fill(JSON.stringify(draft));
  const openTest = panel.getByRole('button', { name: 'Open saved test', exact: true });
  await expect(openTest).toBeHidden();
  await panel.locator('[data-capture-ack]').check();
  await page.evaluate(() => {
    const fixture = (window as unknown as { captureFixture: { holdNextRead(kind: 'tests'): void } }).captureFixture;
    fixture.holdNextRead('tests');
  });
  await panel.getByRole('button', { name: 'Import into saved tests', exact: true }).click();
  const confirmation = panel.locator('[data-capture-status]');
  await expect(confirmation).toContainText('Imported captured case in saved test version 2');
  await expect(confirmation).toBeFocused();
  await expect(openTest).toBeHidden();
  expect(await page.evaluate(() => {
    const fixture = (window as unknown as { captureFixture: { releaseRead(kind: 'tests'): boolean } }).captureFixture;
    return fixture.releaseRead('tests');
  })).toBe(true);
  await expect(openTest).toBeInViewport({ ratio: 1 });
  await expect(confirmation).toBeFocused();
  await expect(tests).not.toHaveAttribute('open', '');

  await openTest.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(openTest).toBeHidden();
  await expect(confirmation).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(openTest).toBeVisible();
  await page.keyboard.press(next);
  await expect(openTest).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(heading).toBeFocused();
  await expect.poll(() => heading.evaluate(node =>
    node.getBoundingClientRect().top >= document.querySelector('.recipe-editor-topbar')!.getBoundingClientRect().bottom,
  )).toBe(true);
  const run = tests.getByRole('button', { name: 'Run test suite', exact: true });
  await expect(run).toBeEnabled();
  await expect(run).toBeInViewport({ ratio: 1 });
  const name = tests.getByRole('textbox', { name: 'Case name', exact: true });
  await expect(name).toBeInViewport({ ratio: 1 });
  await expect(tests.getByRole('button', { name: 'Add check', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(tests.getByRole('button', { name: 'Add case', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(tests.getByRole('button', { name: 'Duplicate case', exact: true })).toBeInViewport({ ratio: 1 });
  const choices = tests.getByRole('button', { name: caseName, exact: true });
  await expect(choices).toHaveCount(2);
  await expect(choices.first()).toHaveAttribute('aria-pressed', 'false');
  await expect(choices.last()).toHaveAttribute('aria-pressed', 'true');
  const sample = await tests.getByRole('textbox', { name: 'Sample data (JSON)', exact: true }).inputValue();
  expect(JSON.parse(sample)).toEqual(draft.sample);
  await expect(tests.locator('[data-regression-results]')).toHaveCount(0);
  const state = await saved(page);
  expect(state.imports).toBe(1);
  expect(state.suite.version.suite.cases[1].id).toBe(draft.id);

  await name.fill('Keep this suite edit');
  await expect(openTest).toBeHidden();
  await expect(name).toBeFocused();
  await expect(run).toBeDisabled();
});

for (const width of [280,1280]) {
  test(`a usable test draft does not imply the live recipe succeeded at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page,'failed'); const panel = await capture(page);
    await expect(panel).toContainText('Live run outcome: failed.');
    expect((await saved(page)).runs).toBe(1);
    const value = JSON.parse(await panel.getByRole('textbox',{ name: 'Captured test case (JSON)' }).inputValue());
    expect(value.assertions[0]).toEqual({ kind: 'run_status',expected: 'failed' });
    await expect(panel.getByRole('button',{ name: 'Import into saved tests',exact: true })).toBeDisabled();
  });

  test(`capture requires review, sanitizes data and imports into the real saved-test editor at ${width}px`,async ({ page, browserName }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await capture(page);
    const field = panel.getByRole('textbox',{ name: 'Captured test case (JSON)',exact: true });
    const draft = JSON.parse(await field.inputValue()); expect(draft.sample.config.api_key).toBe('[redacted]'); expect(draft.sample.config.rows).toEqual([1,2]);
    const ack = panel.locator('[data-capture-ack]');
    const button = panel.getByRole('button',{ name: 'Import into saved tests',exact: true });
    await expect(button).toBeDisabled();
    draft.name = 'Draft before review';
    const content = JSON.stringify(draft, null, 2);
    await field.fill(content);
    await expect(field).toBeFocused();
    const beside = () => field.evaluate(editor => {
      const guidance = editor.closest('[data-recipe-run-capture]')!.querySelector('.recipe-editor-capture-guidance > p')!;
      const input = editor.getBoundingClientRect();
      const note = guidance.getBoundingClientRect();
      return input.right <= note.left && input.top < note.bottom && note.top < input.bottom;
    });
    await expect.poll(beside).toBe(width === 1280);
    if (width === 1280) {
      await field.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(4, 24, 'backward'));
      for (const viewport of [{ width: 390, height: 844 }, { width, height: 900 }]) {
        await page.setViewportSize(viewport);
        await expect.poll(beside).toBe(viewport.width === 1280);
        await expect(field).toBeFocused();
        await expect(field).toHaveValue(content);
        expect(await field.evaluate(node => {
          const input = node as HTMLTextAreaElement;
          return [input.selectionStart, input.selectionEnd, input.selectionDirection];
        })).toEqual([4, 24, 'backward']);
      }
    }
    const next = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await page.keyboard.press(next);
    await expect(ack).toBeFocused();
    await page.keyboard.press('Space');
    await expect(ack).toBeChecked();
    await expect(button).toBeEnabled();
    await page.keyboard.press(next);
    await expect(button).toBeFocused();
    draft.name = 'Recorded count';
    await field.fill(JSON.stringify(draft, null, 2));
    await expect(ack).not.toBeChecked();
    await expect(button).toBeDisabled();
    await ack.check();
    await button.click(); await expect(panel.locator('[data-capture-status]')).toContainText('Imported captured case');
    const state = await saved(page); expect(state.runs).toBe(1); expect(state.imports).toBe(1); expect(state.suite.version.suite.cases[0].name).toBe('Recorded count');
    draft.name = 'A later capture edit'; await field.fill(JSON.stringify(draft)); await panel.locator('[data-capture-ack]').check();
    await expect(button).toBeDisabled(); expect((await saved(page)).imports).toBe(1);
    const tests = page.locator('[data-recipe-regression]'); await tests.locator('summary').first().click();
    await tests.getByRole('button',{ name: 'Run test suite',exact: true }).click(); await expect(tests.locator('[data-regression-results]')).toContainText('1 passed, 0 failed');
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
  test(`lost live-run replies recover the capture without repeating execution at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page,'lost-run');
    await panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true }).click(); await expect(panel.getByRole('alert')).toContainText('Run reply lost');
    await panel.getByRole('button',{ name: 'Review capture',exact: true }).click(); await expect(panel.getByRole('textbox',{ name: 'Captured test case (JSON)' })).toBeVisible();
    expect((await saved(page)).runs).toBe(1);
  });
  test(`lost import replies retry the exact write once at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page,'lost-import'); const panel = await capture(page);
    await panel.locator('[data-capture-ack]').check(); await panel.getByRole('button',{ name: 'Import into saved tests',exact: true }).click();
    await expect(panel.getByRole('alert')).toContainText('Import reply lost'); await panel.getByRole('button',{ name: 'Retry importing case',exact: true }).click();
    await expect(panel.locator('[data-capture-status]')).toContainText('Imported captured case'); expect((await saved(page)).imports).toBe(1);
    const openTest = panel.getByRole('button', { name: 'Open saved test', exact: true });
    if (width === 1280) await expect(openTest).toBeVisible();
    else await expect(openTest).toBeHidden();
  });
  test(`saved-test drafts hold importing without losing the focused case edit at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await capture(page);
    await panel.locator('[data-capture-ack]').check(); const tests = page.locator('[data-recipe-regression]'); await tests.locator('summary').first().click();
    const field = tests.getByRole('textbox',{ name: 'Case name',exact: true }); await field.fill('Keep saved-test draft'); await expect(field).toBeFocused();
    await expect(panel.getByRole('button',{ name: 'Import into saved tests',exact: true })).toBeDisabled(); expect((await saved(page)).imports).toBe(0);
  });
  test(`an incomplete held run cannot become a saved case at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page,'held');
    await panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true }).click(); await expect(panel.locator('[data-capture-status]')).toContainText('cannot be imported');
    await expect(panel.getByRole('button',{ name: 'Import into saved tests',exact: true })).toHaveCount(0); expect((await saved(page)).imports).toBe(0);
  });
  test(`a newer saved suite requires a fresh capture review at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await capture(page); await panel.locator('[data-capture-ack]').check();
    await page.evaluate(() => { const key = 'recipe-capture-fixture',state = JSON.parse(sessionStorage.getItem(key)!); state.suite.head_revision++; sessionStorage.setItem(key,JSON.stringify(state)); });
    await panel.getByRole('button',{ name: 'Import into saved tests',exact: true }).click(); await expect(panel.getByRole('alert')).toContainText('Saved tests changed'); expect((await saved(page)).imports).toBe(0);
  });
  test(`expiry holds importing while preserving unfinished capture JSON at ${width}px`,async ({ page }) => {
    await page.clock.install(); await page.setViewportSize({ width,height: 900 }); await open(page); const panel = await capture(page);
    const field = panel.getByRole('textbox',{ name: 'Captured test case (JSON)' }), value = JSON.parse(await field.inputValue()); value.name = 'Keep expired draft';
    await field.fill(JSON.stringify(value)); await panel.locator('[data-capture-ack]').check();
    await page.clock.fastForward(600_002); await expect(panel.getByRole('button',{ name: 'Import into saved tests',exact: true })).toBeDisabled();
    expect(JSON.parse(await field.inputValue()).name).toBe('Keep expired draft');
    await expect(panel.locator('[data-capture-status]')).toContainText('expired');
  });
  test(`reloading resumes a capture and asks for fresh acknowledgement at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); await open(page); await capture(page); await page.reload();
    const panel = page.locator('[data-recipe-run-capture]'); await panel.locator('summary').first().click();
    await panel.getByRole('button',{ name: 'Review capture',exact: true }).click(); await expect(panel.locator('[data-capture-ack]')).not.toBeChecked();
    await expect(panel.getByRole('button',{ name: 'Import into saved tests',exact: true })).toBeDisabled(); expect((await saved(page)).runs).toBe(1);
  });
  test(`running capture joins the editor leave guard and holds another start at ${width}px`,async ({ page }) => {
    await page.setViewportSize({ width,height: 900 }); const panel = await open(page,'slow');
    await panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true }).click();
    expect(await page.evaluate(() => (window as any).captureFixture.hasInFlightWork())).toBe(true);
    await expect(panel.getByRole('button',{ name: 'Run installed recipe and capture',exact: true })).toBeDisabled();
    await expect(panel.getByRole('textbox',{ name: 'Captured test case (JSON)' })).toBeVisible(); expect((await saved(page)).runs).toBe(1);
  });
}
