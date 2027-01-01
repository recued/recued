import type { ExecutionListQuery, RunApprovalOutcome, RunDetail, RunFeedRow, RunGatewayCallTraceEntry } from '@recued/contracts';
import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

installFullAppHooks();
test.use({ viewport: { width: 390, height: 500 } });

const launch = (page: Page) => page.getByRole('button', { name: 'Compare runs', exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Compare runs', exact: true });
const picker = (page: Page) => dialog(page).getByRole('combobox', { name: 'Earlier successful run', exact: true });
const table = (page: Page) => dialog(page).getByRole('table', { name: 'Recorded run evidence', exact: true });
const earlierLink = (page: Page) => table(page).getByRole('link', { name: 'Earlier run', exact: true });

const boot = async (page: Page, { race = false, longEvidence = false } = {}): Promise<void> => {
  await page.addInitScript(({ race, longEvidence }) => {
    const at = Date.parse('2026-11-20T19:00:00.000Z');
    const earlier: RunFeedRow = {
      run_id: 'last-success', recipe_id: 'inventory-check', name: 'Inventory check', started_at: at - 100_000,
      finished_at: at - 99_000, duration_ms: 1_000, status: 'succeeded', origin: { actor: 'system', label: 'system' },
      policy_result: 'released-after-approval', links: [],
      run_yield: { steps_run: 5, steps_skipped: 0, items_total: 40, items_failed: 0, skipped_step_ids: [], stopped_at: null },
    };
    const older = { ...earlier, run_id: 'older-success', started_at: at - 200_000, finished_at: at - 199_000, policy_result: 'allowed' as const };
    const latest = { ...earlier, run_id: 'blocked-run', started_at: at, finished_at: at + 1_000,
      status: 'failed' as const, policy_result: 'blocked' as const,
      run_yield: { steps_run: 2, steps_skipped: 1, items_total: 0, items_failed: 0, skipped_step_ids: ['write_items'], stopped_at: null } };
    const call = (id: string, decision: RunGatewayCallTraceEntry['decision'], verdict: RunGatewayCallTraceEntry['verdict'], tool = 'write'): RunGatewayCallTraceEntry => ({
      commit_id: id, kind: 'action', ingredient: 'inventory', tool, decision, verdict, dispatched_at: at,
      ...(tool === 'write' && { operation: 'stock.write', does: 'Write stock · Inventory' }),
    });
    const additionalCalls = longEvidence ? Array.from({ length: 14 }, (_, i) =>
      call('batch-' + i, 'allowed', 'succeeded', 'write_bin_' + String(i).padStart(2, '0'))) : [];
    const detail = (row: RunFeedRow, recipe_hash: string, per_call_trace: RunGatewayCallTraceEntry[], outcome?: RunApprovalOutcome): RunDetail => ({
      audit: { ...row, recipe_hash, trigger_source: 'schedule', instance_id: null, errors: [] },
      approvals: { checkpoints: [], ...(outcome ? { outcome } : {}) }, links: [], errors: [],
      gateway: { policy_result: row.policy_result, per_call_trace },
    });
    const details = new Map([
      [latest.run_id, detail(latest, 'current-hash', [call('new', 'blocked', 'failed')], 'deny')],
      [earlier.run_id, detail(earlier, 'current-hash', [
        call('old1', 'allowed', 'succeeded'), call('old2', 'allowed', 'succeeded'), ...additionalCalls,
      ], 'allow')],
      [older.run_id, detail(older, 'previous-hash', [])],
    ]);
    let olderAttempt = 0;
    Object.assign(window, { __connectionsFixture: async (method: string, raw: unknown) => {
      if (method === 'recipe.list') return { result: { recipes: [{ recipe_id: latest.recipe_id, name: latest.name }] } };
      if (method === 'execution.list') {
        const query = raw as ExecutionListQuery;
        if (query.recipe_id !== latest.recipe_id || !query.status?.includes('succeeded') || query.until !== latest.started_at) {
          return { result: { runs: [latest, earlier, older] } };
        }
        if (race || query.cursor) return { result: { runs: race ? [earlier, older] : [older] } };
        return { result: { runs: [earlier,
          { ...earlier, run_id: 'other-recipe', recipe_id: 'other-recipe' },
          { ...earlier, run_id: 'newer-run', started_at: at + 10, finished_at: at + 20 },
          { ...earlier, run_id: 'partial-run', run_yield: { steps_run: 1, steps_skipped: 0, items_total: 4, items_failed: 1 } },
        ], next_cursor: { last_run_id: earlier.run_id, last_started_at: earlier.started_at } } };
      }
      if (method === 'execution.get') {
        const { run_id } = raw as { run_id: string };
        if (race && run_id === earlier.run_id) {
          sessionStorage.setItem('comparison-earlier-held', 'true');
          await new Promise<void>(resolve => window.addEventListener('release-comparison-read', () => resolve(), { once: true }));
          sessionStorage.setItem('comparison-earlier-released', 'true');
        }
        if (race && run_id === older.run_id && ++olderAttempt === 1) {
          return { error: { code: 'unavailable', message: 'The earlier run could not be read.' } };
        }
        const run = details.get(run_id);
        return run ? { result: { run } } : undefined;
      }
      return undefined;
    } });
  }, { race, longEvidence });
  await page.goto(`${HARNESS_URL}?journey=verification#logs/blocked-run`);
  await expect(launch(page)).toBeVisible();
  await launch(page).click();
  await expect(picker(page)).toBeEnabled();
};

test('compares an earlier successful run and opens exact run records from the evidence', async ({ page }) => {
  await boot(page);
  await expect(picker(page).locator('option')).toHaveCount(2);
  await picker(page).selectOption('last-success');
  await expect(dialog(page).getByText('Same recorded recipe definition.')).toBeVisible();
  await expect(table(page).getByRole('row', { name: /Items attempted/ }).getByRole('cell')).toHaveText(['40', '0']);
  const approval = table(page).getByRole('row', { name: /Approval outcome/ });
  await expect(approval.getByRole('cell')).toHaveText(['Approved', 'Denied']);
  const operation = table(page).getByRole('row', { name: /^Write stock · Inventory ?inventory \/ stock\.write · action/ });
  await expect(operation.getByRole('cell')).toHaveText(['2 allowed · succeeded', '1 blocked · failed']);
  await expect(earlierLink(page)).toHaveAttribute('href', '#logs/last-success');
  await expect(table(page).getByRole('link', { name: 'This run', exact: true })).toHaveAttribute('href', '#logs/blocked-run');
  await expect(dialog(page).getByRole('button', { name: 'Close', exact: true })).toBeInViewport();

  await dialog(page).getByRole('button', { name: 'Load older runs', exact: true }).click();
  await expect(picker(page).locator('option')).toHaveCount(3);
  await picker(page).selectOption('older-success');
  await expect(table(page).getByRole('row', { name: /Recipe definition/ }).getByRole('cell')).toHaveText(['previous-hash', 'current-hash']);
  await expect(dialog(page).getByText('No Gateway calls were recorded for the earlier run.')).toBeVisible();
  await earlierLink(page).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('[data-recued-logs-detail="older-success"]')).toBeVisible();
});

test('retries a baseline read and keeps the newer selection when a previous response arrives late', async ({ page }) => {
  await boot(page, { race: true });
  await picker(page).selectOption('last-success');
  await page.waitForFunction(() => sessionStorage.getItem('comparison-earlier-held') === 'true');
  await picker(page).selectOption('older-success');
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Retry run comparison', exact: true }).click();
  await expect(earlierLink(page)).toHaveAttribute('href', '#logs/older-success');
  await page.evaluate(() => window.dispatchEvent(new Event('release-comparison-read')));
  await page.waitForFunction(() => sessionStorage.getItem('comparison-earlier-released') === 'true');
  await expect(earlierLink(page)).toHaveAttribute('href', '#logs/older-success');
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(launch(page)).toBeFocused();
});

test('keeps the baseline controls and both run identities available while reviewing desktop evidence', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 620 });
  await boot(page, { longEvidence: true });
  await picker(page).selectOption('last-success');
  const lastChange = table(page).getByRole('row', { name: /inventory \/ write_bin_13/ });
  await expect(lastChange).toBeVisible();
  await expect(lastChange).not.toBeInViewport();
  await lastChange.scrollIntoViewIfNeeded();
  await expect(lastChange).toBeInViewport();
  await expect(picker(page)).toBeInViewport();
  await expect(earlierLink(page)).toBeInViewport();
  await expect(table(page).getByRole('link', { name: 'This run', exact: true })).toBeInViewport();
  const older = dialog(page).getByRole('button', { name: 'Load older runs', exact: true });
  await expect(older).toBeInViewport();

  await older.press('Enter');
  await expect(picker(page).locator('option')).toHaveCount(3);
  await picker(page).focus();
  await picker(page).selectOption('older-success');
  await expect(earlierLink(page)).toHaveAttribute('href', '#logs/older-success');
  await expect(table(page).getByRole('row', { name: /Recipe definition/ })).toBeInViewport();
  await expect(picker(page)).toBeFocused();
  await dialog(page).getByRole('button', { name: 'Close', exact: true }).press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(launch(page)).toBeFocused();
});
