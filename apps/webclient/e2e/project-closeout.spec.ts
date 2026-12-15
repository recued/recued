import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type ProjectCloseoutApplyRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 590 } });

test('reviews open work, retries a lost completion reply and reopens the saved closeout', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = 1_800_000_000_000;
    for (const kind of WORK_ENTITY_KINDS) {
      store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    }
    store.writeProject({ id: 'launch', title: 'Client launch', source_id: 'recued.project' }, now);
    store.writeProject({ id: 'handoff', title: 'Support handoff', source_id: 'recued.project' }, now);
    store.writeTask({ id: 'access', title: 'Transfer access', parent_project_id: 'launch', source_id: 'recued.task' }, now);
    store.writeTask({ id: 'meeting', title: 'Send meeting notes', parent_project_id: 'launch', source_id: 'recued.task' }, now);
    const followUps = [
      'Update the support runbook', 'Share the escalation contacts', 'Archive launch documents', 'Review redirect coverage',
      'Record outstanding questions', 'Schedule the support check-in', 'Confirm alert routing', 'Assign the next release owner',
    ];
    for (const [index, title] of followUps.entries()) {
      store.writeTask({ id: `follow-up-${index}`, title, parent_project_id: 'launch', source_id: 'recued.task' }, now - index - 1);
    }
    store.writeCommitment({ id: 'acceptance', statement: 'Client will confirm delivery', source_id: 'recued.commitment',
      direction: 'inbound', derivation: 'user_declared', promised_at: now, blocks_project_ids: ['launch'] }, now);
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver });
    const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, now: () => now + 100 })!;
    const writes: ProjectCloseoutApplyRequest[] = [];
    const client = { instance_id: 'closeout-browser', client_kind: 'webclient' } as never;
    await page.exposeFunction('__closeoutRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources() } };
        const handler = handlers[method as keyof typeof handlers];
        if (!handler) return undefined;
        const result = await handler(args, client);
        if (method === 'work_entity.project.closeout.apply') {
          writes.push(args);
          if (writes.length === 1) return { error: { code: 'connection_lost', message: 'Reply was interrupted.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __closeoutRpc(method: string, args: unknown): Promise<unknown> }).__closeoutRpc(method, args) }));
    await page.goto(HARNESS_URL + '?data=today#data/project/launch');
    const start = page.getByRole('button', { name: 'Close out project', exact: true });
    const review = page.getByRole('dialog', { name: 'Close out project', exact: true });
    await start.click();
    await expect(review.getByText('10 open tasks · 1 open blocking commitment.', { exact: false })).toBeVisible();
    const blocker = review.getByRole('button', { name: 'Client will confirm delivery', exact: true });
    await blocker.click();
    await expect(page).toHaveURL(/#data\/commitment\/acceptance$/u);
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await expect(start).toBeFocused();
    expect(writes).toEqual([]);

    await start.click();
    await review.getByRole('checkbox', { name: 'Move Transfer access', exact: true }).check();
    const complete = review.getByRole('button', { name: 'Complete project', exact: true });
    await expect(complete).toBeDisabled();
    const destination = review.getByRole('combobox', { name: 'Move selected tasks to' });
    await destination.selectOption('handoff');
    await page.setViewportSize({ width: 1280, height: 620 });
    await blocker.scrollIntoViewIfNeeded();
    await expect(destination).toBeInViewport({ ratio: 1 });
    await expect(destination).toHaveValue('handoff');
    await expect(review.getByText('1 selected to move. 10 will stay open.', { exact: false })).toBeInViewport({ ratio: 1 });
    await complete.click();
    await expect(review.getByRole('alert')).toContainText('Retry to use the same request');
    await review.getByRole('button', { name: 'Retry completion', exact: true }).click();
    const record = page.getByRole('dialog', { name: 'Project closeout record', exact: true });
    await expect(record.getByRole('button', { name: 'Send meeting notes', exact: true })).toBeVisible();
    await expect(record.getByText('1 moved to Support handoff. 10 left open at closeout.', { exact: false })).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(store.readTask('access')?.parent_project_id).toBe('handoff');
    expect(store.readTask('meeting')?.parent_project_id).toBe('launch');
    expect(store.readCommitment('acceptance')?.lifecycle_state).toBe('pending');

    await page.reload();
    await page.getByText('Project actions', { exact: true }).click();
    await page.getByRole('button', { name: 'Closeout record', exact: true }).click();
    const moved = record.getByRole('listitem').filter({ hasText: 'Transfer access' });
    const remained = record.getByRole('listitem').filter({ hasText: 'Send meeting notes' });
    await expect(moved.getByText('Task · Moved', { exact: true })).toBeVisible();
    await expect(remained.getByText('Task · Left open', { exact: true })).toBeVisible();
    await moved.getByRole('button', { name: 'Transfer access', exact: true }).click();
    await expect(page).toHaveURL(/#data\/task\/access$/u);
    await expect(page.locator('.work-entity-task-reader')).toContainText('Transfer access');
  } finally {
    db.close();
  }
});
