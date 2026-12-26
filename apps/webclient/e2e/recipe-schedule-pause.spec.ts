import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { SchedulePauseChange } from '@recued/contracts';
import { changeSchedulePause, makeScheduleHandlers, previewSchedulePause } from '../../../backend/server/src/schedule-handler.js';
import { createScheduleStore } from '../../../backend/server/src/schedule-store.js';
import { webclientCaller } from './helpers/handler-fixtures.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ timezoneId: 'America/Los_Angeles', viewport: { width: 390, height: 640 } });

test('previews a timed recipe pause in its saved zone, recovers the same save, and resumes early', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const store = createScheduleStore(db);
    const id = 'pause-report';
    const now = Date.parse('2030-01-04T00:00:00Z');
    const original = Date.parse('2030-01-04T01:00:00Z');
    const until = Date.parse('2030-01-07T04:00:00Z');
    const first = Date.parse('2030-01-08T01:00:00Z');
    store.set({
      schedule_id: id, recipe_id: 'daily-brief', publisher_id: 'recued-core',
      cron_expression: '0 9 * * 1-5', time_zone: 'Asia/Hong_Kong', enabled: true,
      created_at: now - 86_400_000, last_run_at: original - 86_400_000, next_run_at: original,
      last_status: 'success', last_error: null, missed_policy: 'catch_up',
    });
    const owner = webclientCaller('recipe-pause-owner');
    const { handlers } = makeScheduleHandlers({
      store, instanceId: 'recipe-fixture', now: () => now,
      localAutomationOwner: client => client.instance_id === owner.instance_id ? 'owner' : '',
    })!;
    const writes: SchedulePauseChange[] = [];
    let loseReply = true;
    await page.exposeFunction('__recipePauseRpc', async (method: string, args: never) => {
      try {
        if (!Object.hasOwn(handlers, method)) return;
        const result = await handlers[method as keyof typeof handlers](args, owner);
        if (method === 'schedules.pause.change') {
          writes.push(args as SchedulePauseChange);
          if (loseReply) {
            loseReply = false;
            return { error: { code: 'connection_lost', message: 'The reply was lost.' } };
          }
        }
        return { result };
      } catch (failure) {
        return { error: { code: (failure as { code?: string }).code ?? 'unavailable',
          message: failure instanceof Error ? failure.message : String(failure) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __recipePauseRpc(method: string, args: unknown): Promise<unknown> }).__recipePauseRpc(method, args) }));
    await page.clock.setFixedTime(now);
    await page.goto(`${HARNESS_URL}?automation=dishes#automation/schedules/${id}`);

    await expect(page.getByRole('button', { name: 'Pause until…', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Resume now|Check pause change|Close pause review/u })).toHaveCount(0);
    await page.getByRole('button', { name: 'Pause until…', exact: true }).click();
    const editor = page.getByRole('region', { name: 'Pause recurring recipe' });
    const date = editor.getByLabel('Resume time (Asia/Hong_Kong)');
    await expect(date).toBeFocused();
    await date.fill('2030-01-07T12:00');
    await date.press('Tab');
    await expect(editor.getByRole('status')).toContainText(/First run.*Jan.*8.*9:00.*Asia\/Hong_Kong/u);
    await editor.getByRole('button', { name: 'Save pause', exact: true }).click();
    await page.getByRole('button', { name: 'Check pause change', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume now', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: /Check pause change|Close pause review/u })).toHaveCount(0);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(store.get(id)).toMatchObject({ pause_until_at: until, next_run_at: first });

    await page.reload();
    await expect(page.getByText(/Paused until.*Jan.*7.*12:00.*Asia\/Hong_Kong/u)).toBeVisible();
    await page.getByRole('button', { name: 'Resume now', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Pause until…', exact: true })).toBeFocused();
    expect(writes.at(-1)).toMatchObject({ schedule_id: id, until_at: null });
    expect(store.get(id)).toMatchObject({ pause_until_at: now, next_run_at: original, enabled: true });
  } finally { db.close(); }
});

for (const section of ['schedules', 'all'] as const) {
  test(`Resume from ${section} preserves an unseen pause extension until the owner reviews the new time`, async ({ page }) => {
    const db = new Database(':memory:');
    try {
      const now = Date.parse('2026-12-16T08:30:00-08:00');
      const next = now + 1_800_000;
      const friday = Date.parse('2026-12-18T08:00:00-08:00');
      const monday = Date.parse('2026-12-21T08:00:00-08:00');
      const store = createScheduleStore(db);
      const owner = webclientCaller('two-desks');
      const deps = { store, instanceId: 'two-desks', now: () => now };
      const { handlers } = makeScheduleHandlers({ ...deps,
        localAutomationOwner: client => client.instance_id === owner.instance_id ? 'owner' : '',
      })!;
      const dishes = ['North', 'South'].map(name => {
        const dish = { dish_id: name, recipe_id: 'handoff', publisher_id: 'local', created_at: now - 86400000, enabled: true };
        store.set({ ...dish, schedule_id: name, mode: 'recurring', cron_expression: '0 9 * * *',
          time_zone: 'America/Los_Angeles', last_run_at: null, next_run_at: next,
          last_status: null, last_error: null, missed_policy: 'catch_up' });
        return { ...dish, name: name + ' desk', is_default: name === 'North', config_overlay: {} };
      });
      const pause = (until_at: number) => {
        const args = { schedule_id: 'South', until_at };
        const preview = previewSchedulePause(deps, args);
        return changeSchedulePause(deps, { ...args, expected_revision: preview.revision }).schedule.timed_pause!.pending!;
      };
      const initial = pause(friday);
      const attempts: SchedulePauseChange[] = [];
      await page.exposeFunction('__scheduleRpc', async (method: string, args: never) => {
        if (method === 'dishes.list') return { result: { dishes, last_runs: {} } };
        if (!Object.hasOwn(handlers, method)) return;
        if (method === 'schedules.pause.change') attempts.push(args);
        try {
          return { result: await handlers[method as keyof typeof handlers](args, owner) };
        } catch (err) {
          return { error: { code: (err as { code?: string }).code, message: String((err as Error).message) } };
        }
      });
      await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __scheduleRpc(method: string, args: unknown): Promise<unknown> }).__scheduleRpc(method, args) }));
      await page.clock.setFixedTime(now);
      await page.goto(`${HARNESS_URL}?automation=rules#automation/${section}`);
      const south = page.locator('[data-recued-automation-row="schedule:South"]');
      await expect(south).toContainText(/Paused until.*Dec 18.*8:00 AM/u);
      await expect(south).toContainText(/First run.*Dec 18.*9:00 AM/u);
      if (section === 'all') await south.locator('summary').click();
      const resume = south.getByRole('button', { name: /^Resume .*South desk/u });
      await expect(resume).toBeVisible();
      const extended = pause(monday);
      await resume.click();
      await expect(south.getByRole('alert')).toContainText('timed pause changed');
      await expect(south).toContainText(/First run.*Dec 21.*9:00 AM/u);
      expect(store.get('South')).toMatchObject({ pause_until_at: monday, next_run_at: extended.first_run_at });
      expect(attempts).toEqual([{ schedule_id: 'South', until_at: null, expected_revision: initial.resume_revision }]);

      if (section === 'all') {
        await expect(resume).toBeHidden();
        await south.locator('summary').click();
      }
      await resume.click();
      await expect(south).toContainText(/Next run.*Dec 16.*9:00 AM/u);
      await expect(south.getByRole('alert')).toHaveCount(0);
      expect(attempts[1]?.expected_revision).toBe(extended.resume_revision);
      expect(store.get('South')).toMatchObject({ pause_until_at: now, next_run_at: next });
      expect(store.get('North')).toMatchObject({ enabled: true, next_run_at: next });
      expect(await page.evaluate(() => window.__app.rpcCallCount('schedules.update'))).toBe(0);
    } finally { db.close(); }
  });
}
