import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { SchedulePauseChange } from '@recued/contracts';
import { makeScheduleHandlers } from '../../../backend/server/src/schedule-handler.js';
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
