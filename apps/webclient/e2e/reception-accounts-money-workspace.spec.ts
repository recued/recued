import {expect,test,type Page} from '@playwright/test';
import {installFinancePage,goFinance,financeState,holdFinance,releaseFinance,accountRoot,accountAction,openAccountPayments,prepareFinanceAction,fillAccountSave} from './helpers/accounts-money-workspace.js';
test.beforeEach(async({page})=>installFinancePage(page));
const writes={
 'account-save':'reception.accounts.save','contact-save':'reception.accounts.contact.set','account-payment':'reception.accounts.payment.prepare','account-payment-correction':'reception.accounts.payment.correction.prepare',
 'payment-correction':'reception.signoff.payment.correction.prepare','credit':'reception.signoff.invoice.credit.prepare','credit-correction':'reception.signoff.invoice.credit.correction.prepare','refund':'reception.signoff.refund.prepare','refund-correction':'reception.signoff.refund.correction.prepare',
} as const;
for(const [kind,method] of Object.entries(writes))test(`keeps ${kind} owned after leaving its financial view`,async({page})=>{
 const submit=await prepareFinanceAction(page,kind);await expect(submit).toBeEnabled();await holdFinance(page,method);await submit.click();await expect.poll(async()=>(await financeState(page)).calls.filter(c=>c.method===method).length).toBe(1);
 const args=(await financeState(page)).calls.find(c=>c.method===method)!.args;
 if(kind==='account-save')expect(args).toEqual({account_id:'account-0',expected_revision:1,customer:'Morgan Studio accounts',job_ids:['job-1','job-2']});
 else if(kind==='contact-save')expect(args).toEqual({account_id:'account-0',expected_revision:0,contact:{contact_name:'Morgan'}});
 else if(kind==='account-payment')expect(args).toMatchObject({account_id:'account-0',expected_statement_hash:'a'.repeat(64),amount:'10.0000',allocations:[{signoff_id:'offer-1',amount:'10.0000'}]});
 else if(kind==='account-payment-correction')expect(args).toMatchObject({account_payment_id:'account-payment-1',expected_receipt_hash:'a'.repeat(64),action:'void'});
 else expect(args).toMatchObject({signoff_id:'offer-1',expected_snapshot_hash:'a'.repeat(64),...(kind==='payment-correction'?{payment_id:'P1',action:'void'}:kind==='credit-correction'?{credit_id:'credit-1',action:'reverse'}:kind==='refund-correction'?{refund_id:'refund-1',action:'reverse'}:{})});
 page.once('dialog',d=>d.accept());await page.getByRole('link',{name:'Records',exact:true}).click();await expect(page.locator('[data-customer-work]')).toHaveCount(0);
 await page.locator('[data-recued-account-menu-trigger]').click();const account=page.locator('[data-recued-account-menu-popover]');const office=account.locator('[data-recued-server-switcher-item]').filter({hasText:'Office server'});await office.click();const review=account.locator('[data-recued-server-switcher-switch-confirm]');
 await expect(review).toContainText('Work is still finishing on');await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch, and check later');await releaseFinance(page);
 await review.locator('[data-recued-server-switcher-switch-cancel]').click();await office.click();await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch server');expect((await financeState(page)).calls.filter(c=>c.method===method)).toHaveLength(1);await review.locator('[data-recued-server-switcher-switch-cancel]').click();await expect(office).toBeFocused();
});
async function accountFocus(page:Page){await page.locator('[data-recued-account-menu-trigger]').click();const close=page.locator('[data-recued-account-menu-close]');await close.focus();await expect(close).toBeFocused();return close;}
for(const kind of ['list','edit-account','edit-jobs','contact','save','statement','account-payments','invoice','invoice-credit','receipt','aging'] as const)test(`a delayed ${kind} result preserves later account focus`,async({page})=>{
 let ready:()=>Promise<void>;
 if(kind==='list'||kind==='aging'){
  const method=kind==='list'?'reception.accounts.list':'reception.jobs.receivables';await goFinance(page,kind==='list'?'#reception/accounts':'#reception/receivables',`finance_hold=${method}`);ready=async()=>{await expect(page.locator(kind==='list'?'[data-customer-account-list]>article':'[data-aging-rows]>article')).toHaveCount(kind==='list'?8:2);};
 }else if(kind==='edit-account'||kind==='edit-jobs'){
  await goFinance(page);const trigger=await accountAction(page,'edit');await holdFinance(page,kind==='edit-account'?'reception.accounts.get':'reception.jobs.list');await trigger.click();ready=async()=>{await expect(accountRoot(page).getByLabel('Customer account name',{exact:true})).toBeEnabled();await expect(page.locator('[data-account-job-choices] input')).toHaveCount(6);};
 }else if(kind==='save'){
  await goFinance(page);const submit=await fillAccountSave(page);await holdFinance(page,'reception.accounts.save');await submit.click();ready=async()=>{await expect(page.locator('[data-customer-account-list]>article').filter({hasText:'Morgan Studio accounts'})).toBeVisible();};
 }else if(kind==='contact'||kind==='statement'||kind==='account-payments'){
  await goFinance(page);const action=kind==='account-payments'?'payments':kind;const trigger=await accountAction(page,action);await holdFinance(page,kind==='contact'?'reception.accounts.contact.get':'reception.accounts.statement');await trigger.click();ready=async()=>{if(kind==='contact')await expect(page.getByLabel('Contact name (optional)',{exact:true})).toBeEnabled();else if(kind==='account-payments')await expect(page.getByLabel('Amount received',{exact:true})).toBeEnabled();else await expect(page.getByRole('button',{name:'Download account statement',exact:true})).toBeEnabled();};
 }else{
  await goFinance(page,'#reception/jobs/job-1/billing');await page.getByRole('button',{name:'View payment history — INV-1',exact:true}).waitFor();
  if(kind==='receipt'){
   await page.getByRole('button',{name:'View payment history — INV-1',exact:true}).click();const trigger=page.locator('[data-payment-history-entries]').getByRole('button',{name:'View payment receipt',exact:true});await expect(trigger).toBeEnabled();await holdFinance(page,'reception.signoff.payment.receipt');await trigger.click();ready=async()=>{await expect(page.getByRole('button',{name:'Download payment receipt',exact:true})).toBeEnabled();};
  }else{
   await holdFinance(page,'reception.signoff.payment.history');await page.getByRole('button',{name:kind==='invoice-credit'?'Issue credit — INV-1':'View payment history — INV-1',exact:true}).click();ready=async()=>{if(kind==='invoice-credit')await expect(page.getByRole('button',{name:'Preview invoice credit',exact:true})).toBeEnabled();else await expect(page.locator('[data-payment-history-entries]>article')).toHaveCount(1);};
  }
 }
 await expect.poll(()=>page.evaluate(()=>typeof (window as any).__financeWorkspace.release)).toBe('function');const close=await accountFocus(page);await releaseFinance(page);await ready!();await expect(close).toBeFocused();await close.click();await expect(page.locator('[data-recued-account-menu-trigger]')).toBeFocused();
});

for (const profile of [
  { name: 'desktop', width: 1280, hasTouch: false },
  { name: 'phone', width: 390, hasTouch: true },
]) {
  test.describe(profile.name, () => {
    test.use({ viewport: { width: profile.width, height: 620 }, hasTouch: profile.hasTouch, isMobile: profile.hasTouch });

    test('opens the eight-invoice comparison with Review in reach and preserves the draft on Back', async ({ page }) => {
      await goFinance(page, '#reception/accounts', 'correction_comparison=1');
      const payments = await openAccountPayments(page);
      await payments.getByRole('button', { name: 'Correct account payment account-payment-1', exact: true }).click();
      const editor = payments.getByRole('region', { name: 'Account payment correction', exact: true });
      const edit = editor.getByRole('form', { name: 'Correct customer account payment' });
      const prepare = edit.getByRole('button', { name: 'Preview account payment correction', exact: true });
      await expect(prepare).toBeEnabled();
      const total = edit.getByLabel('Correct account payment total', { exact: true });
      const first = edit.getByLabel('INV-1 · Correct allocation', { exact: true });
      const second = edit.getByLabel('INV-2 · Correct allocation', { exact: true });
      const reason = edit.getByLabel('Reason for account payment correction', { exact: true });
      await expect(first).toHaveAccessibleDescription('Allocated 20.0000 GBP · Outstanding 100.0000');
      await total.fill('130.0000');
      await first.fill('10.0000');
      await second.fill('0');
      await reason.fill('Correct invoice 1 and remove the duplicate allocation for invoice 2.');
      await prepare.click();

      const review = editor.getByRole('region', { name: 'Payment correction review' });
      await expect(review.getByRole('heading', { name: 'Review payment correction' })).toBeFocused();
      await expect(review.getByRole('button', { name: 'Review account payment correction', exact: true })).toBeInViewport({ ratio: 0.98 });
      await expect(review.getByText('160.0000 GBP', { exact: true })).toBeVisible();
      await expect(review.getByText('130.0000 GBP', { exact: true })).toBeVisible();
      await expect(review.getByRole('listitem').filter({ hasText: 'INV-1' })).toContainText('100.0000 → 110.0000 GBP');
      await expect(review.getByRole('listitem').filter({ hasText: 'INV-2' })).toContainText('Removed');
      await expect(review.getByText('Unchanged invoices (6)', { exact: true })).toBeVisible();
      await expect(review.getByText('INV-8', { exact: true })).toBeHidden();

      await review.getByRole('button', { name: 'Back to Edit' }).click();
      await expect(editor.getByRole('heading', { name: 'Correct account payment — Morgan Studio' })).toBeFocused();
      await expect(total).toHaveValue('130.0000');
      await expect(first).toHaveValue('10.0000');
      await expect(second).toHaveValue('0');
      await expect(reason).toHaveValue('Correct invoice 1 and remove the duplicate allocation for invoice 2.');
      const requests = (await financeState(page)).calls.filter(call => call.method === 'reception.accounts.payment.correction.prepare');
      expect(requests).toHaveLength(1);
      expect(requests[0]?.args).toMatchObject({ expected_receipt_hash: 'a'.repeat(64), amount: '130.0000' });
    });
  });
}
