import { expect, test, type Page } from '@playwright/test';
import { evaluateCustomDomainPreflight, evaluateCustomDomainIssuanceEligibility } from '@recued/contracts';
import { HARNESS_URL } from './helpers/full-app.js';

type Outcome = 'success' | 'error';
type Reply = { result?: unknown; error?: { code: string; message: string } };
type Call = { method: string; args: unknown };
interface DomainFixture {
  reads: string[];
  writes: Call[];
  expectedWrites: Call[];
  unexpectedWrites: string[];
  release(index: number, outcome: Outcome): void;
  releaseWrite(outcome: Outcome): void;
}
declare global { interface Window { __customDomainContinuity: DomainFixture } }

const ALPHA = 'alpha.example.test';
const BETA = 'beta.example.test';
const APEX = 'their-domain.com';
const panel = (page: Page) => page.locator('[data-recued-custom-domains]');
const input = (page: Page) => panel(page).locator('[data-recued-custom-domains-input]');
const check = (page: Page) => panel(page).locator('[data-recued-custom-domains-check]');
const add = (page: Page) => panel(page).locator('[data-recued-custom-domains-add]');
const record = (page: Page) => panel(page).locator('[data-recued-custom-domains-record]');
const status = (page: Page) => panel(page).locator('[data-recued-custom-domains-status]');
const error = (page: Page) => panel(page).locator('[data-recued-custom-domains-error]');
const outside = (page: Page) => page.getByRole('button', { name: 'Outside custom domains', exact: true });
const keyFor = (width: number) => width === 390 ? 'Space' : 'Enter';
const drain = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const release = (page: Page, index: number, outcome: Outcome) =>
  page.evaluate(args => window.__customDomainContinuity.release(args.index, args.outcome), { index, outcome });
const reads = (page: Page) => page.evaluate(() => window.__customDomainContinuity.reads);
const fixtures = Object.fromEntries([ALPHA, BETA, APEX].map(hostname => {
  // Incomplete delegation is deliberate: adding a domain before DNS is ready
  // remains supported. Every RPC below is synthetic and stays on localhost.
  const preflight = evaluateCustomDomainPreflight({
    hostname, handle: 'alice', observation: {
      host_cnames: ['alice.recued.net'], host_addresses: [], ddns_addresses: [],
      delegation_cnames: [], caa_records: [],
    },
  });
  const decision = evaluateCustomDomainIssuanceEligibility({
    row: { cert_source: 'unregistered', ownership_status: 'pending', enabled: false },
    preflight, subscription_active: true, enrolled_custom_count: 1,
  });
  return [hostname, { preflight, decision }];
}));
let errors: string[] = [];
let externalRequests: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = []; externalRequests = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(HARNESS_URL).origin) return route.continue();
    externalRequests.push(route.request().url()); return route.abort();
  });
});
test.afterEach(async ({ page }) => {
  expect(errors).toEqual([]);
  expect(externalRequests).toEqual([]);
  const receipt = await page.evaluate(() => ({
    reads: window.__customDomainContinuity.reads.length,
    rpcReads: window.__app.rpcCallCount('collection.hostname.issuanceReadiness'),
    writes: window.__customDomainContinuity.writes,
    expected: window.__customDomainContinuity.expectedWrites,
    unexpected: window.__customDomainContinuity.unexpectedWrites,
  }));
  expect(receipt.unexpected).toEqual([]);
  expect(receipt.writes).toEqual(receipt.expected);
  expect(receipt.reads).toBe(receipt.rpcReads);
});

const open = async (page: Page, width: number, hostname = ALPHA) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(fixtures => {
    const pending: { hostname: string; resolve(reply: Reply): void; released: boolean }[] = [];
    let write: ((reply: Reply) => void) | null = null;
    const fixture: DomainFixture = {
      reads: [], writes: [], expectedWrites: [], unexpectedWrites: [],
      release(index, outcome) {
        const item = pending[index];
        if (!item || item.released) throw new Error(`No pending custom domain read ${index}`);
        item.released = true;
        item.resolve(outcome === 'error'
          ? { error: { code: 'UNAVAILABLE', message: `Synthetic DNS unavailable for ${item.hostname}` } }
          : { result: fixtures[item.hostname] });
      },
      releaseWrite(outcome) {
        if (!write) throw new Error('No pending custom domain enrollment');
        const resolve = write; write = null;
        resolve(outcome === 'error'
          ? { error: { code: 'UNAVAILABLE', message: 'Synthetic enrollment unavailable' } }
          : { result: { hostname: { hostname: fixture.reads[fixture.reads.length - 1] } } });
      },
    };
    Object.assign(window, {
      __customDomainContinuity: fixture,
      __connectionsFixture: async (method: string, args: unknown): Promise<Reply | undefined> => {
        if (['collection.hostname.issuanceReadiness', 'collection.hostname.preflight'].includes(method)) {
          const hostname = (args as { hostname: string }).hostname;
          fixture.reads.push(hostname);
          if (!fixtures[hostname]) throw new Error(`Unexpected DNS fixture hostname ${hostname}`);
          return new Promise(resolve => { pending.push({ hostname, resolve, released: false }); });
        }
        if (method === 'collection.hostname.add') {
          fixture.writes.push({ method, args });
          return new Promise(resolve => { write = resolve; });
        }
        if (['collection.hostname.update', 'collection.hostname.verify', 'collection.hostname.remove',
          'tls_domain.upload', 'tls_domain.remove', 'tls.renew', 'key.rotate'].includes(method)) {
          fixture.unexpectedWrites.push(method);
          return { error: { code: 'FORBIDDEN', message: 'Unexpected synthetic fixture write' } };
        }
        if (method === 'tls_domain.list') return { result: { entries: [] } };
        return undefined;
      },
    });
  }, fixtures);
  await page.goto(`${HARNESS_URL}?settle_reads=1&notifications=ready&yours=demo`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await page.evaluate(() => {
    const target = document.createElement('button');
    target.textContent = 'Outside custom domains'; document.body.appendChild(target);
    window.__app.setHash('#settings/server/hostnames');
  });
  await expect(input(page)).toBeVisible(); await drain(page);
  await input(page).focus(); await page.keyboard.type(hostname);
  return { oldInput: (await input(page).elementHandle())! };
};
const startCheck = async (page: Page, width: number) => {
  const count = (await reads(page)).length;
  await check(page).focus(); await page.keyboard.press(keyFor(width));
  await expect(status(page)).toHaveText(new RegExp('Checking DNS for '));
  await expect(status(page)).toHaveAttribute('role', 'status');
  await expect(status(page)).toHaveAttribute('aria-atomic', 'true');
  await expect(status(page)).toBeFocused(); await expect(status(page)).toBeInViewport();
  await expect.poll(async () => (await reads(page)).length).toBe(count + 1);
};
const edit = async (page: Page, hostname: string) => {
  await input(page).focus(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(hostname);
  await expect(input(page)).toHaveValue(hostname);
};
const expectOutcome = async (page: Page, outcome: Outcome, hostname: string) => {
  await expect(check(page)).toBeEnabled(); await expect(status(page)).toBeHidden();
  if (outcome === 'success') {
    await expect(record(page)).toContainText(hostname);
    await expect(error(page)).toHaveCount(0);
  } else {
    await expect(error(page)).toContainText(`Synthetic DNS unavailable for ${hostname}`);
    await expect(error(page)).toHaveAttribute('role', 'alert');
    await expect(record(page)).toHaveCount(0);
  }
};

const domainDraftPrompt = 'Discard the unsaved custom domain?';
const domainWorkPrompt = 'A custom domain is still being added. Leave Settings anyway?';
const domainUnload = (page: Page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event); return event.defaultPrevented;
});
const domainLeave = (page: Page) => page.evaluate(() => window.__app.setHash('#yours/assets'));
const discardDomainDraft = async (page: Page) => {
  const prompted = new Promise<string>(resolve => page.once('dialog', dialog => {
    resolve(dialog.message()); void dialog.accept();
  }));
  await page.evaluate(() => window.__app.setHash('#yours'));
  expect(await prompted).toBe(domainDraftPrompt);
};

/** Checking and adding a domain, and reading the DNS records it needs, each walked through once at a phone's size and at a desktop's: a
 *  button, field or record that one size hides, blocks or cuts off shows here. */
for (const width of [390, 1280]) {
  test(`Custom domain enrollment remains acknowledged after refresh success at ${width}px`, async ({ page }, info) => {
    const { oldInput } = await open(page, width); await startCheck(page, width);
    await release(page, 0, 'success'); await expectOutcome(page, 'success', ALPHA);
    await expect(panel(page)).toContainText('Missing. Without it'); await expect(add(page)).toBeEnabled();
    const oldAdd = (await add(page).elementHandle())!;
    await page.evaluate(hostname => window.__customDomainContinuity.expectedWrites.push({
      method: 'collection.hostname.add', args: { hostname, cert_source: 'recued_acme_custom' },
    }), ALPHA);
    await add(page).focus(); await page.keyboard.press(keyFor(width));
    await expect(status(page)).toHaveText(`Adding ${ALPHA}…`); await expect(status(page)).toBeFocused();
    await expect(input(page)).toBeDisabled(); await expect(check(page)).toBeDisabled();
    await oldAdd.evaluate(node => (node as HTMLButtonElement).click());
    await check(page).evaluate(node => (node as HTMLButtonElement).click());
    await outside(page).focus(); await page.evaluate(() => window.__customDomainContinuity.releaseWrite('success'));
    await expect(status(page)).toHaveText(`Checking DNS for ${ALPHA}…`);
    expect(await domainUnload(page)).toBe(false);
    await expect(panel(page)).toContainText(`${ALPHA} added.`); await expect(add(page)).toHaveCount(0);
    await release(page, 1, 'success'); await expectOutcome(page, 'success', ALPHA);
    expect(await domainUnload(page)).toBe(false);
    await expect(panel(page)).toContainText(`${ALPHA} added.`); await expect(add(page)).toHaveCount(0);
    await expect(outside(page)).toBeFocused(); expect(await oldInput.evaluate(node => node.isConnected)).toBe(true);
    await oldAdd.evaluate(node => (node as HTMLButtonElement).click());
    expect(await reads(page)).toEqual([ALPHA, ALPHA]);
    await page.screenshot({ path: info.outputPath('acknowledged-enrollment.png'), fullPage: true });
    await edit(page, BETA); await expect(panel(page)).not.toContainText(`${ALPHA} added.`);
    await expect(record(page)).toHaveCount(0); await expect(add(page)).toHaveCount(0);
  });
}

for (const width of [390, 1280]) {
  test(`Custom DNS styles keep apex guidance readable at ${width}px`, async ({ page }, info) => {
    await open(page, width, APEX);
    await expect(panel(page)).toHaveCSS('display', 'flex');
    await expect(check(page)).toHaveCSS('display', 'flex');
    await expect(panel(page)).toHaveCSS('flex-direction', 'column');
    await expect(panel(page)).toHaveCSS('border-top-width', '1px');
    await expect(panel(page).locator('.custom-domains-form')).toHaveCSS('flex-wrap', 'wrap');
    await expect(panel(page).locator('.custom-domains-results')).toBeHidden();
    await startCheck(page, width);
    await expect(status(page)).toHaveCSS('font-size', '13px');
    await release(page, 0, 'success'); await expectOutcome(page, 'success', APEX);
    await expect(record(page)).toHaveCSS('border-top-width', '1px');
    const family = await input(page).evaluate(node => getComputedStyle(node).fontFamily);
    for (const button of await panel(page).getByRole('button').all()) {
      await expect(button).toHaveCSS('display', 'flex');
      await expect(button).toHaveCSS('font-family', family);
    }
    const delegation = panel(page).locator('[data-recued-custom-domains-delegation]');
    await expect(delegation).toHaveCSS('border-left-width', '2px');
    await expect(record(page)).toContainText(APEX);
    await expect(delegation).toContainText('_acme-challenge.their-domain.com');
    await expect(delegation).toContainText('DNS only');
    await expect(panel(page).locator('[data-recued-custom-domains-relative]')).toHaveCount(2);
    const warning = panel(page).locator('[data-recued-custom-domains-apex]');
    await expect(warning).toContainText('ALIAS, ANAME');
    await expect(warning).toHaveCSS('border-left-width', '3px');
    expect(await warning.evaluate(node => {
      const record = document.querySelector('[data-recued-custom-domains-record]')!;
      return (node.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    })).toBe(true);
    // Long DNS values may wrap; the short field labels must remain words.
    expect(await panel(page).locator('.custom-domains-record-row > .custom-domains-record-label').evaluateAll(labels => labels.every(label => {
      const range = document.createRange(); range.selectNodeContents(label);
      return range.getClientRects().length === 1;
    }))).toBe(true);
    expect(await panel(page).evaluate(root => {
      const bounds = root.getBoundingClientRect();
      return Array.from(root.querySelectorAll('input, button, .custom-domains-record-value')).every(node => {
        const box = node.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
    })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await panel(page).locator('.custom-domains-records').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('styled-dns-instructions.png'), fullPage: true });
    // A fresh route mount must reuse the existing bundle and remain styled.
    await discardDomainDraft(page); await expect(panel(page)).toHaveCount(0);
    await page.evaluate(() => window.__app.setHash('#settings/server/hostnames'));
    await expect(panel(page)).toHaveCSS('display', 'flex');
    await expect(panel(page)).toHaveCSS('border-top-width', '1px');
    await expect(page.locator('style[data-recued-settings-route-styles]')).toHaveCount(1);
    await expect(input(page)).toHaveValue('');
  });
}

/** What a unit test cannot see, at one size each, since the form runs the same code at both. Its rules (what is checked and added, when it
 *  asks first, what each message says) belong in `src/settings/__tests__/custom-domains.test.ts`: add a test here only for something no
 *  unit test can catch. */
test('Custom domain enrollment failure preserves a retryable draft at 390px', async ({ page }) => {
  await open(page, 390); await startCheck(page, 390);
  await release(page, 0, 'success'); await expectOutcome(page, 'success', ALPHA);
  await page.evaluate(hostname => window.__customDomainContinuity.expectedWrites.push({
    method: 'collection.hostname.add', args: { hostname, cert_source: 'recued_acme_custom' },
  }), ALPHA);
  await add(page).focus(); await page.keyboard.press(keyFor(390));
  await expect(status(page)).toHaveText(`Adding ${ALPHA}…`);
  await page.evaluate(() => window.__customDomainContinuity.releaseWrite('error'));
  await expect(error(page)).toContainText('Synthetic enrollment unavailable');
  await expect(input(page)).toHaveValue(ALPHA); await expect(input(page)).toBeEnabled();
  await expect(add(page)).toBeEnabled(); await expect(panel(page)).not.toContainText(`${ALPHA} added.`);
  expect(await reads(page)).toEqual([ALPHA]);
  await edit(page, BETA); await expect(error(page)).toHaveCount(0); await expect(add(page)).toHaveCount(0);
});

const beginDomainEnrollment = async (page: Page, width: number, hostname = ALPHA) => {
  await open(page, width, hostname); await startCheck(page, width);
  await release(page, 0, 'success'); await expectOutcome(page, 'success', ALPHA);
  await page.evaluate(hostname => window.__customDomainContinuity.expectedWrites.push({
    method: 'collection.hostname.add', args: { hostname, cert_source: 'recued_acme_custom' },
  }), ALPHA);
  await add(page).focus(); await page.keyboard.press(keyFor(width));
  await expect(status(page)).toHaveText(`Adding ${ALPHA}…`); await expect(input(page)).toBeDisabled();
};

test('Custom domain navigation guards enrollment until success and retires acknowledged drafts at 1280px', async ({ page }) => {
  const raw = ' HTTPS://Alpha.EXAMPLE.test/path ';
  await beginDomainEnrollment(page, 1280, raw); expect(await domainUnload(page)).toBe(true);
  const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.type() === 'beforeunload' ? 'beforeunload' : dialog.message()); void dialog.dismiss(); });
  await domainLeave(page); await expect.poll(() => dialogs).toEqual([domainWorkPrompt]);
  await page.evaluate(() => { location.reload(); }); await expect.poll(() => dialogs).toEqual([domainWorkPrompt, 'beforeunload']);
  await page.evaluate(() => window.__customDomainContinuity.releaseWrite('success'));
  await expect(panel(page)).toContainText(`${ALPHA} added.`); await expect(status(page)).toHaveText(`Checking DNS for ${ALPHA}…`);
  await expect(input(page)).toHaveValue(raw); expect(await domainUnload(page)).toBe(false);
  await input(page).fill(`${raw} `); expect(await domainUnload(page)).toBe(true);
  await input(page).fill(raw); expect(await domainUnload(page)).toBe(false);
  await release(page, 1, 'error'); await expectOutcome(page, 'error', ALPHA);
  await expect(panel(page)).toContainText(`${ALPHA} added.`); expect(await domainUnload(page)).toBe(false);
  await input(page).fill(BETA); expect(await domainUnload(page)).toBe(true);
  await input(page).fill(raw); expect(await domainUnload(page)).toBe(false);
  await input(page).fill(''); expect(await domainUnload(page)).toBe(false);
  await domainLeave(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
  expect(await page.evaluate(() => window.__customDomainContinuity.writes)).toHaveLength(1);
});

type ClipboardMode = 'success' | 'denied';
interface DomainClipboardFixture { mode: ClipboardMode; calls: string[] }
declare global { interface Window { __domainClipboard: DomainClipboardFixture } }
const copyButton = (page: Page, index: number) => panel(page).locator('[data-recued-custom-domains-copy]').nth(index);
const copyFeedback = (page: Page, index: number) => panel(page).locator('[data-recued-custom-domains-copy-status]').nth(index);
const copyValue = (index: number) => index === 0 ? 'alice.recued.net' : '_acme-challenge.alice.recued.net';
const installClipboard = (page: Page, mode: ClipboardMode) => page.addInitScript(mode => {
  const fixture: DomainClipboardFixture = { mode, calls: [] };
  window.__domainClipboard = fixture;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText(value: string): Promise<void> {
        fixture.calls.push(value);
        return fixture.mode === 'denied' ? Promise.reject(new Error('Synthetic clipboard denial')) : Promise.resolve();
      },
    },
  });
}, mode);
const openCopy = async (page: Page, width: number, mode: ClipboardMode) => {
  await installClipboard(page, mode); await open(page, width); await startCheck(page, width);
  await release(page, 0, 'success'); await expectOutcome(page, 'success', ALPHA);
};

for (const index of [0, 1]) {
  test(`DNS copy ${index === 0 ? 'routing' : 'delegation'} handles denied at 390px`, async ({ page }, info) => {
    await openCopy(page, 390, 'denied');
    const oldInput = (await input(page).elementHandle())!;
    const button = copyButton(page, index);
    const oldButton = (await button.elementHandle())!;
    await expect(button).toHaveAttribute('aria-label', `Copy value for ${index === 0 ? '' : '_acme-challenge.'}${ALPHA}`);
    await button.focus(); await page.keyboard.press(keyFor(390));
    await expect(copyFeedback(page, index)).toHaveAttribute('role', 'status');
    await expect(copyFeedback(page, index)).toHaveAttribute('aria-atomic', 'true');
    await expect(copyFeedback(page, index)).toContainText('Copy it manually');
    expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(copyValue(index));
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe(copyValue(index));
    expect(await page.evaluate(() => window.__domainClipboard.calls)).toEqual([copyValue(index)]);
    await expect(button).toHaveAttribute('aria-disabled', 'false');
    await expect(copyFeedback(page, 1 - index)).toBeHidden();
    expect(await oldButton.evaluate(node => node.isConnected)).toBe(true);
    expect(await oldInput.evaluate(node => node.isConnected)).toBe(true);
    await page.evaluate(() => { window.__domainClipboard.mode = 'success'; });
    await button.focus(); await page.keyboard.press(keyFor(390));
    await expect(copyFeedback(page, index)).toHaveText('Value copied.'); await expect(button).toBeFocused();
    expect(await page.evaluate(() => window.__domainClipboard.calls)).toEqual([copyValue(index), copyValue(index)]);
    expect(await reads(page)).toEqual([ALPHA]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('manual-dns-copy.png'), fullPage: true });
  });
}

const emptyDomainMessage = 'Type the name you want to use.';
const expectDomainValidation = async (page: Page) => {
  await expect(error(page)).toHaveText(emptyDomainMessage); await expect(error(page)).toHaveAttribute('role','alert');
  const id = (await error(page).getAttribute('id'))!; expect(id).toMatch(/^custom-domain-validation-\d+$/);
  await expect(input(page)).toHaveAccessibleName('Domain name'); await expect(input(page)).toHaveAttribute('aria-invalid','true');
  expect((await input(page).getAttribute('aria-describedby'))!.split(/\s+/)).toContain(id);
  await expect(input(page)).toHaveAccessibleDescription(emptyDomainMessage);
  expect(await page.locator('[id]').evaluateAll((nodes,id) => nodes.filter(node => node.id===id).length,id)).toBe(1);
  return id;
};
const expectNoDomainValidation = async (page: Page) => {
  await expect(input(page)).not.toHaveAttribute('aria-invalid'); await expect(input(page)).not.toHaveAttribute('aria-describedby'); await expect(input(page)).toHaveAccessibleDescription('');
};

test('Domain validation associations retire on route teardown and use a fresh identity on return at 390px',async ({page}) => {
  const {oldInput}=await open(page,390); await input(page).fill(''); await input(page).press('Enter'); const id=await expectDomainValidation(page);
  await domainLeave(page); await expect(panel(page)).toHaveCount(0);
  expect(await oldInput.evaluate(node => [node.isConnected,node.getAttribute('aria-invalid'),node.getAttribute('aria-describedby')])).toEqual([false,null,null]);
  await page.evaluate(() => window.__app.setHash('#settings/server/hostnames')); await expect(input(page)).toBeVisible(); await expectNoDomainValidation(page); await input(page).press('Enter');
  expect(await expectDomainValidation(page)).not.toBe(id); expect(await reads(page)).toEqual([]);
});
