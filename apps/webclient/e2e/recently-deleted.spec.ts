import { expect, test, type Locator } from '@playwright/test';
import type { DeletedWorkEntry, DeletedWorkListRequest, DeletedWorkRestoreRequest } from '@recued/contracts';
import { serializeShellRoute } from '../src/shell/route.js';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';
import { installTaskReaderFixture } from './helpers/task-reader-fixture.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 844 } });

test('restores a deleted note after reload and opens it from the original link', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { deletedWork: true });
  try {
    const id = 'local/meeting?notes';
    const title = 'Launch meeting notes';
    const body = 'Publish the revised checklist on Thursday.';
    fixture.seedNote(id, { title, body });
    const original = serializeShellRoute('data', 'note', id);
    await page.goto(`${HARNESS_URL}?deleted-work=1#data`);
    const picker = page.getByRole('combobox', { name: 'Collection', exact: true });
    await expect(picker.locator('option[value="recently-deleted"]')).toHaveCount(1);
    await page.evaluate(hash => window.__app.setHash(hash), original);
    const reader = page.locator('.work-entity-note-reader');
    await expect(reader).toHaveAttribute('data-note-id', id);
    await expect(reader.locator('[data-note-body]')).toHaveText(body);
    const menu = reader.locator('summary[aria-label="More note actions"]');
    await menu.click();
    page.once('dialog', dialog => { void dialog.accept(); });
    await reader.getByRole('button', { name: 'Delete note', exact: true }).click();
    await expect(reader).toHaveCount(0);
    expect(fixture.note(id).deleted_at).toBeDefined();
    await expect(page.getByRole('button', { name: title, exact: false })).toHaveCount(0);
    await expect(picker.locator('option[value="recently-deleted"]')).toHaveCount(1);
    await picker.selectOption('recently-deleted');
    const deleted = page.getByRole('region', { name: 'Recently deleted work' });
    await expect(deleted.getByText(title)).toBeVisible();
    await page.reload();

    const restore = deleted.getByRole('button', { name: `Restore ${title}` });
    await expect(restore).toBeVisible();
    await expect(deleted.getByText(body, { exact: true })).toHaveCount(0);
    await restore.focus();
    await restore.press('Enter');
    const receipt = deleted.getByRole('listitem').filter({ hasText: title });
    await expect(receipt.getByRole('status')).toHaveText('Restored');
    const open = receipt.getByRole('link', { name: 'Open note', exact: true });
    await expect(open).toHaveAttribute('href', original);
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect(restore).toHaveCount(0);
    await open.click();
    await expect(reader).toHaveAttribute('data-note-id', id);
    await expect(reader.locator('[data-note-body]')).toHaveText(body);
    expect(fixture.note(id).deleted_at).toBeUndefined();
    expect(fixture.notes().map(note => note.id)).toContain(id);
  } finally {
    fixture.dispose();
  }
});

test('keeps a restore receipt and exact retry in reach from the second page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  const fixture = await installTaskReaderFixture(page, { deletedWork: true });
  try {
    const now = Date.parse('2026-12-07T18:00:00Z');
    let entries: DeletedWorkEntry[] = Array.from({ length: 48 }, (_, index) => ({
      id: `work-${index + 1}`, kind: index % 2 === 0 ? 'note' : 'task', title: `Warehouse item ${index + 1}`,
      deleted_at: now - (index + 1) * 7_200_000, deletion_id: `deletion-${index + 1}`,
    }));
    const chosen = entries[42]!;
    const stale = entries[43]!;
    const newer = { ...stale, deleted_at: now, deletion_id: 'replacement-deletion' };
    const attempts: DeletedWorkRestoreRequest[] = [];
    const reads: DeletedWorkListRequest[] = [];
    const restored = new Set<string>();
    fixture.fixtureCaller((method, args) => {
      if (method === 'work_entity.deleted.list') {
        const request = args as DeletedWorkListRequest;
        reads.push(request);
        const live = entries.filter(entry => !restored.has(entry.id));
        const start = request.before ? live.findIndex(entry => entry.id === request.before!.id) + 1 : 0;
        const limit = request.limit ?? 40;
        const items = live.slice(start, start + limit);
        const end = items.at(-1);
        return { result: { items, next: end && start + limit < live.length ? {
          kind: end.kind, id: end.id, deleted_at: end.deleted_at,
        } : null } };
      }
      if (method !== 'work_entity.deleted.restore') return undefined;
      const request = args as unknown as DeletedWorkRestoreRequest;
      attempts.push(request);
      if (request.deletion_id === stale.deletion_id) {
        entries = [newer, ...entries.filter(entry => entry.id !== stale.id)];
        return { error: { code: 'resource_changed', message: 'This deletion changed. Refresh the list before restoring it.' } };
      }
      if (restored.has(request.id)) return { result: { state: 'already_restored' } };
      restored.add(request.id);
      if (request.id === chosen.id) return { error: { code: 'connection_lost', message: 'The restore reply was lost.' } };
      return { result: { state: 'restored' } };
    });
    await page.goto(`${HARNESS_URL}?deleted-work=1&settle_reads=1#data/recently-deleted`);
    const deleted = page.getByRole('region', { name: 'Recently deleted work', exact: true });
    const rows = deleted.getByRole('list', { name: 'Recently deleted items', exact: true }).getByRole('listitem');
    const refresh = deleted.getByRole('button', { name: 'Refresh', exact: true });
    const receivesPointer = (control: Locator) => control.evaluate(node => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return node.contains(node.ownerDocument.elementFromPoint(left + width / 2, top + height / 2));
    });
    await expect(rows).toHaveCount(40);
    await deleted.getByRole('button', { name: 'Load more', exact: true }).click();
    await expect(rows).toHaveCount(48);
    expect(reads.some(read => read.before?.id === 'work-40')).toBe(true);

    const row = rows.filter({ hasText: chosen.title! });
    await row.getByRole('button', { name: `Restore ${chosen.title}`, exact: true }).click();
    const retry = row.getByRole('button', { name: `Retry restore ${chosen.title}`, exact: true });
    await expect(row.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(retry).toBeFocused();
    await expect.poll(() => receivesPointer(retry)).toBe(true);
    await expect.poll(() => receivesPointer(refresh)).toBe(true);
    await retry.press('Enter');

    const open = row.getByRole('link', { name: 'Open note', exact: true });
    await expect(row.getByRole('status')).toHaveText('Restored');
    await expect(open).toHaveAttribute('href', serializeShellRoute('data', 'note', chosen.id));
    await expect(open).toBeFocused();
    await expect(open).toBeInViewport({ ratio: 1 });
    await expect.poll(() => receivesPointer(open)).toBe(true);
    await expect(rows).toHaveCount(48);
    expect(attempts).toEqual(Array.from({ length: 2 }, () => ({
      id: chosen.id, kind: chosen.kind, deletion_id: chosen.deletion_id,
    })));

    const staleRow = rows.filter({ hasText: stale.title! });
    const restoreTask = staleRow.getByRole('button', { name: `Restore ${stale.title}`, exact: true });
    await restoreTask.click();
    await expect(staleRow.getByRole('alert')).toContainText('This deletion changed.');
    const refreshList = staleRow.getByRole('button', { name: `Refresh list ${stale.title}`, exact: true });
    await expect(refreshList).toBeFocused();
    await expect(refreshList).toBeInViewport({ ratio: 1 });
    await refreshList.press('Enter');
    await expect(restoreTask).toBeVisible();
    await expect(deleted.getByRole('heading', { name: 'Recently deleted', exact: true })).toBeFocused();
    await expect(open).toHaveCount(0);
    await restoreTask.click();
    const openTask = staleRow.getByRole('link', { name: 'Open task', exact: true });
    await expect(openTask).toBeFocused();
    expect(attempts.slice(2)).toEqual([stale, newer].map(entry => ({
      kind: entry.kind, id: entry.id, deletion_id: entry.deletion_id,
    })));
  } finally {
    fixture.dispose();
  }
});
