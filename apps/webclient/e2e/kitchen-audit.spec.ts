import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { expect, test } from '@playwright/test';

const url = `${HARNESS_ORIGIN}/kitchen-harness.html?surface=recipe&fixture=editor`;

test('reference choices respect parallel prefetch and sequential execution order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(url.replace('fixture=editor', 'fixture=parallel'));
  const prefetch = page.locator('[data-recued-recipe-editor-step="second"] [data-recued-recipe-editor-field="input:query"]');
  const sequential = page.locator('[data-recued-recipe-editor-step="filter"] [data-recued-recipe-editor-field="param:array"]');
  const picker = (field: typeof prefetch) => field.locator('..').getByRole('button', { name: /^Point at something else/ });
  const outputs = page.getByRole('dialog', { name: /^Choose a reference for/ }).getByRole('group', { name: 'Step outputs' });
  const choice = (id: string) => outputs.getByRole('option', { name: id, exact: true });

  await picker(prefetch).press('Enter');
  await expect(choice('gate')).toBeVisible();
  await expect(choice('first')).toHaveCount(0);
  await expect(choice('read')).toHaveCount(0);
  await choice('gate').click();
  await expect(prefetch).toHaveValue('{{trigger.gate}}');

  await picker(sequential).press('Enter');
  for (const id of ['first', 'second', 'read']) await expect(choice(id)).toBeVisible();
  await expect(choice('count')).toHaveCount(0);
});

test('edits invalidate visible validation feedback without moving focus', async ({ page }) => {
  await page.goto(url);
  await page.locator('[data-recued-recipe-editor-validate]').click();
  await expect(page.locator('[data-recued-recipe-editor-status]')).toHaveText('Valid');
  const name = page.locator('[data-recued-recipe-editor-field="recipe_name"]');
  await name.fill('Changed recipe');
  await expect(name).toBeFocused();
  await expect(page.locator('[data-recued-recipe-editor-valid]')).toHaveCount(0);
  await expect(page.locator('[data-recued-recipe-editor-status]')).toHaveText('You have changes. Check them, or save.');
  const array = page.locator('[data-recued-recipe-editor-step="filter"] [data-recued-recipe-editor-field="param:array"]');
  await array.fill('[1,');
  await page.locator('[data-recued-recipe-editor-validate]').click();
  await expect(page.getByRole('button', { name: 'Fix steps[1].array' })).toBeVisible();
  await array.fill('[1]');
  await expect(array).toBeFocused();
  await expect(page.locator('[data-recued-recipe-editor-issues]')).toHaveCount(0);
  await expect(page.locator('[data-recued-recipe-outline-step][data-has-error]')).toHaveCount(0);
});

test('queued disclosure events from replaced cards cannot collapse the active editor', async ({ page }) => {
  await page.goto(url);
  await page.evaluate(() => {
    const obsolete = document.querySelector('[data-recued-recipe-editor-step="read"]')!;
    document.querySelector<HTMLButtonElement>('[data-recued-recipe-editor-validate]')!.click();
    obsolete.removeAttribute('open');
    obsolete.dispatchEvent(new Event('toggle'));
  });
  await expect(page.locator('[data-recued-recipe-editor-status]')).toHaveText('Valid');
  await expect(page.locator('[data-recued-recipe-editor-step="read"]')).toHaveAttribute('open', '');
});

test('draft recovery uses the saved revision and undo returns to a clean document', async ({ page }) => {
  await page.goto(url + '&recovery');
  const value = page.locator('[data-recued-recipe-editor-step="filter"] [data-recued-recipe-editor-field="param:value"]');
  await value.fill('20');
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect(page.locator('[data-recued-recipe-editor-status]')).toContainText('v2');
  await value.fill('30');
  await page.waitForFunction(() => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith('recued.kitchen.draft.v1:'));
    return key && JSON.parse(sessionStorage.getItem(key)!).base.version === 2;
  });
  await page.locator('[data-recued-recipe-undo]').click();
  await expect(value).toHaveValue('20');
  await page.keyboard.press('Control+s');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies)).toHaveLength(1);
});

test('D-410 ruling 17 — a Save cancelled at the warning leaves the editor as it was, saying nothing; Save then saves',
  async ({ page }) => {
  await page.goto(url + '&save=cancelled');
  const value = page.locator('[data-recued-recipe-editor-step="filter"] [data-recued-recipe-editor-field="param:value"]');
  await value.fill('20');
  const status = page.locator('[data-recued-recipe-editor-status]');
  const dirty = page.locator('[data-recued-recipe-editor-dirty]');
  const before = { status: await status.textContent(), dirty: await dirty.textContent() };
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('kitchen-fixture-save-cancelled'))).toBe('true');
  // Nothing saved, nothing failed: the same status and unsaved mark, the edit kept, Save ready again.
  await expect(status).toHaveText(before.status!);
  await expect(dirty).toHaveText(before.dirty!);
  await expect(value).toHaveValue('20');
  await expect(page.locator('[data-recued-recipe-editor-save]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('body')).not.toContainText('Nothing was changed');
  await expect(page.locator('body')).not.toContainText('Cancelled');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies)).toHaveLength(0);
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect(status).toContainText('v2');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.map((body) => body.steps))).toHaveLength(1);
});

test('unfinished numbers survive validation without being cleared or saved', async ({ page }) => {
  await page.goto(url);
  await page.locator('[data-recued-recipe-settings] > summary').click();
  const ttl = page.locator('[data-recued-recipe-editor-field="ttl"]');
  await ttl.fill('');
  await ttl.pressSequentially('-');
  await page.locator('[data-recued-recipe-editor-validate]').click();
  await expect(ttl).toHaveValue('-');
  await expect(ttl).toHaveAttribute('aria-invalid', 'true');
  expect(await page.evaluate(() => window.__harness.recipeValidateCalls)).toBe(0);
});

for (const [path, key] of [['steps[0].skip_when.operator', 'skip_when'], ['output.render[0].source', 'output']] as const) {
  test(`validation for ${path} focuses and marks its enclosing editor`, async ({ page }) => {
    if (key === 'output') await page.setViewportSize({ width: 1280, height: 620 });
    const fixture = key === 'output' ? 'federated' : 'audit';
    await page.goto(url.replace('fixture=editor', `fixture=${fixture}`) + '&validation_path=' + encodeURIComponent(path));
    await page.locator('[data-recued-recipe-editor-validate]').click();
    await page.getByRole('button', { name: `Fix ${path}`, exact: true }).click();
    const field = page.locator(`[data-recued-recipe-editor-field="${key}"]`);
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field.locator('..')).toContainText('Invalid nested value');
    if (key === 'output') {
      await expect.poll(() => field.evaluate(node => {
        const toolbar = node.closest('[data-recued-recipe-editor-route]')!.querySelector('.recipe-editor-topbar')!;
        return node.getBoundingClientRect().top >= toolbar.getBoundingClientRect().bottom;
      })).toBe(true);
      await expect(field.locator('..').getByText('Invalid nested value', { exact: true })).toBeInViewport();
    }
    await field.fill(key === 'output' ? '{"render":[]}' : '{"field":"{{config.threshold}}","operator":"is_null"}');
    await expect(field).not.toHaveAttribute('aria-invalid', 'true');
    await expect(field.locator('..')).not.toContainText('Invalid nested value');
  });
}

test('unfinished operation JSON stays a draft through validation, refresh, removal, and undo', async ({ page }) => {
  await page.goto(url + '&recovery');
  const read = page.locator('[data-recued-recipe-editor-step="read"]');
  await read.locator('[data-recued-recipe-editor-field="op_arg_name"]').fill('rows');
  await read.getByRole('button', { name: 'Add argument to step read', exact: true }).click();
  const rows = read.locator('[data-recued-recipe-editor-field="arg:rows"]');
  await rows.fill('[1,');
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect(rows).toHaveAttribute('aria-invalid', 'true');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies)).toHaveLength(0);
  await page.reload();
  await page.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(rows).toHaveValue('[1,');
  await read.getByRole('button', { name: 'Remove argument rows from step read', exact: true }).click();
  await page.locator('[data-recued-recipe-undo]').click();
  await expect(rows).toHaveValue('[1,');
  await rows.fill('[1,2]');
  await page.locator('[data-recued-recipe-editor-save]').click();
  await expect(page.locator('[data-recued-recipe-editor-status]')).toContainText('Saved');
  expect(await page.evaluate(() => window.__harness.recipeSaveBodies.at(-1)?.steps[0]))
    .toMatchObject({ args: { rows: [1, 2] } });
});

test('undoing an unfinished rename keeps the preceding recipe edit', async ({ page }) => {
  await page.goto(url);
  await page.locator('[data-recued-recipe-duplicate="filter"]').click();
  await page.locator('[data-recued-recipe-editor-step="count"] [data-recued-recipe-editor-field="step_id"]').fill('total');
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-recued-recipe-editor-step="filter_copy"]')).toHaveCount(1);
});

for (const kind of ['operations', 'fields'] as const) {
  test(`desktop pack ${kind} stay searchable and let you add a row while scrolled`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.goto(`${HARNESS_ORIGIN}/kitchen-harness.html?surface=pack&fixture=largest`);
    await page.waitForFunction(() => window.__harness?.mounted === true);
    await page.locator(`[data-recued-ingredient-builder-section-nav="${kind === 'operations' ? 'operations' : 'data'}"]`).click();
    const workspace = page.locator('[data-recued-webclient-content]');
    await workspace.evaluate(node => { node.scrollTop = 900; });
    await expect.poll(() => workspace.evaluate(node => node.scrollTop)).toBe(900);
    const search = page.getByRole('searchbox', { name: kind === 'operations' ? 'Search the operations' : 'Search the data fields' });
    const add = page.getByRole('button', { name: kind === 'operations' ? 'Add operation' : 'Add field', exact: true });
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(add).toBeInViewport({ ratio: 1 });
    const box = (await search.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(search).toBeFocused();
    await page.keyboard.insertText('no-match-xyz');
    await add.click();
    await expect(search).toHaveValue('');
    expect(await page.evaluate(() => document.activeElement?.closest('[hidden], .is-hidden'))).toBeNull();
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
    await expect(page.locator('[data-recued-ingredient-builder-route] :focus')).toBeInViewport();
  });
}

test('desktop Pack field headings stay with each group and reveal focused inputs', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_ORIGIN}/kitchen-harness.html?surface=pack&fixture=largest`);
  await page.waitForFunction(() => window.__harness?.mounted === true);
  await page.getByRole('tab', { name: 'Data fields', exact: true }).click();

  const workspace = page.locator('[data-recued-webclient-content]');
  const account = page.getByRole('table', { name: 'account data fields', exact: true });
  const accountHeading = account.getByRole('columnheader', { name: 'Field path', exact: true });
  const canReach = (node: Element): boolean => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(box.left + 6, box.top + 6));
  };
  await workspace.evaluate(node => { node.scrollTop = 900; });
  await expect.poll(() => accountHeading.evaluate(canReach)).toBe(true);

  const fieldName = await account.evaluate(table => {
    const scroller = table.closest('[data-recued-webclient-content]')!;
    const heading = table.querySelector('thead')!.getBoundingClientRect();
    const fields = Array.from(table.querySelectorAll('input[aria-label^="Field path for data field"]'));
    const field = fields.find(input => input.getBoundingClientRect().top > heading.bottom + 5)!;
    scroller.scrollTop += field.getBoundingClientRect().top - heading.top - 4;
    return field.getAttribute('aria-label')!;
  });
  const field = account.getByRole('textbox', { name: fieldName, exact: true });
  await expect.poll(() => field.evaluate(canReach)).toBe(false);
  await field.evaluate(node => node.focus({ preventScroll: true }));
  await expect(field).toBeFocused();
  await expect.poll(() => field.evaluate(canReach)).toBe(true);

  const statement = page.getByRole('table', { name: 'statement data fields', exact: true });
  await statement.evaluate(table => {
    const scroller = table.closest('[data-recued-webclient-content]')!;
    const toolbar = document.querySelector('[data-recued-pack-search="fields"]')!
      .closest('.ingredient-builder-list-toolbar')!;
    scroller.scrollTop += table.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom + 24;
  });
  const statementHeading = statement.getByRole('columnheader', { name: 'Field path', exact: true });
  await expect.poll(() => statementHeading.evaluate(canReach)).toBe(true);
  await expect.poll(() => accountHeading.evaluate(canReach)).toBe(false);

  const editor = page.locator('[data-recued-ingredient-builder-route]');
  await editor.evaluate(node => { node.style.maxWidth = '895px'; });
  const scrollRail = account.locator('..');
  await expect.poll(() => scrollRail.evaluate(node => {
    node.scrollLeft = node.scrollWidth;
    return node.scrollLeft;
  })).toBeGreaterThan(0);
  await editor.evaluate(node => { node.style.removeProperty('max-width'); });
  await workspace.evaluate(node => { node.scrollTop = 900; });
  await expect.poll(() => accountHeading.evaluate(canReach)).toBe(true);
});
