import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type {
  FormResponseExportRpcRequest,
  FormResponseGetRpcRequest,
  FormResponseListQuery,
} from '@recued/contracts';
import Database from 'better-sqlite3';
import {
  handleFormResponseExport,
  handleFormResponseGet,
  handleFormResponseList,
} from '../../../backend/server/src/form-response-handler.js';
import { createFormResponseStore } from '../../../backend/server/src/storage/form-response-store.js';
import { HARNESS_URL, installFullAppHooks, SHELL_CONTENT } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 620 }, hasTouch: true });

test('Form responses search every page and restore the touch list through both Back paths', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    const store = createFormResponseStore(db);
    const forms = ['training-signup', 'project-intake', 'workshop-registration'];
    const start = Date.parse('2026-12-12T19:00:00Z');
    for (let index = 1; index <= 112; index += 1) {
      const id = `submission-${index}`;
      const form = index === 7 ? 'project-intake' : index === 107 ? 'workshop-registration' : forms[(index - 1) % forms.length]!;
      const email = index === 7 || index === 107 ? 'morgan.lee@example.test' : `respondent-${String(index).padStart(3, '0')}@example.test`;
      const added = start - (index - 1) * 60 * 60 * 1000;
      store.accept({
        submission_id: id,
        endpoint_id: form,
        form_definition_id: form,
        definition_snapshot: { form_definition_id: form, fields: [{ name: 'topic', label: 'Topic', type: 'text' }] },
        values: { topic: `Response ${index}` },
        visitor: { email },
        submitted_at: added - 1000,
        accepted_at: added,
        metadata: { template_ref: `foundation:intake/${form}` },
      });
      if (index === 1 || index === 7) store.setLifecycleState(id, 'declined', added + 1000);
      if (index === 107) store.setLifecycleState(id, 'in_review', added + 1000);
    }

    const deps = { store, now: () => start };
    const listReads: FormResponseListQuery[] = [];
    const exports: FormResponseExportRpcRequest[] = [];
    await page.exposeFunction('__formResponsesRpc', async (method: string, args: unknown) => {
      if (method === 'form_response.list') {
        listReads.push(args as FormResponseListQuery);
        return { result: await handleFormResponseList(deps, args as FormResponseListQuery) };
      }
      if (method === 'form_response.get') {
        return { result: await handleFormResponseGet(deps, args as FormResponseGetRpcRequest) };
      }
      if (method === 'form_response.export') {
        exports.push(args as FormResponseExportRpcRequest);
        return { result: await handleFormResponseExport(deps, args as FormResponseExportRpcRequest) };
      }
    });
    await page.addInitScript(() => Object.assign(window, {
      __connectionsFixture: (method: string, args: unknown) =>
        (window as unknown as { __formResponsesRpc(method: string, args: unknown): Promise<unknown> })
          .__formResponsesRpc(method, args),
    }));
    await page.goto(`${HARNESS_URL}?data=form-responses-paged#data/form_response`);
    await page.waitForFunction(() => window.__app?.ready === true);

    const rows = page.locator('[data-recued-data-form-response-row]');
    const target = page.locator('[data-recued-data-form-response-row="submission-107"]').getByRole('button');
    const search = page.getByRole('searchbox', { name: 'Search respondent email' });
    const form = page.getByRole('combobox', { name: 'Form', exact: true });
    const status = page.getByRole('combobox', { name: 'Status', exact: true });
    const back = page.getByRole('button', { name: '← Back to form responses', exact: true });
    const detail = page.getByRole('heading', { name: 'morgan.lee@example.test', exact: true });

    await expect(rows).toHaveCount(100);
    await expect(target).toHaveCount(0);
    await expect(rows.first()).toContainText('Added');
    await expect(rows.first()).toContainText('Declined');
    await search.fill('MORGAN.LEE');
    await expect(rows).toHaveCount(2);
    await expect(target).toBeVisible();
    await expect(search).toBeFocused();
    await expect(page.getByRole('button', { name: 'Save current view', exact: true })).toBeDisabled();
    expect(listReads.every((query) => query.before === undefined)).toBe(true);

    await page.getByRole('button', { name: 'Filters', exact: true }).tap();
    await form.selectOption('workshop-registration');
    await expect(rows).toHaveCount(1);
    await status.selectOption('declined');
    await expect(page.getByText('No responses match your search and filters.')).toBeVisible();
    await status.selectOption('in_review');
    await expect(target).toBeVisible();

    await page.locator('summary').filter({ hasText: /^Export all$/ }).tap();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV', exact: true }).tap();
    const file = await download;
    expect(file.suggestedFilename()).toBe('form-responses-2026-12-12.csv');
    expect((await readFile(await file.path(), 'utf8')).split('\r\n')).toHaveLength(113);
    expect(exports).toEqual([{ format: 'csv' }]);

    await target.tap();
    await expect(detail).toBeFocused();
    await back.tap();
    await expect(target).toBeFocused();
    await expect(search).toHaveValue('MORGAN.LEE');
    await expect(form).toHaveValue('workshop-registration');
    await expect(status).toHaveValue('in_review');

    await page.getByRole('button', { name: 'Clear all', exact: true }).tap();
    await search.fill('@example.test');
    await expect(rows).toHaveCount(100);
    await page.getByRole('button', { name: 'Load more', exact: true }).tap();
    await expect(rows).toHaveCount(112);
    expect(listReads.at(-1)).toMatchObject({
      search_email: '@example.test',
      before: { submission_id: 'submission-100' },
    });

    const readsBeforeOpening = listReads.length;
    await target.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    const scrollTop = () => page.locator(`[${SHELL_CONTENT}]`).evaluate((node) => node.scrollTop);
    const initialTop = await scrollTop();
    expect(initialTop).toBeGreaterThan(0);

    for (const goBack of [() => back.tap(), () => page.goBack()]) {
      await target.tap();
      await expect(detail).toBeFocused();
      await goBack();
      await expect(page).toHaveURL(/#data\/form_response$/);
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport({ ratio: 1 });
      await expect(rows).toHaveCount(112);
      await expect(search).toHaveValue('@example.test');
      await expect.poll(async () => Math.abs(await scrollTop() - initialTop)).toBeLessThan(3);
    }
    expect(listReads).toHaveLength(readsBeforeOpening);
  } finally {
    db.close();
  }
});
