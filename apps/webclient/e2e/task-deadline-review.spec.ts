import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 560 }, timezoneId: 'America/Los_Angeles' });

test('reviews deadline changes before save and keeps the editor draft when the review becomes stale', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page);
  const tuesday = Date.UTC(2026, 11, 1);
  const wednesday = Date.UTC(2026, 11, 2);
  const thursday = Date.UTC(2026, 11, 3);
  const saturday = Date.UTC(2026, 11, 5);
  try {
    fixture.update({ title: 'Design sign-off', due_at: tuesday });
    fixture.seedTask('publish', { title: 'Publish the launch', due_at: wednesday, parent_project_id: 'project-one', blocks_task_ids: ['task-one'] });
    fixture.seedTask('notify', { title: 'Notify the customer', due_at: wednesday, parent_project_id: 'project-one', blocks_task_ids: ['task-one'] });
    const followUps = [
      'Prepare launch notes', 'Update the handoff checklist', 'Confirm release coverage',
      'Review rollout metrics', 'Update training material', 'Close the launch tracker', 'Archive the release notes',
    ];
    for (const [index, title] of followUps.entries()) {
      fixture.seedTask(`deadline-follow-up-${index}`, {
        title, due_at: wednesday, parent_project_id: 'project-one', blocks_task_ids: ['task-one'],
      });
    }
    fixture.seedTask('support-window', {
      title: 'Confirm the support window', due_at: Date.UTC(2026, 11, 2, 18, 30),
      parent_project_id: 'project-one', blocks_task_ids: ['task-one'],
    });
    await page.goto(`${HARNESS_URL}?journey=verification#data/task/task-one`);
    const reader = page.locator('.work-entity-task-reader');
    await reader.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('.work-entity-dialog[data-kind="task"][data-mode="edit"]');
    const title = editor.getByRole('textbox', { name: 'Title', exact: true });
    const due = editor.getByLabel('Due date', { exact: true });
    const save = editor.getByRole('button', { name: 'Save', exact: true });
    const review = page.getByRole('dialog', { name: 'Review dependent dates' });
    const publish = review.getByRole('checkbox', { name: 'Publish the launch' });
    const publishDate = review.getByLabel('New deadline for Publish the launch');
    const support = review.getByRole('checkbox', { name: 'Confirm the support window', exact: true });
    const supportDate = review.getByLabel('New deadline for Confirm the support window', { exact: true });
    const saveOne = review.getByRole('button', { name: 'Save task and 1 deadline' });

    await title.fill('Final design sign-off');
    await due.fill('2026-12-03T00:00');
    await save.click();
    await expect(review).toBeVisible();
    await expect(publish).not.toBeChecked();
    await expect(publishDate).toHaveValue('2026-12-04');
    await expect(review.getByRole('button', { name: 'Save task only' })).toBeInViewport();
    await review.getByRole('button', { name: 'Back to editing' }).click();
    await expect(due).toBeFocused();
    await expect(title).toHaveValue('Final design sign-off');
    expect(fixture.task().due_at).toBe(tuesday);

    await page.setViewportSize({ width: 1280, height: 620 });
    await save.click();
    await expect(supportDate).toHaveValue('2026-12-04T10:30');
    await expect(supportDate).toBeDisabled();
    await support.scrollIntoViewIfNeeded();
    await expect(review.getByText('Final design sign-off', { exact: true })).toBeInViewport({ ratio: 1 });
    await publish.check();
    fixture.updateTask('notify', { blocks_task_ids: ['task-one', 'task-two'] });
    await saveOne.click();
    await expect(editor.getByRole('alert')).toContainText('The affected tasks changed.');
    await expect(title).toHaveValue('Final design sign-off');
    await expect(due).toHaveValue('2026-12-03T00:00');
    expect(fixture.task().due_at).toBe(tuesday);
    expect(fixture.task('publish').due_at).toBe(wednesday);

    await save.click();
    await publish.check();
    await publishDate.fill('2026-12-05');
    await support.check();
    await supportDate.fill('2026-12-04T13:45');
    await review.getByRole('button', { name: 'Save task and 2 deadlines', exact: true }).click();
    await expect(reader.getByRole('heading', { name: 'Final design sign-off' })).toBeVisible();
    await expect(reader.getByText('Task saved. Updated 2 dependent deadlines.')).toBeVisible();
    expect(fixture.task().due_at).toBe(thursday);
    expect(fixture.task('publish').due_at).toBe(saturday);
    expect(fixture.task('support-window').due_at).toBe(Date.UTC(2026, 11, 4, 21, 45));
    expect(fixture.task('notify').due_at).toBe(wednesday);
  } finally {
    fixture.dispose();
  }
});
