/** A real QuickBooks company, connected from a page at localhost.
 *
 *  The one sign-in whose window ends at another origin than the page that opened
 *  it: Intuit sends a real company's sign-in to https only, so app.recued.com's
 *  page takes it and hands it back. The form and that page have unit tests of
 *  their own. Whether the browser keeps the window tied to the form across
 *  Intuit's page and app.recued.com, with the headers app.recued.com sends, and
 *  delivers the message, only a browser can tell. */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Route } from '@playwright/test';
import { build } from 'esbuild';
import type {} from './harness/quickbooks-sign-in-harness.js';
import { HARNESS_ORIGIN } from './helpers/harness-origin.js';

const PUBLIC = resolve(import.meta.dirname, '../public');
const CALLBACK = 'https://app.recued.com/oauth-callback';

/** What app.recued.com sends with a page: `/*` first, then the page's own rule, where `! Name` takes a header away. */
const sentWith = (file: string, path: string): Record<string, string> => {
  const headers: Record<string, string> = {};
  let rule = '';
  for (const line of file.split('\n')) {
    if (line.trim() === '' || line.startsWith('#')) continue;
    if (!/^\s/u.test(line)) { rule = line.trim(); continue; }
    if (rule !== '/*' && rule !== path) continue;
    const [, taken, name, value] = /^\s*(! )?([\w-]+)(?:: (.*))?$/u.exec(line)!;
    if (taken) delete headers[name!.toLowerCase()];
    else headers[name!.toLowerCase()] = value!;
  }
  return headers;
};

test('a real company signs in from localhost: the window comes back through app.recued.com and the form has it', async ({ page, context }) => {
  const rules = await readFile(resolve(PUBLIC, '_headers'), 'utf8');
  const script = await build({
    entryPoints: [resolve(import.meta.dirname, '../src/connections/oauth-callback-relay.ts')],
    bundle: true, format: 'iife', platform: 'browser', write: false, resolveExtensions: ['.ts', '.js'],
  });
  const recued: Record<string, { contentType: string; body: string }> = {
    '/oauth-callback': { contentType: 'text/html', body: await readFile(resolve(PUBLIC, 'oauth-callback.html'), 'utf8') },
    '/oauth-callback-relay.js': { contentType: 'text/javascript', body: script.outputFiles[0]!.text },
  };
  // Nothing leaves this computer: every https request ends here. ⛔ Not the glob `https://**`: it did not match Intuit's address, and the
  // window went to the real page.
  await context.route((url) => url.protocol === 'https:', async (route: Route) => {
    const at = new URL(route.request().url());
    const own = at.hostname === 'app.recued.com' ? recued[at.pathname] : undefined;
    if (own !== undefined) await route.fulfill({ ...own, headers: { ...sentWith(rules, at.pathname), 'content-type': own.contentType } });
    else if (at.hostname === 'appcenter.intuit.com') {
      // The owner picks a company, and Intuit's page sends the window on.
      const back = new URL(at.searchParams.get('redirect_uri')!);
      for (const [k, v] of [['code', 'one-time-code'], ['realmId', '9341457273016687'], ['state', at.searchParams.get('state')!]] as const) back.searchParams.set(k, v);
      await route.fulfill({ contentType: 'text/html', body: `<!doctype html><title>Intuit</title><a href="${back.toString().replaceAll('&', '&amp;')}">Connect</a>` });
    } else await route.abort();
  });

  await page.goto(`${HARNESS_ORIGIN.replace('127.0.0.1', 'localhost')}/quickbooks-sign-in-harness.html`);
  const field = (key: string) => page.locator(`[data-conn-field="${key}"]`);
  await field('name').fill('quickbooks');
  await field('display_name').fill('Our books');
  await field('auth.client_id').fill('client');
  await field('auth.client_secret').fill('secret');
  await expect(page.locator('.connections-oauth-callback-value code')).toHaveText(CALLBACK);

  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('[data-action="connections-authorize-vendor"]').click(),
  ]);
  const closed = popup.waitForEvent('close');
  await popup.getByRole('link', { name: 'Connect' }).click();
  await closed;

  await expect(field('config.base_url')).toHaveValue('https://quickbooks.api.intuit.com/v3/company/9341457273016687');
  expect(await page.evaluate(() => window.__quickbooks.exchanges)).toEqual([expect.objectContaining({
    vendor: 'quickbooks', code: 'one-time-code', realm_id: '9341457273016687', redirect_uri: CALLBACK, sandbox: false,
  })]);
});
