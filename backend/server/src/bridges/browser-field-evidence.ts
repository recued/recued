import { BRIDGE_INSPECT_CEILING_CHARS, BROWSER_FIELD_TAGS, BROWSER_PLAYBACK_STATES, isBrowserFieldEvidence, isBrowserTitleTag, isSvgPaintOrder,
  type BrowserEvidenceValue, type BrowserEvidenceItem, type BrowserFieldEvidence, type BrowserPlaybackObservation } from '@recued/contracts';
export type { BrowserEvidenceValue, BrowserEvidenceItem, BrowserFieldEvidence } from '@recued/contracts';
import { compactRenderedText, observedMathOperands, observedMathScript, observedRepeatingBackgroundGradient, observedSvgMiterLimit,
  observedSvgTextAnchor, parseInspectHtml, type OutlineElement, type OutlineNode } from './page-outline.js';

/** A small companion to the outline, derived only from the same cleaned read.
 * Values name their DOM source; an attribute is never promoted to visible text. */
export const BROWSER_FIELD_EVIDENCE_CHARS = 4_000;
export const BROWSER_FIELD_EVIDENCE_ITEMS = 16;
const VALUE_CHARS = 1_000;
const MAX_NODES = 15_000;
const NOTE = 'Copy requested values exactly, including punctuation. Attributes and text are separate sources; alt is not a caption. This is a bounded field view, not a page inventory.';
const LINK_NOTE = 'Copy exact field values. The page URL identifies this document. Read the link’s observed ref with read-web-element form:html to obtain its href. Alt text and captions are separate. This field view is bounded.';
type Source = BrowserEvidenceValue['source'];

/** The caller supplies a folded control label and tests against equally folded text. */
export const browserManualActivationPattern = (label: string): RegExp => {
  const literal = label.replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&');
  return new RegExp('\\b(?:click|tap|press|activate) (?:the )?(?:(?:button|control)(?: labelled| labeled| named)? )?'
    + literal + '(?: (?:button|control))? (?:yourself|manually)\\b', 'u');
};

/** A blank carries evidence only for a uniquely named output requested as current or new. */
export const browserBlankRequestedOutput = (source: unknown, request: string) => {
  if (!isBrowserFieldEvidence(source) || !source.complete) return;
  const normalized = request.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
  const outputs = source.items.flatMap(({ tag, fields }) => {
    const label = fields.aria_label;
    const value = fields.text;
    if (tag !== 'output' || !label?.value || label.truncated || value?.source !== 'textContent' || value.truncated) return [];
    const name = label.value.replace(/^(?:current|latest|new)\s+/iu, '');
    if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,79}$/u.test(name)) return [];
    const literal = name.normalize('NFKC').toLowerCase().replace(/[.*+?^$(){}|[\]\\]/gu, '\\$&');
    const requested = new RegExp('(?<![\\p{L}\\p{N}])(?:new|current|latest) ' + literal + '(?![\\p{L}\\p{N}])', 'u');
    return requested.test(normalized) ? [{ label: label.value, name, value }] : [];
  });
  const output = outputs[0];
  if (outputs.length === 1 && output?.value.value === '') return output;
};

const attr = (node: OutlineElement, name: string) => typeof node.attrs[name] === 'string' ? node.attrs[name] as string : undefined;
const omitted = (node: OutlineElement) => node.structuralOnly === true
  || ['nav', 'header', 'footer', 'script', 'style', 'template', 'noscript', 'input', 'textarea', 'select'].includes(node.tag)
  || Object.hasOwn(node.attrs, 'hidden') || attr(node, 'aria-hidden') === 'true';

const mediaSeconds = (value: string | undefined): number | undefined => {
  if (!value || !/^\d+(?:\.\d+)?(?:e[-+]\d+)?s$/u.test(value)) return;
  const seconds = Number(value.slice(0, -1));
  if (Number.isFinite(seconds)) return seconds;
};

const observedPlayback = (node: OutlineElement): BrowserPlaybackObservation | undefined => {
  if ((node.tag !== 'video' && node.tag !== 'audio') || !Object.hasOwn(node.attrs, 'controls') || node.structuralIncomplete) return;
  const ref = attr(node, 'ref');
  const state = BROWSER_PLAYBACK_STATES.find(item => item === attr(node, 'data-recued-media-state'));
  const position_seconds = mediaSeconds(attr(node, 'data-recued-media-current'));
  if (!ref || !/^e\d+$/u.test(ref) || ref.length > 32 || !state || position_seconds === undefined) return;
  const label = (attr(node, 'data-recued-labelledby-name') ?? attr(node, 'aria-label'))?.trim();
  const source = attr(node, 'data-recued-media-current-source');
  const duration_seconds = mediaSeconds(attr(node, 'data-recued-media-duration'));
  const rateText = attr(node, 'data-recued-media-rate')?.trim();
  const rate = rateText ? Number(rateText) : NaN;
  const uninterrupted = mediaSeconds(attr(node, 'data-recued-media-continuous-playback'));
  const observedSeek = attr(node, 'data-recued-media-observed-seek') === 'true';
  const playedText = attr(node, 'data-recued-media-played');
  const played = playedText?.split(' | ').map(range => {
    const match = /^(\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)s$/u.exec(range);
    if (!match) return undefined;
    const start = Number(match[1]), end = Number(match[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) return [start, end] as [number, number];
  }) ?? (attr(node, 'data-recued-media-played-empty') === 'true' ? [] : undefined);
  return { kind: node.tag, ref, state, position_seconds,
    ...(label && label.length <= 160 && !label.endsWith('…') ? { label } : {}),
    ...(source && source.length <= 256 && !source.endsWith('…') ? { loaded_source: source } : {}),
    ...(duration_seconds === undefined ? {} : { duration_seconds }),
    ...(Number.isFinite(rate) ? { rate } : {}),
    ...(played && played.length <= 4 && played.every(range => range !== undefined) ? { played_media_ranges: played } : {}),
    ...(uninterrupted === undefined ? {} : { observed_continuous_playback_seconds: uninterrupted }),
    ...(observedSeek ? { observed_seek: true as const } : {}),
  };
};

export const browserFieldEvidence = (html: string, options: { whole: boolean; truncated: boolean; articleText?: boolean }): BrowserFieldEvidence | undefined => {
  const incomplete = new Set<string>(options.truncated ? ['page_truncated'] : []);
  let scope: BrowserFieldEvidence['scope'] = options.whole ? 'page' : 'region';
  let article: BrowserFieldEvidence['article'];
  let playback: BrowserFieldEvidence['playback'];
  let hasReferencedLink = false;
  const result = (items: BrowserEvidenceItem[]): BrowserFieldEvidence => {
    const evidence = { scope, items, complete: incomplete.size === 0,
      ...(incomplete.size ? { incomplete: [...incomplete] } : {}), ...(article ? { article } : {}),
      note: hasReferencedLink ? LINK_NOTE : NOTE };
    const withPlayback = { ...evidence, playback };
    return playback && JSON.stringify(withPlayback).length <= BROWSER_FIELD_EVIDENCE_CHARS ? withPlayback : evidence;
  };
  // The ordinary outline read is capped at 600,000 characters too. Do not parse an unbounded caller input.
  if (html.length > BRIDGE_INSPECT_CEILING_CHARS) { incomplete.add('source_limit'); return result([]); }
  const root = parseInspectHtml(html, true), parents = new Map<OutlineElement, OutlineElement>();
  const depths = new Map<OutlineElement, number>([[root, 0]]);
  const all: OutlineElement[] = [], pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (all.length >= MAX_NODES) { incomplete.add('node_limit'); return result([]); }
    if (depths.get(node)! > 128) { incomplete.add('depth_limit'); return result([]); }
    if (omitted(node)) continue;
    all.push(node);
    if ((node.tag === 'a' || node.tag === 'area') && attr(node, 'ref') !== undefined && attr(node, 'href') !== undefined) {
      hasReferencedLink = true;
    }
    for (const child of [...node.children].reverse()) if (child.kind === 'element') {
      parents.set(child, node); depths.set(child, depths.get(node)! + 1); pending.push(child);
    }
  }
  const articles = all.filter(node => node.tag === 'article');
  const main = options.whole ? all.find(node => node.tag === 'main' || attr(node, 'role') === 'main')
    ?? (articles.length === 1 ? articles[0] : undefined) : undefined;
  if (main) scope = 'main';
  const inside = (node: OutlineElement, ancestor: OutlineElement): boolean => {
    for (let at: OutlineElement | undefined = node; at; at = parents.get(at)) if (at === ancestor) return true;
    return false;
  };
  if (!options.truncated) {
    const players = all.flatMap(node => {
      const observation = observedPlayback(node);
      return observation && (!main || inside(node, main)) ? [observation] : [];
    });
    if (players.length && players.length <= 6 && JSON.stringify(players).length <= 1_600) playback = players;
  }
  const value = (raw: string, source: Source, cut = false): BrowserEvidenceValue => {
    const normalized = source === 'textContent' ? compactRenderedText(raw) : raw.replace(/\s+/g, ' ').trim();
    const truncated = cut || normalized.length > VALUE_CHARS;
    if (truncated) incomplete.add('value_truncated');
    // Keep a surrogate pair together when a value reaches its limit.
    let text = normalized.slice(0, VALUE_CHARS);
    if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
    return { value: text, source, ...(truncated ? { truncated: true as const } : {}) };
  };
  const text = (node: OutlineElement, source: Source, exclude?: OutlineElement): BrowserEvidenceValue => {
    const stack: OutlineNode[] = [...node.children].reverse(); let raw = '', visited = 0;
    while (stack.length) {
      if (++visited > MAX_NODES) return value(raw, source, true);
      const child = stack.pop()!;
      if (child === exclude) continue;
      if (child.kind === 'text') {
        raw += /\w$/.test(raw) && /^\w/.test(child.text) ? ' ' + child.text : child.text;
        if (raw.length > VALUE_CHARS) return value(raw, source, true);
      } else if (!omitted(child) && child.tag !== 'img') {
        if (['br', 'hr'].includes(child.tag)) raw += ' ';
        else stack.push(...[...child.children].reverse());
      }
    }
    return value(raw, source);
  };
  const ancestor = (node: OutlineElement, tags: string[], roles: string[] = []) => {
    for (let at = parents.get(node); at; at = parents.get(at)) {
      if (tags.includes(at.tag) || roles.includes(attr(at, 'role') ?? '')) return at;
    }
    return undefined;
  };
  const singleArticle = options.articleText && options.whole && !options.truncated && articles.length === 1 ? articles[0] : undefined;
  if (singleArticle) {
    const body = all.filter(node => inside(node, singleArticle)
      && !ancestor(node, ['aside', 'blockquote', 'figcaption'], ['complementary']));
    const headingNode = body.find(node => /^h[1-6]$/u.test(node.tag));
    const paragraphs = body.filter(node => node.tag === 'p');
    const startsWithTime = paragraphs[0]?.children.find(child => child.kind === 'element' || child.text.trim());
    // A leading publication line is kept in the full read. The article body
    // provides the following paragraphs in their original order.
    let bodyParagraphs = paragraphs;
    if (startsWithTime?.kind === 'element' && startsWithTime.tag === 'time') {
      const stamp = text(startsWithTime, 'textContent').value;
      const first = text(paragraphs[0]!, 'textContent').value;
      if (stamp && first.startsWith(stamp) && (first === stamp || /^\s*[·|]\s+[\p{L}][\p{L}\p{N} _-]{0,79}:/u.test(first.slice(stamp.length)))) {
        bodyParagraphs = paragraphs.slice(1);
      }
    }
    if (headingNode && bodyParagraphs.length > 0 && bodyParagraphs.length <= 12) {
      const heading = text(headingNode, 'textContent');
      const lines = bodyParagraphs.map(node => text(node, 'textContent'));
      if (!heading.truncated && heading.value.length <= 320 && heading.value && lines.every(line => line.value && !line.truncated)) {
        const captured = { heading: heading.value, paragraphs: lines.map(line => line.value) };
        if (JSON.stringify(captured).length <= 1_600) article = captured;
      }
    }
  }
  const imageCounts = new Map<OutlineElement, number>(), captionsByFigure = new Map<OutlineElement, OutlineElement[]>();
  for (const node of all) {
    if (node.tag === 'img') {
      for (let at = parents.get(node); at; at = parents.get(at)) if (['figure', 'td', 'th'].includes(at.tag)) {
        imageCounts.set(at, (imageCounts.get(at) ?? 0) + 1);
      }
    } else if (node.tag === 'figcaption') {
      const figure = ancestor(node, ['figure']);
      if (figure) captionsByFigure.set(figure, [...(captionsByFigure.get(figure) ?? []), node]);
    }
  }
  // Keep the primary evidence ahead of additional contextual labels.
  const primary = (node: OutlineElement) => BROWSER_FIELD_TAGS.includes(node.tag);
  const namedMediaStates = ['data-recued-media-preserves-pitch', 'controlslist', 'data-recued-media-poster',
    'data-recued-media-buffered', 'data-recued-media-default-muted', 'data-recued-media-current-source', 'data-recued-media-chapters',
    'data-recued-media-picture-in-picture', 'data-recued-video-frame-size', 'data-recued-media-failed-tracks',
    'data-recued-media-default-rate', 'data-recued-media-default-tracks'];
  const shadowDelegatesFocus = (node: OutlineElement): boolean => attr(node, 'data-recued-shadow-focus') === 'delegates';
  const overflowWrapOf = (node: OutlineElement): string | undefined => {
    const wrap = attr(node, 'data-recued-overflow-wrap');
    return wrap === 'anywhere' || wrap === 'break-word' ? wrap : undefined;
  };
  const wrapsPreservedSpaces = (node: OutlineElement): boolean => attr(node, 'data-recued-break-spaces') === 'break-spaces';
  const treeLevelOf = (node: OutlineElement): BrowserEvidenceValue | undefined => {
    if (attr(node, 'role')?.trim().split(/\s+/, 1)[0] !== 'treeitem') return;
    const declared = attr(node, 'aria-level')?.trim() ?? '';
    if (/^[1-9]\d{0,8}$/.test(declared)) return { value: declared, source: 'aria-level' };
    const implicit = attr(node, 'data-recued-tree-level') ?? '';
    if (/^(?:[1-9]\d?|100)$/.test(implicit)) return { value: implicit, source: 'DOM tree depth' };
  };
  const layoutDirectionOf = (node: OutlineElement): string | undefined => {
    const direction = attr(node, 'data-recued-layout-direction');
    return direction === 'ltr' || direction === 'rtl' ? direction : undefined;
  };
  const floatOf = (node: OutlineElement): string | undefined => {
    const side = attr(node, 'data-recued-css-float');
    return side === 'left' || side === 'right' || side === 'inline-start' || side === 'inline-end' ? side : undefined;
  };
  const denseGridFlowOf = (node: OutlineElement): string | undefined => {
    const flow = attr(node, 'data-recued-grid-auto-flow');
    return flow === 'dense' || flow === 'row dense' || flow === 'column dense' ? flow : undefined;
  };
  const paintContained = (node: OutlineElement): boolean => attr(node, 'data-recued-paint-containment') === 'paint';
  const cursorHintOf = (node: OutlineElement): string | undefined => {
    const cursor = attr(node, 'data-recued-cursor-hint');
    return /^(?:help|progress|wait|not-allowed|no-drop)$/.test(cursor ?? '') ? cursor : undefined;
  };
  const focusOutlineOf = (node: OutlineElement): string | undefined => {
    const offset = node.attrs['data-recued-focused'] === true ? attr(node, 'data-recued-focus-outline-offset') : undefined;
    return /^-?\d{1,6}(?:\.\d{1,6})?px$/.test(offset ?? '') ? offset : undefined;
  };
  const svgPaintOrderOf = (node: OutlineElement): string | undefined => {
    const order = node.tag === 'svg' ? attr(node, 'data-recued-svg-paint-order') : undefined;
    return isSvgPaintOrder(order) ? order : undefined;
  };
  const svgStrokeCapOf = (node: OutlineElement): string | undefined => {
    const cap = node.tag === 'svg' ? attr(node, 'data-recued-svg-stroke-linecap') : undefined;
    return cap === 'round' || cap === 'square' ? cap : undefined;
  };
  const svgDashOffsetOf = (node: OutlineElement): string | undefined => {
    const phase = node.tag === 'svg' ? attr(node, 'data-recued-svg-dashoffset') : undefined;
    return /^-?\d{1,6}(?:\.\d{1,6})?(?:px|%)$/.test(phase ?? '') ? phase : undefined;
  };
  const contentAlignmentOf = (node: OutlineElement): string | undefined => {
    const align = attr(node, 'data-recued-align-content');
    return /^(?:(?:safe |unsafe )?(?:center|start|end|flex-start|flex-end)|space-between|space-around|space-evenly|(?:first |last )?baseline)$/.test(align ?? '')
      ? align : undefined;
  };
  const finishedAnimationFillOf = (node: OutlineElement): string | undefined => {
    const fill = attr(node, 'data-recued-animation-final-fill');
    return fill === 'forwards' || fill === 'both' ? fill : undefined;
  };
  const svgStrokeJoinOf = (node: OutlineElement): string | undefined => {
    const join = node.tag === 'svg' ? attr(node, 'data-recued-svg-stroke-linejoin') : undefined;
    return /^(?:round|bevel|miter-clip|arcs)$/.test(join ?? '') ? join : undefined;
  };
  const svgLengthAdjustOf = (node: OutlineElement): string | undefined => {
    const mode = node.tag === 'svg' ? attr(node, 'data-recued-svg-length-adjust') : undefined;
    return mode === 'spacing' || mode === 'spacingAndGlyphs' ? mode : undefined;
  };
  const currentFragmentTarget = (node: OutlineElement): boolean => attr(node, 'data-recued-current-fragment-target') === 'true';
  const lastLineAlignmentOf = (node: OutlineElement): string | undefined => {
    const alignment = attr(node, 'data-recued-text-align-last');
    return /^(?:left|right|center|justify|start|end)$/.test(alignment ?? '') ? alignment : undefined;
  };
  const backgroundBlendOf = (node: OutlineElement): string | undefined => {
    const mode = attr(node, 'data-recued-background-blend-mode');
    return mode && /^[a-z-]{3,24}(?:, [a-z-]{3,24}){0,7}$/.test(mode) && mode.split(', ').some(layer => layer !== 'normal')
      ? mode : undefined;
  };
  const virtualKeyboardPolicyOf = (node: OutlineElement): string | undefined => {
    const policy = attr(node, 'data-recued-virtual-keyboard-policy');
    return policy === 'manual' || policy === 'auto' ? policy : undefined;
  };
  const observedNameOf = (node: OutlineElement): string | undefined =>
    shadowDelegatesFocus(node) || overflowWrapOf(node) || wrapsPreservedSpaces(node) || treeLevelOf(node)
      || layoutDirectionOf(node) || floatOf(node) || denseGridFlowOf(node) || paintContained(node)
      || cursorHintOf(node) || focusOutlineOf(node) || svgPaintOrderOf(node) || svgStrokeCapOf(node)
      || lastLineAlignmentOf(node) || backgroundBlendOf(node) || observedMathOperands(node, 'fraction') || svgDashOffsetOf(node)
      || contentAlignmentOf(node) || finishedAnimationFillOf(node) || observedMathOperands(node, 'root')
      || svgStrokeJoinOf(node) || svgLengthAdjustOf(node) || currentFragmentTarget(node) || virtualKeyboardPolicyOf(node)
      || observedMathScript(node) || observedSvgMiterLimit(node) || observedSvgTextAnchor(node)
      || observedRepeatingBackgroundGradient(node)
      ? (attr(node, 'data-recued-labelledby-name') ?? attr(node, 'aria-label'))?.trim() : undefined;
  const namedObservation = (node: OutlineElement) => Boolean(observedNameOf(node)) || Boolean(attr(node, 'aria-label')?.trim())
    && (attr(node, 'aria-relevant') !== undefined || (node.tag === 'audio' || node.tag === 'video')
      && (attr(node, 'data-recued-media-state') === 'ended' || attr(node, 'data-recued-media-duration') === 'indefinite'
        || namedMediaStates.some(state => attr(node, state) !== undefined)));
  const selectionSuppressed = (node: OutlineElement) => attr(node, 'data-recued-text-selection') === 'none';
  const contextual = all.filter(node => !primary(node) && (namedObservation(node) || selectionSuppressed(node)
    || isBrowserTitleTag(node.tag) && attr(node, 'title')?.trim()));
  const items: BrowserEvidenceItem[] = [];
  for (const node of [...all.filter(primary), ...contextual]) {
    if (main && !inside(node, main)) continue;
    const fields: BrowserEvidenceItem['fields'] = {};
    const outputName = node.tag === 'output' ? attr(node, 'data-recued-labelledby-name')?.trim() : undefined;
    const namedOutput = node.tag === 'output' && Boolean(outputName || attr(node, 'aria-label')?.trim());
    const keyboardPolicy = virtualKeyboardPolicyOf(node);
    const treeLevel = treeLevelOf(node);
    if (node.tag !== 'img' && !keyboardPolicy && (!treeLevel || primary(node))) {
      const own = text(node, 'textContent');
      if (own.value.trim() || namedOutput && !options.truncated && !own.truncated && !node.structuralIncomplete) {
        fields.text = own;
        if (selectionSuppressed(node)) fields.user_select = { value: 'none', source: 'computed style user-select' };
      }
      if (!primary(node)) {
        if (!own.value && !namedObservation(node)) continue;
        const entry = ancestor(node, ['tr', 'li', 'dt', 'dd'], ['row', 'listitem', 'term', 'definition'])
          ?? ancestor(node, ['p', 'label']);
        if (entry && (!main || inside(entry, main))) {
          const nearby = text(entry, 'containing-entry.textContent', node);
          if (nearby.value) fields.nearby_text = nearby;
        }
      }
    }
    for (const [name, key] of [['title', 'title_attribute'], ['aria-label', 'aria_label'], ['alt', 'alt']] as const) {
      const raw = attr(node, name);
      if (raw?.trim() && (name !== 'alt' || node.tag === 'img')) fields[key] = value(raw, name);
    }
    if (outputName) fields.aria_label = value(outputName, 'aria-labelledby');
    const observedName = observedNameOf(node);
    if (observedName) {
      const source = attr(node, 'data-recued-labelledby-name') ? 'aria-labelledby' : 'aria-label';
      fields.aria_label = value(observedName, source);
      if (shadowDelegatesFocus(node)) fields.shadow_delegates_focus = value('true', 'shadowRoot.delegatesFocus');
      const wrap = overflowWrapOf(node);
      if (wrap) fields.overflow_wrap = value(wrap, 'computed style overflow-wrap');
      if (wrapsPreservedSpaces(node)) {
        fields.white_space_collapse = value('break-spaces', 'computed style white-space-collapse');
      }
      if (treeLevel) fields.tree_level = treeLevel;
      const direction = layoutDirectionOf(node);
      if (direction) fields.layout_direction = value(direction, 'computed style direction');
      const float = floatOf(node);
      if (float) fields.css_float = value(float, 'computed style float');
      const gridFlow = denseGridFlowOf(node);
      if (gridFlow) fields.grid_auto_flow = value(gridFlow, 'computed style grid-auto-flow');
      if (paintContained(node)) fields.paint_containment = value('paint', 'computed style contain');
      const cursor = cursorHintOf(node);
      if (cursor) fields.css_cursor = value(cursor, 'computed style cursor');
      const outline = focusOutlineOf(node);
      if (outline) fields.focus_outline_offset = value(outline, 'computed style outline-offset');
      const svgOrder = svgPaintOrderOf(node);
      if (svgOrder) fields.svg_paint_order = value(svgOrder, 'computed style paint-order');
      const svgCap = svgStrokeCapOf(node);
      if (svgCap) fields.svg_stroke_linecap = value(svgCap, 'computed style stroke-linecap');
      const lastLine = lastLineAlignmentOf(node);
      if (lastLine) fields.text_align_last = value(lastLine, 'computed style text-align-last');
      const blend = backgroundBlendOf(node);
      if (blend) fields.background_blend_mode = value(blend, 'computed style background-blend-mode');
      const gradient = observedRepeatingBackgroundGradient(node);
      if (gradient) fields.background_image_kind = value(gradient, 'computed style background-image');
      const fraction = observedMathOperands(node, 'fraction');
      if (fraction) {
        fields.math_numerator = value(fraction[0], 'MathML mfrac');
        fields.math_denominator = value(fraction[1], 'MathML mfrac');
      }
      const dashOffset = svgDashOffsetOf(node);
      if (dashOffset) fields.svg_dash_offset = value(dashOffset, 'computed style stroke-dashoffset');
      const contentAlignment = contentAlignmentOf(node);
      if (contentAlignment) fields.align_content = value(contentAlignment, 'computed style align-content');
      const retainedFill = finishedAnimationFillOf(node);
      if (retainedFill) fields.animation_final_fill = value(retainedFill, 'AnimationEffect.getTiming().fill');
      const rootOperands = observedMathOperands(node, 'root');
      if (rootOperands) {
        fields.math_radicand = value(rootOperands[0], 'MathML mroot');
        fields.math_root_index = value(rootOperands[1], 'MathML mroot');
      }
      const script = observedMathScript(node);
      if (script) {
        fields.math_script_base = value(script.base, script.source);
        fields[script.kind === 'subscript' ? 'math_subscript' : 'math_superscript'] = value(script.value, script.source);
      }
      const join = svgStrokeJoinOf(node);
      if (join) fields.svg_stroke_linejoin = value(join, 'computed style stroke-linejoin');
      const miter = observedSvgMiterLimit(node);
      if (miter) fields.svg_miter_limit = value(miter, 'computed style stroke-miterlimit');
      const anchor = observedSvgTextAnchor(node);
      if (anchor) fields.svg_text_anchor = value(anchor, 'computed style text-anchor');
      const adjustment = svgLengthAdjustOf(node);
      if (adjustment) fields.svg_length_adjust = value(adjustment, 'SVG lengthAdjust.animVal');
      if (currentFragmentTarget(node)) fields.current_fragment_target = value('true', 'Element.matches(:target)');
      if (keyboardPolicy) fields.virtual_keyboard_policy = value(keyboardPolicy, 'virtualKeyboardPolicy');
    }
    const cssDragPolicy = node.tag === 'a' ? attr(node, 'data-recued-link-drag-policy')
      : node.tag === 'img' ? attr(node, 'data-recued-image-drag-policy') : undefined;
    if (cssDragPolicy === 'css-none' && (fields.text || fields.aria_label || fields.alt)) {
      fields.user_drag = value('none', 'computed style -webkit-user-drag');
    }
    const alignment = attr(node, 'data-recued-scroll-snap-align');
    if (alignment && (fields.text || fields.aria_label)
      && /^(?:none|start|center|end)(?: (?:none|start|center|end))?$/.test(alignment)) {
      fields.scroll_snap_align = value(alignment, 'computed style scroll-snap-align');
      if (attr(node, 'data-recued-scroll-snap-stop') === 'always') {
        fields.scroll_snap_stop = value('always', 'computed style scroll-snap-stop');
      }
    }
    if (node.tag === 'img') {
      const cors = attr(node, 'data-recued-image-cors');
      if (cors === 'anonymous' || cors === 'use-credentials') fields.cross_origin = value(cors, 'crossOrigin');
      const map = attr(node, 'data-recued-client-map') ?? '';
      if ((fields.alt || fields.aria_label) && /^#[a-zA-Z][a-zA-Z0-9_.:\-]{0,119}$/.test(map)) {
        fields.image_map = value(map, 'useMap');
      }
      const figure = ancestor(node, ['figure']), cell = ancestor(node, ['td', 'th']);
      // Relate only one image to one caption; an enclosing cell's text keeps its own name.
      if (figure && imageCounts.get(figure) === 1) {
        const captions = captionsByFigure.get(figure) ?? [];
        if (captions.length === 1) { const caption = text(captions[0]!, 'figcaption.textContent'); if (caption.value) fields.caption = caption; }
      }
      if (!fields.caption && cell && imageCounts.get(cell) === 1) {
        const nearby = text(cell, 'containing-cell.textContent');
        if (nearby.value) fields.nearby_text = nearby;
      }
      if (attr(node, 'alt') === '' && (!options.whole || Object.keys(fields).length > 0)) {
        fields.alt = value('', 'alt');
      }
    }
    if (Object.keys(fields).length === 0) continue;
    if (items.length === BROWSER_FIELD_EVIDENCE_ITEMS) { incomplete.add('item_limit'); break; }
    const ref = attr(node, 'ref');
    const item: BrowserEvidenceItem = { tag: node.tag, ...(ref && /^e\d+$/.test(ref) ? { ref } : {}), fields };
    // Reserve space for scope, limit markers and the one guidance sentence.
    if (JSON.stringify([...items, item]).length > BROWSER_FIELD_EVIDENCE_CHARS - 400 - (article ? JSON.stringify(article).length : 0)) {
      incomplete.add('character_limit');
      break;
    }
    items.push(item);
  }
  return items.length || incomplete.size || playback ? result(items) : undefined;
};
