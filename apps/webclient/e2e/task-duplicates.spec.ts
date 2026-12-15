import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 590 }, timezoneId: 'UTC' });

test('groups two sources through reload and a source update, then separates the original tasks', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = Date.UTC(2026, 11, 1, 12);
    const tomorrow = now + 86_400_000;
    store.registerSource({ id: 'recued.task', top_tier_kind: 'task', source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    store.registerSource({ id: 'hubspot.task', top_tier_kind: 'task', source_kind: 'connection', source_label: 'HubSpot', write_capable: false });
    store.writeTask({ id: 'local-scope', source_id: 'recued.task', title: 'Send Acme scope', due_at: now - 60_000 }, now - 1000);
    store.writeTask({ id: 'crm-scope', source_id: 'hubspot.task', source_record_id: 'hubspot-follow-up',
      title: 'Send Acme scope and proposal', due_at: now + 60_000 }, now - 1000);
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver });
    const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, now: () => now })!;
    const client = { instance_id: 'duplicates-browser', client_kind: 'webclient' } as never;
    await page.exposeFunction('__taskDuplicateRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources() } };
        const handler = Object.hasOwn(handlers, method) ? handlers[method as keyof typeof handlers] : undefined;
        return handler ? { result: await handler(args, client) } : undefined;
      } catch (failure) {
        return { error: { code: String((failure as { code?: string }).code ?? 'unavailable'),
          message: failure instanceof Error ? failure.message : String(failure) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __taskDuplicateRpc(method: string, args: unknown): Promise<unknown> }).__taskDuplicateRpc(method, args) }));
    await page.clock.install({ time: new Date(now) });
    const address = HARNESS_URL + '?data=today';
    await page.goto(address + '#data/task');
    const taskRow = (id: string) => page.locator(`[data-action="open-edit-work-entity"][data-entity-id="${id}"]`);
    const todayRow = (id: string) => page.locator(`[data-today-item="task:${id}"]`);
    const review = page.getByRole('dialog', { name: 'Review duplicate tasks', exact: true });
    const openReview = () => page.getByRole('button', { name: 'Review duplicates', exact: true }).click();
    await expect(taskRow('crm-scope')).toBeVisible();
    await taskRow('local-scope').click();
    await openReview();
    await expect(review.getByRole('heading', { name: 'Send Acme scope', exact: true })).toBeVisible();
    const sameWork = review.getByRole('button', { name: 'Same work', exact: true });
    await expect(sameWork).toBeDisabled();
    await review.getByRole('radio', { name: 'Use HubSpot task', exact: true }).check();
    await sameWork.click();
    await expect(review.getByText('These tasks are grouped.', { exact: true })).toBeVisible();
    await expect(review.getByRole('link', { name: 'Open Recued task', exact: true })).toHaveAttribute('href', '#data/task/local-scope');
    await review.getByRole('button', { name: 'Close', exact: true }).click();

    await page.goto(address + '#data/task');
    await page.reload();
    await expect(taskRow('crm-scope')).toBeVisible();
    await expect(taskRow('local-scope')).toHaveCount(0);
    // A later snapshot from the connected source updates the chosen task in place.
    store.writeTask({ id: 'crm-scope', source_id: 'hubspot.task', source_record_id: 'hubspot-follow-up',
      title: 'Send Acme approved scope', due_at: tomorrow }, now + 50);
    await page.goto(address + '#today');
    await expect(page.locator('[data-today-group="next"]').locator(todayRow('crm-scope'))).toContainText('Send Acme approved scope');
    await expect(todayRow('local-scope')).toHaveCount(0);
    await todayRow('crm-scope').getByRole('link', { name: 'Send Acme approved scope', exact: true }).click();
    await openReview();
    await review.getByRole('link', { name: 'Open Recued task', exact: true }).click();
    await expect(page).toHaveURL(/#data\/task\/local-scope$/);
    await openReview();
    await review.getByRole('button', { name: 'Separate tasks', exact: true }).click();
    await expect(review.getByText('Tasks separated.', { exact: true })).toBeVisible();
    await review.getByRole('button', { name: 'Close', exact: true }).click();
    await page.goto(address + '#today');
    await expect(todayRow('local-scope')).toBeVisible();
    await expect(todayRow('crm-scope')).toBeVisible();
  } finally {
    db.close();
  }
});
