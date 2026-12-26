/** The Bridge's field read and write (`apps/bridge/src/actions/page-fields.ts`)
 *  in real Chrome, through BOTH executors the extension runs: the ordinary one,
 *  which finds the tab by pattern, and the reviewed one, bound to a Chrome
 *  documentId. chrome.scripting serializes the functions into the page exactly
 *  as the shipped Bridge does, so a function that leaned on anything outside
 *  itself would fail here, which no unit test can show.
 *
 *  ⚠ The editors are stand-ins: a plain contenteditable; one that applies input
 *  itself from `beforeinput` and renders its model afterwards (the Lexical /
 *  Slate shape); one that lets the browser edit and reads the page back on
 *  `input` (the Quill / ProseMirror shape); and one that will not take input.
 *  They prove the text reaches each kind of model and that a refused write is
 *  reported. They are not X's or LinkedIn's composers, which this never loads.
 *
 *  ⛔ The `beforeinput` model check is the one that caught a false success: with
 *  only the browser's insert command, Chrome sends no `beforeinput`, so that
 *  editor's model stayed empty while the page showed the text and the fill
 *  reported `filled`. */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BRIDGE_INSPECT_OUTPUT_KEYS, BRIDGE_PRESS_OUTPUT_KEYS, type BridgeCommand, type BridgeIngredientRef, type BridgeResult } from '@recued/contracts';
import { createReviewedBrowserFixture } from './d-261-browser-fixture.js';

/** A Bridge answer as a check that page content is absent reads it: without the command id and the time
 *  Recued generates around it. The id is a random UUID, and the sweep at `820a2e263` failed when one,
 *  `b65e4111-…`, held "4111", the card number's start; a read taking 4,111 ms would do the same. */
const pageContentOf = (result: BridgeResult): string =>
  JSON.stringify({ ...result, command_id: undefined, duration_ms: undefined });

const FIELDS = `<!doctype html><html><body>
<input id="name" value="Ada">
<textarea id="notes">initial text</textarea>
<select id="stage"><option value="">Choose</option><option value="appt" label="Appointment scheduled">Appointment record</option>
  <option value="won" label="Closed won" selected>Completion record</option></select>
<select id="tags" multiple><option value="a">Alpha</option><option value="b" selected>Beta</option>
  <option value="c">Gamma</option></select>
<select id="refusing-select"><option value="old" selected>Old</option><option value="new">New</option></select>
<select id="restricted"><option value="ok" selected>Allowed</option><option value="locked" disabled>Locked</option>
  <option value="secret" hidden>Private hidden choice</option><option value="a">Same label</option><option value="b">Same label</option></select>
<input type="checkbox" id="refusing-check">
<input type="checkbox" id="vip">
<input type="radio" name="tier" id="gold" checked><input type="radio" name="tier" id="silver">
<input type="password" id="pw" value="hunter2">
<input type="hidden" id="csrf" value="token-123">
<input id="card" autocomplete="billing cc-number" value="4111111111111111">
<input type="number" id="amount">
<input type="file" id="upload">
<div id="label">Hello <b>world</b></div>
<div id="plain" contenteditable="true"><p>old text</p></div>
<div id="framework" contenteditable="true"></div>
<div id="mirroring" contenteditable="true"><p>draft</p></div>
<div id="refusing" contenteditable="true">keep</div>
<script>
  // What a person typed after load: the value no longer matches the markup.
  document.querySelector('#notes').value = 'typed later';
  document.querySelector('#tags').options[2].selected = true;
  // An editor that applies input itself: it keeps its own model, cancels the
  // browser's edit and renders the model afterwards.
  const framework = document.querySelector('#framework');
  window.frameworkModel = '';
  framework.addEventListener('beforeinput', event => {
    event.preventDefault();
    window.frameworkModel = event.inputType.startsWith('delete') ? '' : (event.data ?? '');
    setTimeout(() => { framework.textContent = window.frameworkModel; }, 0);
  });
  // An editor that lets the browser edit, then reads its model back from the page.
  const mirroring = document.querySelector('#mirroring');
  window.mirroredModel = 'draft';
  mirroring.addEventListener('input', () => { window.mirroredModel = mirroring.innerText; });
  // An editor that will not take the input, and puts its text back.
  const refusing = document.querySelector('#refusing');
  refusing.addEventListener('beforeinput', event => event.preventDefault());
  refusing.addEventListener('input', () => setTimeout(() => { refusing.textContent = 'keep'; }, 0));
  // The page's own handlers, as a framework's would be.
  window.heard = [];
  document.querySelector('#refusing-select').addEventListener('change', () => setTimeout(() => {
    document.querySelector('#refusing-select').value = 'old';
  }, 0));
  document.querySelector('#refusing-check').addEventListener('change', () => setTimeout(() => {
    document.querySelector('#refusing-check').checked = false;
  }, 0));
  for (const id of ['name', 'stage', 'tags', 'vip']) {
    document.getElementById(id).addEventListener('change', () => window.heard.push(id));
  }
</script></body></html>`;

/** D-335 slice I — what a click is: the page records every event each button
 *  hears, in order, with where it landed. */
const CLICKS = `<!doctype html><html><head><title>Clicks</title><style>body { margin: 0 }</style></head><body>
<button id="plain" style="position:absolute;left:20px;top:20px;width:120px;height:40px">Plain</button>
<div id="pressmenu" tabindex="0" style="position:absolute;left:20px;top:80px;width:160px;height:30px">Choose</div>
<ul id="menu" hidden><li>Option A</li></ul>
<button id="covered" style="position:absolute;left:20px;top:140px;width:120px;height:40px">Covered</button>
<div id="cover" role="dialog" aria-label="Accept cookies"
  style="position:absolute;left:0;top:130px;width:300px;height:60px;background:rgba(0,0,0,0.5)">Cookies</div>
<button id="off" disabled style="position:absolute;left:20px;top:220px;width:120px;height:40px">Off</button>
<button id="icon" style="position:absolute;left:200px;top:20px;width:80px;height:40px;padding:0"><span id="glyph"
  style="display:inline-block;width:80px;height:40px">*</span></button>
<button id="unseen" style="display:none">Unseen</button>
<button id="far" style="position:absolute;left:20px;top:2400px;width:120px;height:40px">Far</button>
<div style="height:3000px"></div>
<script>
  window.events = [];
  const TYPES = ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove', 'pointerdown',
    'mousedown', 'focus', 'pointerup', 'mouseup', 'click'];
  for (const id of ['plain', 'covered', 'off', 'icon', 'glyph', 'unseen', 'far']) {
    for (const type of TYPES) {
      document.getElementById(id).addEventListener(type, event => window.events.push(
        [id, event.type, event.isTrusted, Math.round(event.clientX ?? -1), Math.round(event.clientY ?? -1)]));
    }
  }
  // A widget that opens on the press, as many app menus and lists do.
  document.querySelector('#pressmenu').addEventListener('mousedown', () => { document.querySelector('#menu').hidden = false; });
</script></body></html>`;

/** D-335 slice I — React's value tracking, as react-dom's
 *  inputValueTracking.js does it: the element keeps the last value it was
 *  given on itself, and an input event whose value matches it is dropped, so
 *  the app's state (here a mirror) never hears of it. A stand-in, like the
 *  editors above: it is that mechanism, not React. Also a field that puts its
 *  own value back. */
const TRACKED = `<!doctype html><html><head><title>Tracked</title></head><body>
<input id="tracked"><textarea id="tracked-notes"></textarea><output id="state"></output>
<input id="locked" value="fixed">
<script>
  window.appState = {};
  for (const [id, proto] of [['tracked', HTMLInputElement.prototype], ['tracked-notes', HTMLTextAreaElement.prototype]]) {
    const field = document.getElementById(id);
    const own = Object.getOwnPropertyDescriptor(proto, 'value');
    let last = own.get.call(field);
    Object.defineProperty(field, 'value', { configurable: true,
      get() { return own.get.call(this); },
      set(next) { last = String(next); own.set.call(this, next); } });
    field.addEventListener('input', () => {
      const now = own.get.call(field);
      if (now === last) return;
      last = now;
      window.appState[id] = now;
    });
  }
  const locked = document.querySelector('#locked');
  locked.addEventListener('input', () => { locked.value = 'fixed'; });
</script></body></html>`;

const SUBMITTERS = `<!doctype html><html><body>
<form id="permit">
  <input name="number" required>
  <button id="publish" type="submit">Publish</button>
</form>
<button id="draft" type="submit" form="permit" formnovalidate>Save draft</button>
<form id="quick">
  <input name="number" required>
  <input name="note" id="note">
  <input id="quick-draft" type="submit" value="Save draft" formnovalidate>
</form>
<script>
window.submissions = [];
window.invalidFields = [];
document.addEventListener('invalid', event => window.invalidFields.push(event.target.name), true);
document.addEventListener('submit', event => {
  event.preventDefault();
  window.submissions.push([event.submitter.id, Object.fromEntries(new FormData(event.target, event.submitter))]);
});
</script></body></html>`;

/** D-335 slice Z, D-423 P3c — fields the owner's secrets go into, on a site that marks none of them: one field, a password with a
 *  "Show" button, a code in a row of boxes (one row hears `input`, one hears the keys), and a field too short for the code. Among
 *  the boxes of two rows stands one more that nobody sees, as sites set it for robots. */
const box = (row: string, n: number) => `<input id="${row}${n}" class="${row}" aria-label="Digit ${n}" maxlength="1" inputmode="numeric">`;
const UNSEEN: Readonly<Record<string, string>> = { a: 'style="display:none"', k: 'aria-hidden="true"' };
const row = (name: string) => [1, 2, 3, 0, 4, 5, 6].map((n) => (n > 0 ? box(name, n) : `<input id="${name}0" maxlength="1" inputmode="numeric" ${UNSEEN[name]}>`)).join('');
const CODES = `<!doctype html><html><head><title>Confirm</title></head><body>
<form><label>Security code <input id="code" name="code"></label></form>
<form><label>Password <input id="pass" type="password" name="pass"></label><button type="button" id="show">Show</button></form>
<form><fieldset><legend>Code from your bank</legend>${row('a')}</fieldset><label>Initial <input id="initial" maxlength="1"></label></form>
<form><fieldset><legend>Code from your email</legend>${row('k')}</fieldset></form>
<form><div>${[1, 2, 3].map((n) => `<span>${box('g', n)}</span>`).join('')}</div>-<div>${[4, 5, 6].map((n) => `<span>${box('g', n)}</span>`).join('')}</div></form>
<form><label>Short <input id="short" maxlength="4"></label></form>
<script>
  document.querySelector('#show').addEventListener('click', () => { document.querySelector('#pass').type = 'text'; });
  window.entered = {};
  for (const name of ['a', 'k', 'g']) {
    const boxes = [...document.querySelectorAll('.' + name)];
    const took = () => { window.entered[name] = boxes.map(one => one.value).join(''); };
    boxes.forEach((one, at) => {
      if (name !== 'k') one.addEventListener('input', () => { if (one.value) boxes[at + 1]?.focus(); took(); });
      else one.addEventListener('keydown', event => {
        if (!/^\\d$/.test(event.key)) return;
        event.preventDefault(); one.value = event.key; boxes[at + 1]?.focus(); took();
      });
    });
  }
</script></body></html>`;

const OWNER = '<!doctype html><html data-recued-owner-surface><body><input id="draft" value="pending review"></body></html>';

const PATHS = ['ordinary', 'reviewed'] as const;
type Path = typeof PATHS[number];

describe('Bridge field read and write in real Chrome', () => {
  let server: Server | undefined;
  let base = '';
  let target = '';
  let ingredient: BridgeIngredientRef;
  let browser: Awaited<ReturnType<typeof createReviewedBrowserFixture>> | undefined;
  let witnessedForm: { destination: string; abandoned: boolean; requests: string[] } | undefined;
  let popupRequests: string[] | undefined;

  // ⚠ 240s: the fixture bounds Chrome's MV3 worker start at 180s with a named
  // error, and an outer bound below that would hide it (see the fixture).
  beforeAll(async () => {
    server = createServer((request, response) => {
      const witness = witnessedForm;
      if (witness && (request.url === '/witnessed-form' || request.url === '/separate-navigation')) {
        witness.requests.push(`${request.method} ${request.url}`);
        request.resume();
        request.on('end', () => {
          if (request.url === '/witnessed-form' && witness.abandoned) response.writeHead(204).end();
          else response.writeHead(303, { location: witness.destination }).end();
        });
        return;
      }
      if (request.url === '/popup-reuse-receipt' || request.url === '/popup-reuse-receipt?other=1') {
        const chunks: Buffer[] = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('end', () => {
          const body = Buffer.concat(chunks).toString();
          popupRequests?.push(body);
          if (request.url?.endsWith('?other=1') && body !== 'entry=Other') {
            response.writeHead(204).end();
          } else response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Submission accepted</h1>');
        });
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html',
        ...(request.url === '/enforce-form-policy' ? { 'content-security-policy': "form-action 'none'" } : {}),
        ...(request.url === '/report-form-policy' ? { 'content-security-policy-report-only': "form-action 'none'" } : {}) });
      const pages: Record<string, string> = { '/owner': OWNER, '/clicks': CLICKS, '/tracked': TRACKED, '/submitters': SUBMITTERS, '/codes': CODES };
      if (request.url === '/popup-holder') {
        response.end('<!doctype html><h1>Waiting for submission</h1>');
        return;
      }
      if (request.url === '/popup-form?reuse' || request.url === '/popup-form?reuse-other') {
        const decoy = request.url.endsWith('-other');
        const action = '/popup-reuse-receipt' + (decoy ? '?other=1' : '');
        response.end('<!doctype html><form id="first" method="post" target="report" action="' + action + '">'
          + '<input id="entry" name="entry" value="Dock"><button>Dispatch</button></form>'
          + (decoy ? '<form hidden id="second" method="post" target="report" action="' + action + '">'
            + '<input name="entry" value="Other"></form><script>document.querySelector("#first").addEventListener("submit",'
            + '()=>setTimeout(()=>document.querySelector("#second").requestSubmit(),80));</script>' : ''));
        return;
      }
      if (request.url === '/popup-form' || request.url === '/popup-form?close') {
        const action = request.url.endsWith('?close') ? '/popup-close' : '/popup-transition';
        response.end('<form method="post" target="_blank" action="' + action + '">'
          + '<input id="entry" name="entry" value="Dock"><button>Dispatch</button></form>');
        return;
      }
      if (request.url === '/popup-transition' || request.url === '/popup-result' || request.url === '/popup-close') {
        popupRequests?.push(`${request.method} ${request.url}`);
        if (request.url === '/popup-close') {
          response.end('<!doctype html><title>Form accepted</title><script>setTimeout(() => window.close(), 75)</script>');
        } else if (request.url === '/popup-transition') {
          response.end('<!doctype html><title>Form accepted</title>'
            + '<script>setTimeout(() => location.assign("/popup-result"), 75)</script>');
        } else response.end('<!doctype html><title>Receipt</title><h1>Dispatch receipt</h1>');
        return;
      }
      if (request.url === '/late-form-receipt') {
        setTimeout(() => response.end('<title>Receipt</title><h1>Received</h1>'), 150);
        return;
      }
      response.end(pages[request.url ?? ''] ?? FIELDS);
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('no page server port');
    base = `http://127.0.0.1:${address.port}`;
    target = `${base}/*`;
    ingredient = { publisher_id: 'fixture', slug: 'page-fields', version: '1', surface_kind: 'authoring',
      domain_allowlist: [target], domain_allowlist_signature: '' };
    browser = await createReviewedBrowserFixture('about:blank');
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise(resolve => server ? server.close(resolve) : resolve(undefined));
  }, 120_000);

  /** A fresh page, granted, and a way to send it read and fill commands through
   *  one executor. `reset` clears grants too, so grant after it. */
  const open = async (path: Path, at = '/fields') => {
    const fixture = browser!;
    await fixture.reset(base + at);
    await fixture.grant(ingredient);
    const reviewed = path === 'reviewed'
      ? (await fixture.documents()).find(document => document.url === base + at)
      : undefined;
    if (path === 'reviewed' && !reviewed) throw new Error(`the bridge did not inventory ${at}`);
    const send = async (action: 'read_dom' | 'fill' | 'click' | 'press' | 'inspect' | 'submit', args: Record<string, unknown>,
      additionalOutputs: readonly string[] = []) => {
      const keys = { read_dom: ['text'], fill: ['filled'], click: ['clicked'], press: ['pressed'], inspect: BRIDGE_INSPECT_OUTPUT_KEYS,
        submit: ['submitted', 'filled'] };
      const command: BridgeCommand = { command_id: randomUUID(), recipe_run_id: 'page-fields', step_id: 'field',
        ingredient, action, target_domain_pattern: target, args,
        expects_output_keys: [...keys[action], ...additionalOutputs], timeout_ms: 30_000,
        idempotency_key: randomUUID(), ...(reviewed ? { reviewed_document: reviewed } : {}) };
      return (path === 'reviewed' ? await fixture.command(command) : await fixture.ordinaryCommand(command)).result;
    };
    return {
      page: fixture.page,
      send,
      read: (selector: string) => send('read_dom', { selector }),
      fill: (selector: string, value: string) => send('fill', { selector, value }),
      click: (selector: string) => send('click', { selector }),
      heard: () => fixture.page.evaluate(() => (window as unknown as { heard: string[] }).heard),
    };
  };

  it.each(PATHS)('%s: a form field reads as what it holds, everything else as its text', async path => {
    const { read } = await open(path);
    expect(await read('#name')).toMatchObject({ status: 'ok', outputs: { text: 'Ada' } });
    // innerText of a textarea is its markup; the value is what was typed.
    expect(await read('#notes')).toMatchObject({ status: 'ok', outputs: { text: 'typed later' } });
    expect(await read('#stage')).toMatchObject({ status: 'ok', outputs: { text: 'Closed won' } });
    expect(await read('#tags')).toMatchObject({ status: 'ok', outputs: { text: 'Beta\nGamma' } });
    expect(await read('#vip')).toMatchObject({ status: 'ok', outputs: { text: 'false' } });
    expect(await read('#gold')).toMatchObject({ status: 'ok', outputs: { text: 'true' } });
    expect(await read('#label')).toMatchObject({ status: 'ok', outputs: { text: 'Hello world' } });
    expect(await read('#absent')).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
  }, 60_000);

  it.each(PATHS)('%s: a password, hidden or card field is never read', async path => {
    const { read } = await open(path);
    for (const selector of ['#pw', '#csrf', '#card']) {
      const result = await read(selector);
      expect(result, selector).toMatchObject({ status: 'error', error: { code: 'field_protected' } });
      expect(result.outputs, selector).toBeUndefined();
      expect(pageContentOf(result), selector).not.toMatch(/hunter2|token-123|4111/);
    }
  }, 60_000);

  it.each(PATHS)('%s: inputs, lists and checkboxes take a value the page hears', async path => {
    const { fill, page, heard, send } = await open(path);
    expect(await fill('#name', 'Grace')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await page.locator('#name').inputValue()).toBe('Grace');
    // A list takes an option by its value or by the text a person sees.
    expect(await fill('#stage', 'appt')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#stage').inputValue()).toBe('appt');
    expect(await fill('#stage', 'Closed won')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#stage').inputValue()).toBe('won');
    expect(await fill('#stage', 'Appointment record')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#stage').inputValue()).toBe('appt');
    expect(await fill('#tags', 'Alpha\nGamma')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#tags option:checked').evaluateAll(options =>
      options.map(option => (option as HTMLOptionElement).value))).toEqual(['a', 'c']);
    expect(await fill('#vip', 'true')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#vip').isChecked()).toBe(true);
    for (const [selector, value] of [['#stage', 'appt'], ['#vip', 'true']]) {
      expect(await send('fill', { selector, value }, ['selection_unchanged']))
        .toMatchObject({ status: 'ok', outputs: { filled: true, selection_unchanged: true } });
    }
    expect(await fill('#stage', 'appt')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await fill('#amount', '12.5')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#amount').inputValue()).toBe('12.5');
    expect(await heard()).toEqual(['name', 'stage', 'stage', 'stage', 'tags', 'vip']);
  }, 60_000);

  it('ordinary: an explicit draft submitter and a default draft submitter can skip validation', async () => {
    const { page, send } = await open('ordinary', '/submitters');
    await browser!.discovered(base + '/submitters');
    const inspected = await send('inspect', {});
    expect(inspected.status, JSON.stringify(inspected.error)).toBe('ok');
    const submit = (selector: string, value?: string) => send('submit', {
      page: inspected.outputs!.page, selector, ...(value !== undefined ? { value } : {}),
    }, ['submit_attempted']);
    const publish = await submit('#publish');
    expect(publish.status).toBe('error');
    expect(publish.error?.message).toContain('The form was not sent: number:');
    expect(await submit('#draft')).toMatchObject({ status: 'ok', outputs: { submit_attempted: true } });
    const typedDraft = await submit('#note', 'Hold for dispatch');
    expect(typedDraft, JSON.stringify(typedDraft.error)).toMatchObject({ status: 'ok', outputs: { filled: true, submit_attempted: true } });
    const state = await page.evaluate(() => {
      const fixture = window as unknown as { submissions: unknown[]; invalidFields: string[] };
      return { submissions: fixture.submissions, invalid: fixture.invalidFields };
    });
    expect(state).toEqual({ submissions: [['draft', { number: '' }], ['quick-draft', { number: '', note: 'Hold for dispatch' }]],
      invalid: ['number'] });
  }, 60_000);

  it.each([
    { label: 'a canceled click', synthetic: false, combined: false },
    { label: 'a synthetic submit event', synthetic: true, combined: false },
    { label: 'a canceled trusted submit', canceledSubmit: true, combined: false },
    { label: 'a canceled click after filling', synthetic: false, combined: true },
    { label: 'a canceled click for a caller without attempt receipts', synthetic: false, combined: false, legacy: true },
  ])('ordinary: $label leaves native submission unconfirmed', async ({ synthetic, canceledSubmit, combined, legacy }) => {
    const { page, send } = await open('ordinary');
    const name = page.locator('#name');
    const events = await name.evaluateHandle((input: HTMLInputElement, { dispatchSynthetic, cancelOnSubmit }) => {
      const form = document.createElement('form');
      input.before(form);
      form.append(input);
      const button = document.createElement('button');
      button.textContent = 'Submit';
      form.append(button);
      const state = { clicks: 0, trustedSubmits: [] as boolean[] };
      button.addEventListener('click', event => {
        state.clicks += 1;
        if (!cancelOnSubmit) event.preventDefault();
        if (dispatchSynthetic) form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: button }));
      });
      window.addEventListener('submit', event => {
        if (event.target !== form) return;
        event.preventDefault();
        state.trustedSubmits.push(event.isTrusted);
      });
      return state;
    }, { dispatchSynthetic: synthetic, cancelOnSubmit: canceledSubmit });
    const inspected = await send('inspect', {});
    expect(inspected.status, JSON.stringify(inspected.error)).toBe('ok');
    const outcome = await send('submit', { page: inspected.outputs!.page, selector: '#name',
      ...(combined ? { value: 'Ada Lovelace' } : {}) }, legacy ? [] : ['submit_attempted']);
    if (legacy) expect(outcome).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    else {
      expect(outcome).toMatchObject({ status: 'ok', outputs: { submit_attempted: true, ...(combined ? { filled: true } : {}) } });
      expect(outcome.outputs?.submitted).toBeUndefined();
    }
    expect(await events.jsonValue()).toEqual({ clicks: 1, trustedSubmits: canceledSubmit ? [true] : synthetic ? [false] : [] });
    expect(await name.inputValue()).toBe(combined ? 'Ada Lovelace' : 'Ada');
  }, 60_000);

  it('ordinary: reports a dialog closure from a selector-only click', async () => {
    const { page, send } = await open('ordinary');
    await page.evaluate(() => {
      document.body.innerHTML = '<dialog open id="dialog"><form method="dialog"><button id="accept" value="yes">'
        + 'Accept</button></form></dialog>';
    });
    const result = await send('click', { selector: '#accept' }, ['sent', 'form_dialog_closed']);
    expect(result).toMatchObject({ status: 'ok', outputs: { clicked: true, form_dialog_closed: true } });
    expect(result.outputs?.sent).toBeUndefined();
    expect(await page.locator('#dialog').evaluate((dialog: HTMLDialogElement) =>
      ({ open: dialog.open, reply: dialog.returnValue }))).toEqual({ open: false, reply: 'yes' });
  }, 60_000);

  it('ordinary: reports only an attempt when a formdata handler detaches the submitting form', async () => {
    const { page, send } = await open('ordinary');
    await page.evaluate(() => {
      document.body.innerHTML = '<form id="dispatch" action="/fields" target="receipt"><input name="id" value="North">'
        + '<button>Send</button></form><iframe id="receipt" name="receipt"></iframe>';
      const form = document.querySelector('#dispatch')!;
      form.addEventListener('formdata', () => form.remove());
    });
    const inspected = await send('inspect', {});
    expect(inspected.status).toBe('ok');
    const result = await send('submit', { page: inspected.outputs!.page, selector: '#dispatch', watch_ms: 150 },
      ['submit_attempted', 'moved', 'page']);
    expect(result).toMatchObject({ status: 'ok', outputs: { submit_attempted: true, moved: false } });
    expect(result.outputs?.submitted).toBeUndefined();
    expect(await page.locator('#dispatch').count()).toBe(0);
    expect(await page.locator('#receipt').evaluate((frame: HTMLIFrameElement) => frame.contentDocument?.URL)).toBe('about:blank');
  }, 60_000);

  it.each([
    { disposition: 'enforce', path: '/enforce-form-policy' },
    { disposition: 'report', path: '/report-form-policy' },
  ])('ordinary: uses a form-action policy event with $disposition disposition for the receipt', async ({ disposition, path }) => {
    const { page, send } = await open('ordinary', path);
    const violations = await page.evaluateHandle(() => {
      document.body.innerHTML = '<form id="dispatch" action="/fields" target="receipt"><input name="id" value="North">'
        + '<button>Send</button></form><iframe id="receipt" name="receipt"></iframe>';
      const seen: string[] = [];
      window.addEventListener('securitypolicyviolation', event => {
        if (event.isTrusted && event.effectiveDirective === 'form-action') seen.push(event.disposition);
      });
      return seen;
    });
    const inspected = await send('inspect', {});
    expect(inspected.status).toBe('ok');
    const result = await send('submit', { page: inspected.outputs!.page, selector: '#dispatch' }, ['submit_attempted', 'problem']);
    await expect.poll(() => violations.jsonValue()).toEqual([disposition]);
    if (disposition === 'enforce') {
      expect(result).toMatchObject({ status: 'ok', outputs: {
        submit_attempted: true, problem: expect.stringContaining('Content Security Policy'),
      } });
      expect(result.outputs?.submitted).toBeUndefined();
      expect(await page.locator('#receipt').evaluate((frame: HTMLIFrameElement) => frame.contentDocument?.URL)).toBe('about:blank');
    } else {
      expect(result).toMatchObject({ status: 'ok', outputs: { submitted: true } });
      expect(result.outputs?.submit_attempted).toBeUndefined();
      await page.frameLocator('#receipt').locator('#name').waitFor();
    }
    expect(result.outputs?.form_outcome_watch).toBeUndefined();
  }, 60_000);

  it.each([
    { target: 'self', precommit: false },
    { target: 'receipt', precommit: false },
    { target: 'self', precommit: true },
  ])('ordinary: reports only an attempt when the $target form navigation stops before commit (precommit $precommit)', async ({ target, precommit }) => {
    const { page, send } = await open('ordinary');
    await page.evaluate(frameTarget => {
      document.body.innerHTML = '<form id="dispatch" method="post" action="/late-form-receipt">'
        + '<input name="reference" value="Dock"><button id="send">Send</button></form>'
        + '<iframe id="receipt" name="receipt" src="/fields?awaiting"></iframe>';
      document.querySelector<HTMLFormElement>('form')!.target = frameTarget;
    }, target === 'self' ? '_self' : target);
    await page.frameLocator('#receipt').locator('#name').waitFor();
    const sightings = await page.evaluateHandle(({ destination, rejecting }) => {
      const view = destination === 'self' ? window : document.querySelector<HTMLIFrameElement>('#receipt')!.contentWindow!;
      const navigation = (view as Window & { navigation: EventTarget }).navigation;
      const seen: Array<{ source: string | undefined; trusted: boolean }> = [];
      navigation.addEventListener('navigate', received => {
        const event = received as Event & { sourceElement?: Element;
          intercept: (options: { precommitHandler: () => Promise<never> }) => void };
        if (event.sourceElement?.id !== 'send') return;
        seen.push({ source: event.sourceElement.id, trusted: event.isTrusted });
        if (rejecting) event.intercept({ precommitHandler: () => Promise.reject(new DOMException('Not proceeding', 'AbortError')) });
        else event.preventDefault();
      });
      return seen;
    }, { destination: target, rejecting: precommit });
    const inspected = await send('inspect', {});
    expect(inspected.status).toBe('ok');
    const result = await send('submit', { page: inspected.outputs!.page, selector: '#dispatch' }, ['submit_attempted']);
    expect(result).toMatchObject({ status: 'ok', outputs: { submit_attempted: true } });
    expect(result.outputs?.submitted).toBeUndefined();
    expect(result.outputs?.form_outcome_watch).toBeUndefined();
    expect(await sightings.jsonValue()).toEqual([{ source: 'send', trusted: true }]);
    expect(page.url()).toBe(`${base}/fields`);
    expect(await sightings.evaluate(() => document.querySelector<HTMLIFrameElement>('#receipt')!.contentDocument?.URL))
      .toBe(`${base}/fields?awaiting`);
  }, 60_000);

  it.each([false, true])('ordinary: checks the witnessed form across a cross-origin redirect with abandoned=$0', async abandoned => {
    const fixture = browser!;
    const landing = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<title>Receipt</title><h1>Dispatch receipt</h1>');
    });
    await new Promise<void>(resolve => landing.listen(0, '127.0.0.1', resolve));
    const destination = `http://127.0.0.1:${(landing.address() as { port: number }).port}/receipt`;
    const requests: string[] = [];
    witnessedForm = { destination, abandoned, requests };
    try {
      const pattern = 'http://*/*';
      const grant = { ...ingredient, domain_allowlist: [pattern] };
      await fixture.reset(base + '/fields');
      await fixture.grant(grant);
      await fixture.page.evaluate(abandoned => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-same-origin allow-forms allow-top-navigation');
        frame.srcdoc = '<form method="post" action="/witnessed-form" target="_top">'
          + '<input id="entry" name="entry" value="Dock"><button id="send">Dispatch</button></form>';
        if (abandoned) frame.addEventListener('load', () => {
          frame.contentDocument!.querySelector('form')!.addEventListener('submit', () => {
            setTimeout(() => location.assign('/separate-navigation'), 200);
          }, { once: true });
        }, { once: true });
        document.body.replaceChildren(frame);
      }, abandoned);
      await fixture.page.frameLocator('iframe').locator('#entry').focus();
      const send = async (action: 'inspect' | 'press', args: Record<string, unknown>, expects_output_keys: readonly string[]) => {
        const { result } = await fixture.ordinaryCommand({ command_id: randomUUID(), recipe_run_id: 'page-fields', step_id: 'field',
          ingredient: grant, action, target_domain_pattern: pattern, args,
          expects_output_keys: [...expects_output_keys], timeout_ms: 20_000, idempotency_key: randomUUID() });
        return result;
      };
      const source = await send('inspect', {}, BRIDGE_INSPECT_OUTPUT_KEYS);
      expect(source.status).toBe('ok');
      const result = await send('press', { page: source.outputs!.page, selector: ':focus', key: 'Enter', watch_ms: 650 },
        BRIDGE_PRESS_OUTPUT_KEYS);
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter', url: destination, moved: true,
        ...(abandoned ? { submit_attempted: true } : { sent: true }) } });
      expect(result.outputs?.[abandoned ? 'sent' : 'submit_attempted']).toBeUndefined();
      expect(await fixture.page.evaluate(() =>
        (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).redirectCount)).toBe(0);
      expect(requests).toEqual(abandoned ? ['POST /witnessed-form', 'GET /separate-navigation'] : ['POST /witnessed-form']);
    } finally {
      witnessedForm = undefined;
      await new Promise<void>(resolve => landing.close(() => resolve()));
    }
  }, 60_000);

  it.each([false, true])('ordinary: attributes a popup receipt before it changes pages with blocked=$0', async blocked => {
    const { page, send } = await open('ordinary');
    const requests: string[] = [];
    popupRequests = requests;
    try {
      await page.evaluate(blocked => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', blocked ? 'allow-forms allow-same-origin allow-scripts'
          : 'allow-forms allow-same-origin allow-scripts allow-popups');
        frame.src = '/popup-form';
        if (blocked) frame.addEventListener('load', () => {
          const form = frame.contentDocument!.querySelector('form')!;
          form.rel = 'noreferrer';
          form.addEventListener('submit', () => {
            // A separate visit to the form address can commit the same two URLs.
            setTimeout(() => window.open('/popup-transition', '_blank', 'noreferrer'), 90);
          }, { once: true });
        }, { once: true });
        document.body.replaceChildren(frame);
      }, blocked);
      await page.frameLocator('iframe').locator('#entry').focus();
      const source = await send('inspect', {});
      expect(source.status).toBe('ok');
      const result = await send('press', { page: source.outputs!.page, selector: ':focus', key: 'Enter', watch_ms: 650,
        send_watch_ms: 700 }, BRIDGE_PRESS_OUTPUT_KEYS.filter(key => key !== 'pressed'));
      const destination = base + '/popup-result';
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter',
        opened_tabs: [{ url: destination }], ...(blocked ? { submit_attempted: true } : { sent: true }) } });
      expect(result.outputs?.[blocked ? 'sent' : 'submit_attempted']).toBeUndefined();
      expect(requests).toEqual([`${blocked ? 'GET' : 'POST'} /popup-transition`, 'GET /popup-result']);
    } finally {
      popupRequests = undefined;
    }
  }, 60_000);

  it('ordinary: keeps a form receipt when its confirmed popup closes', async () => {
    const { page, send } = await open('ordinary');
    const requests: string[] = [];
    popupRequests = requests;
    try {
      await page.evaluate(() => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-forms allow-same-origin allow-scripts allow-popups');
        frame.src = '/popup-form?close';
        document.body.replaceChildren(frame);
      });
      await page.frameLocator('iframe').locator('#entry').focus();
      const source = await send('inspect', {});
      expect(source.status).toBe('ok');
      const result = await send('press', { page: source.outputs!.page, selector: ':focus', key: 'Enter', watch_ms: 650,
        send_watch_ms: 700 }, BRIDGE_PRESS_OUTPUT_KEYS.filter(key => key !== 'pressed'));
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter', sent: true } });
      expect(result.outputs?.submit_attempted).toBeUndefined();
      expect(result.outputs?.opened_tabs).toBeUndefined();
      expect(requests).toEqual(['POST /popup-close']);
      expect(page.context().pages().filter(tab => tab !== page && !tab.isClosed())).toEqual([]);
    } finally {
      popupRequests = undefined;
    }
  }, 60_000);

  it.each([false, true])('ordinary: attributes a reused popup to the submitting form with a later form=$0', async laterForm => {
    const { page, send } = await open('ordinary');
    const requests: string[] = [];
    popupRequests = requests;
    try {
      await page.evaluate(later => {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-forms allow-same-origin allow-scripts allow-popups');
        frame.src = '/popup-form?reuse' + (later ? '-other' : '');
        document.body.replaceChildren(frame);
      }, laterForm);
      const entry = page.frameLocator('iframe').locator('#entry');
      await entry.focus();
      const source = await send('inspect', {});
      expect(source.status).toBe('ok');
      const creating = page.context().waitForEvent('page');
      await entry.evaluate(() => { window.open('/popup-holder', 'report'); });
      const holder = await creating;
      await holder.getByText('Waiting for submission').waitFor();
      await page.bringToFront();
      await entry.focus();
      const result = await send('press', { page: source.outputs!.page, selector: ':focus', key: 'Enter', watch_ms: 650,
        send_watch_ms: 700 }, BRIDGE_PRESS_OUTPUT_KEYS.filter(key => key !== 'pressed'));
      await holder.getByText('Submission accepted').waitFor();
      expect(page.context().pages().filter(tab => tab !== page)).toEqual([holder]);
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter',
        ...(laterForm ? { submit_attempted: true } : { sent: true }) } });
      expect(result.outputs?.[laterForm ? 'sent' : 'submit_attempted']).toBeUndefined();
      expect(result.outputs?.opened_tabs).toBeUndefined();
      expect(requests).toEqual(laterForm ? ['entry=Dock', 'entry=Other'] : ['entry=Dock']);
    } finally {
      popupRequests = undefined;
    }
  }, 60_000);

  it('ordinary: confirms a submission into a named popup after their opener closes', async () => {
    const { page, send } = await open('ordinary');
    const requests: string[] = [];
    popupRequests = requests;
    try {
      const formTab = page.context().waitForEvent('page');
      await page.evaluate(() => { window.open('/popup-form?reuse', 'dispatch'); });
      const source = await formTab;
      await source.locator('#entry').waitFor();
      await page.bringToFront();
      const receiptTab = page.context().waitForEvent('page');
      await page.evaluate(() => { window.open('/popup-holder', 'report'); });
      const holder = await receiptTab;
      await holder.getByText('Waiting for submission').waitFor();
      await page.close();
      await source.bringToFront();
      await source.locator('#entry').focus();
      const address = (await browser!.documents([target])).find(document => document.url === source.url());
      if (!address) throw new Error('The Bridge could not identify the form tab');
      const result = await send('press', { page: `${address.tab_id}:${address.document_id}`, selector: ':focus',
        key: 'Enter', watch_ms: 650, send_watch_ms: 700 }, BRIDGE_PRESS_OUTPUT_KEYS.filter(key => key !== 'pressed'));
      await holder.getByText('Submission accepted').waitFor();
      expect(requests).toEqual(['entry=Dock']);
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter', sent: true } });
      expect(result.outputs?.submit_attempted).toBeUndefined();
      expect(result.outputs?.opened_tabs).toBeUndefined();
      expect(source.context().pages()).toHaveLength(2);
    } finally {
      popupRequests = undefined;
    }
  }, 60_000);

  it.each([false, true])('ordinary: confirms a form into a blank popup only when it has a navigation entry (reset=$0)', async reset => {
    const { page, send } = await open('ordinary', '/popup-form?reuse');
    const requests: string[] = [];
    popupRequests = requests;
    try {
      const popup = page.context().waitForEvent('page');
      await page.evaluate(url => { window.open(url, 'report'); }, reset ? '/popup-holder' : 'about:blank');
      const holder = await popup;
      if (reset) {
        await holder.getByText('Waiting for submission').waitFor();
        const blank = holder.waitForURL('about:blank');
        await holder.evaluate(() => location.replace('about:blank'));
        await blank;
      }
      await page.bringToFront();
      await page.locator('#entry').focus();
      const source = await send('inspect', {});
      expect(source.status).toBe('ok');
      const result = await send('press', { page: source.outputs!.page, selector: ':focus', key: 'Enter', watch_ms: 650,
        send_watch_ms: 700 }, BRIDGE_PRESS_OUTPUT_KEYS.filter(key => key !== 'pressed'));
      await holder.getByText('Submission accepted').waitFor();
      expect(requests).toEqual(['entry=Dock']);
      expect(result).toMatchObject({ status: 'ok', outputs: { pressed: 'Enter',
        ...(reset ? { sent: true } : { submit_attempted: true }) } });
      expect(result.outputs?.[reset ? 'submit_attempted' : 'sent']).toBeUndefined();
      expect(result.outputs?.opened_tabs).toBeUndefined();
      expect(page.context().pages()).toHaveLength(2);
    } finally {
      popupRequests = undefined;
    }
  }, 60_000);

  it('ordinary: keeps a real named-frame receipt when the finished navigation event is canceled late', async () => {
    const { page, send } = await open('ordinary');
    await page.evaluate(() => {
      document.body.innerHTML = '<form id="dispatch" action="/late-form-receipt" method="post" target="receipt">'
        + '<button id="send">Send</button></form><iframe id="receipt" name="receipt" src="/fields?awaiting"></iframe>';
    });
    await page.frameLocator('#receipt').locator('#name').waitFor();
    const evidence = await page.locator('#receipt').evaluateHandle((frame: HTMLIFrameElement) => {
      const view = frame.contentWindow as Window & { navigation: EventTarget };
      const observed: { prevented?: boolean; aborted?: boolean } = {};
      view.navigation.addEventListener('navigate', received => {
        const event = received as Event & { sourceElement?: Element; signal: AbortSignal };
        if (event.sourceElement?.id !== 'send') return;
        view.setTimeout(() => {
          event.preventDefault();
          observed.prevented = event.defaultPrevented;
          observed.aborted = event.signal.aborted;
        }, 0);
      });
      return observed;
    });
    const inspected = await send('inspect', {});
    expect(inspected.status).toBe('ok');
    const result = await send('submit', { page: inspected.outputs!.page, selector: '#dispatch', watch_ms: 500 },
      ['submit_attempted', 'moved', 'page', 'url']);
    expect(result).toMatchObject({ status: 'ok', outputs: { submitted: true, moved: true, url: `${base}/late-form-receipt` } });
    expect(await evidence.jsonValue()).toEqual({ prevented: true, aborted: false });
    expect(await page.frameLocator('#receipt').getByRole('heading', { name: 'Received' }).textContent()).toBe('Received');
  }, 60_000);

  it('ordinary: a formdata handler can cancel the finished event without stopping the native submission', async () => {
    const { page, send } = await open('ordinary');
    await page.locator('#name').evaluate((input: HTMLInputElement) => {
      const form = document.createElement('form');
      form.id = 'manifest';
      form.action = '/fields';
      input.name = 'entry';
      input.before(form);
      form.append(input);
      let submission: SubmitEvent | undefined;
      form.addEventListener('submit', event => { submission = event; });
      form.addEventListener('formdata', () => {
        if (submission?.eventPhase !== Event.NONE) return;
        submission.preventDefault();
        sessionStorage.setItem('canceled-after-submit', String(submission.defaultPrevented));
      });
    });
    const inspected = await send('inspect', {});
    expect(inspected.status).toBe('ok');
    const result = await send('submit', { page: inspected.outputs!.page, selector: '#manifest' },
      ['submit_attempted', 'page', 'url', 'moved']);
    expect(result).toMatchObject({ status: 'ok', outputs: { submitted: true, moved: true, url: `${base}/fields?entry=Ada` } });
    expect(result.outputs?.submit_attempted).toBeUndefined();
    expect(await page.evaluate(() => sessionStorage.getItem('canceled-after-submit'))).toBe('true');
  }, 60_000);

  it.each(PATHS)('%s: a value the field does not end up holding is reported, not filled', async path => {
    const { fill, page } = await open(path);
    const notApplied = (message: string) => ({ status: 'error', error: { code: 'value_not_applied', message } });
    expect(await fill('#stage', 'Lost')).toMatchObject(notApplied('No option in the list matches the value.'));
    expect(await page.locator('#stage').inputValue()).toBe('won');
    expect(await fill('#vip', 'maybe')).toMatchObject(notApplied('A checkbox or radio button takes true or false.'));
    // A radio button is cleared by choosing another, never by clicking it again.
    expect(await fill('#gold', 'false')).toMatchObject(notApplied('Select another radio button in this group with true; an already selected radio cannot be cleared by clicking it.'));
    expect(await page.locator('#gold').isChecked()).toBe(true);
    expect(await fill('#amount', 'twelve')).toMatchObject(notApplied('The field emptied the value. Check its format.'));
    expect(await fill('#upload', 'C:\\report.pdf')).toMatchObject(notApplied('A file field cannot be typed into.'));
    expect(await fill('#label', 'new')).toMatchObject(notApplied('The element is not a field or an editor.'));
    expect(await page.locator('#label').innerText()).toBe('Hello world');
  }, 60_000);

  it.each(PATHS)('%s: a read-only number stays intact and an editable number ignores maxlength', async path => {
    const { fill, page } = await open(path);
    const amount = page.locator('#amount');
    const edits = await amount.evaluateHandle(field => {
      const input = field as HTMLInputElement;
      input.value = '24';
      input.readOnly = true;
      input.maxLength = 1;
      const values: string[] = [];
      input.addEventListener('input', () => values.push(input.value));
      return values;
    });
    expect(await fill('#amount', '38')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await amount.inputValue()).toBe('24');
    expect(await edits.jsonValue()).toEqual([]);

    await amount.evaluate(field => { (field as HTMLInputElement).readOnly = false; });
    expect(await fill('#amount', '38')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await amount.inputValue()).toBe('38');
    expect(await edits.jsonValue()).toEqual(['38']);
  }, 60_000);

  it.each(PATHS)('%s: bounded text edits keep whole surrogate pairs and normalize textarea line endings', async path => {
    const { fill, page } = await open(path);
    const name = page.locator('#name');
    const events = await name.evaluateHandle(field => {
      (field as HTMLInputElement).maxLength = 3;
      const data: Array<string | null> = [];
      field.addEventListener('beforeinput', event => data.push((event as InputEvent).data));
      field.addEventListener('input', event => data.push((event as InputEvent).data));
      return data;
    });
    expect(await fill('#name', 'AB😀C')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await name.inputValue()).toBe('AB');
    expect(await events.jsonValue()).toEqual(['AB😀C', 'AB']);

    const notes = page.locator('#notes');
    await notes.evaluate(field => { (field as HTMLTextAreaElement).maxLength = 3; });
    expect(await fill('#notes', 'A\r\nB!')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await notes.inputValue()).toBe('A\nB');
  }, 60_000);

  it.each(PATHS)('%s: an email field can veto a replacement even without selection offsets', async path => {
    const { fill, page } = await open(path);
    const email = page.locator('#name');
    const events = await email.evaluateHandle((field: HTMLInputElement) => {
      field.type = 'email';
      field.value = 'dispatch@yard.example';
      const edits: string[] = [];
      field.addEventListener('beforeinput', event => {
        edits.push('beforeinput:' + event.data);
        if (!event.data?.endsWith('@yard.example')) event.preventDefault();
      });
      field.addEventListener('input', () => edits.push('input:' + field.value));
      return edits;
    });
    expect(await fill('#name', 'intake@external.example')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await email.inputValue()).toBe('dispatch@yard.example');
    expect(await fill('#name', 'intake@yard.example')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await email.inputValue()).toBe('intake@yard.example');
    expect(await events.jsonValue()).toEqual([
      'beforeinput:intake@external.example', 'beforeinput:intake@yard.example', 'input:intake@yard.example',
    ]);
  }, 60_000);

  it.each(PATHS)('%s: checked writes are idempotent, select radio groups, and detect asynchronous refusal', async path => {
    const { fill, page, heard } = await open(path);
    expect(await fill('#vip', 'true')).toMatchObject({ status: 'ok' });
    expect(await fill('#vip', 'true')).toMatchObject({ status: 'ok' });
    expect((await heard()).filter(id => id === 'vip')).toHaveLength(1);
    expect(await fill('#silver', 'true')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#silver').isChecked()).toBe(true);
    expect(await page.locator('#gold').isChecked()).toBe(false);
    expect(await fill('#silver', 'false')).toMatchObject({ status: 'error' });
    expect(await page.locator('#silver').isChecked()).toBe(true);
    expect(await fill('#refusing-select', 'new')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await page.locator('#refusing-select').inputValue()).toBe('old');
    expect(await fill('#refusing-check', 'true')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await page.locator('#refusing-check').isChecked()).toBe(false);
  }, 60_000);

  it.each(PATHS)('%s: hidden, disabled and ambiguous options do not change the selection', async path => {
    const { fill, page } = await open(path);
    for (const value of ['locked', 'secret', 'Same label']) {
      expect(await fill('#restricted', value)).toMatchObject({ status: 'error' });
      expect(await page.locator('#restricted').inputValue()).toBe('ok');
    }
    expect(await fill('#restricted', 'b')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#restricted').inputValue()).toBe('b');
  }, 60_000);

  it.each(PATHS)('%s: verifies rebuilt select options against the live choice', async path => {
    const { fill, page } = await open(path);
    const stage = page.locator('#stage');
    await stage.evaluate((select: HTMLSelectElement) => {
      select.addEventListener('change', () => select.replaceChildren(
        new Option('Appointment scheduled', 'appt', true, true),
        new Option('Closed won', 'won'),
      ));
    });
    expect(await fill('#stage', 'Appointment scheduled')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await stage.inputValue()).toBe('appt');

    expect(await fill('#stage', 'Closed won')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await stage.inputValue()).toBe('appt');
  }, 60_000);

  it('ordinary: a reverted selection stops a combined fill and submit', async () => {
    const { page, send } = await open('ordinary');
    const stage = page.locator('#stage');
    const submissions = await stage.evaluateHandle((select: HTMLSelectElement) => {
      const form = document.createElement('form');
      select.before(form);
      form.append(select);
      select.name = 'stage';
      const button = document.createElement('button');
      button.textContent = 'Submit';
      form.append(button);
      const values: FormDataEntryValue[] = [];
      form.addEventListener('submit', event => {
        event.preventDefault();
        values.push(...new FormData(form).getAll('stage'));
      });
      select.addEventListener('change', () => select.replaceChildren(
        new Option('Appointment scheduled', 'appt'),
        new Option('Closed won', 'won', true, true),
      ));
      return values;
    });
    const inspected = await send('inspect', {});
    expect(inspected.status, JSON.stringify(inspected.error)).toBe('ok');
    const submit = await send('submit', { page: inspected.outputs!.page, selector: '#stage', value: 'appt' });
    expect(submit).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await stage.inputValue()).toBe('won');
    expect(await submissions.jsonValue()).toEqual([]);
  }, 60_000);

  it.each(PATHS)('%s: confirms an edited value from the live replacement input', async path => {
    const { fill, page } = await open(path);
    const name = page.locator('#name');
    const replaceAfterInput = (keep: boolean) => name.evaluate((input: HTMLInputElement, retain) => {
      const previous = input.value;
      input.addEventListener('input', () => {
        const next = input.cloneNode() as HTMLInputElement;
        next.value = retain ? input.value : previous;
        input.replaceWith(next);
      }, { once: true });
    }, keep);
    await replaceAfterInput(true);
    expect(await fill('#name', 'Ada Lovelace')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await name.inputValue()).toBe('Ada Lovelace');
    await replaceAfterInput(false);
    expect(await fill('#name', 'Grace Hopper')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await name.inputValue()).toBe('Ada Lovelace');
  }, 60_000);

  it.each(['input', 'form'] as const)('ordinary: combined submit after a rebuilt %s checks the original form', async rebuilt => {
    const { page, send } = await open('ordinary');
    const name = page.locator('#name');
    const submissions = await name.evaluateHandle((input: HTMLInputElement, replace) => {
      const form = document.createElement('form');
      form.id = 'profile';
      input.before(form);
      form.append(input);
      input.name = 'name';
      const button = document.createElement('button');
      button.textContent = 'Submit';
      form.append(button);
      const values: FormDataEntryValue[] = [];
      document.addEventListener('submit', event => {
        event.preventDefault();
        values.push(...new FormData(event.target as HTMLFormElement).getAll('name'));
      });
      input.addEventListener('input', () => {
        if (replace === 'form') {
          const next = form.cloneNode(true) as HTMLFormElement;
          (next.elements.namedItem('name') as HTMLInputElement).value = input.value;
          form.replaceWith(next);
        } else {
          const next = input.cloneNode() as HTMLInputElement;
          next.value = input.value;
          input.replaceWith(next);
        }
      }, { once: true });
      return values;
    }, rebuilt);
    const inspected = await send('inspect', {});
    expect(inspected.status, JSON.stringify(inspected.error)).toBe('ok');
    const submit = await send('submit', { page: inspected.outputs!.page, selector: '#name', value: 'Ada Lovelace' }, ['submit_attempted']);
    expect(await name.inputValue()).toBe('Ada Lovelace');
    if (rebuilt === 'form') {
      expect(submit).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
      expect(await submissions.jsonValue()).toEqual([]);
    } else {
      expect(submit).toMatchObject({ status: 'ok', outputs: { filled: true, submit_attempted: true } });
      expect(await submissions.jsonValue()).toEqual(['Ada Lovelace']);
    }
  }, 60_000);

  it.each(PATHS)('%s: field writes stay in the active dialog', async path => {
    const { fill, page } = await open(path);
    await page.evaluate(() => {
      const modal = document.createElement('div'); modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true');
      modal.innerHTML = '<label>Category<select id="inside"><option>Home</option><option>Work</option></select></label>';
      document.body.append(modal);
    });
    expect(await fill('#stage', 'appt')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await page.locator('#stage').inputValue()).toBe('won');
    expect(await fill('#inside', 'Work')).toMatchObject({ status: 'ok' });
    expect(await page.locator('#inside').inputValue()).toBe('Work');
  }, 60_000);

  it.each(PATHS)('%s: a rich-text editor takes the text through its own input events', async path => {
    const { fill, page } = await open(path);
    expect(await fill('#plain', 'A new post')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await page.locator('#plain').innerText()).toBe('A new post');
    // This editor cancels the browser's edit and renders its model: the text
    // arrived only if its own `beforeinput` handler received it.
    expect(await fill('#framework', 'Typed into the model')).toMatchObject({ status: 'ok' });
    expect(await page.evaluate(() => (window as unknown as { frameworkModel: string }).frameworkModel))
      .toBe('Typed into the model');
    // This one never cancels: the browser edits, and it reads the page back.
    expect(await fill('#mirroring', 'Read back from the page')).toMatchObject({ status: 'ok' });
    expect(await page.evaluate(() => (window as unknown as { mirroredModel: string }).mirroredModel))
      .toBe('Read back from the page');
    expect(await fill('#plain', '')).toMatchObject({ status: 'ok' });
    expect((await page.locator('#plain').innerText()).trim()).toBe('');
  }, 60_000);

  it.each(PATHS)('%s: an editor that does not take the text is reported, not filled', async path => {
    const { fill, page } = await open(path);
    expect(await fill('#refusing', 'A new post')).toMatchObject({
      status: 'error', error: { code: 'value_not_applied', message: 'The editor did not take the text.' } });
    expect(await page.locator('#refusing').innerText()).toBe('keep');
  }, 60_000);

  // The reviewed path never reaches the owner client: its inventory leaves it
  // out (`describeOpenBridgeDocuments`), so only the ordinary path can try.
  // D-335 slice I — a click is the whole gesture a person makes.
  type Heard = Array<[string, string, boolean, number, number]>;
  const heardBy = async (page: { evaluate: (f: () => unknown) => Promise<unknown> }, id: string) =>
    ((await page.evaluate(() => (window as unknown as { events: Heard }).events)) as Heard).filter(event => event[0] === id);

  it.each(PATHS)('%s: a click points, presses and lets go at the element\'s centre, focuses it, then clicks', async path => {
    const { page, click } = await open(path, '/clicks');
    expect(await click('#plain')).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const heard = await heardBy(page, 'plain');
    expect(heard.map(event => event[1])).toEqual(['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove',
      'mousemove', 'pointerdown', 'mousedown', 'focus', 'pointerup', 'mouseup', 'click']);
    // The page can still tell the pointer and mouse were not a person's. Focus
    // moves for real: Chrome itself sends the focus event a focus() causes.
    expect(heard.filter(event => event[2]).map(event => event[1])).toEqual(['focus']);
    const clicked = heard.find(event => event[1] === 'click')!;
    expect([clicked[3], clicked[4]]).toEqual([80, 40]);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('plain');
  });

  it.each(PATHS)('%s: a menu that opens on the press opens, which element.click() never did', async path => {
    const { page, click } = await open(path, '/clicks');
    // The control: the click the Bridge used to send.
    await page.evaluate(() => (document.querySelector('#pressmenu') as HTMLElement).click());
    expect(await page.evaluate(() => (document.querySelector('#menu') as HTMLElement).hidden)).toBe(true);
    expect(await click('#pressmenu')).toMatchObject({ status: 'ok' });
    expect(await page.evaluate(() => (document.querySelector('#menu') as HTMLElement).hidden)).toBe(false);
  });

  it.each(PATHS)('%s: something on top of the element, or its being disabled, means nothing is clicked, and why', async path => {
    const { page, click } = await open(path, '/clicks');
    expect(await click('#covered')).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      message: 'Something else on the page covers it (“Accept cookies”), so it was not clicked. Close or answer that first.',
      obstruction: { target: { tag: 'button' }, blocker: { tag: 'div', label: 'Accept cookies', role: 'dialog' }, executed: false } } });
    await page.evaluate(() => document.querySelector('#cover')!.setAttribute('aria-label', 'Long label '.repeat(12)));
    const longLabel = await click('#covered');
    expect(longLabel.error?.obstruction?.blocker).toMatchObject({ label: 'Long label '.repeat(12).trim().slice(0, 80), label_truncated: true });
    await page.evaluate(() => {
      const cover = document.querySelector('#cover')!;
      cover.removeAttribute('aria-label'); cover.removeAttribute('title'); cover.textContent = '';
      cover.setAttribute('ref', 'e999');
    });
    const unlabeled = await click('#covered');
    expect(unlabeled).toMatchObject({ status: 'error', error: { obstruction: {
      operation: 'click', executed: false, reason: 'target_occluded', source: 'hit_test',
      blocker: { tag: 'div', role: 'dialog' }, waited_ms: expect.any(Number) } } });
    expect(unlabeled.error!.obstruction!.blocker).not.toHaveProperty('label');
    expect(unlabeled.error!.obstruction!.blocker).not.toHaveProperty('ref');
    expect(await click('#off')).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      message: 'It is disabled, so it was not clicked.' } });
    expect(await heardBy(page, 'covered')).toEqual([]);
    expect(await heardBy(page, 'off')).toEqual([]);
  });

  it.each(PATHS)('%s: a part of the element takes the click, as a person\'s would; one below the fold is scrolled to', async path => {
    const { page, click } = await open(path, '/clicks');
    expect(await click('#icon')).toMatchObject({ status: 'ok' });
    // The icon inside the button is what the press landed on, and the button hears it.
    expect((await heardBy(page, 'glyph')).map(event => event[1])).toContain('pointerdown');
    expect((await heardBy(page, 'icon')).map(event => event[1])).toContain('click');
    expect(await click('#far')).toMatchObject({ status: 'ok' });
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1_000);
    expect((await heardBy(page, 'far')).map(event => event[1])).toContain('mousedown');
  });

  it.each(PATHS)('%s: an element that draws nothing still gets its click, as before', async path => {
    const { page, click } = await open(path, '/clicks');
    expect(await click('#unseen')).toMatchObject({ status: 'ok' });
    expect((await heardBy(page, 'unseen')).map(event => event[1])).toEqual(['click']);
  });

  // D-335 slice I — typing reaches an app that keeps the field's last value on the element.
  it.each(PATHS)('%s: typing reaches a React-built field\'s state, which a plain value assignment never did', async path => {
    const { page, fill } = await open(path, '/tracked');
    // The control: what the Bridge used to do leaves the app's state unchanged.
    await page.evaluate(() => {
      const field = document.querySelector('#tracked') as HTMLInputElement;
      field.value = 'old way';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(await page.evaluate(() => (window as unknown as { appState: Record<string, string> }).appState)).toEqual({});
    expect(await fill('#tracked', 'Ada Lovelace')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await fill('#tracked-notes', 'first line')).toMatchObject({ status: 'ok' });
    expect(await page.evaluate(() => (window as unknown as { appState: Record<string, string> }).appState))
      .toEqual({ tracked: 'Ada Lovelace', 'tracked-notes': 'first line' });
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('tracked-notes');
  });

  it.each(PATHS)('%s: a field that puts its own value back is reported, not filled', async path => {
    const { fill } = await open(path, '/tracked');
    expect((await fill('#locked', 'changed')).error).toMatchObject({ code: 'value_not_applied',
      message: 'The page put back what the field held, so the value did not go in.' });
  });

  /** A field of `/codes` filled by its page, as a sequence's step fills it, and what a read of the page shows afterwards. */
  const typing = async () => {
    const opened = await open('ordinary', '/codes');
    const page = String((await opened.send('inspect', {})).outputs!.page);
    const types = (id: string, value: string, secret?: string) =>
      opened.send('fill', { page, selector: `#${id}`, value, ...(secret !== undefined ? { secret } : {}) });
    const shown = async (id: string) => {
      const html = String((await opened.send('inspect', { page })).outputs!.html);
      return / value="([^"]*)"/.exec(new RegExp(`<input[^>]*\\bid="${id}"[^>]*>`).exec(html)?.[0] ?? html)?.[1];
    };
    const held = (ids: readonly string[]) => Promise.all(ids.map((id) => opened.page.locator(`#${id}`).inputValue()));
    const entered = () => opened.page.evaluate(() => (window as unknown as { entered: Record<string, string> }).entered);
    return { ...opened, handle: page, types, shown, held, entered };
  };
  const ROW = (name: string) => [1, 2, 3, 4, 5, 6].map((n) => `${name}${n}`);

  it('⛔ a secret typed into a field its site does not mark: a read shows that it is filled, never with what', async () => {
    const { types, shown, held, send, handle, page, click } = await typing();
    expect(await types('code', '732657', 'sign-in code')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect([await held(['code']), await shown('code')]).toEqual([['732657'], '•••']);
    expect(await send('read_dom', { page: handle, selector: '#code' })).toMatchObject({ status: 'error', error: { code: 'field_protected' } });
    expect(pageContentOf(await send('inspect', { page: handle }))).not.toContain('732657');
    // A password stays hidden when the site shows it.
    expect(await types('pass', 'Fjord&2026', 'password')).toMatchObject({ status: 'ok' });
    await click('#show');
    expect(await page.locator('#pass').getAttribute('type')).toBe('text');
    expect([await held(['pass']), await shown('pass')]).toEqual([['Fjord&2026'], '•••']);
    expect(pageContentOf(await send('inspect', { page: handle }))).not.toContain('Fjord');
  }, 60_000);

  it('what the app typed itself reads as before', async () => {
    const { types, shown } = await typing();
    expect(await types('code', '732657')).toMatchObject({ status: 'ok' });
    expect(await shown('code')).toBe('732657');
    expect(await types('initial', 'Marie')).toMatchObject({ status: 'ok' });
    expect(await shown('initial')).toBe('M');
  }, 60_000);

  it.each(['a', 'k', 'g'])('⛔ a code goes into a row of boxes one sign each, and none of it is read back (row %s)', async (name) => {
    const { types, shown, held, entered, send, handle } = await typing();
    expect(await types(`${name}1`, '732657', 'sign-in code')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect([await held(ROW(name)), (await entered())[name]]).toEqual([['7', '3', '2', '6', '5', '7'], '732657']);
    expect(await Promise.all(ROW(name).map(shown))).toEqual(Array(6).fill('•••'));
    expect(pageContentOf(await send('inspect', { page: handle }))).not.toMatch(/value="\d"/);
    expect(await held(['initial', ...(name in UNSEEN ? [`${name}0`] : [])])).toEqual(name in UNSEEN ? ['', ''] : ['']);
  }, 60_000);

  it('the row is filled from its first box whichever box a step names, and the app reads what it typed there itself', async () => {
    const { types, shown, held } = await typing();
    expect(await types('a3', '482-915')).toMatchObject({ status: 'ok' });
    expect([await held(ROW('a')), await Promise.all(ROW('a').map(shown))]).toEqual([['4', '8', '2', '9', '1', '5'], ['4', '8', '2', '9', '1', '5']]);
  }, 60_000);

  it('⛔ a code its field or its boxes cannot hold is refused before anything is typed, never cut', async () => {
    const { types, held } = await typing();
    expect((await types('a1', '73265718', 'sign-in code')).error).toMatchObject({ code: 'value_not_applied',
      message: 'The page takes 6 signs in boxes of one here, and the text has 8. Nothing was typed.' });
    expect((await types('short', '732657', 'sign-in code')).error).toMatchObject({ code: 'value_not_applied',
      message: 'This field takes 4 signs, and the text has 6. Nothing was typed.' });
    expect((await types('initial', '732657', 'sign-in code')).error).toMatchObject({ code: 'value_not_applied',
      message: 'The page takes one sign here, and the text has 6. Nothing was typed.' });
    expect(await held([...ROW('a'), 'short', 'initial'])).toEqual(Array(8).fill(''));
    // A password too long for its field goes in cut, as by hand: its site cut it when the owner set it.
    expect(await types('short', 'Fjord&2026', 'password')).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await held(['short'])).toEqual(['Fjor']);
  }, 60_000);

  it('refuses to read or fill the owner client, and leaves it untouched', async () => {
    const { read, fill, page } = await open('ordinary', '/owner');
    expect(await read('#draft')).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
    expect(await fill('#draft', 'changed')).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
    expect(await page.locator('#draft').inputValue()).toBe('pending review');
  }, 60_000);
});

describe('the check that a protected field is never answered', () => {
  const answer = (message: string) => ({ command_id: 'b65e4111-6ac0-43d8-85d5-c5accc2dcd14', duration_ms: 4111,
    bridge_version: '0.0.7', idempotency_key_seen: false, status: 'error',
    error: { code: 'field_protected', message } }) as BridgeResult;

  it('reads the answer, not its random id or its time, and still finds a secret in it', () => {
    expect(pageContentOf(answer('The Browser Bridge does not read password fields.'))).not.toMatch(/hunter2|token-123|4111/);
    expect(pageContentOf(answer('The card field holds 4111 1111 1111 1111.'))).toMatch(/4111/);
  });
});
