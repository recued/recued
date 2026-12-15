import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import type { RecordsRecipeBatch, RecordsRecipeBatchListRequest, RecordsRecipeBatchPreviewRequest, RecordsRecipeBatchSelection, RecordsRecipeBatchStart } from '@recued/contracts';
import { RECORDS_RECIPE_BATCH_MAX, RpcError, type RecordsFieldEditApplyRequest } from '@recued/contracts';
import { fieldEditClient, recordsFieldEditFixture } from '../../../backend/server/src/__tests__/helpers/records-field-edit-fixture.js';
import { makeRecordsRpcHandlers } from '../../../backend/server/src/records-rpc-handler.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

test('Records reviews a field edit, refuses a stale row and retries a lost save reply once', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const db = new Database(':memory:');
  try {
    const f = recordsFieldEditFixture(db);
    f.add('east', 'East delivery', 'Road');
    f.add('west', 'West delivery', 'Rail');
    f.add('north', 'North delivery', 'Express');
    f.add('other', 'Unselected delivery', 'Sea');
    const { handlers } = makeRecordsRpcHandlers({ store: f.store, packName: () => 'Delivery Catalog' })!;
    const requests: RecordsFieldEditApplyRequest[] = [];
    let lost = false;
    await page.exposeFunction('__recordsFieldEditRpc', async (method: string, args: unknown) => {
      if (!Object.hasOwn(handlers, method)) return undefined;
      if (method === 'records.field_edit.apply') requests.push(args as RecordsFieldEditApplyRequest);
      try {
        const result = await handlers[method as keyof typeof handlers](args as never, fieldEditClient);
        if (method === 'records.field_edit.apply' && !lost) {
          lost = true;
          return { error: { code: 'timeout', message: 'The save reply was lost.' } };
        }
        return { result };
      } catch (cause) {
        return { error: { code: cause instanceof RpcError ? cause.code : 'internal_error',
          message: cause instanceof Error ? cause.message : String(cause) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __recordsFieldEditRpc(method: string, input: unknown): Promise<unknown> }).__recordsFieldEditRpc(method, args) }));
    await page.goto(`${HARNESS_URL}?data=records-navigation&settle_reads=1#data/records`);
    await page.getByRole('tab', { name: /^shipment\b/iu }).click();
    await page.getByRole('button', { name: 'Select records', exact: true }).click();
    for (const id of ['east', 'west', 'north']) await page.getByRole('checkbox', { name: 'Select record ' + id, exact: true }).check();
    const open = page.getByRole('button', { name: 'Edit selected rows…', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: 'Edit selected rows' });
    await expect(dialog.getByRole('combobox', { name: 'Field', exact: true }).getByRole('option')).toHaveText(['Category']);
    await dialog.getByRole('textbox', { name: 'New value', exact: true }).fill('Express');
    const review = dialog.getByRole('button', { name: 'Review changes', exact: true });
    const save = dialog.getByRole('button', { name: 'Save changes', exact: true });
    await review.click();
    await expect(dialog.getByRole('listitem').filter({ hasText: 'West delivery' })).toContainText('Rail → Express');
    await expect(dialog.getByRole('listitem').filter({ hasText: 'North delivery' })).toContainText('Already set');
    await expect(save).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport();

    f.revise('west', 'Air');
    await save.click();
    await expect(dialog.getByRole('status')).toContainText('Record “west” changed');
    expect(f.read('east').category).toBe('Road');
    expect(f.read('west').category).toBe('Air');
    await review.click();
    await expect(dialog.getByRole('listitem').filter({ hasText: 'West delivery' })).toContainText('Air → Express');
    await save.click();
    await dialog.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Updated 2 records. 1 already had this value.');
    expect(requests).toHaveLength(3);
    expect(requests[2]).toEqual(requests[1]);
    expect(f.read('east')._record.revision).toBe(1);
    expect(f.read('other').category).toBe('Sea');
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    const results = page.getByRole('list', { name: 'Records results', exact: true });
    for (const id of ['east', 'west', 'north']) {
      await expect(results.getByRole('button', { name: 'Open record ' + id, exact: true })).toContainText('Category Express');
    }
  } finally { db.close(); }
});

test('Records reviews exact recipe inputs and restores each result after reload', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const ids = Array.from({ length: 6 }, (_, index) => `job-${index + 1}`);
  const owner = { publisher: 'publisher-a', pack_slug: 'same-board' };
  await page.addInitScript(({ ids, now }) => {
    const batchesKey = 'records-batch-fixture-batches';
    const getBatches = (): RecordsRecipeBatch[] => JSON.parse(sessionStorage.getItem(batchesKey) ?? '[]');
    const fixture = async (method: string, raw: unknown) => {
      if (method === 'records.search') return { result: { records: ids.map(id => ({
        id, title: `Title for ${id}`, status: 'open', amount: '12.0000',
        _record: { entity: 'job', version: 1, revision: 0, created_at: now, updated_at: now },
      })) } };
      if (method === 'records.recipe_batch.list') return { result: { batches: getBatches() } };
      if (method === 'records.recipe_batch.preview') {
        const input = raw as RecordsRecipeBatchSelection;
        sessionStorage.setItem('records-batch-fixture-preview', JSON.stringify(input));
        return { result: {
          selection_revision: 'current-selection',
          records: input.record_ids.map(id => ({
            id, label: input.record_ids.length === 1 ? 'Changed while waiting' : `Title for ${id}`,
            revision: input.record_ids.length === 1 ? 1 : 0,
          })),
          recipes: [{ recipe_id: 'review-job', name: 'Review job', revision: 'current-recipe', missing_settings: [] }],
        } };
      }
      if (method === 'records.recipe_batch.start') {
        const request = raw as RecordsRecipeBatchStart;
        sessionStorage.setItem('records-batch-fixture-start', JSON.stringify(request));
        const batch: RecordsRecipeBatch = {
          batch_id: request.request_id, recipe_id: request.recipe_id, recipe_name: 'Review job', created_at: now,
          items: request.record_ids.map(record_id => ({ record_id, attempt: 0, state: 'queued' })),
        };
        sessionStorage.setItem(batchesKey, JSON.stringify([{
          ...batch, items: batch.items.map(item => item.record_id === ids[2] ? {
            ...item, attempt: 1, state: 'blocked', detail: 'The record changed. Review this record again.',
          } : { ...item, attempt: 1, state: 'succeeded', run_id: `run-${item.record_id}` }),
        }]));
        return { result: batch };
      }
      return undefined;
    };
    Object.assign(window, { __connectionsFixture: fixture });
  }, { ids, now: 1_790_000_000_000 });

  await page.goto(`${HARNESS_URL}?data=records-navigation&records_browse=1&settle_reads=1#data/records`);
  await page.waitForFunction(() => window.__app?.ready === true);
  const openJobs = () => page.getByRole('tab', { name: /^job\b/i }).click();
  await openJobs();
  await page.getByRole('button', { name: 'Select records for a recipe' }).click();
  for (const id of ids) await page.getByRole('checkbox', { name: `Select record ${id}`, exact: true }).click();
  await expect(page.getByText('6 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Review recipe…' }).click();
  const review = page.getByRole('region', { name: 'Review selected records' });
  await expect(review.getByRole('heading')).toBeFocused();
  await expect(review.getByRole('listitem')).toHaveCount(6);
  await expect(review.getByRole('combobox', { name: 'Recipe' })).toHaveValue('review-job');
  await review.getByRole('button', { name: 'Start batch' }).click();
  await expect(page.getByRole('region', { name: 'Recipe batch history' }).getByRole('link', { name: 'View run' })).toHaveCount(5);
  const request = await page.evaluate(() => JSON.parse(sessionStorage.getItem('records-batch-fixture-start')!));
  expect(request).toMatchObject({ owner, entity: 'job', record_ids: ids, recipe_id: 'review-job',
    recipe_revision: 'current-recipe', selection_revision: 'current-selection' });

  await page.reload();
  await page.waitForFunction(() => window.__app?.ready === true);
  await openJobs();
  await page.getByRole('button', { name: 'Recipe batches' }).click();
  const history = page.getByRole('region', { name: 'Recipe batch history' });
  await expect(history.getByRole('listitem')).toHaveCount(6);
  const changed = history.getByRole('listitem').filter({ hasText: ids[2] });
  await expect(changed.getByText('The record changed. Review this record again.')).toBeVisible();
  await expect(history.getByRole('link', { name: 'View run' }).first()).toHaveAttribute('href', '#logs/run-job-1');
  await changed.getByRole('button', { name: 'Review again…' }).click();
  await expect(review.getByRole('listitem')).toHaveText(['Changed while waiting job-3 Revision 1']);
});

test('keeps the recipe and recovery actions in reach during a long Records batch review', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const now = 1_790_000_000_000;
  const ids = Array.from({ length: RECORDS_RECIPE_BATCH_MAX }, (_, index) => `inspection-${index + 1}`);
  const starts: RecordsRecipeBatchStart[] = [];
  let lastRevision = 0;
  let saved: RecordsRecipeBatch | undefined;
  await page.exposeFunction('__batchLayoutFixture', (method: string, raw: unknown) => {
    if (method === 'records.search') return { result: {
      records: ids.map(id => ({
        id, title: `Inspection report ${id}`, status: 'open', amount: '12.0000',
        _record: { entity: 'job', version: 1, revision: id === ids.at(-1) ? lastRevision : 0, created_at: now, updated_at: now },
      })),
    } };
    if (method === 'records.recipe_batch.list') return { result: { batches: saved ? [saved] : [] } };
    if (method === 'records.recipe_batch.preview') {
      const input = raw as RecordsRecipeBatchSelection;
      return { result: {
        selection_revision: `selection-${lastRevision}`,
        records: input.record_ids.map(id => ({
          id, label: `Inspection report ${id}`, revision: id === ids.at(-1) ? lastRevision : 0,
        })),
        recipes: [
          { recipe_id: 'inspect', name: 'Prepare inspection summary', revision: 'recipe-1', missing_settings: [] },
          { recipe_id: 'archive', name: 'Archive inspection reports', revision: 'recipe-2', missing_settings: ['Destination folder'] },
        ],
      } };
    }
    if (method === 'records.recipe_batch.start') {
      const request = raw as RecordsRecipeBatchStart;
      starts.push(request);
      if (starts.length === 1) {
        lastRevision = 1;
        return { error: { code: 'records_recipe_batch_changed', message: 'These records changed. Review the selection again.' } };
      }
      if (!saved) {
        saved = {
          batch_id: request.request_id, recipe_id: request.recipe_id, recipe_name: 'Prepare inspection summary', created_at: now,
          items: request.record_ids.map(record_id => ({ record_id, state: 'queued', attempt: 0 })),
        };
        return { error: { code: 'connection_lost', message: 'The reply was lost after saving.' } };
      }
      return { result: saved };
    }
    return undefined;
  });
  await page.addInitScript(() => Object.assign(window, { __connectionsFixture:
    (window as unknown as { __batchLayoutFixture(method: string, args: unknown): Promise<unknown> }).__batchLayoutFixture }));
  await page.goto(`${HARNESS_URL}?data=records-navigation&records_browse=1&settle_reads=1#data/records`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.getByRole('tab', { name: /^job\b/i }).click();
  await page.getByRole('button', { name: 'Select records for a recipe', exact: true }).click();
  for (const id of ids) await page.getByRole('checkbox', { name: `Select record ${id}`, exact: true }).click();
  const reviewRecipe = page.getByRole('button', { name: 'Review recipe…', exact: true });
  await reviewRecipe.click();

  const review = page.getByRole('region', { name: 'Review selected records', exact: true });
  const heading = review.getByRole('heading');
  const rows = review.getByRole('list', { name: 'Reviewed records', exact: true }).getByRole('listitem');
  const actions = review.getByRole('group', { name: 'Recipe and batch actions', exact: true });
  const choice = actions.getByRole('combobox', { name: 'Recipe', exact: true });
  const start = actions.getByRole('button', { name: 'Start batch', exact: true });
  await expect(heading).toBeFocused();
  await expect(rows).toHaveCount(ids.length);
  await expect(rows.first()).toBeInViewport({ ratio: 1 });
  await expect(choice).toBeInViewport({ ratio: 1 });
  await expect(choice.getByRole('option', { name: 'Archive inspection reports · Needs settings' })).toHaveJSProperty('disabled', true);
  await expect(actions.getByText(/needs Destination folder/)).toBeInViewport();
  await expect(start).toHaveAccessibleDescription(`${ids.length} records reviewed`);
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(starts).toHaveLength(0);

  await rows.nth(17).evaluate(node => node.scrollIntoView({ block: 'center' }));
  await expect(heading).not.toBeInViewport();
  await expect(rows.nth(17)).toBeInViewport({ ratio: 1 });
  await expect(start).toBeInViewport({ ratio: 1 });
  await start.click();
  const stale = page.getByRole('region', { name: 'Run recipes on Records', exact: true }).getByRole('alert');
  await expect(stale).toHaveText('These records changed. Review the selection again.');
  await expect(stale).toBeInViewport({ ratio: 1 });
  await expect(reviewRecipe).toBeFocused();
  await expect(start).toHaveCount(0);

  await reviewRecipe.press('Enter');
  await expect(rows.last()).toContainText('Revision 1');
  await expect(heading).toBeFocused();
  await start.press('Enter');
  const retry = actions.getByRole('button', { name: 'Retry start', exact: true });
  await expect(retry).toBeFocused();
  await expect(actions.getByRole('alert')).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(actions.getByRole('button', { name: 'Cancel', exact: true })).toBeInViewport({ ratio: 1 });
  await retry.press('Enter');
  await expect(page.getByRole('region', { name: 'Recipe batch history', exact: true }).getByRole('listitem')).toHaveCount(ids.length);
  expect(starts).toHaveLength(3);
  expect(starts[0]).toMatchObject({ record_ids: ids, selection_revision: 'selection-0', recipe_id: 'inspect' });
  expect(starts[1]).toMatchObject({ record_ids: ids, selection_revision: 'selection-1', recipe_revision: 'recipe-1', recipe_id: 'inspect' });
  expect(starts[1]!.request_id).not.toBe(starts[0]!.request_id);
  expect(starts[2]).toEqual(starts[1]);
});

test('reviews remaining records, retries a lost start reply, and opens the linked original batch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const now = 1_790_000_000_000;
  const ids = ['finished', 'uncertain', 'changed', 'stopped'];
  const original: RecordsRecipeBatch = {
    batch_id: 'original-batch', recipe_id: 'review-job', recipe_name: 'Review job', created_at: now, remaining_count: 2,
    items: [
      { record_id: 'finished', state: 'succeeded', attempt: 1, run_id: 'finished-run' },
      { record_id: 'uncertain', state: 'needs_review', attempt: 1, run_id: 'uncertain-run' },
      { record_id: 'changed', state: 'blocked', attempt: 1 },
      { record_id: 'stopped', state: 'cancelled', attempt: 0 },
    ],
  };
  const previews: RecordsRecipeBatchPreviewRequest[] = [];
  const starts: RecordsRecipeBatchStart[] = [];
  const historyReads: RecordsRecipeBatchListRequest[] = [];
  let successor: RecordsRecipeBatch | undefined;
  await page.exposeFunction('__batchRemainingFixture', (method: string, raw: unknown) => {
    if (method === 'records.search') return { result: { records: ids.map(id => ({
      id, title: `Title for ${id}`, status: 'open', amount: '12.0000',
      _record: { entity: 'job', version: 1, revision: 0, created_at: now, updated_at: now },
    })) } };
    if (method === 'records.recipe_batch.list') {
      const request = raw as RecordsRecipeBatchListRequest;
      historyReads.push(request);
      const source = successor ? {
        ...original, remaining_count: 0,
        items: original.items.map((item, index) => index < 2 ? item : { ...item, successor_batch_id: successor!.batch_id }),
      } : original;
      // Model the source falling out of the recent list after the follow-up.
      return { result: { batches: successor ? request.include_batch_id === original.batch_id ? [successor, source] : [successor] : [source] } };
    }
    if (method === 'records.recipe_batch.preview') {
      const input = raw as RecordsRecipeBatchPreviewRequest;
      previews.push(input);
      return { result: {
        source_batch_id: original.batch_id, selection_revision: 'current-selection',
        records: [{ id: 'changed', label: 'Updated job', revision: 3 }, { id: 'stopped', label: 'Stopped job', revision: 1 }],
        recipes: [{ recipe_id: 'review-job', name: 'Review job updated', revision: 'current-recipe', missing_settings: [] }],
      } };
    }
    if (method === 'records.recipe_batch.start') {
      const request = raw as RecordsRecipeBatchStart;
      starts.push(request);
      if (!successor) {
        successor = { batch_id: request.request_id, source_batch_id: original.batch_id, recipe_id: 'review-job',
          recipe_name: 'Review job updated', created_at: now + 1000, remaining_count: 0,
          items: request.record_ids.map(record_id => ({ record_id, state: 'queued', attempt: 0 })) };
        return { error: { code: 'connection_lost', message: 'The reply was lost after saving.' } };
      }
      return { result: successor };
    }
    return undefined;
  });
  await page.addInitScript(() => {
    const fixture = (window as unknown as { __batchRemainingFixture(method: string, args: unknown): Promise<unknown> }).__batchRemainingFixture;
    Object.assign(window, { __connectionsFixture: fixture });
  });
  await page.goto(`${HARNESS_URL}?data=records-navigation&records_browse=1&settle_reads=1#data/records`);
  const openJobs = () => page.getByRole('tab', { name: /^job\b/i }).click();
  await openJobs();
  await page.getByRole('button', { name: 'Recipe batches' }).click();
  const history = page.getByRole('region', { name: 'Recipe batch history' });
  const reviewRemaining = history.getByRole('button', { name: 'Review remaining…' });
  await reviewRemaining.click();
  const review = page.getByRole('region', { name: 'Review remaining records' });
  await expect(review.getByRole('heading')).toBeFocused();
  await expect(review.getByRole('listitem')).toHaveText(['Updated job changed Revision 3', 'Stopped job stopped Revision 1']);
  expect(previews).toEqual([{ owner: { publisher: 'publisher-a', pack_slug: 'same-board' }, entity: 'job',
    source_batch_id: original.batch_id }]);
  expect(starts).toHaveLength(0);

  await review.getByRole('button', { name: 'Start follow-up batch' }).click();
  await review.getByRole('button', { name: 'Retry start', exact: true }).click();
  await expect(history.getByRole('button', { name: 'Open original batch' })).toBeVisible();
  expect(starts).toHaveLength(2);
  expect(starts[0]).toMatchObject({ source_batch_id: original.batch_id, record_ids: ['changed', 'stopped'],
    recipe_id: 'review-job', recipe_revision: 'current-recipe', selection_revision: 'current-selection' });
  expect(starts[1]).toEqual(starts[0]);

  await page.reload();
  await openJobs();
  await page.getByRole('button', { name: 'Recipe batches' }).click();
  await history.getByRole('button', { name: 'Open original batch' }).click();
  await expect(history.getByRole('link', { name: 'View run' })).toHaveCount(2);
  await expect(reviewRemaining).toHaveCount(0);
  expect(historyReads.some(args => args.include_batch_id === original.batch_id)).toBe(true);
  await history.getByRole('button', { name: 'Open follow-up batch' }).click();
  await expect(history.getByRole('button', { name: 'Open original batch' })).toBeVisible();
});
