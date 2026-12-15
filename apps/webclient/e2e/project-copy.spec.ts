import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type ProjectCopyRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ locale: 'en-US', timezoneId: 'America/Los_Angeles' });

test('keeps copy options in reach and retries the same selected tasks after a lost reply', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = Date.parse('2026-02-24T12:00:00Z');
    for (const kind of WORK_ENTITY_KINDS) store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind,
      source_kind: 'builtin', source_label: 'Recued', write_capable: true, registered_at: now });
    store.writeProject({ id: 'starter', source_id: 'recued.project', title: 'Client onboarding', target_completion_at: Date.parse('2026-03-06') }, now);
    store.writeTask({ id: 'docs', source_id: 'recued.task', title: 'Collect documents', due_at: Date.parse('2026-03-04'), parent_project_id: 'starter', done: true }, now);
    store.writeTask({ id: 'kickoff', source_id: 'recued.task', title: 'Kickoff', due_at: Date.parse('2026-03-05'), parent_project_id: 'starter', blocks_task_ids: ['docs'] }, now + 1);
    store.writeTask({ id: 'extras', source_id: 'recued.task', title: 'Optional extras', parent_project_id: 'starter' }, now + 2);
    for (let i = 1; i <= 13; i++) {
      store.writeTask({ id: `review-${i}`, source_id: 'recued.task', title: `Review onboarding step ${i}`, parent_project_id: 'starter' }, now + 2 + i);
    }
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver });
    const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers })!;
    const client = { instance_id: 'project-copy-browser', client_kind: 'webclient' } as never;
    const writes: ProjectCopyRequest[] = [];
    await page.exposeFunction('__projectCopyRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources() } };
        const handler = handlers[method as keyof typeof handlers];
        if (!handler) return undefined;
        const result = await handler(args, client);
        if (method === 'work_entity.project.copy.create') {
          writes.push(args);
          if (writes.length === 1) return { error: { code: 'connection_lost', message: 'Copy acknowledgement was lost.' } };
        }
        return { result };
      } catch (error) { return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
        message: error instanceof Error ? error.message : String(error) } }; }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __projectCopyRpc(method: string, args: unknown): Promise<unknown> }).__projectCopyRpc(method, args) }));
    const phone = { width: 390, height: 590 };
    const desktop = { width: 1280, height: 620 };
    await page.setViewportSize(phone);
    await page.goto(`${HARNESS_URL}?data=today#data/project/starter`);
    const start = page.getByRole('button', { name: 'Start from this project' });
    const dialog = page.getByRole('dialog', { name: 'Start from this project' });
    await start.click();
    await expect(dialog.getByRole('checkbox', { name: 'Collect documents' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(start).toBeFocused();
    expect(writes).toEqual([]);

    await page.setViewportSize(desktop);
    const actions = page.getByText('Project actions', { exact: true });
    await expect(start).toBeFocused();
    await start.press('Escape');
    await expect(actions).toBeFocused();
    await expect(start).toHaveCount(0);

    await actions.press('Enter');
    await start.press('Enter');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(start).toBeFocused();
    await start.click();
    const name = dialog.getByRole('textbox', { name: 'Project name' });
    const target = dialog.getByLabel('Target date');
    const documentsChoice = dialog.getByRole('checkbox', { name: 'Collect documents', exact: true });
    const kickoffChoice = dialog.getByRole('checkbox', { name: 'Kickoff', exact: true });
    const shiftedDeadline = dialog.getByText('Due Mar 12, 2026 · After Collect documents', { exact: true });
    await expect(dialog.getByRole('status')).toHaveText('16 of 16 shown selected');
    const lastTask = dialog.getByRole('region', { name: 'Tasks to copy' }).getByRole('checkbox').last();
    await lastTask.scrollIntoViewIfNeeded();
    await expect(lastTask).toBeInViewport({ ratio: 1 });
    await expect(name).toBeInViewport({ ratio: 1 });
    await expect(target).toBeInViewport({ ratio: 1 });
    await name.fill('New customer onboarding');
    await target.fill('2026-03-13');
    await dialog.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await documentsChoice.check();
    await kickoffChoice.check();
    for (const size of [phone, desktop]) {
      await page.setViewportSize(size);
      await expect(name).toHaveValue('New customer onboarding');
      await expect(target).toHaveValue('2026-03-13');
      await expect(documentsChoice).toBeChecked();
      await expect(kickoffChoice).toBeChecked();
      await expect(dialog.getByRole('status')).toHaveText('2 of 16 shown selected');
      await expect(shiftedDeadline).toBeVisible();
    }
    await dialog.locator('.project-copy-body').evaluate(body => { body.scrollTop = 0; });
    const create = dialog.getByRole('button', { name: 'Create project', exact: true });
    await create.click();
    const error = dialog.getByRole('alert');
    const retry = dialog.getByRole('button', { name: 'Retry creation', exact: true });
    await expect(error).toContainText('Project creation could not be confirmed');
    await expect(retry).toBeFocused();
    for (const size of [desktop, phone]) {
      await page.setViewportSize(size);
      await expect(error).toBeInViewport({ ratio: 1 });
      await expect(retry).toBeInViewport({ ratio: 1 });
    }
    expect(store.listProjects()).toHaveLength(2);
    const priorLists = await page.evaluate(() => window.__app.rpcCallCount('work_entity.list'));
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'warehouse', collection: 'project', op: 'create', id: 'copied-project', cursor: Date.now(),
    } }));
    await expect.poll(() => page.evaluate(() => window.__app.rpcCallCount('work_entity.list'))).toBeGreaterThan(priorLists);
    await expect(name).toHaveValue('New customer onboarding');
    await retry.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: 'New customer onboarding', exact: true })).toBeVisible();
    expect(store.listProjects()).toHaveLength(2);
    const copy = store.listProjects().find(project => project.id !== 'starter')!;
    expect(copy.target_completion_at).toBe(Date.parse('2026-03-13'));
    const tasks = store.listTasks({ parent_project_id: copy.id });
    const documents = tasks.find(task => task.title === 'Collect documents')!;
    expect(tasks.map(task => task.title).sort()).toEqual(['Collect documents', 'Kickoff']);
    expect(documents.done).toBe(false);
    expect(documents.due_at).toBe(Date.parse('2026-03-11'));
    expect(tasks.find(task => task.title === 'Kickoff')).toMatchObject({ due_at: Date.parse('2026-03-12'), blocks_task_ids: [documents.id] });
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual(writes[1]);
    await expect(page.locator('[data-project-overview]')).toHaveAttribute('data-project-overview', copy.id);
    await page.getByRole('button', { name: 'Back to projects', exact: true }).click();
    await expect(page.getByRole('button', { name: /New customer onboarding/ }).first()).toBeVisible();
  } finally { db.close(); }
});
