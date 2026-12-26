import { expect, test } from '@playwright/test';
import Database from 'better-sqlite3';
import type { FormResponseGetRpcRequest, FormResponseListQuery } from '@recued/contracts';
import { handleFormResponseGet, handleFormResponseList } from '../../../backend/server/src/form-response-handler.js';
import { createFormResponseStore } from '../../../backend/server/src/storage/form-response-store.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { openReceptionReview, RECORD_OPEN, recordDetails, recordRow, recordToggle } from './helpers/reception-review-fixture.js';

installFullAppHooks();

test.describe('Reception Records on a short phone', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true });

  test('a waiting request is actionable on entry and returning keeps the filters without reopening answers', async ({ page }) => {
    await openReceptionReview(page);
    await expect(recordRow(page)).toBeInViewport({ ratio: 1 });
    const bookings = page.getByRole('button', { name: 'Bookings', exact: true });
    const waiting = page.getByRole('button', { name: 'Waiting', exact: true });
    await bookings.tap();
    await waiting.tap();
    await recordToggle(page).tap();
    await expect(recordDetails(page).getByText('Morgan Lake')).toBeInViewport({ ratio: 1 });
    await expect(recordDetails(page).getByRole('link', { name: 'Write to morgan@example.test' })).toBeInViewport({ ratio: 1 });

    const requests = page.getByRole('tab', { name: 'Requests' });
    await requests.press('ArrowRight');
    await expect(recordDetails(page)).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(requests).toBeFocused();
    await expect(bookings).toHaveAttribute('aria-pressed', 'true');
    await expect(waiting).toHaveAttribute('aria-pressed', 'true');
    await expect(recordToggle(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByText('Morgan Lake')).toHaveCount(0);
    expect(await page.evaluate(method => window.__receptionReview.calls.filter(call => call.method === method), RECORD_OPEN)).toHaveLength(1);
  });

  test('server filters reach beyond page one and preserve the visible response through Back and tab changes', async ({ page }) => {
    const db = new Database(':memory:');
    try {
      const store = createFormResponseStore(db);
      for (let i = 1; i <= 52; i++) {
        const at = 1700000000000 - i * 60000;
        store.accept({
          submission_id: `entry-${i}`, endpoint_id: 'studio', form_definition_id: i === 52 ? 'site-visit' : 'client-brief',
          definition_snapshot: { fields: [{ name: 'project', label: 'Project', type: 'text' }] },
          values: { project: `Project ${i}` }, visitor: { email: `visitor-${i}@example.test` },
          submitted_at: at - 1000, accepted_at: at,
        });
      }
      store.setLifecycleState('entry-52', 'in_review', 1700000000000);
      const reads: FormResponseListQuery[] = [];
      let resume: (() => void) | undefined;
      await page.exposeFunction('__recordsRead', async (method: string, args: unknown) => {
        if (method === 'form_response.list') {
          const query = args as FormResponseListQuery;
          reads.push(query);
          const result = await handleFormResponseList({ store }, query);
          if (query.before && !query.search_email) await new Promise<void>(resolve => { resume = resolve; });
          return { result };
        }
        if (method === 'form_response.get') {
          return { result: await handleFormResponseGet({ store }, args as FormResponseGetRpcRequest) };
        }
      });
      await page.addInitScript(() => Object.assign(window, {
        __connectionsFixture: (method: string, args: unknown) =>
          (window as unknown as { __recordsRead(method: string, args: unknown): Promise<unknown> }).__recordsRead(method, args),
      }));
      await openReceptionReview(page);
      const responses = page.getByRole('tab', { name: 'Responses', exact: true });
      const rows = page.locator('[data-recued-reception-response-row]');
      const search = page.getByRole('searchbox', { name: 'Search respondent email' });
      const form = page.getByRole('combobox', { name: 'Form', exact: true });
      const status = page.getByRole('combobox', { name: 'Status', exact: true });
      const more = page.getByRole('button', { name: 'Load more', exact: true });
      await responses.tap();
      await expect(rows).toHaveCount(50);
      await more.tap();
      await expect.poll(() => !!resume).toBe(true);
      await search.fill('VISITOR-52@');
      await expect(rows).toHaveCount(1);
      await expect(search).toBeFocused();
      await expect(rows).toContainText('visitor-52@example.test');
      resume!();
      await form.selectOption('site-visit');
      await status.selectOption('declined');
      await expect(page.getByText('No responses match these filters.')).toBeVisible();
      await status.selectOption('in_review');
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('In review');
      await page.getByRole('button', { name: 'Clear filters' }).tap();
      await expect(search).toHaveValue('');
      await expect(rows).toHaveCount(50);
      await search.fill('@example.test');
      await form.selectOption('client-brief');
      await status.selectOption('received');
      await more.tap();
      const last = page.getByRole('button', { name: /visitor-51@example.test/ });
      await expect(last).toBeFocused();
      await expect(last).toBeInViewport({ ratio: 1 });
      expect(reads.at(-1)).toMatchObject({
        search_email: '@example.test', form_definition_id: 'client-brief', lifecycle_states: ['received'],
        before: { submission_id: 'entry-50' },
      });
      await last.tap();
      await expect(page.getByText('Project 51', { exact: true })).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: 'Back to form responses' }).tap();
      await expect(last).toBeFocused();
      await expect(last).toBeInViewport({ ratio: 1 });

      await page.getByRole('tab', { name: 'Requests', exact: true }).tap();
      await expect(recordToggle(page)).toBeVisible();
      await responses.tap();
      await expect(rows).toHaveCount(51);
      await expect(last).toBeInViewport({ ratio: 1 });
      await expect(search).toHaveValue('@example.test');
      await expect(form).toHaveValue('client-brief');
      await expect(status).toHaveValue('received');
      await expect(page.getByText('Project 51', { exact: true })).toHaveCount(0);
    } finally {
      db.close();
    }
  });
});

test('desktop review can change responses while the previous detail is pending and returns to the latest choice', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await page.goto(`${HARNESS_URL}?data=form-responses-paged&form_response_workspace=1#reception/records`);
  await page.getByRole('tab', { name: 'Responses', exact: true }).click();
  const row = (i: number) => page.locator(`[data-recued-reception-response-row="submission-${i}"] button`);
  await page.evaluate(() => window.__app.holdRpcResponses?.('form_response.get'));
  await row(0).press('Enter');
  await expect(page.getByText('Loading response…')).toBeVisible();
  await row(1).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('form_response.get'))).toBe(2);
  await expect.poll(() => page.evaluate(() => window.__app.releaseRpcResponses?.('form_response.get', 1))).toBe(1);
  await expect(page.getByRole('heading', { name: 'visitor-1@example.test' })).toBeFocused();
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('form_response.get'))).toBe(1);
  await expect(row(1)).toHaveAttribute('aria-current', 'true');
  await expect(row(1)).toBeInViewport({ ratio: 1 });
  await page.getByRole('button', { name: 'Back to form responses' }).press('Enter');
  await expect(row(1)).toBeFocused();
  await expect(row(1)).toBeInViewport({ ratio: 1 });
});
