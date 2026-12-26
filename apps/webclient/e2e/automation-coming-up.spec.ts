import { expect, test, type Page } from '@playwright/test';
import type { AutoRunStatusEntry, Dish, ServerSchedule } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ timezoneId: 'America/Los_Angeles', locale: 'en-US' });

const now = Date.parse('2026-12-16T05:30:00-08:00');
type Scenario = 'failed' | 'healthy' | 'dish' | 'stale' | 'paused' | 'empty' | 'timers' | 'missing' | 'no-recipe' | 'window';
const prepare = async (page: Page, initial: Scenario, extra = 0, route = 'coming-up') => {
  await page.clock.setFixedTime(now);
  await page.addInitScript(({ initial, now, extra }) => {
    const recipe_id = 'daily-brief', publisher_id = 'owner';
    const dishes: Dish[] = ['East', 'West', 'Off'].map(name => ({
      dish_id: name, name, recipe_id, publisher_id, is_default: name === 'East',
      enabled: name !== 'Off', created_at: now - 86400000, config_overlay: {},
    }));
    const schedule = (dish_id: string, id: string, at: number): ServerSchedule => ({
      recipe_id, publisher_id, dish_id, schedule_id: id, cron_expression: '0 9 * * *',
      time_zone: dish_id === 'East' ? 'America/New_York' : 'America/Los_Angeles',
      enabled: true, created_at: now - 86400000, next_run_at: at,
      last_run_at: null, last_status: null, last_error: null,
    });
    const schedules = [
      schedule('Off', 'switched-off', now + 600000),
      schedule('East', 'first', now + 1800000),
      ...Array.from({ length: extra }, (_, i) => schedule('East', 'more-' + i, now + 3600000)),
      schedule('West', 'last', now + 12600000),
    ];
    const timer: AutoRunStatusEntry = {
      recipe_id, recipe_name: 'Daily brief', publisher_id, dish_id: 'West', dish_name: 'West',
      interval_ms: 900000, dynamic: false, enabled: true, auto_disabled: false,
      consecutive_failures: 0, last_failure_at: null, last_failure_reason: null,
      next_run_at: now + (extra ? 7200000 : 900000), last_started_at: null, last_finished_at: null, config_overlay: {}, variables: {},
    };
    let mode = initial;
    let failTimerRead = false;
    window.addEventListener('agenda-test', event => { mode = (event as CustomEvent<Scenario>).detail; });
    window.__connectionsFixture = async (method, raw) => {
      const unavailable = { error: { code: 'UNAVAILABLE', message: 'Read failed.' } };
      if (method === 'chat.schedules.list') return { result: [] };
      if (method === 'dishes.list') return mode === 'dish' ? unavailable
        : { result: { dishes: dishes.filter(d => mode !== 'missing' || d.dish_id !== 'Off') } };
      if (method === 'schedules.list') return mode === 'failed' || mode === 'stale' ? unavailable
        : { result: { schedules: mode === 'empty' ? [] : schedules.map(s =>
          mode === 'paused' && s.schedule_id === 'last' ? { ...s, enabled: false } : s) } };
      if (method === 'auto_run.update') {
        const args = raw as { dish_id?: string; enabled?: boolean };
        if (args.dish_id !== timer.dish_id || args.enabled !== false) return unavailable;
        timer.enabled = false;
        timer.next_run_at = null;
        failTimerRead = true;
        return { result: { entry: timer } };
      }
      if (method === 'auto_run.list' && failTimerRead) {
        failTimerRead = false;
        return unavailable;
      }
      if (method === 'auto_run.list') return mode === 'timers' ? unavailable
        : { result: { entries: mode === 'empty' || mode === 'failed' ? [] : [timer] } };
      if (method === 'recipe.list' && mode === 'no-recipe') return { result: { recipes: [] } };
      if (method === 'recipe.list') return { result: { recipes: [{
        recipe_id, publisher_id, version: 1, recipe_hash: 'brief',
        recipe: { recipe_id, version: 1, ttl: 0, metadata: { name: 'Daily brief', author: publisher_id,
          description: '', supported_platforms: [] }, variables: {}, output: { render: [] },
          trigger_steps: mode === 'window' ? [{ id: 'morning', op: 'core.watch.time',
            args: { weekdays: [1, 2, 3, 4, 5], start_hour: 8, end_hour: 9 } }] : [] },
      }] } };
      return undefined;
    };
  }, { initial, now, extra });
  await page.goto(`${HARNESS_URL}?automation=rules&review_clock=browser#automation/${route}`);
  await page.waitForFunction(() => window.__app?.ready === true);
};

const change = (page: Page, mode: Scenario, cursor?: number) => page.evaluate(({ mode, cursor }) => {
  window.dispatchEvent(new CustomEvent('agenda-test', { detail: mode }));
  if (cursor) window.__app.fireMessage({ type: 'server_event', event: { kind: 'automation_rule_changed', cursor } });
}, { mode, cursor });
const agenda = (page: Page) => page.locator('[data-recued-automation-coming-up]');
const rule = (page: Page, path: string) => agenda(page).locator(`a[href="#automation/${path}"]`);
const tab = (page: Page) => page.getByRole('tab', { name: /^Coming up/ });
const retry = (page: Page) => page.getByRole('button', { name: 'Retry', exact: true });

test('Coming up reserves an empty count for complete reads and separates stale times until retry', async ({ page }) => {
  await prepare(page, 'failed');
  await expect(page.getByRole('alert')).toContainText('recipe schedules');
  await expect(tab(page)).toHaveAccessibleName('Coming up');
  await expect(page.getByText('Nothing is due to run on its own.')).toHaveCount(0);
  await change(page, 'empty');
  await retry(page).click();
  await expect(tab(page)).toHaveAccessibleName('Coming up 0');
  await expect(agenda(page)).toContainText('Nothing is due to run on its own.');
  await change(page, 'healthy', 51);
  await expect(tab(page)).toHaveAccessibleName('Coming up 3');
  await change(page, 'stale', 52);
  const stale = agenda(page).getByRole('region', { name: 'Unconfirmed' });
  await expect(stale.getByRole('link', { name: /^Schedule details/ })).toHaveCount(2);
  await expect(tab(page)).toHaveAccessibleName('Coming up');
  await expect(agenda(page).getByRole('region', { name: 'Today' }).getByRole('link', { name: /^Timer details/ })).toBeVisible();
  await change(page, 'paused');
  await retry(page).click();
  await expect(tab(page)).toHaveAccessibleName('Coming up 2');
  await expect(rule(page, 'schedules/last')).toHaveCount(0);
  await expect(stale).toHaveCount(0);
});

test('Coming up never ranks a dish with unknown status, and keeps schedules available when timers fail', async ({ page }) => {
  await prepare(page, 'dish');
  await expect(page.getByRole('alert')).toContainText('dishes');
  await expect(agenda(page).getByText(/Next (run|confirmed)/)).toHaveCount(0);
  await expect(agenda(page).getByRole('region', { name: 'Unconfirmed' })).toContainText('Dish status unknown');
  await rule(page, 'schedules/switched-off').click();
  const detail = page.locator('[data-recued-automation-detail="switched-off"]');
  await expect(detail.getByRole('alert')).toContainText('Dish status is unknown');
  await expect(detail.getByText('Next run', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to Coming up' }).click();
  await change(page, 'missing');
  await retry(page).click();
  await expect(agenda(page).getByRole('region', { name: 'Today' })).toContainText('Timer details');
  await expect(agenda(page).getByRole('region', { name: 'Unconfirmed' }).locator('li')).toHaveCount(1);
  await expect(tab(page)).toHaveAccessibleName('Coming up');
  await change(page, 'timers');
  await retry(page).click();
  await expect(page.getByRole('alert')).toContainText('timers');
  await expect(rule(page, 'schedules/switched-off')).toHaveCount(0);
  await expect(rule(page, 'schedules/first')).toBeVisible();
  await expect(tab(page)).toHaveAccessibleName('Coming up');
});

test('Coming up opens the exact same-recipe rule and restores the filter, position and keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await prepare(page, 'healthy', 10);
  const picker = page.getByRole('combobox', { name: 'Show only one Recipe' });
  await picker.fill('daily');
  await page.getByRole('option', { name: /Daily brief/ }).click();
  const first = rule(page, 'schedules/first');
  const last = rule(page, 'schedules/last');
  const timer = rule(page, 'auto-run/West');
  const row = first.locator('xpath=ancestor::li[1]');
  await expect(row).toContainText('6:00 AM');
  await expect(row).toContainText('Daily at 9:00 AM · America/New_York');
  await last.focus();
  const scroll = () => page.locator('[data-recued-webclient-content]').evaluate(el => el.scrollTop);
  const position = await scroll();
  expect(position).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-automation-detail="last"]')).toBeVisible();
  await page.goBack();
  await expect(last).toBeFocused();
  await expect.poll(scroll).toBe(position);
  await expect(page.getByRole('button', { name: 'Clear selection' })).toBeVisible();
  await timer.focus();
  const timerPosition = await scroll();
  expect(timerPosition).toBeGreaterThan(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-recued-automation-detail="West"]')).toBeVisible();
  await expect.poll(scroll).toBe(0);
  await page.getByRole('button', { name: 'Back to Coming up' }).click();
  await expect(timer).toBeFocused();
  await expect.poll(scroll).toBe(timerPosition);
  await last.click();
  await change(page, 'paused');
  await page.goBack();
  await expect(tab(page)).toBeFocused();
  await expect(last).toHaveCount(0);
  await expect(page.getByText(/This run is no longer listed/)).toBeVisible();
});


test('Coming up retries missing timer settings and opens the run inside its window, not the first check', async ({ page }) => {
  await prepare(page, 'no-recipe');
  await expect(page.getByRole('alert')).toContainText('when timers can run');
  const timer = rule(page, 'auto-run/West');
  await expect(timer).toHaveCount(0);
  await change(page, 'window');
  await retry(page).click();
  await expect(tab(page)).toHaveAccessibleName('Coming up 3');
  await expect(timer.locator('xpath=ancestor::li[1]').locator('time')).toContainText('8:00 AM');
  await timer.click();
  const detail = page.locator('[data-recued-automation-detail="West"]');
  await expect(detail.getByRole('heading', { name: /Daily brief.*West/ })).toBeVisible();
  await expect(detail).toContainText('8:00 AM');
});

test('Auto-run deep links separate checks from runs and retry a saved pause without writing twice', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await prepare(page, 'window', 0, 'auto-run/West');
  const detail = page.locator('[data-recued-automation-detail="West"]');
  await expect(detail.getByRole('heading', { name: /Daily brief.*West/ })).toBeVisible();
  const fact = (name: string) => detail.getByText(name, { exact: true }).locator('+ dd');
  await expect(fact('Next run')).toContainText('8:00 AM');
  await expect(fact('Next check')).toContainText('5:45 AM');
  const pause = detail.getByRole('button', { name: 'Pause', exact: true });
  await pause.click();
  await expect(detail.getByRole('alert')).toContainText('Timer paused');
  await expect(pause).toHaveCount(0);
  await expect(fact('Next run')).toHaveCount(0);
  await retry(page).click();
  await expect(detail.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await expect(detail.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => window.__app.rpcCallCount('auto_run.update'))).toBe(1);
});

test('Schedules recovers desk identity and distinguishes a disabled dish from an unread one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await prepare(page, 'dish');
  await page.evaluate(() => window.__app.setHash('#automation/schedules'));
  const row = (id: string) => page.locator(`[data-recued-automation-row="schedule:${id}"]`);
  const east = row('first');
  const off = row('switched-off');
  await expect(east).toContainText('Dish unknown');
  await expect(off).not.toContainText('Next run');
  await change(page, 'healthy');
  await retry(page).press('Enter');
  await expect(page.getByRole('heading', { name: 'Schedules', exact: true })).toBeFocused();
  await expect(east).toContainText('Daily at 9:00 AM · America/New_York');
  await expect(east).toContainText(/Next run.*6:00 AM/u);
  await expect(off).toContainText('Dish off');
  await expect(off).not.toContainText('Next run');
  await expect(row('last').getByRole('button', { name: 'Details Daily brief · West' })).toBeVisible();
  await east.getByRole('button', { name: 'Details Daily brief · East' }).click();
  await expect(page.getByRole('heading', { name: 'Daily brief · East' })).toBeFocused();
  await expect(page.getByRole('region', { name: 'Timing', exact: true })).toContainText('America/New_York');
});
