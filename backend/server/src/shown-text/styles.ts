/** D-421 — which of an email's words its styles hide.
 *
 *  Not a style engine: it reads the few properties that can take words out of
 *  sight or change what colour they stand on, from the email's own `<style>`
 *  rules, its `style="…"` and the older attributes (`bgcolor`, `<font>`), and
 *  puts them together the way a browser does. It answers for a computer screen
 *  in daylight colours: a rule for phones, print or dark mode does not count.
 *
 *  Where it cannot tell whether a rule applies (`:has()`, an unknown media
 *  feature), a rule that hides counts and one that shows does not. An AI that
 *  misses a line asks; one that reads a line the owner never saw does not know
 *  there is anything to ask. For the same reason an unknown COLOUR hides
 *  nothing: white on a picture is how half of all headlines are set.
 *
 *  ⛔ Bounded, like the tree: each comparison of a rule with a tag is counted.
 *
 *  Not found, and it cannot be without drawing the email: words under a
 *  picture, or the same colour as one; a rule only one mail program follows. */

import { attributeOf, HtmlTooTangled, type HtmlElement, type HtmlNode } from './html-tree.js';

// ────────────────────────────────────────────────────────────────
// Reading declarations
// ────────────────────────────────────────────────────────────────

/** Property → value, both lower-case, in the order they were written. */
type Declarations = Array<{ readonly name: string; readonly value: string; readonly important: boolean }>;

const READ_PROPERTIES: ReadonlySet<string> = new Set([
  'display', 'visibility', 'opacity', 'filter', 'content-visibility', 'font-size', 'font', 'line-height', 'white-space',
  'color', '-webkit-text-fill-color', 'background', 'background-color', 'background-image',
  'overflow', 'overflow-x', 'overflow-y', 'width', 'height', 'max-width', 'max-height', 'float',
  'position', 'left', 'top', 'right', 'bottom', 'inset', 'text-indent', 'margin', 'margin-left', 'margin-top', 'margin-bottom',
  'clip', 'clip-path', 'transform', 'scale',
]);

/** A letter may be written as its number: `d\69splay` is `display`. */
const unescapeCss = (text: string): string =>
  text.includes('\\')
    ? text.replace(/\\(?:([0-9a-f]{1,6})\s?|([^\n]))/gi, (_whole, hex: string | undefined, char: string | undefined) => {
        if (hex === undefined) return char ?? '';
        const code = Number.parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      })
    : text;

/** Where the piece starting at `from` ends: at one of `stops`, outside quotes,
 *  brackets and comments. One pass over the text. */
const pieceEnd = (text: string, from: number, stops: string): number => {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const char = text[i]!;
    if (char === '\\') { i++; continue; }
    if (char === '"' || char === "'") {
      // A quote left open ends with its line, as in a browser.
      for (i++; i < text.length && text[i] !== char && text[i] !== '\n'; i++) if (text[i] === '\\') i++;
      continue;
    }
    if (depth === 0 && stops.includes(char)) return i;
    if (char === '(' || char === '[') depth++;
    else if ((char === ')' || char === ']') && depth > 0) depth--;
  }
  return text.length;
};

const withoutCssComments = (css: string): string => {
  if (!css.includes('/*')) return css;
  let out = '';
  let from = 0;
  for (;;) {
    const open = css.indexOf('/*', from);
    if (open < 0) return out + css.slice(from);
    out += `${css.slice(from, open)} `;
    const close = css.indexOf('*/', open + 2);
    if (close < 0) return out;
    from = close + 2;
  }
};

/** Longer values are pictures written into the style: all but their start says nothing here. */
const VALUE_MAX_CHARS = 400;

const declarationsOf = (css: string): Declarations => {
  const read: Declarations = [];
  let colon = css.indexOf(':');
  for (let at = 0; at < css.length && colon >= 0;) {
    const end = pieceEnd(css, at, ';');
    if (colon < at) colon = css.indexOf(':', at);
    if (colon >= 0 && colon < end) {
      const name = unescapeCss(css.slice(at, colon)).trim().toLowerCase();
      if (READ_PROPERTIES.has(name)) {
        const written = css.slice(colon + 1, end);
        const mark = written.lastIndexOf('!');
        const important = mark >= 0 && unescapeCss(written.slice(mark + 1, mark + 40)).trim().toLowerCase() === 'important';
        const value = unescapeCss((important ? written.slice(0, mark) : written).trim().slice(0, VALUE_MAX_CHARS))
          .toLowerCase().replace(/\s+/g, ' ').trim();
        if (isValue(name, value)) read.push({ name, value, important });
      }
    }
    at = end + 1;
  }
  return read;
};

const EVERYWHERE = /^(?:inherit|initial|unset|revert|revert-layer)$/;
const LENGTHS: ReadonlySet<string> = new Set([
  'width', 'height', 'max-width', 'max-height', 'left', 'top', 'right', 'bottom', 'text-indent', 'margin-left', 'margin-top', 'margin-bottom',
]);
const NOT_NEGATIVE: ReadonlySet<string> = new Set(['width', 'height', 'max-width', 'max-height']);
const LENGTH_WORDS = /^(?:auto|none|normal|min-content|max-content|fit-content|stretch|-webkit-fill-available|-moz-available)$/;
const FUNCTIONS = (names: string): RegExp => new RegExp(`^(?:none|(?:(?:${names})\\((?:[^()]|\\([^()]*\\))*\\) ?)+)$`);
const VALUES: Readonly<Record<string, RegExp>> = {
  display: /^(?:none|contents|(?:block|inline|run-in)(?: (?:flow|flow-root|table|flex|grid|ruby))?|flow-root|list-item|(?:inline-)?(?:block|flex|grid|table)|table-(?:row|cell|caption|column|row-group|column-group|header-group|footer-group)|ruby|ruby-text|-(?:webkit|moz|ms)-[a-z-]+)$/,
  visibility: /^(?:visible|hidden|collapse)$/,
  'content-visibility': /^(?:visible|auto|hidden)$/,
  opacity: /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?%?$/,
  overflow: /^(?:visible|hidden|clip|scroll|auto|overlay)(?: (?:visible|hidden|clip|scroll|auto|overlay))?$/,
  position: /^(?:static|relative|absolute|fixed|(?:-webkit-)?sticky)$/,
  float: /^(?:left|right|none|inline-start|inline-end)$/,
  'white-space': /^(?:normal|nowrap|pre|pre-wrap|pre-line|break-spaces|collapse|preserve(?:-breaks|-spaces)?|wrap)$/,
  clip: /^(?:auto|rect\([^()]*\))$/,
  'clip-path': FUNCTIONS('inset|circle|ellipse|polygon|path|rect|xywh|shape|url'),
  transform: FUNCTIONS('matrix|matrix3d|perspective|rotate|rotatex|rotatey|rotatez|rotate3d|scale|scalex|scaley|scalez|scale3d|skew|skewx|skewy|translate|translatex|translatey|translatez|translate3d'),
  filter: FUNCTIONS('url|blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|opacity|saturate|sepia'),
};
const LATER_COLOUR = /^(?:var|env|color|color-mix|light-dark|lab|lch|oklab|oklch|hwb|rgba?|hsla?)\(/;
const BACKGROUND_WORD = /^(?:none|(?:no-)?repeat(?:-[xy])?|round|space|scroll|fixed|local|left|right|top|bottom|center|cover|contain|auto|(?:border|padding|content)-box|text|[+-]?[\d.]+[a-z%]*|(?:calc|min|max|clamp)\(.*)$/;

/** Would a browser take this value? One it does not know it passes over, and
 *  what was set before stands: `display:none;display:nonsense` hides. */
const isValue = (name: string, value: string): boolean => {
  if (value === '') return false;
  if (EVERYWHERE.test(value)) return true;
  if (value.startsWith('var(')) return true;
  if (name === 'color' || name === 'background-color' || name === '-webkit-text-fill-color') {
    return value === 'currentcolor' || colourOf(value) !== undefined || LATER_COLOUR.test(value);
  }
  if (name === 'font-size') return SIZE_WORDS[value] !== undefined || value === 'smaller' || value === 'larger' || isLength(value, false);
  if (LENGTHS.has(name)) return LENGTH_WORDS.test(value) || isLength(value, !NOT_NEGATIVE.has(name));
  if (name === 'background') return piecesOf(value).every((part) => colourOf(part) !== undefined || PICTURE.test(part) || LATER_COLOUR.test(part) || BACKGROUND_WORD.test(part));
  const known = VALUES[name.startsWith('overflow') ? 'overflow' : name];
  return known === undefined || known.test(value);
};

/** `0`, `12px`, `50%`, `calc(…)`. A number with no unit is a length only when it is 0. */
const isLength = (value: string, negative: boolean): boolean => {
  if (/^(?:calc|min|max|clamp|env)\(.*\)$/.test(value)) return true;
  const match = /^([+-]?)(\d+(?:\.\d*)?|\.\d+)([a-z]*|%)$/.exec(value);
  if (match === null) return false;
  const number = Number(match[2]);
  if (match[1] === '-' && !negative && number !== 0) return false;
  return match[3] === '' ? number === 0 : match[3] === '%' || match[3] === 'em' || match[3] === 'ex' || match[3] === 'ch' || UNIT_PX[match[3]!] !== undefined;
};

/** A value's parts: `#fff url(a b.png) no-repeat` is three. */
const piecesOf = (value: string): string[] => {
  const parts: string[] = [];
  for (let at = 0; at < value.length;) {
    const end = pieceEnd(value, at, ' ,/');
    if (end > at) parts.push(value.slice(at, end));
    at = end + 1;
  }
  return parts;
};

// ────────────────────────────────────────────────────────────────
// Lengths and colours
// ────────────────────────────────────────────────────────────────

const UNIT_PX: Readonly<Record<string, number>> = {
  '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, rem: 16, vw: 10.24, vh: 8, vmin: 8, vmax: 10.24,
};

/** A length in pixels; `em` is the font size it goes by, `percent` what 100 %
 *  is. Inside `calc()` or `clamp()`, the first length. Undefined for a word. */
const pixels = (value: string, em: number, percent: number): number | undefined => {
  const match = /(?:^|[(\s,])([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)/.exec(value);
  if (match === null) return undefined;
  const number = Number(match[1]);
  const unit = match[2]!;
  if (unit === 'em') return number * em;
  if (unit === '%') return (number * percent) / 100;
  if (unit === 'ex' || unit === 'ch') return number * em * 0.5;
  const px = UNIT_PX[unit];
  return px === undefined ? undefined : number * px;
};

/** Red, green, blue 0–255 and how solid it is, 0–1. */
type Colour = readonly [number, number, number, number];
const BLACK: Colour = [0, 0, 0, 1];
const WHITE: Colour = [255, 255, 255, 1];
const LINK_BLUE: Colour = [0, 0, 238, 1];

const COLOUR_WORDS = (
  'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 '
  + 'blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 '
  + 'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b '
  + 'darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b '
  + 'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f '
  + 'darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 '
  + 'deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 '
  + 'fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f '
  + 'grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa '
  + 'lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff '
  + 'lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a '
  + 'lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 '
  + 'lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd '
  + 'mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a '
  + 'mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 '
  + 'navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 '
  + 'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f '
  + 'pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 '
  + 'saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb '
  + 'slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 '
  + 'thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 '
  + 'yellowgreen 9acd32'
).split(' ');
const COLOUR_NAMES: ReadonlyMap<string, string> = new Map(
  COLOUR_WORDS.flatMap((word, at): Array<[string, string]> => (at % 2 === 0 ? [[word, COLOUR_WORDS[at + 1]!]] : [])),
);

const hexColour = (hex: string): Colour | undefined => {
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) return undefined;
  const full = hex.length <= 4 ? [...hex].map((digit) => digit + digit).join('') : hex;
  const part = (at: number): number => Number.parseInt(full.slice(at, at + 2), 16);
  return [part(0), part(2), part(4), full.length === 8 ? part(6) / 255 : 1];
};

const fraction = (text: string | undefined, whole: number): number => {
  if (text === undefined) return whole;
  const number = Number.parseFloat(text);
  if (!Number.isFinite(number)) return 0;
  return text.endsWith('%') ? (number / 100) * whole : number;
};

/** `undefined`: no colour Recued can read. */
const colourOf = (value: string): Colour | undefined => {
  if (value === 'transparent') return [0, 0, 0, 0];
  if (value[0] === '#') return hexColour(value.slice(1));
  const named = COLOUR_NAMES.get(value);
  if (named !== undefined) return hexColour(named);
  const call = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(value);
  if (call === null) return undefined;
  const parts = call[2]!.split(/[\s,/]+/).filter((part) => part.length > 0);
  if (parts.length < 3) return undefined;
  const alpha = parts[3] === undefined ? 1 : Math.min(1, Math.max(0, fraction(parts[3], 1)));
  if (call[1] === 'rgb') return [fraction(parts[0], 255), fraction(parts[1], 255), fraction(parts[2], 255), alpha];
  const hue = (((Number.parseFloat(parts[0]!) || 0) % 360) + 360) % 360;
  const saturation = Math.min(1, fraction(parts[1]!.endsWith('%') ? parts[1] : `${parts[1]}%`, 1));
  const light = Math.min(1, fraction(parts[2]!.endsWith('%') ? parts[2] : `${parts[2]}%`, 1));
  const spread = saturation * Math.min(light, 1 - light);
  const channel = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return 255 * (light - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [channel(0), channel(8), channel(4), alpha];
};

const over = (top: Colour, solid: number, under: Colour): Colour => {
  const mix = (at: 0 | 1 | 2): number => top[at] * solid + under[at] * (1 - solid);
  return [mix(0), mix(1), mix(2), 1];
};

const brightness = (colour: Colour): number => {
  const linear = (at: 0 | 1 | 2): number => {
    const part = colour[at] / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(0) + 0.7152 * linear(1) + 0.0722 * linear(2);
};

/** How far apart two colours are to the eye: 1 is the same, 21 black on white
 *  (WCAG). Light grey small print on white is about 1.6. */
const contrast = (one: Colour, other: Colour): number => {
  const [a, b] = [brightness(one), brightness(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
const CONTRAST_SEEN = 1.2;

// ────────────────────────────────────────────────────────────────
// Which screen
// ────────────────────────────────────────────────────────────────

type Applies = 'yes' | 'no' | 'unclear';
const SCREEN = { width: 1024, height: 800, 'device-width': 1440, 'device-height': 900 } as const;
const SCREEN_IS: Readonly<Record<string, string>> = {
  'prefers-color-scheme': 'light', 'prefers-reduced-motion': 'no-preference', orientation: 'landscape',
  hover: 'hover', 'any-hover': 'hover', pointer: 'fine', 'any-pointer': 'fine',
};

const featureApplies = (feature: string): Applies => {
  const range = /^([a-z-]+)\s*([<>]=?|=)\s*(\S+)$/.exec(feature);
  const named = /^(min-|max-)?([a-z-]+)\s*:\s*(\S+)$/.exec(feature);
  const name = range?.[1] ?? named?.[2];
  if (name === undefined) return 'unclear';
  if (named !== null && named[1] === undefined && SCREEN_IS[name] !== undefined) return SCREEN_IS[name] === named[3] ? 'yes' : 'no';
  const size = SCREEN[name as keyof typeof SCREEN];
  const wanted = pixels(range?.[3] ?? named![3]!, 16, 0);
  if (size === undefined || wanted === undefined) return 'unclear';
  const how = range?.[2] ?? (named![1] === 'min-' ? '>=' : named![1] === 'max-' ? '<=' : '=');
  const holds = how === '>=' ? size >= wanted : how === '<=' ? size <= wanted : how === '>' ? size > wanted : how === '<' ? size < wanted : size === wanted;
  return holds ? 'yes' : 'no';
};

/** Does a `@media` query hold for the owner's computer screen? */
export const mediaApplies = (query: string): Applies => {
  let answer: Applies = 'no';
  for (const written of query.toLowerCase().split(',')) {
    const part = written.trim();
    const negated = /^not\s/.test(part);
    const type = /^(?:only\s+|not\s+)?([a-z]+)/.exec(part)?.[1];
    let holds: Applies = type === undefined || type === 'all' || type === 'screen' ? 'yes' : 'no';
    if (/\sor\s|\(\s*\(|\(\s*not|\snot\s/.test(part)) holds = holds === 'no' ? 'no' : 'unclear';
    else {
      for (const [, feature] of part.matchAll(/\(([^()]*)\)/g)) {
        const one = featureApplies(feature!.trim());
        if (one === 'no') { holds = 'no'; break; }
        if (one === 'unclear' && holds === 'yes') holds = 'unclear';
      }
    }
    if (negated && holds !== 'unclear') holds = holds === 'yes' ? 'no' : 'yes';
    if (holds === 'yes') return 'yes';
    if (holds === 'unclear') answer = 'unclear';
  }
  return answer;
};

// ────────────────────────────────────────────────────────────────
// Selectors
// ────────────────────────────────────────────────────────────────

type Test = (element: HtmlElement) => boolean;
interface Compound {
  readonly tag?: string;
  readonly id?: string;
  readonly classes: readonly string[];
  readonly tests: readonly Test[];
  /** How the compound before it stands to this one: inside, directly inside,
   *  right after, somewhere after. */
  readonly link: ' ' | '>' | '+' | '~';
}
interface Rule {
  /** Right to left: the tag itself first. */
  readonly compounds: readonly Compound[];
  readonly weight: number;
  /** Of two rules of one weight, the later wins. */
  readonly order: number;
  readonly declarations: Declarations;
}

const isElement = (node: HtmlNode | null): node is HtmlElement => node?.kind === 'element';
const elementBefore = (element: HtmlElement): HtmlElement | null => {
  let node = element.previous;
  while (node !== null && !isElement(node)) node = node.previous;
  return node;
};
const elementAfter = (element: HtmlElement): HtmlElement | null => {
  let node = element.next;
  while (node !== null && !isElement(node)) node = node.next;
  return node;
};

/** `null`: Recued cannot tell. `false`: never, on an email just opened. */
const pseudoTest = (name: string, argument: string | undefined): Test | false | null => {
  switch (name) {
    case 'hover': case 'active': case 'focus': case 'focus-within': case 'focus-visible': case 'visited': case 'target':
    case 'before': case 'after': case 'first-line': case 'first-letter': case 'selection': case 'placeholder': case 'marker':
      return false;
    case 'link': case 'any-link': return (element) => attributeOf(element, 'href') !== undefined;
    case 'root': return (element) => element.tag === 'html';
    case 'checked': return (element) => attributeOf(element, 'checked') !== undefined;
    case 'first-child': return (element) => elementBefore(element) === null;
    case 'last-child': return (element) => elementAfter(element) === null;
    case 'only-child': return (element) => elementBefore(element) === null && elementAfter(element) === null;
    case 'empty': return (element) => element.first === null;
    case 'not': {
      const inner: Compound[] = [];
      for (let at = 0; at < (argument ?? '').length;) {
        const end = pieceEnd(argument!, at, ',');
        const compound = compoundOf(argument!.slice(at, end).trim());
        if (compound === null || UNCLEAR.has(compound)) return null;
        inner.push(compound);
        at = end + 1;
      }
      return (element) => !inner.some((compound) => matchesCompound(element, compound));
    }
    default: return null;
  }
};

const attributeTest = (written: string): Test | null => {
  const match = /^([^ =~|^$*\]]+) ?(?:([~|^$*]?=) ?(?:"([^"]*)"|'([^']*)'|([^ \]"']+)))? ?[is]?$/i.exec(written.replace(/\s+/g, ' ').trim());
  if (match === null) return null;
  const name = match[1]!.toLowerCase();
  const how = match[2];
  const wanted = match[3] ?? match[4] ?? match[5] ?? '';
  return (element) => {
    const value = attributeOf(element, name);
    if (value === undefined) return false;
    if (how === undefined) return true;
    if (how === '=') return value === wanted;
    if (wanted === '') return false;
    if (how === '~=') return value.split(/\s+/).includes(wanted);
    if (how === '|=') return value === wanted || value.startsWith(`${wanted}-`);
    if (how === '^=') return value.startsWith(wanted);
    if (how === '$=') return value.endsWith(wanted);
    return value.includes(wanted);
  };
};

const NAME = /(?:[\w-]|[^\x00-\x7f]|\\.)+/y;

/** One compound (`td.price[width]:first-child`). `null`: it never applies, or is no selector. */
function compoundOf(text: string, link: Compound['link'] = ' '): Compound | null {
  let tag: string | undefined;
  let id: string | undefined;
  const classes: string[] = [];
  const tests: Test[] = [];
  let unclear = false;
  const nameAt = (at: number): string => {
    NAME.lastIndex = at;
    return NAME.exec(text)?.[0] ?? '';
  };
  for (let at = 0; at < text.length;) {
    const char = text[at]!;
    if (char === '*') { at++; continue; }
    if (char === '[') {
      const end = pieceEnd(text, at + 1, ']');
      const test = attributeTest(text.slice(at + 1, end));
      if (test === null) unclear = true; else tests.push(test);
      at = end + 1;
      continue;
    }
    if (char === '.' || char === '#') {
      const name = nameAt(at + 1);
      if (name === '') return null;
      if (char === '.') classes.push(unescapeCss(name));
      else if (id !== undefined && id !== unescapeCss(name)) return null;
      else id = unescapeCss(name);
      at += 1 + name.length;
      continue;
    }
    if (char === ':') {
      const start = text[at + 1] === ':' ? at + 2 : at + 1;
      const name = nameAt(start);
      if (name === '') return null;
      let next = start + name.length;
      let argument: string | undefined;
      if (text[next] === '(') {
        const end = pieceEnd(text, next + 1, ')');
        argument = text.slice(next + 1, end);
        next = end + 1;
      }
      const test = pseudoTest(name.toLowerCase(), argument);
      if (test === false) return null;
      if (test === null) unclear = true; else tests.push(test);
      at = next;
      continue;
    }
    const name = nameAt(at);
    if (name === '' || at > 0) return null;
    tag = unescapeCss(name).toLowerCase();
    at += name.length;
  }
  const compound: Compound = { ...(tag !== undefined ? { tag } : {}), ...(id !== undefined ? { id } : {}), classes, tests, link };
  if (unclear) UNCLEAR.add(compound);
  return compound;
}
/** Compounds with a part Recued cannot judge: read as if it held. */
const UNCLEAR = new WeakSet<Compound>();

const classLists = new WeakMap<HtmlElement, ReadonlySet<string>>();
const NO_CLASSES: ReadonlySet<string> = new Set();
const classesOf = (element: HtmlElement): ReadonlySet<string> => {
  let classes = classLists.get(element);
  if (classes === undefined) {
    const written = attributeOf(element, 'class');
    classes = written === undefined ? NO_CLASSES : new Set(written.split(/\s+/));
    classLists.set(element, classes);
  }
  return classes;
};

function matchesCompound(element: HtmlElement, compound: Compound): boolean {
  if (element.tag === '#document') return false;
  if (compound.tag !== undefined && compound.tag !== element.tag) return false;
  if (compound.id !== undefined && attributeOf(element, 'id') !== compound.id) return false;
  if (compound.classes.length > 0) {
    const classes = classesOf(element);
    for (const name of compound.classes) if (!classes.has(name)) return false;
  }
  for (const test of compound.tests) if (!test(element)) return false;
  return true;
}

// ────────────────────────────────────────────────────────────────
// The sheet
// ────────────────────────────────────────────────────────────────

/** Can this declaration take words out of sight? Of a rule Recued cannot tell
 *  applies, only these count. */
const hides = ({ name, value }: Declarations[number]): boolean => {
  if (name === 'display') return value === 'none';
  if (name === 'visibility') return value === 'hidden' || value === 'collapse';
  if (name === 'opacity') return Number.parseFloat(value) < 0.1;
  if (name === 'font-size') return (pixels(value, 16, 16) ?? 16) < SIZE_SEEN;
  if (name === 'font') return (pixels(fontSize(value) ?? '', 16, 16) ?? 16) < SIZE_SEEN;
  if (name === 'color' || name === '-webkit-text-fill-color') return colourOf(value)?.[3] === 0;
  return name === 'max-height' || name === 'height' || name === 'width' || name === 'max-width' || name === 'overflow'
    || name === 'position' || name === 'left' || name === 'top' || name === 'text-indent' || name === 'margin' || name === 'margin-left'
    || name === 'clip' || name === 'clip-path' || name === 'transform';
};

const SHEET_MAX_SELECTORS = 20_000;
const MAX_MATCH_STEPS = 4_000_000;

export class StyleSheet {
  private readonly byId = new Map<string, Rule[]>();
  private readonly byClass = new Map<string, Rule[]>();
  private readonly byTag = new Map<string, Rule[]>();
  private readonly rest: Rule[] = [];
  private count = 0;
  private steps = 0;

  /** Add one `<style>`; `media` is the attribute on it. */
  add(css: string, media: string | undefined): void {
    const applies = media === undefined || media.trim() === '' ? 'yes' : mediaApplies(media);
    if (applies === 'no') return;
    // A mail program that cannot read styles was once kept from showing them by `<!--`.
    this.read(withoutCssComments(css).replace(/<!--|-->/g, ' '), applies === 'unclear', 0);
  }

  private read(css: string, unclear: boolean, depth: number): void {
    /** Browsers pass over a rule with a `}` too many before it. */
    let spoiled = false;
    for (let at = 0; at < css.length;) {
      const open = pieceEnd(css, at, '{;}');
      if (open >= css.length) return;
      if (css[open] !== '{') {
        if (depth === 0 && !(css[open] === ';' && css.slice(at, open).trimStart()[0] === '@')) spoiled = true;
        at = open + 1;
        continue;
      }
      const head = css.slice(at, open).trim();
      const close = blockEnd(css, open + 1);
      const body = css.slice(open + 1, close);
      at = close + 1;
      if (spoiled) { spoiled = false; continue; }
      if (head[0] !== '@') { this.rule(head, body, unclear); continue; }
      const name = /^@([a-z-]+)/i.exec(head)?.[1]?.toLowerCase();
      if (depth >= 8) continue;
      if (name === 'media') {
        const applies = mediaApplies(head.slice(6));
        if (applies !== 'no') this.read(body, unclear || applies === 'unclear', depth + 1);
      } else if (name === 'supports') {
        // Asked about something this reader knows, a browser does too.
        const asked = /^\( ?([a-z-]+) ?: ?([^()]+?) ?\)$/.exec(head.slice(9).trim().toLowerCase().replace(/\s+/g, ' '));
        this.read(body, unclear || asked === null || !READ_PROPERTIES.has(asked[1]!) || !isValue(asked[1]!, asked[2]!), depth + 1);
      } else if (name === 'layer' || name === 'container' || name === 'scope') {
        this.read(body, unclear || name !== 'layer', depth + 1);
      }
    }
  }

  private rule(head: string, body: string, unclear: boolean): void {
    const declarations = declarationsOf(body);
    if (declarations.length === 0) return;
    let hiding: Declarations | undefined;
    for (let at = 0; at < head.length;) {
      const end = pieceEnd(head, at, ',');
      const compounds = selectorOf(head.slice(at, end).trim());
      at = end + 1;
      if (compounds === null) continue;
      if (++this.count > SHEET_MAX_SELECTORS) throw new HtmlTooTangled('too many style rules');
      const doubted = unclear || compounds.some((compound) => UNCLEAR.has(compound));
      const read = doubted ? (hiding ??= declarations.filter(hides)) : declarations;
      if (read.length === 0) continue;
      let weight = 0;
      for (const { id, classes, tests, tag } of compounds) {
        weight += (id !== undefined ? 1_000_000 : 0) + (classes.length + tests.length) * 1_000 + (tag !== undefined ? 1 : 0);
      }
      const rule: Rule = { compounds, weight, order: this.count, declarations: read };
      const own = compounds[0]!;
      const [index, key] = own.id !== undefined ? [this.byId, own.id] as const
        : own.classes[0] !== undefined ? [this.byClass, own.classes[0]] as const
          : own.tag !== undefined ? [this.byTag, own.tag] as const : [null, ''] as const;
      if (index === null) this.rest.push(rule);
      else {
        const rules = index.get(key);
        if (rules === undefined) index.set(key, [rule]); else rules.push(rule);
      }
    }
  }

  /** The rules that apply to a tag, the strongest last. */
  rulesFor(element: HtmlElement): readonly Rule[] {
    if (this.count === 0) return [];
    const found: Rule[] = [];
    const look = (rules: readonly Rule[] | undefined): void => {
      for (const rule of rules ?? []) if (this.matches(element, rule.compounds, 0)) found.push(rule);
    };
    look(this.rest);
    look(this.byTag.get(element.tag));
    for (const name of classesOf(element)) look(this.byClass.get(name));
    const id = attributeOf(element, 'id');
    if (id !== undefined) look(this.byId.get(id));
    return found.length > 1 ? found.sort((a, b) => a.weight - b.weight || a.order - b.order) : found;
  }

  private matches(element: HtmlElement, compounds: readonly Compound[], at: number): boolean {
    if (++this.steps > MAX_MATCH_STEPS) throw new HtmlTooTangled('too many style comparisons');
    const compound = compounds[at]!;
    if (!matchesCompound(element, compound)) return false;
    if (at + 1 === compounds.length) return true;
    const next = (other: HtmlElement | null): boolean => other !== null && this.matches(other, compounds, at + 1);
    switch (compound.link) {
      case '>': return next(element.parent);
      case '+': return next(elementBefore(element));
      case '~':
        for (let other = elementBefore(element); other !== null; other = elementBefore(other)) if (next(other)) return true;
        return false;
      default:
        for (let other = element.parent; other !== null; other = other.parent) if (next(other)) return true;
        return false;
    }
  }
}

/** Where the block that opened just before `from` closes. */
const blockEnd = (css: string, from: number): number => {
  let depth = 1;
  for (let i = from; i < css.length; i++) {
    const char = css[i]!;
    if (char === '\\') i++;
    else if (char === '"' || char === "'") {
      for (i++; i < css.length && css[i] !== char && css[i] !== '\n'; i++) if (css[i] === '\\') i++;
    } else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i;
  }
  return css.length;
};

/** `div > .price td` → its compounds, right to left. `null`: it never applies. */
const selectorOf = (selector: string): Compound[] | null => {
  const compounds: Compound[] = [];
  let link: Compound['link'] = ' ';
  for (let at = 0; at < selector.length;) {
    const end = pieceEnd(selector, at, ' \t\n\r\f>+~');
    if (end > at) {
      const compound = compoundOf(selector.slice(at, end), link);
      if (compound === null) return null;
      compounds.push(compound);
      if (compounds.length > 12) return null;
      link = ' ';
    }
    const char = selector[end];
    if (char === '>' || char === '+' || char === '~') link = char;
    at = end + 1;
  }
  return compounds.length === 0 ? null : compounds.reverse();
};

// ────────────────────────────────────────────────────────────────
// A tag as it looks
// ────────────────────────────────────────────────────────────────

/** Text smaller than this is not read by anyone. */
const SIZE_SEEN = 4;
/** A box this small shows none of its words, when it cuts them off. */
const BOX_SEEN = 2;
/** Moved this far, a thing is off the page. */
export const OFF_PAGE = 900;

/** How a tag's words look, given everything around it. */
export interface Look {
  /** Do words standing directly in it show? */
  readonly shown: boolean;
  /** Nothing in it shows, whatever is set further in. */
  readonly gone: boolean;
  /** Does it start on a line of its own? */
  readonly block: boolean;
  /** Are its spaces and line breaks kept as written? */
  readonly keepsLines: boolean;
  /** Does it stand off from what is above and below? `undefined`: not set. */
  readonly margin: boolean | undefined;
  readonly hiddenByStyle: boolean;
  readonly size: number;
  /** How far the first line of this block, and of each one in it, is moved. */
  readonly indent: number;
  /** Does it pull the rest of its line off the page, itself first? */
  readonly pullsLine: boolean;
  /** Does it end the line before it, even with nothing to see in it? */
  readonly breaks: boolean;
  /** Is it a box standing in a line, like a word? */
  readonly inlineBox: boolean;
  /** Is there no width for a box in it to show its words in? */
  readonly narrow: boolean;
  /** Has the table it is in a width of its own? */
  readonly roomy: boolean;
  /** Is it a box that cuts, only as wide as what is in it? */
  readonly fits: boolean;
  /** Do its lines have no height? */
  readonly flat: boolean;
  /** Does the box a freely placed one goes by cut it off? */
  readonly cutsFree: boolean;
  /** `undefined`: a colour Recued cannot read. */
  readonly ink: Colour | undefined;
  /** What fills the letters instead of their colour. `null`: nothing does. */
  readonly fill: Colour | undefined | null;
  readonly paper: Colour | undefined;
  readonly solid: number;
}

export const PAGE: Look = {
  shown: true, gone: false, block: true, keepsLines: false, margin: undefined, hiddenByStyle: false, size: 16, indent: 0, pullsLine: false, breaks: true, inlineBox: false,
  narrow: false, roomy: false, fits: false, flat: false, cutsFree: false,
  ink: BLACK, fill: null, paper: WHITE, solid: 1,
};

/** Tags no mail program shows the words of. */
const NEVER_SHOWN: ReadonlySet<string> = new Set([
  'head', 'style', 'script', 'title', 'template', 'noscript', 'noembed', 'noframes', 'iframe', 'object', 'embed', 'applet',
  'audio', 'video', 'canvas', 'svg', 'datalist', 'select', 'textarea', 'rp', 'meta', 'link', 'base', 'param', 'area', 'frameset',
]);
const BLOCKS: ReadonlySet<string> = new Set([
  'html', 'body', 'address', 'article', 'aside', 'blockquote', 'caption', 'center', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'legend', 'li',
  'main', 'menu', 'nav', 'ol', 'optgroup', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'ul', 'xmp',
  'listing', 'plaintext',
]);
/** A table's parts grow with their words, whatever height or width they are given. */
const GROWS: ReadonlySet<string> = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'caption', 'html', 'body']);
const TAG_SIZE: Readonly<Record<string, number>> = {
  h1: 2, h2: 1.5, h3: 1.17, h5: 0.83, h6: 0.67, small: 0.83, sub: 0.83, sup: 0.83, big: 1.2, pre: 0.8125, code: 0.8125, tt: 0.8125,
};
const FONT_TAG_SIZE = [10, 10, 13, 16, 18, 24, 32, 48];
const SIZE_WORDS: Readonly<Record<string, number>> = {
  'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48, initial: 16,
};
const KEEPS_LINES = /^(?:pre|pre-wrap|pre-line|break-spaces)\b/;
const PICTURE = /url\(|gradient\(|image-set\(|element\(|cross-fade\(/;

const sizeOf = (value: string, around: number): number => {
  const word = SIZE_WORDS[value];
  if (word !== undefined) return word;
  if (value === 'smaller') return around / 1.2;
  if (value === 'larger') return around * 1.2;
  const px = pixels(value, around, around);
  return px === undefined || px < 0 ? around : px;
};

/** The size inside a `font: 700 14px/20px Arial`. A weight has no unit, and a
 *  `font` with no family after its size is none. */
const fontSize = (font: string): string | undefined => FONT.exec(font)?.[1];
const FONT = /(?:^| )(0|(?:\d+(?:\.\d*)?|\.\d+)(?:px|pt|pc|em|rem|ex|ch|in|cm|mm|vw|vh|%)|(?:xx?-)?(?:small|large)|medium|smaller|larger|(?:calc|clamp|min|max)\([^)]*\))(?: ?\/ ?([^ ]+))? [^ ]/;

/** `background: #fff url(x) no-repeat` → its colour, and whether there is a picture. */
const backgroundOf = (value: string): { readonly colour: Colour | undefined; readonly picture: boolean; readonly unread: boolean } => {
  const picture = PICTURE.test(value);
  const parts = piecesOf(value);
  const colour = parts.map(colourOf).find((one) => one !== undefined);
  return { colour, picture, unread: colour === undefined && parts.some((part) => LATER_COLOUR.test(part)) };
};

/** `margin: 0 auto` → what it sets above, right, below, left. */
const sides = (value: string): readonly [string, string, string, string] => {
  const parts = value.split(' ');
  const top = parts[0] ?? '';
  const right = parts[1] ?? top;
  const bottom = parts[2] ?? top;
  return [top, right, bottom, parts[3] ?? right];
};

/** How a tag looks, inside one that looks like `around`. */
export const lookOf = (element: HtmlElement, around: Look, sheet: StyleSheet): Look => {
  const { tag } = element;
  if (NEVER_SHOWN.has(tag)) return { ...around, shown: false, gone: true };

  // The older attributes first: any style overrides them.
  const set: Record<string, string> = {};
  const inline = attributeOf(element, 'style');
  const bgcolor = attributeOf(element, 'bgcolor');
  if (bgcolor !== undefined) set['background-color'] = legacyColour(bgcolor);
  if (tag === 'font') {
    const color = attributeOf(element, 'color');
    if (color !== undefined) set.color = legacyColour(color);
    const size = Number.parseInt(attributeOf(element, 'size') ?? '', 10);
    if (Number.isFinite(size)) {
      const step = /^\s*[+-]/.test(attributeOf(element, 'size')!) ? 3 + size : size;
      set['font-size'] = `${FONT_TAG_SIZE[Math.min(7, Math.max(1, step))]}px`;
    }
  }
  if (tag === 'body') {
    const text = attributeOf(element, 'text');
    if (text !== undefined) set.color = legacyColour(text);
  }

  const rules = sheet.rulesFor(element);
  const own = inline === undefined ? [] : declarationsOf(withoutCssComments(inline));
  const put = ({ name, value }: Declarations[number]): void => {
    if (name === 'font') {
      const [, size, tall] = FONT.exec(value) ?? [];
      if (size !== undefined) { set['font-size'] = size; set['line-height'] = tall ?? 'normal'; }
      return;
    }
    if (name === 'margin') { const [top, , bottom, left] = sides(value); set['margin-top'] = top; set['margin-bottom'] = bottom; set['margin-left'] = left; return; }
    if (name === 'inset') { const [top, right, bottom, left] = sides(value); Object.assign(set, { top, right, bottom, left }); return; }
    if (name === 'background') { delete set['background-color']; delete set['background-image']; }
    if (name === 'overflow') { delete set['overflow-x']; delete set['overflow-y']; }
    set[name] = value;
  };
  for (const important of [false, true]) {
    for (const rule of rules) for (const declaration of rule.declarations) if (declaration.important === important) put(declaration);
    for (const declaration of own) if (declaration.important === important) put(declaration);
  }

  // ── Its size and colours
  const written = set['font-size'];
  const size = written === undefined || written === 'inherit' || written === 'unset'
    ? around.size * (TAG_SIZE[tag] ?? 1) : sizeOf(written, around.size);
  const color = set.color;
  const ink = color === undefined || color === 'revert'
    ? (tag === 'a' && attributeOf(element, 'href') !== undefined ? LINK_BLUE : around.ink)
    : color === 'inherit' || color === 'unset' || color === 'currentcolor' ? around.ink : color === 'initial' ? BLACK : colourOf(color);
  const filled = set['-webkit-text-fill-color'];
  const fill = filled === undefined || filled === 'inherit' || filled === 'unset' || filled === 'revert'
    ? around.fill : filled === 'currentcolor' || filled === 'initial' ? null : colourOf(filled);
  const background = set.background === undefined ? undefined : backgroundOf(set.background);
  const image = set['background-image'];
  const picture = (background?.picture ?? false) || (image !== undefined && PICTURE.test(image)) || attributeOf(element, 'background') !== undefined;
  const tint = set['background-color'] === undefined ? background?.colour : colourOf(set['background-color']);
  const unread = (background?.unread ?? false) || (set['background-color'] !== undefined && tint === undefined && !/^(?:inherit|initial|unset|revert|none)$/.test(set['background-color']));
  let paper = around.paper;
  if (picture || unread) paper = undefined;
  else if (tint !== undefined && tint[3] > 0) paper = tint[3] >= 0.99 ? [tint[0], tint[1], tint[2], 1] : paper === undefined ? undefined : over(tint, tint[3], paper);

  // ── Its box
  const px = (name: string, percent = Number.NaN): number | undefined => (set[name] === undefined ? undefined : pixels(set[name], size, percent));
  const display = set.display;
  const opacity = set.opacity === undefined ? 1 : Math.min(1, Math.max(0, fraction(set.opacity, 1)));
  const solid = around.solid * opacity;
  const moves = set.position !== undefined && set.position !== 'static';
  const block = display === undefined || EVERYWHERE.test(display) || display.startsWith('var(')
    ? BLOCKS.has(tag) : !/^(?:inline|contents|table-cell|ruby)/.test(display) && tag !== 'td' && tag !== 'th';
  // Placed freely or floating, a cell or a word becomes a box of its own.
  const free = set.position === 'absolute' || set.position === 'fixed';
  const loose = free || /^(?:left|right|inline-)/.test(set.float ?? '');
  const shape = display === undefined || EVERYWHERE.test(display) || display.startsWith('var(') ? undefined : display;
  const wholeTable = shape === undefined ? tag === 'table' : /^(?:inline-)?table$/.test(shape);
  // A table and its cells grow with their words, whatever their size says.
  const grows = wholeTable || (!loose && (shape === undefined ? GROWS.has(tag) : shape.startsWith('table')));
  const inlineBox = !loose && /^inline-/.test(shape ?? '');
  const boxed = !grows && (loose || inlineBox || block || /^(?:block|flex|grid|flow-root|list-item|-webkit-box)$/.test(shape ?? ''));
  // Words in a line have no box of their own to cut, move down or shrink.
  const inLine = !grows && !boxed;
  const hasMargins = wholeTable || !grows;
  const cuts = [set.overflow, set['overflow-x'], set['overflow-y']].some((value) => value !== undefined && /hidden|clip|auto|scroll/.test(value));
  const width = px('width', 1_000);
  const atMost = px('max-width', 1_000) ?? 1_000;
  const roomy = wholeTable ? width !== undefined || attributeOf(element, 'width') !== undefined : around.roomy;
  const narrow = inLine ? around.narrow
    : grows ? !roomy && width === undefined && atMost <= BOX_SEEN
      : (width !== undefined && width <= BOX_SEEN) || atMost <= BOX_SEEN || (width === undefined && !loose && !inlineBox && around.narrow);
  const fits = grows ? false : inLine ? around.fits
    : width !== undefined ? false : loose || inlineBox ? cuts : around.fits;
  const tall = set['line-height'];
  const flat = tall === undefined || EVERYWHERE.test(tall) ? around.flat
    : tall !== 'normal' && (/^[\d.]+$/.test(tall) ? Number(tall) * size : pixels(tall, size, size) ?? size) <= BOX_SEEN;
  const small = (name: string): boolean => { const value = px(name, 1_000); return value !== undefined && value <= BOX_SEEN; };
  const far = (name: string): boolean => { const value = px(name, 1_000); return value !== undefined && value <= -OFF_PAGE; };
  const farAway = (name: string): boolean => { const value = px(name, 1_000); return value !== undefined && Math.abs(value) >= 4_000; };
  const transform = `${set.transform ?? ''} ${set.scale === undefined ? '' : `scale(${set.scale})`}`;
  const indent = set['text-indent'] === undefined || EVERYWHERE.test(set['text-indent']) ? (tag === 'table' ? 0 : around.indent) : pixels(set['text-indent'], size, 1_000) ?? 0;
  const absent = display === 'none'
    || (display === undefined && (attributeOf(element, 'hidden') !== undefined || (tag === 'dialog' && attributeOf(element, 'open') === undefined)));
  const hiddenByStyle = absent
    || set['content-visibility'] === 'hidden'
    || (cuts && narrow && !inLine)
    || (boxed && cuts && (small('height') || small('max-height') || (set.height === undefined && flat)))
    || (narrow && !around.narrow && !inLine && around.fits)
    || (free && around.cutsFree)
    || ((inlineBox || (loose && !block)) && indent <= -OFF_PAGE)
    || (moves && (['left', 'top', 'right', 'bottom'].some(far) || ['left', 'top', 'right', 'bottom'].some(farAway)))
    || (hasMargins && !inLine && (far('margin-left') || far('margin-top')))
    || (free && /^rect\( ?(?:[01](?:px)?[ ,]+){3}[01](?:px)? ?\)/.test(set.clip ?? ''))
    || /^(?:inset\( ?(?:[5-9]\d|\d{3,})(?:\.\d+)?%|circle\( ?0|polygon\( ?0(?:px|%)? 0(?:px|%)? ?(?:, ?0(?:px|%)? 0(?:px|%)? ?)*\))/.test(set['clip-path'] ?? '')
    || (!inLine && /\bscale(?:x|y|3d)?\( ?(?:[^(), ]+ ?, ?)?0(?:\.0\d*)?%? ?[,)]|\bmatrix\( ?0 ?, ?0 ?, ?0 ?, ?0\b|\btranslate(?:x|y|3d)?\( ?(?:[^(), ]+ ?, ?)?-\d{4,}|\brotate[xy]\( ?-?90deg/.test(transform))
    || /\bopacity\( ?0*(?:\.0\d*)?%? ?\)/.test(set.filter ?? '');
  const gone = around.gone || hiddenByStyle || solid < 0.1;

  const visibility = set.visibility;
  const unseen = visibility === undefined || visibility === 'inherit' ? around.hiddenByStyle : visibility !== 'visible' && visibility !== 'initial';
  const shown = !gone && !unseen && size >= SIZE_SEEN && inkShows(fill === null ? ink : fill, solid, paper);
  const space = set['white-space'];
  const margins = [set['margin-top'], set['margin-bottom']].filter((value): value is string => value !== undefined);
  return {
    shown, gone, block, size, indent, pullsLine: !absent && (inLine || inlineBox) && far('margin-left'),
    breaks: block && !absent && !free, inlineBox, narrow, roomy, fits, flat, cutsFree: moves ? cuts && (set.height === undefined || set.height === 'auto') : around.cutsFree, ink, fill, paper, solid,
    keepsLines: space === undefined || space === 'inherit' ? around.keepsLines || tag === 'pre' || tag === 'xmp' || tag === 'listing' : KEEPS_LINES.test(space),
    margin: margins.length === 0 ? undefined : margins.some((value) => (pixels(value, size, 1_000) ?? 0) >= 5),
    hiddenByStyle: unseen,
  };
};

const inkShows = (ink: Colour | undefined, solid: number, paper: Colour | undefined): boolean => {
  if (ink === undefined) return true;
  const strength = ink[3] * solid;
  if (paper === undefined) return strength >= 0.1;
  return contrast(over(ink, strength, paper), paper) >= CONTRAST_SEEN;
};

/** `bgcolor=ffffff` works without its `#`. */
const legacyColour = (value: string): string => {
  const colour = value.trim().toLowerCase();
  return /^[0-9a-f]{6}$/.test(colour) ? `#${colour}` : colour;
};
