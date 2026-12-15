import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'America/Los_Angeles' });

const reader = (page: Page) => page.locator('.work-entity-task-reader');
const editor = (page: Page) => page.locator('.work-entity-dialog[data-kind="task"][data-mode="edit"]');
const checklist = (page: Page) => reader(page).getByRole('region', { name: 'Checklist', exact: true });
const save = (page: Page) => editor(page).getByRole('button', { name: 'Save', exact: true }).click();
const edit = (page: Page) => reader(page).getByRole('button', { name: 'Edit', exact: true }).click();
const addStep = async (page: Page, index: number, label: string): Promise<void> => {
  await editor(page).getByRole('button', { name: 'Add step', exact: true }).click();
  const input = editor(page).getByRole('textbox', { name: `Checklist step ${index}`, exact: true });
  await expect(input).toBeFocused();
  await input.fill(label);
};

test('edits checklist steps, saves progress separately from completion, and reuses the checklist on the next task', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { taskRepeats: true, taskChecklists: true });
  try {
    await page.goto(`${HARNESS_URL}?journey=verification&server_profiles=multiple#data/task/task-one`);
    await expect(reader(page)).toBeVisible();
    await edit(page);
    await editor(page).getByRole('combobox', { name: 'Repeat', exact: true }).selectOption('weekly');
    await editor(page).getByRole('combobox', { name: 'Create the next task', exact: true }).selectOption('after_completion');
    await addStep(page, 1, 'Update the ticket');
    await addStep(page, 2, 'Attach the files');
    await save(page);
    await expect(checklist(page).getByRole('status')).toHaveText('0 of 2 done');

    const ticket = checklist(page).getByRole('checkbox', { name: 'Update the ticket', exact: true });
    await ticket.press('Space');
    await expect(checklist(page).getByRole('status')).toHaveText('1 of 2 done');
    await expect(ticket).toBeFocused();
    await page.reload();
    await expect(ticket).toBeChecked();
    expect(fixture.task().done).toBe(false);

    await edit(page);
    await expect(editor(page).getByText('Step edits here also apply to future occurrences.', { exact: true })).toBeVisible();
    await editor(page).getByRole('textbox', { name: 'Checklist step 1', exact: true }).fill('Update the project ticket');
    await editor(page).getByRole('button', { name: 'Remove checklist step 2', exact: true }).click();
    await addStep(page, 2, 'Confirm Monday’s owner');
    await save(page);
    await expect(checklist(page).getByRole('checkbox', { name: 'Update the project ticket', exact: true })).toBeChecked();
    await checklist(page).getByRole('checkbox', { name: 'Confirm Monday’s owner', exact: true }).check();
    await expect(checklist(page).getByRole('status')).toHaveText('2 of 2 done');
    expect(fixture.task().done).toBe(false);

    await reader(page).getByRole('button', { name: 'Complete', exact: true }).click();
    await expect(reader(page).locator('[data-task-completion-status]')).toHaveText('Task completed.');
    const repeat = reader(page).locator('[data-task-section="repeat"]');
    await repeat.locator('summary').click();
    const next = repeat.locator('[data-task-repeat-link]');
    await next.click();
    await expect(checklist(page).getByRole('checkbox', { name: 'Update the project ticket', exact: true })).not.toBeChecked();
    await expect(checklist(page).getByRole('checkbox', { name: 'Confirm Monday’s owner', exact: true })).not.toBeChecked();
    await expect(checklist(page).getByRole('status')).toHaveText('0 of 2 done');
    expect(fixture.task().checklist?.steps.map(step => step.checked)).toEqual([true, true]);
  } finally { fixture.dispose(); }
});
