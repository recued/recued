import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 }, locale: 'en-US', timezoneId: 'Asia/Tokyo' });

test('previews the series time zone, cancels without saving, and applies a recurring task move', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { taskRepeats: true });
  const task = fixture.task();
  const originalDue = Date.parse('2026-11-04T23:30:00Z');
  const movedDue = Date.parse('2026-11-06T00:00:00.001Z');
  const nextDue = Date.parse('2026-11-13T00:00:00.001Z');
  try {
    const seeded = await fixture.rpc('work_entity.upsert', {
      kind: 'task', id: task.id, due_at: originalDue,
      repeat: { frequency: 'weekly', mode: 'after_completion', time_zone: 'America/Los_Angeles' },
    });
    expect(seeded).toHaveProperty('result');
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task/task-one`);
    const reader = page.locator('.work-entity-task-reader');
    const details = reader.locator('details[data-task-section="repeat"]');
    await details.locator('summary').click();
    const opener = details.getByRole('button', { name: 'Reschedule this and following', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Reschedule this and following', exact: true });
    const date = dialog.getByLabel('Due date', { exact: true });
    const time = dialog.getByLabel('Time (optional)', { exact: true });
    const preview = async () => {
      await date.fill('2026-11-05');
      await time.fill('16:00');
      await dialog.getByRole('button', { name: 'Preview schedule', exact: true }).click();
      await expect(dialog.getByRole('status')).toContainText(/Next due · Thu, Nov 12, 2026.*4:00 PM PST/);
    };

    await opener.press('Enter');
    await expect(date).toBeFocused();
    await expect(date).toHaveValue('2026-11-04');
    await expect(time).toHaveValue('15:30');
    await preview();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Reschedule', exact: true })).toBeInViewport();
    expect(fixture.task().due_at).toBe(originalDue);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(fixture.task().due_at).toBe(originalDue);

    await opener.press('Enter');
    await preview();
    await dialog.getByRole('button', { name: 'Reschedule', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(details.locator('summary')).toBeFocused();
    expect(fixture.task()).toMatchObject({ id: task.id, due_at: movedDue, done: false });
    await reader.getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(reader.locator('[data-task-completion-status]')).toHaveText('Task completed.');
    await details.locator('summary').click();
    const next = details.locator('[data-task-repeat-link]');
    const nextId = await next.getAttribute('data-task-repeat-link');
    expect(nextId).toBeTruthy();
    expect(fixture.task(nextId!)).toMatchObject({ due_at: nextDue, done: false });
  } finally { fixture.dispose(); }
});

test('undoes a recurring completion after review and preserves a next task that was edited', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { taskRepeats: true });
  const id = fixture.task().id;
  const due = Date.parse('2026-11-04T00:00:00Z');
  const nextDue = Date.parse('2026-11-11T00:00:00Z');
  try {
    const seeded = await fixture.rpc('work_entity.upsert', { kind: 'task', id, due_at: due,
      repeat: { frequency: 'weekly', mode: 'after_completion', time_zone: 'America/Los_Angeles' } });
    expect(seeded).toHaveProperty('result');
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task/${id}`);
    const reader = page.locator('.work-entity-task-reader');
    const repeat = reader.locator('details[data-task-section="repeat"]');
    const summary = repeat.locator('summary');
    const openUndo = repeat.getByRole('button', { name: 'Undo completion', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Undo completion', exact: true });
    const confirm = dialog.getByRole('button', { name: 'Undo completion', exact: true });
    const complete = reader.getByRole('button', { name: 'Complete', exact: true });
    const completeAndGetNext = async (): Promise<string> => {
      await complete.click();
      await expect(reader.locator('[data-task-completion-status]')).toHaveText('Task completed.');
      if (!(await repeat.evaluate(element => (element as HTMLDetailsElement).open))) await summary.click();
      await expect(openUndo).toBeVisible();
      const nextId = await repeat.locator('[data-task-repeat-link]').getAttribute('data-task-repeat-link');
      if (!nextId) throw new Error('Missing next occurrence.');
      expect(fixture.task(nextId)).toMatchObject({ due_at: nextDue, done: false });
      return nextId;
    };

    const firstNext = await completeAndGetNext();
    await openUndo.press('Enter');
    await expect(dialog.getByText(/Nov 4, 2026/)).toBeVisible();
    await expect(dialog.getByText(/Nov 11, 2026/)).toBeVisible();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(openUndo).toBeFocused();
    expect(fixture.task().done).toBe(true);

    let loseUndoReply = true;
    fixture.fixtureCaller(async (method, args) => {
      if (!loseUndoReply || method !== 'work_entity.task.repeat.change' || args.action !== 'undo_completion' || !args.review_revision) return;
      loseUndoReply = false;
      expect(await fixture.rpc(method, args)).toHaveProperty('result');
      return { error: { code: 'connection_lost', message: 'Undo reply was lost.' } };
    });
    await openUndo.press('Enter');
    await confirm.click();
    await dialog.getByRole('button', { name: 'Retry undo' }).click();
    await expect(dialog).toBeHidden();
    await expect(summary).toBeFocused();
    await expect(complete).toBeVisible();
    expect(fixture.task()).toMatchObject({ id, due_at: due, done: false });
    expect(fixture.tasks().some(task => task.id === firstNext)).toBe(false);

    const next = await completeAndGetNext();
    expect(next).not.toBe(firstNext);
    expect(fixture.tasks().filter(task => task.due_at === nextDue).map(task => task.id)).toEqual([next]);
    expect(await fixture.rpc('work_entity.upsert', { kind: 'task', id: next, title: 'Prepared next week’s check' })).toHaveProperty('result');
    await openUndo.press('Enter');
    await expect(dialog.getByRole('status')).toHaveText('The next task has been edited.');
    await expect(confirm).toHaveCount(0);
    await dialog.getByRole('link', { name: 'Open next task' }).click();
    await expect(dialog).toBeHidden();
    await expect(reader).toContainText('Prepared next week’s check');
  } finally { fixture.dispose(); }
});
