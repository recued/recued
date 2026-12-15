export interface BrowserEvidenceValue {
  value: string;
  source: 'textContent' | 'title' | 'aria-label' | 'aria-labelledby' | 'alt' | 'figcaption.textContent' | 'containing-cell.textContent'
    | 'containing-entry.textContent' | 'computed style user-select' | 'crossOrigin' | 'computed style scroll-snap-align'
    | 'computed style scroll-snap-stop' | 'shadowRoot.delegatesFocus' | 'computed style overflow-wrap'
    | 'computed style -webkit-user-drag' | 'computed style direction' | 'virtualKeyboardPolicy' | 'computed style white-space-collapse'
    | 'aria-level' | 'DOM tree depth' | 'computed style float' | 'useMap' | 'computed style grid-auto-flow' | 'computed style contain'
    | 'computed style cursor' | 'computed style outline-offset' | 'computed style paint-order' | 'computed style stroke-linecap'
    | 'computed style text-align-last' | 'computed style background-blend-mode' | 'MathML mfrac'
    | 'computed style stroke-dashoffset' | 'computed style align-content' | 'AnimationEffect.getTiming().fill'
    | 'MathML mroot' | 'computed style stroke-linejoin' | 'SVG lengthAdjust.animVal' | 'Element.matches(:target)'
    | 'computed style stroke-miterlimit' | 'computed style text-anchor' | 'MathML msub' | 'MathML msup' | 'computed style background-image';
  truncated?: true;
}
export interface BrowserEvidenceItem { tag: string; ref?: string; fields: Record<string, BrowserEvidenceValue> }
export const BROWSER_PLAYBACK_STATES = ['paused', 'playing', 'seeking', 'buffering', 'ended'] as const;
export interface BrowserPlaybackObservation {
  kind: 'audio' | 'video';
  ref: string;
  label?: string;
  loaded_source?: string;
  state: typeof BROWSER_PLAYBACK_STATES[number];
  position_seconds: number;
  duration_seconds?: number;
  rate?: number;
  played_media_ranges?: Array<[number, number]>;
  observed_continuous_playback_seconds?: number;
  observed_seek?: true;
}
export const BROWSER_PLAYBACK_MAX_PLAYERS = 6;
export type BrowserPlaybackTarget =
  | { readonly ref: string; readonly selector?: never }
  | { readonly selector: string; readonly ref?: never };
export type BrowserPlaybackWaitResult =
  | { outcome: 'met'; playback: BrowserPlaybackObservation; checkpoint?: BrowserPlaybackObservation }
  | { outcome: 'unmet'; playback: BrowserPlaybackObservation }
  | { outcome: 'changed' | 'unavailable' };
export interface BrowserFieldEvidence {
  scope: 'page' | 'main' | 'region'; items: BrowserEvidenceItem[]; complete: boolean; incomplete?: string[]; note: string;
  article?: { heading: string; paragraphs: string[] };
  playback?: BrowserPlaybackObservation[];
}

export const BROWSER_FIELD_TAGS: readonly string[] = ['a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'output'];
export const isBrowserTitleTag = (tag: unknown): tag is string => typeof tag === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(tag);
export const isSvgPaintOrder = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length !== 'fill stroke markers'.length) return false;
  const operations = value.split(' ');
  return operations.length === 3 && ['fill', 'stroke', 'markers'].every(operation => operations.includes(operation));
};

const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const oneOf = (value: unknown, allowed: readonly string[]) => typeof value === 'string' && allowed.includes(value);
const seconds = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
export const readBrowserPlaybackPlayers = (value: unknown): BrowserPlaybackTarget[] | undefined => {
  if (!Array.isArray(value) || value.length < 1 || value.length > BROWSER_PLAYBACK_MAX_PLAYERS) return undefined;
  const players: BrowserPlaybackTarget[] = [];
  for (const item of value) {
    if (!record(item) || Object.keys(item).length !== 1) return undefined;
    if (typeof item.ref === 'string' && /^e[1-9]\d{0,8}$/u.test(item.ref)) players.push({ ref: item.ref });
    else if (text(item.selector, 1_000) && item.selector.trim()) players.push({ selector: item.selector.trim() });
    else return undefined;
  }
  return new Set(players.map(item => item.ref ? 'ref:' + item.ref : 'selector:' + item.selector)).size === players.length
    ? players : undefined;
};
export const isBrowserPlaybackObservation = (item: unknown): item is BrowserPlaybackObservation => record(item)
  && keys(item, ['kind', 'ref', 'label', 'loaded_source', 'state', 'position_seconds', 'duration_seconds', 'rate',
    'played_media_ranges', 'observed_continuous_playback_seconds', 'observed_seek'])
  && oneOf(item.kind, ['audio', 'video']) && text(item.ref, 32) && /^e\d+$/u.test(item.ref)
  && optional(item.label, value => text(value, 160)) && optional(item.loaded_source, value => text(value, 256))
  && oneOf(item.state, BROWSER_PLAYBACK_STATES) && seconds(item.position_seconds) && optional(item.duration_seconds, seconds)
  && optional(item.rate, value => typeof value === 'number' && Number.isFinite(value))
  && optional(item.observed_continuous_playback_seconds, seconds) && optional(item.observed_seek, value => value === true)
  && optional(item.played_media_ranges, ranges => Array.isArray(ranges) && ranges.length <= 4
    && ranges.every(range => Array.isArray(range) && range.length === 2
      && seconds(range[0]) && seconds(range[1]) && range[1] >= range[0]));
export const isBrowserPlaybackWaitResult = (value: unknown): value is BrowserPlaybackWaitResult => {
  if (!record(value)) return false;
  if (value.outcome === 'changed' || value.outcome === 'unavailable') return keys(value, ['outcome']);
  return (value.outcome === 'met' || value.outcome === 'unmet') && keys(value, ['outcome', 'playback', 'checkpoint'])
    && isBrowserPlaybackObservation(value.playback) && value.playback.observed_continuous_playback_seconds !== undefined
    && (value.checkpoint === undefined || value.outcome === 'met' && isBrowserPlaybackObservation(value.checkpoint));
};
const selectionSuppressed = (field: unknown): boolean =>
  record(field) && field.source === 'computed style user-select' && field.value === 'none';
const imageCors = (tag: unknown, field: Record<string, unknown>): boolean =>
  tag === 'img' && field.source === 'crossOrigin' && oneOf(field.value, ['anonymous', 'use-credentials']);
const imageMap = (tag: unknown, field: Record<string, unknown>): boolean =>
  tag === 'img' && field.source === 'useMap' && typeof field.value === 'string' && /^#[a-zA-Z][a-zA-Z0-9_.:\-]{0,119}$/.test(field.value);
const snapAlignment = (field: Record<string, unknown>): boolean =>
  field.source === 'computed style scroll-snap-align' && typeof field.value === 'string'
    && /^(?:none|start|center|end)(?: (?:none|start|center|end))?$/.test(field.value);

const hasSourceLabel = (fields: unknown): boolean =>
  record(fields) && record(fields.aria_label) && oneOf(fields.aria_label.source, ['aria-label', 'aria-labelledby']);
const shadowDelegation = (field: unknown): boolean =>
  record(field) && field.source === 'shadowRoot.delegatesFocus' && field.value === 'true';
const overflowWrap = (field: unknown): boolean =>
  record(field) && field.source === 'computed style overflow-wrap' && oneOf(field.value, ['anywhere', 'break-word']);
const preservedSpaceWrapping = (field: unknown): boolean =>
  record(field) && field.source === 'computed style white-space-collapse' && field.value === 'break-spaces';
const treeLevel = (field: unknown): boolean => record(field) && typeof field.value === 'string' && (
  field.source === 'aria-level' && /^[1-9]\d{0,8}$/.test(field.value)
  || field.source === 'DOM tree depth' && /^(?:[1-9]\d?|100)$/.test(field.value));
const layoutDirection = (field: unknown): boolean =>
  record(field) && field.source === 'computed style direction' && oneOf(field.value, ['ltr', 'rtl']);
const cssFloat = (field: unknown): boolean =>
  record(field) && field.source === 'computed style float' && oneOf(field.value, ['left', 'right', 'inline-start', 'inline-end']);
const denseGridFlow = (field: unknown): boolean =>
  record(field) && field.source === 'computed style grid-auto-flow' && oneOf(field.value, ['dense', 'row dense', 'column dense']);
const paintContainment = (field: unknown): boolean =>
  record(field) && field.source === 'computed style contain' && field.value === 'paint';
const cursorHint = (field: unknown): boolean =>
  record(field) && field.source === 'computed style cursor' && oneOf(field.value, ['help', 'progress', 'wait', 'not-allowed', 'no-drop']);
const focusOutline = (field: unknown): boolean => record(field) && field.source === 'computed style outline-offset'
  && typeof field.value === 'string' && /^-?\d{1,6}(?:\.\d{1,6})?px$/.test(field.value);
const svgPaintOrder = (field: unknown): boolean =>
  record(field) && field.source === 'computed style paint-order' && isSvgPaintOrder(field.value);
const svgStrokeCap = (field: unknown): boolean =>
  record(field) && field.source === 'computed style stroke-linecap' && oneOf(field.value, ['round', 'square']);
const lastLineAlignment = (field: unknown): boolean =>
  record(field) && field.source === 'computed style text-align-last' && oneOf(field.value, ['left', 'right', 'center', 'justify', 'start', 'end']);
const backgroundBlend = (field: unknown): boolean => record(field) && field.source === 'computed style background-blend-mode'
  && typeof field.value === 'string' && /^[a-z-]{3,24}(?:, [a-z-]{3,24}){0,7}$/.test(field.value)
  && field.value.split(', ').some(mode => mode !== 'normal');
const repeatingGradient = (field: unknown): boolean => record(field) && field.source === 'computed style background-image'
  && oneOf(field.value, ['repeating-linear-gradient', 'repeating-radial-gradient', 'repeating-conic-gradient']);
const mathOperand = (field: unknown, source: 'MathML mfrac' | 'MathML mroot' | 'MathML msub' | 'MathML msup'): boolean =>
  record(field) && field.source === source
  && typeof field.value === 'string' && field.value.length <= 80 && field.value.trim().length > 0;
const mathOperands = (fields: unknown): boolean => record(fields)
  && mathOperand(fields.math_numerator, 'MathML mfrac') && mathOperand(fields.math_denominator, 'MathML mfrac');
const mathRootOperands = (fields: unknown): boolean => record(fields)
  && mathOperand(fields.math_radicand, 'MathML mroot') && mathOperand(fields.math_root_index, 'MathML mroot');
const mathScriptOperands = (fields: unknown): boolean => record(fields)
  && (mathOperand(fields.math_script_base, 'MathML msub') && mathOperand(fields.math_subscript, 'MathML msub')
    && fields.math_superscript === undefined
    || mathOperand(fields.math_script_base, 'MathML msup') && mathOperand(fields.math_superscript, 'MathML msup')
    && fields.math_subscript === undefined);
const svgDashOffset = (field: unknown): boolean => record(field) && field.source === 'computed style stroke-dashoffset'
  && typeof field.value === 'string' && /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(field.value);
const contentAlignment = (field: unknown): boolean => record(field) && field.source === 'computed style align-content'
  && typeof field.value === 'string'
  && /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end)|space-between|space-around|space-evenly|(?:first |last )?baseline)$/.test(field.value);
const finishedAnimationFill = (field: unknown): boolean => record(field) && field.source === 'AnimationEffect.getTiming().fill'
  && oneOf(field.value, ['forwards', 'both']);
const svgStrokeJoin = (field: unknown): boolean => record(field) && field.source === 'computed style stroke-linejoin'
  && oneOf(field.value, ['round', 'bevel', 'miter-clip', 'arcs']);
const svgMiterLimit = (field: unknown): boolean => record(field) && field.source === 'computed style stroke-miterlimit'
  && typeof field.value === 'string' && /^\d{1,6}(?:\.\d{1,6})?$/.test(field.value) && Number(field.value) >= 1;
const svgTextAnchor = (field: unknown): boolean => record(field) && field.source === 'computed style text-anchor'
  && oneOf(field.value, ['middle', 'end']);
const svgLengthAdjust = (field: unknown): boolean => record(field) && field.source === 'SVG lengthAdjust.animVal'
  && oneOf(field.value, ['spacing', 'spacingAndGlyphs']);
const currentFragmentTarget = (field: unknown): boolean => record(field) && field.source === 'Element.matches(:target)' && field.value === 'true';
const virtualKeyboardPolicy = (field: unknown): boolean =>
  record(field) && field.source === 'virtualKeyboardPolicy' && oneOf(field.value, ['manual', 'auto']);
const namedObservation = (fields: Record<string, unknown>): boolean => hasSourceLabel(fields)
  && (shadowDelegation(fields.shadow_delegates_focus) || overflowWrap(fields.overflow_wrap) || preservedSpaceWrapping(fields.white_space_collapse)
    || layoutDirection(fields.layout_direction) || cssFloat(fields.css_float) || denseGridFlow(fields.grid_auto_flow) || paintContainment(fields.paint_containment)
    || cursorHint(fields.css_cursor) || focusOutline(fields.focus_outline_offset) || svgPaintOrder(fields.svg_paint_order)
    || svgStrokeCap(fields.svg_stroke_linecap) || lastLineAlignment(fields.text_align_last) || backgroundBlend(fields.background_blend_mode)
    || repeatingGradient(fields.background_image_kind)
    || mathOperands(fields) || svgDashOffset(fields.svg_dash_offset)
    || contentAlignment(fields.align_content) || finishedAnimationFill(fields.animation_final_fill)
    || mathRootOperands(fields) || svgStrokeJoin(fields.svg_stroke_linejoin) || svgLengthAdjust(fields.svg_length_adjust)
    || mathScriptOperands(fields) || svgMiterLimit(fields.svg_miter_limit) || svgTextAnchor(fields.svg_text_anchor)
    || currentFragmentTarget(fields.current_fragment_target)
    || virtualKeyboardPolicy(fields.virtual_keyboard_policy) || treeLevel(fields.tree_level));

/** Shared by ordinary observations and passive views without a failure/view import cycle. */
export const isBrowserFieldEvidence = (value: unknown): value is BrowserFieldEvidence => record(value) && keys(value, ['scope', 'items', 'complete', 'incomplete', 'note', 'article', 'playback'])
  && optional(value.playback, items => Array.isArray(items) && items.length >= 1 && items.length <= BROWSER_PLAYBACK_MAX_PLAYERS
    && items.every(isBrowserPlaybackObservation))
  && optional(value.article, article => record(article) && keys(article, ['heading', 'paragraphs'])
    && text(article.heading, 320) && Array.isArray(article.paragraphs) && article.paragraphs.length >= 1 && article.paragraphs.length <= 12
    && article.paragraphs.every(paragraph => text(paragraph, 1_000)) && JSON.stringify(article).length <= 1_600)
  && oneOf(value.scope, ['page', 'main', 'region']) && typeof value.complete === 'boolean' && text(value.note, 300)
  && optional(value.incomplete, value => Array.isArray(value) && value.length <= 8 && value.every(item => oneOf(item,
    ['page_truncated', 'source_limit', 'node_limit', 'depth_limit', 'value_truncated', 'item_limit', 'character_limit', 'observation_limit'])))
  && Array.isArray(value.items) && value.items.length <= 16 && value.items.every(item => record(item)
    && keys(item, ['tag', 'ref', 'fields'])
    && optional(item.ref, value => text(value, 32) && /^e\d+$/.test(value))
    && record(item.fields) && keys(item.fields, ['text', 'title_attribute', 'aria_label', 'alt', 'caption', 'nearby_text',
      'user_select', 'user_drag', 'cross_origin', 'scroll_snap_align', 'scroll_snap_stop', 'shadow_delegates_focus', 'overflow_wrap',
      'layout_direction', 'css_float', 'virtual_keyboard_policy', 'white_space_collapse', 'tree_level', 'image_map', 'grid_auto_flow',
      'paint_containment', 'css_cursor', 'focus_outline_offset', 'svg_paint_order', 'svg_stroke_linecap', 'text_align_last',
      'background_blend_mode', 'math_numerator', 'math_denominator', 'svg_dash_offset', 'align_content', 'animation_final_fill',
      'math_radicand', 'math_root_index', 'svg_stroke_linejoin', 'svg_length_adjust', 'current_fragment_target',
      'math_script_base', 'math_subscript', 'math_superscript', 'svg_miter_limit', 'svg_text_anchor', 'background_image_kind'])
    && (oneOf(item.tag, BROWSER_FIELD_TAGS) || oneOf(item.tag, ['audio', 'video']) && hasSourceLabel(item.fields) || isBrowserTitleTag(item.tag)
      && (namedObservation(item.fields) || record(item.fields.text) && item.fields.text.source === 'textContent'
        && (record(item.fields.title_attribute) && item.fields.title_attribute.source === 'title' || selectionSuppressed(item.fields.user_select))))
    && Object.entries(item.fields).every(([name, field]) =>
      record(field) && keys(field, ['value', 'source', 'truncated']) && text(field.value, 1_000)
      && (name === 'user_select' ? selectionSuppressed(field)
        : name === 'user_drag' ? oneOf(item.tag, ['a', 'img']) && field.source === 'computed style -webkit-user-drag' && field.value === 'none'
        : name === 'cross_origin' ? imageCors(item.tag, field)
        : name === 'image_map' ? imageMap(item.tag, field)
          && (record((item.fields as Record<string, unknown>).alt) || hasSourceLabel(item.fields))
        : name === 'scroll_snap_align' ? snapAlignment(field)
        : name === 'scroll_snap_stop' ? field.source === 'computed style scroll-snap-stop' && field.value === 'always'
        : name === 'shadow_delegates_focus' ? hasSourceLabel(item.fields) && shadowDelegation(field)
        : name === 'overflow_wrap' ? hasSourceLabel(item.fields) && overflowWrap(field)
        : name === 'white_space_collapse' ? hasSourceLabel(item.fields) && preservedSpaceWrapping(field)
        : name === 'tree_level' ? hasSourceLabel(item.fields) && treeLevel(field)
        : name === 'layout_direction' ? hasSourceLabel(item.fields) && layoutDirection(field)
        : name === 'css_float' ? hasSourceLabel(item.fields) && cssFloat(field)
        : name === 'grid_auto_flow' ? hasSourceLabel(item.fields) && denseGridFlow(field)
        : name === 'paint_containment' ? hasSourceLabel(item.fields) && paintContainment(field)
        : name === 'css_cursor' ? hasSourceLabel(item.fields) && cursorHint(field)
        : name === 'focus_outline_offset' ? hasSourceLabel(item.fields) && focusOutline(field)
        : name === 'svg_paint_order' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgPaintOrder(field)
        : name === 'svg_stroke_linecap' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgStrokeCap(field)
        : name === 'text_align_last' ? hasSourceLabel(item.fields) && lastLineAlignment(field)
        : name === 'background_blend_mode' ? hasSourceLabel(item.fields) && backgroundBlend(field)
        : name === 'background_image_kind' ? hasSourceLabel(item.fields) && repeatingGradient(field)
        : name === 'math_numerator' || name === 'math_denominator' ? item.tag === 'math' && hasSourceLabel(item.fields) && mathOperands(item.fields)
        : name === 'math_radicand' || name === 'math_root_index' ? item.tag === 'math' && hasSourceLabel(item.fields) && mathRootOperands(item.fields)
        : name === 'math_script_base' || name === 'math_subscript' || name === 'math_superscript'
          ? item.tag === 'math' && hasSourceLabel(item.fields) && mathScriptOperands(item.fields)
        : name === 'svg_dash_offset' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgDashOffset(field)
        : name === 'align_content' ? hasSourceLabel(item.fields) && contentAlignment(field)
        : name === 'animation_final_fill' ? hasSourceLabel(item.fields) && finishedAnimationFill(field)
        : name === 'svg_stroke_linejoin' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgStrokeJoin(field)
        : name === 'svg_miter_limit' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgMiterLimit(field)
        : name === 'svg_text_anchor' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgTextAnchor(field)
        : name === 'svg_length_adjust' ? item.tag === 'svg' && hasSourceLabel(item.fields) && svgLengthAdjust(field)
        : name === 'current_fragment_target' ? hasSourceLabel(item.fields) && currentFragmentTarget(field)
        : name === 'virtual_keyboard_policy' ? hasSourceLabel(item.fields) && virtualKeyboardPolicy(field)
        : name === 'aria_label' && field.source === 'aria-labelledby'
          || oneOf(field.source, ['textContent', 'title', 'aria-label', 'alt', 'figcaption.textContent', 'containing-cell.textContent', 'containing-entry.textContent']))
      && optional(field.truncated, value => value === true)));
