import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 740 } });

test('relinks a renamed Markdown note, reviews later edits, and keeps links to the same note', async ({ page, browserName }) => {
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const fixture = await installTaskReaderFixture(page, { noteMarkdownImport: true, noteVersions: true });
  const temp = await mkdtemp(join(tmpdir(), 'recued-notes-import-'));
  const folder = join(temp, 'Team handbook');
  try {
    await mkdir(join(folder, 'decisions'), { recursive: true });
    await Promise.all([
      writeFile(join(folder, 'Onboarding.md'), '# Project handbook\n\n[Rollout decision](decisions/Rollout.md) · [Missing](todo.md)'),
      writeFile(join(folder, 'decisions', 'Rollout.md'), '# Decision\n\nPermit staged rollout for the pilot.'),
    ]);
    const url = `${HARNESS_URL}?journey=verification&server_profiles=multiple`;
    const more = page.getByRole('button', { name: 'More note actions', exact: true });
    const openImport = async () => {
      await more.click();
      await page.getByRole('button', { name: 'Import Markdown folder', exact: true }).click();
    };
    const choose = async (checkReturnFocus = false) => {
      await page.goto(`${url}#data/note`);
      await openImport();
      const dialog = page.getByRole('dialog', { name: 'Import Markdown folder' });
      if (checkReturnFocus) {
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(more).toBeFocused();
        await openImport();
      }
      await dialog.getByLabel('Markdown folder', { exact: true }).setInputFiles(folder);
      return dialog;
    };
    const review = await choose(true);
    await expect(review.getByRole('status')).toContainText('2 notes ready to import');
    await review.getByText('Unresolved links (1)', { exact: true }).click();
    await expect(review.getByText('todo.md', { exact: true })).toBeVisible();
    expect(fixture.notes()).toHaveLength(0);
    await review.getByRole('button', { name: 'Import 2 notes', exact: true }).click();
    await expect(review.getByRole('status')).toHaveText('Imported 2 notes.');
    await review.getByRole('link', { name: 'Open Onboarding', exact: true }).click();
    const reader = page.locator('.work-entity-note-reader');
    await expect(reader.getByRole('heading', { name: 'Onboarding', exact: true })).toBeVisible();
    await reader.getByRole('button', { name: 'Formatted', exact: true }).click();
    await reader.getByRole('link', { name: 'Rollout decision', exact: true }).click();
    await expect(reader.getByRole('heading', { name: 'Rollout', exact: true })).toBeVisible();
    await expect(reader).toContainText('Permit staged rollout for the pilot.');
    const rolloutUrl = page.url();
    const taskLink = `${HARNESS_URL}${new URL(rolloutUrl).hash}`;
    fixture.update({ body: `Release decision: ${taskLink}` });

    await page.goto(`${url}#data/search`);
    await page.getByRole('searchbox', { name: 'Search everything', exact: true }).fill('staged rollout');
    await page.getByRole('button', { name: /^Rollout\b.*Permit staged rollout for the pilot/ }).click();
    await expect(reader.getByRole('heading', { name: 'Rollout', exact: true })).toBeVisible();

    const repeated = await choose();
    await expect(repeated.getByRole('status')).toContainText('No new notes to import');
    await expect(repeated.getByRole('link', { name: 'Open Rollout', exact: true })).toBeVisible();
    expect(fixture.notes()).toHaveLength(2);
    await repeated.getByRole('link', { name: 'Open Rollout', exact: true }).click();
    await reader.getByRole('button', { name: 'Edit', exact: true }).click();
    const editor = page.locator('.work-entity-dialog[data-kind="note"][data-mode="edit"]');
    const localEdit = 'Keep the signed approval from the owner.';
    await editor.locator('textarea[data-form-field="body"]').fill(localEdit);
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(reader).toContainText(localEdit);

    await rename(join(folder, 'decisions', 'Rollout.md'), join(folder, 'decisions', 'Pilot.md'));
    const renamed = await choose();
    const change = renamed.getByRole('listitem').filter({ hasText: 'decisions/Rollout.md → decisions/Pilot.md' });
    await expect(change).toBeVisible();
    const relink = change.getByRole('button', { name: 'Relink to existing note Rollout', exact: true });
    await relink.click();
    await expect(renamed.getByRole('status')).toContainText('Relinked Rollout to decisions/Pilot.md.');
    await renamed.getByRole('link', { name: 'Open Rollout', exact: true }).click();
    await expect(page).toHaveURL(rolloutUrl);
    await expect(reader).toContainText(localEdit);
    expect(fixture.notes()).toHaveLength(2);

    const folderEdit = 'The supplier pilot is now approved.';
    const revisedMarkdown = `# Decision\n\n${folderEdit}\n\n` + 'Record each pilot checkpoint and confirm the review with the supplier.\n\n'.repeat(20);
    await Promise.all([
      writeFile(join(folder, 'Onboarding.md'), 'Changed on disk. Keep the saved note instead.'),
      writeFile(join(folder, 'decisions', 'Pilot.md'), revisedMarkdown),
    ]);
    const updates = await choose();
    const compare = updates.getByRole('button', { name: 'Compare Rollout', exact: true });
    await compare.click();
    await expect(updates.getByRole('region', { name: 'Saved note', exact: true })).toContainText(localEdit);
    await expect(updates.getByRole('region', { name: 'Incoming Markdown', exact: true })).toContainText(folderEdit);
    const back = updates.getByRole('button', { name: 'Back to folder', exact: true });
    const select = updates.getByRole('button', { name: 'Select update', exact: true });
    await page.keyboard.press(tab);
    await expect(back).toBeFocused();
    await expect(back).toBeInViewport();
    await page.keyboard.press(tab);
    await expect(select).toBeFocused();
    await expect(select).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(compare).toBeFocused();
    await updates.getByRole('button', { name: 'Update 1 note', exact: true }).click();
    await expect(updates.getByRole('status')).toHaveText('Updated 1 note.');
    await updates.getByRole('link', { name: 'Open Onboarding', exact: true }).click();
    await expect(reader.getByRole('heading', { name: 'Onboarding', exact: true })).toBeVisible();
    if (!(await reader.getByRole('link', { name: 'Rollout decision', exact: true }).isVisible())) {
      await reader.getByRole('button', { name: 'Formatted', exact: true }).click();
    }
    await reader.getByRole('link', { name: 'Rollout decision', exact: true }).click();
    await expect(page).toHaveURL(rolloutUrl);
    await expect(reader).toContainText(folderEdit);
    await reader.getByRole('button', { name: 'Version history', exact: true }).click();
    const versions = page.getByRole('dialog', { name: 'Version history', exact: true });
    await expect(versions.getByRole('region', { name: 'Selected version', exact: true })).toContainText(localEdit);
    await versions.getByRole('button', { name: 'Restore this version', exact: true }).click();
    await expect(reader).toContainText(localEdit);
    await expect(page).toHaveURL(rolloutUrl);
    expect(fixture.notes()).toHaveLength(2);

    await page.goto(`${url}#data/task/task-one`);
    await page.locator('.work-entity-task-reader a[data-task-note-link]').click();
    await expect(page).toHaveURL(rolloutUrl);
    await expect(reader).toContainText(localEdit);
  } finally {
    fixture.dispose();
    await rm(temp, { recursive: true, force: true });
  }
});
