/** 2026-11-20 (the owner: "go ahead", the animated modal) — a read asked to settle, in real Chrome. A modal that fades out
 *  changes no content, only a class and then a style, so only the browser's own list of running animations
 *  (`document.getAnimations()`, read by the injected `pageSettleProbe`) shows it is still going. The read waits for the
 *  fade to end, and an endless spinner on the same page does not hold it. chrome.scripting serializes the probe into the
 *  page as the shipped Bridge does. */
import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS, type BridgeAction, type BridgeCommand, type BridgeIngredientRef } from '@recued/contracts';
import { createReviewedBrowserFixture } from './d-261-browser-fixture.js';

const HTML = `<!doctype html><title>Settle</title><style>
#modal { transition: opacity 1.5s linear; } #modal.closing { opacity: 0; }
.spinner { width: 12px; height: 12px; background: #888; animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style><main><div class="spinner"></div><h1>Notes</h1>
<div id="modal" role="dialog"><p>Saving your note</p><button id="close">Close</button></div></main>
<script>document.querySelector('#close').addEventListener('click', () => { const modal = document.querySelector('#modal');
modal.classList.add('closing'); modal.addEventListener('transitionend', () => { modal.style.display = 'none'; }, { once: true }); });</script>`;

// 2026-11-20 (the owner: "go ahead", a wait at the Bridge) — a click that shows a spinner and "Loading", then the rows.
const LOADING = `<!doctype html><title>Load</title><style>
.spinner { width: 12px; height: 12px; background: #888; animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
</style><main><h1>Orders</h1><button id="load">Load</button><div id="rows"></div></main>
<script>document.querySelector('#load').addEventListener('click', () => { const rows = document.querySelector('#rows');
rows.innerHTML = '<div class="spinner"></div><p>Loading</p>';
setTimeout(() => { rows.innerHTML = '<p>Rows loaded: 3 orders</p>'; }, 1500); });</script>`;

const BUILD = `<!doctype html><title>Build</title><main>
<button id="build" type="button"><span>Build file</span></button>
<p role="status">Ready to build</p><div id="files"></div></main>
<script>const button = document.querySelector('#build'), status = document.querySelector('[role=status]');
button.addEventListener('click', async () => {
  button.disabled = true;
  if (location.search === '?disable') return;
  status.textContent = 'Building file';
  await fetch('/build-result');
  document.querySelector('#files').innerHTML = '<a href="/file" download>Result file</a>';
  status.textContent = 'File available';
  button.disabled = false;
});</script>`;

let pattern: string;
const ingredient: BridgeIngredientRef = { publisher_id: 'fixture', slug: 'settle', version: '1',
  surface_kind: 'reading', domain_allowlist: [], domain_allowlist_signature: '' };
const READ_KEYS = ['page', 'url', 'title', 'html', 'truncated'];

describe('a settled read in real Chrome', () => {
  let server: Server;
  let base: string;
  let fixture: Awaited<ReturnType<typeof createReviewedBrowserFixture>>;
  let heldBuild: ServerResponse | undefined;
  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/build-result') {
        heldBuild = res;
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url?.startsWith('/build') ? BUILD : req.url?.startsWith('/load') ? LOADING : HTML);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    pattern = `${base}/*`;
    ingredient.domain_allowlist = [pattern];
    fixture = await createReviewedBrowserFixture('about:blank');
    await fixture.grant(ingredient);
  }, 240_000);
  afterAll(async () => {
    heldBuild?.end();
    await fixture?.close();
    await new Promise<void>(resolve => server?.close(() => resolve()));
  }, 120_000);
  const send = async (action: BridgeAction, args: Record<string, unknown>, keys: string[]) => {
    const command: BridgeCommand = { command_id: randomUUID(), recipe_run_id: 'settle', step_id: action,
      ingredient, action, target_domain_pattern: pattern, args, expects_output_keys: keys, timeout_ms: BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS,
      idempotency_key: randomUUID() };
    return (await fixture.ordinaryCommand(command)).result;
  };

  it('waits for a modal to fade out, and not for an endless spinner', async () => {
    await fixture.reset(base);
    await fixture.grant(ingredient);
    const first = await send('inspect', {}, READ_KEYS);
    expect(first.status).toBe('ok');
    const page = first.outputs!.page;
    expect(String(first.outputs!.html)).toContain('Saving your note');
    expect(await send('click', { page, selector: '#close' }, ['clicked'])).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    // Read at once, the modal is mid-fade, and still shown.
    expect(String((await send('inspect', { page }, READ_KEYS)).outputs!.html)).toContain('Saving your note');
    // Asked to settle, the read waits for the fade, though the spinner never stops.
    const started = Date.now();
    const settled = await send('inspect', { page, settle_ms: 3_000 }, [...READ_KEYS, 'settled']);
    expect(settled).toMatchObject({ status: 'ok', outputs: { settled: true } });
    expect(String(settled.outputs!.html)).not.toContain('Saving your note');
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(await fixture.page.locator('#modal').isVisible()).toBe(false);
  }, 90_000);

  it('keeps a settled read pending while the activated button is disabled and its live status changed', async () => {
    await fixture.reset(`${base}/build`);
    await fixture.grant(ingredient);
    const page = (await send('inspect', {}, READ_KEYS)).outputs!.page;
    expect(await send('click', { page, selector: '#build' }, ['clicked'])).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    try {
      await expect.poll(() => heldBuild !== undefined).toBe(true);
      expect(await fixture.page.evaluate(() => document.readyState)).toBe('complete');
      const pending = await send('inspect', { page, settle_ms: 1_000 }, [...READ_KEYS, 'settled']);
      expect(pending).toMatchObject({ status: 'ok', outputs: { page, settled: false } });
      expect(pending.outputs!.html).toContain('Building file');
    } finally {
      heldBuild?.end();
      heldBuild = undefined;
    }
    await fixture.page.getByRole('link', { name: 'Result file' }).waitFor();
    const complete = await send('inspect', { page, settle_ms: 3_000 }, [...READ_KEYS, 'settled']);
    expect(complete).toMatchObject({ status: 'ok', outputs: { page, settled: true } });
    expect(complete.outputs!.html).toContain('Result file');
  }, 90_000);

  it('reports validation text reissued after progress and ignores a status redrawn with the same text', async () => {
    await fixture.reset(base);
    await fixture.grant(ingredient);
    const error = 'Check the selection and try again.';
    await fixture.page.evaluate(message => {
      document.body.innerHTML = '<main><p role="status"></p><button id="retry">Retry</button>'
        + '<button id="redraw">Redraw</button><button id="sync">Synchronous retry</button></main>';
      const status = document.querySelector('[role="status"]')!;
      status.textContent = message;
      document.querySelector('#retry')!.addEventListener('click', () => {
        status.textContent = 'Checking selection';
        setTimeout(() => { status.textContent = message; }, 40);
      });
      document.querySelector('#redraw')!.addEventListener('click', () => {
        status.replaceChildren(document.createTextNode(message));
        status.setAttribute('data-redrawn', 'yes');
      });
      document.querySelector('#sync')!.addEventListener('click', () => {
        const text = status.firstChild as Text;
        text.data = 'Checking selection';
        text.data = message;
      });
    }, error);
    const page = (await send('inspect', {}, READ_KEYS)).outputs!.page;
    const click = (selector: string) => send('click', { page, selector, watch_ms: 900 }, ['clicked', 'page', 'problem']);
    expect(await click('#retry')).toMatchObject({ status: 'ok', outputs: { clicked: true, page, problem: error } });
    const unchanged = await click('#redraw');
    expect(unchanged).toMatchObject({ status: 'ok', outputs: { clicked: true, page } });
    expect(unchanged.outputs?.problem).toBeUndefined();
    expect(await fixture.page.getByRole('status').getAttribute('data-redrawn')).toBe('yes');
    expect(await click('#sync')).toMatchObject({ status: 'ok', outputs: { clicked: true, page, problem: error } });
  }, 30_000);

  it('settles when an activated button disables itself without changing any live status', async () => {
    await fixture.reset(`${base}/build?disable`);
    await fixture.grant(ingredient);
    const page = (await send('inspect', {}, READ_KEYS)).outputs!.page;
    expect(await send('click', { page, selector: '#build' }, ['clicked'])).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await fixture.page.locator('#build').isDisabled()).toBe(true);
    const read = await send('inspect', { page, settle_ms: 1_000 }, [...READ_KEYS, 'settled']);
    expect(read).toMatchObject({ status: 'ok', outputs: { page, settled: true } });
  }, 90_000);

  it('waits for a change since its last read, holding while a spinner that came with it runs, and says when nothing changed', async () => {
    await fixture.reset(`${base}/load`);
    await fixture.grant(ingredient);
    // A read settles, and leaves the mark a wait counts from, by its page handle.
    const page = (await send('inspect', {}, READ_KEYS)).outputs!.page;
    expect(await send('inspect', { page, settle_ms: 3_000 }, [...READ_KEYS, 'settled'])).toMatchObject({ status: 'ok', outputs: { settled: true } });
    expect(await send('click', { page, selector: '#load' }, ['clicked'])).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const started = Date.now();
    const waited = await send('reread', { page, wait_change_ms: 6_000 }, [...READ_KEYS, 'settled', 'changed']);
    const took = Date.now() - started;
    expect(waited).toMatchObject({ status: 'ok', outputs: { changed: true, settled: true } });
    expect(String(waited.outputs!.html)).toContain('Rows loaded');
    expect(String(waited.outputs!.html)).not.toContain('Loading');
    expect(took).toBeLessThan(4_000);
    // Nothing changes after that read: the next wait runs to its end, and says so.
    const again = Date.now();
    const still = await send('reread', { page, wait_change_ms: 1_200 }, [...READ_KEYS, 'settled', 'changed']);
    expect(still).toMatchObject({ status: 'ok', outputs: { changed: false, settled: false } });
    expect(Date.now() - again).toBeGreaterThanOrEqual(1_100);
    expect(String(still.outputs!.html)).toContain('Rows loaded');
  }, 90_000);
});
