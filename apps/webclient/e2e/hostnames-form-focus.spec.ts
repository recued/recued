import { expect, test, type Page } from '@playwright/test';
import { HARNESS_URL } from './helpers/full-app.js';

type Mode = 'add' | 'update';
type FormMode = Mode | 'verify';
type Outcome = 'success' | 'error';
type BackgroundRead = { kind: 'addresses'; outcome: Outcome };
type VerificationOutcome = Outcome | 'unverified';
type Call = { method: string; args: unknown };
type Reply = { result?: unknown; error?: { code: string; message: string } };
interface HostnamesFocusFixture {
  mutations: Call[];
  expectedMutations: Call[];
  probes: unknown[];
  expectedProbes: number;
  detailReads: string[];
  expectedDetailReads: string[];
  statusReads: string[];
  release(outcome: VerificationOutcome): void;
  releaseProbe(outcome: Outcome): void;
}
declare global { interface Window { __hostnamesFocus: HostnamesFocusFixture } }
const hostname = 'fixture.example.test';
const secondHostname = 'second.example.test';
const draftName = 'new.example.test';
const draftProof = 'synthetic-proof-draft';
const panel = (page: Page) => page.locator('[data-recued-hostnames-panel]');
const form = (page: Page, mode: FormMode) => panel(page).locator(`[data-recued-hostnames-${mode}-form]`);
const field = (page: Page, mode: FormMode, name: string) => form(page, mode).locator(`[data-recued-hostnames-${mode}-field="${name}"]`);
const port = (page: Page, mode: Mode, value: number) => field(page, mode, `listener_port_${value}`);
const options = (page: Page, mode: Mode, name: string) =>
  field(page, mode, name).locator('option').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value));
const tabKey = (browserName: string, backwards = false) =>
  `${browserName === 'webkit' ? 'Alt+' : ''}${backwards ? 'Shift+' : ''}Tab`;
let errors: string[] = [];
let externalRequests: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = []; externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin === new URL(HARNESS_URL).origin) return route.continue();
    externalRequests.push(route.request().url());
    return route.abort();
  });
});
test.afterEach(async ({ page }) => {
  expect(errors).toEqual([]);
  expect(externalRequests).toEqual([]);
  const receipt = await page.evaluate(() => ({
    actual: window.__hostnamesFocus.mutations, expected: window.__hostnamesFocus.expectedMutations,
    probes: window.__hostnamesFocus.probes.length, expectedProbes: window.__hostnamesFocus.expectedProbes,
    detailReads: window.__hostnamesFocus.detailReads, expectedDetailReads: window.__hostnamesFocus.expectedDetailReads,
  }));
  expect(receipt.actual).toEqual(receipt.expected);
  expect(receipt.probes).toBe(receipt.expectedProbes);
  expect(receipt.detailReads).toEqual(receipt.expectedDetailReads);
});

const heldStatus = 'collection.hostname.addressUses';
const open = async (page: Page, width: number, mode: Mode, opts: { draft?: boolean; write?: boolean; probe?: boolean; verify?: boolean; uploaded?: boolean; secondRow?: boolean; background?: BackgroundRead } = {}) => {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(({ hostname, secondHostname, mode, write, probe, verify, uploaded, secondRow, background, heldMethod }) => {
    let pending: { method: string; args: Record<string, unknown>; resolve(reply: Reply): void } | null = null;
    let pendingProbe: ((response: Response) => void) | null = null;
    const row = {
      hostname_id: 'fixture-host', hostname, cert_source: uploaded ? 'byo_uploaded' : 'byo_external', verification_method: uploaded ? 'cert_proof' : 'dns_txt',
      ownership_status: 'verified', listener_ports: [443], ddns_managed: false,
      enabled: true, tls_topology: 'server_terminated',
    };
    const rows = secondRow ? [row, { ...row, hostname_id: 'second-host', hostname: secondHostname }] : [row];
    const fixture: HostnamesFocusFixture = {
      mutations: [], expectedMutations: [], probes: [], expectedProbes: 0,
      detailReads: [], expectedDetailReads: [], statusReads: [],
      release(outcome) {
        if (!pending) throw new Error('No pending hostname write');
        const item = pending; pending = null;
        item.resolve(outcome === 'error'
          ? { error: { code: 'UNAVAILABLE', message: 'Synthetic hostname write unavailable' } }
          : item.method === 'collection.hostname.verifyOwnership'
            ? { result: { ok: true, hostname: item.args.hostname, method: item.args.method, status: outcome === 'unverified' ? 'failed' : 'verified',
                projection: { ...row, hostname: item.args.hostname, verification_method: item.args.method, ownership_status: outcome === 'unverified' ? 'failed' : 'verified' } } }
            : { result: { hostname: { ...row, ...item.args } } });
      },
      releaseProbe(outcome) {
        if (!pendingProbe) throw new Error('No pending synthetic hostname probe');
        const resolve = pendingProbe; pendingProbe = null;
        resolve(new Response(JSON.stringify(outcome === 'error'
          ? { error: { message: 'Synthetic probe unavailable' } }
          : { data: { account_id: 'fixture-account', hostname, detected_public_ip: '203.0.113.5',
            resolved_ips: ['203.0.113.5'], results: uploaded ? [{ kind: 'tls_handshake', status: 'pass', payload: {
              kind: 'tls_handshake', cert_valid: true, cert_matches_hostname: true, cert_expires_at: null, cert_issuer: null,
            } }] : [], probed_at: 1_700_000_000_000, observed_token_hash: 'synthetic-observed-proof' } }),
        { status: outcome === 'error' ? 503 : 200, headers: { 'Content-Type': 'application/json' } }));
      },
    };
    if (probe) {
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url === 'https://probe.recued.com/v1/diagnostics/probe' && init?.method === 'POST') {
          fixture.probes.push(JSON.parse(String(init.body)));
          return new Promise<Response>(resolve => { pendingProbe = resolve; });
        }
        return originalFetch(input, init);
      };
    }
    Object.assign(window, {
      __hostnamesFocus: fixture,
      __connectionsFixture: async (method: string, args: unknown) => {
        if (background && method === heldMethod) {
          fixture.statusReads.push(method);
          if (background.outcome === 'error') return { error: { code: 'UNAVAILABLE', message: 'Synthetic background status unavailable' } };
          return { result: {
            uses: [{ use: 'reception', source: 'owner', hostname, base_url: `https://${hostname}` }],
            choices: [{ hostname, base_url: `https://${hostname}` }],
            links_now: { app: `https://${hostname}`, answers: `https://${hostname}` }, registered_webhooks: 0,
          } };
        }
        if (['collection.hostname.add', 'collection.hostname.update', 'collection.hostname.remove',
          'collection.hostname.verifyOwnership', 'collection.hostname.setAddressUse', 'ddns.setEnabled'].includes(method)) {
          fixture.mutations.push({ method, args });
          if (((write && method === `collection.hostname.${mode}`) || ((probe || verify) && method === 'collection.hostname.verifyOwnership')) && pending === null) {
            return new Promise<Reply>(resolve => { pending = { method, args: args as Record<string, unknown>, resolve }; });
          }
          return { error: { code: 'FORBIDDEN', message: 'Unexpected mutation in local focus fixture.' } };
        }
        if (method === 'collection.hostname.list') return { result: { hostnames: rows } };
        if (method === 'collection.hostname.get') {
          const name = (args as { hostname: string }).hostname; fixture.detailReads.push(name);
          return { result: { hostname: rows.find(item => item.hostname === name) ?? null } };
        }
        if (method === 'collection.hostname.addressUses' || method === 'pro_convenience.status') {
          return { error: { code: 'unknown_method', message: 'Optional read not present in fixture.' } };
        }
        if (method === 'network.local_urls') return { result: { urls: [] } };
        if (method === 'ddns.status') return { result: { enabled: false } };
        return undefined;
      },
    });
  }, { hostname, secondHostname, mode, write: opts.write === true, probe: opts.probe === true, verify: opts.verify === true,
    uploaded: opts.uploaded === true, secondRow: opts.secondRow === true,
    background: opts.background, heldMethod: opts.background ? heldStatus : null });
  const hold = opts.background ? `&hold_rpc=${heldStatus}` : '';
  await page.goto(`${HARNESS_URL}?settle_reads=1&notifications=ready&yours=demo${hold}#settings/server/hostnames`);
  await page.waitForFunction(() => window.__app?.ready === true);
  await expect(panel(page).locator(`[data-recued-hostnames-row="${hostname}"]`)).toBeVisible();
  await (mode === 'add' ? panel(page).locator('[data-recued-hostnames-add-open]')
    : panel(page).locator(`[data-recued-hostnames-row="${hostname}"] [data-recued-hostnames-update-open]`)).click();
  await expect(form(page, mode)).toBeVisible();
  if (opts.draft !== false) {
    if (mode === 'add') await field(page, mode, 'hostname').fill(draftName);
    await field(page, mode, 'verification_token_hash').fill(draftProof);
  }
};
const expectDraft = async (page: Page, mode: Mode, proof = draftProof) => {
  if (mode === 'add') await expect(field(page, mode, 'hostname')).toHaveValue(draftName);
  await expect(field(page, mode, 'verification_token_hash')).toHaveValue(proof);
  await expect(field(page, mode, 'enabled')).toBeChecked();
};
const expectPorts = async (page: Page, mode: Mode, selected: number[]) => {
  await expect(form(page, mode).locator('[data-recued-hostnames-ports] input')).toHaveCount(4);
  for (const value of [443, 8446, 8447, 8448]) {
    await expect(port(page, mode, value)).toBeChecked({ checked: selected.includes(value) });
  }
};

const draftPrompt = 'Discard the unsaved hostname changes?';
const workPrompt = 'A hostname change is still in progress. Leave Settings anyway?';
const leave = (page: Page) => page.evaluate(() => window.__app.setHash('#yours/assets'));
const unload = (page: Page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event); return event.defaultPrevented;
});
const selection = (page: Page, mode: Mode) => field(page, mode, 'verification_token_hash').evaluate(node => {
  const input = node as HTMLInputElement;
  return [input.selectionStart, input.selectionEnd, input.selectionDirection];
});
const expectWrite = async (page: Page, mode: Mode) => {
  await page.evaluate(({ mode, hostname, draftName, draftProof }) => window.__hostnamesFocus.expectedMutations.push({
    method: `collection.hostname.${mode}`,
    args: mode === 'add'
      ? { hostname: draftName, cert_source: 'byo_external', verification_method: 'dns_txt', verification_token_hash: draftProof, listener_ports: [443], enabled: true }
      : { hostname, verification_method: 'dns_txt', verification_token_hash: draftProof },
  }), { mode, hostname, draftName, draftProof });
};
const startWrite = async (page: Page, width: number, mode: Mode) => {
  await expectWrite(page, mode);
  const submit = form(page, mode).locator(`[data-recued-hostnames-${mode}-submit]`);
  await submit.focus(); await page.keyboard.press(width === 390 ? 'Space' : 'Enter');
  await expect(submit).toBeDisabled();
  expect(await page.evaluate(() => window.__hostnamesFocus.mutations)).toEqual(await page.evaluate(() => window.__hostnamesFocus.expectedMutations));
};

const verificationProof = (page: Page) => field(page, 'verify', 'observed_token_hash');
const verificationSelection = (page: Page) => verificationProof(page).evaluate(node => {
  const input = node as HTMLInputElement;
  return [input.selectionStart, input.selectionEnd, input.selectionDirection];
});
const openVerification = async (page: Page, width: number, opts: { uploaded?: boolean; verify?: boolean; probe?: boolean; secondRow?: boolean; background?: BackgroundRead } = {}) => {
  await open(page, width, 'update', { ...opts, draft: false });
  await form(page, 'update').locator('[data-recued-hostnames-update-cancel]').click();
  await panel(page).locator(`[data-recued-hostnames-row="${hostname}"] [data-recued-hostnames-verify-open]`).click();
  await expect(form(page, 'verify')).toBeVisible();
};
const manualProof = `  ${draftProof}  `;
const beginManualVerification = async (page: Page, width: number) => {
  await openVerification(page, width, { verify: true });
  await field(page, 'verify', 'method').selectOption('http_token');
  await verificationProof(page).fill(manualProof);
  await page.evaluate(({ hostname, draftProof }) => window.__hostnamesFocus.expectedMutations.push({
    method: 'collection.hostname.verifyOwnership', args: { hostname, method: 'http_token', observed_token_hash: draftProof },
  }), { hostname, draftProof });
  await form(page, 'verify').locator('[data-recued-hostnames-verify-submit]').focus();
  await page.keyboard.press(width === 390 ? 'Space' : 'Enter');
  await expect(form(page, 'verify').locator('[data-recued-hostnames-verify-submit]')).toBeDisabled();
  expect(await page.evaluate(() => window.__hostnamesFocus.mutations)).toEqual(await page.evaluate(() => window.__hostnamesFocus.expectedMutations));
};

type EditorTarget = FormMode | 'detail' | 'remove';
const editorAction = (page: Page, target: EditorTarget, name = hostname) => target === 'add'
  ? panel(page).locator('[data-recued-hostnames-add-open]')
  : panel(page).locator(`[data-recued-hostnames-row="${name}"] [data-recued-hostnames-${target}-open]`);
const editorProof = (page: Page, mode: FormMode) => mode === 'verify' ? verificationProof(page) : field(page, mode, 'verification_token_hash');
const editorSelection = (page: Page, mode: FormMode) => mode === 'verify' ? verificationSelection(page) : selection(page, mode);
const openEditor = async (page: Page, width: number, mode: FormMode, opts: { secondRow?: boolean; background?: BackgroundRead } = {}) => {
  if (mode === 'verify') await openVerification(page, width, opts);
  else await open(page, width, mode, { ...opts, draft: false });
};
const activateEditor = async (page: Page, width: number, target: EditorTarget, name = hostname) => {
  await editorAction(page, target, name).focus(); await page.keyboard.press(width === 390 ? 'Space' : 'Enter');
};
const expectEditor = async (page: Page, target: EditorTarget, name = hostname) => {
  if (target === 'detail') await expect(panel(page).locator(`[data-recued-hostnames-detail="${name}"]`)).toBeVisible();
  else if (target === 'remove') await expect(panel(page).locator(`[data-recued-hostnames-remove-confirm-panel="${name}"]`)).toBeVisible();
  else await expect(form(page, target)).toBeVisible();
};
const expectDetailRead = (page: Page, name = hostname) => page.evaluate(name => window.__hostnamesFocus.expectedDetailReads.push(name), name);
const feedbackError = (page: Page, mode: FormMode) => form(page, mode).locator('[data-recued-hostnames-error]:not([data-recued-hostnames-kept-warning])');
const releaseBackground = async (page: Page) => {
  // Hold completed transport replies rather than blocking the fixture handler:
  // several Settings consumers read the same optional status independently.
  const released = await page.evaluate(method => window.__app.releaseRpcResponses!(method), heldStatus);
  expect(released).toBeGreaterThan(0);
  expect(released).toBe(await page.evaluate(() => window.__hostnamesFocus.statusReads.length));
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
};
const expectEditorSwitchesLocked = async (page: Page, locked: boolean) => {
  for (const action of ['add', 'detail', 'update', 'verify', 'remove']) {
    const buttons = panel(page).locator(`[data-recued-hostnames-${action}-open]`);
    expect(await buttons.count()).toBeGreaterThan(0);
    for (const button of await buttons.all()) {
      if (locked) await expect(button).toBeDisabled(); else await expect(button).toBeEnabled();
    }
  }
};
const beginProbe = async (page: Page, width: number) => {
  await open(page, width, 'update', { draft: false, probe: true });
  await form(page, 'update').locator('[data-recued-hostnames-update-cancel]').click();
  await panel(page).locator('[data-recued-hostnames-verify-open]').click();
  await page.evaluate(() => { window.__hostnamesFocus.expectedProbes = 1; });
  await panel(page).locator('[data-recued-hostnames-verify-submit]').click();
  await expect.poll(() => page.evaluate(() => window.__hostnamesFocus.probes.length)).toBe(1);
  await expect(panel(page).locator('[data-recued-hostnames-verify-auto-probe-status]')).toHaveText('Checking from the outside…');
};
const prepareInvalid = async (page: Page, mode: Mode, target: string) => {
  if (mode === 'add') await field(page, mode, 'hostname').fill(target === 'hostname' ? '  ' : `  ${draftName}  `);
  else await field(page, mode, 'method').selectOption('http_token');
  await editorProof(page, mode).fill(target === 'verification_token_hash' ? '  ' : manualProof);
  if (target === 'listener_port_443') await port(page, mode, 443).uncheck();
};
const submitInvalidNative = async (page: Page, width: number, mode: Mode) => {
  await form(page, mode).locator(`[data-recued-hostnames-${mode}-submit]`).focus();
  await page.keyboard.press(width === 390 ? 'Space' : 'Enter');
};
const expectValidationAssociation = async (page: Page, mode: Mode, target = 'verification_token_hash') => {
  const input = field(page, mode, target); const message = feedbackError(page, mode); const text = (await message.textContent())!;
  await expect(input).toHaveAttribute('aria-invalid', 'true'); const id = await message.getAttribute('id'); expect(id).toBeTruthy();
  await expect(input).toHaveAttribute('aria-describedby', id!); await expect(input).toHaveAccessibleDescription(text);
  expect(await page.locator('[id]').evaluateAll((nodes, id) => nodes.filter(node => node.id === id).length, id)).toBe(1);
  await expect(form(page, mode).locator('[aria-invalid="true"]')).toHaveCount(1);
  return { input, message, id, text };
};

/** Each form walked through once, at a phone's size and at a desktop's: a button or field that one size hides or blocks shows here. */
for (const width of [390, 1280]) {
  test(`Hostnames validation audit advances through Add errors before one trimmed write at ${width}px`, async ({ page }) => {
    await open(page, width, 'add', { draft: false, write: true });
    await field(page, 'add', 'hostname').fill('  '); await editorProof(page, 'add').fill('  '); await port(page, 'add', 443).uncheck();
    for (const { target, message, raw } of [
      { target: 'hostname', message: 'You need to give a name.', raw: `  ${draftName}  ` },
      { target: 'verification_token_hash', message: 'Proof code is required for HTTP token and DNS TXT proofs.', raw: manualProof },
      { target: 'listener_port_443', message: 'Pick at least one port.', raw: '' },
    ]) {
      await submitInvalidNative(page, width, 'add'); await expect(feedbackError(page, 'add')).toHaveText(message);
      const invalid = field(page, 'add', target); await expect(invalid).toBeFocused(); await expect(invalid).toBeInViewport();
      if (target === 'listener_port_443') await page.keyboard.press('Space');
      else { await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(raw); }
      await expect(feedbackError(page, 'add')).toHaveCount(0);
    }
    await expect(field(page, 'add', 'hostname')).toHaveValue(`  ${draftName}  `); await expect(editorProof(page, 'add')).toHaveValue(manualProof);
    await startWrite(page, width, 'add');
    await page.evaluate(() => { const other = document.createElement('button'); other.id = 'validation-audit-outside'; other.textContent = 'Other action'; document.body.appendChild(other); other.focus(); window.__hostnamesFocus.release('error'); });
    await expect(feedbackError(page, 'add')).toContainText('Synthetic hostname write unavailable'); await expect(page.locator('#validation-audit-outside')).toBeFocused();
    await expect(field(page, 'add', 'hostname')).toHaveValue(`  ${draftName}  `); await expect(editorProof(page, 'add')).toHaveValue(manualProof); expect(await unload(page)).toBe(true);
  });

  test(`Hostnames validation audit corrects an uploaded Edit proof before one native write at ${width}px`, async ({ page }) => {
    await open(page, width, 'update', { draft: false, write: true, uploaded: true });
    await field(page, 'update', 'method').selectOption('dns_txt'); await editorProof(page, 'update').fill('  ');
    await submitInvalidNative(page, width, 'update'); await expect(feedbackError(page, 'update')).toHaveText('Proof code is required when changing to HTTP token or DNS TXT proof.');
    const proof = editorProof(page, 'update'); await expect(proof).toBeFocused(); await expect(proof).toBeInViewport();
    const button = (await form(page, 'update').locator('[data-recued-hostnames-update-submit]').elementHandle())!;
    await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(manualProof); await expect(feedbackError(page, 'update')).toHaveCount(0);
    expect(await button.evaluate(node => node.isConnected)).toBe(true); await startWrite(page, width, 'update');
    await page.evaluate(() => { const other = document.createElement('button'); other.id = 'validation-audit-outside'; other.textContent = 'Other action'; document.body.appendChild(other); other.focus(); window.__hostnamesFocus.release('error'); });
    await expect(feedbackError(page, 'update')).toContainText('Synthetic hostname write unavailable'); await expect(page.locator('#validation-audit-outside')).toBeFocused();
    await expect(proof).toHaveValue(manualProof); expect(await unload(page)).toBe(true);
  });

  test(`Hostnames audit guards automatic verification through probe success at ${width}px`, async ({ page }) => {
    await beginProbe(page, width); expect(await unload(page)).toBe(true);
    const verify = panel(page).locator('[data-recued-hostnames-verify-form]');
    for (const control of await verify.locator('input, select').all()) await expect(control).toBeDisabled();
    await expectEditorSwitchesLocked(page, true);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leave(page); await expect.poll(() => dialogs).toEqual([workPrompt]);
    await page.evaluate(hostname => window.__hostnamesFocus.expectedMutations.push({
      method: 'collection.hostname.verifyOwnership', args: { hostname, method: 'dns_txt', observed_token_hash: 'synthetic-observed-proof' },
    }), hostname);
    await page.evaluate(() => window.__hostnamesFocus.releaseProbe('success'));
    await expect.poll(() => page.evaluate(() => window.__hostnamesFocus.mutations.length)).toBe(1);
    expect(await unload(page)).toBe(true); await leave(page); await expect.poll(() => dialogs).toEqual([workPrompt, workPrompt]);
    await page.evaluate(() => window.__hostnamesFocus.release('success'));
    await expect(verify).toContainText('You own it. Checked.');
    expect(await unload(page)).toBe(false); await expectEditorSwitchesLocked(page, false);
    await leave(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
  });
}

/** What a unit test cannot see, at one size each, since the form runs the same code at both. Its rules (what is saved, when it asks
 *  first, what each message says) belong in `src/settings/__tests__/hostnames.test.ts`: add a test here only for something no unit
 *  test can catch. */
for (const { mode, width } of [{ mode: 'add', width: 390 }, { mode: 'update', width: 1280 }] as const) {
  test(`Hostnames ${mode} certificate choices keep focus while updating compatible fields at ${width}px`, async ({ page, browserName }) => {
    await open(page, width, mode);
    const source = field(page, mode, 'cert_source');
    expect(await options(page, mode, 'cert_source')).toEqual(['byo_external', 'byo_uploaded', 'recued_acme']);
    await source.focus();
    // Controlled selection drives the browser's change handler. Native
    // keyboard traversal and checkbox activation are checked separately.
    await source.selectOption('byo_uploaded');
    await expect(source).toBeFocused();
    await expect(field(page, mode, 'method')).toHaveValue('cert_proof');
    expect(await options(page, mode, 'method')).toEqual(['cert_proof', 'dns_txt', 'http_token']);
    await expect(field(page, mode, 'verification_token_hash')).toHaveCount(0);
    await page.keyboard.press(tabKey(browserName));
    await expect(field(page, mode, 'method')).toBeFocused();

    await source.focus();
    await source.selectOption('byo_external');
    await expect(source).toBeFocused();
    expect(await options(page, mode, 'method')).toEqual(['dns_txt', 'http_token']);
    await expectDraft(page, mode);
    await source.selectOption('recued_acme');
    await expect(source).toBeFocused();
    await expect(field(page, mode, 'method')).toHaveCount(0);
    await expect(field(page, mode, 'verification_token_hash')).toHaveCount(0);
    await page.keyboard.press(tabKey(browserName));
    await expect(port(page, mode, 443)).toBeFocused();
    await source.focus();
    await source.selectOption('byo_external');
    await expect(source).toBeFocused();
    // ACME deliberately clears the old proof code.
    await expectDraft(page, mode, '');
    await expectPorts(page, mode, [443]);
  });

  test(`Hostnames navigation leaves restored ${mode} fields and canceled forms clean at ${width}px`, async ({ page }) => {
    await open(page, width, mode, { draft: false }); expect(await unload(page)).toBe(false);
    await form(page, mode).locator(`[data-recued-hostnames-${mode}-submit]`).click();
    await expect(form(page, mode).getByRole('alert')).toHaveText(mode === 'add' ? 'You need to give a name.' : 'No changes to save.');
    expect(await unload(page)).toBe(false);
    for (const name of mode === 'add' ? ['hostname', 'verification_token_hash'] : ['verification_token_hash']) {
      await field(page, mode, name).fill(' '); expect(await unload(page)).toBe(true);
      await field(page, mode, name).fill(''); expect(await unload(page)).toBe(false);
    }
    await field(page, mode, 'cert_source').selectOption('byo_uploaded'); expect(await unload(page)).toBe(true);
    await field(page, mode, 'cert_source').selectOption('byo_external'); expect(await unload(page)).toBe(false);
    await field(page, mode, 'method').selectOption('http_token'); expect(await unload(page)).toBe(true);
    await field(page, mode, 'method').selectOption('dns_txt'); expect(await unload(page)).toBe(false);
    for (const value of [443, 8447]) {
      await port(page, mode, value).click(); expect(await unload(page)).toBe(true);
      await port(page, mode, value).click(); expect(await unload(page)).toBe(false);
    }
    await field(page, mode, 'enabled').uncheck(); expect(await unload(page)).toBe(true);
    await field(page, mode, 'enabled').check(); expect(await unload(page)).toBe(false);
    await field(page, mode, 'verification_token_hash').fill(draftProof); expect(await unload(page)).toBe(true);
    await form(page, mode).locator(`[data-recued-hostnames-${mode}-cancel]`).click();
    await expect(form(page, mode)).toHaveCount(0); expect(await unload(page)).toBe(false);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leave(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([]);
  });
}

for (const { mode, outcome, width } of [{ mode: 'add', outcome: 'success', width: 390 }, { mode: 'update', outcome: 'error', width: 1280 }] as const) {
  test(`Hostnames audit locks the submitted ${mode} editor through ${outcome} at ${width}px`, async ({ page }) => {
    await open(page, width, mode, { write: true });
    const oldProof = (await field(page, mode, 'verification_token_hash').elementHandle())!;
    const oldActions = await panel(page).locator('[data-recued-hostnames-add-open], [data-recued-hostnames-detail-open], [data-recued-hostnames-update-open], [data-recued-hostnames-verify-open], [data-recued-hostnames-remove-open]').elementHandles();
    await startWrite(page, width, mode);
    const controls = await form(page, mode).locator('input, select').all(); expect(controls.length).toBeGreaterThanOrEqual(8);
    for (const control of controls) await expect(control).toBeDisabled();
    await expectEditorSwitchesLocked(page, true);
    await oldProof.evaluate(node => { const input = node as HTMLInputElement; input.value = 'newer-unsubmitted-proof'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    for (const action of oldActions) await action.evaluate(node => (node as HTMLButtonElement).click());
    await expectDraft(page, mode); expect(await unload(page)).toBe(true);
    await page.evaluate(outcome => window.__hostnamesFocus.release(outcome), outcome);
    if (outcome === 'success') {
      await expect(form(page, mode)).toHaveCount(0); expect(await unload(page)).toBe(false);
      await expectEditorSwitchesLocked(page, false);
    } else {
      await expect(form(page, mode).getByRole('alert')).toContainText('Synthetic hostname write unavailable');
      await expectDraft(page, mode); expect(await unload(page)).toBe(true);
      for (const control of await form(page, mode).locator('input, select').all()) await expect(control).toBeEnabled();
      await expect(panel(page).locator('[data-recued-hostnames-update-open]')).toBeEnabled();
      await field(page, mode, 'verification_token_hash').fill('recovered-proof');
      await expect(field(page, mode, 'verification_token_hash')).toHaveValue('recovered-proof');
    }
    expect(await page.evaluate(() => window.__hostnamesFocus.mutations)).toHaveLength(1);
  });
}

for (const { mode, target, width } of [{ mode: 'verify', target: 'detail', width: 390 }, { mode: 'add', target: 'remove', width: 1280 }] as const) {
  test(`Hostnames editor switches preserve ${mode} editing when ${target} is declined and discard only on acceptance at ${width}px`, async ({ page }) => {
    await openEditor(page, width, mode); const proof = editorProof(page, mode); await proof.focus(); await page.keyboard.type(manualProof);
    await page.keyboard.press('ControlOrMeta+z'); const undone = await proof.inputValue(); expect(undone).not.toBe(manualProof);
    await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(proof).toHaveValue(manualProof);
    await proof.evaluate(node => (node as HTMLInputElement).setSelectionRange(2, 6, 'backward'));
    const original = (await proof.elementHandle())!; const dialogs: string[] = []; let accept = false;
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void (accept ? dialog.accept() : dialog.dismiss()); });
    await activateEditor(page, width, target); await expect.poll(() => dialogs).toEqual([draftPrompt]);
    await expect(form(page, mode)).toBeVisible(); await expect(proof).toHaveValue(manualProof);
    expect(await original.evaluate(node => node.isConnected)).toBe(true); expect(await editorSelection(page, mode)).toEqual([2, 6, 'backward']);
    await expect(editorAction(page, target)).toBeFocused(); expect(await unload(page)).toBe(true);
    expect(await page.evaluate(() => window.__hostnamesFocus.detailReads)).toEqual([]);
    await proof.focus(); await page.keyboard.press('ControlOrMeta+z'); await expect(proof).toHaveValue(undone);
    await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(proof).toHaveValue(manualProof);
    accept = true; if (target === 'detail') await expectDetailRead(page);
    await activateEditor(page, width, target); await expectEditor(page, target);
    expect(dialogs).toEqual([draftPrompt, draftPrompt]); expect(await original.evaluate(node => node.isConnected)).toBe(false);
    expect(await unload(page)).toBe(false); await editorAction(page, mode).click();
    await expect(editorProof(page, mode)).toHaveValue(''); expect(await unload(page)).toBe(false);
    expect(dialogs).toHaveLength(2);
  });
}

{
  const width = 390;
  test(`Hostnames background status retires the previous warning host on a row switch at ${width}px`, async ({ page }) => {
    await openEditor(page, width, 'update', { secondRow: true, background: { kind: 'addresses', outcome: 'success' } });
    const retired = (await form(page, 'update').elementHandle())!;
    await activateEditor(page, width, 'update', secondHostname);
    const proof = editorProof(page, 'update'); await proof.focus(); await page.keyboard.type(manualProof);
    const original = (await proof.elementHandle())!; await releaseBackground(page);
    expect(await original.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
    await expect(form(page, 'update')).toHaveAttribute('data-recued-hostnames-update-form', secondHostname);
    await expect(form(page, 'update').locator('[data-recued-hostnames-kept-warning]')).toHaveCount(0);
    await expect(panel(page).locator('[data-recued-hostnames-address-status="reception"]')).toContainText(hostname);
    expect(await retired.evaluate(node => node.isConnected || node.querySelector('[data-recued-hostnames-kept-warning]') !== null)).toBe(false);
    await page.keyboard.press('ControlOrMeta+z'); await expect(proof).not.toHaveValue(manualProof);
    await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(proof).toHaveValue(manualProof);
  });

  test(`Hostnames validation audit focuses Add ports for recued_acme without a hidden proof at ${width}px`, async ({ page }) => {
    await openEditor(page, width, 'add'); await field(page, 'add', 'hostname').fill(`  ${draftName}  `);
    await field(page, 'add', 'cert_source').selectOption('recued_acme'); await expect(editorProof(page, 'add')).toHaveCount(0); await port(page, 'add', 443).uncheck();
    await submitInvalidNative(page, width, 'add'); await expect(feedbackError(page, 'add')).toHaveText('Pick at least one port.');
    await expect(port(page, 'add', 443)).toBeFocused(); await expect(port(page, 'add', 443)).toBeInViewport();
    await page.keyboard.press('Space'); await expect(port(page, 'add', 443)).toBeChecked(); await expect(port(page, 'add', 443)).toBeFocused();
    await expect(feedbackError(page, 'add')).toHaveCount(0); await expect(field(page, 'add', 'cert_source')).toHaveValue('recued_acme'); expect(await unload(page)).toBe(true);
  });

  test(`Hostnames validation association audit retires update proof descriptions after a certificate-source change at ${width}px`, async ({ page }) => {
    await openEditor(page, width, 'update'); await prepareInvalid(page, 'update', 'verification_token_hash'); await submitInvalidNative(page, width, 'update');
    const { input, id } = await expectValidationAssociation(page, 'update'); const retired = (await input.elementHandle())!;
    const source = field(page, 'update', 'cert_source'); await source.focus(); await source.selectOption('recued_acme'); await expect(source).toBeFocused();
    await expect(editorProof(page, 'update')).toHaveCount(0); await expect(feedbackError(page, 'update')).toHaveCount(0); await expect(form(page, 'update').locator('[aria-invalid]')).toHaveCount(0);
    expect(await retired.evaluate(node => ({ invalid: node.getAttribute('aria-invalid'), describedby: node.getAttribute('aria-describedby'), connected: node.isConnected }))).toEqual({ invalid: null, describedby: null, connected: false });
    expect(await page.locator('[id]').evaluateAll((nodes, id) => nodes.filter(node => node.id === id).length, id)).toBe(0); expect(await unload(page)).toBe(true);
  });

  test(`Hostnames editor switches keep repeated add opens and restored drafts clean at ${width}px`, async ({ page }) => {
    await openEditor(page, width, 'add'); const proof = editorProof(page, 'add'); await proof.fill(manualProof);
    await proof.evaluate(node => (node as HTMLInputElement).setSelectionRange(1, 5, 'backward'));
    const original = (await proof.elementHandle())!; const dialogs: string[] = [];
    page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await expect(editorAction(page, 'add')).toBeDisabled();
    await expect(proof).toHaveValue(manualProof); expect(await original.evaluate(node => node.isConnected)).toBe(true);
    expect(await editorSelection(page, 'add')).toEqual([1, 5, 'backward']); expect(await unload(page)).toBe(true);
    await proof.fill(''); expect(await unload(page)).toBe(false);
    await activateEditor(page, width, 'update'); await expectEditor(page, 'update');
    expect(dialogs).toEqual([]); expect(await unload(page)).toBe(false);
  });
}

{
  const width = 1280;
  test(`Hostnames background status preserves native update editing after addresses error at ${width}px`, async ({ page }) => {
    await openEditor(page, width, 'update', { background: { kind: 'addresses', outcome: 'error' } });
    const proof = editorProof(page, 'update'); await proof.focus(); await page.keyboard.type(manualProof);
    await page.keyboard.press('ControlOrMeta+z'); const undone = await proof.inputValue(); expect(undone).not.toBe(manualProof);
    await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(proof).toHaveValue(manualProof);
    await proof.evaluate(node => (node as HTMLInputElement).setSelectionRange(2, 6, 'backward'));
    const original = (await proof.elementHandle())!;
    await releaseBackground(page);
    expect(await original.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true);
    await expect(proof).toBeFocused(); await expect(proof).toHaveValue(manualProof);
    expect(await editorSelection(page, 'update')).toEqual([2, 6, 'backward']);
    await expect(panel(page).locator('[data-recued-hostnames-addresses]')).toBeVisible();
    await expect(panel(page).locator('[data-recued-hostnames-address-error]')).toHaveCount(1);
    await expect(form(page, 'update').locator('[data-recued-hostnames-kept-warning]')).toHaveCount(0);
    expect(await unload(page)).toBe(true);
    await page.keyboard.press('ControlOrMeta+z'); await expect(proof).toHaveValue(undone);
    await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(proof).toHaveValue(manualProof);
    const method = field(page, 'update', 'method');
    await method.focus(); await method.selectOption('http_token'); await expect(method).toBeFocused();
    await expect(method).toHaveValue('http_token'); await expect(editorProof(page, 'update')).toHaveValue(manualProof);
    await expect(form(page, 'update').locator('[data-recued-hostnames-update-submit]')).toBeEnabled();
  });

  test(`Hostnames feedback refreshes certificate ownership through probe and write success at ${width}px`, async ({ page }) => {
    await openVerification(page, width, { uploaded: true, probe: true });
    await page.evaluate(hostname => { window.__hostnamesFocus.expectedProbes = 1; window.__hostnamesFocus.expectedMutations.push({
      method: 'collection.hostname.verifyOwnership', args: { hostname, method: 'cert_proof', cert_matches_hostname: true },
    }); }, hostname);
    await form(page, 'verify').locator('[data-recued-hostnames-verify-submit]').click();
    const retired = (await field(page, 'verify', 'cert_matches_hostname').elementHandle())!;
    await page.evaluate(() => window.__hostnamesFocus.releaseProbe('success'));
    await expect.poll(() => page.evaluate(() => window.__hostnamesFocus.mutations.length)).toBe(1);
    await expect(field(page, 'verify', 'cert_matches_hostname')).toBeChecked(); await expect(field(page, 'verify', 'cert_matches_hostname')).toBeDisabled();
    expect(await retired.evaluate(node => node.isConnected)).toBe(false);
    await page.evaluate(() => window.__hostnamesFocus.release('success'));
    const checkbox = field(page, 'verify', 'cert_matches_hostname'); await expect(checkbox).toBeEnabled(); await expect(form(page, 'verify').locator('[data-recued-hostnames-status]')).toHaveCount(1);
    const original = (await checkbox.elementHandle())!; await checkbox.focus(); await page.keyboard.press('Space');
    await expect(checkbox).not.toBeChecked(); await expect(form(page, 'verify').locator('[data-recued-hostnames-status]')).toHaveCount(0);
    expect(await original.evaluate(node => node.isConnected && node === document.activeElement)).toBe(true); expect(await unload(page)).toBe(true);
  });

  test(`Hostnames editor switches preserve a certificate checkbox and hidden proof on cancellation at ${width}px`, async ({ page }) => {
    await openVerification(page, width, { uploaded: true }); await field(page, 'verify', 'method').selectOption('dns_txt');
    await verificationProof(page).fill(manualProof); await field(page, 'verify', 'method').selectOption('cert_proof');
    const checkbox = field(page, 'verify', 'cert_matches_hostname'); await checkbox.check(); const original = (await checkbox.elementHandle())!;
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await activateEditor(page, width, 'update'); await expect.poll(() => dialogs).toEqual([draftPrompt]);
    await expect(checkbox).toBeChecked(); expect(await original.evaluate(node => node.isConnected)).toBe(true);
    await field(page, 'verify', 'method').selectOption('dns_txt'); await expect(verificationProof(page)).toHaveValue(manualProof);
    await form(page, 'verify').locator('[data-recued-hostnames-verify-cancel]').click(); expect(await unload(page)).toBe(false);
  });

  test(`Manual hostname verification keeps restored external fields and canceled forms clean at ${width}px`, async ({ page }) => {
    await openVerification(page, width); expect(await unload(page)).toBe(false);
    await verificationProof(page).fill(' '); expect(await unload(page)).toBe(true);
    await verificationProof(page).fill(''); expect(await unload(page)).toBe(false);
    await field(page, 'verify', 'method').selectOption('http_token'); expect(await unload(page)).toBe(true);
    await field(page, 'verify', 'method').selectOption('dns_txt'); expect(await unload(page)).toBe(false);
    await verificationProof(page).fill(draftProof); expect(await unload(page)).toBe(true);
    await form(page, 'verify').locator('[data-recued-hostnames-verify-cancel]').click();
    await expect(form(page, 'verify')).toHaveCount(0); expect(await unload(page)).toBe(false);
    const dialogs: string[] = []; page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
    await leave(page); await expect(page.locator('[data-recued-yours]')).toBeVisible(); expect(dialogs).toEqual([]);
  });

  test(`Manual hostname verification guards pending work until unverified and keeps the draft at ${width}px`, async ({ page }) => {
    await beginManualVerification(page, width); expect(await unload(page)).toBe(true);
    const dialogs: string[] = [];
    page.on('dialog', dialog => { dialogs.push(dialog.type() === 'beforeunload' ? 'beforeunload' : dialog.message()); void dialog.dismiss(); });
    await leave(page); await expect.poll(() => dialogs).toEqual([workPrompt]);
    await page.evaluate(() => { location.reload(); }); await expect.poll(() => dialogs).toEqual([workPrompt, 'beforeunload']);
    await page.evaluate(() => window.__hostnamesFocus.release('unverified'));
    await expect(form(page, 'verify')).toContainText('Recued could not show that you own it.');
    await expect(verificationProof(page)).toHaveValue(manualProof); await expect(field(page, 'verify', 'method')).toHaveValue('http_token');
    expect(await unload(page)).toBe(true); await leave(page); await expect.poll(() => dialogs).toEqual([workPrompt, 'beforeunload', draftPrompt]);
    await verificationProof(page).fill(''); await field(page, 'verify', 'method').selectOption('dns_txt'); expect(await unload(page)).toBe(false);
    await leave(page); await expect(page.locator('[data-recued-yours]')).toBeVisible();
    expect(dialogs).toHaveLength(3);
    expect(await page.evaluate(() => window.__hostnamesFocus.mutations)).toHaveLength(1);
  });
}
