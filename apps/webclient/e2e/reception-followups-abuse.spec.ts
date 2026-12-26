import {expect,test,type Page} from '@playwright/test';
import {installFollowupAbusePage,goFollowupAbuse,loadedFollowups,loadedAbuse,followupKinds,followupGroup,followupState,holdFollowup,releaseFollowup,failFollowup,abuseRoot,firstAbuseBan} from './helpers/followups-abuse.js';
import { followupRowAction, followupTab, selectFollowupQueue } from './customer-work-driver.js';
test.beforeEach(async({page})=>installFollowupAbusePage(page));
const count=async(page:Page,method:string)=>(await followupState(page)).calls.filter(c=>c.method===method).length;
async function focusAccount(page:Page){await page.locator('[data-recued-account-menu-trigger]').click();const close=page.locator('[data-recued-account-menu-close]');await close.focus();await expect(close).toBeFocused();return close;}
async function checkPendingOwner(page:Page){
 page.once('dialog',d=>d.accept());await page.getByRole('link',{name:'Records',exact:true}).click();await expect(abuseRoot(page)).toHaveCount(0);await expect(page.locator('[data-customer-work]')).toHaveCount(0);
 await page.locator('[data-recued-account-menu-trigger]').click();const account=page.locator('[data-recued-account-menu-popover]');const office=account.locator('[data-recued-server-switcher-item]').filter({hasText:'Office server'});await office.click();const review=account.locator('[data-recued-server-switcher-switch-confirm]');
 await expect(review).toContainText('Work is still finishing on');await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch, and check later');await releaseFollowup(page);await review.locator('[data-recued-server-switcher-switch-cancel]').click();await office.click();await expect(review.locator('[data-recued-server-switcher-switch-commit]')).toHaveText('Switch server');
}
for(const kind of followupKinds)test(`saves the exact ${kind.key} follow-up from its global queue`,async({page})=>{
 await loadedFollowups(page);const group = await selectFollowupQueue(page, kind.namespace);
 const card = group.locator('article').first();
 const action = kind.key === 'account' ? 'Edit account payment follow-up' : kind.key === 'payment' ? 'Edit payment follow-up' : 'Edit follow-up';
 await (await followupRowAction(card, action)).click();
 const editor=group.locator(`[data-${kind.namespace}-reminder-editor]:visible`),when=editor.getByLabel('Follow-up time (your device timezone)',{exact:true});await expect(when).toBeEnabled();await when.fill('2026-11-23T12:00');const expectedDue=await when.evaluate(n=>new Date((n as HTMLInputElement).value).getTime());const save=editor.getByRole('button',{name:kind.key==='account'?'Save account payment follow-up':kind.key==='payment'?'Save payment follow-up':'Save follow-up',exact:true});await save.click();await expect(editor).toContainText('Follow-up saved.');const calls=(await followupState(page)).calls.filter(c=>c.method===kind.prefix+'.set');expect(calls).toHaveLength(1);expect(calls[0]!.args).toEqual({[kind.idKey]:kind.key+'-0',expected_revision:1,due_at:expectedDue,recipient_email:'morgan@example.test',sender_mail_instance:'work'});expect(await count(page,'mail.drafts.create')).toBe(0);expect(await count(page,'execute')).toBe(0);
});
test('reviewing a due reminder opens the saved private email without sending it',async({page})=>{
 await loadedFollowups(page);await followupGroup(page,followupKinds[0]).getByRole('button',{name:'Review reminder email',exact:true}).click();await expect(page.getByRole('button',{name:'Send',exact:true})).toBeVisible();const creates=(await followupState(page)).calls.filter(c=>c.method==='mail.drafts.create');expect(creates).toHaveLength(1);expect(creates[0]!.args).toMatchObject({idempotency_key:'followup-offer-0-1',content:{sender_mail_instance:'work',to:['morgan@example.test'],reconciliation_id:'followup-offer-0-1'}});expect(await count(page,'execute')).toBe(0);expect(await count(page,'mail.drafts.prepare')).toBe(0);
});
test('a saved reminder draft keeps a failed queue refresh visible and recoverable',async({page})=>{
 await loadedFollowups(page);const group=followupGroup(page,followupKinds[0]);await failFollowup(page,'reception.signoff.reminders.list');await group.getByRole('button',{name:'Review reminder email',exact:true}).click();await expect(page.getByRole('button',{name:'Send',exact:true})).toBeVisible();await page.getByRole('button',{name:'Cancel',exact:true}).click();const status=group.locator('[role=status]').first();await expect(status).toContainText('Reminder draft saved.');await expect(status).toContainText('Could not load follow-ups.');expect(await count(page,'mail.drafts.create')).toBe(1);expect(await count(page,'execute')).toBe(0);expect(await count(page,'mail.drafts.prepare')).toBe(0);await failFollowup(page);await group.getByRole('button',{name:'Retry follow-ups',exact:true}).click();await expect(status).toHaveText('Page 1 · 3 requests');expect(await count(page,'mail.drafts.create')).toBe(1);
});
test('a delayed reminder draft stays saved in Mail after focus moves to Account',async({page})=>{
 await loadedFollowups(page);const group=followupGroup(page,followupKinds[0]);await holdFollowup(page,'reception.signoff.reminders.draft');await group.getByRole('button',{name:'Review reminder email',exact:true}).click();await expect.poll(()=>count(page,'reception.signoff.reminders.draft')).toBe(1);const close=await focusAccount(page);await releaseFollowup(page);await expect.poll(()=>count(page,'mail.drafts.create')).toBe(1);await expect(group.getByRole('button',{name:'Refresh follow-ups',exact:true})).toBeEnabled();await expect(close).toBeFocused();await expect(group.getByRole('status').filter({hasText:'Reminder draft saved in Mail'})).toBeVisible();await expect(page.getByRole('button',{name:'Send',exact:true})).toHaveCount(0);expect(await count(page,'mail.drafts.create')).toBe(1);
});
test('a pending reminder Mail draft creation stays owned after departure',async({page})=>{
 await loadedFollowups(page);await holdFollowup(page,'mail.drafts.create');await followupGroup(page,followupKinds[0]).getByRole('button',{name:'Review reminder email',exact:true}).click();await expect.poll(()=>count(page,'mail.drafts.create')).toBe(1);expect((await followupState(page)).calls.find(c=>c.method==='mail.drafts.create')!.args.idempotency_key).toBe('followup-offer-0-1');await checkPendingOwner(page);expect(await count(page,'mail.drafts.create')).toBe(1);
});
test('retains each queue page and retries a failed paging request in place', async ({ page }) => {
 await goFollowupAbuse(page, 'followups', 'followup_pages=1');
 const signoffs = await selectFollowupQueue(page, 'signoff');
 const rows = signoffs.locator('article');
 await expect(rows).toHaveCount(3);
 await failFollowup(page, 'reception.signoff.reminders.list');
 await signoffs.getByRole('button', { name: 'Next page of follow-ups', exact: true }).click();
 const retry = signoffs.getByRole('button', { name: 'Retry follow-ups', exact: true });
 await expect(retry).toBeFocused();
 await expect(rows).toHaveCount(3);
 await failFollowup(page);
 await retry.press('Enter');
 await expect(rows).toHaveCount(1);
 await expect(rows.first()).toHaveAttribute('data-reminder-request-id', 'offer-3');
 const accounts = await selectFollowupQueue(page, 'account-payment');
 await expect(accounts.locator('article')).toHaveCount(3);
 await accounts.getByRole('button', { name: 'Next page of account payment follow-ups', exact: true }).press('Enter');
 await expect(accounts.locator('article')).toHaveCount(1);
 await expect(accounts.locator('[data-followup-primary]')).toBeFocused();
 const reads = (await followupState(page)).calls.filter(call => call.method.endsWith('.reminders.list')).length;
 await selectFollowupQueue(page, 'signoff');
 await expect(rows.first()).toHaveAttribute('data-reminder-request-id', 'offer-3');
 await selectFollowupQueue(page, 'account-payment');
 await expect(accounts.locator('article')).toHaveAttribute('data-reminder-request-id', 'account-3');
 expect((await followupState(page)).calls.filter(call => call.method.endsWith('.reminders.list')).length).toBe(reads);
});

test('shows a failed non-selected queue and keeps its retry in reach on a phone', async ({ page }) => {
 await page.setViewportSize({ width: 360, height: 620 });
 await goFollowupAbuse(page, 'followups', 'followup_fail=reception.accounts.payment.reminders.list');
 const accountTab = followupTab(page, 'account-payment');
 await expect(accountTab).toHaveAccessibleDescription('Could not load this queue. Open it to retry.');
 await expect(followupTab(page, 'signoff')).toHaveAttribute('aria-selected', 'true');
 await expect(accountTab).toBeInViewport({ ratio: 1 });
 await followupTab(page, 'signoff').press('End');
 await expect(accountTab).toBeFocused();
 const retry = followupGroup(page, followupKinds[3]).getByRole('button', { name: 'Retry account payment follow-ups', exact: true });
 await expect(retry).toBeInViewport({ ratio: 1 });
 await failFollowup(page);
 await retry.press('Enter');
 await expect(accountTab).not.toHaveAccessibleDescription(/Could not load/);
 await expect(followupGroup(page, followupKinds[3]).locator('article')).toHaveCount(3);
});

test('preserves a phone edit through queue switches and closes at its exact row and scroll position', async ({ page }) => {
 await page.setViewportSize({ width: 390, height: 620 });
 await loadedFollowups(page);
 const group = followupGroup(page, followupKinds[0]);
 const list = group.locator('[data-followup-queue-view]');
 const source = list.locator('[data-reminder-action="offer-2:edit"]');
 const pane = page.locator('[data-recued-webclient-content]');
 await source.scrollIntoViewIfNeeded();
 const scrollTop = await pane.evaluate(node => node.scrollTop);
 await source.press('Enter');
 const recipient = group.getByLabel('Customer email (optional)', { exact: true });
 await expect(recipient).toBeEnabled();
 await expect(list).toBeHidden();
 await recipient.fill('held@example.test');
 await selectFollowupQueue(page, 'completion');
 await expect(followupTab(page, 'signoff')).toHaveAccessibleDescription('Unsaved edits in this queue.');
 await selectFollowupQueue(page, 'signoff');
 await expect(recipient).toHaveValue('held@example.test');
 await group.getByRole('button', { name: 'Close follow-up', exact: true }).click();
 await expect(source).toBeFocused();
 await expect(followupTab(page, 'signoff')).not.toHaveAccessibleDescription(/Unsaved edits/);
 await expect.poll(async () => Math.abs((await pane.evaluate(node => node.scrollTop)) - scrollTop)).toBeLessThanOrEqual(1);
 expect(await count(page, 'reception.signoff.reminders.set')).toBe(0);
});

const bannedTab = (page: Page) => abuseRoot(page).getByRole('tab', { name: /^Banned IPs/ });
const signalsTab = (page: Page) => abuseRoot(page).getByRole('tab', { name: /^Signals/ });

test('an initial Abuse read failure has a working retry',async({page})=>{
 await goFollowupAbuse(page,'abuse','followup_fail=reception.abuse_inbox.list');await expect(abuseRoot(page).getByRole('alert')).toBeVisible();await failFollowup(page);await abuseRoot(page).getByRole('button',{name:'Retry abuse signals',exact:true}).click();await expect(abuseRoot(page).locator('.reception-abuse-row')).toHaveCount(6);await expect(abuseRoot(page).getByRole('button',{name:'Refresh',exact:true})).toBeFocused();
});
test('Abuse refresh restores its keyboard control after repainting the result',async({page})=>{
 await loadedAbuse(page);const refresh=abuseRoot(page).getByRole('button',{name:'Refresh',exact:true});const before=await count(page,'reception.abuse_inbox.list');await refresh.focus();await page.keyboard.press('Enter');await expect.poll(()=>count(page,'reception.abuse_inbox.list')).toBe(before+1);await expect(refresh).toBeFocused();
});
test('a failed Abuse ban restores the selected source action',async({page})=>{
 await loadedAbuse(page);await failFollowup(page,'reception.abuse_inbox.ban_ip');await firstAbuseBan(page).focus();await page.keyboard.press('Enter');await expect(abuseRoot(page).getByRole('alert')).toBeVisible();await expect(firstAbuseBan(page)).toBeFocused();expect((await followupState(page)).calls.find(c=>c.method==='reception.abuse_inbox.ban_ip')!.args).toEqual({endpoint_id:'endpoint/one',source_ip_hash:'1'.repeat(64)});
});
const endpointFilter = (page: Page) => abuseRoot(page).getByRole('combobox', { name: 'Filter by endpoint' });

test('a ban can be reviewed and removed even after its traffic has stopped', async ({ page }) => {
  await goFollowupAbuse(page, 'abuse', 'abuse_quiet=1');
  await expect(signalsTab(page)).toHaveAccessibleName('Signals 0');
  await expect(bannedTab(page)).toHaveAccessibleName('Banned IPs 1');
  await signalsTab(page).press('ArrowRight');
  await expect(bannedTab(page)).toBeFocused();
  await expect(abuseRoot(page)).toContainText('Repeated rejected requests.');
  await abuseRoot(page).getByRole('button', { name: 'Unban IP' }).press('Enter');
  await expect(bannedTab(page)).toHaveAccessibleName('Banned IPs 0');
  await expect(abuseRoot(page)).toContainText('No IPs are currently banned.');
  await expect(abuseRoot(page).getByRole('button', { name: 'Refresh' })).toBeFocused();
});

test('endpoint filters are independent and changing a ban updates all signals for that source', async ({ page }) => {
  await goFollowupAbuse(page, 'abuse', 'abuse_shared_source=1');
  const root = abuseRoot(page);
  const rows = root.getByRole('listitem');
  const filter = endpointFilter(page);
  await filter.selectOption('legacy-status');
  await expect(rows).toHaveCount(2);
  await bannedTab(page).click();
  await filter.selectOption('blocked-endpoint');
  await bannedTab(page).press('Home');
  await expect(filter).toHaveValue('legacy-status');
  await expect(signalsTab(page)).toBeFocused();
  expect(await count(page, 'reception.abuse_inbox.list')).toBe(1);

  await rows.last().getByRole('button', { name: 'Ban IP', exact: true }).press('Enter');
  await expect(rows.getByRole('button', { name: 'Unban IP' })).toHaveCount(2);
  await expect(rows.last().getByRole('button', { name: 'Unban IP' })).toBeFocused();
  await expect(bannedTab(page)).toHaveAccessibleName('Banned IPs 2');
  await bannedTab(page).click();
  await expect(filter).toHaveValue('blocked-endpoint');
  await filter.selectOption('legacy-status');
  await expect(rows).toHaveCount(1);
  await rows.getByRole('button', { name: 'Unban IP' }).click();
  await expect(bannedTab(page)).toHaveAccessibleName('Banned IPs 1');
  await expect(filter).toHaveValue('');
  await expect(rows).toContainText('blocked-endpoint');
  await signalsTab(page).click();
  await expect(rows.getByRole('button', { name: 'Ban IP', exact: true })).toHaveCount(2);
});

test.describe('phone investigations', () => {
  test.use({ viewport: { width: 390, height: 620 }, isMobile: true, hasTouch: true });
  test('both Back paths restore the right signal, guidance and filter', async ({ page }) => {
    // The packaged shell also observes popstate, which can remount the route
    // before the hash setter returns. Forward it to the harness's hash listener.
    await page.addInitScript(() => {
      window.addEventListener('popstate', () => window.dispatchEvent(new HashChangeEvent('hashchange')));
    });
    await goFollowupAbuse(page, 'abuse', 'abuse_shared_source=1');
    const root = abuseRoot(page);
    const pane = page.locator('[data-recued-webclient-content]');
    const scroll = () => pane.evaluate(el => el.scrollTop);
    const last = root.getByRole('listitem').filter({ hasText: 'Rejected requests' });
    const investigate = last.getByRole('button', { name: 'Investigate' });
    const guidance = last.getByRole('button', { name: 'Guidance' });
    const title = page.getByRole('heading', { name: 'legacy-status', exact: true });
    await expect(root.getByRole('button', { name: 'Investigate' }).first()).toBeInViewport({ ratio: 1 });
    await bannedTab(page).tap();
    await expect(root.getByRole('button', { name: 'Unban IP' })).toBeInViewport({ ratio: 1 });
    await signalsTab(page).tap();
    await guidance.tap();
    await expect(last).toContainText('First seen');
    const origin = await scroll();
    expect(origin).toBeGreaterThan(0);
    await investigate.tap();
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport({ ratio: 1 });
    const back = page.getByRole('button', { name: '← Back to Abuse' });
    await expect(back).toBeInViewport({ ratio: 1 });
    await back.tap();
    await expect(investigate).toBeFocused();
    await expect(investigate).toBeInViewport({ ratio: 1 });
    await expect(guidance).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(async () => Math.abs(await scroll() - origin)).toBeLessThan(3);

    await endpointFilter(page).selectOption('legacy-status');
    await investigate.press('Enter');
    await expect(title).toBeFocused();
    await page.goBack();
    await expect(investigate).toBeFocused();
    await expect(endpointFilter(page)).toHaveValue('legacy-status');
    await expect(root.getByRole('listitem')).toHaveCount(2);
    await expect(guidance).toHaveAttribute('aria-expanded', 'true');
    expect(await count(page, 'reception.abuse_inbox.ban_ip')).toBe(0);
  });
});

test('a signal for a missing endpoint retains a way back to the right row', async ({ page }) => {
  await loadedAbuse(page);
  const open = abuseRoot(page).getByRole('button', { name: 'Investigate' }).first();
  await open.press('Enter');
  await expect(page).toHaveURL(/#reception\/endpoints\/endpoint%2Fone$/);
  await expect(page.getByText('This endpoint is no longer available.')).toBeVisible();
  await page.getByRole('button', { name: '← Back to Abuse' }).click();
  await expect(open).toBeFocused();
});

for (const action of ['ban', 'unban'] as const) {
  const method = `reception.abuse_inbox.${action}_ip`;
  const begin = async (page: Page) => {
    await loadedAbuse(page);
    if (action === 'unban') await bannedTab(page).click();
    const source = action === 'ban' ? firstAbuseBan(page) : abuseRoot(page).getByRole('button', { name: 'Unban IP' });
    await holdFollowup(page, method);
    await source.click();
    await expect.poll(() => count(page, method)).toBe(1);
    return source;
  };
  test(`Abuse ${action} is single-flight and keeps its exact source`, async ({ page }) => {
    const source = await begin(page);
    await expect(source).toBeDisabled();
    const rect = await source.boundingBox();
    expect(rect).not.toBeNull();
    await page.mouse.click(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2);
    expect(await count(page, method)).toBe(1);
    expect((await followupState(page)).calls.find(c => c.method === method)!.args).toEqual({
      endpoint_id: action === 'ban' ? 'endpoint/one' : 'blocked-endpoint',
      source_ip_hash: (action === 'ban' ? '1' : 'b').repeat(64),
    });
    if (action === 'unban') await signalsTab(page).click();
    await expect(abuseRoot(page).getByRole('button', { name: 'Investigate' }).first()).toBeEnabled();
    await releaseFollowup(page);
    await expect(abuseRoot(page).getByRole('button', { name: 'Refresh' })).toBeEnabled();
    if (action === 'unban') await expect(signalsTab(page)).toBeFocused();
  });
  test(`pending Abuse ${action} remains owned after leaving Reception`, async ({ page }) => {
    await begin(page);
    await checkPendingOwner(page);
    expect(await count(page, method)).toBe(1);
  });
}
test('an Abuse refresh preserves later Account focus',async({page})=>{
 await loadedAbuse(page);await holdFollowup(page,'reception.abuse_inbox.list');await abuseRoot(page).getByRole('button',{name:'Refresh',exact:true}).click();await expect.poll(()=>page.evaluate(()=>typeof (window as any).__followupAbuse.release)).toBe('function');const close=await focusAccount(page);await releaseFollowup(page);await expect(abuseRoot(page).getByRole('button',{name:'Refresh',exact:true})).toBeEnabled();await expect(close).toBeFocused();
});
