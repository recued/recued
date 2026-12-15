import { expect, test } from '@playwright/test';
import type { ProjectWorkHoldApplyRequest } from '@recued/contracts';
import { MINUTE, START, newProjectWorkHoldFixture } from '../../../backend/server/src/__tests__/helpers/project-work-hold-fixture.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 570 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

test('reviews a project hold, groups the task in Today, and reports an elapsed reminder on resume', async ({ page }) => {
  const f = newProjectWorkHoldFixture();
  try {
    const approval = f.task('approval', 'Review client sign-off', START + 90 * MINUTE);
    const elapsed = f.addReminder(approval, 'Sign-off deadline', START + 60 * MINUTE, 30);
    const saves: ProjectWorkHoldApplyRequest[] = [];
    await page.clock.setFixedTime(new Date(START));
    await page.exposeFunction('__projectWorkHoldRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: f.store.listSources() } };
        if (method === 'reminder.list') return { result: await f.reminderRpc.reminderList(args) };
        const handler = f.handlers[method as keyof typeof f.handlers];
        if (!handler) return;
        const result = await handler(args, f.client);
        if (method === 'work_entity.project.work_hold.apply') {
          saves.push(args);
          if (saves.length === 1) return { error: { code: 'connection_lost', message: 'Reply interrupted.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: (error as { code?: string }).code ?? 'fixture_error', message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __projectWorkHoldRpc(method: string, args: unknown): Promise<unknown> }).__projectWorkHoldRpc(method, args) }));

    const base = HARNESS_URL + '?data=today&settle_reads=1';
    await page.goto(base + '#today');
    await expect(page.getByRole('link', { name: 'Sign-off deadline', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 620 });
    await page.goto(base + '#data/project/launch');
    await expect(page.getByRole('heading', { name: 'Client launch', exact: true })).toBeVisible();
    const actions = page.getByText('Project actions', { exact: true });
    await actions.press('Enter');
    await page.getByRole('button', { name: 'Put work on hold', exact: true }).click();
    const hold = page.getByRole('dialog', { name: 'Put work on hold', exact: true });
    await expect(hold.getByRole('list').first()).toContainText('Review client sign-off');
    await expect(hold).toContainText('Sign-off deadline');
    const confirm = hold.getByRole('button', { name: 'Put work on hold', exact: true });
    await expect(confirm).toBeInViewport();
    await expect(hold.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await confirm.click();
    await hold.getByRole('button', { name: 'Retry save', exact: true }).click();
    await hold.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Resume project work', exact: true })).toBeFocused();
    await page.setViewportSize({ width: 390, height: 570 });
    await expect(actions).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Resume project work', exact: true })).toBeFocused();
    expect(saves).toHaveLength(2);
    expect(saves[1]).toEqual(saves[0]);

    f.advance(110 * MINUTE);
    await page.clock.setFixedTime(new Date(f.now()));
    await page.goto(base + '#today');
    const held = page.locator('[data-today-group="on_hold"]');
    await held.locator('summary').click();
    const heldTask = held.getByRole('link', { name: 'Review client sign-off', exact: true });
    await expect(heldTask).toBeVisible();
    await heldTask.press('Enter');
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Review client sign-off', exact: true })).toBeVisible();
    await page.goBack();
    await expect(held).toHaveAttribute('open', '');
    await expect(heldTask).toBeFocused();
    await expect(page.getByRole('link', { name: 'Sign-off deadline', exact: true })).toHaveCount(0);
    await expect(page.locator('[data-today-group="overdue"]').getByText('Review client sign-off', { exact: true })).toHaveCount(0);
    await held.getByRole('link', { name: 'Client launch', exact: true }).click();
    await page.getByRole('button', { name: 'Resume project work', exact: true }).click();
    const resume = page.getByRole('dialog', { name: 'Resume project work', exact: true });
    await expect(resume).toContainText('Elapsed during the hold');
    await resume.getByRole('button', { name: 'Resume project work', exact: true }).click();
    await expect(resume.getByRole('status')).toContainText('1 deadline reminder elapsed during the hold');
    await resume.getByRole('button', { name: 'Replan dates', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Replan dates', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.goto(base + '#today');
    await expect(page.locator('[data-today-group="overdue"]').getByRole('link', { name: 'Review client sign-off', exact: true })).toBeVisible();
    await expect(held).toHaveCount(0);
    expect(f.store.readTask(approval.id)?.due_at).toBe(approval.due_at);
    expect(f.reminders.get(elapsed.reminder_id)?.skip_reason).toBe('project_hold_elapsed');
  } finally { f.db.close(); }
});
