import { expect, test, type Page } from '@playwright/test';
import { METRIC_ABSENT, METRIC_REGISTRY, MILESTONE_REGISTRY, metricValue, type MetricReadOutput } from '@recued/contracts';
import { HARNESS_ORIGIN } from './helpers/harness-origin.js';

declare global {
  interface Window {
    __statsFixture: {
      data: MetricReadOutput;
      failReads: number;
      readMessage: string;
      nextWrite: 'ok' | 'refuse' | 'lost';
      calls: Array<{ method: string; args?: unknown }>;
    };
  }
}

const stats = (page: Page) => page.locator('[data-recued-stats-route]');
const tag = (page: Page) => stats(page).locator('[data-recued-publish-tag]');
const season = (page: Page) => stats(page).locator('[data-recued-publish-season]');
const retry = (page: Page) => stats(page).getByRole('button', { name: 'Retry reading stats', exact: true });
const stop = (page: Page) => stats(page).locator('[data-recued-publish-stop-action]');
const view = (page: Page, name: 'Readings' | 'Milestones' | 'Publishing') =>
  stats(page).getByRole('button', { name, exact: true });
const calls = (page: Page, method: string) => page.evaluate(name => window.__statsFixture.calls.filter(call => call.method === name), method);
const drain = (page: Page) => page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
let errors: string[] = [], dialogs: string[] = [], popups: string[] = [];

test.beforeEach(({ page }) => {
  errors = []; dialogs = []; popups = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { dialogs.push(dialog.type()); void dialog.dismiss(); });
  page.on('popup', popup => { popups.push(popup.url()); void popup.close(); });
});
test.afterEach(() => {
  expect(errors, 'uncaught browser errors').toEqual([]);
  expect(dialogs, 'browser dialogs').toEqual([]);
  expect(popups, 'popups').toEqual([]);
});

type StatsReadings = NonNullable<MetricReadOutput['snapshot']>['metrics'];
const exampleValues: Readonly<Record<string, number>> = {
  autopilot: 0.5, economy: 3.22, toolmaker: 0.71, waved_through: 2.8, creator: 12, throughput: 4.56,
};
const registryReadings: StatsReadings = Object.values(METRIC_REGISTRY)
  .filter(metric => metric.store === 'snapshot')
  .map(({ metric_id, metric_version, label, description, shape, direction, publishable }) => ({
    metric_id, metric_version, label, description, shape, direction, publishable,
    reading: metricValue(exampleValues[metric_id] ?? 0),
  }));
const registryMilestones: MetricReadOutput['milestones'] = Object.values(MILESTONE_REGISTRY)
  .map(({ milestone_id, label, description, source }, index) => ({
    milestone_id, label, description, detectable: source === 'audit_window',
    earned_at: index === 0 ? Date.parse('2026-10-28T12:00:00Z') : null,
  }));

const open = async (page: Page, options: {
  published?: boolean; failRead?: boolean; empty?: boolean; extraReadings?: number;
  readings?: StatsReadings; publishing?: boolean;
} = {}): Promise<void> => {
  await page.addInitScript(({ opts, milestones }) => {
    const now = Date.parse('2026-10-28T12:00:00Z');
    window.__statsFixture = {
      data: { snapshot: opts.empty ? null : { computed_at: now, window: { from: now - 86_400_000, to: now }, metrics: opts.readings ?? [{
        metric_id: 'autopilot', metric_version: 1, reading: { kind: 'value', value: 0.5 }, label: 'Autopilot',
        description: 'Work that ran without you starting it.', shape: 'share', direction: 'higher', publishable: true,
      }, ...Array.from({ length: opts.extraReadings ?? 0 }, (_, index) => ({
        metric_id: `reading-${index}`, metric_version: 1,
        reading: { kind: 'value' as const, value: index + 1 }, label: `Recorded measure ${index + 1}`,
        description: 'Actions with a recorded outcome in the current measurement window.',
        shape: 'count' as const, direction: 'higher' as const, publishable: false,
      }))], ...(opts.extraReadings ? { diagnostics: {
        unclassified_runs: 2,
        null_trigger_runs: 1,
        unknown_risk_rows: 0,
        hands_off_current: 0,
        hands_off_longest: 4,
        streak_reset_for_gap: true,
        streak_reset_for_rule_change: false,
      } } : {}) },
      artifacts: [], milestones, publications: opts.published ? [{ tag: 'ops', metric_id: 'autopilot', season_id: '1', state: 'active', granted_at: now }] : [] },
      failReads: opts.failRead ? 1 : 0, readMessage: 'Stats temporarily unavailable.', nextWrite: 'ok', calls: [],
    };
    window.__connectionsFixture = async (method, raw) => {
      if (!method.startsWith('metric.')) return undefined;
      const state = window.__statsFixture;
      const args = raw as { tag: string; metric_id: string; season_id: string } | undefined;
      state.calls.push({ method, args });
      if (method === 'metric.read') {
        if (state.failReads > 0) { state.failReads--; return { error: { code: 'fixture_read_failed', message: state.readMessage } }; }
        return { result: structuredClone(state.data) };
      }
      const outcome = state.nextWrite; state.nextWrite = 'ok';
      if (outcome === 'refuse') return { error: { code: 'fixture_command_refused', message: 'The request was refused.' } };
      if (method === 'metric.publish' && args) state.data = { ...state.data, publications: [
        ...state.data.publications.filter(pub => pub.tag !== args.tag),
        { ...args, state: 'active', granted_at: now },
      ] };
      if (method === 'metric.unpublish' && args) state.data = { ...state.data, publications:
        state.data.publications.map(pub => pub.tag === args.tag ? { ...pub, state: 'withdrawing' } : pub) };
      const results = method === 'metric.submit' ? state.data.publications.map(pub => ({
        kind: pub.state === 'withdrawing' ? 'withdrawn' : 'ranked', board_id: pub.tag,
      })) : [];
      if (method === 'metric.submit') state.data = { ...state.data, publications:
        state.data.publications.filter(pub => pub.state !== 'withdrawing') };
      if (outcome === 'lost') return { error: { code: 'fixture_reply_lost', message: 'The response was lost.' } };
      if (method === 'metric.submit') return { result: { ok: true, sent: true, results } };
      return { result: { ok: true } };
    };
  }, { opts: options, milestones: options.readings ? registryMilestones : [] });
  await page.goto(`${HARNESS_ORIGIN}/full-app-harness.html#stats`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(stats(page)).toHaveAttribute('aria-busy', 'false');
  if (options.publishing) await view(page, 'Publishing').click();
};

const preview = async (page: Page): Promise<void> => {
  await tag(page).fill('my-board'); await season(page).fill('2026');
  await stats(page).getByRole('button', { name: 'Preview what would be sent', exact: true }).click();
  await expect(stats(page).locator('[data-recued-publish-confirm]')).toBeVisible();
};

test('desktop Stats keeps the Readings headings in view while the table scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await open(page, { extraReadings: 19 });
  const readings = stats(page).locator('.stats-readings');
  const headings = readings.getByRole('columnheader');
  await expect(headings).toHaveText(['Measure', 'Today', 'What it means']);
  const scrolledPastHeading = await page.locator('[data-recued-webclient-content]').evaluate(scroller => {
    const table = scroller.querySelector<HTMLTableElement>('.stats-readings table')!;
    const headingBottom = table.tHead!.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top;
    const originalScroll = scroller.scrollTop;
    scroller.scrollTop += table.offsetHeight / 2;
    return scroller.scrollTop - originalScroll > headingBottom;
  });
  expect(scrolledPastHeading).toBe(true);
  for (const name of ['Measure', 'Today', 'What it means']) {
    await expect(readings.getByRole('columnheader', { name, exact: true })).toBeInViewport({ ratio: 1 });
  }
});

test('desktop Stats opens Coverage beside the readings and preserves it through resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await open(page, { extraReadings: 19 });
  const root = stats(page);
  const disclosure = root.getByRole('region', { name: 'Coverage and diagnostics' });
  const toggle = root.getByRole('button', { name: 'Coverage', exact: true });
  const reading = root.locator('.stats-readings').getByRole('row', { name: /^Recorded measure 4\b/ });
  await expect(reading).toBeInViewport({ ratio: 1 });
  await expect(toggle).toBeInViewport({ ratio: 1 });
  const before = await reading.boundingBox();
  const bounds = (await toggle.boundingBox())!;
  // Exercise the visible disclosure without a locator click scrolling it into view.
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const unclassifiedRuns = disclosure.getByRole('row').filter({ hasText: 'unclassified runs' });
  await expect(unclassifiedRuns.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  await expect(reading).toBeInViewport({ ratio: 1 });
  expect(await reading.boundingBox()).toEqual(before);

  await toggle.focus();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 620 });
    await expect(disclosure).toBeVisible();
    await expect(view(page, 'Readings')).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toBeFocused();
    await expect(toggle).toBeInViewport({ ratio: 1 });
  }
  await toggle.press('Enter');
  await expect(disclosure).toBeHidden();
  expect(await page.evaluate(() => window.__statsFixture.calls.map(call => call.method))).toEqual(['metric.read']);
});

test('phone Stats fits the current readings and lets owners reveal definitions and milestones', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 620 });
  await open(page, { readings: registryReadings });
  const root = stats(page);
  const readings = root.getByRole('region', { name: 'Readings', exact: true });
  const rows = readings.locator('tbody tr');
  await expect(rows).toHaveCount(registryReadings.length);
  for (const width of [360, 390]) {
    await page.setViewportSize({ width, height: 620 });
    for (const row of await rows.all()) await expect(row).toBeInViewport({ ratio: 1 });
    await expect(root.getByRole('button', { name: 'Coverage', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(view(page, 'Milestones')).toBeInViewport({ ratio: 1 });
    await expect(view(page, 'Publishing')).toBeInViewport({ ratio: 1 });
  }
  const autopilot = readings.locator('details').filter({ hasText: 'Autopilot' });
  const definition = autopilot.getByText(METRIC_REGISTRY.autopilot!.description, { exact: false });
  await expect(definition).toBeHidden();
  await autopilot.locator('summary').click();
  await expect(definition).toBeVisible();
  await view(page, 'Milestones').click();
  await expect(root.getByRole('row', { name: /Hands off/ })).toBeVisible();
  await expect(readings).toBeHidden();
  await view(page, 'Readings').click();
  await expect(definition).toBeVisible();
  await autopilot.locator('summary').press('Enter');
  await expect(definition).toBeHidden();
  expect(await page.evaluate(() => window.__statsFixture.calls.map(call => call.method))).toEqual(['metric.read']);
});

test('one publishing editor keeps separate eligible score drafts and previews the selected payload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const readings = registryReadings.map(metric => metric.metric_id === 'toolmaker'
    ? { ...metric, reading: METRIC_ABSENT } : metric);
  await open(page, { readings, publishing: true });
  const root = stats(page);
  const score = root.getByRole('combobox', { name: 'Score', exact: true });
  const choices = await score.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(choices).toEqual(readings.filter(metric => metric.publishable && metric.reading.kind === 'value')
    .map(metric => metric.metric_id));
  await expect(tag(page)).toHaveCount(1);
  await tag(page).fill('autopilot-board');
  await season(page).fill('2026');
  await score.selectOption('economy');
  await expect(tag(page)).toHaveValue('');
  await expect(season(page)).toHaveValue('1');
  await tag(page).fill('economy-board');
  await season(page).fill('2027');
  await score.selectOption('autopilot');
  await expect(tag(page)).toHaveValue('autopilot-board');
  await expect(season(page)).toHaveValue('2026');
  await score.selectOption('economy');
  await expect(tag(page)).toHaveValue('economy-board');
  await expect(season(page)).toHaveValue('2027');
  await root.getByRole('button', { name: 'Preview what would be sent', exact: true }).click();
  await expect(score).toBeDisabled();
  const review = root.getByRole('region', { name: 'Review publishing Economy', exact: true });
  const payload = await review.locator('[data-recued-publish-payload]').textContent();
  expect(JSON.parse(payload!)).toEqual({ 'economy-board': {
    value: '3.2200', definition_version: METRIC_REGISTRY.economy!.metric_version,
  } });
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(tag(page)).toBeFocused();
  await expect(tag(page)).toHaveValue('economy-board');
  await expect(season(page)).toHaveValue('2027');
  expect(await page.evaluate(() => window.__statsFixture.calls.map(call => call.method))).toEqual(['metric.read']);
});

test('the selected publishing view keeps its preview and Cancel restores its draft across resize', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, { extraReadings: 19 });
  const root = stats(page);
  await expect(root.getByRole('heading', { name: 'Milestones', exact: true })).toBeVisible();
  await view(page, 'Publishing').click();
  const previewButton = root.getByRole('button', { name: 'Preview what would be sent', exact: true });
  await expect(previewButton).toBeInViewport({ ratio: 1 });
  await preview(page);
  const review = root.getByRole('region', { name: 'Review publishing Autopilot', exact: true });
  const payload = review.locator('[data-recued-publish-payload]');
  const exactPayload = await payload.textContent();
  expect(exactPayload).toContain('my-board');
  const cancel = review.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();

  await page.setViewportSize({ width: 390, height: 740 });
  await expect(view(page, 'Publishing')).toHaveAttribute('aria-pressed', 'true');
  await expect(payload).toHaveJSProperty('textContent', exactPayload);
  await expect(cancel).toBeFocused();
  const cancelAndCheckDraft = async () => {
    await cancel.press('Enter');
    await expect(review).toHaveCount(0);
    await expect(tag(page)).toHaveValue('my-board');
    await expect(season(page)).toHaveValue('2026');
    await expect(tag(page)).toBeFocused();
  };
  await cancelAndCheckDraft();

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(view(page, 'Publishing')).toHaveAttribute('aria-pressed', 'true');
  await expect(root.getByRole('region', { name: 'Readings', exact: true })).toBeVisible();
  await expect(tag(page)).toBeFocused();
  await previewButton.click();
  await expect(payload).toHaveJSProperty('textContent', exactPayload);
  await cancelAndCheckDraft();
  expect(await calls(page, 'metric.publish')).toEqual([]);
  expect(await calls(page, 'metric.submit')).toEqual([]);
});

test('an initial Stats read failure offers a read-only Retry', async ({ page }) => {
  await open(page, { failRead: true });
  await expect(stats(page).getByRole('alert')).toContainText('Stats temporarily unavailable.');
  await page.evaluate(() => { window.__statsFixture.failReads = 1; window.__statsFixture.readMessage = ''; });
  await retry(page).click();
  await expect(stats(page).getByRole('alert')).toContainText('Could not read your stats');
  await expect(retry(page)).toBeEnabled();
  await retry(page).focus(); await retry(page).press('Enter');
  await expect(stats(page).locator('tr[data-metric="autopilot"]')).toContainText('50%');
  await expect(stats(page).getByRole('alert')).toHaveCount(0);
  await expect(stats(page).getByRole('heading', { name: 'Stats', exact: true })).toBeFocused();
  expect((await calls(page, 'metric.read')).length).toBe(3);
  expect(await calls(page, 'metric.publish')).toEqual([]); expect(await calls(page, 'metric.unpublish')).toEqual([]);
  expect(await calls(page, 'metric.submit')).toEqual([]);
});

test('a refused publication keeps its preview and restores entered values on Cancel', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, { publishing: true }); const initialReads = (await calls(page, 'metric.read')).length;
  await preview(page);
  expect((await calls(page, 'metric.read')).length).toBe(initialReads);
  await page.evaluate(() => { window.__statsFixture.nextWrite = 'refuse'; });
  await stats(page).getByRole('button', { name: 'Publish this number', exact: true }).click();
  await expect(stats(page).getByRole('alert')).toContainText('confirm publishing');
  await expect(stats(page).locator('[data-recued-publish-payload]')).toContainText('my-board');
  await expect(stats(page).locator('[data-recued-publish-confirm-action]')).toHaveAttribute('data-season', '2026');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('stats-preview-recovery-phone.png'), fullPage: true });
  await retry(page).click(); await expect(stats(page)).toHaveAttribute('aria-busy', 'false');
  expect((await calls(page, 'metric.publish')).length).toBe(1);
  await stats(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(tag(page)).toHaveValue('my-board'); await expect(season(page)).toHaveValue('2026'); await expect(tag(page)).toBeFocused();
});

test('a lost publishing reply reconciles saved settings without another publish', async ({ page }) => {
  await open(page, { publishing: true }); await preview(page);
  await page.evaluate(() => { window.__statsFixture.nextWrite = 'lost'; });
  await stats(page).getByRole('button', { name: 'Publish this number', exact: true }).click();
  await expect(stop(page)).toHaveAttribute('data-tag', 'my-board');
  await expect(stats(page).locator('[data-recued-publish-confirm]')).toHaveCount(0);
  await expect(stats(page).getByRole('alert')).toHaveCount(0);
  await expect(stats(page)).toContainText('Publishing is enabled for #my-board.');
  expect((await calls(page, 'metric.publish')).length).toBe(1);
});

test('a confirmed stop remains visible when its follow-up read fails', async ({ page }) => {
  await open(page, { published: true, publishing: true }); await tag(page).fill('next-board'); await season(page).fill('2027');
  await page.evaluate(() => { window.__statsFixture.failReads = 1; });
  await stop(page).click();
  await expect(stats(page)).toContainText('Stop request saved for #ops.');
  await expect(stats(page).locator('[data-recued-stats-stale]')).toBeVisible();
  await expect(stats(page).locator('tr[data-metric="autopilot"]')).toContainText('50%');
  await expect(stop(page)).toBeDisabled(); await stop(page).dispatchEvent('click');
  await expect(tag(page)).toHaveValue('next-board'); await expect(season(page)).toHaveValue('2027');
  const review = stats(page).getByRole('button', { name: 'Preview what would be sent', exact: true });
  await expect(review).toBeDisabled(); await review.dispatchEvent('click');
  await expect(stats(page).locator('[data-recued-publish-confirm]')).toHaveCount(0);
  await retry(page).click(); await expect(stats(page).locator('[data-recued-publish-withdrawing]')).toBeVisible();
  expect((await calls(page, 'metric.unpublish')).length).toBe(1);
});

test('a refused stop shows its error and Retry does not repeat the command', async ({ page }) => {
  await open(page, { published: true, publishing: true });
  await page.evaluate(() => { window.__statsFixture.nextWrite = 'refuse'; });
  await stop(page).click();
  await expect(stats(page).getByRole('alert')).toContainText('confirm stopping publication');
  await retry(page).click(); await expect(stats(page)).toHaveAttribute('aria-busy', 'false');
  expect((await calls(page, 'metric.unpublish')).length).toBe(1);
  await expect(stop(page)).toBeEnabled();
  await stop(page).click(); await expect(stats(page).locator('[data-recued-publish-withdrawing]')).toBeVisible();
  expect((await calls(page, 'metric.unpublish')).length).toBe(2);
});

test('a pending stop rejects repeats while native draft editing survives completion', async ({ page }) => {
  await open(page, { published: true, publishing: true });
  await tag(page).pressSequentially('next-board'); await tag(page).press('ControlOrMeta+z');
  const undone = await tag(page).inputValue(); expect(undone).not.toBe('next-board');
  await tag(page).press('ControlOrMeta+Shift+z'); await expect(tag(page)).toHaveValue('next-board');
  await page.evaluate(() => window.__app.holdRpcResponses?.('metric.unpublish'));
  await stop(page).click(); await expect(stop(page)).toBeDisabled(); await stop(page).dispatchEvent('click'); await stop(page).press('Enter');
  expect((await calls(page, 'metric.unpublish')).length).toBe(1);
  await tag(page).focus(); await tag(page).evaluate((input: HTMLInputElement) => input.setSelectionRange(2, 7, 'backward'));
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(tag(page)).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('metric.unpublish'))).toBe(1);
  await expect(stats(page)).toHaveAttribute('aria-busy', 'false'); await expect(tag(page)).toBeFocused();
  expect(await tag(page).evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd, input.selectionDirection])).toEqual([2, 7, 'backward']);
  await tag(page).press('ControlOrMeta+z'); await expect(tag(page)).toHaveValue(undone);
  await tag(page).press('ControlOrMeta+Shift+z'); await expect(tag(page)).toHaveValue('next-board');
  expect(await calls(page, 'metric.publish')).toEqual([]);
});

test('pending submission is single-flight and a lost result never claims nothing changed', async ({ page }) => {
  await open(page, { published: true, publishing: true });
  await stop(page).click();
  await expect(stats(page).locator('[data-recued-publish-withdrawing]')).toBeVisible();
  await page.evaluate(() => { window.__statsFixture.nextWrite = 'lost'; window.__app.holdRpcResponses?.('metric.submit'); });
  const send = stats(page).locator('[data-recued-submit-action]'); await send.click();
  await expect(send).toBeDisabled(); await send.dispatchEvent('click'); await send.press('Enter');
  expect((await calls(page, 'metric.submit')).length).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('metric.submit'))).toBe(1);
  await expect(stats(page).locator('[data-recued-submit-status="send_failed"]')).toContainText('Could not confirm delivery');
  await expect(stats(page)).not.toContainText('Nothing changed');
  await expect(stats(page)).not.toContainText('withdrawal confirmed');
  await expect(stats(page)).not.toContainText('press send again');
  await expect(stats(page).locator('[data-recued-submit-action]')).toHaveCount(0);
  expect((await calls(page, 'metric.submit')).length).toBe(1);
});

test('leaving Stats during publishing does not trigger another read or reclaim focus', async ({ page }) => {
  await open(page, { publishing: true }); await preview(page);
  await page.evaluate(() => window.__app.holdRpcResponses?.('metric.publish'));
  await stats(page).getByRole('button', { name: 'Publish this number', exact: true }).click();
  await expect.poll(async () => (await calls(page, 'metric.publish')).length).toBe(1);
  await page.evaluate(() => window.__app.setHash('#chat'));
  const input = page.locator('[data-recued-chat-route-input]'); await input.fill('Keep this question');
  const before = (await calls(page, 'metric.read')).length;
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('metric.publish'))).toBe(1); await drain(page);
  await expect(input).toBeFocused(); await expect(input).toHaveValue('Keep this question'); await expect(stats(page)).toHaveCount(0);
  expect((await calls(page, 'metric.read')).length).toBe(before);
});

test('publishing controls remain available without a measured snapshot and fit on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 }); await open(page, { published: true, empty: true });
  await expect(stats(page).getByText('Nothing measured yet.', { exact: false })).toBeVisible();
  await view(page, 'Publishing').click();
  await expect(stop(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('stats-recovery-phone.png'), fullPage: true });
  await stop(page).click(); await expect(stats(page).locator('[data-recued-publish-withdrawing]')).toBeVisible();
  expect((await calls(page, 'metric.unpublish')).length).toBe(1);
  await stats(page).locator('[data-recued-submit-action]').click();
  await expect(stats(page).getByRole('status')).toContainText('1 withdrawal confirmed');
  await expect(stats(page).locator('[data-recued-publish-withdrawing]')).toHaveCount(0);
  await expect(stats(page).locator('[data-recued-submit-action]')).toHaveCount(0);
  expect((await calls(page, 'metric.submit')).length).toBe(1);
});
