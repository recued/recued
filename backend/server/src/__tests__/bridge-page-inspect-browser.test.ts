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
  BRIDGE_FORM_DATA_OUTPUT_KEYS,
  BRIDGE_DRAFT_FORM_OUTPUT_KEYS,
  BRIDGE_OPEN_OUTPUT_KEYS,
  BRIDGE_PAGE_CHANGED_MESSAGE,
  BRIDGE_PRESS_OUTPUT_KEYS,
  BRIDGE_SUBMIT_OUTPUT_KEYS,
  BRIDGE_TABS_OUTPUT_KEYS,
  BRIDGE_NAVIGATE_OUTPUT_KEYS,
  BRIDGE_CLOSE_OUTPUT_KEYS,
  BRIDGE_HOVER_OUTPUT_KEYS,
  BRIDGE_WHEEL_OUTPUT_KEYS,
  BRIDGE_DRAG_OUTPUT_KEYS,
  BRIDGE_GENERATED_DOWNLOAD_KEY,
  BRIDGE_GENERATED_DOWNLOADS_KEY,
  isBrowserInteractionTargets,
  type BridgeCommand,
  type BridgeDocumentIdentity,
  type BridgeIngredientRef,
  type BridgeResult,
  parseBrowserCollectSpec,
} from '@recued/contracts';
import { collectBrowserPages } from '../bridges/browser-collect.js';
import { browserControlEvidence } from '../bridges/browser-control-evidence.js';
import { browserInteractionTargets } from '../bridges/browser-interaction-targets.js';
import { outlinePage, PAGE_COVER_NOTE_START, PAGE_COVER_NOTE_TAIL } from '../bridges/page-outline.js';
import { readBrowserSitemap } from '../bridges/browser-sitemap.js';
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

const motionPathPage = (outer: string, path: string, rotation: string, buttonRules = '') => `<!doctype html><html lang="en"><title>Dispatch bays</title>
<style>
body{min-height:1400px}
#outer{position:relative;width:490px;height:300px;${outer}}
#wrap{position:relative;width:320px;height:210px;anchor-scope:all;
  ${path};offset-anchor:0 0;offset-rotate:${rotation}}
#scroller{display:flex;width:320px;height:144px;scrollbar-width:none;overflow-x:auto;scroll-snap-type:x mandatory}
#scroller>article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}
#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;top:8px;right:8px;width:100px;height:32px}
${buttonRules}
</style><div id="outer"><div id="wrap"><section id="scroller" aria-label="Dispatch bays">
<article>North</article><article>East</article><article>South</article></section></div></div>`;

const GROUPED_POPOVERS = `<!doctype html><html><head><title>Transfer actions</title>
<style>#parent{inset:100px auto auto 40px;margin:0}#child{inset:180px auto auto 270px;margin:0}</style></head><body>
<button id="launch" popovertarget="parent">Transfer actions</button>
<section id="parent" popover="auto"><button id="more" popovertarget="child">Route details</button></section>
<section id="child" popover="auto"><button id="entry" autofocus>Inspect route</button></section><output></output>
<script>
const launch = document.getElementById('launch'), parentMenu = document.getElementById('parent');
const more = document.getElementById('more'), child = document.getElementById('child');
launch.focus();parentMenu.showPopover({source:launch});more.focus();child.showPopover({source:more});
document.addEventListener('beforetoggle', event => {
  if (event.newState === 'closed') document.querySelector('output').value += event.target.id + ' ';
}, true);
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

/** Each element with a ref, in the order it appears in the read. */
const refsIn = (html: string) => [...html.matchAll(/<\w+\b[^>]*\sref="(e\d+)"[^>]*>/gu)]
  .map(match => ({ ref: match[1]!, id: /\sid="([^"]*)"/u.exec(match[0])?.[1] }));
const refFor = (html: string, id: string) => refsIn(html).find(row => row.id === id)?.ref;
const htmlOf = (result: BridgeResult) => {
  expect(result, JSON.stringify(result.error)).toMatchObject({ status: 'ok' });
  // Legacy content assertions describe the cleaned page without internal
  // field evidence. Its consumers have their own assertions.
  return (result.outputs!.html as string).replace(/ data-recued-(?:field-context|native-label)="[^"]*"/g, '');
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
      // A page's query is its own: `/frames?other=…` is `/frames`.
      const resource = path.split('?')[0]!;
      const type = resource.endsWith('.svg') ? 'image/svg+xml' : resource.endsWith('.xml') ? 'application/xml' : 'text/html';
      response.writeHead(200, { 'content-type': pages[resource] ? type : 'text/html' });
      response.end(pages[path] ?? pages[resource] ?? PAGE);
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
      '/grouped-popovers': GROUPED_POPOVERS, '/hidden-dialog': HIDDEN_DIALOG, '/hidden-behind': HIDDEN_BEHIND, '/hidden-page': HIDDEN_PAGE,
      '/relative-motion-path': motionPathPage('', 'offset-path:circle(60px at 50% 50%);offset-distance:24%', '10deg'),
      '/inset-motion-path': motionPathPage('top:120px;left:100px',
        'offset-path:inset(40px 240px 130px 45px round 12px);offset-position:0 0;offset-distance:21%', '10deg'),
      '/box-motion-path': motionPathPage('top:120px;left:100px',
        'offset-path:border-box;offset-position:0 0;offset-distance:15%', '10deg'),
      '/farthest-side-motion-path': motionPathPage('top:120px;left:100px',
        'offset-path:circle(farthest-side at 100px 77px);offset-position:0 0;offset-distance:24%', 'auto'),
      '/ellipse-motion-path': motionPathPage('top:120px;left:100px',
        'offset-path:ellipse(farthest-side closest-side at 100px 77px);offset-position:0 0;offset-distance:24%', '10deg'),
      '/scoped-perspective': motionPathPage('top:120px;left:100px;transform:rotate(11deg) scale(.9)',
        'transform:perspective(650px) rotateY(35deg);transform-origin:72px 48px', 'auto'),
      '/box-motion-start': motionPathPage('top:120px;left:100px',
        'offset-path:padding-box;offset-position:0 0;offset-distance:0%', 'auto 18deg'),
      '/button-motion-start': motionPathPage('top:120px;left:100px',
        'transform:translate(0);border-radius:24px', 'auto',
        '#scroller::scroll-button(inline-end){offset-path:border-box;offset-distance:0px;offset-anchor:0 0}'),
      '/paired-motion-path': motionPathPage('top:120px;left:100px',
        'offset-path:circle(closest-side at 100px 77px);offset-position:0 0;offset-distance:24%', '10deg',
        '#scroller::scroll-button(inline-start){content:"Previous bay";position:fixed;top:8px;left:8px;width:100px;height:32px}'),
      '/background-hidden': BACKGROUND_HIDDEN, '/hidden-in-component': HIDDEN_IN_COMPONENT, '/countdown-cover': COUNTDOWN_COVER,
      '/hidden-corner': HIDDEN_CORNER, '/modal-aside': MODAL_ASIDE,
      '/frame-wheel-quirks': '<div id="surface" tabindex="0" style="height:60px">Preview surface</div>',
      '/catalog.xml': '<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="urn:example:image">'
        + '<url><loc>https://example.invalid/product?color=blue&amp;size=large</loc>'
        + '<image:image><image:loc>https://example.invalid/photo</image:loc></image:image></url></urlset>',
      '/drag-image.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60"/></svg>' },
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
  const open = async (path: Path, at = '/page', pattern = target, fixture = browser!) => {
    await fixture.reset(base + at);
    // A pattern other than this site's (slice R: both test sites, for a frame from the other).
    const granted: BridgeIngredientRef = pattern === target ? ingredient : { ...ingredient, domain_allowlist: [pattern] };
    await fixture.grant(granted);
    // Once the Bridge has found the page, which its load does not promise (the fixture's `discovered`).
    // The owner's Recued client is never in its inventory, so it is not waited for.
    const found = at === '/owner' ? undefined : await fixture.discovered(base + at);
    const reviewed: BridgeDocumentIdentity | undefined = path === 'reviewed' ? found : undefined;
    if (path === 'reviewed' && !reviewed) throw new Error(`the bridge did not inventory ${at}`);
    const send = async (action: 'inspect' | 'reread' | 'describe' | 'fill' | 'click' | 'press' | 'submit' | 'list_tabs' | 'open_tab'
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

  it.each(PATHS)('%s: preserves the XML viewer text and reports folded or cut reads as partial', async path => {
    const { fixture, inspect } = await open(path, '/catalog.xml');
    const viewer = fixture.page.locator('body > div.pretty-print');
    const expected = (await viewer.innerText()).split('\n').filter(Boolean);
    const snapshot = await inspect({});
    const capture = outlinePage(htmlOf(snapshot));
    const xml = capture.lines.map(line => line.plain).filter(Boolean);
    expect(snapshot.outputs?.truncated).toBe(false);
    expect(xml).toEqual(expected);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="urn:example:image">');
    expect(xml).toContain('<loc>https://example.invalid/product?color=blue&size=large</loc>');
    expect(xml).toContain('<image:loc>https://example.invalid/photo</image:loc>');
    expect(capture.shown).toContain('<loc>https://example.invalid/product?color=blue&size=large</loc>');
    expect(readBrowserSitemap(htmlOf(snapshot))).toEqual({ kind: 'urlset',
      locations: ['https://example.invalid/product?color=blue&size=large'], locations_complete: true });
    const bounded = await inspect({ max_chars: 220 });
    expect(bounded.outputs?.truncated).toBe(true);
    expect(htmlOf(bounded).length).toBeLessThanOrEqual(220);
    expect(readBrowserSitemap(htmlOf(bounded))).toBeUndefined();
    await viewer.locator('.folder-button').first().click();
    const folded = await inspect({});
    expect(folded.outputs?.truncated).toBe(true);
    expect(outlinePage(htmlOf(folded)).lines.map(line => line.plain)).toContain('...');
    expect(htmlOf(folded)).not.toContain('color=blue');
    expect(readBrowserSitemap(htmlOf(folded))).toBeUndefined();
  }, 60_000);

  it('reads the live bounded quantity and leaves a one-time code hidden', async () => {
    const { fixture, inspect } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="qty" name="quantity" type="number" min="1" max="12" value="5">'
        + '<input id="otp" name="code" type="number" min="1" max="12" autocomplete="one-time-code" value="7">';
      (document.getElementById('qty') as HTMLInputElement).value = '1';
    });
    const html = htmlOf(await inspect({}));
    const { text } = outlinePage(html);
    expect(text).toContain(`quantity = 1 (min=1 max=12)](${refFor(html, 'qty')} #qty)`);
    expect(html).not.toContain('value="7"');
    expect(text).toContain(`code min=1 max=12](${refFor(html, 'otp')} #otp)`);
  }, 60_000);

  it('marks the exact visible textarea in a unique selector read', async () => {
    const { fixture, inspect } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="scope" style="display:contents"><textarea id="draft" class="rows"></textarea></div>'
        + '<textarea class="rows" hidden></textarea>';
    });
    const whole = await inspect({});
    const page = String(whole.outputs!.page);
    const ref = refFor(htmlOf(whole), 'draft');
    expect(ref).toMatch(/^e\d+$/u);
    const field = await inspect({ page, selector: '#scope > textarea#draft' });
    expect(field.outputs).toMatchObject({ page, selector_matches: 1, selected_index: 1 });
    expect(htmlOf(field)).toMatch(new RegExp(`<textarea ref="${ref}"[^>]* data-recued-selector-root>`, 'u'));

    const wrapper = await inspect({ page, selector: '#scope' });
    expect(wrapper.outputs?.selector_matches).toBe(1);
    expect(htmlOf(wrapper)).not.toContain('data-recued-selector-root');
    const multiple = await inspect({ page, selector: 'textarea.rows' });
    expect(multiple.outputs?.selector_matches).toBe(2);
    expect(htmlOf(multiple)).not.toContain('data-recued-selector-root');
  }, 60_000);

  it('submits a native form whose field is named id and returns its receipt tab', async () => {
    const { fixture, inspect, send } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<form id="shipment" action="/structure" target="_blank">'
        + '<label for="id">Reference</label><input id="id" name="reference" value="L-491">'
        + '<button type="submit">Dispatch</button></form>';
    });
    const page = String((await inspect({})).outputs!.page);
    const sent = await send('submit', { page, selector: '#shipment', watch_ms: 400 }, BRIDGE_SUBMIT_OUTPUT_KEYS);
    expect(sent).toMatchObject({ status: 'ok', outputs: {
      submitted: true, moved: false, page, acted_on: { selector: '#shipment' },
      opened_tabs: [{ page: expect.any(String), url: `${base}/structure?reference=L-491`, title: 'Sibling positions' }],
    } });
    expect(fixture.page.url()).toBe(`${base}/page`);
  }, 120_000);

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

  it('distinguishes an unrelated hidden input from an ambiguous or unreadable draft without exposing it', async () => {
    const { fixture, send } = await open('ordinary');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<form id="contact"><textarea name="comment" id="note">Hello</textarea>'
        + '<input type="hidden" name="private-key" value="private-value"></form>';
    });
    const page = (await send('inspect', {})).outputs!.page;
    const args = { page, selector: 'form#contact', data_format: 'form_data' };
    const draft = () => send('inspect', args, BRIDGE_DRAFT_FORM_OUTPUT_KEYS);
    const checked = await draft();
    expect(checked.outputs, JSON.stringify(checked.error)).toMatchObject({ only_hidden_inputs_omitted: true,
      form_data: { complete: false, entries: [{ name: 'comment', value: 'Hello' }] } });
    expect(JSON.stringify(checked)).not.toContain('private-');
    const legacy = await send('inspect', args, BRIDGE_FORM_DATA_OUTPUT_KEYS);
    expect(legacy.outputs?.form_data).toEqual(checked.outputs?.form_data);
    expect(legacy.outputs).not.toHaveProperty('only_hidden_inputs_omitted');
    await fixture.page.locator('input').evaluate(el => el.setAttribute('name', 'comment'));
    expect((await draft()).outputs).not.toHaveProperty('only_hidden_inputs_omitted');
    await fixture.page.locator('input').evaluate(el => {
      el.setAttribute('name', 'private-key');
      el.insertAdjacentHTML('afterend', '<input hidden name="missing" value="unreadable">');
    });
    const partial = await draft();
    expect(partial.outputs).toMatchObject({ form_data: { complete: false } });
    expect(partial.outputs).not.toHaveProperty('only_hidden_inputs_omitted');
  }, 120_000);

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

  it.each(['dismiss and click', 'no same-document predecessor', 'target replaced on dismissal', 'pointer interrupted'] as const)(
    'recovers a vignette before a bound click only when safe (%s)', async scenario => {
      const { fixture, inspect, send } = await open('ordinary');
      await fixture.page.evaluate(() => {
        document.body.innerHTML = '<input id="draft"><button id="save">Save</button><output></output>';
        const draft = document.querySelector<HTMLInputElement>('#draft')!;
        const output = document.querySelector('output')!;
        draft.value = 'unsaved draft';
        document.body.addEventListener('click', event => {
          if ((event.target as Element).id === 'save') output.textContent += draft.value + '|';
        });
      });
      const bound = await inspect({});
      const page = bound.outputs!.page;
      const ref = refFor(htmlOf(bound), 'save');
      const original = fixture.page.url();
      await fixture.page.evaluate(({ other, scenario }) => {
        const cover = document.createElement('iframe');
        cover.src = `${other}/frame-inner`;
        cover.title = 'Advertisement';
        cover.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:9999;border:0';
        const show = () => {
          document.body.prepend(cover);
          if (scenario === 'no same-document predecessor') history.replaceState(null, '', '#google_vignette');
          else history.pushState(null, '', '#google_vignette');
        };
        if (scenario === 'pointer interrupted') {
          document.querySelector('#save')!.addEventListener('pointerdown', () => {
            document.querySelector('output')!.textContent += 'pressed|';
            show();
          });
        } else show();
        window.addEventListener('popstate', () => {
          if (scenario === 'target replaced on dismissal') {
            const button = document.querySelector('#save')!;
            button.replaceWith(button.cloneNode(true));
          }
          setTimeout(() => cover.remove(), 100);
        }, { once: true });
      }, { other, scenario });

      expect(ref).toMatch(/^e\d+$/u);
      const result = await send('click', { page, ref });
      if (scenario === 'dismiss and click') {
        expect(result).toMatchObject({ status: 'ok', outputs: { clicked: true } });
        expect(await fixture.page.locator('output').textContent()).toBe('unsaved draft|');
        expect((await inspect({ page })).outputs).toMatchObject({ page, url: original });
      } else if (scenario === 'pointer interrupted') {
        expect(result).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
        expect(await fixture.page.locator('output').textContent()).toBe('pressed|');
        expect((await inspect({ page })).outputs).toMatchObject({ page, url: original });
      } else {
        expect(result).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
        expect(await fixture.page.locator('output').textContent()).toBe('');
        if (scenario === 'no same-document predecessor') {
          expect(result.error?.obstruction).toMatchObject({ executed: false, reason: 'target_occluded' });
          expect(result.error!.obstruction!.waited_ms).toBeLessThan(1_000);
          expect(fixture.page.url()).toBe(`${original}#google_vignette`);
        } else expect(fixture.page.url()).toBe(original);
      }
      expect(await fixture.page.locator('#draft').inputValue()).toBe('unsaved draft');
    }, 60_000,
  );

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

  it('ordinary: Enter respects native button activation with switch semantics and allows keydown vetoes', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="button-switch" type="button" role="switch" aria-checked="false">Airflow</button>'
        + '<input id="input-switch" type="button" role="switch" aria-checked="false" value="Power">'
        + '<input id="checkbox-switch" type="checkbox" role="switch">'
        + '<div id="custom-switch" role="switch" aria-checked="false" tabindex="0">Lights</div><output></output>';
      const log = document.querySelector('output')!;
      for (const element of document.querySelectorAll<HTMLElement>('[role="switch"]')) {
        element.addEventListener('click', event => { log.value += `${element.id}:${event.detail}:${document.activeElement === element}\n`; });
        element.addEventListener('keydown', event => { if (element.hasAttribute('data-veto')) event.preventDefault(); });
      }
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const ids = ['button-switch', 'input-switch', 'checkbox-switch', 'custom-switch'];
    for (const id of ids) {
      await fixture.page.locator('#' + id).focus();
      await fixture.page.keyboard.press('Enter');
    }
    const receipt = fixture.page.locator('output');
    const native = await receipt.textContent();
    expect(native).toBe('button-switch:0:true\ninput-switch:0:true\n');
    await receipt.evaluate(element => { element.textContent = ''; });
    for (const id of ids) {
      expect(await send('press', { page, ref: refFor(html, id)!, key: 'Enter' })).toMatchObject({ status: 'ok' });
    }
    expect(await receipt.textContent()).toBe(native);
    await fixture.page.locator('#button-switch').evaluate(element => { element.setAttribute('data-veto', ''); });
    expect(await send('press', { page, ref: refFor(html, 'button-switch')!, key: 'Enter' })).toMatchObject({ status: 'ok' });
    expect(await receipt.textContent()).toBe(native);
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

  it('ordinary: Enter commits an observed text edit once, respects vetoes, and preserves undo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="gate" value="Gate 1"><button id="next">Next</button><output></output>';
      const gate = document.querySelector<HTMLInputElement>('#gate')!, log = document.querySelector('output')!;
      let veto = true;
      gate.addEventListener('beforeinput', event => {
        if ((event as InputEvent).inputType !== 'insertLineBreak') return;
        log.append('line-break ');
        if (veto) event.preventDefault();
        veto = false;
      });
      gate.addEventListener('keyup', event => { if (event.key === 'Enter') log.append('release '); });
      gate.addEventListener('focusout', () => log.append('left '));
      document.addEventListener('change', event => {
        if (event.target === gate) log.append('change:' + gate.value + ':' + document.activeElement?.id + ' ');
      }, true);
      gate.focus();
      gate.setSelectionRange(6, 6);
    });
    const receipt = fixture.page.locator('output');
    const undoKey = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+z' : 'Control+z');
    for (const undo of [false, true]) {
      const keys = ['8', 'Enter', 'Enter', 'Enter', ...(undo ? [undoKey] : []), 'Tab'];
      await setup();
      for (const key of keys) await fixture.page.keyboard.press(key);
      const native = await receipt.textContent();
      expect(native).toBe('line-break release line-break change:Gate 18:gate release line-break release '
        + (undo ? 'change:Gate 1: ' : '') + 'left ');

      await setup();
      const page = String((await inspect({})).outputs!.page);
      for (const key of keys) {
        expect(await send('press', { page, selector: '#gate', key })).toMatchObject({ status: 'ok' });
      }
      expect(await receipt.textContent()).toBe(native);
      expect(await fixture.page.locator('#gate').inputValue()).toBe(undo ? 'Gate 1' : 'Gate 18');
      expect(await fixture.page.locator('#next').evaluate(node => node.matches(':focus'))).toBe(true);
    }
  }, 120_000);

  it('ordinary: Enter on a checked input activates the enabled submitter without toggling the input', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<form id="routing"><input id="priority" type="checkbox" checked>'
        + '<button id="unavailable" disabled>Unavailable</button><button id="review">Review</button>'
        + '</form><output></output>';
      const control = document.querySelector<HTMLInputElement>('#priority')!;
      const form = document.querySelector<HTMLFormElement>('#routing')!, log = document.querySelector('output')!;
      form.addEventListener('submit', event => {
        event.preventDefault();
        log.append('submit:' + event.submitter?.id + ':' + control.checked + ' ');
      });
      form.addEventListener('click', event => log.append('click:' + (event.target as Element).id + ':' + event.detail + ' '));
      control.addEventListener('change', () => log.append('checkbox changed '));
      control.addEventListener('keypress', event => {
        if (control.hasAttribute('data-veto')) event.preventDefault();
      });
      control.focus();
    });
    const receipt = fixture.page.locator('output');
    await setup();
    await fixture.page.keyboard.press('Enter');
    const native = await receipt.textContent();
    expect(native).toBe('click:review:0 submit:review:true ');

    await setup();
    const page = String((await inspect({})).outputs!.page);
    const checkbox = fixture.page.locator('#priority');
    const enter = () => send('press', { page, selector: '#priority', key: 'Enter' });
    await checkbox.evaluate(node => node.setAttribute('data-veto', ''));
    expect(await enter()).toMatchObject({ status: 'ok' });
    expect(await receipt.textContent()).toBe('');
    await checkbox.evaluate(node => node.removeAttribute('data-veto'));
    const requested = await enter();
    expect(requested).toMatchObject({ status: 'ok', outputs: { submit_attempted: true } });
    expect(requested.outputs?.sent).toBeUndefined();
    expect(await receipt.textContent()).toBe(native);
    await fixture.page.locator('#review').evaluate(node => node.remove());
    expect((await enter()).outputs?.sent).toBeUndefined();
    expect(await receipt.textContent()).toBe(native);
    expect(await checkbox.isChecked()).toBe(true);
  }, 120_000);

  it('ordinary: Enter on a focused listbox uses the enabled submitter and preserves selection', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<form><select id="routes" size="3"><option>North</option>'
        + '<option selected>South</option><option>West</option></select>'
        + '<button id="closed" disabled>Closed</button><button id="review">Review</button></form><output></output>';
      const list = document.querySelector('select')!, log = document.querySelector('output')!;
      list.addEventListener('keypress', event => {
        if (list.hasAttribute('data-veto')) event.preventDefault();
      });
      list.addEventListener('change', () => log.append('changed '));
      document.querySelector('form')!.addEventListener('submit', event => {
        event.preventDefault();
        log.append('submitted:' + event.submitter?.id + ':' + list.value + ' ');
      });
      list.focus();
    });
    const receipt = fixture.page.locator('output');
    await setup();
    await fixture.page.keyboard.press('Enter');
    const native = await receipt.textContent();
    expect(native).toBe('submitted:review:South ');

    await setup();
    const page = String((await inspect({})).outputs!.page);
    const list = fixture.page.locator('#routes');
    const enter = () => send('press', { page, selector: '#routes', key: 'Enter' });
    await list.evaluate(node => node.setAttribute('data-veto', ''));
    expect(await enter()).toMatchObject({ status: 'ok' });
    expect(await receipt.textContent()).toBe('');
    await list.evaluate(node => node.removeAttribute('data-veto'));
    const requested = await enter();
    expect(requested).toMatchObject({ status: 'ok', outputs: { submit_attempted: true } });
    expect(requested.outputs?.sent).toBeUndefined();
    expect(await receipt.textContent()).toBe(native);
    expect(await list.inputValue()).toBe('South');
    await fixture.page.locator('#review').evaluate(node => node.remove());
    expect((await enter()).outputs?.sent).toBeUndefined();
    expect(await receipt.textContent()).toBe(native);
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
    const replacement = [new URL('/override', linkUrl).href, linkUrl, html];
    expect(JSON.parse(await receipt.textContent() ?? '[]')).toEqual(replacement);
    await fixture.page.locator('#source').evaluate(source => source.style.setProperty('-webkit-user-drag', 'none'));
    expect(outlinePage(htmlOf(await inspect({}))).text).toContain('CSS disables native link dragging');
    expect(await drag()).toMatchObject({ status: 'error' });
    expect(JSON.parse(await receipt.textContent() ?? '[]')).toEqual(replacement);
  }, 120_000);

  it('ordinary: a positioned HTML drag previews intervening targets and revalidates its drop', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div style="display:flex"><div id="slip" draggable="true" style="width:120px;height:64px">Slip</div>'
        + '<div id="preview" style="width:140px;height:64px">Preview</div><div id="tray" style="width:180px;height:64px">Tray</div>'
        + '</div><output></output>';
      const slip = document.querySelector('#slip')!, preview = document.querySelector('#preview')!;
      const tray = document.querySelector('#tray')!, log = document.querySelector('output')!;
      let previewed = false;
      slip.addEventListener('dragstart', event => {
        previewed = false;
        log.value = 'start|';
        (event as DragEvent).dataTransfer!.setData('text/plain', 'Manifest 42');
      });
      preview.addEventListener('dragenter', () => { log.value += 'enter|'; });
      preview.addEventListener('dragover', event => {
        event.preventDefault();
        if (previewed) return;
        previewed = true;
        const data = (event as DragEvent).dataTransfer!;
        log.value += `over:${data.types.includes('text/plain')}:${data.getData('text/plain')}|`;
        data.setData('text/plain', 'preview edit');
        if (slip.hasAttribute('data-cover')) {
          const { left, top, width, height } = tray.getBoundingClientRect();
          const cover = document.createElement('div');
          cover.style.cssText = `position:fixed;z-index:1;left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
          document.body.append(cover);
        }
      });
      preview.addEventListener('dragleave', () => { log.value += 'leave|'; });
      tray.addEventListener('dragover', event => event.preventDefault());
      tray.addEventListener('drop', event => {
        event.preventDefault();
        log.value += `drop:${(event as DragEvent).dataTransfer!.getData('text/plain')}|`;
      });
      slip.addEventListener('dragend', () => { log.value += 'end|'; });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#slip', point: { x: 30, y: 24 },
      drop: { selector: '#tray', point: { x: 96, y: 24 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await log.textContent()).toBe('start|enter|over:true:|leave|drop:Manifest 42|end|');
    await fixture.page.locator('#slip').evaluate(node => node.setAttribute('data-cover', ''));
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await log.textContent()).toBe('start|enter|over:true:|leave|end|');
  }, 120_000);

  it('ordinary: a responsive image has a drag ref and carries its loaded URL through the drop', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const loaded = await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<img id="diagram" alt="North relay diagram" src="/drag-image.svg?fallback" srcset="/drag-image.svg?chosen 1x">'
        + '<img id="static" alt="Static diagram" src="/drag-image.svg" draggable="false">'
        + '<button id="bin" style="display:block;margin:32px 0">Import image</button><output></output>';
      const image = document.querySelector<HTMLImageElement>('#diagram')!;
      await Promise.all([...document.images].map(asset => asset.decode()));
      const bin = document.querySelector('#bin')!;
      const log = document.querySelector('output')!;
      const record = (event: Event) => {
        const transfer = (event as DragEvent).dataTransfer!;
        log.value += JSON.stringify([event.type, transfer.getData('text/uri-list'), transfer.getData('text/plain')]) + '\n';
      };
      image.addEventListener('dragstart', record);
      bin.addEventListener('dragover', event => { event.preventDefault(); });
      bin.addEventListener('drop', event => { record(event); event.preventDefault(); });
      return image.currentSrc;
    });
    expect(loaded).toMatch(/\/drag-image\.svg\?chosen$/);
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const html = htmlOf(read);
    const ref = refFor(html, 'diagram')!;
    expect(ref).toMatch(/^e\d+$/);
    expect(refFor(html, 'static')).toBeUndefined();
    const outline = outlinePage(html);
    expect(outline.text).toContain(`North relay diagram](${ref})`);
    expect(outline.text).toContain('[source: /drag-image.svg?chosen]');
    expect(browserInteractionTargets(html, { whole: true, truncated: false }).items).toContainEqual(expect.objectContaining({
      ref, label: 'North relay diagram', actions: ['drag'], draggable: true,
    }));
    const drag = () => send('drag', { page, ref, drop: { ref: refFor(html, 'bin')! } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    const expected = ['dragstart', 'drop'].map(type => JSON.stringify([type, loaded, '']) + '\n').join('');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await receipt.textContent()).toBe(expected);
    await fixture.page.locator('#diagram').evaluate(async (image: HTMLImageElement) => {
      image.srcset = '/drag-image.svg?changed 1x';
      await image.decode();
    });
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    expect(await receipt.textContent()).toBe(expected);
  }, 120_000);

  it('ordinary: CSS can withdraw a native image drag affordance before delivery', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<img id="diagram" alt="Routing diagram" src="/drag-image.svg">'
        + '<button id="bin" style="display:block;margin:32px 0">Import image</button><output></output>';
      const image = document.querySelector<HTMLImageElement>('#diagram')!;
      await image.decode();
      image.addEventListener('dragstart', () => { document.querySelector('output')!.value = 'drag started'; });
      document.querySelector('#bin')!.addEventListener('dragover', event => event.preventDefault());
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'diagram')!;
    expect(ref).toMatch(/^e\d+$/);
    await fixture.page.locator('#diagram').evaluate((image: HTMLImageElement) => {
      image.style.setProperty('-webkit-user-drag', 'none');
    });
    expect(await send('drag', { page, ref, drop: { selector: '#bin' } }, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({
      status: 'error', error: { code: 'selector_not_found' },
    });
    expect(await send('drag', { page, selector: '#diagram', drop: { selector: '#bin' } }, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({
      status: 'error',
    });
    expect(await fixture.page.locator('output').textContent()).toBe('');
    const blocked = htmlOf(await inspect({}));
    expect(refFor(blocked, 'diagram')).toBeUndefined();
    expect(outlinePage(blocked).text).toContain('CSS disables native image dragging');
  }, 120_000);

  it('ordinary: a draggable element can drop inside an observed same-origin frame and refuses a covered frame', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="slip" draggable="true" style="width:180px;padding:10px">Dispatch slip</div>'
        + '<iframe id="dock" title="Dock review" style="display:block;width:300px;height:145px;margin-top:25px"></iframe>'
        + '<output></output>';
      const frame = document.querySelector('iframe')!;
      const slip = document.querySelector('#slip')!;
      const log = document.querySelector('output')!;
      slip.addEventListener('dragstart', event => {
        (event as DragEvent).dataTransfer!.setData('text/plain', 'HD-57');
        log.value += 'start ';
        if (slip.hasAttribute('data-remove-frame')) frame.remove();
      });
      slip.addEventListener('dragend', () => { log.value += 'end '; });
      frame.srcdoc = '<section id="tray" tabindex="0" style="padding:20px">Staging tray</section>';
      frame.addEventListener('load', () => {
        const tray = frame.contentDocument!.querySelector('#tray')!;
        tray.addEventListener('dragover', event => { event.preventDefault(); });
        tray.addEventListener('drop', event => {
          const drop = event as DragEvent;
          log.value += `drop:${drop.dataTransfer!.getData('text/plain')}:${drop.view === frame.contentWindow} `;
          event.preventDefault();
        });
      }, { once: true });
    });
    await fixture.page.frameLocator('#dock').locator('#tray').waitFor();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'tray')!;
    expect(ref).toMatch(/^e\d+$/);
    const drag = (drop: { ref: string } | { selector: string }) =>
      send('drag', { page, selector: '#slip', drop }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    expect(await drag({ selector: '#tray' })).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await receipt.textContent()).toBe('start drop:HD-57:true end ');
    await fixture.page.locator('#dock').evaluate(frame => {
      const rect = frame.getBoundingClientRect();
      const cover = document.createElement('div');
      cover.id = 'cover';
      cover.style.cssText = `position:fixed;z-index:10;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
      document.body.append(cover);
    });
    expect(await drag({ ref })).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await receipt.textContent()).toBe('start drop:HD-57:true end ');
    await fixture.page.locator('#cover').evaluate(element => { element.remove(); });
    await fixture.page.locator('#slip').evaluate(element => { element.setAttribute('data-remove-frame', ''); });
    expect(await drag({ ref })).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await receipt.textContent()).toBe('start drop:HD-57:true end start end ');
  }, 120_000);

  it('ordinary: a draggable button takes pointer focus before HTML dragstart when the press is accepted', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="filter" aria-label="Filter"><button id="ticket" draggable="true">Ticket</button>'
        + '<div id="tray" style="display:block;margin-top:24px;width:160px;height:80px">Tray</div><output></output>';
      const filter = document.querySelector<HTMLInputElement>('#filter')!;
      const ticket = document.querySelector<HTMLButtonElement>('#ticket')!;
      const tray = document.querySelector('#tray')!, log = document.querySelector('output')!;
      // `focusVisible` is a browser focus option this TypeScript's DOM types do not list yet.
      filter.focus({ focusVisible: true } as FocusOptions);
      ticket.addEventListener('mousedown', event => {
        if (ticket.hasAttribute('data-veto')) event.preventDefault();
      });
      ticket.addEventListener('focusin', () => { log.value += 'focus|'; });
      ticket.addEventListener('dragstart', event => {
        log.value += `start:${document.activeElement?.id}:${ticket.matches(':focus-visible')}|`;
        const drag = event as DragEvent;
        drag.dataTransfer!.effectAllowed = 'copy';
        drag.dataTransfer!.setData('text/plain', 'TK-248');
      });
      tray.addEventListener('dragover', event => {
        (event as DragEvent).dataTransfer!.dropEffect = 'copy';
        event.preventDefault();
      });
      tray.addEventListener('drop', event => {
        event.preventDefault();
        log.value += `drop:${(event as DragEvent).dataTransfer!.getData('text/plain')}:${document.activeElement?.id}|`;
      });
      ticket.dataset.veto = '';
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#ticket', point: { x: 18, y: 12 },
      drop: { selector: '#tray', point: { x: 42, y: 30 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    await expect.poll(() => fixture.page.evaluate(() => document.activeElement?.id)).toBe('filter');
    expect(await log.textContent()).toBe('');
    await fixture.page.locator('#ticket').evaluate(node => { node.removeAttribute('data-veto'); });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await log.textContent()).toBe('focus|start:ticket:false|drop:TK-248:ticket|');
  }, 120_000);

  it('ordinary: one pointer drag crosses an observed same-origin frame in local coordinates', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div style="display:flex;gap:24px"><button id="grip" style="width:140px;height:40px">Move</button>'
        + '<iframe id="dock" title="Dock" style="width:290px;height:120px;border:4px solid;transform:scale(.8);transform-origin:top left">'
        + '</iframe></div><output></output>';
      const grip = document.querySelector('#grip')!, frame = document.querySelector('iframe')!;
      const log = document.querySelector('output')!;
      let pointer: number, over = false;
      grip.addEventListener('pointerdown', event => {
        pointer = (event as PointerEvent).pointerId;
        log.value += 'press|';
      });
      frame.addEventListener('load', () => {
        const tray = frame.contentDocument!.querySelector('#tray')!;
        tray.addEventListener('pointermove', event => {
          const move = event as PointerEvent;
          if (!over && move.pointerId === pointer && move.buttons === 1) {
            over = true;
            log.value += 'held|';
          }
        });
        tray.addEventListener('pointerup', event => {
          const up = event as PointerEvent, rect = tray.getBoundingClientRect();
          log.value += `up:${up.pointerId === pointer}:${Math.round(up.clientX - rect.left)},${Math.round(up.clientY - rect.top)}|`;
        });
      }, { once: true });
      frame.srcdoc = '<div id="tray" tabindex="0" style="width:240px;height:80px">Intake tray</div>';
    });
    await fixture.page.frameLocator('#dock').locator('#tray').waitFor();
    const report = await inspect({});
    const page = String(report.outputs!.page), html = htmlOf(report);
    const ref = refFor(html, 'grip'), drop = refFor(html, 'tray');
    expect(ref).toMatch(/^e\d+$/);
    expect(drop).toMatch(/^e\d+$/);
    const drag = () => send('drag', { page, ref, point: { x: 40, y: 20 },
      drop: { ref: drop, point: { x: 100, y: 32 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    await fixture.page.locator('#dock').evaluate(frame => {
      const { left, top, width, height } = frame.getBoundingClientRect();
      const cover = document.createElement('div');
      cover.id = 'cover';
      cover.style.cssText = `position:fixed;z-index:2;left:${left}px;top:${top}px;width:${width}px;height:${height}px`;
      document.body.append(cover);
    });
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await fixture.page.locator('output').textContent()).toBe('');
    await fixture.page.locator('#cover').evaluate(node => node.remove());
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await fixture.page.locator('output').textContent()).toBe('press|held|up:true:100,32|');
  }, 120_000);

  it('ordinary: a pointer drag visits an observed frame between two top-document controls', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div style="display:flex;align-items:flex-start;gap:12px">'
        + '<button id="grip" style="width:90px;height:46px">Move</button>'
        + '<iframe id="preview" title="Preview" style="width:250px;height:90px;border:4px solid"></iframe>'
        + '<div id="board" role="region" aria-label="Board" style="width:160px;height:72px">Board</div></div><output></output>';
      document.querySelector('iframe')!.srcdoc = '<body style="margin:0"><div id="lane" role="region" tabindex="0" '
        + 'aria-label="Lane" style="width:250px;height:90px">Lane</div>';
    });
    const frame = fixture.page.frameLocator('#preview');
    await frame.locator('#lane').waitFor();
    const first = await inspect({});
    const page = String(first.outputs!.page);
    expect(htmlOf(first)).toContain('id="lane"');
    await fixture.page.locator('#preview').evaluate(host => { host.replaceWith(host.cloneNode()); });
    await frame.locator('#lane').waitFor();
    await fixture.page.evaluate(() => {
      const grip = document.querySelector('#grip')!, board = document.querySelector('#board')!;
      const lane = document.querySelector('iframe')!.contentDocument!.querySelector('#lane')!;
      const log = document.querySelector('output')!;
      let id: number | undefined, crossed = false;
      grip.addEventListener('pointerdown', event => {
        id = (event as PointerEvent).pointerId;
        log.value += 'press|';
      });
      lane.addEventListener('pointermove', event => {
        const move = event as PointerEvent;
        if (!crossed && move.pointerId === id && move.buttons === 1 && move.clientX >= 0 && move.clientX < 250) {
          crossed = true;
          log.value += `held:${move.clientY}|`;
        }
      });
      board.addEventListener('pointerup', event => {
        const up = event as PointerEvent;
        log.value += `up:${up.pointerId === id}:${up.buttons}|`;
      });
    });
    const drag = () => send('drag', { page, selector: '#grip', point: { x: 40, y: 22 },
      drop: { selector: '#board', point: { x: 80, y: 22 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('');
    expect(htmlOf(await inspect({}))).toContain('id="lane"');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe('press|held:18|up:true:0|');
  }, 120_000);

  it('ordinary: a framed HTML drag previews before dropping on a bound passive region', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="board" style="display:flex;gap:24px">'
        + '<iframe title="Dock" style="width:190px;height:90px;border:2px solid"></iframe>'
        + '<div id="preview" style="width:125px;height:72px">Preview</div>'
        + '<div id="tray" role="region" aria-label="Receiving tray" style="width:170px;height:72px">Receiving tray</div>'
        + '</div><output></output>';
      document.querySelector('iframe')!.srcdoc = '<div id="slip" draggable="true" style="width:150px;height:48px">Slip</div>';
      const log = document.querySelector('output')!, board = document.querySelector('#board')!;
      board.addEventListener('dragover', event => {
        const drag = event as DragEvent;
        if (!(drag.target instanceof HTMLElement) || !drag.target.matches('#preview, #tray')) return;
        if (drag.target.id === 'preview' && !log.value.includes('preview:')) {
          log.value += `preview:${drag.dataTransfer!.types.join(',')}:${drag.dataTransfer!.getData('text/plain')}|`;
        }
        drag.preventDefault();
        drag.dataTransfer!.dropEffect = 'copy';
      });
      board.addEventListener('dragleave', event => {
        if ((event.target as Element).id === 'preview') log.value += 'leave|';
      });
      board.addEventListener('drop', event => {
        event.preventDefault();
        if ((event.target as Element).id === 'tray') log.value += `drop:${(event as DragEvent).dataTransfer!.getData('text/plain')}|`;
      });
    });
    await fixture.page.frameLocator('iframe').locator('#slip').evaluate(slip => {
      slip.addEventListener('dragstart', event => {
        parent.document.querySelector('output')!.value += 'lift|';
        const data = (event as DragEvent).dataTransfer!;
        data.effectAllowed = 'copyMove';
        data.setData('text/plain', 'HD-57');
      });
    });
    const opening = await inspect({});
    expect(refFor(htmlOf(opening), 'tray')).toMatch(/^e\d+$/);
    const page = String(opening.outputs!.page), log = fixture.page.locator('output');
    const drag = () => send('drag', { page, selector: '#slip', point: { x: 30, y: 22 },
      drop: { selector: '#tray', point: { x: 85, y: 33 } } }, BRIDGE_DRAG_OUTPUT_KEYS);

    await fixture.page.locator('#tray').evaluate(tray => tray.replaceWith(tray.cloneNode(true)));
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('');
    await inspect({});
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await log.textContent()).toBe('lift|preview:text/plain:|leave|drop:HD-57|');
    await fixture.page.locator('iframe').evaluate(frame => frame.remove());
    expect(refFor(htmlOf(await inspect({})), 'tray')).toBeUndefined();
  }, 120_000);

  it('ordinary: a dragstart veto keeps one pointer held until the requested release', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div style="display:flex;gap:24px"><div id="slip" draggable="true"'
        + ' style="width:140px;height:45px;user-select:none">Slip</div>'
        + '<div id="tray" style="width:160px;height:65px">Tray</div></div><output></output>';
      const log = document.querySelector('output')!, slip = document.querySelector('#slip')!, tray = document.querySelector('#tray')!;
      let pointer: number, over = false;
      slip.addEventListener('pointerdown', event => {
        pointer = (event as PointerEvent).pointerId;
        over = false;
        log.value += 'press|';
      });
      slip.addEventListener('dragstart', event => {
        event.preventDefault();
        log.value += 'veto|';
        if (slip.hasAttribute('data-hide-tray')) (tray as HTMLElement).hidden = true;
      });
      tray.addEventListener('pointermove', event => {
        const move = event as PointerEvent;
        if (!over && pointer === move.pointerId && move.buttons === 1) {
          over = true;
          log.value += 'held|';
        }
      });
      tray.addEventListener('pointerup', event => {
        const up = event as PointerEvent;
        log.value += `up:${up.pointerId === pointer && up.buttons === 0}|`;
      });
      for (const kind of ['drop', 'dragend', 'pointercancel']) {
        document.addEventListener(kind, () => { log.value += kind + '|'; });
      }
    });
    const page = String((await inspect({})).outputs!.page), log = fixture.page.locator('output');
    const drag = () => send('drag', { page, selector: '#slip', point: { x: 32, y: 20 },
      drop: { selector: '#tray', point: { x: 80, y: 22 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const released = await drag();
    expect(released, await log.textContent() ?? '').toMatchObject({ status: 'ok', outputs: { dragged: true, drag_start_cancelled: true } });
    expect(await log.textContent()).toBe('press|veto|held|up:true|');
    await fixture.page.locator('#slip').evaluate(slip => slip.setAttribute('data-hide-tray', ''));
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await log.textContent()).toBe('press|veto|held|up:true|press|veto|pointercancel|');
  }, 120_000);

  it('ordinary: an unmodified HTML drag honors an explicit none drop effect', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="slip" draggable="true" style="width:140px;height:44px">Ticket</div>'
        + '<div id="tray" style="margin-top:24px;width:240px;height:68px">Tray</div><output></output>';
      const slip = document.querySelector('#slip')!, tray = document.querySelector('#tray')!;
      const log = document.querySelector('output')!;
      slip.addEventListener('dragstart', event => {
        const data = (event as DragEvent).dataTransfer!;
        data.effectAllowed = 'copyMove';
        data.setData('text/plain', 'Dock D-18');
        log.value = 'start|';
      });
      tray.addEventListener('dragover', event => {
        event.preventDefault();
        (event as DragEvent).dataTransfer!.dropEffect = tray.hasAttribute('data-open') ? 'copy' : 'none';
      });
      tray.addEventListener('dragleave', () => { log.value += 'leave|'; });
      tray.addEventListener('drop', event => {
        event.preventDefault();
        log.value += `drop:${(event as DragEvent).dataTransfer!.getData('text/plain')}|`;
      });
      slip.addEventListener('dragend', event => {
        log.value += `end:${(event as DragEvent).dataTransfer!.dropEffect}|`;
      });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#slip', point: { x: 35, y: 20 },
      drop: { selector: '#tray', point: { x: 90, y: 30 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('start|leave|end:none|');
    await fixture.page.locator('#tray').evaluate(node => node.setAttribute('data-open', ''));
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await log.textContent()).toBe('start|drop:Dock D-18|end:copy|');
  }, 120_000);

  it.each(['document', 'frame'] as const)('ordinary: a modified drag negotiates a copy into a %s drop area', async target => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(target => {
      const area = '<div id="review" tabindex="0" style="height:70px;width:240px;background:#dce">Review tray</div>';
      document.body.innerHTML = '<div id="ticket" draggable="true" style="width:180px;padding:12px">Dispatch ticket</div>'
        + '<section style="margin:30px 0">' + (target === 'frame' ? '<iframe id="dock" title="Review"></iframe>' : area)
        + '</section><output></output>';
      const source = document.querySelector('#ticket')!;
      const log = document.querySelector('output')!;
      const frame = document.querySelector('iframe');
      if (frame) frame.srcdoc = area;
      source.addEventListener('dragstart', event => {
        const drag = event as DragEvent;
        drag.dataTransfer!.effectAllowed = source.hasAttribute('data-move-only') ? 'move' : 'copyMove';
        drag.dataTransfer!.setData('text/plain', 'NB-42');
        log.value += JSON.stringify([drag.type, drag.ctrlKey, drag.dataTransfer!.effectAllowed]) + '\n';
      });
      source.addEventListener('dragend', event => {
        const drag = event as DragEvent;
        log.value += JSON.stringify([drag.type, drag.dataTransfer!.dropEffect]) + '\n';
      });
    }, target);
    const tray = target === 'frame'
      ? fixture.page.frameLocator('#dock').locator('#review') : fixture.page.locator('#review');
    await tray.evaluate(node => {
      const owner = node.ownerDocument.defaultView!;
      const log = (owner.frameElement ? owner.parent.document : owner.document).querySelector('output')!;
      node.addEventListener('dragover', event => {
        const drag = event as DragEvent;
        drag.dataTransfer!.dropEffect = drag.ctrlKey ? 'copy' : 'move';
        event.preventDefault();
      });
      node.addEventListener('drop', event => {
        const drag = event as DragEvent;
        log.value += JSON.stringify([drag.type, drag.ctrlKey, drag.dataTransfer!.dropEffect, drag.dataTransfer!.getData('text/plain')]) + '\n';
        event.preventDefault();
      });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'review')!;
    expect(ref).toMatch(/^e\d+$/);
    const drag = () => send('drag', { page, selector: '#ticket', drop: { ref }, drag_modifiers: ['Control'] }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await receipt.textContent()).toBe('["dragstart",true,"copyMove"]\n["drop",true,"copy","NB-42"]\n["dragend","copy"]\n');
    await receipt.evaluate(element => { element.textContent = ''; });
    await fixture.page.locator('#ticket').evaluate(node => node.setAttribute('data-move-only', ''));
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await receipt.textContent()).toBe('["dragstart",true,"move"]\n["dragend","none"]\n');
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

  it.each([
    { placement: 'automatic opposite insets', extraInsets: '' },
    { placement: 'resolved opposite insets', extraInsets: ';left:212px;bottom:80px' },
  ])('ordinary: a positioned CSS scroll button gets a live ref and honors click veto and stale styles ($placement)', async ({ extraInsets }) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(insets => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller" aria-label="Dispatch bays">'
        + '<article>North</article><article>East</article><article>South</article></section></div>';
      const style = document.createElement('style');
      style.id = 'scroll-style';
      style.textContent = '#wrap{position:relative;width:320px}#scroller{display:flex;width:320px;height:120px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"→" / "Next item";position:absolute;top:8px;right:8px;width:100px;height:32px'
        + insets + '}';
      document.head.append(style);
    }, extraInsets);
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next item<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(outlinePage(htmlOf(opening)).shown.some(line => line.includes('Next item') && line.includes('(' + ref + ')'))).toBe(true);
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    const click = () => send('click', { page, ref }, ['clicked', BRIDGE_GENERATED_DOWNLOAD_KEY, BRIDGE_GENERATED_DOWNLOADS_KEY]);
    expect(await send('click', { page, selector: '#scroller', click_point: { x: 50, y: 24 } })).toMatchObject({ status: 'ok' });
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

  it.each([
    { overflow: 'auto', finishWith: 'click' },
    { overflow: 'hidden', finishWith: 'Enter' },
  ])('ordinary: an intrinsic scroll button supports pointer focus with overflow $overflow', async ({ overflow, finishWith }) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(overflow => {
      document.body.innerHTML = '<button id="before">Search inventory</button>'
        + '<div id="gallery"><section id="scroller"><article>North</article><article>West</article>'
        + '<article>East <button id="edit">Edit bay</button></article></section></div>'
        + '<button id="after">Details</button><output id="focus-log"></output>';
      document.getElementById('scroll-button-style')?.remove();
      const style = document.createElement('style');
      style.id = 'scroll-button-style';
      style.textContent = '#gallery{position:relative;width:500px;height:160px}#scroller{width:300px;height:90px;'
        + 'overflow-x:' + overflow + ';display:flex;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 300px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;left:330px;top:10px;display:block}';
      document.head.append(style);
      document.getElementById('before')!.focus({ preventScroll: true });
      const log = document.querySelector<HTMLOutputElement>('#focus-log')!;
      for (const id of ['before', 'scroller', 'edit', 'after']) {
        const node = document.getElementById(id)!;
        for (const type of ['focusin', 'focusout']) node.addEventListener(type, event => {
          if (event.target === node) log.value += type + ':' + id + ' ';
        });
      }
    }, overflow);
    const state = () => fixture.page.evaluate(() => ({
      scroll: document.getElementById('scroller')!.scrollLeft,
      focus: document.activeElement?.id || document.activeElement?.tagName,
      log: document.querySelector<HTMLOutputElement>('#focus-log')!.value,
    }));
    await setup();
    const box = (await fixture.page.locator('#gallery').boundingBox())!;
    const nativeClick = () => fixture.page.mouse.click(box.x + 346, box.y + 20);
    await nativeClick();
    await expect.poll(state).toMatchObject({ scroll: 300, focus: 'scroller' });
    const nativePartial = await state();
    if (finishWith === 'click') await nativeClick();
    else await fixture.page.keyboard.press(finishWith);
    await expect.poll(state).toMatchObject({ scroll: 600, focus: 'BODY' });
    const nativeEnd = await state();
    await fixture.page.keyboard.press('Tab');
    const nativeTab = await state();
    expect(nativeTab.focus).toBe('edit');

    await setup();
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page, ref });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(nativePartial);
    expect(await (finishWith === 'click' ? click() : send('press', { page, selector: ':focus', key: finishWith })))
      .toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(nativeEnd);
    expect(await fixture.page.locator('#scroller').getAttribute('tabindex')).toBeNull();
    expect(await send('press', { page, selector: 'body', key: 'Tab' })).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(nativeTab);
  }, 120_000);

  it.each([
    { mode: 'pointer', start: 300, tabIndex: 2, actions: [['click', 600]], next: 'before' },
    { mode: 'keyboard', start: 300, tabIndex: 2, actions: [['Tab', 300], ['Enter', 600]], next: 'scroller' },
    { mode: 'click followed by Enter', start: 0, tabIndex: 0, actions: [['click', 300], ['Enter', 600]], next: 'edit' },
  ] as const)('ordinary: a hidden disabled scroll button preserves Tab after $mode', async ({ start, tabIndex, actions, next }) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(({ start, tabIndex }) => {
      document.body.innerHTML = '<button id="before">Search inventory</button>'
        + '<div id="gallery"><section id="scroller" tabindex="' + tabIndex + '">'
        + '<article>North</article><article>West</article>'
        + '<article>East <button id="edit">Edit bay</button></article></section></div>'
        + '<button id="after">Details</button>';
      document.getElementById('hidden-scroll-button-style')?.remove();
      const style = document.createElement('style');
      style.id = 'hidden-scroll-button-style';
      style.textContent = '#gallery{position:relative;width:500px;height:160px}#scroller{width:300px;height:90px;'
        + 'overflow-x:auto;display:flex;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 300px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;left:330px;top:10px;display:block}'
        + '#scroller::scroll-button(inline-end):disabled{visibility:hidden}';
      document.head.append(style);
      document.getElementById('scroller')!.scrollLeft = start;
      document.getElementById('before')!.focus({ preventScroll: true });
    }, { start, tabIndex });
    const state = () => fixture.page.evaluate(() => ({
      scroll: document.getElementById('scroller')!.scrollLeft,
      focus: document.activeElement?.id || document.activeElement?.tagName,
    }));
    await setup();
    const box = (await fixture.page.locator('#gallery').boundingBox())!;
    for (const [action, scroll] of actions) {
      if (action === 'click') await fixture.page.mouse.click(box.x + 346, box.y + 20);
      else await fixture.page.keyboard.press(action);
      await expect.poll(state).toMatchObject({ scroll });
    }
    await expect.poll(state).toEqual({ scroll: 600, focus: 'BODY' });
    await fixture.page.keyboard.press('Tab');
    const native = await state();
    expect(native.focus).toBe(next);

    await setup();
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    for (const [action, scroll] of actions) {
      const result = action === 'click' ? await send('click', { page, ref })
        : await send('press', { page, selector: ':focus', key: action });
      expect(result).toMatchObject({ status: 'ok' });
      expect(await state()).toMatchObject({ scroll });
    }
    expect(await state()).toEqual({ scroll: 600, focus: 'BODY' });
    expect(await send('press', { page, selector: 'body', key: 'Tab' })).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(native);
    expect(await fixture.page.locator('#scroller').getAttribute('tabindex')).toBe(String(tabIndex));
  }, 120_000);

  it.each([
    { sizing: 'specified sizing', dimensions: 'width:108px;height:32px' },
    { sizing: 'intrinsic sizing', dimensions: '' },
  ])('ordinary: paired positioned scroll buttons keep separate pointer refs and reject ambiguous overlap ($sizing)', async ({ dimensions }) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(dimensions => {
      document.body.innerHTML = '<div id="rack"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section>'
        + '<div id="rack-cover" hidden></div></div>';
      const style = document.createElement('style');
      style.id = 'scroll-style';
      style.textContent = '#rack{width:300px;position:relative}#scroller{display:flex;width:300px;height:100px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 300px;scroll-snap-align:start;padding-top:50px}'
        + '#rack-cover{position:absolute;top:0;width:136px;height:45px;z-index:10}'
        + '#scroller::scroll-button(*){position:absolute;top:5px;' + dimensions + '}'
        + '#scroller::scroll-button(inline-start){content:"Previous rack";left:10px}'
        + '#scroller::scroll-button(inline-end){content:"Next rack";left:180px}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = 300;
    }, dimensions);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    await expect.poll(offset).toBe(300);
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const refs = (html: string) => ['Previous rack', 'Next rack'].map(name =>
      new RegExp('<button type="button" ref="(e\\d+)">' + name + '</button>').exec(html)?.[1]);
    const [previous, next] = refs(htmlOf(opening));
    expect(previous).toMatch(/^e\d+$/);
    expect(next).toMatch(/^e\d+$/);
    expect(previous).not.toBe(next);
    expect(refs(htmlOf(await inspect({ page })))).toEqual([previous, next]);
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(600);
    expect(await send('click', { page, selector: '#scroller', click_point: { x: 60, y: 20 } })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(300);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(0);

    const cover = (left: number | null) => fixture.page.locator('#rack-cover').evaluate((node: HTMLElement, left) => {
      node.hidden = left === null;
      node.style.left = left === null ? '' : left + 'px';
    }, left);
    await fixture.page.locator('#scroller').evaluate(node => { node.scrollLeft = 300; });
    await expect.poll(offset).toBe(300);
    await cover(0);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(300);
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(600);
    await fixture.page.locator('#scroller').evaluate(node => { node.scrollLeft = 300; });
    await expect.poll(offset).toBe(300);
    await cover(164);
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(300);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(0);
    await cover(null);

    await fixture.page.locator('#scroll-style').evaluate((node: HTMLStyleElement) => {
      const sheet = node.sheet!;
      (sheet.cssRules[sheet.cssRules.length - 1] as CSSStyleRule).style.left = '10px';
    });
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(0);
    await fixture.page.locator('#scroller').evaluate(node => { node.scrollLeft = 300; });
    await expect.poll(offset).toBe(300);
    expect(refs(htmlOf(await inspect({ page })))).toEqual([undefined, undefined]);
  }, 120_000);

  it.each(['content: none !important', 'display: none'])(
    'ordinary: scroll buttons retain the surviving ref after layout suppresses one direction (%s)',
    async suppression => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(suppression => {
        document.body.innerHTML = '<div id="rack"><section id="scroller">'
          + '<article>West</article><article>Central</article><article>East</article></section></div>';
        const style = document.createElement('style');
        style.textContent = '#rack{width:300px;position:relative}#scroller{display:flex;width:300px;height:100px;'
          + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
          + '#scroller.previous-only::scroll-button(inline-end){' + suppression + '}'
          + '#scroller.next-only::scroll-button(inline-start){' + suppression + '}'
          + '#scroller article{flex:0 0 300px;scroll-snap-align:start;padding-top:50px}'
          + '#scroller::scroll-button(*){display:block;position:absolute;top:5px;width:108px;height:32px}'
          + '#rack #scroller::scroll-button(inline-start){content:"Previous rack";left:10px}'
          + '#rack #scroller::scroll-button(inline-end){content:"Next rack";left:180px}';
        document.head.append(style);
        document.querySelector('#scroller')!.scrollLeft = 300;
      }, suppression);
      const scroller = fixture.page.locator('#scroller');
      const offset = () => scroller.evaluate(node => node.scrollLeft);
      await expect.poll(offset).toBe(300);
      const opening = await inspect({});
      const page = String(opening.outputs!.page);
      const refs = (html: string) => ['Previous rack', 'Next rack'].map(name =>
        new RegExp('<button[^>]*ref="(e\\d+)"[^>]*>' + name + '</button>').exec(html)?.[1]);
      const [previous, next] = refs(htmlOf(opening));
      expect(previous).toMatch(/^e\d+$/);
      expect(next).toMatch(/^e\d+$/);
      for (const { mode, removed, surviving, destination } of [
        { mode: 'previous-only', removed: next, surviving: previous, destination: 0 },
        { mode: 'next-only', removed: previous, surviving: next, destination: 600 },
      ]) {
        await scroller.evaluate((node, mode) => { node.setAttribute('class', mode); node.scrollLeft = 300; }, mode);
        await expect.poll(offset).toBe(300);
        expect(await send('click', { page, ref: removed })).toMatchObject({ status: 'error' });
        expect(await offset()).toBe(300);
        expect(await send('click', { page, ref: surviving })).toMatchObject({ status: 'ok' });
        await expect.poll(offset).toBe(destination);
        expect(refs(htmlOf(await inspect({ page })))).toEqual(mode === 'previous-only'
          ? [surviving, undefined] : [undefined, surviving]);
      }
    },
    120_000,
  );

  it('ordinary: scroll buttons keep the unchanged ref when a CSS rule renames its peer', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="rack"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '#rack{width:300px;position:relative}#scroller{display:flex;width:300px;height:100px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller.expanded::scroll-button(inline-end){content:"Advance rack"!important}'
        + '#scroller article{flex:0 0 300px;scroll-snap-align:start;padding-top:50px}'
        + '#scroller::scroll-button(*){position:absolute;top:5px;width:108px;height:32px}'
        + '#rack #scroller::scroll-button(inline-start){content:"Previous rack";left:10px}'
        + '#rack #scroller::scroll-button(inline-end){content:"Next rack";left:180px}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = 300;
    });
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    await expect.poll(offset).toBe(300);
    const initial = await inspect({});
    const page = String(initial.outputs!.page);
    const ref = (html: string, name: string) =>
      new RegExp('<button[^>]*ref="(e\\d+)"[^>]*>' + name + '</button>').exec(html)?.[1];
    const previous = ref(htmlOf(initial), 'Previous rack');
    const next = ref(htmlOf(initial), 'Next rack');
    expect(previous).toMatch(/^e\d+$/);
    expect(next).toMatch(/^e\d+$/);

    await scroller.evaluate(node => node.classList.add('expanded'));
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(300);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(0);
    const updated = htmlOf(await inspect({ page }));
    const advance = ref(updated, 'Advance rack');
    expect(advance).toMatch(/^e\d+$/);
    expect(advance).not.toBe(next);
    expect(ref(updated, 'Next rack')).toBeUndefined();
    expect(ref(updated, 'Previous rack')).toBe(previous);
    expect(await send('click', { page, ref: advance })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(300);
  }, 120_000);

  it('ordinary: image CSS scroll buttons use alternative names and keep directional refs', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.id = 'image-controls';
      style.textContent = '#wrap{width:320px;position:relative}#scroller{display:flex;width:320px;height:144px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(*){position:absolute;top:8px;width:100px;height:32px}'
        + '#scroller::scroll-button(inline-start){content:url("./drag-image.svg?previous") / "Previous bay";left:12px}'
        + '#scroller::scroll-button(inline-end){content:url("./drag-image.svg?next") / "Next /" " bay";left:194px}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = 320;
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const find = (html: string, name: string) =>
      new RegExp('<button type="button" ref="(e\\d+)">' + name + '</button>').exec(html)?.[1];
    const previous = find(htmlOf(opening), 'Previous bay');
    const next = find(htmlOf(opening), 'Next / bay');
    expect(previous).toMatch(/^e\d+$/);
    expect(next).toMatch(/^e\d+$/);
    expect(previous).not.toBe(next);
    const click = (ref: string | undefined) => send('click', { page, ref });
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await click(next)).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
    expect(await click(previous)).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);

    await fixture.page.locator('#image-controls').evaluate((style: HTMLStyleElement) => {
      const rules = style.sheet!.cssRules;
      (rules[rules.length - 1] as CSSStyleRule).style.content = 'url("./drag-image.svg?next") / "Estimated bay"';
    });
    expect(await click(next)).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(320);
    const renamed = find(htmlOf(await inspect({page})), 'Estimated bay');
    expect(renamed).toMatch(/^e\d+$/);
    expect(renamed).not.toBe(next);
  }, 120_000);

  it('ordinary: a scroll button counter name follows the live counter scope', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><div class="preceding"></div><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;counter-reset:bay 2}'
        + '.preceding::after{content:"";counter-increment:bay 3}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;'
        + 'scrollbar-width:none;scroll-marker-group:before}'
        + '#scroller::scroll-marker-group{position:absolute;top:45px;counter-increment:bay 1}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){position:absolute;top:8px;right:8px;width:100px;height:32px;'
        + 'content:url("./drag-image.svg") / "Bay " counter(bay, decimal-leading-zero)}';
      document.head.append(style);
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const find = (html: string, ordinal: string) =>
      new RegExp('<button type="button" ref="(e\\d+)">Bay ' + ordinal + '</button>').exec(html)?.[1];
    const ref = find(htmlOf(opening), '06');
    expect(ref).toMatch(/^e\d+$/);
    const wrapper = fixture.page.locator('#wrap');
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    await wrapper.evaluate(node => node.style.setProperty('counter-reset', 'bay 7'));
    expect(await send('click', { page, ref })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(0);

    const current = find(htmlOf(await inspect({ page })), '11');
    expect(current).toMatch(/^e\d+$/);
    expect(current).not.toBe(ref);
    expect(await send('click', { page, ref: current })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);

    await scroller.evaluate(node => node.style.setProperty('counter-increment', 'bay 1'));
    const changed = htmlOf(await inspect({ page }));
    expect(changed).not.toMatch(/<button[^>]*>Bay (11|12)<\/button>/);
  }, 120_000);

  it('ordinary: identical unnamed CSS scroll buttons use their physical directions', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div class="wrap"><section class="strip" id="scroller" dir="rtl">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>'
        + '<div class="wrap"><section class="strip" id="decorative">'
        + '<article>North</article><article>South</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '.wrap{width:320px;position:relative}.strip{display:flex;width:320px;height:144px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '.strip article{flex:0 0 320px;scroll-snap-align:start}'
        + '.strip::scroll-button(*){position:absolute;top:8px;width:100px;height:32px}'
        + '#scroller::scroll-button(inline-start){content:url("./drag-image.svg");right:12px}'
        + '#scroller::scroll-button(inline-end){content:url("./drag-image.svg");left:12px}'
        + '#decorative::scroll-button(inline-end){content:url("./drag-image.svg") / "";right:12px}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = -320;
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const html = htmlOf(opening);
    const left = /<button type="button" ref="(e\d+)">Scroll left<\/button>/.exec(html)?.[1];
    const right = /<button type="button" ref="(e\d+)">Scroll right<\/button>/.exec(html)?.[1];
    expect(left).toMatch(/^e\d+$/);
    expect(right).toMatch(/^e\d+$/);
    expect(left).not.toBe(right);
    expect(html.match(/<button type="button" ref=/g)).toHaveLength(2);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await send('click', { page, ref: left })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(-640);
    expect(await send('click', { page, ref: right })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(-320);
  }, 120_000);

  it('ordinary: an anchored CSS scroll button keeps its real hit area and refuses a later cover', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const authored = await fixture.page.evaluateHandle(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section></div><output></output>';
      const sheet = new CSSStyleSheet();
      sheet.replaceSync('#wrap{position:relative;width:320px}#scroller{display:flex;width:320px;height:120px;'
        + 'overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;anchor-name:--dispatch-bays}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;'
        + 'position-anchor:--dispatch-bays;position-area:bottom;top:8px;right:8px;width:100px;height:32px}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify({ x: clientX, y: clientY });
      });
      return [...document.adoptedStyleSheets];
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await fixture.page.evaluate(sheets => sheets.length === document.adoptedStyleSheets.length
      && sheets.every((sheet, index) => sheet === document.adoptedStyleSheets[index]), authored)).toBe(true);
    const scroller = fixture.page.locator('#scroller');
    const bounds = (await scroller.boundingBox())!;
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    const click = () => send('click', { page, ref }, ['clicked', BRIDGE_GENERATED_DOWNLOAD_KEY, BRIDGE_GENERATED_DOWNLOADS_KEY]);
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    const point = JSON.parse((await fixture.page.locator('output').textContent())!) as { x: number; y: number };
    expect(point.y).toBeGreaterThan(bounds.y + bounds.height);

    await fixture.page.evaluate(({ x, y }) => {
      const cover = document.createElement('button');
      cover.textContent = 'Cover';
      cover.style.cssText = `position:fixed;z-index:10;left:${x - 18}px;top:${y - 18}px;width:36px;height:36px`;
      document.body.append(cover);
    }, point);
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(320);
  }, 120_000);

  it('ordinary: a positioned scroll button keeps its ref inside size and style containment', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;height:144px;contain:inline-size style}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;top:8px;right:8px;width:100px;height:32px}';
      document.head.append(style);
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page, ref });
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);

    await fixture.page.locator('#wrap').evaluate(node => node.style.contain = 'layout');
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
  }, 120_000);

  it.each([
    { owner: 'viewport', scope: '' },
    { owner: 'local anchor scope', scope: 'anchor-scope:all;' },
  ])('ordinary: a fixed scroll button inside scrolled paint containment uses its live hit area ($owner)', async ({ scope }) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(anchorScope => {
      document.body.innerHTML = '<div id="wrap"><div style="width:510px;height:64px"></div><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section>'
        + '<div style="height:250px"></div></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px;min-height:1400px}'
        + '#wrap{contain:paint;overflow:auto;scrollbar-width:none;width:370px;height:160px;'
        + 'padding:19px;border:6px solid;margin-top:315px;' + anchorScope + '}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:24px;top:53px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#wrap')!.scrollTo(46, 37);
      window.scrollTo(0, 239);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    }, scope);
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page, ref });
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('[302,114]');
    expect(await fixture.page.locator('#wrap').evaluate(node => [node.scrollLeft, node.scrollTop, window.scrollY]))
      .toEqual([46, 37, 239]);

    await fixture.page.evaluate(() => {
      const cover = document.createElement('button');
      cover.textContent = 'Cover';
      cover.style.cssText = 'position:fixed;z-index:10;left:284px;top:96px;width:36px;height:36px';
      document.body.append(cover);
    });
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(320);
  }, 120_000);

  it('ordinary: a transformed scroll button in a local anchor scope clicks at its projected position', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="outer"><div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px;min-height:1400px}'
        + '#outer{transform:scale(.92,1.15);transform-origin:0 0}'
        + '#wrap{position:relative;width:320px;height:210px;anchor-scope:all;'
        + 'transform:rotate(18deg) translate(26px,19px);transform-origin:20% 10%}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('[256,135]');
  }, 120_000);

  it('ordinary: rotated scroll buttons resolve one rendered hit inside shared bounds', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px}#wrap{position:relative;width:320px;height:210px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;pointer-events:none}'
        + '#scroller::scroll-button(*){position:absolute;left:112px;width:100px;height:32px;transform:rotate(45deg)}'
        + '#scroller::scroll-button(inline-start){content:"Previous bay";top:29px}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";top:var(--next-top,89px)}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = 320;
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const findButton = (label: string) =>
      new RegExp('<button type="button" ref="(e\\d+)">' + label + '</button>').exec(htmlOf(opening))?.[1];
    const previous = findButton('Previous bay');
    const next = findButton('Next bay');
    expect(previous).toMatch(/^e\d+$/);
    expect(next).toMatch(/^e\d+$/);
    expect(previous).not.toBe(next);
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    const at = (x: number, y: number) => send('click', { page, selector: '#scroller', click_point: { x, y } });

    expect(await at(118, 65)).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(320);
    expect(await at(138, 62)).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);

    await scroller.evaluate((node: HTMLElement) => node.style.setProperty('--next-top', '53px'));
    expect(await at(138, 26)).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(320);
  }, 120_000);

  it('ordinary: a fixed scroll button follows a will-change containing block switch', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px}#wrap{position:relative;width:320px;height:210px;margin-left:29px;will-change:opacity}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page, ref });
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    const point = () => fixture.page.locator('output').textContent();
    const viewportPoint = await fixture.page.evaluate(() => JSON.stringify([innerWidth - 58, 24]));
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    expect(await point()).toBe(viewportPoint);

    await fixture.page.locator('#wrap').evaluate(node => node.style.willChange = 'transform');
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
    expect(await point()).toBe('[299,32]');
  }, 120_000);

  it('ordinary: a scoped zoomed scroll button uses the effective zoom of its probe and containing block', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="outer"><div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px;min-height:1400px}'
        + '#outer{filter:blur(1px);zoom:1.2;width:410px;margin:24px 0 0 38px;padding:13px;border:4px solid}'
        + '#wrap{position:relative;width:320px;height:210px;anchor-scope:all;zoom:.75;margin-left:56px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('[528,54]');
  }, 120_000);

  it('ordinary: a scroll button in visible auto content becomes stale when its contents are hidden', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div><output></output>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;height:210px;content-visibility:auto}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', () => {
        const output = document.querySelector('output')!;
        output.value = String(Number(output.value) + 1);
      });
    });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node =>
      node.checkVisibility({ contentVisibilityAuto: true }))).toBe(true);
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page, ref });
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);

    await fixture.page.locator('#wrap').evaluate(node => node.style.contentVisibility = 'hidden');
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await fixture.page.locator('output').textContent()).toBe('1');
  }, 120_000);

  it('ordinary: a scroll button in a scoped curved motion path clicks at its rendered position', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px;min-height:1400px}#wrap{position:relative;width:320px;height:210px;anchor-scope:all;'
        + 'offset-path:path("M 42 80 C 110 15 180 26 220 110");offset-distance:calc(40% + 9px);'
        + 'offset-anchor:0 0;offset-rotate:auto 12deg}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('[387,121]');
  }, 120_000);

  it.each([
    ['percentage', '/relative-motion-path'],
    ['inset with pixel lengths', '/inset-motion-path'],
    ['reference box', '/box-motion-path'],
    ['farthest-side circle', '/farthest-side-motion-path'],
  ])('ordinary: inspecting scroll buttons preserves the %s motion path', async (_name, route) => {
    const { inspect, fixture } = await open('ordinary', route);
    await fixture.page.bringToFront();
    const position = () => fixture.page.locator('#wrap').evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
    const frame = () => fixture.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await frame();
    await position();
    await frame();
    const before = await position();

    expect(await inspect({})).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual(before);
  }, 120_000);

  it.each([
    ['a live ellipse', '/ellipse-motion-path'],
    ['a scoped perspective transform', '/scoped-perspective'],
    ['the automatic rotation at a box path origin', '/box-motion-start'],
    ['its own rounded box path origin', '/button-motion-start'],
  ])('ordinary: a scroll button follows %s without moving the wrapper', async (_name, route) => {
    const { inspect, send, fixture } = await open('ordinary', route);
    await fixture.page.bringToFront();
    const wrapper = fixture.page.locator('#wrap');
    const before = await wrapper.boundingBox();
    const opening = await inspect({});
    expect(await wrapper.boundingBox()).toEqual(before);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
    expect(await wrapper.boundingBox()).toEqual(before);
  }, 120_000);

  it.each([
    ['perspective supplied by its parent', 'perspective:600px;perspective-origin:35% 40%', 'transform:rotateY(32deg)', ''],
    ['a small clip in perspective', '', 'transform:perspective(650px) rotateY(24deg)', 'clip-path:circle(2px at 19px 13px)'],
    ['a nonzero box path distance', '', 'transform:translate(0)',
      'offset-path:border-box;offset-distance:125px;offset-anchor:0 0;offset-rotate:auto'],
    ['its own transform inside a live motion path', '',
      'offset-path:circle(closest-side at 100px 77px);offset-position:0 0;offset-distance:24%;offset-anchor:0 0;offset-rotate:10deg',
      'transform:translate(-30px,12px) rotate(-15deg)'],
  ])('ordinary: a scroll button resolves %s without moving the wrapper', async (_name, outer, wrap, pseudo) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(({ outer, wrap, pseudo }) => {
      document.body.innerHTML = '<div id="outer"><div id="wrap"><section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section></div></div>';
      const style = document.createElement('style');
      style.textContent = '#outer{position:relative;top:120px;left:100px;width:490px;height:300px;' + outer + '}'
        + '#wrap{position:relative;width:320px;height:210px;anchor-scope:all;' + wrap + '}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;right:8px;top:8px;width:100px;height:32px;'
        + pseudo + '}';
      document.head.append(style);
    }, { outer, wrap, pseudo });
    const wrapper = fixture.page.locator('#wrap');
    const before = await wrapper.boundingBox();
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await wrapper.boundingBox()).toEqual(before);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
    expect(await wrapper.boundingBox()).toEqual(before);
  }, 120_000);

  it.each([false, true])('ordinary: paired scroll buttons keep their directions in a motion path with mixed sizes %s', async mixedSizes => {
    const { inspect, send, fixture } = await open('ordinary', '/paired-motion-path');
    const scroller = fixture.page.locator('#scroller'), wrapper = fixture.page.locator('#wrap');
    await scroller.evaluate(node => { node.scrollLeft = 320; });
    if (mixedSizes) {
      await fixture.page.evaluate(() => {
        const rule = document.createElement('style');
        rule.textContent = '#scroller::scroll-button(inline-start){width:64px!important;height:27px!important}';
        document.head.append(rule);
      });
    }
    await expect.poll(() => scroller.evaluate(node => node.scrollLeft)).toBe(320);
    const before = await wrapper.boundingBox();
    const opening = await inspect({});
    const html = htmlOf(opening), page = opening.outputs!.page;
    const next = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(html)?.[1];
    const previous = /<button type="button" ref="(e\d+)">Previous bay<\/button>/.exec(html)?.[1];
    expect(next).toMatch(/^e\d+$/);
    expect(previous).toMatch(/^e\d+$/);
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'ok' });
    await expect.poll(() => scroller.evaluate(node => node.scrollLeft)).toBe(640);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(() => scroller.evaluate(node => node.scrollLeft)).toBe(320);
    expect(await wrapper.boundingBox()).toEqual(before);
  }, 120_000);

  it('ordinary: a scroll button uses the narrow opening between two overlays', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section>'
        + '<div id="left-overlay"></div><div id="right-overlay"></div></div>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;height:210px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;top:8px;right:8px;width:100px;height:32px}'
        + '#left-overlay,#right-overlay{position:absolute;top:8px;height:32px;z-index:10}'
        + '#left-overlay{left:212px;width:46px}#right-overlay{left:262px;width:50px}';
      document.head.append(style);
    });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
  }, 120_000);

  it('ordinary: partially covered scroll buttons use the observed edge until its ref is refreshed', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section>'
        + '<button id="cover">Overlay</button></div><output></output>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;height:210px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;top:8px;right:8px;width:100px;height:32px}'
        + '#cover{position:absolute;z-index:10;top:8px;right:37px;width:42px;height:32px;box-sizing:border-box}';
      document.head.append(style);
      document.querySelector('#cover')!.addEventListener('click', () => { document.querySelector('output')!.value = 'cover'; });
    });
    const openPage = await inspect({});
    const page = String(openPage.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(openPage))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    await fixture.page.locator('#cover').evaluate(node => {
      (node as HTMLElement).style.cssText = 'right:auto;left:212px;width:44px';
    });
    expect(await send('click', { page, ref })).toMatchObject({ status: 'error' });
    expect(await offset()).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('');
    const refreshed = await inspect({});
    const newRef = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(refreshed))?.[1];
    expect(newRef).toMatch(/^e\d+$/);
    expect(await send('click', { page: refreshed.outputs!.page, ref: newRef })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
  }, 120_000);

  it('ordinary: paired scroll buttons keep both refs with different narrow clips', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '#wrap{position:relative;width:320px;height:210px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(*){position:absolute;top:8px;width:100px;height:32px}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";right:8px;clip-path:circle(2px at 19px 13px)}'
        + '#scroller::scroll-button(inline-start){content:"Previous bay";left:8px}'
        + '#scroller::scroll-button(inline-start){clip-path:ellipse(45px 15px at center)}';
      document.head.append(style);
      document.querySelector('#scroller')!.scrollLeft = 320;
    });
    const openPage = await inspect({});
    const page = String(openPage.outputs!.page);
    const html = htmlOf(openPage);
    const next = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(html)?.[1];
    const previous = /<button type="button" ref="(e\d+)">Previous bay<\/button>/.exec(html)?.[1];
    expect(next).toMatch(/^e\d+$/);
    expect(previous).toMatch(/^e\d+$/);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await send('click', { page, ref: next })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
    expect(await send('click', { page, ref: previous })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
  }, 120_000);

  it('ordinary: a clipped scroll button accepts its visible edge by ref and by point', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div><output></output>';
      const style = document.createElement('style');
      style.textContent = 'body{margin:8px}#wrap{position:relative;width:320px;height:210px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;pointer-events:none}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;right:8px;top:8px;width:100px;height:32px;'
        + 'clip-path:circle(12px at 18px 16px)}';
      document.head.append(style);
      document.querySelector('#scroller')!.addEventListener('click', event => {
        const { clientX, clientY } = event as MouseEvent;
        document.querySelector('output')!.value = JSON.stringify([clientX, clientY]);
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    const at = (x: number) => send('click', { page, selector: '#scroller', click_point: { x, y: 24 } });

    expect(await at(262)).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(0);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(320);
    expect(await fixture.page.locator('output').textContent()).toBe('[245,32]');

    expect(await at(230)).toMatchObject({ status: 'ok' });
    await expect.poll(offset).toBe(640);
    expect(await fixture.page.locator('output').textContent()).toBe('[238,32]');
  }, 120_000);

  it.each([
    ['small CSS circle', 'clip-path:circle(2px at 19px 13px)', ''],
    ['narrow CSS inset', 'clip-path:inset(5px 77px 24px 11px)', ''],
    ['local SVG clip', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="button-clip" clipPathUnits="objectBoundingBox">'
      + '<ellipse cx=".19" cy=".40625" rx=".02" ry=".0625"/></clipPath></defs></svg>'],
    ['small CSS polygon', 'clip-path:polygon(18px 11px,21px 11px,21px 15px,18px 15px)', ''],
    ['rounded CSS polygon with a square fallback',
      'clip-path:polygon(18px 11px,21px 11px,21px 15px,18px 15px);'
      + 'clip-path:polygon(round 1px,18px 11px,21px 11px,21px 15px,18px 15px)', ''],
    ['small CSS path', 'clip-path:path("M 18 11 L 21 11 L 21 15 L 18 15 Z")', ''],
    ['content-box clip', 'box-sizing:border-box;border:4px solid;padding:3px;clip-path:circle(2px at 12px 6px) content-box', ''],
    ['transformed SVG clip', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="button-clip" clipPathUnits="objectBoundingBox">'
      + '<ellipse cx=".62" cy=".65" rx=".02" ry=".0625" transform="translate(-.43 -.24375)"/></clipPath></defs></svg>'],
    ['viewport-scaled SVG clip', 'clip-path:url(#button-clip)',
      '<svg width="180" height="120" viewBox="0 0 90 60" style="position:absolute;pointer-events:none"><defs>'
      + '<clipPath id="button-clip" clipPathUnits="objectBoundingBox" transform="translate(.1 .2)">'
      + '<ellipse cx=".31" cy=".42" rx=".03" ry=".02"'
      + ' style="transform:translate(.08px,.04px) rotate(25deg);transform-origin:0 0"/></clipPath></defs></svg>'],
    ['clip on an ancestor', '', '', 'clip-path:inset(20px 105px 184px 196px)'],
    ['CSS shape clip', 'clip-path:shape(from 18px 11px,line to 21px 11px,line to 21px 15px,line to 18px 15px,close)', ''],
    ['margin-box clip', 'box-sizing:border-box;margin:5px 3px 0 6px;clip-path:circle(2px at 25px 18px) margin-box', ''],
    ['path with a hole', 'clip-path:path(evenodd,"M 13 6 h12 v20 h-12 Z M 14 7 h10 v18 h-10 Z")', ''],
    ['SVG path with a hole', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="button-clip" clipPathUnits="objectBoundingBox">'
      + '<path clip-rule="evenodd" transform="translate(.1 .125)" '
      + 'd="M .03 .0625 H .15 V .6875 H .03 Z M .04 .09375 H .14 V .65625 H .04 Z"/>'
      + '</clipPath></defs></svg>'],
    ['SVG use of a path with a hole', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<path id="ring" d="M 11 5 H 23 V 25 H 11 Z M 12 6 H 22 V 24 H 12 Z"/>'
      + '<clipPath id="button-clip"><use href="#ring" x="2" y="1" clip-rule="evenodd"/></clipPath></defs></svg>'],
    ['an SVG clip with a nested reference', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="aperture" clipPathUnits="objectBoundingBox"><ellipse cx=".2" cy=".4" rx=".02" ry=".06"/></clipPath>'
      + '<clipPath id="button-clip" clip-path="url(#aperture)"><rect x="10" y="5" width="60" height="24"/></clipPath></defs></svg>'],
    ['a shape on an SVG path with a local fill box', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="button-clip">'
      + '<path transform="translate(1 1)" d="M 10 3 H 80 V 30 H 10 Z" '
      + 'style="clip-path:circle(1.5px at 9px 9px) fill-box"/></clipPath></defs></svg>'],
    ['a percentage shape on a normalized SVG clip child', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="button-clip" clipPathUnits="objectBoundingBox">'
      + '<rect width=".8" height=".8" style="clip-path:ellipse(2% 7% at 23% 47%) fill-box"/></clipPath></defs></svg>'],
    ['a basic shape on an SVG clip resource', 'clip-path:url(#button-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="button-clip" style="clip-path:circle(2px at 19px 13px)">'
      + '<rect width="100" height="32"/></clipPath></defs></svg>'],
    ['visible edge inside ancestor overflow', '', '', '', 'position:relative;width:240px;height:144px;overflow:hidden'],
    ['a narrow corner inside ancestor overflow', '', '', '', 'position:relative;width:216px;height:12px;overflow:hidden'],
    ['an overflow clip margin', '', '', '', 'position:relative;width:214px;height:144px;overflow:clip;overflow-clip-margin:3px'],
    ['a rotated overflow edge', '', '', '',
      'position:relative;width:216px;height:144px;overflow:hidden;transform:translate(80px,10px) rotate(17deg);transform-origin:0 0'],
    ['stack of ancestor clips', '', '', 'clip-path:inset(19px 76px 185px 227px)',
      'position:relative;width:320px;height:210px;clip-path:inset(19px 91px 185px 211px)'],
    ['partly offscreen wrapper', '', '', '', 'position:relative;width:320px;height:210px;top:-40px'],
  ])('ordinary: a scroll button visible through %s can be clicked by ref', async (_name, buttonCss, svg, wrapperCss = '', outerCss = '') => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(({ buttonCss, svg, wrapperCss, outerCss }) => {
      const wrapped = '<div id="wrap">' + svg + '<section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section></div>';
      document.body.innerHTML = outerCss ? '<div id="outer">' + wrapped + '</div>' : wrapped;
      const style = document.createElement('style');
      style.textContent = '#outer{' + outerCss + '}#wrap{position:relative;width:320px;height:210px;' + wrapperCss + '}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:absolute;top:8px;right:8px;'
        + 'width:100px;height:32px;' + buttonCss + '}';
      document.head.append(style);
    }, { buttonCss, svg, wrapperCss, outerCss });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
  }, 120_000);

  it.each([
    ['a sharp path corner', 'offset-path:path("M 60 60 L 160 60 L 160 155");offset-distance:100px', '', ''],
    ['a local SVG path', 'offset-path:url(#bay-rail);offset-distance:40%', '',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<path id="bay-rail" d="M 42 80 C 110 15 180 26 220 110"/></defs></svg>'],
    ['a circular path', 'offset-path:circle(60px at 100px 77px);offset-position:0 0;offset-distance:24%',
      'position:relative;left:320px;width:490px;height:300px', ''],
    ['a polygon path', 'offset-path:polygon(42px 80px,120px 50px,180px 75px,222px 116px);offset-position:0 0;offset-distance:19%',
      'position:relative;top:120px;width:490px;height:300px', ''],
    ['a CSS shape path', 'offset-path:shape(from 42px 80px,line to 120px 50px,line to 180px 75px,line to 222px 116px,close);'
      + 'offset-position:0 0;offset-distance:19%', 'position:relative;top:120px;width:490px;height:300px', ''],
    ['a partly visible polygon path', 'offset-path:polygon(42px 80px,120px 50px,180px 75px,222px 116px);'
      + 'offset-position:0 0;offset-distance:19%', '', ''],
  ])('ordinary: a scoped scroll button follows auto rotation on %s', async (_name, path, outer, svg) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(({ path, outer, svg }) => {
      document.body.innerHTML = '<div id="outer"><div id="wrap">' + svg + '<section id="scroller">'
        + '<article>North</article><article>East</article><article>South</article></section></div></div>';
      const style = document.createElement('style');
      style.textContent = 'body{min-height:1400px}#outer{' + outer + '}'
        + '#wrap{position:relative;width:320px;height:210px;offset-anchor:0 0;offset-rotate:auto;anchor-scope:all;' + path + '}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start;padding-top:54px;box-sizing:border-box}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:fixed;top:8px;right:8px;width:100px;height:32px}';
      document.head.append(style);
    }, { path, outer, svg });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft)).toBe(320);
  }, 120_000);

  it('ordinary: a sticky in-flow scroll button keeps the viewport in place when clicked', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="wrap"><section id="scroller">'
        + '<article>West</article><article>Central</article><article>East</article></section></div>';
      const style = document.createElement('style');
      style.textContent = '#wrap{margin-top:480px;min-height:1100px;width:320px}'
        + '#scroller{display:flex;width:320px;height:144px;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none}'
        + '#scroller article{flex:0 0 320px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next bay";position:sticky;top:0;width:100px;height:32px}';
      document.head.append(style);
      window.scrollTo(0, 695);
    });
    const scroller = fixture.page.locator('#scroller');
    expect(await scroller.evaluate(node => node.getBoundingClientRect().bottom)).toBeLessThan(0);
    expect(await fixture.page.evaluate(() => window.scrollY)).toBe(695);
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Next bay<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = await send('click', { page, ref }, ['clicked', BRIDGE_GENERATED_DOWNLOAD_KEY, BRIDGE_GENERATED_DOWNLOADS_KEY]);
    expect(click).toMatchObject({ status: 'ok' });
    await expect.poll(() => scroller.evaluate(node => node.scrollLeft)).toBe(320);
    expect(await fixture.page.evaluate(() => window.scrollY)).toBe(695);
  }, 120_000);

  it('ordinary: Tab reaches a CSS scroll button before its scroller links and Enter respects a veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="before">Review docks</button><section id="scroller">'
        + '<article><a href="#west" id="west">West dock</a></article><article>East dock</article></section>';
      const style = document.createElement('style');
      style.textContent = '#scroller{display:flex;width:300px;overflow-x:auto;scroll-snap-type:x mandatory}'
        + '#scroller>article{flex:0 0 300px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-end){content:"Next dock"}';
      document.head.append(style);
      document.querySelector<HTMLElement>('#before')!.focus();
      document.querySelector('#scroller')!.addEventListener('keydown', event => {
        if ((event as KeyboardEvent).key === 'Enter') event.preventDefault();
      }, { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: ':focus', key });
    const focus = () => fixture.page.evaluate(() => document.activeElement?.id);
    const scroller = fixture.page.locator('#scroller');
    const offset = () => scroller.evaluate(node => node.scrollLeft);
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await focus()).toBe('scroller');
    expect(await press('Enter')).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(0);
    expect(await press('Enter')).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(300);
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await focus()).toBe('west');
    expect(await scroller.getAttribute('tabindex')).toBeNull();
  }, 120_000);

  it('ordinary: a disabled scroll button releases focus and the next Tab reaches the other button in RTL', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="before">Review bays</button><section id="scroller" dir="rtl">'
        + '<article>Start</article><article>Center</article><article>End</article></section><button id="after">Continue</button>';
      const style = document.createElement('style');
      style.textContent = '#scroller{display:flex;width:300px;overflow-x:auto;scroll-snap-type:x mandatory}'
        + '#scroller>article{flex:0 0 300px;scroll-snap-align:start}'
        + '#scroller::scroll-button(inline-start){content:"Earlier bay"}'
        + '#scroller::scroll-button(inline-end){content:"Later bay"}';
      document.head.append(style);
      document.querySelector<HTMLElement>('#scroller')!.scrollLeft = -300;
      document.querySelector<HTMLElement>('#before')!.focus({ preventScroll: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: ':focus', key });
    const focus = () => fixture.page.evaluate(() => document.activeElement?.id);
    const offset = () => fixture.page.locator('#scroller').evaluate(node => node.scrollLeft);
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await focus()).toBe('scroller');
    expect(await press('Enter')).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(0);
    expect(await focus()).toBe('');
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await focus()).toBe('scroller');
    expect(await press('Space')).toMatchObject({ status: 'ok' });
    expect(await offset()).toBe(-300);
  }, 120_000);

  it('ordinary: a modal backdrop respects cancel and dismisses only the topmost opted-in dialog', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main style="min-height:100vh"><button id="behind">Behind</button></main>'
        + '<dialog id="outer" closedby="any">Outer preview</dialog>'
        + '<dialog id="preview" closedby="any"><label>Draft <input value="DK-219" autofocus></label></dialog>';
      const outer = document.querySelector<HTMLDialogElement>('#outer')!;
      const preview = document.querySelector<HTMLDialogElement>('#preview')!;
      outer.showModal();
      preview.showModal();
      preview.addEventListener('cancel', event => event.preventDefault(), { once: true });
      preview.addEventListener('cancel', () => { preview.dataset.cancel = String(Number(preview.dataset.cancel ?? '0') + 1); });
      document.querySelector('#behind')!.addEventListener('click', () => { document.body.dataset.behindClicked = 'true'; });
    });
    const page = String((await inspect({})).outputs!.page);
    const click = async () => {
      const result = await send('click', { page, selector: 'html', click_point: { x: 20, y: 20 } });
      expect(result.status, JSON.stringify(result.error)).toBe('ok');
    };
    const preview = fixture.page.locator('#preview');
    const modalOpen = () => preview.evaluate((node: HTMLDialogElement) => node.open);
    await click();
    expect(await modalOpen()).toBe(true);
    expect(await preview.getAttribute('data-cancel')).toBe('1');
    await preview.evaluate(node => node.setAttribute('closedby', 'closerequest'));
    await click();
    expect(await modalOpen()).toBe(true);
    expect(await preview.getAttribute('data-cancel')).toBe('1');
    await preview.evaluate(node => node.setAttribute('closedby', 'any'));
    await click();
    expect(await modalOpen()).toBe(false);
    expect(await preview.getAttribute('data-cancel')).toBe('2');
    expect(await preview.locator('input').inputValue()).toBe('DK-219');
    expect(await fixture.page.locator('#outer').evaluate((node: HTMLDialogElement) => node.open)).toBe(true);
    expect(await fixture.page.locator('body').getAttribute('data-behind-clicked')).toBeNull();
  }, 120_000);

  it('ordinary: an observed CSS scroll marker jumps to its item after a live unvetoed click', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="pane"><div id="gallery"><div id="bays">'
        + '<article data-bay="North">North bay</article><article data-bay="West">West bay</article>'
        + '<article id="east" data-bay="East">East bay</article></div></div><p style="height:400px">Outside gallery</p></div>';
      const style = document.createElement('style');
      style.id = 'markers';
      style.textContent = '#pane{height:190px;overflow:auto}#gallery{position:relative;width:300px;height:140px}'
        + '#bays{display:flex;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after;width:300px;height:96px}'
        + '#bays>article{flex:0 0 300px;scroll-snap-align:start}'
        + '#bays::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#bays>article::scroll-marker{content:attr(data-bay);display:block;width:72px;height:24px}'
        + '#bays>#east::scroll-marker{content:url("./drag-image.svg") / attr(data-bay)}';
      document.head.append(style);
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<button type="button" ref="(e\d+)">Scroll to East<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const east = fixture.page.locator('#east');
    const position = () => east.evaluate(node => [node.parentElement!.scrollLeft, document.querySelector('#pane')!.scrollTop]);
    const click = () => send('click', { page, ref });
    const description = await send('describe', { page, ref });
    expect(description, JSON.stringify(description.error)).toMatchObject({
      status: 'ok', outputs: { label: 'Scroll to East', role: 'button' },
    });
    await east.evaluate(node => node.addEventListener('click', event => event.preventDefault(), { once: true }));
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual([0, 0]);
    const arrow = (key: string) => send('press', { page, selector: ':focus', key });
    expect(await arrow('ArrowRight')).toMatchObject({ status: 'ok' });
    await expect.poll(position).toEqual([300, 0]);

    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(position).toEqual([600, 0]);
    await east.evaluate(node => node.addEventListener('keydown', event => event.preventDefault(), { once: true }));
    expect(await arrow('ArrowRight')).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual([600, 0]);
    expect(await arrow('ArrowRight')).toMatchObject({ status: 'ok' });
    await expect.poll(position).toEqual([0, 0]);
    expect(await arrow('ArrowLeft')).toMatchObject({ status: 'ok' });
    await expect.poll(position).toEqual([600, 0]);
    await fixture.page.evaluate(() => {
      const gallery = document.querySelector('#gallery')!;
      const start = document.createElement('button');
      start.id = 'marker-start';
      start.textContent = 'Before carousel';
      gallery.before(start);
      document.querySelector('#bays')!.setAttribute('tabindex', '-1');
      start.focus({ preventScroll: true });
      document.querySelector('#east')!.addEventListener('keydown', event => event.preventDefault(), { once: true });
    });
    const opened = await inspect({});
    const press = (selector: string, key: string) => send('press', { page: opened.outputs!.page, selector, key });
    expect(await press('#marker-start', 'Tab')).toMatchObject({ status: 'ok' });
    expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe('bays');
    expect(await press(':focus', 'ArrowLeft')).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual([600, 0]);
    expect(await press(':focus', 'ArrowLeft')).toMatchObject({ status: 'ok' });
    await expect.poll(position).toEqual([300, 0]);
    await fixture.page.locator('#markers').evaluate(node => node.remove());
    expect(await click()).toMatchObject({ status: 'error' });
  }, 120_000);

  it('ordinary: small CSS scroll markers outside the scroller wrapper use their rendered hit area', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>'
        + '#wrapper{width:300px;height:115px}#slides{display:flex;width:300px;height:90px;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:39px;position:fixed;top:165px;left:423px}'
        + '#slides article::scroll-marker{content:attr(data-name);width:4px;height:4px;font-size:0}'
        + '</style><div id="wrapper"><section id="slides">'
        + '<article data-name="First">First slide</article><article data-name="Second">Second slide</article>'
        + '<article data-name="Third">Third slide</article></section></div>';
    });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to Third<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, scrollX, scrollY])).toEqual([600, 0, 0]);
  }, 120_000);

  it.each([
    ['while unobstructed', false],
    ['through a cover opening', true],
  ])('ordinary: clicking a decorated link’s CSS scroll marker %s preserves the link destination', async (_name, clipped) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(clipped => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:300px;height:150px}'
        + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides>*{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides>*::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
        + '#next::before{content:"Open ";display:inline-block}'
        + '</style><div id="wrapper"><section id="slides"><article data-name="First">First slide</article>'
        + '<a id="next" data-name="Second" href="#elsewhere">Second slide link</a></section></div>'
        + '<p id="elsewhere">Link destination</p>';
      if (clipped) {
        const cover = document.createElement('button');
        cover.id = 'cover';
        cover.textContent = 'Cover';
        cover.style.cssText = 'position:absolute;z-index:1;top:100px;left:80px;width:72px;height:24px;'
          + 'clip-path:path(evenodd,"M 0 0 H 72 V 24 H 0 Z M 57 5 H 61 V 9 H 57 Z")';
        document.querySelector('#wrapper')!.append(cover);
      }
      const link = document.querySelector('#next')!;
      link.addEventListener('click', event => event.preventDefault(), { once: true });
      link.addEventListener('click', event => event.stopImmediatePropagation());
      const authored = new CSSStyleSheet();
      authored.replaceSync('#next::scroll-marker{background:rgb(1, 2, 3)}');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, authored];
    }, clipped);
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to Second<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page: opening.outputs!.page, ref });
    const position = () => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, location.hash]);
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual([0, '']);
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await position()).toEqual([300, '']);
    expect(await fixture.page.locator('#next').evaluate(node => [
      document.adoptedStyleSheets.length, getComputedStyle(node, '::scroll-marker').backgroundColor,
    ])).toEqual([1, 'rgb(1, 2, 3)']);
    await fixture.page.evaluate(() => {
      const cover = document.querySelector<HTMLButtonElement>('#cover') ?? document.createElement('button');
      cover.textContent = 'Cover';
      cover.style.cssText = 'position:absolute;z-index:1;top:100px;left:80px;width:72px;height:24px';
      document.querySelector('#wrapper')!.append(cover);
    });
    expect(await click()).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    expect(await position()).toEqual([300, '']);
    const covered = await inspect({});
    expect(htmlOf(covered)).not.toContain('Scroll to Second</button>');
  }, 120_000);

  it.each([
    ['with the middle marker exposed', false],
    ['with the middle marker covered', true],
  ])('ordinary: CSS scroll markers for columns keep distinct refs and arrow navigation %s', async (_name, covered) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async covered => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:300px;height:150px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{height:90px;break-after:column}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + '</style><button id="before">Before</button><div id="wrapper"><section id="slides" tabindex="-1">'
        + '<article>First column</article><article>Second column</article><article>Third column</article></section></div>';
      if (covered) {
        const cover = document.createElement('button');
        cover.textContent = 'Overlay';
        cover.style.cssText = 'position:absolute;top:100px;left:80px;width:72px;height:24px;z-index:1';
        document.querySelector('#wrapper')!.append(cover);
      }
      // Chrome selects the initial column marker on a rendering update.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, covered);
    const opening = await inspect({});
    const html = htmlOf(opening);
    const first = /<button type="button" ref="(e\d+)">Scroll to column 1<\/button>/.exec(html)?.[1];
    const third = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(html)?.[1];
    expect(first).toMatch(/^e\d+$/);
    expect(third).toMatch(/^e\d+$/);
    expect(third).not.toBe(first);
    expect(html.includes('Scroll to column 2</button>')).toBe(!covered);
    const page = opening.outputs!.page;
    const position = () => fixture.page.locator('#slides').evaluate(node => node.scrollLeft);
    expect(await send('click', { page, ref: third })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
    await fixture.page.locator('#before').focus();
    expect(await send('press', { page, selector: '#before', key: 'Tab' })).toMatchObject({ status: 'ok' });
    expect(await send('press', { page, selector: ':focus', key: 'ArrowLeft' })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(300);
    expect(await send('press', { page, selector: ':focus', key: 'ArrowRight' })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
    expect(await send('click', { page, ref: first })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(0);
  }, 120_000);

  it.each([
    ['in a column-only strip', false],
    ['alongside element markers', true],
  ])('ordinary: a point click activates its CSS column scroll marker %s', async (_name, mixed) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async mixed => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:500px;height:150px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{height:90px;break-after:column}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + (mixed ? '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}' : '')
        + '</style><div id="wrapper"><section id="slides" tabindex="-1">'
        + '<article data-name="First">First column</article><article data-name="Second">Second column</article>'
        + '<article data-name="Third">Third column</article></section></div>';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, mixed);
    const opening = await inspect({});
    const page = opening.outputs!.page;
    const prefix = mixed ? 240 : 0;
    const slides = fixture.page.locator('#slides');
    const position = () => slides.evaluate(element => element.scrollLeft);
    const click = (x: number) => send('click', {
      page, selector: '#wrapper', click_point: { x: prefix + x, y: 108 },
    });
    expect(await click(76)).toMatchObject({ status: 'ok' });
    expect(await position()).toBe(0);
    await slides.evaluate(element => element.addEventListener('click', event => event.preventDefault(), { once: true }));
    expect(await click(137)).toMatchObject({ status: 'ok' });
    expect(await position()).toBe(0);
    expect(await click(137)).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(300);
    expect(await send('press', { page, selector: ':focus', key: 'ArrowRight' })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
  }, 120_000);

  it.each([
    ['an earlier marker loses its box', 'before', 'display:none', 1, true],
    ['the current marker is invisible', 'current', 'visibility:hidden', 2, false],
  ] as const)('ordinary: mixed scroll marker refs keep their column ordinals when %s',
    async (_name, state, declaration, absent, wrap) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async ({ state, declaration, wrap }) => {
        document.body.innerHTML = '<style>'
          + '#wrapper{position:relative;width:500px;height:160px}'
          + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
          + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{height:90px;break-after:column;scroll-snap-align:start}'
          + '#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0;'
          + (wrap ? 'flex-wrap:wrap;width:232px}' : '}')
          + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
          + '#slides::column::scroll-marker:target-' + state + '{' + declaration + '}'
          + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
          + '</style><div id="wrapper"><section id="slides" tabindex="-1">'
          + '<article data-name="North">First column</article><article data-name="West">Second column</article>'
          + '<article data-name="East">Third column</article></section></div>';
        document.querySelector('#slides')!.scrollLeft = 300;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, { state, declaration, wrap });
      const opening = await inspect({});
      const html = htmlOf(opening);
      expect(html).not.toContain('Scroll to column ' + absent + '</button>');
      expect(html).toContain('Scroll to West</button>');
      const third = new RegExp('<button type="button" ref="(e[0-9]+)">Scroll to column 3</button>').exec(html)?.[1];
      expect(third).toBeDefined();
      const page = opening.outputs!.page;
      expect(await send('describe', { page, ref: third })).toMatchObject({
        status: 'ok', outputs: { label: 'Scroll to column 3', role: 'button' },
      });
      expect(await send('click', { page, ref: third })).toMatchObject({ status: 'ok' });
      await expect.poll(() => fixture.page.locator('#slides').evaluate(node => node.scrollLeft)).toBe(600);
    }, 120_000);

  it.each([
    ['a column marker in a mixed group', false, 'Scroll to column 3', 'auto'],
    ['an element marker', true, 'Scroll to East', 'auto'],
    ['an element marker in a programmatic scroller', true, 'Scroll to East', 'hidden'],
  ] as const)('ordinary: clicking %s releases focus if it becomes invisible after selection',
    async (_name, elementsOnly, label, overflow) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async ({ elementsOnly, overflow }) => {
        const selected = elementsOnly ? '#slides article' : '#slides::column';
        document.body.innerHTML = '<style>'
          + '#deck{position:relative;width:500px;height:160px}'
          + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:' + overflow + ';'
          + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{height:90px;break-after:column;scroll-snap-align:start}'
          + '#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
          + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
          + (elementsOnly ? '' : '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}')
          + selected + '::scroll-marker:target-current{visibility:hidden}'
          + '</style><div id="deck"><section id="slides" tabindex="-1">'
          + '<article data-name="North">First column</article><article data-name="West">Second column</article>'
          + '<article id="east" data-name="East">Third column</article></section></div>';
        const slides = document.querySelector<HTMLElement>('#slides')!;
        slides.scrollLeft = 300;
        document.addEventListener('focusout', event => { slides.dataset.leftFocus = (event.target as Element).id; });
        for (const type of ['keydown', 'keyup']) {
          document.addEventListener(type, event => {
            slides.dataset.keyTargets = (slides.dataset.keyTargets ?? '') + (event.target as Element).tagName + ' ';
          });
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, { elementsOnly, overflow });
      const opening = await inspect({});
      const page = opening.outputs!.page;
      const ref = new RegExp('<button type="button" ref="(e[0-9]+)">' + label + '</button>').exec(htmlOf(opening))?.[1];
      expect(ref).toBeDefined();
      expect(await send('click', { page, ref })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
      expect(await fixture.page.locator('#slides').getAttribute('data-left-focus')).toBe(elementsOnly ? 'east' : 'slides');
      const state = () => fixture.page.locator('#slides').evaluate(element =>
        [element.scrollLeft, document.activeElement?.tagName, element.dataset.keyTargets ?? '']);
      expect(await state()).toEqual([600, 'BODY', '']);
      expect(await send('press', { page, selector: 'body', key: 'ArrowLeft' })).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([300, 'BODY', 'BODY BODY ']);
    }, 120_000);

  it.each([
    ['in the click handler', false, 'slides', 300],
    ['on the next frame', true, 'after', 600],
  ] as const)('ordinary: an element scroll marker saves on focusout when the page moves focus %s',
    async (_timing, frame, focused, afterArrow) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async frame => {
        document.body.innerHTML = '<style>'
          + '#deck{position:relative;width:500px;height:160px}'
          + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;'
          + 'scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
          + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
          + '</style><div id="deck"><section id="slides" tabindex="-1">'
          + '<article id="north" data-name="North">First</article><article id="west" data-name="West">Second</article>'
          + '<article id="east" data-name="East">Third</article></section></div>'
          + '<button id="after">Open inventory details</button><output id="saved">Pending</output>';
        const slides = document.querySelector<HTMLElement>('#slides')!;
        const east = document.querySelector<HTMLElement>('#east')!;
        const after = document.querySelector<HTMLButtonElement>('#after')!;
        const saved = document.querySelector<HTMLOutputElement>('#saved')!;
        east.addEventListener('focusout', event => {
          if (event.target === east && event.relatedTarget === after) saved.value = 'Saved';
        });
        slides.addEventListener('click', () => {
          const showDetails = () => after.focus({ preventScroll: true });
          if (frame) requestAnimationFrame(showDetails);
          else showDetails();
        }, { once: true });
        slides.scrollLeft = 300;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, frame);
      const opening = await inspect({});
      const page = opening.outputs!.page;
      const east = /<button type="button" ref="(e[0-9]+)">Scroll to East<\/button>/.exec(htmlOf(opening))?.[1];
      expect(east).toBeDefined();
      expect(await send('click', { page, ref: east })).toMatchObject({ status: 'ok' });
      const state = () => fixture.page.locator('#slides').evaluate(slides =>
        [slides.scrollLeft, document.activeElement?.id, document.querySelector<HTMLOutputElement>('#saved')!.value]);
      await expect.poll(state).toEqual([600, focused, 'Saved']);
      expect(await send('press', { page, selector: ':focus', key: 'ArrowLeft' })).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([afterArrow, focused, 'Saved']);
    }, 120_000);

  it('ordinary: a scroll marker in a closed shadow root receives focusout when focus leaves the component', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<div id="mount"></div><button id="after">Open inventory details</button>'
        + '<output id="saved">Pending</output>';
      const mount = document.querySelector<HTMLElement>('#mount')!;
      const root = mount.attachShadow({ mode: 'closed' });
      root.innerHTML = '<style>#deck{position:relative;width:500px;height:160px}'
        + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;'
        + 'scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
        + '</style><div id="deck"><section id="slides" tabindex="-1">'
        + '<article id="north" data-name="North">First</article><article id="west" data-name="West">Second</article>'
        + '<article id="east" data-name="East">Third</article></section></div>';
      const slides = root.querySelector<HTMLElement>('#slides')!;
      const east = root.querySelector<HTMLElement>('#east')!;
      const after = document.querySelector<HTMLButtonElement>('#after')!;
      const saved = document.querySelector<HTMLOutputElement>('#saved')!;
      document.addEventListener('focus', event => {
        if (event.target === mount) saved.dataset.hostFocus = (saved.dataset.hostFocus ?? '') + 'focus ';
      }, true);
      east.addEventListener('focusout', event => {
        if (event.target === east && event.relatedTarget === after) saved.value = 'Saved';
      });
      slides.addEventListener('click', () => requestAnimationFrame(() => {
        saved.dataset.scrollAtHandoff = String(slides.scrollLeft);
        after.focus({ preventScroll: true });
      }), { once: true });
      slides.scrollLeft = 300;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const opening = await inspect({});
    const page = opening.outputs!.page;
    const east = /<button type="button" ref="(e[0-9]+)">Scroll to East<\/button>/.exec(htmlOf(opening))?.[1];
    expect(east).toBeDefined();
    expect(await send('click', { page, ref: east })).toMatchObject({ status: 'ok' });
    const state = () => fixture.page.locator('#saved').evaluate(saved =>
      [saved.textContent, saved.dataset.hostFocus, saved.dataset.scrollAtHandoff, document.activeElement?.id]);
    await expect.poll(state).toEqual(['Saved', 'focus ', '600', 'after']);
  }, 120_000);

  it.each([
    ['an ordinary slide control', false, 'east-action', 600, 'east'],
    ['a positive-tabindex slide control', true, 'after', 300, 'west'],
  ] as const)('ordinary: Tab enters an after marker group before %s',
    async (_name, priority, next, offset, selected) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async priority => {
        document.body.innerHTML = '<style>#deck{position:relative;width:500px;height:160px}'
          + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;'
          + 'scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
          + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
          + '</style><button id="before">Search</button><div id="deck"><section id="slides" tabindex="-1">'
          + '<article id="north" data-name="North">First</article><article id="west" data-name="West">Second</article>'
          + '<article id="east" data-name="East">Third <button id="east-action"'
          + (priority ? ' tabindex="2"' : '') + '>Edit slide</button></article></section></div><button id="after">Details</button>';
        const slides = document.querySelector<HTMLElement>('#slides')!;
        slides.scrollLeft = 300;
        document.querySelector<HTMLButtonElement>('#before')!.focus({ preventScroll: true });
        document.addEventListener('focusin', event => { slides.dataset.focusedOwner = (event.target as Element).id; });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, priority);
      const page = (await inspect({})).outputs!.page;
      const press = (key: string) => send('press', { page, selector: ':focus', key });
      const state = () => fixture.page.locator('#slides').evaluate(slides =>
        [slides.scrollLeft, document.activeElement?.id, slides.dataset.focusedOwner]);
      expect(await press('Tab')).toMatchObject({ status: 'ok' });
      expect(await state()).toEqual([300, 'slides', 'west']);
      expect(await press('Tab')).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([offset, next, next]);
      expect(await press('Shift+Tab')).toMatchObject({ status: 'ok' });
      expect(await state()).toEqual([offset, 'slides', selected]);
    }, 120_000);

  it.each([
    ['a focusable scroller', false],
    ['a programmatic scroller', true],
  ] as const)('ordinary: Tab transfers focus between carousel controls on %s',
    async (_name, hidden) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async hidden => {
        document.body.innerHTML = '<style>#deck{position:relative;width:500px;height:160px}'
          + '#slides{display:flex;width:300px;height:90px;overflow-x:' + (hidden ? 'hidden' : 'auto') + ';'
          + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
          + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
          + '#slides::scroll-button(inline-end){content:"Next bay";position:absolute;left:330px;top:10px;display:block}'
          + '</style><button id="before">Search</button><div id="deck"><section id="slides"'
          + (hidden ? '' : ' tabindex="0"') + '><article id="north" data-name="North">First</article>'
          + '<article id="west" data-name="West">Second</article><article id="east" data-name="East">Third</article>'
          + '</section></div><button id="after">Details</button><output id="focus-log" hidden></output>';
        const log = document.querySelector<HTMLOutputElement>('#focus-log')!;
        document.querySelector<HTMLElement>('#slides')!.scrollLeft = 300;
        document.querySelector<HTMLButtonElement>('#before')!.focus({ preventScroll: true });
        document.addEventListener('focusin', event => {
          log.value += (event.target as Element).id + '/' + (event.relatedTarget as Element | null)?.id + ' ';
        });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, hidden);
      const page = (await inspect({})).outputs!.page;
      const press = async (key: string) =>
        expect(await send('press', { page, selector: ':focus', key })).toMatchObject({ status: 'ok' });
      await press('Tab');
      await press('Tab');
      if (!hidden) {
        await press('Tab');
        await press('Shift+Tab');
      }
      await press('Shift+Tab');
      await fixture.page.locator('#after').focus();
      expect(await fixture.page.locator('#focus-log').textContent()).toBe(
        'west/before slides/west ' + (hidden ? '' : 'slides/slides slides/slides ') + 'west/slides after/west ');
      expect(await fixture.page.locator('#slides').getAttribute('tabindex')).toBe(hidden ? null : '0');
      expect(await fixture.page.locator('#slides').evaluate(slides => slides.scrollLeft)).toBe(300);
    }, 120_000);

  it('ordinary: forward Tab leaves an after marker group after selecting a slide with an arrow', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>#deck{position:relative;width:500px;height:160px}'
        + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;'
        + 'scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
        + '</style><button id="before">Search</button><div id="deck"><section id="slides" tabindex="-1">'
        + '<article data-name="North">First</article><article data-name="West">Second</article>'
        + '<article data-name="East">Third</article></section></div><button id="after">Details</button>';
      document.querySelector<HTMLElement>('#slides')!.scrollLeft = 300;
      document.querySelector<HTMLButtonElement>('#before')!.focus();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const page = (await inspect({})).outputs!.page;
    const press = (key: string) => send('press', { page, selector: ':focus', key });
    const state = () => fixture.page.locator('#slides').evaluate(slides =>
      [slides.scrollLeft, document.activeElement?.id]);
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([300, 'slides']);
    expect(await press('ArrowRight')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([600, 'slides']);
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([600, 'after']);
  }, 120_000);

  it('ordinary: an arrow releases a newly selected scroll marker after its keyup', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#deck{position:relative;width:500px;height:160px}'
        + '#slides{display:flex;width:300px;height:90px;overflow-x:auto;scrollbar-width:none;'
        + 'scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
        + '#west::scroll-marker:target-current{visibility:hidden}'
        + '</style><div id="deck"><section id="slides" tabindex="-1">'
        + '<article id="north" data-name="North">First</article><article id="west" data-name="West">Second</article>'
        + '<article id="east" data-name="East">Third</article></section></div>';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const opening = await inspect({});
    const page = opening.outputs!.page;
    const east = /<button type="button" ref="(e[0-9]+)">Scroll to East<\/button>/.exec(htmlOf(opening))?.[1];
    expect(east).toBeDefined();
    expect(await send('click', { page, ref: east })).toMatchObject({ status: 'ok' });
    await fixture.page.locator('#slides').evaluate(slides => {
      for (const type of ['keydown', 'focusout', 'focusin', 'keyup']) {
        document.addEventListener(type, event => {
          const target = (event.target as HTMLElement).id;
          slides.dataset.events = (slides.dataset.events ?? '') + type + ':' + target + ' ';
        });
      }
    });
    expect(await send('press', { page, selector: ':focus', key: 'ArrowLeft' })).toMatchObject({ status: 'ok' });
    const state = await fixture.page.locator('#slides').evaluate(slides =>
      [slides.scrollLeft, document.activeElement?.tagName, slides.dataset.events]);
    expect(state).toEqual([300, 'BODY', 'keydown:east focusout:east focusin:west keyup:west focusout:west ']);
  }, 120_000);

  it('ordinary: mixed scroll marker inspection exposes column refs and refuses a newly covered marker', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:500px;height:150px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{height:90px;break-after:column;scroll-snap-align:start}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + '#slides article::scroll-marker{content:attr(data-name);width:72px;height:24px;display:block}'
        + '</style><div id="wrapper"><section id="slides" tabindex="-1">'
        + '<article data-name="North">First column</article><article data-name="West">Second column</article>'
        + '<article data-name="East">Third column</article></section></div>';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const refFor = (html: string, label: string) =>
      new RegExp('<button type="button" ref="(e[0-9]+)">' + label + '</button>').exec(html)?.[1];
    const opening = await inspect({});
    const page = opening.outputs!.page;
    const second = refFor(htmlOf(opening), 'Scroll to column 2');
    expect(second).toBeDefined();
    expect(refFor(htmlOf(opening), 'Scroll to West')).toBeDefined();
    expect(await send('describe', { page, ref: second })).toMatchObject({
      status: 'ok', outputs: { label: 'Scroll to column 2', role: 'button' },
    });

    await fixture.page.locator('#wrapper').evaluate(wrapper => {
      const cover = document.createElement('button');
      cover.textContent = 'Help';
      cover.style.cssText = 'position:absolute;top:100px;left:320px;width:72px;height:24px;z-index:1';
      wrapper.append(cover);
    });
    const position = () => fixture.page.locator('#slides').evaluate(node => node.scrollLeft);
    expect(await send('click', { page, ref: second })).toMatchObject({ status: 'error' });
    expect(await position()).toBe(0);

    const refresh = await inspect({});
    const current = refresh.outputs!.page;
    expect(refFor(htmlOf(refresh), 'Scroll to column 2')).toBeUndefined();
    const third = refFor(htmlOf(refresh), 'Scroll to column 3');
    const west = refFor(htmlOf(refresh), 'Scroll to West');
    expect(third).toBeDefined();
    expect(west).toBeDefined();
    expect(await send('click', { page: current, ref: third })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
    expect(await send('click', { page: current, ref: west })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(300);
  }, 120_000);

  it('ordinary: Tab and arrows move between element and column markers in the same group', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#deck{position:relative;width:310px;height:130px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
        + '#slides article{height:90px;break-after:column;scroll-snap-align:start}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:96px;left:0}'
        + '#slides article::scroll-marker{content:attr(data-caption);width:72px;height:24px;display:block}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + '</style><button id="before">Before</button><div id="deck"><section id="slides" tabindex="-1">'
        + '<article id="first" data-caption="First">First</article><article id="second" data-caption="Second">Second</article>'
        + '<article id="third" data-caption="Third">Third</article></section></div><button id="after">After</button>';
      const scroller = document.querySelector<HTMLElement>('#slides')!;
      document.addEventListener('keyup', event => { scroller.dataset.keyTarget = (event.target as Element).id; });
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    const opening = await inspect({});
    const first = /<button type="button" ref="(e\d+)">Scroll to First<\/button>/.exec(htmlOf(opening))?.[1];
    expect(first).toBeDefined();
    const page = opening.outputs!.page;
    const press = (key: string) => send('press', { page, selector: ':focus', key });
    const state = () => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, node.dataset.keyTarget]);
    await fixture.page.locator('#before').focus();
    expect(await press('Tab')).toMatchObject({ status: 'ok' });
    expect(await press('ArrowRight')).toMatchObject({ status: 'ok' });
    await expect.poll(state).toEqual([300, 'slides']);
    expect(await send('click', { page, ref: first })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#slides').evaluate(node => node.scrollLeft)).toBe(0);
    expect(await press('ArrowLeft')).toMatchObject({ status: 'ok' });
    await expect.poll(state).toEqual([600, 'slides']);
  }, 120_000);

  it.each([
    ['covered element markers', false, 'covered', 'slides', 300],
    ['covered column markers', true, 'covered', 'slides', 300],
    ['pointer-disabled markers', false, 'pointerless', 'slides', 300],
    ['a hidden current element marker', false, 'hidden', 'after', 0],
    ['a hidden current column marker', true, 'hidden', 'after', 0],
  ] as const)('ordinary: Tab follows the selected scroll marker with %s', async (_name, columns, condition, focus, left) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async ({ columns, condition }) => {
      const marker = columns ? '#slides::column::scroll-marker' : '#slides article::scroll-marker';
      const restriction = condition === 'pointerless' ? marker + '{pointer-events:none}'
        : condition === 'hidden' ? (columns ? marker + ':target-current' : '#first::scroll-marker') + '{visibility:hidden}' : '';
      document.body.innerHTML = '<style>'
        + '#deck{position:relative;width:300px;height:130px}'
        + '#slides{width:300px;height:90px;overflow-x:auto;scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after;'
        + (columns ? 'columns:1;column-gap:0;column-fill:auto}' : 'display:flex}')
        + '#slides article{height:90px;scroll-snap-align:start;'
        + (columns ? 'break-after:column}' : 'flex:0 0 300px}')
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:96px;left:0}'
        + marker + '{content:' + (columns ? '"Page"' : 'attr(data-caption)')
        + ';width:72px;height:24px;display:block}'
        + '#cover{position:absolute;top:96px;left:0;width:232px;height:24px;z-index:1}' + restriction
        + '</style><button id="before">Before</button><div id="deck"><section id="slides" tabindex="-1">'
        + '<article id="first" data-caption="First">First</article><article data-caption="Second">Second</article>'
        + '<article data-caption="Third">Third</article></section>'
        + (condition === 'covered' ? '<button id="cover" tabindex="-1">Cover</button>' : '')
        + '</div><button id="after">After</button>';
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }, { columns, condition });
    const opening = await inspect({});
    expect(htmlOf(opening)).not.toContain(columns ? 'Scroll to column 1</button>' : 'Scroll to First</button>');
    if (condition === 'hidden') {
      expect(htmlOf(opening)).toContain(columns ? 'Scroll to column 2</button>' : 'Scroll to Second</button>');
    }
    const page = opening.outputs!.page;
    await fixture.page.locator('#before').focus();
    expect(await send('press', { page, selector: ':focus', key: 'Tab' })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe(focus);
    expect(await send('press', { page, selector: ':focus', key: 'ArrowRight' })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#slides').evaluate(node => node.scrollLeft)).toBe(left);
  }, 120_000);

  it.each([
    ['display:none', 600, 'slides', 600],
    ['visibility:hidden', 0, '', 300],
  ])('ordinary: column scroll marker keys follow layout and focus when earlier markers use %s',
    async (rule, firstPosition, focus, nextPosition) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async rule => {
        document.body.innerHTML = '<style>'
          + '#wrapper{position:relative;width:300px;height:150px}'
          + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
          + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after}'
          + '#slides article{height:96px;break-after:column}#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
          + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
          + '#slides::column::scroll-marker:target-before{' + rule + '}'
          + '</style><div id="wrapper"><section id="slides" tabindex="-1">'
          + '<article>First</article><article>Second</article><article>Third</article></section></div>';
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, rule);
      const opening = await inspect({});
      const ref = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(opening))?.[1];
      expect(ref).toMatch(/^e\d+$/);
      const page = opening.outputs!.page;
      const state = () => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, document.activeElement?.id]);
      const arrow = (key: string) => send('press', { page, selector: ':focus', key });
      expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([600, 'slides']);
      expect(await arrow('ArrowRight')).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([firstPosition, focus]);
      expect(await arrow('ArrowLeft')).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([firstPosition, focus]);
      expect(await arrow('ArrowRight')).toMatchObject({ status: 'ok' });
      await expect.poll(state).toEqual([nextPosition, focus]);
    }, 120_000);

  it('ordinary: a scroll marker over its own panel remains distinct from the panel', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:300px;height:150px}'
        + '#slides{display:flex;width:300px;height:96px;overflow-x:auto;scrollbar-width:none;'
        + 'scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{flex:0 0 140px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{position:absolute;left:105px;top:25px;display:flex;gap:80px;pointer-events:none}'
        + '#slides article::scroll-marker{content:attr(data-name);display:block;width:10px;height:12px;font-size:0;pointer-events:auto}'
        + '#slides[data-foreground]{position:relative;z-index:2}'
        + '</style><div id="wrapper"><section id="slides"><article data-name="First">First panel</article>'
        + '<article data-name="Second">Second panel</article><article data-name="Third">Third panel</article></section></div>';
    });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to Third<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page: opening.outputs!.page, ref });
    const slides = fixture.page.locator('#slides');
    const position = () => slides.evaluate(node => node.scrollLeft);
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(120);
    await slides.evaluate(node => { node.scrollLeft = 0; node.setAttribute('data-foreground', ''); });
    await expect.poll(position).toBe(0);
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await position()).toBe(0);
  }, 120_000);

  it('ordinary: scoped scroll markers use the viewport position inside a transformed containing block', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>'
        + '#rack{position:relative;width:730px;height:210px;transform:translate(21px,10px) rotate(9deg);'
        + 'transform-origin:0 0;anchor-scope:all;border:3px solid;padding:7px}'
        + '#wrapper{position:relative;width:300px;height:150px}#slides{display:flex;width:300px;height:96px;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{position:fixed;left:432px;top:173px;display:flex;gap:8px}'
        + '#slides article::scroll-marker{content:attr(data-name);display:block;width:72px;height:24px}'
        + '</style><main id="rack"><div id="wrapper"><section id="slides"><article data-name="First">First panel</article>'
        + '<article data-name="Second">Second panel</article><article data-name="Third">Third panel</article></section></div></main>';
    });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to Third<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, scrollX, scrollY])).toEqual([600, 0, 0]);
  }, 120_000);

  it('ordinary: unequal column scroll markers select their own padded destinations', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:300px;height:150px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-snap-type:x mandatory;scroll-marker-group:after;scroll-padding-inline-start:calc(10% + 12px)}'
        + '#slides article{height:90px;break-after:column}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:36px;height:24px;display:block}'
        + '#slides::column::scroll-marker:target-current{width:150px}'
        + '#slides::column::scroll-marker:target-after{width:24px}'
        + '</style><div id="wrapper"><section id="slides"><article>First column</article>'
        + '<article>Second column</article><article>Third column</article></section></div>';
      // Chrome selects the initial column marker on a rendering update.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const position = () => fixture.page.locator('#slides').evaluate(node => node.scrollLeft);
    const opening = await inspect({});
    const next = /<button type="button" ref="(e\d+)">Scroll to column 2<\/button>/.exec(htmlOf(opening))?.[1];
    expect(next).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref: next })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(258);
    const current = await inspect({});
    const last = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(current))?.[1];
    expect(last).toMatch(/^e\d+$/);
    expect(await send('click', { page: current.outputs!.page, ref: last })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(558);
  }, 120_000);


  it('ordinary: CSS scroll markers in a grid count rows even between snap stops', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#wrapper{position:relative;width:320px;height:210px}'
        + '#slides{width:300px;height:90px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after}'
        + '#slides article{height:90px;break-after:column}'
        + '#slides::scroll-marker-group{display:grid;grid-template-columns:repeat(2,72px);gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + '</style><div id="wrapper"><section id="slides"><article>First column</article>'
        + '<article>Second column</article><article>Third column</article></section></div>';
      document.querySelector<HTMLElement>('#slides')!.scrollLeft = 205;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const position = () => fixture.page.locator('#slides').evaluate(node => node.scrollLeft);
    expect(await position()).toBe(205);
    const opening = await inspect({});
    const html = htmlOf(opening);
    const ref = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(html)?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
  }, 120_000);

  it('ordinary: scoped scroll markers inside perspective can paint through a hidden group', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>'
        + '#rack{position:relative;width:730px;height:210px;transform:perspective(680px) rotateY(32deg) rotateX(12deg);'
        + 'transform-origin:45% 20%;anchor-scope:all;border:3px solid;padding:7px}'
        + '#wrapper{position:relative;width:300px;height:145px}#slides{display:flex;width:300px;height:96px;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{position:fixed;left:430px;top:165px;display:flex;gap:8px;visibility:hidden}'
        + '#slides article::scroll-marker{content:attr(data-name);display:block;width:72px;height:24px}'
        + '#slides article[data-hidden]::scroll-marker{visibility:hidden}'
        + '</style><main id="rack"><div id="wrapper"><section id="slides"><article data-name="First">First panel</article>'
        + '<article data-name="Second" data-hidden>Second panel</article><article data-name="Third">Third panel</article>'
        + '</section></div></main>';
    });
    const opening = await inspect({});
    const html = htmlOf(opening);
    expect(html).not.toContain('Scroll to Second');
    const ref = /<button type="button" ref="(e\d+)">Scroll to Third<\/button>/.exec(html)?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, scrollX, scrollY])).toEqual([600, 0, 0]);
  }, 120_000);


  it('ordinary: CSS scroll markers on a wrapped line keep the same live column target', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#gallery{position:relative;width:320px;height:200px}'
        + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{height:96px;break-after:column}'
        + '#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;flex-wrap:wrap;width:152px;gap:8px;position:absolute;top:100px;left:0}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
        + '#cover{position:absolute;top:132px;left:0;width:72px;height:24px;z-index:1}'
        + '</style><div id="gallery"><section id="slides"><article>First column</article>'
        + '<article>Second column</article><article>Third column</article></section></div>';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const position = () => fixture.page.locator('#slides').evaluate(node => node.scrollLeft);
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    const click = () => send('click', { page: opening.outputs!.page, ref });
    expect(await click()).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);
    await fixture.page.evaluate(() => {
      document.querySelector<HTMLElement>('#slides')!.scrollLeft = 0;
      document.querySelector('#gallery')!.insertAdjacentHTML('beforeend', '<button id="cover">Cover</button>');
    });
    await expect.poll(position).toBe(0);
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await position()).toBe(0);
    const fresh = htmlOf(await inspect({}));
    expect(fresh).toContain('Scroll to column 2</button>');
    expect(fresh).not.toContain('Scroll to column 3</button>');

    await fixture.page.locator('#cover').evaluate(node => node.style.width = '70px');
    const exposed = await inspect({});
    const edgeRef = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(exposed))?.[1];
    expect(edgeRef).toMatch(/^e\d+$/);
    expect(await send('click', { page: exposed.outputs!.page, ref: edgeRef })).toMatchObject({ status: 'ok' });
    await expect.poll(position).toBe(600);

    const openings = [
      'polygon(0 0,100% 0,100% 4px,calc(100% - 2px) 4px,calc(100% - 2px) 8px,100% 8px,100% 100%,0 100%)',
      'path(evenodd,"M 0 0 H 72 V 24 H 0 Z M 57 5 H 61 V 9 H 57 Z")',
    ];
    for (const clipPath of openings) {
      await fixture.page.locator('#slides').evaluate(node => { node.scrollLeft = 0; });
      await expect.poll(position).toBe(0);
      await fixture.page.locator('#cover').evaluate((node, clip) => {
        node.style.width = '72px';
        node.style.clipPath = clip;
      }, clipPath);
      const read = await inspect({});
      const exposedRef = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(read))?.[1];
      expect(exposedRef).toMatch(/^e\d+$/);
      await fixture.page.locator('#slides').evaluate(node => {
        node.addEventListener('click', event => {
          if (event instanceof MouseEvent) node.dataset.markerClick = [event.clientX, event.clientY].join(',');
        }, { once: true });
      });
      expect(await send('click', { page: read.outputs!.page, ref: exposedRef })).toMatchObject({ status: 'ok' });
      await expect.poll(position).toBe(600);
      const point = await fixture.page.locator('#slides').getAttribute('data-marker-click');
      expect(point).toMatch(/^\d+,\d+$/);
      const [x, y] = point!.split(',').map(Number);
      await fixture.page.locator('#slides').evaluate(node => { node.scrollLeft = 0; });
      await expect.poll(position).toBe(0);
      await fixture.page.mouse.click(x!, y!);
      await expect.poll(position).toBe(600);
    }
  }, 120_000);

  it.each([
    ['extends below the viewport', 'left:0;top:calc(100vh - 36px)', 2, 3, ''],
    ['is rotated', 'left:0;top:100px;transform:rotate(17deg);transform-origin:0 0', 3, undefined, ''],
    ['has only a narrow strip in the viewport', 'left:calc(100vw - 95px);top:100px', 2, undefined, ''],
    ['is clipped by its containing block', 'left:0;top:100px', 2, 3, 'height:127px;overflow:clip'],
    ['is wider than the viewport', 'left:-24px;top:100px;display:block;width:calc(100vw + 80px);gap:0', 2, undefined, ''],
    ['is reflected over the scroller', 'left:150px;top:100px;transform:rotate(-16deg) scaleX(-1)', 3, undefined, ''],
    ['is projected in perspective', 'left:0;top:100px;transform:perspective(400px) rotateY(32deg);transform-origin:60% 30%', 3, undefined, ''],
    ['has a transformed ancestor', 'left:30px;top:100px;transform:rotate(12deg);transform-origin:0 0', 3, undefined,
      'transform:translate(30px,12px) skewX(15deg);transform-origin:0 0'],
    ['has an ancestor with an inset clip path', 'left:0;top:100px', 2, 3, 'height:145px;clip-path:inset(0 0 18px)'],
    ['has an ancestor with a slanted polygon clip', 'left:0;top:100px', 2, undefined,
      'height:145px;clip-path:polygon(0 0,100% 0,100% 78%,0 94%)'],
    ['has a transformed overflow clip', 'left:0;top:100px', 2, 3,
      'height:127px;overflow:clip;transform:translate(70px,10px) rotate(13deg);transform-origin:0 0'],
    ['has a concave ancestor clip', 'left:0;top:100px', 2, undefined,
      'height:145px;clip-path:polygon(0 0,100% 0,100% 100%,60% 100%,60% 83%,40% 83%,40% 94%,0 83%)'],
    ['has a rounded overflow clip', 'left:0;top:100px', 2, undefined,
      'height:142px;overflow:clip;border-radius:0 0 80px 80px'],
    ['has a local SVG ancestor clip', 'left:0;top:100px', 2, undefined, 'height:145px;clip-path:url(#marker-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="marker-clip" clipPathUnits="objectBoundingBox">'
        + '<polygon points="0,0 1,0 1,.82 0,.9"/></clipPath></defs></svg>'],
    ['has an offset circular clip', 'left:0;top:100px', 2, undefined,
      'height:145px;clip-path:circle(88px at 103px 71px)'],
    ['has an offset elliptical clip', 'left:0;top:100px', 2, undefined,
      'height:145px;clip-path:ellipse(104px 64px at 77px 70px)'],
    ['fits only in the leading leg of a concave clip', 'left:0;top:100px', 2, undefined,
      'width:300px;height:145px;clip-path:polygon(0 0,100% 0,100% 30%,55% 30%,55% 100%,0 100%)'],
    ['fits inside the leading half of a local SVG clip', 'left:0;top:100px', 2, undefined, 'height:145px;clip-path:url(#leading-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="leading-clip" clipPathUnits="objectBoundingBox">'
        + '<rect width=".55" height=".92"/></clipPath></defs></svg>'],
    ['is clipped by an absolute path outline', 'left:0;top:100px', 2, 3,
      'height:145px;clip-path:path("M 0 0 H 300 V 128 L 0 120 Z")'],
    ['is clipped by a rounded inset', 'left:0;top:100px', 2, undefined,
      'height:145px;clip-path:inset(0 0 6px round 0 0 95px 65px)'],
    ['has a perspective overflow clip', 'left:0;top:100px', 2, 3,
      'height:127px;overflow:clip;transform:perspective(480px) rotateY(21deg);transform-origin:40% 35%'],
    ['clips to the viewport during a color transition', 'left:0;top:calc(100vh - 36px);transition:color 160ms linear', 2, 3, ''],
    ['clips to the viewport with a translate transition', 'left:0;top:calc(100vh - 36px);transition:translate 200ms linear', 2, 3, ''],
    ['clips to the viewport with transitions on translate and transform',
      'left:0;top:calc(100vh - 36px);transition:translate 200ms linear,transform 180ms ease', 2, 3, ''],
    ['is centered in a vertical group taller than two viewports',
      'left:0;top:calc(-100vh - 70px);height:calc(200vh + 80px);flex-flow:column wrap;justify-content:center', 3, 1, ''],
    ['is centered across a group more than two viewports wide',
      'left:calc(-100vw - 70px);top:100px;width:calc(200vw + 80px);justify-content:center', 3, 1, ''],
    ['is oversized with trailing flex alignment', 'left:-90px;top:100px;width:calc(100vw + 80px);justify-content:flex-end',
      2, undefined, ''],
    ['is oversized and right aligned', 'left:-90px;top:100px;display:block;width:calc(100vw + 80px);direction:rtl', 2, undefined, ''],
    ['is oversized in a vertical writing mode',
      'left:30px;top:-18px;display:block;writing-mode:vertical-rl;width:auto;height:calc(100vh + 70px)', 2, undefined, ''],
    ['rotates on an individual 3D axis', 'left:55px;top:100px;rotate:y 32deg;transform:perspective(400px);transform-origin:60% 30%',
      3, undefined, ''],
    ['uses fixed trailing insets with translate and transform transitions',
      'position:fixed;left:auto;top:auto;right:-30px;bottom:-38px;transition:translate 200ms linear,transform 180ms ease',
      2, 3, ''],
    ['has a collapsed relative group with visible markers',
      'position:relative;left:0;top:calc(100vh - 132px);transition:translate 200ms linear,transform 180ms ease',
      2, 3, ''],
    ['has a concave ancestor clip on an element with pointer events disabled', '', 2, undefined,
      'height:145px;pointer-events:none;clip-path:polygon(0 0,100% 0,100% 30%,55% 30%,55% 100%,0 100%)',
      '', 'pointer-events:auto'],
    ['has an offset circle projected in perspective', '', 2, undefined,
      'height:145px;clip-path:circle(88px at 103px 71px);transform:perspective(480px) rotateX(17deg);transform-origin:42% 30%'],
    ['has a tall center-aligned group tilted across the viewport',
      'height:calc(200vh + 80px);top:calc(-100vh - 70px);flex-flow:column wrap;justify-content:center;transform:rotate(5deg)',
      3, undefined, ''],
    ['has a tall group aligned to the trailing end',
      'height:calc(200vh + 80px);top:calc(-200vh - 44px);flex-flow:column wrap;justify-content:flex-end', 3, undefined, ''],
    ['centers narrow markers in a group three viewports wide',
      'width:calc(300vw + 152px);left:calc(-150vw - 75px);justify-content:center', 3, undefined, '', '', 'width:36px'],
    ['has a path clip extending beyond the ancestor border box', 'left:310px', 2, undefined,
      'width:300px;height:145px;clip-path:path("M 306 0 H 480 V 145 H 306 Z")'],
    ['uses both leading and trailing fixed insets', 'position:fixed;left:auto;right:-30px;top:calc(100vh - 37px);'
      + 'transition:translate 200ms linear,transform 180ms ease', 2, undefined, ''],
    ['has a collapsed relative group under rotation', 'position:relative;left:0;top:calc(100vh - 147px)',
      2, undefined, 'transform:rotate(2deg);transform-origin:0 0'],
    ['has a collapsed relative group with reversed wrapping', 'position:relative;left:0;top:calc(100vh - 90px);flex-wrap:wrap-reverse',
      2, undefined, ''],
    ['has a collapsed sticky group at an overflow clip', 'position:sticky;left:0;top:0', 2, undefined, 'height:136px;overflow:clip'],
    ['has a non-targetable path clip with a narrow visible leg', '', 2, undefined,
      'height:145px;pointer-events:none;clip-path:path("M 0 0 H 300 V 55 H 165 V 145 H 0 Z")', '', 'pointer-events:auto'],
    ['has authored document pseudos before and after its contents', 'top:calc(100vh - 36px)', 2, 3, '',
      '<style>html::before,html::after{content:"Page decoration";position:fixed;left:400px;top:340px}</style>'],
    ['uses fixed insets while the document after pseudo is authored',
      'position:fixed;left:auto;right:-30px;top:calc(100vh - 37px);transition:translate 200ms linear,transform 180ms ease',
      2, undefined, '', '<style>html::after{content:"Page footer";position:fixed;left:400px;top:365px}</style>'],
    ['has a rotated, non-targetable path clip', '', 2, undefined,
      'height:145px;pointer-events:none;transform:rotate(4deg);transform-origin:0 0;'
      + 'clip-path:path("M 0 0 H 300 V 55 H 165 V 145 H 0 Z")', '', 'pointer-events:auto'],
    ['has a non-targetable concave percentage shape', '', 2, undefined,
      'height:145px;pointer-events:none;'
      + 'clip-path:shape(from 0% 0%,hline to 100%,vline to 30%,hline to 55%,vline to 100%,hline to 0%,close)',
      '', 'pointer-events:auto'],
    ['has authored document and body pseudos', 'top:calc(100vh - 36px)', 2, 3, '',
      '<style>html::before,html::after,body::before,body::after'
      + '{content:"Page decoration";position:fixed;left:400px;top:340px}</style>'],
    ['has a non-targetable circle under perspective', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:circle(88px at 103px 71px);'
      + 'transform:perspective(480px) rotateX(17deg);transform-origin:42% 30%', '', 'pointer-events:auto'],
    ['has a non-targetable local SVG path clip', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="route-clip">'
      + '<path d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z"/></clipPath></defs></svg>', 'pointer-events:auto'],
    ['has an offset SVG path clip in object-bounding-box coordinates', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="route-clip" clipPathUnits="objectBoundingBox" transform="translate(.02 0)">'
      + '<path d="M 0 0 H 1 V .38 H .55 V 1 H 0 Z"/></clipPath></defs></svg>', 'pointer-events:auto'],
    ['uses a union of SVG rectangles with rounded corners', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="route-clip">'
      + '<rect width="300" height="56"/><rect width="165" height="145" rx="4" ry="7"/>'
      + '</clipPath></defs></svg>', 'pointer-events:auto'],
    ['uses a transformed SVG polygon clip', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="route-clip" transform="translate(2 2)">'
      + '<polygon points="0,0 298,0 298,53 163,53 163,143 0,143"/></clipPath></defs></svg>', 'pointer-events:auto'],
    ['uses a local referenced SVG path clip', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<path id="route-shape" d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z"/>'
      + '<clipPath id="route-clip"><use href="#route-shape" transform="translate(2 2)"/></clipPath></defs></svg>',
      'pointer-events:auto'],
    ['uses the intersection of two SVG clips', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="crop"><path d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z"/></clipPath>'
      + '<clipPath id="route-clip" clip-path="url(#crop)"><path d="M 0 0 H 300 V 145 H 0 Z"/></clipPath></defs></svg>',
      'pointer-events:auto'],
    ['uses an SVG clip beyond the ancestor border box', 'left:310px;top:100px', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="route-clip">'
      + '<path d="M 306 0 H 480 V 145 H 306 Z"/></clipPath></defs></svg>', 'pointer-events:auto'],
    ['has a free later sibling when every ancestor pseudo is authored', 'top:calc(100vh - 36px)', 2, 3, '',
      '<div></div><style>html::before,html::after,body::before,body::after,#gallery::before,#gallery::after'
      + '{content:"Page decoration";position:fixed;left:400px;top:340px}</style>'],
    ['uses referenced SVG rectangles with instance offsets', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<rect id="top-bar" width="300" height="56" rx="2"/><rect id="vertical-bar" width="165" height="145" rx="4"/>'
      + '<clipPath id="route-clip"><use href="#top-bar" x="2" y="2"/><use href="#vertical-bar" x="2" y="2"/>'
      + '</clipPath></defs></svg>', 'pointer-events:auto'],
    ['uses a clip on a local SVG instance', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><path id="instance-outline" d="M 0 0 H 300 V 145 H 0 Z"/>'
      + '<clipPath id="instance-clip"><path d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z"/></clipPath>'
      + '<clipPath id="route-clip"><use href="#instance-outline" clip-path="url(#instance-clip)"/></clipPath></defs></svg>',
      'pointer-events:auto'],
    ['uses a CSS polygon clip on an SVG clip child', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="route-clip">'
      + '<path d="M 0 0 H 300 V 145 H 0 Z" '
      + 'style="clip-path:polygon(0px 0px,300px 0px,300px 55px,165px 55px,165px 145px,0px 145px)"/>'
      + '</clipPath></defs></svg>', 'pointer-events:auto'],
    ...[
      ['a CSS path', 'path(&quot;M 0 0 H 300 V 55 H 165 V 145 H 0 Z&quot;)'],
      ['a CSS shape', 'shape(from 0px 0px,hline to 300px,vline to 55px,hline to 165px,vline to 145px,hline to 0px,close)'],
      ['an offset CSS ellipse', 'ellipse(106px 66px at 110px 78px)'],
    ].map(([name, clip]) => [
      'uses ' + name + ' on an SVG clip child', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs><clipPath id="route-clip">'
      + '<path d="M 0 0 H 300 V 145 H 0 Z" style="clip-path:' + clip + '"/>'
      + '</clipPath></defs></svg>', 'pointer-events:auto',
    ] as const),
    ['uses a local clip attached to the source of an SVG instance', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<clipPath id="source-clip"><path d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z"/></clipPath>'
      + '<path id="outline" d="M 0 0 H 300 V 145 H 0 Z" clip-path="url(#source-clip)"/>'
      + '<clipPath id="route-clip"><use href="#outline" transform="translate(2 2)"/></clipPath></defs></svg>',
      'pointer-events:auto'],
    ['uses a referenced SVG path with a different instance winding rule', '', 2, undefined,
      'width:300px;height:145px;pointer-events:none;clip-path:url(#route-clip)',
      '<svg width="0" height="0" style="position:absolute"><defs>'
      + '<path id="route-outline" d="M 0 0 H 300 V 55 H 165 V 145 H 0 Z" clip-rule="nonzero"/>'
      + '<clipPath id="route-clip"><use href="#route-outline" clip-rule="evenodd" transform="translate(2 2)"/>'
      + '</clipPath></defs></svg>', 'pointer-events:auto'],
    ['has a free sibling after a sibling with authored pseudos', 'top:calc(100vh - 36px)', 2, 3, '',
      '<div id="authored-sibling"></div><div></div><style>'
      + 'html::before,html::after,body::before,body::after,#gallery::before,#gallery::after,'
      + '#authored-sibling::before,#authored-sibling::after'
      + '{content:"Page decoration";position:fixed;left:400px;top:340px}</style>'],
  ] as const)('ordinary: a wrapped column marker remains actionable when its group %s',
    async (_name, style, column, hidden, container, definitions = '', marker: string = '') => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async ({ placement, container, definitions, marker }) => {
        document.body.innerHTML = '<style>#gallery{position:relative;width:320px;height:200px;' + container + '}'
          + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
          + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
          + '#slides article{height:96px;break-after:column}#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{display:flex;flex-wrap:wrap;width:152px;gap:8px;position:absolute;' + placement + '}'
          + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block;' + marker + '}'
          + '</style><div id="gallery"><section id="slides"><article>First column</article>'
          + '<article>Second column</article><article>Third column</article></section>' + definitions + '</div>';
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, { placement: style, container, definitions, marker });
      const opening = await inspect({});
      const html = htmlOf(opening);
      if (hidden) expect(html).not.toContain('Scroll to column ' + hidden + '</button>');
      const ref = new RegExp('<button type="button" ref="(e\\d+)">Scroll to column ' + column + '</button>').exec(html)?.[1];
      expect(ref).toMatch(/^e\d+$/);
      expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
      await expect.poll(() => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, scrollX, scrollY]))
        .toEqual([(column - 1) * 300, 0, 0]);
    }, 120_000);

  it.each([
    ['grid', 'display:grid;grid-template-columns:repeat(2,72px);grid-auto-rows:24px;width:152px', 'left:0;top:132px'],
    ['nonwrapping flex', 'display:flex;flex-wrap:nowrap;width:232px', 'left:160px;top:100px'],
    ['touching nonwrapping flex', 'display:flex;flex-wrap:nowrap;width:216px;gap:0', 'left:144px;top:100px'],
  ])('ordinary: a %s scroll marker works through a narrow opening and stops working when covered',
    async (_name, layout, coverPosition) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async ({ layout, coverPosition }) => {
        document.body.innerHTML = '<style>'
          + '#gallery{position:relative;width:320px;height:200px}'
          + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
          + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
          + '#slides article{height:96px;break-after:column}#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{position:absolute;left:0;top:100px;gap:8px;' + layout + '}'
          + '#slides::column::scroll-marker{content:"Page";display:block;width:72px;height:24px}'
          + '#cover{position:absolute;z-index:1;width:72px;height:24px;' + coverPosition + ';'
          + 'clip-path:path(evenodd,"M 0 0 H 72 V 24 H 0 Z M 57 5 H 61 V 9 H 57 Z")}'
          + '</style><div id="gallery"><section id="slides"><article>First column</article>'
          + '<article>Second column</article><article>Third column</article></section>'
          + '<button id="cover">Cover</button></div><output></output>';
        document.addEventListener('click', event =>
          document.querySelector('output')!.append((event.target as Element).id + ' '));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      }, { layout, coverPosition });
      const opening = await inspect({});
      const ref = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(opening))?.[1];
      expect(ref).toMatch(/^e\d+$/);
      const slides = fixture.page.locator('#slides');
      const cover = fixture.page.locator('#cover');
      await cover.evaluate(button => button.style.clipPath = 'none');
      const click = () => send('click', { page: opening.outputs!.page, ref });
      expect(await click()).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
      expect(await slides.evaluate(node => node.scrollLeft)).toBe(0);
      expect(await fixture.page.locator('output').textContent()).toBe('');
      const covered = await inspect({});
      expect(htmlOf(covered)).not.toContain('Scroll to column 3</button>');
      await cover.evaluate(button => button.style.removeProperty('clip-path'));
      const reopened = await inspect({});
      const newRef = /<button type="button" ref="(e\d+)">Scroll to column 3<\/button>/.exec(htmlOf(reopened))?.[1];
      expect(newRef).toMatch(/^e\d+$/);
      expect(await send('click', { page: reopened.outputs!.page, ref: newRef })).toMatchObject({ status: 'ok' });
      await expect.poll(() => slides.evaluate(node => node.scrollLeft)).toBe(600);
      expect(await fixture.page.locator('output').textContent()).toBe('slides ');
    }, 120_000);

  it.each([
    ['all group properties can transition', 'all 30s linear'],
    ['a later shorthand disables inset transitions', 'all 30s linear,inset 0s!important'],
  ])('ordinary: inspecting wrapped column markers preserves the running transition when %s', async (_name, transitions) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async transitions => {
      document.body.innerHTML = `<style>
        #gallery { position:relative; width:320px; height:200px }
        #slides { width:300px; height:96px; columns:1; column-gap:0; column-fill:auto; overflow-x:auto;
          scrollbar-width:none; scroll-marker-group:after; scroll-snap-type:x mandatory }
        #slides article { height:96px; break-after:column }
        #slides::column { scroll-snap-align:start }
        #slides::scroll-marker-group { display:flex; flex-wrap:wrap; width:152px; gap:8px; position:absolute;
          left:0; top:calc(100vh - 36px); transition:${transitions} }
        #slides.running::scroll-marker-group { opacity:.6 }
        #slides::column::scroll-marker { content:"Page"; width:72px; height:24px; display:block }
      </style><div id="gallery"><section id="slides"><article>First column</article><article>Second column</article>
        <article>Third column</article></section></div>`;
      const scroller = document.querySelector<HTMLElement>('#slides')!;
      for (const type of ['transitionrun', 'transitioncancel']) {
        scroller.addEventListener(type, event => {
          if (!(event instanceof TransitionEvent) || event.pseudoElement !== '::scroll-marker-group') return;
          scroller.dataset.transitions = (scroller.dataset.transitions ?? '') + event.type + ':' + event.propertyName + ',';
        });
      }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, transitions);
    const slides = fixture.page.locator('#slides');
    const groupTransitions = () => slides.evaluate(scroller => scroller.getAnimations({ subtree: true }).flatMap(animation =>
      animation instanceof CSSTransition && animation.effect instanceof KeyframeEffect
        && animation.effect.pseudoElement === '::scroll-marker-group'
        ? [{ property: animation.transitionProperty, start: animation.startTime, state: animation.playState }] : []));
    const opening = await inspect({});
    const html = htmlOf(opening);
    expect(html).not.toContain('Scroll to column 3</button>');
    const ref = /<button type="button" ref="(e\d+)">Scroll to column 2<\/button>/.exec(html)?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => slides.evaluate(scroller => scroller.scrollLeft)).toBe(300);
    expect(await groupTransitions()).toEqual([]);
    expect(await slides.getAttribute('data-transitions')).toBeNull();
    await slides.evaluate(scroller => scroller.classList.add('running'));
    await expect.poll(() => slides.getAttribute('data-transitions')).toBe('transitionrun:opacity,');
    await expect.poll(groupTransitions).toEqual([{ property: 'opacity', start: expect.any(Number), state: 'running' }]);
    const active = await groupTransitions();
    const during = await inspect({});
    const first = /<button type="button" ref="(e\d+)">Scroll to column 1<\/button>/.exec(htmlOf(during))?.[1];
    expect(first).toMatch(/^e\d+$/);
    expect(await send('click', { page: during.outputs!.page, ref: first })).toMatchObject({ status: 'ok' });
    await expect.poll(() => slides.evaluate(scroller => scroller.scrollLeft)).toBe(0);
    expect(await groupTransitions()).toEqual(active);
    expect(await slides.getAttribute('data-transitions')).toBe('transitionrun:opacity,');
  }, 120_000);

  it.each([
    ['translation keeps the marker at the observed point', 'translate', 'running', 'unchanged', 0, 300, 'ok'],
    ['a cover obscures the translating marker', 'translate', 'running', 'covered', 0, 0, 'error'],
    ['reflow moves a different column under the translating marker point', 'translate', 'running', 'reflowed', 600, 600, 'error'],
    ['translation finishes with the marker at the observed point', 'translate', 'finished', 'unchanged', 0, 300, 'ok'],
    ['a cover obscures the marker after translation finishes', 'translate', 'finished', 'covered', 0, 0, 'error'],
    ['reflow moves a different column under the point after translation finishes', 'translate', 'finished', 'reflowed', 600, 600, 'error'],
    ['the transform transition advances', 'transform', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the keyframe animation advances', 'keyframes', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the top transition advances', 'top', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the logical inset transition finishes', 'inset-block-start', 'finished', 'unchanged', 0, 300, 'ok'],
    ['the motion path advances', 'offset-distance', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['a finished inset transition is followed by reflow', 'inset-block-start', 'finished', 'reflowed', 600, 600, 'error'],
    ['a paused inset transition advances', 'top', 'advanced', 'unchanged', 0, 300, 'ok', true],
    ['paused transform keyframes advance', 'transform-keyframes', 'advanced', 'unchanged', 0, 300, 'ok', true],
    ['the transform origin moves', 'transform-origin', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the column gap changes', 'column-gap', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the group padding changes', 'padding-top', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['the gallery moves', 'gallery-translate', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['individual markers move', 'marker-translate', 'advanced', 'unchanged', 0, 300, 'ok'],
    ['a grid group translates', 'translate', 'advanced', 'unchanged', 0, 300, 'ok', false, 'grid'],
    ['a nonwrapping group moves vertically', 'top', 'advanced', 'unchanged', 0, 300, 'ok', false, 'nowrap'],
    ['a nonwrapping group finishes translating', 'translate', 'finished', 'unchanged', 0, 300, 'ok', false, 'nowrap'],
    ['a different grid marker replaces the original after translation', 'translate', 'finished', 'reflowed', 600, 600, 'error', false, 'grid'],
    ['a paused inset finishes and reflow puts a different column under the point', 'top', 'finished', 'reflowed', 600, 600, 'error', true],
  ] as const)('ordinary: a column scroll marker verifies the observed point when %s',
    async (_name, motion, phase, change, startingScroll, finalScroll, status, paused = false, layout?) => {
      const { inspect, send, fixture } = await open('ordinary', '/keys');
      await fixture.page.evaluate(async ({ motion, startingScroll, layout }) => {
        const [initial, moved] = {
          translate: ['', 'translate:0 9px'],
          transform: ['', 'transform:translateY(9px)'],
          keyframes: ['', 'animation:drift 60s linear'],
          top: ['', layout ? 'top:109px' : 'top:calc(100vh - 27px)'],
          'inset-block-start': ['top:auto;inset-block-start:calc(100vh - 36px)', 'inset-block-start:calc(100vh - 27px)'],
          'offset-distance': ['offset-path:path("M 0 0 V 9");offset-anchor:0 0;offset-rotate:0deg', 'offset-distance:9px'],
          'transform-keyframes': ['', 'animation:transform-drift 60s linear'],
          'transform-origin': ['transform:rotate(6deg);transform-origin:0 0', 'transform-origin:40px 0'],
          'column-gap': ['width:164px', 'column-gap:16px'],
          'padding-top': ['', 'padding-top:12px'],
          'gallery-translate': ['', ''],
          'marker-translate': ['', ''],
        }[motion];
        const reflowTransition = motion === 'inset-block-start' ? 'top' : 'translate';
        const placement = layout === 'grid'
          ? 'display:grid;grid-template-columns:repeat(2,72px);grid-auto-rows:24px;width:152px;top:100px'
          : layout === 'nowrap' ? 'display:flex;flex-wrap:nowrap;width:232px;top:100px'
            : 'display:flex;flex-wrap:wrap;width:152px;top:calc(100vh - 36px)';
        document.body.innerHTML = '<style>'
          + '#gallery{position:relative;width:320px;height:200px}'
          + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
          + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
          + '#slides article{height:96px;break-after:column}#slides::column{scroll-snap-align:start}'
          + '#slides::scroll-marker-group{gap:8px;position:absolute;left:0;transition:all 60s linear;'
          + placement + ';' + initial + '}'
          + '@keyframes drift{from{translate:0 0}to{translate:0 9px}}'
          + '@keyframes transform-drift{from{transform:translateY(0)}to{transform:translateY(9px)}}'
          + 'body.moving #slides::scroll-marker-group{' + moved + '}'
          + 'body.reflowed #slides::scroll-marker-group{left:80px;transition-property:' + reflowTransition + '}'
          + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block}'
          + (motion === 'gallery-translate'
            ? '#gallery{transition:translate 60s linear}body.moving #gallery{translate:0 9px}' : '')
          + (motion === 'marker-translate' ? '#slides::column::scroll-marker{transition:translate 60s linear}'
            + 'body.moving #slides::column::scroll-marker{translate:0 9px}' : '')
          + '#cover{display:none;position:fixed;left:86px;top:' + (layout ? 100 : 688) + 'px;width:78px;height:32px;z-index:1}'
          + 'body.covered #cover{display:block}'
          + '</style><div id="gallery"><section id="slides"><article>First column</article>'
          + '<article>Second column</article><article>Third column</article></section>'
          + '<button id="cover" type="button">Cover</button></div><output></output>';
        const slides = document.querySelector<HTMLElement>('#slides')!;
        slides.scrollLeft = startingScroll;
        const log = document.querySelector('output')!;
        document.addEventListener('click', event => log.append((event.target as Element).id + ' '));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        document.body.classList.add('moving');
      }, { motion, startingScroll, layout });
      const slides = fixture.page.locator('#slides');
      const gallery = fixture.page.locator('#gallery');
      const groupMotion = () => gallery.evaluate(node => node.getAnimations({ subtree: true }).map(animation =>
        ({ start: animation.startTime, state: animation.playState })));
      const running = Array.from({ length: motion === 'marker-translate' ? 3 : 1 },
        () => ({ start: expect.any(Number), state: 'running' }));
      await expect.poll(groupMotion).toEqual(running);
      if (paused) {
        await slides.evaluate(async scroller => {
          const animations = scroller.getAnimations({ subtree: true }).filter(animation =>
            animation.effect instanceof KeyframeEffect && animation.effect.target === scroller
            && animation.effect.pseudoElement === '::scroll-marker-group');
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = 0;
          }
          await Promise.all(animations.map(animation => animation.ready));
        });
        await expect.poll(groupMotion).toEqual([{ start: null, state: 'paused' }]);
      }
      const initialMotion = await groupMotion();
      const opening = await inspect({});
      const ref = /<button type="button" ref="(e\d+)">Scroll to column 2<\/button>/.exec(htmlOf(opening))?.[1];
      expect(ref).toMatch(/^e\d+$/);
      expect(await groupMotion()).toEqual(initialMotion);
      if (phase !== 'running') {
        await gallery.evaluate((node, phase) => {
          for (const animation of node.getAnimations({ subtree: true })) {
            if (phase === 'finished') animation.finish();
            else animation.currentTime = 12_000;
          }
        }, phase);
      }
      if (phase === 'finished') await expect.poll(groupMotion).toEqual([]);
      else await expect.poll(groupMotion).toEqual(paused ? [{ start: null, state: 'paused' }] : running);
      if (change !== 'unchanged') await fixture.page.evaluate(change => document.body.classList.add(change), change);
      const atClick = await groupMotion();
      expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject(
        status === 'ok' ? { status } : { status, error: { code: 'selector_not_found' } });
      await expect.poll(() => slides.evaluate(node => node.scrollLeft)).toBe(finalScroll);
      expect(await fixture.page.locator('output').textContent()).toBe(status === 'ok' ? 'slides ' : '');
      expect(await groupMotion()).toEqual(atClick);
    }, 120_000);

  it('ordinary: a wrapped column marker rejects the observed point after its SVG clip changes', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(async () => {
      document.body.innerHTML = '<style>'
        + '#gallery{position:relative;width:300px;height:145px;pointer-events:none;clip-path:url(#open)}'
        + '#gallery.closed{clip-path:url(#closed)}'
        + '#slides{width:300px;height:96px;columns:1;column-gap:0;column-fill:auto;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{height:96px;break-after:column}#slides::column{scroll-snap-align:start}'
        + '#slides::scroll-marker-group{display:flex;flex-wrap:wrap;width:152px;gap:8px;position:absolute;left:0;top:100px}'
        + '#slides::column::scroll-marker{content:"Page";width:72px;height:24px;display:block;pointer-events:auto}'
        + '</style><div id="gallery"><section id="slides"><article>First column</article>'
        + '<article>Second column</article><article>Third column</article></section>'
        + '<svg width="0" height="0" style="position:absolute"><defs>'
        + '<clipPath id="open"><rect width="300" height="56"/><rect width="165" height="145" rx="4"/></clipPath>'
        + '<clipPath id="closed"><rect width="75" height="145"/></clipPath></defs></svg></div><output></output>';
      document.addEventListener('click', () => document.querySelector('output')!.append('click'));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to column 2<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    await fixture.page.locator('#gallery').evaluate(node => node.classList.add('closed'));
    const click = await send('click', { page: opening.outputs!.page, ref });
    expect(click).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    expect(await fixture.page.locator('#slides').evaluate(node => node.scrollLeft)).toBe(0);
    expect(await fixture.page.locator('output').textContent()).toBe('');
  }, 120_000);

  it.each([
    ['parent applies perspective', 'body{perspective:600px;perspective-origin:35% 30%}',
      'transform:rotateY(32deg) rotateX(12deg);transform-origin:45% 20%'],
    ['wrapper moves along a CSS path', '',
      'offset-path:path("M 40 25 L 250 95");offset-distance:30%;offset-rotate:auto'],
    ['wrapper preserves 3D under perspective', 'body{perspective:600px;perspective-origin:35% 30%}',
      'transform-style:preserve-3d;transform:rotateY(32deg) rotateX(12deg);transform-origin:45% 20%'],
    ['perspective parent is translated', 'body{perspective:600px;perspective-origin:35% 30%;transform:translate(18px,5px)}',
      'transform:rotateY(32deg) rotateX(12deg);transform-origin:45% 20%'],
    ['wrapper follows a reference-box path', '', 'offset-path:border-box;offset-distance:3%;offset-rotate:auto'],
    ['wrapper establishes perspective for planar markers', '', 'perspective:600px;perspective-origin:30% 45%'],
    ['wrapper combines individual translation with a 3D transform', 'body{perspective:660px;perspective-origin:46% 35%}',
      'translate:23px 17px;transform:rotateY(26deg)'],
    ['wrapper shares a preserved 3D context with its child',
      'body{perspective:650px;perspective-origin:40% 35%}#wrapper{anchor-scope:all;transform:rotateX(13deg)}',
      'transform-style:preserve-3d;transform:rotateY(21deg)'],
    ['wrapper combines a reference-box path with rotation', 'body{height:350px;width:950px;padding:28px;border:6px solid}',
      'offset-path:border-box;offset-distance:13%;offset-rotate:auto;transform:rotate(17deg)'],
    ['wrapper flattens its child through opacity',
      'body{perspective:650px;perspective-origin:40% 35%}#wrapper{anchor-scope:all;transform:rotateX(13deg)}',
      'opacity:.9;transform-style:preserve-3d;transform:rotateY(21deg)'],
    ['wrapper projects through a display contents ancestor',
      'body{perspective:650px;perspective-origin:40% 35%}#wrapper{anchor-scope:all;transform:rotateX(13deg)}',
      'transform-style:preserve-3d;transform:rotateY(21deg)', true],
    ['wrapper translates in depth', 'body{perspective:660px;perspective-origin:46% 35%}',
      'translate:23px 17px 46px;transform:rotateY(26deg)'],
    ['wrapper rotates on an individual 3D axis', 'body{perspective:660px;perspective-origin:46% 35%}', 'rotate:y 26deg'],
    ['wrapper translates along a reference-box path', 'body{height:350px;width:950px;padding:28px;border:6px solid}',
      'offset-path:border-box;offset-distance:13%;offset-rotate:auto;translate:24px 17px'],
    ['wrapper has independent rotation on a reference-box path', 'body{height:350px;width:950px;padding:28px;border:6px solid}',
      'offset-path:border-box;offset-distance:13%;offset-rotate:auto;rotate:17deg'],
    ['wrapper rotates out of plane on a reference-box path', 'body{height:350px;width:950px;padding:28px;border:6px solid}',
      'offset-path:border-box;offset-distance:13%;offset-rotate:auto;rotate:y 18deg'],
    ['motion reference box differs from the CSSOM offset parent', 'body{height:350px;width:950px;padding:21px;border:5px solid}'
      + '#wrapper{anchor-scope:all;offset-path:border-box;offset-distance:20%;offset-rotate:auto;rotate:13deg}',
      'position:static;border:0;padding:0;anchor-scope:none'],
  ] as const)('ordinary: scoped scroll markers remain actionable when the %s', async (_name, bodyStyle, placement, contents: boolean = false) => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(({ bodyStyle, placement, contents }) => {
      document.body.innerHTML = '<style>' + bodyStyle
        + '#rack{position:relative;width:730px;height:210px;anchor-scope:all;border:3px solid;padding:7px;' + placement + '}'
        + '#wrapper{position:relative;width:300px;height:145px}#slides{display:flex;width:300px;height:96px;overflow-x:auto;'
        + 'scrollbar-width:none;scroll-marker-group:after;scroll-snap-type:x mandatory}'
        + '#slides article{flex:0 0 300px;scroll-snap-align:start}'
        + '#slides::scroll-marker-group{position:fixed;left:430px;top:165px;display:flex;gap:8px}'
        + '#slides article::scroll-marker{content:attr(data-name);display:block;width:72px;height:24px}'
        + '</style><main id="rack">' + (contents ? '<div style="display:contents">' : '')
        + '<div id="wrapper"><section id="slides"><article data-name="First">First panel</article>'
        + '<article data-name="Second">Second panel</article><article data-name="Third">Third panel</article>'
        + '</section></div>' + (contents ? '</div>' : '') + '</main>';
    }, { bodyStyle, placement, contents });
    const opening = await inspect({});
    const ref = /<button type="button" ref="(e\d+)">Scroll to Third<\/button>/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page: opening.outputs!.page, ref })).toMatchObject({ status: 'ok' });
    await expect.poll(() => fixture.page.locator('#slides').evaluate(node => [node.scrollLeft, scrollX, scrollY])).toEqual([600, 0, 0]);
  }, 120_000);

  it('ordinary: a drag within a text field selects the live range and honors cancellation', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="draft" value="TR-819 ready" style="box-sizing:border-box;width:280px;height:36px;'
        + 'padding:0 8px;border:2px solid;font:20px monospace"><output id="edits"></output>';
      const field = document.querySelector<HTMLInputElement>('#draft')!;
      field.focus();
      field.setSelectionRange(0, 0);
      field.addEventListener('mousedown', event => event.preventDefault(), { once: true });
      field.addEventListener('input', () => document.querySelector('#edits')!.append('edit'));
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'draft')!;
    expect(ref).toEqual(expect.stringMatching(/^e\d+$/));
    const from = { x: 12, y: 18 }, to = { x: 82, y: 18 };
    const drag = (start: typeof from, end: typeof to) =>
      send('drag', { page, ref, point: start, drop: { ref, point: end } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const draft = fixture.page.locator('#draft');
    const range = () => draft.evaluate((field: HTMLInputElement) => [field.selectionStart, field.selectionEnd, field.selectionDirection]);
    expect(await drag(from, to)).toMatchObject({ status: 'error' });
    expect((await range()).slice(0, 2)).toEqual([0, 0]);
    const selected = await drag(from, to);
    expect(selected, JSON.stringify(selected.error)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await range()).toEqual([0, 6, 'forward']);
    expect(await drag(to, from)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await range()).toEqual([0, 6, 'backward']);
    expect(await draft.inputValue()).toBe('TR-819 ready');
    expect(await fixture.page.locator('#edits').textContent()).toBe('');
  }, 120_000);

  it('ordinary: a rich editor can veto selectstart before a point drag changes its range', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="note" contenteditable="true" style="font:20px/32px monospace">Dock <strong>west</strong> now.</div>'
        + '<output></output>';
      const note = document.querySelector<HTMLElement>('#note')!, log = document.querySelector('output')!;
      const selection = document.getSelection()!, first = note.firstChild!, last = note.lastChild!;
      note.focus();
      selection.collapse(first, 2);
      note.addEventListener('selectstart', event => {
        log.value += `offered:${event.cancelable}:${selection.anchorOffset}|`;
      });
      note.addEventListener('selectstart', event => event.preventDefault(), { once: true });
      note.addEventListener('pointerup', () => { log.value += `up:${selection.toString()}|`; });
      note.addEventListener('input', () => { log.value += 'edit|'; });
      const box = note.getBoundingClientRect(), range = document.createRange();
      const at = (node: Node, offset: number) => {
        range.setStart(node, offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        return { x: rect.left - box.left + 0.1, y: rect.top - box.top + rect.height / 2 };
      };
      return { from: at(first, 0), to: at(last, 4) };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = (shift = false) => send('drag', { page, selector: '#note', point: points.from,
      ...(shift ? { drag_modifiers: ['Shift'] } : {}),
      drop: { selector: '#note', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await fixture.page.evaluate(() => getSelection()!.anchorOffset)).toBe(2);
    expect(await log.textContent()).toBe('offered:true:2|up:|');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await log.textContent()).toBe('offered:true:2|up:|offered:true:2|up:Dock west now|');
    await fixture.page.locator('#note').evaluate(node => getSelection()!.collapse(node.firstChild!, 2));
    expect(await drag(true)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await fixture.page.evaluate(() => [getSelection()!.anchorOffset, getSelection()!.toString()])).toEqual([2, 'ck west now']);
    expect(await fixture.page.locator('#note').innerHTML()).toBe('Dock <strong>west</strong> now.');
  }, 120_000);

  it('ordinary: a point drag moves selected text within a textarea with one Undo and Redo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<textarea id="note" maxlength="15" style="box-sizing:border-box;width:380px;height:80px;'
        + 'font:20px/32px monospace;border:2px solid;padding:8px">Dock: east west</textarea><output></output>';
      const note = document.querySelector<HTMLTextAreaElement>('#note')!, log = document.querySelector('output')!;
      note.focus();
      note.setSelectionRange(5, 10);
      note.addEventListener('beforeinput', event => {
        if (note.hasAttribute('data-veto') && event.inputType === 'insertFromDrop') event.preventDefault();
      });
      note.addEventListener('input', event => { log.value += `${(event as InputEvent).inputType}:${note.value}|`; });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#note', point: { x: 106, y: 22 },
      drop: { selector: '#note', point: { x: 191, y: 22 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const note = fixture.page.locator('#note'), log = fixture.page.locator('output');
    const state = () => note.evaluate((field: HTMLTextAreaElement) => [field.value, field.selectionStart, field.selectionEnd]);
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await state()).toEqual(['Dock: west east', 10, 15]);
    expect(await log.textContent()).toBe('deleteByDrag:Dock: west|insertFromDrop:Dock: west east|');
    const modifier = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta' : 'Control');
    const press = (key: string) => send('press', { page, selector: '#note', key });
    expect(await press(`${modifier}+z`)).toMatchObject({ status: 'ok' });
    expect(await note.inputValue()).toBe('Dock: east west');
    expect(await press(`${modifier}+Shift+z`)).toMatchObject({ status: 'ok' });
    expect(await note.inputValue()).toBe('Dock: west east');
    expect(await log.textContent()).toBe('deleteByDrag:Dock: west|insertFromDrop:Dock: west east|'
      + 'historyUndo:Dock: east west|historyRedo:Dock: west east|');
    expect(await press(`${modifier}+z`)).toMatchObject({ status: 'ok' });
    await note.evaluate((field: HTMLTextAreaElement) => {
      field.setSelectionRange(5, 10);
      field.setAttribute('data-veto', '');
    });
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await state()).toEqual(['Dock: east west', 5, 10]);
  }, 120_000);

  it('ordinary: Control-drag copies text from the live selection within one textarea', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<textarea id="draft" style="box-sizing:border-box;width:380px;height:80px;'
        + 'font:20px/32px monospace;border:2px solid;padding:8px">Slot: north west</textarea><output></output>';
      const draft = document.querySelector<HTMLTextAreaElement>('#draft')!, log = document.querySelector('output')!;
      draft.focus();
      draft.setSelectionRange(11, 16);
      draft.addEventListener('pointerdown', () => { log.value += 'press|'; });
      draft.addEventListener('input', event => { log.value += (event as InputEvent).inputType + '|'; });
      draft.addEventListener('dragend', event => { log.value += (event as DragEvent).dataTransfer!.dropEffect + '|'; });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = (x: number) => send('drag', { page, selector: '#draft', point: { x, y: 22 }, drag_modifiers: ['Control'],
      drop: { selector: '#draft', point: { x: 70, y: 22 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const draft = fixture.page.locator('#draft'), log = fixture.page.locator('output');
    expect(await drag(30)).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await draft.evaluate((field: HTMLTextAreaElement) => [field.value, field.selectionStart, field.selectionEnd]))
      .toEqual(['Slot: north west', 11, 16]);
    expect(await log.textContent()).toBe('');
    expect(await drag(178)).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await draft.inputValue()).toBe('Slot: west north west');
    expect(await log.textContent()).toBe('press|insertFromDrop|copy|');
    const undo = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+z' : 'Control+z');
    expect(await send('press', { page, selector: '#draft', key: undo })).toMatchObject({ status: 'ok' });
    expect(await draft.inputValue()).toBe('Slot: north west');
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

  it('positioned pointer gestures use native scrollbar tracks and thumbs', async () => {
    const visible = await createReviewedBrowserFixture('about:blank', { visibleScrollbars: true });
    const mount = () => visible.page.evaluate(() => {
      document.body.innerHTML = '<style>.pane{box-sizing:border-box;overflow:auto;width:300px;height:180px;border:2px solid}'
        + '.pane::-webkit-scrollbar{width:16px;height:16px}.pane::-webkit-scrollbar-thumb{background:#345}'
        + '#vertical>div{height:1056px}#horizontal>div{width:1200px}</style><button id="prior">Prior</button>'
        + '<div id="vertical" class="pane" tabindex="0"><div>Queue</div></div>'
        + '<div id="horizontal" class="pane" tabindex="0"><div>Timeline</div></div><output></output>';
      const out = document.querySelector('output')!;
      for (const id of ['vertical', 'horizontal']) {
        const pane = document.getElementById(id)!;
        let held = false;
        pane.addEventListener('pointerdown', () => { held = true; });
        pane.addEventListener('pointerup', () => { held = false; });
        pane.addEventListener('click', () => { out.value += 'click '; });
        pane.addEventListener('scroll', () => {
          if (pane.scrollLeft > 0 && pane.scrollLeft < 600 && held && !out.value.includes('held ')) out.value += 'held ';
        });
        pane.addEventListener('scrollend', () => { out.value += `${id}:${pane.scrollTop},${pane.scrollLeft} `; });
      }
      document.getElementById('prior')!.focus();
    });
    try {
      const reviewed = await open('reviewed', '/keys', target, visible);
      await mount();
      const handle = String((await reviewed.inspect({})).outputs!.page);
      const click = await reviewed.send('click', { page: handle, selector: '#vertical', click_point: { x: 290, y: 140 } });
      expect(click).toMatchObject({ status: 'ok' });
      expect(await visible.page.locator('output').textContent()).toBe('vertical:154,0 ');
      expect(await visible.page.evaluate(() => document.activeElement?.id)).toBe('vertical');

      await mount();
      // 2026-12-20 — Chrome sends a scrollbar press to the panes it last drew. A press that comes before it has
      //   drawn the panes mount() just built goes to the pane they replaced: this pane gets the pointer events and
      //   never scrolls, however long the poll below waits. Pressed 30 times here without the wait, 14 never
      //   scrolled; with it, 30 of 30 did. The press came 1–6 ms after that frame began, a margin a loaded
      //   machine lost (the Chrome lane on an M5; 26.12.14's step 5). Wait two frames: Chrome begins the second
      //   once the first is in place.
      await visible.page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const box = (await visible.page.locator('#vertical').boundingBox())!;
      await visible.page.keyboard.down('Shift');
      try { await visible.page.mouse.click(box.x + 290, box.y + 140); }
      finally { await visible.page.keyboard.up('Shift'); }
      const output = visible.page.locator('output');
      // The track's own scroll takes about 0.2 s; 5 s leaves a slow machine room.
      await expect.poll(() => output.textContent(), { timeout: 5_000 }).toMatch(/^vertical:\d+,0 $/);
      const native = await output.textContent();
      await mount();
      expect(await reviewed.send('click', { page: handle, selector: '#vertical', click_point: { x: 290, y: 140 },
        click_modifiers: ['Shift'] })).toMatchObject({ status: 'ok' });
      expect(await output.textContent()).toBe(native);

      const ordinary = await open('ordinary', '/keys', target, visible);
      await mount();
      const page = String((await ordinary.inspect({})).outputs!.page);
      const drag = await ordinary.send('drag', { page, selector: '#horizontal', point: { x: 36, y: 170 },
        drop: { selector: '#horizontal', point: { x: 184, y: 170 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
      expect(drag).toMatchObject({ status: 'ok', outputs: { dragged: true } });
      expect(await visible.page.locator('output').textContent()).toBe('held horizontal:0,600 ');
      expect(await visible.page.evaluate(() => document.activeElement?.id)).toBe('horizontal');
    } finally {
      await visible.close();
    }
  }, 120_000);

  it('ordinary: Tab follows native visual reading flow when flex lines are reversed', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>#cards{display:flex;width:240px;gap:10px;reading-flow:flex-visual}'
        + '#cards button{flex:0 0 100px;height:36px}</style><button id="begin">Begin</button>'
        + '<div id="cards"><button id="one">One</button><button id="two">Two</button>'
        + '<button id="three">Three</button><button id="four">Four</button></div>';
    });
    const page = String((await inspect({})).outputs!.page);
    const begin = fixture.page.locator('#begin');
    const focused = () => fixture.page.evaluate(() => document.activeElement?.id);
    for (const flow of ['row wrap-reverse', 'row-reverse wrap', 'row-reverse wrap-reverse']) {
      await fixture.page.locator('#cards').evaluate((element, value) => { element.style.flexFlow = value; }, flow);
      await begin.focus();
      await fixture.page.keyboard.press('Tab');
      const native = await focused();
      expect(native).toBe(flow === 'row wrap-reverse' ? 'three' : flow === 'row-reverse wrap' ? 'two' : 'four');
      await begin.focus();
      expect(await send('press', { page, selector: '#begin', key: 'Tab' })).toMatchObject({ status: 'ok' });
      expect(await focused()).toBe(native);
    }
  }, 120_000);

  it('ordinary: Tab continues from a focus stop that is removed or disabled during keydown', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const mount = (disable: boolean) => fixture.page.evaluate(disable => {
      document.body.innerHTML = '<button id="begin">Begin</button><button id="prior">Prior</button>'
        + '<button id="temporary">Temporary</button><button id="next">Next</button><output></output>';
      const origin = document.querySelector<HTMLButtonElement>('#temporary')!, out = document.querySelector('output')!;
      origin.addEventListener('keydown', event => {
        if (event.key !== 'Tab') return;
        if (disable) origin.disabled = true;
        else origin.remove();
      });
      document.addEventListener('keyup', event => {
        out.value = (event.target as HTMLElement).id;
      }, { once: true });
      origin.focus();
    }, disable);
    for (const disable of [false, true]) {
      for (const [key, expected] of [['Tab', 'next'], ['Shift+Tab', 'prior']]) {
        await mount(disable);
        const page = String((await inspect({})).outputs!.page);
        expect(await send('press', { page, selector: '#temporary', key })).toMatchObject({ status: 'ok' });
        expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe(expected);
        expect(await fixture.page.locator('output').textContent()).toBe(expected);
        if (disable) expect(await fixture.page.locator('#temporary').isDisabled()).toBe(true);
        else expect(await fixture.page.locator('#temporary').count()).toBe(0);
      }
    }
  }, 120_000);

  it('ordinary: a native resize grip honors cancellation and preserves the field selection', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<textarea id="note" style="box-sizing:border-box;width:280px;height:120px;'
        + 'min-height:60px;border:2px solid;resize:vertical">Keep tide notes</textarea>';
      const note = document.querySelector<HTMLTextAreaElement>('#note')!;
      const seen = document.createElement('output');
      document.body.append(seen);
      let held = false;
      note.addEventListener('pointerdown', () => { held = true; });
      note.addEventListener('pointerup', () => { held = false; });
      new ResizeObserver(() => {
        if (held) seen.value += `${note.offsetHeight} `;
      }).observe(note);
      note.focus({ preventScroll: true });
      note.setSelectionRange(3, 3);
      note.addEventListener('mousedown', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const note = fixture.page.locator('#note');
    const layout = () => note.evaluate((field: HTMLTextAreaElement) =>
      [field.offsetWidth, field.offsetHeight, field.selectionStart, field.selectionEnd, field.value]);
    const drag = () => send('drag', { page, selector: '#note', point: { x: 276, y: 116 },
      drop: { selector: '#note', point: { x: 276, y: 72 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await layout()).toEqual([280, 120, 3, 3, 'Keep tide notes']);
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { resized: true } });
    expect(await layout()).toEqual([280, 76, 3, 3, 'Keep tide notes']);
    const heldSizes = ((await fixture.page.locator('output').textContent()) ?? '').trim().split(' ').map(Number);
    expect(heldSizes.some(height => height > 76 && height < 120)).toBe(true);
    expect(heldSizes.at(-1)).toBe(76);
  }, 120_000);

  it('ordinary: a rejected rich-text move preserves the original nodes and undo history', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      const style = 'display:block;width:280px;height:44px;padding:0 8px;border:2px solid;font:20px/32px monospace';
      document.body.innerHTML = '<div id="origin" contenteditable style="' + style + ';white-space:pre">'
        + 'Ref <b>RK-</b>231 available</div><textarea id="destination" style="margin-top:30px;' + style + '">To </textarea>';
      const origin = document.querySelector<HTMLElement>('#origin')!;
      const bold = origin.querySelector('b')!;
      // The listener must survive rollback along with the markup.
      bold.addEventListener('click', () => { origin.dataset.restoredNode = 'true'; });
      origin.focus({ preventScroll: true });
      getSelection()!.collapse(origin.lastChild!, origin.lastChild!.textContent!.length);
      document.execCommand('insertText', false, '!');
      getSelection()!.setBaseAndExtent(bold.firstChild!, 0, bold.nextSibling!, 3);
      document.querySelector('#destination')!.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const result = await send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(result).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await origin.innerHTML()).toBe('Ref <b>RK-</b>231 available!');
    expect(await destination.inputValue()).toBe('To ');
    await origin.locator('b').evaluate(node => (node as HTMLElement).click());
    expect(await origin.getAttribute('data-restored-node')).toBe('true');
    await origin.evaluate(node => {
      node.focus({ preventScroll: true });
      document.execCommand('undo');
    });
    expect(await origin.innerHTML()).toBe('Ref <b>RK-</b>231 available');
  }, 120_000);

  it('ordinary: a point drag between distinct controls names the canvas and honors its endpoints', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="source" draggable="true" style="width:160px;height:44px">Dock label</div>'
        + '<canvas id="board" width="280" height="120" aria-label="Dock grid" style="display:block;margin-top:24px"></canvas>'
        + '<output></output>';
      const source = document.querySelector('#source')!;
      const board = document.querySelector('#board')!;
      const output = document.querySelector('output')!;
      source.addEventListener('pointerdown', event => {
        const pointer = event as PointerEvent, rect = source.getBoundingClientRect();
        output.value += 'start ' + [Math.round(pointer.clientX - rect.left), Math.round(pointer.clientY - rect.top)].join(',') + ' ';
      });
      source.addEventListener('dragstart', event => (event as DragEvent).dataTransfer!.setData('text/plain', 'DK-38'));
      board.addEventListener('dragover', event => event.preventDefault());
      board.addEventListener('drop', event => {
        const drop = event as DragEvent, rect = board.getBoundingClientRect();
        event.preventDefault();
        output.value += 'drop ' + [Math.round(drop.clientX - rect.left), Math.round(drop.clientY - rect.top)].join(',')
          + ' ' + drop.dataTransfer!.getData('text/plain');
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const outline = outlinePage(htmlOf(opening));
    const ref = outline.controls.find(control => control.field === 'id:source')?.ref;
    const dropRef = outline.controls.find(control => control.field === 'id:board')?.ref;
    expect(ref).toMatch(/^e\d+$/);
    expect(dropRef).toMatch(/^e\d+$/);
    expect(outline.shown.some(line => line.includes('Dock grid') && line.includes(dropRef!))).toBe(true);
    const drag = (x: number) => send('drag', {
      page, ref, point: { x: 30, y: 15 }, drop: { ref: dropRef, point: { x, y: 83 } },
    }, BRIDGE_DRAG_OUTPUT_KEYS);
    const trace = () => fixture.page.locator('output').textContent();
    expect(await drag(281)).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await trace()).toBe('');
    const applied = await drag(212);
    expect(applied, (applied.error?.message ?? '') + ' Browser events ' + await trace()).toMatchObject({
      status: 'ok', outputs: { dropped: true },
    });
    expect(await trace()).toBe('start 30,15 drop 212,83 DK-38');
  }, 120_000);

  it('ordinary: a read-only selection negotiates a copy into an editable field', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      const style = 'display:block;width:320px;height:44px;padding:0 8px;border:2px solid;font:20px/32px monospace';
      document.body.innerHTML = '<input id="origin" readonly value="Permit RT-26 ready" style="' + style + '">'
        + '<textarea id="destination" style="margin-top:24px;' + style + '">Review </textarea><output></output>';
      const origin = document.querySelector<HTMLInputElement>('#origin')!;
      const destination = document.querySelector('textarea')!;
      const output = document.querySelector('output')!;
      origin.focus();
      origin.setSelectionRange(7, 12);
      origin.addEventListener('dragstart', event => { event.dataTransfer!.effectAllowed = 'move'; }, { once: true });
      destination.addEventListener('drop', event => { output.value += 'drop:' + event.dataTransfer!.dropEffect + ' '; });
      destination.addEventListener('input', event => { output.value += (event as InputEvent).inputType + ' '; });
      origin.addEventListener('dragend', event => { output.value += 'end:' + event.dataTransfer!.dropEffect + ' '; });
    });
    const page = String((await inspect({})).outputs!.page);
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const output = fixture.page.locator('output');
    const drag = () => send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await output.textContent()).toBe('end:none ');
    expect(await destination.inputValue()).toBe('Review ');
    const positioned = await send('drag', {
      page, selector: '#origin', point: { x: 106, y: 20 }, drop: { selector: '#destination', point: { x: 160, y: 20 } },
    }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(positioned, (positioned.error?.message ?? '') + ' Browser events ' + await output.textContent())
      .toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await output.textContent()).toBe('end:none drop:copy insertFromDrop end:copy ');
    expect(await destination.inputValue()).toBe('Review RT-26');
    expect(await origin.inputValue()).toBe('Permit RT-26 ready');
  }, 120_000);

  it('ordinary: a rejected editable move preserves its source text', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      const style = 'display:block;width:280px;height:36px;padding:0 8px;border:2px solid;font:20px monospace';
      document.body.innerHTML = '<input id="origin" value="Keep RN-231 end" style="' + style + '">'
        + '<textarea id="destination" maxlength="4" style="margin-top:30px;' + style + '">To </textarea>';
      const origin = document.querySelector<HTMLInputElement>('#origin')!;
      origin.focus({ preventScroll: true });
      origin.setSelectionRange(5, 11);
    });
    const page = String((await inspect({})).outputs!.page);
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const drag = () => send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'error' });
    expect(await origin.inputValue()).toBe('Keep RN-231 end');
    expect(await destination.inputValue()).toBe('To ');
    await destination.evaluate(node => {
      node.removeAttribute('maxlength');
      node.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    expect(await drag()).toMatchObject({ status: 'error' });
    expect(await origin.inputValue()).toBe('Keep RN-231 end');
    expect(await destination.inputValue()).toBe('To ');
    expect(await origin.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([5, 11]);
  }, 120_000);

  it('ordinary: Undo and Redo pair a rich-text move with its native insertion until the source changes', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const modifier = await fixture.page.evaluate(() => {
      const style = 'display:block;width:280px;height:44px;padding:0 8px;border:2px solid;font:20px/32px monospace';
      document.body.innerHTML = '<div id="origin" contenteditable style="' + style + ';white-space:pre">'
        + 'Ref <b>RK-</b>231 available</div><textarea id="destination" style="margin-top:30px;' + style + '">To </textarea>';
      const origin = document.querySelector<HTMLElement>('#origin')!;
      const bold = origin.querySelector('b')!;
      bold.addEventListener('click', () => { document.body.dataset.originalNode = 'yes'; });
      origin.focus({ preventScroll: true });
      getSelection()!.setBaseAndExtent(bold.firstChild!, 0, bold.nextSibling!, 3);
      return navigator.platform.startsWith('Mac') ? 'Meta+' : 'Control+';
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const targets = (capture: typeof opening) => browserInteractionTargets(htmlOf(capture), { whole: true, truncated: false });
    const sourceRef = refFor(htmlOf(opening), 'origin');
    const offered = targets(opening);
    expect(isBrowserInteractionTargets(offered)).toBe(true);
    expect(offered.items.find(item => item.ref === sourceRef)).toMatchObject({ actions: ['type', 'click', 'drag'], drag_selection: true });
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const press = (key: string) => send('press', { page, selector: '#destination', key });
    const drafts = async () => [await origin.innerHTML(), await destination.inputValue()];
    const before = ['Ref <b>RK-</b>231 available', 'To '];
    const moved = ['Ref  available', 'To RK-231'];

    expect(await send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await drafts()).toEqual(moved);
    expect(targets(await inspect({})).items.find(item => item.ref === sourceRef)?.actions).toEqual(['type']);
    await origin.evaluate(node => node.addEventListener('beforeinput', event => event.preventDefault(), { once: true }));
    expect(await press(modifier + 'z')).toMatchObject({ status: 'ok' });
    expect(await drafts()).toEqual(moved);
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await drafts()).toEqual(before);
    await origin.locator('b').evaluate(node => (node as HTMLElement).click());
    expect(await fixture.page.locator('body').getAttribute('data-original-node')).toBe('yes');
    expect(await press(modifier + 'Shift+z')).toMatchObject({ status: 'ok' });
    expect(await drafts()).toEqual(moved);
    await origin.evaluate(node => node.append(' revised'));
    await press(modifier + 'z');
    expect(await drafts()).toEqual(['Ref  available revised', 'To ']);
  }, 120_000);

  it('ordinary: a plain-field move shares one shortcut and preserves earlier native history', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const modifier = await fixture.page.evaluate(() => {
      const style = 'display:block;width:280px;height:44px;padding:0 8px;border:2px solid;font:20px/32px monospace';
      document.body.innerHTML = '<input id="origin" value="Ref UA-238" style="' + style
        + '"><textarea id="destination" style="margin-top:30px;' + style + '">To </textarea>';
      const origin = document.querySelector<HTMLInputElement>('#origin')!;
      origin.focus();
      origin.setSelectionRange(10, 10);
      document.execCommand('insertText', false, ' ready');
      origin.setSelectionRange(4, 10);
      return navigator.platform.startsWith('Mac') ? 'Meta+' : 'Control+';
    });
    const page = String((await inspect({})).outputs!.page);
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const drafts = async () => [await origin.inputValue(), await destination.inputValue()];
    expect(await send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await drafts()).toEqual(['Ref  ready', 'To UA-238']);
    await origin.evaluate(node => node.addEventListener('beforeinput', event => event.preventDefault(), { once: true }));
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await drafts()).toEqual(['Ref  ready', 'To UA-238']);
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await drafts()).toEqual(['Ref UA-238 ready', 'To ']);
    expect(await send('press', { page, selector: '#origin', key: modifier + 'Shift+z' })).toMatchObject({ status: 'ok' });
    expect(await drafts()).toEqual(['Ref  ready', 'To UA-238']);
    await fixture.page.keyboard.press(modifier + 'z');
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await drafts()).toEqual(['Ref UA-238', 'To ']);
  }, 120_000);

  it('ordinary: a formatted rich move rolls back on veto and supports one Undo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const modifier = await fixture.page.evaluate(() => {
      const style = 'display:block;width:280px;height:44px;padding:0 8px;border:2px solid;font:20px/32px monospace';
      document.body.innerHTML = '<div id="origin" contenteditable style="' + style
        + '">Ref <b data-local="original">HM-416</b> held</div><div id="destination" contenteditable style="margin-top:30px;'
        + style + '">To </div><output></output>';
      const origin = document.querySelector<HTMLElement>('#origin')!;
      const destination = document.querySelector<HTMLElement>('#destination')!;
      destination.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
      destination.addEventListener('drop', event => {
        document.querySelector('output')!.value = event.dataTransfer!.getData('text/html');
      });
      origin.focus();
      getSelection()!.selectAllChildren(origin.querySelector('b')!);
      return navigator.platform.startsWith('Mac') ? 'Meta+' : 'Control+';
    });
    const page = String((await inspect({})).outputs!.page);
    const origin = fixture.page.locator('#origin');
    const destination = fixture.page.locator('#destination');
    const drag = () => send('drag', { page, selector: '#origin', drop: { selector: '#destination' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    const original = 'Ref <b data-local="original">HM-416</b> held';
    expect(await origin.innerHTML()).toBe(original);
    expect(await destination.innerHTML()).toBe('To ');
    await origin.evaluate(node => {
      node.focus();
      getSelection()!.selectAllChildren(node.querySelector('b')!);
    });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await fixture.page.locator('output').textContent()).toBe('<b>HM-416</b>');
    expect(await origin.textContent()).toBe('Ref  held');
    expect(await destination.locator('b').textContent()).toBe('HM-416');
    expect(await send('press', { page, selector: '#destination', key: modifier + 'z' })).toMatchObject({ status: 'ok' });
    expect(await origin.innerHTML()).toBe(original);
    expect(await destination.innerHTML()).toBe('To ');
  }, 120_000);

  it('ordinary: a move inside one editor rebases the drop caret and pairs its undo and redo', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const modifier = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="editor" contenteditable style="width:320px;font:20px/32px monospace;white-space:pre-wrap">'
        + '<span id="line" style="display:block">A7 cleared</span></div>';
      const editor = document.querySelector<HTMLElement>('#editor')!;
      editor.focus();
      const text = editor.querySelector('#line')!.firstChild!;
      getSelection()!.setBaseAndExtent(text, 0, text, 2);
      const veto = (event: Event) => {
        if ((event as InputEvent).inputType !== 'insertFromDrop') return;
        event.preventDefault();
        editor.removeEventListener('beforeinput', veto);
      };
      editor.addEventListener('beforeinput', veto);
      return navigator.platform.startsWith('Mac') ? 'Meta+' : 'Control+';
    });
    // Use the same text node for both carets. The insertion offset changes
    // when the selected prefix is removed, and must change again on Redo.
    const page = String((await inspect({})).outputs!.page);
    const editor = fixture.page.locator('#editor');
    const drag = () => send('drag', { page, selector: '#line', drop: { selector: '#editor' } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await editor.textContent()).toBe('A7 cleared');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await editor.textContent()).toBe(' clearedA7');
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await editor.textContent()).toBe('A7 cleared');
    expect(await send('press', { page, selector: '#editor', key: modifier + 'Shift+z' })).toMatchObject({ status: 'ok' });
    expect(await editor.textContent()).toBe(' clearedA7');
    await fixture.page.keyboard.press(modifier + 'z');
    expect(await editor.textContent()).toBe('A7 cleared');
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

  it('ordinary: visible pointer text exposes a click target as a custom menu opens', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main><div id="choice" style="cursor:pointer"><span>Delivery choices</span></div>'
        + '<div id="options" style="cursor:pointer" hidden><div>Spruce</div><div>Oak</div></div>'
        + '<div style="cursor:pointer" aria-disabled="true"><span>Unavailable choice</span></div>'
        + '<div style="cursor:pointer;pointer-events:none">Nonreceiving label</div>'
        + '<button style="cursor:pointer"><span>Native button</span></button>'
        + '<span>Plain text</span><output></output></main>';
      const options = document.querySelector<HTMLElement>('#options')!;
      const result = document.querySelector('output')!;
      document.querySelector('#choice')!.addEventListener('click', () => { options.hidden = false; });
      options.addEventListener('click', event => {
        result.value = (event.target as Element).textContent ?? '';
        options.hidden = true;
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const pointers = (capture: typeof opening) => {
      const targets = browserInteractionTargets(htmlOf(capture), { whole: true, truncated: false });
      expect(isBrowserInteractionTargets(targets)).toBe(true);
      return targets.items.filter(item => item.pointer_hint);
    };
    const initial = pointers(opening);
    expect(initial).toEqual([expect.objectContaining({ label: 'Delivery choices', actions: ['click'] })]);
    expect(outlinePage(htmlOf(opening)).shown.join('\n')).toContain('[pointer target: Delivery choices](' + initial[0]!.ref + ')');
    expect(await send('click', { page, ref: initial[0]!.ref })).toMatchObject({ status: 'ok', outputs: { clicked: true } });

    const expanded = pointers(await inspect({}));
    expect(expanded.map(item => item.label)).toEqual(['Delivery choices', 'Spruce', 'Oak']);
    const spruce = expanded.find(item => item.label === 'Spruce')!;
    expect(await send('click', { page, ref: spruce.ref })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await fixture.page.locator('output').textContent()).toBe('Spruce');
    expect(pointers(await inspect({})).map(item => item.label)).toEqual(['Delivery choices']);
  }, 120_000);

  it('ordinary: a press on an unselected atomic phrase can copy it in the same drag', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>em {display:inline-block;font:20px/32px monospace;user-select:all}</style>'
        + '<p>Copy <em id="phrase">West <b>quay</b></em></p>'
        + '<div id="tray" style="width:250px;height:60px"></div><button id="save"><em>Save</em></button><output></output>';
      const phrase = document.querySelector('#phrase')!, tray = document.querySelector('#tray')!;
      const log = document.querySelector('output')!;
      for (const name of ['pointerdown', 'selectstart', 'dragstart', 'pointercancel', 'pointerup', 'click', 'dragend']) {
        phrase.addEventListener(name, event => {
          log.value += name + (name === 'dragstart' ? ':' + getSelection()!.toString()
            : name === 'dragend' ? ':' + (event as DragEvent).dataTransfer!.dropEffect : '') + '|';
        });
      }
      tray.addEventListener('dragover', event => event.preventDefault());
      tray.addEventListener('drop', event => {
        event.preventDefault();
        const transfer = (event as DragEvent).dataTransfer!;
        log.value += 'drop:' + transfer.getData('text/plain') + ':' + transfer.dropEffect + '|';
      });
      phrase.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page), html = htmlOf(opening);
    const ref = refFor(html, 'phrase')!;
    const targets = browserInteractionTargets(html, { whole: true, truncated: false });
    expect(isBrowserInteractionTargets(targets)).toBe(true);
    expect(targets.items.filter(item => item.select_all_text)).toEqual([
      expect.objectContaining({ ref, label: 'West quay', actions: ['drag'] }),
    ]);
    expect(outlinePage(html).shown.join('\n')).toContain(`[em: West quay](${ref} #phrase) [selects as a unit]`);
    const drag = () => send('drag', { page, ref, point: { x: 28, y: 16 },
      drop: { selector: '#tray', point: { x: 100, y: 20 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('pointerdown|selectstart|pointerup|');
    expect(await fixture.page.evaluate(() => getSelection()!.isCollapsed)).toBe(true);
    await log.evaluate((node: HTMLOutputElement) => { node.value = ''; });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dropped: true } });
    expect(await log.textContent()).toBe('pointerdown|selectstart|dragstart:West quay|pointercancel|drop:West quay:copy|dragend:copy|');
    expect(await fixture.page.locator('#phrase').innerHTML()).toBe('West <b>quay</b>');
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
    await input.evaluate((field: HTMLInputElement) => {
      const panel = document.createElement('div');
      panel.style.cssText = 'transform:scale(1.25);transform-origin:top left';
      field.replaceWith(panel);
      panel.append(field);
    });
    expect(await click(190, 10)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4.2');
    expect((await events.textContent())?.endsWith('mousedown:4 input:4.2 pointerup:4.2 mouseup:4.2 change:4.2 click:4.2 ')).toBe(true);
    await fixture.page.addStyleTag({ content: '#count::-webkit-inner-spin-button { display: none }' });
    expect(await click(190, 10)).toMatchObject({ status: 'ok' });
    expect(await input.inputValue()).toBe('4.2');
    expect((await events.textContent())?.match(/change:/g)).toHaveLength(3);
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

  it('ordinary: Space on a conventional select respects the keypress veto and activation boundary', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const url = base + '/keys?space-picker';
    await fixture.page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>'
      + '<select id="lane" aria-label="Lane" autofocus><option>North</option><option>South</option></select>'
      + '<script>document.querySelector("select").addEventListener("keypress", event => event.preventDefault(), { once: true });</script>' }));
    try {
      await fixture.page.goto(url);
      const page = String((await inspect({})).outputs!.page);
      const lane = fixture.page.locator('#lane');
      const space = () => send('press', { page, selector: '#lane', key: 'Space' });
      expect(await space()).toMatchObject({ status: 'ok' });
      expect(await space()).toMatchObject({ status: 'error', error: {
        code: 'value_not_applied', message: 'Opening this native dropdown requires a user gesture in this tab.',
      } });
      expect(await lane.evaluate(node => node.matches(':open'))).toBe(false);
      expect(await lane.inputValue()).toBe('North');
    } finally {
      await fixture.page.unroute(url);
    }
  }, 120_000);

  it('ordinary: ArrowDown selects and reveals the next native multi-select option within the listbox', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>body{height:1200px}option{line-height:normal}</style>'
        + '<div id="pane" style="height:120px;overflow:auto"><select id="routes" size="3" multiple>'
        + ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((name, index) => '<option'
          + (index === 2 ? ' selected' : '') + '>' + name + '</option>').join('')
        + '</select><div style="height:300px"></div></div><output></output>';
      const list = document.querySelector('select')!, log = document.querySelector('output')!;
      for (const kind of ['keydown', 'input', 'change', 'keyup', 'scrollend']) {
        // The native scroll offset can change on either side of keyup.
        list.addEventListener(kind, () => {
          const offset = kind === 'scrollend' ? `:${list.scrollTop}` : '';
          log.value += `${kind}:${list.value}${offset} `;
        });
      }
      list.focus();
      list.scrollTop = 0;
    });
    const output = fixture.page.locator('output');
    await setup();
    await fixture.page.keyboard.press('ArrowDown');
    await expect.poll(() => output.textContent()).toMatch(/scrollend:Four:[1-9]\d*/);
    const native = await output.textContent();
    expect(native).toMatch(/^keydown:Three input:Four change:Four keyup:Four scrollend:Four:[1-9]\d* $/);
    await setup();
    const page = String((await inspect({})).outputs!.page);
    expect(await send('press', { page, selector: '#routes', key: 'ArrowDown' })).toMatchObject({ status: 'ok' });
    await expect.poll(() => output.textContent()).toBe(native);
    expect(await fixture.page.locator('#pane').evaluate(node => [node.scrollTop, scrollY])).toEqual([0, 0]);
  }, 120_000);

  it('ordinary: Shift+Space toggles and reveals a noncontiguous listbox option after the native scroll', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>body{height:1200px}</style>'
        + '<div id="pane" style="height:140px;overflow:auto"><select id="routes" size="3" multiple>'
        + ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'].map((name, index) => '<option'
          + (index === 1 ? ' selected' : '') + '>' + name + '</option>').join('')
        + '</select><div style="height:300px"></div></div><output></output>';
      const list = document.querySelector('select')!, log = document.querySelector('output')!;
      for (const kind of ['input', 'change']) {
        list.addEventListener(kind, () => log.append(kind + ':' + [...list.selectedOptions].map(option => option.value).join(',') + ' '));
      }
      list.focus();
      list.scrollTop = 0;
    });
    const list = fixture.page.locator('#routes'), receipt = fixture.page.locator('output');
    const state = () => list.evaluate((control: HTMLSelectElement) => {
      const option = control.options[4]!.getBoundingClientRect();
      const start = control.getBoundingClientRect().top + control.clientTop;
      return { visible: option.top >= start - 1 && option.bottom <= start + control.clientHeight + 1,
        selected: [...control.selectedOptions].map(option => option.value),
        outer: scrollY, pane: document.getElementById('pane')!.scrollTop };
    });
    const move = await fixture.page.evaluate(() => navigator.platform.startsWith('Mac') ? 'Meta+ArrowDown' : 'Control+ArrowDown');
    const keys = [move, move, move, 'Shift+Space'];
    const expected = { visible: true, selected: ['Two', 'Five'], outer: 0, pane: 0 };
    await setup();
    for (const key of keys) await fixture.page.keyboard.press(key);
    await expect.poll(state).toEqual(expected);
    const native = await receipt.textContent();
    expect(native).toBe('input:Two,Five change:Two,Five ');

    await setup();
    const page = String((await inspect({})).outputs!.page);
    const press = (key: string) => send('press', { page, selector: '#routes', key });
    for (const key of keys) expect(await press(key)).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(expected);
    expect(await receipt.textContent()).toBe(native);
    await list.evaluate(node => node.addEventListener('keypress', event => event.preventDefault(), { once: true }));
    expect(await press('Shift+Space')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual(expected);
    expect(await receipt.textContent()).toBe(native);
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

  it('ordinary: a point and arrow edit the intended date segment and refuse an ambiguous layout', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="before">Review</button><input id="date" type="date" value="2026-04-17"'
        + ' style="box-sizing:border-box;width:320px;height:40px;font:24px monospace;padding:0 18px;border:2px solid">';
      document.querySelector<HTMLElement>('#before')!.focus();
    });
    const language = await fixture.browser.serviceWorkers()[0]!.evaluate(() =>
      (globalThis as unknown as { chrome: { i18n: { getUILanguage(): string } } }).chrome.i18n.getUILanguage());
    const first = new Intl.DateTimeFormat(language, { year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date(2026, 3, 17))[0]?.type;
    expect(['month', 'day']).toContain(first);
    const point = { x: first === 'day' ? 35 : 79, y: 20 };
    const date = fixture.page.locator('#date');
    // Confirm the offset against the native field for this Chrome UI locale.
    const box = (await date.boundingBox())!;
    await fixture.page.mouse.click(box.x + point.x, box.y + point.y);
    await fixture.page.keyboard.press('ArrowUp');
    expect(await date.inputValue()).toBe('2026-04-18');
    await date.evaluate((node: HTMLInputElement) => { node.blur(); node.value = '2026-04-17'; });
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#date', click_point: point });
    const up = () => send('press', { page, selector: ':focus', key: 'ArrowUp' });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await up()).toMatchObject({ status: 'ok' });
    expect(await date.inputValue()).toBe('2026-04-18');
    await fixture.page.addStyleTag({ content: '#date::-webkit-datetime-edit-day-field{padding-inline:20px}' });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await up()).toMatchObject({ status: 'error' });
    expect(await date.inputValue()).toBe('2026-04-18');
  }, 120_000);

  it('ordinary: email-field selection extends through native editing and honors a deletion veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="email" type="email" value="alerts@dock.example">';
      const email = document.querySelector<HTMLInputElement>('#email')!;
      email.focus();
      email.addEventListener('beforeinput', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const email = fixture.page.locator('#email');
    const press = (key: string) => send('press', { page, selector: ':focus', key });
    expect(await press('End')).toMatchObject({ status: 'ok' });
    for (const key of ['Shift+ArrowLeft', 'Shift+ArrowLeft']) expect(await press(key)).toMatchObject({ status: 'ok' });
    expect(await email.evaluate((node: HTMLInputElement) => [node.selectionStart, node.selectionEnd])).toEqual([null, null]);
    expect(await press('Backspace')).toMatchObject({ status: 'ok' });
    expect(await email.inputValue()).toBe('alerts@dock.example');
    expect(await press('Backspace')).toMatchObject({ status: 'ok' });
    expect(await email.inputValue()).toBe('alerts@dock.examp');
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

  it('ordinary: hover runs cancelable popover interest and closes the hint on departure', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="other">Other</button>'
        + '<button id="help" type="button" interestfor="hint" style="interest-delay:0.05s"><span>Help</span></button>'
        + '<button id="missing" type="button" interestfor="unknown">Missing hint</button>'
        + '<aside id="hint" popover="hint" style="position:fixed;inset:150px auto auto 24px;margin:0">Loading note</aside>'
        + '<output id="events"></output>';
      const hint = document.querySelector<HTMLElement>('#hint')!;
      const events = document.querySelector<HTMLOutputElement>('#events')!;
      hint.addEventListener('interest', event => {
        if (!events.value) event.preventDefault();
        events.value += 'interest:' + (event as Event & { source: Element }).source.id + '|';
      });
      hint.addEventListener('loseinterest', () => { events.value += 'leave|'; });
      document.querySelector<HTMLElement>('#other')!.focus();
    });
    const captured = await inspect({});
    const opening = outlinePage(htmlOf(captured)).text;
    expect(opening).toMatch(/\]\(e\d+ #help\) \[hover can open hint #hint\]/);
    expect(opening.match(/\[hover can open [^\]]+\]/g)).toEqual(['[hover can open hint #hint]']);
    const page = String(captured.outputs!.page);
    const hover = async (selector: string) => {
      expect(await send('hover', { page, selector }, BRIDGE_HOVER_OUTPUT_KEYS))
        .toMatchObject({ status: 'ok', outputs: { hovered: true } });
    };
    const events = fixture.page.locator('#events');
    const state = () => fixture.page.locator('#hint').evaluate(node => [node.matches(':popover-open'), document.activeElement?.id]);
    await hover('#help');
    await expect.poll(() => events.textContent()).toBe('interest:help|');
    expect(await state()).toEqual([false, 'other']);
    await hover('#other');
    await hover('#help');
    await expect.poll(state).toEqual([true, 'other']);
    await hover('#other');
    await expect.poll(state).toEqual([false, 'other']);
    expect(await events.textContent()).toBe('interest:help|interest:help|leave|');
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

  it('ordinary: hover transfers a shared hint before the old leave timer and Escape releases its new source', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="begin">Begin</button>'
        + '<button id="east" interestfor="hint" style="interest-delay:0.05s 5s">East duty</button>'
        + '<button id="west" interestfor="hint" style="interest-delay:0.05s">West duty</button>'
        + '<aside id="hint" popover="hint" style="inset:160px auto auto 24px;margin:0">Duty note</aside><output></output>';
      const hint = document.querySelector<HTMLElement>('#hint')!;
      const log = document.querySelector<HTMLOutputElement>('output')!;
      for (const kind of ['interest', 'loseinterest']) hint.addEventListener(kind, event => {
        const source = (event as Event & { source: Element }).source.id;
        log.value += `${kind}:${source}:${event.cancelable}|`;
        if (kind === 'interest') hint.textContent = source;
        if (kind === 'loseinterest' && source === 'west') event.preventDefault();
      });
      document.querySelector<HTMLElement>('#begin')!.focus();
    });
    const page = String((await inspect({})).outputs!.page);
    const state = () => fixture.page.locator('#hint').evaluate(node =>
      [node.matches(':popover-open'), node.textContent, document.activeElement?.id]);
    const hover = (selector: string) => send('hover', { page, selector }, BRIDGE_HOVER_OUTPUT_KEYS);
    expect(await hover('#east')).toMatchObject({ status: 'ok' });
    await expect.poll(state, { timeout: 2_000 }).toEqual([true, 'east', 'begin']);
    expect(await hover('#west')).toMatchObject({ status: 'ok' });
    await expect.poll(state, { timeout: 2_000 }).toEqual([true, 'west', 'begin']);
    expect(await send('press', { page, selector: '#begin', key: 'Escape' })).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([false, 'west', 'begin']);
    expect(await fixture.page.locator('output').textContent())
      .toBe('interest:east:true|loseinterest:east:true|interest:west:true|loseinterest:west:false|');
  }, 120_000);

  it('ordinary: a short wheel returning to its snap position reports one browser scroll completion', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="tray" style="display:flex;flex-direction:column-reverse;width:420px;height:180px;'
        + 'overflow:auto;scroll-snap-type:y mandatory !important">'
        + ['Alpha', 'Beta', 'Cedar'].map((name, index) => '<div' + (index === 0 ? ' id="alpha"' : '')
          + ' style="flex:0 0 180px;scroll-snap-align:start;scroll-snap-stop:always">' + name + '</div>').join('')
        + '</section><output></output>';
      const tray = document.querySelector('#tray')!;
      const receipt = document.querySelector('output')!;
      tray.addEventListener('scrollend', event => {
        receipt.value += `${tray.scrollTop}:${event.isTrusted}|`;
      });
    });
    const page = String((await inspect({})).outputs!.page);
    expect(await send('wheel', { page, selector: '#alpha', direction: 'up', pixels: 35,
      wheel_point: { x: 22, y: 12 } }, BRIDGE_WHEEL_OUTPUT_KEYS)).toMatchObject({ status: 'ok' });
    const receipt = fixture.page.locator('output');
    await expect.poll(() => receipt.textContent()).toBe('0:true|');
    const state = await fixture.page.locator('#tray').evaluate(node => [
      node.scrollTop, node.style.getPropertyValue('scroll-snap-type'), node.style.getPropertyPriority('scroll-snap-type'),
    ]);
    expect(state).toEqual([0, 'y mandatory', 'important']);
  }, 120_000);

  it('ordinary: wheel over a fixed strip follows its containing block across zoom', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setLayout = (mode: 'viewport' | 'transformed' | 'zoomed') => fixture.page.evaluate(mode => {
      document.body.style.minHeight = '1600px';
      const effect = mode === 'transformed' ? 'transform:translate(0)' : mode === 'zoomed' ? 'zoom:1.25' : '';
      document.body.innerHTML = '<div id="queue" style="height:160px;overflow:auto;' + effect + '">'
        + '<div id="strip" style="position:fixed;left:32px;width:175px;height:35px;top:'
        + (mode === 'transformed' ? '20px' : '340px') + '">Status strip</div><div style="height:800px"></div></div>';
      scrollTo(0, 0);
    }, mode);
    const offsets = () => fixture.page.locator('#queue').evaluate(node => [node.scrollTop, scrollY]);
    const strip = fixture.page.locator('#strip');
    for (const mode of ['viewport', 'transformed', 'zoomed'] as const) {
      await setLayout(mode);
      const box = await strip.boundingBox();
      expect(box).not.toBeNull();
      await fixture.page.mouse.move(box!.x + 22, box!.y + 12);
      await fixture.page.mouse.wheel(0, 120);
      const native = mode === 'transformed' ? [120, 0] : [0, 120];
      await expect.poll(offsets, { timeout: 5000 }).toEqual(native);

      await setLayout(mode);
      const page = String((await inspect({})).outputs!.page);
      expect(await send('wheel', { page, selector: '#strip', direction: 'down', pixels: 120,
        wheel_point: { x: 22, y: 12 } }, BRIDGE_WHEEL_OUTPUT_KEYS))
        .toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: false } });
      expect(await offsets()).toEqual(native);
    }
  }, 120_000);

  it('ordinary: zero-range or hidden overflow can contain a wheel and clipped overflow chains', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="queue" style="width:300px;height:180px;overflow:auto">'
        + '<div id="short" style="width:180px;height:55px;overflow:auto;overscroll-behavior:contain">Preview</div>'
        + '<div style="height:550px"></div></div>';
    });
    const page = String((await inspect({})).outputs!.page);
    const short = fixture.page.locator('#short'), queue = fixture.page.locator('#queue');
    for (const [overflow, expected] of [['auto', 0], ['hidden', 0], ['clip', 120]] as const) {
      await short.evaluate((node, overflow) => {
        node.style.overflow = overflow;
        node.textContent = 'Preview';
        if (overflow !== 'auto') {
          const content = document.createElement('div');
          content.style.height = '300px';
          node.append(content);
        }
      }, overflow);
      expect(await send('wheel', { page, selector: '#short', direction: 'down', pixels: 120,
        wheel_point: { x: 22, y: 12 } }, BRIDGE_WHEEL_OUTPUT_KEYS))
        .toMatchObject({ status: 'ok', outputs: { wheel_prevented: false } });
      expect(await queue.evaluate(node => [node.scrollTop, scrollY])).toEqual([expected, 0]);
      expect(await short.evaluate(node => node.scrollTop)).toBe(0);
    }
  }, 120_000);

  it('ordinary: a horizontal wheel scrolls a single-line input without editing or focusing it', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const value = 'Dock dispatch entries | '.repeat(25);
    await fixture.page.evaluate(value => {
      document.body.innerHTML = '<button id="begin">Begin</button><div id="queue" style="height:180px;overflow:auto">'
        + '<input id="manifest" style="width:125px"><div style="height:510px"></div></div>';
      const field = document.querySelector<HTMLInputElement>('#manifest')!;
      field.value = value;
      document.getElementById('begin')!.focus();
    }, value);
    const page = String((await inspect({})).outputs!.page);
    const field = fixture.page.locator('#manifest');
    const wheel = (direction: 'right' | 'down') => send('wheel', { page, selector: '#manifest', direction, pixels: 120,
      wheel_point: { x: 22, y: 12 } }, BRIDGE_WHEEL_OUTPUT_KEYS);
    expect(await wheel('right')).toMatchObject({ status: 'ok', outputs: { wheel_prevented: false } });
    expect(await field.evaluate(node => [node.scrollLeft, document.activeElement?.id, scrollY])).toEqual([120, 'begin', 0]);
    expect(await field.inputValue()).toBe(value);
    expect(await wheel('down')).toMatchObject({ status: 'ok', outputs: { wheel_prevented: false } });
    expect(await fixture.page.locator('#queue').evaluate(node => [node.scrollTop, scrollY])).toEqual([120, 0]);
    expect(await field.evaluate(node => node.scrollLeft)).toBe(120);
  }, 120_000);

  it('ordinary: a Shift wheel keeps its event delta and scrolls horizontally only when allowed', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<div id="pane" tabindex="0" style="width:200px;height:140px;overflow:auto">'
        + '<div style="width:600px;height:600px"></div></div><output></output>';
      const pane = document.querySelector('#pane')!;
      const log = document.querySelector('output')!;
      pane.addEventListener('wheel', event => {
        const wheel = event as WheelEvent;
        log.value += JSON.stringify([wheel.shiftKey, wheel.ctrlKey, wheel.deltaX, wheel.deltaY]) + '\n';
        if (log.value.split('\n').length === 2) event.preventDefault();
      }, { passive: false });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'pane')!;
    const pane = fixture.page.locator('#pane');
    for (const [prevented, offset] of [[true, 0], [false, 120]] as const) {
      expect(await send('wheel', { page, ref, direction: 'down', pixels: 120, wheel_modifiers: ['Shift'] }, BRIDGE_WHEEL_OUTPUT_KEYS))
        .toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: prevented } });
      expect(await pane.evaluate(element => [element.scrollLeft, element.scrollTop])).toEqual([offset, 0]);
    }
    expect(await fixture.page.locator('output').textContent()).toBe('[true,false,0,120]\n[true,false,0,120]\n');
  }, 120_000);

  it('ordinary: a frame wheel chains to the visible parent pane with veto and overscroll boundaries honored', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="pane" tabindex="0" style="width:360px;height:200px;overflow:auto">'
        + '<iframe id="preview" title="Preview" style="display:block;width:250px;height:110px"></iframe>'
        + '<div style="height:540px">Later entries</div></section><output></output>';
      const frame = document.querySelector('iframe')!;
      frame.srcdoc = '<div id="surface" tabindex="0" style="height:60px">Preview surface</div>';
      document.addEventListener('wheel', () => { document.querySelector('output')!.value += 'parent wheel\n'; });
    });
    const surface = fixture.page.frameLocator('#preview').locator('#surface');
    await surface.evaluate(node => {
      node.setAttribute('data-veto', '');
      node.addEventListener('wheel', event => {
        if (node.hasAttribute('data-veto')) event.preventDefault();
        window.parent.document.querySelector('output')!.value += `${(event as WheelEvent).deltaY}:${event.defaultPrevented}\n`;
      }, { passive: false });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'surface')!;
    const wheel = () => send('wheel', { page, ref, direction: 'down', pixels: 120 }, BRIDGE_WHEEL_OUTPUT_KEYS);
    const pane = fixture.page.locator('#pane');
    const offset = () => pane.evaluate(node => node.scrollTop);
    expect(await wheel()).toMatchObject({ status: 'ok', outputs: { wheel_prevented: true } });
    expect(await offset()).toBe(0);
    await surface.evaluate(node => {
      node.removeAttribute('data-veto');
      node.ownerDocument.documentElement.style.overscrollBehaviorY = 'contain';
    });
    expect(await wheel()).toMatchObject({ status: 'ok', outputs: { wheel_prevented: false } });
    expect(await offset()).toBe(0);
    await surface.evaluate(node => { node.ownerDocument.documentElement.style.overscrollBehaviorY = 'auto'; });
    await fixture.page.locator('#preview').evaluate(frame => {
      const rect = frame.getBoundingClientRect();
      const cover = document.createElement('aside');
      cover.id = 'wheel-cover';
      cover.style.cssText = `position:fixed;z-index:100;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
      document.body.append(cover);
    });
    expect(await wheel()).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    expect(await offset()).toBe(0);
    await fixture.page.locator('#wheel-cover').evaluate(cover => { cover.remove(); });
    expect(await wheel()).toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: false } });
    expect(await offset()).toBe(120);
    expect(await fixture.page.locator('output').textContent()).toBe('120:true\n120:false\n120:false\n');
  }, 120_000);

  it('ordinary: a quirks-mode frame wheel uses root overscroll behavior with the body as scroller', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="pane" style="width:360px;height:200px;overflow:auto">'
        + '<iframe id="preview" title="Preview" src="/frame-wheel-quirks" style="display:block;width:250px;height:110px"></iframe>'
        + '<div style="height:540px">Later entries</div></section>';
    });
    const surface = fixture.page.frameLocator('#preview').locator('#surface');
    const documentMode = await surface.evaluate(node => {
      const child = node.ownerDocument;
      child.documentElement.style.overscrollBehaviorY = 'contain';
      return [child.compatMode, child.scrollingElement?.localName];
    });
    expect(documentMode).toEqual(['BackCompat', 'body']);
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'surface')!;
    const wheel = () => send('wheel', { page, ref, direction: 'down', pixels: 120 }, BRIDGE_WHEEL_OUTPUT_KEYS);
    const offset = () => fixture.page.locator('#pane').evaluate(node => node.scrollTop);
    expect(await wheel()).toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: false } });
    expect(await offset()).toBe(0);
    await surface.evaluate(node => {
      node.ownerDocument.documentElement.style.overscrollBehaviorY = 'auto';
      node.ownerDocument.body.style.overscrollBehaviorY = 'contain';
    });
    expect(await wheel()).toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: false } });
    expect(await offset()).toBe(120);
  }, 120_000);

  it('ordinary: a wheel offset reaches the hit child and refuses a covered or out-of-bounds point', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="canvas" tabindex="0" style="position:fixed;left:23px;top:31px;width:200px;height:100px">'
        + '<span id="zone" style="display:block;width:70px;height:60px">Overview</span></section>'
        + '<aside style="position:fixed;left:23px;top:31px;width:20px;height:20px">Cover</aside><output></output>';
      const target = document.querySelector('#canvas')!;
      target.addEventListener('wheel', event => {
        const wheel = event as WheelEvent;
        wheel.preventDefault();
        document.querySelector('output')!.value += JSON.stringify([(wheel.target as Element).id, wheel.clientX, wheel.clientY,
          wheel.deltaX, wheel.deltaY]) + '\n';
      }, { passive: false });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'canvas')!;
    const wheel = (point: { x: number; y: number }) => send('wheel',
      { page, ref, direction: 'down', pixels: 120, wheel_point: point }, BRIDGE_WHEEL_OUTPUT_KEYS);
    expect(await wheel({ x: 32, y: 40 })).toMatchObject({ status: 'ok', outputs: { wheel_dispatched: true, wheel_prevented: true } });
    for (const point of [{ x: 7, y: 10 }, { x: 200, y: 50 }]) {
      expect(await wheel(point)).toMatchObject({ status: 'error', error: { code: 'selector_not_found' } });
    }
    expect(await fixture.page.locator('output').textContent()).toBe('["zone",55,71,0,120]\n');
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

  it('ordinary: Shift-click extends selection to an atomic run in either direction and honors a veto', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="note" style="width:260px;font:16px/24px monospace">'
        + 'at <em style="user-select:all">North quay</em> today.</p>';
      const note = document.querySelector('#note')!;
      document.getSelection()!.setBaseAndExtent(note.firstChild!, 0, note.firstChild!, 2);
      note.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const shift = () => send('click', { page, selector: '#note', click_point: { x: 58, y: 12 }, click_modifiers: ['Shift'] });
    const selected = () => fixture.page.evaluate(() => {
      const range = document.getSelection()!;
      return [range.toString(), range.anchorNode?.textContent, range.anchorOffset, range.focusOffset];
    });
    expect(await shift()).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual(['at', 'at ', 0, 2]);
    expect(await shift()).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual(['at North quay', 'at ', 0, 10]);
    await fixture.page.locator('#note').evaluate(note => {
      document.getSelection()!.setBaseAndExtent(note.lastChild!, 6, note.lastChild!, 1);
    });
    expect(await shift()).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual(['North quay today', ' today.', 6, 0]);
  }, 120_000);

  it.each(PATHS)('%s: triple-click selects the paragraph and stops before a changed third target', async lane => {
    const { inspect, send, fixture } = await open(lane, '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="note" style="width:260px;font:16px/24px monospace">Hold <em>west</em> for review.</p>'
        + '<p>Next note</p><output></output>';
      const note = document.querySelector('#note')!, log = document.querySelector('output')!;
      for (const type of ['click', 'dblclick']) note.addEventListener(type, event => {
        log.value += type + ':' + (event as MouseEvent).detail + ':' + document.getSelection()!.toString().trim() + '|';
      });
    });
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#note', click_point: { x: 16, y: 12 }, click_count: 3 });
    expect(await click()).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const log = fixture.page.locator('output');
    expect(await log.textContent()).toBe('click:1:|click:2:Hold|dblclick:2:Hold|click:3:Hold west for review.|');
    await fixture.page.locator('#note').evaluate(node => {
      document.getSelection()!.removeAllRanges();
      document.querySelector('output')!.value = '';
      node.addEventListener('dblclick', () => node.replaceWith(node.cloneNode(true)), { once: true });
      document.addEventListener('click', event => {
        if (event.detail === 3) document.querySelector('output')!.value += 'third|';
      });
    });
    expect(await click()).toMatchObject({ status: 'error' });
    expect(await log.textContent()).toBe('click:1:|click:2:Hold|dblclick:2:Hold|');
  }, 120_000);

  it('ordinary: a point drag selects read-only prose while held and honors selectstart cancellation', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="note" style="width:300px;font:16px/24px monospace">Dock <em>west</em> ready</p><output></output>';
      const note = document.querySelector('#note')!, log = document.querySelector('output')!;
      const box = note.getBoundingClientRect(), range = document.createRange();
      const point = (node: Node, offset: number) => {
        range.setStart(node, offset);
        range.collapse();
        const rect = range.getBoundingClientRect();
        return { x: rect.left - box.left + 0.1, y: (rect.top + rect.height / 2) - box.top };
      };
      const from = point(note.firstChild!, 0), to = point(note.querySelector('em')!.firstChild!, 4);
      note.addEventListener('pointermove', event => {
        const selected = document.getSelection()!.toString();
        if ((event as PointerEvent).buttons === 1 && selected && selected !== 'Dock west') log.dataset.preview = selected;
      });
      note.addEventListener('pointerup', () => { log.value = document.getSelection()!.toString(); });
      return { from, to };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#note', point: points.from,
      drop: { selector: '#note', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await log.textContent()).toBe('Dock west');
    const preview = await log.getAttribute('data-preview');
    expect(preview).toBeTruthy();
    expect('Dock west'.startsWith(preview!)).toBe(true);
    await fixture.page.locator('#note').evaluate(note => {
      document.getSelection()!.removeAllRanges();
      note.addEventListener('selectstart', event => event.preventDefault(), { once: true });
    });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe('');
    expect(await fixture.page.locator('#note em').textContent()).toBe('west');
  }, 120_000);

  it('ordinary: a point drag can select prose across two named blocks', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const { point, end } = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<article style="font:20px/32px monospace"><p id="start" style="margin:0">Dock west</p>'
        + '<p id="end" style="margin:0"><em>ready tonight</em></p></article>';
      const within = (selector: string, offset: number) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        const range = document.createRange();
        range.setStart(document.querySelector(selector + (selector === '#end' ? ' em' : ''))!.firstChild!, offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        return { x: rect.left - box.left + 0.1, y: rect.top - box.top + rect.height / 2 };
      };
      return { point: within('#start', 5), end: within('#end', 5) };
    });
    const page = String((await inspect({})).outputs!.page);
    expect(await send('drag', { page, selector: '#start', point, drop: { selector: '#end', point: end } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await fixture.page.evaluate(() => {
      const selection = getSelection()!;
      return { text: selection.toString().replace(/\s+/gu, ' '), anchor: selection.anchorNode?.parentElement?.id,
        focus: selection.focusNode?.parentElement?.closest('p')?.id };
    })).toEqual({ text: 'west ready', anchor: 'start', focus: 'end' });
  }, 120_000);

  it('ordinary: an Alt-drag selects only text within the link without activating it', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const { point, end } = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p><a id="route" style="display:inline-block;font:20px/32px monospace" href="/next">Route to west</a></p>'
        + '<output></output>';
      const link = document.querySelector('#route')!, log = document.querySelector('output')!;
      for (const name of ['click', 'dragstart']) link.addEventListener(name, event => {
        event.preventDefault();
        log.value = name;
      });
      const box = link.getBoundingClientRect();
      const range = document.createRange();
      const at = (offset: number) => {
        range.setStart(link.firstChild!, offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        return { x: rect.left - box.left + 0.1, y: rect.top - box.top + rect.height / 2 };
      };
      return { point: at(6), end: at(8) };
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = refFor(htmlOf(opening), 'route')!;
    const drag = { page, ref, point, drop: { ref, point: end }, drag_modifiers: ['Alt'] };
    expect(await send('drag', drag, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await fixture.page.evaluate(() => getSelection()!.toString())).toBe('to');
    expect(await fixture.page.locator('output').textContent()).toBe('');
    expect(fixture.page.url()).toBe(`${base}/keys`);
    expect(await send('drag', { ...drag, ref: 'e999999' }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'error', error: { code: 'selector_not_found', message: expect.stringContaining('was not issued') } });
    await fixture.page.locator('#route').evaluate(link => {
      link.style.setProperty('-webkit-user-drag', 'none');
      document.getSelection()?.removeAllRanges();
    });
    const cssDisabledDrag = await send(
      'drag', { page, selector: '#route', point, drop: { selector: '#route', point: end }, drag_modifiers: ['Alt'] },
      BRIDGE_DRAG_OUTPUT_KEYS,
    );
    expect(cssDisabledDrag.status, cssDisabledDrag.error?.message).toBe('ok');
    expect(cssDisabledDrag.outputs).toMatchObject({ selected: true });
    expect(await fixture.page.evaluate(() => getSelection()!.toString())).toBe('to');
    expect(await fixture.page.locator('output').textContent()).toBe('');
  }, 120_000);

  it('ordinary: a prose drag can start beside a line and expand an atomic phrase while held', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="prose" style="width:360px;font:16px/28px monospace">First line.<br>'
        + '<em style="user-select:all">Safe passage</em></p><output></output>';
      const prose = document.querySelector('#prose')!, log = document.querySelector('output')!;
      const box = prose.getBoundingClientRect(), range = document.createRange();
      const focus = prose.querySelector('em')!.firstChild!;
      range.setStart(focus, 4);
      range.collapse(true);
      const caret = range.getBoundingClientRect();
      prose.addEventListener('pointermove', event => {
        if ((event as PointerEvent).buttons === 1 && document.getSelection()!.toString().trim() === 'Safe passage') log.dataset.atomic = 'true';
      });
      prose.addEventListener('pointerup', () => { log.value = document.getSelection()!.toString().trim(); });
      return { from: { x: box.width - 24, y: 14 }, to: { x: caret.left - box.left + 0.1, y: 42 } };
    });
    const page = String((await inspect({})).outputs!.page);
    expect(await send('drag', { page, selector: '#prose', point: points.from,
      drop: { selector: '#prose', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({
      status: 'ok', outputs: { selected: true },
    });
    const log = fixture.page.locator('output');
    expect(await log.getAttribute('data-atomic')).toBe('true');
    expect(await log.textContent()).toBe('Safe');
    expect(await fixture.page.evaluate(() => document.getSelection()!.anchorOffset)).toBe('First line.'.length);
  }, 120_000);

  it('ordinary: a prose drag replaces a highlight only from outside it and preserves a page-selected range', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="prose" style="font:16px/24px monospace">Draft: harbor ready</p><output></output>';
      const prose = document.querySelector('#prose')!, log = document.querySelector('output')!;
      const text = prose.firstChild!, selection = document.getSelection()!;
      selection.setBaseAndExtent(text, 0, text, 6);
      const box = prose.getBoundingClientRect(), range = document.createRange();
      const point = (offset: number) => {
        range.setStart(text, offset);
        range.collapse(true);
        return { x: range.getBoundingClientRect().left - box.left + 0.1, y: 12 };
      };
      prose.addEventListener('pointerdown', () => { log.value += selection.toString() + '\n'; });
      return { inside: point(2), outside: point(7), end: point(13) };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = (point: typeof points.inside) => send('drag', { page, selector: '#prose', point,
      drop: { selector: '#prose', point: points.end } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const selection = () => fixture.page.evaluate(() => document.getSelection()!.toString());
    const log = fixture.page.locator('output');
    expect(await drag(points.inside)).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('');
    expect(await selection()).toBe('Draft:');
    expect(await drag(points.outside)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await log.textContent()).toBe('Draft:\n');
    expect(await selection()).toBe('harbor');
    await fixture.page.locator('#prose').evaluate(prose => {
      const text = prose.firstChild!, selection = document.getSelection()!;
      selection.setBaseAndExtent(text, 0, text, 6);
      prose.addEventListener('selectstart', () => selection.setBaseAndExtent(text, 14, text, 19), { once: true });
    });
    expect(await drag(points.outside)).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await selection()).toBe('ready');
  }, 120_000);

  it('ordinary: a drag in a selectable override clicks the common prose element after mouseup', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main style="user-select:none"><p id="prose" style="user-select:text;font:16px/24px monospace">'
        + '<span id="lead">Hold </span><em id="tail">west today</em></p><output></output></main>';
      const prose = document.querySelector('#prose')!, log = document.querySelector('output')!;
      const box = prose.getBoundingClientRect(), range = document.createRange();
      const point = (selector: string, offset: number) => {
        range.setStart(document.querySelector(selector)!.firstChild!, offset);
        range.collapse(true);
        return { x: range.getBoundingClientRect().left - box.left + 0.1, y: 12 };
      };
      prose.addEventListener('mouseup', () => { log.value += 'up ' + document.getSelection()!.toString() + '|'; });
      prose.addEventListener('click', event => {
        log.value += 'click ' + (event.target as Element).id + ' ' + document.getSelection()!.toString() + '|';
      });
      return { from: point('#lead', 0), to: point('#tail', 4) };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#prose', point: points.from,
      drop: { selector: '#prose', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await receipt.textContent()).toBe('up Hold west|click prose Hold west|');
    await fixture.page.evaluate(() => {
      document.getSelection()!.removeAllRanges();
      document.querySelector('output')!.value = '';
      document.querySelector<HTMLParagraphElement>('#prose')!.style.removeProperty('user-select');
    });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await receipt.textContent()).toBe('up |');
  }, 120_000);

  it('ordinary: a prose drag ends at the excluded inline boundary in either direction', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="prose" style="font:16px/24px monospace;white-space:pre">'
        + '<span id="lead">Exit before </span><span id="tag" style="user-select:none">Warning <em id="end">tag</em></span>'
        + '<span id="tail"> after hours.</span></p><output></output>';
      const prose = document.querySelector('#prose')!, log = document.querySelector('output')!;
      const box = prose.getBoundingClientRect(), range = document.createRange();
      const point = (selector: string, offset: number) => {
        range.setStart(document.querySelector(selector)!.firstChild!, offset);
        range.collapse(true);
        return { x: range.getBoundingClientRect().left - box.left + 0.1, y: 12 };
      };
      prose.addEventListener('pointerup', () => {
        const selection = document.getSelection()!;
        log.value = JSON.stringify([selection.toString(), selection.focusNode?.parentElement?.id, selection.focusOffset]);
      });
      return { from: point('#lead', 5), to: point('#tag', 4), backward: point('#tail', 6) };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = (point: typeof points.from) => send('drag', { page, selector: '#prose', point,
      drop: { selector: '#prose', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const receipt = fixture.page.locator('output');
    expect(await drag(points.from)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(JSON.parse((await receipt.textContent())!)).toEqual(['before ', 'end', 3]);
    await fixture.page.evaluate(() => document.getSelection()!.removeAllRanges());
    expect(await drag(points.backward)).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(JSON.parse((await receipt.textContent())!)).toEqual([' after', 'tail', 0]);
  }, 120_000);

  it('ordinary: a Shift-drag preserves a backward anchor and honors the selection veto and scope', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const points = await fixture.page.evaluate(() => {
      document.body.innerHTML = '<p id="prose" style="font:16px/24px monospace">Draft: Dock gate ready.</p>'
        + '<p id="other">Another note</p><output></output>';
      const prose = document.querySelector('#prose')!, log = document.querySelector('output')!;
      const text = prose.firstChild!, selection = document.getSelection()!;
      selection.setBaseAndExtent(text, 16, text, 11);
      const box = prose.getBoundingClientRect(), range = document.createRange();
      const point = (offset: number) => {
        range.setStart(text, offset);
        range.collapse(true);
        return { x: range.getBoundingClientRect().left - box.left + 0.1, y: 12 };
      };
      prose.addEventListener('selectstart', event => event.preventDefault(), { once: true });
      prose.addEventListener('pointerdown', event => {
        log.value += (event as PointerEvent).shiftKey ? 'Shift|' : 'plain|';
      });
      return { from: point(12), to: point(7) };
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#prose', point: points.from, drag_modifiers: ['Shift'],
      drop: { selector: '#prose', point: points.to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const range = () => fixture.page.evaluate(() => {
      const selection = document.getSelection()!;
      return [selection.toString(), selection.anchorOffset, selection.focusOffset];
    });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await range()).toEqual([' gate', 16, 11]);
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await range()).toEqual(['Dock gate', 16, 7]);
    await fixture.page.evaluate(() => {
      const other = document.querySelector('#other')!.firstChild!;
      document.getSelection()!.setBaseAndExtent(other, 0, other, 7);
    });
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await range()).toEqual(['Another', 0, 7]);
    expect(await fixture.page.locator('output').textContent()).toBe('Shift|Shift|');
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

  it('ordinary: a positioned pointer drag sends held moves inside an observed app control in a same-origin frame', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.title = 'Trim preview';
      frame.style.cssText = 'width:350px;height:180px';
      frame.srcdoc = '<div id="track" role="slider" aria-label="Trim" aria-valuenow="0" tabindex="0"'
        + ' style="width:250px;height:40px;background:gray;user-select:none">Trim</div><output></output>';
      document.body.replaceChildren(frame);
    });
    const child = fixture.page.frameLocator('iframe'), track = child.locator('#track');
    await track.evaluate(element => {
      const log = element.ownerDocument.querySelector('output')!;
      let count = 0, delta = 0;
      element.addEventListener('pointermove', event => {
        const pointer = event as PointerEvent;
        if (pointer.buttons !== 1) return;
        count++;
        delta += pointer.movementX;
        element.setAttribute('aria-valuenow', String(pointer.clientX - element.getBoundingClientRect().left));
      });
      element.addEventListener('pointerup', () => {
        log.value = JSON.stringify({ count, delta, value: element.getAttribute('aria-valuenow') });
      });
      for (const name of ['click', 'dragstart', 'drop']) element.addEventListener(name, () => { log.value += name; });
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'track');
    expect(ref).toEqual(expect.stringMatching(/^e\d+$/));
    const drag = await send('drag', { page, ref, point: { x: 30, y: 20 },
      drop: { ref, point: { x: 186, y: 20 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(drag, drag.error?.message).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    const result = JSON.parse((await child.locator('output').textContent())!);
    expect(result.value).toBe('186');
    expect(result.count).toBeGreaterThan(1);
    expect(result.delta).toBeGreaterThan(0);
  }, 120_000);

  it('ordinary: a modified app drag delivers boundary events and pointer focus in Chromium order', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    const setup = () => fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="filter">Current filter</button>'
        + '<main style="display:flex;user-select:none"><section id="staging" style="width:180px;height:60px">'
        + '<button id="grip" style="width:100%;height:100%">Move route</button></section>'
        + '<section id="tray" tabindex="0" style="width:180px;height:60px">Review tray</section></main><output></output>';
      document.querySelector<HTMLButtonElement>('#filter')!.focus({ focusVisible: true } as FocusOptions);
      const log = document.querySelector('output')!;
      const grip = document.querySelector('#grip')!, staging = document.querySelector('#staging')!;
      const tray = document.querySelector('#tray')!;
      const record = (element: Element, type: string, once = false) => element.addEventListener(type, event => {
        const mouse = event as MouseEvent;
        if (type === 'focusin') {
          log.value += 'focus:' + grip.matches(':focus-visible') + ' ';
          return;
        }
        if (type !== 'pointerup' && mouse.buttons !== 1) return;
        log.value += [type, mouse.buttons, mouse.shiftKey, (mouse.relatedTarget as Element | null)?.id ?? '',
          document.activeElement?.id].join(':') + ' ';
      }, { once });
      record(grip, 'pointerdown');
      record(grip, 'mousedown');
      record(grip, 'focusin');
      record(staging, 'pointerleave');
      record(tray, 'pointerenter');
      record(tray, 'mouseenter');
      tray.addEventListener('pointermove', event => event.preventDefault());
      record(tray, 'pointermove', true);
      record(tray, 'mousemove', true);
      record(tray, 'pointerup');
      for (const type of ['dragstart', 'drop']) document.querySelector('main')!.addEventListener(type, () => { log.value += type; });
    });
    await setup();
    const from = await fixture.page.locator('#grip').boundingBox(), to = await fixture.page.locator('#tray').boundingBox();
    if (!from || !to) throw new Error('Drag endpoints need visible boxes');
    await fixture.page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await fixture.page.keyboard.down('Shift');
    try {
      await fixture.page.mouse.down();
      await fixture.page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
      await fixture.page.mouse.up();
    } finally {
      await fixture.page.keyboard.up('Shift');
    }
    const log = fixture.page.locator('output');
    const native = await log.textContent();
    expect(native).toBe('pointerdown:1:true::filter mousedown:1:true::filter focus:false '
      + 'pointerleave:1:true:tray:grip pointerenter:1:true:grip:grip mouseenter:1:true:grip:grip '
      + 'pointermove:1:true::grip mousemove:1:true::grip pointerup:0:true::grip ');
    await fixture.page.mouse.move(710, 414);
    await setup();
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const result = await send('drag', { page, selector: '#grip', drop: { selector: '#tray' },
      drag_modifiers: ['Shift'] }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(result, result.error?.message).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe(native);
    await fixture.page.evaluate(() => document.querySelector('#tray')!.addEventListener('pointerleave', event => {
      document.querySelector('output')!.value += 'left tray for ' + ((event as PointerEvent).relatedTarget as Element)?.id;
    }, { once: true }));
    const hovered = await send('hover', { page, selector: '#filter' }, BRIDGE_HOVER_OUTPUT_KEYS);
    expect(hovered, hovered.error?.message).toMatchObject({ status: 'ok', outputs: { hovered: true } });
    expect(await log.textContent()).toBe(native + 'left tray for filter');
  }, 120_000);

  it('ordinary: app-controlled drag keeps pointer events after a press veto and cancels when release is obstructed', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="grip">Reorder</button>'
        + '<section id="tray" tabindex="0" style="width:300px;height:85px;margin-top:35px">Review tray</section><output></output>';
      const grip = document.querySelector('#grip')!, tray = document.querySelector('#tray')!;
      const log = document.querySelector('output')!;
      grip.addEventListener('pointerdown', event => { event.preventDefault(); log.value += 'start '; });
      grip.addEventListener('pointercancel', () => { log.value += 'cancel '; });
      tray.addEventListener('pointerenter', event => {
        if ((event as PointerEvent).buttons !== 1 || !document.body.hasAttribute('data-block')) return;
        const box = tray.getBoundingClientRect();
        const cover = document.createElement('div');
        cover.id = 'obstruction';
        cover.style.cssText = 'position:fixed;z-index:1000;background:white;left:' + box.left + 'px;top:' + box.top
          + 'px;width:' + box.width + 'px;height:' + box.height + 'px';
        document.body.append(cover);
        document.body.removeAttribute('data-block');
      });
      tray.addEventListener('mouseenter', event => {
        if ((event as MouseEvent).buttons === 1) log.value += 'mouse entry ';
      });
      document.addEventListener('pointermove', event => {
        if (event.buttons !== 1) return;
        if (event.target === tray && !log.value.endsWith('preview ')) log.value += 'preview ';
      });
      tray.addEventListener('pointerup', () => { log.value += 'release '; });
      for (const type of ['mousedown', 'mouseup', 'click', 'dragstart', 'drop']) {
        document.addEventListener(type, () => { log.value += type + ' '; });
      }
    });
    const page = String((await inspect({})).outputs!.page);
    const args = { page, selector: '#grip', drop: { selector: '#tray' } };
    const log = fixture.page.locator('output');
    const expected = BRIDGE_DRAG_OUTPUT_KEYS.filter(key => key !== 'dragged');
    expect(await send('drag', args, expected)).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await send('drag', { ...args, drop: { ...args.drop, point: { x: 301, y: 42 } } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'error', error: { code: 'value_not_applied', message: expect.stringMatching(/^drop\.point is outside/) } });
    expect(await log.textContent()).toBe('');
    await fixture.page.evaluate(() => { document.body.setAttribute('data-block', ''); });
    expect(await send('drag', args, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({ status: 'error', error: { code: 'delivery_uncertain' } });
    expect(await log.textContent()).toBe('start cancel ');
    await fixture.page.locator('#obstruction').evaluate(node => { node.remove(); });
    await log.evaluate((node: HTMLOutputElement) => { node.value = ''; });
    expect(await send('drag', args, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe('start mouse entry preview release ');
  }, 120_000);

  it('ordinary: pointer capture routes held moves and release, and honors explicit release', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="grip" style="width:120px;height:32px">Move</button>'
        + '<div id="tray" style="width:260px;height:60px;margin-top:40px">Tray</div><output></output>';
      const grip = document.querySelector('#grip')!, tray = document.querySelector('#tray')!;
      const log = document.querySelector('output')!;
      const original = Element.prototype.setPointerCapture;
      let id = 0, sawTray = false;
      grip.addEventListener('pointerdown', event => {
        const press = event as PointerEvent;
        id = press.pointerId;
        sawTray = false;
        grip.setPointerCapture(id);
        log.value += 'down:' + grip.hasPointerCapture(id) + '|';
      });
      grip.addEventListener('gotpointercapture', event => {
        log.value += 'got:' + ((event as PointerEvent).pointerId === id) + '|';
      });
      grip.addEventListener('lostpointercapture', event => {
        log.value += 'lost:' + ((event as PointerEvent).pointerId === id) + ':' + grip.hasPointerCapture(id) + '|';
      });
      grip.addEventListener('pointermove', event => {
        const pointer = event as PointerEvent;
        if (pointer.buttons !== 1 || sawTray || pointer.clientY < tray.getBoundingClientRect().top) return;
        sawTray = true;
        log.value += 'over:' + (pointer.pointerId === id && grip.hasPointerCapture(id)) + '|';
        if (grip.hasAttribute('data-release')) grip.releasePointerCapture(id);
      });
      grip.addEventListener('pointerup', () => { log.value += 'grip:' + grip.hasPointerCapture(id) + '|'; });
      tray.addEventListener('pointerup', () => { log.value += 'tray:' + grip.hasPointerCapture(id) + '|'; });
      log.addEventListener('read-capture-method', () => {
        log.dataset.restored = String(Element.prototype.setPointerCapture === original);
      });
    });
    const page = String((await inspect({})).outputs!.page);
    const args = { page, selector: '#grip', point: { x: 40, y: 16 }, drop: { selector: '#tray', point: { x: 100, y: 36 } } };
    const log = fixture.page.locator('output');
    expect(await send('drag', args, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe('down:true|got:true|over:true|grip:true|lost:true:false|');
    await log.dispatchEvent('read-capture-method');
    expect(await log.getAttribute('data-restored')).toBe('true');
    await fixture.page.locator('#grip').evaluate(node => { node.setAttribute('data-release', ''); });
    await log.evaluate((node: HTMLOutputElement) => { node.value = ''; });
    expect(await send('drag', args, BRIDGE_DRAG_OUTPUT_KEYS)).toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await log.textContent()).toBe('down:true|got:true|over:true|lost:true:false|tray:false|');
  }, 120_000);

  it('ordinary: delegated pointer capture restores stationary hover after a vetoed compatibility press', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="rail" style="padding:8px;width:150px"><button id="grip">Move</button></section>'
        + '<div id="tray" style="margin-top:28px;width:260px;height:60px">Tray</div><div id="other">Other</div><output></output>';
      const rail = document.querySelector('#rail')!, other = document.querySelector('#other')!;
      const tray = document.querySelector('#tray')!, log = document.querySelector('output')!;
      let pointerId = 0, released = false;
      rail.addEventListener('pointerdown', event => {
        const press = event as PointerEvent;
        pointerId = press.pointerId;
        other.setPointerCapture(pointerId);
        rail.setPointerCapture(pointerId);
        log.value += `capture:${other.hasPointerCapture(pointerId)}:${rail.hasPointerCapture(pointerId)}|`;
        event.preventDefault();
      });
      rail.addEventListener('pointerup', event => {
        log.value += `up:${(event as PointerEvent).pointerId === pointerId}:${rail.hasPointerCapture(pointerId)}|`;
      });
      rail.addEventListener('lostpointercapture', () => {
        released = true;
        log.value += `lost:${rail.hasPointerCapture(pointerId)}|`;
      });
      tray.addEventListener('pointerenter', event => {
        const pointer = event as PointerEvent;
        log.value += `enter:${pointer.relatedTarget === rail}:${pointer.buttons}:${pointer.pointerId === pointerId}|`;
      });
      tray.addEventListener('pointermove', () => { if (released) log.value += 'extra move|'; });
      document.addEventListener('mouseup', () => { log.value += 'mouseup|'; });
    });
    const page = String((await inspect({})).outputs!.page);
    expect(await send('drag', { page, selector: '#grip', point: { x: 16, y: 10 },
      drop: { selector: '#tray', point: { x: 100, y: 36 } } }, BRIDGE_DRAG_OUTPUT_KEYS))
      .toMatchObject({ status: 'ok', outputs: { dragged: true } });
    expect(await fixture.page.locator('output').textContent()).toBe('capture:false:true|up:true:true|lost:false|enter:true:0:true|');
  }, 120_000);

  it('ordinary: a native multi-select point drag advances the held range and commits once on release', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<select multiple size="6" id="list" style="width:250px">'
        + '<option id="old" selected>Old</option><option id="start">Start</option><option id="middle">Middle</option>'
        + '<option id="hold" disabled selected>Hold</option><option id="end">End</option></select><output></output>';
      const list = document.querySelector<HTMLSelectElement>('#list')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'mouseup', 'input', 'change']) {
        list.addEventListener(type, event => {
          const selected = [...list.selectedOptions].map(row => row.id).join(',');
          if (type === 'pointermove') {
            if ((event as PointerEvent).buttons === 1 && selected === 'start,middle') log.dataset.held = selected;
          } else log.value += type + ':' + selected + ' ';
        });
      }
    });
    const select = fixture.page.locator('#list');
    const trace = fixture.page.locator('output');
    const selected = () => select.evaluate((element: HTMLSelectElement) => [...element.selectedOptions].map(row => row.id));
    const points = await select.evaluate((element: HTMLSelectElement) => {
      const bounds = element.getBoundingClientRect();
      return ['#start', '#end'].map(selector => {
        const row = element.querySelector(selector)!.getBoundingClientRect();
        return { x: row.left + row.width / 2 - bounds.left, y: row.top + row.height / 2 - bounds.top };
      });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#list', point: points[0],
      drop: { selector: '#list', point: points[1] } }, BRIDGE_DRAG_OUTPUT_KEYS);
    await select.evaluate(element => element.addEventListener('mousedown', event => event.preventDefault(), { once: true }));
    expect(await drag()).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await selected()).toEqual(['old', 'hold']);
    expect(await trace.textContent()).toBe('pointerdown:old,hold pointerup:old,hold mouseup:old,hold ');
    await trace.evaluate((element: HTMLOutputElement) => { element.value = ''; });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await selected()).toEqual(['start', 'middle', 'end']);
    expect(await trace.getAttribute('data-held')).toBe('start,middle');
    expect(await trace.textContent()).toBe('pointerdown:old,hold pointerup:start,middle,end mouseup:start,middle,end '
      + 'input:start,middle,end change:start,middle,end ');
    expect(await send('press', { page, selector: '#list', key: 'Shift+ArrowUp' })).toMatchObject({ status: 'ok' });
    expect(await selected()).toEqual(['start', 'middle']);
  }, 120_000);

  it('ordinary: listbox drag accepts observed option endpoints in the same authorized frame', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.title = 'Checklist';
      frame.style.cssText = 'width:350px;height:180px';
      frame.srcdoc = '<label>Checklist<select multiple size="4" style="width:240px">'
        + '<option id="first">First</option><option disabled>Hold</option><option id="last">Last</option>'
        + '<option selected>Other</option></select></label>';
      document.body.replaceChildren(frame);
    });
    const list = fixture.page.frameLocator('iframe').locator('select');
    expect(await list.inputValue()).toBe('Other');
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const options = browserControlEvidence(htmlOf(read), { whole: true, truncated: false })?.items
      .find(control => control.label === 'Checklist')?.options;
    const from = options?.find(option => option.label === 'Last')?.ref, to = options?.find(option => option.label === 'First')?.ref;
    expect(from).toMatch(/^e\d+$/);
    expect(to).toMatch(/^e\d+$/);
    const drag = await send('drag', { page, ref: from, drop: { ref: to } }, BRIDGE_DRAG_OUTPUT_KEYS);
    expect(drag, drag.error?.message).toMatchObject({ status: 'ok', outputs: { selected: true } });
    expect(await list.evaluate((element: HTMLSelectElement) => [...element.selectedOptions].map(row => row.value)))
      .toEqual(['First', 'Last']);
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

  it('ordinary: computed layout evidence omits policies that do not apply to the rendered element', async () => {
    const { inspect, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main><section aria-label="Queue" data-recued-grid-auto-flow="dense"'
        + ' style="grid-auto-flow:dense;flex-wrap:wrap;resize:horizontal;overflow:clip;transform-origin:0 0">Updates</section>'
        + '<ol aria-label="Steps"><li style="list-style-position:inside;list-style-type:none">Review</li><li>Save</li></ol>'
        + '<style>#flat li::marker{content:none}</style>'
        + '<ol id="flat" aria-label="Memos" style="list-style-position:inside"><li>Open</li></ol>'
        + '<p><a href="#footer" style="box-decoration-break:clone">Footer</a></p>'
        + '<label>Date <input type="date" step="any" value="2026-05-05"></label>'
        + '<label>Date and time <input type="datetime-local" step="any" value="2026-11-19T08:10:30"></label>'
        + '<section aria-label="Visible" style="overflow-clip-margin:18px;position-anchor:--menu;position-area:bottom">Triage</section>'
        + '<table aria-label="Routes" style="border-collapse:collapse;empty-cells:hide;border-spacing:12px 5px">'
        + '<tr><td></td><td>Route</td></tr></table>'
        + '<button style="pointer-events:none;cursor:help">Review details</button>'
        + '<section aria-label="Block" style="justify-content:space-between;backface-visibility:hidden;column-fill:auto;grid-auto-rows:72px;'
        + 'shape-outside:circle();text-underline-offset:9px;background-origin:content-box;align-items:center;'
        + 'text-combine-upright:all;background-blend-mode:multiply;ruby-align:start;column-rule:4px solid red;'
        + 'align-content:center;text-decoration-skip-ink:none;text-decoration-thickness:6px;'
        + 'break-before:column;contain-intrinsic-width:86px;background-clip:padding-box">Updates</section>'
        + '<svg role="img" aria-label="Route"><path d="M0 20H80" stroke="black" marker-end="url(#missing)"/></svg>'
        + '<svg role="img" aria-label="Spacing diagram"><text x="20" y="40" textLength="60"'
        + ' lengthAdjust="spacingAndGlyphs" style="white-space:pre">    </text></svg>'
        + '<div style="columns:2;column-fill:auto;width:260px;height:120px"><p>First column</p>'
        + '<span role="region" aria-label="Inline panel" style="break-before:column">Inline panel</span></div>'
        + '<button style="outline-offset:5px">Confirm</button>'
        + '<section aria-label="Unparented" style="display:grid;grid-template-columns:subgrid">Packing</section>'
        + '<h2 style="column-span:all">Routes</h2><table style="display:block;border-collapse:collapse"><tr><td>Receipt</td></tr></table>'
        + '</main>';
    });
    const html = htmlOf(await inspect({}));
    expect(html).toContain('Updates');
    expect(html).toContain('Footer');
    expect(html).not.toMatch(/data-recued-(?:grid-auto-flow|flex-wrap|resize-axis|transform-origin|list-marker-position|box-decoration-break|date-step-base)/);
    expect(html).not.toMatch(/data-recued-(?:overflow-clip-margin|subgrid-axes|column-span|anchor-position-area|empty-cells|cursor-hint)/);
    expect(html).toContain('data-recued-border-collapse="collapse"');
    expect(html).not.toMatch(/data-recued-(?:justify-content|backface-visibility|focus-outline-offset)/);
    expect(html).not.toMatch(/data-recued-(?:column-fill|grid-auto-rows|shape-outside|underline-offset|background-origin|svg-marker-placement)/);
    expect(html).not.toMatch(/data-recued-(?:datetime-local-step-base|align-items|text-combine-upright|background-blend-mode|ruby-align)/);
    expect(html).not.toMatch(/data-recued-(?:column-rule|align-content|skip-ink)/);
    expect(html).toContain('data-recued-svg-length-adjust="spacingAndGlyphs" data-recued-svg-label="Spacing diagram"');
    expect(html).toContain('Inline panel');
    expect(html).not.toMatch(/data-recued-(?:table-border-spacing|decoration-thickness|break-before-column|contain-intrinsic-width|background-box-clip)/);
  }, 120_000);

  it('ordinary: reads customized range ticks without running the control constructor again', async () => {
    const { inspect, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<main><input is="observed-range" type="range" aria-label="Pickup time" step="10" value="5" list="steps">'
        + '<datalist id="steps"><option value="15"><option value="20"></datalist><output id="constructors">0</output></main>';
      const counter = document.getElementById('constructors')!;
      let observing = false;
      customElements.define('observed-range', class extends HTMLInputElement {
        constructor() {
          super();
          if (observing) counter.textContent = String(Number(counter.textContent) + 1);
        }
      }, { extends: 'input' });
      observing = true;
    });
    const html = htmlOf(await inspect({}));
    expect(html).toContain('data-recued-range-ticks="[&quot;15&quot;]"');
    expect(await fixture.page.locator('#constructors').textContent()).toBe('0');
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

  it('ordinary: a native range thumb drag respects RTL and step increments, and a veto stops a track start', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="level" type="range" aria-label="Level" dir="rtl" min="10" max="90" step="5"'
        + ' value="30" style="width:216px;height:28px;padding:0"><output></output>';
      const level = document.querySelector<HTMLInputElement>('#level')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'input', 'pointerup', 'change']) {
        level.addEventListener(type, () => { log.value += type + ':' + level.value + '|'; });
      }
    });
    const level = fixture.page.locator('#level');
    const log = fixture.page.locator('output');
    const box = (await level.boundingBox())!;
    const from = { x: 158, y: 14 }, to = { x: 58, y: 14 };
    await fixture.page.mouse.move(box.x + from.x, box.y + from.y);
    await fixture.page.mouse.down();
    await fixture.page.mouse.move(box.x + to.x, box.y + to.y, { steps: 12 });
    await fixture.page.mouse.up();
    const native = await log.textContent();
    expect(native).toMatch(/^pointerdown:30\|input:35\|.+input:70\|pointerup:70\|change:70\|$/);
    await level.evaluate((input: HTMLInputElement) => {
      input.value = '30';
      document.querySelector('output')!.value = '';
      input.addEventListener('mousedown', event => event.preventDefault(), { once: true });
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = (point = from) => send('drag', { page, selector: '#level', point, drop: { selector: '#level', point: to } },
      BRIDGE_DRAG_OUTPUT_KEYS);
    expect(await drag({ x: 108, y: 14 })).toMatchObject({ status: 'error', error: { code: 'value_not_applied' } });
    expect(await log.textContent()).toBe('pointerdown:30|pointerup:30|');
    await log.evaluate(output => { output.textContent = ''; });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { adjusted: true } });
    expect(await log.textContent()).toBe(native);
  }, 120_000);

  it('ordinary: a slider track click snaps to enabled ticks before focusing the input', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="level" type="range" min="0" max="100" value="25" list="ticks"'
        + ' style="display:block;width:216px;height:28px;padding:0;border:0;margin:0">'
        + '<datalist id="ticks"><option value="25"><option value="75"></datalist><output></output>';
      const level = document.querySelector<HTMLInputElement>('#level')!, log = document.querySelector('output')!;
      for (const type of ['input', 'focus', 'change']) {
        level.addEventListener(type, () => { log.value += type + ':' + level.value + '|'; });
      }
    });
    const page = String((await inspect({})).outputs!.page);
    const click = () => send('click', { page, selector: '#level', click_point: { x: 154, y: 14 } });
    const log = fixture.page.locator('output');
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('input:75|focus:75|change:75|');
    await fixture.page.locator('#level').evaluate((level: HTMLInputElement) => {
      level.blur();
      level.value = '25';
      level.list!.options[1]!.disabled = true;
      document.querySelector('output')!.value = '';
    });
    expect(await click()).toMatchObject({ status: 'ok' });
    expect(await log.textContent()).toBe('input:73|focus:73|change:73|');
  }, 120_000);

  it('ordinary: a native range drag snaps to a nearby enabled datalist value', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<input id="level" type="range" min="0" max="100" value="25" list="ticks"'
        + ' style="display:block;width:216px;height:28px;padding:0;border:0;margin:0">'
        + '<datalist id="ticks"><option value="25"><option value="75"></datalist><output></output>';
      const level = document.querySelector<HTMLInputElement>('#level')!, log = document.querySelector('output')!;
      for (const type of ['pointerup', 'change']) {
        level.addEventListener(type, () => { log.value += type + ':' + level.value + '|'; });
      }
    });
    const page = String((await inspect({})).outputs!.page);
    const drag = () => send('drag', { page, selector: '#level', point: { x: 58, y: 14 },
      drop: { selector: '#level', point: { x: 154, y: 14 } } }, BRIDGE_DRAG_OUTPUT_KEYS);
    const log = fixture.page.locator('output');
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { adjusted: true } });
    expect(await log.textContent()).toBe('pointerup:75|change:75|');
    await fixture.page.locator('#level').evaluate((level: HTMLInputElement) => {
      level.value = '25';
      level.list!.options[1]!.disabled = true;
      document.querySelector('output')!.value = '';
    });
    expect(await drag()).toMatchObject({ status: 'ok', outputs: { adjusted: true } });
    expect(await log.textContent()).toBe('pointerup:73|change:73|');
  }, 120_000);

  it('ordinary: a customizable select opens after activation and Bridge moves focus within its real picker', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<style>select,::picker(select){appearance:base-select}</style>'
        + '<button id="activate">Open review</button><select id="berth" aria-label="Berth">'
        + '<option id="dock">North dock</option><option disabled>Closed berth</option><option id="gate">North gate</option></select>';
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'berth')!;
    const state = () => fixture.page.locator('#berth').evaluate((list: HTMLSelectElement) =>
      [list.matches(':open'), list.value, list.ownerDocument.activeElement?.id]);
    await fixture.page.locator('#activate').click();
    const press = (key: string) => send('press', { page, ref, key });
    expect(await press('Space')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([true, 'North dock', 'dock']);
    expect(await press('ArrowDown')).toMatchObject({ status: 'ok' });
    expect(await state()).toEqual([true, 'North dock', 'gate']);
    expect(await press('Enter')).toMatchObject({ status: 'error', error: { code: 'value_not_applied',
      message: 'Confirm the highlighted option with Enter in the browser tab.' } });
    expect(await state()).toEqual([true, 'North dock', 'gate']);
    await fixture.page.keyboard.press('Enter');
    expect(await state()).toEqual([false, 'North gate', 'berth']);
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

  it('ordinary: Escape dismisses startup-grouped auto popovers and follows observed invokers after separate clicks', async () => {
    const { inspect, send, fixture } = await open('ordinary', '/grouped-popovers');
    const page = String((await inspect({})).outputs!.page);
    const escape = () => send('press', { page, selector: ':focus', key: 'Escape' });
    const trace = () => fixture.page.locator('output').textContent();
    expect(await escape()).toMatchObject({ status: 'ok' });
    expect(await trace()).toBe('child parent ');
    expect(await fixture.page.locator(':popover-open').count()).toBe(0);

    await fixture.page.locator('#launch').click();
    await fixture.page.locator('#more').click();
    expect(await escape()).toMatchObject({ status: 'ok' });
    expect(await trace()).toBe('child parent child ');
    expect(await fixture.page.locator(':popover-open').evaluateAll(open => open.map(node => node.id))).toEqual(['parent']);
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
    expect(html).toContain('<iframe data-recued-frame-inline="true"><body><p>frame text</p></body></iframe>');
    // The drawing goes and the picture's label stays.
    expect(html).toMatch(/<svg[^>]* role="img" aria-label="Icon"><\/svg>/u);
    // `display: contents` draws no box of its own, but what is inside it is shown.
    expect(html).toContain('<div><span>inside display contents</span></div>');
    expect(html).toContain('<p>Visible text <b>bold</b></p>');
    expect(html).toContain('<pre id="block">line one\n  indented</pre>');
  }, 60_000);

  it.each(PATHS)('%s: only the listed attributes and three readable class names are kept', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    expect(html).toMatch(/^<body[^>]* class="layout-root page-body extra-name">/u);
    // The link opens elsewhere: the read says where as Recued's own marker (83b2257718), never the page's `target`.
    expect(html).toContain('<a ref="e1" id="next" href="/next" aria-label="Next page" data-recued-link-target="_blank" data-recued-link-opener="isolate">Next</a>');
    expect(html).toContain('<header><h1 title="Heading title">Inspect fixture</h1></header>');
    for (const gone of ['data-tracking', 'onclick', ' target=', 'rel=', 'data-x', 'autocomplete',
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
    for (const plain of ['<a name="anchor-only">', '<span id="unfocusable" tabindex="-1" data-recued-tab-order="index:-1">', '<div id="plain">', '<label for="name">']) {
      expect(html, plain).toContain(plain);
    }
    // An editor takes one ref; its own paragraphs are part of it.
    expect(html).toContain('<div ref="e13" id="editor" contenteditable="true"><p>Draft</p></div>');
  }, 60_000);

  it.each(PATHS)('%s: fields show what they hold now, and protected ones keep no value', async path => {
    const { inspect } = await open(path);
    const html = htmlOf(await inspect({}));
    expect(html).toContain('<input ref="e5" id="name" name="name" placeholder="Your name" data-recued-placeholder-shown="false" value="Ada">');
    expect(html).toContain('<input ref="e6" id="agree" type="checkbox" checked>');
    expect(html).toContain('<input ref="e7" id="gold" name="tier" type="radio">');
    expect(html).toContain('<button ref="e2" id="save" type="submit" disabled>Save</button>');
    // What was typed after load, not the markup.
    expect(html).toContain('<textarea ref="e11" id="notes" data-recued-resize-axis="both">typed later</textarea>');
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
    const result = await inspect({ max_chars: BRIDGE_INSPECT_MAX_CHARS });
    const html = htmlOf(result);
    expect(result.outputs!.truncated).toBe(true);
    expect(html.length).toBeLessThanOrEqual(BRIDGE_INSPECT_MAX_CHARS);
    expect(html.length).toBeGreaterThan(BRIDGE_INSPECT_MAX_CHARS - 100);
    expect(html).toMatch(/^<body[^>]*><main><p>Paragraph 1 of the long page\.<\/p>/u);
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
    const sameSiteCapture = new RegExp(`<iframe src="${base}/frame-inner" title="Same site"[^>]*>([\\s\\S]*?)</iframe>`).exec(html)?.[1];
    expect(sameSiteCapture).toContain('<body><p>Inside the frame.</p>');
    const innerButton = refFor(sameSiteCapture ?? '', 'inner-button');
    expect(innerButton).toBeDefined();
    const editor = /<iframe title="Editor"[^>]*><body ref="(e\d+)" contenteditable="true"><p>Draft text<\/p><\/body><\/iframe>/.exec(html)?.[1];
    expect(editor).toBeDefined();
    const named = new RegExp(`<iframe src="${other}/frame-inner" title="Other site" page="(\\d+:[\\w-]+)"></iframe>`).exec(html);
    expect(named).not.toBeNull();
    const framePage = named![1]!;
    expect(framePage).not.toBe(page);
    expect(html).not.toMatch(/\sdata-recued-frame=/);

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
    expect(htmlOf(region)).toBe('<section ref="e14" id="panel" tabindex="0" data-recued-tab-order="index:0"><a ref="e15" id="panel-link" href="/a">Panel link</a>'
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
      '<a ref="e1" id="next" href="/next" aria-label="Next page" data-recued-link-target="_blank" data-recued-link-opener="isolate">Next</a>');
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

  it.each(PATHS)('%s: mouse focus changes button guidance and preserves the hint for a text field', async path => {
    const { inspect, send, fixture } = await open(path, '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<button id="origin">Filters</button><button id="sort" type="button">Sort</button>'
        + '<input id="reference" value="LR-41"><output></output>';
      const log = document.querySelector('output')!;
      for (const id of ['sort', 'reference']) {
        const control = document.getElementById(id)!;
        control.addEventListener('focusin', () => { log.value += id + ':' + control.matches(':focus-visible') + ' '; });
      }
    });
    const page = String((await inspect({})).outputs!.page);
    const keyboardFocus = () => fixture.page.locator('#origin').evaluate((node: HTMLElement) => {
      const options: FocusOptions & { focusVisible: boolean } = { focusVisible: true };
      node.focus(options);
      return node.matches(':focus-visible');
    });
    expect(await keyboardFocus()).toBe(true);
    expect(await send('click', { page, selector: '#sort' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await keyboardFocus()).toBe(true);
    expect(await send('click', { page, selector: '#reference' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    expect(await fixture.page.locator('#reference').inputValue()).toBe('LR-41');
    expect(await fixture.page.locator('output').textContent()).toBe('sort:false reference:true ');
  }, 120_000);

  it.each(PATHS)('%s: a right-click delivers the observed page context menu with the secondary button at the point', async path => {
    const { inspect, send, fixture } = await open(path, '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<canvas id="yard" width="240" height="120" aria-label="Yard canvas"></canvas><output></output>';
      const canvas = document.querySelector('#yard')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'mousedown', 'contextmenu', 'pointerup', 'mouseup', 'auxclick', 'click']) {
        canvas.addEventListener(type, event => {
          const mouse = event as MouseEvent;
          if (type === 'contextmenu') event.preventDefault();
          log.value += JSON.stringify([type, mouse.button, mouse.buttons, mouse.offsetX, mouse.offsetY, mouse.defaultPrevented]) + '\n';
        });
      }
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'yard')!;
    const result = await send('click', { page, ref, click_button: 'right', click_point: { x: 30, y: 22 } });
    expect(result).toMatchObject({ status: 'ok', outputs: { clicked: true } });
    const expected = ['pointerdown', 'mousedown', 'contextmenu', 'pointerup', 'mouseup', 'auxclick'].map((type, index) =>
      JSON.stringify([type, 2, index < 3 ? 2 : 0, 30, 22, type === 'contextmenu']));
    expect(await fixture.page.locator('output').textContent()).toBe(expected.join('\n') + '\n');
  }, 120_000);

  it.each(PATHS)('%s: a right-click focuses an enabled control before its menu and honors press vetoes and disabled state', async path => {
    const { inspect, send, fixture } = await open(path, '/keys');
    const setup = (mode: string) => fixture.page.evaluate(mode => {
      document.body.innerHTML = '<form><input id="reference" value="DX-917"><button id="action"'
        + (mode === 'disabled' ? ' disabled' : '') + '>Release</button></form><output></output>'
        + '<span id="unboxed" style="display:contents"><span>Inline target</span></span>';
      const form = document.querySelector('form')!;
      const reference = document.querySelector<HTMLInputElement>('#reference')!;
      const log = document.querySelector('output')!;
      reference.focus();
      for (const type of ['pointerdown', 'mousedown', 'contextmenu', 'pointerup', 'mouseup', 'auxclick', 'click', 'submit']) {
        form.addEventListener(type, event => {
          if (type === 'submit' || type === 'contextmenu' || type === mode) event.preventDefault();
          log.value += type + ':' + (document.activeElement?.id || 'page') + (event.defaultPrevented ? '!' : '') + ' ';
        });
      }
      document.querySelector('#unboxed')!.addEventListener('click', () => { log.value += 'primary activation '; });
    }, mode);
    const traces = {
      enabled: 'pointerdown:reference mousedown:reference contextmenu:action! pointerup:action mouseup:action auxclick:action ',
      mousedown: 'pointerdown:reference mousedown:reference! contextmenu:reference! pointerup:reference mouseup:reference auxclick:reference ',
      pointerdown: 'pointerdown:reference! contextmenu:reference! pointerup:reference auxclick:reference ',
      disabled: 'pointerdown:reference contextmenu:page! pointerup:page auxclick:page ',
    };
    for (const [mode, expected] of Object.entries(traces)) {
      await setup(mode);
      const page = String((await inspect({})).outputs!.page);
      const args = { page, selector: '#action' };
      expect(await send('click', { ...args, click_button: 'right' })).toMatchObject({ status: 'ok', outputs: { clicked: true } });
      expect(await fixture.page.locator('#reference').inputValue()).toBe('DX-917');
      if (mode === 'disabled') {
        expect(await fixture.page.locator('#action').isDisabled()).toBe(true);
        expect(await send('click', args)).toMatchObject({ status: 'error' });
      }
      expect(await send('click', { page, selector: '#unboxed', click_button: 'right' })).toMatchObject({ status: 'error' });
      expect(await fixture.page.locator('output').textContent()).toBe(expected);
    }
  }, 120_000);

  it.each(PATHS)('%s: a middle-click sends auxiliary events and opens a link unless the page cancels', async path => {
    const { inspect, send, fixture } = await open(path, '/keys');
    const original = fixture.page;
    await original.evaluate(() => {
      document.body.innerHTML = '<a id="briefing" href="/second?view=briefing">Open briefing</a><output></output>';
      const link = document.querySelector('#briefing')!;
      const log = document.querySelector('output')!;
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick']) {
        link.addEventListener(type, event => {
          const mouse = event as MouseEvent;
          log.value += `${type}:${mouse.button}:${mouse.buttons} `;
          if (type === 'auxclick' && link.hasAttribute('data-veto')) event.preventDefault();
        });
      }
    });
    const read = await inspect({});
    const page = String(read.outputs!.page);
    const ref = refFor(htmlOf(read), 'briefing')!;
    const context = original.context();
    const previous = context.pages();
    const click = () => send('click', { page, ref, click_button: 'middle' });
    const sequence = 'pointerdown:1:4 mousedown:1:4 pointerup:1:0 mouseup:1:0 auxclick:1:0 ';
    try {
      expect(await click()).toMatchObject({ status: 'ok', outputs: { clicked: true } });
      expect(new URL(original.url()).pathname).toBe('/keys');
      const opened = context.pages().filter(tab => !previous.includes(tab));
      expect(opened.map(tab => new URL(tab.url()).search)).toEqual(['?view=briefing']);
      expect(await original.locator('output').textContent()).toBe(sequence);
      await original.locator('#briefing').evaluate(element => { element.setAttribute('data-veto', ''); });
      expect(await click()).toMatchObject({ status: 'ok', outputs: { clicked: true } });
      expect(context.pages().filter(tab => !previous.includes(tab))).toEqual(opened);
      expect(await original.locator('output').textContent()).toBe(sequence.repeat(2));
    } finally {
      for (const tab of context.pages()) if (!previous.includes(tab)) await tab.close();
    }
  }, 120_000);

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

  it('ordinary: SVG controls drawn as shapes remain actionable in a scoped outline', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<section id="map"><svg width="320" height="96" aria-label="Facility map">'
        + '<g id="harbor" role="button" tabindex="0" aria-label="Harbor marker">'
        + '<rect width="100" height="70"></rect></g>'
        + '<circle id="shore" role="button" tabindex="0" aria-label="Shore marker" cx="160" cy="30" r="22"></circle>'
        + '<g role="button" tabindex="0" aria-label="Hidden marker" aria-hidden="true"><rect x="210" width="50" height="70"></rect></g>'
        + '<path d="M270,15h22v50z"></path></svg></section><output></output>';
      const output = document.querySelector('output')!;
      for (const id of ['harbor', 'shore']) {
        document.getElementById(id)!.addEventListener('click', () => { output.value += id + ' '; });
      }
    });
    const capture = await inspect({ selector: '#map' });
    const html = htmlOf(capture);
    const outline = outlinePage(html).shown.join('\n');
    const targets = browserInteractionTargets(html, { whole: false, truncated: false });
    expect(targets).toMatchObject({ items_complete: true, source_complete: true, captured_clickable_controls: 2 });
    expect(targets.items.map(({ tag, label, role, actions }) => ({ tag, label, role, actions }))).toEqual([
      { tag: 'g', label: 'Harbor marker', role: 'button', actions: ['click'] },
      { tag: 'circle', label: 'Shore marker', role: 'button', actions: ['click'] },
    ]);
    const page = String(capture.outputs!.page);
    for (const { label, ref } of targets.items) {
      expect(outline).toContain(label + '](' + ref);
      expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    }
    expect(await fixture.page.locator('output').textContent()).toBe('harbor shore ');
  }, 120_000);

  it('ordinary: an SVG XLink pointer gesture lands on a painted shape away from its blank center', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<svg width="320" height="88" xmlns:xlink="http://www.w3.org/1999/xlink">'
        + '<a id="map-link" xlink:href="#depot" aria-label="Depot"><rect id="west" x="10" y="20" width="50" height="40"></rect>'
        + '<rect x="250" y="20" width="50" height="40"></rect></a></svg>'
        + '<output></output><section id="depot" tabindex="-1" style="margin-top:900px">Depot</section>';
      const output = document.querySelector('output')!;
      for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, event => {
        const pointer = event as MouseEvent;
        const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
        output.value += type + ':' + (event.target as Element).id + '/' + hit?.id + ' ';
      });
    });
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const ref = /<a\b[^>]* ref="(e\d+)"/.exec(htmlOf(opening))?.[1];
    expect(ref).toMatch(/^e\d+$/);
    expect(await send('click', { page, ref })).toMatchObject({ status: 'ok' });
    expect(await fixture.page.locator('output').textContent()).toBe('pointerdown:west/west pointerup:west/west click:west/west ');
    expect(fixture.page.url()).toBe(base + '/keys#depot');
  }, 120_000);

  it('ordinary: an observed SVG XLink link activates by Enter and rejects a changed destination', async () => {
    const { fixture, inspect, send } = await open('ordinary', '/keys');
    await fixture.page.evaluate(() => {
      document.body.innerHTML = '<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="180" height="50">'
        + '<a id="map-link" tabindex="0" xlink:href="#old"><rect width="180" height="50">'
        + '</rect><title>Depot checkpoint</title></a></svg><output></output>'
        + '<section tabindex="-1" id="current" style="margin-top:900px">Depot</section>';
      const output = document.querySelector('output')!;
      for (const type of ['keydown', 'click', 'keyup']) document.addEventListener(type, event => {
        const id = (event.target as Element).id;
        output.value += type + ':' + id + (type === 'click' ? ':' + (event as MouseEvent).detail : '') + ' ';
      });
      document.querySelector<SVGAElement>('#map-link')!.focus({ preventScroll: true });
    });
    const refOf = (html: string) => /<a\b[^>]* ref="(e\d+)"[^>]*>/.exec(html)?.[1];
    const opening = await inspect({});
    const page = String(opening.outputs!.page);
    const old = refOf(htmlOf(opening));
    expect(old).toMatch(/^e\d+$/);
    expect(htmlOf(opening)).toContain('xlink:href="#old"');
    await fixture.page.locator('#map-link').evaluate(node =>
      node.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '#current'));
    expect(await send('press', { page, ref: old, key: 'Enter' })).toMatchObject({ status: 'error' });
    const trace = () => fixture.page.locator('output').textContent();
    expect(await trace()).toBe('');
    const current = refOf(htmlOf(await inspect({ page })));
    expect(current).toMatch(/^e\d+$/);
    await fixture.page.locator('#map-link').evaluate(node =>
      node.addEventListener('click', event => event.preventDefault(), { once: true }));
    const enter = () => send('press', { page, ref: current, key: 'Enter' });
    expect(await enter()).toMatchObject({ status: 'ok' });
    expect(fixture.page.url()).toBe(base + '/keys');
    expect(await trace()).toBe('keydown:map-link click:map-link:0 keyup:map-link ');
    expect(await enter()).toMatchObject({ status: 'ok' });
    expect(fixture.page.url()).toBe(base + '/keys#current');
    expect(await trace()).toContain('keydown:map-link click:map-link:0 keyup:current ');
    expect(await fixture.page.evaluate(() => document.activeElement?.id)).toBe('current');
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

