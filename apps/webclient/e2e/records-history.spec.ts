import { expect, test, type Page } from '@playwright/test';
import type { LocalUpdateUndoDecision, RecordsChange, RecordsHistoryRequest } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();

const address = {
  owner: { publisher: 'publisher-a', pack_slug: 'same-board' },
  entity: 'job',
  id: 'job-010',
  expected_incarnation: 'a'.repeat(32),
};
const changedAt = Date.parse('2026-12-04T17:30:00Z');
const events: RecordsChange[] = Array.from({ length: 28 }, (_, index) => ({
  owner: address.owner, entity: address.entity, id: address.id, type: 'record.updated', cause: 'recipe',
  activation_generation: 1, subscriber_digest: 'fixture',
  event_id: '00000000-0000-4000-8000-' + String(28 - index).padStart(12, '0'),
  revision: 28 - index, changed_fields: ['title'], review_available: true, created_at: changedAt - index * 86_400_000,
  ...(index === 27 ? {
    triggered_runs: [{ recipe_id: 'follow-up', status: 'delivered', last_attempt: { outcome: 'succeeded', run_id: 'run-verify' } }],
  } : {}),
}));
const receiptId = 'lmr_77777777-7777-4777-8777-777777777777';
const undoId = 'undo_88888888-8888-4888-8888-888888888888';
const reviewHash = 'sha256:' + 'b'.repeat(64);
const restoredTitle = 'Ready for inspection';
const currentTitle = 'Inspection scheduled';

const installFixture = async (page: Page): Promise<void> => {
  await page.addInitScript(({ address, events, changedAt, receiptId, undoId, reviewHash, restoredTitle, currentTitle }) => {
    let olderReads = 0;
    let undone = false;
    const requests: { method: string; args: unknown }[] = [];
    const log = (method: string, args: unknown): void => {
      requests.push({ method, args });
      sessionStorage.setItem('record-history-requests', JSON.stringify(requests));
    };
    const finished = {
      undo_id: undoId, predecessor_receipt_id: receiptId, status: 'completed',
      local_receipt: { receipt_id: 'lmr_99999999-9999-4999-8999-999999999999', kind: 'records', committed_at: Date.now() },
    };
    Object.assign(window, {
      __connectionsFixture: (method: string, args: RecordsHistoryRequest & { event_id?: string }) => {
        if (method === 'records.get' && args.id === address.id) {
          return { result: { record: { id: address.id, title: undone ? restoredTitle : currentTitle,
            _record: { entity: address.entity, version: 3, revision: undone ? 29 : 28, created_at: 1, updated_at: changedAt } },
            diagnostics: null, verified_incarnation: address.expected_incarnation, history_available: true } };
        }
        if (method === 'records.changes.history') {
          log(method, args);
          if (args.before_revision === undefined) return { result: { changes: events.slice(0, 20), next_before_revision: 9 } };
          if (olderReads++ === 0) return { error: { code: 'temporarily_unavailable', message: 'Could not load older changes.' } };
          return { result: { changes: events.slice(20) } };
        }
        if (method === 'records.changes.review') {
          log(method, args);
          const change = events.find(event => event.event_id === args.event_id);
          if (change) return { result: {
            event_id: change.event_id, id: address.id, entity: address.entity, revision: change.revision,
            fields: [{ field: 'title', before: change.revision === 28 ? restoredTitle : 'Before revision ' + change.revision,
              after: change.revision === 28 ? currentTitle : 'After revision ' + change.revision },
              ...(change.revision === 26 ? Array.from({ length: 12 }, (_, index) => ({
                field: 'inspection_note_' + (index + 1), before: 'Original item ' + (index + 1), after: 'Reviewed item ' + (index + 1),
              })) : [])],
            undo: change.revision === 28 && !undone ? { receipt_id: receiptId } : { unavailable: 'The record changed after this update.' },
          } };
        }
        return undefined;
      },
      __localChangeFixture: (method: string, args: LocalUpdateUndoDecision & { receipt_id?: string }) => {
        if (method === 'local_undo.get' && args.receipt_id === receiptId) return { result: undone ? finished : null };
        if (method === 'local_undo.review' && args.receipt_id === receiptId) return { result: {
          undo_id: undoId, predecessor_receipt_id: receiptId, review_hash: reviewHash, expires_at: Date.now() + 60_000,
          resource_review: { schema_version: 1, operation: 'records-update', input_hash: 'c'.repeat(64), captured_at: Date.now(),
            resources: [{ kind: 'records', key: address.id, label: 'Job', binding: 'binding', version: 'v3',
              precondition: { kind: 'records_revision', value: 28, incarnation: address.expected_incarnation },
              before: { title: currentTitle }, after: { title: restoredTitle } }] },
        } };
        if (method === 'local_undo.decide' && args.undo_id === undoId && args.review_hash === reviewHash && args.decision === 'approve') {
          log(method, args);
          undone = true;
          return { result: finished };
        }
        return undefined;
      },
    });
  }, { address, events, changedAt, receiptId, undoId, reviewHash, restoredTitle, currentTitle });
};

const calls = (page: Page, method: string): Promise<unknown[]> => page.evaluate(method => {
  const requests = JSON.parse(sessionStorage.getItem('record-history-requests') ?? '[]') as { method: string; args: unknown }[];
  return requests.filter(request => request.method === method).map(request => request.args);
}, method);

const openHistory = async (page: Page, query = '') => {
  await installFixture(page);
  await page.goto(HARNESS_URL + '?data=records-navigation&records_browse=1' + query + '#data/records');
  await page.getByRole('tab', { name: /^job\b/i }).click();
  await page.getByRole('button', { name: 'Open record job-010', exact: true }).press('Enter');
  const open = page.getByRole('button', { name: 'Change history', exact: true });
  await open.press('Enter');
  const history = page.getByRole('dialog', { name: 'Change history', exact: true });
  const timeline = history.getByRole('region', { name: 'Change timeline', exact: true });
  const entries = history.getByRole('list', { name: 'Recorded changes', includeHidden: true });
  const rows = entries.locator(':scope > li');
  const detail = history.getByRole('region', { name: 'Selected change', exact: true });
  const close = history.getByRole('button', { name: 'Close', exact: true });
  await expect(rows).toHaveCount(20);
  return { open, history, timeline, entries, rows, detail, close };
};

test.describe('Change history on touch', () => {
  test.use({ viewport: { width: 390, height: 620 }, hasTouch: true, isMobile: true });

  test('keeps an older-page error by its retry and returns to the same change and scroll position', async ({ page }) => {
    const { open, history, timeline, entries, rows, detail, close } = await openHistory(page);
    await rows.last().scrollIntoViewIfNeeded();
    const more = timeline.getByRole('button', { name: 'Load older changes', exact: true });
    await more.press('Enter');
    const error = timeline.getByRole('alert');
    const retry = timeline.getByRole('button', { name: 'Try again', exact: true });
    await expect(error).toHaveText('Could not load older changes.');
    await expect(error).toBeInViewport();
    await expect(retry).toBeFocused();
    await expect(rows).toHaveCount(20);
    await retry.press('Enter');
    await expect(rows).toHaveCount(28);
    expect(await calls(page, 'records.changes.history')).toEqual([
      { ...address, limit: 20 }, { ...address, limit: 20, before_revision: 9 }, { ...address, limit: 20, before_revision: 9 },
    ]);

    const inspect = rows.last().getByRole('button');
    const scrollTop = () => entries.evaluate(list => list.parentElement!.scrollTop);
    await inspect.scrollIntoViewIfNeeded();
    const position = await scrollTop();
    expect(position).toBeGreaterThan(0);
    await inspect.press('Enter');
    await expect(timeline).toBeHidden();
    await expect(detail.getByRole('heading', { name: 'Changed', exact: true })).toBeFocused();
    await expect(detail.getByRole('cell', { name: 'Before revision 1', exact: true })).toBeVisible();
    await expect(detail.getByRole('cell', { name: 'After revision 1', exact: true })).toBeVisible();
    const time = new Date(events[27]!.created_at).toISOString();
    await expect(detail.locator('time')).toHaveAttribute('datetime', time);
    await detail.getByText('Triggered runs', { exact: true }).click();
    await expect(detail.getByRole('link', { name: 'Open run', exact: true })).toHaveAttribute('href', '#logs/run-verify');
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await history.getByRole('button', { name: 'Back to history', exact: true }).click();
    await expect(inspect).toBeFocused();
    expect(await scrollTop()).toBe(position);
    expect(await calls(page, 'records.changes.review')).toEqual([{ owner: address.owner, event_id: events[27]!.event_id }]);
    await close.press('Escape');
    await expect(open).toBeFocused();
  });
});

test.describe('Change history on desktop', () => {
  test.use({ viewport: { width: 1280, height: 620 } });

  test('keeps the selected comparison through late reads and older-page recovery', async ({ page }) => {
    const { detail, timeline, rows } = await openHistory(page);
    await expect(detail.getByRole('cell', { name: currentTitle, exact: true })).toBeVisible();
    await page.evaluate(() => window.__app.holdRpcResponses?.('records.changes.review'));
    await rows.nth(1).getByRole('button').click();
    await rows.nth(2).getByRole('button').click();
    await expect.poll(() => calls(page, 'records.changes.review')).toEqual(events.slice(0, 3).map(event => ({
      owner: address.owner, event_id: event.event_id,
    })));
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.changes.review', 1))).toBe(1);
    const latest = detail.getByRole('cell', { name: 'After revision 26', exact: true });
    await expect(latest).toBeVisible();
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('records.changes.review'))).toBe(1);
    await timeline.getByRole('button', { name: 'Load older changes', exact: true }).click();
    await expect(timeline.getByRole('alert')).toBeInViewport();
    await expect(latest).toBeVisible();
    await timeline.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(rows).toHaveCount(28);
    await expect(rows.nth(2).getByRole('button')).toHaveAttribute('aria-current', 'true');
    await expect(latest).toBeVisible();
    await expect(detail.getByText('After revision 27', { exact: true })).toHaveCount(0);

    const heading = detail.getByRole('heading', { name: 'Changed', exact: true });
    await detail.getByRole('cell', { name: 'Reviewed item 12', exact: true }).scrollIntoViewIfNeeded();
    await expect(heading).not.toBeInViewport();
    await rows.nth(2).getByRole('button').press('Enter');
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    expect(await calls(page, 'records.changes.review')).toHaveLength(3);
  });

  test('holds the selected revision through an explicit undo and refreshes the record on close', async ({ page }) => {
    const { open, history, detail, rows, close } = await openHistory(page, '&hold_rpc=local_undo.decide');
    await expect(detail.getByRole('cell', { name: currentTitle, exact: true })).toBeVisible();
    const other = await rows.nth(1).getByRole('button').boundingBox();
    await detail.getByRole('button', { name: 'Review undo', exact: true }).click();
    const approve = detail.getByRole('button', { name: 'Approve undo', exact: true });
    await expect(approve).toBeVisible();
    expect(await calls(page, 'local_undo.decide')).toEqual([]);
    await approve.press('Enter');
    await expect(close).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(history).toBeVisible();
    expect(other).not.toBeNull();
    await page.mouse.click(other!.x + other!.width / 2, other!.y + other!.height / 2);
    expect(await calls(page, 'records.changes.review')).toEqual([{ owner: address.owner, event_id: events[0]!.event_id }]);
    expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('local_undo.decide'))).toBe(1);
    await expect(detail.getByText('Undone. The change was reversed.', { exact: true })).toBeVisible();
    await close.click();
    await expect(history).toHaveCount(0);
    await expect(page.getByRole('heading', { name: restoredTitle, exact: true })).toBeVisible();
    await expect(open).toBeFocused();
    expect(await calls(page, 'local_undo.decide')).toEqual([{ undo_id: undoId, review_hash: reviewHash, decision: 'approve' }]);
  });
});
