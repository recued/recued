import { HARNESS_ORIGIN } from './helpers/harness-origin.js';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { expect,test,type Page } from '@playwright/test';
import type {} from './harness/quote-signoff-harness.js';
import { renderApprovalLinkHtml } from '../../../backend/server/src/ports/reception/handlers/approval-link-render.js';
import { lookupReceptionStaticAsset } from '../../../backend/server/src/ports/reception/static-assets.js';
import { openSignoffRequestDetails, selectSignoffView } from './helpers/signoff-request.js';
import { showSecretLink } from './helpers/secret-link.js';
const BASE = `${process.env.E2E_SIGNOFF_HARNESS_URL ?? HARNESS_ORIGIN}/quote-signoff-harness.html?completion`;
const go = async (page: Page, url = BASE) => {
  await page.goto(url);
  await openSignoffRequestDetails(page.locator('[data-signoff-history] article').first());
};
test.beforeEach(async ({ page }) => {
  const headers = await readFile(resolve(import.meta.dirname,'../public/_headers'),'utf8');
  const policy = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1];if (!policy) throw new Error('Missing shipped CSP');
  await page.route('**/quote-signoff-harness.html*',async route => { const response = await route.fetch();await route.fulfill({ response,headers: { ...response.headers(),'content-security-policy': policy } }); });
});
const prepare = async (page: Page,delivery = 'Delivered the drawings. <img src=x onerror=alert(1)>') => {
  await page.getByRole('button',{ name: 'Request completion',exact: true }).click();
  await page.getByLabel('Delivered work shown to the customer').fill(delivery);
  await page.getByRole('button',{ name: 'Prepare completion preview',exact: true }).click();
  await expect(page.getByRole('button',{ name: 'Publish completion link',exact: true })).toBeVisible();
};
const publish = async (page: Page) => { await prepare(page);await page.getByRole('button',{ name: 'Publish completion link',exact: true }).click();await expect(page.getByLabel('Customer completion link',{ exact: true })).toBeVisible(); };
const queue = (page: Page) => page.locator('[data-completion-history]');

const withPublicForm = async (page: Page, withDeliverable: boolean, check: (posts: URLSearchParams[]) => Promise<void>) => {
  const posts: URLSearchParams[] = [];
  const path = '/reception/approve/browser-completion';
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const asset = lookupReceptionStaticAsset(url.pathname);
    if (asset) { res.writeHead(200,{ 'Content-Type': asset.content_type }); res.end(asset.bytes); return; }
    if (withDeliverable && url.pathname === path + '/files/1' && url.searchParams.get('t') === 'fixture-token') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="Final drawing.txt"' });
      res.end('the reviewed drawing');
      return;
    }
    if (url.pathname !== path || url.searchParams.get('t') !== 'fixture-token') { res.writeHead(404).end(); return; }
    if (req.method === 'POST') {
      const parts: Buffer[] = [];
      req.on('data', part => { parts.push(part); });
      req.on('end', () => {
        posts.push(new URLSearchParams(Buffer.concat(parts).toString('utf8')));
        res.writeHead(200,{ 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><h1>Response received</h1>');
      });
      return;
    }
    res.writeHead(200,{ 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderApprovalLinkHtml({
      completion: true,display_name: 'Studio',action_kind: 'approve_wording',prompt: 'Review the delivered work.',
      context_summary: 'Agreed scope:\nThree drawings.\n\nDelivered work:\nDrawings delivered. <script>alert(1)</script>',
      visitor_field_constraints: { name: 'optional',email: 'optional' },expiry_display: 'Expires in 7 days',
      submit_button_label: 'Submit',endpoint_id: 'browser-completion',bearer_secret: 'fixture-token',form_nonce: 'fixture-nonce',
      ...(withDeliverable ? { completion_downloads: { endpoint_id: 'browser-completion', bearer_secret: 'fixture-token',
        files: [{ number: 1, filename: 'Final drawing.txt' }] } } : {}),
    }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('The fixture listener did not start.');
    await page.goto(`http://127.0.0.1:${address.port}${path}?t=fixture-token`);
    await check(posts);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
};

test('public completion downloads the deliverable and accepts without corrections under the shipped CSP',async ({ page }) => {
  const errors: string[] = [];page.on('pageerror',error => errors.push(error.message));
  await withPublicForm(page, true, async posts => {
    const context = page.locator('.rcp-context');
    await expect(context).toHaveCSS('white-space','pre-wrap');await expect(context).toHaveCSS('overflow-wrap','anywhere');
    await expect(context.locator('script')).toHaveCount(0);
    const pending = page.waitForEvent('download');
    await page.getByRole('region', { name: 'Delivered files' }).getByRole('link', { name: 'Final drawing.txt' }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe('Final drawing.txt');
    expect(await readFile((await download.path())!, 'utf8')).toBe('the reviewed drawing');
    await page.getByRole('button',{ name: 'Accept completion',exact: true }).click();
    await expect(page.getByRole('heading',{ name: 'Response received' })).toBeVisible();
    expect(posts).toHaveLength(1);expect(posts[0]?.get('decision')).toBe('approve');expect(posts[0]?.get('comment')).toBe('');
    expect(posts[0]?.get('form_nonce')).toBe('fixture-nonce');expect(errors).toEqual([]);
  });
});

test('public completion blocks empty corrections before posting and sends the filled reply',async ({ page }) => {
  await withPublicForm(page, false, async posts => {
    await page.getByRole('button',{ name: 'Request corrections',exact: true }).click();
    await expect(page.getByLabel('Corrections (required when requesting changes)')).toBeFocused();
    expect(posts).toHaveLength(0);
    await page.getByLabel('Corrections (required when requesting changes)').fill('Please correct the scale.');
    await page.getByRole('button',{ name: 'Request corrections',exact: true }).click();
    await expect(page.getByRole('heading',{ name: 'Response received' })).toBeVisible();
    expect(posts).toHaveLength(1);expect(posts[0]?.get('decision')).toBe('reject');
    expect(posts[0]?.get('comment')).toBe('Please correct the scale.');
  });
});

test('previews and shares exactly the delivery and released scope without executing work',async ({ page },info) => {
  const errors: string[] = [];page.on('pageerror',error => errors.push(error.message));
  await go(page);await prepare(page);
  const editor = page.getByRole('form',{ name: 'Request customer completion' });
  await expect(editor).toContainText('Agreed scope:\nThree drawings.');await expect(editor).toContainText('Delivered the drawings. <img src=x onerror=alert(1)>');
  await expect(editor.locator('img')).toHaveCount(0);await editor.screenshot({ path: info.outputPath('completion-preview.png') });
  await page.getByRole('button',{ name: 'Publish completion link' }).click();
  await showSecretLink(page.getByLabel('Customer completion link',{ exact: true }),
    page.locator('[data-customer-link-share]').getByRole('button',{ name: 'Show the link',exact: true }));
  await expect(page.getByLabel('Customer completion link',{ exact: true })).toHaveValue('https://studio.example.test/r/completion/fixture-token');
  await expect(page.getByRole('button',{ name: 'Publish completion link' })).toHaveCount(0);
  const calls = await page.evaluate(() => window.__quoteSignoff.calls);
  expect(calls.filter(call => call.method === 'reception.signoff.completion.publish')).toHaveLength(1);
  expect(calls.some(call => /execute|approve|mark_done/.test(call.method))).toBe(false);expect(errors).toEqual([]);
});
test('editing prepared delivery invalidates publication until it is previewed again',async ({ page }) => {
  await go(page);await prepare(page);await page.getByLabel('Delivered work shown to the customer').fill('New delivery.');
  await expect(page.getByRole('button',{ name: 'Publish completion link' })).toHaveCount(0);
  await page.getByRole('button',{ name: 'Prepare completion preview',exact: true }).click();
  await expect(page.getByRole('form',{ name: 'Request customer completion' })).toContainText('New delivery.');
});
test('preserves an unfinished editor while refreshing request history',async ({ page }) => {
  await go(page);await page.getByRole('button',{ name: 'Request completion',exact: true }).click();
  await page.getByLabel('Delivered work shown to the customer').fill('Unsaved delivery.');
  await page.getByRole('button',{ name: 'Refresh completions' }).click();
  await expect(page.getByLabel('Delivered work shown to the customer')).toHaveValue('Unsaved delivery.');
  await selectSignoffView(page, 'Quote requests');
  await page.getByRole('button',{ name: 'Request completion',exact: true }).click();
  await expect(page.getByLabel('Delivered work shown to the customer')).toHaveValue('Unsaved delivery.');
});
test('shows specific corrections as text and links the separate owner review',async ({ page }) => {
  await go(page);await publish(page);
  await page.evaluate(() => window.__quoteSignoff.completionResponse('corrections_requested','Correct scale. <script>alert(1)</script>'));
  await expect(queue(page)).toContainText('Customer requested corrections.');await expect(queue(page)).toContainText('Correct scale. <script>alert(1)</script>');
  await expect(queue(page).locator('script')).toHaveCount(0);
  // The link opens this completion's own review item (c63d5b076), not the Inbox's front page.
  await expect(queue(page).getByRole('link',{ name: 'Review completion in Reception Inbox' })).toHaveAttribute('href','#reception/inbox/b1fecd4e-42ce-42a2-b7e7-731ce51a01b2');
  await page.getByLabel('Completion status',{ exact: true }).selectOption('review');
  await expect.poll(async () => page.evaluate(() => window.__quoteSignoff.calls.filter(call => call.method === 'reception.signoff.completion.list').at(-1)?.payload)).toEqual({ limit: 50,review_only: true });
});
test('does not infer acceptance from a processed status when the reply is unavailable',async ({ page }) => {
  await go(page);await publish(page);await page.evaluate(() => window.__quoteSignoff.completionResponse('unavailable'));
  await expect(queue(page)).toContainText('Reply processed');await expect(queue(page)).toContainText('Customer reply unavailable.');
  await expect(queue(page)).not.toContainText('Customer accepted completion.');
});
test('cancels a pending completion without approving its work',async ({ page }) => {
  await go(page);await publish(page);
  await openSignoffRequestDetails(queue(page).getByRole('article').first());
  await queue(page).getByRole('button',{ name: 'Cancel completion request' }).click();
  await expect(queue(page)).toContainText('Cancelled');await expect(queue(page).getByRole('button',{ name: 'Cancel completion request' })).toHaveCount(0);
});
test('retries a failed preparation without publishing the failed preview',async ({ page }) => {
  await go(page);await page.getByRole('button',{ name: 'Request completion',exact: true }).click();await page.getByLabel('Delivered work shown to the customer').fill('Delivered.');
  await page.evaluate(() => window.__quoteSignoff.failCompletion(true));await page.getByRole('button',{ name: 'Prepare completion preview',exact: true }).click();
  await expect(page.locator('[data-signoff-completions]')).toContainText('Completion unavailable. Try again.');
  await expect(page.getByRole('button',{ name: 'Publish completion link' })).toHaveCount(0);
  await page.evaluate(() => window.__quoteSignoff.failCompletion(false));await page.getByRole('button',{ name: 'Prepare completion preview',exact: true }).click();
  await expect(page.getByRole('button',{ name: 'Publish completion link' })).toBeEnabled();
});
test('exports completion decision and owner action while omitting corrections and escaping the delivery',async ({ page }) => {
  await go(page);await publish(page);await page.evaluate(() => window.__quoteSignoff.completionResponse('corrections_requested','PRIVATE correction','reopen'));
  await expect(queue(page)).toContainText('Owner reopened work');
  await selectSignoffView(page, 'Quote requests');
  await page.getByRole('button',{ name: 'View sign-off receipt',exact: true }).click();
  const view = page.getByRole('region',{ name: 'Sign-off receipt' });await expect(view).toContainText('Delivery completion');await expect(view).toContainText('Customer requested corrections');
  await expect(view).toContainText('Owner reopened work');await expect(view).not.toContainText('PRIVATE correction');
  const pending = page.waitForEvent('download');await view.getByRole('button',{ name: 'Download receipt' }).click();
  const download = await pending;const html = await readFile((await download.path())!,'utf8');
  expect(html).toContain('Delivery completion');expect(html).toContain('Customer requested corrections');expect(html).toContain('Owner reopened work');expect(html).toContain('&lt;img');
  expect(html).not.toContain('PRIVATE correction');expect(html).not.toContain('fixture-token');expect(html).not.toMatch(/<(?:img|script)\b/);
});
test('ignores a late completion preparation after the panel is disposed',async ({ page }) => {
  await go(page,BASE+'&defer=reception.signoff.completion.prepare');await page.getByRole('button',{ name: 'Request completion',exact: true }).click();await page.getByLabel('Delivered work shown to the customer').fill('Delivered.');
  await page.getByRole('button',{ name: 'Prepare completion preview',exact: true }).click();
  await expect.poll(async () => page.evaluate(() => window.__quoteSignoff.calls.some(call => call.method === 'reception.signoff.completion.prepare'))).toBe(true);
  await page.evaluate(() => { window.__quoteSignoff.dispose();window.__quoteSignoff.release(); });
  await expect(page.locator('[data-recued-quote-signoffs]')).toHaveCount(0);
});
