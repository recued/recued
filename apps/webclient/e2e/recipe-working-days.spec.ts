import Database from 'better-sqlite3';
import { expect, test, type Page } from '@playwright/test';
import { SERVER_HEARTBEAT_INTERVAL_MS } from '@recued/contracts';
import { makeScheduleHandlers, type ScheduleHandlerDeps } from '../../../backend/server/src/schedule-handler.js';
import { createScheduleStore } from '../../../backend/server/src/schedule-store.js';
import type { WsClient } from '../../../backend/server/src/ws-server.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles', viewport: { width: 390, height: 750 } });

const schedulesHref = `${HARNESS_URL}?automation=dishes#automation/schedules`;
const mountSchedules = async (page: Page, db: Database.Database, time: string, reviewBookingClosures?: ScheduleHandlerDeps['reviewBookingClosures']) => {
  const store = createScheduleStore(db);
  const now = Date.parse(time);
  const owner: WsClient = { ws: null, instance_id: 'working-days-owner', client_kind: 'webclient',
    realm: 'test', display_name: 'Owner', connected_at: 0 };
  const { handlers } = makeScheduleHandlers({
    store, instanceId: 'fixture', now: () => now, serverTimeZone: () => 'Asia/Hong_Kong',
    localAutomationOwner: client => client.instance_id === owner.instance_id ? 'owner' : '',
    reviewBookingClosures,
  })!;
  await page.exposeFunction('__workingDaysRpc', async (method: string, args: never) => {
    if (method === 'recipe.list') return { result: { recipes: [['daily-brief', 'Daily brief'], ['month-close', 'Month close']]
      .map(([recipe_id, name]) => ({
        recipe_id, publisher_id: 'recued-core', version: 1, recipe_hash: 'fixture',
        recipe: { recipe_id, version: 1, ttl: 0, variables: {}, output: { render: [] },
          metadata: { name, description: '', author: 'owner', supported_platforms: [] } },
      })) } };
    if (!Object.hasOwn(handlers, method)) return undefined;
    try { return { result: await handlers[method as keyof typeof handlers](args, owner) }; }
    catch (failure) {
      return { error: { code: (failure as { code?: string }).code ?? 'unavailable',
        message: failure instanceof Error ? failure.message : String(failure) } };
    }
  });
  await page.addInitScript((heartbeatInterval) => {
    Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __workingDaysRpc(method: string, args: unknown): Promise<unknown> }).__workingDaysRpc(method, args),
    });
    window.setInterval(() => {
      window.__app?.fireMessage({ type: 'server_heartbeat', ts: Date.now() });
    }, heartbeatInterval);
  }, SERVER_HEARTBEAT_INTERVAL_MS);
  await page.clock.setFixedTime(now);
  await page.goto(schedulesHref);
  await expect(page.getByText(/^No schedules yet\./)).toBeVisible();
  return store;
};

const openWorkingDaySchedule = async (page: Page, recipe: string) => {
  await page.getByRole('button', { name: 'Add schedule', exact: true }).click();
  await page.getByLabel('Schedule type', { exact: true }).selectOption('recipe');
  await page.getByRole('combobox', { name: 'Choose a recipe to automate' }).fill(recipe);
  await page.getByRole('option', { name: new RegExp(recipe) }).click();
  const modal = page.getByRole('dialog', { name: 'Run a Recipe' });
  await modal.getByRole('combobox', { name: 'Run on a schedule' }).selectOption({ label: 'Last working day' });
  return modal;
};

test('creates and edits a working-day recipe schedule using the server zone and closed dates', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const store = await mountSchedules(page, db, '2026-05-01T00:00:00Z');
    const modal = await openWorkingDaySchedule(page, 'Daily brief');
    const time = modal.getByLabel('Run at', { exact: true });
    await time.fill('10:15');
    const dates = modal.getByLabel('Closed dates (optional)', { exact: true });
    await dates.fill('2026-05-29');
    const preview = modal.getByRole('status').filter({ hasText: 'Asia/Hong_Kong' });
    await expect(preview).toContainText(/Thursday 28 May.*10:15/);
    await expect(preview.getByRole('listitem')).toHaveCount(3);
    await expect(dates).toBeFocused();
    await modal.getByRole('button', { name: 'Add schedule', exact: true }).click();
    await expect(modal.getByRole('button', { name: 'Edit timing', exact: true })).toBeVisible();

    const [created] = store.list();
    expect(created).toMatchObject({ cron_expression: '15 10 LW * *', working_day_closed_dates: ['2026-05-29'],
      time_zone: 'Asia/Hong_Kong', next_run_at: Date.parse('2026-05-28T02:15:00Z') });
    await modal.getByRole('button', { name: 'Close', exact: true }).click();
    await page.evaluate(id => { window.location.hash = `#automation/schedules/${id}`; }, created!.schedule_id);
    const controls = page.getByRole('region', { name: 'Controls', exact: true });
    await expect(controls).toContainText(/May.*28.*Asia\/Hong_Kong/);
    const savedTiming = page.getByRole('region', { name: 'Timing', exact: true });
    await savedTiming.getByRole('button', { name: 'Edit timing', exact: true }).click();
    await expect(dates).toHaveValue('2026-05-29');
    await expect(time).toHaveValue('10:15');
    await dates.fill('');
    await expect(preview).toContainText(/Friday 29 May.*10:15/);
    await page.setViewportSize({ width: 1120, height: 620 });
    const saveTiming = modal.getByRole('button', { name: 'Save timing', exact: true });
    await saveTiming.focus();
    await page.keyboard.press('Shift+Tab');
    await expect(modal.getByRole('button', { name: 'Cancel edit', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(saveTiming).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(modal.getByRole('button', { name: 'Edit timing', exact: true })).toBeFocused();

    const missed = modal.getByRole('combobox', { name: /^Missed-run policy for schedule / });
    await page.keyboard.press('Shift+Tab');
    await expect(missed).toBeFocused();
    await missed.selectOption('ask');
    await expect.poll(() => store.get(created!.schedule_id)?.missed_policy).toBe('ask');
    await expect(missed).not.toHaveAttribute('aria-disabled', 'true');
    await expect(missed).toHaveValue('ask');
    await expect(missed).toBeFocused();
    expect(store.get(created!.schedule_id)?.working_day_closed_dates).toBeUndefined();
    expect(store.get(created!.schedule_id)?.next_run_at).toBe(Date.parse('2026-05-29T02:15:00Z'));
  } finally { db.close(); }
});

test('reviews linked bookings and shifts both linked schedules after a closure edit', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const store = await mountSchedules(page, db, '2026-12-01T00:00:00Z', (_id, dates) => dates.includes('2026-12-31')
      ? { links: [{ endpoint_id: 'service', name: 'Service bookings', time_zone: 'Asia/Hong_Kong' }],
          appointments: [{ endpoint_id: 'service', booking_id: 'service-appointment', title: 'Service consultation',
            start_at: Date.parse('2026-12-31T02:00:00Z'), end_at: Date.parse('2026-12-31T02:30:00Z') }] }
      : { links: [], appointments: [] });
    const calendars = page.getByRole('button', { name: 'Closure calendars', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Closure calendars', exact: true });
    const review = dialog.getByRole('button', { name: 'Review changes', exact: true });
    const save = dialog.getByRole('button', { name: 'Save calendar', exact: true });
    const calendarName = 'North America statutory holidays and company office closures';
    await calendars.click();
    await dialog.getByRole('textbox', { name: 'Calendar name', exact: true }).fill(calendarName);
    await review.click();
    await save.click();
    await expect(dialog).toBeHidden();

    await page.setViewportSize({ width: 1120, height: 620 });
    for (const name of ['Daily brief', 'Month close']) {
      const modal = await openWorkingDaySchedule(page, name);
      await modal.getByRole('combobox', { name: 'Closure calendar', exact: true }).selectOption({ label: calendarName });
      await expect(modal.getByRole('status').filter({ hasText: 'Asia/Hong_Kong' })).toContainText('Thursday 31 December');
      const scrollport = modal.locator('.run-modal-scroll');
      await expect.poll(() => scrollport.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await modal.getByRole('button', { name: 'Add schedule', exact: true }).click();
      await expect(modal.getByRole('button', { name: 'Edit timing', exact: true })).toBeVisible();
      await modal.getByRole('button', { name: 'Close', exact: true }).click();
    }
    expect(store.list()).toHaveLength(2);
    expect(store.list().every(row => row.next_run_at === Date.parse('2026-12-31T01:00:00Z'))).toBe(true);

    await page.setViewportSize({ width: 390, height: 750 });
    await calendars.click();
    await dialog.getByRole('combobox', { name: 'Saved calendar', exact: true }).selectOption({ label: calendarName });
    await dialog.getByRole('textbox', { name: 'Closed dates', exact: true }).fill('2026-12-31');
    await review.click();
    const changes = dialog.getByRole('list', { name: 'Upcoming run changes' }).getByRole('listitem');
    await expect(changes).toHaveCount(2);
    await expect(changes.filter({ hasText: 'Daily brief' })).toContainText(/Dec 31.*→.*Dec 30/);
    await expect(changes.filter({ hasText: 'Month close' })).toContainText(/Dec 31.*→.*Dec 30/);
    await expect(dialog.getByRole('list', { name: 'Booking links using this calendar' })).toContainText('Service bookings · Asia/Hong_Kong');
    const appointments = dialog.getByRole('list', { name: 'Confirmed appointments on newly closed dates' });
    await expect(appointments.getByRole('link', { name: 'Service consultation' })).toHaveAttribute('href', '#data/booking/service-appointment');
    await expect(appointments).toContainText(/Dec 31.*10:00.*Asia\/Hong_Kong/);
    expect(store.list().every(row => row.next_run_at === Date.parse('2026-12-31T01:00:00Z'))).toBe(true);
    await save.click();
    await expect(dialog).toBeHidden();

    for (const schedule of store.list()) {
      await page.goto(`${schedulesHref}/${schedule.schedule_id}`);
      const timing = page.getByRole('region', { name: 'Timing', exact: true });
      await expect(timing).toContainText(calendarName);
      const controls = page.getByRole('region', { name: 'Controls', exact: true });
      await expect(controls).toContainText(/Dec.*30.*Asia\/Hong_Kong/);
      expect(store.get(schedule.schedule_id)?.next_run_at).toBe(Date.parse('2026-12-30T01:00:00Z'));
    }
  } finally { db.close(); }
});

test('moves a repeating schedule to other days on its own page, and a run meanwhile leaves the choice alone', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    // 1 May 2026 is a Friday, and 08:00 on the server's clock.
    const store = await mountSchedules(page, db, '2026-05-01T00:00:00Z');
    const id = 'morning-report', lastRun = Date.parse('2026-04-30T01:00:00Z');
    store.set({ schedule_id: id, recipe_id: 'daily-brief', publisher_id: 'recued-core', cron_expression: '0 9 * * 1-5', time_zone: 'Asia/Hong_Kong',
      enabled: true, created_at: lastRun, last_run_at: lastRun, next_run_at: Date.parse('2026-05-01T01:00:00Z'), last_status: 'success', last_error: null });
    await page.evaluate(to => { window.location.hash = to; }, `#automation/schedules/${id}`);
    const timing = page.getByRole('region', { name: 'Timing', exact: true });
    const form = page.getByRole('region', { name: 'Edit timing', exact: true });
    const edit = timing.getByRole('button', { name: 'Edit timing', exact: true });
    const save = form.getByRole('button', { name: 'Save timing', exact: true });
    const runs = form.getByRole('region', { name: 'Schedule preview', exact: true }).getByRole('listitem');

    await edit.click();
    await expect(form.getByLabel('Repeat', { exact: true })).toBeFocused();
    await expect(form.getByLabel('Repeat', { exact: true })).toHaveValue('weekdays');
    await expect(runs).toHaveText([/Fri, May 1.*9:00/, /Mon, May 4.*9:00/, /Tue, May 5.*9:00/]);
    await expect(save).toBeDisabled();
    await form.getByLabel('Repeat', { exact: true }).selectOption({ label: 'Selected weekdays' });
    for (const day of ['Monday', 'Wednesday', 'Friday']) await form.getByRole('checkbox', { name: day, exact: true }).uncheck();
    await form.getByLabel('Time (Asia/Hong_Kong)', { exact: true }).fill('14:30');
    await expect(runs).toHaveText([/Tue, May 5.*2:30/, /Thu, May 7.*2:30/, /Tue, May 12.*2:30/]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await save.click();
    await expect(form.getByRole('status')).toHaveText('Tuesday and Thursday at 2:30 PM. Next run: Tue, May 5, 2026, 2:30 PM GMT+8.');
    await expect(form.getByRole('button', { name: 'Done', exact: true })).toBeFocused();
    await expect(form.getByRole('heading', { name: 'Timing saved', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Pause until…', exact: true })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(form).toHaveCount(0);
    await expect(edit).toBeFocused();
    expect(store.get(id)).toMatchObject({ cron_expression: '30 14 * * 2,4', next_run_at: Date.parse('2026-05-05T06:30:00Z'), last_run_at: lastRun });

    await page.setViewportSize({ width: 1280, height: 800 });
    await edit.click();
    await form.getByLabel('Repeat', { exact: true }).selectOption({ label: 'Every month' });
    const day = form.getByLabel('Day of month', { exact: true });
    await day.fill('15');
    await expect(runs.first()).toHaveText(/Fri, May 15.*2:30/);
    store.set({ ...store.get(id)!, last_run_at: Date.parse('2026-05-01T00:00:00Z'), last_status: 'success' });
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: { kind: 'schedule', op: 'updated', cursor: 10_000 } }));
    await expect(page.getByRole('region', { name: 'Recent activity', exact: true })).toContainText('Apr 30, 2026, 5:00');
    await expect(day).toBeFocused();
    await expect(day).toHaveValue('15');
    await save.click();
    await expect(form.getByRole('status')).toContainText('15th of month at 2:30 PM.');
    expect(store.get(id)?.cron_expression).toBe('30 14 15 * *');
  } finally { db.close(); }
});
