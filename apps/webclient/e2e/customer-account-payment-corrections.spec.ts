import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import {openAccountActions} from './customer-work-driver.js';
import { expect,test,type Page } from '@playwright/test';
import type {} from './harness/customer-account-payments-harness.js';
const BASE = `${process.env.E2E_CUSTOMER_ACCOUNT_PAYMENTS_HARNESS_URL ?? HARNESS_ORIGIN}/customer-account-payments-harness.html`;
const payments = (page: Page) => page.locator('[data-customer-account-payments]');
const editor = (page: Page) => page.locator('[data-account-payment-corrections]');
const form = (page: Page) => editor(page).getByRole('form',{name:'Correct customer account payment',exact:true});
const reviewView = (page: Page) => editor(page).getByRole('region', { name: 'Payment correction review' });
const reviewButton = (page: Page) => reviewView(page).getByRole('button', { name: 'Review account payment correction', exact: true });
const correctionRequests = (page: Page) => page.evaluate(() => window.__accountPayments.calls
  .filter(call => call.method === 'reception.accounts.payment.correction.prepare'));
const record = async (page: Page) => {
  await page.goto(BASE);await expect(page.getByRole('heading',{name:'Morgan <studio>',exact:true})).toBeVisible();await openAccountActions(page);await page.getByRole('button',{name:'Open account payments for Morgan <studio>',exact:true}).click();const f=payments(page).getByRole('form',{name:'Record customer account payment',exact:true});
  await expect(f.getByRole('button',{name:'Preview account payment',exact:true})).toBeEnabled();await f.getByLabel('Payment currency',{exact:true}).selectOption('GBP');
  await f.getByLabel('Amount received',{exact:true}).fill('50.0003');await f.getByLabel('Received on',{exact:true}).fill('2026-10-15');
  await f.getByLabel(/^INV-1 ·/).fill('30.0001');await f.getByLabel(/^INV-2 ·/).fill('20.0002');
  await page.evaluate(()=>window.__accountPayments.mode('success'));await f.getByRole('button',{name:'Preview account payment',exact:true}).click();
  await payments(page).getByRole('button',{name:'Review account payment',exact:true}).click();await expect(payments(page).getByRole('button',{name:/^Correct account payment aaaa/})).toBeVisible();
};
const open = async (page: Page) => { await record(page);await payments(page).getByRole('button',{name:/^Correct account payment aaaa/}).click();await expect(form(page).getByRole('button',{name:'Preview account payment correction',exact:true})).toBeEnabled(); };
const preview = async (page: Page) => {
  await open(page);await form(page).getByLabel('Correct account payment total',{exact:true}).fill('30.0003');await form(page).getByLabel(/^INV-1 ·/).fill('10.0001');
  await form(page).getByLabel('Reason for account payment correction',{exact:true}).fill('Fix allocation <not HTML>.');await form(page).getByRole('button',{name:'Preview account payment correction',exact:true}).click();
  await expect(editor(page).getByRole('button',{name:'Review account payment correction',exact:true})).toBeVisible();
};
test('leads with changed allocations and keeps every original entry available before approval', async ({ page }) => {
  await preview(page);
  const view = reviewView(page);
  await expect(view.getByRole('heading', { name: 'Review payment correction' })).toBeFocused();
  const changed = view.getByRole('listitem').filter({ hasText: 'INV-1' });
  await expect(changed).toContainText('30.0001 → 10.0001 GBP');
  await expect(changed).toContainText('89.9999 → 109.9999 GBP');
  await expect(view.getByText('INV-2', { exact: true })).toBeHidden();
  await view.getByText('Unchanged invoices (1)', { exact: true }).click();
  await expect(view.getByText('INV-2', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__accountPayments.calls.filter(c => c.method === 'execute').length)).toBe(1);
  expect(await page.evaluate(() => window.__accountPayments.dirty())).toBe(true);
});
test('keeps a single correction waiting for owner approval and preserves its Runs link when closed',async({page})=>{
  await preview(page);
  await reviewView(page).getByText('Full approval details', { exact: true }).click();
  const summary = await reviewView(page).locator('pre').textContent();
  await page.evaluate(() => window.__accountPayments.mode('approval'));
  await reviewButton(page).click();
  await expect(reviewView(page).getByRole('status')).toContainText('waiting for your approval');
  const runs = editor(page).getByRole('link', { name: 'Review correction in Runs', exact: true });
  await expect(runs).toHaveAttribute('href', /fixture-account-correction-run/);
  await expect(runs).toBeFocused();
  await expect(form(page)).toBeHidden();
  await expect(reviewButton(page)).toBeHidden();
  await expect(reviewView(page).getByRole('button', { name: 'Back to Edit' })).toBeHidden();
  await editor(page).getByRole('button', { name: 'Close account payment correction', exact: true }).click();
  await expect(editor(page)).toBeHidden();
  const executions = await page.evaluate(() => window.__accountPayments.calls.filter(c => c.method === 'execute'));
  expect(executions).toHaveLength(2);
  expect(executions[1]?.payload).toMatchObject({ config: { summary } });
});
test('applies a confirmed correction and refreshes the combined receipt while retaining the original total',async({page})=>{
  await preview(page);await editor(page).getByRole('button',{name:'Review account payment correction',exact:true}).click();await expect(editor(page)).toContainText('correction applied');
  await editor(page).getByRole('button',{name:'Close account payment correction',exact:true}).click();await expect(payments(page).getByRole('button',{name:/^Correct account payment aaaa/})).toBeFocused();
  await payments(page).getByRole('button',{name:/^View account payment receipt /}).click();const receipt=payments(page).locator('[data-customer-account-payment-statement]');
  await expect(receipt).toContainText('Originally recorded payment: 50.0003 GBP');await expect(receipt).toContainText('Current recorded allocations: 30.0003 GBP');await expect(receipt).toContainText('10.0001');
});
test('voids the group without submitting replacement fields and shows removed entries in its receipt',async({page})=>{
  await open(page);await form(page).getByLabel(/^INV-1 ·/).fill('');await form(page).getByLabel('Account correction action',{exact:true}).selectOption('void');
  await form(page).getByLabel('Reason for account payment correction',{exact:true}).fill('Duplicate received payment.');await form(page).getByRole('button',{name:'Preview account payment correction',exact:true}).click();
  await expect(reviewView(page).getByRole('listitem').filter({ hasText: 'INV-1' })).toContainText('Removed');
  const [request] = await correctionRequests(page);
  expect(request?.payload).not.toHaveProperty('allocations');
  expect(request?.payload).not.toHaveProperty('amount');
  await editor(page).getByRole('button',{name:'Review account payment correction',exact:true}).click();await editor(page).getByRole('button',{name:'Close account payment correction',exact:true}).click();
  await payments(page).getByRole('button',{name:/^View account payment receipt /}).click();await expect(payments(page).locator('[data-customer-account-payment-statement]')).toContainText('Current recorded allocations: 0.0000 GBP');
});
test('protects the correction from account close and refresh, then closes explicitly',async({page})=>{
  await open(page);await form(page).getByLabel('Reason for account payment correction',{exact:true}).fill('Keep my reason');await payments(page).getByRole('button',{name:'Refresh account payments',exact:true}).click();
  await page.getByRole('button',{name:'Close customer accounts',exact:true}).click();await expect(editor(page)).toBeVisible();await expect(form(page).getByLabel('Reason for account payment correction',{exact:true})).toHaveValue('Keep my reason');
  await editor(page).getByRole('button',{name:'Close account payment correction',exact:true}).click();expect(await page.evaluate(()=>window.__accountPayments.dirty())).toBe(false);
});
test('prevents duplicate preview requests and keeps route work in flight',async({page})=>{
  await open(page);await form(page).getByLabel('Reason for account payment correction',{exact:true}).fill('Correct reference');await form(page).getByLabel('Correct account payment reference',{exact:true}).fill('NEW');
  await page.evaluate(()=>window.__accountPayments.hold('reception.accounts.payment.correction.prepare'));await form(page).getByRole('button',{name:'Preview account payment correction',exact:true}).click();await expect(editor(page).getByRole('button',{name:'Close account payment correction',exact:true})).toBeDisabled();expect(await page.evaluate(()=>window.__accountPayments.busy())).toBe(true);
  await form(page).evaluate(n=>(n as HTMLFormElement).requestSubmit());await page.evaluate(()=>window.__accountPayments.release());await expect(editor(page).getByRole('button',{name:'Review account payment correction',exact:true})).toBeVisible();expect(await page.evaluate(()=>window.__accountPayments.calls.filter(c=>c.method==='reception.accounts.payment.correction.prepare').length)).toBe(1);
});
test('returns to the exact draft, rejects a stale review and previews against the reloaded receipt', async ({ page }) => {
  await preview(page);
  await reviewView(page).getByRole('button', { name: 'Back to Edit' }).click();
  const edit = form(page);
  const reason = edit.getByLabel('Reason for account payment correction', { exact: true });
  await expect(edit.getByLabel('Correct account payment total')).toHaveValue('30.0003');
  await expect(edit.getByLabel(/^INV-1 ·/)).toHaveValue('10.0001');
  await expect(reason).toHaveValue('Fix allocation <not HTML>.');
  await edit.getByLabel('Correct account payment reference').fill('NEW');
  await expect(reviewButton(page)).toBeHidden();
  await page.evaluate(() => window.__accountPayments.hold('reception.accounts.payment.correction.history'));
  await edit.getByRole('button', { name: 'Preview account payment correction' }).click();
  await expect(reviewView(page).getByText('Reference: None → NEW').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__accountPayments.pending())).toBe(true);
  await page.evaluate(() => window.__accountPayments.change());
  await reviewButton(page).click();
  const reload = reviewView(page).getByRole('button', { name: 'Reload current payment' });
  await expect(reviewView(page).getByRole('status')).toContainText('invoice entries changed');
  await expect(reviewButton(page)).toBeDisabled();
  await expect(reload).toBeFocused();
  expect(await page.evaluate(() => window.__accountPayments.calls.filter(c => c.method === 'execute').length)).toBe(1);

  await reload.press('Enter');
  await expect(edit.getByRole('status')).toContainText('Payment refreshed');
  await expect(edit.getByLabel('Correct account payment total')).toHaveValue('50.0003');
  await expect(edit.getByLabel(/^INV-1 ·/)).toHaveValue('30.0001');
  await expect(reason).toHaveValue('Fix allocation <not HTML>.');
  await page.evaluate(() => window.__accountPayments.release());
  await edit.getByLabel('Correct account payment reference').fill('REFRESHED');
  await edit.getByRole('button', { name: 'Preview account payment correction' }).click();
  await expect(reviewButton(page)).toBeEnabled();
  const requests = await correctionRequests(page);
  expect(requests).toHaveLength(3);
  expect(requests[1]?.payload).toMatchObject({ expected_receipt_hash: /2$/, reference: 'NEW' });
  expect(requests[2]?.payload).toMatchObject({ expected_receipt_hash: /3$/, reference: 'REFRESHED', amount: '50.0003' });
});
test('recovers from a stale receipt while preparing without opening owner approval', async ({ page }) => {
  await open(page);
  const edit = form(page);
  const reason = edit.getByLabel('Reason for account payment correction', { exact: true });
  await reason.fill('Keep this reason');
  await page.evaluate(() => window.__accountPayments.change());
  const preview = edit.getByRole('button', { name: 'Preview account payment correction', exact: true });
  await preview.click();
  await expect(edit.getByRole('status')).toContainText('invoice entries changed');
  await expect(preview).toBeDisabled();
  const reload = edit.getByRole('button', { name: 'Reload current payment' });
  await expect(reload).toBeFocused();
  await reload.click();
  await expect(preview).toBeEnabled();
  await expect(reason).toHaveValue('Keep this reason');
  expect(await correctionRequests(page)).toHaveLength(1);
});
test('offers reload beside the comparison when the receipt itself becomes stale', async ({ page }) => {
  await preview(page);
  await page.evaluate(() => window.__accountPayments.failReceipt('stale'));
  await reviewButton(page).click();
  await expect(reviewView(page).getByRole('status')).toContainText('invoice entries changed');
  await expect(reviewView(page).getByRole('listitem').filter({ hasText: 'INV-1' })).toBeVisible();
  const reload = reviewView(page).getByRole('button', { name: 'Reload current payment' });
  await expect(reload).toBeFocused();
  await page.evaluate(() => window.__accountPayments.failReceipt(false));
  await reload.click();
  await expect(form(page).getByLabel('Reason for account payment correction')).toHaveValue('Fix allocation <not HTML>.');
  expect(await page.evaluate(() => window.__accountPayments.calls.filter(c => c.method === 'execute').length)).toBe(1);
});
test('requires the installed correction recipe before starting owner review',async({page})=>{
  await preview(page);await page.evaluate(()=>window.__accountPayments.mode('missing'));await editor(page).getByRole('button',{name:'Review account payment correction',exact:true}).click();await expect(editor(page)).toContainText('Install or update Reception');expect(await page.evaluate(()=>window.__accountPayments.calls.filter(c=>c.method==='execute').length)).toBe(1);
});
test('keeps correction history usable after a receipt load fails and recovers on refresh',async({page})=>{
  await record(page);await page.evaluate(()=>window.__accountPayments.failReceipt(true));await payments(page).getByRole('button',{name:/^Correct account payment aaaa/}).click();await expect(editor(page)).toContainText('receipt is unavailable');await expect(form(page).getByLabel('Correct account payment total',{exact:true})).toBeDisabled();await expect(editor(page).getByRole('button',{name:'Refresh account correction history',exact:true})).toBeEnabled();
  await page.evaluate(()=>window.__accountPayments.failReceipt(false));await editor(page).getByRole('button',{name:'Refresh account correction',exact:true}).click();await expect(form(page).getByLabel('Correct account payment total',{exact:true})).toBeEnabled();
});
test('pages correction history and shows literal reasons without HTML',async({page})=>{
  await preview(page);await page.evaluate(()=>window.__accountPayments.manyCorrections());await editor(page).getByRole('button',{name:'Refresh account correction history',exact:true}).click();await expect(editor(page).locator('[data-account-correction-id]')).toHaveCount(25);
  await editor(page).getByRole('button',{name:'Older account corrections',exact:true}).click();await expect(editor(page).locator('[data-account-correction-id]')).toHaveCount(2);await expect(editor(page)).toContainText('Fix allocation <not HTML>.');await expect(editor(page).locator('not')).toHaveCount(0);
  await editor(page).getByRole('button',{name:'Newer account corrections',exact:true}).click();await expect(editor(page).locator('[data-account-correction-id]')).toHaveCount(25);
});
test('locks original payment entry while correcting a historical group and rejects programmatic submit',async({page})=>{
  await record(page);const original=payments(page).getByRole('form',{name:'Record customer account payment',exact:true});
  await original.getByRole('button',{name:'Start another account payment',exact:true}).click();await expect(original.getByLabel('Amount received',{exact:true})).toBeEnabled();
  await payments(page).getByRole('button',{name:/^Correct account payment aaaa/}).click();await expect(form(page).getByRole('button',{name:'Preview account payment correction',exact:true})).toBeEnabled();
  await expect(original.getByLabel('Amount received',{exact:true})).toBeDisabled();await expect(original.getByRole('button',{name:'Discard account payment',exact:true})).toBeDisabled();
  const count=await page.evaluate(()=>window.__accountPayments.calls.filter(c=>c.method==='reception.accounts.payment.prepare').length);
  await original.evaluate(n=>(n as HTMLFormElement).requestSubmit());expect(await page.evaluate(()=>window.__accountPayments.calls.filter(c=>c.method==='reception.accounts.payment.prepare').length)).toBe(count);
  await editor(page).getByRole('button',{name:'Close account payment correction',exact:true}).click();await expect(original.getByLabel('Amount received',{exact:true})).toBeEnabled();
});
test('clears obsolete entry balances after a confirmed correction until a fresh account statement loads',async({page})=>{
  await preview(page);await editor(page).getByRole('button',{name:'Review account payment correction',exact:true}).click();await expect(editor(page)).toContainText('correction applied');
  await editor(page).getByRole('button',{name:'Close account payment correction',exact:true}).click();const original=payments(page).getByRole('form',{name:'Record customer account payment',exact:true});
  await expect(original.getByLabel('Amount received',{exact:true})).toBeDisabled();await expect(original.locator('[data-account-payment-invoice]')).toHaveCount(0);
  await expect(original.getByLabel('Amount received',{exact:true})).toHaveValue('');await expect(payments(page)).toContainText('Refresh account payments before recording another');
  await payments(page).getByRole('button',{name:'Refresh account payments',exact:true}).click();await expect(original.getByLabel('Amount received',{exact:true})).toBeEnabled();
  await original.getByLabel('Payment currency',{exact:true}).selectOption('GBP');await expect(original.locator('[data-account-payment-invoice]')).toHaveCount(2);
});
