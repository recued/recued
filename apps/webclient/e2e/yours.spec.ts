import { expect, test, type Locator, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks, DRAWER_TOGGLE, DRAWER_ACTION } from './helpers/full-app.js';
import { SECRET_MASK } from '../src/shell/secret-on-screen.js';
import { openChatHistory } from './helpers/chat-history.js';
import { installCalendarEventFixture } from './helpers/calendar-event-fixture.js';
import { installAssetReservationsFixture } from './helpers/asset-reservations-fixture.js';

type BodyNumbersCall = { method: string; args: Record<string, unknown> };

declare global { interface Window {
  __assetChatCalls: Array<{ method: string; args: Record<string, unknown> }>;
  __assetRuleWrites: import('@recued/contracts').YoursCommand[];
  __occurrenceRenewals: import('@recued/contracts').YoursCommand[];
  __assetFactWrites: import('@recued/contracts').YoursCommand[];
  __navigationOpens: import('@recued/contracts').YoursCommand[];
  __assetHandoffWrites: import('@recued/contracts').YoursCommand[];
  __assetReportReading(id: string, field: string, value: number, unit: string, asOf: number): void;
  __assetSummaries: import('@recued/contracts').YoursAssetSummary[];
  __bodyNumbers: { calls: BodyNumbersCall[]; refuseSend: () => void };
  __bodyMeasurementRequests: unknown[];
  __appleHealthSetup: { writes: string[]; clipboard: string[]; token?: string };
  __lastTimeRecovery: {
    reads: number; writes: Array<'on' | 'off'>;
    release(kind: 'read' | 'save', reply: { result?: unknown; error?: { code: string; message: string } }): void;
  };
} }
const captureAssetChatCalls = (page: Page) => page.evaluate(() => {
  window.__assetChatCalls.length = 0;
});

installFullAppHooks();

test('Pursuit rhythm on a phone includes the two choices in More and reveals an incomplete count', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_rhythms=1&close_day_on=1#yours/pursuits`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Add pursuit', exact: true }).click();
  const form = route.locator('[data-yours-pursuit-editor]');
  await form.getByLabel('What you are working toward').fill('Play the piano again');
  const group = form.getByRole('radiogroup', { name: 'How would you like to go about it?' });
  const more = form.getByText('More: a count, a date, exact days, who can see it', { exact: true });
  await expect(group.getByRole('radio')).toHaveCount(3);
  await expect(group.getByRole('radio', { name: 'Slowly' })).toHaveAccessibleDescription('Every other week, and every week as a date gets close.');
  await expect(group.getByRole('radio', { name: 'Steadily' })).toBeChecked();
  await expect(form.locator('[name=pursuit-how-often]')).toHaveCount(0);
  await expect(form.getByLabel('Progress (optional)')).toBeHidden();
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await group.getByRole('radio', { name: 'Steadily' }).press('ArrowDown');
  const daily = group.getByRole('radio', { name: 'As much as possible' });
  await expect(daily).toBeChecked();
  await daily.press('ArrowDown');
  const monthly = form.getByRole('radio', { name: 'Once a month' });
  await expect(monthly).toBeFocused();
  // The last two radios belong to the same group in the accessibility tree, even across More.
  expect(await group.ariaSnapshot()).toContain('radio "Once a month"');
  expect(await group.ariaSnapshot()).toContain('radio "Off"');
  await expect(monthly).toBeChecked();
  await expect(daily).not.toBeChecked();
  const evening = form.getByLabel('Ask me in the evening');
  await expect(evening).toBeChecked();
  await evening.uncheck();
  await monthly.press('ArrowDown');
  await expect(form.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  await group.getByRole('radio', { name: 'Slowly' }).check();
  await more.click();
  await group.getByRole('radio', { name: 'Slowly' }).press('ArrowUp');
  await expect(form.getByRole('radio', { name: 'Off', exact: true })).toBeFocused();
  await expect(form.locator('input[type=radio]:checked')).toHaveCount(1);
  await form.getByLabel('Progress (optional)').fill('3');
  await more.click();
  const add = form.getByRole('button', { name: 'Add pursuit' });
  await add.click();
  const unit = form.getByLabel('Counted in');
  await expect(unit).toBeFocused();
  await unit.fill('songs');
  await monthly.check();
  expect(await form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await add.click();
  await route.getByRole('button', { name: 'Play the piano again', exact: true }).click();
  await route.getByRole('button', { name: 'Edit Play the piano again' }).click();
  await expect(monthly).toBeVisible();
  await expect(monthly).toBeChecked();
  await expect(evening).not.toBeChecked();
});

test('Pursuit rhythm on desktop keeps a former Daily and its days through validation and a failed save', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&pursuit_daily=1&pursuit_rhythms=1&close_day_on=1&yours_fail_once=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  const frequency = route.locator('[data-yours-fact="settings.how_often"]');
  await expect(frequency).toContainText('Slowly, only on Sat: a step after five of those days without it');
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  const form = route.locator('[data-yours-pursuit-editor]');
  await expect(form.getByRole('radio', { name: 'Slowly' })).toBeChecked();
  await expect(form.getByText('Every fifth day, at least every two weeks, and every day as a date gets close.')).toBeVisible();
  await expect(form.getByRole('checkbox', { name: 'Saturday' })).toBeChecked();
  await expect(form.getByRole('group', { name: 'Days of week' })).not.toContainText('Daily');
  await expect(form.getByLabel('Ask me in the evening')).not.toBeChecked();
  const progress = form.getByLabel('Progress (optional)');
  await progress.press('e'); // an unfinished number, refused by the browser itself
  await form.locator('summary').click();
  const save = form.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  await expect(progress).toBeFocused();
  await progress.fill('');
  const steady = form.getByRole('radio', { name: 'Steadily' });
  await steady.check();
  await save.click();
  await expect(route.getByRole('alert')).toContainText('fixture write is unavailable');
  await expect(steady).toBeChecked();
  await save.click();
  await expect(frequency).toHaveText('Steadily, only on Sat: a step every week');
  await expect(route.getByText('Every time', { exact: true })).toHaveCount(0);
  // Only the interval changes, but the final request must still carry both settings.
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  await form.getByRole('radio', { name: 'As much as possible' }).check();
  await save.click();
  await expect(frequency).toHaveText('As much as possible, only on Sat: a step every day you have room for it');
  expect(await page.evaluate(() => window.__assetFactWrites.at(-1))).toMatchObject({
    action: 'asset.update', patch: { settings: { how_often: 'daily', every_time: true } },
  });
});

// 2026-12-27 — what the server compares and what each case says are unit tests (`d-342-pursuit-form-save.test.ts`,
// `d-342-pursuits.test.ts`). This is that the page keeps the form, says it at Progress, and saves on the second press.
test('a Progress saved while its form was open is said at the field, and the next Save puts the owner’s in its place', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_days=1&yours_progress_meanwhile=1#yours/asset/read-books`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Edit pursuit', exact: true }).click();
  const form = route.locator('[data-yours-pursuit-editor]');
  const progress = form.getByLabel('Progress (optional)', { exact: true });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  await progress.fill('6');
  await form.getByLabel('Counted in', { exact: true }).fill('books');
  await form.getByLabel('Why (optional)').fill('For the quiet');
  await save.click();
  await expect(progress).toBeFocused();
  await expect(progress).toHaveAccessibleErrorMessage('Progress is now 5 books, saved while this form was open. Save again to put yours in its place.');
  await expect(progress).toHaveValue('6');
  await expect(form.getByLabel('Why (optional)')).toHaveValue('For the quiet');
  await save.click();
  await expect(form).toHaveCount(0);
  await expect(route).toContainText('6 books');
  await expect(route).toContainText('For the quiet');
});

test('Yours links a service appointment and follows the exact saved Calendar event', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  await installCalendarEventFixture(page);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_service_appointments#yours/asset/kitchen-boiler/view/activity`);
  await page.evaluate(() => window.__calendarEvent.changeSavedTitle('Annual boiler service'));
  const route = page.locator('[data-recued-yours]');
  const services = route.getByRole('region', { name: 'Service history', exact: true });
  const link = services.getByRole('button', { name: 'Link appointment', exact: true });
  const due = services.getByText('Next service due');
  await expect(due).toContainText('Oct 21, 2026');
  await link.click();
  const editor = route.locator('[data-yours-editor]');
  const search = editor.getByRole('combobox', { name: 'Find a Calendar event' });
  await expect(search).toBeFocused();
  await search.fill('annual boiler');
  await expect(editor.getByRole('option', { name: /Annual boiler service/ })).toBeVisible();
  await search.press('ArrowDown');
  await search.press('Enter');
  await editor.getByRole('button', { name: 'Link appointment', exact: true }).click();
  const change = services.getByRole('button', { name: 'Change appointment', exact: true });
  await expect(change).toBeFocused();
  await expect(services.getByText(/^Booked for/)).toContainText('Annual boiler service');
  await change.click();
  await expect(editor.getByRole('option', { name: /Annual boiler service/ })).toBeVisible();
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(change).toBeFocused();
  await services.getByRole('link', { name: 'Open appointment', exact: true }).click();
  await expect(page.locator('.calendar-event').getByRole('heading', { name: 'Annual boiler service', exact: true })).toBeVisible();
  await page.goBack();
  await expect(services.getByRole('link', { name: 'Open appointment', exact: true })).toBeVisible();

  await page.evaluate(() => {
    window.__calendarEvent.moveSavedEvent(Date.parse('2026-11-05T16:00:00Z'));
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'warehouse', collection: 'calendar', op: 'update',
      id: 'cal:local:event-1', cursor: Date.now() } });
  });
  await expect(services.getByText(/^Booked for/)).toContainText('Nov 5, 2026');
  await expect(due).toContainText('Oct 21, 2026');
  await page.evaluate(() => {
    window.__calendarEvent.setStatus('cancelled');
    window.__app.fireMessage({ type: 'server_event', event: { kind: 'warehouse', collection: 'calendar', op: 'update',
      id: 'cal:local:event-1', cursor: Date.now() + 10_000 } });
  });
  await expect(services.getByText('Appointment cancelled. Rebooking needed.')).toBeVisible();
  await expect(services.getByRole('link', { name: 'Open appointment', exact: true })).toHaveCount(0);
  await change.click();
  await editor.getByRole('button', { name: 'Unlink appointment', exact: true }).click();
  await expect(link).toBeFocused();
  await expect(due).toContainText('Oct 21, 2026');
});

test('Yours adds a mileage limit and logs the odometer for the next service cycle', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_service_mileage#yours/asset/service-van/view/rules`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Edit rule', exact: true }).click();
  const editor = route.locator('[data-yours-editor]');
  await editor.getByRole('checkbox', { name: 'Also due by mileage', exact: true }).check();
  await editor.getByLabel('Mileage interval', { exact: true }).fill('1000');
  await editor.getByLabel('Odometer at last service', { exact: true }).fill('10000');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(editor).toHaveCount(0);
  const saved = await page.evaluate(() => window.__assetRuleWrites.at(-1));
  expect(saved).toMatchObject({ action: 'rule.edit', changes: { when: {
    kind: 'interval', field: 'last_serviced_on', every: { amount: 12, unit: 'months' },
    mileage: { every: 1_000, unit: 'mi', last_service: { on: '2026-01-03', value: 10_000 } },
  } } });
  await assetSection(route, 'Activity');
  const services = route.getByRole('region', { name: 'Service history', exact: true });
  await expect(services.getByText('Mileage limit reached', { exact: true })).toBeVisible();
  await expect(services.getByText(/Mileage limit · 11,000 mi/)).toBeVisible();

  const log = route.getByRole('button', { name: 'Log service', exact: true });
  await log.click();
  await editor.getByLabel('Work performed', { exact: true }).fill('Completed scheduled service');
  const odometer = editor.getByLabel('Odometer at service', { exact: true });
  await expect(odometer).toHaveAttribute('required', '');
  await odometer.fill('11120');
  const submit = editor.getByRole('button', { name: 'Save service', exact: true });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(route.getByRole('article').filter({ hasText: 'Completed scheduled service' }).getByRole('heading')).toBeFocused();
  await expect(services.getByText('Odometer · 11,120 mi', { exact: true })).toBeVisible();
  await expect(services.getByText(/Mileage limit · 12,120 mi/)).toBeVisible();
  await expect(services.getByText('Next service due')).toContainText('Oct 17, 2027');
});

test('Yours logs and corrects a service cost alongside its due date and saved receipt', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 550 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_service_visits&yours_file_pages#yours/asset/kitchen-boiler/view/activity`);
  const route = page.locator('[data-recued-yours]');
  const log = route.getByRole('button', { name: 'Log service', exact: true });
  await log.click();
  const editor = route.locator('[data-yours-editor]');
  const date = editor.getByLabel('Service date', { exact: true });
  await expect(date).toBeFocused();
  await date.fill('2026-10-12');
  await editor.getByLabel('Work performed', { exact: true }).fill('Cleaned burner and replaced seals.');
  const amount = editor.getByLabel('Service cost (optional)', { exact: true });
  const currency = editor.getByLabel('Currency code', { exact: true });
  const save = editor.getByRole('button', { name: 'Save service', exact: true });
  await currency.fill('usd');
  for (const invalid of ['1,000', '100.005']) {
    await amount.fill(invalid);
    await save.click();
    await expect(amount).toBeFocused();
    await expect(amount).toHaveAttribute('aria-invalid', 'true');
    await expect(amount).toBeInViewport({ ratio: 1 });
    await amount.click({ trial: true });
  }
  await amount.fill('100.05');
  const choose = editor.getByRole('button', { name: 'Choose receipt from Files' });
  await choose.click();
  const files = page.getByRole('dialog', { name: 'Choose a service receipt', exact: true });
  await files.getByLabel('Search file names').fill('Boiler certificate');
  await files.getByRole('radio', { name: /Boiler certificate.txt/ }).check();
  await files.getByRole('button', { name: 'Use this file' }).click();
  await expect(choose).toBeFocused();
  await expect(editor.getByText('Boiler certificate.txt', { exact: true })).toBeVisible();
  await save.click();
  await expect(route.getByRole('article').filter({ hasText: 'Cleaned burner and replaced seals.' }).getByRole('heading')).toBeFocused();
  await expect(route.getByText('Cleaned burner and replaced seals.', { exact: true })).toBeVisible();
  await expect(route.getByText('Next service due')).toContainText('Oct 12, 2027');
  await expect(route.getByText('Recorded service costs')).toContainText('100.05 USD');
  const correct = route.getByRole('button', { name: 'Correct visit', exact: true });
  await correct.click();
  await expect(date).toBeFocused();
  await expect(date).toHaveValue('2026-10-12');
  await expect(amount).toHaveValue('100.05');
  await expect(currency).toHaveValue('USD');
  await date.fill('2026-10-08');
  await editor.getByLabel('Work performed', { exact: true }).fill('Replaced seals and tested the boiler.');
  await amount.fill('95');
  const writesBeforeReview = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  const review = editor.getByRole('button', { name: 'Review correction', exact: true });
  await review.click();
  const changes = editor.getByRole('region', { name: 'Review service correction' });
  await expect(changes.getByRole('heading')).toBeFocused();
  const dueChange = changes.getByText('Oct 8, 2027', { exact: true });
  await expect(changes).toContainText('Oct 12, 2027');
  await expect(dueChange).toBeInViewport({ ratio: 1 });
  await expect(changes.getByText('95.00 USD')).toBeInViewport({ ratio: 1 });
  await dueChange.click({ trial: true });
  await amount.fill('94.50');
  await expect(editor.getByRole('button', { name: 'Save correction', exact: true })).toHaveCount(0);
  await review.click();
  await expect(changes.getByText('100.05 USD')).toBeVisible();
  await expect(changes.getByText('94.50 USD')).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(writesBeforeReview);
  await editor.getByRole('button', { name: 'Save correction', exact: true }).click();
  await expect(correct).toBeFocused();
  await expect(route.getByText('Next service due')).toContainText('Oct 8, 2027');
  await expect(route.getByText('Recorded service costs')).toContainText('94.50 USD');
  await expect(route.getByText('Cost · 94.50 USD', { exact: true })).toBeVisible();
  await expect(route.getByText('Replaced seals and tested the boiler.', { exact: true })).toBeVisible();
  await route.getByText('Last correction', { exact: true }).click();
  await expect(route.getByText('Cleaned burner and replaced seals.', { exact: true })).toBeVisible();
  await expect(route.getByText('Previous cost · 100.05 USD', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Open receipt · Boiler certificate.txt', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'File preview' })).toContainText('Boiler certificate.txt');
});

test('Yours recovers a saved older visit after a lost reply and corrects that visit once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_service_visits=lost#yours/asset/kitchen-boiler/view/activity`);
  const route = page.locator('[data-recued-yours]');
  const editor = route.locator('[data-yours-editor]');
  await route.getByRole('button', { name: 'Log service' }).click();
  await editor.getByLabel('Service date').fill('2025-03-08');
  await editor.getByLabel('Work performed').fill('Installed expansion tank.');
  const cost = editor.getByLabel('Service cost (optional)');
  await cost.fill('125');
  await editor.getByLabel('Currency code').fill('USD');
  await editor.getByRole('button', { name: 'Save service' }).click();
  await expect(editor.getByRole('heading', { name: 'This visit was saved' })).toBeFocused();
  await expect(editor.getByRole('button', { name: 'Keep saved visit' })).toBeVisible();
  await cost.fill('120');
  await editor.getByRole('button', { name: 'Review correction' }).click();
  const changes = editor.getByRole('region', { name: 'Review service correction' });
  await expect(changes).toContainText('125.00 USD');
  await expect(changes).toContainText('120.00 USD');
  await editor.getByRole('button', { name: 'Back to edit' }).click();
  await expect(cost).toHaveValue('120');
  await editor.getByRole('button', { name: 'Review correction' }).click();
  await editor.getByRole('button', { name: 'Save correction' }).click();
  const visit = route.getByRole('article').filter({ hasText: 'Installed expansion tank.' });
  await expect(visit.getByRole('button', { name: 'Correct visit' })).toBeFocused();
  await expect(visit.getByText('Cost · 120.00 USD')).toBeInViewport({ ratio: 1 });
  await expect(route.getByText('Recorded service costs')).toContainText('120.00 USD');
  await route.getByRole('button', { name: 'Show older services' }).click();
  await expect(route.getByRole('button', { name: 'Show older services' })).toBeHidden();
  await expect(visit).toHaveCount(1);
  await visit.getByText('Last correction').click();
  await expect(visit.getByText('Previous cost · 125.00 USD')).toBeVisible();
});

test('Yours retries an interrupted service log under its original identity after an edit', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_service_visits=interrupted#yours/asset/kitchen-boiler/view/activity`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Log service' }).click();
  const work = route.getByLabel('Work performed');
  await work.fill('Cleaned burner.');
  const save = route.getByRole('button', { name: 'Save service' });
  await save.click();
  await expect(route.getByText(/Could not confirm this visit/)).toBeVisible();
  await work.fill('Cleaned burner and replaced seals.');
  await save.click();
  await expect(route.getByRole('article').filter({ hasText: 'Cleaned burner and replaced seals.' }).getByRole('heading')).toBeFocused();
});

test('Yours lending filters active loans and keeps the updated date in the original loan after return', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_lending#yours/asset/projector`);
  const route = page.locator('[data-recued-yours]');
  const lending = route.getByRole('region', { name: 'Lending', exact: true });
  const lend = lending.getByRole('button', { name: 'Lend', exact: true });
  const recordReturn = lending.getByRole('button', { name: 'Record return', exact: true });
  const editor = route.locator('[data-yours-editor]');
  const borrower = editor.getByRole('combobox', { name: 'Borrower' });
  const choose = async (name: string) => {
    await lend.click();
    await expect(borrower).toBeFocused();
    await borrower.fill(name);
    const match = editor.getByRole('option', { name: new RegExp(name, 'i') });
    await expect(match).toBeVisible();
    await borrower.press('ArrowDown');
    await borrower.press('Enter');
    await expect(borrower).toHaveValue(name);
  };
  await choose('Ana');
  await editor.getByLabel('Due back (optional)', { exact: true }).fill('2026-11-06');
  await editor.getByRole('button', { name: 'Record loan', exact: true }).click();
  await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
  await expect(lending.getByText(/Due back Nov 6/)).toBeVisible();
  await expect(recordReturn).toBeFocused();
  const back = route.getByRole('link', { name: 'Back to assets', exact: true });
  await back.click();
  await showAssetFilters(route);
  await route.getByLabel('Show assets', { exact: true }).selectOption('on_loan');
  await expect(page).toHaveURL(/#yours\/assets\/filter\/on_loan$/);
  const projector = route.locator('[data-yours-asset="projector"]');
  await expect(projector).toContainText('Lent to Ana · Due back Nov 6, 2026');
  await projector.getByRole('link', { name: 'Projector', exact: true }).click();

  const change = lending.getByRole('button', { name: 'Change return date', exact: true });
  await change.click();
  const dueBack = editor.getByLabel('Due back (optional)', { exact: true });
  await expect(dueBack).toBeFocused();
  await expect(dueBack).toHaveValue('2026-11-06');
  await dueBack.fill('2026-11-13');
  await editor.getByRole('button', { name: 'Save return date', exact: true }).click();
  await expect(change).toBeFocused();
  await back.click();
  await expect(projector).toContainText('Lent to Ana · Due back Nov 13, 2026');

  await page.setViewportSize({ width: 1440, height: 900 });
  const projectorRow = projector.getByRole('button', { name: 'Projector', exact: true });
  await expect(projectorRow.getByText('Lent to Ana', { exact: true })).toBeVisible();
  await expect(projectorRow.getByText('Due back Nov 13, 2026')).toBeVisible();
  await projectorRow.click();
  await expect(assetPreview(route)).toContainText('Lent to Ana · Due back Nov 13, 2026');
  await openPreviewAsset(route).click();
  await recordReturn.press('Enter');
  await expect(editor.getByRole('heading', { name: 'Return equipment' })).toBeFocused();
  await expect(editor).toContainText('Due Nov 13, 2026');
  await editor.getByRole('button', { name: 'Record return of projector' }).press('Enter');
  await expect(route.locator('[data-yours-return-receipt]')).toBeFocused();
  await expect(lend).toBeVisible();
  await lending.getByText('Loan history', { exact: true }).click();
  await expect(lending.getByRole('listitem')).toHaveCount(1);
  await expect(lending.getByRole('listitem')).toContainText(/Lent to Ana on Oct 17, 2026.*Due back Nov 13, 2026.*Returned on/);
  await back.click();
  await expect(page).toHaveURL(/#yours\/assets\/filter\/on_loan$/);
  await expect(projector).toHaveCount(0);
  await expect(route.getByText('No matching loans.', { exact: true })).toBeVisible();

  await page.goBack();
  await choose('Mira');
  await editor.getByRole('button', { name: 'Record loan', exact: true }).click();
  await expect(lending.getByText('Lent to Mira', { exact: true })).toBeVisible();
  if (!await lending.locator('details').evaluate((node: HTMLDetailsElement) => node.open)) {
    await lending.getByText('Loan history', { exact: true }).click();
  }
  await expect(lending.getByRole('listitem')).toContainText(/Lent to Ana.*Returned on/);
});

test.describe('Return equipment', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 620 } });

  test('requires a fresh decision on a corrected label and follows newly attached parts into the kit check', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { returnDate: 'saved', returnReply: 'kit' });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      const record = page.getByRole('button', { name: 'Record return', exact: true });
      await record.tap();
      const form = page.locator('[data-yours-return]');
      await expect(form).toContainText('ana@example.test');
      await expect(form).toContainText('mira@example.test');
      await form.getByRole('button', { name: 'Back to Lending' }).tap();
      await expect(record).toBeFocused();
      expect(fixture.returnRequests).toEqual([]);
      await record.tap();
      const save = form.getByRole('button', { name: 'Record return of AV-82' });
      await expect(save).toBeVisible();
      fixture.changeProjector();
      await save.tap();
      await expect(form.getByRole('status')).toContainText('AV-82');
      await expect(form.getByRole('status')).toContainText('AV-99');
      await expect(form.getByRole('button', { name: /Record return of/ })).toHaveCount(0);
      await form.getByRole('button', { name: 'Review updated return' }).tap();
      fixture.attachRemote();
      await form.getByRole('button', { name: 'Record return of AV-99' }).tap();
      await form.getByRole('button', { name: 'Check kit contents' }).tap();
      const kit = page.locator('[data-yours-contents]');
      await expect(kit).toContainText('RC-14');
      await expect(kit.getByRole('radio', { name: 'Found' })).not.toBeChecked();
      expect(fixture.readProjectorLoans()?.current?.id).toBe('loan:projector-date');
    } finally { fixture.dispose(); }
  });

  test('keeps a confirmed return separate from a failed refresh and loads the next pickup without resubmitting', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { transfer: 'parts', returnReply: 'unread' });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      await page.getByRole('button', { name: 'Record return', exact: true }).tap();
      const form = page.locator('[data-yours-return]');
      await expect(form.getByRole('button', { name: 'Review transfer' })).toBeVisible();
      await form.getByRole('button', { name: 'Record return of AV-82' }).tap();
      await expect(page.locator('[data-yours-return-pending]')).toContainText('Return recorded');
      await expect(page.getByRole('button', { name: 'Record return', exact: true })).toHaveCount(0);
      await expect(page.getByText(/· Lent ·/)).toHaveCount(0);
      await page.getByRole('button', { name: 'Refresh Lending' }).tap();
      const receipt = page.locator('[data-yours-return-receipt]');
      await expect(receipt).toBeFocused();
      await expect(receipt).toContainText('ana@example.test');
      await expect(receipt).toContainText('mira@example.test');
      await receipt.getByRole('button', { name: 'Review pickup for Alex Reed' }).tap();
      await expect(page.locator('[data-yours-pickup]')).toContainText('RC-14');
      expect(fixture.returnRequests).toHaveLength(1);
      expect(fixture.pickupRequests).toEqual([]);
      expect(fixture.readProjectorLoans()?.current).toBeNull();
    } finally { fixture.dispose(); }
  });

  for (const returnReply of ['lost', 'held'] as const) {
    test(`checks a ${returnReply} return after reload without sending a second return`, async ({ page }) => {
      const fixture = await installAssetReservationsFixture(page, { returnDate: 'saved', returnReply });
      try {
        await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
        await page.getByRole('button', { name: 'Record return', exact: true }).tap();
        await page.getByRole('button', { name: 'Record return of AV-82' }).tap();
        const check = page.getByRole('button', { name: 'Check return', exact: true });
        await expect(check).toBeVisible();
        await page.reload();
        await expect(check).toBeVisible();
        await expect(page.getByRole('button', { name: 'Record return', exact: true })).toHaveCount(0);
        await check.tap();
        const receipt = page.locator('[data-yours-return-receipt]');
        await expect(receipt).toContainText(returnReply === 'lost' ? 'Return recorded' : 'Return stopped');
        expect(fixture.returnRequests).toHaveLength(1);
        if (returnReply === 'held') {
          expect(fixture.deliverHeldReturn).toThrow('stopped');
          expect(fixture.readProjectorLoans()?.current?.id).toBe('loan:projector-date');
        } else {
          expect(fixture.readProjectorLoans()?.current).toBeNull();
          expect(fixture.readProjectorLoans()?.reservations?.entries).toHaveLength(1);
        }
      } finally { fixture.dispose(); }
    });
  }
});

test.describe('Change return date', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('reviews a same-day pickup and a changed serial before committing the suggested date', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { returnDate: 'saved' });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      const change = page.getByRole('button', { name: 'Change return date' });
      await change.tap();
      const form = page.locator('[data-yours-return-date]');
      await expect(form).toContainText('On loan to Ana');
      const input = form.getByLabel('Due back (optional)');
      await form.getByRole('button', { name: 'Remove return date' }).tap();
      await expect(form).toContainText('Removing the date');
      await form.getByRole('button', { name: 'Restore date' }).tap();
      const calendar = form.getByRole('group', { name: 'Return date calendar' });
      await calendar.getByRole('button', { name: 'Oct 23, 2026' }).tap();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Enter');
      await expect(input).toHaveValue('2026-10-24');
      await expect(form.getByRole('button', { name: 'Save return date' })).toHaveCount(0);
      await form.getByRole('button', { name: 'Use Fri, Oct 23' }).tap();
      await expect(input).toHaveValue('2026-10-23');
      expect(fixture.dateRequests).toHaveLength(0);
      fixture.changeProjector();
      const save = form.getByRole('button', { name: 'Save return date' });
      await save.tap();
      await expect(form.getByRole('status')).toContainText(/AV-82.*AV-99/);
      await expect(input).toHaveValue('2026-10-23');
      expect(fixture.readProjectorLoans()?.current?.due_on).toBe('2026-10-21');
      await save.tap();
      await expect(change).toBeFocused();
      expect(fixture.readProjectorLoans()?.current?.due_on).toBe('2026-10-23');
    } finally { fixture.dispose(); }
  });

  test('only removes a date explicitly and keeps the loan open', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { returnDate: 'noBooking' });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      const change = page.getByRole('button', { name: 'Change return date' });
      await change.click();
      const form = page.locator('[data-yours-return-date]');
      await form.getByLabel('Due back (optional)').fill('');
      await expect(form.getByRole('button', { name: 'Save return date' })).toBeDisabled();
      await form.getByRole('button', { name: 'Remove return date' }).click();
      await expect(form).toContainText('The loan will stay open');
      expect(fixture.dateRequests).toHaveLength(0);
      await form.getByRole('button', { name: 'Clear return date' }).click();
      await expect(change).toBeVisible();
      expect(fixture.readProjectorLoans()?.current).toMatchObject({ due_on: null, borrower: { name: 'Ana' } });
    } finally { fixture.dispose(); }
  });

  for (const returnDate of ['lost', 'held'] as const) {
    test(`checks a ${returnDate === 'lost' ? 'lost reply after another edit' : 'delayed save'} across reload without resending`, async ({ page }) => {
      const fixture = await installAssetReservationsFixture(page, { returnDate });
      try {
        await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
        const change = page.getByRole('button', { name: 'Change return date' });
        await change.click();
        const form = page.locator('[data-yours-return-date]');
        await form.getByLabel('Due back (optional)').fill('2026-10-23');
        await form.getByRole('button', { name: 'Save return date' }).click();
        await expect(form.getByRole('button', { name: 'Check change' })).toBeVisible();
        if (returnDate === 'lost') fixture.restoreDate();
        await form.getByRole('button', { name: 'Leave and check later' }).click();
        await expect(change).toHaveCount(0);
        await page.reload();
        await page.getByRole('button', { name: 'Check change' }).click();
        await expect(change).toBeVisible();
        if (returnDate === 'held') expect(() => fixture.deliverHeldDate()).toThrow('stopped');
        else await expect(page.getByRole('region', { name: 'Lending', exact: true })).toContainText(/Oct 23.*later change.*Oct 21/);
        expect(fixture.dateRequests).toHaveLength(1);
        expect(fixture.readProjectorLoans()?.current?.due_on).toBe('2026-10-21');
      } finally { fixture.dispose(); }
    });
  }
});

test.describe('Lend equipment', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a borrower tap only selects, and changing the search invalidates the first choice through blur', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { loanContacts: true });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      const lending = page.getByRole('region', { name: 'Lending', exact: true });
      await lending.getByRole('button', { name: 'Lend', exact: true }).tap();
      const form = page.locator('[data-yours-loan]');
      const input = form.getByRole('combobox', { name: 'Borrower' });
      const save = form.getByRole('button', { name: 'Record loan' });
      await input.fill('Mi');
      const results = form.getByRole('option');
      await expect(results).toHaveCount(4);
      await results.nth(2).tap({ position: { x: 34, y: 23 } });
      await expect(save).toBeEnabled();
      expect(fixture.loanRequests).toHaveLength(0);
      await input.fill('Mira');
      await expect(results).toHaveCount(2);
      await input.press('Tab');
      await expect(input).toHaveValue('Mira');
      await expect(save).toBeDisabled();
      await input.focus();
      await form.getByRole('option', { name: /mira.work@example.test/ }).tap();
      await expect(form.getByRole('region', { name: 'Review loan' })).toContainText('mira.work@example.test');
      await input.press('Enter');
      await form.getByLabel('Due back (optional)').press('Enter');
      expect(fixture.readProjectorLoans()?.current).toBeNull();
      await save.tap();
      await expect(lending.getByText('mira.work@example.test')).toBeVisible();
      expect(fixture.loanRequests).toHaveLength(1);
      expect(fixture.readProjectorLoans()?.current_borrower_email).toBe('mira.work@example.test');
    } finally { fixture.dispose(); }
  });

  test('refresh preserves the draft and checks the changed asset and reservation before saving', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page);
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      await page.getByRole('button', { name: 'Lend', exact: true }).click();
      const form = page.locator('[data-yours-loan]');
      const input = form.getByRole('combobox', { name: 'Borrower' });
      const due = form.getByLabel('Due back (optional)');
      const save = form.getByRole('button', { name: 'Record loan' });
      await input.fill('Ana');
      await form.getByRole('option', { name: /Ana/ }).click();
      await due.fill('2026-10-22');
      fixture.changeProjector();
      fixture.reserveProjector({ pickup_on: '2026-10-20', due_on: '2026-10-21' });
      await page.locator('[data-recued-yours]').getByRole('button', { name: 'Refresh', exact: true }).click();
      await expect(form.getByRole('status')).toContainText(/AV-82.*AV-99/);
      await expect(input).toHaveValue('Ana');
      await expect(due).toHaveValue('2026-10-22');
      await expect(form).toContainText('Due back by Oct 19');
      await form.getByRole('button', { name: 'Use current details' }).click();
      await expect(save).toBeDisabled();
      expect(fixture.loanRequests).toHaveLength(0);
      await due.fill('2026-10-19');
      await save.click();
      await expect(page.getByText('Lent to Ana', { exact: true })).toBeVisible();
      expect(fixture.readProjectorLoans()?.current?.due_on).toBe('2026-10-19');
    } finally { fixture.dispose(); }
  });

  test('Check loan stops a delayed request before the draft can be sent to a new borrower', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { loanReply: 'held' });
    try {
      await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
      await page.getByRole('button', { name: 'Lend', exact: true }).click();
      const form = page.locator('[data-yours-loan]');
      const input = form.getByRole('combobox', { name: 'Borrower' });
      await input.fill('Ana');
      await form.getByRole('option', { name: /Ana/ }).click();
      await form.getByRole('button', { name: 'Record loan' }).click();
      await expect(form.getByRole('heading', { name: 'Loan unconfirmed' })).toBeVisible();
      await expect(input).toBeHidden();
      await expect(form.getByRole('button', { name: 'Record loan' })).toHaveCount(0);
      await form.getByRole('button', { name: 'Check loan' }).click();
      await expect(form).toContainText('The original request was stopped');
      expect(() => fixture.deliverHeldLoan()).toThrow('stopped');
      await input.fill('Mira');
      await form.getByRole('option', { name: /Mira/ }).click();
      await form.getByRole('button', { name: 'Record loan' }).click();
      await expect(page.getByText('Lent to Mira', { exact: true })).toBeVisible();
      expect(fixture.loanRequests[1]!.request_id).not.toBe(fixture.loanRequests[0]!.request_id);
    } finally { fixture.dispose(); }
  });

  test('an unconfirmed loan survives leaving and reloading so a saved request can be checked once', async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { loanReply: 'lost' });
    try {
      // A fresh in-memory profile on each load would correctly hide the previous pairing's request.
      await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
      const lending = page.getByRole('region', { name: 'Lending', exact: true });
      await lending.getByRole('button', { name: 'Lend', exact: true }).click();
      const form = page.locator('[data-yours-loan]');
      await form.getByRole('combobox', { name: 'Borrower' }).fill('Ana');
      await form.getByRole('option', { name: /Ana/ }).click();
      await form.getByRole('button', { name: 'Record loan' }).click();
      page.once('dialog', dialog => dialog.accept());
      await form.getByRole('button', { name: 'Leave', exact: true }).click();
      await expect(lending.getByRole('button', { name: 'Check loan' })).toBeVisible();
      await page.reload();
      await lending.getByRole('button', { name: 'Check loan' }).click();
      await expect(lending.getByRole('button', { name: 'Check loan' })).toHaveCount(0);
      await expect(lending.getByRole('button', { name: 'Record return', exact: true })).toBeFocused();
      await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
      expect(fixture.loanRequests).toHaveLength(1);
    } finally { fixture.dispose(); }
  });
});

test('Yours reserves an asset, changes pickup, and checks out through Lending', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await installAssetReservationsFixture(page);
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    const reserve = lending.getByRole('button', { name: 'Reserve', exact: true });
    const editor = page.locator('[data-yours-editor]');
    const borrower = editor.getByRole('combobox', { name: 'Borrower' });
    const pickup = editor.getByLabel('Pickup date', { exact: true });
    const due = editor.getByLabel('Return date', { exact: true });
    const createReservation = async (name: string, start: string, end: string) => {
      await reserve.click();
      await borrower.fill(name);
      await editor.getByRole('option', { name: new RegExp(name) }).click();
      await pickup.fill(start);
      await due.fill(end);
      await editor.getByRole('button', { name: 'Reserve asset', exact: true }).click();
    };
    await createReservation('Ana', '2026-10-19', '2026-10-21');
    const reserved = lending.getByRole('listitem').filter({ hasText: 'Reserved for Ana' });
    await expect(reserved).toContainText('Oct 19, 2026 to Oct 21, 2026');
    await expect(lending.getByRole('button', { name: 'Lend', exact: true })).toBeVisible();
    await expect(reserved.getByRole('button', { name: 'Review pickup', exact: true })).toHaveCount(0);
    await page.reload();
    await reserved.getByRole('button', { name: 'Change reservation', exact: true }).click();
    await expect(borrower).toHaveValue('Ana');
    await pickup.fill('2026-10-17');
    await editor.getByRole('button', { name: 'Save reservation', exact: true }).click();
    await expect(reserved).toContainText('ana@example.test');
    await reserved.getByRole('button', { name: 'Review pickup', exact: true }).click();
    await expect(editor).toContainText('ana@example.test');
    await editor.getByRole('button', { name: 'Check out item' }).click();
    await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
    await expect(lending.getByText('Due back Oct 21, 2026', { exact: true })).toBeVisible();
    await expect(reserved).toHaveCount(0);

    await createReservation('Mira', '2026-10-22', '2026-10-23');
    const next = lending.getByRole('listitem').filter({ hasText: 'Reserved for Mira' });
    await next.getByRole('button', { name: 'Cancel reservation', exact: true }).click();
    await expect(next).toHaveCount(0);
    await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
  } finally { fixture.dispose(); }
});

test('Review pickup compares a corrected serial and requires another decision before checkout', async ({ page }) => {
  const fixture = await installAssetReservationsFixture(page, { serviceAppointment: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const pickup = page.locator('[data-yours-pickup]');
    await page.getByRole('button', { name: 'Review pickup' }).click();
    await expect(pickup).toContainText('AV-82');
    fixture.changeProjector();
    const save = pickup.getByRole('button', { name: 'Check out item' });
    await save.click();
    await expect(pickup).toContainText(/AV-82.*AV-99/);
    await expect(save).toHaveCount(0);
    await pickup.getByRole('button', { name: 'Review updated pickup' }).click();
    expect(fixture.pickupRequests).toHaveLength(1);
    await save.click();
    await expect(page.getByText('Lent to Ana', { exact: true })).toBeVisible();
    expect(fixture.pickupRequests).toHaveLength(2);
  } finally { fixture.dispose(); }
});

for (const pickupReply of ['held', 'lost'] as const) {
  test(`Review pickup checks the original ${pickupReply} request after leaving and reloading`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 480 });
    const fixture = await installAssetReservationsFixture(page, { serviceAppointment: true, pickupReply });
    try {
      await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
      const review = page.getByRole('button', { name: 'Review pickup' });
      await review.click();
      const pickup = page.locator('[data-yours-pickup]');
      await pickup.getByRole('button', { name: 'Check out item' }).click();
      await expect(pickup.getByRole('button', { name: 'Check pickup' })).toBeInViewport({ ratio: 1 });
      await pickup.getByRole('button', { name: 'Leave and check later' }).click();
      await page.reload();
      const check = page.getByRole('button', { name: 'Check pickup' });
      await expect(check).toBeVisible();
      await expect(review).toHaveCount(0);
      await check.click();
      await expect(check).toHaveCount(0);
      expect(fixture.pickupRequests).toHaveLength(1);
      if (pickupReply === 'held') {
        await expect(review).toBeVisible();
        expect(fixture.deliverHeldPickup).toThrow('stopped');
      } else await expect(page.getByText('Lent to Ana', { exact: true })).toBeVisible();
    } finally { fixture.dispose(); }
  });
}

test('Yours checks a lost reservation reply and compares a newer booking before moving the same hold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  const fixture = await installAssetReservationsFixture(page, { loseReservationReply: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    const reserve = lending.getByRole('button', { name: 'Reserve', exact: true });
    await reserve.click();
    const editor = page.locator('[data-yours-editor]');
    await expect(editor).toContainText('Projector · AV-82');
    await editor.getByRole('combobox', { name: 'Borrower' }).fill('Ana');
    await editor.getByRole('option', { name: /Ana/ }).click();
    const dates = async (from: string, to: string) => {
      await editor.getByLabel('Pickup date').fill(from);
      await editor.getByLabel('Return date').fill(to);
    };
    await dates('2026-10-21', '2026-10-22');
    await editor.getByRole('button', { name: 'Reserve asset' }).click();
    const check = editor.getByRole('button', { name: 'Check booking' });
    await expect(check).toBeVisible();
    const reservations = () => fixture.readProjectorLoans()!.reservations!.entries;
    const original = reservations()[0];
    await dates('2026-10-26', '2026-10-27');
    await check.click();
    await expect(editor).toContainText('Changing the dates will release Oct 21, 2026 – Oct 22, 2026');
    expect(reservations()).toEqual([original]);
    fixture.changeBooking(original.id, { pickup_on: '2026-10-23', due_on: '2026-10-24' });
    const apply = editor.getByRole('button', { name: 'Change reservation', exact: true });
    await apply.click();
    await expect(editor).toContainText('The booking changed again');
    await expect(editor).toContainText('Booked now · Mira');
    await expect(editor).toContainText('Your draft · Ana');
    expect(reservations()).toMatchObject([{ id: original.id, revision: 2, pickup_on: '2026-10-23' }]);
    await apply.click();
    await expect(reserve).toBeFocused();
    expect(reservations()).toMatchObject([{ id: original.id, revision: 3, borrower: { name: 'Ana' }, pickup_on: '2026-10-26', due_on: '2026-10-27' }]);
  } finally { fixture.dispose(); }
});

test('Yours reports a cancellation after a lost reply and waits for a deliberate new reservation', async ({ page }) => {
  const fixture = await installAssetReservationsFixture(page, { loseReservationReply: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    await page.getByRole('button', { name: 'Reserve', exact: true }).click();
    const editor = page.locator('[data-yours-editor]');
    await editor.getByRole('combobox', { name: 'Borrower' }).fill('Ana');
    await editor.getByRole('option', { name: /Ana/ }).click();
    await editor.getByLabel('Pickup date').fill('2026-10-21');
    await editor.getByLabel('Return date').fill('2026-10-22');
    const submit = editor.getByRole('button', { name: 'Reserve asset' });
    await submit.click();
    const check = editor.getByRole('button', { name: 'Check booking' });
    await expect(check).toBeVisible();
    const reservations = () => fixture.readProjectorLoans()!.reservations!.entries;
    const original = reservations()[0];
    fixture.changeBooking(original.id);
    await check.click();
    await expect(editor.getByRole('status', { name: 'Booking status' })).toContainText('Reservation cancelled');
    await editor.getByRole('button', { name: 'Start a new booking' }).click();
    await expect(editor.getByLabel('Pickup date')).toHaveValue(original.pickup_on);
    expect(reservations()).toEqual([]);
    await submit.click();
    await expect(editor).toHaveCount(0);
    expect(reservations()).toMatchObject([{ pickup_on: original.pickup_on, due_on: original.due_on }]);
    expect(reservations()[0].id).not.toBe(original.id);
  } finally { fixture.dispose(); }
});

test('Yours reviews and reserves kit parts from lending date search, then checks them out and back in', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 590 });
  const fixture = await installAssetReservationsFixture(page, { kit: true, availability: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/assets/search/Projector/lending/2026-10-17~2026-10-19`);
    await page.getByRole('button', { name: 'Reserve Projector for these dates', exact: true }).click();
    const editor = page.locator('[data-yours-editor]');
    await editor.getByRole('combobox', { name: 'Borrower' }).fill('Ana');
    await editor.getByRole('option', { name: /Ana/ }).click();
    await expect(editor.getByRole('button', { name: 'Reserve asset', exact: true })).toBeEnabled();
    await editor.getByRole('checkbox', { name: 'Include kit parts' }).check();
    await editor.getByRole('button', { name: 'Review kit', exact: true }).click();
    await expect(editor.getByRole('heading', { name: 'Kit parts', exact: true })).toBeFocused();
    await expect(editor.getByRole('listitem').filter({ hasText: 'Travel case' })).toContainText('reserved');
    await expect(editor.getByRole('button', { name: 'Reserve kit', exact: true })).toHaveCount(0);

    fixture.releaseKitPart();
    await editor.getByRole('button', { name: 'Review kit again', exact: true }).click();
    await expect(editor.getByRole('listitem').filter({ hasText: 'Travel case' })).toContainText('Available');
    const save = editor.getByRole('button', { name: 'Reserve kit', exact: true });
    await save.click();
    await expect(editor.getByRole('status', { name: 'Booking status' })).toContainText('Did the booking go through?');
    await editor.getByRole('button', { name: 'Check booking' }).click();
    await expect(editor).toHaveCount(0);

    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    await expect(lending.getByRole('listitem').filter({ hasText: 'Reserved for Ana' })).toContainText('Includes Travel case');
    await lending.getByRole('button', { name: 'Review pickup', exact: true }).click();
    await editor.getByRole('button', { name: 'Match labels' }).click();
    const checkout = editor.getByRole('button', { name: 'Check out kit' });
    await expect(checkout).toBeDisabled();
    await editor.getByRole('checkbox', { name: 'Travel case', exact: true }).check();
    expect(fixture.pickupRequests).toHaveLength(0);
    await checkout.click();
    await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector-case`);
    await expect(lending).toContainText('On loan with Projector');
    await expect(lending.getByRole('button', { name: 'Lend', exact: true })).toHaveCount(0);

    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    await lending.getByRole('button', { name: 'Record return', exact: true }).click();
    const returning = page.locator('[data-yours-contents]');
    await returning.getByRole('group', { name: 'Travel case', exact: true }).getByRole('radio', { name: 'Found' }).check();
    await returning.getByRole('button', { name: 'Review return' }).click();
    await returning.getByRole('button', { name: 'Record return', exact: true }).click();
    await expect(page.locator('[data-yours-contents-receipt]')).toContainText('Kit returned');
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector-case`);
    await expect(lending.getByRole('button', { name: 'Lend', exact: true })).toBeVisible();
  } finally { fixture.dispose(); }
});

test('Transfer loan shows the blocking service window and checks a lost reply without repeating checkout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 590 });
  const fixture = await installAssetReservationsFixture(page, { transfer: 'blocked' });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    const review = lending.getByRole('button', { name: 'Review transfer', exact: true });
    const editor = page.locator('[data-yours-transfer]');
    const record = editor.getByRole('button', { name: 'Transfer AV-82' });
    await review.click();
    await expect(editor.getByRole('region', { name: 'Equipment and reservation' })).toContainText('Repair shop · Oct 19, 2026');
    await expect(record).toHaveCount(0);
    await editor.getByRole('button', { name: 'Back to Lending' }).click();
    await expect(review).toBeFocused();
    expect(fixture.transferRequests).toEqual([]);

    await lending.getByRole('button', { name: 'Clear block', exact: true }).click();
    const clearing = page.locator('[data-yours-block]');
    await expect(clearing).toContainText('Overlap removed');
    await clearing.getByRole('button', { name: 'Clear block', exact: true }).click();
    await expect(page.locator('[data-yours-block-receipt]')).toContainText('Block cleared');
    await review.click();
    await expect(editor).toContainText('From · Due Oct 16, 2026');
    await expect(editor).toContainText('To · Reserved for Oct 17, 2026');
    await expect(editor.getByText('Oct 20, 2026', { exact: true })).toBeVisible();
    await record.click();
    await editor.getByRole('button', { name: 'Check transfer' }).click();
    await expect(page.locator('[data-yours-transfer-receipt]')).toContainText('mira@example.test');
    await expect(lending.getByText('Lent to Mira', { exact: true })).toBeVisible();
    expect(fixture.transferRequests).toHaveLength(1);
    await lending.getByText('Loan history', { exact: true }).click();
    await expect(lending.getByRole('listitem').filter({ hasText: 'Lent to Ana' })).toContainText('Transferred to Mira');
    const saved = fixture.readProjectorLoans()!;
    expect(saved.history).toMatchObject([{ id: 'loan:projector-outgoing', transfer_to: { id: saved.current?.id } }]);
    expect(saved.reservations?.entries).toEqual([]);
  } finally { fixture.dispose(); }
});

test('Transfer loan distinguishes namesakes and requires a fresh match after a booked part is relabelled', async ({ page }) => {
  const fixture = await installAssetReservationsFixture(page, { transfer: 'parts' });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    await page.getByRole('button', { name: 'Review transfer' }).click();
    const editor = page.locator('[data-yours-transfer]');
    await expect(editor.getByRole('region', { name: 'Borrowers' })).toContainText(/From.*Alex Reed.*ana@example.test.*To.*Alex Reed.*mira@example.test/);
    const record = editor.getByRole('button', { name: 'Transfer AV-82' });
    await expect(record).toBeDisabled();
    await editor.getByRole('checkbox', { name: /RC-14/ }).check();
    fixture.correctRemote();
    await record.click();
    await expect(editor.getByRole('status')).toContainText(/RC-14.*RC-58/);
    expect(fixture.readProjectorLoans()?.current?.id).toBe('loan:projector-outgoing');
    await editor.getByRole('button', { name: 'Review updated transfer' }).click();
    await expect(record).toBeDisabled();
    await editor.getByRole('checkbox', { name: /RC-58/ }).check();
    await record.click();
    const receipt = page.locator('[data-yours-transfer-receipt]');
    await expect(receipt).toContainText('mira@example.test');
    await expect(receipt).toContainText('Remote control · RC-58');
    expect(fixture.readProjectorLoans()?.current?.included_parts).toMatchObject([{ id: 'remote', serial_number: 'RC-58' }]);
  } finally { fixture.dispose(); }
});

test('Transfer loan never shows the outgoing borrower as current when the read after a saved transfer fails', async ({ page }) => {
  const fixture = await installAssetReservationsFixture(page, { transfer: 'unread' });
  try {
    await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await page.getByRole('button', { name: 'Transfer AV-82' }).click();
    await expect(page.getByText(/The latest loan details didn’t load/)).toBeVisible();
    await expect(page.getByText('ana@example.test', { exact: true })).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', { name: 'Check transfer' }).click();
    await expect(page.locator('[data-yours-transfer-receipt]')).toContainText('mira@example.test');
    expect(fixture.transferRequests).toHaveLength(1);
  } finally { fixture.dispose(); }
});

for (const transfer of ['held', 'returned'] as const) {
  test(`Transfer loan checks a ${transfer} handoff across reload without resubmitting it`, async ({ page }) => {
    await page.setViewportSize({ width: 280, height: 620 });
    const fixture = await installAssetReservationsFixture(page, { transfer });
    try {
      await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
      const review = page.getByRole('button', { name: 'Review transfer' });
      await review.click();
      await page.getByRole('button', { name: 'Transfer AV-82' }).click();
      await page.getByRole('button', { name: 'Leave and check later' }).click();
      await page.reload();
      await expect(page.getByText('Transfer unconfirmed')).toBeVisible();
      await expect(review).toHaveCount(0);
      await page.getByRole('button', { name: 'Check transfer' }).click();
      const receipt = page.locator('[data-yours-transfer-receipt]');
      await expect(receipt).toBeFocused();
      expect(fixture.transferRequests).toHaveLength(1);
      if (transfer === 'held') {
        await expect(receipt).toContainText('Transfer stopped');
        expect(fixture.deliverHeldTransfer).toThrow('stopped');
        expect(fixture.readProjectorLoans()?.current?.id).toBe('loan:projector-outgoing');
        await expect(review).toBeVisible();
      } else {
        await expect(receipt).toContainText('Lent again');
        await expect(receipt).toContainText('ana@example.test');
        expect(fixture.readProjectorLoans()?.current?.id).toBe('loan:projector-later');
      }
    } finally { fixture.dispose(); }
  });
}

test('Yours moves a reservation after an availability conflict and retries a lost reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 590 });
  const fixture = await installAssetReservationsFixture(page, { move: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    await lending.getByRole('button', { name: 'Move to another asset', exact: true }).click();
    const editor = page.locator('[data-yours-move]');
    const next = editor.getByRole('button', { name: 'Review move' });
    await expect(editor).toContainText('Mira');
    await expect(editor).toContainText('Oct 20, 2026 to Oct 21, 2026');
    await expect(next).toBeDisabled();
    await editor.getByRole('searchbox').fill('Projector');
    const spare = editor.getByRole('radio', { name: /Projector spare/ });
    await expect(editor.getByRole('radio', { name: /Microphone/ })).toHaveCount(0);
    await expect(editor.getByRole('radio', { name: /Projector conference/ })).toBeDisabled();
    await spare.check();
    await next.click();
    fixture.bookSpare();
    await editor.getByRole('button', { name: 'Move to Projector spare' }).click();
    await expect(editor.getByRole('status')).toContainText('This asset is reserved');
    await expect(spare).toBeDisabled();
    await expect(next).toBeDisabled();
    expect(fixture.readProjectorLoans()!.reservations!.entries).toHaveLength(1);

    await editor.getByRole('radio', { name: /Projector short throw.*Due back Oct 19, 2026 before pickup/ }).check();
    await next.click();
    await editor.getByRole('button', { name: 'Move to Projector short throw' }).click();
    await editor.getByRole('button', { name: 'Retry move', exact: true }).click();
    await expect(editor).toHaveCount(0);
    const receipt = page.locator('[data-yours-move-receipt]');
    await expect(receipt).toBeFocused();
    await expect(receipt).toContainText('Projector short throw');
    await expect(lending.getByText('Reserved for Mira', { exact: true })).toHaveCount(0);
    expect(fixture.moveRequests).toHaveLength(2);
    expect(fixture.moveRequests[1]).toEqual(fixture.moveRequests[0]);
    expect(fixture.moveRequests[0]).toMatchObject({ reservation_id: 'reserve:projector-mira-move', target_asset_id: 'projector-loan' });

    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector-loan`);
    const moved = lending.getByRole('listitem').filter({ hasText: 'Reserved for Mira' });
    await expect(moved).toContainText('Oct 20, 2026 to Oct 21, 2026');
  } finally { fixture.dispose(); }
});

test('Yours compares lending dates and carries the exact dates into a reservation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 590 });
  const fixture = await installAssetReservationsFixture(page, { availability: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/assets`);
    const route = page.locator('[data-recued-yours]');
    await route.getByRole('searchbox', { name: 'Find assets' }).fill('Projector');
    await route.getByRole('button', { name: 'Check lending dates' }).click();
    const dialog = page.getByRole('dialog', { name: 'Check lending dates' });
    const dates = { pickup_on: '2026-10-20', due_on: '2026-10-22' };
    await dialog.getByLabel('Pickup date').fill(dates.pickup_on);
    await dialog.getByLabel('Return date').fill(dates.due_on);
    await dialog.getByRole('button', { name: 'Check availability' }).click();
    await expect(page).toHaveURL(/#yours\/assets\/search\/Projector\/lending\/2026-10-20~2026-10-22$/);
    await expect(route.getByText('1 available · 1 due back before pickup · 1 unavailable')).toBeVisible();
    await expect(route.locator('[data-yours-asset] h3')).toHaveText(['Projector', 'Projector short throw', 'Projector conference']);
    await expect(route.getByText('Due back Oct 19, 2026 before pickup')).toBeVisible();
    await expect(route.getByText(/reserved from 2026-10-20 through 2026-10-21/)).toBeVisible();
    await expect(route.getByRole('button', { name: 'Reserve Projector conference for these dates' })).toHaveCount(0);

    const editor = page.locator('[data-yours-editor]');
    const borrower = editor.getByRole('combobox', { name: 'Borrower' });
    await route.getByRole('button', { name: 'Reserve Projector for these dates', exact: true }).click();
    await expect(editor.getByLabel('Pickup date')).toHaveValue(dates.pickup_on);
    await expect(editor.getByLabel('Return date')).toHaveValue(dates.due_on);
    await borrower.fill('Ana');
    await editor.getByRole('option', { name: /Ana/ }).click();
    fixture.reserveProjector(dates);
    await editor.getByRole('button', { name: 'Reserve asset', exact: true }).click();
    await expect(route.getByRole('alert')).toContainText('This asset is reserved');
    await expect(editor.getByLabel('Pickup date')).toHaveValue(dates.pickup_on);
    await expect(borrower).toHaveValue('Ana');

    page.once('dialog', dialog => dialog.accept());
    await editor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await route.getByRole('button', { name: 'Reserve Projector short throw for these dates' }).click();
    await expect(editor.getByLabel('Return date')).toHaveValue(dates.due_on);
    await borrower.fill('Ana');
    await editor.getByRole('option', { name: /Ana/ }).click();
    await editor.getByRole('button', { name: 'Reserve asset', exact: true }).click();
    await expect(route.getByText('0 available · 0 due back before pickup · 3 unavailable')).toBeVisible();

    await route.getByRole('button', { name: 'Clear lending dates' }).click();
    await expect(page).toHaveURL(/#yours\/assets\/search\/Projector$/);
    await expect(route.getByRole('button', { name: 'Check lending dates' })).toBeVisible();
  } finally { fixture.dispose(); }
});

test('Yours blocks lending dates from a service appointment after reviewing the affected reservation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await installAssetReservationsFixture(page, { serviceAppointment: true });
  try {
    await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/projector`);
    const lending = page.getByRole('region', { name: 'Lending', exact: true });
    const reservation = lending.getByRole('listitem').filter({ hasText: 'Reserved for Ana' });
    const checkout = reservation.getByRole('button', { name: 'Review pickup', exact: true });
    await expect(checkout).toBeEnabled();
    await lending.getByRole('button', { name: 'Block dates', exact: true }).click();
    const form = page.locator('[data-yours-block]');
    await form.getByRole('combobox', { name: 'Use dates from a service appointment', exact: true })
      .selectOption({ label: 'Projector repair · Oct 17, 2026 through Oct 19, 2026' });
    await expect(form.getByLabel('First blocked day', { exact: true })).toHaveValue('2026-10-17');
    await expect(form.getByLabel('Last blocked day', { exact: true })).toHaveValue('2026-10-19');
    await form.getByLabel('Reason (optional)', { exact: true }).fill('Repair shop');
    await form.getByRole('button', { name: 'Review dates', exact: true }).click();
    await expect(form.getByRole('region', { name: 'Affected bookings', exact: true })).toContainText('Newly blocked');
    await form.getByRole('button', { name: 'Save blocked dates', exact: true }).click();
    await expect(reservation).toContainText('Change the reservation before checkout');
    await checkout.click();
    const pickup = page.locator('[data-yours-pickup]');
    await expect(pickup).toContainText('Repair shop');
    await expect(pickup.getByRole('button', { name: /Check out/ })).toHaveCount(0);
    await pickup.getByRole('button', { name: 'Back to Lending' }).click();

    await page.reload();
    const block = lending.getByRole('listitem').filter({ hasText: 'Repair shop' });
    await block.getByRole('button', { name: 'Edit blocked dates', exact: true }).click();
    await form.getByLabel('First blocked day', { exact: true }).fill('2026-10-20');
    await form.getByLabel('Last blocked day', { exact: true }).fill('2026-10-21');
    await form.getByRole('button', { name: 'Review dates', exact: true }).click();
    await expect(form.getByRole('region', { name: 'Affected bookings', exact: true })).toContainText('Can check out');
    await form.getByRole('button', { name: 'Save blocked dates', exact: true }).click();
    await expect(checkout).toBeEnabled();
    await expect(block).toContainText('Oct 20, 2026 through Oct 21, 2026');
    await block.getByRole('button', { name: 'Clear block', exact: true }).click();
    await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(block).toHaveCount(1);
    await block.getByRole('button', { name: 'Clear block', exact: true }).click();
    await form.getByRole('button', { name: 'Clear block', exact: true }).click();
    await expect(page.locator('[data-yours-block-receipt]')).toContainText('Block cleared');
    await expect(block).toHaveCount(0);
    await checkout.click();
    await pickup.getByRole('button', { name: 'Check out item' }).click();
    await expect(lending.getByText('Lent to Ana', { exact: true })).toBeVisible();
  } finally { fixture.dispose(); }
});

for (const blockReply of ['held', 'cleared'] as const) {
  test(`Yours checks interrupted lending dates when the original block was ${blockReply}`, async ({ page }) => {
    const fixture = await installAssetReservationsFixture(page, { blockReply });
    try {
      await page.goto(`${HARNESS_URL}?server_profiles=multiple&yours=demo#yours/asset/projector`);
      const lending = page.getByRole('region', { name: 'Lending', exact: true });
      const start = lending.getByRole('button', { name: 'Block dates', exact: true });
      await start.click();
      const form = page.locator('[data-yours-block]');
      await form.getByRole('button', { name: 'Review dates' }).click();
      await form.getByRole('button', { name: 'Save blocked dates' }).click();
      const result = page.locator('[data-yours-block-receipt]');
      if (blockReply === 'held') {
        await form.getByRole('button', { name: 'Leave and check later' }).click();
        await page.reload();
        const check = page.getByRole('button', { name: 'Check block' });
        await expect(check).toBeVisible();
        await expect(start).toHaveCount(0);
        await check.click();
        await expect(result).toContainText('Request stopped');
        expect(() => fixture.deliverHeldBlock()).toThrow('request was stopped');
      } else {
        await form.getByRole('button', { name: 'Retry same request' }).click();
        await expect(result).toContainText('Block cleared after saving');
      }
      await expect(start).toBeEnabled();
      await expect(lending.getByRole('button', { name: 'Clear block' })).toHaveCount(0);
    } finally { fixture.dispose(); }
  });
}

const showAssetFilters = async (route: Locator) => {
  const filters = route.locator('[data-yours-disclosure="Filters"]');
  if (!await filters.evaluate(node => (node as HTMLDetailsElement).open)) await filters.locator('summary').click();
};
const assetPreview = (route: Locator) => route.getByRole('region', { name: 'Asset preview', exact: true });
const assetRowButton = (route: Locator, id: string) => route.locator(`[data-yours-asset="${id}"]`).getByRole('button');
const openPreviewAsset = (route: Locator) => assetPreview(route).getByRole('link', { name: 'Open asset', exact: true });

const assetSection = async (route: Locator, name: 'Overview' | 'Rules' | 'Files' | 'Activity') => {
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).getByRole('link', { name, exact: true }).click();
};

test('D-336 slice D — a thing lists what memory says about it, each sentence opening its note', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_claims#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const relationships = route.locator('[data-yours-relationships]');
  await expect(relationships.getByRole('heading', { name: 'Relationships', exact: true })).toBeVisible();
  const owned = relationships.locator('[data-yours-relationship="umem_rel_1"]');
  await expect(owned.getByRole('link', { name: 'Mia owns the blue bicycle.', exact: true })).toHaveAttribute('href', '#data/memory/umem_rel_1');
  const kept = relationships.locator('[data-yours-relationship="umem_rel_2"]');
  await expect(kept.getByRole('link', { name: 'The blue bicycle is kept at the boat club.', exact: true })).toBeVisible();
  await expect(kept).toContainText('matched by name');
  await expect(owned).not.toContainText('matched by name');
});

test('D-336 §45 — a "matched by name" line links its name to this thing, the owner\'s note in place and an AI\'s replaced', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_claims=link#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const relationships = route.locator('[data-yours-relationships]');
  const lent = relationships.locator('[data-yours-relationship="umem_lent"]');
  await expect(lent).toContainText('matched by name');
  // Where its relation takes a person, the name is not this thing: matched, never offered.
  const friend = relationships.locator('[data-yours-relationship="umem_friend"]');
  await expect(friend).toContainText('matched by name');
  await expect(friend.getByRole('button')).toHaveCount(0);
  await lent.getByRole('button', { name: /^Link to this thing/ }).click();
  await expect(route.locator('[data-yours-status]')).toHaveText('Linked.');
  await expect(lent).not.toContainText('matched by name');
  const calls = () => page.evaluate(() => (window as unknown as { __memoryLinkCalls: Array<{ method: string; args: Record<string, unknown> }> }).__memoryLinkCalls);
  expect(await calls()).toEqual([{ method: 'memory.update', args: { memory_id: 'umem_lent',
    claim: { subject: { asset_id: 'passport', name: 'Ana’s passport' }, relation: 'lent to', object: { text: 'Dana' } } } }]);
  const gift = relationships.locator('[data-yours-relationship="umem_gift"]');
  await gift.getByRole('button', { name: /^Link to this thing/ }).click();
  await expect(route.locator('[data-yours-status]')).toHaveText('Linked. The note is now yours, in place of the AI’s.');
  expect((await calls())[1]).toEqual({ method: 'memory.replace', args: { memory_id: 'umem_gift', kind: 'chat_memory',
    summary: 'Ana’s passport was a gift from Rosa.', body: 'From chat.',
    claim: { subject: { asset_id: 'passport', name: 'Ana’s passport' }, relation: 'gift from', object: { text: 'Rosa' } } } });
  await expect(relationships.getByRole('button', { name: /^Link to this thing/ })).toHaveCount(0);
});

test('D-404 slice E — a thing\'s page names the installed recipes that work on its type, each opening its recipe', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_thing_recipes#yours/asset/passport`);
  const used = page.locator('[data-recued-yours] [data-yours-thing-recipes]');
  await expect(used.getByRole('heading', { name: 'Recipes for it', exact: true })).toBeVisible();
  await expect(used.getByRole('link')).toHaveText(['Check a passport for a trip', 'Renew a passport']);
  await expect(used.getByRole('link', { name: 'Renew a passport', exact: true })).toHaveAttribute('href', '#recipes/renew-passport');
});

test('D-404 slice E — a thing with no recipe for its type shows no Recipes for it section', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  // The page has loaded: its overview is shown, so an absent section is absent, not still loading.
  await expect(page.locator('[data-recued-yours] [data-yours-asset-panel="overview"]')).toBeVisible();
  await expect(page.locator('[data-recued-yours] [data-yours-thing-recipes]')).toHaveCount(0);
});

test('D-336 slice D — a thing no note names shows no Relationships section', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByRole('heading', { name: 'Ana’s passport', exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-relationships]')).toHaveCount(0);
});

test('Asset cards show task counts and authoritative due dates with estimates kept explicit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
  const route = page.locator('[data-recued-yours]'); const renewal = route.locator('[data-yours-asset="card-renewal"]');
  await expect(renewal.getByRole('heading', { name: 'Home cover', exact: true })).toBeVisible();
  await expect(renewal).toContainText('2 open tasks'); await expect(renewal).toContainText('Overdue: Renew cover · 2026-10-16');
  const bike = route.locator('[data-yours-asset="card-estimate"]'); await expect(bike).toContainText('1 open task');
  await expect(bike).toContainText('Estimated due: Service by distance · 2026-10-22');
  await renewal.getByRole('link', { name: 'Open asset', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Home cover', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Asset cards name missing facts without treating a missing deadline as a clear status', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
  const card = page.locator('[data-yours-asset="card-missing"]');
  await expect(card).toContainText('1 open task'); await expect(card).toContainText('No due date known.');
  await expect(card).toContainText('Missing facts (4):');
  await expect(card.getByRole('button', { name: 'Record last serviced on for Boiler', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Record current battery reading for Boiler', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Record confirmed leak condition for Boiler', exact: true })).toBeVisible();
  await expect(card.locator('[data-yours-more-facts]>summary')).toHaveText('Show 1 more missing fact');
  await expect(card).not.toContainText('All clear');
});

test('Asset rows keep inactive rules and unavailable sources visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
  const quiet = page.locator('[data-yours-asset="card-empty"]');
  await expect(quiet).toContainText('Active');
  await expect(quiet.locator('[data-yours-asset-summary]')).toHaveCount(0);
  await expect(page.locator('[data-yours-asset="card-retired"]')).toContainText('Rules inactive for this asset.');
  const stale = page.locator('[data-yours-asset="card-stale"]');
  await expect(stale).toContainText('Source unavailable; these facts may be out of date.');
  await expect(stale).toContainText('Due today: Review monitor · 2026-10-17');
});

test('The desktop asset preview refreshes from the server summary without editing the asset', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
  const route = page.locator('[data-recued-yours]'); const preview = assetPreview(route);
  await assetRowButton(route, 'card-renewal').click();
  await expect(preview).toContainText('2 open tasks');
  await page.evaluate(() => {
    const row = window.__assetSummaries.find(row => row.asset_id === 'card-renewal')!;
    row.open_tasks = 0; row.next_due = { on: '2027-10-16', title: 'Renew cover', rule_id: 'renew', state: 'upcoming', estimated: false };
  });
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(preview).toContainText('No open tasks'); await expect(preview).toContainText('Next due: Renew cover · 2027-10-16');
  await expect(preview).not.toContainText('Overdue:');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('The desktop asset preview reports unavailable summaries from an older server', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_without_asset_summaries#yours/assets`);
  const route = page.locator('[data-recued-yours]');
  await assetRowButton(route, 'card-renewal').click();
  const summary = assetPreview(route).locator('[data-yours-asset-summary="card-renewal"]');
  await expect(summary).toHaveText('Summary unavailable. Open the asset for details.');
  await expect(summary).not.toContainText('No open tasks');
  await assetRowButton(route, 'card-stale').click();
  const stale = assetPreview(route);
  await expect(stale).toContainText('Source unavailable; these facts may be out of date.');
  await expect(stale).toContainText('Summary unavailable. Open the asset for details.');
});

test('Asset cards fit a narrow phone without clipping missing facts or due dates', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
  const route = page.locator('[data-recued-yours]'); await expect(route.locator('[data-yours-asset]')).toHaveCount(6);
  await expect(route.locator('[data-yours-asset-workspace]')).toHaveCount(0);
  expect(await route.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('asset-cards-mobile.png'), fullPage: true });
  await route.locator('[data-yours-asset="card-missing"]').screenshot({ path: testInfo.outputPath('missing-fact-shortcuts-mobile.png') });
});

test.describe('Asset card dates follow the owner snapshot', () => {
  test.use({ timezoneId: 'Pacific/Honolulu' });
  test('Asset cards preserve calendar days and due status across device time zones', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.setFixedTime(new Date('2040-01-01T23:30Z'));
    await page.goto(`${HARNESS_URL}?yours=summaries#yours/assets`);
    await expect(page.locator('[data-yours-asset="card-stale"]')).toContainText('Due today: Review monitor · 2026-10-17');
    await expect(page.locator('[data-yours-asset="card-renewal"]')).toContainText('Overdue: Renew cover · 2026-10-16');
  });
});

test.describe('Short phone Assets directory', () => {
  test.use({ viewport: { width: 360, height: 620 }, isMobile: true, hasTouch: true });

  test('Assets reveals the first row after paging and restores the filtered page on both Back paths', async ({ page }) => {
    const term = 'Workshop / meter #';
    const firstPage = `#yours/assets/filter/missing_facts/sphere/professional/search/${encodeURIComponent(term)}`;
    const secondPage = firstPage + '/page/2';
    await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_spheres&settle_reads=1${firstPage}`);
    const route = page.locator('[data-recued-yours]');
    const rows = route.locator('[data-yours-asset]');
    const next = route.getByRole('link', { name: 'Next', exact: true });
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
    await expect(rows).toHaveCount(50);
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.press('Enter');
    await expect.poll(() => new URL(page.url()).hash).toBe(secondPage);
    await expect(rows).toHaveCount(5);
    const first = rows.first().locator('[data-yours-asset-name]');
    await expect(first).toBeFocused();
    await expect(first).toBeInViewport({ ratio: 1 });

    const row = route.locator('[data-yours-asset="filter-missing-01"]');
    const name = row.getByRole('link', { name: 'Workshop / meter #01', exact: true });
    const scroller = page.locator('[data-recued-webclient-content]');
    await name.scrollIntoViewIfNeeded();
    const scroll = await scroller.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    for (const back of ['asset link', 'browser Back']) {
      await name.tap();
      await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
      if (back === 'asset link') await route.getByRole('link', { name: 'Back to assets', exact: true }).tap();
      else await page.goBack();

      await expect.poll(() => new URL(page.url()).hash).toBe(secondPage);
      await expect(rows).toHaveCount(5);
      await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
      await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
      await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue('professional');
      await expect(name).toBeFocused();
      await expect(name).toBeInViewport({ ratio: 1 });
      await expect(scroller).toHaveJSProperty('scrollTop', scroll);
    }
  });
});

test('Desktop Assets keeps the selected preview through Refresh and restores the exact filtered row on Back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const search = 'Workshop / meter #';
  const address = `#yours/assets/filter/missing_facts/sphere/professional/search/${encodeURIComponent(search)}`;
  const url = `${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_spheres${address}`;
  await page.goto(url);
  const route = page.locator('[data-recued-yours]');
  const roster = route.getByRole('group', { name: 'Asset list' });
  const preview = assetPreview(route);
  await expect(roster.getByRole('button')).toHaveCount(50);
  const earlier = assetRowButton(route, 'filter-missing-16');
  const chosen = assetRowButton(route, 'filter-missing-15');
  await earlier.scrollIntoViewIfNeeded();
  await earlier.press('Enter');
  await expect(preview.getByRole('heading', { name: 'Workshop / meter #16' })).toBeVisible();
  await page.evaluate(() => {
    window.__assetSummaries.find(row => row.asset_id === 'filter-missing-15')!.open_tasks = 6;
    window.__app.holdRpcResponses?.('yours.read');
  });
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(route.getByRole('button', { name: 'Refreshing…', exact: true })).toBeDisabled();
  await earlier.press('ArrowDown');
  await expect(chosen).toBeFocused();
  await expect(preview.getByRole('heading', { name: 'Workshop / meter #15' })).toBeVisible();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(preview).toContainText('6 open tasks');
  await expect(chosen).toBeFocused();
  await expect(chosen).toHaveAttribute('aria-current', 'true');

  const readScroll = () => roster.evaluate(list => ({
    list: list.scrollTop,
    page: list.closest('[data-recued-webclient-content]')?.scrollTop,
  }));
  await openPreviewAsset(route).scrollIntoViewIfNeeded();
  const scroll = await readScroll();
  expect(scroll.list).toBeGreaterThan(0);
  await openPreviewAsset(route).press('Enter');
  await expect(page).toHaveURL(/#yours\/asset\/filter-missing-15$/u);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(url);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(search);
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
  await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue('professional');
  await expect(chosen).toBeFocused();
  await expect(chosen).toHaveAttribute('aria-current', 'true');
  await expect(preview.getByRole('heading', { name: 'Workshop / meter #15' })).toBeVisible();
  await expect.poll(readScroll).toEqual(scroll);
  await preview.getByRole('button', { name: 'Close preview', exact: true }).press('Escape');
  await expect(chosen).toBeFocused();
  await expect(preview.getByText('Select an asset to see what needs attention.')).toBeVisible();
});

const missingFactPreview = async (page: Page, flags = '') => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.clock.setFixedTime(new Date('2026-10-17T12:00Z'));
  await page.goto(`${HARNESS_URL}?yours=summaries${flags}#yours/assets`);
  const route = page.locator('[data-recued-yours]');
  await assetRowButton(route, 'card-missing').click();
  await expect(assetPreview(route)).toContainText('Missing facts (4):');
  return route;
};

test('Asset filters select missing facts and overdue dates from the owner snapshot', async ({ page }) => {
  const route = await missingFactPreview(page); const filter = route.getByLabel('Show assets', { exact: true });
  await showAssetFilters(route); await filter.selectOption('missing_facts');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
  await assetRowButton(route, 'card-missing').click();
  await expect(assetPreview(route)).toContainText('Missing facts (4)');
  await showAssetFilters(route); await filter.selectOption('overdue');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
  await assetRowButton(route, 'card-renewal').click();
  await expect(assetPreview(route)).toContainText('Overdue: Renew cover');
  await showAssetFilters(route); await filter.selectOption(''); await expect(route.locator('[data-yours-asset-count]')).toHaveText('6 assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(6);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

for (const [filter, term] of [['missing_facts', 'Workshop / meter #'], ['overdue', 'overdue cover']] as const) {
  test(`Asset filters keep ${filter} and encoded search across pagination refresh and browser back`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages#yours/assets`);
    const route = page.locator('[data-recued-yours]');
    await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
    await expect(route.getByRole('group', { name: 'Asset list' }).getByRole('button').first()).toHaveAccessibleName('clear cover 54');
    await showAssetFilters(route); await route.getByLabel('Show assets', { exact: true }).selectOption(filter);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('56 matching assets');
    await route.getByLabel('Find assets', { exact: true }).fill(term);
    await route.getByLabel('Find assets', { exact: true }).press('Enter');
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
    const firstIds = await route.locator('[data-yours-asset]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-yours-asset')));
    expect(firstIds).toHaveLength(50);
    await route.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
    await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue(filter);
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
    await expect(page).toHaveURL(new RegExp(`/filter/${filter}/search/${encodeURIComponent(term)}/page/2$`, 'u'));
    const lastIds = await route.locator('[data-yours-asset]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-yours-asset')));
    expect(new Set([...firstIds, ...lastIds]).size).toBe(55);
    await expect(route.getByRole('link', { name: 'Next', exact: true })).toHaveCount(0);
    await route.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await route.getByRole('group', { name: 'Asset list' }).getByRole('button').first().click();
    await openPreviewAsset(route).click();
    await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
    await page.goBack(); await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue(filter);
    await page.reload(); await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
    await route.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
    await route.getByRole('link', { name: 'Next', exact: true }).click(); await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await route.getByLabel('Find assets', { exact: true }).fill('absent');
    await route.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('0 matching assets');
    await expect(route.getByText('No assets match these filters.', { exact: true })).toBeVisible();
    await expect(route.getByRole('link', { name: 'Previous', exact: true })).toHaveCount(0);
  });
}

for (const [sphere, term] of [['personal', 'overdue cover'], ['professional', 'Workshop / meter #'], ['unsorted', 'clear cover']] as const) {
  test(`Asset sphere filters find all ${sphere} matches across pages and preserve the choice through navigation`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_spheres#yours/assets`);
    const route = page.locator('[data-recued-yours]');
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('171 assets');
    await expect(route.getByRole('group', { name: 'Asset list' }).getByRole('button').first()).toHaveAccessibleName('clear cover 54');
    await route.getByLabel('Find assets', { exact: true }).fill(term);
    await showAssetFilters(route); await route.getByLabel('Asset sphere', { exact: true }).selectOption(sphere);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
    await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
    const firstIds = await route.locator('[data-yours-asset]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-yours-asset')));
    await route.getByRole('link', { name: 'Next', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
    await expect(page).toHaveURL(new RegExp(`/sphere/${sphere}/search/${encodeURIComponent(term)}/page/2$`, 'u'));
    const lastIds = await route.locator('[data-yours-asset]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-yours-asset')));
    expect(new Set([...firstIds, ...lastIds]).size).toBe(55);
    await expect(route.getByRole('link', { name: 'Next', exact: true })).toHaveCount(0);
    await route.getByRole('button', { name: 'Refresh', exact: true }).click();
    await route.getByRole('group', { name: 'Asset list' }).getByRole('button').first().click();
    await openPreviewAsset(route).click();
    await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
    await page.goBack(); await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue(sphere);
    await page.reload(); await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
    await route.getByRole('link', { name: 'Previous', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
    await showAssetFilters(route); await route.getByLabel('Asset sphere', { exact: true }).selectOption('');
    await expect(page).toHaveURL(new RegExp(`#yours/assets/search/${encodeURIComponent(term)}$`, 'u'));
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
  });
}

test('Asset sphere filters compose with attention and search and reset the page when either changes', async ({ page }) => {
  const term = 'Workshop / meter #';
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_spheres#yours/assets/filter/missing_facts/sphere/professional/search/${encodeURIComponent(term)}/page/2`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
  await route.getByRole('link', { name: 'Remove attention filter', exact: true }).click();
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('');
  await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue('professional');
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
  await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
  await showAssetFilters(route); await route.getByLabel('Show assets', { exact: true }).selectOption('overdue');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('0 matching assets');
  await route.getByLabel('Find assets', { exact: true }).fill('overdue cover');
  await showAssetFilters(route); await route.getByLabel('Asset sphere', { exact: true }).selectOption('personal');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('55 matching assets');
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('overdue');
  await route.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(route.locator('[data-yours-asset]')).toHaveCount(5);
  await showAssetFilters(route); await route.getByLabel('Asset sphere', { exact: true }).selectOption('professional');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('0 matching assets');
  await expect(route.getByText('No assets match these filters.', { exact: true })).toBeVisible();
  await expect(route.getByRole('link', { name: 'Previous', exact: true })).toHaveCount(0);
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('overdue cover');
  await expect(page).toHaveURL(/\/filter\/overdue\/sphere\/professional\/search\/overdue%20cover$/u);
});

test('Asset sphere filters refresh membership after a placement change and replace an empty last page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const term = 'Workshop / meter #';
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_filter_last_page&yours_asset_spheres#settings`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(hash => { location.hash = hash; }, `#yours/assets/filter/missing_facts/sphere/professional/search/${encodeURIComponent(term)}/page/2`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('51 matching assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
  await assetRowButton(route, 'filter-missing-00').click();
  const chip = assetPreview(route).locator('[data-yours-sphere]'); await chip.locator('summary').click();
  await chip.getByLabel('This record’s sphere', { exact: true }).selectOption('personal');
  await chip.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('50 matching assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
  await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue('professional');
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
  await expect(route.getByRole('link', { name: 'Previous', exact: true })).toHaveCount(0);
  await expect(route.getByRole('link', { name: 'Next', exact: true })).toHaveCount(0);
  await page.goBack(); await expect(page).toHaveURL(/#settings$/u);
  await expect(route).toHaveCount(0);
});

for (const filter of ['', 'missing_facts'] as const) {
  test(`Asset sphere filters require server acknowledgement with ${filter || 'all assets'}`, async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_spheres&yours_without_asset_sphere#yours/assets${filter ? `/filter/${filter}` : ''}/sphere/professional/page/2`);
    const route = page.locator('[data-recued-yours]');
    await expect(route.getByText('Asset sphere filters are unavailable on this server. Choose All spheres to view your assets.', { exact: true })).toBeVisible();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(0);
    await expect(route.locator('[data-yours-asset-count]')).toHaveCount(0);
    await expect(route.getByRole('navigation', { name: 'Pages', exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(/\/sphere\/professional\/page\/2$/u);
    await showAssetFilters(route); await route.getByLabel('Asset sphere', { exact: true }).selectOption('');
    await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue(filter);
    await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText(filter ? '56 matching assets' : '171 assets');
    await expect(route.getByRole('link', { name: 'Previous', exact: true })).toHaveCount(0);
  });
}

test('Asset filters keep a failed missing fact draft and remove a resolved last match after retry', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_fail_once#yours/assets/filter/missing_facts/search/${encodeURIComponent('Workshop / meter #00')}`);
  const route = page.locator('[data-recued-yours]'); await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await assetRowButton(route, 'filter-missing-00').click();
  await route.getByRole('button', { name: 'Record inspected on for Workshop / meter #00', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const date = form.getByLabel('Inspected on', { exact: true }); await date.fill('2026-10-17');
  await form.getByRole('button', { name: 'Save date', exact: true }).click();
  await expect(route.locator('[role=alert]')).not.toBeEmpty(); await expect(date).toHaveValue('2026-10-17');
  await form.getByRole('button', { name: 'Save date', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('Workshop / meter #00');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('0 matching assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(0);
  await expect(route.getByLabel('Find assets', { exact: true })).toBeFocused();
});

test('Asset filters return to the preceding page when saving its last missing fact empties the last page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const term = 'Workshop / meter #';
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_pages&yours_asset_filter_last_page&yours_asset_spheres#settings`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(hash => { location.hash = hash; }, `#yours/assets/filter/missing_facts/sphere/professional/search/${encodeURIComponent(term)}/page/2`);
  const route = page.locator('[data-recued-yours]'); await expect(route.locator('[data-yours-asset-count]')).toHaveText('51 matching assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
  await assetRowButton(route, 'filter-missing-00').click();
  await route.getByRole('button', { name: 'Record inspected on for Workshop / meter #00', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Inspected on', { exact: true }).fill('2026-10-17');
  await form.getByRole('button', { name: 'Save date', exact: true }).click();
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('50 matching assets');
  await expect(route.locator('[data-yours-asset]')).toHaveCount(50);
  await expect(route.getByRole('link', { name: 'Previous', exact: true })).toHaveCount(0);
  await expect(route.getByRole('link', { name: 'Next', exact: true })).toHaveCount(0);
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
  await expect(route.getByLabel('Asset sphere', { exact: true })).toHaveValue('professional');
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue(term);
  await page.goBack(); await expect(page).toHaveURL(/#settings$/u);
  await expect(route).toHaveCount(0);
});

test('Asset filters replace an out-of-range page without trapping browser Back', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=summaries#settings`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => { location.hash = '#yours/assets/filter/missing_facts/page/99'; });
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await expect(page).toHaveURL(/#yours\/assets\/filter\/missing_facts$/u);
  await page.goBack(); await expect(page).toHaveURL(/#settings$/u);
  await expect(route).toHaveCount(0);
});

test('Asset filters clear an earlier read error only after a successful retry', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_search_fail_once#yours/assets/filter/missing_facts/search/Boiler`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.locator('[role=alert]')).toHaveText('Asset search unavailable. Try again.');
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await expect(route.locator('[role=alert]')).toBeEmpty();
  await expect(route.getByLabel('Show assets', { exact: true })).toHaveValue('missing_facts');
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('Boiler');
});

for (const method of ['yours.read', 'contact.list'] as const) {
  test(`Asset filters preserve a search draft when a pending ${method} finishes`, async ({ page }) => {
    const route = await missingFactPreview(page);
    await showAssetFilters(route); await route.getByLabel('Show assets', { exact: true }).selectOption('missing_facts');
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
    await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
    const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
    await route.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 1);
    const query = route.getByLabel('Find assets', { exact: true }); await query.fill('Boiler'); await query.focus();
    expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method)).toBe(1);
    await expect(route).toHaveAttribute('aria-busy', 'false');
    await expect(query).toHaveValue('Boiler'); await expect(query).toBeFocused();
    await expect(route.getByText('Updates are available.', { exact: false })).toBeVisible();
    await route.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL(/#yours\/assets\/filter\/missing_facts\/search\/Boiler$/u);
    await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 2);
    expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method)).toBe(1);
    await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('Boiler');
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  });
}

test('Asset filters report assets that could not be checked and keep all assets reachable', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_asset_filter_unavailable#yours/assets/filter/overdue`);
  const route = page.locator('[data-recued-yours]'); await expect(route.locator('[data-yours-asset-count]')).toHaveText('1 matching asset');
  await expect(route.getByText('1 asset could not be checked. Choose All assets to review it.', { exact: true })).toBeVisible();
  await route.getByRole('link', { name: 'Remove attention filter', exact: true }).click();
  await expect(route.locator('[data-yours-asset]')).toHaveCount(6);
});

test('Asset filters never present an older server unfiltered page as filtered results', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=summaries&yours_without_asset_filters#yours/assets/filter/missing_facts/search/Boiler`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByText('Asset filters are unavailable on this server. Choose All assets to view your assets.', { exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-asset]')).toHaveCount(0); await expect(route.locator('[data-yours-asset-count]')).toHaveCount(0);
  await route.getByRole('link', { name: 'Remove attention filter', exact: true }).click();
  await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
  await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('Boiler');
});

test.describe('Missing fact shortcuts preserve date-only input', () => {
  test.use({ timezoneId: 'Pacific/Honolulu' });
  test('Missing fact shortcuts save only the chosen date and return to the filtered page', async ({ page }) => {
    const route = await missingFactPreview(page);
    await route.getByLabel('Find assets', { exact: true }).fill('Boiler');
    await route.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
    await assetRowButton(route, 'card-missing').click();
    await route.getByRole('button', { name: 'Record last serviced on for Boiler', exact: true }).click();
    const form = route.locator('[data-yours-editor]'); const date = form.getByLabel('Last serviced on', { exact: true });
    await expect(form.getByRole('heading', { name: 'Record a date for Boiler', exact: true })).toBeVisible();
    await expect(date).toHaveValue(''); await expect(date).toBeFocused();
    await expect(form.locator('input')).toHaveCount(1);
    const save = form.getByRole('button', { name: 'Save date', exact: true }); await save.click();
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
    await date.fill('2026-10-01'); await save.click(); await expect(form).toHaveCount(0);
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([
      expect.objectContaining({ action: 'asset.edit', id: 'card-missing', patch: { dates: { last_serviced_on: '2026-10-01' } },
        expected_revision: 'fixture-edit', request_id: expect.any(String) }),
    ]);
    await expect(route.getByLabel('Find assets', { exact: true })).toHaveValue('Boiler');
    await expect(route.locator('[data-yours-asset]')).toHaveCount(1);
    await expect(assetPreview(route)).toContainText('Missing facts (3):');
    await expect(route.getByRole('link', { name: 'Open asset', exact: true })).toBeFocused();
    await expect(page).toHaveURL(/#yours\/assets\/search\/Boiler$/u);
  });
});

test('Missing fact shortcuts preselect the reading and leave the actual value blank', async ({ page }) => {
  const route = await missingFactPreview(page);
  await route.getByRole('button', { name: 'Record current battery reading for Boiler', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form).toContainText('For Boiler');
  await expect(form.getByLabel('Reading', { exact: true })).toHaveValue('battery');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Value', { exact: true })).toBeFocused();
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('%');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await form.getByLabel('Value', { exact: true }).fill('0');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
    { action: 'asset.observation.record', request_id: expect.any(String), id: 'card-missing', patch: { readings: { battery: { value: 0, unit: '%', as_of: Date.parse('2026-10-17T12:00Z'), evidence: [] } } } },
  ]);
  const card = assetPreview(route); await expect(card).toContainText('Missing facts (3):');
  await expect(card.getByRole('button', { name: /battery reading/u })).toHaveCount(0);
});

test('Missing fact shortcuts require an explicit condition and preserve unknown versus clear', async ({ page }) => {
  const route = await missingFactPreview(page);
  await route.getByRole('button', { name: 'Record confirmed leak condition for Boiler', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form).toContainText('For Boiler'); await expect(form.getByLabel('Condition', { exact: true })).toHaveValue('leak');
  const state = form.getByLabel('What you observed', { exact: true }); await expect(state).toHaveValue(''); await expect(state).toBeFocused();
  await form.getByRole('button', { name: 'Save condition', exact: true }).click();
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await state.selectOption('clear'); await form.getByRole('button', { name: 'Save condition', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
    { action: 'asset.observation.record', request_id: expect.any(String), id: 'card-missing', patch: { observations: { leak: { active: false, certainty: 'confirmed', as_of: Date.parse('2026-10-17T12:00Z'), evidence: [], source: 'owner' } } } },
  ]);
  await expect(assetPreview(route)).toContainText('Missing facts (3):');
});

test('Missing fact shortcuts expose additional fields and return keyboard focus after cancelling a draft', async ({ page }) => {
  const route = await missingFactPreview(page); const card = assetPreview(route);
  const more = card.locator('[data-yours-more-facts]'); await more.locator('summary').click();
  const shortcut = card.getByRole('button', { name: 'Record inspected on for Boiler', exact: true }); await shortcut.click();
  const form = route.locator('[data-yours-editor]'); const date = form.getByLabel('Inspected on', { exact: true });
  await expect(date).toBeFocused(); await date.fill('2026-10-02');
  page.once('dialog', dialog => dialog.dismiss()); await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(date).toHaveValue('2026-10-02');
  page.once('dialog', dialog => dialog.accept()); await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toHaveCount(0); await expect(shortcut).toBeVisible(); await expect(shortcut).toBeFocused();
  await expect(more).toHaveAttribute('open', '');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Record a date keeps a newly filled fact when the owner backs out of a conflicting draft', async ({ page }) => {
  const route = await missingFactPreview(page, '&yours_concurrent_date');
  await route.getByRole('button', { name: 'Record last serviced on for Boiler' }).click();
  const form = route.locator('[data-yours-editor]');
  const date = form.getByLabel('Last serviced on', { exact: true });
  await expect(date).toHaveValue('');
  await date.fill('2028-05-17');
  await form.getByRole('button', { name: 'Review change' }).click();
  await expect(form.getByRole('status')).toBeFocused();
  await expect(form).toContainText('Jan 7, 2028');
  await expect(form).toContainText('May 17, 2028');
  await form.getByRole('button', { name: 'Back to editing' }).click();
  await expect(date).toHaveValue('2028-05-17');
  await form.getByRole('button', { name: 'Keep saved date' }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Record a date checks the original receipt after a lost reply without repeating the change', async ({ page }) => {
  const route = await missingFactPreview(page);
  await route.getByRole('button', { name: 'Record last serviced on for Boiler' }).click();
  await page.evaluate(() => {
    let request: string | undefined;
    Object.assign(window, { __connectionsFixture: (method: string, args: { action?: string; request_id?: string }) => {
      if (method === 'yours.change' && args.action === 'asset.edit') {
        request = args.request_id;
        return { error: { code: 'timeout', message: 'Response timed out' } };
      }
      if (method === 'yours.asset.edit.review' && request && args.request_id === request) return { result: { saved: true } };
    } });
  });
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Last serviced on', { exact: true }).fill('2026-10-01');
  await form.getByRole('button', { name: 'Save date' }).click();
  await form.getByRole('button', { name: 'Check saved date' }).click();
  await expect(form).toHaveCount(0);
  await expect(assetPreview(route)).toContainText('Missing facts (3)');
  expect(await page.evaluate(() => window.__assetFactWrites)).toHaveLength(1);
});

test('Missing fact shortcuts keep the date draft and retry the same field after a failed save', async ({ page }) => {
  const route = await missingFactPreview(page, '&yours_fail_once');
  await route.getByRole('button', { name: 'Record last serviced on for Boiler', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const date = form.getByLabel('Last serviced on', { exact: true }); await date.fill('2026-10-01');
  const save = form.getByRole('button', { name: 'Save date', exact: true }); await save.focus(); await page.keyboard.press('Enter');
  await expect(route.getByRole('alert')).toContainText('unavailable'); await expect(save).toBeFocused(); await expect(date).toHaveValue('2026-10-01');
  await page.keyboard.press('Enter'); await expect(form).toHaveCount(0);
  const writes = await page.evaluate(() => window.__assetFactWrites); expect(writes).toHaveLength(2); expect(writes[1]).toEqual(writes[0]);
  await expect(openPreviewAsset(route)).toBeFocused();
});

test('Missing fact shortcuts leave unavailable inactive and removed fields read-only', async ({ page }) => {
  const route = await missingFactPreview(page);
  await page.evaluate(() => {
    for (const id of ['card-stale', 'card-retired']) window.__assetSummaries.find(row => row.asset_id === id)!.missing = [{ path: 'dates.reviewed_on', reason: 'unknown' }];
    window.__assetSummaries.find(row => row.asset_id === 'card-missing')!.missing.push({ path: 'dates.removed_on', reason: 'unknown' });
  });
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  for (const id of ['card-stale', 'card-retired']) {
    await assetRowButton(route, id).click();
    const card = assetPreview(route);
    await expect(card).toContainText('Reviewed on'); await expect(card.getByRole('button', { name: /Record reviewed on/u })).toHaveCount(0);
  }
  await assetRowButton(route, 'card-missing').click();
  const card = assetPreview(route); await card.locator('[data-yours-more-facts]>summary').click();
  await expect(card).toContainText('Removed on'); await expect(card.getByRole('button', { name: /Record removed on/u })).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

for (const [kind, method] of [['date', 'yours.read'], ['reading', 'yours.read'], ['condition', 'yours.read'], ['date', 'contact.list']] as const) {
  test(`Missing fact shortcuts preserve a ${kind} draft when an older list refresh finishes${method === 'contact.list' ? ' after reading contacts' : ''}`, async ({ page }) => {
    const route = await missingFactPreview(page);
    await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
    const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
    await route.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 1);
    const action = kind === 'date' ? 'Record last serviced on for Boiler' : kind === 'reading' ? 'Record current battery reading for Boiler' : 'Record confirmed leak condition for Boiler';
    await route.getByRole('button', { name: action, exact: true }).click();
    const form = route.locator('[data-yours-editor]');
    const input = form.getByLabel(kind === 'date' ? 'Last serviced on' : kind === 'reading' ? 'Value' : 'What you observed', { exact: true });
    const draft = kind === 'date' ? '2026-10-01' : kind === 'reading' ? '15' : 'present';
    if (kind === 'condition') await input.selectOption(draft); else await input.fill(draft);
    await input.focus();
    expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method)).toBe(1);
    await expect(route).toHaveAttribute('aria-busy', 'false');
    await expect(input).toHaveValue(draft); await expect(input).toBeFocused();
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
    page.once('dialog', dialog => dialog.accept()); await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(form).toHaveCount(0); await expect(route.getByRole('button', { name: action, exact: true })).toBeFocused();
  });
}

const manualOdometer = async (page: Page, flags = '') => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields${flags}#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-reading="odometer"]').getByRole('button', { name: 'Update reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Value', { exact: true }).fill('9500');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-19T12:00');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  return route;
};

test('Automatic updates keep the manual reading until an authoritative fresh snapshot arrives and preserve its history', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  const route = await manualOdometer(page, '&yours_handoff_writer&yours_timeline');
  const card = route.locator('[data-yours-reading="odometer"]'); await expect(card).toContainText('Entered by you');
  await expect(route.locator('[data-yours-reading="pressure"]').getByRole('button', { name: 'Allow automatic updates', exact: true })).toHaveCount(0);
  await card.getByRole('button', { name: 'Allow automatic updates', exact: true }).click();
  await expect(card).toContainText('Automatic updates allowed.'); await expect(card).toContainText('9500 km');
  await expect(card.getByText('No writer is ready', { exact: false })).toHaveCount(0);
  expect(await route.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => window.__assetHandoffWrites)).toMatchObject([{ action: 'asset.automatic_updates', id: 'passport', path: 'readings.odometer',
    expected: { value: { value: 9500, unit: 'km', evidence: [] }, source: { kind: 'owner', revision: expect.any(String) } } }]);
  const receipt = route.locator('[data-yours-handoff]');
  await expect(receipt).toContainText('Previous manual entry: 9500 km');
  const observationTime = receipt.locator('p').last();
  await expect(observationTime).toContainText(' · observed ');
  const recordedTime = await observationTime.innerText();
  await route.getByRole('link', { name: 'Assets', exact: true }).click();
  await route.getByRole('link', { name: 'Open asset', exact: true }).click(); await expect(card).toContainText('Automatic updates allowed.');
  await page.evaluate(() => window.__assetReportReading('passport', 'odometer', 9600, 'km', Date.now()));
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(card).toContainText('9600 km'); await expect(card).toContainText('Asset monitor');
  await expect(card.getByRole('button', { name: 'Allow automatic updates', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 620 });
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).getByRole('link', { name: 'Activity', exact: true }).click();
  const activity = route.locator('[data-yours-asset-panel="activity"]');
  const handoffs = activity.getByRole('region', { name: 'Automatic update handoffs', exact: true });
  const previous = handoffs.getByText('Previous manual entry: 9500 km', { exact: true });
  await expect(previous).toBeInViewport({ ratio: 1 });
  await expect(handoffs.getByText(recordedTime, { exact: true })).toBeInViewport({ ratio: 1 });
  await activity.locator('.yours-timeline>li').first().locator('summary').press('Enter');
  await expect(activity.getByText(/collection · asset.updated/u)).toBeVisible();
  await expect(previous).toBeInViewport({ ratio: 1 });
});

test('Automatic updates for a condition can be reclaimed by a new manual entry while retaining the old receipt', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const card = route.locator('[data-yours-condition="damage"]');
  await card.getByRole('button', { name: 'Update condition', exact: true }).click(); const form = route.locator('[data-yours-editor]');
  await form.getByLabel('What you observed', { exact: true }).selectOption('possible');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-17T10:00');
  await form.getByRole('button', { name: 'Save condition', exact: true }).click(); await expect(form).toHaveCount(0);
  await card.getByRole('button', { name: 'Allow automatic updates', exact: true }).click(); await expect(card).toContainText('Automatic updates allowed.');
  await expect(card).toContainText('No writer is ready for this field.');
  await card.getByRole('button', { name: 'Update condition', exact: true }).click();
  await form.getByLabel('What you observed', { exact: true }).selectOption('clear');
  await form.getByRole('button', { name: 'Save condition', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(card).toContainText(/Clear · confirmed.*Entered by you/su);
  await expect(card.getByRole('button', { name: 'Allow automatic updates', exact: true })).toBeVisible();
  await expect(card).not.toContainText('Automatic updates allowed.');
  await expect(route.locator('[data-yours-handoff]')).toContainText('Previous manual entry: Present · conditional');
});

test('Automatic updates preserve the retry target and keyboard focus after a failed handoff', async ({ page }) => {
  const route = await manualOdometer(page, '&yours_handoff_fail_once');
  const card = route.locator('[data-yours-reading="odometer"]'); const allow = card.getByRole('button', { name: 'Allow automatic updates', exact: true });
  await allow.focus(); await page.keyboard.press('Enter');
  await expect(route.getByRole('alert')).toContainText('unavailable'); await expect(allow).toBeFocused();
  await expect(card).toContainText('9500 km'); await expect(route.locator('[data-yours-handoff]')).toHaveCount(0);
  await page.keyboard.press('Enter'); await expect(card).toContainText('Automatic updates allowed.');
  const writes = await page.evaluate(() => window.__assetHandoffWrites); expect(writes).toHaveLength(2); expect(writes[1]).toEqual(writes[0]);
  await expect(route.locator('[data-yours-handoff]')).toHaveCount(1);
});

test('Automatic updates require a refresh when another owner changes the manual fact', async ({ page }) => {
  const route = await manualOdometer(page, '&yours_handoff_stale'); const card = route.locator('[data-yours-reading="odometer"]');
  await card.getByRole('button', { name: 'Allow automatic updates', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('This field changed. Refresh the asset before allowing automatic updates.');
  await expect(route.locator('[data-yours-handoff]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(card).toContainText('9800 km');
  await card.getByRole('button', { name: 'Allow automatic updates', exact: true }).click(); await expect(card).toContainText('Automatic updates allowed.');
  await expect(route.locator('[data-yours-handoff]')).toContainText('Previous manual entry: 9800 km');
  expect(await page.evaluate(() => window.__assetHandoffWrites)).toMatchObject([
    { expected: { value: { value: 9500 } } }, { expected: { value: { value: 9800 } } },
  ]);
});

test('Automatic updates can release a manually cleared unknown without presenting it as zero', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_handoff_unknown#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const card = route.locator('[data-yours-reading="battery"]');
  await expect(card).toContainText('Unknown'); await expect(card).toContainText('Entered by you');
  await card.getByRole('button', { name: 'Allow automatic updates', exact: true }).click(); await expect(card).toContainText('Automatic updates allowed.');
  await expect(card).toContainText('Unknown'); await expect(route.locator('[data-yours-handoff]')).toContainText('Previous manual entry: Unknown');
  expect(await page.evaluate(() => window.__assetHandoffWrites)).toMatchObject([{ path: 'readings.battery', expected: { value: null } }]);
});

test('An open task proof can close names the +done address to forward the proof to', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_proof=1#yours/asset/passport`);
  await page.locator('.yours-attention>summary').click();
  await expect(page.locator('[data-yours-proof-addresses]')).toHaveText('To close one with proof, forward the email that shows it was done '
    + 'to ana+done@example.test from that same mailbox, then accept the proposal it makes here.');
  // A server that names no address says nothing about it.
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  await page.locator('.yours-attention>summary').click(); await expect(page.getByRole('heading', { name: 'Needs attention', exact: true })).toBeVisible();
  await expect(page.locator('[data-yours-proof-addresses]')).toHaveCount(0);
});

async function openBodyNumbers(page: Page, withModels: boolean, weight: 'current' | 'stale' = 'current') {
  await page.addInitScript(({ withModels }) => {
    const now = Date.now();
    const calls: BodyNumbersCall[] = [];
    let refuse: (() => void) | undefined;
    let created = 0;
    window.__bodyNumbers = { calls, refuseSend: () => refuse?.() };

    const fixture = async (method: string, raw: unknown) => {
      const args = (raw ?? {}) as Record<string, unknown>;
      if (method === 'server.getLLMConfig') return { result: { config: withModels ? {
        slot_1: { provider: 'openai', model: 'fixture-fast', has_key: true },
        slot_2: { provider: 'anthropic', model: 'fixture-quality', has_key: true },
      } : null } };
      if (method === 'chat.session.create') {
        calls.push({ method, args });
        return { result: { session_id: `body-review-${++created}` } };
      }
      if (method === 'chat.session.get' && typeof args.session_id === 'string') {
        calls.push({ method, args });
        return { result: { id: args.session_id, title: 'Sample Body', created_at: now, last_active_at: now,
          archived: false, picker_state: { current: 'self' }, messages: [] } };
      }
      if (method === 'chat.session.set_model_pref') {
        calls.push({ method, args });
        return { result: {} };
      }
      if (method === 'chat.send') {
        calls.push({ method, args });
        if (!refuse) return new Promise<{ error: { code: string; message: string } }>(resolve => {
          refuse = () => resolve({ error: { code: 'bad_request', message: 'The message was not sent.' } });
        });
        return { result: { turn_id: 'body-review-turn', status: 'succeeded' } };
      }
    };
    (window as Window & { __connectionsFixture?: typeof fixture }).__connectionsFixture = fixture;
  }, { withModels });
  const stale = weight === 'stale' ? '&yours_body_stale_weight' : '';
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review${stale}#yours/asset/sample-body`);
  const opener = page.getByRole('button', { name: 'Ask with the numbers: choose what goes to Chat', exact: true });
  await opener.click();
  return { opener, form: page.locator('[data-yours-ask-numbers]') };
}

test('Body message leaves out an old weight and BMI until the owner enters a new weight', async ({ page }) => {
  const { form } = await openBodyNumbers(page, true, 'stale');
  const message = form.getByRole('textbox', { name: 'The message', exact: true });
  const weight = form.getByRole('checkbox', { name: 'Include the weight' });
  const bmi = form.getByRole('checkbox', { name: 'Include the BMI' });
  await expect(weight).not.toBeChecked();
  await expect(bmi).not.toBeChecked();
  await expect(message).toHaveValue(/^About: .*height 169 cm$/m);

  await form.getByRole('spinbutton', { name: 'Weight today (kg)' }).fill('66.2');
  await expect(weight).toBeChecked();
  await expect(bmi).toBeChecked();
  await expect(message).toHaveValue(/^About: .*weight 66\.2 kg .*BMI 23\.2/m);
});

test('Body message review keeps the draft and destination through resize and a refused send', async ({ page }) => {
  const desktop = { width: 1440, height: 800 };
  await page.setViewportSize(desktop);
  const { form } = await openBodyNumbers(page, true);
  const message = form.getByRole('textbox', { name: 'The message', exact: true });
  const send = form.getByRole('button', { name: 'Send', exact: true });
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  const model = form.getByRole('radio', { name: /anthropic/i });
  const next = form.getByRole('radio', { name: 'A new one, kept for it from now on', exact: true });
  const destination = form.locator('[data-yours-numbers-goes]');
  const calls = () => page.evaluate(() => window.__bodyNumbers.calls);

  await expect(form.getByRole('radio', { name: 'Explain the numbers', exact: true })).toBeFocused();
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await model.check();
  await next.check();
  await expect(destination).toHaveText(/anthropic, in a new conversation kept for this Body/i);
  await expect(destination).toBeInViewport({ ratio: 1 });

  await message.fill('');
  await expect(send).toBeDisabled();
  const draft = 'Check which sample dates are in this report.\nExplain the missing entry.';
  await message.fill(draft);
  await form.getByRole('combobox', { name: 'Days', exact: true }).selectOption('14');
  await expect(message).toHaveValue(draft);
  await message.focus();
  await message.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(12, 12));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(message).toBeFocused();
    await expect(message).toHaveValue(draft);
    expect(await message.evaluate(node => {
      const textarea = node as HTMLTextAreaElement;
      return [textarea.selectionStart, textarea.selectionEnd];
    })).toEqual([12, 12]);
    await expect(model).toBeChecked();
    await expect(next).toBeChecked();
  }
  expect(await calls()).toEqual([]);

  await send.press('Enter');
  const pending = form.getByRole('button', { name: 'Sending…', exact: true });
  await expect(pending).toBeFocused();
  await expect(pending).toBeDisabled();
  await expect(model).toBeDisabled();
  await expect(next).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await expect(message).toHaveValue(draft);
  const sends = async () => (await calls()).filter(call => call.method === 'chat.send');
  await expect.poll(async () => (await sends()).length).toBe(1);
  await pending.press('Enter');
  expect(await sends()).toHaveLength(1);
  await page.evaluate(() => window.__bodyNumbers.refuseSend());

  await expect(form.getByRole('alert')).toHaveText('The message was not sent.');
  await expect(send).toBeFocused();
  await expect(send).toBeEnabled();
  await expect(cancel).toBeEnabled();
  await expect(message).toHaveValue(draft);
  await expect(model).toBeChecked();
  await expect(model).toBeEnabled();
  await expect(form.getByRole('radio', { name: 'The one kept for this Body', exact: true })).toBeChecked();
  await expect(destination).toHaveText(/anthropic, in the conversation kept for this Body/i);

  await send.press('Enter');
  await expect(page).toHaveURL(/#chat\/session\/body-review-1$/);
  expect((await calls()).filter(call => call.method === 'chat.session.create')).toHaveLength(1);
  const expected = { method: 'chat.send', args: { session_id: 'body-review-1', message: draft,
    model_pref: { current: 'byok', model_hint: 'thinking', source_id: 'slot_2' } } };
  expect(await sends()).toMatchObject([expected, expected]);
});

test('Body message review with no configured model remains cancellable on a phone without sending', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { opener, form } = await openBodyNumbers(page, false);
  await expect(form).toContainText('Chat has no AI model set up yet.');
  await expect(form.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => window.__bodyNumbers.calls)).toEqual([]);
});

test('Body confirms the reviewed range and opens the saved goal on its own reading', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-27T12:00:00Z'));
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review&yours_body_range#yours/asset/sample-body`);
  const route = page.locator('[data-recued-yours]');
  const weight = route.locator('[data-yours-reading="weight"]');
  const confirm = weight.getByRole('button', { name: 'Still right' });
  await expect(weight).toContainText('62–66 kg');
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  await expect(weight.getByRole('button', { name: 'Change range' })).toBeFocused();
  await weight.getByRole('button', { name: 'Set a goal' }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('Your goal (kg)').fill('63');
  await form.getByRole('button', { name: 'Set goal' }).click();
  await expect(weight).toContainText('Goal 63 kg');
  await expect(weight.getByRole('button', { name: 'Change goal' })).toBeVisible();
  await expect(weight.getByRole('link', { name: 'Open goal' })).toBeVisible();
  const [review, goal] = await page.evaluate(() => window.__assetFactWrites);
  expect(review).toEqual({ action: 'range.set', asset_id: 'sample-body', reading: 'weight', intent: 'confirm',
    expected: { unit: 'kg', range: { low: 62, high: 66, unit: 'kg', set_on: '2025-01-01' } } });
  expect(goal).toMatchObject({ action: 'goal.set', asset_id: 'sample-body', reading: 'weight',
    expected: { unit: 'kg', goal: null }, target: 63, idempotency_key: expect.any(String) });
  expect(goal).not.toHaveProperty('start');
  expect(goal).not.toHaveProperty('start_day');
  await route.getByRole('group', { name: 'Select a reading' }).getByRole('button', { name: /Height/ }).click();
  const height = route.locator('[data-yours-reading="height"]');
  await expect(height).toBeVisible();
  await expect(height.getByRole('button', { name: /goal|range/ })).toHaveCount(0);
});

test('Body keeps the draft on a unit conflict and requires fresh bounds in the new unit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review&yours_body_range#yours/asset/sample-body`);
  const route = page.locator('[data-recued-yours]');
  const weight = route.locator('[data-yours-reading="weight"]');
  const change = weight.getByRole('button', { name: 'Change range' });
  const confirm = weight.getByRole('button', { name: 'Still right' });
  const form = route.locator('[data-yours-editor]');
  const low = form.getByRole('spinbutton', { name: /Low end/ });
  await expect(confirm).toBeVisible();
  await change.click();
  await low.fill('61');
  await page.evaluate(() => window.__assetReportReading('sample-body', 'weight', 143, 'lb', Date.now()));
  await form.getByRole('button', { name: 'Change range' }).click();
  await expect(form.getByText(/Current reading 143 lb/)).toBeVisible();
  await expect(low).toHaveValue('61');
  const writes = await page.evaluate(() => window.__assetFactWrites);
  expect(writes).toMatchObject([{ action: 'range.set', low: 61, expected: { unit: 'kg' } }]);
  expect(writes[0]).not.toHaveProperty('high');
  page.once('dialog', dialog => dialog.accept());
  await form.getByRole('button', { name: 'Review saved values' }).click();
  await expect(weight).toContainText('143 lb');
  await expect(confirm).toHaveCount(0);
  await change.click();
  await expect(form).toContainText('62–66 kg');
  await expect(low).toHaveValue('');
  await expect(form.getByRole('spinbutton', { name: /High end/ })).toHaveValue('');
  await low.fill('137');
  await form.getByRole('button', { name: 'Replace range in lb' }).click();
  await expect(change).toBeFocused();
  expect(await page.evaluate(() => window.__assetFactWrites.at(-1))).toMatchObject({
    action: 'range.set', low: 137, high: null, replace_unit: true, expected: { unit: 'lb', range: { unit: 'kg', low: 62, high: 66 } },
  });
});

test('Body readings keep the selected field and the unmeasured disclosure through resizing', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  const phone = { width: 390, height: 844 };
  await page.clock.setFixedTime(new Date('2026-11-27T12:00:00Z'));
  await page.addInitScript(() => {
    window.__bodyMeasurementRequests = [];
    const fixture = async (method: string, args: unknown) => {
      if (method !== 'execute' || (args as { recipe_id?: string } | null)?.recipe_id !== 'record-body-measurement') return;
      window.__bodyMeasurementRequests.push(args);
      return { result: { success: true, run_id: 'typed-body-measurement' } };
    };
    (window as Window & { __connectionsFixture?: typeof fixture }).__connectionsFixture = fixture;
  });
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review&yours_body_missing_reading#yours/asset/sample-body`);
  const route = page.locator('[data-recued-yours]');
  const weight = route.locator('[data-yours-reading="weight"]');
  const height = route.locator('[data-yours-reading="height"]');
  const trend = weight.locator('[data-yours-reading-trend="weight"]');
  const update = weight.getByRole('button', { name: 'Update reading', exact: true });
  const unmeasured = route.locator('[data-yours-readings-unset]');
  const toggle = unmeasured.getByText('No value yet (1)', { exact: true });
  const bodyFat = unmeasured.locator('[data-yours-reading="body_fat"]');
  await expect(weight).toContainText('65 kg');
  await expect(trend).toBeVisible();
  const picker = route.getByRole('group', { name: 'Select a reading' });
  await picker.getByRole('button', { name: /Height/ }).press('Enter');
  await expect(weight).toBeHidden();
  await page.setViewportSize(phone);
  await expect(height).toBeVisible();
  await expect(picker.getByRole('button', { name: /Height/ })).toBeFocused();
  await picker.getByRole('button', { name: /Weight/ }).press('Enter');
  await page.setViewportSize(desktop);
  await expect(weight).toBeVisible();
  await expect(bodyFat).toBeHidden();
  await toggle.press('Enter');
  await page.setViewportSize(phone);
  await expect(toggle).toBeFocused();
  await expect(bodyFat).toBeVisible();
  await page.setViewportSize(desktop);
  await expect(toggle).toBeFocused();
  await expect(bodyFat).toBeVisible();

  await update.press('Enter');
  const form = route.locator('[data-yours-editor]');
  const value = form.getByLabel('Value', { exact: true });
  await expect(form.getByLabel('Reading', { exact: true }).locator('option:checked')).toHaveText('Weight');
  await value.fill('66.2');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-11-26T17:05');
  await value.focus();
  await page.setViewportSize(phone);
  await expect(value).toBeFocused();
  await expect(value).toHaveValue('66.2');
  await form.getByRole('button', { name: 'Save reading', exact: true }).press('Enter');
  await expect(update).toBeFocused();
  await page.setViewportSize(desktop);
  await expect(update).toBeFocused();
  await expect(weight).toContainText('65 kg');
  expect(await page.evaluate(() => window.__bodyMeasurementRequests)).toEqual([{
    recipe_id: 'record-body-measurement', trigger_source: 'manual', config: { asset_id: 'sample-body', weight: 66.2, day: '2026-11-26' },
  }]);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  // A later summary refresh supplies the new current reading.
  await page.evaluate(() => window.__assetReportReading('sample-body', 'weight', 66.2, 'kg', new Date(2026, 10, 26, 17, 5).getTime()));
  await route.getByRole('button', { name: 'Refresh', exact: true }).press('Enter');
  await expect(weight).toContainText('66.2 kg');
  await expect(height).toContainText('169 cm');
  await expect(trend).toBeVisible();
  await expect(bodyFat).toBeVisible();
});

test('Apple Health setup copies its Shortcut values and shows the token only while that form is open', async ({ page, browserName }) => {
  const desktop = { width: 1280, height: 620 };
  const address = 'https://body-fixture.example.test/recued/webhooks/fixture-apple-health/receive';
  await page.addInitScript(({ address }) => {
    const state: Window['__appleHealthSetup'] = { writes: [], clipboard: [] };
    window.__appleHealthSetup = state;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { state.clipboard.push(text); } },
    });
    let created = false;
    let confirmed = false;
    let enabled = false;
    const ingress = () => ({
      ingress_id: 'fixture-apple-health', profile_id: 'generic.static-header-token.v1',
      display_name: 'Apple Health on my iPhone', created_at: 1, endpoint_url: address,
      intake_state: enabled ? 'enabled' : 'draft',
      readiness: { credentials_complete: !!state.token, registration_complete: confirmed, blockers: [] },
      health: { last_delivery_at: null },
    });
    const fixture = async (method: string, args: unknown) => {
      if (method === 'packs.list') return { result: { packs: [] } };
      if (method === 'webhook.ingress.list') return { result: { ingresses: created ? [ingress()] : [] } };
      if (method === 'webhook.ingress.get') return { result: { ingress: created ? ingress() : null } };
      switch (method) {
        case 'webhook.ingress.create': created = true; break;
        case 'webhook.ingress.credentials.write':
          state.token = (args as { credentials: { header_token: string } }).credentials.header_token;
          break;
        case 'webhook.ingress.manual.confirm': confirmed = true; break;
        case 'webhook.ingress.enable': enabled = true; break;
        default: return;
      }
      state.writes.push(method);
      return { result: { ingress: ingress() } };
    };
    (window as Window & { __connectionsFixture?: typeof fixture }).__connectionsFixture = fixture;
  }, { address });
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review#yours/asset/sample-body`);
  const route = page.locator('[data-recued-yours]');
  const opener = route.getByRole('button', { name: 'Connect Apple Health', exact: true });
  const form = route.locator('[data-yours-apple-health]');
  const token = form.locator('[data-yours-apple-health-token] code');
  const copyToken = form.getByRole('button', { name: 'Copy the token', exact: true });
  const done = form.getByRole('button', { name: 'Done', exact: true });
  await opener.press('Enter');
  await form.getByRole('button', { name: 'Make the webhook', exact: true }).press('Enter');
  await expect(done).toBeEnabled();
  const issued = await page.evaluate(() => window.__appleHealthSetup.token);
  expect(issued).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  // The token paints hidden until Show (shell/secret-on-screen.ts); Copy below works while hidden.
  await expect(token).toHaveText(SECRET_MASK);
  expect(await form.evaluate((node, value) => node.innerHTML.includes(value), issued!)).toBe(false);
  await expect(form.getByRole('link', { name: 'Install Body signals from Apple Health', exact: true })).toHaveAttribute('href', '#packs/body-signals-apple-health');

  await copyToken.focus();
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(copyToken).toBeFocused();
    await expect(token).toHaveText(SECRET_MASK);
  }
  await copyToken.press('Enter');
  for (const name of ['Copy the Address', 'Copy the Header name', 'Copy the body_id']) {
    await form.getByRole('button', { name, exact: true }).press('Enter');
  }
  await expect.poll(() => page.evaluate(() => window.__appleHealthSetup.clipboard))
    .toEqual([issued, address, 'X-Recued-Token', 'sample-body']);
  await form.getByRole('button', { name: 'Show the token', exact: true }).press('Enter');
  await expect(token).toHaveText(issued!);
  await expect(form.getByRole('button', { name: 'Hide the token', exact: true })).toBeFocused();
  await form.getByRole('button', { name: 'Hide the token', exact: true }).press('Enter');
  await expect(token).toHaveText(SECRET_MASK);
  await expect(form.getByRole('button', { name: 'Show the token', exact: true })).toBeFocused();
  await done.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await expect(form).toHaveAttribute('data-yours-apple-health', 'open');
  await expect(token).toHaveCount(0);
  await expect(form.getByText(issued!, { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 560 });
  await form.getByRole('button', { name: 'Copy the Header name', exact: true }).focus();
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  const copyBodyId = form.getByRole('button', { name: 'Copy the body_id', exact: true });
  await expect(copyBodyId).toBeFocused();
  await expect.poll(() => copyBodyId.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(node.ownerDocument.elementFromPoint(x + width / 2, y + height / 2));
  })).toBe(true);
  await form.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
  await expect(opener).toBeFocused();
  expect(await page.evaluate(() => window.__appleHealthSetup.writes)).toEqual([
    'webhook.ingress.create', 'webhook.ingress.credentials.write', 'webhook.ingress.manual.confirm', 'webhook.ingress.enable',
  ]);
});

test('Apple Health at home shows its address, its Copy and what it means one under the other', async ({ page }) => {
  // D-201 Slice 10CC: the wide form lays each value out as a grid, the narrow one as a wrapping row. The note lay on
  // top of the address in one, and squeezed it to a letter a line in the other.
  const address = 'http://192.168.1.20:7777/v1/webhooks/fixtureAppleHealthAtHome0123456789';
  await page.addInitScript(({ address }) => {
    const ingress = {
      ingress_id: 'fixture-apple-health', profile_id: 'generic.static-header-token.v1', display_name: 'Apple Health on my iPhone', created_at: 1,
      endpoint_url: null, intake_state: 'enabled', health: { last_delivery_at: null },
      own_network: { addresses: [{ url: address, kind: 'network' }], confirmed_url: address, blockers: [] },
      readiness: { credentials_complete: true, registration_complete: true, registration_endpoint_matches: true, blockers: [], public_blockers: ['public_url_unavailable'] },
    };
    const fixture = async (method: string) => method === 'packs.list' ? { result: { packs: [] } }
      : method === 'webhook.ingress.list' ? { result: { ingresses: [ingress] } } : undefined;
    (window as Window & { __connectionsFixture?: typeof fixture }).__connectionsFixture = fixture;
  }, { address });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_body_review#yours/asset/sample-body`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Connect Apple Health', exact: true }).click();
  const value = route.locator('[data-yours-apple-health-value="address"]');
  const code = value.getByText(address, { exact: true });
  const note = value.locator('[data-yours-apple-health-reach="home"]');
  await expect(note).toContainText('while your iPhone is on your home network');
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const [shown, copy, words] = await Promise.all([code, value.getByRole('button', { name: 'Copy the Address', exact: true }), note]
      .map(async part => (await part.boundingBox())!));
    expect(shown!.width, `the address at ${String(width)}`).toBeGreaterThan(200);
    expect(words!.width, `the note at ${String(width)}`).toBeGreaterThan(200);
    expect(words!.y, `the note is under both at ${String(width)}`).toBeGreaterThanOrEqual(Math.max(shown!.y + shown!.height, copy!.y + copy!.height));
  }
});

test('Manual reading requires an actual value and changes only the selected fact', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Reading', { exact: true })).toBeFocused();
  await expect(form.getByLabel('Reading', { exact: true }).locator('option:checked')).toHaveText('Odometer');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('km');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveJSProperty('readOnly', true);
  await expect(form.locator('[data-yours-observation-previous]')).toContainText('Last recorded: 9000 km');
  await expect(form.getByText('Your entry takes priority over automatic updates to this field.', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Save reading', exact: true }).click();
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await form.getByLabel('Value', { exact: true }).fill('0');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-19T12:00');
  expect(await route.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  const asOf = await page.evaluate(() => new Date('2026-10-19T12:00').getTime());
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ action: 'asset.observation.record', request_id: expect.any(String), id: 'passport',
    expected: { group: 'readings', field: 'odometer', exists: true, value: { value: 9000, unit: 'km' } },
    patch: { readings: { odometer: { value: 0, unit: 'km', as_of: asOf, evidence: [] } } } }]);
  await expect(route.locator('[data-yours-reading="pressure"]')).toContainText('2 bar');
  await expect(route.locator('[data-yours-reading="battery"]')).toContainText('Unknown');
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('Observation drafts keep values units and times separate for each reading', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-reading="battery"]').getByRole('button', { name: 'Update reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const picker = form.getByLabel('Reading', { exact: true });
  await expect(picker).toHaveValue('battery'); await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('');
  await form.getByLabel('Value', { exact: true }).fill('20'); await form.getByLabel('Unit', { exact: true }).fill('%');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-16T09:15');
  await picker.selectOption('pressure');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('bar');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveJSProperty('readOnly', true);
  await form.getByLabel('Value', { exact: true }).fill('2.75'); await picker.selectOption('battery');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('20');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('%');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveJSProperty('readOnly', false);
  await expect(form.getByLabel('Observed at', { exact: true })).toHaveValue('2026-10-16T09:15');
  const asOf = await page.evaluate(() => new Date('2026-10-16T09:15').getTime());
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ action: 'asset.observation.record', request_id: expect.any(String), id: 'passport',
    patch: { readings: { battery: { value: 20, unit: '%', as_of: asOf, evidence: [] } } } }]);
  await expect(route.locator('[data-yours-reading="pressure"]')).toContainText('2 bar');
  await expect(route.locator('[data-yours-reading="odometer"]')).toContainText('9000 km');
});

test('Manual reading adds a new typed field that can immediately be used by a rule', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Reading', { exact: true }).selectOption({ label: 'New reading…' });
  await form.getByLabel('Field name', { exact: true }).fill('temperature');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('');
  await form.getByLabel('Value', { exact: true }).fill('-5.25'); await form.getByLabel('Unit', { exact: true }).fill('°C');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-17T12:00');
  const asOf = await page.evaluate(() => new Date('2026-10-17T12:00').getTime());
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ action: 'asset.observation.record', request_id: expect.any(String), id: 'passport',
    expected: { field: 'temperature', exists: false, value: null },
    patch: { readings: { temperature: { value: -5.25, unit: '°C', as_of: asOf, evidence: [] } } } }]);
  await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  await form.getByLabel('When', { exact: true }).selectOption('objective');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('temperature');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('°C');
  await expect(form.getByLabel('Asset reading', { exact: true }).locator('option:checked')).toHaveText('Temperature · -5.25 °C');
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
});

test('Manual condition requires an explicit state and can later record a confirmed clear', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record condition', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await expect(form.getByLabel('Condition', { exact: true })).toHaveValue('damage');
  await expect(form.getByLabel('What you observed', { exact: true })).toHaveValue('');
  await expect(form.locator('[data-yours-observation-previous]')).toContainText('Unknown is not clear.');
  await form.getByRole('button', { name: 'Save condition', exact: true }).click();
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await form.getByLabel('What you observed', { exact: true }).selectOption('possible');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-17T12:00');
  const asOf = await page.evaluate(() => new Date('2026-10-17T12:00').getTime());
  await form.getByRole('button', { name: 'Save condition', exact: true }).click(); await expect(form).toHaveCount(0);
  const card = route.locator('[data-yours-condition="damage"]'); await expect(card).toContainText(/Present · conditional.*Entered by you/su);
  await card.getByRole('button', { name: 'Update condition', exact: true }).click();
  await expect(form.getByLabel('What you observed', { exact: true })).toHaveValue('');
  await form.getByLabel('What you observed', { exact: true }).selectOption('clear');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-17T12:05');
  await form.getByRole('button', { name: 'Save condition', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(card).toContainText(/Clear · confirmed.*Entered by you/su);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
    { action: 'asset.observation.record', request_id: expect.any(String), id: 'passport', patch: { observations: { damage: { active: true, certainty: 'conditional', as_of: asOf, evidence: [], source: 'owner' } } } },
    { action: 'asset.observation.record', request_id: expect.any(String), id: 'passport', patch: { observations: { damage: { active: false, certainty: 'confirmed', as_of: asOf + 300_000, evidence: [], source: 'owner' } } } },
  ]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('Manual condition adds a field without replacing a part relationship or inherited facts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=parts#yours/asset/boiler`);
  const route = page.locator('[data-recued-yours]');
  const recordCondition = route.getByRole('button', { name: 'Record condition', exact: true });
  await expect(recordCondition).toBeInViewport({ ratio: 1 });
  await recordCondition.click();
  const form = route.locator('[data-yours-editor]');
  const name = form.getByLabel('Field name', { exact: true });
  const state = form.getByLabel('What you observed', { exact: true });
  const observedAt = form.getByLabel('Observed at', { exact: true });
  const save = form.getByRole('button', { name: 'Save condition', exact: true });
  for (const control of [name, state, observedAt, save, form.getByRole('button', { name: 'Cancel', exact: true })]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  await name.fill('Heating fault');
  await state.selectOption('present');
  await observedAt.fill('2026-10-17T12:00');
  const asOf = await page.evaluate(() => new Date('2026-10-17T12:00').getTime());
  await save.click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ action: 'asset.observation.record', request_id: expect.any(String), id: 'boiler',
    patch: { observations: { heating_fault: { active: true, certainty: 'confirmed', as_of: asOf, evidence: [], source: 'owner' } } } }]);
  await expect(route.getByRole('link', { name: 'Belongs to House', exact: true })).toBeVisible();
  await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  await expect(form.getByLabel('When', { exact: true })).toHaveValue('condition');
  await expect(form.getByLabel('Asset condition', { exact: true }).locator('option:checked')).toHaveText('Heating fault · Active');
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
});

test('Manual reading uses a saved rule unit when the current value is still unknown', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('objective');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery');
  await form.getByLabel('Reading unit', { exact: true }).fill('%'); await form.getByLabel('Target', { exact: true }).fill('20');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await assetSection(route, 'Overview'); await route.locator('[data-yours-reading="battery"]').getByRole('button', { name: 'Update reading', exact: true }).click();
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('%');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveJSProperty('readOnly', true);
  await expect(form.locator('[data-yours-observation-unit]')).toHaveText('Unit from this asset’s rule.');
  await form.getByLabel('Value', { exact: true }).fill('15');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ action: 'asset.observation.record', request_id: expect.any(String), patch: { readings: { battery: { value: 15, unit: '%' } } } }]);
});

test('Manual reading rejects duplicate and reserved new field names without writing', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Reading', { exact: true }).selectOption({ label: 'New reading…' });
  await form.getByLabel('Field name', { exact: true }).fill('pressure');
  await form.getByLabel('Value', { exact: true }).fill('3'); await form.getByLabel('Unit', { exact: true }).fill('bar');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('That field already exists. Choose it from the list.');
  await form.getByLabel('Field name', { exact: true }).fill('constructor');
  await form.getByRole('button', { name: 'Save reading', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('Use another short name in Latin letters, such as gas pressure.');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
});

test('Observation times reject future values and preserve the complete draft through a failed write', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_fail_once=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Value', { exact: true }).fill('9500');
  await form.getByLabel('Observed at', { exact: true }).fill('2100-01-01T12:00');
  const save = form.getByRole('button', { name: 'Save reading', exact: true }); await save.click();
  await expect(route.getByRole('alert')).toHaveText('Choose an observation time that has already happened.');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-19T12:00'); await save.focus(); await page.keyboard.press('Enter');
  await expect(route.getByRole('alert')).toContainText('unavailable'); await expect(save).toBeFocused();
  await expect(form.getByLabel('Reading', { exact: true })).toHaveValue('odometer');
  await expect(form.getByLabel('Value', { exact: true })).toHaveValue('9500');
  await expect(form.getByLabel('Unit', { exact: true })).toHaveValue('km');
  await expect(form.getByLabel('Observed at', { exact: true })).toHaveValue('2026-10-19T12:00');
  await page.keyboard.press('Enter'); await expect(form).toHaveCount(0);
  const writes = await page.evaluate(() => window.__assetFactWrites); expect(writes).toHaveLength(2); expect(writes[1]).toEqual(writes[0]);
  await expect(route.locator('[data-yours-reading="odometer"]')).toContainText('9500 km');
});

test('A stale Clear waits for a later observation and confirmation against the latest fault', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_observation_race=conflict#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Record condition', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  const time = form.getByLabel('Observed at', { exact: true });
  await form.getByLabel('What you observed').selectOption('clear');
  await time.fill('2026-10-15T08:00');
  const save = form.getByRole('button', { name: 'Save condition', exact: true });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(form.getByRole('status')).toContainText('Present');
  await expect(time).toHaveValue('2026-10-15T08:00');
  await time.fill('2026-10-19T14:00');
  await form.getByRole('button', { name: 'Review change' }).click();
  expect(await page.evaluate(() => window.__assetFactWrites)).toHaveLength(1);
  await form.getByRole('button', { name: 'Confirm condition' }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
    { expected: { value: null } }, { expected: { value: { active: true } }, patch: { observations: { damage: { active: false } } } },
  ]);
});

test('Checking a lost observation reply keeps the later fault without another write', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_observation_race=saved#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Record condition', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('What you observed').selectOption('clear');
  await form.getByLabel('Observed at', { exact: true }).fill('2026-10-15T08:00');
  await form.getByRole('button', { name: 'Save condition' }).click();
  await form.getByRole('button', { name: 'Check saved entry' }).click();
  await expect(form).toHaveCount(0);
  await expect(route.locator('[data-yours-condition="damage"]')).toContainText('Present');
  expect(await page.evaluate(() => window.__assetFactWrites)).toHaveLength(1);
});

test.describe('Observation times around daylight saving changes', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('Observation times retain the captured instant during a clock rollback', async ({ page }) => {
    const instant = new Date('2026-11-01T06:30:10Z'); await page.clock.setFixedTime(instant);
    await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
    const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
    const form = route.locator('[data-yours-editor]'); await expect(form.getByLabel('Observed at', { exact: true })).toHaveValue('2026-11-01T01:30:10');
    await form.getByLabel('Value', { exact: true }).fill('9500');
    await form.getByRole('button', { name: 'Save reading', exact: true }).click(); await expect(form).toHaveCount(0);
    expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([{ patch: { readings: { odometer: { as_of: instant.getTime() } } } }]);
  });
  test('Editing the repeated hour needs a choice and keeps that choice with its field', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-01T06:30:10Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
    const route = page.locator('[data-recued-yours]');
    await route.getByRole('button', { name: 'Record reading', exact: true }).click();
    const form = route.locator('[data-yours-editor]');
    await form.getByLabel('Value', { exact: true }).fill('9750');
    await form.getByLabel('Observed at', { exact: true }).fill('2026-11-01T01:15');
    const save = form.getByRole('button', { name: 'Save reading' });
    await expect(save).toBeDisabled();
    await form.getByRole('radio', { name: /Second/ }).check();
    const picker = form.getByLabel('Reading', { exact: true });
    await picker.selectOption('battery'); await picker.selectOption('odometer');
    await expect(form.getByRole('radio', { name: /Second/ })).toBeChecked();
    await save.click(); await expect(form).toHaveCount(0);
    expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
      { patch: { readings: { odometer: { as_of: Date.parse('2026-11-01T06:15:00Z') } } } },
    ]);
  });
  test('Observation times reject an edited wall time that never occurred', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-01T06:30:10Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
    const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Record reading', exact: true }).click();
    const form = route.locator('[data-yours-editor]'); await form.getByLabel('Value', { exact: true }).fill('9500');
    await form.getByLabel('Observed at', { exact: true }).fill('2026-03-08T02:30');
    await form.getByRole('button', { name: 'Save reading', exact: true }).click();
    await expect(route.getByRole('alert')).toHaveText('Enter a valid observation time in this device’s time zone.');
    expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  });
});

test('Unknown reading units stay separate from known readings and retain their own draft', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('objective');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('km');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('');
  await form.getByLabel('Target', { exact: true }).fill('20'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
  await form.getByLabel('Reading unit', { exact: true }).fill('%');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('odometer');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('km');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveJSProperty('readOnly', true);
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('%');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: { when: { field: 'battery', unit: '%' } } }]);
});

test('Schedule proposals expose only schedule edits and retain the original rule', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="schedule-review"]').click();
  const card = route.locator('article').filter({ has: page.getByRole('heading', { name: 'Review renewal reminders', exact: true }) });
  await card.getByRole('button', { name: 'Review change', exact: true }).click(); const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Remind before (for example 6 months, 1 week)', { exact: true })).toBeFocused();
  for (const name of ['Title', 'When', 'Asset date', 'Consequence', 'After the due day', 'Creates', 'Notify']) await expect(form.getByLabel(name, { exact: true })).toBeDisabled();
  await form.getByLabel('Remind before (for example 6 months, 1 week)', { exact: true }).fill('3 weeks');
  await form.getByLabel('On the day', { exact: true }).uncheck();
  await form.getByRole('button', { name: 'Save proposal', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([{ action: 'proposal.edit', id: 'schedule-review',
    payload: { asset_id: 'passport', rule_id: 'renew', schedule: { before: [{ amount: 3, unit: 'weeks' }], on_day: false } } }]);
  await route.getByRole('link', { name: 'Assets', exact: true }).click();
  await assetRowButton(route, 'passport').click();
  await openPreviewAsset(route).click();
  await assetSection(route, 'Rules'); await route.locator('article').filter({ has: page.getByRole('heading', { name: 'Renew', exact: true }) }).getByRole('button', { name: 'Edit rule', exact: true }).click();
  await expect(form.getByLabel('Title', { exact: true })).toHaveValue('Renew');
  await expect(form.getByLabel('Remind before (for example 6 months, 1 week)', { exact: true })).toHaveValue('6 months, 3 months, 1 month');
});

test('Schedule proposals with a missing rule stay on the proposal and explain the stale target', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_missing_rule#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="schedule-review"]').click();
  await route.locator('article').filter({ has: page.getByRole('heading', { name: 'Review renewal reminders', exact: true }) }).getByRole('button', { name: 'Review change', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('Rule not found. Refresh this proposal.');
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
});

test('Returning from a class rule keeps protection for the unsaved class draft', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets/classes`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Create class', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Name', { exact: true }).fill('Membership draft');
  await form.getByRole('button', { name: 'Add date field', exact: true }).click(); await form.getByLabel('Date field name', { exact: true }).fill('Expires on');
  await form.getByRole('button', { name: 'Add preset rule', exact: true }).click();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Membership draft');
  const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
  await page.evaluate(() => { location.hash = '#settings'; });
  await expect.poll(() => dialogs).toEqual(['Discard these unsaved Yours changes?']);
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Membership draft');
});

test('Asset date rules choose named facts and keep an unknown date unknown', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Asset date', { exact: true })).toContainText('Issued on · Unknown');
  await expect(form.getByLabel('Target', { exact: true })).toBeHidden();
  await expect(form.getByLabel('Interval amount', { exact: true })).toBeHidden();
  await expect(form.getByLabel('Observation certainty', { exact: true })).toBeHidden();
  await expect(form.locator('[data-yours-rule-more]')).not.toHaveAttribute('open');
  await form.getByLabel('Title', { exact: true }).fill('Check issue date');
  await form.getByLabel('Asset date', { exact: true }).selectOption('issued_on');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toHaveText('The date is unknown. No deadline has been assumed.');
  expect(await route.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Check issue date', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', asset_id: 'passport',
    rule: { title: 'Check issue date', when: { kind: 'expiry', field: 'issued_on' }, enabled: true, pinned: true,
      reaction: { notify: true, occurrence: 'action', emit: false }, schedule: { before: [{ amount: 1, unit: 'months' }], on_day: true } } }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('Interval rules save the chosen last-done fact without supplying a missing date', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('interval');
  await form.getByLabel('Asset date', { exact: true }).selectOption('last_serviced_on');
  await form.getByLabel('Interval amount', { exact: true }).fill('3'); await form.getByLabel('Interval unit', { exact: true }).selectOption('weeks');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: {
    when: { kind: 'interval', field: 'last_serviced_on', every: { amount: 3, unit: 'weeks' } } } }]);
  await route.getByRole('link', { name: 'Last serviced on · Unknown', exact: true }).click();
  await expect(route.locator('[data-yours-fact="dates.last_serviced_on"]:text-is("Unknown")')).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('Date rules keep an explicit earlier deadline in the advanced options', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.locator('[data-yours-rule-more]>summary').click();
  await form.getByLabel('Date offset before its field (blank for the field date)', { exact: true }).fill('2');
  await form.getByLabel('Date offset unit', { exact: true }).selectOption('weeks');
  page.once('dialog', dialog => dialog.accept());
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.edit', changes: {
    when: { kind: 'expiry', field: 'expires_on', offset: { amount: 2, unit: 'weeks' } } } }]);
  await route.getByRole('button', { name: 'Edit rule', exact: true }).click();
  await form.locator('[data-yours-rule-more]>summary').click();
  await expect(form.getByLabel('Date offset before its field (blank for the field date)', { exact: true })).toHaveValue('2');
  await expect(form.getByLabel('Date offset unit', { exact: true })).toHaveValue('weeks');
});

test('Rule kinds retain draft values and ignore invalid controls from inactive kinds', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const when = form.getByLabel('When', { exact: true });
  await when.selectOption('interval'); await form.getByLabel('Asset date', { exact: true }).selectOption('last_serviced_on');
  await form.getByLabel('Interval amount', { exact: true }).fill('-2');
  await when.selectOption('objective'); await form.getByLabel('Target', { exact: true }).fill('24000');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery'); await form.getByLabel('Reading unit', { exact: true }).fill('%');
  await when.selectOption('condition'); await form.getByLabel('Observation certainty', { exact: true }).selectOption('conditional');
  await when.selectOption('objective'); await expect(form.getByLabel('Target', { exact: true })).toHaveValue('24000');
  await expect(form.getByLabel('Asset reading', { exact: true })).toHaveValue('battery'); await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('%');
  await when.selectOption('interval'); await expect(form.getByLabel('Interval amount', { exact: true })).toHaveValue('-2');
  await expect(form.getByLabel('Asset date', { exact: true })).toHaveValue('last_serviced_on');
  await when.selectOption('expiry'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: { when: { kind: 'expiry', field: 'last_serviced_on' } } }]);
  expect(await page.evaluate(() => window.__assetRuleWrites[0])).not.toHaveProperty('rule.when.every');
});

test('Desktop asset rule keeps its live preview and draft through resizing and a refused save', async ({ page }) => {
  const desktop = { width: 1440, height: 800 };
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_fail_rule_once#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  const add = route.getByRole('button', { name: 'Add rule', exact: true });
  await add.click();
  const form = route.locator('[data-yours-editor]');
  const title = form.getByLabel('Title', { exact: true });
  const when = form.getByLabel('When', { exact: true });
  const target = form.getByLabel('Target', { exact: true });
  const before = form.getByLabel(/^Remind before/);
  const creates = form.getByLabel('Creates', { exact: true });
  const preview = form.locator('[data-yours-rule-preview]');
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  const writes = () => page.evaluate(() => window.__assetRuleWrites);

  await expect(title).toBeFocused();
  await expect(preview).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.setViewportSize(desktop);
  await title.fill('Service by mileage');
  await when.selectOption('objective');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('odometer');
  await target.fill('12000');
  await before.fill('2 weeks, 3 days');
  await form.getByLabel('On the day', { exact: true }).uncheck();
  await creates.selectOption('notice');
  await form.getByLabel('Notify', { exact: true }).uncheck();
  await when.selectOption('interval');
  await expect(target).toBeDisabled();
  await when.selectOption('objective');
  await expect(target).toHaveValue('12000');
  const reviewed = 'As odometer rises toward 12000 km. Create a notice. Notifications off.';
  await expect(preview).toHaveText(reviewed);

  await title.focus();
  await title.evaluate(node => (node as HTMLInputElement).setSelectionRange(7, 7));
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(title).toBeFocused();
    expect(await title.evaluate(node => (node as HTMLInputElement).selectionStart)).toBe(7);
    await expect(when).toHaveValue('objective');
    await expect(form.getByLabel('Asset reading', { exact: true })).toHaveValue('odometer');
    await expect(target).toHaveValue('12000');
    await expect(before).toHaveValue('2 weeks, 3 days');
    await expect(creates).toHaveValue('notice');
    await expect(preview).toHaveText(reviewed);
  }
  await form.getByText('More rule options', { exact: true }).click();
  const lead = form.getByLabel('Trend lead in days', { exact: true });
  await lead.fill('11');
  await expect(preview).toBeInViewport({ ratio: 1 });
  expect(await writes()).toEqual([]);

  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.change'));
  await save.press('Enter');
  await expect(save).toBeDisabled();
  await expect(cancel).toBeDisabled();
  await expect(preview).toHaveText(reviewed);
  await expect.poll(async () => (await writes()).length).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
  await expect(form.getByRole('alert')).toHaveText('The rule was not saved. Try again.');
  await expect(save).toBeFocused();
  await expect(save).toBeEnabled();
  await expect(lead).toHaveValue('11');
  await expect(preview).toHaveText(reviewed);

  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.change'));
  await save.press('Enter');
  await expect.poll(async () => (await writes()).length).toBe(2);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
  await expect(form).toHaveCount(0);
  await expect(add).toBeFocused();
  await expect(route.getByRole('heading', { name: 'Service by mileage', exact: true })).toBeVisible();
  const attempted = await writes();
  expect(attempted).toHaveLength(2);
  expect(attempted[1]).toEqual(attempted[0]);
  expect(attempted[1]).toMatchObject({ action: 'rule.save', asset_id: 'passport', confirm_floor_mute: false, rule: {
    title: 'Service by mileage', when: { kind: 'objective', field: 'odometer', target: 12000, unit: 'km', direction: 'rising', lead_days: 11 },
    reaction: { occurrence: 'notice', notify: false }, schedule: { before: [{ amount: 2, unit: 'weeks' }, { amount: 3, unit: 'days' }], on_day: false },
  } });
});

test('Desktop asset rule keeps keyboard focus clear of a long preview', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await form.getByLabel('When', { exact: true }).selectOption('objective');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery');
  await form.getByLabel('Reading unit', { exact: true }).fill('measured percentage of remaining battery inventory for the owner');
  await form.getByLabel('Target', { exact: true }).fill('22');
  await form.getByLabel(/^Remind before/).fill(Array.from({ length: 24 }, (_, index) => `${2000 + index} months`).join(', '));
  await form.getByText('More rule options', { exact: true }).click();
  await form.getByLabel('Repeat unit', { exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  const repeat = form.getByLabel('Repeat after (blank for none)', { exact: true });
  await expect(repeat).toBeFocused();
  await expect.poll(() => repeat.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
  })).toBe(true);
  await expect(form.locator('[data-yours-rule-preview]')).toBeInViewport({ ratio: 1 });
});

test('Reading rules require a target and use the actual reading unit, including a zero target', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('objective');
  await expect(form.getByLabel('Asset reading', { exact: true })).toContainText('Odometer · 9000 km');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveValue('km');
  await expect(form.getByLabel('Reading unit', { exact: true })).toHaveJSProperty('readOnly', true);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
  await form.getByLabel('Target', { exact: true }).fill('0'); await form.getByLabel('Direction', { exact: true }).selectOption('falling');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: {
    when: { kind: 'objective', field: 'odometer', target: 0, unit: 'km', direction: 'falling', mode: 'usage', lead_days: 14 } } }]);
});

test('An unknown reading can define a target without inventing a current value', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('objective');
  await form.getByLabel('Asset reading', { exact: true }).selectOption('battery');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toContainText('The reading is unknown.');
  await form.getByLabel('Reading unit', { exact: true }).fill('%'); await form.getByLabel('Target', { exact: true }).fill('20');
  await form.getByLabel('Direction', { exact: true }).selectOption('falling');
  await form.locator('[data-yours-rule-more]>summary').click(); await form.getByLabel('Usage interval (optional)', { exact: true }).fill('-1');
  await form.getByLabel('After completion', { exact: true }).selectOption('condition');
  await expect(form.getByLabel('Usage interval (optional)', { exact: true })).toBeHidden();
  await expect(form.getByLabel('Usage interval (optional)', { exact: true })).toBeDisabled();
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: {
    when: { kind: 'objective', field: 'battery', target: 20, unit: '%', direction: 'falling', mode: 'condition' } } }]);
  expect(await page.evaluate(() => window.__assetRuleWrites[0])).not.toHaveProperty('rule.when.every');
});

test('Editing a reading rule preserves its advanced settings and existing delivery behavior', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); const card = route.locator('article').filter({ has: page.getByRole('heading', { name: 'Service by distance', exact: true }) });
  await route.locator('[data-yours-select-rule="meter_service"]').click();
  await card.getByRole('button', { name: 'Edit rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await expect(form.locator('[data-yours-rule-more]')).not.toHaveAttribute('open');
  await expect(form.getByLabel('Creates', { exact: true })).toHaveValue('');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.edit', asset_id: 'passport', rule_id: 'meter_service', expected_rule: {
    id: 'meter_service', title: 'Service by distance', enabled: true, muted: true, pinned: false, consequence: 'routine', expiry_policy: 'escalate_overdue',
    verified_as_of: '2026-10-01', reaction: { notify: false, occurrence: null, emit: true }, schedule: { before: [], on_day: false },
    when: { kind: 'objective', field: 'odometer', target: 10000, unit: 'km', direction: 'rising', mode: 'usage', lead_days: 9, lead_value: 250, every: 5000 } } }]);
  expect(await page.evaluate(() => window.__assetRuleWrites[0])).toHaveProperty('changes', {});
  await expect(card).toContainText('Notifications off');
});

test('Condition rules select recorded conditions without treating unknown as active', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('When', { exact: true }).selectOption('condition');
  await expect(form.getByLabel('Asset condition', { exact: true })).toContainText('Damage · Unknown');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toContainText('No active condition has been assumed.');
  await expect(form.getByLabel('Target', { exact: true })).toBeHidden();
  await form.getByLabel('Observation certainty', { exact: true }).selectOption('conditional');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: { when: { kind: 'condition', field: 'damage', certainty: 'conditional' } } }]);
});

test('An asset without facts explains what to add and cannot save an empty selector', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=parts#yours/asset/boiler`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toHaveText('No dates on this asset yet. Add one in Edit asset before saving this kind of rule.');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await form.getByLabel('When', { exact: true }).selectOption('objective');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toHaveText('No readings on this asset yet. Use Record reading on the asset before saving this kind of rule.');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await form.getByLabel('When', { exact: true }).selectOption('condition');
  await expect(form.locator('[data-yours-rule-fact-hint]')).toHaveText('No conditions on this asset yet. Use Record condition on the asset before saving this kind of rule.');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
});

test('Invalid advanced values are revealed and notices cannot retain action repeats', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await assetSection(route, 'Rules'); await route.getByRole('button', { name: 'Add rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const more = form.locator('[data-yours-rule-more]');
  await more.locator('summary').click(); await form.getByLabel('Repeat after (blank for none)', { exact: true }).fill('0');
  await more.locator('summary').click(); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(more).toHaveAttribute('open'); await expect(form.getByLabel('Repeat after (blank for none)', { exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
  await form.getByLabel('Repeat after (blank for none)', { exact: true }).fill('2'); await more.locator('summary').click();
  await form.getByLabel('Creates', { exact: true }).selectOption('notice'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('Only an action can repeat after its date. Clear Repeat after or choose an action.');
  await expect(more).toHaveAttribute('open');
  await form.getByLabel('Repeat after (blank for none)', { exact: true }).fill(''); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.save', rule: { reaction: { occurrence: 'notice' } } }]);
  expect(await page.evaluate(() => window.__assetRuleWrites[0])).not.toHaveProperty('rule.schedule.after');
});

test('Rules verify a lost mute reply against the protected rule and keep its open task', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_lose_rule_mute#yours/asset/passport/view/rules`);
  const row = page.locator('[data-yours-rule="renew"]');
  const mute = row.getByRole('button', { name: 'Mute', exact: true });
  await expect(row).toContainText('Open task');
  page.once('dialog', dialog => dialog.dismiss());
  await mute.click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]);
  page.once('dialog', dialog => dialog.accept());
  await mute.click();
  await expect(row.getByRole('button', { name: 'Unmute', exact: true })).toBeFocused();
  await expect(row).toContainText('Open task');
  await expect(row).toContainText('Reminders muted');
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([{ action: 'rule.mute', asset_id: 'passport',
    rule_id: 'renew', muted: true, confirm_floor_mute: true, expected_revision: expect.any(String) }]);
  await row.getByRole('link', { name: 'Open in Due' }).click();
  await expect(page.locator('[data-yours-due-preview="passport-occurrence"]')).toBeVisible();
});

test('Stopping a safety clock still requires the existing explicit confirmation', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/rules`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit rule', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); await form.getByLabel('Notify', { exact: true }).uncheck();
  page.once('dialog', dialog => dialog.dismiss()); await form.getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => window.__assetRuleWrites)).toEqual([]); await expect(form).toBeVisible();
  page.once('dialog', dialog => dialog.accept()); await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'rule.edit', confirm_floor_mute: true, rule_id: 'renew',
    changes: { reaction: { notify: false } }, expected_rule: { schedule: { after: { amount: 1, unit: 'months' } } } }]);
});

test('Editing a proposed asset rule saves its draft without enabling or applying it', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="rule-review"]').click();
  const card = route.locator('article').filter({ has: page.getByRole('heading', { name: 'Review issue-date check', exact: true }) });
  await card.getByRole('button', { name: 'Review change', exact: true }).click(); const form = route.locator('[data-yours-editor]');
  await expect(form.getByLabel('Asset date', { exact: true })).toHaveValue('issued_on');
  await form.locator('[data-yours-rule-more]>summary').click();
  await expect(form.getByLabel('Enabled', { exact: true })).toBeDisabled();
  await form.getByLabel('Remind before (for example 6 months, 1 week)', { exact: true }).fill('2 weeks');
  await form.getByRole('button', { name: 'Save proposal', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetRuleWrites)).toMatchObject([{ action: 'proposal.edit', id: 'rule-review', payload: {
    asset_id: 'passport', rule: { id: 'issue_check', enabled: false, pinned: false, when: { kind: 'expiry', field: 'issued_on' }, schedule: { before: [{ amount: 2, unit: 'weeks' }], on_day: true } } } }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('An asset question opens an editable draft for the exact asset without sending', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const context = page.getByRole('group', { name: 'Selected asset', exact: true });
  await expect(page.getByRole('heading', { name: 'Ask about this asset', exact: true })).toBeVisible();
  await expect(page.locator('[data-recued-chat-route-activation]')).toHaveCount(0);
  await expect(context.getByRole('link', { name: 'Kitchen boiler', exact: true })).toHaveAttribute('href', '#yours/asset/boiler-current');
  await expect(page.getByRole('textbox', { name: 'Message to Recued', exact: true })).toHaveValue('What should I know about this asset?');
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.session.create'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Asset questions send references through ordinary Chat and show a readable history entry', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready&connection=source-answer#yours/asset/passport`);
  await captureAssetChatCalls(page);
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const context = page.getByRole('group', { name: 'Selected asset', exact: true }); await expect(context).toContainText('1 linked file');
  await page.getByRole('textbox', { name: 'Message to Recued', exact: true }).fill('What does the saved evidence say?');
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').length)).toBe(1);
  const args = await page.evaluate(() => window.__assetChatCalls.find(call => call.method === 'chat.send')!.args);
  expect(args.message).toContain('"asset":{"kind":"asset","id":"passport"}');
  expect(args.message).toContain('"file_ref":"file:received:receipt"');
  expect(args.message).not.toContain('Ana’s passport'); expect(args.attachments).toBeUndefined();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.attachments.preview'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.read'))).toBe(0);
  await expect(context).toHaveCount(0);
  await page.locator('[data-recued-chat-route-new-session]').click(); await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-row]').first().click();
  const question = page.locator('[data-chat-asset-question]');
  await expect(question.getByRole('link', { name: 'Open selected asset', exact: true })).toHaveAttribute('href', '#yours/asset/passport');
  await expect(question).toContainText('What does the saved evidence say?'); await expect(question.locator('pre')).toBeHidden();
});

test('Removing asset context keeps the question and sends an ordinary message', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations&connection=source-answer#yours/asset/boiler-current`); await captureAssetChatCalls(page);
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Message to Recued', exact: true }); await input.fill('A different question.');
  await page.getByRole('button', { name: 'Remove asset context', exact: true }).click(); await expect(input).toHaveValue('A different question.');
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toHaveCount(0);
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => page.evaluate(() => window.__assetChatCalls.find(call => call.method === 'chat.send')?.args.message)).toBe('A different question.');
});

test('Withdrawing an asset question restores editable context and preserves a context-only draft', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready&yours_asset_queue=1&connection=source-answer#yours/asset/passport`);
  await captureAssetChatCalls(page); await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Message to Recued', exact: true });
  await input.fill('What needs maintenance?'); await page.locator('[data-recued-chat-route-send]').click();
  const queue = page.getByRole('region', { name: 'Conversation queue', exact: true });
  await expect(queue).toContainText('Queued: What needs maintenance?');
  await queue.getByRole('button', { name: 'Withdraw to edit', exact: true }).click();
  const context = page.getByRole('group', { name: 'Selected asset', exact: true });
  await expect(input).toHaveValue('What needs maintenance?'); await expect(context).toContainText('1 linked file');
  await expect(queue).not.toContainText('work.read');
  await expect(context.getByRole('link')).toHaveAttribute('href', '#yours/asset/passport');
  await input.fill(''); await queue.getByRole('button', { name: 'Restore withdrawn draft', exact: true }).click();
  await expect(queue).toContainText('Send or clear your current draft'); await expect(input).toHaveValue('');
  await expect(context).toBeVisible();
  await input.fill('Check the warranty instead.'); await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').length)).toBe(2);
  const sent = await page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').map(call => call.args));
  expect(sent[1]!.message).toContain('Check the warranty instead.'); expect(sent[1]!.message).toContain('"file_ref":"file:received:receipt"');
  expect(String(sent[1]!.message).match(/recued\.asset_question/g)).toHaveLength(1);
  expect(sent[1]!.submission_id).not.toBe(sent[0]!.submission_id);
});

test('The supplied asset context stays expanded across Chat renders', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&connection=source-answer#yours/asset/passport`);
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  await page.locator('[data-recued-chat-route-send]').click();
  await page.locator('[data-recued-chat-route-new-session]').click(); await openChatHistory(page);
  await page.locator('[data-recued-chat-route-session-row]').first().click();
  const details = page.locator('[data-chat-asset-question] details'); await details.locator('summary').click();
  await expect(details).toHaveJSProperty('open', true);
  await page.locator('[data-recued-chat-route-input]').fill('A follow-up');
  await page.locator('[data-recued-chat-route-send]').click();
  await expect(page.locator('[data-chat-asset-question] details').first()).toHaveJSProperty('open', true);
});

test('A failed asset question retains its context and retries the same submission', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations&connection=source-answer&chat=session&chat_send_response=fail-once#yours/asset/boiler-current`);
  await captureAssetChatCalls(page); await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Message to Recued', exact: true }); await input.fill('What needs maintenance?');
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').length)).toBe(1);
  await expect(page.locator('[data-recued-chat-route-send]')).toBeEnabled();
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toBeVisible(); await expect(input).toHaveValue('What needs maintenance?');
  await page.locator('[data-recued-chat-route-send]').click();
  await expect.poll(() => page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').length)).toBe(2);
  const sent = await page.evaluate(() => window.__assetChatCalls.filter(call => call.method === 'chat.send').map(call => call.args));
  expect(sent[1]!.submission_id).toBe(sent[0]!.submission_id); expect(sent[1]!.message).toBe(sent[0]!.message);
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toHaveCount(0);
});

test('Asset context stays with its parked draft and context-only drafts can be discarded', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations&chat=session#yours/asset/boiler-current`);
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  const input = page.getByRole('textbox', { name: 'Message to Recued', exact: true }); await input.fill('My boiler question');
  await openChatHistory(page); await page.locator('[data-recued-chat-route-session-row="chat_1"]').click();
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toHaveCount(0); await expect(input).toHaveValue('');
  await page.locator('[data-recued-chat-route-new-session]').click(); await expect(input).toHaveValue('My boiler question');
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toContainText('Kitchen boiler');
  await input.fill(''); await page.locator('[data-recued-chat-route-new-session]').click();
  await page.getByRole('button', { name: 'Throw it away and start a new one', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toHaveCount(0); await expect(input).toHaveValue('');
});

test('An asset question waits for Chat loading and never submits itself', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  await page.evaluate(() => window.__app.holdRpcResponses?.('chat.sessions.list'));
  const before = await page.evaluate(() => window.__app.rpcCallCount('chat.sessions.list'));
  await page.getByRole('button', { name: 'Ask about this asset', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('chat.sessions.list'))).toBeGreaterThan(before);
  await expect(page.locator('[data-recued-chat-route-send]:enabled')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
  await page.evaluate(() => window.__app.releaseRpcResponses?.('chat.sessions.list'));
  await expect(page.getByRole('group', { name: 'Selected asset', exact: true })).toContainText('Kitchen boiler');
  await expect(page.getByRole('textbox', { name: 'Message to Recued', exact: true })).toHaveValue('What should I know about this asset?');
  expect(await page.evaluate(() => window.__app.rpcCallCount('chat.send'))).toBe(0);
});

test('Today and Data filter loaded records by their server-derived sphere', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&settle_reads=1#today`);
  const today = page.locator('[data-today-view]'); const title = today.getByRole('link', { name: 'Renew · Ana’s passport', exact: true });
  await expect(today.locator('[data-item-sphere]').first()).toContainText('Personal');
  await today.getByLabel('Today sphere', { exact: true }).selectOption('professional'); await expect(title).toHaveCount(0);
  await today.getByLabel('Today sphere', { exact: true }).selectOption('personal'); await expect(title).toBeVisible();
  await page.evaluate(() => { location.hash = '#data/commitment'; });
  await page.getByRole('button', { name: 'Commitment filters', exact: true }).click();
  const filter = page.getByLabel('Data sphere', { exact: true }); await expect(filter).toBeVisible();
  await filter.selectOption('professional'); await expect(page.getByText('Renew · Ana’s passport', { exact: true })).toHaveCount(0);
  await filter.selectOption('personal'); await expect(page.getByText('Renew · Ana’s passport', { exact: true })).toBeVisible(); await expect(filter).toBeFocused();
});
test('Data offers the sphere filter over loaded records only', async ({ page }) => {
  // An empty tab has nothing to filter, on any server; on one without Yours this
  // was also the one place the filter stayed, since no placement read ever failed.
  for (const server of ['yours=demo', 'yours=demo&yours_absent=1']) {
    await page.goto(`${HARNESS_URL}?${server}&settle_reads=1#data/note`);
    await expect(page.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
    await expect(page.getByLabel('Data sphere', { exact: true })).toHaveCount(0);
  }
  await page.goto(`${HARNESS_URL}?yours=demo&settle_reads=1#data/commitment`);
  await page.getByRole('button', { name: 'Commitment filters', exact: true }).click();
  await expect(page.getByLabel('Data sphere', { exact: true })).toBeVisible();
});
test('Connections places a source in Personal or Work on the lane that holds it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo&settle_reads=1#connections/mail`);
  // Each lane offers only its own sources: the calendar is placed on Calendar.
  let row = page.locator('[data-source-sphere-row="mail:personal"]'); await expect(row).toBeVisible();
  await expect(page.locator('[data-source-sphere-row="calendar:work"]')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#connections/calendar'; });
  row = page.locator('[data-source-sphere-row="calendar:work"]'); await expect(row.getByRole('radio', { name: 'Work', exact: true })).toBeChecked();
  await row.getByRole('radio', { name: 'Personal', exact: true }).check();
  // A change waits for Save, and says it widens what Personal access covers.
  await expect(row).toContainText('Anything you have shared for Personal items will include them');
  await row.getByRole('button', { name: 'Save', exact: true }).click(); await expect(row.getByRole('status')).toContainText('Saved');
  await page.evaluate(() => { location.hash = '#connections/mail'; }); await expect(page.locator('[data-source-sphere-row="mail:personal"]')).toBeVisible();
  await page.evaluate(() => { location.hash = '#connections/calendar'; });
  await expect(page.locator('[data-source-sphere-row="calendar:work"]').getByRole('radio', { name: 'Personal', exact: true })).toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('Learning proposals have working edits and annual tasks are reviewed in Contracts', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo&learning=1&contracts=paged#yours/proposals`);
  let route = page.locator('[data-recued-yours]');
  const ranking = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Review passport ranking', exact: true }) });
  await route.getByRole('button', { name: 'Review passport ranking', exact: true }).click();
  await ranking.getByRole('button', { name: 'Review change', exact: true }).click();
  let form = page.locator('[data-yours-editor]'); await form.getByLabel('Ranking factor (0.5 to 1.5)', { exact: true }).fill('1.4'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await ranking.getByRole('button', { name: 'Review change', exact: true }).click(); await expect(form.getByLabel('Ranking factor (0.5 to 1.5)', { exact: true })).toHaveValue('1.4');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await route.getByRole('button', { name: 'Back to proposals', exact: true }).click();
  await route.getByRole('button', { name: 'Relate trips to travel documents', exact: true }).click();
  const relation = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Relate trips to travel documents', exact: true }) });
  await relation.getByRole('button', { name: 'Review change', exact: true }).click();
  await form.getByLabel('Related asset class', { exact: true }).selectOption('passport'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await route.getByRole('button', { name: 'Back to proposals', exact: true }).click();
  await route.getByRole('button', { name: 'An annual task? · Buy flowers', exact: true }).click();
  await route.getByRole('link', { name: 'Review standing task in Contracts', exact: true }).click();
  const panel = page.locator('[data-standing-tasks]'); await expect(panel.getByRole('heading', { name: 'An annual task? · Buy flowers', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Edit annual task', exact: true }).click();
  await panel.getByLabel('Annual task', { exact: true }).fill('Arrange flowers'); await panel.getByRole('button', { name: 'Save proposal', exact: true }).click();
  await panel.getByRole('button', { name: 'Edit annual task', exact: true }).click(); await expect(panel.getByLabel('Annual task', { exact: true })).toHaveValue('Arrange flowers');
  await panel.getByRole('button', { name: 'Cancel edit', exact: true }).click();
  await panel.getByRole('button', { name: 'Accept annual task', exact: true }).click(); await expect(panel).toBeHidden();
  await page.evaluate(() => { location.hash = '#yours/occasions'; }); route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-occasion-row="accepted-habit"]').click();
  await expect(route.getByRole('region', { name: 'Occasion preview', exact: true }).getByRole('heading', { name: 'Arrange flowers', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('A server without Yours leaves the new sections out instead of reporting errors', async ({ page }) => {
  // ⛔ The hosted webclient is newer than many self-hosted servers. Each D-325 surface
  // reported its missing method as an error instead of leaving the section out.
  // The demo records give every surface something to read; every `yours.*` method is unknown.
  const count = (method: string) => page.evaluate(name => window.__app.rpcCallCount(name), method);
  const calledAgain = async (method: string, before: number) => expect.poll(() => count(method)).toBeGreaterThan(before);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_absent=1&contracts=paged#today`); await calledAgain('yours.today', 0);
  await expect(page.locator('[data-today-view]').getByText('Some sources may be missing', { exact: false })).toHaveCount(0);
  let before = await count('yours.spheres'); await page.evaluate(() => { location.hash = '#data/commitment'; }); await calledAgain('yours.spheres', before);
  await expect(page.getByText('Renew · Ana’s passport', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Data sphere', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Sphere placements could not be read', { exact: false })).toHaveCount(0);
  before = await count('yours.delivery'); await page.evaluate(() => { location.hash = '#settings/notifications'; }); await calledAgain('yours.delivery', before);
  await expect(page.locator('[data-situation-delivery]')).toHaveCount(0); await expect(page.locator('[data-household-delivery]')).toHaveCount(0);
  await calledAgain('yours.learning', 0); await page.evaluate(() => { location.hash = '#settings/privacy'; });
  await expect(page.locator('[data-last-time]')).toHaveCount(0);
  before = await count('yours.read'); await page.evaluate(() => { location.hash = '#connections/mail'; }); await calledAgain('yours.read', before);
  await expect(page.locator('[data-source-spheres]')).toHaveCount(0);
  before = await count('yours.read'); await page.evaluate(() => { location.hash = '#contracts'; }); await calledAgain('yours.read', before);
  await expect(page.locator('[data-standing-tasks]')).toHaveCount(0);
  // A contact's sphere control and recorded history.
  await page.goto(`${HARNESS_URL}?yours=demo&yours_absent=1&data=contacts&settle_reads=1#data/contact`); await calledAgain('yours.spheres', 0);
  await expect(page.getByLabel('Data sphere', { exact: true })).toHaveCount(0);
  await page.locator('[data-recued-data-contact-row]').first().locator('.data-contact-row-button').click();
  await calledAgain('yours.sphere', 0); await calledAgain('yours.read', 0);
  await expect(page.locator('[data-recued-data-contact-detail-heading]')).toBeVisible();
  await expect(page.locator('[data-sphere-placement]')).toHaveCount(0);
  await expect(page.locator('[data-contact-proactive-history]')).toHaveCount(0);
  await expect(page.getByText('This history could not be read', { exact: false })).toHaveCount(0);
});
test('A broadcast burst never rebuilds Yours over what the owner is typing', async ({ page }) => {
  // ⛔ Every warehouse event re-read the whole snapshot and re-rendered the page,
  // so a mail sync reset a half-typed search, date or place with focus still in it.
  await page.goto(`${HARNESS_URL}?yours=demo#yours`);
  const route = page.locator('[data-recued-yours]'); const search = route.getByLabel('Find assets', { exact: true });
  await expect(search).toBeVisible(); await search.fill('LG tel');
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await page.evaluate(() => { for (let index = 0; index < 5; index += 1) window.__app.fireMessage({ type: 'server_event',
    event: { kind: 'warehouse', collection: 'mail', op: 'insert', id: `burst-${index}`, cursor: Date.now() + 10_000 + index } }); });
  await expect(route.getByText('Updates are available.', { exact: false })).toBeVisible();
  await expect(search).toHaveValue('LG tel');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before);
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
  // With nothing typed, a burst refreshes once, not once per event.
  await page.evaluate(() => { for (let index = 0; index < 5; index += 1) window.__app.fireMessage({ type: 'server_event',
    event: { kind: 'warehouse', collection: 'mail', op: 'insert', id: `quiet-${index}`, cursor: Date.now() + 20_000 + index } }); });
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 2);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 2);
});
// D-404 slice A — a chat answer's "Add a Passport" opens Yours' form at `#yours/new/<type>`, with
// that type chosen, as choosing it by hand does (a passport asks for its holder up front).
test('D-404 slice A — desktop asset creation keeps a preselected passport draft and focus through resize', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new/passport`);
  const route = page.locator('[data-recued-yours]');
  const form = route.locator('[data-yours-editor]');
  const name = form.getByLabel('Name', { exact: true });
  const holder = form.getByLabel('Holder', { exact: true });
  const more = form.locator('[data-yours-asset-more]');
  const toggle = more.locator('summary');
  const expiry = form.getByLabel('expires on', { exact: true });
  const documentNumber = form.getByLabel('Document number', { exact: true });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change') - window.__navigationOpens.length);
  const unobstructed = (control: Locator) => control.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return node.contains(node.ownerDocument.elementFromPoint(x + width / 2, y + height / 2));
  });

  await expect(form.getByLabel('Type (optional)', { exact: true })).toHaveValue('passport');
  await expect(expiry).toBeVisible();
  await expect(form.getByText('Add an expiry date to schedule reminders.')).toBeVisible();
  await expect(form.getByText('Only you receive reminders.')).toBeVisible();
  await expect(more).toHaveJSProperty('open', false);
  await expect(toggle).toBeInViewport({ ratio: 1 });
  await expect.poll(() => unobstructed(holder)).toBe(true);
  await name.fill('My passport');
  await holder.selectOption({ label: 'Ana' });
  await expect.poll(() => unobstructed(expiry)).toBe(true);
  await expiry.fill('2028-05-17');
  await expect(form.getByText(/6 months, 3 months, and 1 month before/)).toBeVisible();
  await toggle.press('Enter');
  await documentNumber.fill('PAPER-123');
  await documentNumber.focus();
  await documentNumber.evaluate(input => (input as HTMLInputElement).setSelectionRange(1, 5));

  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(more).toHaveJSProperty('open', true);
    await expect(documentNumber).toBeFocused();
    await expect(documentNumber).toHaveValue('PAPER-123');
    await expect(expiry).toHaveValue('2028-05-17');
    await expect(holder).toHaveValue('ana');
    await expect(name).toHaveValue('My passport');
    expect(await documentNumber.evaluate(input => {
      const { selectionStart, selectionEnd } = input as HTMLInputElement;
      return [selectionStart, selectionEnd];
    })).toEqual([1, 5]);
  }

  expect(await writes()).toBe(0);
  await save.press('Enter');
  await expect(page).toHaveURL(/#yours\/asset\/asset-idempotent-[a-f0-9]+$/u);
  await expect(route.getByRole('heading', { name: 'My passport', exact: true })).toBeVisible();
  expect(await writes()).toBe(1);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(form.getByLabel('Class', { exact: true })).toHaveValue('passport');
  await expect(holder).toHaveValue('ana');
  await expect(expiry).toHaveValue('2028-05-17');
  await expect(documentNumber).toHaveValue('PAPER-123');
});
// D-404 slice B2 — opened from a chat answer: the form offers the way back, and saving returns there.
test('D-404 slice B2 — a form opened from a chat answer offers Back to chat, and saving returns to the answer', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new/boiler/return/chat/chat_1/message_9`);
  const form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Type (optional)', { exact: true })).toHaveValue('boiler');
  await expect(form.locator('[data-yours-back-to-chat]')).toHaveAttribute('href', '#chat/session/chat_1/answer/message_9');
  await form.getByLabel('Name', { exact: true }).fill('Kitchen boiler');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page).toHaveURL(/#chat\/session\/chat_1\/answer\/message_9$/u);
});
test('D-404 slice B2 — a form opened from Yours itself offers no way back to a chat', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new/boiler`);
  const form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(form.locator('[data-yours-back-to-chat]')).toHaveCount(0);
});
test('D-404 slice A — a type the form does not offer opens it with none chosen', async ({ page }) => {
  // The server lists Pursuit (the flag), and it is still not chosen: a pursuit is added on its own
  // tab. A type the server does not list is not chosen either. Boiler is the control: the same list
  // does choose a type it offers.
  for (const [type, chosen] of [['pursuit', ''], ['no_such_type', ''], ['boiler', 'boiler']] as const) {
    await page.goto(`${HARNESS_URL}?yours=demo&with_pursuit_type=1#yours/new/${type}`);
    const form = page.locator('[data-yours-editor]');
    await expect(form.getByLabel('Name', { exact: true })).toBeVisible();
    await expect(form.getByLabel('Type (optional)', { exact: true })).toHaveValue(chosen);
  }
});
test('A cancelled new asset stays closed through the next refresh', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new`);
  const route = page.locator('[data-recued-yours]'); const form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Name', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(form).toHaveCount(0);
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.read'));
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.read'))).toBe(before + 1);
  await page.waitForTimeout(300); await expect(form).toHaveCount(0);
});
test('A typed search is not an unsaved change when leaving Yours', async ({ page }) => {
  const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
  await page.goto(`${HARNESS_URL}?yours=demo#yours`);
  const route = page.locator('[data-recued-yours]'); await route.getByLabel('Find assets', { exact: true }).fill('passport');
  await page.evaluate(() => { location.hash = '#settings'; });
  await expect(route).toHaveCount(0); expect(dialogs).toEqual([]);
});
test('Episodes lists stored episodes only and keeps a cited derived episode only after an owner correction', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo&contact_history=1#yours/episodes`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByRole('group', { name: 'Episode timeline', exact: true }).getByRole('button', { name: 'Museum afternoon', exact: true })).toBeVisible();
  // P44 — never a derived lifelog: the list shows nothing assembled, and never asks for it.
  await expect(route.getByText('Assembled for this view.', { exact: false })).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as { __yoursDerivedListReads?: number }).__yoursDerivedListReads ?? 0)).toBe(0);
  await route.getByRole('link', { name: 'Memory settings', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Memory exclusions' })).toBeVisible();
  await route.locator('[data-yours-disclosure="Last time in your overview"]>summary').click();
  await expect(route.getByRole('button', { name: 'Accept this rate', exact: true })).toBeDisabled();
  await page.evaluate(() => { location.hash = '#yours/episodes/episode/vegas-episode'; });
  await expect(route.getByText('Assembled for this view.', { exact: false })).toBeVisible();
  await route.getByRole('button', { name: 'Correct details', exact: true }).click(); const form = page.locator('[data-yours-editor]');
  await form.getByLabel('Notes', { exact: true }).fill('We visited the museum that afternoon.'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByText('We visited the museum that afternoon.', { exact: true })).toBeVisible();
  await expect(route.getByText('Assembled for this view.', { exact: false })).toHaveCount(0);
  await route.getByRole('link', { name: 'Memory settings', exact: true }).click();
  await route.getByRole('button', { name: 'Add exclusion' }).click();
  await route.getByLabel('Person to exclude', { exact: true }).selectOption('ana'); await route.getByRole('button', { name: 'Save exclusion' }).click();
  await expect(route.getByRole('heading', { name: 'Person: Ana', exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await route.getByRole('button', { name: 'Remove exclusion', exact: true }).click(); await expect(route.getByRole('heading', { name: 'Person: Ana', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goBack();
  await expect(route.getByText('We visited the museum that afternoon.', { exact: true })).toBeVisible();
  await route.getByText('Remove episode', { exact: true }).click();
  await route.getByRole('button', { name: 'Delete and stop suggesting', exact: true }).click(); await expect(route.getByRole('heading', { name: 'Las Vegas trip', exact: true })).toHaveCount(0);
});
// D-343 slice 2 — closing a day in the chat records what was skipped as well as what was done. A
// skipped record is the owner's word that it did not happen, and every list of theirs says so.
test('A skipped record from closing a day is marked in Episodes and on the contact it names', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&closing_record=1#yours/episodes`);
  const route = page.locator('[data-recued-yours]');
  const row = route.getByRole('group', { name: 'Episode timeline', exact: true }).getByRole('button', { name: 'Spanish lesson', exact: true });
  await expect(row).toHaveAccessibleDescription('Skipped');
  await row.click();
  await expect(route.getByRole('heading', { name: 'Spanish lesson', exact: true })).toBeVisible();
  await expect(route.getByText('Skipped · your record', { exact: true })).toBeVisible();
  await page.goto(`${HARNESS_URL}?yours=demo&data=contacts&closing_record=1&settle_reads=1#data/contact`);
  await page.locator('[data-recued-data-contact-row]').first().locator('.data-contact-row-button').click();
  await expect(page.locator('[data-contact-episode="skipped-spanish"]')).toContainText('Spanish lesson · skipped');
});
test('An annual occasion keeps its date notice and offers an editable habit with its own due offset', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}#yours/occasions`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Create occasion', exact: true }).click();
  let form = page.locator('[data-yours-editor]'); await form.getByLabel('Name', { exact: true }).fill('Ana birthday');
  await form.getByLabel('Annual date (MM-DD)', { exact: true }).fill('10-24'); await form.getByLabel('Person', { exact: true }).selectOption('ana');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await route.getByRole('group', { name: 'Occasion list', exact: true }).getByRole('button', { name: 'Ana birthday', exact: true }).click();
  const preview = route.getByRole('region', { name: 'Occasion preview', exact: true });
  await expect(preview.getByText('Notice · 1 week before; on the day', { exact: true })).toBeVisible();
  await preview.getByLabel('More actions for Ana birthday', { exact: true }).click();
  await preview.getByRole('button', { name: 'Add habit', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await form.getByLabel('Title', { exact: true }).fill('Buy flowers'); await form.getByLabel('Due before the occasion (blank for the occasion date)', { exact: true }).fill('2');
  await form.getByLabel('Remind before the due date', { exact: true }).fill('1 week');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const habit = route.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Buy flowers', exact: true }) }).last();
  await expect(habit.getByText('Task · 1 week before; on the day', { exact: true })).toBeVisible();
  await habit.getByRole('button', { name: 'Edit occasion rule', exact: true }).click();
  await expect(page.locator('[data-yours-editor]').getByLabel('Due before the occasion (blank for the occasion date)', { exact: true })).toHaveValue('2');
});
test('Yours has six working tabs, Classes within Assets, and same-route addresses replace their content', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets`);
  const route = page.locator('[data-recued-yours]'); const nav = page.getByRole('navigation', { name: 'Yours', exact: true });
  // D-342 added Pursuits beside Assets.
  await expect(nav.getByRole('link')).toHaveCount(6);
  await expect(route.getByRole('heading', { name: 'Ana’s passport' })).toBeVisible();
  await nav.getByRole('link', { name: 'Proposals', exact: true }).click();
  await route.getByLabel('More actions for Proposals', { exact: true }).click();
  await route.getByRole('button', { name: 'What is read', exact: true }).click();
  await expect(route.locator('summary').filter({ hasText: /^What is read$/u })).toBeVisible();
  await route.getByRole('button', { name: 'LG television', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'LG television' })).toBeVisible();
  await nav.getByRole('link', { name: 'Assets', exact: true }).click();
  await route.locator('summary[aria-label="More actions for Assets"]').click();
  await route.getByRole('link', { name: 'Classes', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Passport · v1' })).toBeVisible();
  await nav.getByRole('link', { name: 'Occasions', exact: true }).click();
  await expect(route.getByRole('button', { name: 'Create occasion' })).toBeVisible();
  await nav.getByRole('link', { name: 'Episodes', exact: true }).click();
  await expect(route.getByRole('button', { name: 'Record episode' })).toBeVisible();
  await expect(route).toHaveCount(1);
});

test('Create → Asset keeps its discard guard and reveals required details on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator(`[${DRAWER_TOGGLE}]`).click();
  await page.locator(`[${DRAWER_ACTION}="create"]`).click();
  const overlay = page.locator('[data-recued-create-overlay]');
  await overlay.getByLabel('Email', { exact: true }).fill('draft@example.test');
  await overlay.locator('[data-recued-create-asset]').click();
  await overlay.getByRole('button', { name: 'Keep editing' }).click();
  await expect(overlay.getByLabel('Email', { exact: true })).toHaveValue('draft@example.test');
  await overlay.locator('[data-recued-create-asset]').click();
  await overlay.getByRole('button', { name: 'Throw it away' }).click();
  const form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Type (optional)', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Status', { exact: true })).not.toBeVisible();
  await expect(form.getByLabel('Holder', { exact: true })).not.toBeVisible();
  await form.getByLabel('Name', { exact: true }).fill('Travel passport');
  await form.getByLabel('Type (optional)', { exact: true }).selectOption('passport');
  await expect(form.getByLabel('Holder', { exact: true })).toBeVisible();
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByLabel('Holder', { exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  await form.getByLabel('Holder', { exact: true }).selectOption('ana');
  await form.getByText('More details (optional)', { exact: true }).click();
  await form.getByLabel('expires on', { exact: true }).fill('2027-04-17');
  await expect(form.getByText('Optional; no reminder needs it.', { exact: false })).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('[data-recued-yours]').getByRole('heading', { name: 'Travel passport', exact: true })).toBeVisible();
  await expect(page.locator('[data-yours-editor]')).toHaveCount(0);
});

test('asset creation reveals invalid optional details and keeps corrected facts through save', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=demo#yours/new`);
  const consoleErrors: string[] = []; page.on('console', message => { if (message.type() === 'error' && message.text().includes('not focusable')) consoleErrors.push(message.text()); });
  const route = page.locator('[data-recued-yours]'); const form = page.locator('[data-yours-editor]');
  const more = form.locator('[data-yours-asset-more]'); const toggle = more.locator('summary');
  await form.getByLabel('Name', { exact: true }).fill('Workshop boiler');
  await toggle.click(); await form.getByRole('button', { name: 'Add place', exact: true }).click();
  await form.getByLabel('Latitude', { exact: true }).fill('100'); await form.getByLabel('Longitude', { exact: true }).fill('200');
  await toggle.click(); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form.getByLabel('Latitude', { exact: true })).toBeFocused(); await expect(more).toHaveAttribute('open', '');
  await form.getByLabel('Latitude', { exact: true }).fill('37'); await form.getByLabel('Longitude', { exact: true }).fill('');
  await toggle.click(); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('both latitude and longitude'); await expect(more).toHaveAttribute('open', '');
  await form.getByLabel('Longitude', { exact: true }).fill('0');
  await form.getByRole('button', { name: 'Add setting', exact: true }).click();
  await form.getByLabel('Settings field name', { exact: true }).fill('bad key'); await form.getByLabel('Settings value', { exact: true }).fill('21');
  await toggle.click(); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('Use a field name'); await expect(more).toHaveAttribute('open', '');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0); expect(consoleErrors).toEqual([]);
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Workshop boiler');
  await form.getByLabel('Settings field name', { exact: true }).fill('preferred_notice_days');
  await toggle.click(); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Workshop boiler', exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(form.getByLabel('Latitude', { exact: true })).toHaveValue('37'); await expect(form.getByLabel('Longitude', { exact: true })).toHaveValue('0');
  await expect(form.getByLabel('Settings field name', { exact: true })).toHaveValue('preferred_notice_days'); await expect(form.getByLabel('Settings value', { exact: true })).toHaveValue('21');
});

test('Editing an asset keeps independent changes when the owner chooses the newer date', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_concurrent_date#yours/asset/passport`);
  await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
  const form = page.locator('[data-yours-asset-edit]');
  await form.getByLabel('Name', { exact: true }).fill('Travel document');
  await form.getByLabel('expires on', { exact: true }).fill('2028-05-17');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const review = form.getByRole('region', { name: 'Review changes' });
  await expect(review).toBeFocused();
  await expect(review).toContainText('2028-01-07');
  await expect(review).toContainText('2028-05-17');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await review.getByRole('button', { name: 'Keep saved values' }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([
    expect.objectContaining({ action: 'asset.edit', patch: { name: 'Travel document' } }),
  ]);
  await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(form.getByLabel('expires on', { exact: true })).toHaveValue('2028-01-07');
});

test('Sharing asset reminders requires a review and returning to the draft preserves a private choice', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&household=group#yours/asset/passport`);
  await page.getByRole('button', { name: 'Edit asset', exact: true }).click();
  const form = page.locator('[data-yours-asset-edit]');
  const audience = form.getByLabel('Who sees its reminders');
  await audience.selectOption('household');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  const review = form.getByRole('region', { name: 'Review changes' });
  await expect(review).toContainText('Family on Telegram');
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
  await review.getByRole('button', { name: 'Back to editing' }).click();
  await expect(audience).toBeFocused();
  await audience.selectOption('owner');
  await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([
    expect.objectContaining({ action: 'asset.edit', patch: { audience: 'owner' } }),
  ]);
});

test('Desktop asset edit keeps an expiry draft through resizing and retries only the changed date', async ({ page }) => {
  const desktop = { width: 1280, height: 620 };
  await page.setViewportSize(desktop);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_fail_once=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]');
  const edit = route.getByRole('button', { name: 'Edit asset', exact: true });
  await edit.click();
  const form = route.locator('[data-yours-editor]');
  const name = form.getByLabel('Name', { exact: true });
  const holder = form.getByLabel('Holder', { exact: true });
  const expiry = form.getByLabel('expires on', { exact: true });
  const save = form.getByRole('button', { name: 'Save', exact: true });
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  await expect(name).toBeFocused();
  for (const field of [name, holder, expiry, save, cancel]) await expect(field).toBeInViewport({ ratio: 1 });

  await expiry.fill('2028-05-17');
  await expiry.focus();
  for (const viewport of [{ width: 390, height: 844 }, desktop]) {
    await page.setViewportSize(viewport);
    await expect(expiry).toBeFocused();
    await expect(expiry).toHaveValue('2028-05-17');
    await expect(name).toHaveValue('Ana’s passport');
    await expect(holder).toHaveValue('ana');
  }

  const changes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  const before = await changes();
  await save.press('Enter');
  await expect(form.getByRole('alert')).toContainText('unavailable');
  await expect(save).toBeFocused();
  await expect(expiry).toHaveValue('2028-05-17');
  await save.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(edit).toBeFocused();
  const expected = { action: 'asset.edit', id: 'passport', patch: { dates: { expires_on: '2028-05-17' } },
    expected_revision: 'fixture-edit', request_id: expect.any(String) };
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([expected, expected]);
  expect(await changes()).toBe(before + 2);
  await edit.click();
  await expect(expiry).toHaveValue('2028-05-17');
});

// D-325 §15.3 — the header names the holder, each fact says where it came from and what
// outranks it, a condition shows its writer and evidence, and an edit or "That’s expected"
// sends only what it changes: the store stamps whatever it is sent as typed by the owner.
test('The asset page says where each fact came from, and an edit re-sends nothing the owner left alone', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_provenance=1#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); const fact = (path: string) => route.locator(`[data-yours-fact="${path}"]`);
  await expect(route.locator('[data-yours-holder]')).toHaveText('Held by Ana');
  await expect(route.getByText('Passport · Active · Only you', { exact: true })).toBeVisible();
  await expect(fact('dates.expires_on')).toContainText('From a request that came in');
  await expect(fact('dates.expires_on')).toContainText('A device report, a document you confirm or your own entry outranks it.');
  await expect(fact('settings.radius_km')).toContainText('From a document you confirmed');
  await expect(fact('settings.radius_km')).toContainText('Only your own entry outranks it.');
  await expect(fact('attributes.cover')).toContainText('An AI guess'); await expect(fact('holder_contact')).toContainText('Ana');
  await expect(fact('document_number')).toContainText('Entered by you'); await expect(fact('document_number')).toContainText('Nothing automatic replaces it.');
  await expect(fact('document_number')).toContainText('AI apps you connect can read it exactly as typed');
  const condition = route.locator('[data-yours-condition="flickering"]');
  await expect(condition).toContainText(/Present · conditional.*Porch light check/su);
  await expect(condition.locator('[data-yours-evidence] li')).toHaveText(['Home Assistant · light.porch · transitions: on and off 14 times in two minutes, not from an automation']);
  await condition.getByRole('button', { name: 'That’s expected', exact: true }).click();
  await expect(condition).toContainText('You marked this as expected on');
  await expect(condition).toContainText('While it is present, it raises no task or reminder.');
  await expect(condition.getByRole('button', { name: 'That’s expected', exact: true })).toHaveCount(0);
  await expect(fact('settings.expected_patterns')).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  const form = page.locator('[data-yours-editor]'); await form.getByLabel('Name', { exact: true }).fill('Ana’s old passport');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([
    { action: 'asset.update', id: 'passport', patch: { settings: { expected_patterns: { flickering: { active: true, at: Date.parse('2026-10-17T12:00Z') } } } } },
    { action: 'asset.edit', id: 'passport', patch: { name: 'Ana’s old passport' }, expected_revision: 'fixture-edit', request_id: expect.any(String) },
  ]);
  await condition.getByRole('button', { name: 'Not expected after all', exact: true }).click();
  await expect(condition.getByRole('button', { name: 'That’s expected', exact: true })).toBeVisible();
  expect((await page.evaluate(() => window.__assetFactWrites)).at(-1))
    .toEqual({ action: 'asset.update', id: 'passport', patch: { settings: { expected_patterns: null } } });
});

// D-325 §15.2 and P44 — an occasion's page shows the suggestions that would change it and
// its history, where an episode can be corrected or hidden; a contact's page offers the same.
test('An occasion shows its suggestions and history, and an episode cited there or on a contact can be corrected or hidden', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&contact_history=1&occasion_history=1#yours/occasions/occasion/ana-birthday`);
  const route = page.locator('[data-recued-yours]'); const cited = (id: string) => route.locator(`[data-yours-cited-episode="${id}"]`);
  await expect(route.getByRole('heading', { name: 'Suggestions', exact: true })).toBeVisible();
  await expect(route.getByRole('heading', { name: 'Review reminder timing · Ana birthday', exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-cited-episode]')).toHaveCount(2);
  await expect(cited('dinner')).toContainText('your record');
  await cited('dinner').getByRole('button', { name: 'Correct', exact: true }).click();
  const editor = page.locator('[data-yours-editor]'); await expect(editor.getByLabel('What happened', { exact: true })).toHaveValue('Birthday dinner');
  await editor.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(editor).toHaveCount(0);
  await cited('museum').getByRole('button', { name: 'Hide', exact: true }).click();
  await expect(cited('museum')).toHaveCount(0); await expect(cited('dinner')).toBeVisible();
  await page.evaluate(() => { location.hash = '#yours/episodes'; });
  await route.getByRole('link', { name: 'Memory settings', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Memory exclusions' })).toBeVisible();
  await expect(route.getByText('Episode: Museum afternoon', { exact: true })).toBeVisible();
  await expect(route.getByText(/^Episode: /u)).toHaveCount(1);
  await page.goto(`${HARNESS_URL}?yours=demo&data=contacts&contact_history=1&occasion_history=1&settle_reads=1#data/contact`);
  await page.locator('[data-recued-data-contact-row]').first().locator('.data-contact-row-button').click();
  const history = page.locator('[data-contact-proactive-history]');
  await history.getByRole('button', { name: 'Hide Museum afternoon', exact: true }).click();
  await expect(history.locator('[data-contact-episode="museum"]')).toHaveCount(0);
  await history.getByRole('link', { name: 'Correct Birthday dinner', exact: true }).click();
  await expect(page.locator('[data-yours-editor]').getByLabel('What happened', { exact: true })).toHaveValue('Birthday dinner');
});

// D-325 §15.7 — "last time" is switched in Settings → Privacy → Learning, which links to
// the people, places and dates it never brings up in Episodes' Memory settings.
test('Settings → Privacy → Learning turns last time on and off and links to what it never brings up', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_last_time_asked=1&yours_last_time_ready=1#settings/privacy`);
  const panel = page.locator('[data-last-time]'); const state = panel.locator('[data-last-time-state]');
  await expect(state).toHaveText('Recued is asking whether to allow it. Answer in the bell, or here.');
  const exclusions = panel.getByRole('link', { name: 'People, places and dates it never brings up', exact: true });
  await expect(exclusions).toHaveAttribute('href', '#yours/episodes/settings/exclusions');
  await panel.getByRole('button', { name: 'Allow last time', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(state).toHaveText('On. Your overview may offer flowers.'); await expect(panel.getByRole('status')).toHaveText('Last time is on.');
  await panel.getByRole('button', { name: 'Turn last time off', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(state).toHaveText('Off. Recued does not ask again.');
  await expect(panel.getByRole('button', { name: 'Allow last time', exact: true })).toBeFocused();
  await exclusions.click();
  const recall = page.locator('[data-recued-yours]');
  await expect(recall.getByLabel('Person to exclude', { exact: true })).toBeVisible();
  await recall.locator('[data-yours-disclosure="Last time in your overview"]>summary').click();
  await expect(recall.getByText('Off. Recued does not ask again.')).toBeVisible();
  await expect(recall.getByText(/at least five scored suggestions/u)).toBeVisible();
  await expect(recall.getByRole('button', { name: 'Allow last time', exact: true })).toBeVisible();
});

for (const width of [390, 1280]) for (const scenario of ['initial-error', 'mismatch', 'outside-focus'] as const) {
  test(`Last time Privacy ${scenario} recovers at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(scenario => {
      type Reply = { result?: unknown; error?: { code: string; message: string } };
      const pending: Array<{ kind: 'read' | 'save'; resolve(reply: Reply): void }> = [];
      const controls = {
        reads: 0, writes: [] as Array<'on' | 'off'>,
        release(kind: 'read' | 'save', reply: Reply) {
          const index = pending.findIndex(item => item.kind === kind);
          if (index < 0) throw new Error('No pending Last time fixture reply.');
          pending.splice(index, 1)[0]!.resolve(reply);
        },
      };
      window.__lastTimeRecovery = controls;
      Object.assign(window, { __connectionsFixture: async (method: string, args: unknown) => {
        if (method === 'yours.learning') {
          controls.reads++;
          if (controls.reads === 1) return scenario === 'initial-error'
            ? { error: { code: 'unavailable', message: 'Could not check Last time settings.' } }
            : { result: { last_time: 'on', asked: false, classes: [] } };
          return new Promise<Reply>(resolve => pending.push({ kind: 'read', resolve }));
        }
        const input = args as { action?: string; last_time?: 'on' | 'off' } | undefined;
        if (method === 'yours.change' && input?.action === 'settings.update' && input.last_time) {
          controls.writes.push(input.last_time);
          return new Promise<Reply>(resolve => pending.push({ kind: 'save', resolve }));
        }
        return undefined;
      } });
    }, scenario);
    await page.goto(`${HARNESS_URL}?yours=demo#settings/privacy`);
    const panel = page.locator('[data-last-time]'); const notice = panel.locator('[data-last-time-message]');
    const retry = panel.getByRole('button', { name: 'Retry Last time settings', exact: true });
    const off = panel.getByRole('button', { name: 'Turn last time off', exact: true });
    if (scenario === 'initial-error') {
      await expect(panel.getByRole('heading')).toHaveText('Last time'); await expect(notice).toHaveAttribute('role', 'alert');
      await retry.focus(); await page.keyboard.press('Enter');
      await page.evaluate(() => window.__lastTimeRecovery.release('read', { result: { last_time: 'on', asked: false, classes: [] } }));
      await expect(off).toBeFocused(); await expect(retry).toBeHidden();
      expect(await page.evaluate(() => window.__lastTimeRecovery.writes)).toEqual([]);
      return;
    }
    await off.focus(); await page.keyboard.press('Enter'); await expect(notice).toHaveText('Saving…');
    const outside = page.locator('[data-recued-account-menu-trigger]');
    if (scenario === 'outside-focus') { await outside.focus(); await expect(outside).toBeFocused(); }
    await page.evaluate(() => window.__lastTimeRecovery.release('save', { result: {} }));
    await expect.poll(() => page.evaluate(() => window.__lastTimeRecovery.reads)).toBe(2);
    await page.evaluate(scenario => window.__lastTimeRecovery.release('read', {
      result: { last_time: scenario === 'mismatch' ? 'on' : 'off', asked: false, classes: [] },
    }), scenario);
    if (scenario === 'mismatch') {
      await expect(notice).toHaveAttribute('role', 'alert'); await expect(notice).toContainText('could not be confirmed');
      await expect(panel.locator('[data-last-time-state]')).toContainText('On.'); await expect(off).toBeFocused();
      await retry.focus(); await page.keyboard.press('Enter');
      await page.evaluate(() => window.__lastTimeRecovery.release('read', { result: { last_time: 'off', asked: false, classes: [] } }));
    }
    await expect(notice).toHaveText('Last time is off.');
    if (scenario === 'outside-focus') await expect(outside).toBeFocused();
    else await expect(panel.getByRole('button', { name: 'Allow last time', exact: true })).toBeFocused();
    expect(await page.evaluate(() => window.__lastTimeRecovery.writes)).toEqual(['off']);
  });
}

test('The asset header says when its holder is no longer in your contacts', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_holder_gone=1#yours/asset/passport`);
  await expect(page.locator('[data-recued-yours] [data-yours-holder]')).toHaveText('Held by a contact no longer on file');
});

test('A part shows what it inherits without saving it as its own, and a new asset keeps its class audience', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=parts#yours/asset/boiler`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  let form = page.locator('[data-yours-editor]'); const audience = form.getByLabel('Who sees its reminders', { exact: true });
  await expect(audience).toHaveValue(''); await expect(audience.locator('option:checked')).toHaveText('Same as House (Me and my household)');
  // Shared through the house, with nowhere set up to take it: the form says so and where to fix it.
  const where = form.locator('[data-yours-audience-hint]');
  await expect(where).toHaveText('No household group is set up yet, so its reminders reach only you for now. Set up household reminders');
  await expect(where.getByRole('link', { name: 'Set up household reminders', exact: true })).toHaveAttribute('href', '#settings/notifications/find/household-delivery');
  await audience.selectOption('owner'); await expect(where).toBeHidden(); await audience.selectOption('');
  await expect(where).toContainText('reach only you for now');
  await expect(form.getByLabel('Exact address', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Exact address', { exact: true })).toHaveAttribute('placeholder', '1 Main Street');
  await expect(form.getByText('Place: Home, from House. Add a place below to give this one its own.', { exact: true })).toBeVisible();
  await expect(form.getByLabel('Place name', { exact: true })).toHaveCount(0);
  await form.getByLabel('Name', { exact: true }).fill('Basement boiler'); await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  // The house changes; the boiler follows, because the save above copied nothing into it.
  await page.evaluate(() => { location.hash = '#yours/asset/house'; });
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await form.getByLabel('Who sees its reminders', { exact: true }).selectOption('owner');
  await form.locator('[data-yours-asset-more]>summary').click();
  await form.getByLabel('Exact address', { exact: true }).fill('2 Side Street');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#yours/asset/boiler'; });
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Who sees its reminders', { exact: true }).locator('option:checked')).toHaveText('Same as House (Only me)');
  await expect(form.getByLabel('Exact address', { exact: true })).toHaveAttribute('placeholder', '2 Side Street');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(form).toHaveCount(0);
  // A new asset leaves its audience to the class unless the owner picks one.
  await page.evaluate(() => { location.hash = '#yours/assets'; });
  await route.getByRole('button', { name: 'Create asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await form.getByLabel('Name', { exact: true }).fill('Garage boiler'); await form.getByLabel('Type (optional)', { exact: true }).selectOption('boiler');
  await form.getByText('More details (optional)', { exact: true }).click();
  await expect(form.getByLabel('Passport nationality (optional)', { exact: true })).not.toBeVisible();
  await expect(form.getByLabel('Who sees its reminders', { exact: true }).locator('option:checked')).toHaveText('Class default (Me and my household)');
  // The class's default counts as shared, so the new asset says where its reminders go too.
  await expect(form.locator('[data-yours-audience-hint]')).toContainText('reach only you for now');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/#yours\/asset\/asset-idempotent-/u);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(page.locator('[data-yours-editor]').getByLabel('Who sees its reminders', { exact: true })).toHaveValue('household');
});

test('An asset shared with the household says which group its reminders go to', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=parts&household=group#yours/asset/boiler`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByText('Boiler · Active · Shared with your household (same as House)', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  let form = page.locator('[data-yours-editor]'); const where = form.locator('[data-yours-audience-hint]');
  await expect(where).toHaveText('Its reminders also go to Family on Telegram.');
  // Its own "Only me" says nothing; going back to the house's sharing reads the house, not "only me".
  await form.getByLabel('Who sees its reminders', { exact: true }).selectOption('owner');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(route.getByText('Boiler · Active · Only you', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.locator('[data-yours-audience-hint]')).toBeHidden();
  await form.getByLabel('Who sees its reminders', { exact: true }).selectOption('');
  await expect(form.locator('[data-yours-audience-hint]')).toHaveText('Its reminders also go to Family on Telegram.');
});

test('A visa keeps the country it is for, in its own field, which a passport does not show', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Create asset', exact: true }).click();
  let form = page.locator('[data-yours-editor]'); const visaFor = form.getByLabel('Visa valid for', { exact: true });
  await form.getByLabel('Name', { exact: true }).fill('Ana’s Japan visa'); await form.getByLabel('Type (optional)', { exact: true }).selectOption('visa');
  await form.getByLabel('Holder', { exact: true }).selectOption('ana'); await form.getByText('More details (optional)', { exact: true }).click();
  await expect(visaFor).toBeVisible();
  await expect(form.getByLabel('Passport nationality (optional)', { exact: true })).not.toBeVisible();
  // A name is not a code: the form says what it wants rather than saving "JA".
  await visaFor.fill('Ja'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(form).toHaveCount(1); await expect(visaFor).toHaveValue('Ja');
  await visaFor.fill('jp'); await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/#yours\/asset\/asset-idempotent-/u);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Visa valid for', { exact: true })).toHaveValue('Japan');
  // Not among the free settings rows, where a second copy could disagree with it.
  expect(await form.getByLabel('Settings field name', { exact: true }).evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))).not.toContain('valid_for');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => { location.hash = '#yours/asset/passport'; });
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(page.locator('[data-yours-editor]').getByLabel('Visa valid for', { exact: true })).not.toBeVisible();
});

test('A passport keeps a nationality only as a country code, as a visa keeps its country', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  let form = page.locator('[data-yours-editor]');
  const nationality = form.getByLabel('Passport nationality (optional)', { exact: true });
  // Two letters that name no country would reach the trip check and an AI as a nationality.
  await nationality.fill('Ja'); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('alert')).toHaveText('Choose a country from the suggestions, or enter a valid two-letter country code.');
  await expect(form).toHaveCount(1); await expect(nationality).toHaveValue('Ja');
  await nationality.fill('cn'); await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Passport nationality (optional)', { exact: true })).not.toHaveValue('cn');
  expect(await page.evaluate(() => window.__assetFactWrites)).toMatchObject([
    { action: 'asset.edit', id: 'passport', patch: { settings: { nationality: 'CN' } } },
  ]);
});

test('A visa can be tied to a passport, chosen among passports only, and says what tying does', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets`);
  const route = page.locator('[data-recued-yours]');
  // Something to search past: a boiler of Ana's is not a passport.
  await route.getByRole('button', { name: 'Create asset', exact: true }).click(); let form = page.locator('[data-yours-editor]');
  await form.getByLabel('Name', { exact: true }).fill('Ana’s boiler'); await form.getByLabel('Type (optional)', { exact: true }).selectOption('boiler');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#yours/assets'; });
  await route.getByRole('button', { name: 'Create asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await form.getByLabel('Name', { exact: true }).fill('Ana’s Japan visa'); await form.getByLabel('Type (optional)', { exact: true }).selectOption('visa');
  await form.getByLabel('Holder', { exact: true }).selectOption('ana'); await form.getByText('More details (optional)', { exact: true }).click();
  await expect(form.getByText('Retiring that passport then retires the visa too. A trip check lists the traveller’s visas either way.', { exact: false })).toBeVisible();
  const picker = form.getByRole('combobox', { name: 'Tied to passport', exact: true });
  await picker.fill('Ana'); await expect(form.getByRole('option', { name: /Ana’s passport/ })).toBeVisible();
  await expect(form.getByRole('option', { name: /Ana’s boiler/ })).toHaveCount(0);
  await form.getByRole('option', { name: /Ana’s passport/ }).click();
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(page).toHaveURL(/#yours\/asset\/asset-idempotent-/u);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.getByRole('combobox', { name: 'Tied to passport', exact: true })).toHaveValue('Ana’s passport');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  // A parent that is no passport is the owner's own choice: the empty picker leaves it be.
  await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  const parent = route.getByRole('combobox', { name: 'Parent asset', exact: true });
  await parent.fill('boiler'); await route.getByRole('option', { name: /Ana’s boiler/ }).click();
  await route.getByRole('button', { name: 'Save parent', exact: true }).click();
  await expect(route.getByRole('link', { name: 'Belongs to Ana’s boiler', exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await expect(form.getByRole('combobox', { name: 'Tied to passport', exact: true })).toHaveValue('');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await expect(route.getByRole('link', { name: 'Belongs to Ana’s boiler', exact: true })).toBeVisible();
});

test('Asset details save typed preferences, anchors and dated value history', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  let form = page.locator('[data-yours-editor]');
  await form.locator('[data-yours-asset-more]>summary').click();
  await form.getByRole('button', { name: 'Add setting', exact: true }).click();
  await form.getByLabel('Additional search keywords', { exact: true }).fill('Reunion, travel, reunion');
  await form.getByLabel('Settings field name', { exact: true }).fill('preferred_notice_days'); await form.getByLabel('Settings value type', { exact: true }).selectOption('Number'); await form.getByLabel('Settings value', { exact: true }).fill('21');
  await form.getByRole('button', { name: 'Add attribute', exact: true }).click(); await form.getByLabel('Attributes field name', { exact: true }).fill('cover'); await form.getByLabel('Attributes value', { exact: true }).fill('Blue');
  await form.getByRole('button', { name: 'Add place', exact: true }).click(); await form.getByLabel('Place name', { exact: true }).fill('Home'); await form.getByLabel('Latitude', { exact: true }).fill('37.78'); await form.getByLabel('Longitude', { exact: true }).fill('-122.41');
  await form.getByRole('button', { name: 'Add value', exact: true }).click(); await form.getByLabel('Amount', { exact: true }).fill('85.50'); await form.getByLabel('Currency', { exact: true }).fill('USD'); await form.getByLabel('Valued on', { exact: true }).fill('2026-10-10');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click(); form = page.locator('[data-yours-editor]');
  await form.locator('[data-yours-asset-more]>summary').click();
  await expect(form.getByLabel('Additional search keywords', { exact: true })).toHaveValue('reunion, travel');
  await expect(form.getByLabel('Settings value type', { exact: true })).toHaveValue('Number'); await expect(form.getByLabel('Settings value', { exact: true })).toHaveValue('21');
  await expect(form.getByLabel('Latitude', { exact: true })).toHaveValue('37.78'); await expect(form.getByLabel('Amount', { exact: true })).toHaveValue('85.50'); await expect(form.getByLabel('Valued on', { exact: true })).toHaveValue('2026-10-10');
  await form.getByLabel('Additional search keywords', { exact: true }).fill('');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(form).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(form.getByLabel('Additional search keywords', { exact: true })).toHaveValue('');
  await expect(form.getByLabel('Attributes value', { exact: true })).toHaveValue('Blue');
});

test('Search keywords reject oversized terms before saving and focus the editable field', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  const form = route.locator('[data-yours-editor]'); const keywords = form.getByLabel('Additional search keywords', { exact: true });
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  await form.locator('[data-yours-asset-more]>summary').click();
  await keywords.fill('x'.repeat(81)); await form.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(keywords).toBeFocused(); await expect(keywords).toHaveAttribute('aria-invalid', 'true');
  await expect(route.getByRole('alert')).toContainText('80 characters');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
});

test.describe('Asset fact row focus', () => {
  const kinds = [
    { kind: 'setting', add: 'Add setting', field: 'Settings field name', remove: 'Remove setting' },
    { kind: 'attribute', add: 'Add attribute', field: 'Attributes field name', remove: 'Remove attribute' },
    { kind: 'place', add: 'Add place', field: 'Place name', remove: 'Remove anchor' },
    { kind: 'identifier', add: 'Add identifier', field: 'Identifier scheme', remove: 'Remove anchor' },
    { kind: 'instrument', add: 'Add instrument', field: 'Instrument identifier', remove: 'Remove anchor' },
    { kind: 'valuation', add: 'Add value', field: 'Amount', remove: 'Remove value' },
  ] as const;
  const open = async (page: Page, width: number, create = false) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?yours=demo#yours/${create ? 'new' : 'asset/passport'}`);
    if (!create) await page.locator('[data-recued-yours]').getByRole('button', { name: 'Edit asset', exact: true }).click();
    const form = page.locator('[data-yours-editor]');
    await form.getByLabel('Name', { exact: true }).fill('Preserved passport draft');
    await form.locator('[data-yours-asset-more] > summary').click();
    return form;
  };
  const activate = async (control: Locator, page: Page) => { await control.focus(); await page.keyboard.press('Enter'); };
  const remove = (field: Locator, name: string) => field.locator('xpath=ancestor::article[1]').getByRole('button', { name, exact: true });

  for (const width of [390, 1280]) {
    for (const item of kinds) {
      test(`keyboard ${item.kind} rows keep focus through add, middle removal and last removal at ${width}px`, async ({ page }) => {
        const form = await open(page, width); const add = form.getByRole('button', { name: item.add, exact: true });
        const fields = form.getByLabel(item.field, { exact: true }); await expect(fields).toHaveCount(0);
        const texts = item.kind === 'valuation' ? ['85.50', '90.00', '105.25'] : ['first_fact', 'second_fact', 'third_fact'];
        for (const [index, text] of texts.entries()) {
          await activate(add, page); await expect(fields).toHaveCount(index + 1);
          await expect(fields.nth(index)).toBeFocused(); await expect(fields.nth(index)).toBeInViewport();
          await page.keyboard.type(text); await expect(fields.nth(index)).toHaveValue(text);
        }
        // Prefer the next row, then the previous row, then this kind's Add.
        await activate(remove(fields.nth(1), item.remove), page); await expect(fields).toHaveCount(2);
        await expect(fields.nth(1)).toBeFocused(); await expect(fields.nth(1)).toHaveValue(texts[2]!);
        await activate(remove(fields.nth(1), item.remove), page); await expect(fields).toHaveCount(1);
        await expect(fields.first()).toBeFocused(); await expect(fields.first()).toHaveValue(texts[0]!);
        await activate(remove(fields.first(), item.remove), page); await expect(fields).toHaveCount(0); await expect(add).toBeFocused();
        await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Preserved passport draft'); expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
        await activate(form.getByRole('button', { name: 'Save', exact: true }), page); await expect(form).toHaveCount(0);
        expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([expect.objectContaining({ action: 'asset.edit', patch: { name: 'Preserved passport draft' } })]);
      });

      test(`pointer ${item.kind} rows focus the new field and the matching Add after removal at ${width}px`, async ({ page }) => {
        const form = await open(page, width); const add = form.getByRole('button', { name: item.add, exact: true });
        await add.click(); const field = form.getByLabel(item.field, { exact: true });
        await expect(field).toBeFocused(); await expect(field).toBeInViewport();
        await remove(field, item.remove).click(); await expect(field).toHaveCount(0); await expect(add).toBeFocused();
        await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Preserved passport draft');
      });
    }

    test(`scripted fact actions respect another field's focus and selection at ${width}px`, async ({ page }) => {
      const form = await open(page, width); const name = form.getByLabel('Name', { exact: true });
      await name.focus(); await name.evaluate(input => (input as HTMLInputElement).setSelectionRange(2, 7));
      for (const item of kinds) {
        await form.getByRole('button', { name: item.add, exact: true }).evaluate(button => (button as HTMLButtonElement).click());
        await expect(name).toBeFocused(); const field = form.getByLabel(item.field, { exact: true }); await expect(field).toHaveCount(1);
        await remove(field, item.remove).evaluate(button => (button as HTMLButtonElement).click()); await expect(name).toBeFocused();
        expect(await name.evaluate(input => [(input as HTMLInputElement).selectionStart, (input as HTMLInputElement).selectionEnd])).toEqual([2, 7]);
      }
      expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
    });

    test(`new asset optional facts keep their keyboard place and the main draft at ${width}px`, async ({ page }) => {
      const form = await open(page, width, true);
      for (const item of kinds) {
        const add = form.getByRole('button', { name: item.add, exact: true }); await activate(add, page);
        const field = form.getByLabel(item.field, { exact: true }); await expect(field).toBeFocused(); await expect(field).toBeInViewport();
        await activate(remove(field, item.remove), page); await expect(add).toBeFocused();
      }
      const more = form.locator('[data-yours-asset-more]'); await more.locator('summary').click(); await expect(more).not.toHaveAttribute('open');
      await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Preserved passport draft');
      expect(await page.evaluate(() => window.__assetFactWrites)).toEqual([]);
    });
  }

  test('mixed anchor rows return focus to a neighboring kind before their own Add', async ({ page }) => {
    const form = await open(page, 390);
    for (const title of ['Add place', 'Add identifier', 'Add instrument']) await activate(form.getByRole('button', { name: title, exact: true }), page);
    await activate(remove(form.getByLabel('Identifier scheme', { exact: true }), 'Remove anchor'), page);
    await expect(form.getByLabel('Instrument identifier', { exact: true })).toBeFocused();
    await activate(remove(form.getByLabel('Instrument identifier', { exact: true }), 'Remove anchor'), page);
    await expect(form.getByLabel('Place name', { exact: true })).toBeFocused();
    await activate(remove(form.getByLabel('Place name', { exact: true }), 'Remove anchor'), page);
    await expect(form.getByRole('button', { name: 'Add place', exact: true })).toBeFocused();
  });
});

test('Due says each task’s deadline in words, and a renewal asks for its new date instead of closing on Done', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/occurrences`);
  const route = page.locator('[data-recued-yours]');
  // The tab reads "Due" at its old address, and a task says when it is due, not its stored values.
  await expect(page.getByRole('navigation', { name: 'Yours', exact: true }).getByRole('link', { name: 'Due', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(route.getByRole('heading', { name: 'Due', exact: true })).toBeVisible();
  await route.locator('[data-yours-due-row="passport-occurrence"]').click();
  const preview = route.getByRole('region', { name: 'Due preview', exact: true });
  await expect(preview.getByText('Due Apr 17, 2027', { exact: true })).toBeVisible();
  // §15.7 (2026-10-24) — a passport's renewal is done by its new date: Done alone kept the old one.
  const date = route.getByLabel('New expiry date', { exact: true });
  await expect(date).toHaveAttribute('min', '2027-04-18');
  await preview.getByRole('button', { name: 'Save renewal', exact: true }).click();
  await expect(preview.getByRole('alert')).toHaveText('Enter a date after 2027-04-17');
  await date.fill('2037-04-17');
  await preview.getByRole('button', { name: 'Save renewal', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'Renew · Ana’s passport' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__occurrenceRenewals)).toEqual([
    { action: 'occurrence.renewed', id: 'passport-occurrence', on: '' }, { action: 'occurrence.renewed', id: 'passport-occurrence', on: '2037-04-17' }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.commitment.fulfill'))).toBe(0);
});

// D-343 §10.64 (2026-12-24) — the Undo of a reminder closed by mistake, beside the message that tells of it.
test('a reminder cancelled by mistake is open again with Undo, and its day is said to be corrected', async ({ page }) => {
  // So low that the next row, which takes the focus, is far below the message: its Undo stays in view.
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_due_queue#yours/occurrences`);
  const route = page.locator('[data-recued-yours]'), row = route.locator('[data-yours-due-row="passport-occurrence"]'), status = route.locator('[data-yours-status]');
  const undo = route.getByRole('button', { name: 'Undo', exact: true });
  await row.click(); await expect(undo).toHaveCount(0);
  await route.getByLabel('More actions for Renew · Ana’s passport', { exact: true }).click(); await route.getByRole('button', { name: 'Cancel task', exact: true }).click();
  await expect(status).toHaveText('Cancelled “Renew · Ana’s passport”.'); await expect(row).toHaveCount(0); await expect(undo).toBeInViewport({ ratio: 1 });
  await undo.click();
  await expect(status).toHaveText('“Renew · Ana’s passport” is open again. Your record of Tue 24 Nov 2026 now says it was skipped.');
  await expect(row).toBeVisible(); await expect(undo).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.commitment.reopen'))).toBe(1);
});

test.describe('Desktop Due', () => {
  test.use({ timezoneId: 'America/Los_Angeles' });

  test('groups deadlines by the local day and restores the filtered item after opening its asset', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.clock.setFixedTime(new Date('2026-11-25T06:30:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_due_queue#yours/occurrences`);
    const route = page.locator('[data-recued-yours]');
    const queue = route.getByRole('group', { name: 'Due queue', exact: true });
    const preview = route.getByRole('region', { name: 'Due preview', exact: true });
    const namesIn = (group: string) => queue.getByRole('region', { name: group, exact: true }).getByRole('button');
    await expect(namesIn('Overdue')).toHaveText([/Inspect the meter/u]);
    await expect(namesIn('Today')).toHaveText([/Check insurance/u, /Check gate tonight/u, /Birthday reminder/u]);
    await expect(namesIn('Upcoming')).toHaveText([/Test smoke alarm/u, /Renew · Ana’s passport/u]);
    await expect(namesIn('No date')).toHaveText([/When was the boiler serviced\?/u]);
    await queue.getByRole('button', { name: 'When was the boiler serviced?', exact: true }).press('Enter');
    await expect(preview.getByLabel('Actual last-done date', { exact: true })).toBeVisible();
    await queue.getByRole('button', { name: 'Birthday reminder', exact: true }).press('Enter');
    await expect(preview.getByRole('link', { name: 'Open occasion', exact: true })).toHaveAttribute('href', '#yours/occasions/occasion/ana-birthday');

    const sphere = route.getByLabel('Sphere on this page', { exact: true });
    await sphere.selectOption('professional');
    await expect(queue.getByRole('button')).toHaveCount(2);
    const renewal = queue.locator('[data-yours-due-row="passport-occurrence"]');
    await renewal.press('Enter');
    await preview.getByRole('link', { name: 'Open asset', exact: true }).press('Enter');
    await expect(page).toHaveURL(/#yours\/asset\/passport$/u);
    await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
    await page.goBack();
    await expect(sphere).toHaveValue('professional');
    await expect(renewal).toBeFocused();
    await expect(preview).toHaveAttribute('data-yours-due-preview', 'passport-occurrence');
  });

  test('saves a reminder without changing the deadline or dropping a renewal draft', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 660 });
    await page.clock.setFixedTime(new Date('2026-11-25T06:30:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_due_queue&yours_fail_renewal_once#yours/occurrences`);
    const route = page.locator('[data-recued-yours]');
    const renewal = route.locator('[data-yours-due-row="passport-occurrence"]');
    const preview = route.getByRole('region', { name: 'Due preview', exact: true });
    await renewal.press('Enter');
    const expiry = preview.getByLabel('New expiry date', { exact: true });
    const again = preview.getByLabel('Remind me again on', { exact: true });
    const refresh = route.getByRole('button', { name: 'Refresh', exact: true });
    await expiry.fill('2037-04-17');
    await preview.locator('summary').filter({ hasText: /^Remind me again$/u }).click();
    await again.fill('2026-11-25T09:00');
    await refresh.click();
    await expect(refresh).toBeEnabled();
    await expect(renewal).toHaveAttribute('aria-current', 'true');
    await expect(expiry).toHaveValue('2037-04-17');
    await expect(again).toHaveValue('2026-11-25T09:00');

    await preview.getByRole('button', { name: 'Save reminder time', exact: true }).press('Enter');
    await expect(preview.getByText(/^Next reminder Nov 25, 2026/u)).toBeVisible();
    await expect(preview.getByText('Due Apr 17, 2027', { exact: true })).toBeVisible();
    await expect(expiry).toHaveValue('2037-04-17');
    await expect(again).toHaveValue('');
    expect(await page.evaluate(() => window.__occurrenceRenewals)).toEqual([]);

    await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
    await refresh.click();
    const done = preview.getByRole('button', { name: 'Save renewal', exact: true });
    await done.press('Enter');
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
    await expect(preview.getByRole('alert')).toHaveText('The new date could not be saved. Try again.');
    await expect(renewal).toHaveAttribute('aria-current', 'true');
    await expect(expiry).toHaveValue('2037-04-17');
    await expect(done).toBeFocused();
    await done.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
    await expect(renewal).toHaveCount(0);
    await expect(route.locator('[data-yours-due-row="boiler-date"]')).toBeFocused();
  });
});

test.describe('Short phone Due queue', () => {
  test.use({ viewport: { width: 360, height: 620 }, isMobile: true, hasTouch: true, timezoneId: 'America/Los_Angeles' });

  test('Due restores the filtered review, drafts and exact row after opening the linked asset', async ({ page }) => {
    const dialogs: string[] = [];
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
    await page.clock.setFixedTime(new Date('2026-11-25T06:30:00Z'));
    await page.goto(`${HARNESS_URL}?yours=demo&yours_due_queue&yours_due_queue_extended&settle_reads=1#yours/occurrences`);
    const route = page.locator('[data-recued-yours]');
    const queue = route.getByRole('group', { name: 'Due queue', exact: true });
    const preview = route.getByRole('region', { name: 'Due preview', exact: true });
    const sphere = route.getByLabel('Sphere on this page', { exact: true });
    const count = route.locator('[data-yours-due-count]');
    await expect(count).toHaveText('17 items');
    await expect(queue.getByRole('region', { name: 'Overdue', exact: true }).getByRole('button', { name: 'Inspect the meter' })).toBeInViewport({ ratio: 1 });
    await expect(queue.getByRole('region', { name: 'Today', exact: true }).getByRole('button', { name: 'Check gate tonight' })).toHaveCount(1);
    await expect(queue.getByRole('region', { name: 'No date', exact: true }).getByRole('button', { name: 'When was the boiler serviced?' })).toHaveCount(1);
    await expect(route.getByRole('link', { name: 'Choose a phone channel', exact: true })).toHaveAttribute('href', '#settings/notifications');
    await sphere.selectOption('personal');
    await expect(queue.getByText('No items match this sphere.', { exact: true })).toBeVisible();
    await sphere.selectOption('professional');
    await expect(count).toHaveText('12 items');

    const passport = queue.locator('[data-yours-due-row="passport-occurrence"]');
    const scrollHost = page.locator('[data-recued-webclient-content]');
    await passport.scrollIntoViewIfNeeded();
    const queueScroll = await scrollHost.evaluate(node => node.scrollTop);
    expect(queueScroll).toBeGreaterThan(0);
    await passport.tap();
    await expect(preview.getByRole('heading', { name: 'Renew · Ana’s passport', exact: true })).toBeFocused();
    await expect(preview.getByRole('button', { name: 'Save renewal', exact: true })).toBeInViewport({ ratio: 1 });
    const expiry = preview.getByLabel('New expiry date', { exact: true });
    const reminder = preview.locator('summary').filter({ hasText: /^Remind me again$/u });
    const again = preview.getByLabel('Remind me again on', { exact: true });
    await expect(again).toBeHidden();
    await expiry.fill('2037-04-17');
    await reminder.tap();
    await again.fill('2026-11-25T09:00');
    await preview.getByRole('link', { name: 'Open asset', exact: true }).tap();
    await expect(page).toHaveURL(/#yours\/asset\/passport$/u);
    await expect(route.getByRole('button', { name: 'Edit asset', exact: true })).toBeVisible();
    await page.goBack();
    await expect(preview).toHaveAttribute('data-yours-due-preview', 'passport-occurrence');
    await expect(expiry).toHaveValue('2037-04-17');
    await expect(again).toBeVisible();
    await expect(again).toHaveValue('2026-11-25T09:00');
    await preview.getByRole('button', { name: 'Back to Due', exact: true }).tap();
    await expect(sphere).toHaveValue('professional');
    await expect(scrollHost).toHaveJSProperty('scrollTop', queueScroll);
    await expect(passport).toBeFocused();
    await passport.tap();
    await expect(expiry).toHaveValue('2037-04-17');
    await expect(again).toHaveValue('2026-11-25T09:00');
    expect(dialogs).toEqual([]);
    expect(await page.evaluate(() => window.__occurrenceRenewals)).toEqual([]);
  });
});

test('a receipt proposal becomes an asset only after acceptance and leaves the waiting lane', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="receipt"]').click();
  const card = route.locator('article').filter({ has: page.getByRole('heading', { name: 'LG television', exact: true }) });
  await card.getByText('Why suggested', { exact: true }).click(); await expect(card).toContainText('Fairly sure'); await card.getByRole('button', { name: 'Add asset', exact: true }).click();
  await expect(route.getByText('No proposals waiting.', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: 'Yours', exact: true }).getByRole('link', { name: 'Assets', exact: true }).click();
  await expect(route.getByRole('heading', { name: 'LG television', exact: true })).toBeVisible();
});

test('Desktop Proposals keeps exact namesakes through Cancel, Refresh and a failed decision', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_focus_corrections&yours_fail_proposal_once=passport-review-a#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  const queue = route.getByRole('group', { name: 'Proposal queue' });
  const preview = route.getByRole('region', { name: 'Proposal preview' });
  const first = queue.locator('[data-yours-proposal-row="passport-review-a"]');
  const second = queue.locator('[data-yours-proposal-row="passport-review-b"]');
  const kind = route.getByLabel('Proposal kind', { exact: true });
  const sphere = route.getByLabel('Sphere on this page', { exact: true });
  await kind.selectOption('asset');
  await expect(page).toHaveURL(/#yours\/proposals\/kind\/asset$/u);
  await sphere.selectOption('unsorted');
  await expect(queue.getByRole('button', { name: 'Review passport', exact: true })).toHaveCount(2);
  await second.press('Enter');
  const review = preview.getByRole('button', { name: 'Review change', exact: true });
  await review.press('Enter');
  await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(preview).toHaveAttribute('data-yours-proposal-preview-pane', 'passport-review-b');
  await expect(review).toBeFocused();

  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
  const refresh = route.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click();
  await second.press('ArrowUp');
  await expect(first).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(refresh).toBeEnabled();
  await expect(first).toBeFocused();
  await expect(preview).toHaveAttribute('data-yours-proposal-preview-pane', 'passport-review-a');

  const accept = preview.getByRole('button', { name: 'Add asset', exact: true });
  await refresh.click();
  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.change'));
  await accept.press('Enter');
  await expect(accept).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
  await expect(preview.getByRole('alert')).toHaveText('The proposed record is currently unavailable.');
  await expect(accept).toBeEnabled();
  await expect(accept).toBeFocused();
  await expect(first).toHaveAttribute('aria-current', 'true');
  await expect(second).toBeVisible();
  await accept.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(first).toHaveCount(0);
  await expect(second).toBeFocused();
  await expect(preview).toHaveAttribute('data-yours-proposal-preview-pane', 'passport-review-b');
  await expect(preview.getByRole('alert')).toHaveCount(0);
  await expect(kind).toHaveValue('asset');
  await expect(sphere).toHaveValue('unsorted');

  await preview.getByRole('button', { name: 'Not now', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(second).toHaveCount(0);
  await expect(queue.getByRole('button', { name: 'LG television', exact: true })).toBeFocused();
});

test('Desktop Proposals reconciles a partial acceptance within its visible group', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_rule_fields&yours_focus_corrections&yours_fail_proposal_once=passport-review-b&yours_fail_confirmation_once#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  const queue = route.getByRole('group', { name: 'Proposal queue' });
  const likely = queue.getByRole('region', { name: 'Likely assets', exact: true });
  const other = queue.getByRole('region', { name: 'Other proposals and questions', exact: true });
  const bulk = likely.getByRole('button', { name: 'Accept all 3 proposals', exact: true });
  await expect(bulk).toBeHidden();
  await likely.getByLabel('More actions for Likely assets', { exact: true }).click();
  await expect(bulk).toBeVisible();
  await page.evaluate(() => window.__app.holdRpcResponses?.('yours.read'));
  await bulk.press('Enter');
  await expect(bulk).toBeDisabled();
  await expect(other.getByRole('button', { name: 'Review issue-date check', exact: true })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(route.getByRole('alert')).toContainText('Proposal list unavailable.');
  await expect(bulk).toBeDisabled();
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('yours.read'))).toBe(1);
  await expect(bulk).toHaveCount(0);
  await expect(likely.getByRole('button')).toHaveCount(1);
  await expect(likely.locator('[data-yours-proposal-row="passport-review-b"]')).toBeFocused();
  await expect(other.getByRole('button')).toHaveCount(2);
  const preview = route.getByRole('region', { name: 'Proposal preview' });
  await expect(preview).toHaveAttribute('data-yours-proposal-preview-pane', 'passport-review-b');
  await expect(preview.getByRole('alert')).toHaveText('The proposed record is currently unavailable.');
});

test('Desktop Proposals keeps a service draft through Refresh and a narrower viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_proposal_service#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  const service = route.locator('[data-yours-proposal-row="service-review"]');
  await service.press('Enter');
  const date = route.getByLabel('Actual service date', { exact: true });
  const reading = route.getByLabel('Service reading (hours)', { exact: true });
  await date.fill('2026-10-12'); await reading.fill('150');
  const refresh = route.getByRole('button', { name: 'Refresh', exact: true });
  await refresh.click(); await expect(refresh).toBeEnabled();
  await expect(date).toHaveValue('2026-10-12'); await expect(reading).toHaveValue('150');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(route.getByRole('group', { name: 'Proposal queue' })).toHaveCount(0);
  await expect(date).toHaveValue('2026-10-12'); await expect(reading).toHaveValue('150');
  await route.getByRole('button', { name: 'Back to proposals', exact: true }).click();
  await expect(service).toBeFocused();
  await service.press('Enter');
  await expect(date).toHaveValue('2026-10-12'); await expect(reading).toHaveValue('150');
  await page.setViewportSize({ width: 1280, height: 720 });
  // The selected row also exists in the hidden phone queue until the layout changes.
  await expect(route.getByRole('group', { name: 'Proposal queue' })).toBeVisible();
  await expect(service).toHaveAttribute('aria-current', 'true');
  const receipt = route.locator('[data-yours-proposal-row="receipt"]');
  await Promise.all([page.waitForEvent('dialog').then(dialog => dialog.dismiss()), receipt.press('Enter')]);
  await expect(service).toBeFocused();
  await expect(reading).toHaveValue('150');
  await Promise.all([page.waitForEvent('dialog').then(dialog => dialog.accept()), receipt.press('Enter')]);
  await expect(receipt).toHaveAttribute('aria-current', 'true');
  await service.press('Enter');
  await expect(reading).toHaveValue('120');
});

test.describe('Short phone Proposals queue', () => {
  test.use({ viewport: { width: 360, height: 620 }, isMobile: true, hasTouch: true });

  test('Proposals paging and evidence return preserve the exact filtered queue position', async ({ page }) => {
    const fixture = `${HARNESS_URL}?yours=demo&yours_proposal_pages&yours_rule_fields&settle_reads=1`;
    const address = '#yours/proposals/kind/asset';
    const nextPage = address + '/page/2';
    await page.goto(fixture + address);
    const route = page.locator('[data-recued-yours]');
    const queue = route.getByRole('group', { name: 'Proposal queue', exact: true });
    const pane = route.getByRole('region', { name: 'Proposal preview', exact: true });
    const sphere = route.getByLabel('Sphere on this page', { exact: true });
    const kind = route.getByLabel('Proposal kind', { exact: true });
    await expect(route.locator('[data-yours-proposal-count]')).toHaveText('60 proposals');
    await sphere.selectOption('unsorted');
    await expect(route.locator('[data-yours-proposal-count]')).toHaveText('50 proposals on this page');
    const next = route.getByRole('link', { name: 'Next', exact: true });
    await expect(next).toBeInViewport({ ratio: 1 });
    await next.tap();
    await expect.poll(() => new URL(page.url()).hash).toBe(nextPage);
    await expect(route.locator('[data-yours-proposal-count]')).toHaveText('10 proposals on this page');
    await expect(queue.getByRole('button', { name: 'Workshop purchase 50', exact: true })).toBeFocused();

    const target = queue.getByRole('button', { name: 'Workshop purchase 56', exact: true });
    const scroller = page.locator('[data-recued-webclient-content]');
    await target.scrollIntoViewIfNeeded();
    const scroll = await scroller.evaluate(node => node.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    await target.tap();
    await expect(pane.getByRole('heading', { name: 'Workshop purchase 56', exact: true })).toBeFocused();
    await expect(pane.getByRole('button', { name: 'Add asset', exact: true })).toBeInViewport({ ratio: 1 });
    await pane.getByRole('link', { name: 'Open source record', exact: true }).tap();
    await expect.poll(() => new URL(page.url()).hash).toMatch(/^#data\//u);
    await page.goBack();
    await expect(pane).toHaveAttribute('data-yours-proposal-preview-pane', 'receipt-56');
    await pane.getByRole('button', { name: 'Back to proposals', exact: true }).tap();
    await expect.poll(() => new URL(page.url()).hash).toBe(nextPage);
    await expect(kind).toHaveValue('asset');
    await expect(sphere).toHaveValue('unsorted');
    await expect(scroller).toHaveJSProperty('scrollTop', scroll);
    await expect(target).toBeFocused();

    await page.goto(fixture + '#yours/proposals/kind/rule');
    await expect(queue.getByRole('button', { name: 'Review issue-date check', exact: true })).toBeVisible();
    await sphere.selectOption('personal');
    await expect(queue.getByText('No proposals match this sphere.', { exact: true })).toBeVisible();
    await sphere.selectOption('');
    await expect(queue.getByRole('button', { name: 'Review issue-date check', exact: true })).toBeVisible();
  });
});

test('sphere chips on assets, occurrences, occasions and episodes can be changed, reset and filtered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const [tab, title] of [['assets', 'Ana’s passport'], ['occurrences', 'Renew · Ana’s passport'], ['occasions', 'Ana birthday'], ['episodes', 'Museum afternoon']]) {
    await page.goto(`${HARNESS_URL}?yours=demo&contact_history=1#yours/${tab}`);
    const route = page.locator('[data-recued-yours]'); const card = route.locator('article').filter({ has: page.getByRole('heading', { name: title, exact: true }) }).first();
    const previewRow = tab === 'occurrences' ? route.locator('[data-yours-due-row="passport-occurrence"]')
      : tab === 'occasions' ? route.locator('[data-yours-occasion-row="ana-birthday"]')
      : tab === 'episodes' ? route.locator('[data-yours-episode-row="museum"]') : undefined;
    if (tab === 'assets') await assetRowButton(route, 'passport').click();
    await previewRow?.click();
    const chip = (tab === 'assets' ? assetPreview(route) : card).locator('[data-yours-sphere]').first();
    await chip.locator('summary').click();
    await chip.getByLabel('This record’s sphere', { exact: true }).selectOption('professional');
    await chip.getByRole('button', { name: 'Change', exact: true }).click(); await expect(chip.locator('summary')).toHaveText('Work'); await expect(chip).toContainText('Placement: placed by you');
    if (!(await chip.evaluate(node => (node as HTMLDetailsElement).open))) await chip.locator('summary').click();
    await chip.getByRole('button', { name: 'Reset', exact: true }).click(); await expect(chip.locator('summary')).toContainText('Unsorted');
    const filterLabel = tab === 'assets' ? 'Asset sphere' : tab === 'occasions' ? 'Sphere' : 'Sphere on this page';
    if (tab === 'assets') await showAssetFilters(route);
    await route.getByLabel(filterLabel, { exact: true }).selectOption('professional'); await expect(card).not.toBeVisible();
    if (previewRow) await expect(previewRow).toHaveCount(0);
    if (tab === 'assets') await showAssetFilters(route);
    await route.getByLabel(filterLabel, { exact: true }).selectOption('unsorted');
    await previewRow?.click();
    await expect(card).toBeVisible();
  }
});

test('Today shows Coming up and attached situation values, and acknowledges a renewal', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#today`);
  const today = page.locator('[data-today-view]'); const coming = today.locator('[data-today-group="coming_up"]');
  await expect(coming.getByRole('link', { name: 'Renew · Ana’s passport', exact: true })).toHaveAttribute('href', '#yours/asset/passport');
  const cluster = today.locator('[data-today-cluster="lisbon-trip"]');
  // §6.2 in words: why it is here, how it misses the trip, and whom it names.
  const passport = cluster.locator('li').filter({ hasText: 'Passport expiry' });
  await expect(passport.locator('[data-today-reasons]')).toHaveText('Connected to this · From your records');
  await expect(passport.locator('dd[data-today-verdict="outside"]')).toContainText('well after this');
  await expect(passport.locator('dd')).toHaveText([/well after this$/u, 'Not recorded', 'Ana Lima']);
  await expect(today.locator('[data-today-proposals]')).toContainText('LG television');
  await expect(today.locator('[data-today-unmatched]')).toContainText('Unmatched replies');
  await expect(today.getByRole('link', { name: 'Connect a phone channel' })).toHaveAttribute('href', '#connections');
  await coming.getByRole('button', { name: 'Acknowledge Renew · Ana’s passport', exact: true }).click();
  // §15.7 — the renewal stays open until its new date is entered.
  await expect(today.locator('[data-today-task-notice]')).toHaveText(
    'Noted. It stays open until its new date is entered under Yours → Due, and Today shows it again at its next reminder.');
  await expect(coming.getByRole('link', { name: 'Renew · Ana’s passport', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__occurrenceRenewals)).toEqual([{ action: 'occurrence.acknowledge', id: 'passport-occurrence' }]);
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.commitment.fulfill'))).toBe(0);
});

// D-325 Option A — a bill on Today links to its own facts, and opening it from Today tells the
// server, which counts it as acting on its kind. The Data page's own report carries no `from`.
test('Today links a bill to its own facts and reports opening it from Today', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?today_bill=1#today`);
  // Alone in its cluster, the bill is the row's own link and the cluster's item.
  const links = page.locator('[data-today-view]').getByRole('link', { name: 'Bill: Acme Power', exact: true });
  await expect(links).toHaveCount(2);
  for (const link of await links.all()) await expect(link).toHaveAttribute('href', '#data/mail_fact/thing/mthing_bill');
  await links.first().click();
  await expect(page).toHaveURL(/#data\/mail_fact\/thing\/mthing_bill$/u);
  await expect.poll(() => page.evaluate(() => window.__navigationOpens.filter(row => row.action === 'navigation.open' && row.from === 'today')))
    .toEqual([{ action: 'navigation.open', ref: { collection: 'mail_fact', id: 'mthing_bill' }, from: 'today' }]);
});

const overviewPanel = (page: Page) => page.locator('[data-situation-delivery]');
const overviewTime = (page: Page) => overviewPanel(page).getByLabel('Time', { exact: true });
const overviewDraftPrompt = 'Discard the unsaved “Coming up” settings?';
const overviewWorkPrompt = 'A “Coming up” action is still in progress. Leave Settings anyway?';
const openOverviewSettings = async (page: Page, width: number) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('tab', { name: 'Coming up', exact: true }).click();
  await expect(overviewTime(page)).toHaveValue('08:00');
};
const overviewWouldBlockUnload = (page: Page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});
const leaveOverviewSettings = (page: Page) => page.evaluate(() => window.__app.setHash('#yours/assets'));
const overviewTimezoneLink = (page: Page) => overviewPanel(page).getByRole('link', { name: 'server timezone', exact: true });
const openOverviewTimezone = async (page: Page, width: number) => {
  await page.addInitScript(() => {
    Object.assign(window, { __connectionsFixture: async (method: string) => {
      if (method === 'server.timezone.get') return { result: {
        setting: { mode: 'fixed', zone: 'Europe/London', updated_at: 1 },
        resolved_zone: 'Europe/London', host_zone: 'Europe/London',
      } };
      return undefined;
    } });
  });
  await openOverviewSettings(page, width);
};
const expectOverviewTimezone = async (page: Page) => {
  await expect(page).toHaveURL(/#settings\/server\/timezone$/u);
  await expect(page.getByRole('tab', { name: 'Timezone', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-recued-server-timezone-panel]')).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('server.timezone.set'))).toBe(0);
};

for (const width of [390, 1280]) {
  test(`Coming up timezone link opens Timezone and preserves Back and Forward at ${width}px`, async ({ page }) => {
    await openOverviewTimezone(page, width);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page);
    await page.goBack(); await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(overviewTime(page)).toHaveValue('08:00');
    await page.goForward(); await expectOverviewTimezone(page);
    expect(dialogs).toEqual([]); expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  });

  test(`Coming up timezone link keeps edited times and focus through repeated cancellation at ${width}px`, async ({ page }) => {
    await openOverviewTimezone(page, width); await overviewTime(page).fill('10:30'); const original = await overviewTime(page).elementHandle();
    const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await overviewTimezoneLink(page).press('Enter'); await expect.poll(() => dialogs).toHaveLength(attempt);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(overviewTime(page)).toHaveValue('10:30');
      await expect(overviewTimezoneLink(page)).toBeFocused(); expect(await original!.evaluate(input => input.isConnected)).toBe(true);
      expect(await overviewWouldBlockUnload(page)).toBe(true);
    }
    accept = true; await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page);
    await page.goBack(); await expect(overviewTime(page)).toHaveValue('08:00');
    await page.goForward(); await expectOverviewTimezone(page);
    expect(dialogs).toEqual([overviewDraftPrompt, overviewDraftPrompt, overviewDraftPrompt]);
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  });

  test(`Coming up timezone link retains an incomplete native minute after cancellation at ${width}px`, async ({ page }) => {
    await openOverviewTimezone(page, width); const field = overviewTime(page); await field.fill('09:30');
    const selectMinute = async () => {
      await field.focus(); for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowRight');
    };
    await selectMinute(); await page.keyboard.press('Backspace'); const original = await field.elementHandle();
    const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
    await overviewTimezoneLink(page).press('Enter'); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
    await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(overviewTimezoneLink(page)).toBeFocused();
    expect(await field.evaluate((input: HTMLInputElement) => input.validity.badInput && input.value === '')).toBe(true);
    expect(await original!.evaluate(input => input.isConnected)).toBe(true);
    await selectMinute(); await page.keyboard.type('45'); await expect(field).toHaveValue('09:45');
    accept = true; await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page);
    expect(dialogs).toEqual([overviewDraftPrompt, overviewDraftPrompt]);
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  });

  test(`Coming up timezone link leaves a fully restored schedule without a warning at ${width}px`, async ({ page }) => {
    await openOverviewTimezone(page, width); await overviewTime(page).fill('10:30'); await overviewTime(page).fill('08:00');
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    expect(await overviewWouldBlockUnload(page)).toBe(false); await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page);
    expect(dialogs).toEqual([]); expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  });

  for (const kind of ['save', 'send'] as const) {
    for (const phase of ['write', 'confirmation'] as const) {
      test(`Coming up timezone link ignores a late ${kind} ${phase} reply after accepted navigation at ${width}px`, async ({ page }) => {
        await openOverviewTimezone(page, width); if (kind === 'save') await overviewTime(page).fill('10:30');
        await page.evaluate(() => window.__app.holdRpcResponses?.('yours.change'));
        if (phase === 'confirmation') await page.evaluate(() => window.__app.holdRpcResponses?.('yours.delivery'));
        const beforeReads = await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'));
        await overviewPanel(page).getByRole('button', { name: kind === 'save' ? 'Save “Coming up” settings' : 'Send now', exact: true }).press('Enter');
        await expect(overviewTime(page)).toBeDisabled(); const original = await overviewTime(page).elementHandle();
        if (phase === 'confirmation') {
          expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
          await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(beforeReads + 1);
        }
        const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.accept(); });
        await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page); expect(dialogs).toEqual([overviewWorkPrompt]);
        expect(await original!.evaluate(input => input.isConnected)).toBe(false);
        if (phase === 'confirmation') {
          await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(beforeReads + 2);
          expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.delivery', 1))).toBe(1);
        }
        const zone = page.getByLabel('Server timezone', { exact: true }); await zone.fill('Asia/Tokyo'); await zone.focus();
        const fresh = await zone.elementHandle(), reads = await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'));
        expect(await page.evaluate(method => window.__app.releaseRpcResponses?.(method), phase === 'write' ? 'yours.change' : 'yours.delivery')).toBe(1);
        await expectOverviewTimezone(page); await expect(zone).toHaveValue('Asia/Tokyo'); await expect(zone).toBeFocused();
        expect(await fresh!.evaluate(input => input.isConnected && input === document.activeElement)).toBe(true);
        expect(await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(reads);
        expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(1); expect(dialogs).toEqual([overviewWorkPrompt]);
      });
    }

    test(`Coming up timezone link guards a pending ${kind} and its confirmation read at ${width}px`, async ({ page }) => {
      await openOverviewTimezone(page, width); if (kind === 'save') await overviewTime(page).fill('10:30');
      await page.evaluate(() => { window.__app.holdRpcResponses?.('yours.change'); window.__app.holdRpcResponses?.('yours.delivery'); });
      const beforeReads = await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'));
      await overviewPanel(page).getByRole('button', { name: kind === 'save' ? 'Save “Coming up” settings' : 'Send now', exact: true }).press('Enter');
      const original = await overviewTime(page).elementHandle();
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      for (const phase of ['write', 'confirmation'] as const) {
        await expect(overviewTime(page)).toBeDisabled(); await overviewTimezoneLink(page).press('Enter');
        await expect.poll(() => dialogs).toHaveLength(phase === 'write' ? 1 : 2); await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
        await expect(overviewTimezoneLink(page)).toBeFocused(); expect(await original!.evaluate(input => input.isConnected)).toBe(true);
        if (phase === 'write') {
          expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
          await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(beforeReads + 1);
        }
      }
      expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.delivery'))).toBe(1);
      await expect(overviewPanel(page).getByRole('status')).toContainText(kind === 'save' ? '“Coming up” settings saved.' : 'Checked.');
      expect(await overviewWouldBlockUnload(page)).toBe(false); await overviewTimezoneLink(page).press('Enter'); await expectOverviewTimezone(page);
      expect(dialogs).toEqual([overviewWorkPrompt, overviewWorkPrompt]);
      expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(1);
    });
  }

  for (const field of ['How often', 'Day', 'Time', 'How far ahead', 'Also send “Due today” on the day something is due'] as const) {
    test(`Coming up reverted ${field} leaves without an unsaved warning at ${width}px`, async ({ page }) => {
      await openOverviewSettings(page, width); const control = overviewPanel(page).getByLabel(field, { exact: true });
      const original = await control.elementHandle();
      if (field === 'How often') await control.selectOption('daily');
      else if (field === 'Day') await control.selectOption('4');
      else if (field === 'Time') await control.fill('10:30');
      else if (field === 'How far ahead') await control.selectOption('14');
      else await control.uncheck();
      expect(await overviewWouldBlockUnload(page)).toBe(true);
      if (field === 'How often') await control.selectOption('weekly');
      else if (field === 'Day') await control.selectOption('1');
      else if (field === 'Time') await control.fill('08:00');
      else if (field === 'How far ahead') await control.selectOption('7');
      else await control.check();
      expect(await overviewWouldBlockUnload(page)).toBe(false);
      expect(await original!.evaluate(node => node.isConnected)).toBe(true);
      expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([]);
    });
  }

  test(`Coming up partial reverts stay guarded until the whole schedule is restored at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width); const panel = overviewPanel(page);
    await panel.getByLabel('Day', { exact: true }).selectOption('4');
    await panel.getByLabel('How often', { exact: true }).selectOption('daily');
    await overviewTime(page).fill('10:30'); await panel.getByLabel('Also send “Due today” on the day something is due', { exact: true }).uncheck();
    await panel.getByLabel('How often', { exact: true }).selectOption('weekly');
    await panel.getByLabel('Day', { exact: true }).selectOption('1'); await overviewTime(page).fill('08:00');
    expect(await overviewWouldBlockUnload(page)).toBe(true);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
    await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
    await expect(panel.getByLabel('Also send “Due today” on the day something is due', { exact: true })).not.toBeChecked();
    await panel.getByLabel('Also send “Due today” on the day something is due', { exact: true }).check(); expect(await overviewWouldBlockUnload(page)).toBe(false);
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
    await page.reload(); await page.waitForFunction(() => window.__app?.ready === true); await expect(overviewTime(page)).toHaveValue('08:00');
    expect(dialogs).toEqual([overviewDraftPrompt]); expect(await overviewWouldBlockUnload(page)).toBe(false);
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([overviewDraftPrompt]);
  });

  for (const [segment, index, originalValue] of [['hour', 0, '08'], ['minute', 1, '00']] as const) {
    test(`Coming up reverts keep an incomplete ${segment} guarded until its saved value is restored at ${width}px`, async ({ page }) => {
      await openOverviewSettings(page, width); const field = overviewTime(page);
      const selectSegment = async () => {
        await field.focus(); for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowLeft');
        for (let step = 0; step < index; step++) await page.keyboard.press('ArrowRight');
      };
      await selectSegment(); await page.keyboard.press('Backspace'); const original = await field.elementHandle();
      const frequency = overviewPanel(page).getByLabel('How often', { exact: true });
      await frequency.selectOption('daily'); await frequency.selectOption('weekly');
      expect(await field.evaluate((input: HTMLInputElement) => input.validity.badInput && input.value === '')).toBe(true);
      expect(await overviewWouldBlockUnload(page)).toBe(true);
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); expect(await original!.evaluate(node => node.isConnected)).toBe(true);
      await selectSegment(); await page.keyboard.type(originalValue); await expect(field).toHaveValue('08:00');
      expect(await overviewWouldBlockUnload(page)).toBe(false);
      expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
      await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([overviewDraftPrompt]);
    });
  }

  test(`Coming up navigation protects a draft through cancelled and accepted native reloads at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width); const field = overviewTime(page);
    await field.fill('10:30'); const original = await field.elementHandle();
    const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.type()); void (accept ? dialog.accept() : dialog.dismiss()); });
    await page.evaluate(() => { window.location.reload(); });
    await expect.poll(() => dialogs).toEqual(['beforeunload']);
    await expect(field).toHaveValue('10:30');
    expect(await original!.evaluate(node => node.isConnected && node === document.querySelector('[data-situation-delivery] input[name="time"]'))).toBe(true);
    accept = true; await page.reload(); await page.waitForFunction(() => window.__app?.ready === true);
    await expect(field).toHaveValue('08:00'); expect(dialogs).toEqual(['beforeunload', 'beforeunload']);
  });

  test(`Coming up navigation preserves Back history through repeated cancellation at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width);
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    await page.evaluate(() => window.__app.setHash('#settings/notifications/find/coming-up')); await expect(overviewTime(page)).toHaveValue('08:00');
    await overviewTime(page).fill('10:30'); const original = await overviewTime(page).elementHandle();
    const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await page.goBack(); await expect.poll(() => dialogs).toHaveLength(attempt);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(overviewTime(page)).toHaveValue('10:30');
      expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    }
    accept = true; await page.goBack(); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    expect(dialogs).toEqual([overviewDraftPrompt, overviewDraftPrompt, overviewDraftPrompt]);
    await page.goForward(); await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
    await expect(overviewTime(page)).toHaveValue('08:00');
  });

  test(`Coming up navigation still protects edits after Send now succeeds at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width); const field = overviewTime(page);
    await field.fill('10:30'); const original = await field.elementHandle();
    await overviewPanel(page).getByRole('button', { name: 'Send now', exact: true }).press('Enter');
    await expect(overviewPanel(page).getByRole('status')).toContainText('Checked.');
    await expect(field).toHaveValue('10:30');
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
    await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
    expect(await original!.evaluate(node => node.isConnected)).toBe(true);
    await overviewPanel(page).getByRole('button', { name: 'Save “Coming up” settings', exact: true }).press('Enter');
    await expect(overviewPanel(page).getByRole('status')).toHaveText('“Coming up” settings saved.');
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    expect(dialogs).toEqual([overviewDraftPrompt]);
  });

  test(`Coming up navigation keeps an unsaved schedule when leaving is declined at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width);
    const panel = overviewPanel(page), field = overviewTime(page);
    await panel.getByLabel('Day', { exact: true }).selectOption('4');
    await panel.getByLabel('How often', { exact: true }).selectOption('daily');
    await panel.getByLabel('Also send “Due today” on the day something is due', { exact: true }).uncheck();
    await field.fill('10:30'); await field.focus(); const original = await field.elementHandle();
    const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
    expect(await overviewWouldBlockUnload(page)).toBe(true);
    await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
    await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(field).toBeFocused();
    await expect(field).toHaveValue('10:30');
    await expect(panel.getByLabel('How often', { exact: true })).toHaveValue('daily');
    await expect(panel.getByLabel('Day', { exact: true })).toHaveValue('4');
    await expect(panel.getByLabel('Also send “Due today” on the day something is due', { exact: true })).not.toBeChecked();
    expect(await original!.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
    accept = true; await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    expect(dialogs).toEqual([overviewDraftPrompt, overviewDraftPrompt]);
    await page.evaluate(() => window.__app.setHash('#settings/notifications/find/coming-up')); await expect(field).toHaveValue('08:00');
  });

  test(`Coming up navigation allows untouched and confirmed schedules without a prompt at ${width}px`, async ({ page }) => {
    await openOverviewSettings(page, width);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    expect(await overviewWouldBlockUnload(page)).toBe(false);
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    await page.evaluate(() => window.__app.setHash('#settings/notifications/find/coming-up')); await expect(overviewTime(page)).toHaveValue('08:00');
    await overviewTime(page).fill('10:30');
    await overviewPanel(page).getByRole('button', { name: 'Save “Coming up” settings', exact: true }).press('Enter');
    await expect(overviewPanel(page).getByRole('status')).toHaveText('“Coming up” settings saved.');
    expect(await overviewWouldBlockUnload(page)).toBe(false);
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    expect(dialogs).toEqual([]);
  });

  for (const kind of ['save', 'send'] as const) {
    test(`Coming up navigation guards a pending ${kind} through its confirmation read at ${width}px`, async ({ page }) => {
      await openOverviewSettings(page, width);
      if (kind === 'save') await overviewTime(page).fill('10:30');
      await page.evaluate(() => { window.__app.holdRpcResponses?.('yours.change'); window.__app.holdRpcResponses?.('yours.delivery'); });
      const before = await page.evaluate(() => ({ writes: window.__app.rpcCallCount('yours.change'), reads: window.__app.rpcCallCount('yours.delivery') }));
      const original = await overviewTime(page).elementHandle();
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await overviewPanel(page).getByRole('button', { name: kind === 'save' ? 'Save “Coming up” settings' : 'Send now', exact: true }).press('Enter');
      await expect(overviewTime(page)).toBeDisabled(); expect(await overviewWouldBlockUnload(page)).toBe(true);
      await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewWorkPrompt]);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
      expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
      await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(before.reads + 1);
      await expect(overviewTime(page)).toBeDisabled(); expect(await overviewWouldBlockUnload(page)).toBe(true);
      await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewWorkPrompt, overviewWorkPrompt]);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u);
      expect(await original!.evaluate(node => node.isConnected && node === document.querySelector('[data-situation-delivery] input[name="time"]'))).toBe(true);
      expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.delivery'))).toBe(1);
      await expect(overviewPanel(page).getByRole('status')).toContainText(kind === 'save' ? '“Coming up” settings saved.' : 'Checked.');
      expect(await overviewWouldBlockUnload(page)).toBe(false);
      expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before.writes + 1);
      await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
      expect(dialogs).toEqual([overviewWorkPrompt, overviewWorkPrompt]);
    });

    for (const phase of ['write', 'confirmation'] as const) {
      test(`Coming up navigation ignores a late ${kind} ${phase} reply after an accepted leave at ${width}px`, async ({ page }) => {
        await openOverviewSettings(page, width);
        if (kind === 'save') await overviewTime(page).fill('10:30');
        await page.evaluate(() => window.__app.holdRpcResponses?.('yours.change'));
        const original = await overviewTime(page).elementHandle();
        const beforeReads = await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'));
        if (phase === 'confirmation') await page.evaluate(() => window.__app.holdRpcResponses?.('yours.delivery'));
        await overviewPanel(page).getByRole('button', { name: kind === 'save' ? 'Save “Coming up” settings' : 'Send now', exact: true }).press('Enter');
        await expect(overviewTime(page)).toBeDisabled();
        if (phase === 'confirmation') {
          expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.change'))).toBe(1);
          await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(beforeReads + 1);
        }
        const dialogs: string[] = []; let accept = true;
        page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
        await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
        expect(dialogs).toEqual([overviewWorkPrompt]);
        expect(await original!.evaluate(node => node.isConnected)).toBe(false);
        await page.evaluate(() => window.__app.setHash('#settings/notifications/find/coming-up'));
        if (phase === 'confirmation') {
          await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(beforeReads + 2);
          expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('yours.delivery', 1))).toBe(1);
        }
        await expect(overviewTime(page)).toBeEnabled();
        await overviewTime(page).fill('11:45'); await overviewTime(page).focus(); const fresh = await overviewTime(page).elementHandle();
        const currentReads = await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'));
        expect(await page.evaluate(method => window.__app.releaseRpcResponses?.(method), phase === 'write' ? 'yours.change' : 'yours.delivery')).toBe(1);
        await expect(overviewTime(page)).toHaveValue('11:45'); await expect(overviewTime(page)).toBeFocused();
        expect(await fresh!.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
        expect(await page.evaluate(() => window.__app.rpcCallCount('yours.delivery'))).toBe(currentReads);
        accept = false; await leaveOverviewSettings(page);
        await expect.poll(() => dialogs).toEqual([overviewWorkPrompt, overviewDraftPrompt]);
        await expect(overviewTime(page)).toHaveValue('11:45');
      });
    }
  }

  for (const [segment, index, typed, expected] of [['hour', 0, '10', '10:30'], ['minute', 1, '45', '09:45']] as const) {
    test(`Coming up navigation retains an incomplete native ${segment} edit after cancellation at ${width}px`, async ({ page }) => {
      await openOverviewSettings(page, width); const field = overviewTime(page);
      const selectSegment = async () => {
        await field.focus(); for (let step = 0; step < 4; step++) await page.keyboard.press('ArrowLeft');
        for (let step = 0; step < index; step++) await page.keyboard.press('ArrowRight');
      };
      await field.fill('09:30'); await selectSegment(); await page.keyboard.press('Backspace');
      expect(await field.evaluate((input: HTMLInputElement) => input.validity.badInput && input.value === '')).toBe(true);
      const original = await field.elementHandle();
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      expect(await overviewWouldBlockUnload(page)).toBe(true);
      await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual([overviewDraftPrompt]);
      await expect(page).toHaveURL(/#settings\/notifications\/find\/coming-up$/u); await expect(field).toBeFocused();
      expect(await original!.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
      expect(await field.evaluate((input: HTMLInputElement) => input.validity.badInput && input.value === '')).toBe(true);
      await selectSegment(); await page.keyboard.type(typed); await expect(field).toHaveValue(expected);
    });
  }
}

test('Approval & notifications opens one editor at a time and links shared assets to Yours', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const section = page.locator('[data-recued-settings-section="notifications"]');
  await expect(section.getByRole('heading', { level: 3 })).toHaveText(['Channels', 'Your secret phrase']);
  await section.getByRole('tab', { name: 'Household', exact: true }).click();
  await expect(section.getByRole('heading', { level: 3 })).toHaveText(['Reminders for shared assets']);
  await expect(section.locator('[data-household-delivery] h4')).toHaveText(['Post them in a Telegram group', 'Show their tasks on a Home Assistant to-do list']);
  // The card names its assets and links to them, so it reads as the assets' setting.
  const shared = section.locator('[data-household-shared]');
  await expect(shared).toHaveText('No asset is shared yet. To share one, edit it in your assets and set Who sees its reminders to Me and my household.');
  await shared.getByRole('link', { name: 'your assets', exact: true }).click();
  await expect(page.locator('[data-recued-yours]')).toBeVisible();
});

test('Approval & notifications says first, not in a footnote, when nothing reaches your phone', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready&phone=none#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const callout = page.locator('[data-recued-notifications-phone-callout]');
  await expect(callout).toContainText('Nothing reaches your phone yet.');
  await expect(callout.getByRole('link', { name: 'Connections', exact: true })).toHaveAttribute('href', '#connections');
  // It sits above every channel, where the page is read first.
  const top = (await callout.boundingBox())!.y; const list = (await page.locator('[data-recued-notifications-panel] .notif-list').boundingBox())!.y;
  expect(top).toBeLessThan(list);
  // ⛔ With Telegram on and carrying no reminder, "turn on a channel" would be wrong: it says why.
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready&phone=telegram#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(callout).toHaveText('Reminders don’t reach your phone yet. Telegram is on, but its connection isn’t set to reach only you: check it in Connections.');
  await expect(callout.getByRole('link', { name: 'Connections', exact: true })).toHaveAttribute('href', '#connections');
});

test('Approval & notifications offers a Home Assistant connection’s to-do lists by name', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready&household_lists=1#settings/notifications/find/household-delivery`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const panel = page.locator('[data-household-delivery]');
  await panel.getByLabel('Home Assistant connection', { exact: true }).selectOption('0');
  const menu = panel.getByLabel('To-do list', { exact: true });
  await expect(menu.locator('option')).toHaveText(['Choose a list', 'Chores', 'Household']);
  await expect(panel.getByLabel('To-do list ID', { exact: true })).toBeHidden();
  await menu.selectOption('todo.chores'); await panel.getByRole('button', { name: 'Save to-do list', exact: true }).click();
  await expect(panel.locator('[data-household-status]')).toHaveText('Home Assistant list saved.');
  // Read again after the save, the menu shows the list that was saved.
  await expect(menu).toHaveValue('todo.chores');
});

test('Approval & notifications names the shared assets, each opening its asset', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=parts&notifications=ready#settings/notifications/find/household-delivery`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const shared = page.locator('[data-recued-settings-section="notifications"] [data-household-shared]');
  await expect(shared).toHaveText('Shared now: House. To change one, edit it in your assets.');
  await shared.getByRole('link', { name: 'House', exact: true }).click();
  await expect(page.locator('[data-recued-yours]').getByRole('heading', { name: 'House', exact: true, level: 2 })).toBeVisible();
});

test('Approval & notifications saves the “Coming up” settings and shows its last sent values', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications/find/coming-up`);
  const panel = page.locator('[data-situation-delivery]');
  await panel.getByLabel('Day', { exact: true }).selectOption('4');
  await panel.getByLabel('How often', { exact: true }).selectOption('daily');
  await panel.getByLabel('Time', { exact: true }).fill('10:30');
  await panel.getByLabel('Also send “Due today” on the day something is due', { exact: true }).uncheck();
  await panel.getByRole('button', { name: 'Send now', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toContainText('Checked.');
  await expect(panel.getByLabel('How often', { exact: true })).toHaveValue('daily');
  await expect(panel.getByLabel('Day', { exact: true })).toHaveValue('4');
  await expect(panel.getByLabel('Time', { exact: true })).toHaveValue('10:30');
  await expect(panel.getByLabel('Also send “Due today” on the day something is due', { exact: true })).not.toBeChecked();
  await panel.getByRole('button', { name: 'Save “Coming up” settings', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('“Coming up” settings saved.');
  await expect(panel.getByRole('button', { name: 'Save “Coming up” settings', exact: true })).toBeFocused();
  await expect(panel.getByLabel('Time', { exact: true })).toHaveValue('10:30');
  await expect(panel.getByLabel('How often', { exact: true })).toHaveValue('daily');
  await panel.getByRole('button', { name: 'Send now', exact: true }).click();
  await panel.getByText('What it sent', { exact: true }).click(); await expect(panel).toContainText('Lisbon trip · Passport expiry');
});

// D-340 slice 2 — once the streams took over, the Agenda and Coming up are their parts, set on Today
// with Close the day: the page keeps one note where the Agenda's card was, linking there.
test('Approval & notifications points to Today once the streams took over the Agenda, Coming up and Close the day', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready&streams=1#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(page.getByRole('tab', { name: /^(Agenda|Close the day|Coming up)$/ })).toHaveCount(0);
  const moved = page.locator('[data-agenda-moved]');
  await expect(moved).toBeVisible();
  await expect(moved).toHaveText('Your Agenda, Coming up and Close the day are now part of your daily and weekly streams. Set them on Today.');
  await expect(moved.getByRole('link', { name: 'Set them on Today', exact: true })).toHaveAttribute('href', '#today/stream');
  await expect(page.locator('[data-situation-agenda] h3')).toHaveText('Daily stream');
  await expect(page.locator('[data-agenda-editor]')).toBeHidden();
  await expect(page.locator('[data-situation-delivery]')).toHaveCount(0);
  await expect(page.locator('[data-situation-close-day]')).toHaveCount(0);
  // Removed schedules cannot become keyboard stops or leave an empty editor.
  const household = page.getByRole('tab', { name: 'Household', exact: true });
  await page.getByRole('tab', { name: 'Channels', exact: true }).press('End');
  await expect(household).toBeFocused();
  await expect(page.getByLabel('Household group', { exact: true })).toBeVisible();
  await household.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Channels', exact: true })).toBeFocused();
  // Its link opens the streams' settings on Today, from Settings.
  await moved.getByRole('link', { name: 'Set them on Today', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Daily stream' }).getByRole('tab', { name: 'Daily · On' })).toBeVisible();
});
test('Today offers its Daily stream, and the note in Settings opens it there', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&streams=1#today`);
  const opener = page.getByRole('button', { name: 'Daily stream', exact: true });
  await opener.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Daily stream' });
  await expect(dialog.getByRole('tab', { name: 'Daily · On' })).toBeVisible();
  await dialog.getByRole('tabpanel', { name: 'Daily · On' }).getByLabel('Starts preparing at', { exact: true }).fill('06:15');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  await close.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('Your changes are not saved.');
  await close.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.goto(`${HARNESS_URL}?yours=demo&streams=1#today/stream`);
  await expect(page.getByRole('dialog', { name: 'Daily stream' }).getByRole('tab', { name: 'Weekly · Off' })).toBeVisible();
});
// D-340 slice 4 — today's AI suggestions, once they finished, at the top of Today: "Talk it over"
// opens their conversation.
test('Today shows the day\'s AI suggestions at the top, and Talk it over opens their conversation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HARNESS_URL}?yours=demo&streams=1&suggestions=1#today`);
  const block = page.locator('[data-today-suggestions]');
  await expect(block.getByRole('heading', { name: 'Suggestions', exact: true })).toBeVisible();
  await expect(block).toContainText('Leave at 08:10 for the dentist: the A4 is closed.');
  // As written, a line each, and a long word wraps within the page.
  expect(await block.locator('.today-suggestions-text').evaluate(element => (element as HTMLElement).innerText.split('\n').length)).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Above everything else Today lists.
  expect(await page.evaluate(() => {
    const first = document.querySelector('[data-today-group]');
    return first !== null && (document.querySelector('[data-today-suggestions]')!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  })).toBe(true);
  await page.locator('[data-today-view]').screenshot({ path: test.info().outputPath('recued-today-suggestions.png') });
  await block.getByRole('link', { name: 'Talk it over', exact: true }).click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#chat/session/agenda%20suggestions%2F1');
});
test('Today shows no suggestions before they finish', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&streams=1#today`);
  await expect(page.locator('[data-today-view]')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('[data-today-suggestions]')).toHaveCount(0);
});
// D-343 slice 4 (ruling 19) — the evening's card sits under the morning's, until D-340's stream.
test('Approval & notifications puts Close the day between the Agenda and “Coming up” where the server names it', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready&close_day=1#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const tabs = page.getByRole('tablist', { name: 'Notification settings' });
  await expect(tabs.getByRole('tab', { name: /^(Agenda|Close the day|Coming up)$/ })).toHaveText(['Agenda', 'Close the day', 'Coming up']);
  await tabs.getByRole('tab', { name: 'Close the day', exact: true }).click();
  await expect(page.locator('[data-situation-close-day]').getByLabel('Ask me each evening what I did', { exact: true })).toBeVisible();
});
test('Approval & notifications offers the Agenda before “Coming up”, guards it while unsaved, and saves and sends it', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const tabs = page.getByRole('tablist', { name: 'Notification settings' });
  await expect(tabs.getByRole('tab', { name: /^(Agenda|Close the day|Coming up)$/ })).toHaveText(['Agenda', 'Coming up']);
  await tabs.getByRole('tab', { name: 'Agenda', exact: true }).click();
  const agenda = page.locator('[data-situation-agenda]');
  await expect(agenda.getByLabel('Time', { exact: true })).toHaveValue('07:00');
  await agenda.getByLabel('Send me an agenda', { exact: true }).check();
  await agenda.getByLabel('Which day', { exact: true }).selectOption('tomorrow');
  expect(await overviewWouldBlockUnload(page)).toBe(true);
  const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
  await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual(['Discard the unsaved agenda settings?']);
  await expect(page).toHaveURL(/#settings\/notifications\/find\/agenda$/u);
  await agenda.getByRole('button', { name: 'Save agenda settings', exact: true }).click();
  await expect(agenda.getByRole('status')).toHaveText('Agenda settings saved.'); expect(await overviewWouldBlockUnload(page)).toBe(false);
  await agenda.getByRole('button', { name: 'Send now', exact: true }).click();
  await agenda.getByText('What it sent', { exact: true }).click(); await expect(agenda).toContainText('09:00 Morning briefing · prep notes ready');
});

for (const width of [390, 1280]) {
  const openHousehold = async (page: Page) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications/find/household-delivery`);
    await page.waitForFunction(() => window.__app?.ready === true);
    await expect(page.locator('[data-household-delivery]').getByRole('button', { name: 'Save household Telegram', exact: true })).toBeEnabled();
  };
  // A destination's details show only once it is on, so a detail field is
  // reverted on a saved destination rather than beside Off.
  const switchOn = async (page: Page, kind: 'telegram' | 'home_assistant') => {
    const panel = page.locator('[data-household-delivery]');
    if (kind === 'telegram') {
      await panel.getByLabel('Household group', { exact: true }).selectOption('0');
      await panel.getByRole('button', { name: 'Save household Telegram', exact: true }).click();
      await expect(panel.locator('[data-household-status]')).toHaveText('Household Telegram saved.');
    } else {
      await panel.getByLabel('Home Assistant connection', { exact: true }).selectOption('0');
      await panel.getByLabel('To-do list ID', { exact: true }).fill('todo.household');
      await panel.getByRole('button', { name: 'Save to-do list', exact: true }).click();
      await expect(panel.locator('[data-household-status]')).toHaveText('Home Assistant list saved.');
    }
  };
  for (const label of ['Household group', 'Home Assistant connection', 'To-do list ID'] as const) {
    test(`Household draft reverting ${label} leaves without an unsaved warning at ${width}px`, async ({ page }) => {
      await openHousehold(page); const field = page.locator('[data-household-delivery]').getByLabel(label, { exact: true });
      const detail = label === 'To-do list ID' ? 'home_assistant' : null;
      if (detail) await switchOn(page, detail);
      const initial = await field.inputValue(), original = await field.elementHandle(); expect(await overviewWouldBlockUnload(page)).toBe(false);
      if (label === 'Household group' || label === 'Home Assistant connection') await field.selectOption(initial === '' ? '0' : '');
      else await field.fill('todo.edited');
      expect(await overviewWouldBlockUnload(page)).toBe(true);
      if (label === 'Household group' || label === 'Home Assistant connection') await field.selectOption(initial);
      else await field.fill(initial);
      expect(await overviewWouldBlockUnload(page)).toBe(false); expect(await original!.evaluate(node => node.isConnected)).toBe(true);
      expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(detail ? 1 : 0);
      const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([]);
    });
  }

  test(`Household draft partial reverts protect the other form until both are restored at ${width}px`, async ({ page }) => {
    await openHousehold(page); const panel = page.locator('[data-household-delivery]');
    const group = panel.getByLabel('Household group', { exact: true });
    const connection = panel.getByLabel('Home Assistant connection', { exact: true }), entity = panel.getByLabel('To-do list ID', { exact: true });
    const before = { group: await group.inputValue(), connection: await connection.inputValue(), entity: await entity.inputValue() };
    await group.selectOption('0'); await connection.selectOption('0'); await entity.fill('todo.edited');
    await group.selectOption(before.group); expect(await overviewWouldBlockUnload(page)).toBe(true);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leaveOverviewSettings(page); await expect.poll(() => dialogs).toEqual(['Discard the unsaved household delivery settings?']);
    await expect(page).toHaveURL(/#settings\/notifications\/find\/household-delivery$/u); await expect(entity).toHaveValue('todo.edited'); await expect(connection).toHaveValue('0');
    await entity.fill(before.entity); expect(await overviewWouldBlockUnload(page)).toBe(true);
    await connection.selectOption(before.connection); expect(await overviewWouldBlockUnload(page)).toBe(false);
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
    await page.reload(); await page.waitForFunction(() => window.__app?.ready === true); await expect(group).toHaveValue(before.group);
    expect(dialogs).toEqual(['Discard the unsaved household delivery settings?']); expect(await overviewWouldBlockUnload(page)).toBe(false);
    await leaveOverviewSettings(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toHaveLength(1);
  });
}

test('Household Telegram saves an enrolled group, separately from private channels, as a group that only reads', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications/find/household-delivery`);
  const panel = page.locator('[data-household-delivery]'); const telegram = panel.locator('[data-household-telegram]');
  // D-325 §15.7 (2026-10-24) — the group only receives: nobody to add, invite or let answer.
  await expect(telegram).toContainText('Nobody answers them there: you mark them done in Recued.');
  await panel.getByLabel('Household group', { exact: true }).selectOption('0');
  const save = panel.getByRole('button', { name: 'Save household Telegram', exact: true }); await save.focus(); await page.keyboard.press('Enter');
  await expect(panel.getByRole('status')).toHaveText('Household Telegram saved.'); await expect(save).toBeFocused();
  await expect(telegram.getByRole('button')).toHaveText(['Save household Telegram']); await expect(telegram.locator('input')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(1);
  await panel.getByLabel('Household group', { exact: true }).selectOption(''); await save.click();
  await expect(panel.getByRole('status')).toHaveText('Household Telegram saved.');
  await expect(panel.getByLabel('Household group', { exact: true })).toHaveValue('');
});
test('Household lists preserve the other delivery form’s unsaved selection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 }); await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications/find/household-delivery`);
  const panel = page.locator('[data-household-delivery]');
  await panel.getByRole('button', { name: 'Telegram group', exact: true }).click();
  await expect(panel.getByLabel('Household group', { exact: true })).toBeFocused();
  await panel.getByLabel('Household group', { exact: true }).selectOption('0');
  await panel.getByRole('button', { name: 'Home Assistant', exact: true }).press('Enter');
  await expect(panel.getByLabel('Home Assistant connection', { exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
  await panel.getByLabel('Home Assistant connection', { exact: true }).selectOption('0'); await panel.getByLabel('To-do list ID', { exact: true }).fill('todo.household');
  await panel.getByRole('button', { name: 'Save to-do list', exact: true }).click();
  await expect(panel.locator('[data-household-status]')).toHaveText('Home Assistant list saved.');
  await expect(panel.getByLabel('Household group', { exact: true })).toHaveValue('0');
  await panel.getByRole('button', { name: 'Save household Telegram', exact: true }).click();
  await expect(panel.locator('[data-household-status]')).toHaveText('Household Telegram saved.');
  await expect(panel.getByLabel('To-do list ID', { exact: true })).toHaveValue('todo.household');
});

test('Household catches up on a group chosen elsewhere while Settings was away', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&notifications=ready#settings/notifications/find/household-delivery`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const group = page.locator('[data-household-delivery]').getByLabel('Household group', { exact: true });
  await expect(group).toHaveValue('');
  await page.evaluate(() => { location.hash = '#yours/assets'; }); await expect(page.locator('[data-recued-yours]')).toBeVisible();
  await page.evaluate(() => { window.__householdFixture!.setGroup(true); location.hash = '#settings/notifications/find/household-delivery'; });
  await expect(group).toHaveValue('0');
});
test('An owner class draft adds and edits a typed rule without changing an asset', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/assets/classes`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Create class', exact: true }).click();
  let form = route.locator('[data-yours-editor]'); await form.getByLabel('Name', { exact: true }).fill('Membership');
  await form.getByRole('button', { name: 'Add date field', exact: true }).click(); await form.getByLabel('Date field name', { exact: true }).fill('Expires on');
  await form.getByRole('button', { name: 'Add preset rule', exact: true }).click();
  form = route.locator('[data-yours-editor]'); await form.getByLabel('Title', { exact: true }).fill('Renew membership');
  await form.getByLabel('Asset date', { exact: true }).selectOption('expires_on'); await form.getByRole('button', { name: 'Keep rule in draft', exact: true }).click();
  form = route.locator('[data-yours-editor]'); await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Membership');
  await form.getByRole('button', { name: 'Save', exact: true }).click(); await expect(route.getByRole('heading', { name: 'Membership · v1', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('work_entity.upsert'))).toBe(0);
});

test('An asset attaches an existing file, opens the real preview, and removes only the reference', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Browse files', exact: true }).click();
  // `files` is the Data tab's name; an unknown tab falls back to Contacts.
  await expect(route.getByRole('link', { name: 'Upload a file', exact: true })).toHaveAttribute('href', '#data/files');
  await route.getByRole('button', { name: 'Attach', exact: true }).click();
  const attachment = route.locator('[data-yours-document]');
  await expect(attachment.getByRole('heading', { name: 'Passport receipt.txt', exact: true })).toBeVisible();
  await expect(attachment).toContainText('text/plain · 16 B');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.attachments.preview'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.read'))).toBe(0);
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Receipt');
  await route.getByLabel('Applies to (optional)', { exact: true }).fill('Ana’s passport renewal');
  await route.getByLabel('Document revision (optional)', { exact: true }).fill('October 2026');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(route.locator('[data-yours-file-panel]')).toContainText('Ana’s passport renewal');
  await expect(attachment).toContainText('October 2026');
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(attachment).toContainText('October 2026');
  await expect(route.locator('dt').filter({ hasText: /^document details$/ })).toHaveCount(0);
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await expect(route.getByLabel('Attributes field name', { exact: true })).toHaveCount(0);
  await route.locator('[data-yours-asset-more]>summary').click();
  await route.getByRole('button', { name: 'Add attribute', exact: true }).click();
  await route.getByLabel('Attributes field name', { exact: true }).fill('document_details');
  await route.getByLabel('Attributes value', { exact: true }).fill('overwrite');
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('Use Document details on the attached file');
  await route.getByLabel('Attributes field name', { exact: true }).fill('colour');
  await route.getByLabel('Attributes value', { exact: true }).fill('blue');
  await route.getByLabel('Name', { exact: true }).fill('Ana’s current passport');
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(attachment).toContainText('October 2026');
  await route.getByRole('button', { name: 'Preview file', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'File preview', exact: true }); await expect(preview).toContainText('Passport receipt');
  await preview.getByRole('button', { name: 'Close preview', exact: true }).click(); await route.getByRole('button', { name: 'Remove attachment', exact: true }).click();
  await expect(route.locator('[data-yours-document-editor]')).toContainText('The original file stays in Files.');
  await route.getByRole('button', { name: 'Remove from asset', exact: true }).click();
  await expect(route.getByText('No attached files.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.mutate'))).toBe(0);
});

test('Unavailable file metadata can be retried without losing document edits or downloading content', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=retry#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]'); const attachment = route.locator('[data-yours-document]');
  await expect(attachment).toContainText('File details unavailable.');
  await attachment.getByRole('button', { name: 'Retry file details', exact: true }).click();
  await expect(attachment.getByRole('heading', { name: 'Passport receipt.txt', exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Manual');
  await expect(route.getByLabel('Document revision (optional)', { exact: true })).toHaveValue('');
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(route.getByLabel('Purpose (optional)', { exact: true })).toHaveValue('Manual');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(attachment).toContainText('Manual');
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(route.locator('[data-yours-file-panel]')).not.toContainText('Manual');
  await expect(attachment).not.toContainText('Manual');
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.attachments.preview'))).toBe(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.read'))).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const mode of ['missing', 'mismatch']) test(`A ${mode} file stays removable and does not display another file’s metadata`, async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=${mode}#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]'); const attachment = route.locator('[data-yours-document]');
  await expect(attachment).toContainText('File details unavailable.');
  await expect(attachment).not.toContainText('Unrelated private file');
  await expect(attachment.getByRole('heading', { name: 'Attached file', exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Remove attachment', exact: true }).click();
  await expect(route.locator('[data-yours-document-editor]')).toContainText('The original file stays in Files.');
  await route.getByRole('button', { name: 'Remove from asset', exact: true }).click();
  await expect(route.getByText('No attached files.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('data.file.mutate'))).toBe(0);
});

test('An ordinary asset edit preserves document details updated after its form opened', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready&yours_concurrent_document=1#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Earlier manual');
  await route.getByLabel('Document revision (optional)', { exact: true }).fill('Edition 2025');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Earlier manual');
  await route.getByRole('button', { name: 'Edit asset', exact: true }).click();
  await route.getByLabel('Name', { exact: true }).fill('Ana’s current passport');
  await route.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Updated elsewhere');
  await expect(route.locator('[data-yours-document]')).toContainText('Edition 2026');
});

test('Document review requires a choice for competing edits and carries forward a newer revision', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready&yours_attachment_change=conflict#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Annual renewal');
  await route.getByLabel('Applies to (optional)', { exact: true }).fill('Ana');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  const review = route.locator('[data-yours-document-editor]');
  await expect(review).toContainText('Keep saved · Edition 2026');
  await expect(review).toContainText('Your change · Ana');
  await expect(review.getByRole('radio', { name: 'Keep saved · Updated elsewhere' })).not.toBeChecked();
  const save = review.getByRole('button', { name: 'Save reviewed details' });
  await save.click();
  await expect(review).toBeVisible();
  await review.getByRole('radio', { name: 'Use draft · Annual renewal' }).check();
  await save.click();
  await expect(route.locator('[data-yours-document]')).toContainText('Annual renewal');
  await expect(route.locator('[data-yours-document]')).toContainText('Edition 2026');
  await expect(route.locator('[data-yours-file-panel]')).toContainText('Ana');
  await expect(route.getByRole('button', { name: 'Passport receipt.txt' })).toBeFocused();
});

test('A lost document save reply is confirmed against the original link without a second change', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready&yours_attachment_change=offline#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Receipt after timeout');
  const writes = () => page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  const before = await writes();
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(route.getByLabel('Purpose (optional)', { exact: true })).toHaveValue('Receipt after timeout');
  await route.getByRole('button', { name: 'Check attachment', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Receipt after timeout');
  expect(await writes()).toBe(before + 1);
});

test('A failed attachment list can be retried and changed details stop a removal for review', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=links-fail-once&yours_attachment_change=conflict#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  const retry = route.getByRole('button', { name: 'Retry attachment list' });
  await expect(retry).toBeVisible();
  await expect(route.getByText('No attached files.', { exact: true })).toHaveCount(0);
  await retry.click();
  await expect(route.locator('[data-yours-document]')).toContainText('Passport receipt.txt');
  await route.getByRole('button', { name: 'Remove attachment', exact: true }).click();
  await route.getByRole('button', { name: 'Remove from asset', exact: true }).click();
  await expect(route.locator('[data-yours-document-editor]')).toContainText('Edition 2026');
  await route.getByRole('button', { name: 'Keep attachment', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Updated elsewhere');
});

test('Older file search responses cannot replace the latest results', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]'); const method = 'data.file.attachments.list';
  await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
  const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
  await route.getByLabel('Find a file to attach', { exact: true }).fill('receipt');
  await route.getByRole('button', { name: 'Browse files', exact: true }).click();
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 1);
  await route.getByLabel('Find a file to attach', { exact: true }).fill('no matching document');
  await route.getByRole('button', { name: 'Browse files', exact: true }).click();
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 2);
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 1), method)).toBe(1);
  await expect(route.getByText('No matching files.', { exact: true })).toBeVisible();
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 0), method)).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.getByText('No matching files.', { exact: true })).toBeVisible();
  await expect(route.getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0);
  await route.getByLabel('Find a file to attach', { exact: true }).fill('receipt');
  await route.getByRole('button', { name: 'Browse files', exact: true }).click();
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 3);
  await route.getByLabel('Find a file to attach', { exact: true }).fill('a different search');
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 0), method)).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0);
});

test('Late file metadata cannot replace a document draft', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready#yours/assets`);
  await page.waitForFunction(() => window.__app?.ready);
  await page.evaluate(() => { window.__app.holdRpcResponses?.('data.file.attachments.get'); location.hash = '#yours/asset/passport/view/files'; });
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByText('Loading file details…', { exact: true })).toBeVisible();
  await route.getByRole('button', { name: 'Edit details', exact: true }).click();
  await route.getByLabel('Purpose (optional)', { exact: true }).fill('Draft manual');
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data.file.attachments.get'))).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.getByLabel('Purpose (optional)', { exact: true })).toHaveValue('Draft manual');
  await route.getByRole('button', { name: 'Save details', exact: true }).click();
  await expect(route.locator('[data-yours-document]')).toContainText('Draft manual');
});

test('Desktop file browsing keeps its controls in view and resets pagination for a new search', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_pages=1&yours_file_details=ready#yours/asset/passport/view/files`);
  const route = page.locator('[data-recued-yours]');
  const attachments = route.locator('[data-yours-document]');
  await route.getByRole('button', { name: 'Attach a file', exact: true }).click();
  const browser = route.locator('[data-yours-file-picker]');
  const query = browser.getByLabel('Find a file to attach', { exact: true });
  const browse = browser.getByRole('button', { name: 'Browse files', exact: true });
  const upload = browser.getByRole('link', { name: 'Upload a file', exact: true });
  const first = browser.getByRole('heading', { name: 'Passport receipt.txt', exact: true });
  const second = page.getByRole('heading', { name: 'Boiler certificate.txt', exact: true });
  const secondRow = browser.getByRole('article').filter({ has: second });
  const more = browser.getByRole('button', { name: 'More files', exact: true });
  await expect(attachments.getByRole('heading', { name: 'Passport receipt.txt', exact: true })).toBeInViewport({ ratio: 1 });
  for (const control of [query, browse, upload]) await expect(control).toBeInViewport({ ratio: 1 });
  await browse.click();
  await expect(first).toBeVisible();
  await more.press('Enter');
  await expect(secondRow.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();
  await expect(first).toHaveCount(1);
  await expect(more).toHaveCount(0);
  await route.getByRole('navigation', { name: 'Asset sections', exact: true }).scrollIntoViewIfNeeded();
  for (const control of [query, browse, upload]) await expect(control).toBeInViewport({ ratio: 1 });
  await query.fill('certificate');
  await browse.click();
  await expect(second).toBeVisible();
  await expect(first).toHaveCount(0);
  await secondRow.getByRole('button', { name: 'Attach', exact: true }).click();
  await expect(attachments).toHaveCount(2);
  await expect(attachments.getByRole('heading', { name: 'Boiler certificate.txt', exact: true })).toBeVisible();
  await expect(attachments.getByRole('button', { name: 'Boiler certificate.txt', exact: true })).toBeFocused();
  await route.getByRole('button', { name: 'Continue search', exact: true }).click();
  await expect(query).toHaveValue('certificate');
  await expect(secondRow).toContainText('Already attached');
  await expect(secondRow.getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0);
});

test('Late file metadata cannot revive an asset page after navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${HARNESS_URL}?yours=demo&yours_file_details=ready#yours/assets`);
  await page.waitForFunction(() => window.__app?.ready);
  await page.evaluate(() => { window.__app.holdRpcResponses?.('data.file.attachments.get'); location.hash = '#yours/asset/passport/view/files'; });
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByText('Loading file details…', { exact: true })).toBeVisible();
  await page.evaluate(() => { location.hash = '#yours/assets'; });
  await expect(assetRowButton(route, 'passport')).toBeVisible();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('data.file.attachments.get'))).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.locator('[data-yours-document]')).toHaveCount(0);
  await expect(assetRowButton(route, 'passport')).toBeVisible();
});

test('A parent is selected by name beyond the loaded asset page and saved explicitly', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]');
  await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
  await expect(route.getByLabel('Parent asset id (blank to detach)', { exact: true })).toHaveCount(0);
  await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  const picker = route.getByRole('combobox', { name: 'Parent asset', exact: true });
  await expect(picker).toHaveValue('Main house'); const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  await picker.fill('Mountain'); await expect(route.getByRole('option', { name: /Mountain cabin/ })).toBeVisible();
  await picker.press('ArrowDown'); await picker.press('Enter'); await expect(picker).toHaveValue('Mountain cabin');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
  await route.getByRole('button', { name: 'Save parent', exact: true }).click();
  await expect(route.getByRole('link', { name: 'Belongs to Mountain cabin', exact: true })).toBeVisible();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Clearing and saving the parent removes only that relationship', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  await route.getByRole('button', { name: 'Clear selection', exact: true }).click();
  await route.getByRole('button', { name: 'Save parent', exact: true }).click();
  await expect(route.getByText('No parent asset.', { exact: true })).toBeVisible();
  await expect(route.getByRole('heading', { name: 'Kitchen boiler', exact: true })).toBeVisible();
  await expect(route).toContainText('CUR001');
  await expect(route.getByRole('link', { name: 'Boiler sensor · part', exact: true })).toBeVisible();
});

test.describe('Asset relationship touch actions', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 780 } });
  test('A tap chooses one of two identically named kits and sharing needs a separate decision', async ({ page }) => {
    await page.setViewportSize({ width: 280, height: 620 });
    await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/lens`);
    const route = page.locator('[data-recued-yours]');
    const edit = route.locator('[data-yours-editor]');
    await route.getByRole('button', { name: 'Change parent' }).tap();
    await expect(edit.getByRole('button', { name: 'Save parent' })).toBeDisabled();
    const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
    await edit.getByRole('combobox').fill('KIT-12');
    await edit.getByRole('option', { name: /KIT-12/ }).tap();
    await expect(edit).toContainText('Camera kit · KIT-47');
    await expect(edit).toContainText('Camera kit · KIT-12');
    await edit.getByRole('button', { name: 'Review change' }).tap();
    await expect(edit).toContainText('Only you receive reminders until a household destination is connected.');
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
    await edit.getByRole('button', { name: 'Share and save' }).tap();
    await expect(route.getByRole('link', { name: 'Belongs to Camera kit · KIT-12' })).toBeVisible();
    await expect(route.getByRole('button', { name: 'Change parent' })).toBeFocused();
  });

  test('Clear, selection, Save and Cancel work with taps', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
    const route = page.locator('[data-recued-yours]');
    await route.getByRole('button', { name: 'Change parent', exact: true }).tap();
    const picker = route.getByRole('combobox', { name: 'Parent asset', exact: true });
    await route.getByRole('button', { name: 'Clear selection', exact: true }).tap();
    await expect(picker).toHaveValue('');
    await route.getByRole('button', { name: 'Save parent', exact: true }).tap();
    await expect(route.getByText('No parent asset.', { exact: true })).toBeVisible();
    await route.getByRole('button', { name: 'Choose parent', exact: true }).tap();
    await picker.fill('Mountain'); await route.getByRole('option', { name: /Mountain cabin/ }).tap();
    await route.getByRole('button', { name: 'Save parent', exact: true }).tap();
    await expect(route.getByRole('link', { name: 'Belongs to Mountain cabin', exact: true })).toBeVisible();
    await route.getByRole('button', { name: 'Change parent', exact: true }).tap();
    await picker.fill('Garden'); await expect(route.getByRole('option', { name: /Garden flat/ })).toBeVisible();
    await route.getByRole('button', { name: 'Cancel', exact: true }).tap();
    await expect(route.getByRole('combobox')).toHaveCount(0);
    await expect(route.getByRole('link', { name: 'Belongs to Mountain cabin', exact: true })).toBeVisible();
  });
});

test('Refresh keeps a draft removal separate from a newer parent and requires another decision', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations&yours_concurrent_parent#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]');
  const edit = route.locator('[data-yours-editor]');
  await route.getByRole('button', { name: 'Change parent' }).click();
  await edit.getByRole('button', { name: 'Remove parent' }).click();
  await expect(edit.getByRole('button', { name: 'Save parent' })).toBeEnabled();
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  await route.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(edit).toContainText('Main house');
  await expect(edit).toContainText('Mountain cabin');
  await edit.getByRole('button', { name: 'Review change' }).click();
  await expect(edit).toContainText('will be removed from Mountain cabin');
  await edit.getByRole('button', { name: 'Keep current parent' }).click();
  await expect(route.getByRole('link', { name: 'Belongs to Mountain cabin' })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
});

test('A timed-out removal checks the original request and never sends another removal', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]');
  await route.getByRole('button', { name: 'Change parent' }).click();
  await route.getByRole('button', { name: 'Remove parent' }).click();
  await page.evaluate(() => {
    let request: string | undefined;
    Object.assign(window, { __connectionsFixture: (method: string, args: { action?: string; request_id?: string; parent_id?: string | null }) => {
      if (method !== 'yours.change') return;
      if (args.action === 'asset.edit') {
        request = args.request_id;
        return { error: { code: 'timeout', message: 'Response timed out' } };
      }
      if (args.action === 'asset.parent.resolve' && request && request === args.request_id && args.parent_id === null)
        return { result: { parent_resolution: 'saved' } };
    } });
  });
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
  await route.getByRole('button', { name: 'Save parent' }).click();
  await route.getByRole('button', { name: 'Check parent' }).click();
  await expect(route).toContainText('Your change saved.');
  await route.getByRole('button', { name: 'Keep current parent' }).click();
  await expect(route.getByText('No parent asset.', { exact: true })).toBeVisible();
  await expect(route.getByRole('button', { name: 'Choose parent' })).toBeFocused();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before + 2);
});

test('Relationship search is transient while a chosen relationship keeps the discard guard', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  await route.getByRole('combobox', { name: 'Parent asset', exact: true }).fill('Mountain');
  await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  await route.getByRole('combobox', { name: 'Parent asset', exact: true }).fill('Mountain');
  await route.getByRole('option', { name: /Mountain cabin/ }).click();
  page.once('dialog', dialog => dialog.accept()); await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
});

test('Parent choices omit the asset itself and its known parts', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  const picker = route.getByRole('combobox', { name: 'Parent asset', exact: true });
  await picker.fill('Boiler sensor'); await expect(route.getByText('No matching assets.', { exact: true })).toBeVisible();
  const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change')); await picker.press('Enter');
  await expect(route.getByRole('alert')).toContainText('Choose parent asset from the matches');
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
  await picker.fill('Kitchen boiler'); await expect(route.getByRole('option')).toHaveCount(1);
  await expect(route.getByRole('option')).toContainText('ALT002'); await expect(route.getByRole('option')).not.toContainText('CUR001');
});

test.describe('Link records', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a tap only selects, the current pair needs serial review and the other record can remove the link', async ({ page }) => {
    await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
    const route = page.locator('[data-recued-yours]');
    const records = route.locator('[data-yours-linked-records]');
    const form = route.locator('[data-yours-asset-links]');
    const before = await page.evaluate(() => window.__app.rpcCallCount('yours.change'));
    await records.getByRole('button', { name: 'Link another record for the same thing' }).click();
    const box = form.getByRole('combobox', { name: 'Other record' });
    const review = form.getByRole('button', { name: 'Review link' });
    const option = form.getByRole('option').filter({ hasText: 'ALT002' });
    await box.fill('Kitchen boiler');
    await option.getByText(/ALT002/).tap();
    await expect(review).toBeEnabled();
    await box.fill('Mountain'); await box.press('Tab');
    await expect(review).toBeDisabled();
    await box.fill('Kitchen boiler'); await option.tap(); await review.tap();
    await expect(form).toContainText('CUR001'); await expect(form).toContainText('ALT002');
    const save = form.getByRole('button', { name: 'Link records', exact: true });
    await expect(save).toBeDisabled();
    expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(before);
    await form.getByRole('checkbox', { name: /serial numbers/ }).check(); await save.click();
    const other = records.getByRole('link', { name: 'Kitchen boiler · ALT002' });
    await expect(other).toHaveAttribute('href', '#yours/asset/boiler-duplicate');
    await expect(route.getByRole('link', { name: 'Kitchen boiler · part' })).toHaveCount(0);
    await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
    await other.click();
    await expect(records.getByRole('link', { name: /CUR001/ })).toBeVisible();
    await records.getByRole('button', { name: 'Remove link' }).click();
    await form.getByRole('button', { name: 'Remove link' }).click();
    await expect(records).toBeVisible();
    await expect(records.getByRole('link')).toHaveCount(0);
    await page.goBack();
    await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
    await expect(records.getByRole('link')).toHaveCount(0);
  });
});

test('Asset relationship searches ignore old responses and replies after Cancel', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  await route.getByRole('combobox', { name: 'Parent asset', exact: true }).focus();
  await expect(route.getByText('More assets match. Type a more specific name to narrow the results.', { exact: true })).toBeVisible();
  const picker = route.getByRole('combobox', { name: 'Parent asset', exact: true }); const method = 'yours.read';
  await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
  const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
  await picker.fill('Mountain'); await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 1);
  await picker.fill('Garden'); await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 2);
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 1), method)).toBe(1);
  await expect(route.getByRole('option', { name: /Garden flat/ })).toBeVisible();
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 0), method)).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.getByRole('option', { name: /Garden flat/ })).toBeVisible();
  await expect(route.getByRole('option', { name: /Mountain cabin/ })).toHaveCount(0);
  await picker.fill('Mountain'); await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 3);
  await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method)).toBe(1);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(route.getByRole('combobox')).toHaveCount(0);
  await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
});

test('Asset relationship search reports read failures and capped matches', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations&yours_asset_search_fail_once=1#yours/asset/boiler-current`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: 'Change parent', exact: true }).click();
  const picker = route.getByRole('combobox', { name: 'Parent asset', exact: true });
  await picker.focus();
  await expect(route.getByText('Asset search unavailable. Try again.', { exact: true })).toBeVisible();
  await expect(picker).toHaveValue('Main house'); await picker.fill('');
  await expect(route.getByText('More assets match. Type a more specific name to narrow the results.', { exact: true })).toBeVisible();
  await picker.fill('Mountain'); await expect(route.getByRole('option', { name: /Mountain cabin/ })).toBeVisible();
  await expect(route.getByText('More assets match. Type a more specific name to narrow the results.', { exact: true })).toHaveCount(0);
});

test('Relationship proposal review resolves saved assets beyond page one and preserves them on save', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/proposals`);
  const route = page.locator('[data-recued-yours]');
  await route.locator('[data-yours-proposal-row="link-review"]').click();
  await route.getByRole('button', { name: 'Review change', exact: true }).click();
  const primary = route.getByRole('combobox', { name: 'Asset', exact: true }); const related = route.getByRole('combobox', { name: 'Related asset', exact: true });
  await expect(primary).toHaveValue('Kitchen boiler'); await expect(related).toHaveValue('Mountain cabin');
  await related.fill('Garden'); await route.getByRole('option', { name: /Garden flat/ }).click();
  await route.getByRole('button', { name: 'Save proposal', exact: true }).click();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
  await route.getByRole('button', { name: 'Review change', exact: true }).click();
  await expect(primary).toHaveValue('Kitchen boiler'); await expect(related).toHaveValue('Garden flat');
  await primary.fill('Garden'); await route.getByRole('option', { name: /Garden flat/ }).click();
  await expect(related).toHaveValue('');
  await route.getByRole('button', { name: 'Save proposal', exact: true }).click();
  await expect(route.getByRole('alert')).toContainText('Choose related asset from the matches');
  page.once('dialog', dialog => dialog.accept()); await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.evaluate(() => { location.hash = '#yours/asset/boiler-current'; });
  await expect(route.getByRole('link', { name: 'Belongs to Main house', exact: true })).toBeVisible();
});

test('A late saved-asset label cannot replace a relationship search query', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/proposals`);
  const route = page.locator('[data-recued-yours]'); const method = 'yours.read';
  await route.locator('[data-yours-proposal-row="link-review"]').click();
  await expect(route.getByRole('button', { name: 'Review change', exact: true })).toBeVisible();
  await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
  const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
  await route.getByRole('button', { name: 'Review change', exact: true }).click();
  const primary = route.getByRole('combobox', { name: 'Asset', exact: true });
  await primary.fill('Mountain');
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBeGreaterThanOrEqual(before + 4);
  await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method);
  await expect(route.getByRole('option', { name: /Mountain cabin/ })).toBeVisible();
  await expect(primary).toHaveValue('Mountain');
  await expect(route.getByRole('combobox', { name: 'Related asset', exact: true })).toHaveValue('Mountain cabin');
  await primary.press('Escape'); await expect(primary).toHaveValue('Kitchen boiler');
  await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
});

test('A delayed saved-asset lookup cannot undo a chosen reference', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=relations#yours/proposals`);
  const route = page.locator('[data-recued-yours]'); const method = 'yours.read';
  await route.locator('[data-yours-proposal-row="link-review"]').click();
  await expect(route.getByRole('button', { name: 'Review change', exact: true })).toBeVisible();
  await page.evaluate(rpc => window.__app.holdRpcResponses?.(rpc), method);
  const before = await page.evaluate(rpc => window.__app.rpcCallCount(rpc), method);
  await route.getByRole('button', { name: 'Review change', exact: true }).click();
  const related = route.getByRole('combobox', { name: 'Related asset', exact: true });
  await related.fill('Garden');
  await expect.poll(() => page.evaluate(rpc => window.__app.rpcCallCount(rpc), method)).toBe(before + 4);
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc, 3), method)).toBe(1);
  await route.getByRole('option', { name: /Garden flat/ }).click();
  expect(await page.evaluate(rpc => window.__app.releaseRpcResponses?.(rpc), method)).toBe(3);
  await expect(route.getByRole('combobox', { name: 'Asset', exact: true })).toHaveValue('Kitchen boiler');
  await expect(related).toHaveValue('Garden flat');
  page.once('dialog', dialog => dialog.accept()); await route.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(route.locator('[data-yours-editor]')).toHaveCount(0);
});

test('Somebody past the first 200 contacts can travel and have an occasion, found by a search', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_trip=1&yours_many_contacts=1#yours/proposals/kind/trip`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: /Casa Limón stay/u }).first().click();
  await route.getByRole('button', { name: 'Choose travellers', exact: true }).click(); const form = page.locator('[data-yours-editor]');
  const search = form.getByRole('combobox', { name: 'Traveller not in the list', exact: true }); await search.fill('mira');
  await expect(form.getByRole('option', { name: /Mira/u })).toBeVisible();
  // Typed and not chosen is nobody yet, so the trip is not saved without her.
  await form.getByRole('button', { name: 'Save and check', exact: true }).click();
  await expect(form.locator('.yours-field-error')).toHaveText('Choose a contact or clear the search.');
  expect(await page.evaluate(() => (window as unknown as { __assetRuleWrites: unknown[] }).__assetRuleWrites)).toEqual([]);
  await search.fill('mir'); await form.getByRole('option', { name: /Mira/u }).click();
  await expect(form.getByRole('checkbox', { name: 'Mira', exact: true })).toBeChecked(); await expect(search).toHaveValue('');
  await expect(form.locator('.yours-field-error')).toHaveCount(0);
  await form.getByRole('button', { name: 'Save and check', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __assetRuleWrites: unknown[] }).__assetRuleWrites)).toMatchObject([{ action: 'proposal.edit', id: 'trip',
    payload: { trip: { travellers: ['mira'] } } }]);
  await page.goto(`${HARNESS_URL}?yours=demo&yours_many_contacts=1#yours/occasions`);
  await page.locator('[data-recued-yours]').getByRole('button', { name: 'Create occasion', exact: true }).first().click();
  await form.getByRole('combobox', { name: 'Person not in the list', exact: true }).fill('mira'); await form.getByRole('option', { name: /Mira/u }).click();
  await expect(form.getByLabel('Person', { exact: true })).toHaveValue('mira');
});

test('Proposal kind filters survive their route and leave the underlying proposal waiting', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo#yours/proposals`);
  const route = page.locator('[data-recued-yours]'); await route.getByLabel('Proposal kind', { exact: true }).selectOption('rule');
  await expect(page).toHaveURL(/#yours\/proposals\/kind\/rule$/);
  await expect(route.getByLabel('Proposal kind', { exact: true })).toHaveValue('rule'); await expect(route.getByText('No proposals match this kind.', { exact: true })).toBeVisible();
  await route.getByLabel('Proposal kind', { exact: true }).selectOption('');
  await expect(route.getByRole('button', { name: 'LG television', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__app.rpcCallCount('yours.change'))).toBe(0);
});

test('"Who is travelling?" starts from what the booking says, so the owner only names who goes', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?yours=demo&yours_trip=1#yours/proposals/kind/trip`);
  const route = page.locator('[data-recued-yours]'); await route.getByRole('button', { name: /Casa Limón stay/u }).first().click();
  await route.getByRole('button', { name: 'Choose travellers', exact: true }).click(); const form = page.locator('[data-yours-editor]');
  await expect(form.getByLabel('Destination country', { exact: true })).toHaveValue('Spain');
  await expect(form.getByLabel('Entry date', { exact: true })).toHaveValue('2027-02-14'); await expect(form.getByLabel('Exit date', { exact: true })).toHaveValue('2027-02-21');
  await expect(form.getByText('What is filled in comes from your booking. Change it if your trip is longer.', { exact: true })).toBeVisible();
  await form.getByLabel('Exit date', { exact: true }).fill('2027-02-23'); await form.getByRole('checkbox', { name: 'Ana', exact: true }).check();
  await form.getByRole('button', { name: 'Save and check', exact: true }).click(); await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __assetRuleWrites: unknown[] }).__assetRuleWrites)).toMatchObject([{ action: 'proposal.edit', id: 'trip',
    payload: { trip: { subject: { collection: 'booking', id: 'stay' }, travellers: ['ana'], destination_country: 'ES', entry_on: '2027-02-14', exit_on: '2027-02-23' } } }]);
});
