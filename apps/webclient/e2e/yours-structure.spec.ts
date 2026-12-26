import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

declare global { interface Window {
  __assetRelationshipWrites: import('@recued/contracts').YoursCommand[];
  __assetSetAttributes(id: string, attributes: import('@recued/contracts').Asset['attributes']): void;
  __assetReplaceEvidenceFile(): void;
} }

installFullAppHooks();

test.describe('Phone asset details', () => {
  test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true });

  test('Body recording and keyboard actions stay in view on a narrow screen', async ({ page, browserName }) => {
    await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review#yours/asset/sample-body`);
    const route = page.locator('[data-recued-yours]');
    const more = route.getByLabel('More actions for Sample Body', { exact: true });
    const actions = route.getByRole('group', { name: 'Actions for Sample Body', exact: true });
    const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
    await expect(route.getByRole('heading', { name: 'Sample Body', exact: true })).toBeVisible();
    const record = route.getByRole('button', { name: 'Record reading', exact: true });
    await expect(record).toBeInViewport({ ratio: 1 });
    await more.press('Enter');
    await page.keyboard.press(tab);
    const save = actions.getByRole('button', { name: 'Save as class' });
    await expect(save).toBeFocused();
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 320, height: 620 });
    await page.keyboard.press(tab);
    const remove = actions.getByRole('button', { name: 'Delete asset' });
    await expect(remove).toBeFocused();
    await expect(remove).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(actions).toBeHidden();
    await expect(more).toBeFocused();

    await expect(record).toBeInViewport({ ratio: 1 });
    await record.tap();
    await route.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(record).toBeFocused();
    await expect(record).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  });

  test('A Body shows its readings first and its settings after them, folded and in plain words', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review#yours/asset/sample-body`);
    const route = page.locator('[data-recued-yours]');
    await expect(route.locator('[data-yours-body-readings]')).toBeInViewport();
    const settings = route.locator('details.yours-disclosure').filter({ has: page.getByText('Body settings', { exact: true }) });
    await expect(settings).toHaveJSProperty('open', false);
    const top = (locator: typeof settings) => locator.evaluate(node => node.getBoundingClientRect().top);
    expect(await top(route.locator('[data-yours-body-readings]'))).toBeLessThan(await top(settings));
    await settings.locator(':scope > summary').tap();
    const row = (name: string) => settings.locator('.yours-fact').filter({ has: page.getByText(name, { exact: true }) });
    await expect(row('AI reads the numbers only when you allow it').locator('[data-yours-fact]')).toContainText('Yes');
    await expect(row('A night counts as short under this many minutes').locator('[data-yours-fact]')).toContainText('360');
    // No system name, no empty list, and nothing the Body's type wrote for itself.
    await expect(settings).not.toContainText(/[{}\[\]_]|Hrv|Class/u);
    const night = row('A night counts as short under this many minutes');
    await night.getByLabel('More actions for A night counts as short under this many minutes', { exact: true }).tap();
    await night.getByRole('button', { name: 'Edit fact', exact: true }).tap();
    await expect(route.getByRole('heading', { name: 'Edit setting', exact: true })).toBeVisible();
    await expect(route.getByRole('textbox', { name: 'Fact name', exact: true })).toHaveValue('A night counts as short under this many minutes');
  });
});

test('The stacked overview keeps its order and disclosure state with and without comparisons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date('2027-04-15T12:00:00Z'));
  const route = page.locator('[data-recued-yours]');
  for (const comparisons of [false, true]) {
    await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields=1&yours_provenance=1${comparisons ? '&yours_reading_comparisons=1' : ''}#yours/asset/passport`);
    await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
    const sections = await route.locator('[data-yours-asset-panel="overview"]>section').evaluateAll(nodes => nodes.map(node => node.querySelector('h2,h3')?.textContent));
    expect(sections.slice(0, 3)).toEqual(['Needs attention', 'Facts and settings', 'Conditions and readings']);
    const attention = route.locator('.yours-attention'); await expect(attention).toHaveJSProperty('open', false);
    await attention.locator(':scope > summary').click(); await expect(attention.getByRole('button', { name: 'Done', exact: true })).toBeVisible();
    const source = route.locator('[data-yours-fact="attributes.cover"] .yours-source'); await source.locator('summary').click();
    await route.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(route).toHaveAttribute('aria-busy', 'false');
    await expect(attention).toHaveJSProperty('open', true); await expect(source).toHaveJSProperty('open', true);
    await source.locator('summary').click(); await attention.locator(':scope > summary').click();
    await route.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(route).toHaveAttribute('aria-busy', 'false');
    await expect(attention).toHaveJSProperty('open', false); await expect(source).toHaveJSProperty('open', false);
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.context'))).toBe(0);
    if (comparisons) {
      const comparison = route.locator('[data-yours-comparison="meter_service"]'); await expect(comparison).toContainText('1000 km below target');
      await expect(comparison.getByRole('link', { name: 'Saved reading', exact: true })).toHaveAttribute('href', /overview\/reading\/odometer$/u);
      await expect(comparison.getByRole('link', { name: 'Declared target', exact: true })).toHaveAttribute('href', /rules\/rule\/meter_service$/u);
    }
  }
});

test('Desktop asset overview keeps recording actions in view and returns focus after a comparison edit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.clock.setFixedTime(new Date('2027-04-18T12:00:00Z'));
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_reading_comparisons&yours_fail_once#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const overview = route.locator('[data-yours-asset-panel="overview"]');
  const side = overview.getByRole('complementary', { name: 'Attention and comparisons', exact: true });
  await expect(side.getByRole('heading', { name: 'Needs attention', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(overview.getByRole('button', { name: 'Record reading', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(overview.getByRole('button', { name: 'Record condition', exact: true })).toBeInViewport({ ratio: 1 });

  const comparison = side.getByRole('article', { name: 'Service by distance comparison', exact: true });
  const update = comparison.getByRole('button', { name: 'Update reading', exact: true });
  await expect(comparison).toContainText('1000 km below target');
  await update.click();
  const form = route.locator('[data-yours-editor]');
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.click();
  await expect(update).toBeFocused();
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);

  await update.press('Enter');
  const reading = form.getByLabel('Reading', { exact: true });
  const value = form.getByLabel('Value', { exact: true });
  const unit = form.getByLabel('Unit', { exact: true });
  const observedAt = form.getByLabel('Observed at', { exact: true });
  const save = form.getByRole('button', { name: 'Save reading', exact: true });
  await expect(reading).toHaveValue('odometer');
  await expect(value).toBeFocused();
  for (const control of [reading, value, unit, observedAt, save, cancel]) await expect(control).toBeInViewport({ ratio: 1 });
  await value.fill('9750');
  const observationTime = '2027-04-17T12:00';
  await observedAt.fill(observationTime);
  const asOf = await page.evaluate(time => new Date(time).getTime(), observationTime);
  await save.press('Enter');
  await expect(form.getByRole('alert')).toContainText('unavailable');
  await expect(reading).toHaveValue('odometer');
  await expect(value).toHaveValue('9750');
  await expect(unit).toHaveValue('km');
  await expect(observedAt).toHaveValue(observationTime);
  await expect(save).toBeFocused();
  await save.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(comparison).toContainText('250 km below target');
  await expect(comparison).toContainText('9750 km');
  await expect(update).toBeFocused();
  await expect(update).toBeInViewport({ ratio: 1 });

  await update.press('Enter');
  await page.setViewportSize({ width: 390, height: 844 });
  await cancel.click();
  await expect(overview.getByRole('link', { name: 'Saved reading', exact: true })).toBeFocused();
  const command = { action: 'asset.observation.record', id: 'passport', request_id: expect.any(String),
    patch: { readings: { odometer: { value: 9750, unit: 'km', as_of: asOf, evidence: [] } } } };
  const writes = await page.evaluate(() => window.__assetFactWrites);
  expect(writes).toMatchObject([command, command]);
  expect(writes[1]).toEqual(writes[0]);
});

test('Relationship inputs and rules open the exact saved target', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields=1#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); const rule = route.locator('[data-yours-rule="meter_service"]');
  await route.locator('[data-yours-select-rule="meter_service"]').click();
  await rule.getByRole('button', { name: 'Explain this rule', exact: true }).click();
  const context = route.locator('[data-yours-context]'); await expect(context).toContainText('Service by distance uses Odometer.');
  await context.getByRole('link', { name: 'Open saved field', exact: true }).click();
  await expect(route.locator('[data-yours-reading="odometer"]')).toBeFocused();
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).getByRole('link', { name: 'Rules', exact: true }).click();
  await rule.getByRole('button', { name: 'Explain this rule', exact: true }).click();
  await context.getByRole('link', { name: 'Open rule on asset', exact: true }).click(); await expect(rule).toBeFocused();
  await route.locator('[data-yours-select-rule="renew"]').click();
  await route.locator('[data-yours-rule="renew"]').getByRole('button', { name: 'Explain this rule', exact: true }).click();
  await context.getByRole('link', { name: 'Open saved field', exact: true }).click();
  await expect(route.locator('[data-yours-field="dates.expires_on"]')).toBeFocused();
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('A file that changed after browsing needs a fresh attachment decision', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_pages=1#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Browse files', exact: true }).click();
  await expect(route.getByText('Passport receipt.txt', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'More files', exact: true }).press('Enter');
  const second = route.getByRole('article').filter({ hasText: 'Boiler certificate.txt' });
  await expect(second.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();
  await page.evaluate(() => window.__assetReplaceEvidenceFile());
  await route.getByRole('article').filter({ hasText: 'Passport receipt.txt' }).getByRole('button', { name: 'Attach', exact: true }).click();
  await expect(route.getByText('This file changed', { exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-document]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Preview latest version' }).click();
  const preview = page.getByRole('dialog', { name: 'File preview' });
  await expect(preview).toContainText('Updated passport receipt');
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await route.getByRole('button', { name: 'Attach latest version' }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Updated passport receipt.txt');
});

test('Uploading keeps an explicit return to the asset and never attaches a file without the owner choosing it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&settle_reads=1#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]'); const upload = route.getByRole('link', { name: 'Upload a file', exact: true });
  await expect(upload).toBeInViewport({ ratio: 1 }); await upload.click();
  const handoff = page.locator('[data-yours-file-return]'); await expect(handoff).toContainText('Ana’s passport');
  await handoff.getByRole('link', { name: 'Return to Ana’s passport', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-document]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Browse files', exact: true }).click(); await route.getByRole('button', { name: 'Attach', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toHaveCount(1);
  await page.evaluate(() => window.__app.setHash('#chat')); await expect(route).toHaveCount(0);
  await page.evaluate(() => window.__app.setHash('#data/files')); await expect(handoff).toHaveCount(0);
});

test('Activity groups the recorded times and retains exact source and event kinds on demand', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_timeline=1#yours/asset/passport/view/activity`);
  const route = page.locator('[data-recued-yours]'); await expect(route.locator('.yours-history-day')).toHaveCount(2);
  await expect(route.getByRole('region', { name: 'Automatic update handoffs', exact: true })).toHaveCount(0);
  const entries = route.locator('.yours-timeline>li'); await expect(entries).toHaveCount(3);
  const details = entries.first().locator('details'); await expect(details).toHaveJSProperty('open', false); await details.locator('summary').click();
  await expect(details).toContainText('collection · asset.updated');
  const timelineReads = await page.evaluate(() => window.__app.rpcCallCount('data.timeline'));
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('data.timeline'))).toBe(timelineReads + 1);
  await expect(route).toHaveAttribute('aria-busy', 'false');
  await expect(entries.first().locator('time')).toHaveAttribute('datetime', '2026-10-17T12:00:00.000Z');
  await expect(details).toHaveJSProperty('open', true);
  await expect(details).toContainText('collection · asset.updated');
  await expect(entries.locator('details[open]')).toHaveCount(1);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Refresh restores its keyboard focus without taking focus from a control chosen while the read is pending', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
  const refresh = route.getByRole('button', { name: 'Refresh', exact: true }); const edit = route.getByRole('button', { name: 'Edit asset', exact: true });
  for (const moveFocus of [false, true]) {
    await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
    await refresh.focus(); await page.keyboard.press('Enter'); await expect(route).toHaveAttribute('aria-busy', 'true');
    if (moveFocus) await edit.focus();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
    await expect(route).toHaveAttribute('aria-busy', 'false'); await expect(moveFocus ? edit : refresh).toBeFocused();
  }
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/overview/reading/odometer`);
  const reading = route.locator('[data-yours-reading="odometer"]'); await expect(reading).toBeFocused();
  const release = await holdMenuRefresh(page); await release(); await expect(reading).toBeFocused();
});

const holdMenuRefresh = async (page: Page) => {
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await page.evaluate(() => {
    window.__app.holdRpcResponses?.('yours.read');
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'warehouse', collection: 'mail', op: 'insert', id: 'menu-refresh', cursor: Date.now() } });
  });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
  await expect(page.locator('[data-recued-yours]')).toHaveAttribute('aria-busy', 'true');
  return async () => {
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
    await expect(page.locator('[data-recued-yours]')).toHaveAttribute('aria-busy', 'false');
  };
};

const proposalRaces = async (page: Page, extra = '') => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_asset_filter_pages&yours_focus_corrections${extra}#yours/proposals`);
  await expect(page.getByRole('group', { name: 'Proposal queue', exact: true }).getByRole('button', { name: 'LG television', exact: true })).toBeVisible();
};
const proposalCard = (page: Page, title: string) => page.locator('[data-recued-yours]').getByRole('article')
  .filter({ has: page.getByRole('heading', { name: title, exact: true }) }).last();
const openProposalCard = async (page: Page, title: string) => {
  const card = proposalCard(page, title);
  if (!await card.isVisible()) {
    const back = page.getByRole('button', { name: 'Back to proposals', exact: true });
    if (await back.isVisible()) await back.click();
    await page.getByRole('group', { name: 'Proposal queue', exact: true }).getByRole('button', { name: title, exact: true }).last().click();
  }
  return card;
};
const holdProposalEditor = async (page: Page, title = 'Review renewal reminders', action: 'Review change' | 'That’s wrong' = 'Review change') => {
  const card = await openProposalCard(page, title);
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
  if (action === 'That’s wrong') await card.getByLabel(`More actions for ${title}`, { exact: true }).click();
  await card.getByRole('button', { name: action, exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
};
const releaseProposalRead = async (page: Page, index = 0) => {
  expect(await page.evaluate(at => window.__app.releaseRpcResponses?.('yours.read', at), index)).toBe(1);
  // Let the released RPC and its editor continuation settle before asserting
  // that a stale response has left the current page alone.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};

test('A stale proposal load cannot replace a newer typed editor', async ({ page }) => {
  await proposalRaces(page); await holdProposalEditor(page);
  await (await openProposalCard(page, 'LG television')).getByRole('button', { name: 'Review change', exact: true }).click();
  const form = page.locator('[data-yours-editor]'); const name = form.getByLabel('Name', { exact: true });
  await name.fill('My television draft'); await name.focus();
  await releaseProposalRead(page);
  await expect(name).toHaveValue('My television draft'); await expect(name).toBeFocused();
  await expect(page.locator('[data-recued-yours]').getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

test('A stale correction load cannot reopen an editor after a newer Cancel', async ({ page }) => {
  await proposalRaces(page); await holdProposalEditor(page, 'Review passport', 'That’s wrong');
  const action = (await openProposalCard(page, 'LG television')).getByRole('button', { name: 'Review change', exact: true }); await action.click();
  const form = page.locator('[data-yours-editor]'); await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toHaveCount(0); await expect(action).toBeFocused();
  await releaseProposalRead(page);
  await expect(form).toHaveCount(0); await expect(action).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

for (const order of ['older first', 'newer first'] as const) test(`The latest proposal editor request wins when reads finish ${order}`, async ({ page }) => {
  await proposalRaces(page); await holdProposalEditor(page, 'Review issue-date check'); await holdProposalEditor(page);
  const form = page.locator('[data-yours-editor]');
  if (order === 'older first') {
    await releaseProposalRead(page); await expect(form).toHaveCount(0); await releaseProposalRead(page);
  } else {
    await releaseProposalRead(page, 1);
    await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Renew');
    const cancel = form.getByRole('button', { name: 'Cancel', exact: true }); await cancel.focus();
    await releaseProposalRead(page); await expect(cancel).toBeFocused();
  }
  await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Renew');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(proposalCard(page, 'Review renewal reminders').getByRole('button', { name: 'Review change', exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

test('An obsolete proposal load error cannot disturb a newer draft', async ({ page }) => {
  await proposalRaces(page, '&yours_missing_rule'); await holdProposalEditor(page);
  await (await openProposalCard(page, 'LG television')).getByRole('button', { name: 'Review change', exact: true }).click();
  const name = page.locator('[data-yours-editor]').getByLabel('Name', { exact: true }); await name.fill('Uninterrupted draft'); await name.focus();
  await releaseProposalRead(page);
  await expect(name).toHaveValue('Uninterrupted draft'); await expect(name).toBeFocused();
  await expect(page.locator('[data-recued-yours]').getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

test('The current proposal load still reports its error', async ({ page }) => {
  await proposalRaces(page, '&yours_missing_rule'); await holdProposalEditor(page); await releaseProposalRead(page);
  await expect(page.locator('[data-recued-yours]').getByRole('alert')).toContainText('Rule not found. Refresh this proposal.');
  await expect(page.locator('[data-yours-editor]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

test('A newer proposal dismissal invalidates an older editor load', async ({ page }) => {
  await proposalRaces(page); await holdProposalEditor(page);
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await proposalCard(page, 'Review renewal reminders').getByRole('button', { name: 'Not now', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
  await releaseProposalRead(page, 1);
  await expect(proposalCard(page, 'Review renewal reminders')).toHaveCount(0);
  await releaseProposalRead(page); await expect(page.locator('[data-yours-editor]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(1);
});

test('Rule editor returns focus to the initiating row after Cancel Save and refresh', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const row = (title: string) => route.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await route.locator('[data-yours-select-rule="meter_service"]').click();
  const action = row('Service by distance').getByRole('button', { name: 'Edit rule', exact: true });
  await action.focus(); await page.keyboard.press('Enter');
  const form = route.locator('[data-yours-editor]'); await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(action).toBeFocused();
  await action.click(); await form.getByLabel('Title', { exact: true }).fill('Mileage service');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = row('Mileage service').getByRole('button', { name: 'Edit rule', exact: true });
  await expect(saved).toBeFocused();
  await (await holdMenuRefresh(page))(); await expect(saved).toBeFocused();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.edit', rule_id: 'meter_service', changes: { title: 'Mileage service' } }]);
});

test('Class editor keeps its entity origin through nested preset rule steps', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets/classes`);
  const route = page.locator('[data-recued-yours]'); const form = route.locator('[data-yours-editor]');
  for (const [source, name, id] of [['Passport', 'Travel document', 'travel_document'], ['Warranty-bearing purchase', 'Equipment', 'equipment']] as const) {
    const card = route.getByRole('article').filter({ has: page.getByRole('heading', { name: `${source} · v1`, exact: true }) });
    await card.getByRole('button', { name: 'Make my own copy', exact: true }).click();
    await form.getByLabel('Name', { exact: true }).fill(name); await form.getByText('Advanced identity', { exact: true }).click(); await form.getByLabel('Class id', { exact: true }).fill(id);
    await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  }
  const card = route.getByRole('article').filter({ has: page.getByRole('heading', { name: /^Equipment · v\d+$/u }) });
  const action = card.getByRole('button', { name: 'Edit class', exact: true });
  await action.click(); await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(action).toBeFocused();
  await action.click();
  await form.getByLabel('Search keywords', { exact: true }).fill('Travel, trip, travel');
  const addRule = form.getByRole('button', { name: 'Add preset rule', exact: true });
  for (const title of ['Review equipment warranty', 'Inspect equipment']) {
    await addRule.click(); await form.getByLabel('Title', { exact: true }).fill(title);
    await form.getByLabel('Asset date', { exact: true }).selectOption('warranty_ends_on');
    await form.getByRole('button', { name: 'Keep rule in draft', exact: true }).click(); await expect(addRule).toBeFocused();
    await expect(form.getByLabel('Search keywords', { exact: true })).toHaveValue('travel, trip');
  }
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(action).toBeFocused(); await expect(card).toContainText('Review equipment warranty');
  await action.click();
  await expect(form.getByLabel('Search keywords', { exact: true })).toHaveValue('travel, trip');
  const presetRule = (title: string) => form.getByRole('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    .getByRole('button', { name: 'Edit preset rule', exact: true });
  await presetRule('Inspect equipment').click(); await form.getByLabel('Title', { exact: true }).fill('Inspect annually');
  await form.getByRole('button', { name: 'Keep rule in draft', exact: true }).click(); await expect(presetRule('Inspect annually')).toBeFocused();
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(action).toBeFocused();
  await action.click(); await presetRule('Inspect annually').click();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(presetRule('Inspect annually')).toBeFocused();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(action).toBeFocused();
});

test('Occasion and habit editors return to their own repeated actions', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&contact_history&occasion_history#yours/occasions`);
  const route = page.locator('[data-recued-yours]'); const form = route.locator('[data-yours-editor]');
  await route.getByRole('button', { name: 'Create occasion', exact: true }).click();
  await form.getByLabel('Name', { exact: true }).fill('Annual picnic');
  await form.getByLabel('Annual date (MM-DD)', { exact: true }).fill('07-04');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await route.getByRole('group', { name: 'Occasion list', exact: true }).getByRole('button', { name: 'Annual picnic', exact: true }).click();
  const card = route.getByRole('article').filter({ has: page.getByRole('button', { name: 'Edit occasion', exact: true }) })
    .filter({ has: page.getByRole('heading', { name: 'Annual picnic', exact: true }) });
  const action = card.getByRole('button', { name: 'Edit occasion', exact: true });
  await action.click(); await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(action).toBeFocused();
  const habit = card.getByRole('button', { name: 'Edit occasion rule', exact: true });
  await habit.click(); await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(habit).toBeFocused();
  await habit.click(); await form.getByLabel('Title', { exact: true }).fill('Picnic planning');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(habit).toBeFocused();
});

test('Occasion detail verifies a lost mute reply and returns focus to the same reminder', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
  await page.goto(`${HARNESS_URL}?yours=demo&yours_occasion_workspace&yours_occasion_lost_mute#yours/occasions/occasion/clinic-follow-up`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByRole('heading', { level: 2, name: 'Clinic follow-up' })).toBeVisible();
  const on = route.getByLabel('Date of the next one', { exact: true });
  await on.fill('2027-03-11');
  await route.getByRole('button', { name: 'Save next date' }).click();
  await expect(route.getByText(/Next Mar 11, 2027/u)).toBeVisible();
  const mute = route.getByRole('button', { name: 'Mute reminder · Bring clinic records' });
  const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  const before = await writes();
  await mute.press('Enter');
  const resume = route.getByRole('button', { name: 'Resume reminder · Bring clinic records' });
  await expect(resume).toBeFocused();
  await expect(resume).toBeInViewport({ ratio: 1 });
  await expect(route.getByText('Reminder muted.', { exact: true })).toBeVisible();
  expect(await writes()).toBe(before + 1);
  await resume.press('Enter');
  await expect(mute).toBeFocused();
  await expect(route.getByText(/Next Mar 11, 2027/u)).toBeVisible();
  await expect(route.getByText('First clinic appointment')).toBeVisible();
});

test.describe('Desktop Occasions', () => {
  test.use({ viewport: { width: 1280, height: 650 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('The full occasion editor keeps date drafts and options through resize and returns to the selected preview', async ({ page }) => {
    const desktop = { width: 1280, height: 620 };
    await page.setViewportSize(desktop);
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&contact_history&yours_occasion_workspace#yours/occasions`);
    const route = page.locator('[data-recued-yours]');
    const roster = route.getByRole('group', { name: 'Occasion list', exact: true });
    const scope = route.getByLabel('Sphere', { exact: true });
    await scope.selectOption('professional');
    const clinic = roster.getByRole('button', { name: 'Clinic follow-up', exact: true });
    await clinic.press('Enter');
    const preview = route.getByRole('region', { name: 'Occasion preview', exact: true });
    const edit = preview.getByRole('button', { name: 'Edit occasion', exact: true });
    await preview.getByLabel('More actions for Clinic follow-up', { exact: true }).press('Enter');
    await edit.press('Enter');

    const form = route.locator('[data-yours-editor]');
    const repeat = form.getByLabel('Repeat', { exact: true });
    const date = form.getByLabel('Date', { exact: true });
    const annual = form.getByLabel('Annual date (MM-DD)', { exact: true });
    const time = form.getByLabel('Time (optional)', { exact: true });
    const alert = form.getByLabel('Alert', { exact: true });
    const person = form.getByLabel('Person', { exact: true });
    const privacy = form.getByRole('checkbox', { name: 'Private', exact: true });
    const calendar = form.getByRole('checkbox', { name: 'In my calendar', exact: true });
    const cancel = form.getByRole('button', { name: 'Cancel', exact: true });

    await expect(repeat).toHaveValue('after_each');
    await date.fill('2027-03-11');
    await time.fill('14:15');
    await alert.selectOption('60');
    await person.selectOption('ana');
    await privacy.check();
    await calendar.uncheck();
    await repeat.selectOption('yearly');
    await annual.fill('04-17');
    await repeat.focus();

    for (const viewport of [{ width: 390, height: 844 }, desktop]) {
      await page.setViewportSize(viewport);
      await expect(repeat).toBeFocused();
      await expect(repeat).toHaveValue('yearly');
      await expect(annual).toHaveValue('04-17');
      await expect(date).toBeHidden();
      await expect(time).toHaveValue('14:15');
      await expect(alert).toHaveValue('60');
      await expect(person).toHaveValue('ana');
      await expect(privacy).toBeChecked();
      await expect(calendar).not.toBeChecked();
    }

    await repeat.selectOption('after_each');
    await expect(repeat).toBeFocused();
    await expect(date).toHaveValue('2027-03-11');
    await expect(annual).toBeHidden();
    page.once('dialog', dialog => dialog.accept());
    await cancel.press('Enter');
    await expect(form).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(clinic).toHaveAttribute('aria-current', 'true');
    await expect(scope).toHaveValue('professional');
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
    await edit.press('Enter');
    await expect(date).toHaveValue('2026-11-20');
    await expect(time).toHaveValue('09:30');
    await expect(alert).toHaveValue('30');
    await expect(privacy).not.toBeChecked();
    await expect(calendar).toBeChecked();
  });

  test('Saving a next date reorders the selected occasion and Back returns to the same row', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&contact_history&yours_occasion_workspace#yours/occasions`);
    const route = page.locator('[data-recued-yours]');
    const roster = route.getByRole('group', { name: 'Occasion list', exact: true });
    const scope = route.getByLabel('Sphere', { exact: true });
    await scope.selectOption('professional');
    await expect(roster.getByRole('button', { name: 'Ana birthday', exact: true })).toHaveCount(0);
    const upcoming = roster.getByRole('region', { name: 'Upcoming', exact: true });
    // The nearest occasion came from the next server page. Its sphere placement must come with it.
    await expect(upcoming.getByRole('button').first()).toHaveAccessibleName('Permit renewal');
    await expect(roster.getByRole('region', { name: 'No upcoming date', exact: true }).getByRole('button', { name: 'Last year’s review', exact: true })).toBeAttached();
    const needsDate = roster.getByRole('region', { name: 'Needs a date', exact: true });
    const clinic = roster.getByRole('button', { name: 'Clinic follow-up', exact: true });
    await route.getByRole('button', { name: 'Needs a date · 1', exact: true }).press('Enter');
    await expect(clinic).toBeFocused();
    await clinic.press('Enter');
    const preview = route.getByRole('region', { name: 'Occasion preview', exact: true });
    await expect(preview.getByText(/Last Nov 20, 2026/u)).toBeVisible();
    const date = preview.getByLabel('Date of the next one', { exact: true });
    const time = preview.getByLabel('Time (optional)', { exact: true });
    const save = preview.getByRole('button', { name: 'Save next date', exact: true });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(time).toHaveValue('09:30');
    await date.fill('2027-03-11'); await time.fill('14:15');
    await save.click();
    await expect(needsDate).toHaveCount(0);
    await expect(clinic).toHaveAttribute('aria-current', 'true');
    await expect(clinic).toBeFocused();
    await expect.poll(() => upcoming.getByRole('button').evaluateAll(buttons => {
      const at = buttons.findIndex(button => button.getAttribute('aria-current') === 'true');
      return buttons.slice(at - 1, at + 2).map(button => button.getAttribute('aria-label'));
    })).toEqual(['Site visit 35', 'Clinic follow-up', 'Site visit 36']);
    await expect(preview.getByText(/Next Mar 11, 2027 at 14:15 PST · alert 30 minutes before.*in Appointments/u)).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'Bring clinic records', exact: true })).toBeAttached();

    const open = preview.getByRole('link', { name: 'Open occasion', exact: true });
    await open.scrollIntoViewIfNeeded();
    const scroll = await roster.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await open.click();
    await expect(page).toHaveURL(/#yours\/occasions\/occasion\/clinic-follow-up$/u);
    await expect(route.getByRole('heading', { name: 'History', exact: true })).toBeVisible();
    await expect(route.getByText('First clinic appointment', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(scope).toHaveValue('professional');
    await expect(clinic).toHaveAttribute('aria-current', 'true');
    await expect(clinic).toBeFocused();
    await expect.poll(() => roster.evaluate(node => node.scrollTop)).toBe(scroll);
  });
});

test.describe('Occasions on touch', () => {
  test.use({ viewport: { width: 1440, height: 800 }, hasTouch: true, timezoneId: 'America/Los_Angeles' });

  test('Wide touch opens the date-ordered list even from an old page link and can end a follow-up', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_occasion_workspace#yours/occasions/page/2`);
    const route = page.locator('[data-recued-yours]');
    const roster = route.getByRole('group', { name: 'Occasion list', exact: true });
    const upcoming = roster.getByRole('region', { name: 'Upcoming', exact: true });
    await expect(upcoming.getByRole('button').first()).toHaveAccessibleName('Permit renewal');
    await expect(upcoming.getByRole('button').first()).toBeInViewport({ ratio: 1 });

    const clinic = roster.getByRole('button', { name: 'Clinic follow-up', exact: true });
    await route.getByRole('button', { name: 'Needs a date · 1', exact: true }).tap();
    await expect(clinic).toBeFocused();
    await clinic.tap();
    const preview = route.getByRole('region', { name: 'Occasion preview', exact: true });
    await expect(roster).toBeHidden();
    await expect(preview.getByLabel('Date of the next one', { exact: true })).toBeVisible();
    await preview.getByRole('button', { name: 'No next one', exact: true }).tap();
    await expect(preview.getByLabel('Date of the next one', { exact: true })).toHaveCount(0);
    await preview.getByRole('button', { name: 'Back to occasions', exact: true }).tap();
    await expect(roster.getByRole('region', { name: 'No upcoming date', exact: true }).getByRole('button', { name: 'Clinic follow-up', exact: true })).toBeFocused();
    await expect(route.getByRole('button', { name: /Needs a date/u })).toHaveCount(0);
  });
});

test.describe('Short phone Occasions', () => {
  test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

  test('Both Back paths keep the exact list position and next-date draft, and retry saves the date and time', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
    await page.clock.setFixedTime(new Date('2026-11-24T18:00:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_occasion_workspace&yours_occasion_fail_next&settle_reads=1#yours/occasions`);
    const route = page.locator('[data-recued-yours]');
    const roster = route.getByRole('group', { name: 'Occasion list', exact: true });
    const sphere = route.getByLabel('Sphere', { exact: true });
    const preview = route.getByRole('region', { name: 'Occasion preview', exact: true });
    const clinic = roster.getByRole('button', { name: 'Clinic follow-up', exact: true });
    const heading = preview.getByRole('heading', { name: 'Clinic follow-up', exact: true });
    const date = preview.getByLabel('Date of the next one', { exact: true });
    const time = preview.getByLabel('Time (optional)', { exact: true });
    const save = preview.getByRole('button', { name: 'Save next date', exact: true });
    const scrollHost = page.locator('[data-recued-webclient-content]');
    const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));

    await sphere.selectOption('personal');
    await expect(roster.getByText('No occasions match this sphere.', { exact: true })).toBeVisible();
    await sphere.selectOption('professional');
    await expect(roster.getByRole('button', { name: 'Permit renewal', exact: true })).toBeInViewport({ ratio: 1 });
    await route.getByRole('button', { name: 'Needs a date · 1', exact: true }).tap();
    await expect(clinic).toBeFocused();
    const scroll = await scrollHost.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await clinic.tap();
    await expect(heading).toBeFocused();
    await expect(save).toBeInViewport({ ratio: 1 });
    await date.fill('2027-03-11'); await time.fill('14:15');

    for (const back of [
      () => page.goBack(),
      () => route.getByRole('link', { name: 'Back to occasions', exact: true }).tap(),
    ]) {
      await preview.getByLabel('More actions for Clinic follow-up', { exact: true }).tap();
      await preview.getByRole('link', { name: 'Open occasion', exact: true }).tap();
      await expect(page).toHaveURL(/#yours\/occasions\/occasion\/clinic-follow-up$/u);
      await expect(route.getByText('First clinic appointment', { exact: true })).toBeVisible();
      await back();
      await expect(heading).toBeFocused();
      await expect(date).toHaveValue('2027-03-11');
      await expect(time).toHaveValue('14:15');
      await preview.getByRole('button', { name: 'Back to occasions', exact: true }).tap();
      await expect(sphere).toHaveValue('professional');
      await expect(clinic).toBeFocused();
      await expect(scrollHost).toHaveJSProperty('scrollTop', scroll);
      await clinic.tap();
    }

    expect(dialogs).toEqual([]);
    expect(await writes()).toBe(0);
    // Keyboard activation makes focus recovery observable in both touch engines.
    await save.press('Enter');
    const error = preview.getByRole('alert');
    await expect(error).toHaveText('The next date could not be saved. Try again.');
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(date).toHaveValue('2027-03-11');
    await expect(time).toHaveValue('14:15');
    await expect(save).toBeFocused();
    await save.tap();
    await expect(preview.getByText(/Next Mar 11, 2027 at 14:15 PST · alert 30 minutes before.*in Appointments/u)).toBeVisible();
    await preview.getByRole('button', { name: 'Back to occasions', exact: true }).tap();
    await expect(roster.getByRole('region', { name: 'Upcoming', exact: true }).getByRole('button', { name: 'Clinic follow-up', exact: true })).toBeFocused();
    await expect(clinic).toBeInViewport({ ratio: 1 });
    expect(await writes()).toBe(2);
  });

  test('Calendar settings opens from the page menu and returns to it after cancel and save', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=demo&yours_occasion_workspace&settle_reads=1#yours/occasions`);
    const route = page.locator('[data-recued-yours]');
    const menu = route.getByLabel('More actions for Occasions', { exact: true });
    const settings = route.getByRole('button', { name: 'Calendar settings', exact: true });
    const calendar = route.getByLabel('Calendar for occasions', { exact: true });
    const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
    await menu.tap();
    await settings.tap();
    await expect(calendar).toBeFocused();
    await expect(calendar).toHaveValue(JSON.stringify(['work', 'appointments']));
    await route.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(settings).toBeFocused();
    expect(await writes()).toBe(0);

    await settings.tap();
    await calendar.selectOption({ label: 'Personal dates' });
    await route.getByRole('button', { name: 'Save calendar', exact: true }).tap();
    await expect(settings).toBeFocused();
    expect(await writes()).toBe(1);
    await settings.tap();
    await expect(calendar).toHaveValue(JSON.stringify(['personal', 'personal-dates']));
    await expect(route.getByText('Occasions you tick In my calendar go in Personal dates.', { exact: true })).toBeVisible();
  });
});

test('A delayed proposal editor retains the activation origin when focus moves during its read', async ({ page }) => {
  // The paged assets keep this proposal's passport outside the list snapshot.
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_asset_filter_pages#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="schedule-review"]').click();
  const card = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Review renewal reminders', exact: true }) });
  const action = card.getByRole('button', { name: 'Review change', exact: true });
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
  await action.click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
  await route.getByLabel('Proposal kind', { exact: true }).focus();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  const form = route.locator('[data-yours-editor]'); await expect(form).toBeVisible();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(action).toBeFocused();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
});

test('A saved correction returns to the queue without opening a namesake proposal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_focus_corrections#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  const rows = route.getByRole('group', { name: 'Proposal queue', exact: true }).getByRole('button', { name: 'Review passport', exact: true });
  await expect(rows).toHaveCount(2);
  await route.locator('[data-yours-proposal-row="passport-review-b"]').click();
  const target = route.locator('[data-yours-proposal="passport-review-b"]');
  await target.getByLabel('More actions for Review passport', { exact: true }).click();
  await target.getByRole('button', { name: 'That’s wrong', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Name', { exact: true }).fill('Corrected passport');
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0); await expect(rows).toHaveCount(1);
  await expect(route.locator('[data-yours-proposal-row="passport-review-a"]')).toBeFocused();
  await expect(route.getByRole('region', { name: 'Proposal preview', exact: true })).toBeHidden();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before + 1);
});

test('A pending fact action survives a background refresh and uses the current value', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const row = route.locator('[data-yours-fact="attributes.cover"]').locator('..');
  const summary = row.getByLabel('More actions for cover', { exact: true });
  await summary.click();
  await page.evaluate(() => window.__assetSetAttributes('passport', { cover: 'Green' }));
  const release = await holdMenuRefresh(page);
  const action = row.getByRole('button', { name: 'Record as a reading', exact: true });
  // Only the old node is disabled. A real pending click must retry on the
  // enabled replacement while its menu stays open, as during a slow repaint.
  await action.evaluate((node: HTMLButtonElement) => { node.disabled = true; });
  const clicking = action.click({ timeout: 10_000 });
  await release(); await clicking;
  const form = route.locator('[data-yours-editor]');
  await expect(form.locator('blockquote')).toHaveText('Green');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(action).toBeFocused(); await expect(row.locator('[data-yours-menu]')).toHaveJSProperty('open', true);
  // A subsequent refresh respects the owner's outside-pointer dismissal.
  await route.getByRole('heading', { name: 'Ana’s passport', exact: true }).click();
  await expect(row.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  await (await holdMenuRefresh(page))();
  await expect(row.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toEqual([]);
});

test('Menu refresh preserves keyboard focus by full field identity and respects Escape', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await page.evaluate(() => window.__assetSetAttributes('passport', { radius_km: 'about five', cover: 'Blue' }));
  await (await holdMenuRefresh(page))();
  const attribute = route.locator('[data-yours-fact="attributes.radius_km"]').locator('..');
  const setting = route.locator('[data-yours-fact="settings.radius_km"]').locator('..');
  const summary = attribute.getByLabel('More actions for radius km', { exact: true });
  await summary.click();
  const action = attribute.getByRole('button', { name: 'Edit fact', exact: true }); await action.focus();
  await page.evaluate(() => window.__assetSetAttributes('passport', { cover: 'Green', radius_km: 'still about five' }));
  await (await holdMenuRefresh(page))();
  await expect(attribute.locator('[data-yours-menu]')).toHaveJSProperty('open', true);
  await expect(setting.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  await expect(action).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(summary).toBeFocused(); await expect(attribute.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  await (await holdMenuRefresh(page))();
  await expect(summary).toBeFocused(); await expect(attribute.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  await expect(setting.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('A removed field cannot transfer its open menu or focus to a namesake', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await page.evaluate(() => window.__assetSetAttributes('passport', { radius_km: 'about five' }));
  await (await holdMenuRefresh(page))();
  const attribute = route.locator('[data-yours-fact="attributes.radius_km"]').locator('..');
  await attribute.getByLabel('More actions for radius km', { exact: true }).click();
  await attribute.getByRole('button', { name: 'Edit fact', exact: true }).focus();
  await page.evaluate(() => window.__assetSetAttributes('passport', {}));
  await (await holdMenuRefresh(page))();
  await expect(attribute).toHaveCount(0);
  await expect(route.locator('[data-yours-fact="settings.radius_km"]').locator('..').locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  await expect(route.locator('[data-yours-heading]')).toBeFocused();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  await page.evaluate(() => window.__assetSetAttributes('passport', { radius_km: 'back again' }));
  await (await holdMenuRefresh(page))();
  await expect(attribute.locator('[data-yours-menu]')).toHaveJSProperty('open', false);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('A removed menu action returns focus to its own summary', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const row = route.locator('[data-yours-fact="attributes.cover"]').locator('..');
  const summary = row.getByLabel('More actions for cover', { exact: true });
  await summary.press('Enter');
  const action = row.getByRole('button', { name: 'Record as a reading', exact: true });
  await action.focus();
  await expect(action).toBeFocused();
  await page.evaluate(() => window.__assetSetAttributes('passport', { cover: 25 }));
  await (await holdMenuRefresh(page))();
  await expect(action).toHaveCount(0); await expect(summary).toBeFocused();
  await expect(row.locator('[data-yours-menu]')).toHaveJSProperty('open', true);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Recording text as a reading confirms value unit and time and keeps the note independent', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.context'))).toBe(0);
  await route.getByRole('button', { name: 'Add fact', exact: true }).click();
  await route.getByLabel('Fact name', { exact: true }).fill('length'); await route.getByLabel('Value', { exact: true }).fill('about 25 meters');
  await route.getByRole('button', { name: 'Save fact', exact: true }).click();
  await route.getByLabel('More actions for length', { exact: true }).click(); await route.getByRole('button', { name: 'Record as a reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Reading', { exact: true })).toHaveValue('');
  await form.getByLabel('Reading', { exact: true }).selectOption('__new__');
  await expect(form.locator('blockquote')).toHaveText('about 25 meters');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue(''); await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Observed at', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Field name', { exact: true })).toHaveValue('length');
  await form.getByLabel('Value', { exact: true }).fill('25'); await form.getByLabel('Unit', { exact: true }).fill('m');
  await form.getByRole('button', { name: 'Observed now', exact: true }).click();
  await form.getByRole('button', { name: 'Review reading', exact: true }).click();
  await expect(form).toContainText('25 m');
  await expect(form).toContainText('No task changes');
  expect(await page.evaluate(() => window.__assetFactWrites)).toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath('confirm-reading-phone.png'), fullPage: true });
  await form.getByRole('button', { name: 'Record reading', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(route.locator('[data-yours-fact="attributes.length"]')).toContainText('about 25 meters');
  await expect(route.locator('[data-yours-reading="length"]')).toContainText('25 m');
  const writes = await page.evaluate(() => window.__assetFactWrites); expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ action: 'asset.record_attribute_reading', attribute: 'length', field: 'length', reading: { value: 25, unit: 'm' }, expected_target: { exists: false, value: null, source: null } });
  const actions = route.getByRole('group', { name: 'Actions for length', exact: true });
  if (!await actions.isVisible()) await route.getByLabel('More actions for length', { exact: true }).click();
  await actions.getByRole('button', { name: 'Edit fact', exact: true }).click();
  await route.getByLabel('Value', { exact: true }).fill('26 meters'); await route.getByRole('button', { name: 'Save fact', exact: true }).click();
  await expect(route.locator('[data-yours-reading="length"]')).toContainText('25 m');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.context'))).toBe(0);
});

test('Check save resolves one original reading even after the field was updated', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance&yours_copy_lost_reply#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await route.getByLabel('More actions for cover', { exact: true }).click();
  await route.getByRole('button', { name: 'Record as a reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Reading', { exact: true }).selectOption('__new__');
  await form.getByLabel('Value', { exact: true }).fill('25');
  await form.getByLabel('Unit', { exact: true }).fill('m');
  await form.getByRole('button', { name: 'Observed now' }).click();
  await form.getByRole('button', { name: 'Review reading' }).click();
  await form.getByRole('button', { name: 'Record reading' }).click();
  await expect(form.getByRole('button', { name: 'Check save' })).toBeVisible();
  await expect(form.getByLabel('Reading', { exact: true })).toBeHidden();
  await form.getByRole('button', { name: 'Leave and check later' }).click();
  await route.getByRole('button', { name: 'Check save' }).click();
  const receipt = route.locator('[data-yours-reading-receipt]');
  await expect(receipt).toContainText('25 m');
  await expect(receipt).toContainText('27 m');
  const sent = await page.evaluate(() => window.__assetFactWrites);
  expect(sent).toMatchObject([{ action: 'asset.record_attribute_reading' }, { action: 'asset.attribute_reading.resolve' }]);
  if (sent[0]?.action !== 'asset.record_attribute_reading') throw new Error('Missing original reading');
  expect(sent[1]).toMatchObject({ request_id: sent[0].request_id });
});

test('A rejected reading copy preserves the reviewed note and complete observation draft', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1&yours_copy_conflict=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByLabel('More actions for cover', { exact: true }).click();
  await route.getByRole('button', { name: 'Record as a reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Reading', { exact: true }).selectOption('__new__');
  await form.getByLabel('Value', { exact: true }).fill('25'); await form.getByLabel('Unit', { exact: true }).fill('m');
  await form.getByRole('button', { name: 'Observed now', exact: true }).click(); const time = await form.getByLabel('Observed at', { exact: true }).inputValue();
  await form.getByRole('button', { name: 'Review reading', exact: true }).click();
  await form.getByRole('button', { name: 'Record reading', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('changed'); await expect(form.locator('blockquote')).toHaveText('Blue');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('25'); await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('m');
  await expect(form.getByLabel('Observed at', { exact: true })).toHaveValue(time);
});

test('A rule context request uses the narrow reader and a late response cannot reopen a closed inspector', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const reads = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await route.getByRole('button', { name: 'Explain this rule', exact: true }).click();
  const context = route.locator('[data-yours-context]'); await expect(context.getByRole('link', { name: 'Open rule on asset', exact: true })).toBeVisible();
  await expect(context).toContainText('2027-04-17'); expect(await page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(reads);
  await context.getByRole('button', { name: 'Close context', exact: true }).click();
  await expect(route.getByRole('button', { name: 'Explain this rule', exact: true })).toBeFocused();
  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.context'));
  await route.getByRole('button', { name: 'Explain this rule', exact: true }).click(); await expect(context).toContainText('Loading context');
  await context.getByRole('button', { name: 'Close context', exact: true }).click();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.context'))).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(context).toHaveCount(0); await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
});

test('Rule context identifies a retired asset while keeping its recorded relationships readable', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_retired_context#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Explain this rule', exact: true }).click();
  const context = route.locator('[data-yours-context]');
  await expect(context).toContainText('This asset is retired. These are its recorded relationships.');
  await expect(context.getByRole('link', { name: 'Open rule on asset', exact: true })).toBeVisible();
});

test('A reading opens its own rule and writer flows without surrendering the manual entry', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByRole('button', { name: 'Update reading', exact: true }).click();
  await route.getByLabel('Value', { exact: true }).fill('9500'); await route.getByRole('button', { name: 'Save reading', exact: true }).click();
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click(); await reading.getByRole('button', { name: 'Use in a rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('When', { exact: true })).toHaveValue('objective'); await expect(form.getByLabel('Asset reading', { exact: true })).toHaveValue('odometer');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('km'); await expect(form.getByLabel('Target', { exact: true })).toHaveValue('');
  await form.getByLabel('Target', { exact: true }).fill('10000'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: { when: { kind: 'objective', field: 'odometer', target: 10000, unit: 'km' } } }]);
  const more = reading.getByRole('group', { name: 'Actions for Odometer reading', exact: true });
  if (!await more.isVisible()) await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
  await more.getByRole('button', { name: 'Keep updated from a source', exact: true }).click();
  await form.getByLabel('Installed observation recipe', { exact: true }).selectOption('health');
  await expect(form.getByLabel('Odometer · reading', { exact: true })).toBeChecked(); await expect(form.getByLabel('Damage · condition', { exact: true })).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('writer-review-phone.png'), fullPage: true });
  await expect(form.getByRole('button', { name: 'Review changes' })).toBeDisabled();
  await form.getByLabel('Damage · condition', { exact: true }).uncheck();
  await form.getByRole('button', { name: 'Review changes' }).click();
  await expect(form.getByText('Remove', { exact: true }).locator('..')).toContainText('Damage');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toEqual([]);
  await form.getByRole('button', { name: 'Save changes' }).click();
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([{ action: 'binding.save', asset_id: 'passport',
    recipe_id: 'health', expected_recipe_hash: 'fixture', fields: ['readings.odometer'], request_id: expect.stringMatching(/^writer:/u), expected_revision: 'health-0' }]);
  await expect(reading).toContainText('9500 km'); await expect(reading).toContainText('Your entry takes priority');
  expect(await page.evaluate(() => window.__assetHandoffWrites)).toEqual([]);
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).getByRole('link', { name: 'Rules', exact: true }).click();
  await route.locator('[data-yours-disclosure="Observation writers"]>summary').click(); await route.getByRole('button', { name: 'Disable writer', exact: true }).click();
  await form.getByRole('button', { name: 'Confirm disable' }).click();
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(reading).toContainText('9500 km'); await expect(reading).toContainText('Entered by you');
});

test('Desktop rules expose writer actions and return focus to the writer under review', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer&yours_multiple_writers#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const sections = route.getByRole('navigation', { name: 'Asset sections', exact: true });
  const writers = route.getByRole('region', { name: 'Observation writers', exact: true });
  const enroll = writers.getByRole('button', { name: 'Enroll writer', exact: true });
  const monitor = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Asset monitor', exact: true }) });
  for (const control of [route.getByRole('button', { name: 'Add rule', exact: true }), enroll,
    monitor.getByRole('button', { name: 'Review writer', exact: true }), monitor.getByText('Odometer reading, Damage condition', { exact: true })]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }

  await sections.getByRole('link', { name: 'Overview', exact: true }).click();
  const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByRole('button', { name: 'Update reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Value', { exact: true }).fill('9500');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click();
  await expect(reading).toContainText('9500 km');
  await sections.getByRole('link', { name: 'Rules', exact: true }).click();
  const allRules = route.locator('[data-yours-rule]');
  await expect(enroll).toBeVisible();
  await expect(allRules).toHaveCount(2);
  const savedRules = await allRules.allTextContents();

  const recipe = form.getByLabel('Installed observation recipe', { exact: true });
  const pressure = form.getByRole('checkbox', { name: 'Pressure · reading', exact: true });
  await enroll.press('Enter');
  await recipe.selectOption('second');
  await pressure.check();
  await form.getByRole('button', { name: 'Review changes', exact: true }).press('Enter');
  await form.getByRole('button', { name: 'Enroll writer', exact: true }).press('Enter');
  await expect(form).toHaveCount(0);
  await expect(enroll).toBeFocused();

  const second = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Second monitor', exact: true }) });
  const review = second.getByRole('button', { name: 'Review writer', exact: true });
  await review.press('Enter');
  await expect(form.getByText('Second monitor', { exact: true })).toBeVisible();
  await expect(pressure).toBeChecked();
  await expect(form.getByRole('checkbox', { name: 'Odometer · reading', exact: true })).not.toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await form.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(review).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(writers).toBeVisible();
  await expect(review).toBeFocused();

  await second.getByRole('button', { name: 'Disable writer', exact: true }).click();
  await form.getByRole('button', { name: 'Confirm disable' }).click();
  await expect(second.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(monitor.getByText('Enabled for these fields', { exact: true })).toBeVisible();
  expect(await allRules.allTextContents()).toEqual(savedRules);
  await sections.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(reading).toContainText('9500 km');
  await expect(reading).toContainText('Entered by you');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([
    { action: 'binding.save', asset_id: 'passport', recipe_id: 'second', expected_recipe_hash: 'second-fixture', fields: ['readings.pressure'] },
    { action: 'binding.disable', asset_id: 'passport', id: 'writer-second' },
  ]);
  expect(await page.evaluate(() => window.__assetFactWrites)).toHaveLength(1);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
  expect(await page.evaluate(() => window.__assetHandoffWrites)).toEqual([]);
});

test('Adding supporting evidence preserves the value and the explicit automatic-update handoff', async ({ page }, testInfo) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer&yours_file_details=ready#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByRole('button', { name: 'Update reading', exact: true }).click(); await route.getByLabel('Value', { exact: true }).fill('9500');
  await route.getByRole('button', { name: 'Save reading', exact: true }).click(); await reading.getByRole('button', { name: 'Allow automatic updates', exact: true }).click();
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click(); await reading.getByRole('button', { name: 'Add evidence', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByRole('button', { name: /^Preview.*Passport receipt/ }).click();
  await page.screenshot({ path: testInfo.outputPath('supporting-evidence.png'), fullPage: true });
  await form.getByRole('button', { name: 'Cite this version', exact: true }).click();
  await expect(reading).toContainText('9500 km'); await expect(reading).toContainText('Automatic updates allowed.'); await expect(reading).toContainText('Entered by you');
  await expect(reading.getByRole('button', { name: 'Open evidence', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.read'))).toBe(0);
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([{ action: 'asset.add_evidence', path: 'readings.odometer', evidence: { collection: 'file', id: expect.any(String) } }]);
});

test('same-name attachments stay distinguishable and a lost reply checks the selected version without a second write', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_file_details=duplicates&yours_evidence_lost_reply#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
  await reading.getByRole('button', { name: 'Add evidence', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByRole('button', { name: /Preview.*Old inspection.*A1/ }).click();
  await expect(form.getByLabel('File text')).toHaveText('Old receipt');
  await form.getByRole('button', { name: 'Choose another file' }).click();
  await form.getByRole('button', { name: /Preview.*Renewal.*B2/ }).click();
  await expect(form.getByLabel('File text')).toHaveText('Passport receipt');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toEqual([]);
  await form.getByRole('button', { name: 'Cite this version' }).click();
  await expect(form.getByRole('button', { name: 'Check save' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Cite this version' })).toHaveCount(0);
  await form.getByRole('button', { name: 'Leave and check later' }).click();
  await route.getByRole('button', { name: 'Check evidence save' }).click();
  await expect(route.locator('[data-yours-evidence-receipt]')).toContainText('Renewal');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([
    { action: 'asset.add_evidence', attachment_id: 'existing-file', reviewed: { document: { purpose: 'Renewal', revision: 'B2' } } },
  ]);
});

test('Document evidence opens the cited version until the owner confirms the current one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_file_details=ready#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const reading = route.locator('[data-yours-reading="odometer"]');
  const editor = route.locator('[data-yours-editor]');
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
  await reading.getByRole('button', { name: 'Add evidence', exact: true }).click();
  await editor.getByRole('button', { name: /^Preview.*Passport receipt/ }).click();
  await editor.getByRole('button', { name: 'Cite this version', exact: true }).click();
  await expect(reading.getByRole('button', { name: 'Open evidence', exact: true })).toBeVisible();

  await page.evaluate(() => window.__assetReplaceEvidenceFile());
  const dialog = page.getByRole('dialog', { name: 'File preview' });
  const checkPreview = async (body: string) => {
    await expect(dialog.locator('[data-file-preview-body]')).toHaveText(body);
    await dialog.getByRole('button', { name: 'Close preview' }).click();
    await expect(dialog).toBeHidden();
  };
  const openEvidence = reading.getByRole('button', { name: 'Open evidence', exact: true });
  await openEvidence.click();
  await checkPreview('Passport receipt');

  const review = reading.getByRole('button', { name: 'Review document evidence' });
  await review.click();
  await expect(editor.getByRole('heading', { name: 'Review document evidence' })).toBeFocused();
  await expect(editor).toContainText('The current file differs from the cited version.');
  await editor.getByRole('button', { name: 'Open cited version' }).click();
  await checkPreview('Passport receipt');
  await editor.getByRole('button', { name: 'Open current version' }).click();
  await checkPreview('Updated passport receipt');
  await editor.getByRole('button', { name: 'Review replacement', exact: true }).click();
  await expect(editor).toContainText('Only the citation changes');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toHaveLength(1);
  await editor.getByRole('button', { name: 'Replace citation', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(route.locator('[data-yours-evidence-receipt]')).toBeFocused();
  await openEvidence.click();
  await checkPreview('Updated passport receipt');
  await review.click();
  await expect(editor).toContainText('The cited version is current.');
  await expect(editor.getByRole('button', { name: 'Review replacement' })).toBeHidden();
});

test('A citation with unknown version stays unconfirmed until reviewed', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_file_details=unconfirmed#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const reading = route.locator('[data-yours-reading="odometer"]');
  const editor = route.locator('[data-yours-editor]');
  await expect(reading.getByText('Version unconfirmed')).toBeVisible();
  await reading.getByRole('button', { name: 'Review document evidence' }).click();
  await expect(editor.getByText('Version unconfirmed.', { exact: true })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Open current version' })).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Open cited version' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Confirm current version' }).click();
  await expect(reading.getByText('Version unconfirmed')).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([{
    action: 'asset.add_evidence', replace_evidence: { collection: 'file', id: 'file:received:receipt' },
    selection_revision: 'fixture-v1',
  }]);
});

for (const mode of ['retry', 'mismatch']) test(`Evidence cannot cite a file before its identity is confirmed: ${mode}`, async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_file_details=${mode}#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
  await reading.getByRole('button', { name: 'Add evidence', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const preview = form.getByRole('button', { name: /^Preview/ });
  await expect(form.getByRole('button', { name: 'Retry file name', exact: true })).toBeVisible();
  await expect(preview).toHaveCount(0);
  await expect(form).not.toContainText('Unrelated private file.txt');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toEqual([]);
  if (mode === 'retry') {
    await form.getByRole('button', { name: 'Retry file name', exact: true }).click();
    await preview.click();
    await form.getByRole('button', { name: 'Cite this version', exact: true }).click();
    await expect(form).toHaveCount(0);
    expect(await page.evaluate(() => window.__assetRelationshipWrites)).toHaveLength(1);
  }
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.read'))).toBe(0);
});

test('Review keeps disabled versions separate and cannot grant an old field by saving an unchanged form', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer&yours_writer_history#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const writers = route.getByRole('region', { name: 'Observation writers' });
  const review = writers.getByRole('button', { name: 'Review writer' });
  const form = route.locator('[data-yours-editor]');
  await review.first().click();
  const pressure = form.getByRole('checkbox', { name: 'Pressure · reading' });
  await expect(pressure).not.toBeChecked();
  await expect(form.getByRole('button', { name: 'Review changes' })).toBeDisabled();
  await form.evaluate(node => (node as HTMLFormElement).requestSubmit());
  await form.getByRole('button', { name: 'Cancel' }).click();
  await review.last().click();
  await expect(form.getByRole('heading', { name: 'This version is disabled' })).toBeVisible();
  await expect(form.getByRole('checkbox')).toHaveCount(0);
  await form.getByRole('button', { name: 'Review installed version' }).click();
  await expect(pressure).not.toBeChecked();
  await pressure.check();
  await form.getByRole('button', { name: 'Review changes' }).click();
  await expect(form.getByText('Add', { exact: true }).locator('..')).toContainText('Pressure');
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toEqual([]);
  await form.getByRole('button', { name: 'Save changes' }).click();
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([{ action: 'binding.save', recipe_id: 'health',
    fields: ['readings.odometer', 'readings.pressure', 'observations.damage'] }]);
});

test('Checking an unconfirmed writer change shows the later disable without sending another enrollment', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer&yours_writer_lost_reply#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const form = route.locator('[data-yours-editor]');
  await route.locator('[data-yours-disclosure="Observation writers"]>summary').click();
  await route.getByRole('button', { name: 'Review writer' }).click();
  await form.getByRole('checkbox', { name: 'Pressure · reading' }).check();
  await form.getByRole('button', { name: 'Review changes' }).click();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await form.getByRole('button', { name: 'Check writer access' }).click();
  const outcome = route.locator('[data-writer-receipt]');
  await expect(outcome).toContainText('The earlier change was saved.');
  await expect(outcome).toContainText('Asset monitor · Disabled');
  const sent = await page.evaluate(() => window.__assetRelationshipWrites);
  expect(sent).toMatchObject([{ action: 'binding.save' }, { action: 'binding.resolve', request_id: expect.any(String) }]);
  if (sent[0]?.action !== 'binding.save') throw new Error('Missing writer request');
  expect(sent[1]).toMatchObject({ request_id: sent[0].request_id });
});

test('Switching observation recipes preserves the field choices reviewed for each one', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_writer&yours_multiple_writers#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const reading = route.locator('[data-yours-reading="odometer"]');
  await reading.getByLabel('More actions for Odometer reading', { exact: true }).click();
  await reading.getByRole('button', { name: 'Keep updated from a source', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const recipe = form.getByLabel('Installed observation recipe', { exact: true });
  await recipe.selectOption('health');
  const odometer = form.getByRole('checkbox', { name: 'Odometer · reading', exact: true });
  const damage = form.getByRole('checkbox', { name: 'Damage · condition', exact: true });
  await expect(odometer).toBeChecked(); await damage.uncheck();
  await recipe.selectOption('second'); await recipe.selectOption('health');
  await expect(odometer).toBeChecked(); await expect(damage).not.toBeChecked();
  await form.getByRole('button', { name: 'Review changes' }).click();
  await form.getByRole('button', { name: 'Save changes' }).click();
  expect(await page.evaluate(() => window.__assetRelationshipWrites)).toMatchObject([{ action: 'binding.save', recipe_id: 'health', expected_recipe_hash: 'fixture', fields: ['readings.odometer'] }]);
});
