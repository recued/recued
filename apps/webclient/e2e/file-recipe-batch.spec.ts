import { expect, test } from '@playwright/test';
import type { FileAttachmentSelection, FileRecipeBatch, FileRecipeBatchStart } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('Files reviews shared settings and reopens the per-file results after a lost start reply', async ({ page }) => {
  const now = 1_790_000_000_000;
  const files: FileAttachmentSelection[] = ['First clip', 'Second clip'].map((name, index) => ({
    file_id: `file:${String(index + 1).repeat(32)}`, filename: `${name}.mp4`, mime_type: 'video/mp4', media_class: 'video',
    size: 100, selection_revision: `selection-${index}`, version_saved_at: now + index * 60_000,
  }));
  await page.setViewportSize({ width: 390, height: 650 });
  await page.addInitScript(({ files, now }) => {
    const key = 'file-recipe-batch-result';
    const starts = 'file-recipe-batch-starts';
    Object.assign(window, { __connectionsFixture: async (method: string, input: unknown) => {
      if (method === 'collection.listInstances') return { result: { instances: [{ platform: 'file', slug: 'received',
        adapter_type: 'received', auth_state: 'healthy', last_synced_at: now,
        caps: { read: 'yes', write: 'no', delete: 'no', watch: 'none', mirror: 'full', auth: 'none' } }] } };
      if (method === 'data.file.attachments.list') return { result: { files } };
      if (method === 'data.file.attachments.sources') return { result: { sources: [] } };
      if (method === 'data.file.recipe_batch.preview') return { result: {
        selection_revision: 'reviewed', files: files.map(file => ({
          file_id: file.file_id, filename: file.filename, saved_at: file.version_saved_at!, version_key: file.selection_revision,
        })),
        recipes: [{ recipe_id: 'convert-video', name: 'Convert video', revision: 'installed', missing_saved_settings: [],
          settings: [{ key: 'preset', hint: { label: 'Encoder preset', type: 'enum', options: ['medium', 'fast'] }, value: 'medium' },
            { key: 'quality', hint: { label: 'Quality', type: 'number' }, value: 23 }] }],
      } };
      if (method === 'data.file.recipe_batch.start') {
        const request = input as FileRecipeBatchStart;
        const attempts: FileRecipeBatchStart[] = JSON.parse(sessionStorage.getItem(starts) ?? '[]');
        sessionStorage.setItem(starts, JSON.stringify([...attempts, request]));
        const previous = sessionStorage.getItem(key);
        if (previous) return { result: JSON.parse(previous) };
        const batch: FileRecipeBatch = {
          batch_id: request.request_id, recipe_id: request.recipe_id, recipe_name: 'Convert video', created_at: now,
          items: files.map((file, index) => ({
            file_id: file.file_id, filename: file.filename, version_key: file.selection_revision, saved_at: file.version_saved_at!,
            state: index === 0 ? 'succeeded' : 'awaiting_approval', run_id: `run-clip-${index}`,
            ...(index === 0 ? { outputs: [{ ...file, file_id: 'file:' + 'a'.repeat(32), filename: 'Converted clip.mp4' }] } : {}),
          })),
        };
        sessionStorage.setItem(key, JSON.stringify(batch));
        return { error: { code: 'timeout', message: 'The server did not confirm the request.' } };
      }
      if (method === 'data.file.recipe_batch.list') {
        const result = sessionStorage.getItem(key);
        return { result: { batches: result ? [JSON.parse(result)] : [] } };
      }
      return undefined;
    } });
  }, { files, now });

  await page.goto(`${HARNESS_URL}?journey=verification#data/files`);
  await page.waitForFunction(() => window.__app?.ready === true);
  for (const file of files) await page.getByRole('checkbox', { name: `Select ${file.filename}`, exact: true }).check();
  await page.getByRole('button', { name: 'Run recipe…', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Run recipe on selected files' });
  await expect(review.getByRole('list', { name: 'Reviewed file versions' }).getByRole('listitem')).toHaveCount(2);
  await review.getByLabel('Encoder preset').selectOption('fast');
  // A number box left empty is asked for: the files would run with the saved 23, and the box shows none.
  await review.getByLabel('Quality').fill('');
  await review.getByRole('button', { name: 'Start batch' }).click();
  await expect(review.getByRole('alert')).toHaveText('Quality: type a number.');
  await review.getByLabel('Quality').fill('20');
  await review.getByRole('button', { name: 'Start batch' }).click();
  await review.getByRole('button', { name: 'Check batch start' }).click();
  const results = page.getByRole('dialog', { name: 'File recipe batches', exact: true });
  await expect(results.getByRole('link', { name: 'View run' }).first()).toHaveAttribute('href', '#logs/run-clip-0');
  const sent = await page.evaluate(() => JSON.parse(sessionStorage.getItem('file-recipe-batch-starts')!)) as FileRecipeBatchStart[];
  expect(sent).toEqual([sent[0], sent[0]]);
  expect(sent[0]).toMatchObject({ settings: { preset: 'fast', quality: 20 }, file_ids: files.map(file => file.file_id), selection_revision: 'reviewed' });

  await page.reload();
  await page.getByLabel('More file actions', { exact: true }).click();
  await page.getByRole('button', { name: 'Recipe batches', exact: true }).click();
  await expect(results.getByRole('button', { name: 'Open Converted clip.mp4' })).toBeVisible();
  await expect(results.getByText('Needs approval', { exact: false })).toBeVisible();
});
