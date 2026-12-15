import { describe, expect, it, vi } from 'vitest';
import { BROWSER_POST_ACTION_CHARS, isBrowserFieldEvidence, isBrowserPostActionState, type BrowserPostActionState,
  type BridgeResult } from '@recued/contracts';
import { browserFieldEvidence, BROWSER_FIELD_EVIDENCE_CHARS, BROWSER_FIELD_EVIDENCE_ITEMS } from '../bridges/browser-field-evidence.js';
import { createBridgeDomAdapter } from '../bridges/dom-adapter.js';
import { createPageReadStore, outlinePage } from '../bridges/page-outline.js';
import { KERNEL_MANIFESTS } from '../kernel-manifests.js';
import { BATCH_READS_MAX_CHARS } from '../bridges/dom-adapter.js';

const full = { whole: true, truncated: false };
const bookTitle = 'The Road to Little Dribbling: Adventures of an American in Britain';
const fieldsHtml = `<main><h1>Stories and books</h1><a ref="e12" href="/story">.name Grandfathered</a>`
  + `<a ref="e13" title="${bookTitle}" aria-label="Book details">The Road to Little ...</a>`
  + '<table><tr><td><img alt="A portrait, not its caption"><div>Daguerreotype of Lovelace (c. 1843)</div></td></tr></table></main>';

describe('bounded fields from the same cleaned browser read', () => {
  it('keeps the article body in order separately from publication metadata and complementary text', () => {
    const heading = '<h2>Maintenance notice</h2>';
    const stamp = '<p><time>2025-04-01</time> · Editor: River desk</p>';
    const article = '<article>' + heading + stamp + '<section><p>Two gates opened.</p>'
      + '<p>The marked route is B–4.</p></section><aside><p>Previous coverage</p></aside></article>';
    const html = '<main><h1>Bulletin board</h1>' + article + '</main>';
    const capture = browserFieldEvidence(html, { ...full, articleText: true })!;
    expect(capture.article).toEqual({ heading: 'Maintenance notice', paragraphs: ['Two gates opened.', 'The marked route is B–4.'] });
    expect(isBrowserFieldEvidence(capture)).toBe(true);
    expect(browserFieldEvidence(html.replace(article, article + article), { ...full, articleText: true })).not.toHaveProperty('article');
    expect(browserFieldEvidence(html, { ...full, articleText: true, truncated: true })).not.toHaveProperty('article');
  });

  it.each([
    ['native output', '<output data-recued-block-output> 1<span>\u202f</span>234,56<span>\u00a0</span>€ </output>'],
    ['visible link', '<p><a ref="e1">1\u202f234,56\u00a0€</a></p>'],
  ])('preserves nonbreaking separators in direct reads and observed text of a %s', (_name, html) => {
    const price = '1\u202f234,56\u00a0€';
    const evidence = browserFieldEvidence(html, full)!;
    expect(evidence.items[0]?.fields.text?.value).toBe(price);
    expect(outlinePage(html, { region: true }).lines.map(line => line.plain).filter(Boolean)).toEqual([price]);
  });

  it('reports native output text separately from its surrounding page and hidden outputs', () => {
    const markup = '<main><h1>Receiving</h1><p>Processed items</p>'
      + '<output aria-label="Result">Accepted: <b>12</b>.</output>'
      + '<output hidden aria-label="Obsolete">Obsolete: 11.</output><output></output>'
      + '<output data-recued-labelledby-name="Current receipt"> </output></main>';
    const view = browserFieldEvidence(markup, full)!;
    expect(view.items.filter(item => item.tag === 'output')).toEqual([{ tag: 'output', fields: {
      text: { value: 'Accepted: 12.', source: 'textContent' },
      aria_label: { value: 'Result', source: 'aria-label' },
    } }, { tag: 'output', fields: {
      text: { value: '', source: 'textContent' },
      aria_label: { value: 'Current receipt', source: 'aria-labelledby' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
    const clipped = browserFieldEvidence(markup, { ...full, truncated: true })!;
    expect(clipped.items.find(item => item.fields.aria_label?.value === 'Current receipt')?.fields)
      .toEqual({ aria_label: { value: 'Current receipt', source: 'aria-labelledby' } });
    expect(browserFieldEvidence('<output aria-label="Result" data-recued-structure-incomplete></output>', full)?.items[0]?.fields)
      .toEqual({ aria_label: { value: 'Result', source: 'aria-label' } });
  });

  it('binds native media clocks and played ranges to each observed ref and loaded resource', () => {
    const html = '<main><video controls ref="e2" aria-label="Preview" data-recued-media-current-source="/intro.webm" '
      + 'data-recued-media-state="playing" data-recued-media-current="29.125s" data-recued-media-duration="54s" '
      + 'data-recued-media-rate="1" data-recued-media-played="0–29.125s"></video>'
      + '<video controls ref="e3" aria-label="Preview" data-recued-media-current-source="/report.webm" '
      + 'data-recued-media-state="paused" data-recued-media-current="30s" data-recued-media-duration="80s" '
      + 'data-recued-media-rate="1" data-recued-media-played="31–30s"></video>'
      + '<video hidden controls ref="e4" data-recued-media-state="playing" data-recued-media-current="9s"></video></main>';
    const capture = browserFieldEvidence(html, full)!;
    expect(capture.playback).toEqual([
      { kind: 'video', ref: 'e2', label: 'Preview', loaded_source: '/intro.webm', state: 'playing',
        position_seconds: 29.125, duration_seconds: 54, rate: 1, played_media_ranges: [[0, 29.125]] },
      { kind: 'video', ref: 'e3', label: 'Preview', loaded_source: '/report.webm', state: 'paused',
        position_seconds: 30, duration_seconds: 80, rate: 1 },
    ]);
    expect(isBrowserFieldEvidence(capture)).toBe(true);
    expect(browserFieldEvidence(html, { ...full, truncated: true })?.playback).toBeUndefined();
    expect(browserFieldEvidence('<audio controls ref="e1" data-recued-media-state="paused" data-recued-media-current="0s"></audio>', full))
      .toMatchObject({ items: [], playback: [{ kind: 'audio', ref: 'e1', state: 'paused', position_seconds: 0 }] });
  });

  it('preserves headline punctuation and separates displayed text, title attributes and aria labels', () => {
    const view = browserFieldEvidence(fieldsHtml, full)!;
    expect(view).toMatchObject({ scope: 'main', complete: true });
    expect(view.items.find(item => item.ref === 'e12')!.fields.text)
      .toEqual({ value: '.name Grandfathered', source: 'textContent' });
    expect(view.items.find(item => item.ref === 'e13')!.fields).toEqual({
      text: { value: 'The Road to Little ...', source: 'textContent' },
      title_attribute: { value: bookTitle, source: 'title' }, aria_label: { value: 'Book details', source: 'aria-label' },
    });
  });

  it('keeps alt text, semantic captions and nearby cell text distinct without attributing a group caption to an image', () => {
    const view = browserFieldEvidence(fieldsHtml + '<figure><img alt="Other portrait"><figcaption>Its actual caption</figcaption></figure>', full)!;
    const image = view.items.find(item => item.tag === 'img')!;
    expect(image.fields).toEqual({ alt: { value: 'A portrait, not its caption', source: 'alt' },
      nearby_text: { value: 'Daguerreotype of Lovelace (c. 1843)', source: 'containing-cell.textContent' } });
    expect(image.fields.caption).toBeUndefined();
    const semantic = browserFieldEvidence('<figure><img alt="Different alt"><figcaption>Its actual caption</figcaption></figure>', full)!;
    expect(semantic.items[0]!.fields.caption).toEqual({ value: 'Its actual caption', source: 'figcaption.textContent' });
    const ambiguous = browserFieldEvidence('<figure><img alt="One"><img alt="Two"><figcaption>Both</figcaption></figure>', full)!;
    expect(ambiguous.items.every(item => item.fields.caption === undefined)).toBe(true);
    expect(browserFieldEvidence('<img alt="Only alt">', full)!.items[0]!.fields).not.toHaveProperty('caption');
  });

  it('binds computed selection policy to the exact passage in validated field evidence', () => {
    const view = browserFieldEvidence('<main><p>Dispatch A17</p>'
      + '<p data-recued-text-selection="none">Receiving K20</p></main>', full)!;
    expect(view.items).toEqual([{ tag: 'p', fields: {
      text: { value: 'Receiving K20', source: 'textContent' },
      user_select: { value: 'none', source: 'computed style user-select' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds image request mode to the alternative text in validated field evidence', () => {
    const view = browserFieldEvidence('<main><img alt="Inventory thumbnail">'
      + '<img alt="Dispatch thumbnail" data-recued-image-cors="anonymous"></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { alt: { value: 'Inventory thumbnail', source: 'alt' } },
      { alt: { value: 'Dispatch thumbnail', source: 'alt' }, cross_origin: { value: 'anonymous', source: 'crossOrigin' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('preserves an explicit empty alt value alongside the corresponding caption', () => {
    const view = browserFieldEvidence('<main><figure><img><figcaption>Inbound volume</figcaption></figure>'
      + '<figure><img alt=""><figcaption>Outbound volume</figcaption></figure></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { caption: { value: 'Inbound volume', source: 'figcaption.textContent' } },
      { caption: { value: 'Outbound volume', source: 'figcaption.textContent' }, alt: { value: '', source: 'alt' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('ties native snap settings to the heading text in validated field evidence', () => {
    const view = browserFieldEvidence('<main><h2 data-recued-scroll-snap-align="end"'
      + ' data-recued-scroll-snap-stop="always">Current receipts</h2></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([{
      text: { value: 'Current receipts', source: 'textContent' },
      scroll_snap_align: { value: 'end', source: 'computed style scroll-snap-align' },
      scroll_snap_stop: { value: 'always', source: 'computed style scroll-snap-stop' },
    }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('keeps observed focus and wrapping policies with the names of their source elements', () => {
    const html = '<main><div aria-label="Intake panel"><button>Review</button></div>'
      + '<div ref="e3" aria-label="Activity panel" data-recued-shadow-focus="delegates"><button>Review</button></div>'
      + '<section data-recued-labelledby-name="Routing panel" data-recued-overflow-wrap="anywhere">Short reference</section></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items).toEqual([
      { tag: 'div', ref: 'e3', fields: {
        text: { value: 'Review', source: 'textContent' },
        aria_label: { value: 'Activity panel', source: 'aria-label' },
        shadow_delegates_focus: { value: 'true', source: 'shadowRoot.delegatesFocus' },
      } },
      { tag: 'section', fields: {
        text: { value: 'Short reference', source: 'textContent' },
        aria_label: { value: 'Routing panel', source: 'aria-labelledby' },
        overflow_wrap: { value: 'anywhere', source: 'computed style overflow-wrap' },
      } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('keeps dense grid placement with the grid name in validated field evidence', () => {
    const html = '<main><section aria-label="Receiving cards">Hold</section>'
      + '<section data-recued-labelledby-name="Staging cards" data-recued-grid-auto-flow="column dense">Hold</section>'
      + '<section data-recued-grid-auto-flow="dense">Unnamed</section></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items).toEqual([{ tag: 'section', fields: {
      text: { value: 'Hold', source: 'textContent' },
      aria_label: { value: 'Staging cards', source: 'aria-labelledby' },
      grid_auto_flow: { value: 'column dense', source: 'computed style grid-auto-flow' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('preserves the accessible name of a paint-contained preview alongside its computed policy', () => {
    const html = '<main><section aria-label="Receiving preview">Preview</section>'
      + '<section data-recued-labelledby-name="Dispatch preview" data-recued-paint-containment="paint">Preview</section></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items).toEqual([{ tag: 'section', fields: {
      text: { value: 'Preview', source: 'textContent' },
      aria_label: { value: 'Dispatch preview', source: 'aria-labelledby' },
      paint_containment: { value: 'paint', source: 'computed style contain' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('separates a control name and visible caption when reporting its computed cursor', () => {
    const html = '<main><button ref="e1" aria-label="Receiving options" data-recued-cursor-hint="help">Details</button>'
      + '<button ref="e2" aria-label="Dispatch options">Details</button></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items).toEqual([{ tag: 'button', ref: 'e1', fields: {
      text: { value: 'Details', source: 'textContent' },
      aria_label: { value: 'Receiving options', source: 'aria-label' },
      css_cursor: { value: 'help', source: 'computed style cursor' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('associates a focus outline offset with the focused control name and keeps its visible caption separate', () => {
    const html = '<main><button ref="e1" aria-label="Review receipt" data-recued-focused data-recued-focus-outline-offset="5px">Review</button>'
      + '<button ref="e2" aria-label="Open summary" data-recued-focus-outline-offset="5px">Review</button></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items).toEqual([{ tag: 'button', ref: 'e1', fields: {
      text: { value: 'Review', source: 'textContent' },
      aria_label: { value: 'Review receipt', source: 'aria-label' },
      focus_outline_offset: { value: '5px', source: 'computed style outline-offset' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds the computed SVG paint sequence to its named graphic', () => {
    const view = browserFieldEvidence('<main><svg aria-label="Receiving stamp" data-recued-svg-paint-order="stroke fill markers"></svg>'
      + '<svg aria-label="Sorting stamp" data-recued-svg-paint-order="stroke stroke markers"></svg>'
      + '<section aria-label="Route display" data-recued-svg-paint-order="stroke fill markers"></section></main>', full)!;
    expect(view.items).toEqual([{ tag: 'svg', fields: {
      aria_label: { value: 'Receiving stamp', source: 'aria-label' },
      svg_paint_order: { value: 'stroke fill markers', source: 'computed style paint-order' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds a computed stroke cap to its own graphic', () => {
    const view = browserFieldEvidence('<main><svg aria-label="Terminal route" data-recued-svg-stroke-linecap="round"></svg>'
      + '<svg aria-label="Staging route" data-recued-svg-stroke-linecap="square"></svg>'
      + '<svg aria-label="Unpainted route" data-recued-svg-stroke-linecap="custom"></svg></main>', full)!;
    expect(view.items).toEqual([
      { tag: 'svg', fields: { aria_label: { value: 'Terminal route', source: 'aria-label' },
        svg_stroke_linecap: { value: 'round', source: 'computed style stroke-linecap' } } },
      { tag: 'svg', fields: { aria_label: { value: 'Staging route', source: 'aria-label' },
        svg_stroke_linecap: { value: 'square', source: 'computed style stroke-linecap' } } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('keeps a named region’s last-line alignment distinct from its general alignment and visible text', () => {
    const view = browserFieldEvidence('<main><section aria-label="Dispatch instructions" data-recued-physical-text-align="left"'
      + ' data-recued-text-align-last="right">Review the parcel</section>'
      + '<section aria-label="Service instructions" data-recued-physical-text-align="left">Review the parcel</section></main>', full)!;
    expect(view.items).toEqual([{ tag: 'section', fields: {
      aria_label: { value: 'Dispatch instructions', source: 'aria-label' },
      text: { value: 'Review the parcel', source: 'textContent' },
      text_align_last: { value: 'right', source: 'computed style text-align-last' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds the ordered background blend modes to their named region and leaves its visible caption separate', () => {
    const view = browserFieldEvidence('<main><section aria-label="Mixing sample" data-recued-background-blend-mode="multiply, normal">'
      + 'Sample</section><section aria-label="Overlay sample" data-recued-background-blend-mode="normal, normal">Sample</section></main>', full)!;
    expect(view.items).toEqual([{ tag: 'section', fields: {
      aria_label: { value: 'Mixing sample', source: 'aria-label' },
      text: { value: 'Sample', source: 'textContent' },
      background_blend_mode: { value: 'multiply, normal', source: 'computed style background-blend-mode' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('keeps the visible operands of a named MathML fraction in numerator and denominator order', () => {
    const view = browserFieldEvidence('<main><math aria-label="Delivery rate" data-recued-math-fraction="[&quot;21&quot;,&quot;35&quot;]">'
      + '<mfrac><mn>21</mn><mn>35</mn></mfrac></math>'
      + '<math aria-label="Incomplete ratio" data-recued-math-fraction="[&quot;8&quot;]"><mn>8</mn></math></main>', full)!;
    expect(view.items).toHaveLength(1);
    expect(view.items[0]).toMatchObject({ tag: 'math', fields: {
      aria_label: { value: 'Delivery rate', source: 'aria-label' },
      math_numerator: { value: '21', source: 'MathML mfrac' },
      math_denominator: { value: '35', source: 'MathML mfrac' },
    } });
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds the retained animation fill to the named preview with its own caption field', () => {
    const view = browserFieldEvidence('<main><section aria-label="Shipping timeline" data-recued-animation-final-fill="forwards">'
      + 'Timeline</section><section aria-label="Return timeline" data-recued-animation-state="paused">Timeline</section></main>', full)!;
    expect(view.items).toEqual([{ tag: 'section', fields: {
      aria_label: { value: 'Shipping timeline', source: 'aria-label' },
      text: { value: 'Timeline', source: 'textContent' },
      animation_final_fill: { value: 'forwards', source: 'AnimationEffect.getTiming().fill' },
    } }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('keeps the radicand and root index associated with their own MathML expression', () => {
    const view = browserFieldEvidence('<main><math aria-label="Growth rate" data-recued-math-root="[&quot;16&quot;,&quot;4&quot;]">'
      + '<mroot><mn>16</mn><mn>4</mn></mroot></math></main>', full)!;
    expect(view.items[0]).toMatchObject({ tag: 'math', fields: {
      aria_label: { value: 'Growth rate', source: 'aria-label' },
      math_radicand: { value: '16', source: 'MathML mroot' },
      math_root_index: { value: '4', source: 'MathML mroot' },
    } });
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('distinguishes subscript and superscript operands with the same visible glyphs', () => {
    const tokens = '[&quot;x&quot;,&quot;3&quot;]';
    const view = browserFieldEvidence('<main>'
      + `<math aria-label="Compartment" data-recued-math-subscript="${tokens}"><msub><mi>x</mi><mn>3</mn></msub></math>`
      + `<math aria-label="Volume" data-recued-math-superscript="${tokens}"><msup><mi>x</mi><mn>3</mn></msup></math>`
      + '</main>', full)!;
    expect(view.items).toHaveLength(2);
    expect(view.items[0]?.fields).toMatchObject({
      aria_label: { value: 'Compartment', source: 'aria-label' },
      math_script_base: { value: 'x', source: 'MathML msub' },
      math_subscript: { value: '3', source: 'MathML msub' },
    });
    expect(view.items[1]?.fields).toMatchObject({
      aria_label: { value: 'Volume', source: 'aria-label' },
      math_script_base: { value: 'x', source: 'MathML msup' },
      math_superscript: { value: '3', source: 'MathML msup' },
    });
    expect(isBrowserFieldEvidence(view)).toBe(true);
    const operands = view.items[1]!.fields;
    operands.math_script_base = { value: 'x', source: 'MathML msub' };
    expect(isBrowserFieldEvidence(view)).toBe(false);
  });

  it('ties a CSS drag restriction to the link text or image alternative text', () => {
    const view = browserFieldEvidence('<main><a ref="e1" data-recued-link-drag="disabled">Intake manifest</a>'
      + '<a ref="e2" data-recued-link-drag-policy="css-none">Outbound manifest</a>'
      + '<img alt="Archive diagram" data-recued-image-drag-policy="css-none"></main>', full)!;
    const policy = { value: 'none', source: 'computed style -webkit-user-drag' };
    expect(view.items.map(item => item.fields)).toEqual([
      { text: { value: 'Intake manifest', source: 'textContent' } },
      { text: { value: 'Outbound manifest', source: 'textContent' }, user_drag: policy },
      { alt: { value: 'Archive diagram', source: 'alt' }, user_drag: policy },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('validates layout direction and virtual keyboard policy alongside exact element names', () => {
    const html = '<main><section aria-label="Transfer steps" dir="rtl" data-recued-layout-direction="ltr">One Two</section>'
      + '<section aria-label="Return steps" dir="rtl" data-recued-layout-direction="rtl">One Two</section>'
      + '<div role="textbox" contenteditable="true" aria-label="Warehouse note" data-recued-virtual-keyboard-policy="manual">'
      + '<span>Unsaved editor contents</span></div></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { text: { value: 'One Two', source: 'textContent' },
        aria_label: { value: 'Transfer steps', source: 'aria-label' },
        layout_direction: { value: 'ltr', source: 'computed style direction' } },
      { text: { value: 'One Two', source: 'textContent' },
        aria_label: { value: 'Return steps', source: 'aria-label' },
        layout_direction: { value: 'rtl', source: 'computed style direction' } },
      { aria_label: { value: 'Warehouse note', source: 'aria-label' },
        virtual_keyboard_policy: { value: 'manual', source: 'virtualKeyboardPolicy' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('never reads form values, hidden text or page programs into the field view', () => {
    const html = '<main><h1>Safe<input value="SECRET_INPUT"><textarea>SECRET_AREA</textarea><script>SECRET_SCRIPT</script></h1>'
      + '<a ref="e1" title="&quot;literal&quot; &amp; punctuation">Visible.name</a>'
      + '<div hidden><a>SECRET_HIDDEN</a></div><nav><a>Navigation</a></nav></main>';
    const view = browserFieldEvidence(html, full)!;
    expect(JSON.stringify(view)).not.toContain('SECRET');
    expect(JSON.stringify(view)).not.toContain('Navigation');
    expect(view.items.find(item => item.ref === 'e1')!.fields.title_attribute!.value).toBe('"literal" & punctuation');
  });

  it('associates the CSS break-spaces policy with the region’s accessible name', () => {
    const view = browserFieldEvidence('<main><section aria-label="Receiving note" data-recued-break-spaces="break-spaces">'
      + 'Gate         Lane</section><section aria-label="Dispatch note">Gate         Lane</section></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([{
      text: { value: 'Gate Lane', source: 'textContent' },
      aria_label: { value: 'Receiving note', source: 'aria-label' },
      white_space_collapse: { value: 'break-spaces', source: 'computed style white-space-collapse' },
    }]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('binds a CSS float to its named region when visible text repeats', () => {
    const view = browserFieldEvidence('<main><section aria-label="Routing summary" data-recued-css-float="right">Summary</section>'
      + '<section aria-label="Service summary" data-recued-css-float="left">Summary</section></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { text: { value: 'Summary', source: 'textContent' },
        aria_label: { value: 'Routing summary', source: 'aria-label' },
        css_float: { value: 'right', source: 'computed style float' } },
      { text: { value: 'Summary', source: 'textContent' },
        aria_label: { value: 'Service summary', source: 'aria-label' },
        css_float: { value: 'left', source: 'computed style float' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('associates a client-side image map with the correct preview text', () => {
    const view = browserFieldEvidence('<main><img alt="Loading plan" data-recued-client-map="#hotspot-map">'
      + '<img alt="Parking plan"><a ref="e3">Registration zone</a></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { alt: { value: 'Loading plan', source: 'alt' }, image_map: { value: '#hotspot-map', source: 'useMap' } },
      { alt: { value: 'Parking plan', source: 'alt' } },
      { text: { value: 'Registration zone', source: 'textContent' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('pairs tree levels with item names without using descendant text as the parent name', () => {
    const view = browserFieldEvidence('<main><div role="tree" aria-label="Warehouse files">'
      + '<div role="treeitem" ref="e1" aria-label="Dispatch folder" data-recued-tree-level="1">Folder'
      + '<div role="group"><div role="treeitem" ref="e2" aria-label="Dispatch sheet" data-recued-tree-level="2">Sheet</div></div>'
      + '</div><div role="treeitem" aria-label="Manual override" aria-level="4">Override</div></div></main>', full)!;
    expect(view.items.map(item => item.fields)).toEqual([
      { aria_label: { value: 'Dispatch folder', source: 'aria-label' }, tree_level: { value: '1', source: 'DOM tree depth' } },
      { aria_label: { value: 'Dispatch sheet', source: 'aria-label' }, tree_level: { value: '2', source: 'DOM tree depth' } },
      { aria_label: { value: 'Manual override', source: 'aria-label' }, tree_level: { value: '4', source: 'aria-level' } },
    ]);
    expect(isBrowserFieldEvidence(view)).toBe(true);
  });

  it('marks source, value, item and character limits instead of presenting clipped fields as complete', () => {
    const cut = browserFieldEvidence('<a ref="e1">' + 'x'.repeat(1_001) + '</a>', { whole: false, truncated: true })!;
    expect(cut).toMatchObject({ scope: 'region', complete: false, incomplete: ['page_truncated', 'value_truncated'] });
    expect(cut.items[0]!.fields.text).toMatchObject({ truncated: true });
    const many = browserFieldEvidence(Array.from({ length: 30 }, (_, i) => `<a ref="e${i + 1}">Text ${i}</a>`).join(''), full)!;
    expect(many.items).toHaveLength(BROWSER_FIELD_EVIDENCE_ITEMS);
    expect(many).toMatchObject({ complete: false, incomplete: ['item_limit'] });
    const large = browserFieldEvidence('<a title="' + 't'.repeat(1_000) + '">' + 'x'.repeat(1_000) + '</a>'
      + '<a title="' + 't'.repeat(1_000) + '">' + 'x'.repeat(1_000) + '</a>', full)!;
    expect(JSON.stringify(large).length).toBeLessThanOrEqual(BROWSER_FIELD_EVIDENCE_CHARS);
    expect(large.incomplete).toContain('character_limit');
    expect(browserFieldEvidence('<div>'.repeat(130) + '<a>Deep</a>' + '</div>'.repeat(130), full))
      .toMatchObject({ complete: false, incomplete: ['depth_limit'] });
    expect(browserFieldEvidence('<i></i>'.repeat(15_001), full)).toMatchObject({ complete: false, incomplete: ['node_limit'] });
  });

  it('limits a whole read to its main content while a scoped read retains its own source region', () => {
    for (const tag of ['main', 'article']) {
      const html = `<a ref="e1">Outside</a><${tag}><a ref="e2">Inside</a></${tag}>`;
      expect(browserFieldEvidence(html, full)!.items.map(item => item.ref)).toEqual(['e2']);
      expect(browserFieldEvidence(html, { ...full, whole: false })!.items.map(item => item.ref)).toEqual(['e1', 'e2']);
    }
  });
});

describe('field evidence through the real DOM adapter', () => {
  it('adds exact fields to fresh outline/text and scoped HTML reads, never a loading result or a later cached part', async () => {
    let html = fieldsHtml, loading = false;
    const dispatch = vi.fn(async () => ({ kind: 'completed' as const, bridge_client_token_id: 'bridge', attempts: 1,
      result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.8', idempotency_key_seen: false, status: 'ok',
        outputs: { page: '7:DOC1', url: 'https://example.org/', title: 'Page title', html, truncated: false, ...(loading ? { loading } : {}) } } as BridgeResult }));
    const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(),
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }),
    });
    const read = (input: Record<string, unknown>) => adapter({ slug: 'dom-inspect', risk_tier: 'read', output: {},
      input: { target: '*://*/*', page: '7:DOC1', ...input },
      stepMeta: { recipe_id: 'inspect-web-page', step_id: 'read', run_id: 'r1' } }) as Promise<Record<string, unknown>>;
    for (const form of ['outline', 'text']) {
      const out = await read({ form });
      expect(out).toHaveProperty('field_evidence.scope', 'main');
      expect(JSON.stringify(out.field_evidence)).toContain('.name Grandfathered');
      expect(out.title).toBe('Page title');
    }
    expect(await read({ form: 'html' })).not.toHaveProperty('field_evidence');
    const before = dispatch.mock.calls.length;
    expect(await read({ form: 'text', from: 1 })).not.toHaveProperty('field_evidence');
    expect(dispatch.mock.calls.length).toBe(before);
    html = '<a ref="e13" title="' + bookTitle + '">The Road to Little ...</a>';
    const scoped = await read({ ref: 'e13' });
    expect(scoped).toHaveProperty('field_evidence.scope', 'region');
    expect(JSON.stringify(scoped.field_evidence)).not.toContain('Grandfathered');
    loading = true;
    expect(await read({ form: 'outline' })).not.toHaveProperty('field_evidence');
    expect(await read({ ref: 'e13' })).not.toHaveProperty('field_evidence');
    loading = false;
    const stillLoading = await read({ ref: 'e13' });
    expect(stillLoading.loading).toBe(true);
    expect(stillLoading).not.toHaveProperty('field_evidence');
  });

  it('charges structured field evidence to a batch read budget instead of allowing it past the text-only limit', async () => {
    const html = '<main>' + Array.from({ length: 12 }, (_, i) => `<a ref="e${i + 1}">Link ${i} ${'x'.repeat(130)}</a>`).join('') + '</main>';
    const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(),
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ cancel: vi.fn(), canResolve: () => true, dispatch: async () => ({
        kind: 'completed', bridge_client_token_id: 'bridge', attempts: 1,
        result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.8', idempotency_key_seen: false, status: 'ok',
          outputs: { page: '7:DOC1', url: 'https://example.org/', title: 'Links', html, truncated: false } } as BridgeResult,
      }) }),
    });
    const result = await adapter({ slug: 'dom-act', risk_tier: 'write', output: {},
      input: { target: '*://*/*', page: '7:DOC1', steps: Array.from({ length: 20 }, () => ({ do: 'read', form: 'text' })) },
      stepMeta: { recipe_id: 'act-on-web-page', step_id: 'read', run_id: 'r2' } }) as { tabs: Array<{ reads: Array<{ text?: string; not_read?: string }> }> };
    const reads = result.tabs[0]!.reads;
    const first = reads.find(read => read.text)!;
    expect(first.text!.length * 20).toBeLessThan(60_000);
    expect(reads.some(read => read.not_read?.includes('60000'))).toBe(true);
  });

  it('keeps a fresh bounded action view when the separate batch read budget is exhausted', async () => {
    let clicked = false;
    const dispatch = vi.fn(async (request: { action: string }) => {
      if (request.action === 'click') clicked = true;
      return { kind: 'completed' as const, bridge_client_token_id: 'bridge', attempts: 1,
        result: { command_id: 'c', duration_ms: 1, bridge_version: '0.0.8', idempotency_key_seen: false, status: 'ok',
          outputs: request.action === 'click' ? { page: '7:DOC1', url: 'https://example.org/', title: 'Page', clicked: true, moved: false }
            : { page: '7:DOC1', url: 'https://example.org/', title: 'Page', truncated: false,
              html: clicked ? '<main><h1>Changed title</h1>'
                + Array.from({ length: 16 }, (_, i) => `<a ref="e${i + 2}">${'Link text '.repeat(80)}</a>`).join('') + '</main>'
                : '<main><p>' + 'x'.repeat(4_000) + '</p><button ref="e1" id="change">Change</button></main>' } } as BridgeResult };
    });
    const adapter = createBridgeDomAdapter({ pageReads: createPageReadStore(),
      manifests: { get: slug => KERNEL_MANIFESTS.find(m => m.slug === slug) ?? null },
      getDispatcher: () => ({ dispatch, cancel: vi.fn(), canResolve: () => true }),
    });
    const result = await adapter({ slug: 'dom-act', risk_tier: 'write', output: {},
      input: { target: '*://*/*', page: '7:DOC1', steps: [
        ...Array.from({ length: 19 }, () => ({ do: 'read', form: 'text' })), { do: 'click', selector: '#change' },
      ] }, stepMeta: { recipe_id: 'act-on-web-page', step_id: 'act', run_id: 'closing-budget' } }) as {
      tabs: Array<{ reads: Array<{ text?: string; not_read?: string; [key: string]: unknown }>; post_action: BrowserPostActionState }>;
    };
    const tab = result.tabs[0]!;
    expect(tab.reads.some(read => read.not_read)).toBe(true);
    // The read budget covers returned string/structured content. The passive
    // action receipt has its own fixed bound, including optional metadata.
    const delivered = tab.reads.filter(read => !read.not_read).flatMap(read => Object.values(read))
      .reduce<number>((n, value) => n + (typeof value === 'string' ? value.length
        : value !== null && typeof value === 'object' ? JSON.stringify(value).length : 0), 0);
    expect(delivered).toBeLessThanOrEqual(BATCH_READS_MAX_CHARS);
    expect(isBrowserPostActionState(tab.post_action)).toBe(true);
    expect(JSON.stringify(tab.post_action).length).toBeLessThanOrEqual(BROWSER_POST_ACTION_CHARS);
    expect(tab.post_action).toMatchObject({ action_status: 'acknowledged', application_outcome: 'unverified',
      view_status: 'fresh', current_page: '7:DOC1' });
    expect(tab.post_action.view!.outline).toContain('Changed title');
    if (tab.post_action.view!.field_evidence) expect(tab.post_action.view!.field_evidence).toMatchObject({ complete: false });
    else expect(tab.post_action.view!.omitted).toContain('field_evidence');
    expect(tab).not.toHaveProperty('page_observation');
    expect(dispatch.mock.calls.filter(([request]) => request.action === 'click')).toHaveLength(1);
    expect(dispatch.mock.calls.slice(dispatch.mock.calls.findIndex(([request]) => request.action === 'click') + 1))
      .toHaveLength(1);
  });
});
