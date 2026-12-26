import {test,expect} from '@playwright/test';
import {installPairingPage,pairLoaded,pairRoot,pairAction,pairConsent,pairChanged} from './helpers/reception-pairing.js';
import {endpointCount,holdEndpoint,releaseEndpoint,failEndpoint} from './helpers/reception-endpoints.js';

const errors=new WeakMap<import('@playwright/test').Page,string[]>();
test.beforeEach(async({page})=>{const rows:string[]=[];errors.set(page,rows);page.on('pageerror',error=>rows.push(error.message));await installPairingPage(page);});
test.afterEach(async({page})=>expect(errors.get(page)).toEqual([]));

test('a saved recipe selection retains native keyboard focus',async({page})=>{
 await page.setViewportSize({ width: 280, height: 620 });
 await pairLoaded(page);
 const pane = page.locator('[data-recued-webclient-content]');
 expect(await pane.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
 const select=pairAction(page,'select');await select.focus();await select.selectOption('project-followup');await expect(select).toBeFocused();
});

test('changing the recipe retires its prior consent and standing approval choice',async({page})=>{
 await page.setViewportSize({ width: 390, height: 480 });
 await pairConsent(page);
 await pairAction(page, 'consent-standing').check();
 await pairAction(page, 'select').focus();
 await pairAction(page, 'select').selectOption('project-followup');
 await expect(pairAction(page, 'select')).toBeFocused();
 await expect(pairAction(page, 'select')).toBeInViewport();
 await expect(pairAction(page,'consent-confirm')).toHaveCount(0);expect(await endpointCount(page,'reception.intake_recipe_pair.bind')).toBe(1);
 await pairAction(page,'bind').click();await expect(pairAction(page,'consent-standing')).not.toBeChecked();
});

test('a connection outage preserves unsaved payment text and selection',async({page})=>{
 await pairLoaded(page);await pairAction(page,'config-open').click();const field=pairAction(page,'config-connection');await field.fill('stripe-edited');await field.evaluate((node:HTMLInputElement)=>node.setSelectionRange(1,6,'backward'));
 await page.evaluate(() => {
   const readiness = (window as any).__pairing.pair.claim_configuration_readiness;
   Object.assign(readiness, { status: 'blocked', blockers: ['stripe_connection_missing'] });
 });
 await pairChanged(page);await expect(pairAction(page,'refresh')).toBeEnabled();await expect(field).toHaveValue('stripe-edited');await expect(field).toBeFocused();
 expect(await field.evaluate((node:HTMLInputElement)=>[node.selectionStart,node.selectionEnd,node.selectionDirection])).toEqual([1,6,'backward']);
});

test('pending pairing keeps navigation ownership until its response settles',async({page})=>{
 await pairLoaded(page);const method='reception.intake_recipe_pair.bind';await holdEndpoint(page,method);await pairAction(page,'bind').click();
 await expect.poll(()=>page.evaluate(m=>(window as any).__endpoints.pending(m),method)).toBe(1);
 let questions=0;page.on('dialog',async (dialog:import('@playwright/test').Dialog)=>{questions++;await dialog.dismiss();});await pairRoot(page).getByRole('link',{name:'← Endpoints',exact:true}).click();
 await expect(pairRoot(page)).toBeVisible();await expect.poll(()=>questions).toBe(1);await releaseEndpoint(page,method);await expect(pairAction(page,'refresh')).toBeEnabled();
});


test('unsubmitted payment drafts participate in the app departure guard',async({page})=>{
 await pairLoaded(page);await pairAction(page,'config-open').click();await pairAction(page,'config-connection').fill('stripe-edited');
 let questions=0;const decline=async (dialog:import('@playwright/test').Dialog)=>{questions++;await dialog.dismiss();};page.on('dialog',decline);
 await pairRoot(page).getByRole('link',{name:'← Endpoints',exact:true}).click();await expect(pairAction(page,'config-connection')).toHaveValue('stripe-edited');await expect.poll(()=>questions).toBe(1);
 page.off('dialog',decline);page.once('dialog',dialog=>dialog.accept());await pairRoot(page).getByRole('link',{name:'← Endpoints',exact:true}).click();await expect(pairRoot(page)).toHaveCount(0);expect(await endpointCount(page,'reception.intake_recipe_pair.configure')).toBe(0);
});

test('new pair authority retires consent and cannot inherit its standing choice',async({page})=>{
 await pairConsent(page);await pairAction(page,'consent-standing').check();await page.evaluate(()=>{(window as any).__pairing.pair.updated_at=303;});await pairChanged(page);
 await expect(pairAction(page,'consent-confirm')).toHaveCount(0);await pairAction(page,'review').click();await expect(pairAction(page,'consent-standing')).not.toBeChecked();
});

test('consent submits only the reviewed recipe and explicit standing choice',async({page})=>{
 await pairConsent(page);const choice=pairAction(page,'consent-standing');await choice.focus();await page.keyboard.press('Space');await expect(choice).toBeChecked();await expect(choice).toBeFocused();
 await pairAction(page,'consent-confirm').click();await expect(pairRoot(page).getByRole('status')).toContainText('Permissions approved. This link is disabled.');
 expect(await page.evaluate(()=>(window as any).__endpoints.calls.filter((c:any)=>c.method==='reception.intake_recipe_pair.bind').map((c:any)=>c.args))).toEqual([
  {endpoint_id:'customer-intake',recipe_id:'project-checkout',expected_updated_at:101},
  {endpoint_id:'customer-intake',recipe_id:'project-checkout',expected_updated_at:102,expected_review:'a'.repeat(64),confirm_capability:true,standing_closure:true},
 ]);
});

test('a recipe that answers the visitor says why it needs the box, and cannot be approved without it', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 620 });
  await pairLoaded(page, 'pair_consent=1&pair_unattended=1');
  await pairAction(page, 'bind').click();
  const why = pairRoot(page).getByText('This recipe shows each visitor its result, so it cannot stop to ask you first. Tick the box to approve it.');
  const approve = pairAction(page, 'consent-confirm');
  await expect(why).toBeVisible();
  await expect(approve).toBeDisabled();
  const pane = page.locator('[data-recued-webclient-content]');
  expect(await pane.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);

  // The same after a reload of the page's own data: the server says it again.
  await pairAction(page, 'refresh').click();
  await expect(approve).toBeDisabled();

  const box = pairAction(page, 'consent-standing');
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(box).toBeFocused();
  await expect(why).toHaveCount(0);
  await expect(approve).toBeEnabled();
  await box.uncheck();
  await expect(approve).toBeDisabled();
  await box.check();
  await approve.click();
  await expect(pairRoot(page).getByRole('status')).toContainText('Permissions approved. This link is disabled.');
  expect(await page.evaluate(() => (window as any).__endpoints.calls.filter((c: any) => c.method === 'reception.intake_recipe_pair.bind').map((c: any) => c.args).at(-1)))
    .toMatchObject({ confirm_capability: true, standing_closure: true });
});

test('clear confirmation returns keyboard focus when cancelled and uses the observed locators',async({page})=>{
 await pairLoaded(page);await pairAction(page,'clear-request').focus();await page.keyboard.press('Enter');await expect(pairAction(page,'clear-confirm')).toBeFocused();
 await pairAction(page,'clear-cancel').click();await expect(pairAction(page,'clear-request')).toBeFocused();expect(await endpointCount(page,'reception.intake_recipe_pair.clear')).toBe(0);
 await pairAction(page,'clear-request').click();await pairAction(page,'clear-confirm').click();await expect(pairRoot(page)).toContainText('Recipe removed. Link settings are unchanged.');
 expect(await page.evaluate(()=>(window as any).__endpoints.calls.find((c:any)=>c.method==='reception.intake_recipe_pair.clear').args)).toEqual({endpoint_id:'customer-intake',expected_status:'ready',expected_updated_at:101,expected_pair_revision:'d200-pair-v1-'+ 'a'.repeat(64)});
});

for(const operation of ['configure','clear'] as const)test(`pending ${operation} includes its follow-up authority read`,async({page})=>{
 await pairLoaded(page);const read='reception.intake_recipe_pair.get';await holdEndpoint(page,read);
 if(operation==='clear'){await pairAction(page,'clear-request').click();await pairAction(page,'clear-confirm').click();}else {await pairAction(page,'config-open').click();await pairAction(page,'config-save').click();}
 await expect.poll(()=>page.evaluate(m=>(window as any).__endpoints.pending(m),read)).toBe(1);
 let questions=0;page.once('dialog',async (dialog:import('@playwright/test').Dialog)=>{questions++;await dialog.dismiss();});await pairRoot(page).getByRole('link',{name:'← Endpoints',exact:true}).click();
 await expect(pairRoot(page)).toBeVisible();await expect.poll(()=>questions).toBe(1);await releaseEndpoint(page,read);await expect(pairAction(page,'refresh')).toBeEnabled();expect(await endpointCount(page,'reception.intake_recipe_pair.'+operation)).toBe(1);
});

test('a rejected payment save retains the corrected draft for an explicit retry',async({page})=>{
 await pairLoaded(page);await pairAction(page,'config-open').click();const connection=pairAction(page,'config-connection');await connection.fill('Invalid name');await pairAction(page,'config-save').click();await expect(connection).toBeFocused();await expect(connection).toHaveAttribute('aria-invalid','true');await expect(pairRoot(page).getByRole('alert')).toBeVisible();expect(await endpointCount(page,'reception.intake_recipe_pair.configure')).toBe(0);
 await connection.fill('stripe-edited');await expect(connection).toBeFocused();await expect(pairRoot(page).getByRole('alert')).toHaveCount(0);await failEndpoint(page,'reception.intake_recipe_pair.configure');await pairAction(page,'config-save').click();await expect(pairRoot(page).getByRole('alert')).toBeVisible();await expect(connection).toHaveValue('stripe-edited');
 await failEndpoint(page);await pairAction(page,'config-save').click();await expect(pairRoot(page)).toContainText('Payment settings saved');expect(await endpointCount(page,'reception.intake_recipe_pair.configure')).toBe(2);await expect(pairAction(page,'config-save')).toHaveCount(0);
});

test('a failed read recovers without a write or moving later Account focus',async({page})=>{
 await pairLoaded(page);const method='reception.intake_recipe_pair.get';await failEndpoint(page,method);await pairAction(page,'refresh').click();await expect(pairRoot(page).getByRole('alert')).toBeVisible();await failEndpoint(page);await holdEndpoint(page,method);await pairAction(page,'refresh').click();
 await expect.poll(()=>page.evaluate(m=>(window as any).__endpoints.pending(m),method)).toBe(1);
 await page.locator('[data-recued-account-menu-trigger]').click();const close=page.locator('[data-recued-account-menu-close]');await close.focus();
 await releaseEndpoint(page,method);await expect(pairAction(page,'refresh')).toBeEnabled();await expect(close).toBeFocused();
 expect(await page.evaluate(()=>(window as any).__endpoints.calls.filter((c:any)=>/^reception\.intake_recipe_pair\.(bind|configure|clear)$/.test(c.method)||c.method==='execute').length)).toBe(0);
});

test('owner notification, deferral and refresh recover the same review without another bind', async ({ page }) => {
  await pairLoaded(page, 'pair_consent=1&pair_notify=1');
  const bind = 'reception.intake_recipe_pair.bind';
  await pairAction(page, 'bind').click();
  await expect(pairAction(page, 'consent-confirm')).toBeEnabled();
  await pairAction(page, 'consent-standing').check();
  await pairChanged(page);
  await expect(pairAction(page, 'consent-standing')).toBeChecked();
  await pairAction(page, 'consent-cancel').click();
  await expect(pairAction(page, 'review')).toBeFocused();
  await pairAction(page, 'refresh').click();
  await pairAction(page, 'review').click();
  await expect(pairAction(page, 'consent-standing')).not.toBeChecked();
  expect(await endpointCount(page, bind)).toBe(1);
  await pairAction(page, 'consent-confirm').click();
  await pairAction(page, 'refresh').click();
  await expect(pairRoot(page).getByRole('heading', { name: 'Permissions approved' })).toBeVisible();
  await expect(pairRoot(page)).toContainText('Disabled');
  expect(await endpointCount(page, bind)).toBe(2);
});

test('a changed permission scope at the same recipe clock requires fresh review', async ({ page }) => {
  await pairConsent(page);
  await pairAction(page, 'consent-standing').check();
  await page.evaluate(() => {
    Object.assign((window as any).__pairAuthority.permissions, {
      review_id: 'b'.repeat(64), added: ['connection:secondary'], removed: ['connection:original'],
    });
  });
  await pairChanged(page);
  await expect(pairAction(page, 'consent-confirm')).toHaveCount(0);
  await pairAction(page, 'review').click();
  await expect(pairRoot(page)).toContainText('connection:secondary');
  await expect(pairRoot(page)).toContainText('connection:original');
  await expect(pairAction(page, 'consent-standing')).not.toBeChecked();
  expect(await endpointCount(page, 'reception.intake_recipe_pair.bind')).toBe(1);
});

test('reconciling a changed source keeps only edited payment fields and requires a deliberate save', async ({ page }) => {
  await pairLoaded(page);
  await pairAction(page, 'config-open').click();
  await pairAction(page, 'config-connection').fill('stripe-edited');
  await page.evaluate(() => {
    const pair = (window as any).__pairing.pair;
    pair.updated_at++;
    Object.assign(pair.claim_configuration_readiness.configuration, {
      stripe_connection_name: 'stripe-external', success_url: 'https://owner.example/updated',
    });
  });
  await pairChanged(page);
  await expect(pairAction(page, 'config-save')).toHaveCount(0);
  await expect(pairRoot(page)).toContainText('stripe-external');
  await expect(pairRoot(page)).toContainText('stripe-edited');
  await pairAction(page, 'config-keep').click();
  await expect(pairAction(page, 'config-connection')).toHaveValue('stripe-edited');
  await expect(pairAction(page, 'config-success-url')).toHaveValue('https://owner.example/updated');
  expect(await endpointCount(page, 'reception.intake_recipe_pair.configure')).toBe(0);
  await pairAction(page, 'config-save').click();
  await expect(pairRoot(page)).toContainText('Payment settings saved');
  expect(await page.evaluate(() => (window as any).__endpoints.calls.find(
    (c: any) => c.method === 'reception.intake_recipe_pair.configure',
  ).args)).toMatchObject({
    expected_updated_at: 102,
    configuration: { stripe_connection_name: 'stripe-edited', success_url: 'https://owner.example/updated' },
  });
});
