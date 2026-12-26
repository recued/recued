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
    let interruptPage = true;
    const newer = { ...stale, deleted_at: now, deletion_id: 'replacement-deletion' };
    const attempts: DeletedWorkRestoreRequest[] = [];
    const reads: DeletedWorkListRequest[] = [];
    const restored = new Set<string>();
    fixture.fixtureCaller((method, args) => {
      if (method === 'work_entity.deleted.list') {
        const request = args as DeletedWorkListRequest;
        reads.push(request);
        if (request.before && interruptPage) {
          interruptPage = false;
          return { error: { code: 'unavailable', message: 'Interrupted page.' } };
        }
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
    const retryPage = deleted.getByRole('button', { name: 'Retry', exact: true });
    await expect(retryPage).toBeFocused();
    await expect(deleted.getByRole('alert')).toBeInViewport({ ratio: 1 });
    await expect(rows).toHaveCount(40);
    await retryPage.press('Enter');
    await expect(rows).toHaveCount(48);
    await expect(rows.nth(40)).toBeFocused();
    await expect.poll(() => receivesPointer(rows.nth(40))).toBe(true);
    expect(reads.at(-1)?.before?.id).toBe('work-40');
    expect(reads.at(-1)).toEqual(reads.at(-2));

    const row = rows.filter({ hasText: chosen.title! });
    await row.getByRole('button', { name: `Restore ${chosen.title}, ${chosen.kind}, deleted` }).click();
    const retry = row.getByRole('button', { name: `Retry restore ${chosen.title}, ${chosen.kind}, deleted` });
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
    const restoreTask = staleRow.getByRole('button', { name: `Restore ${stale.title}, ${stale.kind}, deleted` });
    await restoreTask.click();
    await expect(staleRow.getByRole('alert')).toContainText('This deletion changed.');
    const refreshList = staleRow.getByRole('button', { name: `Refresh list ${stale.title}, ${stale.kind}, deleted` });
    await expect(refreshList).toBeFocused();
    await expect(refreshList).toBeInViewport({ ratio: 1 });
    await refreshList.press('Enter');
    await expect(restoreTask).toBeVisible();
    await expect(staleRow).toBeFocused();
    await expect(staleRow.getByRole('status')).toContainText('deleted again');
    await expect.poll(() => receivesPointer(restoreTask)).toBe(true);
    await expect(open).toBeAttached();
    expect(attempts).toHaveLength(3);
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

test('a new deletion leaves the original Restore target in place until requested', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { deletedWork: true });
  try {
    const remove = async (id: string) => {
      fixture.seedNote(id, { title: id });
      await fixture.rpc('work_entity.delete', { kind: 'note', id });
    };
    for (let i = 10; i < 32; i++) await remove(`Meeting ${i}`);
    await page.goto(`${HARNESS_URL}?deleted-work=1&settle_reads=1#data/recently-deleted`);
    const list = page.getByRole('region', { name: 'Recently deleted work' });
    const intended = list.getByRole('button', { name: 'Restore Meeting 20,' });
    await intended.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await intended.focus();
    const point = await intended.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    });
    await remove('New arrival');
    await page.evaluate(() => window.__app.fireMessage({ type: 'server_event', event: {
      kind: 'warehouse', collection: 'note', op: 'update', id: 'New arrival', cursor: Date.now(),
    } }));
    const show = list.getByRole('button', { name: 'Show new items' });
    await expect(show).toBeVisible();
    await expect(intended).toBeFocused();
    expect(await intended.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), point)).toBe(true);
    await show.click();
    const newest = list.getByRole('listitem').first();
    await expect(newest).toContainText('New arrival');
    await expect(newest).toBeFocused();
    expect(fixture.note('Meeting 20').deleted_at).toBeDefined();
  } finally { fixture.dispose(); }
});

test('finds a specific older deletion, distinguishes duplicates and returns to the filtered neighbors', async ({ page }) => {
  const fixture = await installTaskReaderFixture(page, { deletedWork: true });
  try {
    const title = 'Harbor walkthrough';
    const note = 'local/visit?east';
    const other = 'local/visit?west';
    // Same title and deletion second. The newer task even shares the note ID.
    for (const id of [note, other]) {
      fixture.seedNote(id, { title, body: id === note ? 'Catering' : 'Lighting' });
      await fixture.rpc('work_entity.delete', { kind: 'note', id });
    }
    fixture.seedTask(note, { title });
    await fixture.rpc('work_entity.delete', { kind: 'task', id: note });
    for (let i = 0; i < 42; i++) {
      const id = `newer-${i}`;
      fixture.seedTask(id);
      await fixture.rpc('work_entity.delete', { kind: 'task', id });
    }
    const url = `${HARNESS_URL}?deleted-work=1&settle_reads=1`;
    await page.goto(url + serializeShellRoute('data', 'recently-deleted', 'note', note));
    const list = page.getByRole('region', { name: 'Recently deleted work' });
    const rows = list.getByRole('listitem');
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole('button', { name: `Restore ${title}, note,` })).toBeVisible();
    await expect(rows).toBeFocused();
    expect(fixture.note(note).deleted_at).toBeDefined();
    await page.goto(url + '#data/recently-deleted');
    await expect(rows).toHaveCount(40);
    const search = list.getByRole('searchbox');
    await search.fill('walkthrough');
    await expect(rows).toHaveCount(3);
    await list.getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(rows).toHaveCount(2);
    await expect(list.getByText(/Catering|Lighting/)).toHaveCount(0);
    await rows.getByRole('button', { name: /ID local\/visit\?east$/ }).click();
    await list.getByRole('link', { name: 'Open note' }).click();
    await expect(page.locator('[data-note-body]')).toHaveText('Catering');
    await page.goBack();
    await expect(search).toHaveValue('walkthrough');
    await expect(list.getByRole('button', { name: 'Notes', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ has: page.getByRole('button', { name: /Restore Harbor/ }) })).toBeFocused();
    await expect(rows.getByRole('link', { name: 'Open note' })).toHaveAttribute('href', serializeShellRoute('data', 'note', note));
    expect(fixture.note(other).deleted_at).toBeDefined();
    expect(fixture.task(note).deleted_at).toBeDefined();
  } finally { fixture.dispose(); }
});
