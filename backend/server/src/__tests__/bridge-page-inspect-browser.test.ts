/** D-335 slices A, B and C — the Bridge's page read (`apps/bridge/src/actions/page-inspect.ts`),
 *  typing and clicking by the refs it marks (`page-fields.ts`), and the open
 *  tabs and a newly opened one (`page-tabs.ts`, ordinary executor only), in
 *  real Chrome, through BOTH executors the extension runs: the ordinary one,
 *  which finds the tab by pattern, and the reviewed one, bound to a Chrome
 *  documentId. chrome.scripting serializes `inspectPage` into the page exactly
 *  as the shipped Bridge does, so a function that leaned on anything outside
 *  itself fails here, and so does a ref map that did not survive between two
 *  injections, which no unit test can show.
 *
 *  The pages are built for this test from the rules in D-335
 *  §3.2, not copied from any site. */
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFailed } from 'vitest';
import {
  BRIDGE_DESCRIBE_OUTPUT_KEYS,
  BRIDGE_INSPECT_MAX_CHARS,
  BRIDGE_INSPECT_OUTPUT_KEYS,
  BRIDGE_OPEN_OUTPUT_KEYS,
  BRIDGE_PAGE_CHANGED_MESSAGE,
  BRIDGE_PRESS_OUTPUT_KEYS,
  BRIDGE_TABS_OUTPUT_KEYS,
  BRIDGE_NAVIGATE_OUTPUT_KEYS,
  BRIDGE_CLOSE_OUTPUT_KEYS,
  BRIDGE_HOVER_OUTPUT_KEYS,
  BRIDGE_WHEEL_OUTPUT_KEYS,
  BRIDGE_DRAG_OUTPUT_KEYS,
  BRIDGE_GENERATED_DOWNLOAD_KEY,
  BRIDGE_GENERATED_DOWNLOADS_KEY,
  type BridgeCommand,
  type BridgeDocumentIdentity,
  type BridgeIngredientRef,
  type BridgeResult,
  parseBrowserCollectSpec,
} from '@recued/contracts';
import { collectBrowserPages } from '../bridges/browser-collect.js';
import { browserControlEvidence } from '../bridges/browser-control-evidence.js';
import { outlinePage, PAGE_COVER_NOTE_START, PAGE_COVER_NOTE_TAIL } from '../bridges/page-outline.js';
import { createReviewedBrowserFixture } from './d-261-browser-fixture.js';

const STRUCTURE = `<!doctype html><html><head><title>Sibling positions</title></head><body>
<main id="rows">
<div hidden data-secret="hidden row"><input value="hidden input"><span>Hidden subtree</span></div>
<div class="row" id="first"><span hidden data-secret="hidden cell">Hidden text</span><b>Label</b>
<script>/* secret script */</script><span>Ada</span><span aria-hidden="true">Hidden aria</span><span>CA</span></div>
<style>.unused { color: red }</style>
<div class="row" id="second"><span hidden>Hidden text</span><b>Label</b>
<template><input value="secret template"></template><span>Grace</span><span hidden>Hidden cell</span><span>NY</span></div>
</main><input type="hidden" value="secret token" name="private">
<p data-recued-structural-only>Visible marker text</p>
<select id="choices"><option hidden value="secret option">Hidden option</option><option>Ada</option></select>
<table id="table"><tbody><tr hidden><td>Secret</td></tr><tr><td hidden>Secret</td><td>Ada</td><td>CA</td></tr></tbody></table>
</body></html>`;

const PAGE = `<!doctype html><html><head><title>Inspect fixture</title>
<style>.gone { display: none }</style><link rel="stylesheet" href="/missing.css"></head>
<body class="ab x1y2 hover:bg [mask] layout-root page-body extra-name fourth-name" data-tracking="t1" onclick="void 0">
<!-- a comment the read drops -->
<header style="color: red"><h1 title="Heading title">Inspect fixture</h1></header>
<nav><a href="/next" id="next" target="_blank" rel="noopener" aria-label="Next page" data-x="1">Next</a>
<a name="anchor-only">No link</a></nav>
<main id="main">
<p>Visible text <b>bold</b></p>
<p style="display:none">display none text</p>
<p class="gone">class hidden text</p>
<p style="visibility:hidden">visibility hidden text</p>
<p aria-hidden="true">aria hidden text</p>
<p hidden>hidden attribute text</p>
<div style="display:contents"><span>inside display contents</span></div>
<script>window.scriptRan = 'script text';</script>
<noscript>noscript text</noscript>
<template><p>template text</p></template>
<iframe srcdoc="<p>frame text</p>"></iframe>
<svg role="img" aria-label="Icon" viewBox="0 0 10 10"><title>Icon title</title><path d="M0 0L10 10"/></svg>
<button id="save" type="submit" disabled>Save</button>
<div role="button" id="custom">Custom button</div>
<span tabindex="0" id="focusable">Focusable</span>
<span tabindex="-1" id="unfocusable">Not focusable</span>
<div id="plain">Plain div</div>
<label for="name">Name</label><input id="name" name="name" placeholder="Your name" value="Ada">
<input type="checkbox" id="agree" checked><input type="radio" name="tier" id="gold">
<input type="password" id="pw" value="hunter2">
<input id="code" autocomplete="one-time-code" value="123456">
<input id="card" autocomplete="cc-number" value="4111111111111111">
<input type="hidden" id="csrf" value="token-123">
<textarea id="notes">initial</textarea>
<select id="stage"><option value="">Choose</option><option value="won" selected>Closed won</option><option>Lost</option></select>
<div contenteditable="true" id="editor"><p>Draft</p></div>
<section id="panel" tabindex="0"><a href="/a" id="panel-link">Panel link</a><button id="panel-button">Go</button></section>
<pre id="block">line one
  indented</pre>
<p id="long">${'x'.repeat(5_000)}</p>
<input id="long-value" value="${'y'.repeat(5_000)}">
<div ref="e1" id="planted">Planted ref attribute</div>
</main>
<script>document.querySelector('#notes').value = 'typed later';
window.clicks = [];
for (const id of ['custom', 'plain', 'planted']) {
  document.getElementById(id).addEventListener('click', () => window.clicks.push(id));
}</script>
</body></html>`;

const TOOLTIPS = `<!doctype html><html><head><title>Shortcut tooltips</title></head><body>
<form id="search" action="/second"><input id="q" type="search" name="search" accesskey="f"
  aria-label="Search Wikipedia" title="Search Wikipedia [f]"></form>
<ul><li><span id="owner">Ada</span> <a id="view" accesskey="g" title="View [g]" href="/one">View</a></li></ul>
<script>window.clicks = [];document.querySelector('#view').addEventListener('click', event => {
  event.preventDefault();window.clicks.push('view');
});</script></body></html>`;

const BIG = `<!doctype html><html><head><title>Big</title></head><body><main>${
  Array.from({ length: 3_000 }, (_, i) => `<p>Paragraph ${i + 1} of the long page.</p>`).join('')}</main></body></html>`;

// D-335 slice U — keys: a search form Enter sends, a chat box that sends on Enter itself, a text
// area, two fields Tab moves between, a checkbox, a dialog Escape closes, an element whose own
// handler records shortcuts, and a disabled field.
const KEYS = `<!doctype html><html><head><title>Keys</title></head><body>
<form id="search" action="/second" method="get"><input id="q" name="q" value="Ada" aria-label="Search"><button type="submit">Search</button></form>
<textarea id="chat" aria-label="Message"></textarea><ul id="sent"></ul>
<textarea id="notes" aria-label="Notes"></textarea>
<input id="first" aria-label="First"><input id="second" aria-label="Second">
<input id="agree" type="checkbox" aria-label="Agree">
<button id="open" type="button">Open dialog</button>
<dialog id="box"><p>A dialog</p><button id="inside" type="button">Inside</button></dialog>
<div id="shortcut" tabindex="0" aria-label="Shortcuts">Shortcuts</div>
<input id="off" aria-label="Off" disabled>
<script>
window.keys = [];
document.getElementById('chat').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  const item = document.createElement('li');
  item.textContent = event.target.value;
  document.getElementById('sent').append(item);
  event.target.value = '';
});
document.getElementById('shortcut').addEventListener('keydown', (event) => window.keys.push(
  [event.key, event.code, event.keyCode, event.ctrlKey, event.metaKey, event.shiftKey].join('|')));
document.getElementById('open').addEventListener('click', () => document.getElementById('box').showModal());
</script></body></html>`;

// D-335 slice W — elements of every kind a selector finds one by: an id, a generated id, a test hook, a
// name, nothing but a place among its siblings, and a button inside a web component.
const SELECTORS = `<!doctype html><html><head><title>Selectors</title></head><body><main>
<button id="save" type="button">Save</button>
<section><button id=":r1:" type="button">Generated</button></section>
<button data-testid="publish" type="button">Publish</button>
<input name="email" aria-label="Email">
<ul><li><a href="/one">One</a></li><li><a href="/two">Two</a></li></ul>
<boxed-action></boxed-action>
<script>
customElements.define('boxed-action', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<button id="inner" type="button">Inner</button>'; }
});
</script></main></body></html>`;

// D-335 slice X — a menu that opens when the pointer enters its item, as many site menus do.
/** D-347 follow-up 18 — a banner shown in turn (three offers in one place, one on top) and a notice over the
 *  whole page that new mail has come; `turn` and `notice` bring them in `ms` from now, as the page's own
 *  timer would. Each click is logged. */
/** 2026-11-21 (D-402, task P) — notes in cards, as task P's notes app draws them: no list item or table row holds
 *  a note, so a step names its Edit by the card it sits in (`within_card`). */
const CARDS = `<!doctype html><html><head><title>Notes</title></head><body><main><h1>MyNotes</h1><div class="row">
<div class="col"><div data-testid="note-card" class="card"><div class="card-header" id="title-a">Bench stock review</div>
<div class="card-footer"><input id="qty-a" aria-label="Quantity"><button id="edit-a" type="button">Edit</button></div></div></div>
<div class="col"><div data-testid="note-card" class="card"><div class="card-header" id="title-b">Grocery list</div>
<div class="card-footer"><input id="qty-b" aria-label="Quantity"><button id="edit-b" type="button">Edit</button></div></div></div>
</div></main><script>
window.clicks = [];
for (const id of ['edit-a', 'edit-b']) document.getElementById(id).addEventListener('click', () => window.clicks.push(id));
</script></body></html>`;

const ROTATING = `<!doctype html><html><head><title>Offers</title><style>
#offers { position: relative; width: 300px; height: 120px }
#offers a { position: absolute; inset: 0; display: block; background: #eee; z-index: 0 }
#offers a.on { z-index: 1 }
</style></head><body>
<div id="offers"><a id="offer-a" class="on" href="#a">Offer A</a><a id="offer-b" href="#b">Offer B</a><a id="offer-c" href="#c">Offer C</a></div>
<button id="refresh" type="button">Refresh</button>
<div id="notice" role="status" hidden style="position: fixed; inset: 0; background: white; z-index: 9">New mail</div>
<script>
window.clicks = [];
for (const offer of document.querySelectorAll('#offers a')) {
  offer.addEventListener('click', (event) => { event.preventDefault(); window.clicks.push(offer.id); });
}
document.querySelector('#refresh').addEventListener('click', () => window.clicks.push('refresh'));
window.turn = (id, ms) => setTimeout(() => {
  for (const offer of document.querySelectorAll('#offers a')) offer.classList.toggle('on', offer.id === id);
}, ms);
window.notice = (ms) => {
  document.querySelector('#notice').hidden = false;
  if (ms > 0) setTimeout(() => { document.querySelector('#notice').hidden = true; }, ms);
};
</script></body></html>`;
const MENU = `<!doctype html><html><head><title>Menu</title></head><body>
<nav><ul><li id="products"><a href="/menu#products" id="products-link">Products</a><ul id="submenu" hidden><li>Widgets</li></ul></li></ul></nav>
<script>document.getElementById('products').addEventListener('mouseenter', () => { document.getElementById('submenu').hidden = false; });</script>
</body></html>`;

// D-335 slice R — web components: an open one whose slots show the page's own content (one slot
// filled, one showing its fallback), and a closed one, each with a button that records its click.
const COMPONENTS = `<!doctype html><html><head><title>Components</title></head><body>
<p>Before the components.</p>
<open-card><span slot="title">Slotted title</span><span>Unslotted light text</span></open-card>
<closed-card></closed-card>
<covered-card></covered-card>
<script>
window.clicks = [];
customElements.define('open-card', class extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<h2><slot name="title">Fallback title</slot></h2><p>Inside an open card.</p>'
      + '<button id="open-button" type="button">Open action</button><input id="open-field" aria-label="Open field">'
      + '<p style="display:none">Hidden in the card</p><slot name="missing">Fallback shown</slot>';
    root.querySelector('#open-button').addEventListener('click', () => window.clicks.push('open-button'));
  }
});
// A dialog inside the component over its own button: a person's click lands on the dialog.
customElements.define('covered-card', class extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = '<div style="position:relative"><button id="covered-button" type="button">Covered action</button>'
      + '<div role="dialog" aria-label="Cookie choice" style="position:absolute;inset:-4px;background:white">Choose</div></div>';
    root.querySelector('#covered-button').addEventListener('click', () => window.clicks.push('covered-button'));
  }
});
customElements.define('closed-card', class extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'closed' });
    root.innerHTML = '<p>Inside a closed card.</p><button type="button">Closed action</button>';
    root.querySelector('button').addEventListener('click', () => window.clicks.push('closed-button'));
  }
});
</script></body></html>`;

// D-335 slice R — frames: one from this site, an editor's blank frame, and one from the other
// site, whose address the page takes from its own query (the other site's port is known late).
const FRAME_INNER = `<!doctype html><html><head><title>Inner</title></head><body><p>Inside the frame.</p>
<button type="button" id="inner-button">Inner action</button>
<script>window.clicks = []; document.querySelector('#inner-button').addEventListener('click', () => window.clicks.push('inner'));</script>
</body></html>`;
const FRAMES = `<!doctype html><html><head><title>Frames</title></head><body>
<p>Top text.</p>
<iframe id="same" title="Same site" src="/frame-inner"></iframe>
<iframe id="editor" title="Editor" srcdoc="<html><body contenteditable='true'><p>Draft text</p></body></html>"></iframe>
<iframe id="other" title="Other site"></iframe>
<script>document.querySelector('#other').src = new URLSearchParams(location.search).get('other') + '/frame-inner';</script>
</body></html>`;

/** 2026-11-22 — cnn.com's "Legal Terms and Privacy", as it is built: a modal dialog inside a wrapper marked
 *  aria-hidden, in a see-through layer over the whole page. The wrapper also holds words and a paragraph of
 *  its own, and the dialog a mark it hides; Agree takes the layer away. */
const HIDDEN_DIALOG = `<!doctype html><html><head><title>Hidden dialog</title></head><body style="margin:0">
<main><h1>Morning news</h1><a id="story" href="#story">Read the story</a></main>
<div id="shell" aria-hidden="true">Hidden wrapper words<p>Hidden sibling text</p>
<div id="layer" style="position:fixed;inset:0;z-index:1000">
<div id="terms" role="dialog" aria-modal="true" aria-labelledby="terms-title"
 style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:520px;padding:24px;background:#fff;border:1px solid #000">
<h2 id="terms-title">Legal Terms and Privacy</h2><p>By clicking "Agree", you agree to the Terms of Use.</p>
<span aria-hidden="true">Decorative mark</span><button id="agree">Agree</button></div></div></div>
<script>window.clicks = [];
document.getElementById('story').addEventListener('click', event => { event.preventDefault(); window.clicks.push('story'); });
document.getElementById('agree').addEventListener('click', () => { window.clicks.push('agree'); document.getElementById('layer').remove(); });
</script></body></html>`;
/** A dialog marked aria-hidden that something else covers: not on top, so not read. */
const HIDDEN_BEHIND = `<!doctype html><html><head><title>Hidden behind</title></head><body style="margin:0">
<main><h1>Front page</h1></main>
<div aria-hidden="true"><div role="dialog" aria-modal="true" style="position:fixed;inset:0;z-index:1;background:#eee">
<h2>Old notice</h2><button id="dismiss">Dismiss</button></div></div>
<div style="position:fixed;inset:0;z-index:2;background:#fff"><p>Cover text</p></div></body></html>`;
/** A whole page marked aria-hidden under an overlay that is not a dialog (as Google's vignette ad does): since
 *  2026-11-22 the overlay is read as what covers the page, and the page behind it is not. */
const HIDDEN_PAGE = `<!doctype html><html><head><title>Hidden page</title></head><body aria-hidden="true" style="margin:0">
<main><h1>Article</h1><p>Article text</p></main>
<ins style="display:block;position:fixed;inset:0;z-index:2147483647;background:#333"><span>Advertisement</span>
<button>Close ad</button></ins></body></html>`;
/** A modal dialog the page does not hide, with the page behind it marked aria-hidden: as before, the
 *  dialog is read and what is behind it is not. */
const BACKGROUND_HIDDEN = `<!doctype html><html><head><title>Background hidden</title></head><body style="margin:0">
<div id="app" aria-hidden="true"><h1>App</h1><button id="behind">Behind</button></div>
<div style="position:fixed;inset:0;z-index:5;background:rgba(0,0,0,0.4)"></div>
<div role="dialog" aria-modal="true" aria-label="Sign up"
 style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:400px;padding:24px;background:#fff;z-index:10">
<p>Join us</p><button id="close">Close</button></div></body></html>`;
/** A dialog marked aria-hidden inside a closed web component, on top. */
const HIDDEN_IN_COMPONENT = `<!doctype html><html><head><title>Hidden in a component</title></head><body style="margin:0">
<main><h1>Shop</h1></main><consent-box></consent-box>
<script>customElements.define('consent-box', class extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'closed' }).innerHTML = '<div aria-hidden="true"><div id="shadow-cookies" role="dialog" aria-modal="true" aria-label="Cookies"'
      + ' style="position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:400px;padding:24px;background:#fff;z-index:10">'
      + '<p>We use cookies</p><button id="accept">Accept</button></div></div>';
  }
});</script></body></html>`;

/** 2026-11-22 (the owner: "build the 'show the blocker' version") — a page that marks itself hidden under an ad's layer
 *  with a countdown, whose Close button shows once it ends and takes the layer away. */
const COUNTDOWN_COVER = `<!doctype html><html><head><title>Countdown cover</title></head><body style="margin:0">
<main><h1>Recipe</h1><p>Recipe text</p><a id="next" href="#next">Next step</a></main>
<script>window.clicks = [];
document.getElementById('next').addEventListener('click', event => { event.preventDefault(); window.clicks.push('next'); });
document.body.setAttribute('aria-hidden', 'true');
const cover = document.createElement('div'); cover.id = 'cover';
cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#fff';
cover.innerHTML = '<p>Advertisement</p><p id="count">You can close this ad in 2 seconds.</p>';
document.body.appendChild(cover);
setTimeout(() => {
  document.getElementById('count').textContent = 'You can close this ad now.';
  const close = document.createElement('button'); close.id = 'close'; close.textContent = 'Close';
  close.addEventListener('click', () => { window.clicks.push('close'); cover.remove(); document.body.removeAttribute('aria-hidden'); });
  cover.appendChild(close);
}, 2000);
</script></body></html>`;
/** A fixed panel marked aria-hidden away from the screen's centre, on a page that is not hidden: not read. */
const HIDDEN_CORNER = `<!doctype html><html><head><title>Hidden corner</title></head><body style="margin:0">
<main><h1>Front page</h1><p>Front text</p></main>
<div aria-hidden="true" style="position:fixed;right:0;bottom:0;width:40vw;height:40vh;background:#eee"><p>Corner panel</p></div>
</body></html>`;
/** A small modal dialog the page does not hide, away from the centre, and the page behind it fixed over the
 *  screen and marked hidden: what is at the centre is that page, hidden on purpose, so it is not read. */
const MODAL_ASIDE = `<!doctype html><html><head><title>Modal aside</title></head><body style="margin:0">
<div aria-hidden="true" style="position:fixed;inset:0;z-index:1;background:#fff"><h1>App behind</h1><button id="behind">Behind</button></div>
<div role="dialog" aria-modal="true" aria-label="Notice"
 style="position:fixed;left:0;top:0;width:300px;height:150px;z-index:10;background:#fff"><p>Small notice</p><button id="ok">OK</button></div>
</body></html>`;

const OWNER = '<!doctype html><html data-recued-owner-surface><body><p>pending review</p></body></html>';

const PATHS = ['ordinary', 'reviewed'] as const;
type Path = typeof PATHS[number];

/** Each element with a ref, in order; every one in PAGE has an id, written right after its ref. */
const refsIn = (html: string) => [...html.matchAll(/<\w+ ref="(e\d+)"(?: id="([^"]*)")?/g)]
  .map(match => ({ ref: match[1]!, id: match[2] }));
const refFor = (html: string, id: string) => refsIn(html).find(row => row.id === id)?.ref;
const htmlOf = (result: BridgeResult) => {
  expect(result, JSON.stringify(result.error)).toMatchObject({ status: 'ok' });
  // Legacy content assertions describe the cleaned page; internal stability
  // metadata has its own raw-snapshot test below.
  return (result.outputs!.html as string).replace(/ data-recued-field-context="[^"]*"/g, '');
};
const PAGE_CHANGED = { status: 'error', error: { code: 'selector_not_found',
  message: 'The page changed since it was inspected: inspect it again.' } };
/** A handle whose document has gone: inspecting it again would fail again. */
const PAGE_GONE = { status: 'error', error: { code: 'selector_not_found',
  message: 'The page has reloaded, gone to another address or closed since it was read: '
    + 'list the tabs for its current page handle, then inspect it.' } };

describe('D-335 slice A — the Bridge reads a page for an AI, in real Chrome', () => {
  let server: Server | undefined;
  let elsewhere: Server | undefined;
  let base = '';
  let other = '';
  let target = '';
  let ingredient: BridgeIngredientRef;
  let browser: Awaited<ReturnType<typeof createReviewedBrowserFixture>> | undefined;

  /** Pages each origin served, by path: an opened tab that redirected must
   *  have reached the other origin for "its tab was closed" to mean anything. */
  const hits: Record<string, number> = {};
  const serve = async (pages: Record<string, string>, redirects: Record<string, () => string> = {}) => {
    const created = createServer((request, response) => {
      const path = request.url ?? '';
      const port = (created.address() as { port: number }).port;
      hits[`${port}${path}`] = (hits[`${port}${path}`] ?? 0) + 1;
      if (redirects[path]) {
        response.writeHead(302, { location: redirects[path]!() });
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      // A page's query is its own: `/frames?other=…` is `/frames`.
      response.end(pages[path] ?? pages[path.split('?')[0]!] ?? PAGE);
    });
    await new Promise<void>(resolve => created.listen(0, '127.0.0.1', resolve));
    const address = created.address();
    if (!address || typeof address === 'string') throw new Error('no page server port');
    return { created, origin: `http://127.0.0.1:${address.port}` };
  };

  // ⚠ 240s: the fixture bounds Chrome's MV3 worker start at 180s with a named
  // error, and an outer bound below that would hide it (see the fixture).
  beforeAll(async () => {
    const main = await serve({ '/big': BIG, '/owner': OWNER, '/components': COMPONENTS, '/frames': FRAMES, '/frame-inner': FRAME_INNER,
      '/keys': KEYS, '/selectors': SELECTORS, '/menu': MENU, '/rotating': ROTATING, '/tooltips': TOOLTIPS, '/structure': STRUCTURE, '/cards': CARDS,
      '/hidden-dialog': HIDDEN_DIALOG, '/hidden-behind': HIDDEN_BEHIND, '/hidden-page': HIDDEN_PAGE,
      '/background-hidden': BACKGROUND_HIDDEN, '/hidden-in-component': HIDDEN_IN_COMPONENT, '/countdown-cover': COUNTDOWN_COVER,
      '/hidden-corner': HIDDEN_CORNER, '/modal-aside': MODAL_ASIDE },
      { '/away': () => `${other}/page` });
    server = main.created;
    base = main.origin;
    // Another origin on the same host: the extension may script it, but a
    // command granted for `base` may not read it.
    const second = await serve({ '/frame-inner': FRAME_INNER });
    elsewhere = second.created;
    other = second.origin;
    target = `${base}/*`;
    ingredient = { publisher_id: 'fixture', slug: 'page-inspect', version: '1', surface_kind: 'reading',
      domain_allowlist: [target], domain_allowlist_signature: '' };
    browser = await createReviewedBrowserFixture('about:blank');
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    for (const created of [server, elsewhere]) {
      await new Promise(resolve => created ? created.close(resolve) : resolve(undefined));
    }
  }, 120_000);

  beforeEach(() => {
    onTestFailed(() => { console.error('[d261] page inspection fixture', browser?.diagnostics()); });
  });

  /** A fresh page, granted, and a way to inspect it through one executor.
   *  `reset` clears grants too, so grant after it. */
  const open = async (path: Path, at = '/page', pattern = target) => {
    const fixture = browser!;
    await fixture.reset(base + at);
    // A pattern other than this site's (slice R: both test sites, for a frame from the other).
    const granted: BridgeIngredientRef = pattern === target ? ingredient : { ...ingredient, domain_allowlist: [pattern] };
    await fixture.grant(granted);
    // Once the Bridge has found the page, which its load does not promise (the fixture's `discovered`).
    // The owner's Recued client is never in its inventory, so it is not waited for.
    const found = at === '/owner' ? undefined : await fixture.discovered(base + at);
    const reviewed: BridgeDocumentIdentity | undefined = path === 'reviewed' ? found : undefined;
    if (path === 'reviewed' && !reviewed) throw new Error(`the bridge did not inventory ${at}`);
    const send = async (action: 'inspect' | 'reread' | 'describe' | 'fill' | 'click' | 'press' | 'list_tabs' | 'open_tab'
      | 'navigate' | 'go_back' | 'reload_page' | 'close_tab' | 'hover' | 'wheel' | 'drag' | 'wait_for_element',
      args: Record<string, unknown>, expects?: readonly string[]) => {
      const command: BridgeCommand = { command_id: randomUUID(), recipe_run_id: 'page-inspect', step_id: action,
        ingredient: granted, action, target_domain_pattern: pattern, args,
        expects_output_keys: expects !== undefined ? [...expects] : action === 'inspect' || action === 'reread' ? [...BRIDGE_INSPECT_OUTPUT_KEYS]
          : action === 'describe' ? [...BRIDGE_DESCRIBE_OUTPUT_KEYS]
            : action === 'list_tabs' ? [...BRIDGE_TABS_OUTPUT_KEYS]
              : action === 'open_tab' ? [...BRIDGE_OPEN_OUTPUT_KEYS]
                : action === 'press' ? [...BRIDGE_PRESS_OUTPUT_KEYS] : [action === 'fill' ? 'filled' : 'clicked'],
        timeout_ms: 30_000, idempotency_key: randomUUID(), ...(reviewed ? { reviewed_document: reviewed } : {}) };
      return (path === 'reviewed' ? await fixture.command(command) : await fixture.ordinaryCommand(command)).result;
    };
    const inspect = (args: Record<string, unknown>) => send('inspect', args);
    const clicks = () => fixture.page.evaluate(() => (window as unknown as { clicks: string[] }).clicks);
    return { fixture, inspect, send, clicks, reviewed };
  };

  it('preserves live choice semantics and popup ownership without exposing hidden options', async () => {
    const { fixture, inspect } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<label>Category<select multiple id="category"><option value="home" selected>Home</option>'
        + '<option value="work" label="Work &amp; travel" selected>Work</option><option hidden>private-hidden-choice</option>'
        + '<optgroup disabled><option>Locked</option></optgroup></select></label>'
        + '<div role="dialog" aria-modal="true"><button role="combobox" aria-label="Custom category" aria-controls="popup" aria-expanded="true">Home</button></div>'
        + '<div role="listbox" id="popup"><div role="option" aria-selected="false">Work</div></div>'
        + '<input type="checkbox" id="mixed">';
      (document.getElementById('mixed') as HTMLInputElement).indeterminate = true;
    });
    const html = htmlOf(await inspect({}));
    expect(html).toContain(' multiple');
    expect(html).toContain('aria-controls="popup"');
    expect(html).toContain('aria-checked="mixed"');
    expect(html).toMatch(/<option value="work" label="Work &amp; travel"(?: ref="e\d+")? selected>Work<\/option>/);
    expect(html).toContain('<option disabled>Locked</option>');
    expect(html).not.toContain('private-hidden-choice');
  }, 60_000);

  it.each(['ordinary', 'reviewed'] as const)('%s: positional collection agrees with native CSS without hidden data', async path => {
    const { fixture, send } = await open(path, '/structure');
    const normal = await send('inspect', {});
    const snapshot = await send('inspect', { preserve_structure: true },
      [...BRIDGE_INSPECT_OUTPUT_KEYS, 'structure_complete', 'structure_root']);
    expect(snapshot.status).toBe('ok');
    const output = snapshot.outputs!;
    expect(output).toMatchObject({ structure_complete: true, structure_root: '2,2,1,1', truncated: false });
    const html = String(output.html);
    expect(html).toContain('<span data-recued-structural-only></span>');
    expect(html).toContain('<script data-recued-structural-only></script>');
    expect(html).toContain('<template data-recued-structural-only></template>');
    expect(html).toContain('<input data-recued-structural-only>');
    expect(html).toContain('<option data-recued-structural-only></option>');
    expect(html).toContain('<p>Visible marker text</p>');
    expect(html).not.toMatch(/Hidden|hidden row|hidden cell|hidden input|secret|private|Secret/);
    const withoutChoices = (text: string) => text.replace(/<select[^>]*>[\s\S]*?<\/select>/g, '');
    expect(outlinePage(withoutChoices(html), { url: `${base}/structure` }))
      .toEqual(outlinePage(withoutChoices(String(normal.outputs!.html)), { url: `${base}/structure` }));
    for (const selector of ['span:nth-child(4)', 'span:nth-of-type(2)', 'span:nth-last-child(1)',
      'span:nth-last-of-type(3)', ':scope:nth-of-type(2)', 'span:nth-child(2n)', 'span:nth-child(-n+4)',
      'span:nth-child(odd)', 'b:only-of-type', 'span:last-of-type', 'span:first-child']) {
      const parsed = parseBrowserCollectSpec({ items: '#rows > .row', fields: { id: { selector: ':scope', attribute: 'id' }, value: { selector, many: true, required: false } }, max_pages: 1 });
      if (!parsed.ok) throw new Error(parsed.error);
      const result = await collectBrowserPages({ spec: parsed.spec, assertActive() {},
        read: async () => ({ page: String(output.page), url: String(output.url), title: String(output.title), html,
          truncated: false, structure_complete: true, structure_root: String(output.structure_root) }),
        navigate: async () => { throw new Error('single page must not navigate'); } });
      const expected = await fixture.page.evaluate(selector => [...document.querySelectorAll('#rows > .row')].map(row =>
        (selector.startsWith(':scope') ? [row].filter(element => element.matches(selector.slice(6))) : [...row.querySelectorAll(selector)])
          .filter(element => element.getAttribute('aria-hidden') !== 'true' && element.checkVisibility({ checkVisibilityCSS: true }))
          .map(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim())), selector);
      expect(result.complete, selector).toBe(true);
      // :scope's joined text excludes hidden descendants; compare scalar fields
      // to native CSS, and its identity separately through the visible row text.
      if (!selector.startsWith(':scope')) expect(result.records.map(record => record.values.value), selector).toEqual(expected);
      else expect(result.records.map(record => record.values.value)).toEqual([['Label Ada CA'], []]);
    }
    const tableSpec = parseBrowserCollectSpec({ items: '#table tr:nth-child(2)', fields: { name: 'td:nth-child(2)' }, max_pages: 1 });
    if (!tableSpec.ok) throw new Error(tableSpec.error);
    expect(await collectBrowserPages({ spec: tableSpec.spec, assertActive() {},
      read: async () => ({ page: String(output.page), url: String(output.url), title: '', html,
        truncated: false, structure_complete: true, structure_root: String(output.structure_root) }), navigate: async () => ({}) }))
      .toMatchObject({ complete: true, records: [{ values: { name: 'Ada' } }] });
    const cut = await send('inspect', { preserve_structure: true, max_chars: 100 },
      [...BRIDGE_INSPECT_OUTPUT_KEYS, 'structure_complete', 'structure_root']);
    expect(cut.outputs).toMatchObject({ truncated: true, structure_complete: false });
    expect(String(cut.outputs!.html).length).toBeLessThanOrEqual(100);
  });

  it.each(['ordinary', 'reviewed'] as const)('%s: extracts through an unrelated covering iframe while its click stays blocked', async path => {
    const { fixture, send } = await open(path, '/structure');
    await fixture.page.evaluate(other => {
      const ad = document.createElement('iframe');
      ad.src = `${other}/frame-inner`;
      ad.title = 'Advertisement';
      ad.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:9999;border:0';
      document.body.prepend(ad);
      const button = document.createElement('button');
      button.id = 'under-ad'; button.textContent = 'Under ad';
      const state = window as unknown as { underAdClicks: number };
      state.underAdClicks = 0;
      button.onclick = () => { state.underAdClicks++; };
      document.body.append(button);
      const owner = document.createElement('iframe');
      owner.id = 'owner-embed'; owner.src = `${location.origin}/owner`;
      document.body.append(owner);
      // Page-authored markers must not become Bridge structural authority.
      document.querySelector('#table')!.setAttribute('data-recued-structure-incomplete', '');
    }, other);
    // Wait for the DOM marker, independently of whether Chrome paints this covered page.
    await fixture.page.frameLocator('#owner-embed').locator('html[data-recued-owner-surface]')
      .waitFor({ state: 'attached' });
    const snapshot = await send(path === 'reviewed' ? 'inspect' : 'reread', { preserve_structure: true, structure_scoped: true },
      [...BRIDGE_INSPECT_OUTPUT_KEYS, 'structure_complete', 'structure_root', 'structure_scoped']);
    expect(snapshot, JSON.stringify(snapshot.error)).toMatchObject({ status: 'ok', outputs: { structure_complete: false, structure_scoped: true, truncated: false } });
    const output = snapshot.outputs!;
    expect(String(output.html)).not.toMatch(/pending review|owner-embed|\/owner/);
    const parsed = parseBrowserCollectSpec({ items: '#table tbody tr', fields: { name: 'td:nth-child(2)', state: 'td:nth-child(3)' }, max_pages: 1 });
    if (!parsed.ok) throw new Error(parsed.error);
    const result = await collectBrowserPages({ spec: parsed.spec, assertActive() {},
      read: async () => ({ page: String(output.page), url: String(output.url), title: String(output.title), html: String(output.html),
        truncated: false, structure_complete: false, structure_scoped: output.structure_scoped === true, structure_root: String(output.structure_root) }),
      navigate: async () => { throw new Error('single page must not navigate'); } });
    expect(result).toMatchObject({ count: 1, complete: true, records: [{ values: { name: 'Ada', state: 'CA' } }] });
    expect(await send('click', { selector: '#under-ad' })).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      obstruction: { operation: 'click', executed: false, reason: 'target_occluded', source: 'hit_test',
        target: { tag: 'button' }, blocker: { tag: 'iframe', label: 'Advertisement' }, waited_ms: expect.any(Number) } } });
    expect(await fixture.page.evaluate(() => (window as unknown as { underAdClicks: number }).underAdClicks)).toBe(0);
  }, 60_000);

  it('refuses scoped field extraction inside a projected shadow tree', async () => {
    const { send } = await open('ordinary', '/components');
    const result = await send('reread', { preserve_structure: true, structure_scoped: true },
      [...BRIDGE_INSPECT_OUTPUT_KEYS, 'structure_complete', 'structure_root', 'structure_scoped']);
    expect(result.outputs).toMatchObject({ structure_complete: false, structure_scoped: true });
    const output = result.outputs!;
    const parsed = parseBrowserCollectSpec({ items: 'open-card', fields: { text: { selector: 'button:nth-child(3)', required: false } }, max_pages: 1 });
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await collectBrowserPages({ spec: parsed.spec, assertActive() {},
      read: async () => ({ page: String(output.page), url: String(output.url), title: String(output.title), html: String(output.html),
        truncated: false, structure_complete: false, structure_scoped: output.structure_scoped === true, structure_root: String(output.structure_root) }),
      navigate: async () => { throw new Error('single page must not navigate'); } }))
      .toMatchObject({ count: 0, complete: false, stop_reason: 'structural_snapshot_required' });
  });

  it.each(['ordinary', 'reviewed'] as const)('%s: a guarded link clicks once and excludes forms, changed state and rebuilt nodes', async path => {
    for (const mode of ['stable', 'href', 'form', 'rebuilt', 'row', 'hover'] as const) {
      const { fixture, inspect, send } = await open(path);
      await fixture.page.evaluate(() => {
        document.body.innerHTML = '<main><p id="context">Page 2</p><a id="guard-next" href="/second">Next</a></main>';
        const state = window as unknown as { guardedClicks: number };
        state.guardedClicks = 0;
        document.getElementById('guard-next')!.addEventListener('click', event => { event.preventDefault(); state.guardedClicks++; });
      });
      const read = await inspect({});
      const ref = /<a ref="(e\d+)" id="guard-next"/.exec(htmlOf(read))?.[1];
      expect(ref).toBeDefined();
      await fixture.page.evaluate(mode => {
        const link = document.getElementById('guard-next')!;
        if (mode === 'href') link.setAttribute('href', '/different');
        if (mode === 'form') { const form = document.createElement('form'); form.method = 'post'; link.after(form); form.append(link); }
        if (mode === 'rebuilt') link.replaceWith(link.cloneNode(true));
        if (mode === 'row') link.textContent = 'Delete';
        if (mode === 'hover') link.addEventListener('mouseover', () => link.setAttribute('href', '/changed-during-hover'));
      }, mode);
      const out = await send('click', { page: read.outputs!.page, ref,
        navigation_guard: { before_url: `${base}/page`, after_url: `${base}/second` } }, ['clicked']);
      const count = await fixture.page.evaluate(() => (window as unknown as { guardedClicks: number }).guardedClicks);
      expect(count, mode).toBe(mode === 'stable' ? 1 : 0);
      expect(out.status, `${mode}: ${JSON.stringify(out.error)}`).toBe(mode === 'stable' ? 'ok' : 'error');
      if (mode === 'hover') expect(out.error?.code).toBe('delivery_uncertain');
      expect(fixture.page.url()).toBe(`${base}/page`);
    }
  }, 60_000);

  it('loading-field identity survives unrelated changes but changes with its form owner, destination and field state', async () => {
    const { fixture, inspect } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main><form id="login" method="post" action="/login"><label for="pw">Password</label>'
        + '<input id="pw" type="password" value="PRIVATE_PASSWORD"><input id="email" value="PRIVATE_EMAIL"></form>'
        + '<form id="other" method="post" action="/other"></form><aside id="ad">First ad</aside></main>';
    });
    const identity = async () => {
      const read = await inspect({ max_value_chars: 2_000 });
      expect(read.status, JSON.stringify(read.error)).toBe('ok');
      const html = String(read.outputs!.html);
      expect(html).not.toContain('PRIVATE_PASSWORD');
      expect(html.match(/ data-recued-field-context="[^"]*"/g)?.join('')).not.toContain('PRIVATE_EMAIL');
      const field = outlinePage(html, { url: `${base}/page` }).controls.find(control => control.names.includes('Password'))!;
      expect(field.field_identity).toMatch(/^[a-f0-9]{64}$/);
      return field.field_identity;
    };
    const first = await identity();
    await fixture.page.evaluate(() => {
      document.getElementById('ad')!.textContent = 'Another ad';
      (document.getElementById('email') as HTMLInputElement).value = 'changed sibling';
    });
    expect(await identity()).toBe(first);
    await fixture.page.evaluate(() => { (document.getElementById('login') as HTMLFormElement).action = '/changed'; });
    const destination = await identity();
    expect(destination).not.toBe(first);
    await fixture.page.evaluate(() => { document.getElementById('pw')!.setAttribute('form', 'other'); });
    const owner = await identity();
    expect(owner).not.toBe(destination);
    await fixture.page.evaluate(() => { (document.getElementById('pw') as HTMLInputElement).readOnly = true; });
    expect(await identity()).not.toBe(owner);
  });

  it('ordinary: failed waits distinguish absent selectors, hidden controls and text mismatches without field values', async () => {
    const { fixture, inspect, send } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main><label for="email">Email</label><input id="email" type="text" value="PRIVATE_EMAIL">'
        + '<input id="hidden" hidden><button id="save">Save</button></main>';
    });
    const read = await inspect({});
    for (const [selector, text, expected] of [
      ['input[type="email"]', undefined, { matched: 0, visible: 0, text_matched: 0 }],
      ['#hidden', undefined, { matched: 1, visible: 0, text_matched: 0 }],
      ['#save', 'Missing', { matched: 1, visible: 1, text_matched: 0 }],
    ] as const) {
      const result = await send('wait_for_element', { page: read.outputs!.page, selector, ...(text ? { text } : {}), timeout_ms: 50 },
        ['page', 'url', 'title', 'found', 'waited_ms', 'match_counts']);
      expect(result).toMatchObject({ status: 'ok', outputs: { found: false, match_counts: expected } });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_EMAIL');
    }
  });

  it('ordinary: a delayed region is tested and read in the same injection, with protected fields excluded', async () => {
    const { fixture, inspect, send } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="result" hidden><h1>.name Grandfathered</h1><input type="password" value="SECRET_PASSWORD"></section>';
    });
    const read = await inspect({});
    const afterReadText = 'Changed after capture';
    await fixture.armWaitCapture('#result', afterReadText);
    // Allow real Chrome to schedule the injections. Exact deadline behavior is
    // covered by the controlled-clock cases in browser-handoff-read.test.ts.
    const out = await send('wait_for_element', { page: read.outputs!.page, selector: '#result', timeout_ms: 10_000,
      capture_read: { expected_url: `${base}/page`, max_chars: 4_000, max_value_chars: 200 } },
    ['page', 'url', 'title', 'found', 'waited_ms', 'html', 'truncated', 'loading', 'selector_matches', 'selected_index']);
    expect(out, JSON.stringify(out.error)).toMatchObject({ status: 'ok', outputs: { page: read.outputs!.page,
      url: `${base}/page`, found: true, html: expect.stringContaining('.name Grandfathered'), truncated: false } });
    expect(JSON.stringify(out.outputs)).not.toContain('SECRET_PASSWORD');
    expect(out.outputs!.html).toContain('type="password"');
    expect(out.outputs!.html).not.toContain('Inspect fixture');
    expect(out.outputs!.html).not.toContain(afterReadText);
    expect(await fixture.page.locator('#result').textContent()).toContain(afterReadText);
    expect(await fixture.waitCaptureProbe()).toEqual({ hidden_reads: 1, captures: 1 });
  });

  // D-335 slice X — a tab moved by its handle (an address, back, a reload), closed, and an element
  // pointed at, in real Chrome.
  it('ordinary: points at a menu item, and a menu that opens when the pointer enters it opens', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/menu');
    const page = String((await inspect({})).outputs!.page);
    expect(await fixture.page.evaluate(() => (document.getElementById('submenu') as HTMLElement).hidden)).toBe(true);
    expect(await send('hover', { page, selector: '#products-link' }, [...BRIDGE_HOVER_OUTPUT_KEYS])).toMatchObject({ status: 'ok',
      outputs: { hovered: true, page, url: `${base}/menu`, title: 'Menu' } });
    // The item around the link heard the pointer enter, as a real pointer arriving makes it.
    expect(await fixture.page.evaluate(() => (document.getElementById('submenu') as HTMLElement).hidden)).toBe(false);
    expect(await send('hover', { page, selector: '#nowhere' }, [...BRIDGE_HOVER_OUTPUT_KEYS])).toMatchObject({ status: 'error',
      error: { code: 'selector_not_found' } });
  });

  it('ordinary: loads an address in the tab, goes back, reloads, each answering the page it then shows', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/menu');
    const first = String((await inspect({})).outputs!.page);
    const went = await send('navigate', { page: first, url: `${base}/keys` }, [...BRIDGE_NAVIGATE_OUTPUT_KEYS]);
    expect(went).toMatchObject({ status: 'ok', outputs: { url: `${base}/keys`, title: 'Keys' } });
    const there = String(went.outputs!.page);
    // The same tab, a new page in it.
    expect(there.split(':')[0]).toBe(first.split(':')[0]);
    expect(there).not.toBe(first);
    expect(fixture.page.url()).toBe(`${base}/keys`);
    const back = await send('go_back', { page: there }, [...BRIDGE_NAVIGATE_OUTPUT_KEYS]);
    expect(back, JSON.stringify(back.error)).toMatchObject({ status: 'ok', outputs: { url: `${base}/menu`, title: 'Menu' } });
    const again = await send('reload_page', { page: String(back.outputs!.page) }, [...BRIDGE_NAVIGATE_OUTPUT_KEYS]);
    expect(again).toMatchObject({ status: 'ok', outputs: { url: `${base}/menu`, title: 'Menu' } });
    // A reload loads a new document: the handle before it names a page that has gone.
    expect(again.outputs!.page).not.toBe(back.outputs!.page);
    // An address off the command's site is refused before the tab moves.
    expect(await send('navigate', { page: String(again.outputs!.page), url: `${other}/page` }, [...BRIDGE_NAVIGATE_OUTPUT_KEYS]))
      .toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
    expect(fixture.page.url()).toBe(`${base}/menu`);
  });

  // 120 s, as each test that opens a background tab: the fixture gives the tab 30 s to load and
  // names a load that runs past that, which the default 30 s test limit would cut off first.
  it('ordinary: closes a tab by its handle, which then lists no more', async () => {
    const { send, fixture } = await open('ordinary', '/menu');
    await fixture.openBackground(`${base}/keys`);
    await fixture.discovered(`${base}/keys`);
    const listed = await send('list_tabs', {});
    const keys = (listed.outputs!.tabs as Array<{ page: string; url: string }>).find((tab) => tab.url === `${base}/keys`)!;
    expect(await send('close_tab', { page: keys.page }, [...BRIDGE_CLOSE_OUTPUT_KEYS])).toMatchObject({ status: 'ok', outputs: { closed: true } });
    const after = await send('list_tabs', {});
    expect((after.outputs!.tabs as Array<{ url: string }>).map((tab) => tab.url)).not.toContain(`${base}/keys`);
  }, 120_000);

  // D-335 slice U — a key pressed in an element: the page's own handlers hear it, and what the
  // browser does for the key is done too, since a script's key events make it do nothing.
  it('ordinary: Enter sends a field\'s form; a chat box that sends on Enter itself does, with no new line', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    expect(await send('press', { page, ref: refFor(html, 'chat')!, key: 'Enter' })).toMatchObject({ status: 'ok',
      outputs: { pressed: 'Enter' } });
    await send('fill', { page, ref: refFor(html, 'chat')!, value: 'Hello' });
    expect(await send('press', { page, ref: refFor(html, 'chat')!, key: 'Enter' })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.evaluate(() => [[...document.querySelectorAll('#sent li')].map((li) => li.textContent),
      (document.getElementById('chat') as HTMLTextAreaElement).value])).toEqual([['', 'Hello'], '']);
    // The search field's form, sent by its button as pressing Enter there does.
    expect(await send('press', { page, ref: refFor(html, 'q')!, key: 'Enter' })).toMatchObject({ status: 'ok',
      outputs: { pressed: 'Enter', sent: true } });
    await fixture.page.waitForURL(/\/second\?q=Ada$/);
  }, 120_000);

  it('ordinary: Shift+Enter starts a new line, Tab moves on, Space ticks, Escape closes a dialog, a shortcut is heard', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    await send('fill', { page, ref: refFor(html, 'notes')!, value: 'Line one' });
    expect(await send('press', { page, ref: refFor(html, 'notes')!, key: 'Shift+Enter' })).toMatchObject({ status: 'ok',
      outputs: { pressed: 'Shift+Enter' } });
    expect(await fixture.page.evaluate(() => (document.getElementById('notes') as HTMLTextAreaElement).value)).toBe('Line one\n');
    await send('press', { page, ref: refFor(html, 'first')!, key: 'Tab' });
    expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe('second');
    await send('press', { page, ref: refFor(html, 'agree')!, key: 'Space' });
    expect(await fixture.page.evaluate(() => (document.getElementById('agree') as HTMLInputElement).checked)).toBe(true);
    await send('click', { page, ref: refFor(html, 'open')! });
    expect(await fixture.page.evaluate(() => (document.getElementById('box') as HTMLDialogElement).open)).toBe(true);
    const opened = htmlOf(await inspect({ page }));
    // Shown as a modal one, the dialog says so (slice U).
    expect(opened).toMatch(/<dialog[^>]* modal[ >]/);
    const inside = refFor(opened, 'inside')!;
    expect(await send('press', { page, ref: inside, key: 'Escape' })).toMatchObject({ status: 'ok', outputs: { pressed: 'Escape' } });
    expect(await fixture.page.evaluate(() => (document.getElementById('box') as HTMLDialogElement).open)).toBe(false);
    await send('press', { page, ref: refFor(html, 'shortcut')!, key: 'Control+k' });
    expect(await fixture.page.evaluate(() => (window as unknown as { keys: string[] }).keys)).toEqual(['k|KeyK|75|true|false|false']);
    // A disabled field takes no key, and says so.
    expect(await send('press', { page, ref: refFor(html, 'off')!, key: 'Enter' })).toMatchObject({ status: 'error',
      error: { code: 'value_not_applied', message: 'It is disabled, so no key was pressed in it.' } });
  }, 120_000);

  it('ordinary: printable keys replace the selection and textarea Enter offers a cancellable line break', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="reference" value="Q7-72" maxlength="5">'
        + '<textarea id="note">Dock release</textarea><output id="edits"></output>';
      const log = document.querySelector('#edits')!;
      for (const control of document.querySelectorAll('input, textarea')) {
        for (const type of ['beforeinput', 'input']) {
          control.addEventListener(type, event => {
            const { inputType, data } = event as InputEvent;
            log.append([control.id, type, inputType, data ?? ''].join(':') + '\n');
          });
        }
      }
      const reference = document.querySelector<HTMLInputElement>('#reference')!;
      reference.focus();
      reference.setSelectionRange(1, 2);
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const press = (id: string, key: string) => send('press', { page, selector: '#' + id, key });
    const reference = fixture.page.locator('#reference');
    expect(await press('reference', 'Shift+x')).toMatchObject({ status: 'ok' });
    expect(await reference.inputValue()).toBe('QX-72');
    expect(await reference.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([2, 2]);

    const note = fixture.page.locator('#note');
    await note.evaluate((textarea: HTMLTextAreaElement) => {
      textarea.focus();
      textarea.setSelectionRange(4, 4);
      textarea.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    expect(await press('note', 'Enter')).toMatchObject({ status: 'ok' });
    expect(await note.inputValue()).toBe('Dock release');
    expect(await press('note', 'Enter')).toMatchObject({ status: 'ok' });
    expect(await note.inputValue()).toBe('Dock\n release');
    expect((await fixture.page.locator('#edits').textContent())?.trimEnd().split('\n')).toEqual([
      'reference:beforeinput:insertText:X', 'reference:input:insertText:X',
      'note:beforeinput:insertLineBreak:', 'note:beforeinput:insertLineBreak:', 'note:input:insertLineBreak:',
    ]);
  }, 120_000);

  it('ordinary: Escape respects a nonmodal dialog’s current close policy', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<dialog id="help"><button id="close-help" autofocus>Close help</button></dialog>'
        + '<output id="help-events"></output>';
      const help = document.querySelector<HTMLDialogElement>('#help')!;
      for (const event of ['cancel', 'close']) {
        help.addEventListener(event, () => document.querySelector('#help-events')!.append(event + ' '));
      }
      help.show();
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const press = { page, ref: refFor(htmlOf(read), 'close-help')!, key: 'Escape' };
    const panel = fixture.page.locator('#help');
    const events = fixture.page.locator('#help-events');
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await panel.evaluate((dialog: HTMLDialogElement) => [dialog.open, document.activeElement?.id]))
      .toEqual([true, 'close-help']);
    expect(await events.textContent()).toBe('');
    await panel.evaluate(dialog => dialog.setAttribute('closedby', 'closerequest'));
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await panel.evaluate((dialog: HTMLDialogElement) => dialog.open)).toBe(false);
    await expect.poll(() => events.textContent()).toBe('cancel close ');
  }, 120_000);

  it('ordinary: Tab selects a text input on focus and restores a textarea caret', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="start">Start</button><input id="existing" value="LX-306">'
        + '<textarea id="notes">Review</textarea><output id="ranges"></output>';
      const output = document.querySelector('#ranges')!;
      for (const field of document.querySelectorAll('input,textarea') as NodeListOf<HTMLInputElement | HTMLTextAreaElement>) {
        field.setSelectionRange(2, 2);
        field.addEventListener('focus', () => output.append(`${field.id}:${field.selectionStart},${field.selectionEnd} `));
      }
      document.querySelector<HTMLButtonElement>('#start')!.focus();
    });
    const page = String((await inspect({})).outputs!.page);
    const tab = (selector: string) => send('press', { page, selector, key: 'Tab' });
    expect(await tab('#start')).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('#existing').evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd, field.value]))
      .toEqual([0, 6, 'LX-306']);
    expect(await tab('#existing')).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('#notes').evaluate((field: HTMLTextAreaElement) => [field.selectionStart, field.selectionEnd]))
      .toEqual([2, 2]);
    expect(await fixture.page.locator('#ranges').textContent()).toBe('existing:0,6 notes:2,2 ');
  }, 120_000);

  it('ordinary: an authored access key activates its recipient before keydown and rejects ambiguous bindings', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const platform = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="lookup" value="AC-201"><button id="preview" type="button" accesskey="r">Review</button>'
        + '<button id="other" type="button">Other</button><output id="events"></output>';
      document.querySelector<HTMLInputElement>('#lookup')!.focus();
      const events = document.querySelector('#events')!;
      document.querySelector('#preview')!.addEventListener('click', event => events.append(`click:${(event as MouseEvent).detail} `));
      document.addEventListener('keydown', event => events.append(`down:${(event.target as Element).id}:${event.defaultPrevented} `));
      document.addEventListener('keyup', event => events.append(`up:${(event.target as Element).id} `));
      return navigator.platform;
    });
    const page = String((await inspect({})).outputs!.page);
    const shortcut = () => send('press', { page, selector: '#lookup', key: platform.startsWith('Mac') ? 'Control+Alt+r' : 'Alt+r' });
    const events = fixture.page.locator('#events');
    expect(await shortcut()).toMatchObject({ status: 'ok' });
    expect(await events.textContent()).toBe('click:0 down:lookup:true up:preview ');
    expect(await fixture.page.locator('#lookup').inputValue()).toBe('AC-201');

    await fixture.page.locator('#other').evaluate(button => { button.setAttribute('accesskey', 'r'); });
    await events.evaluate(output => { output.textContent = ''; });
    expect(await shortcut()).toMatchObject({ status: 'ok' });
    expect(await events.textContent()).toBe('down:lookup:false up:lookup ');
  }, 120_000);

  it('ordinary: number caret arrows edit only the intended digit and honor a canceled arrow', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<label>Package count <input id="count" type="number" value="146"></label>'
        + '<output id="events"></output>';
      const count = document.querySelector<HTMLInputElement>('#count')!;
      const events = document.querySelector('#events')!;
      for (const kind of ['beforeinput', 'input']) count.addEventListener(kind, event => {
        events.append(`${kind}:${(event as InputEvent).inputType}:${count.value} `);
      });
      count.select();
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: '#count', key });
    for (const key of ['ArrowLeft', 'ArrowRight', 'Backspace']) {
      expect(await press(key)).toMatchObject({ status: 'ok' });
    }
    const count = fixture.page.locator('#count');
    expect(await count.inputValue()).toBe('46');
    expect(await fixture.page.locator('#events').textContent())
      .toBe('beforeinput:deleteContentBackward:146 input:deleteContentBackward:46 ');

    await count.evaluate((field: HTMLInputElement) => { field.value = '146'; field.select(); });
    expect(await press('ArrowLeft')).toMatchObject({ status: 'ok' });
    await count.evaluate(field => field.addEventListener('keydown', event => event.preventDefault(), { once: true }));
    expect(await press('ArrowRight')).toMatchObject({ status: 'ok' });
    expect(await press('Backspace')).toMatchObject({ status: 'ok' });
    expect(await count.inputValue()).toBe('146');
  }, 120_000);

  it('ordinary: an EditContext edit reports its replaced range and honors page veto and selection changes', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="note" role="textbox" aria-label="Route note" tabindex="0">Route B-61</div>'
        + '<output id="events"></output>';
      const EditContext = (window as unknown as { EditContext: new (init: {
        text: string;
        selectionStart: number;
        selectionEnd: number;
      }) => EventTarget & { text: string; updateSelection(start: number, end: number): void } }).EditContext;
      const edit = new EditContext({ text: 'Route B-61', selectionStart: 6, selectionEnd: 7 });
      const note = document.querySelector<HTMLElement>('#note')!;
      const events = document.querySelector('#events')!;
      (note as HTMLElement & { editContext: typeof edit }).editContext = edit;
      note.addEventListener('beforeinput', event => {
        events.append(`beforeinput:${(event as InputEvent).data} `);
        if (note.dataset.veto) event.preventDefault();
      });
      note.addEventListener('keydown', () => {
        if (note.dataset.move) edit.updateSelection(0, 0);
        else edit.updateSelection(6, 7);
      });
      edit.addEventListener('textupdate', event => {
        const update = event as Event & { text: string; updateRangeStart: number; updateRangeEnd: number;
          selectionStart: number; selectionEnd: number };
        events.append(`textupdate:${update.text}:${update.updateRangeStart},${update.updateRangeEnd}:${update.selectionStart},${update.selectionEnd} `);
        note.textContent = edit.text;
      });
      note.focus();
    });
    const page = String((await inspect({})).outputs!.page);
    const press = () => send('press', { page, selector: '#note', key: 'Shift+C' });
    const note = fixture.page.locator('#note');
    const events = fixture.page.locator('#events');
    await note.evaluate(editor => { editor.dataset.veto = 'yes'; });
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await note.textContent()).toBe('Route B-61');
    expect(await events.textContent()).toBe('beforeinput:C ');

    await note.evaluate(editor => { delete editor.dataset.veto; editor.dataset.move = 'yes'; });
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await note.textContent()).toBe('Route B-61');
    expect(await events.textContent()).toBe('beforeinput:C ');

    await note.evaluate(editor => {
      delete editor.dataset.move;
      (editor as HTMLElement & { editContext: { updateSelection(start: number, end: number): void } })
        .editContext.updateSelection(6, 7);
    });
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await note.textContent()).toBe('Route C-61');
    expect(await events.textContent()).toBe('beforeinput:C beforeinput:C textupdate:C:6,7:7,7 ');
  }, 120_000);

  it('ordinary: a link drag supplies the resolved link and lets the page replace the payload', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const linkUrl = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<a id="source" href="/tracking?week=4&amp;view=all#scan">North &amp; Pier</a>'
        + '<button type="button" id="bin" style="display:block;margin:32px 0">Import link</button><output id="receipt"></output>';
      const source = document.querySelector<HTMLAnchorElement>('#source')!;
      const bin = document.querySelector('#bin')!;
      source.addEventListener('dragstart', event => {
        if (!source.dataset.override) return;
        event.dataTransfer!.setData('text/uri-list', new URL('/override', location.href).href);
      });
      bin.addEventListener('dragover', event => {
        if ((event as DragEvent).dataTransfer!.types.includes('text/uri-list')) event.preventDefault();
      });
      bin.addEventListener('drop', event => {
        const transfer = (event as DragEvent).dataTransfer!;
        document.querySelector('#receipt')!.textContent = JSON.stringify(['text/uri-list', 'text/plain', 'text/html']
          .map(type => transfer.getData(type)));
        event.preventDefault();
      });
      return source.href;
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#source', drop: { selector: '#bin' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('#receipt');
    const html = `<a href="${linkUrl.replace('&', '&amp;')}">North &amp; Pier</a>`;
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(JSON.parse(await receipt.textContent() ?? '[]')).toEqual([linkUrl, linkUrl, html]);
    await fixture.page.locator('#source').evaluate(source => { source.dataset.override = 'yes'; });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(JSON.parse(await receipt.textContent() ?? '[]')).toEqual([new URL('/override', linkUrl).href, linkUrl, html]);
  }, 120_000);

  it('ordinary: a rich text drop inserts at the hit range and honors cancellation and undo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<span id="label" draggable="true" style="display:inline-block;margin-bottom:32px">Label</span>'
        + '<div id="draft" contenteditable="true" style="width:320px;height:96px;padding:8px">'
        + '<p style="margin:0;line-height:24px">Freight <strong>draft</strong></p>'
        + '<p id="slot" style="margin:0;line-height:64px"><br></p></div><output id="events"></output>';
      const draft = document.querySelector('#draft')!;
      const events = document.querySelector('#events')!;
      document.querySelector('#label')!.addEventListener('dragstart', event => {
        (event as DragEvent).dataTransfer!.setData('text/plain', 'RD-772');
      });
      draft.addEventListener('drop', event => events.append('drop:' + (event.target as Element).id + ' '));
      draft.addEventListener('beforeinput', event => {
        const start = (event as InputEvent).getTargetRanges()[0]?.startContainer as Element | undefined;
        events.append('before:' + start?.id + ' ');
      });
      draft.addEventListener('input', event => events.append('input:' + (event as InputEvent).inputType + ' '));
      draft.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#label', drop: { selector: '#draft' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const slot = fixture.page.locator('#slot');
    const events = fixture.page.locator('#events');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await slot.textContent()).toBe('');
    expect(await events.textContent()).toBe('drop:slot before:slot ');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await slot.textContent()).toBe('RD-772');
    expect(await events.textContent()).toBe('drop:slot before:slot drop:slot before:slot input:insertFromDrop ');
    expect(await fixture.page.locator('#draft strong').textContent()).toBe('draft');
    const key = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+z' : 'Control+z');
    expect(await send('press', { page, selector: '#draft', key })).toMatchObject({ status: 'ok' });
    expect(await slot.textContent()).toBe('');
    expect(await fixture.page.locator('#draft strong').textContent()).toBe('draft');
  }, 120_000);

  it('ordinary: Shift+End extends an existing read-only selection without changing its value', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<textarea readonly id="published" style="width:320px">Route L-42 reviewed</textarea>';
      const field = document.querySelector<HTMLTextAreaElement>('#published')!;
      field.focus();
      field.setSelectionRange(6, 8);
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: '#published', key });
    const field = fixture.page.locator('#published');
    const range = () => field.evaluate((node: HTMLTextAreaElement) => [node.selectionStart, node.selectionEnd]);
    expect(await press('Shift+End')).toMatchObject({ status: 'ok' });
    expect(await range()).toEqual([6, 19]);
    expect(await press('Backspace')).toMatchObject({ status: 'ok' });
    expect(await field.inputValue()).toBe('Route L-42 reviewed');
    await field.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(6, 6));
    expect(await press('Shift+End')).toMatchObject({ status: 'ok' });
    expect(await range()).toEqual([6, 6]);
  }, 120_000);

  it('ordinary: a positioned CSS scroll button gets a live ref and honors click veto and stale styles', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller" aria-label="Dispatch bays">'
        + '<article>North</article><article>East</article><article>South</article></section></div>';
      const style = document.createElement('style');
      style.id = 'scroll-style';
      style.textContent = '#wrap{position:relative;width:320px}#scroller{display:flex;width:320px;height:120px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"→" / "Next item";position:absolute;top:8px;right:8px;width:100px;height:32px}';
      document.head.append(style);
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next item<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(outlinePage(htmlOf(opening)).shown.some(line => line.includes('Next item') && line.includes('(' + ref + ')'))).toBe(true);
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    const click = () => send('click', { page, ref }, ['clicked', BRIDGE_GENERATED_DOWNLOAD_KEY, BRIDGE_GENERATED_DOWNLOADS_KEY]);
    expect(await send('click', { page, selector: '#scroller', point: { x: 50, y: 24 } })).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(0);
    await scroller.evaluate(node => node.addEventListener('click', event => event.preventDefault(), { once: true }));
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(0);
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    await fixture.page.locator('#scroll-style').evaluate((node: HTMLStyleElement) => {
      const sheet = node.sheet!;
      sheet.deleteRule(sheet.cssRules.length - 1);
    });
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(320);
  }, 120_000);

  it('ordinary: a plain-text drop uses the native editor and preserves cancellation and undo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<span id="token" draggable="true">Freight label</span>'
        + '<textarea id="draft" style="display:block;margin:32px 0">Prior</textarea><output id="events"></output>';
      document.querySelector('#token')!.addEventListener('dragstart', event => {
        (event as DragEvent).dataTransfer!.setData('text/plain', 'FD-416');
      });
      const events = document.querySelector('#events')!;
      const draft = document.querySelector<HTMLTextAreaElement>('#draft')!;
      draft.addEventListener('drop', () => events.append('drop '));
      for (const kind of ['beforeinput', 'input']) draft.addEventListener(kind, event => {
        events.append(`${kind}:${(event as InputEvent).inputType} `);
      });
      draft.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#token', drop: { selector: '#draft' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const draft = fixture.page.locator('#draft');
    const events = fixture.page.locator('#events');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await draft.inputValue()).toBe('Prior');
    expect(await events.textContent()).toBe('drop beforeinput:insertFromDrop ');

    await events.evaluate(output => { output.textContent = ''; });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await draft.inputValue()).toBe('PriorFD-416');
    expect(await events.textContent()).toBe('drop beforeinput:insertFromDrop input:insertFromDrop ');
    const key = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+z' : 'Control+z');
    expect(await send('press', { page, selector: '#draft', key })).toMatchObject({ status: 'ok' });
    expect(await draft.inputValue()).toBe('Prior');
  }, 120_000);

  it('ordinary: a drag copies only the selection inside the named source to the page drop handler', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="source">Route code <span id="code">SL-438</span></p>'
        + '<p id="other">Other code</p><div id="intake" role="region" aria-label="Intake bin"'
        + ' style="padding:20px;margin:32px 0"><span id="received"></span></div><output id="origins"></output>';
      getSelection()!.selectAllChildren(document.querySelector('#code')!);
      const intake = document.querySelector('#intake')!;
      const receipt = document.querySelector('#received')!;
      for (const kind of ['dragstart', 'dragend']) document.addEventListener(kind, event => {
        const origin = event.target as Node;
        if (origin.nodeType === Node.TEXT_NODE) document.querySelector('#origins')!.append(`${kind}:${origin.parentElement?.id} `);
      });
      intake.addEventListener('dragover', event => event.preventDefault());
      intake.addEventListener('drop', event => {
        event.preventDefault();
        receipt.append((event as DragEvent).dataTransfer!.getData('text/plain'));
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const html = htmlOf(opening);
    const ref = refFor(html, 'source')!;
    const drop = refFor(html, 'intake')!;
    expect(ref).toMatch(/^e\d+$/);
    expect(drop).toMatch(/^e\d+$/);
    expect(outlinePage(html).shown.some(line => line.includes('Intake bin') && line.includes(`(${drop}`))).toBe(true);
    const drag = () => send('drag', { page, ref, drop: { ref: drop } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await fixture.page.locator('#received').textContent()).toBe('SL-438');
    expect(await fixture.page.locator('#origins').textContent()).toBe('dragstart:code dragend:code ');
    await fixture.page.locator('#other').evaluate(node => getSelection()!.selectAllChildren(node));
    expect(await send('drag', { page, selector: '#source', drop: { selector: '#intake' } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await fixture.page.locator('#received').textContent()).toBe('SL-438');
    expect(await fixture.page.locator('#code').textContent()).toBe('SL-438');
    await fixture.page.evaluate(() => getSelection()!.removeAllRanges());
    expect(refFor(htmlOf(await inspect({})), 'intake')).toBeUndefined();
  }, 120_000);

  it('ordinary: dragging the live textarea selection uses its visible glyphs and excludes protected fields', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const text = 'Manifest\nZ\nKeep these lines';
    await fixture.page.evaluate(value => {
      document.body.innerHTML = '<textarea readonly id="note" style="display:block;width:240px;height:20px;'
        + 'font:16px/20px monospace;padding:0"></textarea><input id="protected" autocomplete="one-time-code" value="416230">'
        + '<button id="bin" style="display:block;margin:32px 0">Drop here</button><output></output>';
      const note = document.querySelector<HTMLTextAreaElement>('#note')!;
      note.value = value;
      note.focus();
      note.setSelectionRange(9, 10);
      note.scrollTop = 20;
      const receipt = document.querySelector('output')!;
      const bin = document.querySelector('#bin')!;
      document.addEventListener('dragstart', event => {
        const caret = document.caretPositionFromPoint(event.clientX, event.clientY);
        if (event.target === note && caret?.offsetNode === note && (caret.offset === 9 || caret.offset === 10)) {
          receipt.append('selected:');
        }
      });
      bin.addEventListener('dragover', event => event.preventDefault());
      bin.addEventListener('drop', event => {
        receipt.append((event as DragEvent).dataTransfer!.getData('text/plain'));
        event.preventDefault();
      });
    }, text);
    const page = String((await inspect({})).outputs!.page);
    const drag = (selector: string) => send('drag', { page, selector, drop: { selector: '#bin' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    const note = fixture.page.locator('#note');
    expect(await drag('#note')).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await receipt.textContent()).toBe('selected:Z');
    expect(await note.evaluate((field: HTMLTextAreaElement) => [field.value, field.selectionStart, field.selectionEnd]))
      .toEqual([text, 9, 10]);

    await note.evaluate(field => { field.scrollTop = 0; });
    expect(await drag('#note')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    await fixture.page.locator('#protected').evaluate((field: HTMLInputElement) => {
      field.focus();
      field.select();
    });
    expect(await drag('#protected')).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await receipt.textContent()).toBe('selected:Z');
  }, 120_000);

  it('ordinary: Space activates on release unless the page cancels it or moves focus', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="preview">Preview</button><button id="other">Other</button><output id="events"></output>';
      const button = document.querySelector<HTMLButtonElement>('#preview')!;
      const events = document.querySelector('#events')!;
      for (const type of ['keydown', 'keyup', 'click']) button.addEventListener(type, () => events.append(`${type} `));
      button.addEventListener('click', event => {
        if (event.shiftKey) events.append(`shift=${event.shiftKey},detail=${event.detail} `);
      });
    });
    const read = await inspect({});
    const press = { page: String(read.outputs!.page), ref: refFor(htmlOf(read), 'preview')!, key: 'Space' };
    const button = fixture.page.locator('#preview');
    const events = fixture.page.locator('#events');

    await button.evaluate(node => node.addEventListener('keyup', event => event.preventDefault(), { once: true }));
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await events.textContent()).toBe('keydown keyup ');

    await events.evaluate(node => { node.textContent = ''; });
    await send('press', press);
    expect(await events.textContent()).toBe('keydown keyup click ');

    await events.evaluate(node => { node.textContent = ''; });
    await send('press', { ...press, key: 'Shift+Space' });
    expect(await events.textContent()).toBe('keydown keyup click shift=true,detail=0 ');

    await events.evaluate(node => { node.textContent = ''; });
    await button.evaluate(node => node.addEventListener('keyup', () => document.querySelector<HTMLButtonElement>('#other')!.focus(), { once: true }));
    await send('press', press);
    expect(await events.textContent()).toBe('keydown keyup ');
    expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe('other');
  }, 120_000);

  it('ordinary: point clicks step the native number spinner and respect canceled or hidden controls', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="count" type="number" min="0" max="6" step="0.2" value="4"'
        + ' style="box-sizing:border-box;width:160px;height:32px"><output id="events"></output>';
      const input = document.querySelector<HTMLInputElement>('#count')!;
      const events = document.querySelector('#events')!;
      for (const type of ['mousedown', 'input', 'pointerup', 'mouseup', 'change', 'click']) {
        input.addEventListener(type, () => events.append(`${type}:${input.value} `));
      }
    });
    const input = fixture.page.locator('#count');
    const events = fixture.page.locator('#events');
    const page = String((await inspect({})).outputs!.page);
    const click = (x: number, y: number) => send('click', { page, selector: '#count', click_point: { x, y } });
    expect(await click(152, 8)).toMatchObject({ status: 'ok' });
    expect(await events.textContent()).toBe('mousedown:4 input:4.2 pointerup:4.2 mouseup:4.2 change:4.2 click:4.2 ');
    expect(await click(152, 24)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4');
    expect(await click(80, 8)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4');

    await input.evaluate(node => node.addEventListener('beforeinput', event => event.preventDefault(), { once: true }));
    expect(await click(152, 8)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4');
    await fixture.page.addStyleTag({ content: '#count::-webkit-inner-spin-button { display: none }' });
    expect(await click(152, 8)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4');
    expect((await events.textContent())?.match(/change:/g)).toHaveLength(2);
  }, 120_000);

  it('ordinary: outside clicks dismiss nested auto popovers and preserve manual popovers and invokers', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="outside">Work area</button>'
        + '<div id="parent" popover style="inset:90px auto auto 36px;margin:0">'
        + '<button id="inside">Inside parent</button>'
        + '<button id="trigger" popovertarget="child">Toggle child</button>'
        + '<div id="child" popover style="inset:160px auto auto 36px;margin:0">Child</div></div>'
        + '<div id="manual" popover="manual" style="inset:230px auto auto 36px;margin:0">Manual</div>';
      for (const id of ['parent', 'child', 'manual']) document.getElementById(id)!.showPopover();
    });
    const page = String((await inspect({})).outputs!.page);
    const openPopovers = () => fixture.page.locator(':popover-open').evaluateAll(elements => elements.map(element => element.id));
    const click = (selector: string) => send('click', { page, selector });
    expect(await openPopovers()).toEqual(['parent', 'child', 'manual']);
    expect(await click('#inside')).toMatchObject({ status: 'ok' });
    expect(await openPopovers()).toEqual(['parent', 'manual']);

    await click('#trigger');
    expect(await openPopovers()).toEqual(['parent', 'child', 'manual']);
    await click('#trigger');
    expect(await openPopovers()).toEqual(['parent', 'manual']);
    await click('#outside');
    expect(await openPopovers()).toEqual(['manual']);
  }, 120_000);

  it('ordinary: Alt+Down requires page activation for the select picker and preserves its choice', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const url = base + '/keys?native-picker';
    await fixture.page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>'
      // The browser-managed in-page picker stays open in headless macOS.
      + '<style>select, ::picker(select) { appearance: base-select; }</style>'
      + '<button id="activate">Activate page</button>'
      + '<select id="lane" aria-label="Lane" autofocus><option>North</option><option>South</option></select>' }));
    try {
      await fixture.page.goto(url);
      const page = String((await inspect({})).outputs!.page);
      const openPicker = () => send('press', { page, selector: '#lane', key: 'Alt+Down' });
      const state = () => fixture.page.locator('#lane').evaluate((field: HTMLSelectElement) => ({
        open: field.matches(':open'), value: field.value,
      }));
      expect(await openPicker()).toMatchObject({ status: 'error', error: {
        code: 'value_not_applied', message: 'Opening this native dropdown requires a user gesture in this tab.',
      } });
      expect(await state()).toEqual({ open: false, value: 'North' });
      await fixture.page.locator('#activate').click();
      expect(await openPicker()).toMatchObject({ status: 'ok' });
      expect(await state()).toEqual({ open: true, value: 'North' });
    } finally {
      await fixture.page.unroute(url);
    }
  }, 120_000);

  it('ordinary: Space on a link scrolls its panel and Enter follows it', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = `<main>
        <div id="panel" style="height:160px;overflow:auto">
          <a id="terms" href="/second">Terminology</a><div style="height:700px">Terms</div>
        </div>
        <div style="height:900px">Other content</div>
      </main>`;
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'terms')!;
    const panelTop = () => fixture.page.locator('#panel').evaluate(panel => panel.scrollTop);
    expect(await send('press', { page, ref, key: 'Space' })).toMatchObject({ status: 'ok' });
    expect(await panelTop()).toBeGreaterThan(0);
    expect(await fixture.page.evaluate(() => ({ focus: document.activeElement?.id, top: scrollY }))).toEqual({ focus: 'terms', top: 0 });
    expect(await send('press', { page, ref, key: 'Shift+Space' })).toMatchObject({ status: 'ok' });
    expect(await panelTop()).toBe(0);
    await fixture.page.locator('#terms').evaluate(link => link.addEventListener('keydown', event => event.preventDefault(), { once: true }));
    await send('press', { page, ref, key: 'Space' });
    expect(await panelTop()).toBe(0);
    expect(await send('press', { page, ref, key: 'Enter' })).toMatchObject({ status: 'ok' });
    await fixture.page.waitForURL(/\/second$/);
  }, 120_000);

  it('ordinary: Space pages a focused pane and honors canceled keypress', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="log" tabindex="0" style="height:160px;overflow:auto">'
        + '<div style="height:700px">Activity entries</div></div><output></output><div style="height:1500px">Other content</div>';
      const pane = document.querySelector('#log')!;
      pane.addEventListener('scrollend', () => { document.querySelector('output')!.value = String(pane.scrollTop); });
    });
    const page = String((await inspect({})).outputs!.page);
    const pane = fixture.page.locator('#log');
    const press = (key: string) => send('press', { page, selector: '#log', key });
    const positions = () => pane.evaluate(element => [element.scrollTop, scrollY]);
    await pane.evaluate(element => element.addEventListener('keypress', event => event.preventDefault(), { once: true }));
    expect(await press('Space')).toMatchObject({ status: 'ok' });
    expect(await positions()).toEqual([0, 0]);
    expect(await press('Space')).toMatchObject({ status: 'ok' });
    expect(await positions()).toEqual([140, 0]);
    expect(await fixture.page.locator('output').textContent()).toBe('140');
    expect(await press('Shift+Space')).toMatchObject({ status: 'ok' });
    expect(await positions()).toEqual([0, 0]);
  }, 120_000);

  it('ordinary: the native search clear click commits on blur and respects a hidden button or a click veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const point = { x: 231, y: 14 };
    const setup = (mode: 'normal' | 'hidden' | 'veto') => fixture.page.evaluate(mode => {
      const css = mode === 'hidden' ? 'input::-webkit-search-cancel-button{display:none}input{text-align:right}' : '';
      document.body.innerHTML = '<style>' + css + '</style><label>Filter <input id="query" type="search"'
        + ' style="box-sizing:border-box;width:240px;height:28px"></label><button id="next">Next</button><output></output>';
      const field = document.querySelector<HTMLInputElement>('#query')!;
      const log = document.querySelector('output')!;
      field.defaultValue = mode === 'hidden' ? 'a' : 'Gate 14';
      field.focus();
      if (mode === 'veto') field.addEventListener('click', event => event.preventDefault(), { once: true });
      for (const name of ['click', 'input', 'search', 'change', 'blur']) {
        field.addEventListener(name, () => { log.value += name + ':' + field.value + '|'; });
      }
    }, mode);
    const field = fixture.page.locator('#query');
    const log = fixture.page.locator('output');
    const next = fixture.page.locator('#next');
    for (const mode of ['normal', 'hidden', 'veto'] as const) {
      await setup(mode);
      const box = (await field.boundingBox())!;
      await fixture.page.mouse.click(box.x + point.x, box.y + point.y);
      await next.focus();
      const native = await log.textContent();
      const expected = mode === 'normal' ? '' : mode === 'hidden' ? 'a' : 'Gate 14';
      expect(await field.inputValue()).toBe(expected);
      if (mode === 'normal') expect(native).toBe('click:Gate 14|input:|search:|change:|blur:|');
      await setup(mode);
      const page = String((await inspect({})).outputs!.page);
      expect(await send('click', { page, selector: '#query', click_point: point })).toMatchObject({ status: 'ok' });
      await next.focus();
      expect(await field.inputValue()).toBe(expected);
      expect(await log.textContent()).toBe(native);
    }
  }, 120_000);

  it('ordinary: Home and End move or extend native text selection with the saved anchor', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="handoff" value="Check the existing route.">'
        + '<textarea id="wrapped-note" style="width:12ch">First line wraps.\nSecond line.</textarea>';
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const place = (id: string, start: number, end = start, direction: 'none' | 'backward' = 'none') =>
      fixture.page.locator('#' + id).evaluate((field: HTMLInputElement | HTMLTextAreaElement, position) => {
        field.focus();
        field.setSelectionRange(position.start, position.end, position.direction);
      }, { start, end, direction });
    const selection = (id: string) => fixture.page.locator('#' + id).evaluate((field: HTMLInputElement | HTMLTextAreaElement) => ({
      start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection, value: field.value,
    }));
    const documentModifier = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? '' : 'Control+');
    for (const [id, key, start, end, direction] of [
      ['handoff', 'Shift+End', 5, 5, 'none'], ['handoff', 'Shift+Home', 5, 10, 'backward'],
      ['handoff', 'Home', 5, 10, 'backward'], ['handoff', 'End', 5, 5, 'none'],
      ['wrapped-note', 'Shift+End', 3, 3, 'none'],
      ['wrapped-note', documentModifier + 'Shift+Home', 20, 20, 'none'],
      ['wrapped-note', documentModifier + 'Shift+End', 7, 20, 'backward'],
      ...(documentModifier ? [['wrapped-note', 'Control+Home', 20, 20, 'none']] as const : []),
    ] as const) {
      await place(id, start, end, direction);
      await fixture.page.keyboard.press(key);
      const native = await selection(id);
      await place(id, start, end, direction);
      const outcome = await send('press', { page, ref: refFor(html, id)!, key });
      expect(outcome).toMatchObject({ status: 'ok' });
      expect(await selection(id)).toEqual(native);
      const selected = native.value.slice(native.start ?? 0, native.end ?? 0);
      expect(outcome.outputs?.selected_text).toBe(key.includes('Shift+') && selected ? selected : undefined);
    }
    await place('handoff', 5);
    await fixture.page.locator('#handoff').evaluate(field =>
      field.addEventListener('keydown', event => event.preventDefault(), { once: true }));
    const before = await selection('handoff');
    expect(await send('press', { page, ref: refFor(html, 'handoff')!, key: 'Shift+End' })).toMatchObject({ status: 'ok' });
    expect(await selection('handoff')).toEqual(before);
  }, 120_000);

  it('ordinary: Home and End extend a selection inside the rich editor', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="note" contenteditable="true" style="width:32ch;font:18px monospace">'
        + '<p><strong>Dock</strong> <em>seals</em> ready</p><p>Bay review</p></div>';
    });
    const page = String((await inspect({})).outputs!.page);
    const note = fixture.page.locator('#note');
    const place = () => note.evaluate((editor: HTMLElement) => {
      editor.focus();
      document.getSelection()!.collapse(editor.querySelector('strong')!.firstChild!, 4);
    });
    const selection = () => note.evaluate(() => document.getSelection()!.toString());
    const markup = await note.innerHTML();
    for (const key of ['Shift+End', 'Shift+Home']) {
      await place();
      await fixture.page.keyboard.press(key);
      const expected = await selection();
      await place();
      expect(await send('press', { page, selector: '#note', key })).toMatchObject({ status: 'ok' });
      expect(await selection()).toBe(expected);
      expect(await note.innerHTML()).toBe(markup);
    }
  }, 120_000);

  it('ordinary: typed date digits preserve incomplete parts and advance to the next segment', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="date" type="date" value="2027-07-31"><output id="edits"></output>';
      const date = document.querySelector<HTMLInputElement>('#date')!;
      date.addEventListener('keypress', event => { if (event.key === '9') event.preventDefault(); });
      for (const event of ['input', 'change']) date.addEventListener(event, () =>
        document.querySelector('#edits')!.append(event + ':' + date.value + '\n'));
    });
    const page = String((await inspect({})).outputs!.page);
    const date = fixture.page.locator('#date');
    // The segments come in the order of Chrome's UI language, which the Bridge reads (`calendarCursor`,
    // `chrome.i18n.getUILanguage()`): month first in American English, day first in British. ⛔ Chrome takes that
    // language from the Mac it runs on, and on macOS no launch flag sets it, so the sweep's other Mac, in British
    // English, failed the American sequence here (2026-11-28). Either way the month is typed 0, a refused 9, then 2,
    // and the day 2 then 8.
    const language = await fixture.browser.serviceWorkers()[0]!.evaluate(() =>
      (globalThis as unknown as { chrome: { i18n: { getUILanguage(): string } } }).chrome.i18n.getUILanguage());
    const order = new Intl.DateTimeFormat(language, { year: 'numeric', month: 'numeric', day: 'numeric', calendar: 'gregory',
      timeZone: 'UTC' }).formatToParts(new Date(0)).map(part => part.type).filter(type => ['year', 'month', 'day'].includes(type)).join(' ');
    expect(['month day year', 'day month year'], `no sequence here for ${language}'s date order`).toContain(order);
    const [typed, edits] = order === 'month day year'
      ? [[['0', ''], ['9', ''], ['2', ''], ['2', '2027-02-02'], ['8', '2027-02-28']],
        ['input:', 'change:', 'input:2027-02-02', 'change:2027-02-02', 'input:2027-02-28', 'change:2027-02-28']]
      : [[['2', '2027-07-02'], ['8', '2027-07-28'], ['0', ''], ['9', ''], ['2', '2027-02-28']],
        ['input:2027-07-02', 'change:2027-07-02', 'input:2027-07-28', 'change:2027-07-28', 'input:', 'change:',
          'input:2027-02-28', 'change:2027-02-28']];
    for (const [key, value] of typed) {
      expect(await send('press', { page, selector: '#date', key })).toMatchObject({ status: 'ok' });
      expect(await date.inputValue()).toBe(value);
    }
    expect((await fixture.page.locator('#edits').textContent())?.trimEnd().split('\n')).toEqual(edits);
  }, 120_000);

  it('ordinary: Left and Right match native caret movement, extension and cancellation', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="lane" value="Bay 👩‍🔧J">'
        + '<input id="rtl" dir="rtl" value="אבגד">'
        + '<input id="word" value="Depot clearance Caton-Blue">'
        + '<textarea id="vertical" style="writing-mode:vertical-rl">ABC\nDEF\nGHI</textarea>'
        + '<input id="locked" readonly value="Keep this">';
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const wordModifier = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Alt' : 'Control');
    for (const [id, start, keys] of [
      ['lane', null, ['Shift+ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowRight', 'ArrowLeft']],
      ['rtl', 0, ['Shift+ArrowLeft', 'ArrowRight']],
      ['word', null, ['Shift+' + wordModifier + '+ArrowLeft', wordModifier + '+ArrowRight']],
      ['vertical', 1, ['Shift+ArrowLeft', 'Shift+ArrowRight']],
      ['locked', null, ['Shift+ArrowLeft', 'Shift+' + wordModifier + '+ArrowLeft']],
    ] as const) {
      const field = fixture.page.locator('#' + id);
      const place = () => field.evaluate((control: HTMLInputElement | HTMLTextAreaElement, from) => {
        control.focus();
        const at = from ?? control.value.length;
        control.setSelectionRange(at, at);
      }, start);
      const snapshot = () => field.evaluate((control: HTMLInputElement | HTMLTextAreaElement) => {
        const { value, selectionStart, selectionEnd, selectionDirection } = control;
        return { value, selectionStart, selectionEnd, selectionDirection,
          selected: value.slice(selectionStart ?? 0, selectionEnd ?? 0) };
      });
      await place();
      const native: Array<Awaited<ReturnType<typeof snapshot>>> = [];
      for (const key of keys) {
        await fixture.page.keyboard.press(key);
        native.push(await snapshot());
      }
      await place();
      for (const [index, key] of keys.entries()) {
        const actual = await send('press', { page, ref: refFor(html, id)!, key });
        const expected = native[index]!;
        expect(actual).toMatchObject({ status: 'ok' });
        expect(await snapshot()).toEqual(expected);
        expect(actual.outputs?.selected_text).toBe(key.startsWith('Shift+') ? expected.selected || undefined : undefined);
      }
    }

    const lane = fixture.page.locator('#lane');
    await lane.evaluate((field: HTMLInputElement) => {
      field.focus();
      field.setSelectionRange(0, 0);
      field.addEventListener('keydown', event => event.preventDefault(), { once: true });
    });
    const canceled = await send('press', { page, ref: refFor(html, 'lane')!, key: 'Shift+ArrowRight' });
    expect(canceled).toMatchObject({ status: 'ok' });
    expect(canceled.outputs).not.toHaveProperty('selected_text');
    expect(await lane.evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd])).toEqual([0, 0]);
  }, 120_000);

  it('ordinary: Up and Down match native textarea movement and range extension', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const text = 'Dock-A/SR-21 hold\nB/9\nDock-C/SR-62 ready';
    await fixture.page.evaluate(value => {
      document.body.innerHTML = '<textarea id="handoff" style="font:16px/1.5 monospace;width:26rem;height:18rem"></textarea>'
        + '<textarea id="vertical" dir="rtl" style="writing-mode:vertical-rl;height:18rem"></textarea>'
        + '<textarea id="locked" readonly></textarea>';
      for (const field of document.querySelectorAll('textarea')) field.value = value;
    }, text);
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const keys = ['Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowUp', 'ArrowUp'];
    for (const id of ['handoff', 'vertical', 'locked']) {
      const field = fixture.page.locator('#' + id);
      const place = () => field.evaluate((note: HTMLTextAreaElement) => {
        note.focus();
        note.setSelectionRange(7, 7);
      });
      const snapshot = () => field.evaluate((note: HTMLTextAreaElement) => ({
        value: note.value, start: note.selectionStart, end: note.selectionEnd, direction: note.selectionDirection,
        selected: note.value.slice(note.selectionStart, note.selectionEnd),
      }));
      await place();
      const expected: Array<Awaited<ReturnType<typeof snapshot>>> = [];
      for (const key of keys) {
        await fixture.page.keyboard.press(key);
        expected.push(await snapshot());
      }
      if (id === 'handoff') expect(expected[0]?.selected).toBe('SR-21 hold\nB/9');
      await place();
      for (const [i, key] of keys.entries()) {
        const outcome = await send('press', { page, ref: refFor(html, id)!, key });
        expect(outcome).toMatchObject({ status: 'ok' });
        expect(await snapshot()).toEqual(expected[i]);
        expect(outcome.outputs?.selected_text).toBe(key.startsWith('Shift+') ? expected[i]!.selected || undefined : undefined);
      }
    }
    const field = fixture.page.locator('#handoff');
    await field.evaluate((note: HTMLTextAreaElement) => {
      note.focus();
      note.setSelectionRange(7, 7);
      note.addEventListener('keydown', event => event.preventDefault(), { once: true });
    });
    const canceled = await send('press', { page, ref: refFor(html, 'handoff')!, key: 'Shift+ArrowDown' });
    expect(canceled).toMatchObject({ status: 'ok' });
    expect(canceled.outputs).not.toHaveProperty('selected_text');
    expect(await field.evaluate((note: HTMLTextAreaElement) => [note.selectionStart, note.selectionEnd])).toEqual([7, 7]);
  }, 120_000);

  it('ordinary: a scoped wheel gesture honors a canceled default and otherwise scrolls its pane', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.style.minHeight = '200vh';
      document.body.innerHTML = '<section id="timeline" tabindex="0" style="height:120px;overflow:auto">'
        + '<div style="height:600px">Departure timeline</div></section><output></output>';
      const pane = document.querySelector<HTMLElement>('#timeline')!;
      const log = document.querySelector('output')!;
      let first = true;
      pane.addEventListener('wheel', event => {
        if (first) event.preventDefault();
        first = false;
        log.value += `${event.deltaX},${event.deltaY},${event.deltaMode},${event.defaultPrevented}\n`;
      }, { passive: false });
    });
    const page = String((await inspect({})).outputs!.page);
    const pane = fixture.page.locator('#timeline');
    for (const [prevented, offset] of [[true, 0], [false, 120]] as const) {
      const result = await send('wheel', { page, selector: '#timeline', direction: 'down', pixels: 120 }, BRIDGE_WHEEL_OUTPUT_KEYS);
      expect(result).toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: prevented } });
      expect(await pane.evaluate(element => [element.scrollTop, window.scrollY])).toEqual([offset, 0]);
    }
    expect(await fixture.page.locator('output').textContent()).toBe('0,120,0,true\n0,120,0,false\n');
  }, 120_000);

  it('ordinary: moving from a hovered child to another control sends native pointer boundaries', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="group" style="margin-top:60px"><button id="preview"><span id="label">Preview</span></button>'
        + ' <button id="review">Review</button></div><output></output>';
      const log = document.querySelector('output')!;
      for (const id of ['group', 'preview', 'label', 'review']) {
        const element = document.getElementById(id)!;
        const boundary = ['pointerenter', 'pointerout', 'pointerleave', 'pointerover', 'mouseout', 'mouseleave'];
        for (const type of [...boundary, 'click']) {
          element.addEventListener(type, event => {
            if (event.target !== element) return;
            if (!log.hasAttribute('data-record')) return;
            const related = (event as MouseEvent).relatedTarget as Element | null;
            log.value += [id, type, related?.id ?? '', event.composed].join(':') + ' ';
          });
        }
      }
    });
    const preview = fixture.page.locator('#label');
    const review = fixture.page.locator('#review');
    const log = fixture.page.locator('output');
    const record = () => log.evaluate(element => element.setAttribute('data-record', ''));
    await setup();
    await preview.hover();
    await record();
    await review.click();
    const native = await log.textContent();
    expect(native).toContain('preview:pointerleave:review:false');
    expect(native).toContain('review:pointerenter:label:false');
    // The real cursor is still over Review. Drawn again under it, the new Review is entered by Chrome's
    // own hover update whenever that runs (pointerover from the old, detached Review, then the enters), and
    // under load that was after recording began (2026-11-28, the release's exported suite, twice). Parked
    // in the empty corner, the cursor is over nothing the log watches.
    await fixture.page.mouse.move(0, 0);
    await setup();
    const page = String((await inspect({})).outputs!.page);
    expect(await send('hover', { page, selector: '#label' }, BRIDGE_HOVER_OUTPUT_KEYS)).toMatchObject({ status: 'ok' });
    await record();
    expect(await send('click', { page, selector: '#review' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await log.textContent()).toBe(native);
  }, 120_000);

  it('ordinary: a primary click carries native pointer metadata and preserves activation', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<label><input id="confirmation" type="checkbox"> Confirm</label><output></output>';
      const checkbox = document.querySelector<HTMLInputElement>('#confirmation')!;
      const log = document.querySelector('output')!;
      checkbox.addEventListener('click', event => {
        if (checkbox.dataset.cancel === 'true') event.preventDefault();
        log.value = JSON.stringify(event instanceof PointerEvent
          ? [event.pointerType, event.pointerId, event.isPrimary, event.button, event.buttons, event.detail, event.defaultPrevented]
          : []);
      });
    });
    const checkbox = fixture.page.locator('#confirmation');
    const log = fixture.page.locator('output');
    await setup();
    await checkbox.click();
    const native = await log.textContent();
    expect(native).toBe('["mouse",1,false,0,0,1,false]');
    expect(await checkbox.isChecked()).toBe(true);
    await setup();
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#confirmation' });
    expect(await click()).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await log.textContent()).toBe(native);
    expect(await checkbox.isChecked()).toBe(true);
    await checkbox.evaluate(field => field.setAttribute('data-cancel', 'true'));
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('["mouse",1,false,0,0,1,true]');
    expect(await checkbox.isChecked()).toBe(true);
  }, 120_000);

  it('ordinary: a selected text block has a live click ref and its selection veto is honored', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="passage" style="width:240px;margin:0;font:16px/24px monospace">North <em>gate</em> now open</p>'
        + '<p id="elsewhere">An unselected paragraph</p>';
      const passage = document.querySelector('#passage')!;
      const word = passage.querySelector('em')!.firstChild!;
      document.getSelection()!.setBaseAndExtent(word, 0, word, 4);
      passage.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    const opening = (await inspect({})).outputs!;
    const outline = outlinePage(String(opening.html));
    const ref = outline.controls.find(control => control.names.includes('North gate now open'))?.ref;
    expect(ref).toMatch(/^e\d+$/);
    expect(outline.shown.join('\n')).toContain(`[p: North gate now open](${ref})`);
    expect(outline.controls.some(control => control.names.includes('An unselected paragraph'))).toBe(false);
    const click = () => send('click', { page: String(opening.page), ref, point: { x: 170, y: 12 } });
    expect(await click()).toMatchObject({ status: 'ok' });
    const selection = () => fixture.page.evaluate(() => document.getSelection()!.toString());
    expect(await selection()).toBe('gate');
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await selection()).toBe('');
    expect(await fixture.page.locator('#passage em').textContent()).toBe('gate');
  }, 120_000);

  it('ordinary: an atomic text block selects its rendered runs after the page allows selection', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="copy-block" tabindex="0" style="user-select:all;width:320px;margin:0;font:16px/24px monospace">'
        + '<span hidden>Retired </span>Dispatch <strong>CK-204</strong> ready</p>';
      const block = document.querySelector<HTMLElement>('#copy-block')!;
      block.focus();
      block.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#copy-block', click_point: { x: 112, y: 12 } });
    const selection = () => fixture.page.evaluate(() => {
      const range = document.getSelection()!;
      return [range.toString(), range.anchorNode?.textContent, range.anchorOffset, range.focusNode?.textContent, range.focusOffset];
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect((await selection())[0]).toBe('');
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await selection()).toEqual(['Dispatch CK-204 ready', 'Dispatch ', 0, ' ready', 6]);
  }, 120_000);

  it('ordinary: a Shift-click extends backward in the editor after the page permits it', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="editor" style="width:240px;margin:0;font:16px/24px monospace" contenteditable>'
        + 'Load <strong>north</strong> gate</p>';
      const editor = document.querySelector<HTMLElement>('#editor')!;
      editor.focus();
      document.getSelection()!.collapse(editor.lastChild, 2);
      editor.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const shiftClick = () => send('click', { page, selector: '#editor', click_modifiers: ['Shift'], click_point: { x: 68, y: 12 } });
    const selected = () => fixture.page.evaluate(() => {
      const selection = document.getSelection()!;
      return [selection.anchorNode?.textContent, selection.anchorOffset, selection.focusNode?.textContent,
        selection.focusOffset, selection.toString()];
    });
    expect(await shiftClick()).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual([' gate', 2, ' gate', 2, '']);
    expect(await shiftClick()).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual([' gate', 2, 'north', 2, 'rth g']);
  }, 120_000);

  it('ordinary: double-click selects the pointed word before dblclick and honors a canceled mousedown', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p>Complete <mark id="word" tabindex="0">calibración</mark> today.</p><output></output>';
      const word = document.querySelector('#word')!;
      const log = document.querySelector('output')!;
      word.addEventListener('dblclick', () => { log.value = window.getSelection()?.toString() ?? ''; });
    });
    const word = fixture.page.locator('#word');
    const log = fixture.page.locator('output');
    await word.dblclick();
    const native = await log.textContent();
    expect(native).toBe('calibración');
    await fixture.page.evaluate(() => window.getSelection()?.removeAllRanges());
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#word', click_count: 2 });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe(native);
    await word.evaluate(element => {
      window.getSelection()?.removeAllRanges();
      element.addEventListener('selectstart', event => {
        if (event.cancelable) element.setAttribute('data-vetoed', 'true');
        event.preventDefault();
      }, { once: true });
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await word.getAttribute('data-vetoed')).toBe('true');
    expect(await log.textContent()).toBe('');
    await word.evaluate(element => {
      window.getSelection()?.removeAllRanges();
      element.addEventListener('mousedown', event => {
        if (event instanceof MouseEvent && event.detail === 2) event.preventDefault();
      });
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('');
  }, 120_000);

  it('ordinary: Shift+F10 fires the focused page context menu unless keydown is canceled', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="dock">Dock inspection</button><button id="menu">Queue audit</button><output></output>';
      const dock = document.querySelector<HTMLButtonElement>('#dock')!;
      const menu = document.querySelector<HTMLButtonElement>('#menu')!;
      const log = document.querySelector('output')!;
      dock.focus();
      dock.addEventListener('keydown', event => event.preventDefault(), { once: true });
      dock.addEventListener('contextmenu', event => {
        log.value += `menu ${event.button} ${event.pointerType}\n`;
        event.preventDefault();
        menu.focus();
      });
      document.body.addEventListener('keyup', event => {
        log.value += `up ${(event.target as Element).id}\n`;
      });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    for (let count = 0; count < 2; count++) {
      expect(await send('press', { page, selector: ':focus', key: 'Shift+F10' })).toMatchObject({ status: 'ok' });
    }
    expect(await fixture.page.locator('output').textContent()).toBe('up dock\nmenu -1 mouse\nup menu\n');
  }, 120_000);

  it('ordinary: Home and End scroll the focused pane and expose it as a scroll area', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.style.minHeight = '200vh';
      document.body.innerHTML = '<section id="berths" tabindex="0" aria-label="Berth log" style="height:120px;overflow:auto">'
        + '<button id="berth">Current berth</button><div style="height:600px"></div></section>'
        + '<section tabindex="0" aria-label="Summary" style="height:120px;overflow:auto">All berths</section>';
      const log = document.querySelector('#berths div')!;
      for (let index = 1; index <= 30; index++) {
        const entry = document.createElement('p');
        entry.textContent = 'The berth departure log for entry ' + index + ' shows no delay.';
        log.append(entry);
      }
      document.querySelector('button')!.focus();
    });
    const read = await inspect({});
    const html = htmlOf(read);
    const outline = outlinePage(html).shown.join('\n');
    expect(outline).toMatch(/\[vertical scroll area: Berth log\]\(e\d+\)/);
    expect(outline.match(/vertical scroll area/g)).toEqual(['vertical scroll area']);
    expect(outline).toMatch(/Current berth\]\(e\d+ #berth\) \[keyboard focus for press\]/);
    const page = String(read.outputs!.page);
    const ref = refFor(html, 'berth')!;
    const pane = fixture.page.locator('#berths');
    const bottom = await pane.evaluate(element => element.scrollHeight - element.clientHeight);
    expect(bottom).toBeGreaterThan(0);
    for (const [key, scrollTop] of [['End', bottom], ['Home', 0]] as const) {
      expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
      expect(await pane.evaluate(element => [element.scrollTop, window.scrollY])).toEqual([scrollTop, 0]);
    }
  }, 120_000);

  it('ordinary: native media seek keys preserve the surrounding scroll position', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const sampleRate = 8000;
    const wave = Buffer.alloc(44 + 2 * sampleRate);
    wave.write('RIFF', 0);
    wave.writeUInt32LE(wave.length - 8, 4);
    wave.write('WAVEfmt ', 8);
    wave.writeUInt32LE(16, 16);
    wave.writeUInt16LE(1, 20);
    wave.writeUInt16LE(1, 22);
    wave.writeUInt32LE(sampleRate, 24);
    wave.writeUInt32LE(2 * sampleRate, 28);
    wave.writeUInt16LE(2, 32);
    wave.writeUInt16LE(16, 34);
    wave.write('data', 36);
    wave.writeUInt32LE(wave.length - 44, 40);
    await fixture.page.evaluate(async src => {
      document.body.innerHTML = '<section id="pane" style="width:420px;height:140px;overflow:auto">'
        + '<div style="height:240px"></div><audio id="player" controls tabindex="0" aria-label="Briefing"></audio>'
        + '<div style="height:240px"></div></section>';
      const player = document.querySelector<HTMLAudioElement>('#player')!;
      const ready = new Promise(resolve => player.addEventListener('loadedmetadata', resolve, { once: true }));
      player.src = src;
      await ready;
      const pane = document.querySelector('#pane')!;
      pane.scrollTop = 200;
      player.focus({ preventScroll: true });
    }, 'data:audio/wav;base64,' + wave.toString('base64'));
    const page = String((await inspect({})).outputs!.page);
    const player = fixture.page.locator('#player');
    for (const [key, time] of [['End', 1], ['ArrowLeft', 0.99], ['Home', 0]] as const) {
      expect(await send('press', { page, selector: '#player', key })).toMatchObject({ status: 'ok' });
      expect(await player.evaluate((audio: HTMLAudioElement) =>
        [audio.currentTime, audio.paused, audio.parentElement!.scrollTop])).toEqual([time, true, 200]);
    }
  }, 120_000);

  it('ordinary: double-click selects the clicked word in a text field before the page handler', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="word-field" aria-label="Note" value="North cedar hold" spellcheck="false"'
        + ' style="font:16px monospace;width:16ch;text-align:center"><output></output>';
      const field = document.querySelector<HTMLInputElement>('#word-field')!;
      const log = document.querySelector('output')!;
      field.focus();
      field.setSelectionRange(0, 0);
      field.addEventListener('click', () => { log.value += field.selectionStart + ':' + field.selectionEnd + ' '; });
      field.addEventListener('dblclick', () => {
        log.value += field.value.slice(field.selectionStart!, field.selectionEnd!);
      });
    });
    const field = fixture.page.locator('#word-field');
    const log = fixture.page.locator('output');
    await setup();
    await field.dblclick();
    const native = await log.textContent();
    expect(native).toBe('8:8 6:11 cedar');
    await setup();
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#word-field', click_count: 2 });
    expect(await send('click', { page, selector: '#word-field' })).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('8:8 ');
    await field.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(0, 0);
      document.querySelector('output')!.value = '';
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe(native);
    expect(await field.inputValue()).toBe('North cedar hold');
    await field.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(0, 0);
      document.querySelector('output')!.value = '';
      element.addEventListener('mousedown', event => event.preventDefault(), { once: true });
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('0:0 0:0 ');
  }, 120_000);

  it.each([
    ['closed dropdown', '', 'ArrowDown'],
    ['vertical listbox', 'size="4" style="writing-mode:vertical-rl"', 'ArrowLeft'],
  ])('ordinary: %s arrow skips disabled choices and commits during keydown', async (kind, attributes, key) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(attrs => {
      document.body.innerHTML = '<select id="choice" aria-label="Route" ' + attrs
        + '><option selected>North</option><option disabled>Archive</option><option hidden>Hidden</option>'
        + '<optgroup label="Ready"><option>East</option><option>West</option></optgroup></select><output></output>';
      const list = document.querySelector<HTMLSelectElement>('#choice')!;
      const log = document.querySelector('output')!;
      for (const type of ['keydown', 'input', 'change', 'keyup']) {
        list.addEventListener(type, () => { log.value += type + ':' + list.value + ' '; });
      }
      list.focus();
    }, attributes);
    const list = fixture.page.locator('#choice');
    const log = fixture.page.locator('output');
    await setup();
    await fixture.page.keyboard.press(key);
    const native = await log.textContent();
    const next = kind === 'closed dropdown' && await list.evaluate(() => navigator.platform.startsWith('Mac')) ? 'North' : 'East';
    expect(await list.inputValue()).toBe(next);
    await setup();
    const page = String((await inspect({})).outputs!.page);
    expect(await send('press', { page, selector: '#choice', key })).toMatchObject({ status: 'ok' });
    expect(await list.inputValue()).toBe(next);
    expect(await log.textContent()).toBe(native);
  }, 120_000);

  it('ordinary: a native listbox option ref supports a modified mouse toggle', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<select id="checklist" multiple size="5" aria-label="Checks">'
        + '<option selected>Intake</option><option disabled>Archived</option><option id="review-row">Review</option>'
        + '</select><output></output>';
      const list = document.querySelector<HTMLSelectElement>('#checklist')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'pointerup', 'input', 'change', 'click']) {
        list.addEventListener(type, () => {
          log.value += type + ':' + [...list.selectedOptions].map(option => option.value).join(',') + ' ';
        });
      }
    });
    const option = fixture.page.locator('#review-row');
    const log = fixture.page.locator('output');
    const modifier = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta' : 'Control');
    await setup();
    await option.click({ modifiers: [modifier] });
    const native = await log.textContent();
    expect(native).toBe('pointerdown:Intake pointerup:Intake,Review input:Intake,Review change:Intake,Review click:Intake,Review ');
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const choices = browserControlEvidence(htmlOf(read), { whole: true, truncated: false })?.items
      .find(control => control.label === 'Checks')?.options;
    const ref = choices?.find(choice => choice.label === 'Review')?.ref;
    expect(typeof ref).toBe('string');
    expect(choices?.find(choice => choice.label === 'Archived')?.ref).toBe(undefined);
    const click = () => send('click', { page, ref, click_modifiers: [modifier] });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe(native);
    await option.evaluate(element => {
      document.querySelector('output')!.value = '';
      element.addEventListener('mousedown', event => event.preventDefault(), { once: true });
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('pointerdown:Intake,Review pointerup:Intake,Review click:Intake,Review ');
  }, 120_000);

  it('ordinary: native listbox Shift-click keeps the anchor and skips disabled options', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<select multiple size="5" aria-label="Checks" id="checks">'
        + '<option id="first" selected>Intake</option><option disabled>Archived</option>'
        + '<option id="middle">Review</option><option id="last">Release</option></select><output></output>';
      const list = document.querySelector<HTMLSelectElement>('#checks')!;
      const log = document.querySelector('output')!;
      for (const type of ['input', 'change']) {
        list.addEventListener(type, () => { log.value += type + ':' + [...list.selectedOptions].map(row => row.label).join(',') + ' '; });
      }
    });
    const clicks = ['#first', '#last', '#middle'];
    const log = fixture.page.locator('output');
    await setup();
    for (const [index, selector] of clicks.entries()) {
      await fixture.page.locator(selector).click({ modifiers: index ? ['Shift'] : [] });
    }
    const native = await log.textContent();
    expect(native).toBe('input:Intake,Review,Release change:Intake,Review,Release input:Intake,Review change:Intake,Review ');
    await setup();
    const page = String((await inspect({})).outputs!.page);
    for (const [index, selector] of clicks.entries()) {
      expect(await send('click', { page, selector, ...(index ? { click_modifiers: ['Shift'] } : {}) }))
        .toMatchObject({ status: 'ok' });
    }
    expect(await log.textContent()).toBe(native);
  }, 120_000);

  it('ordinary: native listbox paging counts disabled and group rows', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<label for="gates">Gate list</label><select id="gates" size="4">'
        + '<option>A</option><option selected>B</option><optgroup label="Group"><option disabled>C</option>'
        + '<option>D</option><option>E</option><option>F</option></optgroup><option>G</option></select>';
      document.querySelector('select')!.focus();
    });
    await setup();
    const control = fixture.page.locator('#gates');
    const keys = ['PageDown', 'PageUp'] as const;
    const expected = [];
    for (const key of keys) {
      await fixture.page.keyboard.press(key);
      expected.push(await control.inputValue());
    }
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'gates')!;
    for (const [index, key] of keys.entries()) {
      expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
      expect(await control.inputValue()).toBe(expected[index]);
    }
  }, 120_000);

  it('ordinary: time arrows commit a minute with the native event ordering', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="clock" type="time" value="08:59" step="60"><pre id="events"></pre>';
      const input = document.querySelector('input')!;
      const events = document.querySelector('pre')!;
      input.focus();
      for (const phase of ['keydown', 'input', 'change', 'keyup']) input.addEventListener(phase, () => {
        events.textContent += phase + ' ' + input.value + '\n';
      });
    });
    await setup();
    const keys = ['ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
    const log = fixture.page.locator('#events');
    for (const key of keys) await fixture.page.keyboard.press(key);
    const expected = await log.textContent();
    expect(expected).toContain('input 08:00\nchange 08:00');
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'clock')!;
    for (const key of keys) expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe(expected);
  }, 120_000);

  it('ordinary: Shift+PageUp and Shift+PageDown extend across the wrapped textarea viewport', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const text = 'North bay\nCheck cable\nRead manifest\nMark release\nMove cart\nClose door\nInspect seals\nOpen annex';
    await fixture.page.evaluate(value => {
      document.body.innerHTML = '<textarea id="log" style="width:94px;height:98px;box-sizing:content-box;padding:0;font:16px/20px monospace"></textarea>';
      document.querySelector('textarea')!.value = value;
    }, text);
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'log')!;
    const field = fixture.page.locator('#log');
    const place = (start: number, end: number, direction: 'backward' | 'forward') =>
      field.evaluate((log: HTMLTextAreaElement, position) => {
        log.focus();
        log.setSelectionRange(position.start, position.end, position.direction);
      }, { start, end, direction });
    const snapshot = () => field.evaluate((log: HTMLTextAreaElement) => ({
      start: log.selectionStart, end: log.selectionEnd, direction: log.selectionDirection, value: log.value,
      focus: log.ownerDocument.activeElement === log,
    }));
    for (const [key, start, end, direction] of [
      ['Shift+PageDown', 7, 24, 'backward'],
      ['Shift+PageUp', 48, 48, 'forward'],
    ] as const) {
      await place(start, end, direction);
      await fixture.page.keyboard.press(key);
      const native = await snapshot();
      await place(start, end, direction);
      const result = await send('press', { page, ref, key });
      expect(await snapshot()).toEqual(native);
      expect(result).toMatchObject({ status: 'ok', outputs: { selected_text: text.slice(native.start, native.end) } });
    }
  }, 120_000);

  it('ordinary: Select All stays in the focused editor and respects a canceled keydown', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const text = 'First line\n  Second line';
    const key = await fixture.page.evaluate(value => {
      document.body.innerHTML = '<p>Outside the editors</p><textarea id="note" readonly></textarea>'
        + '<div id="rich-note" contenteditable="true">Rich draft</div><output id="edits"></output>';
      const note = document.querySelector<HTMLTextAreaElement>('#note')!;
      note.value = value;
      note.addEventListener('input', () => document.querySelector('#edits')!.append('input'));
      return navigator.platform.startsWith('Mac') ? 'Meta+a' : 'Control+a';
    }, text);
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const note = fixture.page.locator('#note');
    const press = { page, ref: refFor(html, 'note')!, key };
    const place = () => note.evaluate((field: HTMLTextAreaElement) => { field.focus(); field.setSelectionRange(3, 3); });
    const state = () => note.evaluate((field: HTMLTextAreaElement) =>
      [field.value, field.selectionStart, field.selectionEnd, field === document.activeElement]);
    await place();
    expect(await send('press', press)).toMatchObject({ status: 'ok', outputs: { selected_text: text } });
    expect(await state()).toEqual([text, 0, text.length, true]);
    expect(await fixture.page.locator('#edits').textContent()).toBe('');
    await place();
    await note.evaluate(field => field.addEventListener('keydown', event => event.preventDefault(), { once: true }));
    const canceled = await send('press', press);
    expect(canceled).toMatchObject({ status: 'ok' });
    expect(canceled.outputs).not.toHaveProperty('selected_text');
    expect(await state()).toEqual([text, 3, 3, true]);
    expect(await send('press', { page, ref: refFor(html, 'rich-note')!, key })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.evaluate(() => [document.activeElement?.id, document.getSelection()?.toString()]))
      .toEqual(['rich-note', 'Rich draft']);
  }, 120_000);

  it('ordinary: document Select All honors CSS selection and a page selectstart veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const key = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<aside style="user-select:none">Outside the preview</aside>'
        + '<section id="preview" tabindex="0"><p>First inspection note</p><p>Second inspection note</p></section>';
      document.querySelector<HTMLElement>('#preview')!.focus();
      return navigator.platform.startsWith('Mac') ? 'Meta+a' : 'Control+a';
    });
    const read = await inspect({});
    const press = () => send('press', { page: read.outputs!.page, ref: refFor(htmlOf(read), 'preview')!, key });
    const selection = () => fixture.page.evaluate(() => [document.getSelection()!.toString(), document.activeElement?.id]);
    await fixture.page.evaluate(() => document.body.addEventListener('selectstart', event => event.preventDefault(), { once: true }));
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await selection()).toEqual(['', 'preview']);
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await selection()).toEqual(['First inspection note\n\nSecond inspection note', 'preview']);
  }, 120_000);

  it('ordinary: a shifted digit inserts its US glyph and honors a keypress veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="address" value="opsnorth.example"><output></output>';
      const field = document.querySelector<HTMLInputElement>('#address')!;
      const output = document.querySelector('output')!;
      field.focus();
      field.setSelectionRange(3, 3);
      field.addEventListener('keydown', event => output.append(`${event.key}:${event.code}:${event.keyCode} `));
      field.addEventListener('keypress', event => output.append(`${event.key}:${event.which} `));
      field.addEventListener('input', event => output.append((event as InputEvent).data!));
      field.addEventListener('keypress', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const press = () => send('press', { page, selector: '#address', key: 'Shift+2' });
    const address = fixture.page.locator('#address');
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await address.inputValue()).toBe('opsnorth.example');
    expect(await press()).toMatchObject({ status: 'ok', outputs: { pressed: 'Shift+2' } });
    expect(await address.inputValue()).toBe('ops@north.example');
    expect(await fixture.page.locator('output').textContent()).toBe('@:Digit2:50 @:64 @:Digit2:50 @:64 @');
  }, 120_000);

  it.each([
    ['Copy', 'copy', 'c', true],
    ['Cut', 'cut', 'x', false],
    ['Shift+Delete', 'cut', 'delete', false],
  ] as const)(
    'ordinary: %s matches the native editing shortcut and honors cancellation',
    async (_name, clipboardEvent, character, readOnly) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      const setup = () => fixture.page.evaluate(({ clipboardEvent, character, readOnly }) => {
        document.body.innerHTML = '<textarea id="excerpt">Rail gate C12</textarea><output></output>';
        const excerpt = document.querySelector<HTMLTextAreaElement>('#excerpt')!;
        const log = document.querySelector('output')!;
        excerpt.readOnly = readOnly;
        excerpt.addEventListener('keydown', event => {
          if (event.key.toLowerCase() !== character) return;
          log.value += 'keydown ';
          if (excerpt.dataset.cancel === 'true') event.preventDefault();
        });
        excerpt.addEventListener(clipboardEvent, event => {
          event.preventDefault();
          if (event instanceof ClipboardEvent && event.clipboardData?.types.length === 0
            && excerpt.value.slice(excerpt.selectionStart, excerpt.selectionEnd) === 'gate C12') log.value += clipboardEvent + ' ';
        });
        for (const type of ['beforeinput', 'input']) {
          excerpt.addEventListener(type, event => {
            if ((event as InputEvent).inputType === 'deleteContentForward') log.value += type + ' ';
          });
        }
        excerpt.addEventListener('keyup', event => {
          if (event.key.toLowerCase() === character) log.value += 'keyup ';
        });
        excerpt.focus();
        excerpt.setSelectionRange(5, 13);
      }, { clipboardEvent, character, readOnly });
      const mac = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac'));
      const key = character === 'delete' ? 'Shift+Delete' : (mac ? 'Meta+' : 'Control+') + character;
      const forwardDelete = mac && character === 'delete';
      const log = fixture.page.locator('output');
      await setup();
      await fixture.page.keyboard.press(key);
      const native = await log.textContent();
      expect(native).toBe('keydown ' + (forwardDelete ? 'beforeinput input' : clipboardEvent) + ' keyup ');
      await setup();
      const page = String((await inspect({})).outputs!.page);
      const shortcut = () => send('press', { page, selector: '#excerpt', key });
      expect(await shortcut()).toMatchObject({ status: 'ok', outputs: { pressed: key } });
      expect(await log.textContent()).toBe(native);
      const excerpt = fixture.page.locator('#excerpt');
      const selection = () => excerpt.evaluate((field: HTMLTextAreaElement) => [field.value, field.selectionStart, field.selectionEnd]);
      const remaining = forwardDelete ? ['Rail ', 5, 5] : ['Rail gate C12', 5, 13];
      expect(await selection()).toEqual(remaining);
      await excerpt.evaluate(field => field.setAttribute('data-cancel', 'true'));
      expect(await shortcut()).toMatchObject({ status: 'ok' });
      expect(await log.textContent()).toBe(native + 'keydown keyup ');
      expect(await selection()).toEqual(remaining);
    }, 120_000);

  it.each([['Backspace', 'Backward'], ['Delete', 'Forward']] as const)(
    'ordinary: word %s matches native editing and respects canceled beforeinput', async (operation, direction) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const text = 'Inspect bay A3\nKeep  lockout pending';
    const note = fixture.page.locator('#notes');
    const key = await note.evaluate((field: HTMLTextAreaElement, args) => {
      field.value = args.text;
      const log = document.createElement('output');
      log.id = 'word-edit-events';
      document.body.append(log);
      for (const phase of ['keydown', 'beforeinput', 'input', 'keyup']) {
        field.addEventListener(phase, event => {
          if (event instanceof KeyboardEvent && event.key !== args.operation) return;
          log.textContent += JSON.stringify([phase, (event as InputEvent).inputType ?? null,
            field.value, field.selectionStart, field.selectionEnd]) + '\n';
        });
      }
      return (navigator.platform.startsWith('Mac') ? 'Alt+' : 'Control+') + args.operation;
    }, { text, operation });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'notes')!;
    const events = () => fixture.page.locator('#word-edit-events').textContent();
    const place = (start: number, end: number) => note.evaluate((field: HTMLTextAreaElement, args) => {
      field.value = args.text;
      field.focus();
      field.setSelectionRange(args.start, args.end);
      document.querySelector('#word-edit-events')!.textContent = '';
    }, { start, end, text });
    const caret = operation === 'Backspace' ? text.length : 'Inspect bay '.length;
    for (const [start, end, editType] of [[caret, caret, 'deleteWord' + direction], [2, 7, 'deleteContent' + direction]] as const) {
      await place(start, end);
      await fixture.page.keyboard.press(key);
      const native = await events();
      expect(native).toContain(editType);
      await place(start, end);
      expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
      expect(await events()).toBe(native);
    }
    await place(caret, caret);
    await note.evaluate(field => field.addEventListener('beforeinput', event => event.preventDefault(), { once: true }));
    expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
    expect(await note.inputValue()).toBe(text);
    expect((await events())?.trimEnd().split('\n').map(line => JSON.parse(line)[0])).toEqual(['keydown', 'beforeinput', 'keyup']);
  }, 120_000);

  it('ordinary: a slider track click follows the native direction, step, and press veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="level" type="range" aria-label="Level" dir="rtl" min="10" max="90" step="5"'
        + ' value="10" style="width:240px"><output></output>';
      const level = document.querySelector<HTMLInputElement>('#level')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'input', 'pointerup', 'change', 'click']) {
        level.addEventListener(type, () => { log.value += type + ':' + level.value + '|'; });
      }
    });
    const point = { x: 60, y: 8 };
    const level = fixture.page.locator('#level');
    const log = fixture.page.locator('output');
    await level.click({ position: point });
    const native = await log.textContent();
    expect(native).toBe('pointerdown:10|input:70|pointerup:70|change:70|click:70|');
    const reset = () => level.evaluate((input: HTMLInputElement) => {
      input.value = '10';
      document.querySelector('output')!.value = '';
    });
    await reset();
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#level', click_point: point });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe(native);
    await reset();
    await level.evaluate(input => input.addEventListener('mousedown', event => event.preventDefault(), { once: true }));
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('pointerdown:10|pointerup:10|click:10|');
  }, 120_000);

  it('ordinary: a word deletion shares browser history with Undo and Redo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const mac = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<label>Draft <input id="draft" value="North gate"></label><output></output>';
      const draft = document.querySelector<HTMLInputElement>('#draft')!;
      const log = document.querySelector('output')!;
      draft.focus();
      draft.setSelectionRange(10, 10);
      draft.addEventListener('input', event => {
        log.value += (event as InputEvent).inputType + ':' + draft.value + ':' + draft.selectionStart + ':' + draft.selectionEnd + '|';
      });
      return navigator.platform.startsWith('Mac');
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: '#draft', key });
    const modifier = mac ? 'Meta+' : 'Control+';
    expect(await press(mac ? 'Alt+Backspace' : 'Control+Backspace')).toMatchObject({ status: 'ok' });
    expect(await press(modifier + 'z')).toMatchObject({ status: 'ok' });
    expect(await press(modifier + 'Shift+z')).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('output').textContent())
      .toBe('deleteWordBackward:North :6:6|historyUndo:North gate:10:10|historyRedo:North :6:6|');
  }, 120_000);

  it('ordinary: default disclosure activation honors a page veto and releases temporary focus on Tab', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="start">Overview</button><details id="details"><p>Guide</p></details>'
        + '<button id="next">Continue</button>';
      document.querySelector('#details')!.addEventListener('click', event => event.preventDefault(), { once: true });
      document.querySelector('#next')!.addEventListener('click', () => { document.body.dataset.continued = 'yes'; });
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (selector: string, key: string) => send('press', { page, selector, key });
    const focused = () => fixture.page.evaluate(() => document.activeElement?.id);
    const details = fixture.page.locator('#details');
    const expanded = () => details.evaluate((node: HTMLDetailsElement) => node.open);
    expect(await press('#start', 'Tab')).toMatchObject({ status: 'ok' });
    expect(await focused()).toBe('details');
    expect(await press(':focus', 'Enter')).toMatchObject({ status: 'ok' });
    expect(await expanded()).toBe(false);
    expect(await press(':focus', 'Space')).toMatchObject({ status: 'ok' });
    expect(await expanded()).toBe(true);
    expect(await press(':focus', 'Tab')).toMatchObject({ status: 'ok' });
    expect(await focused()).toBe('next');
    expect(await details.getAttribute('tabindex')).toBe(null);
    expect(await fixture.page.locator('body').getAttribute('data-continued')).toBe(null);
    expect(await press(':focus', 'Shift+Tab')).toMatchObject({ status: 'ok' });
    expect(await focused()).toBe('details');
  }, 120_000);

  it('ordinary: word deletions commit once when focus leaves the field', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<label>Draft <input id="draft" value="Aisle north gate"></label>'
        + '<button id="next">Review</button><output></output>';
      const draft = document.querySelector<HTMLInputElement>('#draft')!;
      const log = document.querySelector('output')!;
      for (const type of ['input', 'change', 'blur']) {
        draft.addEventListener(type, () => { log.value += type + ':' + draft.value + '|'; });
      }
      draft.focus();
      draft.setSelectionRange(draft.value.length, draft.value.length);
    });
    const wordDelete = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Alt+Backspace' : 'Control+Backspace');
    const log = fixture.page.locator('output');
    for (const second of [wordDelete, 'x']) {
      const keys = [wordDelete, second, 'Tab'];
      await setup();
      for (const key of keys) await fixture.page.keyboard.press(key);
      const native = (await log.textContent())!;
      expect(native.match(/change:/g)?.length).toBe(1);
      expect(native.split('|').map(entry => entry.split(':')[0])).toEqual(['input', 'input', 'change', 'blur', '']);
      await setup();
      const page = String((await inspect({})).outputs!.page);
      for (const key of keys) expect(await send('press', { page, selector: '#draft', key })).toMatchObject({ status: 'ok' });
      expect(await log.textContent()).toBe(native);
      expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe('next');
    }
  }, 120_000);

  it('ordinary: Delete and Backspace give the focused text field a chance to cancel', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const field = fixture.page.locator('#q');
    await field.evaluate(element => {
      const log = document.createElement('output');
      log.id = 'deletion-events';
      document.body.append(log);
      for (const type of ['keydown', 'beforeinput', 'input', 'keyup']) {
        element.addEventListener(type, event => {
          log.textContent += JSON.stringify([event.type, (event as InputEvent).inputType, event.cancelable]) + '\n';
        });
      }
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'q')!;
    const value = 'Batch / HOLD-QZ';
    const place = (caret: number, cancel: boolean) => field.evaluate((input: HTMLInputElement, args) => {
      input.value = args.value;
      input.focus();
      input.setSelectionRange(args.caret, args.caret);
      document.querySelector('#deletion-events')!.textContent = '';
      if (args.cancel) input.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    }, { value, caret, cancel });
    const snapshot = () => field.evaluate((input: HTMLInputElement) => ({
      value: input.value, start: input.selectionStart, end: input.selectionEnd,
      events: document.querySelector('#deletion-events')!.textContent,
    }));
    for (const [key, inputType] of [['Delete', 'deleteContentForward'], ['Backspace', 'deleteContentBackward']] as const) {
      for (const [caret, cancel] of [[8, true], [8, false], [key === 'Delete' ? value.length : 0, false]] as const) {
        await place(caret, cancel);
        await fixture.page.keyboard.press(key);
        const native = await snapshot();
        expect(native.events).toContain(`["beforeinput","${inputType}",true]`);
        if (cancel) expect(native).toMatchObject({ value, start: caret, end: caret });
        await place(caret, cancel);
        expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok' });
        expect(await snapshot()).toEqual(native);
      }
    }
  }, 120_000);

  it('ordinary: Tab and Shift+Tab respect positive tab order and preserve ties', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = `<main>
        <input id="default-a">
        <input id="third" tabindex="3">
        <input id="start" tabindex="1">
        <input id="disabled" tabindex="2" disabled>
        <input id="tie-a" tabindex="2">
        <input id="negative" tabindex="-1">
        <input id="tie-b" tabindex="2">
        <input id="default-b" tabindex="0">
      </main>`;
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    for (const [from, key, to] of [
      ['start', 'Tab', 'tie-a'], ['tie-a', 'Tab', 'tie-b'], ['tie-b', 'Shift+Tab', 'tie-a'],
      ['tie-b', 'Tab', 'third'], ['third', 'Tab', 'default-a'], ['default-a', 'Tab', 'default-b'],
    ]) {
      expect(await send('press', { page, ref: refFor(html, from!)!, key })).toMatchObject({ status: 'ok', outputs: { pressed: key } });
      expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe(to);
    }
  }, 120_000);

  it('ordinary: Tab follows native focus into and out of a same-origin iframe in a modal', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<input id="outside"><dialog><input id="before">'
        + '<iframe title="Nested fields"></iframe><input id="after"></dialog>';
      const frame = document.querySelector('iframe')!;
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      frame.srcdoc = '<svg><slot></slot></svg><input id="frame-last" value="Keep this"><input id="frame-first" tabindex="1">';
      await loaded;
      document.querySelector('dialog')!.showModal();
      document.querySelector<HTMLInputElement>('#before')!.focus();
    });
    const focused = () => fixture.page.evaluate(() => {
      const control = document.activeElement;
      return control instanceof HTMLIFrameElement ? control.contentDocument?.activeElement?.id : control?.id;
    });
    const path = [
      ['before', 'Tab', 'frame-first'], ['frame-first', 'Tab', 'frame-last'], ['frame-last', 'Tab', 'after'],
      ['after', 'Shift+Tab', 'frame-last'], ['frame-last', 'Shift+Tab', 'frame-first'], ['frame-first', 'Shift+Tab', 'before'],
    ] as const;
    for (const [, key, to] of path) {
      await fixture.page.keyboard.press(key);
      expect(await focused()).toBe(to);
    }
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    for (const [from, key, to] of path) {
      expect(await send('press', { page, ref: refFor(html, from)!, key })).toMatchObject({ status: 'ok', outputs: { pressed: key } });
      expect(await focused()).toBe(to);
    }
    expect(await fixture.page.frameLocator('iframe').locator('#frame-last').inputValue()).toBe('Keep this');
  }, 120_000);

  it('ordinary: Tab uses the checked radio in each form or tree and preserves the choice', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = `<input id="before">
        <form><input id="walkup" type="radio" name="intake" checked>
          <input id="scheduled" type="radio" name="intake"><input id="vehicle"></form>
        <form><input id="archive-first" type="radio" name="intake">
          <input id="archive-checked" type="radio" name="intake" checked></form>
        <input id="outside-checked" type="radio" name="intake" checked>
        <input id="outside-other" type="radio" name="intake"><div id="component"></div><input id="after">`;
      const shadow = document.querySelector('#component')!.attachShadow({ mode: 'open' });
      shadow.innerHTML = `<input id="closed-choice" type="radio" name="intake" checked disabled>
        <input id="inner-first" type="radio" name="intake"><input id="inner-other" type="radio" name="intake">`;
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const focused = () => fixture.page.evaluate(() => {
      const node = document.activeElement;
      return node?.shadowRoot?.activeElement?.id ?? node?.id;
    });
    for (const [from, key, to] of [
      ['before', 'Tab', 'walkup'], ['walkup', 'Tab', 'vehicle'], ['vehicle', 'Shift+Tab', 'walkup'],
      ['scheduled', 'Shift+Tab', 'walkup'], ['vehicle', 'Tab', 'archive-checked'],
      ['archive-checked', 'Tab', 'outside-checked'], ['outside-checked', 'Tab', 'inner-first'],
      ['inner-first', 'Tab', 'after'],
    ] as const) {
      await fixture.page.locator('#' + from).focus();
      await fixture.page.keyboard.press(key);
      expect(await focused()).toBe(to);
      await fixture.page.locator('#' + from).focus();
      expect(await send('press', { page, ref: refFor(html, from)!, key })).toMatchObject({ status: 'ok' });
      expect(await focused()).toBe(to);
    }
    const checked = await fixture.page.locator('input:checked').evaluateAll(inputs => inputs.map(input => input.id));
    expect(checked.sort()).toEqual(['archive-checked', 'closed-choice', 'outside-checked', 'walkup']);
  }, 120_000);

  it('ordinary: listbox typeahead skips disabled matches and honors a canceled keypress', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<select id="routes" size="4"><option selected>Intake</option>'
        + '<optgroup label="Archived" disabled><option>Priority archive</option></optgroup>'
        + '<option value="packing">Packing bench</option><option>Priority yard</option></select>'
        + '<output id="typeahead-events"></output>';
      const routes = document.querySelector<HTMLSelectElement>('#routes')!;
      routes.focus();
      for (const phase of ['keydown', 'keypress', 'input', 'change', 'keyup']) {
        routes.addEventListener(phase, () => document.querySelector('#typeahead-events')!
          .append(phase + ':' + routes.selectedOptions[0]?.label + ' '));
      }
      routes.addEventListener('keypress', event => event.preventDefault(), { once: true });
    });
    const read = await inspect({});
    const press = { page: String(read.outputs!.page), ref: refFor(htmlOf(read), 'routes')!, key: 'p', watch_ms: 0 };
    const events = fixture.page.locator('#typeahead-events');
    const routes = fixture.page.locator('#routes');
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await routes.inputValue()).toBe('Intake');
    expect(await events.textContent()).toBe('keydown:Intake keypress:Intake keyup:Intake ');
    await events.evaluate(node => { node.textContent = ''; });
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await routes.inputValue()).toBe('packing');
    expect(await events.textContent()).toBe('keydown:Intake keypress:Intake change:Packing bench keyup:Packing bench ');
    expect(await send('press', press)).toMatchObject({ status: 'ok' });
    expect(await routes.inputValue()).toBe('Priority yard');
    await routes.evaluate((list: HTMLSelectElement) => {
      list.blur();
      list.innerHTML = '<optgroup label="Dock"><option>Packing bench</option><option>Priority yard</option></optgroup>';
      list.selectedIndex = -1;
      list.focus();
    });
    const refreshed = await inspect({ page: press.page });
    expect(await send('press', { ...press, ref: refFor(htmlOf(refreshed), 'routes')! })).toMatchObject({ status: 'ok' });
    expect(await routes.inputValue()).toBe('Packing bench');
  }, 120_000);

  it('ordinary: listbox Select All skips unavailable rows and only emits changes for new selections', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = `<select id="routes" multiple size="6" aria-label="Routes">
        <option>A</option><option selected>B</option><option disabled>C</option>
        <optgroup label="Unavailable" disabled><option selected>D</option></optgroup>
        <option hidden>E</option><option>F</option>
      </select><output></output>`;
      const list = document.querySelector<HTMLSelectElement>('#routes')!;
      const log = document.querySelector('output')!;
      for (const type of ['input', 'change']) {
        list.addEventListener(type, () => { log.value += type + ' '; });
      }
      list.focus();
    });
    const state = () => fixture.page.evaluate(() => [
      [...document.querySelector<HTMLSelectElement>('#routes')!.selectedOptions].map(option => option.value).join(''),
      document.querySelector('output')!.value,
    ]);
    const key = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+a' : 'Control+a');
    await setup();
    const keys = [key, 'Shift+ArrowUp', key, key, 'Shift+ArrowUp'];
    const native = [];
    for (const key of keys) {
      await fixture.page.keyboard.press(key);
      native.push(await state());
    }
    expect(native).toEqual([
      ['ABDF', 'input change '],
      ['ABD', 'input change input change '],
      ['ABDF', 'input change input change input change '],
      ['ABDF', 'input change input change input change '],
      ['ABDF', 'input change input change input change '],
    ]);
    await setup();
    const page = String((await inspect({})).outputs!.page);
    const selector = '#routes';
    await fixture.page.locator(selector).evaluate(field => {
      field.addEventListener('keydown', event => event.preventDefault(), { once: true });
    });
    expect(await send('press', { page, selector, key })).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(['BD', '']);
    for (const [index, key] of keys.entries()) {
      expect(await send('press', { page, selector, key })).toMatchObject({ status: 'ok' });
      expect(await state()).toEqual(native[index]);
    }
  }, 120_000);

  it('ordinary: listbox navigation preserves the native range anchor and skips unavailable options', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = `<label>Routes <select id="routes" multiple size="6">
        <option>A</option><option selected>B</option>
        <optgroup label="Unavailable" disabled><option>C</option></optgroup>
        <option hidden>D</option><option>E</option><option>F</option>
      </select></label>`;
      const list = document.querySelector<HTMLSelectElement>('#routes')!;
      document.body.dataset.events = '';
      for (const type of ['input', 'change']) {
        list.addEventListener(type, () => { document.body.dataset.events += type + ' '; });
      }
      list.addEventListener('keydown', event => {
        if (document.body.hasAttribute('data-cancel-selection')) event.preventDefault();
      });
      list.focus();
    });
    const selection = () => fixture.page.locator('#routes').evaluate(
      (list: HTMLSelectElement) => [...list.selectedOptions].map(option => option.value).join(''));
    const keys = ['Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp',
      'Home', 'Shift+End', 'End', 'Shift+Home', 'Shift+ArrowDown'];
    await setup();
    const native = [];
    for (const key of keys) {
      await fixture.page.keyboard.press(key);
      native.push(await selection());
    }
    expect(native).toEqual(['BE', 'BEF', 'BE', 'B', 'AB', 'AB', 'A', 'ABEF', 'F', 'ABEF', 'BEF']);
    const events = await fixture.page.getAttribute('body', 'data-events');
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'routes')!;
    for (const [index, key] of keys.entries()) {
      expect(await send('press', { page, ref, key })).toMatchObject({ status: 'ok', outputs: { pressed: key } });
      expect(await selection()).toBe(native[index]);
    }
    expect(await fixture.page.getAttribute('body', 'data-events')).toBe(events);
    await fixture.page.evaluate(() => document.body.setAttribute('data-cancel-selection', ''));
    expect(await send('press', { page, ref, key: 'Home' })).toMatchObject({ status: 'ok' });
    expect(await selection()).toBe(native.at(-1));
    expect(await fixture.page.getAttribute('body', 'data-events')).toBe(events);
  }, 120_000);

  it('ordinary: Escape clears search before dismissing its auto popover and keeps the manual panel', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = `<section id="panel" popover="manual">
        <h2>Filters</h2><div id="preview" popover="auto">
          <label>Help search <input id="help-search" type="search" value="waiting"></label>
        </div>
      </section>`;
      document.querySelector<HTMLElement>('#panel')!.showPopover();
      document.querySelector<HTMLElement>('#preview')!.showPopover();
      document.querySelector<HTMLInputElement>('#help-search')!.focus();
    });
    const state = () => fixture.page.evaluate(() => ({
      panel: document.querySelector('#panel')!.matches(':popover-open'),
      preview: document.querySelector('#preview')!.matches(':popover-open'),
      search: document.querySelector<HTMLInputElement>('#help-search')!.value,
    }));
    await setup();
    await fixture.page.keyboard.press('Escape');
    const cleared = await state();
    expect(cleared).toEqual({ panel: true, preview: true, search: '' });
    await fixture.page.keyboard.press('Escape');
    const closed = await state();
    expect(closed).toEqual({ panel: true, preview: false, search: '' });
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const key = { page, selector: '#help-search', key: 'Escape' };
    const first = await send('press', key);
    expect(first, JSON.stringify(first)).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(cleared);
    expect(await send('press', key)).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(closed);
  }, 120_000);

  it('ordinary: Tab follows native focus across closed shadow roots, slots, and delegated focus', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = `<button id="outside">Background</button><dialog>
        <input id="start"><div id="component" style="display:contents">
          <button id="assigned" slot="extra" tabindex="1">Assigned</button><button id="unused">Unassigned</button>
        </div><input id="finish"></dialog>`;
      const root = document.querySelector('#component')!.attachShadow({ mode: 'closed' });
      root.innerHTML = `<div inert><button>Inactive</button></div><input id="first-shadow">
        <slot name="extra"><button>Replaced fallback</button></slot><div id="delegates" tabindex="0"></div>
        <slot name="vacant"><button id="fallback">Fallback</button></slot>`;
      const delegated = root.querySelector('#delegates')!.attachShadow({ mode: 'open', delegatesFocus: true });
      delegated.innerHTML = '<input id="delegated-input">';
      for (const scope of [document, root, delegated]) {
        for (const control of scope.querySelectorAll('button, input')) {
          control.addEventListener('focus', () => { document.body.dataset.focusedControl = control.id; });
        }
      }
      root.querySelector('#first-shadow')!.addEventListener('keydown', event => {
        if (document.body.hasAttribute('data-cancel-tab')) event.preventDefault();
      });
      document.querySelector('dialog')!.showModal();
      document.querySelector<HTMLInputElement>('#start')!.focus();
    });
    const path = [
      ['start', 'Tab', 'first-shadow'], ['first-shadow', 'Tab', 'assigned'], ['assigned', 'Tab', 'delegated-input'],
      ['delegated-input', 'Tab', 'fallback'], ['fallback', 'Tab', 'finish'], ['finish', 'Shift+Tab', 'fallback'],
      ['fallback', 'Shift+Tab', 'delegated-input'], ['delegated-input', 'Shift+Tab', 'assigned'],
      ['assigned', 'Shift+Tab', 'first-shadow'], ['first-shadow', 'Shift+Tab', 'start'],
    ] as const;
    const focused = () => fixture.page.evaluate(() => document.body.dataset.focusedControl);
    for (const [, key, to] of path) {
      await fixture.page.keyboard.press(key);
      expect(await focused()).toBe(to);
    }
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    for (const [from, key, to] of path) {
      expect(await send('press', { page, ref: refFor(html, from)!, key })).toMatchObject({ status: 'ok' });
      expect(await focused()).toBe(to);
    }
    await fixture.page.evaluate(() => document.body.setAttribute('data-cancel-tab', ''));
    expect(await send('press', { page, ref: refFor(html, 'first-shadow')!, key: 'Tab' })).toMatchObject({ status: 'ok' });
    expect(await focused()).toBe('first-shadow');
  }, 120_000);

  // D-335 slice W — before it acts on an element, the Bridge works out what finds it again another
  // day, by the picker's rules, and answers it with the element as an ask names it, to a server that asks.
  it('ordinary: an id, past a generated one, a test hook, a name, a place; none inside a component', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/selectors');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const refOf = (pattern: RegExp) => pattern.exec(html)?.[1];
    // F2, pressed in each: it reads the element as any action does, and does nothing there.
    const acted = async (ref: string) => {
      const out = await send('press', { page, ref, key: 'F2' }, ['pressed', 'acted_on']);
      expect(out.status, JSON.stringify(out.error)).toBe('ok');
      return (out.outputs as { acted_on: { selector?: string; role: string; label: string; url: string } }).acted_on;
    };
    const cases: Array<[RegExp, string | undefined]> = [
      [/<button ref="(e\d+)"[^>]*id="save"/, '#save'],
      [/<button ref="(e\d+)"[^>]*id=":r1:"/, 'button[type="button"]'],
      [/<button ref="(e\d+)"[^>]*>Publish/, 'button[data-testid="publish"]'],
      [/<input ref="(e\d+)"[^>]*name="email"/, 'input[name="email"]'],
      [/<a ref="(e\d+)"[^>]*href="[^"]*\/two"/, undefined],
    ];
    for (const [pattern, expected] of cases) {
      const ref = refOf(pattern);
      expect(ref, String(pattern)).toBeDefined();
      const found = await acted(ref!);
      expect(found.url).toBe(`${base}/selectors`);
      if (expected !== undefined && !expected.startsWith('button[type')) expect(found.selector).toBe(expected);
      // Whatever it is, it finds that element and no other.
      const matches = await fixture.page.evaluate((selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent),
        found.selector!);
      expect(matches, `${String(pattern)} → ${String(found.selector)}`).toHaveLength(1);
    }
    // A generated id is never the selector, and a link with nothing of its own is found by its place.
    expect((await acted(refOf(/<button ref="(e\d+)"[^>]*id=":r1:"/)!)).selector).not.toContain(':r1:');
    expect((await acted(refOf(/<a ref="(e\d+)"[^>]*href="[^"]*\/two"/)!)).selector).toMatch(/li:nth-of-type\(2\) > a/);
    // Inside a web component a selector reaches nothing: the element is named, with no selector.
    const inner = refOf(/<button ref="(e\d+)"[^>]*id="inner"/);
    expect(inner).toBeDefined();
    expect(await acted(inner!)).toEqual({ url: `${base}/selectors`, title: 'Selectors', role: 'button', label: 'Inner', protected: false });
  }, 120_000);

  // D-335 slice T — the read the server makes after an action keeps the refs of elements the page
  // removed, so a ref read before it still finds the control the page drew anew (slice M); an
  // inspection drops them, as it always has.
  it.each([['reread', true], ['inspect', false]] as const)('ordinary: a %s after the page redraws a button keeps its old ref: %s',
    async (action, kept) => {
      const { inspect, send, fixture } = await open('ordinary');
      const first = await inspect({});
      const page = String(first.outputs!.page);
      const go = refFor(htmlOf(first), 'panel-button')!;
      await fixture.page.evaluate(() => {
        const button = document.getElementById('panel-button')!;
        const drawn = button.cloneNode(true) as HTMLElement;
        drawn.addEventListener('click', () => (window as unknown as { clicks: string[] }).clicks.push('drawn anew'));
        button.replaceWith(drawn);
      });
      expect(await send(action, { page })).toMatchObject({ status: 'ok' });
      const clicked = await send('click', { page, ref: go });
      if (kept) {
        expect(clicked, JSON.stringify(clicked.error)).toMatchObject({ status: 'ok' });
        expect(await fixture.page.evaluate(() => (window as unknown as { clicks: string[] }).clicks)).toEqual(['drawn anew']);
      } else {
        expect(clicked).toMatchObject({ status: 'error', error: { code: 'selector_not_found', message: BRIDGE_PAGE_CHANGED_MESSAGE } });
      }
    }, 120_000);

  it.each(PATHS)('%s: hidden, decorative and executable content is gone, styles included', async path => {
    const { inspect } = await open(path);
    const result = await inspect({});
    const html = htmlOf(result);
    expect(result.outputs).toMatchObject({ url: `${base}/page`, title: 'Inspect fixture', truncated: false });
    expect(result.outputs!.page).toMatch(/^\d+:[A-Za-z0-9]+$/);
    for (const gone of ['display none text', 'class hidden text', 'visibility hidden text', 'aria hidden text',
      'hidden attribute text', 'script text', 'noscript text', 'template text', 'Icon title',
      'a comment the read drops', '<style', '<link', '<script', '<noscript', '<template', '<path',
      '<!--', 'color: red', 'style=', 'missing.css']) {
      expect(html, gone).not.toContain(gone);
    }
    // D-335 slice R — a frame from this site is read in place, as a person sees it; it was dropped.
    expect(html).toContain('<iframe><body><p>frame text</p></body></iframe>');
    // The drawing goes and the picture's label stays.
    expect(html).toContain('<svg role="img" aria-label="Icon"></svg>');
    // `display: contents` draws no box of its own, but what is inside it is shown.
    expect(html).toContain('<div><span>inside display contents</span></div>');
    expect(html).toContain('<p>Visible text <b>bold</b></p>');
    expect(html).toContain('<pre id="block">line one\n  indented</pre>');
  }, 60_000);

  it.each(PATHS)('%s: only the listed attributes and three readable class names are kept', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    expect(html.startsWith('<body class="layout-root page-body extra-name">')).toBe(true);
    expect(html).toContain('<a ref="e1" id="next" href="/next" aria-label="Next page">Next</a>');
    expect(html).toContain('<header><h1 title="Heading title">Inspect fixture</h1></header>');
    for (const gone of ['data-tracking', 'onclick', 'target=', 'rel=', 'data-x', 'tabindex', 'autocomplete',
      'fourth-name', 'hover:bg', '[mask]', 'x1y2', '"ab']) {
      expect(html, gone).not.toContain(gone);
    }
    // The page's own `ref` attribute is not one the read keeps.
    expect(html).toContain('<div id="planted">Planted ref attribute</div>');
  }, 60_000);

  it.each(PATHS)('%s: every element a person can act on carries a ref, in document order', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    const refs = refsIn(html);
    expect(refs.map(row => row.id)).toEqual(['next', 'save', 'custom', 'focusable', 'name', 'agree', 'gold', 'pw',
      'code', 'card', 'notes', 'stage', 'editor', 'panel', 'panel-link', 'panel-button', 'long-value']);
    expect(refs.map(row => row.ref)).toEqual(refs.map((_, index) => `e${index + 1}`));
    for (const plain of ['<a name="anchor-only">', '<span id="unfocusable">', '<div id="plain">', '<label for="name">']) {
      expect(html, plain).toContain(plain);
    }
    // An editor takes one ref; its own paragraphs are part of it.
    expect(html).toContain('<div ref="e13" id="editor" contenteditable="true"><p>Draft</p></div>');
  }, 60_000);

  it.each(PATHS)('%s: fields show what they hold now, and protected ones keep no value', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    expect(html).toContain('<input ref="e5" id="name" name="name" placeholder="Your name" value="Ada">');
    expect(html).toContain('<input ref="e6" id="agree" type="checkbox" checked>');
    expect(html).toContain('<input ref="e7" id="gold" name="tier" type="radio">');
    expect(html).toContain('<button ref="e2" id="save" type="submit" disabled>Save</button>');
    // What was typed after load, not the markup.
    expect(html).toContain('<textarea ref="e11" id="notes">typed later</textarea>');
    expect(html).toContain('<select ref="e12" id="stage"><option value="">Choose</option>'
      + '<option value="won" selected>Closed won</option><option>Lost</option></select>');
    expect(html).toContain('<input ref="e8" id="pw" type="password">');
    expect(html).toContain('<input ref="e9" id="code">');
    expect(html).toContain('<input ref="e10" id="card">');
    for (const secret of ['hunter2', '123456', '4111111111111111', 'token-123', 'csrf']) {
      expect(html, secret).not.toContain(secret);
    }
  }, 60_000);

  it.each(PATHS)('%s: a long text or value is cut to 2,000 characters and an ellipsis', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    expect(html).toContain(`<p id="long">${'x'.repeat(2_000)}…</p>`);
    expect(html).toContain(`<input ref="e17" id="long-value" value="${'y'.repeat(2_000)}…">`);
  }, 60_000);

  it.each(PATHS)('%s: a page past the cap is cut at an element, still closed, and says so', async path => {
    const { inspect } = await open(path, '/big');
    const result = await inspect({});
    const html = htmlOf(result);
    expect(result.outputs!.truncated).toBe(true);
    expect(html.length).toBeLessThanOrEqual(BRIDGE_INSPECT_MAX_CHARS);
    expect(html.length).toBeGreaterThan(BRIDGE_INSPECT_MAX_CHARS - 100);
    expect(html.startsWith('<body><main><p>Paragraph 1 of the long page.</p>')).toBe(true);
    expect(html.endsWith('.</p></main></body>')).toBe(true);
    expect(html.match(/<p>/g)!.length).toBe(html.match(/<\/p>/g)!.length);
    expect(html).not.toContain('Paragraph 3000 ');
  }, 60_000);

  // D-335 slice P — the server names the size: a whole page past 40,000, and a text past 2,000.
  it.each(PATHS)('%s: a read as large as the server names takes the whole page, and a long text whole', async path => {
    const big = await open(path, '/big');
    const whole = await big.inspect({ max_chars: 200_000 });
    const html = htmlOf(whole);
    expect(whole.outputs!.truncated).toBe(false);
    expect(html.length).toBeGreaterThan(BRIDGE_INSPECT_MAX_CHARS * 2);
    expect(html.endsWith('<p>Paragraph 3000 of the long page.</p></main></body>')).toBe(true);
    // A size below the page's cuts it there, at an element, as the 40,000 did.
    const part = await big.inspect({ max_chars: 1_000 });
    expect(part.outputs!.truncated).toBe(true);
    expect(htmlOf(part).length).toBeLessThanOrEqual(1_000);
    const { inspect } = await open(path);
    expect(htmlOf(await inspect({ max_value_chars: 6_000 }))).toContain(`<p id="long">${'x'.repeat(5_000)}</p>`);
  }, 60_000);

  // D-335 slice R — what a person sees in a web component, open or closed, read in place, and its
  // controls acted on by ref like any other.
  it.each(PATHS)('%s: a web component\'s content is read as it is shown, slots and all, and its controls act by ref', async path => {
    const { inspect, send, clicks, fixture } = await open(path, '/components');
    const read = await inspect({});
    const html = htmlOf(read);
    for (const shown of ['Before the components.', 'Slotted title', 'Inside an open card.', 'Open action', 'Fallback shown',
      'Inside a closed card.', 'Closed action']) expect(html, shown).toContain(shown);
    // Not slotted, so not drawn; a filled slot's fallback; hidden in the card; the slot itself.
    for (const gone of ['Unslotted light text', 'Fallback title', 'Hidden in the card', '<slot']) expect(html, gone).not.toContain(gone);
    const openButton = /<button ref="(e\d+)" id="open-button"/.exec(html)?.[1];
    const closedButton = /<button ref="(e\d+)" type="button">Closed action/.exec(html)?.[1];
    const openField = /<input ref="(e\d+)" id="open-field"/.exec(html)?.[1];
    expect([openButton, closedButton, openField].every(ref => ref !== undefined)).toBe(true);
    const page = read.outputs!.page;
    // A click inside a component is not "covered" by the component around it.
    expect(await send('click', { page, ref: openButton })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await send('click', { page, ref: closedButton })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await clicks()).toEqual(['open-button', 'closed-button']);
    // What covers a control inside its own component is seen, as a person's click would meet it.
    const coveredButton = /<button ref="(e\d+)" id="covered-button"/.exec(html)?.[1];
    expect(await send('click', { page, ref: coveredButton })).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      message: expect.stringContaining('Something else on the page covers it (“Cookie choice”)') } });
    expect(await clicks()).toEqual(['open-button', 'closed-button']);
    expect(await send('fill', { page, ref: openField, value: 'typed in a card' })).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await fixture.page.evaluate(() => (document.querySelector('open-card')!.shadowRoot!.querySelector('#open-field') as HTMLInputElement).value))
      .toBe('typed in a card');
  }, 60_000);

  it.each([false, true])('ordinary: clicks an exposed point and rechecks it after hover (%s)', async coverOnHover => {
    const { inspect, send, fixture } = await open('ordinary', '/page');
    await fixture.page.evaluate(coverOnHover => {
      document.body.innerHTML = `<main>
        <div style="position:relative;width:280px">
          <button id="save-draft" type="button" style="width:100%;height:48px">Save draft</button>
          <span id="badge" style="position:absolute;inset:10px 100px;background:white">Ready</span>
        </div>
        <output id="clicked"></output>
      </main>`;
      const target = document.querySelector<HTMLButtonElement>('#save-draft')!;
      const badge = document.querySelector<HTMLElement>('#badge')!;
      const receipt = document.querySelector('#clicked')!;
      target.addEventListener('click', event => {
        receipt.append(document.elementFromPoint(event.clientX, event.clientY)?.id ?? 'outside');
      });
      badge.addEventListener('click', () => receipt.append('badge'));
      if (coverOnHover) target.addEventListener('pointermove', () => { badge.style.inset = '0'; }, { once: true });
    }, coverOnHover);
    const read = await inspect({});
    const actual = await send('click', { page: read.outputs!.page, ref: refFor(htmlOf(read), 'save-draft')! });
    expect(actual).toMatchObject(coverOnHover ? { status: 'error', error: { code: 'delivery_uncertain' } }
      : { status: 'ok', outputs: { clicked: true } });
    expect(await fixture.page.locator('#clicked').textContent()).toBe(coverOnHover ? '' : 'save-draft');
  }, 60_000);

  // D-347 follow-up 18 (2026-11-08) — a click waits for what covers its element to go: the banner it names
  // comes round, a notice that new mail has come goes. One that stays is answered after the wait.
  it('ordinary: a banner shown in turn is clicked once it shows, by the ref read while another showed', async () => {
    const { inspect, send, clicks, fixture } = await open('ordinary', '/rotating');
    const read = await inspect({});
    const page = read.outputs!.page;
    const offer = refFor(htmlOf(read), 'offer-c')!;
    await fixture.page.evaluate(() => (window as unknown as { turn: (id: string, ms: number) => void }).turn('offer-c', 700));
    expect(await send('click', { page, ref: offer })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await clicks()).toEqual(['offer-c']);
  }, 60_000);

  // 2026-11-21 (D-402, task P) — a step named by the card it sits in (`within_card`, `card_rows`): the nearest element
  // of the card's kind above it, checked at the step as a row is.
  it('ordinary: a click and typing named by the card they sit in act while it shows their texts, and refuse once it does not', async () => {
    const { inspect, send, clicks, fixture } = await open('ordinary', '/cards');
    const read = await inspect({});
    const page = read.outputs!.page;
    const html = htmlOf(read);
    const card = 'div[data-testid="note-card"]';
    const [edit, quantity] = [refFor(html, 'edit-a')!, refFor(html, 'qty-a')!];
    expect(await send('click', { page, ref: edit, within: ['Bench stock review'], within_card: card }))
      .toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await send('fill', { page, ref: quantity, value: '2', within: ['Bench stock review'], within_card: card }))
      .toMatchObject({ status: 'ok', outputs: { filled: true } });
    // The card shows another note now: neither acts.
    await fixture.page.evaluate(() => { document.getElementById('title-a')!.textContent = 'Weekly plan'; });
    expect(await send('click', { page, ref: edit, within: ['Bench stock review'], within_card: card })).toMatchObject({ status: 'error',
      error: { message: 'the card it sits in no longer shows “Bench stock review”, so nothing was clicked' } });
    expect(await send('fill', { page, ref: quantity, value: '3', within: ['Bench stock review'], within_card: card })).toMatchObject({ status: 'error',
      error: { message: 'the card it sits in no longer shows “Bench stock review”, so nothing was typed' } });
    // By no card, a row: none holds it, so it is refused as before.
    expect(await send('click', { page, ref: edit, within: ['Weekly plan'] })).toMatchObject({ status: 'error',
      error: { message: 'the row it sits in no longer shows “Weekly plan”, so nothing was clicked' } });
    expect(await clicks()).toEqual(['edit-a']);
    expect(await fixture.page.evaluate(() => (document.getElementById('qty-a') as HTMLInputElement).value)).toBe('2');
  }, 60_000);

  it('ordinary: a button a passing notice covers is clicked once it has gone; one it stays over is refused after the wait', async () => {
    const { inspect, send, clicks, fixture } = await open('ordinary', '/rotating');
    const read = await inspect({});
    const page = read.outputs!.page;
    const refresh = refFor(htmlOf(read), 'refresh')!;
    const notice = (ms: number) => fixture.page.evaluate((shown) => (window as unknown as { notice: (ms: number) => void }).notice(shown), ms);
    await notice(700);
    expect(await send('click', { page, ref: refresh })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    await notice(0);
    expect(await send('click', { page, ref: refresh })).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      message: 'Something else on the page covers it (“New mail”), and still did after 8 s, so it was not clicked. '
        + 'Close or answer that first.' } });
    expect(await clicks()).toEqual(['refresh']);
  }, 60_000);

  // D-335 slice R — a frame from this site (and an editor's blank frame) read in place and acted on
  // through the page's own handle; a frame from another site named as a page of its own.
  it('ordinary: a frame from this site is read in place, another site\'s is a page of its own, and each acts', async () => {
    const at = `/frames?other=${encodeURIComponent(other)}`;
    // Every site, as the toolkit's grant is: the frame from the other test site is read under it too.
    const { inspect, send, fixture } = await open('ordinary', at, '*://*/*');
    await fixture.page.waitForFunction(() => document.querySelectorAll('iframe').length === 3
      && [...document.querySelectorAll('iframe')].every(frame => frame.src === '' || frame.contentDocument === null
        || frame.contentDocument.readyState === 'complete'));
    await fixture.page.waitForTimeout(300);
    const read = await inspect({});
    const html = htmlOf(read);
    const page = read.outputs!.page as string;
    expect(html).toContain(`<iframe src="${base}/frame-inner" title="Same site"><body><p>Inside the frame.</p>`);
    const innerButton = new RegExp(`<iframe src="${base}/frame-inner" title="Same site">.*?<button ref="(e\\d+)"`).exec(html)?.[1];
    expect(innerButton).toBeDefined();
    const editor = /<iframe title="Editor"><body ref="(e\d+)" contenteditable="true"><p>Draft text<\/p><\/body><\/iframe>/.exec(html)?.[1];
    expect(editor).toBeDefined();
    const named = new RegExp(`<iframe src="${other}/frame-inner" title="Other site" page="(\\d+:[\\w-]+)"></iframe>`).exec(html);
    expect(named).not.toBeNull();
    const framePage = named![1]!;
    expect(framePage).not.toBe(page);
    expect(html).not.toContain('data-recued-frame');

    // In place: the same-site frame's button by the page's own handle, and the editor typed into.
    expect(await send('click', { page, ref: innerButton })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const sameFrame = fixture.page.frames().find(frame => frame.url() === `${base}/frame-inner`)!;
    expect(await sameFrame.evaluate(() => (window as unknown as { clicks: string[] }).clicks)).toEqual(['inner']);
    expect(await send('fill', { page, ref: editor, value: 'Typed into the editor' })).toMatchObject({ status: 'ok', outputs: { filled: true } });
    const editorFrame = fixture.page.frames().find(frame => frame.url() === 'about:srcdoc')!;
    expect(await editorFrame.evaluate(() => document.body.innerText.trim())).toBe('Typed into the editor');

    // The other site's frame, read and acted on as its own page.
    const inner = await inspect({ page: framePage });
    const innerHtml = htmlOf(inner);
    expect(inner.outputs).toMatchObject({ page: framePage, url: `${other}/frame-inner`, title: 'Inner', truncated: false });
    const otherButton = /<button ref="(e\d+)" id="inner-button"/.exec(innerHtml)?.[1];
    expect(otherButton).toBeDefined();
    const clickedThere = await send('click', { page: framePage, ref: otherButton });
    expect(clickedThere, JSON.stringify(clickedThere.error)).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const otherFrame = fixture.page.frames().find(frame => frame.url() === `${other}/frame-inner`)!;
    expect(await otherFrame.evaluate(() => (window as unknown as { clicks: string[] }).clicks)).toEqual(['inner']);
  }, 60_000);

  it('reviewed: a frame from this site is read in place; another site\'s, a document of its own, is named as one it cannot read', async () => {
    const at = `/frames?other=${encodeURIComponent(other)}`;
    const { inspect, fixture } = await open('reviewed', at);
    await fixture.page.waitForTimeout(500);
    const html = htmlOf(await inspect({}));
    expect(html).toContain('<p>Inside the frame.</p>');
    expect(html).toContain(`<iframe src="${other}/frame-inner" title="Other site" unread=""></iframe>`);
    expect(html).not.toContain(' page="');
  }, 60_000);

  it.each(PATHS)('%s: a ref reads its region in a later command, with the same refs', async path => {
    const { inspect } = await open(path);
    const whole = await inspect({});
    const page = whole.outputs!.page;
    const panel = refFor(htmlOf(whole), 'panel');
    expect(panel).toBe('e14');
    const region = await inspect({ page, ref: panel });
    expect(region.outputs!.page).toBe(page);
    expect(htmlOf(region)).toBe('<section ref="e14" id="panel"><a ref="e15" id="panel-link" href="/a">Panel link</a>'
      + '<button ref="e16" id="panel-button">Go</button></section>');
    // A selector reads a region too, and a second whole read numbers nothing anew.
    expect(htmlOf(await inspect({ selector: '#stage' }))).toMatch(/^<select ref="e12" id="stage">/);
    expect(htmlOf(await inspect({}))).toBe(htmlOf(whole));
  }, 60_000);

  it.each(PATHS)('%s: a ref resolves only through the Bridge, never through the page', async path => {
    const { inspect, fixture } = await open(path);
    const page = (await inspect({})).outputs!.page;
    // The page marked another element `ref="e1"`; e1 is still the link.
    expect(htmlOf(await inspect({ page, ref: 'e1' }))).toBe(
      '<a ref="e1" id="next" href="/next" aria-label="Next page">Next</a>');
    // And the page's own scripts cannot see the map.
    expect(await fixture.page.evaluate(() => 'recuedPageRefs' in window)).toBe(false);
  }, 60_000);

  it.each(PATHS)('%s: a ref whose element the page replaced fails, and the new one gets a new ref', async path => {
    const { inspect, fixture } = await open(path);
    const page = (await inspect({})).outputs!.page;
    await fixture.page.evaluate(() => {
      const fresh = document.createElement('section');
      fresh.id = 'panel';
      fresh.setAttribute('tabindex', '0');
      fresh.textContent = 'Replaced';
      document.querySelector('#panel')!.replaceWith(fresh);
    });
    expect(await inspect({ page, ref: 'e14' })).toMatchObject(PAGE_CHANGED);
    expect(refFor(htmlOf(await inspect({})), 'panel')).toBe('e18');
  }, 60_000);

  it('ordinary: after a reload, the page handle and its refs fail rather than read the new page', async () => {
    const { inspect, fixture } = await open('ordinary');
    const page = (await inspect({})).outputs!.page;
    await fixture.page.reload();
    expect(await inspect({ page, ref: 'e14' })).toMatchObject(PAGE_GONE);
    expect(await inspect({ page })).toMatchObject(PAGE_GONE);
    // Read afresh, the new page numbers its refs from the start.
    const again = await inspect({});
    expect(again.outputs!.page).not.toBe(page);
    expect(refFor(htmlOf(again), 'panel')).toBe('e14');
  }, 60_000);

  it('reviewed: after a reload, the reviewed document is gone and nothing is read', async () => {
    const { inspect, fixture } = await open('reviewed');
    expect(htmlOf(await inspect({}))).toContain('ref="e14"');
    await fixture.page.reload();
    expect(await inspect({})).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
  }, 60_000);

  it.each(PATHS)('%s: a selector that matches nothing, or is not CSS, is reported', async path => {
    const { inspect } = await open(path);
    expect(await inspect({ selector: '#absent' })).toMatchObject({ status: 'error', error: {
      code: 'selector_not_found', message: 'No element on the page matches the selector.' } });
    expect(await inspect({ selector: 'p[' })).toMatchObject({ status: 'error', error: {
      code: 'selector_not_found', message: 'The selector is not valid CSS.' } });
  }, 60_000);

  it('ordinary: a page handle cannot read a site outside the command\'s grant', async () => {
    const { inspect, fixture } = await open('ordinary');
    const away = await fixture.browser.newPage();
    await away.goto(`${other}/page`);
    const document = await fixture.discovered(`${other}/page`);
    const result = await inspect({ page: `${document.tab_id}:${document.document_id}` });
    expect(result).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked',
      message: 'The page is no longer on a site this step may read.' } });
    expect(result.outputs).toBeUndefined();
  }, 60_000);

  it('ordinary: a ref without its page is refused before anything is read', async () => {
    const { inspect } = await open('ordinary');
    expect(await inspect({ ref: 'e1' })).toMatchObject({ status: 'error',
      error: { code: 'unknown', message: 'bridge: A ref needs the page it came from.' } });
  }, 60_000);

  // The reviewed inventory never lists the owner client (`describeOpenBridgeDocuments`).
  it('ordinary: the owner client is never read', async () => {
    const { inspect } = await open('ordinary', '/owner');
    const result = await inspect({});
    expect(result).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
    expect(JSON.stringify(result)).not.toContain('pending review');
  }, 60_000);

  // ── D-335 slice B — typing and clicking by the refs inspect marks, and an
  //    element described as a person would name it.

  it('ordinary: shortcut-only tooltip changes keep the same inspected control', async () => {
    for (const [before, after] of [['Search Wikipedia [f]', 'Search Wikipedia [ctrl-option-f]'],
      ['Search Wikipedia [ctrl-option-f]', 'Search Wikipedia [f]'], ['Search Wikipedia', 'Search Wikipedia [Alt+Shift+F]']]) {
      const { fixture, inspect, send } = await open('ordinary', '/tooltips');
      await fixture.page.locator('#q').evaluate((element, title) => element.setAttribute('title', title), before!);
      const read = await inspect({});
      const ref = refFor(htmlOf(read), 'q')!;
      await fixture.page.locator('#q').evaluate((element, title) => element.setAttribute('title', title), after!);
      expect(await send('fill', { page: read.outputs!.page, ref, value: 'Ada' })).toMatchObject({ status: 'ok' });
      expect(await fixture.page.inputValue('#q')).toBe('Ada');
      // The read keeps the literal tooltip; only the private identity comparison normalizes it.
      expect(htmlOf(await inspect({}))).toContain(`title="${after}"`);
    }
  }, 60_000);

  it('ordinary: shortcut-only tooltip changes rebind a rebuilt control, while two matches remain ambiguous', async () => {
    for (const twins of [false, true]) {
      const { fixture, inspect, send } = await open('ordinary', '/tooltips');
      const read = await inspect({});
      const ref = refFor(htmlOf(read), 'q')!;
      await fixture.page.evaluate(twins => {
        const old = document.querySelector('#search')!;
        const next = old.cloneNode(true) as HTMLFormElement;
        next.querySelector('input')!.title = 'Search Wikipedia [ctrl-option-f]';
        if (twins) next.append(next.querySelector('input')!.cloneNode(true));
        old.replaceWith(next);
      }, twins);
      const result = await send('fill', { page: read.outputs!.page, ref, value: 'Ada' });
      if (twins) {
        expect(result).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
        expect(await fixture.page.locator('#q').evaluateAll(elements => elements.map(element => (element as HTMLInputElement).value))).toEqual(['', '']);
      } else {
        expect(result).toMatchObject({ status: 'ok' });
        expect(await fixture.page.inputValue('#q')).toBe('Ada');
      }
    }
  }, 60_000);

  it.each(['semantic title', 'no accesskey', 'changed accesskey', 'wrong hint key', 'unknown modifier',
    'changed label', 'changed form', 'changed row', 'changed destination'])(
    'ordinary: shortcut hints do not hide %s', async change => {
      const { fixture, inspect, send, clicks } = await open('ordinary', '/tooltips');
      if (change === 'no accesskey') await fixture.page.locator('#q').evaluate(element => element.removeAttribute('accesskey'));
      const read = await inspect({});
      const link = change === 'changed row' || change === 'changed destination';
      const ref = refFor(htmlOf(read), link ? 'view' : 'q')!;
      await fixture.page.evaluate(change => {
        const input = document.querySelector<HTMLInputElement>('#q')!;
        input.title = 'Search Wikipedia [ctrl-option-f]';
        if (change === 'semantic title') input.title = 'Search private records [ctrl-option-f]';
        if (change === 'changed accesskey') { input.accessKey = 'g'; input.title = 'Search Wikipedia [ctrl-option-g]'; }
        if (change === 'wrong hint key') input.title = 'Search Wikipedia [ctrl-option-g]';
        if (change === 'unknown modifier') input.title = 'Search Wikipedia [help-f]';
        if (change === 'changed label') input.setAttribute('aria-label', 'Search private records');
        if (change === 'changed form') document.querySelector('form')!.setAttribute('action', '/elsewhere');
        if (change === 'changed row' || change === 'changed destination') {
          document.querySelector('#view')!.setAttribute('title', 'View [ctrl-option-g]');
          if (change === 'changed row') document.querySelector('#owner')!.textContent = 'Bob';
          else document.querySelector('#view')!.setAttribute('href', '/elsewhere');
        }
      }, change);
      expect(await send(link ? 'click' : 'fill', { page: read.outputs!.page, ref, ...(link ? {} : { value: 'Ada' }) }))
        .toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
      expect(await fixture.page.inputValue('#q')).toBe('');
      expect(await clicks()).toEqual([]);
    }, 60_000,
  );

  it('ordinary: a changed access key before rebuilding cannot overwrite the inspected identity', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/tooltips');
    const read = await inspect({});
    const ref = refFor(htmlOf(read), 'q')!;
    await fixture.page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('#q')!;
      input.accessKey = 'g';
      input.title = 'Search Wikipedia [ctrl-option-g]';
      const form = document.querySelector('form')!;
      form.replaceWith(form.cloneNode(true));
    });
    expect(await send('fill', { page: read.outputs!.page, ref, value: 'Ada' }))
      .toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    expect(await fixture.page.inputValue('#q')).toBe('');
  }, 60_000);

  it.each(PATHS)('%s: a ref types into the field and clicks the element inspect marked', async path => {
    const { inspect, send, clicks, fixture } = await open(path);
    const page = (await inspect({})).outputs!.page;
    expect(await send('fill', { page, ref: 'e5', value: 'Grace' })).toMatchObject({ status: 'ok', outputs: { filled: true } });
    expect(await fixture.page.locator('#name').inputValue()).toBe('Grace');
    expect(await send('click', { page, ref: 'e3' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    // A page handle with a selector is bound to that page too, and carries no ref.
    expect(await send('fill', { page, selector: '#notes', value: 'by selector' })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('#notes').inputValue()).toBe('by selector');
    expect(await clicks()).toEqual(['custom']);
  }, 60_000);

  it.each(PATHS)('%s: an element is described as a person would name it', async path => {
    const { inspect, send } = await open(path);
    const page = (await inspect({})).outputs!.page;
    const named = await send('describe', { page, ref: 'e5' });
    expect(named).toMatchObject({ status: 'ok' });
    expect(named.outputs).toEqual({ page, url: `${base}/page`, title: 'Inspect fixture', role: 'text field', label: 'Name',
      protected: false });
    expect(await send('describe', { page, ref: 'e1' })).toMatchObject({ outputs: { role: 'link', label: 'Next page' } });
    expect(await send('describe', { page, ref: 'e3' })).toMatchObject({ outputs: { role: 'button', label: 'Custom button' } });
    expect(await send('describe', { page, ref: 'e13' })).toMatchObject({ outputs: { role: 'text editor' } });
    // D-402 slice G — what a protected field takes is answered only when the describe asks for it: a
    // server that does not would refuse the answer's keys.
    const password = await send('describe', { page, ref: 'e8' });
    expect(password).toMatchObject({ status: 'ok', outputs: { role: 'password field', protected: true } });
    expect(password.outputs).not.toHaveProperty('protected_kind');
    expect(await send('describe', { page, selector: '#card' })).toMatchObject({ outputs: { protected: true } });
    const kinds = [...BRIDGE_DESCRIBE_OUTPUT_KEYS, 'protected_kind'];
    expect((await send('describe', { page, ref: 'e8' }, kinds)).outputs).toMatchObject({ protected: true, protected_kind: 'password' });
    expect((await send('describe', { page, selector: '#card' }, kinds)).outputs).toMatchObject({ protected: true, protected_kind: 'card' });
    expect((await send('describe', { page, ref: 'e5' }, kinds)).outputs).not.toHaveProperty('protected_kind');
  }, 60_000);

  it.each(PATHS)('%s: a ref whose element the page replaced types and clicks nothing', async path => {
    const { inspect, send, fixture } = await open(path);
    const page = (await inspect({})).outputs!.page;
    await fixture.page.evaluate(() => {
      const fresh = document.createElement('input');
      fresh.id = 'name';
      document.querySelector('#name')!.replaceWith(fresh);
    });
    expect(await send('fill', { page, ref: 'e5', value: 'Grace' })).toMatchObject(PAGE_CHANGED);
    expect(await send('click', { page, ref: 'e5' })).toMatchObject(PAGE_CHANGED);
    expect(await fixture.page.locator('#name').inputValue()).toBe('');
  }, 60_000);

  it.each(PATHS)('%s: a ref clicks the element the Bridge marked, not one the page labelled with it', async path => {
    const { inspect, send, clicks, fixture } = await open(path);
    const page = (await inspect({})).outputs!.page;
    await fixture.page.evaluate(() => document.querySelector('#plain')!.setAttribute('ref', 'e3'));
    expect(await send('click', { page, ref: 'e3' })).toMatchObject({ status: 'ok' });
    expect(await clicks()).toEqual(['custom']);
  }, 60_000);

  it('ordinary: after a reload, a write by ref types and clicks nothing', async () => {
    const { inspect, send, clicks, fixture } = await open('ordinary');
    const page = (await inspect({})).outputs!.page;
    await fixture.page.reload();
    expect(await send('fill', { page, ref: 'e5', value: 'Grace' })).toMatchObject(PAGE_GONE);
    expect(await send('click', { page, ref: 'e3' })).toMatchObject(PAGE_GONE);
    expect(await fixture.page.locator('#name').inputValue()).toBe('Ada');
    expect(await clicks()).toEqual([]);
  }, 60_000);

  it('ordinary: a write by page handle cannot reach a site outside the command\'s grant', async () => {
    const { inspect, send, fixture } = await open('ordinary');
    const away = await fixture.browser.newPage();
    await away.goto(`${other}/page`);
    const document = await fixture.discovered(`${other}/page`);
    const handle = `${document.tab_id}:${document.document_id}`;
    // The refused read still marks that page's refs, so the write has one to try.
    await inspect({ page: handle });
    expect(await send('fill', { page: handle, ref: 'e5', value: 'Grace' })).toMatchObject({ status: 'error',
      error: { code: 'tab_navigation_blocked', message: 'The page is no longer on a site this step may read.' } });
    expect(await away.locator('#name').inputValue()).toBe('Ada');
  }, 60_000);

  it('ordinary: a click by selector, with no page, still clicks in the matched tab', async () => {
    const { send, clicks } = await open('ordinary');
    expect(await send('click', { selector: '#custom' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await clicks()).toEqual(['custom']);
  }, 60_000);

  it('ordinary: the owner client is never described', async () => {
    const { send } = await open('ordinary', '/owner');
    expect(await send('describe', { selector: 'p' })).toMatchObject({ status: 'error', error: { code: 'tab_navigation_blocked' } });
  }, 60_000);

  // ── D-335 slice C — the open tabs, and a page opened in a new tab. The
  //    reviewed executor runs neither: a reviewed step is bound to one page.

  type Listed = { page: string; url: string; title: string };
  it('ordinary: lists a committed document while a subresource keeps it loading', async () => {
    const { send, fixture } = await open('ordinary');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await fixture.page.route('**/held-image', async route => {
      await held;
      await route.fulfill({ status: 204 });
    });
    await fixture.page.route('**/loading-page', route => route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><title>Loading metadata</title><body><h1>Ready text</h1><img src="/held-image"></body>' }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await fixture.page.goto(`${base}/loading-page`, { waitUntil: 'domcontentloaded' });
      expect(await fixture.page.evaluate(() => document.readyState)).not.toBe('complete');
      await fixture.discovered(`${base}/loading-page`);
      const result = await Promise.race([send('list_tabs', {}), new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Tab listing waited for the held page load')), 3_000);
      })]);
      expect(result).toMatchObject({ status: 'ok', outputs: { tabs: [
        { url: `${base}/loading-page`, title: 'Loading metadata', page: expect.stringMatching(/^\d+:.+$/), loading: true },
      ] } });
      expect(await fixture.page.evaluate(() => document.readyState)).not.toBe('complete');
    } finally {
      clearTimeout(timer); release();
      await fixture.page.unrouteAll({ behavior: 'wait' });
    }
  }, 60_000);

  const listed = async (send: Awaited<ReturnType<typeof open>>['send']) => {
    const result = await send('list_tabs', {});
    expect(result, JSON.stringify(result.error)).toMatchObject({ status: 'ok', outputs: { truncated: false } });
    return result.outputs!.tabs as Listed[];
  };

  it('ordinary: the open tabs on the site are listed with their pages, never the owner client or another site', async () => {
    const { send, fixture } = await open('ordinary');
    for (const url of [`${base}/big`, `${base}/owner`, `${other}/page`]) await (await fixture.browser.newPage()).goto(url);
    // The pages it could list are ones the Bridge has found (the owner's client is never in its inventory).
    await fixture.discovered(`${base}/big`);
    await fixture.discovered(`${other}/page`);
    const tabs = await listed(send);
    expect(tabs.map(tab => [tab.url, tab.title]).sort()).toEqual([[`${base}/big`, 'Big'], [`${base}/page`, 'Inspect fixture']]);
    // A listed page is one the next step can read.
    const big = tabs.find(tab => tab.url === `${base}/big`)!;
    expect(await send('inspect', { page: big.page, selector: 'main p' }))
      .toMatchObject({ status: 'ok', outputs: { page: big.page, html: '<p>Paragraph 1 of the long page.</p>' } });
  }, 60_000);

  it('ordinary: a page opens in a new tab, leaves the open one alone, and answers its page', async () => {
    const { send, fixture } = await open('ordinary');
    const before = (await listed(send)).length;
    const opened = await send('open_tab', { url: `${base}/big` });
    expect(opened).toMatchObject({ status: 'ok', outputs: { url: `${base}/big`, title: 'Big' } });
    expect((await listed(send)).length).toBe(before + 1);
    expect(fixture.page.url()).toBe(`${base}/page`);
    expect(await send('inspect', { page: opened.outputs!.page, selector: 'main p' })).toMatchObject({ status: 'ok' });
  }, 60_000);

  it('ordinary: Enter continues at the new focus after a page key handler moves it', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="review" type="button">Review</button><input id="code"><output></output>';
      const review = document.querySelector<HTMLButtonElement>('#review')!;
      const code = document.querySelector<HTMLInputElement>('#code')!;
      const output = document.querySelector('output')!;
      for (const type of ['keydown', 'keypress', 'keyup', 'click']) {
        document.addEventListener(type, event => {
          output.value += type + ':' + (event.target as Element).id + '|';
        });
      }
      for (const type of ['keydown', 'keypress']) {
        review.addEventListener(type, () => {
          if (review.dataset.moveOn === type) code.focus();
        });
      }
    });
    const page = String((await inspect({})).outputs!.page);
    for (const moveOn of ['keydown', 'keypress']) {
      await fixture.page.locator('#review').evaluate((button, phase) => {
        (button as HTMLButtonElement).dataset.moveOn = phase;
        document.querySelector('output')!.value = '';
      }, moveOn);
      expect(await send('press', { page, selector: '#review', key: 'Enter' })).toMatchObject({ status: 'ok' });
      expect(await fixture.page.locator('output').textContent())
        .toBe('keydown:review|keypress:' + (moveOn === 'keydown' ? 'code' : 'review') + '|keyup:code|');
      expect(await fixture.page.locator('#code').evaluate(field => document.activeElement === field)).toBe(true);
    }
  }, 120_000);

  it('ordinary: modified Enter opens the focused link and honors vetoes and a changed destination', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    const modifier = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<a id="reference" href="/big">Dispatch reference</a><output></output>';
      const link = document.querySelector<HTMLAnchorElement>('#reference')!;
      const output = document.querySelector('output')!;
      link.addEventListener('keydown', event => {
        output.value = 'keydown';
        if (link.dataset.mode === 'cancel-key') event.preventDefault();
        if (link.dataset.mode === 'change-link') link.setAttribute('href', '/keys?changed');
      });
      link.addEventListener('click', event => {
        output.value += '|' + JSON.stringify([event.detail, event.ctrlKey, event.metaKey]);
        if (link.dataset.mode === 'cancel-click') event.preventDefault();
      });
      link.addEventListener('keyup', () => { output.value += '|keyup'; });
      link.focus();
      return navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';
    });
    const page = String((await inspect({})).outputs!.page);
    const press = () => send('press', { page, selector: '#reference', key: modifier + '+Enter' });
    const trace = () => fixture.page.locator('output').textContent();
    const withClick = 'keydown|' + JSON.stringify([0, modifier === 'Control', modifier === 'Meta']) + '|keyup';
    const mode = (value: string) => fixture.page.locator('#reference').evaluate((node, value) => {
      (node as HTMLAnchorElement).dataset.mode = value;
      node.setAttribute('href', '/big');
    }, value);
    await mode('cancel-key');
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await trace()).toBe('keydown|keyup');
    await mode('change-link');
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await trace()).toBe('keydown|keyup');
    const tabs = fixture.browser.pages().length;
    await mode('cancel-click');
    expect(await press()).toMatchObject({ status: 'ok' });
    expect(await trace()).toBe(withClick);
    expect(fixture.browser.pages()).toHaveLength(tabs);

    await mode('open');
    const [opened, result] = await Promise.all([fixture.browser.waitForEvent('page', { timeout: 10_000 }), press()]);
    try {
      expect(result).toMatchObject({ status: 'ok' });
      await opened.waitForURL(`${base}/big`);
      expect(fixture.page.url()).toBe(`${base}/keys`);
      expect(await trace()).toBe(withClick);
    } finally {
      await opened.close();
    }
  }, 120_000);

  it('ordinary: only an http or https address on the site opens; anything else opens nothing', async () => {
    const { send, fixture } = await open('ordinary');
    const before = (await fixture.documents()).length;
    const refused = (message: string) => ({ status: 'error', error: { code: 'tab_navigation_blocked', message } });
    const notWeb = 'Only an http or https address, without a user name or password, can be opened.';
    expect(await send('open_tab', { url: 'javascript:alert(1)' })).toMatchObject(refused(notWeb));
    expect(await send('open_tab', { url: 'file:///etc/hosts' })).toMatchObject(refused(notWeb));
    expect(await send('open_tab', { url: `http://user:secret@${base.slice('http://'.length)}/page` })).toMatchObject(refused(notWeb));
    expect(await send('open_tab', { url: 'not an address' })).toMatchObject(refused('The address is not a web address.'));
    expect(await send('open_tab', { url: `${other}/page` })).toMatchObject(refused('The address is not on a site this step may open.'));
    expect((await fixture.documents()).length).toBe(before);
  }, 60_000);

  it('ordinary: a page that goes on to another site, or the owner client, has its tab closed', async () => {
    const { send, fixture } = await open('ordinary');
    const otherPort = new URL(other).port;
    const reached = hits[`${otherPort}/page`] ?? 0;
    expect(await send('open_tab', { url: `${base}/away` })).toMatchObject({ status: 'error', error: {
      code: 'tab_navigation_blocked', message: 'The page went on to a site this step may not open, so its tab was closed.' } });
    // It did reach the other site, and no tab is left there.
    expect(hits[`${otherPort}/page`]).toBe(reached + 1);
    expect((await fixture.documents()).map(row => row.url)).not.toContain(`${other}/page`);
    // The page list sees a tab the extension opens (or "closed" below would prove nothing) …
    expect(await send('open_tab', { url: `${base}/big` })).toMatchObject({ status: 'ok' });
    expect(fixture.browser.pages().map(page => page.url())).toContain(`${base}/big`);
    // … and the owner client's is gone.
    expect(await send('open_tab', { url: `${base}/owner` })).toMatchObject({ status: 'error', error: {
      code: 'tab_navigation_blocked', message: 'The owner client cannot be automated, so its tab was closed.' } });
    expect(fixture.browser.pages().map(page => page.url())).not.toContain(`${base}/owner`);
  }, 60_000);

  // 2026-11-22 — cnn.com's "Legal Terms and Privacy": a dialog the page marks aria-hidden while a person
  // sees it on top of the page. Read as any dialog, it can be answered; before, the read showed the page as
  // if it were not there, and every click on the page was refused with nothing to answer it by.
  it('ordinary: a dialog the page marks hidden is read while it is on top, and can be answered', async () => {
    const { inspect, send, clicks } = await open('ordinary', '/hidden-dialog');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    expect(html).toMatch(/<div id="terms" role="dialog"[^>]* aria-modal="true"/);
    expect(html).toContain('Legal Terms and Privacy');
    expect(html).toContain('Morning news');
    // What is marked hidden inside the dialog, and what is around it, stays out.
    expect(html).not.toContain('Decorative mark');
    expect(html).not.toContain('Hidden sibling text');
    expect(html).not.toContain('Hidden wrapper words');
    expect(outlinePage(html, { url: `${base}/hidden-dialog` }).shown[0])
      .toContain('“Legal Terms and Privacy”. [dialog, read(selector: "#terms")]');
    const agree = refFor(html, 'agree');
    const story = refFor(html, 'story')!;
    expect(agree).toBeDefined();
    // A wait sees what the read sees, and leaves out what it leaves out.
    const waited = (selector: string) => send('wait_for_element', { page, selector, timeout_ms: 50 },
      ['page', 'url', 'title', 'found', 'waited_ms', 'match_counts']);
    expect(await waited('#agree')).toMatchObject({ status: 'ok',
      outputs: { found: true, match_counts: { matched: 1, visible: 1, text_matched: 1 } } });
    expect(await waited('#shell > p')).toMatchObject({ status: 'ok',
      outputs: { found: false, match_counts: { matched: 1, visible: 0, text_matched: 0 } } });
    // The page behind it still cannot be clicked …
    expect(await send('click', { page, ref: story })).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      obstruction: { reason: 'target_occluded', executed: false } } });
    // … until it is answered.
    expect(await send('click', { page, ref: agree! })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const after = htmlOf(await inspect({ page }));
    expect(after).not.toContain('Legal Terms and Privacy');
    expect(outlinePage(after, { url: `${base}/hidden-dialog` }).shown[0]).not.toMatch(/^\(A dialog is open/);
    expect(await send('click', { page, ref: story })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await clicks()).toEqual(['agree', 'story']);
  }, 90_000);

  it('ordinary: only what is on top is read: not a hidden dialog something covers, and a hidden page reads as its cover', async () => {
    const behind = htmlOf(await (await open('ordinary', '/hidden-behind')).inspect({}));
    expect(behind).toContain('Cover text');
    expect(behind).not.toContain('Old notice');
    expect(refFor(behind, 'dismiss')).toBeUndefined();
    // Google's vignette ad marks the page's body hidden under an overlay that is no dialog: since 2026-11-22 the
    // overlay is read as what covers the page (`data-recued-cover`), and the page behind it is not.
    const hiddenPage = htmlOf(await (await open('ordinary', '/hidden-page')).inspect({}));
    expect(hiddenPage).toMatch(/<ins data-recued-cover>/);
    expect(hiddenPage).toMatch(/Advertisement[\s\S]*Close ad/);
    expect(hiddenPage).not.toContain('Article text');
    // A modal dialog the page does not hide is read, and the page it marks hidden behind it is not.
    const background = htmlOf(await (await open('ordinary', '/background-hidden')).inspect({}));
    expect(background).toContain('Join us');
    expect(refFor(background, 'close')).toBeDefined();
    expect(background).not.toMatch(/>App<|Behind/);
    // In a closed web component, as on the page itself.
    const component = htmlOf(await (await open('ordinary', '/hidden-in-component')).inspect({}));
    expect(component).toContain('We use cookies');
    expect(refFor(component, 'accept')).toBeDefined();
    expect(component).toMatch(/<div id="shadow-cookies"[^>]+ data-recued-id-unaddressable/);
    expect(outlinePage(component, { url: `${base}/hidden-in-component` }).shown[0])
      .toMatch(/^\(A dialog is open: “Cookies”\. \[dialog, read\(from: \d+\)\]/);
  }, 120_000);

  // 2026-11-22 (the owner: "build the 'show the blocker' version") — what covers a page that marks itself hidden is
  // read as covering it, with its countdown, until its Close button shows and can be pressed.
  it('ordinary: what covers a page that marks itself hidden is read, its countdown, then its Close button', async () => {
    const { inspect, send, clicks } = await open('ordinary', '/countdown-cover');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const first = htmlOf(read);
    expect(first).toMatch(/<div id="cover" data-recued-cover>/);
    expect(first).toContain('You can close this ad in 2 seconds.');
    expect(first).not.toContain('Recipe text');
    expect(refFor(first, 'close')).toBeUndefined();
    expect(outlinePage(first, { url: `${base}/countdown-cover` }).shown[0])
      .toBe(`${PAGE_COVER_NOTE_START}: “Advertisement”. [cover, read(selector: "#cover")] ${PAGE_COVER_NOTE_TAIL})`);
    // A wait sees what the read sees: its Close button, once the countdown ends.
    expect(await send('wait_for_element', { page, selector: '#close', timeout_ms: 5_000 },
      ['page', 'url', 'title', 'found', 'waited_ms', 'match_counts'])).toMatchObject({ status: 'ok', outputs: { found: true } });
    const later = htmlOf(await inspect({ page }));
    expect(later).toContain('You can close this ad now.');
    const close = refFor(later, 'close');
    expect(close).toBeDefined();
    expect(await send('click', { page, ref: close! })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const after = htmlOf(await inspect({ page }));
    expect(after).toContain('Recipe text');
    expect(after).not.toContain('data-recued-cover');
    expect(await send('click', { page, ref: refFor(after, 'next')! })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await clicks()).toEqual(['close', 'next']);
  }, 90_000);

  it('ordinary: a hidden panel away from the centre is not read, nor a page a small modal hides behind it', async () => {
    const corner = htmlOf(await (await open('ordinary', '/hidden-corner')).inspect({}));
    expect(corner).toContain('Front text');
    expect(corner).not.toMatch(/Corner panel|data-recued-cover/);
    const aside = htmlOf(await (await open('ordinary', '/modal-aside')).inspect({}));
    expect(aside).toContain('Small notice');
    expect(aside).not.toMatch(/App behind|data-recued-cover/);
  }, 90_000);
});

