import { expect, test } from '@playwright/test';
import type { ExpenseClaim, ExpenseClaimChange, ExpenseClaimCreate } from '@recued/contracts';
import { HARNESS_URL, installFullAppHooks } from './helpers/full-app.js';

test.use({ timezoneId: 'America/Los_Angeles' });
installFullAppHooks();

for (const width of [390, 1280]) {
  test('Expense Ledger opens reimbursements, downloads a claim and shows a partial payment at ' + width + 'px', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-01T04:00:00Z'));
    await page.setViewportSize({ width, height: width === 390 ? 680 : 900 });
    const refs = [{ slug: 'list-expenses', version: 1 }];
    const manifest = { manifest_version: 1, slug: 'expense-ledger', publisher: 'recued-core', name: 'Expense Ledger',
      description: 'Track expenses.', version: 5, recipes: refs, contents: refs.map(ref => ({ ...ref, type: 'recipe' })), service_kind: 'workflow' };
    const pack = { ...manifest, manifest, installed: true, installed_any_version: true, pre_install: false, requires: [],
      recipe_count: 1, recipe_refs: refs, body_visibility_grant_keys: [], body_visibility_grant_count: 0 };
    const recipes = refs.map(({ slug, version }) => ({
      recipe_id: slug, version, pack_slug: pack.slug, publisher_id: pack.publisher, recipe_hash: 'a'.repeat(64),
      provably_read_only: true, spends_per_run: false, recipe: { recipe_id: slug, steps: [], variables: {},
        metadata: { name: 'List expenses' }, output: { render: [{ type: 'table', rows: [] }] } },
    }));
    const hotel = { token: 'hotel', merchant: 'Hill House', date: '2026-10-01', category: 'Travel', amount_minor: 12150, currency: 'USD' };
    const train = { ...hotel, merchant: 'Railway', token: 'rail', currency: 'JPY' };
    let claim: ExpenseClaim | undefined;
    await page.exposeFunction('__claimsRpc', (method: string, input: unknown) => {
      if (method === 'packs.list') return { result: { packs: [pack], installed_versions: [{ slug: pack.slug, version: pack.version }] } };
      if (method === 'recipe.list') return { result: { recipes } };
      if (method === 'records.expense_claims.overview') {
        const { period } = input as { period: string };
        return { result: { period, claims: claim ? [claim] : [], reserved: claim ? 1 : 0, needs_review: 1,
          ...(period === '2026-11' ? { purchase_issue: 'Could not check this month.' } : {}),
          available: period === '2026-10' ? claim ? [train] : [hotel, train] : [] } };
      }
      if (method === 'records.expense_claims.create') {
        const draft = input as ExpenseClaimCreate;
        if (draft.tokens.join(',') !== 'hotel' || draft.include_receipts) throw new Error('Unexpected selection');
        claim = { id: draft.request_id, period: draft.period, purpose: draft.purpose, payer: draft.payer, currency: 'USD',
          status: 'draft', revision: 1, total_minor: hotel.amount_minor, paid_minor: 0, count: 1, lines: [hotel], repayments: [] };
        return { result: claim };
      }
      if (method === 'records.expense_claims.change' && claim) {
        const change = input as ExpenseClaimChange;
        if (change.id !== claim.id || change.revision !== claim.revision) throw new Error('Stale claim');
        claim.revision++;
        if (change.action === 'submit') { claim.status = 'submitted'; claim.submitted_on = change.submitted_on; }
        if (change.action === 'repay') {
          claim.paid_minor = Math.round(Number(change.amount) * 100);
          claim.repayments.push({ amount_minor: claim.paid_minor, paid_on: change.paid_on, reference: change.reference });
        }
        return { result: claim };
      }
      return undefined;
    });
    await page.addInitScript(() => {
      const bridge = window as unknown as { __claimsRpc(method: string, input: unknown): Promise<unknown> };
      Object.assign(window, { __connectionsFixture: (method: string, input: unknown) => bridge.__claimsRpc(method, input) });
    });
    await page.goto(HARNESS_URL + '?packs=installed#packs/expense-ledger');
    const launch = page.getByRole('button', { name: 'Reimbursements', exact: true });
    await launch.click();
    const dialog = page.getByRole('dialog', { name: 'Reimbursements' });
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click();
    const fits = () => expect(dialog.evaluate(el => [el, el.querySelector('.file-picker-body')!].every(
      part => part.scrollWidth <= part.clientWidth + 1))).resolves.toBe(true);
    await expect(dialog.getByLabel('Expense month')).toHaveValue('2026-11');
    await dialog.getByLabel('Expense month').fill('2026-10');
    await click('Show month');
    await click('New claim');
    await dialog.getByLabel('Who owes you?').fill('North Studio');
    await dialog.getByLabel('Purpose').fill('October site visit');
    await dialog.getByRole('checkbox', { name: /Hill House/ }).check();
    await expect(dialog.getByRole('checkbox', { name: /Railway/ })).toBeDisabled();
    await fits();
    await click('Save draft');
    await expect(dialog.getByText('Total USD 121.50')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), click('Download claim packet')]);
    expect(download.suggestedFilename()).toMatch(/^claim-2026-10-(?![0-9a-f-]{8}\.)[^/]+\.zip$/);
    await expect(dialog.getByLabel('Submission date')).toHaveValue('2026-11-30');
    await click('Mark submitted');
    await expect(dialog.getByLabel('Payment date')).toHaveValue('2026-11-30');
    await dialog.getByLabel('Amount received (USD)').fill('80');
    await dialog.getByLabel('Payment reference').fill('Bank 42');
    await click('Record repayment');
    await expect(dialog.getByText('Paid USD 80.00 · Outstanding USD 41.50')).toBeVisible();
    await fits();
    await click('Back to claims');
    await expect(dialog.getByRole('button', { name: /North Studio.*Partly paid.*41.50 due/ })).toBeVisible();
    await dialog.getByLabel('Expense month').fill('2026-11');
    await click('Show month');
    await expect(dialog.getByText('Could not check this month.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'New claim' })).toHaveCount(0);
    await expect(dialog.getByText('USD 41.50', { exact: true })).toBeVisible();
    await fits();
    await page.keyboard.press('Escape');
    await expect(launch).toBeFocused();
  });
}
