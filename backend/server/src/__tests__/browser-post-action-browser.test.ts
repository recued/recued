import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BRIDGE_ACTIONS, BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS, readBrowserFailure } from '@recued/contracts';
import { createReviewedBrowserFixture, observedFixturePage } from './d-261-browser-fixture.js';
import { createBridgeRegistry } from '../bridges/registry.js';
import { withBrowserSubmissionGuard } from '../bridges/browser-submission.js';
import { BrowserClickLoop } from '../bridges/browser-click-loop.js';
import { createBridgeDispatcher, createBridgeResultListener } from '../bridges/dispatcher.js';
import { createBoundExecutor, createNamespaceStores } from '../server-executor.js';
import { createManifestRegistry } from '../manifest-loader.js';

let base: string;
let server: Server;
let chrome: Awaited<ReturnType<typeof createReviewedBrowserFixture>>;
let posts = 0;
let staleSubmissionReply = false;
let turn_id: string;
let call: (slug: string, input: Record<string, unknown>, recipe?: string) => Promise<Record<string, any>>;
const commands: string[] = [];
const answers: unknown[] = [];

// Cold Chrome can spend up to 180 s registering the extension worker.
// Allow time for the fixture build and launch too. Each action test keeps its own deadline.
beforeAll(async () => {
  server = createServer((request, response) => {
    const path = new URL(request.url!, base ?? 'http://fixture').pathname;
    if (request.method === 'POST') {
      posts += 1;
      request.resume();
      if (path === '/send') { response.writeHead(303, { location: base + '/notes' }); response.end(); }
      else { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"saved":true}'); }
      return;
    }
    const body = path === '/broken' || path === '/shadow' || path === '/rejected' || path === '/fade'
      ? `<div id="editor"></div><p id="receipt" ${path === '/shadow' || path === '/fade' ? 'style="opacity:0"' : 'hidden'}>Saved</p>
        <p id="bad" hidden>Rejected</p>
        <script>
          const editor = document.getElementById('editor');
          const root = ${path === '/shadow' ? "editor.attachShadow({mode:'open'})" : "editor"};
          root.innerHTML = '<form><input required value="filled"><button>Save order</button></form>';
          window.submissions = 0;
          root.querySelector('button').addEventListener('click', () => { throw Error('unrelated click'); });
          root.querySelector('form').onsubmit = event => {
            event.preventDefault();
            window.submissions++;
            ${path === '/broken' ? "throw Error('private form data');" : path === '/rejected'
              ? "document.getElementById('bad').hidden = false;" : path === '/fade'
                ? "setTimeout(() => document.getElementById('receipt').style.opacity = '1', 100);" : ''}
          };
        </script>`
      : path === '/stale' ? `<p id="receipt">Saved</p>
        <form id="order"><input id="name" value="original"><button id="save"><span>Save</span></button></form>
        <button form="order" id="also-save" accesskey="s">Submit order</button>
        <form id="other"><button id="continue">Continue</button></form>
        <script>window.submissions = [];
          document.addEventListener('submit', event => {
            event.preventDefault();
            window.submissions.push(event.target.id);
            document.getElementById('receipt').textContent = event.target.id === 'other' ? 'Continued' : 'Saved';
          });
        </script>`
      : path === '/promotions' ? `
        <form id="promo"><input id="amount" name="amount" type="number" value="15">
          <input id="live" name="live" type="checkbox"><input id="password" name="password" type="password" value="excluded">
          <select id="groups" name="groups[]" multiple><option selected value="1">One</option><option selected value="3">Three</option></select>
          <button id="valid"><span>Save</span></button>
          <button id="reset" onpointerover="this.form.amount.value='5'">Save</button>
          <button id="late" onmousedown="this.form.amount.value='5'">Save</button>
        </form>
        <form id="other"><button id="foreign">Save</button></form><p hidden id="receipt">Saved</p>
        <script>
          window.events = [];
          for (const event of ['pointerdown','click','submit','formdata']) document.addEventListener(event,e=>{
            window.events.push(event);
            if(event==='submit'){e.preventDefault();document.getElementById('receipt').hidden=false;}
          },true);
        </script>`
      : path === '/f/technology' || path === '/feed' ? `
        <article><h2>Post 70</h2><button id="other">Downvote</button></article>
        <article><h2>Post   7</h2><button id="vote">Downvote</button></article>
        <article><h2>Post 7</h2><h2>Post 8</h2><button id="ambiguous">Downvote</button></article>
        <article><h2 hidden>Post 7</h2><button id="hidden">Downvote</button></article>
        <article><h2>Post 7</h2><button id="swap" onpointerover="this.previousElementSibling.textContent='Post 8'">Downvote</button></article>
        <article><h2>Post 7</h2><button id="late" onmousedown="this.previousElementSibling.textContent='Post 8'"
          onmouseup="this.previousElementSibling.textContent='Post 7'">Downvote</button></article>
        <article><h2>Post 7</h2><label id="forward" for="opt">Vote</label>
          <div id="wrapper" style="width:120px"><article><button style="width:100%">Vote</button></article></div></article>
        <article><h2>Post 8</h2><input type="checkbox" id="opt"></article>
        <p id="receipt"></p>
        <script>
          window.events = [];
          for (const event of ['pointerdown', 'click']) document.addEventListener(event, e => {
            window.events.push(event + ' ' + e.target.id);
            if (event === 'click') document.getElementById('receipt').textContent = 'Voted';
          });
        </script>`
      : path === '/filters' || path === '/filters/hidden' || path === '/filters/busy' ? `
          ${path === '/filters/busy' ? '<input>'.repeat(12) : ''}
          <table><thead><tr><th>Title</th><th>Nickname</th><th>Review</th></tr></thead>
          <tbody><tr><td><input></td><td ${path === '/filters/hidden' ? 'hidden' : ''}><input></td>
          <td><input></td></tr></tbody></table>`
      : path === '/lookup/1' || path === '/lookup/occupied' ? `
          <input id="search" type="search" aria-label="Search" ${path === '/lookup/occupied' ? 'value="mug"' : ''}>
          <article><h2>Blue mug XL</h2></article><a href="/lookup/2">Next</a>`
      : path === '/lookup/2' ? '<article><h2>Blue mug</h2></article><a href="/lookup/3">Next</a>'
      : path === '/lookup/3' ? '<article><h2>Blue mug</h2></article>'
      : path === '/start' ? '<h1>Welcome</h1><a id="go-login" href="/login">Login</a>'
      : path === '/hidden' ? '<h1>Welcome</h1><input id="email" hidden><a id="go-login" href="/login">Login</a>'
      : path === '/notes' ? '<h1>My notes</h1><button id="add">Add note</button><a href="/notes/1">View</a>'
      : `<h1>Login</h1><form action="/send" method="post"><label>Email<input id="email" name="email" required></label><button id="login">Login</button></form>
        <script>window.originalFetch=window.fetch;window.domReadyCount=0;document.addEventListener('DOMContentLoaded',()=>window.domReadyCount++);
        ${path === '/ajax' || path === '/late' ? `document.querySelector('form').onsubmit=async e=>{e.preventDefault();
          await fetch('/persist',{method:'POST',body:'fixture'});${path === '/late' ? 'window.renderPending=true;await new Promise(resolve=>window.finishPendingRender=resolve);window.renderPending=false;' : ''}
          ${path === '/ajax' ? "history.pushState({},'', '/notes');" : ''}
          document.body.innerHTML='<main><h1>My notes</h1><button id="add">Add note</button><a href="/notes/1">View</a></main>';};` : ''}</script>`;
    response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>Notes</title><main>' + body + '</main>');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  chrome = await createReviewedBrowserFixture('about:blank', { siteGrants: 'chrome', hostPermissions: ['*://*/*'] });
  const registry = createBridgeRegistry(), listener = createBridgeResultListener();
  registry.attach({ client_token_id: 'fixture', client_label: 'Chrome', session_id: 'fixture', online_since: 1, last_seen_at: 1,
    capabilities: { software_version: '0.0.12', chrome_version: '140', permissions_granted: ['tabs', 'scripting'],
      granted_origins: ['*://*/*'], offscreen_supported: true, alarms_supported: true, supported_actions: [...BRIDGE_ACTIONS],
      dom_readiness: true, wait_read: true, settled_reads: true, target_checks: true, form_target_checks: true } });
  const dispatcher = createBridgeDispatcher({ registry, listener, transport: { cancel: async () => ({ ok: true }),
    send: async (_id, envelope) => {
      if (envelope.kind !== 'command') throw new Error('Expected command');
      commands.push(envelope.command.action);
      const { result } = await chrome.ordinaryCommand(envelope.command);
      // Reproduce the real race: Chrome has committed the POST destination,
      // while the acknowledged submit still carries its old document handle.
      if (staleSubmissionReply && envelope.command.action === 'submit' && result.status === 'ok' && result.outputs) {
        result.outputs = { ...result.outputs, page: envelope.command.args.page };
      }
      answers.push({ action: envelope.command.action, pattern: envelope.command.target_domain_pattern, status: result.status,
        outputs: result.outputs && { page: result.outputs.page, url: result.outputs.url, moved: result.outputs.moved, found: result.outputs.found }, error: result.error });
      listener.resolveResult(result); return { ok: true };
    } } });
  const manifests = createManifestRegistry(), bridgeDispatcherRef = () => dispatcher;
  turn_id = randomUUID();
  call = (slug, input, recipe = 'fixture') => {
    // The production recipe handler builds a new bound executor for every call.
    const executor = createBoundExecutor({ manifests, bridgeDispatcherRef }, createNamespaceStores({}, {}, {}));
    return executor(slug, { target: '*://*/*', ...input }, undefined, undefined,
      { run_id: randomUUID(), recipe_id: recipe, step_id: 'browser', execution_source: {
        channel: 'chat', actor: 'user_self', user_id: 'owner', chat_session_id: 'post-action-chrome', turn_id,
      } }) as Promise<Record<string, any>>;
  };
}, 240_000);
afterAll(async () => { await chrome?.close(); await new Promise<void>(resolve => server?.close(() => resolve())); });

const read = async (path: string) => {
  await chrome.reset(base + path); turn_id = randomUUID(); posts = 0; staleSubmissionReply = false; commands.length = 0; answers.length = 0;
  const page = await observedFixturePage(() => call('dom-tabs', {}), base + path, BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS);
  return call('dom-inspect', { page, form: 'outline' });
};

const vote = (selector: string) => ({ do: 'click', selector, require_target: { url: base + '/f/technology',
  record: { container: 'article', selector: 'h2', text: 'Post 7' } } });
const events = () => chrome.page.evaluate(() => (window as any).events);

const promoFields = [{ selector: '#amount', value: '15' }, { selector: '#groups', selected: ['1', '3'] },
  { selector: '#live', checked: false }];
const savePromo = (selector: string, fields: object[] = promoFields) => ({ do: 'click', selector,
  require_target: { url: base + '/promotions', form: 'form#promo', fields },
  success_when: { shows: '#receipt', fresh: true, seconds: 1 } });

it('verifies the native submitter and entire selection before pressing without firing formdata', async () => {
  const { page } = await read('/promotions');
  for (const [step, issue] of [
    [savePromo('#foreign'), 'submitter'], [savePromo('#valid', [{ selector: '#password', value: 'excluded' }]), 'form_control'],
    [savePromo('#valid', [{ selector: '#groups', selected: ['1'] }]), 'form_value'],
    [savePromo('#valid', [{ selector: '#groups', selected: ['3', '1'] }]), 'form_value'],
    [savePromo('#valid', [{ selector: '#live', checked: true }]), 'form_value'],
  ] as const) {
    const error = await call('dom-act', { page, steps: [step] }).catch(e => e);
    expect(readBrowserFailure(error)?.details.target_mismatch, JSON.stringify(answers)).toBe(issue);
  }
  expect(await events()).toEqual([]);
  const result = await call('dom-act', { page, steps: [savePromo('#valid')] });
  expect(result.post_action.submission.reason).toBe('confirmation_observed');
  expect(await events()).toEqual(['pointerdown', 'click', 'submit']);
}, 90_000);

it('stops a form reset on hover and preserves uncertainty after a press has started', async () => {
  for (const selector of ['#reset', '#late']) {
    const { page } = await read('/promotions');
    const error = await call('dom-act', { page, steps: [savePromo(selector)] }).catch(e => e);
    if (selector === '#reset') expect(readBrowserFailure(error)?.details.target_mismatch).toBe('form_value');
    else expect(error).toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
    expect(await events()).toEqual(selector === '#reset' ? [] : ['pointerdown']);
  }
}, 90_000);

it('can use the observed column to fill an unnamed filter and drops the hint if a cell is hidden', async () => {
  const { page, interaction_targets } = await read('/filters');
  const matches = interaction_targets.items.filter((item: { table_column?: { header: string } }) =>
    item.table_column?.header === 'Review');
  expect(matches).toHaveLength(1);
  await call('dom-act', { page, steps: [{ do: 'type', ref: matches[0].ref, value: 'blue' }] });
  expect(await chrome.page.locator('input').evaluateAll(fields => fields.map(f => (f as HTMLInputElement).value)))
    .toEqual(['', '', 'blue']);
  const hidden = await read('/filters/hidden');
  expect(hidden.interaction_targets.items).toHaveLength(2);
  expect(hidden.interaction_targets.items.every((item: { table_column?: unknown }) => !item.table_column)).toBe(true);
}, 60_000);

it('identifies a filter outside the first targets by reading just its table', async () => {
  const { page, interaction_targets } = await read('/filters/busy');
  expect(interaction_targets.items_complete).toBe(false);
  expect(interaction_targets.items.some((item: { table_column?: unknown }) => item.table_column)).toBe(false);
  const region = await call('dom-inspect', { page, selector: 'table', form: 'outline' });
  expect(region.interaction_targets).toMatchObject({ scope: 'region', source_complete: true, items_complete: true });
  const matches = region.interaction_targets.items.filter((item: { table_column?: { header: string } }) =>
    item.table_column?.header === 'Review');
  expect(matches).toHaveLength(1);
  await call('dom-act', { page, steps: [{ do: 'type', ref: matches[0].ref, value: 'yellow' }] });
  expect(await chrome.page.locator('input').evaluateAll(fields => fields.map(f => (f as HTMLInputElement).value)))
    .toEqual([...Array(14).fill(''), 'yellow']);
}, 60_000);

it('offers the current search input after a miss and keeps paging past an existing query to a match', async () => {
  const collect = async (path: string, lookup: boolean) => {
    const { page } = await read(path);
    const result = await call('dom-act', { page, steps: [{ do: 'collect', items: 'article', fields: { name: 'h2' },
      where: { field: 'name', equals: 'Blue mug', ...(lookup ? { stop_on_match: true, search_field: '#search' } : {}) },
      next: { text: 'Next' }, max_pages: 5 }] });
    return { page, collection: result.tabs[0].reads[0].collection };
  };
  const { page, collection } = await collect('/lookup/1', true);
  expect(collection).toMatchObject({ stop_reason: 'search_available', scanned: 1, count: 0,
    complete: false, data_source_complete: false, search_field: { page, ref: expect.stringMatching(/^e\d+$/) } });
  expect(collection.continuation).toBeUndefined();
  expect(chrome.page.url()).toBe(base + '/lookup/1');
  expect(await chrome.page.locator('#search').inputValue()).toBe('');
  expect((await collect('/lookup/occupied', true)).collection).toMatchObject({
    stop_reason: 'match_found', count: 1, scanned: 2, complete: false, data_source_complete: false });
  expect(chrome.page.url()).toBe(base + '/lookup/2');
  expect((await collect('/lookup/1', false)).collection).toMatchObject({
    stop_reason: 'next_not_found', scanned: 3, complete: true, data_source_complete: true });
  expect(chrome.page.url()).toBe(base + '/lookup/3');
}, 90_000);

it('refuses the first vote on a different page, even if the exact post is present', async () => {
  const { page } = await read('/feed?next=/f/technology');
  const error = await call('dom-act', { page, steps: [vote('#vote'), { do: 'click', selector: '#other' }] }).catch(e => e);
  expect(error.message, JSON.stringify(answers)).toContain('page URL does not match');
  expect(readBrowserFailure(error)?.details).toMatchObject({
    target_mismatch: 'url',
    batch_progress: { failed_step: 1, completed_steps: [], effects: [{ step: 1, attempted: 1, acknowledged: 0 }] },
    post_action: { action_status: 'refused', view_status: 'fresh', view: { url: base + '/feed?next=/f/technology' } },
  });
  expect(commands.filter(action => action === 'click')).toHaveLength(1);
  expect(await events()).toEqual([]);
}, 60_000);

it('checks only the clicked record, rechecks after pointer movement and retains earlier effects', async () => {
  const { page } = await read('/f/technology');
  for (const selector of ['#ambiguous', '#hidden', '#swap']) {
    const error = await call('dom-act', { page, steps: [vote(selector)] }).catch(e => e);
    expect(error.message, JSON.stringify(answers)).toMatch(/one visible identifier|record identifier does not match/);
  }
  expect(await events()).toEqual([]);
  const stopped = await call('dom-act', { page, steps: [
    { ...vote('#vote'), success_when: { shows: '#receipt', text: 'Voted' } }, vote('#other'), vote('#vote'),
  ] }).catch(e => e);
  expect(stopped.message, JSON.stringify(answers)).toContain('record identifier does not match');
  expect(readBrowserFailure(stopped)?.details.target_mismatch).toBe('record');
  expect(readBrowserFailure(stopped)?.details.batch_progress).toMatchObject({ completed_steps: [1], failed_step: 2,
    effects: [{ step: 1, attempted: 1, acknowledged: 1 }, { step: 2, attempted: 1, acknowledged: 0 }] });
  expect(await events()).toEqual(['pointerdown vote', 'click vote']);
}, 90_000);

it('keeps the hit element and a label’s forwarded activation inside the checked record', async () => {
  const { page } = await read('/f/technology');
  for (const selector of ['#forward', '#wrapper']) {
    const error = await call('dom-act', { page, steps: [vote(selector)] }).catch(e => e);
    expect(readBrowserFailure(error)?.details.target_mismatch, JSON.stringify(answers)).toBe('container');
  }
  expect(await events()).toEqual([]);
  expect(await chrome.page.locator('#opt').isChecked()).toBe(false);
}, 60_000);

it('withholds the click and reports uncertainty when the record changes during the press', async () => {
  const { page } = await read('/f/technology');
  const error = await call('dom-act', { page, steps: [vote('#late'), vote('#vote')] }).catch(e => e);
  expect(error, JSON.stringify(answers)).toMatchObject({ code: 'ACTION_DELIVERY_UNCERTAIN' });
  expect(readBrowserFailure(error)?.details.target_mismatch).toBeUndefined();
  expect(await events()).toEqual(['pointerdown late']);
}, 60_000);

it('recognizes a repeated click across executors once Chrome focus has settled', async () => {
  const { page } = await read('/notes');
  const loop = new BrowserClickLoop();
  const click = () => call('dom-act', { page, steps: [{ do: 'click', selector: '#add' }] }, 'act-on-web-page');
  // Real keyboard focus changes the cleaned capture on the first click.
  await click();
  expect(await chrome.page.locator('#add').evaluate(el => el === document.activeElement)).toBe(true);
  commands.length = 0;
  await loop.dispatch(true, click);
  await loop.dispatch(true, click);
  const failure = await loop.dispatch(true, click).catch(error => error);
  expect(readBrowserFailure(failure)?.details.batch_progress).toMatchObject({ failed_step: 1, effects: [] });
  expect(loop.stop).toContain('The next click was not sent');
  expect(commands).toEqual(['click', 'reread', 'click', 'reread', 'reread']);
}, 90_000);

it.each(['/start', '/hidden'])('returns a failed visible condition with a fresh view and distinct absent/hidden evidence (%s)', async path => {
  const before = await read(path); commands.length = 0;
  const error = await call('dom-act', { page: before.page, steps: [
    { do: 'wait', selector: '#email', seconds: 0.1 }, { do: 'read' },
  ] }).catch(error => error);
  expect(error).toMatchObject({ code: 'DOM_CHECK_FAILED' });
  const details = readBrowserFailure(error)?.details;
  expect(details).toMatchObject({ check_failure: { status: 'failed', kind: 'condition_not_met', selector: '#email', match_state: path === '/start' ? 'absent' : 'hidden' },
    batch_progress: { completed_steps: [], effects: [] }, failure_observation: { diagnostic_only: true, view_status: 'fresh', view: { page: before.page } } });
  expect(details?.failure_observation?.view?.outline).toContain('Login');
  expect(details?.completed_reads).toBeUndefined();
  expect(commands).toEqual(['wait_for_element', 'reread']);
  if (path === '/start') await expect(call('dom-act', { page: before.page, steps: [
    { do: 'wait', selector: '#email', until: 'gone', seconds: 0.1 }, { do: 'read' },
  ] })).resolves.toMatchObject({ done: 2 });
}, 90_000);

it('continues the landing URL onto Login across fresh executors, then submits by the exact document handle', async () => {
  const before = await read('/start');
  const stopped = await call('dom-act', { page: base + '/start', steps: [
    { do: 'click', selector: '#go-login' }, { do: 'wait', selector: '.guessed-email', seconds: 0.1 },
  ] }).catch(error => error);
  const login = readBrowserFailure(stopped)?.details.post_action?.current_page;
  expect(login).toBeDefined(); expect(login).not.toBe(before.page);
  commands.length = 0;
  const continued = await call('dom-act', { page: base + '/start', steps: [{ do: 'read' }] });
  expect(continued).toMatchObject({ page: login, url: base + '/login' });
  expect(commands).toEqual(['inspect']);
  commands.length = 0;
  await expect(call('dom-act', { page: base + '/start', steps: [
    { do: 'type', selector: '#email', value: 'fixture@example.org' }, { do: 'click', ref: 'e3' },
  ] })).rejects.toMatchObject({ code: 'DOM_SELECTOR_MISSING', details: { executed: false } });
  expect(commands).toEqual(['reread']);
  const saved = await call('dom-act', { page: login, steps: [
    { do: 'type', selector: '#email', value: 'fixture@example.org' },
    { do: 'submit', selector: '#email', success_when: { url_includes: '/notes' } },
  ] });
  expect(saved.post_action).toMatchObject({ action_status: 'acknowledged', view_status: 'fresh', view: { url: base + '/notes' } });
  expect(posts).toBe(1);
  expect(commands).not.toContain('open_tab'); expect(commands).not.toContain('reload_page');
}, 90_000);

it.each(['/broken', '/shadow', '/rejected'])('reports one form attempt and its own evidence in the stopped call (%s)', async path => {
  const before = await read(path);
  commands.length = 0;
  const error = await call('dom-act', { page: before.page, steps: [
    { do: 'click', role: 'button', text: 'Save order', success_when: { shows: '#receipt', seconds: 0.2 }, fail_when: { shows: '#bad' } },
    { do: 'click', role: 'button', text: 'Save order' },
  ] }).catch(error => error);
  const details = readBrowserFailure(error)?.details;
  const submission = details?.post_action?.submission;
  expect(submission, JSON.stringify(answers)).toMatchObject({
    status: path === '/rejected' ? 'rejected' : 'unverified',
    reason: path === '/rejected' ? 'failure_condition' : 'confirmation_missing',
    automatic_retry: false,
    observation: { submit_events: 1, required_controls: { total: 1, missing: 0 } },
  });
  expect(submission?.observation?.script_error).toBe(path === '/broken' ? true : undefined);
  expect(error.message).toContain('Do not resubmit');
  expect(JSON.stringify(details)).not.toContain('private form data');
  expect(commands.filter(name => name === 'click')).toHaveLength(1);
  expect(await chrome.page.evaluate(() => (window as any).submissions)).toBe(1);
}, 90_000);

it('stops on an old receipt and refuses alternate ways of submitting that live form only for this turn', async () => {
  const { page } = await read('/stale');
  const act = (...steps: unknown[]) => call('dom-act', { page, steps });
  const continueStep = { do: 'click', selector: '#continue', success_when: { text: 'Continued', fresh: true, seconds: 1 } };
  const save = { do: 'click', selector: '#save', success_when: { shows: '#receipt', text: 'Saved', fresh: true, seconds: 0.2 } };
  const submissions = () => chrome.page.evaluate(() => (window as any).submissions);
  await withBrowserSubmissionGuard(new Set(), async () => {
    const error = await act(save, continueStep).catch(error => error);
    expect(readBrowserFailure(error)?.details.post_action, JSON.stringify(answers)).toMatchObject({
      action_status: 'acknowledged', check_status: 'failed',
      submission: { status: 'unverified', reason: 'confirmation_not_fresh', automatic_retry: false },
    });
    expect(await submissions()).toEqual(['order']);
    const mac = await chrome.page.evaluate(() => navigator.platform.startsWith('Mac'));
    for (const alias of [
      { do: 'click', selector: '#save span' },
      { do: 'click', selector: '#also-save' },
      { do: 'press', selector: '#name', key: 'Enter' },
      { do: 'press', selector: '#continue', key: mac ? 'Control+Alt+s' : 'Alt+s' },
      { do: 'submit', selector: '#order' },
      { do: 'type', selector: '#name', value: 'changed', submit: true },
    ]) {
      const blocked = await act(alias).catch(error => error);
      expect(blocked.message, JSON.stringify(alias)).toContain('already had an unverified submission');
    }
    expect(await chrome.page.locator('#name').inputValue()).toBe('original');
    expect((await act({ do: 'read' })).done).toBe(1);
    expect((await act(continueStep)).post_action.submission.status).toBe('confirmed');
    expect(await submissions()).toEqual(['order', 'other']);
  });
  await withBrowserSubmissionGuard(new Set(), async () => {
    expect((await act(save)).post_action.submission.status).toBe('confirmed');
    expect(await submissions()).toEqual(['order', 'other', 'order']);
  });
}, 90_000);

it('confirms a previously transparent receipt once it becomes visible after submission', async () => {
  const before = await read('/fade');
  const result = await call('dom-act', { page: before.page, steps: [
    { do: 'click', role: 'button', text: 'Save order', success_when: { shows: '#receipt', fresh: true, seconds: 3 } },
  ] });
  expect(result.post_action.submission).toMatchObject({ status: 'confirmed',
    observation: { submit_events: 1, check_was_unmet: true } });
  expect(await chrome.page.locator('#receipt').evaluate(element => getComputedStyle(element).opacity)).toBe('1');
}, 90_000);

it('returns the AJAX notes view after a wrong wait without DOM-ready events or a second POST', async () => {
  const before = await read('/ajax');
  const error = await call('dom-act', { page: before.page, steps: [
    { do: 'type', selector: '#email', value: 'fixture@example.org' },
    { do: 'click', selector: '#login', success_when: { shows: '#add' } },
    { do: 'wait', selector: '.guessed-note-card', seconds: 0.1 }, { do: 'read' },
  ] }).catch(error => error);
  const state = readBrowserFailure(error)?.details.post_action;
  expect(state).toMatchObject({ action_status: 'acknowledged', check_status: 'failed', view_status: 'fresh', transition: 'same_document',
    before_page: before.page, current_page: before.page, application_outcome: 'unverified' });
  expect(state?.view?.outline).toContain('Add note');
  expect(state?.submission).toMatchObject({ status: 'confirmed', reason: 'confirmation_observed' });
  expect(state?.view?.url).toBe(base + '/notes');
  expect(posts).toBe(1);
  expect(commands.filter(action => action === 'click')).toHaveLength(1);
  expect(commands).not.toContain('reload_page');
  expect(await chrome.page.evaluate(() => ({ ready: (window as any).domReadyCount, native: window.fetch === (window as any).originalFetch }))).toEqual({ ready: 1, native: true });
}, 90_000);

it('observes a native POST redirect as a new document and leaves application acceptance unverified', async () => {
  const before = await read('/login');
  const result = await call('dom-act', { page: before.page, steps: [
    { do: 'type', selector: '#email', value: 'fixture@example.org' }, { do: 'submit', selector: '#email', success_when: { url_includes: '/notes' } },
  ] }).catch(async error => { throw new Error(`${String(error)} ${JSON.stringify(answers)} actual=${chrome.page.url()} ${await chrome.page.title()}`); });
  expect(result.post_action).toMatchObject({ action_status: 'acknowledged', check_status: 'passed', view_status: 'fresh', transition: 'new_document', application_outcome: 'unverified' });
  expect(result.post_action.view.page).not.toBe(before.page);
  expect(result.post_action.view.outline).toContain('View');
  expect(posts).toBe(1);
}, 90_000);

it('reads the committed POST document once after a stale acknowledgment without replaying the form', async () => {
  const before = await read('/login');
  staleSubmissionReply = true; commands.length = 0;
  const result = await call('dom-act', { page: before.page, steps: [
    { do: 'type', selector: '#email', value: 'fixture@example.org' },
    { do: 'submit', selector: '#email', success_when: { page_changes: true } },
    { do: 'read', page: before.page },
  ] });
  expect(result).toMatchObject({ done: 3, post_action: { action_status: 'acknowledged', check_status: 'passed',
    transition: 'new_document', view_status: 'fresh', view: { url: base + '/notes' }, application_outcome: 'unverified' } });
  expect(result.page).not.toBe(before.page);
  expect(result.tabs[0].reads[0].outline).toContain('Add note');
  expect(posts).toBe(1);
  expect(commands.filter(action => action === 'submit')).toHaveLength(1);
  expect(commands.slice(-3)).toEqual(['inspect', 'list_tabs', 'inspect']);
  expect(commands).not.toContain('reload_page'); expect(commands).not.toContain('open_tab');
}, 90_000);

it('keeps native validation refusal separate from a submitted form and does not send it', async () => {
  const before = await read('/login');
  const error = await call('dom-act', { page: before.page, steps: [{ do: 'submit', selector: '#email' }] }).catch(error => error);
  expect(error).toMatchObject({ code: 'DOM_WRITE_FAILED' });
  expect(String(error.message)).toContain('not sent');
  expect(readBrowserFailure(error)?.details.post_action).toMatchObject({ action_status: 'refused', view_status: 'fresh', transition: 'same_document',
    submission: { status: 'rejected', reason: 'native_validation', automatic_retry: false } });
  const clicked = await call('dom-act', { page: before.page, steps: [{ do: 'click', selector: '#login',
    success_when: { shows: '#receipt', seconds: 0.2 } }] }).catch(error => error);
  expect(readBrowserFailure(clicked)?.details.post_action).toMatchObject({ action_status: 'acknowledged',
    submission: { status: 'rejected', reason: 'native_validation', automatic_retry: false } });
  expect(posts).toBe(0);
}, 90_000);

it('keeps a completed POST separate from a pending same-page render without refreshing or replaying it', async () => {
  const before = await read('/late');
  try {
    const error = await call('dom-act', { page: before.page, steps: [
      { do: 'type', selector: '#email', value: 'fixture@example.org' },
      { do: 'click', selector: '#login', success_when: { shows: '#add', seconds: 0.1 } },
    ] }).catch(error => error);
    const state = readBrowserFailure(error)?.details.post_action;
    expect(error, JSON.stringify(answers)).toMatchObject({ code: 'DOM_CHECK_FAILED' });
    expect(state).toMatchObject({ action_status: 'acknowledged', check_status: 'failed', application_outcome: 'unverified', view_status: 'fresh' });
    expect(state?.view?.outline).toContain('Login');
    expect(state?.submission).toMatchObject({ status: 'unverified', reason: 'confirmation_missing', automatic_retry: false });
    expect(posts).toBe(1);
    expect(commands.filter(action => action === 'click')).toHaveLength(1);
    expect(commands).not.toContain('reload_page');
    // The POST has completed, while the UI remains held independently of CPU
    // scheduling. Its receipt alone still does not prove application success.
    await expect.poll(() => chrome.page.evaluate(() => (window as any).renderPending === true),
      { timeout: BRIDGE_COMMAND_DEFAULT_TIMEOUT_MS }).toBe(true);
    expect(await chrome.page.locator('h1').textContent()).toBe('Login');
  } finally {
    await chrome.page.evaluate(() => (window as any).finishPendingRender?.());
  }
}, 90_000);
