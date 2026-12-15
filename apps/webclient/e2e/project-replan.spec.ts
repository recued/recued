import Database from 'better-sqlite3';
import { expect, test } from '@playwright/test';
import { RECUED_BUILTIN_SOURCE_ID, WORK_ENTITY_KINDS, type ProjectReplanApplyRequest } from '@recued/contracts';
import { createWorkEntityStore, ensureWorkEntitySchema } from '../../../backend/server/src/storage/work-entity-store.js';
import { makeWorkEntityCrudHandlers } from '../../../backend/server/src/work-entity-crud-handler.js';
import { createWorkEntityDispatchers } from '../../../backend/server/src/work-entity-ingredients.js';
import { createWorkEntityResolver } from '../../../backend/server/src/work-entity-resolver.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 590 }, locale: 'en-US', timezoneId: 'America/Los_Angeles' });

test('replans current deadlines and keeps the agreed dates until explicit replacement', async ({ page }) => {
  const db = new Database(':memory:');
  try {
    ensureWorkEntitySchema(db);
    const store = createWorkEntityStore(db);
    const now = Date.UTC(2026, 11, 1);
    const oldTarget = Date.UTC(2026, 11, 4);
    for (const kind of WORK_ENTITY_KINDS) {
      store.registerSource({ id: RECUED_BUILTIN_SOURCE_ID(kind), top_tier_kind: kind, source_kind: 'builtin', source_label: 'Recued', write_capable: true });
    }
    store.writeProject({ id: 'launch', title: 'Client launch', source_id: 'recued.project', target_completion_at: oldTarget }, now);
    const task = store.writeTask({ id: 'access', title: 'Transfer access', parent_project_id: 'launch', source_id: 'recued.task', due_at: now }, now);
    const kept = store.writeTask({ id: 'meeting', title: 'Send meeting notes', parent_project_id: 'launch', source_id: 'recued.task', due_at: oldTarget }, now);
    const resolver = createWorkEntityResolver(store);
    const dispatchers = createWorkEntityDispatchers({ store, resolver });
    const { handlers } = makeWorkEntityCrudHandlers({ store, resolver, dispatchers, now: () => now + 2 })!;
    const successfulSaves: ProjectReplanApplyRequest[] = [];
    const client = { instance_id: 'replan-browser', client_kind: 'webclient' } as never;
    await page.exposeFunction('__projectReplanRpc', async (method: string, args: never) => {
      try {
        if (method === 'work_entity.source.list') return { result: { sources: store.listSources(), project_date_plan_available: true } };
        const handler = handlers[method as keyof typeof handlers];
        if (!handler) return undefined;
        const result = await handler(args, client);
        if (method === 'work_entity.project.replan.apply') {
          successfulSaves.push(args);
          if (successfulSaves.length === 1) return { error: { code: 'connection_lost', message: 'Reply was interrupted.' } };
        }
        return { result };
      } catch (error) {
        return { error: { code: String((error as { code?: string }).code ?? 'unavailable'),
          message: error instanceof Error ? error.message : String(error) } };
      }
    });
    await page.addInitScript(() => Object.assign(window, { __connectionsFixture: (method: string, args: unknown) =>
      (window as unknown as { __projectReplanRpc(method: string, args: unknown): Promise<unknown> }).__projectReplanRpc(method, args) }));

    await page.goto(HARNESS_URL + '?data=today#data/project/launch');
    const compare = page.getByRole('button', { name: 'Compare dates', exact: true });
    const dates = page.getByRole('dialog', { name: 'Compare dates', exact: true });
    await compare.focus();
    await page.keyboard.press('Enter');
    await dates.getByRole('button', { name: 'Save agreed dates' }).click();
    await expect(dates.getByRole('status').filter({ hasText: 'No task date or membership changes' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(compare).toBeFocused();
    await page.getByRole('button', { name: 'Replan dates', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Replan dates', exact: true });
    const date = dialog.getByLabel('New target date', { exact: true });
    await date.fill('2026-12-11');
    await dialog.getByRole('button', { name: 'Review dates', exact: true }).click();
    const move = dialog.getByRole('checkbox', { name: /Transfer access/ });
    await expect(move).toHaveAccessibleName(/Dec 1, 2026.*Dec 8, 2026/u);
    await move.check();
    const save = dialog.getByRole('button', { name: 'Save dates', exact: true });

    store.writeTask({ ...task, due_at: Date.UTC(2026, 11, 2), updated_at: now + 1 }, now + 1);
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Dates changed while you were reviewing');
    await expect(date).toHaveValue('2026-12-11');
    await expect(move).toHaveAccessibleName(/Dec 2, 2026.*Dec 9, 2026/u);
    await expect(move).not.toBeChecked();
    expect(store.readProject('launch')?.target_completion_at).toBe(oldTarget);

    await move.check();
    await save.click();
    await expect(dialog.getByRole('alert')).toContainText('Retry save to confirm the same request');
    await dialog.getByRole('button', { name: 'Retry save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/#data\/project\/launch$/u);
    await expect(page.getByText('Target 2026-12-11', { exact: true })).toBeVisible();
    expect(successfulSaves).toHaveLength(2);
    expect(successfulSaves[1]).toEqual(successfulSaves[0]);
    expect(store.readTask('access')?.due_at).toBe(Date.UTC(2026, 11, 9));
    expect(store.readTask('meeting')?.due_at).toBe(kept.due_at);

    await compare.click();
    await expect(dates.getByText('Dec 4, 2026', { exact: true })).toBeVisible();
    await expect(dates.getByText('Dec 11, 2026', { exact: true })).toBeVisible();
    const changedTask = dates.getByRole('listitem').filter({ hasText: 'Transfer access' });
    await expect(changedTask).toContainText('Dec 1, 2026');
    await expect(changedTask).toContainText('Dec 9, 2026');
    await expect(dates.getByRole('button', { name: 'Send meeting notes' })).toHaveCount(0);
    await dates.getByRole('button', { name: 'Replace saved plan' }).click();
    await expect(dates.getByText('Replace the agreed dates and task list with the current plan?')).toBeVisible();
    await dates.getByRole('button', { name: 'Keep saved plan' }).click();
    await expect(changedTask).toContainText('Dec 1, 2026');

    await changedTask.getByRole('button', { name: 'Transfer access' }).click();
    await expect(dates).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Transfer access', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to project', exact: true }).click();
    await expect(compare).toBeFocused();

    await compare.click();
    await dates.getByRole('button', { name: 'Replace saved plan' }).click();
    await dates.getByRole('button', { name: 'Confirm replacement' }).click();
    await expect(dates.getByRole('status').filter({ hasText: 'No task date or membership changes' })).toBeVisible();
    await expect(dates.getByText('Dec 11, 2026', { exact: true })).toHaveCount(2);
    expect(store.readTask('access')?.due_at).toBe(Date.UTC(2026, 11, 9));
  } finally {
    db.close();
  }
});
