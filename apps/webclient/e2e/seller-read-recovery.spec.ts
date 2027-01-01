import { expect, test, type Locator, type Page } from '@playwright/test';
import { DRAWER_TOGGLE, HARNESS_URL, SETTINGS_NAV_ITEM, installFullAppHooks } from './helpers/full-app.js';

const method = 'server.seller.getOverview';
const panel = (page: Page) => page.locator('[data-recued-seller-page]');
const refresh = (page: Page) => panel(page).locator('[data-recued-seller-refresh]');
const progress = (page: Page) => panel(page).getByRole('status');
const press = async (target: Locator) => { await target.focus(); await target.press('Enter'); };
const count = (page: Page) => page.evaluate(method => window.__app.rpcCallCount(method), method);
const release = (page: Page) => page.evaluate(method => window.__app.releaseRpcResponses?.(method, 0), method);
const open = async (page: Page, failReads = 0) => {
  // The full-app transport's opt-in fixture seam is method-scoped. Other
  // settings reads and all writes keep their normal fixture behavior.
  await page.addInitScript(failReads => {
    let reads = 0;
    (window as unknown as {
      __connectionsFixture: (method: string) => Promise<{ error: { code: string; message: string } } | undefined>;
    }).__connectionsFixture = async method => {
      if (method === 'server.seller.getOverview' && ++reads <= failReads) {
        return { error: { code: 'UNAVAILABLE', message: 'Seller read unavailable.' } };
      }
      return undefined;
    };
  }, failReads);
  await page.goto(`${HARNESS_URL}?settle_reads=1&hold_rpc=${method}#settings/seller/overview`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect.poll(() => count(page)).toBe(1);
  await release(page);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', failReads > 0 ? 'error' : 'ready');
};

installFullAppHooks();

test('Seller read retry owns focus through repeated failure and recovery without duplicate reads or writes', async ({ page }) => {
  await open(page, 2);
  const oldRefresh = await refresh(page).elementHandle();
  await press(refresh(page));
  await expect.poll(() => count(page)).toBe(2);
  await expect(progress(page)).toBeFocused();
  // Detached controls can still deliver queued events. The loading phase
  // must reject them even though the new Refresh is natively disabled.
  await oldRefresh!.evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) throw new Error('Expected the old Refresh button');
    button.click(); button.click();
  });
  expect(await count(page)).toBe(2);
  await release(page);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'error');
  await expect(refresh(page)).toBeFocused();
  await press(refresh(page));
  await expect.poll(() => count(page)).toBe(3);
  await expect(progress(page)).toBeFocused();
  await release(page);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'ready');
  await expect(refresh(page)).toBeFocused();
  expect(await page.evaluate(() => [
    'updateSettings', 'upsertManualTier', 'setOfferCheckoutUrl',
    'transitionOfferState', 'reapplyManualTier', 'issueManualCustomer',
    'extendManualCustomer', 'swapManualCustomerTier', 'closeManualCustomer',
    'reissueManualCustomerToken', 'acknowledgeLlmGatewayPaid',
  ].map(name => window.__app.rpcCallCount(`server.seller.${name}`)))).toEqual(Array(11).fill(0));
});

test('Seller read completion respects focus moved to Settings navigation', async ({ page }) => {
  await open(page);
  await press(refresh(page));
  await expect.poll(() => count(page)).toBe(2);
  const outside = page.locator(`[${SETTINGS_NAV_ITEM}="account"]`);
  await outside.focus();
  await release(page);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'ready');
  await expect(outside).toBeFocused();
});

test('Seller read reply cannot revive a departed route or steal its focus', async ({ page }) => {
  await open(page);
  await press(refresh(page));
  await expect.poll(() => count(page)).toBe(2);
  await page.evaluate(() => window.__app.setHash('#chat'));
  await expect(panel(page)).toHaveCount(0);
  const outside = page.locator(`[${DRAWER_TOGGLE}]`);
  await outside.focus();
  expect(await release(page)).toBe(1);
  await expect(page).toHaveURL(/#chat$/);
  await expect(panel(page)).toHaveCount(0);
  await expect(outside).toBeFocused();
});

test('Seller order detail distinguishes a failed read from a verified missing order', async ({ page }) => {
  await page.addInitScript(() => {
    let reads = 0;
    (window as unknown as {
      __connectionsFixture: (method: string) => Promise<{ error: { code: string; message: string } } | undefined>;
    }).__connectionsFixture = async method => {
      if (method === 'server.seller.listOrders' && ++reads === 1) {
        return { error: { code: 'UNAVAILABLE', message: 'Order read unavailable.' } };
      }
      return undefined;
    };
  });
  await page.goto(`${HARNESS_URL}?settle_reads=1#settings/seller/orders/detail/ord%3Aaccess%3Aclaim-mail-1`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(panel(page).getByRole('alert')).toContainText('Order read unavailable.');
  await expect(panel(page).getByRole('heading', { name: 'Item not found' })).toHaveCount(0);
  await press(refresh(page));
  await expect(panel(page).locator('[data-recued-seller-order-row="ord:access:claim-mail-1"]')).toBeVisible();
  await expect(panel(page).getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => window.__app.setHash('#settings/seller/orders/detail/missing-order'));
  await expect(panel(page).getByRole('heading', { name: 'Item not found' })).toBeVisible();
});

const customerField = (page: Page, name: string) =>
  panel(page).locator(`[data-recued-seller-customer-form-field="${name}"]`);
const grant = (page: Page) => panel(page).locator('[data-recued-seller-customer-form-submit]');

test('Customer search retains the selected provider record through preview, detail and Back', async ({ page }) => {
  await page.goto(`${HARNESS_URL}?settle_reads=1#settings/seller`);
  await page.waitForFunction(() => window.__app?.ready);
  const finder = page.getByRole('searchbox', { name: 'Find a setting' });
  await finder.fill('customers');
  await finder.press('Enter');
  await expect(page).toHaveURL(/#settings\/seller\/customers$/);
  const filter = page.getByRole('searchbox', { name: 'Search customers' });
  await filter.fill('renewal@');
  const link = panel(page).locator('[data-recued-seller-collection-item-link]');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('renewal@example.test');
  await link.click();
  await expect(page.locator('[data-recued-list-preview]')).toContainText('Stripe');
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await link.press('Enter');
  await expect(panel(page).locator('[data-recued-seller-collection-detail="customer-2"]')).toBeVisible();
  // Stripe decides how long they have access, so only the two ways to a new link are here.
  await expect(panel(page).locator('[data-recued-seller-customer-lifecycle-submit]')).toHaveCount(2);
  await page.goBack();
  await expect(filter).toHaveValue('renewal@');
  await expect(link).toBeFocused();
  await filter.clear();
  await expect(link).toHaveCount(2);
});

test('Give someone access keeps the selected package and overrides across read failure, retry and declined departures', async ({ page }) => {
  await page.addInitScript(() => {
    let reads = 0;
    Object.assign(window, {
      __connectionsFixture: async (name: string) => {
        if (name === 'server.seller.getOverview' && ++reads === 3) {
          return { error: { code: 'UNAVAILABLE', message: 'Seller read unavailable.' } };
        }
        return undefined;
      },
    });
  });
  await page.goto(`${HARNESS_URL}?settle_reads=1#settings/seller`);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'ready');
  const finder = page.getByRole('searchbox', { name: 'Find a setting' });
  await finder.fill('give someone access');
  await finder.press('Enter');
  await expect(page).toHaveURL(/#settings\/seller\/customers\/new$/);
  const id = customerField(page, 'source_customer_id');
  await id.fill('member-12');
  await customerField(page, 'tier').selectOption('tier-standard-annual');
  await customerField(page, 'email').fill('person@example.test');
  await panel(page).getByText('Advanced', { exact: true }).click();
  await customerField(page, 'entitlement_key').fill('special');
  await refresh(page).click();
  await expect(panel(page).getByRole('alert')).toContainText('Seller read unavailable.');
  await refresh(page).click();
  await expect(customerField(page, 'tier')).toHaveValue('tier-standard-annual');
  await expect(customerField(page, 'email')).toHaveValue('person@example.test');
  await expect(customerField(page, 'entitlement_key')).toHaveValue('special');
  for (const leave of [
    () => page.locator(`[${SETTINGS_NAV_ITEM}="account"]`).click(),
    async () => { await finder.fill('timezone'); await finder.press('Enter'); },
    () => page.evaluate(() => window.__app.setHash('#chat')),
  ]) {
    const dialog = page.waitForEvent('dialog');
    const moving = leave();
    const warning = await dialog;
    expect(warning.message()).toMatch(/unfinished customer access/);
    await warning.dismiss();
    await moving;
    await expect(page).toHaveURL(/#settings\/seller\/customers\/new$/);
    await expect(id).toBeVisible();
    await expect(id).toHaveValue('member-12');
  }
  expect(await page.evaluate(() => window.__app.rpcCallCount('server.seller.issueManualCustomer'))).toBe(0);
});

test('An outstanding grant owns Refresh and a failed grant is retryable without losing the package', async ({ page }) => {
  const issue = 'server.seller.issueManualCustomer';
  await page.addInitScript(() => {
    Object.assign(window, {
      __connectionsFixture: async (name: string) => name === 'server.seller.issueManualCustomer'
        ? { error: { code: 'UNAVAILABLE', message: 'Grant unavailable.' } } : undefined,
    });
  });
  await page.goto(`${HARNESS_URL}?settle_reads=1&hold_rpc=${issue}#settings/seller/customers/new`);
  await customerField(page, 'source_customer_id').fill('member-32');
  const tier = customerField(page, 'tier');
  await tier.selectOption('tier-standard-annual');
  await grant(page).click();
  await expect(refresh(page)).toBeDisabled();
  await expect(grant(page)).toBeDisabled();
  await expect(tier).toBeDisabled();
  await refresh(page).dispatchEvent('click');
  await grant(page).dispatchEvent('click');
  expect(await count(page)).toBe(1);
  expect(await page.evaluate(issue => window.__app.rpcCallCount(issue), issue)).toBe(1);
  await page.evaluate(issue => window.__app.releaseRpcResponses?.(issue), issue);
  await expect(panel(page).getByRole('alert')).toContainText('Grant unavailable.');
  await expect(grant(page)).toBeEnabled();
  await expect(refresh(page)).toBeEnabled();
  await expect(tier).toHaveValue('tier-standard-annual');
  await expect(customerField(page, 'source_customer_id')).toHaveValue('member-32');
});

test('Seller Orders keeps a pending close and its refusal through Refresh without a repeat request', async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      __connectionsFixture: async (name: string) => name === 'execute'
        ? { result: { success: false, errors: [{ step_id: 'phase_guard', message: 'Guard triggered' }] } }
        : undefined,
    });
  });
  await page.goto(`${HARNESS_URL}?settle_reads=1&hold_rpc=execute#settings/seller/orders/detail/ord%3Aaccess%3Aclaim-mail-1`);
  const button = panel(page).locator('[data-recued-seller-order-close]');
  await button.click();
  const confirm = page.getByRole('button', { name: 'Confirm & close' });
  const original = await confirm.elementHandle();
  await confirm.click();
  await expect(refresh(page)).toBeDisabled();
  await expect(panel(page).getByRole('status')).toContainText('Closing');
  await refresh(page).dispatchEvent('click');
  await original!.evaluate(node => (node as HTMLButtonElement).click());
  expect(await count(page)).toBe(1);
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(1);
  expect(await page.evaluate(() => window.__app.releaseRpcResponses?.('execute'))).toBe(1);
  const refusal = panel(page).getByRole('alert');
  await expect(refusal).toContainText('declined to close');
  await refresh(page).click();
  await expect.poll(() => count(page)).toBe(2);
  await expect(refusal).toContainText('declined to close');
  await expect(button).toBeEnabled();
  expect(await page.evaluate(() => window.__app.rpcCallCount('execute'))).toBe(1);
});

test('Tiers finds a provider package and preserves the selection across preview and Back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1#settings/seller`);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'ready');
  const finder = page.getByRole('searchbox', { name: 'Find a setting' });
  await finder.fill('packages');
  await finder.press('Enter');
  const filter = panel(page).getByRole('searchbox', { name: 'Search packages' });
  await filter.fill('stripe');
  const link = panel(page).locator('[data-recued-seller-collection-item-link]');
  await expect(link).toHaveCount(1);
  await link.click();
  await expect(page.locator('[data-recued-list-preview]')).toContainText('standard-stripe');
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await link.press('Enter');
  await expect(panel(page).locator('[data-recued-seller-tier-usage-form="tier-stripe-standard"]')).toBeVisible();
  await expect(panel(page).locator('[data-recued-seller-detail-tab="edit"]')).toHaveCount(0);
  await page.goBack();
  await expect(filter).toHaveValue('stripe');
  await expect(link).toBeFocused();
});

test('Tiers keeps a pending limits save exclusive and restores the draft on refusal', async ({ page }) => {
  const write = 'server.seller.setTierUsagePolicy';
  await page.addInitScript(method => {
    Object.assign(window, {
      __connectionsFixture: async (name: string) => name === method
        ? { error: { code: 'UNAVAILABLE', message: 'Could not save limits.' } } : undefined,
    });
  }, write);
  await page.goto(`${HARNESS_URL}?settle_reads=1&hold_rpc=${write}#settings/seller/tiers/detail/tier-standard`);
  const amount = panel(page).getByRole('textbox', { name: 'Tool calls allowance' });
  await amount.fill('850000');
  const save = panel(page).getByRole('button', { name: 'Save limits' });
  await save.click();
  await expect(refresh(page)).toBeDisabled();
  await expect(amount).toBeDisabled();
  await refresh(page).dispatchEvent('click');
  await save.dispatchEvent('click');
  await expect.poll(() => page.evaluate(method => window.__app.rpcCallCount(method), write)).toBe(1);
  expect(await count(page)).toBe(1);
  expect(await page.evaluate(method => window.__app.releaseRpcResponses?.(method), write)).toBe(1);
  await expect(panel(page).getByRole('alert')).toContainText('Could not save limits.');
  await expect(amount).toBeEnabled();
  await refresh(page).click();
  await expect(amount).toHaveValue('850000');
});

test('Seller Offers finds checkout links and restores the filtered result after opening it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await page.goto(`${HARNESS_URL}?settle_reads=1#settings/seller`);
  await expect(panel(page)).toHaveAttribute('data-recued-seller-page-state', 'ready');
  const finder = page.getByRole('searchbox', { name: 'Find a setting' });
  await finder.fill('checkout link');
  await finder.press('Enter');
  const filter = panel(page).getByRole('searchbox', { name: 'Search offers' });
  await filter.fill('paused');
  const row = panel(page).locator('[data-recued-seller-offer-row]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('£90.00');
  await row.getByRole('link', { name: /Add link/ }).click();
  await expect(page).toHaveURL(/#settings\/seller\/offers\/detail\/offer-2$/);
  await expect(panel(page).getByLabel('Checkout link', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(filter).toHaveValue('paused');
  await expect(row.locator('[data-recued-seller-collection-item-link]')).toBeFocused();
});

test('Seller Offers prevents competing changes and checks an uncertain save before retry', async ({ page }) => {
  const write = 'server.seller.setOfferCheckoutUrl';
  await page.addInitScript(method => {
    Object.assign(window, {
      __connectionsFixture: async (name: string) => name === method
        ? { error: { code: 'timeout', message: 'No reply.' } } : undefined,
    });
  }, write);
  await page.goto(`${HARNESS_URL}?settle_reads=1&hold_rpc=${write}#settings/seller/offers/detail/offer-1`);
  const input = panel(page).getByLabel('Checkout link', { exact: true });
  const save = panel(page).getByRole('button', { name: /Save the checkout link/ });
  const pause = panel(page).getByRole('button', { name: /Pause Consultation/ });
  await input.fill('https://pay.example.test/hour');
  await save.click();
  await expect(pause).toBeDisabled();
  await expect(refresh(page)).toBeDisabled();
  await expect(input).toBeDisabled();
  await refresh(page).dispatchEvent('click');
  await save.dispatchEvent('click');
  await expect.poll(() => page.evaluate(m => window.__app.rpcCallCount(m), write)).toBe(1);
  expect(await count(page)).toBe(1);
  expect(await page.evaluate(m => window.__app.releaseRpcResponses?.(m), write)).toBe(1);
  await expect(panel(page).getByRole('alert')).toContainText('Refresh');
  await expect(save).toBeDisabled();
  await refresh(page).click();
  await expect(input).toHaveValue('https://pay.example.test/hour');
  await expect(save).toBeEnabled();
  expect(await page.evaluate(m => window.__app.rpcCallCount(m), write)).toBe(1);
});
