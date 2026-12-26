/** D-335 slice O — a page read as an outline, made on the server from the cleaned HTML the Bridge
 *  answers (`bridges/page-outline.ts`). The HTML here is written as `inspectPage` writes it (its
 *  own tags, a closed list of attributes, text and values escaped, refs on what can be acted on);
 *  the real Bridge's HTML through the real adapter is pinned in `browser-toolkit-browser.test.ts`. */

import { describe, expect, it } from 'vitest';

import {
  controlsSaid,
  createPageReadStore,
  findControl,
  outlinePage,
  PAGE_FIND_MAX_LINES,
  PAGE_FIND_SECTIONS,
  PAGE_OUTLINE_LINE_CHARS,
  PAGE_OUTLINE_PART_CHARS,
  PAGE_COVER_NOTE_START,
  PAGE_COVER_NOTE_TAIL,
  PAGE_TEXT_PART_CHARS,
  parseInspectHtml,
} from '../bridges/page-outline.js';

import { browserFieldEvidence } from '../bridges/browser-field-evidence.js';
import { browserControlEvidence } from '../bridges/browser-control-evidence.js';

const URL_ = 'https://en.example.org/wiki/Ada';
const lines = (html: string, url = URL_) => outlinePage(html, { url }).text.split('\n');

describe('native evidence in browser reads', () => {
  it('keeps a bounded quantity readable after a left cut and in the complete block', () => {
    const form = '<label>Quantity <input ref="e2" name="qty" type="number" min="1" max="12" value="1"></label>'
      + '<button ref="e3">Save</button>';
    const html = '<div>' + 'a'.repeat(47) + ' ' + form + ' ' + 'z'.repeat(30) + '</div>';
    const page = outlinePage(html, { lineChars: 100 });
    expect(page.text).toContain('…= 1 (min=1 max=12)](e2)');
    expect(page.blocks.get('b1')).toContain('qty = 1 (min=1 max=12)](e2)');
    expect(findControl(page.controls, 'Quantity')).toMatchObject({ ref: 'e2' });
    expect(page.controls).toEqual(outlinePage(html).controls);
  });

  it('only unquotes canonical whole numbers inside small native bounds with unit steps', () => {
    const field = (value: string, attrs: string) =>
      outlinePage(`<input ref="e1" type="number" name="qty" value="${value}" ${attrs}>`).text;
    const limits = 'min="0" max="99"';
    expect(field('0', limits)).toContain('qty = 0 (min=0 max=99)');
    expect(field('99', limits + ' step="1" disabled')).toContain('qty = 99 disabled (min=0 max=99 step=1)');
    for (const value of ['01', '1.5', '-1', '1e1', '100']) {
      expect(field(value, limits)).toContain(`qty = "${value}"`);
    }
    for (const attrs of ['min="0"', 'min="0" max="100"', 'min="1" max="1"', 'min="2" max="5"',
      limits + ' step="2"', limits + ' step="any"', limits + ' role="slider"', limits + ' autocomplete="one-time-code"']) {
      expect(field('1', attrs), attrs).toContain('qty = "1"');
    }
  });

  it('preserves bounded instructions that precede a multiline field in its named region', () => {
    const instructions = 'Enter an object with sections and totals. Keep the entered cell values as displayed and use the listed column order.';
    const additional = 'Copy each account label from the source. Preserve leading zeroes in the reference and leave an unavailable total empty.';
    const unrelated = 'Historical totals use the following reporting conventions. The full methodology includes exceptions and end-of-year adjustments.';
    const wrapper = (inside: string) => '<section aria-label="Import report">' + inside
      + '<label for="import">Report rows</label><textarea id="import" ref="e1"></textarea></section>';
    const page = outlinePage('<main><p>' + unrelated + '</p>'
      + wrapper('<p>' + instructions + '</p><p>' + additional + '</p>') + '</main>');
    expect(page.text).toContain(instructions);
    expect(page.text).toContain(additional);
    expect(page.text).not.toContain(unrelated);
    expect([...page.blocks.values()]).toContain(unrelated);
    const oversized = instructions.repeat(7);
    const long = outlinePage(wrapper('<p>' + oversized + '</p>'));
    expect(long.text).not.toContain(oversized);
    expect([...long.blocks.values()]).toContain(oversized);
  });

  it('keeps nearby instructions whole for a direct editable multiline field in an unnamed region', () => {
    const distant = 'The rates used in this report are established by the annual methodology. The reference includes detailed guidance on historical adjustments.';
    const instructions = 'Enter a JSON object with a category and a list of records. Each record is an array of text cells in the order shown below. The report adds its headers.';
    const html = (state: string) => '<main><p>' + distant + '</p><h2>Import</h2><p>' + instructions + '</p>'
      + '<dl><dt>Columns</dt><dd>Name | Code</dd></dl><label for="rows">Report rows</label>'
      + '<textarea ref="e1" id="rows"' + state + '></textarea></main>';
    const editable = outlinePage(html(''));
    expect(editable.text).toContain(instructions);
    expect(editable.text).not.toContain(distant);
    expect([...editable.blocks.values()]).toContain(distant);
    const readOnly = outlinePage(html(' readonly'));
    expect(readOnly.text).not.toContain(instructions);
    expect([...readOnly.blocks.values()]).toContain(instructions);
  });

  it('preserves plain text for a server-added locator without altering a displayed lookalike', () => {
    const store = createPageReadStore();
    const page = '7:DOC1';
    const literal = 'Displayed example [selector: "#other"]';
    store.outline(page, { url: URL_, title: 'Policy', truncated: false, whole: true,
      html: `<main><p id="policy">Support is available.</p><p>${literal}</p></main>` });
    const part = store.part(page, 1)!;
    expect(part.text).toBe(`Support is available. [selector: "#policy"]\n${literal}`);
    expect(part.plainOutlineLines).toEqual({ 0: 'Support is available.' });
  });

  it('binds a frame label to the live title of its embedded document', () => {
    const page = outlinePage('<main><iframe title="North preview" data-recued-frame-document-title="Gate register"'
      + ' data-recued-frame-document-language="fr-CA">'
      + '<p>Preview ready</p></iframe></main>');
    expect(page.text).toContain('Frame label "North preview", embedded document title "Gate register", embedded document language fr-CA');
  });

  it('keeps declared language alternate addresses separate from page prose', () => {
    const page = outlinePage('<main data-recued-document-language-alternates="[{&quot;language&quot;:&quot;fr-CA&quot;,'
      + '&quot;address&quot;:&quot;/manuals/dispatch-fr&quot;}]"><p>Read the current guide.</p></main>');
    expect(page.text).toContain('[declared language alternate fr-CA /manuals/dispatch-fr]');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Read the current guide.');
  });

  it('binds file metadata to selected names without changing the text of the selection', () => {
    const read = (metadata = '') => outlinePage('<main><input ref="e1" type="file" aria-label="Attachments"'
      + ' data-recued-file-count="2" data-recued-file-names="[&quot;a.bin&quot;,&quot;b.bin&quot;]"' + metadata + '></main>');
    const metadata = ' data-recued-file-metadata="[{&quot;name&quot;:&quot;a.bin&quot;,&quot;size&quot;:17,&quot;type&quot;:&quot;&quot;},'
      + '{&quot;name&quot;:&quot;b.bin&quot;,&quot;size&quot;:93,&quot;type&quot;:&quot;image/png&quot;}]"';
    const page = read(metadata);
    expect(page.text).toContain('"a.bin" (17 bytes), "b.bin" (93 bytes, MIME type "image/png")');
    expect(page.lines.map(line => line.plain)).toEqual(read().lines.map(line => line.plain));
  });

  it('distinguishes clipped overflow from hidden overflow on named panels', () => {
    const page = outlinePage('<main><section role="region" ref="e1" aria-label="Review" data-recued-overflow-y="hidden">'
      + '<p>Review entries</p></section><section role="region" ref="e2" aria-label="Archive" data-recued-overflow-y="clip">'
      + '<p>Archive entries</p></section></main>');
    expect(page.text).toContain('hidden vertical overflow allows programmatic scrolling');
    expect(page.text).toContain('clipped vertical overflow blocks programmatic scrolling');
    expect(page.text).toContain(': Review](e1)');
    expect(page.text).toContain(': Archive](e2)');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Review entries Archive entries');
  });

  it('keeps an empty output reset value distinct from the live output text', () => {
    const page = outlinePage('<main><p><output aria-label="Intake total" data-recued-bidi="isolate"'
      + ' data-recued-output-reset-value="">42 parcels</output></p></main>');
    expect(page.text).toContain('output "Intake total", form reset sets an empty value');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('42 parcels');
  });

  it('preserves rendered separators in output, table cells and link captions while matching normalized names', () => {
    const base = '1\u202f250,00\u00a0€';
    const adjusted = '1\u2007930,50\u00a0€';
    const page = outlinePage('<main><p>Base \t <output>1<span>\u202f</span>250,00\u00a0€</output></p>'
      + '<table><tr><td>' + adjusted + '</td><td><a ref="e1" href="/details">' + base + '</a></td></tr></table></main>', { url: URL_ });
    expect(page.text).toContain('Base ' + base);
    expect(page.text).toContain('| ' + adjusted + ' | [link: ' + base + '](e1)');
    expect(page.lines[0]?.plain).toBe('Base ' + base);
    expect(findControl(page.controls, '1 250,00 €', 'link')).toMatchObject({ ref: 'e1' });
  });

  it('preserves rendered separators in both the clipped excerpt and its full block', () => {
    const first = '1\u202f250,00\u00a0€', last = '1\u2007930,50\u00a0€';
    const page = outlinePage('<p>' + first + ' extended content '.repeat(10) + last + '</p>', { lineChars: 50 });
    expect(page.text).toContain(first);
    expect(page.text).toContain(last + '…(b1)');
    expect(page.blocks.get('b1')).toBe(first + ' extended content'.repeat(10) + ' ' + last);
  });

  it('keeps layout evidence separate from literal preformatted text', () => {
    const page = outlinePage('<main><pre data-recued-tab-size="38px" data-recued-pre-wrap="true">A\tB</pre></main>');
    expect(page.text).toContain('computed tab-size 38px');
    expect(page.text).toContain('preformatted wrapping enabled');
    expect(page.lines.map(line => line.plain).join('').trim()).toBe('A\tB');
  });

  it('preserves a background URL layer number across layers without a direct URL', () => {
    const page = outlinePage('<main><div role="img" aria-label="Gate plan"'
      + ' data-recued-background-image-layers="[null,&quot;/grid.svg&quot;,null,&quot;/floor.svg&quot;]"></div><p>Use this image.</p></main>');
    expect(page.text).toContain('image "Gate plan", background layer 2 address /grid.svg, background layer 4 address /floor.svg');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Use this image.');
  });

  it('shows coordinate evidence for a named SVG without rendered text', () => {
    const page = outlinePage('<main><svg role="img" aria-label="Gate schematic" data-recued-svg-view-box="-12 4 64 40"></svg></main>');
    expect(page.text).toContain('"Gate schematic" SVG viewBox -12 4 64 40');
  });

  it('keeps a nested tree item’s level on its own ref', () => {
    const page = outlinePage('<main><div role="tree"><div role="treeitem" ref="e1" data-recued-tree-level="1"'
      + ' aria-label="Dispatch folder">Dispatch folder<div role="group">'
      + '<div role="treeitem" ref="e2" data-recued-tree-level="2" aria-label="Dispatch sheet">Dispatch sheet</div>'
      + '</div></div></div></main>');
    expect(page.text).toContain('[tree level 1] [div role="treeitem": Dispatch folder](e1)');
    expect(page.text).toContain('[div role="treeitem": Dispatch sheet](e2) [tree level 2]');
  });

  it('preserves the submitter contribution and the query behavior of the native route', () => {
    const page = outlinePage('<button ref="e1" data-recued-submit-route="GET /archive?mode=preview"'
      + ' data-recued-submit-action-query="replace" data-recued-submit-entry="[&quot;operation&quot;,&quot;Hold + review&quot;]">Queue</button>');
    expect(page.text).toContain('GET /archive?mode=preview');
    expect(page.text).toContain('GET replaces the action query with form fields');
    expect(page.text).toContain('submitter contributes "operation"="Hold + review"');
  });

  it('keeps buffered media time separate from its seek capability', () => {
    const page = outlinePage('<video ref="e1" aria-label="Gate clip" controls data-recued-media-state="paused"'
      + ' data-recued-media-current="0s" data-recued-media-duration="8s" data-recued-media-seekable="true"'
      + ' data-recued-media-buffered="0–1.008s"></video>');
    expect(page.text).toContain('[buffered 0–1.008s]');
    expect(page.text).toContain('paused at 0s / 8s, seekable');
  });

  it('keeps a document referrer policy separate from a local override', () => {
    const page = outlinePage('<body data-recued-document-referrer-policy="no-referrer"><p>'
      + '<a ref="e1" href="/inherited">Open intake</a></p><p>'
      + '<a ref="e2" href="/override" data-recued-link-referrer-policy="origin">Open draft</a></p></body>', { url: URL_ });
    expect(page.text).toContain('[links send no referrer by default]');
    expect(page.text).toContain('[link: Open intake](e1) [sends no referrer under document policy]');
    expect(page.text).toContain('[link: Open draft](e2) [sends only the source origin as referrer]');
  });

  it('binds an aggregate hidden validation blocker to the submitter it affects', () => {
    const page = outlinePage('<form><button ref="e1" data-recued-hidden-submit-blockers="count-1">Send review</button></form>'
      + '<form><button ref="e2" data-recued-submit-validation="skip">Save draft</button></form>');
    const send = page.lines.find(line => line.text.includes('Send review'));
    const draft = page.lines.find(line => line.text.includes('Save draft'));
    expect(send?.text).toContain('1 hidden invalid field blocks form submission');
    expect(draft?.text).toContain('skips native form validation');
    expect(draft?.text).not.toContain('hidden invalid field');
  });

  it('keeps accessible media labels available alongside live pitch evidence', () => {
    const html = '<main><video aria-label="Gate walkthrough" data-recued-media-preserves-pitch="false"></video>'
      + '<video aria-label="Archive"></video></main>';
    const evidence = browserFieldEvidence(html, { whole: true, truncated: false });
    expect(evidence?.items).toEqual([{ tag: 'video', fields: { aria_label: { source: 'aria-label', value: 'Gate walkthrough' } } }]);
  });

  it('keeps canonical and typographic annotations separate from plain text', () => {
    const page = outlinePage('<body data-recued-canonical-address="/guides/seal"><p>Use the <span'
      + ' data-recued-script-position="sub">Q7</span> mark.</p></body>');
    expect(page.text).toContain('[canonical address /guides/seal]');
    expect(page.text).toContain('[subscript, text="Q7"]');
    const plain = page.lines.map(line => line.plain).join(' ').trim();
    expect(plain).toBe('Use the Q7 mark.');
  });

  it('keeps declared feed addresses independent of language alternates and copied prose', () => {
    const page = outlinePage('<main data-recued-document-feeds="[{&quot;kind&quot;:&quot;rss&quot;,&quot;address&quot;:&quot;/feeds/dispatch.xml&quot;}]"'
      + ' data-recued-document-language-alternates="[{&quot;language&quot;:&quot;fr&quot;,&quot;address&quot;:&quot;/fr/dispatch&quot;}]">'
      + '<p>Dispatch log.</p></main>', { url: URL_, lineChars: 80 });
    expect(page.text).toContain('[declared RSS feed /feeds/dispatch.xml]');
    expect(page.text).toContain('[declared language alternate fr /fr/dispatch]');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Dispatch log.');
  });

  it('reports a declared autofocus target independently of the live keyboard focus', () => {
    const page = outlinePage('<main><input ref="e1" aria-label="Lane entry" data-recued-autofocus="on">'
      + '<input ref="e2" aria-label="Parcel entry" data-recued-focused></main>');
    expect(page.text).toContain('[input: Lane entry](e1) [autofocus declared]');
    expect(page.text).toContain('[input: Parcel entry](e2) [keyboard focus for press]');
  });

  it('reports a passive viewport policy without giving the viewport an interaction ref', () => {
    const page = outlinePage('<main><section role="region" aria-label="Inspection queue"'
      + ' data-recued-scroll-padding="top=32px" data-recued-touch-action="none">'
      + '<p>Parking row</p></section></main>');
    expect(page.text).toContain('[scroll region "Inspection queue"] [scroll padding top 32px] [CSS touch-action: none]');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Parking row');
    expect(page.text).not.toMatch(/\(e\d+\)/);
  });

  it('retains an addressable list item’s leading emphasis and fieldset names in the outline', () => {
    const page = outlinePage('<main><ul><li id="record"><strong>Dispatch north</strong> Routine work.</li>'
      + '<li><strong>Dispatch south</strong> Closed.</li></ul>'
      + '<form><fieldset id="ledger" aria-label="Income"><input ref="e1" aria-label="Amounts"></fieldset>'
      + '<fieldset id="changes" aria-label="Adjustments"><input ref="e2" aria-label="Amounts"></fieldset></form></main>');
    expect(page.text).toContain('[strong, text="Dispatch north"] Routine work. [selector: "#record"]');
    expect(page.lines.find(line => line.text === '[fieldset "Income", 1 observed input]')?.labelledGroup?.target).toBe('selector: "#ledger"');
    expect(page.lines.find(line => line.text === '[fieldset "Adjustments", 1 observed input]')?.labelledGroup?.target).toBe('selector: "#changes"');
    expect(page.lines.find(line => line.plain.includes('Dispatch north'))?.plain).toBe('- Dispatch north Routine work.');
  });

  it('keeps viewport padding and target margin tied to their own elements', () => {
    const view = outlinePage('<main><section role="region" aria-label="Route list" data-recued-scroll-padding="top=12px">'
      + '<h2 data-recued-scroll-margin="top=24px">Routes</h2></section></main>');
    expect(view.text).toContain('[scroll region "Route list"] [scroll padding top 12px]');
    expect(view.text).toContain('## Routes [scroll margin top 24px]');
    expect(view.lines.find(line => line.text.includes('## Routes'))?.plain).toBe('## Routes');
  });

  it('keeps document relations and edit citations out of copied prose', () => {
    const page = outlinePage('<main data-recued-next-page="/manual/next" data-recued-previous-page="/manual/previous">'
      + '<p>Review the revised procedure: <ins datetime="2026-06-04" data-recued-edit-source="/decision/authorization-8">'
      + 'use the new seal</ins> before sending the next parcel.</p></main>', { url: URL_, lineChars: 80 });
    expect(page.text).toContain('declared next page /manual/next');
    expect(page.text).toContain('declared previous page /manual/previous');
    expect(page.text).toContain('[insertion source /decision/authorization-8]');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Review the revised procedure: use the new seal before sending the next parcel.');
  });

  it('keeps native text selection policy beside the passage and out of copied text', () => {
    const page = outlinePage('<main><p data-recued-text-selection="none">Receiving K20</p>'
      + '<p>Dispatch A17</p></main>');
    expect(page.text).toContain('Receiving K20 [CSS user-select: none]');
    expect(page.lines.map(line => line.plain).join(' ').trim()).toBe('Receiving K20 Dispatch A17');
  });

  it('keeps a declared editor error separate from native validation', () => {
    const page = outlinePage('<main><p><input ref="e1" aria-label="Review" aria-invalid="grammar" value="Check the draft"></p>'
      + '<p><input ref="e2" aria-label="Approval" required data-recued-invalid-reasons="value-missing"></p></main>');
    const review = page.lines.find(line => line.text.includes('Review'));
    const approval = page.lines.find(line => line.text.includes('Approval'));
    expect(review?.text).toContain('declared grammar error');
    expect(review?.text).not.toContain('native invalid');
    expect(approval?.text).toContain('native invalid: value missing');
    expect(approval?.text).not.toContain('declared grammar error');
  });

  it('preserves a clickable text fragment next to an addressable section', () => {
    const page = outlinePage('<main><p><a ref="e1" href="#:~:text=Gate%20details" data-recued-fragment-text="true">Find passage</a></p>'
      + '<p><a ref="e2" href="#gate">Gate section</a></p><h2 id="gate">Gate details</h2></main>', { url: URL_ });
    expect(page.text).toContain('[link: Find passage](e1) [text fragment targets a passage in this page]');
    expect(page.text).toContain('read(find: "#gate")');
  });

  it('binds quotation sources and defined terms while preserving the readable text', () => {
    const page = outlinePage('<main><blockquote data-recued-quote-source="https://docs.example/manual#seal">Seal bags.</blockquote>'
      + '<p>Read the <dfn data-recued-defined-term="Counter seal ticket">CST</dfn> first.</p></main>');
    expect(page.text).toContain('quotation source https://docs.example/manual#seal');
    expect(page.text).toContain('defined term "Counter seal ticket"');
    const plain = page.lines.map(line => line.plain).join('\n');
    expect(plain).toContain('Seal bags.');
    expect(plain).toContain('Read the CST first.');
    expect(plain).not.toContain('docs.example');
    expect(plain).not.toContain('Counter seal ticket');
  });

  it('uses the effective editing mode when native styling overrides the authored attribute', () => {
    const page = outlinePage('<div role="textbox" ref="e1" aria-label="Dispatch note" contenteditable="true"'
      + ' data-recued-editor-mode="plaintext-only">Draft</div>');
    expect(page.text).toContain('editing="plain text only"');
    expect(page.text).toContain('Dispatch note = "Draft"');
    expect(page.text).not.toContain('contenteditable="true"');
  });

  it('includes the accessible label of an otherwise empty live region with declared change types', () => {
    const html = '<main><section role="status" aria-label="Dispatch notice" aria-relevant="all"></section>'
      + '<section aria-label="Archive"></section></main>';
    const evidence = browserFieldEvidence(html, { whole: true, truncated: false });
    expect(evidence?.items).toEqual([{ tag: 'section', fields: { aria_label: { source: 'aria-label', value: 'Dispatch notice' } } }]);
  });
});

describe('D-335 slice O — the Bridge\'s HTML, parsed', () => {
  it('distinguishes a decoded image label from a captured fallback', () => {
    const page = outlinePage('<div><img alt="Seal SC-578"><img alt="Seal SC-823" data-recued-image-fallback></div>');
    expect(page.text).toBe('[image: Seal SC-578][image fallback: Seal SC-823]');
  });

  it('keeps the live native range value in a scoped read when ARIA has a different reading', () => {
    const page = outlinePage('<input ref="e1" type="range" aria-label="Feed" value="51" aria-valuenow="40" aria-valuetext="Low">',
      { region: true });
    expect(page.lines.map(line => line.plain)).toContain('Feed = 51');
    expect(page.text).toContain('[accessible value text "Low"]');
  });

  it('preserves a padded native list marker while exposing the literal item text', () => {
    const page = outlinePage('<ol><li data-recued-list-ordinal="7" data-recued-list-marker="07">Bench setup</li></ol>');
    expect(page.text).toContain('text="Bench setup"');
    expect(page.lines[0]?.plain).toBe('07. Bench setup');
  });

  it('preserves literal text and control names around language-tagged and marked phrases', () => {
    const page = outlinePage('<p>Quote: <mark lang="fr-CA">bon relais</mark>.</p>'
      + '<button ref="e1"><span lang="fr-CA">Proof</span></button>');
    expect(page.text).toContain('highlighted, text language "fr-CA", text="bon relais"');
    expect(page.lines[0]?.plain).toBe('Quote: bon relais.');
    expect(findControl(page.controls, 'Proof', 'button')).toMatchObject({ ref: 'e1' });
  });

  it('keeps the authored selector evidence for implicit native submitters', () => {
    const page = outlinePage('<button ref="e1" data-recued-button-type="submit">First</button>'
      + '<button ref="e2" type="commit" data-recued-button-type="submit">Second</button>');
    expect(page.text).not.toContain('type="submit"');
    expect(page.text).toContain('type="commit"');
    expect(page.text.match(/submits its form/g)).toHaveLength(2);
  });

  it('uses a captured native button caption in the outline and in name lookup', () => {
    const page = outlinePage('<input ref="e1" type="reset" data-recued-button-caption="Zurücksetzen">'
      + '<input ref="e2" type="reset" value="Discard checklist">'
      + '<input ref="e3" type="reset" value="">');
    expect(page.text).toContain('Zurücksetzen');
    expect(findControl(page.controls, 'Zurücksetzen', 'button')).toMatchObject({ ref: 'e1' });
    expect(findControl(page.controls, 'Discard checklist', 'button')).toMatchObject({ ref: 'e2' });
  });

  it('keeps top-of-page navigation actionable alongside ordinary section links', () => {
    const page = outlinePage('<nav><a ref="e1" href="#" data-recued-fragment-top="true">Index</a> '
      + '<a ref="e2" href="#details">Details</a></nav><h2 id="details">Details</h2>', { url: URL_ });
    expect(page.text).toContain('[link: Index](e1) [jumps to top of this page]');
    expect(page.text).toContain('read(find: "#details")');
    expect(findControl(page.controls, 'Index', 'link')).toMatchObject({ ref: 'e1' });
  });

  it('keeps the labels of standalone images and named layout regions visible', () => {
    const page = outlinePage('<main><img alt="Front badge" data-recued-description="A label for the first inspection station"> '
      + '<img alt="Rear badge" data-recued-description="A label for the second inspection station"> '
      + '<section ref="e1" aria-label="Gate notice" data-recued-writing-mode="vertical-rl">Sample routing notice</section></main>');
    expect(page.shown.find(line => line.includes('first inspection station'))).toContain('[image: Front badge]');
    expect(page.shown.find(line => line.includes('second inspection station'))).toContain('[image: Rear badge]');
    expect(page.shown.find(line => line.includes('vertical-rl'))).toContain('[section: Gate notice](e1)');
    expect(page.lines.some(line => line.plain === 'Sample routing notice')).toBe(true);
  });

  it('shows checked and unchecked states from live native and ARIA controls', () => {
    const html = '<input ref="e1" type="checkbox" aria-label="Sleeve" aria-checked="true" data-recued-native-check-state="false">'
      + '<input ref="e2" type="checkbox" aria-label="Cover" aria-checked="false" data-recued-native-check-state="true" checked>'
      + '<div ref="e3" role="checkbox" aria-label="Receipt" aria-checked="true"></div>'
      + '<input ref="e4" type="checkbox" aria-label="Ticket" aria-checked="mixed" data-recued-native-check-state="false">'
      + '<input ref="e5" type="CHECKBOX" aria-label="Stamp" aria-checked="false" data-recued-native-check-state="true" checked>'
      + '<input ref="e6" type="checkbox" aria-label="Completed">'
      + '<div ref="e7" role="checkbox" aria-label="Package" aria-checked="false"></div>'
      + '<div ref="e8" role="checkbox" aria-label="Unknown"></div>';
    const page = outlinePage(html);
    expect(page.text).toContain('Sleeve unchecked](e1)');
    expect(page.text).toContain('Cover checked](e2)');
    expect(page.text).toContain('Receipt checked](e3)');
    expect(page.text).toContain('Completed unchecked](e6)');
    expect(page.text).toContain('Package unchecked](e7)');
    expect(page.text).toContain('Unknown](e8)');
    expect(browserControlEvidence(html, { whole: true, truncated: false })?.items.map(item => item.checked))
      .toEqual([false, true, true, false, true, false, false, undefined]);
  });

  it('keeps the keyboard input label outside the literal key sequence', () => {
    const page = outlinePage('<p>Press <kbd>Shift + F3</kbd>.</p>');
    expect(page.text).toContain('`Shift + F3` [keyboard input]');
    expect(page.lines[0]?.plain).toBe('Press Shift + F3.');
  });

  it('excludes structural placeholders from outlines, text, controls and field evidence', () => {
    const visible = '<p>Visible</p><input ref="e2" name="public" value="Ada">';
    const placeholders = '<p data-recued-structural-only><p>Hidden</p></p>'
      + '<input data-recued-structural-only ref="e99" name="private" value="secret">'
      + '<script data-recued-structural-only></script><meta data-recued-structural-only>';
    const html = `<body>${placeholders}${visible}</body>`;
    expect(outlinePage(html, { url: URL_ })).toEqual(outlinePage(`<body>${visible}</body>`, { url: URL_ }));
    expect(browserFieldEvidence(html, { whole: true, truncated: false }))
      .toEqual(browserFieldEvidence(`<body>${visible}</body>`, { whole: true, truncated: false }));
    const preserved = parseInspectHtml(html, true);
    expect(JSON.stringify(preserved)).not.toMatch(/Hidden|secret|private|e99/);
    expect(JSON.stringify(preserved)).toContain('structuralOnly');
  });

  it('reads its escaped text and attributes, void elements and booleans, and tolerates what it never writes', () => {
    const root = parseInspectHtml('<body><p class="a b">x &lt;y&gt; &amp; "z"<br>w</p><input ref="e1" value="a &quot;b&quot;" disabled><a href="#q">q</a> 1 < 2</body>');
    const body = root.children[0] as { tag: string; children: Array<{ kind: string; tag?: string; text?: string; attrs?: Record<string, unknown> }> };
    expect(body.tag).toBe('body');
    const p = body.children[0] as unknown as { attrs: Record<string, unknown>; children: Array<{ kind: string; text?: string; tag?: string }> };
    expect(p.attrs.class).toBe('a b');
    expect(p.children.map((c) => c.kind === 'text' ? c.text : `<${c.tag!}>`)).toEqual(['x <y> & "z"', '<br>', 'w']);
    const input = body.children[1] as unknown as { tag: string; attrs: Record<string, unknown>; children: unknown[] };
    expect(input).toMatchObject({ tag: 'input', attrs: { ref: 'e1', value: 'a "b"', disabled: true }, children: [] });
    // A "<" that opens no tag is text.
    expect((body.children.at(-1) as { text?: string }).text).toBe(' 1 < 2');
  });
});

describe('D-335 slice O — one line per block, what can be acted on as [label](ref)', () => {
  it('distinguishes identically named links and buttons without changing lookup names or page text', () => {
    const out = outlinePage('<main><p>Use <a ref="e24" href="/login">Login</a> first.</p>'
      + '<p><button ref="e25">Login</button></p><p><input ref="e26" type="email" aria-label="Email"></p>'
      + '<p><span ref="e27" role="button">Continue</span></p>'
      + '<p><span ref="e28" role="link">Docs</span></p><p><button ref="e29" role="link">Help</button></p>'
      + '<p><button ref="e30" disabled>Cancel</button></p></main>', { url: URL_ });
    expect(out.shown).toEqual(['Use [link: Login](e24) first.', '[button: Login](e25)', '[input type="email": Email](e26)',
      '[span role="button": Continue](e27)', '[span role="link": Docs](e28)', '[button role="link": Help](e29)', '[button: Cancel disabled](e30)']);
    expect(findControl(out.controls, 'Login', 'link')).toMatchObject({ ref: 'e24', control: { names: ['Login'] } });
    expect(findControl(out.controls, 'Login', 'button')).toMatchObject({ ref: 'e25', control: { names: ['Login'] } });
    expect(findControl(out.controls, 'Continue', 'button')).toMatchObject({ ref: 'e27' });
    expect(findControl(out.controls, 'Help', 'link')).toMatchObject({ ref: 'e29' });
    expect(out.lines[0]!.plain).toBe('Use Login first.');
  });

  it('headings, paragraphs, nested lists, a quote, and a table row of cells', () => {
    expect(lines('<body><h1>Ada</h1><p>Mathematician.</p><ul><li>One<ul><li>Inner</li></ul></li><li>Two</li></ul>'
      + '<blockquote>Said.</blockquote><table><tbody><tr><th>Born</th><td>10 December 1815</td></tr></tbody></table></body>'))
      .toEqual(['# Ada', 'Mathematician.', '- One', '  - Inner', '- Two', '> Said.', '| Born | 10 December 1815']);
  });

  it('shows a short addressable paragraph selector only in the outline', () => {
    const out = outlinePage('<main><p id="excerpt">Observe the <i>formatted</i> note.</p>'
      + '<p id="duplicate">First copy</p><p id="duplicate">Second copy</p>'
      + '<p id="shadow" data-recued-id-unaddressable>Shadow copy</p>'
      + '<iframe><p id="nested">Frame copy</p></iframe>'
      + `<p id="${'a'.repeat(100)}">Long identifier</p></main>`);
    expect(out.shown).toEqual(['Observe the formatted note. [selector: "#excerpt"]', 'First copy',
      'Second copy', 'Shadow copy', '(Frame.)', ' Frame copy', 'Long identifier']);
    expect(out.lines[0]?.plain).toBe('Observe the formatted note.');
    expect(out.controls).toEqual([]);
  });

  it('a link, a field named by its label (whose own line goes), a checkbox, a list with its choice, a text area, buttons', () => {
    expect(lines('<body><p>See <a ref="e1" href="https://x.org/a">the page</a>.</p>'
      + '<div><label for="q">Search for</label><input ref="e2" id="q" type="search" value="ada"></div>'
      + '<div><input ref="e3" type="checkbox" checked aria-label="Remember me"></div>'
      + '<div><select ref="e4" aria-label="Country"><option>France</option><option selected>Japan</option></select></div>'
      + '<div><textarea ref="e5" placeholder="Note">Hello</textarea></div>'
      // Side by side in one block, they share its line.
      + '<div><button ref="e6">Send</button><span ref="e7" role="button" tabindex="0">Close</span></div></body>'))
      .toEqual(['See [link: the page](e1).', '[input type="search": Search for = "ada"](e2 #q)', '[input type="checkbox": Remember me checked](e3)',
        '[select: Country = "Japan": France | Japan](e4)', '[textarea: Note = "Hello"](e5)', '[button: Send](e6) [span role="button": Close](e7)']);
  });

  it('keeps all selected labels in a multiple select, including grouped options', () => {
    const html = '<main><select ref="e1" multiple aria-label="Tags"><option value="a" selected>Alpha</option>'
      + '<optgroup label="Other"><option value="b" selected>Beta</option><option value="c">Gamma</option></optgroup></select></main>';
    const out = outlinePage(html);
    expect(out.text).toBe('[select multiple: Tags = ["Alpha","Other / Beta"]: Alpha | Other (Beta | Gamma)](e1)'
      + ' [typeahead: press letter keys]');
    expect(out.controls).toMatchObject([{ ref: 'e1', kind: 'list', names: ['Tags'] }]);
    expect(findControl(out.controls, 'Tags')).toMatchObject({ ref: 'e1' });
  });

  it('keeps a compact native result table aligned through the middle fields', () => {
    const columns = ['Origin', 'Destination', 'Passengers', 'Cabin', 'Stops', 'Currency',
      'Date', 'Weekday', 'Observed at', 'Status', 'Matching offers', 'Lowest fare'];
    const values = ['Lumen', 'North Cove', '1', 'Economy', 'nonstop', 'CAD',
      '2027-06-14', 'Monday', '2027-03-01T14:20:00-05:00', 'empty', '0', ''];
    const row = (tag: string, cells: string[]) => '<tr>' + cells.map(cell => '<' + tag + '>' + cell + '</' + tag + '>').join('') + '</tr>';
    const table = '<table><thead>' + row('th',columns) + '</thead><tbody>' + row('td',values) + '</tbody></table>';
    const view = outlinePage(table);
    expect(view.text).toContain(columns.join(' | '));
    expect(view.text).toContain('CAD | 2027-06-14 | Monday | 2027-03-01T14:20:00-05:00 | empty | 0');
    const bounded = outlinePage(table, { lineChars: 45 });
    expect(bounded.text).not.toContain('2027-06-14 | Monday');
    const long = outlinePage('<table><tbody>' + row('td', ['first', 'long text '.repeat(40), 'last']) + '</tbody></table>');
    expect(long.blocks.size).toBe(1);
  });

  it('keeps the current values of middle fields in a bounded inline form row', () => {
    const form = '<form><select ref="e1" aria-label="Session type"><option>Self-guided entry</option>'
      + '<option>Guided theatre tour</option></select><input ref="e2" type="date" aria-label="Date" value="2027-06-17">'
      + '<select ref="e3" aria-label="Time"><option selected>15:30</option><option disabled>21:00</option></select>'
      + '<select ref="e4" aria-label="Included option"><option>Spanish</option><option>English</option></select>'
      + '<select ref="e5" aria-label="Guests"><option>1</option><option>2</option><option>3</option></select>'
      + '<button ref="e6" type="submit">Review checkout</button></form>';
    const shown = outlinePage(form);
    expect(shown.shown).toHaveLength(1);
    expect(shown.text).toContain('[input type="date": Date = "2027-06-17"](e2)');
    expect(shown.text).toMatch(/Time = "15:30"[^\n]*\]\(e3\)/u);
    expect(shown.text).toContain('[button type="submit": Review checkout](e6)');
    expect(shown.blocks.size).toBe(0);
    expect(outlinePage(form, { lineChars: 36 }).blocks.size).toBe(1);

    const longerForm = '<form>' + Array.from({ length: 20 }, (_, index) =>
      `<input type="text" aria-label="Reference ${index}" ref="e${index + 1}" value="Long reference value">`).join('') + '</form>';
    expect(outlinePage(longerForm).blocks.size).toBe(1);
  });

  it('keeps a textarea value literal in its outline and the full line for a cut outline', () => {
    const value = 'Dock-4  until release\n\tCheck  seal';
    const html = `<main><p>Draft  note <textarea ref="e1" aria-label="Handoff note">${value}</textarea> stays  here.</p></main>`;
    const exact = `Draft note [textarea: Handoff note = ${JSON.stringify(value)}](e1) stays here.`;
    const result = outlinePage(html);
    expect(result.text).toBe(exact);
    expect(result.lines[0]?.text).toBe(exact);
    expect(result.lines[0]?.plain).toBe('Draft note stays here.');
    const cut = outlinePage(html, { lineChars: 24 });
    expect([...cut.blocks.values()]).toContain(exact);
  });

  it('a long list is cut with its line, and its block names every option', () => {
    const countries = Array.from({ length: 30 }, (_, i) => `<option>Country ${String(i + 1)}</option>`).join('');
    const outline = outlinePage(`<body><div><select ref="e1" aria-label="Country">${countries}</select></div></body>`, { url: URL_ });
    // Slice AU — one link, cut in its label's middle: its first options and its last.
    expect(outline.text).toMatch(/^\[select: Country: Country 1 \| Country 2 \| [^\]]*…[^\]]*Country 29 \| Country 30\]\(e1\)…\(b1\)$/);
    expect(outline.blocks.get('b1')).toMatch(/Country 29 \| Country 30\]\(e1\)$/);
  });

  it('a field or a button names its own id, for a step by selector; a link\'s own id stays out', () => {
    expect(lines('<body><div><input ref="e1" id="email" type="email" aria-label="Email"><button ref="e2" id="go">Go</button>'
      + '<a ref="e3" id="up_45789" href="https://h.n/vote">vote</a><input ref="e4" id="2col:x" aria-label="Odd"></div></body>'))
      .toEqual(['[input type="email": Email](e1 #email) [button: Go](e2 #go) [link: vote](e3) [input: Odd](e4)']);
  });

  it('a link to a part of the same page names its #id; a link elsewhere does not', () => {
    expect(lines('<body><ul><li><a ref="e1" href="https://en.example.org/wiki/Ada#Early_life">Early life</a></li>'
      + '<li><a ref="e2" href="#Work">Work</a></li><li><a ref="e3" href="https://en.example.org/wiki/Byron#Life">Byron</a></li>'
      + '<li><a ref="e4" href="#Work" data-recued-link-target="_blank">Work in separate tab</a></li></ul></body>'))
      .toEqual(['- [link: Early life](e1 #Early_life)', '- [link: Work](e2 #Work)', '- [link: Byron](e3)',
        '- [link: Work in separate tab](e4) [target=_blank, new tab; use its page handle]']);
  });

  it('things side by side get the space the page shows, but none inside brackets; a citation reads [1]', () => {
    expect(lines('<body><table><tbody><tr><td>668 points by <a ref="e1" href="https://h.n/u">josemrb</a><span><a ref="e2" href="https://h.n/i">2 hours ago</a></span></td></tr>'
      + '<tr><td><a ref="e3" href="https://h.n/s">Sshole</a><span> (<a ref="e4" href="https://h.n/f">sshhole.com</a>)</span></td></tr></tbody></table>'
      + '<p>Lovelace<sup><a ref="e5" href="#cite_note-1"><span>[</span>1<span>]</span></a></sup></p></body>'))
      .toEqual(['| 668 points by [link: josemrb](e1) [link: 2 hours ago](e2)', '| [link: Sshole](e3) ([link: sshhole.com](e4))', 'Lovelace [link: [1]](e5 #cite_note-1)']);
  });

  it('a space the Bridge dropped from an element of its own is a space again, but none after an opening bracket or before a closing mark', () => {
    // Captures can contain empty separator spans, including from older Bridge versions.
    expect(lines('<body><table><tbody><tr><th>First<span></span>appeared</th><td>January<span></span>20, 2012<span><span>;</span><span></span>14 years ago</span></td></tr></tbody></table>'
      + '<p>(<abbr title="born">b.</abbr><span></span>1894) <a ref="e1" href="https://x.org/k">Kulikovsky</a><span></span>– 1958</p>'
      + '<h2>Did you know<span></span>...</h2><p>wo<wbr>rd (<span></span>x)</p>'
      + '<p>Find sources: <a ref="e2" href="https://x.org/s">"Go"<span></span>programming language</a></p></body>'))
      .toEqual(['| First appeared | January 20, 2012; 14 years ago', '(b. 1894) [link: Kulikovsky](e1) – 1958', '## Did you know...', 'word (x)',
        'Find sources: [link: "Go" programming language](e2)']);
  });

  it('a row stays one line around a link in a center or div; a list or paragraph in a cell makes its own lines', () => {
    expect(lines('<body><table><tbody><tr><td>1.</td><td><center><a ref="e1" href="https://h.n/v"><div title="upvote"></div></a></center></td>'
      + '<td><a ref="e2" href="https://h.n/s">Story</a></td></tr>'
      + '<tr><td>Known for</td><td><ul><li>Engines</li><li>Notes</li></ul></td></tr></tbody></table></body>'))
      .toEqual(['| 1. | [link: upvote](e1) | [link: Story](e2)', 'Known for', '- Engines', '- Notes']);
  });

  it('a picture shows the start of its description, so its caption beside it is not what a cut takes; its block holds it whole', () => {
    const outline = outlinePage('<body><table><tbody><tr><td><a ref="e1" href="https://x.org/f"><img alt="Augusta Ada King, Countess of Lovelace, daguerrotype portrait circa 1843"></a>'
      + '<div><a ref="e2" href="https://x.org/d">Daguerreotype</a> of Lovelace (c. 1843)</div></td></tr></tbody></table></body>', { url: URL_ });
    // Slice T — the mark is where the description was shortened, so the caption reads as whole.
    expect(outline.text).toBe('| [link: [image: Augusta Ada King, Countess of Lovelace,…(b1)]](e1) [link: Daguerreotype](e2) of Lovelace (c. 1843)');
    // Slice Q — the line in full, and the page's text, have the description whole.
    expect(outline.blocks.get('b1')).toBe('[link: [image: Augusta Ada King, Countess of Lovelace, daguerrotype portrait circa 1843]](e1) '
      + '[link: Daguerreotype](e2) of Lovelace (c. 1843)');
    expect(outline.lines[0]!.plain).toBe('| [image: Augusta Ada King, Countess of Lovelace, daguerrotype portrait circa 1843] Daguerreotype of Lovelace (c. 1843)');
  });

  it('slice T — of two shortened descriptions the first is marked; a line also cut short ends with the mark instead', () => {
    const alt = (who: string) => `${who}, a portrait painted in oils on a wooden panel around 1840`;
    // Two shortened descriptions side by side are 100 characters: the line is not cut.
    const two = outlinePage(`<body><p><img alt="${alt('Ada')}"><img alt="${alt('Charles')}"></p></body>`, { url: URL_ });
    expect(two.text).toBe(`[image: ${alt('Ada').slice(0, 40).trimEnd()}…(b1)][image: ${alt('Charles').slice(0, 40).trimEnd()}…]`);
    expect(two.blocks.get('b1')).toBe(`[image: ${alt('Ada')}][image: ${alt('Charles')}]`);
    const long = outlinePage(`<body><p><img alt="${alt('Ada')}"> ${'word '.repeat(30)}</p></body>`, { url: URL_ });
    expect(long.text).toMatch(new RegExp(`^\\[image: ${alt('Ada').slice(0, 40).trimEnd()}…\\] word( word)*…word( word)*…\\(b1\\)$`));
  });

  it('something to act on that holds whole blocks of text is a region: its own line, then its content', () => {
    const text = 'A paragraph of the repository page. '.repeat(8);
    expect(lines(`<body><div ref="e1" tabindex="0"><h2>About</h2><p>${text}</p><a ref="e2" href="https://g.h/x">Readme</a></div></body>`)
      .slice(0, 3)).toEqual(['[region](e1)', '## About', expect.stringMatching(/^A paragraph of the repository page\. .*…\(b1\)$/)]);
    // A card with a title and a line stays one link.
    expect(lines('<body><a ref="e1" href="https://x.org/c"><div><h3>Card</h3><p>One line.</p></div></a></body>')).toEqual(['[link: Card One line.](e1)']);
  });
});

describe('D-335 slice O — a line cut at 100 characters, kept whole for block', () => {
  // Slice AU — the owner: "Cut in the middle". Task G with thinking off named the wrong authors in both
  // runs: a long quote's line, cut at its end, had lost its author.
  it('one … where the middle was, when the cut falls across a line\'s pieces', () => {
    const a = 'alpha '.repeat(12).trim();
    const b = 'omega '.repeat(12).trim();
    const outline = outlinePage(`<body><p>${a} <a ref="e2" href="https://x.org/m">middle link</a> ${b}</p></body>`, { url: URL_ });
    // 60 characters of its start, 40 of its end; the link the cut passed over is in the block.
    expect(outline.text).toBe(`${'alpha '.repeat(10).trim()}…mega ${'omega '.repeat(6).trim()}…(b1)`);
    expect(outline.blocks.get('b1')).toContain('[link: middle link](e2)');
  });

  it('a long quote keeps its author: the line\'s end shows, the quote\'s middle is cut', () => {
    const quote = 'The world as we have created it is a process of our thinking. It cannot be changed without changing our thinking.';
    const outline = outlinePage(`<body><div><span>“${quote}”</span><span>by <small>Albert Einstein</small> `
      + '<a ref="e3" href="/author/Albert-Einstein">(about)</a></span></div></body>', { url: URL_ });
    expect(outline.text).toMatch(/^“The world as we have created it is a process.*….*our thinking\.”by Albert Einstein \[link: \(about\)\]\(e3\)…\(b1\)$/);
    expect(outline.blocks.get('b1')).toBe(`“${quote}”by Albert Einstein [link: (about)](e3)`);
  });
  // Slice AU — cut in its middle: the start and the end show, so a late link and the line's last words
  // are there to act on and read.
  it('cuts in its middle at the line length, ends with its block, and keeps the whole line with its refs', () => {
    const long = `${'word '.repeat(30)}<a ref="e9" href="https://x.org/late">late link</a> and more.`;
    const outline = outlinePage(`<body><p>${long}</p><p>Short.</p></body>`, { url: URL_ });
    const [cut, short] = outline.text.split('\n');
    expect(cut).toMatch(/^word( word)*…(word )+\[link: late link\]\(e9\) and more\.…\(b1\)$/);
    // The text it shows, its links' words counted, the one `…` between: within the line length.
    expect(cut!.replace(/…\(b1\)$/, '').replace(/\[link: ([^\]]*)\]\(e\d+\)/g, '$1').length).toBeLessThanOrEqual(PAGE_OUTLINE_LINE_CHARS + 1);
    expect(short).toBe('Short.');
    expect(outline.blocks.get('b1')).toMatch(/word \[link: late link\]\(e9\) and more\.$/);
  });

  it('preformatted text is one line in the outline and keeps its line breaks in full', () => {
    const code = 'const a = 1;\nconst b = 2;\n'.repeat(6);
    const outline = outlinePage(`<body><pre>${code}</pre></body>`, { url: URL_ });
    expect(outline.text).not.toContain('\n');
    expect(outline.blocks.get('b1')).toBe(code.replace(/\n$/, ''));
  });
});

describe('D-335 slice O — the reads a server keeps: block and find', () => {
  const page = '7:DOC1';
  const read = (html: string, whole = true, truncated = false) => ({ url: URL_, title: 'Ada', html, truncated, whole });
  const LONG = `<p>${'Lovelace wrote the first program. '.repeat(5)}</p>`;

  it('a block answers its line in full; a new read of the page numbers on, so an old block names nothing', () => {
    const store = createPageReadStore();
    expect(store.outline(page, read(`<body>${LONG}</body>`)).text).toMatch(/…\(b1\)$/);
    expect(store.block(page, 'b1')).toMatchObject({ text: 'Lovelace wrote the first program. '.repeat(5).trim() });
    expect(store.outline(page, read(`<body>${LONG}</body>`)).text).toMatch(/…\(b2\)$/);
    // Slice Q — and says so, apart from a block the page never had.
    expect(store.block(page, 'b1')).toBe('replaced');
    expect(store.block(page, 'b9')).toBeUndefined();
    expect(store.block(page, 'b2')).toBeDefined();
    expect(store.block('7:OTHER', 'b2')).toBeUndefined();
  });

  it('a read of one part adds its lines and blocks to the page\'s, numbered on', () => {
    const store = createPageReadStore();
    expect(store.outline(page, read(`<body><h1>Ada</h1>${LONG}</body>`, true, true)).start).toBe(1);
    expect(store.outline(page, read(`<section><h2>Legacy</h2>${LONG}</section>`, false)).start).toBe(3);
    expect(store.block(page, 'b1')).toBeDefined();
    expect(store.block(page, 'b2')).toBeDefined();
    expect(store.find(page, 'legacy')).toMatchObject({ matches: 1, truncated: true,
      lines: expect.stringMatching(/^line 3: ## Legacy\n {2}line 4: Lovelace wrote the first program\./) });
    expect(store.part(page, 3)).toMatchObject({ from: 3, to: 4, total: 4, text: expect.stringMatching(/^## Legacy\nLovelace/) });
  });

  it('find answers every line holding the text, ignoring case, by its number and under its heading; a long one around the text', () => {
    const store = createPageReadStore();
    expect(store.find(page, 'x')).toBeUndefined();
    store.outline(page, read(`<body><h2>Life</h2><p>Born in London.</p><p>${'filler '.repeat(60)}London again.</p></body>`));
    const found = store.find(page, 'LONDON')!;
    expect(found.matches).toBe(2);
    const [first, second] = found.lines.split('\n');
    expect(first).toBe('line 2: Born in London.   (under "Life")');
    expect(second).toMatch(/^line 3: ….*London again\.…\(b1\)   \(under "Life"\)$/);
  });

  it('finds nonbreaking spaces as ordinary spaces and preserves the source text', () => {
    const store = createPageReadStore();
    const body = `<p>${'filler '.repeat(60)}Scheduled\u00a0arrival.</p><h2>Service\u202fnotes</h2><p>Platform four.</p>`;
    store.outline(page, read(`<main>${body}</main>`));
    const found = store.find(page, 'scheduled arrival');
    expect(found?.matches).toBe(1);
    expect(found?.lines).toContain('Scheduled\u00a0arrival.');
    const section = store.sections(page, 'service notes');
    expect(section?.matches).toBe(1);
    expect(section?.text).toContain('Platform four.');
  });

  // D-335 slice P — the server reads a whole page; a model gets it in parts.
  it('a long outline comes in parts: each the lines that fit, the next from the line after, none past the end', () => {
    const store = createPageReadStore();
    expect(store.part(page, 1)).toBeUndefined();
    const rows = 3_000;
    store.outline(page, read(`<body>${Array.from({ length: rows }, (_, i) => `<p>Paragraph ${String(i + 1)} of the long page.</p>`).join('')}</body>`));
    const first = store.part(page, 1)!;
    expect(first).toMatchObject({ from: 1, total: rows, truncated: false });
    expect(first.text.length).toBeLessThanOrEqual(PAGE_OUTLINE_PART_CHARS);
    // The next line would not have fitted.
    expect(first.text.length + `\nParagraph ${String(first.to + 1)} of the long page.`.length).toBeGreaterThan(PAGE_OUTLINE_PART_CHARS);
    expect(first.text.split('\n')).toHaveLength(first.to);
    const second = store.part(page, first.to + 1)!;
    expect(second.text.startsWith(`Paragraph ${String(first.to + 1)} of the long page.`)).toBe(true);
    const last = store.part(page, rows)!;
    expect(last).toMatchObject({ from: rows, to: rows, text: `Paragraph ${String(rows)} of the long page.` });
    expect(store.part(page, rows + 1)).toMatchObject({ from: rows + 1, to: rows, text: '' });
  });

  it('find names how many more lines than it shows', () => {
    const store = createPageReadStore();
    store.outline(page, read(`<body>${'<p>row</p>'.repeat(PAGE_FIND_MAX_LINES + 5)}</body>`));
    const found = store.find(page, 'row')!;
    expect(found.matches).toBe(PAGE_FIND_MAX_LINES + 5);
    expect(found.lines.split('\n')).toHaveLength(PAGE_FIND_MAX_LINES + 1);
    expect(found.lines).toMatch(/…and 5 more lines$/);
  });

  it('a read goes after its time unused, and the least recently used goes first past the limit', () => {
    let now = 0;
    const store = createPageReadStore({ now: () => now, ttlMs: 1_000, maxPages: 2 });
    store.outline('a', read(`<body>${LONG}</body>`));
    store.outline('b', read(`<body>${LONG}</body>`));
    now = 500;
    expect(store.block('a', 'b1')).toBeDefined(); // a is now the most recent
    store.outline('c', read(`<body>${LONG}</body>`));
    expect(store.block('b', 'b1')).toBeUndefined();
    expect(store.block('a', 'b1')).toBeDefined();
    now = 2_000;
    expect(store.block('a', 'b1')).toBeUndefined();
  });
});

describe('D-335 slice Q — the page as text, contents that name lines, a heading found with its section', () => {
  const page = '7:DOC1';
  const read = (html: string, whole = true, truncated = false) => ({ url: URL_, title: 'Ada', html, truncated, whole });
  const LONG = `${'Lovelace wrote the first program for the engine. '.repeat(4)}`;

  it('the text keeps paragraphs whole and pictures described in full, links as their words, and leaves out controls', () => {
    const store = createPageReadStore();
    store.outline(page, read('<body><h1>Ada</h1>'
      + `<p>${LONG}See <a ref="e1" href="https://x.org/b">Babbage</a>.</p>`
      + '<p><img alt="Augusta Ada King, Countess of Lovelace, daguerrotype portrait circa 1843"> Daguerreotype</p>'
      + '<form><input ref="e2" aria-label="Search"><button ref="e3">Go</button></form>'
      + '<ul><li><a ref="e4" href="https://x.org/w">Women in computing</a></li></ul>'
      + '<pre>line one\n  indented</pre></body>'));
    const part = store.part(page, 1, 'text')!;
    expect(part.text.split('\n')).toEqual(['# Ada', `${LONG}See Babbage.`.replace(/\s+/g, ' ').replace(' See', ' See'),
      '[image: Augusta Ada King, Countess of Lovelace, daguerrotype portrait circa 1843] Daguerreotype',
      '- Women in computing', 'line one', '  indented']);
    // The line of controls alone is not text; the numbers are the outline's, so line 4 is skipped.
    expect(part).toMatchObject({ from: 1, to: 6, total: 6, more: false, hasMain: false });
  });

  it('on a page that marks its main content, the text is that content alone, on the outline\'s line numbers', () => {
    const store = createPageReadStore();
    store.outline(page, read('<body><nav><a ref="e1" href="https://x.org/">Home</a></nav>'
      + '<main><h1>Ada</h1><p>She wrote the notes.</p></main><footer>Privacy policy</footer></body>'));
    expect(store.part(page, 1, 'outline')!.text).toBe('[link: Home](e1)\n# Ada\nShe wrote the notes.\nPrivacy policy');
    expect(store.part(page, 1, 'text')).toMatchObject({ text: '# Ada\nShe wrote the notes.', from: 2, to: 3, total: 4, hasMain: true });
    // An article is the main content when it is the page's one.
    const article = createPageReadStore();
    article.outline(page, read('<body><div>Menu</div><article><p>The story.</p></article></body>'));
    expect(article.part(page, 1, 'text')).toMatchObject({ text: 'The story.', hasMain: true });
  });

  it('a long text comes in parts of its own size, never cut inside a line', () => {
    const store = createPageReadStore();
    const paragraph = (i: number) => `Paragraph ${String(i)}: ${'a sentence of the long article. '.repeat(6)}`;
    store.outline(page, read(`<body>${Array.from({ length: 300 }, (_, i) => `<p>${paragraph(i + 1)}</p>`).join('')}</body>`));
    const first = store.part(page, 1, 'text')!;
    expect(first.more).toBe(true);
    expect(first.text.length).toBeLessThanOrEqual(PAGE_TEXT_PART_CHARS);
    expect(first.text.split('\n').at(-1)).toBe(paragraph(first.to).trim());
    // The outline of the same lines is cut at 100 characters, in smaller parts.
    expect(store.part(page, 1, 'outline')!.to).toBeGreaterThan(first.to);
    expect(store.part(page, first.to + 1, 'text')!.text.startsWith(`Paragraph ${String(first.to + 1)}:`)).toBe(true);
  });

  it('retains one semantic date per line without changing its visible plain text', () => {
    const store = createPageReadStore();
    const capture = store.outline(page, read('<main><p>Calendar: <time datetime="2026-12-11">11 December</time></p>'
      + '<p><time>2026-12-10</time></p>'
      + '<p>From <time>2026-12-11</time> to <time>2026-12-13</time></p>'
      + '<p><time datetime="2026-12-11">2026-12-12</time></p>'
      + '<p><time datetime="2026-02-30">Bad date</time></p></main>'));
    expect(capture.shown[0]).toBe('Calendar: 11 December [datetime: 2026-12-11, Friday]');
    expect(capture.shown[1]).toBe('2026-12-10 [Thursday]');
    expect(store.dataSnapshot(page)?.lines.map(line => [line.text, line.calendar_date])).toEqual([
      ['Calendar: 11 December', '2026-12-11'],
      ['2026-12-10', '2026-12-10'],
      ['From 2026-12-11 to 2026-12-13', undefined],
      ['2026-12-12', undefined],
      ['Bad date', undefined],
    ]);
  });

  it('shows heading jumps as section references and keeps the next page as a link', () => {
    const outline = outlinePage('<body><ul><li><a ref="e1" href="#Work">Work</a></li><li><a ref="e2" href="/wiki/Ada#Legacy">Legacy</a></li></ul>'
      + '<h2 id="Work"><a ref="e3" href="#Work">Work</a></h2><p>Notes.</p>'
      + '<h2><span id="Legacy">Legacy</span></h2><p>Day.</p><p>See <a ref="e4" href="#cite-1">[1]</a>.</p>'
      + '<p><a ref="e5" href="?page=2#Work">Next page</a></p></body>', { url: URL_ });
    expect(outline.text.split('\n')).toEqual(['- Work [section, read(find: "#Work")]', '- Legacy [section, read(find: "#Legacy")]',
      // A heading's link to itself, and a link to anything but a heading, name no line.
      '## [link: Work](e3 #Work)', 'Notes.', '## Legacy', 'Day.', 'See [link: [1]](e4 #cite-1).', '[link: Next page](e5)']);
    expect(outline.controls.find(control => control.ref === 'e1')).toMatchObject({ href: URL_ + '#Work' });
    const part = outlinePage('<body><a ref="e1" href="#Work">Work</a><h2 id="Work">Work</h2></body>', { url: URL_, firstLine: 41 });
    expect(part.text).toBe('Work [section, read(find: "#Work")]\n## Work');
    expect(part.headings.get('Work')).toBe(42);
  });

  it('resolves the same section reference in the outline and the retained full line', () => {
    const label = 'Read the dispatch instructions for collecting the archived order';
    const outline = outlinePage('<p><a ref="e1" href="#dispatch">' + label + '</a></p>'
      + '<h2 id="dispatch">Dispatch</h2><p>Take the signed envelope.</p>', { url: URL_, lineChars: 20 });
    expect(outline.shown[0]).toContain('[section, read(find: "#dispatch")]');
    expect(outline.shown[0]).toContain('…(b1)');
    expect(outline.blocks.get('b1')).toBe(label + ' [section, read(find: "#dispatch")]');
    expect(outline.lines[0]!.plain).toBe(label);
  });

  it('keeps deeper ARIA heading ranks when finding a section and grouping its entries', () => {
    const store = createPageReadStore();
    store.outline(page, read('<main><h1>Guide</h1><span id="phase" role="heading" aria-level="7">Phase</span>'
      + '<span role="heading" aria-level="8">Checklist</span><ul><li>Bring a copy.</li></ul>'
      + '<div role="heading" aria-level="7">Next phase</div><ul><li>Sign here.</li></ul></main>'));
    const section = store.find(page, '#phase');
    expect(section?.lines).toContain('Bring a copy.');
    expect(section?.lines).not.toContain('Sign here.');
    const snapshot = store.dataSnapshot(page);
    expect(snapshot?.lines.filter(line => line.level > 6).map(line => line.level)).toEqual([7, 8, 7]);
    expect(snapshot?.entries?.rows.map(row => row.heading_path)).toEqual([
      ['Guide', 'Phase', 'Checklist'], ['Guide', 'Next phase'],
    ]);
  });

  it('uses the details caption when the whole panel is present and keeps a scoped read for a cut part', () => {
    const store = createPageReadStore();
    const capture = store.outline(page, read('<main><input ref="e1" data-recued-native-label="Outbound reference" data-recued-details-refs="e3">'
      + '<section data-recued-details-target="e3"><h2>Routing rules</h2><p>Review route KH-603</p></section></main>'));
    const full = store.part(page, 1, 'outline')!;
    expect(full.text).toContain('## Routing rules (details for Outbound reference)\nReview route KH-603');
    expect(full.text).not.toContain('read(ref: "e3")');

    const throughHeading = capture.shown.slice(0, 2).join('\n').length + 1;
    const part = store.part(page, 1, 'outline', throughHeading)!;
    expect(part.to).toBe(2);
    expect(part.text).toContain('[details for e1, read(ref: "e3")]');
    expect(store.part(page, 1, 'text')!.text).toBe('## Routing rules\nReview route KH-603');
  });

  it('keeps the details read when the panel includes an abbreviated line', () => {
    const store = createPageReadStore();
    store.outline(page, read('<input ref="e1" data-recued-native-label="Outbound reference" data-recued-details-refs="e3">'
      + '<section data-recued-details-target="e3"><h2>Routing rules</h2><p>'
      + 'Review requirements apply to each shipment. '.repeat(20) + '</p></section>'));
    const part = store.part(page, 1)!;
    expect(part.more).toBe(false);
    expect(part.text).toContain('## Routing rules (details for Outbound reference)');
    expect(part.text).toContain('…(b1)');
    expect(part.text).toContain('[details for e1, read(ref: "e3")]');
  });

  it('distinguishes repeated field names in details captions by their refs', () => {
    const store = createPageReadStore();
    store.outline(page, read('<p><input ref="e1" data-recued-native-label="Route" data-recued-details-refs="e3"></p>'
      + '<p><input ref="e2" data-recued-native-label="Route" data-recued-details-refs="e4"></p>'
      + '<section data-recued-details-target="e4"><h2>Routing rules</h2><p>RC-119</p></section>'
      + '<section data-recued-details-target="e3"><h2>Routing rules</h2><p>RC-245</p></section>'));
    const part = store.part(page, 1)!;
    expect(part.text).toContain('## Routing rules (details for Route (e2))\nRC-119');
    expect(part.text).toContain('## Routing rules (details for Route (e1))\nRC-245');
  });

  it('uses the observed caption when Chrome found no native label for the details source', () => {
    const store = createPageReadStore();
    store.outline(page, read('<label for="route">Unrelated route</label>'
      + '<input ref="e1" id="route" data-recued-native-label="" placeholder="Shipment reference" data-recued-details-refs="e3">'
      + '<section data-recued-details-target="e3"><h2>Routing rules</h2><p>RC-245</p></section>'));
    expect(store.part(page, 1)!.text).toContain('## Routing rules (details for Shipment reference)');
  });

  it('keeps complete sections and folds a cut section to its heading and read', () => {
    const store = createPageReadStore();
    const literal = 'Example [section, read(find: "#Basics")].';
    const html = `<h1>Guide</h1><p>${literal} <a ref="e1" href="#Basics">Basics</a> <a ref="e2" href="#Details">Details</a></p>`
      + '<h2 id="Basics">Basics</h2><p>First step.</p><h3>Supplies</h3><p>Checklist.</p>'
      + '<h2 id="Details">Details</h2><ul><li>First item.</li><li>Last item.</li></ul>'
      + '<p><a ref="e3" href="#Basics">Back to basics</a>.</p>';
    const capture = store.outline(page, read(html));
    const throughFirstItem = capture.shown.slice(0, 8).join('\n').length + 1;
    const opening = store.part(page, 1, 'outline', throughFirstItem, { openingSections: 'fold' })!;
    expect(opening).toMatchObject({ to: 7, more: true });
    expect(opening.text).toContain(`${literal} Basics [section, lines 3-6] Details [section, read(find: "#Details")]`);
    expect(opening.textWithSectionLinks).toContain(`${literal} Basics [section, lines 3-6] [Details](read:#Details)`);
    expect(opening.text).toContain('Checklist.');
    expect(opening.text).toContain('## Details [section, read(find: "#Details")]');
    expect(opening.textWithSectionLinks).toContain('## Details [read section](read:#Details)');
    expect(opening.text).not.toContain('- First item.');
    expect(opening.text).not.toContain('- Last item.');
    const complete = store.part(page, 1, 'outline', undefined, { openingSections: 'fold' })!;
    expect(complete.text).toContain('Details [section, lines 7-10]');
    expect(complete.text).toContain('- Last item.');
    expect(complete.textWithSectionLinks).toBeUndefined();
    const found = store.find(page, '#Details')!;
    expect(found).toMatchObject({ complete: true });
    expect(found.lines).toContain('line 8: - First item.');
    expect(found.lines).toContain('line 9: - Last item.');
    expect(store.part(page, opening.to + 1, 'outline')!.text).toMatch(/^- First item\./);
    expect(store.part(page, 7, 'outline')!.text).toContain('Back to basics [section, read(find: "#Basics")]');

    store.outline(page, read(html, true, true));
    const cut = store.part(page, 1, 'outline')!;
    expect(cut.text).toContain('Basics [section, lines 3-6] Details [section, read(find: "#Details")]');
  });

  it('folds the enclosing section when a subsection is cut and reads a heading without an anchor by line', () => {
    const store = createPageReadStore();
    const capture = store.outline(page, read('<h1>Manual</h1><h2>Routing</h2><p>Introduction to routing.</p>'
      + '<h3>Limits</h3><p>First constraint.</p><p>Final constraint.</p><h2>Dispatch</h2><p>Schedule.</p>'));
    const budget = capture.shown.slice(0, 5).join('\n').length + 1;
    const opening = store.part(page, 1, 'outline', budget, { openingSections: 'fold' })!;
    expect(opening).toMatchObject({ to: 2, more: true, text: '# Manual\n## Routing [section, read(from: 2)]' });
    const throughSection = capture.shown.slice(0, 6).join('\n').length + 1;
    const boundary = store.part(page, 1, 'outline', throughSection, { openingSections: 'fold' })!;
    expect(boundary).toMatchObject({ to: 6, more: true });
    expect(boundary.text).toContain('Final constraint.');
    expect(store.part(page, 2, 'outline')!.text).toContain('Final constraint.');
  });

  it('keeps all compact item titles and their controls together', () => {
    const store = createPageReadStore();
    const notes = 'Details for review. '.repeat(18);
    store.outline(page, read('<h1>Handbook</h1><h2 id="Review">Review <button ref="e1">Options</button></h2>'
      + '<ul><li><a ref="e2" href="/alpha">Alpha</a><button ref="e3" disabled>Approve</button>'
      + `<p>${notes}</p></li><li><a ref="e4" href="/beta">Beta</a><button ref="e5">Approve</button><p>${notes}</p></li></ul>`
      + '<h2>Archive</h2><p>Later complete.</p>'));

    const opening = store.part(page, 1, 'outline', 245, { openingSections: 'compact' })!;
    expect(opening.textWithSectionLinks).toContain('## Review [button: Options](e1) [read section](read:#Review)');
    expect(opening.text).toContain('[link: Alpha](e2) [button: Approve disabled](e3)');
    expect(opening.text).toContain('[link: Beta](e4) [button: Approve](e5)');
    expect(opening.text).toContain('## Archive\nLater complete.');
    expect(opening.text).not.toContain('Details for review.');
    expect(opening).toMatchObject({ to: 3, more: true, readRanges: [{ from: 1, to: 3 }, { from: 5, to: 5 }, { from: 7, to: 8 }] });

    const folded = store.part(page, 1, 'outline', 175, { openingSections: 'compact' })!;
    expect(folded.textWithSectionLinks).toContain('## Review [button: Options](e1) [read section](read:#Review)');
    expect(folded.text).not.toContain('[link: Alpha]');
    expect(folded.text).not.toContain('[link: Beta]');
    expect(folded.text).toContain('## Archive\nLater complete.');
  });

  it('keeps same-page controls actionable and addresses observed fragment destinations', () => {
    const store = createPageReadStore();
    const capture = store.outline(page, read('<nav><a ref="e1" href="#Guide" role="tab">Open guide</a> '
      + '<a ref="e2" href="#Guide" data-recued-download>Download</a> <a ref="e3" href="#note%3A1">[1]</a> '
      + '<a ref="e4" href="#missing">[2]</a></nav><h2 id="Guide">Guide</h2><p>Guide text.</p>'
      + '<ol><li id="note:1">The cited note.</li><li id="missing" data-recued-id-unaddressable>Different document scope.</li></ol>'));
    const opening = store.part(page, 1, 'outline', capture.shown[0]!.length + 1)!;
    expect(opening.to).toBe(1);
    expect(opening.text).toContain('[a role="tab": Open guide](e1) [section, read(find: "#Guide")]');
    expect(opening.text).toContain('[link: Download](e2) [section, read(find: "#Guide")] [download]');
    const selector = JSON.stringify('[id="note:1"]');
    expect(opening.text).toContain(`[link: [1]](e3) [target, read(selector: ${selector})]`);
    expect(opening.text).toContain('[link: [2]](e4 #missing)');
    const full = store.part(page, 1, 'outline')!.text;
    expect(full).toContain('[a role="tab": Open guide](e1) [section, lines 2-5]');
    expect(full).toContain('[link: [1]](e3) [target, line 4]');
  });

  it('a heading found includes its whole section and nested headings, with refs and no duplicate matches', () => {
    const store = createPageReadStore();
    const rows = Array.from({ length: 11 }, (_, i) => `<li>Entry ${String(i + 1)}</li>`).join('');
    store.outline(page, read(`<body><h2>See also</h2><ul>${rows}</ul><h2>Notes</h2><p>A note on see also.</p>`
      + '<h3>Short</h3><p>One.</p><h3>Next</h3></body>'));
    const found = store.find(page, 'see also')!;
    expect(found).toMatchObject({ complete: true, truncated: false });
    expect(found.lines.split('\n')).toEqual(['line 1: ## See also',
      ...Array.from({ length: 11 }, (_, i) => `  line ${String(i + 2)}: - Entry ${String(i + 1)}`),
      'line 14: A note on see also.   (under "Notes")']);
    // A section ends at the next heading of its rank or above.
    expect(store.find(page, 'Short')!.lines).toBe('line 15: ### Short\n  line 16: One.');
    const many = createPageReadStore();
    many.outline(page, read(`<body>${'<h2>Part</h2><p>Body.</p>'.repeat(PAGE_FIND_SECTIONS + 2)}</body>`));
    expect(many.find(page, 'part')).toMatchObject({ complete: false, next: 7 });
    store.outline(page, read('<main><h2>Submitted Values</h2>' + rows
      + '<h3>Choices</h3><p>cb1 cb2 rd3</p><a ref="e3" href="/saved">Open saved</a>'
      + '<h2>Other section</h2><p>Not a submitted value</p></main>'));
    const choices = store.find(page, 'Submitted Values|Choices')!;
    expect(choices).toMatchObject({ complete: true, matches: 2 });
    expect(choices.lines).toContain('cb1 cb2 rd3');
    expect(choices.lines).toContain('[link: Open saved](e3)');
    expect(choices.lines.match(/### Choices/g)).toHaveLength(1);
    expect(choices.lines).not.toContain('Other section');
  });

  it('a section that exceeds the response budget reports a continuation separately from source truncation', () => {
    const store = createPageReadStore();
    store.outline(page, read('<main><h2>Results</h2>'
      + Array.from({ length: 400 }, (_, i) => `<p>Result ${i}: ${'x'.repeat(70)}</p>`).join('') + '</main>'));
    const found = store.find(page, 'Results')!;
    expect(found).toMatchObject({ complete: false, truncated: false, next: expect.any(Number) });
    expect(found.lines.length).toBeLessThanOrEqual(PAGE_OUTLINE_PART_CHARS);
    const next = found.next!;
    expect(found.lines).not.toContain(`line ${next}:`);
    expect(store.part(page, next)!.text).toContain(`Result ${next - 2}:`);
    store.outline(page, read('<h2>Results</h2><p>One result.</p>', true, true));
    expect(store.find(page, 'Results')).toMatchObject({ complete: false, truncated: true });
    store.outline(page, read('<h2>Results</h2><p>One result.</p>'));
    store.markLoading(page, true);
    expect(store.find(page, 'Results')).toMatchObject({ complete: false, truncated: false });
  });
});

describe('D-335 slice Q — a page read again: the same lines keep their numbers, others replace them', () => {
  const page = '7:DOC1';
  const LONG = `<p>${'Lovelace wrote the first program. '.repeat(5)}</p>`;

  it('how old the kept read is, and how an action ends it', () => {
    let now = 1_000;
    const store = createPageReadStore({ now: () => now });
    expect(store.age(page)).toBeUndefined();
    store.outline(page, { url: URL_, title: 'Ada', html: `<body>${LONG}</body>`, truncated: false, whole: false });
    // A read of one part is no read of the whole page.
    expect(store.age(page)).toBeUndefined();
    store.outline(page, { url: URL_, title: 'Ada', html: `<body>${LONG}</body>`, truncated: false, whole: true });
    now = 4_000;
    expect(store.age(page)).toBe(3_000);
    store.markChanged(page);
    expect(store.age(page)).toBe(Infinity);
  });

  it('a read of the same lines keeps the kept one, its blocks and numbers; a changed one replaces it and says what it had', () => {
    let now = 0;
    const store = createPageReadStore({ now: () => now });
    store.outline(page, { url: URL_, title: 'Ada', html: `<body><h1>Ada</h1>${LONG}</body>`, truncated: false, whole: true });
    now = 20_000;
    expect(store.refresh(page, { url: URL_, title: 'Ada', html: `<body><h1>Ada</h1>${LONG}</body>`, truncated: false })).toEqual({ changed: false });
    expect(store.age(page)).toBe(0);
    expect(store.block(page, 'b1')).toMatchObject({ text: expect.stringMatching(/^Lovelace/) });
    const changed = store.refresh(page, { url: URL_, title: 'Ada', html: `<body><p>New at the top.</p><h1>Ada</h1>${LONG}</body>`, truncated: false });
    expect(changed.changed).toBe(true);
    expect(changed.previous?.map((line) => line.text)).toEqual(['# Ada', expect.stringMatching(/^Lovelace/)]);
    expect(store.block(page, 'b1')).toBe('replaced');
    // Where a line read before is now: the nearest that reads the same.
    expect(store.locate(page, '# Ada', 1)).toBe(2);
    expect(store.locate(page, 'gone', 1)).toBeUndefined();
  });

  // 2026-11-28 — the outline notes where keyboard focus is, and a click focuses what it clicked, so a
  // match that read the note answered every click "1 new line, 1 line gone": the clicked line twice.
  it('keyboard focus moving is no change: the kept read notes where focus is now, and only a real change is told', () => {
    const store = createPageReadStore({ now: () => 0 });
    const html = (focused: 'e1' | 'e2' | undefined, before = '') => `<body>${before}`
      + `<a ref="e1" href="/next"${focused === 'e1' ? ' data-recued-focused' : ''}>Next page</a> `
      + `<button ref="e2" id="stay" type="button"${focused === 'e2' ? ' data-recued-focused' : ''}>Stay here</button></body>`;
    store.outline(page, { url: URL_, title: 'Ada', html: html(undefined), truncated: false, whole: true });
    expect(store.refresh(page, { url: URL_, title: 'Ada', html: html('e2'), truncated: false })).toEqual({ changed: false });
    expect(store.part(page, 1, 'outline')?.text)
      .toBe('[link: Next page](e1) [button type="button": Stay here](e2 #stay) [keyboard focus for press]');
    const changed = store.refresh(page, { url: URL_, title: 'Ada', html: html('e1', '<p>New at the top.</p>'), truncated: false });
    expect(changed.changed).toBe(true);
    expect(store.changes(page, changed.previous!)).toMatchObject({ added: [{ number: 1, shown: 'New at the top.' }], gone: [] });
    // A line read before is where it is now, wherever focus went.
    expect(store.locate(page, changed.previous![0]!.text, 1)).toBe(2);
  });
});


describe('D-335 slice R — frames in the outline', () => {
  it('shows a block output on its own observed line inside its frame and keeps inline totals together', () => {
    const html = '<p>Total <output>4</output></p><iframe title="Intake"><button ref="e1">Mark arrived</button>'
      + '<output data-recued-block-output>Dock confirmed</output></iframe>';
    expect(outlinePage(html).shown).toEqual(['Total 4', '(Frame "Intake".)', ' [button: Mark arrived](e1)', ' Dock confirmed']);
  });

  it('a frame from another site names the page it is, or says it cannot be read; a frame from this site is read in place', () => {
    const outline = outlinePage('<body><p>Top.</p>'
      + '<iframe src="https://forms.example/f?id=1" title="Contact form" page="7:DOC9"></iframe>'
      + '<iframe src="https://pay.example/card" title="Card" unread=""></iframe>'
      + '<iframe src="https://en.example.org/wiki/Note" title="Note"><body><p>Inside the frame.</p>'
      + '<button ref="e4" type="button">Inner</button></body></iframe></body>', { url: URL_ });
    expect(outline.text.split('\n')).toEqual(['Top.',
      '(Frame "Contact form" from forms.example: its content is a page of its own, 7:DOC9; inspect that page to read it or act in it.)',
      '(Frame "Card" from pay.example: the Browser Bridge cannot read it.)',
      '(Frame "Note" from en.example.org.)', ' Inside the frame.', ' [button type="button": Inner](e4)']);
    // A note is never cut, and the page's text says it too.
    expect(outline.lines[1]!.plain).toBe(outline.lines[1]!.text);
    expect(outline.lines[1]!.block).toBeUndefined();
  });

  it('an editor\'s frame body is a text editor, however much it holds, never a region', () => {
    const draft = 'A long draft of the message that goes on and on. '.repeat(8);
    const [frame, editor] = outlinePage(`<body><iframe title="Editor"><body ref="e3" contenteditable="true"><p>${draft}</p><p>More.</p></body></iframe></body>`,
      { url: URL_ }).text.split('\n');
    expect(frame).toBe('(Frame "Editor".)');
    expect(editor).toMatch(/^ \[body contenteditable="true": "A long draft of the message.*\]\(e3\)…\(b1\)$/);
  });
});

// D-335 slice U — a dialog that blocks the page: the outline's first line says it is open and where.
describe('D-335 slice U — an open dialog', () => {
  const SHOP = '<body><h1>Shop</h1><p>Some text.</p><button ref="e1">Buy</button>'
    + '<dialog id="cookies" modal><h2>Cookie choices</h2><p>We use cookies.</p><button ref="e2">Accept</button></dialog></body>';
  const page = '7:SHOP';
  const capture = (html: string) => {
    const store = createPageReadStore();
    const outline = store.outline(page, { url: URL_, title: 'Shop', html, whole: true, truncated: false });
    return { store, outline };
  };

  it('a modal notice gives a range only when the entire dialog is in the excerpt', () => {
    const { store, outline } = capture(SHOP);
    expect(store.part(page, 1, 'outline')!.text.split('\n')).toEqual([
      '(A dialog is open: “Cookie choices”. [dialog, lines 5-7] Use the visible dialog for reading and verification. Controls behind it are blocked while it is open.)',
      '# Shop', 'Some text.', '[button: Buy](e1)', '## Cookie choices', 'We use cookies.', '[button: Accept](e2)']);
    const partial = store.part(page, 1, 'outline', outline.shown.slice(0, 6).join('\n').length + 1)!;
    expect(partial).toMatchObject({ to: 6, more: true });
    expect(partial.text).toContain('[dialog, read(selector: "#cookies")]');
    expect(partial.text).not.toContain('Accept](e2)');
    // The page's text has it too, and it counts as main content.
    expect(outline.lines[0]).toMatchObject({ main: true, block: undefined });
  });

  it('an empty dialog cannot claim the next background line', () => {
    const { store } = capture('<body><h1>Shop</h1><dialog modal aria-label="Loading"></dialog><p>Background notice.</p></body>');
    expect(store.part(page, 1, 'outline')!.text.split('\n')).toEqual([
      '(A dialog is open: “Loading”. Its location is unavailable in this view. Use the visible dialog for reading and verification. Controls behind it are blocked while it is open.)',
      '# Shop', 'Background notice.']);
    expect(outlinePage('<body><dialog open><p>Not modal.</p></dialog><p>Page.</p></body>').text.split('\n')[0]).toBe('Not modal.');
  });

  it('identifies the observed submitter while allowing readback of a modal form', () => {
    const html = '<dialog modal aria-label="Edit record"><form><input ref="e1" aria-label="Title" value="Received">'
      + '<button ref="e2" type="submit" data-recued-default-submitter="true">Save</button>'
      + '<button ref="e3" type="button">Close</button></form></dialog>';
    const { store } = capture(html);
    const firstLine = store.part(page, 1, 'outline')!.text.split('\n')[0];
    expect(firstLine).toContain('“Save” submits the form. For readback, use the displayed values.');
    expect(firstLine).toContain('Controls behind it are blocked while it is open.');
  });

  it('a read of one part says nothing of it, leaving it to the read of the whole page', () => {
    expect(outlinePage(SHOP, { firstLine: 40 }).text.split('\n')[0]).toBe('# Shop');
  });
  // 2026-11-22 (the owner: "build the 'show the blocker' version") — what covers the page though the page marks it
  // hidden, which the Bridge marks `data-recued-cover`: the first line says so, and what is behind it is not chosen
  // by name, as behind a dialog.
  it('a cover the Bridge marks: the first line says something covers the page; what is behind it is blocked', () => {
    const { store, outline } = capture('<body><main><a ref="e1" href="/a">Story</a></main><ins data-recued-cover><span>Advertisement</span>'
      + ' <span>You can close this ad in 5 seconds.</span> <button ref="e2">Close</button></ins></body>');
    expect(store.part(page, 1, 'outline')!.text.split('\n')).toEqual([
      `${PAGE_COVER_NOTE_START}: “Advertisement You can close this ad in 5 seconds.”. [cover, line 3] ${PAGE_COVER_NOTE_TAIL})`,
      '[link: Story](e1)', 'Advertisement You can close this ad in 5 seconds. [button: Close](e2)']);
    const opening = store.part(page, 1, 'outline', outline.shown.slice(0, 2).join('\n').length + 1)!;
    expect(opening.to).toBe(2);
    expect(opening.text).toContain('[cover, read(from: 3)]');
    expect(outline.controls.find(control => control.ref === 'e1')?.blocked).toBe(true);
    expect(outline.controls.find(control => control.ref === 'e2')?.blocked).toBeUndefined();
    // A page's own attribute of that name never reaches the outline: the Bridge writes only the attributes it keeps.
    expect(PAGE_COVER_NOTE_TAIL).toContain('wait if it says when');
  });

  // 2026-11-22 (the owner: "do the two followups") — under Google's vignette ad its own note names the cover, with how
  // to close it (dom-adapter.ts): the outline says nothing of it, and what the cover shows starts the outline.
  it('a cover under Google\'s vignette ad: no line for it, its own words first', () => {
    const html = '<body><div data-recued-cover><p>Advertisement</p></div></body>';
    expect(outlinePage(html, { url: 'https://x.example/a#google_vignette' }).text.split('\n')).toEqual(['Advertisement']);
    expect(outlinePage(html, { url: 'https://x.example/a#offer' }).text.split('\n')[0]).toMatch(/^\(Something covers this page/);
  });
});

describe('D-335 slice Y — an element named by its text, found among the controls the outline names', () => {
  const PAGE = '<body><main>'
    + '<form><label for="q">Search for</label><input ref="e1" id="q" type="search" placeholder="Search Wikipedia" '
    + 'aria-label="Search Wikipedia"><button ref="e2">Search</button></form>'
    + '<p><a ref="e3" href="https://x.org/login">Sign in</a> or <a ref="e4" href="https://x.org/new">Create account</a></p>'
    + '<div><label for="email">Email *</label><input ref="e5" id="email" type="email"></div>'
    + '<div><input ref="e6" type="checkbox" aria-label="Remember me"></div>'
    + '<div><button ref="e7">Save</button><button ref="e8">Save</button></div>'
    + '<div><a ref="e9" href="https://x.org/help">Help with signing in</a></div>'
    + '<div><input ref="e10" type="submit" value="Log in"><span ref="e11" role="tab" tabindex="0">Settings</span>'
    + '<a ref="e12" href="https://x.org/me" title="Your profile"><img alt="Ada Lovelace" src="a.png"></a></div>'
    + '</main></body>';
  const controls = () => outlinePage(PAGE, { url: URL_ }).controls;
  const refOf = (text: string, role?: string) => {
    const match = findControl(controls(), text, role);
    return 'ref' in match ? match.ref : match;
  };

  it('every control, in page order, with its kind and every name the page gives it', () => {
    expect(controls()).toMatchObject([
      { ref: 'e1', kind: 'search box', names: ['Search Wikipedia', 'Search for'], field: 'id:q' },
      { ref: 'e2', kind: 'button', names: ['Search'] },
      // D-345 slice E — a link with the address it leads to.
      { ref: 'e3', kind: 'link', names: ['Sign in'], href: 'https://x.org/login' },
      { ref: 'e4', kind: 'link', names: ['Create account'], href: 'https://x.org/new' },
      { ref: 'e5', kind: 'email field', names: ['Email *'], field: 'id:email' },
      { ref: 'e6', kind: 'checkbox', names: ['Remember me'] },
      { ref: 'e7', kind: 'button', names: ['Save'] },
      { ref: 'e8', kind: 'button', names: ['Save'] },
      { ref: 'e9', kind: 'link', names: ['Help with signing in'], href: 'https://x.org/help' },
      { ref: 'e10', kind: 'button', names: ['Log in'] },
      { ref: 'e11', kind: 'tab', names: ['Settings'] },
      { ref: 'e12', kind: 'link', names: ['Your profile', '[image: Ada Lovelace]', 'Ada Lovelace'], href: 'https://x.org/me' },
    ].map(control => ({ ...control, landmark: 'main' })));
  });

  it('by any of its names, ignoring case, spacing, quotes, and a label\'s colon or star', () => {
    expect(refOf('Search Wikipedia')).toBe('e1');
    expect(refOf('  search   WIKIPEDIA ')).toBe('e1');
    expect(refOf('Search for')).toBe('e1');
    expect(refOf('“Sign in”')).toBe('e3');
    expect(refOf('Email')).toBe('e5');
    expect(refOf('email:')).toBe('e5');
    expect(refOf('Log in')).toBe('e10');
    expect(refOf('Your profile')).toBe('e12');
    expect(refOf('Ada Lovelace')).toBe('e12');
  });

  it('a name that is the text before one that holds it as whole words; a role narrows it to its kinds', () => {
    // "Search" is the button's whole name, and only part of the box's.
    expect(refOf('Search')).toBe('e2');
    // A field: any kind a person types into.
    expect(refOf('Search', 'field')).toBe('e1');
    expect(refOf('Sign in', 'link')).toBe('e3');
    expect(refOf('Remember me', 'checkbox')).toBe('e6');
    expect(refOf('Settings', 'tab')).toBe('e11');
    // A role it does not list names the kinds that hold it.
    expect(refOf('Email', 'email')).toBe('e5');
    // No whole words, no match: "Sign" is not in "signing".
    expect(refOf('Help with signing')).toBe('e9');
    expect(refOf('Sign', 'link')).toBe('e3');
  });

  it('a field inside a label is named by the label\'s own words, and by the name the outline shows it by', () => {
    const wrapped = outlinePage('<body><form><label>Email <input ref="e1" id="email" name="email" type="email"></label>'
      + '<label>Country <select ref="e2" name="country"><option>France</option><option>Japan</option></select></label>'
      + '<input ref="e3" name="passwd" type="password"></form></body>', { url: URL_ });
    // The surrounding label stays; a fallback name equal to #email is redundant.
    expect(wrapped.text.split('\n')[0]).toBe('Email [input type="email"](e1 #email) Country [select: France | Japan](e2) '
      + '[input type="password": passwd](e3)');
    expect(wrapped.controls).toMatchObject([
      { ref: 'e1', kind: 'email field', names: ['Email', 'email'], field: 'name:email' },
      // A list's options are not words of its label.
      { ref: 'e2', kind: 'list', names: ['Country', 'country'], field: 'name:country' },
      { ref: 'e3', kind: 'password field', names: ['passwd'], field: 'name:passwd' },
    ]);
    const match = findControl(wrapped.controls, 'Email');
    expect('ref' in match && match.ref).toBe('e1');
  });

  it('several at the best level are several; none, with the controls that share a word with it', () => {
    expect(refOf('Save')).toMatchObject({ several: [{ ref: 'e7', kind: 'button', names: ['Save'], landmark: 'main' }, { ref: 'e8', kind: 'button', names: ['Save'], landmark: 'main' }] });
    expect(refOf('Sign up')).toMatchObject({ none: [{ ref: 'e3', kind: 'link', names: ['Sign in'], href: 'https://x.org/login', landmark: 'main' }] });
    expect(refOf('Settings', 'button')).toEqual({ none: [] });
    expect(controlsSaid(controls())).toBe('the search box “Search Wikipedia” (e1), the button “Search” (e2), the link “Sign in” (e3), '
      + 'the link “Create account” (e4), the email field “Email *” (e5), the checkbox “Remember me” (e6), and 6 more');
  });

  // D-347 follow-up (2026-11-08) — many sites show a pager above a list and below it.
  it('of several called the same, links to one address are one, the first; a place given takes the one there', () => {
    const pager = outlinePage('<body><nav><a ref="e1" href="/page/3/">Next</a> <a ref="e2" href="#top">Top</a></nav>'
      + '<ol><li><a ref="e3" href="/q/1">Read</a></li><li><a ref="e4" href="/q/2">Read</a></li></ol>'
      + '<nav><a ref="e5" href="/page/3/">Next</a> <a ref="e6" href="#top">Top</a></nav>'
      + '<div><button ref="e7">More</button><button ref="e8">More</button></div></body>', { url: URL_ }).controls;
    // Both "Next" lead to page 3: following either is the same.
    expect(findControl(pager, 'Next')).toMatchObject({ ref: 'e1' });
    expect(findControl(pager, 'next', 'link')).toMatchObject({ ref: 'e1' });
    // Links to different addresses, links to a part of the page (a script may handle each its own way), and
    // buttons stay several.
    expect(findControl(pager, 'Read')).toMatchObject({ several: [{ ref: 'e3' }, { ref: 'e4' }] });
    expect(findControl(pager, 'Top')).toMatchObject({ several: [{ ref: 'e2' }, { ref: 'e6' }] });
    expect(findControl(pager, 'More')).toMatchObject({ several: [{ ref: 'e7' }, { ref: 'e8' }] });
    // A ref found again on a new page: the one in its place on the page it was read on, when there are as many.
    expect(findControl(pager, 'More', 'button', { at: 1, of: 2 })).toMatchObject({ ref: 'e8' });
    expect(findControl(pager, 'Read', 'link', { at: 1, of: 2 })).toMatchObject({ ref: 'e4' });
    expect(findControl(pager, 'Next', 'link', { at: 1, of: 2 })).toMatchObject({ ref: 'e5' });
    expect(findControl(pager, 'Next', 'link', { at: 1, of: 3 })).toMatchObject({ ref: 'e1' });
    expect(findControl(pager, 'More', 'button', { at: 1, of: 3 })).toMatchObject({ several: [{ ref: 'e7' }, { ref: 'e8' }] });
    // Wikipedia's search pager, above its results and below them: icon links shown as buttons, named by their label.
    const icons = outlinePage(['e1', 'e2'].map((ref) => `<div><a ref="${ref}" role="button" aria-label="Next page" `
      + 'title="Next page" href="/w/index.php?title=Special:Search&amp;limit=20&amp;offset=20"><span></span></a></div>').join(''),
    { url: URL_ }).controls;
    expect(icons).toMatchObject([{ kind: 'link', names: ['Next page'] }, { kind: 'link', names: ['Next page'] }]);
    expect(findControl(icons, 'Next page')).toMatchObject({ ref: 'e1' });
    // And as the words of their name, as the steps help writes it.
    expect(findControl(icons, 'Next')).toMatchObject({ ref: 'e1' });
  });

  it('the kept read answers its controls while nothing has acted on the page, and says whether it is whole and cut short', () => {
    const store = createPageReadStore();
    const page = '7:DOC1';
    expect(store.controls(page)).toBeUndefined();
    store.outline(page, { url: URL_, title: 'Ada', html: PAGE, truncated: true, whole: true });
    expect(store.controls(page)).toMatchObject({ whole: true, truncated: true });
    expect(store.controls(page)!.controls.map((control) => control.ref)).toHaveLength(12);
    store.markChanged(page);
    expect(store.controls(page)).toBeUndefined();
    const part = createPageReadStore();
    part.outline(page, { url: URL_, title: 'Ada', html: PAGE, truncated: false, whole: false });
    expect(part.controls(page)).toMatchObject({ whole: false, truncated: false });
  });

  it('the kept read answers a control\'s place among those of its kind called as it is, after an action too', () => {
    const store = createPageReadStore();
    const page = '7:DOC1';
    expect(store.positionOf(page, 'e8')).toBeUndefined();
    store.outline(page, { url: URL_, title: 'Ada', html: PAGE, truncated: false, whole: true });
    expect(store.positionOf(page, 'e7')).toEqual({ at: 0, of: 2 });
    expect(store.positionOf(page, 'e8')).toEqual({ at: 1, of: 2 });
    // The button "Search", and not the search box whose name holds it.
    expect(store.positionOf(page, 'e2')).toEqual({ at: 0, of: 1 });
    store.markChanged(page);
    expect(store.controls(page)).toBeUndefined();
    expect(store.positionOf(page, 'e8')).toEqual({ at: 1, of: 2 });
    expect(store.positionOf(page, 'e99')).toBeUndefined();
  });
});
